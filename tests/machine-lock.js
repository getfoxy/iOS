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
 *   6  in use     tests/card-offline-free.js takes the lock before it starts a scenario, and its scenario children too
 *   7  unreadable an empty or unreadable lock is held for 30 s after it was written, then stale (review M2)
 *   8  reused pid a lock whose pid runs again, but not as the node test that took it, is stale (review L6)
 *   9  takeover  a copy taking over a stale lock that moves a lock taken meanwhile puts it back and does not hold; many copies
 *                taking over one stale lock at once: one holds it (review L7)
 *  10  under     a suite's child runs under its parent's lock at once; one started by hand waits like any copy (review M2)
 *
 * Every lock here is in a directory of its own (FOXY_TEST_LOCK_DIR), never the real one in /tmp. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

let failed = 0;
const ok = (good, name, detail) => { console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail)); if (!good) failed += 1; };

const eq2 = (got, want, name) => ok(got === want, name, 'got ' + JSON.stringify(got) + ', wanted ' + JSON.stringify(want));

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
    // an empty lock left long ago (an owner that died between making the file and writing it, before the lock was made whole)
    fs.writeFileSync(L.lockPath('two'), '');
    const old = (Date.now() - L.LOCK_UNREADABLE_MS - 5000) / 1000;
    fs.utimesSync(L.lockPath('two'), old, old);
    const got2 = await L.takeTestLock('two', { pollMs: 50, waitMs: 2000, say: () => {} });
    ok(got2.waited < 500, 'an empty lock file older than its 30 s is taken over too', 'waited ' + got2.waited);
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
    const kid = src.indexOf('if (scenario) (async () => {');
    const kidLock = src.indexOf("takeTestLock('card-offline-free')", kid);
    const kidRun = src.indexOf("if (scenario === 'hedge')", kid);
    ok(kid > 0 && kidLock > kid && kidRun > kidLock, 'and a scenario child takes it too (under its parent\'s, or itself when started by hand)');
  }

  /* ---- 7. unreadable (M2) ---- */
  {
    const f = L.lockPath('seven');
    fs.writeFileSync(f, '');
    const r = await L.takeTestLock('seven', { pollMs: 50, waitMs: 400, say: () => {} }).then(() => 'held', (e) => e.message);
    ok(/still held by another copy/.test(r) && fs.readFileSync(f, 'utf8') === '', 'an empty lock just written is held: never taken in its first 30 s', r);
    fs.writeFileSync(f, '{"pid":');
    const r2 = await L.takeTestLock('seven', { pollMs: 50, waitMs: 400, say: () => {} }).then(() => 'held', (e) => e.message);
    ok(/still held by another copy/.test(r2), 'nor one half written', r2);
    fs.unlinkSync(f);
    // the lock is made whole: a reader never sees it empty while three copies take it in turn (watched as they go)
    const log = path.join(dir, 'seven.log');
    let empty = 0, reads = 0, watching = true;
    const watch = (async () => { while (watching) { try { const t = fs.readFileSync(f, 'utf8'); reads += 1; if (!t) empty += 1; } catch (e) {} await new Promise((r) => setImmediate(r)); } })();
    const kids = [0, 1, 2].map(() => holderChild('seven', 100, log));
    await Promise.all(kids.map(ended));
    watching = false; await watch;
    ok(reads > 0 && empty === 0, 'a lock is never seen empty or half made while copies take it', reads + ' reads, ' + empty + ' empty');
  }

  /* ---- 8. reused pid (L6) ---- */
  {
    const f = L.lockPath('eight');
    // a running process that is no node test (sleep): its pid on a lock is no holder
    const sleeper = spawn('sleep', ['30'], { stdio: 'ignore' });
    fs.writeFileSync(f, JSON.stringify({ pid: sleeper.pid, at: Date.now() }));
    ok(L.holder('eight') === null, 'a lock naming a running pid that is not a node test has no holder');
    const got = await L.takeTestLock('eight', { pollMs: 50, waitMs: 2000, say: () => {} });
    ok(got.waited < 500, 'and is taken over at once, not waited on for 3 hours', 'waited ' + got.waited);
    got.release();
    sleeper.kill('SIGKILL');
    // a node test running with that pid, but started after the lock was taken (another start time): stale
    const ch = holderChild('eight-other', 3000);
    await heldBy(ch);
    fs.writeFileSync(f, JSON.stringify({ pid: ch.pid, at: Date.now(), st: 'Mon Jan  1 00:00:00 2001'.replace(/\s+/g, ' ') }));
    ok(L.holder('eight') === null, 'a lock whose pid now runs a process started at another time has no holder');
    fs.writeFileSync(f, JSON.stringify({ pid: ch.pid, at: Date.now() }));
    ok(!!L.holder('eight') && L.holder('eight').pid === ch.pid, 'while that same node test, as it is, holds it');
    fs.unlinkSync(f);
    ch.kill('SIGKILL');
    await ended(ch);
  }

  /* ---- 9. takeover (L7) ---- */
  {
    const f = L.lockPath('nine');
    const dead = Number(spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }).stdout);
    // another copy takes the stale lock over between this copy's look and its move: this copy must not take it from it
    const other = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)', MOD], { stdio: 'ignore' });
    await new Promise((r) => setTimeout(r, 200));
    const theirs = JSON.stringify({ pid: other.pid, at: Date.now() });
    fs.writeFileSync(f, JSON.stringify({ pid: dead, at: Date.now() - 3600000 }));
    const realRename = fs.renameSync;
    let swapped = false;
    fs.renameSync = function (a, b) {
      if (!swapped && a === f) { swapped = true; fs.unlinkSync(f); fs.writeFileSync(f, theirs); }
      return realRename.apply(fs, arguments);
    };
    let took;
    try { took = typeof L._tryTake === 'function' ? L._tryTake(f) : 'no _tryTake'; } finally { fs.renameSync = realRename; }
    ok(took === false && fs.readFileSync(f, 'utf8') === theirs, 'a copy whose takeover moved a lock taken meanwhile puts it back, and does not hold it',
      JSON.stringify({ took, now: fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null }));
    other.kill('SIGKILL');
    await ended(other);
    // eight copies at once on one stale lock, each one try at the same moment, five rounds: one holds it each round
    const rounds = [];
    for (let round = 0; round < 5; round++) {
      fs.writeFileSync(f, JSON.stringify({ pid: dead, at: Date.now() - 3600000 }));
      const at = Date.now() + 600;
      const kids = Array.from({ length: 8 }, () => spawn(process.execPath, ['-e', `
        const L = require(${JSON.stringify(MOD)});
        const go = () => { if (Date.now() < ${at}) return setImmediate(go); process.stdout.write(L._tryTake(${JSON.stringify(f)}) ? 'won' : 'lost'); setTimeout(() => {}, 300); };
        go();`], { env: Object.assign({}, process.env, { FOXY_TEST_LOCK_DIR: dir }), stdio: ['ignore', 'pipe', 'inherit'] }));
      const said = await Promise.all(kids.map((k) => new Promise((r) => { let b = ''; k.stdout.on('data', (d) => { b += d; }); k.on('exit', () => r(b)); })));
      rounds.push(said.filter((x) => x === 'won').length);
      try { fs.unlinkSync(f); } catch (e) {}
    }
    ok(rounds.every((n) => n === 1), 'eight copies taking over one stale lock at once: exactly one holds it, every round', JSON.stringify(rounds));
  }

  /* ---- 10. under (M2) ---- */
  {
    const ch = holderChild('ten', 3000);
    await heldBy(ch);
    const kid = (under) => spawnSync(process.execPath, ['-e', `
      require(${JSON.stringify(MOD)}).takeTestLock('ten', { pollMs: 50, waitMs: 500, say: () => {} })
        .then((r) => process.stdout.write(r.under ? 'under ' + r.under : 'own'), (e) => process.stdout.write('refused'));`],
      { encoding: 'utf8', env: Object.assign({}, process.env, { FOXY_TEST_LOCK_DIR: dir }, under ? { FOXY_TEST_LOCK_UNDER: under } : {}) }).stdout;
    eq2(kid('ten:' + ch.pid), 'under ' + ch.pid, 'a child naming its parent, which holds the lock, runs under it at once');
    eq2(kid(''), 'refused', 'a child started by hand while another copy holds it waits for it (here, past its cap: refused)');
    eq2(kid('ten:' + process.pid), 'refused', 'and naming a parent that does not hold it is no way past');
    ch.kill('SIGKILL');
    await ended(ch);
    // the holder hands its name on to its own children
    const got = await L.takeTestLock('ten', { pollMs: 50, waitMs: 2000, say: () => {} });
    ok(String(process.env.FOXY_TEST_LOCK_UNDER || '').split(',').includes('ten:' + process.pid), 'the holder names itself for its children', process.env.FOXY_TEST_LOCK_UNDER);
    eq2(kid(process.env.FOXY_TEST_LOCK_UNDER), 'under ' + process.pid, 'and its child goes on under it');
    got.release();
  }

  fs.rmSync(dir, { recursive: true, force: true });
  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
