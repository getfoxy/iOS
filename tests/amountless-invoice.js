'use strict';
/* amountless-invoice.js — a Lightning invoice that names no amount.
 *
 *     node tests/amountless-invoice.js
 *
 * Foxy turned these away for a year, with a note saying "LNbits needs the
 * amount at pay time, which is a different call". That was true of LNbits and
 * has not been true since Foxy paid through a mint: NUT-05 carries an
 * `amount_msat` beside the request for exactly this, and cashu-ts passes it
 * through when the mint advertises `options.amountless`. A zero-amount invoice
 * is what a "pay me what you like" link hands you, so refusing them refused an
 * ordinary way of being asked for money.
 *
 * What is checked first is the *deciding*: the harness's mint does not
 * advertise amountless, so a mint which cannot do it is named rather than
 * left to fail somewhere further in. Then a mint that does (fakeMint
 * `amountless`): the confirmation's fee is asked for the amount typed
 * (`quoteFee`, `opts.sats`), and the payment is held to it as one with an
 * amount is. A real amountless melt is `tools/live`'s job.
 */
const { loadReal, fakeMint, nativePhone, PHONE_WORDS } = require('./harness');

/* A real amountless invoice, from a bug report. `lnbc1` with no
 * amount field at all — not `lnbc0`, which is a different thing. */
const NONE = 'lnbc1p4ttszqpp5c6utwdk6cmla7kmz4nf89avnlyrzqrkhz0jx06hsltwmw9afwheqdqqcqzzs'
  + 'xqrrs0fppq9eka5xeg7p7sezkmmkc02cpffc2ekcdssp5hcpux550uxjsc3nj3qhvqa7rmz7hsp7yel3eveh3'
  + 'vg8awmve4fds9qxpqysgqtsd5g8er8mhnst3eres2455nxxm4kd44c4uwa3fvu8ueqsgf4vd5ft94jk8u54ahh'
  + 'vx9nmlz4r4z2w7yvcpd7nrk7d8yy489lfg5djspkrewuj';
const PRICED = 'lnbc170n1pcheque' + 'q'.repeat(40);      // 17 sats

let failed = 0;
const ok = (good, what) => {
  console.log((good ? 'ok   ' : 'FAIL ') + what);
  if (!good) failed += 1;
};

async function run() {
  await refused();
  await paid();
  await notSent();
}

/* Foxy's own refusals before anything is asked of a mint are marked `unsent`: nothing left, and the screen says so with
 * the wallet's own words (03-send.js), not as a connection lost. */
async function notSent() {
  const phone = nativePhone({ words: PHONE_WORDS });
  let mint = null;
  const reply = (w, id, t, e) => setTimeout(() => w.FoxyWallet._scanResult(id, t, e), 0);
  const ctx = loadReal({
    bridge: (w, m) => {
      if (m.action === 'mintRequest') return reply(w, m.id, mint.handle(m));
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => { phone.attach(w); mint = fakeMint(w, { units: ['sat', 'usd'] }); },
  });
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  const W = ctx.W;
  await W.connect('https://m.test', { remember: true });
  const err = async (fn) => { try { await fn(); return null; } catch (e) { return e; } };
  const usd = await err(() => W.pay(NONE, () => {}, { unit: 'usd', sats: 21 }));
  ok(!!usd && usd.unsent === true && usd.message === 'Paying an invoice with no amount from dollars is not possible. Ask for one with the amount on it.',
    'an invoice with no amount, from dollars: refused, marked as nothing sent :: ' + (usd && usd.message) + ' ' + (usd && usd.unsent));
  const none = await err(() => W.pay(NONE, () => {}));
  ok(!!none && none.unsent === true, 'one with no amount given: marked as nothing sent');
  const both = await err(() => W.pay(PRICED, () => {}, { sats: 21 }));
  ok(!!both && both.unsent === true, 'an amount beside a priced invoice: marked as nothing sent');
  const junk = await err(() => W.pay('not an invoice', () => {}));
  ok(!!junk && junk.unsent === true && /not a Lightning invoice/.test(junk.message), 'something that is not an invoice: marked as nothing sent');
  const eur = await err(() => W.pay(PRICED, () => {}, { unit: 'eur' }));
  ok(!!eur && eur.unsent === true, 'a unit Foxy does not pay in: marked as nothing sent :: ' + (eur && eur.message));
}

async function refused() {
  const phone = nativePhone({ words: PHONE_WORDS });
  let mint = null;
  const reply = (w, id, t, e) => setTimeout(() => w.FoxyWallet._scanResult(id, t, e), 0);
  const ctx = loadReal({
    bridge: (w, m) => {
      if (m.action === 'mintRequest') return reply(w, m.id, mint.handle(m));
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => { phone.attach(w); mint = fakeMint(w); },
  });
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  const W = ctx.W;
  await W.connect('https://m.test', { remember: true });

  // ---- it is an invoice, and it names nothing ------------------------------
  ok(W.classify(NONE) === 'invoice', 'an amountless invoice reads as an invoice, not as rubbish');
  ok(W.amountOf(NONE) === null, 'and its amount reads as nothing, not as zero');
  ok(W.amountOf(PRICED) === 17, 'a priced one still reads its amount (' + W.amountOf(PRICED) + ')');

  const why = async (fn) => {
    try { await fn(); return ''; } catch (e) { return String((e && e.message) || e); }
  };

  // ---- the three ways of asking -------------------------------------------
  {
    /* No amount anywhere. Nothing can be sent, and the reason names the
     * invoice rather than the mint: this one never reaches a mint. */
    const said = await why(() => W.pay(NONE, () => {}));
    ok(/names no amount/.test(said), 'an amountless invoice with no amount given is refused :: ' + said.slice(0, 70));
  }
  {
    /* An amount given, and a mint that does not advertise NUT-05's amountless
     * option. The mint is named, because that is the thing to change — and it
     * is refused *before* any money moves, not after a melt quote fails. */
    const said = await why(() => W.pay(NONE, () => {}, { sats: 21 }));
    ok(/does not pay invoices that name no amount/.test(said),
      'a mint that cannot do it is named before anything moves :: ' + said.slice(0, 70));
    ok(/m\.test/.test(said), 'and named by host, so it is clear which mint to change');
  }
  {
    /* Both. The invoice is what the payee signed, so an amount beside one that
     * already carries its own is refused rather than quietly preferred. */
    const said = await why(() => W.pay(PRICED, () => {}, { sats: 21 }));
    ok(/already names an amount/.test(said),
      'an amount beside a priced invoice is refused :: ' + said.slice(0, 70));

    // and the same amount is not a way in either: it is still two sources
    const same = await why(() => W.pay(PRICED, () => {}, { sats: 17 }));
    ok(!/already names an amount/.test(same),
      'though the same amount is not treated as a disagreement');
  }
}

/* A mint that pays them. The confirmation asks the fee for the amount typed, and PAY is held to what it showed. */
async function paid() {
  const phone = nativePhone({ words: PHONE_WORDS });
  let mint = null;
  const melts = [];
  const reply = (w, id, t, e) => setTimeout(() => w.FoxyWallet._scanResult(id, t, e), 0);
  const ctx = loadReal({
    bridge: (w, m) => {
      if (m.action === 'mintRequest') {
        if (/\/v1\/melt\/quote\/bolt11$/.test(String(m.url))) melts.push(JSON.parse(m.body || '{}'));
        return reply(w, m.id, mint.handle(m));
      }
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => { phone.attach(w); mint = fakeMint(w, { amountless: true }); },
  });
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  const W = ctx.W;
  await W.connect('https://m.test', { remember: true });
  const inv = await W.invoice(5000, '');
  await W.claim(inv.hash);

  const q = await W.quoteFee(NONE, { sats: 21 });
  const sent = melts[melts.length - 1] || {};
  ok(!!q && q.amount === 21 && q.feeReserve === 10 && q.forSats === 21,
    'the confirmation asks the fee for the 21 sats typed :: ' + JSON.stringify(q && { amount: q.amount, fee: q.feeReserve }));
  ok(!!(sent.options && sent.options.amountless && sent.options.amountless.amount_msat === 21000),
    'and the mint is told the amount beside the invoice :: ' + JSON.stringify(sent.options || null));

  // pressed on a confirmation that showed no fee: the fee asked at PAY is said, and nothing is paid
  const before = W.balanceOf('sat');
  let said = '';
  try { await W.pay(NONE, () => {}, { sats: 21, confirmed: true }); } catch (e) { said = String(e.message); }
  ok(/This payment needs ₿ 31 with the mint’s fees\. Nothing was sent\./.test(said) && W.balanceOf('sat') === before,
    'with no fee shown, PAY says the fee and pays nothing :: ' + said.slice(0, 80));

  // on the fee shown: paid, on that quote, no second price asked
  const n = melts.length;
  let r = null;
  try { r = await W.pay(NONE, () => {}, { sats: 21, quote: q, confirmed: true }); } catch (e) { said = String(e.message); }
  ok(!!r && r.amount === 21 && melts.length === n && W.balanceOf('sat') >= before - 31 && W.balanceOf('sat') <= before - 21,
    'with the fee shown, PAY pays 21 on that quote :: ' + (r ? JSON.stringify({ amount: r.amount, fee: r.fee, asked: melts.length - n }) : said));
}

run().then(() => {
  console.log(failed ? '\n' + failed + ' failed' : '\nall amountless invoice checks pass');
  process.exit(failed ? 1 : 0);
}, (e) => { console.log('THREW', (e && e.stack) || e); process.exit(1); });
