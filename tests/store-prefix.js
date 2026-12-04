'use strict';
/* (every kill keeps the killed page and its relaunch in this one process, and since the ledger of counters reserved (Build 30,
 * card-money-fix3) each operation writes six batches more, so twice as many relaunches as its batches: node's default heap ran out
 * at about 4 GB in a melt's 40. As tests/card-offline-free.js does, it runs again in a child given more; the phone relaunches afresh.) */
if (require('v8').getHeapStatistics().heap_size_limit < 6000 * 1024 * 1024) {
  const r = require('child_process').spawnSync(process.execPath, ['--max-old-space-size=6144', __filename, ...process.argv.slice(2)], { stdio: 'inherit', env: process.env });
  process.exit(r.status === null ? 1 : r.status);
}
/* store-prefix.js — a kill between any write and the send after it loses nothing and sends nothing unrecorded.
 *
 *     node tests/store-prefix.js              modes 2 and 3
 *     FOXY_STORE_MODE=2 node tests/store-prefix.js
 *
 * The rule (docs/STORAGE.md): nothing another party can act on leaves the wallet until every write made before it is
 * on disk. From stage 2 the file is the truth, and after any kill it holds exactly the first N batches the page made.
 * So for each operation that writes and then talks to a mint, the operation is run once to count its batches; then,
 * for every N, it is run again from the start on a fresh test mint with the app killed at batch N, so the mint has
 * seen exactly what a real kill lets out. Twice for each N: killed as batch N + 1 arrives (what batch N released has
 * been answered), and killed as the first request released at N is carried out (the mint acted and the page never
 * heard). A new page is then started from those N batches, with the phone's counters as they were, connected, its
 * records recovered, and asked to finish everything on its way. Then:
 *
 *   - nothing lost, nothing counted twice: the ecash this wallet holds (its piles and the tokens it has made and
 *     kept) is exactly the ecash the mint still honours (`issuedSats - takenSats`), piece for piece unspent;
 *   - nothing left on its way: no swap being recovered, no melt waiting (limbo empty);
 *   - and the stand-in saw no gated action run before the writes made before it were durable, and the file was
 *     always a prefix of the batches.
 *
 * Mode 1 is not killed here: the old store is the truth there, and its kills are Build 26's (tests/interleave.js,
 * tests/refund-after-kill.js and the other kill suites run in every mode).
 */
const store = require('./page-store');
const { loadReal, fakeMint, nativePhone, PHONE_WORDS, noBooks } = require('./harness');

const MINT = 'https://m.test';
const MODES = [2, 3].includes(store.MODE) ? [store.MODE] : [2, 3];
let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  if (!good || process.env.FOXY_VERBOSE) console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1; else passed += 1;
};
const settle = async (n) => { for (let i = 0; i < (n || 300); i++) await new Promise((r) => setTimeout(r, 0)); };

function page(o) {
  const phone = nativePhone({ words: PHONE_WORDS });
  if (o.phone) { phone.counters = o.phone.counters; phone.locks = o.phone.locks; }
  let mint = o.mint || null;
  const answer = (w, id, text, err) => setTimeout(() => w.FoxyWallet && w.FoxyWallet._scanResult(id, text, err), 0);
  if (o.killAt) store.next({ killAt: o.killAt });
  else if (o.stallAt) store.next({ stallAt: o.stallAt });
  else store.next({});
  const ctx = loadReal({
    storage: o.storage,
    bridge: (w, m) => {
      if (m.action === 'mintRequest') return answer(w, m.id, mint.handle(m));
      if (m.action === 'log') return undefined;
      const got = phone.answer(w, m);
      if (!got) return m.id ? answer(w, m.id, null, 'not in this test') : undefined;
      return Promise.resolve(got).then((r) => answer(w, m.id, r[0], r[1]));
    },
    before: (w) => { phone.attach(w); if (!mint) mint = fakeMint(w, { p2pk: true }); },
  });
  noBooks(ctx, 'killed and relaunched on purpose; this suite judges the books against the mint itself');
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  ctx.mint = mint;
  ctx.phone = phone;
  ctx.native = ctx.window.__foxyNative();
  return ctx;
}

/* The operations, each from a new wallet: one per write-then-send the wallet makes with a mint. */
const SCENARIOS = {
  'a Lightning receive claimed (mint)': async (W, shown) => {
    await W.connect(MINT, { remember: true });
    const inv = await W.invoice(1000, ''); shown.push(inv.hash);
    await W.claim(inv.hash);
  },
  'a token sent (swap)': async (W, shown) => {
    await W.connect(MINT, { remember: true });
    const inv = await W.invoice(1000, ''); shown.push(inv.hash);
    await W.claim(inv.hash);
    await W.sendToken(300, { unit: 'sat' });
  },
  'a token taken back (swap in)': async (W, shown) => {
    await W.connect(MINT, { remember: true });
    const inv = await W.invoice(1000, ''); shown.push(inv.hash);
    await W.claim(inv.hash);
    const t = await W.sendToken(300, { unit: 'sat' });
    await W.receiveToken(t.token);
  },
  'a Lightning payment (melt)': async (W, shown) => {
    await W.connect(MINT, { remember: true });
    const inv = await W.invoice(1000, ''); shown.push(inv.hash);
    await W.claim(inv.hash);
    const out = await W.invoice(200, '');
    await W.pay(out.bolt11 || out.invoice || out.request, () => {});
  },
};

/* Runs a scenario until it ends or the app is killed. */
async function drive(ctx, fn) {
  let done = false, threw = null;
  ctx.shown = [];
  fn(ctx.W, ctx.shown).then(() => { done = true; }, (e) => { done = true; threw = e; });
  for (let i = 0; i < 4000 && !done && !ctx.native.killed; i++) {
    // a store that cannot save is tried again every 2 s of its clock, which the test moves on
    if (ctx.native.stalled && ctx.native.stalled()) { ctx.stalledSeen = true; ctx.outwardWhileStalled = ctx.outwardWhileStalled || ctx.native.outward.length; ctx.native.advance(2000); }
    await new Promise((r) => setTimeout(r, 0));
  }
  await settle(50);
  return { done, threw, killed: ctx.native.killed };
}

/* Every piece of ecash this page can account for: its piles, its records, and the tokens it made and kept. */
function holdings(ctx) {
  const s = ctx.storage, seen = new Map();
  const take = (p) => { if (p && typeof p.secret === 'string' && Number(p.amount) > 0) seen.set(p.secret, Number(p.amount)); };
  const walk = (v, depth) => {
    if (!v || depth > 8) return;
    if (Array.isArray(v)) { v.forEach((x) => walk(x, depth + 1)); return; }
    if (typeof v === 'object') {
      if (typeof v.secret === 'string' && typeof v.C === 'string') { take(v); return; }
      Object.keys(v).forEach((k) => walk(v[k], depth + 1));
      return;
    }
    if (typeof v === 'string' && /^cashu[AB]/.test(v)) {
      try { (ctx.W.tokenInfo(v).proofs || []).forEach(take); } catch (e) {}
    }
  };
  for (let i = 0; i < s.length; i++) {
    const k = s.key(i);
    let v = null;
    try { v = JSON.parse(s.getItem(k)); } catch (e) { v = s.getItem(k); }
    walk(v, 0);
  }
  return seen;
}

async function relaunchAndJudge(name, killed, mode) {
  const found = killed.native.kill();
  const storage = Object.fromEntries(found.file);
  const ctx = page({ storage, mint: killed.mint, phone: killed.phone });
  const W = ctx.W;
  try {
    await W.connect(MINT, { remember: true });
    await W.recoverSwaps();
    if (W.carryResume) await W.carryResume();
    // what a return to the app runs beside the quote sweep: every melt still held asked of its mint (15-receiving.js)
    if (W.sweepMelts) await W.sweepMelts();
    await settle(400);
    /* and the clock moved on past each wait: a hold whose melt never left (the mint says UNPAID) is given back once it is
     * two minutes old, so a later sweep is that much later */
    const realNow = ctx.window.Date.now.bind(ctx.window.Date);
    ctx.window.Date.now = () => realNow() + 3 * 60 * 1000;
    if (W.sweepMelts) await W.sweepMelts();
    await settle(200);
    if (W.recoverSwaps) await W.recoverSwaps();
    await settle(200);
  } catch (e) { /* a refusal here is judged by what is held */ }
  const mint = killed.mint;
  const honoured = mint.issuedSats() - mint.takenSats();
  const spent = new Set(mint.spentSecrets);
  let held = 0;
  for (const [secret, amount] of holdings(ctx)) if (!spent.has(secret)) held += amount;
  ok(held === honoured, name + ': nothing lost and nothing counted twice', 'this wallet holds ' + held + ' sat unspent, the mint honours ' + honoured);
  /* An invoice that reached the screen could be paid; the fake mint pays every invoice as it is made, so only those
   * shown are the person's: each must be claimed by the relaunch. One never shown was never payable. */
  const unclaimed = (killed.shown || []).filter((q) => { const s = mint.quotes[q]; return !!s && s.state !== 'ISSUED'; });
  ok(unclaimed.length === 0, name + ': every invoice that reached the screen is claimed', unclaimed.join(', '));
  const recovering = (() => { try { return Math.round(Number(W.recoveringSats()) || 0); } catch (e) { return 0; } })();
  const melts = (() => { try { return (JSON.parse(ctx.storage.getItem('foxy.cashu.melting') || '[]') || []).length; } catch (e) { return 0; } })();
  ok(recovering === 0 && melts === 0, name + ': nothing left on its way', 'recovering ' + recovering + ', melts waiting ' + melts);
  ok(killed.native.violations.length === 0 && ctx.native.violations.length === 0, name + ': no request left before its record, the file always a prefix',
    killed.native.violations.concat(ctx.native.violations).join('; '));
  return mode;
}

async function main() {
  for (const mode of MODES) {
    store.setMode(mode);
    for (const [label, fn] of Object.entries(SCENARIOS)) {
      // once through, to count the batches
      const whole = page({});
      const r = await drive(whole, fn);
      await settle(100);
      const total = whole.native.batches.length;
      ok(r.done && !r.threw, 'mode ' + mode + ', ' + label + ': runs whole (' + total + ' batches)', r.threw ? String(r.threw.message) : '');
      let kills = 0;
      for (let n = 0; n <= total; n++) {
        for (const lose of [false, true]) {
          const k = page({ killAt: { n, lose } });
          await drive(k, fn);
          if (!k.native.killed) continue;         // the run ended before it reached batch n (and so was not killed there)
          kills += 1;
          await relaunchAndJudge('mode ' + mode + ', ' + label + ', killed at batch ' + n + (lose ? ' with the answer lost' : ''), k, mode);
        }
      }
      console.log('mode ' + mode + ', ' + label + ': ' + total + ' batches, killed and relaunched ' + kills + ' times');
      // and a store that cannot save at each batch: nothing leaves while it is stalled, and once the commit lands the
      // operation ends and the books hold, with no relaunch
      let stalls = 0;
      for (let n = 1; n <= total; n++) {
        const s = page({ stallAt: { n, times: 3 } });
        const before = { left: 0 };
        const r2 = await drive(s, fn);
        if (!s.stalledSeen) continue;
        stalls += 1;
        const name = 'mode ' + mode + ', ' + label + ', stalled at batch ' + n;
        // it ends: done once the commit lands, or refused before sending (the store's own refusal, `unsent`), never hanging
        const refusedUnsent = !!r2.threw && (r2.threw.unsent === true || String(r2.threw.message).indexOf(s.window.FoxyStore.REFUSED) >= 0);
        ok(r2.done && (!r2.threw || refusedUnsent), name + ': the operation ends, done or refused as never sent', r2.threw ? String(r2.threw.message).slice(0, 100) : '');
        await settle(100);
        const honoured = s.mint.issuedSats() - s.mint.takenSats();
        const spent = new Set(s.mint.spentSecrets);
        let held = 0;
        for (const [secret, amount] of holdings(s)) if (!spent.has(secret)) held += amount;
        ok(held === honoured, name + ': nothing lost and nothing counted twice', held + ' / ' + honoured);
        ok(s.native.violations.length === 0, name + ': nothing left while it could not save', s.native.violations.join('; '));
        void before;
      }
      console.log('mode ' + mode + ', ' + label + ': stalled at ' + stalls + ' batches');
    }
  }
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
