'use strict';
/* amount-coercion.js — no wallet path coerces a cashu-ts `Amount` to a number.
 *
 *     node tests/amount-coercion.js
 *
 * cashu-ts 4.x backs amounts with `Amount`, a BigInt wrapper. Its
 * `Symbol.toPrimitive` warns "Implicit numeric coercion of Amount is deprecated
 * and throws in cashu-ts v5" and answers a number; in v5 the same call throws,
 * and a payment path that reaches it stops. Smoke 40c holds the source to
 * `satsOf` by its shape (no `Number(x.amount)`); this holds it at run time,
 * where a coercion one call away from the amount (a helper that calls Number
 * on its argument) is caught too. The melt's log line did exactly that through
 * `formatAmount` until the cashu-ts 4.13.1 update.
 *
 * Here the page (loadReal: the bundled cashu-ts, the phone's seed, the
 * harness's mint) runs with `Amount`'s numeric and default coercion recorded,
 * through: a top-up, a Lightning payment (quote, melt, change), a token made
 * and received, and FoxyWallet.formatAmount given an Amount. Every coercion
 * recorded is a failure, with the first page frames that made it.
 *
 * And cashu-ts 4.13.1's own refusal for funds, which names figures with no unit
 * (cents in a dollar wallet): FoxyWallet.reason says it in Foxy's words for a
 * short balance instead of passing it to the screen. */
process.env.TZ = 'UTC';
const { loadReal, fakeMint, nativePhone, PHONE_WORDS } = require('./harness');

const MINT = 'https://m.test';
let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail !== undefined && !good ? ' — ' + detail : ''));
  if (good) passed += 1; else failed += 1;
};

function page(shared, words) {
  const phone = nativePhone({ words: words || PHONE_WORDS });
  let mint = shared || null;
  const seen = [];
  const ctx = loadReal({
    bridge: (w, m) => {
      if (m.action === 'mintRequest') {
        const said = mint.handle(m);
        return setTimeout(() => w.FoxyWallet._scanResult(m.id, said), 0);
      }
      const got = phone.answer(w, m);
      if (!got) return setTimeout(() => w.FoxyWallet._scanResult(m.id, null, 'not in this test'), 0);
      return Promise.resolve(got).then((r) => setTimeout(() => w.FoxyWallet._scanResult(m.id, r[0], r[1]), 0));
    },
    before: (w) => {
      phone.attach(w);
      if (!mint) mint = fakeMint(w, { internalFree: true });
      /* Recorded, not thrown: a throw inside a try the wallet keeps for its log
       * would be swallowed, and this is about every coercion, not the ones that
       * would surface. The string hint is display and is not deprecated. */
      const proto = w.CashuTS.Amount.prototype;
      const was = proto[Symbol.toPrimitive];
      proto[Symbol.toPrimitive] = function (hint) {
        if (hint !== 'string') {
          const frames = String(new Error().stack).split('\n').slice(2, 7).map((l) => l.trim()).join(' < ');
          seen.push(hint + ': ' + frames);
        }
        return was.call(this, hint);
      };
    },
  });
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  ctx.W._swapPollMs = 5;
  ctx.W._swapClaimWaitMs = 200;
  ctx.seen = seen;
  ctx.mint = () => mint;
  return ctx;
}

const clean = (c, name) => {
  ok(c.seen.length === 0, name + ': no Amount coerced to a number', c.seen.slice(0, 3).join('\n        '));
  c.seen.length = 0;
};

(async () => {
  const c = page();
  const A = c.window.CashuTS.Amount;

  // the helper itself, given what a melt quote carries
  ok(c.W.formatAmount(A.from(1234), 'sat') === '1,234 sats', 'formatAmount reads an Amount in sats', c.W.formatAmount(A.from(1234), 'sat'));
  ok(c.W.formatAmount(A.from(250), 'usd') === '$2.50', 'formatAmount reads an Amount in cents', c.W.formatAmount(A.from(250), 'usd'));
  ok(c.W.formatAmount(7, 'sat') === '7 sats' && c.W.formatAmount('12', 'sat') === '12 sats' && c.W.formatAmount(undefined, 'sat') === '0 sats',
    'and a number, a numeric string and nothing as before');
  clean(c, 'formatAmount');

  await c.W.connect(MINT, { remember: true });
  const inv = await c.W.invoice(3000, '', { unit: 'sat' });
  await c.W.claim(inv.hash);
  ok(await c.W.balanceSats() === 3000, 'topped up 3,000 sats', await c.W.balanceSats());
  clean(c, 'a top-up');

  // somebody else's invoice at this mint: its record taken off this phone, so nothing here claims it
  const theirs = await c.W.invoice(1000, '', { unit: 'sat' });
  const left = JSON.parse(c.storage.getItem('foxy.cashu.quotes') || '[]').filter((r) => r.quote !== theirs.hash);
  c.storage.setItem('foxy.cashu.quotes', JSON.stringify(left));
  const logged = [];
  const log = c.window.console.log;
  c.window.console.log = function () { logged.push(Array.from(arguments).join(' ')); return log.apply(this, arguments); };
  const paid = await c.W.pay(theirs.bolt11);
  c.window.console.log = log;
  ok(!!paid && !paid.pending, 'a Lightning payment went', JSON.stringify(paid));
  const line = logged.filter((l) => /melt .*: paid /.test(l))[0] || '';
  ok(/paid 1,000 sats, reserved /.test(line), 'and its log line reads the quote’s Amount as 1,000 sats', line);
  clean(c, 'a Lightning payment');

  // the wallet the send is made on, kept to ask cashu-ts for its own refusal below
  const proto = c.window.CashuTS.Wallet.prototype;
  const realFees = proto.getFeesForProofs;
  let sender = null;
  proto.getFeesForProofs = function () { if (this.foxySeeded) sender = this; return realFees.apply(this, arguments); };
  const made = await c.W.sendToken(300, { unit: 'sat' });
  proto.getFeesForProofs = realFees;
  const token = made && made.token;
  ok(typeof token === 'string' && /^cashuB/.test(token), 'a token was made', String(token).slice(0, 20));
  clean(c, 'a token made');

  /* An amount handed to sendToken as an `Amount` is read by `satsOf`, not `Number` (19-bill-split.js): it used to go
   * through Math.round(Number(sats)), the coercion cashu-ts v5 refuses. */
  const made2 = await c.W.sendToken(A.from(21), { unit: 'sat' });
  ok(!!(made2 && typeof made2.token === 'string'), 'a token made for an Amount of 21', JSON.stringify(made2 && made2.amount));
  clean(c, 'a token made for an Amount');

  /* cashu-ts 4.13.1's own refusal for funds names unitless figures ("5 available, 5 required plus up to 1 input fee",
   * cents in a dollar wallet). It is said in Foxy's words for a short balance, with none of its figures. */
  const SHORT = 'Your balance isn\'t enough to cover the payment and its fee.';
  let refused = null;
  if (sender) {
    const pile = JSON.parse(c.storage.getItem('foxy.cashu.proofs.' + MINT) || '[]');
    const held = pile.reduce((n, p) => n + Number(p.amount), 0);
    // (inside a record, as every money call of the wallet is: the wallet's guard refuses one with none open, before cashu-ts sees it)
    const guard = c.W._moneyGuard;
    const stop = guard ? guard.watchReserved(sender, () => {}) : () => {};
    refused = await sender.send(held + 5, pile, { includeFees: true }).then(() => null, (e) => e);
    stop();
  }
  ok(!!refused && /^Not enough funds available to send: \d+ available, \d+ required/.test(refused.message),
    'cashu-ts refuses a send it cannot cover in its own words', refused && refused.message);
  const warn = c.window.console.warn;
  c.window.console.warn = function () {};
  const said = refused ? c.W.reason(refused) : '';
  const saidSwap = c.W.reason(new Error('Not enough funds available for swap'));
  const saidCents = c.W.reason(new Error('Not enough funds available to send: 5 available, 5 required plus up to 1 input fee'));
  c.window.console.warn = warn;
  ok(said === SHORT, 'and the screen says Foxy’s sentence for a short balance', said);
  ok(saidSwap === SHORT && saidCents === SHORT && !/\d/.test(saidCents), 'for a swap too, and never cashu-ts’s figures', saidSwap + ' | ' + saidCents);
  ok(c.W.reason(new Error('Not enough ecash. That needs 991 sats including this mint’s fee')) === 'Not enough ecash. That needs 991 sats including this mint’s fee',
    'Foxy’s own sentences with figures are left as they are');

  // received on another phone at the same mint
  const b = page(c.mint(), 'legal winner thank year wave sausage worth useful legal winner thank yellow');
  await b.W.connect(MINT, { remember: true });
  await b.W.receiveToken(token);
  ok(await b.W.balanceSats() === 300, 'and received on another phone', await b.W.balanceSats());
  clean(b, 'a token received');

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('THREW', e && e.stack || e); process.exit(1); });
