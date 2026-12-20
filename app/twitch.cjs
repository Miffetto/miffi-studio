"use strict";
const { setTimeout: wait } = require("node:timers/promises");

const scopes =
    "user:read:chat user:write:chat moderator:manage:banned_users moderator:manage:chat_messages moderator:manage:chat_settings channel:manage:polls channel:manage:predictions channel:manage:broadcast moderator:read:followers channel:read:subscriptions",
  auth = "https://id.twitch.tv/oauth2/",
  api = "https://api.twitch.tv/helix/";
class Twitch {
  constructor() {
    this.controller = new AbortController();
    this.sockets = new Set();
    this.view = { status: "Отключён", live: false };
  }
  stop() {
    this.controller.abort();
    clearTimeout(this.retry);
    clearTimeout(this.renew);
    for (const s of this.sockets) s.close();
    this.token = null;
    this.view = { status: "Отключён", live: false };
  }
  fail(msg) {
    this.stop();
    this.view.status = msg;
  }
  async request(url, body, headers = {}, method = body ? "POST" : "GET") {
    const res = await fetch(url, {
      headers,
      method,
      body,
      redirect: "error",
      signal: AbortSignal.any([
        this.controller.signal,
        AbortSignal.timeout(8500),
      ]),
    });
    if (res.status === 204) return {};
    const data = await res.json();
    if (!res.ok)
      throw Object.assign(Error("Twitch " + res.status), {
        code: res.status,
        reason: data.message || data.error,
      });
    return data;
  }
  helix(endpoint, data, method) {
    return this.request(
      api + endpoint,
      data ? JSON.stringify(data) : undefined,
      {
        "Client-Id": this.client,
        Authorization: "Bearer " + this.token.access_token,
        "Content-Type": "application/json",
      },
      method,
    );
  }
  async extra(session_id) {
    const id = this.channel;
    for (const type of [
      "channel.chat.message_delete",
      "channel.chat.clear_user_messages",
      "channel.chat.clear",
      "channel.raid",
      "channel.follow",
      "channel.subscribe",
    ]) {
      const condition =
        type === "channel.raid"
          ? { to_broadcaster_user_id: id }
          : type === "channel.follow"
            ? { broadcaster_user_id: id, moderator_user_id: id }
            : type === "channel.subscribe"
              ? { broadcaster_user_id: id }
              : { broadcaster_user_id: id, user_id: id };
      try {
        await this.helix("eventsub/subscriptions", {
          type,
          version: type === "channel.follow" ? "2" : "1",
          condition,
          transport: { method: "websocket", session_id },
        });
      } catch {
        this.view.warning = "Часть событий недоступна: " + type;
      }
    }
  }
  async start(client) {
    this.client = client;
    this.view.status = "Запрашиваю код…";
    try {
      const grant = await this.request(
        auth + "device",
        new URLSearchParams({ client_id: client, scopes }),
      );
      if (!grant.device_code || !grant.user_code || !grant.expires_in)
        throw Error();
      this.view.code = grant.user_code;
      this.view.status = "Подтверди вход в Twitch";
      let delay = Math.max(5, Number(grant.interval) || 5);
      const end = Date.now() + grant.expires_in * 1000;
      while (Date.now() < end) {
        await wait(delay * 1000, null, { signal: this.controller.signal });
        try {
          this.token = await this.request(
            auth + "token",
            new URLSearchParams({
              client_id: client,
              scopes,
              device_code: grant.device_code,
              grant_type: "urn:ietf:params:oauth:grant-type:device_code",
            }),
          );
          break;
        } catch (e) {
          if (e.reason === "slow_down") delay += 5;
          else if (e.reason !== "authorization_pending") throw e;
        }
      }
      delete this.view.code;
      if (!this.token) return this.fail("Код истёк. Подключись снова.");
      await this.validate();
      const users = await this.helix("users?login=miffetto");
      this.channel = users.data.find((u) => u.login === "miffetto")?.id;
      if (this.channel !== this.bot)
        return this.fail("Подключи аккаунт miffetto для управления каналом.");
      this.connect();
    } catch (e) {
      if (!this.controller.signal.aborted)
        this.fail(
          "Вход не завершён. Проверь Client ID, тип Public и подключение к Twitch." +
            (e.code ? " HTTP " + e.code : ""),
        );
    }
  }
  async validate() {
    const v = await this.request(auth + "validate", null, {
      Authorization: "OAuth " + this.token.access_token,
    });
    if (
      !v.user_id ||
      v.client_id !== this.client ||
      (this.bot && this.bot !== v.user_id) ||
      !scopes.split(" ").every((k) => v.scopes.includes(k))
    )
      throw Error();
    this.bot = v.user_id;
    this.view.login = v.login;
    this.renew = setTimeout(
      async () => {
        try {
          if (v.expires_in <= 3650)
            this.token = await this.request(
              auth + "token",
              new URLSearchParams({
                grant_type: "refresh_token",
                client_id: this.client,
                refresh_token: this.token.refresh_token,
              }),
            );
          await this.validate();
        } catch {
          this.fail("Сессия истекла. Подключись снова.");
        }
      },
      Math.min(3300, Math.max(15, v.expires_in - 120)) * 1000,
    );
  }
  connect(url = "wss://eventsub.wss.twitch.tv/ws", previous = null) {
    if (this.controller.signal.aborted) return;
    this.view.status = "Подключение к чату…";
    this.view.ready = false;
    const ws = new WebSocket(url);
    this.sockets.add(ws);
    this.current = ws;
    let timeout = 15000,
      timer,
      ready = false;
    const watchdog = () => {
      clearTimeout(timer);
      timer = setTimeout(() => ws.close(), timeout);
    };
    watchdog();
    ws.onerror = () => ws.close();
    ws.onclose = () => {
      clearTimeout(timer);
      this.sockets.delete(ws);
      if (this.current !== ws || this.controller.signal.aborted) return;
      previous?.close();
      this.view.ready = false;
      this.view.status = "Связь потеряна. Повтор через 5 секунд…";
      this.retry = setTimeout(() => this.connect(), 5000);
    };
    ws.onmessage = async (e) => {
      try {
        const { metadata, payload } = JSON.parse(e.data);
        watchdog();
        const kind = metadata.message_type;
        if (kind === "session_welcome") {
          timeout =
            (payload.session.keepalive_timeout_seconds || 10) * 1000 + 4000;
          watchdog();
          if (!previous)
            await this.helix("eventsub/subscriptions", {
              type: "channel.chat.message",
              version: "1",
              condition: {
                broadcaster_user_id: this.channel,
                user_id: this.bot,
              },
              transport: {
                method: "websocket",
                session_id: payload.session.id,
              },
            });
          if (this.current !== ws || ws.readyState !== 1) return;
          previous?.close();
          ready = true;
          this.view.ready = true;
          this.view.status = "Чат подключён";
          if (!previous) this.extra(payload.session.id);
          this.onReady?.();
        } else if (kind === "session_reconnect" && this.current === ws) {
          const u = new URL(payload.session.reconnect_url);
          if (u.protocol !== "wss:" || !u.hostname.endsWith(".twitch.tv"))
            return ws.close();
          this.connect(u.href, ws);
        } else if (kind === "revocation")
          this.fail("Доступ отозван. Подключись снова.");
        else if (kind === "notification" && ready)
          this.onEvent?.(metadata.subscription_type, payload.event);
      } catch (e) {
        if (e.code === 401 || e.code === 403)
          return this.fail("Twitch отклонил доступ. Проверь права аккаунта.");
        if (!ready) ws.close();
        else this.view.status = "Ошибка доставки. Повторной отправки не будет.";
      }
    };
  }
}
module.exports = Twitch;
