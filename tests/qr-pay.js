'use strict';
/* qr-pay.js — a Foxy phone paying a Cashu Card 3.3's printed code itself, with no page (card33-qr SPEC.md 3.3, 3.5; the wallet's
 * 08o-qr-pay.js, the phone's QrNote in FoxyBridge+QrBox.swift, stood in for by tests/qr-kit.js).
 *
 *     node tests/qr-pay.js
 *
 *   V  the payer's arithmetic against the shared vectors (spec/vectors/claim): every key from e, the deposit's total and pieces with
 *      the fee reserve, the P note's plaintext and its sealed inner layer byte for byte, the sat cap at a price;
 *   S  the scanner: the printed code is a card's code, read case-blind; a code altered in its version, its length, its alphabet or its
 *      keys, a receipt, http, a query, is not;
 *   F  paid from the phone: pieces in the deposit form at the card's mint, the note on the relays with its work, the history row; the
 *      card's own phone finds it, the PIN tap claims it, a tap loads it; the payer's row says picked up;
 *   R  not picked up: from L the refund key takes it back (balance whole less the mint's fees); before L nothing; past L + 14 days
 *      what is left is the card's;
 *   X  another mint: refused there, crossed by Lightning (transferQuote, moveRun) to the card's mint, then paid;
 *   K  a kill at each write: the receipt not written (nothing spent), killed in the swap (made or not), the row's token not written,
 *      the note not posted, and a take-back killed in its swap. */
const { funded, newCard, CHEAP, mineHeader, MINT, OTHER_WORDS, page: kitPage } = require('./flashcard-kit');
const { qrPhone, relays, DAY } = require('./qr-kit');
const { loadReal, fakeMint, PHONE_WORDS } = require('./harness');
const fs = require('fs');
const path = require('path');

const VDIR = process.env.FOXY_CLAIM_VECTORS || path.join(__dirname, 'fixtures', 'qr-claim');
const VEC = (f) => JSON.parse(fs.readFileSync(path.join(VDIR, f), 'utf8'));
let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  if (good) { passed += 1; console.log('ok    ' + name); } else { failed += 1; console.log('FAIL  ' + name + (detail !== undefined ? '  (' + detail + ')' : '')); }
};
setTimeout(() => { console.log('WATCHDOG: a scenario never finished'); process.exit(2); }, 600000).unref();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const today = () => Math.floor(Date.now() / 1000 / DAY);
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const b32 = (hex) => { const b = Buffer.from(hex, 'hex'); let bits = 0, val = 0, out = ''; for (const x of b) { val = (val << 8) | x; bits += 8; while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } } if (bits > 0) out += B32[(val << (5 - bits)) & 31]; return out; };
const codeOf = (mint, keys, ver) => mint + '/c#' + b32((ver || '33') + keys.W + keys.V);

/* The mint's clock on its answers, as a real mint's `Date` header comes back where the page asks (`clock`, FoxyBridge.swift): the
 * real time (this file's own, kept before any test moves a page's clock), or `ctx.mintAhead` ms off it; `ctx.noDate` for a mint that
 * says none. */
const REAL_NOW = Date.now.bind(Date);
const withClock = (m, t, c) => {
  if (!m.clock || typeof t !== 'string' || (c && c.noDate)) return t;
  return t.replace(/^(\d+)\n/, (x, code) => code + ' ' + Math.floor((REAL_NOW() + ((c && c.mintAhead) || 0)) / 1000) + '\n');
};

/* ---- a page on one or two fake mints, killed at its next swap where `st.kill` (the mint acting on it first where `st.acts`) ---- */
const dump = (c) => { const o = {}; for (let i = 0; i < c.storage.length; i++) o[c.storage.key(i)] = c.storage.getItem(c.storage.key(i)); return o; };
const canon = (u) => String(u || '').replace(/\/+$/, '');
function pg(o) {
  const opts = o || {};
  const st = opts.st || { kill: false, dead: false, acts: false, acted: false };
  const phone = qrPhone(opts.words || PHONE_WORDS, opts.relays || relays(4));
  if (opts.phone) { phone.counters = opts.phone.counters; phone.locks = opts.phone.locks; phone.qrPostFails = false; }
  const reply = (w, id, t, e) => setTimeout(() => { if (!st.dead) w.FoxyWallet._scanResult(id, t, e); }, 0);
  let ctx = null;
  ctx = loadReal({
    storage: opts.storage,
    bridge: (w, m) => {
      if (st.dead) return null;
      if (m.action === 'mintRequest') {
        const url = String(m.url || '');
        const mint = ctx.mints[canon(new URL(url).origin)];
        if (!mint) return reply(w, m.id, null, 'no such mint in this test');
        ctx.asked.push(m.method + ' ' + new URL(url).pathname);
        if (st.kill && url.indexOf('/v1/swap') >= 0) {
          if (st.acts) { mint.handle(m); st.acted = true; }
          st.dead = true;
          return null;
        }
        return reply(w, m.id, withClock(m, mint.handle(m), ctx));
      }
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => {
      phone.attach(w);
      if (!opts.mints) opts.mints = { [HOME]: fakeMint(w, { p2pk: true, fill: 7 }), [CARDM]: fakeMint(w, { p2pk: true, fill: 9, quoteFrom: 5000, feePpk: opts.feePpk }) };
    },
  });
  ctx.mints = opts.mints;
  ctx.st = st;
  ctx.phone = phone;
  ctx.asked = [];
  ctx.words = opts.words || PHONE_WORDS;
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  ctx.store = (k, d) => { try { const v = JSON.parse(ctx.storage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
  // the store refuses the writes `ctx.refuse(key, value)` names, as WebKit does when it is full
  const S = ctx.window.FoxyStore;
  const proto = S && S.MODE !== 1 ? S : ctx.window.Storage.prototype;
  const set = proto.setItem;
  ctx.refuse = null;
  proto.setItem = function (k, v) {
    if (ctx.refuse && ctx.refuse(String(k), String(v))) throw new ctx.window.DOMException('The quota has been exceeded.', 'QuotaExceededError');
    return set.call(S && S.MODE !== 1 ? S : this, k, v);
  };
  return ctx;
}
const HOME = 'https://home.test';
const CARDM = 'https://forge.test';
async function fundAt(c, at, sats) {
  await c.W.connect(at, null, null, { remember: true });
  await c.W.claim((await c.W.invoice(sats, '')).hash);
}
async function reopen(c) {
  const c2 = pg({ storage: dump(c), phone: c.phone, words: c.words, mints: c.mints, relays: c.phone.qrRelays });
  await c2.W.connect(CARDM, null, null, { remember: true });
  await c2.W.resumeSweeps();
  await wait(50);
  return c2;
}
const rows = (c) => c.store('foxy.qrpay', []) || [];
const bal = async (c) => Number(await c.W.balanceSats()) || 0;
// a card's printed keys of no real card (for the payer-side checks): any two x's with points
const fakeKeys = (c) => {
  const CT = c.window.CashuTS;
  const G = CT.pointFromHex('0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798');
  const x = (k) => G.multiply(BigInt(k)).toHex(true).slice(2);
  return { W: x(1234567), V: x(7654321), w: 1234567, v: 7654321 };
};

(async () => {
  /* ---- V: the vectors ------------------------------------------------------------------------------------------------------ */
  {
    const c = kitPage({});
    const P = c.W._qrPay();
    ok(!!P, 'V0  the payer’s parts are there (a test’s page)');
    const d = VEC('derive.json');
    ok(d.deposits.every((dep) => {
      const k = P.keys(dep.e, d.W.slice(2), d.V.slice(2));
      return k.E === dep.E && k.s === dep.s && k.kEnc === dep.k_enc && k.rp === dep.r_p && k.Kp === dep.K_p && k.rPay === dep.r_pay && k.R === dep.R_pay;
    }), 'V1  every key from e, W and V as ref.py (E, s, k_enc, r_p, K_p, r_pay, R_pay; ' + d.deposits.length + ' deposits)');
    ok(d.deposits.every((dep) => P.LOf(dep.day) === dep.L), 'V2  L = (day + 15) × 86400');
    const n = VEC('note.json');
    ok(P.seal(n.k_enc, n.E, parseInt(n.P.aad.slice(-8), 16), n.P.plaintext, n.P.n) === n.P.inner, 'V3  the P note sealed byte for byte (ChaCha20-Poly1305, AAD E ‖ day, compact {v,E,n,c})');
    ok(P.seal(n.k_enc, n.E, parseInt(n.L.aad.slice(-8), 16), n.L.plaintext, n.L.n) === n.L.inner, 'V3b the L note (a till’s leftover pieces) sealed byte for byte as Python seals it');
    ok(P.leftPlain && P.leftPlain(JSON.parse(n.L.plaintext).mint, 'sat', JSON.parse(n.L.plaintext).L, JSON.parse(n.L.plaintext).proofs) === n.L.plaintext, 'V3c and its plaintext, keys in order, compact');
    const pp = JSON.parse(n.P.plaintext);
    ok(P.plainP(pp.mint, pp.unit, pp.L, pp.R, pp.quote, pp.proofs) === n.P.plaintext, 'V4  the P note’s plaintext, keys in order, compact');
    for (const unit of ['sat', 'usd']) {
      const w = VEC('worked-' + unit + '.json');
      const dep = w.deposits[0];
      const t = P.total(dep.A, w.inputs.piece_cap, (k) => Math.ceil(k * w.inputs.input_fee_ppk / 1000));
      ok(t.total === dep.total && t.pieces.join() === dep.amounts.join(), 'V5  ' + unit + ': ' + dep.A + ' with its fee reserve is ' + dep.total + ' in ' + dep.amounts.join('+'), JSON.stringify(t));
      const np = dep.note_P;
      const q = JSON.parse(np.plaintext);
      ok(P.plainP(q.mint, q.unit, q.L, q.R, q.quote, q.proofs) === np.plaintext, 'V6  ' + unit + ': the worked deposit’s P note rebuilt');
      const k = P.keys(dep.e, w.inputs.W.slice(2), w.inputs.V.slice(2));
      ok(P.seal(k.kEnc, k.E, Number(np.aad ? parseInt(np.aad.slice(-8), 16) : dep.day), np.plaintext, np.n) === np.inner, 'V7  ' + unit + ': and sealed as the page sealed it');
    }
    const r = VEC('rules.json');
    ok(r.sat_cap.every((x) => P.satCap(x.price_cents_per_btc / 100) === x.sat_cap), 'V8  the sat cap at each price (2.7 item 8)', JSON.stringify(r.sat_cap.map((x) => P.satCap(x.price_cents_per_btc / 100))));
    /* the fee reserve (the keeper, 2026-12-04): the smallest total whose claim leaves at least the amount, as the vectors' ref.py */
    const feeAt = (ppk) => (k) => Math.ceil(k * ppk / 1000);
    const badSplit = r.splits.filter((x) => { const t = P.total(x.A, x.cap, feeAt(x.input_fee_ppk)); return t.total !== x.total || t.pieces.join() !== x.pieces.join() || t.total - t.reserve !== x.card_gets; });
    ok(badSplit.length === 0, 'V9  every split vector: its total, its pieces, and what the card gets (' + r.splits.length + ')', JSON.stringify(badSplit.map((x) => x.A)));
    const pv = VEC('parts.json');
    const badParts = pv.parts.filter((x) => {
      const got = P.parts(x.A, x.cap, feeAt(x.input_fee_ppk));
      return got.length !== x.parts.length || got.some((g, i) => g.amount !== x.parts[i].A || g.total !== x.parts[i].total || g.pieces.join() !== x.parts[i].pieces.join() || g.total - g.reserve !== x.parts[i].card_gets);
    });
    ok(badParts.length === 0, 'V10 every parts vector cut the same (' + pv.parts.length + ')', JSON.stringify(badParts.map((x) => x.A)));
    ok(pv.no_cut.every((x) => { try { P.parts(x.A, x.cap, feeAt(x.input_fee_ppk)); return !x.refused; } catch (e) { return x.refused; } }), 'V11 2,046 at 100 ppk and a million sats at 1,000 ppk are cut, not refused');
    // no amount refused: every amount to 20,000 at 0, 100 and 1,000 ppk, in both units' caps, and each leaves at least itself
    let refused = [];
    for (const ppk of [0, 100, 1000]) for (const cap of [1024, 4096]) for (let A = 1; A <= 20000; A++) {
      try { const ps = P.parts(A, cap, feeAt(ppk)); if (ps.reduce((n, p) => n + p.total - p.reserve, 0) < A || ps.some((p) => p.total - p.reserve < p.amount)) refused.push(ppk + ':' + cap + ':' + A + ' short'); } catch (e) { refused.push(ppk + ':' + cap + ':' + A); }
      if (refused.length > 5) break;
    }
    ok(refused.length === 0, 'V12 no amount is refused (1 to 20,000 at 0, 100 and 1,000 ppk, caps 1,024 and 4,096), and each claim leaves at least the amount', refused.join(' '));
    /* V13 (outside review of Build 32, M1): a hostile mint's fee is refused in milliseconds, not after a minute's count to A + 10^7;
     * and the bounded count finds what the unbounded one finds wherever there is an answer */
    const NO_CUT = /could not cut that payment/;
    const hostile = [];
    for (const [ppk, A] of [[4095999, 1000], [4096000, 1000], [4095000, 1000], [2000000, 98000], [4000000, 5000], [1e9, 1]]) {
      const t0 = Date.now();
      let why = '';
      try { P.parts(A, 4096, feeAt(ppk)); why = 'cut'; } catch (e) { why = String(e && e.message); }
      const ms = Date.now() - t0;
      if (!NO_CUT.test(why) || ms > 1000) hostile.push(ppk + ':' + A + ' ' + why + ' ' + ms + ' ms');
    }
    ok(hostile.length === 0, 'V13 a mint whose fee eats every piece is refused at once ("could not cut that payment"), under a second each', hostile.join(' | '));
    const split = (a, cap) => { const out = []; let top = 1; while (top * 2 <= cap) top *= 2; while (a >= top) { out.push(top); a -= top; } for (let b = top / 2; b >= 1; b /= 2) if (a >= b) { out.push(b); a -= b; } return out; };
    const slow = (A, cap, f) => { for (let T = A; T <= A + 1e7; T++) { const n = split(T, cap).length; if (T - f(n) >= A) return T; } return -1; };
    const differ = [];
    for (const ppk of [5000, 50000, 200000, 900000]) for (const cap of [1024, 4096]) for (const A of [1, 7, 999, 2046, 4095, 4097, 20000, 77777]) {
      if (ppk >= cap * 1000) continue;
      let got;
      try { got = P.total(A, cap, feeAt(ppk)).total; } catch (e) { got = -1; }
      const want = slow(A, cap, feeAt(ppk));
      if (got !== want) differ.push(ppk + ':' + cap + ':' + A + ' ' + got + ' vs ' + want);
    }
    ok(differ.length === 0, 'V13b at fees up to 900 a piece, the bounded count gives the unbounded count’s total every time', differ.join(' '));
  }

  /* ---- S: the scanner ------------------------------------------------------------------------------------------------------ */
  {
    const c = kitPage({});
    const W = c.W;
    const keys = fakeKeys(c);
    const good = codeOf('https://forge.flashapp.me', keys);
    ok(W.classify(good) === 'qrcard', 'S1  the printed code is a card’s code', W.classify(good));
    const read = W.qrPayRead(good);
    ok(read && read.mint === 'https://forge.flashapp.me' && read.W === keys.W && read.V === keys.V, 'S2  its mint is the page’s origin, its keys W and V');
    const frag = good.split('#')[1];
    ok(W.classify('https://forge.flashapp.me/c#' + frag.toLowerCase()) === 'qrcard', 'S3  read case-blind');
    const bad = {
      'another version': codeOf('https://forge.flashapp.me', keys, '34'),
      'one character short': good.slice(0, -1),
      'one character more': good + 'A',
      'a character not base32': good.slice(0, -3) + '1' + good.slice(-2),
      'http': good.replace('https://', 'http://'),
      'a receipt': 'https://forge.flashapp.me/c#R' + frag,
      'a query': good.replace('/c#', '/c?x=1#'),
      'no fragment': 'https://forge.flashapp.me/c',
      'a key with no point': 'https://forge.flashapp.me/c#' + b32('33' + 'f'.repeat(64) + keys.V),
      'a space inside': good.replace('#', ' #'),
      'a user in the host': good.replace('https://', 'https://a@'),
    };
    const through = Object.entries(bad).filter(([, t]) => W.classify(t) === 'qrcard' || W.qrPayRead(t));
    ok(!through.length, 'S4  refused: ' + Object.keys(bad).join(', '), through.map((x) => x[0]).join());
  }

  /* ---- F: paid from the phone, claimed by the card -------------------------------------------------------------------------- */
  const rel = relays(4);
  // (both phones on the one mint, as two phones at Forge are: what the card's claim spends, the payer's look sees spent)
  let shared = null;
  const phoneWithCard = async (words) => {
    const H = await funded(Object.assign({ phone: qrPhone(words, rel), words, spare: false }, shared ? { sharedMint: shared } : {}), 20000);
    shared = shared || H.mint;
    H.storage.setItem('foxy.flashcard.header', JSON.stringify({ hex: mineHeader(Math.floor(Date.now() / 1000) - 600, CHEAP), at: Date.now(), height: 800000 }));
    H.W._cardProofMs = 0; H.W._qrNoGaps = true;
    return H;
  };
  {
    const H = await phoneWithCard();
    const card = newCard(H, undefined, { floorBits: CHEAP, version: '3.3' });
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    await H.W.cardLook(card, { mine: true });
    const Pp = await phoneWithCard(OTHER_WORDS);
    const code = codeOf(MINT, card.qrKeys());
    const before = await Pp.W.balanceSats();
    const q = Pp.W.qrPayQuote(code, 300, 'sat');
    ok(q.here && q.total === 300 && q.pieces.join() === '256,32,8,4', 'F1  the quote: 300 sats in 256+32+8+4, at this phone’s mint', JSON.stringify(q));
    const r = await Pp.W.qrPay(code, 300, { unit: 'sat' });
    ok(r && r.amount === 300 && r.posted === 4, 'F2  paid: the note taken by the four relays', JSON.stringify(r));
    ok((await Pp.W.balanceSats()) === before - 300, 'F3  300 left the balance, nothing else', before + ' -> ' + (await Pp.W.balanceSats()));
    const ev = rel.events[rel.events.length - 1];
    const K4 = H.W._qr();
    ok(ev && ev.kind === 1059 && ev.tags.length === 2 && ev.tags[1][0] === 'work' && /^[0-9a-f]{16}$/.test(ev.tags[1][1]) && K4.workBits(ev) >= 20
       && K4.eventSigOk(ev, K4.eventId(ev)),
       'F4  a kind-1059 note with 20 bits of work on its commitment (tags p and work, nothing else), signed by its throwaway key',
       JSON.stringify(ev && { tags: ev.tags, bits: K4.workBits(ev) }));
    ok(Pp.phone.qrPosts.length === 1 && !/"proofs"|cashu/.test(Pp.phone.qrPosts[0].inner), 'F5  the phone is handed the sealed layer only: no proof, no token in the clear');
    const log = (Pp.store ? null : JSON.parse(Pp.storage.getItem('foxy.cashu.log') || '[]')).find((e) => e.hash === r.hash) || {};
    ok(log.dir === 'out' && log.memo === 'to a Foxy Card' && log.qrCard, 'F6  its history entry is a send to a Foxy Card', JSON.stringify([log.dir, log.memo]));
    // (the card's own phone reads v at its first PIN tap, as qr-claim-flows A1)
    card.tap();
    await H.W.cardQrTap(card, { pin: '1234', only: card.key });
    const w = await H.W.cardQrLook(card.key, { mint: MINT });
    ok(w.verified.sat === 300, 'F7  the card’s phone finds it, checked: 300 verified', JSON.stringify(w.verified));
    card.tap();
    const t = await H.W.cardQrTap(card, { pin: '1234', only: card.key });
    ok(t.claimed && t.claimed.amount === 300, 'F8  the PIN tap claims it', JSON.stringify(t.claimed));
    await H.W._qr().settle();
    const cb = card.balance();
    card.tap();
    const l = await H.W.cardQrLoad(card, { pin: '1234', only: card.key });
    ok(l.loaded === 4 && card.balance() - cb === 300, 'F9  a tap puts the 300 on the card', cb + ' -> ' + card.balance());
    await Pp.W.qrPayCatchUp();
    ok(Pp.W.qrPayRows()[0].state === 'picked', 'F10 the payer’s row says picked up', Pp.W.qrPayRows()[0].state);
  }

  /* ---- R: not picked up ----------------------------------------------------------------------------------------------------- */
  {
    const c = pg({ words: OTHER_WORDS });
    await fundAt(c, CARDM, 2000);
    const keys = fakeKeys(c);
    const code = codeOf(CARDM, keys);
    const before = await bal(c);
    await c.W.qrPay(code, 100, { unit: 'sat' });
    await c.W.qrPayCatchUp();
    ok(rows(c)[0].state === 'out' && (await bal(c)) === before - 100, 'R1  before L nothing comes back');
    c.W._qrPayDay = today() - 16;
    const r = await c.W.qrPay(code, 200, { unit: 'sat' });
    ok(r.L < Date.now() / 1000, 'R2  a deposit dated 16 days ago: its L has passed');
    const mid = await bal(c);
    await c.W.qrPayCatchUp();
    const row = rows(c).find((x) => x.L === r.L) || {};
    ok(row.state === 'back' && (await bal(c)) === mid + 200, 'R3  from L the refund key takes it back', row.state + ' ' + mid + ' -> ' + (await bal(c)));
    const log = JSON.parse(c.storage.getItem('foxy.cashu.log') || '[]');
    ok(log.some((e) => e.dir === 'in' && /not picked up/.test(String(e.memo || ''))), 'R4  history says it came back, not picked up');
    c.W._qrPayDay = today() - 30;
    const r3 = await c.W.qrPay(code, 64, { unit: 'sat' });
    const mid3 = await bal(c);
    await c.W.qrPayCatchUp();
    const row3 = rows(c).find((x) => x.L === r3.L) || {};
    ok(row3.state === 'late' && (await bal(c)) === mid3, 'R5  past L + 14 days what is left is the card’s: not taken', row3.state);
  }

  /* ---- X: another mint ------------------------------------------------------------------------------------------------------ */
  {
    const c = pg({ words: OTHER_WORDS });
    await fundAt(c, CARDM, 10);
    await fundAt(c, HOME, 3000);
    const keys = fakeKeys(c);
    const code = codeOf(CARDM, keys);
    const no = await c.W.qrPay(code, 500, { unit: 'sat' }).then(() => 'paid', (e) => e.message);
    ok(/forge\.test/.test(no), 'X1  at another mint: refused, nothing sent', no);
    ok(c.W.qrPayQuote(code, 500, 'sat').here === false, 'X2  the quote says the card’s money is elsewhere');
    const plan = await c.W.transferQuote(HOME, 500, { to: CARDM, land: true });
    await c.W.moveRun(plan, () => {}, { visit: true });
    ok(canon(c.W.mintUrl) === CARDM, 'X3  crossed by Lightning to the card’s mint');
    const r = await c.W.qrPay(code, 500, { unit: 'sat' });
    ok(r && r.posted === 4 && rows(c)[0].state === 'out' && rows(c)[0].mint === CARDM, 'X4  then paid there, the note posted', JSON.stringify(r));
  }

  /* ---- X5 (outside review of Build 31, H6): a payment of several parts to a card at a mint that charges fees, crossed for what the
   * app asks: the card's mint check prices it with that mint's own fee (`need`), so every part goes. At 68b3f450 the crossing was
   * priced with no fee, and the last part ran short there (PARTIAL 294912/300000 at 100 ppk). ---- */
  {
    const A = 300000;
    const c = pg({ words: OTHER_WORDS, feePpk: 100 });
    await fundAt(c, HOME, A * 2 + 5000);
    const code = codeOf(CARDM, fakeKeys(c));
    const q = c.W.qrPayQuote(code, A, 'sat');
    const chk = await c.W.qrPayMintCheck(code, 'sat', A);
    // what the app crosses (26z1-qr-pay.js `qrpSend`)
    const need = Math.max(1, Math.round(Number(q.total) || A), Math.round(Number(chk && chk.need) || 0));
    const plan = await c.W.transferQuote(HOME, need, { to: CARDM, land: true });
    await c.W.moveRun(plan, () => {}, { visit: true });
    const r = await c.W.qrPay(code, A, { unit: 'sat' }).then((x) => x, (e) => ({ err: e.message }));
    ok(q.parts > 1 && !r.err && !r.partial && r.amount === A, 'X5  several parts across mints at 100 ppk: crossed by the card mint’s fee, every part goes',
      JSON.stringify({ parts: q.parts, awayTotal: q.total, need: chk && chk.need, amount: r.amount, partial: r.partial, err: r.err, left: await bal(c) }));
    const app = fs.readFileSync(path.join(__dirname, '..', 'build', 'app', '26z1-qr-pay.js'), 'utf8');
    ok(/W\.qrPayMintCheck\(text, unit, amount\)/.test(app) && /Math\.round\(Number\(chk && chk\.need\) \|\| 0\)/.test(app),
      'X5  and the app crosses that figure');
    ok(/if \(!W \|\| !W\.qrPay \|\| s\.qrpBusy \|\| this\._qrpSending\) return;/.test(app) && /this\._qrpSending = true;\n\s*this\.setState\(\{ qrpBusy: true \}\);/.test(app),
      'X6  SEND is one at a time from the tap, before the mint check (H6b)');
  }

  /* ---- K: a kill at each write ---------------------------------------------------------------------------------------------- */
  const payer = async () => { const c = pg({ words: OTHER_WORDS }); await fundAt(c, CARDM, 1000); return c; };
  {
    const c = await payer();
    const code = codeOf(CARDM, fakeKeys(c));
    const before = await bal(c);
    c.refuse = (k) => k === 'foxy.qrpay';
    const n0 = c.asked.length;
    const no = await c.W.qrPay(code, 128, { unit: 'sat' }).then(() => 'paid', (e) => e.message);
    c.refuse = null;
    ok(/could not write/.test(no) && !c.asked.slice(n0).some((a) => /swap/.test(a)) && (await bal(c)) === before, 'K1  the receipt cannot be written: refused, no swap, nothing spent', no);
  }
  {
    const c = await payer();
    const code = codeOf(CARDM, fakeKeys(c));
    const before = await bal(c);
    c.st.kill = true; c.st.acts = true;
    c.W.qrPay(code, 128, { unit: 'sat' }).then(() => {}, () => {});
    for (let i = 0; i < 400 && !c.st.dead; i++) await wait(5);
    ok(c.st.acted && rows(c)[0].state === 'making', 'K2  killed in the swap the mint made; the receipt was written first');
    const c2 = await reopen(c);
    await c2.W.qrPayCatchUp();
    const r = rows(c2)[0] || {};
    ok(r.state === 'out' && Number(r.posted) === 4 && (await bal(c2)) === before - 128, 'K3  opened again: the payment is out, its note posted, the balance less 128', JSON.stringify([r.state, r.posted, await bal(c2)]));
  }
  {
    const c = await payer();
    const code = codeOf(CARDM, fakeKeys(c));
    const before = await bal(c);
    c.st.kill = true; c.st.acts = false;
    c.W.qrPay(code, 128, { unit: 'sat' }).then(() => {}, () => {});
    for (let i = 0; i < 400 && !c.st.dead; i++) await wait(5);
    const c2 = await reopen(c);
    await c2.W.qrPayCatchUp();
    /* (a locked send with no answer is let go as never made only at a second settle, 04-lost-answers.js `finishLockedSend`: after the
     * first the receipt may still be making, its 128 held, never spent and never back twice) */
    const first = rows(c2).map((x) => x.state), bal1 = await bal(c2);
    ok((first.length === 0 && bal1 === before) || (first.length === 1 && first[0] === 'making' && bal1 === before - 128),
      'K4a killed in the swap before the mint saw it: after the first settle the receipt is let go or still making, its 128 held', JSON.stringify({ first, bal1: bal1 - before }));
    await wait(2100);
    const c3 = await reopen(c2);
    await c3.W.qrPayCatchUp();
    const held = c3.store('foxy.cashu.held', {}) || {}, swaps = c3.store('foxy.cashu.swaps', []) || [];
    const left = Object.keys(held).length + (Array.isArray(swaps) ? swaps.length : Object.keys(swaps).length);
    ok(rows(c3).length === 0 && (await bal(c3)) === before && left === 0,
      'K4  and at the next settle the receipt is let go, the balance whole again, nothing left held or recorded', JSON.stringify({ rows: rows(c3).map((x) => x.state), bal: (await bal(c3)) - before, left }));
  }
  {
    const c = await payer();
    const code = codeOf(CARDM, fakeKeys(c));
    const before = await bal(c);
    c.refuse = (k, v) => k === 'foxy.qrpay' && /"token":"cashu/.test(v);
    const no = await c.W.qrPay(code, 128, { unit: 'sat' }).then(() => 'paid', (e) => e.message);
    ok(no !== 'paid' && rows(c)[0].state === 'making', 'K5  the row’s token not written: the send fails, the row still making', no);
    const c2 = await reopen(c);
    await c2.W.qrPayCatchUp();
    const r = rows(c2)[0] || {};
    ok(r.state === 'out' && Number(r.posted) === 4 && (await bal(c2)) === before - 128, 'K6  opened again: out from the token on file, posted', JSON.stringify([r.state, r.posted]));
  }
  {
    const c = await payer();
    const code = codeOf(CARDM, fakeKeys(c));
    c.phone.qrPostFails = true;
    const r = await c.W.qrPay(code, 64, { unit: 'sat' });
    ok(r.posted === 0 && rows(c)[0].state === 'out' && !rows(c)[0].posted, 'K7  the note could not be posted: the money is out and the row says so');
    c.phone.qrPostFails = false;
    await c.W.qrPayCatchUp();
    ok(Number(rows(c)[0].posted) === 4, 'K8  posted at the next catch-up');
  }
  {
    const c = await payer();
    const code = codeOf(CARDM, fakeKeys(c));
    c.W._qrPayDay = today() - 16;
    await c.W.qrPay(code, 256, { unit: 'sat' });
    const mid = await bal(c);
    c.st.kill = true; c.st.acts = true;
    c.W.qrPayCatchUp().then(() => {}, () => {});
    for (let i = 0; i < 400 && !c.st.dead; i++) await wait(5);
    ok(c.st.acted && rows(c)[0].state === 'backing', 'K9  a take-back killed in its swap, which the mint made', rows(c)[0].state);
    const c2 = await reopen(c);
    for (let i = 0; i < 3; i++) { await c2.W.cardSettle().then(() => {}, () => {}); await c2.W.qrPayCatchUp(); }
    ok(rows(c2)[0].state === 'back' && (await bal(c2)) === mid + 256, 'K10 opened again: the take-back is finished from its record', rows(c2)[0].state + ' ' + mid + ' -> ' + (await bal(c2)));
  }

  /* ---- the review of qr/app-pay (b30/REVIEW-qr-app-pay.md), each finding as it was proved there ---------------------------------- */
  const ONLY = process.env.ONLY || '';
  const want = (k) => !ONLY || ONLY.split(',').includes(k);
  const THIRD_WORDS = 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong';
  /* A: more than 32 pieces (finding 1). Made as several deposits of at most 32 each, each its own e, note and receipt; every note read
   * by the card's side; the card's phone finds all of it, and its PIN taps claim all of it. */
  if (want('A')) {
    const rel2 = relays(4);
    let shared2 = null;
    const phone2 = async (words, sats) => {
      const P = await funded(Object.assign({ phone: qrPhone(words, rel2), words, spare: false }, shared2 ? { sharedMint: shared2 } : {}), sats);
      shared2 = shared2 || P.mint;
      P.storage.setItem('foxy.flashcard.header', JSON.stringify({ hex: mineHeader(Math.floor(Date.now() / 1000) - 600, CHEAP), at: Date.now(), height: 800000 }));
      P.W._cardProofMs = 0; P.W._qrNoGaps = true;
      return P;
    };
    const H = await phone2(PHONE_WORDS, 20000);
    const card = newCard(H, undefined, { floorBits: CHEAP, version: '3.3' });
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    await H.W.cardLook(card, { mine: true });
    const Pp = await phone2(THIRD_WORDS, 140000);
    const code = codeOf(MINT, card.qrKeys());
    const A = 4096 * 30 + 4095;
    const q = Pp.W.qrPayQuote(code, A, 'sat');
    const before = await Pp.W.balanceSats();
    const r = await Pp.W.qrPay(code, A, { unit: 'sat' }).then((x) => x, (e) => ({ err: e.message }));
    const rs = Pp.W.qrPayRows();
    const K = Pp.W._qr();
    const raw = JSON.parse(Pp.storage.getItem('foxy.qrpay') || '[]');
    const notes = raw.map((x) => K.noteOf({ j: JSON.parse(x.plain), text: x.plain }));
    ok(q.pieces.length > 32 && q.parts >= 2 && r && !r.err && r.amount === A && rs.length === q.parts && rs.every((x) => x.state === 'out' && x.posted === 4)
       && raw.every((x) => JSON.parse(x.plain).proofs.length <= 32) && new Set(raw.map((x) => x.E)).size === raw.length,
      'A1  ' + q.pieces.length + ' pieces: ' + q.parts + ' deposits of at most 32, each with its own E, note and receipt, all posted',
      JSON.stringify({ parts: q.parts, r, rows: rs.map((x) => [x.state, x.posted]), proofs: raw.map((x) => x.plain && JSON.parse(x.plain).proofs.length) }));
    ok(notes.every((n) => n && n.kind === 'p'), 'A2  the card’s side reads every one of those notes', JSON.stringify(notes.map((n) => !!n)));
    ok((await Pp.W.balanceSats()) === before - rs.reduce((n, x) => n + x.total, 0), 'A3  what left the balance is the deposits’ totals, nothing else');
    card.tap();
    await H.W.cardQrTap(card, { pin: '1234', only: card.key });
    const wv = await H.W.cardQrLook(card.key, { mint: MINT });
    ok(wv.verified.sat === A, 'A4  the card’s phone finds it whole: ' + A + ' verified', JSON.stringify(wv.verified));
    let claimed = 0;
    for (let i = 0; i < 12 && claimed < A; i++) {
      card.tap();
      const t = await H.W.cardQrTap(card, { pin: '1234', only: card.key }).then((x) => x, () => null);
      claimed += (t && t.claimed && t.claimed.amount) || 0;
      await H.W._qr().settle();
    }
    ok(claimed === A, 'A5  and the PIN taps claim all of it', claimed + ' of ' + A);
  }
  /* A6: dollars from about $205 up (finding 1's dollar case): 24,575 cents is 33 pieces, made as two deposits */
  if (want('A')) {
    const c = pg({ words: OTHER_WORDS, mints: { [HOME]: null, [CARDM]: null } });
    c.mints[HOME] = fakeMint(c.window, { p2pk: true, fill: 7 });
    c.mints[CARDM] = fakeMint(c.window, { p2pk: true, fill: 9, units: ['sat', 'usd'] });
    await c.W.connect(CARDM, null, null, { remember: true });
    await c.W.claim((await c.W.invoice(30000, '', { unit: 'usd' })).hash);
    const code = codeOf(CARDM, fakeKeys(c));
    const r = await c.W.qrPay(code, 24575, { unit: 'usd' }).then((x) => x, (e) => ({ err: e.message }));
    const raw = rows(c);
    const K = c.W._qr();
    ok(r && !r.err && r.amount === 24575 && raw.length === 2 && raw.every((x) => x.state === 'out' && JSON.parse(x.plain).proofs.length <= 32 && K.noteOf({ j: JSON.parse(x.plain), text: x.plain })),
      'A6  $245.75 (33 pieces of at most $10.24): two deposits, each a note the card reads', JSON.stringify({ r, rows: raw.map((x) => [x.state, x.plain && JSON.parse(x.plain).proofs.length]) }));
  }

  /* E: a take-back the mint refuses once (finding 2): kept, its pieces asked again, out again, and tried again; back only once the money
   * is here */
  if (want('E')) {
    const c = pg({ words: OTHER_WORDS });
    await fundAt(c, CARDM, 1000);
    const code = codeOf(CARDM, fakeKeys(c));
    c.W._qrPayDay = today() - 16;
    c.W._qrpBackWaits = [0];
    await c.W.qrPay(code, 256, { unit: 'sat' });
    const mid = await bal(c);
    c.mints[CARDM].refuseSwaps(1, 400, 'Witness is missing or locktime not expired');
    await c.W.qrPayCatchUp();
    const s1 = rows(c)[0].state;
    await c.W.cardSettle().then(() => {}, () => {});
    await c.W.qrPayCatchUp();
    const s2 = rows(c)[0].state;
    ok(s1 !== 'back' && s2 === 'out' && (await bal(c)) === mid, 'E1  refused once: never marked back while its money is still at the mint; out again, to be tried again', s1 + ' then ' + s2);
    for (let i = 0; i < 2; i++) { await c.W.cardSettle().then(() => {}, () => {}); await c.W.qrPayCatchUp(); }
    ok(rows(c)[0].state === 'back' && (await bal(c)) === mid + 256, 'E2  tried again: the money comes back, and only then is it back', rows(c)[0].state + ' ' + mid + ' -> ' + (await bal(c)));
  }

  /* C: a payment at another mint than the phone's (finding 3): its mint visited when due, the take-back made there, the phone home */
  if (want('C')) {
    const c = pg({ words: OTHER_WORDS });
    await fundAt(c, HOME, 3000);
    await fundAt(c, CARDM, 1000);
    const code = codeOf(CARDM, fakeKeys(c));
    c.W._qrPayDay = today() - 16;
    await c.W.qrPay(code, 256, { unit: 'sat' });
    await c.W.connect(HOME, null, null, { remember: true });
    await c.W.qrPayCatchUp();
    for (let i = 0; i < 40 && canon(c.W.mintUrl) !== HOME; i++) await wait(25);
    const st = rows(c)[0].state;
    ok(st === 'back' && canon(c.W.mintUrl) === HOME, 'C1  L passed and the phone at its own mint: the card’s mint is visited, the money taken back, the phone home again', st + ' at ' + c.W.mintUrl);
    await c.W.connect(CARDM, null, null, { remember: false });
    ok((await bal(c)) >= 1000 - 256 + 256 - 2, 'C2  and the money is in this phone’s balance at that mint', String(await bal(c)));
    await c.W.connect(HOME, null, null, { remember: true });
  }

  /* D: the phone's clock (finding 4): a month ahead for one look marks nothing late; a deposit made with the phone's clock weeks
   * ahead is dated by the mint's */
  if (want('D')) {
    const c = pg({ words: OTHER_WORDS });
    await fundAt(c, CARDM, 1000);
    const code = codeOf(CARDM, fakeKeys(c));
    c.W._qrPayDay = today() - 16;
    await c.W.qrPay(code, 256, { unit: 'sat' });
    c.W._qrPayDay = undefined;
    const mid = await bal(c);
    const D = c.window.Date; const real = D.now;
    D.now = () => real.call(D) + 30 * 86400000;
    await c.W.qrPayCatchUp();
    const s1 = rows(c)[0].state;
    D.now = real;
    await c.W.qrPayCatchUp();
    const s2 = rows(c)[0].state;
    ok(s1 !== 'late' && s2 === 'back' && (await bal(c)) === mid + 256, 'D1  a clock a month ahead for one look: nothing late, and the take-back still runs in its window', s1 + ' then ' + s2 + ', ' + mid + ' -> ' + (await bal(c)));
    D.now = () => real.call(D) + 20 * 86400000;
    const r = await c.W.qrPay(code, 64, { unit: 'sat' }).then((x) => x, (e) => ({ err: e.message }));
    D.now = real;
    const row = rows(c).find((x) => x.id === r.id) || {};
    ok(!r.err && row.day === today() && row.L === (today() + 15) * DAY, 'D2  paid with the phone’s clock 20 days ahead: dated by the mint’s day, L two weeks from the mint’s now', JSON.stringify({ err: r.err, day: row.day, today: today() }));
    /* H7 (outside review of Build 31): the note goes to the mint's day's box too, not the phone's: 20 days ahead it sat in a box the card
     * would not read until that day, past L. And a note not yet taken is posted again by the mint's time, not given up by the phone's. */
    const pure = c.W._qr();
    const lastPost = (c.phone.qrPosts || [])[(c.phone.qrPosts || []).length - 1] || {};
    ok(lastPost.box === pure.boxOf(row.V, today()).box, 'D3  and its note went to the box of the mint’s day, not the phone’s', JSON.stringify({ box: lastPost.box }));
    const all = rows(c).map((x) => (x.id === r.id ? Object.assign({}, x, { posted: 0 }) : x));
    c.storage.setItem('foxy.qrpay', JSON.stringify(all));
    const posts0 = (c.phone.qrPosts || []).length;
    D.now = () => real.call(D) + 20 * 86400000;
    // (any answer from the mint brings its time, as the catch-up's own requests do before it posts)
    await c.W.nativeRequest({ endpoint: CARDM + '/v1/info', method: 'GET', foxyFresh: true }).then(null, () => null);
    const reposted = await c.W._qrPay().post();
    D.now = real;
    const again = (c.phone.qrPosts || []).slice(posts0);
    ok(reposted === 1 && again.length === 1 && again[0].box === pure.boxOf(row.V, today()).box,
      'D4  a note not yet taken, the phone’s clock 20 days ahead: posted again by the mint’s time, to the mint’s day', JSON.stringify({ reposted, n: again.length }));
  }

  /* M11 (outside review of Build 31): the mint's clock is read from good answers only, and one reading far from this phone's is not
   * believed alone. At 68b3f450 any answer's Date was noted, and one far ahead marked a payer's refund 'late' (the money went to the
   * card). A deposit dated today: L is fifteen days on, 'late' twenty-nine. */
  if (want('D')) {
    const c = pg({ words: OTHER_WORDS });
    await fundAt(c, CARDM, 1000);
    const code = codeOf(CARDM, fakeKeys(c));
    await c.W.qrPay(code, 128, { unit: 'sat' });
    const ahead = 40 * DAY * 1000;
    // the next `n` answers of the mint carry a Date forty days ahead; the rest the real time
    const farFor = (n) => { let left = n; Object.defineProperty(c, 'mintAhead', { configurable: true, get: () => (left-- > 0 ? ahead : 0) }); };
    const mintNow = () => c.W._qrPay().mintNow(CARDM);
    await c.W.nativeRequest({ endpoint: CARDM + '/v1/info', method: 'GET', foxyFresh: true }).then(null, () => null);
    farFor(2);
    for (let i = 0; i < 2; i++) await c.W.nativeRequest({ endpoint: CARDM + '/v1/none-such', method: 'GET', foxyFresh: true }).then(null, () => null);
    const t5 = mintNow();
    ok(t5 !== null && Math.abs(t5 - Date.now()) < DAY * 1000, 'D5  two error answers with a Date forty days ahead: not read as the mint’s clock', String(t5 && Math.round((t5 - Date.now()) / 86400000)));
    farFor(1);
    await c.W.qrPayCatchUp();
    const s6 = rows(c)[0].state;
    ok(s6 !== 'late', 'D6  one good answer forty days ahead, alone (the one the look reads): not believed, the refund not given up', s6);
  }

  /* G: at a mint that charges input fees (finding 8): the deposit is made (exactOut), a claim of all its pieces leaves the amount, and
   * what the confirmation shows is what left the balance */
  if (want('G')) {
    const c = pg({ words: OTHER_WORDS, feePpk: 100 });
    await fundAt(c, CARDM, 3000);
    const code = codeOf(CARDM, fakeKeys(c));
    const q = c.W.qrPayQuote(code, 500, 'sat');
    const before = await bal(c);
    const r = await c.W.qrPay(code, 500, { unit: 'sat' }).then((x) => x, (e) => ({ err: e.message }));
    const spent = before - (await bal(c));
    const row = rows(c)[0] || {};
    ok(!r.err && row.state === 'out' && row.total - Math.ceil(row.pieces.length * 100 / 1000) === 500 && row.total > 500,
      'G1  at a fee mint: the deposit carries its claim’s fee, and a claim of all of it leaves 500', JSON.stringify({ err: r.err, state: row.state, total: row.total, pieces: row.pieces }));
    ok(500 + (q.total - 500) + q.fee === spent, 'G2  PAYING on the confirmation is what left the balance', JSON.stringify({ total: q.total, fee: q.fee, spent }));
  }

  /* U: a dollar deposit's fee reserve is the dollar keyset's fee (finding 7) */
  if (want('U')) {
    const c = pg({ words: OTHER_WORDS, mints: { [HOME]: null, [CARDM]: null } });
    c.mints[HOME] = fakeMint(c.window, { p2pk: true, fill: 7 });
    c.mints[CARDM] = fakeMint(c.window, { p2pk: true, fill: 9, units: ['sat', 'usd'], usdFeePpk: 200 });
    await c.W.connect(CARDM, null, null, { remember: true });
    await c.W.claim((await c.W.invoice(3000, '', { unit: 'usd' })).hash);
    const code = codeOf(CARDM, fakeKeys(c));
    const q = c.W.qrPayQuote(code, 1500, 'usd');
    const r = await c.W.qrPay(code, 1500, { unit: 'usd' }).then((x) => x, (e) => ({ err: e.message }));
    const row = rows(c)[0] || {};
    ok(q.reserve > 0 && !r.err && row.state === 'out' && row.total - Math.ceil(row.pieces.length * 200 / 1000) === 1500,
      'U1  $15.00 at a dollar fee of 200 ppk: its reserve is that fee, and a claim of all of it leaves $15.00', JSON.stringify({ reserve: q.reserve, err: r.err, total: row.total, pieces: row.pieces }));
  }

  /* M: the card's mint asked before money moves (finding 9): no locks (NUT-11), no pay; a mint never used is said */
  if (want('M')) {
    const NOLOCK = 'https://nolock.test';
    const c = pg({ words: OTHER_WORDS });
    c.mints[NOLOCK] = fakeMint(c.window, { fill: 3 });
    await fundAt(c, HOME, 1000);
    const keys = fakeKeys(c);
    const no = await c.W.qrPayMintCheck(codeOf(NOLOCK, keys), 'sat').then(() => 'ok', (e) => e.message);
    ok(/can’t hold/.test(no), 'M1  a code naming a mint with no locks (NUT-11): refused before anything crosses', no);
    const yes = await c.W.qrPayMintCheck(codeOf(CARDM, keys), 'sat').then((x) => x, (e) => ({ err: e.message }));
    ok(yes && yes.host === 'forge.test' && yes.used === false, 'M2  a mint that can hold it, never used here: its host, and said never used', JSON.stringify(yes));
    const usd = await c.W.qrPayMintCheck(codeOf(CARDM, keys), 'usd').then(() => 'ok', (e) => e.message);
    ok(/can’t hold/.test(usd), 'M3  dollars to a mint with no dollar keyset: refused', usd);
  }

  /* S5: a host in capitals, and the scheme, read in small letters (URLs are case-blind there) */
  {
    const c = kitPage({});
    const keys = fakeKeys(c);
    const frag = codeOf('https://x.test', keys).split('#')[1];
    const up = c.W.qrPayRead('HTTPS://FORGE.FLASHAPP.ME/c#' + frag);
    ok(up && up.mint === 'https://forge.flashapp.me' && up.page === 'https://forge.flashapp.me/c' && c.W.classify('https://FORGE.flashapp.me/c#' + frag) === 'qrcard',
      'S5  a host in capitals is read in small letters', JSON.stringify(up));
  }

  console.log(failed ? failed + ' check(s) failed, ' + passed + ' passed' : 'all ' + passed + ' checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
