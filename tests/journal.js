'use strict';
/* journal.js — the money journal, its receipts, the archive, and the "did not go" and "spent elsewhere" rows (Build 33).
 *
 *     node tests/journal.js
 *
 * The keeper's rule (2026-12-07): never answer a money question with "we don't know what happened". Each money step is
 * written before it leaves and marked done after (build/wallet/08p-journal.js); a kill between the two leaves an open step
 * that the next launch reports; CLEAR HISTORY keeps the archive; the cap never drops an open step; and no secret is ever
 * written into the journal or the archive: the words, a piece's secret or signature, a token, an unclaimed quote's id.
 *
 * What it runs, by name: the door (`journalBefore`, `journalAfter`, `jTakeRanges` and `jRanges` with `jNoteRange` from `nativeReserve`,
 * `jPathClass`, `jDetail`, `jScrub`, `jHash16`, `jHex`, `quoteRef`, `jNum`, `jGroups`, `jQuoteSeen`, `jInfoSeen`,
 * `J_QUOTE_PATH`, `J_YS_MOST`, `J_BO_MOST`), the Ys once a request has left (`journalLeft`, `jYsByG`, `jYsOrder`, `jYsMore`, `jYsLine`, `ysMsAll`), the writer (`journal`, `jLoadHead`, `jPlace`, `jSaveCur`, `jSaveHead`, `jWrite`, `jRotate`, `jBytesMost` (`_journalBytesMost`),
 * `jBuild`, `jMono`, `jMeasure`, `jFaults`, `jFaultKeys`, `jLastWall`, `J_CLOCK_BACK_MS`, `jHead`, `jCur`, `jCurChars`,
 * `J_HEAD`, `J_CHUNK`, `J_CHUNK_CHARS`), balances (`jBalancesAt`, `jBalancesAll`, `jSnapAfter`, `jAfterDue`), the launch
 * (`journalLaunch`, `jLaunched`), history rows (`journalTx`, `J_INTERNAL_MEMO`, `noteDidNotGo` from 16-sending.js `pay` and 15-receiving.js's sweep, `DNG_WHY`,
 * `noteSpentElsewhere`, `jSpentN`, `journalDrop`, `dropSpentInputs`), the archive (`archiveAdd`, `archiveRow`, `archiveAll`,
 * `aLoadHead`, `aHead`, `aCur`, `aCurChars`, `aChunksMost`, `auditYs`, `archiveHelp`, `A_HEAD`, `A_CHUNK`, `A_CHUNK_CHARS`,
 * `A_HELP_FIELDS`), the reads (`journalAll`, `jMatch`, `journalSnapshots`, `journalHelp`, `jHelpEntry`, `J_HELP_FIELDS`,
 * `journalBooks`), the trim (`journalTrim`, through `trimStore`), and every bridge message through `bridgeAskNow`; a relay's
 * delivery (`journalRelay`) at the end. */
const { funded, page, settle, MINT, PHONE_WORDS } = require('./flashcard-kit');
const { noBooks } = require('./harness');

let failed = 0;
const check = (name, ok, detail) => {
  if (!ok) failed++;
  console.log((ok ? 'ok    ' : 'FAIL  ') + name + (ok || !detail ? '' : '\n      ' + String(detail).slice(0, 600)));
};
const snapshot = (c) => {
  const out = {};
  for (let i = 0; i < c.storage.length; i++) { const k = c.storage.key(i); out[k] = c.storage.getItem(k); }
  return out;
};
const journalText = (c) => {
  let t = '';
  for (let i = 0; i < c.storage.length; i++) {
    const k = c.storage.key(i);
    if (k === 'foxy.journal' || k.indexOf('foxy.journal.') === 0 || k === 'foxy.archive' || k.indexOf('foxy.archive.') === 0) t += c.storage.getItem(k) + '\n';
  }
  return t;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  /* ---- 1: a claim, a payment and a send, each written before and marked done after ---- */
  const A = await funded({}, 20000);
  const W = A.W;
  const quoteIds = [];
  const origFate = (m) => {
    try {
      if (m.url && /\/v1\/mint\/quote\/bolt11$/.test(new URL(m.url).pathname)) return null;
    } catch (e) {}
    return null;
  };
  A.fate = origFate;
  // every claim quote the mint made, on every page, to look for in the journal (section 9)
  for (const c of [A]) quoteIds.push(...JSON.parse(c.storage.getItem('foxy.cashu.log')).filter((r) => r.dir === 'in').map((r) => r.hash));
  await settle();
  let all = W.journalRead();
  check('the launch is in the journal', all.some((e) => e.k === 'launch'), JSON.stringify(all.slice(0, 3)));
  const claimStep = all.filter((e) => e.k === 'step' && e.op === 'mint')[0];
  check('the claim was written as a step, with its quote hashed (qh), never its id', !!claimStep && /^[0-9a-f]{16}$/.test(claimStep.qh || '') && claimStep.q === undefined,
    JSON.stringify(claimStep));
  check('its outputs are named by counter range', !!claimStep && Array.isArray(claimStep.rng) && claimStep.rng.length > 0 && claimStep.rng[0].n === claimStep.no,
    JSON.stringify(claimStep && claimStep.rng));
  const claimDone = all.filter((e) => e.k === 'done' && claimStep && e.of === claimStep.i)[0];
  check('and marked done after, with the mint’s answer', !!claimDone && claimDone.ok === true && claimDone.st === 200 && claimDone.sigs > 0, JSON.stringify(claimDone));
  check('the step came before its done', !!claimDone && claimDone.i > claimStep.i);
  check('the quote was journalled as made, by its hash', all.some((e) => e.k === 'quote' && e.op === 'mintq' && e.qh === claimStep.qh && e.made));
  check('nothing is open once every step is answered', W.journalOpen().length === 0, JSON.stringify(W.journalOpen()));

  // a Lightning payment
  const inv = await W.invoice(1000);
  quoteIds.push(inv.hash);
  await W.pay(inv.bolt11 || inv.request || inv.invoice);
  await settle();
  all = W.journalRead();
  const meltStep = all.filter((e) => e.k === 'step' && e.op === 'melt').pop();
  check('a melt is a step with its quote and the Ys of what it spent', !!meltStep && typeof meltStep.q === 'string' && meltStep.ys.length > 0 && meltStep.ys.length === meltStep.yn
    && meltStep.ys.every((y) => /^0[23][0-9a-f]{64}$/.test(y)), JSON.stringify(meltStep));
  check('with the balance at the mint before it', !!meltStep && meltStep.bal && meltStep.bal.sat > 0, JSON.stringify(meltStep && meltStep.bal));
  const meltDone = all.filter((e) => e.k === 'done' && meltStep && e.of === meltStep.i)[0];
  check('and its done says PAID', !!meltDone && meltDone.ok && meltDone.state === 'PAID', JSON.stringify(meltDone));
  const meltRow = JSON.parse(A.storage.getItem('foxy.cashu.log')).filter((r) => r.hash === meltStep.q)[0];
  check('its history row is in the journal, and its fee as a line of its own', all.some((e) => e.k === 'tx' && e.h === meltStep.q && e.dir === 'out')
    && (!(meltRow && meltRow.feeSats > 0) || all.some((e) => e.k === 'fee' && e.h === meltStep.q && e.amt === meltRow.feeSats)), JSON.stringify(meltRow));
  const forPay = W.journalFor(meltStep.q);
  check('journalFor a payment gives its quote, step, done and row', ['quote', 'step', 'done', 'tx'].every((k) => forPay.some((e) => e.k === k)), forPay.map((e) => e.k).join(','));
  await wait(1700);
  all = W.journalRead();
  check('a balance snapshot is written after the step settles', all.some((e) => e.k === 'snap' && e.why === 'after' && e.m === MINT && e.bal && e.bal.sat > 0));

  // a send (a swap)
  const made = await W.sendToken(500);
  await settle();
  all = W.journalRead();
  const swapStep = all.filter((e) => e.k === 'step' && e.op === 'swap').pop();
  check('a swap is a step with its inputs’ Ys and its retry group', !!swapStep && swapStep.ys.length > 0 && typeof swapStep.g === 'string' && swapStep['try'] === 1, JSON.stringify(swapStep));
  check('and done', all.some((e) => e.k === 'done' && swapStep && e.of === swapStep.i && e.ok));

  /* ---- 2: speed: the write before a step ---- */
  // a send of many pieces: a swap whose step has many Ys to work out
  for (let i = 0; i < 40; i++) await W.sendToken(1 + (i % 3));
  await settle();
  const st = W.journalStats();
  console.log('      speed: ' + st.steps + ' money steps, the entry before each ' + (st.stepMsAll / Math.max(1, st.steps)).toFixed(2) + ' ms on average, '
    + st.stepMsMost + ' ms at most; ' + st.writes + ' journal writes, ' + (st.msAll / Math.max(1, st.writes)).toFixed(2) + ' ms each');
  check('the entry before a money step costs little (' + st.stepMsMost + ' ms at most)', st.steps > 0 && st.stepMsMost < 100, JSON.stringify(st));
  check('journal writes are counted and timed (' + st.writes + ' writes, ' + (st.msAll / Math.max(1, st.writes)).toFixed(2) + ' ms each, longest ' + st.msMost + ' ms)',
    st.writes > 0 && st.msMost < 250, JSON.stringify(st));

  /* ---- 3: a kill between the write and the answer leaves an open step the next launch reports ---- */
  let atKill = null;
  A.fate = (m) => {
    if (m.url && /\/v1\/melt\/bolt11$/.test(new URL(m.url).pathname) && !atKill) { atKill = snapshot(A); }
    return null;
  };
  const inv2 = await W.invoice(700);
  quoteIds.push(inv2.hash);
  await W.pay(inv2.bolt11 || inv2.request || inv2.invoice);
  A.fate = null;
  await settle();
  check('the store was copied as the melt reached the mint', !!atKill);
  // (the head names the chunk being written, which carries the open steps, `o`)
  const killedHead = JSON.parse(atKill['foxy.journal'] || '{"n":0}');
  const killedJournal = JSON.parse(atKill['foxy.journal.' + killedHead.n] || '{}');
  check('at that moment the melt’s step is on disk and open', Object.keys(killedJournal.o || {}).length === 1
    && (killedJournal.e || []).some((e) => e.k === 'step' && e.op === 'melt' && killedJournal.o[e.i] !== undefined), JSON.stringify(killedJournal.o));
  // (launched with no connect: this copy of the wallet asks the mint nothing, so the two copies never both settle the payment)
  const B = page({ storage: atKill, phone: A.phone, sharedMint: A.mint });
  await settle();
  const bAll = B.W.journalRead();
  const killed = bAll.filter((e) => e.k === 'killed');
  const launchB = bAll.filter((e) => e.k === 'launch').pop();
  check('the next launch reports it: a launch naming it open, and a killed line for it', killed.length === 1 && killed[0].op === 'melt' && launchB && launchB.open.length === 1
    && launchB.open[0] === killed[0].of, JSON.stringify({ killed, launchB }));
  check('it is reported once: the next launch says nothing more of it', (() => { B.W._journalRelaunch(); return B.W.journalRead({ kinds: ['killed'] }).length === 1; })());
  check('the launch takes a balance snapshot of each mint', bAll.some((e) => e.k === 'snap' && e.why === 'launch' && e.m === MINT && e.bal.sat > 0));

  /* ---- 4: a refused payment gets a "did not go" row; its money stays ---- */
  const beforeRefuse = await W.balanceSats();
  A.fate = (m) => {
    if (m.url && /\/v1\/melt\/bolt11$/.test(new URL(m.url).pathname)) return '400\n' + JSON.stringify({ code: 20003, detail: 'Lightning payment failed: no route' });
    return null;
  };
  const inv3 = await W.invoice(300);
  let refused = null;
  try { await W.pay(inv3.bolt11 || inv3.request || inv3.invoice); } catch (e) { refused = e; }
  A.fate = null;
  await settle();
  const log = JSON.parse(A.storage.getItem('foxy.cashu.log'));
  const dng = log.filter((r) => r.didNotGo)[0];
  check('the payment was refused', !!refused, refused && refused.message);
  check('a "did not go" row: failed, its quote, its pieces’ Ys and the reason', !!dng && dng.state === 'failed' && dng.failed && dng.quote && dng.ys.length > 0 && /refused/.test(dng.why)
    && dng.sats === 300, JSON.stringify(dng));
  check('the money stayed', await W.balanceSats() === beforeRefuse, (await W.balanceSats()) + ' vs ' + beforeRefuse);
  const refusedStep = W.journalRead({ kinds: ['done'] }).filter((e) => e.code === 20003)[0];
  check('the mint’s raw answer is on the step’s done: status, code and detail', !!refusedStep && refusedStep.st === 400 && /no route/.test(refusedStep.det), JSON.stringify(refusedStep));
  check('and the journal has its dng line', W.journalRead({ kinds: ['dng'] }).length === 1);

  /* ---- 5: CLEAR HISTORY keeps the archive ---- */
  const rowsBefore = JSON.parse(A.storage.getItem('foxy.cashu.log')).length;
  check('history has rows to clear', rowsBefore > 3, String(rowsBefore));
  const rowsAll = JSON.parse(A.storage.getItem('foxy.cashu.log'));
  // (the merge) an invoice's own row (NOT PAID YET, EXPIRED: b33/receive-keys) is no money and is not archived
  const invOwn = rowsAll.filter((r) => r.invoice && /^inv-/.test(String(r.hash || ''))).map((r) => r.hash);
  const hashesBefore = rowsAll.map((r) => r.hash);
  W.clearHistory({});
  await settle();
  const arch = W.archiveRead();
  const left = JSON.parse(A.storage.getItem('foxy.cashu.log')).map((r) => r.hash);
  const taken = hashesBefore.filter((h) => left.indexOf(h) < 0 && invOwn.indexOf(h) < 0);
  check('an invoice\u2019s own row CLEAR HISTORY took is not in the archive (' + invOwn.length + ')',
    invOwn.every((h) => left.indexOf(h) >= 0 || W.archiveFind(h).length === 0), JSON.stringify(invOwn));
  check('every row CLEAR HISTORY took (' + taken.length + ' of ' + rowsBefore + '; sent tokens nobody claimed stay) is in the archive',
    taken.length > 3 && taken.every((h) => W.archiveFind(h).length === 1) && arch.every((r) => r.why === 'clear'), arch.length + ' archived, ' + taken.length + ' taken');
  check('the payment can still be found by its quote', W.archiveFind(meltStep.q).length === 1, JSON.stringify(W.archiveFind(meltStep.q)));
  const archMelt = W.archiveFind(meltStep.q)[0];
  check('with its Ys from the audit trail', !!archMelt && archMelt.yn > 0 && archMelt.ys.length > 0, JSON.stringify(archMelt));
  check('the journal is kept too', W.journalRead({ kinds: ['step'] }).length >= 3);
  W.clearHistory({});
  check('a second CLEAR HISTORY does not empty the archive', W.archiveRead().length >= arch.length);

  /* ---- 6: the history cap sends its oldest rows to the archive ---- */
  const fill = [];
  for (let i = 0; i < 500; i++) fill.push({ at: 1700000000 + i, mint: MINT, dir: 'in', sats: 1, feeSats: 0, settled: false, state: 'failed', failed: true, hash: 'filler-' + i });
  const C = page({ storage: Object.assign(snapshot(A), { 'foxy.cashu.log': JSON.stringify(fill) }), phone: A.phone, sharedMint: A.mint });
  await C.W.connect(MINT, null, null, { remember: true });
  const inv4 = await C.W.invoice(200);
  await C.W.claim(inv4.hash);
  await settle();
  check('a row pushed past the 500-row cap is in the archive', C.W.archiveFind('filler-499').length === 1 && C.W.archiveFind('filler-499')[0].why === 'cap',
    JSON.stringify(C.W.archiveRead({ limit: 3 })));

  /* ---- 7: the cap never drops an open step ---- */
  const D = page({});
  const openId = D.W._journal('step', { op: 'swap', m: MINT, ys: [], yn: 0, ks: [], no: 0 });
  const big = 'x'.repeat(900);
  for (let i = 0; i < 2000; i++) D.W._journal('net', { m: MINT, p: '/v1/keys', err: big });
  const stD = D.W.journalStats();
  check('the journal stays within its cap (' + stD.bytes + ' characters in ' + stD.chunks + ' chunks, at most ' + D.W._journalBytesMost() + ')',
    stD.bytes <= D.W._journalBytesMost() + 4 * 1024 + 1024, JSON.stringify(stD));
  check('and the open step is still there', D.W.journalOpen().some((e) => e.i === openId), JSON.stringify(D.W.journalOpen()));
  D.W._journalRelaunch();
  check('so the next launch still reports it', D.W.journalRead({ kinds: ['killed'] }).some((e) => e.of === openId));

  /* ---- 8: spent elsewhere gets a history row ---- */
  const E = await funded({}, 20000);
  const copy = snapshot(E);
  const F = page({ storage: copy, phone: E.phone, sharedMint: E.mint });
  await F.W.connect(MINT, null, null, { remember: true });
  await F.W.sendToken(15000);
  await settle();
  const invE = await E.W.invoice(15000);
  try { await E.W.pay(invE.bolt11 || invE.request || invE.invoice); } catch (e) { /* not enough left once the spent pieces are out */ }
  await settle();
  const eLog = JSON.parse(E.storage.getItem('foxy.cashu.log'));
  const spentRow = eLog.filter((r) => r.spentElsewhere)[0];
  check('pieces the mint says were spent elsewhere get a history row', !!spentRow && spentRow.dir === 'out' && spentRow.sats > 0 && spentRow.settled && spentRow.ys.length > 0,
    JSON.stringify(eLog.slice(0, 3)));
  check('and a drop line in the journal with the reason', E.W.journalRead({ kinds: ['drop'] }).some((e) => e.why === 'spent elsewhere' && e.amt === (spentRow && spentRow.sats)));

  /* ---- 8b: a fee set later (an on-chain send's chain fee, a top-up fee charged to the row before it) gets its own line ---- */
  {
    const G = page({});
    noBooks(G, 'rows written straight, with no money behind them: only the journal is judged here');
    G.W._logTxTest({ dir: 'out', sats: 5000, feeSats: 3, settled: false, state: 'pending', hash: 'onchain-fee-1', mint: MINT, network: 'ON-CHAIN' });
    G.W._amendTxTest('onchain-fee-1', { settled: true, state: 'success', feeSats: 12 });
    G.W._amendTxTest('onchain-fee-1', { feeSats: 14, topUpFee: 2 });
    G.W._amendTxTest('onchain-fee-1', { memo: 'no fee change' });
    const fees = G.W.journalRead({ kinds: ['fee'] }).filter((e) => e.h === 'onchain-fee-1');
    check('a fee set or changed later is written each time, the row’s whole fee, marked amend; the newest is the row’s fee now',
      fees.length === 3 && fees[0].amt === 3 && !fees[0].amend && fees[1].amt === 12 && fees[1].amend && fees[2].amt === 14 && fees[2].amend,
      JSON.stringify(fees));
  }

  /* ---- 9: no secret in the journal or the archive ---- */
  for (const c of [A, B, C, E, F]) {
    const text = journalText(c);
    const words = PHONE_WORDS.split(' ');
    const hasWords = text.indexOf(PHONE_WORDS) >= 0 || text.indexOf(words.slice(0, 4).join(' ')) >= 0;
    const tokens = /cashu[AB][A-Za-z0-9_-]{10,}/.test(text);
    const secrets = [];
    for (let i = 0; i < c.storage.length; i++) {
      const k = c.storage.key(i);
      if (k.indexOf('foxy.journal') === 0 || k.indexOf('foxy.archive') === 0) continue;
      const v = c.storage.getItem(k) || '';
      for (const m of v.matchAll(/"secret":"([^"]{16,})"/g)) secrets.push(m[1]);
      for (const m of v.matchAll(/"C":"([0-9a-f]{66})"/g)) secrets.push(m[1]);
    }
    const leaked = secrets.filter((s) => text.indexOf(s) >= 0);
    // (A's claim quotes, for A and the pages copied from it: E's mint is another, whose ids repeat A's)
    const quotes = ([A, B, C].indexOf(c) >= 0 ? quoteIds : []).concat(Object.values(JSON.parse(c.storage.getItem('foxy.cashu.quotes') || '[]')).map((q) => q && q.quote).filter(Boolean))
      .concat(JSON.parse(c.storage.getItem('foxy.cashu.log') || '[]').filter((r) => r.dir === 'in' && !/^filler-/.test(r.hash)).map((r) => r.hash));
    const quoteLeak = quotes.filter((q) => q && text.indexOf(q) >= 0);
    check('page ' + 'ABCEF'[[A, B, C, E, F].indexOf(c)] + ': no words, token, piece secret, signature or claim quote id in the journal or archive ('
      + secrets.length + ' secrets and ' + quotes.length + ' quote ids looked for)', !hasWords && !tokens && !leaked.length && !quoteLeak.length,
      JSON.stringify({ hasWords, tokens, leaked: leaked.slice(0, 2), quoteLeak: quoteLeak.slice(0, 2) }));
  }
  // the snapshots, the books' line, the trim under pressure
  const snaps = W.journalSnapshots({ mint: MINT });
  check('journalSnapshots gives balances before steps, after them, and at launch (page B)', ['before', 'after'].every((w) => snaps.some((x) => x.why === w))
    && B.W.journalSnapshots({ mint: MINT }).some((x) => x.why === 'launch'),
    JSON.stringify(snaps.slice(0, 4)));
  check('the books check’s result is written', W.journalBooks({ mint: MINT, unit: 'sat', bal: 100, off: 3, whole: true })
    && W.journalRead({ kinds: ['books'] }).some((e) => e.off === 3 && e.m === MINT));
  check('an archive row for a help request keeps only what may go', Object.keys(W.archiveHelp(Object.assign({ pi: 'x', r: 1 }, W.archiveRead()[0]))).every((k) => k !== 'pi' && k !== 'r'));
  // a relay's delivery, timed (the phone's `nostrSend`, answered by the kit's bridge or refused: either way a line)
  try { await W._journalRelayTest(); } catch (e) { /* refused is a line too */ }
  check('a relay delivery’s time and outcome are written', W.journalRead({ kinds: ['net'] }).some((e) => e.p === 'nostrSend'));
  const help = W.journalHelp({ ref: meltStep.q, around: 5000 });
  check('a help bundle carries no balance and no rate', help.entries.length > 0 && help.entries.every((e) => e.bal === undefined && e.rate === undefined),
    JSON.stringify(help.entries.filter((e) => e.bal !== undefined).slice(0, 1)));
  void made;

  /* ---- 10 (review): a mint's words that repeat a claim's quote id, a row that came in carrying its quote, a clock behind ---- */
  {
    const R = await funded({}, 2000);
    const invR = await R.W.invoice(400);
    const qR = invR.hash;
    R.fate = (m) => {
      const p = new URL(m.url).pathname;
      if (/\/v1\/mint\/bolt11$/.test(p)) return '400\n' + JSON.stringify({ code: 20001, detail: 'quote ' + qR + ' is not paid' });
      if (/\/v1\/mint\/quote\/bolt11\//.test(p) && m.method === 'GET') return '404\n' + JSON.stringify({ detail: 'Unknown quote ' + qR });
      return null;
    };
    try { await R.W.claim(qR); } catch (e) { /* refused */ }
    try { await R.W.nativeRequest({ endpoint: MINT + '/v1/mint/quote/bolt11/' + qR, method: 'GET' }); } catch (e) { /* refused */ }
    R.fate = null;
    await settle();
    R.W._journalFlush();
    check('a claim quote id the mint repeats in its words is kept out of the journal and a help bundle',
      journalText(R).indexOf(qR) < 0 && JSON.stringify(R.W.journalHelp({ from: 0 })).indexOf(qR) < 0
      && R.W.journalRead({ kinds: ['done', 'quote'] }).some((e) => /\[quote\]/.test(e.det || '')),
      JSON.stringify(R.W.journalRead({ kinds: ['done', 'quote'] }).filter((e) => e.det).slice(-2)));
    noBooks(R, 'a row written straight below, with no money behind it');
    R.W._logTxTest({ dir: 'in', sats: 1, feeSats: 0, settled: true, state: 'success', hash: 'claimq-review-1', quote: 'claimq-review-1', mint: MINT });
    R.W.clearHistory({});
    await settle();
    check('a row that came in, carrying its claim quote by name, goes to the archive without it (and is still found by it)',
      journalText(R).indexOf('claimq-review-1') < 0 && R.W.archiveFind('claimq-review-1').length === 1
      && R.W.archiveFind('claimq-review-1').every((r) => r.q === undefined),
      JSON.stringify(R.W.archiveFind('claimq-review-1')));
    R.W._journal('net', { m: MINT, p: '/v1/keys' });
    const realNow = R.window.Date.now.bind(R.window.Date);
    R.window.Date.now = () => realNow() - 600000;
    R.W._journalRelaunch();
    R.window.Date.now = realNow;
    check('a launch with the clock ten minutes behind the last entry writes a clock line',
      R.W.journalRead({ kinds: ['clock'] }).some((e) => e.jump < -500000), JSON.stringify(R.W.journalRead({ kinds: ['clock', 'launch'] }).slice(-2)));
  }

  /* ---- 11 (review, second round): nothing heavy before a request leaves; the cap in bytes; sleep is no clock jump; launch reads little ---- */
  {
    // 3: a swap of 64 pieces, sent twice as a race sends it: no Y is worked out before either copy leaves, and once for both after
    const S = await funded({}, 2000);
    await settle();
    const realCT = S.window.CashuTS;
    let hashed = 0;
    S.window.CashuTS = Object.assign({}, realCT, { hashToCurve: function () { hashed += 1; return realCT.hashToCurve.apply(realCT, arguments); } });
    const crypto = require('crypto');
    const ins = [], outs = [];
    for (let i = 0; i < 64; i++) ins.push({ id: '009a1f293253e41e', amount: 1, secret: crypto.randomBytes(32).toString('hex'), C: '02' + crypto.randomBytes(32).toString('hex') });
    for (let i = 0; i < 64; i++) outs.push({ id: '009a1f293253e41e', amount: 1, B_: '02' + crypto.randomBytes(32).toString('hex') });
    // (at the moment the page posts the request, `FoxyStore.post`: the native store's stand-in may hold it a few turns more, until its batch is durable)
    const atPost = [];
    const sStore = S.window.FoxyStore;
    const sPost = sStore.post;
    sStore.post = function (m) {
      if (m && m.action === 'mintRequest' && /\/v1\/swap$/.test(new URL(m.url).pathname)) {
        const head = JSON.parse(S.storage.getItem('foxy.journal') || '{"n":0}');
        const cur = JSON.parse(S.storage.getItem('foxy.journal.' + head.n) || '{}');
        atPost.push({ hashed, step: (cur.e || []).filter((e) => e.k === 'step').pop() });
      }
      return sPost.apply(this, arguments);
    };
    S.fate = (m) => (/\/v1\/swap$/.test(new URL(m.url).pathname) ? '400\n' + JSON.stringify({ code: 11000, detail: 'not these' }) : null);
    const body = { inputs: ins, outputs: outs };
    const two = [S.W.nativeRequest({ endpoint: MINT + '/v1/swap', method: 'POST', requestBody: body }),
      Promise.resolve().then(() => S.W.nativeRequest({ endpoint: MINT + '/v1/swap', method: 'POST', requestBody: body }))];
    for (const p of two) { try { await p; } catch (e) { /* refused */ } }
    await settle();
    S.W._journalFlush();
    sStore.post = sPost; S.fate = null;
    check('no Y is worked out before a money request leaves, and its step is on disk without them (both raced copies)',
      atPost.length === 2 && atPost.every((x) => x.hashed === 0 && x.step && x.step.yn === 64 && x.step.ys === undefined), JSON.stringify(atPost.map((x) => ({ hashed: x.hashed, yn: x.step && x.step.yn, ys: x.step && x.step.ys && x.step.ys.length }))));
    const ysLines = S.W.journalRead({ kinds: ['ys'] });
    const steps64 = S.W.journalRead({ kinds: ['step'] }).filter((e) => e.yn === 64);
    check('the Ys are worked out once for both copies, after they left, and each step reads with them',
      hashed === 64 && ysLines.length === 2 && steps64.length === 2 && steps64.every((e) => Array.isArray(e.ys) && e.ys.length === 64 && e.ys[0] === realCT.hashToCurve(new TextEncoder().encode(ins[0].secret)).toHex(true))
      && steps64[0].g === steps64[1].g && steps64[1]['try'] === 2, JSON.stringify({ hashed, ysLines: ysLines.length, steps: steps64.map((e) => ({ i: e.i, g: e.g, t: e['try'], ys: e.ys && e.ys.length })) }));
    S.window.CashuTS = realCT;

    // 5: the cap counts bytes: big steps (128 Ys, 64 blinded outputs) stay within it, and an open one is never dropped
    const P = page({});
    const most = P.W._journalBytesMost();
    const bigYs = Array.from({ length: 128 }, (_, i) => '02' + String(i).padStart(64, '0'));
    const bigBo = Array.from({ length: 64 }, (_, i) => '03' + String(i).padStart(64, '0'));
    const openBig = [];
    for (let i = 0; i < 3; i++) openBig.push(P.W._journal('step', { op: 'swap', m: MINT, ys: bigYs, yn: 128, ks: ['00'], no: 64, bo: bigBo }));
    for (let i = 0; i < 120; i++) {
      const id = P.W._journal('step', { op: 'swap', m: MINT, ys: bigYs, yn: 128, ks: ['00'], no: 64, bo: bigBo });
      P.W._journal('done', { of: id, ok: true, st: 200, ms: 5 });
    }
    let kept = 0;
    for (let i = 0; i < P.storage.length; i++) { const k = P.storage.key(i); if (k.indexOf('foxy.journal') === 0) kept += P.storage.getItem(k).length; }
    const openNow = P.W.journalOpen().map((e) => e.i);
    // (one step of this size is about 13 KB: the cap may be passed by the chunk being written and the open steps carried into it)
    check('the journal’s cap counts bytes: 120 big steps keep ' + kept + ' characters, within ' + most + ' and what is open',
      kept <= most + 4 * 14000, JSON.stringify(P.W.journalStats()));
    check('and the open big steps are all still there', openBig.every((id) => openNow.indexOf(id) >= 0), JSON.stringify(openNow));

    // 6: a phone asleep is no clock jump (its monotonic time stops while the wall clock goes on); a clock set back is one
    const Q = page({});
    Q.W._journal('net', { m: MINT, p: '/v1/keys' });
    const qNow = Q.window.Date.now.bind(Q.window.Date);
    const qPerf = Q.window.performance.now.bind(Q.window.performance);
    const frozen = qPerf();
    Q.window.performance.now = () => frozen;
    Q.window.Date.now = () => qNow() + 3600000;
    Q.W._journal('net', { m: MINT, p: '/v1/keys' });
    Q.window.Date.now = qNow;
    Q.window.performance.now = qPerf;
    Q.W._journal('net', { m: MINT, p: '/v1/keys' });
    const clocks = Q.W.journalRead({ kinds: ['clock'] });
    check('an hour asleep writes no clock line', clocks.length === 1 && clocks[0].jump < 0, JSON.stringify(clocks));
    Q.window.Date.now = () => qNow() - 600000;
    Q.W._journal('net', { m: MINT, p: '/v1/keys' });
    Q.window.Date.now = qNow;
    check('the clock set ten minutes back while Foxy runs writes one', Q.W.journalRead({ kinds: ['clock'] }).some((e) => e.jump < -500000),
      JSON.stringify(Q.W.journalRead({ kinds: ['clock'] })));

    // 7: a launch after a kill reads only the chunks the open steps are in
    const L = page({});
    const openL = L.W._journal('step', { op: 'swap', m: MINT, ys: [], yn: 0, ks: [], no: 0 });
    for (let i = 0; i < 300; i++) L.W._journal('net', { m: MINT, p: '/v1/keys', err: 'x'.repeat(300) });
    const chunksL = L.W.journalStats().chunks;
    const store = L.window.FoxyStore;
    const realGet = store.getItem;
    const read = new Set();
    store.getItem = function (k) { if (/^foxy\.journal\.\d+$/.test(String(k))) read.add(String(k)); return realGet.apply(this, arguments); };
    L.W._journalRelaunch();
    store.getItem = realGet;
    check('a launch after a kill reads ' + read.size + ' of ' + chunksL + ' journal chunks: the one being written and the open step’s',
      chunksL > 10 && read.size <= 2 && L.W.journalRead({ kinds: ['killed'] }).some((e) => e.of === openL && e.op === 'swap'), JSON.stringify([...read]));
  }

  console.log(failed ? failed + ' failed' : 'all passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
