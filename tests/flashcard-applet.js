'use strict';
/* flashcard-applet.js: the model held to the applet itself, command by command.
 *
 *     sh <card repository>/tools/cardsim/run.sh 47435 plain      (in another terminal)
 *     node tests/flashcard-applet.js [port]
 *
 * The page suites tap a model of the card written in JavaScript
 * (tests/flashcard-card.js), which tests/flashcard-model.js holds to a
 * recording of the applet. This holds it to the applet as it runs: every
 * command below goes over a socket to the applet's own class in its simulator
 * (the card repository's CardServer, the bridge the iOS Simulator build talks
 * to, Foxy/Flashcard/CardLink.swift) and to the model, one after the other,
 * and the two answers are compared. The bridge's plain form gives its card the
 * simulator's one key, its secret c and its installation
 * (tests/fixtures/flashcard-transcript-keys.json), and the model is given the
 * same, so every answer that is not a draw of the card's own (a nonce, the
 * randomness inside a signature, the card's own change) is compared to the
 * byte; those are verified, each side under its own draws. The c a card draws
 * later (at a hand-over, at a reset) is read from the applet as a reader reads
 * it, sealed (GET_CARD P1 = 3), and given to the model.
 *
 * Opt in, and not in tools/check-all.sh: it needs a JDK and the card
 * repository (Cashu Card 2.3), and says so and passes over when no card is
 * listening. Run it at every change of the applet and before a build for a
 * phone. The page's own flows against the applet come with the page that speaks
 * 2.3; this file has the model's half.
 */
const net = require('net');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadReal, p256Public, p256Sign } = require('./harness');
const { makeCard, seal, VERSION, BUILT } = require('./flashcard-card');
const { runCases, caseKit, TIP } = require('./flashcard-card-cases');

const PORT = Number(process.argv[2]) || 47435;
const KEYS = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'flashcard-transcript-keys.json'), 'utf8'));
// a real block header older than TIP: it moves nothing on a card that has taken TIP
const OLD = '00e0ff3f5c9163e913a6431d7ef2fce013c71bc6a96a9fdaad1a020000000000000000000db1148f11b5c527caef5a8f54ed8bab7a2096b40d2a204b5c8e7f38d3501c5f7273c86af01e02177f6bf671';
const SELECT = '00a404000bf04341534855434152440100';
const PIN = '31323334';

let failed = 0, compared = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ': ' + detail : ''));
  if (!good) failed += 1;
};
const hex = (b) => Buffer.from(b).toString('hex');
const u32 = (n) => ('00000000' + (n >>> 0).toString(16)).slice(-8);
const u16 = (n) => ('0000' + (n & 0xffff).toString(16)).slice(-4);
const byte = (v) => ('0' + (v & 0xff).toString(16)).slice(-2);
const lc = (h) => byte(h.length / 2) + h;
const sha256 = (b) => crypto.createHash('sha256').update(b).digest();

/* One line out, one line back. */
function wire(port) {
  return new Promise((resolve, reject) => {
    const sock = net.connect(port, '127.0.0.1');
    let buf = '';
    const waiting = [];
    sock.on('data', (d) => {
      buf += d.toString('ascii');
      let at;
      while ((at = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, at).trim();
        buf = buf.slice(at + 1);
        const next = waiting.shift();
        if (next) next(line);
      }
    });
    sock.on('error', reject);
    sock.on('connect', () => resolve({
      ask: (line) => new Promise((res) => { waiting.push(res); sock.write(line + '\n'); }),
      close: () => sock.destroy(),
    }));
  });
}

(async () => {
  let w;
  try { w = await wire(PORT); } catch (e) {
    console.log('no card is listening on 127.0.0.1:' + PORT + ': start the Cashu Card repository’s bridge, `sh tools/cardsim/run.sh ' + PORT + ' plain` (it needs a JDK and Maven); nothing checked');
    process.exit(0);
  }
  const ctx = loadReal({});
  const W = ctx.window, CT = W.CashuTS;
  const own = (b) => W.Uint8Array.from(b);
  const KIT = caseKit(CT);
  const G = KIT.G;
  const pubOf = (d) => hex(CT.getPubKeyFromPrivKey(own(Buffer.from(d, 'hex'))));
  const verifyText = (sig, text, key) => { try { return CT.schnorrVerifyMessage(sig, text, key) === true; } catch (e) { return false; } };
  const verifyDigest = (sig, digest, key) => { try { return CT.schnorrVerifyDigest(sig, own(digest), key) === true; } catch (e) { return false; } };
  // a format-4 card proof secret (NUT-CCP), written here and not taken from the model: the applet's message is held to it
  const secretFor = (nonce, key, date, refund) => '["P2PK",{"nonce":"' + nonce + '","data":"' + key + '","tags":['
    + (date ? '["locktime","' + date + '"],["refund","' + refund + '"],' : '') + '["sigflag","SIG_ALL"]]}]';
  const OWNER_D = 0xc0ffeen, OWNER = p256Public(OWNER_D);
  const OWNER2_D = 0xd00dn, OWNER2 = p256Public(OWNER2_D);
  const proofFor = (label, nonce, value, d) => lc(p256Sign(d || OWNER_D, Buffer.concat([Buffer.from('CashuCard/' + label), Buffer.from(nonce, 'hex'), Buffer.from(value, 'hex')])));
  const { piece, record, REFUND, refundD } = KIT;
  const KS = KIT.mintKeyset(900, 8, 0), KU = KIT.mintKeyset(950, 8, 1, 1);
  const nonceOf = (tag) => sha256(Buffer.from('lane ' + tag)).toString('hex');

  /* ---- the two cards ---------------------------------------------------------------------------------------------------- */
  let model = null, resets = 0;
  const applet = async (apdu) => {
    const said = await w.ask('apdu ' + apdu);
    if (said === 'gone') throw new Error('the card left');
    return said.toLowerCase();
  };
  const fresh = async () => {
    await w.ask('ctl new');
    await w.ask('tap');
    resets = 0;
    model = makeCard({ window: W, key: KEYS.resets[0], pinKey: KEYS.resets[0], c: KEYS.c, install: KEYS.install });
  };
  const tap = async () => { await w.ask('tap'); model.tap(); };
  /* The same command to both, compared. `how`: 'exact' (the default); 'nonce' (sixteen bytes the card drew, which the model takes
   * from the applet); 'pinkey'; 'sig'; 'either'; or a function (appletData, modelData) that says whether the two agree. */
  const both = async (apdu, name, how) => {
    const a = await applet(apdu), m = await model.send(apdu);
    const as = a.slice(-4), ms = m.slice(-4), ad = a.slice(0, -4), md = m.slice(0, -4);
    compared += 1;
    let same = as === ms || how === 'either';
    if (as === ms) {
      if (how === 'nonce') same = ad.length === md.length;
      else if (how === 'pinkey') {
        const digest = sha256(Buffer.concat([Buffer.from('CashuCard/pinkey'), Buffer.from(ad.substr(32, 66), 'hex')]));
        same = as !== '9000' || (ad.substr(32, 66) === md.substr(32, 66) && verifyDigest(ad.substr(98, 128), digest, model.key) && verifyDigest(md.substr(98, 128), digest, model.key));
      } else if (how === 'sig') same = ad.length === md.length;
      else if (typeof how === 'function') same = how(ad, md);
      else if (how !== 'either') same = ad === md;
    }
    // the sixteen bytes the applet drew are the ones the owner's proofs and sealed PINs after this are made over: the model takes them
    if (as === '9000' && ms === '9000' && how === 'nonce') model.setNonce(ad);
    if (as === '9000' && ms === '9000' && how === 'pinkey') model.setNonce(ad.slice(0, 32));
    if (!same || process.env.FOXY_APPLET_VERBOSE) ok(same, name, process.env.FOXY_APPLET_WHOLE ? 'the applet ' + a + ', the model ' + m : 'the applet ' + a.slice(0, 72) + ', the model ' + m.slice(0, 72));
    return { a: ad, m: md, sw: as, msw: ms };
  };
  // a command each side builds from its own (a mint's answer to its own blinded message, say)
  const each = async (build, name, how) => {
    const aApdu = build('applet'), mApdu = build('model');
    const a = await applet(aApdu), m = await model.send(mApdu);
    compared += 1;
    const same = a.slice(-4) === m.slice(-4) && (typeof how === 'function' ? how(a.slice(0, -4), m.slice(0, -4)) : true);
    if (!same || process.env.FOXY_APPLET_VERBOSE) ok(same, name, process.env.FOXY_APPLET_WHOLE ? 'the applet ' + a + ', the model ' + m : 'the applet ' + a.slice(0, 72) + ', the model ' + m.slice(0, 72));
    return { a: a.slice(0, -4), m: m.slice(0, -4), sw: a.slice(-4) };
  };
  const nonce = async () => (await both('b044000010', 'GET_NONCE', 'nonce')).a;
  const owner = async (label, ins, p1, p2, value, name, expect, d) => {
    const n = await nonce();
    const r = await both('b0' + ins + p1 + p2 + lc(proofFor(label, n, value, d) + value), name);
    if (expect) ok(r.sw === expect, name + ': ' + expect, r.sw);
    return r;
  };
  const verify = (pin) => both('b0400000' + lc(pin || PIN), 'VERIFY_PIN');
  // the same command to both until it is not 6A98, every asking compared: the askings it took
  const held = async (apdu, name, most) => {
    let n = 0, r;
    for (;;) { r = await both(apdu, name + ', asking ' + (n + 1)); n += 1; if (r.sw !== '6a98' || n >= (most || 70)) break; }
    return Object.assign(r, { askings: n });
  };
  const claim = (key, name) => held('b0430000' + lc(key), name, 8);
  /* The card's c as a reader is given it, sealed (GET_CARD P1 = 3): to the PIN key for the reader's E with no refund key on the
   * record (the PIN key's scalar is the simulator's, `pinD`), to the refund key otherwise. The applet's answer is opened here. */
  const readC = async (pinD) => {
    const pk = await both('b044010071', 'GET_NONCE P1 = 1', 'pinkey');
    const n = pk.a.slice(0, 32);
    const toRefund = model.state.record.refund !== '00'.repeat(33);
    const dh = crypto.createECDH('secp256k1');
    dh.setPrivateKey(Buffer.from('5a'.repeat(32), 'hex'));
    const E = dh.getPublicKey(null, 'uncompressed');
    const said = await applet('b0160300' + (toRefund ? '' : lc(hex(E))));
    await model.send('b0160300' + (toRefund ? '' : lc(hex(E))));
    if (said.slice(-4) !== '9000') return { sw: said.slice(-4) };
    let Ehex = hex(E), x;
    if (toRefund) {
      Ehex = said.slice(0, 130);
      x = Buffer.from(CT.pointFromHex(Ehex).multiply(refundD).toHex(false).slice(2, 66), 'hex');
    } else {
      const mine = crypto.createECDH('secp256k1');
      mine.setPrivateKey(Buffer.from('5a'.repeat(32), 'hex'));
      x = mine.computeSecret(Buffer.from(pubOf(pinD), 'hex'));
    }
    const block = sha256(Buffer.concat([Buffer.from('CashuCard/seal'), Buffer.from([1]), x, Buffer.from(Ehex, 'hex'), Buffer.from(n, 'hex'), Buffer.from([0x16])]));
    return { sw: '9000', c: hex(Buffer.from(said.slice(toRefund ? 130 : 0, -4), 'hex').map((v, i) => v ^ block[i])) };
  };
  // the card's key for a date, as a reader works it out from the card key and the t SPEND_ALL_BEGIN answers
  const dateKey = (t) => CT.pointFromHex(model.key).add(G.multiply(BigInt('0x' + t))).toHex(true);
  /* A payment: places (P1 bit 1, and bit 0 with `units`), outputs [{ amount, B }], the card's change [amounts] in `keyset` under the keys
   * `ks` gives; the waits counted on each side, each signature held to its message under the card's key for the payment's date. */
  const pay = async (name, slots, outs, changes, expect, ks, units) => {
    // the pieces as each card holds them, read before the payment: a spent place is not shown to a reader with no PIN
    const kept = { applet: [], model: [] };
    for (const s of slots) {
      kept.applet.push((await applet('b013' + byte(s) + '0000')).slice(2, -4));
      kept.model.push((await model.send('b013' + byte(s) + '0000')).slice(2, -4));
    }
    const begun = await both('b022' + (units ? '03' : '02') + '00' + lc(slots.map(byte).join('')), name + ': SPEND_ALL_BEGIN');
    if (begun.sw !== '9000') { if (expect) ok(begun.sw === expect, name + ': ' + expect, begun.sw); return { sw: begun.sw }; }
    const side = { applet: { outs: '', B: [] }, model: { outs: '', B: [] } };
    if (outs.length) {
      await both('b0230000' + lc(outs.map((x) => u32(x.amount) + x.B).join('')), name + ': SPEND_ALL_OUTPUTS');
      outs.forEach((x) => { side.applet.outs += String(x.amount) + x.B; side.model.outs += String(x.amount) + x.B; });
    }
    for (const amount of changes) {
      const key = (ks || KS).keyOf(amount);
      const r = await both('b0260000' + lc(u32(amount) + key.K + (ks || KS).id), name + ': SPEND_ALL_CHANGE ' + amount, (a, m) => /^0[23][0-9a-f]{64}$/.test(a) && /^0[23][0-9a-f]{64}$/.test(m));
      if (r.sw !== '9000') { if (expect) ok(r.sw === expect, name + ': ' + expect, r.sw); return { sw: r.sw }; }
      side.applet.outs += String(amount) + r.a; side.model.outs += String(amount) + r.m;
      side.applet.B.push(r.a); side.model.B.push(r.m);
    }
    let aw = 0, mw = 0, a, m;
    for (;;) { a = await applet('b0240000'); if (a === '00019000') { aw += 1; continue; } break; }
    for (;;) { m = await model.send('b0240000'); if (m === '00019000') { mw += 1; continue; } break; }
    compared += 1;
    ok(a.slice(-4) === m.slice(-4) && aw === mw, name + ': signed after as many askings on each', 'the applet ' + aw + ' and ' + a.slice(-4) + ', the model ' + mw + ' and ' + m.slice(-4));
    if (expect) ok(a.slice(-4) === expect, name + ': ' + expect, a.slice(-4));
    if (a.slice(-4) !== '9000') return { sw: a.slice(-4), waits: aw };
    // each signature over its side's message: the pieces as each card holds them, under the date's keys, then the outputs and its own change
    const key = dateKey(begun.a.substr(8, 64)), refund = begun.a.slice(72);
    const textOf = (sideName) => kept[sideName].map((slot) => secretFor(slot.substr(24, 64), key, parseInt(slot.substr(154, 8), 16), refund) + slot.substr(88, 66)).join('')
      + side[sideName].outs;
    const aText = textOf('applet'), mText = textOf('model');
    ok(verifyText(a.slice(0, 128), aText, key), name + ': the applet’s signature good over its message, built here from the pieces it holds, under the date’s key');
    ok(verifyText(m.slice(0, 128), mText, key) && model.state.lastText === mText, name + ': and the model’s over its own', (model.state.lastText || '').slice(0, 80) + ' / ' + mText.slice(0, 80));
    return { sw: '9000', waits: aw, B: side, sigA: a.slice(0, 128), sigM: m.slice(0, 128), key, text: { applet: aText, model: mText } };
  };
  const teach = async (ks, name) => { let r; for (const a of ks.teach) r = await both(a, name); return r; };
  // every unspent piece the applet lists, a page at a time: { slot, amount, date }
  const unspentOnApplet = async () => {
    const found = [];
    for (let from = 0; from < 128;) {
      const page = (await applet('b017' + byte(from) + '0000')).slice(0, -4);
      for (let at = 2; at < page.length;) {
        const tag = parseInt(page.substr(at, 2), 16);
        if (tag & 0x80) { at += 2; continue; }
        found.push({ slot: tag, amount: parseInt(page.substr(at + 2 + 16, 8), 16), date: parseInt(page.substr(at + 2 + 154, 8), 16), keyset: page.substr(at + 2, 16) });
        at += 2 + 162;
      }
      from = parseInt(page.slice(0, 2), 16);
    }
    return found;
  };
  const slotOf = async (amount) => ((await unspentOnApplet()).find((x) => x.amount === amount) || { slot: -1 }).slot;

  /* ---- a card out of its packet ------------------------------------------------------------------------------------------ */
  await fresh();
  const chosen = await both(SELECT, 'SELECT by the whole AID');
  ok(chosen.a === VERSION, 'the applet is 2.3: ' + chosen.a, 'the model answers as ' + BUILT);
  const key = await both('b010000021', 'GET_PUBKEY');
  if (key.a !== pubOf(KEYS.resets[0])) {
    console.log('the card on ' + PORT + ' has a key of its own: start the bridge in its plain form (`sh tools/cardsim/run.sh ' + PORT + ' plain`), whose card has the simulator’s one key, so that the model can have it too; nothing more checked');
    w.close();
    process.exit(failed ? 1 : 0);
  }
  /* Every instruction from 00 to 5F with no data, at six P1s: what the card answers in a state, on both. Only what the card draws
   * for itself (GET_NONCE, AUTH) is verified and not compared. */
  const sweep = async (label) => {
    const before = failed;
    for (let ins = 0; ins < 0x60; ins++) {
      for (const p1 of [0, 1, 2, 3, 4, 0xff]) {
        const how = ins === 0x44 && p1 === 1 ? 'pinkey' : ins === 0x44 && p1 === 0 ? 'nonce' : 'exact';
        await both('b0' + byte(ins) + byte(p1) + '0000', label + ': ' + byte(ins) + ' with P1 ' + byte(p1), how);
      }
    }
    ok(failed === before, label + ': every instruction 00 to 5F at six P1s, no data, answered alike', compared + ' compared so far');
  };
  await sweep('a card out of its packet');
  await both('00b0000000', 'a command of another class');
  await both('b0300002' + lc(piece(KS.id, 8, nonceOf('a1'))), 'a load on a card with no PIN: 6A97');
  await both('b0220200' + lc('00'), 'a payment on a card with no PIN: 6A97');
  await both('b0270002' + lc('00'.repeat(194)), 'LOAD_CHANGE on a card with no PIN: 6A97');
  await both('b0430000' + lc(OWNER), 'a claim on a card with no PIN: 6A97');
  await both('b0380000' + lc(KS.id), 'KEYSET_KEYS on a card with no PIN: 6A97');
  await both('b01e000000', 'INBOX on a card with no record: 6A8C');

  /* ---- set up: the PIN, c read as a reader is given it, the record, the owner claimed in six askings ------------------------- */
  await both('b0410000' + lc('313233'), 'SET_PIN of three digits: 6700');
  await both('b0410000' + lc(PIN), 'SET_PIN');
  await both('b0410000' + lc('35353535'), 'SET_PIN again, the PIN not given: 6982');
  await both('b0430000' + lc(OWNER), 'a claim with the PIN not given: 6982');
  await verify();
  const first = await readC(KEYS.resets[0]);
  ok(first.sw === '9000' && first.c === KEYS.c, 'the plain bridge’s card has the c the recording’s card had at install, read sealed to its PIN key (GET_CARD P1 = 3), the model answering it to the byte', first.sw + ' ' + (first.c || '').slice(0, 16));
  // the first set-up's anchor (D204): in the first set-up, the card holding nothing, the header SET_HEADER takes becomes the clock even where it is older
  await both('b0360000' + lc(TIP), 'SET_HEADER in the first set-up: the tip');
  await both('b0360000' + lc(OLD), 'SET_HEADER in the first set-up: an older header becomes the clock');
  await both('b016000000', 'GET_CARD: the clock at the older header, the hardest kept');
  await both('b0320000' + lc(record(2)), 'SET_CARD of a unit that is neither: 6A80');
  await both('b0320000' + lc(record(0, '02' + 'ff'.repeat(32))), 'SET_CARD with a refund key that is no point: 6A80');
  await both('b0320000' + lc(record(0, undefined, undefined, hex(Buffer.from('fx1')))), 'SET_CARD with a design of small letters: 6A80');
  await both('b0320000' + lc(record(0, undefined, undefined, hex(Buffer.from('FX1')))), 'SET_CARD, sats, with a refund key and a design');
  await both('b016000000', 'GET_CARD: the record');
  await both('b0430000' + lc(OWNER + TIP.slice(0, 150)), 'SET_OWNER with an anchor cut short: 6700');
  await both('b0430000' + lc(OWNER + TIP.slice(0, 152) + '00000000'), 'SET_OWNER with an anchor without the work: 6A93');
  // a key that is no point of P-256: the card checks it itself, last of the checks, at the sixth asking (6A80)
  const offCurve = '04' + '11'.repeat(64);
  const offAnswer = await claim(offCurve, 'SET_OWNER with a key that is no point');
  ok(offAnswer.sw === '6a80' && offAnswer.askings === 6, 'a key that is no point is refused at the sixth asking: 6A80', offAnswer.sw + ' ' + offAnswer.askings);
  const firstFive = [];
  for (let i = 0; i < 3; i++) firstFive.push((await both('b0430000' + lc(OWNER + TIP), 'SET_OWNER, the claim, asking ' + (i + 1))).sw);
  await both('b001000000', 'GET_INFO between askings');
  const claimed = await claim(OWNER + TIP, 'SET_OWNER, claimed under the PIN, anchored at the tip');
  ok(firstFive.join(' ') === '6a98 6a98 6a98' && claimed.sw === '9000' && claimed.askings === 6, 'the claim holds for six askings, begun again by another command between', firstFive.join(' ') + ' ' + claimed.askings);
  await both('b001040000', 'GET_INFO P1 = 4');
  await both('b016000000', 'GET_CARD: the clock at the tip, the budget and the arming');
  await both('b0360000' + lc(OLD), 'an older header in the same first set-up, the card empty: the clock goes back to it');
  await both('b0360000' + lc(TIP), 'and the tip moves it on again');
  await both('b01e000000', 'INBOX: the week of the tip');
  await both('b0220200' + lc('00'), 'a payment in the time in the field that claimed: 6985');
  await sweep('a card just claimed, its PIN given');

  /* ---- the owner's numbers ---------------------------------------------------------------------------------------------------- */
  await tap();
  await both(SELECT, 'SELECT');
  await owner('set-limit', '34', '00', '00', u32(0) + u32(50) + u32(30) + '00' + u32(0), 'SET_LIMIT with a budget of 0: 6A80', '6a80');
  await owner('set-limit', '34', '00', '00', u32(0) + u32(50) + u32(30) + '07' + u32(0).slice(2), 'SET_LIMIT of 16 bytes: 6700', '6700');
  await owner('set-limit', '34', '00', '00', u32(0) + u32(50) + u32(30) + '07' + u32(0) + '02', 'SET_LIMIT with a switch of 2: 6A80', '6a80');
  await owner('set-limit', '34', '00', '00', u32(0) + u32(50) + u32(30) + '07' + u32(0), 'SET_LIMIT, 17 bytes: no day, 50 a payment, 30 with no PIN, 7 rolls, no rate', '9000');
  await verify();
  await both('b0300003' + lc('01' + piece(KU.id, 100, nonceOf('b1'))), 'dollars onto a sat card with a limit and no rate: 6A99');
  await owner('set-limit', '34', '00', '00', u32(0) + u32(50) + u32(30) + '07' + u32(100000) + '00', 'SET_LIMIT, 18 bytes, with the rate, 100,000 sats to the dollar, and the window of 24 hours', '9000');
  await owner('load', '45', '00', '00', '', 'ALLOW_LOAD: the owner’s grant (6200)', '6200');
  await both('b001030000', 'GET_INFO P1 = 3 with the grant: the limit on one payment and the rate');
  await both('b016000000', 'GET_CARD: the budget, and the rate as zeros');
  await tap();
  await both(SELECT, 'SELECT');
  await both('b001030000', 'GET_INFO P1 = 3 without it: zeros for both');
  await both('b001040000', 'GET_INFO P1 = 4 without it: no window start, no loads left said');

  /* ---- money on, under the keys of its dates --------------------------------------------------------------------------------- */
  await both('b0300002' + lc(piece(KS.id, 64, nonceOf('c1'))), 'a load without the PIN: 6982');
  await verify();
  await both('b0300000' + lc(piece(KS.id, 64, nonceOf('c1'))), 'a load without P2 bit 1, locked to the card key alone: 6A86');
  await both('b0300003' + lc('00' + piece(KS.id, 64, nonceOf('c1')) + piece(KS.id, 32, nonceOf('c2')) + piece(KS.id, 16, nonceOf('c3'))), 'three pieces of sats, labelled');
  await both('b0300102' + lc(piece(KS.id, 8, nonceOf('c4')) + 'd4'.repeat(96)), 'one with the mint’s proof');
  await both('b0300003' + lc('01' + piece(KU.id, 100, nonceOf('c5'))), 'dollars, a new keyset of the other unit, without the holder’s say: 6A9D');
  await owner('load', '45', '00', '00', '', 'ALLOW_LOAD', '6200');
  await both('b0300003' + lc('01' + piece(KU.id, 100, nonceOf('c5'))), 'with it: the dollars go on, their keyset marked');
  await both('b0300003' + lc('00' + piece(KU.id, 4, nonceOf('c6'))), 'sats in the dollars’ keyset: 6A9B');
  await both('b0300002' + lc(piece(KS.id, 64, nonceOf('c1'))), 'a piece that is on the card: 6A94');
  await both('b0300002' + lc(piece(KS.id, 2, nonceOf('c7'), 1900000000)), 'a dated piece, the card having a refund key');
  await both('b0300002' + lc(piece(KS.id, 2, nonceOf('c8')).slice(0, 88) + '03' + 'ff'.repeat(32) + u32(0)), 'a piece whose C is no point: 6A80');
  await both('b01d0000' + lc(u32(0)), 'GROUP_KEYS of the date 0');
  await both('b01d0000' + lc(u32(1900000000)), 'GROUP_KEYS of a date');
  await both('b01d0000' + lc('00'), 'GROUP_KEYS of one byte: 6700');
  ok((await teach(KS, 'KEYSET_KEYS, the sats keyset')).a === KS.answer, 'KEYSET_KEYS: the sats keyset taught, version 00, its ID answered');
  ok((await teach(KU, 'KEYSET_KEYS, the dollars keyset')).a === KU.answer, 'and the dollars keyset, version 01 with its unit, its 33-byte ID answered');
  await both('b0380000' + lc(KU.id + hex(Buffer.from('|unit:sat'))), 'KEYSET_KEYS of the dollars keyset with the sats tail: 6A80');
  await both('b0380400', 'KEYSET_KEYS P1 = 4: 6A86');
  for (const [apdu, name] of [['b001030000', 'GET_INFO P1 = 3'], ['b001040000', 'GET_INFO P1 = 4: loads left'], ['b016020000', 'GET_CARD P1 = 2: the table, taught'], ['b011010000', 'GET_BALANCE P1 = 1'],
    ['b011000004', 'GET_BALANCE'], ['b017000000', 'GET_PIECES'], ['b017000300', 'GET_PIECES, the short listing'], ['b0170002' + lc('000204'), 'GET_PIECES by name'],
    ['b01a0003ff', 'GET_DLEQ of places 0 and 3'], ['b01a03ff00', 'GET_DLEQ of place 3'], ['b018020000', 'GET_LOG P1 = 2'], ['b014000080', 'GET_SLOT_STATUS'], ['b012000001', 'GET_PROOF_COUNT']]) {
    await both(apdu, name);
  }

  /* ---- a payment with the card's own change, the key shown, and the change back ------------------------------------------------ */
  await tap();
  await both(SELECT, 'SELECT');
  await verify();
  const B1 = '02' + sha256(Buffer.from('out1')).toString('hex');
  await both('b0220000' + lc('00'), 'SPEND_ALL_BEGIN without P1 bit 1: 6A86');
  const paid64 = await pay('a payment of 64 with 32 out and 32 back', [0], [{ amount: 32, B: B1 }], [32]);
  ok(paid64.waits === 3, 'within the limit on one payment, the floor: three askings', String(paid64.waits));
  const rows = await both('b019000000', 'GET_CHANGE', (a, m) => a.length === m.length && a.slice(0, 36) === m.slice(0, 36) && a.slice(102) === m.slice(102));
  await both('b001000000', 'GET_INFO: change owed');
  await owner('load', '45', '00', '00', '', 'ALLOW_LOAD', '6200');
  await both('b018030000', 'GET_LOG P1 = 3: the receipts with their units', (a, m) => a.length === m.length && a.slice(0, 32) === m.slice(0, 32) && a.slice(96) === m.slice(96));
  await both('b018020000', 'GET_LOG P1 = 2');
  await both('b01b000000', 'GET_OUTBOX P1 = 0 in the time in the field that paid', (a, m) => a.length === m.length && a.slice(0, 26) === m.slice(0, 26));
  // the packet: every byte but the payment's signature and the descriptor, which each side drew
  const packet = async (side) => {
    let body = '';
    for (let off = 0; ; off += 200) {
      const r = side === 'applet' ? await applet('b01b0100' + lc(u16(off) + 'c8')) : await model.send('b01b0100' + lc(u16(off) + 'c8'));
      if (r.slice(-4) !== '9000') break;
      body += r.slice(0, -4);
    }
    return body;
  };
  const pa = await packet('applet'), pm = await packet('model');
  compared += 2;
  // each card's own change output is its own draw: its B_ is put aside on each side before the two are compared
  const pas = pa.split(paid64.B.applet.B[0]).join('B'), pms = pm.split(paid64.B.model.B[0]).join('B');
  ok(pa.length === pm.length && pa.length > 256 && pas.slice(0, -256) === pms.slice(0, -256) && pas !== pa,
    'GET_OUTBOX P1 = 1: the packet alike to the byte but for the card’s own change and the two signatures', pa.length / 2 + ' bytes');
  ok(pa.substr(14, 66) === paid64.key && pm.substr(14, 66) === paid64.key, 'and the packet names the card’s key for the date 0, P + t*G');
  await tap();
  await both(SELECT, 'SELECT');
  await both('b01b000000', 'GET_OUTBOX in a later time in the field, to a reader not told: 6982');
  const opening = parseInt(rows.a.slice(2, 4), 16);
  const Bof = { applet: rows.a.substr(36, 66), model: rows.m.substr(36, 66) };
  const k32 = KS.keyOf(32).k;
  await each((side) => 'b027' + byte(opening) + '00' + lc(KIT.mintAnswer(k32, Bof[side])), 'LOAD_CHANGE without P2 bit 1: 6A86', (a, m) => a === m);
  await each((side) => 'b027' + byte(opening) + '02' + lc(KIT.mintAnswer(k32, Bof[side])), 'LOAD_CHANGE before its key is shown: 6A9F', (a, m) => a === m);
  await both(KS.show(opening, 4), 'KEYSET_KEYS P1 = 3 by the path of another amount: 6A80');
  await both(KS.show(opening, 5, KS.keys[6].K), 'KEYSET_KEYS P1 = 3 binding another key with no PIN: 6982');
  await both(KS.show(opening, 5), 'KEYSET_KEYS P1 = 3: the bound key shown, with no PIN');
  await each((side) => 'b027' + byte(opening) + '02' + lc(KIT.mintAnswer(0x78n, Bof[side])), 'LOAD_CHANGE under another key: 6A80', (a, m) => a === m);
  await each((side) => 'b027' + byte(opening) + '02' + lc(KIT.mintAnswer(k32, Bof[side]).slice(0, 380)), 'LOAD_CHANGE cut short: 6700', (a, m) => a === m);
  const loaded = await each((side) => 'b027' + byte(opening) + '02' + lc(KIT.mintAnswer(k32, Bof[side])), 'LOAD_CHANGE with no PIN, under the bound key, shown',
    (a, m) => a.length === m.length && a.slice(0, 28) === m.slice(0, 28) && a.slice(-8) === m.slice(-8));
  ok(loaded.sw === '9000', 'LOAD_CHANGE: the change goes on', loaded.sw);
  // each side's piece is the mint's signature on its own secret, locked to the date's key: C = k Y, Y the secret hashed to the curve
  for (const [sideName, said] of [['applet', loaded.a], ['model', loaded.m]]) {
    const n = said.substr(28, 64), C = said.substr(92, 66);
    const Y = CT.hashToCurve(own(Buffer.from(secretFor(n, paid64.key, 0, ''), 'utf8')));
    ok(Y.multiply(k32).toHex(true) === C, 'the ' + sideName + '’s change piece: C is k times its secret, locked to P + t*G, hashed to the curve');
  }
  await both('b019000000', 'GET_CHANGE: nothing owed');
  await both('b001020000', 'GET_INFO P1 = 2');
  await both('b011000004', 'GET_BALANCE');

  /* ---- the paid list ---------------------------------------------------------------------------------------------------------- */
  await verify();
  await both('b0310000', 'CLEAR_SPENT: the place paid with freed');
  await both('b0300002' + lc(piece(KS.id, 64, nonceOf('c1'))), 'the piece paid with, loaded again: 6A94, the paid list');
  await both('b0170002' + lc('00'), 'GET_PIECES by name of the place it was in');

  /* ---- the limit on one payment, a second payment, the grant ---------------------------------------------------------------- */
  await tap();
  await both(SELECT, 'SELECT');
  await verify();
  const B2 = '03' + sha256(Buffer.from('out2')).toString('hex');
  const within = await pay('32 and 16, 48 within a limit of 50 a payment', [await slotOf(32), await slotOf(16)], [{ amount: 48, B: B2 }], []);
  ok(within.waits === 3, 'within the limit on one payment: the floor', String(within.waits));
  await both('b0300002' + lc(piece(KS.id, 128, nonceOf('e1'))), 'a piece of 128');
  const second = await pay('128 over a limit of 50, and a second payment in the time in the field', [await slotOf(128)], [{ amount: 128, B: B2 }], []);
  ok(second.waits === 17, 'three limits’ worth: ten askings and four more, past the floor of three', String(second.waits));
  await both('b0300002' + lc(piece(KS.id, 64, nonceOf('e4'))), 'a piece of 64');
  await owner('load', '45', '00', '00', '', 'ALLOW_LOAD', '6200');
  const granted = await pay('64 over the limit with the owner’s grant in the tap: the first limit’s worth over and no more', [await slotOf(64)], [{ amount: 61, B: B2 }], [1, 1, 1]);
  ok(granted.waits === 11, 'ten askings and the floor, less two for three outputs of change, and nothing for the second payment', String(granted.waits));
  await tap();
  await both(SELECT, 'SELECT');
  await verify();
  await both('b0300002' + lc(piece(KS.id, 128, nonceOf('e2')) + piece(KS.id, 4, nonceOf('e3'))), 'a piece of 128 and one of 4');

  /* ---- the allowance with no PIN, and the day ---------------------------------------------------------------------------------- */
  await tap();
  await both(SELECT, 'SELECT');
  const four = await slotOf(4);
  await pay('4 with no PIN, under the allowance of 30', [four], [{ amount: 4, B: B1 }], []);
  await both('b025000040', 'SPEND_ALL_AGAIN with no PIN, for a signature given with none', 'sig');
  const big = await slotOf(128);
  await pay('128 with no PIN, past the allowance: 6A9E', [big], [{ amount: 128, B: B1 }], [], '6a9e');
  await both('b001010000', 'GET_INFO P1 = 1: the allowance and its count');
  await both('b016000000', 'GET_CARD to a reader not told: the window’s start as zeros');
  await verify();
  await both('b001040000', 'GET_INFO P1 = 4: the no-PIN window’s start, told');
  await owner('set-limit', '34', '00', '00', u32(100), 'SET_LIMIT: a day of 100', '9000');
  await pay('128 with the PIN, past the day: 6A8F, written in the log', [big], [{ amount: 128, B: B1 }], [], '6a8f');
  await both('b018000000', 'GET_LOG: the refusals');
  await owner('set-limit', '34', '00', '00', u32(0), 'SET_LIMIT: no day', '9000');

  /* ---- a usd payment, counted at the rate, with change in the dollars keyset -------------------------------------------------- */
  await tap();
  await both(SELECT, 'SELECT');
  await verify();
  await owner('set-limit', '34', '00', '00', u32(0) + u32(1000000), 'SET_LIMIT, 8 bytes: a payment of up to 1,000,000 waits nothing', '9000');
  const usd = await slotOf(100);
  await both('b0220300' + lc(byte(usd) + byte(big)), 'dollars and sats in one payment: 6A9A');
  await both('b0220200' + lc(byte(usd)), 'dollars by a reader that reads no units: 6A9B');
  await pay('the dollar piece, 100 cents, change in the sats keyset: 6A9B', [usd], [{ amount: 36, B: B2 }], [64], '6a9b');
  const usdPaid = await pay('the dollar piece, 100 cents, with 64 back in its own keyset', [usd], [{ amount: 36, B: B2 }], [64], null, KU, true);
  await owner('load', '45', '00', '00', '', 'ALLOW_LOAD', '6200');
  await both('b018020000', 'GET_LOG P1 = 2: the other unit’s count');
  await both('b018030000', 'GET_LOG P1 = 3', (a, m) => a.length === m.length && a.slice(0, 8) === m.slice(0, 8));
  await both('b001030000', 'GET_INFO P1 = 3: the last unit');
  await each((side) => 'b0250100' + lc(sha256(Buffer.from(usdPaid.text[side], 'utf8')).toString('hex')), 'SPEND_ALL_AGAIN P1 = 1, each card asked by the hash of its own message: the signature kept beside that receipt',
    (a, m) => a === usdPaid.sigA && m === usdPaid.sigM);
  await both('b0250100' + lc(sha256(Buffer.from('no such message')).toString('hex')), 'SPEND_ALL_AGAIN P1 = 1 by a hash no receipt has: 6A88');

  /* ---- every opening owed given up by the owner ---------------------------------------------------------------------------- */
  // the rows of GET_CHANGE agree but for B_, which each card drew for itself
  const rowsAlike = (a, m) => a.length === m.length && a.slice(0, 2) === m.slice(0, 2)
    && Array.from({ length: parseInt(a.slice(0, 2), 16) }, (_, i) => 2 + i * 166).every((at) => a.substr(at, 34) === m.substr(at, 34) && a.substr(at + 100, 66) === m.substr(at + 100, 66));
  const owedNow = await both('b019000000', 'GET_CHANGE: the three openings of 1 and the dollars’ 64 owed', rowsAlike);
  const numbers = Array.from({ length: parseInt(owedNow.a.slice(0, 2), 16) }, (_, i) => parseInt(owedNow.a.substr(2 + i * 166, 2), 16));
  ok(numbers.length === 3, 'three to a page', String(numbers.length));
  await owner('reset', '51', '01', byte(numbers[0] + 1), byte(numbers[0]), 'the let-go with a number that is not P2: 6B00', '6b00');
  for (const k of numbers) await owner('reset', '51', '01', byte(k), byte(k), 'the owner gives opening ' + k + ' up', '9000');
  const rest = await both('b019000000', 'GET_CHANGE: the fourth', rowsAlike);
  for (let i = 0; i < parseInt(rest.a.slice(0, 2), 16); i++) {
    const k = parseInt(rest.a.substr(2 + i * 166, 2), 16);
    await owner('reset', '51', '01', byte(k), byte(k), 'the owner gives opening ' + k + ' up', '9000');
  }
  await both('b019000000', 'GET_CHANGE: nothing owed');
  await both('b001000000', 'GET_INFO: no change owed');
  await both('b018000000', 'GET_LOG: the let-go is in it');

  /* ---- REFRESH, the inbox, c sealed to the refund key ------------------------------------------------------------------------- */
  await owner('refresh', '53', '00', '00', TIP, 'REFRESH: the tip again, the budget full', '9000');
  await both('b0530100' + lc(TIP), 'REFRESH P1 = 1 on an owned card: 6A91');
  await both('b01e000000', 'INBOX');
  await owner('load', '45', '00', '00', '', 'ALLOW_LOAD', '6200');
  const sealedToRefund = await readC(KEYS.resets[0]);
  ok(sealedToRefund.sw === '9000' && sealedToRefund.c === KEYS.c, 'GET_CARD P1 = 3 with a refund key: c sealed to it, the refund key’s scalar opens it', sealedToRefund.sw);

  /* ---- everything off, the hand-over to another owner, and the card reset ------------------------------------------------------ */
  await tap();
  await both(SELECT, 'SELECT');
  await verify();
  for (;;) {
    const left = await unspentOnApplet();
    if (!left.length) break;
    const date = left[0].date, ks = left[0].keyset;
    const r = await pay('emptying the card', left.filter((x) => x.date === date && x.keyset === ks).map((x) => x.slot), [{ amount: 1, B: B1 }], [], null, null, ks === KU.id);
    if (r.sw !== '9000') break;
  }
  await both('b0310000', 'CLEAR_SPENT');
  const handed = await owner('set-owner', '43', '00', '00', OWNER2, 'SET_OWNER by the owner’s proof: a hand-over', '9000');
  // the applet drew a new c: read it as the new owner's phone would, with its grant, sealed to the PIN key (the refund key went with the last owner)
  await owner('load', '45', '00', '00', '', 'ALLOW_LOAD by the new owner', '6200', OWNER2_D);
  const after1 = await readC(KEYS.resets[0]);
  ok(handed.sw === '9000' && after1.sw === '9000' && after1.c !== KEYS.c, 'a hand-over draws a new c', after1.sw);
  model.state.c = after1.c;
  await owner('load', '45', '00', '00', '', 'ALLOW_LOAD by the new owner', '6200', OWNER2_D);
  const readAgain = await readC(KEYS.resets[0]);
  ok(readAgain.c === after1.c, 'and the model, given it, seals it as the applet does');
  await both('b01e000000', 'INBOX under the new c');
  await both('b016000000', 'GET_CARD: no refund key, the history gone');
  await both('b018000000', 'GET_LOG: nothing in it');
  await both('b01b000000', 'GET_OUTBOX: the last owner’s record gone', 'either');
  await verify();
  await owner('change-pin', '42', '00', '00', '35353535', 'CHANGE_PIN by the new owner', '9000', OWNER2_D);
  await verify('35353535');
  await both('b0300002' + lc(piece(KS.id, 64, nonceOf('c1'))), 'a piece paid with under the last c goes on again: the paid list is gone');
  await both('b0300002' + lc(piece(KS.id, 2, nonceOf('h2'), 1900000000)), 'a dated piece before the new owner names a refund key: 6A8E');
  await tap();
  await both(SELECT, 'SELECT');
  await verify('35353535');
  await pay('emptying the card again', [await slotOf(64)], [{ amount: 1, B: B1 }], []);
  await both('b0310000', 'CLEAR_SPENT');
  // the keys the simulator gives a card it resets are the next of its sequence: the model is given them before the command
  resets += 1;
  model.setNewKey(KEYS.resets[resets], KEYS.resets[resets]);
  await owner('reset', '51', '00', 'ad', '', 'RESET_CARD', '9000', OWNER2_D);
  await tap();
  await both(SELECT, 'SELECT');
  const after = await applet('b010000021');
  ok(after.slice(0, -4) === pubOf(KEYS.resets[resets]), 'after RESET_CARD the applet has the next key of the simulator’s sequence', after.slice(0, 20));
  await both('b001040000', 'GET_INFO: a card out of its packet, with its clock');
  await both('b016000000', 'GET_CARD: the record gone, the clock’s time kept');
  await both('b0410000' + lc(PIN), 'SET_PIN: a new first set-up');
  await verify();
  const afterReset = await readC(KEYS.resets[resets]);
  ok(afterReset.sw === '9000' && afterReset.c !== after1.c, 'a reset draws a new c, read sealed to the new PIN key', afterReset.sw);
  model.state.c = afterReset.c;
  await both('b0320000' + lc(record(0)), 'SET_CARD');
  await both('b01e000000', 'INBOX under the reset card’s c');

  /* ---- a locked card ----------------------------------------------------------------------------------------------------------- */
  await fresh();
  await both(SELECT, 'SELECT');
  await both('b0410000' + lc(PIN), 'SET_PIN');
  await verify();
  await both('b0320000' + lc(record(0)), 'SET_CARD');
  await claim(OWNER, 'SET_OWNER');
  await owner('lock', '50', '00', 'de', '', 'LOCK_CARD', '9000');
  await both('b0300002' + lc(piece(KS.id, 8, nonceOf('f1'))), 'a load on a locked card: 6986');
  await both('b0360000' + lc(TIP), 'a header on a locked card');
  await both('b01e000000', 'INBOX on a locked card: 6986');
  await owner('change-pin', '42', '00', '00', '35353535', 'CHANGE_PIN on a locked card whose PIN is not blocked: 6986', '6986');
  await sweep('a locked card');

  /* ---- a card with no owner: the history held for, the holder's say, the reset by the PIN ------------------------------------- */
  await fresh();
  await both(SELECT, 'SELECT');
  await both('b0410000' + lc(PIN), 'SET_PIN');
  await both('b0400000' + lc('39393939'), 'VERIFY_PIN, a wrong PIN: 63C1');
  await both('b0400000' + lc(PIN), 'VERIFY_PIN after a wrong try: the wait of one asking, 6A98');
  await both('b0400000' + lc(PIN), 'VERIFY_PIN after the wait');
  await both('b0320000' + lc(record(0)), 'SET_CARD in the first set-up, with no owner');
  await owner('set-limit', '34', '00', '00', u32(0), 'SET_LIMIT by an owner there is not: 6A90');
  await both('b0330000' + lc(u32(0) + u32(40) + u32(20)), 'SET_LIMIT by the PIN, in the first set-up');
  await both('b0300002' + lc(piece(KS.id, 16, nonceOf('g1')) + piece(KS.id, 8, nonceOf('g2'))), 'two pieces under the PIN, no owner');
  await tap();
  await both(SELECT, 'SELECT');
  await both('b0300002' + lc(piece(KS.id, 4, nonceOf('g3'))), 'a load with no PIN: 6982');
  await pay('8 with no PIN, under the allowance', [1], [{ amount: 8, B: B1 }], []);
  await both('b018000000', 'GET_LOG in the time in the field that paid: 6985');
  await tap();
  await both(SELECT, 'SELECT');
  await verify();
  const hist = await held('b018000000', 'GET_LOG of a card with no owner, held for');
  ok(hist.sw === '9000' && hist.askings === 10, 'the history of a card with no owner, held ten askings', hist.askings);
  await both('b001030000', 'GET_INFO P1 = 3 to the holder’s say: the limit on one payment');
  await both('b018010000', 'GET_LOG P1 = 1: the receipts, open now');
  await both('b0530100' + lc(TIP), 'REFRESH P1 = 1, the header alone under the PIN in a held tap');
  await both('b0220200' + lc('00'), 'a payment in the time in the field that read the history: 6985');
  await tap();
  await both(SELECT, 'SELECT');
  await verify();
  await pay('16 with the PIN', [0], [{ amount: 16, B: B1 }], []);
  await tap();
  await both(SELECT, 'SELECT');
  await verify();
  await both('b0310000', 'CLEAR_SPENT');
  await both('b05100ad', 'the reset by the PIN with no held tap: 6982');
  await held('b018000000', 'GET_LOG, held for again');
  const pinReset = await held('b05100ad', 'RESET_CARD by the PIN, held', 70);
  ok(pinReset.sw === '9000' && pinReset.askings === 60, 'the reset by the PIN holds sixty askings', pinReset.askings);
  await both('b001000000', 'GET_INFO after the reset by the PIN');

  /* ---- the certificate, on a card out of its packet ---------------------------------------------------------------------------- */
  await fresh();
  await both(SELECT, 'SELECT');
  await both('b01cff0000', 'CERT_READ: none');
  const form1 = hex(Buffer.from('CCP-CERT')) + '01' + '01' + key.a + '0004' + 'a1b2c3d4' + '0002' + 'eeff' + '0000';
  await both('b0540000' + lc('0000' + form1.slice(0, 40)), 'CERT_WRITE, the first piece');
  await both('b0540000' + lc(u16(20) + form1.slice(40)), 'CERT_WRITE, the rest');
  await both('b0540100' + lc(u16(form1.length / 2) + sha256(Buffer.from('nothing')).toString('hex')), 'CERT_WRITE, sealed with another hash: 6A80');
  await both('b0540100' + lc(u16(form1.length / 2) + sha256(Buffer.from(form1, 'hex')).toString('hex')), 'CERT_WRITE, sealed');
  await both('b01cff0000', 'CERT_READ: sealed, its length');
  await both('b01c000000', 'CERT_READ: page 0');
  await both('b01c010000', 'CERT_READ: page 1, past its end: 6A83');
  await both('b0540000' + lc('0000' + 'aa'), 'CERT_WRITE once sealed: 6985');
  await both('b0410000' + lc(PIN), 'SET_PIN');
  await verify();
  await both('b0320000' + lc(record(0)), 'SET_CARD');
  await claim(OWNER, 'SET_OWNER');
  await tap();
  await both(SELECT, 'SELECT');
  await owner('reset', '51', '00', 'ad', '', 'RESET_CARD of a certified card', '9000');
  await both('b010000000', 'GET_PUBKEY: the certified card keeps its key');
  await both('b01cff0000', 'CERT_READ: and its certificate');

  /* the sealed PIN: the model's helper seals to the applet's PIN key and the applet opens it */
  {
    await fresh();
    await both(SELECT, 'SELECT');
    await both('b0410000' + lc(PIN), 'SET_PIN');
    const pk = await both('b044010071', 'GET_NONCE P1 = 1', 'pinkey');
    const env = seal(pk.a.substr(32, 66), pk.a.slice(0, 32), 0x40, '04' + PIN + '00000000');
    const r = await both('b0400100' + lc(env), 'VERIFY_PIN sealed by the helper');
    ok(r.sw === '9000', 'the helper’s envelope opens on the applet', r.sw);
  }

  /* the rules a recording does not reach (tests/flashcard-card-cases.js), each answer held to the expected one on the applet itself,
   * as check-all holds the model to them */
  {
    const before = failed;
    let n = 0;
    await runCases({
      fresh: async () => { await w.ask('ctl new'); await w.ask('tap'); return { send: (a) => applet(a), tap: async () => { await w.ask('tap'); } }; },
      ok: (good, name, detail) => { n += 1; if (!good) ok(false, name + ' (on the applet)', detail); },
      CT,
      teachEntered: true,
    });
    ok(failed === before, 'the ' + n + ' checks of tests/flashcard-card-cases.js answer on the applet as check-all holds the model to');
  }

  w.close();
  console.log('\n' + (failed ? failed + ' flashcard-applet check(s) failed' : 'the model answers as the frozen ' + BUILT + ' applet does: ' + compared + ' commands compared'));
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
