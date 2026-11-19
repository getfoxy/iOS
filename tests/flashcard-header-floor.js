'use strict';
/* flashcard-header-floor.js — the newest block header this phone keeps for a card's clock: the least work it must show, the two hours
 * ahead it may be, and a header a card refuses let go.
 *
 *     node tests/flashcard-header-floor.js
 *
 * The phone asks four block explorers at once and keeps the first header that passes its checks (08b-block-headers.js, `headerFetch`),
 * and a later header older than the one kept is dropped. A header held only to its own difficulty let one source answering first hand
 * over a header of two hashes' work dated close to three hours ahead: it was kept, and every honest header after it was "older" for
 * hours, while every card refused it. So a header must show at least the card's own floor of work (FLOOR_BITS, `bits` 0x17087BC0, the
 * same on every card), be at most two hours ahead of this phone's clock (the card's rules: a reader MUST NOT give a card a header more
 * than two hours ahead), and a kept header a card refuses (6A93) is let go, so the next fetch starts clean and a set-up cut short is
 * still finished.
 *
 *   1  the real floor: a real mainnet header is kept; the first block there was (real work, under the floor) and a cheap header are not
 *   2  one source answering first with a cheap header dated ahead: the honest header is kept, now and at every later fetch
 *   3  a header at the floor's work but under a card's: kept (the card decides), refused by a card at a tap, let go, and the next fetch
 *      keeps the honest one
 *   4  a set-up cut short, finished with a kept header the card will not take as its anchor: the reset goes on without it, and the
 *      card is set up
 *
 * The suites mine their headers cheaply and the page takes them at a cheap floor (`_headerFloorBits`, set by tests/flashcard-kit.js
 * `page`); 1 asks for the real floor, 2 and 3 for one between the two. */
const { page, funded, newCard, why, mineHeader, hashOfHeader, tipIs, EXPLORERS, CHEAP } = require('./flashcard-kit');

let failed = 0;
let passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};
const later = (v, ms) => new Promise((r) => setTimeout(() => r(v), ms));

/* Real headers, as the network carries them (tests/flashcard-clock.js has the same). */
const TIP = {
  hex: '00c02133b973a14eab498ae41fd2054685e7250b36c4bd758ca801000000000000000000ba4fd6d57bfebf73fcf0552a92d5430b78b735cf59c6c58243b2fc48d4669b5a75dcc96af01e021736a8ee8c',
  time: 1791614069,
};
const GENESIS = {
  hex: '0100000000000000000000000000000000000000000000000000000000000000000000003ba3edfd7a7b12b27ac72c3e67768f617fc81bc3888a51323a9fb8aa4b1e5e4a29ab5f49ffff001d1dac2b7c',
  time: 1231006505,
};
// a floor between the two: a header at it is mined in about sixty thousand tries, and a cheap one is under it
const MIDDLE = 0x1f00ffff;

// what a source answers, as the network's tip is `hex`
const answer = (hex) => (p) => {
  if (/^\/api\/blocks\/tip\/hash$/.test(p)) return '200\n' + hashOfHeader(hex);
  if (/^\/api\/blocks\/tip\/height$/.test(p)) return '200\n900000';
  if (/^\/api\/block\/[0-9a-f]{64}\/header$/.test(p)) return '200\n' + hex;
  return '404\nnot found';
};
// a page whose clock runs at `at` (seconds) and on, with its log lines in `lines`
const clocked = (o, at) => {
  const F = page(o);
  const real = F.window.Date.now.bind(F.window.Date);
  const offset = at === undefined ? 0 : at * 1000 - real();
  F.skew = 0;
  F.window.Date.now = () => real() + offset + F.skew;
  F.now = () => Math.floor(F.window.Date.now() / 1000);
  F.lines = [];
  F.window.console.log = (...a) => { F.lines.push(a.join(' ')); };
  F.window.console.warn = (...a) => { F.lines.push('WARN ' + a.join(' ')); };
  F.W._headerAskMs = 3000;
  return F;
};
const last = (F) => F.lines.filter((l) => /card clock/.test(l)).slice(-1)[0] || '';

(async () => {
  /* ---- 1: the real floor ---------------------------------------------------------------------------------------------------------------- */
  {
    const F = clocked({ realHeaderFloor: true }, TIP.time + 300);
    tipIs(F, TIP.hex);
    const r = await F.W.headerRefresh({ force: true });
    ok(r.fetched && F.W.headerKept() && F.W.headerKept().hex === TIP.hex, '1  at the real floor, a real header of the network is kept', r.why + ' ' + last(F));
  }
  {
    const F = clocked({ realHeaderFloor: true }, GENESIS.time + 300);
    tipIs(F, GENESIS.hex);
    const r = await F.W.headerRefresh({ force: true });
    ok(!r.fetched && !F.W.headerKept() && /under the least work a card takes/.test(last(F)),
       '1  the first block there was (its work is real, and far under the floor) is not kept', last(F));
  }
  {
    const F = clocked({ realHeaderFloor: true });
    tipIs(F, mineHeader(F.now() - 60, CHEAP));
    const r = await F.W.headerRefresh({ force: true });
    ok(!r.fetched && !F.W.headerKept() && /under the least work a card takes/.test(last(F)),
       '1  nor a header of two hashes’ work, though its hash is under its own target', last(F));
    // and one kept by a Foxy of before (no floor then) is as none
    F.storage.setItem('foxy.flashcard.header', JSON.stringify({ hex: mineHeader(F.now() - 30, CHEAP), at: Date.now(), height: 1 }));
    ok(F.W.headerKept() === null, '1  a cheap header kept before the floor was checked is as none');
  }
  {
    // the card model at its own floor (the default) refuses what the phone refuses: the first block there was
    const F = clocked({ realHeaderFloor: true });
    const card = newCard(F);
    await card.send('00a404000bf04341534855434152440100');
    const r = String(await card.send('b0360000' + '50' + GENESIS.hex + '04'));
    const t = String(await card.send('b0360000' + '50' + TIP.hex + '04'));
    ok(/6a93$/i.test(r) && /9000$/.test(t), '1  and a card at its own floor refuses it too (6A93), and takes the real one', r.slice(-4) + ' ' + t.slice(-4));
  }

  /* ---- 2: one source answering first with a cheap header dated ahead ----------------------------------------------------------------- */
  {
    const F = clocked({});
    F.W._headerFloorBits = MIDDLE;
    const fake = mineHeader(F.now() + 2 * 3600 + 50 * 60, CHEAP);
    let honest = mineHeader(F.now() - 120, MIDDLE);
    const hostile = (host) => host === EXPLORERS.blockstream || host === EXPLORERS.blockstreamExit;
    F.explorer = (host, p) => (hostile(host) ? answer(fake)(p) : later(answer(honest)(p), 150));
    const r1 = await F.W.headerRefresh({ force: true });
    ok(r1.fetched && F.W.headerKept().hex === honest && /blockstream\.info: its difficulty is under the least work a card takes/.test(last(F)),
       '2  a cheap header from the source that answers first is not kept: the honest one, a moment later, is', r1.why + ' ' + last(F));
    // eleven minutes on, a newer honest block, the hostile source still answering first
    F.skew += 11 * 60 * 1000;
    honest = mineHeader(F.now() - 30, MIDDLE);
    const r2 = await F.W.headerRefresh({ force: true });
    ok(r2.fetched && F.W.headerKept().hex === honest, '2  eleven minutes on, the newer honest block is kept', r2.why);
    // two hours on: still the honest ones
    F.skew += 2 * 3600 * 1000;
    honest = mineHeader(F.now() - 30, MIDDLE);
    const r3 = await F.W.headerRefresh({ force: true });
    ok(r3.fetched && F.W.headerKept().hex === honest, '2  two hours on, the newer honest block is kept', r3.why);
    // at the floor's work but more than two hours ahead: not kept either
    const ahead = mineHeader(F.now() + 2 * 3600 + 300, MIDDLE);
    F.explorer = (host, p) => (hostile(host) ? answer(ahead)(p) : null);
    const r4 = await F.W.headerRefresh({ force: true });
    ok(!r4.fetched && F.W.headerKept().hex === honest && /two hours ahead of this phone’s clock/.test(last(F)),
       '2  a header with the work but more than two hours ahead is not kept', last(F));
  }

  /* ---- 3: a header with the floor's work that a card refuses, let go -------------------------------------------------------------------- */
  {
    const F = await funded({}, 0);
    F.W._headerFloorBits = MIDDLE;
    F.W._headerAskMs = 3000;
    const now = () => Math.floor(F.window.Date.now() / 1000);
    const lines = [];
    F.window.console.warn = (...a) => { lines.push('WARN ' + a.join(' ')); };
    const fake = mineHeader(now() + 3600 + 50 * 60, MIDDLE);
    tipIs(F, fake);
    const r = await F.W.headerRefresh({ force: true });
    ok(r.fetched && F.W.headerKept().hex === fake, '3  a header at the floor the phone holds, an hour and fifty minutes ahead, is kept (the card decides)', r.why);
    // a card whose floor is its own (harder than this one) is tapped: it refuses the header, and the header is let go
    const card = newCard(F);
    card.tap();
    const seen = await F.W.cardLook(card);
    ok(seen.clock.sent && seen.clock.refused === '6a93' && card.state.now === 0, '3  a card refuses it (6A93) and keeps its clock', JSON.stringify(seen.clock));
    ok(F.W.headerKept() === null && lines.some((l) => /card clock: the block \w{8} is let go, the card refused it \(6a93\)/.test(l)),
       '3  and the header it refused is let go', lines.join(' | ').slice(0, 300));
    // the next fetch, unforced and at once, keeps the honest block though it is older than the one let go
    const honest = mineHeader(now() - 60, MIDDLE);
    tipIs(F, honest);
    const r2 = await F.W.headerRefresh();
    ok(r2.fetched && F.W.headerKept() && F.W.headerKept().hex === honest, '3  the next fetch starts clean: the honest block, older than the one let go, is kept', r2.why);
  }

  /* ---- 4: a set-up cut short, finished with a kept header the card will not take as its anchor ---------------------------------------- */
  {
    const H = await funded({ feePpk: 0 }, 0);
    const now = () => Math.floor(H.window.Date.now() / 1000);
    const keep = () => H.storage.setItem('foxy.flashcard.header', JSON.stringify({ hex: mineHeader(now() - 600, CHEAP), at: Date.now(), height: 800001 }));
    // the card's floor is its own, and the header this phone holds is under it (the page takes it at the suites' cheap floor)
    const c = newCard(H);
    keep();
    c.leaveBefore('43', 1);
    ok((await why(H.W.cardSetUp(c, { pin: '4444', recoverable: true }))) === 'gone' && c.state.pinState === 1 && !c.state.owner,
       '4  a set-up cut off before its claim leaves a PIN and no owner');
    // the header was refused at the first set-up and let go; one like it is fetched again before the next tap
    ok(H.W.headerKept() === null, '4  the header the card refused at its first set-up was let go');
    keep();
    c.tap();
    c.sent.length = 0;
    const got = await why(H.W.cardSetUp(c, { pin: '4444', recoverable: true }));
    const resets = c.sent.filter((a) => /^b05100ad/i.test(a));
    ok(got === 'went through' && !!c.state.owner, '4  finished: the reset is asked again without the anchor the card refused, and the card is set up', got);
    ok(resets.length > 1 && resets[0].length > resets[1].length && resets.slice(1).every((a) => a === resets[1]),
       '4  the first reset carried the anchor, the rest none', resets.map((a) => a.length).join(','));
    ok(H.W.headerKept() === null, '4  and the header is let go');
  }

  console.log('\n' + (failed ? failed + ' flashcard-header-floor check(s) failed' : 'all ' + passed + ' flashcard-header-floor checks pass'));
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
