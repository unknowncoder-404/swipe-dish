#!/usr/bin/env node
/** 推荐逻辑单测（不依赖浏览器） */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as Rec from '../app/js/recommend.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const data = JSON.parse(fs.readFileSync(path.join(ROOT, '.generated', 'data', 'recipes.json'), 'utf8'));
const recipes = data.recipes;
const byId = new Map(recipes.map((r) => [r.id, r]));

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

// 固定本地时间构造
const at = (h, m = 0) => new Date(2026, 11, 18, h, m, 0);

console.log('\n推荐逻辑单测');

test('getSlot 时段边界', () => {
  assert.equal(Rec.getSlot(at(5, 0)), 'breakfast');
  assert.equal(Rec.getSlot(at(10, 29)), 'breakfast');
  assert.equal(Rec.getSlot(at(10, 30)), 'lunch');
  assert.equal(Rec.getSlot(at(14, 59)), 'lunch');
  assert.equal(Rec.getSlot(at(15, 0)), 'snack');
  assert.equal(Rec.getSlot(at(16, 59)), 'snack');
  assert.equal(Rec.getSlot(at(17, 0)), 'dinner');
  assert.equal(Rec.getSlot(at(20, 59)), 'dinner');
  assert.equal(Rec.getSlot(at(21, 0)), 'latenight');
  assert.equal(Rec.getSlot(at(4, 59)), 'latenight');
});

test('菜谱数据完整（314 道、9 个分类、字段合法、无重复 ID）', () => {
  assert.equal(recipes.length, 314);
  assert.equal(new Set(recipes.map((r) => r.id)).size, recipes.length);
  assert.equal(data.categories.length, 9);
  assert.ok(!data.categories.some((c) => c.key === 'condiment' || c.name === '酱料' || c.name === '蘸料'), '不应包含蘸料/酱料分类');
  assert.ok(!recipes.some((r) => r.cat === 'condiment' || ['番茄红酱', '油泼辣子', '葱油', '糖醋汁'].includes(r.name)), '蘸料/酱料类菜谱应被移除');
  const catSum = data.categories.reduce((s, c) => s + c.count, 0);
  assert.equal(catSum, recipes.length);
  for (const r of recipes) {
    assert.ok(r.name && r.img.startsWith('assets/cards/') && r.thumb.startsWith('assets/thumbs/'));
    assert.ok(r.lqip.startsWith('data:image/webp;base64,'));
    assert.ok(r.time > 0 && r.time <= 400, `${r.name} time`);
    assert.ok(Number.isInteger(r.diff) && r.diff >= 1 && r.diff <= 5, `${r.name} diff`);
    assert.ok(r.spicy >= 0 && r.spicy <= 3, `${r.name} spicy`);
    assert.ok(Array.isArray(r.tags) && Array.isArray(r.slots), `${r.name} tags/slots`);
    if (r.cat !== 'condiment') assert.ok(r.slots.length > 0, `${r.name} slots`);
  }
  // 明显的归类修正
  assert.equal(byId.get(recipes.find((r) => r.name === '清蒸鳜鱼').id).cat, 'aquatic');
  assert.equal(recipes.find((r) => r.name === '鱼香茄子').cat, 'vegetable_dish');
  // 规则修正：水煮蛋/水煮玉米不算辣
  assert.equal(recipes.find((r) => r.name === '完美水煮蛋').spicy, 0);
  assert.equal(recipes.find((r) => r.name === '水煮玉米').spicy, 0);
  assert.ok(recipes.find((r) => r.name === '水煮鱼').spicy >= 2);
});

test('filterPool：无筛选为全部；各预设满足定义', () => {
  const slot = 'dinner';
  assert.equal(Rec.filterPool(recipes, { preset: 'all', filters: {}, slot }).length, recipes.length);

  const quick = Rec.filterPool(recipes, { preset: 'quick', slot });
  assert.ok(quick.length > 50);
  assert.ok(quick.every((r) => r.time <= 15 && !['drink', 'dessert'].includes(r.cat)));

  const light = Rec.filterPool(recipes, { preset: 'light', slot });
  assert.ok(light.length > 30);
  assert.ok(light.every((r) => r.spicy <= 1));
  assert.ok(light.some((r) => r.tags.includes('清爽')));
  assert.ok(!light.some((r) => r.name === '红烧肉'));

  const hearty = Rec.filterPool(recipes, { preset: 'hearty', slot });
  assert.ok(hearty.length > 40);
  assert.ok(hearty.some((r) => r.name === '红烧肉'));
  assert.ok(!hearty.some((r) => r.cat === 'drink' || r.cat === 'condiment'));

  // 预设按钮精简：去掉「随便刷刷」与「早餐」；默认场景仍是 all（随便刷刷）
  assert.deepEqual(Rec.PRESETS.map((p) => p.key), ['meal', 'quick', 'light', 'hearty', 'night']);
  assert.ok(!Rec.PRESETS.some((p) => /随便刷刷|早餐/.test(p.label)), '预设按钮不应再包含随便刷刷/早餐');
  assert.equal(Rec.filterPool(recipes, { preset: 'all', slot }).length, recipes.length);

  const night = Rec.filterPool(recipes, { preset: 'night', slot });
  assert.ok(night.length > 50);
  assert.ok(night.some((r) => r.cat === 'dessert' || r.cat === 'drink'));

  const snackMeal = Rec.filterPool(recipes, { preset: 'meal', slot: 'snack' });
  assert.ok(snackMeal.some((r) => r.cat === 'drink') && snackMeal.some((r) => r.cat === 'dessert'));
  assert.ok(!snackMeal.some((r) => r.cat === 'condiment'));

  const dinnerMeal = Rec.filterPool(recipes, { preset: 'meal', slot: 'dinner' });
  assert.ok(dinnerMeal.some((r) => r.name === '红烧肉'));
  assert.ok(!dinnerMeal.some((r) => r.cat === 'condiment' || r.cat === 'drink'));
});

test('filterPool：类别、用时、辣度组合筛选', () => {
  const quickDrinks = Rec.filterPool(recipes, {
    preset: 'all',
    slot: 'dinner',
    filters: { cats: ['drink'], maxTime: 15, spicy: 'none' },
  });
  assert.ok(quickDrinks.length > 5);
  assert.ok(quickDrinks.every((r) => r.cat === 'drink' && r.time <= 15 && r.spicy === 0));

  const twoCats = Rec.filterPool(recipes, {
    preset: 'all',
    slot: 'dinner',
    filters: { cats: ['aquatic', 'soup'], maxTime: 0, spicy: 'any' },
  });
  assert.ok(twoCats.length > 0 && twoCats.every((r) => ['aquatic', 'soup'].includes(r.cat)));

  const quickVeg = Rec.filterPool(recipes, {
    preset: 'all',
    slot: 'dinner',
    filters: { cats: ['vegetable_dish'], maxTime: 15, spicy: 'none' },
  });
  assert.ok(quickVeg.length > 5);
  assert.ok(quickVeg.every((r) => r.cat === 'vegetable_dish' && r.time <= 15 && r.spicy === 0));

  const mild = Rec.filterPool(recipes, { preset: 'all', slot: 'dinner', filters: { spicy: 'mild' } });
  assert.ok(mild.length > 100 && mild.every((r) => r.spicy <= 1));

  // 交集为空
  const empty = Rec.filterPool(recipes, {
    preset: 'hearty',
    slot: 'dinner',
    filters: { cats: ['drink'], maxTime: 0, spicy: 'any' },
  });
  assert.equal(empty.length, 0);
});

test('buildDeck：是池子的完整随机排列，无重复；受 seen / dislikes 影响', () => {
  const slot = 'dinner';
  const deck = Rec.buildDeck(recipes, { slot, preset: 'all' });
  assert.equal(deck.length, recipes.length);
  assert.equal(new Set(deck).size, recipes.length);
  assert.deepEqual([...deck].sort((a, b) => a - b), recipes.map((r) => r.id).sort((a, b) => a - b));

  // 同一随机序列 deterministic
  const seeded = () => {
    let s = 42;
    return () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
  };
  const d1 = Rec.buildDeck(recipes.slice(0, 60), { slot, preset: 'all', random: seeded() });
  const d2 = Rec.buildDeck(recipes.slice(0, 60), { slot, preset: 'all', random: seeded() });
  assert.deepEqual(d1, d2);

  // 把除一道菜外的所有菜都标记为最近刷到 → 剩下的那道菜大概率排第一
  const pool = recipes.slice(0, 40);
  const leave = pool[7];
  const seen = {};
  const now = Date.now();
  pool.forEach((r, i) => {
    if (r.id !== leave.id) seen[r.id] = now - i * 1000;
  });
  let rankSum = 0;
  let firstCount = 0;
  const runs = 200;
  for (let k = 0; k < runs; k++) {
    const d = Rec.buildDeck(pool, { slot, preset: 'all', seen });
    const rank = d.indexOf(leave.id);
    rankSum += rank;
    if (rank === 0) firstCount++;
  }
  const avgRank = rankSum / runs;
  // 随机顺序下平均名次应为 19.5；被降权的旧菜应把「新鲜」的这道推到非常靠前
  assert.ok(avgRank < 7, `fresh recipe should rank near the top, avg rank ${avgRank.toFixed(1)}`);
  assert.ok(firstCount >= runs * 0.08, `fresh recipe should often lead the deck, got ${firstCount}/${runs}`);

  // 不想吃 / 最近拍板的菜：平均名次应明显靠后
  const dislikedId = pool[3].id;
  const recentDecided = pool.slice(10, 30).map((r) => ({ id: r.id, at: now - 3600 * 1000 }));
  let dislikeRankSum = 0;
  let freshRankSum = 0;
  for (let k = 0; k < runs; k++) {
    const d = Rec.buildDeck(pool, { slot, preset: 'all', dislikes: [dislikedId], decisions: recentDecided });
    dislikeRankSum += d.indexOf(dislikedId);
    if (leave.id !== dislikedId) freshRankSum += d.indexOf(leave.id);
  }
  assert.ok(dislikeRankSum / runs > 24, `disliked recipe should sink, avg rank ${(dislikeRankSum / runs).toFixed(1)}`);

  // 小池子
  const two = Rec.buildDeck(recipes.slice(0, 2), { slot, preset: 'all' });
  assert.equal(two.length, 2);
  assert.equal(new Set(two).size, 2);
  assert.deepEqual(Rec.buildDeck([], { slot, preset: 'all' }), []);
});

test('pickLucky：命中池子、尽量避开 exclude、空池返回 null', () => {
  const slot = 'dinner';
  const pool = recipes.filter((r) => r.cat === 'drink');
  assert.equal(Rec.pickLucky([], { slot }), null);
  for (let i = 0; i < 20; i++) {
    const r = Rec.pickLucky(pool, { slot, preset: 'all' });
    assert.ok(pool.includes(r));
  }
  const excludeAllButOne = pool.slice(1).map((r) => r.id);
  const r = Rec.pickLucky(pool, { slot, preset: 'all', exclude: excludeAllButOne });
  assert.equal(r.id, pool[0].id);
  // 排除所有时回退到全池
  const r2 = Rec.pickLucky(pool, { slot, preset: 'all', exclude: pool.map((x) => x.id) });
  assert.ok(pool.includes(r2));
  // 不想吃的菜权重极低，多次抽样应很少命中
  const bigPool = recipes.slice(0, 80);
  const disliked = bigPool[3];
  let hits = 0;
  for (let i = 0; i < 200; i++) {
    if (Rec.pickLucky(bigPool, { slot, preset: 'all', dislikes: [disliked.id] }).id === disliked.id) hits++;
  }
  assert.ok(hits <= 12, `disliked picked too often: ${hits}/200`);
});

test('recentDecisionSet 只包含时间窗内的决定', () => {
  const now = Date.now();
  const set = Rec.recentDecisionSet(
    [
      { id: 1, at: now - 1000 },
      { id: 2, at: now - 20 * 3600 * 1000 },
    ],
    now,
  );
  assert.ok(set.has(1) && !set.has(2));
});

test('buildTasteProfile：无数据 / 有收藏和决定', () => {
  const empty = Rec.buildTasteProfile({ recipes, favorites: [], decisions: [], dislikes: [], categories: data.categories });
  assert.equal(empty.hasData, false);
  assert.deepEqual(empty.items, []);

  const steak = recipes.find((r) => r.name === '红烧肉');
  const drink = recipes.find((r) => r.name === '柠檬水');
  const profile = Rec.buildTasteProfile({
    recipes,
    favorites: [steak.id, steak.id],
    decisions: [{ id: drink.id, at: Date.now() }],
    categories: data.categories,
    limit: 3,
  });
  assert.equal(profile.hasData, true);
  assert.ok(profile.items.length >= 1 && profile.items.length <= 3);
  assert.ok(profile.items.some((i) => i.key === 'meat_dish'));
});

test('formatDuration / formatWhen', () => {
  assert.equal(Rec.formatDuration(5), '约 5 分钟');
  assert.equal(Rec.formatDuration(55), '约 55 分钟');
  assert.equal(Rec.formatDuration(60), '约 1 小时');
  assert.equal(Rec.formatDuration(90), '约 1.5 小时');
  assert.equal(Rec.formatDuration(270), '约 4.5 小时');

  const now = new Date(2026, 11, 18, 18, 30).getTime();
  assert.equal(Rec.formatWhen(new Date(2026, 11, 18, 9, 5).getTime(), now), '今天 09:05');
  assert.equal(Rec.formatWhen(new Date(2026, 11, 17, 12, 0).getTime(), now), '昨天 12:00');
  assert.equal(Rec.formatWhen(new Date(2026, 11, 15, 8, 7).getTime(), now), '12月15日 08:07');
  assert.equal(Rec.formatWhen(new Date(2025, 0, 2, 8, 7).getTime(), now), '2025年1月2日');
});

console.log(`\n单测完成：${passed} 项通过${process.exitCode ? '，存在失败' : ''}\n`);
