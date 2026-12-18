#!/usr/bin/env node
/**
 * 扫描 images/ 下的菜谱卡片，生成：
 *  - .generated/assets/cards/{cat}/{id}.webp   1080w 卡片图（供刷菜 / 大图查看）
 *  - .generated/assets/thumbs/{cat}/{id}.webp  360x480 缩略图（供菜谱库 / 手气不错）
 *  - .generated/data/recipes.json              菜谱元数据 + LQIP 占位图
 *  - .generated/icons/*                        PWA 图标
 *
 * 增量执行：源图未变且产物存在时会跳过重编码。`node scripts/generate-assets.mjs --force` 强制重建。
 */
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import {
  CATEGORY_META,
  CATEGORY_ORDER,
  TAG_ORDER,
  buildMeta,
  resolveCategory,
} from './recipe-meta.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = path.join(ROOT, 'images');
const OUT_DIR = path.join(ROOT, '.generated');
const FORCE = process.argv.includes('--force');
const PIPELINE_VERSION = 3;
/** 不进入应用的菜谱分类（按产品要求移除「蘸料 / 酱料」） */
const SKIP_CATEGORIES = new Set(['condiment']);
const IMAGE_RE = /\.(jpe?g|png|webp)$/i;

const CARD_WIDTH = 1080;
const CARD_QUALITY = 78;
const THUMB_W = 360;
const THUMB_H = 480;
const THUMB_QUALITY = 76;

/* --------------------------------- 图标 --------------------------------- */

function iconSvg(maskable = false) {
  const s = maskable ? 0.78 : 1;
  const t = maskable
    ? `translate(${(512 * (1 - s)) / 2} ${(512 * (1 - s)) / 2}) scale(${s})`
    : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <defs>
    <linearGradient id="bg" x1="70" y1="16" x2="450" y2="500" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#FF8C48"/>
      <stop offset=".55" stop-color="#FA5A2A"/>
      <stop offset="1" stop-color="#DC3819"/>
    </linearGradient>
    <radialGradient id="glow" cx=".24" cy=".14" r=".82">
      <stop offset="0" stop-color="#FFE0B0" stop-opacity=".6"/>
      <stop offset="1" stop-color="#FFE0B0" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="bowl" x1="256" y1="270" x2="256" y2="420" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#FFFCF5"/>
      <stop offset="1" stop-color="#FFE3BC"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="${maskable ? 0 : 118}" fill="url(#bg)"/>
  <rect width="512" height="512" rx="${maskable ? 0 : 118}" fill="url(#glow)"/>
  <g transform="${t}">
    <path d="M204 196c-17-22 15-35-2-60" fill="none" stroke="#FFF6E6" stroke-width="17" stroke-linecap="round" opacity=".92"/>
    <path d="M258 188c-17-24 15-39-2-66" fill="none" stroke="#FFF6E6" stroke-width="17" stroke-linecap="round" opacity=".98"/>
    <path d="M312 196c-17-22 15-35-2-60" fill="none" stroke="#FFF6E6" stroke-width="17" stroke-linecap="round" opacity=".92"/>
    <rect x="188" y="394" width="136" height="34" rx="17" fill="#FFE3BC"/>
    <path d="M114 270h284c-7 84-61 140-142 140s-135-56-142-140z" fill="url(#bowl)"/>
    <rect x="88" y="228" width="336" height="54" rx="27" fill="#FFFCF5"/>
    <path d="M256 366c-11-13-40-28-40-53 0-16 13-28 28-28 9 0 16 5 20 12 4-7 11-12 20-12 15 0 28 12 28 28 0 25-29 40-40 53l-8 9-8-9z" fill="#FA5A2A"/>
  </g>
</svg>`;
}

async function generateIcons() {
  const dir = path.join(OUT_DIR, 'icons');
  await fs.mkdir(dir, { recursive: true });
  const normal = Buffer.from(iconSvg(false));
  const maskable = Buffer.from(iconSvg(true));
  const jobs = [
    [normal, 192, 'icon-192.png'],
    [normal, 512, 'icon-512.png'],
    [maskable, 512, 'icon-maskable-512.png'],
    [normal, 180, 'apple-touch-icon.png'],
    [normal, 32, 'favicon-32.png'],
    [normal, 64, 'favicon-64.png'],
  ];
  await Promise.all(
    jobs.map(([svg, size, name]) =>
      sharp(svg, { density: 384 }).resize(size, size).png({ compressionLevel: 9 }).toFile(path.join(dir, name)),
    ),
  );
  await fs.writeFile(path.join(dir, 'favicon.svg'), normal);
  await fs.writeFile(path.join(dir, 'icon.svg'), normal);
}

/* ------------------------------ 扫描与生成 ------------------------------ */

async function mapLimit(items, limit, fn) {
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
}

async function main() {
  const t0 = Date.now();
  if (!fsSync.existsSync(SRC_DIR)) throw new Error('找不到 images/ 目录');
  await fs.mkdir(OUT_DIR, { recursive: true });
  await fs.mkdir(path.join(OUT_DIR, 'cache'), { recursive: true });
  await fs.mkdir(path.join(OUT_DIR, 'data'), { recursive: true });
  await fs.mkdir(path.join(OUT_DIR, 'assets', 'cards'), { recursive: true });
  await fs.mkdir(path.join(OUT_DIR, 'assets', 'thumbs'), { recursive: true });

  // 1. 扫描原始图片
  const raw = [];
  const dirs = (await fs.readdir(SRC_DIR, { withFileTypes: true }))
    .filter((d) => d.isDirectory())
    .map((d) => d.name);
  for (const dirName of dirs) {
    const dirPath = path.join(SRC_DIR, dirName);
    for (const file of await fs.readdir(dirPath)) {
      if (!IMAGE_RE.test(file)) continue;
      const stat = await fs.stat(path.join(dirPath, file));
      const name = file.replace(IMAGE_RE, '');
      const cat = resolveCategory(dirName, name);
      if (SKIP_CATEGORIES.has(cat)) continue;
      if (!CATEGORY_META[cat]) {
        console.warn(`跳过未知分类 ${dirName}/${file}`);
        continue;
      }
      raw.push({ dirName, file, name, cat, mtimeMs: Math.round(stat.mtimeMs), size: stat.size });
    }
  }
  if (!raw.length) throw new Error('images/ 下没有找到菜谱图片');

  const catRank = (c) => CATEGORY_ORDER.indexOf(c);
  raw.sort((a, b) => catRank(a.cat) - catRank(b.cat) || a.name.localeCompare(b.name, 'zh-CN'));

  const lqipPath = path.join(OUT_DIR, 'cache', 'lqip.json');
  let lqipCache = {};
  try {
    lqipCache = JSON.parse(await fs.readFile(lqipPath, 'utf8'));
  } catch {
    lqipCache = {};
  }

  let encoded = 0;
  let skipped = 0;
  const cardsRoot = path.join(OUT_DIR, 'assets', 'cards');
  const thumbsRoot = path.join(OUT_DIR, 'assets', 'thumbs');
  for (const cat of CATEGORY_ORDER) {
    await fs.mkdir(path.join(cardsRoot, cat), { recursive: true });
    await fs.mkdir(path.join(thumbsRoot, cat), { recursive: true });
  }

  const records = [];
  await mapLimit(raw, 4, async (item, index) => {
    const id = index + 1;
    const num = String(id).padStart(3, '0');
    const srcPath = path.join(SRC_DIR, item.dirName, item.file);
    const relCard = `assets/cards/${item.cat}/${num}.webp`;
    const relThumb = `assets/thumbs/${item.cat}/${num}.webp`;
    const outCard = path.join(OUT_DIR, relCard);
    const outThumb = path.join(OUT_DIR, relThumb);
    const sig = `${PIPELINE_VERSION}:${item.mtimeMs}:${item.size}`;
    const cached = lqipCache[item.file];
    const hasOutputs = fsSync.existsSync(outCard) && fsSync.existsSync(outThumb);
    let lqip;

    // 缓存必须同时匹配源图签名和目标输出路径：删减菜谱导致 ID 重排时也不会误用旧图
    if (!FORCE && cached && cached.sig === sig && cached.out === relCard && hasOutputs) {
      lqip = cached.lqip;
      skipped++;
    } else {
      const [cardBuf, thumbBuf, lqipBuf] = await Promise.all([
        sharp(srcPath).rotate().resize({ width: CARD_WIDTH, withoutEnlargement: true }).webp({ quality: CARD_QUALITY, effort: 4, smartSubsample: true }).toBuffer(),
        sharp(srcPath).rotate().resize({ width: THUMB_W, height: THUMB_H, fit: 'cover', position: 'top' }).webp({ quality: THUMB_QUALITY, effort: 4 }).toBuffer(),
        sharp(srcPath).rotate().resize({ width: 24 }).webp({ quality: 42, effort: 2 }).toBuffer(),
      ]);
      await Promise.all([fs.writeFile(outCard, cardBuf), fs.writeFile(outThumb, thumbBuf)]);
      lqip = `data:image/webp;base64,${lqipBuf.toString('base64')}`;
      lqipCache[item.file] = { sig, out: relCard, lqip };
      encoded++;
    }

    records[index] = { item, id, relCard, relThumb, lqip };
  });

  // 清理不再产出的旧文件/旧分类目录
  const prune = async (dir, expected) => {
    for (const ent of await fs.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        await prune(full, expected);
        if (!(await fs.readdir(full)).length) await fs.rmdir(full);
      } else if (!expected.has(full)) {
        await fs.unlink(full);
      }
    }
  };
  await Promise.all([
    prune(cardsRoot, new Set(records.map((r) => path.join(OUT_DIR, r.relCard)))),
    prune(thumbsRoot, new Set(records.map((r) => path.join(OUT_DIR, r.relThumb)))),
  ]);

  // 清理 cache 中不再存在的源文件条目
  const names = new Set(raw.map((r) => r.file));
  for (const key of Object.keys(lqipCache)) if (!names.has(key)) delete lqipCache[key];
  await fs.writeFile(lqipPath, JSON.stringify(lqipCache));

  // 2. 组装元数据
  let cardsBytes = 0;
  let thumbsBytes = 0;
  const recipes = [];
  for (const rec of records) {
    const { item, id, relCard, relThumb, lqip } = rec;
    const meta = buildMeta({ dirName: item.dirName, name: item.name });
    cardsBytes += (await fs.stat(path.join(OUT_DIR, relCard))).size;
    thumbsBytes += (await fs.stat(path.join(OUT_DIR, relThumb))).size;
    recipes.push({
      id,
      name: item.name,
      cat: meta.cat,
      img: relCard,
      thumb: relThumb,
      lqip,
      time: meta.time,
      diff: meta.diff,
      spicy: meta.spicy,
      tags: meta.tags,
      slots: meta.slots,
    });
  }

  const counts = {};
  for (const r of recipes) counts[r.cat] = (counts[r.cat] || 0) + 1;
  const categories = CATEGORY_ORDER.map((key) => ({
    key,
    ...CATEGORY_META[key],
    count: counts[key] || 0,
  }));

  const data = {
    version: PIPELINE_VERSION,
    name: '刷菜',
    generatedAt: new Date().toISOString(),
    aspect: 1536 / 2752,
    tags: TAG_ORDER,
    categories,
    stats: { total: recipes.length, cardsBytes, thumbsBytes },
    recipes,
  };
  await fs.writeFile(path.join(OUT_DIR, 'data', 'recipes.json'), JSON.stringify(data));

  // 3. 图标
  await generateIcons();

  const mb = (n) => (n / 1024 / 1024).toFixed(1);
  console.log(
    `[assets] ${recipes.length} 道菜谱 · 新编码 ${encoded} · 跳过 ${skipped} · 卡片 ${mb(cardsBytes)}MB + 缩略图 ${mb(thumbsBytes)}MB · 用时 ${((Date.now() - t0) / 1000).toFixed(1)}s`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
