'use strict';
/* test-lock.js — a machine-wide lock for a suite that cannot run twice at once (Build 33, leftovers item 5).
 *
 *     const { takeTestLock } = require('./test-lock');
 *     await takeTestLock('card-offline-free');      // waits while another copy holds it; let go when this process ends
 *
 * Two copies of tests/card-offline-free.js at once (two builders, or check-all and affected-suites in two worktrees) each
 * start children of six gigabytes of heap: the Mac swapped, and both stalled until the full check called them hung. Now a
 * second copy waits for the first to end instead.
 *
 * The lock is a file, `foxy-test-<name>.lock`, in the system's temp dir (`/tmp`, the same for every worktree, session and
 * TMPDIR; FOXY_TEST_LOCK_DIR names another, for the lock's own suite), made with O_EXCL and holding the owner's pid and
 * when it began. A lock whose pid is no longer running (a copy killed, a Mac restarted) is stale and taken over. While it
 * waits, a copy prints one line a minute naming the holder, so a runner that calls a silent stage hung (check-all's
 * FOXY_STAGE_SILENT) sees it at work. `FOXY_TEST_LOCK_WAIT_MS` caps the wait (default 3 hours; past it the suite fails
 * rather than run beside the other copy). */
const fs = require('fs');
const os = require('os');
const path = require('path');

const lockDir = () => process.env.FOXY_TEST_LOCK_DIR || (process.platform === 'win32' ? os.tmpdir() : '/tmp');
const lockPath = (name) => path.join(lockDir(), 'foxy-test-' + String(name).replace(/[^a-z0-9-]/gi, '_') + '.lock');

// whether a pid is a process that is running now (EPERM: running, and someone else's)
function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e && e.code === 'EPERM'; }
}

/// Who holds the lock now: { pid, at } of a running holder, or null (none, or a stale one).
function holder(name) {
  let raw = '';
  try { raw = fs.readFileSync(lockPath(name), 'utf8'); } catch (e) { return null; }
  let h = null;
  try { h = JSON.parse(raw); } catch (e) { h = null; }
  const pid = h && Number(h.pid);
  return alive(pid) ? { pid, at: Number(h.at) || 0 } : null;
}

// one try: true when this process holds the lock after it
function tryTake(file) {
  try {
    const fd = fs.openSync(file, 'wx');
    fs.writeSync(fd, JSON.stringify({ pid: process.pid, at: Date.now() }));
    fs.closeSync(fd);
    return true;
  } catch (e) {
    if (!e || e.code !== 'EEXIST') throw e;
  }
  let h = null;
  try { h = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { h = null; }
  const pid = h && Number(h.pid);
  if (pid === process.pid) return true;
  if (alive(pid)) return false;
  // stale (its owner is gone), or half written by an owner that died between open and write: taken over. The rename puts
  // this process's own file in its place in one step, so two copies taking over at once cannot both win: each reads back.
  const mine = file + '.' + process.pid;
  fs.writeFileSync(mine, JSON.stringify({ pid: process.pid, at: Date.now(), over: pid || null }));
  // (a lock written meanwhile by a live copy is not taken from it)
  let now = null;
  try { now = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { now = null; }
  if (now && Number(now.pid) !== pid && alive(Number(now.pid))) { try { fs.unlinkSync(mine); } catch (e) {} return false; }
  fs.renameSync(mine, file);
  let back = null;
  try { back = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { back = null; }
  return !!back && Number(back.pid) === process.pid;
}

/* Takes the lock, waiting while a running copy holds it. Resolves { waited } (ms) once held; let go when this process
 * exits, however it exits (`release` lets it go sooner). Rejects past the wait's cap. */
function takeTestLock(name, opts) {
  const o = opts || {};
  const file = lockPath(name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const most = Number(o.waitMs || process.env.FOXY_TEST_LOCK_WAIT_MS) || 3 * 3600 * 1000;
  const every = Number(o.pollMs) || 2000;
  const say = o.say || ((l) => process.stdout.write(l + '\n'));
  const began = Date.now();
  let lastSaid = 0;
  return new Promise((resolve, reject) => {
    const attempt = () => {
      let got = false;
      try { got = tryTake(file); } catch (e) { reject(e); return; }
      if (got) {
        const release = () => {
          try { const h = JSON.parse(fs.readFileSync(file, 'utf8')); if (Number(h.pid) === process.pid) fs.unlinkSync(file); } catch (e) {}
        };
        process.once('exit', release);
        resolve({ waited: Date.now() - began, release, file });
        return;
      }
      const waited = Date.now() - began;
      if (waited >= most) { reject(new Error(name + ' is still held by another copy after ' + Math.round(waited / 60000) + ' min: not run beside it')); return; }
      if (!lastSaid || Date.now() - lastSaid >= 60000) {
        lastSaid = Date.now();
        const h = holder(name);
        say('..    ' + name + ' waits: another copy (pid ' + (h ? h.pid : '?') + ') is running, and two at once stall the Mac');
      }
      setTimeout(attempt, every);
    };
    attempt();
  });
}

/// Every lock held now by a running copy: [{ name, pid, at }] (tools/affected-suites.js says so before it runs).
function heldLocks() {
  let names = [];
  try { names = fs.readdirSync(lockDir()).filter((f) => /^foxy-test-.+\.lock$/.test(f)); } catch (e) { return []; }
  return names.map((f) => f.slice('foxy-test-'.length, -'.lock'.length)).map((name) => Object.assign({ name }, holder(name) || {}))
    .filter((h) => h.pid);
}

module.exports = { takeTestLock, holder, lockPath, heldLocks };
