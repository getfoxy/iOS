'use strict';
/* tap-send-away.js — a payment handed over by tap, and Foxy put away before the answer came.
 *
 *     node tests/tap-send-away.js
 *
 * Review of b4/radio, M1 (the page's half). The page's own clock on `tapSend` was 40 s and a second a 2 kB. Foxy put away
 * for longer than that came back to a clock already overdue: it fired before the phone's ask-again could ask, said the link
 * was gone, and the payment went out a second time over the request's own way (the same token, refused there as spent), and
 * the payer was shown NOT PAID for a payment the receiver had taken.
 *
 * Now the page's clock is a backstop: Foxy away does not count toward it, it waits longer than every clock of the phone's,
 * and run out it is UNCONFIRMED (the token kept and watched), never the link gone. The real wallet, with the page's clock
 * run by hand and the phone held back as long as the test likes.
 *
 * Runs: tapSendWithBackstop, tapSendBackstopMs, tapSendOut, tapAwayCount, _tapSendResumed (from `_resumed`), and the
 * TAP_SEND_MARGIN_MS, TAP_ASK_AGAIN_MS and TAP_PERSON_MS it waits by (03-seed-counters-logs.js, 21-native-bridges.js). */
const { loadReal } = require('./harness');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const settle = async () => { for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r)); };

/* A page whose clock is the test's: `advance(ms)` runs every timer due by then, in order, and `away(on)` hides or shows the page
 * as iOS and Android do when Foxy is put away and brought back. */
function page() {
  const sends = [];
  let now = 0;
  let next = 1;
  const timers = new Map();
  let hidden = false;
  const ctx = loadReal({
    bridge: (w, m) => {
      if (m.action === 'tapSend') { sends.push(m); return; }   // held: the test answers it
      if (m.action === 'onionPost' || m.action === 'nostrSend' || m.action === 'httpsPost') sends.push(m);
    },
    before: (w) => {
      w.setTimeout = (fn, ms) => { const id = next++; timers.set(id, { at: now + (Number(ms) || 0), fn }); return id; };
      w.clearTimeout = (id) => { timers.delete(id); };
      Object.defineProperty(w.document, 'hidden', { get: () => hidden, configurable: true });
    },
  });
  const w = ctx.window || ctx.w || ctx;
  const W = w.FoxyWallet;
  return {
    W, sends,
    advance(ms) {
      const until = now + ms;
      for (;;) {
        let first = null;
        for (const [id, t] of timers) if (t.at <= until && (!first || t.at < first[1].at)) first = [id, t];
        if (!first) break;
        timers.delete(first[0]);
        now = Math.max(now, first[1].at);
        first[1].fn();
      }
      now = until;
    },
    /* Foxy put away for `ms`: hidden, nothing runs (the process is suspended), then shown, and every timer overdue fires at
     * once, before the phone's `_resumed` arrives, as WebKit runs them on resume. */
    awayFor(ms) {
      hidden = true;
      w.document.dispatchEvent(new w.Event('visibilitychange'));
      now += ms;
      hidden = false;
      w.document.dispatchEvent(new w.Event('visibilitychange'));
      this.advance(0);
    },
    answer(m, json) { W._scanResult(m.id, JSON.stringify(json), null); },
    gone(m) { W._scanResult(m.id, null, 'That phone went away before it said what became of the payment.'); },
  };
}

(async () => {
  const body = 'cashuB' + 'x'.repeat(4000);

  {
    /* Away for 40 s, then 120 s: the phone's ask-again settles it after the return. SENT, no second send. */
    for (const away of [40000, 120000]) {
      const P = page();
      let how = null, err = null;
      P.W.tapSend(body).then((h) => { how = h; }, (e) => { err = e; });
      await settle();
      ok(P.sends.filter((m) => m.action === 'tapSend').length === 1, 'the payment goes over the link once');
      P.advance(2000);
      P.awayFor(away);
      await settle();
      ok(how === null && err === null, 'Foxy back after ' + (away / 1000) + ' s: the page has not given up before the phone answers',
        String(how || (err && err.message) || 'waiting'));
      P.W._resumed(away / 1000);
      P.advance(400 + 3000);                     // the ask-again goes out and the receiver says it again
      P.answer(P.sends[0], { v: 2, ok: true, code: 200 });
      await settle();
      ok(how === 'settled' && !err, 'the phone\'s answer after the return is the one the page shows: SENT', String(how || (err && err.message)));
      ok(P.sends.filter((m) => m.action !== 'tapSend').length === 0, 'and nothing went over the request\'s own way');
    }
  }

  {
    /* A phone that never answers, Foxy in front all along: the page's clock outlasts every clock of the phone's, and then it is
     * unconfirmed, never the link gone. A late "settled" is still heard. */
    const P = page();
    let how = null, err = null;
    const heard = [];
    P.W.onTap((ev) => heard.push(ev));
    P.W.tapSend(body).then((h) => { how = h; }, (e) => { err = e; });
    await settle();
    P.advance(35000 + 2000 + 7000 + 6000);     // the phone's send clock, its ask-again's room and the ask-again itself
    await settle();
    ok(how === null && err === null, 'the page\'s clock does not run out before the phone\'s own clocks could answer');
    P.advance(60000);
    await settle();
    ok(how === 'unconfirmed' && !err, 'run out, it is unconfirmed: the token is kept and watched, not sent again', String(how || (err && err.message)));
    P.answer(P.sends[0], { v: 2, ok: true, code: 200 });
    await settle();
    ok(heard.some((ev) => ev && ev.stage === 'settledLate'), 'the phone\'s "settled" after the page stopped waiting is still heard');
  }

  {
    /* A person there is being asked (M9): the page waits the person's time, not the payment's. */
    const P = page();
    let how = null;
    P.W.tapSend(body).then((h) => { how = h; }, () => {});
    await settle();
    P.advance(1000);
    P.W._tap({ side: 'pay', stage: 'asking' });
    P.advance(90000);
    await settle();
    ok(how === null, 'while a person is asked the page waits their ninety-five seconds');
    P.answer(P.sends[0], { v: 2, ok: true, code: 200 });
    await settle();
    ok(how === 'settled', 'and their answer is the one shown');
  }

  {
    /* The link really gone: that is still the phone's to say, and the payment then goes over the request's own way. */
    const P = page();
    let err = null;
    P.W.tapSend(body).then(() => {}, (e) => { err = e; });
    await settle();
    P.gone(P.sends[0]);
    await settle();
    ok(err && !err.foxyRefused && /went away/.test(err.message), 'a link the phone says is gone still rejects, for the fallback', err && err.message);
  }

  console.log(failed ? '\n' + failed + ' FAILED' : '\nall tap-send-away checks pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
