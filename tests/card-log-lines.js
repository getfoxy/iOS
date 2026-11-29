'use strict';
/* card-log-lines.js — the log says how the card tap's bar was paced and how MY CARDS opened a card, in times and words only.
 *
 *     node tests/card-log-lines.js
 *
 * The two methods are lifted out of their files (`fcTapPace`, 26h-tap-screen.js; `myCardOpen`, 26u-my-cards.js) and run on a stand-in
 * page, with the console written down. What is checked: the lines are there with their times, states and percents, and nothing of
 * the card (its key, its figures, its mint) is in any of them. */
const fs = require('fs');
const path = require('path');

let failed = 0;
const ok = (good, name, detail) => {
  realLog((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const lift = (file, sig) => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'build', 'app', file), 'utf8');
  const at = src.indexOf('\n  ' + sig);
  if (at < 0) throw new Error('no method ' + sig);
  let i = src.indexOf('{', at + 3 + sig.length - 1), depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) break; }
  }
  return src.slice(at + 3, i + 1);
};
const make = (m, name) => new Function('return function ' + m)();

const logs = [];
const realLog = console.log;
console.log = (...a) => { logs.push(a.join(' ')); };
const hear = (fn) => fn();
const mine = () => logs.filter((l) => /^\[foxy\] (card tap: bar|my cards:)/.test(l));

const SECRET = 'deadbeefKEY0123456789', MINT = 'https://secret-mint.example', SATS = 123457, USDC = 98765;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  // ---- the bar ----
  // (Build 29: a held write's bar is paced from the mint's answer, `from`, and where it is at a share of its time is `fcTapPaced`)
  const PACE = make(lift('26h-tap-screen.js', 'fcTapPace(total, from) {'));
  const PACED = make(lift('26h-tap-screen.js', 'fcTapPaced(t, share) {'));
  const o = {};
  const t = { bar: 0 };
  const page = { _fcTapO: o, FC_TAP_BAR_MAX: 0.95, fcTapState: () => t, fcTapBar(v) { if (v > t.bar) t.bar = v; return t.bar; }, stageUp: () => false, fcTapDraw() {} };
  page.fcTapPace = PACE;
  page.fcTapPaced = PACED;
  hear(() => page.fcTapPace(1000));
  await pause(450);
  t.gone = true; // the card let go
  await pause(250);
  const bar = logs.filter((l) => /^\[foxy\] card tap: bar/.test(l)); const _unused = mine().filter((l) => l.indexOf('card tap: bar') >= 0);
  ok(bar.length === 2, 'the bar writes a line at its start and one at its end', JSON.stringify(bar));
  ok(/bar paced over 1000 ms, started \d+ ms after contact, at 0%/.test(bar[0] || ''), 'the start line has its total, when it started and where it was', bar[0]);
  ok(/bar ended at \d+% after \d+ ms of 1000 ms \(card let go\)/.test(bar[1] || ''), 'the end line has where it was, how long it ran and why it ended', bar[1]);
  ok(Number((/ended at (\d+)%/.exec(bar[1] || '') || [])[1]) > 0, 'and the bar had moved by then');

  // ---- MY CARDS ----
  const OPEN = make(lift('26u-my-cards.js', 'myCardOpen(key, noNotice) {'));
  const row = { key: SECRET, mint: MINT, seen: { unit: 'sat', sat: SATS, usd: USDC, at: 1, date: 2 } };
  const run = async (how) => {
    logs.length = 0;
    const st = { screen: 'switchMint', stack: [], fc: null };
    const a = {
      state: st, fcW: () => ({ cardsMine: () => [row] }), _fcCard: 1, _fcRollT: null,
      myCardFc: (r) => ({ key: r.key, handed: 0 }), myCardsAdd() {},
      setState(f, cb) { Object.assign(st, f(st), { screen: 'flashcard' }); cb && cb(); },
      fcRead(open, own, after, ended) { how === 'read' ? (typeof after === 'function' && after({ key: SECRET })) : (typeof ended === 'function' && ended({ card: 'cancelled', message: 'secret ' + SECRET })); },
    };
    a.myCardOpen = OPEN;
    hear(() => a.myCardOpen(SECRET));
    return mine().filter((l) => l.indexOf('my cards:') >= 0);
  };
  const r1 = await run('read');
  ok(r1.length === 3 && /opened as last seen/.test(r1[0]) && /sheet up after \d+ ms/.test(r1[1]) && /card read after \d+ ms/.test(r1[2]), 'opening a card and reading it writes opened, sheet up, read', JSON.stringify(r1));
  const r2 = await run('cancel');
  ok(r2.length === 3 && /sheet ended with no read \(cancelled\) after \d+ ms/.test(r2[2]), 'a cancelled sheet writes its own line', JSON.stringify(r2));

  const all = bar.concat(r1, r2).join('\n');
  ok(!all.includes(SECRET) && !all.includes('secret-mint') && !all.includes(String(SATS)) && !all.includes(String(USDC)) && !/secret/i.test(all), 'no card key, mint, amount or word of the card in any line');
  realLog(failed ? failed + ' FAILED' : 'all ok');
  process.exit(failed ? 1 : 0);
})();
