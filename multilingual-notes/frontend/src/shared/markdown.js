import { Marked } from 'marked';
import DOMPurify from 'dompurify';

const markdownEngine = new Marked({
  gfm: true,
  breaks: true,
});

const SANITIZE_CONFIG = {
  ALLOWED_TAGS: [
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
    'p',
    'br',
    'hr',
    'blockquote',
    'pre',
    'code',
    'ul',
    'ol',
    'li',
    'input',
    'table',
    'thead',
    'tbody',
    'tfoot',
    'tr',
    'th',
    'td',
    'a',
    'strong',
    'b',
    'em',
    'i',
    'del',
    's',
    'img',
    'span',
    'div',
    'sup',
    'sub',
  ],
  ALLOWED_ATTR: [
    'href',
    'title',
    'target',
    'rel',
    'src',
    'alt',
    'type',
    'checked',
    'disabled',
    'class',
    'align',
    'colspan',
    'rowspan',
  ],
  ALLOW_DATA_ATTR: false,
};

let hookRegistered = false;
function ensurePurifyHooks() {
  if (hookRegistered) return;
  hookRegistered = true;

  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (node.tagName === 'A') {
      const href = node.getAttribute('href') || '';
      if (href && !href.startsWith('#')) {
        node.setAttribute('target', '_blank');
        node.setAttribute('rel', 'noopener noreferrer');
      }
    }
    if (node.tagName === 'INPUT') {
      if ((node.getAttribute('type') || '').toLowerCase() !== 'checkbox') {
        node.remove();
      } else {
        node.setAttribute('disabled', '');
      }
    }
  });
}

/**
 * Parse Markdown into sanitized HTML supporting tables, task lists,
 * blockquotes, fenced code blocks, and safe links.
 * @param {string} source
 * @returns {string}
 */
export function renderMarkdown(source) {
  ensurePurifyHooks();
  const rawMarkdown = typeof source === 'string' ? source : '';
  if (!rawMarkdown.trim()) {
    return '';
  }
  const parsedHtml = markdownEngine.parse(rawMarkdown);
  return DOMPurify.sanitize(parsedHtml, SANITIZE_CONFIG);
}

/**
 * Render Markdown into a plain-text snippet suitable for dashboard note cards.
 * @param {string} source
 * @param {number} [maxLength]
 * @returns {string}
 */
export function renderMarkdownSnippet(source, maxLength = 170) {
  const html = renderMarkdown(source);
  if (!html) return '';
  const container = document.createElement('div');
  container.innerHTML = html;
  const text = (container.textContent || container.innerText || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength).trimEnd()}…`;
}

/**
 * Count Unicode words and characters accurately across Latin, Indic, Arabic/Urdu, and CJK scripts.
 * @param {string} text
 * @returns {{ words: number, chars: number }}
 */
export function countWordsAndChars(text) {
  const value = typeof text === 'string' ? text : '';
  const chars = Array.from(value).length;
  const trimmed = value.trim();
  if (!trimmed) {
    return { words: 0, chars };
  }
  const matches = trimmed.match(/\S+/gu);
  return {
    words: matches ? matches.length : 0,
    chars,
  };
}
