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
 *      neither; a message the phone said was forged is not taken; a closed case is not asked about again
 *   3  requests: a preset by kind and single items from the fixed lists; anything else (words, keys, ecash, balance,
 *      contacts, a field off the list, a window past 7 days) refuses the whole request
 *   4  the answer: made only by the builders, from the phone's facts on their lists (anything else the phone says is not
 *      taken), the journal through the report's own guards (no balance; this phone's secrets out), and `helpAnswerCheck`
 *      refusing a word, a key, a token, a balance or a contact's name anywhere; APPROVE sends exactly the text shown, once;
 *      DENY sends "declined" and nothing else; the case's secret goes only to its own answer
 *   5  ASK FOXY's first report (`basic`): the words, what it is about and the app line; no money journal, no payment
 *
 * What runs here (so tools/affected-suites.js knows): helpLine, helpThreadOk, helpThreadClean, helpRead, helpTidy, helpWrite,
 * helpThreads, helpThreadChange, helpThreadOpen, helpThreadAdd, helpClosed, helpUnseen, helpSeen, helpRequestRead, helpTeamTake,
 * helpPlainReply, helpRound, helpFacts, helpBetaEvents, helpPick, helpField, helpAnswerCheck, helpAnswerBuild, helpRequestState,
 * helpAnswerSend, helpClear, helpText, helpNowS (HELP_KEY, HELP_THREADS_MAX, HELP_LINES_MAX, HELP_LINE_MAX, HELP_KEEP_S, HELP_KINDS,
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
        else if (m.op === 'answer') R(m.id, String(opts.answerStatus || 204), null);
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
    ok(again.skipped === 'none' && msgs.filter((m) => m.op === 'reply').length === before, '2 a closed case is not asked about again', JSON.stringify(again));
  }
  {
    // Build 33's plain reply: the words, never a request or a close, whatever it says; a forged message: nothing
    const secret = 'ef'.repeat(32);
    const code = 'FX-7K3Q9R';
    const plain = JSON.stringify(teamMsg(code, 9, { st: 'closed', q: { id: 'rq99', items: ['journal'] } }));
    const { W, store } = pageWith({ replies: { [secret]: answerOf({ r: plain, forged: true }) } });
    caseKept(store, code, secret);
    const r = await W.problemReplyCheck({});
    const th = thread(store, code);
    const line = th && th.l.filter((l) => l.w === 'team')[0];
    ok(r.found === 1 && r.forged === 1 && line && line.sg === false && !line.q && th.st === 'open',
      '2 a plain reply is only words: it closes nothing and asks for nothing', JSON.stringify(th));
    // the same plain words again are not a second line
    W.helpRules.plainReply(code, plain, '2026-12-10');
    ok(thread(store, code).l.filter((l) => l.w === 'team').length === 1, '2 the same plain reply is kept once');
  }
  {
    // the vectors' signed request, as the phone hands it on (HelpTeamTests.swift checks the signature itself)
    const m = JSON.parse(Buffer.from(VECTORS.take[0].m, 'base64').toString('utf8'));
    const { W, store } = pageWith();
    caseKept(store, VECTORS.case, VECTORS.secret);
    const line = W.helpRules.teamTake(VECTORS.case, m);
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

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL  ' + (e && e.stack || e)); process.exit(1); });
