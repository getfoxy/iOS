'use strict';
/* flashcard-takeback-word.js — RESTORE LOST CARD and how far one answer of the mint's is believed.
 *
 *     node tests/flashcard-takeback-word.js
 *
 * The take-back (21a-flashcard.js `cardTakeBack`) spends a lost card's pieces by this phone's own key, after their date, in a swap
 * whose outputs are this phone's, from its seed. Two holes, found by the fourth review of b20/appbugs (probes p16, p17), and what
 * they are now:
 *
 *   1. The mint did the take-back's swap, and the answer the phone heard was "already spent" (the request delivered twice, its first
 *      answer lost): 11001 at HTTP 400, at 500 (CDK before 0.15 answers every refusal so, its words in `error`), in the old words
 *      and the new. That is never an ending until NUT-09 has been asked for THIS swap's own outputs: they restore, and the money is
 *      this phone's (back in the balance, its entry written, the books right). Where they do not restore yet, the swap's record is
 *      kept, said ("spent, not restored"), and asked again at later settles, never dropped on one answer.
 *   2. ONE answer "SPENT" (a flaky proxy, a mint's bad hour) stamped a lost card's pieces spent on this phone's file: RESTORE LOST
 *      CARD then read "Empty" with no press, and the first RESTORE said NOTHING WAS LEFT ON IT, while the money sat unspent at the
 *      mint. Now a piece is spent on file only when the mint has said so at two askings some minutes apart; one said spent once
 *      keeps its row's figure and its press, and RESTORE says what is not confirmed rather than NOTHING WAS LEFT.
 *
 * And, in the same code: a piece whose proof cannot be rebuilt here counts as waiting and is said; a set of pieces with no key on
 * this phone is skipped and said, never the end of the whole RESTORE; no mint's or transport's own text reaches a screen; and a
 * take-back killed at every write to the store comes back whole on the next launch.
 */
const { page, funded, newCard, settle, history, MINT } = require('./flashcard-kit');
const { appOn } = require('./flashcard-ui-kit');
const { noBooks, books } = require('./harness');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const res = (p) => p.then((r) => r, (e) => e);
const MONTH = 31 * 24 * 3600 * 1000;
const MIN = 60 * 1000;
const SWAPS = 'foxy.cashu.swaps', TAKEN = 'foxy.flashcard.taken', CARDS = 'foxy.flashcard.cards';
const quiet = (c) => { c.window.console.log = () => {}; c.window.console.warn = () => {}; };
const placed = (card) => card.state.slots.map((x, i) => (x.status === 1 ? { i, nonce: x.data.substr(24, 64), amount: parseInt(x.data.substr(16, 8), 16) } : null)).filter(Boolean);
const unspentAt = (H, real) => real.filter((p) => !H.mint.spentSecrets.some((s) => s.indexOf(p.nonce) >= 0)).reduce((a, p) => a + p.amount, 0);
const sum = (l) => l.reduce((a, p) => a + p.amount, 0);
const stored = (H, k, d) => { try { const v = JSON.parse(H.storage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
const filed = (H, key) => (stored(H, CARDS, {})[key] || {}).pieces || {};
const isSwap = (m) => /\/v1\/swap$/.test(new URL(m.url).pathname);
const isCheck = (m) => /\/v1\/checkstate$/.test(new URL(m.url).pathname);
const isRestore = (m) => /\/v1\/restore$/.test(new URL(m.url).pathname);
const lie = (m) => '200\n' + JSON.stringify({ states: (JSON.parse(m.body || '{}').Ys || []).map((Y) => ({ Y, state: 'SPENT', witness: null })) });
// a clock moved on, for the page and the test mint (which reads the page's)
function later(c, ms) {
  const real = c.window.Date.now.bind(c.window.Date);
  c.window.Date.now = () => real() + ms;
  return () => { c.window.Date.now = real; };
}
async function loaded(H, sats) {
  const card = newCard(H, undefined, {});
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  card.tap();
  await H.W.cardPrepare(await H.W.cardLook(card, { mine: true, short: true }), sats);
  card.tap();
  await H.W.cardWrite(card, { pin: '1234' });
  return card;
}
// the app's own RESTORE LOST CARD, its rows and what a press of one ends on
function app(H) {
  const a = appOn(H, { screen: 'home', stack: [] });
  a.cards = [];
  a.blockedCard = (kind, spec) => a.cards.push(Object.assign({ kind }, spec));
  a.stageScreen = () => {};
  a.hideStage = () => {};
  a.price = 60000;
  return a;
}
const rowOf = (a, key) => a.fcLostRows().filter((r) => r.key === key)[0] || null;
async function pressed(a, H, key) {
  a.cards = [];
  a.toasts = [];
  a.fcTakeBack(key);
  for (let i = 0; i < 40 && !a.cards.length && a.state.screen !== 'paid'; i++) await settle();
  const c = a.cards[a.cards.length - 1];
  return c ? c.title + ': ' + c.reason : a.state.screen === 'paid' ? 'RESTORED ' + a.state.paidAmount + (a.toasts.length ? ' | ' + a.toasts.join(' | ') : '') : '(nothing shown)';
}

/* ---- 1. "already spent" after the mint did the take-back's swap --------------------------------------------------------- */
const SPENT_SAID = {
  '400': '400\n{"code":11001,"detail":"Token already spent."}',
  '400-new-words': '400\n{"code":11001,"detail":"proofs already spent"}',
  '500': '500\n{"code":11001,"detail":"Token already spent."}',
  '500-cdk-0.8': '500\n{"code":11001,"error":"Token Already Spent","detail":null}',
};
async function tookThenSpent(mode) {
  const H = await funded({}, 60000); quiet(H);
  const card = await loaded(H, 300);
  const real = placed(card);
  const b0 = await H.W.balanceSats();
  let dup = 0;
  // the first delivery done (our outputs signed), and the answer heard is the second's
  H.fate = (m) => { if (!isSwap(m) || dup++ > 0) return null; H.mint.handle(m); return SPENT_SAID[mode]; };
  const back = later(H, MONTH);
  const r = await res(H.W.cardTakeBack(card.key));
  await settle();
  back();
  H.fate = null;
  const gained = (await H.W.balanceSats()) - b0;
  const entry = history(H).filter((e) => e.hash === r.hash)[0] || {};
  ok(r.amount === 300 && gained === 300 && unspentAt(H, real) === 0,
     mode + ': the mint did the take-back and said "already spent": its own outputs are asked for, and the 300 are back',
     'answer ' + JSON.stringify(r.card ? r.card + ': ' + r.message : r) + ', +' + gained);
  ok(entry.dir === 'in' && entry.sats === 300 && entry.lost === true && entry.card === card.key,
     mode + ': with the ordinary take-back entry', JSON.stringify([entry.dir, entry.sats, entry.lost, entry.card === card.key]));
  ok(stored(H, SWAPS, []).length === 0 && stored(H, TAKEN, []).length === 0 && (H.W.cardsList().filter((x) => x.key === card.key)[0] || {}).takenBack > 0,
     mode + ': nothing left waiting, and the card’s row is taken back', stored(H, SWAPS, []).length + ' swap records, ' + stored(H, TAKEN, []).length + ' taken rows');
}

/* The mint did it, and its first answer to NUT-09 is empty (a lie, or a mint that has not written it yet): the record is kept and
 * said, never dropped (past the two minutes a record with nothing at its counters was let go after), and a later settle finds it. */
async function spentNotRestored() {
  const H = await funded({}, 60000); quiet(H);
  const card = await loaded(H, 300);
  const real = placed(card);
  const b0 = await H.W.balanceSats();
  let dup = 0, lies = 0;
  H.fate = (m) => {
    if (isSwap(m) && dup++ === 0) { H.mint.handle(m); return SPENT_SAID['400']; }
    if (isRestore(m) && lies < 3) { lies++; return '200\n{"outputs":[],"signatures":[],"promises":[]}'; }
    return null;
  };
  let back = later(H, MONTH);
  const r = await res(H.W.cardTakeBack(card.key));
  await settle();
  back();
  const rec = stored(H, SWAPS, []);
  ok(!(r instanceof Error) && r.amount === 0 && r.unrestored === 300,
     'spent, and its outputs not restored yet: RESTORE says 300 are spent and not back yet, not that it was all spent', JSON.stringify(r.card ? r.card + ': ' + r.message : r));
  ok(rec.length === 1 && rec[0].unrestored && stored(H, TAKEN, []).length === 1 && stored(H, TAKEN, [])[0].unrestored,
     'the swap’s record is kept, marked spent and not restored, and the card’s row of it with it', JSON.stringify(rec.map((x) => [x.kind, !!x.unrestored])));
  const a = app(H);
  back = later(H, MONTH + MIN);
  const said = await pressed(a, H, card.key);
  back();
  ok(!/NOTHING WAS LEFT/.test(said) && /not back yet|keeps asking/i.test(said), 'and the screen says so', said);
  // asked again three minutes on and an hour on (the mint still saying nothing): kept, never dropped
  for (const at of [3 * MIN, 61 * MIN]) {
    back = later(H, MONTH + at);
    await res(H.W.recoverSwaps()); await settle();
    await res(H.W.cardSettle()); await settle();
    back();
  }
  ok(stored(H, SWAPS, []).length === 1 && (await H.W.balanceSats()) === b0, 'asked again with nothing found: still kept', lies + ' empty answers');
  // the mint answers: the money is back, the row and the record go, the entry is the take-back's
  back = later(H, MONTH + 3 * 3600 * 1000);
  await res(H.W.recoverSwaps()); await settle();
  await res(H.W.cardSettle()); await settle();
  back();
  H.fate = null;
  const gained = (await H.W.balanceSats()) - b0;
  const entry = history(H).filter((e) => /^cardback-/.test(e.hash))[0] || {};
  ok(gained === 300 && unspentAt(H, real) === 0 && stored(H, SWAPS, []).length === 0 && stored(H, TAKEN, []).length === 0,
     'once NUT-09 answers, the 300 are back and nothing is left waiting', '+' + gained + ', ' + stored(H, SWAPS, []).length + ' records, ' + stored(H, TAKEN, []).length + ' rows');
  ok(entry.sats === 300 && entry.lost === true && entry.card === card.key, 'with the take-back’s entry', JSON.stringify([entry.sats, entry.lost, entry.card === card.key]));
  const f = filed(H, card.key);
  ok(Object.values(f).every((x) => x.spent), 'and the card’s pieces are off its row', Object.values(f).filter((x) => x.spent).length + ' of ' + Object.keys(f).length);
}

/* ---- 2. one answer "SPENT" is not the end of a card's money ------------------------------------------------------------- */
async function oneLie() {
  const H = await funded({}, 60000); quiet(H);
  const card = await loaded(H, 300);
  const b0 = await H.W.balanceSats();
  let lied = 0;
  H.fate = (m) => (isCheck(m) && lied++ === 0 ? lie(m) : null);
  let back = later(H, MONTH);
  const t1 = await res(H.W.cardTakeBack(card.key));
  await settle();
  back();
  H.fate = null;
  ok(t1.amount === 0 && t1.unsure === 300, 'one lying SPENT in RESTORE: nothing taken, and 300 said spent once, not confirmed', JSON.stringify(t1));
  const a = app(H);
  back = later(H, MONTH + MIN);
  const row = rowOf(a, card.key);
  const list = H.W.cardsList().filter((x) => x.key === card.key)[0];
  back();
  ok(list.amount === 300 && list.due && row && row.ready && typeof row.tap === 'function',
     'the RESTORE LOST CARD row still says 300 and can be pressed', JSON.stringify([list.amount, list.due, row && row.sub, row && row.ready]));
  // the same lie, told again a minute later: two askings too close together are still one
  H.fate = (m) => (isCheck(m) ? lie(m) : null);
  back = later(H, MONTH + 2 * MIN);
  const said = await pressed(a, H, card.key);
  back();
  H.fate = null;
  ok(!/NOTHING WAS LEFT/.test(said) && /spent/i.test(said) && /again/i.test(said),
     'pressed a minute later, the mint lying again: it says what is not confirmed, never NOTHING WAS LEFT ON IT', said);
  // honest a day on: taken back
  back = later(H, MONTH + 86400000);
  const t2 = await res(H.W.cardTakeBack(card.key));
  await settle();
  back();
  ok(t2.amount === 300 && (await H.W.balanceSats()) - b0 === 300, 'a day later, the mint honest: the 300 come back', JSON.stringify(t2));
}

async function twiceApart() {
  const H = await funded({}, 60000); quiet(H);
  const card = await loaded(H, 300);
  // the pieces spent for real (another phone took them back by the card), and the mint saying so at every asking
  H.fate = (m) => (isCheck(m) ? lie(m) : null);
  let back = later(H, MONTH);
  const t1 = await res(H.W.cardTakeBack(card.key));
  await settle();
  back();
  back = later(H, MONTH + 11 * MIN);
  const t2 = await res(H.W.cardTakeBack(card.key));
  await settle();
  back();
  ok(t1.unsure === 300 && t2.amount === 0 && !(t2.unsure > 0), 'said spent at two askings eleven minutes apart: confirmed spent', JSON.stringify([t1, t2]));
  const a = app(H);
  back = later(H, MONTH + 12 * MIN);
  const row = rowOf(a, card.key);
  const said = await pressed(a, H, card.key);
  back();
  H.fate = null;
  ok(row && !row.ready && /^Empty/.test(row.sub), 'its row reads Empty, with no press', JSON.stringify(row && [row.sub, row.ready]));
  ok(/^NOTHING WAS LEFT ON IT/.test(said), 'and RESTORE says NOTHING WAS LEFT ON IT only now', said);
}

// RESTORE CARD's look, as the screen opens (`cardsStillAtMint`), lied to once
async function lookLie() {
  const H = await funded({}, 60000); quiet(H);
  const card = await loaded(H, 300);
  const b0 = await H.W.balanceSats();
  let lied = 0;
  H.fate = (m) => (isCheck(m) && lied++ === 0 ? lie(m) : null);
  const a = app(H);
  let back = later(H, MONTH);
  a.state.till = false;
  a.fcRestoreLost();
  for (let i = 0; i < 10; i++) await settle();
  const row = rowOf(a, card.key);
  back();
  H.fate = null;
  ok(row && row.ready && typeof row.tap === 'function' && !/^Empty/.test(row.sub),
     'one lying answer to the look as RESTORE LOST CARD opens: the row is not Empty and can still be pressed', JSON.stringify(row && [row.sub, row.top, row.ready]));
  back = later(H, MONTH + MIN);
  const said = await pressed(a, H, card.key);
  back();
  ok(/^RESTORED 300/.test(said) && (await H.W.balanceSats()) - b0 === 300, 'and pressed, the mint honest, the 300 come back', said);
}

/* ---- 3. pieces this phone cannot rebuild or unlock --------------------------------------------------------------------------- */
async function noKeyGroup() {
  const H = await funded({}, 60000); quiet(H);
  const card = await loaded(H, 300);
  const b0 = await H.W.balanceSats();
  // one piece on file under a refund key this phone has no secret for: its set has no key here
  const all = stored(H, CARDS, {});
  const ps = all[card.key].pieces;
  const odd = Object.keys(ps).sort((x, y) => ps[y].amount - ps[x].amount)[0];
  const oddAmt = ps[odd].amount;
  ps[odd].rk = Buffer.from(H.window.CashuTS.getPubKeyFromPrivKey(H.window.Uint8Array.from(Buffer.alloc(32, 7)))).toString('hex');
  H.storage.setItem(CARDS, JSON.stringify(all));
  let back = later(H, MONTH);
  const r = await res(H.W.cardTakeBack(card.key));
  await settle();
  back();
  const gained = (await H.W.balanceSats()) - b0;
  ok(!(r instanceof Error) && r.amount === 300 - oddAmt && gained === 300 - oddAmt && r.noKey === oddAmt,
     'a set of pieces with no key here is skipped and said; the rest comes back', JSON.stringify(r.card ? r.card + ': ' + r.message : r) + ' +' + gained);
  const a = app(H);
  back = later(H, MONTH + MIN);
  const said = await pressed(a, H, card.key);
  back();
  ok(!/NOTHING WAS LEFT/.test(said) && /unlock/i.test(said), 'pressed again with only that set left: it says this phone cannot unlock it', said);
}

async function keysUnknown() {
  const H = await funded({}, 60000); quiet(H);
  const card = await loaded(H, 300);
  // the phone launched again, its keychain not giving the card's secret, and one piece on file with no keys kept
  const kept = {};
  for (let i = 0; i < H.storage.length; i++) kept[H.storage.key(i)] = H.storage.getItem(H.storage.key(i));
  const cards = JSON.parse(kept[CARDS]);
  const n = Object.keys(cards[card.key].pieces)[0];
  const amt = cards[card.key].pieces[n].amount;
  delete cards[card.key].pieces[n].k; delete cards[card.key].pieces[n].rk;
  kept[CARDS] = JSON.stringify(cards);
  H.phone.hooks.refuse = (m) => (m && m.action === 'cardSecretRead' ? 'The keychain did not answer.' : null);
  const K = page({ storage: kept, phone: H.phone, sharedMint: H.mint });
  quiet(K);
  const back = later(K, MONTH), backH = later(H, MONTH);
  await K.W.connect(MINT, null, null, { remember: true });
  const r = await res(K.W.cardTakeBack(card.key));
  await settle();
  back(); backH();
  H.phone.hooks.refuse = null;
  noBooks(K, 'a relaunch whose pile is the first page’s');
  ok(!(r instanceof Error) && r.unknown === amt, 'a piece whose proof cannot be rebuilt here counts as waiting, and is said', JSON.stringify(r.card ? r.card + ': ' + r.message : r));
  ok(!(r instanceof Error) && r.noKey === 300 - amt, 'and the pieces this phone holds no key for are said, not the end of RESTORE', JSON.stringify(r));
}

// a mint's or a transport's own words never reach a screen
async function rawText() {
  const H = await funded({}, 60000); quiet(H);
  const card = await loaded(H, 300);
  H.fate = (m) => (isSwap(m) ? '503\n{"detail":"psql: FATAL xyzzy-internal at 10.0.0.7"}' : null);
  const back = later(H, MONTH);
  const r = await res(H.W.cardTakeBack(card.key));
  await settle();
  back();
  H.fate = null;
  noBooks(H, 'a take-back left waiting on purpose');
  ok(r && r.card && !/xyzzy|psql|10\.0\.0\.7/.test(String(r.message)), 'a mint’s own error text is never added to what the screen says', JSON.stringify(r && [r.card, r.message]));
}

/* ---- 4. a take-back killed at every write to the store ----------------------------------------------------------------- */
async function killedAt(n, mode) {
  const H = await funded({}, 60000); quiet(H);
  const card = await loaded(H, 300);
  const real = placed(card);
  const b0 = await H.W.balanceSats();
  // the books as they stood before the take-back: the page launched again is judged from there, not from a store cut part way
  const before = books(H);
  const P = H.window.Storage.prototype, set0 = P.setItem, rm0 = P.removeItem;
  let writes = 0, snap = null;
  const take = () => {
    writes += 1;
    if (writes !== n || snap) return;
    snap = {};
    for (let i = 0; i < H.storage.length; i++) snap[H.storage.key(i)] = H.storage.getItem(H.storage.key(i));
    // killed: nothing it asks from here reaches the mint
    H.deaf = true;
  };
  P.setItem = function (k, v) { const out = set0.call(this, k, v); take(); return out; };
  P.removeItem = function (k) { const out = rm0.call(this, k); take(); return out; };
  let dup = 0;
  H.fate = (m) => { if (mode !== '400' || !isSwap(m) || dup++ > 0) return null; H.mint.handle(m); return SPENT_SAID['400']; };
  const back = later(H, MONTH);
  await res(H.W.cardTakeBack(card.key));
  await settle();
  back();
  P.setItem = set0; P.removeItem = rm0;
  H.fate = null;
  noBooks(H, 'killed part way');
  if (!snap) return { n, writes, over: true };
  const K = page({ storage: snap, phone: H.phone, sharedMint: H.mint });
  K.booksFrom = before;
  if (!process.env.FOXY_KILL) quiet(K);
  if (process.env.FOXY_KILL) console.log('killed after write ' + n + '; on disk: ' + Object.keys(snap).filter((k) => /swaps|taken|cards|proofs|log/.test(k)).map((k) => k + '=' + String(snap[k]).length).join(', '));
  for (const at of [MONTH + 3 * MIN, MONTH + 20 * MIN, MONTH + 2 * 3600 * 1000]) {
    const bk = later(K, at), bh = later(H, at);
    if (!K.W.mintUrl) await res(K.W.connect(MINT, null, null, { remember: true }));
    const rs = await res(K.W.recoverSwaps()); await settle();
    const cs = await res(K.W.cardSettle()); await settle();
    const tb = await res(K.W.cardTakeBack(card.key)); await settle();
    if (process.env.FOXY_KILL) console.log('relaunch at +' + Math.round((at - MONTH) / MIN) + ' min:', JSON.stringify(rs), JSON.stringify(cs), JSON.stringify(tb.card ? tb.card + ': ' + tb.message : tb));
    bk(); bh();
  }
  const gained = (await K.W.balanceSats()) - b0;
  const left = unspentAt(H, real);
  if (process.env.FOXY_KILL) console.log('entries:', JSON.stringify(history(K).map((e) => [e.hash, e.dir, e.sats, e.memo, e.lost])), 'snapshot swaps:', snap[SWAPS]);
  const recs = stored(K, SWAPS, []).map((x) => x.kind + (x.unrestored ? ' unrestored' : '') + ' ' + (x.into || ''))
    .concat(stored(K, TAKEN, []).map((x) => 'taken ' + x.id + (x.unrestored ? ' unrestored' : '')));
  return { n, writes, gained, left, whole: gained + left === sum(real), waiting: recs.length, recs };
}

(async () => {
  // (a single kill, for looking into one: FOXY_KILL=6:plain)
  if (process.env.FOXY_KILL) {
    const [n, mode] = process.env.FOXY_KILL.split(':');
    console.log(JSON.stringify(await killedAt(Number(n), mode || 'plain')));
    process.exit(0);
  }
  for (const mode of Object.keys(SPENT_SAID)) await tookThenSpent(mode);
  await spentNotRestored();
  await oneLie();
  await twiceApart();
  await lookLie();
  await noKeyGroup();
  await keysUnknown();
  await rawText();
  for (const mode of ['plain', '400']) {
    const bad = [];
    let n = 1, last = null;
    for (; n < 80; n++) {
      last = await killedAt(n, mode);
      if (last.over) break;
      if (!last.whole || last.waiting) bad.push(last);
    }
    ok(n > 3 && !bad.length, 'a take-back (' + mode + ') killed at each of its ' + (n - 1) + ' writes to the store: launched again, every sat is back or still at the mint, nothing left waiting',
       bad.map((b) => JSON.stringify(b)).join(' ') || '');
  }
  console.log('\n' + (failed ? failed + ' flashcard-takeback-word check(s) failed' : 'all flashcard-takeback-word checks pass'));
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
