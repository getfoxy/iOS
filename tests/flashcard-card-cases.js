'use strict';
/* flashcard-card-cases.js: rules of the 2.3 card that a recording does not reach, each a short conversation with a
 * fixed expected answer, run against any card that answers APDUs.
 *
 * tests/flashcard-model.js runs them against the model (tests/flashcard-card.js), and tests/flashcard-applet.js
 * against the applet itself over the line bridge, so the expected answers are the applet's and the model is held to
 * them in every check-all. Every case runs on both: the clock's are walked along real block headers.
 *
 *     await runCases({ fresh, ok, CT })
 *       fresh(): a new card out of its packet, { send(apdu) -> answer hex, tap() }, already in the field
 *       ok(good, name, detail): the suite's own
 *       CT: the page's CashuTS (points)
 *
 *     const K = caseKit(CT)   // what the cases make cards with, for the other two files: pieces, keysets, a mint's answers
 */
const crypto = require('crypto');
const { p256Public, p256Sign } = require('./harness');

const hex = (b) => Buffer.from(b).toString('hex');
const u32 = (n) => ('00000000' + (n >>> 0).toString(16)).slice(-8);
const u16 = (n) => ('0000' + (n & 0xffff).toString(16)).slice(-4);
const byte = (v) => ('0' + (v & 0xff).toString(16)).slice(-2);
const lc = (h) => byte(h.length / 2) + h;
const sha256 = (b) => crypto.createHash('sha256').update(b).digest();
const SELECT = '00a404000bf04341534855434152440100';
const PIN = '31323334';
const OWNER_D = 0xfacen, OWNER = p256Public(OWNER_D);
const OWNER2_D = 0xbeadn, OWNER2 = p256Public(OWNER2_D);
const N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141n;
const WEEK = 604800;
// a real block header, as the network carries it, and its time: it meets the floor built into the applet
const TIP = '00c02133b973a14eab498ae41fd2054685e7250b36c4bd758ca801000000000000000000ba4fd6d57bfebf73fcf0552a92d5430b78b735cf59c6c58243b2fc48d4669b5a75dcc96af01e021736a8ee8c';
const TIP_TIME = Buffer.from(TIP, 'hex').readUInt32LE(68);
// twelve mainnet block headers, 180 blocks apart, each more than a day after the one before
const CHAIN = [
  '00000038764910efec7641bbc70ce4fc5f2669cf48f4dbcb7e0502000000000000000000180a1fb181e4643d64b60ced12b8ea75ff2f2b14de2d4c2a8b7009101402a1ffc96bbb6ac51e02173afa2094',
  '00e06e2a0af12f4fd2d71ab114983cbcae50975108959e4dfa4a000000000000000000007d26a410097e7c4eb91470bf08829048a535de64e919ec10515471838b5f0f84e3f0bc6ac51e021778cecdbb',
  '00600b245332430a9c506987b0bdbcad5dcc5e66e150f2aedddc00000000000000000000019a8bb1e80fe7668f513deec1e8e7c53957a7e1e5cba1bc56e0f88c2e660ca060acbe6ac51e02170bf35bdb',
  '0060032054c36edc4f0d4156e7f4174a2784475ffb593f23ea4d000000000000000000007f0ad654f9efbeb798f573e4626ae0aa76e0c74c6bfdfb2bbac77ba1faf004959769c06ac51e0217a75e31c2',
  '0020c72341da3ad13dcd8e8ff86902971e09d2cad0a5dab2063a01000000000000000000d7942a88ed1f640878ad711dc5d8a017d8fc3efde556a7c3b5f500937f77a85aad44c26af01e0217a2612677',
  '00a09c288ee19a40ff7f7fd44b529b0cf1f0c0d360d97af9b54c00000000000000000000aa4e8b4af8a3fb85ac9954f5ab962735c3753b249ffbfb633d5753e0bac18a00fe99c36af01e0217391db030',
  '00a0022007c083a2d48e1b7d79501132a0eb0645de98f51d6402010000000000000000004b30462a81bb20e402746d38be13f4b981a811deaee49b537fec84d69883b8e81a22c56af01e02174bb70a36',
  '000000247534213e9436bd638d0b375dd5c7074541346dfd42da010000000000000000001afde969b6fbca4e819ad56bc46d70f34616ca7399dbeb02b412f33d0273ef5f4a98c66af01e021770a98fe1',
  '00208e232741b1d7b5ecaab1c233cae7acda24233878910fc0600000000000000000000057e8c01edda6f566b9db5928fad02535b6c16d58923de79b7a1cd95c5af15d86b23ec86af01e02174023f9fe',
  '0080e92131f8a4e74c871b6eb2f7993c325b852c668ce832045201000000000000000000966f2f703fbe594069e3872c0f2256c1d26ae353ae5c969a3f46e078e19a6dfacaebc96af01e0217293e4b19',
  '00e0ff3fc81f28235b97dccf4100141a66441997e8a9d11e4add00000000000000000000e75df58c5e5ba5c0cae98d574748b2fe6738376105cb024bad0cf4eaa0ac76ba6b74cb6af01e021761aa0196',
  '00c0982393d11d01ce3623e775eb87f8f29d9e607bc98779db0602000000000000000000939a3be21aa361da579fa2578895413d925c780a5667f7b9fcf7a4c279648496a8eccc6af01e021776150c1e',
];

/* What a card is made with here. `G` the generator; `piece` a piece of 81 bytes whose C is a point of the curve; `record` a
 * SET_CARD record whose refund key is R = refundD * G (or the one given); `mintKeyset` a mint's keyset whose keys are known,
 * with the APDUs that teach it to a card and show one of its keys; `mintAnswer` a mint's answer for a blinded message
 * (C_, K, e, s, as LOAD_CHANGE takes it). */
function caseKit(CT) {
  const G = CT.pointFromHex('0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798');
  const scalarOf = (text) => BigInt('0x' + sha256(Buffer.from(text)).toString('hex')) % N;
  const piece = (keyset, amount, nonce, date) => keyset + u32(amount) + nonce + G.multiply(scalarOf(nonce) || 1n).toHex(true) + u32(date || 0);
  const refundD = scalarOf('refund');
  const REFUND = G.multiply(refundD).toHex(true);
  const record = (unit, refund, mint, design) => byte(unit || 0) + (refund === undefined ? REFUND : refund) + '00'.repeat(65)
    + lc(hex(Buffer.from(mint || 'https://mint.test'))) + (design || '');
  const mintAnswer = (k, Bhex) => {
    const B = CT.pointFromHex(Bhex), K = G.multiply(k), C = B.multiply(k), r = 0x13579bdfn;
    const e = BigInt('0x' + sha256(Buffer.from([G.multiply(r), B.multiply(r), K, C].map((q) => q.toHex(false).toLowerCase()).join(''), 'utf8')).toString('hex'));
    return C.toHex(false) + K.toHex(false) + e.toString(16).padStart(64, '0') + ((r + e * k) % N).toString(16).padStart(64, '0');
  };
  /* A keyset of `n` keys, amounts 1, 2, 4 and on, the key of 2^i being (seed + i + 1) * G; its ID of version 0 (the keys end to end)
   * or 1 (amount:key joined by commas, then the unit's tail). `teach`: the KEYSET_KEYS APDUs, the last answered with `answer`;
   * show(k, i, more): the APDU that shows opening k's key to be key i (`more`: another key, and a keyset); keyOf(amount): { k, K }. */
  const mintKeyset = (seed, n, version, unit) => {
    const keys = Array.from({ length: n }, (_, i) => { const k = BigInt(seed) + BigInt(i) + 1n; return { amount: 2 ** i, k, K: G.multiply(k).toHex(true) }; });
    const wire = keys.map((x) => x.amount.toString(16).padStart(16, '0') + x.K);
    const tail = version === 1 ? '|unit:' + (unit ? 'usd' : 'sat') : '';
    const hash = version === 1
      ? sha256(Buffer.from(keys.map((x) => x.amount + ':' + x.K).join(',') + tail)).toString('hex')
      : sha256(Buffer.from(keys.map((x) => x.K).join(''), 'hex')).toString('hex');
    const id = byte(version || 0) + hash.slice(0, 14);
    const answer = version === 1 ? '01' + hash : id;
    const leaves = wire.map((w) => sha256(Buffer.from('00' + w, 'hex')));
    let size = 1;
    while (size < leaves.length) size *= 2;
    const levels = [leaves.concat(Array.from({ length: size - leaves.length }, () => sha256(Buffer.from([2]))))];
    while (levels[levels.length - 1].length > 1) {
      const low = levels[levels.length - 1], up = [];
      for (let i = 0; i < low.length; i += 2) up.push(sha256(Buffer.concat([Buffer.from([1]), low[i], low[i + 1]])));
      levels.push(up);
    }
    const teach = ['b0380000' + lc(id + hex(Buffer.from(tail)))];
    for (let i = 0; i < wire.length; i += 6) teach.push('b0380100' + lc(wire.slice(i, i + 6).join('')));
    teach.push('b0380200');
    const show = (k, i, more) => {
      const path = levels.slice(0, -1).map((level, h) => hex(level[(i >> h) ^ 1])).join('');
      return 'b0380300' + lc(byte(k) + byte(i) + byte(levels.length - 1) + path + (more || ''));
    };
    return { id, answer, keys, teach, show, keyOf: (amount) => keys.find((x) => x.amount === amount) };
  };
  return { G, piece, record, REFUND, refundD, mintAnswer, mintKeyset, scalarOf };
}

async function runCases(opts) {
  const { fresh, ok, CT } = opts;
  // a card that enters a keyset in no entry at its teaching, not the older file that answers 6A88 to it
  const entered = opts.teachEntered === true;
  const { G, piece, record, REFUND, refundD, mintAnswer, mintKeyset } = caseKit(CT);
  const say = async (card, apdu) => { const r = await card.send(apdu); return { sw: r.slice(-4), data: r.slice(0, -4) }; };
  const owner = async (card, label, ins, p1, p2, value, d) => {
    const n = (await say(card, 'b044000010')).data;
    const sig = p256Sign(d || OWNER_D, Buffer.concat([Buffer.from('CashuCard/' + label), Buffer.from(n, 'hex'), Buffer.from(value, 'hex')]));
    return say(card, 'b0' + ins + p1 + p2 + lc(lc(sig) + value));
  };
  const again = async (card, pin) => { await card.tap(); await say(card, SELECT); if (pin) await say(card, 'b0400000' + lc(pin === true ? PIN : pin)); };
  // the same command asked again and again until it is not 6A98: the answer and how many askings it took
  const hold = async (card, apdu, most) => {
    let r, n = 0;
    for (;;) { r = await say(card, apdu); n += 1; if (r.sw !== '6a98' || n >= (most || 70)) break; }
    return Object.assign(r, { askings: n });
  };
  // a claim: the owner's key, asked for until it goes through or is refused
  const claim = (card, key) => hold(card, 'b0430000' + lc(key || OWNER), 8);
  // a card set up: the PIN, a sat record with the refund key, this owner claimed in the first set-up (`header`: an anchor); then a new tap with the PIN given
  const setUp = async (header, rec) => {
    const card = await fresh();
    await say(card, SELECT);
    await say(card, 'b0410000' + lc(PIN));
    await say(card, 'b0400000' + lc(PIN));
    await say(card, 'b0320000' + lc(rec || record(0)));
    await claim(card, OWNER + (header || ''));
    await again(card, true);
    return card;
  };
  const load = (card, pieces, unit) => say(card, 'b03000' + (unit === undefined ? '02' : '03') + lc((unit === undefined ? '' : byte(unit)) + pieces.join('')));
  const teach = async (card, ks) => { let r; for (const a of ks.teach) r = await say(card, a); return r; };
  // a payment of these places (P1 bit 1, and bit 0 for `units`), an output of 1, and the card's own change (amounts, K, keyset); the askings counted
  const pay = async (card, slots, change, K, keyset, units) => {
    const b = await say(card, 'b022' + (units ? '03' : '02') + '00' + lc(slots.map(byte).join('')));
    if (b.sw !== '9000') return { sw: b.sw };
    await say(card, 'b0230000' + lc(u32(1) + '02' + sha256(Buffer.from('out')).toString('hex')));
    const B = [];
    for (const amount of (change ? [].concat(change) : [])) {
      const c = await say(card, 'b0260000' + lc(u32(amount) + K + keyset));
      if (c.sw !== '9000') return { sw: c.sw };
      B.push(c.data);
    }
    let waits = 0, s;
    for (;;) { s = await say(card, 'b0240000'); if (s.sw === '9000' && s.data === '0001') { waits += 1; continue; } break; }
    return { sw: s.sw, waits, B: B[0], all: B, begun: b.data, sig: s.data };
  };
  const info = async (card, p1) => (await say(card, 'b001' + byte(p1) + '0000')).data;
  const KS = mintKeyset(100, 8, 0);
  const KU = mintKeyset(200, 8, 1, 1), KU2 = mintKeyset(300, 8, 1, 1), KU3 = mintKeyset(400, 8, 1, 1), KU4 = mintKeyset(500, 8, 1, 1);
  const nonce = (tag) => sha256(Buffer.from('nonce ' + tag)).toString('hex');

  /* The other unit is counted at the rate rounded up: 1 cent at 150 sats to the dollar is 2 sats against the day. */
  {
    const card = await setUp();
    await owner(card, 'set-limit', '34', '00', '00', u32(1000) + u32(0) + u32(0) + '07' + u32(150));
    ok((await owner(card, 'load', '45', '00', '00', '')).sw === '6200', 'cases: ALLOW_LOAD gives the grant and answers 6200, opening no load');
    ok((await load(card, [piece(KU.id, 1, nonce('a1'))], 1)).sw === '9000', 'cases: a cent loaded with the PIN and the holder’s say');
    await again(card, true);
    ok((await say(card, 'b0220200' + lc('00'))).sw === '6a9b', 'cases: the other unit with P1 bit 0 not set (a reader that reads no units): 6A9B');
    const r = await pay(card, [0], null, null, null, true);
    ok(r.sw === '9000' && (await info(card, 0)).substr(50, 8) === u32(2), 'cases: a payment of 1 cent at 150 sats to the dollar counts 2 sats against the day (rounded up)', r.sw + ' ' + (await info(card, 0)).substr(50, 8));
    const log = (await say(card, 'b018000000')).data;
    ok((parseInt(log.substr(52, 2), 16) & 0x20) === 0x20 && log.substr(40, 8) === u32(1), 'cases: the tap’s log entry is of the other unit (flags bit 5), what was signed for in its own unit', log.slice(32, 60));
    ok((await info(card, 3)).substr(88, 8) === u32(0), 'cases: the rate is said to nobody without the owner’s grant (GET_INFO P1 = 3 bytes 44 to 47)');
    // and the last payment's unit, the other, lets a new keyset of that unit in under the PIN alone
    ok((await info(card, 3)).substr(100, 2) === 'a0', 'cases: the last payment was of the other unit (GET_INFO P1 = 3 byte 50: A0)');
    ok((await load(card, [piece(KU2.id, 5, nonce('a2'))], 1)).sw === '9000', 'cases: so a new keyset of dollars goes on under the PIN alone');
    ok((await load(card, [piece(KU3.id, 5, nonce('a3'))], 1)).sw === '9000', 'cases: and a second unmarked one');
    ok((await load(card, [piece(KU4.id, 5, nonce('a4'))], 1)).sw === '6a9c', 'cases: but not a third unmarked entry, the reclaim having freed only the spent keyset’s: 6A9C');
    await owner(card, 'load', '45', '00', '00', '');
    ok((await info(card, 3)).substr(88, 8) === u32(150), 'cases: and the rate is said to the owner’s grant');
    await again(card, false);
    ok((await info(card, 3)).substr(100, 2) === '00' && (await info(card, 0)).substr(42, 16) === '00'.repeat(8), 'cases: to a reader with no PIN and no grant the last unit and the day are zeros');
  }
  /* SET_CARD forgets the last payment's unit. */
  {
    const card = await setUp();
    await owner(card, 'set-limit', '34', '00', '00', u32(0) + u32(0) + u32(0) + '07' + u32(150));
    await owner(card, 'load', '45', '00', '00', '');
    await load(card, [piece(KU.id, 7, nonce('b1'))], 1);
    await again(card, true);
    await pay(card, [0], null, null, null, true);
    await say(card, 'b0310000');
    const before = (await info(card, 3)).substr(100, 2);
    const set = await owner(card, 'set-card', '32', '00', '00', record(0));
    ok(before === 'a0' && set.sw === '9000' && (await info(card, 3)).substr(100, 2) === '00', 'cases: a new record forgets the last payment’s unit', before + ' ' + set.sw);
  }
  /* The rollover budget: 1 to 30, and 31 is refused; the eighteenth byte, the no-PIN window's switch, is 0 or 1. */
  {
    const card = await setUp();
    ok((await owner(card, 'set-limit', '34', '00', '00', u32(0) + u32(0) + u32(0) + '1e')).sw === '9000' && (await say(card, 'b016000000')).data.substr(154, 2) === '1e', 'cases: a budget of 30 is taken, and GET_CARD byte 77 says it');
    ok((await owner(card, 'set-limit', '34', '00', '00', u32(0) + u32(0) + u32(0) + '1f')).sw === '6a80', 'cases: 31 is 6A80');
    ok((await owner(card, 'set-limit', '34', '00', '00', u32(0) + u32(0) + u32(0) + '07' + u32(0) + '02')).sw === '6a80', 'cases: an eighteenth byte of 2 is 6A80');
    ok((await owner(card, 'set-limit', '34', '00', '00', u32(0) + u32(0) + u32(0) + '07' + u32(0) + '01')).sw === '9000' && (await say(card, 'b016000000')).data.substr(174, 2) === '01',
      'cases: an eighteenth byte of 1 (no window of 24 hours) is taken, and GET_CARD byte 87 says it');
  }
  /* The floor: every payment waits three askings before its own; the allowance spent to the last sat; a second payment in the time
   * in the field waits as one over the limit, but not under the owner's grant. */
  {
    const card = await setUp();
    await owner(card, 'set-limit', '34', '00', '00', u32(0) + u32(100) + u32(30));
    await load(card, [piece(KS.id, 30, nonce('c1')), piece(KS.id, 8, nonce('c2')), piece(KS.id, 8, nonce('c3'))]);
    await again(card, false);
    const r = await pay(card, [0]);
    ok(r.sw === '9000' && r.waits === 3, 'cases: a payment with no PIN of exactly the allowance is signed, after the floor of three askings', r.sw + ' ' + r.waits);
    ok((await info(card, 4)).substr(102, 8) === u32(0) && (await info(card, 1)).substr(76, 8) === u32(30), 'cases: the no-PIN window’s start is said only to a reader told (GET_INFO P1 = 4), its count to anyone');
    await again(card, true);
    const four = await info(card, 4);
    ok(four.length === 118 && four.substr(110, 4) === 'ff03' && four.substr(114, 4) === u16(300 - 3),
      'cases: GET_INFO P1 = 4 is 59 bytes, the profiles FF 03, and the pieces it will still load today (300 less 3)', four.slice(100));
    const first = await pay(card, [1]);
    const slowed = await pay(card, [2]);
    ok(first.waits === 3 && slowed.sw === '9000' && slowed.waits === 13, 'cases: a second payment in the time in the field waits ten askings past the floor', first.waits + ' ' + slowed.waits);
    await load(card, [piece(KS.id, 8, nonce('c4'))]);
    await owner(card, 'load', '45', '00', '00', '');
    const granted = await pay(card, [3]);
    ok(granted.sw === '9000' && granted.waits === 3, 'cases: and only the floor with the owner’s grant in the tap', String(granted.waits));
  }
  /* The card's change in a keyset taught; the key shown by anyone; LOAD_CHANGE under the bound key's other half (the same x, the
   * other parity), with a proof that holds for it: 6A80. And the reclaim keeps the entry of a keyset an owed opening names. */
  {
    const card = await setUp();
    await load(card, [piece(KS.id, 64, nonce('d1'))]);
    const kk = KS.keyOf(16);
    ok((await pay(card, [0], 16, kk.K, KS.id)).sw === '6a9f', 'cases: change in a keyset whose keys the card was not taught: 6A9F');
    await again(card, true);
    if (!entered) {
      ok((await say(card, 'b0380000' + lc(KS.id.slice(0, 2) + 'ff'.repeat(7)))).sw === '6a88', 'cases: KEYSET_KEYS begun for a keyset in no entry: 6A88');
      ok((await say(card, 'b0380000' + lc(KU.id + hex(Buffer.from('|unit:usd'))))).sw === '6a88', 'cases: and for one the card holds no piece of: 6A88');
    }
    if (entered) {
      // (a keyset in no entry is entered at its teaching, before any piece of it: taught, it is marked taught, 42; another command gives a begun one up)
      const fresh2 = await setUp();
      ok((await say(fresh2, 'b0380000' + lc(KS.id.slice(0, 2) + 'ff'.repeat(7)))).sw === '9000', 'cases: KEYSET_KEYS begun for a keyset in no entry enters it: 9000');
      const none = await setUp();
      const taught0 = await teach(none, KS);
      ok(taught0.sw === '9000' && taught0.data === KS.answer && (await say(none, 'b016020000')).data === '01' + KS.id + '42',
         'cases: and a keyset taught before any piece of it is on the card is entered taught: its ID answered, its entry marked (state 42)', taught0.sw);
    }
    ok((await say(card, KS.teach[1])).sw === '6985', 'cases: keys with no teaching begun: 6985');
    await say(card, KS.teach[0]);
    ok((await say(card, 'b0380100' + lc(u32(0) + u32(2) + KS.keys[1].K))).sw === '6a80', 'cases: a first key of version 00 that is not of 1: 6A80, the teaching given up');
    ok((await say(card, KS.teach[1])).sw === '6985', 'cases: and the keys after it find no teaching');
    const taught = await teach(card, KS);
    ok(taught.sw === '9000' && taught.data === KS.answer, 'cases: the keyset taught: its ID answered', taught.sw + ' ' + taught.data);
    ok((await say(card, 'b016020000')).data === '01' + KS.id + '42', 'cases: and its entry marked (GET_CARD P1 = 2: state 42)');
    ok((await pay(card, [0], 16, kk.K, KS.id.slice(0, 14) + '00')).sw === '6a9f', 'cases: change in a keyset in no entry: 6A9F');
    await again(card, true);
    ok((await say(card, 'b0260000' + lc(u32(16) + kk.K + KS.id))).sw === '6985', 'cases: change with no payment begun: 6985');
    await say(card, 'b0220200' + lc('00'));
    ok((await say(card, 'b0260000' + lc(u32(16) + kk.K))).sw === '6700', 'cases: change of 37 bytes, as before a keyset was named: 6700');
    await say(card, 'b0220200' + lc('00'));
    ok((await say(card, 'b0260000' + lc(u32(65) + kk.K + KS.id))).sw === '6a80', 'cases: change past the pieces: 6A80');
    await say(card, 'b0220200' + lc('00'));
    ok((await say(card, 'b0230000' + lc(u32(60) + kk.K))).sw === '9000' && (await say(card, 'b0260000' + lc(u32(16) + kk.K + KS.id))).sw === '6a80', 'cases: outputs and change past the pieces together: 6A80');
    const r = await pay(card, [0], 16, kk.K, KS.id);
    ok(r.sw === '9000', 'cases: change of 16 in the keyset taught, bound to its key', r.sw);
    await say(card, 'b0310000');
    const table = (await say(card, 'b016020000')).data;
    ok(table === '01' + KS.id + '42', 'cases: CLEAR_SPENT’s reclaim keeps the entry an owed opening names', table);
    await again(card, false);
    const n = parseInt((await say(card, 'b019000000')).data.slice(2, 4), 16);
    ok((await say(card, 'b027' + byte(n) + '00' + lc(mintAnswer(kk.k, r.B)))).sw === '6a86', 'cases: LOAD_CHANGE without P2 bit 1: 6A86');
    ok((await say(card, 'b027' + byte(n) + '02' + lc(mintAnswer(kk.k, r.B)))).sw === '6a9f', 'cases: LOAD_CHANGE before the key is shown: 6A9F');
    ok((await say(card, KS.show(n, 3))).sw === '6a80', 'cases: a key shown by the path of another amount: 6A80');
    const showData = KS.show(n, 4).slice(10);
    ok((await say(card, 'b0380300' + lc(showData + 'aa'))).sw === '6700', 'cases: a path with a byte too many: 6700');
    ok((await say(card, KS.show(n, 4, KS.keys[5].K))).sw === '6982', 'cases: binding the opening to another key with no PIN: 6982');
    ok((await say(card, KS.show(n, 4))).sw === '9000', 'cases: the bound key shown by its path, with no PIN');
    ok((await say(card, 'b027' + byte(n) + '02' + lc(mintAnswer(N - kk.k, r.B)))).sw === '6a80', 'cases: the mint’s answer under the bound key’s negation, its proof good for that key: 6A80');
    const got = await say(card, 'b027' + byte(n) + '02' + lc(mintAnswer(kk.k, r.B)));
    ok(got.sw === '9000' && got.data.substr(4, 16) === KS.id && got.data.substr(20, 8) === u32(16), 'cases: and under the bound key the piece goes on in the keyset named', got.data.slice(0, 28));
  }
  /* The change a day counted is given back when it comes home. */
  {
    const card = await setUp();
    await owner(card, 'set-limit', '34', '00', '00', u32(100));
    await load(card, [piece(KS.id, 64, nonce('r1'))]);
    await again(card, true);
    await teach(card, KS);
    const kk = KS.keyOf(16);
    const r = await pay(card, [0], 16, kk.K, KS.id);
    const spent = (await info(card, 0)).substr(50, 8);
    await again(card, false);
    await say(card, KS.show(0, 4));
    const back = await say(card, 'b0270002' + lc(mintAnswer(kk.k, r.B)));
    await say(card, 'b0400000' + lc(PIN));
    ok(spent === u32(64) && back.sw === '9000' && (await info(card, 0)).substr(50, 8) === u32(48), 'cases: the day counts the pieces whole, and gives the change back when it is loaded', spent + ' ' + back.sw);
  }
  /* Keys per load: the reader's word on every load and payment (P2 bit 1, P1 bit 1), the keys of a date (GROUP_KEYS, SPEND_ALL_BEGIN),
   * a dated piece on a card with no refund key. */
  {
    const card = await setUp();
    ok((await say(card, 'b0300000' + lc(piece(KS.id, 8, nonce('e1'))))).sw === '6a86', 'cases: LOAD_PROOF with P2 0, a piece locked to the card key alone: 6A86');
    ok((await say(card, 'b0300001' + lc('00' + piece(KS.id, 8, nonce('e1'))))).sw === '6a86', 'cases: and with P2 1: 6A86');
    ok((await say(card, 'b0300006' + lc(piece(KS.id, 8, nonce('e1'))))).sw === '6b00', 'cases: P2 with a bit past bit 1: 6B00');
    ok((await load(card, [piece(KS.id, 8, nonce('e1')), piece(KS.id, 4, nonce('e2'), 1900000000)])).data === '0001', 'cases: an undated piece and a dated one, under the keys of their dates');
    ok((await say(card, 'b0220000' + lc('00'))).sw === '6a86', 'cases: SPEND_ALL_BEGIN without P1 bit 1: 6A86');
    const keys0 = await say(card, 'b01d0000' + lc(u32(0)));
    const keysD = await say(card, 'b01d0000' + lc(u32(1900000000)));
    ok(keys0.sw === '9000' && keys0.data.length === 196 && keys0.data.slice(130) === '00'.repeat(33) && keysD.data.slice(130) !== '00'.repeat(33) && keysD.data.slice(130) !== REFUND,
      'cases: GROUP_KEYS with the PIN: t, P + t*G and R + u*G (zeros for the date 0, and not the record’s own refund key)', keys0.sw);
    const P = CT.pointFromHex((await say(card, 'b010000000')).data);
    ok(P.add(G.multiply(BigInt('0x' + keys0.data.slice(0, 64)))).toHex(true) === keys0.data.substr(64, 66), 'cases: and P + t*G is the card key moved by t');
    ok((await say(card, 'b01d0000' + lc('000000'))).sw === '6700', 'cases: GROUP_KEYS of three bytes: 6700');
    const b0 = await say(card, 'b0220200' + lc('00'));
    ok(b0.sw === '9000' && b0.data === u32(8) + keys0.data.slice(0, 64) + '00'.repeat(33), 'cases: SPEND_ALL_BEGIN answers the worth, the date’s t and its refund key (69 bytes)', b0.data.slice(0, 16));
    const bD = await say(card, 'b0220200' + lc('01'));
    ok(bD.data === u32(4) + keysD.data.slice(0, 64) + keysD.data.slice(130), 'cases: and for a dated piece the date’s t and R + u*G', bD.data.slice(0, 16));
    await again(card, false);
    ok((await say(card, 'b01d0000' + lc(u32(0)))).sw === '6982', 'cases: GROUP_KEYS to a reader with no PIN and no grant: 6982');
    const none = await fresh();
    await say(none, SELECT);
    await say(none, 'b0410000' + lc(PIN));
    await say(none, 'b0400000' + lc(PIN));
    await say(none, 'b0320000' + lc(record(0, '00'.repeat(33))));
    ok((await load(none, [piece(KS.id, 4, nonce('e3'), 1900000000)])).sw === '6a8e', 'cases: a dated piece on a card with no refund key: 6A8E');
    ok((await say(none, 'b0300002' + lc(piece(KS.id, 4, nonce('e3')).slice(0, 88) + '02' + 'ff'.repeat(32) + u32(0)))).sw === '6a80', 'cases: a piece whose C is no point of the curve: 6A80');
    ok((await say(none, 'b0320000' + lc(record(0, '02' + 'ff'.repeat(32))))).sw === '6a80', 'cases: a refund key that is no point of the curve: 6A80');
  }
  /* The paid list: a piece the card has signed for is never loaded again, though its place is freed; the day's limit on one load;
   * what a reader with no PIN is told of a spent place. */
  {
    const card = await setUp();
    await load(card, [piece(KS.id, 8, nonce('f1')), piece(KS.id, 8, nonce('f2'))]);
    await pay(card, [0]);
    ok((await say(card, 'b0310000')).data === '01', 'cases: the spent place freed');
    ok((await load(card, [piece(KS.id, 8, nonce('f1'))])).sw === '6a94', 'cases: the piece paid with, loaded again: 6A94 (the paid list)');
    ok((await load(card, [piece(KS.id, 8, nonce('f2'))])).sw === '6a94', 'cases: one on the card: 6A94');
    await owner(card, 'set-limit', '34', '00', '00', u32(100));
    ok((await load(card, [piece(KS.id, 101, nonce('f3'))])).sw === '6a8f', 'cases: a piece above the day’s limit: 6A8F, as no payment could take it off');
    ok((await load(card, [piece(KS.id, 100, nonce('f4'))])).sw === '9000', 'cases: one of the limit goes on');
    await pay(card, [0]);
    await again(card, false);
    ok((await say(card, 'b013000000')).sw === '6a88' && (await say(card, 'b017000000')).data.substr(2, 2) === '01', 'cases: a spent place, to a reader with no PIN: GET_PROOF 6A88, GET_PIECES leaves it out');
    ok((await say(card, 'b0170002' + lc('00'))).data === '00'.repeat(82), 'cases: and GET_PIECES by name answers it as an empty place');
    ok((await say(card, 'b01b000000')).sw === '6982', 'cases: GET_OUTBOX to a reader not told in a later time in the field: 6982');
  }
  /* The certificate: written before any PIN, sealed to the card key, read by anyone, kept through RESET_CARD with the card key. */
  {
    const card = await fresh();
    await say(card, SELECT);
    const key = (await say(card, 'b010000000')).data;
    ok((await say(card, 'b01cff0000')).data === '00000000' && (await say(card, 'b01c000000')).sw === '6a88', 'cases: CERT_READ with none: 00 00 00 00, and a page 6A88');
    const form1 = hex(Buffer.from('CCP-CERT')) + '01' + '01' + key + '0003' + 'aabbcc' + '0000' + '0000';
    const len = form1.length / 2;
    ok((await say(card, 'b0540000' + lc('0000' + form1))).sw === '9000', 'cases: CERT_WRITE a container of form 1');
    ok((await say(card, 'b0540100' + lc(u16(len) + sha256(Buffer.from('other')).toString('hex')))).sw === '6a80', 'cases: sealed with another hash: 6A80');
    ok((await say(card, 'b0540100' + lc(u16(len - 1) + sha256(Buffer.from(form1, 'hex').subarray(0, len - 1)).toString('hex')))).sw === '6a80', 'cases: sealed a byte short, its parts not ending at the length: 6A80');
    ok((await say(card, 'b0540100' + lc(u16(len) + sha256(Buffer.from(form1, 'hex')).toString('hex')))).sw === '9000', 'cases: sealed: it names the card key');
    ok((await say(card, 'b01cff0000')).data === '0101' + u16(len) && (await say(card, 'b01c000000')).data === form1, 'cases: CERT_READ says it, and gives it back');
    ok((await say(card, 'b01c010000')).sw === '6a83', 'cases: a page past its end: 6A83');
    ok((await say(card, 'b0540000' + lc('0000' + 'ff'))).sw === '6985', 'cases: nothing is written once it is sealed: 6985');
    await say(card, 'b0410000' + lc(PIN));
    await say(card, 'b0400000' + lc(PIN));
    await say(card, 'b0320000' + lc(record(0)));
    await claim(card);
    await again(card, true);
    ok((await owner(card, 'reset', '51', '00', 'ad', '')).sw === '9000', 'cases: (the owner resets it)');
    ok((await say(card, 'b010000000')).data === key && (await say(card, 'b01cff0000')).data === '0101' + u16(len), 'cases: RESET_CARD keeps a certified card’s key and its certificate');
    const other = await fresh();
    await say(other, SELECT);
    const okey = (await say(other, 'b010000000')).data;
    const leaf = sha256(Buffer.concat([Buffer.from([0]), Buffer.from('CashuCard/cert-leaf/1'), Buffer.from(okey, 'hex')]));
    const sib = sha256(Buffer.from('sibling'));
    const top = sha256(Buffer.concat([Buffer.from([1]), sib, leaf]));
    const form2 = hex(Buffer.from('CCP-CERT')) + '01' + '02' + '0001' + '01' + hex(sib) + hex(top) + '0000' + '0000' + '0000';
    ok((await say(other, 'b0540000' + lc('0400' + 'aa'))).sw === '6a83', 'cases: a write past the 1,024 bytes: 6A83');
    await say(other, 'b0540000' + lc('0000' + form2));
    const two = form2.length / 2;
    ok((await say(other, 'b0540100' + lc(u16(two) + sha256(Buffer.from(form2, 'hex')).toString('hex')))).sw === '9000', 'cases: a container of form 2, the leaf the right child, sealed');
    const bad = await fresh();
    await say(bad, SELECT);
    await say(bad, 'b0410000' + lc(PIN));
    ok((await say(bad, 'b0540000' + lc('0000' + form1))).sw === '6985', 'cases: CERT_WRITE on a card that has had a PIN: 6985');
  }
  /* The claim: six askings of the same data in the first set-up, anything between beginning it again; no claim after it; a time
   * in the field that claimed pays nothing; a factory record is no holder's. */
  {
    const card = await fresh();
    await say(card, SELECT);
    ok((await say(card, 'b0320000' + lc(record(0, undefined, '-')))).sw === '9000', 'cases: a factory record (a mint of "-") on a card that never had a PIN');
    await say(card, 'b0410000' + lc(PIN));
    await say(card, 'b0400000' + lc(PIN));
    ok((await say(card, 'b0300002' + lc(piece(KS.id, 8, nonce('k1'))))).sw === '6a8c', 'cases: a factory record takes no piece: 6A8C');
    ok((await say(card, 'b0430000' + lc(OWNER))).sw === '6a8c', 'cases: and no claim: 6A8C');
    ok((await say(card, 'b0320000' + lc(record(0, undefined, '-')))).sw === '6a80', 'cases: a factory record on a card that has had a PIN: 6A80');
    await say(card, 'b0320000' + lc(record(0)));
    ok((await say(card, 'b01e000000')).sw === '6985', 'cases: INBOX on a card whose clock has taken no header: 6985');
    const firstThree = [];
    for (let i = 0; i < 3; i++) firstThree.push((await say(card, 'b0430000' + lc(OWNER))).sw);
    await say(card, 'b001000000');
    const restarted = await claim(card);
    ok(firstThree.join(' ') === '6a98 6a98 6a98' && restarted.sw === '9000' && restarted.askings === 6, 'cases: a claim held six askings, begun again by another command between', firstThree.join(' ') + ' ' + restarted.askings);
    ok((await say(card, 'b0220200' + lc('00'))).sw === '6985', 'cases: and no payment in the time in the field that claimed');
    const late = await fresh();
    await say(late, SELECT);
    await say(late, 'b0410000' + lc(PIN));
    await say(late, 'b0400000' + lc(PIN));
    await say(late, 'b0320000' + lc(record(0)));
    await again(late, true);
    ok((await say(late, 'b0430000' + lc(OWNER))).sw === '6a91', 'cases: a claim after the first set-up has ended: 6A91');
    ok((await say(late, 'b0320000' + lc(record(0)))).sw === '6a91' && (await say(late, 'b0330000' + lc(u32(5)))).sw === '6a91', 'cases: and the record and the PIN’s limit are fixed after it: 6A91');
  }
  /* A card with no owner: the history held for ten askings, then the holder's say; REFRESH by the PIN; a payment after it refused;
   * the PIN kept (a new one wants it and a held tap); the reset by the PIN, sixty askings. */
  {
    const card = await fresh();
    await say(card, SELECT);
    await say(card, 'b0410000' + lc(PIN));
    await say(card, 'b0400000' + lc(PIN));
    await say(card, 'b0320000' + lc(record(0)));
    await load(card, [piece(KS.id, 8, nonce('g1'))]);
    await again(card, true);
    await pay(card, [0]);
    ok((await say(card, 'b018000000')).sw === '6985', 'cases: the history of a card with no owner in a time in the field that paid: 6985');
    await again(card, false);
    ok((await say(card, 'b018000000')).sw === '6982', 'cases: without the PIN: 6982');
    await say(card, 'b0400000' + lc(PIN));
    await say(card, 'b0310000');
    ok((await say(card, 'b0410000' + lc('35353535'))).sw === '6982', 'cases: a new PIN on a used card with no held tap: 6982');
    const read = await hold(card, 'b018000000', 12);
    ok(read.sw === '9000' && read.askings === 10, 'cases: the history held for ten askings, then read', read.sw + ' ' + read.askings);
    ok((await say(card, 'b0220200' + lc('01'))).sw === '6985', 'cases: and no payment in the time in the field that read it');
    ok((await say(card, 'b0530100' + lc(TIP))).data === u32(TIP_TIME), 'cases: REFRESH P1 = 1: the header alone, under the PIN in a held tap');
    ok((await say(card, 'b0410000' + lc('35353535'))).sw === '9000', 'cases: a new PIN in a held tap');
    await again(card, '35353535');
    ok((await say(card, 'b05100ad')).sw === '6982', 'cases: the reset by the PIN with no held tap: 6982');
    await load(card, [piece(KS.id, 8, nonce('g2'))]);
    await hold(card, 'b018000000', 12);
    ok((await say(card, 'b0510101' + lc('01'))).sw === '6a88', 'cases: the let-go by the PIN in a held tap, of an opening not owed: 6A88');
    ok((await say(card, 'b0330000' + lc(u32(1)))).sw === '6a91', 'cases: the PIN’s limit outside the first set-up: 6A91');
    ok((await say(card, 'b05100ad')).sw === '6a8d', 'cases: the reset by the PIN with a piece on the card: 6A8D at once');
    await again(card, '35353535');
    await pay(card, [0]);
    await again(card, '35353535');
    await say(card, 'b0310000');
    await hold(card, 'b018000000', 12);
    const reset = await hold(card, 'b05100ad', 70);
    ok(reset.sw === '9000' && reset.askings === 60 && (await info(card, 0)).substr(14, 2) === '00', 'cases: the reset by the PIN, held sixty askings: a card with no PIN', reset.sw + ' ' + reset.askings);
  }
  /* The PIN's wait on a card with no owner: a wrong try owes one asking, a second two; the right PIN after them, and no try lost. */
  {
    const card = await fresh();
    await say(card, SELECT);
    await say(card, 'b0410000' + lc(PIN));
    const wrong1 = await say(card, 'b0400000' + lc('39393939'));
    const wait1 = await say(card, 'b0400000' + lc('39393939'));
    const wrong2 = await say(card, 'b0400000' + lc('39393939'));
    const right = await hold(card, 'b0400000' + lc(PIN), 10);
    ok(wrong1.sw === '63c1' && wait1.sw === '6a98' && wrong2.sw === '63c2' && right.sw === '9000' && right.askings === 3 && (await info(card, 0)).substr(18, 2) === '03',
      'cases: wrong tries in a row 63C1, then a wait of one asking and 63C2, then two askings and the right PIN; three tries left', [wrong1.sw, wait1.sw, wrong2.sw, right.askings].join(' '));
  }
  /* The hand-over: a new owner by the old owner's proof draws a new c (the inbox moves), lets the history and the paid list go, and
   * takes the PIN no more until the new owner changes it. GET_CARD P1 = 3 gives c sealed to the refund key, which opens it. */
  {
    const card = await setUp(TIP);
    ok((await say(card, 'b01e010000')).sw === '6b00', 'cases: INBOX with P1 1: 6B00');
    const inbox = await say(card, 'b01e000000');
    const W = Math.floor(TIP_TIME / WEEK);
    ok(inbox.sw === '9000' && inbox.data.length === 72 && inbox.data.slice(64) === u32(W), 'cases: INBOX: the hash and the week of the card’s clock', inbox.data.slice(64));
    ok((await say(card, 'b0160300')).sw === '6982', 'cases: GET_CARD P1 = 3 without the owner’s grant: 6982');
    await owner(card, 'load', '45', '00', '00', '');
    ok((await say(card, 'b0160300')).sw === '6985', 'cases: and with it but no sixteen bytes live: 6985');
    const n = (await say(card, 'b044000010')).data;
    const sealed = await say(card, 'b0160300');
    const x = Buffer.from(CT.pointFromHex(sealed.data.slice(0, 130)).multiply(refundD).toHex(false).slice(2, 66), 'hex');
    const block = sha256(Buffer.concat([Buffer.from('CashuCard/seal'), Buffer.from([1]), x, Buffer.from(sealed.data.slice(0, 130), 'hex'), Buffer.from(n, 'hex'), Buffer.from([0x16])]));
    const c = hex(Buffer.from(sealed.data.slice(130), 'hex').map((v, i) => v ^ block[i]));
    const inboxOf = (secret) => sha256(Buffer.concat([Buffer.from('CashuCard/inbox'), Buffer.from(secret, 'hex'), Buffer.from(u32(W), 'hex')])).toString('hex');
    ok(sealed.data.length === 194 && inboxOf(c) === inbox.data.slice(0, 64), 'cases: GET_CARD P1 = 3 with a refund key: K and c sealed (97 bytes), and the c the refund key opens is the inbox’s');
    await load(card, [piece(KS.id, 8, nonce('h1'))]);
    await again(card, true);
    await pay(card, [0]);
    await say(card, 'b0310000');
    const handed = await owner(card, 'set-owner', '43', '00', '00', OWNER2);
    ok(handed.sw === '9000', 'cases: a new owner by the old owner’s proof', handed.sw);
    const inbox2 = await say(card, 'b01e000000');
    ok(inbox2.data.slice(64) === u32(W) && inbox2.data.slice(0, 64) !== inbox.data.slice(0, 64), 'cases: a new c: the inbox of the same week has moved');
    ok((await say(card, 'b0400000' + lc(PIN))).sw === '6982', 'cases: the last owner’s PIN is taken no more: 6982');
    ok((await owner(card, 'change-pin', '42', '00', '00', '35353535', OWNER2_D)).sw === '9000' && (await say(card, 'b0400000' + lc('35353535'))).sw === '9000', 'cases: until the new owner’s CHANGE_PIN');
    const log = (await say(card, 'b018000000')).data;
    const rec = (await say(card, 'b016000000')).data;
    ok(log.slice(0, 8) === u32(0) && rec.substr(14, 66) === '00'.repeat(33), 'cases: the history and the refund key are gone', log.slice(0, 8) + ' ' + rec.substr(14, 8));
    ok((await load(card, [piece(KS.id, 8, nonce('h1'))])).sw === '9000', 'cases: and the paid list: the piece paid with under the last c goes on again');
    ok((await load(card, [piece(KS.id, 4, nonce('h2'), 1900000000)])).sw === '6a8e', 'cases: a dated piece waits for the new owner’s refund key: 6A8E');
  }
  /* The 300 loads of a day, and SPEND_ALL_AGAIN by the hash of a payment's message. */
  {
    const card = await setUp();
    let loads = 0, made = 0;
    const fill = async (n) => {
      for (let i = 0; i < n; i += 3) {
        const batch = Array.from({ length: Math.min(3, n - i) }, () => piece(KS.id, 1, nonce('m' + (made++))));
        loads += (await load(card, batch)).data.length / 2;
      }
    };
    await fill(126);
    const r1 = await pay(card, Array.from({ length: 126 }, (_, i) => i));
    await say(card, 'b0310000');
    await fill(126);
    await pay(card, Array.from({ length: 126 }, (_, i) => i));
    await say(card, 'b0310000');
    await fill(48);
    const four = await info(card, 4);
    ok(r1.sw === '9000' && loads === 300 && four.substr(114, 4) === '0000', 'cases: 300 pieces loaded today, none left (GET_INFO P1 = 4 bytes 57 and 58)', loads + ' ' + four.substr(114, 4));
    ok((await load(card, [piece(KS.id, 1, nonce('one more'))])).sw === '6a8f', 'cases: the 301st of the day: 6A8F');
    ok((await say(card, 'b0250100' + lc('00'.repeat(31)))).sw === '6700', 'cases: SPEND_ALL_AGAIN P1 = 1 with 31 bytes: 6700');
    ok((await say(card, 'b0250100' + lc(sha256(Buffer.from('no such')).toString('hex')))).sw === '6a88', 'cases: and with a hash no receipt has: 6A88');
    const receipt = (await say(card, 'b018010000')).sw;
    await owner(card, 'load', '45', '00', '00', '');
    const last = (await say(card, 'b018010000')).data;
    const kept = await say(card, 'b0250100' + lc(last.substr(8 + 24, 64)));
    ok(receipt === '6982' && kept.sw === '9000' && kept.data.length === 128 && kept.data === (await say(card, 'b025000000')).data, 'cases: by the hash of the last receipt, the signature kept beside it', receipt + ' ' + kept.sw);
  }

  /* With real block headers a day and more apart (the card repository's spec/vectors/headers.json, mainnet 969,120 to 971,100):
   * the rollover budget's default of 7 and REFRESH filling it again; the rolls said only to a reader told; and the allowance that
   * comes back with a new day only once armed. */
  {
    const card = await setUp(CHAIN[0]);
    await owner(card, 'set-limit', '34', '00', '00', u32(10) + u32(0) + u32(0));
    const pieces = Array.from({ length: 10 }, (_, i) => piece(KS.id, 10, nonce('p' + i)));
    for (let i = 0; i < pieces.length; i += 3) await load(card, pieces.slice(i, i + 3));
    const out = [];
    for (let d = 0; d < 8; d++) {
      await again(card, true);
      await say(card, 'b0360000' + lc(CHAIN[d + 1]));
      out.push((await pay(card, [d])).sw);
    }
    ok(out.slice(0, 7).every((sw) => sw === '9000') && out[7] === '6a8f', 'cases: the day turns seven times on the default budget, and stops the eighth', out.join(' '));
    ok((await say(card, 'b016000000')).data.substr(152, 2) === '07', 'cases: GET_CARD byte 76, the rolls, said to a reader told');
    await again(card, false);
    ok((await say(card, 'b016000000')).data.substr(152, 2) === '00' && (await say(card, 'b016000000')).data.substr(88, 64) === '00'.repeat(32), 'cases: and zeros to one not told, as the last header’s hash');
    await say(card, 'b0400000' + lc(PIN));
    await owner(card, 'refresh', '53', '00', '00', CHAIN[9]);
    ok((await pay(card, [8])).sw === '9000' && (await say(card, 'b016000000')).data.substr(152, 2) === '01', 'cases: REFRESH fills the budget again: the day turns, one roll');
  }
  {
    const card = await setUp(CHAIN[0]);
    await owner(card, 'set-limit', '34', '00', '00', u32(0) + u32(0) + u32(30));
    await load(card, [piece(KS.id, 10, nonce('q1')), piece(KS.id, 25, nonce('q2')), piece(KS.id, 10, nonce('q3'))]);
    await again(card, false);
    await say(card, 'b0360000' + lc(CHAIN[1]));
    const a = await pay(card, [0]);
    await card.tap(); await say(card, SELECT);
    await say(card, 'b0360000' + lc(CHAIN[2]));
    const b = await pay(card, [1]);
    // a VERIFY_PIN in a time in the field that pays nothing arms the allowance
    await again(card, true);
    await card.tap(); await say(card, SELECT);
    const c = await pay(card, [1]);
    await card.tap(); await say(card, SELECT);
    const d = await pay(card, [2]);
    ok(a.sw === '9000' && b.sw === '6a9e' && c.sw === '9000' && d.sw === '6a9e',
      'cases: the allowance comes back with a new day only once armed: 10, then 25 the next day refused (6A9E), armed by the PIN it is taken, then 10 more is past it', [a.sw, b.sw, c.sw, d.sw].join(' '));
  }
}

module.exports = { runCases, caseKit, TIP, TIP_TIME };
