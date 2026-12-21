"use strict";
const $ = (id) => document.getElementById(id),
  all = (q) => document.querySelectorAll(q),
  dialog = document.querySelector("dialog"),
  body = $("body");
let state,
  demo = false,
  messages = [],
  lastInfo = "",
  lastScore = "",
  notice,
  busy = false;
function el(tag, text, cls) {
  const node = document.createElement(tag);
  node.textContent = text || "";
  if (cls) node.className = cls;
  return node;
}
function button(text, fn, cls) {
  const b = el("button", text, cls);
  b.type = "button";
  b.onclick = fn;
  return b;
}
function modal(title, ...nodes) {
  $("heading").textContent = title;
  body.replaceChildren(...nodes);
  dialog.showModal();
}
$("close").onclick = () => dialog.close();
function toast(msg) {
  if (dialog.open) {
    $("err")?.remove();
    const p = el("p", msg, "danger");
    p.id = "err";
    body.prepend(p);
    return;
  }
  clearTimeout(notice);
  $("toast").hidden = false;
  for (const a of $("toast").getAnimations()) a.currentTime = 0;
  $("toast").textContent = msg;
  notice = setTimeout(() => ($("toast").hidden = true), 3600);
}
async function run(type, params = {}) {
  const r = await studio.run({ ...params, type });
  if (r.error) {
    toast(r.error);
    if (type === "prefs") applyPrefs();
  }
  return r;
}
function page(id) {
  all(".page").forEach((p) => (p.hidden = p.id !== id));
  all("[data-page]").forEach((b) =>
    b.classList.toggle("active", b.dataset.page === id),
  );
}
all("[data-page]").forEach((b) => (b.onclick = () => page(b.dataset.page)));
all("[data-open]").forEach(
  (b) => (b.onclick = () => run("open", { value: b.dataset.open })),
);
for (const key of ["pin", "compact"]) $(key).onclick = () => run(key);

$("startup").onchange = (e) => run("startup", { value: e.target.checked });
function auth() {
  if (demo) return toggleDemo();
  if (state.view.login) {
    page("settings");
    $("disconnect").closest("details").open = true;
    $("disconnect").scrollIntoView();
    return;
  }
  const input = el("input");
  input.placeholder = "Client ID · Public";
  input.autocomplete = "off";
  const code = el("strong");
  code.id = "code";
  modal(
    "Подключить miffetto",
    el(
      "p",
      "Войди с аккаунта владельца канала. Код вводится только на twitch.tv. Секрет приложения не нужен.",
    ),
    button("Консоль Twitch ↗", () => run("open", { value: "console" })),
    input,
    button(
      "Получить код",
      async () => {
        if (!/^[a-z0-9]{20,50}$/i.test(input.value.trim()))
          return toast("Проверь Client ID");
        await run("connect", { value: input.value.trim() });
      },
      "primary",
    ),
    el("p", "Статус подключения"),
    code,
    button("Открыть twitch.tv/activate ↗", () =>
      run("open", { value: "auth" }),
    ),
  );
}
$("connect").onclick = auth;
$("disconnect").onclick = () => run("disconnect");
const examples = [
  ["river", "Сколько до следующей звезды?"],
  ["miffetto", "Сегодня идём за третьей."],
  ["luna", "@miffetto на ком следующая катка?"],
  ["kira", "Привет, впервые здесь!"],
  ["nox", "Всем хорошего эфира"],
  ["atlas", "Давайте прогноз на победу"],
  ["river", "Удачи на миду!"],
];
function toggleDemo() {
  $("send").reset();
  demo = !demo;
  demoFeed = sampleFeed();
  demoShows = sampleShows();
  selectedShow = "";
  filter = "all";
  $("query").value = "";
  $("finder").hidden = true;
  lastScore = "";
  lastInfo = "";
  messages = examples.map(([name, text], i) => ({
    message: { text },
    message_id: String(i),
    chatter_user_name: name,
    chatter_user_login: name,
    chatter_user_id: name,
    at: Date.now() - (7 - i) * 22000,
    first: name === "kira",
    color: ["#96baff", "#ffd485", "#efa7e5", "#85dac0", "#96baff"][i],
    badges: name === "nox" ? [{ set_id: "moderator" }] : [],
  }));
  setFilter("all");
  syncGameDemo();
  showStats();
  showFeed();
  react("follow");
  render();
}
$("demo").onclick = toggleDemo;
function syncGameDemo() {
  return run("gameDemo", { rows: demo ? messages.slice(-6) : null });
}
function confirmAction(title, text, go) {
  modal(
    title,
    el("p", text),
    button("Отмена", () => dialog.close()),
    button(demo ? "Проверить в демо" : "Подтвердить", go, "primary"),
  );
}
async function execute(a) {
  if (busy) return;
  busy = true;
  try {
    if (demo) {
      if (a.type === "delete")
        messages = messages.filter((m) => m.message_id !== a.message);
      if (a.type === "ban")
        messages = messages.filter((m) => m.chatter_user_id !== a.user);
      if (a.type === "clear") messages = [];
      if (a.type === "send")
        messages.push({
          color: "#ffce90",
          message_id: crypto.randomUUID(),
          chatter_user_id: "miffetto",
          chatter_user_login: "miffetto",
          chatter_user_name: "miffetto",
          message: { text: a.value },
          at: Date.now(),
          badges: [],
        });
    } else {
      const r = await run(a.type, a);
      if (r.error) return;
    }
    if (demo) {
      syncGameDemo();
      if (a.type === "send") {
        appendChat(messages.at(-1));
        react("send");
      } else renderChat();
    }
    dialog.close();
    if (a.type === "send") $("send").reset();
    else toast(demo ? "Демо · в Twitch ничего не отправлено" : "Готово");
    render();
  } finally {
    busy = false;
  }
}
function moderate(m) {
  const name = displayName(m),
    user = m.chatter_user_id;
  const hist = el("div", "", "history");
  (demo ? messages : state.chat)
    .filter((x) => x.chatter_user_id === user)
    .forEach((x) => hist.append(el("div", x.message.text)));
  const reason = el("input");
  reason.placeholder = "Причина (необязательно)";
  reason.maxLength = 400;
  const sec = el("input");
  sec.type = "number";
  sec.min = 1;
  sec.max = 1209600;
  sec.placeholder = "Свой срок в секундах";
  function ban(duration) {
    if (!Number.isInteger(duration) || duration < 0 || duration > 1209600)
      return toast("Укажи от 1 до 1 209 600 секунд");
    confirmAction(
      duration ? "Тайм-аут" : "Бессрочный бан",
      name +
        " · " +
        (duration ? duration + " сек." : "навсегда") +
        " " +
        reason.value,
      () => execute({ type: "ban", user, duration, reason: reason.value }),
    );
  }
  modal(
    name,
    hist,
    button("Профиль ↗", () =>
      run("open", { value: "profile", login: m.chatter_user_login }),
    ),
    button("Удалить сообщение", () =>
      confirmAction("Удалить сообщение?", m.message.text, () =>
        execute({ type: "delete", message: m.message_id }),
      ),
    ),
  );
  if (!demo) {
    run("search", { uid: user }).then((r) => {
      if (hist.isConnected && r.data?.length)
        hist.replaceChildren(
          ...r.data
            .reverse()
            .map((x) => el("div", timeOf(x.at) + " · " + x.message.text)),
        );
    });
  }
  if (!m.chatter_user_login || m.chatter_user_login === "miffetto") return;
  const login = m.chatter_user_login.toLowerCase(),
    picker = el("input");
  picker.type = "color";
  picker.value = colorFor(m) || "#80d8ba";
  picker.title = "Цвет друга";
  body.append(
    picker,
    button("Цвет друга", () => {
      friend(login, picker.value);
      dialog.close();
    }),
  );
  if (Object.hasOwn(state.prefs.friends, login))
    body.append(
      button("Убрать из друзей", () => {
        friend(login);
        dialog.close();
      }),
    );
  body.append(
    el("h3", "Тайм-аут"),
    reason,
    ...[10, 60, 600, 3600, 86400].map((s, i) =>
      button(["10 сек", "1 мин", "10 мин", "1 ч", "24 ч"][i], () => ban(s)),
    ),
    sec,
    button("На свой срок", () => {
      if (sec.valueAsNumber >= 1) ban(sec.valueAsNumber);
      else toast("Укажи срок в секундах");
    }),
    button("Бан навсегда", () => ban(0), "danger"),
    button("Снять бан", () =>
      confirmAction("Снять ограничение?", name, () =>
        execute({ type: "unban", user }),
      ),
    ),
  );
}
$("unban").onclick = () => {
  const input = el("input");
  input.placeholder = "Логин Twitch";
  modal(
    "Снять ограничение",
    input,
    button("Продолжить", () => {
      const login = input.value.trim().replace(/^@/, "");
      if (!/^[a-z0-9_]{1,25}$/i.test(login)) return toast("Неверный логин");
      confirmAction("Снять ограничение?", login, () =>
        execute({ type: "unbanLogin", login }),
      );
    }),
  );
};
$("clear").onclick = () =>
  confirmAction("Очистить чат?", "Все сообщения канала будут удалены.", () =>
    execute({ type: "clear" }),
  );
$("modes").onclick = () => {
  modal("Режимы чата");
  if (!demo && !state.info.modes)
    return body.append(el("p", "Подключи Twitch для управления чатом."));
  for (const [mode, name] of Object.entries({
    slow_mode: "Медленный · 10 с",
    follower_mode: "Только фолловеры",
    subscriber_mode: "Только подписчики",
    emote_mode: "Только эмоции",
  })) {
    const value = !state.info.modes?.[mode];
    body.append(
      button((value ? "Включить" : "Выключить") + " · " + name, () =>
        confirmAction(name, value ? "Включить?" : "Выключить?", () =>
          execute({ type: "mode", mode, value }),
        ),
      ),
    );
  }
};
function image(url, text) {
  const img = el("img", null, "emote");
  img.src = url;
  img.alt = text;
  img.onerror = () => img.replaceWith(document.createTextNode(text));
  return img;
}
const graphemes = new Intl.Segmenter("ru", { granularity: "grapheme" });
function displayName(m) {
  return m.chatter_user_name?.trim() || m.chatter_user_login || "Зритель";
}
function avatarFor(url, name) {
  const initial =
    graphemes.segment(name).containing(0)?.segment.toUpperCase() || "?";
  const badge = el("span", initial, "avatar");
  if (!url) return badge;
  const img = el("img");
  img.alt = "";
  img.loading = "lazy";
  img.onerror = () => img.remove();
  img.src = url;
  badge.append(img);
  return badge;
}
function line(m) {
  const row = el("div", "", "msg"),
    d = el("div"),
    name = el("b", displayName(m));
  name.dir = "auto";
  name.style.color = m.color || "#ffcb84";
  const url = state.avatars[m.chatter_user_id],
    avatar = avatarFor(url, name.textContent);
  row.dataset.id = m.message_id;
  row.dataset.uid = m.chatter_user_id;
  row.tabIndex = 0;
  row.onkeydown = (e) => {
    if (e.key === "Enter") moderate(m);
  };
  const tint = colorFor(m);
  if (tint) {
    row.style.setProperty("--friend", tint);
    row.classList.add("friend");
    name.style.color = tint;
  }
  d.append(name);
  if (m.first) d.append(el("small", "Впервые", "first"));
  if (tint) d.append(el("small", "Друг", "buddy"));
  for (const b of m.badges || [])
    d.append(
      el(
        "small",
        {
          moderator: "MOD",
          vip: "VIP",
          subscriber: "SUB",
          broadcaster: "СТРИМЕР",
        }[b.set_id] || b.set_id,
      ),
    );
  d.append(
    el(
      "small",
      new Date(m.at).toLocaleTimeString("ru-RU", {
        hour: "2-digit",
        minute: "2-digit",
      }),
    ),
    el("br"),
  );
  for (const f of m.message.fragments || [{ text: m.message.text }]) {
    if (f.emote)
      d.append(
        image(
          "https://static-cdn.jtvnw.net/emoticons/v2/" +
            encodeURIComponent(f.emote.id) +
            "/default/dark/2.0",
          f.text,
        ),
      );
    else
      for (const word of f.text.split(/(\s+)/)) {
        const id = Object.hasOwn(state.emotes, word) && state.emotes[word];
        d.append(id ? image(id, word) : word);
      }
  }
  if (mention(m)) row.classList.add("mention");
  row.append(avatar, d);
  row.onclick = () => moderate(m);
  return row;
}

let filter = "all",
  ticket = 0,
  searchTimer,
  context,
  lastPing = 0;
function mention(m) {
  return (
    /(^|[^a-z0-9_])@?miffetto(?![a-z0-9_])/i.test(m.message.text) ||
    m.reply?.parent_user_login === "miffetto"
  );
}
function colorFor(m) {
  const login = m.chatter_user_login?.toLowerCase();
  return (
    (Object.hasOwn(state.prefs.friends, login) && state.prefs.friends[login]) ||
    (demo && m.chatter_user_login === "luna" ? "#88dbc1" : "")
  );
}
function ring(force = false) {
  if (!force && (!state.prefs.sound || Date.now() - lastPing < 1800)) return;
  lastPing = Date.now();
  context ??= new AudioContext();
  context.resume();
  for (const [hz, delay] of [
    [660, 0],
    [880, 0.085],
  ]) {
    const o = context.createOscillator(),
      gain = context.createGain(),
      start = context.currentTime + delay;
    o.frequency.value = hz;
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(
      (0.14 * state.prefs.volume) / 100,
      start + 0.012,
    );
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.34);
    o.connect(gain);
    gain.connect(context.destination);
    o.start(start);
    o.stop(start + 0.35);
  }
}
function react(kind) {
  if (
    !state.prefs.motion ||
    matchMedia("(prefers-reduced-motion: reduce)").matches
  )
    return;
  const cat = $("mascot");
  cat.getAnimations().forEach((x) => x.cancel());
  cat.animate(
    [
      { transform: "none" },
      { transform: "translateY(-5px) rotate(-13deg) scale(1.13)" },
      { transform: "rotate(9deg)" },
      { transform: "none" },
    ],
    {
      duration: kind === "raid" ? 800 : 480,
      iterations: ["money", "raid", "gift"].includes(kind) ? 2 : 1,
      easing: "ease-out",
    },
  );
}
function ping(m) {
  if (state.gaming || !mention(m) || m.chatter_user_login === "miffetto")
    return;
  react("mention");
  ring();
  toast(displayName(m) + " · " + m.message.text.slice(0, 90));
}
const prefs = (value) => run("prefs", { value });
function friend(login, color) {
  const friends = { ...state.prefs.friends };
  if (color) friends[login] = color;
  else delete friends[login];
  prefs({ friends });
}
function applyPrefs() {
  const p = state.prefs,
    b = document.body;
  b.style.setProperty("--gold", p.accent);
  const rgb = p.accent
    .slice(1)
    .match(/../g)
    .map((x) => parseInt(x, 16));
  b.style.setProperty(
    "--ink",
    rgb[0] * 0.299 + rgb[1] * 0.587 + rgb[2] * 0.114 > 145
      ? "#191618"
      : "white",
  );
  b.style.setProperty("--font", p.font === "Manrope" ? "M" : p.font);
  b.style.setProperty("--size", p.size + "px");
  b.dataset.density = p.density;
  b.classList.toggle("still", !p.motion);
  b.classList.toggle("noAvatars", !p.avatars);
  for (const key of ["left", "right"]) {
    const visible = p[key === "left" ? "showLeft" : "showRight"];
    b.classList.toggle("no-" + key, !visible);
    b.style.setProperty("--" + key, p[key] + "px");
    $(key).setAttribute("aria-valuenow", p[key]);
    $(key + "Toggle").setAttribute("aria-pressed", visible);
  }
  for (const [key, id] of Object.entries({
    summary: "snapshot",
    events: "latest",
    moderation: "modBlock",
    dota: "stats",
  }))
    $(id).hidden = !p[key];
  for (const input of all("[data-pref]"))
    if (input !== document.activeElement || input.type === "checkbox")
      input[input.type === "checkbox" ? "checked" : "value"] =
        p[input.dataset.pref];
  $("friends").replaceChildren();
  for (const [name, color] of Object.entries(p.friends)) {
    const row = el("div", "", "toolbar"),
      input = el("input");
    input.type = "color";
    input.value = color;
    input.onchange = () => friend(name, input.value);
    row.append(
      el("span", name),
      input,
      button("Убрать", () => friend(name)),
    );
    $("friends").append(row);
  }
  $("keys").replaceChildren();
  p.keys.forEach((v, i) => {
    const b = button(
      v + (state.hotkeys.includes(i) ? "" : " · занято"),
      () => (b.textContent = "Нажми сочетание"),
    );
    b.onkeydown = (e) => {
      e.preventDefault();
      if (e.key === "Escape") return b.blur();
      if (
        !(e.ctrlKey || e.altKey) ||
        !/^(Key[A-Z]|Digit[0-9]|F([1-9]|1[0-2]))$/.test(e.code)
      )
        return;
      const keys = [...p.keys];
      keys[i] = [
        e.ctrlKey && "Ctrl",
        e.altKey && "Alt",
        e.shiftKey && "Shift",
        e.code.replace(/^(Key|Digit)/, ""),
      ]
        .filter(Boolean)
        .join("+");
      b.blur();
      prefs({ keys });
    };
    b.onblur = () => (b.textContent = v);
    const l = el(
      "label",
      ["Показать окно", "Компактный чат", "Пропуск кликов", "Игровой чат"][i],
    );
    l.append(b);
    $("keys").append(l);
  });
}
function showServices() {
  $("services").replaceChildren();
  for (const [key, name] of [
    ["bot", "Бот Miffi"],
    ["mmr", "Пульт Dota 2"],
  ]) {
    const row = el("div"),
      path = state.services[key],
      action = (action) => run("service", { key, action });
    row.append(
      el("h3", name),
      el("p", path || "Файл запуска не выбран"),
      button("Открыть ↗", () => run("open", { value: key })),
      button("Выбрать файл", () => action("choose")),
    );
    if (path)
      row.append(
        button("Запустить", () => action("start")),
        button("Убрать", () => action("forget")),
      );
    $("services").append(row);
  }
}
for (const input of all("[data-pref]"))
  input.onchange = () => {
    const k = input.dataset.pref,
      v =
        input.type === "checkbox"
          ? input.checked
          : input.type === "range" || k === "days"
            ? Number(input.value)
            : input.value;
    if (k === "days" && v < state.prefs.days) {
      input.value = state.prefs.days;
      confirmAction(
        "Сократить историю?",
        "Записи старше " + v + " дн. будут удалены с этого компьютера.",
        () => {
          dialog.close();
          prefs({ days: v });
        },
      );
      return;
    }
    prefs({ [k]: v });
  };
$("friendForm").onsubmit = (e) => {
  e.preventDefault();
  friend(e.target.elements[0].value.toLowerCase(), e.target.elements[1].value);
  e.target.elements[0].value = "";
};
$("testSound").onclick = () => {
  ring(true);
  react("mention");
};
let availableVersion = null;
function updateStatus(message = "") {
  const action = $("updates");
  $("release").textContent =
    "Miffi Studio " + state.version + (message ? " · " + message : "");
  action.textContent = availableVersion
    ? "Установить и перезапустить"
    : "Проверить обновления";
  action.classList.toggle("primary", !!availableVersion);
  $("later").hidden = !availableVersion;
  action.disabled = $("later").disabled = false;
}
$("later").onclick = () => {
  availableVersion = null;
  updateStatus();
};
$("updates").onclick = async () => {
  const action = $("updates");
  action.disabled = $("later").disabled = true;
  if (availableVersion) {
    action.textContent = "Перезапуск…";
    const result = await run("installUpdate", { version: availableVersion });
    if (result.error) {
      availableVersion = null;
      updateStatus(result.error);
    }
    return;
  }
  action.textContent = "Проверяю…";
  $("release").textContent = "Ищу обновление и проверяю подпись…";
  const { data, error } = await run("updates");
  if (!data?.version)
    return updateStatus(error || data?.message || "Повтори проверку позже.");
  availableVersion = data.version;
  const hint = state.prefs.remember
    ? ""
    : " Сохранение входа отключено. Может понадобиться повторный вход.";
  updateStatus(
    data.source +
      " · Версия " +
      data.version +
      " готова к установке. Подпись проверена." +
      hint,
  );
};
for (const key of ["left", "right"]) {
  const left = key === "left",
    node = $(key),
    flag = left ? "showLeft" : "showRight";
  const limit = (n) =>
    Math.min(left ? 285 : 420, Math.max(left ? 178 : 256, Math.round(n)));
  node.setAttribute("aria-valuemin", left ? 178 : 256);
  node.setAttribute("aria-valuemax", left ? 285 : 420);
  $(key + "Toggle").onclick = () => prefs({ [flag]: !state.prefs[flag] });
  node.onpointerdown = (e) => {
    node.setPointerCapture(e.pointerId);
    let size = state.prefs[key];
    node.onpointermove = (ev) => {
      size = limit(left ? ev.clientX : innerWidth - ev.clientX);
      document.body.style.setProperty("--" + key, size + "px");
    };
    node.onlostpointercapture = () => {
      node.onpointermove = null;
      prefs({ [key]: size });
    };
  };
  node.onkeydown = (e) => {
    if (["ArrowLeft", "ArrowRight"].includes(e.key)) {
      e.preventDefault();
      prefs({
        [key]: limit(
          state.prefs[key] + ((e.key === "ArrowLeft") === left ? -8 : 8),
        ),
      });
    }
  };
}
for (const key of ["min", "max", "hide"]) $(key).onclick = () => run(key);
$("period").onchange = () => {
  selectedShow = "";
  showStats();
};
for (const [v, label] of [
  ["", "Все события"],
  ...Object.entries(kinds).map(([v, d]) => [v, d[0]]),
])
  $("typeFilter").add(new Option(label, v));
$("typeFilter").onchange = $("onlyNew").onchange = () => {
  feedLimit = 60;
  showFeed();
};
$("markAll").onclick = () => mark();
$("more").onclick = () => {
  feedLimit += 100;
  showFeed();
};
function setFilter(k) {
  filter = k;
  all("[data-filter]").forEach((b) =>
    b.classList.toggle("selected", b.dataset.filter === k),
  );
  renderChat();
}
all("[data-filter]").forEach(
  (b) => (b.onclick = () => setFilter(b.dataset.filter)),
);
function find(open) {
  page("chat");
  $("finder").hidden = !open;
  if (open) {
    $("query").focus();
    $("query").select();
  } else {
    clearTimeout(searchTimer);
    $("query").value = "";
    $("send").elements[0].focus();
    renderChat();
  }
}
$("find").onclick = () => find($("finder").hidden);
$("cancelFind").onclick = () => find(false);
document.addEventListener("keydown", (e) => {
  if (dialog.open || $("gamePanel").open) return;
  if (e.ctrlKey && e.code === "KeyF") {
    e.preventDefault();
    find(true);
  }
  if (e.key === "Escape" && !$("finder").hidden) {
    e.preventDefault();
    find(false);
  }
});
$("query").oninput = () => {
  clearTimeout(searchTimer);
  ticket++;
  searchTimer = setTimeout(renderChat, 100);
};
$("toEnd").onclick = () => {
  find(false);
  setFilter("all");
  endChat();
};
function endChat() {
  const box = $("messages");
  box.scrollTop = box.scrollHeight;
  $("toEnd").hidden = true;
}
function matches(m) {
  return (
    filter === "all" || (filter === "mentions" ? mention(m) : !!colorFor(m))
  );
}
function emptyChat() {
  const empty = el("div", "", "empty"),
    img = el("img");
  img.src = "cat.png";
  img.alt = "";
  const offline = !state.view.ready && !demo,
    filtered = filter !== "all" || $("query").value.trim();
  empty.append(
    img,
    el(
      "h2",
      filtered
        ? "Пока нет совпадений"
        : offline
          ? "Чат miffetto"
          : "Ждём сообщений",
    ),
    el(
      "p",
      filtered
        ? "Измени запрос или фильтр."
        : offline
          ? "Подключи Twitch или посмотри, как выглядит чат во время эфира."
          : "Новые сообщения появятся здесь.",
    ),
  );
  if (!filtered && offline)
    empty.append(button("Открыть демочат", toggleDemo, "primary"));
  return empty;
}
async function renderChat(offset = 0) {
  const seq = ++ticket,
    q = $("query").value.trim().toLowerCase(),
    box = $("messages");
  let rows = demo ? messages : state.chat;
  if (q && !demo) {
    rows = (await run("search", { q, offset })).data || [];
    if (ticket !== seq) return;
  } else if (q)
    rows = rows
      .filter((m) =>
        (m.chatter_user_login + " " + m.message.text).toLowerCase().includes(q),
      )
      .reverse();
  const nodes = rows.filter(matches).map((m) => line(m));
  if (!offset) box.replaceChildren();
  else box.querySelector(".more")?.remove();
  box.querySelector(".empty")?.remove();
  box.append(...nodes);
  if (!box.children.length) box.append(emptyChat());
  if (q && !demo && rows.length === 100)
    box.append(button("Загрузить ещё", () => renderChat(offset + 100), "more"));
  $("count").textContent = (demo ? messages : state.chat).length || "";
  if (!q) endChat();
  else if (!offset) box.scrollTop = 0;
}
function appendChat(m) {
  $("count").textContent = (demo ? messages : state.chat).length;
  if ($("query").value.trim() || !matches(m)) return;
  const box = $("messages"),
    follow = box.scrollHeight - box.scrollTop - box.clientHeight < 70;
  box.querySelector(".empty")?.remove();
  const row = line(m);
  row.classList.add("incoming");
  box.append(row);
  if (follow) endChat();
  else $("toEnd").hidden = false;
}

$("send").onsubmit = (e) => {
  e.preventDefault();
  execute({ type: "send", value: e.target.elements[0].value });
};
all("[data-score]").forEach(
  (b) =>
    (b.onclick = () => {
      const value = b.dataset.score,
        rev = state.score?.rev;
      const save = () => execute({ type: "result", value, rev });
      if (value === "reset")
        confirmAction(
          "Новый стрим",
          "Сбросить счёт и серию? Рейтинг сохранится.",
          save,
        );
      else save();
    }),
);
for (const id of ["title", "poll"])
  $(id).onsubmit = (e) => {
    e.preventDefault();
    const a = { type: id, ...Object.fromEntries(new FormData(e.target)) };
    if (a.duration) a.duration = Number(a.duration);
    confirmAction("Публикация на Twitch", a.title, () => execute(a));
  };
function renderInfo() {
  const info = demo ? {} : state.info,
    k = JSON.stringify([info, demo]);
  if (k === lastInfo) return;
  lastInfo = k;
  $("current").textContent = info.channel
    ? [info.channel.title, info.channel.game_name].join(" · ")
    : "Подключи Twitch для просмотра данных канала.";
  $("running").replaceChildren();
  for (const kind of ["polls", "predictions"]) {
    const p = info[kind];
    if (!p || !["ACTIVE", "LOCKED"].includes(p.status)) continue;
    $("running").append(el("h3", p.title));
    const finish = (label, status, winner) =>
      button(label, () =>
        confirmAction(label, p.title, () =>
          execute({ type: "finish", kind, id: p.id, status, winner }),
        ),
      );
    if (kind === "polls")
      $("running").append(finish("Завершить опрос", "TERMINATED"));
    else {
      if (p.status === "ACTIVE")
        $("running").append(finish("Закрыть приём", "LOCKED"));
      else
        for (const o of p.outcomes)
          $("running").append(finish("Победил · " + o.title, "RESOLVED", o.id));
      $("running").append(finish("Отменить прогноз", "CANCELED"));
    }
  }
}
function render() {
  const { view, score: s, compact, pass } = state;
  document.body.classList.toggle("compact", compact);
  document.body.classList.toggle("demonstration", demo);
  document.body.classList.toggle("live", !!(!demo && view.ready));
  $("compact").replaceChildren(icon(compact ? "maximize-2" : "minimize-2"));
  $("compact").title = compact ? "Развернуть" : "Компактный чат";
  $("pin").classList.toggle("on", state.pinned);
  $("status").textContent = pass
    ? "Клики отключены"
    : demo
      ? "ДЕМО"
      : view.ready
        ? compact
          ? "Онлайн"
          : "Twitch подключён"
        : "Офлайн";
  $("online").textContent = demo
    ? "Демо · 71 зритель"
    : view.ready && state.info.stream
      ? viewers(state.info.stream.viewer_count) + " · LIVE"
      : view.ready
        ? "Вне эфира"
        : "Нет подключения";
  $("demo").classList.toggle("on", demo);
  $("demoLabel").textContent = demo ? "Выйти из демо" : "Деморежим";
  $("connect").hidden = demo && state.prefs.showLeft;
  $("connect").textContent = demo
    ? "Выйти из демо"
    : view.login
      ? "@" + view.login
      : "Подключить Twitch";
  if ($("code")) {
    if (view.ready) dialog.close();
    else $("code").textContent = view.code || view.status;
  }
  $("warning").textContent = view.warning || view.status;
  $("startup").checked = state.startup;
  $("send").querySelector("button").disabled = !demo && !view.ready;
  $("send").elements[0].placeholder = demo
    ? "Демо · без отправки"
    : "Написать в чат…";
  if ($("daStatus").textContent !== state.donationStatus) {
    $("daStatus").textContent = state.donationStatus;
    $("donations").replaceChildren(
      ...state.donations.map((d) =>
        el("p", d.name + " · " + d.amount + " " + d.currency + "　" + d.at),
      ),
    );
  }
  renderInfo();
  const key = JSON.stringify([s, demo]);
  if (lastScore === key) return;
  lastScore = key;
  all("[data-score]").forEach((b) => (b.disabled = !s || demo));
  for (const k of ["w", "l", "streak"]) $(k).textContent = s?.[k] ?? "—";
  $("mmr").textContent = s?.m ?? "—";
  $("delta").textContent = "";
  $("progress").textContent = "Запусти пульт Dota 2";
  $("line").firstElementChild.style.width = "0";
  if (s) {
    const delta = Number.isFinite(s.start) ? s.m - s.start : null,
      step = s.m >= 4620 ? 200 : 154,
      gap = step - (s.m >= 4620 ? (s.m - 4620) % 200 : s.m % 154);
    $("delta").textContent =
      delta === null ? "" : (delta > 0 ? "+" : "") + delta;
    $("delta").style.color = delta < 0 ? "#ff9b96" : "#87f4c7";
    $("line").firstElementChild.style.width =
      (s.m >= 5620 ? 100 : 100 * (1 - gap / step)) + "%";
    $("progress").textContent =
      s.m >= 5620 ? "Титан" : gap + " MMR до повышения";
    document.querySelector("[data-score=pause]").textContent = s.pause
      ? "Вернуть игру"
      : "Показать перерыв";
  }
}
$("da").onsubmit = (e) => {
  e.preventDefault();
  const input = e.target.elements[0];
  run("donations", { value: input.value });
  input.value = "";
};
$("daStop").onclick = () => run("donations", { value: "" });
function receive(k, v) {
  if (!state) return;
  if (v.gameHint) {
    showGameSettings();
    return;
  }
  if (v.gaming) {
    state.gaming = true;
    if ($("gamePanel").open) $("gamePanel").close();
    $("toast").hidden = true;
    return;
  }
  if (k === "pass" || k === "compact") v = { [k]: v };
  if (k === "reaction") {
    state.activity.unshift(v);
    if (state.activity.length > 10000) state.activity.pop();
    if (!demo) {
      showFeed();
      if (!v.seen) {
        react(v.kind);
        if (["raid", "gift", "money", "sub", "bits"].includes(v.kind))
          toast(v.name + " · " + v.detail);
      }
    }
    return;
  }
  if (k === "chat") {
    if (v.add) {
      state.chat.push(v.add);
      if (state.chat.length > 500) {
        const removed = state.chat.shift();
        if (!demo && !$("query").value)
          for (const row of all(".msg"))
            if (row.dataset.id === removed.message_id) {
              row.remove();
              break;
            }
      }
      if (!demo) {
        appendChat(v.add);
        ping(v.add);
      }
    } else if (v.first) {
      const m = state.chat.find((x) => x.message_id === v.first);
      if (m) {
        m.first = true;
        if (!demo)
          for (const row of all(".msg"))
            if (row.dataset.id === v.first) row.replaceWith(line(m));
      }
    }
    return;
  }
  const oldReady = state.view.ready,
    old = state.prefs;
  Object.assign(state, v);
  if (v.compact) {
    page("chat");
    clearTimeout(searchTimer);
    $("query").value = "";
    $("finder").hidden = true;
    setFilter("all");
  }
  if (v.pass) toast("Клики отключены · вернуть через трей");
  if (v.prefs) applyPrefs();
  if (v.services) showServices();
  if (v.updated) {
    Object.assign(state.avatars, v.updated);
  }
  if (v.updated && !demo)
    for (const row of all(".msg")) {
      const a = row.querySelector("span.avatar"),
        url = v.updated[row.dataset.uid];
      if (a && url) {
        a.replaceWith(avatarFor(url, row.querySelector("b").textContent));
      }
    }
  if (v.marked)
    for (const item of state.activity)
      if (v.marked === "*" || item.id === v.marked) item.seen = true;
  if ((v.activity || v.marked) && !demo) showFeed();
  if (v.currentShow) {
    const ix = state.shows.findIndex((x) => x.id === v.currentShow.id);
    if (ix === -1) state.shows.unshift(v.currentShow);
    else state.shows[ix] = v.currentShow;
  }
  if (!demo && (v.shows || "active" in v)) showStats();
  if (
    v.chat ||
    v.emotes ||
    oldReady !== state.view.ready ||
    (v.prefs && JSON.stringify(old.friends) !== JSON.stringify(v.prefs.friends))
  )
    renderChat();
  render();
}
studio.listen(receive);
run("state").then(({ data }) => {
  state = data;
  applyPrefs();
  showServices();
  updateStatus();
  renderChat();
  showFeed();
  showStats();
  render();
  run("updateReady").then((result) => {
    if (result.data) toast(result.data);
  });
});
