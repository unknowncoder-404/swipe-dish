/**
 * 纯逻辑的推荐模块：筛选池、场景预设、洗牌、随机抽选、口味画像。
 * 不依赖 DOM，可在浏览器与 Node 中直接使用。
 */

export const SLOT_LABELS = {
  breakfast: '早餐',
  lunch: '午餐',
  snack: '下午茶',
  dinner: '晚餐',
  latenight: '夜宵',
};

export const SLOT_COPY = {
  breakfast: '早上来点热乎的，开启一天',
  lunch: '午饭有着落啦，吃饱下午才有力气',
  snack: '下午茶时间，垫垫肚子刚刚好',
  dinner: '晚饭就吃它，今天不纠结',
  latenight: '深夜来这一口，治愈又满足',
};

export const SPICY_LABELS = ['不辣', '微辣', '中辣', '重辣'];

/**
 * 可点选的场景预设按钮。
 * 「随便刷刷」是默认场景（preset === 'all'），不占按钮；再次点击当前场景即取消，回到默认。
 */
export const PRESETS = [
  { key: 'meal', label: '到点吃饭' },
  { key: 'quick', label: '15 分钟开饭' },
  { key: 'light', label: '清爽不腻' },
  { key: 'hearty', label: '来点硬的' },
  { key: 'night', label: '深夜解馋' },
];

export const FILTER_TIME_OPTIONS = [
  { value: 0, label: '不限' },
  { value: 15, label: '≤ 15 分钟' },
  { value: 30, label: '≤ 30 分钟' },
  { value: 60, label: '≤ 60 分钟' },
];

export const FILTER_SPICY_OPTIONS = [
  { value: 'any', label: '不限' },
  { value: 'none', label: '不辣' },
  { value: 'mild', label: '微辣以内' },
  { value: 'spicy', label: '要吃辣' },
];

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** 当前时段 */
export function getSlot(date = new Date()) {
  const h = date.getHours() + date.getMinutes() / 60;
  if (h >= 5 && h < 10.5) return 'breakfast';
  if (h >= 10.5 && h < 15) return 'lunch';
  if (h >= 15 && h < 17) return 'snack';
  if (h >= 17 && h < 21) return 'dinner';
  return 'latenight';
}

/** 场景预设匹配（与「调口味」筛选取交集） */
export function matchesPreset(r, preset, slot) {
  switch (preset) {
    case 'meal':
      if (slot === 'snack') {
        return r.slots.includes('snack') || ['dessert', 'drink', 'breakfast', 'semi_finished'].includes(r.cat);
      }
      return r.slots.includes(slot);
    case 'quick':
      return r.time <= 15 && !['drink', 'dessert'].includes(r.cat);
    case 'light': {
      if (r.spicy > 1) return false;
      if (r.cat === 'drink') return false;
      if (!(r.tags.includes('清爽') || r.tags.includes('轻食') || r.tags.includes('暖胃'))) return false;
      if (r.tags.includes('解馋') || r.tags.includes('甜口')) return false;
      if (/红烧|烤|炸|干锅|糖醋|拔丝|奶油|芝士|乳鸽|羊肉|羊排|排骨|猪蹄|丸子|牛腩|肥牛|酸菜/.test(r.name)) return false;
      if (r.cat === 'meat_dish' && !/清蒸|白灼|凉拌/.test(r.name)) return false;
      return true;
    }
    case 'hearty':
      if (r.tags.includes('硬菜')) return true;
      return ['meat_dish', 'aquatic'].includes(r.cat) && (r.spicy >= 2 || r.tags.includes('解馋'));
    case 'night':
      if (['dessert', 'drink', 'semi_finished'].includes(r.cat)) return true;
      if (r.cat === 'staple' && r.time <= 20) return true;
      if (r.slots.includes('latenight')) return true;
      return ['meat_dish', 'aquatic', 'vegetable_dish'].includes(r.cat) && r.time <= 45 && (r.tags.includes('解馋') || r.tags.includes('香辣'));
    case 'all':
    default:
      return true;
  }
}

export function normalizeFilters(filters = {}) {
  return {
    cats: Array.isArray(filters.cats) ? filters.cats.filter((c) => typeof c === 'string') : [],
    maxTime: Number.isFinite(+filters.maxTime) ? +filters.maxTime : 0,
    spicy: ['none', 'mild', 'spicy'].includes(filters.spicy) ? filters.spicy : 'any',
  };
}

/** 计算符合当前预设 + 调口味的菜谱池 */
export function filterPool(recipes, { preset = 'all', filters = {}, slot = getSlot() } = {}) {
  const f = normalizeFilters(filters);
  const catSet = new Set(f.cats);
  return recipes.filter((r) => {
    if (catSet.size && !catSet.has(r.cat)) return false;
    if (f.maxTime && r.time > f.maxTime) return false;
    if (f.spicy === 'none' && r.spicy !== 0) return false;
    if (f.spicy === 'mild' && r.spicy > 1) return false;
    if (f.spicy === 'spicy' && r.spicy < 2) return false;
    return matchesPreset(r, preset, slot);
  });
}

function recentSeenRanks(seen = {}) {
  const entries = Object.entries(seen)
    .map(([id, ts]) => [Number(id), Number(ts) || 0])
    .filter(([id, ts]) => Number.isFinite(id) && ts > 0)
    .sort((a, b) => b[1] - a[1]);
  const ranks = new Map();
  entries.forEach(([id], i) => ranks.set(id, i));
  return ranks;
}

function tasteScores(recipe, taste = {}) {
  const catScore = Number(taste.cats?.[recipe.cat] || 0);
  let tagScore = 0;
  if (recipe.tags.length) {
    tagScore = recipe.tags.reduce((sum, t) => sum + Number(taste.tags?.[t] || 0), 0) / recipe.tags.length;
  }
  return { catScore, tagScore };
}

/**
 * 单道菜的基础权重：时段匹配 × 口味画像 × 最近是否刷到 × 不想吃/最近决定。
 * ctx: { slot, preset, taste, seenRanks, dislikes:Set, favorites:Set, recentDecided:Set, favoriteBoost }
 */
function baseWeight(r, ctx) {
  const { slot = getSlot(), preset = 'all', taste = {}, seenRanks = new Map(), dislikes = new Set(), favorites = new Set(), recentDecided = new Set(), applySeen = true, applyContext = true } = ctx;
  let w = 1;

  if (applyContext) {
    const inSlot = r.slots.includes(slot);
    if (preset === 'meal') {
      w *= inSlot ? 2.6 : slot === 'snack' ? 1.1 : 0.3;
    } else if (preset === 'all') {
      // 「随便刷刷」也会顺着当前时段倾斜：正餐时段多推正餐，下午茶/夜宵多推小食饮品
      w *= inSlot ? 1.6 : 0.55;
    } else {
      w *= inSlot ? 1.15 : 0.9;
    }
  }

  const { catScore, tagScore } = tasteScores(r, taste);
  w *= clamp(1 + 0.14 * catScore + 0.13 * tagScore, 0.35, 2.4);

  if (dislikes.has(r.id)) w *= 0.035;
  if (favorites.has(r.id)) w *= 1.06;
  if (recentDecided.has(r.id)) w *= 0.18;

  if (applySeen) {
    const rank = seenRanks.get(r.id);
    if (rank !== undefined) {
      if (rank < 24) w *= 0.055;
      else if (rank < 70) w *= 0.25;
      else w *= 0.62;
    }
  }
  return Math.max(w, 1e-4);
}

/** 最近 18 小时内拍板过的菜，暂缓重复推荐 */
export function recentDecisionSet(decisions = [], now = Date.now(), windowMs = 18 * 3600 * 1000) {
  const set = new Set();
  for (const d of decisions) {
    if (d && d.id && now - (d.at || 0) < windowMs) set.add(d.id);
  }
  return set;
}

function contextSets({ dislikes = [], favorites = [], decisions = [], seen = {}, now = Date.now() } = {}) {
  return {
    dislikes: new Set(dislikes),
    favorites: new Set(favorites),
    recentDecided: recentDecisionSet(decisions, now),
    seenRanks: recentSeenRanks(seen),
  };
}

/**
 * 带权重的随机排列（指数竞赛 / Efraimidis–Spirakis）：
 * 每个元素 key = -ln(U) / w，按 key 升序即得无放回的加权随机顺序
 * （权重越大，key 的期望越小，越靠前）。
 */
export function buildDeck(pool, opts = {}) {
  const { random = Math.random } = opts;
  const ctx = {
    slot: opts.slot ?? getSlot(),
    preset: opts.preset ?? 'all',
    taste: opts.taste || {},
    ...contextSets(opts),
    ...(opts.sets || {}),
  };
  return pool
    .map((r) => {
      const u = Math.min(1 - 1e-12, Math.max(1e-12, random()));
      return { id: r.id, key: -Math.log(u) / baseWeight(r, ctx) };
    })
    .sort((a, b) => a.key - b.key)
    .map((x) => x.id);
}

/** 随机洗牌：在池子里按口味 + 时段加权抽一道；exclude 尽量避开 */
export function pickLucky(pool, opts = {}) {
  const { exclude = [], random = Math.random } = opts;
  if (!pool.length) return null;
  let candidates = pool.filter((r) => !exclude.includes(r.id));
  if (!candidates.length) candidates = pool.slice();
  const ctx = {
    slot: opts.slot ?? getSlot(),
    preset: opts.preset ?? 'all',
    taste: opts.taste || {},
    ...contextSets(opts),
  };
  const weights = candidates.map((r) => {
    let w = baseWeight(r, ctx);
    // 随机抽选更偏向新鲜感，但保留口味偏好
    const rank = ctx.seenRanks.get(r.id);
    if (rank !== undefined && rank < 24) w *= 0.45;
    return w;
  });
  const total = weights.reduce((a, b) => a + b, 0);
  let roll = random() * total;
  for (let i = 0; i < candidates.length; i++) {
    roll -= weights[i];
    if (roll <= 0) return candidates[i];
  }
  return candidates[candidates.length - 1];
}

/** 口味画像：从想吃清单与最近决定里提炼偏好（用于「我的」页展示） */
export function buildTasteProfile({ recipes, favorites = [], decisions = [], dislikes = [], categories = [], limit = 3 }) {
  const byId = new Map(recipes.map((r) => [r.id, r]));
  const catScores = new Map();
  const tagScores = new Map();
  const add = (r, w) => {
    catScores.set(r.cat, (catScores.get(r.cat) || 0) + w);
    for (const t of r.tags) tagScores.set(t, (tagScores.get(t) || 0) + w);
  };
  favorites.forEach((id) => byId.get(id) && add(byId.get(id), 1.5));
  decisions.slice(0, 20).forEach((d) => byId.get(d.id) && add(byId.get(d.id), 1));
  const catMeta = new Map(categories.map((c) => [c.key, c]));
  const topCats = [...catScores.entries()]
    .filter(([, s]) => s > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([key]) => ({ type: 'cat', key, label: catMeta.get(key)?.name || key, color: catMeta.get(key)?.color }));
  const topTags = [...tagScores.entries()]
    .filter(([, s]) => s > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, Math.max(0, limit - topCats.length))
    .map(([key, score]) => ({ type: 'tag', key, label: key, score }));
  const items = [...topCats, ...topTags].slice(0, limit);
  return items.length ? { items, hasData: true } : { items: [], hasData: false };
}

/** 用时格式化：约 55 分钟 / 约 1.5 小时 */
export function formatDuration(minutes) {
  const m = Math.max(1, Math.round(minutes));
  if (m < 60) return `约 ${m} 分钟`;
  const h = Math.round((m / 60) * 10) / 10;
  return `约 ${Number.isInteger(h) ? h : h.toFixed(1)} 小时`;
}

/** 相对时间：今天 18:42 / 昨天 12:10 / 12月16日 09:05 */
export function formatWhen(ts, now = Date.now()) {
  const d = new Date(ts);
  const n = new Date(now);
  const pad = (x) => String(x).padStart(2, '0');
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const startOf = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const dayDiff = Math.round((startOf(n) - startOf(d)) / 86400000);
  if (dayDiff === 0) return `今天 ${hm}`;
  if (dayDiff === 1) return `昨天 ${hm}`;
  if (d.getFullYear() === n.getFullYear()) return `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}
