'use strict';
/* pile-merge-store-full.js — a pile merge with the store full, or slow to commit, at every step of it.
 *
 *     node tests/pile-merge-store-full.js
 *     FOXY_STORE_MODE=2 node tests/pile-merge-store-full.js
 *
 * tests/pile-merge.js holds the merge and tests/pile-merge-recovery.js what finishes one cut short. This holds the two
 * together with the store (Web/foxy-store.js and its stand-in, tests/native-store.js): a merge of a pile of 300 pieces
 * or more, with the store refusing each of the merge's writes in turn (from that write on, and that write alone), the
 * store filling while the request is out and making room again before its answer, and the store's commit failing at the
 * record, at the request and at the answer, then landing, or the page killed while it still fails.
 *
 * At every point:
 *   nothing reaches the mint that its record does not name: the record, with its inputs and its output ranges, is in
 *     the store as the request arrives (once the file is the truth, in the file itself, committed);
 *   the balance never reads above what can be spent: never more than the pieces in the pile the mint still calls
 *     unspent, and with what is held never more than there was;
 *   no piece is in two places at once;
 *   with room again and a relaunch from what was on disk, the books add up, nothing is held, the balance is what there
 *     was less the fee if the mint made the merge, the pile is whole or merged, and the fee has one row or none.
 *
 * The mode is the page's store mode (FOXY_STORE_MODE, tests/page-store.js); tools/check-all.sh runs mode 1, what ships.
 */
const { page, MINT } = require('./flashcard-kit');
const { noBooks, booksWrong, nativePhone, PHONE_WORDS } = require('./harness');
const { next, setMode, MODE } = require('./page-store');

let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (good) passed += 1; else failed += 1;
};
const settle = async () => { for (let i = 0; i < 300; i++) await new Promise((r) => setTimeout(r, 0)); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const PILE = 'foxy.cashu.proofs.' + MINT;
const SWAPS = 'foxy.cashu.swaps';
const parse = (raw, d) => { try { const v = JSON.parse(raw); return v == null ? d : v; } catch (e) { return d; } };
const get = (c, k, d) => parse(c.storage.getItem(k), d);
const pile = (c) => get(c, PILE, []);
const swaps = (c) => get(c, SWAPS, []);
const heldStore = (c) => get(c, 'foxy.cashu.held', {});
const mergeRows = (c) => get(c, 'foxy.cashu.log', []).filter((e) => e && e.memo === 'merge');
const sum = (l) => l.reduce((n, p) => n + (Number(p && p.amount) || 0), 0);
const unspent = (c, l) => l.filter((p) => c.mint.spentSecrets.indexOf(String(p.secret)) < 0);
const snapshot = (c) => {
  const all = {};
  for (let i = 0; i < c.storage.length; i++) { const k = c.storage.key(i); all[k] = c.storage.getItem(k); }
  return all;
};
const native = (c) => (c.window.__foxyNative ? c.window.__foxyNative() : null);
const fileMode = (c) => { const n = native(c); return !!(n && n.mode !== 1); };

/* The page's store refusing writes as WebKit (mode 1) or the page object (modes 2 and 3) refuses one past its wall:
 * `c.refuse(key, n)` says whether the write numbered `n` (counted from the page's first) is refused. Removals are
 * never refused, as neither store refuses them. `c.writes` is every key written, in order. */
function rigged(c) {
  const S = c.window.FoxyStore;
  const set = S.setItem;
  c.writes = [];
  c.refused = [];
  c.refuse = null;
  S.setItem = function (k, v) {
    const name = String(k), n = c.writes.length;
    if (c.refuse && c.refuse(name, n)) {
      c.refused.push(name);
      throw new c.window.DOMException('The quota has been exceeded.', 'QuotaExceededError');
    }
    const r = set.call(S, k, v);
    c.writes.push(name);
    return r;
  };
  return c;
}

/* What the store held as it really is on disk: the WebKit store in mode 1, the committed file in modes 2 and 3. */
function onDisk(c) {
  const n = native(c);
  if (n && n.mode !== 1) return Object.fromEntries(n.file);
  return snapshot(c);
}

/* Every swap the mint is sent, checked against the record on disk as it arrives. */
function recordFirst(c) {
  const real = c.mint.handle;
  c.sent = [];
  c.unrecorded = [];
  c.mint.handle = (m) => {
    if (/\/v1\/swap$/.test(new URL(m.url).pathname)) {
      const body = parse(m.body, {});
      const ins = (body.inputs || []).map((p) => String(p.secret));
      const disk = onDisk(c);
      const recs = parse(disk[SWAPS], []);
      const named = recs.some((r) => r && Array.isArray(r.inputs) && (r.outputs || []).length > 0
        && ins.every((s) => r.inputs.some((p) => p && p.secret === s)));
      c.sent.push(ins);
      if (!named) c.unrecorded.push(ins.length + ' inputs with no record on disk naming them');
    }
    return real(m);
  };
}

/* A page at MINT whose sat pile is 300 pieces or more (claims of 65,535 sats), at a mint with an input fee, so the merge
 * writes a fee row. `stand`: options for the store's stand-in (a stall or a kill at a batch whose number is set as the
 * case goes: `stallAt`, `killAt`). */
async function piled(stand) {
  if (stand) next(stand);
  const c = page({ feePpk: 100 });
  await c.W.connect(MINT, null, null, { remember: true });
  for (let i = 0; i < 60 && pile(c).length < 305; i++) await c.W.claim((await c.W.invoice(65535, '')).hash);
  c.W._mergeRest();
  rigged(c);
  recordFirst(c);
  c.bal = await c.W.balanceSats();
  c.before = pile(c).length;
  return c;
}

/* The merge run to its end, the stand-in's clock moved on while its commits fail (each retried after 2 s). */
async function drive(c, p) {
  let done = false, out;
  p.then((r) => { done = true; out = r; }, (e) => { done = true; out = { threw: String(e && e.message).slice(0, 80) }; });
  for (let i = 0; i < 400 && !done; i++) {
    await settle();
    const n = native(c);
    if (n && n.stalled && n.stalled()) n.advance(2100);
  }
  return done ? out : { hung: true };
}

/* Nothing counted that cannot be spent, nothing in two places, and nothing sent without its record. */
async function sound(c, what) {
  const shown = await c.W.balanceSats();
  const held = c.W.heldSats();
  const p = pile(c);
  const can = sum(unspent(c, p));
  const seen = {};
  let twice = 0;
  const all = p.concat(...Object.values(heldStore(c)).map((h) => (h && h.proofs) || []));
  all.forEach((x) => { if (x && x.secret) { if (seen[x.secret]) twice += 1; seen[x.secret] = 1; } });
  ok(shown <= can && shown + held <= c.bal && twice === 0,
     what + ': the balance reads no more than can be spent, and no piece is in two places',
     JSON.stringify({ balance: shown, spendable: can, held, was: c.bal, twice }));
  ok(c.unrecorded.length === 0, what + ': nothing reached the mint that its record on disk did not name', c.unrecorded.join('; '));
}

/* Room again, the page killed, and launched again from what was on disk, a minute later (`later`, in seconds: 0 is at
 * once). A record of a swap that never answered and made nothing gives its held pieces back once it is twenty seconds
 * old (`_recoverSwapsOnce`), so a relaunch a minute later is the one whose books can be judged whole. */
const aged = (raw, s) => JSON.stringify(parse(raw, []).map((r) => (r && r.at ? Object.assign({}, r, { at: r.at - s, lastTry: 0 }) : r)));
async function relaunched(c, later, from) {
  c.refuse = null;
  const snap = from || onDisk(c);
  const by = later == null ? 60 : later;
  if (by && snap[SWAPS]) snap[SWAPS] = aged(snap[SWAPS], by);
  const n = native(c);
  if (n && !n.killed) n.kill();
  c.deaf = true;
  c.hang = null;
  noBooks(c, 'killed: its store was taken to a relaunch');
  const phone = nativePhone({ words: PHONE_WORDS });
  phone.counters = c.phone.counters;
  phone.locks = c.phone.locks;
  if (from) setMode(1);
  const b = page({ storage: snap, phone, sharedMint: c.mint });
  if (from) setMode(null);
  b.booksFrom = {};
  recordFirst(b);
  b.bal = c.bal;
  await b.W.connect(MINT, null, null, { remember: true }).catch(() => {});
  for (let i = 0; i < 3; i++) { await b.W.recoverSwaps().catch(() => {}); await settle(); await wait(3100); }
  return b;
}

/* After the relaunch: settled once, whichever way the mint went. `rec`: the merge's record as it was sent (null when
 * nothing was sent). */
async function settledOnce(b, c, rec, what) {
  const made = !!rec && rec.inputs.every((p) => c.mint.spentSecrets.indexOf(String(p.secret)) >= 0);
  const fee = made ? rec.amount - rec.expect : 0;
  const shown = await b.W.balanceSats();
  const rows = mergeRows(b);
  ok(shown === c.bal - fee && b.W.heldSats() === 0 && swaps(b).length === 0,
     what + ': with room and a relaunch the balance is what there was' + (made ? ' less the fee' : '') + ', nothing held, no record left',
     JSON.stringify({ balance: shown, truth: c.bal - fee, held: b.W.heldSats(), records: swaps(b).length, made }));
  ok(made ? pile(b).length < 300 : pile(b).length === c.before,
     what + ': the pile is ' + (made ? 'merged' : 'whole'), pile(b).length + ' pieces, ' + c.before + ' before');
  ok(rows.length === (fee > 0 ? 1 : 0) && (!rows.length || Number(rows[0].feeSats) === fee),
     what + ': the fee has ' + (fee > 0 ? 'one row' : 'no row'), JSON.stringify(rows.map((r) => r.feeSats)));
  ok(unspent(b, pile(b)).length === pile(b).length, what + ': every piece in the pile is unspent at the mint');
  const wrong = booksWrong(b);
  ok(wrong.length === 0, what + ': the books add up', wrong.join('; ').slice(0, 300));
  ok(b.unrecorded.length === 0 && b.sent.length === 0, what + ': the relaunch sent the mint no swap');
}

const recOf = (c) => {
  const live = swaps(c).filter((r) => r && r.kind === 'merge')[0];
  return live || c.recSent || null;
};
function keepRecord(c) {
  // the merge's record as the request left, for the relaunch to judge by
  const real = c.mint.handle;
  c.mint.handle = (m) => {
    if (/\/v1\/swap$/.test(new URL(m.url).pathname) && !c.recSent) {
      c.recSent = parse(onDisk(c)[SWAPS], []).filter((r) => r && r.kind === 'merge')[0] || null;
    }
    return real(m);
  };
}

/* ---- the merge's writes, found once ---------------------------------------------------------------------------- */
async function theWrites() {
  const c = await piled();
  keepRecord(c);
  const from = c.writes.length;
  const r = await drive(c, c.W.mergePile());
  const keys = c.writes.slice(from);
  ok(!!r.merged && r.fee > 0 && keys.indexOf(SWAPS) >= 0 && keys.indexOf(PILE) >= 0,
     'a merge of ' + c.before + ' pieces with nothing refused makes ' + keys.length + ' writes', keys.join(', '));
  ok(!!c.recSent && c.recSent.leaving === true, 'the record on disk as the request reaches the mint says it is leaving',
     JSON.stringify(c.recSent && c.recSent.leaving));
  return keys;
}

/* ---- the store full from one of the merge's writes on, or refusing that write alone ---------------------------- */
async function fullAt(i, key, alone) {
  const c = await piled();
  keepRecord(c);
  let n = 0;
  c.refuse = () => { const at = n++; return alone ? at === i : at >= i; };
  const r = await drive(c, c.W.mergePile());
  const what = 'the store ' + (alone ? 'refusing only' : 'full from') + ' write ' + (i + 1) + ' (' + key.replace(MINT, '<mint>') + ')';
  ok(!r.hung, what + ': the merge answers', JSON.stringify(r).slice(0, 120));
  await sound(c, what);
  // the store still full, the recovery tried: still sound, and the mint asked nothing more
  const sent = c.sent.length;
  await c.W.recoverSwaps().catch(() => {}); await settle();
  await sound(c, what + ', a recovery with the store still full');
  ok(c.sent.length === sent, what + ': no second swap sent', c.sent.length + ' sent');
  const b = await relaunched(c);
  await settledOnce(b, c, c.sent.length ? (recOf(c) || c.recSent) : null, what);
}

/* ---- the store full while the request is out, with room again before its answer --------------------------------- */
async function fullWhileOut() {
  const c = await piled();
  keepRecord(c);
  let full = false;
  c.hang = () => { full = true; setTimeout(() => { full = false; }, 100); return { reach: true, answerAfter: 300 }; };
  c.refuse = () => full;
  const r = await drive(c, c.W.mergePile());
  c.hang = null;
  ok(!!r.merged, 'the store full while the request is out, room again before the answer: the merge is made and filed', JSON.stringify(r).slice(0, 120));
  await sound(c, 'full while out, room before the answer');
  const b = await relaunched(c);
  await settledOnce(b, c, c.recSent, 'full while out, room before the answer');
}

/* ---- the store full from the moment the request is out, the answer heard while it stays full -------------------- */
async function fullBeforeAnswer() {
  const c = await piled();
  keepRecord(c);
  let full = false;
  c.hang = () => { full = true; return { reach: true, answerAfter: 200 }; };
  c.refuse = () => full;
  const r = await drive(c, c.W.mergePile());
  c.hang = null;
  ok(!r.hung, 'the store full from the moment the request is out: the merge answers', JSON.stringify(r).slice(0, 120));
  await sound(c, 'full before the answer');
  const b = await relaunched(c);
  await settledOnce(b, c, c.recSent, 'full before the answer');
}

/* ---- the store's commit failing (stalled) at a batch of the merge's ----------------------------------------------
 * `at`: 'record' (the batch with the record's first write: the request waits behind it), 'request' (the batch with
 * the record's last write before the request), 'answer' (the batch the answer is filed in). `then`: 'land' (the
 * commit lands after three failures) or 'kill' (the page is killed while it still fails). In mode 1 the stall stops
 * only the copy, and the merge goes on as Build 26's. */
async function stalled(at, then) {
  const hold = { n: Infinity, times: then === 'kill' ? 1000 : 3 };
  const c = await piled({ stallAt: hold });
  keepRecord(c);
  const S = c.window.FoxyStore;
  const nextBatch = () => S._state().seq + 1;
  let swapWrites = 0;
  const set = S.setItem;
  S.setItem = function (k, v) {
    if (String(k) === SWAPS && Number.isFinite(hold.n) === false) {
      swapWrites += 1;
      if ((at === 'record' && swapWrites === 1) || (at === 'request' && swapWrites === 2)) hold.n = nextBatch();
    }
    return set.call(S, k, v);
  };
  if (at === 'answer') {
    const real = c.mint.handle;
    c.mint.handle = (m) => { if (/\/v1\/swap$/.test(new URL(m.url).pathname) && !Number.isFinite(hold.n)) hold.n = nextBatch(); return real(m); };
  }
  const what = 'the store stalled at the ' + at + ' batch, then ' + (then === 'kill' ? 'the page killed' : 'the commit landing') + ' (mode ' + S.MODE + ')';
  const p = c.W.mergePile();
  if (then === 'land') {
    const r = await drive(c, p);
    ok(!r.hung, what + ': the merge answers', JSON.stringify(r).slice(0, 120));
    if (fileMode(c) && at !== 'answer') ok(c.sent.length === 0, what + ': no swap reached the mint while its record was not on disk', c.sent.length + ' sent');
    await sound(c, what);
  } else {
    let done = false;
    p.then(() => { done = true; }, () => { done = true; });
    for (let i = 0; i < 60; i++) await settle();
    const n = native(c);
    if (fileMode(c)) {
      ok(!!(n && n.stalled()), what + ': the stand-in is stalled', String(hold.n));
      if (at === 'answer') {
        ok(!done, what + ': the merge waits for the store before it answers');
        // the wait is the screen's, outside the proof lock: a payment started now is not held behind it
        const holder = c.W.proofLockHolder ? c.W.proofLockHolder() : null;
        ok(!holder, what + ': the proof lock is free while the merge waits for the store', JSON.stringify(holder));
      }
      else ok(c.sent.length === 0, what + ': no swap reached the mint', c.sent.length + ' sent');
    }
    await sound(c, what + ', while stalled');
  }
  const b = await relaunched(c);
  await settledOnce(b, c, c.sent.length ? c.recSent : null, what);
}

/* ---- the store full from the record's second write on, the relaunch at once -------------------------------------
 * The first write of the record (its output ranges) is on disk, the second (its inputs, as the request leaves) is
 * refused, so nothing is sent; the store stays full, so the record cannot be let go of. The record on disk says its
 * request never left (`leaving` false), so relaunched at once nothing of it is held: the balance is all there was.
 * Once the record is old enough it is let go of, and the books are whole.
 *
 * The same record as an older build wrote it, with no mark, is held at a relaunch at once, as every merge record was:
 * the balance reads lower, never higher, and what is held makes it up. */
async function fullAtSecondRelaunchNow(keys) {
  const i = keys.indexOf(SWAPS, keys.indexOf(SWAPS) + 1);
  const c = await piled();
  keepRecord(c);
  let n = 0;
  c.refuse = () => n++ >= i;
  const r = await drive(c, c.W.mergePile());
  const what = 'the store full from write ' + (i + 1) + ', relaunched at once';
  ok(!!r.skipped && /not sent/.test(r.skipped) && c.sent.length === 0, what + ': nothing sent', JSON.stringify(r).slice(0, 80));
  const left = parse(onDisk(c)[SWAPS], []).filter((x) => x && x.kind === 'merge');
  ok(left.length === 1 && left[0].leaving === false, what + ': the record left on disk says its request never left',
     JSON.stringify(left.map((x) => x.leaving)));
  // the same record with no mark, as an older build left it: kept for the second launch below
  const older = Object.assign({}, onDisk(c));
  older[SWAPS] = JSON.stringify(parse(older[SWAPS], []).map((x) => {
    if (!x || x.kind !== 'merge') return x;
    const y = Object.assign({}, x);
    delete y.leaving;
    return y;
  }));
  const b = await relaunched(c, 0);
  const shown = await b.W.balanceSats(), held = b.W.heldSats();
  ok(shown === c.bal && held === 0, what + ': nothing is held, and the balance is all there was',
     JSON.stringify({ balance: shown, held, was: c.bal }));
  b.storage.setItem(SWAPS, aged(b.storage.getItem(SWAPS), 60));
  for (let k = 0; k < 3; k++) { await b.W.recoverSwaps().catch(() => {}); await settle(); await wait(3100); }
  await settledOnce(b, c, null, what + ', a minute on');
  // launched as soon as it was left: the record as young as the first launch's was
  older[SWAPS] = JSON.stringify(parse(older[SWAPS], []).map((x) => (x && x.at ? Object.assign({}, x, { at: Math.floor(Date.now() / 1000), lastTry: 0 }) : x)));
  const o = await relaunched(c, 0, older);
  const oShown = await o.W.balanceSats(), oHeld = o.W.heldSats();
  const ins = sum(left[0].inputs || []);
  ok(oHeld === ins && oShown + oHeld === c.bal, what + ', the record with no mark: its pieces are held, and what is held makes up the balance',
     JSON.stringify({ balance: oShown, held: oHeld, inputs: ins, was: c.bal }));
  o.storage.setItem(SWAPS, aged(o.storage.getItem(SWAPS), 60));
  for (let k = 0; k < 3; k++) { await o.W.recoverSwaps().catch(() => {}); await settle(); await wait(3100); }
  await settledOnce(o, c, null, what + ', the record with no mark, a minute on');
  /* Only a merge's mark lets its record go early. The same record as a swap of another kind that holds nothing, a minute
   * old, is let go of only after its two minutes, as before. */
  const other = Object.assign({}, older);
  other[SWAPS] = JSON.stringify(parse(other[SWAPS], []).map((x) => (x && x.kind === 'merge' ? Object.assign({}, x, { kind: 'split', leaving: false }) : x)));
  const s = await relaunched(c, 60, other);
  const sKept = swaps(s).filter((x) => x && x.kind === 'split').length;
  ok(sKept === 1 && (await s.W.balanceSats()) === c.bal && s.W.heldSats() === 0,
     what + ', the record as a swap of another kind, a minute old: kept until its two minutes, nothing held',
     JSON.stringify({ kept: sKept, balance: await s.W.balanceSats(), held: s.W.heldSats(), was: c.bal }));
}

/* ---- the store full while the request is out and the mint silent past the merge's deadline ---------------------------
 * The merge lets go of the request at its deadline and holds its inputs (`holdInputs`); with the store full that write
 * is refused and they are kept out in memory instead (`keepOut`). The mint then answers, to nobody. */
async function fullWhileParked() {
  const c = await piled();
  keepRecord(c);
  c.W._mergeDeadlineMs = 300;
  let full = false;
  c.hang = () => { full = true; return { reach: true, answerAfter: 1500 }; };
  c.refuse = () => full;
  const r = await drive(c, c.W.mergePile());
  const what = 'the store full from the moment the request is out, the mint silent past the deadline';
  ok(!!r.skipped && /kept/.test(r.skipped), what + ': the merge is let go of and its pieces kept', JSON.stringify(r).slice(0, 120));
  await sound(c, what);
  await wait(1800);
  c.hang = null;
  await settle();
  await sound(c, what + ', the answer heard by nobody');
  const b = await relaunched(c);
  await settledOnce(b, c, c.recSent, what);
}

/* ---- once the file is the truth: the app killed at a batch of the merge, and launched from the old store ------------
 * In mode 2 the old store follows as the spare, written as each write is made, before its batch is on disk; a launch that
 * finds the file damaged starts from the spare as it was flushed (mode 1, the spare's own keys put back under their
 * names). Each kill is launched twice: from the file, and from the spare. `at`: 'record' (dies as the record's first
 * batch arrives: nothing of it on disk), 'ranges' (the file holds the record's ranges, dies as its inputs' batch
 * arrives), 'lost' (the request carried out at the mint, the app dies before the answer), 'answer' (the answer heard,
 * dies as the batch that files it arrives). */
const SPARE_OWN = { 'foxy.schema.kept': 'foxy.schema', 'foxy.store.reserve.kept': 'foxy.store.reserve' };
function fromSpare(old) {
  const out = {};
  for (const [k, v] of old) {
    if (k === 'foxy.follow' || k === 'foxy.schema' || k === 'foxy.store.reserve') continue;
    out[SPARE_OWN[k] || k] = v;
  }
  return out;
}
async function killedAt(at) {
  const kill = { n: Infinity, lose: at === 'lost' };
  const c = await piled({ killAt: kill, oldLag: 1 });
  keepRecord(c);
  const S = c.window.FoxyStore;
  let swapWrites = 0;
  const set = S.setItem;
  S.setItem = function (k, v) {
    if (String(k) === SWAPS && !Number.isFinite(kill.n)) {
      swapWrites += 1;
      const seq = S._state().seq;
      if (at === 'record' && swapWrites === 1) kill.n = seq;
      if (at === 'ranges' && swapWrites === 2) kill.n = seq;
      if ((at === 'lost' || at === 'answer') && swapWrites === 2) kill.n = seq + 1;
    }
    return set.call(S, k, v);
  };
  c.W.mergePile().then(() => {}, () => {});
  const n = native(c);
  for (let i = 0; i < 80 && !n.killed; i++) await settle();
  const what = 'mode 2, killed at the ' + at + ' batch';
  ok(n.killed, what + ': the app died there', 'batch ' + kill.n + ', ' + c.sent.length + ' sent');
  if (at === 'record' || at === 'ranges') ok(c.sent.length === 0, what + ': nothing reached the mint', c.sent.length + ' sent');
  ok(c.unrecorded.length === 0, what + ': nothing reached the mint that its record on disk did not name', c.unrecorded.join('; '));
  const found = n.kill();
  const rec = c.sent.length ? c.recSent : null;
  const fromFile = await relaunched(c, 60, Object.fromEntries(found.file));
  await settledOnce(fromFile, c, rec, what + ', launched from the file');
  const fromOld = await relaunched(c, 60, fromSpare(found.old));
  await settledOnce(fromOld, c, rec, what + ', launched from the spare');
}

(async () => {
  const keys = await theWrites();
  await fullAtSecondRelaunchNow(keys);
  for (let i = 0; i < keys.length; i++) await fullAt(i, keys[i], false);
  for (let i = 0; i < keys.length; i++) await fullAt(i, keys[i], true);
  await fullWhileOut();
  await fullBeforeAnswer();
  await fullWhileParked();
  for (const at of ['record', 'request', 'answer']) for (const then of ['land', 'kill']) await stalled(at, then);
  if (MODE === 2) for (const at of ['record', 'ranges', 'lost', 'answer']) await killedAt(at);
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
