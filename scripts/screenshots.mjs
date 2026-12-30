import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { resolveBrowserPath } from './browser.mjs';

const baseUrl = process.env.APP_URL ?? 'http://127.0.0.1:4173';
const outDir = path.resolve('docs/screenshots');
await mkdir(outDir, { recursive: true });

const browser = await chromium.launch({
  executablePath: resolveBrowserPath(),
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required', '--font-render-hinting=none'],
});
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
  colorScheme: 'light',
  locale: 'zh-CN',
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

const pipSupported = await page.evaluate(() => 'documentPictureInPicture' in window);
if (pipSupported) {
  await page.getByRole('button', { name: '打开置顶小窗' }).click();
  await page.waitForFunction(() => Boolean(window.documentPictureInPicture?.window), undefined, {
    timeout: 10000,
  });
  await page.waitForTimeout(500);
  const pipPage = context.pages().find((item) => item !== page);
  if (pipPage) {
    // Playwright inherits the main viewport for the PiP target. Resize it to
    // the actual Document PiP window before capturing the screenshot.
    await pipPage.setViewportSize({ width: 382, height: 330 });
    await pipPage.waitForTimeout(200);
    await pipPage.screenshot({ path: path.join(outDir, 'pip.png') });
  }
  await page.getByRole('button', { name: '关闭置顶小窗' }).click();
  await page.waitForFunction(() => !window.documentPictureInPicture?.window);
}

await page.goto(baseUrl, { waitUntil: 'networkidle' });
await page.getByRole('button', { name: /手动计时/ }).click();
await page.waitForSelector('.dashboard-shell');
await page.waitForTimeout(350);
await page.getByRole('button', { name: '打开提醒设置' }).click();
await page.getByRole('dialog', { name: '提醒设置' }).waitFor();
await page.waitForTimeout(450);
await page.screenshot({ path: path.join(outDir, 'settings.png') });
await page.getByRole('button', { name: '完成' }).click();
await page.getByRole('dialog', { name: '提醒设置' }).waitFor({ state: 'detached' });

await page.getByRole('button', { name: '自定义事件' }).click();
await page.getByRole('dialog', { name: '添加自定义事件' }).waitFor();
await page.waitForTimeout(450);
await page.screenshot({ path: path.join(outDir, 'custom-event.png') });

console.log('screenshots written to', outDir);
await browser.close();
