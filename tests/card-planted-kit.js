'use strict';
/* card-planted-kit.js — a piece no mint signed, put on a stand-in card as a holder of its PIN could (a till that was given it), for the
 * planted-piece suites (flashcard-planted-rows, flashcard-planted-split, flashcard-planted-reset). From the red team of 2026-11-26.
 *
 * `plant(ctx, card, { kind, proof, amount, date })`: the PIN in plain, then LOAD_PROOF, as such a holder sends them.
 *   kind 'b': a point on the curve that no mint signed; 'c': a C that is no point at all (02 or 03 and an x for which x^3 + 7 has no
 *     square root), as a card that skips its curve check would hold.
 *   proof 'none' | 'zeros' | 'random'; keyset: the first eight bytes of its keyset id, as hex (by default the card's first piece's).
 * The stand-in card (as card 3.1) refuses a C that is no point and a proof of zeros, so those are loaded as (b) and their C or proof then
 * replaced in the card's own state; `direct: true` sends a (c) C in the command itself, for a card that takes it (3.2's 33-byte form).
 * Resolves { nonce, at, C, amount, said }. */
const crypto = require('crypto');
const P = (1n << 256n) - (1n << 32n) - 977n;
const modPow = (b, e, m) => { let r = 1n; b %= m; while (e > 0n) { if (e & 1n) r = r * b % m; b = b * b % m; e >>= 1n; } return r; };
const isSq = (x) => modPow((x * x % P * x + 7n) % P, (P - 1n) / 2n, P) === 1n;
const hx = (n) => ('0' + n.toString(16)).slice(-2);
const u32 = (n) => ('00000000' + (n >>> 0).toString(16)).slice(-8);
function noPointC(prefix) {
  for (;;) {
    const x = BigInt('0x' + crypto.randomBytes(32).toString('hex'));
    if (x < P && !isSq(x)) return (prefix || '02') + x.toString(16).padStart(64, '0');
  }
}
function onCurveC(W) {
  return Buffer.from(W.CashuTS.getPubKeyFromPrivKey(W.Uint8Array.from(crypto.randomBytes(32)))).toString('hex');
}
const SELECT = '00a404000bf04341534855434152440100';
async function plant(ctx, card, o) {
  card.tap();
  await card.send(SELECT);
  await card.send('b0400000' + '04' + '31323334');
  const first = card.state.slots.filter((x) => x.status === 1)[0].data;
  const nonce = crypto.randomBytes(32).toString('hex');
  const Cb = o.kind === 'c' && o.direct ? noPointC(Math.random() < 0.5 ? '02' : '03') : onCurveC(ctx.window);
  const amount = o.amount || 8;
  const piece = (o.keyset || first.substr(0, 16)) + u32(amount) + nonce + Cb + first.substr(154, 8);
  const proofHex = o.proof === 'random' || o.proof === 'zeros' ? crypto.randomBytes(96).toString('hex') : null;
  const said = await card.send(proofHex === null ? 'b0300002' + hx(81) + piece + '01' : 'b0300102' + hx(177) + piece + proofHex + '02');
  if (o.direct && !/9000$/.test(said)) { card.tap(); return { nonce, at: -1, C: Cb, amount, said: said.slice(-4) }; }
  if (!/9000$/.test(said)) throw new Error('plant refused ' + said);
  const at = card.state.slots.findIndex((x) => x.status === 1 && x.data.substr(24, 64) === nonce);
  let C = Cb;
  if (o.kind === 'c' && !o.direct) {
    C = noPointC(Math.random() < 0.5 ? '02' : '03');
    const d = card.state.slots[at].data;
    card.state.slots[at].data = d.substr(0, 88) + C + d.substr(154);
  }
  if (o.proof === 'zeros' && card.state.dleq) card.state.dleq[at] = '00'.repeat(96);
  card.tap();
  return { nonce, at, C, amount, said: said.slice(-4) };
}
const snapOf = (c) => { const s = {}; for (let i = 0; i < c.storage.length; i++) { const k = c.storage.key(i); s[k] = c.storage.getItem(k); } return s; };
const stored = (c, k, d) => { try { const v = JSON.parse(c.storage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
const quiet = (c) => { c.window.console.log = () => {}; c.window.console.warn = () => {}; };
// a mint answer to any swap that names one of `bad` (lower-case C), and how many such swaps there were
function fateFor(c, bad, answer, count) {
  c.fate = (m) => {
    if (!/\/v1\/swap$/.test(new URL(m.url).pathname)) return null;
    const b = JSON.parse(m.body || '{}');
    if (!(b.inputs || []).some((x) => bad.has(String(x.C).toLowerCase()))) return null;
    count.n += 1;
    return typeof answer === 'function' ? answer(m) : answer;
  };
}
const ANSWERS = {
  nutshell: '400\n' + JSON.stringify({ detail: 'The public key could not be parsed or is invalid.', code: 0 }),
  cdk422: '422\nFailed to deserialize the JSON body into the target type: inputs[0].C: malformed public key at line 1 column 300',
  notVerified: '400\n' + JSON.stringify({ detail: 'proofs could not be verified', code: 10001 }),
  otherZero: '400\n' + JSON.stringify({ detail: 'Invalid public key', code: 0 }),
  s500: '500\nInternal Server Error',
  none: '0\n',
};
module.exports = { plant, noPointC, onCurveC, snapOf, stored, quiet, fateFor, ANSWERS, TAKEN: 'foxy.flashcard.taken', CARDS: 'foxy.flashcard.cards', SWAPS: 'foxy.cashu.swaps' };
