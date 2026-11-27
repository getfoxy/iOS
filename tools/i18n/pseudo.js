'use strict';
/* tools/i18n/pseudo.js — a marked pseudo language, made from the catalog, for the checks.
 *
 * Every catalog key is "translated" to itself between marks (⟦Pay from⟧), and every pattern keeps its {n} values
 * outside the marks (⟦Pay ⟧{0}⟦ from⟧), so after translation anything English still outside the marks was not
 * translated: either the string is not in the catalog, no pattern covers it, or it never went through the
 * translator. It depends on no real translation. */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const OPEN = '⟦', CLOSE = '⟧';
function mark(s) { return s ? OPEN + s + CLOSE : s; }
function markTemplate(tpl) {
  return String(tpl).split(/(\{\d+\})/).map((p) => (/^\{\d+\}$/.test(p) || !p ? p : mark(p))).join('');
}
/** The text with every marked part taken out. */
function unmark(s) {
  let out = String(s == null ? '' : s), prev;
  do { prev = out; out = out.replace(/⟦[^⟦⟧]*⟧/g, ' '); } while (out !== prev);
  return out;
}
function pack(catalog) {
  const exact = {};
  for (const k of Object.keys(catalog.web.exact)) exact[k] = mark(k);
  const patterns = {};
  for (const [k, v] of Object.entries(catalog.web.patterns)) patterns[k] = markTemplate(v);
  const units = {};
  for (const [k, v] of Object.entries(catalog.web.units)) units[k] = v.map(mark);
  const meta = {};
  for (const [k, v] of Object.entries(catalog.web.meta || {})) meta[k] = mark(v);
  return { exact, patterns, units, meta };
}
/** A pack script, as Web/foxy-i18n-<code>.js is, registering the pseudo language under `code`. */
function packScript(catalog, code) {
  return "'use strict';\n(function () {\n  if (typeof window === 'undefined' || !window.FoxyI18n || !window.FoxyI18n.register) return;\n  window.FoxyI18n.register(" +
    JSON.stringify(code) + ', ' + JSON.stringify(pack(catalog)) + ');\n})();\n';
}
/** The real engine (Web/foxy-i18n.js, or `i18nSrc`) in a sandbox, with the pseudo pack active under `code`. */
function engine(catalog, opts) {
  const o = opts || {};
  const code = o.code || 'es';
  const src = o.i18nSrc || fs.readFileSync(path.join(o.root || path.join(__dirname, '..', '..'), 'Web/foxy-i18n.js'), 'utf8');
  const store = { 'foxy.lang': code };
  const win = {
    navigator: { language: code, languages: [code] },
    document: { documentElement: { setAttribute() {}, removeAttribute() {}, getAttribute() { return null; } }, getElementById() { return null; }, createElement() { return {}; }, head: { appendChild() {} }, readyState: 'complete' },
    FoxyStore: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } },
  };
  win.window = win;
  vm.createContext(win);
  vm.runInContext(src, win);
  win.FoxyI18n.register(code, pack(catalog));
  return win.FoxyI18n;
}
module.exports = { OPEN, CLOSE, mark, markTemplate, unmark, pack, packScript, engine };
