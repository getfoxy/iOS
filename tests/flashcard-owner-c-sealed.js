'use strict';
/* flashcard-owner-c-sealed.js — a Cashu Card 2.3 is never claimed at its set-up without its c from this phone's words.
 *
 *     node tests/flashcard-owner-c-sealed.js
 *
 * The set-up gives the card its c from the owner's words (SET_OWNER P1 = 1, sealed to its PIN key) just before the claim, so that a
 * phone restored from the words can take a lost card's dated money back. A seal the card refuses is asked once more in the same tap;
 * refused again, the set-up stops before the claim (the card keeps its PIN and no owner) and the next set-up is the set-up cut short,
 * finished after a reset. It never reports a card set up whose c was not sealed and noted on its row (`ownerC`).
 *
 * A card already on this phone's file that was claimed with a c it drew itself (no n of the words gives it) cannot be given a new c in
 * place: at the owner's next read it is marked (`noWordsC`), and its screen and its tile on MY CARDS say so. A card whose c the words
 * give, found with no n on its row, has its n noted instead.
 *
 * The card is the model (tests/flashcard-card.js); the phone is the harness's native model.
 */
const { funded, page, newCard, PHONE_WORDS, OTHER_WORDS, CARD_V } = require('./flashcard-kit');
const { nativePhone } = require('./harness');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const DAY = 86400 * 1000;
const SEAL = 'b0430100';
const snapshot = (ctx) => { const o = {}; for (let i = 0; i < ctx.storage.length; i++) { const k = ctx.storage.key(i); o[k] = ctx.storage.getItem(k); } return o; };
const why = (e) => (e && e.card) || (e && e.message) || String(e);

// the card's c by these words at n = 1, from the phone's own model
const wordsC = async (H, key) => {
  const got = await H.phone.answer(H.window, { action: 'cardOwnerC', key, n: 1 });
  return got && got[0] ? JSON.parse(got[0]).c : '';
};
// the seal answered `sw` (and not passed on) the first `times` times
const refuseSeal = (card, times, sw) => {
  const send = card.send.bind(card);
  let n = 0;
  card.send = (apdu) => {
    if (String(apdu).toLowerCase().slice(0, 8) === SEAL && n < times) { n += 1; return Promise.resolve(sw || '6f00'); }
    return send(apdu);
  };
  return () => n;
};
// a phone restored from the words, the card lost: its counters as a restore's scan finds them, an empty keychain, the page's store back
const restoredTakeBack = async (H, card) => {
  const fresh = nativePhone({ words: PHONE_WORDS });
  for (const [k, v] of H.phone.counters) fresh.counters.set(k, new Map(v));
  for (const [k, v] of H.phone.locks) fresh.locks.set(k, v);
  const R = page({ storage: snapshot(H), phone: fresh, sharedMint: H.mint });
  await R.W.connect('https://m.test', null, null, { remember: true });
  const real = R.window.Date.now.bind(R.window.Date), realH = H.window.Date.now.bind(H.window.Date);
  R.window.Date.now = () => real() + 31 * DAY;
  H.window.Date.now = () => realH() + 31 * DAY;
  const back = await R.W.cardTakeBack(card.key).then((x) => ({ sats: x.sats }), (e) => ({ error: why(e) }));
  R.window.Date.now = real; H.window.Date.now = realH;
  return back;
};

(async () => {
  /* ---- 1: one refusal of the seal: asked again in the same tap, and the card is claimed with its c from the words ------------ */
  {
    const H = await funded({ feePpk: 0 }, 20000);
    const card = newCard(H);
    const refused = refuseSeal(card, 1);
    const set = await H.W.cardSetUp(card, { pin: '1234', recoverable: true }).then(() => 'set up', (e) => 'refused: ' + why(e));
    const row = H.W.cardsKnown()[card.key] || {};
    const c = await wordsC(H, card.key);
    ok(set === 'set up' && refused() === 1, '1  one refused seal: asked once more in the same tap, and the set-up goes through', set);
    ok(card.state.c === c && !!row.ownerC, '1  the card holds its c from the words, and its row says so', JSON.stringify({ ownerC: row.ownerC || null }));
    card.tap();
    const add = await H.W.cardAdd(card, { sats: 2000, pin: '1234' }).then((r) => r.amount, (e) => 'refused: ' + why(e));
    const back = await restoredTakeBack(H, card);
    ok(add === 2000 && back.sats === 2000, '1  a phone restored from the words takes its 2,000 back with the card lost', JSON.stringify({ add, back }));
  }

  /* ---- 2: refused twice: the set-up stops before the claim, and the next one finishes it after a reset ----------------------- */
  {
    const H = await funded({ feePpk: 0 }, 20000);
    const card = newCard(H);
    const refused = refuseSeal(card, 2);
    card.sent.length = 0;
    const set = await H.W.cardSetUp(card, { pin: '1234', recoverable: true }).then(() => 'set up', (e) => 'refused: ' + why(e));
    const claims = card.sent.filter((a) => a.slice(0, 8) === 'b0430000');
    ok(set === 'refused: no-c' && refused() === 2, '2  refused twice: the set-up is refused, not reported set up', set);
    ok(!card.state.owner && claims.length === 0, '2  and the card was not claimed: no owner, no claim sent', String(claims.length));
    const c0 = await wordsC(H, card.key);
    ok(card.state.c !== c0, '2  (the card still holds the c it drew)');
    /* nothing goes onto it meanwhile, from another phone with its PIN either: its record names this phone's refund key and it has no owner,
     * and what went on would be locked to keys from the c it drew (red team 2026-11-19, main-night F3) */
    const R = await funded({ feePpk: 0, sharedMint: H.mint, words: OTHER_WORDS }, 0);
    await R.W.claim((await R.W.invoice(5000, '')).hash);
    card.tap();
    const add = await R.W.cardAdd(card, { sats: 2000, pin: '1234' }).then((r) => 'loaded ' + r.amount, (e) => 'refused: ' + why(e));
    ok(add === 'refused: no-record' && card.balance() === 0 && R.W.cardOwed().length === 0,
       '2  another phone with its PIN is refused a load before any money is made for it', add);
    // the next try: the set-up cut short, finished after a reset by its PIN, and claimed with its c
    card.tap();
    card.sent.length = 0;
    const again = await H.W.cardSetUp(card, { pin: '1234', recoverable: true }).then(() => 'set up', (e) => 'refused: ' + why(e));
    const reset = card.sent.filter((a) => a.slice(0, 4) === 'b051');
    const row = H.W.cardsKnown()[card.key] || {};
    const c = await wordsC(H, card.key);
    ok(again === 'set up' && reset.length > 0, '2  the next set-up is the set-up cut short: reset by its PIN, then set up', again + ', resets ' + reset.length);
    ok(card.state.owner && card.state.c === c && !!row.ownerC, '2  and the card is claimed with its c from the words, noted on its row', JSON.stringify({ ownerC: row.ownerC || null }));
  }

  /* ---- 3: the phone could not make the seal (its native side refused, twice): the set-up is refused too -------------------- */
  {
    const H = await funded({ feePpk: 0 }, 20000);
    const card = newCard(H);
    const answer = H.phone.answer.bind(H.phone);
    let made = 0;
    H.phone.answer = (win, m) => {
      if (m && m.action === 'cardOwnerC' && m.pinKey && made < 2) { made += 1; return Promise.resolve([null, 'bad request']); }
      return answer(win, m);
    };
    const set = await H.W.cardSetUp(card, { pin: '1234', recoverable: true }).then(() => 'set up', (e) => 'refused: ' + why(e));
    H.phone.answer = answer;
    ok(set === 'refused: no-c' && made === 2 && !card.state.owner, '3  native gave no seal twice: the set-up is refused and the card left with no owner', set + ', asked ' + made);
  }

  /* ---- 4: a card already claimed with a c it drew (set up before this fix): marked at the owner's next read, and said -------- */
  {
    const H = await funded({ feePpk: 0 }, 20000);
    const card = newCard(H);
    // as the old set-up left it: the seal not taken, and the claim made without its check
    const send = card.send.bind(card);
    card.send = (apdu) => {
      const a = String(apdu).toLowerCase();
      if (a.slice(0, 8) === SEAL) return Promise.resolve('9000');
      if (a.slice(0, 8) === 'b0430000' && (a.slice(8, 10) === 'a1' || a.slice(8, 10) === '51')) {
        const n = parseInt(a.slice(8, 10), 16) - 16;
        return send(a.slice(0, 8) + n.toString(16).padStart(2, '0') + a.slice(10, 10 + n * 2));
      }
      return send(apdu);
    };
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true }).then(() => 'set up', () => 'refused');
    card.send = send;
    const c0 = await wordsC(H, card.key);
    ok(!!card.state.owner && card.state.c !== c0, '4  (a card claimed with the c it drew, as an older set-up could leave it)');
    // its row as the older set-up left it: no n, no mark; and a page launched again
    const rows = JSON.parse(H.storage.getItem('foxy.flashcard.cards'));
    delete rows[card.key].ownerC; delete rows[card.key].noWordsC;
    H.storage.setItem('foxy.flashcard.cards', JSON.stringify(rows));
    H.phone.cardSecrets.delete(card.key);
    const P = page({ storage: H.storage, phone: H.phone, sharedMint: H.mint });
    await P.W.connect('https://m.test', null, null, { remember: true });
    ok(!(P.W.cardsMine().find((r) => r.key === card.key) || {}).noWordsC, '4  before the owner reads it, nothing is said');
    card.tap();
    const seen = await P.W.cardLook(card, { mine: true });
    const mine = P.W.cardsMine().find((r) => r.key === card.key) || {};
    ok(seen.mine && mine.noWordsC === true, '4  the owner reads it: marked as a card whose c the words do not give', JSON.stringify({ mine: seen.mine, noWordsC: mine.noWordsC }));
    ok(!P.W.cardsKnown()[card.key].ownerC, '4  and no n is noted for it');
    // the same, with its c already in the keychain (the read that holds it to the card at once)
    const rows2 = JSON.parse(H.storage.getItem('foxy.flashcard.cards'));
    delete rows2[card.key].noWordsC;
    H.storage.setItem('foxy.flashcard.cards', JSON.stringify(rows2));
    const Q = page({ storage: H.storage, phone: H.phone, sharedMint: H.mint });
    await Q.W.connect('https://m.test', null, null, { remember: true });
    card.tap();
    await Q.W.cardLook(card, { mine: true });
    ok((Q.W.cardsMine().find((r) => r.key === card.key) || {}).noWordsC === true, '4  with its c held in the keychain already: marked at the read too');
  }

  /* ---- 5: a card claimed with its c from the words, found with no n on its row: the n is noted, nothing marked --------------- */
  {
    const H = await funded({ feePpk: 0 }, 20000);
    const card = newCard(H);
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    const rows = JSON.parse(H.storage.getItem('foxy.flashcard.cards'));
    delete rows[card.key].ownerC;
    H.storage.setItem('foxy.flashcard.cards', JSON.stringify(rows));
    const P = page({ storage: H.storage, phone: H.phone, sharedMint: H.mint });
    await P.W.connect('https://m.test', null, null, { remember: true });
    card.tap();
    await P.W.cardLook(card, { mine: true });
    const row = P.W.cardsKnown()[card.key] || {};
    ok(row.ownerC === 1 && !row.noWordsC, '5  a card whose c the words give: its n is noted at the read, and it is not marked', JSON.stringify({ ownerC: row.ownerC, noWordsC: row.noWordsC }));
  }

  /* ---- 6: native makes c as soon as the set-up's tap has the PIN key, not while the card waits for it (2026-11-19) ------------ */
  {
    const H = await funded({ feePpk: 0 }, 20000);
    const card = newCard(H);
    /* the card's commands and the phone's c asked, in one order: in the phone's own sheet, so that both cross the bridge as on a phone
     * (a card handed to the page bare answers at once, and the phone's c waits its turn behind the page's store) */
    const trace = [];
    const mh = H.window.webkit.messageHandlers.foxy;
    const post = mh.postMessage;
    mh.postMessage = (m) => {
      if (m && m.action === 'cardSend') trace.push(m.apdu.slice(0, 4) === '00a4' ? 'SELECT' : m.apdu.slice(2, 4) + '/' + parseInt(m.apdu.slice(4, 6), 16));
      else if (m && m.action === 'cardOwnerC' && m.pinKey) trace.push('native c');
      return post(m);
    };
    H.nfc = card;
    const set = await H.W.cardSession('Hold the card', (link) => H.W.cardSetUp(link, { pin: '1234', recoverable: true })).then(() => 'set up', (e) => 'refused: ' + why(e));
    mh.postMessage = post;
    const c = await wordsC(H, card.key);
    const at = (x) => trace.indexOf(x);
    ok(set === 'set up' && card.state.owner && card.state.c === c, '6  a set-up claims the card with its c from the words', set);
    ok(trace.filter((x) => x === 'native c').length === 1 && at('native c') > at('41/1') && at('native c') < at('32/0'),
       '6  native is asked for c once, as soon as the PIN key was read, and before the record is written: not while the card waits at the claim', trace.join(' '));
    // the commands the card sees, and their order: the PIN key read just before the seal, then the seal and the claim; the PIN key heard
    // at the first PIN is reused for the seal (PERF-CARD-12), so no GET_NONCE comes between
    const tail = trace.slice(at('33/0')).filter((x) => x !== 'native c').slice(0, 3);
    ok(tail.join(' ') === '33/0 43/1 43/0', '6  and the card is asked its PIN key, the seal, the claim (no PIN key asked again at the seal)', tail.join(' '));

    // the card cannot open the first seal (6A80, as a card whose PIN key is not the one c was made for answers): the claim's second try
    // asks the PIN key (GET_NONCE P1 = 1) and native again, and the card ends claimed with the c from the words
    const H2 = await funded({ feePpk: 0 }, 20000);
    const card2 = newCard(H2);
    const send2 = card2.send.bind(card2);
    // noncesAfter: the PIN keys asked between the refused seal and the seal sent again
    let refused = 0, noncesAfter = 0, sealedAgain = false;
    card2.send = (apdu) => {
      const a = String(apdu).toLowerCase();
      if (a.slice(0, 8) === SEAL && refused === 0) { refused = 1; return Promise.resolve('6a80'); }
      if (a.slice(0, 8) === SEAL) sealedAgain = true;
      if (a.slice(0, 8) === 'b0440100' && refused && !sealedAgain) noncesAfter += 1;
      return send2(apdu);
    };
    let asked = 0;
    const answer2 = H2.phone.answer.bind(H2.phone);
    H2.phone.answer = (win, m) => { if (m && m.action === 'cardOwnerC' && m.pinKey) asked += 1; return answer2(win, m); };
    const set2 = await H2.W.cardSetUp(card2, { pin: '1234', recoverable: true }).then(() => 'set up', (e) => 'refused: ' + why(e));
    card2.send = send2; H2.phone.answer = answer2;
    const c2 = await wordsC(H2, card2.key);
    ok(set2 === 'set up' && refused === 1 && sealedAgain && noncesAfter === 1 && asked === 2 && card2.state.owner && card2.state.c === c2,
       '6  a first seal the card refuses 6A80: the second try asks the PIN key and native again, and the card ends claimed with the c from the words',
       JSON.stringify({ set2, refused, noncesAfter, asked, owner: !!card2.state.owner }));
  }

  console.log('\n' + (failed ? failed + ' flashcard-owner-c-sealed check(s) failed' : 'all flashcard-owner-c-sealed checks pass'));
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
