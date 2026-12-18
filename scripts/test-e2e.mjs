#!/usr/bin/env node
/**
 * 端到端测试：用本机 Edge / Chrome 驱动真实页面，覆盖桌面、移动端与离线 PWA。
 * 运行前请先 npm run build（npm test 会自动构建）。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import * as Rec from '../app/js/recommend.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const DATA = JSON.parse(fs.readFileSync(path.join(ROOT, '.generated', 'data', 'recipes.json'), 'utf8'));
const TOTAL = DATA.recipes.length;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function findBrowser() {
  const candidates = [
    process.env.BROWSER_PATH,
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/microsoft-edge',
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('未找到 Edge / Chrome，请通过环境变量 BROWSER_PATH 指定浏览器可执行文件路径');
}

async function startServer(port) {
  const child = spawn(process.execPath, [path.join(ROOT, 'scripts', 'serve.mjs'), 'dist', '--port', String(port)], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (d) => (stderr += d.toString()));
  const base = `http://localhost:${port}`;
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(base + '/index.html');
      if (res.ok) return { child, base };
    } catch {}
    await wait(150);
  }
  child.kill();
  throw new Error(`静态服务器启动失败：${stderr}`);
}

function watchErrors(page, bucket) {
  page.on('pageerror', (e) => bucket.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') bucket.push(`console: ${m.text()}`);
  });
}

const booted = (page) => page.waitForSelector('#boot.is-done', { timeout: 12000 });
const cardName = async (page) => ((await page.locator('#cardCurrent').getAttribute('aria-label')) || '').replace(' 菜谱卡片', '');
const cardId = async (page) => Number(await page.locator('#cardCurrent').getAttribute('data-id'));
const readStore = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('shuacai:v1') || '{}'));
const poolCount = (preset, filters = {}) =>
  Rec.filterPool(DATA.recipes, { preset, filters, slot: Rec.getSlot(new Date()) }).length;

async function feedInfo(page) {
  const text = (await page.locator('#feedStatus').textContent()) || '';
  const m = text.match(/第\s*(\d+)\s*道，共\s*(\d+)\s*道：(.+)$/);
  if (!m) return { pos: 0, total: 0, name: '', text };
  return { pos: Number(m[1]), total: Number(m[2]), name: m[3], text };
}

async function waitPos(page, pos, total = null) {
  await page.waitForFunction(
    ([p, t]) => {
      const text = document.querySelector('#feedStatus')?.textContent || '';
      const m = text.match(/第\s*(\d+)\s*道，共\s*(\d+)\s*道/);
      return Boolean(m) && Number(m[1]) === p && (t === null || Number(m[2]) === t);
    },
    [pos, total],
    { timeout: 4000 },
  );
}

async function waitTotal(page, total) {
  await page.waitForFunction(
    (t) => {
      const text = document.querySelector('#feedStatus')?.textContent || '';
      const m = text.match(/第\s*(\d+)\s*道，共\s*(\d+)\s*道/);
      return Boolean(m) && Number(m[1]) === 1 && Number(m[2]) === t;
    },
    total,
    { timeout: 4000 },
  );
}

async function dragMouse(page, x1, y1, x2, y2, steps = 12) {
  await page.mouse.move(x1, y1);
  await page.mouse.down();
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(x1 + ((x2 - x1) * i) / steps, y1 + ((y2 - y1) * i) / steps);
    await page.waitForTimeout(12);
  }
  await page.mouse.up();
  await page.waitForTimeout(560);
}

async function touchSwipe(cdp, page, x1, y1, x2, y2, steps = 10) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x1, y: y1, id: 1 }] });
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: x1 + ((x2 - x1) * i) / steps, y: y1 + ((y2 - y1) * i) / steps, id: 1 }],
    });
    await page.waitForTimeout(16);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(620);
}

const fullViewOpen = (page) => page.waitForSelector('#fullView:not([hidden])', { timeout: 2500 });
const fullViewClosed = (page) => page.waitForFunction(() => document.querySelector('#fullView').hidden === true, null, { timeout: 2500 });
const fullImgReady = (page) =>
  page.waitForFunction(() => document.querySelector('#fullViewImg')?.naturalWidth === 1080, null, { timeout: 5000 });

/* =========================================================
   测试套件
   ========================================================= */

async function suiteDesktopLayoutGestures(browser, base) {
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  watchErrors(page, errors);
  try {
    await page.goto(base, { waitUntil: 'domcontentloaded' });
    await booted(page);
    await wait(550);

    // 1) 结构与样式：只有「菜谱卡片 + 底部栏」两部分，无顶栏、无圆角、场景预设悬浮在图片上
    assert.equal(await page.locator('.topbar, .brand, .brand-svg, .mainnav, .nav-btn, #brandBtn, .rail, .dock, #rail, #dock').count(), 0, '顶栏 / 侧栏 / 旧底部按钮都不应存在');
    assert.equal(await page.locator('#view-library, #libraryGrid').count(), 0);
    const layout = await page.evaluate(() => {
      const rect = (s) => {
        const el = document.querySelector(s);
        if (!el) return null;
        const b = el.getBoundingClientRect();
        return { x: b.x, y: b.y, w: b.width, h: b.height, right: b.right, bottom: b.bottom };
      };
      const stage = document.querySelector('#stage');
      const cardImg = document.querySelector('#cardCurrent img');
      const preset = document.querySelector('#presetStrip');
      return {
        feed: rect('.feed-layout'),
        stage: rect('#stage'),
        wrap: rect('#stageWrap'),
        bar: rect('.bottombar'),
        strip: rect('#presetStrip'),
        inner: rect('.bottombar-inner'),
        stageRadius: getComputedStyle(stage).borderRadius,
        cardRadius: getComputedStyle(document.querySelector('#cardCurrent')).borderRadius,
        imgFit: cardImg ? getComputedStyle(cardImg).objectFit : null,
        presetPosition: getComputedStyle(preset).position,
        sw: document.documentElement.scrollWidth,
        iw: innerWidth,
        ih: innerHeight,
      };
    });
    assert.equal(layout.feed.y, 0, '刷菜页没有任何顶部栏，卡片区从视口顶部开始');
    assert.ok(Math.abs(layout.feed.bottom - layout.bar.y) < 1.5, '页面只分上下两部分：卡片区紧贴底部栏');
    assert.equal(Math.round(layout.bar.bottom), 900, '底部栏贴底');
    assert.equal(layout.bar.x, 0);
    assert.equal(Math.round(layout.bar.w), 1440, '底部栏通栏');
    assert.ok(Math.abs(layout.stage.y) < 0.6 && Math.abs(layout.stage.h - layout.feed.h) < 0.6, `卡片铺满卡片区高度：stage ${layout.stage.y}/${layout.stage.h} feed ${layout.feed.h}`);
    assert.ok(layout.stage.h / layout.ih >= 0.9, `卡片高度应占视口 9 成以上，实际 ${layout.stage.h}`);
    assert.equal(layout.stageRadius, '0px', '卡片去掉圆角');
    assert.equal(layout.cardRadius, '0px', '卡片层无圆角');
    assert.equal(layout.imgFit, 'cover', '卡片默认铺满（cover），轻点后再看完整图片');
    assert.equal(layout.presetPosition, 'absolute', '场景预设绝对定位悬浮');
    assert.ok(layout.strip.y >= 0 && layout.strip.y < 30, `场景预设应悬浮在图片顶部，y=${layout.strip.y}`);
    assert.ok(layout.strip.bottom < layout.stage.h * 0.2, '预设条位于图片上方区域');
    assert.equal(layout.strip.x, 0);
    assert.equal(layout.sw, layout.iw, '桌面端不应出现横向滚动');

    // 场景预设精简：只有 5 个，去掉随便刷刷与早餐；默认无激活（即随便刷刷）
    const chips = await page.locator('.preset-chip').evaluateAll((els) =>
      els.map((e) => ({ key: e.dataset.preset, label: e.textContent.trim(), selected: e.getAttribute('aria-selected') })),
    );
    assert.deepEqual(chips.map((c) => c.label), ['到点吃饭', '15 分钟开饭', '清爽不腻', '来点硬的', '深夜解馋']);
    assert.ok(chips.every((c) => c.selected === 'false'), '默认场景为随便刷刷，没有预设按钮处于选中状态');
    assert.ok(!chips.some((c) => /随便刷刷|早餐/.test(c.label)));

    // 底部栏：想吃 / 手气不错 / 调口味 / 就吃它；去掉底部的 不喜欢 和 喜欢 动作按钮
    const barButtons = await page.locator('.bottombar .bar-btn').evaluateAll((els) =>
      els.map((e) => ({ id: e.id, label: e.textContent.replace(/\d+/g, '').trim() })),
    );
    assert.deepEqual(barButtons, [
      { id: 'goMineBtn', label: '我的餐桌' },
      { id: 'luckyBtn', label: '手气不错' },
      { id: 'filterBtn', label: '调口味' },
      { id: 'barDecide', label: '就吃它' },
    ]);
    assert.equal(await page.locator('#goMineBtn .bar-badge, #navFavBadge').count(), 0, '我的餐桌按钮不带数量角标');
    // 手气不错按钮使用骰子图标（与上一版一致）
    assert.equal(await page.locator('#luckyBtn use').getAttribute('href'), '#i-dice');
    assert.equal(await page.locator('#goMineBtn use').getAttribute('href'), '#i-bowl');
    assert.equal(await page.locator('#dockSkip, #dockWant, #railSkip, #railWant, #railView, #dockView, #railPrev, #railNext, #railCounter, #dockCounter').count(), 0);
    const barText = await page.locator('.bottombar').innerText();
    assert.ok(!/不喜欢|不想吃/.test(barText), '底部栏不再出现 不喜欢/不想吃 按钮');

    const initial = await feedInfo(page);
    assert.equal(initial.total, 314);
    assert.equal(initial.pos, 1);
    assert.ok(initial.name.length > 0);

    // 2) 刷菜手势：键盘 / 滚轮 / 拖拽 / 左右滑
    await page.keyboard.press('ArrowDown');
    await waitPos(page, 2);
    assert.notEqual(await cardName(page), initial.name);
    assert.equal(await page.locator('#gestureHint').evaluate((e) => e.classList.contains('is-hidden')), true, '首次翻页后引导提示应隐藏');
    await page.keyboard.press('ArrowUp');
    await waitPos(page, 1);
    assert.equal(await cardName(page), initial.name);
    await page.keyboard.press('ArrowUp');
    await wait(200);
    assert.match(await page.locator('#toastMsg').textContent(), /第一道/);
    await wait(300);

    const st = await page.locator('#stage').boundingBox();
    const cx = st.x + st.width / 2;
    const cy = st.y + st.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.wheel(0, 120);
    await waitPos(page, 2);
    await wait(620);
    await page.mouse.wheel(0, -120);
    await waitPos(page, 1);
    await wait(620);

    await dragMouse(page, cx, cy + 160, cx, cy - 200);
    await waitPos(page, 2);
    await dragMouse(page, cx, cy - 140, cx, cy + 200);
    await waitPos(page, 1);

    // 左滑：不想吃 + 撤销
    await dragMouse(page, cx + 130, cy, cx - 160, cy);
    await waitPos(page, 2);
    assert.match(await page.locator('#toastMsg').textContent(), /不想吃/);
    assert.equal((await readStore(page)).dislikes.length, 1);
    await page.click('#toastAction');
    await wait(220);
    assert.equal((await readStore(page)).dislikes.length, 0, '撤销后不想吃记录应清除');

    // 右滑：喜欢 + 撤销
    const likedId = await cardId(page);
    await dragMouse(page, cx - 130, cy, cx + 160, cy);
    await waitPos(page, 3);
    assert.match(await page.locator('#toastMsg').textContent(), /已喜欢/);
    assert.deepEqual((await readStore(page)).favorites, [likedId]);
    await page.click('#toastAction');
    await wait(220);
    assert.equal((await readStore(page)).favorites.length, 0, '撤销后喜欢记录应清除');

    // 3) 双击卡片 = 喜欢（不打开完整图片、不翻页）
    const beforeDbl = await cardName(page);
    const dblId = await cardId(page);
    await page.mouse.dblclick(cx, cy);
    await wait(520);
    assert.equal(await cardName(page), beforeDbl);
    assert.equal(await page.locator('#fullView').isVisible(), false, '双击不应打开完整图片');
    assert.deepEqual((await readStore(page)).favorites, [dblId]);
    assert.equal(await page.locator('#goMineBtn .bar-badge').count(), 0, '喜欢后也不出现数量角标');
    assert.match(await page.locator('#toastMsg').textContent(), /已喜欢/);
    await page.click('#toastAction'); // 清掉这次喜欢
    await wait(250);
    assert.equal((await readStore(page)).favorites.length, 0);

    // 4) 单击卡片 = 直接展示完整图片；单击还原；双击喜欢
    await wait(350);
    await page.mouse.click(cx, cy);
    await fullViewOpen(page);
    await fullImgReady(page);
    const fv = await page.evaluate(() => {
      const box = (s) => {
        const b = document.querySelector(s).getBoundingClientRect();
        return { x: b.x, y: b.y, w: b.width, h: b.height };
      };
      const img = document.querySelector('#fullViewImg');
      return {
        overlay: box('#fullView'),
        imgFit: getComputedStyle(img).objectFit,
        imgLoaded: img.classList.contains('is-loaded'),
        imgVisible: getComputedStyle(img).opacity,
        hint: document.querySelector('#fullViewHint').textContent,
      };
    });
    assert.deepEqual(fv.overlay, { x: 0, y: 0, w: 1440, h: 900 }, '完整图片全屏展示');
    assert.equal(fv.imgFit, 'contain', '完整图片使用 contain 不裁切');
    assert.equal(fv.imgLoaded, true);
    assert.equal(fv.imgVisible, '1');
    assert.match(fv.hint, /单击还原/);
    assert.match(fv.hint, /双击喜欢/);

    // 单击还原
    await page.mouse.click(cx, cy);
    await fullViewClosed(page);
    assert.equal(await cardName(page), beforeDbl, '还原后仍是同一张卡片');

    // 再打开完整图片，双击喜欢（保持完整图片展示）
    await wait(350);
    await page.mouse.click(cx, cy);
    await fullViewOpen(page);
    await fullImgReady(page);
    await page.mouse.dblclick(cx, cy);
    await wait(480);
    assert.equal(await page.locator('#fullView').isVisible(), true, '双击喜欢后仍停留在完整图片');
    assert.deepEqual((await readStore(page)).favorites, [dblId]);
    assert.match(await page.locator('#toastMsg').textContent(), /已喜欢/);
    // 单击还原
    await page.mouse.click(cx, cy);
    await fullViewClosed(page);

    // Esc 也能还原
    await wait(400);
    await page.keyboard.press('f');
    await fullViewOpen(page);
    await page.keyboard.press('Escape');
    await fullViewClosed(page);

    assert.deepEqual(errors, [], `页面报错：\n${errors.join('\n')}`);
  } finally {
    await ctx.close();
  }
}

async function suiteDesktopPresetsDialogs(browser, base) {
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  watchErrors(page, errors);
  try {
    await page.goto(base, { waitUntil: 'domcontentloaded' });
    await booted(page);
    await wait(450);

    // 场景预设：单击选中；再次点击同一个按钮取消，回到随便刷刷
    const lightCount = poolCount('light');
    await page.click('[data-preset="light"]');
    await waitTotal(page, lightCount);
    assert.equal(await page.locator('[data-preset="light"]').getAttribute('aria-selected'), 'true');
    assert.equal(await page.locator('.preset-chip.is-active').count(), 1);

    // 连点两次（第二次点当前激活场景）→ 取消
    await page.click('[data-preset="light"]');
    await waitTotal(page, TOTAL);
    assert.equal(await page.locator('.preset-chip.is-active').count(), 0, '取消后没有激活的预设按钮');
    assert.match(await page.locator('#toastMsg').textContent(), /随便刷刷/);

    // 直接切换到另一个场景；再点一次取消
    const quickCount = poolCount('quick');
    const mealCount = poolCount('meal');
    await page.click('[data-preset="quick"]');
    await waitTotal(page, quickCount);
    await page.click('[data-preset="meal"]');
    await waitTotal(page, mealCount);
    assert.equal(await page.locator('[data-preset="meal"]').getAttribute('aria-selected'), 'true');
    assert.equal(await page.locator('[data-preset="quick"]').getAttribute('aria-selected'), 'false');
    await page.click('[data-preset="meal"]');
    await waitTotal(page, TOTAL);
    assert.equal(await page.locator('.preset-chip.is-active').count(), 0);

    // 调口味面板：场景显示随便刷刷；类别仍为 9 个且无蘸料/酱料
    await page.click('#filterBtn');
    await page.waitForSelector('#filterDialog[open]');
    assert.equal((await page.locator('#filterScene').textContent()).trim(), '随便刷刷');
    const filterCats = await page.locator('#filterCats .filter-chip').allTextContents();
    assert.equal(filterCats.length, 9);
    assert.ok(!filterCats.some((t) => /酱料|蘸料/.test(t)));
    assert.equal((await page.locator('#filterApply').textContent()).trim(), '看看这 314 道');

    // 调口味筛选（饮品 + ≤15 分钟 + 不辣）→ 应用
    const filters = { cats: ['drink'], maxTime: 15, spicy: 'none' };
    const expected = poolCount('all', filters);
    await page.click('[data-filter-cat="drink"]');
    await page.click('[data-filter-time="15"]');
    await page.click('[data-filter-spicy="none"]');
    assert.equal((await page.locator('#filterApply').textContent()).trim(), `看看这 ${expected} 道`);
    await page.click('#filterApply');
    await page.waitForFunction(() => !document.querySelector('#filterDialog').open);
    await waitTotal(page, expected);
    assert.equal(await page.locator('#filterBadge').textContent(), '3');

    // 场景与筛选取交集为空：来点硬的 ∩ 饮品 = 0
    await page.click('[data-preset="hearty"]');
    await page.waitForSelector('#feedEmpty:not([hidden])');
    assert.match(await page.locator('#feedStatus').textContent(), /没有匹配的菜谱/);
    await page.click('#feedEmptyReset');
    await waitTotal(page, TOTAL);
    assert.equal(await page.locator('#filterBadge').isHidden(), true);
    assert.equal(await page.locator('#feedEmpty').isVisible(), false);

    // 手气不错 → 揭晓 → 就吃它 → 看完整做法
    await page.click('#luckyBtn');
    await page.waitForSelector('#luckyDialog[open]');
    assert.equal((await page.locator('#luckyTitle').textContent()).trim(), '手气不错');
    assert.equal((await page.locator('#luckyAgain').textContent()).trim(), '再摇一次');
    await page.waitForSelector('#luckyActions:not([hidden])', { timeout: 6000 });
    const luckyName = (await page.locator('#rouletteName').textContent()).trim();
    assert.ok(luckyName.length > 0);
    const decideBefore = (await readStore(page)).decisions.length;
    await page.click('#luckyDecide');
    await page.waitForSelector('#decideDialog[open]');
    assert.equal(await page.locator('#decideName').textContent(), luckyName);
    assert.match(await page.locator('#decideMeta').textContent(), /不辣|微辣|中辣|重辣/, '拍板弹窗仍展示辣度估算');
    await wait(220);
    assert.equal((await readStore(page)).decisions.length, decideBefore + 1);
    await page.click('#decideCook');
    await page.waitForFunction(() => !document.querySelector('#decideDialog').open);
    await fullViewOpen(page);
    await fullImgReady(page);
    assert.equal(await page.locator('#fullViewImg').evaluate((i) => getComputedStyle(i).objectFit), 'contain');
    await page.mouse.click(720, 450);
    await fullViewClosed(page);

    // 手气不错 · 再洗一次 · 关闭
    await page.click('#luckyBtn');
    await page.waitForSelector('#luckyActions:not([hidden])', { timeout: 6000 });
    await page.click('#luckyAgain');
    await page.waitForSelector('#luckyActions:not([hidden])', { timeout: 6000 });
    await page.click('#luckyBack');
    await page.waitForFunction(() => !document.querySelector('#luckyDialog').open);

    // 就吃它弹窗：收藏切换 + 再想想
    const currentName = await cardName(page);
    await page.click('#barDecide');
    await page.waitForSelector('#decideDialog[open]');
    assert.equal(await page.locator('#decideName').textContent(), currentName);
    assert.equal((await page.locator('#decideCook').textContent()).trim(), '看完整做法');
    await page.click('#decideLater');
    await page.waitForFunction(() => !document.querySelector('#decideDialog').open);

    // 激活场景时调口味面板显示对应场景名
    await page.click('[data-preset="quick"]');
    await waitTotal(page, quickCount);
    await page.click('#filterBtn');
    await page.waitForSelector('#filterDialog[open]');
    assert.equal((await page.locator('#filterScene').textContent()).trim(), '15 分钟开饭');
    await page.click('#filterDialog [data-close-dialog]');
    await page.waitForFunction(() => !document.querySelector('#filterDialog').open);

    assert.deepEqual(errors, [], `页面报错：\n${errors.join('\n')}`);
  } finally {
    await ctx.close();
  }
}

async function suiteDesktopMine(browser, base) {
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  watchErrors(page, errors);
  try {
    await page.goto(base, { waitUntil: 'domcontentloaded' });
    await booted(page);
    await wait(450);

    const st = await page.locator('#stage').boundingBox();
    const cx = st.x + st.width / 2;
    const cy = st.y + st.height / 2;

    // 双击卡片喜欢一道菜
    const favedName = await cardName(page);
    await page.mouse.dblclick(cx, cy);
    await wait(450);
    assert.equal((await readStore(page)).favorites.length, 1);

    // 持久化：切换预设后刷新，预设与想吃清单仍保留
    await page.click('[data-preset="quick"]');
    const quickCount = poolCount('quick');
    await waitTotal(page, quickCount);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await booted(page);
    await wait(400);
    await waitTotal(page, quickCount);
    assert.equal(await page.locator('[data-preset="quick"]').getAttribute('aria-selected'), 'true');
    assert.equal((await readStore(page)).favorites.length, 1);
    assert.equal(await page.locator('#goMineBtn .bar-badge').count(), 0, '我的餐桌按钮不应有数量角标');

    // 进入我的餐桌：左上角有返回按钮，无离线菜谱包
    await page.click('#goMineBtn');
    await page.waitForSelector('#view-mine.is-active');
    await wait(500);
    assert.equal(await page.locator('#view-feed').isVisible(), false);
    const back = await page.locator('#mineBackBtn').boundingBox();
    const nav = await page.locator('.mine-nav').boundingBox();
    assert.ok(back && nav, '应存在返回按钮');
    assert.ok(back.x < 200 && back.y - nav.y < 20, `返回按钮应位于左上角：${JSON.stringify(back)}`);
    assert.equal(await page.locator('#mineBackBtn').isVisible(), true);
    const mineText = await page.locator('#view-mine').innerText();
    assert.ok(!mineText.includes('离线菜谱包'), '想吃页不应再有离线菜谱包');
    assert.equal(await page.locator('#offlineTitle, #offlinePill, #offlineBtn, .offline-panel').count(), 0);
    // 页面里只有口味画像一个面板，单列排布
    assert.equal(await page.locator('#view-mine .panel').count(), 1);
    assert.equal(await page.locator('.mine-top').evaluate((e) => getComputedStyle(e).display), 'block');
    assert.equal((await page.locator('.mine-nav-title').textContent()).trim(), '我的餐桌', '页面标题应为「我的餐桌」');
    assert.equal(await page.locator('#view-mine').getAttribute('aria-label'), '我的餐桌');
    assert.ok(mineText.includes('想吃的、拍板的，都在这'));
    assert.ok(!(await page.locator('#goMineBtn, .mine-nav-title').allTextContents()).some((t) => t.includes('想吃')));

    // 想吃清单
    assert.equal((await page.locator('#tabCountFav').textContent()).trim(), '1');
    assert.equal(await page.locator('#mineBody .tile-card').count(), 1);
    assert.match(await page.locator('#tasteBody').textContent(), /最近偏爱/);
    await page.waitForFunction(() => document.querySelector('#mineBody .tile-thumb img')?.naturalWidth === 360, null, { timeout: 5000 });

    // 列表卡片大图入口：打开完整图片，单击还原
    await page.locator('#mineBody .tile-open').first().click();
    await fullViewOpen(page);
    await fullImgReady(page);
    await page.mouse.click(720, 450);
    await fullViewClosed(page);
    assert.equal(await page.locator('#view-mine').evaluate((e) => e.classList.contains('is-active')), true, '还原后回到想吃页');

    // 移除想吃 → 空状态
    await page.locator('#mineBody .tile-fav').first().click();
    await page.waitForSelector('#mineBody .empty-block');
    await wait(220);
    assert.equal((await page.locator('#tabCountFav').textContent()).trim(), '0');
    assert.equal((await readStore(page)).favorites.length, 0);
    assert.equal(await page.locator('#goMineBtn .bar-badge').count(), 0);

    // 返回按钮回到刷菜页
    await page.click('#mineBackBtn');
    await page.waitForSelector('#view-feed.is-active');
    assert.equal(await page.locator('.bottombar').isVisible(), true);

    // 拍板一道 → 最近决定列表显示且不显示辣度
    const decidedName = await cardName(page);
    await page.click('#barDecide');
    await page.waitForSelector('#decideDialog[open]');
    assert.match(await page.locator('#decideMeta').textContent(), /不辣|微辣|中辣|重辣/);
    await page.click('#decideLater');
    await page.waitForFunction(() => !document.querySelector('#decideDialog').open);
    await page.click('#goMineBtn');
    await page.waitForSelector('#view-mine.is-active');
    await page.click('[data-mine-tab="decisions"]');
    await page.waitForSelector('#mineBody .decision-item');
    assert.equal((await page.locator('#mineBody .decision-name').first().textContent()).trim(), decidedName);
    const metaText = (await page.locator('#mineBody .decision-item .meta-line').first().innerText()).trim();
    assert.ok(!/不辣|微辣|中辣|重辣/.test(metaText), `最近决定列表不应显示辣度，实际：${metaText}`);
    assert.match(metaText, /约\s*\d/, '最近决定仍显示用时');
    assert.match(metaText, /难度/, '最近决定仍显示难度');

    // 最近决定里的「看做法」→ 完整图片
    await page.locator('#mineBody .decision-open').first().click();
    await fullViewOpen(page);
    await fullImgReady(page);
    await page.mouse.click(720, 450);
    await fullViewClosed(page);

    // 重置口味数据
    await page.click('#resetDataBtn');
    await page.waitForSelector('#confirmDialog[open]');
    await page.click('#confirmOk');
    await page.waitForFunction(() => !document.querySelector('#confirmDialog').open);
    await wait(260);
    assert.equal((await page.locator('#tabCountFav').textContent()).trim(), '0');
    assert.equal((await page.locator('#tabCountDec').textContent()).trim(), '0');
    assert.equal((await page.locator('#tabCountDis').textContent()).trim(), '0');

    // 返回刷菜
    await page.click('#mineBackBtn');
    await page.waitForSelector('#view-feed.is-active');

    assert.deepEqual(errors, [], `页面报错：\n${errors.join('\n')}`);
  } finally {
    await ctx.close();
  }
}

async function suiteMobile(browser, base) {
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  watchErrors(page, errors);
  const cdp = await ctx.newCDPSession(page);
  try {
    await page.goto(base, { waitUntil: 'domcontentloaded' });
    await booted(page);
    await wait(500);

    // 布局：整屏直角卡片 + 底部栏；场景预设悬浮在图片上
    assert.equal(await page.locator('.topbar, .brand, .rail, .dock, #brandBtn, #view-library').count(), 0);
    const geo = await page.evaluate(() => {
      const r = (s) => {
        const el = document.querySelector(s);
        const b = el.getBoundingClientRect();
        return { x: b.x, y: b.y, w: b.width, h: b.height, bottom: b.bottom, right: b.right };
      };
      const cardImg = document.querySelector('#cardCurrent img');
      return {
        feed: r('.feed-layout'),
        stage: r('#stage'),
        bar: r('.bottombar'),
        inner: r('.bottombar-inner'),
        strip: r('#presetStrip'),
        chips: [...document.querySelectorAll('.preset-chip')].map((e) => r(`[data-preset="${e.dataset.preset}"]`)),
        stageRadius: getComputedStyle(document.querySelector('#stage')).borderRadius,
        imgFit: cardImg ? getComputedStyle(cardImg).objectFit : null,
        sw: document.documentElement.scrollWidth,
        iw: innerWidth,
        ih: innerHeight,
      };
    });
    assert.deepEqual([geo.stage.x, geo.stage.y, geo.stage.w, geo.stage.h], [0, 0, 390, 781], '手机端卡片全宽、全高、直角、无顶栏');
    assert.ok(Math.abs(geo.bar.y - 781) < 1 && Math.round(geo.bar.bottom) === 844, '底部栏紧接卡片并贴底');
    assert.equal(geo.stageRadius, '0px');
    assert.equal(geo.imgFit, 'cover');
    assert.equal(geo.sw, geo.iw, '移动端不应横向滚动');
    assert.equal(geo.strip.y, 10);
    assert.ok(geo.chips[0].y >= 10 && geo.chips[0].y < 30, '场景预设悬浮在图片顶部');
    assert.ok(geo.chips[0].x < 30, '预设条从左侧开始，可横向滑动');
    // 底部栏 4 个按钮在 390 宽内均不溢出、不重叠
    const barBtns = await page.locator('.bottombar .bar-btn').evaluateAll((els) =>
      els.map((e) => {
        const b = e.getBoundingClientRect();
        const label = e.querySelector('span');
        return { id: e.id, x: b.x, right: b.right, w: b.width, overflow: e.scrollWidth > e.clientWidth + 1 };
      }),
    );
    assert.equal(barBtns.length, 4);
    assert.deepEqual(barBtns.map((b) => b.id), ['goMineBtn', 'luckyBtn', 'filterBtn', 'barDecide']);
    for (const b of barBtns) {
      assert.ok(b.x >= 0 && b.right <= 390.5, `底部按钮 ${b.id} 超出屏幕：${JSON.stringify(b)}`);
      assert.equal(b.overflow, false, `底部按钮 ${b.id} 文案溢出`);
    }
    assert.ok(barBtns[0].right <= barBtns[1].x + 0.5 && barBtns[1].right <= barBtns[2].x + 0.5 && barBtns[2].right <= barBtns[3].x + 0.5, '底部按钮不应重叠');
    assert.equal(await page.locator('.preset-chip').count(), 5);

    const initial = await feedInfo(page);
    assert.equal(initial.total, 314);
    assert.equal(initial.pos, 1);

    const st = await page.locator('#stage').boundingBox();
    const cx = st.x + st.width / 2;
    const cy = st.y + st.height / 2;

    // 触摸上滑 / 下滑
    await touchSwipe(cdp, page, cx, cy + 180, cx, cy - 190);
    await waitPos(page, 2);
    assert.equal(await page.locator('#gestureHint').evaluate((e) => e.classList.contains('is-hidden')), true);
    await touchSwipe(cdp, page, cx, cy - 110, cx, cy + 190);
    await waitPos(page, 1);

    // 右滑喜欢 → 撤销；左滑不想吃 → 撤销
    const id1 = await cardId(page);
    await touchSwipe(cdp, page, cx - 110, cy, cx + 150, cy);
    await waitPos(page, 2);
    assert.deepEqual((await readStore(page)).favorites, [id1]);
    assert.match(await page.locator('#toastMsg').textContent(), /已喜欢/);
    await page.locator('#toastAction').tap();
    await wait(220);
    assert.equal((await readStore(page)).favorites.length, 0);
    await touchSwipe(cdp, page, cx + 110, cy, cx - 150, cy);
    await waitPos(page, 3);
    assert.equal((await readStore(page)).dislikes.length, 1);
    await page.locator('#toastAction').tap();
    await wait(220);
    assert.equal((await readStore(page)).dislikes.length, 0);

    // 小位移不翻页
    const stay = await cardName(page);
    await touchSwipe(cdp, page, cx, cy, cx + 28, cy + 12, 4);
    assert.equal(await cardName(page), stay);
    assert.equal(await page.locator('#fullView').isVisible(), false);

    // 双击卡片 = 喜欢，不进入完整图片
    const likeId = await cardId(page);
    await page.touchscreen.tap(cx, cy);
    await wait(110);
    await page.touchscreen.tap(cx, cy);
    await wait(500);
    assert.equal(await page.locator('#fullView').isVisible(), false, '双击卡片不应打开完整图片');
    assert.deepEqual((await readStore(page)).favorites, [likeId]);
    assert.equal(await page.locator('#goMineBtn .bar-badge').count(), 0, '我的餐桌按钮不带数量角标');
    await wait(350);
    assert.equal(await page.locator('#fullView').isVisible(), false, '双击后等待一段时间也不应误开完整图片');
    await page.locator('#toastAction').first().tap(); // 撤销刚才的喜欢，便于稍后在完整图片里验证双击喜欢
    await wait(250);
    assert.equal((await readStore(page)).favorites.length, 0);

    // 单击卡片 = 直接展示完整图片
    await wait(200);
    await page.touchscreen.tap(cx, cy);
    await fullViewOpen(page);
    await fullImgReady(page);
    const fv = await page.evaluate(() => {
      const img = document.querySelector('#fullViewImg');
      const b = document.querySelector('#fullView').getBoundingClientRect();
      return { box: [b.x, b.y, b.width, b.height], fit: getComputedStyle(img).objectFit, loaded: img.classList.contains('is-loaded') };
    });
    assert.deepEqual(fv.box, [0, 0, 390, 844], '完整图片覆盖全屏');
    assert.equal(fv.fit, 'contain');
    assert.equal(fv.loaded, true);

    // 完整图片里：单击还原
    await page.touchscreen.tap(cx, cy);
    await fullViewClosed(page);
    assert.equal(await cardName(page), stay);

    // 打开完整图片后双击喜欢：保持展示，再单击还原
    const newId = await cardId(page);
    await wait(300);
    await page.touchscreen.tap(cx, cy);
    await fullViewOpen(page);
    await fullImgReady(page);
    await page.touchscreen.tap(cx, cy);
    await wait(110);
    await page.touchscreen.tap(cx, cy);
    await wait(480);
    assert.equal(await page.locator('#fullView').isVisible(), true, '完整图片中双击喜欢后应保持展示');
    const favs = (await readStore(page)).favorites;
    assert.ok(favs.includes(newId), `完整图片内双击应喜欢当前菜：${JSON.stringify(favs)}`);
    await page.touchscreen.tap(cx, cy);
    await fullViewClosed(page);

    // 场景预设：选最后一个（横向滚动）→ 再点取消
    const nightCount = poolCount('night');
    const nightChip = page.locator('[data-preset="night"]');
    await nightChip.scrollIntoViewIfNeeded();
    await nightChip.tap();
    await waitTotal(page, nightCount);
    assert.equal(await page.locator('[data-preset="night"]').getAttribute('aria-selected'), 'true');
    await page.locator('[data-preset="night"]').tap();
    await waitTotal(page, TOTAL);
    assert.equal(await page.locator('.preset-chip.is-active').count(), 0);

    // 底部栏：调口味底部抽屉
    await page.locator('#filterBtn').tap();
    await page.waitForSelector('#filterDialog[open]');
    await wait(420);
    const sheet = await page.locator('#filterDialog .sheet-panel').boundingBox();
    assert.ok(Math.abs(sheet.y + sheet.height - 844) < 3, `底部抽屉应贴底，实际 bottom=${sheet.y + sheet.height}`);
    assert.equal(await page.locator('#filterCats .filter-chip').count(), 9);
    await page.locator('#filterDialog [data-close-dialog]').tap();
    await page.waitForFunction(() => !document.querySelector('#filterDialog').open);

    // 底部栏：手气不错
    await page.locator('#luckyBtn').tap();
    await page.waitForSelector('#luckyDialog[open]');
    await page.waitForSelector('#luckyActions:not([hidden])', { timeout: 6000 });
    const luckyName = (await page.locator('#rouletteName').textContent()).trim();
    assert.ok(luckyName.length > 0);
    await page.locator('#luckyAgain').tap();
    await page.waitForSelector('#luckyActions:not([hidden])', { timeout: 6000 });
    await page.locator('#luckyBack').tap();
    await page.waitForFunction(() => !document.querySelector('#luckyDialog').open);

    // 底部栏：就吃它
    const beforeDecide = await cardName(page);
    await page.locator('#barDecide').tap();
    await page.waitForSelector('#decideDialog[open]');
    assert.equal(await page.locator('#decideName').textContent(), beforeDecide);
    await page.locator('#decideLater').tap();
    await page.waitForFunction(() => !document.querySelector('#decideDialog').open);

    // 底部栏：我的餐桌 → 进入页面，左上角返回按钮
    await page.locator('#goMineBtn').tap();
    await page.waitForSelector('#view-mine.is-active');
    await wait(450);
    const mgeo = await page.evaluate(() => {
      const b = document.querySelector('#mineBackBtn').getBoundingClientRect();
      const nav = document.querySelector('.mine-nav').getBoundingClientRect();
      return { bx: b.x, by: b.y, nby: nav.y, sw: document.documentElement.scrollWidth };
    });
    assert.ok(mgeo.bx <= 16 && mgeo.by - mgeo.nby <= 14, `返回按钮应在左上角：${JSON.stringify(mgeo)}`);
    assert.equal((await page.locator('.mine-nav-title').textContent()).trim(), '我的餐桌');
    assert.equal(await page.locator('#view-mine').innerText().then((t) => t.includes('离线菜谱包')), false);
    assert.equal(mgeo.sw, 390);
    assert.equal(await page.locator('#view-mine .panel').count(), 1);
    await page.locator('#mineBackBtn').tap();
    await page.waitForSelector('#view-feed.is-active');
    await wait(250);

    assert.deepEqual(errors, [], `页面报错：\n${errors.join('\n')}`);
  } finally {
    await ctx.close();
  }
}

async function suiteOfflinePwa(browser, base) {
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  watchErrors(page, errors);
  const cdp = await ctx.newCDPSession(page);
  try {
    await page.goto(base, { waitUntil: 'domcontentloaded' });
    await booted(page);

    // 离线菜谱包面板已移除，但后台静默预取仍会把 314 道菜谱全部缓存
    const readCaches = () =>
      page.evaluate(async () => {
        const keys = await caches.keys();
        const out = {};
        for (const k of keys) out[k] = (await (await caches.open(k)).keys()).length;
        return { out, controller: Boolean(navigator.serviceWorker.controller), regs: (await navigator.serviceWorker.getRegistrations()).length };
      });
    let cacheInfo = null;
    for (let i = 0; i < 120; i++) {
      await wait(300);
      cacheInfo = await readCaches();
      const mk = Object.keys(cacheInfo.out).find((k) => k.startsWith('shuacai-media-'));
      if (mk && cacheInfo.out[mk] >= TOTAL * 2) break;
    }
    const shellKey = Object.keys(cacheInfo.out).find((k) => k.startsWith('shuacai-shell-'));
    const mediaKey = Object.keys(cacheInfo.out).find((k) => k.startsWith('shuacai-media-'));
    assert.ok(shellKey && mediaKey, `缓存应包含 shell 与 media：${JSON.stringify(cacheInfo.out)}`);
    assert.ok(cacheInfo.out[shellKey] >= 13, '外壳缓存数量不足');
    assert.equal(cacheInfo.out[mediaKey], TOTAL * 2, '314 张卡片 + 314 张缩略图都应在后台静默缓存');
    assert.equal(cacheInfo.controller, true);
    assert.equal(cacheInfo.regs, 1);

    // manifest 可被浏览器解析
    const man = await cdp.send('Page.getAppManifest');
    assert.deepEqual(man.errors || [], [], 'manifest 不应有解析错误');
    const parsed = JSON.parse(man.data);
    assert.equal(parsed.display, 'standalone');
    assert.equal(parsed.short_name, '刷菜');
    assert.ok(parsed.icons.some((i) => i.sizes === '512x512' && i.purpose === 'maskable'));
    assert.ok(man.url.endsWith('/manifest.webmanifest'));

    // 离线重载
    await ctx.setOffline(true);
    await wait(300);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await booted(page);
    await wait(550);
    assert.match(await page.title(), /刷菜/);
    assert.equal(await page.locator('#view-mine').innerText().then((t) => t.includes('离线菜谱包')), false);
    const info = await feedInfo(page);
    assert.equal(info.pos, 1);
    assert.equal(info.total, 314);
    await page.waitForFunction(() => document.querySelector('#cardCurrent img')?.naturalWidth === 1080, null, { timeout: 5000 });
    assert.equal(await page.locator('#cardCurrent').evaluate((e) => e.classList.contains('has-error')), false);
    assert.equal(await page.locator('#cardCurrent img').evaluate((i) => getComputedStyle(i).objectFit), 'cover');
    const firstOffline = await cardName(page);

    // 离线上滑换卡
    const st = await page.locator('#stage').boundingBox();
    const cx = st.x + st.width / 2;
    const cy = st.y + st.height / 2;
    await touchSwipe(cdp, page, cx, cy + 180, cx, cy - 190);
    await waitPos(page, 2);
    await page.waitForFunction(() => document.querySelector('#cardCurrent img')?.naturalWidth === 1080, null, { timeout: 5000 });
    assert.notEqual(await cardName(page), firstOffline);

    // 离线单击看完整图片 + 还原
    await wait(300);
    await page.touchscreen.tap(cx, cy);
    await fullViewOpen(page);
    await fullImgReady(page);
    assert.equal(await page.locator('#fullViewImg').evaluate((i) => getComputedStyle(i).objectFit), 'contain');
    await page.touchscreen.tap(cx, cy);
    await fullViewClosed(page);

    // 离线双击喜欢 → 想吃页缩略图与完整图片
    const likedId = await cardId(page);
    await wait(300);
    await page.touchscreen.tap(cx, cy);
    await wait(110);
    await page.touchscreen.tap(cx, cy);
    await wait(460);
    assert.ok((await readStore(page)).favorites.includes(likedId));
    await page.locator('#goMineBtn').tap();
    await page.waitForSelector('#view-mine.is-active');
    await page.waitForSelector('#mineBody .tile-card');
    await page.waitForFunction(() => {
      const img = document.querySelector('#mineBody .tile-thumb img');
      return img && img.complete && img.naturalWidth === 360;
    }, null, { timeout: 5000 });
    assert.equal((await page.locator('#tabCountFav').textContent()).trim(), '1');
    await page.locator('#mineBody .tile-open').first().tap();
    await fullViewOpen(page);
    await fullImgReady(page);
    await page.touchscreen.tap(cx, cy);
    await fullViewClosed(page);
    assert.equal(await page.locator('#view-mine').evaluate((e) => e.classList.contains('is-active')), true);

    assert.deepEqual(errors, [], `离线状态下不应有报错：\n${errors.join('\n')}`);
  } finally {
    await ctx.close();
  }
}

/* =========================================================
   运行
   ========================================================= */

async function main() {
  if (!fs.existsSync(path.join(DIST, 'index.html'))) {
    console.error('缺少 dist/，请先运行 npm run build');
    process.exit(1);
  }
  assert.equal(TOTAL, 314, '数据应包含 314 道菜谱');
  const browserPath = findBrowser();
  const port = 4400 + Math.floor(Math.random() * 300);
  const { child, base } = await startServer(port);
  const browser = await chromium.launch({ executablePath: browserPath, headless: true });
  console.log(`\n端到端测试 · ${base} · ${path.basename(browserPath)}`);

  const suites = [
    ['桌面端 · 两段式布局、悬浮预设与手势', suiteDesktopLayoutGestures],
    ['桌面端 · 场景预设开关、手气不错与调口味', suiteDesktopPresetsDialogs],
    ['桌面端 · 想吃页返回、最近决定无辣度与持久化', suiteDesktopMine],
    ['移动端 · 整屏卡片、底部栏、完整图片与想吃页', suiteMobile],
    ['PWA · 静默离线缓存与离线重载', suiteOfflinePwa],
  ];
  let failed = 0;
  try {
    for (const [name, fn] of suites) {
      const t0 = Date.now();
      try {
        await fn(browser, base);
        console.log(`  ✓ ${name} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
      } catch (err) {
        failed++;
        console.error(`  ✗ ${name}`);
        console.error(String(err?.stack || err).split('\n').map((l) => '      ' + l).join('\n'));
      }
    }
  } finally {
    await browser.close().catch(() => {});
    child.kill();
  }
  console.log(`\n端到端测试完成：${suites.length - failed} 组通过${failed ? `，${failed} 组失败` : ''}\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
