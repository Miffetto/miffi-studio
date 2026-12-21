// Dev-only stress fixtures. Launch with npm run test:ui or test:ui -- --interactive.
const { app, BrowserWindow, ipcMain } = require("electron");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const { defaults, options } = require("../app/options.cjs");
const interactive = process.argv.includes("--interactive");
const root = path.join(__dirname, "..", "app");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "miffi-ui-"));
app.setPath("userData", dir);
const failures = [];
const log = (line) => {
  fs.appendFileSync(path.join(dir, "result.log"), line + "\n");
  console.log(line);
};
const check = (pass, label) => {
  log((pass ? "OK " : "FAIL ") + label);
  if (!pass) failures.push(label);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const mock = {
  prefs: defaults,
  hotkeys: [0, 1, 2, 3],
  services: {},
  chat: [],
  emotes: {},
  avatars: {},
  info: {},
  activity: [],
  shows: [],
  view: { ready: true, login: "miffetto" },
  donationStatus: "",
  donations: [],
  version: "dev",
  startup: false,
};
function fixture(kind) {
  const count = { Демо: 5, Крайние: 8, Пусто: 0, Один: 1, Поток: 500 }[kind];
  const names = [
    "🦊 Fox",
    "J",
    "Мария",
    "shadow_fiend_offlane_1997",
    "王秀英",
    "رنا",
    "constructor",
    "luna",
  ];
  const texts = [
    "Удачи на миду!",
    "Какой счёт?",
    "Нужен саппорт?",
    "https://example.com/workspaces/team/projects/q3-launch/docs/9f8e7d6c5b4a?tab=comments&filter=unresolved",
    "准备好了吗？",
    "كيف الحال؟",
    "Сегодня катка?",
    "<b>проверка</b>",
  ];
  const chat = Array.from({ length: count }, (_, i) => ({
    message_id: "m" + i,
    chatter_user_id: String(i),
    chatter_user_login: i === 6 ? "constructor" : "river" + i,
    chatter_user_name: names[i % 8],
    at: Date.now() - (count - i) * 1000,
    message: { text: texts[i % 8] },
    badges: [],
  }));
  if (kind === "Крайние")
    chat.push({
      ...chat[3],
      message_id: "last",
      chatter_user_name: "",
      chatter_user_login: "missing",
    });
  const activity = Array.from(
    { length: count === 500 ? 1284 : count },
    (_, i) => ({
      kind: "money",
      id: "a" + i,
      name: names[i % 8],
      at: Date.now(),
      detail: "12 345 678,9 RUB",
      seen: false,
    }),
  );
  const stream = count ? { viewer_count: count === 1 ? 1 : 1284 } : null;
  const score = kind === "Крайние" ? { m: 4000, w: 1, l: 1, rev: 1 } : null;
  return {
    chat,
    activity,
    info: { stream },
    score,
    avatars: kind === "Крайние" ? { 2: "./missing.png" } : {},
    view: mock.view,
  };
}
app
  .whenReady()
  .then(async () => {
    const win = new BrowserWindow({
      width: 1170,
      height: 770,
      frame: false,
      show: interactive,
      webPreferences: {
        backgroundThrottling: false,
        preload: path.join(root, "preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    const wc = win.webContents,
      js = (code) => wc.executeJavaScript(code);
    const patch = (data) => {
      Object.assign(mock, data);
      wc.send("patch", data);
    };
    let updateClicks = 0,
      installClicks = 0;
    ipcMain.handle("run", async (_, a) => {
      if (a.type === "updates") {
        updateClicks++;
        await wait(50);
        return { data: { version: "2.0.0", source: "На этом ПК" } };
      }
      if (a.type === "installUpdate") {
        if (a.version === "2.0.0") installClicks++;
        return { error: "Заверши эфир перед установкой." };
      }
      if (a.type === "state") return { data: mock };
      if (a.type === "prefs") patch({ prefs: options(mock.prefs, a.value) });
      if (a.type === "compact") patch({ compact: !mock.compact });
      if (a.type === "fixture") patch(fixture(a.kind));
      if (a.type === "search")
        return {
          data: mock.chat
            .filter((x) => x.message.text.includes(a.q))
            .slice(0, 100),
        };
      return {};
    });
    await win.loadFile(path.join(root, "index.html"));
    await wait(150);
    const data = async (kind) => {
      patch(fixture(kind));
      await wait(90);
    };
    const snap = async (name) => {
      await wait(400);
      await wc.capturePage();
      await wait(130);
      fs.writeFileSync(
        path.join(dir, name + ".png"),
        (await wc.capturePage()).toPNG(),
      );
    };
    if (interactive) {
      await js(
        "(()=>{const n=document.createElement('div');n.style.cssText='position:fixed;bottom:2px;left:50%;transform:translateX(-50%);z-index:20';for(const kind of ['Демо','Крайние','Пусто','Один','Поток']){let b=document.createElement('button');b.textContent=kind;b.onclick=()=>studio.run({type:'fixture',kind});n.append(b)}document.body.append(n)})()",
      );
      await data("Демо");
      return;
    }
    log("Artifacts " + dir);
    await js(
      "document.querySelector('[data-page=settings]').click();document.getElementById('updates').closest('details').open=true;document.getElementById('updates').click();document.getElementById('updates').click()",
    );
    await wait(160);
    check(
      updateClicks === 1 &&
        installClicks === 0 &&
        (await js(
          "document.getElementById('release').textContent.includes('2.0.0') && !document.getElementById('later').hidden",
        )),
      "update requires a second click",
    );
    await js("document.getElementById('later').click()");
    check(
      installClicks === 0 &&
        (await js("document.getElementById('later').hidden")),
      "postpone update",
    );
    await js("document.getElementById('updates').click()");
    await wait(160);
    await js("document.getElementById('updates').click()");
    await wait(100);
    check(
      installClicks === 1 &&
        (await js(
          "!document.getElementById('updates').disabled && document.getElementById('release').textContent.includes('эфир')",
        )),
      "update error restores controls",
    );
    await js("document.querySelector('[data-page=chat]').click()");
    await data("Пусто");
    check(await js("!!document.querySelector('.empty')"), "empty state");
    await data("Один");
    check(
      await js(
        "document.getElementById('online').innerText.includes('1 зритель ')",
      ),
      "singular viewer",
    );
    await data("Крайние");
    check(
      await js("document.querySelector('.avatar').textContent==='🦊'"),
      "grapheme avatar",
    );
    check(
      await js(
        "(()=>{const badge=document.querySelector('[data-id=m2] .avatar');badge.querySelector('img')?.dispatchEvent(new Event('error'));return !badge.querySelector('img')&&badge.textContent==='М'})()",
      ),
      "image error fallback",
    );
    check(
      await js(
        "document.querySelector('[data-id=last] .avatar')?.textContent==='M'",
      ),
      "missing display name",
    );
    check(
      await js(
        "document.querySelector('[data-id=m6]')?.classList.contains('friend')===false",
      ),
      "constructor is not a friend",
    );
    check(
      await js(
        "!document.getElementById('stats').textContent.match(/NaN|undefined/)",
      ),
      "partial Dota data",
    );
    check(
      await js("!document.querySelector('[data-id=m7] div b:nth-of-type(2)')"),
      "literal markup",
    );
    await snap("edge");
    await data("Поток");
    check(
      await js(
        "document.querySelectorAll('.msg').length===500 && document.querySelectorAll('#feed .event').length<=60",
      ),
      "500 chat, 1284 events",
    );
    patch({ prefs: { ...defaults, size: 20, left: 178, right: 256 } });
    win.setSize(840, 565);
    await wait(130);
    const fits =
      "Array.from(document.querySelectorAll('header,nav,aside,#chat,#send,#messages,.page:not([hidden])')).every(n=>n.scrollWidth<=n.clientWidth+1)";
    check(await js(fits), "narrow window");
    await snap("narrow");
    await js(
      "document.getElementById('find').click();document.getElementById('query').value='катка';document.getElementById('query').dispatchEvent(new Event('input'))",
    );
    await wait(180);
    patch({ compact: true });
    win.setSize(320, 360);
    await wait(180);
    check(
      await js(
        "document.getElementById('finder').hidden&&!document.getElementById('query').value",
      ),
      "compact leaves search",
    );
    check(await js(fits), "compact width");
    await snap("compact");
    patch({ compact: false });
    win.setSize(1170, 770);
    await wait(160);
    await js("document.getElementById('cancelFind').click()");
    await js("document.querySelector('[data-page=activity]').click()");
    await data("Крайние");
    check(
      await js(
        "document.getElementById('activity').scrollWidth<=document.getElementById('activity').clientWidth+1",
      ),
      "long events",
    );
    await js("document.querySelector('[data-page=chat]').click()");
    check(await js("!!document.getElementById('game')"), "game control");
    await js("document.getElementById('game').click()");
    await snap("settings");
    check(
      await js(
        "document.getElementById('gamePanel').open && document.querySelectorAll('#sampleLines > div').length===4",
      ),
      "game settings preview",
    );
    await js(
      "document.getElementById('field').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft'}))",
    );
    await wait(100);
    check(mock.prefs.gameX === 95, "keyboard position");
    await js("document.getElementById('resetGame').click()");
    await wait(100);
    check(mock.prefs.gameX === 100, "reset position");
    check(
      await js(
        "document.getElementById('gamePanel').scrollWidth<=document.getElementById('gamePanel').clientWidth+1",
      ),
      "dialog width",
    );
    log("Failures " + failures.length);
    app.exit(failures.length ? 1 : 0);
  })
  .catch((e) => {
    log(e.stack);
    app.exit(2);
  });
