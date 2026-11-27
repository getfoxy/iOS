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
const { page, funded, newCard, settle, history, MINT, OTHER_WORDS } = require('./flashcard-kit');
const { appOn } = require('./flashcard-ui-kit');
const { noBooks, books, booksWrong } = require('./harness');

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
  ok(!/NOTHING WAS LEFT/.test(said) && /already spent\. If this phone spent it, it comes back here\./.test(said), 'and the screen says so', said);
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
  /* What the mint SAYS of a lost card's pieces (NUT-07) is never acted on (probe t1): lied to at every asking, at the looks as RESTORE
   * LOST CARD opens and at the press, the pieces are sent to be swapped all the same, and the money comes back. */
  const H = await funded({}, 60000); quiet(H);
  const card = await loaded(H, 300);
  const b0 = await H.W.balanceSats();
  H.fate = (m) => (isCheck(m) ? lie(m) : null);
  const a = app(H);
  for (const at of [7 * 86400000, 7 * 86400000 + 11 * MIN, 8 * 86400000]) {
    const bk = later(H, at); a.state.till = false; a.fcRestoreLost(); for (let i = 0; i < 10; i++) await settle(); bk();
  }
  const f = filed(H, card.key);
  let back = later(H, MONTH);
  const row = rowOf(a, card.key);
  back();
  ok(!Object.values(f).some((x) => x.spent) && Object.values(f).every((x) => x.saidSpent) && row && row.ready && !/^Empty/.test(row.sub),
     'three lying looks, days and minutes apart: the pieces are noted as said spent, never stamped spent, and the row keeps its press', JSON.stringify(row && [row.sub, row.ready]));
  back = later(H, MONTH);
  const said = await pressed(a, H, card.key);
  back();
  H.fate = null;
  ok(/^RESTORED 300/.test(said) && (await H.W.balanceSats()) - b0 === 300, 'pressed with the mint lying still: the pieces are sent all the same and the 300 come back', said);
}

/* A finder spent the pieces first (probe t6): every take-back swap is refused as already spent, NUT-09 has nothing, NUT-07 says spent.
 * Given up only after two refused take-backs a day or more apart, and said as spent, not by this phone; never on what the mint says. */
async function finderFirst() {
  const H = await funded({}, 60000); if (!process.env.LOUD) quiet(H);
  const card = await loaded(H, 300);
  const b0 = await H.W.balanceSats();
  let swaps = 0;
  H.fate = (m) => {
    if (isSwap(m)) { swaps++; return SPENT_SAID['400']; }
    if (isCheck(m)) return lie(m);
    if (isRestore(m)) return '200\n{"outputs":[],"signatures":[],"promises":[]}';
    return null;
  };
  const a = app(H);
  let back = later(H, MONTH);
  const said1 = await pressed(a, H, card.key);
  back();
  back = later(H, MONTH + 11 * MIN);
  const s1 = swaps;
  const said2 = await pressed(a, H, card.key);
  const row2 = rowOf(a, card.key);
  back();
  ok(/^NOT RESTORED YET: The mint says .* of it was already spent\. If this phone spent it, it comes back here\.$/.test(said1) && swaps === s1 && /^NOT RESTORED YET/.test(said2) && row2 && row2.ready,
     'refused as already spent, nothing given back: said so, the row keeps its press, and a press minutes later posts nothing again', said1 + ' / ' + said2 + ' / swaps ' + s1 + '→' + swaps);
  for (const at of [3 * MIN, 2 * 3600 * 1000, 20 * 3600 * 1000]) {
    const bk = later(H, MONTH + at); await res(H.W.recoverSwaps()); await settle(); await res(H.W.cardSettle()); await settle(); bk();
  }
  ok(stored(H, TAKEN, []).length >= 1 && stored(H, SWAPS, []).some((x) => x.unrestored), 'asked again by the recovery for a day: still kept');
  back = later(H, MONTH + 25 * 3600 * 1000);
  const said3 = await pressed(a, H, card.key);
  const row3 = rowOf(a, card.key);
  back();
  H.fate = null;
  const f3 = filed(H, card.key);
  ok(/^NOTHING WAS LEFT ON IT: The mint says .* of it was spent, and not by this phone\.$/.test(said3) && row3 && row3.ready && /^Empty/.test(row3.sub),
     'a RESTORE a day later asks NUT-09 again and has nothing: spent, not by this phone; the row reads Empty and keeps its press', said3 + ' | ' + JSON.stringify(row3 && [row3.sub, row3.ready]));
  ok(stored(H, TAKEN, []).length === 1 && stored(H, TAKEN, [])[0].givenUp > 0 && stored(H, SWAPS, []).length === 1 && (await H.W.balanceSats()) === b0
     && Object.values(f3).every((x) => x.givenUp && !x.spent),
     'and the row, its record and the pieces are kept as given up, never spent on file, for every later RESTORE to ask again',
     JSON.stringify([stored(H, TAKEN, []).length, stored(H, SWAPS, []).length, Object.values(f3).filter((x) => x.spent).length]));
}

/* ---- the review of 8d3f1fef (Local/reports/redteam-2026-11-20/takeback/r2) ---- */
// the mint did the take-back, said 11001, and NUT-09 has nothing for a day (probe p1, MODE=empty): one figure, and the money back later
async function didThenEmpty() {
  const H = await funded({}, 60000); quiet(H);
  const card = await loaded(H, 300);
  const b0 = await H.W.balanceSats();
  let dup = 0, empty = true;
  H.fate = (m) => {
    if (isSwap(m) && dup++ === 0) { H.mint.handle(m); return SPENT_SAID['400']; }
    if (isRestore(m) && empty) return '200\n{"outputs":[],"signatures":[],"promises":[]}';
    return null;
  };
  let back = later(H, MONTH);
  const r1 = await res(H.W.cardTakeBack(card.key)); await settle(); back();
  back = later(H, MONTH + 25 * 3600 * 1000);
  const r2 = await res(H.W.cardTakeBack(card.key)); await settle(); back();
  const f = filed(H, card.key);
  ok(r1.unrestored === 300 && (r2.unrestored || 0) + (r2.spentElsewhere || 0) === 300 && !Object.values(f).some((x) => x.spent),
     'a second RESTORE a day on counts the 300 once (it said 600), and nothing is stamped spent on the card’s file while its row is kept',
     JSON.stringify([r1.unrestored, r2.unrestored, r2.spentElsewhere, Object.values(f).filter((x) => x.spent).length]));
  empty = false;
  const a = app(H);
  back = later(H, MONTH + 3 * 86400000);
  const row = rowOf(a, card.key);
  const said = await pressed(a, H, card.key);
  back();
  H.fate = null;
  ok(row && row.ready && /^RESTORED 300/.test(said) && (await H.W.balanceSats()) - b0 === 300 && stored(H, TAKEN, []).length === 0,
     'given up, the row still has its press, and once NUT-09 answers the 300 come back', said + ' ' + JSON.stringify(row && [row.sub, row.ready]));
}

// NUT-09 does not answer (probe p1, MODE=down): an unreachable NUT-09 counts toward nothing
async function restoreDown() {
  const H = await funded({}, 60000); quiet(H);
  const card = await loaded(H, 300);
  const b0 = await H.W.balanceSats();
  let dup = 0, down = true;
  H.fate = (m) => {
    if (isSwap(m) && dup++ === 0) { H.mint.handle(m); return SPENT_SAID['400']; }
    if (isRestore(m) && down) return '500\n{"detail":"internal error"}';
    return null;
  };
  const rs = [];
  for (const at of [MONTH, MONTH + 25 * 3600 * 1000, MONTH + 50 * 3600 * 1000]) {
    const back = later(H, at); rs.push(await res(H.W.cardTakeBack(card.key))); await settle(); back();
  }
  ok(rs[0].unrestored === 300 && rs[1].noAnswer === 300 && rs[2].noAnswer === 300 && !rs.some((r) => r.spentElsewhere) && !stored(H, TAKEN, [])[0].givenUp,
     'NUT-09 unreachable at the refusal and a day and two days on: "the mint did not answer", never given up',
     JSON.stringify(rs.map((r) => [r.unrestored, r.noAnswer, r.spentElsewhere])));
  down = false;
  const back = later(H, MONTH + 3 * 86400000);
  const r = await res(H.W.cardTakeBack(card.key)); await settle(); back();
  H.fate = null;
  ok(r.amount === 300 && (await H.W.balanceSats()) - b0 === 300, 'and once it answers, the 300 are back', JSON.stringify(r));
}

// a mint that lies 11001 (the swap never made, probe p2), and a phone's clock set 25 h on between two presses seconds apart
async function liedSwap(tag, wrongForADay) {
  const H = await funded({}, 60000); quiet(H);
  const card = await loaded(H, 300);
  const b0 = await H.W.balanceSats();
  let lying = true;
  H.fate = (m) => {
    if (!lying) return null;
    if (isSwap(m)) return SPENT_SAID['400'];
    if (wrongForADay && isCheck(m)) return lie(m);
    return null;
  };
  let back = later(H, MONTH);
  await res(H.W.cardTakeBack(card.key)); await settle(); back();
  back = later(H, MONTH + 25 * 3600 * 1000);
  const r2 = await res(H.W.cardTakeBack(card.key)); await settle(); back();
  lying = false;
  const a = app(H);
  back = later(H, MONTH + 2 * 86400000);
  const row = rowOf(a, card.key);
  const said = await pressed(a, H, card.key);
  back();
  H.fate = null;
  ok(row && row.ready && /^RESTORED 300/.test(said) && (await H.W.balanceSats()) - b0 === 300,
     tag + ': the mint honest again, the row still has its press and the 300 come back', JSON.stringify([r2.unrestored, r2.spentElsewhere]) + ' ' + said + ' ' + JSON.stringify(row && [row.sub, row.ready]));
}

// a take-back whose pieces are not on the card's file (a drop-off's): one RESTORE never counts two refusals seconds apart
async function notOnFile() {
  const H = await funded({}, 60000); quiet(H);
  const card = await loaded(H, 300);
  H.fate = (m) => {
    if (isSwap(m)) return SPENT_SAID['400'];
    if (isCheck(m)) return lie(m);
    if (isRestore(m)) return '200\n{"outputs":[],"signatures":[],"promises":[]}';
    return null;
  };
  let back = later(H, MONTH);
  await res(H.W.cardTakeBack(card.key)); await settle(); back();
  // the row's pieces taken off the card's file, as a drop-off's never were on it
  const all = stored(H, CARDS, {});
  const row = stored(H, TAKEN, [])[0];
  all[card.key].pieces = {};
  H.storage.setItem(CARDS, JSON.stringify(all));
  back = later(H, MONTH + 2 * MIN);
  const r2 = await res(H.W.cardTakeBack(card.key)); await settle(); back();
  H.fate = null;
  const kept = stored(H, TAKEN, []).filter((x) => x.id === (row && row.id))[0];
  ok(kept && !kept.givenUp && !(r2.spentElsewhere > 0), 'pieces not on the card’s file: a second RESTORE minutes later gives nothing up', JSON.stringify([r2.card || '', r2.unrestored, r2.spentElsewhere, kept && kept.givenUp]));
  noBooks(H, 'pieces taken off the file by the test');
}

/* ---- round 3 (Local/reports/redteam-2026-11-20/takeback/r3, probe p3): the take-back WAS made (the phone heard 11001), and at a
 * later press NUT-07 lies UNSPENT once, NUT-09 empty or down: the made swap's record is never let go on that word ---- */
async function unspentLie(mode) {
  const H = await funded({}, 60000); quiet(H);
  const card = await loaded(H, 300);
  const b0 = await H.W.balanceSats();
  let dup = 0, phase = 1, lies = 0;
  const unspentSaid = (m) => '200\n' + JSON.stringify({ states: (JSON.parse(m.body || '{}').Ys || []).map((Y) => ({ Y, state: 'UNSPENT', witness: null })) });
  H.fate = (m) => {
    if (isSwap(m) && dup++ === 0) { H.mint.handle(m); return SPENT_SAID['400']; }
    if (isRestore(m) && phase <= 2) return mode === 'down' ? '500\n{"detail":"down"}' : '200\n{"outputs":[],"signatures":[],"promises":[]}';
    if (isCheck(m) && phase === 2 && lies < 1) { lies++; return unspentSaid(m); }
    return null;
  };
  let back = later(H, MONTH);
  await res(H.W.cardTakeBack(card.key)); await settle(); back();
  phase = 2;
  back = later(H, MONTH + 25 * 3600 * 1000);
  const r2 = await res(H.W.cardTakeBack(card.key)); await settle(); back();
  const kept = stored(H, SWAPS, []).filter((x) => x.unrestored).length;
  phase = 3;
  for (const d of [2, 3, 7]) {
    const b = later(H, MONTH + d * 86400000); await res(H.W.recoverSwaps()); await settle(); await res(H.W.cardTakeBack(card.key)); await settle(); b();
  }
  H.fate = null;
  ok(kept >= 1 && (r2.unrestored || 0) + (r2.noAnswer || 0) === 300 && (await H.W.balanceSats()) - b0 === 300 && !stored(H, SWAPS, []).length && !stored(H, TAKEN, []).length,
     mode + ': one UNSPENT from NUT-07 never lets the made swap’s record go; the mint honest, the 300 come back, once, and nothing is left waiting',
     JSON.stringify([kept, r2.unrestored, r2.noAnswer, (await H.W.balanceSats()) - b0, stored(H, SWAPS, []).length, stored(H, TAKEN, []).length]));
}

/* ---- a RESTORE killed at each of its writes: the giving up (`cardTakenNote`, `cardFiledGivenUp`) and the taking back afresh while an
 * older take-back is kept (`superseded`); launched again and the mint honest, every sat comes back ---- */
async function pressKilledAt(n, mode) {
  const H = await funded({}, 60000); quiet(H);
  const card = await loaded(H, 300);
  const b0 = await H.W.balanceSats();
  const before = books(H);
  let dup = 0, phase = 1;
  const unspentSaid = (m) => '200\n' + JSON.stringify({ states: (JSON.parse(m.body || '{}').Ys || []).map((Y) => ({ Y, state: 'UNSPENT', witness: null })) });
  H.fate = (m) => {
    if (phase === 3) return null;
    if (isRestore(m)) return '200\n{"outputs":[],"signatures":[],"promises":[]}';
    if (mode === 'giveup') {
      // the mint lies: the swap refused and never made, its pieces said spent
      if (isSwap(m)) return SPENT_SAID['400'];
      if (isCheck(m)) return lie(m);
      return null;
    }
    // 'retake': the swap made (the answer heard is 11001), and NUT-07 says UNSPENT at the second press
    if (isSwap(m) && dup++ === 0) { H.mint.handle(m); return SPENT_SAID['400']; }
    if (isCheck(m) && phase === 2) return unspentSaid(m);
    return null;
  };
  let back = later(H, MONTH);
  await res(H.W.cardTakeBack(card.key)); await settle(); back();
  phase = 2;
  const P = H.window.Storage.prototype, set0 = P.setItem, rm0 = P.removeItem;
  let writes = 0, snap = null;
  const take = () => { writes += 1; if (writes !== n || snap) return; snap = {}; for (let i = 0; i < H.storage.length; i++) snap[H.storage.key(i)] = H.storage.getItem(H.storage.key(i)); H.deaf = true; };
  P.setItem = function (k, v) { const out = set0.call(this, k, v); take(); return out; };
  P.removeItem = function (k) { const out = rm0.call(this, k); take(); return out; };
  back = later(H, MONTH + 25 * 3600 * 1000);
  await res(H.W.cardTakeBack(card.key)); await settle(); back();
  P.setItem = set0; P.removeItem = rm0;
  noBooks(H, 'killed');
  if (!snap) { H.fate = null; return { n, over: true }; }
  phase = 3;
  const K = page({ storage: snap, phone: H.phone, sharedMint: H.mint });
  K.booksFrom = before; quiet(K);
  for (const at of [MONTH + 2 * 86400000, MONTH + 3 * 86400000, MONTH + 5 * 86400000]) {
    const bk = later(K, at), bh = later(H, at);
    if (!K.W.mintUrl) await res(K.W.connect(MINT, null, null, { remember: true }));
    await res(K.W.recoverSwaps()); await settle();
    await res(K.W.cardTakeBack(card.key)); await settle();
    bk(); bh();
  }
  H.fate = null;
  const gained = (await K.W.balanceSats()) - b0;
  const bw = booksWrong(K);
  const good = gained === 300 && !stored(K, SWAPS, []).length && !stored(K, TAKEN, []).length && !bw.length;
  if (!good) noBooks(K, 'reported in the check');
  return { n, good, gained, records: stored(K, SWAPS, []).length, rows: stored(K, TAKEN, []).length, books: bw.join(' ').slice(0, 120) };
}

/* ---- a pending answer ends nothing (gonuts's 11001 "proof is pending", 11002 pending, a PENDING state), in a take-back as at a till ---- */
async function pendingEndsNothing(said) {
  const H = await funded({}, 60000); quiet(H);
  const card = await loaded(H, 300);
  const b0 = await H.W.balanceSats();
  let n = 0;
  H.fate = (m) => (isSwap(m) && n++ === 0 ? said : null);
  let back = later(H, MONTH);
  const r1 = await res(H.W.cardTakeBack(card.key)); await settle(); back();
  const rows = stored(H, TAKEN, []);
  ok(!(r1 && (r1.spentElsewhere > 0 || r1.unrestored > 0 || r1.card === 'putback' || r1.card === 'spent')) && !rows.some((x) => x.givenUp || x.unrestored)
     && !Object.values(filed(H, card.key)).some((x) => x.spent || x.givenUp),
     said.split('\n')[1] + ': a take-back the mint says is pending is never put back, given up or called spent', JSON.stringify(r1 && (r1.card ? [r1.card, r1.message] : r1)));
  for (const d of [1, 2]) { const b = later(H, MONTH + d * 3600 * 1000); await res(H.W.cardSettle()); await settle(); await res(H.W.cardTakeBack(card.key)); await settle(); b(); }
  H.fate = null;
  ok((await H.W.balanceSats()) - b0 === 300 && !stored(H, TAKEN, []).length, 'and once the mint answers, the 300 are back, once', String((await H.W.balanceSats()) - b0));
}
async function pendingAtPress2() {
  // refused as spent with nothing at its outputs, then the pieces PENDING a day on: nothing counted toward giving up
  const H = await funded({}, 60000); quiet(H);
  const card = await loaded(H, 300);
  const pend = (m) => '200\n' + JSON.stringify({ states: (JSON.parse(m.body || '{}').Ys || []).map((Y) => ({ Y, state: 'PENDING', witness: null })) });
  let phase = 1;
  H.fate = (m) => {
    if (isSwap(m)) return SPENT_SAID['400'];
    if (isRestore(m)) return '200\n{"outputs":[],"signatures":[],"promises":[]}';
    if (isCheck(m)) return phase === 1 ? lie(m) : pend(m);
    return null;
  };
  let back = later(H, MONTH);
  await res(H.W.cardTakeBack(card.key)); await settle(); back();
  phase = 2;
  const rs = [];
  for (const at of [25, 50]) { back = later(H, MONTH + at * 3600 * 1000); rs.push(await res(H.W.cardTakeBack(card.key))); await settle(); back(); }
  H.fate = null;
  const row = stored(H, TAKEN, [])[0];
  ok(rs.every((r) => r.pending === 300 && !(r.spentElsewhere > 0)) && row && !row.givenUp, 'its pieces pending a day and two days on: said as pending, never given up',
     JSON.stringify(rs.map((r) => [r.pending, r.spentElsewhere])));
  noBooks(H, 'left pending on purpose');
}

/* ---- every other swap through `lost()`: "already spent" is never the end before NUT-09 (probe t4, also on main) ---- */
async function otherKinds() {
  const A = await funded({}, 5000); quiet(A);
  const b0 = await A.W.balanceSats();
  let n = 0;
  A.fate = (m) => { if (isSwap(m) && n++ === 0) { A.mint.handle(m); return SPENT_SAID['400']; } return null; };
  await res(A.W.sendToken(1000)); await settle(); A.fate = null;
  await res(A.W.recoverSwaps()); await settle();
  ok((await A.W.balanceSats()) === b0 && !booksWrong(A).length, 'a send delivered twice and answered "already spent": its outputs are found, nothing lost, the books right',
     b0 + ' → ' + (await A.W.balanceSats()) + ' ' + booksWrong(A).join(' '));
  const B = await funded({ sharedMint: A.mint, words: OTHER_WORDS }, 0); quiet(B);
  const t = await A.W.sendToken(1000);
  let k = 0;
  B.fate = (m) => { if (isSwap(m) && k++ === 0) { B.mint.handle(m); return SPENT_SAID['400']; } return null; };
  const r = await res(B.W.receiveToken(t.token)); await settle(); B.fate = null;
  ok((await B.W.balanceSats()) === 1000 && history(B).some((e) => e.dir === 'in' && e.sats === 1000) && !booksWrong(B).length,
     'a receive delivered twice: the 1,000 come in, with their entry', JSON.stringify(r && (r.message || r.amount)));
}

/* ---- the swap store's cut never takes a take-back's, an unrestored or a locked record (probe t2) ---- */
async function storeCut() {
  const A = await funded({}, 5000); quiet(A);
  const fake = (i, extra) => Object.assign({ id: 'receive-x-' + i, kind: 'receive', mint: MINT, unit: 'sat', at: 1, amount: 1,
    outputs: [{ keysetId: '00aa', start: 900000 + i, count: 1 }], tried: 9, lastTry: Math.floor(Date.now() / 1000) + 9e8 }, extra || {});
  const l = [fake(0, { unrestored: 1, into: 'cardback-zzz' }), fake(1, { unrestored: 1, into: 'card-zzz' })];
  for (let i = 2; i < 60; i++) l.push(fake(i));
  A.storage.setItem(SWAPS, JSON.stringify(l));
  await res(A.W.sendToken(100)); await settle();
  const after = stored(A, SWAPS, []);
  ok(after.some((x) => x.id === 'receive-x-0') && after.some((x) => x.id === 'receive-x-1') && after.filter((x) => !x.unrestored).length <= 50,
     'sixty records and a swap: the take-back’s and the unrestored records stay, the rest are cut to fifty', after.length + ' kept');
  noBooks(A, 'made-up records');
}

/* ---- a till's card payment the mint said was spent before it gave its outputs back (probes t3, t5) ---- */
async function tillUnrestored(mode) {
  const H = await funded({}, 60000); quiet(H);
  const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0); quiet(R);
  const card = newCard(H);
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true }); card.tap();
  await H.W.cardAdd(card, { sats: 2000, pin: '1234' }); card.tap();
  let dup = 0, lies = mode === 'did' ? 3 : 1e9;
  R.fate = (m) => {
    if (isSwap(m) && dup++ === 0) { if (mode === 'did') R.mint.handle(m); return SPENT_SAID['400']; }
    if (isRestore(m) && lies > 0) { lies--; return '200\n{"outputs":[],"signatures":[],"promises":[]}'; }
    if (isCheck(m) && mode !== 'did') return lie(m);
    return null;
  };
  card.tap();
  const r = await res(R.W.cardPay(card, { sats: 300, pin: '1234' })); await settle();
  ok(r && r.card === 'waiting' && !/spent/i.test(String(r.message)), mode + ': the till is told the mint has not said what became of it, never "already spent"', JSON.stringify(r && [r.card, r.message]));
  if (mode === 'did') {
    for (const at of [3, 11, 25, 70]) { const b = later(R, at * MIN), bh = later(H, at * MIN); await res(R.W.recoverSwaps()); await settle(); await res(R.W.cardSettle()); await settle(); b(); bh(); }
    const e = history(R).filter((x) => /^card-/.test(x.hash || ''))[0] || {};
    ok((await R.W.balanceSats()) === 300 && e.sats === 300 && e.card === card.key && stored(R, TAKEN, []).length === 0 && !booksWrong(R).length,
       'did: once NUT-09 answers, the 300 are the card payment’s, on its entry, and nothing waits', JSON.stringify([e.sats, e.memo, e.card === card.key]));
  } else {
    for (const d of [1, 7, 15]) { const b = later(R, d * 86400000), bh = later(H, d * 86400000); await res(R.W.recoverSwaps()); await settle(); await res(R.W.cardSettle()); await settle(); b(); bh(); }
    ok(stored(R, SWAPS, []).length === 0 && stored(R, TAKEN, []).length === 0 && (await R.W.balanceSats()) === 0,
       'spent elsewhere: after fourteen days with nothing at its counters and its pieces spent, its record and row go', stored(R, SWAPS, []).length + ' / ' + stored(R, TAKEN, []).length);
  }
  R.fate = null;
}

/* ---- the same card tapped again for the same amount while a payment of it waits unrestored (review of b84eb130, M1) ----
 * A till's card payment the mint called spent and has not given back (a copy of the card spent it first, or the restore says nothing
 * yet): its row is `unrestored` and its swap's record kept. The card tapped again at that till for the same amount is charged for this
 * sale; the waiting row is neither the answer nor posted again (`cardPaidBefore`), and no second record of it is written. */
async function tillUnrestoredTapsAgain() {
  const H = await funded({}, 60000); quiet(H);
  const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0); quiet(R);
  const card = newCard(H);
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true }); card.tap();
  await H.W.cardAdd(card, { sats: 2000, pin: '1234' }); card.tap();
  let dup = 0;
  // the first swap made at the mint and "already spent" heard; NUT-09 says nothing of its outputs, for good
  R.fate = (m) => {
    if (isSwap(m) && dup++ === 0) { R.mint.handle(m); return SPENT_SAID['400']; }
    if (isRestore(m)) return '200\n{"outputs":[],"signatures":[],"promises":[]}';
    return null;
  };
  card.tap();
  const r = await res(R.W.cardPay(card, { sats: 300, pin: '1234' })); await settle();
  const row = stored(R, TAKEN, [])[0] || {};
  ok(r && r.card === 'waiting' && row.unrestored, 'M1: a card payment the mint called spent and has not given back waits, unrestored', JSON.stringify(r && [r.card, !!row.unrestored]));
  const recsOf = () => stored(R, SWAPS, []).filter((x) => x.into === row.id).length;
  const outs = [];
  for (let i = 0; i < 3; i++) {
    const b = later(R, (i + 1) * 5 * MIN), bh = later(H, (i + 1) * 5 * MIN);
    card.tap();
    outs.push(await res(R.W.cardPay(card, { sats: 300, pin: '1234' }))); await settle();
    b(); bh();
  }
  ok(outs.every((o) => o && !o.card && o.sats === 300 && !o.already), 'M1: the card tapped again three times for the same amount pays each sale, never refused as waiting',
     JSON.stringify(outs.map((o) => o && (o.card ? o.card + ': ' + o.message : [o.sats, !!o.already]))));
  ok((await R.W.balanceSats()) === 900 && recsOf() === 1 && stored(R, TAKEN, []).filter((x) => x.id === row.id).length === 1,
     'M1: 900 in, the waiting payment still kept once, and one record of its swap, not one more a tap', JSON.stringify([await R.W.balanceSats(), recsOf()]));
  R.fate = null;
}

/* ---- a restore from the words that finds an unrestored take-back's money writes its entry (probe t2 SCAN) ---- */
async function restoreFinds() {
  const H = await funded({}, 60000); if (!process.env.LOUD) quiet(H);
  const card = await loaded(H, 300);
  const b0 = await H.W.balanceSats();
  let dup = 0, lying = true;
  H.fate = (m) => {
    if (isSwap(m) && dup++ === 0) { H.mint.handle(m); return SPENT_SAID['400']; }
    if (isRestore(m) && lying) return '200\n{"outputs":[],"signatures":[],"promises":[]}';
    return null;
  };
  let back = later(H, MONTH);
  await res(H.W.cardTakeBack(card.key)); await settle();
  back();
  lying = false;
  back = later(H, MONTH + 2 * MIN);
  const rows = await res(H.W.scanSeed(null, [MINT]));
  await res(H.W.adoptScan(rows, { merge: true }));
  for (let i = 0; i < 40 && !history(H).some((x) => /^cardback-/.test(x.hash || '')); i++) await settle();
  back();
  H.fate = null;
  const e = history(H).filter((x) => /^cardback-/.test(x.hash || ''))[0] || {};
  ok((await H.W.balanceSats()) - b0 === 300 && e.sats === 300 && e.lost === true && !booksWrong(H).length && stored(H, TAKEN, []).length === 0,
     'a restore from the words finds the take-back’s money: its entry is written, and the row finished', JSON.stringify([e.sats, e.lost]) + ' ' + booksWrong(H).join(' '));
}

/* ---- the recovery that finds an unrestored take-back, killed at each of its writes (probe t8) ---- */
async function recoveryKilledAt(n) {
  const H = await funded({}, 60000); quiet(H);
  const card = await loaded(H, 300);
  const b0 = await H.W.balanceSats();
  const before = books(H);
  let dup = 0, lying = true;
  H.fate = (m) => {
    if (isSwap(m) && dup++ === 0) { H.mint.handle(m); return SPENT_SAID['400']; }
    if (isRestore(m) && lying) return '200\n{"outputs":[],"signatures":[],"promises":[]}';
    return null;
  };
  let back = later(H, MONTH);
  await res(H.W.cardTakeBack(card.key)); await settle(); back();
  lying = false;
  const P = H.window.Storage.prototype, set0 = P.setItem, rm0 = P.removeItem;
  let writes = 0, snap = null;
  const take = () => { writes += 1; if (writes !== n || snap) return; snap = {}; for (let i = 0; i < H.storage.length; i++) snap[H.storage.key(i)] = H.storage.getItem(H.storage.key(i)); H.deaf = true; };
  P.setItem = function (k, v) { const out = set0.call(this, k, v); take(); return out; };
  P.removeItem = function (k) { const out = rm0.call(this, k); take(); return out; };
  back = later(H, MONTH + 15 * MIN);
  await res(H.W.recoverSwaps()); await settle();
  await res(H.W.cardSettle()); await settle();
  back();
  P.setItem = set0; P.removeItem = rm0; H.fate = null;
  noBooks(H, 'killed');
  if (!snap) return { n, over: true };
  const K = page({ storage: snap, phone: H.phone, sharedMint: H.mint });
  K.booksFrom = before; quiet(K);
  for (const at of [MONTH + 30 * MIN, MONTH + 3 * 3600 * 1000, MONTH + 2 * 86400000]) {
    const bk = later(K, at), bh = later(H, at);
    if (!K.W.mintUrl) await res(K.W.connect(MINT, null, null, { remember: true }));
    await res(K.W.recoverSwaps()); await settle();
    await res(K.W.cardSettle()); await settle();
    await res(K.W.cardTakeBack(card.key)); await settle();
    bk(); bh();
  }
  const gained = (await K.W.balanceSats()) - b0;
  const ent = history(K).filter((e) => /^cardback-/.test(e.hash || ''));
  const good = gained === 300 && ent.length === 1 && ent[0].lost === true && ent[0].card === card.key && !stored(K, SWAPS, []).length && !stored(K, TAKEN, []).length && !booksWrong(K).length;
  if (!good) noBooks(K, 'reported in the check');
  return { n, good, gained, entries: ent.map((e) => [e.sats, e.lost]), books: booksWrong(K).join(' ').slice(0, 120) };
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
  /* (a row left waiting no longer ends the RESTORE in a refusal: it is said as not answered, `noAnswer`, and the screen says that in its
   * own words, 26f-flashcard.js `fcBackOpen`; red team 2026-11-26 F1, F2) */
  ok(r && (r.card ? !/xyzzy|psql|10\.0\.0\.7/.test(String(r.message)) : (r.noAnswer > 0 && !/xyzzy|psql|10\.0\.0\.7/.test(JSON.stringify(r)))),
     'a mint’s own error text is never added to what the screen says', JSON.stringify(r && [r.card, r.message, r.noAnswer]));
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
  if (process.env.FOXY_ONLY) { await ({ oneLie, finderFirst, didThenEmpty, restoreDown, notOnFile, pendGonuts: () => pendingEndsNothing('400\n{"code":11001,"detail":"proof is pending"}'),
    pendNut: () => pendingEndsNothing('400\n{"code":11002,"detail":"proofs are pending"}'), pendingAtPress2, unspentEmpty: () => unspentLie('empty'), unspentDown: () => unspentLie('down'),
    killGiveup: async () => { for (let n = 1; n < 60; n++) { const r = await pressKilledAt(n, 'giveup'); if (r.over) break; console.log(JSON.stringify(r)); } },
    killRetake: async () => { for (let n = 1; n < 60; n++) { const r = await pressKilledAt(n, 'retake'); if (r.over) break; console.log(JSON.stringify(r)); } }, lied: () => liedSwap('lied', false), wrong: () => liedSwap('wrong', true), otherKinds, storeCut, restoreFinds, spentNotRestored, lookLie, noKeyGroup, keysUnknown, rawText,
    tillDid: () => tillUnrestored('did'), tillElsewhere: () => tillUnrestored('elsewhere'), tillAgain: tillUnrestoredTapsAgain })[process.env.FOXY_ONLY](); console.log(failed ? 'FAILED' : 'passed'); process.exit(failed ? 1 : 0); }
  for (const mode of Object.keys(SPENT_SAID)) await tookThenSpent(mode);
  await spentNotRestored();
  await oneLie();
  await finderFirst();
  await didThenEmpty();
  await restoreDown();
  await liedSwap('a mint that lies "already spent"', false);
  await liedSwap('a mint wrong for a day, NUT-07 too', true);
  await notOnFile();
  await pendingEndsNothing('400\n{"code":11001,"detail":"proof is pending"}');
  await pendingEndsNothing('400\n{"code":11002,"detail":"proofs are pending"}');
  await pendingAtPress2();
  await unspentLie('empty');
  await unspentLie('down');
  for (const mode of ['giveup', 'retake']) {
    const bad = [];
    let n = 1;
    for (; n < 60; n++) { const r = await pressKilledAt(n, mode); if (r.over) break; if (!r.good) bad.push(r); }
    ok(n > 2 && !bad.length, 'a second RESTORE (' + mode + ') killed at each of its ' + (n - 1) + ' writes: launched again and the mint honest, the 300 come back, nothing waiting, the books right',
       bad.map((b) => JSON.stringify(b)).join(' '));
  }
  await otherKinds();
  await storeCut();
  await tillUnrestored('did');
  await tillUnrestored('elsewhere');
  await tillUnrestoredTapsAgain();
  await restoreFinds();
  {
    const bad = [];
    let n = 1;
    for (; n < 40; n++) { const r = await recoveryKilledAt(n); if (r.over) break; if (!r.good) bad.push(r); }
    ok(n > 3 && !bad.length, 'the recovery that finds an unrestored take-back, killed at each of its ' + (n - 1) + ' writes: the 300 once, one take-back entry, nothing waiting, the books right',
       bad.map((b) => JSON.stringify(b)).join(' '));
  }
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
