const kinds = {
  follow: ["Фолловеры", "user-plus", "#8ed6bc"],
  sub: ["Подписки", "star", "#c4acff"],
  gift: ["Подарки", "gift", "#ffbf8d"],
  raid: ["Рейды", "zap", "#ff9988"],
  money: ["Донаты", "heart", "#ff9fbc"],
  bits: ["Cheers", "gem", "#adbbff"],
  points: ["Баллы канала", "trophy", "#f6cc82"],
  mod: ["Модераторы", "shield", "#88cde4"],
  first: ["Новички", "sparkles", "#87dcc0"],
};
const plurals = new Intl.PluralRules("ru");
function viewers(n) {
  const suffix =
    { one: "зритель", few: "зрителя", many: "зрителей" }[plurals.select(n)] ||
    "зрителей";
  return n.toLocaleString("ru-RU") + " " + suffix;
}
const timeOf = (at) =>
  new Date(at).toLocaleTimeString("ru-RU", {
    hour: "2-digit",
    minute: "2-digit",
  });
const dateOf = (at) =>
  new Date(at).toLocaleDateString("ru-RU", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
function groups(shows, period) {
  const map = new Map();
  for (const s of shows) {
    const d = new Date(s.start);
    d.setHours(0, 0, 0, 0);
    if (period === "week") d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    if (period === "month") d.setDate(1);
    const id = period === "show" ? s.id : String(+d);
    if (!map.has(id))
      map.set(id, {
        id,
        title:
          period === "show"
            ? s.title || "Эфир miffetto"
            : period === "month"
              ? d.toLocaleDateString("ru-RU", {
                  month: "long",
                  year: "numeric",
                })
              : period === "week"
                ? "Неделя с " + dateOf(+d)
                : dateOf(+d),
        start: s.start,
        duration: 0,
        samples: 0,
        total: 0,
        peak: 0,
        money: {},
        count: 0,
        history: [],
        hasGame: false,
      });
    const r = map.get(id);
    r.count++;
    r.duration += Math.max(0, s.last - s.start);
    r.peak = Math.max(r.peak, s.peak);
    r.history =
      period === "show"
        ? s.history
        : [Math.round(s.total / s.samples), ...r.history];
    r.hasGame ||= !!s.baseline;
    for (const k of [
      "total",
      "samples",
      "messages",
      "follow",
      "sub",
      "raid",
      "wins",
      "losses",
      "mmr",
    ])
      r[k] = (r[k] || 0) + s[k];
    for (const [k, v] of Object.entries(s.money))
      r.money[k] = (r.money[k] || 0) + v;
  }
  return [...map.values()];
}
function sampleShows() {
  return [0, 1, 3, 7, 9, 15, 32].map((n, i) => {
    const start = Date.now() - 86400000 * n - 7830000,
      history = [
        13, 16, 24, 21, 24, 31, 29, 39, 42, 38, 33, 36, 47, 45, 57, 51, 46, 48,
        54, 49, 59, 64, 61, 62, 69, 63, 59, 65, 68, 72, 67, 73, 71, 79, 75, 78,
        82, 74, 76, 71,
      ].map((v) => Math.max(2, v - 5 * i));
    return {
      id: "demo" + n,
      start,
      first: start,
      last: start + 7830000,
      history,
      title: [
        "Рейтинг с чатом · Dota 2",
        "Вечерние катки",
        "В поисках винстрика",
      ][i % 3],
      total: history.reduce((a, b) => a + b),
      samples: history.length,
      peak: Math.max(...history),
      messages: 843 - i * 41,
      follow: 14 - i,
      sub: 6,
      raid: 1,
      money: { RUB: 2450 - i * 120 },
      baseline: {},
      wins: 3,
      losses: 1,
      mmr: 50,
    };
  });
}
function sampleFeed() {
  return [
    ["money", "atlas", "500 ₽"],
    ["follow", "river", "Новый фолловер"],
    ["sub", "luna", "Подписка · 3 мес."],
    ["raid", "kana", "Рейд · 24 зр."],
    ["first", "kira", "Привет, впервые здесь!"],
    ["mod", "nox", "Всем хорошего эфира"],
    ["gift", "mia", "Подарочные подписки × 3"],
    ["bits", "yuki", "Cheers · 100 бит"],
    ["points", "tam", "Выбрать героя · 500 баллов"],
  ].map(([kind, name, detail], i) => ({
    id: "d" + i,
    kind,
    name,
    detail,
    seen: i > 1,
    at: Date.now() - 60000 * (i + 1),
  }));
}
function icon(name) {
  const ns = "http://www.w3.org/2000/svg",
    s = document.createElementNS(ns, "svg"),
    u = document.createElementNS(ns, "use");
  u.setAttribute("href", "#i-" + name);
  s.append(u);
  return s;
}
function chart(points) {
  const ns = "http://www.w3.org/2000/svg",
    svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 360 78");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.classList.add("plot");
  const peak = Math.max(1, ...points),
    data = points.length > 1 ? points : [points[0] || 0, points[0] || 0];
  const d = data
    .map(
      (v, i) =>
        (i ? "L" : "M") +
        (360 * i) / (data.length - 1) +
        "," +
        (75 - (70 * v) / peak),
    )
    .join(" ");
  for (const area of [true, false]) {
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", d + (area ? " L360,78 H0 Z" : ""));
    path.setAttribute("fill", area ? "currentColor" : "none");
    path.setAttribute("opacity", area ? ".09" : "1");
    path.setAttribute("stroke", area ? "none" : "currentColor");
    path.setAttribute("stroke-width", "2");
    path.setAttribute("vector-effect", "non-scaling-stroke");
    svg.append(path);
  }
  return svg;
}
function metrics(rows) {
  const grid = el("div", "", "metrics");
  for (const [title, value] of rows) {
    const cell = el("div");
    cell.append(el("small", title), el("b", String(value)));
    grid.append(cell);
  }
  return grid;
}
function duration(ms) {
  const m = Math.floor(ms / 60000);
  return Math.floor(m / 60) + " ч " + String(m % 60).padStart(2, "0") + " мин";
}
let selectedShow = "",
  feedLimit = 60,
  demoFeed = [],
  demoShows = [];
function showStats() {
  const shows = demo ? demoShows : state.shows,
    active = demo ? "demo0" : state.active;
  const snap = $("snapshot"),
    report = $("report"),
    past = $("past"),
    period = $("period").value;
  snap.replaceChildren();
  report.replaceChildren();
  past.replaceChildren();
  const current = shows.find((s) => s.id === active) || shows[0];
  const heading = button(
    active ? "В эфире" : "Последний эфир",
    () => page("analytics"),
    "sectionLink",
  );
  heading.append(icon("arrow-up-right"));
  snap.append(heading);
  if (current) {
    const n = el("div", "", "now");
    n.append(
      el("b", String(current.history.at(-1))),
      el(
        "small",
        active ? viewers(current.history.at(-1)).split(" ").at(-1) : "в конце",
      ),
      el("small", duration(current.last - current.start)),
    );
    snap.append(
      n,
      chart(current.history),
      metrics([
        ["Сообщения", current.messages],
        ["Фолловеры", "+" + current.follow],
      ]),
    );
  } else {
    heading.textContent = "Сводка эфира";
    snap.append(
      el("p", "Здесь появятся онлайн, график зрителей и активность чата."),
    );
  }
  const items = groups(shows, period),
    r = items.find((g) => g.id === selectedShow) || items[0];
  if (!r) {
    report.append(
      el(
        "p",
        "Статистика начнёт собираться во время эфира при подключённом Twitch. В деморежиме есть пример отчёта.",
      ),
    );
    return;
  }
  const single = period === "show";
  report.append(
    el("h3", r.title),
    el(
      "p",
      (single
        ? dateOf(r.start) + " · " + timeOf(r.start)
        : "Эфиров · " + r.count) +
        "  /  " +
        duration(r.duration),
    ),
  );
  const g = el("div", "", "graph");
  g.append(
    el(
      "small",
      single ? "Зрители · последние замеры" : "Средний онлайн по эфирам",
    ),
    chart(r.history),
  );
  report.append(g);
  const values = [
    ["Средний онлайн", (r.total / r.samples).toFixed(1)],
    ["Пиковый онлайн", r.peak],
    ["Сообщения", r.messages],
    ["Новые фолловеры", "+" + r.follow],
    ["Подписки", r.sub],
    ["Рейды", r.raid],
    [
      "Донаты",
      Object.entries(r.money)
        .map(([k, v]) => v.toLocaleString("ru-RU") + " " + k)
        .join(" · ") || "—",
    ],
  ];
  if (r.hasGame)
    values.push(
      ["Матчи", r.wins + r.losses],
      ["Победы", r.wins + " / " + (r.wins + r.losses)],
      ["MMR", (r.mmr > 0 ? "+" : "") + r.mmr],
    );
  report.append(
    metrics(values),
    el(
      "p",
      demo
        ? "Пример отчёта · деморежим"
        : "По данным, полученным при подключении. Онлайн усреднён по замерам примерно раз в 30 секунд. Время считается от начала эфира до последней проверки.",
      "hint",
    ),
  );
  past.append(el("h3", "История"));
  for (const item of items) {
    const b = button(
      "",
      () => {
        selectedShow = item.id;
        showStats();
        $("analytics").scrollTop = 0;
      },
      item === r ? "chosen" : "",
    );
    b.append(
      el(
        "span",
        single ? dateOf(item.start) + " · " + timeOf(item.start) : item.title,
      ),
      el("small", duration(item.duration) + "   /   Пик " + item.peak),
    );
    past.append(b);
  }
}
function mark(id) {
  if (demo) {
    for (const x of demoFeed) if (!id || x.id === id) x.seen = true;
    showFeed();
  } else run("read", { id });
}
function eventRow(row, short) {
  const [, sym, color] = kinds[row.kind];
  const b = button("", () => mark(row.id), "event" + (row.seen ? "" : " new"));
  b.title =
    (short ? row.name + " · " + row.detail + "\n" : "") +
    (row.seen ? "Прочитано" : "Отметить прочитанным");
  const tag = el("span");
  tag.style.setProperty("--tint", color);
  tag.append(icon(sym));
  const words = el("div");
  words.append(el("b", row.name), el("small", row.detail));
  const date = el("small", timeOf(row.at));
  date.title = new Date(row.at).toLocaleString("ru-RU");
  b.append(tag, words, date);
  if (!short) b.append(icon(row.seen ? "check-check" : "check"));
  return b;
}
function showFeed() {
  const data = demo ? demoFeed : state.activity,
    count = data.filter((x) => !x.seen).length;
  $("unread").textContent = count > 99 ? "99+" : count || "";
  $("unread").title = count ? "Непрочитанные события · " + count : "";
  $("markAll").disabled = !count;
  const head = button("События", () => page("activity"), "sectionLink");
  head.append(icon("arrow-up-right"));
  $("latest").replaceChildren(
    head,
    ...data.slice(0, 4).map((x) => eventRow(x, true)),
  );
  if (!data.length) $("latest").append(el("p", "Новых событий пока нет."));
  const list = data.filter(
    (x) =>
      (!$("typeFilter").value || $("typeFilter").value === x.kind) &&
      (!$("onlyNew").checked || !x.seen),
  );
  $("feed").replaceChildren();
  let day;
  for (const x of list.slice(0, feedLimit)) {
    if (dateOf(x.at) !== day) {
      day = dateOf(x.at);
      $("feed").append(el("h4", day));
    }
    $("feed").append(eventRow(x, false));
  }
  $("more").hidden = list.length <= feedLimit;
  if (!list.length) $("feed").append(el("p", "Нет событий для отображения."));
}
