'use strict';
/* b4-conn-retry.js — the page's retry loops over connections that drop (build 4, neon audit REL-CONN-36).
 *
 *     node tests/b4-conn-retry.js
 *
 *   - the live price asks one at a time: never a second walk beside a slow one, longer after failures, a fifth either way
 *   - a price line that loaded starts its failures' wait again from the start
 *   - a claim that failed three times is tried slowly, five more times, not left to the next sweep at once
 * (the Ecash ID outbox's offline tries: tests/cashu-id.js, REL-CONN-36)
 */
const fs = require('fs');
const path = require('path');

let failed = 0;
const ok = (good, what, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + what + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const REAL_SET = setTimeout;
const wait = (ms) => new Promise((r) => REAL_SET(r, ms));

const SRC = fs.readFileSync(path.join(__dirname, '..', 'build', 'foxy-app.js'), 'utf8');
function method(sig) {
  const at = SRC.indexOf('\n  ' + sig);
  if (at < 0) throw new Error('missing ' + sig);
  let i = SRC.indexOf('{', at), depth = 0, j = i;
  for (; j < SRC.length; j++) {
    if (SRC[j] === '{') depth++;
    else if (SRC[j] === '}') { depth--; if (depth === 0) break; }
  }
  return SRC.slice(at + 3, j + 1);
}

(async () => {
  {
    // the feed, lifted from the built app, on fake clocks: a rate that answers in `slow` ms, and fails while `down`
    const lifted = new Function('return {' + method('openFeed() {') + ',' + method('closeFeed() {') + '}')();
    const timers = [];
    const realSet = global.setTimeout;
    const realClear = global.clearTimeout;
    let asked = 0, out = 0, most = 0, down = false;
    global.window = { FoxyWallet: { rate: () => { asked += 1; out += 1; most = Math.max(most, out); return new Promise((res, rej) => realSet(() => { out -= 1; down ? rej(new Error('no')) : res(60000); }, 30)); } } };
    const app = Object.assign({ props: {}, state: {}, setState(s) { Object.assign(this.state, s); } }, lifted);
    global.setTimeout = (fn, ms) => { timers.push(ms); return realSet(fn, 5); };
    global.clearTimeout = (t) => realClear(t);
    app.openFeed();
    app.openFeed();
    await wait(400);
    ok(most === 1, 'the live price asks one at a time, never beside a slow walk', 'at most ' + most + ' at once');
    ok(timers.length > 0 && timers.every((ms) => ms >= 16000 && ms <= 24000), 'twenty seconds after each answer, a fifth either way', timers.slice(0, 4).join(','));
    down = true;
    timers.length = 0;
    await wait(400);
    ok(timers.some((ms) => ms > 30000) && timers.every((ms) => ms <= 144000), 'longer after failures, two minutes at most', timers.slice(0, 6).join(','));
    app.closeFeed();
    const after = asked;
    await wait(100);
    ok(asked === after, 'closed, it asks nothing more');
    global.setTimeout = realSet;
  }
  {
    const chart = fs.readFileSync(path.join(__dirname, '..', 'build', 'app', '18-lifecycle-and-chart.js'), 'utf8');
    ok(/this\._seriesTries = 0;\s*\n\s*this\.showSeries\(r, this\.buildChart/.test(chart), 'a price line that loaded starts its failures’ wait again');
    const recv = fs.readFileSync(path.join(__dirname, '..', 'build', 'wallet', '15-receiving.js'), 'utf8');
    ok(/if \(claimFails >= 3 \+ CLAIM_SLOW_TRIES\)/.test(recv) && /again\(claimSlowWait\(\)\)/.test(recv) && /var CLAIM_SLOW_TRIES = 5;/.test(recv),
      'a claim that failed three times is tried slowly five more times');
  }
  console.log(failed ? '\n' + failed + ' failed' : '\nall b4 retry checks pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW', e && e.stack || e); process.exit(1); });
