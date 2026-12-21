"use strict";
const {
  app,
  BrowserWindow,
  Tray,
  Menu,
  globalShortcut,
  ipcMain,
  shell,
  session,
} = require("electron");
const path = require("node:path"),
  http = require("node:http");
const Twitch = require("./twitch.cjs"),
  act = require("./actions.cjs");
const icon = path.join(__dirname, "cat.png"),
  local = "http://127.0.0.1:17920";
let win,
  tray,
  t = new Twitch(),
  score = null,
  info = {},
  emotes = {},
  avatars = {},
  pass = false,
  compact = false,
  normal,
  timer,
  quitting = false;
const hotkeys = [];

const { Archive } = require("./archive.cjs"),
  { defaults, options, emoteMap } = require("./options.cjs");
const updates = require(path.join(app.getAppPath(), "updater.cjs")).current;
const { GameChat } = require("./game.cjs");
const { safeStorage, screen, dialog } = require("electron");
const preview = process.argv.includes("--preview");
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
let scoreRequest,
  archive,
  prefs = defaults,
  services = {},
  watching = false,
  modeBounds = {},
  layoutTimer,
  viewTimer,
  statsTimer,
  emoteSeq = 0;
const early = new Set(),
  pendingUsers = new Set();
const game = new GameChat(
  BrowserWindow,
  () => screen.getPrimaryDisplay().bounds,
  () => prefs,
  (active, visible) => {
    if (quitting || !win || win.isDestroyed()) return;
    win.webContents.setAudioMuted(active);
    if (active) {
      if (!preview)
        for (const key of prefs.keys.slice(1, 3))
          globalShortcut.unregister(key);
      if (pass) togglePass(false);
      if (win.isVisible()) win.hide();
    } else if (!preview) shortcuts(prefs.keys);
    patch(active ? { gaming: true } : state());
    tray?.setToolTip(
      active
        ? visible
          ? "Miffi · Чат поверх игры"
          : "Miffi · Игровой чат скрыт"
        : "Miffi Studio",
    );
    if (tray) trayMenu();
  },
);
function toggleGame() {
  if (!game.active && !game.examples && !t.view.ready) {
    if (win.isVisible() && win.isFocused()) patch({ gameHint: true });
    return;
  }
  game.toggle();
}
function restore() {
  const wasPlaying = game.active;
  game.stop();
  togglePass(false);
  if (wasPlaying && compact) toggleCompact();
  show();
}
function trayMenu() {
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Открыть Miffi", click: restore },
      {
        label: game.active
          ? game.visible
            ? "Скрыть игровой чат"
            : "Показать игровой чат"
          : "Игровой чат",
        click: () => {
          if (game.active || game.examples || t.view.ready) toggleGame();
          else {
            restore();
            patch({ gameHint: true });
          }
        },
      },
      {
        label: "Компактный чат",
        click: () => {
          restore();
          if (!compact) toggleCompact();
        },
      },
      { type: "separator" },
      { label: "Выход", click: () => app.quit() },
    ]),
  );
}
function send(key, data) {
  // The hidden studio is resynchronised once on exit. Keep the game path text-only.
  if (game.active && !(key === "patch" && data.gaming)) return;
  if (win && !win.isDestroyed() && !quitting) win.webContents.send(key, data);
}
function patch(data) {
  send("patch", data);
}
function updateView() {
  clearTimeout(viewTimer);
  viewTimer = setTimeout(() => patch({ view: { ...t.view } }), 20);
}
function summary() {
  if (game.active) return;
  if (!statsTimer)
    statsTimer = setTimeout(() => {
      statsTimer = null;
      patch({ currentShow: archive.live, active: archive.live?.id });
    }, 750);
}
function event(id, type, e, at, historical) {
  const row = archive.event(id, type, e, at, historical);
  if (!row) return;
  send("reaction", row);
  summary();
}
function first(id) {
  const m = archive.first(id);
  if (m) {
    send("chat", { first: id });
    event("first:" + id, "first", m, m.at);
  } else {
    early.add(id);
    if (early.size > 250) early.delete(early.values().next().value);
  }
}
function vault(key, value) {
  if (!prefs.remember || !value) {
    archive.set(key, null);
    return;
  }
  if (!safeStorage.isEncryptionAvailable())
    throw Error("Хранилище Windows недоступно");
  archive.set(
    key,
    safeStorage.encryptString(JSON.stringify(value)).toString("base64"),
  );
}
function unlock(key) {
  const data = archive.get(key);
  if (prefs.remember && data)
    try {
      return JSON.parse(safeStorage.decryptString(Buffer.from(data, "base64")));
    } catch {
      archive.set(key, null);
    }
}
function layout() {
  if (!win || win.isDestroyed() || win.isMinimized()) return;
  modeBounds[compact ? "small" : "normal"] = win.getNormalBounds();
  if (!compact) modeBounds.max = win.isMaximized();
  archive.set("bounds", modeBounds);
}
function bounds(small) {
  const el = modeBounds[small ? "small" : "normal"];
  const area = (el ? screen.getDisplayMatching(el) : screen.getPrimaryDisplay())
    .workArea;
  const width = Math.min(
    area.width,
    Math.max(small ? 320 : 840, el?.width || (small ? 385 : 1170)),
  );
  const height = Math.min(
    area.height,
    Math.max(small ? 360 : 565, el?.height || (small ? 590 : 770)),
  );
  const x = Math.min(
    area.x + area.width - width,
    Math.max(area.x, el?.x ?? Math.round(area.x + (area.width - width) / 2)),
  );
  const y = Math.min(
    area.y + area.height - height,
    Math.max(area.y, el?.y ?? Math.round(area.y + (area.height - height) / 2)),
  );
  return { x, y, width, height };
}
function toggleCompact() {
  layout();
  const restoreMax = normal;
  if (!compact) normal = win.isMaximized();
  if (win.isMaximized()) win.unmaximize();
  compact = !compact;
  win.setMinimumSize(...(compact ? [320, 360] : [840, 565]));
  win.setBounds(bounds(compact));
  if (!compact && restoreMax) win.maximize();
  win.setAlwaysOnTop(compact || prefs.pin, "screen-saver");
  patch({ compact, pinned: win.isAlwaysOnTop() });
}
function shortcuts(keys) {
  if (preview) {
    hotkeys.splice(0, hotkeys.length, ...keys.keys());
    return;
  }
  globalShortcut.unregisterAll();
  hotkeys.length = 0;
  const actions = [
    () =>
      win.isVisible() && !win.isMinimized() && !game.active && !pass
        ? win.hide()
        : restore(),
    () => {
      if (game.active) return;
      restore();
      toggleCompact();
    },
    () => {
      if (!game.active) togglePass(!pass);
    },
    toggleGame,
  ];
  for (const [i, key] of keys.entries())
    if (globalShortcut.register(key, actions[i])) hotkeys.push(i);
}
function configure(changes) {
  const p = options(prefs, changes);
  if (p.remember && !safeStorage.isEncryptionAvailable())
    throw Error("Хранилище Windows недоступно");
  if (changes.keys) {
    shortcuts(p.keys);
    if (hotkeys.length !== p.keys.length && !preview) {
      shortcuts(prefs.keys);
      throw Error("Сочетание занято. Выбери другое.");
    }
  }
  const old = prefs;
  prefs = p;
  archive.set("prefs", p);
  if (game.active) game.reposition();
  if (p.remember !== old.remember) {
    vault(
      "twitch",
      t.view.login && t.token ? { client: t.client, token: t.token } : null,
    );
    vault("donation", donationKey);
  }
  if (p.days !== old.days) prune();
  if (p.opacity !== old.opacity) win.setOpacity(p.opacity / 100);
  if (p.pin !== old.pin) win.setAlwaysOnTop(p.pin, "screen-saver");
  if (["ffz", "bttv", "seven"].some((k) => p[k] !== old[k]) && t.channel)
    seven(t);
  if (!p.dota && old.dota) scoreRequest?.destroy();
  if (p.dota && !watching && !preview) watchScore();
  patch({ prefs, hotkeys, pinned: win.isAlwaysOnTop() });
}
function prune() {
  archive.prune(prefs.days);
  patch({
    activity: archive.feed(10000),
    chat: archive.recent(),
    shows: archive.shows(),
  });
}
const serviceNames = { bot: "Бот Miffi", mmr: "Пульт Dota 2" };
async function service(a) {
  if (!Object.hasOwn(serviceNames, a.key)) return;
  if (a.action === "choose") {
    const r = await dialog.showOpenDialog(win, {
      title: "Выбрать файл запуска · " + serviceNames[a.key],
      properties: ["openFile"],
      filters: [{ name: "Файл запуска", extensions: ["cmd", "bat", "exe"] }],
    });
    if (!r.canceled) {
      const file = r.filePaths[0];
      if (!/^[a-z]:\\.+\.(cmd|bat|exe)$/i.test(file))
        throw Error("Выбери локальный файл");
      services[a.key] = file;
    }
  } else if (a.action === "forget") delete services[a.key];
  else if (a.action === "start" && services[a.key]) {
    const file = services[a.key];
    const r = await dialog.showMessageBox(win, {
      type: "question",
      message: "Запустить " + serviceNames[a.key] + "?",
      detail: file,
      buttons: ["Отмена", "Запустить"],
      defaultId: 0,
      cancelId: 0,
    });
    if (r.response === 1 && (await shell.openPath(file)))
      throw Error("Не удалось запустить сервис");
  }
  archive.set("services", services);
  patch({ services });
}

let donationKey = "",
  donations = [],
  donationStatus = "";
async function readDonations() {
  const token = donationKey;
  if (!token) return;
  try {
    const res = await fetch(
      "https://www.donationalerts.com/api/v1/alerts/donations",
      {
        headers: { Authorization: "Bearer " + token },
        redirect: "error",
        signal: AbortSignal.timeout(8500),
      },
    );
    if (!res.ok) {
      if ([401, 403].includes(res.status) && token === donationKey) {
        donationKey = "";
        vault("donation", null);
        donationStatus = "Токен отклонён. Подключись заново.";
      }
      throw Error();
    }
    const data = await res.json();
    if (token !== donationKey) return;
    const seeded = !!archive.get("seeded");
    for (const d of data.data.slice(0, 20).reverse())
      if (d.id != null)
        event(
          "da:" + d.id,
          "donation",
          { user_name: d.username, amount: d.amount, currency: d.currency },
          Date.parse(
            String(d.created_at).replace(" ", "T") +
              (/Z|[+-]\d\d:\d\d$/.test(d.created_at) ? "" : "Z"),
          ) || Date.now(),
          !seeded,
        );
    archive.set("seeded", true);
    vault("donation", token);
    donations = data.data.slice(0, 20).map((d) => ({
      name: d.username || "Аноним",
      amount: d.amount,
      currency: d.currency,
      at: d.created_at,
    }));
    donationStatus =
      "Последние донаты · обновлено " + new Date().toLocaleTimeString("ru-RU");
  } catch {
    if (token === donationKey) {
      donationStatus = "DonationAlerts недоступен. Повтор через 30 секунд.";
    }
  } finally {
    patch({ donations, donationStatus });
  }
}
setInterval(readDonations, 30000).unref();
function state() {
  return {
    donations,
    donationStatus,
    view: { ...t.view },
    prefs,
    services,
    version: updates.version,
    shows: archive.shows(),
    active: archive.live?.id,
    score,
    info,
    activity: archive.feed(10000),
    chat: archive.recent(),
    emotes,
    avatars,
    pass,
    compact,
    gaming: game.active,
    hotkeys,
    pinned: win.isAlwaysOnTop(),
    startup: app.isPackaged && app.getLoginItemSettings().openAtLogin,
  };
}
function show() {
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}
function togglePass(v) {
  pass = v;
  win.setIgnoreMouseEvents(v, { forward: true });
  win.webContents.send("pass", v);
}
function watchScore() {
  if (!prefs.dota || quitting) {
    watching = false;
    return;
  }
  watching = true;
  const req = (scoreRequest = http.get(local + "/events", (res) => {
    if (res.statusCode !== 200) {
      res.resume();
      return;
    }
    let buf = "";
    res.setEncoding("utf8");
    res.on("data", (chunk) => {
      buf += chunk;
      if (buf.length > 65536) return req.destroy();
      const lines = buf.split("\n");
      buf = lines.pop();
      for (const line of lines)
        if (line.startsWith("data: ")) {
          try {
            const s = JSON.parse(line.slice(6));
            if ([s.m, s.w, s.l, s.rev].every(Number.isInteger)) {
              score = s;
              archive.score(score);
              summary();
              patch({ score });
            }
          } catch {
            score = null;
          }
        }
    });
  }));
  req.setTimeout(30000, () => req.destroy());
  req.on("error", () => {});
  req.on("close", () => {
    score = null;
    patch({ score });
    if (!quitting) setTimeout(watchScore, 3000);
  });
}
async function result(a) {
  if (
    !score ||
    a.rev !== score.rev ||
    !["win", "loss", "reset", "pause"].includes(a.value)
  )
    throw Error("Проверь счёт и подключение пульта");
  const r = await fetch(local + "/save", {
    method: "POST",
    headers: { Origin: local, "Content-Type": "application/json" },
    body: JSON.stringify({ ...score, action: a.value }),
    redirect: "error",
    signal: AbortSignal.timeout(3000),
  });
  if (!r.ok) throw Error("Не удалось изменить счёт. Проверь пульт.");
}
async function refresh(bot = t) {
  if (!bot.view.ready || bot !== t) return;
  const id = bot.channel;
  await Promise.all(
    Object.entries({
      stream: "streams?user_id=" + id,
      channel: "channels?broadcaster_id=" + id,
      modes: "chat/settings?broadcaster_id=" + id + "&moderator_id=" + id,
      polls: "polls?broadcaster_id=" + id + "&first=1",
      predictions: "predictions?broadcaster_id=" + id + "&first=1",
    }).map(async ([k, url]) => {
      try {
        const r = await bot.helix(url);
        if (t === bot && bot.view.ready) {
          info[k] = r.data?.[0] || null;
          if (k === "stream") archive.sample(info.stream, score);
        }
      } catch {
        if (t === bot) info[k] = null;
      }
    }),
  );
  if (bot === t) {
    patch({ info, shows: archive.shows(), active: archive.live?.id });
  }
}
async function seven(bot) {
  const seq = ++emoteSeq,
    map = await emoteMap(bot.channel, prefs);
  if (t === bot && seq === emoteSeq) {
    emotes = map;
    patch({ emotes });
  }
}
function reset() {
  game.remove();
  t.stop();
  t = new Twitch();
  info = {};
  archive.live = null;
  early.clear();
  pendingUsers.clear();
  avatars = {};
  emotes = {};
  clearTimeout(timer);
  timer = null;
  patch({ view: { ...t.view }, info, emotes, avatars, active: null });
}
function connect(value, saved) {
  if (!/^[a-z0-9]{20,50}$/i.test(value)) throw Error("Проверь Client ID");
  reset();
  const bot = t;
  bot.onToken = (client, token) => {
    if (t === bot) vault("twitch", { client, token });
  };
  bot.onChange = () => {
    if (bot !== t) return;
    if (!bot.view.ready && archive.live) {
      archive.live = null;
      info.stream = null;
      patch({ active: null, info });
    }
    if (!bot.view.ready) game.remove();
    updateView();
  };
  bot.onFirst = (id) => {
    if (bot === t) first(id);
  };
  bot.onReady = () => {
    refresh(bot);
    seven(bot);
  };
  bot.onEvent = (type, e, eventId) => {
    if (t !== bot) return;
    if (type === "channel.chat.message") {
      const msg = {
        ...e,
        first: early.delete(e.message_id) || !!e.is_first_message,
        at: Date.now(),
      };
      if (!archive.message(msg)) return;
      game.add(msg);
      send("chat", { add: msg });
      summary();
      if (msg.first) event("first:" + e.message_id, "first", msg, msg.at);
      if (e.badges?.some((b) => b.set_id === "moderator"))
        event("mod:" + e.message_id, "mod", msg, msg.at);
      if (!avatars[e.chatter_user_id]) pendingUsers.add(e.chatter_user_id);
      if (!timer && pendingUsers.size)
        timer = setTimeout(async () => {
          timer = null;
          const ids = [...pendingUsers].slice(0, 100);
          for (const id of ids) pendingUsers.delete(id);
          if (!ids.length) return;
          try {
            const users = await bot.helix("users?id=" + ids.join("&id="));
            if (bot === t) {
              const updated = {};
              for (const u of users.data)
                updated[u.id] = avatars[u.id] = u.profile_image_url;
              patch({ updated });
            }
          } catch {}
        }, 900);
    } else if (type.startsWith("channel.chat.")) {
      const id = type === "channel.chat.message_delete" ? e.message_id : null;
      const uid =
        type === "channel.chat.clear_user_messages" ? e.target_user_id : null;
      if (!id && !uid && type !== "channel.chat.clear") return;
      archive.remove(id, uid);
      game.remove(id, uid);
      if (!game.active)
        patch({ activity: archive.feed(10000), chat: archive.recent() });
    } else event(eventId, type, e);
  };
  bot.start(value, saved);
}
async function run(a) {
  switch (a.type) {
    case "prefs":
      configure(a.value);
      break;
    case "service":
      await service(a);
      break;
    case "search":
      return archive.search(
        String(a.q || "").slice(0, 500),
        String(a.uid || ""),
        Math.max(0, Number(a.offset) | 0),
      );
    case "read":
      archive.read(a.id);
      patch({ marked: a.id || "*" });
      break;
    case "min":
      win.minimize();
      break;
    case "max":
      win.isMaximized() ? win.unmaximize() : win.maximize();
      break;
    case "hide":
      win.hide();
      break;
    case "updates":
      return updates.check();
    case "updateReady":
      return updates.confirm();
    case "installUpdate": {
      if (
        preview ||
        !app.isPackaged ||
        process.platform !== "win32" ||
        process.arch !== "x64"
      )
        throw Error(
          "Установка доступна в собранном приложении для Windows x64.",
        );
      if (game.active || info.stream || archive.live)
        throw Error(
          "Обновление можно установить после эфира и выхода из игрового режима.",
        );
      if (quitting || updates.restarting) return;
      try {
        updates.stage(a.version);
        app.relaunch();
      } catch {
        updates.cancelRestart();
        throw Error(
          "Не удалось подготовить перезапуск. Проверь доступ к папке приложения и повтори проверку.",
        );
      }
      setImmediate(() => app.quit());
      break;
    }
    case "state":
      return state();
    case "gameDemo":
      game.demo(a.rows);
      break;
    case "game":
      toggleGame();
      break;
    case "compact":
      toggleCompact();
      break;
    case "pass":
      if (!game.active) togglePass(!pass);
      break;
    case "pin":
      if (compact) {
        win.setAlwaysOnTop(!win.isAlwaysOnTop(), "screen-saver");
        patch({ pinned: win.isAlwaysOnTop() });
      } else configure({ pin: !prefs.pin });
      break;
    case "startup":
      if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: !!a.value });
      patch({
        startup: app.isPackaged && app.getLoginItemSettings().openAtLogin,
      });
      break;
    case "donations":
      if (typeof a.value !== "string" || a.value.length > 8192)
        throw Error("Проверь токен");
      donationKey = a.value.trim();
      donations = [];
      donationStatus = donationKey ? "Загрузка…" : "";
      vault("donation", null);
      patch({ donations, donationStatus });
      await readDonations();
      break;
    case "connect":
      vault("twitch", null);
      connect(a.value);
      break;
    case "disconnect":
      vault("twitch", null);
      reset();
      break;
    case "result":
      await result(a);
      break;
    case "open": {
      const url = {
        releases: "https://github.com/Miffetto/miffi-studio/releases",
        console: "https://dev.twitch.tv/console/apps",
        auth: "https://www.twitch.tv/activate",
        donate: "https://www.donationalerts.com/dashboard",
        bot: "http://127.0.0.1:17924/",
        mmr: local + "/",
      }[a.value];
      if (typeof url === "string") await shell.openExternal(url);
      else if (a.value === "profile" && /^[a-zA-Z0-9_]{1,25}$/.test(a.login))
        await shell.openExternal("https://www.twitch.tv/" + a.login);
      break;
    }
    default:
      await act(t, a);
      if (!["send", "delete", "ban", "unban", "clear"].includes(a.type))
        await refresh();
  }
}
if (app.hasSingleInstanceLock()) {
  app.on("second-instance", () => {
    if (win) restore();
  });
  app.whenReady().then(() => {
    session.defaultSession.setPermissionRequestHandler((wc, permission, done) =>
      done(false),
    );
    archive = new Archive(
      preview
        ? ":memory:"
        : path.join(app.getPath("userData"), "studio.sqlite"),
    );
    prefs = options(defaults, archive.get("prefs") || {});
    archive.prune(prefs.days);
    services = archive.get("services") || {};
    modeBounds = archive.get("bounds") || {};
    win = new BrowserWindow({
      ...bounds(false),
      frame: false,
      minWidth: 840,
      minHeight: 565,
      backgroundColor: "#101217",
      icon,
      autoHideMenuBar: true,
      webPreferences: {
        backgroundThrottling: !preview,
        preload: path.join(__dirname, "preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    if (modeBounds.max) win.maximize();
    win.setOpacity(prefs.opacity / 100);
    win.setAlwaysOnTop(prefs.pin, "screen-saver");
    for (const key of ["resize", "move", "maximize", "unmaximize"])
      win.on(key, () => {
        clearTimeout(layoutTimer);
        layoutTimer = setTimeout(layout, 400);
      });
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (e) => e.preventDefault());
    ipcMain.handle("run", async (e, a) => {
      if (e.senderFrame !== win.webContents.mainFrame) throw Error();
      try {
        return { data: await run(a) };
      } catch (err) {
        return {
          error: err.code
            ? "Twitch · " + err.code + " — проверь права и доступность функции"
            : /^[А-ЯЁ]/.test(err.message)
              ? err.message
              : "Ошибка связи. Проверь подключение.",
        };
      }
    });
    win.on("close", (e) => {
      if (!quitting) {
        e.preventDefault();
        win.hide();
      }
    });
    tray = new Tray(icon);
    tray.setToolTip("Miffi Studio");
    trayMenu();
    for (const change of [
      "display-metrics-changed",
      "display-added",
      "display-removed",
    ])
      screen.on(change, () => game.reposition());
    tray.on("click", restore);
    shortcuts(prefs.keys);
    if (!preview) {
      if (prefs.dota) watchScore();
      const saved = unlock("twitch");
      if (saved) connect(saved.client, saved.token);
      donationKey = unlock("donation") || "";
      if (donationKey) readDonations();
      setInterval(prune, 3600000);
    }
    setInterval(() => refresh(), 30000);
    win.loadFile(path.join(__dirname, "index.html"));
    if (process.argv.includes("--preview")) {
      const fs = require("node:fs"),
        report = [];
      const log = (line) => {
        report.push(String(line));
        fs.writeFileSync("preview.log", report.join("\n"));
      };
      win.webContents.on("console-message", (e, level, message, line) =>
        log((message || e.message) + " " + (line || e.lineNumber)),
      );
      const timeout = setTimeout(() => app.quit(), 27000);
      win.webContents.once("did-finish-load", async () => {
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        const js = (code) => win.webContents.executeJavaScript(code);
        const snap = async (file) => {
          await wait(580);
          fs.writeFileSync(
            file + ".png",
            (await win.webContents.capturePage()).toPNG(),
          );
          log(
            file +
              " " +
              (await js(
                "JSON.stringify([innerWidth,innerHeight,document.querySelector('main').scrollWidth,document.querySelector('.page:not([hidden])').scrollWidth,document.querySelector('.page:not([hidden])').clientWidth])",
              )),
          );
        };
        try {
          await wait(550);
          await snap("offline");
          await js("document.getElementById('demo').click()");
          await snap("preview");
          await js("document.getElementById('game').click()");
          await snap("game-settings");
          await js("document.getElementById('gamePanel').close()");
          await js("document.querySelector('.msg').click()");
          log(await js("document.querySelector('dialog').innerText"));
          await js("document.querySelector('dialog').close()");
          for (const id of ["activity", "analytics", "settings", "chat"]) {
            await js(
              "document.querySelector('[data-page=" + id + "]').click()",
            );
            await snap(id);
          }
          await js(
            "document.getElementById('find').click();document.getElementById('query').value='катка';document.getElementById('query').dispatchEvent(new Event('input'))",
          );
          await wait(1100);
          await snap("search");
          log(
            "search " + (await js("document.querySelectorAll('.msg').length")),
          );
          await js(
            "document.getElementById('cancelFind').click();document.querySelector('[data-filter=mentions]').click()",
          );
          log(
            "mention " + (await js("document.querySelectorAll('.msg').length")),
          );
          await js("document.querySelector('[data-filter=all]').click()");
          win.setSize(840, 565);
          await snap("narrow");
          log(
            "bottom " +
              (await js(
                "document.getElementById('send').getBoundingClientRect().bottom",
              )),
          );
          toggleCompact();
          await snap("compact");
          await js("document.getElementById('compact').click()");
          await wait(300);
          await js(
            "document.querySelector('[data-page=settings]').click();document.querySelector('[data-pref=avatars]').click()",
          );
          await wait(150);
          log(
            "avatars hidden " +
              (await js("document.body.classList.contains('noAvatars')")),
          );
          await js(
            "document.querySelector('[data-page=activity]').click();document.getElementById('markAll').click()",
          );
          log(
            "unread " +
              (await js("document.getElementById('unread').innerText||0")),
          );
          if (safeStorage.isEncryptionAvailable()) {
            vault("test", null);
            const check = safeStorage.encryptString("demo");
            log("vault " + (safeStorage.decryptString(check) === "demo"));
          }
          await js(
            "document.getElementById('game').click();document.getElementById('startGame').click()",
          );
          for (let i = 0; i < 80 && !game.ready; i++) await wait(50);
          if (
            !game.ready ||
            win.isVisible() ||
            !win.webContents.isAudioMuted() ||
            game.win.isFocusable() ||
            game.win.isFocused()
          )
            throw Error("Game mode failed");
          await wait(380);
          const count = await game.win.webContents.executeJavaScript(
            "document.getElementById('lines').childElementCount",
          );
          if (count !== prefs.gameCount)
            throw Error("Wrong game message count: " + count);
          fs.writeFileSync(
            "game.png",
            (await game.win.webContents.capturePage()).toPNG(),
          );
          toggleGame();
          if (game.win.isVisible() || !game.active)
            throw Error("Overlay did not hide");
          toggleGame();
          if (!game.win.isVisible() || game.win.isFocused())
            throw Error("Overlay reactivation failed");
          game.stop();
          if (win.webContents.isAudioMuted() || game.active)
            throw Error("Game mode did not end");
          log("game · " + count + " lines, audio restored, overlay closed");
          log("OK");
        } catch (e) {
          log(e.stack);
        } finally {
          clearTimeout(timeout);
          app.quit();
        }
      });
    }
  });
  app.on("before-quit", () => {
    quitting = true;
    game.stop();
    clearTimeout(layoutTimer);
    if (archive) layout();
    t.stop();
    globalShortcut.unregisterAll();
  });
}
