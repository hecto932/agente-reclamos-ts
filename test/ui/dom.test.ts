// Utilidades de formato de la UI (public/js/dom.js no toca `document` al cargar).
import assert from 'node:assert/strict';
import { test } from 'node:test';

interface DomModule {
  escapeHtml: (value: unknown) => string;
  formatJson: (value: unknown) => string;
  formatNumber: (value: unknown) => string;
  permissionBadge: (permission: string) => string;
  validationBadge: (validation: string) => string;
  setHtml: (element: { innerHTML: string }, html: string) => void;
  appendHtml: (element: { insertAdjacentHTML: (position: string, html: string) => void }, html: string) => void;
}

// Ruta no literal: TypeScript no intenta tipar el archivo JS de la UI.
const domModulePath: string = '../../public/js/dom.js';
const dom = (await import(domModulePath)) as DomModule;

test('escapeHtml escapa los 5 caracteres peligrosos y tolera null/undefined', () => {
  assert.equal(dom.escapeHtml(`<a href="x" title='y'>&</a>`), '&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;');
  assert.equal(dom.escapeHtml(null), '');
  assert.equal(dom.escapeHtml(undefined), '');
  assert.equal(dom.escapeHtml(42), '42');
});

test('formatJson devuelve JSON con sangría ya escapado', () => {
  assert.equal(dom.formatJson({ a: '<b>' }), '{\n  &quot;a&quot;: &quot;&lt;b&gt;&quot;\n}');
});

test('formatNumber agrupa miles', () => {
  assert.equal(dom.formatNumber(369700), '369,700');
  assert.equal(dom.formatNumber('1500'), '1,500');
});

test('permissionBadge traduce el permiso y conserva la clase en inglés', () => {
  assert.equal(dom.permissionBadge('human_approval'), '<span class="badge permission human_approval">aprobación humana</span>');
  assert.equal(dom.permissionBadge('read'), '<span class="badge permission read">lectura</span>');
  assert.equal(dom.permissionBadge('<x>'), '<span class="badge permission &lt;x&gt;">&lt;x&gt;</span>', 'un valor desconocido se escapa');
});

test('validationBadge marca ok en verde y el resto como error', () => {
  assert.equal(dom.validationBadge('ok'), '<span class="badge ok">ok</span>');
  assert.equal(dom.validationBadge('rechazo_propiedad'), '<span class="badge error">rechazo_propiedad</span>');
});

test('setHtml y appendHtml son la única puerta del HTML: sin Trusted Types (Node) pasan el texto tal cual', () => {
  const element = { innerHTML: 'viejo' };
  dom.setHtml(element, '<b>nuevo</b>');
  assert.equal(element.innerHTML, '<b>nuevo</b>');

  const inserted: [string, string][] = [];
  dom.appendHtml({ insertAdjacentHTML: (position, html) => inserted.push([position, html]) }, '<tr></tr>');
  assert.deepEqual(inserted, [['beforeend', '<tr></tr>']]);
});
