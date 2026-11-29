'use strict';
/* mint-answer-keeps.js — one mint answer never ends what this phone holds for somebody.
 *
 *     node tests/mint-answer-keeps.js
 *
 * The owner's rule: a single mint answer never ends an obligation. Nothing is deleted on one answer; it is kept, marked,
 * asked again later, and set aside where the person can see it only once the mint has refused it so over days. The
 * review of 2026-11-20 (Local/reports/redteam-2026-11-20/mint-codes, H1 and M2) found the places that ended money on one
 * answer: a 10001 read as "never issued" whatever its words, and gonuts's "proof is pending" read as spent. Each answer
 * below is one a released mint gives, code and words as its source has them.
 *
 *   A. a payment waiting to be swapped in (the unclaimed list): kept, with its lock key, through a "not verified", a
 *      "no secret in proofs" and a "proof is pending", taken at the next walk; set aside, out of the balance and said,
 *      only after NOT_VERIFIED_ASKS refusals over at least three days; the payer of a payment being taken is told 409
 *      (UNCONFIRMED), never 422, on a "not verified".
 *   B. a card's payment kept with no route: the same answers leave it kept, and the next try settles it (p2).
 *   C. a card's payment swapped as it is taken (a TAKEN row): `waiting`, the row kept, and paid at the next settle; let
 *      go as pieces the mint did not sign only after the refusals over days. */
const { loadReal, fakeMint, nativePhone, PHONE_WORDS } = require('./harness');
const { funded, newCard, settle: kitSettle, OTHER_WORDS } = require('./flashcard-kit');

const MINT = 'https://m.test';
const PAYER_WORDS = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
const DAY = 24 * 60 * 60 * 1000;
let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
const JSONERR = (code, detail) => '400\n' + JSON.stringify({ code, detail });
const isSwap = (m) => /\/v1\/swap$/.test(new URL(String(m.url || '')).pathname);

function page(o) {
  const opts = o || {};
  const phone = nativePhone({ words: opts.words || PHONE_WORDS });
  let mint = opts.mint || null;
  const reply = (w, id, text, err) => setTimeout(() => w.FoxyWallet._scanResult(id, text, err), 0);
  const ctx = loadReal({
    bridge: (w, m) => {
      if (m.action === 'mintRequest') {
        const f = ctx.fate ? ctx.fate(m) : null;
        if (f) return reply(w, m.id, f);
        return reply(w, m.id, mint.handle(m));
      }
      if (m.action === 'inboxAnswer') { ctx.answers.push(Number(m.status)); return reply(w, m.id, 'ok'); }
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => { phone.attach(w); if (!mint) mint = fakeMint(w, { p2pk: true }); },
  });
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  ctx.mint = mint;
  ctx.answers = [];
  ctx.fate = null;
  return ctx;
}

const settle = async () => { for (let i = 0; i < 400; i++) await new Promise((r) => setTimeout(r, 0)); };
const offline = (W) => W._privacy({ tor: 'connecting', progress: 0, everUp: true, unprotected: false, transport: 'direct' });
const online = (W) => W._privacy({ tor: 'up', progress: 100, everUp: true, unprotected: false, transport: 'direct' });
const read = (c, k, d) => { try { const v = JSON.parse(c.storage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
// the mint answers the next `n` swaps `said`, then as itself
const refuseSwaps = (c, n, said) => { let left = n; c.fate = (m) => (isSwap(m) && left-- > 0 ? said : null); };

// the answers a mint gives that are not "spent", and must never end a payment on their own
const ONE_ANSWERS = [
  ['CDK 0.15+', JSONERR(10001, 'Token not verified')],
  ['Nutshell 0.19+', JSONERR(10001, 'no secret in proofs')],
  ['CDK main', JSONERR(10001, 'Could not verify DLEQ proof')],
  ['Nutshell 0.16-0.18', JSONERR(10003, 'proofs could not be verified')],
  ['gonuts', JSONERR(11001, 'proof is pending')],
];

async function unclaimedWorld() {
  const rx = page();
  await rx.W.connect(MINT, { remember: true });
  await rx.W.primeLocks();
  await rx.W.claim((await rx.W.invoice(500, '')).hash);
  const payer = page({ mint: rx.mint, words: PAYER_WORDS });
  await payer.W.connect(MINT, { remember: true });
  await payer.W.claim((await payer.W.invoice(3000, '')).hash);
  return { rx, payer };
}
// a payment of `sats` to a request of rx's, locked to it (or not: `plain`), arriving as `_requestPaid` gets it
async function arrive(t, sats, plain, viaOffline) {
  const W = t.rx.W;
  const ask = W.decodeRequest(W.paymentRequest(sats, { purpose: 'receive' })) || {};
  const pay = await t.payer.W.sendToken(sats, plain ? { unit: 'sat' } : { unit: 'sat', lockTo: ask.lockTo });
  if (viaOffline) offline(W);
  t.rx.answers.length = 0;
  await W._requestPaid(JSON.stringify({ id: ask.id, mint: MINT, unit: 'sat', proofs: W.tokenInfo(pay.token).proofs }), 'inbox-' + ask.id);
  await settle();
  if (viaOffline) online(W);
  return ask.id;
}

async function partA() {
  /* A1: kept with no route, then each one answer at the next walk: the row and its lock key stay, and the walk after takes it */
  for (const [who, said] of ONE_ANSWERS) {
    const t = await unclaimedWorld();
    const W = t.rx.W;
    const id = await arrive(t, 120, false, true);
    const before = await W.balanceSats();
    ok(!!read(t.rx, 'foxy.req.unclaimed', {})[id] && before === 620, 'A1 ' + who + ': kept with no route', String(before));
    refuseSwaps(t.rx, 1, said);
    await W.claimUnclaimed();
    await settle();
    const row = read(t.rx, 'foxy.req.unclaimed', {})[id];
    ok(!!row && !!read(t.rx, 'foxy.req.lockkeys', {})[id] && (await W.balanceSats()) === 620,
      'A1 ' + who + ': one answer at the walk leaves the row, its lock key and the balance as they were',
      JSON.stringify({ row: !!row, key: !!read(t.rx, 'foxy.req.lockkeys', {})[id], balance: await W.balanceSats() }));
    await W.claimUnclaimed();
    await settle();
    ok(!read(t.rx, 'foxy.req.unclaimed', {})[id] && W.balanceIn(MINT, 'sat') === 620, 'A1 ' + who + ': and the next walk takes it into the pile',
      String(W.balanceIn(MINT, 'sat')));
  }

  /* A2: "not verified" written on the row, and asked again with the keysets read again */
  {
    const t = await unclaimedWorld();
    const W = t.rx.W;
    const id = await arrive(t, 150, false, true);
    let keysAsked = 0;
    let left = 1;
    t.rx.fate = (m) => {
      if (/\/v1\/keys(ets)?(\/|$)/.test(new URL(String(m.url || '')).pathname)) keysAsked += 1;
      return isSwap(m) && left-- > 0 ? JSONERR(10001, 'Token not verified') : null;
    };
    await W.claimUnclaimed();
    await settle();
    const row = read(t.rx, 'foxy.req.unclaimed', {})[id] || {};
    ok(row.nv && row.nv.n === 1 && row.nv.first > 0, 'A2: the refusal is written on the row', JSON.stringify(row.nv));
    ok(keysAsked > 0, 'A2: and the mint’s keysets are read again for the next asking', String(keysAsked));
  }

  /* A3: refused so over days: set aside, out of the balance, said; its lock key kept */
  {
    const t = await unclaimedWorld();
    const W = t.rx.W;
    const told = [];
    W.onSetAside((l) => told.push(...l));
    const id = await arrive(t, 130, false, true);
    // three refusals already, the first four days ago
    const rows = read(t.rx, 'foxy.req.unclaimed', {});
    rows[id].nv = { n: 2, first: Date.now() - 4 * DAY, last: Date.now() - DAY };
    t.rx.storage.setItem('foxy.req.unclaimed', JSON.stringify(rows));
    t.rx.fate = (m) => (isSwap(m) ? JSONERR(10001, 'Token not verified') : null);
    await W.claimUnclaimed();
    await settle();
    ok(!!read(t.rx, 'foxy.req.unclaimed', {})[id] && W.unprovedAside().length === 0, 'A3: the third refusal over days still keeps it (four are asked for)',
      JSON.stringify(W.unprovedAside()));
    await W.claimUnclaimed();
    await settle();
    const aside = W.unprovedAside();
    ok(!read(t.rx, 'foxy.req.unclaimed', {})[id] && aside.length === 1 && aside[0].amount === 130 && aside[0].mint === MINT,
      'A3: the fourth, over three days, sets it aside where it can be seen', JSON.stringify(aside));
    ok(!!read(t.rx, 'foxy.req.lockkeys', {})[id], 'A3: and its lock key stays: the pieces kept apart are locked to it');
    ok(told.length === 1 && told[0].amount === 130 && told[0].unit === 'sat', 'A3: the person is told, as a restore’s set-aside is', JSON.stringify(told));
    ok((await W.balanceSats()) === 500, 'A3: and it is out of the balance', String(await W.balanceSats()));
  }

  /* A4: a locked payment taken online (told first), its swap answered "not verified": kept for the next walk */
  {
    const t = await unclaimedWorld();
    const W = t.rx.W;
    refuseSwaps(t.rx, 1, JSONERR(10001, 'Token not verified'));
    const id = await arrive(t, 140, false, false);
    await settle();
    ok(t.rx.answers[0] === 200 && !!read(t.rx, 'foxy.req.unclaimed', {})[id] && !!read(t.rx, 'foxy.req.lockkeys', {})[id],
      'A4: a locked payment the payer was told was paid stays on the list, with its lock key, after one "not verified"',
      JSON.stringify({ answers: t.rx.answers, row: !!read(t.rx, 'foxy.req.unclaimed', {})[id] }));
    await W.claimUnclaimed();
    await settle();
    ok(!read(t.rx, 'foxy.req.unclaimed', {})[id] && W.balanceIn(MINT, 'sat') === 640, 'A4: and the next walk takes it', String(W.balanceIn(MINT, 'sat')));
  }

  /* A5: unlocked ecash taken online, its swap answered "not verified": the payer is told 409 (UNCONFIRMED), the row kept */
  {
    const t = await unclaimedWorld();
    const W = t.rx.W;
    refuseSwaps(t.rx, 1, JSONERR(10001, 'Token not verified'));
    const id = await arrive(t, 160, true, false);
    await settle();
    ok(t.rx.answers[0] === 409 && !!read(t.rx, 'foxy.req.unclaimed', {})[id],
      'A5: the payer is told UNCONFIRMED (409), never "not taken" (422), and the copy stays', JSON.stringify({ answers: t.rx.answers }));
    await W.claimUnclaimed();
    await settle();
    ok(!read(t.rx, 'foxy.req.unclaimed', {})[id] && W.balanceIn(MINT, 'sat') === 660, 'A5: and the next walk takes it', String(W.balanceIn(MINT, 'sat')));
  }

  /* A6: the 12 hours stay for a payment nothing here proved (`unproved`, a forged post): refused as not verified, it is not
   * asked at the next walk, and is asked again once 12 hours have gone (`claimNvDue`); a proved one is asked at once (A1) */
  {
    const t = await unclaimedWorld();
    const W = t.rx.W;
    const id = await arrive(t, 170, false, true);
    const rows = read(t.rx, 'foxy.req.unclaimed', {});
    rows[id].unproved = true;
    t.rx.storage.setItem('foxy.req.unclaimed', JSON.stringify(rows));
    let swaps = 0;
    let left = 1;
    t.rx.fate = (m) => { if (!isSwap(m)) return null; swaps += 1; return left-- > 0 ? JSONERR(10001, 'Token not verified') : null; };
    await W.claimUnclaimed();
    await settle();
    const asked = swaps;
    await W.claimUnclaimed();
    await settle();
    ok(asked >= 1 && swaps === asked && !!read(t.rx, 'foxy.req.unclaimed', {})[id],
      'A6: an unproved payment refused as not verified is not asked again at the next walk', JSON.stringify({ asked, swaps }));
    const aged = read(t.rx, 'foxy.req.unclaimed', {});
    aged[id].nv.last = Date.now() - 13 * 60 * 60 * 1000;
    aged[id].nv.first = Math.min(Number(aged[id].nv.first) || Date.now(), aged[id].nv.last);
    t.rx.storage.setItem('foxy.req.unclaimed', JSON.stringify(aged));
    await W.claimUnclaimed();
    await settle();
    ok(swaps > asked && !read(t.rx, 'foxy.req.unclaimed', {})[id] && W.balanceIn(MINT, 'sat') === 670,
      'A6: and 13 hours on it is asked again, and taken', JSON.stringify({ swaps, balance: W.balanceIn(MINT, 'sat') }));
  }
}

/* ---- B and C: a card's payments (flashcard-kit) ---- */
const cardOffline = (c) => c.W._privacy({ tor: 'connecting', progress: 0, everUp: true, unprotected: false, transport: 'direct' });
const cardOnline = (c) => c.W._privacy({ tor: 'up', progress: 100, everUp: true, unprotected: false, transport: 'direct' });
async function cardWorld() {
  const H = await funded({}, 9000);
  const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
  const card = newCard(H, undefined, {});
  await H.W.cardSetUp(card, { pin: '1234' });
  card.tap();
  await H.W.cardAdd(card, { sats: 2000, pin: '1234' });
  return { H, R, card };
}
function tap(ctx, card, how) {
  ctx.nfc = card;
  card.tap();
  return ctx.W.cardSession('Hold the card to the top of the phone', how);
}

async function partB() {
  for (const [who, said] of ONE_ANSWERS) {
    const { R, card } = await cardWorld();
    const heard = [];
    R.W.onCardKeptLost((x) => heard.push(x));
    cardOffline(R);
    card.tap();
    const got = await R.W.cardPay(card, { sats: 592, pin: '1234', offline: true }).then((r) => r, (e) => ({ refused: e && e.message }));
    if (!got || !got.hash) { ok(false, 'B ' + who + ': the card paid with no route', JSON.stringify(got)); continue; }
    const id = got.hash.slice(4);
    let n = 0;
    R.fate = (m) => (isSwap(m) && n++ === 0 ? said : null);
    cardOnline(R);
    await R.W.claimUnclaimed();
    await kitSettle();
    const k1 = R.W.cardKept(id);
    ok(k1 && k1.state === 'kept' && (await R.W.balanceSats()) === 592 && heard.length === 0,
      'B ' + who + ': one answer leaves the kept payment kept, counted, and nobody told it is spent',
      JSON.stringify({ state: k1 && k1.state, balance: await R.W.balanceSats(), told: heard.length }));
    for (let i = 0; i < 2; i++) { await R.W.claimUnclaimed(); await kitSettle(); }
    const k2 = R.W.cardKept(id);
    ok(k2 && k2.state === 'settled' && (await R.W.balanceSats()) === 592, 'B ' + who + ': and a later try settles it',
      JSON.stringify({ state: k2 && k2.state, balance: await R.W.balanceSats() }));
    R.fate = null;
  }
}

async function partC() {
  // C1: one "not verified" on a card's payment swapped as it is taken: `waiting`, the row kept, and paid at the next settle
  for (const [who, said] of [ONE_ANSWERS[0], ONE_ANSWERS[3], ONE_ANSWERS[4]]) {
    const { R, card } = await cardWorld();
    const rb = await R.W.balanceSats();
    let n = 0;
    R.fate = (m) => (isSwap(m) && n++ === 0 ? said : null);
    const got = await tap(R, card, (link) => R.W.cardPay(link, { sats: 100, pin: '1234' })).then((r) => r, (e) => e);
    ok(got && got.card === 'waiting' && R.W.cardTaken().length === 1, 'C1 ' + who + ': the payment waits, its row kept',
      JSON.stringify({ card: got && got.card, taken: R.W.cardTaken().length }));
    await R.W.cardSettle();
    ok(R.W.cardTaken().length === 0 && (await R.W.balanceSats()) === rb + 100, 'C1 ' + who + ': and the next settle pays it',
      String((await R.W.balanceSats()) - rb));
    R.fate = null;
  }
  // C2: refused so over days: let go as pieces the mint did not sign, and not before
  {
    const { R, card } = await cardWorld();
    R.fate = (m) => (isSwap(m) ? JSONERR(10001, 'Token not verified') : null);
    const got = await tap(R, card, (link) => R.W.cardPay(link, { sats: 100, pin: '1234' })).then((r) => r, (e) => e);
    ok(got && got.card === 'waiting', 'C2: the first refusal waits', got && got.card);
    for (let i = 0; i < 3; i++) await R.W.cardSettle();
    ok(R.W.cardTaken().length === 1, 'C2: four refusals in a minute keep it: refused so over days is asked for', String(R.W.cardTaken().length));
    const rows = read(R, 'foxy.flashcard.taken', []);
    rows[0].nv.first = Date.now() - 4 * DAY;
    R.storage.setItem('foxy.flashcard.taken', JSON.stringify(rows));
    const out = await R.W.cardSettle();
    ok(R.W.cardTaken().length === 0 && out.some((x) => x.state === 'bad'), 'C2: refused so over three days, it is let go as pieces the mint did not sign',
      JSON.stringify(out));
    R.fate = null;
  }
  // C3: on the card's holder's own phone, the pieces let go after the bound are on its file of the card first (RESTORE LOST CARD)
  {
    const { H, card } = await cardWorld();
    H.fate = (m) => (isSwap(m) ? JSONERR(10001, 'Token not verified') : null);
    const got = await tap(H, card, (link) => H.W.cardPay(link, { sats: 100, pin: '1234' })).then((r) => r, (e) => e);
    if (!(got && got.card === 'waiting')) {
      ok(false, 'C3: the holder’s phone takes a payment from its own card, and it waits', JSON.stringify({ card: got && got.card, message: got && got.message }));
    } else {
      const signed = card.state.slots.filter((x) => x.status === 2).map((x) => x.data.substr(24, 64));
      const rows = read(H, 'foxy.flashcard.taken', []);
      rows.forEach((r) => { r.nv = { n: 3, first: Date.now() - 4 * DAY, last: Date.now() - DAY }; });
      H.storage.setItem('foxy.flashcard.taken', JSON.stringify(rows));
      const out = await H.W.cardSettle();
      const filed = (H.W.cardsKnown()[card.key] || {}).pieces || {};
      ok(out.some((x) => x.state === 'bad') && H.W.cardTaken().length === 0 && signed.length > 0 && signed.every((n) => !!filed[n]),
        'C3: on the holder’s phone, the pieces let go after the bound are kept on its file of the card first',
        JSON.stringify({ out, filed: signed.filter((n) => !!filed[n]).length + '/' + signed.length }));
    }
    H.fate = null;
  }
}

/* D: a card's payment kept with no route, refused for its keyset, its signature, or as not adding up (review 2026-11-20,
 * after H1). One answer keeps it, marked, with the mint's keysets read again; for its signature or its sums it ends only once
 * refused so over days AND its date is near, and for its keyset never (posted again on the keyset active). A fee this phone
 * works out from the mint's keys, just read, to have changed stays final. */
const KEPT_ANSWERS = [
  /* (a refusal for the keyset is never an ending, card 3.0 review 2026-11-20 T2: the card's signature does not bind the outputs' keyset,
   * and the same signed swap is posted on the keyset active at the next connection) */
  ['a keyset inactive (12002)', JSONERR(12002, 'keyset inactive'), 'kept'],
  ['a keyset unknown (Nutshell 11000)', JSONERR(11000, 'keyset id unknown.'), 'kept'],
  ['the signature refused (Nutshell 11000)', JSONERR(11000, 'signature for P2PK does not verify'), 'unwound'],
  ['the witness refused (11010)', JSONERR(11010, 'Witness signature is not valid: locktime has passed'), 'unwound'],
  ['not balanced (CDK 11005)', JSONERR(11005, 'Inputs: 8, Outputs: 9, expected_fee: 0. Transaction inputs should equal outputs less fee'), 'retired'],
];
async function keptOne(say) {
  const { H, R, card } = await cardWorld();
  const heard = [];
  R.W.onCardKeptLost((x) => heard.push(x));
  cardOffline(R);
  card.tap();
  const got = await R.W.cardPay(card, { sats: 592, pin: '1234', offline: true }).then((r) => r, (e) => ({ refused: e && e.message }));
  return { H, R, card, heard, got, id: got && got.hash ? got.hash.slice(4) : '' };
}
async function partD() {
  for (const [who, said, ends] of KEPT_ANSWERS) {
    // D1: one answer, then the mint as itself
    {
      const { R, heard, id } = await keptOne();
      if (!id) { ok(false, 'D1 ' + who + ': the card paid with no route'); continue; }
      let n = 0;
      R.fate = (m) => (isSwap(m) && n++ === 0 ? said : null);
      cardOnline(R);
      await R.W.claimUnclaimed();
      await kitSettle();
      const k1 = R.W.cardKept(id) || {};
      ok(k1.state === 'kept' && k1.nv && k1.nv.n === 1 && (await R.W.balanceSats()) === 592 && heard.length === 0,
        'D1 ' + who + ': one answer leaves it kept, marked, counted, and nobody told',
        JSON.stringify({ state: k1.state, nv: k1.nv, balance: await R.W.balanceSats(), told: heard.length }));
      for (let i = 0; i < 2; i++) { await R.W.claimUnclaimed(); await kitSettle(); }
      ok((R.W.cardKept(id) || {}).state === 'settled' && (await R.W.balanceSats()) === 592, 'D1 ' + who + ': and a later try settles it',
        JSON.stringify({ state: (R.W.cardKept(id) || {}).state }));
      R.fate = null;
    }
    // D2: refused so over days, its date still far: kept; its date near too: over, as before
    {
      const { R, heard, id } = await keptOne();
      if (!id) continue;
      R.fate = (m) => (isSwap(m) ? said : null);
      cardOnline(R);
      const age = () => {
        const all = read(R, 'foxy.flashcard.kept', []);
        all.forEach((r) => { if (r.id === id) r.nv = { n: 3, first: Date.now() - 4 * DAY, last: Date.now() - DAY }; });
        R.storage.setItem('foxy.flashcard.kept', JSON.stringify(all));
      };
      await R.W.claimUnclaimed(); await kitSettle();
      age();
      await R.W.claimUnclaimed(); await kitSettle();
      ok((R.W.cardKept(id) || {}).state === 'kept' && heard.length === 0, 'D2 ' + who + ': refused so over days, its date far: still kept',
        JSON.stringify({ state: (R.W.cardKept(id) || {}).state }));
      // its date near: the clock moved to just past it
      const date = (R.W.cardKept(id) || {}).dates.first;
      const real = R.window.Date.now.bind(R.window.Date);
      R.window.Date.now = () => Math.max(real(), date * 1000 + 3600 * 1000);
      age();
      await R.W.claimUnclaimed(); await kitSettle();
      R.window.Date.now = real;
      // (kept: told only that it is late; ended: told once, why)
      const toldRight = ends === 'kept' ? heard.every((x) => x.cause === 'late') : heard.length === 1;
      ok((R.W.cardKept(id) || {}).state === ends && toldRight, 'D2 ' + who + ': refused so over days and its date near: ' + ends,
        JSON.stringify({ state: (R.W.cardKept(id) || {}).state, told: heard.map((x) => x.cause) }));
      R.fate = null;
    }
  }
  // D3: the fee changed, worked out by this phone from the mint's keys just read: final at once, as before
  {
    const { H, R, heard, id } = await keptOne();
    H.mint.feeIs(500);
    cardOnline(R);
    await R.W.claimUnclaimed(); await kitSettle();
    ok((R.W.cardKept(id) || {}).state === 'retired' && heard.length === 1, 'D3: a fee this phone sees changed in the mint’s own keys retires it at once',
      JSON.stringify({ state: (R.W.cardKept(id) || {}).state, why: (R.W.cardKept(id) || {}).why }));
    H.mint.feeIs(0);
  }
}

const only = process.env.KEEPS_ONLY || '';
(async () => {
  if (!only || only === 'D') await partD();
  if (!only || only === 'A') await partA();
  if (!only || only === 'B') await partB();
  if (!only || only === 'C') await partC();
  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
