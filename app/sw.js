/*
 * 刷菜 Service Worker
 * - 预缓存应用外壳与菜谱元数据，离线也能打开
 * - 媒体资源（1080w 卡片 + 缩略图）运行时缓存，并在后台按菜谱逐道预取
 * - 升级版本时只需修改 VERSION，旧缓存会在 activate 时清理
 */
/* 构建时会自动把下面两个版本号替换为内容哈希；更新资源后无需手动维护缓存版本 */
const SHELL_VERSION = '__SHELL_VERSION__';
const MEDIA_VERSION = '__MEDIA_VERSION__';
const SHELL_CACHE = `shuacai-shell-${SHELL_VERSION}`;
const MEDIA_CACHE = `shuacai-media-${MEDIA_VERSION}`;

const SHELL_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './js/app.js',
  './js/recommend.js',
  './data/recipes.json',
  './manifest.webmanifest',
  './icons/favicon.svg',
  './icons/favicon-32.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
];

let prefetchPromise = null;
let progress = { done: 0, total: 0, running: false };

const absUrl = (p) => new URL(p, self.registration.scope).href;

/* ------------------------------ 生命周期 ------------------------------ */

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      const urls = SHELL_ASSETS.map(absUrl);
      await cache.addAll(urls.map((u) => new Request(u, { cache: 'reload' })));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([SHELL_CACHE, MEDIA_CACHE]);
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((k) => (k.startsWith('shuacai-shell-') || k.startsWith('shuacai-media-')) && !keep.has(k))
          .map((k) => caches.delete(k)),
      );
      await self.clients.claim();
    })(),
  );
});

/* ------------------------------ 请求拦截 ------------------------------ */

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.href.startsWith('chrome-extension://')) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const shell = await caches.open(SHELL_CACHE);
        const cached = await shell.match(absUrl('./index.html'));
        if (cached) return cached;
        try {
          return await fetch(req);
        } catch (err) {
          return new Response('<h1>刷菜暂时无法打开</h1>', {
            status: 503,
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
          });
        }
      })(),
    );
    return;
  }

  event.respondWith(
    (async () => {
      const cached = await caches.match(req);
      if (cached) return cached;
      try {
        const res = await fetch(req);
        if (res && res.status === 200 && res.type === 'basic') {
          const isMedia = url.pathname.includes('/assets/cards/') || url.pathname.includes('/assets/thumbs/');
          const cacheName = isMedia ? MEDIA_CACHE : SHELL_CACHE;
          const cache = await caches.open(cacheName);
          await cache.put(req, res.clone());
        }
        return res;
      } catch (err) {
        if (req.headers.get('accept')?.includes('text/html')) {
          const shell = await caches.open(SHELL_CACHE);
          const fallback = await shell.match(absUrl('./index.html'));
          if (fallback) return fallback;
        }
        return new Response('', { status: 504, statusText: 'Offline' });
      }
    })(),
  );
});

/* ------------------------------ 菜谱媒体预取 ------------------------------ */

async function getRecipes() {
  try {
    const cache = await caches.open(SHELL_CACHE);
    let res = await cache.match(absUrl('./data/recipes.json'));
    if (!res) {
      res = await fetch(absUrl('./data/recipes.json'), { cache: 'no-cache' });
      if (res.ok) await cache.put(absUrl('./data/recipes.json'), res.clone());
    }
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data.recipes) ? data.recipes : [];
  } catch {
    return [];
  }
}

async function computeStatus() {
  const recipes = await getRecipes();
  const total = recipes.length;
  if (!total) return { done: 0, total: 0, running: Boolean(prefetchPromise) };
  const cache = await caches.open(MEDIA_CACHE);
  let done = 0;
  await Promise.all(
    recipes.map(async (r) => {
      const [a, b] = await Promise.all([cache.match(absUrl(r.img)), cache.match(absUrl(r.thumb))]);
      if (a && b) done++;
    }),
  );
  return { done, total, running: Boolean(prefetchPromise) };
}

async function fetchAndCache(url, cache) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url);
      if (!res || !res.ok) throw new Error(`HTTP ${res && res.status}`);
      await cache.put(url, res.clone());
      return true;
    } catch (err) {
      if (attempt === 0) await new Promise((r) => setTimeout(r, 250));
    }
  }
  return false;
}

async function broadcastProgress() {
  try {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const msg = { type: 'MEDIA_PROGRESS', ...progress };
    for (const client of clients) client.postMessage(msg);
  } catch {
    /* ignore */
  }
}

function startPrefetch() {
  if (prefetchPromise) return prefetchPromise;
  prefetchPromise = (async () => {
    try {
      const recipes = await getRecipes();
      const total = recipes.length;
      if (!total) {
        progress = { done: 0, total: 0, running: false };
        await broadcastProgress();
        return;
      }
      const cache = await caches.open(MEDIA_CACHE);
      const checks = await Promise.all(
        recipes.map(async (r) => {
          const cardUrl = absUrl(r.img);
          const thumbUrl = absUrl(r.thumb);
          const [a, b] = await Promise.all([cache.match(cardUrl), cache.match(thumbUrl)]);
          if (a && b) return { complete: true };
          const need = [];
          if (!a) need.push(cardUrl);
          if (!b) need.push(thumbUrl);
          return { complete: false, need };
        }),
      );
      let done = 0;
      const missing = [];
      for (const c of checks) {
        if (c.complete) done++;
        else missing.push(c);
      }
      progress = { done, total, running: missing.length > 0 };
      await broadcastProgress();
      if (!missing.length) return;

      let next = 0;
      let aborted = false;
      let sinceBroadcast = 0;
      const worker = async () => {
        while (!aborted) {
          const idx = next++;
          if (idx >= missing.length) break;
          const job = missing[idx];
          let ok = true;
          for (const url of job.need) {
            const saved = await fetchAndCache(url, cache);
            if (!saved) {
              ok = false;
              if (self.navigator && self.navigator.onLine === false) aborted = true;
              break;
            }
          }
          if (ok) done++;
          progress = { done, total, running: true };
          sinceBroadcast++;
          if (sinceBroadcast >= 2 || done >= total) {
            sinceBroadcast = 0;
            await broadcastProgress();
          }
        }
      };
      await Promise.all([worker(), worker(), worker(), worker()]);
      progress = { done, total, running: false };
      await broadcastProgress();
    } catch (err) {
      progress = { ...progress, running: false };
      await broadcastProgress();
    } finally {
      prefetchPromise = null;
    }
  })();
  return prefetchPromise;
}

/* ------------------------------ 消息通道 ------------------------------ */

self.addEventListener('message', (event) => {
  const data = event.data || {};
  const port = event.ports && event.ports[0];

  const reply = (msg) => {
    if (port) {
      try {
        port.postMessage(msg);
      } catch {
        /* ignore */
      }
    }
  };

  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }

  if (data.type === 'CACHE_STATUS') {
    event.waitUntil(
      (async () => {
        if (prefetchPromise && progress.total) {
          reply({ type: 'CACHE_STATUS', ...progress, running: true });
          return;
        }
        const st = await computeStatus();
        reply({ type: 'CACHE_STATUS', ...st });
      })(),
    );
    return;
  }

  if (data.type === 'PREFETCH') {
    event.waitUntil(startPrefetch());
    event.waitUntil(
      (async () => {
        // 立即给调用方一个快照，真正的进度通过 broadcastProgress 推送
        const snap = progress.total
          ? { ...progress, running: true }
          : { ...(await computeStatus()), running: true };
        progress = snap;
        reply({ type: 'MEDIA_PROGRESS', ...snap });
      })(),
    );
  }
});
