'use strict';
/* flashcard-proofs.js — the mint's proof, kept with each piece on a card, and checked by the phone that reads it.
 *
 *     node tests/flashcard-proofs.js
 *
 * A card's line "Verified At 11:42am" used to rest on the mint's word that its pieces are unspent (NUT-07) and nothing else, and a
 * made-up piece reads unspent until somebody tries to spend it: a card loaded by somebody else's modified wallet read Verified. The
 * card keeps the mint's NUT-12 proof with a piece loaded with one (e, s and the blinding factor r: LOAD_PROOF with P1 = 1, one piece
 * to a command; GET_DLEQ gives it back) and checks nothing; the phone does. Every load names the pieces' unit first (P2 = 1). This
 * pins:
 *
 *   writing: a piece that has a whole proof goes onto a card alone, with P1 = 1, and the proof reads back as it went; a card with no
 *     room for proofs is not an error; the one line a write leaves in the log has its numbers and nothing secret;
 *   what this phone knows is real (`foxy.flashcard.real`): the pieces it wrote from the mint's own answers, and the ones whose proof
 *     it checked; the caps; a card's own pieces written back are not made real by it;
 *   reading: the screen's read (`real`) asks for the proofs of the pieces not known real, two places to a command, and no read a
 *     payment makes asks for any; a bare read keeps what the screen said;
 *   naming: with a route, the pieces a payment, a withdrawal or SEND is about to name are proved first, those and no others, two places
 *     to a command; one that fails is put aside, never named, and the set is chosen again from the rest, which pays if it covers the
 *     payment and is refused as not enough if it does not; a piece put on under an old keyset's name with another keyset's signature
 *     fails the same way; a piece with a proof whose keyset's keys are not had in time is not named either, nor the others of its
 *     keyset not read yet, and where the rest does not pay the tap is refused as a mint that does not answer, with nothing signed;
 *   checking: good proofs say 'ok'; a made-up piece, or another piece's proof, says 'fake'; no proof, or no keys at hand, says
 *     'unproven' and never 'fake';
 *   a tap cut short in the middle of a load with proofs, and one whose answer was lost: finished at the next, nothing lost or written twice;
 *   the card's own change, finished at the second tap (LOAD_CHANGE), with the mint's proof for it;
 *   the line under the card's title: red, the time, or amber.
 *
 * The card is the model (tests/flashcard-card.js), which is held to the applet's own conversation (tests/flashcard-model.js); the mint
 * is the test mint. A made-up piece is loaded the way a modified wallet would, with the card's PIN and a command of its own.
 */
const crypto = require('crypto');
const { funded, newCard, settle, OTHER_WORDS, CARD_V } = require('./flashcard-kit');
const { appOn, until, vals, card: shown } = require('./flashcard-ui-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const THIRD = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
const SELECT = '00a404000bf04341534855434152440100';
const hx = (n) => ('0' + n.toString(16)).slice(-2);
const u32 = (n) => ('00000000' + (n >>> 0).toString(16)).slice(-8);
// the commands of one instruction a card was sent
const sentOf = (card, ins) => card.sent.filter((a) => a.slice(0, 4) === 'b0' + ins);
const count = (card, ins) => sentOf(card, ins).length;
// LOAD_PROOF as the page sends it: P2 = 1, the unit (00, sats) first; one piece with its proof (P1 = 1), or pieces plain (P1 = 0)
// LOAD_PROOF with the mint's proof (P1 = 1), P2 = 3: the pieces locked to the card's keys for their date (2.3), and the unit first
const PROVED_LOAD = 'b0300103b200';
// (3.0, D212: the same with the piece's C whole, P2 0B: the unit, 113 bytes, the proof, 210 in all)
const PROVED_WHOLE = 'b030010bd200';
const provedLoad = (a) => (a.slice(0, 12) === PROVED_LOAD && a.length === 2 * (4 + 1 + 1 + 177 + 1)) || (a.slice(0, 12) === PROVED_WHOLE && a.length === 2 * (4 + 1 + 1 + 209 + 1));
const PLAIN_LOAD = 'b0300003';
const plainLoad = (a) => a.slice(0, 8) === PLAIN_LOAD && a.slice(10, 12) === '00';
// the places on a card that hold an unspent piece, with each one's nonce
const placed = (card) => card.state.slots.map((x, i) => (x.status === 1 ? { i, nonce: x.data.substr(24, 64), amount: parseInt(x.data.substr(16, 8), 16) } : null)).filter(Boolean);
/* Money onto a card cut in the powers of two the amount is made of, as the kit's `binaryLoad`, with the made-up drawer given in the
 * card's own unit too (`units`), where the page now reads what a card holds; written under the PIN. */
async function binaryLoad(ctx, card, sats) {
  card.tap();
  const seen = await ctx.W.cardLook(card);
  const sizes = [];
  for (let i = 0; i < 46; i++) for (let k = 0; k < 8; k++) sizes.push({ nonce: 'x'.repeat(i + 1) + k, amount: Math.pow(2, i) });
  const u = seen.record.unit === 'usd' ? 'usd' : 'sat';
  const units = Object.assign({}, seen.units, { [u]: Object.assign({}, seen.units[u], { pieces: seen.units[u].pieces.concat(sizes) }) });
  await ctx.W.cardPrepare(Object.assign({}, seen, { pieces: seen.pieces.concat(sizes), units }), sats);
  card.tap();
  return ctx.W.cardWrite(card, { pin: '1234' });
}
// a write that was refused, as what it was refused with, so that the checks after it still run
const tried = (p) => p.catch((e) => ({ refused: (e && e.card) || (e && e.message) || String(e) }));
const rowsOwed = (c) => JSON.parse(c.storage.getItem('foxy.flashcard.owed') || '[]');
const realStore = (c) => JSON.parse(c.storage.getItem('foxy.flashcard.real') || '{}');
const realOf = (c, card) => (realStore(c)[card.key] || { nonces: [] }).nonces;
// the proof each piece this phone has made and owes to cards will be written with, by nonce: e || s || r, from the token it made
const proofsOwed = (c) => {
  const out = {};
  rowsOwed(c).forEach((row) => {
    if (!row.token) return;
    c.W.tokenInfo(row.token).proofs.forEach((p) => { if (p.dleq) out[JSON.parse(p.secret)[1].nonce] = p.dleq.e + p.dleq.s + p.dleq.r; });
  });
  return out;
};
// the page's log, line by line, from now until `.done()`
const logging = (c) => {
  const lines = [];
  const log0 = c.window.console.log, warn0 = c.window.console.warn;
  c.window.console.log = function () { lines.push(Array.prototype.join.call(arguments, ' ')); return log0.apply(this, arguments); };
  c.window.console.warn = function () { lines.push('WARN ' + Array.prototype.join.call(arguments, ' ')); return warn0.apply(this, arguments); };
  return { lines, done: () => { c.window.console.log = log0; c.window.console.warn = warn0; return lines; } };
};
// the GET_DLEQ the log says a tap sent before its pieces were named (`cardPayProve`), and how many places they were for; `own`, those of
// them this phone put on the card itself and whose proofs it did not read (`cardLoadedHas`, review of the withdrawal's hold, 2026-11-21)
const said = (lines) => lines.filter((l) => /proved before they are named/.test(l)).reduce((n, l) => {
  const m = /: \d+ of (\d+) proven.*\((\d+) more command/.exec(l);
  const o = /, (\d+) not read\)/.exec(l);
  return m ? { places: n.places + Number(m[1]), asks: n.asks + Number(m[2]), own: n.own + (o ? Number(o[1]) : 0) } : n;
}, { places: 0, asks: 0, own: 0 });
// a card set up by `c`, its PIN 1234, loaded with `sats` under the PIN; the loads (and every other command) it was sent are `card.sent`
async function loaded(c, sats, o, bare) {
  const card = (o && o.card) || newCard(c, undefined, o || {});
  if (!(o && o.card)) await c.W.cardSetUp(card, { pin: '1234', recoverable: true });
  card.tap();
  const seen = await c.W.cardLook(card, { mine: true, short: true });
  await c.W.cardPrepare(seen, sats);
  // the pieces as a build that keeps no proofs would have filed them: the same ecash, with the mint's proof taken off
  if (bare) {
    const rows = rowsOwed(c);
    rows.forEach((row) => {
      // (only the rows a load made: change the card made for itself at an earlier payment is owed as blinded outputs, with no token)
      if (!row.token) return;
      const info = c.W.tokenInfo(row.token);
      row.token = c.window.CashuTS.getEncodedToken({ mint: info.mint, unit: 'sat', proofs: info.proofs.map((p) => ({ id: p.id, amount: p.amount, secret: p.secret, C: p.C })) });
    });
    c.storage.setItem('foxy.flashcard.owed', JSON.stringify(rows));
  }
  const want = proofsOwed(c);
  card.tap();
  card.sent.length = 0;
  await c.W.cardWrite(card, { pin: '1234' });
  return { card, want };
}
// one tap's read by another phone, the way the card's own screen makes it, and what its check says of it
async function readAs(c, card, o) {
  card.tap();
  card.sent.length = 0;
  const seen = await c.W.cardLook(card, Object.assign({ real: true }, o || {}));
  const real = await c.W.cardRealCheck(seen);
  return { seen, real, sent: card.sent.slice() };
}
// a piece put on a card the way a wallet of somebody else's would: the PIN typed to it (plain, as a terminal that was given it does), and a load with the proof it names
async function forge(ctx, card, o) {
  card.tap();
  await card.send(SELECT);
  await card.send('b0400000' + '04' + '31323334');
  const first = card.state.slots.filter((x) => x.status !== 0)[0].data;
  const nonce = o.nonce || crypto.randomBytes(32).toString('hex');
  // a point that is on the curve and that nobody signed
  const C = o.C || Buffer.from(ctx.window.CashuTS.getPubKeyFromPrivKey(ctx.window.Uint8Array.from(crypto.randomBytes(32)))).toString('hex');
  // `date: 'same'`: the date of the card's first piece, so that one payment may name it beside that piece; `keyset`: the 16 hex of another
  const piece = (o.keyset || first.substr(0, 16)) + u32(o.amount || 8) + nonce + C + (o.date === 'same' ? first.substr(154, 8) : u32(o.date || 0));
  // (P2 bit 1: a wallet of 2.3 says its pieces are locked to the card's keys for their date; this one's are no ecash at all)
  const said = await card.send(o.proof === null ? 'b0300002' + hx(81) + piece + '01' : 'b0300102' + hx(177) + piece + o.proof + '02');
  return { nonce, said };
}

(async () => {
  /* ---- 1: this phone loads a card ---------------------------------------------------------------------------------- */
  {
    const H = await funded({}, 40000);
    const card = newCard(H);
    await card.send(SELECT);
    const info = H.W.cardParse.info((await card.send('b001040039')).slice(0, -4));
    ok(info.version === CARD_V && info.proofs === true, 'the wallet reads a card of ' + CARD_V + ' as one that keeps proofs', info.version);
    // the read's line in the log says the card's software, so a log can answer which card was in hand
    {
      const c = newCard(H);
      const log = logging(H);
      await readAs(H, c);
      const lines = log.done().filter((l) => /card: read in \d+ ms/.test(l));
      ok(lines.length >= 1 && lines.every((l) => l.endsWith('software ' + CARD_V + ')') || l.indexOf('software ' + CARD_V + ', design') > 0), 'the read’s own line names the card’s software, ' + CARD_V, lines.join(' | '));
    }

    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    const look = await H.W.cardLook(card, { mine: true, short: true });
    await H.W.cardPrepare(look, 300);
    const want = proofsOwed(H);
    const made = Object.keys(want).length;
    ok(made >= 4 && rowsOwed(H).length === 1 && rowsOwed(H)[0].token && /^[0-9a-f]{192}$/.test(want[Object.keys(want)[0]]),
       'the pieces made for the card keep the mint’s proof (e, s and the blinding factor r, 96 bytes) from the moment they are made, in the row that owes them to it', made + ' pieces');
    const log = logging(H);
    card.tap();
    card.sent.length = 0;
    const wrote = await H.W.cardWrite(card, { pin: '1234' });
    const lines = log.done();
    const loads = sentOf(card, '30');
    const here = placed(card);
    ok(wrote.left === 0 && here.length === made && loads.length === made && loads.every((a) => provedLoad(a) && a.slice(-2) === '02'),
       'every piece goes alone, in a command of its own with P1 = 1: the unit, the 81 bytes of the piece, the 96 of its proof, and two bytes expected back', loads.length + ' loads for ' + here.length + ' pieces');
    ok(here.every((p) => card.state.dleq[p.i] === want[p.nonce]) && here.length === Object.keys(want).length,
       'and the card holds each piece’s proof exactly as the phone made it');
    // asked by anybody, in a tap of its own, with no PIN and no grant
    card.tap();
    await card.send(SELECT);
    let readBack = true;
    for (const p of here) readBack = readBack && (await card.send('b01a' + hx(p.i) + 'ff00')) === '01' + want[p.nonce] + '9000';
    ok(readBack && !card.state.verified && !card.state.grant, 'GET_DLEQ gives each one back: 01 and the 96 bytes, to a reader that has shown no PIN and no grant');
    const wroteLine = lines.filter((l) => /\bwrote \d+ piece\(s\), /.test(l));
    /* (a card not timed yet is sent its first piece in the 33-byte form and its second in the 04 form, and the rest in the faster
     * (PERF-CARD-10, `cardFormPicked`): a write of both forms says how many went whole, "for N"; every piece keeps its proof either way) */
    ok(wroteLine.length === 1 && new RegExp('wrote ' + made + ' piece\\(s\\), ' + made + ' with the mint.s proof \\(' + made + ' kept by the card\\), in \\d+ ms, C (whole \\(04 form\\)( for \\d+)?|compressed \\(33-byte form\\))$').test(wroteLine[0]) && !/[0-9a-f]{20}/.test(wroteLine[0]),
       'a write leaves one line in the log: how many pieces, how many with the proof, how many the card kept, and the milliseconds; no secret, nonce or point in it', wroteLine.join(' | '));
    const real = realOf(H, card);
    ok(real.length === made && here.every((p) => real.indexOf(p.nonce) >= 0),
       'every piece it wrote from the mint’s own answer is noted as real, by its nonce, once the card said it stored it', real.length + ' nonces');
    await settle();
  }

  /* ---- 2: a card loaded elsewhere, with good proofs ----------------------------------------------------------------- */
  const H = await funded({}, 60000);
  const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
  {
    const { card, want } = await loaded(H, 300);
    const n = placed(card).length;
    const log = logging(R);
    const first = await readAs(R, card);
    const lines = log.done();
    const asks = sentOf(card, '1a');
    const here = placed(card);
    ok(asks.length === Math.ceil(n / 2) && asks.every((a, k) => a === 'b01a' + hx(here[k * 2].i) + (here[k * 2 + 1] ? hx(here[k * 2 + 1].i) : 'ff') + '00'),
       'a phone that never saw this card’s pieces asks for the proofs of all of them with its first look, two places to a command and in the order the card listed them', asks.length + ' GET_DLEQ for ' + n + ' pieces');
    ok(first.seen.pieces.every((p) => p.dleq && p.dleq.e + p.dleq.s + p.dleq.r === want[p.nonce]) && first.seen.pieces.every((p) => /^[0-9a-f]{64}$/.test(p.dleq.e) && /^[0-9a-f]{64}$/.test(p.dleq.s) && /^[0-9a-f]{64}$/.test(p.dleq.r)),
       'each comes back kept on its piece as { e, s, r } in hex, equal to the proof the loading phone made');
    ok(first.real === 'ok' && realOf(R, card).length === n && here.every((p) => realOf(R, card).indexOf(p.nonce) >= 0),
       'checked against the mint’s keys, every proof verifies: the verdict is ok, and every piece is noted real', first.real);
    const said = lines.filter((l) => /its proofs: /.test(l));
    ok(said.length === 1 && new RegExp(': ' + n + ' piece\\(s\\) proven \\(' + n + ' checked now\\), 0 with no proof, 0 that cannot be checked here, 0 that fail, in \\d+ ms$').test(said[0]) && !/[0-9a-f]{20}/.test(said[0]),
       'one line in the log: how many were proven, had no proof and failed; no secret, nonce or point', said.join(' | '));
    ok(lines.some((l) => /card: read in \d+ ms \(.*pieces \d+, proofs \d+/.test(l)), 'and the read’s own line says how long the proofs took', (lines.filter((l) => /read in/.test(l))[0] || ''));
    const second = await readAs(R, card);
    ok(count(card, '1a') === 0 && second.real === 'ok' && second.seen.pieces.every((p) => p.dleq === undefined),
       'the second look asks for none: every piece is known real, and nothing is kept on a piece that nothing was asked for');
    // the holder's own phone, which wrote them, never asked either
    const mine = await readAs(H, card, { mine: true });
    ok(count(card, '1a') === 0 && mine.real === 'ok', 'and the phone that loaded the card never asks: it wrote each piece from the mint’s answer');
    // a read that is not the card’s own screen’s (a till’s, the one on the way to a payment) asks for nothing, even where nothing is known real
    const till = await funded({ sharedMint: H.mint, words: THIRD }, 0);
    card.tap();
    card.sent.length = 0;
    const tillSaw = await till.W.cardLook(card, { noAuth: true, brief: true });
    card.tap();
    const tillWhole = await till.W.cardLook(card, { noAuth: true });
    ok(count(card, '1a') === 0 && tillWhole.pieces.length === n && tillWhole.pieces.every((p) => p.dleq === undefined) && tillSaw.pieces.length === n && tillSaw.bare === true,
       'a till’s read, whole or brief, asks for nothing: only the card’s own screen asks (`real`)');
    ok((await till.W.cardRealCheck(tillSaw)) === null && JSON.stringify(realStore(till)) === '{}', 'and a read that lists no nonces (bare) has nothing to check: it says nothing and notes nothing');
  }

  // a mint whose keysets have the long names (NUT-02's second kind): the card holds the first eight bytes, and the phone turns them back before it checks
  {
    const L = await funded({ versionByte: 1 }, 20000);
    const L2 = await funded({ sharedMint: L.mint, words: OTHER_WORDS }, 0);
    const { card } = await loaded(L, 100);
    const long = await readAs(L2, card);
    ok(L.mint.id.length === 66 && long.real === 'ok' && long.seen.pieces.every((p) => p.dleq && p.keyset.length === 16) && realOf(L2, card).length === placed(card).length,
       'at a mint whose keysets have the long names the proofs check too: the card holds eight bytes of the name and the phone has the rest', long.real);
  }

  /* ---- 3: a piece nobody signed, a proof that is another piece's, no proof, and keys that are not at hand --------------- */
  {
    // a made-up piece with a made-up proof, put on by a wallet of somebody else's: the card keeps them, and checks nothing
    const { card } = await loaded(H, 100);
    const n = placed(card).length;
    const made = await forge(H, card, { amount: 8, proof: crypto.randomBytes(96).toString('hex') });
    ok(made.said.slice(2) === '019000' && placed(card).length === n + 1 && card.state.dleq[placed(card).slice(-1)[0].i].length === 192,
       'a made-up piece and a proof of made-up bytes are taken and kept by the card, which checks nothing: it reads as unspent, with its proof', made.said);
    const log = logging(R);
    const bad = await readAs(R, card);
    const lines = log.done();
    ok(bad.real === 'fake' && realOf(R, card).length === n && realOf(R, card).indexOf(made.nonce) < 0,
       'a phone that reads it says fake, and notes every honest piece real and the made-up one not', bad.real + ', ' + realOf(R, card).length + ' of ' + (n + 1));
    ok(lines.some((l) => /its proofs: \d+ piece\(s\) proven \(\d+ checked now\), 0 with no proof, 0 that cannot be checked here, 1 that fail/.test(l)), 'and the log line says one fails', lines.filter((l) => /its proofs/.test(l)).join(' | '));
    ok((await readAs(R, card)).real === 'fake', 'and again: it stays false, since the piece was never noted real and its proof is read and checked each time');
    // a made-up point with no proof at all is not shown real either, but nobody has shown it false
    const none = await loaded(H, 100);
    await forge(H, none.card, { amount: 8, proof: null });
    const unproved = await readAs(R, none.card);
    ok(unproved.real === 'unproven' && unproved.seen.pieces.filter((p) => p.dleq === null).length === 1,
       'a made-up piece put on with no proof reads as unproven, not as fake: the card gave `00` for it, and that is not shown false', unproved.real);

    // another piece's proof in its place
    const swapped = await loaded(H, 100);
    const [a, b] = placed(swapped.card);
    [swapped.card.state.dleq[a.i], swapped.card.state.dleq[b.i]] = [swapped.card.state.dleq[b.i], swapped.card.state.dleq[a.i]];
    const wrong = await readAs(R, swapped.card);
    ok(wrong.real === 'fake' && realOf(R, swapped.card).length === placed(swapped.card).length - 2 && realOf(R, swapped.card).indexOf(a.nonce) < 0 && realOf(R, swapped.card).indexOf(b.nonce) < 0,
       'a real piece with another real piece’s proof in its place is fake: neither is noted real, and the others are', wrong.real + ', ' + realOf(R, swapped.card).length + ' of ' + placed(swapped.card).length);

    // no proof: pieces put on by a build that sends none
    const bareLoad = await loaded(H, 100, undefined, true);
    const plain = sentOf(bareLoad.card, '30');
    ok(Object.keys(bareLoad.want).length === 0 && plain.every(plainLoad) && plain.length === Math.ceil(placed(bareLoad.card).length / 3)
       && bareLoad.card.state.dleq.every((x) => x === ''),
       'a card loaded by a build that sends no proofs is sent plain loads, three to a command, and keeps none');
    const amber = await readAs(R, bareLoad.card);
    ok(amber.real === 'unproven' && amber.seen.pieces.every((p) => p.dleq === null) && realOf(R, bareLoad.card).length === 0 && count(bareLoad.card, '1a') === Math.ceil(placed(bareLoad.card).length / 2),
       'read by another phone it is asked for, gives `00` for every piece, and is unproven: nothing is noted real, nothing is false', amber.real);
    ok((await readAs(H, bareLoad.card, { mine: true })).real === 'ok', 'but the phone that wrote them from the mint’s own answer knows them real');
    // some with a proof and some without
    const mixed = await loaded(H, 50);
    await loaded(H, 100, { card: mixed.card }, true);
    const half = await readAs(R, mixed.card);
    const withProof = half.seen.pieces.filter((p) => p.dleq).length;
    ok(half.real === 'unproven' && withProof > 0 && withProof < half.seen.pieces.length && realOf(R, mixed.card).length === withProof,
       'a card with proofs for some pieces and none for others is unproven: those with are noted real, the others are not', withProof + ' of ' + half.seen.pieces.length);

    // keys not at hand: a phone at a mint whose keys are not this one’s, and one with no mint at all
    const X = await funded({ versionByte: 1 }, 0);
    const good = await loaded(H, 100);
    const away = await readAs(X, good.card);
    ok(away.real === 'unproven' && away.seen.pieces.every((p) => p.dleq && p.dleq.e) && realOf(X, good.card).length === 0,
       'a phone whose mint’s keys are not the ones that signed them reads the proofs and cannot check them: unproven, never fake', away.real);
    const U = (require('./flashcard-kit').page)({ words: OTHER_WORDS });
    const none2 = await readAs(U, good.card);
    ok(none2.real === 'unproven' && realOf(U, good.card).length === 0, 'and a phone connected to no mint at all has no keys to check with: unproven too', none2.real);
    // the same card, read by a phone that has the keys: ok
    ok((await readAs(R, good.card)).real === 'ok', 'and the phone that has them says ok of the same card');

    /* keys this wallet has not loaded (an older keyset of its own mint's, after the mint has changed its keys): they are asked for once,
     * before the pieces are checked. The pieces are proven when the keys come, and left unproven, never fake, when they do not. */
    {
      const CT = R.window.CashuTS;
      let P = null;
      Object.keys(CT).forEach((k) => { const f = CT[k]; if (typeof f === 'function' && f.prototype && Object.getOwnPropertyDescriptor(f.prototype, 'keyChain')) P = f.prototype; });
      const chain = P && Object.getOwnPropertyDescriptor(P, 'keyChain');
      const ensure = P && P.ensureOperableKeysets;
      const hide = (comes) => {
        const asked = [];
        let has = false;
        Object.defineProperty(P, 'keyChain', { configurable: true, get() {
          const real = this._keyChain;
          if (has || !real) return real;
          return new Proxy(real, { get: (t, k) => k === 'getKeyset'
            ? (id) => { const ks = t.getKeyset(id); return ks ? new Proxy(ks, { get: (kt, kk) => (kk === 'hasKeys' ? false : kt[kk]) }) : ks; }
            : (typeof t[k] === 'function' ? t[k].bind(t) : t[k]) });
        } });
        P.ensureOperableKeysets = function (ids) { asked.push((ids || []).slice()); if (comes) has = true; return comes ? Promise.resolve() : Promise.reject(new Error('no route')); };
        return { asked, done: () => { Object.defineProperty(P, 'keyChain', chain); P.ensureOperableKeysets = ensure; } };
      };
      ok(!!P && typeof ensure === 'function', 'the library has the wallet’s keys where this test hides them');
      const older = await loaded(H, 100);
      older.card.tap();
      const seenA = await R.W.cardLook(older.card, { real: true });
      const a = hide(true);
      let realA = '';
      try { realA = await R.W.cardRealCheck(seenA); } finally { a.done(); }
      ok(realA === 'ok' && a.asked.length === 1 && a.asked[0].length === 1 && realOf(R, older.card).length === seenA.pieces.length,
         'keys this wallet had not loaded are asked for once, and the pieces of that keyset are proven when they come', realA + ', asked ' + a.asked.length);
      const older2 = await loaded(H, 100);
      older2.card.tap();
      const seenB = await R.W.cardLook(older2.card, { real: true });
      const b = hide(false);
      let realB = '';
      try { realB = await R.W.cardRealCheck(seenB); } finally { b.done(); }
      ok(realB === 'unproven' && b.asked.length === 1 && realOf(R, older2.card).length === 0,
         'keys that do not come leave the pieces unproven, never fake, and none is noted real', realB + ', asked ' + b.asked.length);
      ok((await R.W.cardRealCheck(seenB)) === 'ok' && realOf(R, older2.card).length === seenB.pieces.length, 'and the same pieces are proven once the keys are at hand');
    }
  }

  /* ---- 4: a mint that gives no NUT-12 proofs: no card is loaded there (the keeper's choice of 2026-11-19, "refuse proofless") ------ */
  {
    const N = await funded({ dleq: false }, 20000);
    const card = newCard(N, undefined, {});
    await N.W.cardSetUp(card, { pin: '1234', recoverable: true });
    const before = await N.W.balanceSats();
    card.tap();
    const r = await N.W.cardPrepare(await N.W.cardLook(card, { mine: true, short: true }), 300).then((x) => x, (e) => e);
    ok(r.card === 'mint-no-proofs' && (await N.W.balanceSats()) === before && rowsOwed(N).length === 0 && placed(card).length === 0,
       'a mint that sends no DLEQ loads no card: refused before any money is made for it', r && r.message);
    await settle();
  }

  /* ---- 4b: a card with no room for proofs, and a card that will not give them ---------------------------------------- */
  {
    const c = await funded({}, 20000);
    const card = newCard(c, undefined, { proofRoom: false });
    await c.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    await c.W.cardPrepare(await c.W.cardLook(card, { mine: true, short: true }), 300);
    const log = logging(c);
    card.tap();
    card.sent.length = 0;
    const wrote = await c.W.cardWrite(card, { pin: '1234' });
    const lines = log.done();
    const n = placed(card).length;
    const loads = sentOf(card, '30');
    ok(wrote.left === 0 && n >= 4 && card.state.dleq === null && (loads[0].slice(0, 12) === PROVED_LOAD || loads[0].slice(0, 12) === PROVED_WHOLE) && loads.slice(1).every(plainLoad) && loads.length === 1 + Math.ceil((n - 1) / 3),
       'a card the chip gave no room for proofs stores the piece and answers 00 for its proof: that is no error, and the rest of the write goes plain, three to a command', loads.length + ' loads for ' + n + ' pieces');
    ok(lines.filter((l) => /no room for the mint.s proofs/.test(l)).length === 1 && lines.filter((l) => /\bwrote \d+ piece\(s\), /.test(l)).length === 1
       && lines.filter((l) => /\bwrote \d+ piece\(s\), /.test(l))[0].indexOf('wrote ' + n + ' piece(s), 1 with the mint’s proof (0 kept by the card), in ') >= 0,
       'it is said once in the log, and the write’s line says one piece was sent with its proof and none was kept', lines.filter((l) => /no room|wrote/.test(l)).join(' | '));
    ok(realOf(c, card).length === n && (await card.send('b01a00ff00')).slice(0, 2) === '00', 'every piece is still real here, and the card gives `00` for any place it is asked about');
    const R3 = await funded({ sharedMint: c.mint, words: OTHER_WORDS }, 0);
    const other = await readAs(R3, card);
    ok(other.real === 'unproven' && other.seen.pieces.every((p) => p.dleq === null), 'another phone is told `00` for every piece: unproven', other.real);

    // a card that will not answer GET_DLEQ, or answers what is not a proof, still reads: its pieces have no proof
    const { card: odd } = await loaded(c, 100);
    const send0 = odd.send.bind(odd);
    odd.send = (a) => (/^b01a/.test(a) ? Promise.resolve('6d00') : send0(a));
    const refused = await readAs(R3, odd);
    ok(refused.real === 'unproven' && refused.seen.pieces.length === placed(odd).length && refused.seen.pieces.every((p) => p.dleq === null),
       'a card that refuses GET_DLEQ still reads, and its pieces are unproven', refused.real);
    odd.send = (a) => (/^b01a/.test(a) ? Promise.resolve('01' + 'ab'.repeat(50) + '9000') : send0(a));
    const junk = await readAs(R3, odd);
    ok(junk.real === 'unproven' && junk.seen.pieces.every((p) => p.dleq === null), 'and so does one that answers something that is not the shape of a proof', junk.real);
    odd.send = send0;
    odd.leaveBefore('1a', 2);
    const gone = await R3.W.cardLook(odd, { real: true }).then(() => 'read', (e) => e.card);
    ok(gone === 'gone', 'a card that leaves while its proofs are asked for is a card that left, as in any read', gone);
    await settle();
  }

  /* ---- 5: a tap cut in the middle of a load with proofs ----------------------------------------------------------- */
  {
    const c = await funded({}, 30000);
    const card = newCard(c);
    await c.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    await c.W.cardPrepare(await c.W.cardLook(card, { mine: true, short: true }), 200);
    const want = proofsOwed(c);
    const total = Object.keys(want).length;
    card.tap();
    card.leaveBefore('30', 5);                     // the card leaves as the fifth piece is sent
    const cut = await c.W.cardWrite(card, { pin: '1234' }).then(() => null, (e) => e);
    ok(cut && cut.card === 'gone' && cut.wrote === 4 && placed(card).length === 4 && c.W.cardOwed().length === 1 && total > 8,
       'the card taken away as the fifth piece is sent holds the four before it, and the phone still owes the rest', (cut && cut.card) + ', ' + placed(card).length + ' of ' + total);
    ok(placed(card).every((p) => card.state.dleq[p.i] === want[p.nonce]) && realOf(c, card).length === 4,
       'each of the four holds its own proof, and is noted real (the card said it stored it)');
    await settle();   // (the rest, in doubt, is asked of the mint with the card gone: the next tap writes it, the keeper's rule)
    card.tap();
    card.sent.length = 0;
    const fin = await c.W.cardWrite(card, { pin: '1234' });
    const nonces = placed(card).map((p) => p.nonce);
    ok(fin.left === 0 && nonces.length === total && new Set(nonces).size === total && c.W.cardOwed().length === 0 && placed(card).every((p) => card.state.dleq[p.i] === want[p.nonce]),
       'the next tap finishes it: every piece is on the card once, with its own proof, and nothing is owed', nonces.length + ' of ' + total);
    ok(count(card, '30') === total && realOf(c, card).length === total,
       'the four already there are sent again (the short read before a write lists no nonces) and refused by the card as pieces it holds, and nothing is lost by it: each piece is noted real', count(card, '30') + ' loads');

    // the same, with the answer lost: the card stored the third piece and nobody heard
    const d = newCard(c);
    await c.W.cardSetUp(d, { pin: '1234', recoverable: true });
    d.tap();
    await c.W.cardPrepare(await c.W.cardLook(d, { mine: true, short: true }), 200);
    const wantD = proofsOwed(c);
    d.tap();
    d.loseAnswerOf('30', 3);
    const lost = await c.W.cardWrite(d, { pin: '1234' }).then(() => null, (e) => e);
    ok(lost && lost.card === 'gone' && placed(d).length === 3 && realOf(c, d).length === 2, 'the card that does the third and is lost before it can say so holds three pieces, and the phone has heard of two', (lost && lost.card) + ', ' + placed(d).length + ' on it, ' + realOf(c, d).length + ' noted');
    await settle();
    d.tap();
    d.sent.length = 0;
    const done = await c.W.cardWrite(d, { pin: '1234' });
    const noncesD = placed(d).map((p) => p.nonce);
    ok(done.left === 0 && new Set(noncesD).size === noncesD.length && noncesD.length === Object.keys(wantD).length && c.W.cardOwed().length === 0
       && placed(d).every((p) => d.state.dleq[p.i] === wantD[p.nonce]),
       'the next tap finishes it with nothing twice, and the third piece still has the proof it was sent with', noncesD.length + ' pieces');
    const third = placed(d)[2];
    ok(realOf(c, d).indexOf(third.nonce) < 0, 'the piece nobody heard of is not noted real: the card refused it as one it holds already, and that is not the card saying it stored this one');
    const found = await readAs(c, d, { mine: true });
    ok(found.real === 'ok' && count(d, '1a') === 1 && sentOf(d, '1a')[0] === 'b01a' + hx(third.i) + 'ff00' && realOf(c, d).length === noncesD.length,
       'a look at the card’s own screen asks for that one piece’s proof and no other, and finds it good', sentOf(d, '1a').join(' '));
    await settle();
  }

  /* ---- 6: the card’s own change, finished at the second tap ----------------------------------------------------------- */
  {
    const owner = await funded({}, 9000);
    const till = await funded({ sharedMint: owner.mint, words: OTHER_WORDS }, 0);
    const card = newCard(owner);
    await owner.W.cardSetUp(card, { pin: '1234', recoverable: true });
    await binaryLoad(owner, card, 2000);          // 1024 512 256 128 64 16: no exact set for 1000
    const CT = owner.window.CashuTS;
    const blindedFor = (op) => CT.blindMessage(owner.window.Uint8Array.from(Buffer.from(owner.W.cardSecret(op.nonce, card.groupKeys(op.date).P, op.date, card.groupKeys(op.date).R, 4), 'utf8')), BigInt('0x' + op.r)).B_.toHex(true);
    card.tap();
    const paid = await till.W.cardPay(card, { sats: 1000, pin: '1234' });
    const openings = card.state.openings.filter((x) => x.state === 'pending').map((x) => ({ nonce: x.nonce, r: x.r, date: x.date, amount: x.amount }));
    const blind = rowsOwed(till).filter((r) => r.blind).reduce((all, r) => all.concat(r.blind), []);
    ok(paid.sats === 1000 && openings.length >= 2 && blind.length === openings.length && blind.every((b) => b.dleq && b.dleq.e && b.dleq.s),
       'a payment the card makes change for: the till owes the card the change, with what the mint signed for it, its DLEQ among it', openings.length + ' pieces');
    card.tap();
    card.sent.length = 0;
    const log = logging(till);
    const wrote = await tried(till.W.cardWrite(card, { change: true }));
    const lines = log.done();
    // LOAD_CHANGE (27): the card unblinds its own change and keeps e, s and its own r as the piece's proof
    const loads = sentOf(card, '27');
    const written = placed(card).filter((p) => openings.some((op) => op.nonce === p.nonce));
    ok(wrote.change > 0 && written.length === openings.length && loads.length === openings.length && count(card, '30') === 0 && count(card, '40') === 0 && count(card, '45') === 0,
       'at the second tap the change goes on by LOAD_CHANGE, an opening at a time, with no PIN sent to the card and no grant', loads.length + ' loads ' + JSON.stringify(wrote.refused || ''));
    ok(openings.every((op) => {
      const at = placed(card).filter((p) => p.nonce === op.nonce)[0];
      const b = blind.filter((x) => x.B_ === blindedFor(op))[0];
      return !!at && !!b && card.state.dleq[at.i] === b.dleq.e + b.dleq.s + op.r;
    }), 'each carries e and s from the mint’s signature for it and the blinding factor r from the opening the card kept: the proof of its own piece');
    ok(lines.filter((l) => /\bwrote \d+ piece\(s\), /.test(l)).length === 1 && realOf(till, card).length === openings.length,
       'one line for the write, and the till notes the pieces real (it had them from the mint itself)');
    const good = await readAs(owner, card, { mine: true });
    const asked = sentOf(card, '1a');
    ok(good.real === 'ok' && asked.length === 1 && good.seen.pieces.filter((p) => p.dleq).map((p) => p.nonce).sort().join() === openings.map((op) => op.nonce).sort().join(),
       'the owner’s phone wrote the rest of the card itself, and asks only for the proofs of the pieces the till wrote, which it checks: ok', asked.join(' '));
    const other = await readAs(till, card);
    ok(other.real === 'ok' && count(card, '1a') === Math.ceil((placed(card).length - openings.length) / 2) && other.seen.pieces.filter((p) => p.dleq).length === placed(card).length - openings.length,
       'and the till, which wrote only the change, asks for the proofs of the rest and finds them good: ok', other.real);
    await settle();

    // the till’s phone dies: the owner’s phone fetches the change from the mint (NUT-09) and writes it, in the tap that reads the card
    card.tap();
    const second = await till.W.cardPay(card, { sats: 700, pin: '1234' });
    const open2 = card.state.openings.filter((x) => x.state === 'pending').map((x) => ({ nonce: x.nonce, r: x.r, date: x.date, amount: x.amount }));
    till.storage.setItem('foxy.flashcard.owed', '[]');
    const before = new Set(placed(card).map((p) => p.nonce));
    // (the owner's first tap sees the openings and the mint is asked with the card gone; the next tap writes what it signed)
    card.tap();
    const seen0 = await owner.W.cardLook(card, { mine: true, change: true, real: true });
    if (seen0.owes && seen0.owes.later) await seen0.owes.later;
    await settle();
    card.tap();
    card.sent.length = 0;
    const fetched = await owner.W.cardLook(card, { mine: true, change: true, real: true });
    const fresh = placed(card).filter((p) => !before.has(p.nonce));
    ok(second.sats === 700 && open2.length >= 1 && fetched.owes && fetched.owes.wrote > 0 && fresh.length === open2.length && fresh.every((p) => /^[0-9a-f]{192}$/.test(card.state.dleq[p.i])),
       'change a till never handed over, fetched from the mint by the owner’s phone and put on in its read, carries the mint’s proof as well', fresh.length + ' pieces');
    // (bar the proof that it wrote them, GET_DLEQ two to a command for the pieces it wrote: review 2026-11-20 item 3)
    ok(count(card, '1a') === Math.ceil(fresh.length / 2) && (await owner.W.cardRealCheck(fetched)) === 'ok' && fresh.every((p) => realOf(owner, card).indexOf(p.nonce) >= 0),
       'the owner’s phone had those from the mint and asks the card for no proof of them but that it wrote them: the check says ok', String(count(card, '1a')));
    const verify = await readAs(till, card);
    ok(verify.seen.pieces.filter((p) => open2.some((op) => op.nonce === p.nonce)).every((p) => p.dleq && p.dleq.r === open2.filter((op) => op.nonce === p.nonce)[0].r),
       'and the proof of each, as another phone reads it from the card, has the blinding factor the card kept for it');
  }

  /* ---- 7: the store, the cards a payment reads, and the pieces a card’s own are written back as they were ------------- */
  {
    // twenty cards, the oldest dropped
    const C = await funded({}, 3000);
    const cards = [];
    for (let k = 0; k < 22; k++) {
      const c = newCard(C);
      await C.W.cardSetUp(c, { pin: '1234', recoverable: true });
      c.tap();
      await C.W.cardAdd(c, { sats: 3, pin: '1234' });
      cards.push(c);
    }
    const kept = realStore(C);
    ok(Object.keys(kept).length === 20 && cards.slice(2).every((c) => kept[c.key] && kept[c.key].nonces.length === placed(c).length && kept[c.key].at > 0) && !kept[cards[0].key] && !kept[cards[1].key],
       'the store keeps twenty cards, as foxy.flashcard.checked does, and the oldest are the ones dropped', Object.keys(kept).length + ' cards');

    // at most 128 nonces a card: the newest kept
    const D = await funded({}, 5000);
    const card = newCard(D);
    await D.W.cardSetUp(card, { pin: '1234', recoverable: true });
    const junk = Array.from({ length: 126 }, (_, i) => crypto.createHash('sha256').update('junk ' + i).digest('hex'));
    D.storage.setItem('foxy.flashcard.real', JSON.stringify({ [card.key]: { at: Date.now(), nonces: junk } }));
    card.tap();
    await D.W.cardAdd(card, { sats: 300, pin: '1234' });
    const m = placed(card).length;
    const have = realOf(D, card);
    ok(m > 10 && have.length === 128 && have.slice(-m).join() === placed(card).map((p) => p.nonce).join() && have[0] === junk[m - 2],
       'at most a hundred and twenty-eight nonces a card: a card with 126 noted that is written ' + m + ' more keeps the newest 128, the oldest dropped', have.length + ' nonces');
    // and cut down to the pieces on the card at a read that checks it
    const stale = junk.slice(0, 20).concat(placed(card).map((p) => p.nonce).slice(0, 5));
    D.storage.setItem('foxy.flashcard.real', JSON.stringify({ [card.key]: { at: Date.now(), nonces: stale } }));
    const cut = await readAs(D, card, { mine: true });
    const left = realOf(D, card);
    ok(cut.real === 'ok' && left.length === m && placed(card).every((p) => left.indexOf(p.nonce) >= 0) && left.every((n) => placed(card).some((p) => p.nonce === n)),
       'a read that checks the card cuts its list down to the pieces on it: the ones noted that are gone are dropped, the ones that are on it and were not are asked for and noted', left.length + ' of ' + m);
  }
  {
    // a payment’s reads ask for no proof, and its pieces are proved before they are named, only those: a till that has never seen the card’s pieces
    // pays from it, writes its change, and its holder takes some off
    const owner = await funded({}, 9000);
    const till = await funded({ sharedMint: owner.mint, words: OTHER_WORDS }, 0);
    const card = newCard(owner);
    await owner.W.cardSetUp(card, { pin: '1234', recoverable: true });
    await binaryLoad(owner, card, 2000);
    card.tap();
    card.sent.length = 0;
    let log = logging(till);
    const spentNow = () => card.state.slots.filter((x) => x.status === 2).length;
    const paid = await till.W.cardPay(card, { sats: 1000, pin: '1234' });
    const named1 = spentNow();
    const told1 = said(log.done());
    const asks = [count(card, '1a')];
    card.tap();
    card.sent.length = 0;
    await tried(till.W.cardWrite(card, { change: true }));
    asks.push(count(card, '1a'));
    card.tap();
    card.sent.length = 0;
    log = logging(owner);
    await owner.W.cardWithdraw(card, { pin: '1234', sats: 100 });
    const told3 = said(log.done());
    asks.push(count(card, '1a'));
    /* (the tap that writes the card's own change asks GET_DLEQ for its new pieces, two to a command: their r is the card's proof that it wrote
     * them, review 2026-11-20 item 3) */
    ok(paid.sats === 1000 && told1.places === named1 && asks[0] === Math.ceil(named1 / 2) && asks[0] === told1.asks && asks[1] >= 1 && asks[1] <= 2 && asks[2] === told3.asks && asks[2] === Math.ceil((told3.places - told3.own) / 2) && told3.places > 0
       && told3.own > 0 && told3.own < told3.places,
       'a payment asks for the proofs of the places it names and no others, two to a command; the tap that writes its change asks only for its new pieces’ proofs, and a withdrawal for its own places but those its own phone put on the card (the till’s change is read)',
       asks.join(' ') + ' for ' + named1 + ' and ' + told3.places + ' places (' + told3.own + ' put on by the owner, not read)');
    ok(realOf(till, card).length === 2 && Object.keys(realStore(till)).length === 1,
       'and the till’s store holds only what it wrote itself: the two pieces of change it put back', realOf(till, card).length + ' nonces');
  }
  {
    // a card’s own pieces, written back as they came off it, are not made real by being written
    const H2 = await funded({}, 9000);
    const R2 = await funded({ sharedMint: H2.mint, words: OTHER_WORDS }, 0);
    const T = await funded({ sharedMint: H2.mint, words: THIRD }, 0);
    const { card } = await loaded(H2, 2000);
    const holds = card.balance();
    // the mint says no to the signatures: every piece the card signed is still good, and is owed back to it
    R2.fate = (m) => (/\/v1\/swap$/.test(String(m.url || '')) ? '400\n' + JSON.stringify({ code: 11000, detail: 'signature for P2PK does not verify' }) : null);
    card.tap();
    const refused = await R2.W.cardPay(card, { sats: 600, pin: '1234' }).then(() => null, (e) => e);
    R2.fate = null;
    const burned = card.state.slots.filter((x) => x.status === 2).map((x) => x.data.substr(24, 64));
    /* (2.3: the card never signs for a piece twice, and keeps the nonces it signed for on its paid list: the pieces of a payment the mint
     * refused cannot go back on it. Nothing is owed to the card for them; they are its holder's to take back after their date) */
    ok(refused && refused.card === 'putback' && refused.noPutBack === true && burned.length >= 1 && R2.W.cardOwed().length === 0,
       'a payment the mint refuses leaves nothing owed to the card: the pieces it signed cannot go back on it', refused && refused.message);
    const again = placed(card).filter((p) => burned.indexOf(p.nonce) >= 0);
    ok(again.length === 0 && burned.every((n) => realOf(R2, card).indexOf(n) < 0), 'none of them is on the card, and none is noted real here', again.length + ' pieces');
    const filed = (H2.W.cardsKnown()[card.key] || {}).pieces || {};
    ok(burned.every((n) => !!filed[n]), 'the phone that loaded them has each on its file of the card, for its take-back after their date');
    const loader = await readAs(H2, card, { mine: true });
    ok(loader.real === 'ok' && count(card, '1a') === 0, 'the phone that loaded the card had their nonces noted already, and says ok without asking', loader.real);
    await settle();
  }

  /* ---- 9: a piece nobody signed, among the pieces a payment would name --------------------------------------------------
   * The mint takes a swap whole or not at all. With a route, the pieces chosen for a payment are held to the mint's keys before the
   * card is asked to sign (08a-flashcard.js, `cardPayProve`): read with GET_DLEQ, two places to a command, those chosen and no others.
   * One that fails is put aside: never named, not counted in what the card can pay, and the set is chosen again from the rest. */
  {
    const H9 = await funded({}, 90000);
    const T9 = await funded({ sharedMint: H9.mint, words: THIRD }, 0);
    const sum = (list) => list.reduce((n, p) => n + p.amount, 0);
    const status = (card, i) => card.state.slots[i].status;
    // a card of 2,000 sats, and a piece of 2,048 put on it with a proof of made-up bytes and the date of the card's own pieces
    const mixed = async (sats) => {
      const { card } = await loaded(H9, sats || 2000);
      const made = await forge(H9, card, { amount: 2048, date: 'same', proof: crypto.randomBytes(96).toString('hex') });
      const fake = placed(card).filter((p) => p.nonce === made.nonce)[0];
      return { card, fake, real: placed(card).filter((p) => p.nonce !== made.nonce) };
    };

    // a till asked for more than the real pieces hold: refused as a card that holds too little, before the PIN, nothing signed
    {
      const { card, fake, real } = await mixed();
      const log = logging(T9);
      card.tap();
      card.sent.length = 0;
      const no = await T9.W.cardPay(card, { sats: 2500, pin: '1234' }).then(() => null, (e) => e);
      const lines = log.done();
      ok(no && no.card === 'not-enough' && no.balance === 2000 && no.fake === 1 && no.fakeAmount === 2048 && no.key === card.key && /holds 2,?000 sats/.test(no.message),
         'a till asked for 2,500 of a card whose real pieces hold 2,000 beside a piece nobody signed: not enough, said as the 2,000 it holds', no && (no.card + ': ' + no.message));
      ok(count(card, '1a') >= 1 && count(card, '40') === 0 && !card.sent.some((a) => /^b02202/.test(a)) && count(card, '24') === 0 && real.every((p) => status(card, p.i) === 1) && status(card, fake.i) === 1,
         'the chosen pieces’ proofs were read, and the card was sent no PIN, no BEGIN and no SIGN: every real piece is unspent on it', card.sent.map((a) => a.slice(2, 4)).join(' '));
      ok(lines.some((l) => /its pieces proved before they are named: \d+ of \d+ proven, 0 with no proof, 0 with no keys here, 1 that fail, in \d+ ms \(\d+ more command\(s\) to the card\)$/.test(l)) && !lines.some((l) => /[0-9a-f]{40}/.test(l)),
         'one line in the log says how many were proven and how many fail, with no nonce or point in it', lines.filter((l) => /proved before/.test(l)).join(' | '));
      // what the card holds is the holder's still: the same till takes 1,500 of it now
      card.tap();
      card.sent.length = 0;
      const paid = await T9.W.cardPay(card, { sats: 1500, pin: '1234' }).then((r) => r, (e) => e);
      ok(paid.sats === 1500 && (await T9.W.balanceSats()) >= 1500 && status(card, fake.i) === 1 && H9.mint.spentSecrets.every((sec) => sec.indexOf(fake.nonce) < 0),
         'and pays 1,500 from the real pieces: the piece nobody signed is still on the card, never named to the mint', JSON.stringify({ paid: paid.sats, fake: paid.fake || 0, refused: paid.card }));
    }

    // a set that would have named it, paid from the rest where the rest covers it
    {
      const { card, fake, real } = await mixed(4000);
      card.tap();
      card.sent.length = 0;
      const before = await T9.W.balanceSats();
      const log = logging(T9);
      const paid = await T9.W.cardPay(card, { sats: 3000, pin: '1234' }).then((r) => r, (e) => e);
      const told = said(log.done());
      const named = real.filter((p) => status(card, p.i) === 2);
      ok(paid.sats === 3000 && paid.fake === 1 && paid.fakeAmount === 2048 && (await T9.W.balanceSats()) - before === 3000 && status(card, fake.i) === 1 && sum(named) >= 3000,
         'a payment of 3,000 whose first choice named the piece nobody signed is paid from the real pieces, and says one was put aside', JSON.stringify({ fake: paid.fake, named: sum(named) }));
      ok(count(card, '1a') === told.asks && told.asks === Math.ceil((told.places - 2) / 2) + 1 && told.places <= placed(card).length + named.length,
         'its proofs read two places to a command, the first choice’s and then only the places of the second not read already', count(card, '1a') + ' for ' + told.places + ' places');
    }

    // the holder's own taking-off, all of it: everything real comes off, and the piece nobody signed stays where it is, unnamed
    {
      const { card, fake } = await mixed();
      const was = await H9.W.balanceSats();
      card.tap();
      card.sent.length = 0;
      const log = logging(H9);
      const got = await H9.W.cardWithdraw(card, { pin: '1234' }).then((r) => r, (e) => e);
      const told = said(log.done());
      ok(got.amount === 2000 && got.fake === 1 && (await H9.W.balanceSats()) - was === 2000 && placed(card).length === 1 && placed(card)[0].i === fake.i,
         'WITHDRAW ALL takes the 2,000 real sats off into this phone, and leaves the one piece that does not prove on the card', JSON.stringify({ amount: got.amount, left: placed(card).length }));
      /* (the pieces this phone loaded itself are on its record and not read, `cardLoadedHas`; the piece put on by hand is not, and is read
       * and fails) */
      ok(told.places === placed(card).length + card.state.slots.filter((x) => x.status === 2).length && told.own === told.places - 1 && count(card, '1a') === 1,
         'every piece it was about to name had its proof read first but those this phone put on the card itself: the one put on by hand, in one command', count(card, '1a') + ' for ' + told.places + ' places, ' + told.own + ' this phone’s own');
      // the card as the taking-off leaves it, on its own screen: the piece is on it still, with the proof that failed, and the line says so
      const after = got.card;
      ok(!!after && after.balance === 2048 && after.pieces.length === 1 && !!after.pieces[0].dleq && (await H9.W.cardRealCheck(after)) === 'fake',
         'the card as it is left holds that piece, with the proof read for it: checked as a read is, it is false', JSON.stringify({ balance: after && after.balance }));
      const app = appOn(H9);
      app.setState({ fc: null, screen: 'flashcard' });
      app.fcShow(after);
      await until('the pieces left on the card to be checked', () => !!app.state.fc && app.state.fc.real !== 'asking');
      const words = app.fcVerifiedWords(app.state.fc);
      ok(app.state.fc.real === 'fake' && words[0] === 'Not Verified' && words[1] === '#FF5C5C', 'and its screen says Not Verified in red, as a read that finds such a piece does', words.join(' '));
    }

    // the holder's own taking-off of part of it
    {
      const { card, fake, real } = await mixed();
      const was = await H9.W.balanceSats();
      card.tap();
      const got = await H9.W.cardWithdraw(card, { pin: '1234', sats: 2010 }).then((r) => r, (e) => e);
      ok(got && got.card === 'not-enough' && got.fake === 1 && real.every((p) => status(card, p.i) === 1) && status(card, fake.i) === 1 && (await H9.W.balanceSats()) === was,
         'a withdrawal of more than the real pieces hold is refused before anything is signed, and every real piece stays', got && (got.card + ': ' + got.message));
      card.tap();
      const part = await H9.W.cardWithdraw(card, { pin: '1234', sats: 1900 }).then((r) => r, (e) => e);
      ok(part.amount === 1900 && (await H9.W.balanceSats()) - was === 1900 && status(card, fake.i) === 1,
         'and one the real pieces cover comes off them', JSON.stringify({ amount: part.amount, fake: part.fake || 0 }));
    }

    // SEND from a card: paid out of this phone, the same
    {
      const { card, fake, real } = await mixed();
      card.tap();
      const no = await H9.W.cardPay(card, { sats: 2500, pin: '1234', holdFor: true, only: card.key }).then(() => null, (e) => e);
      ok(no && no.card === 'not-enough' && no.fake === 1 && real.every((p) => status(card, p.i) === 1),
         'SEND from the card, for more than its real pieces hold: refused before anything is signed', no && no.card);
      // the card's own screen, up as the refusal comes: the line under its title says what a read that found the piece says
      const app = appOn(H9);
      card.tap();
      const seen = await H9.W.cardLook(card, { mine: true });
      app.setState({ fc: null, screen: 'flashcard' });
      app.fcShow(seen);
      await until('the card’s screen to settle', () => !!app.state.fc && app.state.fc.real !== 'asking');
      const was = app.state.fc.real;
      app.fcFakeSeen(Object.assign({}, no, { key: 'another card' }));
      const other = app.state.fc.real;
      // the same refusal, through the screen's own tap
      H9.nfc = card;
      const again = await app.fcTap({ flow: 'pay' }, (link) => H9.W.cardPay(link, { sats: 2500, pin: '1234', holdFor: true, only: card.key })).then(() => null, (e) => e);
      H9.nfc = null;
      const words = app.fcVerifiedWords(app.state.fc);
      ok(was !== 'fake' && other === was && again && again.card === 'not-enough' && app.state.fc.real === 'fake' && words[0] === 'Not Verified' && words[1] === '#FF5C5C',
         'a refusal that put a piece aside turns that card’s screen to Not Verified in red, and another card’s screen is left as it was', was + ' > ' + app.state.fc.real);
      card.tap();
      const r = await H9.W.cardPay(card, { sats: 1200, pin: '1234', holdFor: true, only: card.key }).then((x) => x, (e) => e);
      ok(r.sats === 1200 && !!r.held && r.heldAmount >= 1200 && status(card, fake.i) === 1,
         'and SEND for what they cover holds 1,200 for the payment, the piece nobody signed still on the card', JSON.stringify({ held: r.heldAmount, fake: r.fake || 0 }));
      try { H9.W.cardOutBack(r.held); } catch (e) { /* the held pieces go back to this phone's pile */ }
    }

    // pieces that prove are named as they always were: one GET_DLEQ for a set of one or two
    {
      const { card } = await loaded(H9, 2000);
      card.tap();
      card.sent.length = 0;
      const one = await T9.W.cardPay(card, { sats: 1024, pin: '1234' });
      const named = card.state.slots.filter((x) => x.status === 2).length;
      ok(one.sats === 1024 && !one.fake && count(card, '1a') === Math.ceil(named / 2), 'an honest card: one GET_DLEQ for every two places named, and nothing put aside', count(card, '1a') + ' for ' + named);
      /* pieces put on by a build that sends no proofs: asked for, `00` for each, and never named (the keeper's rule of 2026-11-13: a
       * piece this phone could not check is not named; red team 2026-11-19, a made-up piece with no proof burned the real ones) */
      const plain = await loaded(H9, 300, undefined, true);
      const keptPlain = placed(plain.card);
      plain.card.tap();
      plain.card.sent.length = 0;
      const log = logging(T9);
      const pPlain = await T9.W.cardPay(plain.card, { sats: 100, pin: '1234' }).then((r) => r, (e) => e);
      const told = said(log.done());
      ok(pPlain.card === 'unproved' && pPlain.message === 'This card\u2019s money can\u2019t be checked, so nothing was taken.' && !pPlain.retry && told.places > 0 && count(plain.card, '1a') === told.asks
         && ['23', '24', '20'].every((ins) => count(plain.card, ins) === 0) && keptPlain.every((p) => plain.card.state.slots[p.i].status === 1),
         'a card whose pieces were put on with no proof is not paid from: they are never named, nothing is signed, and with no checked money left no retry is suggested', JSON.stringify({ paid: pPlain.sats, refused: pPlain.card, msg: pPlain.message, places: told.places }));
    }

    /* After the mint changes its keys: a piece put on under the old keyset's name and signed with the new keys, its proof the new key's
     * (a melt's change labelled with the wrong keyset). Held to the keys of the keyset it names, it does not prove, and is put aside. */
    {
      const { card } = await loaded(H9, 2000);
      const CT = H9.window.CashuTS;
      const oldShort = placed(card).length ? card.state.slots.filter((x) => x.status === 1)[0].data.substr(0, 16) : '';
      const newId = H9.mint.rotate();
      const pairs = CT.createNewMintKeys(16, H9.window.Uint8Array.from(Buffer.alloc(64, (7 + 50 + 1) % 256)), { versionByte: 0 });
      ok(pairs.keysetId === newId, 'the test has the new keyset’s keys', newId);
      const amount = 2048;
      const priv = pairs.privKeys[String(amount)];
      const K = pairs.pubKeys[String(amount)];
      const nonce = crypto.randomBytes(32).toString('hex');
      const first = card.state.slots.filter((x) => x.status === 1)[0].data;
      const date = parseInt(first.substr(154, 8), 16);
      // the secret the card writes for the piece, which is what the mint signs
      card.tap();
      const look = await H9.W.cardLook(card, { mine: true });
      // (2.3: under the card's keys for the piece's date)
      const sec = H9.W.cardSecret(nonce, card.groupKeys(date).P, date, card.groupKeys(date).R, look.info.format);
      const r = CT.blindMessage(new TextEncoder().encode(sec));
      const C_ = CT.createBlindSignature(r.B_, priv, newId).C_;
      const d = CT.createDLEQProof(r.B_, priv);
      const Cp = CT.unblindSignature(C_, r.r, CT.pointFromHex(typeof K === 'string' ? K : Buffer.from(K).toString('hex')));
      const hex32 = (n) => (typeof n === 'bigint' ? n.toString(16) : Buffer.from(n).toString('hex')).padStart(64, '0');
      await forge(H9, card, { amount, nonce, date: 'same', keyset: oldShort, C: Cp.toHex(true), proof: hex32(d.e) + hex32(d.s) + hex32(r.r) });
      const relabelled = placed(card).filter((p) => p.nonce === nonce)[0];
      ok(!!relabelled && relabelled.amount === 2048, 'the piece is on the card under the old keyset’s name');
      // a till that comes to the mint after the change of keys, and has the old keyset's keys only once it asks for them
      const T10 = await funded({ sharedMint: H9.mint, words: OTHER_WORDS }, 0);
      const log = logging(T10);
      /* (asked before the tap, as the sheet that leads to it asks them, `cardKeysAhead`: a card is never held for the mint's keys, backlog
       * 501, build 30) */
      T10.heldMint.length = 0;
      const ahead = await (T10.W.cardKeysAhead ? T10.W.cardKeysAhead() : 0);
      ok(ahead >= 1, 'the keys of the keyset the mint retired are asked for before the tap', String(ahead));
      card.tap();
      const no = await T10.W.cardPay(card, { sats: 2500, pin: '1234' }).then(() => null, (e) => e);
      const lines = log.done();
      ok(lines.some((l) => /proved before they are named: \d+ of \d+ proven, 0 with no proof, 0 with no keys here, 1 that fail/.test(l)),
         'the old keyset’s keys are asked for before the pieces are checked', lines.filter((l) => /proved before/.test(l)).join(' | '));
      ok(!T10.heldMint.some((x) => /^\/v1\/keys/.test(x)), 'and never while the card is held', T10.heldMint.join(' '));
      ok(no && no.card === 'not-enough' && no.fake === 1 && status(card, relabelled.i) === 1 && placed(card).length === look.pieces.length + 1,
         'a payment that would have named it beside the real pieces is refused before anything is signed: it is held to the old keyset’s keys and fails', no && (no.card + ' ' + no.fake));
      card.tap();
      const paid = await T10.W.cardPay(card, { sats: 1000, pin: '1234' }).then((r) => r, (e) => e);
      ok(paid.sats === 1000 && status(card, relabelled.i) === 1, 'and the real pieces still pay', JSON.stringify({ fake: paid.fake || 0 }));
    }
    await settle();
  }

  /* ---- 9b: pieces whose keys are not had in time, among the pieces a payment would name -----------------------------------
   * (build 30, backlog 501: never while the card is held. `cardPayKeysLater` asks them once it is let go, and `cardKeysAhead` before the
   * tap, as the sheet that leads to it opens: CARD_KEYS_AHEAD_MOST keysets, each once in CARD_KEYS_AHEAD_EVERY_MS, `cardKeysAheadAt`.)
   * After the mint changes its keys, a phone that has not loaded the older keyset's keys asks for them before it checks the pieces of
   * it (`cardPayProve`, `cardPayKeys`): twice at the most, within CARD_PAY_KEYS_MS. A piece with a proof that cannot be checked is never
   * named, nor are the others of its keyset not read yet. The set is chosen again without them; where none pays, the tap is refused
   * as a mint that does not answer is, with TRY AGAIN, before the PIN, and the card is asked for nothing but reads. */
  {
    const HB = await funded({}, 90000);
    // a till of its own for each case, each with its own words: two tills of one seed would make the same outputs at one mint
    const TILLS = ['jelly better achieve collect unaware mountain thought cargo oxygen act hood bridge',
      'ozone drill grab fiber curtain grace pudding thank cruise elder eight picnic',
      'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong',
      'vessel ladder alter error federal sibling chat ability sun glass valve picture',
      'letter advice cage absurd amount doctor acoustic avoid letter advice cage above',
      'scheme spot photo card baby mountain device kick cradle pact join borrow',
      'hamster diagram private dutch cause delay private meat slide toddler razor book'];
    const till = () => funded({ sharedMint: HB.mint, words: TILLS.shift() }, 0);
    const status = (card, i) => card.state.slots[i].status;
    // nothing but reads: no PIN, no BEGIN, no signature of either kind, no load
    // (a BEGIN with P1 = 3 only asks the card the keys of a date, and pays nothing: keys per load, 2.3)
    const onlyReads = (card) => ['40', '23', '24', '20', '30', '31'].every((ins) => count(card, ins) === 0) && !card.sent.some((a) => /^b02202/.test(a));
    const untouched = (card, list) => list.every((p) => status(card, p.i) === 1);
    const atMint = (nonce) => HB.mint.spentSecrets.some((sec) => sec.indexOf(nonce) >= 0);
    // a card of 2,000 sats, and a piece of 2,048 put on it beside them with a proof of made-up bytes and the same date
    const poisoned = async (sats) => {
      const { card } = await loaded(HB, sats || 2000);
      const made = await forge(HB, card, { amount: 2048, date: 'same', proof: crypto.randomBytes(96).toString('hex') });
      return { card, fake: placed(card).filter((p) => p.nonce === made.nonce)[0], real: placed(card).filter((p) => p.nonce !== made.nonce) };
    };
    // the keys of one keyset, asked for at a phone's mint, answered as `how` says: 'fail' every time, 'once' failing the first time only
    const keysAnswer = (ctx, id, how) => {
      const asked = { n: 0 };
      ctx.fate = (m) => {
        if (new URL(m.url).pathname !== '/v1/keys/' + id) return null;
        asked.n += 1;
        return (how === 'fail' || (how === 'once' && asked.n === 1)) ? '503\n{"detail":"busy"}' : null;
      };
      return asked;
    };
    // the keys of one keyset hidden from a phone that has them, and its asks for them answered as `how` says: 'fail', or 'never'
    const keysHidden = (ctx, id, how) => {
      const CT = ctx.window.CashuTS;
      let P = null;
      Object.keys(CT).forEach((k) => { const f = CT[k]; if (typeof f === 'function' && f.prototype && Object.getOwnPropertyDescriptor(f.prototype, 'keyChain')) P = f.prototype; });
      const chain = Object.getOwnPropertyDescriptor(P, 'keyChain');
      const ensure = P.ensureOperableKeysets;
      // (`held`: those asked while a call of the wallet held a card's link, which build 30 never does, backlog 501)
      const asked = { n: 0, held: 0 };
      Object.defineProperty(P, 'keyChain', { configurable: true, get() {
        const real = this._keyChain;
        if (!real) return real;
        return new Proxy(real, { get: (t, k) => k === 'getKeyset'
          ? (kid) => { const ks = t.getKeyset(kid); return (ks && kid === id) ? new Proxy(ks, { get: (kt, kk) => (kk === 'hasKeys' ? false : kt[kk]) }) : ks; }
          : (typeof t[k] === 'function' ? t[k].bind(t) : t[k]) });
      } });
      P.ensureOperableKeysets = function (ids) {
        if ((ids || []).indexOf(id) < 0) return ensure.apply(this, arguments);
        asked.n += 1;
        try { if (ctx.W._cardLinksHeld && ctx.W._cardLinksHeld() > 0) asked.held += 1; } catch (e) {}
        return how === 'never' ? new Promise(() => {}) : Promise.reject(new Error('no route'));
      };
      asked.done = () => { Object.defineProperty(P, 'keyChain', chain); P.ensureOperableKeysets = ensure; };
      return asked;
    };

    // the cards, every piece under the keyset of now; then the mint changes its keys
    const oldId = HB.mint.keysetId();
    const A = await poisoned();
    const B = await poisoned();
    const C = await poisoned();
    const D = await poisoned();
    const E = await poisoned();
    const F = await poisoned();
    const G = await poisoned();
    const K = await poisoned();
    const M = await poisoned();
    const N = await poisoned();
    const L = await loaded(HB, 2000);
    const plain = await loaded(HB, 600, undefined, true);
    HB.mint.rotate();
    ok(HB.mint.keysetId() !== oldId, 'the mint has changed its keys', oldId + ' > ' + HB.mint.keysetId());

    // a till that has not loaded the older keys, and cannot get them: refused as the mint not answering, the card asked for reads alone
    {
      const T = await till();
      const asked = keysAnswer(T, oldId, 'fail');
      const log = logging(T);
      A.card.tap();
      A.card.sent.length = 0;
      T.heldMint.length = 0;
      const began = Date.now();
      const no = await T.W.cardPay(A.card, { sats: 3000, pin: '1234' }).then(() => null, (e) => e);
      const tookA = Date.now() - began;
      await settle();
      const lines = log.done();
      ok(no && no.card === 'no-route' && no.keys > 0 && !no.fake && /Try again/.test(no.message),
         'a payment whose pieces cannot be checked, the older keys not had, is refused as a mint that does not answer, with try again', no && (no.card + ': ' + no.message));
      ok(onlyReads(A.card) && count(A.card, '1a') >= 1 && untouched(A.card, A.real) && status(A.card, A.fake.i) === 1 && !atMint(A.fake.nonce),
         'and the card was asked for its proofs alone: no PIN, no BEGIN, no signature, every piece still unspent on it', A.card.sent.map((a) => a.slice(2, 4)).join(' '));
      /* (build 30, backlog 501: the card is never held for the mint's keys, which were asked for up to four seconds in the tap; they are
       * asked once it is let go, twice where the first ask fails) */
      ok(asked.n === 2 && !T.heldMint.some((x) => /^\/v1\/keys/.test(x)) && tookA < 3500,
         'the older keys were asked for once the card was let go, twice (the second once the first failed), never while it was held', JSON.stringify({ asked: asked.n, held: T.heldMint, ms: tookA }));
      ok(lines.some((l) => /proved before they are named: 0 of \d+ proven, 0 with no proof, [1-9]\d* with no keys here, 0 that fail/.test(l)) && !lines.some((l) => /[0-9a-f]{40}/.test(l)),
         'the log says the pieces could not be checked, with no nonce or point in it', lines.filter((l) => /proved before|cannot be checked here/.test(l)).join(' | '));
      // the till's screen: the card for a mint that does not answer, with TRY AGAIN, which takes the payment up again
      const app = appOn(T);
      let again = 0;
      app.fcFailed(no, { paying: true, taken: true, again: () => { again += 1; } });
      const said0 = shown(app);
      ok(!!said0 && said0.title === 'NOT PAID' && said0.reason === 'The mint could not be reached. Nothing was taken.' && said0.has('TRY AGAIN'),
         'the till says NOT PAID, the mint could not be reached and nothing was taken, with TRY AGAIN', said0 && said0.all);
      said0.press('TRY AGAIN');
      ok(again === 1, 'and TRY AGAIN takes the payment up again', String(again));
      // SEND from the card, paid out of the holder's phone, its older keys hidden: the same
      const hid = keysHidden(HB, oldId, 'fail');
      A.card.tap();
      A.card.sent.length = 0;
      const send = await HB.W.cardPay(A.card, { sats: 1200, pin: '1234', holdFor: true, only: A.card.key }).then(() => null, (e) => e).finally(() => hid.done());
      ok(send && send.card === 'no-route' && send.keys > 0 && onlyReads(A.card) && untouched(A.card, A.real) && hid.held === 0,
         'SEND from the card, its keys not had: refused the same way, nothing signed, nothing asked of the mint while it was held', send && (send.card + ' ' + hid.held));
      await settle();
      // once the keys come (TRY AGAIN's sheet asks them before the tap, `cardKeysAhead`), the piece nobody signed is caught and put aside, and the real pieces pay what they cover
      T.fate = null;
      await (T.W.cardKeysAhead ? T.W.cardKeysAhead() : 0);
      A.card.tap();
      const short = await T.W.cardPay(A.card, { sats: 3000, pin: '1234' }).then(() => null, (e) => e);
      ok(short && short.card === 'not-enough' && short.fake === 1 && untouched(A.card, A.real) && status(A.card, A.fake.i) === 1,
         'with the keys at hand the same 3,000 is refused as not enough, the piece nobody signed put aside, nothing signed', short && (short.card + ' ' + short.fake));
      A.card.tap();
      const paid = await T.W.cardPay(A.card, { sats: 1500, pin: '1234' }).then((r) => r, (e) => e);
      ok(paid.sats === 1500 && status(A.card, A.fake.i) === 1 && !atMint(A.fake.nonce) && (await T.W.balanceSats()) >= 1500
         && A.real.filter((p) => status(A.card, p.i) === 2).every((p) => atMint(p.nonce)),
         'and 1,500 is paid from the real pieces: every one the card signed for is spent at the mint', JSON.stringify({ paid: paid.sats, refused: paid.card }));
    }

    // the first ask for the older keys fails and the second brings them: checked, put aside, paid from the rest
    {
      const T = await till();
      const asked = keysAnswer(T, oldId, 'once');
      // (asked before the tap, as its sheet asks them: `cardKeysAhead`)
      await (T.W.cardKeysAhead ? T.W.cardKeysAhead() : 0);
      T.heldMint.length = 0;
      B.card.tap();
      const no = await T.W.cardPay(B.card, { sats: 3000, pin: '1234' }).then(() => null, (e) => e);
      ok(no && no.card === 'not-enough' && no.fake === 1 && asked.n === 2 && untouched(B.card, B.real) && status(B.card, B.fake.i) === 1 && !atMint(B.fake.nonce)
         && !T.heldMint.some((x) => /^\/v1\/keys/.test(x)),
         'a first ask for the keys that fails is asked again within the time, before the tap, and the piece nobody signed is caught before anything is signed', JSON.stringify({ refused: no && no.card, fake: no && no.fake, asked: asked.n, held: T.heldMint }));
      B.card.tap();
      const paid = await T.W.cardPay(B.card, { sats: 1500, pin: '1234' }).then((r) => r, (e) => e);
      T.fate = null;
      ok(paid.sats === 1500 && B.real.filter((p) => status(B.card, p.i) === 2).every((p) => atMint(p.nonce)),
         'and the real pieces pay 1,500: every one the card signed for is spent at the mint too', JSON.stringify({ paid: paid.sats, refused: paid.card }));
    }

    /* Review of b30/speed5, L4: a tap made while the keys asked before it (`cardKeysAhead`, as the sheet opens) are still on their way
     * waits for them, a second at most (`cardKeysAheadWait`, CARD_KEYS_AHEAD_WAIT_MS), rather than be refused with "try again" a moment
     * before they come; one that does not come in that second is refused as before, the card held about a second longer and no more.
     * Nothing is asked of the mint while the card is held. */
    {
      const T = await till();
      T.late = (m) => (new URL(m.url).pathname === '/v1/keys/' + oldId ? 400 : 0);
      T.heldMint.length = 0;
      const ahead = T.W.cardKeysAhead();
      // (the ask leaves as the sheet opens, a moment before the card is held; its answer comes 400 ms later, after the tap began)
      await new Promise((r) => setTimeout(r, 50));
      M.card.tap();
      const began = Date.now();
      const no = await T.W.cardPay(M.card, { sats: 3000, pin: '1234' }).then(() => null, (e) => e);
      const took = Date.now() - began;
      await ahead;
      T.late = null;
      ok(no && no.card === 'not-enough' && no.fake === 1 && untouched(M.card, M.real) && status(M.card, M.fake.i) === 1 && !atMint(M.fake.nonce)
         && !T.heldMint.some((x) => /^\/v1\/keys/.test(x)),
         'L4: a tap made before the keys asked ahead have come waits for them: the pieces are checked, and the piece nobody signed is caught, not refused with try again',
         JSON.stringify({ refused: no && no.card, fake: no && no.fake, ms: took, held: T.heldMint }));
    }
    {
      const T = await till();
      T.late = (m) => (new URL(m.url).pathname === '/v1/keys/' + oldId ? 3000 : 0);
      const ahead = T.W.cardKeysAhead();
      await new Promise((r) => setTimeout(r, 50));
      N.card.tap();
      N.card.sent.length = 0;
      const began = Date.now();
      const no = await T.W.cardPay(N.card, { sats: 3000, pin: '1234' }).then(() => null, (e) => e);
      const took = Date.now() - began;
      await ahead;
      T.late = null;
      ok(no && no.card === 'no-route' && /Try again/.test(no.message) && onlyReads(N.card) && untouched(N.card, N.real) && took < 2500,
         'L4: keys asked ahead that do not come within a second: refused with try again as before, the card held no more than about a second longer',
         JSON.stringify({ refused: no && no.card, ms: took }));
    }

    // keys that never answer: waited for the whole time and no longer, asked once, and refused the same way
    {
      const T = await till();
      const hid = keysHidden(T, oldId, 'never');
      E.card.tap();
      E.card.sent.length = 0;
      const began = Date.now();
      const no = await T.W.cardPay(E.card, { sats: 3000, pin: '1234' }).then(() => null, (e) => e).finally(() => hid.done());
      const took = Date.now() - began;
      // (build 30, backlog 501: no longer waited for four seconds with the card held; refused at once, the keys asked once it is let go)
      ok(no && no.card === 'no-route' && no.keys > 0 && hid.n <= 1 && hid.held === 0 && took < 3500 && onlyReads(E.card) && untouched(E.card, E.real),
         'keys that do not come are not waited for with the card held: the tap is refused at once with nothing signed, and the keys asked once it is let go', JSON.stringify({ refused: no && no.card, asked: hid.n, ms: took }));
    }

    // a card with pieces under the newer keys too: the payment the newer pieces cover is paid from them, and nothing older is named
    {
      C.card.tap();
      const seen = await HB.W.cardLook(C.card, { mine: true, short: true });
      await HB.W.cardPrepare(seen, 1000);
      C.card.tap();
      await HB.W.cardWrite(C.card, { pin: '1234' });
      const newer = placed(C.card).filter((p) => !C.real.some((q) => q.nonce === p.nonce) && p.nonce !== C.fake.nonce);
      ok(newer.length > 0 && newer.reduce((n, p) => n + p.amount, 0) === 1000, 'the card holds 1,000 more under the newer keys', String(newer.length));
      const T = await till();
      const asked = keysAnswer(T, oldId, 'fail');
      const log = logging(T);
      C.card.tap();
      const paid = await T.W.cardPay(C.card, { sats: 600, pin: '1234' }).then((r) => r, (e) => e);
      await settle();
      const lines = log.done();
      const told = said(lines);
      const rounds = lines.filter((l) => /proved before they are named/.test(l));
      ok(paid.sats === 600 && !paid.fake && untouched(C.card, C.real) && status(C.card, C.fake.i) === 1,
         'a payment of 600 is paid from the newer pieces, and no piece under the older keys is named', JSON.stringify({ paid: paid.sats, refused: paid.card, asked: asked.n, places: told.places, asks: told.asks }));
      ok(rounds.length === 2 && /[1-9]\d* with no keys here/.test(rounds[0]) && / 0 with no keys here, 0 that fail/.test(rounds[1]) && asked.n === 2,
         'its first choice held pieces under the older keys, which could not be checked, and the second none: the keys asked for once, after the tap', rounds.join(' | '));
      C.card.tap();
      C.card.sent.length = 0;
      const no = await T.W.cardPay(C.card, { sats: 1500, pin: '1234' }).then(() => null, (e) => e);
      T.fate = null;
      ok(no && no.card === 'no-route' && no.keys > 0 && onlyReads(C.card) && untouched(C.card, C.real),
         'and one only the older pieces could make up is refused with try again, nothing signed', no && no.card);
      /* A card whose piece nobody signed is under the newer keys, beside real pieces under both: 3,500 is more than its real pieces
       * hold with those that could not be checked, and is refused as not enough, said with them in what it holds */
      L.card.tap();
      const seenL = await HB.W.cardLook(L.card, { mine: true, short: true });
      await HB.W.cardPrepare(seenL, 1000);
      L.card.tap();
      await HB.W.cardWrite(L.card, { pin: '1234' });
      const realL = placed(L.card);
      await forge(HB, L.card, { amount: 2048, date: 'same', keyset: HB.mint.keysetId().slice(0, 16), proof: crypto.randomBytes(96).toString('hex') });
      keysAnswer(T, oldId, 'fail');
      L.card.tap();
      L.card.sent.length = 0;
      const short = await T.W.cardPay(L.card, { sats: 3500, pin: '1234' }).then(() => null, (e) => e);
      T.fate = null;
      ok(short && short.card === 'not-enough' && short.balance === 3000 && short.fake === 1 && onlyReads(L.card) && untouched(L.card, realL),
         'a payment more than the real pieces hold with those that could not be checked is refused as not enough, saying 3,000', short && (short.card + ' ' + short.balance + ' ' + short.fake));
    }

    // the holder's own taking-off, all of it, the older keys hidden: refused, nothing left behind unsaid; then all the real money comes off
    {
      const hid = keysHidden(HB, oldId, 'fail');
      const was = await HB.W.balanceSats();
      D.card.tap();
      D.card.sent.length = 0;
      const no = await HB.W.cardWithdraw(D.card, { pin: '1234' }).then(() => null, (e) => e).finally(() => hid.done());
      ok(no && no.card === 'no-route' && no.keys > 0 && onlyReads(D.card) && untouched(D.card, D.real) && (await HB.W.balanceSats()) === was,
         'WITHDRAW ALL with the keys not had is refused with try again, and nothing comes off', no && no.card);
      D.card.tap();
      const got = await HB.W.cardWithdraw(D.card, { pin: '1234' }).then((r) => r, (e) => e);
      ok(got.amount === 2000 && got.fake === 1 && (await HB.W.balanceSats()) - was === 2000 && placed(D.card).length === 1 && placed(D.card)[0].i === D.fake.i,
         'and with them it takes the 2,000 real sats off, leaving the piece nobody signed', JSON.stringify({ amount: got.amount, fake: got.fake }));
      // a part of it, the keys not had: refused the same way
      const hid2 = keysHidden(HB, oldId, 'fail');
      F.card.tap();
      F.card.sent.length = 0;
      const part = await HB.W.cardWithdraw(F.card, { pin: '1234', sats: 500 }).then(() => null, (e) => e).finally(() => hid2.done());
      ok(part && part.card === 'no-route' && onlyReads(F.card) && untouched(F.card, F.real), 'a withdrawal of part of it is refused the same way', part && part.card);
      /* A part the newer pieces cover comes off them, and the card as the taking-off leaves it, and as this phone writes it down, still
       * holds what could not be checked */
      G.card.tap();
      const seenG = await HB.W.cardLook(G.card, { mine: true, short: true });
      await HB.W.cardPrepare(seenG, 1000);
      G.card.tap();
      await HB.W.cardWrite(G.card, { pin: '1234' });
      const before = await HB.W.balanceSats();
      const hid3 = keysHidden(HB, oldId, 'fail');
      G.card.tap();
      const logG = logging(HB);
      const gotG = await HB.W.cardWithdraw(G.card, { pin: '1234', sats: 300 }).then((r) => r, (e) => e).finally(() => hid3.done());
      const linesG = logG.done();
      const onCard = placed(G.card).reduce((n, p) => n + p.amount, 0);
      const file = JSON.parse(HB.storage.getItem('foxy.flashcard.cards') || '{}')[G.card.key] || { pieces: {} };
      const olderOnFile = G.real.concat([G.fake]).filter((p) => file.pieces[p.nonce] && !file.pieces[p.nonce].gone).length;
      ok(gotG.amount === 300 && (await HB.W.balanceSats()) - before === 300 && untouched(G.card, G.real) && status(G.card, G.fake.i) === 1
         && linesG.some((l) => /[1-9]\d* with no keys here/.test(l)),
         'a withdrawal of 300 the newer pieces cover comes off them, nothing under the older keys named', JSON.stringify({ amount: gotG.amount }));
      ok(!!gotG.card && gotG.card.balance === onCard && gotG.card.pieces.length === placed(G.card).length,
         'and the card as it is left is shown holding every piece on it, those that could not be checked too', JSON.stringify({ shown: gotG.card && gotG.card.balance, on: onCard }));
      ok(olderOnFile === G.real.length + 1, 'and this phone’s file of what is on its card still has them on it, none marked gone', olderOnFile + ' of ' + (G.real.length + 1));
      // all of a card with pieces under the newer keys too: nothing comes off, not even the newer pieces
      K.card.tap();
      const seenK = await HB.W.cardLook(K.card, { mine: true, short: true });
      await HB.W.cardPrepare(seenK, 1000);
      K.card.tap();
      await HB.W.cardWrite(K.card, { pin: '1234' });
      const keptK = placed(K.card);
      const wasK = await HB.W.balanceSats();
      const hid4 = keysHidden(HB, oldId, 'fail');
      K.card.tap();
      K.card.sent.length = 0;
      const allK = await HB.W.cardWithdraw(K.card, { pin: '1234' }).then(() => null, (e) => e).finally(() => hid4.done());
      ok(allK && allK.card === 'no-route' && onlyReads(K.card) && untouched(K.card, keptK) && (await HB.W.balanceSats()) === wasK,
         'WITHDRAW ALL of a card that holds newer pieces beside the older ones is refused too: none of it comes off', allK && allK.card);
    }

    // pieces put on with no proof are never named: nothing to check them by, so the tap is refused "try again" and nothing is signed
    {
      const T = await till();
      const asked = keysAnswer(T, oldId, 'fail');
      const log = logging(T);
      plain.card.tap();
      plain.card.sent.length = 0;
      const no = await T.W.cardPay(plain.card, { sats: 100, pin: '1234' }).then(() => null, (e) => e);
      const lines = log.done();
      ok(no && no.card === 'unproved' && ['23', '24', '20'].every((ins) => count(plain.card, ins) === 0) && !plain.card.sent.some((x) => /^b02202/.test(x)) && placed(plain.card).length > 0
         && lines.some((l) => /proved before they are named: 0 of \d+ proven, [1-9]\d* with no proof, 0 with no keys here, 0 that fail/.test(l)),
         'a card whose pieces have no proof is refused by the check: none of them is named', lines.filter((l) => /proved before/.test(l)).join(' | '));
      T.fate = null;
      plain.card.tap();
      const paid = await T.W.cardPay(plain.card, { sats: 100, pin: '1234' }).then((r) => r, (e) => e);
      ok(paid.card === 'unproved' && placed(plain.card).length > 0, 'and with the older keys to be had it is refused the same way', JSON.stringify({ paid: paid.sats, refused: paid.card, asked: asked.n }));
    }
    await settle();
  }

  /* ---- 8: the line under the card’s title ------------------------------------------------------------------------------ */
  {
    const RED = '#FF5C5C', AMBER = '#F7931A', DIM = 'rgba(var(--ink-rgb),.62)';
    const VERIFIED_AT = /^Verified At \d{1,2}:\d\d(am|pm)(, \d{1,2} [A-Z][a-z]{2})?$/;
    const O = await funded({}, 40000);                                         // the phone that loads the cards
    const V = await funded({ sharedMint: O.mint, words: OTHER_WORDS }, 0);      // another, which reads them on its card screen
    const own = appOn(O), other = appOn(V);
    await own.refreshBalance();
    // the card screen reads a card as a person does, and waits until it has nothing more to say of it
    const read = async (app, ctx, card) => {
      ctx.nfc = card;
      card.tap();
      card.sent.length = 0;
      app.setState({ fc: null, screen: 'flashcard' });
      app.fcRead();
      await until('the card to be read and its pieces checked', () => !!app.state.fc && app.state.fc.check !== 'asking' && app.state.fc.real !== 'asking');
      const v = vals(app);
      // how fresh the mint's word is, and what it says is spent, are rows of the card's HISTORY now (26f-flashcard.js, `fcHistNotes`)
      const w = app.fcVerifiedWords(app.state.fc);
      return { text: w[0], ink: w[1], face: app.fcSpentWords(app.state.fc) || v.fcCheck, fc: app.state.fc };
    };
    const good = (await loaded(O, 300)).card;

    // the time: the mint was asked, and every piece is real
    let a = await read(own, O, good);
    ok(VERIFIED_AT.test(a.text) && a.ink === DIM && a.fc.proofs === true && a.fc.real === 'ok' && a.face === '' && count(good, '1a') === 0,
       'a card this phone loaded says the time under its title, and asks the card for no proof', a.text);
    a = await read(other, V, good);
    ok(VERIFIED_AT.test(a.text) && a.ink === DIM && a.fc.real === 'ok' && count(good, '1a') > 0 && a.face === '',
       'another phone’s first look at it asks for the proofs and, when both the mint and the proofs have answered, says the time too', a.text);
    a = await read(other, V, good);
    ok(VERIFIED_AT.test(a.text) && count(good, '1a') === 0, 'and its second look asks for none');
    // while it is worked out: Verifying…
    {
      const fresh = await funded({ sharedMint: O.mint, words: THIRD }, 0);
      const app = appOn(fresh);
      fresh.nfc = good;
      good.tap();
      const seen = await fresh.W.cardLook(good, { real: true });
      app.setState({ screen: 'flashcard', fc: null });
      app.fcShow(seen);
      const wait = app.fcVerifiedWords(app.state.fc)[0];
      await until('the proofs and the mint', () => app.state.fc.check !== 'asking' && app.state.fc.real !== 'asking');
      ok(wait === 'Verifying\u2026' && VERIFIED_AT.test(app.fcVerifiedWords(app.state.fc)[0]), 'until then it says Verifying…', wait + ' > ' + app.fcVerifiedWords(app.state.fc)[0]);
    }

    // red: a made-up piece with a made-up proof
    const forged = (await loaded(O, 100)).card;
    await forge(O, forged, { amount: 8, proof: crypto.randomBytes(96).toString('hex') });
    a = await read(other, V, forged);
    ok(a.text === 'Not Verified' && a.ink === RED && a.fc.real === 'fake', 'a card with a piece nobody signed says Not Verified, in red: the mint calls the piece unspent and the proof is false', a.text + ' ' + a.ink);
    // red: another piece’s proof in its place
    const swapped = (await loaded(O, 100)).card;
    const [p, q] = placed(swapped);
    [swapped.state.dleq[p.i], swapped.state.dleq[q.i]] = [swapped.state.dleq[q.i], swapped.state.dleq[p.i]];
    a = await read(other, V, swapped);
    ok(a.text === 'Not Verified' && a.ink === RED && a.fc.real === 'fake', 'and so does one with another piece’s proof in a piece’s place', a.text + ' ' + a.ink);
    // red, as it was: the mint says a piece is spent
    {
      const t3 = await funded({ sharedMint: O.mint, words: THIRD }, 0);
      const spentCard = (await loaded(O, 600)).card;
      const twin = spentCard.copy();
      t3.nfc = twin;
      twin.tap();
      await t3.W.cardPay(twin, { sats: 100, pin: '1234' });
      a = await read(other, V, spentCard);
      ok(a.text === 'Not Verified' && a.ink === RED && a.fc.real === 'ok' && /already spent/.test(a.face), 'the mint saying a piece is spent is red as it was, whatever the proofs say, and the card’s face says how much', a.text + ' | ' + a.face);
    }
    // amber: no proof (a build that sends none), and keys that are not at hand
    const noProof = (await loaded(O, 100, undefined, true)).card;
    a = await read(other, V, noProof);
    ok(a.text === 'Not Verified' && a.ink === AMBER && a.fc.real === 'unproven' && a.fc.check === 'ok',
       'a card loaded by a build that sends no proofs says Not Verified in amber: the mint calls every piece unspent, and nobody has shown them real', a.text + ' ' + a.ink);
    a = await read(own, O, noProof);
    ok(VERIFIED_AT.test(a.text), 'the phone that loaded those pieces from the mint’s own answer says the time of the same card');
    {
      const X = await funded({ versionByte: 1 }, 0);
      const app = appOn(X);
      a = await read(app, X, good);
      ok(a.text === 'Not Verified' && a.ink === AMBER && a.fc.real === 'unproven', 'a phone whose mint’s keys are not the ones that signed the card’s pieces says Not Verified in amber', a.text + ' ' + a.ink);
    }

    // no connection: the mint cannot be asked, and the line says when it was last
    {
      const mine = (await loaded(O, 100)).card;
      a = await read(own, O, mine);
      const at = O.W.cardCheckedAt(own._fcCard);
      ok(VERIFIED_AT.test(a.text) && at > 0, 'a card verified just now has a time on file', String(at));
      a = await read(other, V, noProof);
      ok(a.fc.check === 'ok' && a.fc.real === 'unproven' && a.text === 'Not Verified', 'a card whose pieces the mint calls unspent and nobody has found real is asked about online', a.text);
      O.deaf = true;
      V.deaf = true;
      a = await read(own, O, mine);
      ok(a.fc.check === 'off' && a.text === 'Verified At ' + own.fcAt(at) && O.W.cardCheckedAt(own._fcCard) === at,
         'with no connection it says the time the mint was last asked, for a card all of whose pieces this phone knows real', a.text);
      // the mint’s word was had for these same pieces, and they are not all known real: it is worth nothing here
      a = await read(other, V, noProof);
      ok(a.fc.check === 'off' && V.W.cardCheckedAt(other._fcCard) === 0 && a.text === 'Not Verified' && a.ink === AMBER,
         'the mint’s word on file answers nought for a card with a piece that is not known real, and the line is amber', a.text + ' ' + a.ink);
      O.deaf = false;
      V.deaf = false;
    }

    // a read that lists no nonces says nothing of them, and what the screen said stands
    {
      const c = (await loaded(O, 100)).card;
      a = await read(own, O, c);
      const was = a.text;
      c.tap();
      const short = await O.W.cardLook(c, { short: true, mine: true });
      own.fcShow(short);
      ok(short.bare === true && own.fcVerifiedWords(own.state.fc)[0] === was && own.state.fc.real === 'ok', 'after a read of the short kind (the one that follows a write) a verified card is still verified', own.fcVerifiedWords(own.state.fc)[0]);
      const lost = (await loaded(O, 100, undefined, true)).card;
      V.nfc = lost;
      a = await read(other, V, lost);
      lost.tap();
      const short2 = await V.W.cardLook(lost, { short: true });
      other.fcShow(short2);
      ok(a.ink === AMBER && other.fcVerifiedWords(other.state.fc)[0] === 'Not Verified' && other.fcVerifiedWords(other.state.fc)[1] === AMBER && other.state.fc.real === 'unproven', 'and an amber card is still amber after one', other.fcVerifiedWords(other.state.fc)[0]);
      // a short read that comes while the proofs are still being worked out does not leave them asking for ever: the newest whole read is heard
      const busy = (await loaded(O, 100)).card;
      V.nfc = busy;
      busy.tap();
      const whole = await V.W.cardLook(busy, { real: true });
      other.setState({ screen: 'flashcard', fc: null });
      other.fcShow(whole);
      const asking = other.state.fc.real === 'asking';
      busy.tap();
      other.fcShow(await V.W.cardLook(busy, { short: true }));
      await until('the proofs to be heard', () => other.state.fc.real !== 'asking');
      ok(asking && other.state.fc.real === 'ok', 'a short read that comes while the proofs are being worked out does not leave them asking for ever: the answer for the whole read lands', other.state.fc.real);
      await settle();
    }
  }

  /* ---- a made-up piece put on with NO proof (LOAD_PROOF P1 = 0, under the PIN) beside real ones (red team 2026-11-19, sweep): never named,
   * so the real ones never burn; a payment the real ones cover goes, and one that needs the made-up piece is refused "try again" ---- */
  {
    const H = await funded({}, 60000);
    const card = newCard(H, undefined, {});
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    const seen = await H.W.cardLook(card, { mine: true, short: true });
    await H.W.cardPrepare(seen, 2000);
    card.tap();
    await H.W.cardWrite(card, { pin: '1234' });
    card.tap();
    await card.send(SELECT);
    await card.send('b0400000' + '04' + '31323334');
    const first = card.state.slots.filter((x) => x.status !== 0)[0].data;
    const nonce = crypto.randomBytes(32).toString('hex');
    const C = Buffer.from(H.window.CashuTS.getPubKeyFromPrivKey(H.window.Uint8Array.from(crypto.randomBytes(32)))).toString('hex');
    const forged = await card.send('b0300002' + hx(81) + first.substr(0, 16) + u32(2048) + nonce + C + first.substr(154, 8) + '01');
    const real = placed(card).filter((x) => x.nonce !== nonce);
    const T = await funded({ sharedMint: H.mint, words: THIRD }, 0);
    const atMint = (n) => H.mint.spentSecrets.some((x) => x.indexOf(n) >= 0);
    const burned = () => real.filter((x) => card.state.slots[x.i].status === 2 && !atMint(x.nonce)).length;
    card.tap();
    const big = await T.W.cardPay(card, { sats: 3000, pin: '1234' }).then((r) => r, (e) => e);
    ok(/9000$/.test(forged) && big.card === 'unproved' && big.message === 'Some of the money on this card can\u2019t be checked, so nothing was taken. Try a smaller amount.' && !big.retry
       && burned() === 0 && card.state.slots.filter((x) => x.status === 2).length === 0,
       'a payment that would need a made-up piece with no proof is refused, a smaller amount suggested: nothing is signed, nothing burns', JSON.stringify({ refused: big.card, msg: big.message, burned: burned() }));
    card.tap();
    const small = await T.W.cardPay(card, { sats: 500, pin: '1234' }).then((r) => r, (e) => e);
    const forgedAt = card.state.slots.findIndex((x) => x.status !== 0 && x.data.substr(24, 64) === nonce);
    ok(small.sats === 500 && burned() === 0 && forgedAt >= 0 && card.state.slots[forgedAt].status === 1,
       'one the real pieces cover is paid from them alone: the made-up piece is never named, and stays on the card', JSON.stringify({ paid: small.sats, refused: small.card, burned: burned() }));
    // proofs the card does not answer for in this tap (GET_DLEQ refused): never named, and "try again", since another tap may read them
    const send = card.send.bind(card);
    card.send = (apdu) => (/^b01a/i.test(String(apdu)) ? Promise.resolve('6f00') : send(apdu));
    card.tap();
    // (a till that has proved none of them before: a proof read at an earlier tap is not read again, `cardProvedBefore`)
    const T3 = await funded({ sharedMint: H.mint, words: 'void come effort suffer camp survey warrior heavy shoot primary clutch crush' }, 0);
    const late = await T3.W.cardPay(card, { sats: 300, pin: '1234' }).then((r) => r, (e) => e);
    card.send = send;
    ok(late.card === 'unproved' && late.retry === true && late.message === 'This phone couldn\u2019t check some of the money on this card, so the card wasn\u2019t asked for anything. Try again.'
       && burned() === 0,
       'proofs the card did not answer for in this tap: nothing named, nothing signed, and "try again"', JSON.stringify({ refused: late.card, msg: late.message }));
    card.tap();
    const again = await T3.W.cardPay(card, { sats: 300, pin: '1234' }).then((r) => r, (e) => e);
    ok(again.sats === 300 && burned() === 0, 'and the next tap, the proofs read, pays', JSON.stringify({ paid: again.sats, refused: again.card, msg: again.message, burned: burned() }));
    await settle();
  }

  console.log('\n' + (failed ? failed + ' flashcard-proofs check(s) failed' : 'all flashcard-proofs checks pass'));
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
