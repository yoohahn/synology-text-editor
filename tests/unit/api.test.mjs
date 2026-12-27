import test from 'node:test';
import assert from 'node:assert/strict';

import {
  FileStationClient,
  DsmApiError,
  DsmSessionError,
  DsmConnectionError,
  describeDsmError,
} from '../../package/ui/js/api.js';

function jsonResponse(payload, { status = 200, headers = {} } = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
  });
}

function fakeFetch(handler) {
  const calls = [];
  const fetchImpl = async (input, init = {}) => {
    const rawUrl = String(input);
    const url = new URL(rawUrl, 'http://nas.test');
    const call = { rawUrl, url, init, method: init.method || 'GET' };
    calls.push(call);
    return handler(call, calls);
  };
  return { fetchImpl, calls };
}

const tokenOk = (token) => jsonResponse({ success: true, data: { synotoken: token, is_portal_port: false } });
const apiError = (code) => jsonResponse({ success: false, error: { code } });

function isTokenCall(call) {
  return call.url.searchParams.get('api') === 'SYNO.API.Auth';
}

/* ------------------------------------------------------------------ Token */

test('getToken queries SYNO.API.Auth v6 method=token and caches the token in memory', async () => {
  let issued = 0;
  const fake = fakeFetch(() => {
    issued += 1;
    return tokenOk(`tok-${issued}`);
  });
  const client = new FileStationClient({ fetchImpl: fake.fetchImpl });

  assert.equal(await client.getToken(), 'tok-1');
  assert.equal(await client.getToken(), 'tok-1');
  assert.equal(fake.calls.length, 1);

  const call = fake.calls[0];
  assert.equal(call.rawUrl.split('?')[0], '/webapi/entry.cgi');
  assert.equal(call.url.searchParams.get('api'), 'SYNO.API.Auth');
  assert.equal(call.url.searchParams.get('version'), '6');
  assert.equal(call.url.searchParams.get('method'), 'token');
  assert.equal(call.init.credentials, 'same-origin');
  assert.equal(call.method, 'GET');

  assert.equal(await client.getToken({ force: true }), 'tok-2');
  assert.equal(fake.calls.length, 2);
  assert.equal(client.token, 'tok-2');
});

test('token failures become DsmSessionError; network failures become DsmConnectionError', async () => {
  const html = fakeFetch(() => new Response('<html>login</html>', { status: 200, headers: { 'content-type': 'text/html' } }));
  await assert.rejects(new FileStationClient({ fetchImpl: html.fetchImpl }).getToken(), DsmSessionError);

  const denied = fakeFetch(() => apiError(119));
  await assert.rejects(new FileStationClient({ fetchImpl: denied.fetchImpl }).getToken(), DsmSessionError);

  const unauthorized = fakeFetch(() => new Response('nope', { status: 401 }));
  await assert.rejects(new FileStationClient({ fetchImpl: unauthorized.fetchImpl }).getToken(), DsmSessionError);

  const offline = fakeFetch(() => {
    throw new TypeError('fetch failed');
  });
  await assert.rejects(new FileStationClient({ fetchImpl: offline.fetchImpl }).getToken(), DsmConnectionError);
});

test('concurrent getToken calls share one request', async () => {
  let resolveResponse;
  const fake = fakeFetch(() => new Promise((resolve) => { resolveResponse = resolve; }));
  const client = new FileStationClient({ fetchImpl: fake.fetchImpl });
  const first = client.getToken();
  await Promise.resolve();
  const second = client.getToken();
  resolveResponse(tokenOk('shared'));
  assert.equal(await first, 'shared');
  assert.equal(await second, 'shared');
  assert.equal(fake.calls.length, 1);
});

/* -------------------------------------------------------------- List APIs */

test('listShares, listFolder and getInfo send the expected File Station requests', async () => {
  const shares = [{ isdir: true, name: 'home', path: '/home' }];
  const files = [
    {
      isdir: false,
      name: '.env',
      path: '/home/.env',
      additional: { size: 12, time: { mtime: 1700000000 }, perm: { acl: { write: true } }, type: '' },
    },
  ];
  const envInfo = files[0];
  const fake = fakeFetch(({ url }) => {
    const api = url.searchParams.get('api');
    const method = url.searchParams.get('method');
    if (api === 'SYNO.API.Auth') return tokenOk('tok-list');
    if (api === 'SYNO.FileStation.List' && method === 'list_share') {
      return jsonResponse({ success: true, data: { shares, offset: 0, total: 1 } });
    }
    if (api === 'SYNO.FileStation.List' && method === 'list') {
      return jsonResponse({ success: true, data: { files, offset: 0, total: 1 } });
    }
    if (api === 'SYNO.FileStation.List' && method === 'getinfo') {
      return jsonResponse({ success: true, data: { files: [envInfo] } });
    }
    throw new Error(`Unexpected request ${url}`);
  });
  const client = new FileStationClient({ fetchImpl: fake.fetchImpl });

  assert.deepEqual(await client.listShares(), shares);
  assert.deepEqual(await client.listFolder('/home'), files);
  assert.deepEqual(await client.getInfo('/home/.env'), envInfo);

  const tokenCall = fake.calls[0];
  assert.equal(tokenCall.url.searchParams.get('method'), 'token');
  assert.equal(fake.calls.length, 4);

  const sharesCall = fake.calls[1];
  assert.equal(sharesCall.url.searchParams.get('api'), 'SYNO.FileStation.List');
  assert.equal(sharesCall.url.searchParams.get('version'), '2');
  assert.equal(sharesCall.url.searchParams.get('method'), 'list_share');
  assert.equal(sharesCall.url.searchParams.get('limit'), '0');
  assert.equal(sharesCall.url.searchParams.get('SynoToken'), 'tok-list');
  assert.equal(sharesCall.init.headers['X-SYNO-TOKEN'], 'tok-list');
  assert.equal(sharesCall.init.credentials, 'same-origin');

  const listCall = fake.calls[2];
  assert.equal(listCall.url.searchParams.get('folder_path'), '/home');
  assert.equal(listCall.url.searchParams.get('limit'), '0');
  assert.deepEqual(JSON.parse(listCall.url.searchParams.get('additional')), [
    'real_path',
    'size',
    'time',
    'perm',
    'type',
  ]);
  assert.equal(listCall.url.searchParams.get('SynoToken'), 'tok-list');

  const infoCall = fake.calls[3];
  assert.equal(infoCall.url.searchParams.get('method'), 'getinfo');
  assert.deepEqual(JSON.parse(infoCall.url.searchParams.get('path')), ['/home/.env']);
  assert.deepEqual(JSON.parse(infoCall.url.searchParams.get('additional')), [
    'real_path',
    'size',
    'time',
    'perm',
    'type',
  ]);
});

test('getInfo turns missing entries into DsmApiError 408 in every response shape', async () => {
  // Shape 1: success envelope with a per-path error object (real DSM behavior).
  let fake = fakeFetch(({ url }) =>
    url.searchParams.get('method') === 'token'
      ? tokenOk('t')
      : jsonResponse({ success: true, data: { files: [{ code: 408, path: '/home/missing.txt' }] } }),
  );
  await assert.rejects(
    new FileStationClient({ fetchImpl: fake.fetchImpl }).getInfo('/home/missing.txt'),
    (error) => {
      assert.ok(error instanceof DsmApiError);
      assert.equal(error.code, 408);
      assert.equal(error.isSessionError, false);
      assert.match(error.message, /not found/i);
      return true;
    },
  );

  // Shape 2: empty files array.
  fake = fakeFetch(({ url }) =>
    url.searchParams.get('method') === 'token'
      ? tokenOk('t')
      : jsonResponse({ success: true, data: { files: [] } }),
  );
  await assert.rejects(
    new FileStationClient({ fetchImpl: fake.fetchImpl }).getInfo('/home/missing.txt'),
    (error) => error instanceof DsmApiError && error.code === 408,
  );

  // Shape 3: classic API error envelope.
  fake = fakeFetch(({ url }) => (url.searchParams.get('method') === 'token' ? tokenOk('t') : apiError(408)));
  await assert.rejects(
    new FileStationClient({ fetchImpl: fake.fetchImpl }).getInfo('/home/missing.txt'),
    (error) => error instanceof DsmApiError && error.code === 408,
  );
});

test('non-session API errors do not trigger token refresh', async () => {
  const fake = fakeFetch(({ url }) => {
    if (isTokenCall({ url })) return tokenOk('t');
    return apiError(408);
  });
  const client = new FileStationClient({ fetchImpl: fake.fetchImpl });
  await assert.rejects(client.listFolder('/missing'), (error) => error instanceof DsmApiError && error.code === 408);
  assert.equal(fake.calls.length, 2); // token + one list call
});

test('a stale-token error refreshes the token once and retries the request', async () => {
  let issued = 0;
  const listTokens = [];
  const fake = fakeFetch(({ url }) => {
    if (isTokenCall({ url })) {
      issued += 1;
      return tokenOk(`tok-${issued}`);
    }
    const token = url.searchParams.get('SynoToken');
    listTokens.push(token);
    if (listTokens.length === 1) return apiError(119);
    return jsonResponse({ success: true, data: { files: [{ isdir: false, name: 'a.txt', path: '/home/a.txt' }] } });
  });
  const client = new FileStationClient({ fetchImpl: fake.fetchImpl });
  const files = await client.listFolder('/home');
  assert.equal(files[0].name, 'a.txt');
  assert.deepEqual(listTokens, ['tok-1', 'tok-2']);
  assert.equal(issued, 2);
  assert.equal(fake.calls.length, 4);
  assert.equal(fake.calls[3].url.searchParams.get('SynoToken'), 'tok-2');
  assert.equal(fake.calls[3].init.headers['X-SYNO-TOKEN'], 'tok-2');
});

test('persistent session errors become DsmApiError with isSessionError after a single retry', async () => {
  let issued = 0;
  const fake = fakeFetch(({ url }) => {
    if (isTokenCall({ url })) {
      issued += 1;
      return tokenOk(`tok-${issued}`);
    }
    return apiError(106);
  });
  const client = new FileStationClient({ fetchImpl: fake.fetchImpl });
  await assert.rejects(client.listFolder('/home'), (error) => {
    assert.ok(error instanceof DsmApiError);
    assert.equal(error.code, 106);
    assert.equal(error.isSessionError, true);
    return true;
  });
  assert.equal(issued, 2);
  assert.equal(fake.calls.length, 4); // token, list, token refresh, list
});

test('if refreshing the token fails, DsmSessionError is raised', async () => {
  let tokenCalls = 0;
  const fake = fakeFetch(({ url }) => {
    if (isTokenCall({ url })) {
      tokenCalls += 1;
      return tokenCalls === 1 ? tokenOk('tok-1') : apiError(119);
    }
    return apiError(119);
  });
  await assert.rejects(new FileStationClient({ fetchImpl: fake.fetchImpl }).listFolder('/home'), DsmSessionError);
  assert.equal(tokenCalls, 2);
});

test('network and HTML failures on JSON APIs have clear error types', async () => {
  let failNetwork = false;
  const fake = fakeFetch(({ url }) => {
    if (isTokenCall({ url })) return tokenOk('tok');
    if (failNetwork) throw new TypeError('network down');
    return new Response('<html>login</html>', { status: 200, headers: { 'content-type': 'text/html' } });
  });
  const client = new FileStationClient({ fetchImpl: fake.fetchImpl });
  await assert.rejects(client.listShares(), DsmSessionError);
  failNetwork = true;
  await assert.rejects(client.listShares(), DsmConnectionError);
});

/* ---------------------------------------------------------------- Download */

test('download returns raw bytes with mode=download and avoids JSON parsing of octet-stream', async () => {
  const payload = new Uint8Array([0x00, 0x01, 0x7f, 0x80, 0xff, 0x0a]);
  const fake = fakeFetch(({ url }) => {
    if (isTokenCall({ url })) return tokenOk('dl-token');
    return new Response(payload, { status: 200, headers: { 'content-type': 'application/octet-stream' } });
  });
  const client = new FileStationClient({ fetchImpl: fake.fetchImpl });
  const bytes = await client.download('/home/archive.bin');
  assert.ok(bytes instanceof Uint8Array);
  assert.deepEqual([...bytes], [...payload]);

  const call = fake.calls[1];
  assert.equal(call.url.searchParams.get('api'), 'SYNO.FileStation.Download');
  assert.equal(call.url.searchParams.get('version'), '2');
  assert.equal(call.url.searchParams.get('method'), 'download');
  assert.equal(call.url.searchParams.get('path'), '/home/archive.bin');
  assert.equal(call.url.searchParams.get('mode'), 'download');
  assert.equal(call.url.searchParams.get('SynoToken'), 'dl-token');
  assert.equal(call.init.headers['X-SYNO-TOKEN'], 'dl-token');
  assert.equal(call.init.credentials, 'same-origin');
});

test('download surfaces API errors and HTML login pages', async () => {
  let mode = 'error';
  const fake = fakeFetch(({ url }) => {
    if (isTokenCall({ url })) return tokenOk('tok');
    if (mode === 'error') return apiError(408);
    if (mode === 'html') return new Response('<html>login</html>', { status: 200, headers: { 'content-type': 'text/html' } });
    return new Response('oops', { status: 500, headers: { 'content-type': 'text/plain' } });
  });
  const client = new FileStationClient({ fetchImpl: fake.fetchImpl });

  await assert.rejects(client.download('/home/missing.txt'), (error) => {
    assert.ok(error instanceof DsmApiError);
    assert.equal(error.code, 408);
    assert.match(error.message, /not found/i);
    return true;
  });

  mode = 'html';
  await assert.rejects(client.download('/home/a.txt'), DsmSessionError);

  mode = 'http500';
  await assert.rejects(client.download('/home/a.txt'), (error) => {
    assert.ok(error instanceof DsmApiError);
    assert.equal(error.code, 0);
    assert.match(error.message, /HTTP 500/);
    return true;
  });
});

test('download retries once on a stale token', async () => {
  let issued = 0;
  const tokensSeen = [];
  const fake = fakeFetch(({ url }) => {
    if (isTokenCall({ url })) {
      issued += 1;
      return tokenOk(`tok-${issued}`);
    }
    tokensSeen.push(url.searchParams.get('SynoToken'));
    if (tokensSeen.length === 1) return apiError(119);
    return new Response(Buffer.from('hello'), { status: 200, headers: { 'content-type': 'application/octet-stream' } });
  });
  const client = new FileStationClient({ fetchImpl: fake.fetchImpl });
  const bytes = await client.download('/home/hello.txt');
  assert.equal(Buffer.from(bytes).toString('utf8'), 'hello');
  assert.deepEqual(tokensSeen, ['tok-1', 'tok-2']);
  assert.equal(issued, 2);
});

test('download accepts a JSON file served with a JSON content type', async () => {
  const jsonFile = '{\n  "name": "demo",\n  "ok": true\n}\n';
  const fake = fakeFetch(({ url }) => {
    if (isTokenCall({ url })) return tokenOk('tok');
    return new Response(jsonFile, { status: 200, headers: { 'content-type': 'application/json; charset=utf-8' } });
  });
  const bytes = await new FileStationClient({ fetchImpl: fake.fetchImpl }).download('/home/projects/sample.json');
  assert.equal(Buffer.from(bytes).toString('utf8'), jsonFile);
});

test('download keeps the exact bytes of files served as JSON', async () => {
  for (const content of [
    [0xef, 0xbb, 0xbf, 0x7b, 0x7d], // BOM
    [0x22, 0xe9, 0x22], // invalid UTF-8
    [0x7b, 0x6f, 0x6f, 0x70, 0x73], // not valid JSON
  ]) {
    const fake = fakeFetch(({ url }) =>
      isTokenCall({ url })
        ? tokenOk('tok')
        : new Response(new Uint8Array(content), { headers: { 'content-type': 'application/json' } }),
    );
    const bytes = await new FileStationClient({ fetchImpl: fake.fetchImpl }).download('/home/a.json');
    assert.deepEqual([...bytes], content);
  }
});

test('download wraps network failures', async () => {
  const fake = fakeFetch(({ url }) => {
    if (isTokenCall({ url })) return tokenOk('tok');
    throw new TypeError('socket hang up');
  });
  await assert.rejects(new FileStationClient({ fetchImpl: fake.fetchImpl }).download('/home/a.txt'), DsmConnectionError);
});

test('getDownloadUrl checks the file first and returns a URL with a fresh token', async () => {
  let issued = 0;
  let missing = false;
  let infoCalls = 0;
  const fake = fakeFetch(({ url }) => {
    if (isTokenCall({ url })) return tokenOk(`tok-${(issued += 1)}`);
    infoCalls += 1;
    if (infoCalls === 1) return apiError(119); // stale token
    const file = missing ? { code: 408, path: '/home/a' } : { name: 'a', path: '/home/a', isdir: false };
    return jsonResponse({ success: true, data: { files: [file] } });
  });
  const client = new FileStationClient({ fetchImpl: fake.fetchImpl });
  const params = new URL(await client.getDownloadUrl('/home/å & b.txt'), 'http://nas.test').searchParams;
  assert.equal(params.get('api'), 'SYNO.FileStation.Download');
  assert.equal(params.get('mode'), 'download');
  assert.equal(params.get('path'), '/home/å & b.txt');
  assert.equal(params.get('SynoToken'), 'tok-2');
  missing = true;
  await assert.rejects(client.getDownloadUrl('/home/a'), (error) => error instanceof DsmApiError && error.code === 408);
});

/* ------------------------------------------------------------------ Delete */

test('deleteFile deletes one path without recursion and surfaces the per-path reason', async () => {
  let reply = () => jsonResponse({ success: true });
  const fake = fakeFetch(({ url }) => (isTokenCall({ url }) ? tokenOk('tok') : reply()));
  const client = new FileStationClient({ fetchImpl: fake.fetchImpl });
  await client.deleteFile('/home/a, b.txt');
  const params = fake.calls[1].url.searchParams;
  assert.equal(params.get('api'), 'SYNO.FileStation.Delete');
  assert.equal(params.get('version'), '2');
  assert.equal(params.get('method'), 'delete');
  assert.deepEqual(JSON.parse(params.get('path')), ['/home/a, b.txt']);
  assert.equal(params.get('recursive'), 'false');

  reply = () =>
    jsonResponse({ success: false, error: { code: 900, errors: [{ code: 407, path: '/home/a' }] } });
  await assert.rejects(client.deleteFile('/home/a'), (error) => error instanceof DsmApiError && error.code === 407);
  reply = () => apiError(900);
  await assert.rejects(client.deleteFile('/home/a'), (error) => error instanceof DsmApiError && error.code === 900);
});

/* ------------------------------------------------------------------ Rename */

test('renameFile renames one path and surfaces the per-path reason', async () => {
  let reply = () => jsonResponse({ success: true, data: { files: [] } });
  const fake = fakeFetch(({ url }) => (isTokenCall({ url }) ? tokenOk('tok') : reply()));
  const client = new FileStationClient({ fetchImpl: fake.fetchImpl });
  await client.renameFile('/home/a, b.txt', 'å "c".txt');
  const params = fake.calls[1].url.searchParams;
  assert.equal(params.get('api'), 'SYNO.FileStation.Rename');
  assert.equal(params.get('version'), '2');
  assert.equal(params.get('method'), 'rename');
  assert.deepEqual(JSON.parse(params.get('path')), ['/home/a, b.txt']);
  assert.deepEqual(JSON.parse(params.get('name')), ['å "c".txt']);

  reply = () =>
    jsonResponse({ success: false, error: { code: 1200, errors: [{ code: 414, path: '/home/a' }] } });
  await assert.rejects(client.renameFile('/home/a', 'b'), (error) => error instanceof DsmApiError && error.code === 414);
  reply = () => apiError(1200);
  await assert.rejects(client.renameFile('/home/a', 'b'), (error) => error instanceof DsmApiError && error.code === 1200);
});

/* ------------------------------------------------------------------ Upload */

async function formEntries(form) {
  assert.ok(form instanceof FormData, 'upload body should be FormData');
  const entries = [];
  for (const [key, value] of form.entries()) entries.push([key, value]);
  return entries;
}

test('upload sends parameters before the file part and overwrites via v2 multipart upload', async () => {
  const fake = fakeFetch(({ url }) => {
    if (isTokenCall({ url })) return tokenOk('up-token');
    return jsonResponse({ success: true });
  });
  const client = new FileStationClient({ fetchImpl: fake.fetchImpl });
  const content = new TextEncoder().encode('NEW_KEY=value\n');
  const result = await client.upload({
    folder: '/home/projects',
    filename: '.env',
    bytes: content,
    overwrite: true,
    createParents: false,
  });
  assert.deepEqual(result, {});

  assert.equal(fake.calls.length, 2);
  const call = fake.calls[1];
  assert.equal(call.method, 'POST');
  assert.equal(call.rawUrl.split('?')[0], '/webapi/entry.cgi');
  assert.equal(call.url.searchParams.get('SynoToken'), 'up-token');
  assert.equal(call.url.searchParams.get('api'), null); // api/version/method live in the multipart fields
  assert.equal(call.init.credentials, 'same-origin');
  assert.equal(call.init.headers['X-SYNO-TOKEN'], 'up-token');

  const entries = await formEntries(call.init.body);
  assert.deepEqual(
    entries.map(([key]) => key),
    ['api', 'version', 'method', 'path', 'create_parents', 'overwrite', 'file'],
  );
  const fields = Object.fromEntries(entries.slice(0, -1).map(([key, value]) => [key, value]));
  assert.equal(fields.api, 'SYNO.FileStation.Upload');
  assert.equal(fields.version, '2');
  assert.equal(fields.method, 'upload');
  assert.equal(fields.path, '/home/projects');
  assert.equal(fields.create_parents, 'false');
  assert.equal(fields.overwrite, 'true');

  const file = entries[entries.length - 1][1];
  assert.equal(file.name, '.env');
  assert.deepEqual(new Uint8Array(await file.arrayBuffer()), content);
});

test('upload encodes optional flags and timestamps', async () => {
  const fake = fakeFetch(({ url }) => {
    if (isTokenCall({ url })) return tokenOk('tok');
    return jsonResponse({ success: true, data: { blSkip: false } });
  });
  await new FileStationClient({ fetchImpl: fake.fetchImpl }).upload({
    folder: '/home',
    filename: 'note.txt',
    bytes: new Uint8Array([0x61]),
    overwrite: false,
    createParents: true,
    mtime: 1700000000000,
    crtime: 1600000000000,
  });
  const entries = await formEntries(fake.calls[1].init.body);
  const keys = entries.map(([key]) => key);
  assert.ok(keys.indexOf('mtime') < keys.indexOf('file'));
  assert.ok(keys.indexOf('crtime') < keys.indexOf('file'));
  const fields = Object.fromEntries(entries.slice(0, -1).map(([key, value]) => [key, value]));
  // DSM treats overwrite=false as "skip and report success", so it is left out.
  assert.equal('overwrite' in fields, false);
  assert.equal(fields.create_parents, 'true');
  assert.equal(fields.mtime, '1700000000000');
  assert.equal(fields.crtime, '1600000000000');
  assert.equal(entries[entries.length - 1][1].name, 'note.txt');
});

test('upload reports API errors without retrying unrelated codes', async () => {
  const fake = fakeFetch(({ url }) => {
    if (isTokenCall({ url })) return tokenOk('tok');
    return apiError(407);
  });
  await assert.rejects(
    new FileStationClient({ fetchImpl: fake.fetchImpl }).upload({
      folder: '/home/readonly',
      filename: 'locked.txt',
      bytes: new Uint8Array([1]),
    }),
    (error) => {
      assert.ok(error instanceof DsmApiError);
      assert.equal(error.code, 407);
      assert.match(error.message, /not permitted/i);
      return true;
    },
  );
  assert.equal(fake.calls.length, 2);
});

test('upload refreshes a stale token once and rebuilds the multipart body', async () => {
  let issued = 0;
  const uploadCalls = [];
  const fake = fakeFetch(({ url, init }) => {
    if (isTokenCall({ url })) {
      issued += 1;
      return tokenOk(`tok-${issued}`);
    }
    uploadCalls.push({ token: url.searchParams.get('SynoToken'), header: init.headers['X-SYNO-TOKEN'] });
    if (uploadCalls.length === 1) return apiError(119);
    return jsonResponse({ success: true });
  });
  const bytes = new TextEncoder().encode('second try');
  await new FileStationClient({ fetchImpl: fake.fetchImpl }).upload({
    folder: '/home',
    filename: 'a.txt',
    bytes,
  });
  assert.equal(issued, 2);
  assert.deepEqual(uploadCalls, [
    { token: 'tok-1', header: 'tok-1' },
    { token: 'tok-2', header: 'tok-2' },
  ]);
  // The retried request must still contain a complete, readable file part.
  const entries = await formEntries(fake.calls[3].init.body);
  const file = entries[entries.length - 1][1];
  assert.equal(file.name, 'a.txt');
  assert.deepEqual(new Uint8Array(await file.arrayBuffer()), bytes);
});

test('upload requires a success envelope and reports HTML/HTTP failures', async () => {
  let responseKind = 'empty';
  const fake = fakeFetch(({ url }) => {
    if (isTokenCall({ url })) return tokenOk('tok');
    if (responseKind === 'empty') return new Response('', { status: 200 });
    if (responseKind === 'no-success') return jsonResponse({});
    if (responseKind === 'skipped') return jsonResponse({ success: true, data: { blSkip: true } });
    if (responseKind === 'html') {
      return new Response('<html>login</html>', { status: 200, headers: { 'content-type': 'text/html' } });
    }
    if (responseKind === 'garbage') {
      return new Response('not json', { status: 200, headers: { 'content-type': 'text/plain' } });
    }
    return new Response('server exploded', { status: 500, headers: { 'content-type': 'text/plain' } });
  });
  const client = new FileStationClient({ fetchImpl: fake.fetchImpl });
  const options = { folder: '/home', filename: 'x.txt', bytes: new Uint8Array([0x78]) };

  const unexpected = (error) => error instanceof DsmApiError && /unexpected response/i.test(error.message);
  await assert.rejects(client.upload(options), unexpected);
  responseKind = 'no-success';
  await assert.rejects(client.upload(options), unexpected);
  responseKind = 'skipped';
  await assert.rejects(client.upload(options), (error) => error instanceof DsmApiError && error.code === 414);
  responseKind = 'html';
  await assert.rejects(client.upload(options), DsmSessionError);
  responseKind = 'garbage';
  await assert.rejects(client.upload(options), (error) => error instanceof DsmApiError && /unexpected response/i.test(error.message));
  responseKind = 'http500';
  await assert.rejects(client.upload(options), (error) => error instanceof DsmApiError && /HTTP 500/.test(error.message));
});

test('upload validates its arguments before making any request', async () => {
  const fake = fakeFetch(() => {
    throw new Error('should not be called');
  });
  const client = new FileStationClient({ fetchImpl: fake.fetchImpl });
  await assert.rejects(
    client.upload({ folder: 'home', filename: 'a.txt', bytes: new Uint8Array([1]) }),
    (error) => error instanceof DsmApiError && error.code === 418,
  );
  await assert.rejects(
    client.upload({ folder: '/home', filename: '../a.txt', bytes: new Uint8Array([1]) }),
    (error) => error instanceof DsmApiError && error.code === 419,
  );
  await assert.rejects(
    client.upload({ folder: '/home', filename: '', bytes: new Uint8Array([1]) }),
    (error) => error instanceof DsmApiError && error.code === 419,
  );
  assert.equal(fake.calls.length, 0);
});

test('error descriptions and DsmApiError flags', () => {
  assert.match(describeDsmError(408), /not found/i);
  assert.match(describeDsmError(1805), /already exists/i);
  assert.match(describeDsmError(9999), /9999/);
  assert.equal(new DsmApiError(119).isSessionError, true);
  assert.equal(new DsmApiError(107).isSessionError, true);
  assert.equal(new DsmApiError(106).isSessionError, true);
  assert.equal(new DsmApiError(408).isSessionError, false);
  assert.equal(new DsmSessionError().isSessionError, true);
});
