/**
 * Helpers for File Station style paths such as "/home/projects/.env".
 * A path with no segments ("/" or null) represents the virtual root that
 * lists shared folders.
 */

/** True for the virtual root (shared folder list). */
export function isRootPath(path) {
  return !path || path === '/';
}

/** Parent folder of a File Station path; "/share" -> "/" (virtual root). */
export function dirname(path) {
  if (isRootPath(path)) return '/';
  const index = path.lastIndexOf('/');
  if (index <= 0) return '/';
  return path.slice(0, index);
}

/** Final path segment. */
export function basename(path) {
  if (isRootPath(path)) return '';
  return path.slice(path.lastIndexOf('/') + 1);
}

/** Join a folder and a single child name. */
export function joinPath(folder, name) {
  const base = isRootPath(folder) ? '' : folder.replace(/\/+$/, '');
  const child = String(name).replace(/^\/+/, '');
  return `${base}/${child}`;
}

/**
 * Breadcrumb segments for a path.
 * @param {string|null} path
 * @returns {{name: string, path: string}[]}
 */
export function breadcrumbs(path) {
  if (isRootPath(path)) return [];
  const segments = path.split('/').slice(1);
  const crumbs = [];
  let current = '';
  for (const segment of segments) {
    current += `/${segment}`;
    crumbs.push({ name: segment, path: current });
  }
  return crumbs;
}

/**
 * Explain why a name can't be used for a new file, or return null if it can.
 * @param {string} name
 * @returns {string|null}
 */
export function fileNameProblem(name) {
  if (!name) return 'Enter a file name.';
  if (name === '.' || name === '..') return 'That name is reserved.';
  if (name.includes('/')) return "A file name can't contain a slash (/).";
  if (/[\u0000-\u001f\u007f]/.test(name)) return "A file name can't contain control characters.";
  if (new TextEncoder().encode(name).length > 255) return 'That file name is too long.';
  return null;
}
