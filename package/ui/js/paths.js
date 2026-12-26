/**
 * Helpers for File Station style paths such as "/home/projects/.env".
 * A path with no segments ("/" or null) represents the virtual root that
 * lists shared folders.
 */

export class PathError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PathError';
  }
}

/**
 * Clean up a path typed or returned by the API.
 * @param {string} input
 * @returns {string}
 */
export function normalizePath(input) {
  if (typeof input !== 'string') throw new PathError('Enter a file or folder path.');
  let path = input.trim();
  if (!path) throw new PathError('Enter a file or folder path.');
  if (!path.startsWith('/')) path = `/${path}`;
  path = path.replace(/\/+/g, '/');
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
  const segments = path.split('/').slice(1);
  if (segments.some((segment) => segment === '.' || segment === '..')) {
    throw new PathError('Paths containing "." or ".." segments are not supported.');
  }
  return path;
}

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

/** True if the path points directly inside a shared folder root. */
export function isShareRoot(path) {
  return !isRootPath(path) && path.indexOf('/', 1) === -1;
}
