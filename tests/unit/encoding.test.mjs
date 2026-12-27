import test from 'node:test';
import assert from 'node:assert/strict';

import {
  analyzeBytes,
  encodeText,
  detectEol,
  detectImage,
  isPdf,
  hasMixedEol,
  formatBytes,
  encodingLabel,
  eolLabel,
  SIZE_CONFIRM_THRESHOLD,
  BINARY_REASONS,
} from '../../package/ui/js/encoding.js';

const bytes = (...parts) => Buffer.concat(parts.map((part) => (typeof part === 'string' ? Buffer.from(part, 'utf8') : Buffer.from(part))));
const utf16le = (text) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
const utf16be = (text) => {
  const le = Buffer.from(text, 'utf16le');
  const be = Buffer.alloc(le.length);
  for (let i = 0; i < le.length; i += 2) {
    be[i] = le[i + 1];
    be[i + 1] = le[i];
  }
  return Buffer.concat([Buffer.from([0xfe, 0xff]), be]);
};

test('SIZE_CONFIRM_THRESHOLD is exactly 20 MiB', () => {
  assert.equal(SIZE_CONFIRM_THRESHOLD, 20 * 1024 * 1024);
});

test('plain UTF-8 text is decoded as text', () => {
  const result = analyzeBytes(Buffer.from('hello world\nsecond line\n', 'utf8'));
  assert.deepEqual(result, {
    kind: 'text',
    encoding: 'utf-8',
    bom: false,
    eol: 'lf',
    mixedEol: false,
    text: 'hello world\nsecond line\n',
  });
});

test('empty files are valid empty UTF-8 text', () => {
  const result = analyzeBytes(new Uint8Array());
  assert.equal(result.kind, 'text');
  assert.equal(result.text, '');
  assert.equal(result.eol, 'lf');
  assert.equal(result.encoding, 'utf-8');
  assert.equal(result.bom, false);
});

test('text detection is content based, not extension based', () => {
  // Dotfiles and extensionless files are just text.
  for (const sample of ['DATABASE_URL=postgres://x\n', '#!/bin/sh\necho hi\n', 'plain words']) {
    const result = analyzeBytes(Buffer.from(sample));
    assert.equal(result.kind, 'text');
    assert.equal(result.text, sample);
  }
});

test('UTF-8 BOM is detected, stripped for editing and restored on save', () => {
  const original = bytes([0xef, 0xbb, 0xbf], 'héllo wörld\n');
  const result = analyzeBytes(original);
  assert.equal(result.kind, 'text');
  assert.equal(result.bom, true);
  assert.equal(result.encoding, 'utf-8');
  assert.equal(result.text, 'héllo wörld\n');
  assert.deepEqual(Buffer.from(encodeText(result.text, result)), original);
});

test('UTF-16 LE and BE with BOM decode and round-trip', () => {
  const le = analyzeBytes(utf16le('Hello UTF-16\r\nSecond line\r\n'));
  assert.equal(le.kind, 'text');
  assert.equal(le.encoding, 'utf-16le');
  assert.equal(le.bom, true);
  assert.equal(le.eol, 'crlf');
  assert.equal(le.text, 'Hello UTF-16\r\nSecond line\r\n');
  assert.deepEqual(Buffer.from(encodeText(le.text, le)), utf16le('Hello UTF-16\r\nSecond line\r\n'));

  const be = analyzeBytes(utf16be('Hello BE\n'));
  assert.equal(be.kind, 'text');
  assert.equal(be.encoding, 'utf-16be');
  assert.equal(be.bom, true);
  assert.equal(be.text, 'Hello BE\n');
  assert.deepEqual(Buffer.from(encodeText(be.text, be)), utf16be('Hello BE\n'));
});

test('NUL bytes make a file binary', () => {
  const result = analyzeBytes(Buffer.from([0x68, 0x69, 0x00, 0x21]));
  assert.equal(result.kind, 'binary');
  assert.equal(result.reason, 'nul');
  assert.equal(result.message, BINARY_REASONS.nul);
});

test('invalid UTF-8 is reported as binary, not garbled text', () => {
  const result = analyzeBytes(Buffer.from([0x43, 0x61, 0x66, 0xe9, 0x0a]));
  assert.equal(result.kind, 'binary');
  assert.equal(result.reason, 'invalid-utf8');
  assert.match(result.message, /UTF-8/);
});

test('binary control characters are rejected; tab, newline, form feed and CR are allowed', () => {
  const allowed = analyzeBytes(Buffer.from('col1\tcol2\nnext\r\npage\fbreak'));
  assert.equal(allowed.kind, 'text');

  for (const byte of [0x01, 0x07, 0x08, 0x0b, 0x1b, 0x7f]) {
    const result = analyzeBytes(Buffer.from([0x41, byte, 0x42]));
    assert.equal(result.kind, 'binary', `byte 0x${byte.toString(16)} should be binary`);
    assert.equal(result.reason, 'control');
  }
});

test('C1 controls in UTF-8 are treated as binary', () => {
  const result = analyzeBytes(Buffer.from('A\u0085B', 'utf8'));
  assert.equal(result.kind, 'binary');
  assert.equal(result.reason, 'control');
});

test('UTF-32 and malformed UTF-16 are unsupported', () => {
  const utf32le = analyzeBytes(Buffer.from([0xff, 0xfe, 0x00, 0x00, 0x41, 0x00, 0x00, 0x00]));
  assert.equal(utf32le.kind, 'binary');
  assert.equal(utf32le.reason, 'utf32');

  const utf32be = analyzeBytes(Buffer.from([0x00, 0x00, 0xfe, 0xff, 0x00, 0x00, 0x00, 0x41]));
  assert.equal(utf32be.kind, 'binary');
  assert.equal(utf32be.reason, 'utf32');

  const odd = analyzeBytes(Buffer.from([0xff, 0xfe, 0x41]));
  assert.equal(odd.kind, 'binary');
  assert.equal(odd.reason, 'invalid-utf16');
});

test('detectEol picks the dominant line ending, preferring CRLF on ties', () => {
  assert.equal(detectEol('one\ntwo\n'), 'lf');
  assert.equal(detectEol('one\r\ntwo\r\n'), 'crlf');
  assert.equal(detectEol('one\rtwo\r'), 'cr');
  assert.equal(detectEol('no line endings'), 'lf');
  assert.equal(detectEol('a\r\nb\nc\r\n'), 'crlf');
  assert.equal(detectEol('a\nb\nc\r\n'), 'lf');
  assert.equal(detectEol('a\r\nb\n'), 'crlf');
});

test('detectImage recognizes images by content', () => {
  const pad = Buffer.alloc(8);
  const cases = {
    PNG: Buffer.from('89504e470d0a1a0a', 'hex'),
    JPEG: Buffer.from('ffd8ffe0', 'hex'),
    GIF: Buffer.from('GIF89a'),
    WebP: Buffer.from('RIFF\0\0\0\0WEBP'),
    AVIF: Buffer.from('\0\0\0\x20ftypavif'),
    HEIC: Buffer.from('\0\0\0\x20ftypheic'),
    BMP: Buffer.from('BM'),
    ICO: Buffer.from([0, 0, 1, 0]),
  };
  for (const [label, head] of Object.entries(cases)) {
    assert.equal(detectImage(new Uint8Array(Buffer.concat([head, pad])))?.label, label);
  }
  assert.equal(detectImage(new Uint8Array(Buffer.from('PK\x03\x04'))), null);
  assert.equal(detectImage(new Uint8Array()), null);
});

test('isPdf recognizes PDF files by content', () => {
  assert.equal(isPdf(Buffer.from('%PDF-1.7\n')), true);
  assert.equal(isPdf(Buffer.from('% PDF notes\n')), false);
  assert.equal(isPdf(new Uint8Array()), false);
});

test('mixed line endings are detected', () => {
  for (const text of ['', 'none', 'a\nb\n', 'a\r\nb\r\n', 'a\rb\r']) assert.equal(hasMixedEol(text), false);
  for (const text of ['a\r\nb\n', 'a\rb\n', 'a\r\nb\r']) assert.equal(hasMixedEol(text), true);
  assert.equal(analyzeBytes(Buffer.from('a\r\nb\n')).mixedEol, true);
});

test('encodeText normalizes textarea line endings to the original style', () => {
  // Even if the editor hands us CRLF text, output uses the requested EOL.
  assert.equal(Buffer.from(encodeText('a\r\nb\r\n', { eol: 'lf' })).toString(), 'a\nb\n');
  assert.equal(Buffer.from(encodeText('a\nb\n', { eol: 'crlf' })).toString(), 'a\r\nb\r\n');
  assert.equal(Buffer.from(encodeText('a\r\nb\n', { eol: 'cr' })).toString(), 'a\rb\r');
  assert.equal(Buffer.from(encodeText('a\nb\n', { eol: 'lf' })).toString(), 'a\nb\n');
});

test('encodeText preserves UTF-8 BOM only when requested', () => {
  assert.deepEqual(
    Buffer.from(encodeText('x', { encoding: 'utf-8', bom: true, eol: 'lf' })),
    Buffer.from([0xef, 0xbb, 0xbf, 0x78]),
  );
  assert.deepEqual(Buffer.from(encodeText('x', { encoding: 'utf-8', bom: false, eol: 'lf' })), Buffer.from([0x78]));
});

test('round-trip of edited CRLF UTF-8 and UTF-16 files', () => {
  const originalCrlf = analyzeBytes(Buffer.from('one\r\ntwo\r\n'));
  assert.equal(originalCrlf.eol, 'crlf');
  assert.equal(Buffer.from(encodeText('one\ntwo\nthree\n', originalCrlf)).toString(), 'one\r\ntwo\r\nthree\r\n');

  const original16 = analyzeBytes(utf16le('one\r\ntwo\r\n'));
  const saved16 = encodeText('one\ntwo\nthree\n', original16);
  assert.deepEqual(Buffer.from(saved16), utf16le('one\r\ntwo\r\nthree\r\n'));
});

test('formatBytes output', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(1024), '1.00 KB');
  assert.equal(formatBytes(1048576), '1.00 MB');
  assert.equal(formatBytes(10 * 1024 * 1024), '10.0 MB');
  assert.equal(formatBytes(150 * 1024 * 1024), '150 MB');
  assert.equal(formatBytes(-1), 'Unknown size');
});

test('label helpers', () => {
  assert.equal(encodingLabel('utf-8', false), 'UTF-8');
  assert.equal(encodingLabel('utf-8', true), 'UTF-8 with BOM');
  assert.equal(encodingLabel('utf-16le', true), 'UTF-16 LE with BOM');
  assert.equal(encodingLabel('utf-16be', false), 'UTF-16 BE');
  assert.equal(eolLabel('lf'), 'LF');
  assert.equal(eolLabel('crlf'), 'CRLF');
  assert.equal(eolLabel('cr'), 'CR');
});
