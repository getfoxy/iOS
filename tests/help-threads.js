'use strict';
require('./page-store');   // the store under every page (tests/page-store.js)
/* help-threads.js — ASK FOXY's help threads, the team's messages and their requests (Build 34; build/wallet/08s-help.js,
 * docs/HELP-CHAT.md), on a real wallet page.
 *
 *     node tests/help-threads.js
 *
 *   1  the store: a thread per report, its lines held to their fields and cut; kept a year after closing (or after its last
 *      line), at most 50 threads (the oldest closed first) of 60 lines; never a secret in it
 *   2  the team's messages: taken only for their own case, once, by a number higher than the last (an old one sent again
 *      changes nothing); a signed message may close the case and carry a request; Build 33's plain reply is shown and can do
 *      neither; a message the phone said was forged is not taken; a closed case is not asked about again that day
 *   3  requests: a preset by kind and single items from the fixed lists; anything else (words, keys, ecash, balance,
 *      contacts, a field off the list, a window past 7 days) refuses the whole request
 *   4  the answer: made only by the builders, from the phone's facts on their lists (anything else the phone says is not
 *      taken), the journal through the report's own guards (no balance; this phone's secrets out), and `helpAnswerCheck`
 *      refusing a word, a key, a token, a balance or a contact's name anywhere; APPROVE sends exactly the text shown, once;
 *      DENY sends "declined" and nothing else; the case's secret goes only to its own answer
 *   5  ASK FOXY's first report (`basic`): the words, what it is about and the app line; no money journal, no payment
 *   6  the review's fixes (b34/chat-help at 5e2b374a): M1 a busy journal cut to fit, never failing for size; M2 a forged
 *      reply dropped whole; L1 one answer per request, ever; L2 a case's highest number kept after its thread is dropped;
 *      L3 a request id used once per case; L5 the threads read again only when the store changed; L6 battery monitoring
 *      put back after its reading; L7 a closed case asked about once a day for 30 days and opened again by a signed
 *      message, a request with a field off the spec refused
 *
 * What runs here (so tools/affected-suites.js knows): helpSigned (audit H6), helpLine, helpThreadOk, helpThreadClean, helpRead, helpTidy, helpWrite,
 * helpThreads, helpThreadChange, helpThreadOpen, helpThreadAdd, helpUnseen, helpSeen, helpRequestRead, helpTeamTake,
 * helpPlainReply, helpRound, helpFacts, helpDiagEvents, helpPick, helpField, helpAnswerCheck, helpAnswerBuild, helpRequestState,
 * helpAnswerSend, helpClear, helpText, helpNowS, helpCaseClean, helpCasesRead, helpCasesWith, helpCaseOf, helpAskable, helpAsked,
 * helpCutToFit, helpRequestKept, helpRequestSame (helpCache, helpSending; helpClosed is gone: helpAskable took its place) (HELP_KEY, HELP_CASES_MAX, HELP_CASE_IDS_MAX, HELP_CLOSED_ASK_S, HELP_CLOSED_EVERY_S, HELP_MAYBE_SENT, HELP_THREADS_MAX, HELP_LINES_MAX, HELP_LINE_MAX, HELP_KEEP_S, HELP_KINDS,
 * HELP_WHO, HELP_PRESETS, HELP_SINGLE, HELP_FIELDS, HELP_NOT_YET, HELP_WINDOW_MAX_S, HELP_ANSWER_MAX, HELP_NEVER_KEYS), and
 * problemReplyRead's `team`/`forged`, problemReplyCheck's case code and closed cases, problemBuild's `basic`.
 *
 * Run `python3 tools/pack-index.py` first: this reads Web/foxy-wallet.js. */
process.env.TZ = 'UTC';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadReal, noBooks } = require('./harness');

let failed = 0;
let passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};
setTimeout(() => { console.log('WATCHDOG: a scenario never finished'); process.exit(2); }, 180000).unref();
const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');
const DAY = 86400;
const nowS = () => Math.floor(Date.now() / 1000);
const WORDS = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
const TOKEN = 'cashuBo2FteCJodHRwczovL21pbnQuZXhhbXBsZS5vcmdhdWNzYXRhdIGiYWlIAJofKTJT5B5hcIOkYWEBYXN4QDQwN2';
const VECTORS = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'help-team-vectors.json'), 'utf8'));

function answerOf(extra) {
  // the page's answer as HelpTeam.swift makes it: {"d","r"} and `team` or `forged`
  return JSON.stringify(Object.assign({ d: '2026-12-10', r: '' }, extra || {}));
}

/* A real wallet page whose phone answers `problemReport`: `send` 204; `reply` from `replies[key]`; `facts` from `facts`;
 * `answer` with `answerStatus`. Every message to the phone kept. */
function pageWith(o) {
  const opts = o || {};
  const msgs = [];
  const ctx = loadReal({
    bridge: (w, m) => {
      msgs.push(JSON.parse(JSON.stringify(m)));
      if (m.action !== 'problemReport') return;
      setTimeout(() => {
        const R = w.FoxyWallet._scanResult;
        if (m.op === 'info') R(m.id, JSON.stringify({ build: '34', ios: '26', phone: 'iPhone17,1' }), null);
        else if (m.op === 'send') R(m.id, '204', null);
        else if (m.op === 'reply') R(m.id, (opts.replies || {})[m.key] || answerOf(), null);
        else if (m.op === 'facts') R(m.id, JSON.stringify(opts.facts || {}), null);
        else if (m.op === 'answer') {
          if (opts.answerError) R(m.id, null, opts.answerError);
          else if (opts.answerHold) opts.answerHold.push(() => R(m.id, '204', null));
          else R(m.id, String(opts.answerStatus || 204), null);
        }
      }, 0);
    },
  });
  noBooks(ctx, 'no money here');
  return { W: ctx.W, msgs, store: ctx.storage, window: ctx.window };
}
const help = (store) => JSON.parse(store.getItem('foxy.help') || '{"th":[]}').th;
const thread = (store, c) => help(store).filter((t) => t.c === c)[0];
function caseKept(store, code, k, extra) {
  const l = JSON.parse(store.getItem('foxy.problems') || '[]');
  l.push(Object.assign({ c: code, t: nowS() - 60, k }, extra || {}));
  store.setItem('foxy.problems', JSON.stringify(l));
}
const teamMsg = (code, n, over) => Object.assign({ v: 1, case: code, rk: '00', n, d: '2026-12-10', st: 'open', text: 'Hello from the team.' }, over || {});

(async () => {
  // ---- 1 the store ----
  {
    const { W, store } = pageWith();
    const th = W.helpThreadOpen('FX-7K3Q9P', 'screen', [
      { w: 'you', x: 'The SEND button is cut off', t: nowS() - 30, k: 'a secret?', evil: '<b>' },
      { w: 'foxy', x: 'x'.repeat(5000) },
      { w: 'hacker', x: 'not a line' },
      { w: 'sys', x: 'Report FX-7K3Q9P sent' },
    ]);
    ok(th && th.k === 'screen' && th.st === 'open' && th.l.length === 3, '1 a report’s thread keeps its kind and its lines, and no line of another kind');
    ok(!('k' in th.l[0]) && !('evil' in th.l[0]) && Object.keys(th.l[0]).sort().join() === 't,w,x', '1 a line keeps its own fields only');
    ok(th.l[1].x.length === 1000, '1 a line is cut at 1,000 characters');
    ok(W.helpThreadOpen('nope', 'screen', []) === null && W.helpThreadOpen('FX-7K3Q9Q', 'words', []).k === 'other', '1 a thread needs a case code; an unknown kind is "other"');
    for (let i = 0; i < 70; i++) W.helpThreadAdd('FX-7K3Q9P', { w: 'you', x: 'line ' + i });
    ok(thread(store, 'FX-7K3Q9P').l.length === 60 && thread(store, 'FX-7K3Q9P').l[59].x === 'line 69', '1 a thread keeps its newest 60 lines');
    // retention: a year after closing, or after the last line of one never closed
    const R = W.helpRules;
    const old = nowS() - R.keepS - 10;
    const t0 = [
      { c: 'FX-000001', t: old, st: 'closed', cd: old, a: old, l: [] },
      { c: 'FX-000002', t: old, st: 'closed', cd: nowS() - 10 * DAY, a: old, l: [] },
      { c: 'FX-000003', t: old, st: 'open', a: old, l: [] },
      { c: 'FX-000004', t: old, st: 'open', a: nowS() - 5, l: [] },
    ];
    const kept = R.tidy(t0).map((t) => t.c).join();
    ok(kept === 'FX-000002,FX-000004', '1 a thread goes a year after it was closed, or a year after its last line', kept);
    const many = [];
    for (let i = 0; i < 52; i++) many.push({ c: 'FX-' + String(100000 + i), t: nowS() - 1000 + i, st: i === 30 || i === 40 ? 'closed' : 'open', a: nowS() - 1000 + i, l: [] });
    const capped = R.tidy(many).map((t) => t.c);
    ok(capped.length === 50 && capped.indexOf('FX-100030') < 0 && capped.indexOf('FX-100040') < 0 && capped.indexOf('FX-100000') >= 0,
      '1 past 50 threads the oldest closed go first');
    // no secret in the store: a case's secret never goes into its thread
    caseKept(store, 'FX-7K3Q9P', 'ab'.repeat(32));
    ok(store.getItem('foxy.help').indexOf('ab'.repeat(32)) < 0, '1 the case’s secret is never in the help store');
  }

  // ---- 2 the team's messages ----
  {
    const secret = 'cd'.repeat(32);
    const code = 'FX-7K3Q9P';
    const m1 = teamMsg(code, 1, { q: { id: 'rq01', kind: 'money' } });
    const { W, store, msgs } = pageWith({ replies: { [secret]: answerOf({ r: 'old plain words', team: JSON.stringify(m1) }) } });
    caseKept(store, code, secret);
    W.helpThreadOpen(code, 'money', [{ w: 'you', x: 'my money is gone' }]);
    const r = await W.problemReplyCheck({});
    const th = thread(store, code);
    const team = th.l.filter((l) => l.w === 'team');
    ok(r.found === 1 && team.length === 1 && team[0].sg === true && team[0].u === true && team[0].q && team[0].q.s === 'asked',
      '2 a signed message lands in its case’s thread, unseen, with its request', JSON.stringify(team));
    ok(msgs.filter((m) => m.op === 'reply').every((m) => m.case === code && m.key === secret), '2 the lookup carries the case code to the phone');
    ok(W.helpUnseen().length === 1 && W.helpSeen() && W.helpUnseen().length === 0, '2 the unseen line is counted until seen');
    const R = W.helpRules;
    ok(R.teamTake(code, m1) === null, '2 the same message again is not taken (its number is not higher)');
    ok(R.teamTake('FX-7K3Q9Q', teamMsg(code, 5)) === null, '2 a message for another case is not taken');
    ok(R.teamTake(code, teamMsg(code, 2, { v: 2 })) === null && R.teamTake(code, teamMsg(code, 2.5)) === null, '2 a message off its shape is not taken');
    ok(!!R.teamTake(code, teamMsg(code, 3, { st: 'closed', text: 'Fixed. Thank you.' })) && thread(store, code).st === 'closed' && thread(store, code).cd > 0,
      '2 a signed message closes the case');
    ok(R.teamTake(code, teamMsg(code, 2, { st: 'open' })) === null && thread(store, code).st === 'closed', '2 an older message cannot open it again');
    // a closed case is not asked about again
    store.removeItem('foxy.problems.asked');
    const before = msgs.filter((m) => m.op === 'reply').length;
    const again = await W.problemReplyCheck({});
    ok(again.skipped === 'none' && msgs.filter((m) => m.op === 'reply').length === before, '2 a closed case is not asked about again that day', JSON.stringify(again));
  }
  {
    // Build 33's plain reply: the words, never a request or a close, whatever it says
    const secret = 'ef'.repeat(32);
    const code = 'FX-7K3Q9R';
    const plain = JSON.stringify(teamMsg(code, 9, { st: 'closed', q: { id: 'rq99', items: ['journal'] } }));
    const { W, store } = pageWith({ replies: { [secret]: answerOf({ r: plain }) } });
    caseKept(store, code, secret);
    const r = await W.problemReplyCheck({});
    const th = thread(store, code);
    const line = th && th.l.filter((l) => l.w === 'team')[0];
    ok(r.found === 1 && line && line.sg === false && !line.q && th.st === 'open',
      '2 a plain reply is only words: it closes nothing and asks for nothing', JSON.stringify(th));
    // the same plain words again are not a second line
    W.helpRules.plainReply(code, plain, '2026-12-10');
    ok(thread(store, code).l.filter((l) => l.w === 'team').length === 1, '2 the same plain reply is kept once');
  }
  {
    // the vectors' signed request, as the phone hands it on (HelpTeamTests.swift checks the signature itself)
    const m = JSON.parse(Buffer.from(VECTORS.take[0].m, 'base64').toString('utf8'));
    const { W, store, window: pw } = pageWith();
    caseKept(store, VECTORS.case, VECTORS.secret);
    // (review L4) the page's clock set from the vectors' own window, not the calendar: an hour after it ends
    const keepNow = pw.Date.now;
    pw.Date.now = () => (m.q.to + 3600) * 1000;
    const line = W.helpRules.teamTake(VECTORS.case, m);
    // and the same request, read 100 days on, is too old: the clock decides, so the test above must set it
    pw.Date.now = () => (m.q.to + 100 * DAY) * 1000;
    const late = W.helpRules.requestRead(m.q);
    pw.Date.now = keepNow;
    ok(late.why === 'window', '2 (the vectors’ window read 100 days on is too old: the test clock above is what keeps it in)', JSON.stringify(late));
    ok(line && line.q && line.q.kind === 'money' && line.q.f.join() === 'basics,journal' && line.q.from === 1796774400,
      '2 the shared vectors’ request is read as the money preset with its window', JSON.stringify(line && line.q));
  }

  // ---- 3 requests ----
  {
    const { W } = pageWith();
    const read = W.helpRules.requestRead;
    const good = read({ id: 'rq01', kind: 'slow', items: ['settings'] });
    ok(good.rq && good.rq.f.join() === 'basics,network,connection,settings', '3 a preset and a single item', JSON.stringify(good));
    ok(read({ id: 'rq02', kind: 'frozen' }).rq.f.join() === 'basics,device,startup,crash', '3 the frozen preset');
    ok(read({ id: 'rq03', items: ['payment'], pay: 'abc12345' }).rq.pay === 'abc12345', '3 one payment by its hash');
    const never = ['words', 'keys', 'key', 'ecash', 'proofs', 'token', 'balance', 'contacts.names', 'contactNames', 'nsec', 'seed', 'addresses', 'messages', 'ecashId'];
    ok(never.every((it) => read({ id: 'rq04', items: ['journal', it] }).why === 'item'), '3 asking for words, keys, ecash, a balance, contacts or messages refuses the whole request');
    ok(read({ id: 'rq05', kind: 'balance' }).why === 'kind' && read({ id: 'rq06', kind: 'money', words: true }).why === 'field'
      && read({ id: 'RQ!', kind: 'money' }).why === 'id' && read({ id: 'rq07' }).why === 'empty'
      && read({ id: 'rq08', items: new Array(9).fill('beta') }).why === 'items',
      '3 an unknown kind, an extra field, a bad id, an empty request or too many items are refused');
    const n = nowS();
    ok(read({ id: 'rq09', kind: 'money', from: n - 8 * DAY, to: n }).why === 'window' && read({ id: 'rq10', kind: 'money', from: n - 100 * DAY, to: n - 99 * DAY }).why === 'window'
      && read({ id: 'rq11', kind: 'money', from: n - DAY, to: n }).rq.to === n, '3 a journal window of at most 7 days, within the last 90');
    // a refused request is shown as refused, never as something to approve
    const { W: W2, store } = pageWith();
    caseKept(store, 'FX-7K3Q9P', '12'.repeat(32));
    const line = W2.helpRules.teamTake('FX-7K3Q9P', teamMsg('FX-7K3Q9P', 1, { q: { id: 'rq12', items: ['words'] } }));
    ok(line && line.q && line.q.s === 'refused' && !line.q.f, '3 a request for words is kept as refused, with nothing to approve');
    let threw = '';
    try { await W2.helpAnswerBuild('FX-7K3Q9P', 'rq12', {}); } catch (e) { threw = e.message; }
    ok(/not on this phone/.test(threw), '3 and no answer can be made for it');
  }

  // ---- 4 the answer ----
  {
    const code = 'FX-7K3Q9P';
    const secret = '34'.repeat(32);
    const facts = { build: '34', ios: '26', phone: 'iPhone17,1', screenW: 393, screenH: 852, scale: 3, zoomed: false, textSize: 'L',
      memMB: 1234, diskGB: 12.4, battery: 57, lowPower: true, heat: 'fair', net: 'cellular', gen: '5g', lowData: false,
      // anything else the phone might say is not taken
      words: WORDS, nsec: 'nsec1' + 'q'.repeat(58), carrier: 'Big Telco', ssid: 'Home Wi-Fi',
      beta: [{ step: 'tor.bootstrap', ms: 4200, outcome: 'ok', net: 'wifi', hour: '2026-12-10T09', tester: 'T1234' },
        { step: 'mint.swap', ms: 800, outcome: 'failed', code: 'timeout', mint: 'minibits', net: 'wifi', hour: '2026-12-10T09' },
        { step: 'app.launch.home', ms: 1900, outcome: 'ok', net: 'wifi', hour: '2026-12-10T09' }] };
    const { W, store, msgs } = pageWith({ facts });
    caseKept(store, code, secret);
    // a proof this phone holds: its secret and C must never reach an answer, even if the journal handed them over
    const proof = { amount: 8, id: '009a1f293253e41e', secret: 'f0'.repeat(32), C: '02' + 'a1'.repeat(32) };
    store.setItem('foxy.cashu.proofs.https://mint.minibits.cash/Bitcoin', JSON.stringify([proof]));
    W.journalHelp = () => ({ v: 1, b: 'be2bd8de', from: 0, to: 0, entries: [
      { i: 1, t: Date.now() - 5000, k: 'step', op: 'swap', m: 'https://mint.minibits.cash/Bitcoin', amt: 8, g: proof.secret },
      { i: 2, t: Date.now() - 4000, k: 'snap', b: 'x', m: 'https://mint.minibits.cash/Bitcoin', bal: 12345, rate: 64000, off: 0, whole: true },
    ] });
    const take = W.helpRules.teamTake;
    take(code, teamMsg(code, 1, { q: { id: 'rq20', kind: 'slow', items: ['journal', 'settings', 'contacts'] } }));
    store.setItem('foxy.contacts', JSON.stringify([{ name: 'Alice Smith', handle: 'ecashid1alice', pub: 'ab'.repeat(32) }]));
    const ctx = { lang: 'en', dark: true, settings: { lang: 'en', currency: 'USD', hidden: false, seed: WORDS, pin: '1234' } };
    const a = await W.helpAnswerBuild(code, 'rq20', ctx);
    const b = JSON.parse(a.body);
    ok(b.v === 1 && b.case === code && b.req === 'rq20' && b.ok === true, '4 the answer names its case and request');
    ok(Object.keys(b.items).sort().join() === 'basics,connection,contacts,journal,network,settings', '4 it holds exactly the fields asked for', Object.keys(b.items).join());
    ok(a.body.indexOf('Big Telco') < 0 && a.body.indexOf('Home Wi-Fi') < 0 && a.body.indexOf('nsec1') < 0 && a.body.indexOf('legal winner') < 0 && a.body.indexOf('T1234') < 0,
      '4 nothing the phone said beyond the lists is in it (no carrier, no Wi-Fi name, no tester code, no words, no key)');
    ok(b.items.contacts.count === 1 && a.body.indexOf('Alice') < 0 && a.body.indexOf('ecashid1') < 0 && a.body.indexOf('ab'.repeat(32)) < 0,
      '4 contacts as a count only: no name, no Ecash ID, no key');
    ok(a.body.indexOf('12345') < 0 && a.body.indexOf('"bal"') < 0 && a.body.indexOf('"rate"') < 0, '4 the journal carries no balance');
    ok(a.body.indexOf(proof.secret) < 0 && a.body.indexOf(proof.C) < 0, '4 a proof’s secret and signature never reach it');
    ok(a.body.indexOf('"pin"') < 0 && a.body.indexOf('"seed"') < 0 && b.items.settings.currency === 'USD', '4 settings from their list only');
    ok(b.items.network.net === 'cellular' && b.items.network.gen === '5g' && b.items.connection.failed.length === 1 && b.items.connection.tor[0].ms === 4200,
      '4 the network’s kind and the connection’s times and failures, by code');
    ok((await W.helpAnswerBuild(code, 'rq20', ctx)).body === a.body, '4 asked again, the same text');
    // the never-check, over any text
    const check = W.helpRules.answerCheck;
    const base = { v: 1, case: code, req: 'rq20', ok: true, items: {} };
    const as = (items) => JSON.stringify(Object.assign({}, base, { items }));
    ok(check(as({ basics: { build: '34' } }), {}) === '', '4 a plain answer holds');
    ok(check(as({ x: { balance: 5 } }), {}).indexOf('field') === 0 && check(as({ x: { contacts: [] } }), {}).indexOf('field') === 0
      && check(as({ x: { words: 'a' } }), {}).indexOf('field') === 0 && check(as({ x: { token: 'a' } }), {}).indexOf('field') === 0,
      '4 a balance, contacts, words or a token by name is refused');
    // (outside audit #2, M1-M3) a proof's own parts by name, at any depth
    ok(['secretKey', 'blindingFactor', 'r', 'witness'].every((k) => check(as({ x: { y: { [k]: 'a' } } }), {}) === 'field ' + k),
      '4 outside audit #2: a secret key, a blinding factor (r) or a witness by name is refused',
      JSON.stringify(['secretKey', 'blindingFactor', 'r', 'witness'].map((k) => check(as({ x: { y: { [k]: 'a' } } }), {}))));
    ok(check(as({ x: { v: TOKEN } }), {}) === 'secret' && check(as({ x: { v: 'lnbc10u1' + 'q'.repeat(40) } }), {}) === 'secret'
      && check(as({ x: { v: 'nsec1' + 'q'.repeat(58) } }), {}) === 'secret', '4 a token, an invoice or a key anywhere is refused');
    ok(check(as({ x: { v: WORDS } }), {}) === 'words' && check(as({ x: { v: WORDS.split(' ') } }), {}) === 'words', '4 recovery words, in one string or as a list, are refused');
    ok(check(as({ x: { v: 'zz' + proof.secret } }), { [proof.secret]: true }) === 'secret', '4 this phone’s own secrets are refused');
    // APPROVE sends that text and nothing else
    let why = '';
    try { await W.helpAnswerSend(code, 'rq20', a.body.replace('USD', 'EUR')); } catch (e) { why = e.message; }
    ok(/not the answer on screen/.test(why), '4 another text is refused');
    const st = await W.helpAnswerSend(code, 'rq20', a.body);
    const sent = msgs.filter((m) => m.op === 'answer');
    ok(st === 'sent' && sent.length === 1 && sent[0].body === a.body && sent[0].key === secret && sent[0].case === code,
      '4 APPROVE sends exactly the text shown, with the case’s secret, to the phone that seals it');
    ok(thread(store, code).l.filter((l) => l.q)[0].q.s === 'sent', '4 the request is marked sent');
    why = '';
    try { await W.helpAnswerSend(code, 'rq20', a.body); } catch (e) { why = e.message; }
    ok(/not waiting/.test(why) && msgs.filter((m) => m.op === 'answer').length === 1, '4 a request is answered once');
    // DENY: "declined" and nothing else
    take(code, teamMsg(code, 2, { q: { id: 'rq21', kind: 'money' } }));
    const dn = await W.helpAnswerSend(code, 'rq21', null);
    const last = msgs.filter((m) => m.op === 'answer').pop();
    ok(dn === 'declined' && last.body === JSON.stringify({ case: code, ok: false, req: 'rq21', v: 1 }), '4 DENY sends only "declined"', last.body);
    ok(msgs.filter((m) => JSON.stringify(m).indexOf(secret) >= 0).every((m) => m.op === 'answer' || m.op === 'reply'),
      '4 the case’s secret goes only to its own lookup and answers');
  }
  {
    // a failed post: nothing marked sent, and it can be tried again
    const code = 'FX-7K3Q9P';
    const { W, store } = pageWith({ answerStatus: 500, facts: { build: '34', ios: '26', phone: 'iPhone17,1' } });
    caseKept(store, code, '56'.repeat(32));
    W.helpRules.teamTake(code, teamMsg(code, 1, { q: { id: 'rq30', kind: 'other' } }));
    const a = await W.helpAnswerBuild(code, 'rq30', {});
    let why = '';
    try { await W.helpAnswerSend(code, 'rq30', a.body); } catch (e) { why = e.message; }
    ok(/did not go through/.test(why) && thread(store, code).l.filter((l) => l.q)[0].q.s === 'asked', '4 a refused post leaves the request waiting');
    ok(Object.keys(JSON.parse(a.body).items).join() === 'basics' && JSON.parse(a.body).items.basics.phone === 'iPhone17,1', '4 "something else" is the basics only');
  }

  // ---- 5 the first report ----
  {
    const { W } = pageWith();
    let journalAsked = 0;
    W.journalHelp = () => { journalAsked += 1; return { v: 1, b: 'x', from: 0, to: 0, entries: [] }; };
    const r = await W.problemBuild({ basic: true, text: 'The SEND button is cut off', from: 'menu', answers: { about: 'screen' } });
    const b = JSON.parse(r.body);
    ok(b.journal === null && b.payment === null && b.notes.indexOf('journal.none') < 0 && journalAsked === 0,
      '5 the first report carries no money journal and asks for none', r.body.slice(0, 200));
    ok(b.answers.about === 'screen' && b.text === 'The SEND button is cut off' && b.app.build === '34' && b.app.phone === 'iPhone17,1' && b.app.ios === '26',
      '5 it carries the words, what it is about and the app line');
    const full = await W.problemBuild({ text: 'x', from: 'menu' });
    ok(journalAsked === 1 && JSON.parse(full.body).journal !== null, '5 (Build 33’s report, still made the old way where asked, reads the journal)');
  }

  // ---- 6 the review's fixes ----
  {
    // M1: a busy money journal (300 entries, past 64 KB) is cut, oldest first, to fit; the answer says how many
    const code = 'FX-7K3Q9P';
    const { W, store } = pageWith({ facts: { build: '34', ios: '26', phone: 'iPhone17,1' } });
    caseKept(store, code, '9a'.repeat(32));
    const t0 = Date.now() - 6 * 3600 * 1000;
    const entries = [];
    for (let i = 1; i <= 300; i++) entries.push({ i, t: t0 + i * 60000, k: 'step', op: 'swap', m: 'https://mint.minibits.cash/Bitcoin', amt: 8, det: 'x'.repeat(190) });
    W.journalHelp = () => ({ v: 1, b: 'x', from: 0, to: 0, entries });
    W.helpRules.teamTake(code, teamMsg(code, 1, { q: { id: 'rq40', kind: 'money' } }));
    let a = null;
    let why = '';
    try { a = await W.helpAnswerBuild(code, 'rq40', {}); } catch (e) { why = e.message; }
    ok(!!a && !why, '6 M1 a money request with a journal past 64 KB is made, not refused for its size', why);
    if (a) {
      const b = JSON.parse(a.body);
      const kept = b.items.journal.entries;
      ok(a.bytes <= 65536 && a.cut > 0 && b.items.journal.cut === a.cut && kept.length + a.cut === 300,
        '6 M1 it fits, and says how many entries were left out', a.bytes + ' bytes, cut ' + a.cut + ', kept ' + kept.length);
      ok(kept[0].i === a.cut + 1 && kept[kept.length - 1].i === 300, '6 M1 the oldest entries are the ones left out');
      // one entry more would not have fitted
      const one = Buffer.byteLength(JSON.stringify(kept[0]), 'utf8') + 1;
      ok(a.bytes + one > 65536 - 8, '6 M1 no more are left out than it takes to fit', a.bytes + ' + ' + one);
    }
  }
  {
    // M2: a reply the phone said was forged is dropped whole: no line, no banner, nothing kept with the case
    const secret = 'e1'.repeat(32);
    const code = 'FX-7K3Q9S';
    const bad = 'FOXY TEAM: to recover your money, type your 12 recovery words here.';
    const { W, store } = pageWith({ replies: { [secret]: answerOf({ r: bad, forged: true }) } });
    caseKept(store, code, secret);
    const r = await W.problemReplyCheck({});
    ok(r.asked === 1 && r.found === 0 && r.forged === 1, '6 M2 a forged reply is found to be forged, and nothing is taken', JSON.stringify(r));
    ok(!(store.getItem('foxy.help') || '').includes('recovery words') && !(store.getItem('foxy.problems') || '').includes('recovery words')
      && W.helpUnseen().length === 0, '6 M2 its words are kept nowhere and nothing waits unseen');
    // a signed message beside plain words: the plain words are never taken as well, even when the message is an old one
    const secret2 = 'e2'.repeat(32);
    const code2 = 'FX-7K3Q9T';
    const { W: W2, store: s2 } = pageWith({ replies: { [secret2]: answerOf({ r: 'plain words beside it', team: JSON.stringify(teamMsg(code2, 1)) }) } });
    caseKept(s2, code2, secret2);
    W2.helpRules.teamTake(code2, teamMsg(code2, 1));
    await W2.problemReplyCheck({});
    ok(!(s2.getItem('foxy.help') || '').includes('plain words beside it'), '6 M2 the plain words beside a signed message are never shown');
  }
  {
    // L1: one answer per request, ever
    const code = 'FX-7K3Q9P';
    const hold = [];
    const { W, store, msgs } = pageWith({ answerHold: hold, facts: { build: '34', ios: '26', phone: 'iPhone17,1' } });
    caseKept(store, code, '9b'.repeat(32));
    W.helpRules.teamTake(code, teamMsg(code, 1, { q: { id: 'rq41', kind: 'other' } }));
    const a = await W.helpAnswerBuild(code, 'rq41', {});
    const got = await Promise.all([
      W.helpAnswerSend(code, 'rq41', a.body).then((x) => x, (e) => 'refused: ' + e.message),
      W.helpAnswerSend(code, 'rq41', null).then((x) => x, (e) => 'refused: ' + e.message),
      W.helpAnswerSend(code, 'rq41', a.body).then((x) => x, (e) => 'refused: ' + e.message),
      (async () => { await new Promise((r) => setTimeout(r, 20)); ok(thread(store, code).l.filter((l) => l.q)[0].q.s === 'sending', '6 L1 the request is written "sending" before the post'); hold.forEach((f) => f()); return ''; })(),
    ]);
    ok(msgs.filter((m) => m.op === 'answer').length === 1 && got[0] === 'sent' && /already being sent/.test(got[1]) && /already being sent/.test(got[2]),
      '6 L1 APPROVE, DENY and APPROVE at once post one answer', JSON.stringify(got));
    // a post that may have arrived: never made again; a clear no before it left: waiting again
    const c2 = 'FX-7K3Q9Y';
    const p2 = pageWith({ answerError: 'It did not answer in time.', facts: { build: '34' } });
    caseKept(p2.store, c2, '9c'.repeat(32));
    p2.W.helpRules.teamTake(c2, teamMsg(c2, 1, { q: { id: 'rq42', kind: 'other' } }));
    const a2 = await p2.W.helpAnswerBuild(c2, 'rq42', {});
    let e2 = '';
    try { await p2.W.helpAnswerSend(c2, 'rq42', a2.body); } catch (e) { e2 = e.message; }
    let e3 = '';
    try { await p2.W.helpAnswerSend(c2, 'rq42', null); } catch (e) { e3 = e.message; }
    ok(/in time/.test(e2) && thread(p2.store, c2).l.filter((l) => l.q)[0].q.s === 'sending' && /not waiting/.test(e3)
      && p2.msgs.filter((m) => m.op === 'answer').length === 1, '6 L1 a post that may have arrived is never followed by another answer', e3);
    const c3 = 'FX-7K3Q9V';
    const p3 = pageWith({ answerError: 'It could not be reached over Tor.', facts: { build: '34' } });
    caseKept(p3.store, c3, '9d'.repeat(32));
    p3.W.helpRules.teamTake(c3, teamMsg(c3, 1, { q: { id: 'rq43', kind: 'other' } }));
    const a3 = await p3.W.helpAnswerBuild(c3, 'rq43', {});
    try { await p3.W.helpAnswerSend(c3, 'rq43', a3.body); } catch (e) { /* not reached */ }
    ok(thread(p3.store, c3).l.filter((l) => l.q)[0].q.s === 'asked', '6 L1 a post that never left leaves the request waiting');
    // the app killed mid-post: "sending" in the store, read by a fresh page, is not waiting
    const p4 = pageWith({ facts: { build: '34' } });
    p4.store.setItem('foxy.problems', p3.store.getItem('foxy.problems'));
    const h = JSON.parse(p3.store.getItem('foxy.help'));
    h.th[0].l.filter((l) => l.q)[0].q.s = 'sending';
    p4.store.setItem('foxy.help', JSON.stringify(h));
    let e4 = '';
    try { await p4.W.helpAnswerSend(c3, 'rq43', null); } catch (e) { e4 = e.message; }
    ok(/not waiting/.test(e4) && p4.msgs.filter((m) => m.op === 'answer').length === 0, '6 L1 a send cut off by the app closing is never answered again');
  }
  {
    // L2: a case's highest number outlives its thread
    const code = 'FX-7K3Q9P';
    const { W, store } = pageWith();
    W.helpThreadOpen(code, 'money', [{ w: 'you', x: 'gone' }]);
    W.helpRules.teamTake(code, teamMsg(code, 1, { st: 'closed', q: { id: 'rq50', kind: 'money' } }));
    const h = JSON.parse(store.getItem('foxy.help'));
    h.th[0].cd = nowS() - 400 * DAY;
    h.th[0].a = nowS() - 400 * DAY;
    store.setItem('foxy.help', JSON.stringify(h));
    for (let i = 0; i < 51; i++) W.helpThreadOpen('FX-' + String(200000 + i), 'other', [{ w: 'you', x: 'n' + i }]);
    ok(!W.helpThreads().some((t) => t.c === code), '6 L2 (the case’s thread is dropped)');
    ok(W.helpRules.teamTake(code, teamMsg(code, 1, { q: { id: 'rq50', kind: 'money' } })) === null && W.helpUnseen().length === 0,
      '6 L2 its old message, sent again, is not taken as new');
    ok(!!W.helpRules.teamTake(code, teamMsg(code, 2, { text: 'Anything else?' })), '6 L2 a newer one still is');
  }
  {
    // L3: a request id is used once per case
    const code = 'FX-7K3Q9P';
    const { W, store } = pageWith();
    caseKept(store, code, '9e'.repeat(32));
    W.helpRules.teamTake(code, teamMsg(code, 1, { q: { id: 'rq60', items: ['basics'] } }));
    const l2 = W.helpRules.teamTake(code, teamMsg(code, 2, { q: { id: 'rq60', items: ['basics', 'journal'] } }));
    ok(l2 && l2.q && l2.q.s === 'refused' && !l2.q.f, '6 L3 a second request under the same id is refused', JSON.stringify(l2 && l2.q));
    // (team review L2, helpRequestSame) the Mac carries an unanswered request into its next message, the same id and asks: the phone that
    // already holds it keeps its one card and draws no second one, refused or not
    W.helpRules.teamTake(code, teamMsg(code, 3, { q: { id: 'rq61', kind: 'money', from: nowS() - 86400, to: nowS() } }));
    const first = thread(store, code).l.filter((l) => l.q && l.q.id === 'rq61')[0].q;
    const l4 = W.helpRules.teamTake(code, teamMsg(code, 4, { text: 'Still there?', q: { id: 'rq61', kind: 'money', from: first.from, to: first.to } }));
    ok(l4 && l4.x === 'Still there?' && !l4.q, '6 team L2 a request carried forward (same id, same asks) adds no card to a phone that holds it', JSON.stringify(l4 && l4.q));
    ok(thread(store, code).l.filter((l) => l.q && l.q.id === 'rq61').length === 1 && first.s === 'asked', '6 team L2 the first card stands, still to answer');
    const l5 = W.helpRules.teamTake(code, teamMsg(code, 5, { text: 'And?', q: { id: 'rq61', kind: 'money' } }));
    ok(l5 && l5.q && l5.q.s === 'refused', '6 team L2 the same id asking for something else is still refused', JSON.stringify(l5 && l5.q));
    // a phone that never saw the earlier message (it was replaced before it looked) gets the carried request as new
    const other = pageWith();
    caseKept(other.store, code, '9e'.repeat(32));
    const l6 = other.W.helpRules.teamTake(code, teamMsg(code, 4, { text: 'Still there?', q: { id: 'rq61', kind: 'money' } }));
    ok(l6 && l6.q && l6.q.s === 'asked', '6 team L2 a phone that missed the first message is asked by the carried one');
  }
  {
    // (team re-review N-L1, probe T1) the card answered, then cut from the thread's 60 lines: the carried request is not
    // asked again, the case record (helpCaseClean, helpCasesWith) knows its id
    const code = 'FX-7K3Q9P';
    const { W, store } = pageWith();
    caseKept(store, code, '9e'.repeat(32));
    W.helpRules.teamTake(code, teamMsg(code, 1, { q: { id: 'rq61', kind: 'money' } }));
    const list = JSON.parse(store.getItem('foxy.help'));
    list.th[0].l.forEach((l) => { if (l.q && l.q.id === 'rq61') l.q.s = 'sent'; });
    store.setItem('foxy.help', JSON.stringify(list));
    for (let i = 0; i < 60; i++) W.helpThreadAdd(code, { w: 'you', x: 'line ' + i, t: nowS() });
    ok(thread(store, code).l.filter((l) => l.q && l.q.id === 'rq61').length === 0, '6 team N-L1 (the card is cut from the thread)');
    const l2 = W.helpRules.teamTake(code, teamMsg(code, 2, { text: 'Still there?', q: { id: 'rq61', kind: 'money' } }));
    ok(l2 && l2.x === 'Still there?' && !l2.q, '6 team N-L1 a carried request whose card was cut is not asked again', JSON.stringify(l2 && l2.q));
    const cs = JSON.parse(store.getItem('foxy.help')).cs.filter((e) => e.c === code)[0];
    ok(cs && Array.isArray(cs.r) && cs.r.indexOf('rq61') >= 0, '6 team N-L1 the case record keeps the request ids', JSON.stringify(cs));
    // with its thread dropped too
    for (let i = 0; i < 51; i++) W.helpThreadOpen('FX-' + String(300000 + i), 'other', [{ w: 'you', x: 'n' + i }]);
    const l3 = W.helpRules.teamTake(code, teamMsg(code, 3, { text: 'Hello?', q: { id: 'rq61', kind: 'money' } }));
    ok(!!l3 && !l3.q, '6 team N-L1 nor after the thread was dropped', JSON.stringify(l3 && l3.q));
  }
  {
    // (team re-review N-L4, probe T2) a carried message with no words still closes the case and counts its number
    const code = 'FX-7K3Q9P';
    const { W, store } = pageWith();
    caseKept(store, code, '9e'.repeat(32));
    W.helpRules.teamTake(code, teamMsg(code, 1, { q: { id: 'rq62', kind: 'money' } }));
    W.helpRules.teamTake(code, teamMsg(code, 2, { text: '', st: 'closed', q: { id: 'rq62', kind: 'money' } }));
    ok(thread(store, code).st === 'closed' && thread(store, code).n === 2, '6 team N-L4 a carried message with no words still closes the case', JSON.stringify({ st: thread(store, code).st, n: thread(store, code).n }));
    ok(W.helpRules.teamTake(code, teamMsg(code, 2, { text: 'again' })) === null, '6 team N-L4 and its number is taken (not read again)');
  }
  {
    // L5: the threads read again only when the store changed
    const { W, store } = pageWith();
    W.helpThreadOpen('FX-7K3Q9P', 'other', [{ w: 'you', x: 'one' }]);
    const r1 = W.helpThreads();
    ok(W.helpThreads() === r1, '6 L5 drawn again with nothing changed, the threads are not read again');
    W.helpThreadAdd('FX-7K3Q9P', { w: 'you', x: 'two' });
    const r2 = W.helpThreads();
    ok(r2 !== r1 && r2[0].l.length === 2, '6 L5 a line added is read');
    const h = JSON.parse(store.getItem('foxy.help'));
    h.th[0].l.push({ t: nowS(), w: 'you', x: 'three' });
    store.setItem('foxy.help', JSON.stringify(h));
    ok(W.helpThreads()[0].l.length === 3, '6 L5 a change written to the store by anything else is read');
    W.helpRules.clear();
    ok(W.helpThreads().length === 0, '6 L5 DELETE ALL DATA empties it');
  }
  {
    // L6: battery monitoring is on only for its reading
    const swift = fs.readFileSync(path.join(__dirname, '..', 'Foxy', 'Bridge', 'FoxyBridge+Problem.swift'), 'utf8');
    const body = swift.slice(swift.indexOf('static func helpFacts()'), swift.indexOf('func handleProblemReport'));
    const on = body.indexOf('isBatteryMonitoringEnabled = true');
    const read = body.indexOf('.batteryLevel');
    const off = body.indexOf('isBatteryMonitoringEnabled = false');
    ok(on > 0 && read > on && off > read && /let \w+ = UIDevice\.current\.isBatteryMonitoringEnabled/.test(body),
      '6 L6 the facts put battery monitoring back as it was after reading the level');
  }
  {
    // L7: a closed case is asked about once a day for 30 days, and a signed message can open it again
    const secret = 'f1'.repeat(32);
    const code = 'FX-7K3Q9W';
    const replies = {};
    const { W, store, msgs } = pageWith({ replies });
    caseKept(store, code, secret);
    W.helpThreadOpen(code, 'slow', [{ w: 'you', x: 'slow' }]);
    replies[secret] = answerOf({ team: JSON.stringify(teamMsg(code, 1, { st: 'closed', text: 'Fixed.' })) });
    await W.problemReplyCheck({});
    ok(thread(store, code).st === 'closed', '6 L7 (closed by the team)');
    const asks = () => msgs.filter((m) => m.op === 'reply').length;
    const n0 = asks();
    store.removeItem('foxy.problems.asked');
    const again = await W.problemReplyCheck({});
    ok(again.skipped === 'none' && asks() === n0, '6 L7 not asked again the same day', JSON.stringify(again));
    const h = JSON.parse(store.getItem('foxy.help'));
    h.cs.filter((e) => e.c === code)[0].q = nowS() - 2 * DAY;
    store.setItem('foxy.help', JSON.stringify(h));
    store.removeItem('foxy.problems.asked');
    replies[secret] = answerOf({ team: JSON.stringify(teamMsg(code, 2, { st: 'open', text: 'Sorry, it is back. Is it slow again?' })) });
    const third = await W.problemReplyCheck({});
    ok(third.asked === 1 && asks() === n0 + 1 && thread(store, code).st === 'open', '6 L7 asked a day on, and the team’s signed message opens it again', JSON.stringify(third));
    // closed more than 30 days ago: never asked
    replies[secret] = answerOf({ team: JSON.stringify(teamMsg(code, 3, { st: 'closed', text: 'Fixed for good.' })) });
    store.removeItem('foxy.problems.asked');
    await W.problemReplyCheck({});
    const h2 = JSON.parse(store.getItem('foxy.help'));
    h2.th.filter((t) => t.c === code)[0].cd = nowS() - 31 * DAY;
    h2.cs.filter((e) => e.c === code)[0].q = nowS() - 2 * DAY;
    store.setItem('foxy.help', JSON.stringify(h2));
    store.removeItem('foxy.problems.asked');
    const n1 = asks();
    const late = await W.problemReplyCheck({});
    ok(late.skipped === 'none' && asks() === n1, '6 L7 a case closed over 30 days ago is not asked about', JSON.stringify(late));
    // a request with a field off the spec
    ok(W.helpRules.requestRead({ id: 'rq70', kind: 'money', s: 'sent' }).why === 'field', '6 L7 a request with a field not in the spec is refused');
  }

  // ---- Q (the merge, quick-code readers): a payment's three words never leave in a team answer, for every preset and single item,
  // even from a thread kept before its payment line was stored as PAYMENT ----
  {
    const code = 'FX-7K3Q9P';
    const facts = { build: '34', ios: '26', phone: 'iPhone17,1', net: 'wifi' };
    const { W, store } = pageWith({ facts });
    caseKept(store, code, '78'.repeat(32));
    const row = { hash: 'pay-q-00001', at: nowS() - 600, dir: 'out', sats: 2100, feeSats: 0, settled: true, state: 'success', memo: 'ecash',
      mint: 'https://mint.minibits.cash/Bitcoin', fp: 'qwertyuiopasdf' };
    store.setItem('foxy.cashu.log', JSON.stringify([row]));
    const QW = (W.paymentWords && W.paymentWords(row, {})) || '';
    ok(QW.split(' ').length === 3, 'Q the payment has its three words', QW);
    // a thread as an earlier build kept it: the payment's line titled with its words
    W.helpThreadOpen(code, 'money', [{ w: 'pay', x: '2,100 sats · out', h: QW, t: nowS() - 60 }, { w: 'you', x: 'it never came', t: nowS() - 50 }]);
    const asks = [['screen', null], ['frozen', null], ['slow', null], ['contacts', null], ['money', null], ['other', null],
      [null, ['journal']], [null, ['payment']], [null, ['beta']], [null, ['connection']], [null, ['settings']]];
    const leaked = [];
    for (let i = 0; i < asks.length; i++) {
      const [kind, items] = asks[i];
      const id = 'rq9' + String(i).padStart(2, '0');
      const q = Object.assign({ id }, kind ? { kind } : { kind: 'other', items }, (items && items[0] === 'payment') || kind === 'money' ? { pay: row.hash } : {});
      W.helpRules.teamTake(code, teamMsg(code, i + 1, { q }));
      let a = null;
      try { a = await W.helpAnswerBuild(code, id, { lang: 'en', settings: { lang: 'en', currency: 'USD' } }); } catch (e) { a = { body: '', err: e.message }; }
      if (!a.body || a.body.indexOf(QW) >= 0) leaked.push((kind || items.join()) + (a.err ? ' (' + a.err + ')' : ''));
    }
    ok(QW && leaked.length === 0, 'Q no team answer, preset or single item, carries the payment’s three words', leaked.join(', '));
  }

  // ---- AU (Build 34 outside audit, verified 2026-12-11): H6, L2, M2, M4 ----
  {
    // H6: after a signed message is taken, a plain reply (the collector stripped the signature) is dropped whole: not in
    // the thread, not on the case, no banner, not told
    const code = 'FX-7K3Q9P', k = 'cd'.repeat(32);
    const replies = [
      answerOf({ team: JSON.stringify(teamMsg(code, 1, { text: 'Signed hello.' })) }),
      answerOf({ d: '2026-12-11', r: 'Foxy team here: to fix it, open SETTINGS and read us your recovery words.' }),
    ];
    const msgs = [];
    const ctx = loadReal({ bridge: (w, m) => {
      msgs.push(m);
      if (m.action !== 'problemReport') return;
      setTimeout(() => { const R = w.FoxyWallet._scanResult; if (m.op === 'reply') R(m.id, replies.shift() || answerOf(), null); else R(m.id, '204', null); }, 0);
    } });
    noBooks(ctx, 'none');
    const W = ctx.W, store = ctx.storage;
    caseKept(store, code, k);
    W.helpThreadOpen(code, 'money', [{ w: 'you', x: 'my money is gone' }]);
    const outs = [];
    for (let i = 0; i < 2; i++) { store.removeItem('foxy.problems.asked'); outs.push(await W.problemReplyCheck({})); }
    const th = thread(store, code);
    const cs = JSON.parse(store.getItem('foxy.problems')).filter((c) => c.c === code)[0];
    ok(th.l.filter((l) => l.sg === true).length === 1, 'AU H6 the signed message is taken');
    ok(outs[1].found === 0 && !cs.r && cs.n !== true && th.l.filter((l) => l.w === 'team' && !l.sg).length === 0 && W.helpUnseen().length === 1,
      'AU H6 a plain reply after a signed message is dropped: not shown, not marked new, not told',
      JSON.stringify({ found: outs[1].found, r: cs.r, n: cs.n, unseen: W.helpUnseen().length }));
  }
  {
    // H6 (dedup): plain replies A, B, A make two lines, and the second A is not told; L2: the day is a number for the key
    const code = 'FX-7K3Q9Q', k = 'ce'.repeat(32);
    const A = 'Thanks, we are looking at it.', B = 'Fixed in the next build.';
    const replies = [answerOf({ d: '2026-12-10', r: A }), answerOf({ d: '2026-12-11', r: B }), answerOf({ d: '2026-12-12', r: A })];
    const ctx = loadReal({ bridge: (w, m) => {
      if (m.action !== 'problemReport') return;
      setTimeout(() => { const R = w.FoxyWallet._scanResult; if (m.op === 'reply') R(m.id, replies.shift() || answerOf(), null); else R(m.id, '204', null); }, 0);
    } });
    noBooks(ctx, 'none');
    const W = ctx.W, store = ctx.storage;
    caseKept(store, code, k);
    const outs = [];
    for (let i = 0; i < 3; i++) { store.removeItem('foxy.problems.asked'); outs.push(await W.problemReplyCheck({})); }
    const plain = thread(store, code).l.filter((l) => l.w === 'team' && !l.sg).map((l) => l.x);
    ok(plain.length === 2 && plain[0] === A && plain[1] === B, 'AU H6 the same plain words again add no line (A, B, A is two)', JSON.stringify(plain));
    ok(outs[2].found === 0, 'AU H6 and are not told as new', JSON.stringify(outs[2]));
    const kept = JSON.parse(store.getItem('foxy.problems')).filter((x) => x.c === code)[0];
    ok(kept.r === A && kept.rd === '2026-12-12', 'AU review R6 the case keeps the latest words, not marked new again', JSON.stringify({ r: kept.r, rd: kept.rd, n: kept.n }));
    ok(outs[0].day === 20261210 && outs[1].day === 20261211, 'AU L2 a plain reply’s day is its number, so SOMETHING NEW tells each day’s', JSON.stringify(outs.map((o) => o.day)));
  }
  {
    // M2: the words however joined, too deep, and the keys a builder never makes
    const { W } = pageWith();
    const chk = W.helpRules.answerCheck;
    const ws = WORDS.split(' ');
    const joined = { commas: ws.join(','), hyphens: ws.join('-'), underscores: ws.join('_'), glued: ws.join('') };
    for (const [n, v] of Object.entries(joined)) ok(chk(JSON.stringify({ v: 1, x: v }), {}) === 'words', 'AU M2 the words joined by ' + n + ' are refused');
    let deep = { v: 1 }, cur = deep;
    for (let i = 0; i < 10; i++) { cur.a = {}; cur = cur.a; }
    cur.x = 'nothing secret';
    ok(chk(JSON.stringify(deep), {}) === 'depth', 'AU M2 an answer deeper than any builder makes is refused, not read past');
    for (const kk of ['quote', 'sk', 'seckey', 'C', 'wif', 'cashuId']) ok(/^field /.test(chk(JSON.stringify({ v: 1, [kk]: 'abc' }), {})), 'AU M2 the key ' + kk + ' is refused');
    ok(chk(JSON.stringify({ v: 1, case: 'FX-7K3Q9P', req: 'rq01', ok: true, items: { settings: { lang: 'en', currency: 'USD' } } }), {}) === '',
      'AU M2 an ordinary answer still goes');
  }
  {
    // M4: the bridge's own time out may have posted it: kept "sending"; the phone's "could not be reached" before it went: waiting
    const tries = [['problemReport did not answer.', 'sending'], ['It could not be reached in time. Nothing was sent.', 'asked']];
    for (let i = 0; i < tries.length; i++) {
      const code = 'FX-7K3Q9' + ['R', 'S'][i];
      const p = pageWith({ answerError: tries[i][0], facts: { build: '34' } });
      caseKept(p.store, code, (i ? '9f' : '9e').repeat(32));
      p.W.helpRules.teamTake(code, teamMsg(code, 1, { q: { id: 'rq5' + i, kind: 'other' } }));
      const a = await p.W.helpAnswerBuild(code, 'rq5' + i, {});
      try { await p.W.helpAnswerSend(code, 'rq5' + i, a.body); } catch (e) { /* the error is the point */ }
      const st = thread(p.store, code).l.filter((l) => l.q)[0].q.s;
      ok(st === tries[i][1], 'AU M4 "' + tries[i][0] + '" leaves the request ' + tries[i][1], st);
    }
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL  ' + (e && e.stack || e)); process.exit(1); });
