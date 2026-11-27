'use strict';
/* i18n-sweep.js — no screen keeps English in another language: every view drawn, in a marked pseudo language.
 *
 *   node tests/i18n-sweep.js             every view of tests/render-snapshots.js, in the pseudo language (as es)
 *   node tests/i18n-sweep.js --rtl       the same as a right-to-left language (as ar)
 *   node tests/i18n-sweep.js --list      print every leftover with its views, and do not fail
 *
 * The pseudo pack (tools/i18n/pseudo.js) maps every catalog key to itself between marks, ⟦like this⟧, and keeps
 * a pattern's values outside them, so it needs no real translation: after the page is drawn, any English word
 * outside the marks is text that did not go through the translator, or that the catalog and its patterns do not
 * cover. Data stays outside the marks too, rightly (names, notes, mint names, hosts, amounts the stand-in wallet
 * puts on screen): DATA below names it, and nothing else may be there. This is the net for what the static harvest
 * (tools/i18n/extract.js, checked in tests/i18n-all.js) cannot see.
 *
 * It reuses the view list of tests/render-snapshots.js (everything before its final `(async () => {`). */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Module = require('module');

const ROOT = path.join(__dirname, '..');
const RTL = process.argv.includes('--rtl');
const LIST = process.argv.includes('--list');
const CODE = RTL ? 'ar' : 'es';
const pseudo = require('../tools/i18n/pseudo');
const X = require('../tools/i18n/extract');
const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/i18n/catalog.json'), 'utf8'));

/* ---------- what may rightly stay outside the marks ---------- */
// brand and protocol words (tools/i18n/allow.json), and these: words of data, never of Foxy's
const BRAND = new Set([...X.ALLOW_WORDS, 'macadamia', 'minibits', 'nutshell', 'flash', 'testnut', 'mutinynet', 'kashu', 'mint21']);
// what the stand-in wallet and the views of render-snapshots put on screen as a person's own data: contact and
// payer names, notes, card and bill names, mint names, sample words. Never Foxy's words.
const DATA = new Set(['bob', 'alice', 'zed', 'carol', 'ana', 'ben', 'dave', 'eve', 'stub', 'example']);
let DICT = null;
function dict() {
  if (DICT) return DICT;
  DICT = new Set();
  try { for (const w of fs.readFileSync('/usr/share/dict/words', 'utf8').split('\n')) if (w.length >= 3 && w === w.toLowerCase()) DICT.add(w); } catch (e) { DICT = null; }
  return DICT;
}
/** The English words left outside the marks in a piece of drawn text. */
const ALLOWED_PHRASES = [...X.ALLOW_STRINGS].filter((p) => /\s/.test(p)).sort((a, b) => b.length - a.length);
/* What the views themselves hand the page as data: every string written in tests/render-snapshots.js (a row's name
 * and time, a note, a mint's host, a card's name). The stand-in wallet gives the page these as they are, where the
 * real wallet would give its own words, which the static harvest covers. Taken out of the drawn text before it is
 * looked at, longest first. */
const FIXTURE_TEXT = (() => {
  const src = fs.readFileSync(path.join(ROOT, 'tests', 'render-snapshots.js'), 'utf8');
  const out = new Set();
  for (const m of src.matchAll(/'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"/g)) {
    const t = (m[1] != null ? m[1] : m[2]).replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\(.)/g, '$1').trim();
    if (t.length >= 3 && /[A-Za-z]{2}/.test(t) && !/^(?:screen|state|name|dir|time|sats|fee|rail|hash|memo|label|kind|flow)$/.test(t)) out.add(t);
  }
  // and the names a mint's host gives it on screen ("strange.example.com" is Strange, STRANGE)
  for (const t of [...out]) for (const m of t.matchAll(/\b(?:[a-z0-9-]+\.)+(?:com|cash|me|io|net|org|example|test|space|xyz)\b/gi)) {
    for (const label of m[0].split('.').slice(0, -1)) if (label.length >= 3) out.add(label.charAt(0).toUpperCase() + label.slice(1));
  }
  return [...out].sort((a, b) => b.length - a.length);
})();
const FIXTURE_UPPER = FIXTURE_TEXT.map((t) => t.toUpperCase()).filter((t) => !FIXTURE_TEXT.includes(t));
function leftWords(text) {
  let t0 = pseudo.unmark(text).replace(/\S+@\S+|https?:\/\/\S+|\b(?:[\w-]+\.)+[a-z]{2,}(?:\/\S*)?|\b(?:lnbc|lntb|cashu[AB]|creq[AB])[\w\u2026]*/gi, ' ');
  for (const p of ALLOWED_PHRASES) t0 = t0.split(p).join(' ');
  for (const f of FIXTURE_TEXT) if (t0.includes(f)) t0 = t0.split(f).join(' ');
  for (const f of FIXTURE_UPPER) if (t0.includes(f)) t0 = t0.split(f).join(' ');
  const t = t0
    .replace(/https?:\/\/\S+|\S+@\S+|\b[0-9a-f]{12,}\b|\b(?:[\w-]+\.)+[a-z]{2,}(?:\/\S*)?/gi, ' ')
    .replace(/\b(?:cashu[AB]|creq[AB]|lnbc|lntb|bc1|tb1|npub1|ecashid1|foxyid1)\w*/gi, ' ');
  const ws = t.match(/[A-Za-z][A-Za-z'’]*[A-Za-z]|[A-Za-z]/g) || [];
  const d = dict();
  return ws.filter((w) => {
    const lw = w.toLowerCase().replace(/[’']s$/, '');
    if (lw.length < 3 || BRAND.has(lw) || DATA.has(lw)) return false;
    return d ? d.has(lw) : true;
  });
}

/* Known and not fixed yet (build 4): lines a screen glues together at run time from several functions' words and
 * figures, where no one pattern can match and the code has not been reshaped yet. Each is named, with why; a known
 * line that no view draws any more fails the test, so the list only shrinks. Anything not on it fails. */
const KNOWN = [
  [/^2 Days$/, 'fcRestore: a card\u2019s lock time, "2 Days", made by a duration helper in capitals'],
  [/tokens you sent, .* have not been claimed/, 'restore check: a list sentence pushed piece by piece (14-reconcile-seed-restore.js)'],
  [/^< \$ [\d.]+ (?:given )?back$/, 'txDetail change line: "< " + figure + a word chosen two functions away'],
  [/^A per tap limit is the most this card pays/, 'fcLimits: the explanation and its figures joined over several lines of code'],
  [/^(?:\u27e6At \u27e7)?At Minibits.*more is here than they explain/, 'history audit: one paragraph per mint, joined with the mint name in front'],
  [/^CASHU-MINT-OF-THE-NORTHERN-VALLEY$/, 'a mint\u2019s own long name (data of the view)'],
  [/^Carol sent you /, 'Ecash ID payment at another mint: the payer\u2019s name, the figure and a second sentence joined'],
  [/^Claiming at a new mint$/, 'loader: the words are made from a word and a mint place in the loader code'],
  [/^For \$ [\d.,]+ at \$ [\d.,]+, this phone\u2019s price, seen /, 'reqOffer: figure, price and age joined across functions'],
  [/^Per second limit$/, 'card history: the row name of a limit change, given by the card\u2019s log entry'],
  [/^The payment could not be routed\./, 'card melt refused: the mint\u2019s own words with Foxy\u2019s ending'],
  [/^The phone\u27e6 did not answer\.\u27e7$/, 'importSeed error: the subject comes from a name the wallet passes'],
  [/^This phone could not settle the /, 'card payment past its date: amount and date inside a three-sentence reason'],
  [/^This phone took this ecash\./, 'claim failed: figure joined after the sentence'],
  [/ \u00b7 (?:BRING IT HOME|KEEP IT THERE)$/, 'other mints: a mint host and the choice made, one line shown as data'],
  [/sent signatures that do not match the keys it publishes\. \u27e7The payment went through/, 'invalid signatures, two reasons joined'],
  [/^\u20bf 1 = \$ [\d,.]+, seen /, 'two balances detail: the price and its age joined'],
  [/^\u27e6A terminal asked this card for more than its limit allows/, 'card log: paragraphs and a tap list joined (26f-flashcard.js fcLogBlocked)'],
  [/^\u27e6FEE \u27e7ON THE NEXT SCREEN$/, 'PAY FROM: FEE + a word chosen in another function'],
  [/^\u27e6Kept by the card itself\./, 'card log: paragraphs and a tap list joined, with the dates'],
  [/^\u27e6The card can still spend \u27e7/, 'card day limit: the reason and its date joined'],
  [/^\u27e6The mint would not take the card\u2019s signature for the \u27e7/, 'card payment refused: the reason with two more sentences joined'],
  [/^\u27e6This card keeps its time by Bitcoin blocks/, 'card log: paragraphs and a tap list joined'],
  [/^\u27e6To pay \u27e7\u20bf [\d,]+ for \$ [\d.]+ at /, 'card PIN pad: figures, price and age joined across functions'],
  [/^\u27e6WARNING: This is based on the price of Bitcoin \u27e7\d+h ago\u27e6\.\u27e7$/, 'amount screen: the age written "2h ago" by the price clock'],
];

/* ---------- drawing every view ---------- */
async function sweep() {
  const file = path.join(ROOT, 'tests', 'render-snapshots.js');
  let src = fs.readFileSync(file, 'utf8');
  const cut = src.lastIndexOf('(async () => {');
  src = src.slice(0, cut).replace(/process\.argv\.includes\('--update'\)/, 'false').replace(/process\.argv\.includes\('--vals'\)[^;]*;/, 'null;');
  const I18N = fs.readFileSync(path.join(ROOT, 'Web/foxy-i18n.js'), 'utf8');
  const PACK = pseudo.packScript(CATALOG, CODE);
  const hook = "run(RENDERER);\n  return { dom, w, errors };";
  const hook2 = "const w = dom.window;\n  w.matchMedia";
  if (!src.includes(hook) || !src.includes(hook2)) throw new Error('tests/render-snapshots.js mount() is not shaped as this test expects');
  src = src.replace(hook, "run(RENDERER);\n  w.__sweepI18n();\n  return { dom, w, errors };");
  src = src.replace(hook2, "const w = dom.window;\n  w.__sweepI18n = () => { try { w.localStorage.setItem('foxy.lang', SWEEP_LANG); } catch (e) {}\n" +
    "    Object.defineProperty(w.navigator, 'language', { value: SWEEP_LANG, configurable: true });\n" +
    "    Object.defineProperty(w.navigator, 'languages', { value: [SWEEP_LANG], configurable: true });\n" +
    "    const d = w.document; Object.defineProperty(d, 'readyState', { value: 'complete', configurable: true });\n" +
    "    try { w.eval(SWEEP_I18N); w.eval(SWEEP_PACK); } finally { delete d.readyState; } };\n  w.matchMedia");
  const tail = `
return (async () => {
  const { w, errors } = mount();
  for (let t = 0; t < 100 && !w.__logic; t++) await wait(100);
  await wait(600);
  if (!w.__logic) throw new Error('the app did not mount ' + errors.join(' | '));
  if (w.FoxyI18n.lang() !== SWEEP_LANG) throw new Error('language not set: ' + w.FoxyI18n.lang());
  const logic = w.__logic;
  const initial = Object.assign({}, logic.state);
  const baseline = new Set([...w.document.body.children]);
  try { w.sessionStorage.setItem('foxyBallRolled', '1'); } catch (e) {}
  const screens = [...new Set([...app.matchAll(/sc === '([A-Za-z0-9]+)'/g)].map((m) => m[1]))].sort();
  const popups = Object.keys(initial).filter((k) => /Open$/.test(k) && typeof initial[k] === 'boolean').sort();
  const views = [['home (first render)', {}]]
    .concat(screens.map((s) => ['screen ' + s, { state: { screen: s, stack: [] } }]))
    .concat(popups.map((p) => ['popup ' + p, { state: { screen: 'home', stack: [], [p]: true } }]))
    .concat(representative(logic), cards(), cashuIdViews(), histMintViews(), mintRemoveViews(), histFindViews(), cardHistViews());
  const seen = new Set();
  const items = [];
  const ATTRS = ['placeholder', 'aria-label', 'title', 'alt', 'aria-description', 'label'];
  const walk = (root, view) => {
    const tw = w.document.createTreeWalker(root, 4 | 1);
    let n;
    const push = (text, kind) => { if (SWEEP_DEBUG && SWEEP_DEBUG.test(text)) console.log('debug ' + view + ': ' + JSON.stringify(text)); text = text.replace(/\\s+/g, ' ').trim(); if (text) items.push({ view, text, kind }); };
    while ((n = tw.nextNode())) {
      if (n.nodeType === 3) { const p = n.parentElement; if (p && !/^(script|style)$/i.test(p.localName)) push(n.nodeValue, 'text'); }
      else {
        for (const a of ATTRS) { const v = n.getAttribute(a); if (v) push(v, a); }
        if (n.localName === 'input' && /^(button|submit)$/i.test(n.type)) push(n.value || '', 'value');
      }
    }
  };
  for (const [label, view] of views) {
    if (seen.has(label)) continue; seen.add(label);
    for (const k of INSTANCE) delete logic[k];
    if (view.wallet) w.FoxyWallet = wallet(view.wallet === true ? null : view.wallet); else delete w.FoxyWallet;
    if (view.before) view.before(logic, w);
    if (view.state) {
      const patch = {};
      for (const k of Object.keys(logic.state)) if (!(k in initial)) patch[k] = undefined;
      try { logic.setState(Object.assign(patch, initial, view.state)); } catch (e) {}
    }
    if (view.call) { try { await view.call(logic, w); } catch (e) {} }
    await wait(60);
    const root = w.document.getElementById('dc-root');
    const overlays = [...w.document.body.children].filter((el) => !baseline.has(el) && el.localName !== 'script');
    if (root) walk(root, label);
    for (const el of overlays) { walk(el, label); el.remove(); }
    if (view.after) view.after(logic, w);
  }
  return { views: seen.size, items };
})();`;
  const wrapper = '(function (require, __dirname, process, SWEEP_LANG, SWEEP_I18N, SWEEP_PACK, SWEEP_DEBUG) {\n' + src + tail + '\n})';
  const req = Module.createRequire(file);
  const fn = vm.runInThisContext(wrapper, { filename: file });
  return fn(req, path.join(ROOT, 'tests'), process, CODE, I18N, PACK, process.env.SWEEP_DEBUG ? new RegExp(process.env.SWEEP_DEBUG) : null);
}

(async () => {
  const t0 = Date.now();
  const { views, items } = await sweep();
  const left = new Map();     // text -> { kinds, views, words }
  for (const it of items) {
    const ws = leftWords(it.text);
    if (!ws.length) continue;
    let r = left.get(it.text);
    if (!r) { r = { kinds: new Set(), views: [], words: ws }; left.set(it.text, r); }
    r.kinds.add(it.kind);
    if (r.views.length < 3 && !r.views.includes(it.view)) r.views.push(it.view);
  }
  const known = new Map();
  for (const [text] of [...left]) {
    const plain = text.replace(/[\u2066-\u2069]/g, '');     // (the isolates a right-to-left language puts round values)
    const k = KNOWN.find(([re]) => re.test(plain));
    if (k) { known.set(k[0].source, (known.get(k[0].source) || 0) + 1); left.delete(text); }
  }
  const stale = KNOWN.filter(([re]) => !known.has(re.source));
  const marked = items.filter((it) => it.text.includes(pseudo.OPEN)).length;
  console.log((RTL ? 'rtl ' : '') + views + ' views, ' + items.length + ' strings drawn, ' + marked + ' through the translator, ' + left.size + ' left in English (' + Math.round((Date.now() - t0) / 1000) + ' s)');
  let n = 0;
  for (const [text, r] of [...left.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    if (!LIST && n++ >= 80) { console.log('      ... and ' + (left.size - 80) + ' more (--list for all)'); break; }
    console.log((LIST ? '' : 'FAIL  ') + JSON.stringify(text) + '  [' + [...r.kinds].join(',') + '] words: ' + r.words.join(' ') + '  on: ' + r.views.join(' | '));
  }
  console.log('      ' + [...known.values()].reduce((a, b) => a + b, 0) + ' strings on the known list (' + known.size + ' of ' + KNOWN.length + ' entries)');
  for (const [re, why] of stale) console.log('FAIL  a known line no view draws any more: take it off the list: ' + re.source + ' (' + why + ')');
  const ok = views > 600 && marked > 1000 && left.size === 0 && !stale.length;
  if (!ok && views <= 600) console.log('FAIL  only ' + views + ' views were drawn');
  if (!ok && marked <= 1000) console.log('FAIL  only ' + marked + ' strings went through the translator: the pseudo language did not take');
  console.log(ok ? 'ok    no view keeps English in the pseudo language' : (LIST ? 'listed' : 'FAIL  ' + left.size + ' strings stay English'));
  process.exit(ok || LIST ? 0 : 1);
})().catch((e) => { console.log('FAIL  ' + (e && e.stack || e)); process.exit(1); });
