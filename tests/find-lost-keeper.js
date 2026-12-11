'use strict';
/* find-lost-keeper.js — FIND LOST MONEY after the keeper's first phone test (Build 34, 2026-12-11; build/wallet/08r-find-lost.js,
 * build/app/26x-help-flows.js, build/app/26zb-find-lost.js).
 *
 *     node tests/find-lost-keeper.js
 *
 *   S  speed: sixteen sent tokens at a mint answering each check in 1.5 s (the 17 Pro's log: one check a token, one after
 *      another, 13 s before the first answer). Every Y of a mint goes in as few checks as it allows (100 a check), three
 *      checks at most at once, mints side by side, and each token is said as its answer comes: the first in under 3 s
 *   L  locked to another key: never TAKE IT BACK; plain ecash, ecash already signed for by this phone and an Ecash ID
 *      payment past its time lock are; one before its time lock says when it comes back
 *   C  the chat: each finding a card naming its payment as HISTORY does, tapped to open that payment's detail and back to the
 *      chat after; TAKE IT BACK acts on its own card (no new search); a locked card has no button
 *   W  the wheel: up while ASK FOXY waits on anything (the checks, a mint, a take back, a report made and sent, the chat
 *      server), under the last card while findings come in, gone with the answer, never left behind on an error, and gone
 *      with the existing words when nothing answers in time; one polite "Checking…" for a screen reader
 *
 * What runs here (so tools/affected-suites.js knows): flScan flSentWaiting flTakeBackHow flPartsAtOnce flYsPerCall flYsStates
 * flRowCase flSentCase, and in the app hxFindStart hxFinding hxTxOfFinding hxFindingWhere hxPayName hxOpenTx hxDetailBack
 * hxTakeBack hxWaitOn hxWaitOff hxBuilding hxAdd hxCard hxMake hxSend hxRow hxBlank helpChatVals (hcWheel, hcWheelSay, openLabel)
 * flScanStart flWords flFixLabel flDo, and the limits FL_YS_PER_CALL FL_CALLS_AT_ONCE HX_SCAN_MS HX_MINT_MS HX_TAKE_MS HX_REPORT_MS.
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
        const rec = { path: p, n: 0, at: Date.now() - ctx.t0, done: -1 };
        try { rec.n = (JSON.parse(m.body || '{}').Ys || []).length; } catch (e) { rec.n = 0; }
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
  /* ---------------- S: speed ---------------- */
  if (!ONLY || ONLY === 'S') {
    const c = page();
    await c.W.connect(MINT, null, null, { remember: true });
    await pause(20);
    const w = c.window;
    const meta = {};
    for (let i = 0; i < 16; i++) meta['tok-' + i] = { token: tokenAt(w, MINT, [8, 4, 2, 1, 16, 32, 64, 1]).text, to: '' };
    w.localStorage.setItem('foxy.txmeta', JSON.stringify(meta));
    c.delay = (p) => (p === '/v1/checkstate' ? 1500 : 0);
    c.asked.length = 0;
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
    let most = 0;
    checks.forEach((a) => { const at = checks.filter((b) => b.at <= a.at && (b.done < 0 || b.done > a.at)).length; if (at > most) most = at; });
    console.log('      S timing at 1.5 s a check: first result ' + first + ' ms, all ' + total + ' ms, ' + checks.length + ' checks ('
      + checks.map((a) => a.n).join('+') + ' Ys), at most ' + most + ' at once');
    ok(sent.length === 16, 'S every one of the sixteen tokens nobody picked up is found', String(sent.length));
    ok(first < 3000, 'S the first result shows in under 3 s (target), not after every token was asked', first + ' ms');
    ok(checks.length === 2 && checks.every((a) => a.n <= 100), 'S 128 Ys in two checks of 100 at most', JSON.stringify(checks.map((a) => a.n)));
    ok(most <= 3 && most >= 2, 'S the checks run side by side, three at most at once', String(most));
    ok(total < 4000, 'S and all of it in about one check’s time', total + ' ms');
    // more than a mint takes in three checks: four of 100, never more than three out at once
    const many = {};
    for (let i = 0; i < 50; i++) many['m-' + i] = { token: tokenAt(w, MINT, [8, 4, 2, 1, 16, 32, 64, 1]).text };
    w.localStorage.setItem('foxy.txmeta', JSON.stringify(many));
    c.delay = (p) => (p === '/v1/checkstate' ? 300 : 0);
    c.asked.length = 0;
    const big = await c.W.findLostScan();
    const bigChecks = c.asked.filter((a) => a.path === '/v1/checkstate');
    let bigMost = 0;
    bigChecks.forEach((a) => { const at = bigChecks.filter((b) => b.at <= a.at && b.done > a.at).length; if (at > bigMost) bigMost = at; });
    ok(big.items.filter((v) => /^ecash-out-/.test(v.code)).length === 50 && bigChecks.length === 4 && bigMost === 3,
      'S 400 Ys: four checks of 100, three at most at once, every token found', JSON.stringify({ n: bigChecks.map((a) => a.n), most: bigMost }));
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
    c.mint().handle = (m) => (new URL(m.url).pathname === '/v1/checkstate' ? '500\n{"detail":"down"}' : realHandle(m));
    const down = await c.W.findLostScan();
    eq(down.items.filter((v) => /^ecash-out-/.test(v.code)).map((v) => v.hash).sort(), ['tok-x', 'tok-y'], 'S a mint that did not answer: both still listed');
    c.mint().handle = realHandle;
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

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL  threw: ' + (e && e.stack || e)); process.exit(1); });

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
