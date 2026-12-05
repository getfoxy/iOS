'use strict';
/* L notes flood the card's own phone (review 2 of qr/phone, H2): a stranger who holds the printed code's W and V posts many L notes.
 *   S8 (the reviewer's): the same 12 plain pieces in 40 notes: no owed row, the store unchanged.
 *   S14-S16: the same piece in the card's own locked form in 30 notes: one row; 14 notes of distinct pieces in that form: the rows of
 *   notes kept within the card's bound by count and bytes, the rest waiting; the work stamp asked on this phone's path too.
 *   S19-S20 (outside review of Build 32, H5): 40 stranger notes in the card's form and a real 16 read first, after a relaunch, do not push
 *   the real one out: with the card's secrets read at the look's start, and with the keychain refusing (every entry waits for a PIN tap).
 *   S21 (review of b32/ext2-qrnotes F2): on a till (no card secret), a real 16 behind 40 stranger notes, and 12 more strangers after every
 *   pickup, six pickups: the oldest entries' dates asked first, more of them once strangers are seen, so the entries waiting stay at most 8
 *   (with 4 dates a tap they climb by 4 each pickup toward the bound of 32), and the 16 is found. (When it is found depends on its place
 *   in the till's queue, ranked by a keyed hash: 8 notes are opened a tap, so 41 notes take at most 6.)
 */
const { funded, newCard, CHEAP, mineHeader, MINT, OTHER_WORDS, page } = require('./flashcard-kit');
const { qrPhone, relays, kit } = require('./qr-kit');

let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  if (good) { passed += 1; console.log('ok    ' + name); } else { failed += 1; console.log('FAIL  ' + name + (detail !== undefined ? '  (' + detail + ')' : '')); }
};
async function phoneWithCard(o) {
  const opts = o || {};
  const rel = opts.relays || relays(2);
  const H = await funded({ feePpk: 0, phone: qrPhone(opts.words, rel), words: opts.words, spare: !!opts.spare }, 20000);
  H.mintUrl = MINT;
  H.storage.setItem('foxy.flashcard.header', JSON.stringify({ hex: mineHeader(Math.floor(Date.now() / 1000) - 600, CHEAP), at: Date.now(), height: 800000 }));
  H.W._cardProofMs = 0; H.W._qrNoGaps = true;
  H.told = [];
  H.W._onCardQrWaiting = (v) => H.told.push(v);
  return H;
}
async function setUpCard(H) {
  const card = newCard(H, undefined, { floorBits: CHEAP, version: '3.3' });
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  card.tap();
  await H.W.cardLook(card, { mine: true });
  return card;
}
const settle = (H) => H.W._qr().settle();
const owedRows = (P, key) => JSON.parse(P.storage.getItem('foxy.flashcard.owed') || '[]').filter((x) => x && x.card === key);

(async () => {
  // S8: the owner's phone (v): a stranger's L notes of 12 real 1-sat pieces each, the same 12 in every note, 40 notes
  const rel = relays(2);
  const H = await phoneWithCard({ relays: rel });
  const card = await setUpCard(H);
  card.tap(); await H.W.cardQrTap(card, { pin: '1234', only: card.key });
  const S = await phoneWithCard({ relays: rel, words: 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong' });
  const keys = card.qrKeys();
  const made = await S.W.sendToken(12, { unit: 'sat', denominations: new Array(12).fill(1) });
  const token = typeof made === 'string' ? made : (made.token || made.text || made.encoded);
  S.W._qr().edit(card.key, (r) => { r.V = keys.V; r.W = keys.W; r.mint = MINT; });
  const rows = [];
  for (let i = 0; i < 40; i++) rows.push({ id: 'fake-' + i, card: card.key, token, kind: 'load', qr: 'fake' + i, at: 0, unit: 'sat', sats: 12, amount: 12 });
  S.storage.setItem('foxy.flashcard.owed', JSON.stringify(rows));
  await S.W.cardQrLeftovers(card.key, [], { now: true });
  const size = () => { let n = 0; for (let i = 0; i < H.storage.length; i++) { const k = H.storage.key(i); n += (H.storage.getItem(k) || '').length; } return n; };
  const owedLen = () => (H.storage.getItem('foxy.flashcard.owed') || '').length;
  const s0 = size(), o0 = owedLen();
  const looks = [];
  for (let k = 0; k < 3; k++) {
    H.W._qr().edit(card.key, (r) => { r.lookAt = 0; r.seen = []; Object.keys(r.days).forEach((d) => { r.days[d].done = false; r.days[d].cur = []; }); });
    const t0 = Date.now();
    const w = await H.W.cardQrLook(card.key, { mint: MINT });
    await settle(H);
    looks.push({ ms: Date.now() - t0, store: size() - s0, owed: owedLen() - o0, loads: Object.keys(H.W._qr().row(card.key).loads).length, rows: owedRows(H, card.key).length });
  }
  ok(looks[looks.length - 1].rows <= 1, 'S8  the owner phone does not file 40 copies of a stranger’s 12 sat as owed rows', JSON.stringify(looks));
  // S14: one piece in the card's own locked form (real money for the card), in 30 notes: one row of 16
  const D = Math.floor(Date.now() / 1000) + 40 * 86400;
  const gk = card.groupKeys(D);
  const lockedRows = async (amount, n, distinct) => {
    const rows2 = [];
    let tok = null;
    for (let i = 0; i < n; i++) {
      if (!tok || distinct) {
        const m = await S.W.sendToken(amount, { unit: 'sat', sigAll: true, lockTo: gk.P, lockUntil: D, refundTo: gk.R });
        tok = typeof m === 'string' ? m : (m.token || m.text || m.encoded);
      }
      rows2.push({ id: 'lk-' + Date.now() + '-' + i, card: card.key, token: tok, kind: 'load', qr: 'lk' + i, at: 0, unit: 'sat', sats: amount, amount });
    }
    S.storage.setItem('foxy.flashcard.owed', JSON.stringify(rows2));
    await S.W.cardQrLeftovers(card.key, [], { now: true });
  };
  /* (review 3 LOW 3: the longest the page went without a turn of its own while the looks filed the notes, counted in this process's own
   * time, `cpuUsage`, so a machine busy with other work does not count against the code) */
  const held = { cpu: 0, wall: 0 };
  const look = async () => {
    let lastW = Date.now(), lastC = process.cpuUsage(), on = true;
    const beat = () => {
      const w = Date.now(), c = process.cpuUsage();
      held.wall = Math.max(held.wall, w - lastW);
      held.cpu = Math.max(held.cpu, Math.round((c.user + c.system - lastC.user - lastC.system) / 1000));
      lastW = w; lastC = c;
      if (on) setTimeout(beat, 0);
    };
    setTimeout(beat, 0);
    H.W._qr().edit(card.key, (r) => { r.lookAt = 0; Object.keys(r.days).forEach((d) => { r.days[d].done = false; r.days[d].cur = []; }); });
    await H.W.cardQrLook(card.key, { mint: MINT });
    await settle(H);
    on = false;
  };
  const mbRows = () => owedRows(H, card.key).filter((x) => x.fromMailbox);
  await lockedRows(16, 30, false);
  await look();
  const w14 = H.W.cardQrWaiting(card.key);
  const amt = (x) => Number(x.amount || x.sats || 0);
  ok(mbRows().length === 1 && amt(mbRows()[0]) === 16, 'S14 the card’s own 16 in 30 notes: one row of 16 on its phone', JSON.stringify({ rows: mbRows().map(amt), w: w14.verified }));
  // S15: 14 notes, each a piece of its own in that form: at most 8 rows of notes kept, within 48 KB, the rest waiting in their entries
  await lockedRows(2, 14, true);
  for (let k = 0; k < 3; k++) await look();
  const bytes = mbRows().reduce((n, x) => n + String(x.token || '').length, 0);
  const loads = Object.keys(H.W._qr().row(card.key).loads).length;
  ok(mbRows().length <= 8 && bytes <= 48 * 1024 && loads <= 32, 'S15 14 notes of distinct pieces: at most 8 rows of notes, 48 KB, 32 entries', JSON.stringify({ rows: mbRows().length, bytes, loads }));
  console.log('S17 held: ' + JSON.stringify(held));
  ok(held.cpu < 100, 'S17 the page is let breathe while the looks file 44 notes: no turn held 100 ms or more of its own time', JSON.stringify(held));
  // S16: an L note with no work stamp is never opened on the card's own phone either
  const opens0 = H.W._qrOpens || 0;
  const wrapped = require('./qr-kit').kit(H.window);
  rel.events.push(wrapped.junk(card.qrKeys().V, Math.floor(Date.now() / 1000 / 86400), { bits: 0 }));
  rel.events.push(wrapped.junk(card.qrKeys().V, Math.floor(Date.now() / 1000 / 86400), { bits: 20 }));
  await look();
  ok((H.W._qrOpens || 0) === opens0 + 1, 'S16 a note with no work stamp is not opened on the card’s own phone (one with 20 bits is)', String((H.W._qrOpens || 0) - opens0));
  /* S18 (review 3 LOW 3, the reviewer's probe-evict): on the card's own phone before any PIN tap, a real 16 for the card, then 24 notes in the
   * card's form locked to another key; the PIN tap opens them all, and the look after it files them. No turn of the page held 100 ms of its own time (about 400 ms on an iPhone XS). */
  {
    const rel2 = relays(2);
    const H2 = await phoneWithCard({ relays: rel2 });
    const card2 = newCard(H2, undefined, { floorBits: CHEAP, version: '3.3' });
    await H2.W.cardSetUp(card2, { pin: '1234', recoverable: true });
    card2.tap(); await H2.W.cardLook(card2, { mine: true });
    const S2 = await phoneWithCard({ relays: rel2, words: 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong' });
    const k2 = card2.qrKeys();
    S2.W._qr().edit(card2.key, (r) => { r.V = k2.V; r.W = k2.W; r.mint = MINT; });
    const D2 = Math.floor(Date.now() / 1000) + 40 * 86400;
    const gk2 = card2.groupKeys(D2);
    const post = async (amount, lock, n) => {
      const rs = [];
      for (let i = 0; i < n; i++) {
        const m = await S2.W.sendToken(amount, Object.assign({ unit: 'sat', sigAll: true }, lock));
        const tok = typeof m === 'string' ? m : (m.token || m.text || m.encoded);
        rs.push({ id: 'p' + Date.now() + '-' + i, card: card2.key, token: tok, kind: 'load', qr: 'p' + i, at: 0, unit: 'sat', sats: amount, amount });
      }
      S2.storage.setItem('foxy.flashcard.owed', JSON.stringify(rs));
      await S2.W.cardQrLeftovers(card2.key, [], { now: true });
    };
    const held2 = { cpu: 0, wall: 0 };
    const look2 = async () => {
      let lastW = Date.now(), lastC = process.cpuUsage(), on = true;
      const beat = () => {
        const w = Date.now(), c = process.cpuUsage();
        held2.wall = Math.max(held2.wall, w - lastW);
        held2.cpu = Math.max(held2.cpu, Math.round((c.user + c.system - lastC.user - lastC.system) / 1000));
        lastW = w; lastC = c;
        if (on) setTimeout(beat, 0);
      };
      setTimeout(beat, 0);
      H2.W._qr().edit(card2.key, (r) => { r.lookAt = 0; Object.keys(r.days).forEach((d) => { r.days[d].done = false; r.days[d].cur = []; }); });
      await H2.W.cardQrLook(card2.key, { mint: MINT });
      await settle(H2);
      on = false;
    };
    await post(16, { lockTo: gk2.P, lockUntil: D2, refundTo: gk2.R }, 1);
    await look2();
    await post(1, { lockTo: require('./qr-kit').G, lockUntil: D2, refundTo: gk2.R }, 24);
    await look2();
    card2.tap();
    await H2.W.cardQrTap(card2, { pin: '1234', only: card2.key }).catch(() => null);
    held2.cpu = 0; held2.wall = 0;
    await look2();
    // (since H5 a stranger's entry is dropped as it is opened, and only a filed entry's pieces go to `ly`: none waits after the look)
    const r2 = H2.W._qr().row(card2.key);
    const waiting2 = Object.values(r2.loads).filter((d) => !d.filed && (d.pieces || []).length).length;
    console.log('S18 held: ' + JSON.stringify(held2));
    ok(held2.cpu < 100 && waiting2 === 0, 'S18 the look after a PIN tap that opened 25 notes lets the page breathe: no turn held 100 ms or more of its own time', JSON.stringify({ held: held2, waiting2, ly: (r2.ly || []).length }));
  }
  /* S19-S20 (outside review of Build 32, H5, the verifier's vc-h5-evict): the card's own phone after its first PIN tap; a stranger who holds
   * the printed code posts 40 L notes, each a 1 sat piece in the card's exact form locked to another key, each of another date; then a till
   * posts a real 16 locked to the card's own key. The app is launched again (the card's secrets not read yet this session), and looks. */
  const evict = async (refuse) => {
    const rel3 = relays(2);
    const H3 = await phoneWithCard({ relays: rel3 });
    const card3 = newCard(H3, undefined, { floorBits: CHEAP, version: '3.3' });
    await H3.W.cardSetUp(card3, { pin: '1234', recoverable: true });
    card3.tap(); await H3.W.cardLook(card3, { mine: true });
    card3.tap(); await H3.W.cardQrTap(card3, { pin: '1234', only: card3.key });
    const S3 = await phoneWithCard({ relays: rel3, words: 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong' });
    const k3 = card3.qrKeys();
    S3.W._qr().edit(card3.key, (r) => { r.V = k3.V; r.W = k3.W; r.mint = MINT; });
    const D3 = Math.floor(Date.now() / 1000) + 40 * 86400;
    const gk3 = card3.groupKeys(D3);
    const post = async (amount, lockFn, n) => {
      const rs = [];
      for (let i = 0; i < n; i++) {
        const m = await S3.W.sendToken(amount, Object.assign({ unit: 'sat', sigAll: true }, lockFn(i)));
        const tok = typeof m === 'string' ? m : (m.token || m.text || m.encoded);
        rs.push({ id: 'e' + Date.now() + '-' + i, card: card3.key, token: tok, kind: 'load', qr: 'e' + Date.now() + i, at: 0, unit: 'sat', sats: amount, amount });
      }
      S3.storage.setItem('foxy.flashcard.owed', JSON.stringify(rs));
      await S3.W.cardQrLeftovers(card3.key, [], { now: true });
    };
    await post(1, (i) => ({ lockTo: require('./qr-kit').G, lockUntil: D3 + (i + 1) * 86400, refundTo: gk3.R }), 40);
    // (posted a second later: newest, so read first, as relays answer newest first)
    await new Promise((r) => setTimeout(r, 1100));
    await post(16, () => ({ lockTo: gk3.P, lockUntil: D3, refundTo: gk3.R }), 1);
    // launched again: the same store, keychain and mint; nothing held in memory
    const K = page({ storage: H3.storage, phone: H3.phone, sharedMint: H3.mint });
    if (!K.W.mintUrl) await K.W.connect(MINT, null, null, { remember: true }).then(() => null, () => null);
    K.W._cardProofMs = 0; K.W._qrNoGaps = true; K.W._onCardQrWaiting = () => {};
    if (refuse) H3.phone.hooks.refuse = (m) => (m && m.action === 'cardSecretRead' ? 'The keychain did not answer.' : null);
    let most = 0, lost = false, had = false;
    const si = K.storage.setItem.bind(K.storage);
    K.storage.setItem = (k, v) => {
      const o = si(k, v);
      try {
        if (k === 'foxy.card.qr') {
          const r = JSON.parse(v).cards[card3.key];
          const L = Object.values((r && r.loads) || {});
          most = Math.max(most, L.length);
          const h = L.some((d) => (d.pieces || []).some((p) => p.a === 16)) || L.some((d) => d.filed);
          if (h) had = true; else if (had) lost = true;
        }
      } catch (e) { /* not the store */ }
      return o;
    };
    const look = async () => {
      K.W._qr().edit(card3.key, (r) => { r.lookAt = 0; Object.keys(r.days).forEach((d) => { r.days[d].done = false; r.days[d].cur = []; }); });
      await K.W.cardQrLook(card3.key, { mint: MINT });
      await K.W._qr().settle();
    };
    const rows16 = () => JSON.parse(K.storage.getItem('foxy.flashcard.owed') || '[]').filter((x) => x && x.card === card3.key && x.fromMailbox && Number(x.amount || x.sats) === 16).length;
    await look();
    const first = { rows16: rows16(), most, lost, had, loads: Object.keys(K.W._qr().row(card3.key).loads).length, seen: K.W._qr().row(card3.key).seen.length };
    for (let i = 0; i < 2; i++) await look();
    if (refuse) delete H3.phone.hooks.refuse;
    // (a PIN tap, the card's keys for the real note's date said by the card where this phone holds none, then looks)
    card3.tap(); await K.W.cardQrTap(card3, { pin: '1234', only: card3.key }).catch(() => null);
    for (let i = 0; i < 2; i++) await look();
    return { first, rows16: rows16(), most, lost, had };
  };
  const e19 = await evict(false);
  ok(e19.first.rows16 === 1 && !e19.lost, 'S19 after a relaunch, 40 stranger notes in the card’s form do not push out a real 16: filed at the first look', JSON.stringify(e19));
  const e20 = await evict(true);
  ok(e20.most <= 32 && !e20.lost && e20.first.loads >= 1 && e20.first.seen < 41 && e20.rows16 === 1,
    'S20 the keychain refusing, every entry waits: at most 32 kept, the real 16 never let go, the rest read again later; filed after a PIN tap', JSON.stringify(e20));
  {
    const rel5 = relays(2);
    const H5 = await phoneWithCard({ relays: rel5 });
    const card5 = await setUpCard(H5);
    const T5 = await phoneWithCard({ relays: rel5, words: OTHER_WORDS, spare: true });
    const S5 = await phoneWithCard({ relays: rel5, words: 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong' });
    const k5 = card5.qrKeys();
    S5.W._qr().edit(card5.key, (r) => { r.V = k5.V; r.W = k5.W; r.mint = MINT; });
    const D5 = Math.floor(Date.now() / 1000) + 40 * 86400;
    const gk5 = card5.groupKeys(D5);
    const G5 = require('./qr-kit').G;
    let seq = 0;
    const post5 = async (amount, lockFn, n) => {
      const rs = [];
      for (let i = 0; i < n; i++) {
        const m = await S5.W.sendToken(amount, Object.assign({ unit: 'sat', sigAll: true }, lockFn(i)));
        const tok = typeof m === 'string' ? m : (m.token || m.text || m.encoded);
        rs.push({ id: 'f' + (seq++), card: card5.key, token: tok, kind: 'load', qr: 'f' + seq, at: 0, unit: 'sat', sats: amount, amount });
      }
      S5.storage.setItem('foxy.flashcard.owed', JSON.stringify(rs));
      await S5.W.cardQrLeftovers(card5.key, [], { now: true });
    };
    const opts5 = { pin: '1234', only: card5.key };
    const pickup5 = async () => {
      T5.W._qr().edit(card5.key, (r) => { r.lookAt = 0; Object.keys(r.days).forEach((d) => { r.days[d].done = false; r.days[d].cur = []; }); });
      card5.tap(); await T5.W.cardQrSearch(card5, opts5).catch(() => null);
      await T5.W.cardQrLook(card5.key, { mint: MINT, kind: 'till' });
      card5.tap(); await T5.W.cardQrAdd(card5, opts5).catch(() => null);
      await settle(T5);
      const L = Object.values(T5.W._qr().row(card5.key).loads || {});
      const owed16 = owedRows(T5, card5.key).filter((x) => x.fromMailbox && Number(x.amount || x.sats) === 16).length;
      return { waiting: L.filter((d) => !d.filed && !d.ok).length, owed16 };
    };
    await post5(16, () => ({ lockTo: gk5.P, lockUntil: D5, refundTo: gk5.R }), 1);
    await new Promise((r) => setTimeout(r, 1100));
    await post5(1, (i) => ({ lockTo: G5, lockUntil: D5 + (i + 1) * 86400, refundTo: gk5.R }), 40);
    const runs = [];
    for (let t = 0; t < 6; t++) {
      const x = await pickup5();
      runs.push(x);
      await new Promise((r) => setTimeout(r, 1100));
      await post5(1, (i) => ({ lockTo: G5, lockUntil: D5 + (1000 + t * 50 + i) * 86400, refundTo: gk5.R }), 12);
    }
    const foundAt = runs.findIndex((x) => x.owed16 > 0);
    const most = Math.max.apply(null, runs.map((x) => x.waiting));
    console.log('S21 pickups: ' + JSON.stringify(runs));
    ok(foundAt >= 0 && most <= 8,
      'S21 a till with a real 16 behind 40 strangers and 12 more after each of six pickups: its waiting entries stay at most 8, and the 16 is found', JSON.stringify({ foundAt, most, runs }));
  }
  console.log(failed ? failed + ' check(s) failed, ' + passed + ' passed' : 'all ' + passed + ' checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
