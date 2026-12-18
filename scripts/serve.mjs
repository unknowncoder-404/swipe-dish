#!/usr/bin/env node
/**
 * 零依赖本地静态服务器（用于预览 / 测试 dist/）。
 * 用法：node scripts/serve.mjs [目录=dist] [--port 4173] [--host 127.0.0.1]
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
let dirArg = 'dist';
let port = Number(process.env.PORT || 4173);
let host = process.env.HOST || '127.0.0.1';
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--port' || a === '-p') port = Number(args[++i]);
  else if (a === '--host') host = args[++i];
  else if (!a.startsWith('-')) dirArg = a;
}
const root = path.resolve(ROOT, dirArg);
if (!fs.existsSync(root)) {
  console.error(`[serve] 目录不存在：${root}，请先运行 npm run build`);
  process.exit(1);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

const server = http.createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' });
    res.end('Method Not Allowed');
    return;
  }
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    res.writeHead(400);
    res.end('Bad Request');
    return;
  }
  if (pathname.endsWith('/')) pathname += 'index.html';
  const filePath = path.resolve(root, '.' + pathname);
  if (filePath !== root && !filePath.startsWith(root + path.sep)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 Not Found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': ext === '.webp' ? 'public, max-age=3600' : 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    };
    res.writeHead(200, headers);
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(filePath).pipe(res);
  });
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`[serve] 端口 ${port} 已被占用，请用 --port 指定其他端口，例如：npm start -- --port 4180`);
  } else {
    console.error('[serve] 启动失败：', err.message);
  }
  process.exit(1);
});

server.listen(port, host, () => {
  console.log(`\n  刷菜 · 本地预览\n  ➜  http://localhost:${port}/\n  按 Ctrl+C 停止\n`);
  if (host === '0.0.0.0') {
    console.log('  （已监听 0.0.0.0，同一局域网设备可通过本机 IP 访问；手机安装 / 离线缓存需 HTTPS 或 localhost）\n');
  }
});
