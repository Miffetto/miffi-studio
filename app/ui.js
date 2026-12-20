"use strict";
const $ = (id) => document.getElementById(id),
  all = (q) => document.querySelectorAll(q),
  dialog = document.querySelector("dialog"),
  body = $("body");
let state,
  demo = false,
  messages = [],
  signature = "",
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
  $("toast").textContent = msg;
  notice = setTimeout(() => ($("toast").hidden = true), 3600);
}
async function run(type, params = {}) {
  const r = await studio.run({ ...params, type });
  if (r.error) toast(r.error);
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
for (const key of ["pin", "pass", "compact"]) $(key).onclick = () => run(key);
$("opacity").oninput = (e) => run("opacity", { value: e.target.value / 100 });
$("startup").onchange = (e) => run("startup", { value: e.target.checked });
studio.listen((k, v) => {
  if (k === "compact") {
    page("chat");
    if (!v) $("opacity").value = 100;
  }
  if (k === "pass" && v) toast("Клики отключены · вернуть через трей");
});
function auth() {
  if (demo) toggleDemo();
  if (state.view.login) {
    page("settings");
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
  ["luna", "На ком следующая катка?"],
  ["atlas", "Давайте прогноз на победу"],
  ["river", "Удачи на миду!"],
];
function toggleDemo() {
  $("send").reset();
  demo = !demo;
  signature = "";
  lastScore = "";
  lastInfo = "";
  messages = examples.map(([name, text], i) => ({
    message: { text },
    message_id: String(i),
    chatter_user_name: name,
    chatter_user_login: name,
    chatter_user_id: name,
    at: Date.now() - (5 - i) * 22000,
    color: ["#96baff", "#ffd485", "#efa7e5", "#85dac0", "#96baff"][i],
    badges: [],
  }));
  render();
}
$("demo").onclick = toggleDemo;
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
          ...messages[0],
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
    dialog.close();
    if (a.type === "send") $("send").reset();
    else toast(demo ? "Демо · в Twitch ничего не отправлено" : "Готово");
    render();
  } finally {
    busy = false;
  }
}
function moderate(m) {
  const name = m.chatter_user_name,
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
  if (m.chatter_user_login === "miffetto") return;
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
function line(m) {
  const row = el("div", "", "msg"),
    d = el("div"),
    name = el("b", m.chatter_user_name);
  name.style.color = m.color || "#ffcb84";
  const url = state.avatars[m.chatter_user_id],
    avatar = url
      ? image(url, "")
      : el("span", m.chatter_user_name[0].toUpperCase());
  avatar.className = "avatar";
  d.append(name);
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
        d.append(
          id
            ? image("https://cdn.7tv.app/emote/" + id + "/2x.webp", word)
            : word,
        );
      }
  }
  if (/@miffetto\b/i.test(m.message.text)) row.classList.add("mention");
  row.append(avatar, d);
  row.onclick = () => moderate(m);
  return row;
}
function renderChat() {
  const data = demo ? messages : state.chat,
    box = $("messages");
  const key = [
    demo,
    state.view.ready,
    data.length,
    data.at(-1)?.message_id,
    Object.keys(state.avatars).length,
    Object.keys(state.emotes).length,
  ].join("/");
  if (signature === key) return;
  signature = key;
  $("count").textContent = data.length || "";
  const follow = box.scrollHeight - box.scrollTop - box.clientHeight < 70;
  if (!data.length) {
    const empty = el("div", "", "empty"),
      cat = el("img");
    cat.src = "cat.png";
    empty.append(
      cat,
      el("h2", demo || state.view.ready ? "Ждём сообщений" : "Чат miffetto"),
      el(
        "p",
        demo || state.view.ready
          ? "Новые сообщения появятся здесь."
          : "Подключи Twitch или проверь модерацию на тестовых сообщениях.",
      ),
    );
    if (!state.view.ready && !demo)
      empty.append(button("Открыть демочат", toggleDemo, "primary"));
    box.replaceChildren(empty);
  } else box.replaceChildren(...data.map(line));
  if (follow) box.scrollTop = box.scrollHeight;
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
  const { info, activity } = state,
    k = JSON.stringify([info, activity, demo]);
  if (k === lastInfo) return;
  lastInfo = k;
  $("feed").replaceChildren(
    ...activity.map((a) =>
      el(
        "p",
        a.name +
          " · " +
          {
            "channel.raid": "Рейд × " + a.count,
            "channel.follow": "Фолловер",
            "channel.subscribe": "Подписка",
          }[a.type],
      ),
    ),
  );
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
  const { view, score: s, compact, pass, hotkeys } = state;
  document.body.classList.toggle("compact", compact);
  $("compact").textContent = compact ? "Развернуть" : "Компактный чат";
  $("pin").classList.toggle("on", state.pinned);
  $("status").textContent = pass
    ? "Клики отключены"
    : demo
      ? "ДЕМО"
      : view.ready
        ? "Twitch подключён"
        : "Офлайн";
  $("online").textContent = state.info.stream
    ? state.info.stream.viewer_count + " зрителей · LIVE"
    : view.ready
      ? "Вне эфира"
      : "Нет подключения";
  $("demo").classList.toggle("on", demo);
  $("demo").lastChild.textContent = demo ? "Выйти из демо" : "Деморежим";
  $("connect").textContent = view.login
    ? "@" + view.login
    : "Подключить Twitch";
  if ($("code")) {
    if (view.ready) dialog.close();
    else $("code").textContent = view.code || view.status;
  }
  $("keys").innerHTML = Object.entries({
    M: "Показать / скрыть",
    K: "Компактный чат",
    J: "Пропуск кликов",
  })
    .map(
      ([k, label]) =>
        "Ctrl + Alt + " +
        k +
        "　" +
        label +
        (hotkeys.includes(k) ? "" : " · занято"),
    )
    .join("<br>");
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
  renderChat();
  renderInfo();
  const key = JSON.stringify([s, demo]);
  if (lastScore === key) return;
  lastScore = key;
  all("[data-score]").forEach((b) => (b.disabled = !s || demo));
  for (const k of ["w", "l", "streak"]) $(k).textContent = s?.[k] ?? "—";
  $("mmr").textContent = s?.m ?? "—";
  $("delta").textContent = "";
  $("progress").textContent = "Запусти пульт Dota 2";
  $("line").firstChild.style.width = "0";
  if (s) {
    const delta = s.m - s.start,
      step = s.m >= 4620 ? 200 : 154,
      gap = step - (s.m >= 4620 ? (s.m - 4620) % 200 : s.m % 154);
    $("delta").textContent = (delta > 0 ? "+" : "") + delta;
    $("delta").style.color = delta < 0 ? "#ff9b96" : "#87f4c7";
    $("line").firstChild.style.width =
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
async function poll() {
  try {
    state = (await studio.run({ type: "state" })).data;
    render();
  } finally {
    setTimeout(poll, 650);
  }
}
poll();
