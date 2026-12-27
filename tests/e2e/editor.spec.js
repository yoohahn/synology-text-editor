import { test, expect } from './fixtures.js';
import { launchApp, openPath, expectDoc, externalWrite, setSessionValid } from './helpers.js';

test('browses shared folders and folders, showing dotfiles and filtering', async ({ page, mock }) => {
  await launchApp(page, mock);

  await expect(page.locator('#breadcrumbs .crumb.is-current')).toHaveText('Shared folders');
  await expect(page.locator('#browser-up')).toBeDisabled();
  await expect(page.locator('#browser-count')).toHaveText('2 shared folders');
  const rootNames = await page
    .locator('#file-list .entry')
    .evaluateAll((els) => els.map((el) => el.dataset.name));
  expect(rootNames).toEqual(['home', 'photos']);

  // Enter a shared folder. Dotfiles and extensionless files are listed.
  await page.locator('.entry[data-name="home"]').click();
  await expect(page.locator('#breadcrumbs .crumb.is-current')).toHaveText('home');
  await expect(page.locator('#browser-count')).toContainText('items');
  for (const name of ['.env', '.gitignore', 'Dockerfile', 'README.md', 'empty-folder', 'projects', 'my folder']) {
    await expect(page.locator(`#file-list .entry[data-name="${name}"]`)).toBeVisible();
  }

  // Folders sort before files.
  const types = await page
    .locator('#file-list .entry')
    .evaluateAll((els) => els.map((el) => el.dataset.type));
  const firstFile = types.indexOf('file');
  expect(firstFile).toBeGreaterThan(0);
  expect(types.slice(0, firstFile).every((type) => type === 'dir')).toBe(true);
  expect(types.slice(firstFile).every((type) => type === 'file')).toBe(true);

  // Filter narrows the list without touching the server.
  const logBeforeFilter = mock.state.log.length;
  await page.locator('#browser-filter').fill('env');
  await expect(page.locator('#file-list .entry')).toHaveCount(1);
  await expect(page.locator('#file-list .entry')).toHaveAttribute('data-name', '.env');
  await expect(page.locator('#browser-count')).toContainText('1 of');
  expect(mock.state.log.length).toBe(logBeforeFilter);

  await page.locator('#browser-filter').fill('no-such-file');
  await expect(page.locator('#browser-empty')).toBeVisible();
  await expect(page.locator('#browser-empty')).toContainText('No files match');
  await expect(page.locator('#file-list')).toBeHidden();
  await page.locator('#browser-filter').fill('');

  // Enter a nested folder; the filter resets on navigation.
  await page.locator('#browser-filter').fill('proj');
  await expect(page.locator('#file-list .entry')).toHaveCount(1);
  await page.locator('.entry[data-name="projects"]').click();
  await expect(page.locator('#breadcrumbs .crumb.is-current')).toHaveText('projects');
  await expect(page.locator('#browser-filter')).toHaveValue('');
  for (const name of ['.env.local', 'notes', 'sample.json', 'todo.txt']) {
    await expect(page.locator(`#file-list .entry[data-name="${name}"]`)).toBeVisible();
  }
  await expect(page.locator('#breadcrumbs button.crumb')).toHaveText(['Shared folders', 'home']);

  // Up button and breadcrumb navigation.
  await page.locator('#browser-up').click();
  await expect(page.locator('#breadcrumbs .crumb.is-current')).toHaveText('home');
  await page.locator('#breadcrumbs button.crumb').first().click();
  await expect(page.locator('#breadcrumbs .crumb.is-current')).toHaveText('Shared folders');
  await expect(page.locator('#file-list .entry')).toHaveCount(2);

  // Refresh reloads the current listing.
  await page.locator('#browser-refresh').click();
  await expect(page.locator('#file-list .entry[data-name="photos"]')).toBeVisible();

  // Empty folder state.
  await openPath(page, '/home/empty-folder');
  await expect(page.locator('#breadcrumbs .crumb.is-current')).toHaveText('empty-folder');
  await expect(page.locator('#browser-empty')).toBeVisible();
  await expect(page.locator('#browser-empty')).toHaveText('This folder is empty.');
  await expect(page.locator('#browser-count')).toHaveText('0 items');
  await expect(page.locator('#editor-empty')).toBeVisible();
});

test('opens dotfiles and extensionless files from the list, including paths with spaces', async ({
  page,
  mock,
}) => {
  await launchApp(page, mock);
  await page.locator('.entry[data-name="home"]').click();

  // Dotfile from the list.
  await page.locator('.entry[data-name=".env"]').click();
  await expectDoc(page, '.env');
  await expect(page.locator('#editor-textarea')).toHaveValue(
    'DATABASE_URL=postgres://localhost/app\nAPI_KEY=change-me\nDEBUG=true\n',
  );
  await expect(page.locator('#file-path')).toHaveText('/home/.env');
  await expect(page.locator('#file-size')).toHaveText('67 B');
  await expect(page.locator('#file-encoding')).toHaveText('UTF-8');
  await expect(page.locator('#file-eol')).toHaveText('LF');
  await expect(page.locator('#file-modified')).toContainText('Modified');
  await expect(page.locator('#doc-status')).toHaveText('All changes saved');
  await expect(page.locator('#save-button')).toBeDisabled();
  await expect(page.locator('#file-list .entry.is-open')).toHaveAttribute('data-name', '.env');
  await expect(page).toHaveTitle('.env — TextEditor');

  // Extensionless file from the list.
  await page.locator('.entry[data-name="Dockerfile"]').click();
  await expectDoc(page, 'Dockerfile');
  await expect(page.locator('#editor-textarea')).toHaveValue(
    'FROM alpine:3.20\nRUN echo "extensionless files are editable"\n',
  );
  await expect(page.locator('#file-encoding')).toHaveText('UTF-8');

  // UTF-8 content is intact.
  await openPath(page, '/home/notes.txt');
  await expectDoc(page, 'notes.txt');
  await expect(page.locator('#file-path')).toHaveText('/home/notes.txt');
  await expect(page.locator('#editor-textarea')).toHaveValue(
    'Café notes — naïve résumé\n日本語のテキストも編集できます。\n',
  );

  // Path with spaces in the folder and file name.
  await openPath(page, '/home/my folder/with space.txt');
  await expectDoc(page, 'with space.txt');
  await expect(page.locator('#file-path')).toHaveText('/home/my folder/with space.txt');
  await expect(page.locator('#editor-textarea')).toHaveValue(
    'A file inside a folder whose name contains a space.\n',
  );

  // Entering a folder navigates the browser without replacing the open file.
  await openPath(page, '/home/projects');
  await expect(page.locator('#breadcrumbs .crumb.is-current')).toHaveText('projects');
  await expect(page.locator('#file-list .entry[data-name=".env.local"]')).toBeVisible();
  await expect(page.locator('#file-name')).toHaveText('with space.txt');
  await expect(page.locator('#editor-doc')).toBeVisible();

  await page.locator('.entry[data-name=".env.local"]').click();
  await expectDoc(page, '.env.local');
  await expect(page.locator('#editor-textarea')).toHaveValue('LOCAL_ONLY=yes\n');
});

test('edits and saves a dotfile with the Save button', async ({ page, mock }) => {
  await launchApp(page, mock);
  await page.locator('.entry[data-name="home"]').click();
  await page.locator('.entry[data-name=".env"]').click();
  await expectDoc(page, '.env');

  const save = page.locator('#save-button');
  const area = page.locator('#editor-textarea');
  await expect(save).toBeDisabled();
  await expect(page.locator('#doc-status')).toHaveText('All changes saved');

  const edited =
    'DATABASE_URL=postgres://localhost/app\nAPI_KEY=change-me\nDEBUG=false\nNEW_SETTING=1\n';
  await area.fill(edited);
  await expect(save).toBeEnabled();
  await expect(page.locator('#doc-status')).toHaveText('Unsaved changes');
  await expect(page.locator('#doc-status')).toHaveClass(/is-dirty/);
  await expect(page).toHaveTitle('● .env — TextEditor');

  // Nothing is written until Save is pressed.
  expect(mock.state.fs.get('/home/.env').content.toString('utf8')).toContain('DEBUG=true');
  expect(mock.state.log.filter((entry) => entry.api === 'SYNO.FileStation.Upload')).toHaveLength(0);

  await save.click();
  await expect(page.locator('#doc-status')).toHaveText('All changes saved');
  await expect(save).toBeDisabled();
  await expect(page.locator('.toast.is-success .toast-message')).toHaveText('Saved .env');
  await expect(page).toHaveTitle('.env — TextEditor');

  expect(mock.state.fs.get('/home/.env').content.toString('utf8')).toBe(edited);
  const uploads = mock.state.log.filter((entry) => entry.api === 'SYNO.FileStation.Upload');
  expect(uploads).toHaveLength(1);
  expect(uploads[0]).toMatchObject({
    folder: '/home',
    filename: '.env',
    overwrite: 'true',
    create_parents: 'false',
  });

  // The browser listing was refreshed with the new size after saving.
  await expect(page.locator('.entry[data-name=".env"] .entry-meta')).toHaveText(
    `${Buffer.byteLength(edited)} B`,
  );
});

test('preserves UTF-8 BOM, CRLF and UTF-16 LE when saving with Ctrl+S, and handles empty files', async ({
  page,
  mock,
}) => {
  await launchApp(page, mock);
  const area = page.locator('#editor-textarea');

  // CRLF UTF-8 file: textarea uses LF, save restores CRLF.
  await openPath(page, '/home/crlf.txt');
  await expectDoc(page, 'crlf.txt');
  await expect(page.locator('#file-encoding')).toHaveText('UTF-8');
  await expect(page.locator('#file-eol')).toHaveText('CRLF');
  await expect(area).toHaveValue('first line\nsecond line\nthird line\n');
  await area.fill('first line\nsecond line\nthird line\nadded line\n');
  await area.press('Control+s');
  await expect(page.locator('#doc-status')).toHaveText('All changes saved');
  expect(mock.state.fs.get('/home/crlf.txt').content.toString('utf8')).toBe(
    'first line\r\nsecond line\r\nthird line\r\nadded line\r\n',
  );

  // UTF-16 LE with BOM and CRLF.
  await openPath(page, '/home/utf16.txt');
  await expectDoc(page, 'utf16.txt');
  await expect(page.locator('#file-encoding')).toHaveText('UTF-16 LE with BOM');
  await expect(page.locator('#file-eol')).toHaveText('CRLF');
  await expect(area).toHaveValue('Hello UTF-16\nSecond line\n');
  await area.fill('Hello UTF-16\nSecond line\nAdded via editor\n');
  await page.locator('#save-button').click();
  await expect(page.locator('#doc-status')).toHaveText('All changes saved');
  const utf16 = mock.state.fs.get('/home/utf16.txt').content;
  expect([...utf16.subarray(0, 2)]).toEqual([0xff, 0xfe]);
  expect(utf16.subarray(2).toString('utf16le')).toBe('Hello UTF-16\r\nSecond line\r\nAdded via editor\r\n');
  expect(utf16.length).toBe(
    2 + Buffer.byteLength('Hello UTF-16\r\nSecond line\r\nAdded via editor\r\n', 'utf16le'),
  );

  // UTF-8 with BOM, saved via the page-level keyboard shortcut.
  await openPath(page, '/home/bom.txt');
  await expectDoc(page, 'bom.txt');
  await expect(page.locator('#file-encoding')).toHaveText('UTF-8 with BOM');
  await expect(page.locator('#file-eol')).toHaveText('LF');
  await expect(area).toHaveValue('BOM file\nSecond line\n');
  await area.fill('BOM file\nSecond line\nThird line\n');
  await page.keyboard.press('Control+s');
  await expect(page.locator('#doc-status')).toHaveText('All changes saved');
  const bom = mock.state.fs.get('/home/bom.txt').content;
  expect([...bom.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  expect(bom.subarray(3).toString('utf8')).toBe('BOM file\nSecond line\nThird line\n');

  // Empty file opens clean and can be filled and saved.
  await openPath(page, '/home/empty.txt');
  await expectDoc(page, 'empty.txt');
  await expect(area).toHaveValue('');
  await expect(page.locator('#file-size')).toHaveText('0 B');
  await expect(page.locator('#save-button')).toBeDisabled();
  await area.fill('no longer empty\n');
  await page.locator('#save-button').click();
  await expect(page.locator('#doc-status')).toHaveText('All changes saved');
  expect(mock.state.fs.get('/home/empty.txt').content.toString('utf8')).toBe('no longer empty\n');
});

test('detects binary files and never shows them as editable text', async ({ page, mock }) => {
  await launchApp(page, mock);
  const originalPng = Buffer.from(mock.state.fs.get('/home/images/logo.png').content);

  await page.locator('.entry[data-name="home"]').click();
  await page.locator('.entry[data-name="images"]').click();
  await page.locator('.entry[data-name="logo.png"]').click();
  await expectDoc(page, 'logo.png');
  await expect(page.locator('#binary-panel')).toBeVisible();
  await expect(page.locator('#text-panel')).toBeHidden();
  await expect(page.locator('#binary-reason')).toContainText('NUL bytes');
  await expect(page.locator('#file-encoding')).toHaveText('Binary');
  await expect(page.locator('#file-eol')).toBeHidden();
  await expect(page.locator('#save-button')).toBeHidden();
  await expect(page.locator('#reload-button')).toBeVisible();
  await expect(page.locator('#doc-status')).toHaveText('Binary file — cannot be edited');
  await expect(page.locator('#editor-textarea')).toBeHidden();

  // Latin-1 text is not valid UTF-8: classified as binary instead of garbled.
  await openPath(page, '/home/latin1.txt');
  await expectDoc(page, 'latin1.txt');
  await expect(page.locator('#binary-panel')).toBeVisible();
  await expect(page.locator('#binary-reason')).toContainText('valid UTF-8');
  await expect(page.locator('#text-panel')).toBeHidden();

  // Another binary file.
  await openPath(page, '/home/archive.bin');
  await expectDoc(page, 'archive.bin');
  await expect(page.locator('#binary-panel')).toBeVisible();
  await expect(page.locator('#binary-reason')).toContainText('NUL bytes');

  // Opening a text file afterwards restores the editor controls.
  await openPath(page, '/home/notes.txt');
  await expectDoc(page, 'notes.txt');
  await expect(page.locator('#text-panel')).toBeVisible();
  await expect(page.locator('#binary-panel')).toBeHidden();
  await expect(page.locator('#save-button')).toBeVisible();
  await expect(page.locator('#file-eol')).toBeVisible();
  await expect(page.locator('#editor-textarea')).toHaveValue(
    'Café notes — naïve résumé\n日本語のテキストも編集できます。\n',
  );

  // Binary content was downloaded for inspection only and never modified.
  expect(mock.state.fs.get('/home/images/logo.png').content.equals(originalPng)).toBe(true);
  expect(mock.state.fs.get('/home/latin1.txt').content.toString('hex')).toBe('436166e9200a');
  expect(mock.state.log.filter((entry) => entry.api === 'SYNO.FileStation.Upload')).toHaveLength(0);
});

test('asks for confirmation before opening files 20 MB or larger', async ({ page, mock }) => {
  await launchApp(page, mock);
  const modal = page.locator('#modal-backdrop');

  // Exactly 20 MiB asks first; Cancel does not even download the file.
  await openPath(page, '/home/large/exactly-20mb.bin');
  await expect(modal).toBeVisible();
  await expect(page.locator('#modal-title')).toHaveText('Open large file?');
  await expect(page.locator('#modal-body')).toContainText('"exactly-20mb.bin" is 20.0 MB');
  await expect(page.locator('#modal-body')).toContainText('bytes');
  await expect(page.locator('#modal-body')).toContainText('20.0 MB or larger');
  await expect(page.locator('#modal-action-cancel')).toBeFocused();
  await page.locator('#modal-action-cancel').click();
  await expect(modal).toBeHidden();
  await expect(page.locator('#editor-empty')).toBeVisible();
  await expect(page.locator('#editor-doc')).toBeHidden();
  expect(
    mock.state.log.some(
      (entry) => entry.api === 'SYNO.FileStation.Download' && entry.path === '/home/large/exactly-20mb.bin',
    ),
  ).toBe(false);

  // Escape also dismisses the confirmation without opening.
  await openPath(page, '/home/large/exactly-20mb.bin');
  await expect(modal).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(modal).toBeHidden();
  expect(mock.state.log.some((entry) => entry.api === 'SYNO.FileStation.Download')).toBe(false);

  // Accepting downloads and shows the 20 MiB file.
  await openPath(page, '/home/large/exactly-20mb.bin');
  await expect(modal).toBeVisible();
  await page.locator('#modal-action-open').click();
  await expect(modal).toBeHidden();
  await expect(page.locator('#editor-doc')).toBeVisible();
  await expect(page.locator('#file-name')).toHaveText('exactly-20mb.bin');
  await expect(page.locator('#file-size')).toHaveText('20.0 MB');
  await expect(page.locator('#binary-panel')).toBeVisible();

  // One byte under 20 MiB opens directly with no confirmation.
  await openPath(page, '/home/large/just-under-20mb.bin');
  await expect(page.locator('#file-name')).toHaveText('just-under-20mb.bin');
  await expect(modal).toBeHidden();
  await expect(page.locator('#file-size')).toHaveText('20.0 MB');
  expect(mock.state.log.filter((entry) => entry.api === 'SYNO.FileStation.Upload')).toHaveLength(0);
});

test('guards unsaved changes when switching files, reloading and leaving', async ({ page, mock }) => {
  await launchApp(page, mock);
  await page.locator('.entry[data-name="home"]').click();
  await page.locator('.entry[data-name=".env"]').click();
  await expectDoc(page, '.env');

  const area = page.locator('#editor-textarea');
  const modal = page.locator('#modal-backdrop');
  const dirtyEnv = 'UNSAVED=1\n';
  await area.fill(dirtyEnv);

  // Switching files with unsaved edits asks first; Cancel keeps the edits.
  await page.locator('.entry[data-name="README.md"]').click();
  await expect(modal).toBeVisible();
  await expect(page.locator('#modal-title')).toHaveText('Unsaved changes');
  await expect(page.locator('#modal-body')).toContainText('.env');
  await expect(page.locator('#modal-body')).toContainText('README.md');
  await expect(page.locator('#modal-action-save')).toBeFocused();
  await expect(page.locator('#app-shell')).toHaveAttribute('inert', '');
  // Focus stays inside the modal while it is open.
  await page.keyboard.press('Tab');
  await expect(page.locator('#modal-action-cancel')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.locator('#modal-action-discard')).toBeFocused();
  await page.locator('#modal-action-cancel').click();
  await expect(modal).toBeHidden();
  await expect(page.locator('#app-shell')).not.toHaveAttribute('inert', '');
  await expect(page.locator('#file-name')).toHaveText('.env');
  await expect(area).toHaveValue(dirtyEnv);
  await expect(page.locator('#save-button')).toBeEnabled();

  // Confirming discards the edits and opens the other file.
  await page.locator('.entry[data-name="README.md"]').click();
  await expect(modal).toBeVisible();
  await page.locator('#modal-action-discard').click();
  await expect(modal).toBeHidden();
  await expectDoc(page, 'README.md');
  const readmeText = '# TextEditor demo\n\nThis folder is served by the local mock DSM and is not on a real NAS.\n';
  await expect(area).toHaveValue(readmeText);
  await expect(page.locator('#save-button')).toBeDisabled();

  // Reloading a clean file does not ask. Wait for the reload to finish
  // (the button is disabled while a file is being opened).
  await page.locator('#reload-button').click();
  await expect(page.locator('#reload-button')).toBeEnabled();
  await expect(modal).toBeHidden();
  await expect(page.locator('#file-name')).toHaveText('README.md');
  await expect(area).toHaveValue(readmeText);

  // Reloading a dirty file asks; Cancel keeps edits, Discard reloads.
  await area.fill('my local readme\n');
  await page.locator('#reload-button').click();
  await expect(modal).toBeVisible();
  await expect(page.locator('#modal-title')).toHaveText('Discard unsaved changes?');
  await expect(page.locator('#modal-body')).toContainText('Reloading "README.md"');
  await page.locator('#modal-action-cancel').click();
  await expect(modal).toBeHidden();
  await expect(area).toHaveValue('my local readme\n');

  await page.locator('#reload-button').click();
  await expect(modal).toBeVisible();
  await page.locator('#modal-action-discard').click();
  await expect(modal).toBeHidden();
  await expect(page.locator('#file-name')).toHaveText('README.md');
  await expect(area).toHaveValue(readmeText);
  await expect(page.locator('#save-button')).toBeDisabled();

  // The beforeunload guard is active only while there are unsaved changes.
  const unloadGuard = await area.evaluate((el) => {
    const original = el.value;
    el.value = `${original}more`;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    const dirtyEvent = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(dirtyEvent);
    const dirtyPrevented = dirtyEvent.defaultPrevented;

    el.value = original;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    const cleanEvent = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(cleanEvent);
    return { dirtyPrevented, cleanPrevented: cleanEvent.defaultPrevented };
  });
  expect(unloadGuard).toEqual({ dirtyPrevented: true, cleanPrevented: false });
});

test('"Save & open" saves the open file before switching', async ({ page, mock }) => {
  await launchApp(page, mock);
  await page.locator('.entry[data-name="home"]').click();
  await page.locator('.entry[data-name=".env"]').click();
  await expectDoc(page, '.env');

  const area = page.locator('#editor-textarea');
  const modalTitle = page.locator('#modal-title');
  await area.fill('SAVED=1\n');
  await page.locator('.entry[data-name="README.md"]').click();
  await page.locator('#modal-action-save').click();
  await expectDoc(page, 'README.md');
  await expect(page.locator('#doc-status')).toHaveText('All changes saved');
  expect(mock.state.fs.get('/home/.env').content.toString('utf8')).toBe('SAVED=1\n');

  // Cancelling a save conflict keeps the file open with its edits.
  await area.fill('my readme\n');
  await externalWrite(mock, '/home/README.md', 'changed by someone else\n');
  await page.locator('.entry[data-name=".env"]').click();
  await page.locator('#modal-action-save').click();
  await expect(modalTitle).toHaveText('File changed on the NAS');
  await page.locator('#modal-action-cancel').click();
  await expect(page.locator('#modal-backdrop')).toBeHidden();
  await expect(page.locator('#file-name')).toHaveText('README.md');
  await expect(area).toHaveValue('my readme\n');
  await expect(page.locator('#save-button')).toBeEnabled();
  expect(mock.state.fs.get('/home/README.md').content.toString('utf8')).toBe('changed by someone else\n');
});

test('offers cancel, reload and overwrite when the file changed on the NAS', async ({ page, mock }) => {
  await launchApp(page, mock);
  await openPath(page, '/home/notes.txt');
  await expectDoc(page, 'notes.txt');

  const area = page.locator('#editor-textarea');
  const modal = page.locator('#modal-backdrop');
  const original = mock.state.fs.get('/home/notes.txt').content.toString('utf8');
  const originalMtime = mock.state.fs.get('/home/notes.txt').mtime;
  const localEdit = `${original}local edit\n`;
  await area.fill(localEdit);

  // Same byte length but newer mtime: the conflict must be caught by mtime.
  const serverEdit = original.replace('Café', 'Cafè');
  expect(Buffer.byteLength(serverEdit)).toBe(Buffer.byteLength(original));
  await externalWrite(mock, '/home/notes.txt', serverEdit);
  expect(mock.state.fs.get('/home/notes.txt').mtime).not.toBe(originalMtime);

  await page.locator('#save-button').click();
  await expect(modal).toBeVisible();
  await expect(page.locator('#modal-title')).toHaveText('File changed on the NAS');
  await expect(page.locator('#modal-body')).toContainText('modified on the NAS');

  // Cancel: keep editing, nothing uploaded.
  await page.locator('#modal-action-cancel').click();
  await expect(modal).toBeHidden();
  await expect(area).toHaveValue(localEdit);
  await expect(page.locator('#doc-status')).toHaveText('Unsaved changes');
  await expect(page.locator('#save-button')).toBeEnabled();
  expect(mock.state.fs.get('/home/notes.txt').content.toString('utf8')).toBe(serverEdit);
  expect(mock.state.log.filter((entry) => entry.api === 'SYNO.FileStation.Upload')).toHaveLength(0);

  // Reload from disk: local edits are replaced by the NAS version.
  await page.locator('#save-button').click();
  await expect(modal).toBeVisible();
  await page.locator('#modal-action-reload').click();
  await expect(modal).toBeHidden();
  await expect(page.locator('#file-name')).toHaveText('notes.txt');
  await expect(area).toHaveValue(serverEdit);
  await expect(page.locator('#doc-status')).toHaveText('All changes saved');
  await expect(page.locator('#save-button')).toBeDisabled();
  expect(mock.state.fs.get('/home/notes.txt').content.toString('utf8')).toBe(serverEdit);
  expect(mock.state.log.filter((entry) => entry.api === 'SYNO.FileStation.Upload')).toHaveLength(0);

  // Overwrite anyway: the user's version replaces the newer NAS version.
  const afterReloadEdit = `${serverEdit}overwrite this\n`;
  await area.fill(afterReloadEdit);
  await externalWrite(mock, '/home/notes.txt', 'a server rewrite that is bigger than before\n');
  await page.locator('#save-button').click();
  await expect(modal).toBeVisible();
  await expect(page.locator('#modal-title')).toHaveText('File changed on the NAS');
  await page.locator('#modal-action-overwrite').click();
  await expect(modal).toBeHidden();
  await expect(page.locator('#doc-status')).toHaveText('All changes saved');
  await expect(page.locator('#save-button')).toBeDisabled();
  await expect(page.locator('.toast.is-success .toast-message').last()).toHaveText('Saved notes.txt');
  expect(mock.state.fs.get('/home/notes.txt').content.toString('utf8')).toBe(afterReloadEdit);

  const uploads = mock.state.log.filter((entry) => entry.api === 'SYNO.FileStation.Upload');
  expect(uploads).toHaveLength(1);
  expect(uploads[0]).toMatchObject({ folder: '/home', filename: 'notes.txt', overwrite: 'true' });
});

test('handles missing files and read-only save errors', async ({ page, mock }) => {
  await launchApp(page, mock);
  const errorToasts = page.locator('#toasts .toast.is-error .toast-message');

  // A file deleted on the NAS after it was listed: getinfo returns a per-path
  // 408 error, shown as a toast.
  await openPath(page, '/home');
  await expect(page.locator('.entry[data-name="notes.txt"]')).toBeVisible();
  mock.state.fs.delete('/home/notes.txt');
  await page.locator('.entry[data-name="notes.txt"]').click();
  await expect(errorToasts.last()).toContainText('Couldn\'t open "notes.txt"');
  await expect(errorToasts.last()).toContainText('File or folder not found');
  await expect(errorToasts.last()).toContainText('error 408');
  await expect(page.locator('#editor-empty')).toBeVisible();

  // Read-only folder: the editor opens the file, but saving is denied by DSM.
  await openPath(page, '/home/readonly/locked.txt');
  await expectDoc(page, 'locked.txt');
  const area = page.locator('#editor-textarea');
  const modal = page.locator('#modal-backdrop');
  await expect(area).toHaveValue('This folder is read-only in the mock.\n');
  await area.fill('try to change\n');
  await page.locator('#save-button').click();

  await expect(modal).toBeVisible();
  await expect(page.locator('#modal-title')).toHaveText('Couldn\'t save file');
  await expect(page.locator('#modal-body')).toContainText('"locked.txt" was not saved.');
  await expect(page.locator('#modal-body')).toContainText('Operation not permitted');
  await expect(page.locator('#modal-body')).toContainText('error 407');
  await page.locator('#modal-action-ok').click();
  await expect(modal).toBeHidden();

  // The local edit is kept so the user can copy it or retry.
  await expect(page.locator('#doc-status')).toHaveText('Unsaved changes');
  await expect(area).toHaveValue('try to change\n');
  await expect(page.locator('#save-button')).toBeEnabled();
  expect(mock.state.fs.get('/home/readonly/locked.txt').content.toString('utf8')).toBe(
    'This folder is read-only in the mock.\n',
  );
});

test('auto-detects syntax profiles, highlights safely and allows manual overrides', async ({ page, mock }) => {
  await launchApp(page, mock);

  const tokens = (type) =>
    page.locator(`#editor-highlight-content .tok-${type}`).allTextContents();
  const expectProfile = async (profile, label) => {
    await expect(page.locator('#profile-select')).toHaveValue(profile);
    await expect(page.locator('#file-profile')).toHaveText(label);
  };
  // The overlay must start at exactly the same origin as the textarea. Extra
  // whitespace inside the overlay container used to add phantom lines and
  // shifted highlighted text away from the textarea and its selection.
  const expectOverlayAligned = async () => {
    const metrics = await page.evaluate(() => {
      const overlay = document.querySelector('#editor-highlight').getBoundingClientRect();
      const content = document.querySelector('#editor-highlight-content');
      const contentRect = content.getBoundingClientRect();
      const textarea = document.querySelector('#editor-textarea');
      const textareaRect = textarea.getBoundingClientRect();
      return {
        overlayDeltaTop: contentRect.top - overlay.top,
        overlayDeltaLeft: contentRect.left - overlay.left,
        textareaDeltaTop: contentRect.top - textareaRect.top,
        textareaDeltaLeft: contentRect.left - textareaRect.left,
        contentOffsetTop: content.offsetTop,
        paddingTopMatches:
          parseFloat(getComputedStyle(content).paddingTop) ===
          parseFloat(getComputedStyle(textarea).paddingTop),
        overlayWhiteSpace: getComputedStyle(document.querySelector('#editor-highlight')).whiteSpace,
      };
    });
    expect(metrics.overlayDeltaTop).toBeCloseTo(0, 1);
    expect(metrics.overlayDeltaLeft).toBeCloseTo(0, 1);
    expect(metrics.textareaDeltaTop).toBeCloseTo(0, 1);
    expect(metrics.textareaDeltaLeft).toBeCloseTo(0, 1);
    expect(metrics.contentOffsetTop).toBe(0);
    expect(metrics.paddingTopMatches).toBe(true);
    expect(metrics.overlayWhiteSpace).toBe('normal');
  };

  // JavaScript: keywords, builtins, strings, numbers, regexps and comments.
  await openPath(page, '/home/samples/app.js');
  await expectDoc(page, 'app.js');
  await expectProfile('auto', 'JavaScript (auto)');
  await expect(page.locator('#editor-highlight')).toBeVisible();
  await expect(page.locator('#text-panel')).toHaveClass(/is-highlighted/);
  await expectOverlayAligned();
  // Selecting text must not disturb the overlay's alignment.
  await page.locator('#editor-textarea').evaluate((textarea) => {
    textarea.focus();
    textarea.select();
  });
  await expectOverlayAligned();
  expect(await tokens('keyword')).toEqual(expect.arrayContaining(['import', 'export', 'async', 'function', 'const', 'if', 'return']));
  expect(await tokens('builtin')).toContain('console');
  expect(await tokens('string')).toContain("'world'");
  expect(await tokens('number')).toEqual(expect.arrayContaining(['42', '0.5']));
  expect(await tokens('regexp')).toContain('/^[a-z ]+$/i');
  expect(await tokens('comment')).toContain('// Greet a user and show a computed value.');

  // TypeScript: TS keywords and type words.
  await openPath(page, '/home/samples/types.ts');
  await expectDoc(page, 'types.ts');
  await expectProfile('auto', 'TypeScript (auto)');
  expect(await tokens('keyword')).toContain('interface');
  expect(await tokens('type')).toEqual(expect.arrayContaining(['number', 'string', 'boolean']));

  // JSX and TSX: tags, attributes and embedded expressions.
  await openPath(page, '/home/samples/Widget.jsx');
  await expectDoc(page, 'Widget.jsx');
  await expectProfile('auto', 'JSX (auto)');
  expect(await tokens('tag')).toEqual(expect.arrayContaining(['section', 'h2', 'p']));
  expect(await tokens('attr')).toContain('className');
  expect(await tokens('keyword')).toContain('const');

  await openPath(page, '/home/samples/Widget.tsx');
  await expectDoc(page, 'Widget.tsx');
  await expectProfile('auto', 'TSX (auto)');
  expect(await tokens('tag')).toEqual(expect.arrayContaining(['article', 'h2', 'span']));
  expect(await tokens('keyword')).toContain('type');
  expect(await tokens('type')).toEqual(expect.arrayContaining(['string', 'number']));

  // Shell: shebang comment, variables, keywords, builtins and flags.
  await openPath(page, '/home/samples/deploy.sh');
  await expectDoc(page, 'deploy.sh');
  await expectProfile('auto', 'Shell (auto)');
  expect(await tokens('comment')).toContain('#!/bin/sh');
  expect(await tokens('variable')).toContain('TARGET');
  expect(await tokens('keyword')).toEqual(expect.arrayContaining(['if', 'for', 'do', 'done', 'fi']));
  expect(await tokens('builtin')).toEqual(expect.arrayContaining(['[', 'echo', 'set']));

  // Markdown: heading, list, task, emphasis, links, quotes and fenced code.
  await openPath(page, '/home/README.md');
  await expectDoc(page, 'README.md');
  await expectProfile('auto', 'Markdown (auto)');
  expect(await tokens('heading')).toContain('# TextEditor demo');

  await openPath(page, '/home/samples/guide.md');
  await expectDoc(page, 'guide.md');
  await expectProfile('auto', 'Markdown (auto)');
  expect(await tokens('heading')).toContain('# Release guide');
  expect(await tokens('list')).toContain('-');
  expect(await tokens('keyword')).toContain('[x]');
  expect(await tokens('strong')).toContain('**Build**');
  expect(await tokens('emphasis')).toContain('*careful*');
  expect(await tokens('link')).toContain('manual');
  expect(await tokens('code')).toEqual(expect.arrayContaining(['`notes`', 'make release']));
  expect(await tokens('quote')).toContain('> ');
  expect(await tokens('strike')).toContain('~~old~~');

  // Makefile: variables, targets, directives, comments and recipe strings.
  await openPath(page, '/home/samples/Makefile');
  await expectDoc(page, 'Makefile');
  await expectProfile('auto', 'Makefile (auto)');
  expect(await tokens('variable')).toEqual(expect.arrayContaining(['APP', 'VERSION', '$(wildcard src/*.js)']));
  expect(await tokens('function')).toEqual(expect.arrayContaining(['all', 'clean']));
  expect(await tokens('keyword')).toContain('.PHONY');
  expect(await tokens('comment')).toContain('# Build the mock app package.');
  expect(await tokens('string')).toContain('"Building $@"');

  // Extensionless file: profile detected from the shebang content.
  await openPath(page, '/home/samples/run-tool');
  await expectDoc(page, 'run-tool');
  await expectProfile('auto', 'JavaScript (auto)');
  expect(await tokens('builtin')).toContain('console');
  expect(await tokens('comment')).toContain('// Extensionless Node script detected from its shebang.');

  // Unknown extension falls back to Plain Text with no overlay.
  await openPath(page, '/home/samples/mystery.conf');
  await expectDoc(page, 'mystery.conf');
  await expectProfile('auto', 'Plain Text (auto)');
  await expect(page.locator('#editor-highlight')).toBeHidden();
  await expect(page.locator('#text-panel')).not.toHaveClass(/is-highlighted/);
  await expect(page.locator('#editor-highlight-content')).toBeEmpty();

  // Other dotfiles without a profile still fall back to Plain Text.
  await openPath(page, '/home/.gitignore');
  await expectDoc(page, '.gitignore');
  await expectProfile('auto', 'Plain Text (auto)');
  await expect(page.locator('#editor-highlight')).toBeHidden();

  // Dotenv files use the Shell profile for KEY=value assignments.
  await openPath(page, '/home/.env');
  await expectDoc(page, '.env');
  await expectProfile('auto', 'Shell (auto)');
  await expect(page.locator('#editor-highlight')).toBeVisible();
  expect(await tokens('variable')).toEqual(expect.arrayContaining(['DATABASE_URL', 'API_KEY', 'DEBUG']));
  expect(await tokens('operator')).toContain('=');
  expect(await tokens('string')).toEqual(
    expect.arrayContaining(['postgres://localhost/app', 'change-me', 'true']),
  );
  await expectOverlayAligned();

  // .env.* variants are treated the same way.
  await openPath(page, '/home/projects/.env.local');
  await expectDoc(page, '.env.local');
  await expectProfile('auto', 'Shell (auto)');
  expect(await tokens('variable')).toContain('LOCAL_ONLY');
  expect(await tokens('string')).toContain('yes');

  // Files with a .env extension such as foo.env also use Shell.
  await openPath(page, '/home/samples/foo.env');
  await expectDoc(page, 'foo.env');
  await expectProfile('auto', 'Shell (auto)');
  expect(await tokens('variable')).toEqual(expect.arrayContaining(['APP_ENV', 'DEBUG']));
  expect(await tokens('string')).toEqual(expect.arrayContaining(['production', 'true']));
  expect(await tokens('comment')).toContain('# dotenv with an ordinary prefix');

  // Manual override: Plain Text -> Shell -> Markdown, and back to Auto.
  await openPath(page, '/home/README.md');
  await expectDoc(page, 'README.md');
  await expectProfile('auto', 'Markdown (auto)');
  await page.selectOption('#profile-select', 'text');
  await expect(page.locator('#file-profile')).toHaveText('Plain Text');
  await expect(page.locator('#editor-highlight')).toBeHidden();
  await expect(page.locator('#editor-highlight-content')).toBeEmpty();

  await page.selectOption('#profile-select', 'shell');
  await expect(page.locator('#file-profile')).toHaveText('Shell');
  await expect(page.locator('#editor-highlight')).toBeVisible();
  expect(await tokens('comment')).toContain('# TextEditor demo');
  expect(await tokens('heading')).toEqual([]);

  // Reloading the same file keeps the manual profile choice.
  const downloadsBefore = mock.state.log.filter((entry) => entry.api === 'SYNO.FileStation.Download').length;
  await page.locator('#reload-button').click();
  await expect
    .poll(() => mock.state.log.filter((entry) => entry.api === 'SYNO.FileStation.Download').length)
    .toBe(downloadsBefore + 1);
  await expect(page.locator('#reload-button')).toBeEnabled();
  await expect(page.locator('#profile-select')).toHaveValue('shell');
  await expect(page.locator('#file-profile')).toHaveText('Shell');

  await page.selectOption('#profile-select', 'auto');
  await expect(page.locator('#file-profile')).toHaveText('Markdown (auto)');
  expect(await tokens('heading')).toContain('# TextEditor demo');

  // Opening another file resets the manual choice back to Auto.
  await page.selectOption('#profile-select', 'javascript');
  await expect(page.locator('#file-profile')).toHaveText('JavaScript');
  await openPath(page, '/home/samples/types.ts');
  await expectDoc(page, 'types.ts');
  await expectProfile('auto', 'TypeScript (auto)');

  // Very large files skip the highlighting overlay to keep editing responsive.
  await openPath(page, '/home/large/big.js');
  await expectDoc(page, 'big.js');
  await expectProfile('auto', 'JavaScript (auto)');
  await expect(page.locator('#editor-highlight')).toBeHidden();
  await expect(page.locator('#text-panel')).not.toHaveClass(/is-highlighted/);
  const bigLength = await page.locator('#editor-textarea').evaluate((el) => el.value.length);
  expect(bigLength).toBeGreaterThan(300000);
});

test('switches between Dark, Light and Auto appearance and remembers the choice', async ({ page, mock }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await launchApp(page, mock);
  await openPath(page, '/home/README.md');
  await expectDoc(page, 'README.md');
  await expect(page.locator('#editor-highlight-content .tok-heading').first()).toBeVisible();

  const readTheme = () =>
    page.evaluate(() => {
      const heading = document.querySelector('#editor-highlight-content .tok-heading');
      return {
        theme: document.documentElement.dataset.theme,
        mode: document.documentElement.dataset.themeMode,
        stored: window.localStorage.getItem('simpletexteditor.theme'),
        bodyBg: getComputedStyle(document.body).backgroundColor,
        headingColor: heading ? getComputedStyle(heading).color : null,
        colorScheme: getComputedStyle(document.documentElement).colorScheme,
      };
    });

  // Auto defaults to the OS preference (light in this run).
  await expect(page.locator('#theme-select')).toHaveValue('auto');
  const light = await readTheme();
  expect(light).toMatchObject({ theme: 'light', mode: 'auto', stored: null, colorScheme: 'light' });

  // Dark changes surfaces, text, color-scheme and syntax tokens, and persists.
  await page.selectOption('#theme-select', 'dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const dark = await readTheme();
  expect(dark).toMatchObject({ theme: 'dark', mode: 'dark', stored: 'dark', colorScheme: 'dark' });
  expect(dark.bodyBg).not.toBe(light.bodyBg);
  expect(dark.headingColor).not.toBe(light.headingColor);

  // Saved Dark survives a reload even while the OS preference is light.
  await page.reload();
  await expect(page.locator('#connection-status')).toHaveAttribute('data-state', 'connected');
  await expect(page.locator('#file-list')).toBeVisible();
  await expect(page.locator('#theme-select')).toHaveValue('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await openPath(page, '/home/README.md');
  await expectDoc(page, 'README.md');
  await expect(page.locator('#editor-highlight-content .tok-heading').first()).toBeVisible();
  const darkAfterReload = await readTheme();
  expect(darkAfterReload.theme).toBe('dark');
  expect(darkAfterReload.headingColor).toBe(dark.headingColor);

  // Light overrides the OS preference and persists.
  await page.selectOption('#theme-select', 'light');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  const lightAfterDark = await readTheme();
  expect(lightAfterDark).toMatchObject({ theme: 'light', mode: 'light', stored: 'light' });
  expect(lightAfterDark.bodyBg).toBe(light.bodyBg);
  expect(lightAfterDark.headingColor).toBe(light.headingColor);

  // Auto follows prefers-color-scheme changes live.
  await page.selectOption('#theme-select', 'auto');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(await readTheme()).toMatchObject({ theme: 'light', mode: 'auto', stored: 'auto' });

  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const autoDark = await readTheme();
  expect(autoDark).toMatchObject({ theme: 'dark', mode: 'auto', stored: 'auto' });
  expect(autoDark.bodyBg).toBe(dark.bodyBg);
  expect(autoDark.headingColor).toBe(dark.headingColor);

  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(await readTheme()).toMatchObject({ theme: 'light', mode: 'auto', stored: 'auto' });

  // Auto with a dark OS preference reloads directly into Dark.
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.reload();
  await expect(page.locator('#connection-status')).toHaveAttribute('data-state', 'connected');
  await expect(page.locator('#theme-select')).toHaveValue('auto');
  const autoReloaded = await readTheme();
  expect(autoReloaded).toMatchObject({ theme: 'dark', mode: 'auto', stored: 'auto' });
});

test('shows the session overlay when DSM expires, then retries and saves pending edits', async ({
  page,
  mock,
}) => {
  await launchApp(page, mock);
  await openPath(page, '/home/.env');
  await expectDoc(page, '.env');

  const area = page.locator('#editor-textarea');
  const edited = 'DATABASE_URL=postgres://localhost/app\nOFFLINE_EDIT=yes\n';
  await area.fill(edited);
  await expect(page.locator('#save-button')).toBeEnabled();

  // Expire the session: the next API call, including the token refresh, fails.
  await setSessionValid(mock, false);
  await page.locator('#save-button').click();

  const overlay = page.locator('#session-overlay');
  await expect(overlay).toBeVisible();
  await expect(page.locator('#session-title')).toHaveText('DSM session required');
  await expect(page.locator('#session-message')).toContainText('session has expired');
  await expect(page.locator('#connection-label')).toHaveText('Session expired');
  await expect(page.locator('#connection-status')).toHaveAttribute('data-state', 'error');
  await expect(page.locator('#app-shell')).toHaveAttribute('inert', '');
  await expect(page.locator('#session-retry')).toBeFocused();
  await expect(page.locator('#session-login-link')).toHaveAttribute('href', '/');
  await expect(page.locator('#modal-backdrop')).toBeHidden();

  // The unsaved edit is retained while the overlay is up; nothing was uploaded.
  await expect(area).toHaveValue(edited);
  await expect(page.locator('#doc-status')).toHaveText('Unsaved changes');
  expect(mock.state.fs.get('/home/.env').content.toString('utf8')).not.toBe(edited);
  expect(mock.state.log.filter((entry) => entry.api === 'SYNO.FileStation.Upload')).toHaveLength(0);

  // Session restored: Try again reconnects, reloads the browser and keeps edits.
  await setSessionValid(mock, true);
  await page.locator('#session-retry').click();
  await expect(overlay).toBeHidden();
  await expect(page.locator('#connection-label')).toHaveText('Connected');
  await expect(page.locator('#app-shell')).not.toHaveAttribute('inert', '');
  await expect(page.locator('#file-list')).toBeVisible();
  await expect(area).toHaveValue(edited);
  await expect(page.locator('#doc-status')).toHaveText('Unsaved changes');
  await expect(page.locator('#save-button')).toBeEnabled();

  await page.locator('#save-button').click();
  await expect(page.locator('#doc-status')).toHaveText('All changes saved');
  await expect(page.locator('#save-button')).toBeDisabled();
  expect(mock.state.fs.get('/home/.env').content.toString('utf8')).toBe(edited);
  expect(
    mock.state.log.filter(
      (entry) => entry.api === 'SYNO.FileStation.Upload' && entry.filename === '.env',
    ),
  ).toHaveLength(1);
});
