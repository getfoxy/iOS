'use strict';
/* i18n-all.js — Automated multi-language localization verification for Foxy.
 *
 *   NODE_PATH=/path/to/node_modules node tests/i18n-all.js            # checks all shipped packs in PACK_FILES
 *   NODE_PATH=/path/to/node_modules node tests/i18n-all.js --lang es  # checks one specific language code
 *
 * Verifies catalog completeness, placeholder parity, smoke/XSS safety,
 * Apple InfoPlist/Localizable .strings validity (plutil + UTF-8 XML round-trip),
 * O(n) trim performance (no ReDoS), RTL bidi isolation, FoxyReceiving/FoxyMoving/
 * FoxyLegal/FoxyGate overlays, QRScannerViewController canonical English errors,
 * and live React/foxy-render user-data isolation (txParty, fcTitle, flRows,
 * histFMints, contacts, notes, mints). */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');
require('./page-store');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/i18n/catalog.json'), 'utf8'));
const I18N_SRC = fs.readFileSync(path.join(ROOT, 'Web/foxy-i18n.js'), 'utf8');
const MARKUP = fs.readFileSync(path.join(ROOT, 'build/markup.html'), 'utf8');
const RENDER_SRC = fs.readFileSync(path.join(ROOT, 'build/foxy-render.js'), 'utf8');
const APP_SRC = fs.readFileSync(path.join(ROOT, 'build/foxy-app.js'), 'utf8');
const LEGAL_SRC = fs.readFileSync(path.join(ROOT, 'Web/foxy-legal.js'), 'utf8');
const GATE_SRC = fs.readFileSync(path.join(ROOT, 'Web/foxy-tor-gate.js'), 'utf8');
const RECV_PROG_SRC = fs.readFileSync(path.join(ROOT, 'Web/foxy-receive-progress.js'), 'utf8');
const MOVE_PROG_SRC = fs.readFileSync(path.join(ROOT, 'Web/foxy-move-progress.js'), 'utf8');
const REACT_SRC = fs.readFileSync(path.join(ROOT, 'build/shell/assets/react-18.3.1.production.min.js'), 'utf8');
const REACT_DOM_SRC = fs.readFileSync(path.join(ROOT, 'build/shell/assets/react-dom-18.3.1.production.min.js'), 'utf8');

// Parse --lang flag if present
const langArgIdx = process.argv.indexOf('--lang');
const singleLang = langArgIdx >= 0 ? process.argv[langArgIdx + 1] : null;
/* --english-copy: every key a pack lacks is taken as its English, as though translated. With it the run passes when
 * the only thing wrong is translations not delivered yet; without it, a missing translation fails as always. */
const ENGLISH_COPY = process.argv.includes('--english-copy');

let passed = 0, failed = 0;
function check(cond, name, detail) {
  if (cond) {
    passed++;
    console.log('ok    ' + name);
  } else {
    failed++;
    console.log('FAIL  ' + name + (detail ? ' — ' + detail : ''));
  }
}

const BANNED_SMOKE = ['kyc', 'plaid', 'fygaro', 'jkName', 'cardHub', 'bizVals', 'leaflet', 'cartocdn', 'nomoreinflation', '/Users/', 'getflash'];
const PLACEHOLDER_RE = /\{(\d+)\}/g;
function placeholdersOf(s) {
  return Array.from(String(s).matchAll(PLACEHOLDER_RE), (m) => m[1]).sort().join(',');
}

// 1. Catalog sanity
check(CATALOG.languages.length === 35, 'catalog defines all 35 languages', 'got ' + CATALOG.languages.length);
const rtlCodes = CATALOG.languages.filter((l) => l.dir === 'rtl').map((l) => l.code).sort();
check(rtlCodes.join(',') === 'ar,fa,ur', 'catalog marks ar, fa, ur as RTL', rtlCodes.join(','));

// 1b. Every English string the code can show is in the catalog: a key, covered by a pattern, or on the short allow list
// (tools/i18n/allow.json). Joined strings ('Pay ' + x + ' from') count only when a pattern covers the whole of them.
// Language-independent: the real engine decides, with a marked pseudo pack (tools/i18n/pseudo.js). The harvest is
// tools/i18n/extract.js; `node tools/i18n/extract.js` adds what is missing.
{
  const X = require('../tools/i18n/extract');
  const H = X.harvest();
  const r = X.plan(CATALOG, I18N_SRC, H);
  const show = (list, map) => list.slice(0, 6).map((t) => JSON.stringify(t) + ' (' + map.get(t).locs[0] + ')').join(' | ');
  check(H.exact.size > 1500 && H.joins.size > 500, 'the harvest finds the app\u2019s strings', H.exact.size + ' whole, ' + H.joins.size + ' joined');
  check(r.missingExact.length === 0, 'every whole string the code can show is a catalog key or matches a pattern (' + H.exact.size + ')',
    r.missingExact.length + ' not: ' + show(r.missingExact, H.exact) + ' — run node tools/i18n/extract.js');
  check(r.missingJoins.length === 0, 'every joined string the code builds is covered by a pattern (' + H.joins.size + ')',
    r.missingJoins.length + ' not: ' + show(r.missingJoins, H.joins) + ' — run node tools/i18n/extract.js');
  check(r.missingIos.length + r.missingIosJoins.length === 0, 'every word the page sends to iOS is a catalog ios key (' + (H.ios.size + H.iosJoins.size) + ')',
    r.missingIos.concat(r.missingIosJoins).slice(0, 6).join(' | '));
  // the generated patterns in Web/foxy-i18n.js and the catalog's templates are one list
  const gen = X.readGenBlock(I18N_SRC);
  const genOff = gen.filter((g) => CATALOG.web.patterns[g.key] !== g.tpl).map((g) => g.key);
  check(gen.length > 0 && genOff.length === 0, 'Web/foxy-i18n.js GEN_PATTERNS match catalog.json web.patterns (' + gen.length + ')', genOff.slice(0, 5).join(', '));
  // a pattern catches the joined sentence it was made for, and nothing of it is left in English (with the pseudo pack)
  const P = require('../tools/i18n/pseudo');
  const I = P.engine(CATALOG, { i18nSrc: I18N_SRC });
  check(X.leftover(I.tx('Pay $ 5.00 from')).length === 0 && I.tx('Pay $ 5.00 from').includes('$ 5.00'), 'a joined line ("Pay {0} from") is translated whole, its value kept', I.tx('Pay $ 5.00 from'));
  check(I.tx('How much to receive?') !== 'How much to receive?' && I.tx('What do you want to receive?') !== 'What do you want to receive?',
    'the keeper\u2019s two lines (SET AMOUNT, CURRENCY) are in the catalog');
  // right to left: a value inside a translated sentence is isolated (U+2068 ... U+2069); left to right it is not touched
  const Iar = P.engine(CATALOG, { i18nSrc: I18N_SRC, code: 'ar' });
  check(Iar.tx('Pay $ 5.00 from').includes('\u2068$ 5.00\u2069') && !I.tx('Pay $ 5.00 from').includes('\u2068'),
    'a value in a pattern is isolated in right-to-left languages only', Iar.tx('Pay $ 5.00 from'));
  check(Iar.tx('SEND TO \u2066Alice\u2069').split('\u2068').length === 1, 'a value already isolated is not isolated twice');
}

// 2. QRScannerViewController keeps canonical English ScanError (bridge protocol safety)
const qrSrc = fs.readFileSync(path.join(ROOT, 'Foxy/Scanner/QRScannerViewController.swift'), 'utf8');
check(qrSrc.includes('case .cancelled: return "Cancelled."') && !qrSrc.includes('case .cancelled: return FoxyLang.t('),
  'QRScannerViewController keeps ScanError.cancelled canonical English');

// 3. Extract all static visible texts & attrs from build/markup.html once
const staticDom = new JSDOM('<!doctype html><html><body>' + MARKUP + '</body></html>');
const SKIP_STATIC = new Set([
  'FOXY', 'BITCOIN', 'LIGHTNING', 'CASHU', 'TOR', 'ORBOT', 'VPN', 'QR', 'NFC', 'PIN',
  'BTC', 'USD', 'SATS', 'OK', 'N/A', 'ECASH', 'ECASH ID', 'FOXY CARD', 'FOXY WALLET',
  'APPLE', 'TESTFLIGHT', 'RIVER', 'STRIKE', 'COINBASE', 'CASH APP', 'KRAKEN', 'ROBINHOOD',
  'VENMO', 'ZELLE', 'PAYPAL', 'WISE', 'REVOLUT', 'IBAN', 'SWIFT', 'SEPA', 'ACH', 'WIRE',
  'MEMPOOL', 'NOSTR', 'NIP-05', 'LNURL', 'BOLT11', 'BOLT12', 'P2PK', 'NUT-13', 'BIP-39',
  'iOS', 'iPhone', 'Face ID', 'Touch ID', 'Bluetooth', 'Wi-Fi', 'HTTPS', 'HTTP', 'DNS',
  'AUTO', 'MINTS', 'MINT', 'OK!', '?', '!', '·', '•', '—', '-', '+', '×', '÷', '=', '.', ',', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '$', '₿', '%', '⌫', '✓', '✕', '★', '☆',
  'getfoxy.io', 'getfoxy.io/terms', 'getfoxy.io/privacy', 'name@email.com',
]);
function collectMarkupStatic() {
  const texts = new Set();
  const attrs = new Set();
  const doc = staticDom.window.document;
  const walk = (node) => {
    if (node.nodeType === 3) {
      const parent = node.parentElement && node.parentElement.tagName;
      if (parent === 'STYLE' || parent === 'SCRIPT') return;
      const raw = node.nodeValue || '';
      if (raw.includes('{{')) {
        raw.split(/\{\{[\s\S]+?\}\}/g).forEach((seg) => {
          const t = seg.trim();
          if (t && /[A-Za-z]{2,}/.test(t) && !SKIP_STATIC.has(t)) texts.add(t);
        });
      } else {
        const t = raw.trim();
        if (t && /[A-Za-z]{2,}/.test(t) && !SKIP_STATIC.has(t)) texts.add(t);
      }
      return;
    }
    if (node.nodeType !== 1) return;
    if (node.tagName === 'STYLE' || node.tagName === 'SCRIPT' || node.tagName === 'HELMET') return;
    for (const a of ['placeholder', 'aria-label', 'alt', 'title']) {
      const v = node.getAttribute(a);
      if (v && !v.includes('{{')) {
        const t = v.trim();
        if (t && /[A-Za-z]{2,}/.test(t) && !SKIP_STATIC.has(t)) attrs.add(t);
      }
    }
    for (const c of node.childNodes) walk(c);
  };
  walk(doc.body);
  return { texts: [...texts], attrs: [...attrs] };
}
const markupStatic = collectMarkupStatic();

// Helper to create a clean browser-like jsdom window with FoxyStore + FoxyI18n (+ optional pack)
function makeWin(osLang, storeInit, packCode) {
  const dom = new JSDOM('<!doctype html><html><head></head><body><div id="dc-root"></div></body></html>', {
    url: 'http://localhost/',
    runScripts: 'dangerously',
  });
  const w = dom.window;
  Object.defineProperty(w.navigator, 'language', { value: osLang || 'en-US', configurable: true });
  Object.defineProperty(w.navigator, 'languages', { value: [osLang || 'en-US'], configurable: true });
  for (const [k, v] of Object.entries(storeInit || {})) w.FoxyStore.setItem(k, v);
  w.eval(I18N_SRC);
  if (packCode && packCode !== 'en') {
    const packPath = path.join(ROOT, 'Web', 'foxy-i18n-' + packCode + '.js');
    w.eval(fs.readFileSync(packPath, 'utf8'));
  }
  return { dom, w };
}

// 4. Core engine tests (OS tag resolution, override persistence, O(n) ReDoS)
{
  const { w } = makeWin('en-US', {}, 'es');
  const I = w.FoxyI18n;
  check(I.resolveTag('es-MX') === 'es', 'resolveTag es-MX -> es');
  check(I.resolveTag('pt-BR') === 'pt-BR', 'resolveTag pt-BR -> pt-BR');
  check(I.resolveTag('pt') === 'pt-BR', 'resolveTag pt -> pt-BR');
  check(I.resolveTag('pt-PT') === 'pt-PT', 'resolveTag pt-PT -> pt-PT');
  check(I.resolveTag('pt-AO') === 'pt-PT', 'resolveTag pt-AO -> pt-PT');
  check(I.resolveTag('zh-CN') === 'zh-Hans', 'resolveTag zh-CN -> zh-Hans');
  check(I.resolveTag('zh-Hans-SG') === 'zh-Hans', 'resolveTag zh-Hans-SG -> zh-Hans');
  check(I.resolveTag('fil-PH') === 'tl', 'resolveTag fil-PH -> tl');
  check(I.resolveTag('in-ID') === 'id', 'resolveTag in-ID -> id');
  check(I.resolveTag('per-IR') === 'fa', 'resolveTag per-IR -> fa');
  check(I.resolveTag('ar-SA') === 'ar' && I.isRtl('ar'), 'resolveTag ar-SA -> ar (RTL)');
  check(I.resolveTag('fa-IR') === 'fa' && I.isRtl('fa'), 'resolveTag fa-IR -> fa (RTL)');
  check(I.resolveTag('ur-PK') === 'ur' && I.isRtl('ur'), 'resolveTag ur-PK -> ur (RTL)');

  I.setMode('es');
  check(w.FoxyStore.getItem('foxy.lang') === 'es' && I.lang() === 'es', 'setMode("es") persists and overrides en-US');
  // ReDoS regression: 30,000 internal spaces must complete in < 50ms
  const huge = 'a' + ' '.repeat(30000) + 'b';
  const t0 = Date.now();
  const res = I.tx(huge);
  const dt = Date.now() - t0;
  check(res === huge && dt < 50, 'tx() handles 30k internal spaces in O(n) (<50ms)', dt + 'ms');

  I.setMode('auto');
  check(w.FoxyStore.getItem('foxy.lang') === null && I.lang() === 'en', 'setMode("auto") clears override and follows OS');

  // OS fallback list: unrecognized tag (ca-ES, zh-TW) must NOT short-circuit to en before checking navigator.languages[1..]
  Object.defineProperty(w.navigator, 'languages', { value: ['ca-ES', 'es-ES'], configurable: true });
  check(I.osLang() === 'es' && I.lang() === 'es', 'osLang(["ca-ES", "es-ES"]) resolves to es, not en', I.osLang());
  Object.defineProperty(w.navigator, 'languages', { value: ['zh-TW', 'es-MX'], configurable: true });
  check(I.osLang() === 'es', 'osLang(["zh-TW", "es-MX"]) resolves to es', I.osLang());
  Object.defineProperty(w.navigator, 'languages', { value: ['en-GB', 'es-ES'], configurable: true });
  check(I.osLang() === 'en', 'osLang(["en-GB", "es-ES"]) honors explicit English first', I.osLang());
  Object.defineProperty(w.navigator, 'languages', { value: ['en-US'], configurable: true });

  // notify() snapshot safety: unsubscribing during listener execution must not skip subsequent listeners
  let calledB = false;
  let unsubA = null;
  unsubA = I.onChange(() => { if (unsubA) unsubA(); });
  const unsubB = I.onChange(() => { calledB = true; });
  I.setMode('es');
  unsubB();
  check(calledB === true, 'notify() iterates listeners snapshot safely');
}

// Helper to parse Apple .strings into JSON via plutil -convert json
function parseStringsWithPlutil(filePath) {
  execFileSync('plutil', ['-lint', filePath], { stdio: 'pipe' });
  const xml = execFileSync('plutil', ['-convert', 'xml1', '-o', '-', filePath], { encoding: 'utf8' });
  const jsonStr = execFileSync('plutil', ['-convert', 'json', '-o', '-', filePath], { encoding: 'utf8' });
  return { xml, data: JSON.parse(jsonStr) };
}

// Verify en.lproj first
{
  const enInfo = parseStringsWithPlutil(path.join(ROOT, 'Foxy/en.lproj/InfoPlist.strings'));
  const enLoc = parseStringsWithPlutil(path.join(ROOT, 'Foxy/en.lproj/Localizable.strings'));
  const missingInfo = Object.keys(CATALOG.ios.infoPlist).filter((k) => !enInfo.data[k]);
  check(missingInfo.length === 0, 'en.lproj/InfoPlist.strings defines all 4 keys', missingInfo.join(', '));
  const wantLoc = Object.keys(CATALOG.ios.exact).concat(Object.keys(CATALOG.ios.patterns));
  const missingLoc = wantLoc.filter((k) => !enLoc.data[k]);
  check(missingLoc.length === 0, 'en.lproj/Localizable.strings defines all catalog iOS keys', missingLoc.slice(0, 5).join(', '));
}

// Determine which languages to verify
const { w: probeWin } = makeWin('en-US', {});
const shippedCodes = Object.keys(probeWin.FoxyI18n.PACK_FILES);
const targetCodes = singleLang ? [singleLang] : shippedCodes;
check(targetCodes.length > 0, 'at least one non-English language pack selected', targetCodes.join(','));

// Verify each target language thoroughly!
for (const code of targetCodes) {
  const meta = CATALOG.languages.find((l) => l.code === code);
  check(!!meta, `[${code}] language exists in catalog.json`);
  if (!meta) continue;

  const packFile = path.join(ROOT, 'Web', 'foxy-i18n-' + code + '.js');
  check(fs.existsSync(packFile), `[${code}] Web/foxy-i18n-${code}.js exists`);
  if (!fs.existsSync(packFile)) continue;

  const packSrc = fs.readFileSync(packFile, 'utf8');
  const badSmoke = BANNED_SMOKE.filter((word) => packSrc.toLowerCase().includes(word.toLowerCase()));
  check(badSmoke.length === 0, `[${code}] pack has no banned smoke.py words`, badSmoke.join(', '));
  check(!/<script|javascript:|onerror\s*=/i.test(packSrc), `[${code}] pack contains no XSS vectors`);
  check(!/\\u\{[0-9a-fA-F]+\}/.test(packSrc), `[${code}] pack contains no invalid \\u{...} escapes`);

  // Capture registered pack object
  let regCode = null, regPack = null;
  const capSandbox = {
    window: { FoxyI18n: { register(c, p) { regCode = c; regPack = p; } } },
  };
  vm.runInNewContext(packSrc, capSandbox, { filename: packFile });
  check(regCode === code && regPack && typeof regPack === 'object', `[${code}] pack registers cleanly under "${code}"`);
  if (!regPack) continue;
  if (ENGLISH_COPY) {
    for (const [k, v] of Object.entries(CATALOG.web.exact)) if (!regPack.exact[k]) regPack.exact[k] = v;
    regPack.patterns = regPack.patterns || {};
    for (const [k, v] of Object.entries(CATALOG.web.patterns)) if (!regPack.patterns[k]) regPack.patterns[k] = v;
    regPack.units = regPack.units || {};
    for (const [k, v] of Object.entries(CATALOG.web.units)) if (!regPack.units[k]) regPack.units[k] = v;
  }

  // Exact key coverage & placeholder parity for templated exact keys (e.g. SOV legal agreement)
  const missingExact = Object.keys(CATALOG.web.exact).filter((k) => !Object.prototype.hasOwnProperty.call(regPack.exact || {}, k) || !regPack.exact[k]);
  check(missingExact.length === 0, `[${code}] web.exact covers all ${Object.keys(CATALOG.web.exact).length} catalog keys`,
    missingExact.length + ' missing: ' + missingExact.slice(0, 5).join(', '));
  const badExactPh = [];
  for (const [ek, enVal] of Object.entries(CATALOG.web.exact)) {
    const wantPh = placeholdersOf(enVal);
    if (!wantPh) continue;
    const gotVal = regPack.exact && regPack.exact[ek];
    if (gotVal && placeholdersOf(gotVal) !== wantPh) {
      badExactPh.push(`${ek} (want {${wantPh}}, got {${placeholdersOf(gotVal)}})`);
    }
  }
  check(badExactPh.length === 0, `[${code}] web.exact templated placeholders match catalog`, badExactPh.join('; '));

  // Pattern key & placeholder parity
  const missingPats = [];
  const badPlaceholders = [];
  for (const [pk, enTpl] of Object.entries(CATALOG.web.patterns)) {
    const val = regPack.patterns && regPack.patterns[pk];
    if (!val) { missingPats.push(pk); continue; }
    if (placeholdersOf(val) !== placeholdersOf(enTpl)) {
      badPlaceholders.push(`${pk} (want {${placeholdersOf(enTpl)}}, got {${placeholdersOf(val)}})`);
    }
  }
  check(missingPats.length === 0, `[${code}] web.patterns covers all ${Object.keys(CATALOG.web.patterns).length} patterns`, missingPats.join(', '));
  check(badPlaceholders.length === 0, `[${code}] web.patterns placeholders match catalog`, badPlaceholders.join('; '));

  // Units & meta
  const missingUnits = Object.keys(CATALOG.web.units).filter((u) => !(regPack.units && Array.isArray(regPack.units[u]) && regPack.units[u].length === 2 && regPack.units[u][0] && regPack.units[u][1]));
  check(missingUnits.length === 0, `[${code}] web.units defines all singular/plural pairs`, missingUnits.join(', '));
  check(Boolean(regPack.meta && regPack.meta.legalNotice && regPack.meta.seedWordsNotice), `[${code}] web.meta defines legalNotice and seedWordsNotice`);

  // Runtime engine tests in jsdom
  const { w } = makeWin('en-US', {}, code);
  w.FoxyI18n.setMode(code);
  const I = w.FoxyI18n;
  check(I.lang() === code, `[${code}] active lang is ${code}`);

  // RTL vs LTR document check
  if (meta.dir === 'rtl') {
    check(w.document.documentElement.getAttribute('dir') === 'rtl' && !!w.document.getElementById('foxy-rtl-style'),
      `[${code}] sets dir="rtl" and injects LTR isolation CSS`);
  } else {
    check(!w.document.documentElement.getAttribute('dir') && !w.document.getElementById('foxy-rtl-style'),
      `[${code}] keeps LTR document without RTL style`);
  }

  // Markup static text & attr coverage
  const untranslatedMarkup = [];
  for (const t of markupStatic.texts.concat(markupStatic.attrs)) {
    // Allow identical loanwords or single short tech words, check that key exists in exact/norm
    if (!Object.prototype.hasOwnProperty.call(regPack.exact, t)) {
      const txVal = I.tx(t);
      if (txVal === t) untranslatedMarkup.push(t);
    }
  }
  check(untranslatedMarkup.length === 0, `[${code}] covers all static markup texts & visible attrs`,
    untranslatedMarkup.slice(0, 6).join(' | '));

  // Protocol & data skip guards
  check(I.tx('$10.00') === '$10.00', `[${code}] preserves dot-decimal $10.00`);
  check(I.tx('cashuAeyJ0b2tlbiI6W119') === 'cashuAeyJ0b2tlbiI6W119', `[${code}] leaves cashuA token untouched`);
  check(I.tx('lnbc100n1p0testinvoice') === 'lnbc100n1p0testinvoice', `[${code}] leaves Lightning invoice untouched`);
  check(I.tx('https://mint.example.com') === 'https://mint.example.com', `[${code}] leaves mint URL untouched`);
  check(I.tx('ecashid1abcdef123456') === 'ecashid1abcdef123456', `[${code}] leaves ecashid1 untouched`);

  // Dynamic patterns (SEND TO before SEND, offlineNo, relative time, split)
  const sendTo = I.tx('SEND TO Alice');
  check(sendTo.includes('Alice') && !/\bTO Alice\b/.test(sendTo), `[${code}] SEND TO Alice uses send_to pattern`, sendTo);
  const sendAmt = I.tx('SEND $10.00');
  check(sendAmt.includes('$10.00') && sendAmt !== 'SEND $10.00', `[${code}] SEND $10.00 preserves amount`, sendAmt);
  const off1 = I.tx('That needs a connection. Tap the banner to retry.');
  check(off1 !== 'That needs a connection. Tap the banner to retry.', `[${code}] offlineNo default translates`, off1);
  const off2 = I.tx('Paying a contact needs a connection. One is on its way.');
  check(off2 !== 'Paying a contact needs a connection. One is on its way.' && !off2.includes('needs a connection'),
    `[${code}] offlineNo dynamic subject translates`, off2);
  const off3 = I.tx('Paying from the card needs a connection. Tap the banner to retry.');
  check(!off3.includes('Paying from the card') && !off3.includes('needs a connection'),
    `[${code}] offlineNo card subject translates`, off3);
  const off4 = I.tx('Switching to Minibits needs a connection. Tap the banner to retry.');
  check(off4.includes('Minibits') && !off4.includes('Switching to') && !off4.includes('needs a connection'),
    `[${code}] offlineNo Switching to <mint> preserves mint name`, off4);
  const rel = I.tx('5 minutes ago');
  check(rel.includes('5') && !rel.includes('ago'), `[${code}] relative time translates`, rel);
  const satUnit = I.tx('1 sat');
  check(satUnit.includes('1') && satUnit.toLowerCase().includes(regPack.units.sat[0].toLowerCase()),
    `[${code}] unit_count reaches "1 sat" despite looksLikeData`, satUnit);
  const peopleUnit = I.tx('3 people');
  check(peopleUnit.includes('3') && peopleUnit.toLowerCase().includes(regPack.units.person[1].toLowerCase()),
    `[${code}] unit_count translates "3 people"`, peopleUnit);
  const pendAmt = I.tx('$ 3.20 PENDING');
  check(pendAmt.includes('$ 3.20') && pendAmt === regPack.patterns.pending_amt.replace('{0}', '$ 3.20'),
    `[${code}] pending_amt translates "$ 3.20 PENDING"`, pendAmt);

  // Overlay regressions: FoxyReceiving, FoxyMoving, FoxyLegal, FoxyGate
  w.eval(RECV_PROG_SRC);
  const recvOk = w.FoxyReceiving && w.FoxyReceiving.begin('VERIFYING ECASH');
  const recvRoot = w.document.querySelector('[data-foxy-receiving]');
  check(recvOk === true && !!recvRoot && recvRoot.textContent.includes(I.tx('VERIFYING ECASH')),
    `[${code}] FoxyReceiving.begin renders translated overlay without throwing`);
  if (w.FoxyReceiving) w.FoxyReceiving.end();

  w.eval(MOVE_PROG_SRC);
  w.FoxyMoving.begin('MOVING ECASH TO YOUR MINT', { from: 'Home', to: 'Send' });
  const moveEl = w.document.querySelector('[data-foxy-moving]');
  check(!!moveEl && moveEl.textContent.includes('HOME') && moveEl.textContent.includes('SEND'),
    `[${code}] FoxyMoving keeps custom mint names Home/Send untranslated`);
  w.FoxyMoving.end(true);
  w.FoxyMoving.begin('MOVING ECASH TO YOUR MINT', {});
  const moveDef = w.document.querySelector('[data-foxy-moving]');
  const wantFrom = I.tx('THEIR MINT').toUpperCase().slice(0, 12);
  const wantTo = I.tx('YOUR MINT').toUpperCase().slice(0, 12);
  check(!!moveDef && moveDef.textContent.includes(wantFrom) && moveDef.textContent.includes(wantTo),
    `[${code}] FoxyMoving translates fallback THEIR MINT / YOUR MINT`);
  w.FoxyMoving.end(true);

  w.eval(LEGAL_SRC);
  w.FoxyLegal.show('terms');
  const legalText = w.document.getElementById('foxy-legal-text');
  check(!!legalText && legalText.textContent.includes(regPack.meta.legalNotice) && legalText.textContent.includes('Foxy'),
    `[${code}] FoxyLegal prepends localized notice and keeps English body`);
  if (meta.dir === 'rtl' && legalText) {
    const ltrBody = legalText.querySelector('[dir="ltr"][data-ltr="1"]');
    const noticeNode = legalText.firstElementChild;
    check(!!ltrBody && ltrBody.style.direction === 'ltr' && ltrBody.style.textAlign === 'left'
      && ltrBody.textContent.includes('Cashu mint')
      && !!noticeNode && noticeNode !== ltrBody && !noticeNode.getAttribute('dir')
      && noticeNode.textContent === regPack.meta.legalNotice,
      `[${code}] FoxyLegal keeps English body dir="ltr" left-aligned while keeping notice banner RTL`);
  }
  w.FoxyLegal.hide();

  w.FOXY_SHOW_WARNING = true;
  w.FoxyStore.setItem('foxy.warned', '1');
  w.eval(GATE_SRC);
  check(typeof w.FoxyGate === 'object', `[${code}] FoxyGate initializes cleanly`);
  const warnTerms = w.document.getElementById('ftg-warn-terms');
  const warnPriv = w.document.getElementById('ftg-warn-privacy');
  const warnRoot = w.document.getElementById('ftg-warn');
  check(!!warnTerms && !!warnPriv && warnTerms.textContent === I.tx('Terms') && warnPriv.textContent === I.tx('Privacy Policy')
    && !!warnRoot && !warnRoot.textContent.includes('{0}') && !warnRoot.textContent.includes('{1}'),
    `[${code}] FoxyGate warning renders SOV-safe legal links cleanly`);
  if (warnRoot && warnRoot.parentNode) warnRoot.parentNode.removeChild(warnRoot);

  // iOS InfoPlist.strings & Localizable.strings validation
  const infoPath = path.join(ROOT, 'Foxy', code + '.lproj', 'InfoPlist.strings');
  const locPath = path.join(ROOT, 'Foxy', code + '.lproj', 'Localizable.strings');
  check(fs.existsSync(infoPath) && fs.existsSync(locPath), `[${code}] Foxy/${code}.lproj/{InfoPlist,Localizable}.strings exist`);
  if (fs.existsSync(infoPath) && fs.existsSync(locPath)) {
    const infoParsed = parseStringsWithPlutil(infoPath);
    const locParsed = parseStringsWithPlutil(locPath);
    if (ENGLISH_COPY) {
      for (const [k, v] of Object.entries(CATALOG.ios.exact)) if (!locParsed.data[k]) locParsed.data[k] = v;
      for (const [k, v] of Object.entries(CATALOG.ios.patterns)) if (!locParsed.data[k]) locParsed.data[k] = v;
    }
    check(!infoParsed.xml.includes('u{') && !locParsed.xml.includes('u{'),
      `[${code}] .strings XML contains no malformed \\u{...} escapes`);
    const missInfo = Object.keys(CATALOG.ios.infoPlist).filter((k) => !infoParsed.data[k]);
    check(missInfo.length === 0, `[${code}] InfoPlist.strings defines all 4 usage keys`, missInfo.join(', '));
    const missIosExact = Object.keys(CATALOG.ios.exact).filter((k) => !locParsed.data[k]);
    check(missIosExact.length === 0, `[${code}] Localizable.strings covers all ${Object.keys(CATALOG.ios.exact).length} iOS exact keys`,
      missIosExact.slice(0, 5).join(', '));
    const missIosPat = [];
    const badIosPh = [];
    for (const [pk, enTpl] of Object.entries(CATALOG.ios.patterns)) {
      const val = locParsed.data[pk];
      if (!val) { missIosPat.push(pk); continue; }
      if (placeholdersOf(val) !== placeholdersOf(enTpl)) {
        badIosPh.push(`${pk} (want {${placeholdersOf(enTpl)}}, got {${placeholdersOf(val)}})`);
      }
    }
    check(missIosPat.length === 0, `[${code}] Localizable.strings covers all ${Object.keys(CATALOG.ios.patterns).length} iOS patterns`, missIosPat.join(', '));
    check(badIosPh.length === 0, `[${code}] Localizable.strings pattern placeholders match catalog`, badIosPh.join('; '));
  }

  // project.yml check (in full mode, every shipped pack must be listed in project.yml knownRegions)
  if (!singleLang) {
    const projYml = fs.readFileSync(path.join(ROOT, 'project.yml'), 'utf8');
    check(projYml.includes('developmentLanguage: en') && new RegExp('^\\s*-\\s*' + code.replace('-', '\\-') + '\\s*$', 'm').test(projYml),
      `[${code}] project.yml includes ${code} in knownRegions`);
  }
}

// 5. Live foxy-render.js user-data isolation test in Spanish (txParty, fcTitle, flRows, histFMints, cfRows, cfStack, spContactList:c.sub)
{
  const { w } = makeWin('en-US', {}, 'es');
  w.FoxyI18n.setMode('es');
  w.eval(REACT_SRC);
  w.eval(REACT_DOM_SRC);
  const renderTestSrc = RENDER_SRC.replace(
    'function compileTemplate(html) {',
    'window.__compileTemplate = compileTemplate;\n  window.__setReact = (r, rd) => { React = r; ReactDOM = rd; };\n  function compileTemplate(html) {'
  );
  w.eval(renderTestSrc);
  w.__setReact(w.React, w.ReactDOM);
  const renderFn = w.__compileTemplate(MARKUP);
  const noop = () => {};
  const vals = {
    isHome: true, isMenu: false, isContacts: true, contactsAny: true, contactFavsShown: true, contactRestShown: true, isTx: true, isFieldLog: true, isFlashcard: true, isHistory: true,
    isConfirmShell: true, cfOldShown: true, cfStackShown: true, isSpPick: true, spContactAny: true,
    histFilterOpen: true, histFMintsShown: true, contactLetter: 'H',
    contactFavs: [{ name: 'Home', handle: 'send@example.com', ini: 'TO', tap: noop, starTap: noop, starLabel: 'Remove from favorites', starFill: 'var(--acc)', starInk: 'var(--acc)' }],
    contactRecents: [{ name: 'Send', handle: 'send@example.com', ini: 'TO', tap: noop, starTap: noop, starLabel: 'Add to favorites', starFill: 'none', starInk: '#666', bg: '#111', avBg: '#222', avRadius: '50%' }],
    contactAll: [{ name: 'Home', handle: 'home@example.com', ini: 'ON', tap: noop, starTap: noop, starLabel: 'Add to favorites', starFill: 'none', starInk: '#666', bg: '#111', avBg: '#222', avRadius: '50%' }],
    ctResults: [],
    spContactList: [{ name: 'Home', sub: 'Cancel', ini: 'H', tap: noop, bg: '#111', avBg: '#222', avRadius: '50%' }],
    hcShown: true, hcGreeting: true, hcFox: 'data:image/png;base64,', hcClose: noop, helpOpen: noop, helpInk: '#FFA24D',
    hcStarters: [{ q: 'Who is Foxy for?', tap: noop }],
    hcLines: [{ text: 'Send', style: 'background:var(--acc);color:#fff;align-self:flex-end;border-radius:22px 22px 6px 22px', standIn: true, standInText: 'STORED ANSWER \u00b7 THE CHAT WAS NOT REACHED', next: [] }],
    hcStatus: 'Thinking\u2026', hcDraft: '', hcType: noop, hcKey: noop, hcSend: noop, hcSendBg: '#333', hcSendInk: '#fff', hcListRef: noop,
    cfRows: [
      { label: 'TO', value: 'Home', ink: '#fff', sub: '', subH: '0px', subInk: '#999', sub2: '', sub2Shown: false, sub2Ink: '#999', minH: '0px', shown: '1', cursor: 'default', tap: noop, badge: '', basis: '100%', size: '22px' },
      { label: 'NOTE', value: 'Cancel', ink: '#fff', sub: '', subH: '0px', subInk: '#999', sub2: '', sub2Shown: false, sub2Ink: '#999', minH: '0px', shown: '1', cursor: 'default', tap: noop, badge: '', basis: '100%', size: '22px' },
    ],
    cfStack: [
      { label: 'RECEIVER', value: 'Home', size: '24px', ink: '#fff', sub: '', subShown: false },
      { label: 'NOTE', value: 'Cancel', size: '24px', ink: '#fff', sub: '', subShown: false },
    ],
    cfTitle: 'CONFIRMATION', cfTitleUp: true, cfTitleDown: false, cfTitleInk: '#fff', cfCtaLabel: 'SEND', cfCtaBg: '#f60', cfCtaInk: '#fff', cfCtaGlow: 'none', cfGo: noop,
    txParty: 'Home', txPartyLabel: 'FROM', txMint: 'Send', txNote: 'Cancel', txHasNote: true,
    txTotal: '$10.00', txTotalAlt: '', txSentLabel: 'RECEIVED', txBack: noop,
    fcTitle: 'Home', fcMintName: 'Send', fcHas: true, fcPillRows: [], fcChangeRows: [{ name: 'Cancel', sub: '', text: '$5.00', ink: '#fff', tap: noop }], fcNotes: [], fcMenuItems: [],
    flTitle: 'LOGS', flSub: '', flRows: [{ time: '12:00', text: 'Cancel', ink: '#fff' }], flNote: '', flCopyLabel: 'COPY', flClearLabel: 'CLEAR',
    histFMints: [{ label: 'Home', aria: 'Home', on: false, tap: noop, bg: '#111', edge: '#222', fg: '#fff' }],
    histFKinds: [{ label: 'RECEIVED', aria: 'RECEIVED', on: false, tap: noop, bg: '#111', edge: '#222', fg: '#fff' }],
    histFCur: [], histFNets: [], histNotes: [], historyGroups: [], toastText: '',
  };
  const mountEl = w.document.getElementById('dc-root');
  w.ReactDOM.render(w.React.createElement('div', null, renderFn(vals)), mountEl);
  const htmlOut = mountEl.innerHTML;
  check(htmlOut.includes('>Home<') && !htmlOut.includes('>Inicio<'), 'foxy-render keeps txParty, fcTitle, contactFavs, contact, cfRows, cfStack, and histFMints "Home" untranslated');
  check(htmlOut.includes('>Send<') && !htmlOut.includes('>Enviar<'), 'foxy-render keeps contact, mint, and hcLines:l.text "Send" untranslated');
  check(htmlOut.includes('>Cancel<') && !htmlOut.includes('>Cancelar<') && htmlOut.includes('aria-label="Cancel"'),
    'foxy-render keeps txNote, flRows, fcChangeRows, cfRows, cfStack, and spContactList:c.sub "Cancel" untranslated');
  check(htmlOut.includes('>TO<'), 'foxy-render keeps contact initials "TO" untranslated');
  check(htmlOut.includes('>RECIBIDOS<') || htmlOut.includes('>RECIBIDO<'), 'foxy-render translates UI filter chip histFKinds "RECEIVED"');
  check(htmlOut.includes('>FAVORITOS<') && htmlOut.includes('aria-label="Quitar de favoritos"') && htmlOut.includes('aria-label="Agregar a favoritos"'),
    'foxy-render translates FAVORITES heading and contact star aria-labels');
  check(htmlOut.includes('>PREGUNTA A FOXY<') && htmlOut.includes('placeholder="Pregunta a Foxy\u2026"')
    && htmlOut.includes('aria-label="Tu pregunta"') && htmlOut.includes('¿Para quién es Foxy?')
    && htmlOut.includes('RESPUESTA GUARDADA · NO SE PUDO CONECTAR AL CHAT') && htmlOut.includes('Pensando\u2026'),
    'foxy-render translates ASK FOXY header, placeholder, aria-label, starter chip, standInText, and hcStatus');
}

// 6. Real Web/index.html replaceWith(doc.documentElement) unpack test: html[lang], dir="rtl", #foxy-rtl-style MUST survive!
{
  const indexHtml = fs.readFileSync(path.join(ROOT, 'Web/index.html'), 'utf8');
  const tplMatch = indexHtml.match(/<script type="__bundler\/template">([\s\S]*?)<\/script>/);
  check(!!tplMatch, 'Web/index.html contains __bundler/template for unpack test');
  if (tplMatch) {
    const rawTpl = tplMatch[1];
    // Test Spanish LTR cold launch through replaceWith
    {
      const { w } = makeWin('es-MX', {}, 'es');
      const doc = new w.DOMParser().parseFromString(rawTpl, 'text/html');
      w.document.documentElement.replaceWith(doc.documentElement);
      // Immediately after replaceWith, template html lacks lang="es"; running foxy-render.js (or tx) must restore it!
      w.eval(RENDER_SRC);
      check(w.document.documentElement.getAttribute('lang') === 'es',
        'Web/index.html unpack restores <html lang="es"> after replaceWith', w.document.documentElement.getAttribute('lang'));
    }
    // Test Arabic RTL cold launch through replaceWith + keypad & signed currency LTR isolation!
    {
      const { w } = makeWin('ar-SA', {});
      w.FoxyI18n.register('ar', {
        exact: { 'SEND': 'إرسال', 'HOME': 'الرئيسية', 'CONFIRMATION': 'تأكيد' },
        patterns: {},
        units: {},
        meta: { legalNotice: 'إشعار', seedWordsNotice: 'كلمات إنجليزية' },
      });
      const doc = new w.DOMParser().parseFromString(rawTpl, 'text/html');
      w.document.documentElement.replaceWith(doc.documentElement);
      w.eval(REACT_SRC);
      w.eval(REACT_DOM_SRC);
      const renderTestSrc = RENDER_SRC.replace(
        'function compileTemplate(html) {',
        'window.__compileTemplate = compileTemplate;\n  window.__setReact = (r, rd) => { React = r; ReactDOM = rd; };\n  function compileTemplate(html) {'
      );
      w.eval(renderTestSrc);
      check(w.document.documentElement.getAttribute('lang') === 'ar'
        && w.document.documentElement.getAttribute('dir') === 'rtl'
        && !!w.document.getElementById('foxy-rtl-style'),
        'Web/index.html unpack restores <html lang="ar" dir="rtl"> and #foxy-rtl-style after replaceWith');
      const rtlStyleText = (w.document.getElementById('foxy-rtl-style') || {}).textContent || '';
      check(rtlStyleText.includes('repeat(3,1fr)') && rtlStyleText.includes('repeat(3, 1fr)'),
        'RTL CSS isolates 3-column numeric keypads');

      w.__setReact(w.React, w.ReactDOM);
      const renderFn = w.__compileTemplate(MARKUP);
      const noop = () => {};
      const rtlMount = w.document.createElement('div');
      w.document.body.appendChild(rtlMount);
      const rtlVals = {
        isAmount: true, isHome: true, showLimitsCta: true, isConfirmShell: true, cfOldShown: true, isTxDetail: true, isTx: true, isPaid: true, isSent: true,
        isSwitchMint: true, mintRowsShown: true, isFcSpeed: true,
        isFlashcard: true, fcPill: true, fcChangeRows: [], fcNotes: [], fcMenuItems: [],
        isCurrency: true, curCardsFlex: '1', curGap: '12px', curRows: [],
        isSwap: true, open0: true,
        amountDisplay: '$ 10.00', amountSub: '₿ 10,000', amountInk: '#fff', keysTop: '12px',
        keys: [{ label: '1', tap: noop }, { label: '2', tap: noop }, { label: '3', tap: noop }],
        homePillRows: [{ sym: '$', big: '$ 25.00', small: '₿ 25,000', label: 'Dollars', tap: noop, ink: '#111', inkRgb: '17,17,17', bg: '#fff', blend: 'normal', glow: 'none', badge: false }],
        fcPillRows: [{ sym: '$', big: '$ 15.00', small: '₿ 15,000', label: 'Card Dollars', tap: noop, ink: '#111', inkRgb: '17,17,17', bg: '#fff', blend: 'normal', glow: 'none', badge: false }],
        curCards: [{ sym: '$', name: 'DOLLARS', labelShown: true, tap: noop, ink: '#111', inkRgb: '17,17,17', bg: '#fff', blend: 'normal', edge: '#ccc', radius: '28px', shadow: 'none', outline: 'none', cursor: 'pointer' }],
        swapRows: [{ sym: '$', label: 'FROM', name: 'DOLLARS', text: '$ 25.00', ink: '#111', inkRgb: '17,17,17', bg: '#fff', blend: 'normal' }],
        menuItems: [
          { label: 'Collapsed', tap: noop, indent: '0px', headTop: '0px', glow: 'none', ringInk: 'transparent', ringInk2: 'transparent', ring: 'none', labelInk: '#fff', value: '', valueSub: '', hasSwitch: false, swBg: '#333', swX: '0px', hasChev: true, chevInk: '#fff', chevRot: 'rotate(0deg)' },
          { label: 'Expanded', tap: noop, indent: '0px', headTop: '0px', glow: 'none', ringInk: 'transparent', ringInk2: 'transparent', ring: 'none', labelInk: '#fff', value: '', valueSub: '', hasSwitch: false, swBg: '#333', swX: '0px', hasChev: true, chevInk: '#fff', chevRot: 'rotate(90deg)' },
        ],
        homeTxs: [{ initial: 'A', name: 'Alice', time: '12:00', amtText: '-$ 5.00', amtColor: '#f55', stroke: '#333', tileBg: '#222', open: noop }],
        cfAmount: '$ 12.34', cfAmountInk: '#f60', cfAmountLabel: 'SENDING', cfRows: [], cfStack: [], cfCtaLabel: 'SEND', cfCtaBg: '#f60', cfCtaInk: '#fff', cfCtaGlow: 'none', cfGo: noop,
        txTotal: '+$ 10.00', txTotalAlt: '₿ 10,000', txSent: '+$ 10.00', txFee: '$ 0.00', txFeeAlt: '0 sats', txStatus: 'CONFIRMED', txStatusInk: '#0f0',
        txTime: '12:00', txNetwork: 'LIGHTNING', txParty: 'Alice', txPartyLabel: 'FROM', txSentLabel: 'RECEIVED', txBack: noop, back: noop,
        // (a payment's whole screen: a card's receipt has only its amount and time, `txFull` false)
        txFull: true,
        paidHeadline: '$ 15.00', sentHeadline: '$ 20.00',
        mintRows: [{ name: 'Onion Mint', host: 'abc2345678901234.onion', initial: 'O', tap: noop, bg: '#111', edge: '#222', ink: '#fff', avBg: '#333', avInk: '#fff' }],
        fsFigure: '10', fsChips: [{ label: '$1', tap: noop, edge: '#222', bg: '#111', ink: '#fff' }], fsBack: noop, fsOther: noop, fsNext: noop, fsAlt: noop, fsAltLabel: 'NO LIMIT',
      };
      w.ReactDOM.render(w.React.createElement('div', null, renderFn(rtlVals)), rtlMount);
      const keyGrid = Array.from(rtlMount.querySelectorAll('div')).find((d) => /repeat\(\s*3\s*,\s*1fr\s*\)/.test(d.style.gridTemplateColumns || ''));
      check(!!keyGrid && keyGrid.getAttribute('dir') === 'ltr' && keyGrid.getAttribute('data-ltr') === '1',
        'RTL mode forces dir="ltr" on 3-column keypad grid');
      const speedGrid = Array.from(rtlMount.querySelectorAll('div')).find((d) => /repeat\(\s*3\s*,\s*minmax\(\s*0\s*,\s*1fr\s*\)\s*\)/.test(d.style.gridTemplateColumns || ''));
      check(!!speedGrid && speedGrid.getAttribute('dir') === 'ltr' && speedGrid.getAttribute('data-ltr') === '1',
        'RTL mode forces dir="ltr" on 3-column speed chip grid');
      const ltrSpans = Array.from(rtlMount.querySelectorAll('span.sc-interp[dir="ltr"][data-ltr="1"]')).map((s) => s.textContent);
      check(ltrSpans.includes('$ 10.00') && ltrSpans.includes('-$ 5.00') && ltrSpans.includes('+$ 10.00')
        && ltrSpans.includes('$ 25.00') && ltrSpans.includes('$ 12.34') && ltrSpans.includes('$ 0.00')
        && ltrSpans.includes('abc2345678901234.onion'),
        'RTL mode isolates signed currency amounts, fees, and .onion hosts with dir="ltr" + data-ltr', ltrSpans.join(' | '));

      // Computed RTL CSS checks on live ReactDOM-serialized styles:
      // 1) Home/Flashcard 96px balance pills stay LTR; isCurrency / isSwap --pill-ink cards (and their inner labels) stay RTL!
      const homePill = rtlMount.querySelector('[role="button"][aria-label="Dollars"]');
      const fcPill = rtlMount.querySelector('[role="button"][aria-label="Card Dollars"]');
      const curCard = rtlMount.querySelector('[data-template="currency"] [role="button"][aria-label="DOLLARS"]');
      const swapCard = rtlMount.querySelector('[data-template="swap"] [role="button"][aria-label="DOLLARS"]');
      const curInner = curCard && Array.from(curCard.querySelectorAll('div')).find((d) => (d.getAttribute('style') || '').includes('var(--pill-ink)'));
      check(!!homePill && w.getComputedStyle(homePill).direction === 'ltr'
        && !!fcPill && w.getComputedStyle(fcPill).direction === 'ltr',
        'RTL CSS keeps Home and Flashcard 96px balance pills LTR');
      check(!!curCard && w.getComputedStyle(curCard).direction === 'rtl'
        && !!curInner && w.getComputedStyle(curInner).direction === 'rtl'
        && !!swapCard && w.getComputedStyle(swapCard).direction === 'rtl',
        'RTL CSS keeps isCurrency and isSwap --pill-ink cards RTL',
        `cur=${curCard && w.getComputedStyle(curCard).direction}, curInner=${curInner && w.getComputedStyle(curInner).direction}, swap=${swapCard && w.getComputedStyle(swapCard).direction}`);

      // 2) isFcSpeed "$ 10 / sec" baseline row is LTR under React serialized align-items: baseline
      const speedRow = rtlMount.querySelector('[data-template="speed"] [role="button"][aria-label="Another amount"]');
      check(!!speedRow && w.getComputedStyle(speedRow).direction === 'ltr',
        'RTL CSS isolates isFcSpeed baseline row ("$ 10 / sec") as LTR',
        speedRow && w.getComputedStyle(speedRow).direction);

      // 3) isSwitchMint physically left-pinned back arrow stays unflipped (transform: none) while flex back arrow flips
      const allBackSvgs = Array.from(rtlMount.querySelectorAll('svg')).filter((s) => {
        const p = s.querySelector('path');
        return p && (p.getAttribute('d') || '').startsWith('M19.5 12H5');
      });
      const switchMintBackSvg = allBackSvgs.find((s) => s.closest('[style*="left: 0"][style*="top: 50%"]'));
      const speedBackSvg = rtlMount.querySelector('[data-template="speed"] svg');
      check(!!switchMintBackSvg && w.getComputedStyle(switchMintBackSvg).transform === 'none'
        && !!speedBackSvg && w.getComputedStyle(speedBackSvg).transform === 'scaleX(-1)',
        'RTL CSS keeps left-pinned isSwitchMint back arrow unflipped while flipping normal flex back arrows',
        `switchMint=${switchMintBackSvg && w.getComputedStyle(switchMintBackSvg).transform}, speed=${speedBackSvg && w.getComputedStyle(speedBackSvg).transform}`);

      // 4) Menu chevrons: collapsed (rotate(0deg)) flips to scaleX(-1), expanded stays rotate(90deg)
      const menuChevs = Array.from(rtlMount.querySelectorAll('[data-menu-drawer] svg')).filter((s) => {
        const p = s.querySelector('path');
        return p && p.getAttribute('d') === 'M9 5l7 7-7 7';
      });
      check(menuChevs.length === 2
        && w.getComputedStyle(menuChevs[0]).transform === 'scaleX(-1)'
        && w.getComputedStyle(menuChevs[1]).transform === 'rotate(90deg)',
        'RTL CSS flips collapsed menu chevron without overriding expanded rotate(90deg)',
        menuChevs.map((c) => w.getComputedStyle(c).transform).join(' | '));

      // 5) Fox-wait percentage wrapper (div:has(> [data-fox-pct])) stays LTR
      const foxWrap = w.document.createElement('div');
      foxWrap.innerHTML = '<span data-fox-pct>0</span>%';
      w.document.body.appendChild(foxWrap);
      check(w.getComputedStyle(foxWrap).direction === 'ltr',
        'RTL CSS isolates div:has(> [data-fox-pct]) as LTR', w.getComputedStyle(foxWrap).direction);
      foxWrap.remove();

      // 6) stageScreen rows guard: ASCII values get dir="ltr", Arabic Ecash ID names stay RTL
      const loadersSrc = fs.readFileSync(path.join(ROOT, 'build/app/26e-loaders.js'), 'utf8');
      const LoaderClass = new w.Function('return class L {\n  constructor(){}\n' + loadersSrc + '\n};')();
      const loader = new LoaderClass();
      w.FoxyWallet = { qr: () => 'data:image/png;base64,' };
      loader.stageScreen('test-rtl-rows', {
        title: 'MY ECASH ID',
        qr: 'ecashid1test',
        rows: [{ label: 'NAME', value: 'محفظتي' }, { label: 'AMOUNT', value: '$ 10.00' }],
        button: 'DONE',
      });
      const stageRoot = w.document.getElementById('foxy-stage');
      const rowValSpans = stageRoot ? Array.from(stageRoot.querySelectorAll('span')).filter((s) => s.textContent === 'محفظتي' || s.textContent === '$ 10.00') : [];
      const arSpan = rowValSpans.find((s) => s.textContent === 'محفظتي');
      const amtSpan = rowValSpans.find((s) => s.textContent === '$ 10.00');
      check(!!arSpan && !arSpan.getAttribute('dir') && !!amtSpan && amtSpan.getAttribute('dir') === 'ltr',
        'stageScreen keeps Arabic row values RTL while isolating numeric/ASCII row values LTR');
      loader.hideStage();

      // 7) ASK FOXY chat, contact star, and route status pill RTL CSS checks
      const hcRtlMount = w.document.createElement('div');
      w.document.body.appendChild(hcRtlMount);
      w.ReactDOM.render(w.React.createElement('div', null, renderFn(Object.assign({}, rtlVals, {
        showPriceSection: true, priceExpanded: true, hcPrice: true, priceLabel: 'BITCOIN PRICE', priceText: '$ 80,000',
        deltaShown: true, routeState: 'offline', deltaText: 'غير متصل \u00b7 \u2066$ 3.20\u2069 قيد الانتظار', deltaInk: '#E6D8A8', deltaTap: noop,
        isContacts: true, contactsAny: true, contactFavsShown: true, contactRestShown: false,
        contactFavs: [{ name: 'Alice', handle: 'alice@example.com', ini: 'A', tap: noop, starTap: noop, starLabel: 'Remove from favorites', starFill: 'var(--acc)', starInk: 'var(--acc)' }],
        hcShown: true, hcGreeting: true, hcFox: 'data:image/png;base64,', hcClose: noop, helpOpen: noop, helpInk: '#FFA24D',
        hcStarters: [{ q: 'ما هو Cashu؟', tap: noop }],
        hcLines: [
          { bubble: true, text: 'ما هو Cashu؟', style: 'background:var(--acc);color:#fff;align-self:flex-end;border-radius:22px 22px 6px 22px', standIn: false, standInText: '', next: [] },
          { bubble: true, text: 'Cashu نقد رقمي.', style: 'background:rgba(var(--ink-rgb),.08);color:var(--ink);align-self:flex-start;border-radius:22px 22px 22px 6px', standIn: false, standInText: '', next: [] },
        ],
        hcStatus: '', hcDraft: '', hcType: noop, hcKey: noop, hcSend: noop, hcSendBg: '#333', hcSendInk: '#fff', hcListRef: noop,
      }))), hcRtlMount);
      const hcInput = hcRtlMount.querySelector('[data-help-chat] input[type="text"]');
      const hcStarter = Array.from(hcRtlMount.querySelectorAll('[data-help-chat] [role="button"]')).find((el) => el.textContent === 'ما هو Cashu؟');
      const hcYouBubble = Array.from(hcRtlMount.querySelectorAll('[data-help-chat] div')).find((el) => el.style.alignSelf === 'flex-end');
      const hcFoxyBubble = Array.from(hcRtlMount.querySelectorAll('[data-help-chat] div')).find((el) => el.style.alignSelf === 'flex-start' && el.textContent === 'Cashu نقد رقمي.');
      const starBtn = hcRtlMount.querySelector('[data-contact-star]');
      const offPill = hcRtlMount.querySelector('[data-foxy-delta-pill][data-route="offline"]');
      const favHandleSpan = Array.from(hcRtlMount.querySelectorAll('span.sc-interp')).find((s) => s.textContent === 'alice@example.com');
      check(!!hcInput && hcInput.getAttribute('dir') === 'auto', 'RTL ASK FOXY input has dir="auto"');
      check(!!hcStarter && w.getComputedStyle(hcStarter).textAlign === 'right',
        'RTL ASK FOXY starter chip aligns right', hcStarter && w.getComputedStyle(hcStarter).textAlign);
      check(!!hcYouBubble && w.getComputedStyle(hcYouBubble).borderRadius === '22px 22px 22px 6px'
        && !!hcFoxyBubble && w.getComputedStyle(hcFoxyBubble).borderRadius === '22px 22px 6px 22px',
        'RTL ASK FOXY mirrors user and Foxy chat bubble corner tails',
        `you=${hcYouBubble && w.getComputedStyle(hcYouBubble).borderRadius}, foxy=${hcFoxyBubble && w.getComputedStyle(hcFoxyBubble).borderRadius}`);
      check(!!starBtn && w.getComputedStyle(starBtn).margin === '0px -12px 0px -10px',
        'RTL mirrors [data-contact-star] asymmetric margins', starBtn && w.getComputedStyle(starBtn).margin);
      check(!!offPill && w.getComputedStyle(offPill).direction === 'rtl',
        'RTL keeps route-status [data-foxy-delta-pill][data-route="offline"] RTL', offPill && w.getComputedStyle(offPill).direction);
      check(!!favHandleSpan && favHandleSpan.getAttribute('dir') === 'ltr',
        'RTL isolates contactFavs:c.handle as dir="ltr"');
      // Compare with secure price delta pill (must stay LTR)
      const secPill = w.document.createElement('div');
      secPill.setAttribute('data-foxy-delta-pill', '');
      secPill.setAttribute('data-route', 'secure');
      w.document.body.appendChild(secPill);
      check(w.getComputedStyle(secPill).direction === 'ltr',
        'RTL keeps price-delta [data-foxy-delta-pill][data-route="secure"] LTR', w.getComputedStyle(secPill).direction);
      secPill.remove();
      hcRtlMount.remove();
    }
  }
}

// 7. Language picker search: diacritic folding ("espanol" -> Español), localized AUTO, and empty-state
{
  const { w } = makeWin('en-US', {}, 'es');
  w.FoxyI18n.setMode('es');
  // Register 7 languages in memory so search bar (>6) activates
  const dummy = { exact: {}, patterns: {}, units: {}, meta: {} };
  for (const c of ['fr', 'de', 'it', 'ja', 'ko', 'ar']) w.FoxyI18n.register(c, dummy);
  const langModSrc = fs.readFileSync(path.join(ROOT, 'build/app/26x-language.js'), 'utf8');
  const PickerClass = new w.Function('return class P {\n  constructor(){this.state={};}\n  setState(p){Object.assign(this.state,p);}\n' + langModSrc + '\n};')();
  const picker = new PickerClass();
  picker.langOpen();
  const sheet = w.document.querySelector('[data-foxy-lang-sheet]');
  const search = sheet && sheet.querySelector('input[type="search"]');
  check(!!sheet && !!search, '26x-language opens searchable sheet when >6 languages available');
  if (search) {
    // Diacritic folding: "espanol" matches "Español"
    search.value = 'espanol';
    search.dispatchEvent(new w.Event('input'));
    check(!!sheet.querySelector('[data-lang-opt="es"]') && !sheet.querySelector('[data-lang-opt="ja"]'),
      '26x-language search folds diacritics ("espanol" matches Español)');
    // Localized AUTO subtitle diacritic folding ("telefono" matches "Seguir el idioma del teléfono")
    search.value = 'telefono';
    search.dispatchEvent(new w.Event('input'));
    check(!!sheet.querySelector('[data-lang-opt="auto"]'),
      '26x-language search matches localized AUTO subtitle with diacritic folding');
    // Localized AUTO label itself when non-ASCII (e.g. "AUTOMÁTICO" matched by "automatico")
    w.FoxyI18n.register('fr', { exact: { 'AUTO': 'AUTOMATIQUE' }, patterns: {}, units: {}, meta: {} });
    w.FoxyI18n.setMode('fr');
    search.value = 'automatique';
    search.dispatchEvent(new w.Event('input'));
    check(!!sheet.querySelector('[data-lang-opt="auto"]'),
      '26x-language search matches localized AUTO label');
    w.FoxyI18n.setMode('es');
    // Empty state
    search.value = 'zzzznotalang';
    search.dispatchEvent(new w.Event('input'));
    const empty = sheet.querySelector('[data-lang-empty]');
    check(!!empty && empty.textContent === w.FoxyI18n.tx('No matching languages.'),
      '26x-language renders translated empty-state when 0 matches', empty && empty.textContent);
  }
}

// 8. Live ASK FOXY (26x-help-chat.js) + routePillVals in Spanish & RTL
async function runAsyncChecks() {
  const hcSrc = fs.readFileSync(path.join(ROOT, 'build/app/26x-help-chat.js'), 'utf8');
  const { w } = makeWin('en-US', {}, 'es');
  w.FoxyI18n.setMode('es');
  if (!w.crypto || typeof w.crypto.getRandomValues !== 'function') {
    Object.defineProperty(w, 'crypto', { value: globalThis.crypto, configurable: true });
  }
  const HcClass = new w.Function('return class HC {\n  constructor(){this.state={hc:{open:true}};}\n  setState(f){this.state=Object.assign({},this.state,typeof f==="function"?f(this.state):f);}\n  hcScroll(){}\n' + hcSrc + '\n};')();

  // Offline starter tap: keeps canonical q for render-snapshots parity (foxy-render translates s.q on display),
  // while hcAsk translates starter question & resolves canonical HC_STORED -> Spanish with localized stand-in note
  const offlineHc = new HcClass();
  // the chat asks the wallet's one recovery-words detector (08q-problem-words.js `wordsHeld`, review R1): the real one
  const realWordsHeld = ((W) => (t) => W.wordsHeld(t))(require('./harness').loadReal().W);
  w.FoxyWallet = { wordsHeld: realWordsHeld, routeOpen: () => false, privacy: () => ({ tor: 'connecting', offline: true }), nativeRequest: () => Promise.reject(new Error('offline')) };
  const hv = offlineHc.helpChatVals({});
  check(hv.hcStarters.length === 5 && w.FoxyI18n.tx(hv.hcStarters[0].q) === '¿Para quién es Foxy?',
    '26x-help-chat exposes all 5 starters translating cleanly in Spanish', hv.hcStarters[0] && hv.hcStarters[0].q);
  hv.hcStarters[0].tap();
  await new Promise((r) => setTimeout(r, 25));
  const offLines = offlineHc.hcNow().lines;
  check(offLines.length === 2
    && offLines[0].text === '¿Para quién es Foxy?'
    && offLines[1].standIn === true
    && offLines[1].text.includes('Foxy es para quienes')
    && offLines[1].why === 'RESPUESTA GUARDADA \u00b7 NO SE PUDO CONECTAR AL CHAT',
    '26x-help-chat offline starter tap resolves canonical HC_STORED into Spanish with localized stand-in note',
    JSON.stringify(offLines));

  // Online starter tap: sends translated Spanish question to getfoxy.io/api/chat/ask
  const sentBodies = [];
  const onlineHc = new HcClass();
  w.FoxyWallet = {
    wordsHeld: realWordsHeld,
    routeOpen: () => true,
    privacy: () => ({ tor: 'up', unprotected: false }),
    nativeRequest: (o) => { sentBodies.push(o.requestBody); return Promise.resolve(JSON.stringify({ answer: 'Respuesta en español.' })); },
  };
  onlineHc.helpChatVals({}).hcStarters[1].tap();
  await new Promise((r) => setTimeout(r, 25));
  check(sentBodies.length === 1 && sentBodies[0].question === '¿Qué es Cashu?' && sentBodies[0].from === 'starter'
    && onlineHc.hcNow().lines[1].text === 'Respuesta en español.',
    '26x-help-chat online starter tap sends localized question and renders live answer unchanged', JSON.stringify(sentBodies));

  // Refused 12 English BIP-39 words in Spanish: still refused, localized placeholder + HC_REFUSED
  const secHc = new HcClass();
  secHc.hcAsk('legal winner thank year wave sausage worth useful legal winner thank yellow');
  const secLines = secHc.hcNow().lines;
  check(secLines.length === 2
    && secLines[0].text === '(oculto: parecía un secreto)'
    && secLines[1].text.includes('Nunca compartas tus palabras'),
    '26x-help-chat refuses canonical English BIP-39 words in Spanish and localizes refusal text', JSON.stringify(secLines));

  // routePillVals in Spanish and Arabic RTL
  offlineHc.shieldVals = () => ({ shieldState: 'offline' });
  offlineHc.heldPill = () => '$ 3.20 pending with the mint';
  const rpEs = offlineHc.routePillVals({ toggleRange: () => {} });
  check(rpEs.routeState === 'offline' && rpEs.deltaText === 'SIN CONEXIÓN \u00b7 $ 3.20 PENDIENTE',
    'routePillVals translates OFFLINE + pending amount in Spanish', rpEs.deltaText);

  w.FoxyI18n.register('ar', {
    exact: { 'OFFLINE': 'غير متصل', 'CONNECTING': 'جارٍ الاتصال', 'MINT NOT ANSWERING': 'المنت لا يستجيب', 'IP ADDRESS EXPOSED': 'عنوان IP مكشوف' },
    patterns: { 'pending_amt': '{0} قيد الانتظار' },
    units: {},
    meta: {},
  });
  w.FoxyI18n.setMode('ar');
  const rpAr = offlineHc.routePillVals({ toggleRange: () => {} });
  // (the pattern's value comes isolated from the translator itself, FSI/PDI, foxy-i18n.js `fmt`; the pill adds no second isolate)
  check(rpAr.routeState === 'offline' && rpAr.deltaText === 'غير متصل \u00b7 \u2068$ 3.20\u2069 قيد الانتظار',
    'routePillVals translates OFFLINE + pending amount in Arabic RTL with one isolate round the amount', rpAr.deltaText);
}

runAsyncChecks().then(() => {
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
}, (err) => {
  console.error(err);
  process.exit(1);
});
