// pipo TIMS の画面をビルドして APK の assets に書き出す
//   npm install → npm run build → Android Studio で APK をビルド
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(here, "../app/src/main/assets/web");
const run = (cmd) => execSync(cmd, { cwd: here, stdio: "inherit" });

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, "fonts/files"), { recursive: true });

run(`npx tailwindcss -c tailwind.config.cjs -i src/index.css -o "${path.join(out, "app.css")}" --minify`);
run(`npx esbuild entry.jsx --bundle --minify --jsx=automatic --loader:.js=jsx --target=es2018 --outfile="${path.join(out, "app.js")}" --define:process.env.NODE_ENV='"production"'`);

// DotGothic16 (SIL OFL 1.1) を同梱。woff2 のみ
const font = path.join(here, "node_modules/@fontsource/dotgothic16");
for (const f of fs.readdirSync(path.join(font, "files"))) {
  if (f.endsWith(".woff2")) fs.copyFileSync(path.join(font, "files", f), path.join(out, "fonts/files", f));
}
const css = fs.readFileSync(path.join(font, "400.css"), "utf8").replace(/, url\(\.\/files\/[^)]*\.woff\) format\('woff'\)/g, "");
fs.writeFileSync(path.join(out, "fonts/dotgothic16.css"), css);
fs.copyFileSync(path.join(font, "LICENSE"), path.join(out, "fonts/OFL.txt"));

fs.writeFileSync(path.join(out, "index.html"), `<!DOCTYPE html>
<html lang="ja"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<title>TIMS</title>
<link rel="stylesheet" href="fonts/dotgothic16.css">
<link rel="stylesheet" href="app.css?v=${Date.now()}">
<style>html,body{margin:0;background:#000;overflow:hidden}</style>
</head><body><div id="root"></div><script src="app.js?v=${Date.now()}"></script></body></html>
`);
console.log("built ->", out);
