'use strict';
/* Build 35 Step 2 regression suite: real behavior checks for card price verification,
 * card walk items (E3-E6, E11, E14, E15), wallet/books money items (A4, A6, A7, C3-C7, C9,
 * D2 by melt id, D3, D4), and SIM-WALK H2-H5 / UI items. */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { loadReal, fakeMint, nativePhone, PHONE_WORDS } = require('./harness');

const ROOT = process.env.FOXY_TEST_ROOT || path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let pass = 0, fail = 0;
async function check(name, fn) {
  try {
    await fn();
    pass += 1;
    console.log('ok   ', name);
  } catch (e) {
    fail += 1;
    console.error('FAIL ', name, '—', e && e.message ? e.message : e);
  }
}

const win = {};
function loadAppProto() {
  const src = read('build/foxy-app.js');
  const m = src.match(/class\s+Component\s+extends\s+DCLogic\s*\{/);
  assert(m, 'Component class found');
  const wrapped = 'class DCLogic {};\n' + src + '\nreturn Component;';
  const Component = new Function('window', 'document', 'localStorage', 'navigator', wrapped)(
    win, global.document || { getElementById: () => null }, { getItem: () => null, setItem: () => {}, removeItem: () => {} }, {}
  );
  return Component.prototype;
}

function makePage(opts) {
  const phone = nativePhone({ words: PHONE_WORDS });
  let mint = null;
  const reply = (w, id, text, err) => setTimeout(() => w.FoxyWallet._scanResult(id, text, err), 0);
  const ctx = loadReal({
    bridge: (w, m) => {
      if (m.action === 'mintRequest') {
        if (opts && opts.onHttp) {
          const custom = opts.onHttp(m);
          if (custom !== undefined) return reply(w, m.id, custom);
        }
        return reply(w, m.id, mint.handle(m));
      }
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => {
      phone.attach(w);
      mint = fakeMint(w, Object.assign({ p2pk: true, units: ['sat', 'usd'] }, (opts && opts.mintOpts) || {}));
    },
  });
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  ctx.mint = () => mint;
  return ctx;
}

(async () => {
  const proto = loadAppProto();
  const markup = read('build/markup.html');
  const legal = read('Web/foxy-legal.js');
  const fcSrc = read('build/app/26f-flashcard.js');

  // ---- 1. Card SEND & DEPOSIT price check (behavior) ----
  await check('Card SEND/DEPOSIT: cross-unit cardAdd verifies price via agreedRate and refuses >2% drift', async () => {
    let agreedCalls = 0, toasted = '', proceeded = false;
    win.FoxyWallet = { agreedRate: () => { agreedCalls += 1; return Promise.resolve(105000); } };
    const app = Object.create(proto);
    app.state = { screen: 'amount', flow: 'cardAdd', unit: 'USD', amount: '10', btcUsd: 100000, fc: { key: 'k1', unit: 'sat' }, balUsdCents: 0 };
    app.fcTypedUnit = () => 'sat';
    app.fcTyped = () => 10000;
    app.setState = (p) => { Object.assign(app.state, typeof p === 'function' ? p(app.state) : p); };
    app.toast = (msg) => { toasted = msg; };
    app.fcAddPin = () => { proceeded = true; };
    app.balNow = () => ({ sats: 50000 });
    app.fcAddAway = () => false;
    app.fcDepCan = () => false;
    app.fcLoadFits = () => ({ ok: true });
    app.fcAmountNext();
    await new Promise((r) => setTimeout(r, 15));
    assert.strictEqual(agreedCalls, 1, 'agreedRate must be called');
    assert.strictEqual(proceeded, false, 'must refuse when price drifted > 2%');
    assert(/price moved/i.test(toasted), 'must inform user price moved: ' + toasted);
    assert.strictEqual(app.state.btcUsd, 105000, 'must update shown btcUsd');
  });

  await check('Card SEND/DEPOSIT: cross-unit cardAdd proceeds when agreedRate matches within 2%', async () => {
    let agreedCalls = 0, proceeded = false;
    win.FoxyWallet = { agreedRate: () => { agreedCalls += 1; return Promise.resolve(100500); } };
    const app = Object.create(proto);
    app.state = { screen: 'amount', flow: 'cardAdd', unit: 'USD', amount: '10', btcUsd: 100000, fc: { key: 'k1', unit: 'sat' }, balUsdCents: 0 };
    app.fcTypedUnit = () => 'sat';
    app.fcTyped = () => 10000;
    app.setState = (p) => { Object.assign(app.state, typeof p === 'function' ? p(app.state) : p); };
    app.toast = () => {};
    app.fcAddPin = () => { proceeded = true; };
    app.balNow = () => ({ sats: 50000 });
    app.fcAddAway = () => false;
    app.fcDepCan = () => false;
    app.fcLoadFits = () => ({ ok: true });
    app.fcAmountNext();
    await new Promise((r) => setTimeout(r, 15));
    assert.strictEqual(agreedCalls, 1, 'agreedRate called once');
    assert.strictEqual(proceeded, true, 'must proceed when price is within 2%');
    // Cached agreed rate (< 60 s old) proceeds synchronously with 0 extra agreedRate() calls
    proceeded = false;
    app.fcAmountNext();
    assert.strictEqual(agreedCalls, 1, 'cached agreed rate under 60s must not re-call agreedRate');
    assert.strictEqual(proceeded, true, 'cached agreed rate under 60s must proceed synchronously');
    // Stale (> 60 s old) asks agreedRate() again
    app._fcAgreed.at = Date.now() - 61000;
    proceeded = false;
    app.fcAmountNext();
    await new Promise((r) => setTimeout(r, 15));
    assert.strictEqual(agreedCalls, 2, 'agreed rate older than 60s must re-verify');
    assert.strictEqual(proceeded, true, 'must proceed after re-verification');
  });

  await check('Card SEND/DEPOSIT: same-unit USD cardAdd skips agreedRate synchronously', async () => {
    let agreedCalls = 0, proceeded = false;
    win.FoxyWallet = { agreedRate: () => { agreedCalls += 1; return Promise.resolve(100000); } };
    const app = Object.create(proto);
    app.state = { screen: 'amount', flow: 'cardAdd', unit: 'USD', amount: '10', btcUsd: 100000, fc: { key: 'k1', unit: 'usd' }, balUsdCents: 5000 };
    app.fcTypedUnit = () => 'usd';
    app.fcTyped = () => 1000;
    app.setState = () => {};
    app.toast = () => {};
    app.fcAddPin = () => { proceeded = true; };
    app.balNow = () => ({ sats: 0 });
    app.fcAddAway = () => false;
    app.fcDepCan = () => false;
    app.fcLoadFits = () => ({ ok: true });
    app.fcAmountNext();
    assert.strictEqual(agreedCalls, 0, 'same-unit must not call agreedRate');
    assert.strictEqual(proceeded, true, 'same-unit must proceed synchronously');
  });

  await check('Card SEND/DEPOSIT: fcAmount prefetches agreedRate via fcWarmPrice so NEXT opens PIN pad synchronously with 0 calls', async () => {
    let agreedCalls = 0, pinShown = false, toasted = '', setStateCalls = 0;
    win.FoxyWallet = { agreedRate: () => { agreedCalls += 1; return Promise.resolve(100500); } };
    const app = Object.create(proto);
    app.state = { screen: 'flashcard', stack: [], flow: '', unit: 'USD', amount: '', btcUsd: 100000, fc: { key: 'k1', unit: 'sat' }, balUsdCents: 0 };
    app.px = () => app.state.btcUsd;
    app.fcUnit = () => app.state.fc.unit;
    app.fcTyped = () => 10000;
    app.setState = (p) => { setStateCalls += 1; Object.assign(app.state, typeof p === 'function' ? p(app.state) : p); };
    app.toast = (m) => { toasted = m; };
    app.fcAddPin = () => { pinShown = true; };
    app.balNow = () => ({ sats: 50000 });
    app.fcAddAway = () => false;
    app.fcDepCan = () => false;
    app.fcLoadFits = () => ({ ok: true });
    // Open amount screen for cross-unit DEPOSIT: prefetches agreedRate without changing the screen
    app.fcAmount('cardAdd');
    const callsAfterOpen = setStateCalls;
    await new Promise((r) => setTimeout(r, 15));
    assert.strictEqual(agreedCalls, 1, 'opening cross-unit cardAdd must prefetch agreedRate once');
    assert.strictEqual(setStateCalls, callsAfterOpen, 'prefetch answer must not change the screen');
    assert.strictEqual(app.state.btcUsd, 100000, 'prefetch must not alter shown btcUsd');
    assert.strictEqual(toasted, '', 'prefetch must not toast');
    // User types dollars and taps NEXT: 0 agreedRate() calls and PIN pad shows synchronously at once
    agreedCalls = 0;
    app.state.amount = '10';
    app.fcAmountNext();
    assert.strictEqual(agreedCalls, 0, 'NEXT after warm prefetch must call agreedRate 0 times');
    assert.strictEqual(pinShown, true, 'PIN pad must show synchronously at once after warm prefetch');
    // Refusal during prefetch on cardSend leaves screen unchanged and NEXT asks again
    app._fcAgreed = null;
    let shouldFail = true;
    win.FoxyWallet = { agreedRate: () => { agreedCalls += 1; return shouldFail ? Promise.reject(new Error('price off')) : Promise.resolve(100000); } };
    app.fcAmount('cardSend');
    const callsAfterSendOpen = setStateCalls;
    await new Promise((r) => setTimeout(r, 15));
    assert.strictEqual(agreedCalls, 1, 'opening cross-unit cardSend must prefetch agreedRate');
    assert.strictEqual(setStateCalls, callsAfterSendOpen, 'failed prefetch must not change the screen');
    assert.strictEqual(toasted, '', 'failed prefetch must not toast');
    assert(!app._fcAgreed, 'failed prefetch must leave _fcAgreed empty');
    shouldFail = false;
    let sendProceeded = false;
    app.fcCheckPrice(() => { sendProceeded = true; });
    await new Promise((r) => setTimeout(r, 15));
    assert.strictEqual(agreedCalls, 2, 'NEXT must ask agreedRate again after failed prefetch');
    assert.strictEqual(sendProceeded, true, 'NEXT must proceed once fresh agreedRate succeeds');
    // Same-unit dollar card DEPOSIT does not prefetch
    app._fcAgreed = null;
    agreedCalls = 0;
    app.state.fc = { key: 'k2', unit: 'usd' };
    app.fcAmount('cardAdd');
    await new Promise((r) => setTimeout(r, 15));
    assert.strictEqual(agreedCalls, 0, 'same-unit USD cardAdd must not prefetch agreedRate');
  });

  await check('Card SEND/DEPOSIT: fcCheckPrice catches sync throw and stops when shown === 0', async () => {
    let toasted = '', proceeded = false;
    win.FoxyWallet = { agreedRate: () => { throw new Error('sync boom'); } };
    const app = Object.create(proto);
    app.state = { screen: 'amount', btcUsd: 100000 };
    app.toast = (m) => { toasted = m; };
    app.setState = (p) => Object.assign(app.state, p);
    app.fcCheckPrice(() => { proceeded = true; });
    await new Promise((r) => setTimeout(r, 15));
    assert.strictEqual(app._fcPriceChecking, false, 'must reset _fcPriceChecking after sync throw');
    assert(/Could not verify/i.test(toasted), 'must toast error after sync throw');
    toasted = ''; proceeded = false;
    app.state.btcUsd = 0;
    win.FoxyWallet = { agreedRate: () => Promise.resolve(95000) };
    app.fcCheckPrice(() => { proceeded = true; });
    await new Promise((r) => setTimeout(r, 15));
    assert.strictEqual(proceeded, false, 'must not proceed immediately when shown was 0');
    assert.strictEqual(app.state.btcUsd, 95000, 'must update btcUsd');
    assert(/Bitcoin price loaded/i.test(toasted), 'must tell user price loaded: ' + toasted);
  });

  // ---- 2. Card walk E3, E4, E5, E6, E14, E15 (behavior) ----
  await check('E3: syncTill keeps currency screen open when currencyFlow is card', () => {
    let reset = false;
    const app = Object.create(proto);
    app.TILL_SCREENS = ['amount', 'confirm', 'paid', 'history'];
    app.state = { till: { role: 'keeper', unit: 'both' }, screen: 'currency', currencyFlow: 'card', flow: 'receive' };
    app.setState = () => { reset = true; };
    app.homeState = () => ({ screen: 'amount' });
    app.tillTipSync = null;
    app.syncTill({});
    assert.strictEqual(reset, false, 'syncTill must not kick out card currency picker');
  });

  await check('E4: fcLimitReached CANCEL calls fcTapClose', () => {
    let closed = false, spec = null;
    const app = Object.create(proto);
    app.blockedCard = (k, s) => { spec = s; };
    app.fcTapClose = () => { closed = true; };
    app.fcLimitReached(() => {});
    assert(spec && spec.shut && typeof spec.shut.tap === 'function', 'CANCEL must have tap handler');
    spec.shut.tap();
    assert.strictEqual(closed, true, 'CANCEL tap must call fcTapClose');
  });

  await check('E5 (wallet behavior): cardsList separates byUnit without mixing cents and sats', async () => {
    const ctx = makePage();
    await ctx.W.connect('https://m.test', null, null, { remember: true });
    const now = Math.floor(Date.now() / 1000);
    ctx.storage.setItem('foxy.flashcard.cards', JSON.stringify({
      cardDual: {
        key: 'cardDual', mint: 'https://m.test', unit: 'usd',
        pieces: [
          { amount: 500, unit: 'usd', locktime: now - 60, secret: 's1', C: '02' + '11'.repeat(32), id: '00' },
          { amount: 48438, unit: 'sat', locktime: now - 60, secret: 's2', C: '02' + '22'.repeat(32), id: '01' },
        ],
      },
      cardBtcOnly: {
        key: 'cardBtcOnly', mint: 'https://m.test', unit: 'usd',
        pieces: [
          { amount: 48438, unit: 'sat', locktime: now - 60, secret: 's3', C: '02' + '33'.repeat(32), id: '01' },
        ],
      },
    }));
    const list = ctx.W.cardsList();
    const dual = list.find((c) => c.key === 'cardDual');
    const btcOnly = list.find((c) => c.key === 'cardBtcOnly');
    assert(dual && dual.byUnit, 'dual card must carry byUnit');
    assert.strictEqual(dual.byUnit.usd, 500, 'usd cents kept separate');
    assert.strictEqual(dual.byUnit.sat, 48438, 'sats kept separate');
    assert.strictEqual(dual.amount, 500, 'card main-unit amount must not mix sats into cents');
    assert(btcOnly && btcOnly.byUnit && btcOnly.byUnit.usd === 0 && btcOnly.byUnit.sat === 48438, 'USD card holding only BTC exposes sat balance in byUnit');
  });

  await check('E5/E6 (app behavior): fcLostRows, fcSpentWords, fcOwesParts, fcTakeBack r.also', async () => {
    const app = Object.create(proto);
    app.fcSats = (n, u) => (u === 'usd' ? '$' + (n / 100).toFixed(2) : n + ' sats');
    const spent = app.fcSpentWords({ unit: 'usd', check: { spent: 27000, spentIn: { usd: 2000, sat: 25000 } } });
    assert(spent.includes('$20.00') && spent.includes('25000 sats'), 'fcSpentWords: ' + spent);

    app.FC_OWES = { wait: 'waiting' };
    app.fcAmt = (p) => p.amount || 0;
    app.fcBoth = (n, u) => (u === 'usd' ? '$' + (n / 100).toFixed(2) : n + ' sats');
    const parts = app.fcOwesParts({ hasRecord: true, pin: 'ok', unit: 'usd', owes: { parts: [{ amount: 7009, unit: 'sat', state: 'wait' }] } });
    assert.strictEqual(parts[0].figure, '7009 sats');

    app.fcW = () => ({
      cardsList: () => [{
        key: 'c1', unit: 'usd', amount: 0, sats: 48438, byUnit: { usd: 0, sat: 48438 },
        first: 1000, date: 1000, due: true, takenBack: 0, sent: 0, sentAt: 0, sentDue: false, checkAgain: false,
      }],
      cardTakeBack: () => Promise.resolve({ unit: 'usd', amount: 0, also: [{ unit: 'sat', amount: 48438 }] }),
    });
    app._fcAtMint = { c1: { unit: 'usd', amount: 0, unsure: 0, unknown: 0, byUnit: { usd: 0, sat: 48438 }, unsureByUnit: { usd: 0, sat: 0 }, unknownByUnit: { usd: 0, sat: 0 } } };
    app.fcUnitOf = (x) => x.unit || 'sat';
    app.fcNameKept = () => true;
    app.fcName = () => 'My Card';
    app.fcPrice = (n, u) => (u === 'usd' ? '$' + (n / 100).toFixed(2) : n + ' sats');
    app.fcLockLeft = () => '1 Day';
    const rows = app.fcLostRows();
    assert.strictEqual(rows[0].ready, true, 'USD card with 0 USD + 48,438 sats must be Ready');
    assert(rows[0].sub.includes('48438 sats'), 'lost row sub: ' + rows[0].sub);

    let blocked = false, paidState = null;
    app.state = { screen: 'fcLost', stack: [], recv: {} };
    app.offlineNow = () => false;
    app.stageScreen = () => {};
    app.hideStage = () => {};
    app.txIsNew = () => {};
    app.refreshBalance = () => {};
    app.loadHistory = () => {};
    app.forceUpdate = () => {};
    app.fcBackOpen = () => '';
    app.blockedCard = () => { blocked = true; };
    app.setState = (fn) => { paidState = typeof fn === 'function' ? fn(app.state) : fn; };
    app.toast = () => {};
    app.fcTakeBack('c1');
    await new Promise((r) => setTimeout(r, 15));
    assert.strictEqual(blocked, false, 'fcTakeBack must not report empty when r.also restored sats');
    assert(paidState && paidState.paidSays === 'RESTORED' && paidState.paidUnit === 'sat' && paidState.paidAmount === 48438, 'must restore 48438 sats');
  });

  await check('E14: tillHistory excludes memo "from card" rows', () => {
    const app = Object.create(proto);
    app.state = {
      till: { role: 'keeper', since: 1000 },
      history: [{ label: 'TODAY', items: [
        { dir: 'in', atMs: 2000, memo: 'from card', sats: 27000, time: '1:00 PM' },
        { dir: 'in', atMs: 2000, memo: 'till', sats: 3000, time: '1:01 PM' },
      ] }],
    };
    app.tillRole = () => 'keeper';
    app.tillMintsNow = () => [];
    app.tillSaleRowText = () => '';
    app.rowTitle = (t) => t.memo;
    app.money = (n) => ({ main: n + ' sats', sub: '' });
    app.txFiat = () => 0;
    const out = app.tillHistory({ s: app.state, sc: 'history' });
    const grp = out.historyGroups || out.histGroups || [];
    const count = grp.reduce((n, g) => n + g.items.length, 0);
    assert.strictEqual(count, 1, 'from card withdrawal must not appear in till takings');
  });

  // ---- 3. Wallet & books money items (behavior) ----
  await check('C3 (wallet behavior): sendAllPlan splits capped LNURL into multiple legs totaling full pile', async () => {
    const META = JSON.stringify([['text/plain', 'capped']]);
    const invoiceFor = (prefix, text) => {
      const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
      const hash = require('crypto').createHash('sha256').update(text, 'utf8').digest();
      const words = [];
      let acc = 0, bits = 0;
      for (const b of hash) {
        acc = (acc << 8) | b; bits += 8;
        while (bits >= 5) { bits -= 5; words.push((acc >> bits) & 31); }
        acc &= (1 << bits) - 1;
      }
      if (bits) words.push((acc << (5 - bits)) & 31);
      return prefix + [0, 0, 0, 0, 0, 0, 0, 23, 1, 20].concat(words, new Array(104).fill(0)).map((v) => CHARSET[v]).join('') + 'qqqqqq';
    };
    const ctx = makePage({
      onHttp: (m) => {
        if (/^https:\/\/cap\.test\/\.well-known\/lnurlp\//.test(String(m.url))) {
          return '200\n' + JSON.stringify({ tag: 'payRequest', callback: 'https://cap.test/cb', minSendable: 1000, maxSendable: 20000000, metadata: META });
        }
        if (/^https:\/\/cap\.test\/cb/.test(String(m.url))) {
          const msat = Number(/amount=(\d+)/.exec(String(m.url))[1]);
          return '200\n' + JSON.stringify({ pr: invoiceFor('lnbc' + Math.round(msat / 100) + 'n1', META) });
        }
        return undefined;
      },
    });
    await ctx.W.connect('https://m.test', null, null, { remember: true });
    const inv = await ctx.W.invoice(50000, '');
    await ctx.W.claim(inv.hash);
    const plan = await ctx.W.sendAllPlan({ kind: 'ln', to: 'alice@cap.test' }, [{ m: 'https://m.test', u: 'sat' }]);
    assert(plan && Array.isArray(plan.legs), 'plan must have legs');
    assert(plan.legs.length >= 3, '50,000 sats at 20,000 cap must plan >= 3 legs, got ' + plan.legs.length);
    const sumGet = plan.legs.reduce((n, l) => n + (Number(l.get) || 0), 0);
    assert(sumGet > 40000, 'planned total must cover full balance, not just first 20,000 cap; got ' + sumGet);
  });

  await check('C4 (wallet + app behavior): saRecover computes run.got from completed legs and saDoneSpec shows it', async () => {
    const ctx = makePage();
    await ctx.W.connect('https://m.test', null, null, { remember: true });
    ctx.storage.setItem('foxy.sendall', JSON.stringify({
      v: 1, id: 'run-c4', state: 'running', dest: { kind: 'ln', to: 'a@b.test' },
      legs: [
        { m: 'https://m.test', u: 'sat', op: 'ln', amt: 15000, get: 15000, fee: 5, st: 'paid' },
        { m: 'https://m.test', u: 'sat', op: 'ln', amt: 10000, get: 0, st: 'going' },
      ],
    }));
    const rec = ctx.W.sendAllState();
    assert(rec && rec.got && rec.got.sat === 15000, 'saRecover must populate run.got.sat = 15000, got ' + JSON.stringify(rec && rec.got));
    const app = Object.create(proto);
    app.state = { saPlan: null, saRun: { state: 'stopped', legs: [{ m: 'https://m.test', u: 'sat', op: 'ln', get: 15000, st: 'paid' }] } };
    app.SA_ST = { paid: 'SENT', going: 'SENDING', unknown: 'UNKNOWN' };
    app.saLook = (x) => x;
    app.saCidUnsent = () => false;
    app.saDestText = () => 'a@b.test';
    app.mintNameOf = (m) => m;
    app.saFig = (n, u) => n + ' ' + u;
    app.saFigs = (o) => Object.keys(o || {}).map((k) => o[k] + ' ' + k).join(' + ');
    app.saWhy = (w) => w || '';
    app.cfRow = (label, value, opt) => Object.assign({ label, value }, opt || {});
    app.saGotSoFar = proto.saGotSoFar;
    const spec = app.saDoneSpec();
    assert(spec && JSON.stringify(spec).includes('15000'), 'saDoneSpec must show 15000 even when r.got is missing');
  });

  await check('C5 (app behavior): runTransfer catch checks pendingMoves/movePaid and refuses to offer TRY AGAIN after money left', async () => {
    let toasted = '';
    win.FoxyWallet = {
      connect: () => Promise.resolve(),
      moveRun: () => Promise.reject(new Error('The mint did not answer.')),
      pendingMoves: () => [{ mintQuote: 'q-c5-1', amount: 3000 }],
      reason: (e) => e.message,
    };
    const app = Object.create(proto);
    app.state = {
      trFrom: 'https://a.test', trTo: 'https://b.test', trSats: 3000,
      trPlan: { from: 'https://a.test', to: 'https://b.test', net: 3000, amount: 3000, unit: 'sat', mintQuote: { quote: 'q-c5-1' } },
      trBusy: false,
    };
    app.refuseSwitchWhileBusy = () => false;
    app.foxUp = () => false;
    app.showMelt = () => {};
    app.hideMelt = () => {};
    app.setState = (p) => Object.assign(app.state, typeof p === 'function' ? p(app.state) : p);
    app.mintNameOf = (m) => m;
    app.refreshBalance = () => {};
    app.loadHistory = () => {};
    app.toast = (m) => { toasted = m; };
    app.runTransfer();
    await new Promise((r) => setTimeout(r, 20));
    assert(!app.state.trErr, 'must NOT set trErr (TRY AGAIN) when move is already in pendingMoves: ' + app.state.trErr);
    assert.strictEqual(app.state.screen, 'home', 'must return home instead of offering TRY AGAIN');
    assert(/on its way/i.test(toasted), 'must tell user money is on its way: ' + toasted);
  });

  await check('C7 (behavior): swapAwait sweeps quotes and post-melt sweepQuotes claims swap invoice in same pass', async () => {
    let sweptQuotes = 0, polls = 0;
    win.FoxyWallet = {
      sweepMelts: () => Promise.resolve([]),
      sweepQuotes: () => { sweptQuotes += 1; return Promise.resolve([]); },
      recoverSwaps: () => Promise.resolve([]),
      unitSwapsPending: () => (++polls <= 2 ? [{ id: 'sw1' }] : []),
    };
    const app = Object.create(proto);
    app.SWAP_WAIT_MS = 200;
    app.SWAP_WAIT_STEP_MS = 5;
    app.state = { screen: 'swapConfirm' };
    app.setState = (p) => Object.assign(app.state, typeof p === 'function' ? p(app.state) : p);
    app.refreshBalance = () => {};
    app.loadHistory = () => {};
    await app.swapAwait({ id: 'sw1' });
    assert(sweptQuotes >= 1, 'swapAwait must call W.sweepQuotes()');
  });

  await check('A4 & C9 (app behavior): makeUsdToken watches token and USD reclaim toasts dollars', async () => {
    let watched = null, toasted = '';
    win.FoxyWallet = {
      sendToken: () => Promise.resolve({ token: 'cashuB...', hash: 'tok-usd-1', swapped: true, amount: 325 }),
      takeBackToken: () => Promise.resolve({ unit: 'usd', amount: 1500, sats: 0, host: 'm.test', here: true }),
      tag: () => {},
    };
    const app = Object.create(proto);
    app.state = { screen: 'amount', unit: 'USD', amount: '3.25', note: '' };
    app.offlineNow = () => false;
    app.showMelt = () => {};
    app.hideMelt = () => {};
    app.setState = (p) => Object.assign(app.state, typeof p === 'function' ? p(app.state) : p);
    app.refreshBalance = () => {};
    app.loadHistory = () => {};
    app.walletReady = () => {};
    app.needScanStage = () => {};
    app.watchToken = (amt, hash, off) => { watched = { amt, hash, off }; };
    app.unitMoney = (n, u) => (u === 'usd' ? '$ ' + (n / 100).toFixed(2) : n + ' sats');
    app.group = (n) => String(n);
    app.toast = (m) => { toasted = m; };
    app.makeUsdToken(325);
    await new Promise((r) => setTimeout(r, 15));
    assert.deepStrictEqual(watched, { amt: 325, hash: 'tok-usd-1', off: false }, 'A4: makeUsdToken must call watchToken');

    app.reclaimFromTx('cashuB...', 'tok-usd-1');
    await new Promise((r) => setTimeout(r, 15));
    assert.strictEqual(toasted, 'Took back $ 15.00', 'C9: USD reclaim must toast dollars, got: ' + toasted);
  });

  await check('A6 (behavior): histAudit and histAuditUsd set aside trustedWaiting without counting atRisk as settled', () => {
    const app = Object.create(proto);
    app.state = {
      balSats: 1500, balUsdCents: 150, balAt: 'https://m.test', balUsdAt: 'https://m.test',
      historyAt: 'https://m.test', historyComplete: true, fresh: false,
      history: [{ label: 'TODAY', items: [
        { dir: 'in', sats: 1500, atRisk: true, trusted: true, unit: 'sat', hash: 'tr1' },
        { dir: 'in', amount: 150, atRisk: true, trusted: true, unit: 'usd', hash: 'tr2' },
      ] }],
    };
    app.balNow = () => ({ sats: app.state.balSats });
    app.histStale = () => false;
    app.arrivingBucket = () => ({ byHash: new Map(), amount: 0, count: 0 });
    app.recoveringSats = () => 0;
    app.topUpFeeSats = () => 0;
    app.meltingIn = () => 0;
    app.txTotalOut = (t) => t.sats || 0;
    win.FoxyWallet = {
      mintUrl: 'https://m.test',
      trustedWaiting: () => [
        { id: 'tr1', sats: 1500, amount: 1500, unit: 'sat', mint: 'https://m.test' },
        { id: 'tr2', sats: 0, amount: 150, unit: 'usd', mint: 'https://m.test' },
      ],
    };
    const satRes = app.histAudit();
    const usdRes = app.histAuditUsd();
    assert.strictEqual(satRes.off, 0, 'offline trusted sat token must not trigger DOES NOT ADD UP: ' + satRes.off);
    assert.strictEqual(usdRes.off, 0, 'offline trusted usd token must not trigger DOES NOT ADD UP: ' + usdRes.off);
    // Genuine discrepancy beyond trustedWaiting is still caught!
    app.state.balSats = 1550;
    assert.strictEqual(app.histAudit().off, 50, 'genuine +50 sat discrepancy must still be reported');
    // Without trustedWaiting, atRisk row moves nothing (audit.js invariant)
    win.FoxyWallet = { mintUrl: 'https://m.test' };
    app.state.balSats = 100;
    app.state.history = [{ label: 'TODAY', items: [
      { dir: 'in', sats: 25, atRisk: true, unit: 'sat', hash: 'r1' },
      { dir: 'in', sats: 100, unit: 'sat', hash: 'r2' },
    ] }];
    assert.strictEqual(app.histAudit().off, 0, 'atRisk row without trustedWaiting must move nothing');
  });

  await check('A7 (behavior): acceptTarget clears _quotedFor so re-pasting same invoice re-quotes', () => {
    const app = Object.create(proto);
    app.state = { screen: 'send', stack: ['home'] };
    app._quotedFor = 'lnbc1same';
    app._feeClearedFor = 'lnbc1same';
    app.offlineNow = () => true;
    app.connecting = () => true;
    app.cardSendNow = () => false;
    app.setState = (p) => Object.assign(app.state, typeof p === 'function' ? p(app.state) : p);
    win.FoxyWallet = { unwrap: (s) => s, classify: () => 'invoice', amountOf: () => 1000 };
    app.acceptTarget('lnbc1same');
    assert.strictEqual(app._quotedFor, null, 'A7: acceptTarget must clear _quotedFor for re-pasted invoice');
  });

  await check('D2 (wallet behavior): flSentCheck matches pre-swap melt row by quote id AND still reports unexplained fall followed by honest payment within 60s', async () => {
    const now = Date.now();
    const mint = 'https://m.test';

    // Case A: Pre-payment swap before melt — melt step's `before` snapshot has q = 'melt-q-1', row has h = 'melt-q-1' written right after
    const ctxA = makePage();
    ctxA.storage.setItem('foxy.journal.head', JSON.stringify({ v: 1, n: 0, first: 0, seq: 7, last: now, open: {} }));
    ctxA.storage.setItem('foxy.journal.0', JSON.stringify([
      { i: 1, t: now - 20000, k: 'step', op: 'swap', m: mint, bal: { sat: 31250 } },
      { i: 2, t: now - 19500, k: 'done', of: 1, ok: true },
      { i: 3, t: now - 19000, k: 'step', op: 'melt', q: 'melt-q-1', m: mint, bal: { sat: 29139 } },
      { i: 4, t: now - 18000, k: 'done', of: 3, ok: true },
      { i: 5, t: now - 17500, k: 'tx', h: 'melt-q-1', m: mint, dir: 'out', amt: 2100, st: 'success' },
      { i: 6, t: now - 17500, k: 'fee', h: 'melt-q-1', m: mint, amt: 11 },
      { i: 7, t: now - 16000, k: 'snap', why: 'after', m: mint, bal: { sat: 29139 } },
    ]));
    const resA = ctxA.W.findLostSent({ items: [], journal: true, since: now - 30000 });
    assert(!(resA && resA.items && resA.items.some((x) => x.code === 'balance-fell')), 'pre-payment swap + melt matched by quote id must NOT report unexplained fall: ' + JSON.stringify(resA));

    // Case B (reviewer required): Unexplained 2,111 sat fall followed 5 s later by an honest payment within 60 s MUST STILL BE REPORTED!
    const ctxB = makePage();
    ctxB.storage.setItem('foxy.journal.head', JSON.stringify({ v: 1, n: 0, first: 0, seq: 5, last: now, open: {} }));
    ctxB.storage.setItem('foxy.journal.0', JSON.stringify([
      { i: 1, t: now - 20000, k: 'snap', why: 'launch', m: mint, bal: { sat: 31250 } },
      { i: 2, t: now - 15000, k: 'snap', why: 'after', m: mint, bal: { sat: 29139 } },
      { i: 3, t: now - 10000, k: 'tx', h: 'honest-pay-2', m: mint, dir: 'out', amt: 2100, st: 'success' },
      { i: 4, t: now - 10000, k: 'fee', h: 'honest-pay-2', m: mint, amt: 11 },
      { i: 5, t: now - 8000, k: 'snap', why: 'after', m: mint, bal: { sat: 27028 } },
    ]));
    const resB = ctxB.W.findLostSent({ items: [], journal: true, since: now - 30000 });
    const fellB = resB && Array.isArray(resB.items) && resB.items.find((x) => x.code === 'balance-fell');
    assert(fellB && fellB.amount === 2111, 'unexplained fall followed by honest payment within 60s MUST be reported as balance-fell of 2111, got: ' + JSON.stringify(resB));
  });

  await check('D3 (app behavior): scanSeedRows catches sync assertRoute throw and clears rsBusy', async () => {
    let ended = false;
    win.FoxyWallet = {
      scanSeed: () => { throw new Error('No connection.'); },
      reason: (e) => e.message,
    };
    const app = Object.create(proto);
    app.state = { rsBusy: true, rsRows: [] };
    app.setState = (p) => Object.assign(app.state, typeof p === 'function' ? p(app.state) : p);
    app.knownMints = () => ['https://m.test'];
    app.seedScanEnded = () => { ended = true; };
    app.scanSeedRows(false, 'abandon '.repeat(11) + 'about');
    await new Promise((r) => setTimeout(r, 20));
    assert.strictEqual(app.state.rsBusy, false, 'rsBusy must clear after sync throw');
    assert.strictEqual(ended, true, 'seedScanEnded must run after sync throw');
  });

  await check('D4 (app behavior): rsPickSats shows incomplete on partial restore instead of 0 sats', () => {
    const app = Object.create(proto);
    app.rowUnits = () => [];
    app.rowAmounts = () => '';
    app.group = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    app.mintName = () => 'm.test';
    app.money = (n) => ({ main: n + ' sats', sub: '' });
    app.unitMoney = (n, u) => n + ' ' + u;
    const v0 = app.renderRestore({ s: { rsPick: { host: 'm.test', partial: true, sats: 0 }, rsRows: [] }, sc: 'rsConfirm' });
    assert.strictEqual(v0.rsPickSats, 'incomplete', '0-sat partial must say incomplete, got: ' + v0.rsPickSats);
    const v1 = app.renderRestore({ s: { rsPick: { host: 'm.test', partial: true, sats: 39062 }, rsRows: [] }, sc: 'rsConfirm' });
    assert.strictEqual(v1.rsPickSats, '39,062 sats (incomplete)', 'sat partial must keep amount + (incomplete), got: ' + v1.rsPickSats);
  });

  // ---- 4. SIM-WALK H2-H5 & UI items ----
  await check('H2, H3, H4, H5, A2/C2, A5, D1, D6, D9 (behavior + markup)', () => {
    const idxHomeEnd = markup.indexOf('<sc-if value="{{ isAmount }}">');
    const idxHc = markup.indexOf('<sc-if value="{{ hcShown }}">');
    assert(idxHc > idxHomeEnd, 'H2: hcShown outside isHome');
    const app = Object.create(proto);
    app.state = { screen: 'txDetail', bkAskOpen: false, hc: { open: true } };
    assert.strictEqual(app.cardTapOver(), 'the help chat', 'H2: cardTapOver blocks on txDetail');

    assert(markup.includes('z-index:2147483250'), 'H3: toast z-index above CONNECT TO PAY band');
    const full = 'You are both offline, so nothing here could settle this payment. One of you needs a connection.';
    assert.strictEqual(app.tapGaveUpLine(full), full, 'H3: tapGaveUpLine keeps full offline reason');

    let picked = null;
    app.state = { saOn: true, contacts: [{ name: 'Small Phone', cid: 'creqA123', handle: '' }] };
    app.legacyName = (n) => n;
    app.ctPayOne = (c) => { picked = c; };
    app.contactRows()[0].tap();
    assert.strictEqual(picked && picked.name, 'Small Phone', 'H4: contactRows calls ctPayOne');

    win.FoxyWallet = {
      heldSats: () => 0,
      pendingMelts: () => [{ sats: 2111, unit: 'sat' }],
      cashuIdOutbox: () => [],
    };
    app.state = { hidden: false };
    app.stageMoney = (n) => n + ' sats';
    app.unitFigure = (n, u) => n + ' ' + u;
    assert(app.heldPill().includes('2111 sats pending with the mint'), 'A2/C2: heldPill shows pendingMelts');
    win.FoxyWallet.pendingMelts = () => [];
    win.FoxyWallet.cashuIdOutbox = () => [{ state: 'making', amount: 500, unit: 'usd' }];
    assert(app.heldPill().includes('500 usd pending with the mint'), 'H5: heldPill shows making cidOutbox');

    let tagged = null, stateNote = null;
    win.FoxyWallet = { tag: (h, o) => { tagged = { h, o }; } };
    const app2 = Object.create(proto);
    app2.state = { screen: 'confirm', invoiceHash: 'inv-hash-1', note: '', recv: {} };
    app2.noteSheet = (_cur, cb) => cb('Table 4');
    app2.setState = (p) => { stateNote = p.note; };
    app2.editSendNote();
    assert.deepStrictEqual(tagged, { h: 'inv-hash-1', o: { note: 'Table 4' } }, 'A5: tags invoiceHash');
    assert.strictEqual(stateNote, null, 'A5: does not leak into state.note');

    assert(!markup.includes('\\u2014'), 'D6: no raw \\u2014 in markup.html');
    assert(!legal.includes('30 minutes of the app') && legal.includes('SOMETHING NEW'), 'D9: in-app privacy text updated');
    assert(fcSrc.includes('this.fcSendRun(sats, pin, u, null, null, (pr && pr.key) || undefined, pinGen);'), 'E15: keys-pin fallback preserves pinFor/pinGen');
    // E15 fcTillBalanceShow owner history note + B-M3 recvRoundGone + H5 cidMakingFill
    let cardShown = null;
    app.blockedCard = (k, o) => { cardShown = { k, o }; };
    app.fcBoth = (n, u) => (u === 'usd' ? '$' + (n / 100).toFixed(2) : n + ' sats');
    app.fcTillBalanceShow({ balance: 500, record: { unit: 'sat' }, info: { owner: true }, receipts: { list: [] } });
    assert(cardShown && /owner\u2019s phone/.test(cardShown.o.reason), 'E15: fcTillBalanceShow notes owner history');
    assert(typeof app.fcTillBalance === 'function', 'E15: fcTillBalance exists');
    assert(read('build/app/24-render-receive-and-send.js').includes('recvRoundGone: tillRecv && !(this.offlineNow() && cashu)'), 'B-M3: recvRoundGone allows offline cashu till scan');
    assert(read('build/wallet/08e-cashu-id.js').includes('cidMakingFill'), 'H5: cidMakingFill sets recipient name');
    assert(read('build/app/01-ui-basics.js').includes('window.FoxyWallet.transactions'), 'rig#1: go(history) guards loadHistory');
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail > 0 ? 1 : 0);
})();
