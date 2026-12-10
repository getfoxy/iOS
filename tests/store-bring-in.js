'use strict';
/* store-bring-in.js: the money another version of Foxy left in the old store, brought into the file.
 *
 *     node tests/store-bring-in.js
 *
 * The file is the wallet. Where a phone's native side finds money an older version left in the web view's own store,
 * it puts what that store holds in the file by itself (`foxy.store.bringin`, docs/STORAGE.md "Bringing an old store
 * in"; the iOS app never does: it stops instead), and the page brings it in (build/wallet/09-bring-in.js). Here the
 * page's side, on a real wallet over the stand-in store and a test mint, the record laid in the file as native lays it:
 *
 *   - the two wallets end as one holding exactly the union: every piece of either that the mint honours, each once;
 *   - a piece both hold is held once; a piece the mint calls spent is left out and said on the entry;
 *   - an unclaimed token comes across as the same kind of row, and the claim path takes it;
 *   - history comes across marked as brought in, with no duplicate, and the books add up;
 *   - a mint that does not answer, or a piece it calls pending, writes nothing, and the next try finishes;
 *   - a kill at every batch, relaunched from the file's first N batches, ends in the same one wallet;
 *   - with no native store (a browser) nothing is read as a record and nothing is written.
 */
const store = require('./page-store');
const { loadReal, fakeMint, nativePhone, PHONE_WORDS, noBooks } = require('./harness');

const MINT = 'https://m.test';
const PILE = 'foxy.cashu.proofs.' + MINT;
const BRING = 'foxy.store.bringin', BROUGHT = 'foxy.store.broughtin', LEFT = 'foxy.store.broughtleft';
const FP = 'ab'.repeat(16);
const MODES = [3];
let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  if (!good || process.env.FOXY_VERBOSE) console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ': ' + detail : ''));
  if (!good) failed += 1; else passed += 1;
};
const settle = async (n) => { for (let i = 0; i < (n || 300); i++) await new Promise((r) => setTimeout(r, 0)); };

/* A page on the phone `o.phone` (its counters and lock keys carried), at the mint `o.mint`, its store `o.storage`. `o.net`
 * says what a request to the mint meets: 'down' (no answer), or a function of the message that may answer instead. */
function page(o) {
  const phone = nativePhone({ words: o.words || PHONE_WORDS });
  if (o.phone) { phone.counters = o.phone.counters; phone.locks = o.phone.locks; }
  let mint = o.mint || null;
  const net = { down: false, over: null };
  const answer = (w, id, text, err) => setTimeout(() => w.FoxyWallet && w.FoxyWallet._scanResult(id, text, err), 0);
  if (o.killAt) store.next({ killAt: o.killAt });
  else store.next({});
  const ctx = loadReal({
    storage: o.storage,
    bridge: (w, m) => {
      if (m.action === 'mintRequest') {
        if (net.down) return answer(w, m.id, null, 'the mint did not answer');
        const said = net.over && net.over(m);
        return answer(w, m.id, said || mint.handle(m));
      }
      if (m.action === 'log') return undefined;
      const got = phone.answer(w, m);
      if (!got) return m.id ? answer(w, m.id, null, 'not in this test') : undefined;
      return Promise.resolve(got).then((r) => answer(w, m.id, r[0], r[1]));
    },
    before: (w) => { phone.attach(w); if (!mint) mint = fakeMint(w, { p2pk: true }); },
  });
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  ctx.mint = mint;
  ctx.phone = phone;
  ctx.net = net;
  ctx.native = ctx.window.__foxyNative ? ctx.window.__foxyNative() : null;
  return ctx;
}

const read = (ctx, k, d) => { try { const v = JSON.parse(ctx.storage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
const sum = (l) => (l || []).reduce((n, p) => n + Number(p.amount), 0);
const secrets = (l) => (l || []).map((p) => p.secret);
/* Every key and value, by key: the order a store lists its keys in is not part of what it holds (the store's reserve,
 * which the page keeps and the file never does since PERF-APP-03, is made again at launch after the rows it was read with). */
/* Every key of the wallet, but the money journal's (Build 33, build/wallet/08p-journal.js): the journal records each question
 * asked of the mint, answered or not, by design, and says nothing of the wallet's money. */
function every(ctx) {
  const o = {};
  const keys = [];
  for (let i = 0; i < ctx.storage.length; i++) { const k = ctx.storage.key(i); if (k !== 'foxy.journal' && k.indexOf('foxy.journal.') !== 0) keys.push(k); }
  for (const k of keys.sort()) o[k] = ctx.storage.getItem(k);
  return o;
}

/* A piece spent at the mint behind every wallet's back: melted for a 2-sat invoice with no change asked. */
function spendAtMint(mint, p) {
  const q = JSON.parse(mint.handle({ url: MINT + '/v1/melt/quote/bolt11', method: 'POST',
    body: JSON.stringify({ request: 'lnbc20n1pvjluezpp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypq', unit: 'sat' }) }).split('\n').slice(1).join('\n'));
  const r = mint.handle({ url: MINT + '/v1/melt/bolt11', method: 'POST', body: JSON.stringify({ quote: q.quote, inputs: [p], outputs: [] }) });
  if (!/^200/.test(r)) throw new Error('the test could not spend a piece: ' + r);
}

/* The two wallets, made on one phone (the same words) at one mint:
 *   - the old store's: everything the wallet held after two receives and a token it was paid, which it kept unclaimed;
 *   - the file's: the same wallet's first receive only, its pile cut to part of the pieces (one of them is in both).
 * One piece of the old store's is spent at the mint since. Answers what each holds, and the record as native lays it. */
async function twoWallets() {
  store.setMode(2);
  // a payer at the same mint, on other words: the token kept unclaimed in the old store
  const payer = page({ words: 'legal winner thank year wave sausage worth useful legal winner thank yellow' });
  noBooks(payer, 'a payer that only makes a token for the old store');
  await payer.W.connect(MINT, { remember: true });
  for (let i = 0; i < 4; i++) {
    const pinv = await payer.W.invoice(4000, '');
    await payer.W.claim(pinv.hash);
  }
  // pieces of other words, which the old wallet imported (a restore cannot rebuild them): one of them spent since
  const importedToken = await payer.W.sendToken(300, { unit: 'sat' });
  const importedPieces = payer.W.tokenInfo(importedToken.token).proofs.map((p) => ({ id: p.id, amount: Number(p.amount), secret: p.secret, C: p.C }));

  const a = page({ mint: payer.mint });
  noBooks(a, 'the wallet the two stores are cut from');
  await a.W.connect(MINT, { remember: true });
  const i1 = await a.W.invoice(1000, '');
  await a.W.claim(i1.hash);
  const afterFirst = every(a);
  const i2 = await a.W.invoice(300, '');
  await a.W.claim(i2.hash);
  await settle(50);
  const oldAll = every(a);
  const ownPile = read(a, PILE, []);
  const importedSpent = importedPieces.slice().sort((x, y) => y.amount - x.amount)[0];
  spendAtMint(a.mint, importedSpent);
  const oldPile = ownPile.concat(importedPieces);
  oldAll[PILE] = JSON.stringify(oldPile);
  oldAll['foxy.cashu.imported'] = JSON.stringify(importedPieces.map((p) => p.secret));
  const firstPile = JSON.parse(afterFirst[PILE]);
  // the file holds the first receive's pieces but its largest, and the old store all of both
  const sorted = firstPile.slice().sort((x, y) => Number(y.amount) - Number(x.amount));
  const filePile = sorted.slice(1);
  const both = filePile[0];
  // one piece only the old store holds, from the second receive, spent since by somebody else
  const second = ownPile.filter((p) => !secrets(firstPile).includes(p.secret)).sort((x, y) => Number(y.amount) - Number(x.amount));
  const spent = second[0];
  spendAtMint(a.mint, spent);
  /* one piece the file holds outside its pile, in a token it made and has not handed over: the old store holds it in its
   * pile (a restore there found it unspent). It is the file's already, never added to the pile */
  const sent = filePile[1];
  const fileKept = filePile.filter((p) => p !== sent);
  const file = Object.assign({}, afterFirst, { [PILE]: JSON.stringify(fileKept) });
  const sentToken = a.window.CashuTS.getEncodedToken({ mint: MINT, unit: 'sat',
    proofs: [{ id: sent.id, amount: Number(sent.amount), secret: sent.secret, C: sent.C }] });
  file['foxy.cashu.outtoken'] = JSON.stringify({ token: sentToken, sats: Number(sent.amount), unit: 'sat', mint: MINT,
    hash: 'sent-not-handed', at: Date.now(), swapped: true });
  // the old store's log: its own two receives (the first alike in the file) and a row of its own
  const oldLog = read(a, 'foxy.cashu.log', []).concat([{ at: 1700000000, dir: 'in', sats: 5, memo: 'a row only that wallet wrote', hash: 'only-old-1' }]);
  const items = Object.keys(oldAll).filter((k) => k.indexOf('foxy.') === 0 && k.indexOf('foxy.store.') !== 0 && k !== 'foxy.schema')
    .sort().map((k) => [k, oldAll[k]]);
  const put = (k, v) => { const i = items.findIndex((x) => x[0] === k); if (i >= 0) items[i][1] = v; else items.push([k, v]); };
  put('foxy.cashu.log', JSON.stringify(oldLog));
  // a value of the old wallet's own under a name the file holds another value under (a setting): kept aside, never over
  put('foxy.rail.default', JSON.stringify('onchain'));
  file['foxy.rail.default'] = JSON.stringify('lightning');
  // a value kept as plain text, not JSON, which the file lacks: carried as it was, character for character
  put('foxy.tap.auto', 'off');
  delete file['foxy.tap.auto'];
  // keys an older store made ahead for requests, of another seed: never brought in (neon HIGH-05)
  put('foxy.req.lockpool', JSON.stringify([{ pub: '02' + 'cd'.repeat(32), i: 99999 }]));
  delete file['foxy.req.lockpool'];
  // and a held record that holds a piece the file holds already: kept aside, never a second claim on that piece
  put('foxy.cashu.held', JSON.stringify({ 'h-old': { mint: MINT, unit: 'sat', proofs: [both], kind: 'swap' } }));
  // the same for an entry of a list (a melt the old wallet had under way, with that piece)
  put('foxy.cashu.melting', JSON.stringify([{ quote: 'q-old', mint: MINT, unit: 'sat', proofs: [both], at: 1 }]));
  // and the old store's own token not handed over: one record, kept aside whole, never joined field by field into the file's (STR-M3)
  put('foxy.cashu.outtoken', JSON.stringify({ token: 'cashuBold', sats: 7, unit: 'sat', mint: MINT, hash: 'old-sent', at: 1, note: 'old only' }));
  const record = { rounds: [{ fp: FP, at: 1700000100, items }] };
  // what the one wallet must hold: every piece of either the mint honours, once
  const want = new Map();
  fileKept.concat(oldPile).forEach((p) => {
    if (p.secret !== spent.secret && p.secret !== importedSpent.secret && p.secret !== sent.secret) want.set(p.secret, Number(p.amount));
  });
  return { mint: a.mint, phone: a.phone, file, record, want, spent, both, oldLog, filePile: fileKept, oldPile, payer, importedSpent,
           importedPieces, sent };
}

/* The file with the record in it, each time with a token of its own kept unclaimed in the old store (a token is taken
 * once at the mint, so one shared by two runs would be spent for the second). */
async function withRecord(w, record) {
  const paid = await w.payer.W.sendToken(70, { unit: 'sat' });
  const unclaimed = JSON.stringify({ 'paid-1': { token: paid.token, at: Date.now(), amount: 70, unit: 'sat', sats: 70, mint: MINT } });
  const rec = JSON.parse(JSON.stringify(record || w.record));
  rec.rounds.forEach((r) => { r.items = r.items.filter((it) => it[0] !== 'foxy.req.unclaimed'); });
  rec.rounds[rec.rounds.length - 1].items.push(['foxy.req.unclaimed', unclaimed]);
  w.paid = paid;
  return Object.assign({}, w.file, { [BRING]: JSON.stringify(rec) });
}

/* What the one wallet holds after the bring-in: its pile, and nothing in it twice. */
function judge(name, ctx, w) {
  /* The unclaimed token comes across as the same kind of row, and the claim path takes it (on a connect, or at once):
   * either the row is there with its token, or it is gone and its 70 sats are in the pile under an entry of its own. */
  const unc = read(ctx, 'foxy.req.unclaimed', {});
  const rowThere = !!(unc['paid-1'] && unc['paid-1'].token === w.paid.token);
  const all = read(ctx, PILE, []);
  const claimed = all.filter((p) => !w.want.has(p.secret) && p.secret !== w.spent.secret);
  const claimEntry = read(ctx, 'foxy.cashu.log', []).some((e) => e.dir === 'in' && !e.brought && Number(e.sats) === 70);
  ok(rowThere ? claimed.length === 0 : sum(claimed) === 70 && claimEntry, name + ': the unclaimed token is the same kind of row, and the claim path takes it',
    rowThere ? 'row there' : 'row gone, ' + sum(claimed) + ' sat claimed' + (claimEntry ? ' with its entry' : ' with no entry'));
  const pile = all.filter((p) => !claimed.includes(p));
  const ss = secrets(pile);
  ok(new Set(ss).size === ss.length, name + ': no piece twice', ss.length + ' pieces, ' + new Set(ss).size + ' different');
  const got = new Map(pile.map((p) => [p.secret, Number(p.amount)]));
  const missing = [...w.want.keys()].filter((s) => !got.has(s));
  const extra = [...got.keys()].filter((s) => !w.want.has(s));
  ok(!missing.length && !extra.length, name + ': exactly the union the mint honours',
    'missing ' + missing.length + ', extra ' + extra.length + ' (' + sum(pile) + ' sat held)');
  ok(!ss.includes(w.spent.secret), name + ': the spent piece is left out');
  ok(!ss.includes(w.sent.secret), name + ': a piece the file holds in a token it made is not added to the pile again');
  ok(!ss.includes(w.importedSpent.secret), name + ': a spent piece a restore cannot rebuild is out of the pile');
  const pen = read(ctx, 'foxy.cashu.quarantine', []);
  ok(pen.filter((q) => q && q.proof && q.proof.secret === w.importedSpent.secret).length === 1, name + ': and in the quarantine, once');
  const imp = read(ctx, 'foxy.cashu.imported', []);
  ok(w.importedPieces.every((p) => imp.includes(p.secret)), name + ': the imported marks come across with their pieces');
  ok(ctx.storage.getItem('foxy.tap.auto') === 'off', name + ': a plain-text value is carried as it was', String(ctx.storage.getItem('foxy.tap.auto')));
  ok(!String(ctx.storage.getItem('foxy.req.lockpool') || '').includes('cd'.repeat(32)), name + ': an older store’s request keys made ahead are not brought in (neon HIGH-05)');
  ok(ctx.storage.getItem(BRING) === null, name + ': the record is gone');
  ok((read(ctx, BROUGHT, {}) || {}).fp === FP, name + ': the done mark names the old store', ctx.storage.getItem(BROUGHT));
  const log = read(ctx, 'foxy.cashu.log', []);
  const entry = log.filter((e) => /^bring-in-/.test(String(e.hash || '')));
  const shouldAdd = [...w.want.entries()].filter(([s]) => !secrets(w.filePile).includes(s)).reduce((n, [, a]) => n + a, 0);
  const spentSum = Number(w.spent.amount) + Number(w.importedSpent.amount);
  ok(entry.length === 1 && entry[0].sats === shouldAdd && !entry[0].brought, name + ': one entry carries what joined the pile',
    JSON.stringify(entry.map((e) => [e.sats, e.memo])) + ' want ' + shouldAdd);
  ok(entry.length === 1 && entry[0].memo.indexOf(spentSum.toLocaleString('en-US') + ' sats of it was spent already') >= 0,
    name + ': the entry says what was spent already', (entry[0] && entry[0].memo) + ' want ' + spentSum);
  const only = log.filter((e) => e.hash === 'only-old-1');
  ok(only.length === 1 && only[0].brought === true, name + ': a row only the old store had is brought, marked');
  const keys = log.filter((e) => !/^bring-in-/.test(String(e.hash || ''))).map((e) => JSON.stringify(Object.assign({}, e, { brought: undefined })));
  ok(new Set(keys).size === keys.length, name + ': no history row twice');
  ok(read(ctx, 'foxy.rail.default', '') === 'lightning', name + ': a setting of the file stays the file\'s');
  const left = read(ctx, LEFT, {});
  const keptRows = left[FP] && left[FP].rows || {};
  ok(JSON.stringify(keptRows['foxy.rail.default']) === JSON.stringify(['onchain']), name + ': the other value is kept aside');
  const heldNow = read(ctx, 'foxy.cashu.held', {});
  ok(!heldNow['h-old'] && !!keptRows['foxy.cashu.held/h-old'], name + ': a record holding a piece the file holds is kept aside, not carried');
  const out = read(ctx, 'foxy.cashu.outtoken', {});
  ok(out.hash === 'sent-not-handed' && out.note === undefined && keptRows['foxy.cashu.outtoken'] && keptRows['foxy.cashu.outtoken'][0].hash === 'old-sent',
    name + ': STR-M3 a token record stays whole, the other kept aside whole', JSON.stringify(out).slice(0, 120));
  const melts = read(ctx, 'foxy.cashu.melting', []);
  ok(!melts.some((m) => m && m.quote === 'q-old') && (keptRows['foxy.cashu.melting'] || []).some((m) => m.quote === 'q-old'),
    name + ': and an entry of a list holding one', JSON.stringify(melts).slice(0, 80));
}

async function main() {
  const w = await twoWallets();
  for (const mode of MODES) {
    store.setMode(mode);
    const M = 'mode ' + mode;

    // the old store with money over the file, brought in whole
    {
      const c = page({ storage: await withRecord(w), mint: w.mint, phone: w.phone });
      await c.W.connect(MINT, { remember: true });
      ok(c.W.bringInWaiting() === true, M + ': the record is seen as waiting');
      const r = await c.W.bringIn();
      await settle(50);
      ok(r && r.done === true, M + ': brought in', JSON.stringify(r));
      judge(M + ', the old store over the file', c, w);
      ok(c.W.bringInWaiting() === false, M + ': nothing waits after');
      // the claim path takes the unclaimed token it brought, if it has not already
      await c.W.claimUnclaimed();
      await settle(100);
      const unc = read(c, 'foxy.req.unclaimed', {});
      const bal = Math.round(Number(await c.W.balanceSats()) || 0);
      const want = [...w.want.values()].reduce((n, a) => n + a, 0) + 70;
      ok(!unc['paid-1'] && bal === want, M + ': the brought unclaimed token is claimed by the claim path', bal + ' sat, want ' + want);
      ok(c.native.violations.length === 0, M + ': nothing left before its write was durable', c.native.violations.join('; '));
      // a second run finds nothing to do and changes nothing
      const snap = JSON.stringify(every(c));
      const again = await c.W.bringIn();
      ok(again.done === false && JSON.stringify(every(c)) === snap, M + ': run again, nothing changes');
    }

    /* a file with no token record of its own, and the old store's holding a piece the file holds: the record is kept
     * aside whole, never put in the file field by field with its token taken out (STR-M3) */
    {
      const storage = await withRecord(w);
      delete storage['foxy.cashu.outtoken'];
      const rec = JSON.parse(storage[BRING]);
      const enc = (ps) => w.payer.window.CashuTS.getEncodedToken({ mint: MINT, unit: 'sat',
        proofs: ps.map((p) => ({ id: p.id, amount: Number(p.amount), secret: p.secret, C: p.C })) });
      const oldOut = { token: enc([w.both]), sats: Number(w.both.amount), unit: 'sat', mint: MINT, hash: 'old-sent-both', at: 1 };
      rec.rounds.forEach((r) => { r.items = r.items.map((it) => (it[0] === 'foxy.cashu.outtoken' ? [it[0], JSON.stringify(oldOut)] : it)); });
      storage[BRING] = JSON.stringify(rec);
      const c = page({ storage, mint: w.mint, phone: w.phone });
      await c.W.connect(MINT, { remember: true });
      const r = await c.W.bringIn();
      await settle(50);
      ok(r && r.done === true, M + ', STR-M3 blank file: brought in', JSON.stringify(r));
      const out = c.storage.getItem('foxy.cashu.outtoken');
      const keptRows = (read(c, LEFT, {})[FP] || {}).rows || {};
      const kept = keptRows['foxy.cashu.outtoken'] || [];
      ok(out === null && kept.length === 1 && kept[0].hash === 'old-sent-both' && kept[0].token === oldOut.token,
        M + ', STR-M3 blank file: a token record holding a piece the file holds is kept aside whole, nothing of it put',
        'file: ' + String(out).slice(0, 80) + '; aside: ' + JSON.stringify(Object.keys(keptRows).filter((k) => /outtoken/.test(k))));
    }

    // a mint that does not answer: nothing written, and the next try (the mint back) finishes
    {
      const c = page({ storage: await withRecord(w), mint: w.mint, phone: w.phone });
      await c.W.connect(MINT, { remember: true });
      const before = JSON.stringify(every(c));
      c.net.down = true;
      const r = await c.W.bringIn();
      await settle(50);
      ok(r.done === false, M + ', mint down: not brought in', JSON.stringify(r));
      ok(JSON.stringify(every(c)) === before, M + ', mint down: nothing written, not half of it');
      c.net.down = false;
      const r2 = await c.W.bringIn();
      await settle(50);
      ok(r2.done === true, M + ', mint back: brought in', JSON.stringify(r2));
      judge(M + ', after the mint came back', c, w);
    }

    // a piece the mint says is still being spent: nothing written until it says what became of it
    {
      const c = page({ storage: await withRecord(w), mint: w.mint, phone: w.phone });
      await c.W.connect(MINT, { remember: true });
      const C = c.window.CashuTS;
      const yOf = (s) => C.hashToCurve(new c.window.Uint8Array(Buffer.from(String(s), 'utf8'))).toHex(true);
      const pendingY = yOf(w.oldPile.find((p) => p.secret !== w.spent.secret && p.secret !== w.importedSpent.secret && p.secret !== w.sent.secret && !secrets(w.filePile).includes(p.secret)).secret);
      c.net.over = (m) => {
        if (!/\/v1\/checkstate$/.test(m.url)) return null;
        const real = w.mint.handle(m);
        const body = JSON.parse(real.split('\n').slice(1).join('\n'));
        body.states.forEach((s) => { if (s.Y === pendingY) s.state = 'PENDING'; });
        return '200\n' + JSON.stringify(body);
      };
      const before = JSON.stringify(every(c));
      const r = await c.W.bringIn();
      ok(r.done === false && /being spent/.test(r.why || ''), M + ', a piece pending: waits', JSON.stringify(r));
      ok(JSON.stringify(every(c)) === before, M + ', a piece pending: nothing written');
      c.net.over = null;
      const r2 = await c.W.bringIn();
      ok(r2.done === true, M + ', the piece settled unspent: brought in');
      judge(M + ', after the pending piece', c, w);
    }

    // a mint that answers but leaves one piece out of its answer: nothing written, and said as the mint's
    {
      const c = page({ storage: await withRecord(w), mint: w.mint, phone: w.phone });
      await c.W.connect(MINT, { remember: true });
      c.net.over = (m) => {
        if (!/\/v1\/checkstate$/.test(m.url)) return null;
        const body = JSON.parse(w.mint.handle(m).split('\n').slice(1).join('\n'));
        body.states[0].state = '';
        return '200\n' + JSON.stringify(body);
      };
      const before = JSON.stringify(every(c));
      const r = await c.W.bringIn();
      ok(r.done === false && /did not say/.test(r.why || ''), M + ', a piece left out of the mint\'s answer: not brought in, said', JSON.stringify(r));
      ok(JSON.stringify(every(c)) === before, M + ', a piece left out of the mint\'s answer: nothing written');
      c.net.over = null;
      const r2 = await c.W.bringIn();
      ok(r2.done === true, M + ', the mint answering whole: brought in');
      judge(M + ', after a partial answer', c, w);
    }

    // two rounds (the old store back twice), the second holding the first's pieces again: each piece once
    {
      const second = { fp: FP, at: 1700000200, items: w.record.rounds[0].items.filter((it) => it[0] === PILE || it[0] === 'foxy.cashu.log') };
      const first = Object.assign({}, w.record.rounds[0], { fp: 'cd'.repeat(16) });
      const c = page({ storage: await withRecord(w, { rounds: [first, second] }), mint: w.mint, phone: w.phone });
      await c.W.connect(MINT, { remember: true });
      const r = await c.W.bringIn();
      ok(r.done === true, M + ', two rounds: brought in');
      judge(M + ', two rounds', c, w);
    }

    // a store that will not take the batch: nothing of it lands, the record stays, and the next try finishes
    {
      const c = page({ storage: await withRecord(w), mint: w.mint, phone: w.phone });
      await c.W.connect(MINT, { remember: true });
      const S = c.window.FoxyStore;
      const realSet = S.setItem;
      let refuse = true;
      S.setItem = function (k, v) {
        if (refuse && k === 'foxy.cashu.log') { const e = new Error('full'); e.name = 'QuotaExceededError'; throw e; }
        return realSet.call(this, k, v);
      };
      const before = JSON.stringify(every(c));
      const r = await c.W.bringIn();
      await settle(50);
      ok(r.done === false, M + ', a write refused: not brought in', JSON.stringify(r));
      ok(JSON.stringify(every(c)) === before, M + ', a write refused: every write before it taken back, the record kept');
      refuse = false;
      const r2 = await c.W.bringIn();
      await settle(50);
      ok(r2.done === true, M + ', room again: brought in');
      judge(M + ', after a refused write', c, w);
    }

    // a kill at every batch of the bring-in, the app opened again from the file's first N batches: the same one wallet
    {
      const whole = page({ storage: await withRecord(w), mint: w.mint, phone: w.phone });
      await whole.W.connect(MINT, { remember: true });
      const from = whole.native.batches.length;
      await whole.W.bringIn();
      await settle(100);
      const total = whole.native.batches.length;
      ok(total > from, M + ': the bring-in is a batch of its own', from + ' to ' + total);
      let kills = 0;
      for (let n = 0; n <= total; n++) {
        for (const lose of [false, true]) {
          const k = page({ storage: await withRecord(w), mint: w.mint, phone: w.phone, killAt: { n, lose } });
          let done = false;
          (async () => { await k.W.connect(MINT, { remember: true }); await k.W.bringIn(); })().then(() => { done = true; }, () => { done = true; });
          for (let i = 0; i < 4000 && !done && !k.native.killed; i++) await new Promise((r) => setTimeout(r, 0));
          await settle(50);
          if (!k.native.killed) continue;
          kills += 1;
          const found = k.native.kill();
          const back = page({ storage: Object.fromEntries(found.file), mint: w.mint, phone: w.phone });
          const name = M + ', killed at batch ' + n + (lose ? ' with the answer lost' : '');
          const half = back.storage.getItem(BRING) !== null && back.storage.getItem(BROUGHT) !== null;
          ok(!half, name + ': the file holds the record or the done mark, never both');
          await back.W.connect(MINT, { remember: true });
          if (back.W.bringInWaiting()) await back.W.bringIn();
          await settle(50);
          judge(name, back, w);
          ok(k.native.violations.length === 0 && back.native.violations.length === 0, name + ': the file always a prefix');
        }
      }
      console.log(M + ': the bring-in killed at every batch and relaunched ' + kills + ' times');
      ok(kills >= 2, M + ': killed at least at the bring-in\'s own batch', String(kills));
    }
  }

  /* What a store-only launch carries as rows that are not money (WebStore.swift, `Leftovers.carried`): a keeper's open
   * cashier code and the lock key a late payment is opened with join the file, and a load put onto a card, whose token
   * stays on its note for a lost card's take-back, is not said as a sent token nobody claimed (red team 2026-11-19, S7
   * and S8). */
  {
    store.setMode(3);
    const load = await w.payer.W.sendToken(40, { unit: 'sat' });
    const sent = await w.payer.W.sendToken(30, { unit: 'sat' });
    const exp = Math.floor(Date.now() / 1000) + 60 * 3600;
    const pass = { id: '0123456789abcdef', lock: '02' + 'a'.repeat(64), to: 'nprofile1' + 'q'.repeat(60), exp, made: Date.now() - 3600000, mint: MINT, unit: 'sat' };
    const lockRow = { i: 40, pub: '02' + 'a'.repeat(64) };
    const items = [
      ['foxy.cashu.outtoken', JSON.stringify({ token: load.token, sats: 40, unit: 'sat', mint: MINT, hash: 'card-load-1', at: Date.now() })],
      ['foxy.req.lockkeys', JSON.stringify({ 'till-0123456789abcdef': lockRow })],
      ['foxy.till.passes', JSON.stringify([pass])],
      ['foxy.txmeta', JSON.stringify({ 'card-load-1': { to: 'card', token: load.token }, 'sent-1': { to: 'ecash', token: sent.token } })],
      // an invoice whose time ran out, carried after its mint was silent a week (third review, T4)
      ['foxy.cashu.quotes', JSON.stringify([{ quote: 'q-old-1', mint: 'https://slow.test', amount: 21, unit: 'sat', expiry: Math.floor(Date.now() / 1000) - 86400 }])],
    ];
    const file = Object.assign({}, w.file, { [BRING]: JSON.stringify({ rounds: [{ fp: 'ef'.repeat(16), at: 1700000300, items }] }) });
    const c = page({ storage: file, mint: w.mint, phone: w.phone });
    await c.W.connect(MINT, { remember: true });
    const r = await c.W.bringIn();
    await settle(50);
    ok(r && r.done === true, 'carried rows: brought in', JSON.stringify(r));
    ok(r && r.tokens === 1, 'carried rows: the sent token is said, the card\'s load is not', JSON.stringify(r && { tokens: r.tokens }));
    ok(r && r.oldInvoices === 1 && r.invoices === 0, 'carried rows: an invoice whose time ran out is said apart, as one that may have been paid',
      JSON.stringify(r && { invoices: r.invoices, oldInvoices: r.oldInvoices }));
    const passes = read(c, 'foxy.till.passes', []);
    ok(passes.length === 1 && passes[0].id === pass.id, 'carried rows: the keeper\'s open cashier code is in the wallet', JSON.stringify(passes));
    const keys = read(c, 'foxy.req.lockkeys', {});
    ok(!!keys['till-0123456789abcdef'] && keys['till-0123456789abcdef'].i === 40, 'carried rows: its lock key is in the wallet', JSON.stringify(keys));
  }

  /* A card's own rows, carried from the old store (red team 2026-11-22, STR-C4): joined card by card and piece by piece,
   * the file's own fields and pieces kept, a card set up again here (another refund key) kept as the file has it. */
  {
    store.setMode(3);
    const K1 = '02' + 'c'.repeat(64), K2 = '02' + 'd'.repeat(64), K3 = '02' + 'f'.repeat(64);
    const n = (c) => c.repeat(64);
    const pc = (amount, C) => ({ keyset: '00ab', amount, C, date: 1787000000, k: '02ab', rk: '02ac' });
    const oldCards = {
      [K1]: { refundKey: '02' + 'e'.repeat(64), refundIndex: 3, unit: 'sat', seen: 1, pieces: { [n('1')]: pc(8, '02a1'), [n('2')]: pc(4, '02a2') } },
      [K2]: { refundKey: '02' + 'e'.repeat(64), refundIndex: 4, unit: 'sat', pieces: { [n('3')]: pc(2, '02a3') } },
      [K3]: { refundKey: '02' + '9'.repeat(64), refundIndex: 5, unit: 'sat', pieces: { [n('5')]: pc(16, '02a5') } },
    };
    const fileCards = {
      [K1]: { refundKey: '02' + 'e'.repeat(64), refundIndex: 3, unit: 'sat', seen: 2, pieces: { [n('2')]: Object.assign(pc(4, '02a2'), { left: true }), [n('4')]: pc(1, '02a4') } },
      [K3]: { refundKey: '02' + '8'.repeat(64), refundIndex: 9, unit: 'sat', pieces: { [n('6')]: pc(32, '02a6') } },
    };
    const lp = (amount, C) => ({ keyset: '00ab', amount, C, date: 1787000000 });
    const oldLoaded = { [K1]: { at: 10, order: [n('1'), n('2')], pieces: { [n('1')]: lp(8, '02a1'), [n('2')]: lp(4, '02a2') } } };
    const fileLoaded = { [K1]: { at: 20, order: [n('4')], pieces: { [n('4')]: lp(1, '02a4') } } };
    const oldSeen = { [K1]: { at: 1, sat: 12, v: '2.3' }, [K2]: { at: 1, sat: 2, v: '2.3' } };
    const fileSeen = { [K1]: { at: 5, sat: 5, v: '2.3' } };
    const items = [['foxy.flashcard.cards', JSON.stringify(oldCards)], ['foxy.flashcard.loaded', JSON.stringify(oldLoaded)], ['foxy.flashcard.seen', JSON.stringify(oldSeen)]];
    const file = Object.assign({}, w.file, {
      'foxy.flashcard.cards': JSON.stringify(fileCards), 'foxy.flashcard.loaded': JSON.stringify(fileLoaded), 'foxy.flashcard.seen': JSON.stringify(fileSeen),
      [BRING]: JSON.stringify({ rounds: [{ fp: 'cd'.repeat(16), at: 1700000400, items }] }),
    });
    const c = page({ storage: file, mint: w.mint, phone: w.phone });
    await c.W.connect(MINT, { remember: true });
    const r = await c.W.bringIn();
    await settle(50);
    ok(r && r.done === true, 'card rows: brought in', JSON.stringify(r));
    const cards = read(c, 'foxy.flashcard.cards', {});
    ok(!!cards[K2] && JSON.stringify(cards[K2]) === JSON.stringify(oldCards[K2]), 'card rows: a card the file lacked joins whole', JSON.stringify(cards[K2]));
    const k1 = cards[K1] || {};
    ok(k1.seen === 2 && Object.keys(k1.pieces || {}).sort().join() === [n('1'), n('2'), n('4')].join(), 'card rows: a card both hold gains the pieces it lacked, by nonce, its own fields kept',
      JSON.stringify(k1));
    ok(k1.pieces && k1.pieces[n('2')] && k1.pieces[n('2')].left === true, 'card rows: a piece both hold is the file\'s own', JSON.stringify(k1.pieces && k1.pieces[n('2')]));
    ok(JSON.stringify(cards[K3]) === JSON.stringify(fileCards[K3]), 'card rows: a card set up again here keeps the file\'s row', JSON.stringify(cards[K3]));
    const left = read(c, LEFT, {});
    ok(JSON.stringify(left).indexOf(n('5')) >= 0, 'card rows: and the old set-up\'s row is kept aside', JSON.stringify(left).slice(0, 200));
    const loaded = read(c, 'foxy.flashcard.loaded', {})[K1] || {};
    ok(JSON.stringify(loaded.order) === JSON.stringify([n('1'), n('2'), n('4')]) && Object.keys(loaded.pieces || {}).length === 3 && loaded.at === 20,
      'card rows: what was put on a card joins by nonce, the older first', JSON.stringify(loaded));
    const seen = read(c, 'foxy.flashcard.seen', {});
    ok(seen[K1] && seen[K1].at === 5 && seen[K2] && seen[K2].sat === 2, 'card rows: a card as last seen: the file\'s kept, one it lacked joins', JSON.stringify(seen));
  }

  /* Build 3: a PAID payout that still names its change's outputs, and a card's swap row with the card's own change, are
   * carried (WebStore.swift `Leftovers.carriedSince3`) rather than stopping the launch: joined by quote and by id, a row
   * the file has already kept as the file has it, the old one kept aside. */
  {
    store.setMode(3);
    const outs = [{ amount: 0, id: '00ab', B_: '02bb' }];
    const oldOut = [{ quote: 'oq1', state: 'PAID', proofs: [], outputs: outs, sats: 5000, mint: MINT, at: 1 },
                    { quote: 'oq2', state: 'PAID', proofs: [], outputs: [], sats: 7000, mint: MINT, at: 2 }];
    const fileOut = [{ quote: 'oq2', state: 'PAID', proofs: [], outputs: [], sats: 7000, mint: MINT, at: 2, feeSats: 3 }];
    const change = { card: '02' + 'c'.repeat(64), forHash: 'h1', date: 1787000000, mint: MINT, outs: [{ amount: 2, B_: '02cd' }] };
    const oldSwaps = [{ id: 'sw1', keyset: '00ab', counter: 4, amounts: [8], digest: 'ff', at: 1, unit: 'sat', change },
                      { id: 'sw2', keyset: '00ab', counter: 9, amounts: [4], digest: 'ee', at: 1, unit: 'sat', change }];
    const fileSwaps = [{ id: 'sw2', keyset: '00ab', counter: 9, amounts: [4], digest: 'ee', at: 5, unit: 'sat' }];
    const items = [['foxy.cashu.onchain.out', JSON.stringify(oldOut)], ['foxy.flashcard.swaps', JSON.stringify(oldSwaps)]];
    const file = Object.assign({}, w.file, {
      'foxy.cashu.onchain.out': JSON.stringify(fileOut), 'foxy.flashcard.swaps': JSON.stringify(fileSwaps),
      [BRING]: JSON.stringify({ rounds: [{ fp: 'ef'.repeat(16), at: 1700000500, items }] }),
    });
    const c = page({ storage: file, mint: w.mint, phone: w.phone });
    await c.W.connect(MINT, { remember: true });
    const r = await c.W.bringIn();
    await settle(50);
    ok(r && r.done === true, 'build 3 carry: brought in', JSON.stringify(r));
    const out = read(c, 'foxy.cashu.onchain.out', []);
    const oq1 = out.find((x) => x.quote === 'oq1') || {};
    ok(JSON.stringify(oq1.outputs) === JSON.stringify(outs) && out.filter((x) => x.quote === 'oq2').length === 1 && (out.find((x) => x.quote === 'oq2') || {}).feeSats === 3,
      'build 3 carry: the PAID payout with its change\'s outputs joins by quote; one the file has stays the file\'s, once', JSON.stringify(out));
    const sw = read(c, 'foxy.flashcard.swaps', []);
    const sw1 = sw.find((x) => x.id === 'sw1') || {};
    const sw2 = sw.filter((x) => x.id === 'sw2');
    ok(JSON.stringify(sw1.change) === JSON.stringify(change) && sw2.length === 1 && sw2[0].at === 5,
      'build 3 carry: the card\'s swap row with its own change joins by id; one the file has stays the file\'s', JSON.stringify(sw));
    ok(JSON.stringify(read(c, LEFT, {})).indexOf('sw2') >= 0, 'build 3 carry: and the old copy of a row the file has is kept aside, not lost', JSON.stringify(read(c, LEFT, {})).slice(0, 200));
  }

  /* Build 33 (review of b33/receive-keys round 2, N1): history brought in is held as every write of it is, 500 payments
   * and the invoice rows apart: 499 of the old store's payments and 40 invoice rows of the file's all stay. */
  {
    store.setMode(3);
    const pay = (i) => ({ hash: 'old-pay-' + i, dir: 'in', sats: 0, feeSats: 0, settled: true, state: 'success', at: 1600000000 - i, mint: MINT, memo: '' });
    const invRowOf = (i) => ({ hash: 'inv-' + String(i).padStart(32, '0'), invoice: 'waiting', dir: 'in', sats: 0, feeSats: 0,
      settled: false, state: 'pending', at: 1800000000 - i, mint: MINT, memo: '' });
    const items = [['foxy.cashu.log', JSON.stringify(Array.from({ length: 499 }, (_, i) => pay(i)))]];
    const file = Object.assign({}, w.file, {
      'foxy.cashu.log': JSON.stringify(Array.from({ length: 40 }, (_, i) => invRowOf(i))),
      [BRING]: JSON.stringify({ rounds: [{ fp: 'ef'.repeat(16), at: 1700000600, items }] }),
    });
    const c = page({ storage: file, mint: w.mint, phone: w.phone });
    await c.W.connect(MINT, { remember: true });
    const r = await c.W.bringIn();
    await settle(50);
    const log = read(c, 'foxy.cashu.log', []);
    const pays = log.filter((e) => /^old-pay-/.test(e.hash)).length;
    const invs = log.filter((e) => e.invoice && /^inv-/.test(e.hash)).length;
    ok(r && r.done === true && pays === 499 && invs === 40, 'history brought in: 499 payments and 40 invoice rows all kept',
      pays + ' payments, ' + invs + ' invoice rows, ' + JSON.stringify(r));
  }

  // STR-H12 / POS-H13: a shop's and a till's rows join sensibly: a sale key the file has keeps the file's row, the older
  // kept aside; one it lacks joins; a tip job joins by id; a carried share the file lacks joins; a shop run joins by shop
  {
    store.setMode(3);
    const sk = (k, paid) => Object.assign({ k: k, n: 'ab'.repeat(16), pass: 'p1', exp: 1, at: 1, amount: 5, unit: 'sat', tip: 0 }, paid ? { paidAt: 9 } : {});
    const items = [
      ['foxy.till.issued', JSON.stringify([sk('02' + 'a'.repeat(64), false), sk('02' + 'b'.repeat(64), false)])],
      ['foxy.till.tips.jobs', JSON.stringify([{ id: 'tip1', cid: '02' + 'c'.repeat(64), unit: 'sat', amount: 50, state: 'due' }])],
      ['foxy.till.tips.carry', JSON.stringify({ x: 7, y: 3 })],
      ['foxy.shop.runs', JSON.stringify({ s1: { pend: {} }, s2: { pend: {} } })],
      ['foxy.shops', JSON.stringify([{ id: 's1' }])],
    ];
    const file = Object.assign({}, w.file, {
      'foxy.till.issued': JSON.stringify([sk('02' + 'a'.repeat(64), true)]),
      'foxy.till.tips.carry': JSON.stringify({ y: 4 }),
      'foxy.shop.runs': JSON.stringify({ s1: { pend: { o: 1 } } }),
      [BRING]: JSON.stringify({ rounds: [{ fp: 'ef'.repeat(16), at: 1700000400, items }] }),
    });
    const c = page({ storage: file, mint: w.mint, phone: w.phone });
    await c.W.connect(MINT, { remember: true });
    const r = await c.W.bringIn();
    await settle(50);
    ok(r && r.done === true, 'till rows: brought in', JSON.stringify(r));
    const issued = read(c, 'foxy.till.issued', []);
    const ofA = issued.filter((x) => x.k === '02' + 'a'.repeat(64));
    ok(ofA.length === 1 && ofA[0].paidAt === 9, 'till rows: a sale key the file has keeps the file\'s row, once', JSON.stringify(issued));
    ok(issued.some((x) => x.k === '02' + 'b'.repeat(64)), 'till rows: a sale key the file lacked joins');
    ok(read(c, 'foxy.till.tips.jobs', []).some((x) => x.id === 'tip1'), 'till rows: a tip still to pass on joins');
    const carry = read(c, 'foxy.till.tips.carry', {});
    ok(carry.x === 7 && carry.y === 4, 'till rows: a share the file lacked joins, the file\'s own stays', JSON.stringify(carry));
    const runs = read(c, 'foxy.shop.runs', {});
    ok(runs.s1 && runs.s1.pend && runs.s1.pend.o === 1 && !!runs.s2, 'shop rows: a collection the file lacked joins, the file\'s own stays', JSON.stringify(runs));
    ok((read(c, 'foxy.shops', []) || []).some((x) => x.id === 's1'), 'shop rows: the shops join');
  }

  // no native store (a browser): a record is never read as one, nothing written
  {
    store.setMode(0);
    const c = page({ storage: await withRecord(w), mint: w.mint, phone: w.phone });
    noBooks(c, 'no native store, with a record laid down by the test');
    await c.W.connect(MINT, { remember: true });
    const before = JSON.stringify(every(c));
    ok(c.W.bringInWaiting() === false, 'no native store: nothing waits');
    const r = await c.W.bringIn();
    ok(r.done === false && JSON.stringify(every(c)) === before, 'no native store: nothing brought, nothing written');
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
