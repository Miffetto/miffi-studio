"use strict";
function check(ok) {
  if (!ok) throw Error("Проверь поля формы");
}
function text(v, n) {
  check(typeof v === "string" && v.trim() && v.length <= n);
  return v.trim();
}
async function act(t, a) {
  check(t.view.ready && t.bot === t.channel && t.channel);
  const id = t.channel,
    b = "broadcaster_id=" + id,
    mod = b + "&moderator_id=" + id;
  const call = (path, data, method) => t.helix(path, data, method);
  switch (a.type) {
    case "send": {
      const r = await call("chat/messages", {
        sender_id: id,
        broadcaster_id: id,
        message: text(a.value, 500),
      });
      if (!r.data?.[0]?.is_sent) throw Error("Twitch отклонил сообщение");
      break;
    }
    case "unbanLogin": {
      check(/^[a-z0-9_]{1,25}$/i.test(a.login));
      const user = (await call("users?login=" + a.login)).data?.[0]?.id;
      if (!user) throw Error("Пользователь не найден");
      return act(t, { type: "unban", user });
    }
    case "ban":
    case "unban": {
      check(/^\d+$/.test(a.user) && a.user !== id);
      if (a.type === "unban")
        return call(
          "moderation/bans?" + mod + "&user_id=" + a.user,
          null,
          "DELETE",
        );
      check(
        Number.isInteger(a.duration) &&
          a.duration >= 0 &&
          a.duration <= 1209600,
      );
      const data = {
        user_id: a.user,
        reason: String(a.reason || "").slice(0, 400),
      };
      if (a.duration) data.duration = a.duration;
      return call("moderation/bans?" + mod, { data });
    }
    case "delete":
    case "clear":
      if (a.type === "delete") check(/^[a-zA-Z0-9-]+$/.test(a.message));
      return call(
        "moderation/chat?" +
          mod +
          (a.type === "clear" ? "" : "&message_id=" + a.message),
        null,
        "DELETE",
      );
    case "mode":
      check(
        [
          "slow_mode",
          "follower_mode",
          "emote_mode",
          "subscriber_mode",
        ].includes(a.mode) && typeof a.value === "boolean",
      );
      return call(
        "chat/settings?" + mod,
        {
          [a.mode]: a.value,
          ...(a.value && a.mode === "slow_mode"
            ? { slow_mode_wait_time: 10 }
            : {}),
          ...(a.value && a.mode === "follower_mode"
            ? { follower_mode_duration: 0 }
            : {}),
        },
        "PATCH",
      );
    case "title": {
      const data = { title: text(a.title, 140) };
      if (a.game) {
        const games = await call(
          "games?name=" + encodeURIComponent(text(a.game, 100)),
        );
        if (!games.data?.length) throw Error("Категория не найдена");
        data.game_id = games.data[0].id;
      }
      return call("channels?" + b, data, "PATCH");
    }
    case "poll":
    case "prediction": {
      const p = a.type === "poll";
      check([60, 120, 300, 600].includes(a.duration));
      const options = [a.left, a.right].map((v) => ({ title: text(v, 25) }));
      check(options[0].title !== options[1].title);
      return call(p ? "polls" : "predictions", {
        broadcaster_id: id,
        title: text(a.title, p ? 60 : 45),
        [p ? "choices" : "outcomes"]: options,
        [p ? "duration" : "prediction_window"]: a.duration,
      });
    }
    case "finish": {
      check(["polls", "predictions"].includes(a.kind) && /^[\w-]+$/.test(a.id));
      check(
        a.kind === "polls"
          ? a.status === "TERMINATED"
          : ["LOCKED", "CANCELED", "RESOLVED"].includes(a.status),
      );
      const body = { id: a.id, status: a.status, broadcaster_id: id };
      if (a.status === "RESOLVED") body.winning_outcome_id = text(a.winner, 80);
      return call(a.kind + "?" + b, body, "PATCH");
    }
    default:
      throw Error("Неизвестная команда");
  }
}
module.exports = act;
