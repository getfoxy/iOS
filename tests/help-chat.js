'use strict';
require('./page-store');   // the store under every page (tests/page-store.js)
/* help-chat.js — ASK FOXY (build/app/26x-help-chat.js), what the outside review of 2026-11-24 asked of it.
 *
 *     node tests/help-chat.js
 *
 *   1  what is never sent and never drawn: the server's secret patterns, twelve recovery words, lnurl1, [xyztuv]prv;
 *      not a 64-hex hash nor a BOLT12 offer; a refused question is drawn as a placeholder
 *   2  the puzzle: more than 24 bits refused; a stopped job stops solving
 *   3  each question numbered: closing the chat, or the time running out, stops its puzzle and its post; a timed-out
 *      question that never left says the stored answer, one that left never says "not reached"
 *   4  the route: WORK OFFLINE (routeOpen false) sends nothing; a route turned unprotected or offline mid-puzzle sends nothing
 *   5  the network: a 5xx is no answer (the stored answer); the answer is cut at 8 KB and `next` keeps short strings only;
 *      the post asks the wallet to keep its circuit on a 429; each question has a circuit of its own, shared with its puzzle
 *   6  the overlay: the card's tap and the CURRENCIES question know the chat is open
 *   7  the wallet: `foxyKeepCircuit` never asks a 429 again; without it, once more on a new circuit
 *   8  round 2: a 429 then the chat closed, or WORK OFFLINE chosen, sends no second post; the chat's own one retry stays on
 *      its circuit; a stopped question's time-out says nothing about the next; a phrase split 6 + 6 over two questions,
 *      or broken by one word, is refused (`hcRefuseWithEarlier`, `hcWordsHeld`, the wallet's `wordsHeld`); the reviewer's
 *      R1 attacks are refused; ordinary questions, one after another, are not
 *   9  `lang` and `pick`: a first question pressed sends the app's language and "en:" with its English text, though shown
 *      translated; a suggestion with the server's key sends "k:" and that key; one with no key, typed words, and a
 *      response whose `nextKeys` is missing, of the wrong length, not strings or too long send no `pick`; nothing else
 *      is added to the request
 *  10 the red chip (keeper 2026-12-10): "Money missing? Tap here." is drawn last, after the five first questions, outlined in
 *      the app's red (`--bad`, which passes 3:1 against the chat's background in both themes) and otherwise as they are;
 *      gone once a question is asked; its tap starts FIND LOST MONEY in the chat (Build 34: tests/help-flows.js), and
 *      sends nothing, solves no puzzle and asks no model; a question under way is stopped by it; its words are in all 34
 *      language packs
 *  11 the orange chip (keeper 2026-12-10): "Report a problem" just above the red one, outlined in the FOXY orange (#E8622A,
 *      3:1 or more on black and white); its tap starts REPORT A PROBLEM in the chat (Build 34), its report from: 'chat',
 *      and sends nothing; its words are in all 34 packs
 *
 * The chat's own functions on a stand-in component; the real wallet (tests/harness.js `loadReal`) for 7. */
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
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
setTimeout(() => { console.log('WATCHDOG'); process.exit(2); }, 60000).unref();

const real = loadReal();
// the wallet's one recovery-words detector (08q-problem-words.js `wordsHeld`), which the chat asks (`hcWordsHeld`)
const wordsHeld = (t) => real.W.wordsHeld(t);
global.window = { crypto: globalThis.crypto, FoxyWallet: { wordsHeld } };
const src = ['26x-help-chat.js', '26f-flashcard.js', '10-pin.js'].map((f) => fs.readFileSync(path.join(ROOT, 'build', 'app', f), 'utf8'));
const C = new Function('return class C {' + src[0] + '}')();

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
  // review R1: the chat holds no list of its own; it asks the wallet's one detector, whose list is the phone's 2,048 words
  // (tests/report-problem.js checks the list); with no detector, nothing is sent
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
  // (Build 34 audit M3) no word boundary in front, NFKC, invisible characters out: these all went before
  {
    const tok = 'cashuBo2FteCJodHRwczovL21pbnQuZXhhbXBsZS5vcmdhdWNzYXRhdIGiYWlIAJofKTJT5B5hcIOkYWEBYXN4QDQwN2';
    const nsec = 'nsec1vl029mgpspedva04g90vltkh6fvh240zqtv9k0t9af8935ke9laqsnlfe5';
    const m3 = {
      'my_ before a token': 'my_' + tok, 'x before a token': 'x' + tok, 'my_ before an nsec': 'my_' + nsec,
      'a token with a zero-width space in it': tok.slice(0, 10) + '\u200b' + tok.slice(10),
      'a token starting with fullwidth cashuB': '\uff43\uff41\uff53\uff48\uff55\uff22' + tok.slice(6),
      'an invoice glued to a word': 'pay_lnbc10u1p' + 'q'.repeat(60),
      // (outside audit #3, Android M11 parity) any format character (\p{Cf}), not only the listed ones
      'a token with an interlinear annotation mark in it': tok.slice(0, 10) + '\ufffb' + tok.slice(10),
      'an nsec with a tag character in it': nsec.slice(0, 8) + '\u{E0041}' + nsec.slice(8),
    };
    for (const [k, t] of Object.entries(m3)) ok(c1.hcRefuse(t) === true, '1 audit M3 refused: ' + k);
    ok(c1.hcRefuse('the hash is ' + '7f'.repeat(32)) === false, '1 audit M3 a 64-hex hash still goes');
  }
  c1.hcAsk('help ' + words);
  ok(lines(c1).length === 2 && lines(c1)[0].text.indexOf('legal') < 0 && /hidden/.test(lines(c1)[0].text),
    '1 a refused question is drawn as a placeholder, never as itself', JSON.stringify(lines(c1)));

  // ---- 2 ----
  let r = await c1.hcSolve('0123456789abcdef0123456789abcdef', 25).then(() => 'solved', (e) => e.message);
  ok(r === 'puzzle', '2 a puzzle of 25 bits is refused', r);
  let alive = true;
  const t0 = Date.now();
  const p = c1.hcSolve('0123456789abcdef0123456789abcdef', 24, () => alive).then(() => 'solved', (e) => e.message);
  await wait(30);
  alive = false;
  r = await p;
  ok(r === 'stopped' && Date.now() - t0 < 2000, '2 a stopped job stops solving', r + ' in ' + (Date.now() - t0) + ' ms');

  // ---- 3 ----
  const posts = [];
  let puzzleHold = null;
  const routeState = { open: true, unprotected: false };
  const stubWallet = (over) => Object.assign({
    wordsHeld,
    routeOpen: () => routeState.open,
    privacy: () => ({ tor: 'up', unprotected: routeState.unprotected }),
    nativeRequest: (o) => {
      if (/challenge$/.test(o.endpoint)) return new Promise((res) => { puzzleHold = () => res(JSON.stringify({ challenge: '0123456789abcdef0123456789abcdef', difficulty: 4 })); });
      posts.push(o);
      return Promise.resolve(JSON.stringify({ answer: 'An answer.', next: ['One?', { a: 1 }, 'x'.repeat(500)], freeLeft: 4 }));
    },
  }, over || {});
  window.FoxyWallet = stubWallet();
  // a question needing the puzzle, the chat closed while the challenge is out: nothing posted, nothing drawn after
  const c3 = chat();
  c3.state.hc.freeLeft = 0;
  c3.hcAsk('What is a mint?');
  await wait(10);
  c3.hcClose();
  if (puzzleHold) puzzleHold();
  await wait(100);
  ok(posts.length === 0 && lines(c3).length === 1 && c3.hcNow().busy === false, '3 closed mid-puzzle: no post, no answer drawn, not busy',
    posts.length + ' / ' + JSON.stringify(lines(c3)));
  // timed out before it left: the stored answer, marked, and nothing posted later
  const c3b = chat();
  c3b.HC_TIMEOUT_MS = 30;
  c3b.state.hc.freeLeft = 0;
  puzzleHold = null;
  c3b.hcAsk('What is Cashu?', 'starter');
  await wait(80);
  if (puzzleHold) puzzleHold();
  await wait(100);
  const last3b = lines(c3b)[lines(c3b).length - 1];
  ok(posts.length === 0 && last3b.standIn === true && /Cashu is digital cash/.test(last3b.text),
    '3 timed out before it left: the stored answer, and no post after', posts.length + ' / ' + JSON.stringify(last3b));
  // timed out after it left: never "not reached"
  const c3c = chat();
  c3c.HC_TIMEOUT_MS = 30;
  window.FoxyWallet = stubWallet({ nativeRequest: (o) => { posts.push(o); return new Promise(() => {}); } });
  c3c.hcAsk('What is Cashu?', 'starter');
  await wait(80);
  const last3c = lines(c3c)[lines(c3c).length - 1];
  ok(posts.length === 1 && !last3c.standIn && !/reach/i.test(last3c.text), '3 timed out after it left: no "not reached", no stored answer',
    JSON.stringify(last3c));
  posts.length = 0;

  // ---- 4 ----
  window.FoxyWallet = stubWallet();
  routeState.open = false;
  const c4 = chat();
  c4.hcAsk('What is Cashu?', 'starter');
  await wait(30);
  ok(posts.length === 0 && lines(c4)[1].standIn === true, '4 WORK OFFLINE (routeOpen false): nothing sent, the stored answer');
  routeState.open = true;
  for (const [what, flip] of [['offline', () => { routeState.open = false; }], ['unprotected', () => { routeState.unprotected = true; }]]) {
    const c = chat();
    c.state.hc.freeLeft = 0;
    puzzleHold = null;
    c.hcAsk('What is a mint?');
    await wait(10);
    flip();
    if (puzzleHold) puzzleHold();
    await wait(100);
    ok(posts.length === 0, '4 the route turned ' + what + ' during the puzzle: the question is not sent', String(posts.length));
    routeState.open = true;
    routeState.unprotected = false;
  }

  // ---- 5 ----
  window.FoxyWallet = stubWallet({ nativeRequest: (o) => { posts.push(o); return Promise.reject(Object.assign(new Error('503'), { status: 503, body: { error: 'x' } })); } });
  const c5 = chat();
  c5.hcAsk('How does Foxy work offline?', 'starter');
  await wait(30);
  ok(lines(c5)[1].standIn === true && /ecash/.test(lines(c5)[1].text) && /DID NOT ANSWER/.test(lines(c5)[1].why),
    '5 a 5xx is no answer: the stored answer, marked as the chat not answering', JSON.stringify(lines(c5)[1]));
  posts.length = 0;
  window.FoxyWallet = stubWallet({ nativeRequest: (o) => { posts.push(o); return Promise.resolve(JSON.stringify({ answer: 'y'.repeat(20000), next: ['One?', { a: 1 }, 'x'.repeat(500), 7] })); } });
  const c5b = chat();
  c5b.hcAsk('Tell me everything');
  await wait(30);
  const a5 = lines(c5b)[1];
  ok(a5.text.length === 8192, '5 the answer is cut at 8 KB', String(a5.text.length));
  ok(a5.next.length === 2 && a5.next[0] === 'One?' && a5.next[1].length === 200, '5 `next`: strings only, 200 characters each at most', JSON.stringify(a5.next.map((q) => q.length)));
  ok(posts[0].foxyKeepCircuit === true && /^[0-9a-f]{32}$/.test(posts[0].foxyCircuit), '5 the post keeps its circuit on a 429');
  c5b.hcAsk('And again');
  await wait(30);
  ok(posts.length === 2 && posts[0].foxyCircuit !== posts[1].foxyCircuit, '5 each question has a circuit of its own');
  ok(JSON.stringify(Object.keys(posts[0].requestBody)) === '["question","lang"]' && posts[0].requestBody.lang === 'en',
    '5 only the question and the app\u2019s language are sent', JSON.stringify(posts[0].requestBody));

  // ---- 6 ----
  ok(/if \(this\.state\.screen === 'home' && this\.state\.hc && this\.state\.hc\.open\) return 'the help chat';/.test(src[1]), '6 cardTapOver names the open chat, while home is the screen');
  ok(/\|\| !!\(this\.state\.hc && this\.state\.hc\.open\)/.test(src[2].slice(src[2].indexOf('offerHoldChoice('))), '6 offerHoldChoice waits while the chat is open');

  // ---- 7 ----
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
  await ctx.W.nativeRequest({ endpoint: 'https://getfoxy.io/api/chat/ask', method: 'POST', requestBody: { question: 'q' },
    foxyCircuit: 'aa'.repeat(16), foxyText: true, foxyNoPace: true, foxyKeepCircuit: true }).catch(() => {});
  ok(circuits.length === 1, '7 foxyKeepCircuit: the wallet never asks a 429 again (the chat decides)', JSON.stringify(circuits));
  circuits.length = 0; n = 0;
  await ctx.W.nativeRequest({ endpoint: 'https://mempool.space/api/x', method: 'GET', foxyCircuit: 'bb'.repeat(16), foxyText: true, foxyNoPace: true }).catch(() => {});
  ok(circuits.length === 2 && circuits[1] === '', '7 without it, on a new circuit as before', JSON.stringify(circuits));

  // ---- 8 ----
  {
    const sent8 = [];
    const busy = (o) => { sent8.push(o); return Promise.reject(Object.assign(new Error('429'), { status: 429, body: { error: 'Wait a moment.' } })); };
    routeState.open = true;
    window.FoxyWallet = stubWallet({ nativeRequest: busy });
    const a = chat();
    a.HC_BUSY_PAUSE_MS = 40;
    a.hcAsk('What is a mint?');
    await wait(5);
    a.hcClose();
    await wait(120);
    ok(sent8.length === 1, '8 a 429, then the chat closed: no second post', String(sent8.length));
    sent8.length = 0;
    const b = chat();
    b.HC_BUSY_PAUSE_MS = 40;
    b.hcAsk('What is a mint?');
    await wait(5);
    routeState.open = false;
    await wait(120);
    routeState.open = true;
    ok(sent8.length === 1, '8 a 429, then WORK OFFLINE: no second post', String(sent8.length));
    sent8.length = 0;
    const c = chat();
    c.HC_BUSY_PAUSE_MS = 10;
    c.hcAsk('What is a mint?');
    await wait(120);
    ok(sent8.length === 2 && sent8[0].foxyCircuit === sent8[1].foxyCircuit && /Wait a moment/.test(lines(c)[1].text),
      '8 otherwise the chat asks once more, on the same circuit, and then says the server\u2019s words', JSON.stringify(lines(c)[1]));
    // a stopped question's time-out
    let slow = null;
    window.FoxyWallet = stubWallet({ nativeRequest: (o) => {
      if (o.requestBody.question === 'Q1') return new Promise((res) => { slow = res; });
      return new Promise((res) => setTimeout(() => res(JSON.stringify({ answer: 'A2' })), 15));
    } });
    const d = chat();
    d.HC_TIMEOUT_MS = 50;
    d.hcAsk('Q1');
    await wait(10);
    d.hcClose();
    d.hcOpen();
    // Q2 with the usual clock, asked inside Q1's 50 ms
    d.HC_TIMEOUT_MS = 45000;
    d.hcAsk('Q2');
    await wait(150);
    if (slow) slow(JSON.stringify({ answer: 'A1 late' }));
    await wait(20);
    const texts = lines(d).map((l) => l.text);
    ok(JSON.stringify(texts) === JSON.stringify(['Q1', 'Q2', 'A2']) || (texts[2] === 'A2' && texts.length === 3),
      '8 Q1 slow, closed and reopened: Q2 is answered as normal, and Q1 says nothing', JSON.stringify(texts));
    // the split phrase and the broken phrase
    window.FoxyWallet = stubWallet();
    const ws = 'legal winner thank year wave sausage worth useful legal winner thank yellow'.split(' ');
    const e = chat();
    e.hcAsk(ws.slice(0, 6).join(' '));
    await wait(20);
    const before = posts.length;
    e.hcAsk(ws.slice(6).join(' '));
    await wait(20);
    ok(posts.length === before && /hidden/.test(lines(e)[lines(e).length - 2].text), '8 a phrase split 6 + 6 over two questions: the second is refused', JSON.stringify(lines(e).slice(-2)));
    ok(c1.hcRefuse(ws.slice(0, 6).join(' ') + ' and ' + ws.slice(6).join(' ')) === true, '8 a phrase broken by one word is refused');
    // review R1: two words no longer break it (the server's own rule still needs twelve in a row; the page is stricter)
    ok(c1.hcRefuse(ws.slice(0, 6).join(' ') + ' and so ' + ws.slice(6).join(' ')) === true, '8 and two words do not break it either');
    // the reviewer's attacks (Local/reports/build33/REVIEW-report-fix.md R1), each refused by the chat too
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
    for (const [k, t] of Object.entries(attacks)) ok(c1.hcRefuse(t) === true, '8 refused (R1): ' + k);
    const f = chat();
    const ordinary = ['How do I back up my wallet?', 'What happens if I lose my phone?', 'Can I pay a shop with a card?',
      'Why is Tor on and what do I lose if I turn it off?', 'How much should I keep in Foxy?', 'Is there a fee to send money to a friend?',
      'Where should I store recovery words? Paper, steel, password manager, phone notes, cloud drive?'];
    const n0 = posts.length;
    for (const q of ordinary) { f.hcAsk(q); await wait(15); }
    ok(posts.length - n0 === ordinary.length && !lines(f).some((l) => /hidden/.test(l.text)),
      '8 ordinary questions, one after another, are all sent', (posts.length - n0) + ' of ' + ordinary.length);
  }

  // ---- 9 ----
  {
    const ES = { 'What is Cashu?': '\u00bfQu\u00e9 es Cashu?' };
    window.FoxyI18n = { lang: () => 'es', tx: (t) => ES[t] || t };
    let reply = { answer: 'A.' };
    const sent9 = [];
    window.FoxyWallet = stubWallet({ nativeRequest: (o) => { sent9.push(o.requestBody); return Promise.resolve(JSON.stringify(reply)); } });
    const keysOf = (b) => JSON.stringify(Object.keys(b));
    const g = chat();
    g.helpChatVals({}).hcStarters.find((x) => x.q === 'What is Cashu?').tap();
    await wait(20);
    let b = sent9[sent9.length - 1];
    ok(b && b.question === '\u00bfQu\u00e9 es Cashu?' && b.from === 'starter' && b.lang === 'es' && b.pick === 'en:What is Cashu?'
      && keysOf(b) === '["question","from","lang","pick"]',
      '9 a first question, shown translated: the shown words, lang "es", pick "en:" and its English text, nothing else', JSON.stringify(b));
    // a suggestion pressed: its own key, kept with it past a `next` entry that was dropped
    const pressNext = async (r, which) => {
      reply = r;
      const c9 = chat();
      c9.hcAsk('Typed words', '');
      await wait(20);
      const typedBody = sent9[sent9.length - 1];
      const row = c9.helpChatVals({}).hcLines.slice(-1)[0];
      const item = row.next.find((x) => x.q === which);
      if (!item) return { typedBody, body: null, row };
      reply = { answer: 'B.' };
      item.tap();
      await wait(20);
      return { typedBody, body: sent9[sent9.length - 1], row };
    };
    let res = await pressNext({ answer: 'A.', next: ['One?', { a: 1 }, 'Two?'], nextKeys: ['k1', 'kx', 'k-two'] }, 'Two?');
    ok(res.typedBody.pick === undefined && keysOf(res.typedBody) === '["question","lang"]' && res.typedBody.lang === 'es',
      '9 typed words: lang, and no pick', JSON.stringify(res.typedBody));
    ok(res.body && res.body.pick === 'k:k-two' && res.body.question === 'Two?' && res.body.from === 'choice'
      && keysOf(res.body) === '["question","from","lang","pick"]',
      '9 a suggestion with a key: pick "k:" and its own key, nothing else', JSON.stringify(res.body));
    ok(!JSON.stringify(res.row).includes('k-two'), '9 the key is never shown', JSON.stringify(res.row));
    const noPick = [
      ['no nextKeys (today\u2019s server)', { answer: 'A.', next: ['One?', 'Two?'] }],
      ['nextKeys of the wrong length', { answer: 'A.', next: ['One?', 'Two?'], nextKeys: ['k1'] }],
      ['nextKeys not strings', { answer: 'A.', next: ['One?', 'Two?'], nextKeys: [1, { k: 'k2' }] }],
      ['a key longer than 200 characters', { answer: 'A.', next: ['One?', 'Two?'], nextKeys: ['k1', 'k'.repeat(201)] }],
      ['an empty key', { answer: 'A.', next: ['One?', 'Two?'], nextKeys: ['k1', ''] }],
    ];
    for (const [name, r] of noPick) {
      res = await pressNext(r, 'Two?');
      ok(res.body && res.body.question === 'Two?' && res.body.pick === undefined && res.body.lang === 'es'
        && keysOf(res.body) === '["question","from","lang"]' && res.row.next.length === 2,
        '9 ' + name + ': shown as today, pressed with no pick', JSON.stringify(res.body));
    }
    // an odd language name from the engine is sent as English, never as itself
    window.FoxyI18n = { lang: () => 'x"; drop', tx: (t) => t };
    const h = chat();
    h.hcAsk('Hello?', '');
    await wait(20);
    b = sent9[sent9.length - 1];
    ok(b.lang === 'en', '9 a language name that is not one is sent as "en"', JSON.stringify(b));
    window.FoxyI18n = { lang: () => 'zh-Hans', tx: (t) => t };
    h.hcAsk('Hello again?', '');
    await wait(20);
    ok(sent9[sent9.length - 1].lang === 'zh-Hans', '9 "zh-Hans" is sent as the engine names it', JSON.stringify(sent9[sent9.length - 1]));
    window.FoxyI18n = undefined;
  }

  // ---- 10 ----
  {
    const markup = fs.readFileSync(path.join(ROOT, 'build', 'markup.html'), 'utf8');
    const iStart = markup.indexOf('list="{{ hcStarters }}"');
    const iLost = markup.indexOf('{{ hcLostTap }}');
    const iLines = markup.indexOf('list="{{ hcLines }}"');
    // (Build 34) the help threads kept on the phone come first, then the greeting, its questions and the two chips
    ok(iLines > 0 && iStart > iLines && iLost > iStart, '10 the chip is drawn after the five first questions, under the threads kept');
    const chipTag = (markup.slice(markup.lastIndexOf('<div', iLost), markup.indexOf('>', iLost) + 1));
    const starterTag = (markup.slice(markup.lastIndexOf('<div', markup.indexOf('{{ s.tap }}')), markup.indexOf('>', markup.indexOf('{{ s.tap }}')) + 1));
    const styleOf = (t) => (/ style="([^"]*)"/.exec(t) || [])[1] || '';
    const chipStyle = styleOf(chipTag);
    ok(/border:1\.5px solid var\(--bad\)/.test(chipStyle), '10 its outline is the app’s red, var(--bad)', chipStyle);
    // the same chip otherwise: shape, size, font, text colour
    ok(styleOf(starterTag).replace(/border:[^;]*;/, '') === chipStyle.replace(/border:[^;]*;/, ''), '10 and otherwise the first questions’ own style, text colour included',
      styleOf(starterTag) + ' vs ' + chipStyle);
    // contrast: the app's red against the chat's backgrounds (WCAG 2 relative luminance; a control's outline needs 3:1)
    const lum = (hex) => {
      const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
      return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
    };
    const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
    const dark = /\[data-foxy-theme\]\{[^}]*--bad:(#[0-9A-Fa-f]{6})[^}]*--bg:|\[data-foxy-theme\]\{[^}]*--bad:(#[0-9A-Fa-f]{6})/.exec(markup);
    const darkBad = dark && (dark[1] || dark[2]);
    const lightBad = (/\[data-foxy-theme="light"\]\{[^}]*--bad:(#[0-9A-Fa-f]{6})/.exec(markup) || [])[1];
    ok(darkBad && ratio(darkBad, '#000000') >= 4.5 && ratio(darkBad, '#161616') >= 3, '10 the dark theme’s red passes contrast on black and on the sheet', darkBad + ' ' + (darkBad && ratio(darkBad, '#000000').toFixed(2)));
    ok(lightBad && ratio(lightBad, '#FFFFFF') >= 4.5, '10 the light theme’s red passes contrast on white', lightBad + ' ' + (lightBad && ratio(lightBad, '#FFFFFF').toFixed(2)));

    // its words, through the app's own translator
    window.FoxyI18n = { lang: () => 'es', tx: (t) => (t === 'Money missing? Tap here.' ? '¿Te falta dinero? Toca aquí.' : t) };
    const sentL = [];
    window.FoxyWallet = { wordsHeld, routeOpen: () => true, privacy: () => ({ tor: 'up' }),
      nativeRequest: (r) => { sentL.push(r); return new Promise(() => {}); } };
    const l = chat();
    let opened = 0;
    l.hxFindStart = () => { opened += 1; };
    let v = l.helpChatVals({});
    ok(v.hcLostShown === true && v.hcLostText === '¿Te falta dinero? Toca aquí.' && v.hcStarters.length === 5,
      '10 shown with the five first questions, in the app’s language', JSON.stringify([v.hcLostShown, v.hcLostText]));
    v.hcLostTap();
    // (Build 34) FIND LOST MONEY in the chat itself (26x-help-flows.js `hxFindStart`; tests/help-flows.js)
    ok(opened === 1, '10 its tap starts FIND LOST MONEY in the chat');
    ok(sentL.length === 0 && l.hcNow().lines.length === 0 && l.hcNow().freeLeft === -1 && !l.hcNow().busy,
      '10 and sends nothing: no question, no puzzle, no free question used', JSON.stringify(sentL));
    // a question under way when it is tapped: stopped, as the X stops it
    const m = chat();
    m.hxFindStart = () => {};
    m.hcAsk('Who is Foxy for?', 'starter');
    await wait(10);
    ok(m.hcNow().busy === true, '10 (a question is under way)');
    const genBefore = m._hcGen;
    m.helpChatVals({}).hcLostTap();
    ok(m._hcGen > genBefore && m.hcNow().busy === false, '10 a question under way is stopped by it');
    // gone once the conversation has begun, as the first questions go
    const n = chat();
    n.hcSet({ lines: [{ who: 'you', text: 'Hi?' }] });
    ok(n.helpChatVals({}).hcLostShown === false, '10 gone once a question is asked, as the first questions go');
    // the tap opens one screen only, by name: no link, no hash, no amount
    const tapSrc = /hcLostMoney\(\) \{([\s\S]*?)\n  \}/.exec(src[0]);
    ok(tapSrc && !/location|hash|href|amount|setState|nativeRequest/.test(tapSrc[1]) && /this\.hxFindStart\(\)/.test(tapSrc[1]),
      '10 it opens FIND LOST MONEY by name and nothing else', tapSrc && tapSrc[1]);
    window.FoxyI18n = undefined;
    window.FoxyWallet = { wordsHeld };

    // every pack has the words
    const vm = require('vm');
    const cat = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools', 'i18n', 'catalog.json'), 'utf8'));
    const codes = cat.languages.map((x) => x.code).filter((c) => c !== 'en');
    const lacking = codes.filter((code) => {
      let got = null;
      vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'Web', 'foxy-i18n-' + code + '.js'), 'utf8'), { window: { FoxyI18n: { register(c, p) { got = p; } } } });
      const t = got && got.exact && got.exact['Money missing? Tap here.'];
      return !t || t === 'Money missing? Tap here.';
    });
    ok(codes.length === 34 && lacking.length === 0, '10 the words are in all 34 language packs', lacking.join(','));
  }

  // ---- 11 ----
  {
    const markup = fs.readFileSync(path.join(ROOT, 'build', 'markup.html'), 'utf8');
    const iStart = markup.indexOf('list="{{ hcStarters }}"');
    const iRep = markup.indexOf('{{ hcReportTap }}');
    const iLost = markup.indexOf('{{ hcLostTap }}');
    ok(iStart > 0 && iRep > iStart && iLost > iRep, '11 "Report a problem" sits after the first questions and just above the red chip');
    const tagAt = (i) => markup.slice(markup.lastIndexOf('<div', i), markup.indexOf('>', i) + 1);
    const styleOf = (t) => (/ style="([^"]*)"/.exec(t) || [])[1] || '';
    const rs = styleOf(tagAt(iRep));
    ok(/border:1\.5px solid #E8622A/.test(rs), '11 its outline is the FOXY orange', rs);
    ok(rs.replace(/border:[^;]*;/, '') === styleOf(tagAt(markup.indexOf('{{ s.tap }}'))).replace(/border:[^;]*;/, ''), '11 and otherwise the first questions’ own style');
    const lum = (hex) => {
      const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
      return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
    };
    const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
    ok(ratio('#E8622A', '#000000') >= 4.5 && ratio('#E8622A', '#161616') >= 3 && ratio('#E8622A', '#FFFFFF') >= 3,
      '11 the orange passes 3:1 in both themes', [ratio('#E8622A', '#000000'), ratio('#E8622A', '#FFFFFF')].map((x) => x.toFixed(2)).join(' / '));

    window.FoxyI18n = { lang: () => 'de', tx: (t) => (t === 'Report a problem' ? 'Problem melden' : t) };
    const sentR = [];
    // (Build 34) shown where the wallet can build a report (problemBuild), and REPORT A PROBLEM runs in the chat (26x-help-flows.js)
    window.FoxyWallet = { wordsHeld, routeOpen: () => true, privacy: () => ({ tor: 'up' }), problemBuild: () => new Promise(() => {}),
      nativeRequest: (r) => { sentR.push(r); return new Promise(() => {}); } };
    const r = chat();
    const calls = [];
    r.openReportProblem = (o) => { calls.push(['screen', o]); };
    r.hxReportStart = (o) => { calls.push(o); };
    r.flOpen = () => { calls.push('findlost'); };
    let v = r.helpChatVals({});
    ok(v.hcReportShown === true && v.hcReportText === 'Problem melden', '11 shown with the first questions, in the app’s language');
    v.hcReportTap();
    ok(calls.length === 1 && JSON.stringify(calls[0]) === '{"from":"chat"}',
      '11 its tap starts REPORT A PROBLEM in the chat, from the chat, with no payment', JSON.stringify(calls));
    ok(sentR.length === 0 && r.hcNow().lines.length === 0 && r.hcNow().freeLeft === -1, '11 and sends nothing, uses no free question');
    const n = chat();
    n.hcSet({ lines: [{ who: 'you', text: 'Hi?' }] });
    ok(n.helpChatVals({}).hcReportShown === false, '11 gone once a question is asked');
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
    ok(codes.length === 34 && lacking.length === 0, '11 the words are in all 34 language packs', lacking.join(','));
  }

  console.log(failed ? failed + ' FAILED' : 'all passed');
  process.exit(failed ? 1 : 0);
})();
