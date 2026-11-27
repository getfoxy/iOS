'use strict';
/* flashcard-planted-32.js — Cashu Card 3.2 and a C that is no point: the card no longer tests the curve in LOAD_PROOF's 33-byte form, so
 * the phone is the check of it.
 *
 *     node tests/flashcard-planted-32.js
 *
 * Every card here is a 3.2 card (`makeCard({ version: '3.2' })`), and a 3.1 card for the model's own contrast. Pins:
 *   the model: 3.2 takes a C that is no point in the 33-byte form (only 02 or 03 first); 3.1 refuses it 6A80; 3.2 still refuses one in
 *     the 04 form;
 *   the form probe (PERF-CARD-10) runs on a 3.2 card, and once it picks the 33-byte form (as the chip run's figures say it will: 76 ms
 *     against 99, Local/reports/build4/REVIEW-fable-card-speed.md) every later piece goes in that form, the card holding exactly what the
 *     mint signed;
 *   F1 covers that form: a holder of the PIN puts a no-point piece on a 3.2 card straight through the 33-byte form; the owner's read
 *     does not file it, RESTORE LOST CARD brings the real money back and names it in no swap, and EMPTY AND RESET asks before letting it go;
 *   the loader's own check (`cardLoaderHeld`): a piece owed to the card whose C is no point, or (on a row not of this phone's own swap)
 *     whose mint proof fails, is never sent to it, and its row stays owed; the rest of the card's money still goes on;
 *   speed: a first load of this phone's own pieces works out no mint proof while the card is held (only the point test). */
const { funded, newCard, settle, wordFirst } = require('./flashcard-kit');
const { plant, quiet, stored, fateFor, ANSWERS, TAKEN, CARDS, noPointC } = require('./card-planted-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
const DAY = 24 * 3600 * 1000;
const res = (p) => p.then((r) => r, (e) => e);
const loads = (card) => card.sent.filter((a) => a.slice(0, 4) === 'b030');
const placed = (card) => card.state.slots.filter((x) => x.status === 1).map((x) => x.data);
const OWED = 'foxy.flashcard.owed';
const rowsOwed = (c) => stored(c, OWED, []);
const owedCs = (c) => {
  const out = [];
  rowsOwed(c).forEach((row) => { if (row.token) c.W.tokenInfo(row.token).proofs.forEach((p) => out.push(String(p.C).toLowerCase())); });
  return out.sort();
};
function clock(c) {
  const real = c.window.Date.now.bind(c.window.Date);
  c.window.Date.now = () => real() + clock.shift;
  clock.shift = 0;
  return (ms) => { clock.shift = ms; };
}
async function setUp(version, sats) {
  const H = await funded({}, 30000); quiet(H);
  const card = newCard(H, undefined, { version });
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  if (sats) { card.tap(); await H.W.cardAdd(card, { sats, pin: '1234' }); }
  return { H, card };
}
// a write made ready and then, before it is sent, its owed rows changed by `edit` (row, proof) -> proof
// `rowAs`: fields laid over each owed row (a put-back's `kind`); `during`: { n }, counting the proof checks made while the write is on
async function writeWith(H, card, sats, edit, rowAs, during) {
  card.tap();
  const seen = await H.W.cardLook(card, { mine: true, short: true });
  await H.W.cardPrepare(seen, sats);
  if (edit || rowAs) {
    const rows = rowsOwed(H).map((row) => {
      if (!row.token || row.card !== card.key) return row;
      const info = H.W.tokenInfo(row.token);
      const proofs = info.proofs.map((p, i) => (edit ? edit(p, i) : p));
      return Object.assign({}, row, rowAs || {}, { token: H.window.CashuTS.getEncodedToken({ mint: info.mint, proofs, unit: 'sat' }) });
    });
    H.storage.setItem(OWED, JSON.stringify(rows));
  }
  card.tap();
  card.sent.length = 0;
  let refused = null;
  // (the library's own object will not take a new property: the page is handed one that counts and passes the rest through)
  const CT = H.window.CashuTS;
  if (during) {
    H.window.CashuTS = new H.window.Proxy(CT, { get: (o, k) => (k === 'hasValidDleq' ? function () { during.n += 1; return CT.hasValidDleq.apply(CT, arguments); } : o[k]) });
  }
  try { await H.W.cardWrite(card, { pin: '1234' }); } catch (e) { refused = (e && e.card) || String(e); }
  if (during) H.window.CashuTS = CT;
  return refused;
}

(async () => {
  /* ---- the model ------------------------------------------------------------------------------------------------------- */
  {
    const a = await setUp('3.2', 500);
    const p32 = await plant(a.H, a.card, { kind: 'c', direct: true, amount: 8 });
    const b = await setUp('3.1', 500);
    const p31 = await plant(b.H, b.card, { kind: 'c', direct: true, amount: 8 });
    ok(p32.said === '9000' && p32.at >= 0 && a.card.state.slots[p32.at].data.substr(88, 66) === p32.C, 'model: 3.2 takes a C that is no point in the 33-byte form', p32.said);
    ok(p31.said === '6a80' && p31.at === -1, 'model: 3.1 refuses it, 6A80', p31.said);
  }

  /* ---- the form probe on 3.2 --------------------------------------------------------------------------------------------- */
  {
    const { H, card } = await setUp('3.2', 0);
    let asked = null;
    H.W._cardFormPickFor = (small, wide) => { asked = [small, wide]; return 'compressed'; };
    const refused = await writeWith(H, card, 3000);
    const want = owedCs(H);
    const proved = loads(card).filter((a) => a.slice(4, 6) === '01');
    ok(refused === null && !!asked && proved.length > 3 && proved[0].slice(6, 8) === '03' && proved[1].slice(6, 8) === '0b'
       && proved.slice(2).every((a) => (parseInt(a.slice(6, 8), 16) & 8) === 0),
       'form probe: on a 3.2 card the first piece goes in the 33-byte form, the second in the 04 form, and once the 33-byte form is picked the rest go in it',
       refused + ' ' + proved.map((a) => a.slice(4, 8)).join(','));
    void want;
    const again = await writeWith(H, card, 1000);
    const P2 = loads(card).filter((a) => a.slice(4, 6) === '01');
    ok(again === null && P2.length > 0 && P2.every((a) => (parseInt(a.slice(6, 8), 16) & 8) === 0), 'form probe: the next write on that 3.2 card is the 33-byte form throughout',
       P2.map((a) => a.slice(4, 8)).join(','));
    H.W._cardFormPickFor = undefined;
  }

  /* ---- F1 on 3.2: a no-point piece put on through the 33-byte form ------------------------------------------------------- */
  {
    const { H, card } = await setUp('3.2', 2000);
    const pl = await plant(H, card, { kind: 'c', direct: true, amount: 8 });
    card.tap();
    await H.W.cardLook(card, { mine: true, real: true });
    const filed = ((stored(H, CARDS, {})[card.key] || {}).pieces) || {};
    ok(pl.said === '9000' && !filed[pl.nonce], 'F1 on 3.2: the owner’s read does not file the no-point piece the card took', pl.said + ' ' + !!filed[pl.nonce]);
    const named = { n: 0 };
    fateFor(H, new Set([pl.C]), ANSWERS.nutshell, named);
    const at = clock(H); at(31 * DAY);
    const b0 = await H.W.balanceSats();
    const r = await res(H.W.cardTakeBack(card.key));
    await settle();
    await res(H.W.cardSettle()); await settle();
    const rows = stored(H, TAKEN, []).filter((t) => t && t.card === card.key && t.lost);
    ok(!r.card && (await H.W.balanceSats()) - b0 === 2000 && named.n === 0 && rows.length === 0,
       'F1 on 3.2: RESTORE LOST CARD brings the 2,000 back, names the piece in no swap, and leaves no row', JSON.stringify([r.card || r.sats, named.n, rows.length]));
  }
  {
    const { H, card } = await setUp('3.2', 2000);
    const pl = await plant(H, card, { kind: 'c', direct: true, amount: 8, proof: 'random' });
    card.tap();
    await wordFirst(H.W, card).catch(() => null);
    const b0 = await H.W.balanceSats();
    card.tap();
    const r1 = await res(H.W.cardEmptyAndReset(card, { pin: '1234' }));
    ok(pl.said === '9000' && r1.card === 'unchecked-drop' && r1.failed === true && r1.amount === 8 && card.balance() === 2008,
       'F1 on 3.2: EMPTY AND RESET asks before letting the no-point piece go, and takes nothing first', (r1.card || 'ok') + ' ' + card.balance());
    card.tap();
    const r2 = await res(H.W.cardEmptyAndReset(card, { pin: '1234', dropUnchecked: { key: r1.key, set: r1.set } }));
    await settle();
    ok(!r2.card && card.balance() === 0 && (await H.W.balanceSats()) - b0 >= 1990, 'F1 on 3.2: with the yes the card is emptied and reset, the real money in this phone',
       (r2.card || 'ok') + ' ' + card.balance());
  }

  /* ---- the loader's own check --------------------------------------------------------------------------------------------- */
  // (a mint proof is held to only on a row that is not of this phone's own swap: here a put-back of the card's own pieces)
  for (const [kind, edit, rowAs] of [
    ['no point', (p) => Object.assign({}, p, { C: noPointC('02') }), null],
    ['a mint proof that fails (a put-back)', (p) => Object.assign({}, p, { dleq: Object.assign({}, p.dleq, { s: p.dleq && p.dleq.e }) }), { kind: 'putback' }],
  ]) {
    const { H, card } = await setUp('3.2', 500);
    let bad = '', badAmount = 0, all = 0;
    const refused = await writeWith(H, card, 300, (p, i) => {
      all += Number(p.amount);
      if (i !== 0) return p;
      const q = edit(p); bad = String(q.C).toLowerCase(); badAmount = Number(p.amount); return q;
    }, rowAs);
    const sentIt = loads(card).some((a) => a.indexOf(bad.slice(2)) >= 0);
    const onIt = placed(card).some((d) => d.substr(88, 66) === bad && kind === 'no point');
    const still = rowsOwed(H).filter((r) => r.card === card.key && r.token && H.W.tokenInfo(r.token).proofs.some((p) => String(p.C).toLowerCase() === bad));
    ok(!sentIt && !onIt && still.length === 1, 'loader: a piece owed to a 3.2 card with ' + kind + ' is never sent to it, and its row stays owed',
       JSON.stringify([refused, sentIt, onIt, still.length]));
    ok(card.balance() === 500 + all - badAmount, 'loader: the rest of that money still goes on (' + kind + ')', card.balance() + ' of ' + (500 + all) + ' less ' + badAmount);
  }

  /* ---- speed: no proof worked out while the card is held, for this phone's own pieces (review fix 1) ------------------------ */
  {
    const { H, card } = await setUp('3.2', 0);
    const during = { n: 0 };
    const refused = await writeWith(H, card, 30000, null, null, during);
    const n = placed(card).length;
    ok(refused === null && n > 30 && during.n === 0, 'speed: a first load of ' + n + ' of this phone’s own pieces works out no mint proof while the card is held',
       JSON.stringify([refused, n, during.n]));
  }

  console.log('\n' + (failed ? failed + ' flashcard-planted-32 check(s) failed' : 'all flashcard-planted-32 checks pass'));
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
