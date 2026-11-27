'use strict';
/* tools/i18n/apply.js — a translator's file into a language's packs, once it has been checked.
 *
 *   node tools/i18n/apply.js <code> <file.json> [<file2.json> ...]           check, then write Web/foxy-i18n-<code>.js
 *                                                                            and Foxy/<code>.lproj/Localizable.strings
 *   node tools/i18n/apply.js <code> <file.json> [<file2.json> ...] --check   check only; exit 1 and list every problem
 *   ... --partial                                                            write what is there; a key still missing
 *                                                                            is listed, not refused (a batch in parts)
 *   ... --skip-refused                                                       a line that fails a check is listed and
 *                                                                            left out, the rest written (nothing is mended)
 *
 * The file is flat: { key: translation }. A key is the English itself for a web or iOS exact string (one entry where
 * the same English is both), the pattern key for a web pattern ("g_pay_0_from_1x2") or an iOS one ("pat.g.Hold to
 * pay {0}"), and the unit's name for a counted word ("tap", or "unit:tap"), whose value is [one, many]. Several files
 * (new-keys.json's batch, then new-keys-2.json's) are read as one. Optional "_same": [keys] lists translations that are
 * rightly the same as the English (a cognate such as TOTAL in Spanish), which are otherwise refused as left in
 * English. A key the catalog no longer has is reported and skipped, not refused.
 *
 * Refused unless: every key this language still lacks (tools/i18n/todo/new-keys.json, worked out again from the
 * packs) is there; every {0}, {1} of the English is kept, and no other; no markup is added (a <br> of the English
 * may stay); nothing is left in English that is not brand words (tools/i18n/allow.json) or in "_same"; and in ar, fa
 * and ur a question ends with the Arabic question mark. Keys the catalog does not know are refused too. */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const X = require('./extract');
const T = require('./todo');
const RTL = new Set(['ar', 'fa', 'ur']);

function placeholders(s) { return [...String(s).matchAll(/\{(\d+)\}/g)].map((m) => m[1]).sort().join(','); }
function tags(s) { return (String(s).match(/<\/?[a-z][^>]*>|&[a-z#0-9]+;/gi) || []).map((t) => t.toLowerCase()).sort().join(' '); }

/** Every problem with `file` for language `code`, and the entries it would write. */
function check(code, file, opts) {
  const o = opts || {};
  const root = o.root || ROOT;
  const catalog = JSON.parse(fs.readFileSync(path.join(root, 'tools/i18n/catalog.json'), 'utf8'));
  const problems = [];
  if (!catalog.languages.some((l) => l.code === code) || code === 'en') return { problems: ['no such language to translate into: ' + code] };
  const nk = T.newKeys(root, catalog);
  const wants = new Map();      // key -> { where, en }
  const lacks = (rec) => rec.missing === 'all' || (Array.isArray(rec.missing) && rec.missing.includes(code)) || !rec.missing;
  for (const [k, r] of Object.entries(nk.web.exact)) if (lacks(r)) wants.set(k, Object.assign(wants.get(k) || {}, { web: 'exact', en: r.en }));
  for (const [k, r] of Object.entries(nk.web.patterns)) if (lacks(r)) wants.set(k, { web: 'patterns', en: r.en });
  for (const [k, r] of Object.entries(nk.web.units || {})) if (lacks(r)) wants.set('unit:' + k, { web: 'units', en: r.en });
  for (const [k, r] of Object.entries(nk.ios.exact)) if (lacks(r)) wants.set(k, Object.assign(wants.get(k) || {}, { ios: true, en: r.en }));
  for (const [k, r] of Object.entries(nk.ios.patterns)) if (lacks(r)) wants.set(k, Object.assign(wants.get(k) || {}, { ios: true, en: r.en }));
  // a key the file may also fix: anything the catalog has (an existing line put right)
  const unitName = (k, v) => (k.startsWith('unit:') ? k.slice(5) : (Array.isArray(v) && k in catalog.web.units ? k : null));
  const known = (k) => wants.has(k) || k in catalog.web.exact || k in catalog.web.patterns || k in catalog.ios.exact || k in catalog.ios.patterns || (k.startsWith('unit:') && k.slice(5) in catalog.web.units);
  const enOf = (k) => (wants.get(k) && wants.get(k).en) || catalog.web.exact[k] || catalog.web.patterns[k] || catalog.ios.exact[k] || catalog.ios.patterns[k] || (k.startsWith('unit:') ? catalog.web.units[k.slice(5)] : null);
  const same = new Set(Array.isArray(file._same) ? file._same : []);
  const missing = [];
  const unknown = [];
  // a counted word may come as "tap" or as "unit:tap"
  for (const [k, v] of Object.entries(file)) { const u = unitName(k, v); if (u && !k.startsWith('unit:')) { file['unit:' + u] = v; delete file[k]; } }
  for (const k of wants.keys()) if (!Object.prototype.hasOwnProperty.call(file, k)) missing.push(k);
  if (!o.partial) for (const k of missing) problems.push('missing: ' + JSON.stringify(k));
  const before = () => problems.length;
  const badKeys = new Set();
  for (const [k, v] of Object.entries(file)) {
    if (k === '_same') continue;
    if (!known(k)) { unknown.push(k); delete file[k]; continue; }
    const n0 = before();
    checkOne(k, v);
    if (problems.length > n0) badKeys.add(k);
  }
  function checkOne(k, v) {
    const en = enOf(k);
    if (k.startsWith('unit:')) {
      if (!Array.isArray(v) || v.length !== 2 || !v[0] || !v[1] || typeof v[0] !== 'string' || typeof v[1] !== 'string') problems.push('a unit is [one, many]: ' + JSON.stringify(k));
      return;
    }
    if (typeof v !== 'string' || !v.trim()) { problems.push('empty: ' + JSON.stringify(k)); return; }
    if (placeholders(v) !== placeholders(en)) problems.push('placeholders differ (' + (placeholders(en) || 'none') + ' wanted, ' + (placeholders(v) || 'none') + ' given): ' + JSON.stringify(k));
    if (tags(v) !== tags(en) || /<script|javascript:|on\w+\s*=/i.test(v)) problems.push('markup added or lost: ' + JSON.stringify(k));
    if (v === en && !same.has(k) && X.wordsOf(en).length) problems.push('left in English (list it in "_same" if that is right): ' + JSON.stringify(k));
    if (RTL.has(code) && /\?\s*$/.test(en) && !/؟\s*$/.test(v)) problems.push('a question ends with ؟ in ' + code + ': ' + JSON.stringify(k));
  }
  // --skip-refused: the lines refused are listed and left out; the rest is written
  const refused = o.skipRefused ? problems.filter((p) => !/^missing: /.test(p)) : [];
  if (o.skipRefused) { for (const k of badKeys) delete file[k]; problems.length = 0; if (!o.partial) for (const k of missing) problems.push('missing: ' + JSON.stringify(k)); }
  return { problems, catalog, wants, known, missing, unknown, refused };
}

function packPath(root, code) { return path.join(root, 'Web', 'foxy-i18n-' + code + '.js'); }
function sortKeys(o) { const out = {}; for (const k of Object.keys(o).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) out[k] = o[k]; return out; }
/** The pack script again, with `pack` in it: the header of the file as it was, the data written as the packs are. */
function packScript(oldSrc, code, pack) {
  const at = oldSrc.indexOf("  window.FoxyI18n.register(");
  const head = at > 0 ? oldSrc.slice(0, at) : "'use strict';\n(function () {\n  if (typeof window === 'undefined' || !window.FoxyI18n || !window.FoxyI18n.register) return;\n";
  return head + '  window.FoxyI18n.register(' + JSON.stringify(code).replace(/"/g, "'") + ', ' + JSON.stringify(pack, null, 2) + ');\n})();\n';
}

function write(code, file, res, root) {
  const r = root || ROOT;
  const p = packPath(r, code);
  const src = fs.readFileSync(p, 'utf8');
  const pack = T.loadPack(r, code);
  let web = 0, ios = 0;
  const table = X.readStrings(path.join(r, 'Foxy', code + '.lproj', 'Localizable.strings'));
  for (const [k, v] of Object.entries(file)) {
    if (k === '_same') continue;
    if (k.startsWith('unit:')) { pack.units[k.slice(5)] = v; web++; continue; }
    if (k in res.catalog.web.exact) { pack.exact[k] = v; web++; }
    if (k in res.catalog.web.patterns) { pack.patterns[k] = v; web++; }
    if (k in res.catalog.ios.exact || k in res.catalog.ios.patterns) { table.set(k, v); ios++; }
  }
  pack.exact = sortKeys(pack.exact);
  pack.patterns = sortKeys(pack.patterns);
  fs.writeFileSync(p, packScript(src, code, pack));
  X.writeStrings(path.join(r, 'Foxy', code + '.lproj', 'Localizable.strings'), table);
  return { web, ios };
}

function main() {
  const [code, ...files] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const only = process.argv.includes('--check');
  const partial = process.argv.includes('--partial');
  if (!code || !files.length) { console.log('usage: node tools/i18n/apply.js <code> <file.json> [<file2.json> ...] [--check] [--partial]'); process.exit(2); }
  const filePath = files.join(' + ');
  const file = {};
  for (const f of files) {
    let one;
    try { one = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { console.log('refused: ' + f + ' is not JSON (' + e.message + ')'); process.exit(1); }
    if (!one || typeof one !== 'object' || Array.isArray(one)) { console.log('refused: ' + f + ' is not {key: translation}'); process.exit(1); }
    if (Array.isArray(one._same)) file._same = (file._same || []).concat(one._same);
    for (const [k, v] of Object.entries(one)) if (k !== '_same') file[k] = v;
  }
  const skipRefused = process.argv.includes('--skip-refused');
  const res = check(code, file, { partial, skipRefused });
  if (res.refused.length) {
    console.log('refused and left out: ' + res.refused.length + ' lines');
    for (const p of res.refused) console.log('  ' + p);
  }
  if (res.unknown && res.unknown.length) {
    console.log('note: ' + res.unknown.length + ' keys the catalog no longer has, skipped: ' + res.unknown.slice(0, 20).map((k) => JSON.stringify(k)).join(', ') + (res.unknown.length > 20 ? ' ...' : ''));
  }
  if (partial && res.missing && res.missing.length) console.log('note: ' + res.missing.length + ' keys still missing for ' + code + ' (written without them, --partial)');
  if (res.problems.length) {
    console.log('refused: ' + res.problems.length + ' problems in ' + filePath + ' for ' + code);
    for (const p of res.problems.slice(0, 200)) console.log('  ' + p);
    if (res.problems.length > 200) console.log('  ... and ' + (res.problems.length - 200) + ' more');
    process.exit(1);
  }
  const have = Object.keys(file).length - ('_same' in file ? 1 : 0);
  if (only) { console.log('ok: ' + code + ' ' + have + ' entries checked, ' + res.wants.size + ' wanted, ' + (res.missing.length ? res.missing.length + ' still missing' : 'all there')); return; }
  const n = write(code, file, res);
  console.log('wrote ' + n.web + ' web entries to Web/foxy-i18n-' + code + '.js and ' + n.ios + ' to Foxy/' + code + '.lproj/Localizable.strings');
  console.log('then: python3 tools/pack-index.py && node tests/i18n-all.js --lang ' + code);
}
module.exports = { check, write, packScript };
if (require.main === module) main();
