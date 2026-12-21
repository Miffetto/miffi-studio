"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { Updater, unpack, asset, limit } = require("../updater.cjs");
const { publicKey: key, privateKey } = crypto.generateKeyPairSync("ed25519");
const runtime = "44.9.3";
const names = [
  "main.cjs",
  "preload.cjs",
  "index.html",
  "ui.js",
  "style.css",
  "cat.png",
];
const files = Object.fromEntries(
  names.map((name) => [name, Buffer.from("signed " + name).toString("base64")]),
);
function sign(version = "1.3.0", fields = {}, signer = privateKey) {
  const data = Buffer.from(
    JSON.stringify({
      version,
      format: 1,
      runtime,
      product: "miffi-studio",
      platform: "win32-x64",
      files,
      ...fields,
    }),
  );
  return Buffer.from(
    JSON.stringify({
      payload: data.toString("base64"),
      signature: crypto.sign(null, data, signer).toString("base64"),
    }),
  );
}
function fixture(
  t,
  request = async () => {
    throw Error("offline");
  },
) {
  const tmp = fs.realpathSync(os.tmpdir());
  const root = fs.mkdtempSync(path.join(tmp, "miffi-update-"));
  const local = path.join(root, asset);
  t.after(() => {
    const target = fs.realpathSync(root);
    assert.equal(path.dirname(target), tmp);
    assert.match(path.basename(target), /^miffi-update-[A-Za-z0-9]+$/);
    fs.rmSync(target, { recursive: true });
  });
  const create = () =>
    new Updater({ root, local, version: "1.1.1", runtime, key, request });
  return { root, local, create };
}
function release(tag_name = "v1.3.0", assets = [{ name: asset, size: 800 }]) {
  return Response.json({ tag_name, assets });
}
test("a local update is offline, opt-in and loaded after restart", async (t) => {
  const { root, local, create } = fixture(t);
  fs.writeFileSync(local, sign());
  const initial = create();
  assert.equal(initial.select(root), root);
  assert.throws(() => initial.stage("1.3.0"));
  assert.deepEqual(await initial.check(), {
    version: "1.3.0",
    source: "На этом ПК",
  });
  assert(!fs.existsSync(initial.pending));
  assert.throws(() => initial.stage("1.4.0"));
  initial.stage("1.3.0");
  assert.throws(() => initial.stage("1.3.0"));
  assert.equal(create().select(root, true), root);
  const next = create();
  const dir = next.select(root);
  assert.equal(
    fs.readFileSync(path.join(dir, "main.cjs"), "utf8"),
    "signed main.cjs",
  );
  assert.equal(next.version, "1.3.0");
  assert(!fs.existsSync(next.active));
  assert.match(next.confirm(), /обновлена/);
  assert(fs.existsSync(next.active));
  assert(!fs.existsSync(next.trial));
  fs.writeFileSync(path.join(dir, "main.cjs"), "changed");
  const after = create();
  assert.equal(after.select(root), dir);
  assert.equal(after.version, "1.3.0");
  assert.equal(
    fs.readFileSync(path.join(dir, "main.cjs"), "utf8"),
    "signed main.cjs",
  );
  assert.equal((await after.check()).version, undefined);
});
test("an interrupted second update rolls back to the last confirmed version", async (t) => {
  const { root, local, create } = fixture(t);
  const old = create();
  fs.writeFileSync(local, sign());
  await old.check();
  old.stage("1.3.0");
  const stable = create();
  const dir = stable.select(root);
  stable.confirm();
  fs.writeFileSync(local, sign("1.4.0"));
  await stable.check();
  stable.stage("1.4.0");
  const trial = create();
  trial.select(root);
  assert.equal(trial.version, "1.4.0");
  const recovery = create();
  assert.equal(recovery.select(root), dir);
  assert.equal(recovery.version, "1.3.0");
  assert.match(recovery.confirm(), /Восстановлена/);
  assert(!fs.existsSync(recovery.trial));
});
test("cancelled restarts do not install updates", async (t) => {
  const { root, local, create } = fixture(t);
  fs.writeFileSync(local, sign());
  const u = create();
  await u.check();
  u.stage("1.3.0");
  u.cancelRestart();
  assert.equal(create().select(root), root);
});
test("corruption before restart or a broken active package keeps the base operational", async (t) => {
  const { root, local, create } = fixture(t);
  fs.writeFileSync(local, sign());
  const u = create();
  await u.check();
  u.ready.bytes[12] ^= 1;
  assert.throws(() => u.stage("1.3.0"));
  await u.check();
  u.stage("1.3.0");
  fs.writeFileSync(u.pending, "truncated");
  assert.equal(create().select(root), root);
  fs.writeFileSync(u.active, "not a package");
  assert.equal(create().select(root), root);
});
test("wrong key, oversized packages, incompatible builds and unsafe file names are rejected", () => {
  const read = (b) => unpack(b, key, runtime);
  assert.throws(() =>
    read(sign("1.3.0", {}, crypto.generateKeyPairSync("ed25519").privateKey)),
  );
  assert.throws(() => read(Buffer.alloc(limit + 1)));
  for (const name of [
    "../evil.js",
    "..\\evil.js",
    "C:evil.js",
    "abc.exe",
    "con.js",
    "NUL.cjs",
    "font.svg:bin",
    "user.js.",
  ])
    assert.throws(() =>
      read(sign("1.3.0", { files: { ...files, [name]: "QQ==" } })),
    );
  for (const fields of [
    { files: {} },
    { platform: "other" },
    { product: "other" },
    { version: "1.3.0-rc" },
    { version: "1.03.0" },
    { runtime: "1.2.3" },
    { format: 2 },
  ])
    assert.throws(() => read(sign("1.3.0", fields)));
});
test("GitHub metadata and signed release are matched, no URL or credentials are taken from the renderer", async (t) => {
  const urls = [];
  const request = async (url, opts) => {
    assert(!opts.headers.Authorization);
    assert.equal(opts.redirect, "manual");
    urls.push(url);
    if (urls.length === 1) return release();
    if (urls.length === 2)
      return Response.redirect(
        "https://release-assets.githubusercontent.com/file",
      );
    return new Response(sign());
  };
  const { create, local } = fixture(t, request);
  fs.writeFileSync(local, sign("1.1.0"));
  assert.deepEqual(await create().check(), {
    version: "1.3.0",
    source: "GitHub",
  });
  assert.deepEqual(urls, [
    "https://api.github.com/repos/Miffetto/miffi-studio/releases/latest",
    "https://github.com/Miffetto/miffi-studio/releases/download/v1.3.0/" +
      asset,
    "https://release-assets.githubusercontent.com/file",
  ]);
});
test("missing releases and rate limits are distinct from an up-to-date build", async (t) => {
  for (const [response, pattern] of [
    [new Response("", { status: 404 }), /нет доступных/],
    [new Response("", { status: 403 }), /ограничил/],
    [release("1.1.1"), /последняя/],
    [release("v1.2.1", []), /нет пакета/],
    [release("v1.3.0-beta"), /номер релиза/],
  ]) {
    const u = fixture(t, async () => response).create();
    assert.match((await u.check()).message, pattern);
    assert.throws(() => u.stage("1.3.0"));
  }
});
test("untrusted redirect, wrong tag and download limits never enable install", async (t) => {
  for (const response of [
    Response.redirect("https://attacker.example/file"),
    Response.redirect("http://github.com/file"),
    new Response(sign("1.3.1")),
    new Response(sign(), { headers: { "content-length": String(limit + 1) } }),
    new Response(Buffer.alloc(limit + 1)),
  ]) {
    let count = 0;
    const u = fixture(t, async () =>
      ++count === 1 ? release() : response,
    ).create();
    assert(!(await u.check()).version);
    assert.equal(count, 2);
    assert.throws(() => u.stage("1.3.0"));
  }
});
