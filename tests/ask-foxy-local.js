'use strict';
require('./page-store');
/* ask-foxy-local.js — ASK FOXY answers locally from stored public Q&As (no AI, no network)
 * and "You must be 18 or over" is removed from "Who is Foxy for?" (HC_STORED, catalog, 34 packs).
 *
 *     node tests/ask-foxy-local.js
 */
process.env.TZ = 'UTC';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { loadReal } = require('./harness');
const ROOT = path.join(__dirname, '..');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (!good) failed += 1;
};

const real = loadReal();
const wordsHeld = (t) => real.W.wordsHeld(t);

const chatSrc = fs.readFileSync(path.join(ROOT, 'build', 'app', '26x-help-chat.js'), 'utf8');
const answersPath = path.join(ROOT, 'build', 'app', '26x-help-answers.js');
const answersSrc = fs.existsSync(answersPath) ? fs.readFileSync(answersPath, 'utf8') : '';

const C = new Function('return class C {\n' + answersSrc + '\n' + chatSrc + '\n}')();

function makeChat() {
  const c = new C();
  c.state = { hc: { open: true } };
  c.setState = (f) => { c.state = Object.assign({}, c.state, typeof f === 'function' ? f(c.state) : f); };
  c.hcScroll = () => {};
  return c;
}

(async () => {
  // ---- 1. Source hygiene: no AI/chat network methods or getfoxy.io chat endpoints ----
  ok(!/\bhcSend\s*\(/.test(chatSrc), '1 no hcSend() network method in 26x-help-chat.js');
  ok(!/\bhcPuzzle\s*\(/.test(chatSrc), '1 no hcPuzzle() method in 26x-help-chat.js');
  ok(!/\bhcSolve\s*\(/.test(chatSrc), '1 no hcSolve() method in 26x-help-chat.js');
  ok(!/\bhcCircuit\s*\(/.test(chatSrc), '1 no hcCircuit() method in 26x-help-chat.js');
  ok(!/\b(HC_ANSWER_MAX|HC_BUSY_PAUSE_MS|HC_MAX_BITS|HC_TIMEOUT_MS|hcKeyOk|hcLang)\b/.test(chatSrc), '1 no old chat network constants/helpers in 26x-help-chat.js');
  ok(!/HC_BASE\b|\/api\/chat\/ask|\/api\/chat\/challenge/.test(chatSrc), '1 no getfoxy.io chat URL in 26x-help-chat.js');
  ok(/\bhcRefuse\s*\(/.test(chatSrc) && /\bhcWordsHeld\s*\(/.test(chatSrc), '1 hcRefuse and hcWordsHeld are kept');
  ok(fs.existsSync(answersPath), '1 build/app/26x-help-answers.js exists');

  // Direct unit checks for local matcher helpers (hcNorm, hcTokens, hcStem, hcMatch, hcRelated, hcIndex, HC_STOP, starterKey, answerIdx)
  {
    const m = makeChat();
    ok(m.hcNorm('  What is Cashu? ') === 'what is cashu', '1b hcNorm normalizes case and punctuation');
    ok(m.hcStem('wallets') === 'wallet' && m.hcStem('receiving') === 'receiv', '1b hcStem strips English suffixes');
    ok(Array.isArray(m.hcTokens('What is a Cashu mint?')) && m.hcTokens('What is a Cashu mint?').includes('cashu'), '1b hcTokens extracts non-stop tokens');
    ok(m.HC_STOP && typeof m.HC_STOP.has === 'function' && m.HC_STOP.has('the'), '1b HC_STOP stopword set is present');
    const idx = m.hcIndex();
    ok(idx && Array.isArray(idx.entries) && idx.entries.length > 500, '1b hcIndex builds full public Q&A index');
    const hit = m.hcMatch('What is Cashu?');
    ok(hit && hit.hit === true && hit.starterKey === 'What is Cashu?' && typeof hit.answerIdx === 'number', '1b hcMatch resolves starterKey and answerIdx');
    const rel = m.hcRelated(hit.answerIdx, m.hcTokens('What is Cashu?'), null);
    ok(Array.isArray(rel) && rel.length > 0, '1b hcRelated returns follow-up questions');
  }

  // ---- 2. Zero network/bridge calls for starters, typed queries, follow-ups, no-match, secrets ----
  const netCalls = [];
  global.window = {
    crypto: globalThis.crypto,
    FoxyWallet: {
      wordsHeld,
      routeOpen: () => true,
      privacy: () => ({ tor: 'up', unprotected: false }),
      problemBuild: () => new Promise(() => {}),
      nativeRequest: (o) => { netCalls.push(o); return Promise.reject(new Error('network must not be called')); },
    },
  };

  const c = makeChat();
  ok(c.HC_PUBLIC && Array.isArray(c.HC_PUBLIC.a) && c.HC_PUBLIC.a.length >= 300
    && Array.isArray(c.HC_PUBLIC.q) && c.HC_PUBLIC.q.length >= 500,
    '2 HC_PUBLIC holds the public stored questions and answers',
    c.HC_PUBLIC ? (c.HC_PUBLIC.q.length + ' Q / ' + c.HC_PUBLIC.a.length + ' A') : 'missing');

  // Starters work locally with zero network calls
  for (const starter of c.HC_STARTERS) {
    const s = makeChat();
    s.hcAsk(starter, 'starter');
    const ls = s.hcNow().lines;
    ok(ls.length === 2 && ls[1].who === 'foxy' && ls[1].text.length > 30 && !ls[1].standIn,
      '2 starter answered locally without standIn banner: ' + starter, JSON.stringify(ls[1]));
  }
  ok(netCalls.length === 0, '2 zero nativeRequest calls after all 5 starters', String(netCalls.length));

  // Typed questions from public Q&As work both online and offline
  const queries = [
    ['Why is it called Foxy?', /fox in your pocket/i],
    ['How much does Foxy cost?', /free|no fee/i],
    ['How do I back up my wallet?', /twelve|12|words|backup/i],
    ['What is a Foxy Card?', /card/i],
    ['Does Foxy work on Android?', /Android/i],
  ];
  const t0 = Date.now();
  for (const [q, re] of queries) {
    const m = makeChat();
    m.hcAsk(q, '');
    const ls = m.hcNow().lines;
    ok(ls.length === 2 && ls[1].who === 'foxy' && re.test(ls[1].text),
      '2 typed query matched locally: ' + q, ls[1] && ls[1].text.slice(0, 120));
  }
  const elapsed = Date.now() - t0;
  ok(elapsed < 100, '2 local matching is fast (< 100ms for 5 queries)', elapsed + ' ms');
  ok(netCalls.length === 0, '2 zero nativeRequest calls after typed queries', String(netCalls.length));

  // Follow-up suggestion tap works locally
  {
    const m = makeChat();
    m.hcAsk('What is Cashu?', 'starter');
    const v = m.helpChatVals({});
    const last = v.hcLines[v.hcLines.length - 1];
    ok(Array.isArray(last.next) && last.next.length > 0, '2 starter answer offers related follow-up questions', JSON.stringify(last.next));
    if (last.next && last.next.length > 0) {
      const pickedQ = last.next[0].q;
      last.next[0].tap();
      const ls = m.hcNow().lines;
      ok(ls.length === 4 && ls[2].text === pickedQ && ls[3].who === 'foxy' && ls[3].text.length > 20,
        '2 tapping a follow-up suggestion answers locally', JSON.stringify(ls.slice(2)));
    }
  }

  // Offline (routeOpen false, no nativeRequest at all) works identically
  global.window.FoxyWallet = { wordsHeld, routeOpen: () => false, privacy: () => ({ tor: 'down', offline: true }) };
  {
    const off = makeChat();
    off.hcAsk('Why is it called Foxy?', '');
    const ls = off.hcNow().lines;
    ok(ls.length === 2 && /fox in your pocket/i.test(ls[1].text) && !off.hcNow().busy,
      '2 works completely offline with no nativeRequest', JSON.stringify(ls[1]));
  }

  // No-match: never makes up an answer, shows closest questions + Report a problem chip
  global.window.FoxyWallet = {
    wordsHeld,
    routeOpen: () => true,
    privacy: () => ({ tor: 'up' }),
    problemBuild: () => new Promise(() => {}),
    nativeRequest: (o) => { netCalls.push(o); return Promise.reject(new Error('network must not be called')); },
  };
  {
    const nm = makeChat();
    let reported = null;
    nm.hxReportStart = (o) => { reported = o; };
    nm.hcAsk('zxqvbnm plkjhgf weather on mars', '');
    const ls = nm.hcNow().lines;
    const ans = ls[ls.length - 1];
    ok(ls.length === 2 && ans.who === 'foxy' && /don't have|no stored answer/i.test(ans.text),
      '2 unmatched query says it has no stored answer (never made up)', JSON.stringify(ans));
    ok(Array.isArray(ans.chips) && ans.chips.some((ch) => /report a problem/i.test(ch.label)),
      '2 unmatched query offers Report a problem chip', JSON.stringify(ans && ans.chips));
    const repChip = ans.chips && ans.chips.find((ch) => /report a problem/i.test(ch.label));
    if (repChip) repChip.tap();
    ok(reported && reported.from === 'chat', '2 tapping Report a problem chip starts report flow from chat', JSON.stringify(reported));
  }
  // Partial/ambiguous unmatched query shows closest questions AND Report a problem
  {
    const nm2 = makeChat();
    nm2.hcAsk('quantum blockchain pineapple mint', '');
    const ans = nm2.hcNow().lines[1];
    ok(ans && Array.isArray(ans.next) && ans.next.length > 0 && Array.isArray(ans.chips) && ans.chips.some((ch) => /report a problem/i.test(ch.label)),
      '2 partial-overlap unmatched query shows closest questions then Report a problem', JSON.stringify({ next: ans && ans.next, chips: ans && ans.chips }));
  }

  // Non-English locale: starters use existing translations, public Q&As stay English
  {
    const whoKey = c.HC_STORED['Who is Foxy for?'];
    global.window.FoxyI18n = {
      lang: () => 'es',
      tx: (t) => (t === 'Who is Foxy for?' ? '¿Para quién es Foxy?' : t === whoKey ? 'Foxy es para quienes quieren pagar.' : t),
    };
    const es = makeChat();
    es.hcAsk('Who is Foxy for?', 'starter');
    const esLines = es.hcNow().lines;
    ok(esLines.length >= 2 && esLines[0].text === '¿Para quién es Foxy?' && esLines[1].text === 'Foxy es para quienes quieren pagar.',
      '2 starter preserves existing translations in non-English locale', JSON.stringify(esLines));
    es.hcAsk('Why is it called Foxy?', '');
    const esLines2 = es.hcNow().lines;
    ok(esLines2.length >= 4 && /fox in your pocket/i.test(esLines2[3].text),
      '2 public stored Q&A stays English in non-English locale');
    global.window.FoxyI18n = undefined;
  }

  // Non-Latin problem queries containing "Foxy" or "Cashu" must NOT falsely match starters or English FAQs
  {
    const whoKey = c.HC_STORED['Who is Foxy for?'];
    const cashuKey = c.HC_STORED['What is Cashu?'];
    global.window.FoxyI18n = {
      lang: () => 'ja',
      tx: (t) => (t === 'Who is Foxy for?' ? 'Foxyは誰のためのものですか？'
        : t === whoKey ? 'Foxyはプライベートに支払いたい人のためのアプリです。'
        : t === 'What is Cashu?' ? 'Cashuとは何ですか？'
        : t === cashuKey ? 'Cashuはビットコインのデジタル現金です。' : t),
    };
    const ja1 = makeChat();
    ja1.hcAsk('Foxyでお金が消えた', '');
    const jaAns1 = ja1.hcNow().lines[1];
    ok(jaAns1 && /don't have/i.test(jaAns1.text) && Array.isArray(jaAns1.chips) && jaAns1.chips.some((ch) => /report a problem/i.test(ch.label)),
      '2 Japanese query containing "Foxy" does not falsely match starter or FAQ', JSON.stringify(jaAns1));
    // Exact translated Japanese starter still matches
    const ja2 = makeChat();
    ja2.hcAsk('Foxyは誰のためのものですか？', '');
    ok(ja2.hcNow().lines[1] && ja2.hcNow().lines[1].text === 'Foxyはプライベートに支払いたい人のためのアプリです。',
      '2 exact translated Japanese starter still matches its translated answer', JSON.stringify(ja2.hcNow().lines[1]));

    global.window.FoxyI18n = {
      lang: () => 'ar',
      tx: (t) => (t === 'Who is Foxy for?' ? 'لمن صُمم Foxy؟'
        : t === 'What is Cashu?' ? 'ما هو Cashu؟' : t),
    };
    const ar1 = makeChat();
    ar1.hcAsk('فقدت أموالي في Foxy', '');
    const arAns1 = ar1.hcNow().lines[1];
    ok(arAns1 && /don't have/i.test(arAns1.text) && Array.isArray(arAns1.chips) && arAns1.chips.some((ch) => /report a problem/i.test(ch.label)),
      '2 Arabic query containing "Foxy" does not falsely match starter or FAQ', JSON.stringify(arAns1));
    const ar2 = makeChat();
    ar2.hcAsk('مشكلة في Cashu لم تصل الدفعة', '');
    const arAns2 = ar2.hcNow().lines[1];
    ok(arAns2 && /don't have/i.test(arAns2.text) && Array.isArray(arAns2.chips) && arAns2.chips.some((ch) => /report a problem/i.test(ch.label)),
      '2 Arabic query containing "Cashu" does not falsely match starter or FAQ', JSON.stringify(arAns2));
    // No-match Report a problem chip uses FOXY orange (#E8622A) for >= 3:1 light-theme contrast
    const arView = ar1.helpChatVals({});
    const lastRow = arView.hcLines[arView.hcLines.length - 1];
    ok(lastRow && lastRow.chips && lastRow.chips[0] && lastRow.chips[0].edge === '#E8622A',
      '2 no-match Report a problem chip uses FOXY orange #E8622A', JSON.stringify(lastRow && lastRow.chips));
    global.window.FoxyI18n = undefined;
  }

  // No stale AI or website-cart claims in HC_PUBLIC
  if (c.HC_PUBLIC && Array.isArray(c.HC_PUBLIC.a)) {
    const stale = c.HC_PUBLIC.a.filter((a) => /I'm an AI|put (it|them) in your cart/i.test(a));
    ok(stale.length === 0, '2 HC_PUBLIC has no stale AI or website-cart claims', String(stale.length));
  }

  // Secrets still refused locally
  {
    const sec = makeChat();
    sec.hcAsk('legal winner thank year wave sausage worth useful legal winner thank yellow', '');
    const ls = sec.hcNow().lines;
    ok(ls.length === 2 && /hidden/.test(ls[0].text) && /Never share/.test(ls[1].text),
      '2 recovery words still refused locally', JSON.stringify(ls));
  }
  ok(netCalls.length === 0, '2 zero nativeRequest calls across entire test suite', String(netCalls.length));

  // ---- 3. "You must be 18 or over" removed ----
  const whoAns = c.HC_STORED['Who is Foxy for?'] || '';
  ok(!/18\s*(or|and)\s*over/i.test(whoAns), '3 HC_STORED "Who is Foxy for?" has no 18+ wording', whoAns);

  if (c.HC_PUBLIC && Array.isArray(c.HC_PUBLIC.a)) {
    const badPub = c.HC_PUBLIC.a.filter((a) => /You must be 18 or over/i.test(a));
    ok(badPub.length === 0, '3 HC_PUBLIC stored answers have no "You must be 18 or over"', String(badPub.length));
  } else {
    ok(false, '3 HC_PUBLIC stored answers have no "You must be 18 or over"', 'HC_PUBLIC missing');
  }

  const cat = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools', 'i18n', 'catalog.json'), 'utf8'));
  const oldWhoKey = Object.keys(cat.web.exact).find((k) => k.startsWith('Foxy is for people who want to spend') && /18 or over/i.test(k));
  const newWhoKey = Object.keys(cat.web.exact).find((k) => k.startsWith('Foxy is for people who want to spend') && !/18 or over/i.test(k));
  ok(!oldWhoKey && !!newWhoKey && newWhoKey === whoAns,
    '3 catalog.json updated "Who is Foxy for?" key without 18+ wording',
    JSON.stringify({ hasOld: !!oldWhoKey, hasNew: !!newWhoKey }));

  const codes = cat.languages.map((x) => x.code).filter((code) => code !== 'en');
  const badPacks = [];
  for (const code of codes) {
    let got = null;
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'Web', 'foxy-i18n-' + code + '.js'), 'utf8'),
      { window: { FoxyI18n: { register(cd, p) { got = p; } } } });
    const val = got && got.exact && got.exact[whoAns];
    const hasOld = got && got.exact && Object.keys(got.exact).some((k) => k.startsWith('Foxy is for people who want to spend') && /18 or over/i.test(k));
    if (!val || hasOld || /\b18\b|18歳|18세|18\s*周岁|18\s*ปี|18\s*ឆ្នាំ|18\s*বছর|18\s*वर्ष/.test(val)) {
      badPacks.push(code);
    }
  }
  ok(codes.length === 34 && badPacks.length === 0,
    '3 all 34 language packs updated "Who is Foxy for?" without 18+ wording',
    badPacks.join(','));

  console.log(failed ? failed + ' FAILED' : 'all passed');
  process.exit(failed ? 1 : 0);
})();
