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
  // o.candidateMax: the phone's reach for typed words (20,000 on a phone), smaller where a test walks to it
  const phone = opts.phone || nativePhone({ words: opts.words || PHONE_WORDS, candidateMax: opts.candidateMax });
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
  // ONLY=<text>: just the cases whose name holds it
  if (process.env.ONLY && name.indexOf(process.env.ONLY) < 0) return;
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
  const OTHER = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
  /* The mint signs 1-sat outputs of the phone's words at counters [from, to) of its sat keyset, as a long-used wallet
   * left them, and the phone's counter moves to `to` (review-money2 kit). */
  const history = (c, url, from, to) => {
    const w = c.window, C = w.CashuTS, mint = c.mints[url], id = mint.id;
    const seed = w.Uint8Array.from(c.phone.toSeed(PHONE_WORDS));
    const hex = (b) => Buffer.from(Array.from(b)).toString('hex');
    for (let s0 = from; s0 < to; s0 += 1000) {
      const e = Math.min(to, s0 + 1000), outs = [];
      for (let k = s0; k < e; k++) {
        const d = c.phone.derive(seed, id, k);
        const sHex = hex(d.secret), rHex = hex(d.blindingFactor);
        const bytes = new w.Uint8Array(64);
        for (let i = 0; i < 64; i++) bytes[i] = sHex.charCodeAt(i);
        outs.push({ id, amount: 1, B_: C.blindMessage(bytes, BigInt('0x' + rHex)).B_.toHex(true) });
      }
      const call = (path, body) => {
        const t = String(mint.handle({ url: url + path, method: 'POST', body: JSON.stringify(body) }));
        if (!/^200/.test(t)) throw new Error(path + ': ' + t);
        return JSON.parse(t.slice(t.indexOf('\n') + 1));
      };
      const q = call('/v1/mint/quote/bolt11', { amount: outs.length, unit: 'sat' });
      call('/v1/mint/bolt11', { quote: q.quote, outputs: outs });
    }
    const book = c.phone.counters.get(PHONE_WORDS) || new Map();
    c.phone.counters.set(PHONE_WORDS, book);
    const key = [...book.keys()].find((k) => k.toLowerCase() === id.toLowerCase()) || id;
    book.set(key, Math.max(Number(book.get(key)) || 0, to));
  };
  // a new phone with the same words, on `c`'s mint objects; the scan of `urls` and its candidate
  const newPhone = async (c, urls, more) => {
    const d = page(Object.assign({ mints: {}, words: OTHER }, more || {}));
    for (const u of urls) d.mints[u] = c.mints[u];
    d.phone.hooks.enter = () => PHONE_WORDS;
    const cand = await d.W.enterSeedNative();
    noBooks(d, 'restored, not received');
    return { d, cand };
  };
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
    // bounded (review N4): 200 pieces at a mint, 100,000 characters in all; and it can be let go
    const raw = c.storage.getItem('foxy.cashu.unproved.aside') || '';
    if (raw.length > 100000 || aside[0].count > 200) return 'the record holds ' + aside[0].count + ' pieces in ' + raw.length + ' characters';
    if (c.W.clearUnprovedAside(N) !== aside[0].count || c.W.unprovedAside().length) return 'not let go';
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
    // a RESTORE of the same mint afterwards is finished: what it sets aside is kept aside already (review N6)
    const again = await d.W.scanSeed(null, [A]);
    if (again[0].partial) return 'a second restore is said not to be finished';
    // the counter moved past the proved pieces, which came last
    const used = await counterOf(c, c.mints[A].id);
    if (await counterOf(d, d.mints[A].id) < used) return 'counter ' + await counterOf(d, d.mints[A].id) + ', the first phone used ' + used;
    return null;
  });

  for (const proves of [true, false]) {
    await test('M1: a mint copying A’s keyset answers made-up signatures (' + (proves ? 'says it proves them' : 'proves nothing')
      + '): A’s counter moves less than a restore’s gap, and A’s later money is found', async () => {
      const X = 'https://x.test';
      const c = page({ mints: { [A]: { fill: 7 }, [X]: { fill: 7, quoteFrom: 900000, dleq: proves ? undefined : false } } });
      await fund(c, A, 100, 2);
      const id = c.mints[A].id;
      const used = await counterOf(c, id);
      const { d, cand } = await newPhone(c, [A, X]);
      madeUp(d, X, 1);
      const rows = await d.W.scanSeed({ candidate: cand }, [A, X]);
      d.rewrite = null;
      await d.W.adoptScan(rows, { candidate: cand, overwrite: true });
      const after = await counterOf(d, id);
      if (after > used + 900) return 'A’s counter moved to ' + after + '; ' + used + ' were used';
      await d.W.connect(A, null, null, { remember: true });
      const inv = await d.W.invoice(700, ''); await d.W.claim(inv.hash);
      const { d: e, cand: c2 } = await newPhone(c, [A]);
      const again = await e.W.scanSeed({ candidate: c2 }, [A]);
      if (again[0].sats !== 900) return 'a later restore from the words finds ' + again[0].sats + ' of 900';
      return null;
    });
  }

  await test('N1, W2: at a mint that proves nothing, a restore finds everything and holds the counter; RESTORE reads as far as the words were read', async () => {
    const c = page({ mints: { [A]: { fill: 7, dleq: false } } });
    await c.W.connect(A, null, null, { remember: true });
    history(c, A, 0, 1500);
    const { d, cand } = await newPhone(c, [A]);
    const rows = await d.W.scanSeed({ candidate: cand }, [A]);
    await d.W.adoptScan(rows, { candidate: cand, overwrite: true });
    if (rows[0].sats !== 1500) return 'found ' + rows[0].sats + ' of 1500';
    const held = await counterOf(d, d.mints[A].id);
    if (held > 900) return 'the counter moved to ' + held + ' on signatures nothing proves';
    // the saved seed's RESTORE reads past the counter, as far as the words were read (CounterStore.reach)
    d.storage.setItem('foxy.cashu.proofs.' + A, '[]');
    const again = await d.W.scanSeed(null, [A]);
    if (again[0].sats !== 1500) return 'a RESTORE of the saved seed finds ' + again[0].sats + ' of 1500';
    return null;
  });

  /* Q3, ACCEPTED by the keeper (2026-11-19, option A): after a restore at a mint that proves nothing, the counter is
   * held 900 past the last proved signature, and that mint's own older signatures past it are cleared only by the skip
   * ladder (10, 50, 100: 160 a session). A receive there is refused "already signed" until the ladder catches up, and its
   * paid quote is kept to be collected later; no one-off outputs. Pinned here so a later change is noticed: a jump
   * would also let a mint copying another's keyset push that mint's counter (W1, Q10). */
  await test('Q3 (accepted): a receive after a restore at a mint that proves nothing waits on the skip ladder, and its quote is kept', async () => {
    const c = page({ mints: { [A]: { fill: 7, dleq: false } } });
    await c.W.connect(A, null, null, { remember: true });
    history(c, A, 0, 1500);
    const { d, cand } = await newPhone(c, [A]);
    const rows = await d.W.scanSeed({ candidate: cand }, [A]);
    await d.W.adoptScan(rows, { candidate: cand, overwrite: true });
    await d.W.connect(A, null, null, { remember: true });
    const inv = await d.W.invoice(50, '');
    let why = '';
    try { await d.W.claim(inv.hash); } catch (e) { why = String((e && e.message) || e); }
    noBooks(d, 'restored; the receive waits');
    const id = d.mints[A].id;
    const counter = await counterOf(d, id);
    if (!/already signed/i.test(why)) return 'the receive was not refused as already signed (' + (why || 'it went through') + '): the accepted behaviour changed';
    // 900, the ladder's 160, and the few outputs each try reserved: nowhere near the 1,500 the mint signed
    if (counter > 900 + 160 + 50) return 'the counter moved to ' + counter + ', past the skip ladder';
    const kept = (d.W.pendingQuotes() || []).some((q) => q && (q.quote === inv.hash || q.hash === inv.hash));
    if (!kept) return 'the paid quote was not kept to be collected later';
    return null;
  });

  await test('W2 (Q2 past the phone’s reach): money a restore from the words could not reach is found by RESTORE of the saved seed', async () => {
    // a mint that proves its signatures (review X1: only proved walks raise the reach)
    const c = page({ mints: { [A]: { fill: 7 } } });
    await c.W.connect(A, null, null, { remember: true });
    history(c, A, 0, 3000);
    const inv = await c.W.invoice(700, ''); await c.W.claim(inv.hash);
    const { d, cand } = await newPhone(c, [A], { candidateMax: 3000 });
    const rows = await d.W.scanSeed({ candidate: cand }, [A]);
    await d.W.adoptScan(rows, { candidate: cand, overwrite: true });
    if (rows[0].sats !== 3000) return 'the restore from the words found ' + rows[0].sats + ' of the 3,000 it can reach';
    const own = await d.W.scanSeed(null, [A]);
    if (own[0].sats !== 3700) return 'a RESTORE of the saved seed finds ' + own[0].sats + ' of 3,700';
    return null;
  });

  await test('X1 (Q12): a mint copying A’s keyset, proving nothing, raises no reach for A’s slot', async () => {
    const X = 'https://x.test';
    const c = page({ mints: { [A]: { fill: 7 }, [X]: { fill: 7, quoteFrom: 900000, dleq: false } } });
    await fund(c, A, 100, 2);
    const { d, cand } = await newPhone(c, [A, X], { candidateMax: 3000 });
    madeUp(d, X, 1);
    const rows = await d.W.scanSeed({ candidate: cand }, [X]);
    d.rewrite = null;
    await d.W.adoptScan(rows, { candidate: cand, overwrite: true });
    noBooks(d, 'restored at a lying mint');
    const reach = Object.fromEntries(d.phone.reach.get(d.phone.keychain.words) || new Map());
    const slot = counterSlot(c.mints[A].id);
    if (reach[slot]) return 'A’s slot was given a reach of ' + reach[slot];
    return null;
  });

  await test('W1 (Q10): a copying mint’s one free “already signed” does not push A’s counter to the walk end it made up', async () => {
    const X = 'https://x.test';
    const c = page({ mints: { [A]: { fill: 7 }, [X]: { fill: 7, quoteFrom: 900000, dleq: false } } });
    await fund(c, A, 100, 2);
    const id = c.mints[A].id;
    const { d, cand } = await newPhone(c, [A, X], { candidateMax: 3000 });
    let refuseOnce = false;
    d.rewrite = (origin, path, method, body) => {
      if (origin !== X) return undefined;
      if (path === '/v1/restore') {
        const outs = (body.outputs || []).slice(0, 100);
        return answer({ outputs: outs.map((x) => ({ id: x.id, amount: 1, B_: x.B_ })), signatures: outs.map((x) => ({ id: x.id, amount: 1, C_: x.B_ })) });
      }
      if (refuseOnce && path === '/v1/mint/bolt11') { refuseOnce = false; return '400\n{"code":10002,"detail":"Blinded Message is already signed."}'; }
      return undefined;
    };
    const rows = await d.W.scanSeed({ candidate: cand }, [X]);
    await d.W.adoptScan(rows, { candidate: cand, overwrite: true });
    await d.W.connect(X, null, null, { remember: true });
    refuseOnce = true;
    try { const inv = await d.W.invoice(50, ''); await d.W.claim(inv.hash); } catch (e) {}
    d.rewrite = null;
    noBooks(d, 'restored at a lying mint');
    const after = await counterOf(d, id);
    if (after > 1000) return 'A’s counter was pushed to ' + after;
    await d.W.connect(A, null, null, { remember: true });
    const inv = await d.W.invoice(700, ''); await d.W.claim(inv.hash);
    const { d: e, cand: c2 } = await newPhone(c, [A]);
    const again = await e.W.scanSeed({ candidate: c2 }, [A]);
    if (again[0].sats !== 900) return 'a later restore from the words finds ' + again[0].sats + ' of 900';
    return null;
  });

  await test('T2: a mint copying A’s keyset, alone in the scan, moves A’s counter less than a restore’s gap', async () => {
    const X = 'https://x.test';
    const c = page({ mints: { [A]: { fill: 7 }, [X]: { fill: 7, quoteFrom: 900000, dleq: false } } });
    await fund(c, A, 100, 2);
    const id = c.mints[A].id;
    const { d, cand } = await newPhone(c, [A, X], { candidateMax: 3000 });
    madeUp(d, X, 1);
    const rows = await d.W.scanSeed({ candidate: cand }, [X]);
    d.rewrite = null;
    await d.W.adoptScan(rows, { candidate: cand, overwrite: true });
    const after = await counterOf(d, id);
    if (after > 900) return 'A’s counter was moved to ' + after;
    await d.W.connect(A, null, null, { remember: true });
    const inv = await d.W.invoice(700, ''); await d.W.claim(inv.hash);
    const { d: e, cand: c2 } = await newPhone(c, [A]);
    const again = await e.W.scanSeed({ candidate: c2 }, [A]);
    if (again[0].sats !== 900) return 'a later restore from the words finds ' + again[0].sats + ' of 900';
    return null;
  });

  await test('T3: a mint answering every restore with no proof holds up no other mint in the scan', async () => {
    const X = 'https://x.test';
    const c = page({ mints: { [A]: { fill: 7 }, [X]: { fill: 9, quoteFrom: 900000 } } });
    await fund(c, A, 100, 2);
    const { d, cand } = await newPhone(c, [X, A], { candidateMax: 3000 });
    madeUp(d, X, 1);
    const order = [];
    await d.W.scanSeed({ candidate: cand }, [X, A], (r) => { if (r.state === 'done') order.push(canon(r.url)); });
    if (order[0] !== A) return 'done in the order ' + order.join(', ');
    return null;
  });

  await test('T4: each mint has its own room for pieces set aside, and the line says when some were left', async () => {
    const mints = ['https://n1.test', 'https://n2.test', 'https://n3.test'];
    const o = { [A]: { fill: 7 } };
    mints.forEach((u, i) => { o[u] = { fill: 20 + i, quoteFrom: 100000 * (i + 1) }; });
    const c = page({ mints: o });
    await fund(c, A, 100, 1);
    const told = [];
    c.W.onSetAside((list) => told.push(...list));
    c.rewrite = (origin, path, method, body) => {
      if (mints.indexOf(origin) < 0 || path !== '/v1/restore') return undefined;
      // (every output it is asked for: the walk's batches are 500 since build 30, BACKLOG 566; this answered 100 of each, which at
      // 500 a batch was 200 in all, no more than the room, and so nothing left over to say)
      const outs = (body.outputs || []).slice(0, 1000);
      return answer({ outputs: outs.map((x) => ({ id: x.id, amount: 1, B_: x.B_ })),
                      signatures: outs.map((x) => ({ id: x.id, amount: 1, C_: x.B_ })) });
    };
    for (const u of mints) {
      const rows = await c.W.scanSeed(null, [u]);
      await c.W.adoptScan(rows, { merge: true });
    }
    const aside = c.W.unprovedAside();
    if (aside.length !== 3 || aside.some((a) => a.count !== 200)) return 'kept: ' + JSON.stringify(aside);
    if (!(told.length === 3 && told.every((t) => t.left > 0))) return 'said: ' + JSON.stringify(told);
    return null;
  });

  await test('N1: at a mint that says it proves its signatures, 5,100 older ones with no proof do not hide the newest money', async () => {
    const c = page({ mints: { [A]: { fill: 7 } } });
    await c.W.connect(A, null, null, { remember: true });
    c.mints[A].dleqIs(false);
    history(c, A, 0, 5100);
    c.mints[A].dleqIs(true);
    const inv = await c.W.invoice(700, ''); await c.W.claim(inv.hash);
    const { d, cand } = await newPhone(c, [A]);
    const rows = await d.W.scanSeed({ candidate: cand }, [A]);
    if (rows[0].sats !== 700) return 'found ' + rows[0].sats + ' of the 700 proved';
    await d.W.adoptScan(rows, { candidate: cand, overwrite: true });
    if (await counterOf(d, d.mints[A].id) < 5100) return 'the counter is ' + await counterOf(d, d.mints[A].id);
    const raw = d.storage.getItem('foxy.cashu.unproved.aside') || '';
    if (raw.length > 100000) return 'the aside record is ' + raw.length + ' characters';
    return null;
  });

  await test('N2: a mint with nothing left keeps its counter when the person keeps another mint’s row', async () => {
    const B = 'https://b.test';
    const c = page({ mints: { [A]: { fill: 7 }, [B]: { fill: 11, quoteFrom: 500000 } } });
    await fund(c, A, 300, 1);
    await c.W.connect(B, null, null, { remember: true });
    history(c, B, 0, 300);
    const { d, cand } = await newPhone(c, [A, B]);
    d.rewrite = (origin, path, method, body) => {   // everything signed at B was spent
      if (origin !== B || path !== '/v1/checkstate') return undefined;
      return '200\n' + JSON.stringify({ states: (body.Ys || []).map((Y) => ({ Y, state: 'SPENT', witness: null })) });
    };
    const rows = await d.W.scanSeed({ candidate: cand }, [A, B]);
    d.rewrite = null;
    await d.W.adoptScan(rows.filter((r) => canon(r.url) === A), { candidate: cand, overwrite: true });
    const after = await counterOf(d, d.mints[B].id);
    if (after < 300) return 'the counter at B is ' + after + ' with 300 used';
    return null;
  });

  await test('N3: a mint with only pieces set aside keeps them when the person keeps another mint’s row', async () => {
    const B = 'https://b.test';
    const c = page({ mints: { [A]: { fill: 7 }, [B]: { fill: 11, quoteFrom: 500000 } } });
    c.mints[A].dleqIs(false);
    await fund(c, A, 500, 2);
    c.mints[A].dleqIs(true);
    await fund(c, B, 300, 1);
    const { d, cand } = await newPhone(c, [A, B]);
    const rows = await d.W.scanSeed({ candidate: cand }, [A, B]);
    await d.W.adoptScan(rows.filter((r) => canon(r.url) === B), { candidate: cand, overwrite: true });
    const aside = d.W.unprovedAside().reduce((t, a) => t + a.amount, 0);
    if (aside !== 1000) return 'kept aside: ' + aside + ' of 1,000';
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

  await test('N5: a mint whose own info named a new address (NUT-06) is walked at that address', async () => {
    const A2 = 'https://a2.test';
    const c = page({ mints: { [A]: { fill: 7, urls: [A, A2] } } });
    await fund(c, A, 100, 3);
    c.mints[A2] = fakeMint(c.window, { fill: 7, quoteFrom: 700000 });
    // the new address is the same mint: it answers the restore as the old one would
    c.rewrite = (origin, path, method, body, text, m) => {
      if (origin !== A2 || path !== '/v1/restore') return undefined;
      return c.mints[A].handle(Object.assign({}, m, { url: A + path }));
    };
    noBooks(c, 'moved');
    c.storage.setItem('foxy.cashu.proofs.' + A, '[]');
    await c.W.connect(A2, null, null, { remember: true });
    const rows = await c.W.scanSeed(null, [A2]);
    if (rows[0].sats !== 300) return 'RESTORE at the new address found ' + rows[0].sats + ' of 300; elsewhere ' + JSON.stringify(rows[0].elsewhere);
    return null;
  });

  await test('T1: a mint naming A’s address as its own (NUT-06) is still not walked on A’s keyset', async () => {
    const B = 'https://b.test';
    const c = page({ mints: { [A]: { fill: 7 }, [B]: { fill: 7, quoteFrom: 900000, urls: [B, A] } } });
    await fund(c, A, 21, 6);
    await c.W.scanSeed(null, [B]);
    const sent = c.asked.filter((x) => x.origin === B && x.path === '/v1/restore').length;
    if (sent) return sent + ' restore request(s) on A’s keyset went to B';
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
    if (after > used + 900) return 'the counter is ' + after + ' after adoption; ' + used + ' were used';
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
