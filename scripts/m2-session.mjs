import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { appendFile, mkdir, unlink, writeFile } from 'node:fs/promises';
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
const activePath = path.join(outDir, 'active.json');
const stopFilePath = path.join(outDir, 'STOP');

if (hasFlag('--help')) {
  console.log(
    [
      '用法：npm run m2:session -- [选项]',
      '  默认打开有界面的 Chrome/Edge，供你手动捕获 Dota 2 窗口。',
      '  结束方式：运行终端按 Ctrl+C；或另开终端执行 npm run m2:stop（最可靠）。',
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
function withTimeout(promise, ms, label) {
  let timer = 0;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} 超时（${ms}ms）`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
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

function readCpuTimes() {
  let idle = 0;
  let total = 0;
  for (const cpu of os.cpus()) {
    const times = cpu.times;
    idle += times.idle;
    total += times.user + times.nice + times.sys + times.irq + times.idle;
  }
  return { idle, total };
}

let previousCpuTimes = readCpuTimes();

function sampleHostCpuPercent() {
  const current = readCpuTimes();
  const idleDelta = current.idle - previousCpuTimes.idle;
  const totalDelta = current.total - previousCpuTimes.total;
  previousCpuTimes = current;
  if (totalDelta <= 0) return null;
  return round(Math.min(100, Math.max(0, (1 - idleDelta / totalDelta) * 100)), 2);
}

function sampleHostMemory() {
  const memoryTotalBytes = os.totalmem();
  const memoryAvailableBytes = os.freemem();
  return {
    memoryTotalBytes,
    memoryAvailableBytes,
    memoryUsedPercent:
      memoryTotalBytes > 0
        ? round(((memoryTotalBytes - memoryAvailableBytes) / memoryTotalBytes) * 100, 2)
        : null,
  };
}

const GPU_SAMPLE_INTERVAL_MS = 5000;

function startGpuSampler() {
  if (process.platform !== 'win32') return null;
  const script = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'
while ($true) {
  $t = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  $engineRows = @()
  $adapterRows = @()
  $errorMessage = $null
  try {
    $engineRows = @(Get-CimInstance -ClassName Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine -ErrorAction Stop)
  } catch {
    $errorMessage = $_.Exception.Message
  }
  try {
    $adapterRows = @(Get-CimInstance -ClassName Win32_PerfFormattedData_GPUPerformanceCounters_GPUAdapterMemory -ErrorAction Stop)
  } catch {
    if (-not $errorMessage) { $errorMessage = $_.Exception.Message }
  }
  $values = @()
  $threeDValues = @()
  foreach ($row in $engineRows) {
    $value = [double]$row.UtilizationPercentage
    $values += $value
    if ($row.Name -like '*engtype_3D*') { $threeDValues += $value }
  }
  $sum = if ($values.Count -gt 0) { [double](($values | Measure-Object -Sum).Sum) } else { 0.0 }
  $max = if ($values.Count -gt 0) { [double](($values | Measure-Object -Maximum).Maximum) } else { 0.0 }
  $threeDSum = if ($threeDValues.Count -gt 0) { [double](($threeDValues | Measure-Object -Sum).Sum) } else { 0.0 }
  $threeDMax = if ($threeDValues.Count -gt 0) { [double](($threeDValues | Measure-Object -Maximum).Maximum) } else { 0.0 }
  $dedicated = 0.0
  $shared = 0.0
  foreach ($row in $adapterRows) {
    $dedicated += [double]$row.DedicatedUsage
    $shared += [double]$row.SharedUsage
  }
  [ordered]@{
    t = $t
    available = ($engineRows.Count -gt 0 -or $adapterRows.Count -gt 0)
    gpuEngineAvailable = ($engineRows.Count -gt 0)
    gpuMemoryAvailable = ($adapterRows.Count -gt 0)
    gpuEngineUtilizationSumPct = [Math]::Round($sum, 2)
    gpuEngineUtilizationMaxPct = [Math]::Round($max, 2)
    gpu3DUtilizationSumPct = [Math]::Round($threeDSum, 2)
    gpu3DUtilizationMaxPct = [Math]::Round($threeDMax, 2)
    gpuDedicatedMemoryBytes = [long]$dedicated
    gpuSharedMemoryBytes = [long]$shared
    engineCount = $engineRows.Count
    adapterCount = $adapterRows.Count
    error = $errorMessage
  } | ConvertTo-Json -Compress
  Start-Sleep -Milliseconds ${GPU_SAMPLE_INTERVAL_MS}
}
`;
  const child = spawn(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
    {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  let buffer = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    let newline = buffer.indexOf('\n');
    while (newline >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line) {
        try {
          gpuSamples.push(JSON.parse(line.replace(/^\uFEFF/, '')));
        } catch {
          gpuSamplerErrors.push(`invalid GPU sample: ${line.slice(0, 160)}`);
        }
      }
      newline = buffer.indexOf('\n');
    }
  });
  child.stderr.on('data', (chunk) => {
    const message = String(chunk).trim();
    if (message) gpuSamplerErrors.push(message.slice(0, 400));
  });
  child.on('error', (error) => {
    gpuSamplerErrors.push(`GPU sampler failed to start: ${error.message}`);
  });
  child.on('exit', (code) => {
    if (code && !stopping) gpuSamplerErrors.push(`GPU sampler exited with code ${code}`);
  });
  return child;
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
  const install = () => {
    new MutationObserver(scanState).observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    setInterval(scanState, 500);
    scanState();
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
const hostSamples = [];
const gpuSamples = [];
const gpuSamplerErrors = [];
let gpuProcess = null;
let stopping = false;
let lastSampleAt = 0;
let lastPrintAt = 0;
let stopWatchdog = 0;

const stop = (reason = '结束请求') => {
  if (stopping) return;
  stopping = true;
  console.log(`\n收到结束请求（${reason}），正在写入 summary.json…`);
  // If browser/CDP shutdown hangs, still leave a bounded failure instead of
  // making the terminal look unresponsive. events.jsonl is already on disk.
  stopWatchdog = setTimeout(() => {
    console.error('收尾超过 15 秒，强制退出；events.jsonl 已保存在日志目录中。');
    process.exit(130);
  }, 15000);
};
process.on('SIGINT', () => stop('SIGINT / Ctrl+C'));
process.on('SIGTERM', () => stop('SIGTERM'));
process.on('SIGBREAK', () => stop('SIGBREAK'));
process.on('SIGHUP', () => stop('SIGHUP'));
browser.on('disconnected', () => stop('浏览器已断开'));
page.on('close', () => stop('页面已关闭'));
page.on('crash', () => stop('页面崩溃'));
gpuProcess = startGpuSampler();
process.on('exit', () => {
  if (gpuProcess) gpuProcess.kill();
  if (serverProcess) serverProcess.kill();
});

async function drain() {
  try {
    const batch = await withTimeout(
      page.evaluate(() => window.__m2Drain?.() ?? []),
      3000,
      'drain',
    );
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
  hostSamples.push({
    t: Date.now(),
    cpuPercent: sampleHostCpuPercent(),
    ...sampleHostMemory(),
  });
  try {
    const result = await withTimeout(cdp.send('Performance.getMetrics'), 3000, 'performance');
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

await writeFile(
  activePath,
  `${JSON.stringify({ pid: process.pid, port, appUrl: baseUrl, startedAt: startedIso }, null, 2)}\n`,
  'utf8',
);

console.log(`M2 会话采集开始：${demo ? '合成演示烟雾测试（非实机）' : '实机/交互会话'}`);
console.log(`应用地址：${baseUrl}`);
console.log(`日志目录：${outDir}`);
console.log(
  `结束方式：在本终端按 Ctrl+C；若 Ctrl+C 不生效，另开一个终端运行 npm run m2:stop` +
    `（或创建文件 ${stopFilePath}），脚本会写完 summary.json 再退出。`,
);
console.log(
  '交互模式下请在打开的浏览器中手动捕获 Dota 2 窗口；也可以用 npm run m2:session -- --seconds=1800 定时自动结束。',
);

await samplePerformance();
lastSampleAt = Date.now();
while (!stopping && Date.now() < endAt && browser.isConnected()) {
  if (existsSync(stopFilePath)) {
    stop(`停止文件 ${stopFilePath}`);
    break;
  }
  await sleep(1000);
  if (stopping) break;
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
        (state ? ` 时钟=${state.clock || '--'} 状态=${state.ocrMessage || 'n/a'}` : '') +
        ` | CPU=${hostSamples.at(-1)?.cpuPercent ?? 'n/a'}% 内存=${hostSamples.at(-1)?.memoryUsedPercent ?? 'n/a'}%` +
        ` GPU=${gpuSamples.at(-1)?.gpuEngineUtilizationMaxPct ?? 'n/a'}%`,
    );
  }
}

if (Date.now() >= endAt) {
  console.log('\n已到 --seconds 指定的结束时间，正在写入 summary.json…');
}
await drain();
await samplePerformance();
await sleep(300);
const endedAt = Date.now();

const diagnostics = allEvents
  .filter((event) => event.kind === 'diagnostic')
  .map((event) => event.diagnostic);
const ocrPasses = diagnostics.filter(
  (event) => event.type === 'ocr-pass' || event.type === 'ocr-error',
);
const workerReady = diagnostics.filter((event) => event.type === 'ocr-worker-ready');
const alertDiagnostics = diagnostics.filter((event) => event.type === 'alerts');
const reminderEvents = alertDiagnostics.flatMap((event) =>
  (event.alerts ?? []).map((alert) => ({
    ...alert,
    at: event.at,
    gameClock: event.gameClock,
    hidden: event.hidden,
    pipOpen: event.pipOpen,
    latencySeconds: alert.lead > 0 ? Math.max(0, alert.lead - alert.remaining) : 0,
  })),
);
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

const hostCpuValues = hostSamples
  .map((sample) => sample.cpuPercent)
  .filter((value) => Number.isFinite(value));
const hostMemoryValues = hostSamples
  .map((sample) => sample.memoryUsedPercent)
  .filter((value) => Number.isFinite(value));
const hostAvailableValues = hostSamples
  .map((sample) => sample.memoryAvailableBytes)
  .filter((value) => Number.isFinite(value));
const gpuEngineSamples = gpuSamples.filter(
  (sample) => sample.available && sample.gpuEngineAvailable,
);
const gpuMemorySamples = gpuSamples.filter(
  (sample) => sample.available && sample.gpuMemoryAvailable,
);
const gpuEngineMaxValues = gpuEngineSamples
  .map((sample) => sample.gpuEngineUtilizationMaxPct)
  .filter((value) => Number.isFinite(value));
const gpuErrors = Array.from(
  new Set([
    ...gpuSamplerErrors,
    ...gpuSamples.map((sample) => sample.error).filter((value) => Boolean(value)),
  ]),
).slice(0, 10);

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
    userAgent: await withTimeout(
      page.evaluate(() => navigator.userAgent),
      2000,
      'userAgent',
    ).catch(() => 'unavailable'),
  },
  counts: {
    events: allEvents.length,
    ocrPasses: ocrPasses.length,
    ocrFound: diagnostics.filter((event) => event.type === 'ocr-pass' && event.found).length,
    ocrNoReading: diagnostics.filter((event) => event.type === 'ocr-pass' && !event.found).length,
    ocrErrors: diagnostics.filter((event) => event.type === 'ocr-error').length,
    alertBatches: alertDiagnostics.length,
    alertInstances: alertDiagnostics.reduce((sum, event) => sum + (event.alerts?.length ?? 0), 0),
    stateChanges: stateEvents.length,
  },
  ocr: {
    durationMs: describe(ocrPasses.map((event) => event.durationMs)),
    workerReadyMs: describe(workerReady.map((event) => event.durationMs)),
    // Screen-capture streams report captureTime; canvas/demo streams only
    // report presentationTime. A null age means the browser exposed neither
    // and the reading fell back to the OCR start time.
    frameAgeMs: describe(
      diagnostics.filter((event) => event.type === 'ocr-pass').map((event) => event.frameAgeMs),
    ),
    frameSources: diagnostics
      .filter((event) => event.type === 'ocr-pass')
      .reduce((accumulator, event) => {
        const source = event.frameSource ?? 'fallback';
        accumulator[source] = (accumulator[source] ?? 0) + 1;
        return accumulator;
      }, {}),
  },
  reminders: {
    latencySeconds: describe(reminderEvents.map((reminder) => reminder.latencySeconds)),
    byTitle: reminderEvents.reduce((accumulator, reminder) => {
      const title = reminder.title || 'unknown';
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
  systemPressure: {
    source: {
      cpu: '整机 CPU：Node os.cpus() tick 差值',
      memory: '整机内存：Node os.totalmem()/os.freemem()',
      gpu: 'Windows GPU Engine / GPU Adapter Memory 性能计数器（PowerShell Get-CimInstance）',
    },
    cpuPercent: describe(hostCpuValues),
    memoryUsedPercent: describe(hostMemoryValues),
    memoryAvailableBytes: describe(hostAvailableValues),
    memoryTotalBytes: os.totalmem(),
    gpu: {
      available: gpuEngineSamples.length > 0 || gpuMemorySamples.length > 0,
      engineAvailable: gpuEngineSamples.length > 0,
      memoryAvailable: gpuMemorySamples.length > 0,
      engineUtilizationSumPct: describe(
        gpuEngineSamples.map((sample) => sample.gpuEngineUtilizationSumPct),
      ),
      engineUtilizationMaxPct: describe(gpuEngineMaxValues),
      threeDUtilizationSumPct: describe(
        gpuEngineSamples.map((sample) => sample.gpu3DUtilizationSumPct),
      ),
      threeDUtilizationMaxPct: describe(
        gpuEngineSamples.map((sample) => sample.gpu3DUtilizationMaxPct),
      ),
      dedicatedMemoryBytes: describe(
        gpuMemorySamples.map((sample) => sample.gpuDedicatedMemoryBytes),
      ),
      sharedMemoryBytes: describe(gpuMemorySamples.map((sample) => sample.gpuSharedMemoryBytes)),
      errors: gpuErrors,
      samples: gpuSamples,
    },
    pressureSamples: {
      cpuAtOrAbove90Pct: hostCpuValues.filter((value) => value >= 90).length,
      memoryAtOrAbove90Pct: hostMemoryValues.filter((value) => value >= 90).length,
      gpuEngineMaxAtOrAbove90Pct: gpuEngineMaxValues.filter((value) => value >= 90).length,
    },
    samples: hostSamples,
    note: 'CPU/内存为整机口径，不限于浏览器。GPU engineUtilizationSumPct 是所有进程/引擎实例利用率百分比之和，可能超过 100%；engineUtilizationMaxPct 是最忙的单实例（≤100），更适合判断 GPU 饱和。显存为各适配器 DedicatedUsage/SharedUsage 之和。pressureSamples 为对应指标 ≥90% 的采样计数。GPU 计数器在远程/虚拟/受限环境可能不可用，summary 会用 errors 与 available 标明。',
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
await unlink(activePath).catch(() => undefined);
clearTimeout(stopWatchdog);
console.log(`采集结束：${summaryPath}`);
console.log(
  `摘要：OCR ${summary.counts.ocrPasses} 轮，提醒 ${summary.counts.alertInstances} 条，延迟 p95=${summary.reminders.latencySeconds.p95 ?? 'n/a'}s` +
    ` | CPU p95=${summary.systemPressure.cpuPercent.p95 ?? 'n/a'}% 内存 p95=${summary.systemPressure.memoryUsedPercent.p95 ?? 'n/a'}%` +
    ` GPU 峰值=${summary.systemPressure.gpu.engineUtilizationMaxPct.max ?? 'n/a'}%`,
);

try {
  await withTimeout(browser.close(), 5000, 'browser close');
} catch {
  // Browser already closed by the user.
}
if (gpuProcess) {
  const child = gpuProcess;
  gpuProcess = null;
  child.kill();
}
if (serverProcess) serverProcess.kill();
process.exit(0);
