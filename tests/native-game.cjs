// Windows only. All windows and data here belong to the test process.
// Test Windows hit testing without moving the real pointer or sending any clicks.
const { app, BrowserWindow, screen } = require("electron");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const { GameChat, gameBounds } = require("../app/game.cjs");
const { defaults } = require("../app/options.cjs");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "miffi-overlay-"));
app.setPath("userData", dir);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const id = (w) => w.getNativeWindowHandle().readBigUInt64LE().toString();
const log = (line) =>
  fs.appendFileSync(path.join(dir, "result.log"), line + "\n");
app
  .whenReady()
  .then(async () => {
    const area = () => screen.getPrimaryDisplay().bounds;
    const config = { ...defaults, gameX: 91, gameY: 49 };
    const b = gameBounds(area(), config);
    const target = new BrowserWindow({
      ...b,
      x: b.x - 12,
      y: b.y - 12,
      width: b.width + 24,
      height: b.height + 24,
      show: false,
      frame: false,
      autoHideMenuBar: true,
      backgroundColor: "#2C403B",
      skipTaskbar: true,
      webPreferences: { sandbox: true },
    });
    await target.loadURL("data:text/html,<body style='background:%232C403B'>");
    target.setAlwaysOnTop(true, "floating");
    target.showInactive();
    const game = new GameChat(
      BrowserWindow,
      area,
      () => config,
      () => {},
    );
    const demo = [
      ["river", "Сколько до следующей звезды?"],
      ["luna", "@miffetto на ком следующая катка?"],
      ["nox", "Удачного стрима!"],
      ["atlas", "Кто на мид?"],
    ];
    game.demo(
      demo.map(([chatter_user_name, text]) => ({
        chatter_user_name,
        message: { text },
      })),
    );
    game.toggle();
    for (let i = 0; i < 80 && !game.ready; i++) await wait(50);
    const w = game.win;
    if (!game.ready) throw Error("window failed to load");
    await wait(400);
    const inspect = async () => {
      const state = await w.webContents.executeJavaScript(
        "({n:document.querySelectorAll('#lines>div').length,controls:document.querySelectorAll('input,button,a,textarea').length,motion:document.getAnimations().length,bridge:!!window.studio})",
      );
      log(
        JSON.stringify({
          ...state,
          visible: w.isVisible(),
          focusable: w.isFocusable(),
          focused: w.isFocused(),
          muted: w.webContents.isAudioMuted(),
          top: w.isAlwaysOnTop(),
        }),
      );
      if (
        !w.isVisible() ||
        w.isFocused() ||
        w.isFocusable() ||
        !w.webContents.isAudioMuted() ||
        !w.isAlwaysOnTop() ||
        state.n !== 4 ||
        state.controls ||
        state.motion ||
        state.bridge
      )
        throw Error("unprotected window");
    };
    await inspect();
    const frame = await w.webContents.capturePage();
    const pixels = frame.toBitmap(),
      { width, height } = frame.getSize();
    const points = [];
    for (let y = 1; y < height; y += 8)
      for (let x = 2; x < width; x += 8)
        if (pixels[(y * width + x) * 4 + 3] > 90)
          points.push([x / width, y / height]);
    if (points.length < 4) throw Error("text missing from transparent window");
    fs.writeFileSync(path.join(dir, "overlay.png"), frame.toPNG());
    const probe = async (index) => {
      const name = "step" + index;
      fs.writeFileSync(
        path.join(dir, name + ".json"),
        JSON.stringify({
          chat: id(w),
          target: id(target),
          points: points.slice(0, 100),
        }),
      );
      for (let ticks = 0; ticks < 100; ticks++) {
        if (fs.existsSync(path.join(dir, name + ".ok"))) return;
        await wait(50);
      }
      throw Error("No response from hit test");
    };
    await probe(1);
    game.toggle();
    if (w.isVisible()) throw Error("still visible");
    game.toggle();
    await wait(180);
    await inspect();
    await probe(2);
    game.stop();
    target.destroy();
    log("OK");
    app.quit();
  })
  .catch((e) => {
    log(e.stack);
    app.exit(1);
  });
