'use strict';
/* card-delivery-ui.js — the screens of money sent to a card for pickup and of Drop Off IDs, driven as a person drives them.
 *
 *     node tests/card-delivery-ui.js
 *
 * The app's card parts (flashcard-ui-kit.js) with build/app/26v-card-delivery.js and 26w-card-dropoff.js, against the real wallet,
 * a test mint and the model of the card. The relays are a list, as in tests/card-delivery.js. What is held: DEPOSIT on a card's screen
 * as last seen offers TAP CARD NOW or SEND FOR PICKUP where the sheet would be, and SEND FOR PICKUP sends; MY CARDS' tile and the
 * card's screen say what waits; the card's menu has SHARE DROP OFF ID and a row for each person; the code is shown with SHARE; a pasted
 * code is saved under a name and SEND TO sends, saying only "sent"; a reader's look that finds money offers PUT IT ON.
 */
const fs = require('fs');
const path = require('path');
const { funded, cardDeliveryOn, newCard, mineHeader, CHEAP, OTHER_WORDS } = require('./flashcard-kit');
// (the switch is on as Foxy ships since 2026-11-27; this suite's subject is what it turns on, and it says so, 08j-card-delivery.js `CARD_DELIVERY`)
cardDeliveryOn();
const { nativePhone, PHONE_WORDS } = require('./harness');
const { appOn } = require('./flashcard-ui-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const G = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
const relay = [];
const bech32Bytes = (s) => {
  const CH = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
  const data = s.slice(s.lastIndexOf('1') + 1, -6).split('').map((c) => CH.indexOf(c));
  let acc = 0, bits = 0; const out = [];
  for (const v of data) { acc = (acc << 5) | v; bits += 5; while (bits >= 8) { bits -= 8; out.push((acc >> bits) & 255); } }
  return Buffer.from(out);
};
const withRelays = (words) => {
  const phone = nativePhone({ words });
  const answer = phone.answer.bind(phone);
  phone.answer = (w, m) => {
    if (m.action === 'nostrSend') { const b = bech32Bytes(m.target); relay.push({ to: b.slice(2, 34).toString('hex'), body: m.body }); return Promise.resolve(['3', null]); }
    if (m.action === 'cardMailLook') {
      const wanted = {};
      (m.asks || []).forEach((a) => (a.secrets || []).forEach((s) => { wanted[w.CashuTS.pointFromHex(G).multiply(BigInt('0x' + s)).toHex(true).slice(2)] = true; }));
      relay.filter((e) => wanted[e.to]).forEach((e) => w.FoxyWallet._cardMail(e.body));
      return Promise.resolve(['1', null]);
    }
    return answer(w, m);
  };
  return phone;
};
const EXTRA = ['26v-card-delivery.js', '26w-card-dropoff.js'].map((f) => fs.readFileSync(path.join(__dirname, '..', 'build', 'app', f), 'utf8')).join('\n');
// the card parts, with these two files' methods and the stand-ins for what they call outside them
function app(ctx, start) {
  const a = appOn(ctx, start);
  const X = new Function('window', 'return class {\n' + EXTRA + '\n};')(ctx.window);
  Object.getOwnPropertyNames(X.prototype).forEach((k) => { if (k !== 'constructor') a[k] = X.prototype[k].bind(a); });
  a.cards = [];
  a.blockedCard = (kind, spec) => a.cards.push(Object.assign({ kind }, spec));
  a.family = [];
  a.fcFamilyScreen = (kind, spec) => a.family.push(Object.assign({ kind }, spec));
  a.stages = [];
  a.stageScreen = (kind, spec) => a.stages.push(Object.assign({ kind }, spec));
  a.wantedSats = () => Math.round(Number(a.state.amount) || 0);
  a.balNow = () => ({ sats: a.have || 0 });
  a.satUsd = () => 0;
  a.cardFlowBusy = () => false;
  a.cardTapOver = () => '';
  a.back = () => {};
  return a;
}
const DAY = 86400;
const vals = (a) => a.renderFlashcard({ s: a.state, sc: a.state.screen });
const last = (l) => l[l.length - 1] || {};

(async () => {
  const tip = Math.floor(Date.now() / 1000) - 600;
  const keepHeader = (ctx) => ctx.storage.setItem('foxy.flashcard.header', JSON.stringify({ hex: mineHeader(tip, CHEAP), at: Date.now(), height: 800001 }));
  const H = await funded({ feePpk: 0, phone: withRelays(PHONE_WORDS) }, 20000);
  const S = await funded({ feePpk: 0, sharedMint: H.mint, words: OTHER_WORDS, phone: withRelays(OTHER_WORDS) }, 5000);
  [H, S].forEach((c) => { keepHeader(c); c.window.__foxyTestHooks = true; });
  const card = newCard(H, undefined, { floorBits: CHEAP });
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  H.W.cardSetName(card.key, 'Maya');
  card.tap();
  H.W.cardSeenNote(await H.W.cardLook(card, { mine: true }));

  /* ---- 1: DEPOSIT on a card's screen as last seen ------------------------------------------------------------------------------ */
  const a = app(H, { screen: 'home' });
  a.have = await H.W.balanceSats();
  const row = H.W.cardsMine().filter((r) => r.key === card.key)[0];
  a.state.fc = a.myCardFc(row);
  a.state.screen = 'flashcard';
  {
    const reads = [];
    a.fcRead = () => reads.push(1);
    vals(a).fcAdd();
    ok(a.state.screen === 'amount' && a.state.flow === 'cardAdd' && reads.length === 0, '1  DEPOSIT goes to SET AMOUNT with no tap, for the phone that owns the card');
    a.state.amount = '700';
    a.state.unit = 'SATS';
    a.fcAmountNext();
    const f = last(a.family);
    ok(f.title === 'DEPOSIT' && f.solid && f.solid.label === 'TAP CARD NOW' && f.plain && f.plain.label === 'SEND FOR PICKUP',
       '1  where the sheet would come up: TAP CARD NOW or SEND FOR PICKUP', JSON.stringify({ t: f.title, s: f.solid && f.solid.label, p: f.plain && f.plain.label }));
    ok(/next tap with its PIN, at any Foxy, within 7 days/.test(f.words || ''), '1  and what pickup means', f.words);
    f.plain.go();
    for (let i = 0; i < 400 && !a.toasts.some((t) => /sent for pickup/.test(t)); i++) await new Promise((r) => setTimeout(r, 5));
    ok(a.toasts.some((t) => /700 .*sent for pickup/.test(t) || /sent for pickup/.test(t)) && H.W.cardDropSummary(card.key).waiting.sat === 700,
       '1  SEND FOR PICKUP sends it', JSON.stringify(a.toasts.slice(-1)));
  }

  /* ---- 2: what waits, on MY CARDS and the card's screen -------------------------------------------------------------------------- */
  {
    const tile = a.myCardsVals().rows[0];
    ok(tile.lineFee === true && /TO PICK UP$/.test(tile.fee) && /^BY /.test(tile.feeNote), '2  MY CARDS’ tile: what waits to be picked up, and by when', tile.fee + ' ' + tile.feeNote);
    a.state.screen = 'flashcard';
    const notes = vals(a).fcNotes.map((n) => n.text);
    ok(notes.some((t) => /waiting for pickup until/.test(t)), '2  the card’s screen says it too', notes.join(' | '));
    // its pickup closed with nothing seen on the card: still on show, and a day after its date RESTORE LOST CARD takes it back
    const sent = H.W.cardDropRows().filter((r) => r.card === card.key && r.state === 'out')[0];
    // (the wallet's clock and the screens' own)
    const real = H.window.Date.now.bind(H.window.Date), realHere = Date.now;
    const at = (secs) => { H.window.Date.now = () => secs * 1000; Date.now = () => secs * 1000; };
    at(sent.D - DAY);
    const tile2 = a.myCardsVals().rows[0];
    const notes2 = vals(a).fcNotes.map((n) => n.text);
    ok(/700 NOT PICKED UP$/.test(tile2.fee) && /^BACK AFTER /.test(tile2.feeNote) && notes2.some((t) => /700 wasn’t picked up\. It comes back to you after /.test(t)),
       '2  after its pickup closed: not picked up, and when it comes back', tile2.fee + ' ' + tile2.feeNote + ' | ' + notes2.join(' | '));
    at(sent.D + DAY + 60);
    const opened = [];
    a.fcRestoreLost = () => opened.push(1);
    const n3 = vals(a).fcNotes.filter((n) => /wasn’t picked up\. Take it back from RESTORE LOST CARD/.test(n.text))[0];
    if (n3) n3.tap();
    const lost = a.fcLostRows().filter((r) => r.key === card.key)[0] || {};
    H.window.Date.now = real;
    Date.now = realHere;
    ok(!!n3 && opened.length === 1 && lost.ready === true && /700/.test(lost.sub), '2  a day after its date the note opens RESTORE LOST CARD, where the card is ready to take it back',
       JSON.stringify({ note: n3 && n3.text, ready: lost.ready, sub: lost.sub }));
  }

  /* ---- 3: SHARE DROP OFF ID ----------------------------------------------------------------------------------------------------- */
  let code = '';
  {
    const labels = vals(a).fcMenuItems.map((m) => m.label);
    ok(labels.indexOf('SHARE DROP OFF ID') === labels.indexOf('RENAME CARD') + 1, '3  SHARE DROP OFF ID is in the card’s menu, after RENAME CARD', labels.join());
    vals(a).fcMenuItems.filter((m) => m.label === 'SHARE DROP OFF ID')[0].tap();
    const ask = last(a.cards);
    ok(ask.title === 'SHARE DROP OFF ID' && ask.field && ask.retry === 'NEXT', '3  it says what it is for and asks who it is for', ask.reason);
    ask.go('Grandma');
    for (let i = 0; i < 400 && !a.stages.length; i++) await new Promise((r) => setTimeout(r, 5));
    const st = last(a.stages);
    ok(st.title === 'DROP OFF ID' && /For Grandma/.test(st.body) && st.above === 'SHARE', '3  the code is shown with SHARE', st.body);
    let shared = '';
    H.window.FoxyWallet.share = (t) => { shared = t; return true; };
    st.aboveGo();
    code = shared;
    ok(/^foxydrop1/.test(code), '3  SHARE hands over the code');
    const rows = vals(a).fcMenuItems.map((m) => m.label);
    ok(rows.indexOf('GRANDMA') === rows.indexOf('SHARE DROP OFF ID') + 1, '3  and the person is a row of the menu under it', rows.join());
    vals(a).fcMenuItems.filter((m) => m.label === 'GRANDMA')[0].tap();
    const del = last(a.cards);
    ok(del.title === 'DELETE GRANDMA?' && del.retry === 'DELETE', '3  pressing it asks to delete it', del.reason);
  }

  /* ---- 4: the person pastes it and sends -------------------------------------------------------------------------------------- */
  {
    const b = app(S, { screen: 'home' });
    b.have = await S.W.balanceSats();
    b.dropIdPasted(code);
    const name = last(b.cards);
    ok(name.title === 'DROP OFF ID' && name.field && name.field.value === 'MAYA' && name.retry === 'SAVE', '4  a pasted code is offered to be saved, under the card’s name', name.reason);
    name.go('Maya');
    const offer = last(b.cards);
    ok(offer.title === 'SEND TO MAYA' && offer.retry === 'SEND MONEY' && /goes to the card’s owner, not back to you/.test(offer.reason), '4  then SEND TO MAYA, and where unpicked money goes', offer.reason);
    offer.go();
    ok(b.state.screen === 'amount' && b.state.flow === 'cardDropTo', '4  SEND MONEY is SET AMOUNT');
    b.state.amount = '250';
    b.state.unit = 'SATS';
    b.fcAmountNext();
    for (let i = 0; i < 600 && !b.toasts.some((t) => /sent to Maya/.test(t)); i++) await new Promise((r) => setTimeout(r, 5));
    ok(b.toasts.some((t) => /sent to Maya\.$/.test(t)), '4  and says only that it was sent', JSON.stringify(b.toasts.slice(-1)));
    b.dropIdPasted('foxydrop1broken');
    ok(last(b.cards).title === 'THAT WON’T WORK', '4  a broken code is refused in words');
  }

  /* ---- 5: a reader's look that finds money offers PUT IT ON --------------------------------------------------------------------- */
  {
    const r = app(S, { screen: 'home' });
    r.fcPickupOffer({ card: card.key, amount: 950, unit: 'sat', drops: 2 });
    const f = last(r.family);
    // (the one MONEY FOUND screen, the keeper 2026-12-02: it was MONEY WAITING, PUT IT ON, LATER)
    ok(f.title === 'MONEY FOUND' && f.solid.label === 'ADD NOW' && f.plain.label === 'ADD LATER' && f.words === 'Waiting to go onto this card.', '5  money found for a card read here: MONEY FOUND, ADD NOW', f.words);
  }

  /* ---- 6 (red team 2026-11-27, L4): money made but not as the card takes it is not "Nothing was sent", and NEXT never goes dead -------- */
  {
    const c = app(S, { screen: 'home' });
    const realW = S.window.FoxyWallet;
    const fake = Object.create(realW);
    let sends = 0;
    fake.dropIdRefresh = () => Promise.resolve('active');
    fake.dropIdSend = () => { sends += 1; return Promise.reject(Object.assign(new Error('That money was made, but not the way the card takes it, so it can’t go on the card.'), { card: 'misfit-kept' })); };
    S.window.FoxyWallet = fake;
    c._dropTo = { tag: 'ab', name: 'Maya' };
    c.fcTyped = () => 300;
    c.dropToNext();
    for (let i = 0; i < 100 && !c.cards.length; i++) await new Promise((r) => setTimeout(r, 2));
    const said = last(c.cards);
    ok(said.title === 'NOT FOR THE CARD' && !/Nothing was sent/.test(String(said.reason)) && /was made/.test(String(said.reason)) && c._dropBusy === null,
       '6  money made but not as the card takes it: said so, never "Nothing was sent"', JSON.stringify({ title: said.title, reason: said.reason }));
    // a send that never answers: NEXT is free again after FC_DROP_BUSY_MS
    fake.dropIdSend = () => { sends += 1; return new Promise(() => {}); };
    c.FC_DROP_BUSY_MS = 30;
    c._dropTo = { tag: 'ab', name: 'Maya' };
    const before = sends;
    c.dropToNext();
    await new Promise((r) => setTimeout(r, 5));
    c.dropToNext();
    const whileBusy = sends - before;
    await new Promise((r) => setTimeout(r, 60));
    c._dropTo = { tag: 'ab', name: 'Maya' };
    c.dropToNext();
    await new Promise((r) => setTimeout(r, 5));
    S.window.FoxyWallet = realW;
    ok(whileBusy === 1 && sends - before === 2, '6  NEXT pressed again while a send is out sends nothing more, and after FC_DROP_BUSY_MS with no answer works again',
       JSON.stringify({ whileBusy, all: sends - before }));
    // SEND FOR PICKUP's own: kept for this phone, not "Nothing was sent"
    const d = app(H, { screen: 'home' });
    const realH = H.window.FoxyWallet;
    const fakeH = Object.create(realH);
    fakeH.cardDropSend = () => Promise.reject(Object.assign(new Error('That money was made but is not as the card writes it, so it was not sent. It comes back to this phone after its date.'), { card: 'misfit-kept' }));
    d.fcW = () => fakeH;
    d.fcDropSend(card.key, 300, 'sat');
    for (let i = 0; i < 100 && !d.cards.length; i++) await new Promise((r) => setTimeout(r, 2));
    ok(last(d.cards).title === 'KEPT FOR YOU' && /comes back to this phone/.test(String(last(d.cards).reason)), '6  SEND FOR PICKUP’s money made but not as the card writes it: KEPT FOR YOU', JSON.stringify(last(d.cards)));
  }

  console.log(failed ? '\n' + failed + ' card-delivery-ui check(s) failed' : '\nall card-delivery-ui checks pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + (e && e.stack || e)); process.exit(1); });
