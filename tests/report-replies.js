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
 *   5  the review's fixes (REVIEW-replies.md): one case a lookup, picked at random, a random 1 to 10 minutes after an
 *      opening and only while Foxy stays in front, asked again later when the phone says a beta batch is near (M1); a
 *      case kept as pending before its send, its secret with it (L1); the fixed safety line under a reply, the
 *      collector's plain-text rule by shared vectors, and a cut that never splits an emoji (L2); rk through the rewritten
 *      checks (report-rv)
 *
 * What runs here (so tools/affected-suites.js knows): the wallet's problemReplySecret, problemReplyId, problemReplyDue,
 * problemReplyRead, problemReplyPlain, problemReplyCut, problemReplyPick, problemReplyCheck, problemCaseUpdate, problemCaseShown,
 * problemPendingTidy (PROBLEM_PENDING_S, PROBLEM_REPLY_SPACING, PROBLEM_REPLY_STRIP, PROBLEM_REPLY_ASKED,
 * PROBLEM_REPLY_EVERY_S, PROBLEM_REPLY_FRESH_S, PROBLEM_REPLY_KEPT_S, PROBLEM_REPLY_MAX, problemReplyRunning), problemReplySeen,
 * and problemBuild, problemSend, problemCheck, problemForbidden, problemCases with `rk`; the screen's rpReplyKick (rpReplyLater), rpReplyDelay, rpReplyStop, rpReplyQuiet,
 * rpReplyReady, rpRepliesChanged, rpUnseen, rpOpenCase, renderReportReplies (rpCaseShown, rpCaseCode, rpCaseDate,
 * rpReplyShown, rpReplyHead, rpReplyDate, rpReplyText, rpReplySafe, rpNoReplyShown, rpNoReply, rpReplyBannerShown, rpReplyBanner,
 * rpReplyBannerCode, rpReplyBannerTap; RP_REPLY_DELAY_MIN_MS, RP_REPLY_DELAY_MAX_MS, RP_REPLY_AGAIN_MS, RP_REPLY_SPACED_MS,
 * RP_REPLY_TRIES), rpCaseList, rpBackStep and putAway.
 * The keeper's layout (2026-12-10): MY SUPPORT REPORTS in HELP (rpMenuRows, rpOpenList, rpListShown, rpCasesNone, rpCasesEmpty),
 * each case's status (SENT, NEW REPLY, REPLIED), the count on its row and on HELP's heading when shut (rpUnseenCount), the menu
 * button's dot (menuReplyDot), and a case's WHAT WAS SENT (rpPayLine, rpSentPayShown, rpSentWords, rpSentWordsShown, rpSentNone,
 * rpSentNoneShown) from what the wallet kept at SEND (problemSentOf, problemCaseShown).
 * (Build 34, the keeper's ask: a reply reaches the phone quickly) 6: the quick asks while a screen shows a case waiting on the
 * team: the wallet's problemReplyWatch, problemWaiting, problemWaitingOne, problemReplyAsk; the screen's rpWatchSync, rpWatchKey,
 * rpWatchShown, rpWatchNext, rpWatchTick, rpWatchStop, rpWatchWait, rpWatchStep, rpWatchJitter (RP_WATCH_MS, RP_WATCH_STEP_MS,
 * RP_WATCH_JITTER_MS), from componentDidUpdate and wakeWork: every 10 s (2 s jitter) while the case, MY SUPPORT REPORTS or
 * ASK FOXY's open threads are up, 20 s after two minutes with nothing, then 30 s; stopped on leaving, put away, the lock and
 * the reply; one waiting case a lookup; the reply drawn as it lands.
 * (The review of reply-fast) One case a visit (rpWatchVisit, rpWatchCase: the case, or ASK FOXY's FOXY REPLIED case or newest
 * waiting thread, kept; never the list), one circuit a visit (rpWatchLabel; the wallet's problemReplyWatch `watch`,
 * PROBLEM_WATCH_RE), ended with the screen (rpWatchEnd, problemReplyWatchEnd, op replyEnd), not sent once the phone says so
 * (PROBLEM_REPLY_WATCH_ENDED), and no more after twenty minutes on one screen (RP_WATCH_MAX_MS).
 *
 * Run `python3 tools/pack-index.py` first: this reads build/foxy-app.js and Web/foxy-wallet.js. */
process.env.TZ = 'UTC';
const { JSDOM, VirtualConsole } = require('jsdom');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.join(__dirname, '..');
const { loadReal, noBooks, openMenuSection } = require('./harness');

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
    // (the merge: with the journal in, its entries carry their kind as "k"; the report itself has no "k", and no secret)
    ok(!('k' in ao) && a.body.indexOf(k1) < 0 && !/"phone":"iPhone17,1".*"tag"/.test(a.body), 'nothing else in the report ties it to the phone beyond its app line');
    // one case a check (M1): asked again with the hour let go until both have been asked
    for (let i = 0; i < 60 && new Set(msgs.filter((m) => m.op === 'reply').map((m) => m.key)).size < 2; i++) {
      store.setItem('foxy.problems.asked', '0');
      const one = await W.problemReplyCheck({});
      if (one.asked !== 1) { ok(false, 'each check asks one case', JSON.stringify(one)); break; }
    }
    const all = JSON.stringify(msgs);
    const lookups = msgs.filter((m) => m.action === 'problemReport' && m.op === 'reply');
    // beside the store's own envelope (foxy-store.js `post`: w, wg, dl, numbers only)
    // (Build 34) and its case code, for the phone to hold a signed message of the team's to that case (never sent: HelpTeam.swift)
    ok(lookups.length >= 2 && lookups.every((m) => Object.keys(m).filter((x) => !['w', 'wg', 'dl'].includes(x) || typeof m[x] !== 'number').sort().join() === 'action,case,id,key,op'
      && /^FX-[0-9A-HJKMNP-TV-Z]{6}$/.test(m.case)),
      'a lookup holds its case\'s secret and code, and nothing else', JSON.stringify(lookups.map((m) => Object.keys(m))));
    const where = (k) => msgs.filter((m) => JSON.stringify(m).indexOf(k) >= 0);
    ok(where(k1).length >= 1 && where(k1).every((m) => m.op === 'reply' && m.key === k1), 'the first secret went to its own lookup only', all.length);
    ok(where(k2).length >= 1 && where(k2).every((m) => m.op === 'reply' && m.key === k2), 'the second too');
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
    // one case a check, picked at random among those due (M1): over many checks, each due case and no other
    const seen = {};
    let each = true;
    for (let i = 0; i < 60; i++) {
      msgs.length = 0;
      store.setItem('foxy.problems.asked', '0');
      const r = await W.problemReplyCheck({});
      const keys = msgs.filter((m) => m.op === 'reply').map((m) => m.key);
      if (r.asked !== 1 || keys.length !== 1) each = false;
      keys.forEach((x) => { seen[x[0]] = (seen[x[0]] || 0) + 1; });
    }
    ok(each, 'each check asks exactly one case (M1: never all of a phone\'s cases together)');
    ok(JSON.stringify(Object.keys(seen).sort()) === JSON.stringify(['1', '2', '4']) && Object.values(seen).every((n) => n >= 8),
      'picked at random among the cases under 30 days or with no reply, none past 90 days', JSON.stringify(seen));
    const kept = Object.fromEntries(cases(store).map((c) => [c.c, c]));
    ok(kept['FX-000001'].r === HOSTILE.replace(/\u000a/g, '\n') && kept['FX-000001'].rd === '2026-12-09' && typeof kept['FX-000001'].n === 'boolean',
      'a reply is kept as it came, with its day', JSON.stringify(kept['FX-000001']));
    ok(kept['FX-000004'].r === 'first, then more', 'a changed reply takes the old one\'s place');
    ok(!kept['FX-000002'].r && kept['FX-000003'].r === 'done', '"none" keeps nothing; a case not asked is left as it was');
    // a fresh reply is new
    store.setItem('foxy.problems', JSON.stringify([{ c: 'FX-000007', t: now - DAY, k: k(7) }]));
    replies[k(7)] = answerOf('fresh', '2026-12-10');
    store.setItem('foxy.problems.asked', '0');
    const f = await W.problemReplyCheck({});
    ok(f.asked === 1 && f.found === 1 && cases(store)[0].n === true, 'a reply found is marked new', JSON.stringify(f));
    ok(Number(store.getItem('foxy.problems.asked')) >= now, 'the hour is kept');
    msgs.length = 0;
    const r2 = await W.problemReplyCheck({});
    ok(r2.skipped === 'hour' && msgs.filter((m) => m.op === 'reply').length === 0, 'within the hour: nothing asked', JSON.stringify(r2));
    const now2 = Math.floor(Date.now() / 1000);
    store.setItem('foxy.problems.asked', JSON.stringify(now2 - 3598));
    ok((await W.problemReplyCheck({})).skipped === 'hour', 'still within the hour two seconds before it ends');
    store.setItem('foxy.problems.asked', JSON.stringify(now2 - 3601));
    replies[k(7)] = new Error('Tor is not running.');
    const r3 = await W.problemReplyCheck({});
    ok(r3.asked === 1 && r3.skipped === 'failed' && Number(store.getItem('foxy.problems.asked')) >= now2, 'an hour later it asks again; a failure uses the hour', JSON.stringify(r3));
    // the phone says a beta batch is near (M1, ProblemReports.swift OnionSpacing): not now, and the hour not used
    store.setItem('foxy.problems.asked', JSON.stringify(now - 7200));
    replies[k(7)] = new Error('Not now: asked again later.');
    const sp = await W.problemReplyCheck({});
    ok(sp.skipped === 'spacing' && sp.asked === 0 && Number(store.getItem('foxy.problems.asked')) === now - 7200,
      'a beta batch near: "spacing", and the hour is given back', JSON.stringify(sp) + ' ' + store.getItem('foxy.problems.asked'));
    replies[k(7)] = 'not json';
    store.setItem('foxy.problems.asked', '0');
    await W.problemReplyCheck({});
    replies[k(7)] = '{"r":5,"d":""}';
    store.setItem('foxy.problems.asked', '0');
    await W.problemReplyCheck({});
    ok(cases(store)[0].r === 'fresh', 'a broken answer keeps and changes nothing');
    W.problemReplySeen('FX-000007');
    ok(cases(store)[0].n === false && W.problemCases()[0].n === false, 'opened: no longer new');
    ok(W.problemCases()[0].r === 'fresh', 'and the screen reads the reply as kept');
    const asReply = async (text) => {
      store.setItem('foxy.problems.asked', '0');
      replies[k(7)] = answerOf(text, '2026-12-09');
      await W.problemReplyCheck({});
      return cases(store)[0].r;
    };
    ok((await asReply('x'.repeat(1500))).length === 1000, 'a reply is kept to 1,000 characters');
    // L2: cut as a person counts characters, never inside an emoji
    const fam = '\u{1F468}\u200d\u{1F469}\u200d\u{1F467}';
    const cut = await asReply('x'.repeat(999) + fam + fam);
    const segs = Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(cut), (x) => x.segment);
    ok(segs.length === 1000 && segs[999] === fam && cut === 'x'.repeat(999) + fam, 'a long reply is cut at 1,000 characters as a person counts them, its last emoji whole', segs.length + ' ' + JSON.stringify(segs[segs.length - 1]));
    const acc = 'e\u0301'.repeat(1000);
    ok((await asReply(acc)) === acc, '1,000 accented letters of two code points each are kept whole');
    // L2: the collector's own plain-text rule, by the shared vectors (FoxyBeta server/test/fixtures/reply-plain-vectors.json)
    const PV = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'reply-plain-vectors.json'), 'utf8'));
    const bad = PV.filter((v) => W.problemReplyPlain(v.in) !== v.out);
    ok(PV.length >= 12 && bad.length === 0, 'the shared plain-text vectors: the phone strips what the collector strips', bad.map((v) => v.name).join('; '));
    ok((await asReply('pay \u202e000,05\u202c now\u200e\u200b')) === 'pay 000,05 now', 'a reply\'s overrides and invisible marks are gone when kept');
  }

  // ---- 3: no lookup while a payment runs ----
  {
    const { W, msgs, store } = pageWith({});
    const now = Math.floor(Date.now() / 1000);
    store.setItem('foxy.problems', JSON.stringify([{ c: 'FX-00000A', t: now - DAY, k: 'a'.repeat(64) }, { c: 'FX-00000B', t: now - DAY, k: 'b'.repeat(64) }]));
    const r1 = await W.problemReplyCheck({ busy: () => true });
    ok(r1.skipped === 'busy' && msgs.filter((m) => m.op === 'reply').length === 0 && !store.getItem('foxy.problems.asked'),
      'money moving: nothing asked, and the hour not used', JSON.stringify(r1));
    const r2 = await W.problemReplyCheck({ busy: () => false });
    ok(r2.asked === 1 && msgs.filter((m) => m.op === 'reply').length === 1, 'quiet: one case asked', JSON.stringify(r2));
  }

  // ---- 6 (Build 34, the keeper's ask): the quick lookup of the case a screen shows, while it waits on the team ----
  {
    const replies = {};
    const { W, msgs, store } = pageWith(replies);
    const now = Math.floor(Date.now() / 1000);
    const k = (n) => String(n).repeat(64).slice(0, 64);
    store.setItem('foxy.problems', JSON.stringify([
      { c: 'FX-00000C', t: now - DAY, k: k(1) },                                   // no reply, no thread: waits
      { c: 'FX-00000D', t: now - DAY, k: k(2), r: 'done', rd: '2026-12-09' },      // replied, no thread: does not wait
      { c: 'FX-00000E', t: now - DAY, k: k(3) },                                   // its thread: the person's line last: waits
      { c: 'FX-00000F', t: now - DAY, k: k(4) },                                   // its thread closed: does not wait
      { c: 'FX-00000G', t: now - 91 * DAY, k: k(5) },                              // past 90 days: does not wait
    ]));
    W.helpThreadOpen('FX-00000E', 'money', [{ w: 'you', x: 'it never came' }]);
    W.helpThreadOpen('FX-00000F', 'money', [{ w: 'you', x: 'it never came' }]);
    const help = JSON.parse(store.getItem('foxy.help'));
    help.th.forEach((th) => { if (th.c === 'FX-00000F') { th.st = 'closed'; th.cd = now - 10; } });
    store.setItem('foxy.help', JSON.stringify(help));
    const all = ['FX-00000C', 'FX-00000D', 'FX-00000E', 'FX-00000F', 'FX-00000G', 'not a code'];
    ok(JSON.stringify(W.problemWaiting(all)) === JSON.stringify(['FX-00000C', 'FX-00000E']),
      'waiting on the team: no reply yet, or its open thread\'s last line not the team\'s; never a closed or replied case or one past 90 days',
      JSON.stringify(W.problemWaiting(all)));
    ok(JSON.stringify(W.problemWaiting(['FX-00000C'])) === '["FX-00000C"]' && W.problemWaiting([]).length === 0, 'only the codes the screen shows');
    // (review M2) a screen's lookup names its visit (16 hex: one circuit for the visit); with none it is no screen's
    const WL = '0123456789abcdef';
    const WL2 = 'fedcba9876543210';
    msgs.length = 0;
    ok((await W.problemReplyWatch('FX-00000E', {})).skipped === 'none' && (await W.problemReplyWatch('FX-00000E', { watch: 'NOT-HEX-AT-ALL!!' })).skipped === 'none'
      && msgs.filter((m) => m.op === 'reply').length === 0, 'a lookup with no visit name, or one of another shape: nothing asked');
    // the hour of the opening's lookup does not hold the screen's lookup back, and only the case shown is asked
    store.setItem('foxy.problems.asked', JSON.stringify(now));
    msgs.length = 0;
    const r1 = await W.problemReplyWatch('FX-00000E', { watch: WL });
    const sent = msgs.filter((m) => m.op === 'reply');
    ok(r1.asked === 1 && sent.length === 1 && sent[0].key === k(3) && sent[0].case === 'FX-00000E',
      'the case on the screen is asked, within the hour of another lookup', JSON.stringify(r1));
    // (beside the bridge's own envelope: action, id and its wait fields)
    const own = Object.keys(sent[0]).filter((x) => !['action', 'id', 'w', 'wg', 'dl'].includes(x)).sort().join(',');
    ok(own === 'case,key,op,watch' && sent[0].watch === WL, 'to the phone: the secret, the case and the visit\'s name (its one circuit), nothing more', own);
    const r2 = await W.problemReplyWatch('FX-00000E', { watch: WL });
    ok(r2.asked === 1 && msgs.filter((m) => m.op === 'reply').length === 2, 'and again at the next step: nothing holds it to the hour');
    ok(Number(store.getItem('foxy.problems.asked')) >= now, 'the hour is marked, so the opening\'s lookup of a random case does not come beside it');
    msgs.length = 0;
    ok((await W.problemReplyWatch('FX-00000D', { watch: WL })).skipped === 'none' && (await W.problemReplyWatch('FX-00000F', { watch: WL })).skipped === 'none'
      && (await W.problemReplyWatch('FX-00000G', { watch: WL })).skipped === 'none' && (await W.problemReplyWatch('FX-ZZZZZZ', { watch: WL })).skipped === 'none'
      && msgs.filter((m) => m.op === 'reply').length === 0, 'a case not waiting on the team: nothing asked');
    ok((await W.problemReplyWatch('FX-00000C', { busy: () => true, watch: WL })).skipped === 'busy' && msgs.filter((m) => m.op === 'reply').length === 0,
      'money moving: nothing asked');
    // one lookup at a time
    const a = W.problemReplyWatch('FX-00000C', { watch: WL2 });
    const b = await W.problemReplyWatch('FX-00000E', { watch: WL });
    await a;
    ok(b.skipped === 'running' && msgs.filter((m) => m.op === 'reply').length === 1, 'one lookup out at a time', JSON.stringify(b));
    // a beta batch near (OnionSpacing): the phone said not now; nothing went, and the hour given back
    store.setItem('foxy.problems.asked', JSON.stringify(now - 7200));
    replies[k(1)] = new Error('Not now: asked again later.');
    const sp = await W.problemReplyWatch('FX-00000C', { watch: WL2 });
    ok(sp.skipped === 'spacing' && Number(store.getItem('foxy.problems.asked')) === now - 7200, 'a beta batch near: not now, the hour given back', JSON.stringify(sp));
    // (review M2, LOW-4) the phone did not send it (the screen went, money began to move): nothing went, the hour given back
    replies[k(1)] = new Error("Not sent: the screen's watch stopped.");
    store.setItem('foxy.problems.asked', JSON.stringify(now - 7200));
    const en = await W.problemReplyWatch('FX-00000C', { watch: WL2 });
    ok(en.skipped === 'ended' && Number(store.getItem('foxy.problems.asked')) === now - 7200, 'not sent by the phone: "ended", the hour given back', JSON.stringify(en));
    // the watch's end goes to the phone with its name, and nothing else
    msgs.length = 0;
    W.problemReplyWatchEnd(WL2);
    W.problemReplyWatchEnd('nope');
    await wait(5);
    const ends = msgs.filter((m) => m.op === 'replyEnd');
    ok(ends.length === 1 && ends[0].watch === WL2 && Object.keys(ends[0]).filter((x) => !['action', 'id', 'w', 'wg', 'dl'].includes(x)).sort().join(',') === 'op,watch',
      'the screen gone: the phone is told to end that visit\'s watch, by its name alone', JSON.stringify(ends));
    // the reply lands: kept, new, and the case no longer waits
    replies[k(1)] = answerOf('We found it.', '2026-12-11');
    const f = await W.problemReplyWatch('FX-00000C', { watch: WL2 });
    const kc = cases(store).find((c) => c.c === 'FX-00000C');
    ok(f.found === 1 && kc.r === 'We found it.' && kc.n === true, 'a reply found is kept and marked new', JSON.stringify(f));
    ok(JSON.stringify(W.problemWaiting(all)) === '["FX-00000E"]', 'and that case waits no more: its asks stop');
    // the team's line last in a thread: not waiting; its request answered: waiting again
    const h2 = JSON.parse(store.getItem('foxy.help'));
    h2.th.forEach((th) => { if (th.c === 'FX-00000E') th.l.push({ t: now, w: 'team', x: 'May we see the payment?', sg: true, n: 1, q: { id: 'abcd', f: ['basics'], s: 'asked' } }); });
    store.setItem('foxy.help', JSON.stringify(h2));
    ok(W.problemWaiting(['FX-00000E']).length === 0, 'the team asked something: the person\'s turn, nothing asked');
    h2.th.forEach((th) => { if (th.c === 'FX-00000E') th.l[th.l.length - 1].q.s = 'sent'; });
    store.setItem('foxy.help', JSON.stringify(h2));
    ok(W.problemWaiting(['FX-00000E']).length === 1, 'the person answered it: the team\'s turn again');
  }

  // ---- 5 (L1): a case kept, pending, before its send ----
  {
    let answer = '204';
    const msgs = [];
    const ctx = loadReal({
      bridge: (w, m) => {
        msgs.push(m);
        if (m.action !== 'problemReport') return;
        setTimeout(() => {
          if (m.op === 'info') w.FoxyWallet._scanResult(m.id, '{}', null);
          else if (m.op === 'send') {
            // what the phone holds at the moment the report goes
            msgs.push({ heldAtSend: w.localStorage.getItem('foxy.problems') });
            if (answer instanceof Error) w.FoxyWallet._scanResult(m.id, null, answer.message);
            else w.FoxyWallet._scanResult(m.id, answer, null);
          } else if (m.op === 'reply') w.FoxyWallet._scanResult(m.id, answerOf('we have it', '2026-12-10'), null);
        }, 0);
      },
    });
    noBooks(ctx, 'no money here');
    const W = ctx.W;
    const store = ctx.storage;
    const b = await W.problemBuild({ text: 'pending first' });
    const code = b.code;
    answer = new Error('The wait ended.');
    let failed = false;
    try { await W.problemSend(b.body); } catch (e) { failed = true; }
    const held = JSON.parse(msgs.find((m) => m.heldAtSend).heldAtSend || '[]');
    ok(held.length === 1 && held[0].c === code && /^[0-9a-f]{64}$/.test(held[0].k) && held[0].p === 1,
      'the case and its secret are kept before the report goes, as pending', JSON.stringify(held.map((c) => Object.keys(c))));
    const sec = held[0].k;
    ok(failed && cases(store).length === 1 && cases(store)[0].p === 1 && cases(store)[0].k === sec, 'no answer: it stays pending, its secret with it');
    ok(W.problemCases().length === 0, 'a pending case is not in the list');
    // its lookup still goes: a reply shows the collector took it
    store.setItem('foxy.problems.asked', '0');
    const look = await W.problemReplyCheck({});
    ok(look.found === 1 && !cases(store)[0].p && W.problemCases().length === 1 && W.problemCases()[0].r === 'we have it',
      'a reply to a pending case: the collector took it, and the case shows with its reply', JSON.stringify(cases(store)[0]));
    // sent again (the same text) and taken: the same case and secret
    const b2 = await W.problemBuild({ text: 'pending second' });
    answer = new Error('The wait ended.');
    try { await W.problemSend(b2.body); } catch (e) { void e; }
    answer = '204';
    await W.problemSend(b2.body);
    const two = cases(store).find((c) => c.c === b2.code);
    ok(two && !two.p && sha('foxy-reply-1:' + two.k) === JSON.parse(b2.body).rk && cases(store).length === 2,
      'sent again and taken: one case, shown, with the secret its report\'s rk was made from', JSON.stringify(cases(store).map((c) => c.c + (c.p ? ' p' : ''))));
    // (the keeper's layout, 2026-12-10) MY SUPPORT REPORTS shows what was sent: the person's words as they went, never the secret
    const shownTwo = W.problemCases().find((c) => c.c === b2.code);
    ok(shownTwo && shownTwo.w === 'pending second' && two.w === 'pending second' && !('k' in shownTwo) && !('pay' in shownTwo),
      'a case keeps the words that were sent, shown without its secret; no payment, none shown', JSON.stringify(shownTwo));
    // a payment's date, direction and amount, read back from the text that was sent
    store.setItem('foxy.cashu.log', JSON.stringify([{ hash: 'paid-1', dir: 'out', sats: 2100, unit: 'sat', at: 1765238400000, mint: 'https://mint.example.com', state: 'success', settled: true }]));
    const b2p = await W.problemBuild({ text: '', historyRowId: 'paid-1' });
    const sentPay = JSON.parse(b2p.body).payment;
    answer = '204';
    await W.problemSend(b2p.body);
    const shownPay = W.problemCases().find((c) => c.c === b2p.code);
    ok(sentPay && sentPay.amt === 2100 && shownPay && !('w' in shownPay) && shownPay.pay && shownPay.pay.amt === 2100 && shownPay.pay.dir === 'out'
      && shownPay.pay.t === 1765238400 && shownPay.pay.u === 'sat' && Object.keys(shownPay.pay).length === 4,
      'no words: none kept; a payment sent: its date, direction and amount kept as they went', JSON.stringify(shownPay) + ' / ' + JSON.stringify(sentPay));
    store.setItem('foxy.problems', JSON.stringify(cases(store).filter((c) => c.c !== b2p.code)));
    // a clear no: nothing kept
    const b3 = await W.problemBuild({ text: 'refused' });
    answer = '400';
    let no = false;
    try { await W.problemSend(b3.body); } catch (e) { no = true; }
    ok(no && !cases(store).some((c) => c.c === b3.code), 'the collector\'s no: the pending case is dropped');
    // a pending case a day old is dropped
    const b4 = await W.problemBuild({ text: 'old' });
    answer = new Error('No Tor.');
    try { await W.problemSend(b4.body); } catch (e) { void e; }
    const l = cases(store).map((c) => (c.c === b4.code ? Object.assign({}, c, { t: c.t - 86401 }) : c));
    store.setItem('foxy.problems', JSON.stringify(l));
    store.setItem('foxy.problems.asked', '0');
    await W.problemReplyCheck({});
    ok(!cases(store).some((c) => c.c === b4.code) && cases(store).length === 2, 'a pending case a day old is dropped; the others stay');
    // report-rv's checks leave rk as made: a 64-hex text (dropped as maybe a key) and recovery-word-like words around it
    const b5 = await W.problemBuild({ text: 'my key is ' + 'c'.repeat(32) + ' ' + 'd'.repeat(32), answers: { q1: 'e'.repeat(64) } });
    const o5 = JSON.parse(b5.body);
    ok(/^[0-9a-f]{64}$/.test(o5.rk) && W.problemCheck(b5.body) === '' && o5.text === '' && o5.notes.includes('pasted.hex'),
      'rk survives the cleaning, the 64-hex rule and both checks', JSON.stringify({ rk: o5.rk, text: o5.text, notes: o5.notes }));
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
  let list = [{ c: 'FX-AB12CD', t: 1765238400 }, { c: 'FX-7K3Q9M', t: 1765324800, r: HOSTILE, rd: '2026-12-09', n: true,
    w: 'the payment <b>never</b> came', pay: { t: 1765238400, dir: 'out', amt: 2100, u: 'sat' } }];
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

  // when it asks (M1): once per opening, a random 1 to 10 minutes after it, never on the launch's path
  const timers = [];
  const realSet = w.setTimeout;
  w.setTimeout = (f, ms) => { timers.push(ms); return realSet(f, 1); };
  ok(A.RP_REPLY_DELAY_MIN_MS === 60000 && A.RP_REPLY_DELAY_MAX_MS === 600000 && A.RP_REPLY_FIRST_MS === undefined, 'the wait is 1 to 10 minutes, nothing at 15 s');
  const delays = Array.from({ length: 400 }, () => A.rpReplyDelay());
  ok(delays.every((d) => d >= 60000 && d <= 600000) && delays.some((d) => d < 120000) && delays.some((d) => d > 540000)
    && new Set(delays).size > 390, 'the wait is random across the whole range', Math.min(...delays) + '..' + Math.max(...delays));
  A.rpReplyKick(true);
  ok(checks.length === 0 && timers.length === 1 && timers[0] >= 60000 && timers[0] <= 600000,
    'at launch and at a return it only sets the wait: nothing is asked on the launch\'s path', JSON.stringify(timers));
  await settle();
  ok(checks.length === 1 && typeof checks[0].busy === 'function' && checks[0].busy() === false, 'once the wait is over, home up and quiet, it asks, with the payment check handed over');
  A.rpReplyKick(false); await settle();
  ok(checks.length === 1, 'one lookup per opening: asked again in the same visit, nothing');
  // a new opening; put away before the wait ends: nothing asked
  timers.length = 0;
  const parked = [];
  w.setTimeout = (f, ms) => { timers.push(ms); parked.push(f); return 0; };
  A.rpReplyKick(true);
  let stopped = 0;
  const realStop = A.rpReplyStop.bind(A);
  A.rpReplyStop = () => { stopped += 1; realStop(); };
  try { A.putAway(true); } catch (e) { void e; }
  A.putAway(false);
  A.rpReplyStop = realStop;
  parked.forEach((f) => f());
  await settle();
  ok(stopped === 1 && checks.length === 1, 'Foxy put away before the wait ended: this opening asks nothing', stopped + ' ' + checks.length);
  w.setTimeout = (f, ms) => { timers.push(ms); return realSet(f, 1); };
  // a payment running when the wait ends
  timers.length = 0;
  A._sendRun = true;
  A.rpReplyKick(true);
  await wait(4);
  ok(checks.length === 1 && A.rpReplyReady() === false && timers.includes(30000), 'a payment running: nothing asked, tried again later in the same visit', JSON.stringify(timers));
  A._sendRun = false;
  await settle();
  ok(checks.length === 2 && checks[1].busy() === false, 'and asked once the payment is done');
  A._sendRun = true;
  ok(checks[1].busy() === true, 'a send running: busy');
  A._sendRun = false;
  // the phone says a beta batch is near: asked again 150 s on, in the same visit
  W.problemReplyCheck = (o) => { checks.push(o); return Promise.resolve(checks.length === 3 ? { asked: 0, found: 0, skipped: 'spacing' } : { asked: 1, found: 0, skipped: '' }); };
  timers.length = 0;
  A.rpReplyKick(true);
  await settle(); await settle();
  ok(checks.length === 4 && timers.includes(A.RP_REPLY_SPACED_MS) && A.RP_REPLY_SPACED_MS === 150000, 'a beta batch near: asked again 150 s on', JSON.stringify(timers) + ' ' + checks.length);
  W.problemReplyCheck = (o) => { checks.push(o); return Promise.resolve({ asked: 1, found: 0, skipped: '' }); };
  const before = checks.length;
  A._pinLocked = true;
  A.rpReplyKick(true); await settle();
  ok(checks.length === before, 'behind the lock: nothing asked');
  A._pinLocked = false;
  const tor = W.privacy;
  W.privacy = () => Object.assign(tor(), { tor: 'connecting' });
  A.rpReplyKick(true); await settle();
  ok(checks.length === before, 'Tor not up: nothing asked');
  W.privacy = tor;
  timers.length = 0;
  let n = 0;
  A._sendRun = true;
  w.setTimeout = (f, ms) => { timers.push(ms); n += 1; return n < 40 ? realSet(f, 0) : 0; };
  A.rpReplyKick(true);
  await settle(); await settle();
  ok(timers.length === A.RP_REPLY_TRIES + 1 && checks.length === before, 'a phone never ready stops trying after ' + A.RP_REPLY_TRIES + ' tries', timers.length);
  A._sendRun = false;
  w.setTimeout = realSet;
  const keep = list;
  list = [];
  const n0 = checks.length;
  w.setTimeout = (f, ms) => realSet(f, 1);
  A.rpReplyKick(true); await settle();
  w.setTimeout = realSet;
  ok(checks.length === n0, 'no case kept: nothing asked');
  list = keep;

  // ---- 6 (Build 34, the keeper's ask): the quick asks while a screen shows a case waiting on the team ----
  {
    const realSet6 = w.setTimeout;
    const realClear6 = w.clearTimeout;
    const realNow = w.Date.now;
    let T = realNow.call(w.Date);
    w.Date.now = () => T;
    let ids = 0;
    const parked = new Map();
    w.setTimeout = (f, ms) => { ids += 1; parked.set(ids, { f, ms: ms || 0 }); return ids; };
    w.clearTimeout = (id) => { parked.delete(id); };
    // every timer but the watch's runs (a render's own); the watch's is fired by the test, its wait read first
    const others = async () => {
      for (let round = 0; round < 6; round++) {
        const run = [...parked.entries()].filter(([id]) => id !== A._rwT);
        run.forEach(([id, t]) => { parked.delete(id); try { t.f(); } catch (e) { void e; } });
        await new Promise((r) => realSet6(r, 5));
      }
    };
    const watchMs = () => (A._rwT && parked.has(A._rwT) ? parked.get(A._rwT).ms : null);
    const fire = async () => {
      const t = A._rwT && parked.get(A._rwT);
      if (!t) return false;
      parked.delete(A._rwT);
      T += t.ms;
      t.f();
      await others();
      return true;
    };
    const keep6 = { problemReplySeen: W.problemReplySeen, problemCases: W.problemCases };
    const SHOWN = 'FX-AB12CD';
    let wl = [{ c: SHOWN, t: 1765238400 }, { c: 'FX-7K3Q9M', t: 1765324800, r: 'old words', rd: '2026-12-09' }, { c: 'FX-9P2M4T', t: 1765324800 }];
    W.problemCases = () => wl.map((c) => Object.assign({}, c));
    const asked = [];
    const waitedFor = [];
    let answer = () => ({ asked: 1, found: 0, skipped: '' });
    W.problemWaiting = (codes) => { waitedFor.push(codes.slice()); return codes.filter((c, i) => codes.indexOf(c) === i && wl.some((x) => x.c === c && !x.r)); };
    W.problemReplyWatch = (code, o) => { asked.push({ code, at: T, busy: o && o.busy, watch: o && o.watch }); return Promise.resolve(answer(code)); };
    const ends = [];
    W.problemReplyWatchEnd = (label) => { ends.push({ label, at: T }); };
    const seenCalls = [];
    W.problemReplySeen = (code) => { seenCalls.push(code); wl = wl.map((c) => (c.c === code ? Object.assign({}, c, { n: false }) : c)); return true; };
    A.setState({ screen: 'home', stack: [], rp: null, hc: null });
    await others();
    ok(!A._rwT && asked.length === 0, 'home up: no quick asks (nothing new while the person is not looking at a case)');

    // the case opened: asked at once (a small random wait), then every 10 s (with up to 2 s more)
    A.setState({ screen: 'reportProblem', stack: ['home'], rp: Object.assign({}, A.rpNow(), { view: 'case', caseCode: SHOWN, caseFromList: false }) });
    await others();
    const first = watchMs();
    ok(first !== null && first >= 0 && first <= A.RP_WATCH_JITTER_MS && A.RP_WATCH_JITTER_MS === 2000, 'the case up: the first ask at once (under 2 s)', String(first));
    await fire();
    ok(asked.length === 1 && asked[0].code === SHOWN && typeof asked[0].busy === 'function' && asked[0].busy() === false,
      'it asks about the case on the screen, with the payment check handed over', JSON.stringify(asked.map((x) => x.code)));
    const gaps = [];
    for (let i = 0; i < 10; i++) { gaps.push(watchMs()); await fire(); }
    ok(gaps.every((g) => g >= 10000 && g <= 12000) && new Set(gaps).size > 1 && asked.length === 11,
      'then every 10 s, a small random wait added (10 to 12 s)', JSON.stringify(gaps));
    // after two minutes with nothing: 20 s; after four, 30 s, and never longer
    const later = [];
    for (let i = 0; i < 30; i++) { later.push({ since: T - asked[0].at, ms: watchMs() }); await fire(); }
    const at = (lo, hi) => later.filter((x) => x.since >= lo && x.since < hi).map((x) => x.ms);
    ok(at(122000, 240000).length > 0 && at(122000, 238000).every((ms) => ms >= 20000 && ms <= 22000), 'after two minutes with nothing, every 20 s', JSON.stringify(at(122000, 240000)));
    ok(at(244000, 1e9).length > 0 && at(244000, 1e9).every((ms) => ms >= 30000 && ms <= 32000), 'then every 30 s, no slower', JSON.stringify(at(244000, 1e9)));

    // (review M2) one circuit for the visit: every lookup names the same 16 hex; measured over the first 10 minutes
    const visit1 = asked.filter((x) => x.at - asked[0].at < 600000);
    const labels1 = new Set(visit1.map((x) => x.watch));
    ok(labels1.size === 1 && /^[0-9a-f]{16}$/.test([...labels1][0]), 'a 10-minute watch: ' + visit1.length
      + ' lookups on 1 circuit (before this fix: ' + visit1.length + ' circuits, one a lookup)', JSON.stringify([...labels1]));
    console.log('      measured: a 10-minute watch of one case made ' + visit1.length + ' lookups; circuits opened before the fix '
      + visit1.length + ', after it ' + labels1.size);
    const label1 = [...labels1][0];
    // put away: no more asks, and a timer already set does nothing; back in front: asks again
    const stale = A._rwT && parked.get(A._rwT);
    const n0 = asked.length;
    A.putAway(true);
    ok(!A._rwT && !parked.has(stale ? -1 : 0), 'put away: the watch stops at once');
    ok(ends.length === 1 && ends[0].label === label1, 'and its circuit is let go (the lookup in flight stopped, its circuits closed)', JSON.stringify(ends));
    if (stale) { stale.f(); await others(); }
    T += 60000;
    await others();
    ok(asked.length === n0, 'nothing asked while Foxy is away, even by a timer set before', String(asked.length - n0));
    A.putAway(false);
    A.rpWatchSync();
    await others();
    ok(watchMs() !== null && watchMs() <= A.RP_WATCH_JITTER_MS, 'back in front, the case still up: asked again at once, the step from 10 s again');
    await fire();
    ok(asked.length === n0 + 1 && watchMs() >= 10000 && watchMs() <= 12000, 'and every 10 s again');
    ok(asked[asked.length - 1].watch !== label1 && /^[0-9a-f]{16}$/.test(asked[asked.length - 1].watch), 'a new visit, a new circuit');
    // the return's own work starts it too (15-paid-wake-keyboard.js `wakeWork`)
    ok(/rpWatchSync\(\)/.test(A.wakeWork.toString()), 'a return asks the watch again');

    // money moving, Tor down, the lock: nothing asked at that step; the watch waits for the next
    A._sendRun = true;
    const n1 = asked.length;
    await fire();
    ok(asked.length === n1 && watchMs() >= 10000, 'a payment running: nothing asked, tried at the next step');
    A._sendRun = false;
    const tor6 = W.privacy;
    W.privacy = () => Object.assign(tor6(), { tor: 'connecting' });
    await fire();
    ok(asked.length === n1 && watchMs() >= 10000, 'Tor not up: nothing asked, tried at the next step');
    W.privacy = tor6;
    // the phone says a beta batch is near: it did not ask; the next step asks again, never sooner
    answer = () => ({ asked: 0, found: 0, skipped: 'spacing' });
    await fire();
    ok(asked.length === n1 + 1 && watchMs() >= 10000 && watchMs() <= 12000, 'a beta batch near (the phone said not now): asked again at the next step, no sooner', String(watchMs()));
    answer = () => ({ asked: 1, found: 0, skipped: '' });

    // the screen left: no more asks
    V().rpBack();
    await others();
    const n2 = asked.length;
    ok(A.state.screen !== 'reportProblem' && !A._rwT, 'the case left: the watch stops');
    ok(ends.length >= 2 && ends[ends.length - 1].label === asked[n2 - 1].watch, 'and its circuit is let go at once, before anything else can start');
    T += 120000;
    await others();
    ok(asked.length === n2, 'and nothing more is asked');

    // the reply lands while the case is up: shown at once, marked read, and the asks stop
    A.setState({ screen: 'reportProblem', stack: ['home'], rp: Object.assign({}, A.rpNow(), { view: 'case', caseCode: SHOWN, caseFromList: false }) });
    await others();
    ok(V().rpNoReplyShown === true && V().rpReplyShown === false, 'no reply yet on the case');
    answer = (code) => { wl = wl.map((c) => (c.c === code ? Object.assign({}, c, { r: 'We found your payment.', rd: '2026-12-11', n: true }) : c)); return { asked: 1, found: 1, skipped: '' }; };
    await fire();
    ok(V().rpReplyShown === true && V().rpReplyText === 'We found your payment.' && V().rpNoReplyShown === false, 'the reply is drawn as it lands', V().rpReplyText);
    const drawn = w.document.body.textContent;
    ok(/We found your payment\./.test(drawn), 'on the screen itself');
    ok(seenCalls.includes(SHOWN), 'marked read: the person is looking at it');
    const n3 = asked.length;
    for (let i = 0; i < 3; i++) await fire();
    T += 120000;
    await others();
    ok(asked.length === n3 && !watchMs(), 'the reply in: no more asks', String(asked.length - n3));
    answer = () => ({ asked: 1, found: 0, skipped: '' });

    // (review M1) MY SUPPORT REPORTS shows several cases: no quick asks there (the hourly lookup), never several in one stream
    wl = [{ c: SHOWN, t: 1765238400 }, { c: 'FX-7K3Q9M', t: 1765324800, r: 'old words', rd: '2026-12-09' }, { c: 'FX-9P2M4T', t: 1765324800 }];
    A.setState({ rp: Object.assign({}, A.rpNow(), { view: 'list', caseCode: '' }) });
    await others();
    const n4 = asked.length;
    for (let i = 0; i < 5; i++) await fire();
    T += 600000;
    await others();
    ok(asked.length === n4 && !A._rwT, 'the list up, two cases waiting: nothing asked quickly', String(asked.length - n4));
    V().rpBack && V().rpBack();
    A.setState({ screen: 'home', stack: [], rp: null });
    await others();
    ok(!A._rwT, 'home again: stopped');

    // (review LOW-1) twenty minutes on one case: no more quick asks this visit, its circuit let go
    A.setState({ screen: 'reportProblem', stack: ['home'], rp: Object.assign({}, A.rpNow(), { view: 'case', caseCode: SHOWN, caseFromList: false }) });
    await others();
    const n6 = asked.length;
    const visitAt = T;
    let guard = 0;
    while (A._rwT && guard < 200) { await fire(); guard += 1; }
    const lastAsk = asked[asked.length - 1];
    ok(asked.length > n6 + 40 && lastAsk.at - visitAt < A.RP_WATCH_MAX_MS && A.RP_WATCH_MAX_MS === 1200000 && !A._rwT,
      'twenty minutes on one screen: the quick asks end (the hourly rule again)', (asked.length - n6) + ' asks, last at ' + Math.round((lastAsk.at - visitAt) / 1000) + ' s');
    ok(ends.length && ends[ends.length - 1].label === lastAsk.watch, 'and its circuit is let go');
    A.setState({ rpReplies: (A.state.rpReplies || 0) + 1 });
    await others();
    ok(!A._rwT, 'something new on the same visit does not start it again');
    A.setState({ screen: 'home', stack: [], rp: null });
    await others();

    // ASK FOXY open with its threads: (review M1) ONE thread a visit, the newest open one waiting, kept; a closed one never
    wl = wl.concat([{ c: 'FX-5N8R2W', t: 1765324800 }]);
    let threads = [{ c: 'FX-9P2M4T', t: 1, a: 50, st: 'open', k: 'money', l: [{ t: 1, w: 'you', x: 'hi' }] },
      { c: 'FX-5N8R2W', t: 1, a: 10, st: 'open', k: 'money', l: [{ t: 1, w: 'you', x: 'hi' }] },
      { c: SHOWN, t: 2, a: 90, st: 'closed', cd: 3, k: 'other', l: [{ t: 1, w: 'you', x: 'hi' }] }];
    W.helpThreads = () => threads;
    W.helpUnseen = () => [];
    W.helpSeen = () => false;
    waitedFor.length = 0;
    A.setState({ hc: Object.assign({}, A.hcNow(), { open: true }) });
    await others();
    ok(watchMs() !== null, 'the chat open: the watch starts');
    const n5 = asked.length;
    await fire(); await fire();
    for (let i = 0; i < 8; i++) await fire();
    const chatAsks = asked.slice(n5);
    ok(chatAsks.length === 10 && chatAsks.every((x) => x.code === 'FX-9P2M4T') && new Set(chatAsks.map((x) => x.watch)).size === 1,
      'it asks about one thread only, the newest waiting, on one circuit; never the other open one, never the closed one', JSON.stringify([...new Set(chatAsks.map((x) => x.code))]));
    // the reply comes to it: the watch pauses, and never moves on to the other waiting thread in the same visit
    wl = wl.map((c) => (c.c === 'FX-9P2M4T' ? Object.assign({}, c, { r: 'done' }) : c));
    answer = () => ({ asked: 1, found: 1, skipped: '' });
    await fire();
    answer = () => ({ asked: 1, found: 0, skipped: '' });
    const n7 = asked.length;
    for (let i = 0; i < 5; i++) await fire();
    threads = threads.map((x) => (x.c === 'FX-5N8R2W' ? Object.assign({}, x, { l: x.l.concat([{ t: 2, w: 'you', x: 'more' }]) }) : x));
    A.setState({ hcTick: 9 });
    await others();
    for (let i = 0; i < 5; i++) await fire();
    ok(asked.length === n7, 'the reply in: nothing more asked this visit, not even the other thread waiting', String(asked.length - n7));
    A.setState({ hc: Object.assign({}, A.hcNow(), { open: false }) });
    await others();
    // FOXY REPLIED opens the chat at its case: that case is the one kept
    wl = wl.map((c) => (c.c === 'FX-9P2M4T' ? Object.assign({}, c, { r: '' }) : c));
    A._hxFocus = 'FX-5N8R2W';
    A.setState({ hc: Object.assign({}, A.hcNow(), { open: true }) });
    await others();
    const n8 = asked.length;
    await fire(); await fire();
    ok(asked.slice(n8).length === 2 && asked.slice(n8).every((x) => x.code === 'FX-5N8R2W'), 'opened at a case (FOXY REPLIED): that case is the one asked', JSON.stringify(asked.slice(n8).map((x) => x.code)));
    /* (outside audit #2, NEW-H3) the REAL lock, as the app raises it (10-pin.js `pinLock`): the watch ends at once, its circuit
     * let go then, not at its next step 10 to 32 s later; and unlocked, the screen starts a new visit on a new circuit */
    {
      const endsBefore = ends.length;
      const label = A._rwLabel;
      const keepLocked = W.screenLocked;
      W.screenLocked = () => true;
      A.pinLock();
      ok(A._pinLocked === true && !A._rwT && ends.length === endsBefore + 1 && ends[ends.length - 1].label === label && ends[ends.length - 1].at === T,
        'the real lock: the watch ends at once and its circuit is let go then', JSON.stringify({ timer: !!A._rwT, ends: ends.length - endsBefore }));
      const n9 = asked.length;
      await others();
      ok(asked.length === n9 && !A._rwT, 'behind the lock: nothing asked, no watch');
      W.screenLocked = keepLocked;
      A._lockGen = (A._lockGen || 0) + 1;
      A._pinLocked = false;
      if (A.pinDismiss) A.pinDismiss();
      if (A.lockInert) A.lockInert(false);
      A.setState({ hcTick: 3 });
      await others();
      await fire();
      ok(asked.length === n9 + 1 && asked[asked.length - 1].watch !== label, 'unlocked: the screen watches again, on a new circuit');
    }
    A._pinLocked = true;
    A.setState({ hcTick: 1 });
    await others();
    ok(!A._rwT, 'the lock up: stopped');
    A._pinLocked = false;
    A.setState({ hc: Object.assign({}, A.hcNow(), { open: false }), hcTick: 2 });
    await others();
    ok(!A._rwT, 'the chat closed: no watch');

    w.setTimeout = realSet6;
    w.clearTimeout = realClear6;
    w.Date.now = realNow;
    parked.forEach((t) => realSet6(t.f, 0));
    ['helpThreads', 'helpUnseen', 'helpSeen', 'problemWaiting', 'problemReplyWatch', 'problemReplyWatchEnd'].forEach((x) => { delete W[x]; });
    Object.assign(W, keep6);
    A.setState({ screen: 'home', stack: [], rp: null, hc: null });
    await settle();
  }

  // home's banner
  A.rpRepliesChanged();
  await settle();
  ok(V().rpReplyBannerShown === true && V().rpReplyBanner === 'FOXY REPLIED' && V().rpReplyBannerCode === 'FX-7K3Q9M', 'home: FOXY REPLIED and the case code');
  const banner = w.document.querySelector('[data-rp-reply-banner]');
  ok(!!banner && /FOXY REPLIED/.test(banner.textContent) && /FX-7K3Q9M/.test(banner.textContent), 'drawn on the home screen', banner ? banner.textContent : 'none');
  // (the keeper's layout, 2026-12-10) a dot on the menu button while a reply waits
  ok(V().menuReplyDot === true && !!w.document.querySelector('[data-menu-reply-dot]'), 'a reply waiting: a dot on the menu button');
  // (Build 34) the banner opens ASK FOXY at that message (26x-help-flows.js `hxOpenAt`, tests/help-flows.js); Build 33's case
  // screen, still in the code, is opened here directly
  let at = null;
  const keepAt = A.hxOpenAt;
  A.hxOpenAt = (code) => { at = code; };
  V().rpReplyBannerTap();
  ok(at === 'FX-7K3Q9M', 'the banner opens ASK FOXY at that case', at);
  A.hxOpenAt = keepAt;
  A.rpOpenCase('FX-7K3Q9M', false);
  await settle();
  ok(A.state.screen === 'reportProblem' && A.rpNow().view === 'case' && V().rpTitle === 'YOUR REPORT', 'the case screen');
  ok(V().rpCaseCode === 'FX-7K3Q9M' && V().rpCaseDate === '2025-12-10' && V().rpReplyShown && V().rpReplyHead === 'Reply (not verified)' && V().rpReplyDate === '2026-12-09',
    'with its code, its date, "Reply (not verified)" (audit H6) and the reply\'s day');
  const shown = w.document.querySelector('[data-rp-reply]');
  ok(shown && shown.textContent === HOSTILE, 'the reply is shown as the team wrote it, every character', shown ? JSON.stringify(shown.textContent) : 'none');
  // L2: a fixed line under every reply, whatever it says
  const safe = w.document.querySelector('[data-rp-reply-safe]');
  ok(V().rpReplySafe === 'Foxy never asks for your words, keys or money.' && safe && safe.textContent === V().rpReplySafe
    && shown.parentNode === safe.parentNode && shown.nextElementSibling === safe, 'under the reply, the fixed line: Foxy never asks for your words, keys or money', safe ? safe.textContent : 'none');
  ok(shown && shown.querySelector('img, script') === null && w.document.querySelectorAll('img[src="x"]').length === 0, 'its markup is text: no element made of it');
  await wait(50);
  ok(w.__pwned === undefined, 'and nothing in it ran');
  ok(list.find((c) => c.c === 'FX-7K3Q9M').n === false, 'opened: marked read');
  ok(w.document.querySelector('[data-rp-case-code]').textContent === 'FX-7K3Q9M', 'the case code drawn');
  // what was sent, above the reply: its payment and the person's own words, as text
  const sentBox = w.document.querySelector('[data-rp-case-sent]');
  const words = w.document.querySelector('[data-rp-case-words]');
  ok(V().rpSentHead === 'WHAT WAS SENT' && V().rpSentPay === '2025-12-09 00:00 · −2,100 sats' && !!sentBox
    && (w.document.querySelector('[data-rp-case-pay]') || {}).textContent === V().rpSentPay
    && words && words.textContent === 'the payment <b>never</b> came' && words.querySelector('b') === null,
    'the case shows what was sent: the payment, and the person\'s words as text', V().rpSentPay);
  // (review of b33/ux1, L3) amounts as the app says them elsewhere: a dollar amount (in cents) as dollars, one sat as one
  ok(A.rpPayLine({ t: 1765238400, dir: 'in', amt: 404, u: 'usd' }) === '2025-12-09 00:00 · +$4.04' && A.rpPayLine({ dir: 'out', amt: 1, u: 'sat' }) === '−1 sat',
    'a case\'s amount as the app says amounts: $4.04 for 404 cents, 1 sat', A.rpPayLine({ t: 1765238400, dir: 'in', amt: 404, u: 'usd' }));
  ok(sentBox && sentBox.compareDocumentPosition(w.document.querySelector('[data-rp-reply-box]')) === 4, 'and Foxy\'s reply below it');
  V().rpBack();
  await settle();
  ok(A.state.screen === 'home', 'back from a case opened on home goes home', A.state.screen);
  ok(V().rpReplyBannerShown === false, 'and the banner is gone once read');
  ok(V().menuReplyDot === false && !w.document.querySelector('[data-menu-reply-dot]'), 'and the menu button\'s dot');
  // from the list: MY SUPPORT REPORTS, its own screen in MENU's HELP section (the keeper's layout, 2026-12-10)
  A.setState({ screen: 'home', stack: [], open0: true, rp: null });
  await settle();
  await openMenuSection(A, 'HELP');
  const helpRows = () => { const at = V().menuItems.findIndex((m) => m.section && m.label === 'HELP'); const out = [];
    for (let i = at + 1; i < V().menuItems.length && !V().menuItems[i].section; i++) out.push(V().menuItems[i]); return out; };
  // (Build 34) HELP holds FIND LOST MONEY and REPORT A PROBLEM, both into ASK FOXY; the count is on ASK FOXY's button
  ok(JSON.stringify(helpRows().map((m) => m.label)) === '["FIND LOST MONEY","REPORT A PROBLEM"]' && helpRows().every((m) => m.badge === ''),
    'HELP holds FIND LOST MONEY and REPORT A PROBLEM; MY SUPPORT REPORTS left the menu', helpRows().map((m) => m.label).join(', '));
  const askTile = () => (V().menuTiles || []).find((t) => t.label === 'ASK FOXY') || {};
  ok(askTile().badge === '', 'no reply waiting: no count on ASK FOXY');
  // Build 33's list, still in the code, opened directly
  A.rpOpenList();
  await settle();
  ok(A.state.screen === 'reportProblem' && A.rpNow().view === 'list' && V().rpTitle === 'MY SUPPORT REPORTS' && !V().rpWriting && !!w.document.querySelector('[data-rp-list]'),
    'MY SUPPORT REPORTS opens the list on its own screen, with no report being written', A.rpNow().view);
  const rows = V().rpCases;
  ok(rows.length === 2 && rows[0].code === 'FX-7K3Q9M' && rows[0].mark === 'REPLIED' && rows[1].mark === 'SENT', 'the list gives each case its status: SENT or REPLIED', JSON.stringify(rows.map((r) => r.mark)));
  list = list.map((c) => (c.c === 'FX-7K3Q9M' ? Object.assign({}, c, { n: true }) : c));
  A.rpRepliesChanged();
  await settle();
  ok(V().rpCases[0].mark === 'NEW REPLY', 'and which are new');
  ok(askTile().badge === '1' && A.rpUnseenCount() === 1, 'a reply waiting: its count on ASK FOXY\'s button');
  V().rpCases[0].open();
  await settle();
  ok(askTile().badge === '' && A.rpUnseenCount() === 0, 'the case opened: the count clears');
  V().rpBack();
  await settle();
  ok(A.state.screen === 'reportProblem' && A.rpNow().view === 'list', 'back from that case: the list again', A.state.screen + ' ' + JSON.stringify(A.rpNow()));
  V().rpCases[1].open();
  await settle();
  ok(A.rpNow().view === 'case' && V().rpCaseCode === 'FX-AB12CD' && V().rpNoReplyShown && !V().rpReplyShown && /No reply yet/.test(V().rpNoReply), 'a case with no reply says so');
  // (leftovers item 3: it says when Foxy looks, truly: while the app is open, minutes after opening; not "when you open the app")
  ok(V().rpNoReply === 'No reply yet. Foxy looks for one while this screen is open.', 'and when Foxy looks for one, truly', V().rpNoReply);
  V().rpBack();
  await settle();
  ok(A.state.screen === 'reportProblem' && A.rpNow().view === 'list' && V().rpTitle === 'MY SUPPORT REPORTS', 'back from a case opened in the list goes back to the list');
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
