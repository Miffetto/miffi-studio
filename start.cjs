"use strict";
// Stable entry point of the portable Windows build. The current version can
// change, but this file, the public key and Electron stay in the base bundle.
const { app } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const loader = require("./updater.cjs");
const preview = process.argv.includes("--preview");
if (preview) app.setPath("userData", process.cwd());
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  const pkg = require("./package.json");
  const updater = (loader.current = new loader.Updater({
    root: __dirname,
    local: path.resolve(process.execPath, "..", "..", "updates", loader.asset),
    key: fs.readFileSync(path.join(__dirname, "update-key.pem")),
    version: pkg.version,
    runtime: process.versions.electron,
  }));
  const base = path.join(
    __dirname,
    pkg.miffiBase === "bridge" ? "bridge" : "app",
  );
  const dir = app.isPackaged ? updater.select(base, preview) : base;
  function recover() {
    // An unconfirmed trial is discarded by select() on the next launch.
    app.relaunch();
    app.exit(1);
  }
  if (updater.testing) updater.watchdog = setTimeout(recover, 45000);
  try {
    require(path.join(dir, "main.cjs"));
  } catch (e) {
    if (!updater.testing) throw e;
    recover();
  }
}
