import * as Rec from './recommend.js';

/* =========================================================
   基础工具
   ========================================================= */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (name, cls = '') => `<svg class="icon${cls ? ' ' + cls : ''}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
const vibrate = (ms = 8) => {
  try {
    if (!REDUCED) navigator.vibrate?.(ms);
  } catch {}
};

const REDUCED = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
const ANIM_MS = REDUCED ? 0 : 380;
const SNAP_MS = REDUCED ? 0 : 300;
const STORAGE_KEY = 'shuacai:v1';
const SPICY_LABELS = Rec.SPICY_LABELS;
const FILTER_DEFAULT = () => ({ cats: [], maxTime: 0, spicy: 'any' });
const TAP_DELAY = 250;
const TAP_DOUBLE_MS = 330;

/* =========================================================
   全局数据与状态
   ========================================================= */

const DATA = {
  recipes: [],
  byId: new Map(),
  categories: [],
  categoryByKey: new Map(),
  tags: [],
  stats: { total: 0, cardsBytes: 0, thumbsBytes: 0 },
  loaded: false,
};

const state = {
  favorites: [],
  dislikes: [],
  decisions: [],
  seen: {},
  taste: { cats: {}, tags: {} },
  preset: 'all',
  filters: FILTER_DEFAULT(),
  hintSeen: false,
};

const ui = {
  view: 'feed',
  mineTab: 'favorites',
  filterDraft: null,
  decideRecipe: null,
  luckyLastTarget: null,
};

const FEED = {
  deck: [],
  cursor: 0,
  pool: [],
  locked: false,
  drag: null,
  stamps: { like: null, skip: null },
  animTimer: null,
  snapTimer: null,
  tapTimer: null,
  lastTap: null,
  wheelAccum: 0,
  wheelTimer: null,
  wheelBlockUntil: 0,
  nudgeTimer: null,
};

const SW = {
  supported: 'serviceWorker' in navigator && window.isSecureContext,
  reg: null,
  prefetchTimer: null,
};

const els = {};
let saveTimer = null;
let toastTimer = null;
let hintAutoTimer = null;
let toastActionCb = null;
let confirmCb = null;
const preloaded = new Map();
let ambientActive = null;

/* =========================================================
   状态持久化
   ========================================================= */

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 120);
}

function flushSave() {
  clearTimeout(saveTimer);
  saveTimer = null;
  try {
    const seenEntries = Object.entries(state.seen)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 360);
    const payload = {
      favorites: state.favorites,
      dislikes: state.dislikes,
      decisions: state.decisions.slice(0, 120),
      seen: Object.fromEntries(seenEntries),
      taste: state.taste,
      preset: state.preset,
      filters: state.filters,
      hintSeen: state.hintSeen,
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    /* localStorage 不可用时静默降级为仅本次会话有效 */
  }
}

function loadState() {
  let raw = null;
  try {
    raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
  } catch {
    raw = null;
  }
  if (!raw || typeof raw !== 'object') return;
  const validId = (id) => DATA.byId.has(Number(id));
  const uniq = (arr, pred) => [...new Set((Array.isArray(arr) ? arr : []).map(Number).filter(pred))];
  state.favorites = uniq(raw.favorites, validId);
  state.dislikes = uniq(raw.dislikes, validId);
  state.decisions = (Array.isArray(raw.decisions) ? raw.decisions : [])
    .map((d) => ({ id: Number(d?.id), at: Number(d?.at) || Date.now() }))
    .filter((d) => validId(d.id))
    .slice(0, 120);
  state.seen = {};
  if (raw.seen && typeof raw.seen === 'object') {
    for (const [k, v] of Object.entries(raw.seen)) {
      if (validId(k) && Number.isFinite(Number(v))) state.seen[Number(k)] = Number(v);
    }
  }
  if (raw.taste && typeof raw.taste === 'object') {
    for (const bucket of ['cats', 'tags']) {
      const src = raw.taste[bucket];
      if (src && typeof src === 'object') {
        for (const [k, v] of Object.entries(src)) {
          if (Number.isFinite(Number(v))) state.taste[bucket][k] = Number(v);
        }
      }
    }
  }
  if (Rec.PRESETS.some((p) => p.key === raw.preset)) state.preset = raw.preset;
  state.filters = Rec.normalizeFilters(raw.filters || {});
  state.filters.cats = state.filters.cats.filter((c) => DATA.categoryByKey.has(c));
  state.hintSeen = Boolean(raw.hintSeen);
}

/* =========================================================
   数据读取与展示辅助
   ========================================================= */

function ingestData(json) {
  DATA.categories = Array.isArray(json.categories) ? json.categories : [];
  DATA.categoryByKey = new Map(DATA.categories.map((c) => [c.key, c]));
  DATA.tags = Array.isArray(json.tags) ? json.tags : [];
  DATA.stats = json.stats || DATA.stats;
  DATA.recipes = (Array.isArray(json.recipes) ? json.recipes : []).map((r) => {
    const cat = DATA.categoryByKey.get(r.cat);
    const slotWords = (r.slots || []).map((s) => Rec.SLOT_LABELS[s] || '').join(' ');
    const spiceWords = r.spicy === 0 ? '不辣 清淡' : r.spicy === 1 ? '微辣' : '香辣 辣 重口';
    r._hay = `${r.name} ${cat?.name || ''} ${cat?.desc || ''} ${(r.tags || []).join(' ')} ${spiceWords} ${slotWords}`.toLowerCase();
    return r;
  });
  DATA.byId = new Map(DATA.recipes.map((r) => [r.id, r]));
  DATA.stats.total = DATA.recipes.length;
  DATA.loaded = true;
}

const catOf = (r) => DATA.categoryByKey.get(r.cat) || { name: r.cat, color: '#ff8a55', key: r.cat };
const byId = (id) => DATA.byId.get(Number(id));

function diffDotsHtml(n) {
  let out = '<span class="diff-dots" aria-hidden="true">';
  for (let i = 1; i <= 5; i++) out += `<i class="${i <= n ? 'on' : ''}"></i>`;
  out += '</span>';
  return out;
}

function metaLineHtml(r, { showSpicy = true } = {}) {
  const parts = [
    `<span class="meta-item">${icon('clock')}${esc(Rec.formatDuration(r.time))}</span>`,
    `<span class="meta-dot"></span>`,
    `<span class="meta-item">难度 ${diffDotsHtml(r.diff)}<span class="sr-only">${r.diff}/5</span></span>`,
  ];
  if (showSpicy) {
    parts.push(`<span class="meta-dot"></span>`, `<span class="meta-item">${esc(SPICY_LABELS[r.spicy] || '')}</span>`);
  }
  return parts.join('');
}

function setCatChip(el, cat) {
  if (!el) return;
  el.style.setProperty('--chip-color', cat.color);
  el.textContent = cat.name;
}

/* =========================================================
   口味记忆与收藏 / 不想吃
   ========================================================= */

function decayTaste(factor = 0.992) {
  for (const bucket of [state.taste.cats, state.taste.tags]) {
    for (const k of Object.keys(bucket)) {
      bucket[k] = Math.round(bucket[k] * factor * 1000) / 1000;
      if (Math.abs(bucket[k]) < 0.005) delete bucket[k];
    }
  }
}

function bumpTaste(recipe, delta) {
  if (!recipe) return;
  decayTaste();
  const cats = state.taste.cats;
  const tags = state.taste.tags;
  cats[recipe.cat] = clamp((cats[recipe.cat] || 0) + delta, -6, 10);
  for (const t of recipe.tags) {
    tags[t] = clamp((tags[t] || 0) + delta * 0.35, -4, 6);
  }
  scheduleSave();
}

/** 设置想吃状态；返回是否有变化 */
function mutateFavorite(id, on, { taste = true, save = true } = {}) {
  const r = byId(id);
  if (!r) return false;
  const has = state.favorites.includes(r.id);
  if (on === has) return false;
  if (on) {
    if (state.dislikes.includes(r.id)) state.dislikes = state.dislikes.filter((x) => x !== r.id);
    state.favorites.unshift(r.id);
    if (taste) bumpTaste(r, 1);
  } else {
    state.favorites = state.favorites.filter((x) => x !== r.id);
    if (taste) bumpTaste(r, -1);
  }
  if (save) scheduleSave();
  return true;
}

/** 设置不想吃状态；返回是否有变化 */
function mutateDislike(id, on, { taste = true, save = true } = {}) {
  const r = byId(id);
  if (!r) return false;
  const has = state.dislikes.includes(id);
  if (on === has) return false;
  if (on) {
    const hadFav = state.favorites.includes(id);
    if (hadFav) state.favorites = state.favorites.filter((x) => x !== id);
    state.dislikes.unshift(id);
    if (taste) bumpTaste(r, hadFav ? -1.35 : -0.9);
  } else {
    state.dislikes = state.dislikes.filter((x) => x !== id);
    if (taste) bumpTaste(r, 0.9);
  }
  if (save) scheduleSave();
  return true;
}

function syncCardFavButtons() {
  $$('[data-fav-id]').forEach((btn) => {
    const id = Number(btn.dataset.favId);
    const on = state.favorites.includes(id);
    btn.classList.toggle('is-on', on);
    btn.setAttribute('aria-pressed', String(on));
    const r = byId(id);
    btn.setAttribute('aria-label', `${on ? '取消想吃' : '想吃'} ${r?.name || ''}`.trim());
  });
}

/** 任意收藏 / 不想吃 / 决定变化后，刷新所有相关 UI */
function syncStateUI() {
  updateFeedChrome();
  syncCardFavButtons();
  if (ui.view === 'mine') renderMine();
  if (els.decideDialog?.open) updateDecideFav();
}

/* =========================================================
   轻提示 / 爱心爆裂 / 彩纸
   ========================================================= */

function showToast(message, { actionLabel = null, onAction = null, duration = 2800 } = {}) {
  if (!els.toast) return;
  clearTimeout(toastTimer);
  toastActionCb = onAction;
  els.toastMsg.textContent = message;
  if (actionLabel && onAction) {
    els.toastAction.textContent = actionLabel;
    els.toastAction.hidden = false;
  } else {
    els.toastAction.hidden = true;
  }
  els.toast.hidden = true;
  void els.toast.offsetWidth; // 重启入场动画
  els.toast.hidden = false;
  toastTimer = setTimeout(hideToast, duration);
}

function hideToast() {
  clearTimeout(toastTimer);
  if (els.toast) els.toast.hidden = true;
  toastActionCb = null;
}

function burstHeart(x, y, { small = false } = {}) {
  if (REDUCED) return;
  const el = document.createElement('div');
  el.className = `heart-burst${small ? ' is-small' : ''}`;
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  el.innerHTML = icon('heart');
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 900);
}

function spawnConfetti(container) {
  if (!container) return;
  container.innerHTML = '';
  if (REDUCED) return;
  const colors = ['#ff8444', '#ffc062', '#8fe696', '#ff8a9a', '#fff6e8', '#63b3d9'];
  for (let i = 0; i < 28; i++) {
    const p = document.createElement('i');
    const left = 4 + Math.random() * 92;
    const dur = 1.2 + Math.random() * 0.8;
    const delay = Math.random() * 0.16;
    const drift = Math.round((Math.random() - 0.5) * 140);
    const rot = Math.round(360 + Math.random() * 540);
    const w = 5 + Math.round(Math.random() * 4);
    const h = 9 + Math.round(Math.random() * 6);
    p.style.cssText = `left:${left}%;background:${colors[i % colors.length]};width:${w}px;height:${h}px;--dur:${dur}s;--delay:${delay}s;--drift:${drift}px;--rot:${rot}deg;`;
    container.appendChild(p);
  }
}

/* =========================================================
   刷菜：牌堆与渲染
   ========================================================= */

const currentSlot = () => Rec.getSlot(new Date());
const presetLabel = (key) => Rec.PRESETS.find((p) => p.key === key)?.label || '随便刷刷';
const recipeAt = (i) => (i >= 0 && i < FEED.deck.length ? byId(FEED.deck[i]) : null);
const currentRecipe = () => recipeAt(FEED.cursor);
const isDialogOpen = () =>
  Boolean(document.querySelector('dialog[open]')) || Boolean(els.fullView && !els.fullView.hidden);
const guardFeed = () => ui.view === 'feed' && !FEED.locked && !isDialogOpen() && Boolean(currentRecipe());

function recCtx(extra = {}) {
  return {
    slot: currentSlot(),
    preset: state.preset,
    taste: state.taste,
    seen: state.seen,
    dislikes: state.dislikes,
    favorites: state.favorites,
    decisions: state.decisions,
    ...extra,
  };
}

function currentPool() {
  return Rec.filterPool(DATA.recipes, { preset: state.preset, filters: state.filters, slot: currentSlot() });
}

function cancelPendingFeedAnimation() {
  clearTimeout(FEED.animTimer);
  clearTimeout(FEED.snapTimer);
  FEED.animTimer = null;
  FEED.snapTimer = null;
  FEED.locked = false;
  FEED.drag = null;
  cancelTapTimer();
  els.stage?.classList.remove('is-animating');
}

function rebuildDeck() {
  cancelPendingFeedAnimation();
  FEED.pool = currentPool();
  if (!FEED.pool.length) {
    FEED.deck = [];
    FEED.cursor = 0;
    renderStack();
    return;
  }
  FEED.deck = Rec.buildDeck(FEED.pool, recCtx());
  FEED.cursor = 0;
  renderStack();
}

function cycleDeck() {
  const pool = currentPool();
  FEED.pool = pool;
  if (!pool.length) {
    FEED.deck = [];
    FEED.cursor = 0;
    return false;
  }
  const prevFirst = FEED.deck[FEED.cursor];
  let ids = Rec.buildDeck(pool, recCtx());
  if (ids.length > 1 && ids[0] === prevFirst) {
    const i = ids.findIndex((id) => id !== prevFirst);
    if (i > 0) ids = [ids[i], ...ids.slice(0, i), ...ids.slice(i + 1)];
  }
  FEED.deck = ids;
  FEED.cursor = 0;
  return true;
}

function preloadRecipe(r) {
  if (!r || preloaded.has(r.id)) return;
  const img = new Image();
  img.decoding = 'async';
  img.src = r.img;
  preloaded.set(r.id, img);
}

function preloadAround() {
  preloadRecipe(recipeAt(FEED.cursor + 1));
  preloadRecipe(recipeAt(FEED.cursor + 2));
  preloadRecipe(recipeAt(FEED.cursor - 1));
}

function fillCard(el, r, interactive) {
  el.classList.remove('has-error', 'is-empty', 'nudge-up', 'nudge-down', 'nudge-left', 'nudge-right');
  el.style.transform = '';
  el.style.opacity = '';
  el.innerHTML = '';
  if (!r) {
    el.classList.add('is-empty');
    el.dataset.id = '';
    el.style.backgroundImage = 'none';
    el.removeAttribute('role');
    el.removeAttribute('aria-label');
    return;
  }
  el.dataset.id = String(r.id);
  el.style.backgroundImage = `url("${r.lqip}")`;

  const img = document.createElement('img');
  img.alt = interactive ? `${r.name} 菜谱卡片：含成品图、原料与步骤` : '';
  img.draggable = false;
  img.decoding = 'async';
  if (interactive) img.fetchPriority = 'high';
  let settled = false;
  const onLoad = () => {
    if (settled) return;
    settled = true;
    img.classList.add('is-loaded');
  };
  const onError = () => {
    if (settled) return;
    settled = true;
    el.classList.add('has-error');
  };
  img.addEventListener('load', onLoad);
  img.addEventListener('error', onError);
  img.src = r.img;
  el.appendChild(img);
  if (img.complete && img.naturalWidth) onLoad();

  const fb = document.createElement('div');
  fb.className = 'card-fallback';
  fb.innerHTML = `<div class="fb-icon">${icon('bowl')}</div><strong>${esc(r.name)}</strong><span>这张卡片还没缓存好，联网后再翻一次试试。</span>`;
  el.appendChild(fb);

  if (interactive) {
    el.insertAdjacentHTML(
      'beforeend',
      `<div class="stamp stamp-like" aria-hidden="true">${icon('heart')}喜欢</div><div class="stamp stamp-skip" aria-hidden="true">${icon('x')}算了</div>`,
    );
    FEED.stamps.like = el.querySelector('.stamp-like');
    FEED.stamps.skip = el.querySelector('.stamp-skip');
  }
}

function setStamps(like, skip) {
  const apply = (el, v) => {
    if (!el) return;
    el.style.opacity = v.toFixed(3);
    el.style.transform = `rotate(${el.classList.contains('stamp-like') ? -10 : 10}deg) scale(${(0.82 + 0.18 * v).toFixed(3)})`;
  };
  apply(FEED.stamps.like, clamp(like, 0, 1));
  apply(FEED.stamps.skip, clamp(skip, 0, 1));
}

function markSeen(r) {
  if (!r) return;
  state.seen[r.id] = Date.now();
  const keys = Object.keys(state.seen);
  if (keys.length > 380) {
    keys.sort((a, b) => state.seen[b] - state.seen[a]);
    for (const k of keys.slice(340)) delete state.seen[k];
  }
  scheduleSave();
}

function renderStack() {
  els.stage.classList.remove('is-animating');
  FEED.locked = false;
  FEED.drag = null;
  const cur = recipeAt(FEED.cursor);
  const prev = recipeAt(FEED.cursor - 1);
  const next = recipeAt(FEED.cursor + 1);
  FEED.stamps = { like: null, skip: null };
  fillCard(els.cardPrev, prev, false);
  fillCard(els.cardCurrent, cur, true);
  fillCard(els.cardNext, next, false);
  els.cardCurrent.setAttribute('role', 'group');
  if (cur) {
    els.cardCurrent.setAttribute('aria-label', `${cur.name} 菜谱卡片`);
    els.cardCurrent.title = '轻点看完整图片 · 双击喜欢';
  } else {
    els.cardCurrent.removeAttribute('aria-label');
    els.cardCurrent.removeAttribute('title');
  }
  if (cur) {
    markSeen(cur);
    preloadAround();
  }
  updateFeedChrome();
  setAmbient(cur);
}

function setAmbient(r) {
  if (!r) return;
  const a = els.ambientA;
  const b = els.ambientB;
  const nextLayer = ambientActive === a ? b : a;
  nextLayer.style.backgroundImage = `url("${r.img}")`;
  nextLayer.classList.add('is-active');
  if (ambientActive && ambientActive !== nextLayer) ambientActive.classList.remove('is-active');
  ambientActive = nextLayer;
}

/* =========================================================
   刷菜：预设条与界面状态
   ========================================================= */

function renderPresetStrip(scrollActive = false) {
  if (!els.presetStrip) return;
  const html = Rec.PRESETS.map((p) => {
    const on = p.key === state.preset;
    const ico = p.key === 'meal' ? icon('sparkles') : '';
    return `<button class="preset-chip${on ? ' is-active' : ''}" type="button" role="tab" aria-selected="${on}" data-preset="${p.key}">${ico}${esc(p.label)}</button>`;
  }).join('');
  els.presetStrip.innerHTML = html;
  if (scrollActive) {
    const active = els.presetStrip.querySelector('.preset-chip.is-active');
    active?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: REDUCED ? 'auto' : 'smooth' });
  }
}

function renderGestureHint() {
  if (!els.gestureHint) return;
  const show = !state.hintSeen && FEED.pool.length > 0;
  els.gestureHint.classList.toggle('is-hidden', !show);
  clearTimeout(hintAutoTimer);
  if (show) {
    hintAutoTimer = setTimeout(() => {
      if (!state.hintSeen) dismissHint(true);
    }, 7000);
  }
}

function dismissHint(persist = true) {
  els.gestureHint?.classList.add('is-hidden');
  if (persist && !state.hintSeen) {
    state.hintSeen = true;
    scheduleSave();
  }
}

function updateFilterBadge() {
  const f = Rec.normalizeFilters(state.filters);
  const n = (f.cats.length ? 1 : 0) + (f.maxTime ? 1 : 0) + (f.spicy !== 'any' ? 1 : 0);
  if (!els.filterBadge) return;
  els.filterBadge.textContent = String(n);
  els.filterBadge.hidden = n === 0;
}

function updateFeedChrome() {
  if (!els.viewFeed) return;
  const empty = FEED.pool.length === 0;
  els.viewFeed.classList.toggle('is-empty-pool', empty);
  els.feedEmpty.hidden = !empty;
  if (empty) {
    els.feedEmptyDesc.textContent = `「${presetLabel(state.preset)}」加上当前口味条件后，一道菜都没剩下。放宽一点，马上就有菜端上来。`;
    if (els.feedStatus) els.feedStatus.textContent = '当前条件下没有匹配的菜谱';
    renderGestureHint();
    return;
  }
  // 预设条高亮
  $$('.preset-chip[data-preset]', els.presetStrip).forEach((btn) => {
    const on = btn.dataset.preset === state.preset;
    btn.classList.toggle('is-active', on);
    btn.setAttribute('aria-selected', String(on));
  });
  const cur = currentRecipe();
  if (!cur) return;
  if (els.feedStatus) els.feedStatus.textContent = `第 ${FEED.cursor + 1} 道，共 ${FEED.deck.length} 道：${cur.name}`;

  renderGestureHint();
}

/* =========================================================
   刷菜：滑动、点击、切换动画
   ========================================================= */

function cancelTapTimer() {
  if (FEED.tapTimer) {
    clearTimeout(FEED.tapTimer);
    FEED.tapTimer = null;
  }
}

function nudgeCard(dir) {
  const el = els.cardCurrent;
  if (!el || el.classList.contains('is-empty')) return;
  const cls = `nudge-${dir}`;
  el.classList.remove('nudge-up', 'nudge-down', 'nudge-left', 'nudge-right');
  void el.offsetWidth;
  el.classList.add(cls);
  clearTimeout(FEED.nudgeTimer);
  FEED.nudgeTimer = setTimeout(() => el.classList.remove(cls), 380);
}

function onPointerDown(e) {
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  if (ui.view !== 'feed' || isDialogOpen()) return;
  if (FEED.locked || !currentRecipe()) return;
  cancelTapTimer();
  els.stage.classList.remove('is-animating');
  FEED.drag = {
    id: e.pointerId,
    x0: e.clientX,
    y0: e.clientY,
    dx: 0,
    dy: 0,
    axis: null,
    t0: performance.now(),
    lastX: e.clientX,
    lastY: e.clientY,
    lastT: performance.now(),
    vx: 0,
    vy: 0,
  };
  try {
    els.stage.setPointerCapture(e.pointerId);
  } catch {}
}

function onPointerMove(e) {
  const d = FEED.drag;
  if (!d || d.id !== e.pointerId) return;
  d.dx = e.clientX - d.x0;
  d.dy = e.clientY - d.y0;
  if (!d.axis) {
    if (Math.hypot(d.dx, d.dy) < 7) return;
    d.axis = Math.abs(d.dx) > Math.abs(d.dy) * 1.15 ? 'x' : 'y';
    FEED.lastTap = null;
  }
  const now = performance.now();
  const dt = Math.max(1, now - d.lastT);
  if (dt >= 6) {
    d.vx = (e.clientX - d.lastX) / dt;
    d.vy = (e.clientY - d.lastY) / dt;
    d.lastX = e.clientX;
    d.lastY = e.clientY;
    d.lastT = now;
  }
  applyDrag(d);
  e.preventDefault?.();
}

function applyDrag(d) {
  const W = els.stage.clientWidth || 340;
  const H = els.stage.clientHeight || 600;
  const hasNext = Boolean(recipeAt(FEED.cursor + 1));
  const hasPrev = FEED.cursor > 0;
  const cur = els.cardCurrent;
  if (d.axis === 'x') {
    const dx = d.dx;
    const dy = d.dy;
    const p = clamp(Math.abs(dx) / (W * 0.9), 0, 1);
    cur.style.transform = `translate3d(${dx}px, ${dy * 0.12}px, 0) rotate(${dx * 0.028}deg)`;
    if (hasNext) {
      els.cardNext.style.transform = `translate3d(0, ${(105 * (1 - p)).toFixed(2)}%, 0) scale(${(0.94 + 0.06 * p).toFixed(4)})`;
    }
    const like = dx > 0 ? clamp((dx - 10) / 85, 0, 1) : 0;
    const skip = dx < 0 ? clamp((-dx - 10) / 85, 0, 1) : 0;
    setStamps(like, skip);
  } else {
    let dy = d.dy;
    if (dy > 0 && !hasPrev) dy *= 0.3;
    const p = clamp(Math.abs(dy) / H, 0, 1);
    cur.style.transform = `translate3d(${(d.dx * 0.04).toFixed(2)}px, ${dy}px, 0)`;
    if (dy < 0) {
      if (hasNext) els.cardNext.style.transform = `translate3d(0, ${(105 * (1 - p)).toFixed(2)}%, 0) scale(${(0.94 + 0.06 * p).toFixed(4)})`;
    } else if (hasPrev) {
      els.cardPrev.style.transform = `translate3d(0, ${(-105 * (1 - p)).toFixed(2)}%, 0) scale(${(0.94 + 0.06 * p).toFixed(4)})`;
    }
    setStamps(0, 0);
  }
}

function snapBackFromDrag() {
  if (!FEED.drag && !els.stage.classList.contains('is-animating')) {
    // 也可能是按钮/键盘触发的回弹
  }
  FEED.locked = true;
  els.stage.classList.add('is-animating');
  els.cardCurrent.style.transform = 'translate3d(0,0,0)';
  els.cardCurrent.style.opacity = '';
  if (!els.cardNext.classList.contains('is-empty')) els.cardNext.style.transform = '';
  if (!els.cardPrev.classList.contains('is-empty')) els.cardPrev.style.transform = '';
  setStamps(0, 0);
  clearTimeout(FEED.snapTimer);
  FEED.snapTimer = setTimeout(() => {
    els.stage.classList.remove('is-animating');
    els.cardCurrent.style.transform = '';
    els.cardCurrent.style.opacity = '';
    if (!els.cardNext.classList.contains('is-empty')) els.cardNext.style.transform = '';
    if (!els.cardPrev.classList.contains('is-empty')) els.cardPrev.style.transform = '';
    FEED.locked = false;
    FEED.snapTimer = null;
  }, SNAP_MS);
}

function onPointerUp(e) {
  const d = FEED.drag;
  if (!d || d.id !== e.pointerId) return;
  FEED.drag = null;
  try {
    els.stage.releasePointerCapture(e.pointerId);
  } catch {}

  const moved = Math.hypot(d.dx, d.dy);
  if (!d.axis) {
    if (moved < 8 && performance.now() - d.t0 < 420) handleCardTap(e.clientX, e.clientY);
    return;
  }

  const W = els.stage.clientWidth || 340;
  const H = els.stage.clientHeight || 600;
  const thrX = Math.min(110, W * 0.28);
  const thrY = H * 0.16;
  const fastX = Math.abs(d.vx) > 0.55 && Math.abs(d.dx) > 26;
  const fastY = Math.abs(d.vy) > 0.5 && Math.abs(d.dy) > 26;

  if (d.axis === 'x') {
    const wantLike = d.dx > 0 && (d.dx > thrX || fastX);
    const wantSkip = d.dx < 0 && (-d.dx > thrX || fastX);
    if (wantLike) {
      const res = performLikeAction('swipe');
      if (res?.changed) {
        showToast(`已喜欢「${res.name}」`, { actionLabel: '撤销', onAction: res.undo });
      }
      if (FEED.pool.length <= 1) {
        snapBackFromDrag();
        return;
      }
      dismissHint();
      startAdvanceAnimation('like', d);
    } else if (wantSkip) {
      const res = performSkipAction('swipe');
      if (res?.changed) {
        showToast(`不想吃「${res.name}」，之后会少推类似的`, { actionLabel: '撤销', onAction: res.undo });
      }
      if (FEED.pool.length <= 1) {
        snapBackFromDrag();
        return;
      }
      dismissHint();
      startAdvanceAnimation('skip', d);
    } else {
      snapBackFromDrag();
    }
  } else {
    if (d.dy < 0 && (-d.dy > thrY || (fastY && d.vy < 0))) {
      if (FEED.pool.length <= 1) {
        snapBackFromDrag();
        showToast('这个条件下只有这一道菜，换换口味试试');
        return;
      }
      dismissHint();
      startAdvanceAnimation('next', d);
    } else if (d.dy > 0 && FEED.cursor > 0 && (d.dy > thrY || (fastY && d.vy > 0))) {
      dismissHint();
      startAdvanceAnimation('prev', d);
    } else {
      snapBackFromDrag();
    }
  }
}

function onPointerCancel(e) {
  const d = FEED.drag;
  if (!d || d.id !== e.pointerId) return;
  FEED.drag = null;
  snapBackFromDrag();
}

/** 喜欢一道菜：加入想吃清单，给出爱心特效与可撤销提示 */
function likeRecipe(r, x = null, y = null) {
  if (!r) return;
  const wasFav = state.favorites.includes(r.id);
  if (!wasFav) {
    const wasDis = state.dislikes.includes(r.id);
    mutateFavorite(r.id, true);
    syncStateUI();
    vibrate(10);
    if (x !== null && y !== null) burstHeart(x, y);
    showToast(`已喜欢「${r.name}」`, {
      duration: 1800,
      actionLabel: '撤销',
      onAction: () => {
        mutateFavorite(r.id, false, { taste: false });
        if (wasDis) mutateDislike(r.id, true, { taste: false });
        syncStateUI();
      },
    });
  } else {
    if (x !== null && y !== null) burstHeart(x, y, { small: true });
    showToast(`已经喜欢过「${r.name}」啦`, { duration: 1300 });
  }
}

function handleCardTap(x, y) {
  const now = performance.now();
  const last = FEED.lastTap;
  if (last && now - last.t < TAP_DOUBLE_MS && Math.hypot(x - last.x, y - last.y) < 40) {
    FEED.lastTap = null;
    cancelTapTimer();
    const cur = currentRecipe();
    if (cur) likeRecipe(cur, x, y);
    return;
  }
  FEED.lastTap = { x, y, t: now };
  cancelTapTimer();
  FEED.tapTimer = setTimeout(() => {
    FEED.tapTimer = null;
    FEED.lastTap = null;
    if (ui.view !== 'feed' || isDialogOpen() || FEED.locked) return;
    const cur = currentRecipe();
    if (cur) openFullView(cur);
  }, TAP_DELAY);
}

/** 将当前卡片飞出并提交翻页 / 循环 */
function startAdvanceAnimation(kind, drag = null) {
  if (FEED.locked) return;
  FEED.locked = true;
  cancelTapTimer();
  els.stage.classList.add('is-animating');
  const cur = els.cardCurrent;
  const next = els.cardNext;
  const prev = els.cardPrev;
  const hasNext = !next.classList.contains('is-empty');

  if (kind === 'next') {
    cur.style.transform = 'translate3d(0, -105%, 0)';
    if (hasNext) next.style.transform = 'translate3d(0, 0, 0) scale(1)';
  } else if (kind === 'prev') {
    cur.style.transform = 'translate3d(0, 105%, 0)';
    prev.style.transform = 'translate3d(0, 0, 0) scale(1)';
  } else if (kind === 'like' || kind === 'skip') {
    const dir = kind === 'like' ? 1 : -1;
    setStamps(kind === 'like' ? 1 : 0, kind === 'skip' ? 1 : 0);
    const W = window.innerWidth;
    const flyX = drag ? dir * (W + 120) : dir * (W + 90);
    const flyY = drag && drag.axis === 'y' ? 0 : drag ? drag.dy * 0.3 : 0;
    cur.style.transform = `translate3d(${flyX}px, ${flyY}px, 0) rotate(${dir * 15}deg)`;
    cur.style.opacity = '0.12';
    if (hasNext) next.style.transform = 'translate3d(0, 0, 0) scale(1)';
  }
  clearTimeout(FEED.animTimer);
  FEED.animTimer = setTimeout(() => {
    FEED.animTimer = null;
    finishAdvance(kind);
  }, ANIM_MS);
}

function finishAdvance(kind) {
  if (kind === 'prev') {
    FEED.cursor = Math.max(0, FEED.cursor - 1);
  } else if (FEED.cursor + 1 < FEED.deck.length) {
    FEED.cursor += 1;
  } else {
    const hadPool = FEED.pool.length > 1;
    const ok = cycleDeck();
    if (ok && hadPool) showToast('这一轮刷完啦，换一批继续');
  }
  renderStack();
}

function advanceNext() {
  if (!guardFeed()) return;
  if (!currentRecipe()) return;
  cancelTapTimer();
  if (FEED.cursor + 1 >= FEED.deck.length && FEED.pool.length <= 1) {
    nudgeCard('up');
    showToast('这个条件下只有这一道菜，换换口味试试');
    return;
  }
  dismissHint();
  startAdvanceAnimation('next');
}

function advancePrev({ silent = false } = {}) {
  if (!guardFeed()) return;
  if (FEED.cursor <= 0) {
    nudgeCard('down');
    if (!silent) showToast('已经是第一道啦');
    return;
  }
  dismissHint();
  startAdvanceAnimation('prev');
}

/* ---------------------------- 想吃 / 不想吃 ---------------------------- */

function performLikeAction(via = 'swipe') {
  const cur = currentRecipe();
  if (!cur) return null;
  const wasFav = state.favorites.includes(cur.id);
  if (wasFav) return { changed: false, name: cur.name };
  const wasDis = state.dislikes.includes(cur.id);
  mutateFavorite(cur.id, true);
  syncStateUI();
  if (via === 'swipe') vibrate(8);
  const undo = () => {
    mutateFavorite(cur.id, false, { taste: false });
    if (wasDis) mutateDislike(cur.id, true, { taste: false });
    syncStateUI();
  };
  return { changed: true, name: cur.name, undo };
}

function performSkipAction(via = 'swipe') {
  const cur = currentRecipe();
  if (!cur) return null;
  const wasFav = state.favorites.includes(cur.id);
  const wasDis = state.dislikes.includes(cur.id);
  if (!wasDis) {
    mutateDislike(cur.id, true);
    syncStateUI();
  }
  if (via === 'swipe') vibrate(8);
  const undo = () => {
    if (!wasDis) {
      mutateDislike(cur.id, false, { taste: false });
      if (wasFav) mutateFavorite(cur.id, true, { taste: false });
      syncStateUI();
    }
  };
  return { changed: !wasDis, name: cur.name, wasFav, wasDis, undo };
}

function advanceLikeByKey() {
  if (!guardFeed()) return;
  const cur = currentRecipe();
  if (!cur) return;
  cancelTapTimer();
  const res = performLikeAction('key');
  if (res?.changed) {
    showToast(`已喜欢「${cur.name}」`, { actionLabel: '撤销', onAction: res.undo });
  }
  if (FEED.pool.length <= 1) {
    nudgeCard('right');
    return;
  }
  dismissHint();
  startAdvanceAnimation('like');
}

function skipCurrent() {
  if (!guardFeed()) return;
  const cur = currentRecipe();
  if (!cur) return;
  cancelTapTimer();
  const res = performSkipAction('button');
  if (res?.changed) {
    vibrate(6);
    showToast(`不想吃「${cur.name}」，之后会少推类似的`, {
      actionLabel: '撤销',
      onAction: () => {
        res.undo();
      },
    });
  }
  if (FEED.pool.length <= 1) {
    nudgeCard('left');
    if (!res?.changed) showToast('这个条件下只有这一道菜，换换口味试试');
    return;
  }
  dismissHint();
  startAdvanceAnimation('skip');
}

function decideCurrent() {
  if (!guardFeed()) return;
  const cur = currentRecipe();
  if (cur) decideRecipe(cur);
}

/* =========================================================
   想吃清单里的菜谱小卡片
   ========================================================= */

function tileCardHtml(r, mode = 'favorites') {
  const cat = catOf(r);
  const fav = state.favorites.includes(r.id);
  const tag = r.tags[0];
  const action =
    mode === 'dislikes'
      ? `<button class="tile-restore" type="button" data-restore-id="${r.id}" aria-label="恢复 ${esc(r.name)}">${icon('undo')}恢复</button>`
      : `<button class="tile-fav${fav ? ' is-on' : ''}" type="button" data-fav-id="${r.id}" aria-label="${fav ? '取消想吃' : '想吃'} ${esc(r.name)}" aria-pressed="${fav}">${icon('heart')}</button>`;
  return `<article class="tile-card" data-card-id="${r.id}">
    <button class="tile-open" type="button" data-open-id="${r.id}" aria-label="查看「${esc(r.name)}」的大图做法">
      <div class="tile-thumb" style="background-image:url('${r.lqip}')">
        <img loading="lazy" decoding="async" width="360" height="480" src="${r.thumb}" alt="">
        <span class="tile-cat"><span class="cat-dot" style="background:${cat.color}"></span>${esc(cat.name)}</span>
      </div>
      <div class="tile-body">
        <p class="tile-name">${esc(r.name)}</p>
        <div class="tile-meta"><span>${esc(Rec.formatDuration(r.time))}</span>${tag ? `<span class="meta-dot"></span><span class="tile-tag">${esc(tag)}</span>` : ''}</div>
      </div>
    </button>
    ${action}
  </article>`;
}

function markLoadedThumbs(root) {
  $$('.tile-thumb img', root).forEach((img) => {
    if (img.complete && img.naturalWidth) img.classList.add('is-loaded');
  });
}

/* =========================================================
   我的餐桌
   ========================================================= */

function emptyBlockHtml({ iconName, title, desc, actions = '' }) {
  return `<div class="empty-block">
    <div class="empty-icon">${icon(iconName)}</div>
    <h3>${esc(title)}</h3>
    <p>${esc(desc)}</p>
    ${actions ? `<div class="empty-actions">${actions}</div>` : ''}
  </div>`;
}

function renderMine() {
  if (!DATA.loaded) return;
  const nFav = state.favorites.length;
  const nDec = state.decisions.length;
  const nDis = state.dislikes.length;
  els.tabCountFav.textContent = String(nFav);
  els.tabCountDec.textContent = String(nDec);
  els.tabCountDis.textContent = String(nDis);
  $$('.mine-tab').forEach((btn) => {
    const on = btn.dataset.mineTab === ui.mineTab;
    btn.classList.toggle('is-active', on);
    btn.setAttribute('aria-selected', String(on));
  });

  // 口味画像
  const profile = Rec.buildTasteProfile({
    recipes: DATA.recipes,
    favorites: state.favorites,
    decisions: state.decisions,
    dislikes: state.dislikes,
    categories: DATA.categories,
    limit: 3,
  });
  if (profile.hasData) {
    els.tasteBody.innerHTML =
      `<span class="taste-label">最近偏爱</span>` +
      profile.items
        .map((it) =>
          it.type === 'cat'
            ? `<span class="taste-chip cat" style="--chip-color:${it.color}">${esc(it.label)}</span>`
            : `<span class="taste-chip">${esc(it.label)}</span>`,
        )
        .join('');
  } else {
    els.tasteBody.innerHTML = `<span class="taste-label">多刷几道菜、点几次 ♥ 或「就吃它」，我会慢慢记住你的口味。</span>`;
  }
  renderMineBody();
}

function renderMineBody() {
  const tab = ui.mineTab;
  let html = '';
  if (tab === 'favorites') {
    const list = state.favorites.map(byId).filter(Boolean);
    if (!list.length) {
      html = emptyBlockHtml({
        iconName: 'heart',
        title: '还没有想吃的菜',
        desc: '刷到心动的，点一下 ♥ 或双击卡片，它就会出现在这里。',
        actions: `<button class="btn btn-primary" type="button" data-goto="feed">去刷刷看 ${icon('arrow-right')}</button>`,
      });
    } else {
      html = `<div class="card-grid">${list.map((r) => tileCardHtml(r, 'favorites')).join('')}</div>`;
    }
  } else if (tab === 'decisions') {
    const list = state.decisions
      .map((d) => ({ at: d.at, r: byId(d.id) }))
      .filter((x) => x.r);
    if (!list.length) {
      html = emptyBlockHtml({
        iconName: 'calendar',
        title: '还没拍板过',
        desc: '纠结的时候，点「就吃它」或试试「手气不错」，决定会记在这里。',
        actions: `<button class="btn btn-primary" type="button" data-goto="feed">去刷菜</button><button class="btn btn-soft" type="button" data-action="lucky">${icon('dice')}手气不错</button>`,
      });
    } else {
      html = `<div class="decision-list">${list
        .map(
          ({ r, at }) => `<article class="decision-item" data-card-id="${r.id}">
            <div class="decision-thumb" style="background-image:url('${r.lqip}')"><img loading="lazy" decoding="async" src="${r.thumb}" alt=""></div>
            <div class="decision-main">
              <h3 class="decision-name">${esc(r.name)}</h3>
              <span class="decision-when">${icon('clock')}${esc(Rec.formatWhen(at))}</span>
              <div class="meta-line">${metaLineHtml(r, { showSpicy: false })}</div>
            </div>
            <button class="decision-open" type="button" data-open-id="${r.id}" aria-label="看「${esc(r.name)}」的做法">${icon('book')}<span>看做法</span></button>
          </article>`,
        )
        .join('')}</div>`;
    }
  } else {
    const list = state.dislikes.map(byId).filter(Boolean);
    if (!list.length) {
      html = emptyBlockHtml({
        iconName: 'bowl',
        title: '没有不想吃的菜',
        desc: '遇到不想要的，左滑卡片或点 ✕，我们会少推类似的；误点了也能在这里恢复。',
        actions: `<button class="btn btn-primary" type="button" data-goto="feed">去刷菜</button>`,
      });
    } else {
      html = `<div class="card-grid">${list.map((r) => tileCardHtml(r, 'dislikes')).join('')}</div>`;
    }
  }
  els.mineBody.innerHTML = html;
  markLoadedThumbs(els.mineBody);
}

function setMineTab(tab) {
  if (!['favorites', 'decisions', 'dislikes'].includes(tab)) return;
  ui.mineTab = tab;
  $$('.mine-tab').forEach((btn) => {
    const on = btn.dataset.mineTab === tab;
    btn.classList.toggle('is-active', on);
    btn.setAttribute('aria-selected', String(on));
  });
  renderMineBody();
  if (els.viewMine.scrollTop > 150) els.viewMine.scrollTo({ top: 0, behavior: REDUCED ? 'auto' : 'smooth' });
}

/* =========================================================
   调口味面板
   ========================================================= */

function openFilterDialog() {
  ui.filterDraft = {
    cats: [...state.filters.cats],
    maxTime: state.filters.maxTime,
    spicy: state.filters.spicy,
  };
  renderFilterDialog();
  if (!els.filterDialog.open) els.filterDialog.showModal();
}

function draftPoolCount() {
  return Rec.filterPool(DATA.recipes, { preset: state.preset, filters: ui.filterDraft, slot: currentSlot() }).length;
}

function renderFilterDialog() {
  const d = ui.filterDraft;
  if (!d) return;
  els.filterCats.innerHTML = DATA.categories
    .map((c) => {
      const on = d.cats.includes(c.key);
      return `<button class="filter-chip${on ? ' is-on' : ''}" type="button" aria-pressed="${on}" data-filter-cat="${c.key}"><span class="cat-dot" style="background:${c.color}"></span>${esc(c.name)}<span class="pill-count">${c.count}</span></button>`;
    })
    .join('');
  els.filterTime.innerHTML = Rec.FILTER_TIME_OPTIONS.map(
    (o) =>
      `<button class="seg-btn${d.maxTime === o.value ? ' is-on' : ''}" type="button" role="radio" aria-checked="${d.maxTime === o.value}" data-filter-time="${o.value}">${esc(o.label)}</button>`,
  ).join('');
  els.filterSpicy.innerHTML = Rec.FILTER_SPICY_OPTIONS.map(
    (o) =>
      `<button class="seg-btn${d.spicy === o.value ? ' is-on' : ''}" type="button" role="radio" aria-checked="${d.spicy === o.value}" data-filter-spicy="${o.value}">${esc(o.label)}</button>`,
  ).join('');
  const slot = currentSlot();
  const scene = state.preset === 'meal' ? `${presetLabel(state.preset)} · ${Rec.SLOT_LABELS[slot]}` : presetLabel(state.preset);
  els.filterScene.textContent = scene;
  const count = draftPoolCount();
  els.filterApply.textContent = count ? `看看这 ${count} 道` : '没有匹配的菜谱，放宽一点';
  els.filterApply.disabled = count === 0;
}

function applyFilterDialog() {
  if (!ui.filterDraft) return;
  const count = draftPoolCount();
  if (!count) return;
  state.filters = Rec.normalizeFilters(ui.filterDraft);
  scheduleSave();
  updateFilterBadge();
  els.filterDialog.close();
  rebuildDeck();
}

/* =========================================================
   就吃它
   ========================================================= */

function decideRecipe(r) {
  if (!r) return;
  cancelTapTimer();
  ui.decideRecipe = r;
  state.decisions.unshift({ id: r.id, at: Date.now() });
  if (state.decisions.length > 120) state.decisions.length = 120;
  bumpTaste(r, 1.2);
  scheduleSave();

  const slot = currentSlot();
  els.decideKicker.textContent = `${Rec.SLOT_LABELS[slot]} · 已拍板`;
  els.decideSub.textContent = `${Rec.SLOT_COPY[slot]}。`;
  els.decideThumb.style.backgroundImage = `url("${r.lqip}")`;
  els.decideThumb.innerHTML = `<img src="${esc(r.thumb)}" alt="${esc(r.name)}" draggable="false">`;
  setCatChip(els.decideCat, catOf(r));
  els.decideName.textContent = r.name;
  els.decideMeta.innerHTML = metaLineHtml(r);
  els.decideTags.innerHTML = (r.tags.length ? r.tags : []).map((t, i) => `<span class="tag-pill${i === 0 ? ' is-gold' : ''}">${esc(t)}</span>`).join('');
  updateDecideFav();
  spawnConfetti(els.decideConfetti);
  syncStateUI();
  if (!els.decideDialog.open) els.decideDialog.showModal();
}

function updateDecideFav() {
  const r = ui.decideRecipe;
  if (!r) return;
  const on = state.favorites.includes(r.id);
  els.decideFav.classList.toggle('is-on', on);
  els.decideFav.setAttribute('aria-pressed', String(on));
  els.decideFav.querySelector('span').textContent = on ? '已加入想吃清单' : '加入想吃清单';
}

/* =========================================================
   手气不错（按口味 + 时段随机抽一道）
   ========================================================= */

const LUCKY = { token: 0, recipe: null, running: false, timers: new Set() };

function clearLuckyTimers() {
  for (const t of LUCKY.timers) clearTimeout(t);
  LUCKY.timers.clear();
}

function cancelLucky() {
  LUCKY.token += 1;
  LUCKY.running = false;
  clearLuckyTimers();
  els.roulette?.classList.remove('is-spinning', 'is-settling');
  els.rouletteInfo?.classList.remove('is-settled');
}

function openLucky() {
  if (!DATA.loaded) return;
  cancelTapTimer();
  const pool = currentPool();
  if (!pool.length) {
    openFilterDialog();
    return;
  }
  ui.luckyLastTarget = null;
  if (!els.luckyDialog.open) els.luckyDialog.showModal();
  runLucky();
}

function runLucky() {
  cancelLucky();
  const token = LUCKY.token;
  const pool = currentPool();
  if (!pool.length) return;
  LUCKY.running = true;
  LUCKY.recipe = null;
  els.roulette.classList.add('is-spinning');
  els.roulette.classList.remove('is-settling');
  els.rouletteInfo.classList.remove('is-settled');
  els.luckyActions.hidden = true;
  els.luckyStatus.hidden = false;
  els.luckyStatus.textContent = '正在翻菜谱，看看手气如何…';

  const exclude = ui.luckyLastTarget ? [ui.luckyLastTarget] : [];
  const target = Rec.pickLucky(pool, recCtx({ exclude }));
  if (!target) return;
  ui.luckyLastTarget = target.id;

  const others = pool.filter((r) => r.id !== target.id);
  const frames = [];
  for (let i = 0; i < 10; i++) {
    if (!others.length) {
      frames.push(target);
      continue;
    }
    let pick = others[Math.floor(Math.random() * others.length)];
    if (frames.length && pick.id === frames[frames.length - 1].id && others.length > 1) {
      pick = others[(others.indexOf(pick) + 1) % others.length];
    }
    frames.push(pick);
  }
  frames.push(target);
  const intervals = [56, 62, 70, 80, 92, 108, 128, 154, 188, 232, 292];

  const showFrame = (i) => {
    if (token !== LUCKY.token || !els.luckyDialog.open) return;
    const r = frames[i];
    const img = els.rouletteImg;
    img.classList.remove('is-swap', 'is-error');
    void img.offsetWidth;
    img.classList.add('is-swap');
    img.onerror = () => img.classList.add('is-error');
    img.onload = () => img.classList.remove('is-error');
    img.src = r.img;
    img.alt = r.name;
    els.rouletteFrame.style.backgroundImage = `url("${r.lqip}")`;
    els.rouletteName.textContent = r.name;
    els.rouletteMeta.innerHTML = `<span class="meta-item">${esc(catOf(r).name)}</span><span class="meta-dot"></span><span class="meta-item">${esc(Rec.formatDuration(r.time))}</span>`;
    if (i < frames.length - 1) {
      const delay = intervals[Math.min(i, intervals.length - 1)];
      const t = setTimeout(() => {
        LUCKY.timers.delete(t);
        showFrame(i + 1);
      }, REDUCED ? Math.min(delay, 30) : delay);
      LUCKY.timers.add(t);
    } else {
      settleLucky(target, token);
    }
  };
  showFrame(0);
}

function settleLucky(target, token) {
  if (token !== LUCKY.token || !els.luckyDialog.open) return;
  LUCKY.running = false;
  LUCKY.recipe = target;
  els.roulette.classList.remove('is-spinning');
  els.roulette.classList.add('is-settling');
  els.rouletteFrame.style.backgroundImage = `url("${target.lqip}")`;
  els.rouletteImg.classList.remove('is-swap');
  els.rouletteImg.src = target.img;
  els.rouletteImg.alt = target.name;
  els.rouletteName.textContent = target.name;
  els.rouletteMeta.innerHTML = metaLineHtml(target);
  els.rouletteInfo.classList.add('is-settled');
  els.luckyStatus.hidden = true;
  els.luckyActions.hidden = false;
  vibrate(12);
}

/* =========================================================
   完整菜谱图片（单击卡片进入 · 单击还原 · 双击喜欢）
   ========================================================= */

const FULL = { recipe: null, tapTimer: null, lastTap: null, hintTimer: null };

function openFullView(r) {
  if (!r || document.querySelector('dialog[open]')) return;
  cancelTapTimer();
  clearTimeout(FULL.tapTimer);
  clearTimeout(FULL.hintTimer);
  FULL.tapTimer = null;
  FULL.hintTimer = null;
  FULL.lastTap = null;
  FULL.recipe = r;
  const img = els.fullViewImg;
  img.classList.remove('is-loaded', 'has-error');
  els.fullView.style.backgroundImage = `linear-gradient(rgba(8, 6, 4, 0.86), rgba(8, 6, 4, 0.92)), url("${r.lqip}")`;
  img.alt = `${r.name} 完整菜谱图片：含成品图、原料与步骤`;
  els.fullViewHint.textContent = '单击还原 · 双击喜欢';
  els.fullViewHint.classList.remove('is-hidden');
  img.onload = () => img.classList.add('is-loaded');
  img.onerror = () => {
    img.classList.add('has-error');
    els.fullViewHint.textContent = '图片加载失败，请联网后再试';
    els.fullViewHint.classList.remove('is-hidden');
  };
  img.src = r.img;
  if (img.complete && img.naturalWidth) img.classList.add('is-loaded');
  els.fullView.setAttribute('aria-label', `${r.name} 完整菜谱图片`);
  els.fullView.hidden = false;
  FULL.hintTimer = setTimeout(() => els.fullViewHint.classList.add('is-hidden'), 2800);
}

function closeFullView() {
  if (!FULL.recipe) {
    els.fullView.hidden = true;
    return;
  }
  FULL.recipe = null;
  clearTimeout(FULL.tapTimer);
  clearTimeout(FULL.hintTimer);
  FULL.tapTimer = null;
  FULL.hintTimer = null;
  FULL.lastTap = null;
  els.fullView.hidden = true;
  els.fullView.style.backgroundImage = '';
  els.fullViewImg.removeAttribute('src');
}

function onFullViewClick(e) {
  if (!FULL.recipe) return;
  const now = performance.now();
  const last = FULL.lastTap;
  if (last && now - last.t < TAP_DOUBLE_MS && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 44) {
    FULL.lastTap = null;
    clearTimeout(FULL.tapTimer);
    FULL.tapTimer = null;
    likeRecipe(FULL.recipe, e.clientX, e.clientY);
    return;
  }
  FULL.lastTap = { x: e.clientX, y: e.clientY, t: now };
  clearTimeout(FULL.tapTimer);
  FULL.tapTimer = setTimeout(() => {
    FULL.tapTimer = null;
    FULL.lastTap = null;
    closeFullView();
  }, TAP_DELAY);
}

/* =========================================================
   Service Worker 与静默离线预取
   ========================================================= */

function swTarget() {
  return SW.reg?.active || navigator.serviceWorker?.controller || null;
}

function schedulePrefetch(delay = 1200) {
  if (!SW.supported || !navigator.onLine) return;
  clearTimeout(SW.prefetchTimer);
  SW.prefetchTimer = setTimeout(() => {
    const target = swTarget();
    if (!target || !navigator.onLine) return;
    try {
      target.postMessage({ type: 'PREFETCH' });
    } catch {
      /* ignore */
    }
  }, delay);
}

async function initOffline() {
  if (!SW.supported) return;
  try {
    const reg = await navigator.serviceWorker.register('./sw.js', { scope: './' });
    SW.reg = reg;
    await navigator.serviceWorker.ready;
    if (navigator.onLine) schedulePrefetch(1500);
  } catch (err) {
    console.warn('[sw] 注册失败', err);
    SW.supported = false;
  }
}

function onConnectivityChange() {
  if (navigator.onLine && SW.supported) schedulePrefetch(500);
}

/* =========================================================
   视图切换与全局事件
   ========================================================= */

function setView(view) {
  if (!['feed', 'mine'].includes(view)) view = 'feed';
  const changed = ui.view !== view;
  ui.view = view;
  document.body.dataset.view = view;
  els.app.dataset.view = view;
  for (const v of ['feed', 'mine']) {
    els[`view-${v}`]?.classList.toggle('is-active', v === view);
  }
  cancelTapTimer();
  if (view === 'feed') {
    renderPresetStrip();
    updateFeedChrome();
  } else if (view === 'mine') {
    renderMine();
  }
  if (changed) {
    hideToast();
  }
}

function toggleFavoriteEverywhere(id, sourceBtn = null) {
  const r = byId(id);
  if (!r) return;
  const wasFav = state.favorites.includes(id);
  if (wasFav) {
    mutateFavorite(id, false);
    syncStateUI();
    if (sourceBtn) sourceBtn.classList.remove('is-pop');
    showToast(`已把「${r.name}」移出想吃清单`);
  } else {
    mutateFavorite(id, true);
    const btn = sourceBtn || $(`[data-fav-id="${id}"]`);
    if (btn) {
      btn.classList.remove('is-pop');
      void btn.offsetWidth;
      btn.classList.add('is-pop');
    }
    syncStateUI();
    vibrate(8);
    showToast(`已喜欢「${r.name}」`);
  }
}

function onDocumentClick(e) {
  const t = e.target instanceof Element ? e.target : null;
  if (!t) return;

  // 关闭对话框按钮
  const closer = t.closest('[data-close-dialog]');
  if (closer) {
    closer.closest('dialog')?.close();
    return;
  }
  // 场景预设条：点选场景；再次点击当前场景 = 取消，回到「随便刷刷」
  const presetBtn = t.closest('[data-preset]');
  if (presetBtn) {
    const key = presetBtn.dataset.preset;
    const cancelling = state.preset === key;
    state.preset = cancelling ? 'all' : key;
    scheduleSave();
    rebuildDeck();
    renderPresetStrip(true);
    dismissHint();
    if (cancelling) showToast('已取消场景，回到「随便刷刷」', { duration: 1600 });
    return;
  }
  if (t.closest('[data-action="lucky"]')) {
    openLucky();
    return;
  }

  // 卡片上的收藏 / 恢复 / 打开
  const favBtn = t.closest('[data-fav-id]');
  if (favBtn) {
    toggleFavoriteEverywhere(Number(favBtn.dataset.favId), favBtn);
    return;
  }
  const restoreBtn = t.closest('[data-restore-id]');
  if (restoreBtn) {
    const id = Number(restoreBtn.dataset.restoreId);
    const r = byId(id);
    if (r) {
      mutateDislike(id, false);
      syncStateUI();
      showToast(`已恢复「${r.name}」，之后仍可能刷到`);
    }
    return;
  }
  const openBtn = t.closest('[data-open-id]');
  if (openBtn) {
    const r = byId(Number(openBtn.dataset.openId));
    if (r) openFullView(r);
    return;
  }
  if (t.closest('[data-goto="feed"]')) {
    setView('feed');
    return;
  }

  // 我的：标签页
  const mineTab = t.closest('[data-mine-tab]');
  if (mineTab) {
    setMineTab(mineTab.dataset.mineTab);
    return;
  }

  // 调口味面板
  const fCat = t.closest('[data-filter-cat]');
  if (fCat && ui.filterDraft) {
    const key = fCat.dataset.filterCat;
    const arr = ui.filterDraft.cats;
    const i = arr.indexOf(key);
    if (i >= 0) arr.splice(i, 1);
    else arr.push(key);
    renderFilterDialog();
    return;
  }
  const fTime = t.closest('[data-filter-time]');
  if (fTime && ui.filterDraft) {
    ui.filterDraft.maxTime = Number(fTime.dataset.filterTime);
    renderFilterDialog();
    return;
  }
  const fSpicy = t.closest('[data-filter-spicy]');
  if (fSpicy && ui.filterDraft) {
    ui.filterDraft.spicy = fSpicy.dataset.filterSpicy;
    renderFilterDialog();
    return;
  }
  if (t.closest('#filterReset')) {
    ui.filterDraft = FILTER_DEFAULT();
    renderFilterDialog();
    return;
  }
  if (t.closest('#filterApply')) {
    applyFilterDialog();
    return;
  }
}

function bindEvents() {
  document.addEventListener('click', onDocumentClick);

  // 底部操作栏
  els.goMineBtn?.addEventListener('click', () => setView('mine'));
  els.mineBackBtn?.addEventListener('click', () => setView('feed'));
  els.luckyBtn.addEventListener('click', openLucky);
  els.filterBtn.addEventListener('click', openFilterDialog);
  els.barDecide?.addEventListener('click', decideCurrent);
  els.fullView?.addEventListener('click', onFullViewClick);
  els.feedEmptyReset?.addEventListener('click', () => {
    state.preset = 'all';
    state.filters = FILTER_DEFAULT();
    scheduleSave();
    updateFilterBadge();
    renderPresetStrip();
    rebuildDeck();
    showToast('已恢复全部菜谱');
  });
  els.feedEmptyFilter?.addEventListener('click', openFilterDialog);

  // 卡片手势
  els.stage.addEventListener('pointerdown', onPointerDown);
  els.stage.addEventListener('pointermove', onPointerMove);
  els.stage.addEventListener('pointerup', onPointerUp);
  els.stage.addEventListener('pointercancel', onPointerCancel);
  els.stage.addEventListener('dragstart', (e) => e.preventDefault());

  // 滚轮翻页
  els['view-feed'].addEventListener(
    'wheel',
    (e) => {
      if (ui.view !== 'feed' || isDialogOpen()) return;
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      if (e.target instanceof Element && e.target.closest('.preset-strip') && Math.abs(e.deltaX) > 0) return;
      const unit = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? 400 : 1;
      const dy = e.deltaY * unit;
      if (Math.abs(dy) < 3) return;
      e.preventDefault();
      if (FEED.locked) return;
      const now = performance.now();
      if (now < FEED.wheelBlockUntil) return;
      FEED.wheelAccum += dy;
      clearTimeout(FEED.wheelTimer);
      FEED.wheelTimer = setTimeout(() => {
        FEED.wheelAccum = 0;
      }, 200);
      if (Math.abs(FEED.wheelAccum) >= 38) {
        const dir = FEED.wheelAccum > 0 ? 'next' : 'prev';
        FEED.wheelAccum = 0;
        FEED.wheelBlockUntil = now + 520;
        cancelTapTimer();
        if (dir === 'next') advanceNext();
        else advancePrev();
      }
    },
    { passive: false },
  );

  // 我的
  els.resetDataBtn.addEventListener('click', () => {
    openConfirm({
      title: '重置口味数据？',
      desc: '会清空想吃清单、最近决定、不想吃记录与口味偏好，但不会删除已经缓存好的离线菜谱。此操作无法撤销。',
      okText: '确认重置',
      onConfirm: () => {
        state.favorites = [];
        state.dislikes = [];
        state.decisions = [];
        state.seen = {};
        state.taste = { cats: {}, tags: {} };
        scheduleSave();
        rebuildDeck();
        syncStateUI();
        renderMine();
        showToast('口味数据已重置，一切从头开始');
      },
    });
  });

  // 对话框：点击空白关闭
  for (const dlg of [els.filterDialog, els.decideDialog, els.luckyDialog, els.confirmDialog]) {
    dlg.addEventListener('click', (e) => {
      if (e.target === dlg) dlg.close();
    });
  }
  els.luckyDialog.addEventListener('close', cancelLucky);
  els.confirmDialog.addEventListener('close', () => {
    confirmCb = null;
  });

  // 就吃它
  els.decideCook.addEventListener('click', () => {
    const r = ui.decideRecipe;
    els.decideDialog.close();
    if (r) openFullView(r);
  });
  els.decideLater.addEventListener('click', () => els.decideDialog.close());
  els.decideFav.addEventListener('click', () => {
    const r = ui.decideRecipe;
    if (!r) return;
    const wasFav = state.favorites.includes(r.id);
    mutateFavorite(r.id, !wasFav);
    updateDecideFav();
    syncStateUI();
  });

  // 手气不错
  els.luckyAgain.addEventListener('click', runLucky);
  els.luckyBack.addEventListener('click', () => els.luckyDialog.close());
  els.luckyDecide.addEventListener('click', () => {
    const r = LUCKY.recipe;
    if (!r) return;
    els.luckyDialog.close();
    decideRecipe(r);
  });

  // 确认弹窗
  els.confirmCancel.addEventListener('click', () => els.confirmDialog.close());
  els.confirmOk.addEventListener('click', () => {
    const cb = confirmCb;
    confirmCb = null;
    els.confirmDialog.close();
    cb?.();
  });

  // 轻提示操作
  els.toastAction.addEventListener('click', () => {
    const cb = toastActionCb;
    hideToast();
    cb?.();
  });

  // 图片加载渐显（覆盖想吃清单里的缩略图）
  document.addEventListener(
    'load',
    (e) => {
      const t = e.target;
      if (t instanceof HTMLImageElement && t.closest('.tile-thumb')) t.classList.add('is-loaded');
    },
    true,
  );

  // 启动重试
  els.bootRetry.addEventListener('click', () => location.reload());

  // 键盘快捷键
  document.addEventListener('keydown', onKeyDown);

  // 网络恢复后继续未完成的离线预取
  window.addEventListener('online', onConnectivityChange);

  // 页面隐藏时落盘
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushSave();
  });
  window.addEventListener('pagehide', flushSave);
}

function onKeyDown(e) {
  if (e.defaultPrevented) return;
  // 完整图片模式：Esc 还原；其它按键不穿透到卡片
  if (FULL.recipe) {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeFullView();
    }
    return;
  }
  if (document.querySelector('dialog[open]')) return; // 对话框内由各自控件处理
  if (ui.view === 'mine') {
    if (e.key === 'Escape') setView('feed');
    return;
  }
  if (ui.view !== 'feed') return;
  const t = e.target;
  const interactive =
    t instanceof Element && (t.closest('input, textarea, select, button, a, [contenteditable="true"]') !== null);
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  switch (e.key) {
    case 'ArrowDown':
    case 'PageDown':
    case 'j':
    case 'J':
      e.preventDefault();
      advanceNext();
      break;
    case 'ArrowUp':
    case 'PageUp':
    case 'k':
    case 'K':
      e.preventDefault();
      advancePrev();
      break;
    case 'ArrowRight':
    case 'l':
    case 'L':
      e.preventDefault();
      advanceLikeByKey();
      break;
    case 'ArrowLeft':
    case 'h':
    case 'H':
      e.preventDefault();
      skipCurrent();
      break;
    case 'Enter':
      if (interactive) return;
      e.preventDefault();
      decideCurrent();
      break;
    case ' ':
      if (interactive) return;
      e.preventDefault();
      advanceNext();
      break;
    case 'f':
    case 'F':
      if (interactive) return;
      openFullView(currentRecipe());
      break;
    case 'r':
    case 'R':
      if (interactive) return;
      openLucky();
      break;
    default:
      break;
  }
}

/* =========================================================
   确认弹窗
   ========================================================= */

function openConfirm({ title, desc, okText = '确认', onConfirm = null }) {
  confirmCb = onConfirm;
  els.confirmTitle.textContent = title;
  els.confirmDesc.textContent = desc;
  els.confirmOk.textContent = okText;
  if (!els.confirmDialog.open) els.confirmDialog.showModal();
}

/* =========================================================
   启动
   ========================================================= */

function cacheEls() {
  $$('[id]').forEach((el) => {
    els[el.id] = el;
  });
  els.viewFeed = els['view-feed'];
  els.viewMine = els['view-mine'];
}

function showBootError(message) {
  if (!els.boot) return;
  els.boot.classList.remove('is-done');
  els.bootMsg.textContent = message;
  els.bootRetry.hidden = false;
}

async function init() {
  cacheEls();
  bindEvents();

  try {
    const res = await fetch('./data/recipes.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    ingestData(json);
  } catch (err) {
    console.error('[boot] 菜谱数据加载失败', err);
    showBootError('菜谱没有端上来。请确认已通过本地服务器打开（运行 npm start 后访问提示的地址），然后重试。');
    return;
  }

  loadState();
  renderPresetStrip();
  updateFilterBadge();
  rebuildDeck();

  const qv = new URLSearchParams(location.search).get('view');
  if (qv === 'mine') {
    // 强制 setView 进入对应视图
    ui.view = '';
    setView('mine');
  } else {
    setView('feed');
  }

  initOffline();

  requestAnimationFrame(() => {
    els.boot.classList.add('is-done');
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init, { once: true });
} else {
  init();
}
