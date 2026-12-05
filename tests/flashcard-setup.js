'use strict';
/* flashcard-setup.js — reading a card and making a new one this phone's.
 *
 *     node tests/flashcard-setup.js
 *
 * The card here is the model (tests/flashcard-card.js), which answers as the
 * applet does (tests/flashcard-model.js). Little money moves in this suite
 * (only in its last part, what a payment waits): it is the card's own state,
 * the PIN, the daily limit, the owner, and what the phone writes down about a
 * card before it trusts it with any.
 *
 * A new card has no owner and is open: it takes a PIN and a record from anybody
 * and cannot be loaded. Set-up gives it a PIN, its record (its mint, and the key
 * that can take its money back) and, last, this phone as its owner, which is native's
 * public key for the card; the owner's private key never reaches the page. It
 * asks for no limit. Changing the PIN and setting the limit are the owner's, by
 * proof, and no PIN is typed for them.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { cardOwnerScalar, p256Public } = require('./harness');
const { funded, newCard, why, MINT, OTHER_WORDS, PHONE_WORDS, CARD_V, waitAskings } = require('./flashcard-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};

const hexOfPin = (pin) => Buffer.from(pin, 'latin1').toString('hex');
// a real block header (the network's tip on a day in 2026, as tests/flashcard-clock.js names it), whose time is a card's clock once shown
const TIP = { time: 1791614069,
  hex: '00c02133b973a14eab498ae41fd2054685e7250b36c4bd758ca801000000000000000000ba4fd6d57bfebf73fcf0552a92d5430b78b735cf59c6c58243b2fc48d4669b5a75dcc96af01e021736a8ee8c' };
const insOf = (card) => card.sent.filter((a) => a.slice(0, 2) === 'b0').map((a) => a.slice(2, 4));

(async () => {
  const P = await funded({}, 0);
  const W = P.W;
  const seed = Buffer.from(P.phone.toSeed(PHONE_WORDS));

  /* ---- a new card -------------------------------------------------------- */
  const card = newCard(P);
  const seen = await W.cardLook(card);
  ok(seen.key === card.key && seen.info.pin === 'none' && !seen.info.hasRecord && seen.balance === 0 && seen.info.slots === 128,
     'a new card says it is new: no PIN, no record, nothing on it, 128 places', JSON.stringify(seen.info));
  ok(seen.info.format === 4 && seen.info.limit === 0 && !seen.info.owner && seen.info.windowStart === 0 && seen.info.spentToday === 0,
     'in format 4, with no limit and no owner', JSON.stringify(seen.info));
  ok(card.sent.some((a) => a.slice(2, 4) === '15'), 'and is made to prove it holds its key');

  /* ---- not a card, or not the card it says ------------------------------- */
  // 6A82 to the 2.3 name is what a card of older software answers: it is told it needs an update, and asked nothing more
  {
    const sent = [];
    const old = { send: (a) => { sent.push(a); return Promise.resolve('6a82'); } };
    ok((await why(W.cardLook(old))) === 'needs-update' && sent.length === 1, 'a card that does not answer to the 2.3 name needs an update, and is asked nothing more', sent.length + ' sent');
  }
  ok((await why(W.cardLook({ send: () => Promise.resolve('6d00') }))) === 'not-a-card', 'something that answers the name with any other refusal is not a card');
  ok((await why(W.cardLook({ send: () => Promise.reject(new Error('x')) }))) === 'gone', 'a card that answers nothing has gone');
  {
    // a pretend card: it relays a real card's answers and cannot sign for its key
    const real = newCard(P);
    const liar = { send: (a) => real.send(a).then((r) => (a.slice(2, 4) === '15' ? '00'.repeat(80) + '9000' : r)) };
    ok((await why(W.cardLook(liar))) === 'not-a-card', 'a card that cannot sign for the key it shows is refused');
    const other = newCard(P);
    await other.send('00a404000bf04341534855434152440100');
    const swap = { send: (a) => (a.slice(2, 4) === '15' ? other.send(a) : real.send(a)) };
    real.tap();
    ok((await why(W.cardLook(swap))) === 'not-a-card', 'and so is one whose proof was signed by another card’s key');
  }

  /* ---- the software it says it is ---------------------------------------- */
  {
    // the same card, saying another version when it is chosen (the first two bytes of its answer); nothing else is changed
    /* (`info`: GET_INFO says the same software as the choosing, as a real card of that software does; else a 2.3's own. The phone holds
     * the two to one major and minor, outside review of Build 32, M7) */
    const says = (major, minor, info) => {
      // (a card of 2.3 underneath, whatever the run's cards are: what is tried is the phone's reading of the choosing)
      const real = newCard(P, undefined, { version: '2.3' });
      const v = ('0' + major.toString(16)).slice(-2) + ('0' + minor.toString(16)).slice(-2);
      const sent = [];
      return { sent, send: (a) => { sent.push(a); return real.send(a).then((r) => (a.slice(0, 8) === '00a40400' && r.slice(-4) === '9000' ? v + '9000'
        : (info && a.slice(0, 6) === 'b00104' && r.slice(-4) === '9000' ? v + r.slice(4) : r))); } };
    };
    // 02 00 to 02 02: a card that needs an update; another major, or none, is no card; either way nothing more is asked of it
    // (major 03 is software 3.0, read at any minor: the card program's D205)
    for (const [major, minor, name, kind] of [[2, 0, '2.0', 'needs-update'], [2, 1, '2.1', 'needs-update'], [2, 2, '2.2', 'needs-update'],
                                             [1, 0x19, '1.25', 'not-a-card'], [4, 0, '4.0', 'not-a-card'], [0, 3, '0.3', 'not-a-card']]) {
      const c = says(major, minor);
      const e = await W.cardLook(c).then(() => null, (x) => x);
      ok(!!e && e.card === kind && c.sent.length === 1,
         'a card that says it is software ' + name + ' is refused (' + kind + ') with nothing more asked of it', e ? e.card + ' ' + e.message + ' ' + c.sent.length : 'read');
    }
    // a card that says 3.1 when chosen and 2.3 in its GET_INFO is no card: the two are one software, and nothing is asked after GET_INFO
    {
      const c = says(3, 1);
      const e = await W.cardLook(c).then(() => null, (x) => x);
      ok(!!e && e.card === 'not-a-card' && c.sent.length === 2 && c.sent[1].slice(0, 8) === 'b0010400',
         'a card that says 3.1 when chosen and 2.3 when asked what it is is refused (not-a-card) after GET_INFO', e ? e.card + ' ' + c.sent.length : 'read');
    }
    // a card that says 2.4 when chosen and 2.3 when asked what it is: refused after GET_INFO (a relay can change the one, M7)
    {
      const c = says(2, 4);
      const e = await W.cardLook(c).then(() => null, (x) => x);
      ok(!!e && e.card === 'not-a-card' && c.sent.length === 2, 'a card that says 2.4 when chosen and 2.3 when asked what it is is refused (not-a-card) after GET_INFO',
         e ? e.card + ' ' + c.sent.length : 'read');
    }
    // 02 03 and any later minor, said the same both times: read, its limits asked with P1 = 4
    for (const [minor, name] of [[0x03, '2.3'], [0x04, '2.4'], [0xe1, '2 with 0xE1'], [0xff, '2 with 0xFF']]) {
      const c = says(2, minor, true);
      const got = await W.cardLook(c).then((x) => x, (x) => x);
      ok(!!got && !!got.key && !!got.info && c.sent.some((a) => a.slice(0, 8) === 'b0010400'),
         'a card that says it is software ' + name + ' is read: its limits asked with P1 = 4', got && got.card ? got.card + ' ' + got.message : '');
    }
  }

  /* ---- set-up, recoverable ---------------------------------------------- */
  ok((await why(W.cardSetUp(card, { pin: '12', recoverable: true }))) === 'bad-pin', 'a PIN of two digits is refused before the card is told anything');
  ok((await why(W.cardSetUp(card, { pin: '12a4', recoverable: true }))) === 'bad-pin', 'and one that is not digits');
  ok(card.state.pinState === 0, 'the card still has no PIN');
  card.tap();
  const mine = await W.cardSetUp(card, { pin: '1234', recoverable: true });
  ok(mine.info.pin === 'set' && mine.info.hasRecord && mine.record.mint === MINT && mine.record.unit === 'sat',
     'a card set up has its PIN and says which mint it is for', JSON.stringify(mine.record));
  ok(mine.info.owner === true && mine.info.limit === 0 && mine.record.limit === 0,
     'and an owner, and no limit: set-up asks for none and a new card has none', JSON.stringify({ owner: mine.info.owner, limit: mine.info.limit }));
  ok(mine.record.timeKey === undefined && !Object.prototype.hasOwnProperty.call(W, 'cardTimeKey'),
     'and no key to check a time against: the wallet has none to write, and the record read has none');
  {
    // the owner goes in last, so that no step before it needs a proof, and no limit is set: one tap
    // (each PIN goes sealed to the PIN key the card gives with a nonce, GET_NONCE P1 = 1, just before it)
    const ins = insOf(card);
    const at = ins.lastIndexOf('41');
    /* (2.3: and the holder's numbers in SET_LIMIT_PIN, written at every set-up with the no-PIN window off, then the PIN key again for
     * the envelope of the card's c from this phone's words, SET_OWNER P1 = 1, and the claim) */
    /* (3.1, D234: the first SET_PIN stands as the PIN given, so no VERIFY_PIN, and no PIN key's nonce before it, follows) */
    /* (and the c sealed to the PIN key heard before SET_PIN, not asked for again before SET_OWNER P1 = 1: the card makes it only at its
     * set-up and a reset, neon audit PERF-CARD-12) */
    const wantOrder = /^3\.[12]$/.test(CARD_V) ? '44,41,32,33,43,43' : '44,41,44,40,32,33,43,43';
    ok(at >= 1 && ins.slice(at - 1, at - 1 + wantOrder.split(',').length).join() === wantOrder, 'in the order PIN, PIN checked, record, numbers, the c, owner, each PIN sealed to the card’s PIN key (3.1: the PIN is given by its first SET_PIN)', ins.slice(at - 1, at + 8).join());
    const cmds = card.sent.filter((a) => a.slice(0, 2) === 'b0');
    const until = cmds.slice(0, at + 5).map((a) => a.slice(2, 6));
    ok(!until.some((a) => a.slice(0, 2) === '34' || a.slice(0, 2) === '45' || a === '4400'),
       'with no limit set, and no nonce asked for an owner’s proof: nothing before the owner is given needs a proof', until.join());
    // the owner is native's public key for this card, from this phone's words and the card's key, and the same on any phone that has the words
    const want = p256Public(cardOwnerScalar(seed, card.key));
    ok(card.state.owner === want, 'the owner the card holds is the P-256 public key of the key derived from the seed and the card’s key', String(card.state.owner).slice(0, 12));
    ok(!card.sent.some((a) => a.indexOf(PHONE_WORDS.split(' ')[0]) >= 0), 'and nothing the card was sent holds the words');
    // the page never held the private key, nor any secret from the seed: no answer of the phone has one in it
    const scalar = cardOwnerScalar(seed, card.key).toString(16).padStart(64, '0');
    const raw = crypto.createHmac('sha256', seed).update(Buffer.concat([Buffer.from('CashuCard/owner\0', 'latin1'), Buffer.from(card.key, 'hex')])).digest('hex');
    const heard = P.phone.said.map((x) => x.text).join('\n');
    ok(!heard.includes(scalar) && !heard.includes(raw) && !heard.includes(seed.toString('hex')), 'no answer the phone gave the page holds the owner’s private key, the secret it came from, or the seed');
    ok(!P.phone.said.some((x) => /"(secret|priv|privkey|seed)"/.test(String(x.text)) && x.action.indexOf('card') === 0), 'and no answer of a card action has a field for one');
    const asked = new Set(P.phone.asks.map((a) => a.action).filter((a) => /^card/.test(a)));
    // (and, 2.3, the card's secret c kept in the phone's keychain and read back from it: keys per load, CardSecrets.swift)
    // (and its c from these words, sealed to the card's PIN key, and the n of the c it gave back: cardOwnerC, CardOwnerC.swift)
    ok([...asked].every((a) => ['cardOwnerKey', 'cardOwnerSign', 'cardSecretKeep', 'cardSecretRead', 'cardOwnerC'].includes(a)) && asked.has('cardSecretKeep'),
       'the page asked native for a card’s owner key and a signature, and to keep the card’s secret, and for nothing else', [...asked].join());
    ok(!P.phone.asks.some((a) => a.action === 'cardOwner'), 'and the action that once handed it a secret is not asked');
  }
  const known = W.cardsKnown()[card.key] || {};
  ok(/^0[23][0-9a-f]{64}$/.test(mine.record.refundKey) && known.refundKey === mine.record.refundKey && known.refundIndex >= 0,
     'a recoverable card carries a key of this phone’s, and the phone has written down which', JSON.stringify(known));
  {
    // that key is one the phone derives from its words at the index kept
    const got = await new Promise((res) => {
      const id = 'k' + Math.random();
      const done = P.window.FoxyWallet._scanResult;
      P.window.FoxyWallet._scanResult = function (i, text, err) { if (i === id) { P.window.FoxyWallet._scanResult = done; res(text); return; } return done.apply(this, arguments); };
      P.window.FoxyStore.post({ id, action: 'p2pkKey', index: known.refundIndex });   // as the page posts: through its store
    });
    let pub = '';
    try { pub = JSON.parse(got).pubkey; } catch (e) {}
    ok(String(pub).toLowerCase() === known.refundKey, 'and it is the key the phone’s words give at that index', String(pub).slice(0, 12));
  }
  card.tap();
  ok((await why(W.cardSetUp(card, { pin: '1234', recoverable: true }))) === 'set-up', 'a card that has an owner is not set up again');

  /* ---- the signed time is gone ---------------------------------------------------- */
  {
    ok(!fs.existsSync(path.join(__dirname, '..', 'Foxy', 'Flashcard', 'CardTime.swift')), 'the app has no signer of a card’s time: no private key for one is built into it');
    ok(!P.phone.asks.some((a) => a.action === 'cardTime'), 'and the page never asks the phone for one');
  }

  /* ---- set-up, as cash ---------------------------------------------------
   * Every card is set up recoverable unless the caller says `recoverable: false`, which no screen does: the first case
   * here, with nothing said, is recoverable, and a card that is cash is made only by asking for it. */
  {
    const plain = newCard(P);
    const c0 = await W.cardSetUp(plain, { pin: '0000' });
    ok(/^0[23][0-9a-f]{64}$/.test(c0.record.refundKey) && !!W.cardsKnown()[plain.key],
       'a card set up with nothing said is recoverable: its record names this phone’s key, and the phone keeps it', JSON.stringify({ refund: c0.record.refundKey.slice(0, 8) }));
  }
  const cash = newCard(P);
  const c2 = await W.cardSetUp(cash, { pin: '0000', recoverable: false });
  ok(c2.record.refundKey === '' && !W.cardsKnown()[cash.key], 'a card set up as cash carries no key of anybody’s, and nothing is kept about it', JSON.stringify(c2.record));
  ok(c2.mine === true, 'and the phone that set it up is its owner, as the card says when asked', String(c2.mine));

  /* ---- a set-up cut off: a card with a PIN and no owner keeps its PIN, and is set up again only after a reset by it (2.3) -- */
  const half = newCard(P);
  half.leaveAfter(8);     // the six commands of a look of an empty card (select, info, the phone's time, key, proof, record), the PIN key and SET_PIN, then gone before the PIN is checked
  const gap = await why(W.cardSetUp(half, { pin: '5555' }));
  ok(gap === 'gone' && half.state.pinState === 1 && !half.state.owner && !half.state.record.set, 'a card taken away right after its PIN was set has a PIN, and no record and no owner', gap);
  half.tap();
  const stuck = await W.cardPrepare(await W.cardLook(half), 100).then(() => null, (e) => e);
  ok(stuck && stuck.card === 'no-record' && W.cardOwed().length === 0, 'it cannot be loaded, and no money is made for it', stuck && stuck.message);
  half.tap();
  const halfOther = await W.cardSetUp(half, { pin: '6666' }).then(() => null, (e) => e);
  ok(halfOther && halfOther.card === 'wrong-pin' && halfOther.waits === true && halfOther.tries === undefined && half.state.pin === hexOfPin('5555') && !half.state.owner,
     'tapped again with another PIN, it is a wrong PIN that waits, not one that counts down: the card keeps its own', halfOther && halfOther.message);
  half.tap();
  const halfKey = half.key;
  const resumed = await W.cardSetUp(half, { pin: '5555' });
  ok(resumed.info.pin === 'set' && resumed.info.hasRecord && resumed.info.owner && half.state.pin === hexOfPin('5555') && half.key !== halfKey,
     'tapped again with its own PIN, the card is reset by it (through the wait the wrong one left) and set up as new under that PIN');
  const cut = newCard(P);
  // a look, the PIN key, SET_PIN (2.3: and the PIN key and VERIFY_PIN), SET_CARD, SET_LIMIT and (3.1) the c, then gone before the owner is given
  cut.leaveAfter(/^3\.[12]$/.test(CARD_V) ? 11 : 12);
  const first = await why(W.cardSetUp(cut, { pin: '4321', recoverable: true }));
  ok(first === 'gone' && cut.state.pinState === 1 && !cut.state.owner && cut.state.record.set, 'a card taken away before its owner was given has its PIN and its record and no owner', first);
  // a PIN on a card with a record is kept: the set-up tried again with another is a wrong PIN that changes nothing
  cut.tap();
  const other = await why(W.cardSetUp(cut, { pin: '9999', recoverable: true }));
  ok(other === 'wrong-pin' && cut.state.pin === hexOfPin('4321') && !cut.state.owner, 'tapped again with another PIN, it is a wrong PIN, and the card keeps its own and has no owner', other);
  cut.tap();
  const done = await W.cardSetUp(cut, { pin: '4321', recoverable: true });
  ok(done.info.hasRecord && done.info.owner && cut.state.pin === hexOfPin('4321') && cut.state.tries === 3 && done.record.refundKey === W.cardsKnown()[cut.key].refundKey,
     'and with its own PIN the set-up is finished, with the key first written down for it');

  /* ---- a card with a PIN and no owner: set up by something else ------------------ */
  const foreign = newCard(P);
  await foreign.send('00a404000bf043415348554341524401');
  ok((await foreign.send('b04100000431323334')) === '9000', 'a reader that knows nothing of owners gives a card a PIN');
  foreign.tap();
  const notIts = await why(W.cardSetUp(foreign, { pin: '5678' }));
  ok(notIts === 'wrong-pin' && foreign.state.pin === hexOfPin('1234') && !foreign.state.owner, 'a PIN on it is kept (2.3): set up with another, it is a wrong PIN and nothing changes', notIts);
  foreign.tap();
  const taken = await W.cardSetUp(foreign, { pin: '1234' });
  ok(taken.info.owner && foreign.state.pin === hexOfPin('1234') && taken.mine === true, 'and with the PIN it has, this phone resets it by that PIN and sets it up: until then it is nobody’s');

  /* ---- a card with another phone's owner --------------------------------------- */
  const O = await funded({ words: OTHER_WORDS }, 0);
  {
    const theirs = newCard(P);
    await O.W.cardSetUp(theirs, { pin: '2468' });
    theirs.tap();
    const again = await why(W.cardSetUp(theirs, { pin: '1111' }));
    ok(again === 'set-up' && theirs.state.pin === hexOfPin('2468'), 'a card that is another phone’s is not set up by this one, empty or not: nothing was written', again);
    theirs.tap();
    const look = await W.cardLook(theirs, { mine: true });
    ok(look.info.owner === true && look.mine === false, 'and says, when asked, that this phone is not its owner', String(look.mine));
    theirs.tap();
    const forOwn = await W.cardLook(theirs);
    ok(forOwn.mine === undefined, 'a till does not ask');
  }

  /* ---- the PIN, by the owner ------------------------------------------------------ */
  card.tap();
  const before = card.sent.length;
  ok((await W.cardChangePin(card, { newPin: '246810' })) === true && card.state.pin === hexOfPin('246810'), 'the owner changes the PIN with the new one only: no old PIN is asked for');
  ok(!card.sent.slice(before).some((a) => a.slice(0, 2) === 'b0' && a.slice(2, 4) === '40'), 'and the PIN is not sent to the card at all');
  ok((await why(W.cardChangePin(card, { newPin: '12' }))) === 'bad-pin', 'a new PIN is 4 to 8 digits');
  card.tap();
  ok((await why(W.cardWrite(card, { pin: '1234' }))) === 'wrong-pin', 'the old PIN no longer opens the card');
  card.tap();
  ok((await W.cardWrite(card, { pin: '246810' })).card.info.tries === 3, 'and the new one does');

  /* ---- the daily limit, by the owner ------------------------------------------------ */
  // the card's clock is the time in the newest block header it has been shown: this one is a real block's
  card.tap();
  await card.send('00a404000bf04341534855434152440100');
  ok((await card.send('b0360000' + '50' + TIP.hex + '04')).slice(-4) === '9000', 'the card is shown a block header');
  card.tap();
  const b2 = card.sent.length;
  const lim = await W.cardSetLimit(card, { sats: 5000 });
  ok(lim.info.limit === 5000 && lim.record.limit === 5000 && lim.info.now === TIP.time && lim.info.windowStart === TIP.time && lim.info.spentToday === 0,
     'the owner sets the limit, and a day begins at the card’s clock with nothing spent', JSON.stringify({ limit: lim.info.limit, start: lim.info.windowStart, now: lim.info.now }));
  ok(!card.sent.slice(b2).some((a) => a.slice(2, 4) === '40'), 'with no PIN sent');
  ok(lim.day.limited && lim.day.limit === 5000 && lim.day.left === 5000 && lim.day.spent === 0, 'and the card’s day is read as the whole limit left', JSON.stringify(lim.day));
  card.tap();
  ok((await W.cardSetLimit(card, { sats: 0 })).info.limit === 0, 'a limit of nothing is no limit: the way to remove one');
  card.tap();
  ok((await why(W.cardSetLimit(card, { sats: -5 }))) === 'bad-limit' && (await why(W.cardSetLimit(card, { sats: 4294967296 }))) === 'bad-limit', 'and there is none below nothing or above what a card holds');
  card.tap();
  ok((await W.cardSetLimit(card, { sats: 4294967295 })).info.limit === 4294967295, 'any amount the card can hold is one');
  card.tap();
  await W.cardSetLimit(card, { sats: 800 });

  /* ---- who may change the PIN and the limit ------------------------------------------ */
  {
    // the owner is this phone's words, and nobody else's
    card.tap();
    const theirs = await O.W.cardChangePin(card, { newPin: '1357' }).then(() => null, (e) => e);
    ok(theirs && theirs.card === 'not-owner' && card.state.pin === hexOfPin('246810') && card.state.tries === 3,
       'a phone with other words cannot change the PIN, and it costs the card no try', theirs && theirs.message);
    ok(/seed phrase/.test(theirs.message) && /cannot change the card/.test(theirs.message), 'and is told so in plain words', theirs.message);
    card.tap();
    const upLimit = await O.W.cardSetLimit(card, { sats: 0 }).then(() => null, (e) => e);
    ok(upLimit && upLimit.card === 'not-owner' && card.state.record.limit === 800 && card.state.tries === 3, 'nor can it remove the limit', upLimit && upLimit.message);
    card.tap();
    // a phone restored from the same twelve words is the owner again
    const N = await funded({ words: PHONE_WORDS }, 0);
    ok((await N.W.cardChangePin(card, { newPin: '1357' })) === true && card.state.pin === hexOfPin('1357'), 'a new phone restored from the same twelve words can change the PIN');
    card.tap();
    ok((await N.W.cardSetLimit(card, { sats: 900 })).info.limit === 900, 'and set the limit');
    // the wrong proof is no wrong PIN: three of them and the card is no worse
    for (let i = 0; i < 3; i++) { card.tap(); await why(O.W.cardChangePin(card, { newPin: '2468' })); }
    ok(card.state.tries === 3 && card.state.pinState === 1, 'wrong proofs three times over leave the card’s tries as they were');
    // a card with no owner has nobody to change anything
    const nobody = newCard(P);
    await nobody.send('00a404000bf043415348554341524401');
    await nobody.send('b04100000431323334');
    nobody.tap();
    const none = await W.cardChangePin(nobody, { newPin: '5678' }).then(() => null, (e) => e);
    ok(none && none.card === 'no-owner' && nobody.state.pin === '31323334', 'a card with no owner cannot have its PIN changed, and says that it has none', none && none.message);
  }

  /* ---- the allowance is gone from the page ------------------------------------------- */
  ok(!W.cardSetAllowance && typeof W.cardSetLimit === 'function', 'the wallet has no call that sets an allowance, and one that sets the daily limit');

  /* ---- blocked, and unblocked by the owner ------------------------------------------- */
  const doomed = newCard(P);
  await W.cardSetUp(doomed, { pin: '1111', recoverable: true });
  const said = [];
  for (let i = 0; i < 4; i++) { doomed.tap(); said.push(await W.cardWrite(doomed, { pin: '2222' }).then(() => 'ok', (e) => e.card + (e.tries !== undefined ? ':' + e.tries : ''))); }
  ok(said.join(' ') === 'wrong-pin:2 wrong-pin:1 blocked:0 blocked:0', 'three wrong PINs block the card, and it says so each time after', said.join(' '));
  doomed.tap();
  ok((await why(W.cardWrite(doomed, { pin: '1111' }))) === 'blocked', 'the right PIN does not open a blocked card');
  doomed.tap();
  const b = await W.cardLook(doomed, { mine: true });
  ok(b.info.pin === 'blocked' && b.info.tries === 0 && b.key === doomed.key, 'but it still says what it is, for the phone that can take its money back');
  ok(b.mine === true, 'and, to the phone that owns it, that it is its owner');
  doomed.tap();
  ok((await W.cardChangePin(doomed, { newPin: '3333' })) === true && doomed.state.pinState === 1 && doomed.state.tries === 3,
     'and the owner’s CHANGE PIN unblocks it, with no old PIN: that is UNBLOCK');
  doomed.tap();
  ok((await W.cardWrite(doomed, { pin: '3333' })).card.info.pin === 'set', 'and the new PIN works');

  /* ---- a tap, through the phone ------------------------------------------- */
  {
    const tapped = newCard(P);
    P.nfc = tapped;
    P.sheet.length = 0;
    const got = await W.cardSession('Hold the card to the top of the phone', (link) => W.cardLook(link));
    ok(got.key === tapped.key && P.sheet.join(' | ') === 'begin: Hold the card to the top of the phone | end: Done. See the screen.',
       'a tap opens the phone’s sheet, reads the card through it and closes it', P.sheet.join(' | '));
    P.sheet.length = 0;
    const refused = await W.cardSession('Hold the card', (link) => W.cardSetLimit(link, { sats: 1 })).then(() => null, (e) => e);
    // (a refusal the app's screen explains ends the sheet with its tick and "Card read", not in red)
    ok(refused && refused.card === 'no-owner' && P.sheet.join(' | ') === 'begin: Hold the card | error: See the screen.',
       'what the card refuses comes back as it was, and the sheet closes with the "!" and "See the screen." for the screen to explain', P.sheet.join(' | '));
    P.sheet.length = 0;
    // set once the tap has begun: the card arriving is what clears what it was told before
    const left = await W.cardSession('Hold the card', (link) => { tapped.leaveAfter(3); return W.cardLook(link); }).then(() => null, (e) => e);
    ok(left && left.card === 'gone' && /error: Card taken away too soon\./.test(P.sheet.join(' | ')), 'a card taken away mid-tap is said so', P.sheet.join(' | '));
    // and so, in red, is a card not held long enough (6A98) or taken away before it signed for all of it: the card going wrong, not a refusal
    for (const code of ['keep-holding', 'partial']) {
      P.sheet.length = 0;
      const e2 = await W.cardSession('Hold the card', () => Promise.reject(Object.assign(new Error('The card was not held long enough.'), { card: code }))).then(() => null, (e) => e);
      ok(e2 && e2.card === code && /^begin: Hold the card \| error: /.test(P.sheet.join(' | ')) && !/Card read/.test(P.sheet.join(' | ')),
         'a card taken away too soon (' + code + ') ends the sheet in red, not with the tick of a refusal', P.sheet.join(' | '));
    }
    // and so is a card that is not what it claims: a fake, a bad signature or the wrong signer, pieces a copy has spent
    for (const code of ['fake', 'bad-signature', 'wrong-signer', 'spent']) {
      P.sheet.length = 0;
      const e3 = await W.cardSession('Hold the card', () => Promise.reject(Object.assign(new Error('This card is not what it claims.'), { card: code }))).then(() => null, (e) => e);
      ok(e3 && e3.card === code && /^begin: Hold the card \| error: /.test(P.sheet.join(' | ')) && !/Card read/.test(P.sheet.join(' | ')),
         'a card that is not what it claims (' + code + ') ends the sheet in red, never with a tick', P.sheet.join(' | '));
    }
    P.nfc = null;
    ok((await why(W.cardSession('Hold the card', (link) => W.cardLook(link)))) === 'cancelled', 'a sheet dismissed with no card is a tap that was not made');
    P.nfc = 'off';
    ok((await why(W.cardSession('Hold the card', (link) => W.cardLook(link)))) === 'no-nfc', 'and a phone that cannot read a card says that');
  }

  /* ---- the card maker's record: the design a card is printed in, on the chip before it is set up --------------------------
   * The encoder (bulk encoding, before printing) writes the shortest record a card takes: a unit of sats, no refund key, the mint
   * "-" (one character, which no mint's address is: the card refuses a mint of none) and the design. The phone reads such a card as
   * new, in that design, and set-up writes its own mint over the record and keeps the design. */
  {
    const maker = (design) => 'b0320000' + '68' + '00' + '00'.repeat(33) + '00'.repeat(65) + '01' + '2d' + Buffer.from(design, 'latin1').toString('hex');
    const printed = newCard(P);
    await printed.send('00a404000bf04341534855434152440100');
    ok((await printed.send(maker('EL1'))).slice(-4) === '9000' && printed.state.record.set && printed.state.record.mint === '-' && printed.state.record.design === 'EL1',
       'a blank card takes the card maker’s record from anyone: the mint "-" and the design EL1');
    ok((await printed.send('b0320000' + '65' + '00' + '00'.repeat(33) + '00'.repeat(65) + '00' + Buffer.from('EL1', 'latin1').toString('hex'))).slice(-4) === '6700',
       'and refuses one with no mint at all (6700): "-" is the shortest record it takes');
    printed.tap();
    const fresh = await W.cardLook(printed);
    ok(fresh.info.setUp === false && fresh.info.hasRecord === false && fresh.info.recordSet === true && fresh.record.factory === true
       && fresh.record.mint === '' && fresh.design === 'EL1',
       'read by a phone, it is new and names no mint, in the design it was printed in (the card’s own word that it has a record kept apart)',
       JSON.stringify({ setUp: fresh.info.setUp, hasRecord: fresh.info.hasRecord, recordSet: fresh.info.recordSet, mint: fresh.record.mint, design: fresh.design }));
    printed.tap();
    const made = await W.cardSetUp(printed, { pin: '2580', design: '001' });
    ok(made.info.setUp && made.info.hasRecord && made.record.mint === MINT && printed.state.record.mint === MINT && printed.state.record.design === 'EL1' && made.design === 'EL1',
       'set up with the app’s 001, it keeps EL1: the record is this phone’s mint, with the design the card named', JSON.stringify([printed.state.record.mint, printed.state.record.design]));
    printed.tap();
    ok((await W.cardLook(printed)).design === 'EL1', 'and reads EL1 afterwards');
    // one with no design on it is given the app's own
    const plain = newCard(P);
    plain.tap();
    const plainMade = await W.cardSetUp(plain, { pin: '2580', design: '001' });
    ok(plain.state.record.design === '001' && plainMade.design === '001', 'a card that names none is set up in the app’s 001, three digits on the chip', plain.state.record.design);
    // a set-up cut off after its PIN and before its record: the card keeps that PIN (it has a record, the maker's), and the same set-up tried again finishes it under it
    const cut = newCard(P);
    await cut.send('00a404000bf04341534855434152440100');
    await cut.send(maker('EL1'));
    cut.tap();
    cut.leaveBefore('32', 1);
    ok((await why(W.cardSetUp(cut, { pin: '2580', design: '001' }))) === 'gone' && cut.state.pinState === 1 && cut.state.record.mint === '-' && !cut.state.owner,
       'a set-up cut off before its record leaves a PIN on the maker’s record, and no owner');
    cut.tap();
    const cutSeen = await W.cardLook(cut);
    ok(cutSeen.info.setUp === false && cutSeen.info.hasRecord === false && cutSeen.info.recordSet === true && cutSeen.info.pinSet === true,
       'it reads as a set-up not finished, not as a holder’s card at a mint called "-"', JSON.stringify({ setUp: cutSeen.info.setUp, hasRecord: cutSeen.info.hasRecord }));
    cut.tap();
    const cutMade = await W.cardSetUp(cut, { pin: '2580', design: '001' });
    ok(cutMade.mine === true && !!cut.state.owner && cut.state.record.mint === MINT && cut.state.record.design === 'EL1',
       'and the same set-up tried again finishes it after a reset by that PIN, at this phone’s mint, still EL1', JSON.stringify([cut.state.record.mint, cut.state.record.design]));
    /* a stranger on the shelf gives a printed card a PIN (SET_PIN, plain): its buyer, who never knew it, still sets it up in one tap (red
     * team 2026-11-19, card set-up 2; the keeper's A of 2026-11-13): the PIN typed is tried until the card forgets the stranger's (three
     * wrong in a row), then given to it as its PIN, and the set-up goes on under it */
    const shelf = newCard(P);
    await shelf.send('00a404000bf04341534855434152440100');
    await shelf.send(maker('EL1'));
    shelf.tap();
    await shelf.send('00a404000bf04341534855434152440100');
    const stranger = (await shelf.send('b0410000' + '04' + hexOfPin('0000'))).slice(-4);
    shelf.tap();
    shelf.sent.length = 0;
    const bought = await W.cardSetUp(shelf, { pin: '2580', design: '001' }).then((x) => x, (e) => e);
    ok(stranger === '9000' && bought.mine === true && !!shelf.state.owner && shelf.state.record.mint === MINT && shelf.state.record.design === 'EL1'
       && shelf.sent.filter((a) => a.slice(2, 4) === '40').length >= 3,
       'a printed card a stranger gave a PIN is set up by its buyer in one tap: the stranger’s PIN forgotten after three wrong tries, the buyer’s given in its place',
       JSON.stringify({ refused: bought.card, owner: !!shelf.state.owner, mint: shelf.state.record.mint }));
    shelf.tap();
    ok(((await W.cardLook(shelf, { mine: true })).info.pin === 'set') && shelf.state.pin === hexOfPin('2580'), 'and its PIN is the buyer’s');
    /* (the keeper, 2026-12-04, card 3.3 candidate 14) a card of 3.3 with no owner never replaces a forgotten PIN: the buyer's set-up of
     * a printed card a stranger gave a PIN is refused as a wrong PIN, no SET_PIN is sent, and the stranger's PIN stays */
    const shelf33 = newCard(P, undefined, { version: '3.3' });
    await shelf33.send('00a404000bf04341534855434152440100');
    await shelf33.send(maker('EL1'));
    shelf33.tap();
    await shelf33.send('00a404000bf04341534855434152440100');
    await shelf33.send('b0410000' + '04' + hexOfPin('0000'));
    shelf33.tap();
    shelf33.sent.length = 0;
    const bought33 = await why(W.cardSetUp(shelf33, { pin: '2580', design: '001' }));
    ok(bought33 !== 'went through' && !shelf33.state.owner && shelf33.state.pin === hexOfPin('0000') && !shelf33.sent.some((a) => a.slice(2, 4) === '41'),
       'a 3.3 card a stranger gave a PIN is not taken over: no SET_PIN sent, its PIN kept, the set-up refused (' + bought33 + ')', JSON.stringify({ why: bought33, owner: !!shelf33.state.owner }));
    // and the card itself refuses it: three wrong tries, then SET_PIN with no PIN given is 6982 on 3.3 (the stand-in, candidate 14's rule)
    shelf33.tap();
    await shelf33.send('00a404000bf04341534855434152440100');
    const sp33 = (await shelf33.send('b0410000' + '04' + hexOfPin('2580'))).slice(-4);
    ok(sp33 === '6982' && shelf33.state.pin === hexOfPin('0000'), 'and a 3.3 card answers 6982 to a new PIN with its PIN not given, after three wrong tries', sp33);
    // and the same for SET UP FOR SOMEONE (a holder with no phone)
    const shelf2 = newCard(P);
    await shelf2.send('00a404000bf04341534855434152440100');
    await shelf2.send(maker('EL1'));
    shelf2.tap();
    await shelf2.send('00a404000bf04341534855434152440100');
    await shelf2.send('b0410000' + '04' + hexOfPin('0000'));
    shelf2.tap();
    const forThem = await W.cardSetUpFor(shelf2, { pin: '2580' }).then(() => 'set up', (e) => why(Promise.reject(e)));
    ok(forThem === 'set up' && shelf2.state.pin === hexOfPin('2580') && !shelf2.state.owner && shelf2.state.record.mint === MINT,
       'and set up for a holder with no phone the same way', String(forThem));
    // a card a holder set up with no phone (a record of its own, not the maker's) keeps its PIN: a wrong one is only a wrong PIN
    const held = newCard(P);
    held.tap();
    await W.cardSetUpFor(held, { pin: '1111' });
    held.tap();
    const notMine = await why(W.cardSetUp(held, { pin: '2580', design: '001' }));
    held.tap();
    const notMine2 = await why(W.cardSetUp(held, { pin: '2580', design: '001' }));
    held.tap();
    const notMine3 = await why(W.cardSetUp(held, { pin: '2580', design: '001' }));
    ok([notMine, notMine2, notMine3].every((x) => x === 'wrong-pin') && held.state.pin === hexOfPin('1111') && !held.state.owner,
       'a card set up for its holder keeps the holder’s PIN however many wrong ones are typed', JSON.stringify([notMine, notMine2, notMine3]));
  }

  /* ---- the keeper's yes, asked before the card is held up ------------------- */
  /* Every owner's command but a top-up is signed only against a yes the phone asks itself, before the tap (cardOwnerApprove,
   * NativeSeedBridge.swift). What the page sends for each, and a No said as `declined`, not as a missing seed. */
  {
    P.phone.cardApprovals = [];
    await W.cardApprove({ label: 'change-pin', pin: '2468' });
    await W.cardApprove({ label: 'reset', number: 3 });
    await W.cardApprove({ label: 'reset' });
    await W.cardApprove({ label: 'set-card', mint: MINT + '/', units: ['usd'], keep: true, card: '02' + '11'.repeat(32) });
    await W.cardApprove({ label: 'set-limit', figures: ['tap'], numbers: { tap: 1250 }, unit: 'usd' });
    // a taking-off's lift: alone, with a reset, with a move, with a limit; never with a PIN
    await W.cardApprove({ label: 'set-limit', lift: true });
    await W.cardApprove({ label: 'reset', lift: true });
    await W.cardApprove({ label: 'set-card', mint: MINT, keep: true, card: '02' + '11'.repeat(32), lift: true });
    await W.cardApprove({ label: 'set-limit', figures: ['tap'], numbers: { tap: 0 }, unit: 'sat', lift: true });
    await W.cardApprove({ label: 'change-pin', pin: '2468', lift: true });
    const asked = P.phone.cardApprovals.map((m) => [m.label, m.value, m.mint, (m.units || []).join(), m.keep, m.card, (m.figures || []).join(), m.lift]);
    const nums = P.phone.cardApprovals.filter((m) => m.figures).map((m) => [JSON.stringify(m.numbers), m.unit, (m.off || []).join()]);
    ok(JSON.stringify(nums) === JSON.stringify([['{"tap":1250}', 'usd', ''], ['{"tap":0}', 'sat', 'tap']]),
       'a yes to a limit carries the number the card will be written with and what it is counted in, and 0 is said as no limit', JSON.stringify(nums));
    ok(JSON.stringify(asked) === JSON.stringify([
      ['change-pin', '32343638', undefined, '', undefined, undefined, ''],
      ['reset', '03', undefined, '', undefined, undefined, ''],
      ['reset', '', undefined, '', undefined, undefined, ''],
      ['set-card', undefined, MINT, 'usd', true, '02' + '11'.repeat(32), ''],
      ['set-limit', undefined, undefined, '', undefined, undefined, 'tap'],
      ['set-limit', undefined, undefined, '', undefined, undefined, '', true],
      ['reset', '', undefined, '', undefined, undefined, '', true],
      ['set-card', undefined, MINT, '', true, '02' + '11'.repeat(32), '', true],
      ['set-limit', undefined, undefined, '', undefined, undefined, 'tap', true],
      ['change-pin', '32343638', undefined, '', undefined, undefined, '', undefined]].map((r) => r.length === 8 ? r : r.concat([undefined]))),
      'the page asks the phone for the keeper’s yes with the exact PIN or opening, the mint as the card will hold it, which limit, and the lift of a taking-off, which names no figure', JSON.stringify(asked));
    P.phone.hooks.cardApprove = () => false;
    ok((await why(W.cardApprove({ label: 'reset' }))) === 'declined', 'a No is the keeper’s answer (`declined`), not a missing seed phrase');
    P.phone.hooks.cardApprove = null;
    ok((await why(W.cardApprove({ label: 'change-pin', pin: '12' }))) === 'bad-pin', 'and a PIN that is no PIN is refused before the phone is asked');
    const before = P.phone.cardApprovals.length;
    for (const [o, name] of [[{ figures: ['tap'] }, 'no number'], [{ figures: ['tap'], numbers: { tap: 500 } }, 'no unit'],
                             [{ figures: ['tap'], numbers: { tap: -1 }, unit: 'usd' }, 'a number below nothing'],
                             [{ figures: ['tap'], numbers: { tap: 4294967296 }, unit: 'usd' }, 'a number past what a card holds'],
                             [{ figures: ['tap'], numbers: { tap: 10.5 }, unit: 'usd' }, 'a number that is not whole'],
                             [{ figures: ['tap'], numbers: { noPin: 5 }, unit: 'usd' }, 'a number for another figure'],
                             [{ figures: ['tap'], numbers: { tap: 5 }, unit: 'eur' }, 'a unit that is neither']]) {
      ok((await why(W.cardApprove(Object.assign({ label: 'set-limit' }, o)))) === 'bad-limit', 'a yes to a limit with ' + name + ' is refused before the phone is asked');
    }
    ok(P.phone.cardApprovals.length === before, 'and the phone was asked nothing for any of them');
  }

  /* ---- the per second limit, and what a payment waits -------------------------------------------------------------------
   * A rate of R a second is a limit of R on one payment (FC_SPEED_SECS 1: "$5 a second" sends $5). The card waits by its own
   * work (spec/APDU.md, "Every payment waits"): every payment answers "not yet" a floor of three times before its signature,
   * within its limit or not, and over the limit ten more for the first limit's worth and four for each after, less two for every
   * three outputs of its own change. */
  {
    const { appOn } = require('./flashcard-ui-kit');
    const H = await funded({}, 0);
    const a = appOn(H, { screen: 'flashcard', stack: ['home'] });
    a.price = 50000;
    ok(a.FC_SPEED_SECS === 1 && a.fcSpeedLimit(5, 'usd') === 500 && a.fcSpeedLimit(5, 'sat') === 10000,
       '"$5 a second" is a limit of $5.00 (500 cents, or 10,000 sats at $50,000)', [a.fcSpeedLimit(5, 'usd'), a.fcSpeedLimit(5, 'sat')].join());
    a._fcCard = { info: { version: '2.3', waitFloor: 3, waitOver: 10, waitMore: 4 } };
    const holds = [1, 2, 3, 4].map((n) => a.fcHoldSecs(n));
    ok(holds[0] > 0, 'a payment within the limit holds the card for the floor', holds.join());
    // ten askings against four: the step from one limit's worth to two is longer than the next by about six askings' work
    ok(holds[1] - holds[0] > holds[2] - holds[1] + 1 && holds[3] > holds[2],
       'the first limit’s worth past the limit holds the card longer than each after it, and each after it longer again', holds.join());
    // the sheet's words while the card waits: the floor is not "over the limit"; the ten askings after it are, and each four more one level up
    const say = (n) => a.fcProgressText({ step: 'waiting', floor: 3, over: 10, more: 4, polls: n });
    ok(say(1) === 'Keep holding.' && say(3) === 'Keep holding.' && say(4) === 'Over per tap limit' && say(13) === 'Over per tap limit'
       && say(14) === 'Over per tap limit x2' && say(17) === 'Over per tap limit x2' && say(18) === 'Over per tap limit x3',
       'the floor’s waits are "Keep holding", the ten after it are over the limit, and each four after them one level more',
       [1, 3, 4, 13, 14, 17, 18].map(say).join(' | '));
    a._fcCard = null;

    // the wallet against the card itself
    const R = await funded({}, 20000);
    const card = newCard(R);
    const PRICE = 100000;
    await R.W.cardSetUp(card, { pin: '1234', unit: 'sat', price: PRICE });
    card.tap();
    await R.W.cardAdd(card, { amount: 9000, unit: 'sat', pin: '1234', price: PRICE });
    card.tap();
    const read = await R.W.cardLook(card, { mine: true, price: PRICE });
    const i = read.info || {};
    const V31 = /^3\.[12]$/.test(CARD_V);
    ok(i.waitFloor === 0 && i.waitMore === (V31 ? 2 : 4) && i.waitOver === (V31 ? 2 : 10), 'the card says its wait: no floor, 10 for the first limit’s worth past the limit and 4 for each after (3.1: 2 and 2)',
       JSON.stringify([i.waitFloor, i.waitMore, i.waitOver]));
    // a limit of 2,000 sats on one payment, in the card's own unit
    card.state.tapLimit = 2000;
    const w0 = card.state.waited || 0;
    card.tap();
    const small = await R.W.cardPay(card, { sats: 512, pin: '1234', price: PRICE }).then((r) => r, (e) => ({ no: e }));
    const w1 = card.state.waited || 0;
    ok(!small.no && w1 - w0 === 0, 'a payment within its limit waits nothing, and is signed at the first asking',
       (small.no ? String(small.no.message) : '') + ' waited ' + (w1 - w0));
    card.tap();
    const big = await R.W.cardPay(card, { sats: 6000, pin: '1234', price: PRICE }).then((r) => r, (e) => ({ no: e }));
    const w2 = card.state.waited || 0;
    ok(!big.no && w2 - w1 === waitAskings(6000, 2000, 0), 'three limits’ worth waits ten and four: 14 (3.1: 2 × 2 = 4)', (big.no ? String(big.no.message) : '') + ' waited ' + (w2 - w1));
    {
      // the signing loop's "a cheaper set" turn is made at the first wait past the floor, never at the floor's own first "not yet"
      const wsrc = fs.readFileSync(path.join(__dirname, '..', 'Web', 'foxy-wallet.js'), 'utf8');
      ok(/var floorWaits = \(card && card\.info && Number\(card\.info\.waitFloor\) > 0\)[\s\S]{0,200}if \(polls === floorWaits && other && other\.group && other\.group\.length\)/.test(wsrc)
         && !/if \(polls === 0 && other && other\.group/.test(wsrc),
         'a payment with another set of pieces is not dropped at the floor’s first "not yet": the turn to a cheaper set is past the floor', 'signing loop');
    }
    const wheel = fs.readFileSync(path.join(__dirname, '..', 'build', 'app', '26j-card-wheel.js'), 'utf8');
    ok(!/three seconds of|L = 3 × R|L \/ 3/.test(wheel), 'and no word of the card wheel still says a limit is three seconds of the rate', 'wording');
  }

  console.log('\n' + (failed ? failed + ' flashcard-setup check(s) failed' : 'all flashcard-setup checks pass'));
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
