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
 * TMPDIR; FOXY_TEST_LOCK_DIR names another, for the lock's own suite), holding the owner's pid, its start time and when it
 * began. While it waits, a copy prints one line a minute naming the holder, so a runner that calls a silent stage hung
 * (check-all's FOXY_STAGE_SILENT) sees it at work. `FOXY_TEST_LOCK_WAIT_MS` caps the wait (default 3 hours; past it the
 * suite fails rather than run beside the other copy).
 *
 * How it is taken (leftovers fix round, review M2, L6, L7):
 *   - made whole in one step: the content is written to a file of this process's own, which is then hard-linked to the
 *     lock's name. link() fails with EEXIST when the name is taken, so two copies cannot both make it, and nobody ever
 *     reads a lock half written;
 *   - a lock that is empty or cannot be read (made by hand, or a disk fault) counts as held for LOCK_UNREADABLE_MS after
 *     it was last written, and is stale only after that;
 *   - a lock is stale when its pid is not running, or is running but is not the process that took it: another start time
 *     (`ps -o lstart=`, the pid used again), or not a node process running a test (`ps -o command=`);
 *   - a stale lock is taken over by renaming it to a name of this process's own and comparing what was moved with what was
 *     judged stale: only one copy's rename moves it, and a copy that moved something else (a lock taken meanwhile) puts it
 *     back and does not hold;
 *   - a suite's own children (card-offline-free's scenarios) run under their parent's lock: the parent names itself in
 *     FOXY_TEST_LOCK_UNDER, and a child whose parent holds the lock goes on at once. A child started by hand, with no parent
 *     holding it, takes the lock itself, so it waits for a full run going elsewhere. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const LOCK_UNREADABLE_MS = 30000;
const lockDir = () => process.env.FOXY_TEST_LOCK_DIR || (process.platform === 'win32' ? os.tmpdir() : '/tmp');
const safeName = (name) => String(name).replace(/[^a-z0-9-]/gi, '_');
const lockPath = (name) => path.join(lockDir(), 'foxy-test-' + safeName(name) + '.lock');

// what `ps` says of a pid: { cmd, start } (empty strings for a pid not running), or null when ps itself could not be run
function psOf(pid) {
  if (process.platform === 'win32') return null;
  try {
    const r = spawnSync('ps', ['-o', 'lstart=,command=', '-p', String(pid)], { encoding: 'utf8', timeout: 5000 });
    if (r.error || (r.status !== 0 && r.status !== 1)) return null;
    const line = String(r.stdout || '').split('\n').filter(Boolean)[0] || '';
    // lstart is five fields: "Thu Dec 10 12:04:04 2026"
    const m = line.trim().match(/^(\S+\s+\S+\s+\d+\s+[\d:]+\s+\d+)\s+(.*)$/);
    return m ? { start: m[1].replace(/\s+/g, ' '), cmd: m[2] } : { start: '', cmd: '' };
  } catch (e) { return null; }
}

// whether a pid is a process that is running now (EPERM: running, and someone else's)
function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e && e.code === 'EPERM'; }
}

/* Whether a lock's content names a live holder: its pid running, with the start time it took the lock with, as a node
 * process running a test. Where ps cannot be asked, a running pid is trusted (the safe side: wait rather than run beside). */
function liveHolder(h) {
  const pid = h && Number(h.pid);
  if (!alive(pid)) return false;
  const ps = psOf(pid);
  if (!ps) return true;
  if (!ps.cmd) return false;
  if (h.st && ps.start && h.st !== ps.start) return false;
  return /node/i.test(ps.cmd) && /tests[\/\\]/.test(ps.cmd);
}

// the lock as it is now: { raw, h (parsed or null), mtime } or null when there is none
function readLock(file) {
  let raw;
  let mtime = 0;
  try { raw = fs.readFileSync(file, 'utf8'); mtime = fs.statSync(file).mtimeMs; } catch (e) {
    if (e && e.code === 'ENOENT') return null;
    // there, but unreadable: held until it is old
    return { raw: null, h: null, mtime: Date.now() };
  }
  let h = null;
  try { h = JSON.parse(raw); } catch (e) { h = null; }
  return { raw, h: h && typeof h === 'object' ? h : null, mtime };
}

// whether what was read counts as held now
function heldNow(l) {
  if (!l) return false;
  if (!l.h || !Number(l.h.pid)) return Date.now() - l.mtime < LOCK_UNREADABLE_MS;
  return liveHolder(l.h);
}

/// Who holds the lock now: { pid, at } of a live holder, or null (none, or a stale one).
function holder(name) {
  const l = readLock(lockPath(name));
  if (!l || !l.h || !heldNow(l)) return null;
  return { pid: Number(l.h.pid), at: Number(l.h.at) || 0 };
}

let myStart = null;
const selfStart = () => {
  if (myStart === null) { const ps = psOf(process.pid); myStart = (ps && ps.start) || ''; }
  return myStart;
};

// this process's own content, in a file of its own beside the lock
function ownFile(file) {
  const mine = file + '.' + process.pid + '.' + Math.random().toString(36).slice(2, 8);
  fs.writeFileSync(mine, JSON.stringify({ pid: process.pid, at: Date.now(), st: selfStart() }));
  return mine;
}

// one try: true when this process holds the lock after it
function tryTake(file) {
  const mine = ownFile(file);
  try {
    try { fs.linkSync(mine, file); return true; } catch (e) { if (!e || e.code !== 'EEXIST') throw e; }
    const l = readLock(file);
    if (!l) return false;                       // gone meanwhile: the next try links it
    if (l.h && Number(l.h.pid) === process.pid) return true;
    if (heldNow(l)) return false;
    /* Stale (L7). One copy at a time takes a stale lock over: it first makes `<lock>.takeover` the same whole way (a copy
     * that finds it made goes on waiting), looks again, and only then moves the lock aside to a name of its own and compares
     * what it moved with what it judged stale. Nobody else moves a lock, so a live one is never moved from under its holder;
     * and if what was moved is not what was judged (the compare), it is put back and not held. */
    const over = file + '.takeover';
    if (!takeOverTurn(over, mine)) return false;
    try {
      const again = readLock(file);
      if (!again) return false;
      if (again.raw !== l.raw || heldNow(again)) return false;
      const grave = file + '.stale.' + process.pid;
      try { fs.renameSync(file, grave); } catch (e) { if (e && e.code === 'ENOENT') return false; throw e; }
      let moved = null;
      try { moved = fs.readFileSync(grave, 'utf8'); } catch (e) { moved = null; }
      if (moved !== l.raw) {
        // not what was judged stale: put back, and not held
        try { fs.linkSync(grave, file); } catch (e) { /* taken by a link meanwhile: that copy holds it */ }
        try { fs.unlinkSync(grave); } catch (e) {}
        return false;
      }
      try { fs.unlinkSync(grave); } catch (e) {}
      // (a copy whose first link landed in the moment the name was free holds it instead: one holder either way)
      try { fs.linkSync(mine, file); return true; } catch (e) { if (e && e.code === 'EEXIST') return false; throw e; }
    } finally {
      try { const t = fs.readFileSync(over, 'utf8'); if (t === fs.readFileSync(mine, 'utf8')) fs.unlinkSync(over); } catch (e) {}
    }
  } finally {
    try { fs.unlinkSync(mine); } catch (e) {}
  }
}

/* This copy's turn to take a stale lock over: `over` made from this copy's own file (link: one copy at a time). A turn left by a
 * copy that died in it (its pid not running) is moved aside, compared, and taken. */
function takeOverTurn(over, mine) {
  try { fs.linkSync(mine, over); return true; } catch (e) { if (!e || e.code !== 'EEXIST') throw e; }
  const t = readLock(over);
  if (!t || !t.h || alive(Number(t.h.pid)) || Date.now() - t.mtime < 2000) return false;
  const grave = over + '.' + process.pid;
  try { fs.renameSync(over, grave); } catch (e) { return false; }
  let moved = null;
  try { moved = fs.readFileSync(grave, 'utf8'); } catch (e) { moved = null; }
  if (moved !== t.raw) { try { fs.linkSync(grave, over); } catch (e) {} try { fs.unlinkSync(grave); } catch (e) {} return false; }
  try { fs.unlinkSync(grave); } catch (e) {}
  try { fs.linkSync(mine, over); return true; } catch (e) { return false; }
}

// the env value a holder hands its children: they run under its lock
const underValue = (name) => safeName(name) + ':' + process.pid;

/* Takes the lock, waiting while a live copy holds it. Resolves { waited } (ms) once held; let go when this process exits,
 * however it exits (`release` lets it go sooner). Rejects past the wait's cap. A child of the holder (FOXY_TEST_LOCK_UNDER
 * naming it) resolves at once with { under: its pid }. After it is taken, FOXY_TEST_LOCK_UNDER is set for this process's
 * own children. */
function takeTestLock(name, opts) {
  const o = opts || {};
  const file = lockPath(name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const most = Number(o.waitMs || process.env.FOXY_TEST_LOCK_WAIT_MS) || 3 * 3600 * 1000;
  const every = Number(o.pollMs) || 2000;
  const say = o.say || ((l) => process.stdout.write(l + '\n'));
  const began = Date.now();
  // under a parent that holds it
  const under = String(process.env.FOXY_TEST_LOCK_UNDER || '').split(',').map((x) => x.split(':'))
    .filter((x) => x[0] === safeName(name)).map((x) => Number(x[1]))[0];
  if (under && under !== process.pid) {
    const l = readLock(file);
    if (l && l.h && Number(l.h.pid) === under && heldNow(l)) return Promise.resolve({ waited: 0, under, release: () => {}, file });
  }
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
        const others = String(process.env.FOXY_TEST_LOCK_UNDER || '').split(',').filter((x) => x && x.split(':')[0] !== safeName(name));
        process.env.FOXY_TEST_LOCK_UNDER = others.concat([underValue(name)]).join(',');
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

/// Every lock held now by a live copy: [{ name, pid, at }] (tools/affected-suites.js says so before it runs).
function heldLocks() {
  let names = [];
  try { names = fs.readdirSync(lockDir()).filter((f) => /^foxy-test-.+\.lock$/.test(f)); } catch (e) { return []; }
  return names.map((f) => f.slice('foxy-test-'.length, -'.lock'.length)).map((name) => Object.assign({ name }, holder(name) || {}))
    .filter((h) => h.pid);
}

module.exports = { takeTestLock, holder, lockPath, heldLocks, LOCK_UNREADABLE_MS, _liveHolder: liveHolder, _tryTake: tryTake };
