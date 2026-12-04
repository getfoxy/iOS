'use strict';
/* speed-build3.js — build 3's network speed items, measured against a phone whose circuits and mint take time.
 *
 *     node tests/speed-build3.js
 *
 *  1B  a Lightning payment whose pile holds pieces that come to the invoice, the reserve and their fee to the sat pays with
 *      them as they are: no split in front of the melt, the same melt, the same reserve and change, the same hold. A pile
 *      with no such set is split as before. A piece spent elsewhere is taken out and the payment made again, once.
 *  1C  an invoice's questions and its claim go on the circuit that made it.
 *  1E  a token the person pastes takes the circuit kept ready; its spent check is still asked, before the swap.
 *  2.6 an invoice's question that goes nowhere is asked again on another circuit after a few seconds, and that circuit is
 *      the invoice's from then on.
 *  2.4 a 429 is asked again 300 to 500 ms later (tests/mint-busy.js holds the rest).
 *
 * The phone is a stub with circuits in it (as tests/circuit-warm.js): a label's first request waits BUILD ms for its circuit,
 * and every request ANSWER ms for the mint. Two of cashu-ts's own fake mints (tests/harness.js `fakeMint`), the wallet as it
 * ships. Each saving is printed in ms, measured here; on a phone over Tor a request is ~0.8-2 s, so the same counts of round
 * trips saved are worth that each. */
const { loadReal, fakeMint, nativePhone, noBooks, PHONE_WORDS } = require('./harness');

const HOME = 'https://home.test';
const OTHER_WORDS = 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong';
let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const canon = (u) => String(u || '').replace(/\/+$/, '');
setTimeout(() => { console.log('WATCHDOG: a scenario never finished'); process.exit(2); }, 240000).unref();

/* A page on HOME. `shared`: another page's mints, so two phones meet at one mint. */
function page(shared, words) {
  const phone = nativePhone({ words: words || PHONE_WORDS });
  let mints = shared || null;
  const lat = { build: 0, answer: 0 };
  const built = new Map();
  let anon = 0;
  const log = [];
  let ctx = null;
  const reply = (w, id, text, err) => setTimeout(() => w.FoxyWallet._scanResult(id, text, err), 0);
  ctx = loadReal({
    bridge: (w, m) => {
      if (m.action === 'mintRequest') {
        const u = new URL(m.url);
        const mint = mints[canon(u.origin)];
        if (!mint) return reply(w, m.id, null, 'no such mint in this test');
        const label = m.circuit || ('anon-' + (++anon));
        if (!built.has(label)) built.set(label, sleep(lat.build));
        let body = null;
        try { body = m.body ? JSON.parse(m.body) : null; } catch (e) { body = null; }
        const row = { at: Date.now(), method: m.method, path: u.pathname, label: m.circuit || '', warm: !!m.warm, body };
        log.push(row);
        if (ctx.hang && ctx.hang(row, label)) return null;
        const answer = lat.answer;
        built.get(label).then(() => sleep(answer)).then(() => {
          const said = ctx.say ? ctx.say(row) : null;
          reply(w, m.id, said || mint.handle(m));
        });
        return null;
      }
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => {
      phone.attach(w);
      if (!mints) mints = { [HOME]: fakeMint(w, { p2pk: true, fill: 7 }) };
    },
  });
  ctx.lat = lat;
  ctx.log = log;
  ctx.mints = mints;
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  ctx.W._spareAfterMs = 1e9;
  return ctx;
}

async function fund(c, sats) {
  await c.W.connect(HOME, null, null, { remember: true });
  const inv = await c.W.invoice(sats, '');
  await c.W.claim(inv.hash);
}
const pile = (c) => JSON.parse(c.storage.getItem('foxy.cashu.proofs.' + HOME) || c.storage.getItem('foxy.cashu.proofs.' + HOME + '/') || '[]');
const amounts = (c) => pile(c).map((p) => Number(p.amount)).sort((a, b) => b - a);
/* An invoice at HOME somebody else made: its record taken off this phone, so nothing here claims it. */
async function theirInvoice(c, sats) {
  const inv = await c.W.invoice(sats, '');
  const left = JSON.parse(c.storage.getItem('foxy.cashu.quotes') || '[]').filter((r) => r.quote !== inv.hash);
  c.storage.setItem('foxy.cashu.quotes', JSON.stringify(left));
  return inv.bolt11;
}
const posts = (c, n, path) => c.log.slice(n).filter((r) => r.method === 'POST' && r.path === path);

async function run() {
  /* ---- 1B: exact pieces, no split ------------------------------------------------------------------------------------- */
  console.log('1B. a Lightning payment with exact pieces');
  const timed = {};
  for (const exact of [false, true]) {
    const c = page();
    const W = c.W;
    await fund(c, 2000);
    const have = amounts(c);
    // two pieces of the pile come to the invoice and the reserve (10) to the sat; the mint charges no input fee
    const two = have.length >= 2 ? have[have.length - 1] + have[have.length - 2] : 0;
    const want = two - 10;
    const bolt11 = await theirInvoice(c, want);
    const before = await W.balanceSats();
    W._meltExactOff = !exact;
    c.lat.build = 200; c.lat.answer = 150;
    const n = c.log.length;
    const t0 = Date.now();
    const paid = await W.pay(bolt11).then((x) => x, (e) => ({ err: e.message }));
    const took = Date.now() - t0;
    timed[exact ? 'exact' : 'split'] = took;
    c.lat.build = 0; c.lat.answer = 0;
    const swaps = posts(c, n, '/v1/swap');
    const melts = posts(c, n, '/v1/melt/bolt11');
    const after = await W.balanceSats();
    const held = JSON.parse(c.storage.getItem('foxy.cashu.melting') || '[]');
    const tag = exact ? 'exact pieces' : 'split (off)';
    ok(!paid.err && !paid.pending, tag + ': the payment went', JSON.stringify(paid));
    ok(melts.length === 1, tag + ': one melt', String(melts.length));
    if (exact) {
      ok(swaps.length === 0, 'exact pieces: no split before the melt', swaps.length + ' swap(s)');
      const ins = (melts[0] && melts[0].body && melts[0].body.inputs) || [];
      ok(ins.length === 2 && ins.reduce((a, p) => a + Number(p.amount), 0) === want + 10, 'exact pieces: the melt spends the two pieces as they are, the invoice and the reserve',
         ins.map((p) => p.amount).join('+'));
      ok((melts[0].body.outputs || []).length > 0, 'exact pieces: the melt still carries blanks for the reserve’s change (NUT-08)', String((melts[0].body.outputs || []).length));
    } else {
      ok(swaps.length === 1, 'off: split as before', swaps.length + ' swap(s)');
    }
    // the fake mint's route costs 2 of the reserve's 10, and the other 8 come back as change
    ok(before - after === want + 2, tag + ': the books close: the invoice and the 2 sats routing cost, the rest of the reserve back as change',
       before + ' - ' + after + ' = ' + (before - after) + ', invoice ' + want);
    ok(held.length === 0, tag + ': no payment left held', JSON.stringify(held.length));
    const hist = (await W.transactions(20)) || [];
    const row = (Array.isArray(hist) ? hist : []).find((h) => h && h.dir === 'out');
    ok(!!row && Number(row.feeSats) === 2, tag + ': the history row says the 2 sats it cost', JSON.stringify(row && { sats: row.sats, feeSats: row.feeSats }));
  }
  ok(timed.split - timed.exact >= 100, '1B saves the split’s round trip', 'split ' + timed.split + ' ms, exact ' + timed.exact + ' ms: '
     + (timed.split - timed.exact) + ' ms saved here, where a request costs 150 ms');

  {
    const c = page();
    const W = c.W;
    await fund(c, 2000);
    // no two pieces and no one piece make 1,013 + 10 here: the pile is cut as before
    const have = amounts(c);
    const makes = (t) => { const pick = []; let left = t; for (const a of have) if (a <= left) { pick.push(a); left -= a; } return left === 0; };
    let want = 1013;
    while (makes(want + 10)) want += 1;
    const bolt11 = await theirInvoice(c, want);
    const n = c.log.length;
    const paid = await W.pay(bolt11).then((x) => x, (e) => ({ err: e.message }));
    ok(!paid.err && posts(c, n, '/v1/swap').length === 1 && posts(c, n, '/v1/melt/bolt11').length === 1,
       'a pile with no exact set is split before the melt, as before', JSON.stringify(paid) + ', pile ' + have.join(','));
  }

  {
    console.log('1B. a piece spent elsewhere');
    const c = page();
    const W = c.W;
    await fund(c, 2000);
    const have = pile(c).slice().sort((a, b) => Number(a.amount) - Number(b.amount));
    const small = have[0], next = have[1];
    const want = Number(small.amount) + Number(next.amount) - 10;
    const bolt11 = await theirInvoice(c, want);
    // `small` spent at the mint by somebody holding the same words elsewhere: a melt of another invoice with it
    const mint = c.mints[HOME];
    const tq = JSON.parse(mint.handle({ url: HOME + '/v1/mint/quote/bolt11', method: 'POST', body: JSON.stringify({ amount: 1, unit: 'sat' }) }).split('\n').slice(1).join('\n'));
    const mq = JSON.parse(mint.handle({ url: HOME + '/v1/melt/quote/bolt11', method: 'POST', body: JSON.stringify({ request: tq.request, unit: 'sat' }) }).split('\n').slice(1).join('\n'));
    if (Number(small.amount) >= mq.amount + mq.fee_reserve) {
      const spentAnswer = mint.handle({ url: HOME + '/v1/melt/bolt11', method: 'POST', body: JSON.stringify({ quote: mq.quote, inputs: [small] }) });
      ok(/^200/.test(spentAnswer), '(the piece is spent at the mint by another wallet)', spentAnswer.slice(0, 60));
    } else {
      // too small to melt alone: spent with its neighbour as a swap with no outputs would be refused, so the test spends both
      const spentAnswer = mint.handle({ url: HOME + '/v1/melt/bolt11', method: 'POST', body: JSON.stringify({ quote: mq.quote, inputs: [small, next] }) });
      ok(/^200/.test(spentAnswer), '(the two pieces are spent at the mint by another wallet)', spentAnswer.slice(0, 60));
    }
    const before = await W.balanceSats();
    const n = c.log.length;
    const paid = await W.pay(bolt11).then((x) => x, (e) => ({ err: e.message }));
    const melts = posts(c, n, '/v1/melt/bolt11');
    ok(!paid.err && !paid.pending, 'the payment went in the end, from what was left', JSON.stringify(paid));
    ok(melts.length === 2, 'two melts on the one quote: the first refused for the spent piece, the second paid', String(melts.length));
    // (no quote was shown, so the second asks one of its own; one shown and still fresh would be paid again: `reuse`)
    // the second melt spends none of the spent pieces, and covers the invoice and the reserve
    const second = (melts[1] && melts[1].body && melts[1].body.inputs) || [];
    const spentNow = new Set([String(small.secret)].concat(Number(small.amount) >= 11 ? [] : [String(next.secret)]));
    ok(second.length > 0 && !second.some((p) => spentNow.has(String(p.secret))) && second.reduce((a, p) => a + Number(p.amount), 0) >= want + 10,
       'the second melt spends none of the spent pieces and covers the invoice and its reserve', second.map((p) => p.amount).join('+'));
    noBooks(c, 'a piece the test spent at the mint behind the page\u2019s back');
    const after = await W.balanceSats();
    const gone = before - after;
    ok(gone >= want + 2 && gone <= want + 2 + Number(small.amount) + Number(next.amount), 'the books: the payment, its cost, and the spent piece(s) out of the pile',
       before + ' - ' + after + ' = ' + gone);
    ok(!pile(c).some((p) => p.secret === small.secret), 'the spent piece is out of the pile');
    ok(JSON.parse(c.storage.getItem('foxy.cashu.melting') || '[]').length === 0, 'nothing left held');
  }

  /* ---- 1C and 2.6: an invoice's circuit ------------------------------------------------------------------------------- */
  console.log('1C. an invoice’s questions and claim on the circuit that made it');
  {
    const c = page(null);
    const W = c.W;
    await W.connect(HOME, null, null, { remember: true });
    const mint = c.mints[HOME];
    c.lat.build = 0; c.lat.answer = 0;
    // invoices wait for a payer (the fake mint pays its own at once unless told: `quotesUnpaid` is per mint, so pay by hand)
    let n = c.log.length;
    const inv = await W.invoice(500, '');
    const made = c.log.slice(n).find((r) => r.method === 'POST' && r.path === '/v1/mint/quote/bolt11');
    n = c.log.length;
    const paidSeen = new Promise((resolve) => {
      const stop = W.watch(inv.hash, (r) => { stop(); resolve(r); }, { pollMs: 50 });
    });
    const got = await paidSeen;
    const polls = c.log.slice(n).filter((r) => r.method === 'GET' && r.path.indexOf('/v1/mint/quote/bolt11/') === 0);
    const claim = c.log.slice(n).find((r) => r.method === 'POST' && r.path === '/v1/mint/bolt11');
    ok(!!got && got.sats === 500, 'the invoice is paid and claimed', JSON.stringify(got));
    ok(!!made && !!made.label && polls.length >= 1 && polls.every((r) => r.label === made.label),
       'its questions go on the circuit that made it', JSON.stringify({ made: made && made.label.slice(0, 6), polls: polls.map((r) => r.label.slice(0, 6)) }));
    ok(!!claim && claim.label === made.label, 'and its claim', claim && claim.label.slice(0, 6));
    void mint;
  }

  console.log('2.6. an invoice’s question that goes nowhere is asked again on another circuit');
  {
    const shared = null;
    const c = page(shared);
    const W = c.W;
    await W.connect(HOME, null, null, { remember: true });
    // an invoice the payer pays later
    const mint = c.mints[HOME];
    const inv = await theirInvoice(c, 300).then(() => W.invoice(300, ''));
    // (the fake mint marks its own invoices PAID as it makes them unless o.quotesUnpaid; mark this one unpaid by hand)
    if (mint.quotes[inv.hash]) mint.quotes[inv.hash].state = 'UNPAID';
    const made = c.log.filter((r) => r.method === 'POST' && r.path === '/v1/mint/quote/bolt11').pop();
    // the invoice's own circuit goes nowhere from now on
    c.hang = (row, label) => label === made.label;
    W._pollHedgeMs = 300;
    const t0 = Date.now();
    let seenAt = 0;
    const paidSeen = new Promise((resolve) => {
      const stop = W.watch(inv.hash, (r) => { seenAt = Date.now(); stop(); resolve(r); }, { pollMs: 60 });
      setTimeout(() => { mint.payQuote(inv.hash); }, 100);
    });
    const got = await Promise.race([paidSeen, sleep(5000).then(() => null)]);
    const polls = c.log.filter((r) => r.at >= t0 && r.method === 'GET' && r.path.indexOf('/v1/mint/quote/bolt11/') === 0);
    const other = polls.filter((r) => r.label !== made.label);
    const claim = c.log.filter((r) => r.at >= t0).find((r) => r.method === 'POST' && r.path === '/v1/mint/bolt11');
    ok(!!got && got.sats === 300, 'the payment is seen and claimed though the invoice’s circuit went nowhere', 'in ' + (seenAt - t0) + ' ms with a 300 ms hedge');
    ok(other.length >= 1 && new Set(other.map((r) => r.label)).size === 1, 'asked again on one other circuit, which then carries the next questions',
       polls.map((r) => (r.label === made.label ? 'made' : r.label.slice(0, 6))).join(','));
    ok(!!claim && other.length && claim.label === other[0].label, 'and the claim goes on the circuit that answered', claim && claim.label.slice(0, 6));
    ok(polls.filter((r) => r.label === made.label).length === 1, 'the silent circuit is asked once, never again', String(polls.filter((r) => r.label === made.label).length));
    c.hang = null;
  }
  {
    // no hedge while the question is answered in time: one circuit
    const c = page(null);
    const W = c.W;
    await W.connect(HOME, null, null, { remember: true });
    W._pollHedgeMs = 300;
    c.lat.answer = 100;
    const inv = await W.invoice(200, '');
    const t0 = Date.now();
    await new Promise((resolve) => { const stop = W.watch(inv.hash, () => { stop(); resolve(); }, { pollMs: 50 }); });
    const labels = new Set(c.log.filter((r) => r.at >= t0 && r.path.indexOf('/v1/mint/quote/bolt11/') === 0).map((r) => r.label));
    ok(labels.size === 1, 'a question answered inside the hedge’s wait is asked on no other circuit', String(labels.size));
    // and the hedge's clock stops with the watch: none left behind
    await sleep(400);
  }

  /* ---- a job's label is one job's: no fixed key two people's payments share ------------------------------------------- */
  {
    const fs = require('fs'), path = require('path');
    const dir = path.join(__dirname, '..', 'build', 'wallet');
    const fixed = [];
    fs.readdirSync(dir).filter((f) => /\.js$/.test(f)).forEach((f) => {
      const src = fs.readFileSync(path.join(dir, f), 'utf8');
      (src.match(/(onCircuit\([^,()]+, |circuitFor\()'[^']*'\)/g) || []).forEach((m) => fixed.push(f + ': ' + m));
    });
    ok(!fixed.length, 'no circuit key is a fixed word: each names its own job (a till\u2019s check is named by the payment\u2019s pieces)', fixed.join('; '));
    const till = fs.readFileSync(path.join(dir, '08d-till.js'), 'utf8');
    ok(/onCircuit\(dw, 'till:check:' \+ FoxyWallet\.piecesFingerprint\(list\)\)/.test(till), 'a till\u2019s check is on a circuit of that payment\u2019s own');
  }

  /* ---- 1E: a pasted token on the circuit kept ready -------------------------------------------------------------------- */
  console.log('1E. a pasted token takes the circuit kept ready');
  {
    const payer = page(null);
    await fund(payer, 1000);
    const made = await payer.W.sendToken(100, { unit: 'sat' });
    const token = made.token || made;
    const c = page(payer.mints, OTHER_WORDS);
    const W = c.W;
    await W.connect(HOME, null, null, { remember: true });
    W._spareOff = false;
    c.lat.build = 300; c.lat.answer = 80;
    const ready = await W.warm();
    const spare = W._spare();
    ok(ready === true && !!spare, '(a circuit is kept ready)');
    const n = c.log.length;
    const t0 = Date.now();
    const got = await W.receiveToken(String(token), { now: true }).then((x) => x, (e) => ({ err: e.message }));
    const took = Date.now() - t0;
    const asked = c.log.slice(n);
    console.log('      ' + asked.map((r) => (r.at - t0) + 'ms ' + r.method + ' ' + r.path + ' ' + r.label.slice(0, 6)).join('\n      '));
    const check = asked.find((r) => r.method === 'POST' && r.path === '/v1/checkstate');
    const swap = asked.find((r) => r.method === 'POST' && r.path === '/v1/swap');
    ok(!got.err && Number(got.sats || got.amount) === 100, 'the token is taken', JSON.stringify(got));
    ok(!!check && !!swap && asked.indexOf(check) < asked.indexOf(swap), 'its spent check is still asked, before the swap');
    ok(!!check && check.label === spare && swap.label === spare, 'both on the circuit kept ready', JSON.stringify([check && check.label.slice(0, 6), swap && swap.label.slice(0, 6), spare.slice(0, 6)]));
    // what the circuit kept ready saves is the circuit: the check answered at once, the swap sent sooner (the rest is the page's own work)
    const swapAt = swap ? swap.at - t0 : 0;
    // and without `now` (a sweep, a late claim): a circuit of its own, as before
    /* The screens where a person pastes or scans a token and waits (the paste on home, RECEIVE's scan, the bill's share,
     * the history's token, the paste box) ask for it: `now`. Pinned in the source, as the screens are not driven here. */
    const fs = require('fs'), path = require('path');
    const src = (f) => fs.readFileSync(path.join(__dirname, '..', 'build', 'app', f), 'utf8');
    const sites = [['09-melt-paste-switch.js', 1], ['17-split-bill-and-copy.js', 1], ['07-history-tokens-mints.js', 3]];
    const bare = sites.filter(([f, want]) => (src(f).match(/W\.receiveToken\((t|text), \{ now: true(, onScreen)? \}\)/g) || []).length !== want
      || /W\.receiveToken\((t|text)\)/.test(src(f)));
    ok(!bare.length, 'every receive a person waits on asks for the circuit kept ready', bare.map((x) => x[0]).join(', '));
    const made2 = await payer.W.sendToken(50, { unit: 'sat' });
    await W.warm();
    const spare2 = W._spare();
    const m = c.log.length;
    const t1 = Date.now();
    await W.receiveToken(String(made2.token || made2)).then((x) => x, (e) => ({ err: e.message }));
    const took2 = Date.now() - t1;
    console.log('      ' + c.log.slice(m).map((r) => (r.at - t1) + 'ms ' + r.method + ' ' + r.path + ' ' + r.label.slice(0, 6)).join('\n      '));
    const sw2 = c.log.slice(m).find((r) => r.method === 'POST' && r.path === '/v1/swap');
    ok(!!sw2 && sw2.label !== spare2 && W._spare() === spare2, 'a receive nobody is waiting on leaves the circuit kept ready alone');
    const swapAt2 = sw2 ? sw2.at - t1 : 0;
    ok(swapAt2 - swapAt >= 200, 'the swap leaves a circuit\u2019s building sooner on the circuit kept ready',
       'swap sent at ' + swapAt + ' ms against ' + swapAt2 + ' ms (circuit 300 ms, answer 80 ms); whole receive ' + took + ' ms against ' + took2 + ' ms');
  }
}

run().then(() => {
  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
}, (e) => { console.error(e); process.exit(1); });
