const assert = require("node:assert/strict"),
  test = require("node:test");
const act = require("./app/actions.cjs"),
  Twitch = require("./app/twitch.cjs");
function fake() {
  const calls = [];
  return {
    view: { ready: true },
    bot: "42",
    channel: "42",
    calls,
    helix: async (...args) => {
      calls.push(args);
      return { data: [{ is_sent: true, id: "21" }] };
    },
  };
}
test("timeout, permanent ban and unban", async () => {
  const b = fake();
  await act(b, { type: "ban", user: "21", duration: 600 });
  assert.equal(b.calls[0][1].data.duration, 600);
  await act(b, { type: "ban", user: "21", duration: 0 });
  assert.equal("duration" in b.calls[1][1].data, false);
  await act(b, { type: "unbanLogin", login: "river" });
  assert.equal(b.calls[3][2], "DELETE");
  assert.match(b.calls[3][0], /user_id=21$/);
});
test("invalid inputs never call Helix", async () => {
  const b = fake();
  for (const duration of [-1, 0.5, 1209601, NaN])
    await assert.rejects(act(b, { type: "ban", duration, user: "12" }));
  for (const a of [
    { type: "ban", duration: 0, user: "42" },
    { type: "send", value: "  " },
    { type: "delete", message: "" },
    { type: "mode", mode: "fake", value: true },
  ])
    await assert.rejects(act(b, a));
  b.bot = "99";
  await assert.rejects(act(b, { type: "clear" }));
  assert.equal(b.calls.length, 0);
});
test("delete a single message; slow mode; poll and prediction", async () => {
  const b = fake();
  await act(b, { type: "delete", message: "abc-def" });
  assert.match(b.calls[0][0], /message_id=abc-def/);
  await act(b, { type: "mode", mode: "slow_mode", value: true });
  assert.equal(b.calls[1][1].slow_mode_wait_time, 10);
  for (const type of ["poll", "prediction"])
    await act(b, { type, title: "Test", left: "A", right: "B", duration: 60 });
  assert.equal(b.calls[2][1].choices.length, 2);
  assert.equal(b.calls[3][1].prediction_window, 60);
});
test("blocked messages and network failures surface", async () => {
  const b = fake();
  b.helix = async () => ({ data: [{ is_sent: false }] });
  await assert.rejects(act(b, { type: "send", value: "hi" }));
  b.helix = async () => {
    throw Error("offline");
  };
  await assert.rejects(act(b, { type: "send", value: "hi" }), /offline/);
});
test("EventSub welcome, delivery, revocation", async (ctx) => {
  const Original = global.WebSocket;
  let ws;
  global.WebSocket = class {
    constructor() {
      ws = this;
      this.readyState = 1;
    }
    close() {
      this.readyState = 3;
      this.onclose();
    }
  };
  const t = new Twitch();
  ctx.after(() => {
    t.stop();
    global.WebSocket = Original;
  });
  t.channel = t.bot = "42";
  t.helix = fake().helix;
  let result;
  t.onEvent = (type, event) => {
    result = event;
  };
  t.connect();
  const emit = (message_type, payload) =>
    ws.onmessage({
      data: JSON.stringify({
        metadata: { message_type, subscription_type: "channel.chat.message" },
        payload,
      }),
    });
  await emit("session_welcome", { session: { id: "session" } });
  assert(t.view.ready);
  await emit("notification", { event: { message_id: "abc" } });
  assert.equal(result.message_id, "abc");
  await emit("revocation", {});
  assert(!t.view.ready);
});
