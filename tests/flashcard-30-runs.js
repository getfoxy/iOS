'use strict';
/* flashcard-30-runs.js: the card suites again, every card in them a card of software 3.0.
 *
 *     node tests/flashcard-30-runs.js              (each suite in turn, one at a time)
 *     node tests/flashcard-30-runs.js card-cancel  (those named)
 *
 * Each suite in RUN is run as it is, with FOXY_CARD_VERSION=3.0: tests/flashcard-card.js then makes every card of the run a 3.0
 * card (where a test names no version), and the suite must pass as it does for 2.3. A suite whose behaviour 3.0 does not have, or
 * whose checks are of 2.3's own bytes, is in NOT_RUN with the reason. A failure prints its FAIL lines, every THREW line (with the
 * lines after it) and the suite's last 8 lines, so it always says why. */
const { spawn } = require('child_process');
const path = require('path');

const RUN = [
  'flashcard-claims', 'flashcard-claims-mint', 'flashcard-counts', 'flashcard-clock', 'flashcard-header-floor', 'flashcard-nopin', 'flashcard-pin-tap', 'flashcard-reset',
  'card-spent-on-card', 'card-notice', 'flashcard-change', 'flashcard-change-tap', 'flashcard-owed', 'flashcard-setup', 'flashcard-holder',
  'card-delivery', 'card-dropoff', 'card-dropoff-away', 'card-delivery-ui', 'card-delivery-flood',
  'card-dropoff-unanswered', 'card-delivery-stranger', 'card-mailbox-rules', 'card-dropoff-bounds', 'card-dropoff-redteam', 'card-log-lines', 'card-setup',
  'flashcard-mend', 'flashcard-owner-vectors', 'flashcard-keys', 'flashcard-teach', 'flashcard-setup-teach', 'flashcard-change-moved',
  'flashcard-visit-claim', 'flashcard-owner-c-sealed', 'flashcard-rate-agreed', 'flashcard-rate-ten', 'flashcard-change-tap-loads', 'flashcard-change-tail', 'flashcard-change-eight', 'flashcard-pin-before-change',
  'flashcard-cert', 'flashcard-money', 'flashcard-sigall', 'flashcard-stale-lift', 'flashcard-gate', 'flashcard-takeback',
  'flashcard-screens', 'card-headers', 'card-spin', 'card-cancel', 'flashcard-send', 'flashcard-onchain', 'flashcard-usd-receive',
  'flashcard-long-ids', 'flashcard-switch', 'flashcard-transfer', 'flashcard-claim-money', 'flashcard-cross-mint-pay',
  'flashcard-cross-mint-load', 'flashcard-fewer', 'flashcard-refill', 'flashcard-release', 'flashcard-proofs', 'flashcard-proof-later', 'flashcard-own-loads',
  'flashcard-offline', 'flashcard-offline-tail', 'flashcard-offline-ui', 'flashcard-usd', 'flashcard-usd-ui', 'flashcard-units', 'flashcard-tap-time',
  'card-end-marks', 'card-loads-spent', 'till-caps', 'till-wallet', 'till-ui', 'till-tips', 'flashcard-cashier', 'hostile-mint',
  'flashcard-kill', 'flashcard-giveup-unlisted', 'flashcard-planted-rows', 'flashcard-planted-split', 'flashcard-planted-reset',
  'card-dropoff-ended', 'flashcard-change-c-kept', 'flashcard-takeback-dust', 'flashcard-topup-fill', 'flashcard-withdraw-recovery',
];
const NOT_RUN = {
  'flashcard-model': 'replays the 2.3 recording byte for byte; 3.0 has its own replay (flashcard-model-30)',
  'flashcard-select': 'stand-in answers, no card model: check-all runs it on its own (the name, versions and labels hold for 3.1)',
  'flashcard-read23': 'reads 2.3 bytes written by hand; the 3.0 layouts are read in flashcard-vectors-30',
  'flashcard-vectors': 'the 2.3 vectors; the 3.0 ones are flashcard-vectors-30',
  'flashcard-applet': 'runs the 2.3 applet beside the model where a JDK and the card repository are at hand',
  'card-delivery-off': 'holds a read to what Build 27’s own wallet sent, and Build 27 reads no 3.x card (check-all runs it on 3.1 with that comparison left out)',
};

/* flashcard-31-runs.js runs this same list with VERSION='3.1' */
const VERSION = process.env.FOXY_RUNS_VERSION || '3.0';
const only = process.argv.slice(2);
const BEAT_MS = Math.max(1, Number(process.env.FOXY_RUNS_BEAT_S) || 60) * 1000;
/* FOXY_RUNS_PART=k/n (check-all keeping going runs the list as four stages side by side): the k-th of n parts, the suites dealt
 * longest first to the part with least so far, by the seconds each took on a 3.1 card (2026-11-24; any other suite counts 40).
 * The weights only balance the parts: every suite is in exactly one part, which is checked here before anything runs. */
const SECS = { 'hostile-mint': 811, 'flashcard-sigall': 269, 'flashcard-units': 229, 'flashcard-offline': 198, 'flashcard-screens': 177,
  'card-spent-on-card': 134, 'flashcard-kill': 130, 'till-ui': 112, 'flashcard-claims': 112, 'flashcard-proofs': 102,
  'flashcard-planted-rows': 170, 'flashcard-planted-split': 300, 'flashcard-cashier': 138 };
function parts(n) {
  const load = Array(n).fill(0), out = Array.from({ length: n }, () => []);
  RUN.map((name, i) => ({ name, i, s: SECS[name] || 40 })).sort((x, y) => y.s - x.s || x.i - y.i).forEach((x) => {
    const k = load.indexOf(Math.min(...load));
    load[k] += x.s;
    out[k].push(x);
  });
  return out.map((p) => p.sort((x, y) => x.i - y.i).map((x) => x.name));
}
/* the list and its parts, for tools/affected-suites.js (each suite's file maps to the check-all stage, the part, that runs it) */
module.exports = { RUN, NOT_RUN, parts, runSuite };
// run when started, or by flashcard-31-runs.js (which requires this file to run it); never when only read for the list
if (require.main === module || (require.main && /flashcard-3\d-runs\.js$/.test(require.main.filename))) main().catch((e) => { console.log('THREW ' + (e && e.stack || e)); process.exit(1); });

/* One suite, run beside this process (not spawnSync): while it runs, a line every `beatMs` (FOXY_RUNS_BEAT_S, default 60 s) says it
 * is still at work, so check-all's silence watch (FOXY_STAGE_SILENT, 900 s) never takes a long suite for hung: hostile-mint alone
 * takes 822-851 s on a 3.1 card, and went over under check-all's load (re-review round 4). Ends with its exit, signal and output. */
function runSuite(file, env, beatMs, say) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const out = [], err = [];
    const child = spawn(process.execPath, [file], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', (d) => out.push(d));
    child.stderr.on('data', (d) => err.push(d));
    const beat = setInterval(() => say('      ... ' + path.basename(file, '.js') + ' still running (' + Math.round((Date.now() - t0) / 1000) + ' s)'), beatMs);
    const done = (status, signal) => {
      clearInterval(beat);
      resolve({ status, signal, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8') });
    };
    child.on('error', (e) => { err.push(Buffer.from(String(e && e.stack || e))); done(null, null); });
    child.on('close', (code, signal) => done(code, signal));
  });
}

async function main() {
  const PART = /^(\d+)\/(\d+)$/.exec(process.env.FOXY_RUNS_PART || '');
  if (process.env.FOXY_RUNS_PART && !(PART && +PART[1] >= 1 && +PART[1] <= +PART[2])) { console.log('FAIL FOXY_RUNS_PART must be k/n, 1 <= k <= n: ' + process.env.FOXY_RUNS_PART); process.exit(2); }
  let list = only.length ? RUN.filter((n) => only.indexOf(n) >= 0) : RUN;
  if (PART) {
    const all = parts(+PART[2]);
    const dealt = [].concat(...all);
    if (dealt.length !== RUN.length || new Set(dealt).size !== RUN.length) { console.log('FAIL the parts do not hold every suite once'); process.exit(2); }
    list = list.filter((n) => all[+PART[1] - 1].includes(n));
  }
  let bad = 0;
  const began = Date.now();
  for (const name of list) {
    /* said as each suite starts, and every minute while it runs (`runSuite`): a suite's own lines are printed only when it ends, and
     * the stage's log must grow within check-all's 900 s of silence (FOXY_STAGE_SILENT) */
    console.log('start ' + name);
    const t0 = Date.now();
    const r = await runSuite(path.join(__dirname, name + '.js'), Object.assign({}, process.env, { FOXY_CARD_VERSION: VERSION }), BEAT_MS, (l) => console.log(l));
    const secs = Math.round((Date.now() - t0) / 1000);
    if (r.status === 0) { console.log('ok    ' + name + ' on a ' + VERSION + ' card (' + secs + ' s)'); continue; }
    bad += 1;
    const out = String(r.stdout || '').split('\n');
    const lines = out.filter((l) => /^FAIL|Error|failed/.test(l)).slice(0, 12);
    /* and every THREW line, with the lines after it, and the suite's last 8 lines: a failure always says why, a suite that threw or was
     * cut off with no FAIL line among them */
    const threw = [];
    out.forEach((l, i) => { if (/^THREW/.test(l)) threw.push(...out.slice(i, i + 6)); });
    const tail = out.filter((l) => l.trim() !== '').slice(-8);
    console.log('FAIL  ' + name + ' on a ' + VERSION + ' card (exit ' + r.status + (r.signal ? ', ' + r.signal : '') + ', ' + secs + ' s)\n      ' + lines.join('\n      ')
      + (threw.length ? '\n      THREW:\n      ' + threw.join('\n      ') : '')
      + '\n      last lines:\n      ' + tail.join('\n      ')
      + (r.stderr ? '\n      ' + String(r.stderr).split('\n').slice(-6).join('\n      ') : ''));
  }
  Object.keys(NOT_RUN).forEach((n) => { if (!only.length && (!PART || PART[1] === '1')) console.log('--    ' + n + ': ' + NOT_RUN[n]); });
  const part = PART ? ', part ' + PART[1] + ' of ' + PART[2] : '';
  console.log((bad ? bad + ' of ' + list.length + ' failed' : 'all ' + list.length + ' suites pass on a ' + VERSION + ' card') + part + ' (' + Math.round((Date.now() - began) / 60000) + ' min)');
  process.exit(bad ? 1 : 0);
}
