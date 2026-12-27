/**
 * Lightweight syntax coloring profiles for TextEditor.
 *
 * This module is deliberately dependency-free and offline-only. It turns text
 * into escaped HTML with token spans; it never executes or trusts file content.
 * Highlighting is diagnostic color only and does not change the text.
 */

/** Files larger than this are shown without token coloring to stay responsive. */
export const MAX_HIGHLIGHT_LENGTH = 300_000;

/** Selectable coloring profiles (plus the special "auto" choice in the UI). */
export const PROFILES = Object.freeze([
  { id: 'text', label: 'Plain Text' },
  { id: 'javascript', label: 'JavaScript' },
  { id: 'typescript', label: 'TypeScript' },
  { id: 'jsx', label: 'JSX' },
  { id: 'tsx', label: 'TSX' },
  { id: 'shell', label: 'Shell' },
  { id: 'markdown', label: 'Markdown' },
  { id: 'makefile', label: 'Makefile' },
]);

const PROFILE_LABELS = new Map(PROFILES.map((profile) => [profile.id, profile.label]));

export function profileLabel(id) {
  return PROFILE_LABELS.get(id) || 'Plain Text';
}

export function isProfileId(id) {
  return PROFILE_LABELS.has(id);
}

/* --------------------------------------------------------------- Detection */

const MAKE_NAMES = new Set(['makefile', 'gnumakefile', 'bsdmakefile', 'makefile.am', 'makefile.in']);
const SHELL_DOTFILES = new Set([
  '.bashrc',
  '.bash_profile',
  '.bash_login',
  '.bash_logout',
  '.profile',
  '.zshrc',
  '.zshenv',
  '.zprofile',
  '.zlogin',
  '.zlogout',
  '.kshrc',
]);

/**
 * Pick a coloring profile from a file name, with shebang sniffing for
 * extensionless executable scripts. Unknown files fall back to Plain Text.
 */
export function detectProfile(filename, text = '') {
  const rawName = String(filename ?? '');
  const base = rawName.slice(rawName.lastIndexOf('/') + 1);
  const lower = base.toLowerCase();
  if (!lower) return 'text';

  if (
    MAKE_NAMES.has(lower) ||
    lower.startsWith('makefile.') ||
    /\.(mk|mak|make)$/.test(lower)
  ) {
    return 'makefile';
  }
  if (/\.jsx$/.test(lower)) return 'jsx';
  if (/\.tsx$/.test(lower)) return 'tsx';
  if (/\.(ts|mts|cts)$/.test(lower)) return 'typescript';
  if (/\.(js|mjs|cjs)$/.test(lower)) return 'javascript';
  const isEnvFile = lower.endsWith('.env') || lower.startsWith('.env.');
  if (
    /\.(sh|bash|zsh|ksh|ash|dash|fish)$/.test(lower) ||
    SHELL_DOTFILES.has(lower) ||
    isEnvFile
  ) {
    return 'shell';
  }
  if (/\.(md|markdown|mdown|mkd|mkdn|mdwn|mdtxt|mdtext|mdx)$/.test(lower)) {
    return 'markdown';
  }

  // A named extension that isn't one of the profiles above (for example
  // .txt or .json) deliberately stays Plain Text rather than guessing.
  if (lower.lastIndexOf('.') > 0 || base.startsWith('.')) return 'text';

  const firstLine = String(text ?? '').slice(0, 300).split(/\r?\n/, 1)[0];
  if (!firstLine.startsWith('#!')) return 'text';
  const shebang = firstLine.slice(2);
  const hasCommand = (names) => {
    const escaped = names.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
    return new RegExp(`(?:^|[\\s/])(?:${escaped})(?=$|\\s)`).test(shebang);
  };
  if (hasCommand(['sh', 'bash', 'zsh', 'dash', 'ksh', 'ash', 'fish'])) return 'shell';
  if (hasCommand(['ts-node', 'tsx'])) return 'typescript';
  if (hasCommand(['node', 'nodejs', 'deno', 'bun'])) return 'javascript';
  return 'text';
}

/* ---------------------------------------------------------------- Encoding */

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };

export function escapeHtml(value) {
  return String(value).replace(/[&<>]/g, (char) => HTML_ESCAPES[char]);
}

function pushToken(tokens, type, value) {
  if (!value) return;
  if (!type) {
    const last = tokens[tokens.length - 1];
    if (last && !last.type) {
      last.value += value;
      return;
    }
    tokens.push({ type: null, value });
    return;
  }
  tokens.push({ type, value });
}

function appendTokens(target, source) {
  for (const token of source) pushToken(target, token.type, token.value);
}

function renderTokens(tokens) {
  let html = '';
  for (const token of tokens) {
    if (token.type) {
      html += `<span class="tok-${token.type}">${escapeHtml(token.value)}</span>`;
    } else {
      html += escapeHtml(token.value);
    }
  }
  return html;
}

/** Return escaped HTML with token spans for the requested profile. */
export function highlight(text, profile = 'text') {
  const source = String(text ?? '');
  if (!source) return '';
  switch (profile) {
    case 'javascript':
      return renderTokens(tokenizeJavaScript(source, { typescript: false, jsx: false }));
    case 'typescript':
      return renderTokens(tokenizeJavaScript(source, { typescript: true, jsx: false }));
    case 'jsx':
      return renderTokens(tokenizeJavaScript(source, { typescript: false, jsx: true }));
    case 'tsx':
      return renderTokens(tokenizeJavaScript(source, { typescript: true, jsx: true }));
    case 'shell':
      return renderTokens(tokenizeShell(source));
    case 'markdown':
      return renderTokens(tokenizeMarkdown(source));
    case 'makefile':
      return renderTokens(tokenizeMakefile(source));
    default:
      return escapeHtml(source);
  }
}

/* ------------------------------------------------------------- Shared bits */

function isWhitespace(ch) {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '\v';
}

function isInlineWhitespace(ch) {
  return ch === ' ' || ch === '\t';
}

function isDigit(ch) {
  return ch >= '0' && ch <= '9';
}

function isIdentStart(ch) {
  return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_' || ch === '$';
}

function isIdentPart(ch) {
  return isIdentStart(ch) || isDigit(ch);
}

function consumeLineComment(text, start) {
  const end = text.indexOf('\n', start);
  return end === -1 ? text.length : end;
}

function consumeBlockComment(text, start) {
  const end = text.indexOf('*/', start + 2);
  return end === -1 ? text.length : end + 2;
}

function consumeQuoted(text, start, quote, { escapes = true, allowNewline = false } = {}) {
  let i = start + 1;
  while (i < text.length) {
    const ch = text[i];
    if (escapes && ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === quote) return i + 1;
    if (!allowNewline && (ch === '\n' || ch === '\r')) return i;
    i += 1;
  }
  return text.length;
}

function nextNonWsChar(text, start) {
  let i = start;
  while (i < text.length && isWhitespace(text[i])) i += 1;
  return i < text.length ? text[i] : '';
}

/* ---------------------------------------------------------------- JS / TS */

const JS_KEYWORDS = new Set([
  'as', 'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger',
  'default', 'delete', 'do', 'else', 'export', 'extends', 'finally', 'for', 'from', 'function',
  'get', 'if', 'import', 'in', 'instanceof', 'let', 'new', 'of', 'return', 'set', 'static',
  'super', 'switch', 'this', 'throw', 'try', 'typeof', 'var', 'while', 'with', 'yield',
]);

const TS_KEYWORDS = new Set([
  'abstract', 'accessor', 'asserts', 'declare', 'enum', 'implements', 'infer', 'interface', 'is',
  'keyof', 'module', 'namespace', 'override', 'private', 'protected', 'public', 'readonly',
  'require', 'satisfies', 'type',
]);

const TS_TYPE_WORDS = new Set([
  'any', 'bigint', 'boolean', 'never', 'number', 'object', 'string', 'symbol', 'unknown',
]);

const JS_CONSTANTS = new Set(['true', 'false', 'null', 'undefined', 'NaN', 'Infinity']);

const JS_BUILTINS = new Set([
  'Array', 'BigInt', 'Boolean', 'Buffer', 'Date', 'Error', 'EvalError', 'Function', 'Intl',
  'JSON', 'Map', 'Math', 'Number', 'Object', 'Promise', 'Proxy', 'RangeError', 'Reflect',
  'ReferenceError', 'RegExp', 'Set', 'String', 'Symbol', 'SyntaxError', 'TypeError', 'URIError',
  'URL', 'URLSearchParams', 'WeakMap', 'WeakSet', '__dirname', '__filename', 'clearInterval',
  'clearTimeout', 'console', 'decodeURI', 'decodeURIComponent', 'document', 'encodeURI',
  'encodeURIComponent', 'exports', 'fetch', 'globalThis', 'isFinite', 'isNaN', 'module',
  'parseFloat', 'parseInt', 'process', 'queueMicrotask', 'require', 'setInterval', 'setTimeout',
  'structuredClone', 'window',
]);

const JS_MULTI_OPERATORS = [
  '>>>=', '===', '!==', '>>>', '**=', '&&=', '||=', '??=', '<<=', '>>=', '...', '=>', '==', '!=',
  '<=', '>=', '&&', '||', '??', '?.', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=',
  '**', '<<', '>>',
];

const JS_PUNCTUATION = new Set(['{', '}', '(', ')', '[', ']', ',', ';', '.', ':']);
const JS_REGEX_PREFIX_WORDS = new Set([
  'return', 'case', 'throw', 'else', 'do', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete',
  'void', 'yield', 'await',
]);
const JS_REGEX_PREFIX_CHARS = '([{,;:=!?&|+-*%^~<>';
const JSX_START_WORDS = new Set([
  'return', 'case', 'yield', 'await', 'default', 'else', 'do', 'throw',
]);
const JSX_START_CHARS = '([{,;:=!?&|>';

function canStartRegex(prevKey) {
  return prevKey === '' || JS_REGEX_PREFIX_WORDS.has(prevKey) || JS_REGEX_PREFIX_CHARS.includes(prevKey);
}

function canStartJsx(prevKey) {
  return prevKey === '' || JSX_START_WORDS.has(prevKey) || JSX_START_CHARS.includes(prevKey);
}

function isJsxNameStart(ch) {
  return (
    (ch >= 'a' && ch <= 'z') ||
    (ch >= 'A' && ch <= 'Z') ||
    ch === '_' ||
    ch === '$'
  );
}

function consumeRegexLiteral(text, start) {
  let i = start + 1;
  let inClass = false;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '\n' || ch === '\r') return 0;
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '[') inClass = true;
    else if (ch === ']') inClass = false;
    else if (ch === '/' && !inClass) {
      i += 1;
      while (i < text.length && /[a-z]/i.test(text[i])) i += 1;
      return i;
    }
    i += 1;
  }
  return 0;
}

const JS_NUMBER_RE =
  /(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:\d[\d_]*(?:\.\d[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?\d[\d_]*)?)n?/y;
const JS_IDENT_RE = /[A-Za-z_$][A-Za-z0-9_$]*/y;
const JSX_TAG_RE = /[A-Za-z_$][A-Za-z0-9_$.:-]*/y;
const JSX_ATTR_RE = /[A-Za-z_$][A-Za-z0-9_$:-]*/y;

function tokenizeJavaScript(text, { typescript, jsx }) {
  const tokens = [];
  const n = text.length;
  let i = 0;

  // Lexer contexts. "js" covers ordinary code; "jsxTag" handles an opening
  // or closing tag; "jsxChildren" treats text literally until a tag or {expr}.
  const stack = [{ mode: 'js', returnOnBrace: false, braceDepth: 0, prevKey: '' }];

  while (i < n) {
    const ctx = stack[stack.length - 1];
    const ch = text[i];

    if (ctx.mode === 'jsxChildren') {
      let j = i;
      while (j < n && text[j] !== '<' && text[j] !== '{') j += 1;
      if (j > i) {
        pushToken(tokens, null, text.slice(i, j));
        i = j;
        continue;
      }
      if (ch === '{') {
        pushToken(tokens, 'punctuation', '{');
        i += 1;
        stack.push({ mode: 'js', returnOnBrace: true, braceDepth: 0, prevKey: '{' });
        continue;
      }
      const next = text[i + 1];
      if (next === '/' && (text[i + 2] === '>' || isJsxNameStart(text[i + 2]))) {
        pushToken(tokens, 'punctuation', '</');
        i += 2;
        stack.push({
          mode: 'jsxTag',
          closing: true,
          nameDone: text[i] === '>',
          lastNonWs: '/',
        });
        continue;
      }
      if (next === '>' || isJsxNameStart(next)) {
        pushToken(tokens, 'punctuation', '<');
        i += 1;
        stack.push({
          mode: 'jsxTag',
          closing: false,
          nameDone: next === '>',
          lastNonWs: '<',
        });
        continue;
      }
      pushToken(tokens, null, '<');
      i += 1;
      continue;
    }

    if (ctx.mode === 'jsxTag') {
      if (isWhitespace(ch)) {
        let j = i + 1;
        while (j < n && isWhitespace(text[j])) j += 1;
        pushToken(tokens, null, text.slice(i, j));
        i = j;
        continue;
      }
      if (ch === '>') {
        pushToken(tokens, 'punctuation', '>');
        i += 1;
        const selfClosing = ctx.lastNonWs === '/';
        const closing = ctx.closing;
        stack.pop();
        if (closing) {
          if (stack.length && stack[stack.length - 1].mode === 'jsxChildren') stack.pop();
          const parent = stack[stack.length - 1];
          if (parent && parent.mode === 'js') parent.prevKey = 'value';
        } else if (selfClosing) {
          const parent = stack[stack.length - 1];
          if (parent && parent.mode === 'js') parent.prevKey = 'value';
        } else {
          stack.push({ mode: 'jsxChildren' });
        }
        continue;
      }
      if (ch === '{') {
        pushToken(tokens, 'punctuation', '{');
        i += 1;
        stack.push({ mode: 'js', returnOnBrace: true, braceDepth: 0, prevKey: '{' });
        continue;
      }
      if (ch === '"' || ch === "'") {
        const end = consumeQuoted(text, i, ch, { escapes: true, allowNewline: true });
        pushToken(tokens, 'string', text.slice(i, end));
        i = end;
        ctx.lastNonWs = ch;
        continue;
      }
      if (!ctx.nameDone) {
        JSX_TAG_RE.lastIndex = i;
        const match = JSX_TAG_RE.exec(text);
        if (match && match.index === i) {
          pushToken(tokens, 'tag', match[0]);
          i += match[0].length;
          ctx.nameDone = true;
          ctx.lastNonWs = text[i - 1];
          continue;
        }
        ctx.nameDone = true;
      }
      if (ch === '/') {
        pushToken(tokens, 'punctuation', '/');
        i += 1;
        ctx.lastNonWs = '/';
        continue;
      }
      if (ch === '=') {
        pushToken(tokens, 'operator', '=');
        i += 1;
        ctx.lastNonWs = '=';
        continue;
      }
      if (isJsxNameStart(ch)) {
        JSX_ATTR_RE.lastIndex = i;
        const match = JSX_ATTR_RE.exec(text);
        pushToken(tokens, 'attr', match[0]);
        i += match[0].length;
        ctx.lastNonWs = match[0][match[0].length - 1];
        continue;
      }
      if (isDigit(ch) || (ch === '.' && isDigit(text[i + 1]))) {
        JS_NUMBER_RE.lastIndex = i;
        const match = JS_NUMBER_RE.exec(text);
        if (match && match.index === i) {
          pushToken(tokens, 'number', match[0]);
          i += match[0].length;
          ctx.lastNonWs = text[i - 1];
          continue;
        }
      }
      if ('()[],;.:'.includes(ch)) {
        pushToken(tokens, 'punctuation', ch);
      } else if ('+-*%<>!&|^~?'.includes(ch)) {
        pushToken(tokens, 'operator', ch);
      } else {
        pushToken(tokens, null, ch);
      }
      ctx.lastNonWs = ch;
      i += 1;
      continue;
    }

    // Ordinary JavaScript / TypeScript / expression context.
    if (isWhitespace(ch)) {
      let j = i + 1;
      while (j < n && isWhitespace(text[j])) j += 1;
      pushToken(tokens, null, text.slice(i, j));
      i = j;
      continue;
    }
    if (ch === '/' && text[i + 1] === '/') {
      const end = consumeLineComment(text, i + 2);
      pushToken(tokens, 'comment', text.slice(i, end));
      i = end;
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      const end = consumeBlockComment(text, i);
      pushToken(tokens, 'comment', text.slice(i, end));
      i = end;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const end = consumeQuoted(text, i, ch, { escapes: true, allowNewline: false });
      pushToken(tokens, 'string', text.slice(i, end));
      i = end;
      ctx.prevKey = 'value';
      continue;
    }
    if (ch === '`') {
      const end = consumeQuoted(text, i, '`', { escapes: true, allowNewline: true });
      pushToken(tokens, 'string', text.slice(i, end));
      i = end;
      ctx.prevKey = 'value';
      continue;
    }
    if (jsx && ch === '<' && canStartJsx(ctx.prevKey)) {
      const next = text[i + 1];
      if (next === '>' || isJsxNameStart(next)) {
        pushToken(tokens, 'punctuation', '<');
        i += 1;
        stack.push({
          mode: 'jsxTag',
          closing: false,
          nameDone: next === '>',
          lastNonWs: '<',
        });
        continue;
      }
    }
    if (ch === '}' && ctx.returnOnBrace && ctx.braceDepth === 0) {
      pushToken(tokens, 'punctuation', '}');
      i += 1;
      stack.pop();
      const parent = stack[stack.length - 1];
      if (parent && parent.mode === 'jsxTag') parent.lastNonWs = '}';
      continue;
    }
    if (isDigit(ch) || (ch === '.' && isDigit(text[i + 1]))) {
      JS_NUMBER_RE.lastIndex = i;
      const match = JS_NUMBER_RE.exec(text);
      if (match && match.index === i) {
        pushToken(tokens, 'number', match[0]);
        i += match[0].length;
        ctx.prevKey = 'value';
        continue;
      }
    }
    if (isIdentStart(ch) && ch !== '$') {
      JS_IDENT_RE.lastIndex = i;
      const match = JS_IDENT_RE.exec(text);
      if (match && match.index === i) {
        const word = match[0];
        let type = null;
        if (typescript && TS_TYPE_WORDS.has(word)) {
          type = 'type';
        } else if (JS_CONSTANTS.has(word)) {
          type = 'constant';
        } else if (JS_KEYWORDS.has(word) || (typescript && TS_KEYWORDS.has(word))) {
          type = 'keyword';
        } else if (ctx.prevKey === '.') {
          type = nextNonWsChar(text, i + word.length) === '(' ? 'function' : 'property';
        } else if (JS_BUILTINS.has(word)) {
          type = 'builtin';
        } else if (nextNonWsChar(text, i + word.length) === '(') {
          type = 'function';
        }
        pushToken(tokens, type, word);
        i += word.length;
        ctx.prevKey = type === 'keyword' ? word : 'id';
        continue;
      }
    }
    if (ch === '/' && canStartRegex(ctx.prevKey)) {
      const end = consumeRegexLiteral(text, i);
      if (end) {
        pushToken(tokens, 'regexp', text.slice(i, end));
        i = end;
        ctx.prevKey = 'value';
        continue;
      }
    }
    if (ch === '{') {
      pushToken(tokens, 'punctuation', '{');
      i += 1;
      if (ctx.returnOnBrace) ctx.braceDepth += 1;
      ctx.prevKey = '{';
      continue;
    }
    if (ch === '}') {
      pushToken(tokens, 'punctuation', '}');
      i += 1;
      if (ctx.returnOnBrace && ctx.braceDepth > 0) ctx.braceDepth -= 1;
      ctx.prevKey = '}';
      continue;
    }

    let operator = null;
    for (const candidate of JS_MULTI_OPERATORS) {
      if (text.startsWith(candidate, i)) {
        operator = candidate;
        break;
      }
    }
    if (operator) {
      const type = operator === '...' ? 'punctuation' : 'operator';
      pushToken(tokens, type, operator);
      i += operator.length;
      ctx.prevKey = operator === '...' ? '...' : operator[operator.length - 1];
      continue;
    }
    if (JS_PUNCTUATION.has(ch)) {
      pushToken(tokens, 'punctuation', ch);
      ctx.prevKey = ch;
      i += 1;
      continue;
    }
    if ('+-*/%=<>!&|^~?'.includes(ch)) {
      pushToken(tokens, 'operator', ch);
      ctx.prevKey = ch;
      i += 1;
      continue;
    }
    pushToken(tokens, null, ch);
    i += 1;
  }

  return tokens;
}

/* ------------------------------------------------------------------ Shell */

const SHELL_KEYWORDS = new Set([
  'if', 'then', 'else', 'elif', 'fi', 'for', 'select', 'while', 'until', 'do', 'done', 'case',
  'esac', 'in', 'function', 'time', 'coproc',
]);

const SHELL_BUILTINS = new Set([
  '.', ':', '[', '[[', ']]', 'alias', 'bg', 'bind', 'break', 'builtin', 'caller', 'cd', 'command',
  'compgen', 'complete', 'continue', 'declare', 'dirs', 'disown', 'echo', 'enable', 'eval', 'exec',
  'exit', 'export', 'false', 'fc', 'fg', 'getopts', 'hash', 'help', 'history', 'jobs', 'kill',
  'let', 'local', 'logout', 'mapfile', 'popd', 'printf', 'pushd', 'pwd', 'read', 'readarray',
  'readonly', 'return', 'set', 'shift', 'shopt', 'source', 'suspend', 'test', 'times', 'trap',
  'true', 'type', 'typeset', 'ulimit', 'umask', 'unalias', 'unset', 'wait',
]);

const SHELL_COMMAND_STARTERS = new Set([
  'if', 'then', 'else', 'elif', 'while', 'until', 'do', 'time', 'coproc', '!',
]);

const SHELL_COMMAND_PREFIXES = new Set([
  'builtin', 'command', 'env', 'exec', 'nohup', 'nice', 'ionice', 'stdbuf', 'sudo', 'time',
]);

const SHELL_WORD_BREAK = new Set([
  ' ', '\t', '\n', '\r', '\f', '\v', ';', '|', '&', '(', ')', '<', '>', "'", '"', '\\', '$', '`',
]);

const SHELL_MULTI_OPERATORS = [
  '&>>', '<<<', '<<-', '&&', '||', ';;', ';&', ';;&', '>>', '<<', '<>', '>|', '&>', '|&',
];
const SHELL_COMMAND_SEPARATORS = new Set(['|', '|&', '&', ';', '&&', '||', ';;', ';&', ';;&']);

const SHELL_ASSIGN_RE = /[A-Za-z_][A-Za-z0-9_]*\+?=/y;
const SHELL_VAR_NAME_RE = /[A-Za-z_][A-Za-z0-9_]*/y;

function consumeBalanced(text, openIndex, openChar, closeChar) {
  let depth = 0;
  let i = openIndex;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === openChar) depth += 1;
    else if (ch === closeChar) {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
    i += 1;
  }
  return text.length;
}

function classifyShellWord(word, expectCommand, tokens) {
  if (SHELL_KEYWORDS.has(word)) {
    pushToken(tokens, 'keyword', word);
    return SHELL_COMMAND_STARTERS.has(word);
  }
  if (SHELL_BUILTINS.has(word)) {
    pushToken(tokens, 'builtin', word);
    return SHELL_COMMAND_PREFIXES.has(word) ? expectCommand : false;
  }
  if (word.startsWith('-')) {
    pushToken(tokens, 'attr', word);
    return false;
  }
  if (/^\d+$/.test(word)) {
    pushToken(tokens, 'number', word);
    return false;
  }
  if (expectCommand) {
    pushToken(tokens, 'function', word);
    return false;
  }
  pushToken(tokens, null, word);
  return false;
}

function tokenizeShell(text, { makeVars = false } = {}) {
  const tokens = [];
  const n = text.length;
  let i = 0;
  let expectCommand = true;

  while (i < n) {
    const ch = text[i];

    if (ch === '\n') {
      pushToken(tokens, null, '\n');
      i += 1;
      expectCommand = true;
      continue;
    }
    if (isInlineWhitespace(ch)) {
      let j = i + 1;
      while (j < n && isInlineWhitespace(text[j])) j += 1;
      pushToken(tokens, null, text.slice(i, j));
      i = j;
      continue;
    }
    if (ch === '\\' && text[i + 1] === '\n') {
      pushToken(tokens, null, '\\\n');
      i += 2;
      continue;
    }
    if (ch === '#' && (i === 0 || /[\s;|&()<>]/.test(text[i - 1]))) {
      const end = consumeLineComment(text, i + 1);
      pushToken(tokens, 'comment', text.slice(i, end));
      i = end;
      continue;
    }
    if (ch === "'") {
      let end = i + 1;
      while (end < n && text[end] !== "'") end += 1;
      if (end < n) end += 1;
      pushToken(tokens, 'string', text.slice(i, end));
      i = end;
      expectCommand = false;
      continue;
    }
    if (ch === '"') {
      const end = consumeQuoted(text, i, '"', { escapes: true, allowNewline: true });
      pushToken(tokens, 'string', text.slice(i, end));
      i = end;
      expectCommand = false;
      continue;
    }
    if (ch === '\\') {
      const end = Math.min(i + 2, n);
      pushToken(tokens, 'string', text.slice(i, end));
      i = end;
      expectCommand = false;
      continue;
    }
    if (ch === '$' && makeVars && (text[i + 1] === '(' || text[i + 1] === '{')) {
      const open = text[i + 1];
      const end = consumeBalanced(text, i + 1, open, open === '(' ? ')' : '}');
      pushToken(tokens, 'variable', text.slice(i, end));
      i = end;
      continue;
    }
    if (ch === '$') {
      const next = text[i + 1];
      if (next === "'") {
        let end = i + 2;
        while (end < n) {
          if (text[end] === '\\') {
            end += 2;
            continue;
          }
          if (text[end] === "'") {
            end += 1;
            break;
          }
          end += 1;
        }
        end = Math.min(end, n);
        pushToken(tokens, 'string', text.slice(i, end));
        i = end;
        expectCommand = false;
        continue;
      }
      if (next === '(') {
        pushToken(tokens, 'punctuation', '$(');
        i += 2;
        expectCommand = true;
        continue;
      }
      if (next === '{') {
        const end = consumeBalanced(text, i + 1, '{', '}');
        pushToken(tokens, 'variable', text.slice(i, end));
        i = end;
        expectCommand = false;
        continue;
      }
      if (next && /[A-Za-z_]/.test(next)) {
        SHELL_VAR_NAME_RE.lastIndex = i + 1;
        const match = SHELL_VAR_NAME_RE.exec(text);
        pushToken(tokens, 'variable', `$${match[0]}`);
        i += 1 + match[0].length;
        expectCommand = false;
        continue;
      }
      if (next && /[0-9@#?*!$_-]/.test(next)) {
        pushToken(tokens, 'variable', text.slice(i, i + 2));
        i += 2;
        expectCommand = false;
        continue;
      }
      pushToken(tokens, 'operator', '$');
      i += 1;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      SHELL_ASSIGN_RE.lastIndex = i;
      const assign = SHELL_ASSIGN_RE.exec(text);
      if (assign && assign.index === i) {
        const op = assign[0].endsWith('+=') ? '+=' : '=';
        const name = assign[0].slice(0, -op.length);
        pushToken(tokens, 'variable', name);
        pushToken(tokens, 'operator', op);
        i += assign[0].length;
        let j = i;
        while (
          j < n &&
          !isWhitespace(text[j]) &&
          !';|&()<>'.includes(text[j]) &&
          !"'\"$\\`".includes(text[j])
        ) {
          j += 1;
        }
        if (j > i) {
          pushToken(tokens, 'string', text.slice(i, j));
          i = j;
        }
        continue;
      }
    }
    if (!SHELL_WORD_BREAK.has(ch)) {
      let j = i + 1;
      while (j < n && !SHELL_WORD_BREAK.has(text[j])) j += 1;
      const word = text.slice(i, j);
      expectCommand = classifyShellWord(word, expectCommand, tokens);
      i = j;
      continue;
    }

    const punctuator = '(){}';
    if (punctuator.includes(ch)) {
      pushToken(tokens, 'punctuation', ch);
      i += 1;
      if (ch === '(' || ch === '{') expectCommand = true;
      else expectCommand = false;
      continue;
    }
    if (ch === '`') {
      pushToken(tokens, 'punctuation', '`');
      i += 1;
      continue;
    }

    let operator = null;
    for (const candidate of SHELL_MULTI_OPERATORS) {
      if (text.startsWith(candidate, i)) {
        operator = candidate;
        break;
      }
    }
    if (!operator && '=<>|&;'.includes(ch)) operator = ch;
    if (operator) {
      pushToken(tokens, 'operator', operator);
      i += operator.length;
      if (SHELL_COMMAND_SEPARATORS.has(operator)) expectCommand = true;
      continue;
    }
    pushToken(tokens, null, ch);
    i += 1;
  }

  return tokens;
}

/* --------------------------------------------------------------- Markdown */

const MARKDOWN_INLINE_SPECIAL = new Set(['\\', '`', '!', '[', '<', '*', '_', '~']);

function tokenizeMarkdownLink(text, start, tokens) {
  let i = start;
  const image = text[i] === '!';
  if (image) {
    if (text[i + 1] !== '[') return false;
    i += 1;
  }
  if (text[i] !== '[') return false;
  const closeBracket = text.indexOf(']', i + 1);
  if (closeBracket === -1 || text[closeBracket + 1] !== '(') return false;
  const closeParen = text.indexOf(')', closeBracket + 2);
  if (closeParen === -1) return false;
  if (image) pushToken(tokens, 'punctuation', '!');
  pushToken(tokens, 'punctuation', '[');
  pushToken(tokens, 'link', text.slice(i + 1, closeBracket));
  pushToken(tokens, 'punctuation', '](');
  pushToken(tokens, 'string', text.slice(closeBracket + 2, closeParen));
  pushToken(tokens, 'punctuation', ')');
  return closeParen + 1;
}

function tokenizeMarkdownInline(text, tokens) {
  const n = text.length;
  let i = 0;
  while (i < n) {
    const ch = text[i];

    if (ch === '\\' && i + 1 < n) {
      pushToken(tokens, null, text.slice(i, i + 2));
      i += 2;
      continue;
    }
    if (ch === '`') {
      let run = 1;
      while (text[i + run] === '`') run += 1;
      const marker = '`'.repeat(run);
      const end = text.indexOf(marker, i + run);
      if (end !== -1) {
        pushToken(tokens, 'code', text.slice(i, end + run));
        i = end + run;
      } else {
        pushToken(tokens, null, marker);
        i += run;
      }
      continue;
    }
    if ((ch === '!' && text[i + 1] === '[') || ch === '[') {
      const next = tokenizeMarkdownLink(text, i, tokens);
      if (next !== false) {
        i = next;
        continue;
      }
    }
    if (ch === '<') {
      const rest = text.slice(i);
      const auto = /^<(?:[A-Za-z][A-Za-z0-9+.-]*:[^\s<>]+|[^\s<>@]+@[^\s<>@]+)>/.exec(rest);
      if (auto) {
        pushToken(tokens, 'link', auto[0]);
        i += auto[0].length;
        continue;
      }
      const html = /^<\/?[A-Za-z][^>\n]*>/.exec(rest);
      if (html) {
        pushToken(tokens, 'tag', html[0]);
        i += html[0].length;
        continue;
      }
    }
    if (text.startsWith('**', i) || text.startsWith('__', i)) {
      const marker = text.slice(i, i + 2);
      const end = text.indexOf(marker, i + 2);
      if (end > i + 2) {
        pushToken(tokens, 'strong', text.slice(i, end + 2));
        i = end + 2;
        continue;
      }
    }
    if (text.startsWith('~~', i)) {
      const end = text.indexOf('~~', i + 2);
      if (end > i + 2) {
        pushToken(tokens, 'strike', text.slice(i, end + 2));
        i = end + 2;
        continue;
      }
    }
    if (ch === '*' || ch === '_') {
      const prev = i > 0 ? text[i - 1] : '';
      if (ch === '_' && /[A-Za-z0-9]/.test(prev)) {
        pushToken(tokens, null, ch);
        i += 1;
        continue;
      }
      if (text[i + 1] !== ch) {
        let end = text.indexOf(ch, i + 1);
        if (end === i + 1) end = -1;
        if (end > i + 1) {
          pushToken(tokens, 'emphasis', text.slice(i, end + 1));
          i = end + 1;
          continue;
        }
      }
    }
    if (
      (ch === 'h' && /^https?:\/\//.test(text.slice(i))) ||
      (ch === 'w' && text.startsWith('www.', i))
    ) {
      const match = /^(?:https?:\/\/|www\.)[^\s<>()]+/.exec(text.slice(i));
      if (match) {
        let value = match[0];
        while (/[.,;:!?]$/.test(value)) value = value.slice(0, -1);
        pushToken(tokens, 'link', value);
        i += value.length;
        continue;
      }
    }
    let j = i + 1;
    while (j < n) {
      const c = text[j];
      if (MARKDOWN_INLINE_SPECIAL.has(c)) break;
      if (c === 'h' && /^https?:\/\//.test(text.slice(j))) break;
      if (c === 'w' && text.startsWith('www.', j)) break;
      j += 1;
    }
    pushToken(tokens, null, text.slice(i, j));
    i = j;
  }
}

function markdownTaskLine(rest, tokens) {
  const match = /^(\[[ xX]\])([ \t]+)(.*)$/.exec(rest);
  if (!match) {
    tokenizeMarkdownInline(rest, tokens);
    return;
  }
  pushToken(tokens, 'keyword', match[1]);
  pushToken(tokens, null, match[2]);
  tokenizeMarkdownInline(match[3], tokens);
}

function tokenizeMarkdown(text) {
  const tokens = [];
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) || [];
  let fence = null;

  for (const rawLine of lines) {
    const hasNewline = rawLine.endsWith('\n');
    const line = hasNewline ? rawLine.slice(0, -1) : rawLine;

    if (fence) {
      const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
      if (close && close[1][0] === fence.char && close[1].length >= fence.length) {
        pushToken(tokens, 'meta', line);
        fence = null;
      } else {
        pushToken(tokens, 'code', line);
      }
      if (hasNewline) pushToken(tokens, null, '\n');
      continue;
    }

    const open = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (open) {
      pushToken(tokens, 'meta', line);
      fence = { char: open[1][0], length: open[1].length };
      if (hasNewline) pushToken(tokens, null, '\n');
      continue;
    }

    if (/^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(line)) {
      pushToken(tokens, 'hr', line);
    } else if (/^ {0,3}#{1,6}(?:[ \t].*|[ \t]*)$/.test(line)) {
      pushToken(tokens, 'heading', line);
    } else {
      const quote = /^( {0,3}(?:>[ \t]?)+)(.*)$/.exec(line);
      if (quote) {
        pushToken(tokens, 'quote', quote[1]);
        tokenizeMarkdownInline(quote[2], tokens);
      } else {
        const list = /^( {0,3})([-+*]|\d{1,9}[.)])([ \t]+)(.*)$/.exec(line);
        if (list) {
          pushToken(tokens, null, list[1]);
          pushToken(tokens, 'list', list[2]);
          pushToken(tokens, null, list[3]);
          markdownTaskLine(list[4], tokens);
        } else {
          tokenizeMarkdownInline(line, tokens);
        }
      }
    }
    if (hasNewline) pushToken(tokens, null, '\n');
  }
  return tokens;
}

/* ---------------------------------------------------------------- Makefile */

const MAKE_DIRECTIVES = new Set([
  'include', '-include', 'sinclude', 'define', 'endef', 'ifdef', 'ifndef', 'ifeq', 'ifneq',
  'else', 'endif', 'export', 'unexport', 'override', 'undefine', 'vpath', 'private',
]);

function findMakeComment(line) {
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === '\\') {
      i += 1;
      continue;
    }
    if (line[i] === '#') return i;
  }
  return -1;
}

function findRuleColon(text) {
  let depth = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '\\') {
      i += 1;
      continue;
    }
    if ((ch === '$' && text[i + 1] === '(') || (ch === '$' && text[i + 1] === '{')) {
      depth += 1;
      i += 1;
      continue;
    }
    if (depth > 0) {
      if (ch === '(' || ch === '{') depth += 1;
      else if (ch === ')' || ch === '}') depth -= 1;
      continue;
    }
    if (ch === ':') return i;
  }
  return -1;
}

function pushMakeValue(text, tokens) {
  let i = 0;
  const n = text.length;
  while (i < n) {
    const ch = text[i];
    if (ch === '$') {
      const next = text[i + 1];
      if (next === '(' || next === '{') {
        const end = consumeBalanced(text, i + 1, next, next === '(' ? ')' : '}');
        pushToken(tokens, 'variable', text.slice(i, end));
        i = end;
        continue;
      }
      if (next && /[A-Za-z0-9_@<^?*+%|$-]/.test(next)) {
        pushToken(tokens, 'variable', text.slice(i, i + 2));
        i += 2;
        continue;
      }
      pushToken(tokens, null, ch);
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const end = consumeQuoted(text, i, ch, { escapes: true, allowNewline: true });
      pushToken(tokens, 'string', text.slice(i, end));
      i = end;
      continue;
    }
    let j = i + 1;
    while (j < n && text[j] !== '$' && text[j] !== '"' && text[j] !== "'") j += 1;
    pushToken(tokens, null, text.slice(i, j));
    i = j;
  }
}

function tokenizeMakeTargets(text, tokens) {
  const re = /[ \t]+|[^ \t]+/g;
  let match;
  while ((match = re.exec(text)) !== null) {
    const piece = match[0];
    if (/^[ \t]+$/.test(piece)) {
      pushToken(tokens, null, piece);
    } else if (piece.startsWith('$')) {
      pushMakeValue(piece, tokens);
    } else if (/^\.[A-Z0-9_]+$/.test(piece)) {
      pushToken(tokens, 'keyword', piece);
    } else {
      pushToken(tokens, 'function', piece);
    }
  }
}

function findTopLevelSemicolon(text) {
  let depth = 0;
  let quote = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '\\') {
      i += 1;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if ((ch === '$' && text[i + 1] === '(') || (ch === '$' && text[i + 1] === '{')) {
      depth += 1;
      i += 1;
      continue;
    }
    if (depth > 0) {
      if (ch === '(' || ch === '{') depth += 1;
      else if (ch === ')' || ch === '}') depth -= 1;
      continue;
    }
    if (ch === ';') return i;
  }
  return -1;
}

function tokenizeMakeCode(text, tokens) {
  const indent = /^[ \t]*/.exec(text)[0];
  if (indent) {
    pushToken(tokens, null, indent);
    text = text.slice(indent.length);
  }
  if (!text) return;

  const directive = /^([A-Za-z][A-Za-z-]*)(?=\s|$)/.exec(text);
  if (directive && MAKE_DIRECTIVES.has(directive[1])) {
    pushToken(tokens, 'keyword', directive[1]);
    tokenizeMakeCode(text.slice(directive[1].length), tokens);
    return;
  }

  const assignment = /^([^\s:=+?!][^:=]*?)([ \t]*)(:::=|::=|:=|\?=|\+=|!=|=)([ \t]*)(.*)$/.exec(text);
  if (assignment) {
    pushToken(tokens, 'variable', assignment[1]);
    if (assignment[2]) pushToken(tokens, null, assignment[2]);
    pushToken(tokens, 'operator', assignment[3]);
    pushToken(tokens, null, assignment[4]);
    pushMakeValue(assignment[5], tokens);
    return;
  }

  const colon = findRuleColon(text);
  if (colon !== -1) {
    tokenizeMakeTargets(text.slice(0, colon), tokens);
    const doubleColon = text[colon + 1] === ':';
    pushToken(tokens, 'punctuation', doubleColon ? '::' : ':');
    const rest = text.slice(colon + (doubleColon ? 2 : 1));
    const semi = findTopLevelSemicolon(rest);
    if (semi !== -1) {
      pushMakeValue(rest.slice(0, semi), tokens);
      pushToken(tokens, 'punctuation', ';');
      appendTokens(tokens, tokenizeShell(rest.slice(semi + 1), { makeVars: true }));
    } else {
      pushMakeValue(rest, tokens);
    }
    return;
  }

  pushMakeValue(text, tokens);
}

function tokenizeMakefile(text) {
  const tokens = [];
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) || [];
  for (const rawLine of lines) {
    const hasNewline = rawLine.endsWith('\n');
    const line = hasNewline ? rawLine.slice(0, -1) : rawLine;

    if (line.startsWith('\t')) {
      pushToken(tokens, null, '\t');
      appendTokens(tokens, tokenizeShell(line.slice(1), { makeVars: true }));
    } else {
      const commentIndex = findMakeComment(line);
      const code = commentIndex === -1 ? line : line.slice(0, commentIndex);
      const comment = commentIndex === -1 ? '' : line.slice(commentIndex);
      tokenizeMakeCode(code, tokens);
      if (comment) pushToken(tokens, 'comment', comment);
    }
    if (hasNewline) pushToken(tokens, null, '\n');
  }
  return tokens;
}
