import electron from "electron";
import fs from "node:fs";
import sharp from "sharp";
import { NtExecutable, NtExecutableResource } from "pe-library";
import { Data, Resource } from "resedit";
const dest = process.argv.includes("--staging")
  ? "dist/staging/Miffi Studio"
  : "dist/Miffi Studio";
const png = await sharp("app/cat.svg", { density: 192 })
  .resize(256)
  .png()
  .toBuffer();
fs.writeFileSync("app/cat.png", png);
const ico = Buffer.alloc(22);
ico[2] = ico[4] = ico[10] = 1;
ico[12] = 32;
ico.writeUInt32LE(png.length, 14);
ico[18] = 22;
const exe = NtExecutable.from(fs.readFileSync(electron), { ignoreCert: true });
const res = NtExecutableResource.from(exe);
Resource.IconGroupEntry.replaceIconsForResource(
  res.entries,
  1,
  1033,
  Data.IconFile.from(Buffer.concat([ico, png])).icons.map((i) => i.data),
);
res.outputResource(exe);
fs.cpSync("node_modules/electron/dist", dest, {
  recursive: true,
  filter: (f) => !f.endsWith("electron.exe") && !f.endsWith("default_app.asar"),
});
fs.writeFileSync(dest + "/Miffi Studio.exe", Buffer.from(exe.generate()));
fs.cpSync("app", dest + "/resources/app/app", { recursive: true });
for (const name of [
  "start.cjs",
  "updater.cjs",
  "update-key.pem",
  "package.json",
])
  fs.copyFileSync(name, dest + "/resources/app/" + name);
