'use strict';
/* pile-merge.js — a pile of a few hundred pieces merged, at a quiet moment, losing nothing.
 *
 *     node tests/pile-merge.js
 *
 * Every payment taken in adds pieces to its mint's pile, and nothing took any
 * away: a till taking hundreds of payments a day grew its pile by hundreds of
 * pieces a day, and the whole pile is rewritten on every change and kept in a
 * store with a hard limit. Now a pile of 300 or more pieces in one unit is
 * merged (FoxyWallet.mergePile, 19-bill-split.js; the plan in
 * 05-paying-this-mint.js `mergePlan`): the pieces beyond what the change pool
 * keeps, in one swap, for the fewest pieces their sum needs.
 *
 * Held here:
 *   the plan: the pool kept exactly; never more than the mint takes in one
 *     request; free at a mint with no input fee; where there is one, at most
 *     ten sats and at most one hundredth of what is merged, or not at all;
 *   a merge at a mint with no fee changes the balance by nothing and writes
 *     no row; at one with a fee, the fee is a history row of its own;
 *   record first: the swap's record, with every input and its output ranges,
 *     is in the store before the request leaves; refused, nothing leaves;
 *   a kill anywhere (before the request, after the mint acted, after the pile
 *     write, after the row) loses nothing and repeats nothing: a relaunch
 *     finishes it once, the row once;
 *   never offline, never while a swap at that mint is unsettled, never twice
 *     in a row;
 *   the app's quiet moment: started by a put-away, stopped by coming back,
 *     by twelve seconds away, by a payment, a tap, a card or no route, and
 *     started again by the next put-away, once each time;
 *   the books add up on every page (tests/harness.js).
 */
const fs = require('fs');
const path = require('path');
const { page, MINT } = require('./flashcard-kit');
const { noBooks, nativePhone, PHONE_WORDS } = require('./harness');

let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (good) passed += 1; else failed += 1;
};
const settle = async () => { for (let i = 0; i < 300; i++) await new Promise((r) => setTimeout(r, 0)); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const PILE = 'foxy.cashu.proofs.' + MINT;
const get = (c, k, d) => { try { const v = JSON.parse(c.storage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
const pile = (c) => get(c, PILE, []);
const swaps = (c) => get(c, 'foxy.cashu.swaps', []);
const mergeRows = (c) => get(c, 'foxy.cashu.log', []).filter((e) => e && e.memo === 'merge');
const swapsAsked = (c) => c.trace.filter((t) => t === 'mint /v1/swap').length;
const sum = (l) => l.reduce((n, p) => n + (Number(p && p.amount) || 0), 0);
const SMALL = [1, 2, 4, 8, 16, 32, 64, 128];
const DEEP = [256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536];
const target = (d) => (SMALL.indexOf(d) >= 0 ? 12 : DEEP.indexOf(d) >= 0 ? 8 : 0);
const counts = (l) => { const m = {}; l.forEach((p) => { m[p.amount] = (m[p.amount] || 0) + 1; }); return m; };
/* Every pool denomination keeps at least what it had, up to what the pool aims for. */
const poolKept = (before, after) => {
  const b = counts(before), a = counts(after);
  return SMALL.concat(DEEP).every((d) => (a[d] || 0) >= Math.min(b[d] || 0, target(d)));
};
const snapshot = (c) => {
  const all = {};
  for (let i = 0; i < c.storage.length; i++) { const k = c.storage.key(i); all[k] = c.storage.getItem(k); }
  return all;
};
/* The page launched again over `snap`: the same phone's counters and lock keys, the same mint, its books judged from nothing
 * (every sat it holds must be on a row). */
async function relaunch(c, snap) {
  const phone = nativePhone({ words: PHONE_WORDS });
  phone.counters = c.phone.counters;
  phone.locks = c.phone.locks;
  const again = page({ storage: snap, phone, sharedMint: c.mint });
  again.booksFrom = {};
  await again.W.connect(MINT, null, null, { remember: true });
  return again;
}
/* A page killed: nothing it does from here reaches the mint, and its books are not its own any more. */
const kill = (c) => { c.deaf = true; c.hang = null; noBooks(c, 'killed: its store was taken to a relaunch'); };
/* Writes to the page's store watched: `c.onWrite(key, value)` after each one lands. */
function watched(c) {
  const proto = c.window.Storage.prototype;
  const set = proto.setItem;
  c.onWrite = null;
  c.refuse = null;
  proto.setItem = function (k, v) {
    if (c.refuse && c.refuse(String(k), String(v))) throw new c.window.DOMException('The quota has been exceeded.', 'QuotaExceededError');
    const r = set.call(this, k, v);
    if (c.onWrite) c.onWrite(String(k), String(v));
    return r;
  };
  return c;
}
/* A page at MINT (with `o`: feePpk, …) whose sat pile is at least `least` pieces, by claims of 65,535 sats. */
async function piled(o, least) {
  const c = watched(page(o || {}));
  await c.W.connect(MINT, null, null, { remember: true });
  for (let i = 0; i < 60 && pile(c).length < (least || 305); i++) await c.W.claim((await c.W.invoice(65535, '')).hash);
  c.W._mergeRest();
  return c;
}

/* ---- the plan, asking no one -------------------------------------------------------------------------------------- */
function planTests(W) {
  let n = 0;
  const piece = (amount) => ({ id: '00ab', amount, secret: 's' + (n++), C: 'c' });
  const pool = () => SMALL.concat(DEEP).reduce((l, d) => l.concat(Array.from({ length: target(d) }, () => piece(d))), []);
  const spare = (d, k) => Array.from({ length: k }, () => piece(d));
  {
    const have = pool().concat(spare(1, 131));
    ok(have.length === 299 && !W._mergePlan(have, 'sat', 0, 484).inputs, 'a pile of 299 pieces is not merged', W._mergePlan(have, 'sat', 0, 484).why);
    const more = have.concat(spare(2, 1));
    const p = W._mergePlan(more, 'sat', 0, 484);
    ok(!!p.inputs && p.inputs.length === 132 && p.fee === 0, 'one of 300 is: every piece beyond the pool, free at a mint with no fee', (p.inputs || []).length + ' in');
    const left = more.filter((x) => p.inputs.indexOf(x) < 0);
    ok(poolKept(more, left) && SMALL.concat(DEEP).every((d) => counts(left)[d] === target(d)),
       'the pool stays exactly as the wallet shapes it: twelve of each from 1 to 128, eight of each from 256 up');
    // 131 ones and a two are 133 sats, which is three pieces (128, 4, 1)
    ok(p.after === 300 - 132 + 3 && p.after < 300, 'and the pile comes down under 300, the merged sats in the fewest pieces they make', p.before + ' to ' + p.after);
  }
  {
    const have = pool().concat(spare(4, 600));
    ok(W._mergePlan(have, 'sat', 0, 484).inputs.length === 250, 'no more than 250 pieces in one merge');
    ok(W._mergePlan(have, 'sat', 0, 84).inputs.length === 84, 'nor more than the mint takes in one request, less sixteen');
    ok(!W._mergePlan(have, 'sat', 0, 40).inputs, 'and a mint that takes too few to be worth it gets no merge', W._mergePlan(have, 'sat', 0, 40).why);
  }
  {
    const have = pool().concat(spare(64, 400));
    const p = W._mergePlan(have, 'sat', 100, 484);
    ok(!!p.inputs && p.fee <= 10 && p.fee * 100 <= p.sum && p.inputs.length >= 50,
       'at a mint charging 100 ppk, a merge costs ten sats at most and a hundredth of what it merges at most',
       (p.inputs || []).length + ' pieces for ' + p.fee + ' sats of ' + p.sum);
    const cents = W._mergePlan(have, 'usd', 10, 484);
    ok(!!cents.inputs && cents.fee <= 1 && cents.inputs.length === 100, 'in dollars, a cent at most', (cents.inputs || []).length + ' pieces for ' + cents.fee);
    // at 100 ppk a cent buys ten pieces, which is not worth a swap
    ok(!W._mergePlan(have, 'usd', 100, 484).inputs, 'and a dollar pile at a mint charging a tenth of a cent a piece is left as it is');
  }
  {
    // single sats at a mint charging a sat a piece: each costs all it is worth
    const have = pool().concat(spare(1, 400));
    const p = W._mergePlan(have, 'sat', 1000, 484);
    ok(!p.inputs, 'pieces worth no more than their fee are never merged', p.why);
  }
  {
    const have = pool().concat(spare(131072, 100), spare(262144, 100), spare(8, 120));
    const p = W._mergePlan(have, 'sat', 0, 484);
    ok(!!p.inputs && p.inputs.every((x) => x.amount <= 65536), 'pieces above the pool’s largest tier stay as they are');
  }
}

/* ---- a merge, free and with a fee ----------------------------------------------------------------------------------- */
async function freeMerge() {
  const c = await piled({});
  await notOffline(c);
  await refusedRecord(c);
  c.W._mergeRest();
  const before = pile(c);
  const bal = await c.W.balanceSats();
  let recordAtSwap = null;
  c.onWrite = null;
  c.hang = () => { recordAtSwap = swaps(c).filter((r) => r.kind === 'merge')[0] || null; return null; };
  const r = await c.W.mergePile();
  const after = pile(c);
  ok(!!r.merged && r.fee === 0, 'a pile of ' + before.length + ' pieces is merged at a mint with no fee', JSON.stringify(r));
  ok(!!recordAtSwap && recordAtSwap.inputs.length === r.merged && (recordAtSwap.outputs || []).length > 0,
     'record first: as the request left, the store held its record, every input and its output ranges',
     recordAtSwap ? recordAtSwap.inputs.length + ' inputs, ' + recordAtSwap.outputs.length + ' range(s)' : 'none');
  ok(after.length < 300 && after.length === r.after, 'the pile is under 300 pieces', before.length + ' to ' + after.length);
  ok((await c.W.balanceSats()) === bal && sum(after) === sum(before), 'the balance is what it was, to the sat', bal + ' and ' + (await c.W.balanceSats()));
  ok(poolKept(before, after), 'the change pool is as it was');
  ok(mergeRows(c).length === 0, 'a merge that cost nothing writes no history row');
  ok(swaps(c).length === 0, 'and its record is let go');
  const spentAt = before.filter((p) => r.merged && c.mint.spentSecrets.indexOf(String(p.secret)) >= 0);
  ok(spentAt.length === r.merged && after.every((p) => c.mint.spentSecrets.indexOf(String(p.secret)) < 0),
     'the mint spent exactly the merged pieces, and every piece kept is unspent');
  const again = await c.W.mergePile();
  ok(!again.merged && swapsAsked(c) === 1, 'asked again straight after, it does nothing', JSON.stringify(again));
  c.W._mergeRest();
  const third = await c.W.mergePile();
  ok(!third.merged, 'and with the rest cleared, a pile under 300 is still left alone', JSON.stringify(third));
}

async function feeMerge() {
  const c = await piled({ feePpk: 100 });
  const before = pile(c);
  const bal = await c.W.balanceSats();
  const r = await c.W.mergePile();
  const rows = mergeRows(c);
  ok(!!r.merged && r.fee > 0 && r.fee <= 10, 'at a mint charging 100 ppk the merge costs ' + r.fee + ' sats, no more than ten', JSON.stringify(r));
  ok(rows.length === 1 && rows[0].dir === 'out' && rows[0].feeSats === r.fee && rows[0].sats === 0 && rows[0].hash === 'merge-' + (rows[0].hash || '').slice(6),
     'and that fee is a history row of its own', JSON.stringify(rows[0] || null));
  ok((await c.W.balanceSats()) === bal - r.fee, 'the balance is less the fee and nothing else', bal + ' to ' + (await c.W.balanceSats()));
  ok(poolKept(before, pile(c)), 'the change pool is as it was');
  const tx = (await c.W.transactions(50)).filter((t) => t.memo === 'merge');
  ok(tx.length === 1, 'the row is in the history the app reads');
}

/* ---- record first: a record that cannot be written sends nothing -------------------------------------------------- */
async function refusedRecord(c) {
  const before = pile(c);
  c.refuse = (k) => k === 'foxy.cashu.swaps';
  const r = await c.W.mergePile().catch((e) => ({ threw: String(e && e.message) }));
  c.refuse = null;
  ok(!r.merged && swapsAsked(c) === 0, 'a record the store refuses: no swap is sent', JSON.stringify(r).slice(0, 120));
  ok(JSON.stringify(pile(c)) === JSON.stringify(before) && before.every((p) => c.mint.spentSecrets.indexOf(String(p.secret)) < 0),
     'and the pile is as it was, every piece unspent');
}

/* ---- kills ---------------------------------------------------------------------------------------------------------- */
async function killBeforeSend() {
  const c = await piled({});
  const before = pile(c);
  const bal = await c.W.balanceSats();
  let snap = null;
  c.hang = () => { snap = snapshot(c); return { reach: false }; };
  c.W.mergePile().then(null, () => {});
  for (let i = 0; i < 50 && !snap; i++) await wait(10);
  kill(c);
  const b = await relaunch(c, snap);
  const heldAt = b.W.heldSats();
  ok(swaps(b).length === 1 && heldAt > 0 && (await b.W.balanceSats()) + heldAt === bal,
     'killed as the request left: the record is there, and its pieces are held, not spendable, until the mint says', 'held ' + heldAt);
  await b.W.recoverSwaps(); await settle();
  ok((await b.W.balanceSats()) + b.W.heldSats() === bal && swaps(b).length === 1, 'asked at once, too soon to say: still held, nothing lost', String(await b.W.balanceSats()));
  const blocked = await b.W.mergePile();
  ok(!blocked.merged && swapsAsked(b) === 0, 'no new merge while that record is unsettled', JSON.stringify(blocked));
  const l = swaps(b); l.forEach((r) => { r.at = Math.floor(Date.now() / 1000) - 200; r.tried = 0; r.lastTry = 0; });
  b.storage.setItem('foxy.cashu.swaps', JSON.stringify(l));
  await b.W.recoverSwaps(); await settle();
  ok(swaps(b).length === 0 && (await b.W.balanceSats()) === bal && b.W.heldSats() === 0 && pile(b).length === before.length,
     'two minutes on, the mint having made nothing, the record goes and every piece is back');
  const r = await b.W.mergePile();
  ok(!!r.merged && swapsAsked(b) === 1 && (await b.W.balanceSats()) === bal, 'and the next quiet moment merges it, once', JSON.stringify(r));
}

async function killAfterMintActed() {
  const c = await piled({ feePpk: 100 });
  const bal = await c.W.balanceSats();
  let snap = null;
  c.hang = () => ({ reach: true });
  c.W.mergePile().then(null, () => {});
  for (let i = 0; i < 100 && !swapsAsked(c); i++) await wait(10);
  await wait(20);
  snap = snapshot(c);
  kill(c);
  const b = await relaunch(c, snap);
  ok(swaps(b).length === 1 && b.W.heldSats() > 0, 'killed with the swap made at the mint and its answer not heard: the record is there, its pieces held');
  await b.W.recoverSwaps(); await settle();
  const fee = bal - (await b.W.balanceSats());
  ok(swaps(b).length === 0 && pile(b).length < 300 && fee > 0 && fee <= 10, 'the relaunch finds it at the mint and files it: the pile merged, less its fee',
     pile(b).length + ' pieces, fee ' + fee);
  ok(mergeRows(b).length === 1 && mergeRows(b)[0].feeSats === fee, 'with its row, once', JSON.stringify(mergeRows(b)));
  const spent = c.mint.spentSecrets.length;
  await b.W.recoverSwaps(); await settle();
  ok(mergeRows(b).length === 1 && c.mint.spentSecrets.length === spent && (await b.W.balanceSats()) === bal - fee,
     'asked again, nothing is filed twice and nothing more is spent');
  ok(pile(b).every((p) => c.mint.spentSecrets.indexOf(String(p.secret)) < 0), 'every piece in the pile is unspent at the mint');
}

/* After the answer: killed as the write to `key` lands (the pile, then the row). */
async function killAfterWrite(key, what) {
  const c = await piled({ feePpk: 100 });
  const bal = await c.W.balanceSats();
  let snap = null;
  c.onWrite = (k) => { if (!snap && swapsAsked(c) > 0 && k === key) snap = snapshot(c); };
  const r = await c.W.mergePile();
  c.onWrite = null;
  kill(c);
  ok(!!snap && !!r.merged, 'killed ' + what);
  const b = await relaunch(c, snap);
  ok(swaps(b).length === 1, 'the record is still there');
  await b.W.recoverSwaps(); await settle();
  const fee = bal - (await b.W.balanceSats());
  ok(swaps(b).length === 0 && fee === r.fee && pile(b).length === r.after, 'the relaunch lets it go, with the pile as the merge left it', 'fee ' + fee + ' of ' + r.fee);
  ok(mergeRows(b).length === 1 && mergeRows(b)[0].feeSats === r.fee, 'and exactly one row for the fee', String(mergeRows(b).length));
  ok(pile(b).every((p) => c.mint.spentSecrets.indexOf(String(p.secret)) < 0), 'nothing spent is held');
}

async function lostAnswerFound() {
  const c = await piled({ feePpk: 100 });
  const bal = await c.W.balanceSats();
  c.hang = () => ({ reach: true, failAfter: 5 });
  const r = await c.W.mergePile();
  c.hang = null;
  await settle();
  const fee = bal - (await c.W.balanceSats());
  ok(!!r.merged && r.recovered && swaps(c).length === 0 && pile(c).length < 300, 'an answer lost with the swap made: found at the mint and filed', JSON.stringify(r));
  ok(mergeRows(c).length === 1 && mergeRows(c)[0].feeSats === fee && fee > 0 && fee <= 10, 'with its row once, for what it cost', 'fee ' + fee);
}

async function notOffline(c) {
  c.W._privacy({ tor: 'connecting', progress: 0, everUp: false, unprotected: false, transport: 'direct', network: 'none' });
  c.W.setOffline(true);
  const r = await c.W.mergePile();
  ok(!r.merged && swapsAsked(c) === 0, 'offline: no merge, nothing asked', JSON.stringify(r));
  c.W.setOffline(false);
  c.W._privacy({ tor: 'up', progress: 100, everUp: true, unprotected: false, transport: 'direct', network: 'wifi' });
}

/* ---- the app's quiet moment: start, stop, restart -------------------------------------------------------------------- */
function appMethods() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'build', 'app', '07-history-tokens-mints.js'), 'utf8');
  const method = (sig) => {
    const at = src.indexOf('\n  ' + sig);
    if (at < 0) return '';
    let i = src.indexOf('{', at + 3 + sig.length - 2), depth = 0;
    for (; i < src.length; i++) {
      if (src[i] === '{') depth++;
      else if (src[i] === '}') { depth--; if (depth === 0) break; }
    }
    return src.slice(at + 3, i + 1);
  };
  const list = ['putAway(on) {', 'tidyChangeLater(more) {', 'mergeAfterTidy() {'].map(method).filter(Boolean);
  return new Function('return {' + list.join(',\n') + '}')();
}

async function appTests() {
  const M = appMethods();
  ok(typeof M.mergeAfterTidy === 'function', 'the app has a step that merges the pile at the quiet moment');
  const make = (over) => {
    const W = Object.assign({
      calls: [],
      due: true,
      tidyChange() { this.calls.push('tidy'); return Promise.resolve({ skipped: 'enough small change' }); },
      mergeDue() { return this.due; },
      mergePile() { this.calls.push('merge'); return Promise.resolve({ merged: 120 }); },
      cardSheetUp: () => false,
    }, over || {});
    global.window = { FoxyWallet: W };
    const a = Object.assign({
      state: { screen: 'home' }, busy: false, offline: false,
      TIDY_WAIT: [4000, 10000], TIDY_AWAY_STOP: 12000, TIDY_MORE: [2500, 6000],
      moneyBusy() { return this.busy; }, movingMints: () => false, offlineNow() { return this.offline; },
      refreshBalance() {}, fcSuForget() {},
    }, M);
    return { W, a };
  };
  const merges = (W) => W.calls.filter((x) => x === 'merge').length;
  {
    // start
    const { W, a } = make();
    a.putAway(true);
    await wait(500);
    ok(merges(W) === 1 && W.calls[0] === 'tidy', 'put away with a pile to merge: the top-up looks first, then the pile is merged', W.calls.join(','));
    clearTimeout(a._closingT);
    // restart: the next put-away, once again; and not twice within one
    a.putAway(false);
    // (the top-up's own rule: it goes looking at most once in twenty seconds)
    a._tidyAt = 0;
    a.putAway(true);
    await wait(500);
    ok(merges(W) === 2, 'the next put-away merges again', W.calls.join(','));
    ok(a.mergeAfterTidy() === false && merges(W) === 2, 'but never twice in one put-away');
    clearTimeout(a._closingT);
    a.putAway(false);
    W.due = false;
    a._tidyOwed = false;
    a._tidyAt = 0;
    a.putAway(true);
    await wait(500);
    ok(merges(W) === 2, 'and with no pile due, a put-away merges nothing', W.calls.join(','));
    clearTimeout(a._closingT);
  }
  {
    // stop: brought back before the timer's turn
    const { W, a } = make();
    a.putAway(true);
    a.putAway(false);
    await wait(500);
    ok(merges(W) === 0, 'brought back before its turn: no merge, it waits for the next put-away', W.calls.join(','));
    a.putAway(true);
    await wait(500);
    ok(merges(W) === 1, 'and that put-away does it', W.calls.join(','));
    clearTimeout(a._closingT);
  }
  {
    // stop: each thing that is not a quiet moment
    const cases = [
      ['money moving', (a) => { a.busy = true; }],
      ['a tap under way', (a) => { a.state.tapArmed = true; }],
      ['a card on the phone', (a, W) => { W.cardSheetUp = () => true; }],
      ['no route', (a) => { a.offline = true; }],
      ['twelve seconds away', (a) => { a._putAwayAt = Date.now() - 13000; }],
      ['change on its way back', (a) => { a._changeDueAt = Date.now(); }],
    ];
    for (const [what, set] of cases) {
      const { W, a } = make();
      a._putAway = true; a._putAwayAt = Date.now(); a._mergedAway = false;
      set(a, W);
      ok(a.mergeAfterTidy() === false && merges(W) === 0, 'not with ' + what);
    }
  }
  {
    // a merge that is still out keeps Tor held, and lets go when it is done
    let done = null;
    const { W, a } = make({ mergePile() { this.calls.push('merge'); return new Promise((r) => { done = r; }); } });
    a._putAway = true; a._putAwayAt = Date.now(); a._mergedAway = false;
    a.mergeAfterTidy();
    ok(W._tidying === true, 'while the merge is out, the phone is told there is work for Tor');
    done({ merged: 1 });
    await settle();
    ok(W._tidying === false, 'and told when it is done');
  }
  delete global.window;
}

(async () => {
  const probe = page({});
  noBooks(probe, 'the plan only');
  if (typeof probe.W._mergePlan !== 'function') {
    ok(false, 'the wallet plans a pile merge (FoxyWallet._mergePlan, mergePile)');
  } else {
    planTests(probe.W);
    await freeMerge();
    await feeMerge();
    await killBeforeSend();
    await killAfterMintActed();
    await killAfterWrite(PILE, 'as the pile write after the answer landed, before the row');
    await killAfterWrite('foxy.cashu.log', 'as the row landed, before the record was let go');
    await lostAnswerFound();
  }
  await appTests();
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
