const { DatabaseSync } = require("node:sqlite");
const day = 86400000;
function classify(type, e) {
  const name =
    e.user_name ||
    e.from_broadcaster_user_name ||
    e.chatter_user_name ||
    "Аноним";
  const details = {
    "channel.follow": ["follow", "Новый фолловер"],
    "channel.raid": ["raid", "Рейд · " + e.viewers + " зр."],
    "channel.subscribe": e.is_gift ? null : ["sub", "Подписка"],
    "channel.subscription.gift": ["gift", "Подарочные подписки × " + e.total],
    "channel.subscription.message": [
      "sub",
      "Продление · " + e.cumulative_months + " мес.",
    ],
    "channel.cheer": ["bits", "Cheers · " + e.bits + " бит"],
    "channel.channel_points_custom_reward_redemption.add": [
      "points",
      e.reward?.title + " · " + e.reward?.cost + " баллов",
    ],
    "channel.channel_points_automatic_reward_redemption.add": [
      "points",
      "Награда · " + e.reward?.cost + " баллов",
    ],
    first: ["first", e.message?.text],
    mod: ["mod", e.message?.text],
    donation: ["money", e.amount + " " + e.currency],
  }[type];
  if (details)
    return {
      kind: details[0],
      name,
      detail: details[1],
      amount: type === "donation" ? Number(e.amount) : undefined,
      currency: e.currency,
    };
}
class Archive {
  constructor(file) {
    this.db = new DatabaseSync(file);
    this.db.exec(
      "PRAGMA journal_mode=WAL; PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS chat(id TEXT PRIMARY KEY, uid TEXT, at INTEGER, body TEXT, data TEXT); CREATE INDEX IF NOT EXISTS chat_time ON chat(at); CREATE TABLE IF NOT EXISTS feed(id TEXT PRIMARY KEY, at INTEGER, message TEXT, data TEXT, seen INTEGER DEFAULT 0); CREATE INDEX IF NOT EXISTS feed_time ON feed(at); CREATE TABLE IF NOT EXISTS shows(id TEXT PRIMARY KEY, at INTEGER, data TEXT); CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY,v TEXT)",
    );
    this.live = null;
  }
  get(k) {
    const row = this.db.prepare("SELECT v FROM kv WHERE k=?").get(k);
    return row ? JSON.parse(row.v) : null;
  }
  set(k, v) {
    if (v == null) this.db.prepare("DELETE FROM kv WHERE k=?").run(k);
    else
      this.db
        .prepare("INSERT OR REPLACE INTO kv VALUES(?,?)")
        .run(k, JSON.stringify(v));
  }
  prune(days, at = Date.now()) {
    for (const table of ["chat", "feed", "shows"])
      this.db
        .prepare("DELETE FROM " + table + " WHERE at<?")
        .run(at - days * day);
  }
  search(q = "", uid = "", offset = 0) {
    return this.db
      .prepare(
        "SELECT data FROM chat WHERE instr(body,?) AND (?='' OR uid=?) ORDER BY at DESC,rowid DESC LIMIT 100 OFFSET ?",
      )
      .all(q.trim().toLowerCase(), uid, uid, offset)
      .map((r) => JSON.parse(r.data));
  }
  recent() {
    return this.db
      .prepare("SELECT data FROM chat ORDER BY at DESC,rowid DESC LIMIT 500")
      .all()
      .reverse()
      .map((r) => JSON.parse(r.data));
  }
  save() {
    if (this.live)
      this.db
        .prepare("INSERT OR REPLACE INTO shows VALUES(?,?,?)")
        .run(this.live.id, this.live.last, JSON.stringify(this.live));
  }
  sample(stream, score, now = Date.now()) {
    if (!stream) {
      if (this.live) {
        this.live.last = now;
        this.live.finished = true;
        this.save();
      }
      this.live = null;
      return;
    }
    const id = String(stream.id);
    if (this.live?.id !== id) {
      const prev = this.db.prepare("SELECT data FROM shows WHERE id=?").get(id);
      this.live = prev
        ? JSON.parse(prev.data)
        : {
            id,
            start: Date.parse(stream.started_at) || now,
            first: now,
            last: now,
            total: 0,
            samples: 0,
            peak: 0,
            messages: 0,
            follow: 0,
            sub: 0,
            raid: 0,
            money: {},
            wins: 0,
            losses: 0,
            mmr: 0,
            history: [],
          };
    }
    const s = this.live;
    s.finished = false;
    s.title = stream.title;
    s.last = now;
    s.samples++;
    s.total += stream.viewer_count;
    s.peak = Math.max(s.peak, stream.viewer_count);
    s.history.push(stream.viewer_count);
    if (s.history.length > 120) s.history.shift();
    this.score(score, now);
    this.save();
  }
  score(score, now = Date.now()) {
    const s = this.live;
    if (!s || !score) return;
    const old = s.baseline;
    if (old && score.rev === old.rev) return;
    if (old && score.w >= old.w && score.l >= old.l) {
      s.wins += score.w - old.w;
      s.losses += score.l - old.l;
      s.mmr += score.m - old.m;
    }
    s.baseline = { w: score.w, l: score.l, m: score.m, rev: score.rev };
    s.last = now;
    this.save();
  }
  shows() {
    return this.db
      .prepare("SELECT data FROM shows ORDER BY at DESC")
      .all()
      .map((r) => JSON.parse(r.data));
  }
  message(m) {
    const body = [m.chatter_user_name, m.chatter_user_login, m.message.text]
      .join(" ")
      .toLowerCase();
    if (
      !this.db
        .prepare("INSERT OR IGNORE INTO chat VALUES(?,?,?,?,?)")
        .run(m.message_id, m.chatter_user_id, m.at, body, JSON.stringify(m))
        .changes
    )
      return false;
    if (this.live) {
      this.live.messages++;
      this.save();
    }
    return true;
  }
  first(id) {
    const row = this.db.prepare("SELECT data FROM chat WHERE id=?").get(id);
    if (!row) return;
    const m = JSON.parse(row.data);
    if (m.first) return;
    m.first = true;
    this.db
      .prepare("UPDATE chat SET data=? WHERE id=?")
      .run(JSON.stringify(m), id);
    return m;
  }
  remove(id, uid) {
    if (id) this.db.prepare("DELETE FROM feed WHERE message=?").run(id);
    else if (uid)
      this.db
        .prepare(
          "DELETE FROM feed WHERE message IN (SELECT id FROM chat WHERE uid=?)",
        )
        .run(uid);
    else this.db.exec("DELETE FROM feed WHERE message IS NOT NULL");
    if (id) this.db.prepare("DELETE FROM chat WHERE id=?").run(id);
    else if (uid) this.db.prepare("DELETE FROM chat WHERE uid=?").run(uid);
    else this.db.exec("DELETE FROM chat");
  }
  event(id, type, e, at = Date.now(), historical = false) {
    const row = classify(type, e);
    if (!row) return;
    Object.assign(row, { id, at, seen: historical });
    if (
      !this.db
        .prepare("INSERT OR IGNORE INTO feed VALUES(?,?,?,?,?)")
        .run(id, at, e.message_id || null, JSON.stringify(row), +historical)
        .changes
    )
      return;
    const s = this.live;
    if (s && !historical && at >= s.start) {
      if (["follow", "sub", "raid"].includes(row.kind)) s[row.kind]++;
      if (row.kind === "gift") s.sub += e.total;
      if (
        row.kind === "money" &&
        /^[A-Z]{3,5}$/.test(e.currency) &&
        Number.isFinite(row.amount)
      )
        s.money[e.currency] =
          Math.round(((s.money[e.currency] || 0) + row.amount) * 100) / 100;
      this.save();
    }
    return row;
  }
  feed(limit = 300) {
    return this.db
      .prepare("SELECT data,seen FROM feed ORDER BY at DESC,rowid DESC LIMIT ?")
      .all(limit)
      .map((r) => ({ ...JSON.parse(r.data), seen: !!r.seen }));
  }
  read(id) {
    if (id) this.db.prepare("UPDATE feed SET seen=1 WHERE id=?").run(id);
    else this.db.exec("UPDATE feed SET seen=1");
  }
  close() {
    this.db.close();
  }
}
module.exports = { Archive, classify };
