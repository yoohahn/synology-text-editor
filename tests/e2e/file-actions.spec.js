import { readFile } from 'node:fs/promises';
import { test, expect } from './fixtures.js';
import { launchApp, openPath, expectDoc } from './helpers.js';

const calls = (mock, api) => mock.state.log.filter((entry) => entry.api === `SYNO.FileStation.${api}`);
const entry = (page, name) => page.locator(`#file-list .entry[data-name="${name}"]`);

test('context menu creates a new file and opens it', async ({ page, mock }) => {
  await launchApp(page, mock);
  const menu = page.locator('#context-menu');

  // Files can't be created next to the shared folders.
  await entry(page, 'home').click({ button: 'right' });
  await expect(page.locator('#context-new-file')).toBeDisabled();
  await expect(page.locator('#context-delete')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();

  // Works on the empty area of an empty folder.
  await openPath(page, '/home/empty-folder');
  await page.locator('#file-list-wrap').click({ button: 'right' });
  await page.locator('#context-new-file').click();
  const name = page.locator('#file-name-input');
  await expect(name).toBeFocused();
  await expect(page.locator('#modal-body')).toContainText('/home/empty-folder');

  await name.press('Enter');
  await expect(page.locator('#file-name-error')).toHaveText('Enter a file name.');
  await name.fill('a/b');
  await page.locator('#modal-action-create').click();
  await expect(page.locator('#file-name-error')).toContainText('slash');
  expect(calls(mock, 'Upload')).toHaveLength(0);

  await name.fill('fresh.sh');
  await name.press('Enter');
  await expectDoc(page, 'fresh.sh');
  await expect(entry(page, 'fresh.sh')).toBeVisible();
  expect(mock.state.fs.get('/home/empty-folder/fresh.sh').content).toHaveLength(0);
  await page.locator('#editor-textarea').fill('echo hi\n');
  await page.locator('#save-button').click();
  await expect(page.locator('#doc-status')).toHaveText('All changes saved');
  expect(mock.state.fs.get('/home/empty-folder/fresh.sh').content.toString()).toBe('echo hi\n');
});

test('creating a file never overwrites an existing one', async ({ page, mock }) => {
  await launchApp(page, mock);
  await openPath(page, '/home');
  const before = mock.state.fs.get('/home/notes.txt').content.toString();
  await entry(page, 'notes.txt').click({ button: 'right' });
  await page.locator('#context-new-file').click();
  await page.locator('#file-name-input').fill('notes.txt');
  await page.locator('#modal-action-create').click();
  await expect(page.locator('#file-name-error')).toContainText('already exists');
  await expect(page.locator('#file-name-input')).toHaveValue('notes.txt');
  expect(calls(mock, 'Upload')).toHaveLength(0);
  expect(mock.state.fs.get('/home/notes.txt').content.toString()).toBe(before);
});

test('context menu deletes a file only after confirmation', async ({ page, mock }) => {
  await launchApp(page, mock);
  await openPath(page, '/home/notes.txt');
  await expectDoc(page, 'notes.txt');
  await page.locator('#editor-textarea').fill('unsaved');

  // Folders have no rename or delete action.
  await entry(page, 'projects').click({ button: 'right' });
  await expect(page.locator('#context-new-file')).toBeEnabled();
  await expect(page.locator('#context-rename')).toHaveCount(0);
  await expect(page.locator('#context-delete')).toHaveCount(0);
  await page.locator('#breadcrumbs').click({ position: { x: 1, y: 1 } });
  await expect(page.locator('#context-menu')).toBeHidden();

  // Cancel is the default and deletes nothing.
  await entry(page, 'notes.txt').click({ button: 'right' });
  await page.locator('#context-delete').click();
  await expect(page.locator('#modal-body')).toContainText('notes.txt');
  await expect(page.locator('#modal-body')).toContainText('unsaved changes');
  await expect(page.locator('#modal-action-cancel')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#modal-backdrop')).toBeHidden();
  expect(calls(mock, 'Delete')).toHaveLength(0);
  await expect(page.locator('#editor-textarea')).toHaveValue('unsaved');

  // Deleting another file leaves the open document alone. Keyboard only.
  await entry(page, 'crlf.txt').click({ button: 'right' });
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.locator('#modal-action-delete').click();
  await expect(entry(page, 'crlf.txt')).toHaveCount(0);
  await expect(page.locator('#editor-textarea')).toHaveValue('unsaved');

  // Deleting the open file closes it.
  await entry(page, 'notes.txt').click({ button: 'right' });
  await page.locator('#context-delete').click();
  await page.locator('#modal-action-delete').click();
  await expect(entry(page, 'notes.txt')).toHaveCount(0);
  await expect(page.locator('#editor-empty')).toBeVisible();
  await expect(page).toHaveTitle('TextEditor');
  expect(mock.state.fs.has('/home/notes.txt')).toBe(false);
  expect(calls(mock, 'Delete')).toHaveLength(2);
});

test('context menu renames the open file and keeps unsaved edits', async ({ page, mock }) => {
  await launchApp(page, mock);
  await openPath(page, '/home/notes.txt');
  await expectDoc(page, 'notes.txt');
  const area = page.locator('#editor-textarea');
  await area.fill('unsaved');
  const name = page.locator('#file-name-input');
  const rename = async (file) => {
    await entry(page, file).click({ button: 'right' });
    await page.locator('#context-rename').click();
    await expect(name).toBeFocused();
    await expect(name).toHaveValue(file);
  };

  // Cancelling or keeping the name does nothing.
  await rename('notes.txt');
  await page.keyboard.press('Escape');
  await rename('notes.txt');
  await name.press('Enter');
  await expect(page.locator('#modal-backdrop')).toBeHidden();
  expect(calls(mock, 'Rename')).toHaveLength(0);

  // A taken name is refused and can be corrected.
  const before = mock.state.fs.get('/home/crlf.txt').content.toString();
  await rename('notes.txt');
  await name.fill('crlf.txt');
  await page.locator('#modal-action-rename').click();
  await expect(page.locator('#file-name-error')).toContainText('already exists');
  await expect(name).toHaveValue('crlf.txt');
  expect(calls(mock, 'Rename')).toHaveLength(0);
  expect(mock.state.fs.get('/home/crlf.txt').content.toString()).toBe(before);
  await name.fill('renamed.sh');
  await name.press('Enter');

  await expect(entry(page, 'renamed.sh')).toHaveClass(/is-open/);
  await expect(entry(page, 'notes.txt')).toHaveCount(0);
  await expectDoc(page, 'renamed.sh');
  await expect(page.locator('#file-path')).toHaveText('/home/renamed.sh');
  await expect(page.locator('#file-profile')).toHaveText('Shell (auto)');
  await expect(page).toHaveTitle('● renamed.sh — TextEditor');
  await expect(area).toHaveValue('unsaved');

  // Saving goes to the new name and doesn't bring the old one back.
  await page.locator('#save-button').click();
  await expect(page.locator('#doc-status')).toHaveText('All changes saved');
  expect(mock.state.fs.get('/home/renamed.sh').content.toString()).toBe('unsaved');
  expect(mock.state.fs.has('/home/notes.txt')).toBe(false);

  // Typing replaces the name but keeps the extension. The open file is untouched.
  await rename('crlf.txt');
  await page.keyboard.type('windows');
  await page.keyboard.press('Enter');
  await expect(entry(page, 'windows.txt')).toBeVisible();
  await expectDoc(page, 'renamed.sh');
});

test('a name taken just before the rename is still refused', async ({ page, mock }) => {
  await launchApp(page, mock);
  await openPath(page, '/home');
  // The check finds nothing, but the file exists once DSM does the rename.
  await page.route('**/webapi/entry.cgi*', (route) =>
    route.request().url().includes('method=getinfo')
      ? route.fulfill({ json: { success: true, data: { files: [{ code: 408, path: '/home/crlf.txt' }] } } })
      : route.continue(),
  );
  await entry(page, 'notes.txt').click({ button: 'right' });
  await page.locator('#context-rename').click();
  await page.locator('#file-name-input').fill('crlf.txt');
  await page.locator('#modal-action-rename').click();
  await expect(page.locator('#file-name-error')).toContainText('already exists');
  expect(calls(mock, 'Rename')).toHaveLength(1);
  expect(mock.state.fs.has('/home/notes.txt')).toBe(true);
});

test('a refused rename explains why and keeps the file', async ({ page, mock }) => {
  await launchApp(page, mock);
  await openPath(page, '/home/readonly');
  await entry(page, 'locked.txt').click({ button: 'right' });
  await page.locator('#context-rename').click();
  await page.locator('#file-name-input').fill('other.txt');
  await page.locator('#modal-action-rename').click();
  await expect(page.locator('#modal-title')).toHaveText("Couldn't rename file");
  await expect(page.locator('#modal-body')).toContainText('Operation not permitted');
  await page.locator('#modal-action-ok').click();
  await expect(entry(page, 'locked.txt')).toBeVisible();
});

test('a refused delete explains why and keeps the file', async ({ page, mock }) => {
  await launchApp(page, mock);
  await openPath(page, '/home/readonly');
  await entry(page, 'locked.txt').click({ button: 'right' });
  await page.locator('#context-delete').click();
  await page.locator('#modal-action-delete').click();
  await expect(page.locator('#modal-title')).toHaveText("Couldn't delete file");
  await expect(page.locator('#modal-body')).toContainText('Operation not permitted');
  await page.locator('#modal-action-ok').click();
  await expect(entry(page, 'locked.txt')).toBeVisible();
});

test('Tab inserts a tab, indents selected lines, can be undone and can be escaped', async ({ page, mock }) => {
  await launchApp(page, mock);
  await openPath(page, '/home/samples/Makefile');
  await expectDoc(page, 'Makefile');
  const area = page.locator('#editor-textarea');
  await area.fill('all:\necho hi\n\necho bye\n');
  await area.evaluate((el) => el.setSelectionRange(5, 5));
  await area.press('Tab');
  await expect(area).toBeFocused();
  await expect(area).toHaveValue('all:\n\techo hi\n\necho bye\n');
  await area.press('ControlOrMeta+z');
  await expect(area).toHaveValue('all:\necho hi\n\necho bye\n');

  // Partial first line, blank line in between, trailing newline selected.
  await area.evaluate((el) => el.setSelectionRange(7, el.value.length));
  await area.press('Tab');
  await expect(area).toHaveValue('all:\n\techo hi\n\n\techo bye\n');

  await area.press('Escape');
  await area.press('Tab');
  await expect(area).not.toBeFocused();
  await area.focus();
  await area.press('Shift+Tab');
  await expect(area).not.toBeFocused();
  await expect(area).toHaveValue('all:\n\techo hi\n\n\techo bye\n');
});

test('warns before converting mixed line endings', async ({ page, mock }) => {
  await launchApp(page, mock);
  await openPath(page, '/home/mixed-eol.txt');
  await expectDoc(page, 'mixed-eol.txt');
  const content = () => mock.state.fs.get('/home/mixed-eol.txt').content.toString();
  const chip = page.locator('#file-eol');
  await expect(chip).toHaveText('Mixed → CRLF');
  await page.locator('#editor-textarea').fill('one\ntwo\nthree\nfour\n');

  await page.locator('#save-button').click();
  await expect(page.locator('#modal-title')).toHaveText('Convert line endings?');
  await page.locator('#modal-action-cancel').click();
  await expect(page.locator('#doc-status')).toHaveText('Unsaved changes');
  expect(content()).toBe('one\r\ntwo\r\nthree\n');

  await page.locator('#save-button').click();
  await page.locator('#modal-action-convert').click();
  await expect(page.locator('#doc-status')).toHaveText('All changes saved');
  expect(content()).toBe('one\r\ntwo\r\nthree\r\nfour\r\n');
  await expect(chip).toHaveText('CRLF');
});

test('never reports a save that DSM did not confirm or that has the wrong size', async ({ page, mock }) => {
  await launchApp(page, mock);
  await openPath(page, '/home/notes.txt');
  await expectDoc(page, 'notes.txt');
  let body = '';
  await page.route('**/webapi/entry.cgi*', (route) =>
    route.request().method() === 'POST' ? route.fulfill({ status: 200, body }) : route.continue(),
  );
  await page.locator('#editor-textarea').fill('new');
  for (const [reply, title] of [
    ['', "Couldn't save file"],
    ['{"success":true}', "Couldn't verify the save"],
  ]) {
    body = reply;
    await page.locator('#save-button').click();
    await expect(page.locator('#modal-title')).toHaveText(title);
    await page.locator('#modal-action-ok').click();
    await expect(page.locator('#doc-status')).toHaveText('Unsaved changes');
  }
  await expect(page.locator('.toast.is-success')).toHaveCount(0);
});

test('text typed while a save is running stays unsaved', async ({ page, mock }) => {
  await launchApp(page, mock);
  await openPath(page, '/home/notes.txt');
  await expectDoc(page, 'notes.txt');
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  await page.route('**/webapi/entry.cgi*', async (route) => {
    if (route.request().method() === 'POST') await held;
    await route.continue();
  });
  const area = page.locator('#editor-textarea');
  await area.fill('first');
  const upload = page.waitForRequest((request) => request.method() === 'POST');
  await page.locator('#save-button').click();
  await upload;
  await area.fill('first and more');
  release();
  await expect(page.locator('.toast.is-success')).toBeVisible();
  await expect(page.locator('#doc-status')).toHaveText('Unsaved changes');
  expect(mock.state.fs.get('/home/notes.txt').content.toString()).toBe('first');
});

test('shows images fitted to the viewport and falls back for broken ones', async ({ page, mock }) => {
  await page.setViewportSize({ width: 1000, height: 380 });
  await launchApp(page, mock);
  const image = page.locator('#image-view');
  await openPath(page, '/home/images/icon-256.png');
  await expectDoc(page, 'icon-256.png');
  await expect(image).toBeVisible();
  await expect(page.locator('#file-encoding')).toHaveText('PNG · 256 × 256');
  await expect(page.locator('#doc-status')).toHaveText('Image — view only');
  await expect(page.locator('#save-button')).toBeHidden();
  await expect(page.locator('#text-panel')).toBeHidden();
  await expect(page.locator('#binary-panel')).toBeHidden();
  const box = await image.boundingBox();
  const panel = await page.locator('#image-panel').boundingBox();
  expect(box.height).toBeLessThan(256); // shrunk to fit
  expect(box.height).toBeGreaterThan(50);
  expect(Math.abs(box.width - box.height)).toBeLessThan(1); // keeps its proportions
  expect(box.y).toBeGreaterThanOrEqual(panel.y);
  expect(box.y + box.height).toBeLessThanOrEqual(panel.y + panel.height);

  await page.setViewportSize({ width: 1280, height: 800 });
  await openPath(page, '/home/images/icon-48.png');
  await expectDoc(page, 'icon-48.png');
  await expect(image).toHaveJSProperty('naturalWidth', 48);
  expect((await image.boundingBox()).width).toBe(48); // not enlarged

  // A PNG header without a valid image is treated like any other binary file.
  await openPath(page, '/home/images/logo.png');
  await expectDoc(page, 'logo.png');
  await expect(page.locator('#binary-panel')).toBeVisible();
  await expect(page.locator('#image-panel')).toBeHidden();

  await openPath(page, '/home/notes.txt');
  await expectDoc(page, 'notes.txt');
  await expect(page.locator('#text-panel')).toBeVisible();
  await expect(page.locator('#image-panel')).toBeHidden();
});

test('downloads the open file and explains when it cannot', async ({ page, mock }) => {
  await launchApp(page, mock);
  const button = page.locator('#download-button');
  const download = async () => {
    const [result] = await Promise.all([page.waitForEvent('download'), button.click()]);
    return { name: result.suggestedFilename(), bytes: await readFile(await result.path()) };
  };

  await openPath(page, '/home/archive.bin');
  await expectDoc(page, 'archive.bin');
  const binary = await download();
  expect(binary.name).toBe('archive.bin');
  expect(binary.bytes.equals(mock.state.fs.get('/home/archive.bin').content)).toBe(true);

  // Unsaved edits are kept, and the user is told they are not in the download.
  await openPath(page, '/home/notes.txt');
  await expectDoc(page, 'notes.txt');
  await page.locator('#editor-textarea').fill('unsaved');
  const text = await download();
  expect(text.bytes.equals(mock.state.fs.get('/home/notes.txt').content)).toBe(true);
  await expect(page.locator('.toast-message').last()).toContainText('unsaved changes are not included');
  await expect(page.locator('#editor-textarea')).toHaveValue('unsaved');

  mock.state.fs.delete('/home/notes.txt');
  await button.click();
  await expect(page.locator('#modal-title')).toHaveText("Couldn't download file");
  await expect(page.locator('#modal-body')).toContainText('not found');
});

test('a PDF falls back to its content type when the browser has no PDF viewer', async ({ page, mock }) => {
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'pdfViewerEnabled', { value: false }));
  await launchApp(page, mock);
  await openPath(page, '/home/manual.pdf');
  await expectDoc(page, 'manual.pdf');
  await expect(page.locator('#pdf-panel')).toBeHidden();
  await expect(page.locator('#text-panel')).toBeVisible(); // this one is pure ASCII
});

test('the file list keeps its scroll position when a file opens or the folder refreshes', async ({ page, mock }) => {
  await page.setViewportSize({ width: 1000, height: 420 });
  await launchApp(page, mock);
  await openPath(page, '/home');
  const list = page.locator('#file-list-wrap');
  const scrollTop = () => list.evaluate((el) => el.scrollTop);
  await list.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  const before = await scrollTop();
  expect(before).toBeGreaterThan(100);

  for (const name of ['utf16.txt', 'notes.txt']) {
    // Dispatched, so Playwright does not scroll the entry into view itself.
    await entry(page, name).dispatchEvent('click');
    await expectDoc(page, name);
    await expect(page.locator('#file-list .entry.is-open')).toHaveAttribute('data-name', name);
    expect(await scrollTop()).toBe(before);
  }

  const reloaded = page.waitForResponse((response) => response.url().includes('method=list'));
  await page.locator('#browser-refresh').click();
  await reloaded;
  await expect(page.locator('#file-list')).toBeVisible();
  await expect.poll(scrollTop).toBe(before);

  // Another folder starts at the top.
  await page.locator('#breadcrumbs .crumb').first().click();
  await openPath(page, '/home');
  expect(await scrollTop()).toBe(0);
});
