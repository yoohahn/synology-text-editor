import { expect } from './fixtures.js';

/** Sign in through the mock portal (sets the DSM session cookie) and wait for boot. */
export async function launchApp(page, mock) {
  await page.goto(`${mock.url}/`);
  await expect(page.locator('#connection-status')).toHaveAttribute('data-state', 'connected');
  await expect(page.locator('#connection-label')).toHaveText('Connected');
  await expect(page.locator('#file-list')).toBeVisible();
}

/** Browse from the shared-folder root to a path, clicking each folder and finally the entry. */
export async function openPath(page, path) {
  const currentCrumb = page.locator('#breadcrumbs .crumb.is-current');
  const rootCrumb = page.locator('#breadcrumbs .crumb').first();
  await expect(page.locator('#browser-loading')).toBeHidden();
  if ((await currentCrumb.textContent()) !== 'Shared folders') await rootCrumb.click();
  await expect(currentCrumb).toHaveText('Shared folders');

  const segments = path.split('/').filter(Boolean);
  for (const [index, name] of segments.entries()) {
    const entry = page.locator(`#file-list .entry[data-name="${name}"]`);
    await expect(entry).toBeVisible();
    const isDir = (await entry.getAttribute('data-type')) === 'dir';
    await entry.click();
    if (isDir) await expect(currentCrumb).toHaveText(name);
    else expect(index, `${name} is the last segment`).toBe(segments.length - 1);
  }
}

/** Wait until the editor shows the named file. */
export async function expectDoc(page, name) {
  await expect(page.locator('#editor-doc')).toBeVisible();
  await expect(page.locator('#file-name')).toHaveText(name);
}

/** Change the mock NAS file system behind the app's back ("external" edit). */
export async function externalWrite(mock, filePath, content, { mtime } = {}) {
  const payload = { path: filePath };
  if (typeof content === 'string') {
    payload.content = content;
  } else {
    payload.contentBase64 = Buffer.from(content).toString('base64');
  }
  if (mtime !== undefined) payload.mtime = mtime;
  const response = await fetch(`${mock.url}/__mock/file`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  expect(response.ok, `externalWrite(${filePath})`).toBe(true);
  return response.json();
}

/** Toggle the mock DSM session validity. */
export async function setSessionValid(mock, valid) {
  const response = await fetch(`${mock.url}/__mock/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ valid }),
  });
  expect(response.ok, 'setSessionValid').toBe(true);
}
