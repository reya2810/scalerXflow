import {
  buildShareUrl,
  copyTextToClipboard,
  deleteNote,
  fetchNotes,
  getUiLanguage,
  toggleNoteShare,
} from '../shared/api.js';
import { renderMarkdownSnippet } from '../shared/markdown.js';
import {
  escapeHtml,
  formatTimestamp,
  getLanguageMeta,
  initNav,
  populateLanguageSelect,
  showToast,
  tr,
} from '../shared/nav.js';

const searchInput = document.getElementById('search-input');
const clearSearchBtn = document.getElementById('clear-search-btn');
const languageFilter = document.getElementById('language-filter');
const notesContainer = document.getElementById('notes-container');

const shareModal = document.getElementById('share-modal');
const shareModalNoteName = document.getElementById('share-modal-note-name');
const shareModalBody = document.getElementById('share-modal-body');
const shareToggleBtn = document.getElementById('share-toggle-btn');
const shareModalClose = document.getElementById('share-modal-close');
const shareDoneBtn = document.getElementById('share-done-btn');

const deleteModal = document.getElementById('delete-modal');
const deleteModalMessage = document.getElementById('delete-modal-message');
const deleteCancelBtn = document.getElementById('delete-cancel-btn');
const deleteConfirmBtn = document.getElementById('delete-confirm-btn');
const deleteModalClose = document.getElementById('delete-modal-close');

let notesState = [];
let activeShareNote = null;
let pendingDeleteNote = null;
let searchDebounceId = null;

function refreshFilterSelect() {
  const uiLang = getUiLanguage();
  const prevValue = languageFilter.value || 'all';
  populateLanguageSelect(languageFilter, {
    includeAllOption: true,
    allLabel: tr(uiLang, 'allLanguagesFilter', 'All Languages'),
    selected: prevValue,
  });
}

function renderNotes() {
  const uiLang = getUiLanguage();

  if (!notesState.length) {
    const hasFilters = Boolean(searchInput.value.trim()) || languageFilter.value !== 'all';
    const body = hasFilters
      ? tr(uiLang, 'emptyNotes', 'No notes found. Create your first note to get started!')
      : tr(uiLang, 'emptyNotes', 'No notes found. Create your first note to get started!');
    const cta = tr(uiLang, 'newNote', 'New Note');

    notesContainer.innerHTML = `
      <div class="empty-state">
        <p>${escapeHtml(body)}</p>
        <a href="./editor.html" class="btn btn-primary">${escapeHtml(cta)}</a>
      </div>
    `;
    return;
  }

  const editLabel = tr(uiLang, 'edit', 'Edit');
  const shareLabel = tr(uiLang, 'shareUrl', 'Share Link');
  const sharedBadgeLabel = tr(uiLang, 'sharingEnabled', 'Public sharing enabled');
  const deleteLabel = tr(uiLang, 'delete', 'Delete');
  const updatedPrefix = tr(uiLang, 'updatedAt', 'Updated');
  const untitledLabel = tr(uiLang, 'titlePlaceholder', 'Note title…');

  notesContainer.innerHTML = `
    <div class="notes-grid">
      ${notesState
        .map((note) => {
          const langMeta = getLanguageMeta(note.language);
          const snippet = renderMarkdownSnippet(note.content);
          const updatedLabel = formatTimestamp(note.updated_at || note.created_at, uiLang);
          const tagsHtml = note.tags.length
            ? `<div class="tag-list">${note.tags
                .map((tag) => `<span class="tag-pill">#${escapeHtml(tag)}</span>`)
                .join('')}</div>`
            : '';

          return `
            <article class="note-card" data-note-id="${escapeHtml(note.id)}" dir="${escapeHtml(langMeta.dir)}">
              <div>
                <div class="note-card-top">
                  <h2 class="note-card-title">
                    <a href="./editor.html?id=${encodeURIComponent(note.id)}">
                      ${escapeHtml(note.title || untitledLabel)}
                    </a>
                  </h2>
                  <span class="badge badge-accent" title="${escapeHtml(langMeta.name)}">
                    ${escapeHtml(langMeta.nativeName)}${langMeta.rtl ? ' · RTL' : ''}
                  </span>
                </div>
                <p class="note-card-snippet">
                  ${escapeHtml(snippet || '…')}
                </p>
              </div>

              <div>
                ${tagsHtml}
                <div class="note-card-meta" style="margin-top: 0.65rem;">
                  <span>${escapeHtml(updatedPrefix)}: ${escapeHtml(updatedLabel)}</span>
                  ${
                    note.is_shared && note.share_slug
                      ? `<span class="badge badge-success">${escapeHtml(sharedBadgeLabel)}</span>`
                      : ''
                  }
                </div>
                <div class="note-card-actions" dir="ltr">
                  <a href="./editor.html?id=${encodeURIComponent(note.id)}" class="btn btn-sm">
                    ${escapeHtml(editLabel)}
                  </a>
                  <button
                    type="button"
                    class="btn btn-sm js-share-btn"
                    data-note-id="${escapeHtml(note.id)}"
                  >
                    ${escapeHtml(shareLabel)}
                  </button>
                  <button
                    type="button"
                    class="btn btn-sm btn-danger js-delete-btn"
                    data-note-id="${escapeHtml(note.id)}"
                  >
                    ${escapeHtml(deleteLabel)}
                  </button>
                </div>
              </div>
            </article>
          `;
        })
        .join('')}
    </div>
  `;
}

async function loadNotes() {
  const uiLang = getUiLanguage();
  notesContainer.innerHTML = `<p class="page-subtitle">…</p>`;

  try {
    notesState = await fetchNotes({
      q: searchInput.value,
      language: languageFilter.value || 'all',
    });
    renderNotes();
  } catch (error) {
    notesContainer.innerHTML = `
      <div class="empty-state">
        <p>${escapeHtml(tr(uiLang, 'backendOfflineError', error.message))}</p>
        <button id="retry-load-btn" type="button" class="btn btn-primary">Retry</button>
      </div>
    `;
    document.getElementById('retry-load-btn')?.addEventListener('click', loadNotes);
  }
}

function renderShareModalContent() {
  if (!activeShareNote) return;
  const uiLang = getUiLanguage();
  shareModalNoteName.textContent =
    activeShareNote.title || tr(uiLang, 'titlePlaceholder', 'Note title…');

  if (activeShareNote.is_shared && activeShareNote.share_slug) {
    const shareUrl = buildShareUrl(activeShareNote.share_slug);
    const copyLabel = tr(uiLang, 'copyLink', 'Copy Link');
    shareModalBody.innerHTML = `
      <p class="page-subtitle">${escapeHtml(
        tr(uiLang, 'sharingEnabled', 'Public sharing enabled')
      )}</p>
      <div class="share-link-row">
        <input id="share-url-input" type="text" class="input" readonly value="${escapeHtml(shareUrl)}" />
        <button id="copy-share-url-btn" type="button" class="btn btn-primary">${escapeHtml(copyLabel)}</button>
        <a href="./share.html?slug=${encodeURIComponent(activeShareNote.share_slug)}" target="_blank" rel="noopener noreferrer" class="btn">
          ↗
        </a>
      </div>
    `;
    shareToggleBtn.textContent = tr(uiLang, 'sharingDisabled', 'Disable Sharing');
    shareToggleBtn.className = 'btn btn-danger';

    document.getElementById('copy-share-url-btn')?.addEventListener('click', async () => {
      const copied = await copyTextToClipboard(shareUrl);
      showToast(
        copied
          ? tr(uiLang, 'linkCopied', 'Link copied!')
          : 'Could not copy link.',
        copied ? 'success' : 'error'
      );
    });
  } else {
    shareModalBody.innerHTML = `
      <p class="page-subtitle">${escapeHtml(
        tr(uiLang, 'sharingDisabled', 'Public sharing disabled')
      )}</p>
    `;
    shareToggleBtn.textContent = tr(uiLang, 'shareUrl', 'Share Link');
    shareToggleBtn.className = 'btn btn-primary';
  }
}

function openShareModal(noteId) {
  const note = notesState.find((item) => String(item.id) === String(noteId));
  if (!note) return;
  activeShareNote = note;
  renderShareModalContent();
  shareModal.hidden = false;
}

function closeShareModal() {
  shareModal.hidden = true;
  activeShareNote = null;
}

function openDeleteModal(noteId) {
  const note = notesState.find((item) => String(item.id) === String(noteId));
  if (!note) return;
  const uiLang = getUiLanguage();
  pendingDeleteNote = note;
  const noteTitle = note.title || tr(uiLang, 'titlePlaceholder', 'Note title…');
  deleteModalMessage.textContent = `${tr(
    uiLang,
    'confirmDelete',
    'Are you sure you want to delete this note?'
  )} (${noteTitle})`;
  deleteModal.hidden = false;
}

function closeDeleteModal() {
  deleteModal.hidden = true;
  pendingDeleteNote = null;
}

notesContainer.addEventListener('click', (event) => {
  const shareBtn = event.target.closest('.js-share-btn');
  if (shareBtn) {
    openShareModal(shareBtn.dataset.noteId);
    return;
  }
  const deleteBtn = event.target.closest('.js-delete-btn');
  if (deleteBtn) {
    openDeleteModal(deleteBtn.dataset.noteId);
  }
});

shareToggleBtn.addEventListener('click', async () => {
  if (!activeShareNote) return;
  const uiLang = getUiLanguage();
  shareToggleBtn.disabled = true;
  try {
    const nextShared = !activeShareNote.is_shared;
    const updated = await toggleNoteShare(activeShareNote.id, nextShared);
    activeShareNote = { ...activeShareNote, ...updated };
    notesState = notesState.map((item) =>
      String(item.id) === String(activeShareNote.id) ? activeShareNote : item
    );
    renderShareModalContent();
    renderNotes();
    showToast(
      activeShareNote.is_shared
        ? tr(uiLang, 'sharingEnabled', 'Public sharing enabled')
        : tr(uiLang, 'sharingDisabled', 'Public sharing disabled'),
      'success'
    );
  } catch (error) {
    showToast(error.message, 'error');
  } finally {
    shareToggleBtn.disabled = false;
  }
});

shareModalClose.addEventListener('click', closeShareModal);
shareDoneBtn.addEventListener('click', closeShareModal);
shareModal.addEventListener('click', (event) => {
  if (event.target === shareModal) closeShareModal();
});

deleteConfirmBtn.addEventListener('click', async () => {
  if (!pendingDeleteNote) return;
  const uiLang = getUiLanguage();
  deleteConfirmBtn.disabled = true;
  try {
    await deleteNote(pendingDeleteNote.id);
    notesState = notesState.filter((item) => String(item.id) !== String(pendingDeleteNote.id));
    closeDeleteModal();
    renderNotes();
    showToast(tr(uiLang, 'delete', 'Delete'), 'success');
  } catch (error) {
    showToast(error.message, 'error');
  } finally {
    deleteConfirmBtn.disabled = false;
  }
});

deleteCancelBtn.addEventListener('click', closeDeleteModal);
deleteModalClose.addEventListener('click', closeDeleteModal);
deleteModal.addEventListener('click', (event) => {
  if (event.target === deleteModal) closeDeleteModal();
});

searchInput.addEventListener('input', () => {
  clearSearchBtn.hidden = !searchInput.value;
  window.clearTimeout(searchDebounceId);
  searchDebounceId = window.setTimeout(loadNotes, 220);
});

clearSearchBtn.addEventListener('click', () => {
  searchInput.value = '';
  clearSearchBtn.hidden = true;
  loadNotes();
});

languageFilter.addEventListener('change', loadNotes);

initNav({
  activePage: 'dashboard',
  onLanguageChange: () => {
    refreshFilterSelect();
    renderNotes();
  },
});

refreshFilterSelect();
loadNotes();
