import { LANGUAGES, getLanguage, isRtl } from '../i18n/languages.js';
import { t } from '../i18n/translations.js';
import {
  fetchHealth,
  getEditorViewPref,
  getUiLanguage,
  setEditorViewPref,
} from '../shared/api.js';
import { escapeHtml, initNav, showToast, tr } from '../shared/nav.js';

const languageSearchInput = document.getElementById('language-search');
const languageGrid = document.getElementById('language-grid');
const editorViewOptions = document.getElementById('editor-view-options');
const healthPanel = document.getElementById('health-panel');
const refreshHealthBtn = document.getElementById('refresh-health-btn');

let navController = null;

function renderLanguageGrid() {
  const uiLang = getUiLanguage();
  const query = languageSearchInput.value.trim().toLowerCase();

  const filtered = LANGUAGES.filter((lang) => {
    const info = getLanguage?.(lang.code) || lang;
    const code = (info.code || '').toLowerCase();
    const name = (info.name || info.englishName || '').toLowerCase();
    const nativeName = (info.nativeName || info.native || '').toLowerCase();
    return !query || code.includes(query) || name.includes(query) || nativeName.includes(query);
  });

  if (!filtered.length) {
    languageGrid.innerHTML = `<p class="page-subtitle">${escapeHtml(
      tr(uiLang, 'noMatchingLanguages', 'No matching languages found.')
    )}</p>`;
    return;
  }

  languageGrid.innerHTML = filtered
    .map((lang) => {
      const info = getLanguage?.(lang.code) || lang;
      const code = info.code;
      const nativeName = info.nativeName || info.native || info.name || code;
      const englishName = info.name || info.englishName || code;
      const rtl = Boolean(isRtl(code));
      const selected = code === uiLang;

      return `
        <button
          type="button"
          class="lang-card ${selected ? 'is-selected' : ''}"
          data-lang-code="${escapeHtml(code)}"
          aria-pressed="${selected ? 'true' : 'false'}"
        >
          <div class="lang-card-top">
            <span class="lang-native" dir="${rtl ? 'rtl' : 'ltr'}">${escapeHtml(nativeName)}</span>
            <span>
              ${rtl ? '<span class="badge badge-accent">RTL</span>' : ''}
              <span class="badge">${escapeHtml(code.toUpperCase())}</span>
            </span>
          </div>
          <span class="lang-english">${escapeHtml(englishName)}</span>
        </button>
      `;
    })
    .join('');
}

function renderEditorViewOptions() {
  const uiLang = getUiLanguage();
  const currentView = getEditorViewPref();

  const options = [
    {
      mode: 'split',
      label: tr(uiLang, 'splitView', 'Split View'),
      desc: 'Markdown + Preview',
    },
    {
      mode: 'write',
      label: tr(uiLang, 'writeTab', 'Write'),
      desc: 'Markdown',
    },
    {
      mode: 'preview',
      label: tr(uiLang, 'previewTab', 'Preview'),
      desc: 'HTML',
    },
  ];

  editorViewOptions.innerHTML = options
    .map((opt) => {
      const selected = opt.mode === currentView;
      return `
        <button
          type="button"
          class="pref-option-card ${selected ? 'is-selected' : ''}"
          data-pref-view="${escapeHtml(opt.mode)}"
          aria-pressed="${selected ? 'true' : 'false'}"
        >
          <strong>${escapeHtml(opt.label)}</strong>
          <span class="lang-english">${escapeHtml(opt.desc)}</span>
        </button>
      `;
    })
    .join('');
}

async function checkBackendHealth() {
  const uiLang = getUiLanguage();
  refreshHealthBtn.disabled = true;
  healthPanel.innerHTML = `
    <div class="health-status-row">
      <span class="health-dot"></span>
      <span>Checking /api/health…</span>
    </div>
  `;

  const startedAt = performance.now();
  try {
    const data = await fetchHealth();
    const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
    const dbStatus = data?.database || data?.db || 'sqlite';
    const detail = `DB: ${dbStatus} · ${latencyMs}ms`;

    healthPanel.innerHTML = `
      <div class="health-status-row">
        <span class="health-dot is-ok" aria-hidden="true"></span>
        <div>
          <strong>Backend &amp; SQLite Online</strong>
          <div class="lang-english">${escapeHtml(detail)}</div>
        </div>
      </div>
      <span class="badge badge-success">${escapeHtml(String(data?.status || 'ok').toUpperCase())}</span>
    `;
  } catch (error) {
    const errLabel = tr(uiLang, 'backendOfflineError', 'Cannot connect to the notes server.');
    healthPanel.innerHTML = `
      <div class="health-status-row">
        <span class="health-dot is-err" aria-hidden="true"></span>
        <div>
          <strong>${escapeHtml(errLabel)}</strong>
          <div class="lang-english">${escapeHtml(error.message)}</div>
        </div>
      </div>
      <span class="badge">OFFLINE</span>
    `;
  } finally {
    refreshHealthBtn.disabled = false;
  }
}

languageGrid.addEventListener('click', (event) => {
  const card = event.target.closest('[data-lang-code]');
  if (!card) return;
  const nextCode = card.dataset.langCode;
  navController?.setLanguageCode(nextCode);
  renderLanguageGrid();
  renderEditorViewOptions();
  const meta = getLanguage?.(nextCode);
  const label = meta?.nativeName || meta?.name || nextCode;
  showToast(`${t(nextCode, 'languageSectionTitle')}: ${label}`, 'success');
});

languageSearchInput.addEventListener('input', renderLanguageGrid);

editorViewOptions.addEventListener('click', (event) => {
  const card = event.target.closest('[data-pref-view]');
  if (!card) return;
  const mode = setEditorViewPref(card.dataset.prefView);
  renderEditorViewOptions();
  const uiLang = getUiLanguage();
  showToast(`${tr(uiLang, 'defaultEditorView', 'Default Editor View')}: ${mode}`, 'success');
});

refreshHealthBtn.addEventListener('click', checkBackendHealth);

navController = initNav({
  activePage: 'settings',
  onLanguageChange: () => {
    renderLanguageGrid();
    renderEditorViewOptions();
    checkBackendHealth();
  },
});

renderLanguageGrid();
renderEditorViewOptions();
checkBackendHealth();
