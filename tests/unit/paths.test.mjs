import test from 'node:test';
import assert from 'node:assert/strict';

import {
  normalizePath,
  dirname,
  basename,
  joinPath,
  breadcrumbs,
  isRootPath,
  isShareRoot,
  PathError,
} from '../../package/ui/js/paths.js';

test('normalizePath accepts full paths, relative input and redundant slashes', () => {
  assert.equal(normalizePath('/home/projects/.env'), '/home/projects/.env');
  assert.equal(normalizePath('  home/projects/notes  '), '/home/projects/notes');
  assert.equal(normalizePath('//home///my folder//my file.txt/'), '/home/my folder/my file.txt');
  assert.equal(normalizePath('/'), '/');
  assert.equal(normalizePath('///'), '/');
  assert.equal(normalizePath('/home/.env'), '/home/.env');
  assert.equal(normalizePath('/home/Dockerfile'), '/home/Dockerfile');
  assert.equal(normalizePath('/home/.config/app/settings.json'), '/home/.config/app/settings.json');
});

test('normalizePath rejects empty paths and dot segments', () => {
  assert.throws(() => normalizePath(''), PathError);
  assert.throws(() => normalizePath('   '), PathError);
  assert.throws(() => normalizePath('/home/../etc/passwd'), PathError);
  assert.throws(() => normalizePath('/home/./file'), PathError);
  assert.throws(() => normalizePath('/home/..'), PathError);
  // Dots inside a file name are fine.
  assert.equal(normalizePath('/home/..env'), '/home/..env');
});

test('root helpers', () => {
  assert.equal(isRootPath(null), true);
  assert.equal(isRootPath(''), true);
  assert.equal(isRootPath('/'), true);
  assert.equal(isRootPath('/home'), false);
  assert.equal(isShareRoot('/home'), true);
  assert.equal(isShareRoot('/home/projects'), false);
  assert.equal(isShareRoot('/'), false);
  assert.equal(isShareRoot(null), false);
});

test('dirname and basename', () => {
  assert.equal(dirname('/home/projects/.env'), '/home/projects');
  assert.equal(dirname('/home/file.txt'), '/home');
  assert.equal(dirname('/home'), '/');
  assert.equal(dirname('/'), '/');
  assert.equal(dirname(null), '/');

  assert.equal(basename('/home/projects/.env'), '.env');
  assert.equal(basename('/home/file.txt'), 'file.txt');
  assert.equal(basename('/home'), 'home');
  assert.equal(basename('/'), '');
  assert.equal(basename(null), '');
});

test('joinPath handles roots, trailing slashes and dot names', () => {
  assert.equal(joinPath('/home/projects', '.env'), '/home/projects/.env');
  assert.equal(joinPath('/home', 'file.txt'), '/home/file.txt');
  assert.equal(joinPath('/home/', 'file.txt'), '/home/file.txt');
  assert.equal(joinPath('/', 'home'), '/home');
  assert.equal(joinPath(null, 'home'), '/home');
  assert.equal(joinPath('/home', '/nested'), '/home/nested');
});

test('breadcrumbs builds cumulative paths', () => {
  assert.deepEqual(breadcrumbs(null), []);
  assert.deepEqual(breadcrumbs('/'), []);
  assert.deepEqual(breadcrumbs('/home'), [{ name: 'home', path: '/home' }]);
  assert.deepEqual(breadcrumbs('/home/projects/.hidden'), [
    { name: 'home', path: '/home' },
    { name: 'projects', path: '/home/projects' },
    { name: '.hidden', path: '/home/projects/.hidden' },
  ]);
  assert.deepEqual(breadcrumbs('/home/my folder/with space.txt'), [
    { name: 'home', path: '/home' },
    { name: 'my folder', path: '/home/my folder' },
    { name: 'with space.txt', path: '/home/my folder/with space.txt' },
  ]);
});
