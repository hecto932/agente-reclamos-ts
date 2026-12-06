// Contrato estático entre index.html, styles.css y public/js: ningún id ni clase queda huérfano tras renombrar.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

const publicDir = new URL('../../public/', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, publicDir), 'utf8');

const html = read('index.html');
const css = read('styles.css');
const scripts = readdirSync(new URL('js/', publicDir)).map((file) => ({ file, source: read(`js/${file}`) }));
const allJs = scripts.map((script) => script.source).join('\n');

const matchesOf = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map((match) => match[1]);

/** Ids que existen: los del HTML y los que crea el JS en sus plantillas. */
const definedIds = new Set([...matchesOf(html, /\bid="([^"]+)"/g), ...matchesOf(allJs, /\bid="([^"$]+)"/g)]);

/** Clases que se usan pero no necesitan regla propia (solo agrupan o se estilan por su contenedor). */
const UNSTYLED_CLASSES = new Set(['chat', 'inspector', 'meter']);

test('cada #id que busca el JS existe en el HTML o lo crea el propio JS', () => {
  for (const { file, source } of scripts) {
    for (const id of matchesOf(source, /(?:query|querySelector(?:All)?)\(['`]#([\w-]+)/g)) {
      assert.ok(definedIds.has(id), `${file}: #${id} no existe`);
    }
  }
});

test('cada pestaña tiene su panel tab-<nombre>', () => {
  for (const tab of matchesOf(html, /data-tab="([^"]+)"/g)) assert.ok(definedIds.has(`tab-${tab}`), tab);
});

test('los ids del HTML son únicos y en inglés (kebab-case ASCII)', () => {
  const ids = matchesOf(html, /\bid="([^"]+)"/g);
  assert.equal(new Set(ids).size, ids.length, 'hay ids repetidos');
  for (const id of ids) assert.match(id, /^[a-z]+(-[a-z]+)*$/, id);
});

test('cada clase fija usada en el HTML o el JS tiene una regla en styles.css', () => {
  const classAttributes = [
    ...matchesOf(html, /class="([^"]+)"/g),
    ...matchesOf(allJs, /class="([^"]+)"/g),
    ...matchesOf(allJs, /className = ['`]([^'`]+)['`]/g),
  ];
  const classes = new Set(
    classAttributes
      .map((value) => value.replace(/\$\{[^}]*\}/g, ' '))
      .flatMap((value) => value.split(/\s+/))
      .filter(Boolean),
  );
  for (const className of classes) {
    if (UNSTYLED_CLASSES.has(className)) continue;
    assert.match(css, new RegExp(`\\.${className}(?![\\w-])`), `.${className} no tiene estilos`);
  }
});

test('no quedan nombres en español en los ids, clases ni variables CSS', () => {
  const spanishNames = /\b(sel-cliente|registro|vuelta|tarjeta|mensajes|medidor|caso|flujo|cola|memoria|datos)\b/;
  for (const id of definedIds) assert.doesNotMatch(id, spanishNames, id);
  for (const variable of matchesOf(css, /(--[\w-]+)\s*:/g)) assert.doesNotMatch(variable, /^--(fondo|borde|texto|acento|radio)\b/, variable);
});

test('el HTML no tiene scripts ni estilos inline (los bloquea la CSP)', () => {
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/);
  assert.doesNotMatch(html, /\son\w+="/, 'manejadores inline como onclick=');
  assert.doesNotMatch(allJs, /style="/, 'atributos style= en las plantillas del JS');
});

test('el HTML entra a la página solo por setHtml/appendHtml de dom.js (la CSP exige Trusted Types)', () => {
  for (const { file, source } of scripts) {
    if (file === 'dom.js') continue;
    assert.doesNotMatch(source, /\.(innerHTML|outerHTML)\s*=|insertAdjacentHTML|document\.write|\beval\(|new Function\(/, `${file} escribe HTML sin pasar por dom.js`);
  }
  const dom = scripts.find((script) => script.file === 'dom.js')!.source;
  assert.match(dom, /createPolicy\('ta-html'/);
  assert.match(html, /require-trusted-types-for 'script'; trusted-types ta-html/, 'la CSP del <meta> exige la misma política');
});
