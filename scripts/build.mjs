#!/usr/bin/env node
/**
 * 组装纯静态构建产物到 dist/：
 *   app/（界面与逻辑） + .generated/（图片、元数据、图标） -> dist/
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APP = path.join(ROOT, 'app');
const GEN = path.join(ROOT, '.generated');
const DIST = path.join(ROOT, 'dist');

function fail(msg) {
  console.error(`[build] ${msg}`);
  process.exit(1);
}

if (!fs.existsSync(path.join(GEN, 'data', 'recipes.json')) || !fs.existsSync(path.join(GEN, 'assets', 'cards'))) {
  fail('缺少 .generated 产物，请先运行：npm run assets');
}

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });

// 1. 应用源码
fs.cpSync(APP, DIST, { recursive: true });

// 2. 生成的媒体与数据
for (const dir of ['assets', 'data', 'icons']) {
  fs.cpSync(path.join(GEN, dir), path.join(DIST, dir), { recursive: true });
}

// 3. 注入内容哈希版本号：界面变动只刷新外壳缓存；菜谱媒体变动才让媒体缓存失效
const data = JSON.parse(fs.readFileSync(path.join(DIST, 'data', 'recipes.json'), 'utf8'));
const manifest = JSON.parse(fs.readFileSync(path.join(DIST, 'manifest.webmanifest'), 'utf8'));
const shellFiles = [
  'index.html',
  'styles.css',
  'js/app.js',
  'js/recommend.js',
  'sw.js',
  'manifest.webmanifest',
  'data/recipes.json',
  ...(manifest.icons || []).map((i) => i.src.replace(/^\.\//, '')),
];
const shellHash = crypto.createHash('sha1');
for (const f of shellFiles) {
  const p = path.join(DIST, f);
  if (fs.existsSync(p)) shellHash.update(f).update(fs.readFileSync(p));
}
const shellVersion = 'b' + shellHash.digest('hex').slice(0, 10);
const mediaFingerprint = JSON.stringify({
  version: data.version,
  stats: data.stats,
  recipes: data.recipes.map((r) => [r.id, r.img, r.thumb, r.name, r.lqip]),
});
const mediaVersion = 'm' + crypto.createHash('sha1').update(mediaFingerprint).digest('hex').slice(0, 10);
let swSrc = fs.readFileSync(path.join(DIST, 'sw.js'), 'utf8');
if (!swSrc.includes("'__SHELL_VERSION__'") || !swSrc.includes("'__MEDIA_VERSION__'")) {
  fail('sw.js 中缺少版本占位符');
}
swSrc = swSrc.replace("'__SHELL_VERSION__'", JSON.stringify(shellVersion)).replace("'__MEDIA_VERSION__'", JSON.stringify(mediaVersion));
fs.writeFileSync(path.join(DIST, 'sw.js'), swSrc);

// 4. 检查 Service Worker 预缓存清单里的文件是否齐全
const listMatch = swSrc.match(/const SHELL_ASSETS = \[([\s\S]*?)\];/);
if (!listMatch) fail('无法从 sw.js 解析 SHELL_ASSETS');
const assets = [...listMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
const missing = assets.filter((a) => {
  if (a === './') return false;
  return !fs.existsSync(path.join(DIST, a.replace(/^\.\//, '')));
});
if (missing.length) fail(`以下预缓存文件在 dist 中不存在：\n  ${missing.join('\n  ')}`);

for (const icon of manifest.icons || []) {
  if (!fs.existsSync(path.join(DIST, icon.src.replace(/^\.\//, '')))) fail(`manifest 图标不存在：${icon.src}`);
}

function dirSize(dir) {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) total += dirSize(p);
    else total += fs.statSync(p).size;
  }
  return total;
}

const size = dirSize(DIST);
console.log(
  `[build] dist/ 已生成 · ${data.recipes.length} 道菜谱 · 预缓存外壳 ${assets.length} 项 · shell ${shellVersion} / media ${mediaVersion} · 总体积 ${(size / 1024 / 1024).toFixed(1)} MB`,
);
