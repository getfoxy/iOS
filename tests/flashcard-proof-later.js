'use strict';
/* flashcard-proof-later.js — the owner's look at a card asks no AUTH where the card proved its key earlier while the page has been up
 * (backlog 501, build 30: `proveLater`, 08a-flashcard.js `cardLater`), and nothing more than a look goes on without the proof.
 *
 *     FOXY_CARD_VERSION=3.2 node tests/flashcard-proof-later.js
 *
 *   A  the card's screen (the app's `fcRead`): the first look proves the key (AUTH); the looks after it in the same page send none,
 *      and show the card as before
 *   B  a device that gives the card's key and cannot prove it (every answer the card's, its AUTH spoiled): its look is shown, and the
 *      first write after it in the same tap (a load with the PIN) asks the proof first, which fails: no PIN, no load, no signature
 *      reaches it; the real card in its place proves once and is loaded
 *   C  a card this phone holds something of in doubt (change owed to it): its look proves the key, as before
 *   D  a look that would file a piece this phone has not filed for the card (the lost-card take-back) proves the key first; a device
 *      that cannot has nothing filed
 *   E  a new page (nothing proved while it has been up) proves at its first look
 *   F  a look whose put-off proof is no longer this tap's to ask: its limits and receipts are refused, never asked for ever (review L3)
 *
 * What it runs (08a-flashcard.js): `cardLook`'s put-off proof (`proveLaterNow`, `cardKeysProved`, `cardHoldsFor`, `cardLater`), the
 * guard every command passes on its way to the card (`cardTalk`, `cardProofFirst`, `cardInsOf`, `CARD_UNPROVED_INS`), the proof asked
 * before an owner's signature or a secret kept for a card (`cardOwned`, `cardProof`, `cardNativeProved`, `cardProveLater`: the set-up's
 * `cardOwnerCSeal`, `cardOwnerCAhead`, `cardOwnerCDerive`, `cardOwnerCFind` and `cardSecretKeep` go through it, and are run by
 * tests/flashcard-owner-c-sealed.js and tests/flashcard-setup.js), and what a look files only from a proved card (`cardLookTail`,
 * `cardReceiptsRead`, `cardVisitLimits`). A card reset in the tap forgets a proof put off with its old key (`cardResetForSetUp`, and
 * 21a-flashcard.js `cardReset`; run by tests/flashcard-reset.js). The app's look asks it (26f-flashcard.js `fcRead`).
 */
const { funded, newCard, binaryLoad, CHEAP } = require('./flashcard-kit');
const { appOn } = require('./flashcard-ui-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
const quiet = console.log;
console.log = (...a) => { const s = a.join(' '); if (!/^\[(foxy|gate)\]/.test(s)) quiet(s); };
const ins = (a) => (a.slice(0, 4) === '00a4' ? 'a4' : a.substr(2, 2));
const count = (card, i) => card.sent.filter((a) => ins(a) === i).length;
const until = async (what, fn) => { for (let i = 0; i < 600; i++) { if (fn()) return; await new Promise((r) => setTimeout(r, 10)); } throw new Error('timed out: ' + what); };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
// a device that answers as the card does, but whose AUTH does not hold (it has the card's key to give, not its secret)
const spoilable = (card) => {
  const send = card.send.bind(card);
  const o = { on: false };
  card.send = (a) => send(a).then((r) => {
    if (!o.on || ins(String(a).toLowerCase()) !== '15' || !/9000$/.test(r)) return r;
    const flip = (parseInt(r.substr(70, 2), 16) ^ 1).toString(16).padStart(2, '0');
    return r.slice(0, 70) + flip + r.slice(72);
  });
  return o;
};
const filed = (H, key) => (JSON.parse(H.storage.getItem('foxy.flashcard.cards') || '{}')[key] || {}).pieces || {};

(async () => {
  const H = await funded({}, 9000);
  const holder = appOn(H);
  holder.price = 100000;
  await holder.refreshBalance();
  const c = newCard(H, undefined, { floorBits: CHEAP });
  const fake = spoilable(c);
  await H.W.cardSetUp(c, { pin: '1234', recoverable: true });
  await binaryLoad(H, c, 1024 + 256, { pin: '1234' });
  H.nfc = c;
  const look = async (first) => {
    c.tap(); c.sent.length = 0;
    // (the read is over when its sheet has ended: `ctx.ends`, the phone's cardEnd)
    const ends = H.ends.length;
    if (first) holder.goFlashcard(); else holder.fcRead();
    await until('the card to be read', () => H.ends.length > ends && !!holder.state.fc && holder.state.fc.hasRecord);
    await pause(200);
    return { auth: count(c, '15'), sent: c.sent.length, balance: holder.state.fc && holder.state.fc.balance };
  };

  /* ---- A ---- */
  {
    const one = await look(true);
    const two = await look(false);
    const three = await look(false);
    ok(one.auth === 1, 'A: the first look at the card proves its key (AUTH)', JSON.stringify(one));
    ok(two.auth === 0 && three.auth === 0, 'A: the looks after it, while the page is up, send no AUTH', JSON.stringify([two, three]));
    ok(two.sent === one.sent - 1 && two.balance === one.balance && three.balance === one.balance,
       'A: and send nothing else more or less, and show the same card', JSON.stringify([one, two, three]));
  }

  /* ---- B ---- */
  {
    // the look shown from a device that cannot prove the key, and the owner's new PIN asked of it in the same tap
    const seen = await H.W.cardSession('x', (link) => H.W.cardLook(link, { mine: true, short: true }));
    fake.on = true;
    c.tap(); c.sent.length = 0;
    const r = await H.W.cardSession('x', (link) => H.W.cardLook(link, { mine: true, change: true, real: true, proveLater: true }).then((card) => {
      const shown = card.balance;
      const auth0 = count(c, '15');
      return H.W.cardChangePin(link, { newPin: '4321', only: c.key }).then(() => ({ shown, auth0, wrote: true }), (e) => ({ shown, auth0, e }));
    })).then((x) => x, (e) => ({ e }));
    fake.on = false;
    ok(r.auth0 === 0 && r.shown === seen.balance, 'B: a device giving the card’s key is shown at a look with no AUTH', JSON.stringify({ auth0: r.auth0, shown: r.shown, e: r.e && r.e.card }));
    ok(r.e && r.e.card === 'not-a-card' && count(c, '15') === 1,
       'B: the owner’s change after it asks the proof first, and is refused when it does not hold', JSON.stringify({ e: r.e && r.e.card, auth: count(c, '15') }));
    ok(['40', '30', '22', '24', '34', '41', '42', '43', '32', '31', '1d', '38'].every((i) => count(c, i) === 0) && count(c, '44') === 1 && count(c, '45') === 1,
       'B: and no PIN, no load, no payment, no owner’s write (not even its nonce) reached it, only the look’s grant', c.sent.map(ins).join(' '));
    // the real card in its place, with a load ready for it: proved once in the tap (before its PIN), and loaded
    await H.W.cardPrepare(seen, 300);
    const before = filed(H, c.key);
    c.tap(); c.sent.length = 0;
    const r2 = await H.W.cardSession('x', (link) => H.W.cardLook(link, { mine: true, change: true, real: true, proveLater: true }).then(() => H.W.cardWrite(link, { pin: '1234' })))
      .then((x) => ({ ok: true, x }), (e) => ({ e }));
    ok(r2.ok && count(c, '15') === 1 && count(c, '30') > 0 && count(c, '40') === 1,
       'B: the real card proves its key once, before its PIN, and is loaded', JSON.stringify({ e: r2.e && (r2.e.card || r2.e.message), auth: count(c, '15'), sent: c.sent.map(ins).join(' ') }));
    const pinAt = c.sent.findIndex((a) => ins(a) === '40'), authAt = c.sent.findIndex((a) => ins(a) === '15');
    ok(authAt >= 0 && authAt < pinAt, 'B: its proof comes before the PIN is sent', c.sent.map(ins).join(' '));
    ok(Object.keys(filed(H, c.key)).length >= Object.keys(before).length, 'B: and what is on it is filed', '');
  }

  /* ---- D ---- */
  {
    // a piece on the card this phone has not filed: the look proves first; a device that cannot has nothing filed
    const all = JSON.parse(H.storage.getItem('foxy.flashcard.cards') || '{}');
    const nonces = Object.keys(all[c.key].pieces || {});
    const gone = nonces[0];
    const drop = () => { const a = JSON.parse(H.storage.getItem('foxy.flashcard.cards')); delete a[c.key].pieces[gone]; H.storage.setItem('foxy.flashcard.cards', JSON.stringify(a)); };
    drop();
    fake.on = true;
    c.tap(); c.sent.length = 0;
    const r = await H.W.cardSession('x', (link) => H.W.cardLook(link, { mine: true, change: true, real: true, proveLater: true })).then((x) => ({ card: x }), (e) => ({ e }));
    if (process.env.DBG) quiet('D', r.e && r.e.stack, c.sent.map(ins).join(' '));
    fake.on = false;
    ok(r.e && r.e.card === 'not-a-card' && count(c, '15') === 1 && !filed(H, c.key)[gone],
       'D: a look that would file a piece not filed asks the proof first; a device that cannot prove has nothing filed', JSON.stringify({ e: r.e && r.e.card, auth: count(c, '15'), filed: !!filed(H, c.key)[gone] }));
    c.tap(); c.sent.length = 0;
    const r2 = await H.W.cardSession('x', (link) => H.W.cardLook(link, { mine: true, change: true, real: true, proveLater: true })).then((x) => ({ card: x }), (e) => ({ e }));
    ok(r2.card && count(c, '15') === 1 && !!filed(H, c.key)[gone], 'D: the real card proves it and the piece is filed', JSON.stringify({ e: r2.e && r2.e.card, auth: count(c, '15') }));
  }

  /* ---- C ---- */
  {
    const owed = JSON.parse(H.storage.getItem('foxy.flashcard.owed') || '[]');
    H.storage.setItem('foxy.flashcard.owed', JSON.stringify(owed.concat([{ id: 'held-for-test', card: c.key, kind: 'change', token: '', sats: 1, amount: 1, unit: 'sat', at: Date.now(), stuck: true, blind: [] }])));
    const held = await look(false);
    H.storage.setItem('foxy.flashcard.owed', JSON.stringify(owed));
    ok(held.auth === 1, 'C: a card this phone holds change for in doubt proves its key at the look, as before', JSON.stringify(held));
  }

  /* ---- E ---- */
  {
    const P = await funded({ sharedMint: H.mint, phone: H.phone, storage: H.storage }, 0).catch(() => null);
    if (P) {
      P.nfc = c;
      c.tap(); c.sent.length = 0;
      await P.W.cardSession('x', (link) => P.W.cardLook(link, { mine: true, change: true, real: true, proveLater: true })).then(() => null, () => null);
      ok(count(c, '15') === 1, 'E: a page that has proved nothing while it has been up proves the key at its first look', String(count(c, '15')));
    }
  }

  /* ---- F ---- (review of b30/speed5, L3)
   * A look whose proof was put off, where the proof is no longer this tap's to ask (`cardLater` let go by a read on another link):
   * `cardVisitLimits` asked `cardProveLater`, which resolved having proved nothing, and asked itself again, for ever (a loop of promises
   * that froze the page); the receipts were filed with no proof. Now it is refused (`cardProveLaterOf`, `unproved`): the limits are left
   * as they are and nothing is filed, and the card is still shown. The functions are lifted from 08a-flashcard.js with their world
   * stubbed. */
  {
    const fs = require('fs');
    const src = fs.readFileSync(require('path').join(__dirname, '..', 'build', 'wallet', '08a-flashcard.js'), 'utf8');
    const fnSrc = (name) => {
      const m = new RegExp('^([ \\t]*)function ' + name + '\\s*\\(', 'm').exec(src);
      if (!m) throw new Error('no function ' + name);
      const end = src.indexOf('\n' + m[1] + '}', m.index);
      return src.slice(m.index, end + m[1].length + 2);
    };
    const varLine = (v) => { const m = new RegExp('^  var ' + v + ' = .*;$', 'm').exec(src); if (!m) throw new Error('no var ' + v); return m[0]; };
    let rounds = 0;
    const saved = [];
    const deps = {
      cardRateAgreed: () => { rounds += 1; if (rounds > 50) throw new Error('cardVisitLimits asked itself again more than fifty times'); return 0; },
      cardRateAgreedNote: () => {}, cardLimitWrite: () => Promise.resolve(), cardPriceFor: () => 0, cardRateOf: () => 0, cardRateWithin: () => true,
      cardError: (kind, message) => Object.assign(new Error(message), { card: kind }),
      cardReceiptsAll: () => ({}), cardIs123: () => true, cardCommand: () => '00', CARD_INS: { log: '1b' },
      cardReceiptsOf: () => ({ count: 1, list: [{ time: 1, told: 0, sats: 5, hash: 'h', out: false }] }),
      save: (k, v) => { saved.push(k); return true; }, CARD_RECEIPTS: 'foxy.flashcard.receipts', CARD_RECEIPTS_KEPT: 64, console: { log() {}, warn() {} },
    };
    const names = ['cardProveLater', 'cardProveLaterOf', 'cardVisitLimits', 'cardReceiptsRead'];
    const body = varLine('cardLater') + '\n' + names.map((n) => { try { return fnSrc(n); } catch (e) { return ''; } }).join('\n')
      + '\nreturn { ' + names.map((n) => n + ': typeof ' + n + ' === "function" ? ' + n + ' : null').join(', ') + ' };';
    const F = new Function(...Object.keys(deps), body)(...Object.values(deps));
    const card = { key: '02' + 'ab'.repeat(32), proofLater: true, mine: true, info: { rateSaid: true, rate: 95000, quick: true, headers: false }, record: { unit: 'sat' } };
    const limits = await F.cardVisitLimits({}, card, 100000).then((x) => ({ x }), (e) => ({ e }));
    ok(rounds <= 2 && limits.e && limits.e.card === 'unproved',
       'F: the limits of a look whose put-off proof is no longer this tap\'s are refused, not asked again for ever', JSON.stringify({ rounds, e: limits.e && (limits.e.card || limits.e.message) }));
    const t = { ask: () => Promise.resolve({ sw: '9000', data: '' }) };
    const got = await F.cardReceiptsRead(t, card).then((x) => ({ x }), (e) => ({ e }));
    ok(got.x === card && card.receipts && card.receipts.fresh === 1 && saved.indexOf('foxy.flashcard.receipts') < 0,
       'F: and its receipts are shown and not filed', JSON.stringify({ e: got.e && (got.e.card || got.e.message), saved }));
  }

  console.log(failed ? '\n' + failed + ' failed' : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { quiet('ERROR', e && e.stack); process.exit(1); });
