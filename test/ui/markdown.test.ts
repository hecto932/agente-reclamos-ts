// Pruebas del mini-markdown de la UI (public/js/markdown.js es JS puro: se importa tal cual en Node).
import assert from 'node:assert/strict';
import { test } from 'node:test';

// Ruta no literal: TypeScript no intenta tipar el archivo JS de la UI.
const markdownModulePath: string = '../../public/js/markdown.js';
const { renderMarkdown } = (await import(markdownModulePath)) as { renderMarkdown: (text: string) => string };

test('escapa el HTML del modelo antes de dar formato', () => {
  const html = renderMarkdown('<img src=x onerror=alert(1)> **hola**');
  assert.ok(!html.includes('<img'));
  assert.ok(html.includes('&lt;img'));
  assert.ok(html.includes('<strong>hola</strong>'));
});

test('renderiza listas, código y enlaces solo http(s)', () => {
  const html = renderMarkdown('- uno\n- dos\n\n1. a\n\n`x<y`\n\n[ok](https://a.b) [no](javascript:alert(1))');
  assert.ok(html.includes('<ul><li>uno</li><li>dos</li></ul>'));
  assert.ok(html.includes('<ol><li>a</li></ol>'));
  assert.ok(html.includes('<code>x&lt;y</code>'));
  assert.ok(html.includes('<a href="https://a.b"'));
  assert.ok(!html.includes('href="javascript:'));
});

test('bloques de código y títulos', () => {
  assert.equal(renderMarkdown('```\n<b>\n```'), '<pre><code>&lt;b&gt;</code></pre>');
  assert.equal(renderMarkdown('# Título'), '<h3>Título</h3>');
});
