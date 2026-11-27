'use strict';
/* tools/i18n/bench.js — how long the translator takes, per call, on the shapes of text a screen gives it.
 *
 *   node tools/i18n/bench.js                     Web/foxy-i18n.js with the real es and ar packs
 *   node tools/i18n/bench.js --src <file>        another copy of the engine (an older commit's, to compare)
 *   node tools/i18n/bench.js --max-ms 10         fail when any single call takes longer than this
 *
 * Every figure is milliseconds per tx call (a set's is for the whole set). Each text is new to the engine when it is
 * timed (a figure or a counter in it changes every round), so a cache of what it has seen does not hide the work. */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..', '..');
const argv = process.argv.slice(2);
const srcAt = argv.indexOf('--src');
const SRC = fs.readFileSync(srcAt >= 0 ? argv[srcAt + 1] : path.join(ROOT, 'Web/foxy-i18n.js'), 'utf8');
const maxAt = argv.indexOf('--max-ms');
const MAX_MS = maxAt >= 0 ? Number(argv[maxAt + 1]) : 0;
const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/i18n/catalog.json'), 'utf8'));

function engine(code) {
  const store = { 'foxy.lang': code };
  const win = {
    navigator: { language: code, languages: [code] },
    document: { documentElement: { setAttribute() {}, removeAttribute() {}, getAttribute() { return null; } }, getElementById() { return null; }, createElement() { return {}; }, head: { appendChild() {} }, readyState: 'complete' },
    FoxyStore: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } },
  };
  win.window = win;
  vm.createContext(win);
  vm.runInContext(SRC, win);
  if (code !== 'en') vm.runInContext(fs.readFileSync(path.join(ROOT, 'Web/foxy-i18n-' + code + '.js'), 'utf8'), win);
  if (win.FoxyI18n.lang() !== code) throw new Error('language not set: ' + win.FoxyI18n.lang());
  return win.FoxyI18n;
}

/* ---------- the texts ---------- */
const exactKeys = Object.keys(CATALOG.web.exact).sort();
const templates = Object.values(CATALOG.web.patterns).filter((t) => /\{\d+\}/.test(t));
const joined = (r) => templates.map((t) => t.replace(/\{(\d+)\}/g, (_, d) => (d === '0' ? '$ ' + r + '.34' : 'Strange')));
/* a screen: 40 strings as a screen gives them: 28 of Foxy's own, spread over the catalog, 8 joined lines and 4 pieces
 * of data (an amount, a name, a host, bitcoin) */
const SCREEN = Array.from({ length: 28 }, (_, i) => exactKeys[Math.floor((i * exactKeys.length) / 28)])
  .concat(Array.from({ length: 8 }, (_, i) => joined(3)[Math.floor((i * templates.length) / 8)]))
  .concat(['$ 10.00', 'Bob', 'strange.example.com', '\u20bf 1,000']);
const NAME = (r) => 'Strange Mint Company ' + r;
const UNKNOWN5 = (r) => 'The river was high this morning. Nobody could cross the old bridge before ' + r + '. A ferry came at noon. '
  + 'It carried forty people across. Then the rain stopped.';
const CRAFTED = (r) => ('Paid. '.repeat(140)).slice(0, 840 - String(r).length) + r;
const PARA900 = (r) => {
  const s = ['The mint answered late today.', 'Your balance is the same as before.', 'Foxy tried again a minute later.',
    'Nothing was taken from the card.', 'The payment is kept on record.', 'A receipt is in your history.',
    'Tap DONE when you have read this.', 'The fee was lower than shown.', 'Ask the receiver to check their wallet.',
    'This phone tries again whenever it connects.'];
  let out = 'Round ' + r + '.';
  for (let i = 0; out.length < 880; i++) out += ' ' + s[i % s.length];
  return out.slice(0, 900);
};

// just under the limit `sentences` gives up at (12): eleven sentences none of which is known
const UNKNOWN11 = (r) => Array.from({ length: 11 }, (_, i) => 'Sentence number ' + (i + 1) + ' of round ' + r + ' says nothing Foxy knows.').join(' ');

function time(fn, rounds) {
  let worst = 0, sum = 0;
  for (let r = 0; r < rounds; r++) {
    const t0 = process.hrtime.bigint();
    fn(r);
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    sum += ms; if (ms > worst) worst = ms;
  }
  return { avg: sum / rounds, worst };
}

const rows = [];
let over = [];
const fmt = (x) => (x < 0.01 ? x.toFixed(4) : x < 1 ? x.toFixed(3) : x.toFixed(2));
for (const code of ['en', 'es', 'ar']) {
  const I = engine(code);
  // warm up the engine's own start (packs indexed, expressions compiled)
  for (let i = 0; i < 3; i++) for (const s of SCREEN) I.tx(s);
  const add = (what, t, single) => {
    rows.push([what + ', ' + code, t.avg, t.worst]);
    if (MAX_MS && single && t.worst > MAX_MS) over.push(what + ', ' + code + ': ' + fmt(t.worst) + ' ms');
  };
  add('A 40-string screen (the set)', time(() => { for (const s of SCREEN) I.tx(s); }, 200), false);
  add('A 40-string screen (slowest string)', (() => { let w = 0; for (const s of SCREEN) { const t = time(() => I.tx(s), 1); if (t.worst > w) w = t.worst; } return { avg: NaN, worst: w }; })(), true);
  if (code === 'en') continue;
  add('A name, no match', time((r) => I.tx(NAME(r)), 300), true);
  const J = joined(0);
  let jsum = 0, jworst = 0;
  for (let r = 0; r < 3; r++) for (const s of joined(r + 7)) { const t = time(() => I.tx(s), 1); jsum += t.worst; if (t.worst > jworst) jworst = t.worst; }
  add('A joined line (' + J.length + ' templates)', { avg: jsum / (J.length * 3), worst: jworst }, true);
  add('An unknown 5-sentence paragraph', time((r) => I.tx(UNKNOWN5(r)), 50), true);
  add('An unknown 11-sentence paragraph', time((r) => I.tx(UNKNOWN11(r)), 20), true);
  add('840 crafted characters ("Paid. " x 140)', time((r) => I.tx(CRAFTED(r)), 10), true);
  add('A 900-character paragraph', time((r) => I.tx(PARA900(r)), 20), true);
}
console.log('ms per call (a set: per set)            avg       slowest');
for (const [w, a, s] of rows) console.log(w.padEnd(48) + (Number.isNaN(a) ? '-' : fmt(a)).padStart(9) + fmt(s).padStart(10));
if (MAX_MS) {
  for (const o of over) console.log('FAIL  over ' + MAX_MS + ' ms: ' + o);
  console.log(over.length ? 'FAIL' : 'ok    no single call over ' + MAX_MS + ' ms');
  process.exit(over.length ? 1 : 0);
}
