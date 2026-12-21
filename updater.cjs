"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID, verify } = require("node:crypto");

const asset = "Miffi-Studio-win-x64.miffi";
const repo = "Miffetto/miffi-studio";
const limit = 4 * 1024 * 1024;
const invalid = "Пакет обновления повреждён или подпись неверна.";
const versionPattern = /^(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})$/;
const valid = (v) => typeof v === "string" && versionPattern.test(v);
function newer(v, current) {
  if (typeof v === "string") v = v.replace(/^v/, "");
  if (!valid(v) || !valid(current)) return false;
  const a = v.split(".").map(Number),
    b = current.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

class UpdateError extends Error {}
function check(ok, message = invalid) {
  if (!ok) throw new UpdateError(message);
}
function decode(s) {
  check(typeof s === "string");
  const data = Buffer.from(s, "base64");
  check(data.toString("base64") === s);
  return data;
}
// Only the signed inner document contains version, runtime and file names.
function unpack(bytes, key, runtime) {
  check(bytes.length <= limit);
  let pkg;
  try {
    const envelope = JSON.parse(bytes.toString("utf8"));
    const data = decode(envelope.payload);
    check(verify(null, data, key, decode(envelope.signature)));
    pkg = JSON.parse(data.toString("utf8"));
    check(
      pkg.product === "miffi-studio" &&
        pkg.platform === "win32-x64" &&
        valid(pkg.version),
    );
    const files = Object.entries(pkg.files);
    check(files.length <= 128);
    const names = new Set();
    for (const [name, content] of files) {
      check(
        /^[a-z0-9][a-z0-9_-]{0,95}\.(cjs|js|css|html|woff2|png|svg|txt)$/.test(
          name,
        ),
      );
      check(!/^(con|prn|aux|nul|com\d|lpt\d)\./.test(name) && !names.has(name));
      names.add(name);
      pkg.files[name] = decode(content);
    }
    for (const name of [
      "main.cjs",
      "preload.cjs",
      "index.html",
      "ui.js",
      "style.css",
      "cat.png",
    ])
      check(names.has(name) && pkg.files[name].length);
  } catch {
    throw new UpdateError(invalid);
  }
  check(
    pkg.format === 1 && pkg.runtime === runtime,
    "Для этой версии нужна полная сборка. Открой раздел GitHub.",
  );
  return pkg;
}
function read(file) {
  let stat;
  try {
    stat = fs.lstatSync(file);
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
  check(stat.isFile() && stat.size <= limit);
  return fs.readFileSync(file);
}
function write(file, data) {
  const temp = file + "." + randomUUID() + ".tmp";
  try {
    fs.writeFileSync(temp, data, { flag: "wx", flush: true });
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}
async function download(url, request, metadata = false) {
  const signal = AbortSignal.timeout(metadata ? 12000 : 30000);
  const max = metadata ? 512 * 1024 : limit;
  for (let n = 0; n < 4; n++) {
    const r = await request(url, {
      redirect: "manual",
      signal,
      headers: {
        "User-Agent": "Miffi-Studio",
        Accept: metadata
          ? "application/vnd.github+json"
          : "application/octet-stream",
      },
    });
    if (metadata && r.status === 404) return null;
    if (!metadata && [301, 302, 303, 307, 308].includes(r.status)) {
      const next = new URL(r.headers.get("location") || "", url);
      await r.body?.cancel();
      check(
        next.protocol === "https:" &&
          !next.port &&
          !next.username &&
          !next.password &&
          [
            "github.com",
            "release-assets.githubusercontent.com",
            "objects.githubusercontent.com",
          ].includes(next.hostname),
        "Не удалось подтвердить адрес загрузки.",
      );
      url = next.href;
      continue;
    }
    check(
      r.status === 200,
      r.status === 429 || r.status === 403
        ? "GitHub временно ограничил запросы. Повтори позже."
        : "Не удалось скачать обновление с GitHub.",
    );
    const chunks = [];
    let size = 0;
    check(Number(r.headers.get("content-length")) <= max);
    for await (const part of r.body) {
      size += part.length;
      check(size <= max);
      chunks.push(part);
    }
    return Buffer.concat(chunks, size);
  }
  throw new UpdateError("Слишком много перенаправлений при загрузке.");
}
class Updater {
  constructor({ root, local, version, runtime, key, request = fetch }) {
    this.root = root;
    this.local = local;
    this.dir = path.join(root, ".updates");
    this.version = version;
    this.runtime = runtime;
    this.key = key;
    this.request = request;
    this.active = path.join(this.dir, "active.miffi");
    this.pending = path.join(this.dir, "pending.miffi");
    this.trial = path.join(this.dir, "trial.miffi");
  }
  unpack(bytes) {
    return unpack(bytes, this.key, this.runtime);
  }
  async find() {
    // Defer reading any network data until the user actually asks for a check.
    let bytes = read(this.local);
    if (bytes) {
      const pkg = this.unpack(bytes);
      if (newer(pkg.version, this.version))
        return { bytes, version: pkg.version, source: "На этом ПК" };
    }
    const meta = await download(
      "https://api.github.com/repos/" + repo + "/releases/latest",
      this.request,
      true,
    );
    if (!meta) return { message: "На GitHub пока нет доступных релизов." };
    const release = JSON.parse(meta.toString("utf8"));
    const tag = release.tag_name;
    const version = typeof tag === "string" && tag.replace(/^v/, "");
    check(
      valid(version) && !release.draft && !release.prerelease,
      "Не удалось проверить номер релиза.",
    );
    if (!newer(version, this.version))
      return { message: "Установлена последняя версия." };
    check(
      release.assets?.some(
        (a) => a.name === asset && a.size > 0 && a.size <= limit,
      ),
      "В релизе " + version + " нет пакета для этой сборки. Открой GitHub.",
    );
    bytes = await download(
      "https://github.com/" + repo + "/releases/download/" + tag + "/" + asset,
      this.request,
    );
    check(this.unpack(bytes).version === version);
    return { bytes, version, source: "GitHub" };
  }
  async check() {
    if (this.busy || this.restarting)
      return { message: "Уже выполняется обновление." };
    this.busy = true;
    this.ready = null;
    try {
      const result = await this.find();
      if (!result.bytes) return result;
      this.ready = result;
      return { version: result.version, source: result.source };
    } catch (e) {
      return {
        message:
          e instanceof UpdateError
            ? e.message
            : e?.code
              ? "Нет доступа к локальному пакету."
              : "GitHub недоступен. Проверь соединение и повтори.",
      };
    } finally {
      this.busy = false;
    }
  }
  stage(version) {
    check(
      !this.restarting &&
        !this.busy &&
        this.ready &&
        this.ready.version === version &&
        newer(version, this.version),
      "Сначала проверь обновления.",
    );
    check(this.unpack(this.ready.bytes).version === version);
    fs.mkdirSync(this.dir, { recursive: true });
    write(this.pending, this.ready.bytes);
    this.restarting = true;
  }
  cancelRestart() {
    if (this.restarting) fs.rmSync(this.pending, { force: true });
    this.restarting = false;
  }
  // The executable and original app remain intact. Always verify signed bytes
  // before loading code, even when starting offline after a previous update.
  extract(pkg) {
    const dest = path.join(this.dir, "v" + pkg.version);
    fs.mkdirSync(dest, { recursive: true });
    check(fs.lstatSync(dest).isDirectory());
    for (const [name, data] of Object.entries(pkg.files)) {
      const file = path.join(dest, name);
      if (!read(file)?.equals(data)) write(file, data);
    }
    return dest;
  }
  select(base, preview = false) {
    let dir = base;
    try {
      const current = read(this.active);
      if (current) {
        const pkg = this.unpack(current);
        if (newer(pkg.version, this.version)) {
          dir = this.extract(pkg);
          this.version = pkg.version;
        }
      }
    } catch {
      this.notice =
        "Не удалось проверить установленную версию. Запущена исходная сборка.";
    }
    if (preview) return dir;
    try {
      if (fs.existsSync(this.trial)) {
        this.notice =
          "Обновление не запустилось. Восстановлена версия " +
          this.version +
          ".";
        fs.rmSync(this.trial);
      }
      if (fs.existsSync(this.pending)) {
        fs.renameSync(this.pending, this.trial);
        const pkg = this.unpack(read(this.trial));
        check(newer(pkg.version, this.version));
        const candidate = this.extract(pkg);
        this.version = pkg.version;
        this.testing = true;
        return candidate;
      }
    } catch {
      this.notice =
        "Не удалось установить обновление. Сохранена версия " +
        this.version +
        ".";
    }
    return dir;
  }
  // Commit only after the new renderer successfully received state and rendered.
  confirm() {
    if (this.testing) {
      check(this.unpack(read(this.trial)).version === this.version);
      fs.renameSync(this.trial, this.active);
      this.testing = false;
      clearTimeout(this.watchdog);
      this.notice = "Miffi Studio обновлена до " + this.version;
    }
    const message = this.notice;
    this.notice = null;
    return message;
  }
}
module.exports = { Updater, unpack, newer, asset, limit };
