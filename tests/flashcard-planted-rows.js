'use strict';
/* flashcard-planted-rows.js — RESTORE LOST CARD with a piece on the card no mint signed: its rows never multiply, and end.
 *
 *     node tests/flashcard-planted-rows.js
 *
 * Red team 2026-11-26, F1 (MEDIUM). A holder of a card's PIN (a till that was given it) can load a piece no mint signed: a point on
 * the curve (b), or, on a card that skips its curve check, a C that is no point at all (c). The owner's phone reads the card and files
 * its pieces; the card is lost; RESTORE LOST CARD takes them back by this phone's key. Before: Nutshell answers a swap that names a (c)
 * piece with 400, code 0, "The public key could not be parsed or is invalid.", which the page read as no answer, so every RESTORE signed
 * the same pieces into a new row (7 RESTOREs over 90 days: 7 rows, 74 KB, 7 swaps at every settle), and none ever ended. The same with a
 * 500 or no answer. Now:
 *   1. a RESTORE never signs pieces a waiting take-back row already holds: it asks that row again, whatever left it waiting, and across a
 *      relaunch; at most one row a piece, ever;
 *   2. a piece whose C is no point is never filed, and one already on file is never sent: given up, with why ('no-point');
 *   3. Nutshell's "cannot parse" answer and CDK's 422 naming an input's C are a refusal of that swap, as "not verified" is: a row of one
 *      piece so refused over days ends, and its piece is given up ('not-verified'). A 500, no answer, or code 0 in other words is not:
 *      that row waits, one row, and is never given up. */
const { funded, newCard, settle, MINT } = require('./flashcard-kit');
const { page } = require('./flashcard-kit');
const { plant, snapOf, stored, quiet, fateFor, ANSWERS, TAKEN, CARDS, SWAPS } = require('./card-planted-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
const DAY = 24 * 3600 * 1000;
const res = (p) => p.then((r) => r, (e) => e);
const rowsOf = (c, key) => stored(c, TAKEN, []).filter((t) => t && t.card === key && t.lost);
const filedOf = (c, key) => ((stored(c, CARDS, {})[key] || {}).pieces) || {};
function clock(c) {
  const real = c.window.Date.now.bind(c.window.Date);
  let shift = 0;
  c.window.Date.now = () => real() + shift;
  return (ms) => { shift = ms; };
}
async function world(kind, proof) {
  const H = await funded({}, 20000); quiet(H);
  const card = newCard(H);
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  card.tap();
  await H.W.cardAdd(card, { sats: 2000, pin: '1234' });
  const pl = await plant(H, card, { kind, proof: proof || 'random', amount: 8 });
  card.tap();
  await H.W.cardLook(card, { mine: true, real: true });
  return { H, card, pl };
}

/* ---- 1 and 3: seven RESTOREs over 90 days, a settle after each, a relaunch on the way ----------------------------------------- */
async function longRun(mode) {
  let { H, card, pl } = await world('b');
  const bad = new Set([pl.C]);
  const named = { n: 0 };
  let at = clock(H);
  fateFor(H, bad, ANSWERS[mode], named);
  const b0 = await H.W.balanceSats();
  let most = 0, mostSwaps = 0, first = null;
  const passes = [];
  for (const d of [31, 32, 34, 40, 47, 60, 90]) {
    if (d === 47) {
      // launched again on what is on disk
      const H2 = page({ storage: snapOf(H), phone: H.phone, sharedMint: H.mint }); quiet(H2);
      if (!H2.W.mintUrl) await res(H2.W.connect(MINT, null, null, { remember: true }));
      H = Object.assign(H2, { mint: H.mint });
      at = clock(H);
      fateFor(H, bad, ANSWERS[mode], named);
    }
    at(d * DAY);
    const n0 = named.n;
    const r = await res(H.W.cardTakeBack(card.key));
    await settle();
    await res(H.W.cardSettle());
    await settle();
    if (!first) first = r;
    most = Math.max(most, rowsOf(H, card.key).length);
    mostSwaps = Math.max(mostSwaps, named.n - n0);
    passes.push(named.n - n0);
  }
  const got = (await H.W.balanceSats()) - b0;
  const x = filedOf(H, card.key)[pl.nonce] || {};
  const left = rowsOf(H, card.key).length;
  ok(got === 2000 && first && !first.card, mode + ': the 2,000 real sats come back at the first RESTORE', 'got ' + got + ' ' + JSON.stringify(first && (first.card || first)));
  ok(most <= 1, mode + ': never more than one take-back row for the card in 7 RESTOREs over 90 days and a relaunch', 'most ' + most);
  /* (a swap not answered is asked once more on another circuit, `receiveToken`: a RESTORE and a settle each post the one row at most
   * twice, and the count never grows with the RESTOREs, where before it grew by one row's worth at each) */
  ok(mostSwaps <= 4 && passes[passes.length - 1] <= passes[0], mode + ': the swaps naming the planted piece at each RESTORE and its settle never grow', passes.join(','));
  if (mode === 'nutshell' || mode === 'cdk422' || mode === 'notVerified') {
    ok(left === 0, mode + ': a refusal of that swap: its row has ended by day 90', left + ' row(s) left');
    ok(!!x.givenUp && x.upWhy === 'not-verified', mode + ': and the planted piece is given up on the file, with why', JSON.stringify(x));
  } else {
    ok(left === 1, mode + ': no refusal: its one row still waits at day 90, never doubled', left + ' row(s)');
    ok(!x.givenUp, mode + ': and the piece is never given up on a silent or broken mint', JSON.stringify(x));
  }
}

/* ---- 2: a C that is no point ---------------------------------------------------------------------------------------------- */
async function noPointRead() {
  const { H, card, pl } = await world('c');
  const named = { n: 0 };
  fateFor(H, new Set([pl.C]), ANSWERS.nutshell, named);
  ok(!filedOf(H, card.key)[pl.nonce], '(c): a read of the card does not file a piece whose C is no point');
  const at = clock(H); at(31 * DAY);
  const b0 = await H.W.balanceSats();
  const r = await res(H.W.cardTakeBack(card.key));
  await settle();
  ok(!r.card && (await H.W.balanceSats()) - b0 === 2000 && named.n === 0, '(c): RESTORE brings the 2,000 back and names it in no swap',
     JSON.stringify([r.card || r.sats, named.n]));
}
async function noPointOnFile() {
  // a file written before this change: the (c) piece is on it
  const { H, card, pl } = await world('c');
  const all = stored(H, CARDS, {});
  all[card.key].pieces[pl.nonce] = Object.assign({}, Object.values(all[card.key].pieces)[0], { C: pl.C, amount: 8 });
  Object.values(all[card.key].pieces).forEach((x) => { delete x.pv; });
  H.storage.setItem(CARDS, JSON.stringify(all));
  const named = { n: 0 };
  fateFor(H, new Set([pl.C]), ANSWERS.nutshell, named);
  const at = clock(H); at(31 * DAY);
  const b0 = await H.W.balanceSats();
  const r = await res(H.W.cardTakeBack(card.key));
  await settle();
  const x = filedOf(H, card.key)[pl.nonce] || {};
  ok(!r.card && (await H.W.balanceSats()) - b0 === 2000, 'an old file with a (c) piece: the 2,000 come back', JSON.stringify(r.card ? r.message : r));
  ok(named.n === 0 && !!x.givenUp && x.upWhy === 'no-point' && r.noPoint === 8, 'and the (c) piece is never sent, and is given up as no point', JSON.stringify([named.n, x.upWhy, r.noPoint]));
  at(32 * DAY);
  await res(H.W.cardTakeBack(card.key)); await res(H.W.cardSettle()); await settle();
  ok(named.n === 0 && rowsOf(H, card.key).length === 0, 'nor at the next RESTORE or settle', named.n + ' swaps, ' + rowsOf(H, card.key).length + ' rows');
}
/* A row written before this change, holding a (c) piece with the real ones (the mint did not answer it): the next RESTORE never sends it
 * again, gives the (c) piece up, and takes the real pieces back in a row of their own, in its place. */
async function noPointInOldRow() {
  const { H, card, pl } = await world('b');
  // nothing vouched for: an old file, and no record of this phone's own loads
  const all = stored(H, CARDS, {});
  Object.values(all[card.key].pieces).forEach((x) => { delete x.pv; });
  H.storage.setItem(CARDS, JSON.stringify(all));
  H.storage.removeItem('foxy.flashcard.loaded');
  H.storage.removeItem('foxy.flashcard.real');
  const at = clock(H); at(31 * DAY);
  H.fate = (m) => (/\/v1\/swap$/.test(new URL(m.url).pathname) ? ANSWERS.s500 : null);
  await res(H.W.cardTakeBack(card.key));
  await settle();
  H.fate = null;
  const rows = rowsOf(H, card.key);
  // the planted piece's C in that row and on the file made no point, as a card that skips its check would have held it
  const C2 = require('./card-planted-kit').noPointC('02');
  const T = stored(H, TAKEN, []).map((t) => {
    if (!(t && t.card === card.key && t.lost)) return t;
    const info = H.W.tokenInfo(t.token);
    const proofs = info.proofs.map((p) => (String(p.C).toLowerCase() === pl.C ? Object.assign({}, p, { C: C2 }) : p));
    return Object.assign({}, t, { token: H.window.CashuTS.getEncodedToken({ mint: info.mint, proofs, unit: 'sat' }) });
  });
  H.storage.setItem(TAKEN, JSON.stringify(T));
  const f = stored(H, CARDS, {}); f[card.key].pieces[pl.nonce].C = C2; H.storage.setItem(CARDS, JSON.stringify(f));
  const named = { n: 0 };
  fateFor(H, new Set([C2]), ANSWERS.nutshell, named);
  const b0 = await H.W.balanceSats();
  at(32 * DAY);
  const r = await res(H.W.cardTakeBack(card.key));
  await settle();
  await res(H.W.cardSettle()); await settle();
  const x = filedOf(H, card.key)[pl.nonce] || {};
  // (the card's 44 pieces are signed in two sets of at most 32: one of them holds the planted piece among real ones)
  const mixed = rows.filter((t) => { const ps = H.W.tokenInfo(t.token).proofs; return ps.length > 1 && ps.some((p) => String(p.C).toLowerCase() === pl.C); });
  ok(mixed.length === 1, 'set-up: a waiting row holds the planted piece among real ones', rows.length + ' rows, ' + mixed.length + ' mixed');
  ok(!r.card && (await H.W.balanceSats()) - b0 === 2000 && named.n === 0, 'the next RESTORE: the 2,000 come back, and the no-point piece is never sent',
     JSON.stringify([r.card ? r.message : r.sats, named.n]));
  ok(rowsOf(H, card.key).length === 0 && x.upWhy === 'no-point', 'the old row is gone, and the no-point piece given up with why', JSON.stringify([rowsOf(H, card.key).length, x.upWhy]));
}

/* A planted piece of an amount the mint's keyset has no key for (review of b5/card-planted, fix 3): its swap could not even be set out
 * ("Undefined key for amount"), which ended the whole RESTORE, so real pieces in the same unsure batch never came back. Now it is given
 * up in the due pass, as a no-point piece is ('no-key'), and the rest is taken back. */
async function noKeyAmount() {
  const { H, card } = await world('b');
  const big = await plant(H, card, { kind: 'b', proof: 'random', amount: 1 << 20 });
  card.tap();
  await H.W.cardLook(card, { mine: true, real: true });
  // nothing vouched for (an old file, no record of this phone's own loads): the real pieces and the planted ones in one unsure batch
  const all = stored(H, CARDS, {});
  Object.values(all[card.key].pieces).forEach((x) => { delete x.pv; });
  H.storage.setItem(CARDS, JSON.stringify(all));
  H.storage.removeItem('foxy.flashcard.loaded');
  H.storage.removeItem('foxy.flashcard.real');
  const at = clock(H); at(31 * DAY);
  const b0 = await H.W.balanceSats();
  const r = await res(H.W.cardTakeBack(card.key));
  await settle();
  const x = filedOf(H, card.key)[big.nonce] || {};
  ok(!r.card && (await H.W.balanceSats()) - b0 === 2000, 'a planted piece of an amount the keyset has no key for: the RESTORE goes on, and the 2,000 come back',
     JSON.stringify(r.card ? r.message : (await H.W.balanceSats()) - b0));
  ok(!!x.givenUp && x.upWhy === 'no-key', 'and that piece is given up, with why', JSON.stringify(x));
}

(async () => {
  const only = process.env.FOXY_ONLY;
  if (!only || only === 'noKeyAmount') await noKeyAmount();
  for (const mode of ['nutshell', 'cdk422', 'notVerified', 's500', 'none', 'otherZero']) {
    if (!only || only === mode) await longRun(mode);
  }
  if (!only || only === 'noPointRead') await noPointRead();
  if (!only || only === 'noPointOnFile') await noPointOnFile();
  if (!only || only === 'noPointInOldRow') await noPointInOldRow();
  console.log('\n' + (failed ? failed + ' flashcard-planted-rows check(s) failed' : 'all flashcard-planted-rows checks pass'));
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
