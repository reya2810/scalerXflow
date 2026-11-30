import {
  buildShareUrl,
  copyTextToClipboard,
  createNote,
  fetchSharedNote,
  getUiLanguage,
} from '../shared/api.js';
import { renderMarkdown } from '../shared/markdown.js';
import {
  escapeHtml,
  formatTimestamp,
  getLanguageMeta,
  initNav,
  showToast,
  tr,
} from '../shared/nav.js';

const shareToolbar = document.getElementById('share-toolbar');
const shareContent = document.getElementById('share-content');
const copyLinkBtn = document.getElementById('copy-link-btn');
const downloadMdBtn = document.getElementById('download-md-btn');
const printBtn = document.getElementById('print-btn');
const forkBtn = document.getElementById('fork-btn');

const params = new URLSearchParams(window.location.search);
const slug = params.get('slug') || '';

let sharedNote = null;
let loadError = false;

function renderMissingState() {
  const uiLang = getUiLanguage();
  shareToolbar.hidden = true;
  const title = tr(uiLang, 'sharedNoteHeading', 'Shared Note');
  const body = tr(
    uiLang,
    'sharedNoteMissing',
    'This shared note was not found or sharing has been turned off.'
  );
  const backLabel = tr(uiLang, 'navNotes', 'All Notes');
  const createLabel = tr(uiLang, 'newNote', 'New Note');

  shareContent.innerHTML = `
    <div class="empty-state">
      <h2>${escapeHtml(title)}</h2>
      <p>${escapeHtml(body)}</p>
      <div class="share-toolbar-group" style="justify-content: center;">
        <a href="./index.html" class="btn">${escapeHtml(backLabel)}</a>
        <a href="./editor.html" class="btn btn-primary">${escapeHtml(createLabel)}</a>
      </div>
    </div>
  `;
}

function renderSharedDocument() {
  if (loadError || !sharedNote) {
    renderMissingState();
    return;
  }

  const uiLang = getUiLanguage();
  const langMeta = getLanguageMeta(sharedNote.language);
  const title = sharedNote.title || tr(uiLang, 'titlePlaceholder', 'Note title…');
  const updatedLabel = formatTimestamp(sharedNote.updated_at || sharedNote.created_at, uiLang);
  const renderedHtml = renderMarkdown(sharedNote.content);

  document.title = `${title} — ${tr(uiLang, 'appName', 'BhashaNotes')}`;
  shareToolbar.hidden = false;

  const tagsHtml = sharedNote.tags.length
    ? `<div class="tag-list" style="margin-top: 0.75rem;">${sharedNote.tags
        .map((tag) => `<span class="tag-pill">#${escapeHtml(tag)}</span>`)
        .join('')}</div>`
    : '';

  shareContent.innerHTML = `
    <article class="share-document" dir="${escapeHtml(langMeta.dir)}" lang="${escapeHtml(langMeta.code)}">
      <header class="share-doc-header">
        <div class="share-toolbar-group">
          <span class="badge badge-accent">${escapeHtml(langMeta.nativeName)}${
    langMeta.rtl ? ' · RTL' : ''
  }</span>
          ${
            updatedLabel
              ? `<span class="badge">${escapeHtml(
                  tr(uiLang, 'updatedAt', 'Updated')
                )}: ${escapeHtml(updatedLabel)}</span>`
              : ''
          }
        </div>
        <h1 class="share-doc-title">${escapeHtml(title)}</h1>
        ${tagsHtml}
      </header>

      <div class="markdown-body">
        ${renderedHtml || '<p class="page-subtitle">…</p>'}
      </div>
    </article>
  `;
}

async function loadShare() {
  if (!slug.trim()) {
    loadError = true;
    renderMissingState();
    return;
  }

  shareContent.innerHTML = `<p class="page-subtitle">…</p>`;

  try {
    sharedNote = await fetchSharedNote(slug);
    loadError = !sharedNote;
    renderSharedDocument();
  } catch {
    loadError = true;
    renderMissingState();
  }
}

copyLinkBtn.addEventListener('click', async () => {
  const uiLang = getUiLanguage();
  const url = buildShareUrl(slug);
  const copied = await copyTextToClipboard(url);
  showToast(
    copied ? tr(uiLang, 'linkCopied', 'Link copied!') : 'Could not copy link.',
    copied ? 'success' : 'error'
  );
});

downloadMdBtn.addEventListener('click', () => {
  if (!sharedNote) return;
  const title = sharedNote.title || 'note';
  const safeName =
    title
      .toLowerCase()
      .replace(/[^\p{L}\p{N}_-]+/gu, '-')
      .replace(/^-+|-+$/g, '') || 'shared-note';
  const fileContent = sharedNote.title
    ? `# ${sharedNote.title}\n\n${sharedNote.content || ''}`
    : sharedNote.content || '';
  const blob = new Blob([fileContent], { type: 'text/markdown;charset=utf-8' });
  const blobUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = blobUrl;
  link.download = `${safeName}.md`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(blobUrl);
});

printBtn.addEventListener('click', () => {
  window.print();
});

forkBtn.addEventListener('click', async () => {
  if (!sharedNote) return;
  const uiLang = getUiLanguage();
  forkBtn.disabled = true;
  try {
    const forkedTitle = `${sharedNote.title || tr(uiLang, 'titlePlaceholder', 'Untitled Note')} (Copy)`;
    const created = await createNote({
      title: forkedTitle,
      content: sharedNote.content || '',
      language: sharedNote.language || 'en',
      tags: sharedNote.tags || [],
    });
    window.location.href = `./editor.html?id=${encodeURIComponent(created.id)}`;
  } catch (error) {
    showToast(error.message, 'error');
    forkBtn.disabled = false;
  }
});

initNav({
  activePage: 'share',
  onLanguageChange: () => {
    renderSharedDocument();
  },
});

loadShare();
