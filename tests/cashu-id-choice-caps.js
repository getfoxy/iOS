'use strict';
/* cashu-id-choice-caps.js — what a stranger who knows the Ecash ID can make this phone do with deliveries at a mint it
 * does not use, now that one with no answer is written down as it came, checked by no mint (red team EID-P2), and the
 * card's BRING IT HOME on one not quoted yet.
 *
 *     node tests/cashu-id-choice-caps.js
 *
 *   E1  forged deliveries at a mint that does not exist never push a real payment waiting for its receiver off the list:
 *       at most three wait unchecked, and none takes a checked one's place (08e-cashu-id.js `cidOfferKeep`)
 *   E2  and they do not use up the five an hour a payment at a mint with a remembered answer asks that mint by: they have
 *       a count of their own (`foxy.cid.foreign.unchecked`)
 *   E3  a remembered SEND IT BACK for a payer that did not prove who it is: written down unquoted, and nothing is asked of
 *       that mint or of this phone's own until the receiver answers
 *   E4  BRING IT HOME on one payment quotes the way home for everything waiting there, and another payment's card, which
 *       said the fee is asked first, still asks it first: nothing is taken until that card has shown the fee; and the
 *       app's word for the card it showed (`cashuIdDecide`'s `unquoted`) is kept to
 *
 * Pages on harness.js's fake mints, as tests/cashu-id-choice.js runs them. */
const H = require('./harness');
const { loadReal, fakeMint, nativePhone, PHONE_WORDS } = H;

const FORGE = 'https://forge.test';
const MINIBITS = 'https://minibits.test';
const PAYER_WORDS = 'letter advice cage absurd amount doctor acoustic avoid letter advice cage above';
const OTHER_WORDS = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
// the generator point: a key and a one-time key that are points, and a mint's signature that is one, from nobody
const G = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';

let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};
setTimeout(() => { console.log('WATCHDOG: a scenario never finished'); process.exit(2); }, 240000).unref();

const mints = {};
let relay = [];

function page(words) {
  const phone = nativePhone({ words });
  const said = { asked: [], sign: 0 };
  const reply = (w, id, t, e) => setTimeout(() => w.FoxyWallet._scanResult(id, t, e), 0);
  const ctx = loadReal({
    bridge: (w, m) => {
      if (m.action === 'mintRequest') {
        const url = String(m.url || '');
        said.asked.push({ url, body: String(m.body || '') });
        const host = (/^https:\/\/([^/]+)/.exec(url) || [])[1] || '';
        const mint = host === 'forge.test' ? mints.forge : host === 'minibits.test' ? mints.minibits : null;
        if (!mint) return setTimeout(() => w.FoxyWallet._scanResult(m.id, null, 'no such host'), 5);
        return reply(w, m.id, mint.handle(m));
      }
      if (m.action === 'nostrSend') { relay.push({ target: m.target, body: m.body }); return reply(w, m.id, '3'); }
      if (m.action === 'cashuIdInboxOpen' || m.action === 'cashuIdCopiesOpen') return reply(w, m.id, '1');
      if (m.action === 'cashuIdInboxClose') return reply(w, m.id, 'ok');
      if (m.action === 'cashuIdSign') said.sign += 1;
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => {
      phone.attach(w);
      if (!mints.forge) mints.forge = fakeMint(w, { p2pk: true, fill: 21, units: ['sat', 'usd'], quoteFrom: 10000 });
      if (!mints.minibits) mints.minibits = fakeMint(w, { p2pk: true, fill: 23, quoteFrom: 40000 });
    },
  });
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  ctx.W._cashuIdAheadMs = 3600000;
  ctx.W._cashuIdRetryMs = 40;
  ctx.said = said;
  ctx.store = (k, d) => { try { const v = JSON.parse(ctx.storage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
  ctx.put = (k, v) => ctx.storage.setItem(k, JSON.stringify(v));
  ctx.offers = [];
  ctx.W._onCashuIdOffer = (v) => ctx.offers.push(v);
  return ctx;
}

const pile = (ctx, url) => (ctx.store('foxy.cashu.proofs.' + url, []) || []).reduce((n, p) => n + Number(p.amount || 0), 0);
const asked = (ctx, host) => ctx.said.asked.filter((x) => x.url.indexOf(host) >= 0).length;
// a new hour for both counts of deliveries at mints this phone does not use
const newHour = (R) => { R.put('foxy.cid.foreign', []); R.put('foxy.cid.foreign.unchecked', []); };
let forged = 0;
/* A delivery as another wallet's NUT-18 payload, at a mint that does not exist: every check on the phone passes it (a
 * locked piece, a one-time key, a DLEQ's shape), and no mint ever signed it. */
const forgery = () => {
  forged += 1;
  const hex = (n) => (n.toString(16).padStart(8, '0')).repeat(8);
  return JSON.stringify({ mint: 'https://nowhere.test', unit: 'sat', memo: '', proofs: [{
    id: '00ffeeddccbbaa99', amount: 64, C: G, p2pk_e: G,
    secret: JSON.stringify(['P2PK', { nonce: hex(forged), data: G, tags: [] }]),
    dleq: { e: hex(forged + 1000), s: hex(forged + 2000), r: hex(forged + 3000) },
  }] });
};

async function run() {
  const C = page(PAYER_WORDS);
  await C.W.connect(FORGE, { remember: true });
  await C.W.claim((await C.W.invoice(500, '', { unit: 'usd' })).hash);
  await C.W.claim((await C.W.invoice(20000, '')).hash);
  const cId = await C.W.cashuIdMine();
  await C.W.cashuIdShown();
  await C.W.cashuIdNext();
  const D = page(OTHER_WORDS);
  await D.W.connect(FORGE, { remember: true });
  await D.W.claim((await D.W.invoice(3000, '')).hash);

  const B39 = C.window.FoxyBip39;
  let first = true, made = 0;
  const receiver = async () => {
    const R = page(first ? PHONE_WORDS : B39.generateMnemonic(B39.wordlist, 128));
    first = false;
    await R.W.connect(MINIBITS, { remember: true });
    R.id = await R.W.cashuIdMine();
    made += 1;
    await C.W.cashuIdAdd(R.id.text, 'Alice ' + made);
    C.W.cashuIdName(0, 'Alice ' + made);
    await D.W.cashuIdAdd(R.id.text, 'Alice');
    await R.W.cashuIdAdd(cId.text, 'Carol');
    return R;
  };
  let to = null;
  const pay = async (P, amount, unit) => { relay = []; await P.W.cashuIdPay(to.id.text, amount, unit ? { unit } : {}); return relay[0].body; };

  /* ---- E1: forgeries never push a real payment off ---- */
  console.log('E1: forged deliveries and the real ones waiting');
  {
    const R = to = await receiver();
    // eight real payments at forge.test, each quoted by its own BRING IT HOME (checked by forge.test's keys), waiting
    for (let i = 0; i < 8; i++) {
      newHour(R);
      const got = await R.W._cashuIdArrived(await pay(C, 100 + i));
      const v = R.offers[R.offers.length - 1];
      const d = got === 'waiting' && v ? await R.W.cashuIdDecide(v.key, 'home', false) : { state: got };
      if (d.state !== 'waiting') { ok(false, 'E1: real payment ' + (i + 1) + ' waits, quoted', JSON.stringify(d)); break; }
    }
    const real = R.W.cashuIdWaiting().filter((v) => v.host === 'forge.test').map((v) => v.key);
    ok(real.length === 8 && R.said.sign === 0 && pile(R, FORGE) === 0, 'E1: eight real payments wait, quoted, nothing taken', String(real.length));
    newHour(R);
    const said = [];
    for (let i = 0; i < 5; i++) said.push(await R.W._cashuIdArrived(forgery()));
    const left = R.W.cashuIdWaiting();
    ok(real.every((k) => left.some((v) => v.key === k)), 'E1: five forgeries in an hour push none of the eight real ones off the list',
      JSON.stringify({ said, real: left.filter((v) => v.host === 'forge.test').length }));
    ok(left.length <= 10 && left.filter((v) => v.host === 'nowhere.test').length === 2 && said.filter((s) => s === 'refused').length === 3,
      'E1: two fit in the ten places, and the rest are refused (the relays still hold them)', JSON.stringify(said));
    ok(asked(R, 'nowhere.test') === 0, 'E1: and nothing is asked of their mint');
    // with the ten places full, a new one with no answer (unchecked) is refused, not written over a real one
    newHour(R);
    const got = await R.W._cashuIdArrived(await pay(C, 120));
    ok(got === 'refused' && R.W.cashuIdWaiting().length === 10 && real.every((k) => R.W.cashuIdWaiting().some((v) => v.key === k)),
      'E1: with the ten places full, a new unchecked one is refused, and every real one still waits', got);
    // one checked by its mint's keys (BRING IT HOME remembered for dollars there, too small to cross) lets a forgery go first
    newHour(R);
    R.put('foxy.cid.choice.forge.test', 'home');
    const gotU = await R.W._cashuIdArrived(await pay(C, 2, 'usd'));
    const now = R.W.cashuIdWaiting();
    ok(gotU === 'waiting' && now.length === 10 && now.filter((v) => v.unit === 'usd').length === 1
      && now.filter((v) => v.host === 'nowhere.test').length === 1 && real.every((k) => now.some((v) => v.key === k)),
      'E1: a checked one, past ten, lets the oldest unchecked one go, not a real one', JSON.stringify({ gotU, n: now.length }));
    R.put('foxy.cid.choice.forge.test', '');

    const R2 = to = await receiver();
    newHour(R2);
    const said2 = [];
    for (let i = 0; i < 5; i++) said2.push(await R2.W._cashuIdArrived(forgery()));
    ok(R2.W.cashuIdWaiting().length === 3 && said2.filter((s) => s === 'waiting').length === 3,
      'E1: at most three wait unchecked, though the list has room', JSON.stringify(said2));
    // and a real payment at a mint with an answer goes by them
    const body = await pay(C, 150);
    newHour(R2);
    R2.put('foxy.cid.choice.forge.test', 'home');
    const before = R2.W.cashuIdWaiting().length;
    const got2 = await R2.W._cashuIdArrived(body);
    ok(got2 === 'taken' && R2.W.cashuIdWaiting().length === before, 'E1: a real payment at a mint with an answer is not held up by them', got2);
  }

  /* ---- E2: forgeries do not use up the five an hour that ask a mint ---- */
  console.log('\nE2: a count of their own');
  {
    const R = to = await receiver();
    newHour(R);
    R.put('foxy.cid.choice.forge.test', 'home');
    const said = [];
    for (let i = 0; i < 6; i++) said.push(await R.W._cashuIdArrived(forgery()));
    const b0 = Number(await R.W.balanceSats()) || 0;
    const got = await R.W._cashuIdArrived(await pay(C, 300));
    ok(got === 'taken' && (Number(await R.W.balanceSats()) || 0) > b0,
      'E2: after six forgeries in the hour, a real payment at a mint with BRING IT HOME remembered still comes home', JSON.stringify({ said, got }));
  }

  /* ---- E3: a remembered SEND IT BACK that cannot be used asks no mint ---- */
  console.log('\nE3: a remembered SEND IT BACK for an unproved payer');
  {
    const R = to = await receiver();
    R.put('foxy.cid.choice.forge.test', 'back');
    const home0 = asked(R, 'minibits.test');
    const got = await R.W._cashuIdArrived(await pay(D, 240));
    const v = R.offers[R.offers.length - 1] || {};
    ok(got === 'waiting' && R.offers.length === 1 && v.unquoted === true && v.back === false, 'E3: it waits for its receiver, unquoted, with the card', JSON.stringify({ got, v }));
    ok(asked(R, 'forge.test') === 0 && asked(R, 'minibits.test') === home0,
      'E3: nothing is asked of forge.test, nor of the home mint, until a tap', JSON.stringify({ forge: asked(R, 'forge.test'), home: asked(R, 'minibits.test') - home0 }));
    // a payer that proved who it is is still sent back with no card
    const gotC = await R.W._cashuIdArrived(await pay(C, 260));
    ok(gotC === 'back' && R.offers.length === 1, 'E3: one from a payer that proved who it is is still sent back by itself', gotC);
  }

  /* ---- E4: each card shows its own fee before anything is taken ---- */
  console.log('\nE4: BRING IT HOME on one quotes them all; the other card still asks the fee first');
  {
    const R = to = await receiver();
    newHour(R);
    await R.W._cashuIdArrived(await pay(C, 300));
    await R.W._cashuIdArrived(await pay(C, 200));
    const [vA, vB] = R.offers;
    ok(R.offers.length === 2 && vA.unquoted && vB.unquoted, 'E4: two payments wait, neither quoted');
    const dA = await R.W.cashuIdDecide(vA.key, 'home', false, { unquoted: true });
    ok(dA.state === 'waiting' && dA.view && !dA.view.unquoted && dA.view.lands > 0, 'E4: BRING IT HOME on the first: the fee asked, its card shows it', JSON.stringify(dA));
    const nowB = R.W.cashuIdWaiting().filter((v) => v.key === vB.key)[0] || {};
    ok(nowB.unquoted === true, 'E4: the second, whose card said the fee is asked first, is still one whose fee was not shown', JSON.stringify(nowB));
    const b0 = Number(await R.W.balanceSats()) || 0;
    const dB = await R.W.cashuIdDecide(vB.key, 'home', false, { unquoted: true });
    ok(dB.state === 'waiting' && dB.view && !dB.view.unquoted && dB.view.lands > 0 && R.said.sign === 0 && pile(R, FORGE) === 0
      && (Number(await R.W.balanceSats()) || 0) === b0, 'E4: its BRING IT HOME asks the fee and shows it on its own card; nothing is taken', JSON.stringify(dB));
    // the app's word for the card it showed: one that said the fee is asked first is asked first, whatever the row says
    const dA2 = await R.W.cashuIdDecide(vA.key, 'home', false, { unquoted: true });
    ok(dA2.state === 'waiting' && R.said.sign === 0 && pile(R, FORGE) === 0, 'E4: a press from a card that showed no fee asks the fee again, and takes nothing', JSON.stringify(dA2));
    const dB2 = await R.W.cashuIdDecide(vB.key, 'home', false, { unquoted: false });
    ok(dB2.state === 'taken' && (Number(await R.W.balanceSats()) || 0) > b0, 'E4: pressed from the card that showed the fee: it comes home', JSON.stringify(dB2));
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
}

run().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
