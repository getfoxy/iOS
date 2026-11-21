'use strict';
/* flashcard-select.js — the card's name, what it says on being chosen, and the labels its own proofs are over.
 *
 *     node tests/flashcard-select.js
 *
 * A Cashu Card is chosen by its applet's whole name, F0 43 41 53 48 55 43 41 52 44 01 ("CASHUCARD" after the proprietary
 * byte F0, and 01), and answers two bytes: 02 and its minor. The page reads a card that answers 02 03 or later, whatever the
 * minor, and asks it nothing more otherwise: 02 00 to 02 02, and a card that does not know the name (6A82), are a card
 * that needs an update; anything else is not a card.
 *
 * The card here is no model. It is a few answers given in order (`standIn`), so what is checked is the page's own reading of
 * them: the name it sends, the version it takes, and the labels its checks of the card are over (AUTH, the sealed PIN, the
 * PIN key's signature). Those are hashed by the card as "CashuCard/auth", "CashuCard/seal" and "CashuCard/pinkey". */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { loadReal } = require('./harness');
const { appOn, card } = require('./flashcard-ui-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const sha256 = (...parts) => crypto.createHash('sha256').update(Buffer.concat(parts.map((p) => Buffer.from(p)))).digest();
const hex = (b) => Buffer.from(b).toString('hex');
const AID = 'f043415348554341524401';
const SELECT = '00a404000b' + AID + '00';

/* GET_INFO's answer to P1 = 4 for a card with a PIN and nothing else: version 02 03, 128 places, every capability, format 4, and
 * the profiles FF 03 and 300 loads left, 59 bytes. */
const INFO = (() => {
  const b = Buffer.alloc(59);
  b[0] = 0x02; b[1] = 0x03; b[2] = 0x80; b[5] = 0x80; b[6] = 0xff; b[7] = 0x01; b[8] = 0x04; b[9] = 0x03; b[43] = 0x01; b[55] = 0xff; b[56] = 0x03; b[57] = 0x01; b[58] = 0x2c;
  return hex(b);
})();

/* A card that answers in order: SELECT with `chosen`, GET_INFO, TELL_TIME, its key, AUTH signed over `authLabel` with its own
 * key, and nothing after that (6F00). `sent` is every command, as hex. */
function standIn(CT, chosen, authLabel) {
  const secret = CT.createRandomSecretKey();
  const key = hex(CT.getPubKeyFromPrivKey(secret));
  const sent = [];
  return {
    key, secret, sent,
    send(apdu) {
      sent.push(apdu);
      const ins = apdu.slice(2, 4);
      if (apdu.slice(0, 4) === '00a4') return Promise.resolve(chosen);
      if (ins === '01') return Promise.resolve(INFO + '9000');
      if (ins === '37') return Promise.resolve('9000');
      if (ins === '10') return Promise.resolve(key + '9000');
      if (ins === '15') {
        const reader = Buffer.from(apdu.slice(10, 42), 'hex');
        const mine = crypto.randomBytes(16);
        const tag = sha256(Buffer.from(authLabel || 'CashuCard/auth'));
        const digest = sha256(tag, tag, reader, mine, Buffer.from(key, 'hex'));
        const sig = CT.schnorrSignDigest(new Uint8Array(digest), secret);   // (hex, as cashu-ts gives it)
        return Promise.resolve(hex(mine) + (typeof sig === 'string' ? sig : hex(sig)) + '9000');
      }
      return Promise.resolve('6f00');
    },
  };
}

(async () => {
  const ctx = await loadReal({});
  const W = ctx.W;
  const CT = ctx.window.CashuTS;
  const why = (p) => p.then(() => null, (e) => e);

  /* ---- the name ---------------------------------------------------------- */
  {
    const c = standIn(CT, '0203' + '9000');
    await why(W.cardLook(c));
    ok(c.sent[0] === SELECT, 'the card is chosen by the applet’s whole name, F0 43 41 53 48 55 43 41 52 44 01, with 256 bytes back allowed', c.sent[0]);
  }

  /* ---- the version it says ------------------------------------------------ */
  for (const minor of ['03', '04', '10', 'df', 'e0', 'ff']) {
    const c = standIn(CT, '02' + minor + '9000');
    const e = await why(W.cardLook(c));
    ok(c.sent[1] === 'b001040000' && !(e && /needs an update|kind this Foxy/.test(e.message || '')),
       'a card that says 02 ' + minor + ' is read: GET_INFO with P1 = 4 is asked next', (c.sent[1] || '') + ' ' + (e ? e.card + ' ' + e.message : ''));
  }
  for (const [answer, name] of [['0200' + '9000', '02 00'], ['0201' + '9000', '02 01'], ['0202' + '9000', '02 02'], ['6a82', '6A82, no such application']]) {
    const c = standIn(CT, answer);
    const e = await why(W.cardLook(c));
    ok(!!e && e.card === 'needs-update' && c.sent.length === 1,
       'a card that answers ' + name + ' needs an update: refused with nothing more asked of it', e ? e.card + ' ' + e.message + ' ' + c.sent.length : 'read');
  }
  for (const [answer, name] of [['9000', '9000 with no version'], ['0103' + '9000', '01 03'], ['0003' + '9000', '00 03'], ['0400' + '9000', '04 00'],
                                ['020300' + '9000', 'three bytes'], ['02' + '9000', 'one byte'], ['6d00', '6D00'], ['6999', '6999']]) {
    const c = standIn(CT, answer);
    const e = await why(W.cardLook(c));
    ok(!!e && e.card === 'not-a-card' && c.sent.length === 1,
       'a card that answers ' + name + ' is not a card: refused with nothing more asked of it', e ? e.card + ' ' + e.message + ' ' + c.sent.length : 'read');
  }

  // 03 00 is software 3.0 (any minor of major 03): read; a stand-in that says 03 00 when chosen and 2.3 in its GET_INFO is one software
  // saying two, and is refused once GET_INFO has said so
  {
    const c = standIn(CT, '0300' + '9000');
    const e = await why(W.cardLook(c));
    ok(!!e && e.card === 'not-a-card' && c.sent.length === 2 && c.sent[1].slice(0, 8) === 'b0010400',
       'a card that answers 03 00 is read as 3.0, and one whose GET_INFO then says 2.3 is not a card', e ? e.card + ' ' + c.sent.length : 'read');
  }

  /* ---- AUTH: the card's proof that it holds its key ------------------------ */
  {
    const c = standIn(CT, '0203' + '9000', 'CashuCard/auth');
    const e = await why(W.cardLook(c));
    const after = c.sent.findIndex((a) => a.slice(2, 4) === '15');
    ok(after > 0 && c.sent[after + 1] === 'b016000000' && !(e && /could not prove/.test(e.message || '')),
       'a card that signs over SHA-256("CashuCard/auth") twice, the two nonces and its key is the card it says it is: its record is asked next',
       c.sent.map((a) => a.slice(2, 4)).join(' ') + ' ' + (e ? e.message : ''));
    const old = standIn(CT, '0203' + '9000', 'FoxyCard/auth');
    const e2 = await why(W.cardLook(old));
    ok(!!e2 && e2.card === 'not-a-card' && /could not prove/.test(e2.message) && !old.sent.some((a) => a.slice(2, 4) === '16'),
       'and one that signs over another label could not prove it: nothing more is asked of it', e2 ? e2.message : 'read');
  }

  /* ---- the sealed PIN ------------------------------------------------------ */
  {
    // the card's PIN key and nonce; the message's own secret given, so the envelope can be worked out here with Node's own ECDH
    const its = crypto.createECDH('secp256k1');
    its.generateKeys();
    const key = { nonce: hex(crypto.randomBytes(16)), pub: its.getPublicKey('hex', 'compressed') };
    const eph = crypto.randomBytes(32);
    const clear = '04' + '31323334' + '00000000';
    const got = W.cardParse.seal(key, '40', clear, new Uint8Array(eph));
    const me = crypto.createECDH('secp256k1');
    me.setPrivateKey(eph);
    const mine = me.getPublicKey();
    const shared = me.computeSecret(Buffer.from(key.pub, 'hex'));
    const head = Buffer.concat([shared, mine, Buffer.from(key.nonce, 'hex'), Buffer.from([0x40])]);
    const block = (i, more) => sha256(Buffer.from('CashuCard/seal'), Buffer.from([i]), head, more || Buffer.alloc(0));
    const plain = Buffer.from(clear, 'hex');
    const ks = block(1);
    const body = Buffer.from(plain.map((b, i) => b ^ ks[i]));
    const tag = block(0, body).subarray(0, 16);
    ok(got === hex(mine) + hex(body) + hex(tag), 'a PIN is sealed under SHA-256 blocks over "CashuCard/seal"', got.slice(130, 160) + ' ' + hex(body));
  }

  /* ---- the PIN key's signature: what the page checks it over ------------------ */
  {
    const page = fs.readFileSync(path.join(__dirname, '..', 'build', 'wallet', '08a-flashcard.js'), 'utf8');
    ok(/var CARD_PINKEY_LABEL = 'CashuCard\/pinkey';/.test(page) && /var CARD_SEAL_LABEL = 'CashuCard\/seal';/.test(page) && !/'FoxyCard\//.test(page),
       'the PIN key is checked over "CashuCard/pinkey", and no label the page hashes or signs begins "FoxyCard/"');
  }

  /* ---- the words for a card that needs an update ---------------------------- */
  {
    const app = appOn(ctx, { screen: 'flashcard' });
    const c = standIn(CT, '0202' + '9000');
    const e = await why(W.cardLook(c));
    app.fcFailed(e, {});
    const shown = card(app);
    ok(!!shown && shown.title === 'THIS CARD NEEDS AN UPDATE' && shown.reason === e.message && /software/.test(shown.reason),
       'it is said on the failure card as THIS CARD NEEDS AN UPDATE, in the wallet’s own words', shown ? shown.all : 'no card');
  }

  console.log(failed ? failed + ' flashcard-select check(s) failed' : 'all flashcard-select checks pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
