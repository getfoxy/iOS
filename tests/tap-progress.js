'use strict';
/* tap-progress.js — the bar on the screen behind a card's sheet (26h-tap-screen.js, `fcTapBar`).
 *
 *     node tests/tap-progress.js
 *
 * While a card is in contact (PAYING, RECEIVING, READING, ...) the screen behind the phone's sheet shows a bar of how far the card's
 * work has got, so that a person holding the card can see it is still working. It moves with the real work (the read, each SIGN
 * asked, each piece of change, each piece written of the total, each held asking, each wait of a card that makes its holder wait),
 * never goes back, is never whole before the card has finished, and goes when the card is let go or the sheet ends. */
const { funded, newCard } = require('./flashcard-kit');
const { appOn, until, settle } = require('./flashcard-ui-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};

(async () => {
  const H = await funded({}, 5000);
  const card = newCard(H);
  H.nfc = card;
  const app = appOn(H, { screen: 'home' });
  const bar = () => {
    const root = H.window.document.getElementById('foxy-stage');
    if (!root) return null;
    const el = root.querySelector('[data-tp-bar]');
    return { pct: Number(root.getAttribute('data-bar')), shown: !!el && el.style.display !== 'none', look: root.getAttribute('data-look') };
  };

  /* A load: the piece count moves it, each piece a share, a step with no count adds nothing beyond a held asking. */
  const seen = [];
  card.tap();
  await app.fcTap({ flow: 'load', amount: '$1.00' }, async (link, on, progress) => {
    on('writing');
    seen.push(['writing', bar()]);
    for (let i = 1; i <= 4; i++) {
      progress({ step: 'writing', i, n: 4 });
      seen.push(['piece ' + i, bar()]);
    }
    // a report that says less than what has been shown does not move it back
    progress({ step: 'writing', i: 1, n: 4 });
    seen.push(['back', bar()]);
    return { amount: 0 };
  }).catch(() => null);
  const pcts = seen.map((x) => x[1] && x[1].pct);
  ok(seen.every((x) => x[1] && x[1].shown && x[1].look === 'keep'), 'in contact the bar is shown on the screen behind the sheet', JSON.stringify(seen.map((x) => x[1])));
  ok(pcts.slice(1, 5).every((p, i, a) => i === 0 || p > a[i - 1]), 'a piece written moves it, each piece further than the one before', JSON.stringify(pcts));
  ok(pcts[5] === pcts[4] && pcts.every((p) => p < 100), 'it does not go back, and is not whole before the card has finished (the last piece of four is short of the whole)', JSON.stringify(pcts));
  ok(!bar(), 'and it goes with the screen when the tap ends');

  /* The waking film (the keeper, 2026-12-03) behind the set-up + sign tap: top half, muted, inline; the card's work starts at once and
   * never waits on it; at the tap's end the film fades out (about 350 ms) over the tap's own DONE, and is gone. */
  {
    const film = () => H.window.document.querySelector('[data-wake-film]');
    const timed = async (o) => {
      card.tap();
      const t0 = Date.now();
      let began = -1, during = null;
      await app.fcTap(o, async (link, on) => {
        began = Date.now() - t0;
        const f = film();
        const v = f && f.querySelector('video');
        during = f ? { top: f.style.top, height: f.style.height, muted: !!(v && v.muted), inline: !!(v && v.hasAttribute('playsinline')) } : null;
        on('writing');
        await new Promise((go) => setTimeout(go, 30));
        return {};
      }).catch(() => null);
      return { began, held: Date.now() - t0, during };
    };
    const plain = await timed({ flow: 'setup' });
    const withFilm = await timed({ flow: 'setup', film: true });
    const right = film();
    ok(withFilm.during && withFilm.during.top === '0px' && withFilm.during.height === '50%' && withFilm.during.muted && withFilm.during.inline && !plain.during,
      'the set-up + sign tap plays the waking film in the top half, muted and inline (only that tap)', JSON.stringify(withFilm.during));
    ok(withFilm.began <= plain.began + 5 && withFilm.held <= plain.held + 15, 'the card\u2019s work starts as soon and the tap takes no longer with the film: nothing waits on it', JSON.stringify({ plain, withFilm: { began: withFilm.began, held: withFilm.held } }));
    ok(right && right.style.opacity === '0' && /opacity 350ms/.test(right.style.transition), 'the tap over: the film fades out over 350 ms onto the tap\u2019s own DONE', right ? right.style.cssText : 'gone at once');
    await new Promise((go) => setTimeout(go, 450));
    ok(!film(), 'and is gone after the fade');
  }

  /* A held tap (claim, reset, history): each asking moves it, and a dozen of them never reach the whole. */
  const holds = [];
  card.tap();
  await app.fcTap({ flow: 'reset' }, async (link, on) => {
    for (let i = 0; i < 12; i++) { on('writing'); holds.push(bar().pct); }
    return {};
  }).catch(() => null);
  ok(holds.every((p, i) => i === 0 || p > holds[i - 1]) && holds[holds.length - 1] < 95, 'each held asking moves it, and a dozen never fill it', JSON.stringify(holds));

  /* The card's own count of askings: a history 7, a reset by the PIN 24; the bar is a share of them, and short of the whole at the last */
  for (const [flow, askings] of [['read', 7], ['reset', 24]]) {
    const run = [];
    card.tap();
    await app.fcTap({ flow }, async (link, on) => {
      for (let i = 0; i < askings; i++) { on('writing'); run.push(bar().pct); }
      return {};
    }).catch(() => null);
    ok(run.every((p, i) => i === 0 || p > run[i - 1]) && run[run.length - 1] > 80 && run[run.length - 1] < 95,
       'a ' + flow + ' of ' + askings + ' askings: each moves the bar, and the last of them brings it near the end but not to it', JSON.stringify(run));
  }

  /* A payment: the read, each SIGN, the change, and the card's waits fill it. */
  const steps = [];
  card.tap();
  await app.fcTap({ flow: 'pay', paying: true, amount: '$1.00' }, async (link, on, progress) => {
    steps.push(bar().pct);
    on('signing'); steps.push(bar().pct);
    progress({ step: 'signing', i: 1, n: 1, all: true }); steps.push(bar().pct);
    progress({ step: 'change', i: 1, n: 2 }); steps.push(bar().pct);
    progress({ step: 'change', i: 2, n: 2 }); steps.push(bar().pct);
    for (let polls = 1; polls <= 6; polls++) { progress({ step: 'waiting', over: 7, more: 3, floor: 3, polls, seconds: polls }); steps.push(bar().pct); }
    return {};
  }).catch(() => null);
  ok(steps.every((p, i) => i === 0 || p >= steps[i - 1]) && steps[steps.length - 1] > steps[4] && steps[steps.length - 1] < 100,
     'a payment: the read, the signature asked, each piece of change and each wait of a card that makes its holder wait fill it, short of the whole', JSON.stringify(steps));

  /* A one-tap payment held for its change (Build 29): the change write's plan, after the mint answered, paces the bar from that answer at
   * the held write's time a piece (`holdPieceMs`), from where the bar was. Paced from first contact it was past its time at once, jumped
   * to 95% and sat there for the whole write (2.5 s on a phone). */
  const held = [];
  // (the paced bar as the tap has it: the animation over it draws its own, so the family's bar is not drawn again each tick)
  const paced = () => Math.round(100 * ((app.fcTapState && app.fcTapState().bar) || 0));
  card.tap();
  await app.fcTap({ flow: 'pay', paying: true, amount: '$1.00' }, async (link, on, progress) => {
    on('signing');
    progress({ step: 'change', i: 2, n: 2 });
    // (the mint asked while the card is held: three seconds after contact)
    await new Promise((r) => setTimeout(r, 3000));
    const at = paced();
    progress({ step: 'plan', n: 4, teach: 0, held: true, heldAt: Date.now(), holdPieceMs: 650 });
    held.push(['answered', at, paced()]);
    await new Promise((r) => setTimeout(r, 1300));
    held.push(['half', paced()]);
    progress({ step: 'writing', i: 3, n: 4 });
    held.push(['third piece', paced()]);
    await new Promise((r) => setTimeout(r, 1500));
    held.push(['past its time', paced()]);
    return {};
  }).catch(() => null);
  const h0 = held[0] || [], h1 = held[1] || [], h3 = held[3] || [];
  ok(h0[2] < h0[1] + 8 && h1[1] > h0[2] + 10 && h1[1] < 90 && h3[1] >= 90 && h3[1] <= 95,
     'a held change write: paced from the mint\u2019s answer, from where the bar was, over 650 ms a piece; it does not jump to the end', JSON.stringify(held));

  /* A top-up's long write (Build 29): the wallet's plan says the card's own time a piece by its software (a 3.2 card about 85 ms; a 3.1
   * card keeps the measured 157 ms, said as none), and the bar is paced from the write's start, not from first contact. The 17 Pro's log:
   * a 40-piece load of 3.4 s had a bar of 7.25 s. */
  {
    const plansOf = async (version) => {
      const c = newCard(H, undefined, { version });
      await H.W.cardSetUp(c, { pin: '1234', recoverable: true });
      // (no time of this card's own kept by this phone: the stand-in writes in a few ms, which is no phone's)
      H.storage.setItem('foxy.flashcard.piecetimes', '{}');
      c.tap();
      await H.W.cardPrepare(await H.W.cardLook(c, { mine: true, short: true }), 600);
      c.tap();
      const plans = [];
      await H.W.cardWrite(c, { pin: '1234', progress: (p) => { if (p && p.step === 'plan') plans.push(p); } }).catch((e) => e);
      return plans[0] || null;
    };
    const p32 = await plansOf('3.2'), p31 = await plansOf('3.1');
    ok(p32 && p32.pieceMs === 85 && p31 && !(p31.pieceMs > 0), 'a load\u2019s plan says a 3.2 card\u2019s 85 ms a piece, and leaves a 3.1 card at the bar\u2019s own 157',
       JSON.stringify({ p32: p32 && p32.pieceMs, p31: p31 && p31.pieceMs }));
    const run = [];
    const paced = () => Math.round(100 * ((app.fcTapState && app.fcTapState().bar) || 0));
    card.tap();
    await app.fcTap({ flow: 'load', amount: '$25.00' }, async (link, on, progress) => {
      on('writing');
      // (the read and the PIN before the write: 3 s in contact)
      await new Promise((r) => setTimeout(r, 3000));
      const at = paced();
      progress({ step: 'plan', n: 40, teach: 0, pieceMs: 85 });
      run.push(['planned', at, paced()]);
      await new Promise((r) => setTimeout(r, 1800));
      run.push(['half', paced()]);
      await new Promise((r) => setTimeout(r, 2000));
      run.push(['past', paced()]);
      return {};
    }).catch(() => null);
    const r0 = run[0] || [], r1 = run[1] || [], r2 = run[2] || [];
    ok(r0[2] < r0[1] + 8 && r1[1] > r0[2] + 20 && r1[1] < 85 && r2[1] >= 90,
       'a 40-piece load on a 3.2 card: paced from the write\u2019s start over 40 \u00d7 85 ms, from where the bar was; not from first contact', JSON.stringify(run));
  }

  /* The card let go (the work over): no bar; the screen is CHECKING. */
  let after = null;
  card.tap();
  await app.fcTap({ flow: 'pay', paying: true, amount: '$1.00' }, async (link, on) => {
    on('signing');
    await link.release(' ');
    on('checking', { hash: 'x' });
    after = bar();
    return {};
  }).catch(() => null);
  ok(after && after.look !== 'keep' && !after.shown, 'once the card is let go the bar is gone, and the screen says CHECKING', JSON.stringify(after));

  console.log('\n' + (failed ? failed + ' tap-progress check(s) failed' : 'all tap-progress checks pass'));
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
