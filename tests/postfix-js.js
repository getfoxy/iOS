'use strict';
/* postfix-js.js — the app JavaScript items of the 2026-11-23 post-fix audit (build 3), each run against the shipped
 * source pulled out of build/ (as the audit's proofs did) with small stand-ins around it.
 *
 *     node tests/postfix-js.js
 *
 *   POS-C2   changeAskOpen skips a closed request, one past its hour, and one whose change was made already
 *   QR-C1    an invoice is paid as a token only while it is from the mint the phone is on; and before the two balances ask
 *   split    spStart's ways out clear the bill before, stop its watchers and say why (TRY AGAIN)
 *   inbox    an onion open from before a trip to the background is dropped (`_inboxGen`)
 *   cid      a listen gone: an open or a day's close still on its way marks and arms nothing, and the wake runs afresh
 *   overlay  begin() mid-run leaves one frame loop, and inside a hold it hands the last send back without ending this one
 *   lock     a late yes to an earlier lock opens nothing
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', 'build') + '/';

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const tick = () => new Promise((r) => setImmediate(r));

// one function's source out of a build file by its opening text, braces matched
function grab(file, opener) {
  const s = fs.readFileSync(file, 'utf8');
  const i = s.indexOf(opener);
  if (i < 0) throw new Error('not found: ' + opener);
  let k = s.indexOf('{', i), d = 0;
  for (; k < s.length; k++) { if (s[k] === '{') d++; else if (s[k] === '}') { d--; if (!d) break; } }
  return s.slice(s.indexOf('function', i), k + 1);
}
// a class method `name(args) { ... }` as a plain function
function method(file, name) {
  const s = fs.readFileSync(file, 'utf8');
  const m = new RegExp('\\n  ' + name + '\\(([^)]*)\\) \\{').exec(s);
  if (!m) throw new Error('no method ' + name);
  let j = m.index + m[0].length - 1, d = 0, k = j;
  for (; k < s.length; k++) { if (s[k] === '{') d++; else if (s[k] === '}') { d--; if (!d) break; } }
  return 'function ' + name + '(' + m[1] + ') ' + s.slice(j, k + 1);
}

async function run() {
  // ---- POS-C2 ----
  {
    const src = grab(ROOT + 'wallet/19-bill-split.js', 'changeAskOpen: function');
    const M = 'https://mint.example';
    const openRequests = {};
    const f = new Function('openRequests', 'canonicalMint', 'recordUnit', 'amountOfRecord', 'tillPricedOf', 'tillNearPrice', 'OPEN_REQUEST_MS',
      'return (' + src + ');')(openRequests, (x) => x.replace(/\/+$/, ''), (o) => o.unit, (o) => o.amount, () => false, () => false, 3600e3);
    openRequests.closed = { amount: 500, unit: 'sat', mint: M, at: Date.now() - 60e3, purpose: 'split:b1:0', closed: true };
    ok(f(500, M) === '', 'POS-C2: a request closed by another road asks for no change');
    delete openRequests.closed;
    openRequests.stale = { amount: 1, unit: 'sat', mint: M, at: Date.now() - 30 * 3600e3, purpose: 'receive' };
    ok(f(1, M) === '', 'POS-C2: nor one past its hour');
    delete openRequests.stale;
    openRequests.live = { amount: 100, unit: 'sat', mint: M, at: Date.now() - 60e3, purpose: 'receive' };
    ok(f(100, M) === 'live', 'POS-C2: an open request still does');
    openRequests.live.changeAnswered = true;
    ok(f(100, M) === '', 'POS-C2: but only once');
    const recv = fs.readFileSync(ROOT + 'wallet/19-bill-split.js', 'utf8');
    ok(/noteOwed > 0 && askedBy\) FoxyWallet\.changeAskAnswered\(askedBy\)/.test(recv), 'POS-C2: the receive marks the request answered once its change is made');
  }

  // ---- QR-C1 ----
  {
    const payingAsToken = eval('(' + method(ROOT + 'app/01-ui-basics.js', 'payingAsToken') + ')');
    let fromHere = true;
    global.window = { FoxyWallet: { invoiceFromThisMint: () => fromHere } };
    const u = { state: { screen: 'sendConfirm', recipientKind: 'invoice', recipient: 'lnbcA', payAsToken: 'lnbcA' }, offlineNow: () => true, connecting: () => false };
    ok(payingAsToken.call(u) === true, 'QR-C1: offline, the invoice of this mint is paid as a token');
    fromHere = false;
    ok(payingAsToken.call(u) === false, 'QR-C1: not once the phone is at another mint (or the invoice ran out)');
    const scan = fs.readFileSync(ROOT + 'app/12-receive.js', 'utf8');
    const ol = scan.slice(scan.indexOf('const overLightning = () =>'), scan.indexOf('const overLightning = () =>') + 600);
    ok(/payAsToken: ''/.test(ol), 'QR-C1: the confirmation paid through the mint leaves no mark from an earlier scan');
    const sync = method(ROOT + 'app/03-send.js', 'syncSend');
    ok(sync.indexOf('payingAsToken') >= 0 && sync.indexOf('payingAsToken') < sync.indexOf('syncWalletAsk'),
       'QR-C1: a token payment is settled before the two balances are asked about');
    const syncSend = eval('(' + sync + ')');
    fromHere = true;
    let asked = false;
    const v = { state: { screen: 'sendConfirm', recipientKind: 'invoice', recipient: 'lnbcA', payAsToken: 'lnbcA', wallet: 'usd' },
      offlineNow: () => true, connecting: () => false, twoUnitsOn: () => true, syncWalletAsk: () => { asked = true; },
      setState(p) { Object.assign(this.state, p); } };
    v.payingAsToken = payingAsToken;
    syncSend.call(v);
    ok(!asked && v.state.wallet === 'sat', 'QR-C1: and is paid from bitcoin, with no dead end on dollars', JSON.stringify({ asked, wallet: v.state.wallet }));
  }

  // ---- split ----
  {
    const spStart = eval('(' + method(ROOT + 'app/17-split-bill-and-copy.js', 'spStart') + ')');
    const spMakeInvoices = eval('(' + method(ROOT + 'app/17-split-bill-and-copy.js', 'spMakeInvoices') + ')');
    for (const [why, wallet, gate, px] of [['Tor not quiet', { connected: true }, false, 0.0005], ['no price', { connected: true }, true, 0], ['no wallet', null, true, 0.0005]]) {
      global.window = { FoxyWallet: wallet ? Object.assign({ invoice: () => Promise.resolve({}) }, wallet) : null,
                        FoxyGate: { quiet: () => Promise.resolve(gate), stamp: () => '' } };
      const u = {
        state: { screen: 'spPayer', spBill: 'bill2', spInvoices: ['lnbc_OLD'], spErr: '', spPaid: [1] },
        toast() {}, showPriceError() {}, setState(p) { Object.assign(this.state, typeof p === 'function' ? p(this.state) : p); },
        spMakeInvoices, spSharesArr: () => [500, 1000], spOthers: () => 1, px: () => px, spWaysN: () => 2,
        spStopWatch() { this.stopped = true; },
      };
      u.spStart = spStart;
      await Promise.resolve(u.spStart());
      await tick();
      ok(!!u.state.spErr && !u.state.spInvoices.length && u.stopped,
         'split (' + why + '): the bill before is cleared, its watchers stopped, and TRY AGAIN shows', JSON.stringify({ err: u.state.spErr, inv: u.state.spInvoices }));
    }
  }

  // ---- inbox ----
  {
    const A = ROOT + 'app/12-receive.js';
    const pend = [];
    global.window = { FoxyWallet: { openInbox: () => new Promise((res, rej) => pend.push({ res, rej })) } };
    const u = { state: { screen: 'confirm', flow: 'receive' }, _creqs: {} };
    u.syncInbox = eval('(' + method(A, 'syncInbox') + ')');
    u.inboxWake = eval('(' + method(A, 'inboxWake') + ')');
    // (a wake with no return before it arms its inbox wait itself, 12-receive.js `inboxWakeArm`, M1: with no Ecash ID here, none waits)
    u.inboxWakeArm = eval('(' + method(A, 'inboxWakeArm') + ')');
    u.inboxWakeStop = eval('(' + method(A, 'inboxWakeStop') + ')');
    // (an open's answer goes through these: 12-receive.js, REL-CONN-36)
    u.inboxOpened = eval('(' + method(A, 'inboxOpened') + ')');
    u.inboxRetryLater = eval('(' + method(A, 'inboxRetryLater') + ')');
    u.forgetRequests = () => {};
    u.syncInbox();
    u.inboxWake();
    pend[0].res({ onion: 'http://dead.onion/x' }); await tick();
    ok(!u._inboxUrl && !!u._inboxOpening, 'inbox: an open from before the background is dropped, and the new one still waits');
    pend[1].res({ onion: 'http://live.onion/x' }); await tick();
    ok(u._inboxUrl && u._inboxUrl.onion === 'http://live.onion/x', 'inbox: the new open\'s address is the one kept');
  }

  // ---- cid ----
  {
    const F = ROOT + 'wallet/08e-cashu-id.js';
    const timers = []; let now = 0;
    const setT = (f, ms) => { const t = { f, at: now + ms, live: true }; timers.push(t); return t; };
    const clearT = (t) => { if (t) t.live = false; };
    let bridgeLog = [], pendingOpen = null, pendingClose = null;
    const src = `
      var cidOpenedAt = 0, cidDayTimer = null, cidListenRun = null, cidListenGen = 0, cidLastListen = {}, CID_DAY_MS = 86400000, CID_LISTEN_WAIT_MS = 1, CID_HEARD = "h";
      var window = { CashuTS: { createRandomSecretKey: () => [0,0,0,0] } };
      function cidDay(){ return Math.floor(Date.now()/CID_DAY_MS); }
      function cidCopyLaterStop(){}
      function cidCopiesStop(){}
      function cidInUse(){ return true; }
      function cidFreshMs(){ return 1e9; }
      function cidListenPlan(){ return { days:[1], any:[], ids:[[0,1]], today:1, pairs:1 }; }
      function cidIdsHeard(){} function save(){} function load(k,d){ return d; }
      function cidRecovering(){ return false; } function cidDrain(){ return Promise.resolve(); }
      // (Build 30: the wraps already taken, handed to the phone to skip, and the front-to-landed log line)
      var cidWraps = []; function cidLandedSaid(){}
      // (Build 34, SOMETHING NEW: 08s-something-new.js) the switch, and the next day's REQs the listen hands the phone while it is on
      var newOn = false; function newLoad(){ return { on: newOn }; } function cidIdsNext(){ return ['next-day']; }
      var cidMarksPumpTimer = null, markSeeds = [], pumpCalls = 0;
      function cidMarkSeedsLoad(){ return markSeeds; }
      function cidMarksPump(){ pumpCalls += 1; }
      ${grab(F, 'function cidListenGone')}
      ${grab(F, 'function cidDayArm')}
      ${grab(F, 'function cidListenNow')}
      return { cidListenGone, cidDayArm, cidListenNow, setNew(v){ newOn = v; }, setSeeds(v){ markSeeds = v; }, get pumpTimer(){ return cidMarksPumpTimer; }, get pumpCalls(){ return pumpCalls; }, get openedAt(){ return cidOpenedAt; }, get dayTimer(){ return cidDayTimer; }, get run(){ return cidListenRun; } };`;
    let lastAsked = null;
    const bridgeAsk = (what, body) => { bridgeLog.push(what); if (what === 'cashuIdInboxOpen') lastAsked = body; return new Promise((res) => { if (what === 'cashuIdInboxOpen') pendingOpen = res; else pendingClose = res; }); };
    const C = new Function('setTimeout', 'clearTimeout', 'bridgeAsk', 'console', src)(setT, clearT, bridgeAsk, { log() {}, warn() {} });
    const fire = () => { const t = timers.filter((x) => x.live).sort((a, b) => a.at - b.at)[0]; if (t) { t.live = false; now = t.at; t.f(); return true; } return false; };
    C.cidListenNow(); C.cidListenGone();
    pendingOpen('1'); await tick(); await tick(); await tick();
    ok(!(C.openedAt > 0) && !(C.dayTimer && C.dayTimer.live), 'cid: an open answered after the phone closed it marks nothing open and arms no day');
    bridgeLog = [];
    const r2 = C.cidListenNow();
    ok(bridgeLog.length === 1 && bridgeLog[0] === 'cashuIdInboxOpen' && r2 !== null, 'cid: the wake opens afresh, not swallowed by the run before');
    pendingOpen('1'); await tick(); await tick(); await tick();
    ok(C.openedAt > 0 && C.dayTimer && C.dayTimer.live, 'cid: and that open is marked and its day armed');
    fire(); C.cidListenGone(); pendingClose('ok'); await tick(); await tick();
    ok(!timers.some((t) => t.live), 'cid: gone while a day\'s close was on its way: no reopen is armed');
    // (Build 34) the listen names the next day's REQs to the phone only while SOMETHING NEW is on, and the run before stays as it was
    ok(lastAsked && !('next' in lastAsked), 'cid: with SOMETHING NEW off, the listen names no next day', JSON.stringify(lastAsked));
    C.setNew(true);
    C.cidListenNow();
    ok(lastAsked && Array.isArray(lastAsked.next) && lastAsked.next[0] === 'next-day', 'cid: with it on, the listen names the next day\'s REQs', JSON.stringify(lastAsked));
    pendingOpen('1'); await tick(); await tick(); await tick();
    C.cidListenGone();
    // (Build 35) a listen with copy-mark seeds queued arms the chunked pump timer
    C.setSeeds([{ mk: 'aa'.repeat(32), next: 2, end: 5 }]);
    C.cidListenNow();
    ok(C.pumpTimer && C.pumpTimer.live, 'cid: a listen with seeds queued arms the copy-mark pump');
    fire();
    ok(C.pumpCalls === 1, 'cid: and firing that timer runs cidMarksPump', 'pumpCalls=' + C.pumpCalls);
    pendingOpen('1'); await tick(); await tick(); await tick();
    C.cidListenGone();
  }

  // ---- overlay ----
  {
    function El() {
      const e = { style: {}, children: [], firstChild: null, appendChild(c) { this.children.push(c); this.firstChild = this.children[0]; return c; },
        setAttribute() {}, querySelectorAll() { return []; }, get offsetHeight() { return 0; }, addEventListener() {}, classList: { add() {} } };
      Object.defineProperty(e, 'innerHTML', { set(v) { if (v === '') { e.children = []; e.firstChild = null; } }, get() { return ''; } });
      e.style.setProperty = () => {};
      return e;
    }
    let rafQ = new Map(), rafN = 0, timers = [], t = 0;
    const sandbox = {
      document: { createElement: () => El(), createElementNS: () => El(), body: El(), documentElement: El(), head: El(), getElementById: () => null },
      performance: { now: () => t },
      requestAnimationFrame: (f) => { rafN += 1; rafQ.set(rafN, f); return rafN; },
      cancelAnimationFrame: (id) => { rafQ.delete(id); },
      setTimeout: (f, ms) => { const x = { f, at: t + ms }; timers.push(x); return x; },
      clearTimeout: (x) => { if (x) x.done = true; },
      console: { log() {}, warn() {}, error() {} },
    };
    sandbox.window = sandbox;
    const code = fs.readFileSync(path.join(__dirname, '..', 'Web/foxy-send-progress.js'), 'utf8');
    new Function(...Object.keys(sandbox), code)(...Object.values(sandbox));
    const P = sandbox.FoxyProgress;
    const step = (ms) => {
      for (let e = 0; e < ms; e += 16) {
        t += 16; const q = Array.from(rafQ.values()); rafQ = new Map();
        q.forEach((f) => { try { f(t); } catch (x) {} });
        timers.filter((x) => x.at <= t && !x.done).forEach((x) => { x.done = true; try { x.f(); } catch (y) {} });
      }
    };
    P.begin(); step(100); const one = rafQ.size; P.begin(); step(16); const two = rafQ.size;
    ok(one === 1 && two === 1, 'overlay: a begin() mid-run leaves one frame loop', one + ' then ' + two);
    P.end(); step(50);
    let firstDone = 0, secondDone = 0, full = false;
    P.begin(); step(200); P.complete(() => firstDone++, 500); P.whenFull(() => { full = true; });
    for (let i = 0; i < 400 && !full; i++) step(16);
    P.begin();
    ok(firstDone === 1, 'overlay: the send before, in its hold, is handed back at the next begin()');
    step(600);
    ok(P.visible(), 'overlay: and its hold does not end the next send\'s overlay');
    P.complete(() => secondDone++, 500); step(4000);
    ok(secondDone === 1 && firstDone === 1, 'overlay: the next send\'s confirmation comes, and the first\'s once');
  }

  // ---- lock ----
  {
    const s = fs.readFileSync(ROOT + 'app/10-pin.js', 'utf8');
    ok(/const gen = this\._lockGen = \(this\._lockGen \|\| 0\) \+ 1;\s*\n\s*const unlocked = \(\) => \{\s*\n\s*if \(gen !== this\._lockGen \|\| !this\._pinLocked\) return;/.test(s),
       'lock: unlocked() answers only for the lock it was made for');
  }

  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
}
run().catch((e) => { console.error(e && e.stack); process.exit(1); });
