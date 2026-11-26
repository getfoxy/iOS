'use strict';
/* pos-redteam-2026-11-22.js — the wallet's half of the red team's point of sale findings (2026-11-22,
 * Local/reports/redteam-2026-11-22/REPORT-POS.md). The screens' half is tests/till-ui.js 22-27.
 *
 *     node tests/pos-redteam-2026-11-22.js
 *
 *   C2  a token's note `foxy:change:<key>:<asked>` makes change only for a request open on this phone, at the mint the
 *       token was taken at: a stranger's note on a plain payment, a note asking less than the request, a request at
 *       another mint, and a token taken away from the phone's own mint make none, and all that arrived is kept; the
 *       entry says the note was not followed. A token from another of the keeper's mints, taken away or on a visit,
 *       makes none from the home mint either. The offline payer's honest change (asked = the open request) is still
 *       made, and what is returned for PAID is what stayed, not what arrived.
 *   C1  with no route, a token locked to a cashier code's key (`till-`) or ANY WALLET's (`cid-any-`) is refused:
 *       those rows stay after a payment, so the same token, taken online a minute before, was taken again; and a token
 *       swapped in online is known by its pieces (`takenBefore`) even where its row is still there.
 *
 *   TAP-C2 and TAP-H7 (the same red team, the tap): a payment locked to the other parity byte of a request's key lets its
 *       row go; with no route, a part of pieces swapped in before is refused, as is less than the request asked; pieces
 *       carry nothing a payer added (no blinded lock's key outside an Ecash ID, no witness), in a payment, offline and as
 *       change. TAP-C2's change and refund, and TAP-C3, are in tests/counter-refusal.js D and tests/usd-tap-screens.js 7.
 *
 * Every case but the controls fails on f0bfc7b2. Pages on harness.js's fake mints. */
require('./page-store');
const { loadReal, fakeMint, nativePhone, PHONE_WORDS } = require('./harness');

const MINT = 'https://m.test';
const OTHER = 'https://other.test';
const RX_WORDS = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
const settle = async (n) => { for (let i = 0; i < (n || 400); i++) await new Promise((r) => setTimeout(r, 0)); };
setTimeout(() => { console.log('WATCHDOG: a scenario never finished'); process.exit(2); }, 180000).unref();

let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};

function page(o) {
  const opts = o || {};
  const phone = nativePhone({ words: opts.words || PHONE_WORDS });
  let mint = null;
  const reply = (w, id, text, err) => setTimeout(() => w.FoxyWallet._scanResult(id, text, err), 0);
  const ctx = loadReal({
    storage: opts.storage,
    bridge: (w, m) => {
      if (m.action === 'mintRequest') return reply(w, m.id, mint.handle(m));
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => { phone.attach(w); mint = opts.sharedMint || fakeMint(w, { p2pk: true }); },
  });
  ctx.mint = mint;
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  return ctx;
}
const goOffline = (W) => { W._privacy({ tor: 'connecting', progress: 0, everUp: false, unprotected: false, transport: 'direct', network: 'none' }); W.setOffline(true); };
const logOf = (ctx) => JSON.parse(ctx.storage.getItem('foxy.cashu.log') || '[]');

// a payer with money, and a receiver at the same mint
async function pair(fund) {
  const payer = page({});
  await payer.W.connect(MINT, null, null, { remember: true });
  const inv = await payer.W.invoice(fund || 30000, ''); await payer.W.claim(inv.hash);
  const rx = page({ sharedMint: payer.mint, words: RX_WORDS });
  await rx.W.connect(MINT, null, null, { remember: true });
  const rinv = await rx.W.invoice(500, ''); await rx.W.claim(rinv.hash);
  return { payer, rx };
}
// a token of `sats` with a note naming `key` and `asked`
async function noted(payer, sats, key, asked) {
  const plain = await payer.W.sendToken(sats);
  const info = payer.W.tokenInfo(plain.token);
  return payer.window.CashuTS.getEncodedToken({ mint: info.mint, unit: 'sat', proofs: info.proofs, memo: 'foxy:change:' + key + ':' + asked });
}
const STRANGER = '02' + '79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';

async function c2() {
  // ---- a stranger's note on a plain payment, no request open -------------------------------------------
  {
    const { payer, rx } = await pair();
    const tok = await noted(payer, 10000, STRANGER, 1);
    let made = null;
    rx.W.onChangeMaking((x) => { made = x; });
    const before = await rx.W.balanceSats();
    const r = await rx.W.receiveToken(tok);
    await settle(1500);
    const rose = (await rx.W.balanceSats()) - before;
    const e = logOf(rx).find((x) => x.hash === r.hash) || {};
    ok(!made && r.changeDue === 0 && rose === 10000, 'C2 a stranger’s note on a token, with no request open: no change made, all 10,000 kept',
      JSON.stringify({ made: !!made, due: r.changeDue, rose }));
    ok(r.sats === 10000 && e.sats === 10000 && !e.changeSats && e.changeIgnored === true,
      'and its entry says 10,000, and that a change request was not followed', JSON.stringify({ sats: r.sats, entry: e.sats, change: e.changeSats, ignored: e.changeIgnored }));
  }
  // ---- a request open for 100, a note asking 1 ----------------------------------------------------------
  {
    const { payer, rx } = await pair();
    rx.W.paymentRequest(100, { purpose: 'receive' });
    const tok = await noted(payer, 10000, STRANGER, 1);
    let made = null;
    rx.W.onChangeMaking((x) => { made = x; });
    const before = await rx.W.balanceSats();
    const r = await rx.W.receiveToken(tok);
    await settle(1500);
    ok(!made && (await rx.W.balanceSats()) - before === 10000, 'C2 a request open for 100 and a note asking 1: no change, all kept',
      JSON.stringify({ made: !!made, due: r.changeDue }));
  }
  // ---- a request open at another mint --------------------------------------------------------------------
  {
    const { payer, rx } = await pair();
    // (the request's record names the mint it was made at: here, made while the phone named another)
    rx.W.paymentRequest(100, { purpose: 'receive' });
    const S = rx.window.FoxyStore || rx.storage;
    const open = JSON.parse(S.getItem('foxy.req.open') || '{}');
    Object.keys(open).forEach((k) => { open[k].mint = OTHER; });
    S.setItem('foxy.req.open', JSON.stringify(open));
    // the wallet reads its open requests as the page opens: a page on the same store
    const rx2 = page({ sharedMint: payer.mint, words: RX_WORDS, storage: rx.storage });
    await rx2.W.connect(MINT, null, null, { remember: true });
    const tok = await noted(payer, 228, STRANGER, 100);
    let made = null;
    rx2.W.onChangeMaking((x) => { made = x; });
    const r = await rx2.W.receiveToken(tok);
    await settle(1500);
    ok(!made && r.changeDue === 0, 'C2 a request open for 100 at another mint: no change for a token here', JSON.stringify({ made: !!made, due: r.changeDue }));
  }
  // ---- a token from another of the keeper's mints: taken away (a till's other mint), or on a visit ---------
  for (const how of ['away', 'visit']) {
    const { payer, rx } = await pair();
    rx.W.paymentRequest(1, { purpose: 'receive' });
    // the payer's ecash at the other mint (one fake mint answers both addresses)
    await payer.W.connect(OTHER, null, null, { remember: true });
    await payer.W.claim((await payer.W.invoice(12000, '')).hash);
    const tok = await noted(payer, 10000, STRANGER, 1);
    let made = null;
    rx.W.onChangeMaking((x) => { made = x; });
    const homeBefore = rx.W.balanceAt(MINT);
    const r = await rx.W.receiveToken(tok, how === 'away' ? { away: true } : { visit: true }).then((x) => x, (e) => ({ why: e.message }));
    await settle(1500);
    const e = logOf(rx).find((x) => x.hash === r.hash) || {};
    ok(!made && r.changeDue === 0 && rx.W.balanceAt(MINT) === homeBefore,
      'C2 a token from another mint taken ' + (how === 'away' ? 'away (a till’s other mint)' : 'on a visit') + ' with a note asking 1: no change from the home mint',
      JSON.stringify({ made: !!made, due: r.changeDue, why: r.why, home: [homeBefore, rx.W.balanceAt(MINT)] }));
    ok(r.sats === 10000 && e.sats === 10000, 'and PAID is told the 10,000 kept, as its entry says', JSON.stringify({ sats: r.sats, entry: e.sats }));
  }
  // ---- control: the offline payer's honest change, asked = the open request --------------------------------
  {
    // (a payer holding one piece of 128 and no route: it has to pay over, and names a key for the rest)
    const { payer, rx } = await pair(128);
    await payer.W.primeLocks();
    rx.W.paymentRequest(100, { purpose: 'receive' });
    goOffline(payer.W);
    const made = await payer.W.sendToken(100, { cover: true, changeNote: true }).then((x) => x, (e) => ({ over: 0, why: e.message }));
    let shown = null;
    rx.W.onChangeStuck((x) => { shown = x; });
    const before = await rx.W.balanceSats();
    const r = await rx.W.receiveToken(made.token);
    await settle(1500);
    const rose = (await rx.W.balanceSats()) - before;
    const back = shown && shown.token ? payer.W.checkChange(shown.token, made.over) : { ok: false };
    ok(made.over > 0 && r.changeDue === made.over && rose === 100 && back.ok === true,
      'control: a request open for 100 and the payer’s note asking 100: the ' + made.over + ' over goes back, locked to the payer',
      JSON.stringify({ over: made.over, due: r.changeDue, rose, back: back.ok }));
    ok(r.sats === 100 && r.gross === 100 + made.over, 'and PAID is told 100, what stayed, not the ' + (100 + made.over) + ' that arrived',
      JSON.stringify({ sats: r.sats, gross: r.gross }));
  }
}

async function c1() {
  for (const prefix of ['till-', 'cid-any-', '']) {
    const { payer, rx } = await pair(3000);
    await rx.W.primeLocks();
    const req = rx.W.decodeRequest(await rx.W.paymentRequest(1000, { purpose: 'receive' }));
    const S = rx.window.FoxyStore || rx.storage;
    const rows = JSON.parse(S.getItem('foxy.req.lockkeys') || '{}');
    const pub = req.lockTo || (req.nut10 && req.nut10.data) || req.lock;
    let rowId = Object.keys(rows).find((k) => rows[k] && rows[k].pub === pub) || Object.keys(rows)[0];
    if (prefix) { const nid = prefix + 'abcd1234'; rows[nid] = rows[rowId]; delete rows[rowId]; rowId = nid; S.setItem('foxy.req.lockkeys', JSON.stringify(rows)); }
    const saved = rows[rowId];
    const tok = await payer.W.sendToken(1000, { unit: 'sat', lockTo: pub });
    const r1 = await rx.W.receiveToken(tok.token).then((x) => x, (e) => ({ why: e.message }));
    await settle(300);
    // a plain request's row goes with its payment; put back, it is the case where a row outlived it
    if (!prefix) { const now = JSON.parse(S.getItem('foxy.req.lockkeys') || '{}'); now[rowId] = saved; S.setItem('foxy.req.lockkeys', JSON.stringify(now)); }
    goOffline(rx.W);
    const r2 = await rx.W.receiveToken(tok.token).then((x) => ({ took: x.sats, hash: x.hash }), (e) => ({ why: e.message }));
    const ins = logOf(rx).filter((e) => e.dir === 'in' && e.sats === 1000);
    const name = prefix ? 'C1 a token locked to a ' + (prefix === 'till-' ? 'cashier code’s key' : 'ANY WALLET key') + ', taken online, shown again offline: refused'
      : 'C1 a token swapped in online, shown again offline with its row still there: refused, known by its pieces';
    ok(r1.sats === 1000 && !r2.took && ins.length === 1, name, JSON.stringify({ online: r1.sats || r1.why, offline: r2.took || r2.why, entries: ins.length }));
    if (prefix === 'till-') {
      ok(/no open request that ecash answers/.test(String(r2.why || '')), 'and said as for no request open', r2.why);
    }
  }
}

const flip = (p) => (p.slice(0, 2) === '02' ? '03' : '02') + p.slice(2);
// a receiver with a request open for `sats`, its row and the key in it
async function asking(sats) {
  const { payer, rx } = await pair(3000);
  await rx.W.primeLocks();
  const req = rx.W.decodeRequest(await rx.W.paymentRequest(sats, { purpose: 'receive' }));
  const S = rx.window.FoxyStore || rx.storage;
  const rows = JSON.parse(S.getItem('foxy.req.lockkeys') || '{}');
  const pub = req.lockTo || (req.nut10 && req.nut10.data) || req.lock;
  const rowId = Object.keys(rows).find((k) => rows[k] && rows[k].pub === pub);
  return { payer, rx, req, S, pub, rowId, row: rows[rowId] };
}
const putRow = (S, id, row) => { const now = JSON.parse(S.getItem('foxy.req.lockkeys') || '{}'); now[id] = row; S.setItem('foxy.req.lockkeys', JSON.stringify(now)); };

async function tap() {
  // ---- TAP-C2 (a): the other parity byte --------------------------------------------------------------
  {
    const { payer, rx, S, pub, rowId } = await asking(100);
    const tok = await payer.W.sendToken(100, { unit: 'sat', lockTo: flip(pub) });
    const r1 = await rx.W.receiveToken(tok.token).then((x) => x, (e) => ({ why: e.message }));
    await settle(300);
    const left = !!JSON.parse(S.getItem('foxy.req.lockkeys') || '{}')[rowId];
    goOffline(rx.W);
    const r2 = await rx.W.receiveToken(tok.token).then((x) => ({ took: x.sats }), (e) => ({ why: e.message }));
    ok(r1.sats === 100 && !left && !r2.took, 'TAP-C2 a token locked to the request key’s other parity byte: its row goes when it is paid, and it is not taken again offline',
      JSON.stringify({ online: r1.sats || r1.why, rowLeft: left, offline: r2.took || r2.why }));
  }
  // ---- TAP-C2 (b): a part of pieces already swapped in -------------------------------------------------
  {
    const { payer, rx, S, pub, rowId, row } = await asking(0);
    const tok = await payer.W.sendToken(100, { unit: 'sat', lockTo: pub });
    const info = rx.W.tokenInfo(tok.token);
    const r1 = await rx.W.receiveToken(tok.token).then((x) => x, (e) => ({ why: e.message }));
    await settle(300);
    putRow(S, rowId, row);   // a row that outlived its payment, as a reusable one does
    goOffline(rx.W);
    const part = rx.window.CashuTS.getEncodedToken({ mint: MINT, unit: 'sat', proofs: info.proofs.slice(1) });
    const r2 = await rx.W.receiveToken(part).then((x) => ({ took: x.sats }), (e) => ({ why: e.message }));
    ok(info.proofs.length > 1 && r1.sats === 100 && !r2.took && /already been paid this ecash/.test(String(r2.why || '')),
      'TAP-C2 some of the pieces of a token swapped in online, shown offline: refused, known piece by piece',
      JSON.stringify({ pieces: info.proofs.length, online: r1.sats || r1.why, offline: r2.took || r2.why }));
  }
  // ---- TAP-C2 (b): a part past the 64th piece of a token of 70 -------------------------------------------------
  {
    const { payer, rx, S, pub, rowId, row } = await asking(0);
    // seventy pieces of 1 sat, locked to the request's key
    const one = [];
    for (let i = 0; i < 70; i++) one.push(rx.W.tokenInfo((await payer.W.sendToken(1, { unit: 'sat', lockTo: pub })).token).proofs[0]);
    const all70 = rx.window.CashuTS.getEncodedToken({ mint: MINT, unit: 'sat', proofs: one });
    const r1 = await rx.W.receiveToken(all70).then((x) => x, (e) => ({ why: e.message }));
    await settle(300);
    putRow(S, rowId, row);
    goOffline(rx.W);
    const part = rx.window.CashuTS.getEncodedToken({ mint: MINT, unit: 'sat', proofs: [one[64], one[65], one[66]] });
    const r2 = await rx.W.receiveToken(part).then((x) => ({ took: x.sats }), (e) => ({ why: e.message }));
    ok(r1.sats === 70 && !r2.took && /already been paid this ecash/.test(String(r2.why || '')),
      'TAP-C2 a token of 70 pieces taken online, three of its pieces from the 65th on shown offline: refused',
      JSON.stringify({ online: r1.sats || r1.why, offline: r2.took || r2.why }));
  }
  // ---- TAP-C2: offline, no less than the request asked -----------------------------------------------------
  {
    const { payer, rx, pub } = await asking(100);
    const tok = await payer.W.sendToken(36, { unit: 'sat', lockTo: pub });
    goOffline(rx.W);
    const r = await rx.W.receiveToken(tok.token).then((x) => ({ took: x.sats }), (e) => ({ why: e.message }));
    ok(!r.took && r.why === 'That payment would be 36 sats; the request is for 100.', 'TAP-C2 offline, 36 sats locked to a request for 100: refused',
      JSON.stringify(r));
  }
  // ---- TAP-H7: pieces as the mint made them --------------------------------------------------------------
  {
    const { payer, rx, req, pub } = await asking(100);
    const tok = await payer.W.sendToken(100, { unit: 'sat', lockTo: pub });
    const proofs = rx.W.tokenInfo(tok.token).proofs.map((p) => Object.assign({}, p, { amount: Number(p.amount) }));
    const body = (list) => JSON.stringify({ id: req.id, mint: MINT, unit: 'sat', proofs: list });
    const E = '02' + 'c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5';
    let why = '';
    try { rx.W.readPayment(body(proofs.map((p) => Object.assign({}, p, { p2pk_e: E })))); } catch (e) { why = e.message; }
    ok(/cannot read/.test(why), 'TAP-H7 a payment with a blinded lock’s key on its pieces is refused outside an Ecash ID', why);
    const junk = JSON.stringify({ signatures: ['00'.repeat(64)] });
    const read = rx.W.readPayment(body(proofs.map((p) => Object.assign({}, p, { witness: junk }))));
    ok(read && read.proofs.every((p) => !('witness' in p) && Object.keys(p).every((k) => ['id', 'amount', 'secret', 'C', 'dleq'].indexOf(k) >= 0)),
      'TAP-H7 and a witness the payer filled in is dropped: each piece is { id, amount, secret, C, dleq }', JSON.stringify(read && Object.keys(read.proofs[0])));
    const withWitness = rx.window.CashuTS.getEncodedToken({ mint: MINT, unit: 'sat', proofs: proofs.map((p) => Object.assign({}, p, { witness: junk })) });
    goOffline(rx.W);
    const off = await rx.W.receiveToken(withWitness).then((x) => ({ took: x.sats }), (e) => ({ why: e.message }));
    ok(!off.took && /cannot check that ecash/.test(String(off.why || '')), 'TAP-H7 offline, locked pieces with a witness on them are not taken', JSON.stringify(off));
    const chk = rx.W.checkChange(withWitness, 100, 'sat');
    ok(chk.ok === false && /witness/.test(chk.why), 'TAP-H7 nor taken as change', chk.why);
  }
  // ---- neon HIGH-06: change all to one key this phone asked for, never each piece to a different one ----------------
  {
    const { payer, rx } = await pair();
    const G2 = '02c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5';
    const G3 = '02f9308a019258c31049344f85f89d5229b531c845836f99b08601f113bce036f9';
    const rows = JSON.parse(rx.storage.getItem('foxy.req.lockkeys') || '{}');
    rows['change-n6a'] = { pub: G2, at: Date.now() };
    rows['change-n6b'] = { pub: G3, at: Date.now() };
    rx.storage.setItem('foxy.req.lockkeys', JSON.stringify(rows));
    const piecesTo = async (n, pub) => payer.W.tokenInfo((await payer.W.sendToken(n, { unit: 'sat', lockTo: pub })).token).proofs;
    const a = await piecesTo(64, G2), b = await piecesTo(32, G3), c = await piecesTo(32, G2);
    const mixed = payer.window.CashuTS.getEncodedToken({ mint: MINT, unit: 'sat', proofs: a.concat(b) });
    const chk = rx.W.checkChange(mixed, 96, 'sat');
    ok(chk.ok === false, 'neon HIGH-06 change whose pieces are locked each to a different change key is refused', JSON.stringify(chk));
    const one = payer.window.CashuTS.getEncodedToken({ mint: MINT, unit: 'sat', proofs: a.concat(c) });
    const good = rx.W.checkChange(one, 96, 'sat');
    ok(good.ok === true, 'and change all locked to one of them is taken', JSON.stringify(good));
  }
}

(async () => {
  await c2();
  await c1();
  await tap();
  console.log('');
  console.log(failed ? failed + ' of ' + (passed + failed) + ' point of sale checks failed' : 'all ' + passed + ' point of sale checks pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL  ' + (e && e.stack || e)); process.exit(1); });
