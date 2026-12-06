// Markdown mínimo y seguro: escapa todo antes de dar formato.
import { escapeHtml } from './dom.js';

const CODE_PLACEHOLDER = '\u0000';
const LINK_PLACEHOLDER = '\u0001';

/**
 * Caracteres de control (menos tabulador y salto de línea). Se quitan del texto del modelo antes de todo:
 * no se ven, y dos de ellos son los marcadores de arriba (un "\u00010\u0001" escrito por el modelo apuntaría a un enlace que no existe).
 */
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000B-\u001F\u007F]/g;

/**
 * Enlace [texto](http…) del modelo: se muestra el texto y la URL completa, SIN <a>.
 * Un enlace cliqueable es justo lo que usaría una inyección de prompt para llevar al visitante
 * a una página falsa que le pida su API key; así ve a dónde apunta y tiene que copiarlo a propósito.
 */
const renderLink = ({ label, url }) => (label === url ? `<span class="url">${url}</span>` : `${label} (<span class="url">${url}</span>)`);

/** Formato dentro de una línea: código, negrita, cursiva, tachado y enlaces http(s) (como texto). */
function renderInline(text) {
  const codeSpans = [];
  const links = [];
  let html = escapeHtml(text)
    .replace(/`([^`]+)`/g, (_, code) => `${CODE_PLACEHOLDER}${codeSpans.push(code) - 1}${CODE_PLACEHOLDER}`)
    // Los enlaces se apartan antes de dar formato, para que un "_" o "*" de la URL no se vuelva cursiva.
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) => `${LINK_PLACEHOLDER}${links.push({ label, url }) - 1}${LINK_PLACEHOLDER}`);
  html = html
    .replace(/\*\*(.+?)\*\*|__(.+?)__/g, (_, starred, underscored) => `<strong>${starred ?? underscored}</strong>`)
    .replace(/(^|[^*\w])\*(?!\s)(.+?)\*(?!\w)/g, '$1<em>$2</em>')
    .replace(/(^|[^_\w])_(?!\s)(.+?)_(?!\w)/g, '$1<em>$2</em>')
    .replace(/~~(.+?)~~/g, '<del>$1</del>');
  return html
    .replace(/\u0001(\d+)\u0001/g, (_, index) => renderLink(links[index]))
    .replace(/\u0000(\d+)\u0000/g, (_, index) => `<code>${codeSpans[index]}</code>`);
}

const FENCE = /^\s*```/;
const HEADING = /^\s*(#{1,6})\s+(.*)$/;
const HORIZONTAL_RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const LIST_ITEM = /^\s*([-*+]|\d+[.)])\s+(.*)$/;
const BLOCKQUOTE = /^\s*>\s?(.*)$/;
const LIST_CONTINUATION = /^\s{2,}\S/;

export function renderMarkdown(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').replace(CONTROL_CHARACTERS, '').split('\n');
  const html = [];
  let paragraphLines = [];
  let openList = null; // { tag: 'ul' | 'ol', items: [] }

  const closeParagraph = () => {
    if (paragraphLines.length) html.push(`<p>${paragraphLines.map(renderInline).join('<br>')}</p>`);
    paragraphLines = [];
  };
  const closeList = () => {
    if (openList) html.push(`<${openList.tag}>${openList.items.map((item) => `<li>${renderInline(item)}</li>`).join('')}</${openList.tag}>`);
    openList = null;
  };
  const closeBlocks = () => {
    closeParagraph();
    closeList();
  };

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    let match;

    if (FENCE.test(line)) {
      closeBlocks();
      const codeLines = [];
      while (++index < lines.length && !FENCE.test(lines[index])) codeLines.push(lines[index]);
      html.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
    } else if (!line.trim()) {
      closeBlocks();
    } else if ((match = line.match(HEADING))) {
      closeBlocks();
      const level = Math.min(match[1].length + 2, 6); // h3..h6: tamaño acorde a una burbuja de chat
      html.push(`<h${level}>${renderInline(match[2])}</h${level}>`);
    } else if (HORIZONTAL_RULE.test(line)) {
      closeBlocks();
      html.push('<hr>');
    } else if ((match = line.match(LIST_ITEM))) {
      closeParagraph();
      const tag = /\d/.test(match[1]) ? 'ol' : 'ul';
      if (openList && openList.tag !== tag) closeList();
      openList ??= { tag, items: [] };
      openList.items.push(match[2]);
    } else if ((match = line.match(BLOCKQUOTE))) {
      closeBlocks();
      html.push(`<blockquote>${renderInline(match[1])}</blockquote>`);
    } else if (openList && LIST_CONTINUATION.test(line)) {
      openList.items[openList.items.length - 1] += ` ${line.trim()}`;
    } else {
      closeList();
      paragraphLines.push(line);
    }
  }
  closeBlocks();
  return html.join('');
}
