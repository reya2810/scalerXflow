const UI_LANGUAGE_KEY = 'mn_ui_language';
const EDITOR_VIEW_KEY = 'mn_editor_view';
const VALID_EDITOR_VIEWS = new Set(['split', 'write', 'preview']);

/**
 * Retrieve persisted UI language code from localStorage.
 * @returns {string}
 */
export function getUiLanguage() {
  try {
    return window.localStorage.getItem(UI_LANGUAGE_KEY) || 'en';
  } catch {
    return 'en';
  }
}

/**
 * Persist UI language code to localStorage.
 * @param {string} code
 */
export function setUiLanguage(code) {
  try {
    window.localStorage.setItem(UI_LANGUAGE_KEY, code || 'en');
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

/**
 * Retrieve persisted default editor view mode ('split' | 'write' | 'preview').
 * @returns {'split' | 'write' | 'preview'}
 */
export function getEditorViewPref() {
  try {
    const value = window.localStorage.getItem(EDITOR_VIEW_KEY);
    return VALID_EDITOR_VIEWS.has(value) ? value : 'split';
  } catch {
    return 'split';
  }
}

/**
 * Persist default editor view mode to localStorage.
 * @param {string} mode
 */
export function setEditorViewPref(mode) {
  const safeMode = VALID_EDITOR_VIEWS.has(mode) ? mode : 'split';
  try {
    window.localStorage.setItem(EDITOR_VIEW_KEY, safeMode);
  } catch {
    // Ignore storage errors
  }
  return safeMode;
}

/**
 * Parse tags from array or comma-separated string into a clean array.
 * @param {string[] | string | null | undefined} rawTags
 * @returns {string[]}
 */
export function parseTags(rawTags) {
  if (Array.isArray(rawTags)) {
    return rawTags.map((tag) => String(tag).trim()).filter(Boolean);
  }
  if (typeof rawTags === 'string') {
    return rawTags
      .split(',')
      .map((tag) => tag.trim())
      .filter(Boolean);
  }
  return [];
}

/**
 * Normalize note payloads across backend field conventions.
 * @param {Record<string, any> | null | undefined} raw
 */
export function normalizeNote(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const slug = raw.share_slug ?? raw.shareSlug ?? raw.slug ?? null;
  const sharedFlag = raw.is_shared ?? raw.isShared ?? raw.shared;
  return {
    id: raw.id,
    title: raw.title ?? '',
    content: raw.content_md ?? raw.content ?? raw.markdown ?? raw.body ?? '',
    language: raw.language ?? raw.lang ?? 'en',
    tags: parseTags(raw.tags ?? raw.tag_list),
    is_shared: sharedFlag !== undefined ? Boolean(sharedFlag) : Boolean(slug),
    share_slug: slug,
    created_at: raw.created_at ?? raw.createdAt ?? null,
    updated_at: raw.updated_at ?? raw.updatedAt ?? raw.created_at ?? raw.createdAt ?? null,
  };
}

/**
 * Perform a JSON HTTP request and throw structured errors on non-2xx responses.
 * @param {string} url
 * @param {RequestInit} [options]
 */
async function apiRequest(url, options = {}) {
  const headers = {
    Accept: 'application/json',
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(options.headers || {}),
  };

  const response = await fetch(url, { ...options, headers });
  const contentType = response.headers.get('content-type') || '';
  const isJson = contentType.includes('application/json');
  const payload = isJson ? await response.json().catch(() => null) : await response.text().catch(() => '');

  if (!response.ok) {
    const message =
      (payload && typeof payload === 'object' && (payload.error || payload.message || payload.detail)) ||
      (typeof payload === 'string' && payload.trim()) ||
      `Request failed (${response.status})`;
    const error = new Error(message);
    error.status = response.status;
    error.payload = payload;
    throw error;
  }

  return payload;
}

/**
 * Check backend and SQLite health status.
 */
export async function fetchHealth() {
  return apiRequest('/api/health', { method: 'GET' });
}

/**
 * Fetch notes list filtered by optional search query and language code.
 * @param {{ q?: string, language?: string }} [params]
 */
export async function fetchNotes({ q = '', language = 'all' } = {}) {
  const searchParams = new URLSearchParams();
  if (q && q.trim()) {
    searchParams.set('q', q.trim());
  }
  if (language && language !== 'all') {
    searchParams.set('lang', language);
  }
  const query = searchParams.toString();
  const data = await apiRequest(`/api/notes${query ? `?${query}` : ''}`, { method: 'GET' });
  const list = Array.isArray(data) ? data : data?.notes || data?.items || [];
  return list.map(normalizeNote).filter(Boolean);
}

/**
 * Fetch a single note by ID.
 * @param {string | number} id
 */
export async function fetchNote(id) {
  const data = await apiRequest(`/api/notes/${encodeURIComponent(id)}`, { method: 'GET' });
  return normalizeNote(data?.note || data);
}

/**
 * Create a new note.
 * @param {{ title: string, content: string, language: string, tags: string[] | string }} note
 */
export async function createNote(note) {
  const body = {
    title: note.title ?? '',
    content_md: note.content ?? '',
    language: note.language || 'en',
    tags: parseTags(note.tags).join(', '),
  };
  const data = await apiRequest('/api/notes', {
    method: 'POST',
    body: JSON.stringify(body),
  });
  return normalizeNote(data?.note || data);
}

/**
 * Update an existing note by ID.
 * @param {string | number} id
 * @param {{ title: string, content: string, language: string, tags: string[] | string }} note
 */
export async function updateNote(id, note) {
  const body = {
    title: note.title ?? '',
    content_md: note.content ?? '',
    language: note.language || 'en',
    tags: parseTags(note.tags).join(', '),
  };
  const data = await apiRequest(`/api/notes/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(body),
  });
  return normalizeNote(data?.note || data);
}

/**
 * Delete a note by ID.
 * @param {string | number} id
 */
export async function deleteNote(id) {
  return apiRequest(`/api/notes/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

/**
 * Enable or toggle public sharing for a note.
 * @param {string | number} id
 * @param {boolean} [isShared]
 */
export async function toggleNoteShare(id, isShared) {
  const body = typeof isShared === 'boolean' ? { is_shared: isShared } : {};
  const data = await apiRequest(`/api/notes/${encodeURIComponent(id)}/share`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
  if (data && (data.note || data.id)) {
    return normalizeNote(data.note || data);
  }
  return {
    id,
    is_shared: Boolean(data?.is_shared ?? data?.shared ?? data?.share_slug ?? data?.slug),
    share_slug: data?.share_slug ?? data?.shareSlug ?? data?.slug ?? null,
  };
}

/**
 * Fetch a publicly shared note by slug.
 * @param {string} slug
 */
export async function fetchSharedNote(slug) {
  const data = await apiRequest(`/api/share/${encodeURIComponent(slug)}`, { method: 'GET' });
  return normalizeNote(data?.note || data);
}

/**
 * Build absolute share URL for a slug.
 * @param {string} slug
 * @returns {string}
 */
export function buildShareUrl(slug) {
  return `${window.location.origin}/share.html?slug=${encodeURIComponent(slug)}`;
}

/**
 * Copy text to clipboard with fallback for non-secure contexts.
 * @param {string} text
 * @returns {Promise<boolean>}
 */
export async function copyTextToClipboard(text) {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy fallback
    }
  }

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  }
  document.body.removeChild(textarea);
  return copied;
}
