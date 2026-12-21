"use strict";
// Windows publishing helper. Neither the plaintext key nor its DPAPI blob is
// copied into the repository, the portable build or a release package.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");
const { asset, unpack } = require("../updater.cjs");
const pkg = require("../package.json");
const root = path.resolve(__dirname, "..");
if (process.platform !== "win32" || process.arch !== "x64")
  throw Error("Run this on Windows x64.");
const dir = path.join(process.env.LOCALAPPDATA, "MiffiStudioPublisher");
const file = path.join(dir, "publisher.dpapi");
const pem = path.join(root, "update-key.pem");
function dpapi(bytes, protect) {
  const operation = protect ? "Protect" : "Unprotect";
  const script = [
    "$ErrorActionPreference='Stop'",
    "Add-Type -AssemblyName System.Security",
    "$inBytes=[Convert]::FromBase64String([Console]::In.ReadToEnd())",
    "$result=[Security.Cryptography.ProtectedData]::" +
      operation +
      "($inBytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)",
    "[Console]::Out.Write([Convert]::ToBase64String($result))",
  ].join(";");
  const child = spawnSync(
    path.join(
      process.env.SystemRoot,
      "System32",
      "WindowsPowerShell",
      "v1.0",
      "powershell.exe",
    ),
    ["-NoLogo", "-NonInteractive", "-NoProfile", "-Command", script],
    { input: bytes.toString("base64"), windowsHide: true, encoding: "ascii" },
  );
  if (child.status !== 0 || !child.stdout)
    throw Error("Windows DPAPI failed. Check the publishing account.");
  return Buffer.from(child.stdout, "base64");
}
if (process.argv.includes("--init")) {
  if (fs.existsSync(file) || fs.existsSync(pem))
    throw Error("Publisher already initialized. Refusing to replace any key.");
  const pair = crypto.generateKeyPairSync("ed25519");
  const der = pair.privateKey.export({ format: "der", type: "pkcs8" });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, dpapi(der, true), { flag: "wx", flush: true });
  der.fill(0);
  fs.writeFileSync(
    pem,
    pair.publicKey.export({ format: "pem", type: "spki" }),
    { flag: "wx" },
  );
  console.log("Publisher initialized for the current Windows user.");
  process.exit(0);
}
if (!fs.existsSync(file))
  throw Error(
    "The publisher key is missing on this PC. Use the original signing account.",
  );
const publicKey = fs.readFileSync(pem);
const der = dpapi(fs.readFileSync(file), false);
const key = crypto.createPrivateKey({ key: der, format: "der", type: "pkcs8" });
der.fill(0);
if (!crypto.createPublicKey(key).equals(crypto.createPublicKey(publicKey)))
  throw Error("The publishing key does not match the app.");
const source = path.join(root, "app");
const files = Object.create(null);
for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
  if (!entry.isFile()) throw Error("Unexpected entry: " + entry.name);
  files[entry.name] = fs
    .readFileSync(path.join(source, entry.name))
    .toString("base64");
}
const runtime = pkg.devDependencies.electron;
const payload = Buffer.from(
  JSON.stringify({
    product: "miffi-studio",
    format: 1,
    version: pkg.version,
    runtime,
    platform: "win32-x64",
    files,
  }),
);
const bytes = Buffer.from(
  JSON.stringify({
    payload: payload.toString("base64"),
    signature: crypto.sign(null, payload, key).toString("base64"),
  }),
);
unpack(bytes, publicKey, runtime);
const folder = path.join(root, "dist", "updates");
const dest = path.join(folder, asset);
fs.mkdirSync(folder, { recursive: true });
const temp = dest + "." + crypto.randomUUID() + ".tmp";
fs.writeFileSync(temp, bytes, { flag: "wx", flush: true });
fs.renameSync(temp, dest);
console.log(
  "Miffi Studio " + pkg.version + " | " + bytes.length + " bytes | " + dest,
);
