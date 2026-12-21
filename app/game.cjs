"use strict";
const path = require("node:path");

// All coordinates are device-independent pixels. X and Y are fractions of
// the free space, not screen coordinates, so 100% still keeps the text inside.
function gameBounds(area, prefs) {
  const inset = Math.min(
    18,
    Math.floor(Math.min(area.width, area.height) / 16),
  );
  const width = Math.min(prefs.gameWidth, area.width - inset * 2);
  const height = Math.min(
    (Math.ceil(prefs.gameSize * 1.4) * 2 + 4) * prefs.gameCount + 12,
    area.height - inset * 2,
  );
  return {
    x:
      area.x +
      inset +
      Math.round(((area.width - width - 2 * inset) * prefs.gameX) / 100),
    y:
      area.y +
      inset +
      Math.round(((area.height - height - 2 * inset) * prefs.gameY) / 100),
    width,
    height,
  };
}
function line(m) {
  return {
    author:
      String(m.chatter_user_name || "").trim() ||
      m.chatter_user_login ||
      "Зритель",
    text: String(m.message?.text || "")
      .replace(/\s+/g, " ")
      .trim(),
  };
}

class GameChat {
  constructor(Window, display, settings, onMode) {
    this.Window = Window;
    this.display = display;
    this.settings = settings;
    this.onMode = onMode;
    this.live = [];
    this.examples = null;
    this.active = false;
    this.visible = false;
    this.ready = false;
  }
  // Only current-session messages can reach the game display. Never expose
  // archived text, other events, account metadata or commands to its renderer.
  add(m) {
    this.live.push({ id: m.message_id, user: m.chatter_user_id, ...line(m) });
    if (this.live.length > 48) this.live.shift();
    if (this.active && this.visible && !this.examples && !this.timer)
      this.timer = setTimeout(() => this.paint(), 850);
  }
  remove(id, user) {
    this.live = this.live.filter((m) =>
      id ? m.id !== id : user ? m.user !== user : false,
    );
    if (!this.examples) this.paint();
  }
  demo(rows) {
    this.examples = Array.isArray(rows) ? rows.slice(-6).map(line) : null;
    this.paint();
  }
  paint() {
    clearTimeout(this.timer);
    this.timer = null;
    if (!this.visible || !this.ready || this.win?.isDestroyed()) return;
    const { gameCount, gameSize, gameOpacity } = this.settings();
    const rows = (this.examples || this.live)
      .slice(-gameCount)
      .map(({ author, text }) => ({ author, text }));
    this.win.webContents.send("lines", {
      rows,
      size: gameSize,
      opacity: gameOpacity,
    });
  }
  reposition() {
    if (!this.active || this.win.isDestroyed()) return;
    this.win.setBounds(gameBounds(this.display(), this.settings()));
    this.paint();
  }
  show() {
    if (!this.visible || !this.ready || this.win.isDestroyed()) return;
    // Never enable input, even temporarily for moving/resizing.
    this.win.setIgnoreMouseEvents(true);
    this.win.setAlwaysOnTop(true, "screen-saver");
    this.reposition();
    this.win.showInactive();
  }
  toggle() {
    if (this.active) {
      this.visible = !this.visible;
      if (this.visible) this.show();
      else this.win.hide();
      this.onMode(true, this.visible);
      return;
    }
    const w = new this.Window({
      ...gameBounds(this.display(), this.settings()),
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: "#00000000",
      hasShadow: false,
      focusable: false,
      skipTaskbar: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      autoHideMenuBar: true,
      title: "Miffi · Игровой чат",
      webPreferences: {
        preload: path.join(__dirname, "game-preload.cjs"),
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        devTools: false,
        spellcheck: false,
      },
    });
    this.win = w;
    w.setIgnoreMouseEvents(true);
    w.webContents.setAudioMuted(true);
    w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    w.webContents.on("will-navigate", (e) => e.preventDefault());
    w.once("closed", () => {
      if (this.win === w) this.stop();
    });
    w.webContents.once("render-process-gone", () => {
      if (this.win === w) this.stop();
    });
    this.active = this.visible = true;
    this.onMode(true, true);
    w.loadFile(path.join(__dirname, "game.html"))
      .then(() => {
        if (this.win !== w || w.isDestroyed()) return;
        this.ready = true;
        this.show();
      })
      .catch(() => {
        if (this.win === w) this.stop();
      });
  }
  stop() {
    if (!this.active) return;
    clearTimeout(this.timer);
    this.timer = null;
    this.active = this.visible = this.ready = false;
    const old = this.win;
    this.win = null;
    if (!old.isDestroyed()) old.destroy();
    this.onMode(false, false);
  }
}
module.exports = { GameChat, gameBounds };
