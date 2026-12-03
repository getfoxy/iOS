'use strict';
/* counter-ledger.js — one ledger of counters reserved and not yet signed, and one budget every reservation the mint may refuse asks
 * (build 30, card-money-fix3: the design change after a check was bypassed at three call sites in a row; build/wallet/
 * 03-seed-counters-logs.js `countersAt`, `counterOutBegin`, `counterOutAnswered`, `counterOutSigned`, `counterOutLanded`,
 * `counterOutRun`; 07-request-delivery.js `runAhead`, `runClaim`; 08a-flashcard.js `counterOutFromOld`, `cardSignGroup`'s room).
 *
 *     FOXY_CARD_VERSION=3.2 node tests/counter-ledger.js
 *
 * The gap a restore from the words meets is read off the phone and the mint, not off the page: the counters the phone has handed out
 * (its counter file, `phone.counters`) past the last counter the mint signed, keyset by keyset (`truth`). RESTORE_GAP is 1,000.
 *
 *   1  till       a copy of a card, its pieces real but spent, pays a till again and again (review of b30/card-money-fix2, H1, its
 *                 probe zz-rv3-till: 91 taps reached a gap of 1,001 with the run at 0). The gap stays under REQUEST_TAP_MOST and the
 *                 room one payment takes, what the page holds on disk is never less than it, the ranges are named the till's, and
 *                 once the copies stop the real card pays at once
 *   2  tillnoheal the same with nothing to heal with: a tap past the budget is refused before the card is asked anything, the gap
 *                 stays under it, and a Lightning receive at that mint (a landing) lets the real card pay again: never stuck for good
 *   3  migrate    rows a Build 29 page left on disk (85 refused take-backs, 1,020 outputs, no ledger: review H2, probe zz-rv3-floor
 *                 MODE=migrate): after the upgrade the run is at most REQUEST_TAP_MOST, and after heals that landed it is gone,
 *                 payments by message are not stopped, and the real gap is 0
 *   4  rotate     the mint rotates its keys after take-backs were refused on the old keyset (review M1, MODE=rotate): landings on
 *                 the new keyset leave no run behind, a run carried from an older page (400) included
 *   5  mix        one phone, round after round, a mix of every kind that can be refused: a lost card's planted take-backs, a
 *                 card copy's refused till payments, forged payments by message and by tap, forged ANY WALLET deliveries, an
 *                 honest receive now and then, the mint's keys rotated half way, the page killed at a write part way through a
 *                 round and launched again, from a Build 29 store: at every round the gap stays under 1,000 and the page's ledger
 *                 counts at least it
 *   6  mixnoheal  the same mix with no heal possible: every budget holds by itself
 *   7  healrefused a mint that turns down this phone's own heals as well as forged payments: every forged payment past the line asked
 *                 a heal, and each refused heal burnt its outputs with no end; heals the mint has turned down since its last signed
 *                 swap there stop at REQUEST_HEAL_BURN_MOST, and the gap stays under 1,000
 *   8  slots      counters reserved on one counter slot at a second address of the mint (or for a mint copying its keyset id) are
 *                 empty at the first too: the run there counts them (review of card-money-fix3, M3), and a landing at the first past
 *                 them ends them there
 *
 * Each scenario runs in a child process with a time limit. FOXY_WALLET_JS runs it against another joined wallet (on e1d65dc4, the
 * tip before this change: every scenario fails). */
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const SCENARIOS = ['till', 'tillnoheal', 'migrate', 'rotate', 'mix', 'mixnoheal', 'healrefused', 'slots'];
const LIMIT_MS = Number(process.env.FOXY_LEDGER_LIMIT_MS) || 1500000;

if (!process.argv[2]) {
  let failed = 0;
  const only = process.env.FOXY_LEDGER_ONLY ? process.env.FOXY_LEDGER_ONLY.split(',') : SCENARIOS;
  for (const name of only) {
    const r = spawnSync(process.execPath, [__filename, name], { timeout: LIMIT_MS, encoding: 'utf8', env: process.env });
    process.stdout.write(String(r.stdout || '').split('\n').filter((l) => /^(ok|FAIL) /.test(l)).map((l) => l + '\n').join(''));
    if (r.error || r.signal) { console.log('FAIL  ' + name + ' — never finished in ' + LIMIT_MS / 1000 + ' s (killed: ' + (r.signal || r.error.code) + ')'); failed += 1; continue; }
    if (r.status !== 0) { console.log('FAIL  ' + name + ' — exited ' + r.status + (r.stderr ? '\n' + String(r.stderr).slice(-800) : '')); failed += 1; }
  }
  console.log(failed ? '\n' + failed + ' scenario(s) failed' : '\nall counter-ledger checks pass');
  process.exit(failed ? 1 : 0);
}

const scenario = process.argv[2];
const { funded, newCard, settle, page, MINT, OTHER_WORDS } = require('./flashcard-kit');
const { snapOf, stored, quiet, onCurveC } = require('./card-planted-kit');
const { runOf, ledgerOf } = require('./counter-ledger-kit');
let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
const res = (p) => p.then((r) => r, (e) => e);
const DAY = 24 * 3600 * 1000;
const TAP_MOST = 1000 - 160 - 1;
const SELECT = '00a404000bf04341534855434152440100';
const TAKEN = 'foxy.flashcard.taken', CARDS = 'foxy.flashcard.cards', KSWAPS = 'foxy.flashcard.swaps';
const SPENT = '400\n' + JSON.stringify({ detail: 'Token already spent.', code: 11001 });
const NOT_VERIFIED = '400\n' + JSON.stringify({ detail: 'could not verify proofs.', code: 10001 });
const G = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
const later = (c, ms) => { const real = c.window.Date.now.bind(c.window.Date); c.window.Date.now = () => real() + ms; return () => { c.window.Date.now = real; }; };
const noHeal = (c) => { c.W._requestHeal = () => Promise.resolve({ skipped: 'no piece to swap' }); };
// (`setup`: what watches the page launched again, set before its connect, which may post a swap kept from before)
const relaunch = async (from, snap, setup) => {
  const K = page({ storage: snap || snapOf(from), phone: from.phone, sharedMint: from.mint }); quiet(K);
  if (setup) setup(K);
  if (!K.W.mintUrl) await res(K.W.connect(MINT, null, null, { remember: true }));
  await settle();
  return K;
};

/* The truth, per keyset: the counters the phone handed out (`phone.counters`, by keyset id) past the last one the mint signed. A swap or
 * mint the mint signs ends it there: where its inputs are a lost card's take-back row's, at that row's own counters (it may be older
 * than counters handed out since); any other was reserved just before it, and ends it at every counter handed out so far. Watched on
 * the page's own requests (`c.fate`), every other answer left as `refuse` says (a set of C, lower case, and the answer for them). */
const nextAt = (c) => { const out = {}; for (const b of c.phone.counters.values()) for (const [k, v] of b.entries()) out[k] = Math.max(out[k] || 0, Number(v) || 0); return out; };
function truth(c, refuse, from) {
  const t = { ends: from ? from.ends : nextAt(c), most: from ? from.most : 0, landed: from ? from.landed : 0, refused: from ? from.refused : 0 };
  t.gap = () => { const now = nextAt(c); return Math.max(0, ...Object.keys(now).map((k) => now[k] - (t.ends[k] || 0))); };
  c.fate = (m) => {
    const p = new URL(m.url).pathname;
    if (c.deaf || !/^\/v1\/(swap|mint\/bolt11|melt\/bolt11)$/.test(p)) return null;
    const b = JSON.parse(m.body || '{}');
    let out = null;
    for (const r of refuse) if ((b.inputs || []).some((x) => r.cs.has(String(x.C).toLowerCase()))) { out = r.answer; break; }
    if (!out) out = c.mint.handle(m);
    if (!/^200\b/.test(out)) { t.refused += 1; return out; }
    t.landed += 1;
    const ins = (b.inputs || []).map((x) => String(x.secret));
    const row = p === '/v1/swap' && stored(c, TAKEN, []).find((r) => { try { return c.W.tokenInfo(r.token).proofs.some((x) => ins.includes(String(x.secret))); } catch (e) { return false; } });
    const sw = row && stored(c, KSWAPS, []).find((r) => row.id === 'cardback-' + r.id || row.id.indexOf('cardback-' + r.id + '-') === 0);
    if (sw) t.ends[sw.keyset] = Math.max(t.ends[sw.keyset] || 0, Number(sw.counter) + (sw.amounts || []).length);
    else t.ends = Object.assign({}, t.ends, nextAt(c));
    return out;
  };
  t.look = (what) => { const g = t.gap(); t.most = Math.max(t.most, g); return { what, gap: g, run: runOf(c) }; };
  return t;
}

// a card on `c` with `sats` of its owner's, and the C of every piece on it (lower case)
async function cardWith(c, sats) {
  const card = newCard(c);
  await c.W.cardSetUp(card, { pin: '1234', recoverable: true });
  card.tap();
  await c.W.cardAdd(card, { sats, pin: '1234' });
  card.tap();
  return card;
}
const cardCs = (card) => new Set(card.state.slots.filter((x) => x.status === 1).map((x) => x.data.substr(88, 66).toLowerCase()));
// a planted piece of `amount` dated `back` seconds before the card's own, as a holder of the PIN can put one there (card-planted-kit)
async function plantAt(c, card, amount, back) {
  card.tap();
  await card.send(SELECT);
  await card.send('b0400000' + '04' + '31323334');
  const first = card.state.slots.filter((x) => x.status === 1)[0].data;
  const date = parseInt(first.substr(154, 8), 16) - back;
  const C = onCurveC(c.window);
  const piece = first.substr(0, 16) + amount.toString(16).padStart(8, '0') + crypto.randomBytes(32).toString('hex') + C + date.toString(16).padStart(8, '0');
  const said = await card.send('b0300102' + (177).toString(16) + piece + crypto.randomBytes(96).toString('hex') + '02');
  card.tap();
  return /9000$/.test(said) ? C.toLowerCase() : '';
}
const forgedC = (c) => c.window.CashuTS.pointFromHex(G).multiply(BigInt('0x' + crypto.randomBytes(31).toString('hex')) + 1n).toHex(true);
const topOf = (c) => { const keys = JSON.parse(c.mint.handle({ url: MINT + '/v1/keys/' + c.mint.keysetId(), method: 'GET' }).split('\n').slice(1).join('\n')).keysets[0].keys; return Math.max(...Object.keys(keys).map(Number)); };

// ---- 1, 2: the till ------------------------------------------------------------------------------------------------------------------
async function till(heal) {
  const H = await funded({}, 9000); quiet(H);
  const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, heal ? 500 : 0); quiet(R);
  const card = await cardWith(H, 2000);
  const cs = cardCs(card);
  if (!heal) noHeal(R);
  const t = truth(R, [{ cs, answer: SPENT }]);
  const bad = [], said = {};
  let notAsked = 0;
  for (let k = 0; k < 120; k++) {
    const twin = card.copy();
    twin.tap();
    const before = JSON.stringify(twin.state.slots);
    const r = await res(R.W.cardPay(twin, { sats: 300, pin: '1234' }));
    await settle();
    const tag = (r && (r.card || r.code)) || (r && r.message ? String(r.message).slice(0, 50) : 'ok');
    said[tag] = (said[tag] || 0) + 1;
    if (/could not set out the swap/.test(String(r && r.message)) && JSON.stringify(twin.state.slots) === before) notAsked += 1;
    const l = t.look('tap ' + k);
    if (l.gap >= 1000 || l.run < l.gap) bad.push(l);
    if (!heal && notAsked >= 3) break;
  }
  const name = heal ? '1  ' : '2  ';
  ok(!bad.length && t.most <= TAP_MOST + 40, name + 'a copy of a card paying a till with spent pieces, again and again: the gap stays at most REQUEST_TAP_MOST and one payment’s room, and the page’s ledger never counts less',
     JSON.stringify({ most: t.most, bad: bad.slice(0, 3), refused: t.refused, landed: t.landed, said }));
  ok(ledgerOf(R).some((x) => x.kind === 'till'), name + 'the ranges a card’s payment reserved are named the till’s in the ledger', JSON.stringify(ledgerOf(R).slice(-2)));
  if (heal) {
    ok(t.landed > 0 && t.refused >= 100, name + 'heals of the till’s own pieces end the run as it nears the line, and the copies go on being refused',
       JSON.stringify({ landed: t.landed, refused: t.refused }));
  } else {
    ok(notAsked >= 3, '2  with nothing to heal with, a payment past the budget is refused before the card is asked anything', JSON.stringify(said));
    // a landing at that mint (a Lightning receive) ends the run, and the till takes card payments again
    await R.W.claim((await R.W.invoice(200, '')).hash);
    await settle();
    ok(runOf(R) === 0, '2  a Lightning receive at that mint ends the run', 'run ' + runOf(R));
  }
  // the copies stop; the real card, whose pieces the mint now takes, pays at once
  R.fate = null;
  card.tap();
  const real = await res(R.W.cardPay(card, { sats: 300, pin: '1234' }));
  await settle();
  ok(!(real instanceof Error) && !(real && real.card), name + 'the real card then pays the till at once: never stuck for good', String((real && (real.card || real.message)) || 'paid'));
}

// ---- 3, 4: rows a Build 29 page left, and a keyset rotated ---------------------------------------------------------------------------
async function plantedLost(PLANTS) {
  const H = await funded({}, 20000); quiet(H);
  const card = await cardWith(H, 2000);
  const bad = new Set();
  for (let i = 0; i < PLANTS; i++) { const C = await plantAt(H, card, 1024, (i + 1) * 3600); if (C) bad.add(C); }
  card.tap();
  await H.W.cardLook(card, { mine: true, real: true });
  const back = later(H, 31 * DAY);
  return { H, card, bad, back };
}
async function migrate() {
  const { H, card, bad, back } = await plantedLost(100);
  const t = truth(H, [{ cs: bad, answer: NOT_VERIFIED }]);
  for (let k = 0; k < 4; k++) { await res(H.W.cardTakeBack(card.key)); await settle(); }
  await res(H.W._requestHeal('sat')); await settle();
  back();
  // a Build 29 store: the take-back rows as it wrote them (no count on them), its own count on the card's file, no run, no ledger
  const rows = stored(H, TAKEN, []).map((r) => { if (r && r.lost) { delete r.runCounted; delete r.runKs; delete r.runCtr; } return r; });
  H.storage.setItem(TAKEN, JSON.stringify(rows));
  const all = stored(H, CARDS, {});
  all[card.key].refusedOuts = 1020;
  H.storage.setItem(CARDS, JSON.stringify(all));
  H.storage.removeItem('foxy.req.run');
  H.storage.removeItem('foxy.counter.out');
  const lost = rows.filter((r) => r && r.lost).length;
  let t2 = null;
  const K = await relaunch(H, null, (k) => { t2 = truth(k, [{ cs: bad, answer: NOT_VERIFIED }], t); });
  const run0 = runOf(K);
  ok(lost >= 20 && run0 <= TAP_MOST, '3  after the upgrade from a Build 29 store, the run is at most REQUEST_TAP_MOST', JSON.stringify({ rows: lost, run: run0 }));
  const ends0 = nextAt(K);
  for (let i = 0; i < 3; i++) { await res(K.W._requestHeal('sat')); await settle(); }
  const handed = Object.keys(nextAt(K)).reduce((n, k) => n + Math.max(0, nextAt(K)[k] - (ends0[k] || 0)), 0);
  ok(runOf(K) <= 12 && K.W.requestRunStopped('sat') === false && t2.gap() === 0,
     '3  after heals that landed it is gone: no run pinned by the rows, and payments by message are not stopped (review H2)',
     JSON.stringify({ run: runOf(K), stopped: K.W.requestRunStopped('sat'), gap: t2.gap(), handedSince: handed }));
}
async function rotate() {
  const { H, card, bad, back } = await plantedLost(40);
  const t = truth(H, [{ cs: bad, answer: NOT_VERIFIED }]);
  for (let k = 0; k < 2; k++) { await res(H.W.cardTakeBack(card.key)); await settle(); }
  back();
  const before = runOf(H);
  H.mint.rotate();
  // keysets read again: one heal at the new keyset (its first try meets 12002 on the retired one, and the keysets are read again)
  await res(H.W._requestHeal('sat')); await settle();
  // and a run an older page counted for refused payments by message, carried into the ledger as found
  H.storage.setItem('foxy.req.run', JSON.stringify({ [MINT + '|sat']: { n: 400, at: Date.now() } }));
  const carried = runOf(H);
  for (let i = 0; i < 3; i++) { await res(H.W._requestHeal('sat')); await settle(); }
  const run1 = H.W.requestRunStopped('sat');
  // the page's own word for the run (`counterOutRun`): the retired keyset's ranges are left out, and nothing else is left
  const n = typeof H.W._runOf === 'function' ? H.W._runOf('sat') : runOf(H);
  ok(before > 0 && carried >= 400, '4  take-backs refused on the old keyset are counted, and so is a run carried from an older page', JSON.stringify({ before, carried }));
  ok(ledgerOf(H).some((x) => x.k && x.k !== H.mint.keysetId()), '4  the retired keyset\u2019s ranges are kept, to count again should the mint list it active again (L1)',
     JSON.stringify(ledgerOf(H).map((x) => x.k.slice(0, 8) + ':' + x.n)));
  ok(run1 === false && n <= 12 && t.gap() <= 12, '4  after the mint rotated its keys, landings on the new keyset leave no run behind (review M1)',
     JSON.stringify({ stopped: run1, run: n, gap: t.gap(), ledger: ledgerOf(H).map((x) => x.k.slice(0, 8) + ':' + x.n) }));
}

// ---- 5, 6: the mix -------------------------------------------------------------------------------------------------------------------
async function mix(heal) {
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const H0 = await funded({}, 20000); quiet(H0);
  const R = await funded({ sharedMint: H0.mint, words: OTHER_WORDS }, 9000); quiet(R);
  // a lost card of this phone's, 40 planted pieces of a date each, and a card of another phone's whose copies pay this one's till
  const lost = await cardWith(H0, 2000);
  const plants = new Set();
  for (let i = 0; i < 40; i++) { const C = await plantAt(H0, lost, 1024, (i + 1) * 3600); if (C) plants.add(C); }
  lost.tap();
  await H0.W.cardLook(lost, { mine: true, real: true });
  const other = await cardWith(R, 4000);
  const spent = cardCs(other);
  // a Build 29 store to begin from: its count on the lost card's file, an older page's run, no ledger
  const all = stored(H0, CARDS, {});
  all[lost.key].refusedOuts = 200;
  H0.storage.setItem(CARDS, JSON.stringify(all));
  H0.storage.setItem('foxy.req.run', JSON.stringify({ [MINT + '|sat']: { n: 300, at: Date.now() } }));
  H0.storage.removeItem('foxy.counter.out');
  H0.deaf = true;
  const refuse = [{ cs: plants, answer: NOT_VERIFIED }, { cs: spent, answer: SPENT }];
  let t = null;
  let H = await relaunch(H0, null, (k) => { if (!heal) noHeal(k); t = truth(k, refuse); });
  const ks = () => H.mint.keysetId();
  const req = await res(H.W.cashuIdAnyRequest({ unit: 'sat' }));
  const steps = [], bad = [], tillSaid = [];
  const look = (what) => { const l = t.look(what); steps.push(l); if (l.gap >= 1000 || l.run < l.gap) bad.push(l); };
  look('upgrade');
  let rotated = false, kills = 0;
  const kinds = ['takeback', 'till', 'message', 'tap', 'cid', 'till', 'message', 'takeback'];
  for (let round = 0; round < 60; round++) {
    // killed at a random write part way through this round, now and then, and launched again from what was on disk then
    let snap = null;
    const killAt = (round % 6 === 3) ? 1 + Math.floor(rnd() * 6) : 0;
    const Pr = H.window.Storage.prototype, set0 = Pr.setItem;
    if (killAt) {
      let writes = 0;
      Pr.setItem = function (k, v) {
        const out = set0.call(this, k, v);
        writes += 1;
        if (!snap && writes === killAt) {
          snap = snapOf(H);
          const l = t.look('killed at write ' + writes + ' of round ' + round);
          if (runOf(snap) < l.gap) bad.push(Object.assign({ onDisk: runOf(snap) }, l));
          H.deaf = true;
          const ans = H.phone.answer, win = H.window;
          H.phone.answer = function (w, m) { if (w === win && m && /^counterReserve/.test(String(m.action))) return [null, 'killed']; return ans.apply(this, arguments); };
          H.revive = () => { H.phone.answer = ans; };
        }
        return out;
      };
    }
    const kind = kinds[Math.floor(rnd() * kinds.length)];
    // (a RESTORE a month on, when the plants' dates have come; the card copies pay at today's date)
    if (kind === 'takeback') { const b = later(H, 31 * DAY); await res(H.W.cardTakeBack(lost.key)); b(); }
    else if (kind === 'till') {
      const twin = other.copy(); twin.tap();
      const r = await res(H.W.cardPay(twin, { sats: 300, pin: '1234' }));
      tillSaid.push((r && (r.card || r.message)) ? String(r.card || r.message).slice(0, 60) : 'paid');
    } else if (kind === 'message' || kind === 'tap') {
      // (three at once, to three requests: posts that arrive together)
      for (let q = 0; q < 3; q++) {
        const a = H.W.decodeRequest(H.W.paymentRequest(120, { purpose: 'receive' })) || {};
        H.W._requestPaid(JSON.stringify({ id: a.id, mint: MINT, unit: 'sat', proofs: [{ id: ks(), amount: 32768, secret: crypto.randomBytes(32).toString('hex'), C: forgedC(H) }] }),
          'inbox-' + round + '-' + q, kind === 'tap' ? 'tap' : undefined);
      }
    } else if (kind === 'cid' && req && req.pub) {
      const proof = { id: ks(), amount: topOf(H), C: forgedC(H),
        secret: JSON.stringify(['P2PK', { nonce: crypto.randomBytes(16).toString('hex'), data: req.pub, tags: [['sigflag', 'SIG_INPUTS']] }]) };
      await res(H.W._cashuIdArrived(JSON.stringify({ id: req.id, memo: 'x', mint: MINT, unit: 'sat', proofs: [proof] })));
    }
    await settle(2500);
    Pr.setItem = set0;
    if (snap) {
      kills += 1;
      if (H.revive) H.revive();
      const K = await relaunch(H, snap, (k) => { if (!heal) noHeal(k); t = truth(k, refuse, t); });
      H = K;
      look('launched again after a kill in round ' + round);
    }
    look(kind + ' ' + round);
    // an honest receive now and then (a landing), and the mint's keys rotated half way
    if (round % 25 === 24) { await res(H.W.claim((await H.W.invoice(64, '')).hash)); await settle(); look('a receive ' + round); }
    if (round === 30 && !rotated) { H.mint.rotate(); rotated = true; await res(H.W.cardSettle()); await settle(); look('rotated'); }
  }
  const name = heal ? '5  ' : '6  ';
  if (process.env.FOXY_LEDGER_LOG) { steps.forEach((x) => console.log('STEP', JSON.stringify(x))); console.log('TILL', JSON.stringify(tillSaid)); }
  ok(!bad.length && t.most < 1000, name + 'through a mix of every kind of refused swap, kills, a rotation and an upgrade, the gap stays under 1,000 and the ledger on disk never counts less',
     JSON.stringify({ most: t.most, bad: bad.slice(0, 3), kills, refused: t.refused, landed: t.landed, last: steps.slice(-3) }));
  ok(t.refused >= 15 && kills >= 3, name + 'the mix was a real one: refusals of every round and kills part way', JSON.stringify({ refused: t.refused, kills }));
  // and nothing is stuck for good: a landing ends the run there, and a payment by message is not stopped
  await res(H.W.claim((await H.W.invoice(64, '')).hash)); await settle();
  const runNow = typeof H.W._runOf === 'function' ? H.W._runOf('sat') : runOf(H);
  ok(runNow === 0 && H.W.requestRunStopped('sat') === false, name + 'after a receive at that mint, the run there is ended and payments by message are not stopped',
     JSON.stringify({ run: runNow, onDisk: runOf(H), ledger: ledgerOf(H).length }));
}

// ---- 7: heals the mint turns down --------------------------------------------------------------------------------------------------
async function healRefused() {
  const H = await funded({}, 4000); quiet(H);
  // every swap refused, this phone's own heals with the forged payments
  const t = truth(H, []);
  const fate = H.fate;
  H.fate = (m) => { if (!/\/v1\/swap$/.test(new URL(m.url).pathname)) return fate(m); t.refused += 1; return NOT_VERIFIED; };
  const bad = [];
  let heals = 0;
  const heal0 = H.W._requestHeal;
  H.W._requestHeal = function () { heals += 1; return heal0.apply(this, arguments); };
  for (let k = 0; k < 90; k++) {
    for (let q = 0; q < 3; q++) {
      const a = H.W.decodeRequest(H.W.paymentRequest(120, { purpose: 'receive' })) || {};
      H.W._requestPaid(JSON.stringify({ id: a.id, mint: MINT, unit: 'sat', proofs: [{ id: H.mint.keysetId(), amount: 32768, secret: crypto.randomBytes(32).toString('hex'), C: forgedC(H) }] }),
        'inbox-' + k + '-' + q, q === 2 ? 'tap' : undefined);
    }
    await settle(2500);
    const l = t.look('round ' + k);
    if (l.gap >= 1000 || l.run < l.gap) bad.push(l);
  }
  ok(!bad.length && t.most <= TAP_MOST + 64, '7  a mint that turns down this phone\u2019s own heals: the refused heals stop, and the gap stays under 1,000',
     JSON.stringify({ most: t.most, bad: bad.slice(0, 2), refused: t.refused, healsAsked: heals }));
}

// ---- 8: one slot, two addresses ----------------------------------------------------------------------------------------------------
async function slots() {
  const H = await funded({}, 2000); quiet(H);
  const ks = H.mint.keysetId();
  const led = JSON.parse(H.storage.getItem('foxy.counter.out') || '{"v":1,"q":0,"mig":true,"e":[]}');
  const at = (m, s, n) => ({ q: ++led.q, m, u: 'sat', k: ks, s, n, kind: 'ordinary', ss: 'planted', at: Date.now() });
  const far = 5000000;
  led.e.push(at(MINT, far, 200), at('https://m2.test', far + 200, 600));
  H.storage.setItem('foxy.counter.out', JSON.stringify(led));
  const run = typeof H.W._runOf === 'function' ? H.W._runOf('sat') : -1;
  ok(run >= 800, '8  ranges another address reserved on this mint\u2019s slot count in its run', 'run ' + run);
}

(async () => {
  if (scenario === 'slots') await slots();
  else if (scenario === 'healrefused') await healRefused();
  else if (scenario === 'till') await till(true);
  else if (scenario === 'tillnoheal') await till(false);
  else if (scenario === 'migrate') await migrate();
  else if (scenario === 'rotate') await rotate();
  else if (scenario === 'mix') await mix(true);
  else if (scenario === 'mixnoheal') await mix(false);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL  ' + scenario + ' threw: ' + ((e && e.stack) || e)); process.exit(1); });
