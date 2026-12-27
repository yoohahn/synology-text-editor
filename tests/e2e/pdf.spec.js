import { test, expect } from './fixtures.js';
import { launchApp, openPath, expectDoc } from './helpers.js';

// The default headless shell has no PDF viewer; the full Chromium build does.
test.use({ channel: 'chromium' });

test('shows a PDF in the browser viewer and removes it when another file opens', async ({ page, mock }) => {
  await launchApp(page, mock);
  await openPath(page, '/home/manual.pdf');
  await expectDoc(page, 'manual.pdf');
  const frame = page.locator('#pdf-panel iframe');
  await expect(frame).toBeVisible();
  await expect(page.locator('#file-encoding')).toHaveText('PDF');
  await expect(page.locator('#doc-status')).toHaveText('PDF — view only');
  await expect(page.locator('#save-button')).toBeHidden();
  await expect(page.locator('#download-button')).toBeEnabled();
  await expect(page.locator('#text-panel')).toBeHidden();
  // Chromium's viewer runs in its own extension frame, which is missing if the PDF was blocked.
  await expect.poll(() => page.frames().some((f) => f.url().startsWith('chrome-extension://'))).toBe(true);
  const box = await frame.boundingBox();
  const panel = await page.locator('#pdf-panel').boundingBox();
  expect(box).toEqual(panel);

  await openPath(page, '/home/notes.txt');
  await expectDoc(page, 'notes.txt');
  await expect(frame).toHaveCount(0);
  await expect(page.locator('#text-panel')).toBeVisible();
});
