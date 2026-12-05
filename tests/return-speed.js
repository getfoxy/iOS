'use strict';
/* return-speed.js — a payment to the Ecash ID that came while Foxy was in the background lands within seconds of the
 * return, not minutes (Build 30, the keeper's "return speed" items).
 *
 *     node tests/return-speed.js
 *
 *   gate      the listen goes the moment Foxy is unlocked AND the route is open, whichever comes second (`cidListenIfOpen`,
 *             `cidGateOpen`, `cidListenOwed`, `cidGateOpened` / `cashuIdGateOpened`); held back while the lock is up, from the
 *             route's return (`cidOnRoute`), the sweeps' catch-up (`cidCatchUp`) and a connect (`cidOnConnect`) alike
 *   first     a return's sweeps start with the Ecash ID's listen, not end with it (`resumeSweeps`, `cidCatchUpFirst`)
 *   wraps     the wraps already taken are kept in memory, handed to the phone to skip, and forgotten with the lock
 *   till      the 5 to 60 second wait (red team DEP-T5) moves to the till's inbox where no till's screen is open
 *   wake      the wake's own listen only with the route open and the lock off (`cidWake`)
 *   now       a fresh delivery's swap goes on the circuit kept ready (`now`), with its spent check kept (no `noPrecheck`)
 *   log       the time from Foxy coming to the front to each payment landing is logged
 *   flag      a payment to an Ecash ID's day keys, and only such a payment, tells the phone so (`ecashId`): only it waits
 *             for the relays the ID's inbox reads (NostrDelivery `verdict`, review 2 of b30/return-speed, M1)
 */
const fs = require('fs');
const path = require('path');
const { loadReal, nativePhone, PHONE_WORDS } = require('./harness');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const wallet = (f) => read('build/wallet/' + f);
const app = (f) => read('build/app/' + f);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms) => { const end = Date.now() + (ms || 3000); while (Date.now() < end) { if (await fn()) return true; await wait(10); } return !!(await fn()); };

let failed = 0;
const ok = (good, what, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + what + (good || detail === undefined ? '' : ' — ' + detail));
  if (!good) failed += 1;
};

function fnSrc(text, name) {
  const re = new RegExp('^([ \\t]*)function ' + name + '\\s*\\(', 'm');
  const m = re.exec(text);
  if (!m) throw new Error('no function ' + name);
  const end = text.indexOf('\n' + m[1] + '}', m.index);
  return text.slice(m.index, end + m[1].length + 2);
}
function methodSrc(text, name) {
  const re = new RegExp('^([ \\t]*)(async )?' + name + '\\s*\\([^)]*\\)\\s*\\{', 'm');
  const m = re.exec(text);
  if (!m) throw new Error('no method ' + name);
  const end = text.indexOf('\n' + m[1] + '}', m.index);
  return text.slice(m.index, end + m[1].length + 2);
}
function liftAuto(text, names, deps) {
  const d = deps || {};
  const own = new Set(names);
  const scope = new Proxy(d, {
    has: (t, k) => typeof k === 'string' && !own.has(k) && (k in t || !(k in globalThis)),
    get: (t, k) => (k in t ? t[k] : (k in globalThis ? globalThis[k] : () => undefined)),
  });
  const body = 'with (scope) {\n' + names.map((n) => fnSrc(text, n)).join('\n') + '\nreturn {' + names.join(',') + '};\n}';
  return new Function('scope', body)(scope);
}

/* A page whose Ecash ID is in use, with a bridge that counts the listens. */
function page() {
  const phone = nativePhone({ words: PHONE_WORDS });
  const said = { open: [] };
  const reply = (w, id, t, e) => setTimeout(() => w.FoxyWallet._scanResult(id, t, e), 0);
  const ctx = loadReal({
    bridge: (w, m) => {
      if (m.action === 'cashuIdInboxOpen') { said.open.push(m); return reply(w, m.id, '1'); }
      if (m.action === 'cashuIdCopiesOpen') return reply(w, m.id, '1');
      if (m.action === 'cashuIdInboxClose') return reply(w, m.id, 'ok');
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => { phone.attach(w); },
  });
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  ctx.storage.setItem('foxy.cid.shown', JSON.stringify(Date.now()));
  ctx.said = said;
  return ctx;
}
// one part of the suite: a throw (a function the old code did not have) is that part's failure, and the rest still run
const section = async (name, fn) => { try { await fn(); } catch (e) { ok(false, name + ': threw', (e && e.message) || String(e)); } };
const down = (W) => W._privacy({ tor: 'parked', progress: 0, everUp: true });
const up = (W) => W._privacy({ tor: 'up', progress: 100, everUp: true });

(async () => {
  /* ---- gate: unlocked AND route open, whichever comes second ---- */
  await section('gate', async () => {
    // (the launch's own connect listens once; what is counted is from the return on)
    const A = page();
    let locked = true;
    A.W._cashuIdGate = () => !locked;
    await wait(80);
    A.said.open.length = 0;
    A.W._resumed(30);
    down(A.W);
    up(A.W);
    await wait(60);
    ok(A.said.open.length === 0, 'gate: the route opening while the lock is up does not listen', String(A.said.open.length));
    locked = false;
    A.W.cashuIdGateOpened();
    ok(await until(() => A.said.open.length === 1), 'gate: the lock coming off listens at once, the route being open', String(A.said.open.length));
    // the other order: unlocked with no route, then the route opens
    const B = page();
    let lockedB = true;
    B.W._cashuIdGate = () => !lockedB;
    await wait(80);
    B.said.open.length = 0;
    B.W._resumed(30);
    down(B.W);
    lockedB = false;
    B.W.cashuIdGateOpened();
    await wait(60);
    ok(B.said.open.length === 0, 'gate: no listen with the route down', String(B.said.open.length));
    up(B.W);
    ok(await until(() => B.said.open.length === 1), 'gate: the route opening listens at once once unlocked', String(B.said.open.length));
  });

  /* ---- first: the Ecash ID's listen before the sweeps, not after them ---- */
  await section('first', async () => {
    // (the launch's own listen settled first; the return itself starts no sweeps here: the app's handler is a stand-in)
    const C = page();
    await wait(80);
    C.W.onResume(() => {});
    C.W._resumed(30);
    C.said.open.length = 0;
    const order = [];
    let release;
    const held = new Promise((r) => { release = r; });
    C.W.sweepQuotes = () => { order.push('sweep'); return held; };
    const before = C.said.open.length;
    const swept = C.W.resumeSweeps();
    ok(await until(() => C.said.open.length > before, 1500), 'first: a return listens while the sweeps are still at their first mint',
      'listens ' + (C.said.open.length - before) + ', ' + order.join());
    release([]);
    await Promise.race([swept, wait(3000)]);
    const src = wallet('23-screen-capture.js');
    const rs = src.slice(src.indexOf('resumeSweeps: function'), src.indexOf('resumeSweeps: function') + 1200);
    ok(rs.indexOf('cidCatchUpFirst()') >= 0 && rs.indexOf('cidCatchUpFirst()') < rs.indexOf('sweepQuotes'),
      'first: the catch-up comes ahead of the sweeps in resumeSweeps');
  });

  /* ---- wraps: in memory, skipped by the phone, forgotten with the lock ---- */
  await section('wraps', async () => {
    const deps = { CID_WRAPS_MOST: 3, cidWraps: [], CID_WRAP_DONE: { taken: 1, seen: 1, there: 1, back: 1 } };
    const L = liftAuto(wallet('08e-cashu-id.js'), ['cidWrapId', 'cidWrapSeen', 'cidWrapDone', 'cidWrapsForget'], deps);
    const id = (n) => n.toString(16).padStart(64, '0');
    L.cidWrapDone(id(1), 'taken');
    L.cidWrapDone(id(2), 'kept');
    L.cidWrapDone(id(3), 'refused');
    L.cidWrapDone('not a wrap id', 'taken');
    L.cidWrapDone(id(4).toUpperCase(), 'seen');
    ok(L.cidWrapSeen(id(1)) && L.cidWrapSeen(id(4)) && !L.cidWrapSeen(id(2)) && !L.cidWrapSeen(id(3)),
      'wraps: only a payment taken or found taken is remembered', JSON.stringify(deps.cidWraps));
    for (let n = 5; n < 9; n++) L.cidWrapDone(id(n), 'taken');
    ok(deps.cidWraps.length === 3 && !L.cidWrapSeen(id(1)) && L.cidWrapSeen(id(8)), 'wraps: capped, the oldest let go first');
    L.cidWrapsForget();
    ok(!L.cidWrapSeen(id(8)) && deps.cidWraps.length === 0, 'wraps: forgotten all at once');
    const D = page();
    await D.W.cashuIdListen();
    const m = D.said.open[D.said.open.length - 1] || {};
    ok(Array.isArray(m.skip), 'wraps: every listen hands the phone the wraps to skip', JSON.stringify(Object.keys(m)));
    ok(typeof D.W.cashuIdForgetSeen === 'function', 'wraps: the wallet can forget them');
    const w = wallet('08e-cashu-id.js') + wallet('21c-cashu-id.js');
    ok(!/FoxyStore\.setItem\([^)]*cidWraps|save\([^)]*cidWraps/.test(w), 'wraps: never written to storage');
    const pin = app('10-pin.js');
    const at = pin.indexOf('this._pinLocked = true;');
    ok(at > 0 && pin.slice(at, at + 400).indexOf('W.cashuIdForgetSeen()') > 0, 'wraps: the lock going up forgets them');
    const arrived = fnSrc(w, 'cidWrapSeen') && w.slice(w.indexOf('_cashuIdArrived: function'), w.indexOf('_cashuIdArrived: function') + 300);
    ok(/_cashuIdArrived: function \(body, index, wrap\)[\s\S]*if \(cidWrapSeen\(wrap\)\) return Promise\.resolve\('seen'\);/.test(arrived),
      'wraps: one that reaches the page anyway is answered seen at once');
  });

  /* ---- till: the DEP-T5 wait moves to the till's inbox where no till's screen is open ---- */
  await section('till', async () => {
    const recv = app('12-receive.js');
    const R = new Function('return class { ' + methodSrc(recv, 'inboxWake') + methodSrc(recv, 'cidWakeWait')
      + methodSrc(recv, 'inboxWakeArm') + methodSrc(recv, 'inboxWakeStop') + (/^  inboxWakeEnd\(/m.test(recv) ? methodSrc(recv, 'inboxWakeEnd') : '')
      + methodSrc(app('26m-till.js'), 'tillWake') + ' }')();
    const timers = [];
    const realSet = global.setTimeout;
    global.setTimeout = (f, ms) => { timers.push({ f, ms }); return timers.length; };
    try {
      const said = [];
      global.window = { crypto: globalThis.crypto, FoxyWallet: {
        tillPasses: () => [{ id: 'x' }],
        tillListen: () => { said.push('till listen'); }, tillDeliver: () => { said.push('till send'); },
        cashuIdGateOpened: () => {},
      } };
      const r = new R();
      r.state = { till: null, screen: 'home' };
      r.syncInbox = () => {};
      r.cidWake = () => said.push('cid');
      r.inboxWake();
      ok(said.join() === 'till send,cid', 'till: with no till screen, the Ecash ID listens at once and the till sends at once', said.join());
      const t = timers.find((x) => x.ms >= 5000 && x.ms <= 60000);
      ok(!!t && !r._cidWakeT && !!r._tillListenT, 'till: the till’s inbox listens 5 to 60 seconds later (DEP-T5 kept)', JSON.stringify(timers.map((x) => x.ms)));
      said.length = 0; if (t) t.f();
      ok(said.join() === 'till listen', 'till: and then it listens', said.join());
      // a till's screen open: as before, the till first and the Ecash ID later
      said.length = 0; timers.length = 0;
      r.state = { till: { role: 'keeper' }, screen: 'till' };
      r.inboxWake();
      ok(said.join() === 'till listen,till send' && !!r._cidWakeT, 'till: with a till screen open, the Ecash ID waits as before', said.join());
      const c = timers.find((x) => x.ms >= 5000 && x.ms <= 60000);
      said.length = 0; if (c) c.f();
      ok(said.join() === 'cid', 'till: and listens after its wait', said.join());
      // no cashier codes: both at once
      said.length = 0; timers.length = 0;
      window.FoxyWallet.tillPasses = () => [];
      r.state = { till: null, screen: 'home' };
      r.inboxWake();
      ok(said.join() === 'till listen,till send,cid' && timers.length === 0, 'till: with no cashier codes, both at once', said.join());
    } finally { global.setTimeout = realSet; }
  });

  /* ---- M1 (outside review of Build 31): a locked return to a keeper's till opens the two inboxes apart ----
   * The return as watchWake runs it (lifted whole): the lock goes up, the route comes back under it (the wallet's own
   * tillCatchUp, lifted, and the Ecash ID's listen owed), then the unlock (its cashuIdGateOpened) and wakeWork's inboxWake.
   * The gates are the boot's own expressions. Before any wait has run, only one of the two inboxes may have been asked. */
  await section('M1', async () => {
    const recv = app('12-receive.js');
    const has = (n) => new RegExp('^  ' + n + '\\(', 'm').test(recv);
    const R = new Function('return class { ' + methodSrc(app('15-paid-wake-keyboard.js'), 'watchWake') + methodSrc(recv, 'inboxWake')
      + methodSrc(recv, 'cidWakeWait') + (has('inboxWakeArm') ? methodSrc(recv, 'inboxWakeArm') + methodSrc(recv, 'inboxWakeStop') : '') + (has('inboxWakeEnd') ? methodSrc(recv, 'inboxWakeEnd') : '')
      + methodSrc(app('26m-till.js'), 'tillWake') + ' }')();
    const boot = app('15-paid-wake-keyboard.js');
    const gateOf = (name) => {
      const m = new RegExp('W\\.' + name + ' = \\(\\) => ([^;]+);').exec(boot);
      return m ? new Function('return function () { return ' + m[1] + '; }')() : null;
    };
    const cidGate = gateOf('_cashuIdGate'), tillGate = gateOf('_tillGate');
    const tillSrc = wallet('08d-till.js');
    const timers = [];
    const realSet = global.setTimeout, realClear = global.clearTimeout;
    const tick = (ms) => new Promise((res) => realSet(res, ms));
    global.setTimeout = (f, ms) => { const t = { f, ms, live: true }; timers.push(t); return t; };
    global.clearTimeout = (t) => { if (t && typeof t === 'object') t.live = false; };
    try {
      for (const [tillScreen, waitRunsOutLocked] of [[true, false], [false, false], [true, true]]) {
        timers.length = 0;
        const said = [];
        let wake = null, unlock = null, owed = false;
        const r = new R();
        const W = {
          onResume: (f) => { wake = f; }, tillPasses: () => [{ id: 'x' }],
          tillListen: () => { said.push('till'); }, tillDeliver: () => {},
          cashuIdGateOpened: () => { if (owed && W._cashuIdGate()) { owed = false; said.push('cid'); } },
        };
        W._cashuIdGate = () => cidGate.call(r);
        if (tillGate) W._tillGate = () => tillGate.call(r);
        global.window = { crypto: globalThis.crypto, FoxyWallet: W, webkit: { messageHandlers: { foxy: {} } } };
        const deps = { FoxyWallet: W, tillOutboxRows: () => [], tillUnsent: () => false, tillPassRows: () => [{ id: 'x' }], tillInboxRows: () => [],
          writeOffPending: () => false, console };
        const T = liftAuto(tillSrc, ['tillCatchUp'].concat(/function tillGateOpen\(/.test(tillSrc) ? ['tillGateOpen'] : []), deps);
        r.state = tillScreen ? { till: { role: 'keeper' }, screen: 'till' } : { till: null, screen: 'home' };
        r.syncInbox = () => {};
        r.reqEarlyEnd = () => {}; r.fcSheetGone = () => {}; r.riderWhenSeen = () => {};
        r.pinLock = function () { if (this.inboxWakeStop) this.inboxWakeStop(); this._pinLocked = true; };
        r.pinUnlocked = () => new Promise((res) => { unlock = res; });
        // the route back under the lock: the till catches up (wallet), the Ecash ID's listen is owed (its gate is shut by the lock)
        r.setUpAfterReturn = () => { T.tillCatchUp(); if (!W._cashuIdGate()) owed = true; else said.push('cid'); };
        r.wakeWork = function () { this.inboxWake(); };
        r.cidWake = () => { if (!r._pinLocked) said.push('cid'); };
        r.watchWake();
        wake(40);
        await tick(0);
        // (the wait runs out while the lock is still up: the Ecash ID listens once Foxy is unlocked, not never)
        if (waitRunsOutLocked) {
          timers.filter((x) => x.live && x.ms >= 5000 && x.ms <= 60000).forEach((x) => { x.live = false; x.f(); });
          ok(said.indexOf('cid') < 0, 'M1: a wait that runs out under the lock opens nothing under it', JSON.stringify(said));
        }
        // the unlock (10-pin.js `unlocked`): the gate first, then wakeWork
        r._pinLocked = false;
        W.cashuIdGateOpened();
        unlock();
        await tick(5);
        const now = said.slice();
        const both = now.indexOf('till') >= 0 && now.indexOf('cid') >= 0;
        if (waitRunsOutLocked) {
          ok(now.indexOf('cid') >= 0, 'M1: and once unlocked, the Ecash ID listens (its wait has run)', JSON.stringify(now));
          continue;
        }
        ok(!both, 'M1: a locked return ' + (tillScreen ? 'to a keeper’s till screen' : 'with cashier codes and no till screen')
          + ': the two inboxes are not opened in the same moment', JSON.stringify(now));
        const waiting = timers.filter((x) => x.live && x.ms >= 5000 && x.ms <= 60000);
        waiting.forEach((x) => { x.live = false; x.f(); });
        ok(said.indexOf('till') >= 0 && said.indexOf('cid') >= 0, 'M1: and both are open once the wait has run', JSON.stringify(said));
        // put away: the wait is let go (`putAway` → `inboxWakeStop`)
        wake(40);
        const live = timers.filter((x) => x.live && x.ms >= 5000);
        if (r.inboxWakeStop) r.inboxWakeStop();
        ok(live.length === 1 && !live[0].live && !r._cidWakeT && !r._tillListenT, 'M1: put away, the return’s wait is let go', String(live.length));
      }
    } finally { global.setTimeout = realSet; global.clearTimeout = realClear; }
    ok(/if \(this\.inboxWakeStop\) this\.inboxWakeStop\(\);/.test(methodSrc(app('07-history-tokens-mints.js'), 'putAway'))
      && /if \(this\.inboxWakeStop\) this\.inboxWakeStop\(\);/.test(methodSrc(app('10-pin.js'), 'pinLock')),
      'M1: putAway and pinLock let the return’s waits go');
  });

  /* ---- LOW-5 (review of b32/ext-general): the route comes back after the return's wait has run out ----
   * The inbox asked at the return opens as the route returns (the phone's socket goes through Tor as soon as Tor can carry
   * it), and the wallet's route-up (`cidOnRoute`) opens the Ecash ID's then too. A wait that ran out with no route would
   * open in that same moment, so it waits again from the route's return. The app's privacy watcher runs before the wallet's
   * route-up listens (11-routing.js `_privacy`), and calls `inboxWakeRoute` first. */
  await section('LOW-5', async () => {
    const recv = app('12-receive.js');
    const has = (n) => new RegExp('^  ' + n + '\\(', 'm').test(recv);
    const R = new Function('return class { ' + ['inboxWake', 'cidWakeWait', 'inboxWakeArm', 'inboxWakeStop']
      .concat(has('inboxWakeEnd') ? ['inboxWakeEnd'] : []).concat(has('inboxWakeRoute') ? ['inboxWakeRoute'] : [])
      .map((n) => methodSrc(recv, n)).join('') + methodSrc(app('26m-till.js'), 'tillWake') + ' }')();
    const boot = app('15-paid-wake-keyboard.js');
    const gateOf = (name) => {
      const m = new RegExp('W\\.' + name + ' = \\(\\) => ([^;]+);').exec(boot);
      return m ? new Function('return function () { return ' + m[1] + '; }')() : null;
    };
    const cidGate = gateOf('_cashuIdGate'), tillGate = gateOf('_tillGate');
    const tillSrc = wallet('08d-till.js');
    const timers = [];
    const realSet = global.setTimeout, realClear = global.clearTimeout;
    global.setTimeout = (f, ms) => { const t = { f, ms, live: true }; timers.push(t); return t; };
    global.clearTimeout = (t) => { if (t && typeof t === 'object') t.live = false; };
    const runWaits = () => timers.filter((x) => x.live && x.ms >= 5000 && x.ms <= 60000).forEach((x) => { x.live = false; x.f(); });
    try {
      for (const [tillScreen, routeBeforeWait] of [[true, false], [false, false], [true, true], [false, true]]) {
        timers.length = 0;
        const said = [];
        let route = false, owed = false, tillPending = false;
        const r = new R();
        const W = {
          tillPasses: () => [{ id: 'x' }], routeOpen: () => route, tillDeliver: () => {},
          // the phone's till inbox: asked with no route, its socket waits in Tor and opens as the route comes back
          tillListen: () => { if (route) said.push('till'); else tillPending = true; },
        };
        // the wallet's `cidListenIfOpen`: listens with its gate open and a route, owed otherwise
        const cidListen = () => { if (W._cashuIdGate() && route) { owed = false; said.push('cid'); } else owed = true; };
        W.cashuIdGateOpened = () => { if (owed) cidListen(); };
        W._cashuIdGate = () => cidGate.call(r);
        W._tillGate = () => (tillGate ? tillGate.call(r) : true);
        global.window = { crypto: globalThis.crypto, FoxyWallet: W };
        const T = liftAuto(tillSrc, ['tillCatchUp', 'tillGateOpen'], { FoxyWallet: W, tillOutboxRows: () => [], tillUnsent: () => false,
          tillPassRows: () => [{ id: 'x' }], tillInboxRows: () => [], writeOffPending: () => false, console });
        r.state = tillScreen ? { till: { role: 'keeper' }, screen: 'till' } : { till: null, screen: 'home' };
        r.syncInbox = () => {};
        r.cidWake = () => cidListen();
        // the route's return as the wallet runs it: the app's watcher first, then the phone's waiting socket, then `cidOnRoute`;
        // the connect's catch-up after it (`tillCatchUp`)
        const routeUp = () => {
          route = true;
          if (r.inboxWakeRoute) r.inboxWakeRoute();
          if (tillPending) { tillPending = false; said.push('till'); }
          cidListen();
          T.tillCatchUp();
        };
        // a return with no route yet (unlocked)
        r.inboxWake();
        if (routeBeforeWait) {
          // a normal return: the route is back well inside the wait, which then runs as it was set, no longer
          routeUp();
          const one = said.slice();
          ok(one.length === 1 && timers.filter((x) => x.live && x.ms >= 5000).length === 1,
            'LOW-5: a route back inside the wait (' + (tillScreen ? 'till screen' : 'no till screen') + '): one inbox, the other still waiting as set',
            JSON.stringify(one));
          runWaits();
          ok(said.indexOf('till') >= 0 && said.indexOf('cid') >= 0 && timers.filter((x) => x.live && x.ms >= 5000).length === 0,
            'LOW-5: and the other opens when that same wait ends, nothing drawn again', JSON.stringify(said));
          continue;
        }
        // the wait runs out while the route is still down
        runWaits();
        routeUp();
        const now = said.slice();
        ok(!(now.indexOf('till') >= 0 && now.indexOf('cid') >= 0),
          'LOW-5: the route back after the wait ran out (' + (tillScreen ? 'till screen' : 'no till screen') + '): the two inboxes do not open in the same moment',
          JSON.stringify(now));
        const again = timers.filter((x) => x.live && x.ms >= 5000 && x.ms <= 60000);
        ok(again.length === 1, 'LOW-5: the one that waited waits again, 5 to 60 seconds from the route’s return', JSON.stringify(again.map((x) => x.ms)));
        runWaits();
        ok(said.indexOf('till') >= 0 && said.indexOf('cid') >= 0, 'LOW-5: and both are open once it has run', JSON.stringify(said));
        // put away meanwhile: nothing left held
        r._inboxRouteWait = { armed: {}, which: 'cid' };
        r.inboxWakeStop();
        ok(!r._inboxRouteWait, 'LOW-5: put away, a wait held for the route is let go');
      }
    } finally { global.setTimeout = realSet; global.clearTimeout = realClear; }
    // the app's watcher calls it first, and the wallet calls the watcher before its route-up listens
    const watcher = /W\.onPrivacy\(\(\) => \{([\s\S]*?)\n        \}\);/.exec(app('06-wallet-boot-and-restore.js'));
    const routing = wallet('11-routing.js'), pAt = routing.indexOf('_privacy: function');
    const priv = pAt < 0 ? '' : routing.slice(pAt, routing.indexOf('\n    },', pAt));
    ok(!!watcher && /^\s*(\/\*[\s\S]*?\*\/\s*)?if \(this\.inboxWakeRoute\) this\.inboxWakeRoute\(\);/.test(watcher[1])
      && priv.indexOf('FoxyWallet._onPrivacy(') >= 0 && priv.indexOf('FoxyWallet._onPrivacy(') < priv.indexOf('cidOnRoute()'),
      'LOW-5: the privacy watcher calls inboxWakeRoute first, and runs before the wallet’s route-up listens');
  });

  /* ---- wake: the wake's own listen only with the route open and the lock off ---- */
  await section('wake', async () => {
    const K = new Function('return class { ' + methodSrc(app('26o-cashu-id.js'), 'cidWake') + ' }')();
    const k = new K();
    let listens = 0;
    let route = false;
    global.window = { FoxyWallet: { cashuIdListen: () => { listens += 1; }, cashuIdDeliver: () => {}, routeOpen: () => route } };
    k.refreshBalance = () => {}; k.loadHistory = () => {};
    k.cidWake();
    ok(listens === 0, 'wake: no listen with the route down (the route’s return listens)', String(listens));
    route = true; k._pinLocked = true;
    k.cidWake();
    ok(listens === 0, 'wake: no listen with the lock up', String(listens));
    k._pinLocked = false;
    k.cidWake();
    ok(listens === 1, 'wake: a listen unlocked with the route open', String(listens));
    const boot = app('15-paid-wake-keyboard.js');
    ok(/W\._cashuIdGate = \(\) => !this\._pinLocked && !this\._cidWakeT( && [^;]*)?;/.test(boot), 'wake: the app tells the wallet what holds the listen back');
  });

  /* ---- now: the swap on the circuit kept ready, its spent check kept ---- */
  await section('now', async () => {
    const take = fnSrc(wallet('08e-cashu-id.js'), 'cidTakeIn');
    ok(/requestTurned\(mint, unit, away, function \(\) \{ return FoxyWallet\.receiveToken\(token, \{ memo: memo, away: away, now: !d\.quiet, runKind: 'ecash-id' \}\); \}\)/.test(take), 'now: a fresh delivery’s swap goes on the circuit kept ready');
    ok(!/noPrecheck/.test(take.replace(/\/\*[\s\S]*?\*\//g, '')), 'now: the mint’s spent check is never skipped');
  });

  /* ---- log: front to landed ---- */
  await section('log', async () => {
    const lines = [];
    const deps = { cidFrontAt: Date.now() - 4200, console: { log: (s) => lines.push(s) } };
    const L = liftAuto(wallet('08e-cashu-id.js'), ['cidLandedSaid'], deps);
    L.cidLandedSaid('a payment landed');
    ok(/^\[foxy\] ecash id: a payment landed 4\.\d s after Foxy came to the front$/.test(lines[0] || ''), 'log: the seconds from the front to the landing', lines[0]);
    const take = fnSrc(wallet('08e-cashu-id.js'), 'cidTakeIn');
    ok(/a payment was taken in at[^\n]*\n\s*cidLandedSaid\('a payment landed'\);/.test(take), 'log: said as each payment is taken in');
    const sc = wallet('23-screen-capture.js');
    ok(/if \(trip\) cidFrontNow\(\);/.test(sc), 'log: the clock starts as Foxy comes to the front from a real trip away');
  });

  /* ---- flag: only a payment to an Ecash ID tells the phone so (review 2 of b30/return-speed, M1) ---- */
  await section('flag', async () => {
    const asked = [];
    const D = liftAuto(wallet('07-request-delivery.js'), ['deliverOverNostr'], {
      bridgeAsk: (action, body) => { asked.push({ action, body }); return Promise.resolve('2'); },
      console: { log: () => {} },
    });
    await D.deliverOverNostr('nprofile1x', '{}', true);
    await D.deliverOverNostr('nprofile1y', '{}');
    ok(asked[0] && asked[0].body.ecashId === true, 'flag: a payment to an Ecash ID tells the phone so', JSON.stringify(asked[0]));
    ok(asked[1] && !('ecashId' in asked[1].body) && Object.keys(asked[1].body).join() === 'target,body',
      'flag: any other send goes as before, with no flag', JSON.stringify(asked[1]));
    // the two sends to an Ecash ID's day keys (the first wrap and the next day's) say so, and no other send does
    const sent = [];
    const row = { id: 'r1', token: 'cashuB', E: 'e', to: 'aa', state: 'out', lockUntil: 9e9, aheadAt: 1, aheadDay: 6 };
    const deps = {
      cidSending: null, cidAheadSending: null, cidOutboxRows: () => [row], cidDue: () => true, cidAheadDue: () => true,
      routeOpen: () => true, cidDay: () => 5, cidDropTarget: (to, day) => 'drop:' + to + ':' + day, cidBody: () => '{}',
      deliverOverNostr: function () { sent.push(Array.prototype.slice.call(arguments)); return new Promise(() => {}); },
    };
    const C = liftAuto(wallet('08e-cashu-id.js'), ['cidDeliverAll', 'cidAheadAll'], deps);
    C.cidDeliverAll(); C.cidAheadAll();
    await wait(20);
    ok(sent.length === 2 && sent.every((x) => /^drop:/.test(x[0]) && x[2] === true), 'flag: the first wrap and the next day’s go flagged', JSON.stringify(sent));
    const all = ['07-request-delivery.js', '08d-till.js', '08e-cashu-id.js', '08j-card-delivery.js', '08k-card-dropoff.js', '20-helpers.js']
      .map((f) => wallet(f)).join('\n');
    const calls = all.match(/deliverOverNostr\([^\n]*/g) || [];
    // (the flag is the third argument, `true`; a fourth, the beta report's `said`, may follow it: `deliverOverNostr(t, b, true, said)`)
    const flagged = calls.filter((c) => /,\s*true(?:,\s*[A-Za-z_$][\w$]*)?\)\.then/.test(c));
    ok(flagged.length === 2 && flagged.every((c) => /cidDropTarget\(/.test(c)), 'flag: only the sends to an Ecash ID’s day keys are flagged', flagged.join(' | '));
  });

  console.log(failed ? '\n' + failed + ' failed' : '\nall return speed checks pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW', (e && e.stack) || e); process.exit(1); });
