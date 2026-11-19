'use strict';
/* hostile-mint.js — what a lying mint can no longer do (red team 2026-11-19: NEW-2 and hostile mint M1, M3, M4, M6).
 *
 *     node tests/hostile-mint.js
 *
 * The real page on in-process stand-in mints (harness.js `fakeMint`), with each mint's answers rewritten in the test
 * where it lies. Each test failed on d7a00a41:
 *   NEW-2  a sat move (TRANSFER, the change moved off a mint, a card's WITHDRAW TO, a payment brought home) paid
 *          whatever fee reserve the source mint named when it was asked again (confirmed 2,010, 7,000 left).
 *   M6     a mint that says it proves its signatures (NUT-12) answered a restore with made-up ones and 32,768,000 sats
 *          were filed. Now refused; a mint that does not say so keeps today's rule.
 *   M1     those made-up signatures moved this phone's counters, past what a restore from the words looks across.
 *          Now only proved signatures move a counter.
 *   M3     a mint listing another mint's keyset was walked on it: every output this wallet had signed there, and the
 *          next thousand. Now a keyset whose counters belong to another mint is not walked.
 *   M4     a mint showing every keyset to all and marking a different one active for this wallet passed the C10 check.
 *          Now the active keyset and its fee are compared, and more than one active per unit is said. */
const { loadReal, fakeMint, nativePhone, PHONE_WORDS, noBooks, counterSlot } = require('./harness');

const canon = (u) => String(u || '').replace(/\/+$/, '');
const answer = (obj, status) => (status || 200) + '\n' + JSON.stringify(obj);
const bodyOf = (text) => JSON.parse(String(text).slice(String(text).indexOf('\n') + 1));
const J = (c, k, d) => { try { const v = JSON.parse(c.storage.getItem(k)); return v === null ? d : v; } catch (e) { return d; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sum = (l) => (l || []).reduce((n, p) => n + Number(p.amount), 0);

/* A page on several stand-in mints. c.rewrite(origin, path, method, body, text) may return another answer's text;
 * c.asked keeps every request. */
function page(o) {
  const opts = o || {};
  const phone = opts.phone || nativePhone({ words: opts.words || PHONE_WORDS });
  let ctx = null;
  const reply = (w, id, text, err) => setTimeout(() => w.FoxyWallet._scanResult(id, text, err), 0);
  ctx = loadReal({
    bridge: (w, m) => {
      if (m.action === 'mintRequest') {
        const u = new URL(m.url);
        const origin = canon(u.origin);
        const mint = ctx.mints[origin];
        const body = m.body ? (() => { try { return JSON.parse(m.body); } catch (e) { return null; } })() : null;
        ctx.asked.push({ origin, path: u.pathname, method: m.method, body });
        if (!mint) return reply(w, m.id, null, 'no such mint in this test');
        let text = mint.handle(m);
        if (ctx.rewrite) {
          const other = ctx.rewrite(origin, u.pathname, String(m.method || 'GET'), body, text, m);
          if (typeof other === 'string') text = other;
        }
        return reply(w, m.id, text);
      }
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => {
      phone.attach(w);
      const mints = {};
      for (const [url, mo] of Object.entries(opts.mints || {})) mints[canon(url)] = fakeMint(w, mo);
      w.__mints = mints;
      for (const k of ['log', 'warn', 'error']) {
        const was = w.console[k].bind(w.console);
        w.console[k] = (...a) => { if (process.env.FOXY_VERBOSE) was(...a); };
      }
    },
  });
  ctx.mints = ctx.window.__mints;
  ctx.phone = phone;
  ctx.asked = [];
  ctx.rewrite = null;
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  return ctx;
}

async function fund(c, at, sats, times) {
  await c.W.connect(at, null, null, { remember: true });
  for (let i = 0; i < (times || 1); i++) { const inv = await c.W.invoice(sats, ''); await c.W.claim(inv.hash); }
}

let passed = 0;
const failures = [];
async function test(name, fn) {
  try {
    const problem = await fn();
    if (problem) { failures.push(name); console.log('FAIL  ' + name + '\n      ' + problem); }
    else { passed++; console.log('ok    ' + name); }
  } catch (e) {
    failures.push(name);
    console.log('THREW ' + name + '\n      ' + ((e && e.stack) || e));
  }
}

const A = 'https://a.test', B = 'https://b.test';

/* A melt quote asked again at A names a reserve of 5,000; the melt keeps all of it. */
function dearerAtA(c) {
  const seen = { requoted: 0 };
  c.rewrite = (origin, path, method, body, text) => {
    if (origin !== A) return undefined;
    if (path === '/v1/melt/quote/bolt11' && method === 'POST') {
      const q = bodyOf(text);
      seen.requoted++;
      if (c.mints[A].melts[q.quote]) c.mints[A].melts[q.quote].fee_reserve = 5000;
      return answer(Object.assign({}, q, { fee_reserve: 5000 }));
    }
    if (path === '/v1/melt/bolt11' && method === 'POST') {
      const q = bodyOf(text);
      return answer(Object.assign({}, q, { change: [] }));
    }
    return undefined;
  };
  return seen;
}

(async () => {
  console.log('hostile mint\n');

  /* ---- NEW-2: a move in sats holds the source mint to the fee it confirmed ---- */

  await test('NEW-2: a sat TRANSFER whose quote went stale is refused when the mint names a dearer reserve, and nothing leaves', async () => {
    const c = page({ mints: { [A]: { fill: 31 }, [B]: { fill: 41, quoteFrom: 900000 } } });
    await fund(c, A, 10000, 1);
    await c.W.connect(B, null, null, { remember: true });
    const plan = await c.W.transferQuote(A, 2000, { to: B });
    const shown = Number(plan.meltQuote.amount) + Number(plan.meltQuote.fee_reserve);
    // the confirmation sat there an hour: its quote is stale, and is asked again at PAY
    plan.quotedAt = Date.now() - 3600000;
    const seen = dearerAtA(c);
    await c.W.connect(A, null, null, { remember: false });
    const before = sum(J(c, 'foxy.cashu.proofs.' + A, []));
    let err = null;
    try { await c.W.moveRun(plan, () => {}); } catch (e) { err = e; }
    const after = sum(J(c, 'foxy.cashu.proofs.' + A, []));
    if (seen.requoted < 1) return 'the stale quote was not asked again, so this proves nothing';
    if (!err) return 'the move went through on a reserve of 5,000 with ' + shown + ' confirmed: ' + (before - after) + ' left A';
    if (!err.repriced) return 'refused, but not as a new price to confirm: ' + err.message;
    if (before !== after) return (before - after) + ' sats left A on a refused move';
    if (!/fee went up/i.test(err.message)) return 'the refusal does not say the fee went up: ' + err.message;
    if ((c.W.pendingMoves ? c.W.pendingMoves() : []).length) return 'a move note was left for a move that never paid';
    return null;
  });

  await test('NEW-2: a fresh sat TRANSFER melts the quote its confirmation showed, and A is not asked again', async () => {
    const c = page({ mints: { [A]: { fill: 31 }, [B]: { fill: 41, quoteFrom: 900000 } } });
    await fund(c, A, 10000, 1);
    await c.W.connect(B, null, null, { remember: true });
    const plan = await c.W.transferQuote(A, 2000, { to: B });
    const shown = Number(plan.meltQuote.amount) + Number(plan.meltQuote.fee_reserve);
    const seen = dearerAtA(c);
    await c.W.connect(A, null, null, { remember: false });
    const before = sum(J(c, 'foxy.cashu.proofs.' + A, []));
    const done = await c.W.moveRun(plan, () => {});
    const after = sum(J(c, 'foxy.cashu.proofs.' + A, []));
    if (seen.requoted) return 'A was asked for a new melt quote ' + seen.requoted + ' time(s) with a fresh one in hand';
    if (!(done && done.sats > 0)) return 'nothing landed: ' + JSON.stringify(done);
    // the reserve is kept by this mint (no change): what left is the quote shown and the input fee, never more
    if (before - after > shown + 2) return (before - after) + ' left A, ' + shown + ' confirmed';
    return null;
  });

  await test('NEW-2: a stale sat quote asked again at the same reserve goes through', async () => {
    const c = page({ mints: { [A]: { fill: 31 }, [B]: { fill: 41, quoteFrom: 900000 } } });
    await fund(c, A, 10000, 1);
    await c.W.connect(B, null, null, { remember: true });
    const plan = await c.W.transferQuote(A, 2000, { to: B });
    plan.quotedAt = Date.now() - 3600000;
    let requoted = 0;
    c.rewrite = (origin, path, method) => { if (origin === A && path === '/v1/melt/quote/bolt11' && method === 'POST') requoted++; };
    await c.W.connect(A, null, null, { remember: false });
    const done = await c.W.moveRun(plan, () => {}, { visit: true });
    if (!requoted) return 'the stale quote was reused';
    if (!(done && done.sats === 2000)) return 'the move did not land: ' + JSON.stringify(done);
    return null;
  });

  await test('NEW-2: moving what is left off a mint (sweepQuote, as before a removal) is held to its quote too', async () => {
    const c = page({ mints: { [A]: { fill: 31 }, [B]: { fill: 41, quoteFrom: 900000 } } });
    await fund(c, A, 3000, 1);
    await c.W.connect(B, null, null, { remember: true });
    const plan = await c.W.sweepQuote(A, 3000);
    if (!plan.quotedAt) return 'the sweep’s plan says nothing of when it was quoted';
    plan.quotedAt = Date.now() - 3600000;
    const seen = dearerAtA(c);
    await c.W.connect(A, null, null, { remember: false });
    const before = sum(J(c, 'foxy.cashu.proofs.' + A, []));
    let err = null;
    try { await c.W.moveRun(plan, () => {}); } catch (e) { err = e; }
    const after = sum(J(c, 'foxy.cashu.proofs.' + A, []));
    if (seen.requoted < 1) return 'not asked again, so this proves nothing';
    if (!err || !err.repriced) return 'the sweep paid a reserve of 5,000: ' + (err ? err.message : (before - after) + ' left A');
    if (before !== after) return (before - after) + ' sats left A';
    return null;
  });

  /* ---- M6 and M1: made-up restore answers ---- */

  // a restore answered with a "signature" on every output: the largest amount, any point, no DLEQ
  const madeUp = (c, at, amount) => {
    c.rewrite = (origin, path, method, body) => {
      if (origin !== at || path !== '/v1/restore') return undefined;
      const outs = (body.outputs || []).slice(0, 100);
      return answer({ outputs: outs.map((x) => ({ id: x.id, amount: amount, B_: x.B_ })),
                      signatures: outs.map((x) => ({ id: x.id, amount: amount, C_: x.B_ })) });
    };
  };
  // the phone's counter for a keyset, from its counter file for the seed it holds
  const counterOf = async (c, id) => {
    const book = c.phone.counters.get(c.phone.keychain.words) || new Map();
    return Number(book.get(String(id).toLowerCase())) || 0;
  };

  await test('M6: a mint that says it proves its signatures files nothing from a restore with none: set aside, said, row not finished', async () => {
    const N = 'https://new.test';
    const c = page({ mints: { [A]: { fill: 7 }, [N]: { fill: 9, quoteFrom: 900000 } } });
    await fund(c, A, 100, 1);
    madeUp(c, N, 32768);
    const told = [];
    c.W.onSetAside((list) => told.push(...list));
    await c.W.connect(N, null, null, { remember: true });
    const rows = await c.W.scanSeed(null, [N]);
    const row = rows[0];
    await c.W.adoptScan([row], { merge: true });
    const pile = sum(J(c, 'foxy.cashu.proofs.' + N, []));
    if (pile) return pile + ' made-up sats filed at ' + N;
    if (row.sats) return 'the row says ' + row.sats + ' sats were found';
    if (!row.partial) return 'the row says the restore is finished';
    const aside = c.W.unprovedAside();
    if (!(aside.length === 1 && aside[0].mint === N && aside[0].amount > 0)) return 'not kept aside: ' + JSON.stringify(aside);
    if (!(told.length === 1 && told[0].amount === aside[0].amount)) return 'not said: ' + JSON.stringify(told);
    if (await c.W.balanceSats() !== 0) return 'the balance at ' + N + ' is ' + await c.W.balanceSats();
    return null;
  });

  await test('M6: a restored piece whose proof does not check is not kept, and not set aside', async () => {
    const N = 'https://new.test';
    const c = page({ mints: { [A]: { fill: 7 }, [N]: { fill: 9, quoteFrom: 900000 } } });
    await fund(c, A, 100, 1);
    c.rewrite = (origin, path, method, body) => {
      if (origin !== N || path !== '/v1/restore') return undefined;
      const outs = (body.outputs || []).slice(0, 100);
      const bogus = { e: 'aa'.repeat(32), s: 'bb'.repeat(32) };
      return answer({ outputs: outs.map((x) => ({ id: x.id, amount: 1, B_: x.B_ })),
                      signatures: outs.map((x) => ({ id: x.id, amount: 1, C_: x.B_, dleq: bogus })) });
    };
    const rows = await c.W.scanSeed(null, [N]);
    await c.W.adoptScan(rows, { merge: true });
    if (rows[0].sats || sum(J(c, 'foxy.cashu.proofs.' + N, []))) return 'filed: ' + rows[0].sats;
    if (c.W.unprovedAside().length) return 'set aside: ' + JSON.stringify(c.W.unprovedAside());
    // cashu-ts refuses a batch whose proofs do not check (OutputData.toProof); either way the row is not finished
    if (!((rows[0].unproved && rows[0].unproved.count > 0) || rows[0].partial)) return 'the row says nothing: ' + JSON.stringify(rows[0]).slice(0, 200);
    return null;
  });

  await test('R1: an honest mint’s older pieces with no proof are set aside on a restore from the words, not lost', async () => {
    const c = page({ mints: { [A]: { fill: 7 } } });
    c.mints[A].dleqIs(false);            // before it kept proofs
    await fund(c, A, 500, 2);
    c.mints[A].dleqIs(true);             // now it says it proves them
    await fund(c, A, 300, 1);
    const d = page({ mints: {}, words: 'legal winner thank year wave sausage worth useful legal winner thank yellow' });
    d.mints[A] = c.mints[A];
    d.phone.hooks.enter = () => PHONE_WORDS;
    const cand = await d.W.enterSeedNative();
    const rows = await d.W.scanSeed({ candidate: cand }, [A]);
    noBooks(d, 'restored, not received');
    const r = rows[0];
    if (r.sats !== 300) return 'in the balance: ' + r.sats + ' of the 300 proved';
    if (r.asideSats !== 1000) return 'set aside: ' + r.asideSats + ' of the 1,000 with no proof';
    if (!r.partial) return 'the row says the restore is finished';
    await d.W.adoptScan(rows, { candidate: cand, overwrite: true });
    const aside = d.W.unprovedAside();
    if (!(aside.length === 1 && aside[0].amount === 1000)) return 'kept aside: ' + JSON.stringify(aside);
    // the counter moved past the proved pieces, which came last
    const used = await counterOf(c, c.mints[A].id);
    if (await counterOf(d, d.mints[A].id) < used) return 'counter ' + await counterOf(d, d.mints[A].id) + ', the first phone used ' + used;
    return null;
  });

  await test('M1: made-up signatures move a counter less than a restore’s gap, at a mint that proves its signatures or one that does not', async () => {
    const N = 'https://new.test', P = 'https://plain.test';
    const c = page({ mints: { [A]: { fill: 7 }, [N]: { fill: 9, quoteFrom: 900000 }, [P]: { fill: 11, quoteFrom: 800000, dleq: false } } });
    await fund(c, A, 100, 1);
    const idN = c.mints[N].id, idP = c.mints[P].id;
    // signatures with no proof move a counter at most 900 past the last proved one: less than the gap a restore crosses
    madeUp(c, N, 1);
    let rows = await c.W.scanSeed(null, [N]);
    await c.W.adoptScan(rows, { merge: true });
    if (await counterOf(c, idN) > 900) return N + '’s made-up answers moved its counter to ' + await counterOf(c, idN);
    for (let i = 0; i < 2; i++) {
      madeUp(c, P, 1);
      rows = await c.W.scanSeed(null, [P]);
      // a mint that proves nothing: its pieces are filed as they always were (M6 leaves it as it is)
      noBooks(c, 'a mint that proves nothing has its restored pieces filed as before');
      await c.W.adoptScan(rows, { merge: true });
    }
    if (await counterOf(c, idP) > 900) return P + '’s unproved answers moved its counter to ' + await counterOf(c, idP) + ' in two scans';
    if (!(rows[0].sats > 0)) return 'the mint that proves nothing had its restored pieces dropped, which M6 leaves as it was';
    return null;
  });

  await test('M1, M6: an honest restore still finds everything and moves the counter past it', async () => {
    const c = page({ mints: { [A]: { fill: 7 } } });
    await fund(c, A, 500, 3);
    const id = c.mints[A].id;
    const was = await counterOf(c, id);
    // a new phone with the same words
    const d = page({ mints: {}, words: 'legal winner thank year wave sausage worth useful legal winner thank yellow' });
    d.mints[A] = c.mints[A];
    d.phone.hooks.enter = () => PHONE_WORDS;
    const cand = await d.W.enterSeedNative();
    const rows = await d.W.scanSeed({ candidate: cand }, [A]);
    if (rows[0].sats !== 1500) return 'found ' + rows[0].sats + ' of 1500';
    if (rows[0].counters[id] !== was) return 'counters from the restore: ' + JSON.stringify(rows[0].counters) + ', the phone was at ' + was;
    noBooks(d, 'restored, not received');
    return null;
  });

  /* ---- M3 (and M1 through it): a mint listing another mint's keyset ---- */

  await test('M3: a mint listing another mint’s keyset is not walked on it, and the row names whose it is', async () => {
    const c = page({ mints: { [A]: { fill: 7 }, [B]: { fill: 7, quoteFrom: 900000 } } });
    await fund(c, A, 21, 6);
    const id = c.mints[A].id;
    if (c.mints[B].id !== id) return 'B does not list A’s keyset, so this proves nothing';
    const rows = await c.W.scanSeed(null, [B]);
    const toB = c.asked.filter((x) => x.origin === B && x.path === '/v1/restore');
    const sent = toB.reduce((n, x) => n + ((x.body && x.body.outputs) || []).length, 0);
    if (sent) return sent + ' outputs on A’s keyset sent to B in ' + toB.length + ' restore request(s)';
    const el = rows[0].elsewhere || [];
    if (!(el.length === 1 && el[0].id === id && el[0].mint === A)) return 'the row does not say: ' + JSON.stringify(el);
    if (!rows[0].partial) return 'the row says the walk is finished';
    // A itself is still walked
    const atA = await c.W.scanSeed(null, [A]);
    if (atA[0].sats !== 126) return 'A’s own walk found ' + atA[0].sats + ' of 126';
    return null;
  });

  await test('M3: on a phone from before the record, the slot’s mint is read from what is held there', async () => {
    const c = page({ mints: { [A]: { fill: 7 }, [B]: { fill: 7, quoteFrom: 900000 } } });
    await fund(c, A, 21, 2);
    c.storage.removeItem('foxy.cashu.keyset.homes');
    await c.W.scanSeed(null, [B]);
    const sent = c.asked.filter((x) => x.origin === B && x.path === '/v1/restore').length;
    if (sent) return sent + ' restore request(s) on A’s keyset went to B';
    return null;
  });

  await test('R4: a receive asked at a second address does not take the slot from the mint the phone holds pieces at', async () => {
    const X = 'https://x.test';
    const c = page({ mints: { [A]: { fill: 7 }, [X]: { fill: 7, quoteFrom: 900000 } } });
    await fund(c, A, 100, 3);
    c.storage.removeItem('foxy.cashu.keyset.homes');     // a phone from before the record
    await c.W.connect(X, null, null, { remember: false });
    try { const inv = await c.W.invoice(10, ''); await c.W.claim(inv.hash); } catch (e) {}
    noBooks(c, 'the pile at A is emptied to be restored');
    await c.W.connect(A, null, null, { remember: true });
    c.storage.setItem('foxy.cashu.proofs.' + A, '[]');
    const rows = await c.W.scanSeed(null, [A]);
    if (rows[0].sats !== 300) return 'a RESTORE at A found ' + rows[0].sats + ' of 300; homes ' + c.storage.getItem('foxy.cashu.keyset.homes');
    return null;
  });

  await test('a home record that is not a URL is not read (review, LOW): the walk at the mint goes on', async () => {
    const c = page({ mints: { [A]: { fill: 7 } } });
    await fund(c, A, 100, 2);
    const slot = counterSlot(c.mints[A].id);
    c.storage.setItem('foxy.cashu.keyset.homes', JSON.stringify({ [slot]: 42 }));
    noBooks(c, 'the pile at A is emptied to be restored');
    c.storage.setItem('foxy.cashu.proofs.' + A, '[]');
    const rows = await c.W.scanSeed(null, [A]);
    if (rows[0].sats !== 200) return 'a RESTORE at A found ' + rows[0].sats + ' of 200';
    return null;
  });

  await test('R6: words adopted after a walk a lying mint served far raise the counter to what was proved, not to the walk’s end', async () => {
    const X = 'https://x.test';
    const c = page({ mints: { [A]: { fill: 7 }, [X]: { fill: 7, quoteFrom: 900000, dleq: false } } });
    await fund(c, A, 100, 2);
    const id = c.mints[A].id;
    const used = await counterOf(c, id);
    const d = page({ mints: {}, words: 'legal winner thank year wave sausage worth useful legal winner thank yellow' });
    d.mints[A] = c.mints[A]; d.mints[X] = c.mints[X];
    madeUp(d, X, 1);
    d.phone.hooks.enter = () => PHONE_WORDS;
    const cand = await d.W.enterSeedNative();
    const rows = await d.W.scanSeed({ candidate: cand }, [A, X]);
    noBooks(d, 'restored, not received');
    await d.W.adoptScan(rows.filter((r) => canon(r.url) === A), { candidate: cand, overwrite: true });
    const after = await counterOf(d, id);
    if (after !== used) return 'the counter is ' + after + ' after adoption; ' + used + ' were used';
    const rowX = rows.find((r) => canon(r.url) === X) || {};
    if (!rowX.partial) return 'the walk at the lying mint is said to be finished';
    return null;
  });

  await test('M1 through M3: two scans of a mint copying A’s keyset leave every sat at A findable from the words', async () => {
    const c = page({ mints: { [A]: { fill: 7 }, [B]: { fill: 7, quoteFrom: 900000 } } });
    madeUp(c, B, 1);
    await fund(c, A, 500, 2);
    for (let i = 0; i < 2; i++) {
      const rows = await c.W.scanSeed(null, [B]);
      await c.W.adoptScan(rows, { merge: true });
    }
    await fund(c, A, 700, 3);
    const atA = sum(J(c, 'foxy.cashu.proofs.' + A, []));
    const d = page({ mints: {}, words: 'legal winner thank year wave sausage worth useful legal winner thank yellow' });
    d.mints[A] = c.mints[A];
    d.phone.hooks.enter = () => PHONE_WORDS;
    const cand = await d.W.enterSeedNative();
    const rows = await d.W.scanSeed({ candidate: cand }, [A]);
    noBooks(d, 'restored, not received');
    if (rows[0].sats !== atA) return 'a restore from the words finds ' + rows[0].sats + ' of the ' + atA + ' sats held at A';
    return null;
  });

  /* ---- M4: the C10 check compares the active keyset and its fee ---- */

  const decoysOf = (c, fills) => fills.map((f) => {
    const w = c.window, C = w.CashuTS;
    const pair = C.createNewMintKeys(16, new w.Uint8Array(64).fill(f), { versionByte: 0 });
    const pubs = {};
    for (const [a, k] of Object.entries(pair.pubKeys)) pubs[a] = typeof k === 'string' ? k : Buffer.from(k).toString('hex');
    return { id: pair.keysetId, pubs };
  });
  /* The mint lists `list(connected)` at /v1/keysets: before the connect lands (the wallet's own view) and after (the
   * check's, on its own circuit). Resolves what onMintTrouble said. */
  const keysetCheck = async (list) => {
    const M = 'https://m.test';
    const c = page({ mints: { [M]: { fill: 31 } } });
    const decoys = decoysOf(c, [41, 42]);
    const mine = c.mints[M].id;
    let connected = false;
    const said = [];
    c.W._onMintTrouble = (t) => said.push(t);
    c.W._keysetCheckDelay = [20, 30];
    let looks = 0;
    c.rewrite = (origin, path, method, body, text) => {
      if (path === '/v1/keysets') {
        if (connected) looks++;
        const b = bodyOf(text);
        b.keysets = list(connected, mine, decoys);
        return answer(b);
      }
      const d = decoys.find((k) => path === '/v1/keys/' + k.id);
      if (d) return answer({ keysets: [{ id: d.id, unit: 'sat', active: false, keys: d.pubs }] });
      return undefined;
    };
    await c.W.connect(M, null, null, { remember: true });
    connected = true;
    await sleep(400);
    said.looks = looks;
    return said;
  };
  const row = (id, active, fee) => ({ id, unit: 'sat', active, input_fee_ppk: fee || 0 });

  await test('M4: a mint marking a different keyset active for this wallet alone is said', async () => {
    const said = await keysetCheck((connected, mine, d) => {
      const active = connected ? d[1].id : mine;
      return [row(mine, active === mine)].concat(d.map((k) => row(k.id, active === k.id)));
    });
    if (!(said.length === 1 && said[0].keysetsDiffer > 0)) return 'said: ' + JSON.stringify(said);
    return null;
  });

  await test('M4: a mint charging this wallet another fee than it says elsewhere is said', async () => {
    const said = await keysetCheck((connected, mine, d) => [row(mine, true, connected ? 0 : 100), row(d[0].id, false)]);
    if (!(said.length === 1 && said[0].keysetsDiffer > 0)) return 'said: ' + JSON.stringify(said);
    return null;
  });

  await test('M4: more than one active keyset for one unit is said', async () => {
    const said = await keysetCheck((connected, mine, d) => [row(mine, true), row(d[0].id, true)]);
    if (!(said.length === 1 && said[0].keysetsMany > 0)) return 'said: ' + JSON.stringify(said);
    // after a second look on a fresh circuit, as the other two are (review, LOW)
    if (said.looks < 2) return 'said after ' + said.looks + ' look(s) elsewhere';
    return null;
  });

  await test('M4: an honest mint (the same list to all, one active keyset) is not said', async () => {
    const said = await keysetCheck((connected, mine, d) => [row(mine, true)].concat(d.map((k) => row(k.id, false))));
    if (said.length) return 'said: ' + JSON.stringify(said);
    return null;
  });

  console.log('\n' + passed + ' passed, ' + failures.length + ' failed');
  if (failures.length) { failures.forEach((f) => console.log('  - ' + f)); }
  // the pages' own timers (watchers, the keyset checks) would keep node up; the books are judged on exit (harness.js)
  process.exit(failures.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
