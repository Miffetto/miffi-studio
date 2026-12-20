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
  activity = [],
  chat = [],
  emotes = {},
  avatars = {},
  pass = false,
  compact = false,
  normal,
  timer,
  quitting = false;
const hotkeys = [];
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
    if (!res.ok) throw Error();
    const data = await res.json();
    if (token !== donationKey) return;
    donations = data.data
      .slice(0, 20)
      .map((d) => ({
        name: d.username || "Аноним",
        amount: d.amount,
        currency: d.currency,
        at: d.created_at,
      }));
    donationStatus =
      "Последние донаты · обновлено " + new Date().toLocaleTimeString("ru-RU");
  } catch {
    if (token === donationKey) {
      donationKey = "";
      donationStatus = "Ошибка DonationAlerts. Проверь связь и токен.";
    }
  }
}
setInterval(readDonations, 30000).unref();
function state() {
  return {
    donations,
    donationStatus,
    view: t.view,
    score,
    info,
    activity,
    chat,
    emotes,
    avatars,
    pass,
    compact,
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
function toggleCompact() {
  compact = !compact;
  if (compact) {
    normal = win.getBounds();
    win.setMinimumSize(320, 360);
    win.setSize(385, 590);
    win.setAlwaysOnTop(true, "screen-saver");
  } else {
    win.setMinimumSize(850, 590);
    win.setBounds(normal);
    win.setAlwaysOnTop(false);
    win.setOpacity(1);
  }
  win.webContents.send("compact", compact);
}
function watchScore() {
  const req = http.get(local + "/events", (res) => {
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
            if ([s.m, s.w, s.l, s.rev].every(Number.isInteger)) score = s;
          } catch {
            score = null;
          }
        }
    });
  });
  req.setTimeout(30000, () => req.destroy());
  req.on("error", () => {});
  req.on("close", () => {
    score = null;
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
        if (t === bot) info[k] = r.data?.[0] || null;
      } catch {
        if (t === bot) info[k] = null;
      }
    }),
  );
}
async function seven(bot) {
  const load = async (path) => {
    const r = await fetch("https://7tv.io/v3/" + path, {
      signal: AbortSignal.timeout(7000),
      redirect: "error",
    });
    if (!r.ok) return;
    const data = await r.json();
    if (bot !== t) return;
    for (const e of (data.emote_set?.emotes || data.emotes || []).slice(
      0,
      1200,
    ))
      if (/^[a-z0-9]+$/i.test(e.id)) emotes[e.name] = e.id;
  };
  await load("emote-sets/global").catch(() => {});
  await load("users/twitch/" + bot.channel).catch(() => {});
}
function reset() {
  t.stop();
  t = new Twitch();
  info = {};
  activity = [];
  chat = [];
  avatars = {};
  emotes = {};
  clearTimeout(timer);
  timer = null;
}
function connect(value) {
  if (!/^[a-z0-9]{20,50}$/i.test(value)) throw Error("Проверь Client ID");
  reset();
  const bot = t;
  bot.onReady = () => {
    refresh(bot);
    seven(bot);
  };
  bot.onEvent = (type, e) => {
    if (t !== bot) return;
    if (type === "channel.chat.message") {
      if (chat.some((x) => x.message_id === e.message_id)) return;
      chat.push({ ...e, at: Date.now() });
      if (chat.length > 500) chat.shift();
      if (!timer)
        timer = setTimeout(async () => {
          timer = null;
          const ids = [
            ...new Set(
              chat.map((m) => m.chatter_user_id).filter((id) => !avatars[id]),
            ),
          ].slice(-60);
          if (!ids.length) return;
          try {
            const users = await bot.helix("users?id=" + ids.join("&id="));
            if (bot === t)
              for (const u of users.data) avatars[u.id] = u.profile_image_url;
          } catch {}
        }, 900);
    } else if (type === "channel.chat.message_delete")
      chat = chat.filter((m) => m.message_id !== e.message_id);
    else if (type === "channel.chat.clear_user_messages")
      chat = chat.filter((m) => m.chatter_user_id !== e.target_user_id);
    else if (type === "channel.chat.clear") chat = [];
    else {
      activity.unshift({
        type,
        name: e.user_name || e.from_broadcaster_user_name,
        count: e.viewers,
        at: Date.now(),
      });
      activity.length = Math.min(60, activity.length);
    }
  };
  bot.start(value);
}
async function run(a) {
  switch (a.type) {
    case "state":
      return state();
    case "compact":
      toggleCompact();
      break;
    case "pass":
      togglePass(!pass);
      break;
    case "pin":
      win.setAlwaysOnTop(!win.isAlwaysOnTop(), "screen-saver");
      break;
    case "opacity":
      if (Number.isFinite(a.value))
        win.setOpacity(Math.max(0.35, Math.min(1, a.value)));
      break;
    case "startup":
      if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: !!a.value });
      break;
    case "donations":
      if (typeof a.value !== "string" || a.value.length > 8192)
        throw Error("Проверь токен");
      donationKey = a.value.trim();
      donations = [];
      donationStatus = donationKey ? "Загрузка…" : "";
      await readDonations();
      break;
    case "connect":
      connect(a.value);
      break;
    case "disconnect":
      reset();
      break;
    case "result":
      await result(a);
      break;
    case "open": {
      const url = {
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
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => {
    if (win) {
      togglePass(false);
      show();
    }
  });
  app.whenReady().then(() => {
    session.defaultSession.setPermissionRequestHandler((wc, permission, done) =>
      done(false),
    );
    win = new BrowserWindow({
      width: 1130,
      height: 755,
      minWidth: 850,
      minHeight: 590,
      backgroundColor: "#101217",
      icon,
      autoHideMenuBar: true,
      webPreferences: {
        preload: path.join(__dirname, "preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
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
    const restore = () => {
      togglePass(false);
      show();
    };
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: "Открыть Miffi", click: restore },
        {
          label: "Компактный чат",
          click: () => {
            restore();
            toggleCompact();
          },
        },
        { label: "Выход", click: () => app.quit() },
      ]),
    );
    tray.on("click", restore);
    for (const [key, fn] of Object.entries({
      M: () => (win.isVisible() ? win.hide() : restore()),
      K: () => {
        restore();
        toggleCompact();
      },
      J: () => togglePass(!pass),
    }))
      if (globalShortcut.register("Ctrl+Alt+" + key, fn)) hotkeys.push(key);
    watchScore();
    setInterval(() => refresh(), 30000);
    win.loadFile(path.join(__dirname, "index.html"));
    if (process.argv.includes("--preview"))
      win.webContents.once("did-finish-load", async () => {
        const fs = require("node:fs");
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        await wait(1100);
        await win.webContents.executeJavaScript(
          "document.getElementById('demo').click()",
        );
        await wait(500);
        fs.writeFileSync(
          path.join(process.cwd(), "preview.png"),
          (await win.webContents.capturePage()).toPNG(),
        );
        await win.webContents.executeJavaScript(
          "document.querySelector('.msg').click()",
        );
        await wait(200);
        console.log(
          await win.webContents.executeJavaScript(
            "document.querySelector('dialog').innerText",
          ),
        );
        await win.webContents.executeJavaScript(
          "document.querySelector('dialog').close()",
        );
        toggleCompact();
        await wait(500);
        fs.writeFileSync(
          path.join(process.cwd(), "compact.png"),
          (await win.webContents.capturePage()).toPNG(),
        );
        app.quit();
      });
  });
  app.on("before-quit", () => {
    quitting = true;
    t.stop();
    globalShortcut.unregisterAll();
  });
}
