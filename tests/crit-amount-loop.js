'use strict';
/* crit-amount-loop.js — an amount no mint issues never reaches a split that loops, and a forged one sent to an Ecash ID is refused
 * before any counter is reserved (neon audit CRIT-01; build/wallet/05-paying-this-mint.js `shapeOutputs`, `changePlan`,
 * `splitHeld`; 02-dleq-lock-holds-imports.js `amountsIssued`; 08e-cashu-id.js `cidArriveOne`, `cidPoolTake`).
 *
 *     node tests/crit-amount-loop.js
 *
 *   1  shapeOutputs and changePlan, as joined, split 2^32, 2^33, 2^32 + 5 and 2^53 - 1 into powers of two that add up (they did
 *      the bit test with `&`, 32 bits, and never ended from 2^32 on); an amount that is not a safe whole number is refused
 *   2  the card's splits (`cardLadder`, `cardDeepLadder`) refuse an amount with no end, or one that is more than 65,536 pieces
 *      of the mint's largest, and still cut an ordinary one as before
 *   3  a forged ANY WALLET delivery to the Ecash ID, signed by the attacker (2^32) or locked to a key of this phone's own
 *      request (2^33): refused at once, no mint asked anything, no counter reserved, its pieces noted as seen
 *   5  a card's sends and drop-offs (08j-card-delivery.js `cdSplit`, `cdDropShape`): an amount with no end is refused, not doubled for
 *      ever, and a piece of 2^33 + 2^32 or 2^32 + 2^31 is not taken for a power of two (the test was `a & (a - 1)`, 32 bits)
 *   4  a power of two the keyset has no key for (65536, the stand-in mint's largest is 32768), five times: refused each time,
 *      no checkstate, no swap, no counter moves (the counter burn)
 *
 * Each scenario runs in a child process with a time limit: the bug was a loop that never ends, which no timer in the same
 * process can stop. FOXY_WALLET_JS runs it against another joined wallet (on b30/final's, 1 and 3 hang). */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const SCENARIOS = ['shape', 'cut', 'card', 'forged', 'burn'];
const LIMIT_MS = 45000;

if (!process.argv[2]) {
  let failed = 0;
  for (const name of SCENARIOS) {
    const r = spawnSync(process.execPath, [__filename, name], { timeout: LIMIT_MS, encoding: 'utf8', env: process.env });
    process.stdout.write(String(r.stdout || '').split('\n').filter((l) => /^(ok|FAIL) /.test(l)).map((l) => l + '\n').join(''));
    if (r.error || r.signal) { console.log('FAIL  ' + name + ' — never finished in ' + LIMIT_MS / 1000 + ' s (killed: ' + (r.signal || r.error.code) + ')'); failed += 1; continue; }
    if (r.status !== 0) { console.log('FAIL  ' + name + ' — exited ' + r.status + (r.stderr ? '\n' + String(r.stderr).slice(-800) : '')); failed += 1; }
  }
  console.log(failed ? '\n' + failed + ' scenario(s) failed' : '\nall amount-loop checks pass');
  process.exit(failed ? 1 : 0);
}

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
const done = () => process.exit(failed ? 1 : 0);
const WALLET = process.env.FOXY_WALLET_JS || path.join(__dirname, '..', 'Web', 'foxy-wallet.js');

/* A function of the joined wallet, by its text: from `function name(` to the line that closes it at the same indent. */
function sourceOf(text, name) {
  const at = text.indexOf('\n  function ' + name + '(');
  if (at < 0) return '';
  const end = text.indexOf('\n  }\n', at);
  return text.slice(at + 1, end + 4);
}

const scenario = process.argv[2];

if (scenario === 'shape') {
  const text = fs.readFileSync(WALLET, 'utf8');
  const parts = ['shapeOutputs', 'changePlan', 'splitHeld'].map((n) => sourceOf(text, n));
  ok(!!parts[0] && !!parts[1], '1  shapeOutputs and changePlan found in the joined wallet');
  let low = [];
  const make = new Function('shortOf', 'satsOf', 'swapFeeFor', 'mintArrayCap',
    'var SHAPE_MOST = 60; var SPLIT_MOST = 65536;\n' + (parts[2] || 'function splitHeld() {}') + '\n' + parts[0] + '\n' + parts[1]
    + '\nreturn { shapeOutputs: shapeOutputs, changePlan: changePlan };');
  const F = make(() => low.slice(), (v) => Number(v) || 0, () => 0, () => 100);
  const sum = (l) => l.reduce((a, b) => a + b, 0);
  const pow2 = (l) => l.every((d) => d > 0 && Math.log2(d) % 1 === 0);
  for (const n of [2 ** 32, 2 ** 33, 2 ** 32 + 5, 2 ** 53 - 1]) {
    const out = F.shapeOutputs([], n, 60);
    ok(sum(out) === n && pow2(out), '1  shapeOutputs splits ' + n + ' into ' + out.length + ' powers of two that add up', JSON.stringify(out).slice(0, 200));
  }
  let threw = '';
  try { F.shapeOutputs([], Infinity, 60); } catch (e) { threw = e.message; }
  ok(/not one a mint issues/.test(threw), '1  shapeOutputs refuses an amount with no end', threw);
  threw = '';
  try { F.shapeOutputs([], 2 ** 60, 60); } catch (e) { threw = e.message; }
  ok(/not one a mint issues/.test(threw), '1  shapeOutputs refuses an amount past a safe whole number', threw);
  low = [1, 2];
  for (const big of [2 ** 32 + 1000, 2 ** 33]) {
    const plan = F.changePlan({}, [{ amount: big }]);
    ok(plan.amount === big && sum(plan.denominations) === big && pow2(plan.denominations),
      '1  changePlan breaks a piece of ' + big + ' into pieces that add up', JSON.stringify(plan).slice(0, 200));
  }
  done();
}

if (scenario === 'card') {
  const text = fs.readFileSync(WALLET, 'utf8');
  const parts = ['cdSplit', 'cdDropShape'].map((n) => sourceOf(text, n));
  ok(!!parts[0] && !!parts[1], '5  cdSplit and cdDropShape found in the joined wallet');
  let pieces = [];
  const F = new Function('satsOf', 'FoxyWallet', 'cardError',
    'var CD_PIECES_MOST = 16; var CD_DROP_PIECE_FLOOR = 64;\n' + parts[0] + '\n' + parts[1] + '\nreturn { cdSplit: cdSplit, cdDropShape: cdDropShape };')(
    (v) => Number(v) || 0,
    { tokenInfo: () => ({ proofs: pieces.map((a) => ({ amount: a })) }) },
    (code, msg) => { const e = new Error(msg); e.code = code; return e; });
  let threw = '';
  try { F.cdSplit(Infinity, 0); } catch (e) { threw = e.code + ' ' + e.message; }
  ok(/^bad-amount/.test(threw), '5  cdSplit refuses an amount with no end', threw);
  threw = '';
  try { F.cdSplit(2 ** 60, 0); } catch (e) { threw = e.code + ' ' + e.message; }
  ok(/^bad-amount/.test(threw), '5  cdSplit refuses an amount past a safe whole number', threw);
  ok(JSON.stringify(F.cdSplit(100, 0)) === JSON.stringify([64, 32, 4]), '5  cdSplit cuts an ordinary amount as before');
  for (const big of [2 ** 33 + 2 ** 32, 2 ** 32 + 2 ** 31]) {
    pieces = [big];
    ok(/not powers of two/.test(F.cdDropShape('t', 0)), '5  cdDropShape: a piece of ' + big + ' is not taken for a power of two', F.cdDropShape('t', 0));
  }
  pieces = [64, 32, 4];
  ok(F.cdDropShape('t', 0) === '', '5  cdDropShape: pieces as Foxy makes them still pass', F.cdDropShape('t', 0));
  done();
}

const H = require('./harness');
const { loadReal, fakeMint, nativePhone, PHONE_WORDS, p2pkParent, p2pkAt, schnorrSign } = H;
const MINT = 'https://m.test';

function page() {
  let mint;
  const phone = nativePhone({ words: PHONE_WORDS });
  const seen = [];
  const reply = (w, id, t, e) => setTimeout(() => w.FoxyWallet._scanResult(id, t, e), 0);
  const ctx = loadReal({
    bridge: (w, m) => {
      if (m.action === 'mintRequest') { seen.push(String(m.url || '').replace(/^https:\/\/m\.test/, '')); return reply(w, m.id, mint.handle(m)); }
      if (m.action === 'nostrSend') return reply(w, m.id, '3');
      if (/^cashuId(InboxOpen|CopiesOpen|InboxClose)$/.test(m.action)) return reply(w, m.id, '1');
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => { phone.attach(w); mint = fakeMint(w, { p2pk: true }); },
  });
  const counters = () => JSON.stringify(phone.counters ? [...phone.counters].map(([k, v]) => [k, v instanceof Map ? [...v] : v]) : null);
  const keyset = () => JSON.parse(mint.handle({ url: MINT + '/v1/keysets', method: 'GET' }).split('\n').slice(1).join('\n')).keysets[0].id;
  return { ctx, W: ctx.W, seen, counters, keyset };
}

// what a wallet paying ANY WALLET sends: no E, P2PK-locked to `lockPub`, signed by `atk` where `signed`
function forged(ks, amount, lockPub, atk, signed) {
  const secret = JSON.stringify(['P2PK', { nonce: crypto.randomBytes(16).toString('hex'), data: lockPub, tags: [['sigflag', 'SIG_INPUTS']] }]);
  const pr = { id: ks, amount, secret, C: '02' + crypto.randomBytes(32).toString('hex') };
  if (signed) pr.witness = JSON.stringify({ signatures: [schnorrSign(BigInt('0x' + atk.priv), crypto.createHash('sha256').update(secret).digest())] });
  return JSON.stringify({ id: 'x', memo: 'hi', mint: MINT, unit: 'sat', proofs: [pr] });
}

(async () => {
  if (scenario === 'cut') {
    const { W } = page();
    const refused = (f) => { try { f(); return ''; } catch (e) { return String(e.message || e); } };
    ok(/not one a mint issues/.test(refused(() => W.cardLadder(Infinity, 64, 32768, null, true))), '2  cardLadder refuses an amount with no end');
    ok(/not one a mint issues/.test(refused(() => W.cardLadder(2 ** 33, 64, 32768, null, true))), '2  cardLadder refuses 2^33 under a largest piece of 32768 (262,144 pieces)');
    ok(/not one a mint issues/.test(refused(() => W.cardDeepLadder(Infinity, 64, 32768, null, 4, false, false))), '2  cardDeepLadder refuses an amount with no end');
    ok(/not one a mint issues/.test(refused(() => W.cardLadder(Infinity, 64, 32768, null, false))), '2  cardLadder with its drawer refuses an amount with no end');
    ok(/not one a mint issues/.test(refused(() => W.cardStockCut('sat', Infinity, 64, 32768, null, 4, false, false))), '2  cardStockCut refuses an amount with no end');
    ok(/not one a mint issues/.test(refused(() => W.cardStockCut('sat', 2 ** 60, 64, 32768, null, 4, true, false))), '2  cardStockCut refuses an amount past a safe whole number');
    const plain = W.cardLadder(1000, 64, 32768, null, true);
    ok(plain && JSON.stringify(plain.denominations) === JSON.stringify([512, 256, 128, 64, 32, 8]), '2  an ordinary amount is cut as before', JSON.stringify(plain));
    done();
  }
  const P = page();
  const { W, ctx, seen, counters } = P;
  await W.connect(MINT, { remember: true });
  const ks = P.keyset();
  const atk = p2pkAt(p2pkParent(crypto.randomBytes(64)), 0);
  const mine = await W.cashuIdAnyRequest({ unit: 'sat' });
  if (scenario === 'forged') {
    for (const [amount, lockPub, signed, what] of [[2 ** 32, atk.pub, true, 'signed by the attacker, 2^32'], [2 ** 33, mine.pub, false, 'locked to this phone’s own request key, 2^33']]) {
      const c0 = counters(), n0 = seen.length, t0 = Date.now();
      const st = await W._cashuIdArrived(forged(ks, amount, lockPub, atk, signed));
      const asked = seen.slice(n0);
      ok(st === 'refused', '3  ' + what + ': refused', st);
      ok(Date.now() - t0 < 5000, '3  ' + what + ': at once (' + (Date.now() - t0) + ' ms)');
      ok(!asked.some((p) => /checkstate|swap/.test(p)), '3  ' + what + ': no mint asked to check or swap it', JSON.stringify(asked));
      ok(counters() === c0, '3  ' + what + ': no counter reserved', c0 + ' -> ' + counters());
    }
    ok(!!ctx.storage.getItem('foxy.cid.seen'), '3  the refused pieces are noted as seen');
    done();
  }
  if (scenario === 'burn') {
    const c0 = counters(), n0 = seen.length;
    const states = [];
    for (let i = 0; i < 5; i++) states.push(await W._cashuIdArrived(forged(ks, 65536, mine.pub, atk, false)));
    const asked = seen.slice(n0);
    ok(states.every((s) => s === 'refused'), '4  five deliveries of 65536 (no key at this keyset): each refused', JSON.stringify(states));
    ok(!asked.some((p) => /checkstate|swap/.test(p)), '4  no checkstate and no swap asked', JSON.stringify(asked));
    ok(counters() === c0, '4  no counter moved (the counter burn)', c0 + ' -> ' + counters());
    ok(Number(await W.balanceSats()) === 0, '4  nothing counted in the balance');
    done();
  }
  console.log('FAIL  unknown scenario ' + scenario);
  process.exit(1);
})().catch((e) => { console.log('FAIL  ' + scenario + ' threw: ' + (e && e.stack)); process.exit(1); });
