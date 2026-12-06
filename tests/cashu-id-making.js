'use strict';
/* cashu-id-making.js — a payment to an Ecash ID is on its outbox row before any money moves
 * (build/wallet/08e-cashu-id.js `cidPay`, `cidMakingFinish`; 04-lost-answers.js `sendHashFor`, `writeLockedSend`).
 *
 *     node tests/cashu-id-making.js
 *
 *   1  the outbox cannot be written: the payment is refused and nothing is spent (no swap asked, the balance whole)
 *   2  killed after the swap, before the row says what was made (the write after the send refused): opened again, the
 *      payment is in the outbox, delivered to the contact (who takes it in), and copied to the recovery key
 *   3  the same, and never collected: past its locktime it is taken back by the refund key
 *   4  killed in the swap, with the mint having made it: opened again, the swap is rebuilt (`recoverSwaps`) into the
 *      outbox row and delivered
 *   5  killed in the swap before the mint saw it: opened again, the row is let go and nothing was spent
 *
 * Red team 2026-11-22, EID-S2: the row was written only after `sendToken`, so a kill or a full store between the two left
 * the locked token on a history note alone, never delivered, copied or taken back. Pages on harness.js's fake mint; the
 * phone's seed side is harness.js's, the relays stubbed. */
const { loadReal, fakeMint, nativePhone, PHONE_WORDS } = require('./harness');

const MINT = 'https://m.test';
// a payer of its own for each case: a phone's counters start again on a new page, and the fake mint signs each output once
const PAYERS = ['legal winner thank year wave sausage worth useful legal winner thank yellow',
  'letter advice cage absurd amount doctor acoustic avoid letter advice cage above',
  'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong',
  'scheme spot photo card baby mountain device kick cradle pact join borrow',
  'jelly better achieve collect unaware mountain thought cargo oxygen act hood bridge'];
let payers = 0;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms) => { const end = Date.now() + (ms || 5000); while (Date.now() < end) { if (await fn()) return true; await wait(25); } return false; };
setTimeout(() => { console.log('WATCHDOG: a scenario never finished'); process.exit(2); }, 300000).unref();

let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};

let mint = null;
let relay = [];

/* A page; `st.kill` kills it at its next swap (the mint acting on it first where `st.acts`); `o.storage` and `o.phone`
 * open it again over what a killed page left. */
function page(words, st, o) {
  const opts = o || {};
  const phone = nativePhone({ words });
  if (opts.phone) { phone.counters = opts.phone.counters; phone.locks = opts.phone.locks; }
  const reply = (w, id, t, e) => setTimeout(() => { if (!st.dead) w.FoxyWallet._scanResult(id, t, e); }, 0);
  const ctx = loadReal({
    storage: opts.storage,
    bridge: (w, m) => {
      if (st.dead) return null;
      if (m.action === 'mintRequest') {
        const url = String(m.url || '');
        ctx.asked.push(new URL(url).pathname);
        if (st.kill && url.indexOf('/v1/swap') >= 0) {
          if (st.acts) { mint.handle(m); st.acted = true; }
          st.dead = true;
          return null;
        }
        return reply(w, m.id, mint.handle(m));
      }
      if (m.action === 'nostrSend') { relay.push({ target: m.target, body: m.body, from: words }); return reply(w, m.id, '3'); }
      if (m.action === 'cashuIdInboxOpen' || m.action === 'cashuIdCopiesOpen') return reply(w, m.id, '1');
      if (m.action === 'cashuIdInboxClose') return reply(w, m.id, 'ok');
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => { phone.attach(w); if (!mint) mint = fakeMint(w, { p2pk: true }); },
  });
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  ctx.W._cashuIdRetryMs = 40;
  ctx.W._cashuIdAheadMs = 3600000;
  ctx.phone = phone;
  ctx.asked = [];
  ctx.store = (k, d) => { try { const v = JSON.parse(ctx.storage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
  ctx.put = (k, v) => ctx.storage.setItem(k, JSON.stringify(v));
  return ctx;
}
const dump = (c) => { const o = {}; for (let i = 0; i < c.storage.length; i++) o[c.storage.key(i)] = c.storage.getItem(c.storage.key(i)); return o; };
const balance = async (c) => Number(await c.W.balanceSats()) || 0;
const outbox = (c) => c.store('foxy.cid.outbox', []) || [];

/* The store refuses writes `c.refuse(key, value)` names, as WebKit does when it is full (tests/store-full.js's seam). */
function refusing(c) {
  const S = c.window.FoxyStore;
  const proto = S && S.MODE !== 1 ? S : c.window.Storage.prototype;
  const set = proto.setItem;
  c.refuse = null;
  proto.setItem = function (k, v) {
    if (c.refuse && c.refuse(String(k), String(v))) throw new c.window.DOMException('The quota has been exceeded.', 'QuotaExceededError');
    return set.call(S && S.MODE !== 1 ? S : this, k, v);
  };
  return c;
}
// an outbox write that holds a payment's token: the write that says what was made
const tokenRow = (k, v) => k === 'foxy.cid.outbox' && /"token":"cashu/.test(v);

let payee = null, payeeId = null;
async function payer(lockS) {
  const st = { kill: false, dead: false, acts: false, acted: false };
  const words = PAYERS[payers++];
  const B = refusing(page(words, st));
  B.st = st;
  B.words = words;
  await B.W.connect(MINT, { remember: true });
  await B.W.claim((await B.W.invoice(1000, '')).hash);
  await B.W.cashuIdAdd(payeeId.text, 'Alice');
  if (lockS) B.W._cashuIdLockS = lockS;
  return B;
}
// opened again over what `B` left, on the same phone
async function reopen(B) {
  const st = { kill: false, dead: false };
  const B2 = page(B.words, st, { storage: dump(B), phone: B.phone });
  B2.st = st;
  B2.words = B.words;
  await B2.W.connect(MINT, { remember: true });
  await B2.W.resumeSweeps();
  await wait(50);
  return B2;
}
const toPayee = () => relay.filter((x) => /"type":"foxy-cashu-id"/.test(x.body));

async function run() {
  payee = page(PHONE_WORDS, { kill: false, dead: false });
  await payee.W.connect(MINT, { remember: true });
  payeeId = await payee.W.cashuIdMine();

  /* ---- 1 ------------------------------------------------------------------------------------------------------- */
  {
    const B = await payer();
    const before = await balance(B);
    const asked0 = B.asked.length;
    B.refuse = (k) => k === 'foxy.cid.outbox';
    let no = '';
    try { await B.W.cashuIdPay(payeeId.text, 100); } catch (e) { no = e.message; }
    B.refuse = null;
    ok(!!no, '1 the outbox cannot be written: the payment is refused', no);
    ok((await balance(B)) === before, '1 and nothing is spent', (await balance(B)) + ' of ' + before);
    ok(!B.asked.slice(asked0).some((p) => /\/v1\/swap/.test(p)), '1 no swap was asked of the mint', B.asked.slice(asked0).join(','));
    ok(outbox(B).length === 0, '1 and no row is left behind', JSON.stringify(outbox(B)));
  }

  /* ---- 2 ------------------------------------------------------------------------------------------------------- */
  {
    const B = await payer();
    const before = await balance(B);
    B.refuse = tokenRow;
    relay = [];
    let no = '';
    try { await B.W.cashuIdPay(payeeId.text, 100); } catch (e) { no = e.message; }
    B.refuse = null;
    ok(!!no && (await balance(B)) < before, '2 killed after the swap: the money has left and the row was not finished', no);
    const B2 = await reopen(B);
    const rows = outbox(B2);
    const r = rows[0] || {};
    ok(rows.length === 1 && r.state === 'out' && /^cashu/.test(r.token || '') && /^0[23][0-9a-f]{64}$/.test(r.E || '') && r.amount === 100,
      '2 opened again, the payment is in the outbox, out, with its token', JSON.stringify(rows.map((x) => [x.state, String(x.token).slice(0, 8)])));
    ok(await until(() => toPayee().some((x) => JSON.parse(x.body).token === r.token), 3000), '2 and delivered to the contact');
    // the copy to the recovery key, at its moment
    const st = B2.store('foxy.cid.ids', {}); st.copyAt = Date.now() - 1; B2.put('foxy.cid.ids', st);
    const relay0 = relay.length;
    await B2.W.cashuIdCopies();
    ok(relay.slice(relay0).some((x) => /"type":"foxy-cashu-id-copy"/.test(x.body) && JSON.parse(x.body).token === r.token), '2 and copied to the recovery key',
      relay.slice(relay0).map((x) => x.body.slice(0, 40)).join(' | '));
    const got = await payee.W._cashuIdArrived(toPayee().find((x) => JSON.parse(x.body).token === r.token).body);
    ok(!!got, '2 who takes it in', JSON.stringify(got).slice(0, 80));
    const back = await B2.W.cashuIdWatch();
    ok(back.collected === 1, '2 and the payer sees it collected', JSON.stringify(back));
  }

  /* ---- 3 ------------------------------------------------------------------------------------------------------- */
  {
    const B = await payer(2);
    const before = await balance(B);
    B.refuse = tokenRow;
    try { await B.W.cashuIdPay(payeeId.text, 64); } catch (e) { /* as above */ }
    B.refuse = null;
    const B2 = await reopen(B);
    const r = outbox(B2)[0] || {};
    ok(r.state === 'out' && !!r.token, '3 killed after the swap, opened again: the payment is out', JSON.stringify([r.state]));
    await wait(Math.max(0, r.lockUntil * 1000 + 1200 - Date.now()));
    const back = await B2.W.cashuIdWatch();
    const after = await balance(B2);
    ok(back.back === 1 && after > before - 64, '3 never collected: past its locktime it is taken back', JSON.stringify(back) + ' ' + after + ' of ' + before);
    ok((outbox(B2)[0] || {}).state === 'back', '3 and its row says so');
  }

  /* ---- 4 ------------------------------------------------------------------------------------------------------- */
  {
    const B = await payer();
    const before = await balance(B);
    B.st.kill = true; B.st.acts = true;
    relay = [];
    B.W.cashuIdPay(payeeId.text, 128).then(() => {}, () => {});
    for (let i = 0; i < 400 && !B.st.dead; i++) await wait(5);
    ok(B.st.dead && B.st.acted, '4 killed in the swap, which the mint made');
    const made = outbox(B)[0] || {};
    ok(made.state === 'making' && !!made.hash, '4 the row was written before the swap, making', JSON.stringify([made.state, made.hash]));
    const B2 = await reopen(B);
    const r = outbox(B2)[0] || {};
    ok(r.state === 'out' && /^cashu/.test(r.token || '') && r.hash === made.hash, '4 opened again, the rebuilt payment is in its outbox row', JSON.stringify([r.state, r.hash]));
    ok((await balance(B2)) <= before - 128, '4 and the money is the payment, not back in the balance', String(await balance(B2)));
    ok(await until(() => toPayee().some((x) => JSON.parse(x.body).token === r.token), 3000), '4 and it is delivered to the contact');
    const logRow = (B2.store('foxy.cashu.log', []) || []).find((e) => e.hash === r.hash) || {};
    ok(logRow.dir === 'out' && logRow.memo === 'To Alice' && logRow.cid === 'out', '4 its history entry says who it went to', JSON.stringify([logRow.memo, logRow.cid]));
  }

  /* ---- 5 ------------------------------------------------------------------------------------------------------- */
  {
    const B = await payer();
    const before = await balance(B);
    B.st.kill = true; B.st.acts = false;
    B.W.cashuIdPay(payeeId.text, 128).then(() => {}, () => {});
    for (let i = 0; i < 400 && !B.st.dead; i++) await wait(5);
    ok(B.st.dead && !B.st.acted && (outbox(B)[0] || {}).state === 'making', '5 killed in the swap before the mint saw it, the row making');
    const B2 = await reopen(B);
    /* a send with no answer whose pieces are all unspent is let go only at a SECOND settle, 2 s or more after the first:
       after the first (the reopen) the pieces stay held and the row is kept, and nothing is lost */
    ok((await balance(B2)) < before, '5 after the first settle the pieces are still held, not given back yet', (await balance(B2)) + ' of ' + before);
    await wait(2200);
    await B2.W.resumeSweeps();
    await wait(50);
    ok(outbox(B2).length === 0, '5 after the second settle the row of a payment never made is let go', JSON.stringify(outbox(B2).map((x) => x.state)));
    ok((await balance(B2)) === before, '5 and nothing was spent, nothing stays held', (await balance(B2)) + ' of ' + before);
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
}
run().catch((e) => { console.log('FAIL  ' + (e && e.stack || e)); process.exit(1); });
