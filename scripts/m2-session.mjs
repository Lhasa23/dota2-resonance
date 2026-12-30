import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { resolveBrowserPath } from './browser.mjs';

const argv = process.argv.slice(2);
const hasFlag = (flag) => argv.includes(flag);
const argValue = (name, fallback) => {
  const prefix = `--${name}=`;
  const match = argv.find((value) => value.startsWith(prefix));
  return match ? match.slice(prefix.length) : fallback;
};

const demo = hasFlag('--demo');
const headless = hasFlag('--headless') || process.env.M2_HEADLESS === '1';
const requestedSeconds = Number(argValue('seconds', demo ? '25' : '0'));
const seconds =
  Number.isFinite(requestedSeconds) && requestedSeconds > 0 ? requestedSeconds : demo ? 25 : 0;
const port = Number(argValue('port', process.env.M2_PORT ?? '4182'));
const appUrlArg = process.env.APP_URL;
const baseUrl = (appUrlArg ?? `http://127.0.0.1:${port}`).replace(/\/+$/, '');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const outDir = path.resolve('artifacts/m2', `${demo ? 'smoke-demo' : 'session'}-${stamp}`);
const eventsPath = path.join(outDir, 'events.jsonl');
const summaryPath = path.join(outDir, 'summary.json');

if (hasFlag('--help')) {
  console.log(
    [
      '用法：npm run m2:session -- [选项]',
      '  默认打开有界面的 Chrome/Edge，供你手动捕获 Dota 2 窗口；按 Ctrl+C 结束并写出 summary.json。',
      '  --seconds=1800  定时结束（默认 0 表示不自动结束）',
      '  --port=4182     脚本自动启动的本地服务端口（也可用 APP_URL 复用已有服务）',
      '  --demo          自动进入合成演示，仅用于烟雾验证采集脚本，不能作为实机结论',
      '  --headless      无头运行（只建议配合 --demo 做脚本烟雾测试）',
      '  --help          显示本帮助',
    ].join('\n'),
  );
  process.exit(0);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const round = (value, digits = 2) =>
  value === null || value === undefined ? null : Number(value.toFixed(digits));

function describe(values) {
  const sorted = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (sorted.length === 0) {
    return { count: 0, min: null, p50: null, p95: null, max: null, mean: null };
  }
  const quantile = (q) => {
    const position = (sorted.length - 1) * q;
    const lower = Math.floor(position);
    const upper = Math.ceil(position);
    return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
  };
  return {
    count: sorted.length,
    min: round(sorted[0]),
    p50: round(quantile(0.5)),
    p95: round(quantile(0.95)),
    max: round(sorted[sorted.length - 1]),
    mean: round(sorted.reduce((sum, value) => sum + value, 0) / sorted.length),
  };
}

async function reachable(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(1200) });
    return response.ok;
  } catch {
    return false;
  }
}

if (!appUrlArg) {
  if (!existsSync(path.resolve('dist/index.html'))) {
    console.error('未找到 dist/index.html。请先执行 npm run build，再运行本采集脚本。');
    process.exit(1);
  }
}

let serverProcess = null;
if (!(await reachable(baseUrl))) {
  if (appUrlArg) {
    console.error(`无法访问 APP_URL=${baseUrl}。请确认服务已启动。`);
    process.exit(1);
  }
  serverProcess = spawn(process.execPath, ['server.mjs'], {
    cwd: process.cwd(),
    env: { ...process.env, HOST: '127.0.0.1', PORT: String(port) },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  serverProcess.stderr.on('data', (chunk) => process.stderr.write(`[server] ${chunk}`));
  const startedAt = Date.now();
  while (Date.now() - startedAt < 15000 && !(await reachable(baseUrl))) {
    await sleep(250);
  }
  if (!(await reachable(baseUrl))) {
    console.error(`本地服务未能在 15 秒内启动：${baseUrl}`);
    serverProcess.kill();
    process.exit(1);
  }
}

await mkdir(outDir, { recursive: true });

const browser = await chromium.launch({
  executablePath: resolveBrowserPath(),
  headless,
  args: ['--autoplay-policy=no-user-gesture-required'],
});
const context = await browser.newContext({
  viewport: headless ? { width: 1440, height: 900 } : null,
  colorScheme: 'light',
  locale: 'zh-CN',
});

await context.addInitScript(() => {
  const state = {
    events: [],
    seenToasts: new WeakSet(),
    lastSignature: '',
  };
  window.__m2Recorder = state;
  const push = (event) => {
    state.events.push({ t: Date.now(), ...event });
    if (state.events.length > 60000) state.events.splice(0, state.events.length - 60000);
  };
  window.addEventListener('resonance:diagnostic', (event) => {
    push({ kind: 'diagnostic', diagnostic: event.detail });
  });

  const text = (selector) =>
    document.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const snapshot = () => {
    const video = document.querySelector('.capture-video');
    const stream = video?.srcObject;
    const track = stream?.getVideoTracks?.()[0] ?? null;
    const pipWindow = window.documentPictureInPicture?.window ?? null;
    return {
      mode: text('.mode-badge') || null,
      clock: text('[data-testid="game-clock"]'),
      ocrMessage: text('[data-testid="ocr-message"]'),
      ocrVolatile: text('[data-testid="ocr-volatile"]'),
      toastCount: document.querySelectorAll('.toast').length,
      hidden: document.hidden,
      visibility: document.visibilityState,
      hasFocus: document.hasFocus(),
      pipOpen: Boolean(pipWindow),
      pipFlashOn: Boolean(
        pipWindow?.document.getElementById('pip-flash')?.classList.contains('is-on'),
      ),
      pipClock: pipWindow?.document.getElementById('pip-clock')?.textContent ?? null,
      videoReadyState: video?.readyState ?? null,
      videoWidth: video?.videoWidth ?? 0,
      videoHeight: video?.videoHeight ?? 0,
      trackState: track?.readyState ?? null,
      trackLabel: track?.label ?? null,
      page: `${location.pathname}${location.search}`,
      title: document.title,
    };
  };
  const scanState = () => {
    if (!document.documentElement) return;
    const current = snapshot();
    const signature = JSON.stringify(current);
    if (signature === state.lastSignature) return;
    state.lastSignature = signature;
    push({ kind: 'state', state: current });
  };
  const scanToasts = () => {
    document.querySelectorAll('.toast').forEach((element) => {
      if (state.seenToasts.has(element)) return;
      state.seenToasts.add(element);
      const meta =
        element.querySelector('.toast-meta')?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
      const title =
        element.querySelector('.toast-copy strong')?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
      const hint =
        element.querySelector('.toast-copy p')?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
      const clock = text('[data-testid="game-clock"]');
      const leadMatch = meta.match(/提前\s*(\d+)\s*秒/);
      const remainingMatch = title.match(/^(\d+)\s*秒后/);
      const lead = leadMatch ? Number(leadMatch[1]) : meta.includes('事件时刻') ? 0 : null;
      const remaining = remainingMatch
        ? Number(remainingMatch[1])
        : title.startsWith('现在')
          ? 0
          : null;
      const latencySeconds =
        lead !== null && remaining !== null ? Math.max(0, lead - remaining) : null;
      push({
        kind: 'toast',
        meta,
        title,
        hint,
        clock,
        lead,
        remaining,
        latencySeconds,
        state: snapshot(),
      });
    });
  };
  const scan = () => {
    scanState();
    scanToasts();
  };
  const install = () => {
    new MutationObserver(scan).observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    setInterval(scan, 500);
    scan();
  };
  if (document.documentElement) install();
  else document.addEventListener('DOMContentLoaded', install, { once: true });
  window.__m2Drain = () => {
    const drained = state.events;
    state.events = [];
    return drained;
  };
});

const page = await context.newPage();
const cdp = await context.newCDPSession(page);
await cdp.send('Performance.enable');
await page.goto(baseUrl, { waitUntil: 'networkidle' });

if (demo) {
  await page.getByRole('button', { name: /合成演示/ }).click();
  await page.waitForSelector('.dashboard-shell');
}

const startedAt = Date.now();
const startedIso = new Date(startedAt).toISOString();
const endAt = seconds > 0 ? startedAt + seconds * 1000 : Number.POSITIVE_INFINITY;
const allEvents = [];
const performanceSamples = [];
let stopping = false;
let lastSampleAt = 0;
let lastPrintAt = 0;

const stop = () => {
  stopping = true;
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
browser.on('disconnected', stop);
page.on('close', stop);
page.on('crash', stop);

async function drain() {
  try {
    const batch = await page.evaluate(() => window.__m2Drain?.() ?? []);
    if (batch.length > 0) {
      allEvents.push(...batch);
      await appendFile(
        eventsPath,
        `${batch.map((event) => JSON.stringify(event)).join('\n')}\n`,
        'utf8',
      );
    }
    return batch;
  } catch {
    if (!browser.isConnected()) stopping = true;
    return [];
  }
}

async function samplePerformance() {
  try {
    const result = await cdp.send('Performance.getMetrics');
    const wanted = new Set([
      'TaskDuration',
      'ScriptDuration',
      'LayoutDuration',
      'JSHeapUsedSize',
      'JSHeapTotalSize',
      'Nodes',
      'Documents',
    ]);
    const values = {};
    for (const metric of result.metrics) {
      if (wanted.has(metric.name)) values[metric.name] = metric.value;
    }
    performanceSamples.push({ t: Date.now(), ...values });
  } catch {
    // The browser or page can disappear while the session is ending.
  }
}

console.log(`M2 会话采集开始：${demo ? '合成演示烟雾测试（非实机）' : '实机/交互会话'}`);
console.log(`应用地址：${baseUrl}`);
console.log(`日志目录：${outDir}`);
console.log(
  '交互模式下请在打开的浏览器中手动捕获 Dota 2 窗口；按 Ctrl+C 结束并写入 summary.json。',
);

await samplePerformance();
while (!stopping && Date.now() < endAt && browser.isConnected()) {
  await sleep(1000);
  const batch = await drain();
  if (Date.now() - lastSampleAt >= 5000) {
    lastSampleAt = Date.now();
    await samplePerformance();
  }
  if (Date.now() - lastPrintAt >= 10000) {
    lastPrintAt = Date.now();
    const last = batch[batch.length - 1];
    const state = last?.kind === 'state' ? last.state : null;
    const diagnostic = allEvents.filter((event) => event.kind === 'diagnostic').length;
    console.log(
      `记录中… 事件=${allEvents.length} 诊断=${diagnostic}` +
        (state ? ` 时钟=${state.clock || '--'} 状态=${state.ocrMessage || 'n/a'}` : ''),
    );
  }
}

await drain();
await samplePerformance();
const endedAt = Date.now();

const diagnostics = allEvents
  .filter((event) => event.kind === 'diagnostic')
  .map((event) => event.diagnostic);
const ocrPasses = diagnostics.filter(
  (event) => event.type === 'ocr-pass' || event.type === 'ocr-error',
);
const workerReady = diagnostics.filter((event) => event.type === 'ocr-worker-ready');
const alertDiagnostics = diagnostics.filter((event) => event.type === 'alerts');
const toasts = allEvents.filter((event) => event.kind === 'toast');
const stateEvents = allEvents.filter((event) => event.kind === 'state');
const sample = (key) =>
  performanceSamples.map((entry) => entry[key]).filter((value) => Number.isFinite(value));
const heapSamples = sample('JSHeapUsedSize');

let hiddenMs = 0;
let pipOpenMs = 0;
let videoTrackLiveMs = 0;
const modes = new Set();
let maxVideoWidth = 0;
let maxVideoHeight = 0;
for (let index = 0; index < stateEvents.length; index += 1) {
  const current = stateEvents[index];
  const nextAt = stateEvents[index + 1]?.t ?? endedAt;
  const span = Math.max(0, nextAt - current.t);
  if (current.state.hidden) hiddenMs += span;
  if (current.state.pipOpen) pipOpenMs += span;
  if (current.state.trackState === 'live') videoTrackLiveMs += span;
  if (current.state.mode) modes.add(current.state.mode);
  maxVideoWidth = Math.max(maxVideoWidth, current.state.videoWidth ?? 0);
  maxVideoHeight = Math.max(maxVideoHeight, current.state.videoHeight ?? 0);
}

const firstSample = performanceSamples[0];
const lastSample = performanceSamples[performanceSamples.length - 1];
let rendererTaskUtilizationPct = null;
if (firstSample && lastSample && lastSample.t > firstSample.t) {
  rendererTaskUtilizationPct = round(
    ((lastSample.TaskDuration - firstSample.TaskDuration) /
      ((lastSample.t - firstSample.t) / 1000)) *
      100,
  );
}

const summary = {
  mode: demo ? 'smoke-demo' : 'interactive',
  note: demo
    ? '合成演示烟雾测试，仅用于验证采集脚本；不能作为 M2 实机结论。'
    : '自动采集仅覆盖浏览器内指标；漏报/误报和实际体感需人工核对。',
  startedAt: startedIso,
  endedAt: new Date(endedAt).toISOString(),
  durationMs: endedAt - startedAt,
  appUrl: baseUrl,
  environment: {
    platform: process.platform,
    osRelease: os.release(),
    node: process.version,
    browser: browser.version() || 'unknown',
    userAgent: await page.evaluate(() => navigator.userAgent).catch(() => 'unavailable'),
  },
  counts: {
    events: allEvents.length,
    ocrPasses: ocrPasses.length,
    ocrFound: diagnostics.filter((event) => event.type === 'ocr-pass' && event.found).length,
    ocrNoReading: diagnostics.filter((event) => event.type === 'ocr-pass' && !event.found).length,
    ocrErrors: diagnostics.filter((event) => event.type === 'ocr-error').length,
    alertBatches: alertDiagnostics.length,
    alertInstances: alertDiagnostics.reduce((sum, event) => sum + (event.alerts?.length ?? 0), 0),
    toasts: toasts.length,
    stateChanges: stateEvents.length,
  },
  ocr: {
    durationMs: describe(ocrPasses.map((event) => event.durationMs)),
    workerReadyMs: describe(workerReady.map((event) => event.durationMs)),
  },
  reminders: {
    latencySeconds: describe(toasts.map((toast) => toast.latencySeconds)),
    byTitle: toasts.reduce((accumulator, toast) => {
      const title = toast.title || 'unknown';
      accumulator[title] = (accumulator[title] ?? 0) + 1;
      return accumulator;
    }, {}),
  },
  state: {
    modes: Array.from(modes),
    hiddenMs,
    pipOpenMs,
    videoTrackLiveMs,
    maxVideoWidth,
    maxVideoHeight,
  },
  performance: {
    samples: performanceSamples,
    rendererTaskUtilizationPct,
    jsHeapUsedBytes: describe(heapSamples),
    jsHeapGrowthBytes:
      heapSamples.length > 0 ? heapSamples[heapSamples.length - 1] - heapSamples[0] : null,
    note: 'TaskDuration/JSHeapUsedSize 来自 Chrome DevTools Protocol；它是渲染页面的主线程占用与 JS 堆，不等同于整机 CPU 或浏览器进程总内存。',
  },
  manualFields: {
    matchesCompleted: null,
    missedAlerts: null,
    falseAlerts: null,
    observedVisibility: null,
    notes: '',
  },
};

await writeFile(summaryPath, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
console.log(`采集结束：${summaryPath}`);
console.log(
  `摘要：OCR ${summary.counts.ocrPasses} 轮，提醒 ${summary.counts.toasts} 条，延迟 p95=${summary.reminders.latencySeconds.p95 ?? 'n/a'}s`,
);

try {
  await browser.close();
} catch {
  // Browser already closed by the user.
}
if (serverProcess) serverProcess.kill();
