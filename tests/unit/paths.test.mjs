import test from 'node:test';
import assert from 'node:assert/strict';

import {
  dirname,
  basename,
  joinPath,
  breadcrumbs,
  isRootPath,
  fileNameProblem,
} from '../../package/ui/js/paths.js';

test('root helpers', () => {
  assert.equal(isRootPath(null), true);
  assert.equal(isRootPath(''), true);
  assert.equal(isRootPath('/'), true);
  assert.equal(isRootPath('/home'), false);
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

test('fileNameProblem accepts ordinary names and explains unusable ones', () => {
  for (const name of ['notes.txt', '.env', '..env', 'Makefile', 'my file.txt', 'å,b.txt']) {
    assert.equal(fileNameProblem(name), null, name);
  }
  for (const name of ['', '.', '..', 'a/b', 'a\nb', 'é'.repeat(128)]) {
    assert.equal(typeof fileNameProblem(name), 'string', JSON.stringify(name));
  }
});
