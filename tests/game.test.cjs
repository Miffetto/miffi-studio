const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { defaults, options } = require("../app/options.cjs");

test("game shortcut migrates old keys without taking over a custom binding", () => {
  const keys = ["Ctrl+Alt+G", "Alt+F8", "Ctrl+Alt+J"];
  const original = options(defaults, { keys });
  assert.deepEqual(original.keys.slice(0, 3), keys);
  assert.equal(new Set(original.keys).size, 4);
  assert.equal(defaults.keys[3], "Ctrl+Alt+G");
  assert.throws(() => options(original, { keys: [...keys, keys[0]] }));
});
test("game settings are independent and clamped", () => {
  const p = options(defaults, {
    gameX: -20,
    gameY: 101,
    gameCount: 25,
    gameSize: 36,
    gameOpacity: 1,
    gameWidth: 10000,
  });
  assert.deepEqual(
    [p.gameX, p.gameY, p.gameCount, p.gameSize, p.gameOpacity, p.gameWidth],
    [0, 100, 6, 19, 20, 480],
  );
  assert.equal(p.opacity, 100);
});
function fixture() {
  const { GameChat } = require("../app/game.cjs");
  const trace = [],
    windows = [];
  class MockWindow extends EventEmitter {
    constructor(opts) {
      super();
      windows.push(this);
      this.opts = opts;
      this.webContents = new EventEmitter();
      this.webContents.setAudioMuted = (v) => assert.equal(v, true);
      this.webContents.setWindowOpenHandler = () => {};
      this.webContents.send = (key, data) => {
        this.packet = data;
        trace.push("data");
      };
    }
    setIgnoreMouseEvents(v) {
      assert.equal(v, true);
      trace.push("ignore");
    }
    setAlwaysOnTop(v) {
      assert.equal(v, true);
      trace.push("top");
    }
    setBounds(value) {
      this.bounds = value;
    }
    loadFile() {
      return Promise.resolve();
    }
    isDestroyed() {
      return !!this.dead;
    }
    showInactive() {
      this.visible = true;
      trace.push("show");
    }
    hide() {
      this.visible = false;
    }
    destroy() {
      this.dead = true;
      this.emit("closed");
    }
  }
  const game = new GameChat(
    MockWindow,
    () => ({ x: 0, y: 0, width: 1280, height: 720 }),
    () => defaults,
    () => {},
  );
  return { game, windows, trace };
}
const message = (i, who = "Ира") => ({
  message_id: String(i),
  chatter_user_name: who,
  chatter_user_id: String(i % 2),
  message: { text: "Удачи " + i },
  badges: [{ set_id: "vip" }],
  other: "ignored",
});
test("game is transparent, immune to focus and mouse before its first frame", async () => {
  const { game, windows, trace } = fixture();
  game.add(message(0));
  game.toggle();
  await Promise.resolve();
  const w = windows[0];
  for (const [key, value] of Object.entries({
    focusable: false,
    frame: false,
    resizable: false,
    transparent: true,
    show: false,
    skipTaskbar: true,
    hasShadow: false,
  }))
    assert.equal(w.opts[key], value, key);
  assert.equal(w.opts.webPreferences.sandbox, true);
  assert.equal(w.opts.webPreferences.nodeIntegration, false);
  assert(
    trace.indexOf("ignore") >= 0 &&
      trace.indexOf("ignore") < trace.indexOf("show"),
  );
  assert(trace.indexOf("top") < trace.indexOf("show"));
  assert(w.visible);
  assert.deepEqual(w.packet.rows, [{ author: "Ира", text: "Удачи 0" }]);
  game.toggle();
  assert(!w.visible);
  assert(game.active);
  game.toggle();
  assert(w.visible);
  game.stop();
  assert(w.dead);
  assert(!game.active);
});
test("hiding or exiting before the overlay has loaded cannot bring it back", async () => {
  const { game, windows } = fixture();
  game.toggle();
  game.toggle();
  await Promise.resolve();
  assert(!windows[0].visible);
  game.stop();
  game.toggle();
  game.stop();
  await Promise.resolve();
  assert(!windows[1].visible);
});
test("only recent lines are shown, moderation clears them immediately, demo stays separate", async () => {
  const { game, windows } = fixture();
  for (let i = 0; i < 500; i++) game.add(message(i));
  game.toggle();
  await Promise.resolve();
  const w = windows[0];
  assert.equal(w.packet.rows.length, defaults.gameCount);
  assert.equal(w.packet.rows.at(-1).text, "Удачи 499");
  game.remove("499");
  assert.equal(w.packet.rows.at(-1).text, "Удачи 498");
  game.remove(null, "0");
  assert(w.packet.rows.every((x) => Number(x.text.split(" ")[1]) % 2));
  game.demo([message(55)]);
  game.add(message(80));
  game.remove();
  assert.equal(w.packet.rows[0].text, "Удачи 55");
  game.demo(null);
  assert.equal(w.packet.rows.length, 0);
  game.stop();
});
test("overlay stays inside the display after changing resolution and scale", () => {
  const { gameBounds } = require("../app/game.cjs");
  for (const [x, y, width, height] of [
    [0, 0, 1920, 1080],
    [-1920, 0, 1536, 864],
    [210, 42, 640, 480],
    [0, 0, 320, 220],
  ])
    for (const gameX of [0, 50, 100])
      for (const gameY of [0, 50, 100]) {
        const rect = gameBounds(
          { x, y, width, height },
          {
            ...defaults,
            gameX,
            gameY,
            gameSize: 19,
            gameCount: 6,
            gameWidth: 480,
          },
        );
        assert(
          rect.x >= x &&
            rect.y >= y &&
            rect.x + rect.width <= x + width &&
            rect.y + rect.height <= y + height,
        );
        assert(Object.values(rect).every(Number.isInteger));
      }
});
