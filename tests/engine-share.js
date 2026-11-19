'use strict';
/* engine-share.js — a shop's payment engine pays an Ecash ID as any phone does (docs/ECASH-ID.md, "Shops").
 *
 *     node tests/engine-share.js
 *
 * tests/fixtures/engine-share.json is one share as the engine delivers it: the holder's test words and ID, the mint's
 * key seed (so the harness's fake mint here is that mint), the message, its two gift wraps (to a drop key of the day
 * it was made and of the next), and three shares the engine must never send, each signed by the mint as a real one is.
 * FoxyTests/CashuIDTests.swift opens the same two wraps with the native code and signs every piece.
 *
 *   A  the share is the shape the app sends (no `from`, no `tag`, a note, a pad; every piece locked to the ID blinded by
 *      its own E, a locktime and a blinded refund key, nothing else; the mint's DLEQ on each), its wraps go to the drop
 *      keys of two days running, and the holder's page takes it: 'taken', the amount in the balance, "From an Ecash ID"
 *      and the note; the same message again is 'seen'
 *   B  changed three ways it is not taken, and nothing is signed for it: the bare ID key as the lock ('unblinded', its
 *      receiver asked), a locktime under a day out, a second key beside the blinded ID (each 'refused')
 *   C  what an earlier build that collected a shop's sales left on a phone: its list of shops is dropped as the page
 *      loads; a collection it left part done is kept untouched (the one record of what a collaborator was owed) and an
 *      empty one dropped; the collection's history row stays, as an ordinary RECEIVED row; an outbox row that carries
 *      that build's payout name is delivered as any other; the wallet has no shop calls left
 *
 * The page's clock is set to the time the share was made, so its thirty-day locktime is as far out as it was then. */
const fs = require('fs');
const path = require('path');
const H = require('./harness');
const { loadReal, fakeMint, nativePhone, cashuIdKeys, cashuIdOneTime, cashuIdDropKey } = H;

const F = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'engine-share.json'), 'utf8'));
const MINT = F.mint.url;
const PAYEE_WORDS = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const DAY = 86400;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms) => { const end = Date.now() + (ms || 5000); while (Date.now() < end) { if (await fn()) return true; await wait(25); } return false; };

let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};

let mint = null;
let relay = [];
let relayDown = false;
let mintDown = false;
const errors = [];

function page(words, opts) {
  const o = opts || {};
  const phone = nativePhone({ words });
  const said = { sign: 0 };
  const reply = (w, id, t, e) => setTimeout(() => w.FoxyWallet._scanResult(id, t, e), 0);
  const realNow = Date.now;
  const skew = F.madeAt - realNow();
  const ctx = loadReal({
    storage: o.storage,
    bridge: (w, m) => {
      if (m.action === 'mintRequest') return mintDown ? reply(w, m.id, null, 'the mint did not answer') : reply(w, m.id, mint.handle(m));
      if (m.action === 'nostrSend') {
        if (relayDown) return reply(w, m.id, null, 'no relay answered');
        relay.push({ target: m.target, body: m.body });
        return reply(w, m.id, '3');
      }
      if (/^cashuId(InboxOpen|CopiesOpen)$/.test(m.action)) return reply(w, m.id, '1');
      if (m.action === 'cashuIdInboxClose') return reply(w, m.id, 'ok');
      if (m.action === 'cashuIdSign') said.sign += 1;
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => {
      // the page's clock at the moment the share was made, moving on from there
      w.Date.now = () => realNow() + skew;
      w.addEventListener('error', (e) => errors.push(String((e && e.message) || e)));
      phone.attach(w);
      if (!mint) mint = fakeMint(w, { p2pk: true, seed: F.mint.seed, versionByte: F.mint.versionByte || 0 });
    },
  });
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  ctx.W._cashuIdRetryMs = 40;
  ctx.W._cashuIdAheadMs = 3600000;
  ctx.said = said;
  ctx.store = (k, d) => { try { const v = JSON.parse(ctx.storage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
  ctx.put = (k, v) => ctx.storage.setItem(k, JSON.stringify(v));
  return ctx;
}

const balance = async (ctx) => Number(await ctx.W.balanceSats()) || 0;
const logRows = (ctx) => ctx.store('foxy.cashu.log', []) || [];
const plain = (v) => JSON.parse(JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? Number(x)
  : (x && typeof x === 'object' && typeof x.toNumber === 'function' && !Array.isArray(x) ? x.toNumber() : x))));
const secretOf = (pr) => { try { return JSON.parse(pr.secret); } catch (e) { return null; } };
// the page's log and warning lines while `fn` runs, and what it resolved
async function heard(ctx, fn) {
  const lines = [];
  const logs = [];
  [console, ctx.window.console].forEach((c) => ['log', 'warn'].forEach((k) => logs.push([c, k, c[k]])));
  logs.forEach(([c, k, f]) => { c[k] = (...a) => { lines.push(a.join(' ')); f.apply(c, a); }; });
  try { return { got: await fn(), lines }; } finally { logs.forEach(([c, k, f]) => { c[k] = f; }); }
}

async function run() {
  const A = page(F.holder.words);
  await A.W.connect(MINT, { remember: true });
  const keysAnswer = JSON.parse(mint.handle({ url: MINT + '/v1/keys', method: 'GET', body: '' }).split('\n').slice(1).join('\n'));
  ok(JSON.stringify(keysAnswer.keysets.map((k) => k.id)) === JSON.stringify(F.mint.keysets.map((k) => k.id)),
    'the fake mint here is the fixture’s: the same keyset from the same seed', JSON.stringify(keysAnswer.keysets.map((k) => k.id)));
  const mine = await A.W.cashuIdMine();
  ok(mine && mine.id === F.holder.id && mine.text === F.holder.text, 'the page’s Ecash ID is the one the share was paid to');

  /* ---- A: the share ------------------------------------------------------- */
  const msg = JSON.parse(F.content);
  ok(msg.v === 2 && msg.type === 'foxy-cashu-id' && /^cashuB/.test(msg.token) && /^0[23][0-9a-f]{64}$/.test(msg.E),
    'A the envelope: v 2, foxy-cashu-id, a cashuB token and E', JSON.stringify(Object.keys(msg)));
  ok(Object.keys(msg).every((k) => ['v', 'type', 'token', 'E', 'note', 'pad'].indexOf(k) >= 0) && !('from' in msg) && !('tag' in msg),
    'A nothing but the app’s own fields, and no from or tag: the engine is nobody’s contact', JSON.stringify(Object.keys(msg)));
  ok(msg.note === F.note && msg.note.length <= 140, 'A the note, at most 140 characters', msg.note);
  ok(typeof msg.pad === 'string' && /^0*$/.test(msg.pad) && msg.pad.length <= Math.max(256, Math.floor(msg.token.length / 2)),
    'A the pad: zeros, no longer than the app’s own rule allows', String(msg.pad && msg.pad.length));
  const info = A.W.tokenInfo(msg.token);
  const proofs = plain(info.proofs);
  const keys = cashuIdKeys(Buffer.from(A.window.FoxyBip39.mnemonicToSeedSync(F.holder.words)));
  ok(String(info.mint).replace(/\/+$/, '') === MINT && (info.unit || 'sat') === F.unit && proofs.reduce((n, p) => n + Number(p.amount), 0) === F.amount,
    'A the token: at the fixture’s mint, in its unit, for its amount', JSON.stringify({ mint: info.mint, unit: info.unit }));
  ok(proofs.length >= 1 && proofs.length <= 100 && proofs.some((p) => p.p2pk_e === msg.E), 'A 1 to 100 pieces, and E is one of theirs');
  ok(JSON.stringify(F.pieces) === JSON.stringify(proofs.map((p) => ({ secret: p.secret, e: p.p2pk_e }))),
    'A the fixture\u2019s list of pieces (what FoxyTests signs) is the token\u2019s, secret and E');
  ok(proofs.every((p) => {
    const s = secretOf(p);
    if (!s || s[0] !== 'P2PK' || !p.p2pk_e) return false;
    const t = cashuIdOneTime(keys.d, p.p2pk_e, s[1].data);
    return !!t && t.L === s[1].data && s[1].data !== F.holder.id;
  }), 'A every piece is locked to the ID blinded by its own E: the holder’s words find each one’s key');
  ok(proofs.every((p) => {
    const tags = (secretOf(p)[1].tags || []);
    const names = tags.map((t) => t[0]).sort().join(',');
    const lt = Number((tags.find((t) => t[0] === 'locktime') || [])[1]);
    const refund = (tags.find((t) => t[0] === 'refund') || []);
    return names === 'locktime,refund' && lt === F.T && refund.length === 2 && refund[1] !== F.refund;
  }), 'A and nothing else: the locktime and one refund key, blinded (the engine’s own is not on it)');
  const madeS = Math.floor(F.madeAt / 1000);
  const day30 = Math.floor((madeS + 30 * DAY) / DAY) * DAY;
  ok(F.T >= day30 && F.T < day30 + DAY, 'A the locktime is the day thirty days on, at a second of it, the app’s own rule', String(F.T - madeS));
  ok(proofs.every((p) => p.dleq && [p.dleq.e, p.dleq.s, p.dleq.r].every((x) => /^[0-9a-f]{64}$/.test(String(x)))), 'A the mint’s DLEQ on every piece');
  ok(F.wraps.length === 2 && F.wraps[1].day === F.wraps[0].day + 1 && F.wraps[0].day === Math.floor(F.madeAt / (DAY * 1000)),
    'A two wraps: the day it was made, and the next', JSON.stringify(F.wraps.map((x) => x.day)));
  ok(F.wraps.every((x) => x.event.kind === 1059 && x.slot >= 0 && x.slot < 16 && x.dropPub === cashuIdDropKey(F.holder.nostr, x.day, x.slot)
    && JSON.stringify(x.event.tags) === JSON.stringify([['p', x.dropPub]]) && x.dropPub !== F.holder.nostr),
    'A each to one of that day’s sixteen drop keys, never the delivery key, and naming nothing else');
  ok(F.wraps[0].event.pubkey !== F.wraps[1].event.pubkey && F.wraps[0].event.content !== F.wraps[1].event.content,
    'A each wrap its own: its own key and its own seal');

  const before = await balance(A);
  const signs = A.said.sign;
  ok((await A.W._cashuIdArrived(F.content)) === 'taken', 'A the holder’s page takes it');
  ok((await balance(A)) - before === F.amount, 'A the amount is in the balance', String((await balance(A)) - before));
  ok(A.said.sign > signs, 'A signed on the phone, by the one-time key of each piece (cashuIdSign)');
  const row = logRows(A).find((e) => e.dir === 'in') || {};
  ok(row.memo === 'From an Ecash ID' && row.cid === 'in', 'A its history row: From an Ecash ID', JSON.stringify({ memo: row.memo, cid: row.cid }));
  const meta = A.store('foxy.txmeta', {}) || {};
  ok(meta[row.hash] && meta[row.hash].note === F.note, 'A with its note', JSON.stringify(meta[row.hash] || null));
  ok((await A.W._cashuIdArrived(F.content)) === 'seen' && (await balance(A)) - before === F.amount, 'A the same message again: seen, nothing more');
  // the second wrap carries the same message: it is the same payment
  ok((await A.W._cashuIdArrived(F.content)) === 'seen', 'A as the next day’s wrap brings it: one receipt');

  /* ---- B: three shares the engine must never send ------------------------ */
  const cases = [
    ['bare', 'the bare ID key as the lock, no E', 'unblinded'],
    ['nearLocktime', 'a locktime under a day out', 'refused'],
    ['secondKey', 'a second key beside the blinded ID', 'refused'],
  ];
  for (const [key, what, want] of cases) {
    const body = F.variants[key];
    const bal = await balance(A);
    const s0 = A.said.sign;
    const r = await heard(A, () => A.W._cashuIdArrived(body));
    const proofsV = plain(A.W.tokenInfo(JSON.parse(body).token).proofs);
    ok(r.got === want, 'B ' + what + ': ' + want, r.got);
    ok((await balance(A)) === bal, 'B ' + what + ': nothing in the balance');
    if (key === 'bare') {
      ok(A.said.sign === s0, 'B ' + what + ': nothing signed on the phone');
      ok(proofsV.every((p) => secretOf(p)[1].data === F.holder.id && !p.p2pk_e), 'B ' + what + ': (it is that: locked to the ID itself)');
    } else {
      ok(r.lines.some((l) => /not locked to one key alone, or its time lock is too near/.test(l)), 'B ' + what + ': refused for that', r.lines.join(' | ').slice(0, 300));
    }
    if (key === 'nearLocktime') {
      ok(proofsV.every((p) => { const lt = Number((secretOf(p)[1].tags.find((t) => t[0] === 'locktime') || [])[1]); return lt > madeS && lt - madeS < DAY; }),
        'B ' + what + ': (it is that: the locktime is under a day after the share was made)');
    }
    if (key === 'secondKey') {
      ok(proofsV.every((p) => { const tags = secretOf(p)[1].tags; const more = tags.find((t) => t[0] === 'pubkeys'); return more && more.length === 2; }),
        'B ' + what + ': (it is that: a pubkeys tag with one more key)');
    }
  }

  /* ---- C: what an earlier build left behind ------------------------------ */
  {
    const SHOP_ROW = { dir: 'in', sats: 7400, feeSats: 0, settled: true, state: 'success', hash: 'shop-k1-0', mint: MINT, at: madeS - 3600,
      memo: '3 sales from Fox Prints', cid: 'shop',
      shop: { name: 'Fox Prints', host: 'shop.example.com', at: F.madeAt - 3600000, n: 3, total: 7400, unit: 'sat',
        ids: [['aaaaaaaaaaaaaaaa', 'Ana']], list: 'A-1001,2100,0;A-1002,2100;A-1003,3200;' } };
    const RUNS = { 'shop.example.com': { id: 'k2', at: F.madeAt - 60000, n: 2, earlier: 0, pend: {},
      gs: { [MINT + '|sat']: { key: MINT + '|sat', mint: MINT, unit: 'sat', n: 2, got: 4200, hash: 'shop-k2-0', keep: [],
        owed: { [F.holder.id]: { nostr: F.holder.nostr, name: 'Ana', amount: 2100, n: 2, paid: false, round: 0 } } } } } };
    const SHOPS = [{ id: 'shop.example.com', url: 'https://shop.example.com', host: 'shop.example.com', name: 'Fox Prints', onion: false,
      at: 1, lastAt: F.madeAt - 3600000, lastN: 3, lastWhy: '', paid: [{ id: F.holder.id, name: 'Ana', n: 1, at: 1 }] }];
    const errs0 = errors.length;
    const L = page(PAYEE_WORDS, { storage: {
      'foxy.shops': JSON.stringify(SHOPS),
      'foxy.shop.runs': JSON.stringify(RUNS),
      'foxy.cashu.log': JSON.stringify([SHOP_ROW]),
    } });
    ok(L.storage.getItem('foxy.shops') === JSON.stringify(SHOPS), 'C the list of shops is kept as it was: a return to Build 26 needs it');
    ok(L.storage.getItem('foxy.shop.runs') === JSON.stringify(RUNS), 'C a collection left part done is kept as it was: the one record of who was owed');
    ok(!('shops' in L.W) && !('shopCollectNow' in L.W) && !('shopAdd' in L.W) && !('_onShopCollect' in L.W),
      'C the wallet has no shop calls left', Object.keys(L.W).filter((k) => /shop/i.test(k)).join(','));
    await L.W.connect(MINT, { remember: true });
    await wait(50);
    ok(L.storage.getItem('foxy.shop.runs') === JSON.stringify(RUNS), 'C and nothing writes it once the wallet is connected');
    const OLD_ROW = Object.assign(JSON.parse(JSON.stringify(SHOP_ROW)), { hash: 'shop-k0-0', at: madeS - 100 * DAY });
    OLD_ROW.shop.at = F.madeAt - 100 * DAY * 1000;
    L.put('foxy.cashu.log', [SHOP_ROW, OLD_ROW]);
    H.rebook(L);  // a row of an earlier build, put in by hand: the books start from here
    const told = await L.W.shopLeftover();
    ok(told.due === true && told.shops.join() === 'Fox Prints', 'C the card is due once: the shop linked', JSON.stringify(told));
    ok(told.owed.length === 1 && told.owed[0].name === 'Ana' && told.owed[0].amount === 2100 && told.owed[0].sent === false,
      'C and who is still owed, by name and amount', JSON.stringify(told.owed));
    const rowsNow = L.store('foxy.cashu.log', []);
    ok(rowsNow[0].shop.list === SHOP_ROW.shop.list && rowsNow[1].shop.list === undefined && rowsNow[1].shop.ids === undefined && rowsNow[1].sats === 7400,
      'C a collection row over ninety days old keeps its total, not its orders or collaborators');
    L.W.shopLeftTold();
    ok((await L.W.shopLeftover()).due === false, 'C once shown, the card is not due again');
    const kept = (await L.W.transactions(50)).find((e) => e.hash === 'shop-k1-0');
    ok(!!kept && kept.dir === 'in' && kept.sats === 7400 && kept.memo === '3 sales from Fox Prints', 'C the collection’s history row stays, an ordinary RECEIVED row');
    ok(errors.length === errs0, 'C no page error from any of it', errors.slice(errs0).join(' | '));
    for (const [what, value] of [['an empty record', '{}'], ['an unreadable one', 'not json']]) {
      const E2 = page(PAYEE_WORDS, { storage: { 'foxy.shop.runs': value } });
      ok(E2.storage.getItem('foxy.shop.runs') === null, 'C ' + what + ' is dropped as the page loads');
    }

    // an outbox row the earlier build wrote for a collaborator's payout, with its payout name: delivered as any other
    await A.W.cashuIdAdd((await L.W.cashuIdMine()).text, 'Ben');
    relay = [];
    relayDown = true;
    const out = await A.W.cashuIdPay((await L.W.cashuIdMine()).text, 300, { note: 'Fox Prints · your share of 2 sales' });
    ok(out && out.sent === false, 'C a payment the relays did not take waits in the outbox');
    const rows = A.store('foxy.cid.outbox', []);
    rows.forEach((r) => { if (r.id === out.row) r.shopPay = 'shop.example.com|k2|' + MINT + '|sat|' + F.holder.id + '|0'; });
    A.put('foxy.cid.outbox', rows);
    relayDown = false;
    const rowOf = () => A.store('foxy.cid.outbox', []).find((r) => r.id === out.row) || {};
    await A.W.cashuIdDeliver();
    ok(await until(() => rowOf().sentAt > 0, 3000) && relay.length >= 1, 'C one carrying that build’s payout name goes once a relay takes it');
    A.put('foxy.shop.runs', RUNS);
    const marked = (await A.W.shopLeftover()).owed;
    ok(marked.length === 1 && marked[0].sent === true, 'C a collaborator whose payout is in the outbox under its payout name is said sent, not owed', JSON.stringify(marked));
    ok((await L.W._cashuIdArrived(relay[0].body)) === 'taken', 'C and is taken by its receiver');

    // a collection cut while it minted: the pieces were signed but never reached the pile. Taken back from its counters.
    const pileKey = 'foxy.cashu.proofs.' + MINT;
    const had = await balance(A);
    const ks = F.mint.keysets[0].id;
    A.put(pileKey, []);
    H.rebook(A);  // the pieces taken out by hand: the books start from the cut
    A.put('foxy.shop.runs', { 'shop.example.com': { id: 'k3', at: F.madeAt, n: 0, earlier: 0, gs: {},
      pend: { 'A-1004': { s: 'm', g: MINT + '|sat', a: had, k: 'q', o: [{ keysetId: ks, start: 0, count: 64 }] } } } });
    ok((await balance(A)) === 0, 'C (the pile emptied: the pieces as a cut collection left them, signed and nowhere)');
    await A.W.shopLeftover();
    ok((await balance(A)) === had && had > 0, 'C a sale left mid-mint is taken back from its counters', (await balance(A)) + ' of ' + had);
    ok(A.store('foxy.shop.runs', {})['shop.example.com'].pend['A-1004'].done === true, 'C and marked done');
    const back = await A.W.shopLeftover();
    ok((await balance(A)) === had, 'C once only');
    const backRow = (await A.W.transactions(50)).find((e) => e.hash === 'shop-left-shop.example.com-A-1004');
    ok(!!backRow && /A-1004/.test(backRow.memo) && /collaborators/.test(backRow.memo), 'C its history row names the order and says its collaborators’ shares are in it', backRow && backRow.memo);
    ok(back.due === true && back.left.length === 1 && back.left[0].order === 'A-1004' && back.left[0].amount === had && back.left[0].unit === 'sat',
      'C and the card names it, with what came back', JSON.stringify(back.left));

    // the same cut on a phone that had a shop, its first take-back unable to reach the mint: the card shown then cannot
    // name the sale, so it is due again once the sale does come back, and names it.
    A.W.shopLeftTold();
    A.put(pileKey, []);
    H.rebook(A);
    A.put('foxy.shops', SHOPS);
    A.put('foxy.shop.runs', { 'shop.example.com': { id: 'k4', at: F.madeAt, n: 0, earlier: 0, gs: {},
      pend: { 'A-1005': { s: 'm', g: MINT + '|sat', a: had, k: 'q', o: [{ keysetId: ks, start: 0, count: 64 }] } } } });
    A.storage.removeItem('foxy.shop.told');
    mintDown = true;
    const early = await A.W.shopLeftover();
    mintDown = false;
    ok((await balance(A)) === 0 && early.due === true && early.left.length === 0 && !A.store('foxy.shop.runs', {})['shop.example.com'].pend['A-1005'].done,
      'C a take-back that cannot reach the mint leaves the sale to come back later; the card is due for the shop alone', JSON.stringify(early));
    A.W.shopLeftTold();
    const later = await A.W.shopLeftover();
    ok((await balance(A)) === had && later.due === true && later.left.length === 1 && later.left[0].order === 'A-1005',
      'C once it comes back on a later start, the card is due again and names it', JSON.stringify(later));
    A.W.shopLeftTold();
    ok((await A.W.shopLeftover()).due === false, 'C and once that is shown, not again');

    // a card shown again for a sale that came back late names that sale alone as new: who was owed and the sales
    // named before are said to be named before, so the keeper does not pay them twice.
    A.put('foxy.shop.runs', { 'shop.example.com': { id: 'k5', at: F.madeAt, n: 2, earlier: 0,
      pend: { 'A-1004': { s: 'm', g: MINT + '|sat', a: 5000, k: 'q', o: [{ keysetId: ks, start: 0, count: 64 }], done: true, back: 5000, told: true },
        'A-1006': { s: 'm', g: MINT + '|sat', a: 3000, k: 'q', o: [{ keysetId: ks, start: 64, count: 64 }], done: true, back: 3000 } },
      gs: { [MINT + '|sat']: { key: MINT + '|sat', mint: MINT, unit: 'sat', n: 2, got: 4200, hash: 'shop-k5-0', keep: [],
        owed: { [F.holder.id]: { nostr: F.holder.nostr, name: 'Ana', amount: 2100, n: 2, paid: false, round: 0 } } } } } });
    A.put('foxy.shop.told', true);
    const again = await A.W.shopLeftover();
    ok(again.due === true && again.left.length === 1 && again.left[0].order === 'A-1006' && again.owed.length === 0,
      'C a card shown again names only the sale not named before', JSON.stringify(again));
    ok(Array.isArray(again.before) && again.before.map((x) => x.name || 'order ' + x.order).join() === 'order A-1004,Ana'
      && again.before.every((x) => !('amount' in x)), 'C and says who and what it named before, with no amount to pay again', JSON.stringify(again.before));
    A.W.shopLeftTold();
    const first = await (async () => { A.storage.removeItem('foxy.shop.told'); return A.W.shopLeftover(); })();
    ok(first.owed.length === 1 && first.left.length === 2 && first.before.length === 0, 'C a card not yet answered OK says everything, as the first time', JSON.stringify(first));
  }

  if (errors.length) console.log('      page errors: ' + errors.slice(0, 3).join(' | '));
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
}

run().catch((e) => { console.log('FAIL  the suite threw: ' + ((e && e.stack) || e)); process.exit(1); });
