'use strict';
/* flashcard-vectors-30.js: the card libraries' 832 shared vectors for software 3.0, each a test here.
 *
 *     node tests/flashcard-vectors-30.js
 *
 * tests/fixtures/cashucard-vectors-30.json (its `about` says where each comes from):
 *   - 823 recorded exchanges a receiver sends or reads (a 2.3 recording). Each is held to the 3.0 recording
 *     (tests/fixtures/flashcard-transcript-30.json) at the same index: the same command and status word, and an answer that is the
 *     same or differs only where 3.0 says it does (its version bytes, D205; GET_CARD byte 78, the allowance's arming, D208) or where a
 *     card draws its own (a nonce, a signature, a key, the change it makes, anything past the recording's first reset, which draws a
 *     new c). Every answer of 9000 that this app reads is then read by the app's own parsers, as the 2.3 bytes and as the 3.0 ones.
 *   - 5 pieces locked to keys per load: the secret this app builds from the nonce, the date's key P + t·G and refund key R + u·G is the
 *     vector's to the byte, the one-input SIG_ALL message hashes to the vector's, and the vector's signature holds under P + t·G and
 *     not under the card key P.
 *   - 1 AUTH: the card's signature over both nonces and its key.
 *   - 3 of the rotating tag's address: K = SHA-256("CashuCard/tag-address" || c) and R || HMAC-SHA256(K, R)[0..8]
 *     (the phone's own reading is Foxy/Flashcard/CardTag.swift, held to the same three in FoxyTests/CardTagTests.swift).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadReal } = require('./harness');
const { funded } = require('./flashcard-kit');

let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  if (!good) { console.log('FAIL  ' + name + (detail ? ' — ' + detail : '')); failed += 1; } else passed += 1;
};
const say = (good, name, detail) => { console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail)); if (!good) failed += 1; };
const read = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8'));
const sha256 = (b) => crypto.createHash('sha256').update(b).digest();
const hex = (b) => Buffer.from(b).toString('hex');

const V = read('cashucard-vectors-30.json');
const T3 = read('flashcard-transcript-30.json');
const firstReset = T3.findIndex((e) => e.apdu.startsWith('b051') && e.apdu.substr(4, 2) === '00' && e.sw === '9000');

/* The four commands that differ, each named: two LOAD_CHANGE whose mint's answer is over change points the card drew, and two
 * REFRESH whose owner's signature (DER) is of another length. */
const COMMAND_DRAWN = { 507: 'LOAD_CHANGE over a drawn change point', 508: 'LOAD_CHANGE over a drawn change point',
                        1002: 'REFRESH, an owner’s DER signature', 1004: 'REFRESH, an owner’s DER signature' };
const DRAWN_KINDS = { nonce: 1, sigall: 1, auth: 1, point: 1, pinkey: 1, again: 1, key: 1 };

(async () => {
  const P = await funded({}, 0);
  const W = P.W, CT = P.window.CashuTS;
  const own = (b) => P.window.Uint8Array.from(b);

  /* ---- the 823 exchanges --------------------------------------------------------------------------------------------------- */
  const classes = {};
  const parsed = {};
  const count = (o, k) => { o[k] = (o[k] || 0) + 1; };
  const rt = V.receiver_transcript;
  say(rt.length === 823, '823 recorded exchanges', String(rt.length));
  for (const e of rt) {
    const name = 'vector ' + e.index + ' (' + e.name.slice(0, 50) + ')';
    const f = T3[e.index];
    const ins = e.apdu.slice(0, 4) === '00a4' ? 'a4' : e.apdu.substr(2, 2);
    // the same command, or one of the four named
    if (COMMAND_DRAWN[e.index]) {
      ok(!!f && f.apdu.slice(0, 8) === e.apdu.slice(0, 8) && f.apdu !== e.apdu, name + ': ' + COMMAND_DRAWN[e.index]);
      count(classes, 'command drawn');
    } else {
      ok(!!f && f.apdu === e.apdu, name + ': the same command in the 3.0 recording', f && f.apdu.slice(0, 30));
    }
    ok(!!f && f.sw === e.sw, name + ': the same status word in 3.0', f && f.sw + ' / ' + e.sw);
    if (!f) continue;
    // the answer
    let cls;
    if (f.data === e.data) cls = 'same';
    else if ((ins === 'a4' || ins === '01') && e.data.slice(0, 4) === '0203' && f.data.slice(0, 4) === '0300' && f.data.slice(4) === e.data.slice(4)) cls = 'version (D205)';
    else if (ins === '16' && e.data.length === f.data.length && e.data.slice(0, 156) === f.data.slice(0, 156) && e.data.slice(158) === f.data.slice(158)) cls = 'GET_CARD byte 78, the arming (D208)';
    else if (DRAWN_KINDS[e.kind]) cls = 'drawn by the card (' + e.kind + ')';
    else if (e.index >= firstReset) cls = 'after the reset (a new c)';
    else if (ins === '26' || ins === '19' || COMMAND_DRAWN[e.index]) cls = 'the card’s own change point';
    else if (ins === '22' && e.data.slice(0, 8) === f.data.slice(0, 8)) cls = 'BEGIN: t of a date the card drew past the reset';
    else cls = 'UNEXPECTED';
    ok(cls !== 'UNEXPECTED', name + ': the 3.0 answer differs only where 3.0 says it does', e.data.slice(0, 40) + ' / ' + f.data.slice(0, 40));
    count(classes, cls);
    // the app's own reading of the answer, as 2.3 said it and as 3.0 says it
    if (e.sw !== '9000') continue;
    const p1 = e.apdu.substr(4, 2), p2 = e.apdu.substr(6, 2);
    for (const data of [e.data, f.data]) {
      try {
        if (ins === 'a4') { ok(W.cardParse.software(data) === 'known', name + ': SELECT read as a card this phone speaks to (' + data + ')'); count(parsed, 'SELECT'); }
        else if (ins === '01' && p1 === '04') { const i = W.cardParse.info(data); ok(i.version === (data.slice(0, 4) === '0300' ? '3.0' : '2.3') && i.slots === 128, name + ': GET_INFO P1 = 4 read', i.version); count(parsed, 'GET_INFO'); }
        else if (ins === '16' && p1 === '00') { const r = W.cardParse.record(data); ok(!!r, name + ': GET_CARD, the record, read'); count(parsed, 'GET_CARD record'); }
        else if (ins === '16' && p1 === '02') { const t = W.cardParse.table(data); ok(!!t && Array.isArray(t.list), name + ': GET_CARD P1 = 2, the table, read'); count(parsed, 'GET_CARD table'); }
        else if (ins === '17' && p2 === '03') { const s = W.cardParse.short(data, parseInt(p1, 16), 128); ok(!!s, name + ': the short listing read'); count(parsed, 'GET_PIECES short'); }
        else if (ins === '17' && p2 === '00') { const g = W.cardParse.page(data, parseInt(p1, 16), { wide: true, slots: 128 }); ok(!!g, name + ': a page of places read'); count(parsed, 'GET_PIECES page'); }
        else if (ins === '17' && p2 === '02') {
          const n = data.length / 164;
          ok(Number.isInteger(n) && n >= 1, name + ': named places, 82 bytes each');
          for (let k = 0; k < n; k++) W.cardParse.slot(data.substr(k * 164, 164));
          count(parsed, 'GET_PIECES named');
        } else if (ins === '22') { ok(data.length === 138, name + ': BEGIN answers 69 bytes'); count(parsed, 'BEGIN'); }
      } catch (err) {
        ok(false, name + ': read by the app', (err && err.message) || String(err));
      }
    }
  }
  say(true, 'every exchange held to the 3.0 recording: ' + Object.keys(classes).map((k) => k + ' ' + classes[k]).join(', '));
  say((classes['UNEXPECTED'] || 0) === 0 && (classes['same'] || 0) > 450, 'and none differs where 3.0 does not say it does', JSON.stringify(classes));
  say(Object.keys(parsed).length >= 8, 'every layout the app reads was read: ' + Object.keys(parsed).map((k) => k + ' ' + parsed[k]).join(', '));

  /* ---- the 5 pieces: keys per load ------------------------------------------------------------------------------------------ */
  const G = CT.pointFromHex('0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798');
  const plus = (P0, t) => P0.add(G.multiply(BigInt('0x' + t))).toHex(true);
  const pc = V.pieces;
  say(pc.pieces.length === 5, 'five pieces, dated 0, 1, 1700000000, 1900000000 and 4294967295', pc.pieces.map((x) => x.date).join(', '));
  for (const x of pc.pieces) {
    const name = 'piece of date ' + x.date;
    ok(plus(CT.pointFromHex(pc.cardKey), x.t) === x.key, name + ': its key is P + t·G');
    const slot = W.cardParse.slot(x.slot);
    ok(slot.state === 'unspent' && slot.amount === x.amount && slot.nonce === x.nonce && slot.C === x.C && slot.date === x.date && slot.keyset === x.keyset,
       name + ': its 82-byte place read by the app', JSON.stringify(slot).slice(0, 80));
    const proof = W.cardParse.proof(slot, x.key, x.date ? x.refund : undefined, x.keyset, 4);
    ok(proof.secret === x.secret, name + ': the secret the app builds is the vector’s to the byte', proof.secret.slice(0, 60));
    ok(hex(sha256(Buffer.from(x.secret + x.C, 'utf8'))) === x.message, name + ': the one-input SIG_ALL message hashes to the vector’s');
    const holds = (key) => { try { return CT.schnorrVerifyDigest(x.signature, own(Buffer.from(x.message, 'hex')), key) === true; } catch (e) { return false; } };
    ok(holds(x.key) && !holds(pc.cardKey), name + ': its signature holds under P + t·G, and not under the card key');
    passed += 0;
  }
  say(true, 'the five pieces checked');

  /* ---- AUTH -------------------------------------------------------------------------------------------------------------------- */
  {
    const a = pc.auth;
    const tag = sha256(Buffer.from(a.tag));
    const msg = sha256(Buffer.concat([tag, tag, Buffer.from(a.readerNonce, 'hex'), Buffer.from(a.cardNonce, 'hex'), Buffer.from(pc.cardKey, 'hex')]));
    say(hex(msg) === a.message, 'AUTH: the message over both nonces and the card key is the vector’s');
    say(CT.schnorrVerifyDigest(a.signature, own(msg), pc.cardKey) === true, 'AUTH: and the card’s signature holds under its key');
  }

  /* ---- the rotating tag's address ------------------------------------------------------------------------------------------- */
  V.tag_address.forEach((x, k) => {
    const K = sha256(Buffer.concat([Buffer.from('CashuCard/tag-address'), Buffer.from(x.c, 'hex')]));
    const M = crypto.createHmac('sha256', K).update(Buffer.from(x.R, 'hex')).digest().subarray(0, 8);
    say(hex(K) === x.K && x.R + hex(M) === x.fragment, 'the tag’s address, vector ' + (k + 1) + ': K and R || HMAC(K, R)[0..8]');
  });

  say(failed === 0, 'all 832 vectors (' + passed + ' checks)');
  console.log(failed ? '\n' + failed + ' failed' : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
