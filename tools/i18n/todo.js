'use strict';
/* tools/i18n/todo.js — the translators' files, written by tools/i18n/extract.js (and on its own: node tools/i18n/todo.js).
 *
 *   tools/i18n/todo/new-keys.json   every key some language does not have yet, with its English and a note
 *   tools/i18n/todo/GLOSSARY.md     the app's fixed words, as each language already says them
 *
 * A key is "new" when at least one of the 34 packs lacks it (web: Web/foxy-i18n-<code>.js; native:
 * Foxy/<code>.lproj/Localizable.strings), or when every pack still has the English for it (a line that was left in
 * English on purpose before build 4). */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function loadPack(root, code) {
  const file = path.join(root, 'Web', 'foxy-i18n-' + code + '.js');
  if (!fs.existsSync(file)) return null;
  let got = null;
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), { window: { FoxyI18n: { register(c, p) { got = p; } } } });
  return got;
}
function codesOf(catalog) { return catalog.languages.map((l) => l.code).filter((c) => c !== 'en'); }

// The kept-in-English lines of build 3 (the keeper's decision is over: they are translated now).
const ONCE_ENGLISH = [/SIGN IN TO WI-?FI/i, /\bwrite[ -]?off\b/i, /\bwritten off\b/i];

function newKeys(root, catalog, harvest, gen) {
  const X = require('./extract');
  const codes = codesOf(catalog);
  const packs = {};
  for (const c of codes) packs[c] = loadPack(root, c) || { exact: {}, patterns: {} };
  const iosTables = {};
  for (const c of codes) iosTables[c] = X.readStrings(path.join(root, 'Foxy', c + '.lproj', 'Localizable.strings'));
  const missingIn = (has) => codes.filter((c) => !has(c));
  const H = harvest || X.harvest();
  const genByKey = new Map((gen || X.readGenBlock(fs.readFileSync(path.join(root, 'Web/foxy-i18n.js'), 'utf8'))).map((g) => [g.key, g]));
  const out = { web: { exact: {}, patterns: {}, units: {} }, ios: { exact: {}, patterns: {} } };
  for (const [k, en] of Object.entries(catalog.web.exact)) {
    const miss = missingIn((c) => packs[c].exact && packs[c].exact[k]);
    const stillEnglish = ONCE_ENGLISH.some((r) => r.test(k)) && codes.every((c) => !packs[c].exact[k] || packs[c].exact[k] === k);
    if (!miss.length && !stillEnglish) continue;
    const rec = H.exact.get(k) || H.joins.get(k);
    out.web.exact[k] = { en, note: rec ? X.whereNote(rec, k) : noteFor(k), from: rec ? rec.locs.slice(0, 2) : [], missing: miss.length === codes.length ? 'all' : miss };
  }
  for (const [k, en] of Object.entries(catalog.web.patterns)) {
    const miss = missingIn((c) => packs[c].patterns && packs[c].patterns[k]);
    if (!miss.length) continue;
    const rec = H.joins.get(en);
    const g = genByKey.get(k);
    const values = {};
    const args = (rec && rec.args) || [];
    for (const m of en.matchAll(/\{(\d+)\}/g)) {
      const a = args[Number(m[1])];
      let mean = a ? X.argMeaning(a.src) : 'a value the app fills in';
      if (a && a.flag === 't' && /^a value the app fills in/.test(mean)) mean = 'words or a sentence Foxy puts here, already in your language (' + a.src.slice(0, 60) + ')';
      values['{' + m[1] + '}'] = mean;
    }
    out.web.patterns[k] = { en, note: (rec ? X.whereNote(rec, en) : noteFor(en)) + ' Keep every {n}; move it where your language needs it.', values, from: rec ? rec.locs.slice(0, 2) : [], generated: !!g, missing: miss.length === codes.length ? 'all' : miss };
  }
  out.web.units = {};
  for (const [k, pair] of Object.entries(catalog.web.units)) {
    const miss = missingIn((c) => packs[c].units && Array.isArray(packs[c].units[k]) && packs[c].units[k][0] && packs[c].units[k][1]);
    if (!miss.length) continue;
    out.web.units[k] = { en: pair, note: 'a counted word: [one, many], as in "1 ' + pair[0] + '", "2 ' + pair[1] + '". Give [one, many] in your language.', missing: miss.length === codes.length ? 'all' : miss };
  }
  for (const [k, en] of Object.entries(catalog.ios.exact)) {
    const miss = missingIn((c) => iosTables[c].has(k));
    if (!miss.length) continue;
    const rec = H.ios.get(k);
    out.ios.exact[k] = { en, note: 'an iOS system screen (alert, card-tap sheet, Face ID, scanner, reminder).' + (/[A-Z]{2}/.test(k) && k === k.toUpperCase() ? ' ALL CAPS: a title or button.' : ''), from: rec ? rec.locs.slice(0, 2) : [], missing: miss.length === codes.length ? 'all' : miss };
  }
  for (const [k, en] of Object.entries(catalog.ios.patterns)) {
    const miss = missingIn((c) => iosTables[c].has(k));
    if (!miss.length) continue;
    out.ios.patterns[k] = { en, note: 'an iOS system screen. Keep every {n}.', missing: miss.length === codes.length ? 'all' : miss };
  }
  return out;
}
function noteFor(text) {
  return 'text on a screen.' + (/[A-Z]{2}/.test(text) && text === text.toUpperCase() ? ' ALL CAPS: a title or button.' : '');
}

/* ---------- the glossary ---------- */
const TERMS = [
  ['mint', 'the service that holds ecash and pays Lightning for it (a brand-like word: many packs keep "mint")', ['MINT', 'MINTS', 'Mint'], /\bmint\b/i, 'mint'],
  ['ecash', 'digital cash a mint signs; a brand word, kept as "ecash" in most packs', ['ECASH ID'], /\becash\b/i],
  ['sats', 'the smallest unit of bitcoin; never translated', ['SATS'], /\bsats?\b/i, 'sat'],
  ['dollars / bitcoin', 'the two balances', ['DOLLARS', 'BITCOIN'], null],
  ['card', 'a Foxy Card, the NFC payment card', ['FOXY CARD', 'CARD'], /\bcard\b/i, 'card'],
  ['tap', 'touching a card or phone to the phone', ['TAP CARD'], /\btap\b/i],
  ['PIN', "the card's 4-digit code, or Foxy's own lock code", ['SET A FOXY PIN', 'CHANGE PIN'], /\bPIN\b/],
  ['recovery words (seed words)', 'the 12 words that bring a wallet back; the words themselves stay English', ['SHOW MY WORDS', 'VERIFY WORDS'], /\b(recovery words|seed words|seed phrase)\b/i],
  ['change', 'money that comes back after a payment (not "to change")', ['YOUR CHANGE', 'FINISHING CHANGE'], /\bchange\b/i],
  ['till / cashier code', 'point-of-sale: the till, and the codes cashiers use', ['TILL', 'CASHIER CODES', 'Cashier code'], /\b(till|cashier)\b/i],
  ['balance', 'what the wallet holds', ['BALANCE'], /\bbalance\b/i],
  ['wallet', 'Foxy itself, or another app that holds money', ['WALLET'], /\bwallet\b/i],
  ['receive / send', 'the two main actions', ['RECEIVE', 'SEND'], null],
  ['invoice', 'a Lightning payment request', ['RECEIVE INVOICE'], /\binvoice\b/i],
  ['fee', 'what a mint or the network charges', ['FEE'], /\bfee\b/i],
  ['token', 'ecash written out to copy or scan', ['PAYMENT TOKEN', 'A TOKEN'], /\btoken\b/i],
  ['Ecash ID / Foxy ID', 'a contact address for paying someone', ['ECASH ID'], /\b(Ecash ID|Foxy ID)\b/],
  ['limit', "a card's spending limit", ['24HR LIMIT'], /\blimit\b/i],
  ['swap', 'dollars into bitcoin or back, at the mint', ['SWAP', 'Swap'], /\bswap\b/i],
  ['withdraw / deposit', 'money off and onto a card or the wallet', ['WITHDRAW', 'DEPOSIT'], null],
  ['on chain / Lightning', 'the two bitcoin networks; Lightning is a brand word', ['ON-CHAIN', 'LIGHTNING'], /\bon[- ]chain\b/i],
  ['contacts / history', 'menu items', ['CONTACTS', 'HISTORY'], null],
  ['pending', 'not finished yet', ['PENDING'], /\bpending\b/i],
  ['payment', 'one payment in or out', [], /\bpayment\b/i, 'payment'],
  ['claim', 'taking ecash that was sent to you', ['CLAIM NOW'], /\bclaim\b/i],
  ['offline', 'no connection', ['OFFLINE'], /\boffline\b/i],
  ['tip / split', 'tipping at a till, splitting a bill', ['TIP'], /\b(tip|split)\b/i],
  ['buttons', 'the common buttons', ['CONFIRM', 'CANCEL', 'BACK', 'DONE', 'NEXT', 'COPY', 'SHARE', 'SCAN', 'PASTE'], null],
];
function glossary(root, catalog) {
  const codes = codesOf(catalog);
  const packs = {};
  for (const c of codes) packs[c] = loadPack(root, c) || { exact: {}, units: {} };
  const keys = Object.keys(catalog.web.exact);
  const names = Object.fromEntries(catalog.languages.map((l) => [l.code, l.en]));
  const has = (k) => codes.some((c) => packs[c].exact[k] && packs[c].exact[k] !== k) || (catalog.web.exact[k] !== undefined && codes.some((c) => packs[c].exact[k]));
  let md = '# Foxy glossary for translators\n\n';
  md += 'Generated by `node tools/i18n/todo.js` from the language packs as they are now. For each of the app’s fixed terms, how every pack already says it, so new lines use the same words. ';
  md += 'Rules that hold in every language: brand words stay as they are (Foxy, Cashu, Lightning, Tor, Nostr, Face ID, the mint names); sats is never translated; amounts ($ 10.00, ₿ 1,000) are never changed; ALL CAPS stays ALL CAPS where the script has capitals; every {0}, {1} is kept; ar, fa and ur end a question with ؟; no markup is added (a <br> already in the English stays).\n\n';
  for (const [term, what, prefer, re, unit] of TERMS) {
    const cols = prefer.filter((k) => catalog.web.exact[k] !== undefined && codes.some((c) => packs[c].exact[k]));
    if (re && cols.length < 2) {
      const ex = keys.filter((k) => re.test(k) && k.length <= 60 && codes.every((c) => packs[c].exact[k]) && !cols.includes(k)).sort((a, b) => a.length - b.length);
      for (const k of ex) { if (cols.length >= 2) break; cols.push(k); }
    }
    md += '## ' + term + '\n\n' + what + '.\n\n';
    const head = ['Language'].concat(unit ? ['unit (one / many)'] : []).concat(cols.map((k) => '"' + k + '"'));
    md += '| ' + head.join(' | ') + ' |\n|' + head.map(() => '---').join('|') + '|\n';
    for (const c of codes) {
      const p = packs[c];
      const row = [names[c] + ' (' + c + ')'];
      if (unit) row.push(p.units && p.units[unit] ? p.units[unit].join(' / ') : '');
      for (const k of cols) row.push(String(p.exact[k] || '').replace(/\|/g, '\\|').replace(/\n/g, ' '));
      md += '| ' + row.join(' | ') + ' |\n';
    }
    md += '\n';
  }
  void has;
  return md;
}

function write(o) {
  const root = o.root;
  const catalog = o.catalog || JSON.parse(fs.readFileSync(path.join(root, 'tools/i18n/catalog.json'), 'utf8'));
  const dir = path.join(root, 'tools/i18n/todo');
  fs.mkdirSync(dir, { recursive: true });
  const nk = newKeys(root, catalog, o.harvest, o.gen);
  const counts = { webExact: Object.keys(nk.web.exact).length, webPatterns: Object.keys(nk.web.patterns).length, webUnits: Object.keys(nk.web.units).length, iosExact: Object.keys(nk.ios.exact).length, iosPatterns: Object.keys(nk.ios.patterns).length };
  const doc = {
    _: 'Every key a language does not have yet. Translate each "en" into a file {key: translation} (the key is the English for web.exact and ios.exact, the pattern key for patterns) and check it with: node tools/i18n/apply.js <code> <file.json> --check. Glossary: tools/i18n/todo/GLOSSARY.md.',
    counts,
    web: nk.web,
    ios: nk.ios,
  };
  /* The first list went to the translators as it was (commit a747af4a): it is never written over. What changed since
   * (keys added, or whose English changed, and keys no longer wanted) goes to new-keys-2.json, a second batch. */
  const first = path.join(dir, 'new-keys.json');
  if (o.batch) {
    /* a later batch (tools/i18n/extract.js --batch <n>): every key some language lacks now, the lists sent before and
     * the glossary left as they went out */
    const later = Object.assign({ _: 'Batch ' + o.batch + ': the keys some language does not have yet, after the batches before it were applied (same shape as new-keys.json).' }, { counts, web: nk.web, ios: nk.ios });
    fs.writeFileSync(path.join(dir, 'new-keys-' + o.batch + '.json'), JSON.stringify(later, null, 1) + '\n');
    return counts;
  }
  if (!fs.existsSync(first)) fs.writeFileSync(first, JSON.stringify(doc, null, 1) + '\n');
  else {
    const was = JSON.parse(fs.readFileSync(first, 'utf8'));
    const second = { _: 'Keys added or changed since new-keys.json went out (same shape), and keys it had that are no longer wanted (dropped: copy them or leave them out, apply.js only reports them).', counts: {}, web: { exact: {}, patterns: {}, units: {} }, ios: { exact: {}, patterns: {} }, dropped: [] };
    for (const [side, secs] of [['web', ['exact', 'patterns', 'units']], ['ios', ['exact', 'patterns']]]) {
      for (const sec of secs) {
        const now = nk[side][sec] || {}, old = (was[side] && was[side][sec]) || {};
        for (const [k, r] of Object.entries(now)) if (!old[k] || JSON.stringify(old[k].en) !== JSON.stringify(r.en)) second[side][sec][k] = r;
        // (dropped: the code no longer says it, so the catalog no longer has it; a key every pack now has is simply done)
        const inCatalog = side === 'web' ? catalog.web[sec] : catalog.ios[sec];
        for (const k of Object.keys(old)) if (!now[k] && !(inCatalog && Object.prototype.hasOwnProperty.call(inCatalog, k))) second.dropped.push(k);
        second.counts[side + '.' + sec] = Object.keys(second[side][sec]).length;
      }
    }
    second.counts.dropped = second.dropped.length;
    // lines a translator asked to see again, by language (tools/i18n/todo/recheck.json, kept by hand)
    const rc = path.join(dir, 'recheck.json');
    if (fs.existsSync(rc)) { second.recheck = JSON.parse(fs.readFileSync(rc, 'utf8')); second.counts.recheck = Object.values(second.recheck).reduce((a, l) => a + l.length, 0); }
    fs.writeFileSync(path.join(dir, 'new-keys-2.json'), JSON.stringify(second, null, 1) + '\n');
    counts.second = second.counts;
  }
  fs.writeFileSync(path.join(dir, 'GLOSSARY.md'), glossary(root, catalog));
  return counts;
}
module.exports = { write, newKeys, glossary, loadPack, codesOf };
if (require.main === module) console.log(JSON.stringify(write({ root: path.resolve(__dirname, '..', '..') })));
