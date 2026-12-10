'use strict';
/* machine-lock.js — the machine-wide lock of a suite that cannot run twice at once (tests/test-lock.js; Build 33, leftovers
 * item 5).
 *
 *     node tests/machine-lock.js
 *
 *   1  wait       a second copy waits while the first holds the lock, and goes once it has ended
 *   2  stale      a lock left by a process that is no longer running is taken over at once
 *   3  let go     the lock file is gone once its holder exits
 *   4  cap        a wait past its cap fails, never runs beside the holder
 *   5  serial     three copies started together each run alone: no two hold it at once
 *   6  in use     tests/card-offline-free.js takes the lock before it starts a scenario
 *
 * Every lock here is in a directory of its own (FOXY_TEST_LOCK_DIR), never the real one in /tmp. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

let failed = 0;
const ok = (good, name, detail) => { console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail)); if (!good) failed += 1; };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'machine-lock-'));
process.env.FOXY_TEST_LOCK_DIR = dir;
const L = require('./test-lock');
const MOD = path.join(__dirname, 'test-lock.js');

// a child that takes the lock `name`, writes "<pid> start <ms>" and "<pid> end <ms>" to `log`, holds it `holdMs`, and exits
const holderChild = (name, holdMs, log) => spawn(process.execPath, ['-e', `
  const fs = require('fs');
  require(${JSON.stringify(MOD)}).takeTestLock(${JSON.stringify(name)}, { pollMs: 50, say: () => {} }).then(() => {
    ${log ? `fs.appendFileSync(${JSON.stringify(log)}, process.pid + ' start ' + Date.now() + '\\n');` : ''}
    process.stdout.write('held\\n');
    setTimeout(() => { ${log ? `fs.appendFileSync(${JSON.stringify(log)}, process.pid + ' end ' + Date.now() + '\\n');` : ''} process.exit(0); }, ${holdMs});
  });`], { env: Object.assign({}, process.env, { FOXY_TEST_LOCK_DIR: dir }), stdio: ['ignore', 'pipe', 'inherit'] });
const heldBy = (ch) => new Promise((resolve) => { ch.stdout.on('data', (d) => { if (/held/.test(String(d))) resolve(); }); });
const ended = (ch) => new Promise((resolve) => { if (ch.exitCode !== null) resolve(); else ch.on('exit', () => resolve()); });

(async () => {
  /* ---- 1. wait ---- */
  {
    const ch = holderChild('one', 1500);
    await heldBy(ch);
    const h = L.holder('one');
    ok(!!h && h.pid === ch.pid, 'the lock names its holder\'s pid', JSON.stringify(h));
    ok(L.heldLocks().some((x) => x.name === 'one' && x.pid === ch.pid), 'and it is listed among the locks held (what affected-suites says before a run)');
    const said = [];
    const t0 = Date.now();
    const got = await L.takeTestLock('one', { pollMs: 50, say: (l) => said.push(l) });
    await ended(ch);
    ok(got.waited >= 1000, 'a second copy waits while the first holds it, and goes once it has ended', 'waited ' + got.waited + ' ms');
    ok(said.length >= 1 && /one waits: another copy \(pid \d+\)/.test(said[0]), 'and says it is waiting, naming the holder', JSON.stringify(said));
    ok(Date.now() - t0 < 5000, 'it goes within moments of the first ending');
    got.release();
  }

  /* ---- 2. stale ---- */
  {
    const dead = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' });
    const pid = Number(dead.stdout);
    fs.writeFileSync(L.lockPath('two'), JSON.stringify({ pid, at: Date.now() - 3600000 }));
    ok(L.holder('two') === null, 'a lock whose pid is not running has no holder');
    const got = await L.takeTestLock('two', { pollMs: 50, waitMs: 2000, say: () => {} });
    ok(got.waited < 500 && JSON.parse(fs.readFileSync(L.lockPath('two'), 'utf8')).pid === process.pid,
      'a stale lock (its owner gone) is taken over at once', 'waited ' + got.waited);
    got.release();
    // half written: an owner that died between making the file and writing it
    fs.writeFileSync(L.lockPath('two'), '');
    const got2 = await L.takeTestLock('two', { pollMs: 50, waitMs: 2000, say: () => {} });
    ok(got2.waited < 500, 'an empty lock file is taken over too', 'waited ' + got2.waited);
    got2.release();
    ok(!fs.existsSync(L.lockPath('two')), 'release lets it go');
  }

  /* ---- 3. let go ---- */
  {
    const ch = holderChild('three', 10);
    await heldBy(ch);
    await ended(ch);
    ok(!fs.existsSync(L.lockPath('three')), 'the lock file is gone once its holder exits');
  }

  /* ---- 4. cap ---- */
  {
    const ch = holderChild('four', 3000);
    await heldBy(ch);
    const r = await L.takeTestLock('four', { pollMs: 50, waitMs: 400, say: () => {} }).then(() => 'held', (e) => e.message);
    ok(/still held by another copy/.test(r) && L.holder('four') && L.holder('four').pid === ch.pid, 'a wait past its cap fails, and the holder keeps it', r);
    ch.kill('SIGKILL');
    await ended(ch);
    // killed: no exit handler ran, so its file stays, and is stale
    ok(fs.existsSync(L.lockPath('four')) && L.holder('four') === null, 'a holder killed outright leaves a stale lock, with no holder');
    const got = await L.takeTestLock('four', { pollMs: 50, waitMs: 2000, say: () => {} });
    ok(got.waited < 500, 'which the next copy takes over at once', 'waited ' + got.waited);
    got.release();
  }

  /* ---- 5. serial ---- */
  {
    const log = path.join(dir, 'serial.log');
    const kids = [0, 1, 2].map(() => holderChild('five', 300, log));
    await Promise.all(kids.map(ended));
    const lines = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => l.split(' '));
    const spans = {};
    for (const [pid, what, t] of lines) { spans[pid] = spans[pid] || {}; spans[pid][what] = Number(t); }
    const list = Object.values(spans).sort((a, b) => a.start - b.start);
    let overlap = false;
    for (let i = 1; i < list.length; i++) if (list[i].start < list[i - 1].end) overlap = true;
    ok(list.length === 3 && list.every((s) => s.start && s.end) && !overlap, 'three copies started together each held it alone, one after another',
      JSON.stringify(list));
  }

  /* ---- 6. in use ---- */
  {
    const src = fs.readFileSync(path.join(__dirname, 'card-offline-free.js'), 'utf8');
    const main = src.indexOf('if (!scenario)');
    const lock = src.indexOf("takeTestLock('card-offline-free')");
    const first = src.indexOf('await runChild(', main);
    ok(main > 0 && lock > main && first > lock, 'card-offline-free takes the machine-wide lock before it starts a scenario');
  }

  fs.rmSync(dir, { recursive: true, force: true });
  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
