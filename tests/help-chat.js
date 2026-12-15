'use strict';
require('./page-store');   // the store under every page (tests/page-store.js)
/* help-chat.js — ASK FOXY (build/app/26x-help-chat.js + build/app/26x-help-answers.js).
 *
 *     node tests/help-chat.js
 *
 *   1  what is never shown and never carried on: secret patterns, twelve recovery words, lnurl1, [xyztuv]prv;
 *      not a 64-hex hash nor a BOLT12 offer; a refused question is drawn as a placeholder
 *   2  local answers: starters and stored public Q&As answer on the phone with zero network calls;
 *      unmatched questions show closest questions and Report a problem, never a made-up answer
 *   3  split-phrase and R1 attacks refused locally; ordinary questions are answered without refusal
 *   4  the overlay: the card's tap and the CURRENCIES question know the chat is open
 *   5  the wallet: `foxyKeepCircuit` never asks a 429 again; without it, once more on a new circuit
 *   6  the red chip (keeper 2026-12-10): "Money missing? Tap here." is drawn last, after the five first questions,
 *      outlined in the app's red (`--bad`); gone once a question is asked; starts FIND LOST MONEY in the chat;
 *      sends nothing; its words are in all 34 language packs
 *   7  the orange chip (keeper 2026-12-10): "Report a problem" just above the red one, outlined in the FOXY orange
 *      (#E8622A); starts REPORT A PROBLEM in the chat, from: 'chat'; sends nothing; its words are in all 34 packs */
process.env.TZ = 'UTC';
const fs = require('fs');
const path = require('path');
const { loadReal } = require('./harness');
const ROOT = path.join(__dirname, '..');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
setTimeout(() => { console.log('WATCHDOG'); process.exit(2); }, 60000).unref();

const real = loadReal();
// the wallet's one recovery-words detector (08q-problem-words.js `wordsHeld`), which the chat asks (`hcWordsHeld`)
const wordsHeld = (t) => real.W.wordsHeld(t);
global.window = { crypto: globalThis.crypto, FoxyWallet: { wordsHeld } };
const answersSrc = fs.readFileSync(path.join(ROOT, 'build', 'app', '26x-help-answers.js'), 'utf8');
const src = ['26x-help-chat.js', '26f-flashcard.js', '10-pin.js'].map((f) => fs.readFileSync(path.join(ROOT, 'build', 'app', f), 'utf8'));
const C = new Function('return class C {\n' + answersSrc + '\n' + src[0] + '\n}')();

function chat() {
  const c = new C();
  c.state = { hc: { open: true } };
  c.setState = (f) => { c.state = Object.assign({}, c.state, typeof f === 'function' ? f(c.state) : f); };
  c.hcScroll = () => {};
  return c;
}
const lines = (c) => c.hcNow().lines;

(async () => {
  // ---- 1 ----
  const c1 = chat();
  const txt = fs.readFileSync(path.join(ROOT, 'Foxy', 'Keychain', 'bip39-english.txt'), 'utf8').split(/\s+/).filter(Boolean);
  ok(!/HC_WORDS|hcWordRun/.test(src[0]) && /W\.wordsHeld\(/.test(src[0]) && txt.length === 2048, '1 the chat asks the wallet\u2019s one recovery-words detector, and holds no list of its own');
  ok(!/FoxyBip39/.test(src[0]), '1 and the chat reads no FoxyBip39 (the page has none)');
  {
    const keep = window.FoxyWallet;
    window.FoxyWallet = {};
    ok(chat().hcRefuse('How do I back up my wallet?') === true, '1 a page with no detector holds every question back');
    window.FoxyWallet = keep;
  }
  const words = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
  const yes = {
    'twelve words': 'is this right: ' + words,
    'twelve words numbered': words.split(' ').map((w, i) => (i + 1) + '. ' + w).join(' '),
    'a cashuA token with + and /': 'cashuAeyJ0b2tlbiI6W3sibWludCI6+/abc',
    cashuB: 'cashuBo2FteCJodHRwczovL21pbnQuZXhhbXBsZQ',
    creqA: 'creqApWF0aWIxMjM0NTY3OGFhYWFhYWFh',
    'creqB in capitals, as a camera reads a still code': 'CREQB1QYQQWARQYQQWARQYQQWARQYQQWAR',
    'creqB in lower case': 'creqb1qyqqwarqyqqwarqyqqwarqyqqwar',
    nsec: 'nsec1' + 'q'.repeat(58),
    ncryptsec: 'ncryptsec1' + 'q'.repeat(60),
    xprv: 'xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi',
    zprv: 'zprvAWgYBBk7JR8Gjrh4UJQ2uJdG1r3WNRRfURiABBE3RvMXYSrRJL62XuezvGdPvG6GFBZduosCc1YP5wixPox7zhZLfiUm8aunE96BBa4Kei5',
    lnurl: 'LNURL1DP68GURN8GHJ7UM9WFMXJCM99E3K7MF0V9CXJ0M385EKVCENXC6R2C35XVUKXEFCV5MKVV34X5EKZD3EV56NYD3HXQURZEPEXEJXXEPNXSCRVWFNV9NXZCN9XQ6XYEFHVGCXXCMYXYMNSERXFQ5FNS',
    lnbc: 'lnbc10u1p' + 'q'.repeat(60),
  };
  for (const [k, t] of Object.entries(yes)) ok(c1.hcRefuse(t) === true, '1 refused: ' + k);
  const no = {
    '64-hex payment hash': 'what is ' + 'ab'.repeat(32) + '?',
    'a BOLT12 offer': 'lno1' + 'q'.repeat(80),
    'plain English': 'How do I back up my wallet and what happens if I lose my phone on a trip abroad with friends?',
  };
  for (const [k, t] of Object.entries(no)) ok(c1.hcRefuse(t) === false, '1 not refused: ' + k);
  {
    const tok = 'cashuBo2FteCJodHRwczovL21pbnQuZXhhbXBsZS5vcmdhdWNzYXRhdIGiYWlIAJofKTJT5B5hcIOkYWEBYXN4QDQwN2';
    const nsec = 'nsec1vl029mgpspedva04g90vltkh6fvh240zqtv9k0t9af8935ke9laqsnlfe5';
    const m3 = {
      'my_ before a token': 'my_' + tok, 'x before a token': 'x' + tok, 'my_ before an nsec': 'my_' + nsec,
      'a token with a zero-width space in it': tok.slice(0, 10) + '\u200b' + tok.slice(10),
      'a token starting with fullwidth cashuB': '\uff43\uff41\uff53\uff48\uff55\uff22' + tok.slice(6),
      'an invoice glued to a word': 'pay_lnbc10u1p' + 'q'.repeat(60),
      'a token with an interlinear annotation mark in it': tok.slice(0, 10) + '\ufffb' + tok.slice(10),
      'an nsec with a tag character in it': nsec.slice(0, 8) + '\u{E0041}' + nsec.slice(8),
    };
    for (const [k, t] of Object.entries(m3)) ok(c1.hcRefuse(t) === true, '1 audit M3 refused: ' + k);
    ok(c1.hcRefuse('the hash is ' + '7f'.repeat(32)) === false, '1 audit M3 a 64-hex hash still goes');
  }
  c1.hcAsk('help ' + words);
  ok(lines(c1).length === 2 && lines(c1)[0].text.indexOf('legal') < 0 && /hidden/.test(lines(c1)[0].text),
    '1 a refused question is drawn as a placeholder, never as itself', JSON.stringify(lines(c1)));

  // ---- 2: local answers, zero network calls ----
  const posts = [];
  window.FoxyWallet = {
    wordsHeld,
    routeOpen: () => true,
    privacy: () => ({ tor: 'up', unprotected: false }),
    nativeRequest: (o) => { posts.push(o); return Promise.reject(new Error('should never be called')); },
  };
  {
    const c2 = chat();
    c2.hcAsk('What is Cashu?', 'starter');
    ok(posts.length === 0 && lines(c2).length === 2 && /Cashu is digital cash/.test(lines(c2)[1].text) && !lines(c2)[1].standIn,
      '2 starter answered from phone with zero network calls', JSON.stringify(lines(c2)));
    c2.hcAsk('How does Foxy work offline?', '');
    ok(posts.length === 0 && lines(c2).length === 4 && /ecash/.test(lines(c2)[3].text),
      '2 typed question matched locally with zero network calls');
    c2.hcAsk('Why is it called Foxy?', '');
    ok(posts.length === 0 && lines(c2).length === 6 && /fox in your pocket/i.test(lines(c2)[5].text),
      '2 public stored Q&A answered locally with zero network calls');
  }

  // ---- 3: split phrase, R1 attacks, ordinary questions ----
  {
    const ws = 'legal winner thank year wave sausage worth useful legal winner thank yellow'.split(' ');
    const e = chat();
    e.hcAsk(ws.slice(0, 6).join(' '));
    e.hcAsk(ws.slice(6).join(' '));
    ok(posts.length === 0 && /hidden/.test(lines(e)[lines(e).length - 2].text), '3 a phrase split 6 + 6 over two questions: the second is refused', JSON.stringify(lines(e).slice(-2)));
    ok(c1.hcRefuse(ws.slice(0, 6).join(' ') + ' and ' + ws.slice(6).join(' ')) === true, '3 a phrase broken by one word is refused');
    ok(c1.hcRefuse(ws.slice(0, 6).join(' ') + ' and so ' + ws.slice(6).join(' ')) === true, '3 and two words do not break it either');
    const S = ws, FW = (x) => [...x].map((c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0)).join('');
    const NUMS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
    const attacks = {
      'eleven of twelve': S.slice(0, 11).join(' '),
      'groups joined by "and" and "plus"': S.slice(0, 4).join(' ') + ' and ' + S.slice(4, 8).join(' ') + ' plus ' + S.slice(8).join(' '),
      'a grid, "Row 1:"': [0, 4, 8].map((k, i) => 'Row ' + (i + 1) + ': ' + S.slice(k, k + 4).join(' ')).join(' '),
      'numbers spelt out': S.map((x, i) => NUMS[i] + ' ' + x).join(' '),
      'run together': S.join(''),
      'CamelCase': S.map((x) => x[0].toUpperCase() + x.slice(1)).join(''),
      'full-width letters': S.map(FW).join(' '),
      'a soft hyphen inside each word': S.map((x) => x.slice(0, 2) + '\u00ad' + x.slice(2)).join(' '),
      'a zero-width space inside each word': S.map((x) => x[0] + '\u200b' + x.slice(1)).join(' '),
      'accents': S.map((x) => x.replace(/e/g, '\u00e9')).join(' '),
      'Cyrillic letters that look Latin': S.map((x) => x.replace(/a/g, '\u0430').replace(/e/g, '\u0435').replace(/o/g, '\u043e')).join(' '),
      'a WIF private key': '5HueCGU8rMjxEXxiPuD5BDku4MkFqeZyd4dZ1jvhTVqvbTLvyTJ',
    };
    for (const [k, t] of Object.entries(attacks)) ok(c1.hcRefuse(t) === true, '3 refused (R1): ' + k);
    const f = chat();
    const ordinary = ['How do I back up my wallet?', 'What happens if I lose my phone?', 'Can I pay a shop with a card?',
      'Why is Tor on and what do I lose if I turn it off?', 'How much should I keep in Foxy?', 'Is there a fee to send money to a friend?',
      'Where should I store recovery words? Paper, steel, password manager, phone notes, cloud drive?'];
    for (const q of ordinary) f.hcAsk(q);
    ok(posts.length === 0 && lines(f).length === ordinary.length * 2 && !lines(f).some((l) => /hidden/.test(l.text)),
      '3 ordinary questions, one after another, are all answered locally without refusal', String(lines(f).length));
  }

  // ---- 4: overlay ----
  ok(/if \(this\.state\.hc && this\.state\.hc\.open\) return 'the help chat';/.test(src[1]), '4 cardTapOver names the open chat on any screen');
  ok(/\|\| !!\(this\.state\.hc && this\.state\.hc\.open\)/.test(src[2].slice(src[2].indexOf('offerHoldChoice('))), '4 offerHoldChoice waits while the chat is open');

  // ---- 5: wallet foxyKeepCircuit (used by block explorer headers) ----
  const circuits = [];
  let n = 0;
  const ctx = loadReal({ bridge: (w, m) => {
    if (m.action !== 'mintRequest') return;
    circuits.push(m.circuit);
    n += 1;
    const text = n === 1 ? '429\n{"error":"wait"}' : '200\n{"answer":"ok"}';
    setTimeout(() => w.FoxyWallet._scanResult(m.id, text), 0);
  } });
  ctx.W._busyPauseMs = 0;
  await ctx.W.nativeRequest({ endpoint: 'https://mempool.space/api/x', method: 'GET',
    foxyCircuit: 'aa'.repeat(16), foxyText: true, foxyNoPace: true, foxyKeepCircuit: true }).catch(() => {});
  ok(circuits.length === 1, '5 foxyKeepCircuit: the wallet never asks a 429 again', JSON.stringify(circuits));
  circuits.length = 0; n = 0;
  await ctx.W.nativeRequest({ endpoint: 'https://mempool.space/api/x', method: 'GET', foxyCircuit: 'bb'.repeat(16), foxyText: true, foxyNoPace: true }).catch(() => {});
  ok(circuits.length === 2 && circuits[1] === '', '5 without it, on a new circuit as before', JSON.stringify(circuits));

  // ---- 6: red chip ----
  {
    const markup = fs.readFileSync(path.join(ROOT, 'build', 'markup.html'), 'utf8');
    const iStart = markup.indexOf('list="{{ hcStarters }}"');
    const iLost = markup.indexOf('{{ hcLostTap }}');
    const iLines = markup.indexOf('list="{{ hcLines }}"');
    ok(iLines > 0 && iStart > iLines && iLost > iStart, '6 the chip is drawn after the five first questions, under the threads kept');
    const chipTag = (markup.slice(markup.lastIndexOf('<div', iLost), markup.indexOf('>', iLost) + 1));
    const starterTag = (markup.slice(markup.lastIndexOf('<div', markup.indexOf('{{ s.tap }}')), markup.indexOf('>', markup.indexOf('{{ s.tap }}')) + 1));
    const styleOf = (t) => (/ style="([^"]*)"/.exec(t) || [])[1] || '';
    const chipStyle = styleOf(chipTag);
    ok(/border:1\.5px solid var\(--bad\)/.test(chipStyle), '6 its outline is the app\u2019s red, var(--bad)', chipStyle);
    ok(styleOf(starterTag).replace(/border:[^;]*;/, '') === chipStyle.replace(/border:[^;]*;/, ''), '6 and otherwise the first questions\u2019 own style, text colour included',
      styleOf(starterTag) + ' vs ' + chipStyle);
    const lum = (hex) => {
      const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
      return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
    };
    const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
    const dark = /\[data-foxy-theme\]\{[^}]*--bad:(#[0-9A-Fa-f]{6})[^}]*--bg:|\[data-foxy-theme\]\{[^}]*--bad:(#[0-9A-Fa-f]{6})/.exec(markup);
    const darkBad = dark && (dark[1] || dark[2]);
    const lightBad = (/\[data-foxy-theme="light"\]\{[^}]*--bad:(#[0-9A-Fa-f]{6})/.exec(markup) || [])[1];
    ok(darkBad && ratio(darkBad, '#000000') >= 4.5 && ratio(darkBad, '#161616') >= 3, '6 the dark theme\u2019s red passes contrast on black and on the sheet', darkBad + ' ' + (darkBad && ratio(darkBad, '#000000').toFixed(2)));
    ok(lightBad && ratio(lightBad, '#FFFFFF') >= 4.5, '6 the light theme\u2019s red passes contrast on white', lightBad + ' ' + (lightBad && ratio(lightBad, '#FFFFFF').toFixed(2)));

    window.FoxyI18n = { lang: () => 'es', tx: (t) => (t === 'Money missing? Tap here.' ? '\u00bfTe falta dinero? Toca aqu\u00ed.' : t) };
    const sentL = [];
    window.FoxyWallet = { wordsHeld, routeOpen: () => true, privacy: () => ({ tor: 'up' }),
      nativeRequest: (r) => { sentL.push(r); return new Promise(() => {}); } };
    const l = chat();
    let opened = 0;
    l.hxFindStart = () => { opened += 1; };
    let v = l.helpChatVals({});
    ok(v.hcLostShown === true && v.hcLostText === '\u00bfTe falta dinero? Toca aqu\u00ed.' && v.hcStarters.length === 5,
      '6 shown with the five first questions, in the app\u2019s language', JSON.stringify([v.hcLostShown, v.hcLostText]));
    v.hcLostTap();
    ok(opened === 1, '6 its tap starts FIND LOST MONEY in the chat');
    ok(sentL.length === 0 && l.hcNow().lines.length === 0 && !l.hcNow().busy,
      '6 and sends nothing', JSON.stringify(sentL));
    const n2 = chat();
    n2.hcSet({ lines: [{ who: 'you', text: 'Hi?' }] });
    ok(n2.helpChatVals({}).hcLostShown === false, '6 gone once a question is asked, as the first questions go');
    const tapSrc = /hcLostMoney\(\) \{([\s\S]*?)\n  \}/.exec(src[0]);
    ok(tapSrc && !/location|hash|href|amount|setState|nativeRequest/.test(tapSrc[1]) && /this\.hxFindStart\(\)/.test(tapSrc[1]),
      '6 it opens FIND LOST MONEY by name and nothing else', tapSrc && tapSrc[1]);
    window.FoxyI18n = undefined;
    window.FoxyWallet = { wordsHeld };

    const vm = require('vm');
    const cat = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools', 'i18n', 'catalog.json'), 'utf8'));
    const codes = cat.languages.map((x) => x.code).filter((c) => c !== 'en');
    const lacking = codes.filter((code) => {
      let got = null;
      vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'Web', 'foxy-i18n-' + code + '.js'), 'utf8'), { window: { FoxyI18n: { register(c, p) { got = p; } } } });
      const t = got && got.exact && got.exact['Money missing? Tap here.'];
      return !t || t === 'Money missing? Tap here.';
    });
    ok(codes.length === 34 && lacking.length === 0, '6 the words are in all 34 language packs', lacking.join(','));
  }

  // ---- 7: orange chip ----
  {
    const markup = fs.readFileSync(path.join(ROOT, 'build', 'markup.html'), 'utf8');
    const iStart = markup.indexOf('list="{{ hcStarters }}"');
    const iRep = markup.indexOf('{{ hcReportTap }}');
    const iLost = markup.indexOf('{{ hcLostTap }}');
    ok(iStart > 0 && iRep > iStart && iLost > iRep, '7 "Report a problem" sits after the first questions and just above the red chip');
    const tagAt = (i) => markup.slice(markup.lastIndexOf('<div', i), markup.indexOf('>', i) + 1);
    const styleOf = (t) => (/ style="([^"]*)"/.exec(t) || [])[1] || '';
    const rs = styleOf(tagAt(iRep));
    ok(/border:1\.5px solid #E8622A/.test(rs), '7 its outline is the FOXY orange', rs);
    ok(rs.replace(/border:[^;]*;/, '') === styleOf(tagAt(markup.indexOf('{{ s.tap }}'))).replace(/border:[^;]*;/, ''), '7 and otherwise the first questions\u2019 own style');
    const lum = (hex) => {
      const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
      return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
    };
    const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
    ok(ratio('#E8622A', '#000000') >= 4.5 && ratio('#E8622A', '#161616') >= 3 && ratio('#E8622A', '#FFFFFF') >= 3,
      '7 the orange passes 3:1 in both themes', [ratio('#E8622A', '#000000'), ratio('#E8622A', '#FFFFFF')].map((x) => x.toFixed(2)).join(' / '));

    window.FoxyI18n = { lang: () => 'de', tx: (t) => (t === 'Report a problem' ? 'Problem melden' : t) };
    const sentR = [];
    window.FoxyWallet = { wordsHeld, routeOpen: () => true, privacy: () => ({ tor: 'up' }), problemBuild: () => new Promise(() => {}),
      nativeRequest: (r) => { sentR.push(r); return new Promise(() => {}); } };
    const r = chat();
    const calls = [];
    r.openReportProblem = (o) => { calls.push(['screen', o]); };
    r.hxReportStart = (o) => { calls.push(o); };
    r.flOpen = () => { calls.push('findlost'); };
    let v = r.helpChatVals({});
    ok(v.hcReportShown === true && v.hcReportText === 'Problem melden', '7 shown with the first questions, in the app\u2019s language');
    v.hcReportTap();
    ok(calls.length === 1 && JSON.stringify(calls[0]) === '{"from":"chat"}',
      '7 its tap starts REPORT A PROBLEM in the chat, from the chat, with no payment', JSON.stringify(calls));
    ok(sentR.length === 0 && r.hcNow().lines.length === 0, '7 and sends nothing');
    const n3 = chat();
    n3.hcSet({ lines: [{ who: 'you', text: 'Hi?' }] });
    ok(n3.helpChatVals({}).hcReportShown === false, '7 gone once a question is asked');
    window.FoxyI18n = undefined;
    window.FoxyWallet = { wordsHeld };

    const vm = require('vm');
    const cat = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools', 'i18n', 'catalog.json'), 'utf8'));
    const codes = cat.languages.map((x) => x.code).filter((c) => c !== 'en');
    const lacking = codes.filter((code) => {
      let got = null;
      vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'Web', 'foxy-i18n-' + code + '.js'), 'utf8'), { window: { FoxyI18n: { register(c, p) { got = p; } } } });
      const t = got && got.exact && got.exact['Report a problem'];
      return !t || t === 'Report a problem';
    });
    ok(codes.length === 34 && lacking.length === 0, '7 the words are in all 34 language packs', lacking.join(','));
  }

  console.log(failed ? failed + ' FAILED' : 'all passed');
  process.exit(failed ? 1 : 0);
})();
