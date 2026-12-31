import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { resolveBrowserPath } from './browser.mjs';

const outDir = path.resolve('artifacts/e2e');
await mkdir(outDir, { recursive: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* --------------------------------------------------------------------------
   Server + browser lifecycle
   -------------------------------------------------------------------------- */
let serverProcess = null;
let serverLog = '';
let browser = null;
let activeScenario = null;
const results = [];
let failures = 0;
let scenarioCounter = 0;

function startServer() {
  const port = Number(process.env.E2E_PORT ?? 4181);
  const url = `http://127.0.0.1:${port}`;
  serverProcess = spawn(process.execPath, ['server.mjs'], {
    cwd: process.cwd(),
    env: { ...process.env, HOST: '127.0.0.1', PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  serverProcess.stdout.on('data', (chunk) => {
    serverLog += String(chunk);
  });
  serverProcess.stderr.on('data', (chunk) => {
    serverLog += String(chunk);
  });
  return url;
}

async function waitForServer(url, timeoutMs = 15000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (response.ok) return;
    } catch {
      // Server still starting.
    }
    await sleep(200);
  }
  throw new Error(`本地服务未能在 ${timeoutMs}ms 内启动。\n${serverLog}`);
}

let baseUrl = process.env.APP_URL?.replace(/\/+$/, '') ?? null;

if (!baseUrl) {
  baseUrl = startServer();
  await waitForServer(baseUrl);
}

async function step(name, fn) {
  const started = Date.now();
  try {
    await fn();
    results.push({ name, ok: true, ms: Date.now() - started });
    console.log(`PASS  ${name} (${Date.now() - started}ms)`);
  } catch (error) {
    if (activeScenario?.page) {
      const summary = await activeScenario.page
        .evaluate(() => {
          const clock =
            document.querySelector('[data-testid="game-clock"]')?.textContent?.trim() ?? '?';
          const message =
            document.querySelector('[data-testid="ocr-message"]')?.textContent?.trim() ?? '?';
          const tail = (window.__ocrLog ?? []).slice(-12);
          const base = tail[0]?.at ?? 0;
          const ocr = tail
            .map(
              (entry) =>
                `+${entry.at - base}ms ${entry.phase}/${entry.reason}/${entry.rejectReason ?? ''}#${entry.seconds ?? '-'}` +
                `${entry.confidence === null ? '' : `@${entry.confidence}`}` +
                `${entry.accepted ? ' ACC' : ''} raw=${JSON.stringify(entry.rawText)}`,
            )
            .join(' || ');
          return `clock=${clock} lock=${window.__lockClock ?? '-'} msg=${message} | ${ocr}`;
        })
        .catch(() => '');
      if (summary) {
        error.message = `${error.message} | ${summary}`;
        console.log(`OCRTAIL ${summary}`);
      }
    }
    failures += 1;
    results.push({ name, ok: false, ms: Date.now() - started, error: error.message });
    console.log(`FAIL  ${name}: ${error.message}`);
    if (activeScenario?.page) {
      const slug = name.replace(/[^a-z0-9]+/gi, '-').slice(0, 48);
      const screenshotPath = path.join(
        outDir,
        `failure-${String(activeScenario.index).padStart(2, '0')}-${slug}.png`,
      );
      await activeScenario.page
        .screenshot({ path: screenshotPath, fullPage: true })
        .then(() => console.log(`SHOT  ${screenshotPath}`))
        .catch(() => undefined);
    }
  }
}

async function newContext(viewport) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 1,
    colorScheme: 'light',
    locale: 'zh-CN',
  });
  await context.addInitScript(() => {
    window.__alertLog = [];
    window.__ocrLog = [];
    window.__externalRequests = [];
    window.addEventListener('resonance:diagnostic', (event) => {
      const detail = event.detail;
      if (detail?.type === 'ocr-pass') {
        window.__ocrLog.push({
          at: Date.now(),
          found: detail.found,
          seconds: detail.seconds,
          confidence: detail.confidence,
          rawText: detail.rawText,
          phase: detail.phase,
          accepted: detail.accepted,
          reason: detail.reason,
          rejectReason: detail.rejectReason,
        });
        if (window.__ocrLog.length > 200) window.__ocrLog.shift();
      }
      if (detail?.type !== 'alerts') return;
      const clock =
        document.querySelector('[data-testid="game-clock"]')?.textContent?.trim() ?? null;
      for (const alert of detail.alerts ?? []) {
        const meta = alert.lead === 0 ? '事件时刻' : `提前 ${alert.lead} 秒提醒`;
        const headline =
          alert.lead === 0 ? `现在 · ${alert.title}` : `${alert.remaining} 秒后 · ${alert.title}`;
        window.__alertLog.push({
          ...alert,
          clock,
          gameClock: detail.gameClock,
          hidden: detail.hidden,
          pipOpen: detail.pipOpen,
          meta,
          headline,
          text: `${meta} ${headline}`,
        });
      }
    });
    const originalFetch = window.fetch.bind(window);
    window.fetch = (...args) => {
      const raw = args[0];
      const url = typeof raw === 'string' ? raw : (raw?.url ?? '');
      if (
        url &&
        !url.startsWith(window.location.origin) &&
        !url.startsWith('blob:') &&
        !url.startsWith('data:')
      ) {
        window.__externalRequests.push(String(url));
      }
      return originalFetch(...args);
    };
  });
  return context;
}

async function runScenario({ name, viewport = { width: 1440, height: 900 }, run }) {
  if (process.env.E2E_ONLY && !name.includes(process.env.E2E_ONLY)) return;
  const index = ++scenarioCounter;
  const failuresBefore = failures;
  const context = await newContext(viewport);
  await context.tracing.start({ screenshots: true, snapshots: true, sources: true });
  const page = await context.newPage();
  const cpuThrottle = Number(process.env.E2E_CPU_THROTTLE ?? 0);
  if (Number.isFinite(cpuThrottle) && cpuThrottle > 1) {
    // Optional local stress knob: emulate a slower machine to catch timing
    // assumptions that only fail on busy CI runners.
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpuThrottle });
  }
  const consoleErrors = [];
  const pageErrors = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => pageErrors.push(error.message));
  activeScenario = { index, name, page };
  await step(name, async () => {
    await run(page, consoleErrors);
    assert.deepEqual(consoleErrors, []);
    assert.deepEqual(pageErrors, []);
  });
  activeScenario = null;

  const failedNow = failures > failuresBefore;
  if (failedNow) {
    const tracePath = path.join(outDir, `trace-${String(index).padStart(2, '0')}.zip`);
    await context.tracing.stop({ path: tracePath });
    console.log(`TRACE ${tracePath}`);
  } else {
    await context.tracing.stop();
  }
  await context.close();
}

async function waitForClock(page, predicate, timeout = 45000, label = 'clock condition') {
  try {
    await page.waitForFunction(
      ({ source, flags }) => {
        const element = document.querySelector('[data-testid="game-clock"]');
        const text = element?.textContent?.trim() ?? '';
        if (!/^\d+:\d{2}$/.test(text)) return false;
        return new RegExp(source, flags).test(text);
      },
      { source: predicate.source, flags: predicate.flags ?? '' },
      { timeout },
    );
  } catch (error) {
    const clock = await page
      .locator('[data-testid="game-clock"]')
      .innerText()
      .catch(() => 'n/a');
    const status = await page
      .locator('[data-testid="ocr-message"]')
      .innerText()
      .catch(() => 'n/a');
    throw new Error(
      `${label} timed out (clock=${clock}; ocr=${status}; wanted /${predicate.source}/): ${error.message}`,
    );
  }
}

function clockSeconds(text) {
  const [minutes, seconds] = text.trim().split(':').map(Number);
  return minutes * 60 + seconds;
}

async function getClock(page) {
  return clockSeconds(await page.locator('[data-testid="game-clock"]').innerText());
}

async function alertHistory(page) {
  return page.evaluate(() => window.__alertLog);
}

function alertTexts(entries) {
  return entries.map((entry) => entry.text);
}

const SIX_PM_EVENTS = ['强化神符', '莲花池'];

function parseCssColor(value) {
  const text = String(value).trim();
  const hex = text.match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    const raw = hex[1];
    return {
      r: Number.parseInt(raw.slice(0, 2), 16),
      g: Number.parseInt(raw.slice(2, 4), 16),
      b: Number.parseInt(raw.slice(4, 6), 16),
      a: 1,
    };
  }
  const rgb = text.match(/^rgba?\(([^)]+)\)$/i);
  if (rgb) {
    const parts = rgb[1]
      .split(/[,\s/]+/)
      .filter(Boolean)
      .map(Number);
    if (parts.length >= 3) {
      return { r: parts[0], g: parts[1], b: parts[2], a: parts[3] ?? 1 };
    }
  }
  const srgb = text.match(/^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\)$/i);
  if (srgb) {
    return {
      r: Number(srgb[1]) * 255,
      g: Number(srgb[2]) * 255,
      b: Number(srgb[3]) * 255,
      a: srgb[4] === undefined ? 1 : Number(srgb[4]),
    };
  }
  throw new Error(`unsupported CSS color: ${value}`);
}

function contrastRatio(first, second) {
  const luminance = (color) => {
    const channels = [color.r, color.g, color.b].map((value) => {
      const channel = value / 255;
      return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  };
  const a = luminance(first);
  const b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

function durationMs(value) {
  const text = String(value).trim();
  if (text.endsWith('ms')) return Number.parseFloat(text);
  if (text.endsWith('s')) return Number.parseFloat(text) * 1000;
  return Number.NaN;
}

async function assertLightChrome(page, label) {
  const audit = await page.evaluate(() => {
    const luminance = ([r, g, b]) => {
      const channels = [r, g, b].map((value) => {
        const channel = value / 255;
        return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
    };
    const rootStyle = getComputedStyle(document.documentElement);
    const darkLayers = [];
    for (const element of document.querySelectorAll('body *')) {
      if (element.closest('.video-frame')) continue;
      // Primary/action buttons intentionally use the dark copper accent as a fill.
      if (element.closest('button') || element.closest('[role="switch"]')) continue;
      const rect = element.getBoundingClientRect();
      if (rect.width * rect.height < 20_000) continue;
      const style = getComputedStyle(element);
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        Number(style.opacity) === 0 ||
        style.backgroundClip === 'text' ||
        style.webkitBackgroundClip === 'text'
      ) {
        continue;
      }
      for (const layer of [style.backgroundColor, style.backgroundImage]) {
        for (const match of layer.matchAll(/rgba?\(([^)]+)\)/g)) {
          const parts = match[1]
            .split(/[,\s/]+/)
            .filter(Boolean)
            .map(Number);
          const alpha = parts.length > 3 ? parts[3] : 1;
          if (alpha < 0.8) continue;
          const lum = luminance(parts.slice(0, 3));
          if (lum < 0.25) {
            darkLayers.push({
              tag: element.tagName,
              className: String(element.className).slice(0, 80),
              value: match[0],
              luminance: Number(lum.toFixed(3)),
            });
          }
        }
      }
    }
    return {
      colorScheme: rootStyle.colorScheme || rootStyle.getPropertyValue('color-scheme'),
      bodyBackground: getComputedStyle(document.body).backgroundColor,
      darkLayers: darkLayers.slice(0, 12),
    };
  });
  assert.ok(
    audit.colorScheme.includes('light'),
    `${label}: document must advertise color-scheme: light (got ${audit.colorScheme})`,
  );
  assert.ok(
    contrastRatio(parseCssColor(audit.bodyBackground), { r: 20, g: 16, b: 10, a: 1 }) >= 10,
    `${label}: body background must be warm paper, got ${audit.bodyBackground}`,
  );
  assert.deepEqual(
    audit.darkLayers,
    [],
    `${label}: found dark page-chrome surfaces outside the video letterbox`,
  );
}

async function assertNoClippedText(page, label) {
  const clipped = await page.evaluate(() => {
    const selectors = [
      '.brand-name',
      '.brand-sub',
      '.meta-pill',
      '.hero h1',
      '.hero-lead',
      '.btn-label strong',
      '.btn-label small',
      '.feature-card h3',
      '.feature-card p',
      '.landing-foot p',
      '.foot-local',
      '.mock-next-title',
      '.mock-next small',
      '.mock-alert-copy strong',
      '.mock-alert-copy p',
      '.mock-foot span',
      '.clock-display',
      '.section-kicker',
      '.phase-chip',
      '.clock-sub',
      '.next-count span',
      '.next-title',
      '.next-meta',
      '.next-empty strong',
      '.next-empty p',
      '.banner-copy strong',
      '.banner-copy span',
      '.banner-action',
      '.capture-title h2',
      '.mode-badge',
      '.privacy-note',
      '.ocr-message',
      '.ocr-read',
      '.chip-btn',
      '.upcoming-head h2',
      '.upcoming-badge',
      '.upcoming-time span',
      '.upcoming-time small',
      '.upcoming-copy strong',
      '.upcoming-copy span',
      '.upcoming-foot',
      '.upcoming-empty p',
      '.events-head h2',
      '.events-count',
      '.events-tip',
      '.event-title-row h3',
      '.event-badge',
      '.event-cadence',
      '.event-copy p',
      '.events-foot p',
      '.manual-copy h2',
      '.manual-copy p',
      '.manual-points li',
      '.dash-footer span',
      '.topbar-btn span',
      '.topbar-clock',
      '.topbar-rule',
      '.live-chip',
      '.modal-header h2',
      '.modal-eyebrow',
      '.field-label',
      '.field-hint',
      '.setting-copy strong',
      '.setting-copy p',
      '.setting-note',
      '.lead-big small',
      '.lead-summary p',
      '.settings-facts li',
      '.settings-links a',
      '.form-note',
      '.form-error',
      '.sync-copy',
      '.confirm-body p',
    ];
    const hits = [];
    for (const element of document.querySelectorAll(selectors.join(','))) {
      const text = (element.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (!text) continue;
      const style = getComputedStyle(element);
      if (style.display === 'none' || style.visibility === 'hidden' || element.clientWidth <= 0) {
        continue;
      }
      if (element.scrollWidth > element.clientWidth + 1) {
        hits.push({
          className: String(element.className),
          text: text.slice(0, 60),
          clientWidth: element.clientWidth,
          scrollWidth: element.scrollWidth,
        });
      }
    }
    return hits;
  });
  assert.deepEqual(clipped, [], `${label}: text is horizontally clipped`);
}

/* --------------------------------------------------------------------------
   Scenarios
   -------------------------------------------------------------------------- */
try {
  browser = await chromium.launch({
    executablePath: resolveBrowserPath(),
    headless: process.env.HEADED !== '1',
    args: [
      '--autoplay-policy=no-user-gesture-required',
      '--font-render-hinting=none',
      '--use-fake-ui-for-media-stream',
      '--auto-select-desktop-capture-source=Entire screen',
    ],
  });

  await runScenario({
    name: 'landing: renders core actions without console errors',
    async run(page, consoleErrors) {
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.evaluate(() => document.fonts.ready);
      await assertLightChrome(page, 'landing');
      await assertNoClippedText(page, 'landing 1440');
      assert.equal(await page.title(), '遗迹回响 · Dota 2 节奏提醒');
      await page.getByRole('button', { name: /捕获 Dota 2 窗口/ }).waitFor();
      await page.getByRole('button', { name: /合成演示/ }).waitFor();
      await page.getByRole('button', { name: /手动计时/ }).waitFor();
      const bodyText = await page.locator('body').innerText();
      assert.match(bodyText, /7\.42a/);
      assert.match(bodyText, /20 秒/);
      assert.match(bodyText, /10 秒/);
      assert.match(bodyText, /本地/);
      await page.screenshot({ path: path.join(outDir, '01-landing.png') });
      void consoleErrors;
    },
  });

  await runScenario({
    name: 'light theme: focus ring, reduced motion, settings and custom modals stay light and readable',
    async run(page) {
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.evaluate(() => document.fonts.ready);

      await page.keyboard.press('Tab');
      const focus = await page.evaluate(() => {
        const element = document.activeElement;
        const style = getComputedStyle(element);
        return {
          text: element?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
          outlineStyle: style.outlineStyle,
          outlineWidth: Number.parseFloat(style.outlineWidth),
          outlineColor: style.outlineColor,
          background: getComputedStyle(document.body).backgroundColor,
        };
      });
      assert.match(focus.text, /捕获 Dota 2 窗口/);
      assert.equal(focus.outlineStyle, 'solid');
      assert.ok(focus.outlineWidth >= 3, `focus ring width ${focus.outlineWidth}px`);
      assert.ok(
        contrastRatio(parseCssColor(focus.outlineColor), parseCssColor(focus.background)) >= 3,
        'focus ring must have 3:1 contrast against the paper background',
      );

      await page.emulateMedia({ reducedMotion: 'reduce' });
      const reducedDuration = await page
        .locator('.hero-copy')
        .evaluate((element) => getComputedStyle(element).animationDuration);
      assert.ok(
        durationMs(reducedDuration) <= 1,
        `reduced-motion animation duration should collapse, got ${reducedDuration}`,
      );
      await page.emulateMedia({ reducedMotion: 'no-preference' });

      await page.getByRole('button', { name: /手动计时/ }).click();
      await page.waitForSelector('.dashboard-shell');
      await assertLightChrome(page, 'manual dashboard');

      await page.getByRole('button', { name: '打开提醒设置' }).click();
      const settings = page.getByRole('dialog', { name: '提醒设置' });
      await settings.waitFor();
      await assertLightChrome(page, 'settings modal');
      await assertNoClippedText(page, 'settings modal 1440');
      await page.waitForTimeout(450);
      await page.screenshot({ path: path.join(outDir, '10-settings-light.png') });

      await page.locator('.switch[aria-label^="事件时刻再提醒一次"]').click();
      await page.getByRole('button', { name: '完成' }).click();
      await settings.waitFor({ state: 'detached' });

      await page.getByRole('button', { name: '校准时钟' }).click();
      await page.getByLabel('当前游戏时间').fill('06:00');
      await page.getByRole('button', { name: '同步时钟' }).click();
      await page.waitForFunction(() => window.__alertLog.length >= 3, undefined, {
        timeout: 15000,
      });
      await assertNoClippedText(page, 'manual dashboard after event-time alerts 1440');

      await page.getByRole('button', { name: '自定义事件' }).click();
      const custom = page.getByRole('dialog', { name: '添加自定义事件' });
      await custom.waitFor();
      await assertLightChrome(page, 'custom event modal');
      await assertNoClippedText(page, 'custom event modal 1440');
      await page.waitForTimeout(450);
      await page.screenshot({ path: path.join(outDir, '12-custom-event-light.png') });
      await page.getByRole('button', { name: '取消' }).click();
      await custom.waitFor({ state: 'detached' });
    },
  });

  await runScenario({
    name: 'capture lifecycle: getDisplayMedia starts, stop sharing returns home, restart and exit clean up',
    async run(page) {
      await page.goto(baseUrl, { waitUntil: 'networkidle' });

      // Capture-cancel path: reject once like a user dismissing the picker.
      await page.evaluate(() => {
        const media = navigator.mediaDevices;
        if (!media) throw new Error('mediaDevices is unavailable in this browser');
        window.__originalGetDisplayMedia = media.getDisplayMedia;
        media.getDisplayMedia = () =>
          Promise.reject(new DOMException('cancelled by user', 'AbortError'));
      });
      await page.getByRole('button', { name: /捕获 Dota 2 窗口/ }).click();
      await page.locator('.landing-notice').waitFor();
      assert.match(await page.locator('.landing-notice').innerText(), /已取消窗口选择/);
      await page.evaluate(() => {
        navigator.mediaDevices.getDisplayMedia = window.__originalGetDisplayMedia;
      });
      await page.waitForFunction(() => !document.querySelector('.btn-capture')?.disabled);

      // Real getDisplayMedia via Chrome's fake picker + entire-screen capture.
      await page.getByRole('button', { name: /捕获 Dota 2 窗口/ }).click();
      await page.waitForSelector('.dashboard-shell', { timeout: 15000 });
      await page.waitForSelector('.capture-card');
      await page.waitForFunction(
        () => {
          const video = document.querySelector('.capture-video');
          return Boolean(
            video && video.readyState >= 1 && video.videoWidth > 0 && video.videoHeight > 0,
          );
        },
        undefined,
        { timeout: 10000 },
      );
      assert.match(await page.locator('.mode-badge').innerText(), /LIVE · 窗口捕获/);
      const first = await page.evaluate(() => {
        const video = document.querySelector('.capture-video');
        const track = video?.srcObject?.getVideoTracks?.()[0];
        window.__firstCaptureTrack = track;
        return {
          id: track?.id ?? null,
          state: track?.readyState ?? null,
          label: track?.label ?? null,
          width: video?.videoWidth ?? 0,
          height: video?.videoHeight ?? 0,
        };
      });
      assert.ok(first.id, 'first capture should expose a video track');
      assert.equal(first.state, 'live');
      assert.match(first.label ?? '', /screen|window|display|capture/i);
      assert.ok(
        first.width >= 640 && first.height >= 360,
        `unexpected test capture size ${first.width}x${first.height}`,
      );
      await assertLightChrome(page, 'capture dashboard');
      await assertNoClippedText(page, 'capture dashboard 1440');

      // Simulate the browser's "Stop sharing": end the track and notify the app.
      await page.evaluate(() => {
        const track = window.__firstCaptureTrack;
        track.stop();
        track.dispatchEvent(new Event('ended'));
      });
      await page.locator('.landing').waitFor({ timeout: 5000 });
      assert.match(
        await page.locator('.landing-notice').innerText(),
        /屏幕共享已停止，本次计时已结束/,
      );

      await page.getByRole('button', { name: /捕获 Dota 2 窗口/ }).click();
      await page.waitForSelector('.capture-card', { timeout: 15000 });
      await page.waitForFunction(
        () => {
          const video = document.querySelector('.capture-video');
          return Boolean(
            video && video.readyState >= 1 && video.videoWidth > 0 && video.videoHeight > 0,
          );
        },
        undefined,
        { timeout: 10000 },
      );
      const second = await page.evaluate(() => {
        const video = document.querySelector('.capture-video');
        const track = video?.srcObject?.getVideoTracks?.()[0];
        window.__secondCaptureTrack = track;
        return { id: track?.id ?? null, state: track?.readyState ?? null };
      });
      assert.ok(second.id, 'restarted capture should have a new track id');
      assert.notEqual(second.id, first.id);
      assert.equal(second.state, 'live');

      await page.getByRole('button', { name: '结束本次计时' }).click();
      await page.locator('.landing').waitFor();
      const endedState = await page.evaluate(() => window.__secondCaptureTrack?.readyState);
      assert.equal(endedState, 'ended');
      await assertLightChrome(page, 'landing after capture exit');
    },
  });

  await runScenario({
    name: 'demo: OCR locks, fires 20s/10s batches, opens PiP and stays duplicate-free',
    async run(page) {
      // Starting at 05:10 leaves a 20s buffer before the first expected cue at
      // 05:30 (the single 15s pull cue for 05:45), so slow OCR model loading
      // cannot miss the 05:30-05:50 sequence.
      await page.goto(`${baseUrl}/?demo=05:10`, { waitUntil: 'networkidle' });
      await page.getByRole('button', { name: /合成演示/ }).click();
      await page.waitForSelector('.dashboard-shell');
      await waitForClock(page, { source: '^05:(1\\d|2[0-4])$' }, 45000, 'demo clock lock');
      assert.equal(
        await page.locator('[data-testid="ocr-message"]').innerText(),
        '已锁定 · 本地 OCR',
      );
      const upcoming = await page.locator('[data-testid="upcoming-list"]').innerText();
      assert.match(upcoming, /拉野控兵线/);
      assert.match(upcoming, /强化神符/);
      assert.match(upcoming, /莲花池/);
      assert.match(upcoming, /野怪堆叠/);
      assert.match(
        await page.locator('[data-testid="next-title"]').innerText(),
        /拉野控兵线|强化神符/,
      );

      const pipSupported = await page.evaluate(() => 'documentPictureInPicture' in window);
      if (pipSupported) {
        await page.getByRole('button', { name: '打开置顶小窗' }).click();
        await page.waitForFunction(
          () => Boolean(window.documentPictureInPicture?.window),
          undefined,
          {
            timeout: 10000,
          },
        );
        const pip = await page.evaluate(() => {
          const win = window.documentPictureInPicture.window;
          const doc = win.document;
          return {
            title: doc.title,
            clock: doc.getElementById('pip-clock')?.textContent,
            rows: doc.querySelectorAll('.pip-row').length,
          };
        });
        assert.equal(pip.title, '遗迹回响 · 实时提醒');
        assert.match(pip.clock ?? '', /^\d{2}:\d{2}$/);
        assert.ok((pip.rows ?? 0) >= 1);
        assert.equal(await page.getByRole('button', { name: '关闭置顶小窗' }).count(), 1);

        const pipTheme = await page.evaluate(() => {
          const win = window.documentPictureInPicture.window;
          const doc = win.document;
          const root = win.getComputedStyle(doc.documentElement);
          const colorOf = (selector) => win.getComputedStyle(doc.querySelector(selector)).color;
          return {
            colorScheme: root.colorScheme || root.getPropertyValue('color-scheme'),
            surface: root.getPropertyValue('--pip-surface').trim(),
            bodyBackground: win.getComputedStyle(doc.body).backgroundColor,
            clock: colorOf('#pip-clock'),
            brand: colorOf('.pip-brand'),
            nextTitle: colorOf('#pip-next-title'),
            nextMeta: colorOf('#pip-next-meta'),
            row: colorOf('.pip-row'),
          };
        });
        assert.match(pipTheme.colorScheme, /light/);
        const pipSurface = parseCssColor(pipTheme.surface);
        for (const [name, value, minimum] of [
          ['clock', pipTheme.clock, 7],
          ['brand', pipTheme.brand, 4.5],
          ['next title', pipTheme.nextTitle, 4.5],
          ['next meta', pipTheme.nextMeta, 4.5],
          ['upcoming row', pipTheme.row, 4.5],
        ]) {
          const ratio = contrastRatio(parseCssColor(value), pipSurface);
          assert.ok(ratio >= minimum, `PiP ${name} contrast ${ratio.toFixed(2)} < ${minimum}`);
        }
        assert.ok(
          contrastRatio(parseCssColor(pipTheme.bodyBackground), { r: 20, g: 16, b: 10, a: 1 }) >=
            10,
          'PiP body must use the light paper background',
        );
      }

      // 05:30 pull(15s for 05:45), 05:35 stack(20s for 05:55), 05:40
      // power/lotus(20s each for 06:00).
      await page.waitForFunction(() => window.__alertLog.length >= 4, undefined, {
        timeout: 45000,
      });
      const firstEntries = await alertHistory(page);
      const hasCue = (key, lead) =>
        firstEntries.some((entry) => entry.key === key && entry.lead === lead);
      assert.ok(
        hasCue('builtin-pull:345:15', 15),
        'missing the single 15s pull cue for the 05:45 target',
      );
      assert.ok(hasCue('builtin-stack:355:20', 20), 'missing 05:35 stack 20s cue');
      const twentyBatch = firstEntries.filter(
        (entry) =>
          entry.lead === 20 && ['builtin-power:360:20', 'builtin-lotus:360:20'].includes(entry.key),
      );
      assert.equal(twentyBatch.length, 2, 'two 20s cues fire at 05:40');
      assert.deepEqual(
        twentyBatch.map((entry) => entry.title),
        ['强化神符', '莲花池'],
      );
      const fortieth = firstEntries.find((entry) => entry.key === 'builtin-power:360:20');
      assert.ok(fortieth?.clock, '20s power-rune cue must carry its game clock');
      assert.ok(
        clockSeconds(fortieth.clock) >= 340 && clockSeconds(fortieth.clock) < 360,
        `20s batch should fire near 05:40, got ${fortieth.clock}`,
      );
      assert.equal(
        new Set(firstEntries.slice(0, 4).map((entry) => entry.key)).size,
        4,
        'no duplicate cues before 05:45',
      );

      if (pipSupported) {
        // The PiP DOM updates in a separate rendering path; under load the
        // previous single stack flash can still be visible for a moment after
        // the main page has already logged the power/lotus pair.
        await page.waitForFunction(
          () => {
            const doc = window.documentPictureInPicture?.window?.document;
            return Boolean(
              doc?.getElementById('pip-flash')?.classList.contains('is-on') &&
                (doc.getElementById('pip-flash-title')?.textContent ?? '').includes('2 项'),
            );
          },
          undefined,
          { timeout: 5000 },
        );
        const pipFlash = await page.evaluate(() => {
          const doc = window.documentPictureInPicture.window.document;
          return {
            on: doc.getElementById('pip-flash')?.classList.contains('is-on'),
            title: doc.getElementById('pip-flash-title')?.textContent,
          };
        });
        assert.equal(pipFlash.on, true);
        assert.match(pipFlash.title ?? '', /\d+ 秒后 · 强化神符 等 2 项/);
      }
      await page.waitForTimeout(650);
      await page.screenshot({ path: path.join(outDir, '03-multi-alert.png') });

      // 05:45 stack(10s) and 05:50 power/lotus(10s each). The pull rule has no
      // follow-up cue: it already fired its single 15s reminder at 05:30.
      await page.waitForFunction(() => window.__alertLog.length >= 7, undefined, {
        timeout: 45000,
      });
      const historyEntries = await alertHistory(page);
      const tenBatch = historyEntries.filter((entry) =>
        ['builtin-stack:355:10', 'builtin-power:360:10', 'builtin-lotus:360:10'].includes(
          entry.key,
        ),
      );
      assert.equal(tenBatch.length, 3, 'stack 10s at 05:45 plus the 06:00 pair at 05:50');
      assert.deepEqual(
        tenBatch.map((entry) => entry.title),
        ['野怪堆叠', '强化神符', '莲花池'],
      );
      assert.equal(
        new Set(historyEntries.slice(0, 7).map((entry) => entry.key)).size,
        7,
        'no duplicate reminder keys in the first seven cues',
      );
      const fiftieth = historyEntries.find((entry) => entry.key === 'builtin-power:360:10')?.clock;
      assert.ok(fiftieth, '10s batch must carry its game clock');
      assert.ok(
        clockSeconds(fiftieth) >= 350 && clockSeconds(fiftieth) < 360,
        `10s batch should fire near 05:50, got ${fiftieth}`,
      );
      await page.waitForTimeout(650);
      await page.screenshot({ path: path.join(outDir, '04-ten-second-alert.png') });
      assert.deepEqual(await page.evaluate(() => window.__externalRequests), []);
      if (pipSupported) {
        await page.getByRole('button', { name: '关闭置顶小窗' }).click();
        await page.waitForFunction(() => !window.documentPictureInPicture?.window);
      }
    },
  });

  await runScenario({
    name: 'I-01 pregame: countdown is silent, horn starts the clock and the first pull cue fires at 01:00',
    async run(page) {
      // Long enough that even a slow runner can load Tesseract, observe the
      // countdown state and finish its assertions before the horn. Keep the
      // post-horn clock at 00:00 so the tracker sees the real near-zero horn
      // transition; jumping it to 00:30 would take the defensive pregame
      // recovery path and need extra samples. The first pull cue is now 01:00
      // (for the 01:15 target), leaving a full minute of OCR margin.
      await page.goto(`${baseUrl}/?demo=00:00&pregame=25`, { waitUntil: 'networkidle' });
      await page.getByRole('button', { name: /合成演示/ }).click();
      await page.waitForSelector('.dashboard-shell');
      await page.waitForFunction(
        () =>
          document
            .querySelector('[data-testid="ocr-message"]')
            ?.textContent?.includes('赛前倒计时'),
        undefined,
        { timeout: 20000 },
      );
      assert.equal(await page.locator('[data-testid="game-clock"]').innerText(), '--:--');
      assert.match(
        await page.locator('[data-testid="ocr-volatile"]').innerText(),
        /倒计时 00:\d{2}/,
      );
      assert.equal(await page.evaluate(() => window.__alertLog.length), 0);
      assert.equal(await page.locator('.upcoming-row').count(), 0);
      assert.match(
        await page.locator('[data-testid="upcoming-list"]').innerText(),
        /现在没有待触发的提醒/,
      );
      await page.screenshot({ path: path.join(outDir, '05b-pregame.png') });

      await page.waitForFunction(
        () =>
          document.querySelector('[data-testid="ocr-message"]')?.textContent ===
            '已锁定 · 本地 OCR' &&
          /^\d+:\d{2}$/.test(
            document.querySelector('[data-testid="game-clock"]')?.textContent?.trim() ?? '',
          ),
        undefined,
        { timeout: 30000 },
      );
      await page.evaluate(
        (clock) => {
          window.__lockClock = clock;
        },
        await page.locator('[data-testid="game-clock"]').innerText(),
      );
      await page.waitForFunction(() => window.__alertLog.length >= 1, undefined, {
        timeout: 90000,
      });
      const entries = await alertHistory(page);
      assert.ok(
        entries[0].key === 'builtin-pull:75:15' &&
          entries[0].lead === 15 &&
          entries[0].title === '拉野控兵线',
        `first cue after the horn must be the 01:00 pull reminder for the 01:15 target, got ${JSON.stringify(entries.slice(0, 3))}`,
      );
      assert.ok(entries[0].clock, 'first pull cue must carry its game clock');
      const cueClock = clockSeconds(entries[0].clock);
      assert.ok(
        cueClock >= 60 && cueClock <= 64,
        `first post-horn cue should fire near 01:00, got ${entries[0].clock}`,
      );
    },
  });

  await runScenario({
    name: 'manual: starts at 00:00, calibration and event-time alerts work',
    async run(page) {
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.getByRole('button', { name: /手动计时/ }).click();
      await page.waitForSelector('.dashboard-shell');
      await waitForClock(page, { source: '^00:0\\d$' }, 10000, 'manual clock start');
      assert.ok((await getClock(page)) < 10);

      await page.getByRole('button', { name: '打开提醒设置' }).click();
      await page.getByRole('dialog', { name: '提醒设置' }).waitFor();
      const alertAtEventSwitch = page.locator('.switch[aria-label^="事件时刻再提醒一次"]');
      assert.equal(await alertAtEventSwitch.getAttribute('aria-checked'), 'false');
      await alertAtEventSwitch.click();
      await page.waitForFunction(
        () =>
          document
            .querySelector('.switch[aria-label^="事件时刻再提醒一次"]')
            ?.getAttribute('aria-checked') === 'true',
      );
      await page.getByRole('button', { name: '完成' }).click();
      await page.getByRole('dialog', { name: '提醒设置' }).waitFor({ state: 'detached' });

      await page.getByRole('button', { name: '校准时钟' }).click();
      await page.getByLabel('当前游戏时间').fill('06:00');
      await page.getByRole('button', { name: '同步时钟' }).click();
      await waitForClock(page, { source: '^06:0[0-5]$' }, 10000, 'manual clock after sync');
      await page.waitForFunction(() => window.__alertLog.length >= 3, undefined, {
        timeout: 15000,
      });
      const history = alertTexts(await alertHistory(page));
      for (const title of SIX_PM_EVENTS) {
        assert.ok(
          history.some((text) => text.includes('事件时刻') && text.includes(`现在 · ${title}`)),
          `missing event-time alert for ${title}`,
        );
      }
      assert.ok(
        history.some((text) => text.includes('提前 15 秒提醒') && text.includes('拉野控兵线')),
        '06:00 should also carry the pull 15s cue for 06:15',
      );
      await page.waitForTimeout(350);
      await page.screenshot({ path: path.join(outDir, '05-manual-event-time.png') });

      const stored = await page.evaluate(() =>
        JSON.parse(localStorage.getItem('dota2-resonance:v1') ?? '{}'),
      );
      assert.equal(stored.settings?.alertAtEvent, true);
    },
  });

  await runScenario({
    name: 'custom events: input survives ticks, then create, persist, toggle, edit and delete work',
    async run(page) {
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.getByRole('button', { name: /手动计时/ }).click();
      await page.waitForSelector('.dashboard-shell');

      await page.getByRole('button', { name: '自定义事件' }).click();
      const dialog = page.getByRole('dialog', { name: '添加自定义事件' });
      await dialog.waitFor();

      await page.getByRole('button', { name: '添加事件' }).click();
      assert.match(await dialog.innerText(), /请给事件起一个名字/);

      const title = page.getByPlaceholder('例如：肉山、赏金符、我的节奏');
      const hint = page.getByPlaceholder('例如：叫队友一起打，注意敌方动向');
      await title.fill('肉山');
      await hint.click();
      await page.keyboard.type('叫队友');
      // Manual mode ticks once a second. The modal used to steal focus back to
      // the title input here, silently swallowing everything typed afterwards.
      await page.waitForTimeout(1600);
      assert.equal(
        await hint.evaluate((element) => element === document.activeElement),
        true,
        'the form must keep focus on the note field across a clock tick',
      );
      await page.keyboard.type('AB');
      assert.equal(await hint.inputValue(), '叫队友AB');

      await page.getByLabel('首次触发时间').fill('20:00');
      await page.getByRole('button', { name: '首领' }).click();
      await page.getByRole('button', { name: '赤焰' }).click();
      await page.getByRole('button', { name: '添加事件' }).click();
      await dialog.waitFor({ state: 'detached' });

      let customCard = page.locator('.event-card', { hasText: '肉山' });
      await customCard.waitFor();
      assert.match(await page.locator('[data-testid="enabled-count"]').innerText(), /6 \/ 6 开启/);
      assert.match(await customCard.innerText(), /单次 · 20:00/);

      await page.getByRole('button', { name: '自定义事件' }).click();
      await page.getByPlaceholder('例如：肉山、赏金符、我的节奏').fill('赏金符');
      await page.getByLabel('首次触发时间').fill('00:00');
      await page.getByRole('button', { name: '按间隔循环' }).click();
      await page.getByLabel('重复间隔').fill('00:05');
      await page.getByRole('button', { name: '添加事件' }).click();
      assert.match(await page.getByRole('dialog').innerText(), /重复间隔至少为 10 秒/);
      await page.getByRole('button', { name: '取消' }).click();

      await page.getByRole('switch', { name: '关闭 野怪堆叠' }).click();
      assert.equal(
        await page.getByRole('switch', { name: '开启 野怪堆叠' }).getAttribute('aria-checked'),
        'false',
      );
      assert.match(await page.locator('[data-testid="enabled-count"]').innerText(), /5 \/ 6 开启/);
      const stored = await page.evaluate(() =>
        JSON.parse(localStorage.getItem('dota2-resonance:v1') ?? '{}'),
      );
      assert.equal(stored.customRules?.length, 1);
      assert.equal(stored.customRules?.[0]?.title, '肉山');
      assert.deepEqual(stored.disabledBuiltinIds, ['builtin-stack']);

      await page.reload({ waitUntil: 'networkidle' });
      await page.getByRole('button', { name: /手动计时/ }).click();
      await page.waitForSelector('.dashboard-shell');
      customCard = page.locator('.event-card', { hasText: '肉山' });
      await customCard.waitFor();
      assert.equal(
        await page.getByRole('switch', { name: '开启 野怪堆叠' }).getAttribute('aria-checked'),
        'false',
      );
      assert.match(await page.locator('[data-testid="enabled-count"]').innerText(), /5 \/ 6 开启/);
      await page.getByRole('switch', { name: '开启 野怪堆叠' }).click();

      await page.getByRole('button', { name: '编辑 肉山' }).click();
      const editDialog = page.getByRole('dialog', { name: '编辑自定义事件' });
      await editDialog.waitFor();
      await page.getByPlaceholder('例如：肉山、赏金符、我的节奏').fill('肉山二阶段');
      await page.getByRole('button', { name: '保存修改' }).click();
      await editDialog.waitFor({ state: 'detached' });
      customCard = page.locator('.event-card', { hasText: '肉山二阶段' });
      await customCard.waitFor();

      await page.getByRole('button', { name: '删除 肉山二阶段' }).click();
      const confirm = page.getByRole('dialog', { name: '删除自定义事件？' });
      await confirm.waitFor();
      assert.match(await confirm.innerText(), /肉山二阶段/);
      await page.getByRole('button', { name: '删除事件' }).click();
      await confirm.waitFor({ state: 'detached' });
      assert.equal(await page.locator('.event-card', { hasText: '肉山二阶段' }).count(), 0);
      assert.match(await page.locator('[data-testid="enabled-count"]').innerText(), /5 \/ 5 开启/);
    },
  });

  await runScenario({
    name: 'OCR ROI: unreadable region clears the clock instead of drifting; reset recovers',
    async run(page) {
      await page.goto(`${baseUrl}/?demo=05:10`, { waitUntil: 'networkidle' });
      await page.getByRole('button', { name: /合成演示/ }).click();
      await page.waitForSelector('.dashboard-shell');
      await waitForClock(page, { source: '^05:(1\\d|2[0-4])$' }, 45000, 'OCR demo clock lock');
      const roiLayer = page.locator('.roi-layer');
      const box = await roiLayer.boundingBox();
      assert.ok(box);

      await page.mouse.move(box.x + box.width * 0.12, box.y + box.height * 0.68);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.34, box.y + box.height * 0.8, { steps: 8 });
      await page.mouse.up();
      await page.waitForFunction(
        () => {
          const text = document.querySelector('[data-testid="ocr-message"]')?.textContent ?? '';
          return text.includes('未找到时钟') || text.includes('读数异常');
        },
        undefined,
        { timeout: 25000 },
      );
      // Re-selecting the ROI starts a fresh acquisition. The stale value must
      // be cleared immediately, and no reminder may fire from an unreadable feed.
      assert.equal(await page.locator('[data-testid="game-clock"]').innerText(), '--:--');
      await page.waitForTimeout(1200);
      assert.equal(await page.locator('[data-testid="game-clock"]').innerText(), '--:--');
      assert.equal(await page.evaluate(() => window.__alertLog.length), 0);
      await page.screenshot({ path: path.join(outDir, '06-ocr-unreadable.png') });

      await page.getByRole('button', { name: '重置区域' }).click();
      await page.waitForFunction(
        () =>
          document.querySelector('[data-testid="ocr-message"]')?.textContent ===
          '已锁定 · 本地 OCR',
        undefined,
        { timeout: 20000 },
      );
      await waitForClock(page, { source: '^05:', flags: '' }, 15000, 'clock after ROI reset');
    },
  });

  await runScenario({
    name: 'responsive: no overflow or clipped text on landing and dashboard at 390/768/1280/1440',
    viewport: { width: 390, height: 844 },
    async run(page) {
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      for (const viewport of [
        { width: 390, height: 844 },
        { width: 768, height: 1024 },
        { width: 1280, height: 900 },
        { width: 1440, height: 900 },
      ]) {
        await page.setViewportSize(viewport);
        await page.waitForTimeout(150);
        const overflow = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        }));
        assert.ok(
          overflow.scrollWidth <= overflow.innerWidth + 1,
          `landing overflows at ${viewport.width}px: ${overflow.scrollWidth} > ${overflow.innerWidth}`,
        );
        await assertLightChrome(page, `landing ${viewport.width}`);
        await assertNoClippedText(page, `landing ${viewport.width}`);
        if (viewport.width === 390) {
          await page.screenshot({
            path: path.join(outDir, '07-landing-mobile.png'),
            fullPage: true,
          });
        }
      }

      await page.getByRole('button', { name: /合成演示/ }).click();
      await page.waitForSelector('.capture-card');
      await page.waitForSelector('.upcoming-row');
      for (const viewport of [
        { width: 390, height: 844 },
        { width: 768, height: 1024 },
        { width: 1280, height: 900 },
        { width: 1440, height: 900 },
      ]) {
        await page.setViewportSize(viewport);
        await page.waitForTimeout(200);
        const overflow = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        }));
        assert.ok(
          overflow.scrollWidth <= overflow.innerWidth + 1,
          `capture dashboard overflows at ${viewport.width}px: ${overflow.scrollWidth} > ${overflow.innerWidth}`,
        );
        await assertLightChrome(page, `capture dashboard ${viewport.width}`);
        await assertNoClippedText(page, `capture dashboard ${viewport.width}`);
      }

      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.getByRole('button', { name: /手动计时/ }).click();
      await page.waitForSelector('.dashboard-shell');
      for (const viewport of [
        { width: 390, height: 844 },
        { width: 768, height: 1024 },
        { width: 1280, height: 900 },
        { width: 1440, height: 900 },
      ]) {
        await page.setViewportSize(viewport);
        await page.waitForTimeout(150);
        const overflow = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        }));
        assert.ok(
          overflow.scrollWidth <= overflow.innerWidth + 1,
          `dashboard overflows at ${viewport.width}px: ${overflow.scrollWidth} > ${overflow.innerWidth}`,
        );
        await assertLightChrome(page, `dashboard ${viewport.width}`);
        await assertNoClippedText(page, `dashboard ${viewport.width}`);
        if (viewport.width === 390) {
          await page.screenshot({
            path: path.join(outDir, '08-dashboard-mobile.png'),
            fullPage: true,
          });
        }
        if (viewport.width === 768) {
          await page.screenshot({
            path: path.join(outDir, '09-dashboard-tablet.png'),
            fullPage: true,
          });
        }
      }
    },
  });
} finally {
  activeScenario = null;
  if (browser) await browser.close().catch(() => undefined);
  if (serverProcess) {
    serverProcess.kill();
    await sleep(250);
  }
}

const failed = results.filter((result) => !result.ok);
console.log('\n==========================================');
console.log(`E2E summary: ${results.length - failed.length}/${results.length} checks passed`);
if (failures > 0) {
  console.log('Failures:');
  for (const failure of failed) console.log(` - ${failure.name}: ${failure.error}`);
  process.exitCode = 1;
}
