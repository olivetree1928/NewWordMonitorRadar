import { cpSync, mkdirSync, rmSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = join(root, "public");

if (existsSync(publicDir)) {
  rmSync(publicDir, { recursive: true, force: true });
}
mkdirSync(publicDir, { recursive: true });

const staticDir = join(root, "web", "static");
const assetFiles = [
  "styles.css",
  "app.js",
  "tiktok.css",
  "tiktok.js",
  "trends.css",
  "trends.js",
  "reddit.css",
  "reddit.js",
  "toolify.css",
  "toolify.js",
  "webcafe.css",
  "webcafe.js",
  "sites.css",
  "sites.js",
  "twitter.css",
  "twitter.js",
  "login.css",
  "login.js",
];
mkdirSync(join(publicDir, "assets"), { recursive: true });
for (const f of assetFiles) {
  cpSync(join(staticDir, f), join(publicDir, "assets", f));
}
const staticAssetsDir = join(staticDir, "assets");
if (existsSync(staticAssetsDir)) {
  for (const f of ["bg.png", "logo.png", "trends-rade-1.png", "trends-rade-2.png", "trends-rade-3.png", "trends-rade-4.png"]) {
    const src = join(staticAssetsDir, f);
    if (existsSync(src)) {
      cpSync(src, join(publicDir, "assets", f));
      if (f === "bg.png" || f === "logo.png") cpSync(src, join(publicDir, f));
    }
  }
}
cpSync(join(staticDir, "index.html"), join(publicDir, "index.html"));
cpSync(join(staticDir, "login.html"), join(publicDir, "login.html"));
for (const f of [
  "robots.txt",
  "sitemap.xml",
  "llms.txt",
  "about.html",
  "contact.html",
  "privacy.html",
  "terms.html",
]) {
  const src = join(staticDir, f);
  if (existsSync(src)) cpSync(src, join(publicDir, f));
}

for (const page of ["tiktok", "trends", "reddit", "toolify", "webcafe", "sites", "twitter"]) {
  mkdirSync(join(publicDir, page), { recursive: true });
  cpSync(join(staticDir, `${page}.html`), join(publicDir, page, "index.html"));
  const p = join(publicDir, page, "index.html");
  writeFileSync(p, readFileSync(p, "utf8"), "utf8");
}

const dataPairs = [
  ["reports", "latest.json"],
  ["tiktok", "latest.json"],
  ["trends", "latest.json"],
  ["reddit", "latest.json"],
  ["toolify", "latest.json"],
  ["webcafe", "latest.json"],
  ["sites", "latest.json"],
];
for (const [dir, file] of dataPairs) {
  const src = join(root, "data", dir, file);
  const destDir = join(publicDir, "data", dir);
  mkdirSync(destDir, { recursive: true });
  if (existsSync(src)) cpSync(src, join(destDir, file));
}

console.log("synced public/ from web/static + data/");