import {
  FileStationClient,
  DsmApiError,
  DsmSessionError,
  DsmConnectionError,
} from './api.js';
import {
  analyzeBytes,
  encodeText,
  formatBytes,
  encodingLabel,
  eolLabel,
  SIZE_CONFIRM_THRESHOLD,
} from './encoding.js';
import {
  dirname,
  basename,
  breadcrumbs,
  isRootPath,
  PathError,
} from './paths.js';
import {
  detectProfile,
  highlight,
  isProfileId,
  profileLabel,
  MAX_HIGHLIGHT_LENGTH,
} from './syntax.js';

const ICON_FOLDER =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M3 6.2A2.2 2.2 0 0 1 5.2 4h4.1c.6 0 1.2.25 1.65.7L12.2 6h6.6A2.2 2.2 0 0 1 21 8.2v9.6a2.2 2.2 0 0 1-2.2 2.2H5.2A2.2 2.2 0 0 1 3 17.8V6.2Z"/></svg>';
const ICON_FILE =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 3.5h7l4.5 4.5v12a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 5 20V5a1.5 1.5 0 0 1 1.5-1.5Z"/><path d="M13.5 3.5V8H18"/><path d="M8.5 13h7M8.5 16.5h4.5"/></svg>';

const $ = (id) => document.getElementById(id);

const els = {
  shell: $('app-shell'),
  connectionStatus: $('connection-status'),
  connectionLabel: $('connection-label'),
  themeSelect: $('theme-select'),
  browserUp: $('browser-up'),
  browserRefresh: $('browser-refresh'),
  browserFilter: $('browser-filter'),
  breadcrumbs: $('breadcrumbs'),
  browserLoading: $('browser-loading'),
  browserError: $('browser-error'),
  browserEmpty: $('browser-empty'),
  fileList: $('file-list'),
  browserCount: $('browser-count'),
  editorEmpty: $('editor-empty'),
  editorLoading: $('editor-loading'),
  editorLoadingLabel: $('editor-loading-label'),
  editorDoc: $('editor-doc'),
  fileName: $('file-name'),
  filePath: $('file-path'),
  reloadButton: $('reload-button'),
  saveButton: $('save-button'),
  fileSize: $('file-size'),
  fileModified: $('file-modified'),
  fileEncoding: $('file-encoding'),
  fileEol: $('file-eol'),
  fileProfile: $('file-profile'),
  profileSelect: $('profile-select'),
  binaryPanel: $('binary-panel'),
  binaryReason: $('binary-reason'),
  textPanel: $('text-panel'),
  highlight: $('editor-highlight'),
  highlightContent: $('editor-highlight-content'),
  textarea: $('editor-textarea'),
  docStatus: $('doc-status'),
  cursorPos: $('cursor-pos'),
  modalBackdrop: $('modal-backdrop'),
  modal: $('modal'),
  modalTitle: $('modal-title'),
  modalBody: $('modal-body'),
  modalActions: $('modal-actions'),
  sessionOverlay: $('session-overlay'),
  sessionTitle: $('session-title'),
  sessionMessage: $('session-message'),
  sessionRetry: $('session-retry'),
  toasts: $('toasts'),
};

const state = {
  client: new FileStationClient(),
  currentDir: null, // null = virtual root that lists shared folders
  viewingShares: true,
  entries: [],
  visibleEntries: [],
  listLoading: true,
  listError: null,
  listRequestId: 0,
  filter: '',
  doc: null,
  opening: false,
  saving: false,
  profileMode: 'auto',
};

let activeModal = null;
let sessionPreviousFocus = null;
let highlightFrame = 0;

const HOST_MESSAGE_PREFIX = 'simpletexteditor:';
let lastHostState = '';

/* ------------------------------------------------------------ Small utils */

function toLf(text) {
  return String(text).replace(/\r\n?/g, '\n');
}

function numOrNull(value) {
  if (value === undefined || value === null || value === '') return null;
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) ? number : null;
}

function isConnectionError(error) {
  return error instanceof DsmConnectionError;
}

function friendlyError(error) {
  if (error instanceof DsmApiError) {
    return error.code > 0 ? `${error.message} (error ${error.code})` : error.message;
  }
  if (error instanceof PathError) return error.message;
  if (error instanceof DsmSessionError || error instanceof DsmConnectionError) return error.message;
  return error && typeof error.message === 'string' && error.message ? error.message : 'Something went wrong.';
}

function formatDateTime(mtimeSeconds) {
  const date = new Date(mtimeSeconds * 1000);
  if (Number.isNaN(date.getTime())) return 'Unknown';
  try {
    return new Intl.DateTimeFormat(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  } catch {
    return date.toLocaleString();
  }
}

function setConnection(stateName, label) {
  els.connectionStatus.dataset.state = stateName;
  els.connectionLabel.textContent = label;
  els.connectionStatus.title = label;
}

function markConnected() {
  if (els.sessionOverlay.hidden) setConnection('connected', 'Connected');
}

/* ------------------------------------------------------------ DSM host bridge */

function isEmbeddedHost() {
  return Boolean(window.parent && window.parent !== window);
}

function postToHost(message) {
  if (!isEmbeddedHost()) return;
  try {
    window.parent.postMessage(message, window.location.origin);
  } catch {
    /* The standalone page keeps working even if postMessage is blocked. */
  }
}

function notifyHostState(dirty) {
  if (!isEmbeddedHost()) return;
  const title = document.title || 'TextEditor';
  const key = `${dirty ? 'dirty' : 'clean'}|${title}`;
  if (key === lastHostState) return;
  lastHostState = key;
  postToHost({ type: `${HOST_MESSAGE_PREFIX}state`, dirty: Boolean(dirty), title });
}

/* ---------------------------------------------------------------- Theme UI */

const THEME_STORAGE_KEY = 'simpletexteditor.theme';
const THEME_MODES = new Set(['auto', 'light', 'dark']);

function readThemeMode() {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (THEME_MODES.has(stored)) return stored;
  } catch {
    /* localStorage may be blocked; fall back to Auto */
  }
  return 'auto';
}

function prefersDarkScheme() {
  try {
    return Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  } catch {
    return false;
  }
}

function applyThemeMode(mode) {
  const normalized = THEME_MODES.has(mode) ? mode : 'auto';
  const resolved = normalized === 'dark' || (normalized === 'auto' && prefersDarkScheme()) ? 'dark' : 'light';
  document.documentElement.dataset.theme = resolved;
  document.documentElement.dataset.themeMode = normalized;
  if (els.themeSelect) els.themeSelect.value = normalized;
}

function initTheme() {
  applyThemeMode(readThemeMode());
  els.themeSelect.addEventListener('change', () => {
    const next = THEME_MODES.has(els.themeSelect.value) ? els.themeSelect.value : 'auto';
    applyThemeMode(next);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      /* ignore storage failures */
    }
  });

  if (!window.matchMedia) return;
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  const onSchemeChange = () => {
    if (document.documentElement.dataset.themeMode === 'auto') applyThemeMode('auto');
  };
  if (typeof media.addEventListener === 'function') media.addEventListener('change', onSchemeChange);
  else if (typeof media.addListener === 'function') media.addListener(onSchemeChange);
}

/* -------------------------------------------------------------- Session UI */

function hideSessionOverlay() {
  els.sessionOverlay.hidden = true;
  els.shell.inert = false;
  const target = sessionPreviousFocus;
  sessionPreviousFocus = null;
  if (target && target.isConnected && !target.disabled) {
    try {
      target.focus();
    } catch {
      /* ignore focus failures */
    }
  }
}

function showSessionOverlay(message, { title = 'DSM session required' } = {}) {
  if (activeModal) closeModal(activeModal.dismissValue);
  if (els.sessionOverlay.hidden) {
    sessionPreviousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }
  els.sessionTitle.textContent = title;
  els.sessionMessage.textContent = message || 'Your DSM session is no longer available.';
  els.sessionOverlay.hidden = false;
  els.shell.inert = true;
  if (document.activeElement !== els.sessionRetry) {
    try {
      els.sessionRetry.focus();
    } catch {
      /* ignore focus failures */
    }
  }
}

function handleSessionError(error) {
  if (error && (error instanceof DsmSessionError || error.isSessionError === true)) {
    setConnection('error', 'Session expired');
    showSessionOverlay(error.message, {
      title: error instanceof DsmSessionError ? 'DSM session required' : 'DSM session expired',
    });
    return true;
  }
  return false;
}

/* ------------------------------------------------------------------ Toasts */

function showToast(message, type = 'info', timeout = null) {
  const toast = document.createElement('div');
  toast.className = `toast is-${type}`;
  toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
  const text = document.createElement('span');
  text.className = 'toast-message';
  text.textContent = message;
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'toast-close';
  close.setAttribute('aria-label', 'Dismiss notification');
  close.textContent = '×';
  const remove = () => {
    if (toast.isConnected) toast.remove();
  };
  close.addEventListener('click', remove);
  toast.append(text, close);
  els.toasts.append(toast);
  while (els.toasts.children.length > 4) {
    els.toasts.firstElementChild.remove();
  }
  const lifetime = timeout === null ? (type === 'error' ? 9000 : 4000) : timeout;
  if (lifetime > 0) setTimeout(remove, lifetime);
  return toast;
}

/* ----------------------------------------------------------------- Modals */

function closeModal(value) {
  const modal = activeModal;
  if (!modal) return;
  activeModal = null;
  document.removeEventListener('keydown', modal.keydownHandler, true);
  els.modalBackdrop.hidden = true;
  els.modalTitle.textContent = '';
  els.modalBody.replaceChildren();
  els.modalActions.replaceChildren();
  // Keep the page behind a modal out of the tab order and accessibility tree.
  els.shell.inert = !els.sessionOverlay.hidden;
  if (modal.previousFocus && modal.previousFocus.isConnected) {
    try {
      modal.previousFocus.focus();
    } catch {
      /* ignore focus failures */
    }
  }
  modal.resolve(value);
}

/**
 * Show an in-page modal dialog and resolve with the chosen action's value.
 * Body paragraphs are created with textContent, so file names and API
 * messages are never interpreted as HTML.
 */
function showModal({ title, body = [], actions = [], initialFocus = null, dismissValue = null }) {
  if (activeModal) closeModal(activeModal.dismissValue);

  els.modalTitle.textContent = title;
  els.modalBody.replaceChildren();
  const paragraphs = Array.isArray(body) ? body : [body];
  for (const item of paragraphs) {
    if (item instanceof Node) {
      els.modalBody.append(item);
      continue;
    }
    const p = document.createElement('p');
    p.textContent = String(item);
    els.modalBody.append(p);
  }

  els.modalActions.replaceChildren();
  const buttons = new Map();
  for (const action of actions) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className =
      'btn' +
      (action.variant === 'primary' ? ' btn-primary' : action.variant === 'danger' ? ' btn-danger' : '');
    button.id = `modal-action-${action.id}`;
    button.textContent = action.label;
    button.addEventListener('click', () => closeModal(action.value));
    buttons.set(action.id, button);
    els.modalActions.append(button);
  }

  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const record = {
    resolve: null,
    dismissValue,
    previousFocus,
    keydownHandler: null,
  };
  const promise = new Promise((resolve) => {
    record.resolve = resolve;
  });

  record.keydownHandler = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeModal(dismissValue);
      return;
    }
    if (event.key !== 'Tab') return;
    const focusables = Array.from(
      els.modal.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'),
    ).filter((element) => !element.disabled);
    if (focusables.length === 0) {
      event.preventDefault();
      els.modal.focus();
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    if (event.shiftKey) {
      if (active === first || !els.modal.contains(active)) {
        event.preventDefault();
        last.focus();
      }
    } else if (active === last || !els.modal.contains(active)) {
      event.preventDefault();
      first.focus();
    }
  };

  activeModal = record;
  els.modalBackdrop.hidden = false;
  els.shell.inert = true;
  document.addEventListener('keydown', record.keydownHandler, true);
  const focusTarget = (initialFocus && buttons.get(initialFocus)) || buttons.values().next().value || els.modal;
  try {
    focusTarget.focus();
  } catch {
    /* ignore focus failures */
  }
  return promise;
}

/* ------------------------------------------------------------ Browser view */

function sortEntries(entries) {
  return [...entries].sort((a, b) => {
    const aDir = a && a.isdir ? 0 : 1;
    const bDir = b && b.isdir ? 0 : 1;
    if (aDir !== bDir) return aDir - bDir;
    return String(a?.name ?? '').localeCompare(String(b?.name ?? ''), undefined, {
      numeric: true,
      sensitivity: 'base',
    });
  });
}

function renderBreadcrumbs() {
  const fragment = document.createDocumentFragment();

  const addButton = (label, path, title) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'crumb';
    button.textContent = label;
    if (title) button.title = title;
    button.addEventListener('click', () => {
      if (!state.listLoading) loadDir(path);
    });
    fragment.append(button);
  };

  const addSeparator = () => {
    const sep = document.createElement('span');
    sep.className = 'crumb-sep';
    sep.setAttribute('aria-hidden', 'true');
    sep.textContent = '›';
    fragment.append(sep);
  };

  const addCurrent = (label, title) => {
    const span = document.createElement('span');
    span.className = 'crumb is-current';
    span.setAttribute('aria-current', 'page');
    span.textContent = label;
    if (title) span.title = title;
    fragment.append(span);
  };

  if (state.viewingShares) {
    addCurrent('Shared folders');
  } else {
    addButton('Shared folders', null, 'All shared folders');
    const crumbs = breadcrumbs(state.currentDir);
    crumbs.forEach((crumb, index) => {
      addSeparator();
      if (index === crumbs.length - 1) addCurrent(crumb.name, crumb.path);
      else addButton(crumb.name, crumb.path, crumb.path);
    });
  }

  els.breadcrumbs.replaceChildren(fragment);
}

function renderBrowserError() {
  els.browserError.replaceChildren();
  const message = document.createElement('p');
  message.textContent = state.listError || 'Could not load this folder.';
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.className = 'btn btn-small';
  retry.textContent = 'Retry';
  retry.addEventListener('click', () => {
    if (!state.listLoading) loadDir(state.currentDir, { clearFilter: false });
  });
  els.browserError.append(message, retry);
}

function buildEntryElement(entry, index) {
  const docOpen = state.doc && !entry.isdir && state.doc.path === entry.path;
  const li = document.createElement('li');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `entry${docOpen ? ' is-open' : ''}`;
  button.dataset.index = String(index);
  button.dataset.type = entry.isdir ? 'dir' : 'file';
  button.dataset.path = entry.path || '';
  button.dataset.name = entry.name || '';
  button.title = entry.path || entry.name || '';
  if (docOpen) button.setAttribute('aria-current', 'true');

  const icon = document.createElement('span');
  icon.className = 'entry-icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.innerHTML = entry.isdir ? ICON_FOLDER : ICON_FILE;

  const name = document.createElement('span');
  name.className = 'entry-name';
  name.textContent = entry.name || entry.path || '(unnamed)';

  const meta = document.createElement('span');
  meta.className = 'entry-meta';
  const size = numOrNull(entry.additional?.size);
  meta.textContent = entry.isdir || size === null ? '' : formatBytes(size);

  button.append(icon, name, meta);
  li.append(button);
  return li;
}

function renderBrowser() {
  renderBreadcrumbs();
  els.browserUp.disabled = state.listLoading || state.viewingShares;
  els.browserRefresh.disabled = state.listLoading;
  els.browserFilter.disabled = state.listLoading;

  els.browserLoading.hidden = !state.listLoading;
  els.browserError.hidden = true;
  els.browserEmpty.hidden = true;
  els.fileList.hidden = true;
  state.visibleEntries = [];

  if (state.listLoading) {
    els.browserCount.textContent = '';
    return;
  }

  if (state.listError) {
    renderBrowserError();
    els.browserError.hidden = false;
    els.browserCount.textContent = '';
    return;
  }

  const sorted = sortEntries(state.entries);
  const filter = state.filter.trim().toLowerCase();
  const visible = filter
    ? sorted.filter((entry) => String(entry.name ?? '').toLowerCase().includes(filter))
    : sorted;
  state.visibleEntries = visible;

  const total = sorted.length;
  const noun = state.viewingShares ? 'shared folder' : 'item';
  if (total === 0) {
    els.browserCount.textContent = `0 ${noun}s`;
  } else if (visible.length === total) {
    els.browserCount.textContent = `${total} ${noun}${total === 1 ? '' : 's'}`;
  } else {
    els.browserCount.textContent = `${visible.length} of ${total} items`;
  }

  if (visible.length === 0) {
    els.browserEmpty.hidden = false;
    if (total === 0) {
      els.browserEmpty.textContent = state.viewingShares
        ? 'No shared folders are visible to this account.'
        : 'This folder is empty.';
    } else {
      els.browserEmpty.textContent = `No files match “${state.filter.trim()}”.`;
    }
    return;
  }

  const fragment = document.createDocumentFragment();
  visible.forEach((entry, index) => fragment.append(buildEntryElement(entry, index)));
  els.fileList.replaceChildren(fragment);
  els.fileList.hidden = false;
}

async function loadDir(path, { clearFilter = true } = {}) {
  const sharesRoot = isRootPath(path);
  const requestId = ++state.listRequestId;
  // Point the breadcrumbs and Retry/Refresh at the requested folder right
  // away, so a failed navigation retries the folder the user asked for.
  state.viewingShares = sharesRoot;
  state.currentDir = sharesRoot ? null : path;
  state.listLoading = true;
  state.listError = null;
  if (clearFilter) {
    state.filter = '';
    els.browserFilter.value = '';
  }
  renderBrowser();

  try {
    const entries = sharesRoot ? await state.client.listShares() : await state.client.listFolder(path);
    if (requestId !== state.listRequestId) return false;
    const list = Array.isArray(entries) ? entries : [];
    // Shared folders are always folders, even if a DSM version omits isdir.
    state.entries = sharesRoot ? list.map((entry) => ({ ...entry, isdir: true })) : list;
    state.listLoading = false;
    renderBrowser();
    markConnected();
    return true;
  } catch (error) {
    if (requestId !== state.listRequestId) return false;
    state.listLoading = false;
    if (handleSessionError(error)) {
      renderBrowser();
      return false;
    }
    if (isConnectionError(error)) setConnection('offline', 'Offline');
    state.listError = friendlyError(error);
    renderBrowser();
    return false;
  }
}

/* -------------------------------------------------------------- Editor UI */

function setEditorView(view, label = '') {
  els.editorEmpty.hidden = view !== 'empty';
  els.editorLoading.hidden = view !== 'loading';
  els.editorDoc.hidden = view !== 'doc';
  if (view === 'loading') els.editorLoadingLabel.textContent = label || 'Opening…';
}

function isDirty() {
  return Boolean(
    state.doc && state.doc.kind === 'text' && els.textarea.value !== state.doc.originalText,
  );
}

function cursorPositionLabel() {
  const value = els.textarea.value;
  const pos = Math.min(Math.max(els.textarea.selectionStart ?? 0, 0), value.length);
  let line = 1;
  let lineStart = 0;
  for (let i = 0; i < pos; i += 1) {
    if (value.charCodeAt(i) === 10) {
      line += 1;
      lineStart = i + 1;
    }
  }
  return `Ln ${line}, Col ${pos - lineStart + 1}`;
}

function updateCursorPos() {
  if (!state.doc || state.doc.kind !== 'text') return;
  els.cursorPos.textContent = cursorPositionLabel();
}

function currentProfile(doc, text) {
  if (state.profileMode !== 'auto') return state.profileMode;
  return detectProfile(doc?.name || '', text);
}

function updateProfileMeta(profile) {
  const doc = state.doc;
  if (!doc || doc.kind !== 'text') {
    els.fileProfile.hidden = true;
    return;
  }
  const auto = state.profileMode === 'auto';
  els.fileProfile.hidden = false;
  els.fileProfile.textContent = auto ? `${profileLabel(profile)} (auto)` : profileLabel(profile);
  els.fileProfile.title = auto
    ? 'Syntax profile detected from the file name and content'
    : 'Syntax profile selected manually';
}

function syncHighlightScroll() {
  if (!state.doc || state.doc.kind !== 'text') return;
  const x = els.textarea.scrollLeft;
  const y = els.textarea.scrollTop;
  els.highlightContent.style.transform = `translate(${-x}px, ${-y}px)`;
}

function renderHighlightNow() {
  const doc = state.doc;
  if (!doc || doc.kind !== 'text' || els.textPanel.hidden) return;
  const text = els.textarea.value;
  const profile = currentProfile(doc, text);
  updateProfileMeta(profile);
  const canHighlight = profile !== 'text' && text.length <= MAX_HIGHLIGHT_LENGTH;
  els.textPanel.classList.toggle('is-highlighted', canHighlight);
  els.highlight.hidden = !canHighlight;
  if (!canHighlight) {
    if (els.highlightContent.textContent) els.highlightContent.textContent = '';
    return;
  }
  // highlight() escapes every character of file content and only emits our
  // own span.tok-* markup, so setting innerHTML here cannot inject markup.
  // The trailing newline reserves the last (empty) line so scrolling matches
  // the textarea's content height.
  els.highlightContent.innerHTML = `${highlight(text, profile)}\n`;
  syncHighlightScroll();
}

function scheduleHighlight() {
  if (highlightFrame) return;
  highlightFrame = window.requestAnimationFrame(() => {
    highlightFrame = 0;
    renderHighlightNow();
  });
}

function updateDocControls() {
  const doc = state.doc;
  if (!doc) {
    document.title = 'TextEditor';
    notifyHostState(false);
    return;
  }
  const textMode = doc.kind === 'text';
  const dirty = isDirty();

  els.saveButton.hidden = !textMode;
  els.saveButton.disabled = !textMode || !dirty || state.saving || state.opening;
  els.reloadButton.disabled = state.saving || state.opening;
  els.profileSelect.disabled = !textMode || state.opening;

  let status;
  let statusClass = 'doc-status';
  if (!textMode) {
    status = 'Binary file — cannot be edited';
  } else if (state.saving) {
    status = 'Saving…';
    statusClass += ' is-saving';
  } else if (dirty) {
    status = 'Unsaved changes';
    statusClass += ' is-dirty';
  } else {
    status = 'All changes saved';
    statusClass += ' is-saved';
  }
  els.docStatus.textContent = status;
  els.docStatus.className = statusClass;
  els.cursorPos.textContent = textMode ? cursorPositionLabel() : '';
  document.title = `${dirty ? '● ' : ''}${doc.name} — TextEditor`;
  notifyHostState(dirty || state.saving);
}

function renderDocMeta() {
  const doc = state.doc;
  if (!doc) return;
  els.fileName.textContent = doc.name;
  els.fileName.title = doc.name;
  els.filePath.textContent = doc.path;
  els.filePath.title = doc.path;
  els.fileSize.textContent = formatBytes(doc.size);
  if (doc.mtime !== null) {
    els.fileModified.textContent = `Modified ${formatDateTime(doc.mtime)}`;
    els.fileModified.title = new Date(doc.mtime * 1000).toLocaleString();
  } else {
    els.fileModified.textContent = 'Modified time unknown';
    els.fileModified.title = '';
  }
  if (doc.kind === 'text') {
    els.fileEncoding.textContent = encodingLabel(doc.encoding, doc.bom);
    els.fileEncoding.hidden = false;
    els.fileEol.textContent = eolLabel(doc.eol);
    els.fileEol.hidden = false;
  } else {
    els.fileEncoding.textContent = 'Binary';
    els.fileEncoding.hidden = false;
    els.fileEol.hidden = true;
    els.fileEol.textContent = '';
    els.fileProfile.hidden = true;
  }
}

function renderDoc() {
  const doc = state.doc;
  if (!doc) return;
  renderDocMeta();

  if (doc.kind === 'text') {
    els.binaryPanel.hidden = true;
    els.textPanel.hidden = false;
    els.binaryReason.textContent = '';
    els.textarea.disabled = false;
    els.textarea.value = doc.originalText;
    els.textarea.setSelectionRange(0, 0);
    els.textarea.scrollTop = 0;
    els.textarea.scrollLeft = 0;
    els.profileSelect.value = state.profileMode;
    renderHighlightNow();
  } else {
    els.textPanel.hidden = true;
    els.binaryPanel.hidden = false;
    els.binaryReason.textContent = doc.binaryMessage || 'This file is not text.';
    els.textarea.value = '';
    els.textarea.disabled = true;
    els.profileSelect.value = 'auto';
    els.textPanel.classList.remove('is-highlighted');
    els.highlight.hidden = true;
    els.highlightContent.textContent = '';
    els.fileProfile.hidden = true;
  }
  updateDocControls();
}

function restoreEditorAfterOpening() {
  if (state.opening) return;
  if (state.doc) {
    setEditorView('doc');
    updateDocControls();
  } else {
    setEditorView('empty');
  }
  renderBrowser();
}

/* -------------------------------------------------------------- Dialogs */

function confirmLargeFile(name, size) {
  return showModal({
    title: 'Open large file?',
    body: [
      `"${name}" is ${formatBytes(size)} (${size.toLocaleString()} bytes).`,
      'Opening files of 1 MB or larger can take a while and use more memory. Do you want to open it anyway?',
    ],
    actions: [
      { id: 'cancel', label: 'Cancel', value: false },
      { id: 'open', label: 'Open anyway', variant: 'primary', value: true },
    ],
    initialFocus: 'cancel',
    dismissValue: false,
  });
}

function confirmDiscardFor(newName) {
  if (!isDirty()) return Promise.resolve(true);
  return showModal({
    title: 'Discard unsaved changes?',
    body: [
      `You have unsaved changes in "${state.doc.name}".`,
      `Opening "${newName}" will discard them.`,
    ],
    actions: [
      { id: 'cancel', label: 'Cancel', value: false },
      { id: 'discard', label: 'Discard changes', variant: 'danger', value: true },
    ],
    initialFocus: 'cancel',
    dismissValue: false,
  });
}

async function requestHostClose() {
  if (state.saving) return;
  if (!isDirty()) {
    postToHost({ type: `${HOST_MESSAGE_PREFIX}close-confirmed` });
    return;
  }
  // Don't stack a second dialog on top of an open conflict/save dialog.
  if (activeModal) return;

  const choice = await showModal({
    title: 'Unsaved changes',
    body: [
      `"${state.doc.name}" has unsaved changes.`,
      'Save them before closing TextEditor, or close the window and discard them.',
    ],
    actions: [
      { id: 'cancel', label: 'Cancel', value: 'cancel' },
      { id: 'discard', label: 'Close without saving', variant: 'danger', value: 'discard' },
      { id: 'save', label: 'Save & close', variant: 'primary', value: 'save' },
    ],
    initialFocus: 'save',
    dismissValue: 'cancel',
  });
  if (choice === 'discard') {
    postToHost({ type: `${HOST_MESSAGE_PREFIX}close-confirmed` });
    return;
  }
  if (choice !== 'save') return;
  const saved = await saveDoc();
  if (saved && !isDirty()) {
    postToHost({ type: `${HOST_MESSAGE_PREFIX}close-confirmed` });
  }
}

function showSaveError(doc, message) {
  return showModal({
    title: "Couldn't save file",
    body: [`"${doc.name}" was not saved.`, message],
    actions: [{ id: 'ok', label: 'OK', variant: 'primary', value: true }],
    initialFocus: 'ok',
    dismissValue: true,
  });
}

/* ----------------------------------------------------------- Open / Save */

async function openFile(
  path,
  { skipDirtyConfirm = false, preInfo = null, preserveProfile = false } = {},
) {
  if (state.opening || state.saving) return false;
  const previousDocPath = state.doc ? state.doc.path : null;
  state.opening = true;
  // Reflect the pending open right away so Save/Reload cannot race with it.
  updateDocControls();
  try {
    let info = preInfo;
    if (!info) {
      try {
        info = await state.client.getInfo(path);
      } catch (error) {
        if (!handleSessionError(error)) {
          if (isConnectionError(error)) setConnection('offline', 'Offline');
          showToast(`Couldn't open "${basename(path)}": ${friendlyError(error)}`, 'error');
        }
        return false;
      }
    }
    markConnected();

    if (info.isdir) {
      showToast(`"${info.name || basename(path)}" is a folder, not a file.`, 'error');
      return false;
    }

    const name = info.name || basename(path);

    if (!skipDirtyConfirm) {
      const discard = await confirmDiscardFor(name);
      if (!discard) return false;
    }

    const statSize = numOrNull(info.additional?.size);
    if (statSize !== null && statSize >= SIZE_CONFIRM_THRESHOLD) {
      const confirmed = await confirmLargeFile(name, statSize);
      if (!confirmed) return false;
    }

    setEditorView('loading', `Opening ${name}…`);
    let bytes;
    try {
      bytes = await state.client.download(path);
    } catch (error) {
      if (!handleSessionError(error)) {
        if (isConnectionError(error)) setConnection('offline', 'Offline');
        showToast(`Couldn't open "${name}": ${friendlyError(error)}`, 'error');
      }
      return false;
    }
    markConnected();

    if (statSize === null && bytes.length >= SIZE_CONFIRM_THRESHOLD) {
      const confirmed = await confirmLargeFile(name, bytes.length);
      if (!confirmed) return false;
    }

    const analysis = analyzeBytes(bytes);
    const doc = {
      path,
      name,
      kind: analysis.kind,
      size: bytes.length,
      mtime: numOrNull(info.additional?.time?.mtime),
      info,
    };
    if (analysis.kind === 'text') {
      doc.encoding = analysis.encoding;
      doc.bom = analysis.bom;
      doc.eol = analysis.eol;
      // HTML textareas expose line endings as LF; remember the original EOL
      // separately so saving can restore CRLF / CR files exactly.
      doc.originalText = toLf(analysis.text);
    } else {
      doc.binaryReason = analysis.reason;
      doc.binaryMessage = analysis.message;
    }

    // Auto-detect the syntax profile for each newly opened file. Reloading the
    // same file keeps a manual profile choice.
    if (analysis.kind !== 'text' || !preserveProfile || previousDocPath !== path) {
      state.profileMode = 'auto';
    }

    state.doc = doc;
    renderDoc();
    setEditorView('doc');
    renderBrowser();
    return true;
  } finally {
    state.opening = false;
    restoreEditorAfterOpening();
  }
}

async function saveDoc() {
  const doc = state.doc;
  if (!doc || doc.kind !== 'text' || state.saving || state.opening || !isDirty()) return false;

  state.saving = true;
  updateDocControls();

  try {
    // 1. Check that the file on the NAS was not changed by someone else
    //    since it was opened (mtime and/or size differ).
    let current;
    try {
      current = await state.client.getInfo(doc.path);
    } catch (error) {
      if (handleSessionError(error)) return false;
      if (isConnectionError(error)) setConnection('offline', 'Offline');
      await showSaveError(doc, friendlyError(error));
      return false;
    }
    markConnected();

    if (current.isdir) {
      await showSaveError(doc, 'That path is now a folder, so it cannot be saved as a file.');
      return false;
    }

    const currentSize = numOrNull(current.additional?.size);
    const currentMtime = numOrNull(current.additional?.time?.mtime);
    const sizeChanged = currentSize !== null && currentSize !== doc.size;
    const mtimeChanged = doc.mtime !== null && currentMtime !== null && currentMtime !== doc.mtime;

    if (sizeChanged || mtimeChanged) {
      const choice = await showModal({
        title: 'File changed on the NAS',
        body: [
          `"${doc.name}" was modified on the NAS since you opened it.`,
          'Overwrite the newer version with your changes, or reload the file from the NAS and discard your edits?',
        ],
        actions: [
          { id: 'cancel', label: 'Cancel', value: 'cancel' },
          { id: 'reload', label: 'Reload from disk', value: 'reload' },
          { id: 'overwrite', label: 'Overwrite anyway', variant: 'danger', value: 'overwrite' },
        ],
        initialFocus: 'cancel',
        dismissValue: 'cancel',
      });
      if (choice === 'reload') {
        state.saving = false;
        updateDocControls();
        await openFile(doc.path, { skipDirtyConfirm: true, preserveProfile: true });
        return false;
      }
      if (choice !== 'overwrite') return false;
    }

    // 2. Encode with the original encoding, BOM and line endings, then
    //    overwrite the file through File Station Upload.
    const text = els.textarea.value;
    const bytes = encodeText(text, {
      encoding: doc.encoding,
      bom: doc.bom,
      eol: doc.eol,
    });
    const folder = dirname(doc.path);
    const filename = basename(doc.path);

    try {
      await state.client.upload({
        folder,
        filename,
        bytes,
        overwrite: true,
        createParents: false,
      });
    } catch (error) {
      if (handleSessionError(error)) return false;
      if (isConnectionError(error)) setConnection('offline', 'Offline');
      await showSaveError(doc, friendlyError(error));
      return false;
    }
    markConnected();

    // 3. The upload succeeded. Refresh the metadata baseline (best effort);
    //    if the metadata request fails, only size-based conflict checks are
    //    possible on the next save.
    let updated = null;
    try {
      updated = await state.client.getInfo(doc.path);
    } catch {
      updated = null;
    }
    doc.originalText = text;
    doc.size = bytes.length;
    doc.mtime = null;
    if (updated && !updated.isdir) {
      const updatedSize = numOrNull(updated.additional?.size);
      const updatedMtime = numOrNull(updated.additional?.time?.mtime);
      if (updatedSize !== null) doc.size = updatedSize;
      if (updatedMtime !== null) doc.mtime = updatedMtime;
      doc.info = updated;
    }

    renderDocMeta();
    updateDocControls();
    showToast(`Saved ${doc.name}`, 'success');

    if (!state.viewingShares && state.currentDir === folder) {
      await loadDir(folder, { clearFilter: false });
    }
    return true;
  } catch (error) {
    if (handleSessionError(error)) return false;
    await showSaveError(doc, friendlyError(error));
    return false;
  } finally {
    state.saving = false;
    updateDocControls();
  }
}

async function reloadDoc() {
  const doc = state.doc;
  if (!doc || state.opening || state.saving) return;

  if (isDirty()) {
    const confirmed = await showModal({
      title: 'Discard unsaved changes?',
      body: [`Reloading "${doc.name}" from the NAS will discard your unsaved changes.`],
      actions: [
        { id: 'cancel', label: 'Cancel', value: false },
        { id: 'discard', label: 'Discard & reload', variant: 'danger', value: true },
      ],
      initialFocus: 'cancel',
      dismissValue: false,
    });
    if (!confirmed) return;
  }

  await openFile(doc.path, { skipDirtyConfirm: true, preserveProfile: true });
}

async function handleEntryClick(entry) {
  if (state.listLoading) return;
  if (!entry || !entry.path) return;
  if (entry.isdir) {
    await loadDir(entry.path);
    return;
  }
  if (state.doc && state.doc.path === entry.path) return;
  await openFile(entry.path);
}

/* --------------------------------------------------------------- Session */

async function retrySession() {
  if (els.sessionRetry.disabled) return;
  els.sessionRetry.disabled = true;
  setConnection('connecting', 'Connecting…');
  try {
    await state.client.getToken({ force: true });
    hideSessionOverlay();
    setConnection('connected', 'Connected');
    await loadDir(state.currentDir, { clearFilter: false });
    restoreEditorAfterOpening();
  } catch (error) {
    if (handleSessionError(error)) {
      /* overlay remains visible */
    } else if (isConnectionError(error)) {
      setConnection('offline', 'Offline');
      showSessionOverlay(error.message, { title: 'Cannot reach NAS' });
    } else {
      setConnection('error', 'Not connected');
      showSessionOverlay(friendlyError(error));
    }
  } finally {
    els.sessionRetry.disabled = false;
  }
}

async function boot() {
  setConnection('connecting', 'Connecting…');
  try {
    await state.client.getToken();
    hideSessionOverlay();
    setConnection('connected', 'Connected');
    await loadDir(null);
  } catch (error) {
    state.listLoading = false;
    renderBrowser();
    if (error instanceof DsmConnectionError) {
      setConnection('offline', 'Offline');
      showSessionOverlay(error.message, { title: 'Cannot reach NAS' });
    } else if (error instanceof DsmSessionError || error.isSessionError === true) {
      setConnection('error', 'Session expired');
      showSessionOverlay(error.message, { title: 'DSM session required' });
    } else {
      setConnection('error', 'Not connected');
      showSessionOverlay(friendlyError(error));
    }
  }
}

/* ---------------------------------------------------------------- Events */

function bindEvents() {
  els.browserUp.addEventListener('click', () => {
    if (state.listLoading || state.viewingShares || isRootPath(state.currentDir)) return;
    const parent = dirname(state.currentDir);
    loadDir(isRootPath(parent) ? null : parent);
  });

  els.browserRefresh.addEventListener('click', () => {
    if (!state.listLoading) loadDir(state.currentDir, { clearFilter: false });
  });

  els.browserFilter.addEventListener('input', () => {
    state.filter = els.browserFilter.value;
    renderBrowser();
  });

  els.fileList.addEventListener('click', (event) => {
    const button = event.target.closest('button.entry');
    if (!button || !els.fileList.contains(button)) return;
    const index = Number(button.dataset.index);
    const entry = state.visibleEntries[index];
    if (entry) handleEntryClick(entry);
  });

  els.textarea.addEventListener('input', () => {
    updateDocControls();
    scheduleHighlight();
  });
  els.textarea.addEventListener('scroll', syncHighlightScroll, { passive: true });
  els.textarea.addEventListener('keyup', updateCursorPos);
  els.textarea.addEventListener('mouseup', updateCursorPos);
  els.textarea.addEventListener('focus', updateCursorPos);

  els.profileSelect.addEventListener('change', () => {
    const next = els.profileSelect.value;
    state.profileMode = next === 'auto' || isProfileId(next) ? next : 'auto';
    renderHighlightNow();
  });

  els.saveButton.addEventListener('click', () => {
    saveDoc();
  });
  els.reloadButton.addEventListener('click', () => {
    reloadDoc();
  });
  els.sessionRetry.addEventListener('click', () => {
    retrySession();
  });

  els.modalBackdrop.addEventListener('mousedown', (event) => {
    if (activeModal && event.target === els.modalBackdrop) {
      closeModal(activeModal.dismissValue);
    }
  });

  document.addEventListener('keydown', (event) => {
    const key = String(event.key || '').toLowerCase();
    if (key === 's' && (event.metaKey || event.ctrlKey) && !event.altKey) {
      if (activeModal || !els.sessionOverlay.hidden) return;
      if (state.doc && state.doc.kind === 'text') {
        event.preventDefault();
        saveDoc();
      }
    }
  });

  window.addEventListener('beforeunload', (event) => {
    if (isDirty() || state.saving) {
      event.preventDefault();
      event.returnValue = '';
    }
  });

  // The optional DSM AppWindow wrapper asks before closing a dirty editor.
  window.addEventListener('message', (event) => {
    if (event.source !== window.parent || event.origin !== window.location.origin) return;
    if (!event.data || event.data.type !== `${HOST_MESSAGE_PREFIX}request-close`) return;
    requestHostClose();
  });
}

/* ----------------------------------------------------------------- Start */

function init() {
  initTheme();
  bindEvents();
  renderBrowser();
  setEditorView('empty');
  notifyHostState(false);
  boot();
}

init();
