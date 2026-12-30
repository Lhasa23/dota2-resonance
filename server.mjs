#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.join(rootDir, 'dist');
const host = process.env.HOST?.trim() || '127.0.0.1';
const port = Number(process.env.PORT || 4173);
const shouldOpen = process.argv.includes('--open');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.gz': 'application/gzip',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

function securityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
}

function sendText(res, status, message) {
  const body = `${message}\n`;
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function resolveFile(pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return { error: 400 };
  }
  if (decoded.includes('\0')) return { error: 400 };

  let relativePath = decoded.replace(/^\/+/, '');
  if (relativePath.endsWith('/')) relativePath += 'index.html';
  const candidate = path.resolve(distDir, relativePath);
  const distPrefix = distDir.endsWith(path.sep) ? distDir : `${distDir}${path.sep}`;
  if (candidate !== distDir && !candidate.startsWith(distPrefix)) {
    return { error: 403 };
  }

  let info;
  try {
    info = await stat(candidate);
  } catch {
    if (path.extname(relativePath) === '') {
      // Single-page app fallback for extension-less routes.
      return resolveFile('/index.html');
    }
    return { error: 404 };
  }
  if (info.isDirectory()) {
    return resolveFile(`${pathname.replace(/\/?$/, '/')}index.html`);
  }
  return { filePath: candidate, info };
}

if (!(await stat(path.join(distDir, 'index.html')).catch(() => null))) {
  console.error(
    '未找到 dist/index.html。请先执行 npm install 和 npm run build，或直接运行 start.bat。',
  );
  process.exit(1);
}

const server = createServer(async (request, response) => {
  securityHeaders(response);
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.setHeader('Allow', 'GET, HEAD');
    sendText(response, 405, 'Method Not Allowed');
    return;
  }

  let pathname = '/';
  try {
    pathname = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
  } catch {
    sendText(response, 400, 'Bad Request');
    return;
  }

  const resolved = await resolveFile(pathname);
  if (resolved.error) {
    const messages = { 400: 'Bad Request', 403: 'Forbidden', 404: 'Not Found' };
    sendText(response, resolved.error, messages[resolved.error] ?? 'Error');
    return;
  }

  const { filePath, info } = resolved;
  const extension = path.extname(filePath).toLowerCase();
  const isHashedAsset = filePath.includes(`${path.sep}assets${path.sep}`);
  response.setHeader('Content-Type', MIME[extension] ?? 'application/octet-stream');
  response.setHeader('Content-Length', info.size);
  response.setHeader('Last-Modified', info.mtime.toUTCString());
  response.setHeader(
    'Cache-Control',
    isHashedAsset ? 'public, max-age=31536000, immutable' : 'no-cache',
  );
  if (request.method === 'HEAD') {
    response.writeHead(200);
    response.end();
    return;
  }
  response.writeHead(200);
  const stream = createReadStream(filePath);
  stream.on('error', () => {
    response.destroy();
  });
  stream.pipe(response);
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`端口 ${port} 已被占用。应用可能已经在运行；也可以设置 PORT=4180 后再启动。`);
  } else {
    console.error('本地服务启动失败：', error.message);
  }
  process.exit(1);
});

server.listen(port, host, () => {
  const displayHost = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
  const url = `http://${displayHost}:${port}/`;
  console.log(`\n遗迹回响已启动：${url}`);
  console.log('请使用最新版 Chrome 或 Edge 打开。关闭此窗口或按 Ctrl+C 可停止服务。\n');
  if (shouldOpen) {
    try {
      if (process.platform === 'win32') {
        spawn('cmd', ['/c', 'start', '', url], {
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
        }).unref();
      } else if (process.platform === 'darwin') {
        spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
      } else {
        spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
      }
    } catch {
      console.log(`无法自动打开浏览器，请手动访问 ${url}`);
    }
  }
});

const shutdown = () => {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
