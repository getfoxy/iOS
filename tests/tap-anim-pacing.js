'use strict';
/* tap-anim-pacing.js — the card tap animations' pacing (build/app/26h-tap-anim.js), on a clock this test turns.
 *
 *     node tests/tap-anim-pacing.js
 *
 * The keeper's rules (2026-11-21): the stages are paced evenly over the time the work is expected to take; work that ends early is
 * DONE at once, whatever stage the pacing had reached; work that runs long holds on its last stage, its bar never whole; a stage is
 * never gone back to. And a payment with change is two taps: PAYING, MAKING CHANGE (no card held), TAP BEHIND PHONE again, ADDING
 * CHANGE, DONE. The part's methods are lifted out of it and run on a stand-in page with a clock and timers of the test's own.
 *
 * Read from the parts (build/app/*.js), so it runs before a repack. FOXY_ROOT runs it against another tree. */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const ROOT = process.env.FOXY_ROOT || path.join(__dirname, '..');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail && !good ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const read = (f) => fs.readFileSync(path.join(ROOT, 'build', 'app', f), 'utf8');
// a member of the class, from its line to the brace that closes it
const lift = (src, sig) => {
  const at = src.indexOf('\n  ' + sig);
  if (at < 0) throw new Error('not found: ' + sig);
  let i = src.indexOf('{', at + 3), depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) break; }
  }
  return src.slice(at + 3, i + 1);
};
const anim = read('26h-tap-anim.js');
const members = [];
const re = /\n {2}((?:[A-Z_]+ = )|(?:[a-zA-Z]+\([^)]*\) ))\{/g;
let m;
while ((m = re.exec(anim))) members.push(lift(anim, m[1]));
// (and the fields that are a plain value)
const plain = /\n {2}([A-Z_]+ = '[^'\n]*');/g;
while ((m = plain.exec(anim))) members.push(m[1]);
members.push(lift(read('26f-flashcard.js'), 'FC_DESIGN_ALIASES = {'));

// the clock and the timers: nothing runs until the test moves the clock past it
const dom = new JSDOM('<!doctype html><body></body>');
let NOW = 1000000;
let timers = [];
const fakeSet = (fn, ms) => { const t = { at: NOW + Math.max(0, ms || 0), fn }; timers.push(t); return t; };
const fakeClear = (t) => { timers = timers.filter((x) => x !== t); };
const FakeDate = { now: () => NOW };
const tick = (ms) => {
  const end = NOW + ms;
  for (;;) {
    const due = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
    if (!due) break;
    timers = timers.filter((t) => t !== due);
    NOW = due.at;
    due.fn();
  }
  NOW = end;
};
const Page = new Function('setTimeout', 'clearTimeout', 'document', 'Date', 'return class {\n' + members.join(';\n') + '\n}')(
  fakeSet, fakeClear, dom.window.document, FakeDate);

const page = () => {
  const p = new Page();
  p.state = { screen: 'home' };
  p.fcW = () => ({ cardTapBudget: () => ({ bar: { setupMs: 8000 } }) });
  return p;
};
const look = (p, key, scheme) => p.fcAnimLook({ key, scheme: scheme || '1a' });
const stageOf = (p) => { const A = p._fcAnim; return A ? (A.done ? 'done' : (p.fcAnimStages(A)[A.seg] || 'intro')) : 'none'; };

/* ---- the sums ------------------------------------------------------------------------------------------------------ */
{
  const p = page();
  const run = { first: 0, last: 3, ms: 8000, from: 0 };
  const at = [0, 1999, 2000, 4100, 7999, 8000, 60000].map((t) => p.fcAnimAt(run, t, 0));
  ok(JSON.stringify(at) === '[0,0,1,2,3,3,3]', 'four stages paced evenly over 8 s: each 2 s, and the last held however long the work runs', JSON.stringify(at));
  ok(p.fcAnimAt(run, 100, 2) === 2, 'never back: a stage reached is not left for one before it');
  // paced again, longer, part way (a load's plan of many pieces): it stays where it is
  ok(p.fcAnimAt({ first: 0, last: 2, ms: 30000, from: 0 }, 5000, 1) === 1, 'paced again over longer, part way: it stays on the stage it reached');
  ok(p.fcAnimDue(run, 500) === 1500 && p.fcAnimDue(run, 6500) === 0 && p.fcAnimDue(run, 99999) === 0,
     'a timer to the next boundary, and none on the last stage, which waits for the work', [p.fcAnimDue(run, 500), p.fcAnimDue(run, 6500)].join(','));
  const P = p.FC_ANIM_PACE;
  ok(p.fcAnimMs('load', { n: 20 }) === P.loadMs + 20 * P.loadPieceMs, 'a load of 20 pieces: 1.6 s and 0.16 s a piece', String(p.fcAnimMs('load', { n: 20 })));
  /* The 17's log (2026-11-22, a 3.1 card): loads of 42 pieces, each with the mint's proof, the read 0.8 to 1.1 s, the pieces written in
   * 7,481 and 5,853 ms, the card held 8.0 to 9.4 s from found to done. The figures before (0.92 s and 0.113 s a piece) said 5.7 s. */
  ok(P.loadMs === 1600 && P.loadPieceMs === 160, 'the load figures, from the 17’s log: 1.6 s, and 0.16 s a piece written with its proof', P.loadMs + ' + ' + P.loadPieceMs);
  const l42 = p.fcAnimMs('load', { n: 42 });
  ok(l42 >= 0.8 * 1000 + 5853 && l42 <= 9400 && l42 >= 8000 - 500,
     'a load of 42 pieces is expected to take about what the 17 took (8.0 to 9.4 s held; read and write alone at least 6.65 s)', String(l42));
  ok(P.loadPieceMs >= Math.floor(5853 / 42) && P.loadPieceMs <= Math.ceil(7481 / 42), 'a piece between the two writes measured (139 and 178 ms)', String(P.loadPieceMs));
  ok(p.fcAnimMs('load', { n: 20, teach: 1 }) === P.loadMs + 20 * P.loadPieceMs + P.loadTeachMs, 'and a keyset taught adds its time');
  ok(p.fcAnimMs('pay', {}) === 1100 && p.fcAnimMs('pay', { waitMs: 4000 }) === 5100, 'a payment: 1.1 s, and the waits the card asks for on top');
  ok(p.fcAnimMs('change', { n: 7 }) === P.changeReadMs + 3 * P.changeCmdMs, 'change of 7 pieces: three LOAD_CHANGE commands of 0.52 s after the read');
  ok(p.fcAnimMs('setup', {}) === 8000, 'a set-up: the wallet’s own measured figure where it gives one');
  ok(p.fcAnimArt('') === '011' && p.fcAnimArt('FL1') === '011' && p.fcAnimArt('008') === '008' && p.fcAnimArt('fx1') === '001',
     'a card not read yet, or with no picture here, is FOREST; a design code names its own (and an old code its new one)');
}

/* ---- a load's pieces, known before the tap: paced on them from the card found, never on the guess --------------------------- */
{
  // a first load: its whole sets made before the sheet (four sets of 1 to 256 cents and the rest, 36 to 45 pieces), the tap's `pieces`
  const p = page();
  const o = { flow: 'load', amount: '$25.00', pieces: 42 };
  p._fcTapO = o;
  look(p, 'hold');
  look(p, 'keep', '1c');
  const want = p.fcAnimMs('load', { n: 42 });
  ok(p._fcAnim.run && p._fcAnim.run.ms === want && want !== p.fcAnimMs('load', {}),
     'a first load of 42 pieces made before the tap: paced over its own time from the card found, not the 12-piece guess', p._fcAnim.run && p._fcAnim.run.ms + ' vs ' + want);
  // the 17's tap, as it went: the read about 1 s, the write's plan (the same 42), the pieces 7.5 s, done at 9.4 s
  const seen = [];
  const at = (t) => { tick(t - (NOW - began)); seen.push([t, stageOf(p)]); };
  const began = NOW;
  at(1000);
  p.fcAnimProgress({ step: 'plan', n: 42, teach: 0 });
  ok(p._fcAnim.run.ms === want, 'the write’s own plan, the same pieces, leaves the pace as it was');
  at(2000);
  ok(stageOf(p) === 'prep', 'two seconds in, still PREPARING CARD (the 5.7 s pace had it at ADDING CASH by 1.9 s)', stageOf(p));
  at(3500); at(5000);
  ok(stageOf(p) === 'add', 'ADDING CASH through the middle of the write', stageOf(p));
  at(6500);
  ok(stageOf(p) === 'verify', 'VERIFYING in the last third', stageOf(p));
  const verifyFrom = Math.ceil(2 * want / 3);
  ok(9400 - verifyFrom < 4000 && 8000 - verifyFrom > 1000,
     'held on VERIFYING no more than about a third of the tap, on the slowest load measured (it held there 5.6 s before)', String(9400 - verifyFrom));
  at(9400);
  p.fcAnimTapEnd(o, true);
  ok(p._fcAnim === null, 'and DONE when the work is', JSON.stringify(seen));
  tick(5000);
  timers = [];

  // a load with nothing known before the tap (money owed to the card, met at its tap): the guess, then the plan
  const q = page();
  q._fcTapO = { flow: 'load' };
  look(q, 'keep', '1c');
  ok(q._fcAnim.run.ms === q.fcAnimMs('load', { n: q.FC_ANIM_PACE.loadPieces }), 'with no pieces known before the tap: the guess of ' + q.FC_ANIM_PACE.loadPieces + ' pieces');
  q.fcAnimProgress({ step: 'plan', n: 40, teach: 1 });
  ok(q._fcAnim.run.ms === q.fcAnimMs('load', { n: 40, teach: 1 }), 'then the write’s plan once the card is read');
  q.fcAnimEnd();
  // `pieces` is for a load alone: a payment's or a change tap's is paced as before
  const r = page();
  r._fcTapO = { flow: 'change', look: 'receive', pieces: 30 };
  look(r, 'keep', '1c');
  ok(r._fcAnim.run.ms === r.fcAnimMs('change', {}), 'a change tap is not paced by a load’s count');
  r.fcAnimEnd();
  timers = [];

  // the page gives the count where it made the pieces before the tap (26f-flashcard.js): ADD FUNDS (and a deposit's), SEND > FOXY CARD's
  // second tap (a card just set up there: its first load), and a card at another mint
  const ff = read('26f-flashcard.js');
  const body = (sig) => lift(ff, sig);
  ok(/pieces: Number\(made\.pieces\) \|\| 0/.test(body('fcAddRun(')) && /pieces: Number\(opt\.pieces\) \|\| 0/.test(body('fcWriteRunNow(')),
     'ADD FUNDS hands the pieces it made to its tap', '');
  ok(/flow: 'load'[^\n]*pieces: Number\(m && m\.pieces\) \|\| 0/.test(body('fcSendLoad(')), 'SEND > FOXY CARD’s write (and a holder’s first load) too');
  ok(/flow: 'load'[^\n]*pieces: Number\(made && made\.pieces\) \|\| 0/.test(body('fcXlWrite(')), 'and a load from another mint');
}

/* ---- the sizes: the word and the card fill the room above the sheet, and stay above it on every phone ------------------------ */
{
  /* The keeper (2026-11-22, an iPhone 17 Pro): the word and the card were small for the room above the sheet, whose top is at 54% of the
   * 874 pt screen (the sheet about 402 pt tall). The stylesheet's sums (build/markup.html, `[data-fa]`), worked here for each phone with the
   * room's foot 412 pt above the screen's: the work (the word, the card, the bars, the amount) fits the room, and the room ends above the
   * sheet. jsdom lays nothing out, so the sums are read from the rule and done here. */
  const css = fs.readFileSync(path.join(ROOT, 'build', 'markup.html'), 'utf8');
  const rule = (sel) => { const at = css.indexOf('\n' + sel + '{'); return at < 0 ? '' : css.slice(at + 1, css.indexOf('}', at)); };
  const fa = rule('[data-fa]');
  ok(/--fa-room:calc\(100vh - 412px - var\(--fa-top\)\)/.test(fa) && /--fa-wh:clamp\(40px, calc\(var\(--fa-room\) \* \.145\), 56px\)/.test(fa)
     && /--fa-ch:clamp\(64px, calc\(var\(--fa-room\) - var\(--fa-wh\) - 100px\), 300px\)/.test(fa), 'the room, the word’s row and the card are the sums worked below', fa);
  ok(/calc\(\(100vw - 40px\) \/ \(var\(--fa-len, 14\) \* \.67\)\)/.test(rule('[data-fa-list]>div')) && /--fa-len/.test(anim), 'the word’s type is no larger than the longest word of its animation fits');
  ok(/height:var\(--fa-wh\)/.test(rule('[data-fa-words]')) && /translateY\(calc\(var\(--fa-wh\) \* /.test(anim), 'the words roll by their row’s own height');
  const clamp = (lo, v, hi) => Math.max(lo, Math.min(hi, v));
  const phones = [['iPhone 17 Pro', 402, 874, 62], ['iPhone 12 mini', 375, 812, 50], ['iPhone SE', 375, 667, 20], ['iPhone 17 Pro Max', 440, 956, 62]];
  const was = {};
  phones.forEach(([name, w, h, safe]) => {
    const top = Math.max(20, safe) + 8;
    const room = h - 412 - top;
    const wh = clamp(40, room * 0.145, 56);
    const ch = clamp(64, room - wh - 100, 300);
    const font = Math.min(clamp(24, w * 0.086, 40), wh * 0.72);
    // the longest word of each animation (CLAIMING OWNERSHIP, 18 letters, 11.37 em of Sora 800 as Chrome draws it) inside the width
    const fit = (len) => Math.min(font, (w - 40) / (len * 0.67));
    ok(18 * 0.632 * fit(18) <= w - 32 && fit(14) === Math.min(font, (w - 40) / (14 * 0.67)), name + ': CLAIMING OWNERSHIP fits the width at ' + fit(18).toFixed(1) + ' pt',
       String(18 * 0.632 * fit(18)));
    const gaps = clamp(6, room * 0.04, 16) + clamp(8, room * 0.045, 18) + clamp(4, room * 0.03, 12);
    // the word's row, the card, the bars (10) and the amount (22 pt type, about 28 high), and the gaps between
    const work = wh + ch + 10 + 28 + gaps;
    const sheetTop = h - 402;
    ok(work <= room && top + room <= sheetTop - 8 && ch * 54 / 85.6 <= w - 32,
       name + ': the word ' + font.toFixed(1) + ' pt, the card ' + Math.round(ch) + ' by ' + Math.round(ch * 54 / 85.6) + ' pt, all of it above the sheet (' + Math.round(top + room) + ' of ' + sheetTop + ')',
       JSON.stringify({ room, work, ch, foot: top + room, sheetTop }));
    was[name] = { ch, font };
  });
  /* The amount while the card is asked for (TAP BEHIND PHONE), about 3.5 times its 22 pt (the keeper, 2026-11-27): as large as the width
   * allows for its letters (`--fa-alen`, .62 em a letter; Chrome draws Sora 800's figures at .55 to .58 em), never past a fifth of the
   * room, and the whole of TAP BEHIND PHONE with it above the sheet, on one line, for the keeper's $2.00 and the longest amounts. */
  const big = rule('[data-fa][data-fa-key="intro"] [data-fa-amt]');
  ok(/font-size:min\(78px, calc\(\(100vw - 32px\) \/ \(var\(--fa-alen, 6\) \* \.62\)\), calc\(var\(--fa-room\) \* \.2\), calc\(var\(--fa-room\) - 200px\)\)/.test(big) && /--fa-alen/.test(anim)
     && /white-space:nowrap/.test(rule('[data-fa-amt]')), 'the amount asked for is sized by the width, its letters and the room, on one line', big);
  [['iPhone 14 Pro', 393, 852, 59], ['iPhone 17 Pro', 402, 874, 62], ['iPhone 12 mini', 375, 812, 50], ['iPhone SE', 375, 667, 20]].forEach(([name, w, h, safe]) => {
    const top = Math.max(20, safe) + 8;
    const room = h - 412 - top;
    const title = Math.min(clamp(36, w * 0.115, 54), room * 0.18);
    ['$2.00', '\u20bf1,234,567', '$9,999.99', '1,234,567 sats'].forEach((amt) => {
      const px = Math.min(78, (w - 32) / (amt.length * 0.62), room * 0.2, room - 200);
      // the chevrons (64), the title's two lines and its gap, the line under it (one line of 15 pt at these widths), and the amount with its gap
      const intro = 64 + 8 + 2 * title + 14 + 15 * 1.3 + clamp(4, room * 0.03, 12) + px * 1.1;
      ok(intro <= room && amt.length * 0.62 * px <= w - 32 && (amt !== '$2.00' || h < 800 || px >= 22 * 3),
         name + ', ' + amt + ': ' + px.toFixed(1) + ' pt on one line, TAP BEHIND PHONE ' + Math.round(intro) + ' of the ' + Math.round(room) + ' pt above the sheet',
         JSON.stringify({ px, intro, room }));
    });
  });
  // before: the word clamp(20px, 6.4vw, 34px), the card 46vh less 158 pt (182 pt on the 17 Pro, 25.7 pt type)
  ok(was['iPhone 17 Pro'].ch >= 182 * 1.25 && was['iPhone 17 Pro'].font >= 25.7 * 1.3, 'on the 17 Pro the card is a quarter taller than before and the word a third larger',
     JSON.stringify(was['iPhone 17 Pro']));
}

/* ---- a set-up that ends early is DONE at once; one that runs long holds on its last stage -------------------------------- */
{
  const p = page();
  const o = { flow: 'setup' };
  p._fcTapO = o;
  ok(look(p, 'hold') && look(p, 'hold').intro === true, 'the sheet up and no card felt: TAP BEHIND PHONE');
  look(p, 'keep', '1c');
  ok(stageOf(p) === 'prep', 'the card felt: PREPARING CARD', stageOf(p));
  tick(2500);
  ok(stageOf(p) === 'pin', 'two and a half seconds on, on a timer of its own: WRITING PIN', stageOf(p));
  p.fcAnimTapEnd(o, true);
  ok(p._fcAnim === null && timers.length === 1, 'the work done at 2.5 s of 8: DONE at once, the animation over, and only DONE’s own timer left');
  const ghost = dom.window.document.getElementById('foxy-anim-done');
  const layer = ghost && ghost.querySelector('[data-fa]');
  ok(!!layer && layer.getAttribute('data-fa-key') === 'done'
     && Array.from(layer.querySelectorAll('[data-fa-seg]')).every((s) => s.getAttribute('data-s') === 'full'),
     'DONE is drawn over what comes next, every bar whole', layer ? layer.getAttribute('data-fa-key') : 'no layer');
  tick(5000);
  ok(!dom.window.document.getElementById('foxy-anim-done'), 'and goes by itself');

  const q = page();
  const o2 = { flow: 'setup' };
  q._fcTapO = o2;
  look(q, 'keep', '1c');
  const seen = [];
  for (let s = 0; s < 40; s++) { tick(1000); seen.push(q._fcAnim.seg); }
  ok(seen.every((v, i) => i === 0 || v >= seen[i - 1]), 'forty seconds of a set-up: never back', JSON.stringify(seen));
  ok(stageOf(q) === 'claim' && !q._fcAnim.done, 'past its time it holds on CLAIMING OWNERSHIP, not DONE', stageOf(q));
  const lay = q.fcAnimLayer();
  q.fcAnimPaint(lay, q._fcAnim, false, '');
  const segs = Array.from(lay.querySelectorAll('[data-fa-seg]')).map((s) => s.getAttribute('data-s'));
  ok(JSON.stringify(segs) === '["full","full","full","run"]', 'its last bar still running, short of whole (the stylesheet’s run stops at barMost)', JSON.stringify(segs));
  ok(timers.length === 0, 'and no timer is left running while it holds');
  q.fcAnimTapEnd(o2, true);
  ok(q._fcAnim === null, 'the work over at last: DONE');
}

/* ---- a payment with no change: one bar, PAYING then DONE as the card is let go ------------------------------------------- */
{
  const p = page();
  const o = { flow: 'pay', paying: true, amount: '$4.00' };
  p._fcTapO = o;
  look(p, 'hold');
  look(p, 'keep', '1c');
  p.fcAnimProgress({ step: 'payplan', change: false, waitMs: 0 });
  ok(p.fcAnimStages(p._fcAnim).length === 1 && stageOf(p) === 'pay', 'one bar the whole width: PAYING');
  p.fcAnimReleased(false);
  const r = look(p, 'remove', '1d');
  ok(r && p._fcAnim.done, 'the card let go: DONE at once');
  ok(look(p, 'checking', '1d') === null, 'the mint still not answered a moment on: the family’s own CHECKING screen');
}

/* ---- a payment with change: two taps ---------------------------------------------------------------------------------- */
{
  const p = page();
  const o1 = { flow: 'pay', paying: true, amount: '$4.00' };
  p._fcTapO = o1;
  look(p, 'hold');
  look(p, 'keep', '1c');
  p.fcAnimProgress({ step: 'payplan', change: true, waitMs: 3000 });
  ok(JSON.stringify(p.fcAnimStages(p._fcAnim)) === '["pay","making","adding"]', 'the plan says change before the card signs: three bars, PAYING, MAKING CHANGE, ADDING CHANGE');
  ok(p._fcAnim.run.ms === 4100, 'PAYING paced over the payment and the card’s own waits', String(p._fcAnim.run.ms));
  tick(300);
  p.fcAnimReleased(true);
  look(p, 'remove', '1d');
  ok(stageOf(p) === 'making', 'the card signed and let go at 0.3 s: MAKING CHANGE at once, with no card held', stageOf(p));
  tick(60000);
  ok(stageOf(p) === 'making' && !p._fcAnim.done, 'the mint slow: MAKING CHANGE held, never DONE before it has answered');
  p.fcAnimTapEnd(o1, true);
  ok(p._fcAnim && p._fcAnim.phase === 'paid', 'the first tap over: the animation waits for what the payment does next');
  p.fcAnimPaid(true, false);
  // the pause before the second sheet (`fcReceiveNow`), then the second tap (`fcWriteRun`, flow change)
  p._fcTapO = { look: 'receive', amount: '$4.00' };
  const pr = look(p, 'change');
  ok(pr && pr.intro && p._fcAnim.phase === 'prompt' && p._fcAnim.kind === 'pay', 'the change made: TAP BEHIND PHONE again, the same animation');
  const lay = p.fcAnimLayer();
  p.fcAnimPaint(lay, p._fcAnim, true, '');
  ok(lay.getAttribute('data-fa-prompt') === '1'
     && JSON.stringify(Array.from(lay.querySelectorAll('[data-fa-seg]')).map((s) => s.getAttribute('data-s'))) === '["full","full","wait"]',
     'its bars under it: two whole, the third waiting');
  const o2 = { flow: 'change', look: 'receive', amount: '$4.00' };
  p._fcTapO = o2;
  look(p, 'change');
  look(p, 'verify', '1c');
  ok(stageOf(p) === 'adding' && p._fcAnim.phase === 'tap2', 'the card felt at the second tap: ADDING CHANGE', stageOf(p));
  p.fcAnimProgress({ step: 'plan', n: 6 });
  ok(p._fcAnim.run.ms === p.fcAnimMs('change', { n: 6 }), 'paced by the change’s own plan');
  p.fcAnimTapEnd(o2, true);
  ok(p._fcAnim === null && !!dom.window.document.getElementById('foxy-anim-done'), 'written: DONE');
  tick(5000);

  // the change not made after all: no DONE, the payment's own card says so
  const q = page();
  const qo = { flow: 'pay', paying: true };
  q._fcTapO = qo;
  look(q, 'keep', '1c');
  q.fcAnimReleased(true);
  look(q, 'remove', '1d');
  q.fcAnimTapEnd(qo, true);
  q.fcAnimPaid(false, true);
  ok(q._fcAnim === null && !dom.window.document.getElementById('foxy-anim-done'), 'the mint did not make the change: the animation ends with no DONE');
}

/* ---- the screens it is not ------------------------------------------------------------------------------------------- */
{
  const p = page();
  p._fcTapO = { flow: 'read' };
  ok(look(p, 'hold') === null, 'a read keeps the family’s own screen');
  p._fcTapO = { flow: 'load' };
  ok(look(p, 'pin') === null && look(p, 'again', '1g') === null && look(p, 'still', '1d') === null,
     'ENTER PIN, CARD LOST and STILL ... are the family’s own screens');
  p._fcTapO = { flow: 'pay', paying: true };
  look(p, 'keep', '1c');
  p.fcAnimTapEnd(p._fcTapO, false);
  ok(p._fcAnim === null, 'a tap that fails ends its animation with no DONE');
}

/* ---- no animation timer outlives its tap (a timer that never stops: flashcard-onchain's timer check found one) ------------------- */
{
  const clocks = () => timers.filter((t) => !/removeChild/.test(String(t.fn))).length;
  // a tap refused part way (a load the card would not take, a payment over its per tap limit): its tap ends, and the screen drawn
  // after its end starts nothing
  const p = page();
  const o = { flow: 'load' };
  p._fcTapO = o;
  look(p, 'keep', '1c');
  ok(clocks() === 1, 'a load’s tap paces itself on one timer', String(clocks()));
  p.fcAnimTapEnd(o, false);
  ok(p._fcAnim === null && clocks() === 0, 'the tap ends refused: its timer stops with it', String(clocks()));
  look(p, 'keep', '1c');
  look(p, 'remove', '1d');
  ok(p._fcAnim === null && clocks() === 0, 'and the card’s screen drawn again after its end begins no animation and no timer', String(clocks()));
  // a new tap over one that never ended: the old clock stops, one timer at the most
  const q = page();
  q._fcTapO = { flow: 'load' };
  look(q, 'keep', '1c');
  q._fcTapO = { flow: 'setup' };
  look(q, 'keep', '1c');
  ok(clocks() === 1, 'a new tap’s animation stops the clock of the one it replaces', String(clocks()));
  q._fcTapO = { flow: 'read' };
  look(q, 'hold');
  ok(q._fcAnim === null && clocks() === 0, 'and a tap with no animation stops it too', String(clocks()));
  // the card's screen taken down (another screen, a flow's end): the clock stops; the change tap that carries the payment on runs it again
  const r = page();
  let up = true;
  r.stageUp = () => up;
  const ro = { flow: 'setup' };
  r._fcTapO = ro;
  look(r, 'keep', '1c');
  ok(clocks() === 1, 'running', String(clocks()));
  up = false;
  r.fcAnimPause();
  tick(1000);
  ok(clocks() === 0 && r._fcAnim && !r._fcAnim.t, 'its screen down: no timer, and nothing ticks behind another screen', String(clocks()));
  up = true;
  look(r, 'keep', '1c');
  ok(clocks() === 1, 'its screen up again: the same run goes on, on one timer', String(clocks()));
  r.fcAnimEnd();
  ok(clocks() === 0, 'and ends with no timer left');
  timers = [];
}

console.log(failed ? '\n' + failed + ' failed' : '\nall passed');
process.exit(failed ? 1 : 0);
