/**
 * Text / binary detection and encoding helpers for TextEditor.
 *
 * Everything here is pure and runs both in the browser and in Node tests.
 * Only a small, predictable set of encodings is accepted so that a file is
 * never silently corrupted:
 *   - UTF-8 (with or without BOM)
 *   - UTF-16 LE / BE with BOM
 *
 * Anything else is reported as binary / unsupported instead of being shown
 * as editable text.
 */

export const SIZE_CONFIRM_THRESHOLD = 20 * 1024 * 1024; // 20 MiB

const UTF8_BOM = [0xef, 0xbb, 0xbf];
const UTF16LE_BOM = [0xff, 0xfe];
const UTF16BE_BOM = [0xfe, 0xff];
const UTF32LE_BOM = [0xff, 0xfe, 0x00, 0x00];
const UTF32BE_BOM = [0x00, 0x00, 0xfe, 0xff];

export const BINARY_REASONS = Object.freeze({
  nul: 'This file contains NUL bytes, so it looks like a binary file or text in an unsupported encoding.',
  control: "This file contains binary control characters and can't be edited as plain text.",
  'invalid-utf8':
    "This file isn't valid UTF-8 text. It may be binary or use another character encoding such as ISO-8859-1.",
  utf32: 'UTF-32 encoded files are not supported.',
  'invalid-utf16': 'This file has an invalid UTF-16 byte sequence.',
});

function startsWithBytes(data, bytes) {
  if (data.length < bytes.length) return false;
  for (let i = 0; i < bytes.length; i += 1) {
    if (data[i] !== bytes[i]) return false;
  }
  return true;
}

/**
 * Return the index of the first disallowed control character, or -1.
 * Tab, line feed, form feed and carriage return are allowed; other C0
 * controls, DEL and C1 controls are treated as binary noise.
 */
function findControlCharacter(text) {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x20) {
      if (code === 0x09 || code === 0x0a || code === 0x0c || code === 0x0d) continue;
      return i;
    }
    if (code === 0x7f || (code >= 0x80 && code <= 0x9f)) return i;
  }
  return -1;
}

function countEols(text) {
  let crlf = 0;
  let lf = 0;
  let cr = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code === 13) {
      if (text.charCodeAt(i + 1) === 10) {
        crlf += 1;
        i += 1;
      } else {
        cr += 1;
      }
    } else if (code === 10) {
      lf += 1;
    }
  }
  return { crlf, lf, cr };
}

/** Decide which line ending a text uses. Ties prefer CRLF, then LF. */
export function detectEol(text) {
  const { crlf, lf, cr } = countEols(text);
  const max = Math.max(crlf, lf, cr);
  if (max === 0) return 'lf';
  if (crlf === max) return 'crlf';
  if (lf === max) return 'lf';
  return 'cr';
}

/** True if a text uses more than one line-ending style. */
export function hasMixedEol(text) {
  return Object.values(countEols(text)).filter((count) => count > 0).length > 1;
}

function binary(reason) {
  return { kind: 'binary', reason, message: BINARY_REASONS[reason] || BINARY_REASONS.control };
}

function decodeWith(encoding, bytes) {
  const decoder = new TextDecoder(encoding, { fatal: true });
  return decoder.decode(bytes);
}

/**
 * Inspect raw bytes and either decode them as editable text or classify the
 * file as binary.
 *
 * @param {Uint8Array|ArrayBuffer} input
 * @returns {{
 *   kind: 'text',
 *   encoding: 'utf-8'|'utf-16le'|'utf-16be',
 *   bom: boolean,
 *   eol: 'lf'|'crlf'|'cr',
 *   mixedEol: boolean,
 *   text: string
 * } | {
 *   kind: 'binary',
 *   reason: string,
 *   message: string
 * }}
 */
export function analyzeBytes(input) {
  const data = input instanceof Uint8Array ? input : new Uint8Array(input);

  let encoding = 'utf-8';
  let bom = false;
  let body = data;

  if (startsWithBytes(data, UTF32LE_BOM) || startsWithBytes(data, UTF32BE_BOM)) {
    return binary('utf32');
  }

  if (startsWithBytes(data, UTF16LE_BOM)) {
    encoding = 'utf-16le';
    bom = true;
    body = data.subarray(2);
    if (body.length % 2 !== 0) return binary('invalid-utf16');
  } else if (startsWithBytes(data, UTF16BE_BOM)) {
    encoding = 'utf-16be';
    bom = true;
    body = data.subarray(2);
    if (body.length % 2 !== 0) return binary('invalid-utf16');
  } else if (startsWithBytes(data, UTF8_BOM)) {
    encoding = 'utf-8';
    bom = true;
    body = data.subarray(3);
  }

  // NUL bytes are not valid in UTF-8 text. For UTF-16 they are normal and are
  // handled by the decoder instead.
  if (encoding === 'utf-8' && data.indexOf(0) !== -1) {
    return binary('nul');
  }

  let text;
  try {
    text = decodeWith(encoding, body);
  } catch {
    return binary(encoding === 'utf-8' ? 'invalid-utf8' : 'invalid-utf16');
  }

  if (findControlCharacter(text) !== -1) {
    return binary('control');
  }

  return { kind: 'text', encoding, bom, eol: detectEol(text), mixedEol: hasMixedEol(text), text };
}

const ascii = (text) => Array.from(text, (char) => char.charCodeAt(0));

const IMAGE_SIGNATURES = [
  { type: 'image/png', label: 'PNG', at: 0, bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { type: 'image/jpeg', label: 'JPEG', at: 0, bytes: [0xff, 0xd8, 0xff] },
  { type: 'image/gif', label: 'GIF', at: 0, bytes: ascii('GIF8') },
  { type: 'image/webp', label: 'WebP', at: 8, bytes: ascii('WEBP') },
  { type: 'image/avif', label: 'AVIF', at: 4, bytes: ascii('ftypavif') },
  { type: 'image/avif', label: 'AVIF', at: 4, bytes: ascii('ftypavis') },
  { type: 'image/heic', label: 'HEIC', at: 4, bytes: ascii('ftyphei') },
  { type: 'image/heic', label: 'HEIC', at: 4, bytes: ascii('ftypmif1') },
  { type: 'image/bmp', label: 'BMP', at: 0, bytes: ascii('BM') },
  { type: 'image/x-icon', label: 'ICO', at: 0, bytes: [0x00, 0x00, 0x01, 0x00] },
];

/**
 * Recognize an image from its first bytes. Only meaningful for binary files,
 * and only a hint: whether it can be shown is up to the browser's decoder.
 * @param {Uint8Array} data
 * @returns {{type: string, label: string}|null}
 */
export function detectImage(data) {
  const match = IMAGE_SIGNATURES.find(({ at, bytes }) => startsWithBytes(data.subarray(at), bytes));
  return match ? { type: match.type, label: match.label } : null;
}

/** True if the file starts like a PDF. A PDF can be plain ASCII, so check this before text. */
export function isPdf(data) {
  return startsWithBytes(data, ascii('%PDF-'));
}

function encodeUtf16(text, littleEndian) {
  const out = new Uint8Array(text.length * 2);
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (littleEndian) {
      out[i * 2] = code & 0xff;
      out[i * 2 + 1] = (code >>> 8) & 0xff;
    } else {
      out[i * 2] = (code >>> 8) & 0xff;
      out[i * 2 + 1] = code & 0xff;
    }
  }
  return out;
}

/**
 * Encode editor text back to bytes, restoring the original line ending style
 * and BOM / UTF-16 encoding.
 *
 * @param {string} text
 * @param {{ encoding?: 'utf-8'|'utf-16le'|'utf-16be', bom?: boolean, eol?: 'lf'|'crlf'|'cr' }} [options]
 * @returns {Uint8Array}
 */
export function encodeText(text, options = {}) {
  const { encoding = 'utf-8', bom = false, eol = 'lf' } = options;
  const lf = String(text).replace(/\r\n?/g, '\n');
  let normalized = lf;
  if (eol === 'crlf') normalized = lf.replace(/\n/g, '\r\n');
  else if (eol === 'cr') normalized = lf.replace(/\n/g, '\r');

  if (encoding === 'utf-16le' || encoding === 'utf-16be') {
    const body = encodeUtf16(normalized, encoding === 'utf-16le');
    if (!bom) return body;
    const out = new Uint8Array(body.length + 2);
    if (encoding === 'utf-16le') {
      out[0] = 0xff;
      out[1] = 0xfe;
    } else {
      out[0] = 0xfe;
      out[1] = 0xff;
    }
    out.set(body, 2);
    return out;
  }

  const body = new TextEncoder().encode(normalized);
  if (!bom) return body;
  const out = new Uint8Array(body.length + 3);
  out.set(UTF8_BOM, 0);
  out.set(body, 3);
  return out;
}

/** Human-readable byte size, e.g. "1.4 MB". */
export function formatBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return 'Unknown size';
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = n / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(digits)} ${units[unit]}`;
}

/** Friendly encoding label used in the editor header. */
export function encodingLabel(encoding, bom) {
  const names = {
    'utf-8': 'UTF-8',
    'utf-16le': 'UTF-16 LE',
    'utf-16be': 'UTF-16 BE',
  };
  const name = names[encoding] || String(encoding || 'UTF-8').toUpperCase();
  return bom ? `${name} with BOM` : name;
}

/** Friendly line-ending label used in the editor header. */
export function eolLabel(eol) {
  return eol === 'crlf' ? 'CRLF' : eol === 'cr' ? 'CR' : 'LF';
}
