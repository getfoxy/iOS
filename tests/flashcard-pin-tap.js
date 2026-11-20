'use strict';
/* flashcard-pin-tap.js — the work a payment does before the PIN, done in the tap that finds the PIN is wanted (2026-11-19).
 *
 *     node tests/flashcard-pin-tap.js
 *
 * A payment by a card that wants its PIN is two taps: one with no PIN, which the phone ends saying the PIN is wanted, and one with
 * it. The work that needs no PIN (the pieces chosen made whole, with the keys of their date learnt from the card where this phone does
 * not know them, SPEND_ALL_BEGIN P1 = 3, and each held to the mint's keys, GET_DLEQ) is done in the first, so the PIN's tap, the one
 * the holder waits through after typing, is shorter. Nothing the first tap finds is taken on its word at the second: the PIN's tap
 * reads the card and the pieces chosen whole again; a date's keys learnt are the card's by its key, and the payment's own BEGIN holds
 * the secrets to them before anything is signed; a piece's proof counts again only for the very piece it was checked for (its keyset,
 * amount, point and secret as read in the PIN's tap). This pins:
 *
 *   the commands of each tap, a till's first payment from a card it has never seen;
 *   another card held up for the PIN's tap: its keys and its proofs are asked for in that tap, as for any card;
 *   the card changed between the taps (spent from, at another till): what it holds now is chosen from and proved;
 *   a piece put in the place of a proved one between the taps (the same keyset, amount and date, another point): read, proved,
 *     failed, put aside and never named; the holder's good pieces are not burned;
 *   with no route, and a holder's own taking-off: the PIN is said to be wanted at once, nothing more asked, as before.
 *   keys of a date learnt wrong (a relay's BEGIN P1 = 3 answer, a certified card reset and loaded again under the same date): the
 *     pieces of that date all fail, and the card is asked for that date's keys once more in that tap, never again;
 *   the mint's keys for the pieces not had: the no-PIN tap says the PIN is wanted at once, and the keys are asked for meanwhile.
 *
 * The card is the model (tests/flashcard-card.js); the mint is the test mint.
 */
const crypto = require('crypto');
const { funded, newCard, settle, OTHER_WORDS } = require('./flashcard-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const THIRD = 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong';
const FOURTH = 'letter advice cage absurd amount doctor acoustic avoid letter advice cage above';
const u32 = (n) => ('00000000' + (n >>> 0).toString(16)).slice(-8);
// a command as INS/P1, the way the speed study names them; GET_PIECES by name (P2 = 2) is "17/0:2"
const nameOf = (a) => (a.slice(0, 4) === '00a4' ? 'SELECT' : a.slice(2, 4) + '/' + parseInt(a.slice(4, 6), 16) + (a.slice(2, 4) === '17' ? ':' + parseInt(a.slice(6, 8), 16) : ''));
const names = (card) => card.sent.map(nameOf);
const has = (card, n) => names(card).filter((x) => x === n).length;
const KEY_PROBE = '22/3', BEGIN = '22/2', DLEQ = (card) => card.sent.filter((a) => a.slice(0, 4) === 'b01a').length;
// the places SPEND_ALL_BEGIN P1 = 2 named, in the tap's commands
const begun = (card) => card.sent.filter((a) => a.slice(0, 6) === 'b02202').map((a) => { const n = parseInt(a.slice(8, 10), 16); const out = []; for (let i = 0; i < n; i++) out.push(parseInt(a.substr(10 + 2 * i, 2), 16)); return out; });
// the places the pieces chosen were asked for by name (GET_PIECES P2 = 2)
const filled = (card) => card.sent.filter((a) => a.slice(0, 4) === 'b017' && a.slice(6, 8) === '02').reduce((all, a) => { const n = parseInt(a.slice(8, 10), 16); for (let i = 0; i < n; i++) all.push(parseInt(a.substr(10 + 2 * i, 2), 16)); return all; }, []);
const logging = (c) => {
  const lines = [];
  const log0 = c.window.console.log, warn0 = c.window.console.warn;
  c.window.console.log = function () { lines.push(Array.prototype.join.call(arguments, ' ')); return log0.apply(this, arguments); };
  c.window.console.warn = function () { lines.push('WARN ' + Array.prototype.join.call(arguments, ' ')); return warn0.apply(this, arguments); };
  return { lines, done: () => { c.window.console.log = log0; c.window.console.warn = warn0; return lines; } };
};
const offline = (c) => c.W._privacy({ tor: 'connecting', progress: 0, everUp: true, unprotected: false, transport: 'direct' });

/* H, the card's holder, with a card set up with the PIN 1234 and no allowance, 2,000 sats loaded under the PIN; and a till `R` at the same
 * mint that has never read this card (its own words, `words`). */
async function world(words, sats) {
  const H = await funded({}, 12000);
  const R = await funded({ sharedMint: H.mint, words: words || OTHER_WORDS }, 0);
  const card = newCard(H);
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  card.tap();
  await H.W.cardAdd(card, { sats: sats || 2000, pin: '1234' });
  return { H, R, card };
}
// one tap of `card` at `c`: the payment's answer or its refusal, and the commands of that tap
async function tap(c, card, o) {
  card.tap();
  card.sent.length = 0;
  const got = await c.W.cardPay(card, o).then((r) => r, (e) => ({ refused: (e && e.card) || (e && e.message), error: e }));
  return { got, sent: names(card) };
}

(async () => {
  /* ---- 1: the commands of each tap ------------------------------------------------------------------------------------- */
  {
    const { R, card } = await world();
    const first = await tap(R, card, { sats: 300 });
    const firstHas = (n) => first.sent.filter((x) => x === n).length;
    ok(first.got.refused === 'pin-needed' && first.got.error.early === true,
       'a till’s payment with no PIN, of a card that wants it, ends saying the PIN is wanted', String(first.got.refused));
    ok(firstHas(KEY_PROBE) === 1 && firstHas('17/0:2') >= 1 && firstHas('1a/' + first.sent.filter((x) => /^1a\//.test(x)).map((x) => x.split('/')[1])[0]) >= 1,
       'and before it says so it learns the keys of the pieces’ date (SPEND_ALL_BEGIN P1 = 3), reads the pieces chosen by name and their mint’s proofs', first.sent.join(' '));
    ok(firstHas('40/1') === 0 && firstHas('44/1') === 0 && firstHas(BEGIN) === 0 && firstHas('23/0') === 0 && firstHas('24/0') === 0 && card.balance() === 2000,
       'with no PIN, no PIN key, no payment begun to be signed, no output and no signature asked: the card holds what it held', first.sent.join(' '));
    const log = logging(R);
    const second = await tap(R, card, { sats: 300, pin: '1234' });
    const lines = log.done();
    const secondHas = (n) => second.sent.filter((x) => x === n).length;
    ok(second.got.sats === 300 && card.balance() === 1700, 'the PIN’s tap pays', JSON.stringify({ paid: second.got.sats, refused: second.got.refused }));
    ok(secondHas(KEY_PROBE) === 0 && DLEQ(card) === 0,
       'and asks the card for no keys and no proofs: the first tap had them, for this card and these very pieces', second.sent.join(' '));
    ok(secondHas('17/0:2') === firstHas('17/0:2') && secondHas('10/0') === 1 && secondHas('16/0') === 1 && secondHas('01/4') === 1 && secondHas('17/0:1') + secondHas('17/0:3') >= 1,
       'it still reads the card whole: what it is, its key, its record, its listing, and the pieces chosen by name, as the first tap did', second.sent.join(' '));
    ok(lines.some((l) => /its pieces proved before they are named: (\d+) of \1 proven \(\1 at an earlier tap\)/.test(l) && /\(0 more command\(s\) to the card\)/.test(l)),
       'its log says every piece named was proved at the earlier tap, with no command to the card for it', lines.filter((l) => /proved before/.test(l)).join(' | '));
    console.log('      first tap  (' + first.sent.length + '): ' + first.sent.join(' '));
    console.log('      PIN’s tap (' + second.sent.length + '): ' + second.sent.join(' '));
    await settle();
  }

  /* ---- 2: another card held up for the PIN's tap ------------------------------------------------------------------------- */
  {
    const { H, R, card } = await world(THIRD);
    const other = newCard(H);
    await H.W.cardSetUp(other, { pin: '1234', recoverable: true });
    other.tap();
    await H.W.cardAdd(other, { sats: 2000, pin: '1234' });
    const first = await tap(R, card, { sats: 300 });
    ok(first.got.refused === 'pin-needed', 'card A, no PIN: the PIN is wanted', String(first.got.refused));
    const second = await tap(R, other, { sats: 300, pin: '1234' });
    ok(second.got.sats === 300 && other.balance() === 1700 && card.balance() === 2000, 'card B held up with the PIN pays, and card A is untouched', JSON.stringify({ paid: second.got.sats, refused: second.got.refused }));
    ok(has(other, KEY_PROBE) === 1 && DLEQ(other) >= 1,
       'card B is asked for the keys of its pieces’ date and for their proofs: nothing card A’s tap found stands for another card', second.sent.join(' '));
    await settle();
  }

  /* ---- 3: the card changed between the taps ------------------------------------------------------------------------------- */
  {
    const { H, R, card } = await world(THIRD, 3000);
    const T = await funded({ sharedMint: H.mint, words: FOURTH }, 0);
    const first = await tap(R, card, { sats: 1500 });
    const proved = filled(card);
    ok(first.got.refused === 'pin-needed' && proved.length >= 1, 'a till’s first tap, 1,500 with no PIN: the PIN is wanted, ' + proved.length + ' piece(s) proved');
    // another till takes 1,200 with the PIN in between: what R chose may be gone
    const mid = await tap(T, card, { sats: 1200, pin: '1234' });
    ok(mid.got.sats === 1200 && card.balance() === 1800, 'between the taps another till takes 1,200 from the card', JSON.stringify({ paid: mid.got.sats, refused: mid.got.refused }));
    const log = logging(R);
    const second = await tap(R, card, { sats: 1500, pin: '1234' });
    const lines = log.done();
    const now = filled(card);
    const fresh = now.filter((i) => proved.indexOf(i) < 0);
    ok(second.got.sats === 1500 && card.balance() === 300, 'R’s PIN tap pays from what the card holds now', JSON.stringify({ paid: second.got.sats, refused: second.got.refused, balance: card.balance() }));
    const m = lines.map((l) => /proved before they are named: (\d+) of (\d+) proven(?: \((\d+) at an earlier tap\))?.*\((\d+) more command/.exec(l)).filter(Boolean)[0];
    ok(!!m && Number(m[2]) === now.length && (Number(m[3]) || 0) <= now.length - fresh.length && (fresh.length === 0 || DLEQ(card) >= 1),
       'every piece it names that the first tap did not prove is read and proved in this tap (' + fresh.length + ' new of ' + now.length + ')', lines.filter((l) => /proved before/.test(l)).join(' | '));
    await settle();
  }

  /* ---- 4: a piece put in the place of a proved one between the taps -------------------------------------------------------- */
  {
    const { H, R, card } = await world(THIRD);
    const first = await tap(R, card, { sats: 300 });
    const proved = filled(card);
    ok(first.got.refused === 'pin-needed' && proved.length >= 1, 'a till’s first tap: the PIN is wanted, ' + proved.length + ' piece(s) proved');
    // the first place it proved now holds another piece: the same keyset, amount and date, another nonce and a point nobody signed, a made-up proof
    const at = proved[0];
    const was = card.state.slots[at].data;
    const C = Buffer.from(R.window.CashuTS.getPubKeyFromPrivKey(R.window.Uint8Array.from(crypto.randomBytes(32)))).toString('hex');
    const nonce = crypto.randomBytes(32).toString('hex');
    card.state.slots[at].data = was.substr(0, 24) + nonce + C + was.substr(154, 8);
    card.state.dleq[at] = crypto.randomBytes(96).toString('hex');
    const amount = parseInt(was.substr(16, 8), 16);
    const log = logging(R);
    const second = await tap(R, card, { sats: 300, pin: '1234' });
    const lines = log.done();
    const named = [].concat.apply([], begun(card));
    ok(card.state.slots[at].status === 1 && named.indexOf(at) < 0 && H.mint.spentSecrets.every((s) => s.indexOf(nonce) < 0),
       'the piece put in its place is never named: still on the card, never shown to the mint', JSON.stringify({ named, at }));
    ok(DLEQ(card) >= 1 && lines.some((l) => /proved before they are named: .*, 1 that fail/.test(l)),
       'its proof was read in the PIN’s tap and failed: a proof checked at the first tap counts for nothing but the piece it was checked for', lines.filter((l) => /proved before/.test(l)).join(' | '));
    ok(second.got.sats === 300 && second.got.fake === 1 && second.got.fakeAmount === amount,
       'the payment is made from the holder’s good pieces, the piece put aside said for what it is', JSON.stringify({ paid: second.got.sats, fake: second.got.fake, refused: second.got.refused }));
    // none of the holder's good pieces was burned for nothing: every place spent is a piece of the swap the mint took
    const spentHere = card.state.slots.map((x, i) => (x.status === 2 ? i : -1)).filter((i) => i >= 0);
    ok(spentHere.every((i) => named.indexOf(i) >= 0) && spentHere.length === named.length, 'and only the pieces named were spent on the card', JSON.stringify({ spentHere, named }));
    await settle();
  }

  /* ---- 5: no route, and the holder's own taking-off: the PIN is wanted at once, as before ---------------------------------- */
  {
    const { R, card } = await world(THIRD);
    offline(R);
    const off = await tap(R, card, { sats: 300, offline: true });
    ok(off.got.refused === 'pin-needed' && has(card, KEY_PROBE) === 0 && has(card, '17/0:2') === 0 && DLEQ(card) === 0,
       'with no route, a payment with no PIN is stopped by the read, nothing more asked (every piece is proved afresh at the tap that pays)', off.sent.join(' '));
    await settle();
  }

  /* ---- 6: a test build's line of a sheet's commands (CardTimes) ------------------------------------------------------------ */
  {
    const { R, card } = await world(THIRD);
    // the line itself, from a list as the phone gives it: work, the chosen wait, a card gone, a look again
    const line = R.W.cardParse.times({ n: 6, ms: 1500, trips: 5 }, { looks: 1, c: [[0xa4, 4, '9000', 17, 'work'], [0x40, 1, '9000', 133, 'work'], [0x24, 0, '9000', 488, 'not-yet'],
      [0x24, 0, '9000', 490, 'not-yet'], [0x24, 0, '9000', 610, 'work'], [0x43, 0, '6a98', 50, 'hold']] });
    ok(line === '[foxy] card: commands this sheet: 6, 1500 ms at the page, 1788 ms at the card (work 760 ms in 3, chosen wait 1028 ms in 2 not yet and 1 keep holding), 0 ms crossing (0 ms a trip, 5 trips); looked again 1; work by command: SELECT/4 1x 17, VERIFY_PIN/1 1x 133, SIGN/0 1x 610; waits: SIGN/0 2x 978, SET_OWNER/0 1x 50',
       'the line splits the card’s time into its work and the wait its holder chose, and says the crossing', line);
    ok(R.W.cardParse.times({ n: 1, ms: 5, trips: 1 }, { c: 'x' }) === '' && R.W.cardParse.times({ n: 1, ms: 5, trips: 1 }, null) === '', 'a list that is not one writes nothing');
    // a payment in a sheet of a test build: the line is written once the sheet ends, with what the phone timed
    R.timesOn = true;
    R.timesMs = (kind) => (kind === 'work' ? 20 : 400);
    R.nfc = card;
    const log = logging(R);
    const first = await R.W.cardSession('Hold the card', (link) => R.W.cardPay(link, { sats: 300 })).then(() => null, (e) => e);
    const paid = await R.W.cardSession('Hold the card', (link) => R.W.cardPay(link, { sats: 300, pin: '1234' })).then((r) => r, (e) => e);
    await settle();
    const lines = log.done().filter((l) => /commands this sheet/.test(l));
    ok(first && first.card === 'pin-needed' && paid && paid.sats === 300 && lines.length === 2,
       'each sheet of a test build writes one line of its commands', lines.length + ' line(s)');
    const m = /commands this sheet: (\d+), \d+ ms at the page, (\d+) ms at the card \(work (\d+) ms in (\d+), chosen wait 0 ms in 0 not yet and 0 keep holding\)/.exec(lines[1] || '');
    ok(!!m && Number(m[2]) === 20 * Number(m[1]) && Number(m[4]) === Number(m[1]) && /GET_NONCE\/1 1x 20/.test(lines[1]) && /VERIFY_PIN\/1 1x 20/.test(lines[1]) && /SIGN\/0 1x 20/.test(lines[1]),
       'the PIN’s sheet: every command it carried, timed by the phone, by name', lines[1]);
    ok(lines.every((l) => !/[0-9a-f]{12}/i.test(l)), 'and nothing of any command’s data or answer: no PIN, key, secret, signature or piece', lines.join(' | '));
    // a shipped build: the phone answers off, and nothing is written
    R.timesOn = false;
    const log2 = logging(R);
    const again = await R.W.cardSession('Hold the card', (link) => R.W.cardPay(link, { sats: 100, pin: '1234' })).then((r) => r, (e) => e);
    await settle();
    ok(again && again.sats === 100 && !log2.done().some((l) => /commands this sheet/.test(l)), 'in a shipped build no line is written, and the payment is as ever');
    await settle();
  }

  /* ---- 7: keys of a date learnt wrong (a relay's BEGIN P1 = 3 answer, a card reset under the same date) are asked again once ---- */
  {
    // a relay that changes t in every BEGIN P1 = 3 answer it carries (t + 1: keys the card never had)
    const relay = (card) => {
      const send0 = card.send.bind(card);
      const hit = { n: 0 };
      card.send = async (apdu) => {
        const r = await send0(apdu);
        if (!/^b02203/i.test(apdu) || !/9000$/.test(r) || r.length !== 69 * 2 + 4) return r;
        hit.n += 1;
        const t = BigInt('0x' + r.substr(8, 64)) + 1n;
        return r.substr(0, 8) + t.toString(16).padStart(64, '0') + r.substr(72);
      };
      hit.off = () => { card.send = send0; return hit.n; };
      return hit;
    };
    const burned = (card) => card.state.slots.filter((x) => x.status === 2).length;
    {
      const { R, card } = await world(THIRD);
      const hit = relay(card);
      const first = await tap(R, card, { sats: 300 });
      hit.off();
      ok(hit.n >= 1 && first.got.refused !== undefined && burned(card) === 0, 'a relay changes the keys the card says in the no-PIN tap: nothing is paid or burned', String(first.got.refused));
      const second = await tap(R, card, { sats: 300, pin: '1234' });
      ok(second.got.sats === 300 && !second.got.fake && card.balance() === 1700,
         'the PIN’s tap over a clean link pays from the holder’s good pieces, none of them put aside', JSON.stringify({ paid: second.got.sats, fake: second.got.fake, refused: second.got.refused }));
      ok(second.sent.filter((x) => x === KEY_PROBE).length === 1,
         'it asks the card for that date’s keys once more (one SPEND_ALL_BEGIN P1 = 3), and only because its pieces failed under the keys learnt', second.sent.join(' '));
      const third = await tap(R, card, { sats: 300, pin: '1234' });
      ok(third.got.sats === 300 && !third.got.fake && third.sent.filter((x) => x === KEY_PROBE).length === 0,
         'and the keys asked again are kept: the next tap at that till pays and asks for none', JSON.stringify({ paid: third.got.sats, refused: third.got.refused }) + ' ' + third.sent.join(' '));
      await settle();
    }
    {
      // the relay in the PIN's tap too: asked again once, still wrong, refused as before, never a loop and nothing burned
      const { R, card } = await world(THIRD);
      const hit = relay(card);
      await tap(R, card, { sats: 300 });
      const second = await tap(R, card, { sats: 300, pin: '1234' });
      hit.off();
      ok(second.got.refused === 'not-enough' && burned(card) === 0 && second.sent.filter((x) => x === KEY_PROBE).length === 1
         && second.sent.filter((x) => x === BEGIN).length === 0 && !second.sent.some((x) => /^(23|24|26)\//.test(x)),
         'keys still wrong when asked again: the pieces are put aside as before, with one more SPEND_ALL_BEGIN P1 = 3 and no payment begun', JSON.stringify({ refused: second.got.refused }) + ' ' + second.sent.join(' '));
      await settle();
    }
    {
      // a certified card (its key kept at a reset) reset, set up and loaded again between the taps, under the same date
      const { H, R, card } = await world(THIRD);
      card.state.cert = { data: '', sealed: true, length: 0 };
      const dates0 = H.storage.getItem('foxy.flashcard.dates') || '{}';
      const date0 = card.state.slots.filter((x) => x.status === 1).map((x) => parseInt(x.data.substr(154, 8), 16))[0];
      const first = await tap(R, card, { sats: 300 });
      ok(first.got.refused === 'pin-needed', 'a till’s first tap: the PIN is wanted', String(first.got.refused));
      card.tap();
      await H.W.cardWithdraw(card, { pin: '1234' });
      card.tap();
      await H.W.cardReset(card, { pin: '1234' });
      card.tap();
      await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
      H.storage.setItem('foxy.flashcard.dates', dates0);
      card.tap();
      await H.W.cardAdd(card, { sats: 2000, pin: '1234' });
      const date1 = card.state.slots.filter((x) => x.status === 1).map((x) => parseInt(x.data.substr(154, 8), 16))[0];
      const second = await tap(R, card, { sats: 300, pin: '1234' });
      ok(date0 === date1 && second.got.sats === 300 && !second.got.fake && second.sent.filter((x) => x === KEY_PROBE).length === 1,
         'the card reset and loaded again under the same date: the till’s PIN tap asks that date’s keys again once, and pays', JSON.stringify({ same: date0 === date1, paid: second.got.sats, fake: second.got.fake, refused: second.got.refused }));
      await settle();
    }
  }

  /* ---- 8: the mint's keys for the pieces not had: the no-PIN tap says the PIN is wanted at once, and asks the mint meanwhile ---- */
  {
    const { H, R, card } = await world(THIRD);
    const id = H.mint.keysetId();
    const CT = R.window.CashuTS;
    let P = null;
    Object.keys(CT).forEach((k) => { const f = CT[k]; if (typeof f === 'function' && f.prototype && Object.getOwnPropertyDescriptor(f.prototype, 'keyChain')) P = f.prototype; });
    const chain = Object.getOwnPropertyDescriptor(P, 'keyChain');
    const ensure = P.ensureOperableKeysets;
    let has = false, release = null;
    const asked = { n: 0 };
    const came = new Promise((res) => { release = () => { has = true; res(); }; });
    Object.defineProperty(P, 'keyChain', { configurable: true, get() {
      const real = this._keyChain;
      if (has || !real) return real;
      return new Proxy(real, { get: (t, k) => k === 'getKeyset'
        ? (kid) => { const ks = t.getKeyset(kid); return (ks && kid === id) ? new Proxy(ks, { get: (kt, kk) => (kk === 'hasKeys' ? false : kt[kk]) }) : ks; }
        : (typeof t[k] === 'function' ? t[k].bind(t) : t[k]) });
    } });
    // the mint's answer comes only once the person has typed the PIN (here: when the test says so)
    P.ensureOperableKeysets = function (ids) {
      if ((ids || []).indexOf(id) < 0 || has) return ensure.apply(this, arguments);
      asked.n += 1;
      return came;
    };
    try {
      const began = Date.now();
      const first = await tap(R, card, { sats: 300 });
      const took = Date.now() - began;
      ok(first.got.refused === 'pin-needed' && first.got.error.early === true && took < 1500,
         'with the mint’s keys for its pieces not had, the no-PIN tap says the PIN is wanted at once, not after waiting on the mint', JSON.stringify({ refused: first.got.refused, ms: took }));
      ok(first.sent.filter((x) => x === KEY_PROBE).length === 0 && DLEQ(card) === 0 && first.sent.filter((x) => x === '17/0:2').length === 0,
         'and asks the card nothing more than the read, as before the two-tap work', first.sent.join(' '));
      ok(asked.n >= 1, 'while the mint is asked for the keys, for the PIN’s tap', String(asked.n));
      release();
      await settle();
      const second = await tap(R, card, { sats: 300, pin: '1234' });
      ok(second.got.sats === 300 && card.balance() === 1700, 'the keys came while the PIN was typed: the PIN’s tap pays', JSON.stringify({ paid: second.got.sats, refused: second.got.refused }));
    } finally { Object.defineProperty(P, 'keyChain', chain); P.ensureOperableKeysets = ensure; }
    await settle();
  }

  console.log(failed ? '\n' + failed + ' flashcard-pin-tap check(s) failed' : '\nall flashcard-pin-tap checks pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
