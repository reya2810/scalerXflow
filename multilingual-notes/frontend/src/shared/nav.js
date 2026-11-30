import { LANGUAGES, getLanguage, isRtl } from '../i18n/languages.js';
import { t } from '../i18n/translations.js';
import { getUiLanguage, setUiLanguage } from './api.js';

/**
 * Translate a key using the i18n dictionary with an explicit fallback.
 * @param {string} lang
 * @param {string} key
 * @param {string} [fallback]
 * @returns {string}
 */
export function tr(lang, key, fallback = '') {
  try {
    const value = t(lang, key);
    if (value && value !== key) {
      return value;
    }
  } catch {
    // Fall back gracefully if translation lookup throws
  }
  return fallback || key;
}

/**
 * Escape HTML special characters for safe template interpolation.
 * @param {string} value
 * @returns {string}
 */
export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * Resolve normalized language metadata from LANGUAGES / getLanguage.
 * @param {string} code
 */
export function getLanguageMeta(code) {
  const found = getLanguage?.(code) || LANGUAGES.find((item) => item.code === code) || LANGUAGES[0];
  const langCode = found?.code || code || 'en';
  const rtl = Boolean(isRtl(langCode));
  return {
    code: langCode,
    name: found?.name || found?.englishName || langCode.toUpperCase(),
    nativeName: found?.nativeName || found?.native || found?.name || langCode.toUpperCase(),
    rtl,
    dir: rtl ? 'rtl' : 'ltr',
  };
}

/**
 * Apply document lang and dir attributes for LTR/RTL support.
 * @param {string} langCode
 */
export function applyDocumentLanguage(langCode) {
  const meta = getLanguageMeta(langCode);
  document.documentElement.lang = meta.code;
  document.documentElement.dir = meta.dir;
  if (document.body) {
    document.body.classList.toggle('is-rtl', meta.rtl);
    document.body.dir = meta.dir;
  }
  return meta;
}

/**
 * Translate all [data-i18n] and [data-i18n-placeholder] elements on the page.
 * @param {string} langCode
 */
export function translatePage(langCode) {
  const code = getLanguageMeta(langCode).code;

  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.dataset.i18n;
    if (!key) return;
    if (!el.dataset.i18nFallback) {
      el.dataset.i18nFallback = el.textContent.trim();
    }
    el.textContent = tr(code, key, el.dataset.i18nFallback);
  });

  document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    const key = el.dataset.i18nPlaceholder;
    if (!key) return;
    if (!el.dataset.i18nPlaceholderFallback) {
      el.dataset.i18nPlaceholderFallback = el.getAttribute('placeholder') || '';
    }
    el.setAttribute('placeholder', tr(code, key, el.dataset.i18nPlaceholderFallback));
  });

  document.querySelectorAll('[data-i18n-title]').forEach((el) => {
    const key = el.dataset.i18nTitle;
    if (!key) return;
    if (!el.dataset.i18nTitleFallback) {
      el.dataset.i18nTitleFallback = el.getAttribute('title') || '';
    }
    el.setAttribute('title', tr(code, key, el.dataset.i18nTitleFallback));
  });

  document.querySelectorAll('[data-i18n-aria]').forEach((el) => {
    const key = el.dataset.i18nAria;
    if (!key) return;
    if (!el.dataset.i18nAriaFallback) {
      el.dataset.i18nAriaFallback = el.getAttribute('aria-label') || '';
    }
    el.setAttribute('aria-label', tr(code, key, el.dataset.i18nAriaFallback));
  });
}

/**
 * Format an ISO timestamp as localized date/relative time.
 * @param {string | null | undefined} isoString
 * @param {string} langCode
 * @returns {string}
 */
export function formatTimestamp(isoString, langCode = 'en') {
  if (!isoString) return '';
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(isoString)
    ? `${isoString.replace(' ', 'T')}Z`
    : isoString;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return String(isoString);

  const diffSeconds = Math.round((date.getTime() - Date.now()) / 1000);
  const absSeconds = Math.abs(diffSeconds);

  try {
    if (typeof Intl !== 'undefined' && Intl.RelativeTimeFormat && absSeconds < 604800) {
      const rtf = new Intl.RelativeTimeFormat(langCode || 'en', { numeric: 'auto' });
      if (absSeconds < 60) return rtf.format(diffSeconds, 'second');
      if (absSeconds < 3600) return rtf.format(Math.round(diffSeconds / 60), 'minute');
      if (absSeconds < 86400) return rtf.format(Math.round(diffSeconds / 3600), 'hour');
      return rtf.format(Math.round(diffSeconds / 86400), 'day');
    }
    return new Intl.DateTimeFormat(langCode || 'en', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    }).format(date);
  } catch {
    return date.toLocaleDateString();
  }
}

/**
 * Display a transient accessible toast notification.
 * @param {string} message
 * @param {'info' | 'success' | 'error'} [variant]
 */
export function showToast(message, variant = 'info') {
  let root = document.getElementById('toast-root');
  if (!root) {
    root = document.createElement('div');
    root.id = 'toast-root';
    root.className = 'toast-root';
    root.setAttribute('aria-live', 'polite');
    document.body.appendChild(root);
  }

  const toast = document.createElement('div');
  toast.className = `toast toast-${variant}`;
  toast.textContent = message;
  root.appendChild(toast);

  window.requestAnimationFrame(() => {
    toast.classList.add('is-visible');
  });

  window.setTimeout(() => {
    toast.classList.remove('is-visible');
    window.setTimeout(() => {
      toast.remove();
    }, 220);
  }, 2800);
}

/**
 * Populate a <select> element with all supported languages.
 * @param {HTMLSelectElement} selectEl
 * @param {{ includeAllOption?: boolean, allLabel?: string, selected?: string }} [opts]
 */
export function populateLanguageSelect(selectEl, opts = {}) {
  if (!selectEl) return;
  const { includeAllOption = false, allLabel = 'All Languages', selected = 'en' } = opts;

  const options = [];
  if (includeAllOption) {
    options.push(`<option value="all">${escapeHtml(allLabel)}</option>`);
  }

  for (const rawLang of LANGUAGES) {
    const meta = getLanguageMeta(rawLang.code);
    const label =
      meta.nativeName !== meta.name
        ? `${meta.nativeName} — ${meta.name}`
        : meta.name;
    options.push(
      `<option value="${escapeHtml(meta.code)}">${escapeHtml(label)}</option>`
    );
  }

  selectEl.innerHTML = options.join('');
  selectEl.value =
    includeAllOption && selected === 'all' ? 'all' : getLanguageMeta(selected).code;
}

/**
 * Initialize and render the shared header navigation bar, i18n, and RTL support.
 * @param {{ activePage?: 'dashboard' | 'editor' | 'share' | 'settings', onLanguageChange?: (lang: string) => void }} [options]
 */
export function initNav(options = {}) {
  const { activePage = 'dashboard', onLanguageChange } = options;
  let currentLang = getUiLanguage();
  applyDocumentLanguage(currentLang);

  let header = document.getElementById('app-header');
  if (!header) {
    header = document.createElement('header');
    header.id = 'app-header';
    header.className = 'site-header';
    document.body.prepend(header);
  }

  const langOptionsHtml = LANGUAGES.map((rawLang) => {
    const meta = getLanguageMeta(rawLang.code);
    return `<option value="${escapeHtml(meta.code)}">${escapeHtml(meta.nativeName)} (${escapeHtml(meta.code)})</option>`;
  }).join('');

  header.innerHTML = `
    <div class="site-header-inner">
      <a class="brand" href="./index.html">
        <span class="brand-mark" aria-hidden="true">✎</span>
        <span class="brand-text" data-i18n="appName">BhashaNotes</span>
      </a>

      <nav class="main-nav" aria-label="Primary Navigation">
        <a
          href="./index.html"
          class="nav-link ${activePage === 'dashboard' ? 'is-active' : ''}"
          data-i18n="navNotes"
        >All Notes</a>
        <a
          href="./editor.html"
          class="nav-link ${activePage === 'editor' ? 'is-active' : ''}"
          data-i18n="navNewNote"
        >New Note</a>
        <a
          href="./settings.html"
          class="nav-link ${activePage === 'settings' ? 'is-active' : ''}"
          data-i18n="navSettings"
        >Settings</a>
      </nav>

      <div class="header-controls">
        <label class="sr-only" for="topbar-lang-select" data-i18n="languageSectionTitle">Interface Language</label>
        <div class="topbar-lang-wrap">
          <span class="topbar-lang-icon" aria-hidden="true">🌐</span>
          <select id="topbar-lang-select" class="topbar-lang-select" aria-label="Interface Language">
            ${langOptionsHtml}
          </select>
        </div>
        <a
          href="./settings.html"
          class="icon-btn header-settings-link"
          title="Settings"
          data-i18n-title="navSettings"
          aria-label="Settings"
        >⚙</a>
      </div>
    </div>
  `;

  const select = header.querySelector('#topbar-lang-select');
  if (select) {
    select.value = getLanguageMeta(currentLang).code;
    select.addEventListener('change', (event) => {
      currentLang = event.target.value;
      setUiLanguage(currentLang);
      applyDocumentLanguage(currentLang);
      translatePage(currentLang);
      if (typeof onLanguageChange === 'function') {
        onLanguageChange(currentLang);
      }
    });
  }

  translatePage(currentLang);

  return {
    getLanguageCode: () => getUiLanguage(),
    setLanguageCode: (nextCode) => {
      currentLang = getLanguageMeta(nextCode).code;
      setUiLanguage(currentLang);
      if (select) {
        select.value = currentLang;
      }
      applyDocumentLanguage(currentLang);
      translatePage(currentLang);
      if (typeof onLanguageChange === 'function') {
        onLanguageChange(currentLang);
      }
    },
  };
}
