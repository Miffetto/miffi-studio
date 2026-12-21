const defaults = {
  accent: "#ffbd87",
  font: "Manrope",
  size: 14,
  density: "normal",
  left: 202,
  right: 288,
  showLeft: true,
  showRight: true,
  dota: false,
  moderation: true,
  events: true,
  summary: true,
  avatars: true,
  sound: true,
  volume: 35,
  motion: true,
  friends: {},
  days: 30,
  keys: ["Ctrl+Alt+M", "Ctrl+Alt+K", "Ctrl+Alt+J", "Ctrl+Alt+G"],
  gameX: 100,
  gameY: 46,
  gameCount: 4,
  gameSize: 14,
  gameOpacity: 64,
  gameWidth: 322,
  opacity: 100,
  pin: false,
  bttv: true,
  ffz: true,
  seven: true,
  remember: false,
};
function options(base, changes) {
  const next = { ...base };
  for (const [key, value] of Object.entries(changes)) {
    if (!Object.hasOwn(defaults, key)) continue;
    const range = {
      size: [12, 20],
      volume: [0, 100],
      opacity: [35, 100],
      left: [178, 285],
      right: [256, 420],
      gameX: [0, 100],
      gameY: [0, 100],
      gameCount: [2, 6],
      gameSize: [12, 19],
      gameOpacity: [20, 100],
      gameWidth: [220, 480],
    }[key];
    if (range && Number.isInteger(value))
      next[key] = Math.max(range[0], Math.min(value, range[1]));
    else if (typeof defaults[key] === "boolean" && typeof value === "boolean")
      next[key] = value;
    else if (key === "days" && [1, 7, 30, 90, 365].includes(value))
      next.days = value;
    else if (key === "accent" && /^#[a-f0-9]{6}$/i.test(value))
      next.accent = value;
    else if (key === "density" && ["normal", "dense", "airy"].includes(value))
      next.density = value;
    else if (
      key === "font" &&
      ["Manrope", "Segoe UI", "Arial", "Consolas"].includes(value)
    )
      next.font = value;
    else if (key === "friends" && value && typeof value === "object")
      next.friends = Object.fromEntries(
        Object.entries(value)
          .filter(
            ([k, v]) =>
              /^[a-z0-9_]{1,25}$/.test(k) && /^#[a-f0-9]{6}$/i.test(v),
          )
          .slice(0, 200),
      );
    else if (key === "keys") {
      if (
        !Array.isArray(value) ||
        ![3, 4].includes(value.length) ||
        new Set(value).size !== value.length ||
        !value.every((k) =>
          /^(?=Ctrl|Alt)(?:Ctrl\+)?(?:Alt\+)?(?:Shift\+)?(?:[A-Z0-9]|F(?:[1-9]|1[0-2]))$/.test(
            k,
          ),
        )
      )
        throw Error("Выбери разные сочетания с Ctrl или Alt");
      next.keys = [...value];
      // Earlier installations had only three bindings.
      if (value.length === 3)
        next.keys.push(
          [defaults.keys[3], "Ctrl+Alt+H", "Ctrl+Alt+Y", "Ctrl+Alt+U"].find(
            (k) => !value.includes(k),
          ),
        );
    }
  }
  return next;
}
async function emoteMap(id, prefs, request = fetch) {
  const sources = [];
  function add(path, provider, channel) {
    sources.push({ path, provider, channel });
  }
  for (const channel of [false, true]) {
    if (prefs.ffz)
      add(
        "https://api.frankerfacez.com/v1/" +
          (channel ? "room/id/" + id : "set/global"),
        "ffz",
        channel,
      );
    if (prefs.bttv)
      add(
        "https://api.betterttv.net/3/cached/" +
          (channel ? "users/twitch/" + id : "emotes/global"),
        "bttv",
        channel,
      );
    if (prefs.seven)
      add(
        "https://7tv.io/v3/" +
          (channel ? "users/twitch/" + id : "emote-sets/global"),
        "seven",
        channel,
      );
  }
  const results = await Promise.all(
    sources.map(async ({ path, provider, channel }) => {
      const out = [];
      try {
        const r = await request(path, {
          signal: AbortSignal.timeout(8000),
          redirect: "error",
        });
        if (!r.ok) return out;
        const data = await r.json();
        const list =
          provider === "ffz"
            ? Object.entries(data.sets || {})
                .filter(
                  ([key]) =>
                    channel ||
                    !data.default_sets ||
                    data.default_sets.includes(+key),
                )
                .flatMap(([, s]) => s.emoticons || [])
            : provider === "seven"
              ? data.emote_set?.emotes || data.emotes || []
              : channel
                ? [...(data.sharedEmotes || []), ...(data.channelEmotes || [])]
                : data;
        for (const e of list.slice(0, 2000)) {
          const name = e.code || e.name;
          if (
            !/^[a-z0-9_-]+$/i.test(e.id) ||
            typeof name !== "string" ||
            name.length > 100
          )
            continue;
          const url =
            provider === "seven"
              ? "https://cdn.7tv.app/emote/" + e.id + "/2x.webp"
              : provider === "bttv"
                ? "https://cdn.betterttv.net/emote/" + e.id + "/2x"
                : "https://cdn.frankerfacez.com/emote/" +
                  e.id +
                  "/" +
                  (e.urls?.["2"] ? "2" : "1");
          out.push([name, url]);
        }
      } catch {}
      return out;
    }),
  );
  return Object.fromEntries(results.flat());
}
module.exports = { defaults, options, emoteMap };
