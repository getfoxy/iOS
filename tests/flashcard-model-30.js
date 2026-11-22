'use strict';
/* flashcard-model-30.js: the model of a card of software 3.0 answers as the 3.0 applet does.
 *
 *     node tests/flashcard-model-30.js
 *
 * tests/fixtures/flashcard-transcript-30.json is the card repository's spec/vectors/transcript.json on Island Bitcoin’s 3.0 (chip-3.0-ib, with D228)
 * (1,027 exchanges, recorded under jCardSim by CashuAppletTest), copied unchanged; its SHA-256 is in
 * tests/fixtures/flashcard-transcript-keys-30.json with the simulated card's scalars. The model (tests/flashcard-card.js made
 * with `version: '3.0'`) is sent every command as recorded and its answer compared: to the byte where the recording says
 * `exact` (and `sealed`, `receipt`, `key`), verified where it is a key or a signature another card would make differently. Up
 * to the first RESET_CARD that goes through, all of it; after it the simulated card has drawn a c this test does not have (its
 * keys it does), so there every status word is compared and every answer that does not hang on c. Two things the recorder did
 * off the wire the model is told of too, as tests/flashcard-model.js does for 2.3: every keyset entry in use taught before each
 * SPEND_ALL_CHANGE, and an opening's key shown before a LOAD_CHANGE that has no KEYSET_KEYS P1 = 3 before it.
 *
 * The same replay as the card libraries' (card-ts test/replay-3.0.test.ts), on this repository's model.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadReal } = require('./harness');
const { makeCard, AID, VERSION, VERSION_30, OPENER_AID } = require('./flashcard-card');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ': ' + detail));
  if (!good) failed += 1;
};
const read = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8'));
const ctx = loadReal({});
const W = ctx.window, CT = W.CashuTS;
const own = (b) => W.Uint8Array.from(b);
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest();
const hex = (b) => Buffer.from(b).toString('hex');
const verify = (sig, digest, key) => { try { return CT.schnorrVerifyDigest(sig, own(digest), key) === true; } catch (e) { return false; } };
const verifyText = (sig, text, key) => { try { return CT.schnorrVerifyMessage(sig, text, key) === true; } catch (e) { return false; } };

/* The first RESET_CARD that goes through: past it the simulator's card has a c this replay is not given. */
const firstReset = (T) => T.findIndex((e) => e.apdu.startsWith('b051') && e.apdu.substr(4, 2) === '00' && e.sw === '9000');

async function replay(T, keys, upTo, all) {
  const card = makeCard({ version: '3.0', window: W, key: keys.card, pinKey: keys.pin, c: keys.c, install: keys.install });
  const fails = [];
  const check = (good, name, detail) => { if (!good) fails.push(name + (detail ? ': ' + detail : '')); };
  let exact = 0, verified = 0, statusWords = 0;
  let pay = null;
  const shownBefore = new Set();
  const end = all ? T.length : upTo;
  for (let i = 0; i < end; i++) {
    const e = T[i];
    const name = i + ' ' + e.name;
    const afterReset = i >= upTo;
    if (i === upTo) card.setNewKey(keys.afterReset.card, keys.afterReset.pin, keys.afterReset.cStandIn);
    if (afterReset && e.apdu.startsWith('b0430000d8')) card.setNextC(keys.handOverCStandIn);
    if (e.kind === 'reset') { card.tap(); pay = null; shownBefore.clear(); continue; }
    if (e.apdu.slice(0, 4) === 'b026') card.markTaught();
    if (e.apdu.slice(0, 6) === 'b03803') shownBefore.add(parseInt(e.apdu.substr(10, 2), 16));
    if (e.apdu.slice(0, 4) === 'b027' && !shownBefore.has(parseInt(e.apdu.substr(4, 2), 16))) card.markShown(parseInt(e.apdu.substr(4, 2), 16));
    if (e.nonce !== undefined && e.r !== undefined) card.setChange(e.nonce, e.r);
    const got = await card.send(e.apdu);
    const sw = got.slice(-4), data = got.slice(0, -4);
    check(sw === e.sw, name + ': the status word', 'the applet ' + e.sw + ', the model ' + sw);
    statusWords += 1;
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
    if (afterReset) {
      // past the reset only what does not hang on the card's c: the dates' keys, the change points and the openings do
      if (e.kind === 'nonce' || e.kind === 'pinkey') card.setNonce(e.data.substr(0, 32));
      if (e.kind !== 'exact' || ins === '22' || ins === '26' || ins === '19') continue;
      check(data === e.data, name + ': the answer, after the reset', 'the applet ' + e.data.slice(0, 64) + ', the model ' + data.slice(0, 64));
      exact += 1;
      continue;
    }
    if (e.kind === 'exact' || e.kind === 'sealed' || e.kind === 'receipt' || e.kind === 'key') {
      check(data === e.data, name + ': the answer', 'the applet ' + e.data.slice(0, 64) + ', the model ' + data.slice(0, 64));
      exact += 1;
    } else if (e.kind === 'nonce') {
      check(/^[0-9a-f]{32}$/.test(data) && /^[0-9a-f]{32}$/.test(e.data), name + ': sixteen bytes');
      card.setNonce(e.data);
      verified += 1;
    } else if (e.kind === 'pinkey') {
      const digest = sha256(Buffer.concat([Buffer.from('CashuCard/pinkey'), Buffer.from(data.substr(32, 66), 'hex')]));
      check(data.length === 226 && data.substr(32, 66) === e.data.substr(32, 66), name + ': the PIN key');
      check(verify(data.substr(98, 128), digest, card.key) && verify(e.data.substr(98, 128), digest, card.key), name + ': signed by the card key, in the model and in the recording');
      card.setNonce(e.data.substr(0, 32));
      verified += 1;
    } else if (e.kind === 'auth') {
      const reader = Buffer.from(e.apdu.slice(10, 42), 'hex');
      const tag = sha256(Buffer.from('CashuCard/auth'));
      const over = (said) => sha256(Buffer.concat([tag, tag, reader, Buffer.from(said.slice(0, 32), 'hex'), Buffer.from(card.key, 'hex')]));
      check(data.length === 160 && verify(data.slice(32), over(data), card.key) && verify(e.data.slice(32), over(e.data), card.key), name + ': AUTH, the model’s and the applet’s');
      verified += 1;
    } else if (e.kind === 'sigall') {
      check(!!pay, name + ': a payment was begun');
      const text = (pay ? pay.slots : []).map((k) => card.secretOf(k) + card.state.slots[k].data.substr(88, 66)).join('') + (pay ? pay.outs : '');
      const dateKey = pay ? card.groupKeys(parseInt(card.state.slots[pay.slots[0]].data.substr(154, 8), 16)).P : '';
      check(dateKey !== card.key, name + ': the date’s key is not the card key');
      check(verifyText(data, text, dateKey), name + ': the model’s signature under the date’s key');
      check(verifyText(e.data, text, dateKey), name + ': the applet’s, over the same message');
      check((pay ? pay.slots : []).every((k) => card.state.slots[k].status === 2), name + ': and every piece is burned');
      pay = null;
      verified += 1;
    } else if (e.kind === 'again') {
      check(data === card.state.lastSig || (e.apdu.substr(4, 2) === '01' && data.length === 128), name + ': the last signature, again');
      verified += 1;
    } else if (e.kind === 'point') {
      check(/^0[23][0-9a-f]{64}$/.test(data) && /^0[23][0-9a-f]{64}$/.test(e.data), name + ': a compressed point');
      verified += 1;
    } else {
      check(false, name + ': a kind this replay knows', e.kind);
    }
  }
  return { card, fails, exact, verified, statusWords };
}

(async () => {
  const T = read('flashcard-transcript-30.json');
  const keys = read('flashcard-transcript-keys-30.json');
  const raw = fs.readFileSync(path.join(__dirname, 'fixtures', 'flashcard-transcript-30.json'));
  ok(hex(sha256(raw)) === keys.transcriptSha256, 'the recording is the card repository’s 3.0 transcript, unchanged', hex(sha256(raw)));
  ok(T.length === 1027 && T[0].apdu === '00a404000b' + AID && T[0].sw === '9000' && T[0].data === VERSION_30 && T[1].data.slice(0, 4) === VERSION_30,
     'of a card that answers 03 00 at SELECT and GET_INFO, 1,027 exchanges', T.length + ' ' + T[0].data);
  const upTo = firstReset(T);
  ok(upTo > 900, 'with its first reset past exchange 900', String(upTo));

  const before = await replay(T, keys, upTo, false);
  ok(before.fails.length === 0, 'the 3.0 model answers every exchange before the first reset as the applet did',
     before.fails.length + ' differ: ' + before.fails.slice(0, 5).join(' | '));
  ok(before.exact > 700 && before.verified > 80, 'to the byte where it can be, and verified where the card draws', before.exact + ' exact, ' + before.verified + ' verified');
  ok(before.card.key === hex(CT.getPubKeyFromPrivKey(own(Buffer.from(keys.card, 'hex')))), 'with the recording’s card key');

  const whole = await replay(T, keys, upTo, true);
  ok(whole.fails.length === 0, 'and after the reset: every status word, and every answer that does not hang on the card’s new c',
     whole.fails.length + ' differ: ' + whole.fails.slice(0, 5).join(' | '));
  ok(whole.statusWords === T.filter((e) => e.kind !== 'reset').length, 'every one of the ' + whole.statusWords + ' commands answered with the applet’s status word');
  ok(whole.card.key === hex(CT.getPubKeyFromPrivKey(own(Buffer.from(keys.afterReset.card, 'hex')))), 'and the model ends it with the key the applet had after its reset');

  /* ---- what the 3.0 model does that the 2.3 one does not, one by one ---------------------------------------------------------- */
  {
    const c3 = makeCard({ version: '3.0', window: W });
    const c2 = makeCard({ window: W });
    ok((await c3.send('00a404000b' + AID + '00')) === VERSION_30 + '9000' && (await c2.send('00a404000b' + AID + '00')) === VERSION + '9000',
       'SELECT: a 3.0 card answers 03 00, a 2.3 card 02 03 (one model, two programs)');
    ok((await c3.send('b001000000')).slice(0, 4) === VERSION_30 && (await c2.send('b001000000')).slice(0, 4) === VERSION, 'and GET_INFO begins with the same two bytes');
    const opener = makeCard({ version: '3.0', window: W });
    ok((await opener.send('00a4040005' + AID.slice(0, 10) + '00')) === '9000' && (await opener.send('b001000000')) === '6d00',
       'a part of the package’s name reaches the opener: 9000 with no version, then 6D00');
    ok((await opener.send('00a404000b' + OPENER_AID + '00')) === '9000' && (await opener.send('00a404000b' + AID + '00')) === VERSION_30 + '9000',
       'the opener’s own name too; the whole AID chooses the card again');
    const other = makeCard({ version: '3.0', window: W, answerVersion: '0400' });
    ok((await other.send('00a404000b' + AID + '00')) === '04009000', 'a test may have a card answer another software (`answerVersion`)');
    ok(c3.protocol === '3.0' && c2.protocol === '2.3' && c3.built === '3.0', 'the model says which it is');
    const prior = process.env.FOXY_CARD_VERSION;
    process.env.FOXY_CARD_VERSION = '3.0';
    const fromEnv = makeCard({ window: W }), pinned = makeCard({ window: W, version: '2.3' });
    if (prior === undefined) delete process.env.FOXY_CARD_VERSION; else process.env.FOXY_CARD_VERSION = prior;
    ok(fromEnv.protocol === '3.0' && pinned.protocol === '2.3', 'FOXY_CARD_VERSION=3.0 makes every card of a run 3.0, unless a test names its version');
  }

  console.log(failed ? '\n' + failed + ' failed' : '\nthe 3.0 model answers all ' + T.length + ' exchanges of the applet’s 3.0 recording (' + whole.exact + ' to the byte, ' + before.verified + ' verified)');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
