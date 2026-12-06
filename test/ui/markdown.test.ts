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

// ---------- Robustez: el texto del modelo es entrada hostil ----------

test('los caracteres de control no rompen el render ni dejan marcadores internos', () => {
  // \u0000 y \u0001 son los marcadores que usa renderInline para apartar código y enlaces.
  for (const text of ['hola \u00010\u0001 mundo', 'hola \u00005\u0000 mundo', '\u0001\u0001', '`a` \u00000\u0000 [b](https://c.d) \u00010\u0001']) {
    const html = renderMarkdown(text);
    assert.doesNotMatch(html, /[\u0000\u0001]|undefined/, JSON.stringify(text));
  }
  assert.equal(renderMarkdown('hola \u00010\u0001 mundo'), '<p>hola 0 mundo</p>');
  assert.equal(renderMarkdown('a\tb'), '<p>a\tb</p>', 'el tabulador se conserva');
});

/** Generador con semilla: las mismas cadenas en cada corrida. */
function seededRandom(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

const HOSTILE_FRAGMENTS = [
  '<', '>', '"', "'", '&', '`', '*', '**', '_', '__', '~~', '[', ']', '(', ')', '\\', '#', '- ', '> ', '1. ', '```', '---', '\n', ' ', '  ',
  '\u0000', '\u0001', ' ', '0', '1', '9', 'a', 'x_y', '&lt;', '&amp;',
  'https://x.y/', 'http://e.f/?q=1&r=2', 'javascript:alert(1)', 'data:text/html,',
  '<img src=x onerror=alert(1)>', '<script>alert(1)</script>', '</span>', '<span class="url">', '" onmouseover="alert(1)', '<a href="https://x.y">',
];
const ALLOWED_TAGS = /<\/?(?:p|br|strong|em|del|code|pre|ul|ol|li|blockquote|h[3-6]|hr)>|<span class="url">|<\/span>/g;

test('fuzzing: con 5000 textos hostiles nunca lanza y solo salen las etiquetas permitidas, sin atributos del modelo', () => {
  const random = seededRandom(20261205);
  for (let round = 0; round < 5000; round++) {
    const length = 1 + Math.floor(random() * 30);
    let text = '';
    for (let index = 0; index < length; index++) text += HOSTILE_FRAGMENTS[Math.floor(random() * HOSTILE_FRAGMENTS.length)];

    let html = '';
    assert.doesNotThrow(() => (html = renderMarkdown(text)), JSON.stringify(text));
    const withoutAllowedTags = html.replace(ALLOWED_TAGS, '');
    assert.doesNotMatch(withoutAllowedTags, /[<>]/, `etiqueta inesperada con ${JSON.stringify(text)} → ${html}`);
    assert.doesNotMatch(html, /[\u0000\u0001]/, JSON.stringify(text));
    // Cada <span class="url"> que se abre, se cierra: un enlace no puede dejar una etiqueta abierta.
    assert.equal(html.split('<span class="url">').length, html.split('</span>').length, JSON.stringify(text));
  }
});
