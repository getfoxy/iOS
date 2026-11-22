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
  ok(p.fcAnimMs('load', { n: 20 }) === P.loadMs + 20 * P.loadPieceMs, 'a load of 20 pieces: 0.92 s and 0.113 s a piece', String(p.fcAnimMs('load', { n: 20 })));
  ok(p.fcAnimMs('load', { n: 20, teach: 1 }) === P.loadMs + 20 * P.loadPieceMs + P.loadTeachMs, 'and a keyset taught adds its time');
  ok(p.fcAnimMs('pay', {}) === 1100 && p.fcAnimMs('pay', { waitMs: 4000 }) === 5100, 'a payment: 1.1 s, and the waits the card asks for on top');
  ok(p.fcAnimMs('change', { n: 7 }) === P.changeReadMs + 3 * P.changeCmdMs, 'change of 7 pieces: three LOAD_CHANGE commands of 0.52 s after the read');
  ok(p.fcAnimMs('setup', {}) === 8000, 'a set-up: the wallet’s own measured figure where it gives one');
  ok(p.fcAnimArt('') === '011' && p.fcAnimArt('FL1') === '011' && p.fcAnimArt('008') === '008' && p.fcAnimArt('fx1') === '001',
     'a card not read yet, or with no picture here, is FOREST; a design code names its own (and an old code its new one)');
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
