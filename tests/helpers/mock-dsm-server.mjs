#!/usr/bin/env node
/**
 * Local mock of the small part of DSM that TextEditor uses.
 *
 * It serves the static UI at /webman/3rdparty/simpletexteditor/ and implements
 * SYNO.API.Auth (method=token), SYNO.FileStation.List (list_share, list,
 * getinfo), SYNO.FileStation.Download (download), SYNO.FileStation.Delete
 * (delete), SYNO.FileStation.Rename (rename) and SYNO.FileStation.Upload
 * (upload) against an in-memory file system.
 *
 * Used by the Playwright E2E tests and by `make dev` for manual testing.
 * Test-only control endpoints live under /__mock/*. `/mock/desktop` serves a
 * tiny ExtJS/AppWindow stand-in that loads the real ui/config and
 * dsm-wrapper.js so the native-window integration can be tested locally.
 *
 * Usage: node tests/helpers/mock-dsm-server.mjs [--port 8787] [--host 127.0.0.1]
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const UI_DIR = path.join(ROOT, 'package', 'ui');
const APP_PATH = '/webman/3rdparty/simpletexteditor/index.html';
const SESSION_COOKIE = 'id';
const SESSION_ID = 'mock-session';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

/* ----------------------------------------------------------- Demo file set */

function utf16leBuffer(text) {
  const body = Buffer.from(text, 'utf16le');
  return Buffer.concat([Buffer.from([0xff, 0xfe]), body]);
}

function makeLargeText(minBytes) {
  const line = '2026-12-26 12:00:00 INFO  rotating log entry for the TextEditor demo file\n';
  let text = '';
  while (Buffer.byteLength(text) < minBytes) text += line;
  return Buffer.from(text, 'utf8');
}

/** A one-page, pure ASCII PDF. */
function createPdf(text) {
  const content = `BT /F1 36 Tf 60 700 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = pdf.length;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return `${String(offset).padStart(10, '0')} 00000 n \n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.join('')}`;
  return `${pdf}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
}

function createDefaultFs() {
  const baseTime = 1798320000; // fixed timestamp so listings are deterministic
  const nodes = new Map();

  const ensureDir = (dirPath, extra = {}) => {
    if (nodes.has(dirPath)) return nodes.get(dirPath);
    const parent = path.posix.dirname(dirPath);
    if (dirPath !== '/' && parent !== dirPath) ensureDir(parent);
    const node = {
      isdir: true,
      name: path.posix.basename(dirPath),
      path: dirPath,
      mtime: baseTime,
      writable: true,
      share: false,
      ...extra,
    };
    nodes.set(dirPath, node);
    return node;
  };

  let timeCounter = 0;
  const addFile = (filePath, content, extra = {}) => {
    const parent = path.posix.dirname(filePath);
    ensureDir(parent);
    const data = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    timeCounter += 1;
    const node = {
      isdir: false,
      name: path.posix.basename(filePath),
      path: filePath,
      content: data,
      mtime: baseTime + timeCounter,
      writable: true,
      ...extra,
    };
    nodes.set(filePath, node);
    return node;
  };

  ensureDir('/home', { share: true });
  ensureDir('/photos', { share: true });

  addFile('/home/.env', 'DATABASE_URL=postgres://localhost/app\nAPI_KEY=change-me\nDEBUG=true\n');
  addFile('/home/.gitignore', 'node_modules/\n*.log\n.env\n');
  addFile(
    '/home/README.md',
    '# TextEditor demo\n\nThis folder is served by the local mock DSM and is not on a real NAS.\n',
  );
  addFile('/home/notes.txt', 'Café notes — naïve résumé\n日本語のテキストも編集できます。\n');
  addFile('/home/crlf.txt', 'first line\r\nsecond line\r\nthird line\r\n');
  addFile('/home/mixed-eol.txt', 'one\r\ntwo\r\nthree\n');
  addFile('/home/utf16.txt', utf16leBuffer('Hello UTF-16\r\nSecond line\r\n'));
  addFile(
    '/home/bom.txt',
    Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('BOM file\nSecond line\n', 'utf8')]),
  );
  addFile('/home/empty.txt', '');
  addFile('/home/Dockerfile', 'FROM alpine:3.20\nRUN echo "extensionless files are editable"\n');
  addFile('/home/projects/todo.txt', '- write the editor\n- test on DS218+\n');
  addFile('/home/projects/notes', 'This file has no extension.\n');
  addFile('/home/projects/.env.local', 'LOCAL_ONLY=yes\n');
  addFile('/home/projects/sample.json', '{\n  "name": "simple-text-editor",\n  "version": 1\n}\n');
  addFile('/home/my folder/with space.txt', 'A file inside a folder whose name contains a space.\n');
  addFile('/home/images/logo.png', Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from([0, 0, 0, 13, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10])]));
  // logo.png above is only a PNG header; these are real images.
  for (const size of [48, 256]) {
    addFile(`/home/images/icon-${size}.png`, fs.readFileSync(path.join(UI_DIR, 'images', `icon_${size}.png`)));
  }
  addFile('/home/manual.pdf', createPdf('Hello PDF'));
  addFile('/home/archive.bin', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00]));
  addFile('/home/latin1.txt', Buffer.from([0x43, 0x61, 0x66, 0xe9, 0x20, 0x0a]));
  addFile('/home/large/large.txt', makeLargeText(1024 * 1024 + 51200));
  addFile('/home/large/exactly-20mb.bin', Buffer.alloc(20 * 1024 * 1024));
  addFile('/home/large/just-under-20mb.bin', Buffer.alloc(20 * 1024 * 1024 - 1));
  // Large but under 20 MiB, so it opens without confirmation. Above the
  // highlighting cutoff, so the editor must fall back to plain text rendering.
  addFile(
    '/home/large/big.js',
    Buffer.from('// large script\n' + 'const line = "value";\n'.repeat(16000), 'utf8'),
  );
  ensureDir('/home/empty-folder', { share: false });
  ensureDir('/home/readonly', { share: false, writable: false });
  addFile('/home/readonly/locked.txt', 'This folder is read-only in the mock.\n', { writable: false });

  // Sample files with different syntax profiles for highlighting tests.
  addFile(
    '/home/samples/app.js',
    [
      "import { readFile } from 'node:fs/promises';",
      '',
      '// Greet a user and show a computed value.',
      "export async function greet(name = 'world') {",
      "  const pattern = /^[a-z ]+$/i;",
      '  const total = 42 + 0.5;',
      '  const message = `Hello, ${name}!`;',
      '  if (!pattern.test(name)) return null;',
      '  console.log(message, total, true);',
      '  return message;',
      '}',
      '',
    ].join('\n'),
  );
  addFile(
    '/home/samples/types.ts',
    [
      'interface User {',
      '  id: number;',
      '  name: string;',
      '  active?: boolean;',
      '}',
      '',
      "type UserId = User['id'];",
      '',
      'export function findUser(users: User[], id: UserId): User | undefined {',
      '  return users.find((user) => user.id === id);',
      '}',
      '',
    ].join('\n'),
  );
  addFile(
    '/home/samples/Widget.jsx',
    [
      "import React from 'react';",
      '',
      'export function Widget({ title, count }) {',
      "  const label = count === 1 ? 'item' : 'items';",
      '  return (',
      '    <section className="widget" data-count={count}>',
      '      <h2>{title}</h2>',
      '      <p>You have {count} {label}.</p>',
      '    </section>',
      '  );',
      '}',
      '',
    ].join('\n'),
  );
  addFile(
    '/home/samples/Widget.tsx',
    [
      'type WidgetProps = {',
      '  title: string;',
      '  count: number;',
      '};',
      '',
      'export function Widget({ title, count }: WidgetProps) {',
      '  return (',
      '    <article className="widget">',
      '      <h2>{title}</h2>',
      '      <span>{count}</span>',
      '    </article>',
      '  );',
      '}',
      '',
    ].join('\n'),
  );
  addFile(
    '/home/samples/deploy.sh',
    [
      '#!/bin/sh',
      '# Deploy the mock app.',
      'set -eu',
      '',
      'TARGET="${1:-/volume1/web}"',
      'echo "Deploying to $TARGET"',
      'for file in index.html app.js; do',
      '  cp "$file" "$TARGET/$file"',
      'done',
      'if [ -d "$TARGET/assets" ]; then',
      '  echo "Assets ready"',
      'fi',
      '',
    ].join('\n'),
  );
  addFile(
    '/home/samples/Makefile',
    [
      '# Build the mock app package.',
      'APP := simple-text-editor',
      'VERSION ?= 1.0.0',
      'SOURCES := $(wildcard src/*.js)',
      '',
      '.PHONY: all clean',
      '',
      'all: build/$(APP)-$(VERSION).tar.gz',
      '',
      'build/$(APP)-$(VERSION).tar.gz: $(SOURCES)',
      '\t@mkdir -p build',
      '\techo "Building $@"',
      '\ttar -czf $@ $^',
      '',
      'clean:',
      '\trm -rf build',
      '',
    ].join('\n'),
  );
  addFile(
    '/home/samples/guide.md',
    [
      '# Release guide',
      '',
      '- [x] **Build** the package',
      '- Use *careful* steps',
      '- Read the [manual](https://example.com/manual) and `notes`',
      '> Quoted advice with ~~old~~ text',
      '',
      '```sh',
      'make release',
      '```',
      '',
    ].join('\n'),
  );
  addFile(
    '/home/samples/run-tool',
    [
      '#!/usr/bin/env node',
      '// Extensionless Node script detected from its shebang.',
      'const files = process.argv.slice(2);',
      'console.log(`Checking ${files.length} file(s)`);',
      '',
    ].join('\n'),
  );
  addFile('/home/samples/mystery.conf', 'setting=value\n# comment\n');
  addFile('/home/samples/foo.env', 'APP_ENV=production\n# dotenv with an ordinary prefix\nDEBUG=true\n');

  addFile('/photos/holiday-plan.txt', 'Not on a real NAS either.\n');

  return nodes;
}

/* --------------------------------------------------------------- Mock state */

function createMockState() {
  return {
    fs: createDefaultFs(),
    sessionValid: true,
    currentToken: null,
    log: [],
  };
}

/* --------------------------------------------------------------- HTTP utils */

function sendJson(res, status, payload) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendApiError(res, code) {
  sendJson(res, 200, { success: false, error: { code } });
}

function sendText(res, status, text, contentType = 'text/plain; charset=utf-8') {
  const body = Buffer.from(text, 'utf8');
  res.writeHead(status, { 'Content-Type': contentType, 'Content-Length': body.length, 'Cache-Control': 'no-store' });
  res.end(body);
}

function readBody(req, limit = 64 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > limit) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const cookies = {};
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    cookies[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim());
  }
  return cookies;
}

function hasValidSessionCookie(req) {
  return parseCookies(req)[SESSION_COOKIE] === SESSION_ID;
}

function parseMultipart(body, contentType) {
  const match = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType || '');
  if (!match) return null;
  const boundary = Buffer.from(`--${(match[1] || match[2]).trim()}`, 'latin1');
  const parts = [];
  let pos = body.indexOf(boundary);
  if (pos === -1) return null;

  for (;;) {
    pos += boundary.length;
    if (body[pos] === 0x2d && body[pos + 1] === 0x2d) break; // closing "--boundary--"
    if (body[pos] === 0x0d && body[pos + 1] === 0x0a) pos += 2;
    else if (body[pos] === 0x0a) pos += 1;

    const headerEnd = body.indexOf('\r\n\r\n', pos);
    if (headerEnd === -1) break;
    const headerText = body.subarray(pos, headerEnd).toString('utf8');
    const dataStart = headerEnd + 4;
    const nextBoundary = body.indexOf(boundary, dataStart);
    if (nextBoundary === -1) break;
    let dataEnd = nextBoundary;
    if (body[dataEnd - 2] === 0x0d && body[dataEnd - 1] === 0x0a) dataEnd -= 2;
    else if (body[dataEnd - 1] === 0x0a) dataEnd -= 1;

    const headers = {};
    for (const line of headerText.split('\r\n')) {
      const index = line.indexOf(':');
      if (index > 0) headers[line.slice(0, index).trim().toLowerCase()] = line.slice(index + 1).trim();
    }
    const disposition = headers['content-disposition'] || '';
    const nameMatch = /name="((?:[^"\\]|\\.)*)"/i.exec(disposition);
    const filenameMatch = /filename="((?:[^"\\]|\\.)*)"/i.exec(disposition);
    const unescape = (value) => value.replace(/\\(.)/g, '$1');
    parts.push({
      name: nameMatch ? unescape(nameMatch[1]) : '',
      filename: filenameMatch ? unescape(filenameMatch[1]) : null,
      data: body.subarray(dataStart, dataEnd),
    });
    pos = nextBoundary;
  }
  return parts;
}

function isSafeStaticPath(filePath) {
  const resolved = path.resolve(UI_DIR, filePath);
  return resolved === UI_DIR || resolved.startsWith(UI_DIR + path.sep);
}

/* ------------------------------------------------------------- File Station */

function nodeToEntry(node, { withAdditional = true } = {}) {
  const entry = { isdir: Boolean(node.isdir), name: node.name, path: node.path };
  if (!withAdditional) return entry;
  const mtime = Math.floor(node.mtime);
  const size = node.isdir ? 4096 : node.content.length;
  const type = node.isdir ? '' : path.posix.extname(node.name).slice(1).toUpperCase();
  entry.additional = {
    real_path: `/volume1${node.path}`,
    size,
    owner: { user: 'mock', group: 'users', uid: 1024, gid: 100 },
    time: { atime: mtime, mtime, ctime: mtime, crtime: mtime },
    perm: {
      posix: node.isdir ? 0o755 : node.writable ? 0o644 : 0o444,
      is_acl_mode: false,
      acl: {
        append: Boolean(node.isdir && node.writable),
        del: Boolean(node.writable),
        exec: Boolean(node.isdir),
        read: true,
        write: Boolean(node.writable),
      },
    },
    type,
  };
  return entry;
}

function directChildren(nodes, folderPath) {
  const prefix = folderPath === '/' ? '/' : `${folderPath}/`;
  const children = [];
  for (const [nodePath, node] of nodes) {
    if (nodePath === folderPath || !nodePath.startsWith(prefix)) continue;
    const rest = nodePath.slice(prefix.length);
    if (rest && !rest.includes('/')) children.push(node);
  }
  return children.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
}

function parentPath(filePath) {
  const parent = path.posix.dirname(filePath);
  return parent === '.' ? '/' : parent;
}

function tokenFromRequest(req, url, fields = {}) {
  return url.searchParams.get('SynoToken') || req.headers['x-syno-token'] || fields.SynoToken || '';
}

function checkSession(state, req, url, token) {
  return Boolean(state.sessionValid && hasValidSessionCookie(req) && state.currentToken && token === state.currentToken);
}

function appendLog(state, entry) {
  state.log.push({ time: Date.now(), ...entry });
  if (state.log.length > 500) state.log.shift();
}

function bumpMtime(previous) {
  const now = Math.floor(Date.now() / 1000);
  return previous ? Math.max(now, Math.floor(previous) + 1) : now;
}

function listParamPath(value) {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed[0] || null;
    if (typeof parsed === 'string') return parsed;
  } catch {
    return value;
  }
  return null;
}

async function handleWebApi(state, req, res, url) {
  const contentType = (req.headers['content-type'] || '').toLowerCase();

  // ---- Upload: parameters and file live in a multipart body.
  if (req.method === 'POST' && contentType.includes('multipart/form-data')) {
    let body;
    try {
      body = await readBody(req);
    } catch {
      sendApiError(res, 1800);
      return;
    }
    const parts = parseMultipart(body, req.headers['content-type']);
    if (!parts) {
      sendApiError(res, 400);
      return;
    }
    const fields = {};
    const files = [];
    for (const part of parts) {
      if (part.filename !== null) files.push(part);
      else fields[part.name] = part.data.toString('utf8');
    }
    const api = fields.api || url.searchParams.get('api') || '';
    const method = fields.method || url.searchParams.get('method') || '';
    const token = tokenFromRequest(req, url, fields);
    if (!checkSession(state, req, url, token)) {
      sendApiError(res, 119);
      return;
    }
    if (api !== 'SYNO.FileStation.Upload' || method !== 'upload') {
      sendApiError(res, api !== 'SYNO.FileStation.Upload' ? 102 : 103);
      return;
    }
    appendLog(state, {
      api,
      method,
      folder: fields.path,
      filename: files[files.length - 1]?.filename,
      overwrite: fields.overwrite,
      create_parents: fields.create_parents,
    });

    const folder = fields.path;
    const folderNode = state.fs.get(folder);
    if (!folderNode || !folderNode.isdir) {
      sendApiError(res, 408);
      return;
    }
    if (!folderNode.writable) {
      sendApiError(res, 407);
      return;
    }
    if (files.length === 0) {
      sendApiError(res, 1802);
      return;
    }
    const filePart = files[files.length - 1];
    const filename = filePart.filename;
    if (!filename || filename.includes('/')) {
      sendApiError(res, 419);
      return;
    }
    const destPath = `${folder === '/' ? '' : folder}/${filename}`;
    const existing = state.fs.get(destPath);
    if (existing && existing.isdir) {
      sendApiError(res, 1004);
      return;
    }
    if (existing && fields.overwrite !== 'true') {
      // Like DSM: overwrite=false skips but reports success; leaving the
      // parameter out is an error.
      if (fields.overwrite === 'false') sendJson(res, 200, { success: true, data: { blSkip: true } });
      else sendApiError(res, 414);
      return;
    }
    const node = existing || {
      isdir: false,
      name: filename,
      path: destPath,
      writable: true,
    };
    node.content = Buffer.from(filePart.data);
    node.mtime = bumpMtime(existing?.mtime);
    state.fs.set(destPath, node);
    sendJson(res, 200, { success: true, data: { blSkip: false, file: filename } });
    return;
  }

  // ---- Everything else uses query parameters.
  const api = url.searchParams.get('api') || '';
  const method = url.searchParams.get('method') || '';
  const token = tokenFromRequest(req, url);

  if (api === 'SYNO.API.Auth' && method === 'token') {
    appendLog(state, { api, method });
    if (!state.sessionValid || !hasValidSessionCookie(req)) {
      sendApiError(res, 119);
      return;
    }
    state.currentToken = crypto.randomBytes(12).toString('hex');
    sendJson(res, 200, { success: true, data: { synotoken: state.currentToken, is_portal_port: false } });
    return;
  }

  if (!checkSession(state, req, url, token)) {
    sendApiError(res, 119);
    return;
  }

  if (api === 'SYNO.FileStation.List') {
    appendLog(state, {
      api,
      method,
      folder: url.searchParams.get('folder_path') || undefined,
      path: method === 'getinfo' ? listParamPath(url.searchParams.get('path')) : undefined,
    });

    if (method === 'list_share') {
      const shares = [];
      for (const node of state.fs.values()) {
        if (!node.share) continue;
        // Real DSM folders have isdir; leave it out for shares on purpose so
        // the UI's "shares are always folders" fallback is exercised too.
        const entry = nodeToEntry(node);
        delete entry.isdir;
        shares.push(entry);
      }
      shares.sort((a, b) => a.name.localeCompare(b.name));
      sendJson(res, 200, { success: true, data: { shares, offset: 0, total: shares.length } });
      return;
    }

    if (method === 'list') {
      const folderPath = url.searchParams.get('folder_path');
      const folder = folderPath ? state.fs.get(folderPath) : null;
      if (!folder || !folder.isdir) {
        sendApiError(res, 408);
        return;
      }
      const files = directChildren(state.fs, folderPath).map((node) => nodeToEntry(node));
      sendJson(res, 200, { success: true, data: { files, offset: 0, total: files.length } });
      return;
    }

    if (method === 'getinfo') {
      const requested = listParamPath(url.searchParams.get('path'));
      const node = requested ? state.fs.get(requested) : null;
      if (!node) {
        sendJson(res, 200, { success: true, data: { files: [{ code: 408, path: requested || '' }] } });
        return;
      }
      sendJson(res, 200, { success: true, data: { files: [nodeToEntry(node)] } });
      return;
    }

    sendApiError(res, 103);
    return;
  }

  if (api === 'SYNO.FileStation.Download') {
    if (method !== 'download') {
      sendApiError(res, 103);
      return;
    }
    const requested = url.searchParams.get('path') || '';
    appendLog(state, { api, method, path: requested });
    const node = state.fs.get(requested);
    if (!node) {
      sendApiError(res, 408);
      return;
    }
    if (node.isdir) {
      sendApiError(res, 408);
      return;
    }
    const filename = node.name.replace(/["\\\r\n]/g, '_');
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': node.content.length,
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    });
    res.end(node.content);
    return;
  }

  if (api === 'SYNO.FileStation.Delete' && method === 'delete') {
    const requested = listParamPath(url.searchParams.get('path')) || '';
    appendLog(state, { api, method, path: requested, recursive: url.searchParams.get('recursive') });
    const node = state.fs.get(requested);
    const code = !node ? 408 : !node.writable ? 407 : 0;
    if (code) {
      sendJson(res, 200, { success: false, error: { code: 900, errors: [{ code, path: requested }] } });
      return;
    }
    state.fs.delete(requested);
    sendJson(res, 200, { success: true });
    return;
  }

  // Files only: renaming a folder would also have to move its children.
  if (api === 'SYNO.FileStation.Rename' && method === 'rename') {
    const requested = listParamPath(url.searchParams.get('path')) || '';
    const name = listParamPath(url.searchParams.get('name')) || '';
    appendLog(state, { api, method, path: requested, name });
    const node = state.fs.get(requested);
    const destPath = `${parentPath(requested)}/${name}`;
    let code = 0;
    if (!node || node.isdir) code = 408;
    else if (!node.writable) code = 407;
    else if (!name || name.includes('/')) code = 419;
    else if (state.fs.has(destPath)) code = 414;
    if (code) {
      sendJson(res, 200, { success: false, error: { code: 1200, errors: [{ code, path: requested }] } });
      return;
    }
    state.fs.delete(requested);
    node.name = name;
    node.path = destPath;
    state.fs.set(destPath, node);
    sendJson(res, 200, { success: true, data: { files: [nodeToEntry(node, { withAdditional: false })] } });
    return;
  }

  appendLog(state, { api, method });
  sendApiError(res, api ? 103 : 101);
}

async function handleMockControl(state, req, res, url) {
  const pathname = url.pathname;

  if (pathname === '/__mock/health') {
    sendJson(res, 200, { ok: true });
    return true;
  }

  // Minimal stand-in for the DSM desktop: loads the package's real
  // ui/config and dsm-wrapper.js against tiny ExtJS/AppWindow shims, so the
  // native-window registration and close guard can be tested locally.
  if (pathname === '/mock/desktop') {
    if (!hasValidSessionCookie(req)) {
      res.writeHead(302, {
        Location: `/mock/login?next=${encodeURIComponent('/mock/desktop')}`,
        'Cache-Control': 'no-store',
      });
      res.end();
      return true;
    }
    serveHelperFile(res, 'native-shell.html', 'text/html; charset=utf-8');
    return true;
  }

  if (pathname === '/__mock/native-shell-env.js' || pathname === '/__mock/native-shell-boot.js') {
    serveHelperFile(res, path.basename(pathname), 'text/javascript; charset=utf-8');
    return true;
  }

  if (pathname === '/mock/login') {
    const next = url.searchParams.get('next') || APP_PATH;
    const target = next.startsWith('/') && !next.startsWith('//') ? next : APP_PATH;
    res.writeHead(302, {
      Location: target,
      'Set-Cookie': `${SESSION_COOKIE}=${SESSION_ID}; Path=/; HttpOnly; SameSite=Lax`,
      'Cache-Control': 'no-store',
    });
    res.end();
    return true;
  }

  if (pathname === '/__mock/reset' && req.method === 'POST') {
    state.fs = createDefaultFs();
    state.sessionValid = true;
    state.currentToken = null;
    state.log = [];
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (pathname === '/__mock/session' && req.method === 'POST') {
    const body = await readBody(req);
    let payload = {};
    try {
      payload = JSON.parse(body.toString('utf8') || '{}');
    } catch {
      payload = {};
    }
    if (typeof payload.valid === 'boolean') state.sessionValid = payload.valid;
    sendJson(res, 200, { ok: true, valid: state.sessionValid });
    return true;
  }

  if (pathname === '/__mock/log' && req.method === 'GET') {
    sendJson(res, 200, { log: state.log });
    return true;
  }

  if (pathname === '/__mock/file' && req.method === 'GET') {
    const filePath = url.searchParams.get('path') || '';
    const node = state.fs.get(filePath);
    if (!node || node.isdir) {
      sendJson(res, 404, { ok: false, error: 'not found' });
      return true;
    }
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': node.content.length,
      'X-Mock-Mtime': String(Math.floor(node.mtime)),
      'Cache-Control': 'no-store',
    });
    res.end(node.content);
    return true;
  }

  if (pathname === '/__mock/file' && req.method === 'POST') {
    const body = await readBody(req);
    let payload;
    try {
      payload = JSON.parse(body.toString('utf8') || '{}');
    } catch {
      sendJson(res, 400, { ok: false, error: 'invalid JSON' });
      return true;
    }
    const filePath = payload.path;
    if (typeof filePath !== 'string' || !filePath.startsWith('/')) {
      sendJson(res, 400, { ok: false, error: 'path is required' });
      return true;
    }
    let content;
    if (typeof payload.contentBase64 === 'string') content = Buffer.from(payload.contentBase64, 'base64');
    else content = Buffer.from(String(payload.content ?? ''), 'utf8');

    const parts = filePath.split('/').filter(Boolean);
    let current = '';
    for (let i = 0; i < parts.length - 1; i += 1) {
      current += `/${parts[i]}`;
      if (!state.fs.has(current)) {
        state.fs.set(current, {
          isdir: true,
          name: parts[i],
          path: current,
          mtime: Math.floor(Date.now() / 1000),
          writable: true,
          share: false,
        });
      }
    }
    const existing = state.fs.get(filePath);
    if (existing && existing.isdir) {
      sendJson(res, 400, { ok: false, error: 'path is a folder' });
      return true;
    }
    const node = existing || {
      isdir: false,
      name: parts[parts.length - 1],
      path: filePath,
      writable: true,
    };
    node.content = content;
    node.mtime = bumpMtime(existing?.mtime);
    if (typeof payload.mtime === 'number' && Number.isFinite(payload.mtime)) node.mtime = payload.mtime;
    state.fs.set(filePath, node);
    sendJson(res, 200, { ok: true, path: filePath, size: node.content.length, mtime: node.mtime });
    return true;
  }

  return false;
}

/* ------------------------------------------------------------ Static files */

function serveHelperFile(res, name, contentType) {
  const filePath = path.join(HERE, name);
  let data;
  try {
    data = fs.readFileSync(filePath);
  } catch {
    sendText(res, 404, 'Not found');
    return;
  }
  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': data.length,
    'Cache-Control': 'no-store',
  });
  res.end(data);
}

function serveStatic(req, res, url) {
  let relative = decodeURIComponent(url.pathname);
  if (relative === '/') {
    res.writeHead(302, {
      Location: hasValidSessionCookie(req) ? APP_PATH : `/mock/login?next=${encodeURIComponent(APP_PATH)}`,
      'Cache-Control': 'no-store',
    });
    res.end();
    return;
  }
  const prefix = '/webman/3rdparty/simpletexteditor/';
  if (!relative.startsWith(prefix)) {
    sendText(res, 404, 'Not found');
    return;
  }
  relative = relative.slice(prefix.length);
  if (relative === '') relative = 'index.html';
  const filePath = path.resolve(UI_DIR, relative);
  if (!isSafeStaticPath(relative)) {
    sendText(res, 403, 'Forbidden');
    return;
  }
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      sendText(res, 404, 'Not found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': 'no-store',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(filePath).pipe(res);
  });
}

/* --------------------------------------------------------------- The server */

export function createMockDsmServer() {
  const state = createMockState();

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');

      if (url.pathname === '/webapi/entry.cgi') {
        await handleWebApi(state, req, res, url);
        return;
      }

      if (
        url.pathname.startsWith('/__mock/') ||
        url.pathname === '/mock/login' ||
        url.pathname === '/mock/desktop'
      ) {
        const handled = await handleMockControl(state, req, res, url);
        if (handled) return;
        sendJson(res, 404, { ok: false, error: 'unknown mock endpoint' });
        return;
      }

      if (req.method === 'GET' || req.method === 'HEAD') {
        serveStatic(req, res, url);
        return;
      }

      sendText(res, 405, 'Method not allowed');
    } catch (error) {
      if (!res.headersSent) sendJson(res, 500, { ok: false, error: String(error?.message || error) });
      else res.end();
    }
  });

  return { server, state };
}

export function startMockDsmServer({ port = 8787, host = '127.0.0.1', quiet = false } = {}) {
  const { server, state } = createMockDsmServer();
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      const address = server.address();
      const actualPort = typeof address === 'object' && address ? address.port : port;
      if (!quiet) {
        console.log(`TextEditor mock DSM listening on http://${host}:${actualPort}`);
        console.log(`Open: http://${host}:${actualPort}/`);
      }
      resolve({ server, state, port: actualPort, host, url: `http://${host}:${actualPort}` });
    });
  });
}

function parseCliArgs(argv) {
  const options = { port: 8787, host: '127.0.0.1', quiet: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--port' || arg === '-p') {
      options.port = Number(argv[++i]);
    } else if (arg === '--host') {
      options.host = argv[++i];
    } else if (arg === '--quiet') {
      options.quiet = true;
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node tests/helpers/mock-dsm-server.mjs [--port 8787] [--host 127.0.0.1] [--quiet]');
      process.exit(0);
    }
  }
  if (!Number.isInteger(options.port) || options.port < 0) {
    console.error('Invalid --port value');
    process.exit(2);
  }
  return options;
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const options = parseCliArgs(process.argv.slice(2));
  startMockDsmServer(options).catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
