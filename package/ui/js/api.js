/**
 * Small client for the parts of the Synology File Station Web API that the
 * editor needs. It talks to the same-origin `/webapi/entry.cgi` endpoint and
 * relies on the DSM session cookie that the browser already has, so every
 * operation runs with the signed-in user's permissions.
 *
 * No Synology SDK or framework is required.
 */

const SESSION_ERROR_CODES = new Set([106, 107, 119]);

export const DSM_ERROR_DESCRIPTIONS = Object.freeze({
  0: 'Unexpected response from the NAS.',
  100: 'Unknown error.',
  101: 'Invalid request parameters.',
  102: 'This API is not available on your NAS.',
  103: 'This API method is not available on your NAS.',
  104: 'This API version is not supported by your NAS.',
  105: "You don't have permission to perform this action.",
  106: 'Your DSM session has timed out.',
  107: 'Your session was interrupted by another login.',
  119: 'Your DSM session was not found.',
  400: 'Invalid file operation parameter.',
  401: 'Unknown file operation error.',
  402: 'The system is too busy. Try again in a moment.',
  403: "You don't have permission to access this file.",
  404: "You don't have permission to access this file.",
  405: "You don't have permission to access this file.",
  407: 'Operation not permitted.',
  408: 'File or folder not found.',
  409: 'This file system is not supported.',
  410: 'The remote file system is not connected.',
  411: 'The file system is read-only.',
  412: 'The file name is too long.',
  413: 'The file name is too long for an encrypted folder.',
  414: 'A file or folder with that name already exists.',
  415: 'Disk quota exceeded.',
  416: 'No space left on the device.',
  417: 'Input/output error while accessing the file.',
  418: 'Illegal path.',
  419: 'Illegal file name.',
  420: 'Illegal file name on a FAT file system.',
  421: 'The file is busy. Try again in a moment.',
  599: 'No such file operation task.',
  900: 'The file could not be deleted.',
  1200: 'The file could not be renamed.',
  1800: 'The upload was incomplete; the received size did not match.',
  1801: 'The upload timed out.',
  1802: 'The upload did not include a file name.',
  1803: 'The upload was cancelled.',
  1804: 'The file is too large for the destination file system.',
  1805: 'The file already exists and overwriting was not allowed.',
});

export function describeDsmError(code) {
  return DSM_ERROR_DESCRIPTIONS[code] || `The NAS reported an error (code ${code}).`;
}

/** An error reported by a DSM Web API (`success: false`). */
export class DsmApiError extends Error {
  constructor(code, { message, api, method, details } = {}) {
    super(message || describeDsmError(code));
    this.name = 'DsmApiError';
    this.code = code;
    this.api = api;
    this.method = method;
    /** Per-path errors, e.g. [{ code, path }], when DSM reports them. */
    this.details = Array.isArray(details) ? details : [];
    this.isSessionError = SESSION_ERROR_CODES.has(code);
  }
}

/** The page is not running inside a valid DSM session. */
export class DsmSessionError extends Error {
  constructor(
    message = 'Your DSM session has expired or you are not signed in. Open TextEditor from the DSM menu while signed in, then try again.',
  ) {
    super(message);
    this.name = 'DsmSessionError';
    this.isSessionError = true;
  }
}

/** The NAS could not be reached at all. */
export class DsmConnectionError extends Error {
  constructor(message = 'Could not reach your NAS. Check that you are still connected to DSM and try again.') {
    super(message);
    this.name = 'DsmConnectionError';
  }
}

function isConnectionError(error) {
  return error instanceof DsmConnectionError;
}

function encodeValue(value) {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

export class FileStationClient {
  /**
   * @param {{ fetchImpl?: typeof fetch, entryUrl?: string }} [options]
   */
  constructor(options = {}) {
    this.fetchImpl = options.fetchImpl || ((...args) => globalThis.fetch(...args));
    this.entryUrl = options.entryUrl || '/webapi/entry.cgi';
    this.token = null;
    this._tokenPromise = null;
  }

  /**
   * Query the SynoToken for the current DSM session (SYNO.API.Auth v6
   * `method=token`). The token is kept only in memory.
   */
  async getToken({ force = false } = {}) {
    if (!force && this.token) return this.token;
    if (this._tokenPromise) return this._tokenPromise;
    const promise = this._fetchToken().finally(() => {
      if (this._tokenPromise === promise) this._tokenPromise = null;
    });
    this._tokenPromise = promise;
    return promise;
  }

  async _fetchToken() {
    const query = new URLSearchParams({
      api: 'SYNO.API.Auth',
      version: '6',
      method: 'token',
    });
    let response;
    try {
      response = await this.fetchImpl(`${this.entryUrl}?${query.toString()}`, {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
    } catch {
      throw new DsmConnectionError();
    }
    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    let payload = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    if (
      !response.ok ||
      !payload ||
      payload.success !== true ||
      !payload.data ||
      typeof payload.data.synotoken !== 'string' ||
      !payload.data.synotoken
    ) {
      if (!response.ok && response.status >= 500 && !contentType.includes('text/html')) {
        throw new DsmApiError(0, {
          message: `The NAS web service returned HTTP ${response.status}. Try again in a moment.`,
        });
      }
      this.token = null;
      throw new DsmSessionError();
    }
    this.token = payload.data.synotoken;
    return this.token;
  }

  async _refreshToken() {
    this.token = null;
    try {
      return await this.getToken({ force: true });
    } catch (error) {
      if (isConnectionError(error)) throw error;
      if (error instanceof DsmSessionError) throw error;
      throw new DsmSessionError();
    }
  }

  _query(params) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      const encoded = encodeValue(value);
      if (encoded !== undefined) query.set(key, encoded);
    }
    return query;
  }

  /**
   * Call a JSON Web API method with GET. Retries once with a fresh SynoToken
   * when DSM reports that the token or session is stale.
   */
  async _apiCall(api, version, method, params = {}, { retry = true } = {}) {
    const token = await this.getToken();
    const query = this._query({ api, version, method, ...params, SynoToken: token });
    let response;
    try {
      response = await this.fetchImpl(`${this.entryUrl}?${query.toString()}`, {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: {
          Accept: 'application/json',
          'X-SYNO-TOKEN': token,
        },
      });
    } catch {
      throw new DsmConnectionError();
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    let text = '';
    try {
      text = await response.text();
    } catch {
      throw new DsmConnectionError();
    }
    let payload = null;
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }

    if (!payload || typeof payload !== 'object' || typeof payload.success !== 'boolean') {
      if (response.status === 401 || response.status === 403 || contentType.includes('text/html') || response.redirected) {
        throw new DsmSessionError();
      }
      if (!response.ok) {
        throw new DsmApiError(0, {
          api,
          method,
          message: `The NAS web service returned HTTP ${response.status}. Try again in a moment.`,
        });
      }
      throw new DsmApiError(0, { api, method, message: 'The NAS returned an unexpected response.' });
    }

    if (payload.success === true) {
      return payload.data ?? {};
    }

    const code = typeof payload.error?.code === 'number' ? payload.error.code : 100;
    const error = new DsmApiError(code, { api, method, details: payload.error?.errors });
    if (error.isSessionError && retry) {
      await this._refreshToken();
      return this._apiCall(api, version, method, params, { retry: false });
    }
    throw error;
  }

  /** List shared folders visible to the current DSM user. */
  async listShares() {
    const data = await this._apiCall('SYNO.FileStation.List', 2, 'list_share', {
      limit: 0,
      sort_by: 'name',
      sort_direction: 'asc',
    });
    return Array.isArray(data.shares) ? data.shares : [];
  }

  /**
   * List all entries in a folder. Dotfiles are returned like any other entry;
   * the editor deliberately does not hide them.
   */
  async listFolder(folderPath) {
    const data = await this._apiCall('SYNO.FileStation.List', 2, 'list', {
      folder_path: folderPath,
      additional: ['real_path', 'size', 'time', 'perm', 'type'],
      limit: 0,
      sort_by: 'name',
      sort_direction: 'asc',
    });
    return Array.isArray(data.files) ? data.files : [];
  }

  /** Fetch metadata for one file or folder. */
  async getInfo(path) {
    const data = await this._apiCall('SYNO.FileStation.List', 2, 'getinfo', {
      path: [path],
      additional: ['real_path', 'size', 'time', 'perm', 'type'],
    });
    const files = Array.isArray(data.files) ? data.files : [];
    if (files.length === 0) {
      throw new DsmApiError(408, { api: 'SYNO.FileStation.List', method: 'getinfo' });
    }
    const first = files[0];
    if (!first || typeof first !== 'object') {
      throw new DsmApiError(0, { api: 'SYNO.FileStation.List', method: 'getinfo' });
    }
    if (typeof first.code === 'number' && first.name === undefined) {
      throw new DsmApiError(first.code, { api: 'SYNO.FileStation.List', method: 'getinfo' });
    }
    return first;
  }

  _downloadUrl(path, token) {
    const query = this._query({
      api: 'SYNO.FileStation.Download',
      version: 2,
      method: 'download',
      path,
      mode: 'download',
      SynoToken: token,
    });
    return `${this.entryUrl}?${query.toString()}`;
  }

  /**
   * URL that lets the browser itself save a file to disk, streamed from the NAS
   * instead of through memory. Checks first that the file and session are fine,
   * because the browser would otherwise save DSM's error reply as the file.
   */
  async getDownloadUrl(path) {
    await this.getInfo(path);
    return this._downloadUrl(path, await this.getToken());
  }

  /**
   * Download the raw bytes of a single file. Uses `mode=download` so DSM
   * always returns the contents as an attachment rather than rendering them.
   */
  async download(path, { retry = true } = {}) {
    const token = await this.getToken();
    let response;
    try {
      response = await this.fetchImpl(this._downloadUrl(path, token), {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: {
          Accept: 'application/octet-stream',
          'X-SYNO-TOKEN': token,
        },
      });
    } catch {
      throw new DsmConnectionError();
    }

    // Always read raw bytes: decoding and re-encoding file content would drop a
    // BOM and replace invalid UTF-8, hiding both from the binary detection.
    let bytes;
    try {
      bytes = new Uint8Array(await response.arrayBuffer());
    } catch {
      throw new DsmConnectionError('The download was interrupted before it finished. Try again.');
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    const isJson = contentType.includes('application/json');
    const isHtml = contentType.includes('text/html');
    if (response.ok && !isJson && !isHtml) return bytes;

    // Might be an API error or a login page instead of the file.
    let payload = null;
    try {
      payload = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      payload = null;
    }

    if (
      payload &&
      typeof payload === 'object' &&
      payload.success === false &&
      payload.error &&
      typeof payload.error.code === 'number'
    ) {
      const error = new DsmApiError(payload.error.code, {
        api: 'SYNO.FileStation.Download',
        method: 'download',
      });
      if (error.isSessionError && retry) {
        await this._refreshToken();
        return this.download(path, { retry: false });
      }
      throw error;
    }

    if (!response.ok || isHtml) {
      if (response.status === 401 || response.status === 403 || isHtml || response.redirected) {
        throw new DsmSessionError();
      }
      throw new DsmApiError(0, {
        api: 'SYNO.FileStation.Download',
        method: 'download',
        message: `Download failed (HTTP ${response.status}).`,
      });
    }

    // A JSON file served with a JSON content type instead of octet-stream:
    // it is file content, not an API envelope.
    return bytes;
  }

  /**
   * Delete one file. `delete` is the blocking variant, so the file is gone (or
   * in the shared folder's recycle bin) when this resolves.
   */
  async deleteFile(path) {
    try {
      await this._apiCall('SYNO.FileStation.Delete', 2, 'delete', { path: [path], recursive: false });
    } catch (error) {
      // 900 only says "failed to delete"; the reason is in the per-path error.
      const reason = error instanceof DsmApiError ? error.details[0]?.code : undefined;
      if (typeof reason !== 'number') throw error;
      throw new DsmApiError(reason, { api: 'SYNO.FileStation.Delete', method: 'delete' });
    }
  }

  /**
   * Rename one file within its folder. DSM never replaces an existing file: a
   * taken name fails with code 414.
   */
  async renameFile(path, name) {
    try {
      await this._apiCall('SYNO.FileStation.Rename', 2, 'rename', { path: [path], name: [name] });
    } catch (error) {
      // 1200 only says "failed to rename"; the reason is in the per-path error.
      const reason = error instanceof DsmApiError ? error.details[0]?.code : undefined;
      if (typeof reason !== 'number') throw error;
      throw new DsmApiError(reason, { api: 'SYNO.FileStation.Rename', method: 'rename' });
    }
  }

  /**
   * Overwrite (or create) a file by uploading new bytes into its folder.
   * Parameters are sent before the file part, as File Station requires the
   * file content to be the last multipart part.
   *
   * Resolves only when DSM confirms the write. With `overwrite: false` an
   * existing file is left alone and the call fails with code 414 or 1805.
   *
   * @param {{
   *   folder: string,
   *   filename: string,
   *   bytes: Uint8Array,
   *   overwrite?: boolean,
   *   createParents?: boolean,
   *   mtime?: number,
   *   crtime?: number
   * }} options
   */
  async upload(options, { retry = true } = {}) {
    const {
      folder,
      filename,
      bytes,
      overwrite = true,
      createParents = false,
      mtime,
      crtime,
    } = options;

    if (typeof folder !== 'string' || !folder.startsWith('/')) {
      throw new DsmApiError(418, { api: 'SYNO.FileStation.Upload', method: 'upload' });
    }
    if (typeof filename !== 'string' || !filename || filename.includes('/')) {
      throw new DsmApiError(419, { api: 'SYNO.FileStation.Upload', method: 'upload' });
    }
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const token = await this.getToken();

    // api, version, method and all other text fields must come before the
    // file part, and the file part must be last.
    const form = new FormData();
    form.append('api', 'SYNO.FileStation.Upload');
    form.append('version', '2');
    form.append('method', 'upload');
    form.append('path', folder);
    form.append('create_parents', createParents ? 'true' : 'false');
    // DSM reads overwrite=false as "skip, but report success". Leaving it out
    // makes an existing file an error instead.
    if (overwrite) form.append('overwrite', 'true');
    if (mtime !== undefined) form.append('mtime', String(mtime));
    if (crtime !== undefined) form.append('crtime', String(crtime));
    form.append('file', new Blob([data], { type: 'application/octet-stream' }), filename);

    let response;
    try {
      response = await this.fetchImpl(
        `${this.entryUrl}?SynoToken=${encodeURIComponent(token)}`,
        {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: {
            Accept: 'application/json',
            'X-SYNO-TOKEN': token,
          },
          body: form,
        },
      );
    } catch {
      throw new DsmConnectionError('Could not upload the file. Check your connection to DSM and try again.');
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    let text = '';
    try {
      text = await response.text();
    } catch {
      throw new DsmConnectionError('The upload was interrupted before the NAS replied. Check the file status before trying again.');
    }

    let payload = null;
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = null;
      }
    }

    if (payload && typeof payload === 'object' && payload.success === false) {
      const code = typeof payload.error?.code === 'number' ? payload.error.code : 100;
      const error = new DsmApiError(code, { api: 'SYNO.FileStation.Upload', method: 'upload' });
      if (error.isSessionError && retry) {
        await this._refreshToken();
        return this.upload(options, { retry: false });
      }
      throw error;
    }

    if (
      payload === null &&
      (response.status === 401 ||
        response.status === 403 ||
        contentType.includes('text/html') ||
        response.redirected)
    ) {
      throw new DsmSessionError();
    }

    if (!response.ok) {
      throw new DsmApiError(0, {
        api: 'SYNO.FileStation.Upload',
        method: 'upload',
        message: `Upload failed (HTTP ${response.status}).`,
      });
    }

    if (payload?.success !== true) {
      // Never report a save as done without an explicit success envelope.
      throw new DsmApiError(0, {
        api: 'SYNO.FileStation.Upload',
        method: 'upload',
        message: 'The NAS returned an unexpected response while saving the file.',
      });
    }

    if (payload.data?.blSkip === true) {
      throw new DsmApiError(414, { api: 'SYNO.FileStation.Upload', method: 'upload' });
    }

    return payload.data ?? {};
  }
}
