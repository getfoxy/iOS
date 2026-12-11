'use strict';
/* find-lost-keeper.js — FIND LOST MONEY after the keeper's first phone test (Build 34, 2026-12-11; build/wallet/08r-find-lost.js,
 * build/app/26x-help-flows.js, build/app/26zb-find-lost.js).
 *
 *     node tests/find-lost-keeper.js
 *
 *   S  speed and privacy: sixteen sent tokens at a mint answering each check in 1.5 s (the 17 Pro's log: one check a token,
 *      one after another, 13 s before the first answer). The review's M3 (the keeper's privacy default): each token's pieces
 *      in a check of their own, on that token's own circuit, never two tokens' pieces in one check; four tokens at once,
 *      every mint together; each token said as its answer comes: the first in under 3 s
 *   M  the review's M1 and L1: a load put onto the person's own card is never listed as sent ecash, nor asked about; a check
 *      that failed or was cut short is MINT-SILENT for that token (TRY AGAIN), never "nobody has taken it" with TAKE IT BACK
 *   L  locked to another key: never TAKE IT BACK; plain ecash, ecash already signed for by this phone and an Ecash ID
 *      payment past its time lock are; one before its time lock says when it comes back
 *   C  the chat: each finding a card naming its payment as HISTORY does, tapped to open that payment's detail and back to the
 *      chat after; TAKE IT BACK acts on its own card (no new search); a locked card has no button
 *   W  the wheel: up while ASK FOXY waits on anything (the checks, a mint, a take back, a report made and sent, the chat
 *      server), under the last card while findings come in, gone with the answer, never left behind on an error, and gone
 *      with the existing words when nothing answers in time; one polite "Checking…" for a screen reader
 *   R  the review's M2: the four cards shown are the four that matter most: money owed to the person first, then ecash it
 *      can take back, a card with no button last; one that ranks higher takes the place of the least as it comes, and at
 *      the scan's end
 *   La, Lc  the re-review's L-a (a token picked up is remembered so and not asked again; the checks' time limit starts again
 *      with each answer) and L-c (a card whose button was pressed keeps its place)
 *   T  the review's L3, L4, L5: an Ecash ID take back names what came back for that card alone; a take back tapped while
 *      the checks run keeps the wheel until it ends; a payment's detail opened another way does not go back to the chat;
 *      RECLAIM is not offered, nor run, while the chat's TAKE IT BACK runs on that payment
 *
 * What runs here (so tools/affected-suites.js knows): flScan flSentWaiting flTakeBackHow flPartsAtOnce flYsPerCall flYsStates
 * flRowCase flSentCase flRowCheck flCardLoad cidWatchAll, and in the app hxFindStart hxFindRank hxFindingTaking hxWaitShow
 * openTx reclaimFromTx fcReceiptOpen hxWaitClock hxWaitAgain forgetClaimedToken hxFinding hxTxOfFinding hxFindingWhere hxPayName hxOpenTx hxDetailBack
 * hxTakeBack hxWaitOn hxWaitOff hxBuilding hxAdd hxCard hxMake hxSend hxRow hxBlank helpChatVals (hcWheel, hcWheelSay, openLabel)
 * flScanStart flWords flFixLabel flDo, and the limits FL_YS_PER_CALL FL_CALLS_AT_ONCE FL_TOKENS_AT_ONCE HX_OWED HX_SCAN_MS HX_MINT_MS HX_TAKE_MS HX_REPORT_MS.
 *
 * Real timers; about thirty seconds. FOXY_WALLET_JS=<file> runs S and L against another build's wallet (the "before"). */
process.env.TZ = 'UTC';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadReal, fakeMint, nativePhone, noBooks, PHONE_WORDS } = require('./harness');
const ROOT = path.join(__dirname, '..');

let failed = 0;
let passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};
const eq = (got, want, name) => ok(JSON.stringify(got) === JSON.stringify(want), name, 'got ' + JSON.stringify(got) + ', wanted ' + JSON.stringify(want));
setTimeout(() => { console.log('WATCHDOG: a scenario never finished'); process.exit(2); }, 240000).unref();
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (test, ms) => { const end = Date.now() + (ms || 10000); while (!test() && Date.now() < end) await pause(10); return test(); };

const MINT = 'https://m.test';
const ONLY = process.argv[2] || '';

/* A page with a fake mint behind the bridge, as tests/ask-again-pace.js has it: `c.delay(path)` ms before each answer; every
 * request written down with when it left and when it was answered. */
function page() {
  const phone = nativePhone({ words: PHONE_WORDS });
  let ctx = null, mint = null;
  const reply = (w, id, text, err) => setTimeout(() => w.FoxyWallet._scanResult(id, text, err), 0);
  ctx = loadReal({
    bridge: (w, m) => {
      if (m.action === 'mintRequest') {
        const p = new URL(m.url).pathname;
        const rec = { path: p, n: 0, ys: [], circuit: m.circuit, at: Date.now() - ctx.t0, done: -1 };
        try { rec.ys = JSON.parse(m.body || '{}').Ys || []; rec.n = rec.ys.length; } catch (e) { rec.n = 0; }
        ctx.asked.push(rec);
        const wait = ctx.delay ? ctx.delay(p) : 0;
        return setTimeout(() => { rec.done = Date.now() - ctx.t0; reply(w, m.id, mint.handle(m)); }, Number(wait) || 0);
      }
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => { phone.attach(w); mint = fakeMint(w, { p2pk: true }); },
  });
  ctx.asked = [];
  ctx.t0 = Date.now();
  ctx.delay = null;
  ctx.mint = () => mint;
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  noBooks(ctx, 'sent tokens written behind the wallet’s back, for FIND LOST MONEY to find');
  return ctx;
}

const rnd = () => crypto.randomBytes(32).toString('hex');
function tokenAt(w, mint, amounts, secretOf) {
  const proofs = amounts.map((a, i) => ({ id: '00ad268c4d1f5826', amount: a, secret: secretOf ? secretOf(i) : rnd(), C: '02' + rnd() }));
  return { text: w.CashuTS.getEncodedToken({ mint, proofs, unit: 'sat' }), proofs };
}
const hex = (b) => Buffer.from(Array.from(b)).toString('hex');

(async () => {
  await pause(0);   // (the chat's class below is made first)
  /* ---------------- S: speed ---------------- */
  if (!ONLY || ONLY === 'S') {
    const c = page();
    await c.W.connect(MINT, null, null, { remember: true });
    await pause(20);
    const w = c.window;
    const meta = {};
    const made = {};
    for (let i = 0; i < 16; i++) { made['tok-' + i] = tokenAt(w, MINT, [8, 4, 2, 1, 16, 32, 64, 1]); meta['tok-' + i] = { token: made['tok-' + i].text, to: '' }; }
    w.localStorage.setItem('foxy.txmeta', JSON.stringify(meta));
    c.delay = (p) => (p === '/v1/checkstate' ? 1500 : 0);
    c.asked.length = 0;
    const ysOf = (tok) => tok.proofs.map((p) => String(w.CashuTS.hashToCurve(new TextEncoder().encode(p.secret)).toHex(true)));
    const toks = {};
    for (const h of Object.keys(made)) toks[h] = ysOf(made[h]);
    const t0 = Date.now();
    let first = -1;
    const seen = [];
    const scan = await c.W.findLostScan((v) => {
      if (!/^ecash-out-/.test(v.code)) return;
      if (first < 0) first = Date.now() - t0;
      seen.push(v.hash);
    });
    const total = Date.now() - t0;
    const sent = scan.items.filter((v) => /^ecash-out-/.test(v.code));
    if (first < 0) first = total;   // a wallet that says nothing until the end: its first answer is its last
    const checks = c.asked.filter((a) => a.path === '/v1/checkstate');
    const mostAt = (list) => { let most = 0; list.forEach((a) => { const at = list.filter((b) => b.at <= a.at && (b.done < 0 || b.done > a.at)).length; if (at > most) most = at; }); return most; };
    const most = mostAt(checks);
    console.log('      S timing at 1.5 s a check: first result ' + first + ' ms, all ' + total + ' ms, ' + checks.length + ' checks ('
      + checks.map((a) => a.n).join('+') + ' Ys), at most ' + most + ' at once, ' + new Set(checks.map((a) => a.circuit)).size + ' circuits');
    ok(sent.length === 16, 'S every one of the sixteen tokens nobody picked up is found', String(sent.length));
    ok(first < 3000, 'S the first result shows in under 3 s (target), not after every token was asked', first + ' ms');
    // M3: one token's pieces to a check, never two tokens' together
    const tokenOfCheck = (a) => Object.keys(toks).filter((h) => a.ys.every((y) => toks[h].indexOf(y) >= 0));
    ok(checks.length === 16 && checks.every((a) => a.n === 8 && tokenOfCheck(a).length === 1),
      'S M3 each token’s pieces go in a check of their own: never two tokens’ pieces in one', JSON.stringify(checks.map((a) => a.n)));
    ok(new Set(checks.map((a) => a.circuit)).size === 16 && checks.every((a) => !!a.circuit), 'S M3 each token on a circuit of its own',
      String(new Set(checks.map((a) => a.circuit)).size));
    ok(most === 4, 'S M3 four tokens asked at once, no more', String(most));
    ok(total < 7000, 'S and all sixteen in about four checks’ time', total + ' ms');
    // a token's own circuit is the one the token screen asks on (`token:<hash>`): asked again, the same circuit
    const circ1 = {};
    checks.forEach((a) => { circ1[tokenOfCheck(a)[0]] = a.circuit; });
    c.delay = null;
    c.asked.length = 0;
    await c.W.findLostScan();
    const again = c.asked.filter((a) => a.path === '/v1/checkstate');
    ok(again.length === 16 && again.every((a) => circ1[tokenOfCheck(a)[0]] === a.circuit), 'S M3 a token is asked on its own circuit each time');
    // many tokens: one check each, never more than four out at once
    const many = {};
    for (let i = 0; i < 50; i++) many['m-' + i] = { token: tokenAt(w, MINT, [8, 4, 2, 1, 16, 32, 64, 1]).text };
    w.localStorage.setItem('foxy.txmeta', JSON.stringify(many));
    c.delay = (p) => (p === '/v1/checkstate' ? 300 : 0);
    c.asked.length = 0;
    const big = await c.W.findLostScan();
    const bigChecks = c.asked.filter((a) => a.path === '/v1/checkstate');
    const bigMost = mostAt(bigChecks.filter((a) => a.done >= 0));
    ok(big.items.filter((v) => /^ecash-out-/.test(v.code)).length === 50 && bigChecks.length === 50 && bigMost === 4,
      'S fifty tokens: fifty checks of one token each, four at most at once, every token found', JSON.stringify({ n: bigChecks.length, most: bigMost }));
    // a token of more pieces than a mint takes in one check: its own checks one after another, on its own circuit
    const wide = tokenAt(w, MINT, Array.from({ length: 130 }, () => 1));
    w.localStorage.setItem('foxy.txmeta', JSON.stringify({ wide: { token: wide.text } }));
    c.asked.length = 0;
    const wideScan = await c.W.findLostScan();
    const wideChecks = c.asked.filter((a) => a.path === '/v1/checkstate');
    ok(wideChecks.length === 2 && wideChecks[0].n === 100 && wideChecks[1].n === 30 && wideChecks[0].circuit === wideChecks[1].circuit
      && wideChecks[1].at >= wideChecks[0].done && wideScan.items.some((v) => v.hash === 'wide' && v.code === 'ecash-out-waiting'),
    'S a token of 130 pieces: 100 then 30, one after the other, on its own circuit', JSON.stringify(wideChecks.map((a) => [a.n, a.at, a.done])));
    // a picked-up token is left out, by its pieces' own states
    c.delay = null;
    const tk = tokenAt(w, MINT, [2, 1]);
    w.localStorage.setItem('foxy.txmeta', JSON.stringify({ 'tok-x': { token: tk.text }, 'tok-y': { token: tokenAt(w, MINT, [4]).text } }));
    const realHandle = c.mint().handle;
    const spentYs = new Set(tk.proofs.map((p) => String(w.CashuTS.hashToCurve(new TextEncoder().encode(p.secret)).toHex(true))));
    c.mint().handle = (m) => {
      if (new URL(m.url).pathname !== '/v1/checkstate') return realHandle(m);
      const Ys = JSON.parse(m.body).Ys;
      return '200\n' + JSON.stringify({ states: Ys.map((Y) => ({ Y, state: spentYs.has(Y) ? 'SPENT' : 'UNSPENT', witness: null })) });
    };
    const two = await c.W.findLostScan();
    eq(two.items.filter((v) => /^ecash-out-/.test(v.code)).map((v) => v.hash), ['tok-y'], 'S a token whose every piece is spent was picked up, and is not listed');
    // a mint that does not answer: its tokens are still listed from this phone's records, never read as picked up
    // (tok-x, picked up, is remembered so now and not asked again: L-a; written back for this one)
    w.localStorage.setItem('foxy.txmeta', JSON.stringify({ 'tok-x': { token: tk.text }, 'tok-y': JSON.parse(w.localStorage.getItem('foxy.txmeta'))['tok-y'] }));
    c.mint().handle = (m) => (new URL(m.url).pathname === '/v1/checkstate' ? '500\n{"detail":"down"}' : realHandle(m));
    const down = await c.W.findLostScan();
    // (L1) still listed, never read as picked up; and never said as waiting, with TAKE IT BACK, either
    eq(down.items.filter((v) => v.hash === 'tok-x' || v.hash === 'tok-y').map((v) => [v.hash, v.code, v.fix && v.fix.op, !!v.sent]).sort(),
      [['tok-x', 'mint-silent', 'again', true], ['tok-y', 'mint-silent', 'again', true]], 'S L1 a mint that did not answer: both still listed, as not checked, with TRY AGAIN');
    c.mint().handle = realHandle;
    await mParts(c, w, realHandle);
    c.window.close();
  }

  /* ---------------- L: locked to another key ---------------- */
  if (!ONLY || ONLY === 'L') {
    const ctx = loadReal();
    noBooks(ctx, 'sent tokens written by hand');
    const { W, window: w } = ctx;
    if (!W.findLostTakeBackHow) { ok(false, 'L the wallet says whether a sent token can be taken back (findLostTakeBackHow)'); } else {
      const CT = w.CashuTS;
      const k1 = CT.createRandomSecretKey ? CT.createRandomSecretKey() : crypto.randomBytes(32);
      const kHex = hex(k1);
      const pub = String(CT.getPubKeyFromPrivKey ? hex(CT.getPubKeyFromPrivKey(k1)) : W._lockPubOf(kHex));
      const other = '02' + 'ab'.repeat(32);
      const p2pk = (key, tags) => JSON.stringify(['P2PK', { nonce: rnd(), data: key, tags: tags || [] }]);
      const plain = tokenAt(w, MINT, [4]);
      eq(W.findLostTakeBackHow(plain.proofs, 'h1', plain.text), { can: true }, 'L plain ecash: TAKE IT BACK');
      const theirs = tokenAt(w, MINT, [4, 2], () => p2pk(other));
      eq(W.findLostTakeBackHow(theirs.proofs, 'h2', theirs.text), { can: false }, 'L locked to someone else’s key: never offered back');
      const mixed = { proofs: plain.proofs.concat(theirs.proofs) };
      eq(W.findLostTakeBackHow(mixed.proofs, 'h3', ''), { can: false }, 'L plain pieces and pieces locked to them: not offered back either');
      // locked to this phone's key and signed for by it (an offline payer's own change, paid on): takeBackToken takes it as it stands
      let signed = null;
      try { signed = CT.signP2PKProofs(tokenAt(w, MINT, [2], () => p2pk(pub)).proofs, kHex); } catch (e) { signed = null; }
      if (signed) {
        const s2 = signed.map((p) => Object.assign({}, p, { witness: typeof p.witness === 'string' ? p.witness : JSON.stringify(p.witness) }));
        eq(W.findLostTakeBackHow(s2, 'h4', ''), { can: true }, 'L locked to this phone and already signed for by it: TAKE IT BACK');
      } else ok(false, 'L a signed piece could be made for the test');
      // an Ecash ID payment: the contact's until its time lock, this phone's again after it by the refund key
      const idTok = tokenAt(w, MINT, [8], () => p2pk(other, [['locktime', String(Math.floor(Date.now() / 1000) + 86400)], ['refund', pub]]));
      const lockUntil = Math.floor(Date.now() / 1000) + 86400;
      w.localStorage.setItem('foxy.cid.outbox', JSON.stringify([{ id: 'r1', token: idTok.text, hash: 'h5', lockUntil, refundPub: pub, state: 'sent' }]));
      const before = W.findLostTakeBackHow(idTok.proofs, 'h5', idTok.text);
      eq(before, { can: false, until: lockUntil * 1000 }, 'L an Ecash ID payment before its time lock: waiting for them, back by itself after');
      w.localStorage.setItem('foxy.cid.outbox', JSON.stringify([{ id: 'r1', token: idTok.text, hash: 'h5', lockUntil: Math.floor(Date.now() / 1000) - 5, refundPub: pub, state: 'sent' }]));
      eq(W.findLostTakeBackHow(idTok.proofs, 'h5', idTok.text), { can: true, refund: true }, 'L past its time lock: TAKE IT BACK, by the refund key');
      w.localStorage.removeItem('foxy.cid.outbox');
      // the scan and the rules say it so: no TAKE IT BACK on a locked one
      w.localStorage.setItem('foxy.txmeta', JSON.stringify({ 'h-theirs': { token: theirs.text }, 'h-plain': { token: plain.text } }));
      W._privacy({ tor: 'up', progress: 100, everUp: true, network: 'none' });
      w.webkit = { messageHandlers: { foxy: { postMessage() {} } } };
      const sc = await W.findLostScan();
      const by = (h) => sc.items.filter((v) => v.hash === h)[0] || {};
      eq([by('h-theirs').code, by('h-theirs').fix, by('h-plain').code, by('h-plain').fix && by('h-plain').fix.op],
        ['ecash-out-locked', null, 'ecash-out-waiting', 'takeBack'], 'L the scan: a token locked to them has no button; a plain one has TAKE IT BACK');
      const R = W.findLostRules;
      eq(R.rowCase({ hash: 'h-theirs', dir: 'out', token: 'cashuB', net: 'cashu' }, { token: 'waiting', takeBack: { can: false } }).code, 'ecash-out-locked',
        'L a history row locked to them, checked: waiting for them, no TAKE IT BACK');
      eq(R.rowCase({ hash: 'h-p', dir: 'out', token: 'cashuB', net: 'cashu' }, { token: 'waiting', takeBack: { can: true } }).fix.op, 'takeBack', 'L a plain one: TAKE IT BACK');
      const sent = R.sentCase({ unclaimed: [by('h-theirs'), by('h-plain')] });
      eq(sent.items.map((v) => [v.code, v.fix && v.fix.op]), [['ecash-out-locked', null], ['ecash-out-waiting', 'takeBack']], 'L I SENT MONEY keeps them apart too');
      w.localStorage.removeItem('foxy.txmeta');
    }
    w.close();
  }

  if (!ONLY || ONLY === 'C' || ONLY === 'W') await chatParts();
  if (!ONLY || ONLY === 'R' || ONLY === 'T') await rankAndTakeParts(ONLY);

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL  threw: ' + (e && e.stack || e)); process.exit(1); });

/* ---------------- M: card loads (M1) and checks that failed or were cut short (L1) ---------------- */
async function mParts(c, w, realHandle) {
  const ysOf = (proofs) => proofs.map((p) => String(w.CashuTS.hashToCurve(new TextEncoder().encode(p.secret)).toHex(true)));
  c.delay = null;
  c.mint().handle = realHandle;
  // M1: a load put onto the person's own card, locked to the card's key with a refund key and a locktime already past
  const lt = Math.floor(Date.now() / 1000) - 100;
  const cardKey = '02' + 'cd'.repeat(32), refundKey = '03' + 'ef'.repeat(32);
  const card = tokenAt(w, MINT, [8, 2], () => JSON.stringify(['P2PK', { nonce: rnd(), data: cardKey,
    tags: [['locktime', String(lt)], ['refund', refundKey], ['sigflag', 'SIG_ALL']] }]));
  const plain = tokenAt(w, MINT, [4]);
  w.localStorage.setItem('foxy.txmeta', JSON.stringify({ cardload: { token: card.text, to: 'card' }, 'tok-p': { token: plain.text } }));
  c.asked.length = 0;
  const scan = await c.W.findLostScan();
  const cardYs = ysOf(card.proofs);
  const askedYs = [].concat(...c.asked.filter((a) => a.path === '/v1/checkstate').map((a) => a.ys));
  ok(!scan.items.some((v) => v.hash === 'cardload') && scan.items.some((v) => v.hash === 'tok-p' && v.code === 'ecash-out-waiting'),
    'M1 a load put onto the person’s own card is not listed as ecash sent to someone', JSON.stringify(scan.items.map((v) => [v.hash, v.code])));
  ok(!askedYs.some((y) => cardYs.indexOf(y) >= 0) && askedYs.length === 1, 'M1 and its pieces are never sent to the mint', JSON.stringify(askedYs.length));
  const sentCase = c.W.findLostSent(scan);
  ok(!(sentCase.items || []).some((v) => v.hash === 'cardload'), 'M1 I SENT MONEY does not list it either');
  c.asked.length = 0;
  const row = await c.W.findLostRow({ hash: 'cardload', dir: 'out', token: card.text, net: 'cashu', sats: 10, unit: 'sat', mint: MINT });
  ok(row.code === 'done' && !row.fix && !c.asked.some((a) => a.path === '/v1/checkstate'),
    'M1 its history row checked: complete, nothing asked of the mint, never "locked to the person you sent it to"', JSON.stringify([row.code, row.fix, c.asked.length]));

  // L1: one token's check failed, another's came back all spent: the first is not checked, the second picked up
  const a = tokenAt(w, MINT, [1, 2]), b = tokenAt(w, MINT, [4, 8]);
  const aYs = ysOf(a.proofs);
  w.localStorage.setItem('foxy.txmeta', JSON.stringify({ 'tok-a': { token: a.text }, 'tok-b': { token: b.text } }));
  c.mint().handle = (m) => {
    if (new URL(m.url).pathname !== '/v1/checkstate') return realHandle(m);
    const Ys = JSON.parse(m.body).Ys;
    if (Ys.some((y) => aYs.indexOf(y) >= 0)) return '500\n{"detail":"busy"}';
    return '200\n' + JSON.stringify({ states: Ys.map((Y) => ({ Y, state: 'SPENT', witness: null })) });
  };
  const part = await c.W.findLostScan();
  eq(part.items.filter((v) => /^tok-/.test(String(v.hash))).map((v) => [v.hash, v.code, v.fix && v.fix.op]),
    [['tok-a', 'mint-silent', 'again']], 'L1 a check that failed: that token is not checked (TRY AGAIN, no TAKE IT BACK); the picked-up one is left out');
  // cut short: the mint answers for some of a token's pieces only (tok-b, picked up above, written back: L-a forgot it)
  w.localStorage.setItem('foxy.txmeta', JSON.stringify({ 'tok-a': { token: a.text }, 'tok-b': { token: b.text } }));
  c.mint().handle = (m) => {
    if (new URL(m.url).pathname !== '/v1/checkstate') return realHandle(m);
    const Ys = JSON.parse(m.body).Ys;
    return '200\n' + JSON.stringify({ states: Ys.slice(0, 1).map((Y) => ({ Y, state: 'UNSPENT', witness: null })) });
  };
  const short = await c.W.findLostScan();
  eq(short.items.filter((v) => /^tok-/.test(String(v.hash))).map((v) => [v.hash, v.code]).sort(), [['tok-a', 'mint-silent'], ['tok-b', 'mint-silent']],
    'L1 an answer cut short: not checked, never "nobody has taken it"');
  const sent2 = c.W.findLostSent(short);
  eq((sent2.items || []).filter((v) => /^tok-/.test(String(v.hash))).map((v) => [v.code, v.fix && v.fix.op]), [['mint-silent', 'again'], ['mint-silent', 'again']],
    'L1 I SENT MONEY says them so too');
  // (re-review L-a) a token the scan finds picked up in every piece is remembered so, and not asked about again
  const gone = tokenAt(w, MINT, [1, 2]), live = tokenAt(w, MINT, [4]);
  const goneYs = ysOf(gone.proofs);
  w.localStorage.setItem('foxy.txmeta', JSON.stringify({ 'tok-gone': { token: gone.text }, 'tok-live': { token: live.text } }));
  c.mint().handle = (m) => {
    if (new URL(m.url).pathname !== '/v1/checkstate') return realHandle(m);
    const Ys = JSON.parse(m.body).Ys;
    return '200\n' + JSON.stringify({ states: Ys.map((Y) => ({ Y, state: goneYs.indexOf(Y) >= 0 ? 'SPENT' : 'UNSPENT', witness: null })) });
  };
  let heard = 0;
  const once = await c.W.findLostScan(null, () => { heard += 1; });
  const note = JSON.parse(w.localStorage.getItem('foxy.txmeta'))['tok-gone'] || {};
  ok(!once.items.some((v) => v.hash === 'tok-gone') && !note.token && note.kept === gone.text, 'L-a a token picked up in every piece: kept on its note to show, no longer as one not claimed',
    JSON.stringify(Object.keys(note)));
  ok(heard === 2, 'L-a each token’s answer is told as it comes, a finding or not (the chat’s time limit starts again)', String(heard));
  c.asked.length = 0;
  const twice = await c.W.findLostScan();
  const askedNow = c.asked.filter((a) => a.path === '/v1/checkstate');
  ok(askedNow.length === 1 && !askedNow[0].ys.some((y) => goneYs.indexOf(y) >= 0) && twice.items.some((v) => v.hash === 'tok-live'),
    'L-a the next scan asks only about the one still out', JSON.stringify(askedNow.map((a) => a.n)));
  c.mint().handle = realHandle;
  w.localStorage.removeItem('foxy.txmeta');
}

/* ---------------- C and W: the chat ---------------- */
const FILES = ['26x-help-chat.js', '26x-help-flows.js', '26zb-find-lost.js', '26x-report-problem.js', '26x-report-replies.js'];
const SRC = FILES.map((f) => fs.readFileSync(path.join(ROOT, 'build', 'app', f), 'utf8'));
const C = new Function('return class C {' + SRC.join('\n') + '}')();

function chatApp(W) {
  global.window = { crypto: globalThis.crypto, FoxyWallet: W, FoxyI18n: undefined };
  const c = new C();
  c.state = { screen: 'home', stack: [], hc: { open: false }, rpReplies: 0, history: [] };
  c.setState = (f) => { c.state = Object.assign({}, c.state, typeof f === 'function' ? f(c.state) : f); };
  c.hcScroll = () => {};
  c.toasts = [];
  c.toast = (m) => c.toasts.push(m);
  c.blockedCard = () => {};
  c.moneyIn = (n, u) => (u === 'usd' ? '$' + (n / 100).toFixed(2) : Number(n).toLocaleString('en-US') + ' sats');
  c.cidMoney = c.moneyIn;
  c.agoWords = () => 'an hour ago';
  c.mintNameOf = () => 'Minibits';
  c.rows = [];
  c.histRowsAll = () => [{ items: c.rows }];
  c.refreshBalance = () => {};
  c.loadHistory = () => {};
  c.rowTitle = (t) => t.note || t.quick || t.name || '';
  c.histWhen = () => ({ day: 'TODAY', clock: '10:41' });
  c.histDayName = () => 'DEC 12';
  c.opened = [];
  c.openTx = (t) => { c.opened.push(t.hash); c.setState((p) => ({ screen: 'txDetail', stack: p.stack.concat([p.screen]), tx: t })); };
  c.walletReady = () => {};
  c.homeAgain = () => null;
  c.back = function () { if (this.hxPickBack) this.hxPickBack(); this.setState((p) => ({ screen: p.stack[p.stack.length - 1] || 'home', stack: p.stack.slice(0, -1) })); };
  return c;
}
const lines = (c) => c.hcNow().lines;
const view = (c) => c.helpChatVals({});
const lineWith = (c, title) => lines(c).filter((l) => l.title === title);

async function chatParts() {
  const MB = 'https://mint.minibits.cash/Bitcoin';
  const rowTok = 'cashuBrowtoken';
  /* A stand-in wallet whose scan says three things, each when the test lets it go (`release`), so the chat is seen while
   * the rest are still being asked. */
  const mk = () => {
    let rel = [];
    const W = {
      routeOpen: () => true, privacy: () => ({ tor: 'up' }),
      findLostScan(onItem) {
        return new Promise((done) => {
          const items = [];
          const give = (v) => { items.push(v); if (onItem) onItem(v); };
          rel = [
            () => give({ code: 'ecash-out-waiting', hash: 'h-plain', mint: MB, amount: 2100, unit: 'sat', fix: { op: 'takeBack', ref: 'h-plain' } }),
            () => give({ code: 'ecash-out-locked', hash: 'h-theirs', mint: MB, amount: 500, unit: 'sat', until: 0 }),
            () => { give({ code: 'held', mint: MB, amount: 30, unit: 'sat', fix: { op: 'recover' } }); done({ items, offline: false }); },
          ];
        });
      },
      takeBackToken: null,
      tag: () => {},
      reason: (e) => String((e && e.message) || e),
    };
    W.release = () => { const f = rel.shift(); if (f) f(); };
    return W;
  };

  /* C1, W1: findings as they come, the wheel under the last until the checks end */
  {
    const W = mk();
    const c = chatApp(W);
    c.rows = [{ hash: 'h-plain', dir: 'out', sats: 2100, unit: 'sat', token: rowTok, quick: 'ROBIN LAKE TIDE', atMs: Date.now() },
      { hash: 'h-theirs', dir: 'out', sats: 500, unit: 'sat', token: 'cashuBtheirs', note: 'Coffee for Ana', atMs: Date.now() }];
    c.hxFindStart();
    await pause(5);
    ok(view(c).hcWheel === true && view(c).hcWheelSay === 'Checking…', 'W1 the checks begin: the wheel is up, and a screen reader is told "Checking…"');
    W.release();
    await pause(5);
    const plain = lineWith(c, 'NOT PICKED UP YET')[0];
    ok(!!plain && view(c).hcWheel === true, 'C1 a finding is said the moment it is known, and the wheel stays under it while the rest come');
    const rowsV = view(c).hcLines;
    const card = rowsV.filter((r) => r.title === 'NOT PICKED UP YET')[0];
    ok(card && card.hasSub && card.sub === 'ROBIN LAKE TIDE · −2,100 sats · TODAY 10:41' && card.opens,
      'C2 the card names its payment as HISTORY does: its title, amount and date; and it opens', card && card.sub);
    W.release();
    W.release();
    await pause(10);
    ok(view(c).hcWheel === false && view(c).hcWheelSay === '', 'W1 the checks end: the wheel is gone, and nothing more is said to a screen reader');
    const locked = lines(c).filter((l) => /locked to the person you sent it to/.test(l.text))[0];
    ok(!!locked && (locked.chips || []).length === 0, 'C3 a token locked to the person it was sent to: no TAKE IT BACK', locked && JSON.stringify(locked.chips));
    ok(/only they can take it/.test(locked.text) && /can’t be taken back/.test(locked.text), 'C3 and it says it is waiting for them', locked.text);
    const heldCard = view(c).hcLines.filter((r) => r.title === 'HELD FOR THE MINT')[0];
    ok(heldCard && heldCard.sub === '30 sats · Minibits' && !heldCard.opens, 'C2 a finding with no row of its own: its amount and mint, nothing to open', heldCard && heldCard.sub);
    ok(lines(c).some((l) => l.text === 'Is your missing money one of these?'), 'C1 then the question, as before');

    // the card tapped: HISTORY's detail of that payment, and back to the chat
    card.open();
    ok(c.hcNow().open === false && c.state.screen === 'txDetail' && c.opened[0] === 'h-plain', 'C4 the card tapped opens that payment’s detail');
    c.back();
    await pause(5);
    ok(c.hcNow().open === true && c.state.screen === 'home', 'C4 back from the detail: the chat again, where it was');
    c.openTx(c.rows[1]);
    c.hcSet({ open: false });
    c.back();
    await pause(5);
    ok(c.hcNow().open === false, 'C4 a detail opened some other way does not bring the chat back');
    c.hxShow();

    // TAKE IT BACK acts on its own card: no new search, the wheel while the mint answers, the button gone after
    let scans = 0;
    const scanWas = W.findLostScan;
    W.findLostScan = (o) => { scans += 1; return scanWas.call(W, o); };
    let finish = null;
    W.takeBackToken = (t) => { W.took = t; return new Promise((r) => { finish = r; }); };
    const plainLine = lines(c).filter((l) => l.id === plain.id)[0];
    const chip = plainLine.chips.filter((x) => x.label === 'TAKE IT BACK')[0];
    const before = lines(c).length;
    chip.tap();
    await pause(5);
    ok(scans === 0 && !lines(c).slice(before).some((l) => /Let’s find it/.test(l.text)), 'C5 TAKE IT BACK starts no new search');
    ok(W.took === rowTok && view(c).hcWheel === true, 'C5 it takes back that card’s own token, the wheel up while the mint answers');
    ok(c.hcNow().open !== false, 'C5 and the chat stays where it is');
    finish({ sats: 2100, unit: 'sat', amount: 2100, host: 'mint.minibits.cash' });
    await pause(5);
    ok(lines(c).some((l) => l.text === 'Foxy took back 2,100 sats they had not spent.') && view(c).hcWheel === false, 'C5 the answer under it, the wheel gone',
      JSON.stringify(lines(c).slice(-2).map((l) => l.text)));
    ok((lines(c).filter((l) => l.id === plain.id)[0].chips || []).length === 0, 'C5 and the card’s button is gone once it is done');
    // a take back the mint refuses: its words, and no wheel left behind
    c.rows.push({ hash: 'h-2', dir: 'out', sats: 9, unit: 'sat', token: 'cashuBtwo', atMs: Date.now() });
    W.takeBackToken = () => Promise.reject(new Error('That token is locked to someone else’s key, so this wallet cannot claim it.'));
    c.flDo({ op: 'takeBack', ref: 'h-2' }, { code: 'ecash-out-waiting', hash: 'h-2', amount: 9, unit: 'sat' }, {});
    await pause(5);
    ok(/locked to someone else/.test(lines(c)[lines(c).length - 1].text) && view(c).hcWheel === false, 'W2 a take back that failed: its words, the wheel gone');
  }

  /* W3: a mint's check (CHECKING) is the wheel, which its answer replaces; with no answer in time, the existing words */
  {
    const c = chatApp(mk());
    c._fl = { chat: true, answers: {}, trail: [] };
    c.hxShow();
    c.flCard({ title: 'CHECKING', reason: 'Asking the mint…' });
    ok(view(c).hcWheel === true && !lines(c).some((l) => l.text === 'Asking the mint…'), 'W3 a check under way is the wheel, not a line of words');
    c.flAnswer({ code: 'out-paid', mint: 'https://mint.minibits.cash/Bitcoin' }, {});
    ok(view(c).hcWheel === false && lines(c)[lines(c).length - 1].title === 'PAID', 'W3 its answer takes the wheel’s place');
    c.HX_MINT_MS = 30;
    c.flCard({ title: 'CHECKING' });
    await pause(80);
    ok(view(c).hcWheel === false && lines(c)[lines(c).length - 1].text === 'The mint did not answer.', 'W3 no answer in time: the wheel goes, with the existing words');
  }

  /* W4: a report made and sent: the wheel while each runs, gone after, and after a failure */
  {
    let sendNow = null;
    const W = {
      routeOpen: () => true, privacy: () => ({ tor: 'up' }), reason: (e) => String((e && e.message) || e),
      problemBuild: () => new Promise((r) => setTimeout(() => r({ body: 'BODY', code: 'F-1', notes: [] }), 20)),
      problemSend: () => new Promise((r, no) => { sendNow = { r, no }; }),
      helpThreadOpen: () => {}, helpThreads: () => [],
    };
    const c = chatApp(W);
    c.rpNoteText = () => '';
    c.hxShow();
    c._hx = { kind: 'other', from: 'menu', text: 'it froze', answers: {} };
    c.hxMake();
    ok(view(c).hcWheel === true, 'W4 the report being made: the wheel');
    await until(() => view(c).hcWheel === false, 1000);
    ok(view(c).hcWheel === false && /This goes to the Foxy team/.test(lines(c)[lines(c).length - 1].text), 'W4 made: the wheel gone, what goes said');
    c.hxSend();
    ok(view(c).hcWheel === true && !lines(c).some((l) => l.text === 'Sending the report…'), 'W4 sending: the wheel, where "Sending the report…" was');
    sendNow.no(new Error('no route'));
    await pause(5);
    ok(view(c).hcWheel === false && /The report did not send/.test(lines(c)[lines(c).length - 1].text), 'W4 a send that failed: its words, the wheel not left behind');
    c.hxSend();
    sendNow.r({ code: 'F-1' });
    await pause(5);
    ok(view(c).hcWheel === false, 'W4 a send that went: the wheel gone');
  }

  /* W5: the chat server's answer (busy) and a team request's answer being made both show the wheel */
  {
    const c = chatApp(mk());
    c.hxShow();
    c.hcSet({ busy: true, status: 'Thinking…' });
    ok(view(c).hcWheel === true, 'W5 the chat server thinking: the wheel');
    c.hcStop();
    ok(view(c).hcWheel === false, 'W5 stopped or answered: gone');
    c._hxBuilt = { 'F-1:q1': { busy: true } };
    ok(view(c).hcWheel === true, 'W5 a team request’s answer being made: the wheel');
    c._hxBuilt = { 'F-1:q1': { body: 'x' } };
    ok(view(c).hcWheel === false, 'W5 made: gone');
    c.hcSet({ open: false, busy: true });
    ok(view(c).hcWheel === false && view(c).hcWheelSay === '', 'W5 a closed chat draws no wheel');
  }

  /* W6: the markup: the wheel is FOXY's next bubble after the lines, and one polite live region says "Checking…" */
  {
    const markup = fs.readFileSync(path.join(ROOT, 'build', 'markup.html'), 'utf8');
    const iLines = markup.indexOf('<sc-for list="{{ hcLines }}"');
    const iWheel = markup.indexOf('<sc-if value="{{ hcWheel }}">');
    const iSay = markup.indexOf('{{ hcWheelSay }}');
    ok(iLines > 0 && iWheel > iLines && iSay > iWheel, 'W6 the wheel is drawn after the chat’s lines');
    const sayTag = markup.slice(markup.lastIndexOf('<div', iSay), iSay);
    ok(/role="status"/.test(sayTag) && /aria-live="polite"/.test(sayTag) && (markup.match(/\{\{ hcWheelSay \}\}/g) || []).length === 1,
      'W6 one polite live region, outside the wheel, so it is said once per wait');
    ok(/data-hc-wait aria-hidden="true"[^>]*>[^]*?animation:spinLoop/.test(markup.slice(iWheel, iWheel + 900)), 'W6 the wheel is the app’s own spinner, hidden from screen readers');
    ok(/sc-camel-on-click="\{\{ l\.open \}\}"/.test(markup) && /\{\{ l\.sub \}\}/.test(markup), 'C2 a chat card can carry its payment line and be tapped');
  }
}

/* ---------------- R and T: which four cards, and the take back's edges ---------------- */
async function rankAndTakeParts(only) {
  const MB = 'https://mint.minibits.cash/Bitcoin';
  const OWN = new Function('return class O {' + ['03-send.js', '07-history-tokens-mints.js'].map((f) => fs.readFileSync(path.join(ROOT, 'build', 'app', f), 'utf8')).join('\n') + '}')();
  // a stand-in wallet whose scan says what `steps` give, one per `release`, and ends with `last` (the whole answer)
  const mk = (steps, last) => {
    let rel = [];
    const W = {
      routeOpen: () => true, privacy: () => ({ tor: 'up' }), tag: () => {}, reason: (e) => String((e && e.message) || e),
      findLostScan(onItem) {
        return new Promise((done) => {
          const items = [];
          rel = steps.map((v) => () => { items.push(v); if (onItem) onItem(v); }).concat([() => done({ items: items.concat(last || []), offline: false })]);
        });
      },
    };
    W.release = (n) => { for (let i = 0; i < (n || 1); i++) { const f = rel.shift(); if (f) f(); } };
    return W;
  };
  const waiting = (h, amount) => ({ code: 'ecash-out-waiting', hash: h, mint: MB, amount, unit: 'sat', fix: { op: 'takeBack', ref: h } });
  const locked = { code: 'ecash-out-locked', hash: 'h-l', mint: MB, amount: 700, unit: 'sat', until: 0 };
  const paid = { code: 'ln-in-paid', mint: MB, amount: 5000, unit: 'sat', fix: { op: 'collect', ref: 'q-paid' } };
  const cards = (c) => lines(c).filter((l) => l.keep && l.title);

  /* R1: a locked card and four sent tokens first, then the paid invoice: the invoice is shown the moment it comes */
  if (only !== 'T') {
    const W = mk([locked, waiting('h-1', 1), waiting('h-2', 2), waiting('h-3', 3), waiting('h-4', 4), paid]);
    const c = chatApp(W);
    c.hxFindStart();
    await pause(5);
    W.release(4);
    await pause(5);
    ok(cards(c).length === 4 && cards(c).some((l) => /locked to the person/.test(l.text)), 'R1 the first four that come are shown as they come');
    W.release();
    await pause(5);
    ok(cards(c).length === 4 && !cards(c).some((l) => /locked to the person/.test(l.text)), 'R1 a token TAKE IT BACK can bring back takes the place of a card with no button');
    W.release();
    await pause(5);
    const now = cards(c);
    ok(now.length === 4 && now.some((l) => l.title === 'PAID, NOT COLLECTED' && (l.chips || []).some((x) => x.label === 'COLLECT IT')),
      'R1 the paid invoice that came last is shown, with COLLECT IT, four cards still', JSON.stringify(now.map((l) => l.title)));
    ok(view(c).hcWheel === true, 'R1 the wheel stays while the checks run');
    W.release();
    await pause(5);
    const ask = lines(c).filter((l) => l.text === 'Is your missing money one of these?')[0];
    ok(!!ask && view(c).hcWheel === false, 'R1 then the question, the wheel gone');
    ask.chips[0].tap();
    await pause(5);
    const which = lines(c).filter((l) => l.text === 'Which one?')[0];
    ok(!!which && which.chips.length === 4 && which.chips[0].label === 'PAID, NOT COLLECTED', 'R1 WHICH ONE? lists the four, the money owed to the person first',
      which && JSON.stringify(which.chips.map((x) => x.label)));
  }

  /* R2: a finding the scan gives only in its whole answer still takes the place of a lesser card at the end */
  if (only !== 'T') {
    const W = mk([locked, waiting('h-1', 1), waiting('h-2', 2), waiting('h-3', 3)], [paid]);
    const c = chatApp(W);
    c.hxFindStart();
    await pause(5);
    W.release(4);
    await pause(5);
    ok(cards(c).length === 4 && !cards(c).some((l) => l.title === 'PAID, NOT COLLECTED'), 'R2 four up, the invoice not said yet');
    W.release();
    await pause(5);
    ok(cards(c).length === 4 && cards(c).some((l) => l.title === 'PAID, NOT COLLECTED') && !cards(c).some((l) => /locked to the person/.test(l.text)),
      'R2 at the scan’s end the paid invoice is shown in place of the card with no button', JSON.stringify(cards(c).map((l) => l.title)));
    eq(['ln-in-paid', 'ecash-out-waiting', 'ecash-out-locked', 'out-pending', 'mint-silent', 'held', 'step-running'].map((code) => c.hxFindRank(
      { code, fix: code === 'ecash-out-locked' || code === 'step-running' ? null : { op: 'x' } })), [0, 1, 3, 2, 2, 0, 3], 'R the ranks');
  }

  /* T1 (L4): TAKE IT BACK tapped while the checks run: the wheel stays until the take back ends, past the checks' end */
  if (only !== 'R') {
    const W = mk([waiting('h-plain', 2100), waiting('h-2', 9)]);
    const c = chatApp(W);
    c.rows = [{ hash: 'h-plain', dir: 'out', sats: 2100, unit: 'sat', token: 'cashuBplain', atMs: Date.now() },
      { hash: 'h-2', dir: 'out', sats: 9, unit: 'sat', token: 'cashuBtwo', atMs: Date.now() }];
    c.hxFindStart();
    await pause(5);
    W.release();
    await pause(5);
    let finish = null;
    W.takeBackToken = () => new Promise((r) => { finish = r; });
    lines(c).filter((l) => l.title === 'NOT PICKED UP YET')[0].chips[0].tap();
    await pause(5);
    W.release(2);
    await pause(5);
    ok(lines(c).some((l) => l.text === 'Is your missing money one of these?') && view(c).hcWheel === true, 'T1 L4 the checks end while the take back runs: the wheel stays');
    finish({ sats: 2100, unit: 'sat', amount: 2100 });
    await pause(5);
    ok(view(c).hcWheel === false && lines(c).some((l) => l.text === 'Foxy took back 2,100 sats they had not spent.'), 'T1 L4 the take back ends: its answer, the wheel gone');
    // the other way round: a take back that ends while the checks still run leaves the checks' wheel up
    const W2 = mk([waiting('h-plain', 2100), waiting('h-2', 9)]);
    const c2 = chatApp(W2);
    c2.rows = c.rows;
    c2.hxFindStart();
    await pause(5);
    W2.release();
    await pause(5);
    W2.takeBackToken = () => Promise.resolve({ sats: 2100, unit: 'sat', amount: 2100 });
    lines(c2).filter((l) => l.title === 'NOT PICKED UP YET')[0].chips[0].tap();
    await pause(5);
    ok(lines(c2).some((l) => /Foxy took back 2,100/.test(l.text)) && view(c2).hcWheel === true, 'T1 L4 a take back done before the checks: the checks’ wheel stays');
    W2.release(2);
    await pause(5);
    ok(view(c2).hcWheel === false, 'T1 L4 and goes when they end');
    // the checks' own time limit is still kept while a take back runs
    const W3 = mk([waiting('h-plain', 2100)]);
    const c3 = chatApp(W3);
    c3.rows = c.rows;
    c3.HX_SCAN_MS = 60;
    c3.hxFindStart();
    await pause(5);
    W3.release();
    await pause(5);
    let fin3 = null;
    W3.takeBackToken = () => new Promise((r) => { fin3 = r; });
    lines(c3).filter((l) => l.title === 'NOT PICKED UP YET')[0].chips[0].tap();
    await pause(120);
    ok(lines(c3).some((l) => l.text === 'The mint did not answer.') && view(c3).hcWheel === true, 'T1 L4 the checks time out: said so, and the take back’s wheel stays');
    fin3({ sats: 2100, unit: 'sat', amount: 2100 });
    await pause(5);
    ok(view(c3).hcWheel === false, 'T1 L4 gone once the take back ends');
  }

  /* T2 (L3): an Ecash ID take back names what came back for this card alone */
  if (only !== 'R') {
    const W = mk([]);
    const c = chatApp(W);
    c.hxShow();
    c._fl = { chat: true, answers: {}, trail: [] };
    const v = { code: 'ecash-out-waiting', hash: 'h-id', mint: MB, amount: 500, unit: 'sat', fix: { op: 'refund', ref: 'h-id' } };
    const card = c.hxFinding(v);
    W.cashuIdWatch = () => Promise.resolve({ back: 1, collected: 0, rows: [{ id: 'r2', hash: 'h-other', how: 'back', amount: 300, unit: 'sat' }] });
    c.flDo(v.fix, v, { line: card.id });
    await pause(5);
    ok(lines(c)[lines(c).length - 1].text === 'The mint did not answer.' && (lines(c).filter((l) => l.id === card.id)[0].chips || []).length === 1,
      'T2 L3 another payment came back, not this one: not said as this one’s; its button stays', lines(c)[lines(c).length - 1].text);
    W.cashuIdWatch = () => Promise.resolve({ back: 1, collected: 0, rows: [{ id: 'r1', hash: 'h-id', how: 'back', amount: 480, unit: 'sat' }] });
    c.flDo(v.fix, v, { line: card.id });
    await pause(5);
    ok(lines(c)[lines(c).length - 1].text === 'Foxy took back 480 sats they had not spent.' && (lines(c).filter((l) => l.id === card.id)[0].chips || []).length === 0,
      'T2 L3 this one came back: the amount that came back for it, and its button gone', lines(c)[lines(c).length - 1].text);
    const card2 = c.hxFinding(Object.assign({}, v, { hash: 'h-id2', fix: { op: 'refund', ref: 'h-id2' } }));
    W.cashuIdWatch = () => Promise.resolve({ back: 0, collected: 1, rows: [{ id: 'r3', hash: 'h-id2', how: 'collected', amount: 0 }] });
    c.flDo({ op: 'refund', ref: 'h-id2' }, Object.assign({}, v, { hash: 'h-id2' }), { line: card2.id });
    await pause(5);
    ok(lines(c)[lines(c).length - 1].title === 'PICKED UP', 'T2 L3 this one was collected by them: said so');
  }

  /* T3 (L5): the detail's way back, and RECLAIM while the chat's TAKE IT BACK runs */
  if (only !== 'R') {
    const W = mk([]);
    const c = chatApp(W);
    delete c.openTx;
    c.openTx = OWN.prototype.openTx;
    c.reclaimFromTx = OWN.prototype.reclaimFromTx;
    c.receiptCheck = () => {};
    c.showMelt = () => {}; c.hideMelt = () => {}; c.group = (n) => String(n);
    const row = { hash: 'h-plain', dir: 'out', sats: 2100, unit: 'sat', token: 'cashuBplain', atMs: Date.now() };
    c.rows = [row];
    c.hxShow();
    c.hxOpenTx(row);
    ok(c.state.screen === 'txDetail' && !!c._hxDetail, 'T3 L5 a finding’s payment opened from the chat');
    // left by HOME, then the same payment opened from HISTORY: back goes back to HISTORY's way, not the chat
    c.setState({ screen: 'home', stack: [] });
    c.go = (sc) => c.setState((p) => ({ screen: sc, stack: p.stack.concat([p.screen]) }));
    c.go('history');
    c.openTx(row);
    c.back();
    await pause(5);
    ok(c.hcNow().open === false && c.state.screen === 'history', 'T3 L5 opened again from HISTORY: back is HISTORY, not the chat');
    // RECLAIM from the chat's detail goes home: the marker goes with it
    c.hxShow();
    c.hxOpenTx(row);
    W.takeBackToken = () => Promise.resolve({ sats: 2100, unit: 'sat', host: 'm' });
    c.reclaimFromTx(row.token, row.hash);
    await pause(5);
    ok(c.state.screen === 'home' && !c._hxDetail, 'T3 L5 RECLAIM from that detail: home, and its back is the chat’s no more');
    // while the chat's TAKE IT BACK runs on it: RECLAIM is not offered on its detail, and not run
    let calls = 0;
    W.takeBackToken = () => { calls += 1; return new Promise(() => {}); };
    c._fl = { chat: true, answers: {}, trail: [] };
    const v = waiting('h-plain', 2100);
    const card = c.hxFinding(v);
    c.flDo(v.fix, v, { line: card.id, tx: row });
    await pause(5);
    c.setState({ screen: 'txDetail', tx: row, txReclaiming: false });
    c.reclaimFromTx(row.token, row.hash);
    ok(calls === 1 && !c.state.txReclaiming, 'T3 L5 RECLAIM on that detail while the take back runs: nothing is run twice');
    const hist = fs.readFileSync(path.join(ROOT, 'build', 'app', '26-render-history-and-contacts.js'), 'utf8');
    ok(/txCanReclaim: [^\n]*!\(this\._hxTaking && tx\.hash && this\._hxTaking\[tx\.hash\]\)/.test(hist), 'T3 L5 and the detail does not offer RECLAIM meanwhile');
    // and the chat's TAKE IT BACK does not start while RECLAIM runs on that payment
    const c2 = chatApp(W);
    c2.rows = [row];
    c2._fl = { chat: true, answers: {}, trail: [] };
    c2.hxShow();
    c2.setState({ screen: 'txDetail', tx: row, txReclaiming: true });
    calls = 0;
    c2.flDo(v.fix, v, { tx: row });
    await pause(5);
    ok(calls === 0, 'T3 L5 the chat’s TAKE IT BACK waits out a RECLAIM running on the same payment');
  }

  /* La (re-review L-a): the checks' time limit starts again with each answer, so "did not answer" is never said while answers
   * still come; with nothing answering for that long, it is */
  if (only !== 'R') {
    let onA = null, onI = null, done = null;
    const W = { routeOpen: () => true, privacy: () => ({ tor: 'up' }), tag: () => {}, reason: (e) => String(e),
      findLostScan(onItem, onAnswer) { onI = onItem; onA = onAnswer; return new Promise((r) => { done = r; }); } };
    const c = chatApp(W);
    c.HX_SCAN_MS = 100;
    c.hxFindStart();
    await pause(5);
    for (let i = 0; i < 5; i++) { await pause(60); if (i === 2) onI(waiting('h-' + i, 5)); else onA(); }
    ok(!lines(c).some((l) => l.text === 'The mint did not answer.') && view(c).hcWheel === true, 'La answers still coming past the time limit: no "did not answer", the wheel up');
    await pause(150);
    ok(lines(c).some((l) => l.text === 'The mint did not answer.'), 'La nothing for the whole time limit: said, as before');
    done({ items: [], offline: false });
  }

  /* Lc (re-review L-c): a card whose button was pressed keeps its place when a higher finding comes */
  if (only !== 'T') {
    const pend = (k) => ({ code: 'out-pending', mint: MB, amount: k, unit: 'sat', fix: { op: 'settle' } });
    const W = mk([pend(1), pend(2), pend(3), pend(4), paid]);
    W.sweepMelts = () => new Promise(() => {});
    const c = chatApp(W);
    c.hxFindStart();
    await pause(5);
    W.release(4);
    await pause(5);
    const last = cards(c)[3];
    last.chips[0].tap();
    await pause(5);
    W.release();
    await pause(5);
    ok(cards(c).some((l) => l.id === last.id) && cards(c).some((l) => l.title === 'PAID, NOT COLLECTED') && cards(c).filter((l) => l.title === 'STILL WITH THE MINT').length === 3,
      'Lc the card whose CHECK AGAIN runs stays; another of its rank makes room', JSON.stringify(cards(c).map((l) => l.title)));
  }
}
