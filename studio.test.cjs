const test = require("node:test");
const assert = require("node:assert/strict");
const { Archive, classify } = require("./app/archive.cjs");
const { defaults, options, emoteMap } = require("./app/options.cjs");
const { newer } = require("./updater.cjs");
const Twitch = require("./app/twitch.cjs");
const fs = require("node:fs"),
  path = require("node:path"),
  vm = require("node:vm");
function memory(ctx) {
  const a = new Archive(":memory:");
  ctx.after(() => a.close());
  return a;
}
const msg = (id = "m", uid = "55", at = 123) => ({
  at,
  message_id: id,
  chatter_user_id: uid,
  chatter_user_name: "Река",
  chatter_user_login: "river",
  message: { text: "ПРИВЕТ Чат!" },
});
const stream = {
  id: "test",
  viewer_count: 11,
  title: "test",
  started_at: new Date(100).toISOString(),
};
test("archive searches beyond the live window, Cyrillic and literal wildcards", (ctx) => {
  const a = memory(ctx);
  for (let n = 0; n < 550; n++) a.message(msg(String(n), "1", n));
  assert.equal(a.recent().length, 500);
  assert.equal(a.recent()[0].message_id, "50");
  assert.equal(a.search("ПриВЕТ", "1", 500).length, 50);
  assert.equal(a.search("RIVER").length, 100);
  assert.equal(a.search("РИВ", "2").length, 0);
  assert.deepEqual(a.search("%"), []);
});
test("duplicate messages and first-message notices are idempotent", (ctx) => {
  const a = memory(ctx);
  a.sample(stream, null, 120);
  assert(a.message(msg()));
  assert(!a.message(msg()));
  assert.equal(a.live.messages, 1);
  assert.equal(a.first("m").first, true);
  assert.equal(a.first("m"), undefined);
  assert(a.search("река")[0].first);
});
test("purging a user also removes their first and mod messages from feed", (ctx) => {
  const a = memory(ctx);
  a.message(msg());
  a.message(msg("b", "2"));
  a.event("first:m", "first", msg());
  a.event("raid", "channel.raid", { viewers: 10 });
  a.remove(null, "55");
  assert.equal(a.feed().length, 1);
  assert.equal(a.recent()[0].message_id, "b");
  a.remove();
  assert.equal(a.recent().length, 0);
  assert.equal(a.feed()[0].kind, "raid");
});
test("retention removes old messages, events and shows", (ctx) => {
  const a = memory(ctx);
  a.sample(stream, null, 120);
  a.sample(null, null, 122);
  a.message(msg());
  a.event("a", "channel.follow", {}, 130);
  a.message(msg("new", "2", 500));
  a.prune(1, 86400200);
  assert.equal(a.feed().length, 0);
  assert.equal(a.shows().length, 0);
  assert.equal(a.recent().length, 1);
});
test("donations separate currencies, skip initial history and deduplicate", (ctx) => {
  const a = memory(ctx);
  a.sample(stream, null, 123);
  for (const [id, currency, old] of [
    ["a", "RUB"],
    ["a", "RUB"],
    ["b", "EUR"],
    ["c", "EUR", true],
  ])
    a.event(id, "donation", { amount: 5, currency }, 140, old);
  assert.deepEqual(a.live.money, { RUB: 5, EUR: 5 });
  a.read("b");
  assert.equal(a.feed().filter((x) => !x.seen).length, 1);
  a.read();
  assert(a.feed().every((x) => x.seen));
});
test("gift subscriptions are counted once, cheers and rewards are classified", (ctx) => {
  const a = memory(ctx);
  a.sample(stream, null, 123);
  a.event("1", "channel.subscription.gift", { total: 5 });
  a.event("2", "channel.subscribe", { is_gift: true });
  a.event("3", "channel.subscribe", { is_gift: false });
  assert.equal(a.live.sub, 6);
  assert.equal(a.feed().length, 2);
  assert.equal(classify("channel.cheer", { bits: 20 }).kind, "bits");
  assert.equal(
    classify("channel.channel_points_custom_reward_redemption.add", {
      reward: { title: "Трек", cost: 50 },
    }).kind,
    "points",
  );
});
test("MMR and wins use per-stream baseline and ignore a panel reset", (ctx) => {
  const a = memory(ctx);
  a.sample(stream, { w: 2, l: 1, m: 3000, rev: 4 }, 110);
  a.score({ w: 3, l: 1, m: 3025, rev: 5 }, 120);
  a.score({ w: 0, l: 0, m: 3025, rev: 6 }, 130);
  a.score({ w: 0, l: 1, m: 3000, rev: 7 }, 140);
  assert.equal(a.live.mmr, 0);
  assert.equal(a.live.wins, 1);
  assert.equal(a.live.losses, 1);
});
test("SQLite resumes the same broadcast after reopening", (ctx) => {
  const tmp = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "miffi-")),
    file = path.join(tmp, "test.db");
  let a = new Archive(file);
  a.sample(stream, null, 120);
  a.message(msg());
  a.set("prefs", { opacity: 88 });
  a.close();
  a = new Archive(file);
  a.sample({ ...stream, viewer_count: 21 }, null, 150);
  a.sample(null, null, 180);
  assert.equal(a.shows().length, 1);
  assert.equal(a.shows()[0].messages, 1);
  assert.equal(a.shows()[0].total, 32);
  assert.equal(a.shows()[0].peak, 21);
  assert.equal(a.get("prefs").opacity, 88);
  a.close();
  fs.unlinkSync(file);
  fs.rmdirSync(tmp);
});
test("grouping across months and weighted audience", (ctx) => {
  const a = memory(ctx);
  const source = fs.readFileSync(
    path.join(__dirname, "app/reports.js"),
    "utf8",
  );
  const groups = vm.runInNewContext(source + "\ngroups");
  a.sample(stream, null, 123);
  a.sample(stream, null, 130);
  a.sample({ ...stream, id: "2", viewer_count: 38 }, null, 140);
  const row = groups(a.shows(), "day")[0];
  assert.equal(row.count, 2);
  assert.equal(row.total / row.samples, 20);
  assert.equal(groups(a.shows(), "show").length, 2);
  const later = { ...a.live, start: Date.parse("2026-10-10") };
  assert.equal(groups([...a.shows(), later], "month").length, 2);
});
test("preferences bound sizes, preserve privacy and reject duplicate shortcuts", () => {
  const p = options(defaults, {
    opacity: 3,
    days: 2,
    left: 333,
    remember: "true",
    friends: { river: "#123456", bad: "red" },
    keys: ["Alt+F5", "Ctrl+N", "Ctrl+Shift+9"],
  });
  assert.equal(p.opacity, 35);
  assert.equal(p.left, 285);
  assert.equal(p.days, 30);
  assert(!p.remember);
  assert.deepEqual(p.friends, { river: "#123456" });
  assert.throws(() => options(p, { keys: ["Alt+M", "Alt+M", "Alt+Q"] }));
  assert.throws(() => options(p, { keys: ["A", "B", "C"] }));
});
test("provider precedence and failures", async () => {
  const map = await emoteMap("1", defaults, async (u) => ({
    ok: true,
    json: async () => {
      if (u.includes("frankerfacez"))
        return { sets: { a: { emoticons: [{ id: 1, name: "FF" }] } } };
      if (u.includes("betterttv"))
        return u.includes("users")
          ? { sharedEmotes: [{ id: "b", code: "Shared" }] }
          : [{ id: "b", code: "BT" }];
      if (u.includes("global")) throw Error("offline");
      return {
        emote_set: {
          emotes: [
            { id: "a", name: "Shared" },
            { id: "../url", name: "Bad" },
          ],
        },
      };
    },
  }));
  assert.match(map.FF, /frankerfacez/);
  assert.match(map.BT, /betterttv/);
  assert.match(map.Shared, /7tv/);
  assert(!map.Bad);
});
test("release tags compare numerically", () => {
  assert(newer("v1.10.0", "1.9.9"));
  assert(!newer("1.2.0-beta", "1.1.0"));
  assert(!newer("1.1.0", "1.1.0"));
});
test("IRC first-msg tag is matched by message ID only in this channel", (ctx) => {
  let ws;
  const original = global.WebSocket;
  ctx.after(() => (global.WebSocket = original));
  global.WebSocket = class {
    constructor() {
      ws = this;
    }
    close() {}
  };
  const t = new Twitch(),
    ids = [];
  t.onFirst = (id) => ids.push(id);
  t.firstMessages();
  ws.onmessage({
    data: "@first-msg=1;id=A :foo PRIVMSG #miffetto :Hi\r\n@first-msg=0;id=B :foo PRIVMSG #miffetto :Hello\r\n@first-msg=1;id=C :foo PRIVMSG #else :Hi\r\n",
  });
  assert.deepEqual(ids, ["A"]);
  t.stop();
});
test("restores token only for owner, clears account after failure", async () => {
  const t = new Twitch();
  t.client = "id";
  t.token = { access_token: "test" };
  t.request = async () => ({
    client_id: "id",
    user_id: "1",
    login: "stranger",
    scopes: { includes: () => true },
  });
  await assert.rejects(t.validate());
  t.stop();
  assert.equal(t.token, null);
  assert(!t.view.ready);
});
