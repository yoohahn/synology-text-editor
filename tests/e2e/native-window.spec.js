import { test, expect } from './fixtures.js';
import { openPath, expectDoc, externalWrite, setSessionValid } from './helpers.js';

/** Open the mock DSM desktop, which boots the real ui/config + dsm-wrapper.js in a mock AppWindow. */
async function launchNativeWindow(page, mock) {
  await page.goto(`${mock.url}/mock/login?next=${encodeURIComponent('/mock/desktop')}`);
  await expect(page.locator('html')).toHaveAttribute('data-mock-shell', 'ready');
  const frame = page.frameLocator('#mock-window iframe');
  await expect(frame.locator('#connection-status')).toHaveAttribute('data-state', 'connected');
  await expect(frame.locator('#connection-label')).toHaveText('Connected');
  await expect(frame.locator('#file-list')).toBeVisible();
  return frame;
}

test('opens TextEditor inside a native DSM AppWindow and keeps title and dirty state in sync', async ({
  page,
  mock,
}) => {
  const frame = await launchNativeWindow(page, mock);

  // The window comes from ui/config + dsm-wrapper.js, not a pop-up/new tab.
  await expect(page.locator('#mock-window-title')).toHaveText('TextEditor');
  const initial = await page.evaluate(() => window.mockShell.snapshot());
  expect(initial.open).toBe(true);
  expect(initial.dirty).toBe(false);
  expect(initial.title).toBe('TextEditor');
  expect(initial.iframeSrc).toContain('/webman/3rdparty/simpletexteditor/index.html?');

  const windowTitle = page.locator('#mock-window-title');
  const iframe = page.locator('#mock-window iframe');
  const status = await page.evaluate(() => window.mockShell.snapshot());

  // Click-to-front workaround: clicking the desktop makes the iframe
  // click-through while the window is inactive, and clicking the window
  // (its title bar or frame) restores iframe interaction.
  await expect(iframe).toHaveCSS('pointer-events', 'auto');
  await page.mouse.click(4, 4);
  await expect(iframe).toHaveCSS('pointer-events', 'none');
  await windowTitle.click();
  await expect(iframe).toHaveCSS('pointer-events', 'auto');

  await openPath(frame, '/home/notes.txt');
  await expectDoc(frame, 'notes.txt');
  await expect(windowTitle).toHaveText('notes.txt — TextEditor');
  expect(status).toMatchObject({ dirty: false });

  const area = frame.locator('#editor-textarea');
  await expect(area).toHaveValue('Café notes — naïve résumé\n日本語のテキストも編集できます。\n');
  const hostUnloadPrevented = () =>
    page.evaluate(() => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    });
  expect(await hostUnloadPrevented()).toBe(false);

  await area.fill('Edited inside the native DSM window\n');
  await expect(frame.locator('#doc-status')).toHaveText('Unsaved changes');
  await expect(windowTitle).toHaveText('● notes.txt — TextEditor');
  await expect.poll(() => page.evaluate(() => window.mockShell.snapshot().dirty)).toBe(true);
  expect(await hostUnloadPrevented()).toBe(true);

  await frame.locator('#save-button').click();
  await expect(frame.locator('#doc-status')).toHaveText('All changes saved');
  await expect(windowTitle).toHaveText('notes.txt — TextEditor');
  await expect.poll(() => page.evaluate(() => window.mockShell.snapshot().dirty)).toBe(false);
  expect(await hostUnloadPrevented()).toBe(false);
  expect(mock.state.fs.get('/home/notes.txt').content.toString('utf8')).toBe(
    'Edited inside the native DSM window\n',
  );

  // A clean window closes immediately with the native close button.
  await page.locator('#mock-window-close').click();
  await expect(page.locator('#mock-window')).toHaveCount(0);
  expect(await page.evaluate(() => window.mockShell.snapshot().open)).toBe(false);
});

test('keeps a dirty native window open when closing is cancelled, and discards on request', async ({
  page,
  mock,
}) => {
  const frame = await launchNativeWindow(page, mock);
  await openPath(frame, '/home/notes.txt');
  await expectDoc(frame, 'notes.txt');

  const original = mock.state.fs.get('/home/notes.txt').content.toString('utf8');
  const area = frame.locator('#editor-textarea');
  await area.fill('Unsaved native edit\n');
  await expect(frame.locator('#doc-status')).toHaveText('Unsaved changes');
  await expect(page.locator('#mock-window-title')).toHaveText('● notes.txt — TextEditor');

  // Closing a dirty window asks inside the app; the DSM window stays open.
  await page.locator('#mock-window-close').click();
  const modal = frame.locator('#modal-backdrop');
  await expect(modal).toBeVisible();
  await expect(frame.locator('#modal-title')).toHaveText('Unsaved changes');
  await expect(frame.locator('#modal-body')).toContainText('"notes.txt" has unsaved changes.');
  await expect(frame.locator('#modal-action-save')).toBeFocused();
  await expect(page.locator('#mock-window')).toHaveCount(1);
  expect(await page.evaluate(() => window.mockShell.snapshot().open)).toBe(true);

  // Cancel keeps the window, the edits and the clean/unsaved state.
  await frame.locator('#modal-action-cancel').click();
  await expect(modal).toBeHidden();
  await expect(area).toHaveValue('Unsaved native edit\n');
  await expect(page.locator('#mock-window')).toHaveCount(1);
  await expect(page.locator('#mock-window-title')).toHaveText('● notes.txt — TextEditor');
  expect(mock.state.log.filter((entry) => entry.api === 'SYNO.FileStation.Upload')).toHaveLength(0);

  // Closing again and choosing "Close without saving" closes the native window
  // without writing the edit to the NAS.
  await page.locator('#mock-window-close').click();
  await expect(modal).toBeVisible();
  await frame.locator('#modal-action-discard').click();
  await expect(page.locator('#mock-window')).toHaveCount(0);
  expect(await page.evaluate(() => window.mockShell.snapshot().open)).toBe(false);
  expect(mock.state.fs.get('/home/notes.txt').content.toString('utf8')).toBe(original);
  expect(mock.state.log.filter((entry) => entry.api === 'SYNO.FileStation.Upload')).toHaveLength(0);
});

test('saves and then closes the native window via "Save & close"', async ({ page, mock }) => {
  const frame = await launchNativeWindow(page, mock);
  await openPath(frame, '/home/notes.txt');
  await expectDoc(frame, 'notes.txt');

  await frame.locator('#editor-textarea').fill('Saved while closing the native window\n');
  await expect(frame.locator('#doc-status')).toHaveText('Unsaved changes');

  await page.locator('#mock-window-close').click();
  const modal = frame.locator('#modal-backdrop');
  await expect(modal).toBeVisible();
  await frame.locator('#modal-action-save').click();

  await expect(page.locator('#mock-window')).toHaveCount(0);
  expect(await page.evaluate(() => window.mockShell.snapshot().open)).toBe(false);
  expect(mock.state.fs.get('/home/notes.txt').content.toString('utf8')).toBe(
    'Saved while closing the native window\n',
  );
  const uploads = mock.state.log.filter((entry) => entry.api === 'SYNO.FileStation.Upload');
  expect(uploads).toHaveLength(1);
  expect(uploads[0]).toMatchObject({ folder: '/home', filename: 'notes.txt', overwrite: 'true' });
});

test('"Save & close" keeps the native window open if the save conflict is cancelled', async ({
  page,
  mock,
}) => {
  const frame = await launchNativeWindow(page, mock);
  await openPath(frame, '/home/notes.txt');
  await expectDoc(frame, 'notes.txt');

  const original = mock.state.fs.get('/home/notes.txt').content.toString('utf8');
  const serverEdit = original.replace('Café', 'Cafè');
  await frame.locator('#editor-textarea').fill('Local conflicting edit\n');
  await externalWrite(mock, '/home/notes.txt', serverEdit);

  await page.locator('#mock-window-close').click();
  const modalBackdrop = frame.locator('#modal-backdrop');
  const modalTitle = frame.locator('#modal-title');
  await expect(modalBackdrop).toBeVisible();
  await expect(modalTitle).toHaveText('Unsaved changes');
  await frame.locator('#modal-action-save').click();

  // The conflict dialog replaces the close dialog; cancelling it must leave
  // the window open and the local edit intact.
  await expect(modalTitle).toHaveText('File changed on the NAS');
  await expect(page.locator('#mock-window')).toHaveCount(1);
  await frame.locator('#modal-action-cancel').click();
  await expect(modalBackdrop).toBeHidden();
  await expect(frame.locator('#doc-status')).toHaveText('Unsaved changes');
  await expect(page.locator('#mock-window-title')).toHaveText('● notes.txt — TextEditor');
  expect(mock.state.log.filter((entry) => entry.api === 'SYNO.FileStation.Upload')).toHaveLength(0);
  expect(mock.state.fs.get('/home/notes.txt').content.toString('utf8')).toBe(serverEdit);

  // Discarding on the next close attempt still closes without uploading.
  await page.locator('#mock-window-close').click();
  await expect(modalTitle).toHaveText('Unsaved changes');
  await frame.locator('#modal-action-discard').click();
  await expect(page.locator('#mock-window')).toHaveCount(0);
  expect(mock.state.fs.get('/home/notes.txt').content.toString('utf8')).toBe(serverEdit);
  expect(mock.state.log.filter((entry) => entry.api === 'SYNO.FileStation.Upload')).toHaveLength(0);
});

test('a dirty window can be closed after the DSM session expired', async ({ page, mock }) => {
  const frame = await launchNativeWindow(page, mock);
  await openPath(frame, '/home/notes.txt');
  await expectDoc(frame, 'notes.txt');
  await frame.locator('#editor-textarea').fill('Edited before the session expired\n');
  await setSessionValid(mock, false);
  await frame.locator('#save-button').click();
  await expect(frame.locator('#session-overlay')).toBeVisible();

  // Cancel returns to the session overlay, with the edits kept.
  await page.locator('#mock-window-close').click();
  await expect(frame.locator('#modal-action-cancel')).toBeFocused();
  await expect(frame.locator('#modal-action-save')).toHaveCount(0);
  await frame.locator('#modal-action-cancel').click();
  await expect(frame.locator('#session-overlay')).toBeVisible();
  await expect(frame.locator('#session-retry')).toBeFocused();
  await expect(frame.locator('#editor-textarea')).toHaveValue('Edited before the session expired\n');

  await page.locator('#mock-window-close').click();
  await frame.locator('#modal-action-discard').click();
  await expect(page.locator('#mock-window')).toHaveCount(0);
});
