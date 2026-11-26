'use strict';
/* b4-conn-cid.js — the Ecash ID's listen over connections that drop (build 4, neon audit).
 *
 *     node tests/b4-conn-cid.js
 *
 *   REL-CONN-33  the listen tells the phone the day it marks heard (`today`)
 *   REL-CONN-56  this seed's copies read after a restore: one the phone did not open, one no relay ended, and one cut
 *                short are read again, a while on, five times a listen at most; one ended whole is not; put away, none waits
 */
const { loadReal, nativePhone, PHONE_WORDS } = require('./harness');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms) => { const end = Date.now() + (ms || 5000); while (Date.now() < end) { if (await fn()) return true; await wait(20); } return false; };
let failed = 0;
const ok = (good, what, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + what + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};

function page(copiesAnswer) {
  const phone = nativePhone({ words: PHONE_WORDS });
  const said = { open: [], copies: 0, answer: copiesAnswer };
  const reply = (w, id, t, e) => setTimeout(() => w.FoxyWallet._scanResult(id, t, e), 0);
  const ctx = loadReal({
    bridge: (w, m) => {
      if (m.action === 'cashuIdInboxOpen') { said.open.push(m); return reply(w, m.id, '1'); }
      if (m.action === 'cashuIdCopiesOpen') { said.copies += 1; return said.answer === 'fail' ? reply(w, m.id, null, 'no route') : reply(w, m.id, said.answer); }
      if (m.action === 'cashuIdInboxClose') return reply(w, m.id, 'ok');
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => { phone.attach(w); },
  });
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  ctx.W._cashuIdCopiesRetryMs = 30;
  ctx.W._cashuIdCopiesEndMs = 150;
  ctx.storage.setItem('foxy.cid.recover', JSON.stringify(Date.now()));
  ctx.storage.setItem('foxy.cid.shown', JSON.stringify(Date.now()));
  ctx.said = said;
  return ctx;
}

(async () => {
  {
    const A = page('1');
    await A.W.cashuIdListen();
    const m = A.said.open[0] || {};
    ok(Number.isInteger(m.today) && m.today === Math.floor(Date.now() / 86400000),
      'REL-CONN-33: the listen tells the phone the day it marks heard', String(m.today));
    // the read opened ("1") and every relay ended it whole
    ok(A.said.copies === 1, 'the copies are read once a listen', String(A.said.copies));
    A.W._cashuIdCopiesHeard(0);
    await wait(400);
    ok(A.said.copies === 1, 'REL-CONN-56: a read every relay ended whole is not read again', String(A.said.copies));
  }
  {
    const B = page('1');
    await B.W.cashuIdListen();
    B.W._cashuIdCopiesHeard(2);
    ok(await until(() => B.said.copies === 2, 2000), 'REL-CONN-56: a read a relay cut short is read again', String(B.said.copies));
  }
  {
    const C = page('1');
    await C.W.cashuIdListen();
    // no word that every relay ended it: read again once its wait is over
    ok(await until(() => C.said.copies === 2, 2000), 'REL-CONN-56: a read no relay ended is read again', String(C.said.copies));
  }
  {
    const D = page('0');
    await D.W.cashuIdListen();
    ok(await until(() => D.said.copies >= 2, 2000), 'REL-CONN-56: a read the phone did not open is asked again', String(D.said.copies));
    const E = page('fail');
    await E.W.cashuIdListen();
    ok(await until(() => E.said.copies >= 2, 2000), 'REL-CONN-56: and one that failed', String(E.said.copies));
    // at most five a listen, each wait longer than the last
    await wait(3000);
    ok(E.said.copies <= 5, 'and no more than five times a listen', String(E.said.copies));
  }
  {
    // (a put-away starts a new listen at once here, which reads the copies afresh; what is checked is that the wait of the
    // last one is let go with the rest of the listen, `cidListenGone`)
    const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'build', 'wallet', '08e-cashu-id.js'), 'utf8');
    const gone = src.slice(src.indexOf('function cidListenGone() {'), src.indexOf('function cidListenGone() {') + 600);
    ok(/cidCopiesStop\(\);/.test(gone), 'REL-CONN-56: put away, no read waits to be asked again (cidListenGone stops it)');
  }
  console.log(failed ? '\n' + failed + ' failed' : '\nall b4 ecash id checks pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW', e && e.stack || e); process.exit(1); });
