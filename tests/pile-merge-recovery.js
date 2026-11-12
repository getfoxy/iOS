'use strict';
/* pile-merge-recovery.js — a pile merge cut short, finished by the mint's word on its inputs, and its pieces never
 * spendable while that word is awaited.
 *
 *     node tests/pile-merge-recovery.js
 *
 * tests/pile-merge.js holds the merge itself. This holds what finishes one that did not finish:
 *   a merge the mint refused (its counters signed before, for these words: a restore, or the same words on a second
 *     phone), the page killed before it heard: the next launch gives every input back, none dropped as "merged";
 *   the same with the pieces signed at those counters still unspent on the other phone: the record is ended, not kept
 *     for good with the inputs held behind it;
 *   a mint whose fee changed between the merge and its recovery: the merge it made is finished from the record's own
 *     expectation, with its row;
 *   the store refusing a write: the pile write after the answer, the fee's row, the held copy at launch, a kill between
 *     the hold's two writes. Spent pieces are never counted or spendable with no route, and the fee always has its row;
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
const heldStore = (c) => get(c, 'foxy.cashu.held', {});
const mergeRows = (c) => get(c, 'foxy.cashu.log', []).filter((e) => e && e.memo === 'merge');
const swapsAsked = (c) => c.trace.filter((t) => t === 'mint /v1/swap').length;
const sum = (l) => l.reduce((n, p) => n + (Number(p && p.amount) || 0), 0);
const spentAt = (c, l) => l.filter((p) => c.mint.spentSecrets.indexOf(String(p.secret)) >= 0);
const DOWN = { tor: 'connecting', progress: 0, everUp: false, unprotected: false, transport: 'direct', network: 'none' };
const UP = { tor: 'up', progress: 100, everUp: true, unprotected: false, transport: 'direct', network: 'wifi' };
const offline = (c) => { c.deaf = true; c.W._privacy(DOWN); c.W.setOffline(true); };
const online = (c) => { c.deaf = false; c.W.setOffline(false); c.W._privacy(UP); };
const snapshot = (c) => {
  const all = {};
  for (let i = 0; i < c.storage.length; i++) { const k = c.storage.key(i); all[k] = c.storage.getItem(k); }
  return all;
};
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
/* The page launched again over `snap`: the same phone's counters and lock keys, the same mint, its books judged from
 * nothing (every sat it holds must be on a row). `o.offline`: with no route, and connected by `connectLater`. */
async function relaunch(c, snap, o) {
  const phone = nativePhone({ words: PHONE_WORDS });
  phone.counters = c.phone.counters;
  phone.locks = c.phone.locks;
  const again = watched(page(Object.assign({ storage: snap, phone, sharedMint: c.mint }, o && o.offline ? { deaf: true } : {})));
  again.booksFrom = {};
  if (o && o.offline) { offline(again); if (o.refuse) again.refuse = o.refuse; }
  if (!(o && o.noConnect)) await again.W.connect(MINT, null, null, { remember: true }).catch(() => {});
  return again;
}
const kill = (c) => { c.deaf = true; c.hang = null; noBooks(c, 'killed: its store was taken to a relaunch'); };
async function piled(o, least) {
  const c = watched(page(o || {}));
  await c.W.connect(MINT, null, null, { remember: true });
  for (let i = 0; i < 60 && pile(c).length < (least || 305); i++) await c.W.claim((await c.W.invoice(65535, '')).hash);
  c.W._mergeRest();
  return c;
}
/* The app's own readers of a mint's pile (build/app), run over this page's wallet and store. */
const APP = fs.readFileSync(path.join(__dirname, '..', 'build', 'foxy-app.js'), 'utf8');
function appMethod(sig) {
  const at = APP.indexOf('\n  ' + sig);
  if (at < 0) return null;
  let i = APP.indexOf('{', at + 3 + sig.length - 1), depth = 0;
  for (; i < APP.length; i++) { if (APP[i] === '{') depth++; else if (APP[i] === '}') { depth--; if (depth === 0) break; } }
  return APP.slice(at + 3, i + 1);
}
function appOn(c) {
  const sigs = ['mintFiled(url) {', 'mintPile(url) {', 'otherUnitsAt(url) {', 'trHeldAt(url) {', 'mrHeld(url) {', 'sweepNewMint(url, host) {'];
  const a = new Function('window', 'FoxyStore', 'return {' + sigs.map(appMethod).filter(Boolean).join(',\n') + '}')(c.window, c.window.FoxyStore);
  return Object.assign(a, { group: (n) => String(n), unitMoney: (n, u) => n + ' ' + u });
}
/* Every request the mint has been sent since `from` (an index into `c.trace`). */
const mintAsked = (c, from) => c.trace.slice(from).filter((t) => /^mint /.test(t));
/* The mint's answer to a restore held back `ms` (`delay`), or let through again. */
function slowRestores(c) {
  const mh = c.window.webkit.messageHandlers.foxy;
  const real = mh.postMessage;
  const o = { ms: 0, held: 0, answered: 0, restore: () => { mh.postMessage = real; } };
  const late = new WeakSet();
  mh.postMessage = function (m) {
    if (o.ms > 0 && m && !late.has(m) && m.action === 'mintRequest' && /\/v1\/restore$/.test(new URL(m.url).pathname)) {
      o.held += 1;
      late.add(m);
      setTimeout(() => { o.answered += 1; mh.postMessage(m); }, o.ms);
      return null;
    }
    return real.call(this, m);
  };
  return o;
}

/* The mint's answers to swaps, as they leave it (heard or not). */
function swapAnswers(c) {
  const real = c.mint.handle;
  const answers = [];
  c.mint.handle = (m) => { const r = real(m); if (/\/v1\/swap$/.test(m.url)) answers.push(String(r)); return r; };
  return { answers, restore: () => { c.mint.handle = real; } };
}
/* A token of `amount` made with no route, and the pieces in it the mint has already spent: { pieces, spent } or { refused }. */
async function offlineToken(c, amount) {
  try {
    const tok = await c.W.sendToken(amount);
    const info = c.W.tokenInfo(tok.token || tok);
    return { pieces: (info.proofs || []).length, spent: spentAt(c, info.proofs || []).length };
  } catch (e) { return { refused: String(e && e.message).slice(0, 100) }; }
}
/* With no route: 900,000 sats, which the pile can make only with the spent pieces in it (refused, or made with none of
 * them), then 100,000, which the rest makes (made, with none of them). */
async function offlinePays(c) {
  const big = await offlineToken(c, 900000);
  const small = await offlineToken(c, 100000);
  return { good: (!!big.refused || big.spent === 0) && !small.refused && small.spent === 0, big, small };
}

/* ---- the mint refused the merge: counters it had signed for these words before ------------------------------------ */
async function refusedCountersBehind() {
  const c = await piled({});
  const bal = await c.W.balanceSats();
  const before = pile(c);
  // the phone's counters behind what the mint has signed for its words (a restore, a counter file older than the pile)
  const book = c.phone.counters.values().next().value;
  for (const k of book.keys()) book.set(k, 0);
  c.hang = () => ({ reach: true });
  const seen = swapAnswers(c);
  c.W.mergePile().then(null, () => {});
  for (let i = 0; i < 200 && !seen.answers.length; i++) await settle();
  seen.restore();
  const rec = swaps(c)[0];
  ok(/already signed/i.test(seen.answers[0] || '') && rec && rec.kind === 'merge',
     'a merge sent on counters the mint has signed before is refused by it, and the page is killed before it hears', (seen.answers[0] || '').slice(0, 70));
  const snap = snapshot(c);
  kill(c);
  const b = await relaunch(c, snap);
  await b.W.recoverSwaps(); await settle();
  const after = pile(b);
  const have = new Set(after.map((p) => p.secret));
  ok(rec.inputs.every((p) => have.has(p.secret)) && after.length === before.length,
     'the relaunch asks the mint about the inputs and gives every one back to the pile', after.length + ' of ' + before.length + ' pieces');
  ok((await b.W.balanceSats()) === bal && b.W.heldSats() === 0, 'the balance is whole, nothing held', bal + ' → ' + (await b.W.balanceSats()));
  ok(swaps(b).length === 0 && mergeRows(b).length === 0, 'the record is ended, and no merge row is written for a merge the mint did not make');
  ok(spentAt(b, after).length === 0, 'every piece in the pile is unspent at the mint');
}

/* ---- the same words on a second phone, holding the pieces signed at the merge's counters --------------------------- */
async function secondPhone() {
  const a = await piled({});
  const bal = await a.W.balanceSats();
  const phoneB = nativePhone({ words: PHONE_WORDS });
  phoneB.counters = new Map(Array.from(a.phone.counters.entries()).map(([w, m]) => [w, new Map(m)]));
  const b = page({ phone: phoneB, sharedMint: a.mint });
  noBooks(b, 'the second phone: only its pieces at the first phone’s counters matter here');
  await b.W.connect(MINT, null, null, { remember: true });
  for (let i = 0; i < 4; i++) await b.W.claim((await b.W.invoice(65535, '')).hash);
  a.hang = () => ({ reach: true });
  const seen = swapAnswers(a);
  a.W.mergePile().then(null, () => {});
  for (let i = 0; i < 200 && !seen.answers.length; i++) await settle();
  seen.restore();
  const rec = swaps(a)[0];
  const snap = snapshot(a);
  kill(a);
  const a2 = await relaunch(a, snap);
  for (let i = 0; i < 2; i++) { await a2.W.recoverSwaps(); await settle(); }
  ok(swaps(a2).length === 0 && a2.W.heldSats() === 0 && (await a2.W.balanceSats()) === bal,
     'while the other phone still holds the pieces signed at those counters: the record is ended and the inputs are back',
     JSON.stringify({ swaps: swaps(a2).length, held: a2.W.heldSats(), balance: await a2.W.balanceSats(), was: bal }));
  ok(rec && rec.inputs.every((p) => pile(a2).some((q) => q.secret === p.secret)), 'every input in the pile again');
  // the other phone spends what it holds: the pieces at those counters are spent now, and nothing changes here
  await b.W.sendToken(await b.W.balanceSats());
  await a2.W.recoverSwaps(); await settle();
  ok((await a2.W.balanceSats()) === bal && mergeRows(a2).length === 0, 'and once the other phone has spent them, still whole, with no row');
}

/* ---- the mint's fee changed between the merge and its recovery ----------------------------------------------------- */
async function feeChanged(newPpk) {
  const c = await piled({ feePpk: 100 });
  const bal = await c.W.balanceSats();
  c.hang = () => ({ reach: true });
  c.W.mergePile().then(null, () => {});
  for (let i = 0; i < 200 && !swapsAsked(c); i++) await settle();
  await settle();
  const rec = swaps(c)[0];
  const snap = snapshot(c);
  kill(c);
  c.mint.feeIs(newPpk);
  const b = await relaunch(c, snap);
  await b.W.recoverSwaps(); await settle();
  const fee = rec.amount - rec.expect;
  ok(swaps(b).length === 0 && b.W.heldSats() === 0 && (await b.W.balanceSats()) === bal - fee,
     'the mint made the merge at 100 ppk and charges ' + newPpk + ' ppk when the relaunch asks: finished from the record, less the fee it cost',
     JSON.stringify({ swaps: swaps(b).length, held: b.W.heldSats(), balance: await b.W.balanceSats(), was: bal, fee }));
  ok(mergeRows(b).length === 1 && mergeRows(b)[0].feeSats === fee, 'with its row, once', JSON.stringify(mergeRows(b).map((r) => r.feeSats)));
  ok(pile(b).length < 300 && spentAt(b, pile(b)).length === 0, 'the pile merged, every piece unspent');
  c.mint.feeIs(100);
}

/* ---- the store refuses the pile write after the mint's answer ------------------------------------------------------ */
async function pileWriteRefused() {
  const c = await piled({ feePpk: 100 });
  const bal = await c.W.balanceSats();
  let armed = false;
  const real = c.mint.handle;
  c.mint.handle = (m) => { const r = real(m); if (/\/v1\/swap$/.test(m.url)) armed = true; return r; };
  c.refuse = (k) => armed && k === PILE;
  const res = await c.W.mergePile().then((r) => r, (e) => ({ threw: String(e && e.message).slice(0, 80) }));
  c.mint.handle = real;
  c.refuse = null;
  const rec = swaps(c)[0];
  const spentIn = spentAt(c, pile(c));
  const shown = await c.W.balanceSats();
  ok(!!res.threw && !!rec && spentIn.length > 0, 'the mint made the merge and the store refused the pile write after it', res.threw);
  ok(shown === bal - sum(spentIn) && c.W.heldSats() === sum(spentIn),
     'the pieces the mint has spent are not counted: held out of the balance, not in it', JSON.stringify({ balance: shown, held: c.W.heldSats(), spent: sum(spentIn), was: bal }));
  offline(c);
  const tok = await offlinePays(c);
  ok(tok.good, 'with no route, a payment carries none of them', JSON.stringify(tok));
  const paid = shown - (await c.W.balanceSats());
  online(c);
  await c.W.recoverSwaps(); await settle();
  const fee = rec.amount - rec.expect;
  ok(swaps(c).length === 0 && (await c.W.balanceSats()) === bal - paid - fee && c.W.heldSats() === 0,
     'with a route and room, the recovery finishes it: the balance less that payment and the merge\u2019s fee', JSON.stringify({ balance: await c.W.balanceSats(), was: bal, paid, fee }));
  ok(mergeRows(c).length === 1 && spentAt(c, pile(c)).length === 0, 'one row, and every piece in the pile unspent');
}

/* ---- the store refuses the fee's row -------------------------------------------------------------------------------- */
async function rowRefused() {
  const c = await piled({ feePpk: 100 });
  const bal = await c.W.balanceSats();
  let armed = false;
  const real = c.mint.handle;
  c.mint.handle = (m) => { const r = real(m); if (/\/v1\/swap$/.test(m.url)) armed = true; return r; };
  c.refuse = (k) => armed && k === 'foxy.cashu.log';
  const res = await c.W.mergePile().then((r) => r, (e) => ({ threw: String(e && e.message).slice(0, 80) }));
  c.mint.handle = real;
  c.refuse = null;
  ok(!!res.merged && res.fee > 0 && swaps(c).length === 1 && mergeRows(c).length === 0,
     'the fee was paid and the store refused its row: the record is kept to write it', JSON.stringify({ res, swaps: swaps(c).length }));
  await c.W.recoverSwaps(); await settle();
  ok(swaps(c).length === 0 && mergeRows(c).length === 1 && mergeRows(c)[0].feeSats === res.fee && (await c.W.balanceSats()) === bal - res.fee,
     'the next recovery writes the row once and lets the record go', JSON.stringify(mergeRows(c).map((r) => r.feeSats)));
  await c.W.recoverSwaps(); await settle();
  ok(mergeRows(c).length === 1, 'and asked again writes no second one');
}

/* ---- the launch's hold refused, and a kill between its two writes --------------------------------------------------- */
async function madeAndKilled() {
  const c = await piled({ feePpk: 100 });
  const bal = await c.W.balanceSats();
  c.hang = () => ({ reach: true });
  c.W.mergePile().then(null, () => {});
  for (let i = 0; i < 200 && !swapsAsked(c); i++) await settle();
  await settle();
  const snap = snapshot(c);
  kill(c);
  return { c, bal, snap, rec: JSON.parse(snap['foxy.cashu.swaps'])[0] };
}
async function heldWriteRefused() {
  const { c, bal, snap } = await madeAndKilled();
  const b = await relaunch(c, snap, { offline: true, refuse: (k) => k === 'foxy.cashu.held' });
  noBooks(b, 'the store refuses its held copy: what it holds on disk is the page before the hold');
  const spentIn = spentAt(b, pile(b));
  ok(spentIn.length > 0 && Object.keys(heldStore(b)).length === 0, 'relaunched with no route, the store refusing the held copy of the merge’s pieces',
     spentIn.length + ' spent pieces still in the stored pile');
  ok((await b.W.balanceSats()) === bal - sum(spentIn) && b.W.heldSats() === sum(spentIn),
     'they are held out of the balance all the same', JSON.stringify({ balance: await b.W.balanceSats(), held: b.W.heldSats(), was: bal }));
  const tok = await offlinePays(b);
  ok(tok.good, 'and a payment with no route carries none of them', JSON.stringify(tok));
}
async function killInsideHold() {
  const { c, bal, snap, rec } = await madeAndKilled();
  // launch two: the hold's held copy lands, and the page is killed before the pile is written without them
  let snap2 = null;
  const d = await relaunch(c, snap, { offline: true, noConnect: true });
  d.onWrite = (k) => { if (k === 'foxy.cashu.held' && !snap2) snap2 = snapshot(d); };
  await d.W.connect(MINT, null, null, { remember: true }).catch(() => {});
  kill(d);
  const both = snap2 && JSON.parse(snap2[PILE]).filter((p) => rec.inputs.some((x) => x.secret === p.secret)).length;
  ok(!!snap2 && both > 0, 'killed between the hold’s two writes: its pieces are in the held copy and in the pile at once', both + ' pieces');
  // launch three, with no route
  const e = await relaunch(d, snap2, { offline: true });
  const held = heldStore(e);
  const heldSecrets = new Set([].concat(...Object.keys(held).map((id) => held[id].proofs.map((p) => p.secret))));
  const inBoth = pile(e).filter((p) => heldSecrets.has(p.secret));
  ok(inBoth.length === 0 && (await e.W.balanceSats()) + e.W.heldSats() === bal,
     'the next launch finishes the hold: none of them left in the pile, nothing counted twice', JSON.stringify({ inBoth: inBoth.length, balance: await e.W.balanceSats(), held: e.W.heldSats(), was: bal }));
  const shown = await e.W.balanceSats();
  const tok = await offlinePays(e);
  ok(tok.good, 'and a payment with no route carries none of them', JSON.stringify(tok));
  const paid = shown - (await e.W.balanceSats());
  online(e);
  await e.W.recoverSwaps(); await settle();
  const fee = rec.amount - rec.expect;
  ok(swaps(e).length === 0 && e.W.heldSats() === 0 && (await e.W.balanceSats()) === bal - paid - fee && mergeRows(e).length === 1,
     'with a route, the recovery finishes the merge with its row', JSON.stringify({ balance: await e.W.balanceSats(), was: bal, paid, fee }));
}

/* ---- the answer lost, the merge found made, and the store refusing the pile write that files it ------------------- */
async function lostAnswerPileRefused() {
  const c = await piled({ feePpk: 100 });
  c.W._swapSilentMs = 300;
  c.W._swapLookMs = 300;
  const bal = await c.W.balanceSats();
  let armed = false;
  const real = c.mint.handle;
  c.mint.handle = (m) => { const r = real(m); if (/\/v1\/swap$/.test(m.url)) armed = true; return r; };
  c.hang = () => ({ reach: true });
  c.refuse = (k) => armed && k === PILE;
  const res = await c.W.mergePile().then((r) => r, (e) => ({ threw: String(e && e.message).slice(0, 80) }));
  c.mint.handle = real;
  c.hang = null;
  const rec = swaps(c)[0];
  const spentIn = spentAt(c, pile(c));
  const shown = await c.W.balanceSats();
  ok(!!rec && spentIn.length > 0 && res.skipped === 'kept, to be settled',
     'the answer was lost, the mint is found to have made the merge, and the store refuses the pile write: answered as kept, to be settled', JSON.stringify(res).slice(0, 90));
  ok(shown === bal - sum(spentIn) && c.W.heldSats() === sum(spentIn),
     'the pieces the mint has spent are held out of the balance, not in it', JSON.stringify({ balance: shown, held: c.W.heldSats(), spent: sum(spentIn), was: bal }));
  ok(c.W.balanceAt(MINT) === shown, 'and the balance at that mint, which says where a request can be paid from, reads the same', c.W.balanceAt(MINT) + ' against ' + shown);
  // the store still full, then with room again (a row trimmed), and still no route
  const n0 = c.trace.length;
  for (let i = 0; i < 2; i++) { await c.W.recoverSwaps(); await settle(); await wait(3100); }
  ok(swaps(c).length === 1 && mintAsked(c, n0).length === 0, 'the store still refusing, two recoveries ask the mint nothing: the refused write is tried first',
     JSON.stringify(mintAsked(c, n0)));
  c.refuse = null;
  offline(c);
  const tok = await offlinePays(c);
  ok(tok.good, 'with room in the store and no route, a payment carries none of them', JSON.stringify(tok));
  const paid = shown - (await c.W.balanceSats());
  online(c);
  await c.W.recoverSwaps(); await settle();
  const fee = rec.amount - rec.expect;
  ok(swaps(c).length === 0 && c.W.heldSats() === 0 && (await c.W.balanceSats()) === bal - paid - fee && mergeRows(c).length === 1 && spentAt(c, pile(c)).length === 0,
     'with a route, the recovery finishes it: the balance less that payment and the fee, one row, every piece unspent', JSON.stringify({ balance: await c.W.balanceSats(), was: bal, paid, fee }));
}

/* ---- the answer lost and found made, the first pile write landing and the next refused ------------------------------ */
async function lostAnswerSecondWriteRefused() {
  const c = await piled({ feePpk: 100 });
  c.W._swapSilentMs = 300;
  c.W._swapLookMs = 300;
  const bal = await c.W.balanceSats();
  let armed = false, n = 0, rec = null;
  const real = c.mint.handle;
  c.mint.handle = (m) => { const r = real(m); if (/\/v1\/swap$/.test(m.url)) armed = true; return r; };
  c.onWrite = (k, v) => { if (k === 'foxy.cashu.swaps' && !rec) rec = (JSON.parse(v) || []).filter((r) => r && r.kind === 'merge' && r.expect != null)[0] || null; };
  c.hang = () => ({ reach: true });
  c.refuse = (k) => armed && k === PILE && ++n >= 2;
  await c.W.mergePile().then((r) => r, (e) => e);
  c.mint.handle = real;
  c.hang = null;
  c.refuse = null;
  c.onWrite = null;
  const fee = rec.amount - rec.expect;
  const shown = await c.W.balanceSats();
  ok(shown <= bal - fee && shown + c.W.heldSats() <= bal,
     'filing a merge found made, the first pile write landing and the next refused: the outputs and the spent inputs are never counted together',
     JSON.stringify({ balance: shown, held: c.W.heldSats(), truth: bal - fee, writes: n }));
  await c.W.recoverSwaps(); await settle();
  ok(swaps(c).length === 0 && c.W.heldSats() === 0 && (await c.W.balanceSats()) === bal - fee && spentAt(c, pile(c)).length === 0,
     'and once settled the balance is less the fee alone', JSON.stringify({ balance: await c.W.balanceSats(), was: bal, fee }));
}

/* ---- the answer heard, the pile write refused, and the store full through two recoveries ---------------------------- */
async function keptOutCadence() {
  const c = await piled({ feePpk: 100 });
  const bal = await c.W.balanceSats();
  let armed = false;
  const real = c.mint.handle;
  c.mint.handle = (m) => { const r = real(m); if (/\/v1\/swap$/.test(m.url)) armed = true; return r; };
  c.refuse = (k) => armed && k === PILE;
  await c.W.mergePile().then((r) => r, (e) => e);
  c.mint.handle = real;
  const rec = swaps(c)[0];
  const fee = rec.amount - rec.expect;
  const shown = await c.W.balanceSats();
  ok(c.W.balanceAt(MINT) === shown, 'kept out in memory: the balance at that mint reads what the balance reads', c.W.balanceAt(MINT) + ' against ' + shown);
  const app = appOn(c);
  ok(app.mintPile(MINT).sats === shown && app.trHeldAt(MINT).sat === shown && app.mrHeld(MINT).sat === shown,
     'and the app’s own figures for that mint (the mint list, a transfer, a removal) read what the wallet will spend, not the stored pile',
     JSON.stringify({ mintPile: app.mintPile(MINT).sats, transfer: app.trHeldAt(MINT).sat, removal: app.mrHeld(MINT).sat, spendable: shown, stored: sum(pile(c)) }));
  ok(typeof app.mintFiled === 'function' && app.mintFiled(MINT) === sum(pile(c)),
     'while what is filed there, which decides whether a mint is new to this phone, is still the stored pile', String(app.mintFiled && app.mintFiled(MINT)));
  // every piece there kept out: a mint with pieces filed is not new, and its seed is not scanned on a switch
  const scanned = [];
  const scan = c.W.scanSeed;
  c.W.scanSeed = (...a) => { scanned.push(a); return Promise.resolve([]); };
  app.mintPile = () => ({ sats: 0, units: [] });
  app.sweepNewMint(MINT, 'm.test');
  await settle();
  c.W.scanSeed = scan;
  ok(scanned.length === 0, 'a mint whose every piece is kept out is not taken for a new one: its seed is not scanned', String(scanned.length));
  const n0 = c.trace.length;
  for (let i = 0; i < 2; i++) { await c.W.recoverSwaps(); await settle(); await wait(3100); }
  ok(swaps(c).length === 1 && (await c.W.balanceSats()) === shown, 'two recoveries with the store still full change nothing');
  ok(mintAsked(c, n0).length === 0, 'and ask the mint nothing: the refused write is tried first, and the mint only once the store takes it',
     JSON.stringify(mintAsked(c, n0)));
  c.refuse = null;
  await wait(3500);
  await c.W.recoverSwaps(); await settle();
  ok(swaps(c).length === 0 && c.W.heldSats() === 0 && (await c.W.balanceSats()) === bal - fee && mergeRows(c).length === 1,
     'with room again, the record is asked about within seconds, as a held one is, not after ten minutes', JSON.stringify({ swaps: swaps(c).length, balance: await c.W.balanceSats(), was: bal, fee }));
}

/* ---- pieces filed from an earlier answer, one spent since --------------------------------------------------------- */
async function filedFromEarlierAnswer() {
  const c = await piled({ feePpk: 100 });
  noBooks(c, 'a piece it holds is spent elsewhere on purpose: its books cannot add up');
  const bal = await c.W.balanceSats();
  let armed = false;
  const real = c.mint.handle;
  c.mint.handle = (m) => { const r = real(m); if (/\/v1\/swap$/.test(m.url)) armed = true; return r; };
  c.refuse = (k) => armed && k === PILE;
  await c.W.mergePile().then((r) => r, (e) => e);
  c.mint.handle = real;
  await c.W.recoverSwaps(); await settle();
  // the store has room; the first piece the mint is asked about after the filing has been spent since (the same words on another phone)
  c.refuse = null;
  let said = null;
  c.fate = (m) => {
    if (said || !/\/v1\/checkstate$/.test(new URL(m.url).pathname)) return null;
    const j = JSON.parse(String(real(m)).split('\n').slice(1).join('\n'));
    if (!j.states || !j.states.length) return null;
    j.states[0].state = 'SPENT';
    said = j.states.length;
    return '200\n' + JSON.stringify(j);
  };
  const before = pile(c).length;
  await wait(3100);
  await c.W.recoverSwaps(); await settle();
  c.fate = null;
  const rec = swaps(c);
  ok(said > 0 && rec.length === 0 && pile(c).length < before && (await c.W.balanceSats()) < bal - 10,
     'filed from the answer the store refused before, what was filed is asked about once, and a piece spent since is not kept',
     JSON.stringify({ asked: said, swaps: rec.length, balance: await c.W.balanceSats(), was: bal }));
}

/* ---- a merge filed by a seed scan of the same words before the recovery files its remembered answer ----------------- */
// every secret held in more than one place across every pile on the page
function twiceHeld(c) {
  const seen = {}, twice = [];
  for (let i = 0; i < c.storage.length; i++) {
    const k = c.storage.key(i);
    if (!/^foxy\.cashu\.proofs/.test(k)) continue;
    get(c, k, []).forEach((p) => { if (p && p.secret) { if (seen[p.secret]) twice.push(p.secret); seen[p.secret] = 1; } });
  }
  return twice;
}
// a merge the mint answered whose pile write the store refused, then room again: what the recovery will file from memory
async function refusedThenRoom() {
  const c = await piled({ feePpk: 100 });
  const bal = await c.W.balanceSats();
  let armed = false;
  const real = c.mint.handle;
  c.mint.handle = (m) => { const r = real(m); if (/\/v1\/swap$/.test(m.url)) armed = true; return r; };
  c.refuse = (k) => armed && k === PILE;
  await c.W.mergePile().then((r) => r, (e) => e);
  c.mint.handle = real;
  const rec = swaps(c)[0];
  c.refuse = null;
  return { c, bal, rec, fee: rec.amount - rec.expect };
}
async function settledOnce(c, bal, fee, what) {
  const shown = await c.W.balanceSats();
  const rows = mergeRows(c);
  ok(shown === bal - fee && twiceHeld(c).length === 0 && swaps(c).length === 0 && c.W.heldSats() === 0
     && rows.length === 1 && Number(rows[0].feeSats) === fee,
     what + ': the balance is what can be spent, no piece is filed twice, the record is settled and the fee has one row',
     JSON.stringify({ balance: shown, truth: bal - fee, twice: twiceHeld(c).length, swaps: swaps(c).length, rows: rows.length, rowFee: rows[0] && rows[0].feeSats, fee }));
  await wait(3100);
  await c.W.recoverSwaps(); await settle();
  ok((await c.W.balanceSats()) === bal - fee && twiceHeld(c).length === 0 && mergeRows(c).length === 1,
     what + ', asked again: nothing changes', JSON.stringify({ balance: await c.W.balanceSats(), rows: mergeRows(c).length }));
}
async function scanThenRemembered() {
  const { c, bal, fee } = await refusedThenRoom();
  // the same words scanned at that mint and adopted with merge: the merge's outputs filed by the scan
  const rows = await c.W.scanSeed(null, [MINT]);
  await c.W.adoptScan(rows, { merge: true });
  await wait(3100);
  const n0 = c.trace.length;
  await c.W.recoverSwaps(); await settle();
  ok(mintAsked(c, n0).indexOf('mint /v1/restore') >= 0, 'every piece it remembered filed already: the answer is let go and the record asked about as any other is',
     JSON.stringify(mintAsked(c, n0)));
  await settledOnce(c, bal, fee, 'a seed scan filed the merge before the recovery filed what it remembered');
}
// a scan that adopts every other one of the merge's outputs; answers the ones it left out
async function adoptPart(c) {
  const rows = await c.W.scanSeed(null, [MINT]);
  const had = {};
  pile(c).forEach((p) => { had[p.secret] = 1; });
  const out = [];
  let n = 0;
  rows.forEach((r) => {
    r.proofs = (r.proofs || []).filter((p) => { if (had[p.secret]) return true; n += 1; if (n % 2) return true; out.push(p); return false; });
  });
  await c.W.adoptScan(rows, { merge: true });
  return out;
}
async function scanAdoptedPart() {
  const { c, bal, fee } = await refusedThenRoom();
  const rows = await c.W.scanSeed(null, [MINT]);
  // of the merge's outputs (what the scan found that the stored pile does not hold), the scan keeps every other one
  const had = {};
  pile(c).forEach((p) => { had[p.secret] = 1; });
  let n = 0, left = 0;
  rows.forEach((r) => {
    r.proofs = (r.proofs || []).filter((p) => { if (had[p.secret]) return true; n += 1; if (n % 2) return true; left += 1; return false; });
  });
  await c.W.adoptScan(rows, { merge: true });
  ok(n > 2 && left > 0 && left < n, 'a scan that adopts only part of the merge’s outputs', JSON.stringify({ outputs: n, leftOut: left }));
  await wait(3100);
  await c.W.recoverSwaps(); await settle();
  await settledOnce(c, bal, fee, 'a scan adopted part of the merge, the recovery the rest');
}
// the scan adopted part; of the rest, the mint calls one spent (the same words elsewhere): that one is not filed
async function partOneSpent() {
  const { c, bal, fee } = await refusedThenRoom();
  noBooks(c, 'a piece the merge made is spent elsewhere on purpose: its books cannot add up');
  const out = await adoptPart(c);
  const gone = out[0];
  const real = c.mint.handle;
  c.fate = (m) => {
    if (!/\/v1\/checkstate$/.test(new URL(m.url).pathname)) return null;
    const j = JSON.parse(String(real(m)).split('\n').slice(1).join('\n'));
    const ys = JSON.parse(m.body || '{}').Ys || [];
    (j.states || []).forEach((st, k) => { if (ys[k] && st.Y === ys[k] && c.spentY === ys[k]) st.state = 'SPENT'; });
    return '200\n' + JSON.stringify(j);
  };
  c.spentY = c.window.CashuTS.hashToCurve(new c.window.Uint8Array(Buffer.from(String(gone.secret), 'utf8'))).toHex(true);
  await wait(3100);
  await c.W.recoverSwaps(); await settle();
  c.fate = null;
  const filed = pile(c).filter((p) => p.secret === gone.secret).length;
  ok(!!c.spentY && filed === 0 && twiceHeld(c).length === 0 && (await c.W.balanceSats()) === bal - fee - Number(gone.amount) && swaps(c).length === 0,
     'a scan adopted part, and of the rest the mint calls one spent: that one is not filed, the rest are, once',
     JSON.stringify({ asked: !!c.spentY, filed, balance: await c.W.balanceSats(), truth: bal - fee - Number(gone.amount), swaps: swaps(c).length }));
}
// the scan adopted part, and the mint cannot say whether the rest are spent: none of them filed until it can
async function partCheckFails() {
  const { c, bal, fee } = await refusedThenRoom();
  await adoptPart(c);
  const shown = await c.W.balanceSats();
  c.fate = (m) => (/\/v1\/checkstate$/.test(new URL(m.url).pathname) ? '500\n{"detail":"down"}' : null);
  await wait(3100);
  await c.W.recoverSwaps(); await settle();
  c.fate = null;
  ok((await c.W.balanceSats()) === shown && swaps(c).length === 1 && twiceHeld(c).length === 0,
     'a scan adopted part, and the mint cannot say whether the rest are spent: none of them is filed, and the record waits',
     JSON.stringify({ balance: await c.W.balanceSats(), before: shown, swaps: swaps(c).length }));
  await wait(3100);
  await c.W.recoverSwaps(); await settle();
  await settledOnce(c, bal, fee, 'and with the mint answering again');
}
// the scan adopted part, and the store refuses the filing of the rest once: the remembered answer stays whole
async function partRefused() {
  const { c, bal, fee } = await refusedThenRoom();
  await adoptPart(c);
  c.refuse = (k) => k === PILE;
  await wait(3100);
  await c.W.recoverSwaps(); await settle();
  c.refuse = null;
  ok(swaps(c).length === 1 && (await c.W.balanceSats()) <= bal - fee, 'a scan adopted part, and the store refuses the filing of the rest: the record waits',
     JSON.stringify({ swaps: swaps(c).length, balance: await c.W.balanceSats() }));
  await wait(3100);
  await c.W.recoverSwaps(); await settle();
  await settledOnce(c, bal, fee, 'and with room again');
}
async function scanThenTokenSent() {
  const { c, bal, fee } = await refusedThenRoom();
  noBooks(c, 'the merge is settled only once the token is claimed, and its row with it');
  const had = {};
  pile(c).forEach((p) => { had[p.secret] = 1; });
  const rows = await c.W.scanSeed(null, [MINT]);
  await c.W.adoptScan(rows, { merge: true });
  // with no route, a token handed over from the pile as it stands: the merge's outputs in it, unspent at the mint until claimed
  offline(c);
  const tok = await c.W.sendToken(1000000);
  online(c);
  const info = c.W.tokenInfo(tok.token || tok);
  const sent = {};
  (info.proofs || []).forEach((p) => { sent[p.secret] = 1; });
  const outputsSent = (info.proofs || []).filter((p) => !had[p.secret]).length;
  const before = await c.W.balanceSats();
  await wait(3100);
  await c.W.recoverSwaps(); await settle();
  const back = pile(c).filter((p) => sent[p.secret]).length;
  ok(outputsSent > 0 && back === 0 && (await c.W.balanceSats()) === before && before === bal - fee - sum(info.proofs) && twiceHeld(c).length === 0,
     'a seed scan filed the merge and a token went out with its outputs in it: the recovery files none of them again',
     JSON.stringify({ outputsSent, filedAgain: back, balance: await c.W.balanceSats(), before, truth: bal - fee - sum(info.proofs) }));
}
async function fileFoundTwice() {
  const c = await piled({}, 4);
  const was = pile(c);
  const bal = await c.W.balanceSats();
  // one piece out of the pile, then filed with a copy of itself and with a piece the pile still holds
  const out = was[0];
  c.storage.setItem(PILE, JSON.stringify(was.slice(1)));
  c.W._fileFound({ id: 'test-filed-twice', mint: MINT, unit: 'sat', inputs: [] }, [out, out, was[1]], MINT);
  const now = pile(c);
  ok(now.length === was.length && twiceHeld(c).length === 0 && (await c.W.balanceSats()) === bal,
     'a found swap filed with a piece the pile holds already, and the same piece twice: each piece is filed once',
     JSON.stringify({ pieces: now.length, was: was.length, twice: twiceHeld(c).length, balance: await c.W.balanceSats(), bal }));
}

/* ---- a payment made while a merge's mint says nothing ---------------------------------------------------------------- */
async function paymentBehindMerge(mode) {
  const c = await piled({});
  const bal = await c.W.balanceSats();
  c.W._mergeDeadlineMs = 1000;
  let first = true;
  c.hang = () => { if (!first) return null; first = false; return { reach: mode === 'made', failAfter: 5000 }; };
  const t0 = Date.now();
  let mergeRes = null, mergeAt = 0, payAt = 0, payErr = null;
  c.W.mergePile().then((r) => { mergeRes = r; mergeAt = Date.now() - t0; }, (e) => { mergeRes = { threw: String(e && e.message) }; mergeAt = Date.now() - t0; });
  while (!swapsAsked(c) && Date.now() - t0 < 8000) await wait(20);
  const asked = Date.now();
  const rec = swaps(c)[0];
  c.W.sendToken(100).then(() => { payAt = Date.now() - t0; }, (e) => { payAt = Date.now() - t0; payErr = String(e && e.message).slice(0, 80); });
  while (!payAt && Date.now() - t0 < 9000) await wait(100);
  ok(payAt > 0 && payAt < 4000 && !payErr && mergeRes && mergeRes.skipped === 'kept, to be settled',
     'the mint ' + (mode === 'made' ? 'makes the merge and its answer is lost' : 'never gets the merge') + ': a payment started behind it goes within the merge’s deadline, not after its request gives up',
     JSON.stringify({ payAt, payErr, mergeAt, mergeRes }));
  ok(c.W.heldSats() === sum(rec.inputs) && (await c.W.balanceSats()) === bal - 100 - sum(rec.inputs),
     'the merge’s pieces are held out of the balance while it is out', JSON.stringify({ held: c.W.heldSats(), inputs: sum(rec.inputs), balance: await c.W.balanceSats() }));
  const outputs = JSON.stringify(rec.outputs);
  // the request gives up five seconds after it left
  await wait(Math.max(0, 5600 - (Date.now() - asked)));
  await settle();
  ok(JSON.stringify((swaps(c)[0] || {}).outputs) === outputs, 'the payment’s counters are not written to the merge’s record');
  // the request has given up; twenty seconds on, the recovery asks the mint
  const l = swaps(c);
  l.forEach((r) => { r.at -= 30; r.lastTry = 0; });
  c.storage.setItem('foxy.cashu.swaps', JSON.stringify(l));
  await c.W.recoverSwaps(); await settle();
  ok(swaps(c).length === 0 && c.W.heldSats() === 0 && (await c.W.balanceSats()) === bal - 100 && spentAt(c, pile(c)).length === 0,
     'the next recovery settles the merge: ' + (mode === 'made' ? 'its outputs filed' : 'its pieces back') + ', the balance less the payment alone',
     JSON.stringify({ swaps: swaps(c).length, held: c.W.heldSats(), balance: await c.W.balanceSats(), was: bal }));
}

/* ---- the fee's row refused past the record's first two tries ------------------------------------------------------- */
async function rowRefusedPastTwoTries() {
  const c = await piled({ feePpk: 100 });
  const bal = await c.W.balanceSats();
  let armed = false;
  const real = c.mint.handle;
  c.mint.handle = (m) => { const r = real(m); if (/\/v1\/swap$/.test(m.url)) armed = true; return r; };
  c.refuse = (k) => armed && k === 'foxy.cashu.log';
  const res = await c.W.mergePile().then((r) => r, (e) => ({ threw: String(e && e.message).slice(0, 80) }));
  c.mint.handle = real;
  const n0 = c.trace.length;
  for (let i = 0; i < 3; i++) { await c.W.recoverSwaps(); await settle(); await wait(3100); }
  const rec = swaps(c)[0] || {};
  ok(!!res.merged && swaps(c).length === 1 && Number(rec.tried) >= 2 && mergeRows(c).length === 0 && heldStore(c)[rec.id] === undefined,
     'the merge filed, its row refused through three recoveries: the record is kept, past its first two tries, and nothing is held',
     JSON.stringify({ merged: res.merged, swaps: swaps(c).length, tried: rec.tried }));
  ok(mintAsked(c, n0).length === 0, 'and the mint is asked nothing for a row the store will not take', JSON.stringify(mintAsked(c, n0)));
  c.refuse = null;
  await c.W.recoverSwaps(); await settle();
  ok(swaps(c).length === 0 && mergeRows(c).length === 1 && mergeRows(c)[0].feeSats === res.fee && (await c.W.balanceSats()) === bal - res.fee,
     'with room again, the next recovery a few seconds on writes the row and lets the record go, not ten minutes later',
     JSON.stringify({ swaps: swaps(c).length, rows: mergeRows(c).length, balance: await c.W.balanceSats(), was: bal, fee: res.fee }));
  await wait(3100);
  await c.W.recoverSwaps(); await settle();
  ok(mergeRows(c).length === 1 && mintAsked(c, n0).length === 0, 'and asked again writes no second one, the mint asked nothing throughout',
     JSON.stringify({ rows: mergeRows(c).length, asked: mintAsked(c, n0).length }));
}

/* ---- a payment made while the merge asks a silent mint what became of a request that failed ----------------------- */
async function paymentBehindLostAsking(mode) {
  const c = await piled({});
  const bal = await c.W.balanceSats();
  // the request fails well inside the deadline, and the asking after it is answered well after
  c.W._mergeDeadlineMs = 6000;
  let first = true;
  c.hang = () => { if (!first) return null; first = false; return { reach: mode === 'made', failAfter: 100 }; };
  const slow = slowRestores(c);
  slow.ms = 9000;
  const t0 = Date.now();
  let mergeRes = null, payAt = 0, payErr = null;
  c.W.mergePile().then((r) => { mergeRes = r; }, (e) => { mergeRes = { threw: String(e && e.message) }; });
  while (!swapsAsked(c) && Date.now() - t0 < 8000) await wait(20);
  const rec = swaps(c)[0];
  const outputs = JSON.stringify(rec.outputs);
  c.W.sendToken(100).then(() => { payAt = Date.now() - t0; }, (e) => { payAt = Date.now() - t0; payErr = String(e && e.message).slice(0, 80); });
  while (!payAt && Date.now() - t0 < 12000) await wait(50);
  ok(payAt > 0 && payAt < 7500 && !payErr && slow.held > 0 && !slow.answered && mergeRes && mergeRes.skipped === 'kept, to be settled',
     'the merge’s request failed (' + (mode === 'made' ? 'the mint made it' : 'the mint never got it') + ') and the mint is silent to the asking that follows: a payment behind it goes at the merge’s deadline',
     JSON.stringify({ payAt, payErr, mergeRes, restoresHeld: slow.held, answered: slow.answered }));
  ok(c.W.heldSats() === sum(rec.inputs) && (await c.W.balanceSats()) === bal - 100 - sum(rec.inputs),
     'the merge’s pieces are held out of the balance meanwhile', JSON.stringify({ held: c.W.heldSats(), inputs: sum(rec.inputs), balance: await c.W.balanceSats() }));
  // the asking answers late: what it comes to is dropped, and the record is the recovery's
  while (!slow.answered && Date.now() - t0 < 20000) await wait(100);
  await wait(300);
  await settle();
  slow.ms = 0;
  ok(swaps(c).length === 1 && JSON.stringify(swaps(c)[0].outputs) === outputs && c.W.heldSats() === sum(rec.inputs) && (await c.W.balanceSats()) === bal - 100 - sum(rec.inputs),
     'the late answer files nothing and drops nothing: the record and its held pieces wait for the recovery',
     JSON.stringify({ swaps: swaps(c).length, held: c.W.heldSats(), balance: await c.W.balanceSats() }));
  const l = swaps(c);
  l.forEach((r) => { r.at -= 30; r.lastTry = 0; });
  c.storage.setItem('foxy.cashu.swaps', JSON.stringify(l));
  await c.W.recoverSwaps(); await settle();
  ok(swaps(c).length === 0 && c.W.heldSats() === 0 && (await c.W.balanceSats()) === bal - 100 && spentAt(c, pile(c)).length === 0 && mergeRows(c).length === 0,
     'the next recovery settles it once: ' + (mode === 'made' ? 'its outputs filed' : 'its pieces back') + ', the balance less the payment alone',
     JSON.stringify({ swaps: swaps(c).length, held: c.W.heldSats(), balance: await c.W.balanceSats(), was: bal }));
}

(async () => {
  await refusedCountersBehind();
  await secondPhone();
  await feeChanged(200);
  await feeChanged(0);
  await pileWriteRefused();
  await rowRefused();
  await heldWriteRefused();
  await killInsideHold();
  await lostAnswerPileRefused();
  await lostAnswerSecondWriteRefused();
  await keptOutCadence();
  await paymentBehindMerge('lost');
  await paymentBehindMerge('made');
  await rowRefusedPastTwoTries();
  await filedFromEarlierAnswer();
  await paymentBehindLostAsking('lost');
  await paymentBehindLostAsking('made');
  await scanThenRemembered();
  await scanAdoptedPart();
  await partOneSpent();
  await partCheckFails();
  await partRefused();
  await scanThenTokenSent();
  await fileFoundTwice();
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
