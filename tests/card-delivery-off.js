'use strict';
/* card-delivery-off.js — with the switch for money sent to a card for pickup and Drop Off IDs off (as Foxy shipped until 2026-11-27; on
 * since, `cardDeliveryOff` turns it off in every page here but check 0's), nobody's phone does any of it.
 *
 *     node tests/card-delivery-off.js
 *
 * The switch is one constant (08j-card-delivery.js `CARD_DELIVERY`), read by the wallet and, through `cardDeliveryOn`, by the app. With it
 * off, held here:
 *   1. a read of somebody else's Cashu Card 2.3 with no PIN (a payment's first tap, a till's read) sends the card exactly the commands
 *      Build 27's read sends (no INBOX), looks in no box, posts nothing, asks the mint nothing more, and writes the same store keys as
 *      Build 27's read (Build 27's own wallet is read from git and runs the same read, where git has it);
 *   2. the card's owner: a connect looks in no box and posts nothing; sending for pickup, sharing a Drop Off ID, saving one, sending
 *      through one and a restored list copy are all refused, and nothing is written for any of it;
 *   3. the app: DEPOSIT is as it always was, the card's menu has no SHARE DROP OFF ID, a pasted code is not taken for one, and MONEY
 *      WAITING is never shown.
 * And with it on, the same read sends one command more (INBOX), so the count above is a count of something.
 * On a 3.x card (FOXY_CARD_VERSION=3.1, check-all's run) the comparison with Build 27's read is left out: Build 27 reads no 3.x card.
 * Everything else, Build 27's comparison aside, is held on every version.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { funded, newCard, mineHeader, CHEAP, OTHER_WORDS, CARD_V, cardDeliveryOff } = require('./flashcard-kit');
const { nativePhone, PHONE_WORDS } = require('./harness');
const { appOn } = require('./flashcard-ui-kit');

/* (money a phone made for a card and could not write is dropped off for the card in a box named from its key, looked in after every read
 * whatever the delivery switch says: tests/card-handback.js. Its looks and posts are switched off here, where every look and post counted
 * is the delivery's own) */
const fundedNoHandOff = async (...a) => { const c = await funded(...a); if (c.W.cardHandOff) c.W.cardHandOff(false); return c; };

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const THIRD_WORDS = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const BUILD_27 = 'ca41d6c9';
// what Build 27's read of a stranger's card sends, as measured with its own wallet (used where git cannot give that wallet)
const BUILD_27_COMMANDS = null;
const settle = async (ms) => { await new Promise((r) => setTimeout(r, ms || 60)); for (let i = 0; i < 50; i++) await new Promise((r) => setTimeout(r, 0)); };

// a phone that counts what it is asked to post and to look in
const counting = (words) => {
  const phone = nativePhone({ words });
  const answer = phone.answer.bind(phone);
  phone.posts = 0;
  phone.looks = 0;
  phone.answer = (w, m) => {
    if (m.action === 'nostrSend') { phone.posts += 1; return Promise.resolve(['3', null]); }
    if (m.action === 'cardMailLook') { phone.looks += 1; return Promise.resolve(['1', null]); }
    return answer(w, m);
  };
  return phone;
};
const snapshot = (ctx) => { const o = {}; for (let i = 0; i < ctx.storage.length; i++) { const k = ctx.storage.key(i); o[k] = ctx.storage.getItem(k); } return o; };
const changed = (a, b) => Object.keys(Object.assign({}, a, b)).filter((k) => a[k] !== b[k]).sort();
const DELIVERY_KEYS = ['foxy.card.deliveries', 'foxy.card.dropoff', 'foxy.dropids', 'foxy.dropsent', 'foxy.card.dropoff.copy', 'foxy.card.dropoff.seek'];
const checks = (ctx) => ctx.trace.filter((t) => t === 'mint /v1/checkstate').length;

// Build 27's joined wallet, from git (null where the history is not here)
const build27Wallet = () => {
  try {
    const text = execFileSync('git', ['show', BUILD_27 + ':Web/foxy-wallet.js'], { cwd: path.join(__dirname, '..'), maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'foxy-b27-')), 'foxy-wallet.js');
    fs.writeFileSync(file, text);
    return file;
  } catch (e) { return null; }
};

const APP_DIR = process.env.FOXY_APP_PARTS_DIR || path.join(__dirname, '..', 'build', 'app');
const EXTRA = ['26v-card-delivery.js', '26w-card-dropoff.js'].map((f) => fs.readFileSync(path.join(APP_DIR, f), 'utf8')).join('\n');
function app(ctx) {
  const a = appOn(ctx, { screen: 'home' });
  const X = new Function('window', 'return class {\n' + EXTRA + '\n};')(ctx.window);
  Object.getOwnPropertyNames(X.prototype).forEach((k) => { if (k !== 'constructor') a[k] = X.prototype[k].bind(a); });
  a.cards = [];
  a.blockedCard = (kind, spec) => a.cards.push(Object.assign({ kind }, spec));
  a.family = [];
  a.fcFamilyScreen = (kind, spec) => a.family.push(Object.assign({ kind }, spec));
  a.cardFlowBusy = () => false;
  return a;
}

(async () => {
  // (as Foxy ships: a page that never said it was a test's, which the kit cannot switch off)
  {
    const shipped = await funded({ feePpk: 0, release: true, phone: nativePhone({ words: PHONE_WORDS }) }, 0);
    ok(shipped.W.cardDeliveryOn && shipped.W.cardDeliveryOn() === true, '0  the switch is on as Foxy ships (since 2026-11-27)');
  }
  cardDeliveryOff();
  const tip = Math.floor(Date.now() / 1000) - 600;
  const keepHeader = (ctx) => ctx.storage.setItem('foxy.flashcard.header', JSON.stringify({ hex: mineHeader(tip, CHEAP), at: Date.now(), height: 800001 }));
  const H = await fundedNoHandOff({ feePpk: 0, phone: counting(PHONE_WORDS) }, 5000);
  keepHeader(H);
  ok(H.W.cardDeliveryOn && H.W.cardDeliveryOn() === false, '0  switched off, it is off');
  const card = newCard(H, undefined, { floorBits: CHEAP });
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  card.tap();
  H.W.cardSeenNote(await H.W.cardLook(card, { mine: true }));

  /* ---- 1: a stranger's read, no PIN ---------------------------------------------------------------------------------------------- */
  const readBy = async (R) => {
    keepHeader(R);
    await settle();
    const before = snapshot(R);
    const c0 = checks(R);
    card.tap();
    const s0 = card.sent.length;
    const read = await R.W.cardLook(card);
    const sent = card.sent.slice(s0);
    // (the look in the boxes, where there is one, starts once the read is over)
    await settle(200);
    return { read, sent, n: sent.length, inbox: sent.some((a) => /^b01e/i.test(a)), looks: R.phone.looks, posts: R.phone.posts, asked: checks(R) - c0, wrote: changed(before, snapshot(R)) };
  };
  const R = await fundedNoHandOff({ feePpk: 0, sharedMint: H.mint, words: THIRD_WORDS, phone: counting(THIRD_WORDS) }, 0);
  const off = await readBy(R);
  ok(off.read && off.read.key === card.key, '1  a stranger’s read of the card, no PIN, goes as ever');
  ok(!off.inbox, '1  and sends the card no INBOX', off.sent.map((a) => a.slice(0, 4)).join(' '));
  ok(off.looks === 0 && off.posts === 0 && off.asked === 0, '1  looks in no box, posts nothing, asks the mint nothing', JSON.stringify({ looks: off.looks, posts: off.posts, asked: off.asked }));
  ok(!off.wrote.some((k) => DELIVERY_KEYS.indexOf(k) >= 0), '1  and writes nothing of its own', off.wrote.join(', '));

  const b27 = CARD_V === '2.3' ? build27Wallet() : null;
  if (CARD_V !== '2.3') {
    console.log('      (a ' + CARD_V + ' card: Build 27 reads no 3.x card, so its read was not compared)');
  } else if (b27) {
    const was = process.env.FOXY_WALLET_JS;
    process.env.FOXY_WALLET_JS = b27;
    let R27 = null;
    try { R27 = await fundedNoHandOff({ feePpk: 0, sharedMint: H.mint, words: THIRD_WORDS, phone: counting(THIRD_WORDS) }, 0); } finally {
      if (was === undefined) delete process.env.FOXY_WALLET_JS; else process.env.FOXY_WALLET_JS = was;
    }
    const old = await readBy(R27);
    console.log('      Build 27’s read: ' + old.n + ' commands (' + old.sent.map((a) => a.slice(0, 4)).join(' ') + '); this build’s, switched off: ' + off.n);
    ok(off.n === old.n && off.sent.map((a) => a.slice(0, 4)).join(' ') === old.sent.map((a) => a.slice(0, 4)).join(' '),
       '1  the same commands, in the same order, as Build 27’s read of the same card', off.n + ' and ' + old.n);
    ok(JSON.stringify(off.wrote) === JSON.stringify(old.wrote), '1  and the same store keys written as Build 27’s', JSON.stringify({ now: off.wrote, b27: old.wrote }));
    fs.rmSync(path.dirname(b27), { recursive: true, force: true });
  } else if (BUILD_27_COMMANDS !== null) {
    ok(off.n === BUILD_27_COMMANDS, '1  as many commands as Build 27’s read (' + BUILD_27_COMMANDS + ')', String(off.n));
  } else {
    console.log('      (Build 27’s wallet is not in this history: its count was not compared)');
  }

  // with the switch on, the same read sends INBOX as well: one command more
  const Ron = await fundedNoHandOff({ feePpk: 0, sharedMint: H.mint, words: THIRD_WORDS, phone: counting(THIRD_WORDS) }, 0);
  if (Ron.W._cardDelivery) Ron.W._cardDelivery(true);
  const on = await readBy(Ron);
  ok(on.inbox && on.n === off.n + 1, '1  (switched on, the same read sends INBOX too: one command more)', off.n + ' then ' + on.n);

  /* ---- 2: the card's owner ------------------------------------------------------------------------------------------------------- */
  {
    const before = snapshot(H);
    const p0 = H.phone.posts, l0 = H.phone.looks;
    await H.W.cardDropOwnerLook();
    await H.W.cardDropPost();
    await H.W.dropOffRenew();
    await H.W.dropSentPost();
    await H.W.dropOffCopy();
    const why = async (f) => { try { await f(); return 'went'; } catch (e) { return String(e.card || e.message); } };
    const sent = await why(() => H.W.cardDropSend(card.key, 500));
    const shared = await why(() => H.W.dropOffShare(card.key, 'Grandma', 'MAYA'));
    const kept = await why(() => H.W.dropIdKeep('foxydrop1abc', 'Maya'));
    const via = await why(() => H.W.dropIdSend('00'.repeat(16), 100));
    const copy = await H.W._dropOffCopyRead({ v: 1, type: 'foxy-dropoff-grants' });
    await settle(100);
    ok(H.phone.posts === p0 && H.phone.looks === l0, '2  the owner’s phone looks in no box and posts nothing', JSON.stringify({ posts: H.phone.posts - p0, looks: H.phone.looks - l0 }));
    ok(sent === 'off' && shared === 'off' && kept === 'off' && via === 'off', '2  sending for pickup, sharing, saving and using a Drop Off ID are refused', JSON.stringify({ sent, shared, kept, via }));
    ok(copy === 'seen', '2  a restored list copy puts nothing back', String(copy));
    const wrote = changed(before, snapshot(H));
    ok(!wrote.some((k) => DELIVERY_KEYS.indexOf(k) >= 0), '2  and nothing of it is written', wrote.join(', '));
    ok((await H.W.balanceSats()) === 5000, '2  nor any money moved', String(await H.W.balanceSats()));
  }

  /* ---- 3: the app ------------------------------------------------------------------------------------------------------------------ */
  {
    const a = app(H);
    const row = H.W.cardsMine().filter((r) => r.key === card.key)[0];
    const fc = a.myCardFc(row);
    ok(fc && fc.ownedHere === true, '3  (the card on show is this phone’s own)');
    ok(a.fcDropCan(fc) === false, '3  DEPOSIT is as it always was: no SEND FOR PICKUP');
    ok(a.fcDropShareCan(fc) === false, '3  the card’s menu has no SHARE DROP OFF ID');
    ok(a.dropIdPasted('foxydrop1abc') === false && a.cards.length === 0, '3  a pasted code is not taken for a Drop Off ID', JSON.stringify(a.cards.map((c) => c.title)));
    a.fcPickupOffer({ card: card.key, amount: 700, unit: 'sat' });
    ok(a.family.length === 0, '3  MONEY WAITING is never shown');
    if (H.W._cardDelivery) H.W._cardDelivery(true);
    ok(a.fcDropCan(fc) === true && a.fcDropShareCan(fc) === true, '3  (switched on, both are offered)');
    if (H.W._cardDelivery) H.W._cardDelivery(false);
  }

  console.log(failed ? '\n' + failed + ' FAILED' : '\nall card-delivery-off checks pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + (e && e.stack || e)); process.exit(1); });
