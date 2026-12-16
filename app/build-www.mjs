// 웹 파일(../index.html, js, css, icons…)을 앱용 www 폴더로 복사
import { cpSync, rmSync, mkdirSync } from 'node:fs';
const root = new URL('../', import.meta.url);
const www = new URL('./www/', import.meta.url);
rmSync(www, { recursive: true, force: true });
mkdirSync(www);
for (const f of ['index.html', 'manifest.webmanifest', 'privacy.html']) cpSync(new URL(f, root), new URL(f, www));
for (const d of ['js', 'css', 'icons']) cpSync(new URL(d + '/', root), new URL(d + '/', www), { recursive: true });
console.log('www ready');
