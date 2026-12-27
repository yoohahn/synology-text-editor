import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MAX_HIGHLIGHT_LENGTH,
  PROFILES,
  detectProfile,
  escapeHtml,
  highlight,
  isProfileId,
  profileLabel,
} from '../../package/ui/js/syntax.js';

test('profiles list covers Text plus the seven syntax profiles', () => {
  const ids = PROFILES.map((profile) => profile.id);
  assert.deepEqual(ids, [
    'text',
    'javascript',
    'typescript',
    'jsx',
    'tsx',
    'shell',
    'markdown',
    'makefile',
  ]);
  assert.equal(profileLabel('javascript'), 'JavaScript');
  assert.equal(profileLabel('unknown'), 'Plain Text');
  assert.equal(isProfileId('tsx'), true);
  assert.equal(isProfileId('auto'), false);
  assert.equal(isProfileId('python'), false);
  assert.ok(MAX_HIGHLIGHT_LENGTH > 0);
});

test('detectProfile chooses a profile from file names and extensions', () => {
  assert.equal(detectProfile('app.js'), 'javascript');
  assert.equal(detectProfile('/home/projects/module.mjs'), 'javascript');
  assert.equal(detectProfile('common.cjs'), 'javascript');
  assert.equal(detectProfile('types.ts'), 'typescript');
  assert.equal(detectProfile('types.mts'), 'typescript');
  assert.equal(detectProfile('types.cts'), 'typescript');
  assert.equal(detectProfile('Widget.jsx'), 'jsx');
  assert.equal(detectProfile('Widget.tsx'), 'tsx');
  assert.equal(detectProfile('deploy.sh'), 'shell');
  assert.equal(detectProfile('tool.bash'), 'shell');
  assert.equal(detectProfile('setup.zsh'), 'shell');
  assert.equal(detectProfile('.bashrc'), 'shell');
  assert.equal(detectProfile('README.md'), 'markdown');
  assert.equal(detectProfile('guide.markdown'), 'markdown');
  assert.equal(detectProfile('Makefile'), 'makefile');
  assert.equal(detectProfile('GNUmakefile'), 'makefile');
  assert.equal(detectProfile('Makefile.am'), 'makefile');
  assert.equal(detectProfile('rules.mk'), 'makefile');
  assert.equal(detectProfile('rules.MAK'), 'makefile');
  assert.equal(detectProfile('UPPER.JS'), 'javascript');
  assert.equal(detectProfile('.envrc'), 'text');
  assert.equal(detectProfile('.environment'), 'text');
});

test('detectProfile colors .env files as Shell', () => {
  assert.equal(detectProfile('.env', 'DEBUG=true\n'), 'shell');
  assert.equal(detectProfile('/srv/app/.env', 'DEBUG=true\n'), 'shell');
  assert.equal(detectProfile('.env.local', 'LOCAL_ONLY=yes\n'), 'shell');
  assert.equal(detectProfile('.env.production', 'NODE_ENV=production\n'), 'shell');
  assert.equal(detectProfile('.ENV.EXAMPLE', 'API_KEY=\n'), 'shell');
  assert.equal(detectProfile('foo.env', 'DEBUG=true\n'), 'shell');
  assert.equal(detectProfile('/srv/app/config.env', 'DEBUG=true\n'), 'shell');
  assert.equal(detectProfile('LOCAL.ENV', 'DEBUG=true\n'), 'shell');
});

test('detectProfile uses shebangs for extensionless files and falls back to Plain Text', () => {
  assert.equal(detectProfile('run-tool', '#!/usr/bin/env node\nconsole.log(1)\n'), 'javascript');
  assert.equal(detectProfile('tool', '#!/usr/bin/env -S bun run\n'), 'javascript');
  assert.equal(detectProfile('tool', '#!/usr/bin/env ts-node\n'), 'typescript');
  assert.equal(detectProfile('tool', '#!/bin/bash\necho hi\n'), 'shell');
  assert.equal(detectProfile('tool', '#!/usr/bin/env zsh\n'), 'shell');
  assert.equal(detectProfile('tool', '#!/usr/bin/python3\nprint(1)\n'), 'text');
  assert.equal(detectProfile('notes', 'plain text\n'), 'text');
  assert.equal(detectProfile('Dockerfile', 'FROM alpine:3.20\n'), 'text');
  assert.equal(detectProfile('.gitignore', 'node_modules/\n'), 'text');
  assert.equal(detectProfile('notes.txt', '#!/bin/sh\n'), 'text');
  assert.equal(detectProfile('sample.json', '{"a": 1}\n'), 'text');
  assert.equal(detectProfile('mystery.conf', 'a=b\n'), 'text');
  assert.equal(detectProfile('', ''), 'text');
});

test('highlight escapes all file content and never emits raw HTML from it', () => {
  assert.equal(escapeHtml('<a href="x">&</a>'), '&lt;a href="x"&gt;&amp;&lt;/a&gt;');
  const hostile = '<script>alert(1)</script>\n<img src=x onerror=alert(2)>';
  for (const profile of PROFILES) {
    const html = highlight(hostile, profile.id);
    assert.ok(!html.includes('<script'), `${profile.id} emitted a raw script tag`);
    assert.ok(!html.includes('<img'), `${profile.id} emitted a raw img tag`);
    assert.ok(!html.includes('onerror=alert(2)>'), `${profile.id} emitted raw angle brackets`);
  }
  const js = highlight('const html = "<img src=x onerror=alert(1)>";', 'javascript');
  assert.ok(js.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(!js.includes('<img'));
});

test('JavaScript and TypeScript highlighting colors keywords, literals and calls', () => {
  const js = highlight(
    "const answer = 42; // comment\nconsole.log('hi', /ab+c/g);",
    'javascript',
  );
  assert.match(js, /<span class="tok-keyword">const<\/span>/);
  assert.match(js, /<span class="tok-number">42<\/span>/);
  assert.match(js, /<span class="tok-comment">\/\/ comment<\/span>/);
  assert.match(js, /<span class="tok-builtin">console<\/span>/);
  assert.match(js, /<span class="tok-function">log<\/span>/);
  assert.match(js, /<span class="tok-string">'hi'<\/span>/);
  assert.match(js, /<span class="tok-regexp">\/ab\+c\/g<\/span>/);

  const ts = highlight('interface User { id: number; name: string; }', 'typescript');
  assert.match(ts, /<span class="tok-keyword">interface<\/span>/);
  assert.match(ts, /<span class="tok-type">number<\/span>/);
  assert.match(ts, /<span class="tok-type">string<\/span>/);
  // TypeScript type words are not colored as types in plain JavaScript.
  assert.doesNotMatch(highlight('const n = number;', 'javascript'), /tok-type/);
});

test('JSX and TSX highlight tags, attributes and embedded expressions', () => {
  const jsx = highlight('const el = <div className="box">Hello {name}</div>;', 'jsx');
  assert.match(jsx, /<span class="tok-keyword">const<\/span>/);
  assert.match(jsx, /<span class="tok-tag">div<\/span>/);
  assert.match(jsx, /<span class="tok-attr">className<\/span>/);
  assert.match(jsx, /<span class="tok-string">"box"<\/span>/);
  assert.ok(jsx.includes('Hello '));

  const tsx = highlight('const C = ({ n }: { n: number }) => <span>{n}</span>;', 'tsx');
  assert.match(tsx, /<span class="tok-type">number<\/span>/);
  assert.match(tsx, /<span class="tok-tag">span<\/span>/);
  assert.match(tsx, /<span class="tok-operator">=&gt;<\/span>/);
});

test('Shell highlighting covers shebang comments, variables, keywords, builtins and flags', () => {
  const shell = highlight(
    '#!/bin/sh\nTARGET="${1:-/tmp}"\nif [ -d "$TARGET" ]; then echo "ok"; fi\n',
    'shell',
  );
  assert.match(shell, /<span class="tok-comment">#!\/bin\/sh<\/span>/);
  assert.match(shell, /<span class="tok-variable">TARGET<\/span>/);
  assert.match(shell, /<span class="tok-keyword">if<\/span>/);
  assert.match(shell, /<span class="tok-builtin">\[<\/span>/);
  assert.match(shell, /<span class="tok-attr">-d<\/span>/);
  assert.match(shell, /<span class="tok-builtin">echo<\/span>/);
  assert.match(shell, /<span class="tok-keyword">fi<\/span>/);
  assert.match(shell, /<span class="tok-string">"ok"<\/span>/);
});

test('Shell highlighting colors dotenv assignments, comments and quoted values', () => {
  const env = highlight(
    'DATABASE_URL=postgres://localhost/app\n# keep this comment\nexport API_KEY="change-me"\nDEBUG=true\n',
    'shell',
  );
  assert.match(env, /<span class="tok-variable">DATABASE_URL<\/span><span class="tok-operator">=<\/span><span class="tok-string">postgres:\/\/localhost\/app<\/span>/);
  assert.match(env, /<span class="tok-comment"># keep this comment<\/span>/);
  assert.match(env, /<span class="tok-builtin">export<\/span>/);
  assert.match(env, /<span class="tok-variable">API_KEY<\/span><span class="tok-operator">=<\/span><span class="tok-string">"change-me"<\/span>/);
  assert.match(env, /<span class="tok-variable">DEBUG<\/span><span class="tok-operator">=<\/span><span class="tok-string">true<\/span>/);
});

test('Markdown highlighting colors headings, lists, tasks, emphasis, links, code and fences', () => {
  const md = highlight(
    [
      '# Title',
      '',
      '- [x] **bold** and *em* with [link](https://example.com) and ![alt](img.png)',
      '> quote with `code` and ~~old~~',
      '```js',
      'const x = 1;',
      '```',
      '',
    ].join('\n'),
    'markdown',
  );
  assert.match(md, /<span class="tok-heading"># Title<\/span>/);
  assert.match(md, /<span class="tok-list">-<\/span>/);
  assert.match(md, /<span class="tok-keyword">\[x\]<\/span>/);
  assert.match(md, /<span class="tok-strong">\*\*bold\*\*<\/span>/);
  assert.match(md, /<span class="tok-emphasis">\*em\*<\/span>/);
  assert.match(md, /<span class="tok-link">link<\/span>/);
  assert.match(md, /<span class="tok-link">alt<\/span>/);
  assert.match(md, /<span class="tok-quote">&gt; <\/span>/);
  assert.match(md, /<span class="tok-code">`code`<\/span>/);
  assert.match(md, /<span class="tok-strike">~~old~~<\/span>/);
  assert.match(md, /<span class="tok-meta">```js<\/span>/);
  assert.match(md, /<span class="tok-code">const x = 1;<\/span>/);
});

test('a failed Markdown image link does not duplicate the exclamation mark', () => {
  const html = highlight('see ![not a link] here', 'markdown');
  assert.equal((html.match(/!/g) || []).length, 1);
  assert.match(html, /!\[not a link\]/);
});

test('Makefile highlighting covers variables, targets, prerequisites, comments and recipes', () => {
  const make = highlight(
    [
      'APP := demo',
      'all: $(APP) # build it',
      '\t@echo "building $@"',
      'include config.mk',
      '',
    ].join('\n'),
    'makefile',
  );
  assert.match(make, /<span class="tok-variable">APP<\/span>/);
  assert.match(make, /<span class="tok-operator">:=<\/span>/);
  assert.match(make, /<span class="tok-function">all<\/span>/);
  assert.match(make, /<span class="tok-variable">\$\(APP\)<\/span>/);
  assert.match(make, /<span class="tok-comment"># build it<\/span>/);
  assert.match(make, /<span class="tok-string">"building \$@"<\/span>/);
  assert.match(make, /<span class="tok-keyword">include<\/span>/);
});

test('highlighting never adds, drops or changes a character in any profile', () => {
  const plain = (html) =>
    html
      .replace(/<[^>]*>/g, '')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&');
  const samples = ['APP := demo\n', 'A  ?=\t b # c\n', 'export X = 1\n', 'all: ; echo $(X)\n'];
  const pieces = [
    '`', '$', '{', '}', '(', ')', '<', '>', '/', '\\', '"', "'", '#', '=', ':', ' ', '\t', '\n', 'a', 'if',
    '[', ']', '!', '*', '_', '~', '&', ';', '|', '1', '.', '-', 'https://x', 'é',
  ];
  let seed = 7; // fixed seed keeps failures reproducible
  for (let i = 0; i < 3000; i += 1) {
    let text = '';
    for (let j = 0; j < 12; j += 1) {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      text += pieces[Math.floor((seed / 2147483648) * pieces.length)];
    }
    samples.push(text);
  }
  for (const { id } of PROFILES) {
    for (const text of samples) assert.equal(plain(highlight(text, id)), text, id);
  }
});

test('Plain Text and empty input are escaped/empty without token spans', () => {
  assert.equal(highlight('', 'text'), '');
  assert.equal(
    highlight('<tag> & "quoted"', 'text'),
    '&lt;tag&gt; &amp; "quoted"',
  );
  assert.equal(highlight('', 'javascript'), '');
  assert.equal(highlight('just text', 'text'), 'just text');
  assert.equal(highlight('const x = 1;\n', 'unknown-profile'), 'const x = 1;\n');
});
