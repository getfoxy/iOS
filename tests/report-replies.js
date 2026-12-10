'use strict';
require('./page-store');   // the store under every page (tests/page-store.js)
/* report-replies.js — replies to REPORT A PROBLEM (Build 33): the reply secret and its lookup (build/wallet/08r-problem-reply.js,
 * with the report's `rk` in 08q-problem.js), and the screen (build/app/26x-report-replies.js).
 *
 *     node tests/report-replies.js
 *     node tests/report-replies.js --fixtures <FoxyBeta>/server/test/fixtures   (writes problem-app.json and reply-app.json,
 *                                                                                the collector's bodies made by this wallet)
 *
 *   1  the secret: 32 random bytes per report; the report carries only its hash `rk`; kept beside the case code once the
 *      collector took the report; never in a report (its own or a later one), never on the screen, never in a log, and
 *      never in a message to the phone but its own case's lookup
 *   2  the lookup: at most once an hour; only cases under 30 days old or still with no reply, and none past 90 days; a
 *      reply kept as plain text, marked new; "none" and a broken answer keep nothing; a failure stops the round
 *   3  no lookup while a payment runs: `busy` before the round and before each case; the screen asks only once home is
 *      up, past the lock, on Tor, with nothing moving money, and never on the launch's own path
 *   4  the screen: home's banner FOXY REPLIED with the case code, the case with the team's words as plain text (hostile
 *      markup and scripts inert), NEW REPLY then REPLIED in the list, back to where it came from
 *
 * What runs here (so tools/affected-suites.js knows): the wallet's problemReplySecret, problemReplyId, problemReplyDue,
 * problemReplyRead, problemReplyCheck, problemReplyNext, problemCaseUpdate, problemCaseShown (PROBLEM_REPLY_ASKED,
 * PROBLEM_REPLY_EVERY_S, PROBLEM_REPLY_FRESH_S, PROBLEM_REPLY_KEPT_S, PROBLEM_REPLY_MAX, problemReplyRunning), problemReplySeen,
 * and problemBuild, problemSend, problemCheck, problemForbidden, problemCases with `rk`; the screen's rpReplyKick (rpReplyLater), rpReplyQuiet,
 * rpReplyReady, rpRepliesChanged, rpUnseen, rpOpenCase, renderReportReplies (rpCaseShown, rpCaseCode, rpCaseDate,
 * rpReplyShown, rpReplyHead, rpReplyDate, rpReplyText, rpNoReplyShown, rpNoReply, rpReplyBannerShown, rpReplyBanner,
 * rpReplyBannerCode, rpReplyBannerTap; RP_REPLY_FIRST_MS, RP_REPLY_AGAIN_MS, RP_REPLY_TRIES), rpCaseList and rpBackStep.
 *
 * Run `python3 tools/pack-index.py` first: this reads build/foxy-app.js and Web/foxy-wallet.js. */
process.env.TZ = 'UTC';
const { JSDOM, VirtualConsole } = require('jsdom');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.join(__dirname, '..');
const { loadReal, noBooks } = require('./harness');

let failed = 0;
let passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};
setTimeout(() => { console.log('WATCHDOG: a scenario never finished'); process.exit(2); }, 240000).unref();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');
const DAY = 86400;
const ANSWER = 4096;
// the collector's answer (FoxyBeta server/lib/reply.js `answerFor`): canonical, padded to 4,096 bytes
function answerOf(r, d) {
  const o = { d: r ? d : '', p: '', r: r || '' };
  const text = () => '{"d":' + JSON.stringify(o.d) + ',"p":' + JSON.stringify(o.p) + ',"r":' + JSON.stringify(o.r) + '}';
  o.p = ' '.repeat(ANSWER - Buffer.byteLength(text()));
  return text();
}
const HOSTILE = '<img src=x onerror="window.__pwned=1"><script>window.__pwned=2</script>Hello & "welcome"\nLine two';

/* A real wallet page whose phone answers `problemReport`: `send` with 204, `reply` from `replies` (key -> answer text,
 * or an Error) ; every message to the phone and every log line kept. */
function pageWith(replies) {
  const msgs = [];
  const ctx = loadReal({
    bridge: (w, m) => {
      msgs.push(JSON.parse(JSON.stringify(m)));
      if (m.action !== 'problemReport') return;
      setTimeout(() => {
        if (m.op === 'info') w.FoxyWallet._scanResult(m.id, JSON.stringify({ build: '33', ios: '26', phone: 'iPhone17,1' }), null);
        else if (m.op === 'send') w.FoxyWallet._scanResult(m.id, '204', null);
        else if (m.op === 'reply') {
          const a = replies[m.key];
          if (a instanceof Error) w.FoxyWallet._scanResult(m.id, null, a.message);
          else w.FoxyWallet._scanResult(m.id, a === undefined ? answerOf('', '') : a, null);
        }
      }, 0);
    },
  });
  noBooks(ctx, 'no money here');
  const logs = [];
  for (const k of ['log', 'info', 'warn', 'error', 'debug']) {
    const real = ctx.window.console[k];
    ctx.window.console[k] = (...a) => { logs.push(a.map(String).join(' ')); void real; };
  }
  return { ctx, W: ctx.W, msgs, logs, store: ctx.storage };
}
const cases = (store) => JSON.parse(store.getItem('foxy.problems') || '[]');

(async () => {
  // ---- the collector's fixtures, made by this wallet ----
  const fx = process.argv.indexOf('--fixtures');
  if (fx > 0) {
    const dir = process.argv[fx + 1];
    const { W, store } = pageWith({});
    const MINT = 'https://mint.minibits.cash/Bitcoin';
    const YS = ['02' + 'ab'.repeat(32)];
    store.setItem('foxy.cashu.log', JSON.stringify([{ at: Math.floor(Date.now() / 1000) - 60, dir: 'out', sats: 2100, feeSats: 3,
      settled: false, state: 'failed', failed: true, didNotGo: true, hash: 'dng-q1', quote: 'q1melt', ys: YS, whyCode: 'refused', mint: MINT }]));
    // a journal window as b33/journal's `journalHelp` gives it (the collector's tests change its entries)
    W.journalHelp = () => ({ v: 1, from: Date.now() - 1000000, to: Date.now(), b: 'be2bd8de', entries: [
      { i: 1, t: Date.now() - 5000, k: 'step', b: 'be2bd8de', op: 'melt', m: MINT, ys: YS, yn: 1, ks: ['009a1f293253e41e'], q: 'q1melt',
        rng: [{ k: '009a1f293253e41e', s: 10, n: 3 }], g: 'abc', try: 1 },
      { i: 2, t: Date.now() - 4000, k: 'done', of: 1, ok: false, st: 400, ms: 812, state: 'UNPAID', pre: false, code: 20001,
        det: 'Lightning payment failed' },
    ] });
    const bodies = [];
    for (const o of [{ text: 'my payment did not go', historyRowId: 'dng-q1' },
      { path: ['q1.no', 'q2.receive', 'q3.lightning'], answers: { q1: 'no' }, pasted: 'f'.repeat(64), from: 'findlost' },
      { text: 'menu "quoted" <b>x</b> ünïcødé 日本' }]) {
      const b = await W.problemBuild(o);
      bodies.push(b.body);
      if (bodies.length === 1) await W.problemSend(b.body);
    }
    const kept = cases(store)[0];
    fs.writeFileSync(path.join(dir, 'problem-app.json'), JSON.stringify(bodies, null, 1) + '\n');
    fs.writeFileSync(path.join(dir, 'reply-app.json'), JSON.stringify([{ i: 0, k: kept.k }], null, 1) + '\n');
    console.log('wrote ' + bodies.length + ' bodies and 1 secret to ' + dir);
    process.exit(0);
  }

  // ---- 1: the secret ----
  {
    const { W, msgs, logs, store, ctx } = pageWith({});
    const a = await W.problemBuild({ text: 'first' });
    const ao = JSON.parse(a.body);
    ok(/^[0-9a-f]{64}$/.test(ao.rk) && W.problemCheck(a.body) === '', 'a report carries rk, 64 hex, and passes the collector\'s check', ao.rk);
    await W.problemSend(a.body);
    const k1 = cases(store)[0].k;
    ok(/^[0-9a-f]{64}$/.test(k1), 'the secret, 32 bytes, is kept beside the case code once sent', JSON.stringify(cases(store)[0]));
    ok(sha('foxy-reply-1:' + k1) === ao.rk, 'rk is the SHA-256 of foxy-reply-1: and the secret');
    ok(a.body.indexOf(k1) < 0, 'the report holds no secret');
    const b = await W.problemBuild({ text: 'second, and here is the first one\'s key ' + k1 });
    const bo = JSON.parse(b.body);
    ok(bo.rk !== ao.rk, 'each report has its own');
    ok(b.body.indexOf(k1) < 0 && bo.notes.includes('removed'), 'a later report never carries an earlier secret, and says it left something out', b.body.slice(0, 200));
    await W.problemSend(b.body);
    const k2 = cases(store)[1].k;
    ok(k2 !== k1 && sha('foxy-reply-1:' + k2) === bo.rk, 'the second case keeps its own secret');
    const shown = W.problemCases();
    ok(shown.length === 2 && shown.every((c) => !('k' in c)) && JSON.stringify(shown).indexOf(k1) < 0, 'the screen\'s list of cases never holds a secret', JSON.stringify(shown));
    ok(a.body.indexOf('"k"') < 0 && !/"phone":"iPhone17,1".*"tag"/.test(a.body), 'nothing else in the report ties it to the phone beyond its app line');
    await W.problemReplyCheck({});
    const all = JSON.stringify(msgs);
    const lookups = msgs.filter((m) => m.action === 'problemReport' && m.op === 'reply');
    // beside the store's own envelope (foxy-store.js `post`: w, wg, dl, numbers only)
    ok(lookups.length === 2 && lookups.every((m) => Object.keys(m).filter((x) => !['w', 'wg', 'dl'].includes(x) || typeof m[x] !== 'number').sort().join() === 'action,id,key,op'),
      'a lookup holds its case\'s secret and nothing else', JSON.stringify(lookups.map((m) => Object.keys(m))));
    const where = (k) => msgs.filter((m) => JSON.stringify(m).indexOf(k) >= 0);
    ok(where(k1).length === 1 && where(k1)[0].op === 'reply' && where(k1)[0].key === k1, 'the first secret went to its own lookup only', all.length);
    ok(where(k2).length === 1 && where(k2)[0].op === 'reply' && where(k2)[0].key === k2, 'the second too');
    ok(!logs.join('\n').includes(k1) && !logs.join('\n').includes(k2), 'no secret in any log line', logs.length + ' lines');
    void ctx;
  }

  // ---- 2: the lookup ----
  {
    const replies = {};
    const { W, msgs, store } = pageWith(replies);
    const now = Math.floor(Date.now() / 1000);
    const k = (n) => String(n).repeat(64).slice(0, 64);
    store.setItem('foxy.problems', JSON.stringify([
      { c: 'FX-000001', t: now - 2 * DAY, k: k(1) },                                   // new, no reply: asked
      { c: 'FX-000002', t: now - 40 * DAY, k: k(2) },                                  // old, no reply: asked
      { c: 'FX-000003', t: now - 40 * DAY, k: k(3), r: 'done', rd: '2026-11-01' },     // old, replied: not asked
      { c: 'FX-000004', t: now - 5 * DAY, k: k(4), r: 'first', rd: '2026-12-01' },     // new, replied: asked again
      { c: 'FX-000005', t: now - 91 * DAY, k: k(5) },                                  // past 90 days: not asked
      { c: 'FX-000006', t: now - DAY },                                                // no secret (an older report): not asked
    ]));
    replies[k(1)] = answerOf(HOSTILE, '2026-12-09');
    replies[k(4)] = answerOf('first, then more', '2026-12-09');
    const r1 = await W.problemReplyCheck({});
    const asked = msgs.filter((m) => m.op === 'reply').map((m) => m.key);
    ok(JSON.stringify(asked) === JSON.stringify([k(1), k(2), k(4)]), 'only cases under 30 days or with no reply are asked, none past 90 days', JSON.stringify(asked.map((x) => x[0])));
    ok(r1.asked === 3 && r1.found === 2 && r1.skipped === '', 'two replies found', JSON.stringify(r1));
    const kept = Object.fromEntries(cases(store).map((c) => [c.c, c]));
    ok(kept['FX-000001'].r === HOSTILE.replace(/\u000a/g, '\n') && kept['FX-000001'].rd === '2026-12-09' && kept['FX-000001'].n === true,
      'a reply is kept as it came, with its day, marked new', JSON.stringify(kept['FX-000001']));
    ok(kept['FX-000004'].r === 'first, then more' && kept['FX-000004'].n === true, 'a changed reply takes the old one\'s place, new again');
    ok(!kept['FX-000002'].r && kept['FX-000003'].r === 'done', '"none" keeps nothing; a case not asked is left as it was');
    ok(Number(store.getItem('foxy.problems.asked')) >= now, 'the hour is kept');
    msgs.length = 0;
    const r2 = await W.problemReplyCheck({});
    ok(r2.skipped === 'hour' && msgs.filter((m) => m.op === 'reply').length === 0, 'within the hour: nothing asked', JSON.stringify(r2));
    store.setItem('foxy.problems.asked', JSON.stringify(now - 3599));
    ok((await W.problemReplyCheck({})).skipped === 'hour', 'still within the hour a second before it ends');
    store.setItem('foxy.problems.asked', JSON.stringify(now - 3601));
    replies[k(1)] = 'not json';
    replies[k(2)] = '{"r":5,"d":""}';
    replies[k(4)] = new Error('Tor is not running.');
    const r3 = await W.problemReplyCheck({});
    ok(r3.asked === 3 && r3.skipped === 'failed', 'an hour later it asks again; a failure ends the round', JSON.stringify(r3));
    const again = Object.fromEntries(cases(store).map((c) => [c.c, c]));
    ok(again['FX-000001'].r === kept['FX-000001'].r && !again['FX-000002'].r, 'a broken answer keeps and changes nothing');
    W.problemReplySeen('FX-000001');
    ok(cases(store).find((c) => c.c === 'FX-000001').n === false && W.problemCases().find((c) => c.c === 'FX-000001').n === false, 'opened: no longer new');
    ok(W.problemCases().find((c) => c.c === 'FX-000001').r === kept['FX-000001'].r, 'and the screen reads the reply as kept');
    const long = await (async () => {
      store.setItem('foxy.problems.asked', '0');
      replies[k(1)] = answerOf('x'.repeat(1500), '2026-12-09');
      replies[k(4)] = answerOf('first, then more', '2026-12-09');
      await W.problemReplyCheck({});
      return cases(store).find((c) => c.c === 'FX-000001').r;
    })();
    ok(long.length === 1000, 'a reply is kept to 1,000 characters', long.length);
  }

  // ---- 3: no lookup while a payment runs ----
  {
    const { W, msgs, store } = pageWith({});
    const now = Math.floor(Date.now() / 1000);
    store.setItem('foxy.problems', JSON.stringify([{ c: 'FX-00000A', t: now - DAY, k: 'a'.repeat(64) }, { c: 'FX-00000B', t: now - DAY, k: 'b'.repeat(64) }]));
    const r1 = await W.problemReplyCheck({ busy: () => true });
    ok(r1.skipped === 'busy' && msgs.filter((m) => m.op === 'reply').length === 0 && !store.getItem('foxy.problems.asked'),
      'money moving: nothing asked, and the hour not used', JSON.stringify(r1));
    let paying = false;
    const W2 = W;
    const orig = W2._scanResult;
    W2._scanResult = function (id, t, e) { paying = true; return orig.call(this, id, t, e); };   // a payment starts while the first case is asked
    const r2 = await W.problemReplyCheck({ busy: () => paying });
    W2._scanResult = orig;
    ok(r2.asked === 1 && r2.skipped === 'busy' && msgs.filter((m) => m.op === 'reply').length === 1, 'a payment started meanwhile stops it before the next case', JSON.stringify(r2));
  }

  // ---- 3 and 4: the screen ----
  const page = buildPage();
  const { w, errors } = mount(page);
  for (let t = 0; t < 100 && !w.__logic; t++) await wait(100);
  await wait(400);
  const A = w.__logic;
  if (!A) { console.log('FAIL  the app did not mount\n      ' + errors.join(' | ')); process.exit(1); }
  const initial = Object.assign({}, A.state);
  const V = () => A.renderVals();
  const settle = async () => { for (let i = 0; i < 10; i++) await wait(15); };
  const W = stubWallet();
  let list = [{ c: 'FX-AB12CD', t: 1765238400 }, { c: 'FX-7K3Q9M', t: 1765324800, r: HOSTILE, rd: '2026-12-09', n: true }];
  const checks = [];
  W.problemBuild = () => Promise.reject(new Error('not here'));
  W.problemCases = () => list.map((c) => Object.assign({}, c));
  W.problemReplySeen = (code) => { list = list.map((c) => (c.c === code ? Object.assign({}, c, { n: false }) : c)); return true; };
  W.problemReplyCheck = (o) => { checks.push(o); return Promise.resolve({ asked: 1, found: 0, skipped: '' }); };
  w.FoxyWallet = W;
  A.setState(Object.assign({}, initial, { walletLive: true, balSats: 50000, livePrice: 80000, satUsd: 80000 / 1e8,
    screen: 'home', stack: [], till: null, history: [], rp: null }));
  A._pinLocked = false;
  await settle();

  // when it asks
  const timers = [];
  const realSet = w.setTimeout;
  w.setTimeout = (f, ms) => { timers.push(ms); return realSet(f, 1); };
  A.rpReplyKick(true);
  ok(checks.length === 0 && timers[0] === 15000, 'at launch and at a return it only sets a timer: nothing is asked on the launch\'s path', JSON.stringify(timers));
  await settle();
  ok(checks.length === 1 && typeof checks[0].busy === 'function' && checks[0].busy() === false, 'once home is up and quiet, it asks, with the payment check handed over');
  A._sendRun = true;
  ok(checks[0].busy() === true && A.rpReplyReady() === false, 'a send running: busy, and not ready');
  timers.length = 0;
  A.rpReplyKick(false);
  ok(checks.length === 1 && timers[0] === 30000, 'a payment running: nothing asked, tried again later', JSON.stringify(timers));
  A._sendRun = false;
  await settle();
  ok(checks.length === 2, 'and asked once the payment is done');
  A._pinLocked = true;
  A.rpReplyKick(false); await settle();
  ok(checks.length === 2, 'behind the lock: nothing asked');
  A._pinLocked = false;
  const tor = W.privacy;
  W.privacy = () => Object.assign(tor(), { tor: 'connecting' });
  A.rpReplyKick(false); await settle();
  ok(checks.length === 2, 'Tor not up: nothing asked');
  W.privacy = tor;
  timers.length = 0;
  let n = 0;
  A._sendRun = true;
  w.setTimeout = (f, ms) => { timers.push(ms); n += 1; return n < 40 ? realSet(f, 0) : 0; };
  A.rpReplyKick(false);
  await settle(); await settle();
  ok(timers.length === A.RP_REPLY_TRIES && checks.length === 2, 'a phone never ready stops trying after ' + A.RP_REPLY_TRIES + ' tries', timers.length);
  A._sendRun = false;
  w.setTimeout = realSet;
  const keep = list;
  list = [];
  A.rpReplyKick(false); await settle();
  ok(checks.length === 2, 'no case kept: nothing asked');
  list = keep;

  // home's banner
  A.rpRepliesChanged();
  await settle();
  ok(V().rpReplyBannerShown === true && V().rpReplyBanner === 'FOXY REPLIED' && V().rpReplyBannerCode === 'FX-7K3Q9M', 'home: FOXY REPLIED and the case code');
  const banner = w.document.querySelector('[data-rp-reply-banner]');
  ok(!!banner && /FOXY REPLIED/.test(banner.textContent) && /FX-7K3Q9M/.test(banner.textContent), 'drawn on the home screen', banner ? banner.textContent : 'none');
  V().rpReplyBannerTap();
  await settle();
  ok(A.state.screen === 'reportProblem' && A.rpNow().view === 'case' && V().rpTitle === 'YOUR REPORT', 'the banner opens the case');
  ok(V().rpCaseCode === 'FX-7K3Q9M' && V().rpCaseDate === '2025-12-10' && V().rpReplyShown && V().rpReplyHead === 'FOXY REPLIED' && V().rpReplyDate === '2026-12-09',
    'with its code, its date, FOXY REPLIED and the reply\'s day');
  const shown = w.document.querySelector('[data-rp-reply]');
  ok(shown && shown.textContent === HOSTILE, 'the reply is shown as the team wrote it, every character', shown ? JSON.stringify(shown.textContent) : 'none');
  ok(shown && shown.querySelector('img, script') === null && w.document.querySelectorAll('img[src="x"]').length === 0, 'its markup is text: no element made of it');
  await wait(50);
  ok(w.__pwned === undefined, 'and nothing in it ran');
  ok(list.find((c) => c.c === 'FX-7K3Q9M').n === false, 'opened: marked read');
  ok(w.document.querySelector('[data-rp-case-code]').textContent === 'FX-7K3Q9M', 'the case code drawn');
  V().rpBack();
  await settle();
  ok(A.state.screen === 'home', 'back from a case opened on home goes home', A.state.screen);
  ok(V().rpReplyBannerShown === false, 'and the banner is gone once read');
  // from the list
  A.openReportProblem({ from: 'menu' });
  await settle();
  const rows = V().rpCases;
  ok(rows.length === 2 && rows[0].code === 'FX-7K3Q9M' && rows[0].mark === 'REPLIED' && rows[1].mark === '', 'the list says which cases have a reply', JSON.stringify(rows.map((r) => r.mark)));
  list = list.map((c) => (c.c === 'FX-7K3Q9M' ? Object.assign({}, c, { n: true }) : c));
  A.setState({ rp: Object.assign({}, A.rpNow()) });
  await settle();
  ok(V().rpCases[0].mark === 'NEW REPLY', 'and which are new');
  V().rpCases[1].open();
  await settle();
  ok(A.rpNow().view === 'case' && V().rpCaseCode === 'FX-AB12CD' && V().rpNoReplyShown && !V().rpReplyShown && /No reply yet/.test(V().rpNoReply), 'a case with no reply says so');
  V().rpBack();
  await settle();
  ok(A.state.screen === 'reportProblem' && A.rpNow().view === 'write', 'back from a case opened in the list goes back to the list');
  V().rpBack();
  await settle();
  ok(A.state.screen === 'home', 'and out');
  const s0 = process.hrtime.bigint();
  for (let i = 0; i < 200; i++) A.renderReportReplies({ sc: 'home' });
  const us = Number(process.hrtime.bigint() - s0) / 200 / 1000;
  ok(us < 200, 'home\'s banner costs little to draw: ' + us.toFixed(1) + ' µs a render');
  ok(errors.length === 0, 'no page errors', errors.slice(0, 3).join(' | '));

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL  ' + (e && e.stack || e)); process.exit(1); });

// ---- the page, as tests/report-problem.js mounts it ------------------------------------------------------------------
function buildPage() {
  const shell = JSON.parse(fs.readFileSync(path.join(ROOT, 'build', 'shell', 'page.json'), 'utf8'));
  const markup = fs.readFileSync(path.join(ROOT, 'build', 'markup.html'), 'utf8');
  const app = fs.readFileSync(path.join(ROOT, 'build', 'foxy-app.js'), 'utf8');
  const open = shell.open.replace(/data-props="([^"]*)"/, (m, v) => {
    const props = JSON.parse(v.replace(/&quot;/g, '"'));
    props.startStatic = { default: true };
    return 'data-props="' + JSON.stringify(props).replace(/"/g, '&quot;') + '"';
  });
  return markup.replace(/<script src="64b433ba-[^"]*"><\/script>/, '').replace(shell.marker, () => open + app + '</script>');
}

function mount(page) {
  const assets = JSON.parse(fs.readFileSync(path.join(ROOT, 'build', 'shell', 'manifest.json'), 'utf8'));
  const unpack = (uuid) => fs.readFileSync(path.join(ROOT, assets.find((a) => a.uuid === uuid).file), 'utf8');
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('error', (...a) => errors.push(a.map(String).join(' ').slice(0, 300)));
  vc.on('jsdomError', (e) => errors.push('jsdom: ' + String(e && e.message).slice(0, 300)));
  const dom = new JSDOM(page, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://foxy.test/index.html', virtualConsole: vc });
  const w = dom.window;
  w.matchMedia = w.matchMedia || (() => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
  w.ResizeObserver = w.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };
  w.IntersectionObserver = w.IntersectionObserver || class { observe() {} unobserve() {} disconnect() {} };
  w.HTMLCanvasElement.prototype.getContext = () => null;
  w.scrollTo = () => {};
  const run = (text) => { const s = w.document.createElement('script'); s.textContent = text; w.document.head.appendChild(s); };
  run('(function(){var n=Number.prototype.toLocaleString;Number.prototype.toLocaleString=function(l,o){return n.call(this,l===undefined?"en-US":l,o);};})();');
  run(unpack('8d4aa6b2-16cb-4c42-a6f2-d85feb8c0047'));
  run(unpack('93c76fbd-259d-463c-a60d-5ed97ad7e690'));
  const dc = w.document.querySelector('script[type="text/x-dc"]');
  run('window.__foxyComponentFactory = function (DCLogic, StreamableLogic, React) {\n' + dc.textContent
    + '\n;return (typeof Component!=="undefined"&&Component)||undefined;\n};');
  run('(function(){var f=window.__foxyComponentFactory;window.__foxyComponentFactory=function(a,b,R){'
    + 'var C=f(a,b,R);return class extends C{constructor(p){super(p);window.__logic=this;}};};})();');
  run(fs.readFileSync(path.join(ROOT, 'build', 'foxy-render.js'), 'utf8'));
  return { dom, w, errors };
}

// ---- a stand-in wallet with what the home screen and the menu read (as tests/report-problem.js) ----------------------
function stubWallet() {
  const MINT = 'https://forge.example.com';
  const W = {
    connected: true, mintUrl: MINT,
    mintHost() { return String(W.mintUrl).replace(/^https?:\/\//, ''); },
    mints: () => [MINT],
    qr: (text) => 'data:image/svg+xml;stub,' + encodeURIComponent(String(text).slice(0, 24)),
    tagsFor: () => ({}), tag() {}, backedUp: () => true,
    pinIsSet: () => false, faceLock: () => false, screenLocked: () => false, secureChoice: () => 'none',
    reason: (e) => String((e && e.message) || e),
    unitName: (u) => String(u).toUpperCase(),
    balances: () => [{ unit: 'sat', amount: 50000, mint: MINT }],
    balanceAt: () => 50000, balanceSats: () => Promise.resolve(50000), balanceOf: (u) => (u === 'usd' ? 0 : 50000),
    rate: () => Promise.resolve(80000), agreedRate: () => Promise.resolve(80000),
    transactions: () => Promise.resolve([]),
    book: () => [], remember() {},
    listen() { return () => {}; },
    privacy: () => ({ tor: 'up', progress: 100, everUp: true, unprotected: false, offline: false, network: 'wifi', orbot: 'none', vpn: false }),
    mintUnits: () => ['sat'], twoUnits: () => false, walletChoice: () => ({ hold: '' }), heldIn: () => 0, recoveringIn: () => 0,
    primeLocks: () => Promise.resolve(1), openInbox: () => Promise.reject(new Error('no inbox here')), closeInbox() {},
    watch: () => () => {}, warm: () => Promise.resolve(true), defaultRail: () => 'LIGHTNING',
    lastToken: () => ({}), clearLastToken() {}, pendingMelts: () => [], splitPending: () => null,
    stopPreview() {}, notify() {},
    share() { return true; },
    fieldLog: () => Promise.resolve([{ at: Date.now(), text: '[foxy] a line', bad: false }]),
  };
  return W;
}
