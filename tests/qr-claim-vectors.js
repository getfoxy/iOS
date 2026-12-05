'use strict';
/* qr-claim-vectors.js — the printed-QR claim's shared vectors (Cashu Card 3.3; the cashucard repository's spec/vectors/claim, ref.py
 * the truth for bytes, proved on a local Nutshell 0.22.1) held to this phone's arithmetic (08m-qr-claim.js) and to the card model's 3.3
 * stand-in (tests/flashcard-card.js).
 *
 *     node tests/qr-claim-vectors.js
 *
 * The vectors are read from FOXY_CLAIM_VECTORS (the directory), else from tests/fixtures/qr-claim (a copy of the files this suite reads).
 * Held: the QR and QR_KEYS P1 = 0; every key of a deposit from v and E (s, k_enc, r_p, K_p, nonce_j, ρ_j, the secret, Y); the day's box;
 * a note's two layers opened (NIP-44 v2, ChaCha20-Poly1305 with AAD E ‖ day) and its id's work; the claim's SIG_ALL message and the
 * NUT-20 v1 convert message, and their signatures verified; the card's outputs (h_in, cid); the rules (classes, splits, L's text, the
 * sat cap); and each worked deposit (sat, and usd with a dated claim) run on the card model with the vector's own keys: the phone's
 * CLAIM_BEGIN, inputs and outputs byte for byte, the card's K_p and B_ as the vector's, its signature verifying under K_p, and the
 * mint's recorded answer loaded back onto the card by LOAD_CHANGE P1 = 08 + i, landing with the vector's amounts and C's. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { page } = require('./flashcard-kit');
const { makeCard } = require('./flashcard-card');

const DIR = process.env.FOXY_CLAIM_VECTORS || path.join(__dirname, 'fixtures', 'qr-claim');
const V = (f) => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
let failed = 0, passed = 0;
const ok = (good, name, detail) => { if (good) { passed += 1; console.log('ok    ' + name); } else { failed += 1; console.log('FAIL  ' + name + (detail !== undefined ? '  (' + detail + ')' : '')); } };

(async () => {
  const c = page({});
  const Q = c.W._qr();
  ok(!!Q, 'the page’s printed-QR parts are there (a test’s page)');

  /* ---- the QR ---- */
  const qr = V('qr.json');
  const k0 = Q.keysOf(qr.QR_KEYS_P1_0_answer);
  ok(k0 && k0.W === qr.W.slice(2) && k0.V === qr.V.slice(2), 'QR_KEYS P1 = 0: 33 ‖ x(W) ‖ x(V)');
  ok(JSON.stringify(Q.fragment(qr.fragment)) === JSON.stringify(k0) && JSON.stringify(Q.fragment(qr.fragment.toLowerCase())) === JSON.stringify(k0), 'the fragment, read case-blind');
  ok(Object.values(qr.refused_fragments).every((f) => Q.fragment(f) === null), 'fragments refused: another version, an x with no point, 64 or 66 bytes');

  /* ---- a deposit's keys ---- */
  const d = V('derive.json');
  let good = true;
  for (const dep of d.deposits) {
    const s = Q.sOf(d.v, dep.E);
    const f = Q.fromS(s, d.W.slice(2));
    const b = Q.boxOf(d.V.slice(2), dep.day);
    good = good && s === dep.s && f.kEnc === dep.k_enc && f.rp === dep.r_p && f.Kp === dep.K_p && b.b === dep.b_day && b.box === dep.box_day
      && Q.depSecret(Q.nonceJ(s, 0), f.Kp, dep.L, dep.R_pay) === dep.secret_0 && Q.Y(dep.secret_0) === dep.Y_0
      && dep.pieces.every((p) => Q.nonceJ(s, p.j) === p.nonce && Q.rhoJ(s, p.j) === p.rho);
  }
  ok(good, 'every key of a deposit from v and E, as ref.py (' + d.deposits.length + ' deposits)');
  ok(Q.sOf(d.v, d.deposits[0].E) === d.QR_KEYS_P1_2.answer_s, 'QR_KEYS P1 = 2’s s');

  /* ---- the note ---- */
  const n = V('note.json');
  ok(Object.entries(n.nip44_padded_len).every(([k, v]) => Q.nip44Len(Number(k)) === v), 'NIP-44 v2 padding');
  ok(Q.eventId(n.Q.event) === n.Q.event.id, 'the event id');
  ok(Q.workCommit(n.Q.event, n.box_day).map((b) => ('0' + b.toString(16)).slice(-2)).join('') === n.Q.work_commit, 'the work’s commitment c (pubkey, box, time, H(content))');
  ok(Q.workBits(n.Q.event) === n.Q.work_bits && n.Q.work_bits >= 20, 'the note’s work counted here (H(c ‖ u64(n)), never the tag’s word)', Q.workBits(n.Q.event));
  for (const wc of n.Q.work_cases) ok(Q.workBits(wc.event) === wc.work_bits, 'work counted: ' + wc.name, Q.workBits(wc.event) + ' vs ' + wc.work_bits);
  const old13 = Q.outerOpen(n.Q.work_cases[1].event, n.box_day, n.b_day);
  ok(old13 && old13.E === n.E && old13.bits === 0, 'the old NIP-13 form still opens (a viewer may read it) but counts no work, so a till drops it', old13 && old13.bits);
  const outer = Q.outerOpen(n.Q.event, n.box_day, n.b_day);
  ok(outer && outer.E === n.E, 'the outer wrap opened with the day’s b');
  const inner = outer && Q.innerOpen(outer, Q.sOf(n.v, n.E), n.day);
  ok(inner && inner.text === n.Q.plaintext, 'the inner layer opened with s (AAD E ‖ day)');
  ok(!Q.innerOpen(outer, Q.sOf(n.v, n.E), n.day + 1), 'and refused under another day');
  const noteQ = Q.noteOf(inner);
  ok(noteQ && noteQ.kind === 'q' && noteQ.quote, 'a Q note read');
  // the L note (the keeper, 2026-12-03): a till's leftover pieces, already the card's, sealed as P is (n.L made by Python's ChaCha20-Poly1305)
  const lo = Q.innerOpen({ E: n.E, n: n.L.n, c: JSON.parse(n.L.inner).c }, Q.sOf(n.v, n.E), parseInt(n.L.aad.slice(-8), 16));
  ok(lo && lo.text === n.L.plaintext, 'an L note opened with s');
  const noteL = Q.noteOf(lo);
  ok(noteL && noteL.kind === 'l' && noteL.proofs.length === 2 && noteL.proofs[0].x === JSON.parse(n.L.plaintext).proofs[0].x && noteL.proofs[1].r === '13'.repeat(32), 'an L note read: each piece’s secret, C, proof and r');
  ok(!Q.noteOf({ j: Object.assign(JSON.parse(n.L.plaintext), { proofs: [Object.assign({}, JSON.parse(n.L.plaintext).proofs[0], { r: '' })] }), text: n.L.plaintext }), 'an L note whose piece has no r is junk');

  /* ---- outside review of Build 31, H9: the p tag's value a string, created_at at most 2^32 − 1 ---- */
  {
    const box = n.box_day;
    const withP = (pv) => Object.assign({}, n.Q.event, { tags: [['p', pv], n.Q.event.tags[1]] });
    const nested = [[box], [[box]], [[[box]]]];
    ok(nested.every((pv) => Q.workBits(withP(pv)) === 0), 'H9a a p tag whose value is an array that prints as the box counts no work',
      JSON.stringify(nested.map((pv) => Q.workBits(withP(pv)))));
    ok(nested.every((pv) => Q.outerOpen(withP(pv), n.box_day, n.b_day) === null), 'H9b and does not open as a note of the box');
    const { kit } = require('./qr-kit');
    const K = kit(c.window);
    const Vx = Q.keysOf(V('qr.json').QR_KEYS_P1_0_answer).V;
    const day = Math.floor(Date.now() / 86400000);
    const late = K.wrap(Vx, day, JSON.stringify({ v: 1, E: n.E, n: '00'.repeat(12), c: 'AA' }), { bits: 8, at: 4294967296 + 7 });
    const fine = K.wrap(Vx, day, JSON.stringify({ v: 1, E: n.E, n: '00'.repeat(12), c: 'AA' }), { bits: 8, at: 4294967295 });
    ok(Q.workBits(late) === 0 && Q.workBits(fine) >= 8, 'H9c a stamp with created_at past 2^32 − 1 counts no work; at 2^32 − 1 it counts', JSON.stringify([Q.workBits(late), Q.workBits(fine)]));
  }

  /* ---- outside review of Build 32, M2: the work counts only on a gift wrap (kind 1059) of well-formed text ---- */
  {
    const crypto = require('crypto');
    const box = 'aa'.repeat(32);
    const base = { pubkey: 'c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5', created_at: 1764900000, kind: 1059, content: 'A\ufffdB', tags: [['p', box], ['work', '']] };
    const cm = Buffer.from(Q.workCommit(base, box));
    for (let i = 0; ; i++) {
      const nb = Buffer.alloc(8); nb.writeBigUInt64BE(BigInt(i));
      if (Q.zeroBits(crypto.createHash('sha256').update(Buffer.concat([cm, nb])).digest('hex')) >= 10) { base.tags[1][1] = nb.toString('hex'); break; }
    }
    const kinds = [1, 4, 1060, 30000, '1059'].map((k) => Object.assign({}, base, { kind: k }));
    const lone = ['A\ud800B', 'A\udfffB', 'A\ud8ffB', 'A\udc00\ud800B'].map((t) => Object.assign({}, base, { content: t }));
    const ids = new Set([base].concat(kinds, lone).map((ev) => Q.eventId(ev)));
    ok(Q.workBits(base) >= 10 && ids.size === 1 + kinds.length + lone.length, 'M2  a stamp of 10 bits counts on its own gift wrap of well-formed text', Q.workBits(base));
    ok(kinds.every((ev) => Q.workBits(ev) === 0), 'M2a the same stamp on another kind counts no work', JSON.stringify(kinds.map((ev) => Q.workBits(ev))));
    ok(lone.every((ev) => Q.workBits(ev) === 0), 'M2b the same stamp on content with a lone surrogate (read as U+FFFD) counts no work', JSON.stringify(lone.map((ev) => Q.workBits(ev))));
    // and where the engine has no isWellFormed, the page's own test says the same
    const SP = c.window.String.prototype;
    const had = SP.isWellFormed;
    let asked = 0;
    try { SP.isWellFormed = undefined; } catch (e) {}
    const test0 = c.window.RegExp.prototype.test;
    c.window.RegExp.prototype.test = function (t) { if (typeof t === 'string' && t.endsWith('B')) asked += 1; return test0.call(this, t); };
    const noFn = [Q.workBits(base) >= 10, lone.every((ev) => Q.workBits(ev) === 0)];
    c.window.RegExp.prototype.test = test0;
    try { SP.isWellFormed = had; } catch (e) {}
    ok(asked > 0 && noFn[0] && noFn[1], 'M2d without String isWellFormed: well-formed counts, lone surrogates count none', JSON.stringify(noFn));
  }

  /* ---- outside review of Build 31, M15: the DLEQ's e and s only as canonical scalars ---- */
  {
    const CT = c.window.CashuTS;
    const N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141n;
    const G = CT.pointFromHex('0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798');
    const rnd = () => (BigInt('0x' + crypto.randomBytes(32).toString('hex')) % (N - 1n)) + 1n;
    const k = rnd(), rho = rnd(), rr = rnd();
    const Kp = G.multiply(k);
    const Yp = CT.hashToCurve(new Uint8Array(crypto.randomBytes(32)));
    const B_ = Yp.add(G.multiply(rho)), C_ = B_.multiply(k), Cp = C_.subtract(Kp.multiply(rho));
    const R1 = G.multiply(rr), R2 = B_.multiply(rr);
    const eHex = crypto.createHash('sha256').update([R1, R2, Kp, C_].map((p) => p.toHex(false).toLowerCase()).join(''), 'utf8').digest('hex');
    const sv = (rr + BigInt('0x' + eHex) * k) % N;
    const h = (x) => x.toString(16).padStart(64, '0');
    const args = [Yp.toHex(true), Cp.toHex(true), Kp.toHex(true), rho];
    ok(Q.dleqOk(...args, eHex, h(sv)), 'M15a a DLEQ made here holds');
    ok(!Q.dleqOk(...args, eHex, (sv + N).toString(16)), 'M15b the same with s + n does not');
    ok(!Q.dleqOk(...args, eHex, '0'.repeat(64)), 'M15c nor with s = 0');
  }

  /* ---- the two messages ---- */
  const m = V('messages.json');
  ok(Q.claimMessage(m.claim.inputs, m.claim.outputs) === m.claim.message, 'the claim’s SIG_ALL message, amounts in');
  ok(Q.sigOk(m.claim.signature, Q.text(m.claim.message), m.claim.K_p), 'its signature verifies under K_p');
  ok(Q.convertMessage(m.convert.quote_id, m.convert.outputs) === m.convert.message, 'the NUT-20 v1 convert message');
  ok(Q.sigOk(m.convert.signature, m.convert.message, m.convert.K_q), 'its signature verifies under K_q');

  /* ---- the card's outputs ---- */
  const o = V('outputs.json');
  ok(o.claims.every((cl) => Q.cid(o.E, Q.hin(o.inputs.slice(0, cl.inputs_n || o.inputs.length)), cl.k_claim) === cl.cid || Q.cid(o.E, cl.h_in, cl.k_claim) === cl.cid), 'cid = H(label ‖ E (33) ‖ h_in ‖ u32(k_claim))');
  ok(Q.hin(o.inputs) === o.claims[0].h_in, 'h_in over the inputs part exactly as signed');

  /* ---- the rules ---- */
  const r = V('rules.json');
  const cls = { verified: 'verified', pending: 'pending', late: 'late' };
  ok(r.classify.every((x) => { const got = Q.classOf(x.L, x.now); return cls[x.class] ? got === x.class : got === 'window'; }), 'verified, pending, the payer’s window, late money (2.7 item 11)',
    JSON.stringify(r.classify.map((x) => [x.class, Q.classOf(x.L, x.now)])));
  ok(r.splits.every((x) => JSON.stringify(Q.split(x.total, x.cap)) === JSON.stringify(x.pieces)), 'the splits, largest first (2.7 item 10)');
  ok(Object.entries(r.L_canonical).every(([t, want]) => Q.lOk('{"L":' + t + '}', Number(t)) === want || (want === false && (!/^[0-9]+$/.test(t) || !(Number(t) > 0)))), 'L read only as a canonical decimal under 2^32');

  /* ---- the worked deposits, on the card model ---- */
  for (const unit of ['sat', 'usd']) {
    const w = V('worked-' + unit + '.json');
    const dep = w.deposits[0];
    const claim = dep.claims[0];
    const keysetId = Object.keys(w.mint.keys)[0];
    const card = makeCard({ window: c.window, key: w.inputs.card.d, c: w.inputs.card.c, version: '3.3', w: w.inputs.w, v: w.inputs.v });
    const s0 = card.state;
    card.tap();
    await card.send('00a404000bf04341534855434152440100');
    ok((await card.send('b0410000043132333400')).slice(-4) === '9000', unit + ': the card takes its first PIN');
    s0.record = { set: true, unit: unit === 'usd' ? 1 : 0, limit: w.inputs.card.day_limit, refund: w.inputs.card.R || '00'.repeat(33), mint: 'https://forge.flashapp.me', design: '' };
    s0.book = { table: Array.from({ length: 6 }, (_, i) => (i === 0 ? { keyset: keysetId.slice(0, 16), state: 0x40 | 0x02 | (unit === 'usd' ? 1 : 0), top: '00'.repeat(32) } : { keyset: '00'.repeat(8), state: 0, top: '00'.repeat(32) })), last: 0, other: 0, units: Array.from({ length: 16 }, () => 0) };
    s0.openKeys = true;
    s0.paid = { rows: Array.from({ length: 1024 }, () => '00'.repeat(8)), next: 0, round: false, sigs: Array.from({ length: 16 }, () => ({ mark: 0, sig: '' })) };
    // the phone's own CLAIM_BEGIN from the note's fields
    const sDep = Q.sOf(w.inputs.v, claim.CLAIM_BEGIN.E65.length === 130 ? '0' + (2 + (parseInt(claim.CLAIM_BEGIN.E65.slice(-2), 16) & 1)) + claim.CLAIM_BEGIN.E65.slice(2, 66) : '');
    const Kp = Q.fromS(sDep, w.inputs.W.slice(2)).Kp;
    const begin = await card.send(claim.CLAIM_BEGIN.apdu);
    ok(begin === claim.CLAIM_BEGIN.answer + '9000', unit + ': CLAIM_BEGIN answers the vector’s x(K_p) and parity');
    ok(begin.slice(0, 66) === Kp, unit + ': the phone’s own K_p from v is the card’s');
    let same = true;
    for (const a of claim.CLAIM_INPUT) same = same && (await card.send(a)) === '9000';
    ok(same, unit + ': every CLAIM_INPUT taken (' + claim.CLAIM_INPUT.length + ')');
    const outs = [];
    for (const x of claim.outputs) { const got = await card.send(x.CLAIM_OUTPUT); outs.push(got.slice(0, 66)); }
    ok(outs.join() === claim.outputs.map((x) => x.B_).join(), unit + ': the card’s outputs are the vector’s B_ (from c and the cid)');
    const sig = (await card.send(claim.CLAIM_SIGN)).slice(0, 128);
    ok(Q.sigOk(sig, Q.text(claim.message), claim.CLAIM_BEGIN.answer) && claim.message === Q.claimMessage(claim.input_js.map((j) => ({ secret: dep.pieces[j].secret, C: dep.pieces[j].C })), claim.outputs), unit + ': its signature verifies under K_p over the vector’s message');
    // the mint's recorded answer, loaded back (the rows' keys marked shown: the keyset's tree is the applet's to check)
    s0.qr.rows.forEach((row) => { if (row.state === 'pending') row.shown = true; });
    const before = card.balance();
    let loaded = true;
    for (const x of claim.outputs) {
      const K = w.mint.keys[x.id][String(x.amount)];
      const wide = (h) => c.window.CashuTS.pointFromHex(h).toHex(false);
      // (card 3.3 candidate 4: the claim's rows at LOAD_CHANGE P1 = 10 + i, after the sixteen change openings)
      const ans = await card.send('b027' + (16 + x.i).toString(16).padStart(2, '0') + '02c2' + wide(x.C_) + wide(K) + x.dleq_e + x.dleq_s + '53');
      loaded = loaded && ans.slice(-4) === '9000' && ans.slice(4, 4 + 162).includes(x.C.slice(2));
    }
    const want = claim.outputs.reduce((a, x) => a + x.amount, 0);
    ok(loaded && card.balance() - before === want, unit + ': the deposit lands on the card: ' + want + ' ' + unit + ', each piece’s C the vector’s', (card.balance() - before) + '');
    const p5 = (await card.send('b001050000')).slice(0, -4);
    ok(parseInt(p5.substr(118, 2), 16) === 0 && parseInt(p5.substr(120, 2), 16) === 1, unit + ': nothing owed, one finished claim in the ring');
  }

  console.log(failed ? failed + ' check(s) failed, ' + passed + ' passed' : 'all ' + passed + ' checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
