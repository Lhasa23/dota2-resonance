import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const baseUrl = process.env.APP_URL ?? 'http://127.0.0.1:4173';
const chromePath =
  process.env.CHROME_PATH ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const outDir = path.resolve('artifacts/e2e');
await mkdir(outDir, { recursive: true });

const browser = await chromium.launch({
  executablePath: chromePath,
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required', '--font-render-hinting=none'],
});

const results = [];
let failures = 0;

async function step(name, fn) {
  const started = Date.now();
  try {
    await fn();
    results.push({ name, ok: true, ms: Date.now() - started });
    console.log(`PASS  ${name} (${Date.now() - started}ms)`);
  } catch (error) {
    failures += 1;
    results.push({ name, ok: false, ms: Date.now() - started, error: error.message });
    console.log(`FAIL  ${name}: ${error.message}`);
  }
}

async function newContext(viewport = { width: 1440, height: 900 }) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 1,
    colorScheme: 'dark',
    locale: 'zh-CN',
  });
  await context.addInitScript(() => {
    window.__toastLog = [];
    window.__externalRequests = [];
    const originalFetch = window.fetch.bind(window);
    window.fetch = (...args) => {
      const raw = args[0];
      const url = typeof raw === 'string' ? raw : raw?.url ?? '';
      if (url && !url.startsWith(window.location.origin) && !url.startsWith('blob:') && !url.startsWith('data:')) {
        window.__externalRequests.push(String(url));
      }
      return originalFetch(...args);
    };
    const installObserver = () => {
      const seen = new WeakSet();
      const scan = () => {
        document.querySelectorAll('.toast').forEach((element) => {
          if (seen.has(element)) return;
          seen.add(element);
          window.__toastLog.push({ text: element.innerText.replace(/\s+/g, ' ').trim() });
        });
      };
      new MutationObserver(scan).observe(document.documentElement, {
        childList: true,
        subtree: true,
      });
      scan();
    };
    if (document.documentElement) installObserver();
    else document.addEventListener('DOMContentLoaded', installObserver, { once: true });
  });
  const page = await context.newPage();
  const consoleErrors = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.message}`));
  return { context, page, consoleErrors };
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
    const clock = await page.locator('[data-testid="game-clock"]').innerText().catch(() => 'n/a');
    throw new Error(`${label} timed out (clock=${clock}; wanted /${predicate.source}/): ${error.message}`);
  }
}

function clockSeconds(text) {
  const [minutes, seconds] = text.trim().split(':').map(Number);
  return minutes * 60 + seconds;
}

async function getClock(page) {
  return clockSeconds(await page.locator('[data-testid="game-clock"]').innerText());
}

async function waitForClockAtLeast(page, targetSeconds, timeout = 60000) {
  await page.waitForFunction(
    (target) => {
      const element = document.querySelector('[data-testid="game-clock"]');
      const text = element?.textContent?.trim() ?? '';
      if (!/^\d+:\d{2}$/.test(text)) return false;
      const [minutes, seconds] = text.split(':').map(Number);
      return minutes * 60 + seconds >= target;
    },
    targetSeconds,
    { timeout },
  );
}

/* --------------------------------------------------------------------------
   1. Landing screen + presentation sanity
   -------------------------------------------------------------------------- */
{
  const { context, page, consoleErrors } = await newContext();
  await step('landing: renders core actions without console errors', async () => {
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.title(), '遗迹回响 · Dota 2 节奏提醒');
    await page.getByRole('button', { name: /捕获 Dota 2 窗口/ }).waitFor();
    await page.getByRole('button', { name: /合成演示/ }).waitFor();
    await page.getByRole('button', { name: /手动计时/ }).waitFor();
    const bodyText = await page.locator('body').innerText();
    assert.match(bodyText, /7\.42a/);
    assert.match(bodyText, /20 秒/);
    assert.match(bodyText, /10 秒/);
    assert.match(bodyText, /本地/);
    assert.deepEqual(consoleErrors, []);
    await page.screenshot({ path: path.join(outDir, '01-landing.png') });
  });
  await context.close();
}

/* --------------------------------------------------------------------------
   2. Demo: real capture → OCR path, alert history, screenshot, PiP, multi-event
   -------------------------------------------------------------------------- */
{
  const { context, page, consoleErrors } = await newContext();
  await step('demo: OCR locks and computes reminders and PiP from the synthetic stream', async () => {
    await page.goto(`${baseUrl}/?demo=05:30`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /合成演示/ }).click();
    await page.waitForSelector('.dashboard-shell');
    await waitForClock(page, { source: '^05:3\\d$' }, 45000, 'demo clock lock');
    assert.equal(await page.locator('[data-testid="ocr-message"]').innerText(), '已锁定 · 本地 OCR');
    const upcoming = await page.locator('[data-testid="upcoming-list"]').innerText();
    assert.match(upcoming, /拉野控兵线/);
    assert.match(upcoming, /强化神符/);
    assert.match(upcoming, /莲花池/);
    assert.match(upcoming, /野怪堆叠/);
    assert.match(await page.locator('[data-testid="next-title"]').innerText(), /拉野控兵线|强化神符/);

    const pipSupported = await page.evaluate(() => 'documentPictureInPicture' in window);
    if (pipSupported) {
      await page.getByRole('button', { name: '打开置顶小窗' }).click();
      await page.waitForFunction(() => Boolean(window.documentPictureInPicture?.window), undefined, {
        timeout: 10000,
      });
      const pip = await page.evaluate(() => {
        const win = window.documentPictureInPicture.window;
        const doc = win.document;
        return {
          title: doc.title,
          clock: doc.getElementById('pip-clock')?.textContent,
          next: doc.getElementById('pip-next-title')?.textContent,
          rows: doc.querySelectorAll('.pip-row').length,
        };
      });
      assert.equal(pip.title, '遗迹回响 · 实时提醒');
      assert.match(pip.clock ?? '', /^\d{2}:\d{2}$/);
      assert.ok((pip.rows ?? 0) >= 1);
      assert.equal(await page.getByRole('button', { name: '关闭置顶小窗' }).count(), 1);
    }

    await page.waitForFunction(() => window.__toastLog.length >= 4, undefined, { timeout: 30000 });
    const firstBatch = await page.evaluate(() => window.__toastLog.map((entry) => entry.text));
    assert.equal(firstBatch.length >= 4, true);
    assert.ok(firstBatch.some((text) => text.includes('提前 10 秒提醒') && text.includes('拉野控兵线')));
    const twentyBatch = firstBatch.filter((text) => text.includes('提前 20 秒提醒'));
    assert.equal(twentyBatch.length, 3, 'three 20s alerts fire at 05:40');
    assert.ok(twentyBatch[0].includes('强化神符'));
    assert.ok(twentyBatch[1].includes('莲花池'));
    assert.ok(twentyBatch[2].includes('野怪堆叠'));
    assert.ok(twentyBatch.every((text) => text.includes('20 秒后')));

    if (pipSupported) {
      const pipFlash = await page.evaluate(() => {
        const doc = window.documentPictureInPicture.window.document;
        return {
          on: doc.getElementById('pip-flash')?.classList.contains('is-on'),
          title: doc.getElementById('pip-flash-title')?.textContent,
        };
      });
      assert.equal(pipFlash.on, true);
      assert.match(pipFlash.title ?? '', /20 秒后/);
    }
    await page.waitForTimeout(650);
    await page.screenshot({ path: path.join(outDir, '03-multi-alert.png') });

    // Wait for the 10s batch at 05:50 to appear.
    await page.waitForFunction(() => window.__toastLog.length >= 7, undefined, { timeout: 30000 });
    const history = await page.evaluate(() => window.__toastLog.map((entry) => entry.text));
    const tenBatch = history.filter(
      (text) =>
        text.includes('提前 10 秒提醒') &&
        text.includes('10 秒后') &&
        ['强化神符', '莲花池', '野怪堆叠'].some((title) => text.includes(title)),
    );
    assert.equal(tenBatch.length, 3, 'three 10s alerts fire at 05:50');
    assert.ok(tenBatch[0].includes('强化神符'));
    assert.ok(tenBatch[1].includes('莲花池'));
    assert.ok(tenBatch[2].includes('野怪堆叠'));
    assert.equal(new Set(history.slice(0, 7)).size, 7, 'no duplicate reminder texts in the first seven alerts');
    const clockNow = await getClock(page);
    assert.ok(clockNow >= 350 && clockNow < 360, `expected 05:50-05:59 at the 10s batch, got ${clockNow}`);
    await page.waitForTimeout(650);
    await page.screenshot({ path: path.join(outDir, '04-ten-second-alert.png') });
    assert.deepEqual(consoleErrors, []);
    assert.deepEqual(await page.evaluate(() => window.__externalRequests), []);
    if (pipSupported) {
      await page.getByRole('button', { name: '关闭置顶小窗' }).click();
      await page.waitForFunction(() => !window.documentPictureInPicture?.window);
    }
  });
  await context.close();
}

/* --------------------------------------------------------------------------
   3. Manual mode, settings, calibration, notification-rule toggle
   -------------------------------------------------------------------------- */
{
  const { context, page, consoleErrors } = await newContext();
  await step('manual: starts at 00:00, calibration and event-time alerts work', async () => {
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /手动计时/ }).click();
    await page.waitForSelector('.dashboard-shell');
    await waitForClock(page, { source: '^00:0\\d$' }, 10000, 'manual clock start');
    const firstClock = await getClock(page);
    assert.ok(firstClock < 10);

    await page.getByRole('button', { name: '打开提醒设置' }).click();
    await page.getByRole('dialog', { name: '提醒设置' }).waitFor();
    const alertAtEventSwitch = page.locator('.switch[aria-label^="事件时刻再提醒一次"]');
    assert.equal(await alertAtEventSwitch.getAttribute('aria-checked'), 'false');
    await alertAtEventSwitch.click();
    try {
      await page.waitForFunction(
        () =>
          document.querySelector('.switch[aria-label^="事件时刻再提醒一次"]')?.getAttribute('aria-checked') ===
          'true',
      );
    } catch (error) {
      throw new Error(`event-time switch did not turn on: ${error.message}`);
    }
    await page.getByRole('button', { name: '完成' }).click();
    await page.getByRole('dialog', { name: '提醒设置' }).waitFor({ state: 'detached' });

    // 06:00 is both power-rune, lotus and stack refresh time; event-time cues fire once.
    await page.getByRole('button', { name: '校准时钟' }).click();
    await page.getByLabel('当前游戏时间').fill('06:00');
    await page.getByRole('button', { name: '同步时钟' }).click();
    await waitForClock(page, { source: '^06:0[0-5]$' }, 10000, 'manual clock after sync');
    await page.waitForFunction(() => window.__toastLog.length >= 3, undefined, { timeout: 5000 });
    const history = await page.evaluate(() => window.__toastLog.map((entry) => entry.text));
    for (const title of ['强化神符', '莲花池', '野怪堆叠']) {
      assert.ok(
        history.some((text) => text.includes('事件时刻') && text.includes(`现在 · ${title}`)),
        `missing event-time toast for ${title}`,
      );
    }
    await page.waitForTimeout(350);
    await page.screenshot({ path: path.join(outDir, '05-manual-event-time.png') });

    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('dota2-resonance:v1') ?? '{}'));
    assert.equal(stored.settings?.alertAtEvent, true);
    assert.deepEqual(consoleErrors, []);
  });
  await context.close();
}

/* --------------------------------------------------------------------------
   4. Custom events CRUD + persistence + enable state
   -------------------------------------------------------------------------- */
{
  const { context, page, consoleErrors } = await newContext();
  await step('custom events: create, validate, persist, toggle, edit and delete', async () => {
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /手动计时/ }).click();
    await page.waitForSelector('.dashboard-shell');

    await page.getByRole('button', { name: '自定义事件' }).click();
    const dialog = page.getByRole('dialog', { name: '添加自定义事件' });
    await dialog.waitFor();

    // Validation: empty title must not save.
    await page.getByRole('button', { name: '添加事件' }).click();
    assert.match(await dialog.innerText(), /请给事件起一个名字/);

    await page.getByPlaceholder('例如：肉山、赏金符、我的节奏').fill('肉山');
    await page.getByPlaceholder('例如：叫队友一起打，注意敌方动向').fill('叫队友一起打，注意敌方动向');
    await page.getByLabel('首次触发时间').fill('20:00');
    await page.getByRole('button', { name: '首领' }).click();
    await page.getByRole('button', { name: '赤焰' }).click();
    await page.getByRole('button', { name: '添加事件' }).click();
    await dialog.waitFor({ state: 'detached' });

    let customCard = page.locator('.event-card', { hasText: '肉山' });
    await customCard.waitFor();
    assert.match(await page.locator('[data-testid="enabled-count"]').innerText(), /6 \/ 6 开启/);
    assert.match(await customCard.innerText(), /单次 · 20:00/);

    // Add a second periodic event; no need to save it, just validate the repeat field.
    await page.getByRole('button', { name: '自定义事件' }).click();
    await page.getByPlaceholder('例如：肉山、赏金符、我的节奏').fill('赏金符');
    await page.getByLabel('首次触发时间').fill('00:00');
    await page.getByRole('button', { name: '按间隔循环' }).click();
    await page.getByLabel('重复间隔').fill('00:05');
    await page.getByRole('button', { name: '添加事件' }).click();
    assert.match(await page.getByRole('dialog').innerText(), /重复间隔至少为 10 秒/);
    await page.getByRole('button', { name: '取消' }).click();

    // Disable a built-in event and check state is persisted after reload.
    await page.getByRole('switch', { name: '关闭 野怪堆叠' }).click();
    assert.equal(await page.getByRole('switch', { name: '开启 野怪堆叠' }).getAttribute('aria-checked'), 'false');
    assert.match(await page.locator('[data-testid="enabled-count"]').innerText(), /5 \/ 6 开启/);
    const storedBeforeReload = await page.evaluate(() =>
      JSON.parse(localStorage.getItem('dota2-resonance:v1') ?? '{}'),
    );
    assert.equal(storedBeforeReload.customRules?.length, 1);
    assert.equal(storedBeforeReload.customRules?.[0]?.title, '肉山');
    assert.deepEqual(storedBeforeReload.disabledBuiltinIds, ['builtin-stack']);

    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /手动计时/ }).click();
    await page.waitForSelector('.dashboard-shell');
    customCard = page.locator('.event-card', { hasText: '肉山' });
    await customCard.waitFor();
    assert.equal(await page.getByRole('switch', { name: '开启 野怪堆叠' }).getAttribute('aria-checked'), 'false');
    assert.match(await page.locator('[data-testid="enabled-count"]').innerText(), /5 \/ 6 开启/);
    await page.getByRole('switch', { name: '开启 野怪堆叠' }).click();

    // Edit.
    await page.getByRole('button', { name: '编辑 肉山' }).click();
    const editDialog = page.getByRole('dialog', { name: '编辑自定义事件' });
    await editDialog.waitFor();
    await page.getByPlaceholder('例如：肉山、赏金符、我的节奏').fill('肉山二阶段');
    await page.getByRole('button', { name: '保存修改' }).click();
    await editDialog.waitFor({ state: 'detached' });
    customCard = page.locator('.event-card', { hasText: '肉山二阶段' });
    await customCard.waitFor();

    // Delete with confirmation.
    await page.getByRole('button', { name: '删除 肉山二阶段' }).click();
    const confirm = page.getByRole('dialog', { name: '删除自定义事件？' });
    await confirm.waitFor();
    assert.match(await confirm.innerText(), /肉山二阶段/);
    await page.getByRole('button', { name: '删除事件' }).click();
    await confirm.waitFor({ state: 'detached' });
    assert.equal(await page.locator('.event-card', { hasText: '肉山二阶段' }).count(), 0);
    assert.match(await page.locator('[data-testid="enabled-count"]').innerText(), /5 \/ 5 开启/);
    assert.deepEqual(consoleErrors, []);
  });
  await context.close();
}

/* --------------------------------------------------------------------------
   5. ROI recalibration / failure path
   -------------------------------------------------------------------------- */
{
  const { context, page, consoleErrors } = await newContext();
  await step('OCR ROI: an empty region stops false updates and reset recovers', async () => {
    await page.goto(`${baseUrl}/?demo=05:30`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /合成演示/ }).click();
    await page.waitForSelector('.dashboard-shell');
    await waitForClock(page, { source: '^05:3\\d$' }, 45000, 'OCR demo clock lock');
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
      { timeout: 10000 },
    );
    const frozenClock = await getClock(page);
    await page.waitForTimeout(1600);
    assert.equal(await getClock(page), frozenClock, 'clock must not advance when no clock is readable');
    await page.screenshot({ path: path.join(outDir, '06-ocr-unreadable.png') });

    await page.getByRole('button', { name: '重置区域' }).click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="ocr-message"]')?.textContent === '已锁定 · 本地 OCR',
      undefined,
      { timeout: 12000 },
    );
    await page.waitForFunction(
      (before) => {
        const text = document.querySelector('[data-testid="game-clock"]')?.textContent?.trim() ?? '';
        if (!/^\d+:\d{2}$/.test(text)) return false;
        const [m, s] = text.split(':').map(Number);
        return m * 60 + s > before;
      },
      frozenClock,
      { timeout: 10000 },
    );
    assert.deepEqual(consoleErrors, []);
  });
  await context.close();
}

/* --------------------------------------------------------------------------
   6. Responsive overflow checks + screenshots
   -------------------------------------------------------------------------- */
{
  const { context, page } = await newContext({ width: 390, height: 844 });
  await step('responsive: no horizontal overflow on landing and dashboard at 390/768/1280', async () => {
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    for (const viewport of [
      { width: 390, height: 844 },
      { width: 768, height: 1024 },
      { width: 1280, height: 900 },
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
      if (viewport.width === 390) {
        await page.screenshot({ path: path.join(outDir, '07-landing-mobile.png'), fullPage: true });
      }
    }

    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: /手动计时/ }).click();
    await page.waitForSelector('.dashboard-shell');
    for (const viewport of [
      { width: 390, height: 844 },
      { width: 768, height: 1024 },
      { width: 1280, height: 900 },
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
      if (viewport.width === 390) {
        await page.screenshot({ path: path.join(outDir, '08-dashboard-mobile.png'), fullPage: true });
      }
      if (viewport.width === 768) {
        await page.screenshot({ path: path.join(outDir, '09-dashboard-tablet.png'), fullPage: true });
      }
    }
  });
  await context.close();
}

await browser.close();

const failed = results.filter((result) => !result.ok);
console.log('\n==========================================');
console.log(`E2E summary: ${results.length - failed.length}/${results.length} checks passed`);
if (failures > 0) {
  console.log('Failures:');
  for (const failure of failed) console.log(` - ${failure.name}: ${failure.error}`);
  process.exitCode = 1;
}
