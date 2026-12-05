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

test('renderiza listas y código', () => {
  const html = renderMarkdown('- uno\n- dos\n\n1. a\n\n`x<y`');
  assert.ok(html.includes('<ul><li>uno</li><li>dos</li></ul>'));
  assert.ok(html.includes('<ol><li>a</li></ol>'));
  assert.ok(html.includes('<code>x&lt;y</code>'));
});

test('los enlaces del modelo se muestran como texto con la URL visible, nunca como <a>', () => {
  const html = renderMarkdown('[ok](https://a.b/x_y_z?q="1") [no](javascript:alert(1)) [https://c.d](https://c.d) [`k`](http://e.f)');
  assert.ok(!html.includes('<a'));
  assert.ok(!html.includes('href='));
  assert.ok(html.includes('ok (<span class="url">https://a.b/x_y_z?q=&quot;1&quot;</span>)'), html);
  assert.ok(html.includes('<span class="url">https://c.d</span>') && !html.includes('https://c.d ('));
  assert.ok(html.includes('<code>k</code> (<span class="url">http://e.f</span>)'));
  assert.ok(html.includes('[no](javascript:alert(1))'));
});

test('bloques de código y títulos', () => {
  assert.equal(renderMarkdown('```\n<b>\n```'), '<pre><code>&lt;b&gt;</code></pre>');
  assert.equal(renderMarkdown('# Título'), '<h3>Título</h3>');
});
