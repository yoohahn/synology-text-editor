/**
 * Regenerates the README screenshots in docs/screenshots/ by driving the real
 * UI in Chromium against the mock DSM server (in-memory demo files only).
 *
 * Usage: make screenshots
 */
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { createMockDsmServer } from '../tests/helpers/mock-dsm-server.mjs';
import { expectDoc, openPath } from '../tests/e2e/helpers.js';

const outDir = fileURLToPath(new URL('../docs/screenshots/', import.meta.url));
await mkdir(outDir, { recursive: true });

const { server, state } = createMockDsmServer();
// Fixed file times keep the images identical between runs unless the UI changes.
const demoMtime = Date.UTC(2026, 0, 15, 9, 30) / 1000;
for (const entry of state.fs.values()) entry.mtime = demoMtime;
await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', resolve);
});
const url = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch();

async function shoot(name, colorScheme, route, run) {
  const context = await browser.newContext({
    viewport: { width: 1200, height: 720 },
    deviceScaleFactor: 2,
    colorScheme,
    // Turns off CSS transitions, so nothing is captured halfway through one.
    reducedMotion: 'reduce',
    locale: 'en-GB',
    timezoneId: 'UTC',
  });
  const page = await context.newPage();
  await page.goto(`${url}${route}`);
  await run(page);
  await page.mouse.move(0, 0);
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${outDir}${name}.png` });
  await context.close();
  console.log(`docs/screenshots/${name}.png`);
}

try {
  await shoot('editor-light', 'light', '/', async (page) => {
    await openPath(page, '/home/samples/app.js');
    await expectDoc(page, 'app.js');
  });

  await shoot('editor-dark', 'dark', '/', async (page) => {
    await openPath(page, '/home/samples/Widget.tsx');
    await expectDoc(page, 'Widget.tsx');
  });

  const desktop = `/mock/login?next=${encodeURIComponent('/mock/desktop')}`;
  await shoot('unsaved-changes', 'light', desktop, async (page) => {
    const app = page.frameLocator('#mock-window iframe');
    await openPath(app, '/home/samples/deploy.sh');
    await expectDoc(app, 'deploy.sh');
    const area = app.locator('#editor-textarea');
    await area.fill(`${await area.inputValue()}echo "Deployed"\n`);
    await page.locator('#mock-window-close').click();
    await app.locator('#modal-action-save').waitFor();
  });
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
