'use strict';
/* qr-claim-attacks.js — the red team of qr/phone (b30/REVIEW-qr-phone.md), its attacks ported as checks, and the fixes' own.
 *
 *     node tests/qr-claim-attacks.js [race|hide|store|quotes|cpu|queue|stamp|relayid|crowd|opencost|drops|fee|till|limit|mint|keysets|quotes2|tidy|all]
 *
 *   race   H1: a swap whose answer comes after its claim was dropped: no restore while the swap is in flight, the claim not dropped, and
 *               an answer after a drop taken as a signed restore: reopened, and the money on the card, nothing left dropped;
 *   hide   H2: a relay stopped at its share of the bytes (FoxyBridge+QrBox.swift answers it `full`) is paged on, so a deposit behind large
 *               junk is found; a relay cut before its end (answered not ok) keeps the day open and the money "may be waiting";
 *   store  H3: what a flood leaves in the store is bounded: a viewer's junk notes, a till's 20-bit notes (no bodies kept), 400 junk Q
 *               notes, and a till's 17 full boxes;
 *   quotes M3: a quote the mint does not know is junk after one answer, never asked again;
 *   cpu    H4: a junk P note costs little: checked cheaply, dropped at its first bad piece, the page let breathe;
 *   queue  M2: a flood seen after a real note never pushes it out of the till's queue;
 *   stamp  4.1 of 2026-12-03 (the work on a fixed-size commitment): a till queues only a note whose own stamp has 20 bits; a good stamp
 *          under a third tag, the tags reordered, or the same stamp at another second (a second event id under one stamp), and an old
 *          note with NIP-13 work on its id, are never queued, and no key agreement is spent on them;
 *   relayid red team F1 (qr-pow/REDTEAM.md, rt-relay.js id, alts): one relay serving a broken copy under a real note's id, or copies
 *          whose signatures do not check (F1-bis: four of them), hides nothing, now or later; ids a relay makes up are dropped, none marked seen;
 *   crowd  red team F2 (rt-crowd.js): eight 20-bit junk notes under a real deposit's E never make a till give the E up;
 *   opencost red team F3 (rt-relay.js cpu): a till never opens a note under 20 bits of work;
 *   drops  M4: a drop by another reader is forgotten here after its 10-minute check; an owned card at a till that is not its owner's
 *               phone is not given up there, quietly;
 *   fee    LOW: a claim's fee is the inputs' keysets';
 *   till   D267: a claim of outputs the till made only under the PIN given to read (a PIN to pay alone, 6982; no PIN, no claim);
 *   limit  the keeper, 2026-12-03: such a claim counts against the card's day and its limit on one payment; past them, the card's own
 *          outputs (said before by the day the card shows, or after the card's 6A8F, in the same tap);
 *   mint   outside review of Build 31, H8: a look reads with the card's mint's keysets, not the connected wallet's; where none are to be
 *          had, nothing is marked seen and a later look finds the money;
 *   quotes2 outside review of Build 31, H2 and L2: 32 unpaid quotes never push out a paid one that comes after; quotes the mint has said
 *          nothing of are never let go (the new note waits, unseen); ISSUED and EXPIRED quotes let go; a convert's junk kept by hash;
 *   tidy   outside review of Build 31, H10: spent deposits let go, the rest bounded (a new one waits, unseen); a give-away lets the last
 *          holder's L notes go and keeps a signed convert; bodies let go from memory leave its count;
 *   retired outside review of Build 32, M4: a deposit in a retired keyset of a mint that charges input fees, filed in one session and
 *          claimed after a relaunch, is swapped with its fee (never refused 11002 for ever);
 *   restore outside review of Build 32, H6: a restore answer whose amounts are doubled, or whose signatures have no DLEQ, is not used: no
 *          load throws, nothing is refused or forgotten on it, and once the mint answers honestly the money goes on, as much as was paid;
 *   foreign outside review of Build 32, H7: a till connected to another mint loads a pickup by the PIN tap, and a second reader's restore
 *          of another's drop names the card's mint's keyset. */
const crypto = require('crypto');
const { funded, newCard, CHEAP, mineHeader, MINT, OTHER_WORDS, page } = require('./flashcard-kit');
const { kit, qrPhone, relays, DAY } = require('./qr-kit');

const only = process.argv[2] || 'all';
let failed = 0, passed = 0;
const ok = (good, name, detail) => { if (good) { passed += 1; console.log('ok    ' + name); } else { failed += 1; console.log('FAIL  ' + name + (detail !== undefined ? '  (' + detail + ')' : '')); } };
const today = () => Math.floor(Date.now() / 1000 / DAY);
const info5 = async (card) => { card.tap(); await card.send('00a404000bf04341534855434152440100'); await card.send('b04000000431323334'); const r = await card.send('b001050000'); const h = r.slice(0, -4); return { owed: parseInt(h.substr(118, 2), 16), ring: parseInt(h.substr(120, 2), 16), dropped: parseInt(h.substr(122, 2), 16) }; };
const wait = (ms) => new Promise((z) => setTimeout(z, ms));

async function phoneWithCard(o) {
  const opts = o || {};
  const rel = opts.relays || relays(2);
  const H = await funded({ phone: qrPhone(opts.words, rel), words: opts.words, feePpk: opts.feePpk, sharedMint: opts.sharedMint }, 20000);
  H.mintUrl = MINT;
  H.storage.setItem('foxy.flashcard.header', JSON.stringify({ hex: mineHeader(Math.floor(Date.now() / 1000) - 600, CHEAP), at: Date.now(), height: 800000 }));
  H.W._cardProofMs = 0; H.W._qrNoGaps = true;
  H.told = [];
  H.W._onCardQrWaiting = (v) => H.told.push(v);
  return H;
}
const tap = async (H, card, o) => { card.tap(); return H.W.cardQrTap(card, Object.assign({ pin: '1234', only: card.key }, o || {})); };
const settle = async (H) => { for (let i = 0; i < 3; i++) await H.W._qr().settle(); };
const sentTo = (card, ins) => card.sent.filter((a) => a.slice(0, 4) === 'b0' + ins);
const qrBytes = (H) => String(H.storage.getItem('foxy.card.qr') || '').length;
const holderCard = async (H) => { const card = newCard(H, undefined, { floorBits: CHEAP, version: '3.3' }); await H.W.cardSetUpFor(card, { pin: '1234' }); card.tap(); await H.W.cardLook(card); return card; };
const ownedCard = async (H) => { const card = newCard(H, undefined, { floorBits: CHEAP, version: '3.3' }); await H.W.cardSetUp(card, { pin: '1234', recoverable: true }); card.tap(); await H.W.cardLook(card, { mint: true }); return card; };

/* Relays that answer as FoxyBridge+QrBox.swift does since the review: each brings at most most/count bytes, and past it answers `full`
 * (it has more); `cutOk`: the old answer (ok and not full), for the check that fails on it; `notOk`: relays answered not ok (cut). */
function swiftRelays(count, o) {
  const opts = o || {};
  const r = relays(count);
  r.answer = (m) => {
    r.asks.push({ box: m.box, since: m.since, untils: m.untils, limit: m.limit, most: m.most });
    const share = Math.max(1, Math.floor(m.most / count));
    const out = [];
    for (let i = 0; i < count; i++) {
      if (opts.notOk && opts.notOk.indexOf(i) >= 0) { out.push({ ok: false, events: [], full: false }); continue; }
      const until = Array.isArray(m.untils) && m.untils[i] != null ? m.untils[i] : Infinity;
      const all = r.events.filter((ev) => ev.tags.some((t) => t[0] === 'p' && t[1] === m.box) && ev.created_at >= m.since && ev.created_at <= until)
        .sort((a, b) => b.created_at - a.created_at);
      const events = []; let bytes = 0; let cut = false;
      for (const ev of all) {
        const n = Buffer.byteLength(JSON.stringify(ev));
        if (bytes + n > share) { cut = true; break; }
        bytes += n; events.push(ev);
        if (events.length >= m.limit) break;
      }
      out.push({ ok: true, events, full: events.length >= m.limit || (cut && !opts.cutOk) });
    }
    return JSON.stringify({ relays: out });
  };
  return r;
}

(async () => {
  /* ---- race (H1) ---- */
  if (only === 'all' || only === 'race') {
    const H = await phoneWithCard();
    const card = await holderCard(H);
    const K = kit(H.window);
    await tap(H, card);
    const d = await K.deposit(H, card.qrKeys(), [32]);
    H.phone.qrRelays.events.push(...d.events);
    await H.W.cardQrLook(card.key, { mint: MINT, kind: 'till' });
    await tap(H, card); await settle(H);
    let held = null;
    H.hang = (m) => { held = m; return { reach: false }; };
    const r = await tap(H, card);
    ok(!!(r && r.claimed), 'R1a claimed', JSON.stringify(r));
    for (let i = 0; i < 50 && !held; i++) await wait(20);
    H.hang = null;
    const Q = H.W._qr();
    const cid = r.cid;
    const claim = () => Q.row(card.key).claims.find((c) => c.cid === cid);
    ok(claim().state === 'sent', 'R1b the swap in flight: sent');
    card.tap(); await H.W.cardLook(card);
    for (let i = 0; i < 20; i++) await wait(50);
    ok(claim().state !== 'refused', 'R1c a read while the swap is in flight restores nothing and marks nothing refused', claim().state);
    const rd = await tap(H, card);
    ok(!rd.dropped, 'R1d the next PIN tap does not drop a claim whose swap is in flight', JSON.stringify(rd));
    // the claim dropped anyway (by another reader, or the old build): the late answer must reopen it
    claim();
    const done = H.mint.handle(held);
    setTimeout(() => H.window.FoxyWallet._scanResult(held.id, done), 0);
    for (let i = 0; i < 40; i++) await wait(50);
    await settle(H);
    const before = card.balance();
    let landed = 0;
    for (let k = 0; k < 3 && landed < 32; k++) {
      await tap(H, card); await settle(H);
      card.tap(); const l = await H.W.cardQrLoad(card, { pin: '1234', only: card.key });
      landed += 0 * l.loaded;
      landed = card.balance() - before;
    }
    const i6 = await info5(card);
    ok(card.balance() - before >= 32, 'R1e the 32 the mint signed reaches the card', 'balance +' + (card.balance() - before) + ', phone ' + claim().state);
    ok(i6.dropped === 0 && i6.owed === 0, 'R1f nothing left owed or dropped on the card (a reset would be refused 6A8D)', JSON.stringify(i6));
    // and where the card was dropped before the answer came: the answer is a signed restore, reopened at the next tap
    const H2 = await phoneWithCard();
    const card2 = await holderCard(H2);
    const K2 = kit(H2.window);
    await tap(H2, card2);
    const d2 = await K2.deposit(H2, card2.qrKeys(), [16]);
    H2.phone.qrRelays.events.push(...d2.events);
    await H2.W.cardQrLook(card2.key, { mint: MINT, kind: 'till' });
    await tap(H2, card2); await settle(H2);
    let held2 = null;
    H2.hang = (m) => { held2 = m; return { reach: false }; };
    const r2 = await tap(H2, card2);
    for (let i = 0; i < 50 && !held2; i++) await wait(20);
    H2.hang = null;
    const Q2 = H2.W._qr();
    // the drop made by hand on the card, as another reader's would be, and noted on this phone as dropped
    card2.tap(); await card2.send('00a404000bf04341534855434152440100'); await card2.send('b04000000431323334');
    for (let i = 0; i < 8; i++) { const a = await card2.send('b018000000'); if (!/6a98$/.test(a)) break; }
    const drop = await card2.send('b05102ad20' + r2.cid);
    Q2.edit(card2.key, (row) => { row.claims.forEach((c) => { if (c.cid === r2.cid) { c.state = 'dropped'; c.droppedAt = Date.now(); } }); });
    const done2 = H2.mint.handle(held2);
    setTimeout(() => H2.window.FoxyWallet._scanResult(held2.id, done2), 0);
    for (let i = 0; i < 40; i++) await wait(50);
    const c2 = Q2.row(card2.key).claims.find((c) => c.cid === r2.cid);
    ok(drop.slice(-4) === '9000' && c2.state === 'dropped' && c2.checked === 'signed', 'R1g a swap answered after its claim was dropped is a signed restore, not "swapped" over the drop', c2.state + ' ' + c2.checked);
    const b2 = card2.balance();
    const t3 = await tap(H2, card2);
    ok(t3.reopened === 1 && card2.balance() - b2 >= 16 && (await info5(card2)).dropped === 0, 'R1h and it is reopened and loaded at the next PIN tap', JSON.stringify(t3) + ' +' + (card2.balance() - b2));
  }

  /* ---- hide (H2) ---- */
  if (only === 'all' || only === 'hide') {
    for (const variant of ['share', 'cut']) {
      const rel = swiftRelays(4, variant === 'cut' ? { notOk: [3] } : {});
      const H = await phoneWithCard({ relays: rel });
      const card = await ownedCard(H);
      const K = kit(H.window);
      await tap(H, card);
      const day = today() - 1;
      const dep = await K.deposit(H, card.qrKeys(), [256], { day, at: day * DAY + 3600 });
      rel.events.push(...dep.events);
      for (let i = 0; i < 3; i++) {
        const inner = JSON.stringify({ v: 1, E: K.c33(K.mulG(K.scalar(crypto.randomBytes(32)))), n: crypto.randomBytes(12).toString('hex'), c: crypto.randomBytes(30000).toString('base64url') });
        rel.events.push(K.wrap(card.qrKeys().V, day, inner, { bits: 0, at: day * DAY + 7200 + i }));
      }
      H.W._qr().edit(card.key, (r) => { r.days = {}; r.firstDone = false; });
      const w1 = await H.W.cardQrLook(card.key, { mint: MINT, kind: 'first' });
      const st = H.W._qr().row(card.key).days[day];
      if (variant === 'share') ok(w1.verified.sat === 256, 'H2a a relay stopped at its share is paged on: the deposit behind 165 KB of junk is found', JSON.stringify({ w: w1.verified, may: w1.may, day: st && st.done }));
      else ok(st && st.done === false && w1.may, 'H2b a relay cut before its end keeps the day open, and the money "may be waiting" until a later look reads it', JSON.stringify({ day: st && st.done, may: w1.may }));
    }
  }

  /* ---- store (H3) ---- */
  if (only === 'all' || only === 'store') {
    const rel = relays(4);
    const H = await phoneWithCard({ relays: rel });
    const card = await ownedCard(H);
    const K = kit(H.window);
    await tap(H, card);
    const b0 = qrBytes(H);
    for (let i = 0; i < 1500; i++) rel.events.push(K.junk(card.qrKeys().V, today(), { bits: 0 }));
    await H.W.cardQrLook(card.key, { mint: MINT, kind: 'first' });
    const b1 = qrBytes(H);
    ok(b1 - b0 < 20000, 'H3a a viewer keeps at most a bounded set of hashed ids for 1,500 junk notes', (b1 - b0) + ' chars');
    // a till: 20-bit notes of about 6 KB: no body in the store
    const T = await phoneWithCard({ relays: rel, words: OTHER_WORDS });
    await tap(T, card);
    const t0 = qrBytes(T);
    let evBytes = 0;
    for (let i = 0; i < 6; i++) {
      const inner = JSON.stringify({ v: 1, E: K.c33(K.mulG(K.scalar(crypto.randomBytes(32)))), n: crypto.randomBytes(12).toString('hex'), c: crypto.randomBytes(4500).toString('base64url') });
      const ev = K.wrap(card.qrKeys().V, today(), inner, { bits: 20 });
      evBytes += JSON.stringify(ev).length;
      rel.events.push(ev);
    }
    await T.W.cardQrLook(card.key, { mint: MINT, kind: 'till' });
    const t1 = qrBytes(T);
    ok(t1 - t0 < evBytes / 4, 'H3b a till keeps no note’s body in the store', (t1 - t0) + ' of ' + evBytes);
    // 400 junk Q notes, then 800: the store the same size, bounded
    const qsize = async (n) => {
      const r2 = relays(4);
      const P = await phoneWithCard({ relays: r2 });
      const c = await ownedCard(P);
      const KK = kit(P.window);
      await tap(P, c);
      for (let i = 0; i < n; i++) r2.events.push(junkQ(P, KK, c.qrKeys().V));
      const s0 = qrBytes(P);
      await P.W.cardQrLook(c.key, { mint: MINT, kind: 'first' });
      return qrBytes(P) - s0;
    };
    const q400 = await qsize(400), q800 = await qsize(800);
    ok(q400 < 40000 && Math.abs(q800 - q400) < 4000, 'H3c junk Q notes: the store grows by a bounded amount, 400 or 800 alike', q400 + ' / ' + q800);
    // a till's 17 boxes each full of notes it would queue (the work asked of them made 0 for the test: a flood cannot be ground here)
    const rf = relays(4);
    const F = await phoneWithCard({ relays: rf, words: OTHER_WORDS });
    F.W._qrPowBits = 0;
    await tap(F, card);
    for (let d = 0; d < 31; d++) {
      for (let i = 0; i < 14; i++) {
        const inner = JSON.stringify({ v: 1, E: K.c33(K.mulG(K.scalar(crypto.randomBytes(32)))), n: crypto.randomBytes(12).toString('hex'), c: crypto.randomBytes(6500).toString('base64url') });
        rf.events.push(K.wrap(card.qrKeys().V, today() - d, inner, { bits: 0 }));
      }
    }
    const f0 = qrBytes(F);
    await F.W.cardQrLook(card.key, { mint: MINT, kind: 'till' });
    console.log('      till: 17 boxes of about 128 KiB: queue ' + F.W._qr().row(card.key).queue.length + ', row +' + (qrBytes(F) - f0) + ' chars');
    ok(qrBytes(F) - f0 < 40000, 'H3d a till’s look at 17 full boxes keeps a bounded row', String(qrBytes(F) - f0));
  }

  /* ---- quotes (M3) ---- */
  if (only === 'all' || only === 'quotes') {
    const rel = relays(4);
    const H = await phoneWithCard({ relays: rel });
    const card = await ownedCard(H);
    const K = kit(H.window);
    await tap(H, card);
    for (let i = 0; i < 40; i++) rel.events.push(junkQ(H, K, card.qrKeys().V));
    await H.W.cardQrLook(card.key, { mint: MINT, kind: 'first' });
    const q1 = H.circuits.filter((c) => /quote/.test(c.path)).length;
    await H.W.cardQrLook(card.key, { mint: MINT, kind: 'routine' });
    const q2 = H.circuits.filter((c) => /quote/.test(c.path)).length;
    ok(q1 > 0 && q2 - q1 <= Math.max(0, 40 - 32), 'M3a a quote the mint does not know is asked once, never again', q1 + ' then ' + (q2 - q1));
  }

  /* ---- cpu (H4) ---- */
  if (only === 'all' || only === 'cpu') {
    const rel = relays(4);
    const H = await phoneWithCard({ relays: rel });
    const card = await ownedCard(H);
    const K = kit(H.window);
    await tap(H, card);
    const CT = H.window.CashuTS;
    const sha = (...b) => crypto.createHash('sha256').update(Buffer.concat(b.map((x) => (typeof x === 'string' ? Buffer.from(x, 'utf8') : Buffer.from(x))))).digest();
    const V = card.qrKeys().V;
    const day = today();
    const ks = K.keysetOf(H, 'sat');
    const N = 20;
    for (let i = 0; i < N; i++) {
      const e = K.scalar(crypto.randomBytes(32));
      const E = K.c33(K.mulG(e));
      const s = sha('CashuCard/qr-note', Buffer.from(K.x(CT.pointFromHex('02' + V).multiply(e)), 'hex'));
      const kEnc = sha('CashuCard/qr-enc', s);
      const proofs = Array.from({ length: 32 }, (_, j) => ({ j, id: ks.id, a: 1, C: K.c33(K.mulG(K.scalar(crypto.randomBytes(32)))), e: crypto.randomBytes(32).toString('hex'), s: crypto.randomBytes(32).toString('hex') }));
      const plain = JSON.stringify({ k: 'p', mint: MINT, unit: 'sat', L: (day + 15) * DAY, R: K.c33(K.mulG(K.scalar(crypto.randomBytes(32)))), proofs });
      rel.events.push(K.wrap(V, day, K.seal(kEnc, E, day, plain), { bits: 0 }));
    }
    /* the longest the page went without a turn of its own while the look ran: counted in this process's own time (`cpuUsage`), with the
     * clock's beside it. (Review 3 LOW 3: H4b failed once at 993 ms in a full run on a busy machine and passed alone; the look's longest
     * turn is about 90 ms here. Time the process was not running is the machine's, not the code's.) */
    let last = Date.now(), lastC = process.cpuUsage(), longest = 0, longestWall = 0, on = true;
    const beat = () => {
      const n = Date.now(), c = process.cpuUsage();
      longestWall = Math.max(longestWall, n - last);
      longest = Math.max(longest, Math.round((c.user + c.system - lastC.user - lastC.system) / 1000));
      last = n; lastC = c;
      if (on) setTimeout(beat, 0);
    };
    setTimeout(beat, 0);
    const t0 = Date.now();
    await H.W.cardQrLook(card.key, { mint: MINT, kind: 'routine', tap: true });
    const ms = Date.now() - t0;
    on = false;
    ok(ms / N < 60, 'H4a a junk P note costs the viewer little: checked cheaply, dropped at its first bad piece', (ms / N).toFixed(0) + ' ms a note');
    console.log('H4b held: ' + longest + ' ms own time, ' + longestWall + ' ms by the clock');
    ok(longest < 100, 'H4b and the page is let breathe while it works: no turn held 100 ms or more of its own time', longest + ' ms the longest held (' + longestWall + ' ms by the clock)');
    // (the next look's work counted in this process's own time, as H4b's, with the clock's beside it: it flaked at 822 ms by the clock)
    const t1 = Date.now(), c1 = process.cpuUsage();
    await H.W.cardQrLook(card.key, { mint: MINT, kind: 'routine', tap: true });
    const c2 = process.cpuUsage(), own = Math.round((c2.user + c2.system - c1.user - c1.system) / 1000), wall1 = Date.now() - t1;
    console.log('H4c look: ' + own + ' ms own time, ' + wall1 + ' ms by the clock');
    ok(own < 100, 'H4c the same notes are not worked through again at the next look: under 100 ms of its own time', own + ' ms (' + wall1 + ' ms by the clock)');
  }

  /* ---- queue (M2) ---- */
  if (only === 'all' || only === 'queue') {
    const rel = relays(2);
    const H = await phoneWithCard({ relays: rel });
    const card = await holderCard(H);
    const K = kit(H.window);
    H.W._qrQueueMost = 6;
    await tap(H, card);
    const dep = await K.deposit(H, card.qrKeys(), [64]);
    rel.events.push(...dep.events);
    await H.W.cardQrLook(card.key, { mint: MINT, kind: 'till' });
    for (let i = 0; i < 9; i++) rel.events.push(K.junk(card.qrKeys().V, today(), { bits: 20 }));
    H.W._qr().edit(card.key, (r) => { Object.keys(r.days).forEach((k) => { r.days[k].done = false; r.days[k].cur = []; }); });
    await H.W.cardQrLook(card.key, { mint: MINT, kind: 'till' });
    const q = H.W._qr().row(card.key).queue;
    ok(q.length <= 6 && q[0] && q[0].E === dep.E, 'M2a a flood seen after a real note never pushes it out, nor back: it stays first', q.length + ' ' + (q[0] && q[0].E === dep.E));
    const r1 = await tap(H, card);
    await settle(H);
    ok(r1.opened >= 1 && H.W.cardQrWaiting(card.key).verified.sat === 64, 'M2b and the next PIN tap opens it first');
  }

  /* ---- stamp (4.1 of 2026-12-03) ---- */
  if (only === 'all' || only === 'stamp') {
    const rel = relays(2);
    const H = await phoneWithCard({ relays: rel });
    const card = await holderCard(H);
    const K = kit(H.window);
    await tap(H, card);
    const V = card.qrKeys().V, day = today();
    const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
    const idOf = (ev) => sha(JSON.stringify([0, ev.pubkey, ev.created_at, ev.kind, ev.tags, ev.content]));
    const control = K.junk(V, day, { bits: 20 });
    const third = K.junk(V, day, { bits: 20, tags: (box, n) => [['p', box], ['work', n], ['t', 'x']] });
    const swapped = K.junk(V, day, { bits: 20, tags: (box, n) => [['work', n], ['p', box]] });
    const moved = K.junk(V, day, { bits: 20 });
    moved.created_at += 1; K.resign(moved);
    // an old note: NIP-13 work of 20 bits on its id (the form before 2026-12-03)
    const old = K.junk(V, day, { bits: 0 });
    const head = '[0,"' + old.pubkey + '",' + old.created_at + ',1059,[["p","' + old.tags[0][1] + '"],["nonce","', tail = '","20"]],' + JSON.stringify(old.content) + ']';
    let k = 0;
    for (; ; k++) { const h = crypto.createHash('sha256').update(head + k + tail).digest(); if (h[0] === 0 && h[1] === 0 && h[2] < 16) break; }
    old.tags = [['p', old.tags[0][1]], ['nonce', String(k), '20']]; K.resign(old);
    ok(/^00000/.test(idOf(old)), 'S0b (the old note re-signed keeps its NIP-13 id)');
    const Q = H.W._qr();
    ok([third, swapped, moved, old].every((ev) => Q.workBits(ev) < 20) && Q.workBits(control) >= 20 && Q.zeroBits(old.id) >= 20,
      'S0  the reader counts 20 bits on the good stamp alone (third tag, reordered, a second later, NIP-13 on the id: under 20)',
      [control, third, swapped, moved, old].map((ev) => Q.workBits(ev)).join(','));
    const sent = (c, ins) => c.sent.filter((a) => a.slice(0, 4) === 'b0' + ins);
    const before = sent(card, '1f').filter((a) => a.slice(4, 6) === '02').length;
    rel.events.push(third, swapped, moved, old, control);
    await H.W.cardQrLook(card.key, { mint: MINT, kind: 'till' });
    const q = Q.row(card.key).queue, bx = Q.boxOf(V, day), want = Q.outerOpen(control, bx.box, bx.b);
    ok(q.length === 1 && !!want && q[0].E === want.E, 'S1  a till queues only the note with its own 20-bit stamp; a reused or reshaped stamp and NIP-13 work are never queued', q.length + ' ' + (q[0] && want && q[0].E === want.E));
    /* S1b (outside review of Build 32, M2): the good stamp on other kinds, and on content with a lone surrogate, each re-signed (a new
     * id each): never counted as work, never opened, never kept among the ids seen */
    {
      const reused = [1, 4, 1060, 30000].map((kind) => { const ev = Object.assign({}, control, { kind: kind, tags: control.tags.map((t) => t.slice()) }); K.resign(ev); return ev; });
      const lone = ['\ud800', '\udfff'].map((x) => { const ev = Object.assign({}, control, { content: control.content + x, tags: control.tags.map((t) => t.slice()) }); K.resign(ev); return ev; });
      // (the day read again from its start, once as it is and once with them: they add nothing)
      const again = async () => {
        const o0 = Number(H.W._qrOpens) || 0, s0 = (Q.row(card.key).seen || []).length;
        Q.edit(card.key, (r) => { Object.keys(r.days).forEach((k) => { r.days[k].done = false; r.days[k].cur = []; }); });
        await H.W.cardQrLook(card.key, { mint: MINT, kind: 'till' });
        return [(Number(H.W._qrOpens) || 0) - o0, (Q.row(card.key).seen || []).length - s0];
      };
      const base = await again();
      rel.events.push(...reused, ...lone);
      const withThem = await again();
      const opens = withThem[0] - base[0], seen = withThem[1] - base[1];
      ok(reused.concat(lone).every((ev) => Q.workBits(ev) === 0) && opens === 0 && seen === 0 && Q.row(card.key).queue.length === 1,
        'S1b a 20-bit stamp reused on kinds 1, 4, 1060, 30000 and on content with a lone surrogate: no work, nothing opened or marked seen', JSON.stringify([reused.concat(lone).map((ev) => Q.workBits(ev)), opens, seen, Q.row(card.key).queue.length]));
    }
    await tap(H, card);
    ok(sent(card, '1f').filter((a) => a.slice(4, 6) === '02').length - before === 1, 'S2  and it spends one key agreement, on that note alone');
  }

  /* ---- relayid (red team F1) ---- */
  if (only === 'all' || only === 'relayid') {
    const setUpCard = async (H) => { const card = newCard(H, undefined, { floorBits: CHEAP, version: '3.3' }); await H.W.cardSetUp(card, { pin: '1234', recoverable: true, anyCard: true }); card.tap(); await H.W.cardLook(card, { mine: true }); return card; };
    const flip = (ev) => Object.assign({}, ev, { content: ev.content.slice(0, 10) + (ev.content[10] === 'A' ? 'B' : 'A') + ev.content.slice(11) });
    /* relays: relay 0 answers `bad(ev)` for each event while `hostileOn`, the rest honest */
    const hostile = (count, bad) => {
      const r = relays(count), honest = r.answer;
      r.hostileOn = true;
      r.answer = (m) => { const out = JSON.parse(honest(m)); if (r.hostileOn) out.relays[0].events = out.relays[0].events.map(bad); return JSON.stringify(out); };
      return r;
    };
    // a viewer: relay 0 sends each real note with one character of its content changed, under the real id
    for (const [name, bad] of [['content changed', flip], ['signature broken', (ev) => Object.assign({}, ev, { sig: ev.sig.slice(0, 127) + (ev.sig[127] === '0' ? '1' : '0') })]]) {
      const rel = hostile(2, bad);
      const H = await phoneWithCard({ relays: rel });
      const card = await setUpCard(H);
      const K = kit(H.window);
      await tap(H, card);
      const dep = await K.deposit(H, card.qrKeys(), [256, 32]);
      rel.events.push(...dep.events);
      const w1 = await H.W.cardQrLook(card.key, { mint: MINT });
      ok(w1.verified.sat === 288, 'F1a viewer: one relay sending a copy under the real id (' + name + ') hides nothing: the other relay’s note is found', JSON.stringify(w1.verified));
      rel.hostileOn = false;
      const w2 = await H.W.cardQrLook(card.key, { mint: MINT });
      ok(w2.verified.sat === 288, 'F1b and a later look still has it (' + name + ')', JSON.stringify(w2.verified));
    }
    // the hostile relay second, the first one down for this look: no copy that checks this time, nothing marked, found at the next look
    {
      const rel = relays(2), honest = rel.answer;
      rel.answer = (m) => { const out = JSON.parse(honest(m)); out.relays[0] = { ok: false, events: [], full: false }; out.relays[1].events = out.relays[1].events.map(flip); return JSON.stringify(out); };
      const H = await phoneWithCard({ relays: rel });
      const card = await setUpCard(H);
      const K = kit(H.window);
      await tap(H, card);
      const dep = await K.deposit(H, card.qrKeys(), [128]);
      rel.events.push(...dep.events);
      await H.W.cardQrLook(card.key, { mint: MINT });
      rel.answer = honest;
      H.W._qr().edit(card.key, (r) => { Object.keys(r.days).forEach((k) => { r.days[k].done = false; r.days[k].cur = []; }); });
      const w = await H.W.cardQrLook(card.key, { mint: MINT });
      ok(w.verified.sat === 128, 'F1c viewer: a look that met only the broken copy marks nothing, so the next look finds the deposit', JSON.stringify(w.verified));
    }
    // a till: relay 0 moves the stamp's second under the real id (its work would count 0)
    {
      const rel = hostile(4, (ev) => Object.assign({}, ev, { created_at: ev.created_at - 1 }));
      const H = await phoneWithCard({ relays: rel });
      const card = await setUpCard(H);
      const Tl = await phoneWithCard({ relays: rel, words: OTHER_WORDS });
      await tap(Tl, card);
      const K = kit(H.window);
      const dep = await K.deposit(H, card.qrKeys(), [64]);
      rel.events.push(...dep.events);
      await Tl.W.cardQrLook(card.key, { mint: MINT, kind: 'till' });
      const q1 = (Tl.W._qr().row(card.key).queue || []).length;
      rel.hostileOn = false;
      await Tl.W.cardQrLook(card.key, { mint: MINT, kind: 'till' });
      const q2 = (Tl.W._qr().row(card.key).queue || []).length;
      ok(q1 === 1 && q2 === 1, 'F1d till: one relay shifting created_at under the real id does not drop the real note', q1 + ',' + q2);
    }
    // F1-bis (re-test of 3ac013cf, rt-relay.js alts): relay 0 gives each real note 4 times under its real id, each with a made-up signature
    for (const copies of [0, 4]) {
      const rel = relays(2), honest = rel.answer;
      rel.answer = (m) => { const out = JSON.parse(honest(m));
        if (copies) out.relays[0].events = [].concat(...out.relays[0].events.map((ev) => Array.from({ length: copies }, () => Object.assign({}, ev, { sig: crypto.randomBytes(64).toString('hex') }))));
        return JSON.stringify(out); };
      const H = await phoneWithCard({ relays: rel });
      const card = await setUpCard(H);
      const K = kit(H.window);
      await tap(H, card);
      const dep = await K.deposit(H, card.qrKeys(), [256, 32]);
      rel.events.push(...dep.events);
      const w1 = await H.W.cardQrLook(card.key, { mint: MINT });
      ok(w1.verified.sat === 288, 'F1f ' + (copies ? 'relay 0 sends ' + copies + ' copies with made-up signatures under the real id: the other relay’s good copy still wins' : 'control: both relays honest') + ', 288 found', JSON.stringify(w1.verified));
    }
    // a relay making up ids: one real note under 40 invented ids
    {
      const rel = relays(2);
      const H = await phoneWithCard({ relays: rel });
      const card = await setUpCard(H);
      const K = kit(H.window);
      await tap(H, card);
      const dep = await K.deposit(H, card.qrKeys(), [16]);
      for (let i = 0; i < 40; i++) rel.events.push(Object.assign({}, dep.events[0], { id: crypto.randomBytes(32).toString('hex') }));
      rel.events.push(dep.events[0]);
      const w = await H.W.cardQrLook(card.key, { mint: MINT });
      const seen = (H.W._qr().row(card.key).seen || []).length;
      ok(seen <= 2 && w.verified.sat === 16, 'F1e ids a relay made up are dropped, none marked seen; the note itself is found once', 'seen ' + seen + ' ' + JSON.stringify(w.verified));
    }
  }

  /* ---- crowd (red team F2) ---- */
  if (only === 'all' || only === 'crowd') {
    for (const junkN of [0, 8, 12]) {
      const rel = relays(4);
      const H = await phoneWithCard({ relays: rel, feePpk: 0 });
      const card = newCard(H, undefined, { floorBits: CHEAP, version: '3.3' });
      await H.W.cardSetUp(card, { pin: '1234', recoverable: true, anyCard: true });
      card.tap(); await H.W.cardLook(card, { mine: true });
      const Tl = await phoneWithCard({ relays: rel, words: OTHER_WORDS, feePpk: 0 });
      await tap(Tl, card);                                         // the till reads V
      const K = kit(H.window);
      const dep = await K.deposit(H, card.qrKeys(), [128, 64]);
      const at = dep.events[0].created_at;
      rel.events.push(...dep.events);
      // anyone with V: E read from the real note, junk under that E a few seconds later (read first, newest first)
      for (let i = 1; i <= junkN; i++) {
        const inner = JSON.stringify({ v: 1, E: dep.E, n: crypto.randomBytes(12).toString('hex'), c: crypto.randomBytes(60).toString('base64url') });
        rel.events.push(K.wrap(card.qrKeys().V, today(), inner, { at: at + i }));
      }
      await Tl.W.cardQrLook(card.key, { mint: MINT, kind: 'till' });
      const r1 = await tap(Tl, card);
      await settle(Tl);
      const w1 = Tl.W.cardQrWaiting(card.key);
      await Tl.W.cardQrLook(card.key, { mint: MINT, kind: 'till' });
      const r2 = await tap(Tl, card);
      await settle(Tl);
      const w2 = Tl.W.cardQrWaiting(card.key);
      const row = Tl.W._qr().row(card.key);
      const found = (w1.verified.sat || 0) + (w2.verified.sat || 0) + ((r2 && r2.claimed && r2.claimed.amount) || 0);
      const agreements = sentTo(card, '1f').filter((a) => a.slice(4, 6) === '02').length;
      const eJunk = crypto.createHash('sha256').update('E:' + dep.E).digest('hex').slice(0, 10);
      ok(found >= 192 && row.junk.indexOf(eJunk) < 0 && agreements === 1,
        'F2' + (junkN ? 'a' : '0') + ' ' + junkN + ' 20-bit junk notes under the real E: the till still finds 192, one key agreement for the E',
        'opened ' + (r1 && r1.opened) + ', found ' + found + ', agreements ' + agreements + ', junk ' + row.junk.length + ', tried ' + (row.tried || []).length);
    }
  }

  /* ---- opencost (red team F3) ---- */
  if (only === 'all' || only === 'opencost') {
    const rel = relays(2);
    const H = await phoneWithCard({ relays: rel });
    const card = await holderCard(H);
    const K = kit(H.window);
    await tap(H, card);
    for (let i = 0; i < 30; i++) rel.events.push(K.junk(card.qrKeys().V, today(), { bits: 0 }));
    rel.events.push(K.junk(card.qrKeys().V, today(), { bits: 20 }));
    H.W._qrOpens = 0;
    await H.W.cardQrLook(card.key, { mint: MINT, kind: 'till' });
    const row = H.W._qr().row(card.key);
    ok(H.W._qrOpens === 1 && row.queue.length === 1 && row.seen.length >= 30, 'F3  a till opens only the note with 20 bits of work; the 30 with none are marked seen unopened', 'opened ' + H.W._qrOpens + ', queue ' + row.queue.length + ', seen ' + row.seen.length);
  }

  /* ---- drops (M4) ---- */
  if (only === 'all' || only === 'drops') {
    // A's claim refused and dropped; B, another till, finds the drop on the card and forgets it after its own check
    const rel = relays(2);
    const A = await phoneWithCard({ relays: rel });
    const card = await holderCard(A);
    const K = kit(A.window);
    await tap(A, card);
    const d = await K.deposit(A, card.qrKeys(), [16]);
    rel.events.push(...d.events);
    await A.W.cardQrLook(card.key, { mint: MINT, kind: 'till' });
    await tap(A, card); await settle(A);
    A.fate = (m) => (/\/v1\/swap$/.test(new URL(m.url).pathname) ? '400\n{"detail":"Token already spent.","code":11001}' : null);
    await tap(A, card); await settle(A);
    A.fate = null;
    const ra = await tap(A, card);
    ok(ra.dropped === 1 && (await info5(card)).dropped === 1, 'M4a a claim the mint refused is dropped by its reader');
    const B = await phoneWithCard({ relays: rel, words: OTHER_WORDS, sharedMint: A.mint });
    await tap(B, card);
    const kept = B.W._qr().row(card.key).claims.filter((c) => c.foreign && c.state === 'dropped');
    ok(kept.length === 1, 'M4b another phone reads the drop from the card’s ring (CLAIM_READ P1 = 10, 11) and keeps it for its check', String(kept.length));
    const real = B.window.Date.now.bind(B.window.Date);
    B.window.Date.now = () => real() + 11 * 60000;
    await B.W.cardQrForgetCheck(card.key);
    const rb = await tap(B, card);
    B.window.Date.now = real;
    ok(rb.forgotten === 1 && (await info5(card)).dropped === 0, 'M4c and forgets it after a restore and a check made 10 minutes on', JSON.stringify(rb));
    // an owned card at a till that is not its owner's phone: no drop tried there
    const O = await phoneWithCard({ relays: rel });
    const owned = await ownedCard(O);
    await tap(O, owned);
    const d2 = await K.deposit(O, owned.qrKeys(), [16]);
    rel.events.push(...d2.events);
    const T = await phoneWithCard({ relays: rel, words: OTHER_WORDS });
    await tap(T, owned);
    await T.W.cardQrLook(owned.key, { mint: MINT, kind: 'till' });
    await tap(T, owned); await settle(T);
    T.fate = (m) => (/\/v1\/swap$/.test(new URL(m.url).pathname) ? '400\n{"detail":"Token already spent.","code":11001}' : null);
    await tap(T, owned); await settle(T);
    T.fate = null;
    owned.sent.length = 0;
    const rt = await tap(T, owned).then((x) => x, (e) => ({ error: e && (e.card || e.message) }));
    ok(!rt.error && !owned.sent.some((a) => a.slice(0, 6) === 'b05102'), 'M4d an owned card at a till that is not its owner’s phone: not given up there, quietly', JSON.stringify(rt));
  }

  /* ---- till (D267): a claim of the till's outputs only under the PIN given to read ---- */
  if (only === 'all' || only === 'till') {
    const rel = relays(2);
    const H = await phoneWithCard({ relays: rel });
    const card = await ownedCard(H);
    const T = await phoneWithCard({ relays: rel, words: OTHER_WORDS });
    const K = kit(H.window);
    const d = await K.deposit(H, card.qrKeys(), [64, 32]);
    rel.events.push(...d.events);
    const opts = { pin: '1234', only: card.key };
    card.tap(); await T.W.cardQrSearch(card, opts);
    await T.W.cardQrLook(card.key, { mint: MINT, kind: 'till' });
    // (the PIN given to pay alone, VERIFY_PIN P2 = 01: the card refuses the till's outputs, 6982, and signs nothing)
    const send0 = card.send.bind(card);
    const seen = [];
    card.send = (a) => { const x = String(a).toLowerCase(); const y = x.slice(0, 4) === 'b040' ? x.slice(0, 6) + '01' + x.slice(8) : x; return send0(y).then((r) => { seen.push(y.slice(0, 6) + ' ' + r.slice(-4)); return r; }); };
    card.tap();
    const counter0 = card.state.qr.counter;
    const e1 = await T.W.cardQrAdd(card, opts).then(() => null, (e) => e);
    card.send = send0;
    /* (the stand-in now holds a PIN to pay to D263 for every read, so QR_KEYS P1 = 0 answers it 6982 and the claim stops there, before
     * CLAIM_OUTPUT; either refusal, nothing signed) */
    ok(!!e1 && (seen.includes('b02a01 6982') || seen.includes('b01f00 6982')) && card.state.qr.counter === counter0 && !seen.some((x) => x.slice(0, 4) === 'b02b'),
      'T1 a PIN given to pay alone: the till\u2019s outputs refused 6982, nothing signed', JSON.stringify({ e: e1 && (e1.card || e1.message), seen: seen.filter((x) => x.slice(0, 4) === 'b02a' || x.slice(0, 4) === 'b02b' || x.slice(0, 4) === 'b01f').slice(0, 3) }));
    // (with no PIN in the tap: the claim is not even begun, CLAIM_BEGIN 6982; the card's own CLAIM_OUTPUT P1 = 01 never reached)
    card.tap();
    await card.send('00a404000bf04341534855434152440100');
    const noPinBegin = await card.send('b028010000');
    const noPinOut = await card.send('b02a0100' + '25' + '00000040' + '02' + '11'.repeat(32));
    ok(noPinBegin.slice(-4) !== '9000' && noPinOut.slice(-4) !== '9000', 'T2 with no PIN: no claim begun, no till output taken', noPinBegin.slice(-4) + ' ' + noPinOut.slice(-4));
    // (and with the PIN to read: signed, the till's outputs, nothing owed on the card)
    card.tap();
    // (a slow tap: its read and PIN taken to cost 7 of the 8 s, so a "Tap to load" holds few pieces, GET CHANGE's rule)
    T.W._tapCosts = { loadOwn: 7000 };
    const r = await T.W.cardQrAdd(card, opts);
    const c3 = T.W._qr().row(card.key).claims.find((c) => c.cid === r.cid) || { outs: [] };
    const n3 = c3.outs.filter((o) => !o.till).length, t3 = c3.outs.filter((o) => o.till).reduce((a, o) => a + o.amount, 0);
    ok(r.claimed && r.claimed.amount === 96 && card.state.qr.recs[0] && card.state.qr.recs[0].n === n3 && n3 >= 1 && t3 > 0 && 9 * t3 <= 96 - t3 && card.state.qr.counter === counter0 + 1,
      'T3 with the PIN to read: a mixed claim signed (D271), the card owing its own outputs\u2019 rows alone, the till\u2019s share at most a tenth', JSON.stringify({ claimed: r.claimed, counter: card.state.qr.counter, n3, t3 }));
    await settle(T);
    const bal = card.balance();
    const cap = T.W._qr().row(card.key).claims.find((c) => c.cid === r.cid).tillCap;
    const each = [];
    for (let k = 0; k < 10; k++) { card.tap(); const l = await T.W.cardQrLoadFast(card, opts); each.push({ left: l.left, proved: l.proved }); if (!(l.left > 0)) break; }
    T.W._tapCosts = undefined;
    ok(each.every((x) => x.proved <= cap) && each.some((x) => x.proved > 0) && each[each.length - 1].left === 0 && card.balance() - bal === 96,
      'T4 "Tap to load" holds what one tap holds (GET CHANGE\u2019s rule) of the till\u2019s pieces, the card\u2019s rows by the fast form; all 96 on', JSON.stringify({ cap, each, added: card.balance() - bal }));
  }

  /* ---- limit (the keeper, 2026-12-03): a claim of the till's outputs counts against the card's day and its limit on one payment ---- */
  if (only === 'all' || only === 'till' || only === 'limit') {
    const pickup = async (setUp, amounts) => {
      const rel = relays(2);
      const H = await phoneWithCard({ relays: rel });
      const card = await ownedCard(H);
      const T = await phoneWithCard({ relays: rel, words: OTHER_WORDS });
      const K = kit(H.window);
      const d = await K.deposit(H, card.qrKeys(), amounts || [64, 32]);
      rel.events.push(...d.events);
      setUp(card);
      const opts = { pin: '1234', only: card.key };
      card.tap(); await T.W.cardQrSearch(card, opts);
      await T.W.cardQrLook(card.key, { mint: MINT, kind: 'till' });
      card.tap(); card.sent.length = 0;
      const r = await T.W.cardQrAdd(card, opts).then((x) => x, (e) => ({ failed: (e && (e.card || e.message)) || String(e) }));
      const sent = card.sent.slice();
      await settle(T);
      const bal = card.balance();
      card.tap(); const l = await T.W.cardQrLoadFast(card, opts);
      return { r, sent, l, added: card.balance() - bal, card, T };
    };
    const tillShare = (x) => { const c = x.T.W._qr().row(x.card.key).claims.find((y) => y.cid === x.r.cid) || { outs: [] }; return c.outs.filter((o) => o.till).reduce((a, o) => a + o.amount, 0); };
    // L1: the day's limit as the card says it (64 left) under the deposit (96), no rate: a mixed claim (D271), the till's share (a tenth at most)
    // within the day; the card's own outputs loaded fast with the tag; the day charged the till's share alone (D272)
    {
      const x = await pickup((card) => { card.state.record.limit = 64; card.state.spent = 0; card.state.windowStart = 0; card.state.rate = 0; });
      const tillOuts = x.sent.filter((a) => a.slice(0, 6) === 'b02a01').length, ownOuts = x.sent.filter((a) => a.slice(0, 6) === 'b02a00').length;
      const t = tillShare(x);
      ok(x.r.claimed && x.r.claimed.amount === 96 && tillOuts > 0 && ownOuts >= 1 && ownOuts <= 16 && x.added === 96 && x.l.fast === ownOuts && x.card.state.spent === t && 9 * t <= 96 - t,
        'L1 within what is left of the day: mixed, the card\u2019s own outputs (at most 16) loaded by the fast load with its tag; the day charged the till\u2019s share (' + t + ') alone',
        JSON.stringify({ claimed: x.r.claimed, failed: x.r.failed, tillOuts, ownOuts, added: x.added, fast: x.l.fast, spent: x.card.state.spent, t }));
    }
    // L2: a limit on one payment the till cannot read (32): the card refuses the till's outputs 6A8F, and the same tap claims with its own
    {
      const x = await pickup((card) => { card.state.tapLimit = 32; });
      const refused = x.sent.filter((a) => a.slice(0, 6) === 'b02a01').length;
      const ownOuts = x.sent.filter((a) => a.slice(0, 6) === 'b02a00').length;
      ok(x.r.claimed && x.r.claimed.amount === 96 && refused >= 1 && ownOuts >= 1 && x.added === 96,
        'L2 the card refuses the till\u2019s outputs over its limit (6A8F): claimed with its own outputs in the same tap, nothing said',
        JSON.stringify({ claimed: x.r.claimed, failed: x.r.failed, refused, ownOuts, added: x.added }));
    }
    // L3: within the day (1,000 left): the till's outputs, and the day charged with the claim
    {
      const x = await pickup((card) => { card.state.record.limit = 1000; card.state.spent = 0; card.state.windowStart = 0; });
      const tillOuts = x.sent.filter((a) => a.slice(0, 6) === 'b02a01').length;
      const t = tillShare(x);
      ok(x.r.claimed && tillOuts > 0 && x.added === 96 && x.card.state.spent === t && t > 0, 'L3 within the day: mixed, the day charged the till\u2019s share (' + t + ')', JSON.stringify({ tillOuts, added: x.added, spent: x.card.state.spent }));
    }
    /* L4-L5 (candidate 10, D272): on a card with a rate the till's share counts at its larger reading (as the card's unit, and as the other
     * unit turned at the rate): a sat card at 100,000 sats a dollar counts a share of s sats as 1,000 s. Past the day's room: the card's own
     * outputs alone, the day not charged; within it: mixed, the day charged the larger reading. */
    {
      const x = await pickup((card) => { card.state.record.limit = 5000; card.state.spent = 0; card.state.windowStart = 0; card.state.rate = 100000; });
      const tillOuts = x.sent.filter((a) => a.slice(0, 6) === 'b02a01').length;
      // (the phone counts it so where it has read the rate; the card refuses it at SIGN, 6A8F, where it has not, and the same tap claims again)
      ok(x.r.claimed && x.r.claimed.amount === 96 && tillShare(x) === 0 && x.added === 96 && x.card.state.spent === 0,
        'L4 a rate makes the till\u2019s share count about 1,000 times (its larger reading) past the day\u2019s 5,000: claimed with the card\u2019s own outputs alone, the day not charged',
        JSON.stringify({ claimed: x.r.claimed, failed: x.r.failed, tillOuts, added: x.added, spent: x.card.state.spent }));
    }
    {
      const x = await pickup((card) => { card.state.record.limit = 1000000; card.state.spent = 0; card.state.windowStart = 0; card.state.rate = 100000; });
      const t = tillShare(x);
      ok(x.r.claimed && t > 0 && x.added === 96 && x.card.state.spent === t * 1000,
        'L5 within the day at that rate: mixed, the day charged the till\u2019s share at its larger reading (' + t + ' \u00d7 1,000)', JSON.stringify({ t, added: x.added, spent: x.card.state.spent }));
    }
    /* L6-L8 (review 3 M2, speed): a limit on one payment the till cannot read (an owned card: said to the owner's grant alone). The till's
     * outputs go first (about 2,500 bytecodes each on the chip, a card's about 85,000), so the card's 6A8F to the till's share comes before
     * it has built any output of its own; the claim again in the same tap is the card's few large outputs, not 16 shaped ones. */
    const kinds = (x) => x.sent.map((a) => a.slice(0, 6)).filter((a) => a.slice(0, 4) === 'b028' || a.slice(0, 4) === 'b02a' || a.slice(0, 4) === 'b02b');
    {
      const x = await pickup((card) => { card.state.tapLimit = 4; });
      const k = kinds(x);
      const firstOwn = k.indexOf('b02a00'), lastTill = k.lastIndexOf('b02a01');
      const own = k.filter((a) => a === 'b02a00').length;
      ok(x.r.claimed && x.r.claimed.amount === 96 && x.added === 96 && lastTill >= 0 && firstOwn > lastTill && own <= 2,
        'L6 a limit on one payment of 4 the till cannot read: refused at the till\u2019s outputs before any of the card\u2019s is built; then 2 or fewer of the card\u2019s own (96)',
        JSON.stringify({ claimed: x.r.claimed, failed: x.r.failed, own, k: k.join(' ') }));
    }
    {
      const x = await pickup((card) => { card.state.tapLimit = 4; }, [512, 256, 128, 64]);
      const k = kinds(x);
      const own = k.filter((a) => a === 'b02a00').length;
      ok(x.r.claimed && x.r.claimed.amount === 960 && x.added === 960 && own <= 4 && k.indexOf('b02a00') > k.lastIndexOf('b02a01'),
        'L7 the same with a deposit of 960: the card\u2019s own outputs as few as the amount needs (4 or fewer, not 16)', JSON.stringify({ claimed: x.r.claimed, failed: x.r.failed, own, k: k.join(' ') }));
    }
  }

  /* ---- proof (review 3 LOW 2): a till's output whose signature came back with a proof that does not hold ---- */
  if (only === 'all' || only === 'proof') {
    /* The swap's answer with the DLEQ of the till's first output spoiled (`bad` answers spoiled, swap or restore): the output keeps its secret
     * and r, the claim is not marked filed, and it is asked of the mint again (NUT-09) at once and at a later tap, then filed. */
    const run = async (bad, after) => {
      const rel = relays(2);
      const H = await phoneWithCard({ relays: rel });
      const card = await ownedCard(H);
      const T = await phoneWithCard({ relays: rel, words: OTHER_WORDS });
      const K = kit(H.window);
      const d = await K.deposit(H, card.qrKeys(), [64, 32]);
      rel.events.push(...d.events);
      const opts = { pin: '1234', only: card.key };
      card.tap(); await T.W.cardQrSearch(card, opts);
      await T.W.cardQrLook(card.key, { mint: MINT, kind: 'till' });
      let spoiled = 0;
      T.fate = (m) => {
        const path = new URL(m.url).pathname;
        if (!(path === '/v1/swap' || path === '/v1/restore') || spoiled >= bad) return null;
        const body = JSON.parse(m.body || '{}');
        // (the till's first output, wherever the claim put it)
        const till = new Set();
        T.W._qr().row(card.key).claims.forEach((c) => c.outs.forEach((o) => { if (o.till) till.add(o.B_); }));
        const at = (body.outputs || []).findIndex((o) => till.has(o.B_));
        if (at < 0) return null;
        const ans = T.mint.handle(m);
        const [head, ...rest] = String(ans).split('\n');
        const j = JSON.parse(rest.join('\n'));
        const outsOf = j.outputs || body.outputs;
        const k = outsOf.findIndex((o) => till.has(o.B_));
        const sigs = j.signatures || j.promises || [];
        if (k < 0 || !sigs[k] || !sigs[k].dleq) return null;
        const e = String(sigs[k].dleq.e);
        sigs[k].dleq.e = (e[0] === '0' ? '1' : '0') + e.slice(1);
        spoiled += 1;
        return head + '\n' + JSON.stringify(j);
      };
      card.tap();
      const r = await T.W.cardQrAdd(card, opts).then((x) => x, (e) => ({ failed: (e && (e.card || e.message)) || String(e) }));
      await settle(T);
      const claimOf = () => T.W._qr().row(card.key).claims.find((c) => c.cid === r.cid) || { outs: [] };
      const tillSum = claimOf().outs.filter((o) => o.till).reduce((n, o) => n + o.amount, 0);
      const rowsSum = () => JSON.parse(T.storage.getItem('foxy.flashcard.owed') || '[]').filter((x) => x && x.qr === r.cid).reduce((n, x) => n + (x.sats || x.amount || 0), 0);
      const first = { spoiled, filed: !!claimOf().filed, rows: rowsSum(), tillSum, tries: claimOf().tillTries, kept: claimOf().outs.filter((o) => o.till && o.secret && o.r).length };
      if (after) return after({ T, card, opts, r, claimOf });
      // a later tap at the same till, the card let go after it
      card.tap(); await T.W.cardQrSearch(card, opts).catch(() => null);
      await settle(T);
      T.fate = null;
      const bal = card.balance();
      for (let k = 0; k < 4 && rowsSum() > 0; k++) { card.tap(); await T.W.cardQrLoadFast(card, opts).catch(() => null); await settle(T); }
      return { r, first, later: { filed: !!claimOf().filed, rows0: rowsSum(), tries: claimOf().tillTries, kept: claimOf().outs.filter((o) => o.till && o.secret).length }, added: card.balance() - bal, tillSum };
    };
    {
      const x = await run(1);
      ok(x.r.claimed && x.first.spoiled === 1 && x.first.tillSum > 0 && x.first.filed && x.first.rows === x.first.tillSum && x.first.kept === 0,
        'P1 a till\u2019s output whose proof did not hold is asked of the mint again at once (NUT-09) and filed: all the till\u2019s share owed', JSON.stringify(x.first));
    }
    {
      const x = await run(2);
      ok(x.first.spoiled === 2 && !x.first.filed && x.first.kept === 1 && x.first.rows < x.first.tillSum,
        'P2 asked again and spoiled again: the output keeps its secret and r, and the claim is not marked filed', JSON.stringify(x.first));
      ok(x.later.filed && x.later.kept === 0 && x.later.rows0 === 0 && x.added === x.r.claimed.amount,
        'P3 and filed at a later tap at the same till, then on the card', JSON.stringify({ later: x.later, added: x.added, tillSum: x.tillSum }));
    }
    {
      /* P4-P5 (outside review of Build 32, M6): every answer spoiled. Once the card's own outputs are on it, the claim is not done while a
       * till output is unproved and may still be asked of the mint; done after the last asking, its secret and r kept; and never pruned
       * by 33 later settled claims, nor let go at a give-away. */
      const seen = [];
      const x = await run(99, async ({ T, card, opts, r, claimOf }) => {
        const look = () => { const c = claimOf(); seen.push({ state: c.state, tries: Number(c.tillTries) || 0, kept: c.outs.filter((o) => o.till && o.secret && o.r).length, own: c.outs.every((o) => o.till || o.loaded) }); };
        look();
        for (let k = 0; k < 5; k++) {
          card.tap(); await T.W.cardQrSearch(card, opts).catch(() => null); await settle(T); look();
          card.tap(); await T.W.cardQrLoadFast(card, opts).catch(() => null); await settle(T); look();
        }
        T.W._qr().edit(card.key, (row) => { for (let i = 0; i < 33; i++) row.claims.push({ cid: 'later' + i, state: 'done', outs: [], filed: true }); }, true);
        const kept = T.W._qr().row(card.key).claims.find((c) => c.cid === r.cid);
        await T.W.cardQrGivenAway(card.key).catch(() => null);
        const keptGiven = T.W._qr().row(card.key).claims.find((c) => c.cid === r.cid);
        return { kept: kept ? kept.outs.filter((o) => o.till && o.secret && o.r).length : -1, keptGiven: keptGiven ? keptGiven.outs.filter((o) => o.till && o.secret && o.r).length : -1 };
      });
      const early = seen.filter((v) => v.own && v.kept > 0 && v.tries < 4);
      ok(early.length > 0 && early.every((v) => v.state !== 'done') && seen.some((v) => v.state === 'done') && seen.filter((v) => v.state === 'done').every((v) => v.tries >= 4),
        'P4 the card\u2019s own outputs on, a till output unproved: not done until its last asking of the mint', JSON.stringify(seen));
      ok(x.kept === 1 && x.keptGiven === 1, 'P5 a done claim still holding a till output\u2019s secret and r is never pruned, nor let go at a give-away', JSON.stringify(x));
    }
    {
      /* P6 (review of b32/ext2-qrpay R6): restores the network or Tor lost are askings, not tries: the claim is not given up for them, and
       * a restore the mint answers later files the output */
      const y = await run(99, async ({ T, card, opts, claimOf }) => {
        const t0 = Number(claimOf().tillTries) || 0;
        T.fate = (m) => (new URL(m.url).pathname === '/v1/restore' ? '503\n{"detail":"unreachable"}' : null);
        for (let k = 0; k < 6; k++) { card.tap(); await T.W.cardQrSearch(card, opts).catch(() => null); await settle(T); card.tap(); await T.W.cardQrLoadFast(card, opts).catch(() => null); await settle(T); }
        const mid = { tries: Number(claimOf().tillTries) || 0, asks: Number(claimOf().tillAsks) || 0, state: claimOf().state, kept: claimOf().outs.filter((o) => o.till && o.secret && o.r).length };
        T.fate = null;
        card.tap(); await T.W.cardQrSearch(card, opts).catch(() => null); await settle(T);
        return { t0, mid, end: { filed: !!claimOf().filed, kept: claimOf().outs.filter((o) => o.till && o.secret && o.r).length } };
      });
      ok(y.mid.tries === y.t0 && y.mid.asks > y.t0 && y.mid.state !== 'done' && y.mid.kept === 1 && y.end.filed && y.end.kept === 0,
        'P6 restores lost on the way count no try: the claim waits, and a later answered restore files the output', JSON.stringify(y));
    }
    {
      // P10 (R6): a claim given up after its last try is asked again once a day, and filed when the mint answers with a good proof
      const z = await run(99, async ({ T, card, opts, r, claimOf }) => {
        for (let k = 0; k < 5; k++) { card.tap(); await T.W.cardQrSearch(card, opts).catch(() => null); await settle(T); card.tap(); await T.W.cardQrLoadFast(card, opts).catch(() => null); await settle(T); }
        const Q = T.W._qr();
        const before = { state: claimOf().state, tries: claimOf().tillTries };
        T.fate = null;
        await Q.tillRetry(card.key);
        const soon = !!claimOf().filed;
        Q.edit(card.key, (row) => { row.claims.forEach((c) => { if (c.cid === r.cid) c.tillAt = Date.now() - 25 * 3600000; }); }, true);
        await Q.tillRetry(card.key);
        return { before, soon, filed: !!claimOf().filed, kept: claimOf().outs.filter((o) => o.till && o.secret && o.r).length };
      });
      ok(z.before.state === 'done' && z.before.tries >= 4 && !z.soon && z.filed && z.kept === 0, 'P10 a claim past its last try is asked again after a day (not sooner), and filed', JSON.stringify(z));
    }
    {
      // P7 (R6): settled claims holding an unproved till output are kept, but at most the newest 16 of them
      const H = await phoneWithCard();
      const card = await holderCard(H);
      const Q = H.W._qr();
      Q.edit(card.key, (r) => { for (let i = 0; i < 40; i++) r.claims.push({ cid: 'held' + i, state: 'done', mixed: true, tillOuts: true, tillTries: 4, outs: [{ till: true, amount: 2, secret: 'aa', r: 'bb', B_: '02' + '11'.repeat(32) }] }); for (let i = 0; i < 40; i++) r.claims.push({ cid: 'plain' + i, state: 'done', outs: [], filed: true }); }, true);
      const held = Q.row(card.key).claims.filter((c) => /^held/.test(c.cid));
      const settledN = Q.row(card.key).claims.filter((c) => c.state === 'done').length;
      // N2 (re-review): each holding claim let go past the limit is logged and written into history, once
      const notes = JSON.parse(H.storage.getItem('foxy.cashu.log') || '[]').filter((e) => e && e.qrHeldDropped);
      Q.edit(card.key, (r) => { r.claims.push({ cid: 'plain-again', state: 'done', outs: [], filed: true }); }, true);
      const notes2 = JSON.parse(H.storage.getItem('foxy.cashu.log') || '[]').filter((e) => e && e.qrHeldDropped);
      ok(notes.length === 24 && notes2.length === 24 && notes.every((e) => e.writtenOff && e.state === 'failed' && e.memo === 'Written off' && Number(e.sats || e.amount) === 2),
        'P7b each holding claim let go past the limit goes into history as written off (2 each), once', notes.length + ' ' + notes2.length + ' ' + JSON.stringify(notes[0]));
      ok(held.length === 16 && held[15].cid === 'held39' && settledN <= 48, 'P7 a mint that never proves cannot grow the store: the newest 16 holding claims kept beside the newest 32 settled', held.length + ' ' + (held[15] && held[15].cid) + ' ' + settledN);
      // P8 (R7): a till claim of an older build (tillOuts, not mixed, outputs not marked the till's) is done once its outputs are filed
      const old = { cid: 'old', state: 'swapped', tillOuts: true, filed: true, outs: [{ amount: 2, filed: true }, { amount: 4, filed: true }] };
      Q.claimSettle(old);
      ok(old.state === 'done', 'P8 a till claim of an older build (not mixed) is settled once filed', old.state);
      // P9 (R6): a convert the mint never proves is asked again at once, then after a minute doubling, at most a day apart
      const now = Date.now();
      const due = [{ tries: 0 }, { tries: 1, tried: now }, { tries: 2, tried: now }, { tries: 2, tried: now - 61000 }, { tries: 5, tried: now - 7 * 60000 }, { tries: 5, tried: now - 9 * 60000 }, { tries: 40, tried: now - 23 * 3600000 }, { tries: 40, tried: now - 25 * 3600000 }].map((cv) => Q.convertDue(cv));
      ok(JSON.stringify(due) === JSON.stringify([true, true, false, true, false, true, false, true]), 'P9 a convert asked again: at once, then a minute doubling, at most a day apart', JSON.stringify(due));
    }
  }

  /* ---- fee (LOW) ---- */
  if (only === 'all' || only === 'fee') {
    const H = await phoneWithCard();
    const Q = H.W._qr();
    const K1 = '01' + 'aa'.repeat(32), K2 = '01' + 'bb'.repeat(32);
    const keys = {}; for (let a = 1; a <= 8192; a *= 2) keys[a] = '02' + crypto.randomBytes(32).toString('hex');
    H.W._qrMintKeys = { [K1]: { unit: 'sat', ppk: 100, keys, active: false }, [K2]: { unit: 'sat', ppk: 0, keys } };
    const plan = Q.plan({ info: { empty: 120, loadsLeft: 300 }, record: { limit: 0, unit: 'sat' } },
      { deposits: { x: { E: 'x', L: (today() + 15) * DAY, unit: 'sat', pieces: Array.from({ length: 16 }, (_, j) => ({ Y: 'y' + j, a: 2, id: K1, state: 'UNSPENT' })) } }, claims: [] });
    ok(plan && plan.fee === 2 && plan.keyset === K2, 'L1 a claim’s fee is its inputs’ keysets’ (16 × 100 ppk: 2), not the outputs’', JSON.stringify(plan && { fee: plan.fee, ks: plan.keyset.slice(0, 6) }));
    /* L8 (review 3 M2): the limit on one payment where the card said it in this tap (`card.info.tapLimit`: a card with no owner says it to
     * the PIN in a held tap, APDU.md READ byte 30): the till's share is planned within it, so the card has no cause to refuse it */
    const dep8 = { deposits: { x: { E: 'x', L: (today() + 15) * DAY, unit: 'sat', pieces: [64, 32].map((a, j) => ({ Y: 'z' + j, a, id: K2, state: 'UNSPENT' })) } }, claims: [] };
    const share = (tap) => {
      const p = Q.plan({ info: { empty: 120, loadsLeft: 300, tapLimit: tap }, record: { limit: 0, unit: 'sat' } }, dep8, { offline: true, till: true });
      return p ? (p.tillOutputs || []).reduce((n, a) => n + a, 0) : -1;
    };
    const s0 = share(0), s4 = share(4);
    ok(s0 > 4 && s4 > 0 && s4 <= 4, 'L8 the till\u2019s share planned within the limit on one payment the card said (4); with none said, larger', JSON.stringify({ s0, s4 }));
    H.W._qrMintKeys = null;
  }

  /* ---- mint (outside review of Build 31, H8): the card's mint's keysets, never the connected wallet's ---- */
  if (only === 'all' || only === 'mint') {
    const rel = relays(2);
    const H = await funded({ phone: qrPhone(undefined, rel), second: true }, 20000);
    H.mintUrl = MINT;
    H.storage.setItem('foxy.flashcard.header', JSON.stringify({ hex: mineHeader(Math.floor(Date.now() / 1000) - 600, CHEAP), at: Date.now(), height: 800000 }));
    H.W._cardProofMs = 0; H.W._qrNoGaps = true;
    const card = await ownedCard(H);
    const K = kit(H.window);
    await tap(H, card);
    const dep = await K.deposit(H, card.qrKeys(), [256, 32, 8, 4]);
    rel.events.push(...dep.events);
    // the owner's phone moved to its other mint (it holds money at two), then looks
    await H.W.connect('https://n.test', null, null, { remember: true });
    const w1 = await H.W.cardQrLook(card.key, { mint: MINT });
    const row1 = H.W._qr().row(card.key);
    ok(w1.verified.sat === 300 && Object.keys(row1.deposits).length === 1,
      'X1  a deposit looked at while the phone is at another mint is read with the card’s mint’s keysets: 300 found', JSON.stringify({ verified: w1.verified, deposits: Object.keys(row1.deposits).length }));
    // the card's mint not reachable for its keysets: the note is left for a later look, never marked seen
    const rel2 = relays(2);
    const P = await funded({ phone: qrPhone(undefined, rel2), second: true }, 20000);
    P.mintUrl = MINT;
    P.storage.setItem('foxy.flashcard.header', JSON.stringify({ hex: mineHeader(Math.floor(Date.now() / 1000) - 600, CHEAP), at: Date.now(), height: 800000 }));
    P.W._cardProofMs = 0; P.W._qrNoGaps = true;
    const card2 = await ownedCard(P);
    const K2 = kit(P.window);
    await tap(P, card2);
    const dep2 = await K2.deposit(P, card2.qrKeys(), [64, 16]);
    rel2.events.push(...dep2.events);
    await P.W.connect('https://n.test', null, null, { remember: true });
    const orig = P.mint.handle.bind(P.mint);
    P.mint.handle = (m) => (/\/v1\/(keysets|keys|info)/.test(String(m.url || '')) ? '503\n{"detail":"test: down"}' : orig(m));
    const seen0 = (P.W._qr().row(card2.key).seen || []).length;
    const w2 = await P.W.cardQrLook(card2.key, { mint: MINT });
    const seenAdded = (P.W._qr().row(card2.key).seen || []).length - seen0;
    ok(seenAdded === 0 && w2.may === true, 'X2  the card’s mint’s keysets not to be had: nothing marked seen, and the money “may be waiting”', JSON.stringify({ seenAdded, may: w2.may }));
    P.mint.handle = orig;
    const w3 = await P.W.cardQrLook(card2.key, { mint: MINT });
    ok(w3.verified.sat === 80, 'X3  and the next look, the mint back, finds it: 80', JSON.stringify(w3.verified));
  }

  /* ---- keysets (review of b32/ext-qrnotes M1, M2, L2): a keyset the card's mint's wallet here does not list, or lists with no keys, is
   * asked of the mint once (/v1/keys/{id}) before the note is judged; a keyset the mint will not give is junk after that answer; and the
   * wallet's load for another mint waits for a card held part way through, never asking the mint while it is held ---- */
  if (only === 'all' || only === 'keysets') {
    const mintPhone = async (mo) => {
      const rel = relays(2);
      const P = await funded(Object.assign({ phone: qrPhone(undefined, rel), second: true }, mo || {}), 20000);
      P.mintUrl = MINT;
      P.storage.setItem('foxy.flashcard.header', JSON.stringify({ hex: mineHeader(Math.floor(Date.now() / 1000) - 600, CHEAP), at: Date.now(), height: 800000 }));
      P.W._cardProofMs = 0; P.W._qrNoGaps = true;
      const c = await ownedCard(P);
      await tap(P, c);
      return { P, c, rel, K: kit(P.window) };
    };
    const body = (t) => JSON.parse(String(t).slice(String(t).indexOf('\n') + 1));
    const path = (m) => { try { return new URL(String(m.url || '')).pathname; } catch (e) { return ''; } };
    /* (the mint as the wallet first saw it: `hideAll` leaves the sat keyset out of the wallet's first /v1/keysets and /v1/keys, a keyset made
     * after the wallet loaded (the mint lists it from then on); `noKeys` lists it, inactive, with no keys in /v1/keys, a retired keyset;
     * `refuse` answers /v1/keys/{id} unknown) */
    const shape = (P, o) => {
      const orig = P.mint.handle.bind(P.mint);
      let ksId = '';
      const firsts = {};
      let lists = 0;
      P.mint.handle = (m) => {
        const pth = path(m);
        const got = orig(m);
        if (!/^https:\/\/m\.test/.test(String(m.url || ''))) return got;
        // (`noList`: the mint's list answered once, the wallet's load, then 429 for every later one, the look's own ask)
        if (pth === '/v1/keysets' && o.noList && ++lists > 1) return '429\n' + JSON.stringify({ detail: 'too many requests' });
        // (`bare`: /v1/keys/{id} answered by something that is not the mint's word, a proxy's 404 page)
        if (/^\/v1\/keys\//.test(pth) && o.bare) return o.bare + '\n<html>Not Found</html>';
        // (`wrongKeys`: /v1/keys/{id} with two of its keys swapped: valid points that do not make the id)
        if (/^\/v1\/keys\//.test(pth) && o.wrongKeys) {
          const j = body(got);
          (j.keysets || []).forEach((k) => { if (k.keys && k.keys['1'] && k.keys['2']) { const x = k.keys['1']; k.keys['1'] = k.keys['2']; k.keys['2'] = x; } });
          return '200\n' + JSON.stringify(j);
        }
        if (pth === '/v1/keysets' || pth === '/v1/keys') {
          const first = !firsts[pth];
          firsts[pth] = true;
          const j = body(got);
          const sat = (j.keysets || []).filter((k) => (k.unit || 'sat') === 'sat');
          if (sat[0]) ksId = sat[0].id;
          if (o.hideAll && !first) return got;
          if (o.hideAll) j.keysets = (j.keysets || []).filter((k) => (k.unit || 'sat') !== 'sat');
          else if (o.noKeys && pth === '/v1/keys') j.keysets = (j.keysets || []).filter((k) => (k.unit || 'sat') !== 'sat');
          else if (o.noKeys) j.keysets = (j.keysets || []).map((k) => ((k.unit || 'sat') === 'sat' ? Object.assign({}, k, { active: false }) : k));
          return '200\n' + JSON.stringify(j);
        }
        if (/^\/v1\/keys\//.test(pth) && o.refuse) return '400\n' + JSON.stringify({ detail: 'keyset not found', code: 12001 });
        if (/^\/v1\/keys\//.test(pth) && o.busy) return '429\n' + JSON.stringify({ detail: 'too many requests' });
        return got;
      };
      return () => ksId;
    };
    const run = async (o) => {
      const { P, c, rel, K } = await mintPhone(o.mint);
      const nowS = Math.floor(Date.now() / 1000);
      const dep = await K.deposit(P, c.qrKeys(), [64, 16], o.flood ? { at: nowS - 3600 } : undefined);
      rel.events.push(...dep.events);
      // (`flood`: notes naming made-up keyset ids, newer than the deposit, so read first; anyone with the printed code can post them)
      for (let i = 0; i < (o.flood || 0); i++) {
        const CT = P.window.CashuTS, V = c.qrKeys().V, day = today();
        const sha = (...b) => crypto.createHash('sha256').update(Buffer.concat(b.map((x) => (typeof x === 'string' ? Buffer.from(x, 'utf8') : Buffer.from(x))))).digest();
        const e = K.scalar(crypto.randomBytes(32)), E = K.c33(K.mulG(e));
        const s = sha('CashuCard/qr-note', Buffer.from(K.x(CT.pointFromHex('02' + V).multiply(e)), 'hex'));
        const plain = JSON.stringify({ k: 'p', mint: MINT, unit: 'sat', L: (day + 15) * DAY, R: dep.R, proofs: [{ j: 0, id: '00' + crypto.randomBytes(7).toString('hex'), a: 1, C: dep.pieces[0].C, e: dep.pieces[0].e, s: dep.pieces[0].s }] });
        rel.events.push(K.wrap(V, day, K.seal(sha('CashuCard/qr-enc', s), E, day, plain), { bits: 0, at: nowS - i }));
      }
      if (o.flood) P.W._qrPowBits = 0;
      await P.W.connect('https://n.test', null, null, { remember: true });
      shape(P, o);
      const seen0 = P.W._qr().row(c.key).seen.length;
      const asks0 = rel.asks.length, t0 = Date.now();
      const w1 = await P.W.cardQrLook(c.key, { mint: MINT });
      const ms = Date.now() - t0, relayAsks = rel.asks.length - asks0;
      const row = P.W._qr().row(c.key);
      return { w1, seenAdded: row.seen.length - seen0, deposits: Object.keys(row.deposits).length, asked: P.circuits.filter((x) => /^\/v1\/keys\//.test(x.path)).length, relayAsks, ms };
    };
    const r1 = await run({ hideAll: true });
    ok(r1.w1.verified.sat === 80 && r1.deposits === 1 && r1.asked >= 1, 'K1  (M1) a keyset the wallet here does not list: asked of the mint by its id, and the deposit found in the same look: 80', JSON.stringify(r1));
    const r2 = await run({ noKeys: true });
    ok(r2.w1.verified.sat === 80 && r2.deposits === 1, 'K2  (M2) a retired keyset (listed, no keys): its keys asked of the mint, and the deposit found: 80', JSON.stringify(r2));
    const r5 = await run({ hideAll: true, flood: 40 });
    /* K7 (the keeper's speed): the notes held back for their keyset filed again from memory once the mint is asked, never the boxes read
     * again: a look with one made-up note asks the relays as often as one with none */
    const r70 = await run({ hideAll: true, flood: 0 }), r71 = await run({ hideAll: true, flood: 1 });
    console.log('      relay requests a look (time): 0 made-up notes ' + r70.relayAsks + ' (' + r70.ms + ' ms), 1: ' + r71.relayAsks + ' (' + r71.ms + ' ms), 40: ' + r5.relayAsks + ' (' + r5.ms + ' ms)');
    ok(r71.relayAsks === r70.relayAsks && r5.relayAsks === r70.relayAsks && r70.w1.verified.sat === 80 && r71.w1.verified.sat === 80,
      'K7  one made-up note, or forty, cost the look no more relay requests than none, and the deposit is found', JSON.stringify({ n0: r70.relayAsks, n1: r71.relayAsks, n40: r5.relayAsks }));
    ok(r5.w1.verified.sat === 80 && r5.deposits === 1, 'K5  (N1) 40 notes naming made-up keyset ids ahead of it: one look settles them by the mint’s list and finds the deposit: 80', JSON.stringify(r5));
    const r6 = await run({ noKeys: true, busy: true });
    ok(r6.seenAdded === 0 && r6.w1.may === true && r6.deposits === 0, 'K6  (low) a mint that answers 429 for the keyset: not taken as “unknown”, the note held back, unseen', JSON.stringify(r6));
    /* K8: the mint's list kept from a look a moment ago, made before a new keyset: asked again before an id it does not name is called unknown */
    {
      const { P, c, rel, K } = await mintPhone();
      await P.W.connect('https://n.test', null, null, { remember: true });
      const orig = P.mint.handle.bind(P.mint);
      let lists = 0;
      P.mint.handle = (m) => {
        const pth = path(m), got = orig(m);
        if (!/^https:\/\/m\.test/.test(String(m.url || '')) || (pth !== '/v1/keysets' && pth !== '/v1/keys')) return got;
        if (pth === '/v1/keysets') lists += 1;
        // (the sat keyset unknown to the wallet's load and to the first list a look asks: made just after)
        if (pth === '/v1/keys' || lists <= 2) { const j = body(got); j.keysets = (j.keysets || []).filter((k) => (k.unit || 'sat') !== 'sat'); return '200\n' + JSON.stringify(j); }
        return got;
      };
      // a look that keeps the list: one note naming a made-up keyset
      const CT = P.window.CashuTS, V = c.qrKeys().V, day = today();
      const sha = (...b) => crypto.createHash('sha256').update(Buffer.concat(b.map((x) => (typeof x === 'string' ? Buffer.from(x, 'utf8') : Buffer.from(x))))).digest();
      const e = K.scalar(crypto.randomBytes(32)), E = K.c33(K.mulG(e));
      const sk = sha('CashuCard/qr-note', Buffer.from(K.x(CT.pointFromHex('02' + V).multiply(e)), 'hex'));
      const G = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
      rel.events.push(K.wrap(V, day, K.seal(sha('CashuCard/qr-enc', sk), E, day, JSON.stringify({ k: 'p', mint: MINT, unit: 'sat', L: (day + 15) * DAY, R: G, proofs: [{ j: 0, id: '00' + crypto.randomBytes(7).toString('hex'), a: 1, C: G, e: '11'.repeat(32), s: '22'.repeat(32) }] })), { bits: 0 }));
      P.W._qrPowBits = 0;
      await P.W.cardQrLook(c.key, { mint: MINT });
      const listed1 = lists;
      // then a deposit in the new keyset, looked at within the minute
      P.mint.handle = (m) => orig(m);
      const dep = await K.deposit(P, c.qrKeys(), [64, 16]);
      P.mint.handle = (m) => {
        const pth = path(m), got = orig(m);
        if (/^https:\/\/m\.test/.test(String(m.url || '')) && pth === '/v1/keysets') lists += 1;
        return got;
      };
      rel.events.push(...dep.events);
      const w8 = await P.W.cardQrLook(c.key, { mint: MINT });
      ok(w8.verified.sat === 80 && lists > listed1, 'K8  a kept list that does not name the deposit’s keyset is asked for again before calling it unknown: 80 found', JSON.stringify({ verified: w8.verified, lists, listed1 }));
    }
    /* K9-K10 (outside review of Build 32, M4, F5): /v1/keys/{id} answered 404 or 400 with no mint error code (a proxy, a page) is no answer:
     * the note held back, unseen, never junk; keys that do not make their NUT-02 id are junk where the mint's list came */
    const r9 = await run({ noKeys: true, bare: '404' }), r9b = await run({ noKeys: true, bare: '400' });
    ok([r9, r9b].every((r) => r.seenAdded === 0 && r.w1.may === true && r.deposits === 0), 'K9  a bare 404 or 400 for the keyset (no mint error code): not “unknown”, the note held back, unseen', JSON.stringify({ r9, r9b }));
    const r10 = await run({ noKeys: true, wrongKeys: true });
    ok(r10.seenAdded >= 1 && r10.deposits === 0 && r10.w1.verified.sat === 0, 'K10 keys that do not make the keyset’s NUT-02 id: not used, the note junk', JSON.stringify(r10));
    /* K11-K13 (review of b32/ext2-qrnotes F1): a mint of NUT-02's second kind (01 ids) whose retired keyset charges a fee, so its id is made with
     * its fee: found with the mint's list; found with no list (the fee from /v1/keys/{id}); with neither, held back and found at a later look */
    const v2 = { versionByte: 1, feePpk: 100, mintOpts: { v2FeeInId: true } };
    const r11 = await run({ noKeys: true, mint: v2 });
    ok(r11.w1.verified.sat === 80 && r11.deposits === 1, 'K11 a v2 keyset with a fee, retired, its list there: found, 80', JSON.stringify(r11));
    const r12 = await run({ noKeys: true, noList: true, mint: v2 });
    ok(r12.w1.verified.sat === 80 && r12.deposits === 1, 'K12 the same with the mint’s list refused (429): its fee taken from its keys’ answer, found, 80', JSON.stringify(r12));
    {
      const { P, c, rel, K } = await mintPhone({ versionByte: 1, feePpk: 100, mintOpts: { v2FeeInId: true, noFeeInKeys: true } });
      const dep = await K.deposit(P, c.qrKeys(), [64, 16]);
      rel.events.push(...dep.events);
      await P.W.connect('https://n.test', null, null, { remember: true });
      const base = P.mint.handle;
      shape(P, { noKeys: true, noList: true });
      const seen0 = P.W._qr().row(c.key).seen.length;
      const w1 = await P.W.cardQrLook(c.key, { mint: MINT });
      const held = { seenAdded: P.W._qr().row(c.key).seen.length - seen0, deposits: Object.keys(P.W._qr().row(c.key).deposits).length, may: w1.may };
      P.mint.handle = base;
      shape(P, { noKeys: true });
      const w2 = await P.W.cardQrLook(c.key, { mint: MINT });
      ok(held.seenAdded === 0 && held.deposits === 0 && held.may === true && w2.verified.sat === 80,
        'K13 no list and no fee in the keys’ answer: the id not judged on a fee this phone lacks, the note held back; found at the next look, 80', JSON.stringify({ held, verified: w2.verified }));
    }
    const r3 = await run({ noKeys: true, refuse: true });
    ok(r3.seenAdded >= 1 && r3.w1.may === false && r3.deposits === 0, 'K3  (M2) a keyset the mint will not give: junk after that answer, marked seen, nothing “may be waiting”', JSON.stringify(r3));
    // L2: the wallet for the card's mint, its load begun as a card is taken (a look started just before a tap): no mint request while held
    {
      const { P, c, rel, K } = await mintPhone();
      const dep = await K.deposit(P, c.qrKeys(), [32]);
      rel.events.push(...dep.events);
      await P.W.connect('https://n.test', null, null, { remember: true });
      P.heldMint.length = 0;
      const send0 = c.send.bind(c);
      c.send = (a) => wait(20).then(() => send0(a));
      c.tap();
      const look = P.W.cardQrLook(c.key, { mint: MINT });
      const read = P.W.cardLook(c, {});
      await read.then(null, () => null);
      c.send = send0;
      const w = await look;
      /* (the read's own ask of its mint's keysets at another mint, /v1/keysets, is the read's and not this check's: the load asks /v1/info
       * and /v1/keys as well, all at once) */
      const loadHeld = P.heldMint.filter((x) => x === '/v1/info' || x === '/v1/keys');
      ok(loadHeld.length === 0 && w.verified.sat === 32, 'K4  (L2) the card’s mint’s wallet, loading as a card is taken: no mint request while it is held, and the look ends: 32',
        JSON.stringify({ held: P.heldMint, loadHeld, verified: w.verified }));
    }
  }

  /* ---- quotes2 (outside review of Build 31, H2 and L2): 32 unpaid quotes never hide a paid one; issued or expired quotes let go ---- */
  if (only === 'all' || only === 'quotes2') {
    const rel = relays(2);
    const H = await phoneWithCard({ relays: rel });
    const card = await ownedCard(H);
    const K = kit(H.window);
    H.W._qrPowBits = 0;
    await tap(H, card);
    const V = card.qrKeys().V;
    const origHandle = H.mint.handle.bind(H.mint);
    const said = new Map();
    H.mint.handle = function (msg) {
      if (msg && msg.action === 'mintRequest' && msg.method === 'GET') {
        const m = /\/v1\/mint\/quote\/bolt11\/([^/?]+)/.exec(msg.url || '');
        if (m && said.has(m[1])) return '200\n' + JSON.stringify(Object.assign({ quote: m[1], amount: 100, pubkey: '02' + '11'.repeat(32) }, said.get(m[1])));
      }
      return origHandle(msg);
    };
    const qNote = (id) => {
      const CT = H.window.CashuTS;
      const sha = (...b) => crypto.createHash('sha256').update(Buffer.concat(b.map((x) => (typeof x === 'string' ? Buffer.from(x, 'utf8') : Buffer.from(x))))).digest();
      const day = today();
      const e = K.scalar(crypto.randomBytes(32));
      const E = K.c33(K.mulG(e));
      const s = sha('CashuCard/qr-note', Buffer.from(K.x(CT.pointFromHex('02' + V).multiply(e)), 'hex'));
      const plain = JSON.stringify({ k: 'q', mint: MINT, unit: 'sat', L: (day + 15) * DAY, quote: id, amount: 100 });
      return K.wrap(V, day, K.seal(sha('CashuCard/qr-enc', s), E, day, plain), { bits: 0 });
    };
    // 32 free quotes the mint says are UNPAID
    for (let i = 0; i < 32; i++) { const id = 'unpaid' + String(i).padStart(2, '0'); said.set(id, { state: 'UNPAID' }); rel.events.push(qNote(id)); }
    await H.W.cardQrLook(card.key, { mint: MINT });
    // a real Lightning deposit, paid, its Q note posted
    const legit = await K.quoteDeposit(H, card.qrKeys(), 1000, { unit: 'sat' });
    rel.events.push(legit.events[0]);
    const w2 = await H.W.cardQrLook(card.key, { mint: MINT });
    const row2 = H.W._qr().row(card.key);
    ok(!!row2.quotes[legit.quote] && w2.may === true && Object.keys(row2.quotes).length <= 32,
      'Q1  32 unpaid quotes kept: a paid Lightning deposit that comes after is kept (an unpaid one goes), and the money “may be waiting”',
      JSON.stringify({ kept: !!row2.quotes[legit.quote], may: w2.may, n: Object.keys(row2.quotes).length }));
    // 32 quotes the mint has said nothing of yet: the new note is not let go and not marked seen
    const rel3 = relays(2);
    const P = await phoneWithCard({ relays: rel3 });
    const c3 = await ownedCard(P);
    const K3 = kit(P.window);
    P.W._qrPowBits = 0;
    await tap(P, c3);
    const quiet = P.mint.handle.bind(P.mint);
    P.mint.handle = (m) => (/\/v1\/mint\/quote\/bolt11\/q3-/.test(String(m.url || '')) ? '503\n{"detail":"test: down"}' : quiet(m));
    const V3 = c3.qrKeys().V;
    const q3 = (id) => {
      const CT = P.window.CashuTS;
      const sha = (...b) => crypto.createHash('sha256').update(Buffer.concat(b.map((x) => (typeof x === 'string' ? Buffer.from(x, 'utf8') : Buffer.from(x))))).digest();
      const day = today(); const e = K3.scalar(crypto.randomBytes(32)); const E = K3.c33(K3.mulG(e));
      const s = sha('CashuCard/qr-note', Buffer.from(K3.x(CT.pointFromHex('02' + V3).multiply(e)), 'hex'));
      return K3.wrap(V3, day, K3.seal(sha('CashuCard/qr-enc', s), E, day, JSON.stringify({ k: 'q', mint: MINT, unit: 'sat', L: (day + 15) * DAY, quote: id, amount: 100 })), { bits: 0 });
    };
    for (let i = 0; i < 32; i++) rel3.events.push(q3('q3-' + i));
    await P.W.cardQrLook(c3.key, { mint: MINT });
    const legit3 = await K3.quoteDeposit(P, c3.qrKeys(), 500, { unit: 'sat' });
    rel3.events.push(legit3.events[0]);
    const seen0 = P.W._qr().row(c3.key).seen.length;
    await P.W.cardQrLook(c3.key, { mint: MINT });
    const row3 = P.W._qr().row(c3.key);
    ok(!row3.quotes[legit3.quote] && row3.seen.length === seen0 && Object.keys(row3.quotes).length === 32,
      'Q2  32 quotes the mint has said nothing of: the new note waits (not marked seen), none let go', JSON.stringify({ seenAdded: row3.seen.length - seen0, n: Object.keys(row3.quotes).length }));
    // the mint answers again: the 32 are UNPAID, and the next look keeps the paid one
    P.mint.handle = (m) => {
      const q = /\/v1\/mint\/quote\/bolt11\/(q3-[^/?]+)/.exec(String(m.url || ''));
      return q ? '200\n' + JSON.stringify({ quote: q[1], state: 'UNPAID', amount: 100, pubkey: '02' + '11'.repeat(32) }) : quiet(m);
    };
    await P.W.cardQrLook(c3.key, { mint: MINT });
    const w3 = await P.W.cardQrLook(c3.key, { mint: MINT });
    ok(!!P.W._qr().row(c3.key).quotes[legit3.quote] && w3.may === true, 'Q3  and a later look keeps the paid one', JSON.stringify({ kept: !!P.W._qr().row(c3.key).quotes[legit3.quote], may: w3.may }));
    // issued and expired quotes let go, remembered by hash, their notes not filed again (two the row still keeps: which unpaid one went for
    // the paid one, Q1, depends on the order the notes were seen)
    const [qIss, qExp] = Object.keys(H.W._qr().row(card.key).quotes).filter((q) => /^unpaid/.test(q) && q !== 'unpaid05').sort();
    said.set(qIss, { state: 'ISSUED' }); said.set(qExp, { state: 'EXPIRED' });
    await H.W.cardQrLook(card.key, { mint: MINT });
    const row4 = H.W._qr().row(card.key);
    // (the wallet's `qrSeenHash`: the first ten hex of SHA-256 of the id)
    const Q = { seenHash: (id) => crypto.createHash('sha256').update(Buffer.from(String(id), 'utf8')).digest('hex').slice(0, 10) };
    ok(!!qIss && !!qExp && !row4.quotes[qIss] && !row4.quotes[qExp] && row4.junk.indexOf(Q.seenHash(qIss)) >= 0 && row4.junk.indexOf(Q.seenHash(qExp)) >= 0,
      'Q4  a quote the mint says is ISSUED or EXPIRED is let go, and remembered as its hash', JSON.stringify({ qIss, qExp, issued: !!row4.quotes[qIss], expired: !!row4.quotes[qExp] }));
    // L2: a PAID quote whose key is not the card's: junk, and remembered by its hash as every other check compares
    said.set('unpaid05', { state: 'PAID' });
    await H.W.cardQrLook(card.key, { mint: MINT });
    await tap(H, card);
    const row5 = H.W._qr().row(card.key);
    ok(row5.junk.indexOf(Q.seenHash('unpaid05')) >= 0 && row5.junk.indexOf('unpaid05') < 0,
      'Q5  (L2) a paid quote that is not the card’s is junk under its hash, not its raw id', JSON.stringify({ hashed: row5.junk.indexOf(Q.seenHash('unpaid05')) >= 0, raw: row5.junk.indexOf('unpaid05') >= 0 }));
    H.mint.handle = origHandle;
  }

  /* ---- tidy (outside review of Build 31, H10): spent deposits let go and the rest bounded; a give-away lets the last holder's L notes go
   * and keeps a signed convert; bodies let go from memory are let go from its count ---- */
  if (only === 'all' || only === 'tidy') {
    const rel = relays(2);
    const H = await phoneWithCard({ relays: rel });
    const card = await ownedCard(H);
    const K = kit(H.window);
    const Q = H.W._qr();
    await tap(H, card);
    const dep = await K.deposit(H, card.qrKeys(), [64, 8]);
    rel.events.push(...dep.events);
    await H.W.cardQrLook(card.key, { mint: MINT });
    const E = Object.keys(Q.row(card.key).deposits)[0];
    ok(!!E, 'T0  a deposit filed');
    Q.edit(card.key, (r) => { r.deposits[E].pieces.forEach((p, i) => { p.state = i ? 'UNSPENT' : 'SPENT'; }); });
    ok(!!Q.row(card.key).deposits[E], 'T1  a deposit with a piece not spent is kept');
    Q.edit(card.key, (r) => { r.deposits[E].pieces.forEach((p) => { p.state = 'SPENT'; }); });
    ok(!Q.row(card.key).deposits[E], 'T2  a deposit whose every piece is spent, named by no claim, is let go');
    // at the most deposits kept: a new one waits, not marked seen
    Q.edit(card.key, (r) => { for (let i = 0; i < 256; i++) r.deposits['x' + i] = { E: 'x' + i, L: 1, unit: 'sat', pieces: [{ Y: 'y' + i, a: 1, state: 'UNSPENT' }] }; });
    const dep2 = await K.deposit(H, card.qrKeys(), [16]);
    rel.events.push(...dep2.events);
    const seen0 = Q.row(card.key).seen.length;
    await H.W.cardQrLook(card.key, { mint: MINT });
    const row3 = Q.row(card.key);
    ok(Object.keys(row3.deposits).length === 256 && !row3.deposits[dep2.E] && row3.seen.length === seen0,
      'T3  at 256 deposits a new one waits for a later look, not marked seen, none let go for it', JSON.stringify({ n: Object.keys(row3.deposits).length, seenAdded: row3.seen.length - seen0 }));
    Q.edit(card.key, (r) => { for (let i = 0; i < 256; i++) delete r.deposits['x' + i]; });
    const w4 = await H.W.cardQrLook(card.key, { mint: MINT });
    ok(!!Q.row(card.key).deposits[dep2.E] && w4.verified.sat === 16, 'T4  and the next look, with room, files it: 16', JSON.stringify(w4.verified));
    // a give-away: the L notes' entries, hashes and mailbox ids go; a signed convert stays
    Q.edit(card.key, (r) => { r.loads = { L1: { E: 'L1', unit: 'sat', pieces: [], filed: true } }; r.ly = ['abcd']; r.mbJunk = ['mbx']; r.converts = [{ quote: 'q1', E: 'e1', state: 'signed', outs: [] }]; });
    await H.W.cardQrGivenAway(card.key);
    const row5 = Q.row(card.key);
    ok(!Object.keys(row5.loads).length && !row5.ly.length && !(row5.mbJunk || []).length && row5.converts.length === 1 && row5.converts[0].state === 'signed',
      'T5  a give-away lets the last holder’s L notes, their hashes and mailbox ids go, and keeps a convert the card signed', JSON.stringify({ loads: Object.keys(row5.loads).length, ly: row5.ly.length, mbJunk: (row5.mbJunk || []).length, converts: row5.converts.length }));
    // a till's bodies in memory: those the queue's bound lets go are let go, and a give-away gives their bytes back
    const T = await phoneWithCard({ relays: rel, words: OTHER_WORDS });
    T.W._qrPowBits = 0; T.W._qrQueueMost = 2;
    const card2 = await ownedCard(H);
    const QT = T.W._qr();
    await tap(T, card2);
    for (let i = 0; i < 10; i++) rel.events.push(K.junk(card2.qrKeys().V, today(), { bits: 0 }));
    await T.W.cardQrLook(card2.key, { mint: MINT, kind: 'till' });
    const per = 200 + 54;
    const held = QT.memHeld ? QT.memHeld() : -1, counted = QT.memBytes ? QT.memBytes() : -1;
    ok(held > 0 && held <= 2 * per + 64 && counted === held, 'T6  a till holds the bodies of the E’s its queue keeps alone (2 of 10), counted as held', JSON.stringify({ held, counted, queue: QT.row(card2.key).queue.length }));
    await T.W.cardQrGivenAway(card2.key);
    const after = QT.memBytes ? QT.memBytes() : -1;
    ok(after === 0, 'T7  a give-away lets them go, and the count with them', String(after));
  }

  /* ---- retired (outside review of Build 32, M4) ---- */
  if (only === 'all' || only === 'retired') {
    const rel = relays(2);
    const P = await funded({ phone: qrPhone(undefined, rel), feePpk: 1000 }, 20000);
    P.mintUrl = MINT;
    P.storage.setItem('foxy.flashcard.header', JSON.stringify({ hex: mineHeader(Math.floor(Date.now() / 1000) - 600, CHEAP), at: Date.now(), height: 800000 }));
    P.W._cardProofMs = 0; P.W._qrNoGaps = true; P.W._onCardQrWaiting = () => {};
    const card = await ownedCard(P);
    await tap(P, card);
    const dep = await kit(P.window).deposit(P, card.qrKeys(), [64, 16]);
    rel.events.push(...dep.events);
    const orig = P.mint.handle.bind(P.mint);
    const swaps = [];
    P.mint.handle = (m) => {
      const pth = new URL(String(m.url)).pathname;
      const got = orig(m);
      if (pth === '/v1/swap') {
        const b = JSON.parse(m.body || '{}');
        const ins = (b.inputs || []).reduce((n, x) => n + x.amount, 0), outs = (b.outputs || []).reduce((n, x) => n + x.amount, 0);
        swaps.push({ ins, outs, ok: /^200/.test(String(got)) });
      }
      return got;
    };
    const depKs = P.mint.keysetId();
    P.mint.rotate();
    const mk = (storage, phone) => {
      const K = page({ storage, phone: phone || qrPhone(OTHER_WORDS, rel), words: OTHER_WORDS, second: true, sharedMint: P.mint });
      K.W._cardProofMs = 0; K.W._qrNoGaps = true; K.W._onCardQrWaiting = () => {};
      K.storage.setItem('foxy.flashcard.header', P.storage.getItem('foxy.flashcard.header'));
      return K;
    };
    let T = mk(null);
    await T.W.connect('https://n.test', null, null, { remember: true });
    const opts = { pin: '1234', only: card.key };
    card.tap(); await T.W.cardQrSearch(card, opts).catch(() => null);
    await T.W.cardQrLook(card.key, { mint: MINT, kind: 'till' });
    card.tap(); await T.W.cardQrAdd(card, opts).catch(() => null);
    await settle(T);
    await T.W.cardQrLook(card.key, { mint: MINT, kind: 'till' });
    const filed = Object.values(T.W._qr().row(card.key).deposits).map((d) => d.pieces.map((x) => [x.id, x.a, x.ppk]));
    // launched again: the same store and keychain, nothing in memory (the retired keyset's fee no longer in `qrKeysExtra`)
    T = mk(T.storage, T.phone);
    await T.W.connect('https://n.test', null, null, { remember: true }).catch(() => null);
    swaps.length = 0;
    const bal0 = card.balance();
    // (the PIN typed again on the new page: a PIN held by the page before the relaunch is not this page's, FOXY_HELD_PIN=1)
    const again = { pin: '1234', only: card.key };
    for (let k = 0; k < 3 && card.balance() === bal0; k++) {
      card.tap(); await T.W.cardQrSearch(card, again).catch(() => null);
      await T.W.cardQrLook(card.key, { mint: MINT, kind: 'till' });
      card.tap(); await T.W.cardQrAdd(card, again).catch(() => null);
      await settle(T);
      card.tap(); await T.W.cardQrLoadFast(card, again).catch(() => null);
      await settle(T);
    }
    const states = Object.values(T.W._qr().row(card.key).deposits).map((d) => d.pieces.map((x) => x.state));
    const keysAsked = T.circuits.filter((x) => /^\/v1\/keys\//.test(x.path)).length;
    ok(filed.length === 1 && filed[0].every((x) => x[0] === depKs && x[2] === 1000), 'M4a a deposit in a keyset retired since keeps its fee with its pieces when filed', JSON.stringify({ filed, depKs }));
    ok(swaps.length === 1 && swaps.every((x) => x.ins - x.outs === 2 && x.ok) && card.balance() - bal0 === 78 && states.every((d) => d.every((x) => x === 'SPENT')) && keysAsked === 0,
      'M4b after a relaunch it is swapped with its fee (80 in, 78 out), once, the card gets 78, and the keyset is not asked again', JSON.stringify({ swaps, added: card.balance() - bal0, states, keysAsked }));
  }

  /* ---- restore (outside review of Build 32, H6) ---- */
  if (only === 'all' || only === 'restore') {
    const run = async (mode) => {
      const rel = relays(2);
      const H = await phoneWithCard({ relays: rel });
      const card = await ownedCard(H);
      const T = await phoneWithCard({ relays: rel, words: OTHER_WORDS });
      const d = await kit(H.window).deposit(H, card.qrKeys(), [64, 32]);
      rel.events.push(...d.events);
      const opts = { pin: '1234', only: card.key };
      card.tap(); await T.W.cardQrSearch(card, opts);
      await T.W.cardQrLook(card.key, { mint: MINT, kind: 'till' });
      let lose = true, lie = true;
      T.fate = (m) => {
        const pth = new URL(m.url).pathname;
        if (pth === '/v1/swap' && lose) { lose = false; const a = T.mint.handle(m); return String(a).split('\n')[0] + '\n' + JSON.stringify({ signatures: [] }); }
        if (pth !== '/v1/restore' || !lie) return null;
        const ans = T.mint.handle(m);
        const [head, ...rest] = String(ans).split('\n');
        const j = JSON.parse(rest.join('\n'));
        const sigs = j.signatures || j.promises || [];
        (j.outputs || []).forEach((o, i) => {
          if (mode === 'double') { o.amount = o.amount * 2; if (sigs[i]) sigs[i].amount = sigs[i].amount * 2; }
          if (mode === 'nodleq' && sigs[i]) delete sigs[i].dleq;
        });
        return head + '\n' + JSON.stringify(j);
      };
      card.tap();
      const r = await T.W.cardQrAdd(card, opts).then((x) => x, (e) => ({ failed: (e && (e.card || e.message)) || String(e) }));
      for (let k = 0; k < 3; k++) await settle(T);
      const bal0 = card.balance();
      const threw = [];
      for (let k = 0; k < 2; k++) {
        card.tap(); await T.W.cardQrLoadFast(card, opts).catch((e) => threw.push((e && (e.card || e.message)) || String(e)));
        card.tap(); await T.W.cardQrTap(card, opts).catch((e) => threw.push((e && (e.card || e.message)) || String(e)));
        await settle(T);
      }
      const claim = () => T.W._qr().row(card.key).claims.find((c) => c.cid === r.cid) || { outs: [], state: '' };
      const lying = { added: card.balance() - bal0, state: claim().state, checked: claim().checked, threw };
      // the mint honest again
      lie = false;
      for (let k = 0; k < 3; k++) {
        card.tap(); await T.W.cardQrSearch(card, opts).catch(() => null); await settle(T);
        card.tap(); await T.W.cardQrLoadFast(card, opts).catch((e) => threw.push((e && (e.card || e.message)) || String(e)));
        await settle(T);
      }
      return { lying, added: card.balance() - bal0, state: claim().state, outs: claim().outs.map((o) => [o.till ? 't' : 'c', o.amount, !!o.loaded, !!o.filed]), threw };
    };
    const dbl = await run('double');
    ok(dbl.lying.added === 0 && ['restore', 'swapped', 'signed', 'sent'].includes(dbl.lying.state) && dbl.outs.every((o) => o[1] <= 64),
      'H6a a restore answer with every amount doubled is not used: nothing goes on, the claim is not refused, no output takes the doubled amount', JSON.stringify(dbl));
    ok(dbl.added === 96 && dbl.state === 'done' && dbl.threw.length === 0, 'H6b once the mint answers honestly the 96 goes on, never 192', JSON.stringify(dbl));
    const nod = await run('nodleq');
    ok(nod.lying.added === 0 && nod.lying.threw.length === 0 && nod.lying.state !== 'refused' && nod.lying.state !== 'forgotten',
      'H6c signatures with no DLEQ: no load throws, nothing goes on, nothing refused or forgotten', JSON.stringify(nod));
    ok(nod.added === 96 && nod.state === 'done', 'H6d and once the mint answers with its DLEQ, the 96 goes on', JSON.stringify(nod));
  }

  /* ---- foreign (outside review of Build 32, H7) ---- */
  if (only === 'all' || only === 'foreign') {
    const ph = async (o) => {
      const H = await funded({ phone: qrPhone(o.words, o.relays), words: o.words, second: !!o.second, sharedMint: o.sharedMint }, 20000);
      H.mintUrl = MINT;
      H.storage.setItem('foxy.flashcard.header', JSON.stringify({ hex: mineHeader(Math.floor(Date.now() / 1000) - 600, CHEAP), at: Date.now(), height: 800000 }));
      H.W._cardProofMs = 0; H.W._qrNoGaps = true; H.W._onCardQrWaiting = () => {};
      return H;
    };
    {
      // a till connected to another mint picks up for a card at MINT, and puts it on by the PIN tap (`qrLoadRows`, the card's mint's keys)
      const rel = relays(2);
      const H = await ph({ relays: rel });
      const card = await ownedCard(H);
      const T = await ph({ relays: rel, words: OTHER_WORDS, second: true });
      await T.W.connect('https://n.test', null, null, { remember: true });
      const d = await kit(H.window).deposit(H, card.qrKeys(), [64, 32]);
      rel.events.push(...d.events);
      const opts = { pin: '1234', only: card.key };
      card.tap(); await T.W.cardQrSearch(card, opts).catch(() => null);
      await T.W.cardQrLook(card.key, { mint: MINT, kind: 'till' });
      const bal0 = card.balance();
      card.tap(); const r = await T.W.cardQrAdd(card, opts).then((x) => x, (e) => ({ failed: (e && (e.card || e.message)) || String(e) }));
      await settle(T);
      for (let k = 0; k < 3; k++) { await tap(T, card).catch(() => null); await settle(T); }
      const c = T.W._qr().row(card.key).claims.find((y) => y.cid === r.cid) || { outs: [] };
      const cardShare = c.outs.filter((o) => !o.till).reduce((n, o) => n + o.amount, 0);
      ok(cardShare > 0 && card.balance() - bal0 >= cardShare && c.outs.filter((o) => !o.till).every((o) => o.loaded),
        'H7a a till at another mint puts a pickup’s own outputs on by the PIN tap', JSON.stringify({ cardShare, added: card.balance() - bal0, state: c.state }));
    }
    {
      // a drop by reader A, read by reader B connected to another mint: B's restore names the card's mint's keyset, and the claim its unit
      const rel = relays(2);
      const A = await ph({ relays: rel });
      const card = newCard(A, undefined, { floorBits: CHEAP, version: '3.3' }); await A.W.cardSetUpFor(card, { pin: '1234' }); card.tap(); await A.W.cardLook(card);
      await tap(A, card);
      const d = await kit(A.window).deposit(A, card.qrKeys(), [16]);
      rel.events.push(...d.events);
      await A.W.cardQrLook(card.key, { mint: MINT, kind: 'till' });
      await tap(A, card); await settle(A);
      A.fate = (m) => (/\/v1\/swap$/.test(new URL(m.url).pathname) ? '400\n{"detail":"Token already spent.","code":11001}' : null);
      await tap(A, card); await settle(A);
      A.fate = null;
      await tap(A, card);
      const B = await ph({ relays: rel, words: OTHER_WORDS, sharedMint: A.mint, second: true });
      await B.W.connect('https://n.test', null, null, { remember: true });
      await B.W.cardQrLook(card.key, { mint: MINT, kind: 'till' }).catch(() => null);
      const ids = [];
      B.fate = (m) => { if (/\/v1\/restore$/.test(new URL(m.url).pathname)) { const b = JSON.parse(m.body || '{}'); ids.push(...(b.outputs || []).map((o) => o.id)); } return null; };
      await tap(B, card);
      const real = B.window.Date.now.bind(B.window.Date);
      B.window.Date.now = () => real() + 11 * 60000;
      await B.W.cardQrForgetCheck(card.key);
      B.window.Date.now = real;
      const mintIds = JSON.parse(String(A.mint.handle({ url: MINT + '/v1/keysets', method: 'GET' })).split('\n').slice(1).join('\n')).keysets.map((k) => k.id);
      const kept = B.W._qr().row(card.key).claims.filter((c) => c.foreign);
      ok(ids.length > 0 && ids.every((id) => mintIds.includes(id)) && kept.every((c) => c.unit === 'sat'),
        'H7b a second reader at another mint asks the restore of another’s drop in the card’s mint’s keyset', JSON.stringify({ ids, mintIds, units: kept.map((c) => c.unit) }));
    }
    {
      /* H7c (F5): another reader's claim swapped and not yet on the card, read by reader B at another mint (`qrOwedRec`): B's claim names
       * the card's unit and the card's mint's keyset, and the money goes on from B */
      const rel = relays(2);
      const A = await ph({ relays: rel });
      const card = newCard(A, undefined, { floorBits: CHEAP, version: '3.3' }); await A.W.cardSetUpFor(card, { pin: '1234' }); card.tap(); await A.W.cardLook(card);
      await tap(A, card);
      const d = await kit(A.window).deposit(A, card.qrKeys(), [16]);
      rel.events.push(...d.events);
      await A.W.cardQrLook(card.key, { mint: MINT, kind: 'till' });
      card.tap(); await A.W.cardQrAdd(card, { pin: '1234', only: card.key }).catch(() => null);
      await settle(A);
      const B = await ph({ relays: rel, words: OTHER_WORDS, sharedMint: A.mint, second: true });
      await B.W.connect('https://n.test', null, null, { remember: true });
      const bal0 = card.balance();
      await tap(B, card).catch(() => null); await settle(B);
      const mintIds = JSON.parse(String(A.mint.handle({ url: MINT + '/v1/keysets', method: 'GET' })).split('\n').slice(1).join('\n')).keysets.map((k) => k.id);
      const theirs = B.W._qr().row(card.key).claims.filter((c) => !c.foreign && !c.inputs.length);
      const idOk = (id) => mintIds.some((m) => m === id || m.slice(0, 16) === String(id).slice(0, 16));
      for (let k = 0; k < 2 && card.balance() === bal0; k++) { await tap(B, card).catch(() => null); await settle(B); }
      ok(theirs.length === 1 && theirs[0].unit === 'sat' && theirs[0].outs.every((o) => idOk(o.id)),
        'H7c another reader’s swapped claim read at another mint: the claim in the card’s unit and its mint’s keyset', JSON.stringify({ claims: theirs.map((c) => ({ unit: c.unit, ids: c.outs.map((o) => o.id), state: c.state })), mintIds, added: card.balance() - bal0 }));
    }
    {
      /* H7d (review of b32/ext2-qrnotes F3): another reader's drop the mint did sign, in a keyset retired since, first restored with no DLEQ
       * (CDK's fallback): held, not forgotten; asked again at the next check, the retired keyset fetched before the signature is judged,
       * and found signed */
      const rel = relays(2);
      const A = await ph({ relays: rel });
      const card = newCard(A, undefined, { floorBits: CHEAP, version: '3.3' }); await A.W.cardSetUpFor(card, { pin: '1234' }); card.tap(); await A.W.cardLook(card);
      await tap(A, card);
      const d = await kit(A.window).deposit(A, card.qrKeys(), [16]);
      rel.events.push(...d.events);
      await A.W.cardQrLook(card.key, { mint: MINT, kind: 'till' });
      await tap(A, card); await settle(A);
      // (the mint signs the swap, but A is told it refused it, and A's own restore comes back empty: A drops a claim the mint signed)
      A.fate = (m) => {
        const pth = new URL(m.url).pathname;
        if (pth === '/v1/swap') { A.mint.handle(m); return '400\n{"detail":"Token already spent.","code":11001}'; }
        if (pth === '/v1/restore') return '200\n' + JSON.stringify({ outputs: [], signatures: [] });
        return null;
      };
      await tap(A, card); await settle(A);
      await tap(A, card); await settle(A);
      A.fate = null;
      A.mint.rotate();
      const B = await ph({ relays: rel, words: OTHER_WORDS, sharedMint: A.mint, second: true });
      await B.W.connect('https://n.test', null, null, { remember: true });
      let strip = true;
      B.fate = (m) => {
        if (!strip || new URL(m.url).pathname !== '/v1/restore') return null;
        const [head, ...rest] = String(B.mint.handle(m)).split('\n');
        const j = JSON.parse(rest.join('\n'));
        (j.signatures || j.promises || []).forEach((sg) => { if (sg) delete sg.dleq; });
        return head + '\n' + JSON.stringify(j);
      };
      await tap(B, card).catch(() => null);
      const real = B.window.Date.now.bind(B.window.Date);
      B.window.Date.now = () => real() + 11 * 60000;
      await B.W.cardQrForgetCheck(card.key);
      const fc = () => B.W._qr().row(card.key).claims.filter((c) => c.foreign);
      const first = fc().map((c) => ({ state: c.state, checked: c.checked }));
      strip = false;
      B.window.Date.now = () => real() + 22 * 60000;
      await B.W.cardQrForgetCheck(card.key);
      B.window.Date.now = real;
      const after = fc().map((c) => ({ state: c.state, checked: c.checked, outs: c.outs.map((o) => [o.amount, o.id]) }));
      ok(first.length === 1 && first[0].state === 'dropped' && first[0].checked === 'unproved' && after[0].checked === 'signed' && after[0].outs.reduce((n, o) => n + o[0], 0) > 1,
        'H7d a foreign drop restored with no DLEQ is held, asked again, and found signed in its retired keyset (fetched first)', JSON.stringify({ first, after }));
    }
  }

  console.log(failed ? failed + ' check(s) failed, ' + passed + ' passed' : 'all ' + passed + ' checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });

// a junk Q note anyone with V can make whole (a fresh e, s from x(e·V)), naming a quote nobody issued
function junkQ(H, K, V) {
  const CT = H.window.CashuTS;
  const sha = (...b) => crypto.createHash('sha256').update(Buffer.concat(b.map((x) => (typeof x === 'string' ? Buffer.from(x, 'utf8') : Buffer.from(x))))).digest();
  const day = today();
  const e = K.scalar(crypto.randomBytes(32));
  const E = K.c33(K.mulG(e));
  const s = sha('CashuCard/qr-note', Buffer.from(K.x(CT.pointFromHex('02' + V).multiply(e)), 'hex'));
  const kEnc = sha('CashuCard/qr-enc', s);
  const plain = JSON.stringify({ k: 'q', mint: MINT, unit: 'sat', L: (day + 15) * DAY, quote: crypto.randomBytes(16).toString('hex'), amount: 1000 });
  return K.wrap(V, day, K.seal(kEnc, E, day, plain), { bits: 0 });
}
// a day's box of a printed V (2.6)
function boxOf(H, V, day) { return H.W._qr().boxOf(V, day).box; }
