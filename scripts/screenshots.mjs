import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright-core';

const baseUrl = process.env.APP_URL ?? 'http://127.0.0.1:4173';
const chromePath =
  process.env.CHROME_PATH ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const outDir = path.resolve('docs/screenshots');
await mkdir(outDir, { recursive: true });

const browser = await chromium.launch({
  executablePath: chromePath,
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required', '--font-render-hinting=none'],
});
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
  colorScheme: 'dark',
  locale: 'zh-CN',
});
await context.addInitScript(() => {
  window.__toastCount = 0;
  const install = () => {
    const seen = new WeakSet();
    const scan = () => {
      document.querySelectorAll('.toast').forEach((element) => {
        if (seen.has(element)) return;
        seen.add(element);
        window.__toastCount += 1;
      });
    };
    new MutationObserver(scan).observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
    scan();
  };
  if (document.documentElement) install();
  else document.addEventListener('DOMContentLoaded', install, { once: true });
});
const page = await context.newPage();
await page.goto(baseUrl, { waitUntil: 'networkidle' });
await page.evaluate(() => document.fonts.ready);
await page.waitForTimeout(400);
await page.screenshot({ path: path.join(outDir, 'landing.png') });

await page.goto(`${baseUrl}/?demo=05:30`, { waitUntil: 'networkidle' });
await page.getByRole('button', { name: /合成演示/ }).click();
await page.waitForSelector('.dashboard-shell');
await page.waitForFunction(
  () => {
    const text = document.querySelector('[data-testid="game-clock"]')?.textContent?.trim() ?? '';
    return /^\d+:\d{2}$/.test(text);
  },
  undefined,
  { timeout: 45000 },
);
await page.waitForTimeout(500);
await page.screenshot({ path: path.join(outDir, 'dashboard.png') });

await page.waitForFunction(() => window.__toastCount >= 4, undefined, { timeout: 30000 });
await page.waitForTimeout(700);
await page.screenshot({ path: path.join(outDir, 'alerts.png') });

console.log('screenshots written to', outDir);
await browser.close();
