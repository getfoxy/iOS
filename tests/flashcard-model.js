'use strict';
/* flashcard-model.js: the model of the card answers as the card does.
 *
 *     node tests/flashcard-model.js
 *
 * tests/fixtures/flashcard-transcript.json is a conversation the Cashu Card
 * applet (protocol 2.3, the frozen build the model answers as, BUILT in
 * tests/flashcard-card.js) had under its simulator: every command it was sent
 * and what it answered, as the applet's own test wrote it
 * (CashuAppletTest.testWriteTranscript). The simulated card's scalars and its
 * secret c are the same on every simulated card, and
 * tests/fixtures/flashcard-transcript-keys.json has them, so the model here is
 * given the recording's own keys: every command is sent to it as the recording
 * has it, sealed PINs and owner's proofs as they were, and every answer is
 * compared to the byte. Two things the recorder did off the wire the model is
 * told of too (every keyset in use taught before each SPEND_ALL_CHANGE, and an
 * opening's key shown by hand). What cannot be the same is what the card draws
 * for itself (its nonces, which the model is told, and the randomness inside a
 * BIP-340 signature, which is verified instead: the model's signature and the
 * applet's, over the message the wallet's own reading of the card builds,
 * under the card's key for the payment's date).
 *
 * The model in tests/flashcard-card.js is what the wallet's tests pay with, so
 * a rule the model gets wrong is a rule those tests prove nothing about. Its
 * second check is tests/flashcard-applet.js, which runs beside the applet
 * itself where a JDK and the card repository are at hand.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadReal, p256Public, p256Sign } = require('./harness');
const { makeCard, seal, AID, VERSION, BUILT } = require('./flashcard-card');
const { runCases, caseKit } = require('./flashcard-card-cases');

let failed = 0;
const ok = (good, name, detail) => {
  if (!good) { console.log('FAIL  ' + name + (detail ? ': ' + detail : '')); failed += 1; }
};
const read = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8'));
const ctx = loadReal({});
const W = ctx.window, CT = W.CashuTS;
const own = (b) => W.Uint8Array.from(b);
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest();
const hex = (b) => Buffer.from(b).toString('hex');
const u32 = (n) => ('00000000' + (n >>> 0).toString(16)).slice(-8);
const byte = (v) => ('0' + (v & 0xff).toString(16)).slice(-2);
const lc = (h) => byte(h.length / 2) + h;
const SELECT = '00a404000b' + 'f043415348554341524401' + '00';
const verify = (sig, digest, key) => { try { return CT.schnorrVerifyDigest(sig, own(digest), key) === true; } catch (e) { return false; } };
const verifyText = (sig, text, key) => { try { return CT.schnorrVerifyMessage(sig, text, key) === true; } catch (e) { return false; } };

/* The recording, replayed into a model with the recording's own keys. */
async function replay(T, keys) {
  const card = makeCard({ legacy: true, window: W, key: keys.card, pinKey: keys.pin, c: keys.c, install: keys.install });
  const after = {}, newC = {}, byHand = {};
  (keys.afterReset || []).forEach((x) => { after[x.at] = x; });
  (keys.newC || []).forEach((x) => { newC[x.at] = x; });
  (keys.shownByHand || []).forEach((at) => { byHand[at] = true; });
  let exact = 0, verified = 0;
  // a payment in hand: its places and its outputs as the commands gave them, for the message its signature is over
  let pay = null;
  for (let i = 0; i < T.length; i++) {
    const e = T[i];
    const name = i + ' ' + e.name;
    if (e.kind === 'reset') { card.tap(); pay = null; continue; }
    // a RESET_CARD that went through gives the card the keys and the c the simulator gave it then; a hand-over the c it drew
    if (after[i]) card.setNewKey(after[i].card, after[i].pin, after[i].c);
    if (newC[i]) card.setNextC(newC[i].c);
    // what the recorder did by hand, off the wire: every keyset in use taught before each SPEND_ALL_CHANGE, an opening's key shown
    if (e.apdu.slice(0, 4) === 'b026') card.markTaught();
    if (byHand[i]) card.markShown(parseInt(e.apdu.substr(4, 2), 16));
    // the change the card made for itself was made of these, which the card drew and the recording kept
    if (e.nonce !== undefined && e.r !== undefined) card.setChange(e.nonce, e.r);
    const got = await card.send(e.apdu);
    const sw = got.slice(-4), data = got.slice(0, -4);
    ok(sw === e.sw, name + ': the status word', 'the card ' + e.sw + ', the model ' + sw);
    if (sw !== e.sw) continue;
    const ins = e.apdu.substr(2, 2);
    const n = parseInt(e.apdu.substr(8, 2), 16) || 0, body = e.apdu.length > 10 ? e.apdu.substr(10, n * 2) : '';
    if (e.apdu.slice(0, 2) === 'b0') {
      if (ins === '22') pay = sw === '9000' ? { slots: (body.match(/../g) || []).map((h) => parseInt(h, 16)), outs: '' } : null;
      else if (ins === '23') {
        const outs = e.apdu.substr(4, 2) === '01' ? body.slice(16) : body;
        if (pay && sw === '9000') { for (let at = 0; at < outs.length; at += 74) pay.outs += String(parseInt(outs.substr(at, 8), 16)) + outs.substr(at + 8, 66); } else pay = null;
      } else if (ins === '26') { if (pay && sw === '9000') pay.outs += String(parseInt(body.substr(0, 8), 16)) + data; else pay = null; }
      else if (ins !== '24') pay = null;
    }
    if (e.kind === 'exact' || e.kind === 'sealed' || e.kind === 'receipt' || e.kind === 'key') {
      ok(data === e.data, name + ': the answer', 'the card ' + e.data.slice(0, 64) + ', the model ' + data.slice(0, 64));
      exact += 1;
    } else if (e.kind === 'nonce') {
      ok(/^[0-9a-f]{32}$/.test(data) && /^[0-9a-f]{32}$/.test(e.data), name + ': sixteen bytes');
      card.setNonce(e.data);
      verified += 1;
    } else if (e.kind === 'pinkey') {
      // sixteen bytes, the PIN key, and the card key's signature over it: the key the recording's, each signature good
      const digest = sha256(Buffer.concat([Buffer.from('CashuCard/pinkey'), Buffer.from(data.substr(32, 66), 'hex')]));
      ok(data.length === 226 && data.substr(32, 66) === e.data.substr(32, 66) && data.substr(32, 66) !== card.key, name + ': the PIN key, and not the card key');
      ok(verify(data.substr(98, 128), digest, card.key) && verify(e.data.substr(98, 128), digest, card.key), name + ': the card key has signed it, in the model and in the recording');
      card.setNonce(e.data.substr(0, 32));
      verified += 1;
    } else if (e.kind === 'auth') {
      const reader = Buffer.from(e.apdu.slice(10, 42), 'hex');
      const tag = sha256(Buffer.from('CashuCard/auth'));
      const over = (said) => sha256(Buffer.concat([tag, tag, reader, Buffer.from(said.slice(0, 32), 'hex'), Buffer.from(card.key, 'hex')]));
      ok(data.length === 160 && verify(data.slice(32), over(data), card.key) && verify(e.data.slice(32), over(e.data), card.key), name + ': a signature over both nonces and the key, the model’s and the recording’s');
      verified += 1;
    } else if (e.kind === 'sigall') {
      /* One signature for the whole payment, over the message built here from what the commands said and each place's secret (its
       * key and refund key those of its date): the model's signature and the applet's, under the card's key for that date, P + t*G. */
      ok(!!pay, name + ': a payment was begun');
      const text = (pay ? pay.slots : []).map((k) => card.secretOf(k) + card.state.slots[k].data.substr(88, 66)).join('') + (pay ? pay.outs : '');
      const dateKey = pay ? card.groupKeys(parseInt(card.state.slots[pay.slots[0]].data.substr(154, 8), 16)).P : '';
      ok(dateKey !== card.key, name + ': the date’s key is not the card key');
      ok(verifyText(data, text, dateKey), name + ': the model’s signature, over every piece and every output, under the date’s key');
      ok(verifyText(e.data, text, dateKey), name + ': and the applet’s, over the same message');
      ok(card.state.lastText === text, name + ': the message is the one built from the card');
      ok((pay ? pay.slots : []).every((k) => card.state.slots[k].status === 2), name + ': and every piece is burned');
      pay = null;
      verified += 1;
    } else if (e.kind === 'again') {
      ok(data === card.state.lastSig || (e.apdu.substr(4, 2) === '01' && data.length === 128), name + ': the last signature, again');
      verified += 1;
    } else if (e.kind === 'point') {
      ok(/^0[23][0-9a-f]{64}$/.test(data) && /^0[23][0-9a-f]{64}$/.test(e.data), name + ': a compressed point', data.slice(0, 20));
      verified += 1;
    } else {
      ok(false, name + ': a kind of answer this test knows', e.kind);
    }
  }
  return { card, n: T.length, exact, verified };
}

/* ---- a card set up for the extras: the PIN, the record, an owner claimed in six askings, a keyset taught ------------------- */
const OWNER_D = 0x5eedn;
const OWNER = p256Public(OWNER_D);
const K = caseKit(CT);
const KS = K.mintKeyset(700, 8, 0);
const proofFor = (label, nonce, value) => {
  const sig = p256Sign(OWNER_D, Buffer.concat([Buffer.from('CashuCard/' + label), Buffer.from(nonce, 'hex'), Buffer.from(value, 'hex')]));
  return lc(sig);
};
const say = async (card, apdu) => { const r = await card.send(apdu); return { sw: r.slice(-4), data: r.slice(0, -4) }; };
const nonceOf = (tag) => sha256(Buffer.from('extra ' + tag)).toString('hex');
async function setUp(card) {
  await say(card, SELECT);
  await say(card, 'b0410000' + lc('31323334'));
  await say(card, 'b0400000' + lc('31323334'));
  await say(card, 'b0320000' + lc(K.record(0)));
  let r;
  for (let i = 0; i < 6; i++) r = await say(card, 'b0430000' + lc(OWNER));
  card.tap();
  await say(card, SELECT);
  await say(card, 'b0400000' + lc('31323334'));
  return r;
}

(async () => {
  const keys = read('flashcard-transcript-keys.json');
  const T = read('flashcard-transcript.json');
  ok(T[0] && T[0].data === VERSION && T[1] && T[1].data.slice(0, 4) === VERSION, 'the recording is of a 2.3 card', T[0] && T[0].data);
  ok(keys.applet === BUILT + ' (CAP sha256 b1711046)', 'and of the frozen 2.3 build the model answers as', keys.applet + ', the model ' + BUILT);
  const run = await replay(T, keys);
  ok(run.n >= 1100 && run.exact >= 900 && run.verified >= 100, 'the recording is the whole conversation', run.n + ' exchanges, ' + run.exact + ' exact, ' + run.verified + ' verified');
  const lastKeys = keys.afterReset[keys.afterReset.length - 1];
  ok(run.card.key === hex(CT.getPubKeyFromPrivKey(own(Buffer.from(lastKeys.card, 'hex')))), 'and the model ends it with the key the applet had after its reset');
  ok(run.card.state.c === keys.newC[keys.newC.length - 1].c, 'and with the c the applet drew at its hand-over');

  /* ---- the model's own ------------------------------------------------------------------------------------------------- */
  {
    const c = makeCard({ legacy: true, window: W });
    ok((await c.send('b001000000')) === '6999', 'a card not yet chosen answers nothing else');
    ok((await c.send('00a404000af0464f5859434152440100')) === '6a82', 'the AID of a card before 2.3 is no application here');
    ok((await c.send(SELECT)) === VERSION + '9000' && AID === 'f043415348554341524401', 'the whole AID is chosen, 02 03');
    c.leaveAfter(1);
    await c.send('b001000000');
    ok((await c.send('b001000000').then(() => 'answered', () => 'gone')) === 'gone', 'a card that has left answers nothing');
    c.tap();
    ok((await c.send('b001000000')) === '6999', 'and back in the field it must be chosen again');
    await c.send(SELECT);
    const info = await c.send('b001040000');
    ok(info.length === 122 && info.substr(110, 4) === 'ff03' && info.substr(114, 4) === '0000', 'GET_INFO P1 = 4 is 59 bytes: the profiles FF 03, and no loads left said to a reader not told', String((info.length - 4) / 2));
    ok((await c.send('b001030000')).length === 106, 'and P1 = 3 is its first 51');
    ok((await c.send('b01cff0000')) === '000000009000' && (await c.send('b0380000' + lc('00'.repeat(8)))) === '6a97' && (await c.send('b01e000000')) === '6a8c',
       'CERT_READ says no certificate, KEYSET_KEYS wants a PIN, INBOX a record');
    ok((await c.send('b0200000')) === '6d00' && (await c.send('b0350000')) === '6d00' && (await c.send('b02e0000')) === '6d00' && (await c.send('b01f0000')) === '6d00', 'and 20, 35, 2E and 1F are no command at all');
    let threw = '';
    try { makeCard({ legacy: true, window: W, software: 22 }); } catch (e) { threw = e.message; }
    ok(/2\.3 only/.test(threw), 'a suite that asks for a card before 2.3 is told the model is 2.3 only', threw);
    const given = makeCard({ legacy: true, window: W, c: '11'.repeat(32), install: '22'.repeat(32) });
    ok(given.state.c === '11'.repeat(32) && given.state.install === '22'.repeat(32), 'a card made with its c and its installation keeps them');
  }

  /* ---- set up, loaded, paid with change, the change loaded back by the mint's answer -------------------------------------- */
  {
    const c = makeCard({ legacy: true, window: W });
    ok((await setUp(c)).sw === '9000', 'set up: a PIN, the record and an owner claimed under the PIN at the sixth asking');
    ok((await say(c, 'b0300102' + lc(K.piece(KS.id, 64, nonceOf('a')) + 'cd'.repeat(96) + '00'))).sw === '6700', 'LOAD_PROOF with P2 = 2 reads no unit byte: a P1 = 1 load with one more byte is 6700');
    ok((await say(c, 'b0300004' + lc(K.piece(KS.id, 64, nonceOf('a'))))).sw === '6b00', 'and a P2 with bit 2 is 6B00');
    const put = await say(c, 'b0300003' + lc('00' + K.piece(KS.id, 64, nonceOf('a')) + K.piece(KS.id, 16, nonceOf('b'))));
    ok(put.sw === '9000' && put.data === '0001', 'two pieces of the card’s unit, labelled: places 0 and 1', put.data);
    for (const a of KS.teach) await say(c, a);
    const kk = KS.keyOf(8);
    c.tap();
    await say(c, SELECT);
    await say(c, 'b0400000' + lc('31323334'));
    const begun = await say(c, 'b0220200' + lc('00'));
    ok(begun.data === u32(64) + c.groupKeys(0).t + '00'.repeat(33), 'a payment of the 64: its worth, its date’s t, no refund key for the date 0');
    await say(c, 'b0230000' + lc(u32(40) + '02' + 'ee'.repeat(32)));
    ok((await say(c, 'b0260000' + lc(u32(24) + '04' + 'ee'.repeat(32) + KS.id))).sw === '6a80', 'change bound to something that is no compressed point: 6A80, the payment given up');
    ok((await say(c, 'b0240000')).sw === '6985', 'and nothing is left to sign');
    await say(c, 'b0220200' + lc('00'));
    await say(c, 'b0230000' + lc(u32(40) + '02' + 'ee'.repeat(32)));
    ok((await say(c, 'b0260000' + lc(u32(24) + kk.K))).sw === '6700', 'the amount and the key alone, with no keyset: 6700');
    await say(c, 'b0220200' + lc('00'));
    await say(c, 'b0230000' + lc(u32(56) + '02' + 'ee'.repeat(32)));
    const B = await say(c, 'b0260000' + lc(u32(8) + kk.K + KS.id));
    ok(B.sw === '9000' && /^0[23]/.test(B.data), 'the card’s own change of 8, bound to the mint’s key for it: its blinded message');
    let waits = 0, sig;
    for (;;) { sig = await say(c, 'b0240000'); if (sig.data === '0001') { waits += 1; continue; } break; }
    ok(sig.sw === '9000' && sig.data.length === 128 && waits === 3, 'signed after the floor: three askings', String(waits));
    ok(CT.schnorrVerifyMessage(sig.data, c.state.lastText, c.groupKeys(0).P) === true, 'under the key of the date 0, P + t*G');
    const owedRow = await say(c, 'b019000000');
    ok(owedRow.data.slice(0, 4) === '0100' && owedRow.data.substr(4, 8) === u32(8) && owedRow.data.substr(12, 16) === KS.id && owedRow.data.substr(36, 66) === B.data && owedRow.data.substr(102, 66) === kk.K,
       'GET_CHANGE: one opening, 83 bytes, its number, amount, keyset, date, B_ and K', owedRow.data.slice(0, 40));
    ok((await say(c, 'b001000000')).data.substr(58, 2) === '01', 'GET_INFO byte 29: change owed');
    const ans = K.mintAnswer(kk.k, B.data);
    const other = K.mintAnswer(0x78n, B.data);
    c.tap();
    await say(c, SELECT);
    ok((await say(c, 'b0270002' + lc(ans))).sw === '6a9f', 'LOAD_CHANGE before its key is shown: 6A9F');
    ok((await say(c, KS.show(0, 3))).sw === '9000', 'its key shown by its path, by anyone');
    ok((await say(c, 'b0270002' + lc(other))).sw === '6a80', 'the mint’s answer under another key: 6A80');
    const bad = ans.slice(0, 260) + (ans.slice(260, 324) === 'ff'.repeat(32) ? '00' : 'ff').repeat(32) + ans.slice(324);
    ok((await say(c, 'b0270002' + lc(bad))).sw === '6a80', 'a proof that does not hold: 6A80');
    ok((await say(c, 'b0270002' + lc(ans.slice(0, 386)))).sw === '6700', 'the answer cut short: 6700');
    const got = await say(c, 'b0270002' + lc(ans));
    const Y = CT.hashToCurve(own(Buffer.from(c.state.slots[2].data ? c.secretOf(2) : '', 'utf8')));
    ok(got.sw === '9000' && got.data.slice(0, 4) === '0201' && got.data.substr(4, 16) === KS.id && got.data.substr(20, 8) === u32(8),
       'LOAD_CHANGE with no PIN, under the bound key: the piece in place 2, its proof kept', got.data.slice(0, 30));
    ok(got.data.substr(92, 66) === Y.multiply(kk.k).toHex(true), 'and its C is the mint’s signature on the secret itself (locked to the date’s key): k times the secret hashed to the curve');
    ok((await say(c, 'b019000000')).data === '00' && (await say(c, 'b001000000')).data.substr(58, 2) === '00', 'nothing is owed now');
    /* GET_DLEQ: e and s as the mint gave them, and the card's own blinding factor as r, so that a phone checks NUT-12 on the piece
     * as it is: C' = C + r K, B' = Y + r G, and e the hash of s G - e K, s B' - e C', K and C'. */
    const dl = await say(c, 'b01a02ff00');
    const de = BigInt('0x' + dl.data.substr(2, 64)), ds = BigInt('0x' + dl.data.substr(66, 64)), dr = BigInt('0x' + dl.data.substr(130, 64));
    const Kp = CT.pointFromHex(kk.K), Cpiece = CT.pointFromHex(got.data.substr(92, 66));
    const Cr = Cpiece.add(Kp.multiply(dr)), Br = Y.add(K.G.multiply(dr));
    const R1 = K.G.multiply(ds).subtract(Kp.multiply(de)), R2 = Br.multiply(ds).subtract(Cr.multiply(de));
    const eAgain = sha256(Buffer.from([R1, R2, Kp, Cr].map((q) => q.toHex(false).toLowerCase()).join(''), 'utf8')).toString('hex');
    ok(dl.data.slice(0, 2) === '01' && dl.data.substr(2, 128) === ans.slice(260) && eAgain === dl.data.substr(2, 64),
       'GET_DLEQ: the proof the card checked, e and s, with its own blinding factor as r: NUT-12 holds on the piece as the card keeps it');
    ok((await say(c, 'b0270002' + lc(ans))).sw === '6a88', 'the same answer again: the opening is not owed');
  }

  /* ---- a payment's answer lost on the air, the card pulled before it, and a copy ---------------------------------------- */
  {
    const c = makeCard({ legacy: true, window: W });
    await setUp(c);
    await say(c, 'b0300002' + lc(K.piece(KS.id, 8, nonceOf('c')) + K.piece(KS.id, 4, nonceOf('d'))));
    c.tap(); await say(c, SELECT); await say(c, 'b0400000' + lc('31323334'));
    c.leaveBefore('24', 1);
    await say(c, 'b0220200' + lc('00'));
    ok((await c.send('b0240000').then(() => 'answered', () => 'gone')) === 'gone' && c.state.slots[0].status === 1, 'pulled away as the signature is asked for: nothing is burned');
    c.tap(); await say(c, SELECT); await say(c, 'b0400000' + lc('31323334'));
    c.loseAnswerOf('24', 4);
    await say(c, 'b0220200' + lc('00'));
    for (let i = 0; i < 3; i++) await say(c, 'b0240000');
    ok((await c.send('b0240000').then(() => 'answered', () => 'gone')) === 'gone' && c.state.slots[0].status === 2, 'pulled away as the answer is on the air: the piece is burned');
    c.tap(); await say(c, SELECT);
    ok((await say(c, 'b025000040')).sw === '6982', 'SPEND_ALL_AGAIN with no PIN, for a signature given with one: 6982');
    await say(c, 'b0400000' + lc('31323334'));
    const again = await say(c, 'b025000040');
    ok(again.sw === '9000' && again.data === c.state.lastSig, 'and with it, the signature again');
    const twin = c.copy();
    ok(twin.key === c.key && twin.state.c === c.state.c && twin.state.slots[1].status === 1 && twin.state.verified === false && (await twin.send('b001000000')) === '6999', 'a copy has the card’s key, its c and pieces, and nothing of its tap');
  }

  /* ---- the sealed PIN, with the helper a reader seals with ---------------------------------------------------------------- */
  {
    const c = makeCard({ legacy: true, window: W });
    await say(c, SELECT);
    await say(c, 'b0410000' + lc('31323334'));
    const pk = (await say(c, 'b044010071')).data;
    const env = seal(pk.substr(32, 66), pk.substr(0, 32), 0x40, '04' + '31323334' + '00000000');
    ok((await say(c, 'b0400100' + lc(env))).sw === '9000' && c.state.verified, 'a PIN sealed by the helper opens on the card');
    ok((await say(c, 'b0400100' + lc(env))).sw === '6985', 'and the same envelope again finds its nonce spent');
    // GET_CARD P1 = 3 in the first set-up with no refund key: c sealed to the PIN key, for the reader's own E
    const n = (await say(c, 'b044010071')).data.slice(0, 32);
    const dh = crypto.createECDH('secp256k1');
    dh.setPrivateKey(Buffer.from('77'.repeat(32), 'hex'));
    const E = dh.getPublicKey(null, 'uncompressed');
    const sealedC = await say(c, 'b0160300' + lc(hex(E)));
    const block = sha256(Buffer.concat([Buffer.from('CashuCard/seal'), Buffer.from([1]), dh.computeSecret(Buffer.from(c.pinKey, 'hex')), E, Buffer.from(n, 'hex'), Buffer.from([0x16])]));
    ok(sealedC.sw === '9000' && hex(Buffer.from(sealedC.data, 'hex').map((v, i) => v ^ block[i])) === c.state.c, 'GET_CARD P1 = 3: the card’s c, sealed to the PIN key for the reader’s E');
  }

  /* ---- the hooks a recording needs ---------------------------------------------------------------------------------------- */
  {
    const c = makeCard({ legacy: true, window: W, key: '33'.repeat(32), c: '44'.repeat(32) });
    await setUp(c);
    c.setNextC('55'.repeat(32));
    c.setNewKey('66'.repeat(32), '77'.repeat(32));
    const n = (await say(c, 'b044000010')).data;
    ok((await say(c, 'b05100ad' + lc(proofFor('reset', n, '')))).sw === '9000' && c.state.c === '55'.repeat(32) && c.key === hex(CT.getPubKeyFromPrivKey(own(Buffer.from('66'.repeat(32), 'hex')))),
       'RESET_CARD draws the c and the keys it was given');
    await setUp(c);
    await say(c, 'b0300002' + lc(K.piece(KS.id, 8, nonceOf('e'))));
    ok(c.state.book.table[0].state === 0x40, 'a keyset entered by a load is not taught');
    c.markTaught();
    ok(c.state.book.table[0].state === 0x42, 'markTaught marks it, as the end of a teaching would');
  }

  /* ---- the rules a recording does not reach (tests/flashcard-card-cases.js, held to the applet by flashcard-applet.js) ------ */
  await runCases({
    fresh: async () => { const c = makeCard({ legacy: true, window: W, floorBits: 0x207fffff }); return { send: (a) => c.send(a), tap: async () => c.tap() }; },
    ok, CT,
  });

  /* What the page sends and what the phone carries are one list. The phone's gate (Foxy/Flashcard/CardGate.swift) lets through the
   * instructions it names and no others. */
  {
    const page = fs.readFileSync(path.join(__dirname, '..', 'build', 'wallet', '08a-flashcard.js'), 'utf8');
    const table = (/var CARD_INS = \{([\s\S]*?)\};/.exec(page) || [])[1] || '';
    const sends = Array.from(new Set((table.match(/'[0-9a-f]{2}'/g) || []).map((x) => x.slice(1, 3)))).sort();
    const gate = fs.readFileSync(path.join(__dirname, '..', 'Foxy', 'Flashcard', 'CardGate.swift'), 'utf8');
    const set = (/static let instructions: Set<UInt8> = \[([\s\S]*?)\n    \]/.exec(gate) || [])[1] || '';
    const carries = Array.from(new Set((set.replace(/\/\/.*$/gm, '').match(/0x[0-9A-Fa-f]{2}/g) || []).map((x) => x.slice(2).toLowerCase()))).sort();
    ok(sends.length >= 20, 'the page’s own table of instructions is read', String(sends.length));
    ok(sends.filter((x) => carries.indexOf(x) < 0).length === 0, 'the phone carries every instruction the page sends', 'not carried: ' + sends.filter((x) => carries.indexOf(x) < 0).join(' '));
    /* The other way is said and not held: the phone may carry an instruction of the 2.3 card ahead of the page that will send it,
     * and lets through nothing the card would not answer anyway. */
    const ahead = carries.filter((x) => sends.indexOf(x) < 0);
    if (ahead.length) console.log('note  the phone carries ' + ahead.length + ' instruction(s) the page does not send yet: ' + ahead.join(' '));
  }

  console.log(failed ? failed + ' flashcard-model check(s) failed'
    : 'the model answers all ' + run.n + ' commands as the frozen 2.3 applet did (' + run.exact + ' to the byte, ' + run.verified + ' verified)');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
