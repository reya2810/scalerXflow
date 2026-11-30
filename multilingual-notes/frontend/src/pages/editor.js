import {
  buildShareUrl,
  copyTextToClipboard,
  createNote,
  fetchNote,
  getEditorViewPref,
  getUiLanguage,
  parseTags,
  setEditorViewPref,
  toggleNoteShare,
  updateNote,
} from '../shared/api.js';
import { countWordsAndChars, renderMarkdown } from '../shared/markdown.js';
import {
  getLanguageMeta,
  initNav,
  populateLanguageSelect,
  showToast,
  tr,
} from '../shared/nav.js';

const titleInput = document.getElementById('note-title');
const noteLanguageSelect = document.getElementById('note-language');
const tagsInput = document.getElementById('note-tags');
const saveStatusBadge = document.getElementById('save-status');
const saveBtn = document.getElementById('save-note-btn');
const shareBtn = document.getElementById('share-note-btn');

const shareBanner = document.getElementById('share-banner');
const shareBannerLink = document.getElementById('share-banner-link');
const copyBannerLinkBtn = document.getElementById('copy-banner-link-btn');
const disableShareBtn = document.getElementById('disable-share-btn');

const editorPanes = document.getElementById('editor-panes');
const markdownInput = document.getElementById('markdown-input');
const previewScroll = document.getElementById('preview-scroll');
const markdownPreview = document.getElementById('markdown-preview');
const noteDirBadge = document.getElementById('note-dir-badge');
const previewLangBadge = document.getElementById('preview-lang-badge');
const wordCharCountEl = document.getElementById('word-char-count');

const viewButtons = Array.from(document.querySelectorAll('[data-view-mode]'));
const toolbarButtons = Array.from(document.querySelectorAll('[data-md-action]'));

const params = new URLSearchParams(window.location.search);
let currentNoteId = params.get('id') || null;
let currentShareSlug = null;
let isShared = false;
let isDirty = false;
let isSaving = false;
let isSyncingScroll = false;

function setSaveStatus(state) {
  const uiLang = getUiLanguage();
  saveStatusBadge.classList.remove('badge-accent', 'badge-success');

  if (state === 'saving') {
    saveStatusBadge.textContent = tr(uiLang, 'saving', 'Saving…');
    saveStatusBadge.classList.add('badge-accent');
  } else if (state === 'saved') {
    saveStatusBadge.textContent = tr(uiLang, 'saved', 'Saved');
    saveStatusBadge.classList.add('badge-success');
  } else if (state === 'dirty') {
    saveStatusBadge.textContent = '•';
    saveStatusBadge.classList.add('badge-accent');
  } else {
    saveStatusBadge.textContent = tr(uiLang, 'saved', 'Saved');
  }
}

function applyNoteLanguageDirection() {
  const meta = getLanguageMeta(noteLanguageSelect.value);
  titleInput.dir = meta.dir;
  markdownInput.dir = meta.dir;
  markdownPreview.dir = meta.dir;
  markdownPreview.lang = meta.code;
  noteDirBadge.textContent = meta.dir.toUpperCase();
  previewLangBadge.textContent = `${meta.nativeName} (${meta.code.toUpperCase()})`;
}

function updateCounts() {
  const uiLang = getUiLanguage();
  const { words, chars } = countWordsAndChars(markdownInput.value);
  const label = tr(uiLang, 'charsWords', 'Characters · Words');
  wordCharCountEl.textContent = `${chars} · ${words} (${label})`;
}

function updateLivePreview() {
  const uiLang = getUiLanguage();
  const rendered = renderMarkdown(markdownInput.value);
  if (rendered) {
    markdownPreview.innerHTML = rendered;
  } else {
    markdownPreview.innerHTML = `<p class="page-subtitle">${tr(
      uiLang,
      'contentPlaceholder',
      'Write your note in Markdown…'
    )}</p>`;
  }
  updateCounts();
}

function setViewMode(mode) {
  const safeMode = setEditorViewPref(mode);
  editorPanes.dataset.view = safeMode;
  viewButtons.forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.viewMode === safeMode);
  });
}

function updateShareBanner() {
  if (isShared && currentShareSlug) {
    const relativeHref = `./share.html?slug=${encodeURIComponent(currentShareSlug)}`;
    const fullUrl = buildShareUrl(currentShareSlug);
    shareBannerLink.href = relativeHref;
    shareBannerLink.textContent = fullUrl;
    shareBanner.hidden = false;
  } else {
    shareBanner.hidden = true;
  }
}

function applyMarkdownAction(action) {
  const start = markdownInput.selectionStart;
  const end = markdownInput.selectionEnd;
  const value = markdownInput.value;
  const selected = value.slice(start, end);

  let replacement = '';
  let cursorOffsetStart = 0;
  let cursorOffsetEnd = 0;

  const lineStart = value.lastIndexOf('\n', start - 1) + 1;
  const insertPrefix = (prefix, placeholder) => {
    const target = selected || placeholder;
    replacement = `${prefix}${target}`;
    cursorOffsetStart = prefix.length;
    cursorOffsetEnd = prefix.length + target.length;
  };

  switch (action) {
    case 'h1':
      insertPrefix(start === lineStart ? '# ' : '\n# ', 'Heading 1');
      break;
    case 'h2':
      insertPrefix(start === lineStart ? '## ' : '\n## ', 'Heading 2');
      break;
    case 'bold': {
      const target = selected || 'bold text';
      replacement = `**${target}**`;
      cursorOffsetStart = 2;
      cursorOffsetEnd = 2 + target.length;
      break;
    }
    case 'italic': {
      const target = selected || 'italic text';
      replacement = `*${target}*`;
      cursorOffsetStart = 1;
      cursorOffsetEnd = 1 + target.length;
      break;
    }
    case 'code': {
      if (selected.includes('\n')) {
        replacement = `\`\`\`\n${selected}\n\`\`\``;
        cursorOffsetStart = 4;
        cursorOffsetEnd = 4 + selected.length;
      } else {
        const target = selected || 'code';
        replacement = `\`${target}\``;
        cursorOffsetStart = 1;
        cursorOffsetEnd = 1 + target.length;
      }
      break;
    }
    case 'quote':
      insertPrefix(start === lineStart ? '> ' : '\n> ', 'Quote');
      break;
    case 'list':
      insertPrefix(start === lineStart ? '- ' : '\n- ', 'List item');
      break;
    case 'task':
      insertPrefix(start === lineStart ? '- [ ] ' : '\n- [ ] ', 'Task item');
      break;
    case 'link': {
      const label = selected || 'link text';
      replacement = `[${label}](https://example.com)`;
      cursorOffsetStart = label.length + 3;
      cursorOffsetEnd = replacement.length - 1;
      break;
    }
    default:
      return;
  }

  markdownInput.setRangeText(replacement, start, end, 'select');
  markdownInput.focus();
  markdownInput.setSelectionRange(start + cursorOffsetStart, start + cursorOffsetEnd);

  isDirty = true;
  setSaveStatus('dirty');
  updateLivePreview();
}

async function saveCurrentNote({ silent = false } = {}) {
  if (isSaving) return null;
  const uiLang = getUiLanguage();
  const payload = {
    title: titleInput.value.trim() || tr(uiLang, 'titlePlaceholder', 'Untitled Note'),
    content: markdownInput.value,
    language: noteLanguageSelect.value || 'en',
    tags: parseTags(tagsInput.value),
  };

  isSaving = true;
  saveBtn.disabled = true;
  setSaveStatus('saving');

  try {
    const saved = currentNoteId
      ? await updateNote(currentNoteId, payload)
      : await createNote(payload);

    if (!currentNoteId && saved?.id) {
      currentNoteId = String(saved.id);
      const nextUrl = new URL(window.location.href);
      nextUrl.searchParams.set('id', currentNoteId);
      window.history.replaceState({}, '', nextUrl.toString());
    }

    if (saved) {
      isShared = Boolean(saved.is_shared && saved.share_slug);
      currentShareSlug = saved.share_slug || currentShareSlug;
      updateShareBanner();
    }

    isDirty = false;
    setSaveStatus('saved');
    if (!silent) {
      showToast(tr(uiLang, 'saved', 'Saved'), 'success');
    }
    return saved;
  } catch (error) {
    setSaveStatus('dirty');
    showToast(error.message, 'error');
    return null;
  } finally {
    isSaving = false;
    saveBtn.disabled = false;
  }
}

async function handleShareClick() {
  const uiLang = getUiLanguage();
  shareBtn.disabled = true;
  try {
    if (!currentNoteId || isDirty) {
      const saved = await saveCurrentNote({ silent: true });
      if (!saved) return;
    }

    const res = await toggleNoteShare(currentNoteId, true);
    isShared = Boolean(res?.is_shared ?? res?.share_slug);
    currentShareSlug = res?.share_slug || currentShareSlug;
    updateShareBanner();

    if (isShared && currentShareSlug) {
      const copied = await copyTextToClipboard(buildShareUrl(currentShareSlug));
      showToast(
        copied
          ? tr(uiLang, 'linkCopied', 'Link copied!')
          : tr(uiLang, 'sharingEnabled', 'Public sharing enabled'),
        'success'
      );
    }
  } catch (error) {
    showToast(error.message, 'error');
  } finally {
    shareBtn.disabled = false;
  }
}

async function loadExistingNote() {
  const uiLang = getUiLanguage();
  if (!currentNoteId) {
    populateLanguageSelect(noteLanguageSelect, { selected: uiLang });
    applyNoteLanguageDirection();
    updateLivePreview();
    setSaveStatus('ready');
    return;
  }

  try {
    const note = await fetchNote(currentNoteId);
    titleInput.value = note.title || '';
    markdownInput.value = note.content || '';
    tagsInput.value = note.tags.join(', ');
    populateLanguageSelect(noteLanguageSelect, { selected: note.language || uiLang });
    isShared = Boolean(note.is_shared && note.share_slug);
    currentShareSlug = note.share_slug || null;

    applyNoteLanguageDirection();
    updateLivePreview();
    updateShareBanner();
    setSaveStatus('saved');
  } catch (error) {
    populateLanguageSelect(noteLanguageSelect, { selected: uiLang });
    applyNoteLanguageDirection();
    updateLivePreview();
    showToast(error.message, 'error');
  }
}

function markDirty() {
  isDirty = true;
  setSaveStatus('dirty');
}

titleInput.addEventListener('input', markDirty);
tagsInput.addEventListener('input', markDirty);
noteLanguageSelect.addEventListener('change', () => {
  markDirty();
  applyNoteLanguageDirection();
});
markdownInput.addEventListener('input', () => {
  markDirty();
  updateLivePreview();
});

// Synchronized scrolling between editor textarea and rendered preview
markdownInput.addEventListener('scroll', () => {
  if (isSyncingScroll) return;
  const maxSource = markdownInput.scrollHeight - markdownInput.clientHeight;
  const maxPreview = previewScroll.scrollHeight - previewScroll.clientHeight;
  if (maxSource <= 0 || maxPreview <= 0) return;

  isSyncingScroll = true;
  const ratio = markdownInput.scrollTop / maxSource;
  previewScroll.scrollTop = ratio * maxPreview;
  window.requestAnimationFrame(() => {
    isSyncingScroll = false;
  });
});

previewScroll.addEventListener('scroll', () => {
  if (isSyncingScroll) return;
  const maxSource = markdownInput.scrollHeight - markdownInput.clientHeight;
  const maxPreview = previewScroll.scrollHeight - previewScroll.clientHeight;
  if (maxSource <= 0 || maxPreview <= 0) return;

  isSyncingScroll = true;
  const ratio = previewScroll.scrollTop / maxPreview;
  markdownInput.scrollTop = ratio * maxSource;
  window.requestAnimationFrame(() => {
    isSyncingScroll = false;
  });
});

toolbarButtons.forEach((btn) => {
  btn.addEventListener('click', () => applyMarkdownAction(btn.dataset.mdAction));
});

viewButtons.forEach((btn) => {
  btn.addEventListener('click', () => setViewMode(btn.dataset.viewMode));
});

saveBtn.addEventListener('click', () => saveCurrentNote());
shareBtn.addEventListener('click', handleShareClick);

copyBannerLinkBtn.addEventListener('click', async () => {
  if (!currentShareSlug) return;
  const uiLang = getUiLanguage();
  const copied = await copyTextToClipboard(buildShareUrl(currentShareSlug));
  showToast(
    copied
      ? tr(uiLang, 'linkCopied', 'Link copied!')
      : 'Could not copy link.',
    copied ? 'success' : 'error'
  );
});

disableShareBtn.addEventListener('click', async () => {
  if (!currentNoteId) return;
  const uiLang = getUiLanguage();
  disableShareBtn.disabled = true;
  try {
    const res = await toggleNoteShare(currentNoteId, false);
    isShared = Boolean(res?.is_shared);
    if (!isShared) {
      currentShareSlug = null;
    }
    updateShareBanner();
    showToast(tr(uiLang, 'sharingDisabled', 'Public sharing disabled'), 'success');
  } catch (error) {
    showToast(error.message, 'error');
  } finally {
    disableShareBtn.disabled = false;
  }
});

window.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
    event.preventDefault();
    saveCurrentNote();
  }
});

window.addEventListener('beforeunload', (event) => {
  if (isDirty) {
    event.preventDefault();
    event.returnValue = '';
  }
});

initNav({
  activePage: 'editor',
  onLanguageChange: () => {
    updateLivePreview();
    setSaveStatus(isDirty ? 'dirty' : currentNoteId ? 'saved' : 'ready');
  },
});

setViewMode(getEditorViewPref());
loadExistingNote();
