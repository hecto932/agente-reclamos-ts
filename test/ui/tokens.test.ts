// Los tokens de color de public/styles.css son los del Design System (design/tokens.json): no se separan.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const tokens = JSON.parse(read('design/tokens.json'));
const css = read('public/styles.css');

/** --nombre: light-dark(claro, oscuro); → { claro, oscuro }. Admite rgba(...) adentro. */
function cssColor(name: string) {
  const match = new RegExp(`--${name}:\\s*light-dark\\((.+)\\);`).exec(css);
  if (!match) return null;
  const parts = match[1].split(/,\s*(?![^()]*\))/);
  return { light: parts[0].trim(), dark: parts[1].trim() };
}

test('cada color del Design System está en styles.css con sus valores claro y oscuro', () => {
  assert.deepEqual(tokens.color.themes.map((theme: { id: string }) => theme.id), ['light', 'dark']);
  for (const token of tokens.color.tokens) {
    assert.deepEqual(cssColor(token.name), token.value, `--${token.name}`);
  }
});

test('espaciado y radios del Design System están en styles.css', () => {
  for (const family of ['spacing', 'radius']) {
    for (const token of tokens[family].tokens) assert.match(css, new RegExp(`--${token.name}: ${token.value};`), `--${token.name}`);
  }
});

test('todos los tokens tienen una nota de uso y los nombres son válidos', () => {
  for (const family of ['color', 'spacing', 'radius', 'shadow']) {
    for (const token of tokens[family].tokens) {
      assert.match(token.name, /^[a-z][a-z0-9-]*$/, token.name);
      assert.ok(token.usage?.length > 10, `${token.name} sin uso`);
    }
  }
});

test('styles.css no usa colores sueltos fuera del bloque de tokens', () => {
  const afterTokens = css.slice(css.indexOf('[data-theme="dark"]'));
  const looseColors = afterTokens.match(/#[0-9a-f]{3,8}\b/gi) ?? [];
  assert.deepEqual(looseColors, []);
});
