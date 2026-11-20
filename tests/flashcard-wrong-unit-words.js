'use strict';
/* flashcard-wrong-unit-words.js — SEND > FOXY CARD typed in dollars: the words when the card's currency does not fit say the card's own.
 *
 *     node tests/flashcard-wrong-unit-words.js
 *
 * build/app/26f-flashcard.js, `fcSendPrepare`: a bitcoin card typed in dollars is loaded with their sats at this phone's price; with no
 * price it is refused, `wrong-unit`. That refusal named no card unit, so the screen (`fcFailed`, `fcUnitOf`) took it for bitcoin
 * whatever the card was, and only because a missing unit falls back to sats. And a card this phone set up for dollars was told
 * apart from a bitcoin card by its record alone: a dollar card with no record unit on it went down the bitcoin road and could read
 * THIS CARD HOLDS BITCOIN, "Type the amount in sats." Now the refusal carries the card's unit, and a card this phone holds as dollars
 * is loaded in dollars.
 */
const { JSDOM } = require('jsdom');
const { appOn } = require('./flashcard-ui-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};

function fresh(W) {
  const win = new JSDOM('<body><div id="dc-root"></div></body>', { url: 'https://foxy.test/' }).window;
  win.FoxyWallet = W;
  const app = appOn({ window: win, W }, { screen: 'flashcard' });
  app.fcW = () => W;
  app.fcRatePrice = () => 0;
  let shown = null;
  app.blockedCard = (id, spec) => { shown = { id, spec }; };
  return { app, shown: () => shown };
}
const caught = (f) => { try { return { got: f() }; } catch (e) { return { e }; } };

// a bitcoin card typed in dollars, with no price on this phone
{
  const prepared = [];
  const W = { cardHold: () => 'sat', cardUnits: () => [{ unit: 'sat', balance: 0, pieces: 0 }], cardPrepare: (c, n, o) => { prepared.push({ n, o }); return Promise.resolve({}); } };
  const { app, shown } = fresh(W);
  const card = { key: '02' + 'aa'.repeat(32), info: {}, record: { unit: 'sat' } };
  const r = caught(() => app.fcSendPrepare(card, 500, 'usd', { sats: 0, have: 100000 }));
  ok(!!r.e && r.e.card === 'wrong-unit' && r.e.cardUnit === 'sat' && r.e.noPrice === true && prepared.length === 0,
     'a bitcoin card typed in dollars with no price: refused, naming the card as bitcoin', r.e ? JSON.stringify({ card: r.e.card, cardUnit: r.e.cardUnit }) : 'not refused');
  if (r.e) app.fcFailed(r.e, {});
  const s = shown();
  ok(!!s && s.spec.title === 'THIS CARD HOLDS BITCOIN' && s.spec.reason === 'This phone has no Bitcoin price to load the card at. Type the amount in sats.',
     'and says so: THIS CARD HOLDS BITCOIN, type the amount in sats', s && JSON.stringify({ title: s.spec.title, reason: s.spec.reason }));
}
// a card this phone holds as dollars, its record not naming dollars: loaded in dollars, never told to type sats
{
  const prepared = [];
  const W = { cardHold: () => 'usd', cardUnits: () => null, cardPrepare: (c, n, o) => { prepared.push({ n, o }); return Promise.resolve({}); } };
  const { app } = fresh(W);
  const card = { key: '02' + 'bb'.repeat(32), info: {}, record: { unit: 'sat' } };
  const r = caught(() => app.fcSendPrepare(card, 500, 'usd', { sats: 0, have: 100000 }));
  ok(!r.e && prepared.length === 1 && prepared[0].n === 500 && prepared[0].o && prepared[0].o.unit === 'usd',
     'a dollar card typed in dollars is loaded with the dollars typed, with no price asked for', r.e ? (r.e.card + ': ' + r.e.message) : JSON.stringify(prepared));
}
// a dollar card typed in sats: its own words, THIS CARD HOLDS DOLLARS
{
  const W = { cardHold: () => 'usd', cardUnits: () => [{ unit: 'usd', balance: 0, pieces: 0 }], cardPrepare: () => Promise.resolve({}) };
  const { app, shown } = fresh(W);
  const card = { key: '02' + 'cc'.repeat(32), info: { units: true }, record: { unit: 'usd' } };
  const r = caught(() => app.fcSendPrepare(card, 1000, 'sat', null));
  ok(!!r.e && r.e.card === 'wrong-unit' && r.e.cardUnit === 'usd', 'a dollar card typed in sats: refused, naming the card as dollars', r.e ? r.e.cardUnit : 'not refused');
  if (r.e) app.fcFailed(r.e, {});
  const s = shown();
  ok(!!s && s.spec.title === 'THIS CARD HOLDS DOLLARS' && s.spec.reason === 'This card holds dollars, so it is loaded from your dollars.',
     'and says so: THIS CARD HOLDS DOLLARS, loaded from your dollars', s && JSON.stringify({ title: s.spec.title, reason: s.spec.reason }));
}
// a dollar card's refusal that carries a sats message is never shown under the dollars title with "type the amount in sats"
{
  const { app, shown } = fresh({});
  app.fcFailed({ card: 'wrong-unit', cardUnit: 'usd', noPrice: true, message: 'This phone has no Bitcoin price to load the card at. Type the amount in sats.' }, {});
  const s = shown();
  ok(!!s && s.spec.title === 'THIS CARD HOLDS DOLLARS' && !/sats/.test(String(s.spec.reason)) && s.spec.reason === 'This card holds dollars. Type the amount in dollars.',
     'a dollar card is never told to type the amount in sats', s && JSON.stringify({ title: s.spec.title, reason: s.spec.reason }));
}

console.log('\n' + (failed ? failed + ' flashcard-wrong-unit-words check(s) failed' : 'all flashcard-wrong-unit-words checks pass'));
process.exit(failed ? 1 : 0);
