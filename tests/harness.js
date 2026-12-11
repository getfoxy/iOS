/* harness.js — load foxy-wallet.js in Node, with a mint that does as it is told.
 *
 * The wallet is a browser script that expects localStorage, a cashu-ts global
 * and a native bridge. This supplies all three, so its behaviour can be tested
 * in a second rather than on a phone. The native side is the phone
 * (nativePhone, below), which keeps the seed and the counters as the app does:
 * the wallet has no other seed path, and refuses to connect without a bridge.
 *
 * The mint here is a stub. That is a real limit and worth stating: it tests
 * what the wallet does with an answer, not what a mint actually answers. The
 * findings that needed a real mint — fee arithmetic, the melt state machine —
 * came from moving sats, and tools/live/README.md is where those live.
 */
'use strict';
require('./page-store');   // the store under every page (tests/page-store.js)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
// the seed a phone holds unless a test says otherwise: an install that already has one
const PHONE_WORDS = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

/* The wallet refuses a card PIN that names no card (08a-flashcard.js `cardPinUnbound`: `only`, `card`, or `anyCard: true` for a
 * blank card's set-up). The suites call its card functions straight, as no page does, mostly with the one card they hold: a call
 * whose caller is a test file itself (a frame under tests/, not code lifted from the app with new Function) is read as for any
 * card. A call from the page, from the app class however it is loaded, or from the wallet itself is held to the rule as it ships.
 * FOXY_PIN_STRICT=1 holds the tests' own calls to it too (tests/pin-names-card.js runs the refusal that way). */
const CARD_PIN_FNS = ['cardSetUp', 'cardSetUpFor', 'cardGuestLook', 'cardMend', 'cardGiveUp', 'cardClaim', 'cardChangePin', 'cardReset',
  'cardEmptyAndReset', 'cardSetLimit', 'cardWrite', 'cardAdd', 'cardTransfer', 'cardPay', 'cardPickupPay', 'cardWithdraw', 'cardRenew', 'cardPickup'];
function calledFromTest() {
  // [0] Error, [1] calledFromTest, [2] the wrapper, [3] its caller
  const caller = String(new Error().stack || '').split('\n')[3] || '';
  return !/eval at|<anonymous>/.test(caller) && /[\/\\]tests[\/\\][^\/\\]+\.js:\d+:\d+\)?\s*$/.test(caller);
}
function pinFromTests(W) {
  if (process.env.FOXY_PIN_STRICT === '1') return;
  // cardKeysAsk(link, card, pin, opts) takes the card the PIN is for as `only`: a test's own call names the card it passes
  if (typeof W.cardKeysAsk === 'function') {
    const ka = W.cardKeysAsk;
    W.cardKeysAsk = function (link, card, pin, opts) {
      const args = Array.prototype.slice.call(arguments);
      if (pin && !(opts && (opts.only || opts.pinFirst)) && card && card.key && calledFromTest()) args[3] = Object.assign({}, opts || {}, { only: card.key });
      return ka.apply(this, args);
    };
  }
  for (const n of CARD_PIN_FNS) {
    const f = W[n];
    if (typeof f !== 'function') continue;
    W[n] = function (link, opts) {
      const args = Array.prototype.slice.call(arguments);
      if (opts && typeof opts === 'object' && (opts.pin || opts.newPin) && !opts.only && !opts.card && opts.anyCard === undefined && calledFromTest()) {
        args[1] = Object.assign({}, opts, { anyCard: true });
      }
      return f.apply(this, args);
    };
  }
}

/* What the page hands the phone to send to another Foxy or a relay (`onionPost`, `nostrSend`), written one JSON line each to
 * the file FOXY_DELIVERY_CAPTURE names, when it names one: the corpus FoxyTests/DeliveryRulesTests checks against the phone's
 * own rules (Foxy/Bridge/DeliveryRules.swift), so a rule that would refuse what the page really sends is seen on a Mac. */
function captureDeliveries(w) {
  const file = process.env.FOXY_DELIVERY_CAPTURE;
  const h = file && w.webkit && w.webkit.messageHandlers && w.webkit.messageHandlers.foxy;
  if (!h) return;
  const post = h.postMessage;
  h.postMessage = (m) => {
    if (m && (m.action === 'onionPost' || m.action === 'nostrSend') && typeof m.body === 'string') {
      try { fs.appendFileSync(file, JSON.stringify({ action: m.action, body: m.body, target: m.target || m.url || '', suite: path.basename(process.argv[1] || '') }) + '\n'); } catch (e) {}
    }
    return post(m);
  };
}

/* The wallet in jsdom. Its native side is a phone: o.phone, or a new one
 * holding o.words (PHONE_WORDS by default; '' is a phone with no seed yet),
 * with Tor up. Actions the phone does not know go to o.bridge(window, message).
 * o.phone === false loads a page with no bridge at all, as a browser has. */
function load(opts) {
  const o = opts || {};
  const { JSDOM } = require('jsdom');
  const dom = new JSDOM('<body></body>', {
    runScripts: 'dangerously',
    url: 'https://foxy.test/',
    // jsdom's own store stops at 5,000,000 characters; WebKit's holds 5 MiB of one-byte characters, which
    // tests/store-full.js reaches, so jsdom's is set above it and the suite's own cap is the one that refuses
    storageQuota: 16 * 1024 * 1024,
  });
  const w = dom.window;

  // the globals the wallet expects before it runs
  w.CashuTS = o.cashu || {};
  if (o.storage) {
    for (const [k, v] of Object.entries(o.storage)) w.localStorage.setItem(k, v);
  }
  const phone = o.phone === false ? null
    : (o.phone || nativePhone({ words: o.words === undefined ? PHONE_WORDS : o.words, window: o.window }));
  if (phone) {
    w.webkit = { messageHandlers: { foxy: { postMessage: m => {
      const got = phone.answer(w, m);
      // a screen still open answers when it closes
      if (got) return Promise.resolve(got).then((r) => setTimeout(() => w.FoxyWallet._scanResult(m.id, r[0], r[1]), 0));
      if (o.bridge) return o.bridge(w, m);
    } } } };
  } else if (o.bridge) {
    w.webkit = { messageHandlers: { foxy: { postMessage: m => o.bridge(w, m) } } };
  }
  captureDeliveries(w);

  const s = w.document.createElement('script');
  s.textContent = fs.readFileSync(process.env.FOXY_WALLET_JS || path.join(ROOT, 'Web', 'foxy-wallet.js'), 'utf8');
  w.document.body.appendChild(s);

  const W = w.FoxyWallet;
  if (!W) throw new Error('foxy-wallet.js did not define FoxyWallet');
  pinFromTests(W);
  if (W.requireVpn) W.requireVpn(false);   // no gate in a test
  // no circuit is opened ahead of time unless a test asks: it is a request to the mint nobody made
  W._spareOff = !o.spare;
  // nor is the newest Bitcoin block header fetched for the cards on its own (Tor up, the app back, a card tapped), unless a test asks (`headers`)
  W._headersOff = !o.headers;
  W._headerAfterMs = 0;
  if (phone) W._privacy({ tor: 'up', progress: 100, everUp: true });
  // background checks unpaused, unless a test asks for a pause (sweepPause)
  W._sweepPause = o.sweepPause || [0, 0];
  // nor is a route that is "on its way" waited for, unless a test is about that wait (routeSoon)
  W._routeWaitMs = o.routeWaitMs || 0;
  W._keysetCheckDelay = o.keysetCheckDelay || [0, 0];
  return { W, window: w, storage: w.localStorage, phone };
}

/* A proof, shaped the way the mint returns them. */
let n = 0;
function proof(amount, secret) {
  n += 1;
  // The counter goes at the END. Padding it to the left and truncating to 64
  // gave every proof the same secret, which made a proof-corruption test pass
  // for the wrong reason.
  const tag = String(n).padStart(8, '0');
  return {
    amount: amount,
    secret: secret || ('0'.repeat(56) + tag),
    C: '02' + '0'.repeat(56) + tag,
    id: '00b4cd27d8861a44',
  };
}

/* A cashu-ts stand-in, enough for connect() to finish.
 *
 * Most of the wallet's surface is unreachable until mintUrl is set, and only
 * connect() sets it — so a test that touches the proof list has to get through
 * loadMint() first. This is not a mint: it answers, it does not decide. What a
 * real mint actually does is tools/live/README.md's job.
 */
function stubCashu(behaviour) {
  const b = behaviour || {};
  class Wallet {
    constructor(url, opts) {
      this.mintUrl = typeof url === 'string' ? url : (url && url.mintUrl);
      this.opts = opts || {};
      this.keysetId = '00b4cd27d8861a44';
      this.on = { countersReserved: () => {} };
    }
    loadMint() { return Promise.resolve(); }
    getKeySets() { return Promise.resolve([{ id: this.keysetId, unit: 'sat' }]); }
    checkProofsStates(ps) {
      const spent = new Set(b.spent || []), pending = new Set(b.pending || []);
      return Promise.resolve((ps || []).map(
        p => ({ state: spent.has(p.secret) ? 'SPENT' : pending.has(p.secret) ? 'PENDING' : 'UNSPENT' })));
    }
    batchRestore() { return Promise.resolve({ proofs: b.restore || [] }); }
    // an invoice nobody has paid: the sweep leaves it alone
    checkMintQuoteBolt11() { return Promise.resolve({ state: 'UNPAID' }); }
  }
  return { Wallet, Mint: Wallet, getDecodedToken: t => t, getEncodedToken: t => t };
}

/* Load, then connect, so the proof list is reachable. */
async function connected(opts) {
  const o = opts || {};
  const url = o.mint || 'https://m.test';
  const ctx = load(Object.assign({}, o, { cashu: stubCashu(o.behaviour) }));
  await ctx.W.connect(url, { remember: true });
  return ctx;
}

/* The page as it ships: Web/bip39.js, Web/cashu-ts.js and Web/foxy-wallet.js
 * in one jsdom window, with `o.bridge(window, message)` as the native side.
 * `o.before(window)` runs after the libraries and before the wallet. */
function loadReal(opts) {
  const o = opts || {};
  const { JSDOM } = require('jsdom');
  const dom = new JSDOM('<body></body>', { runScripts: 'dangerously', url: 'https://foxy.test/', storageQuota: 16 * 1024 * 1024 });   // above WebKit's 5 MiB (tests/store-full.js)
  const w = dom.window;
  if (!w.crypto || !w.crypto.getRandomValues) Object.defineProperty(w, 'crypto', { value: globalThis.crypto });
  if (!w.TextEncoder) { w.TextEncoder = TextEncoder; w.TextDecoder = TextDecoder; }
  if (o.storage) {
    for (const [k, v] of Object.entries(o.storage)) w.localStorage.setItem(k, v);
  }
  if (o.bridge) {
    w.webkit = { messageHandlers: { foxy: { postMessage: m => o.bridge(w, m) } } };
  }
  captureDeliveries(w);
  for (const f of ['bip39.js', 'cashu-ts.js']) {
    const s = w.document.createElement('script');
    s.textContent = fs.readFileSync(path.join(ROOT, 'Web', f), 'utf8');
    w.document.body.appendChild(s);
  }
  guardSeededSend(w);
  if (o.before) o.before(w);
  // the suites' own switches (`_cashuIdLockS` and the like) are read only on a page that says it is a test's, as it loads
  if (!o.release) w.__foxyTestHooks = true;
  const s = w.document.createElement('script');
  s.textContent = fs.readFileSync(process.env.FOXY_WALLET_JS || path.join(ROOT, 'Web', 'foxy-wallet.js'), 'utf8');
  w.document.body.appendChild(s);
  const W = w.FoxyWallet;
  if (!W) throw new Error('foxy-wallet.js did not define FoxyWallet');
  pinFromTests(W);
  if (W.requireVpn) W.requireVpn(false);
  // no circuit is opened ahead of time unless a test asks: it is a request to the mint nobody made
  W._spareOff = !o.spare;
  // nor is the newest Bitcoin block header fetched for the cards on its own (Tor up, the app back, a card tapped), unless a test asks (`headers`)
  W._headersOff = !o.headers;
  W._headerAfterMs = 0;
  if (o.bridge) W._privacy({ tor: 'up', progress: 100, everUp: true });
  // background checks unpaused, unless a test asks for a pause (sweepPause)
  W._sweepPause = o.sweepPause || [0, 0];
  // nor is a route that is "on its way" waited for, unless a test is about that wait (routeSoon)
  W._routeWaitMs = o.routeWaitMs || 0;
  W._keysetCheckDelay = o.keysetCheckDelay || [0, 0];
  const ctx = { W, window: w, storage: w.localStorage };
  watchBooks(ctx);
  return ctx;
}

/* ---- send() only on a seeded wallet -------------------------------------
 *
 * cashu-ts's send() takes its offline exact-match path for a wallet with
 * random outputs (built with no seed), and 4.13.1 changed that path (locked
 * inputs swapped, DLEQs kept by sendOffline). Every send Foxy makes is on a
 * wallet built on the seed, which `newWallet` marks `foxySeeded`; the wallets
 * built with no seed never send (tests/seeded-send.js reads the source for it).
 * On every page loadReal makes, a send() or sendOffline() on any other wallet
 * is refused and written down here, and the suite fails as it ends. */
const unseededSends = [];
function guardSeededSend(w) {
  const proto = w.CashuTS && w.CashuTS.Wallet && w.CashuTS.Wallet.prototype;
  if (!proto) return;
  ['send', 'sendOffline'].forEach((name) => {
    const real = proto[name];
    if (typeof real !== 'function') return;
    proto[name] = function () {
      if (this && this.foxySeeded === true) return real.apply(this, arguments);
      const at = String(new Error().stack || '').split('\n').slice(2, 6).map((l) => l.trim()).join(' < ');
      unseededSends.push(name + '() at ' + at);
      return Promise.reject(new Error('cashu-ts ' + name + '() on a wallet built with no seed (tests/harness.js, "send() only on a seeded wallet")'));
    };
  });
  if (unseededSends.watched) return;
  unseededSends.watched = true;
  process.on('exit', () => {
    if (!unseededSends.length) return;
    unseededSends.forEach((l) => console.log('FAIL  cashu-ts ' + l + ' — on a wallet built with no seed'));
    console.log(unseededSends.length + ' send(s) on a wallet built with no seed (tests/harness.js, "send() only on a seeded wallet")');
    process.exitCode = 1;
  });
}

/* ---- the books ---------------------------------------------------------
 *
 * Every page loadReal makes is asked one more question as the suite ends,
 * whatever the suite was about: do its history entries still account for the
 * ecash it holds? It is the sum the history screen's card does
 * (16-history-lists.js `histAudit`: ADDS UP, DOES NOT ADD UP) and the live
 * suites do after every scenario (tools/live/tap-scenarios.js `books`), one
 * mint at a time, in sats — and, at a mint with a second unit, once more in
 * that unit (`mint@usd`), from its own rows (`amount`, `feeAmount`, in cents)
 * and its own pile. A figure is never added across units.
 *
 * A test asks whether the thing it is about happened. This asks whether
 * anything else did: a piece counted twice, a fee on no entry, change that
 * came back with no row. Those pass a test that compares with `>=`, and they
 * are what a person would otherwise find as a balance that is not what the
 * payments say.
 *
 * What is compared is the change since the page was made, so a page started
 * with ecash already in its storage is not a failure: what its entries say,
 * less what it holds, must be what it was. A page with money on its way
 * (a token not yet swapped in, a melt still routing, a move between mints)
 * is not judged; its entries are not meant to add up until that lands.
 *
 * `noBooks(ctx, why)` for a page a test puts ecash into, or takes it out of,
 * behind the wallet's back; `rebook(ctx)` after doing so, to carry on being
 * judged from there. FOXY_BOOKS=0 turns the question off. */
const BOOK_KEYS = { log: 'foxy.cashu.log', proofs: 'foxy.cashu.proofs.', held: 'foxy.cashu.held',
                    melting: 'foxy.cashu.melting', fees: 'foxy.cashu.topupfees', onchainOut: 'foxy.cashu.onchain.out' };
const bookMint = (u) => String(u || '').replace(/\/+$/, '');
const watched = [];
function stored(ctx, key, dflt) {
  try { const v = JSON.parse(ctx.storage.getItem(key)); return v == null ? dflt : v; } catch (e) { return dflt; }
}
/* One line a mint: what the entries say this page should hold there, what it
 * holds (the pile, and pieces held back for a swap the mint has not answered),
 * and the difference. */
function books(ctx) {
  const rows = stored(ctx, BOOK_KEYS.log, []);
  const says = new Map(), holds = new Map();
  const add = (m, mint, n) => m.set(bookMint(mint), (m.get(bookMint(mint)) || 0) + n);
  (Array.isArray(rows) ? rows : []).forEach((e) => {
    if (!e) return;
    if (e.state === 'failed' || e.failed || e.atRisk) return;
    // a row another version of Foxy wrote, brought in with its money: the entry that brought it in carries the sum
    if (e.brought) return;
    /* A cashier's till row (build/wallet/08d-till.js, `forKeeper`): the keeper's money, locked to the keeper and sent on,
     * never in this page's pile, so not in its books either. The app's books leave it out the same way (`histAudit`). */
    if (e.forKeeper) return;
    /* Change that came back is the tail of the payment it belongs to, whose
     * entry already says what came back, in any unit: never counted twice. */
    if (e.dir === 'in' && (e.changeRow || /^(tap|req)-change-/.test(String(e.hash || '')))) return;
    // a row in another unit: its own books, by its own figures (cents for usd)
    if (e.unit && e.unit !== 'sat') {
      const at = bookMint(e.mint) + '@' + e.unit;
      if (e.dir === 'in') { if (!(e.state === 'pending' && !e.settled)) add(says, at, Number(e.amount) || 0); return; }
      // and change still owed on a payment out left with it, as the sat sum below says (`changeAmount`)
      const owedU = e.changeState === 'owed' ? (Number(e.changeAmount) || 0) : 0;
      add(says, at, -((Number(e.amount) || 0) + Math.max(0, Number(e.feeAmount) || 0) + owedU));
      return;
    }
    if (e.dir === 'in') { if (!(e.state === 'pending' && !e.settled)) add(says, e.mint, Number(e.sats) || 0); return; }
    const owedBack = e.changeState === 'owed' ? (Number(e.changeSats) || 0) : 0;
    add(says, e.mint, -((Number(e.sats) || 0) + Math.max(0, Number(e.feeSats) || 0) + owedBack));
  });
  // less the fees no entry could carry, which the card counts too (topUpFeeSats)
  const fees = stored(ctx, BOOK_KEYS.fees, {});
  Object.keys(fees || {}).forEach((mint) => add(says, mint, -Math.max(0, Math.round(Number(fees[mint]) || 0))));
  const sum = (list) => (Array.isArray(list) ? list : []).reduce((n, p) => n + (Number(p && p.amount) || 0), 0);
  for (let i = 0; i < ctx.storage.length; i++) {
    const k = ctx.storage.key(i);
    if (k && k.indexOf(BOOK_KEYS.proofs) === 0) add(holds, k.slice(BOOK_KEYS.proofs.length), sum(stored(ctx, k, [])));
  }
  const held = stored(ctx, BOOK_KEYS.held, {});
  Object.keys(held || {}).forEach((id) => {
    const h = held[id];
    if (!h) return;
    add(holds, h.unit && h.unit !== 'sat' ? bookMint(h.mint) + '@' + h.unit : h.mint, sum(h.proofs));
  });
  /* An offline payment's tail out for its re-lock (`making`): its pieces are in the pile, or held for the swap, only for the send, and
   * are the card's; its entry says the price alone. Set aside as the app's books set it aside (`W.cardTailAside`, Build 29). */
  const seenTail = {};
  (stored(ctx, 'foxy.flashcard.tails', []) || []).forEach((r) => {
    if (!r || r.state !== 'making' || !ctx.W || typeof ctx.W.cardTailAside !== 'function') return;
    const u = r.unit && r.unit !== 'sat' ? r.unit : 'sat', key = bookMint(r.mint) + '|' + u;
    if (seenTail[key]) return;
    seenTail[key] = true;
    let n = 0;
    try { n = Math.round(Number(ctx.W.cardTailAside(u, r.mint)) || 0); } catch (e) { n = 0; }
    if (n) add(holds, u !== 'sat' ? bookMint(r.mint) + '@' + u : r.mint, -n);
  });
  /* A payout on chain whose melt the mint has not answered (SENDING, UNKNOWN): its proofs are in its record until the mint
   * says what it did (16a-onchain.js). Its entry has already said the amount went and no more, so what of the record is
   * more than the amount (the reserve, and the mint's fee on the pieces) is still here: counted, so an entry that says the
   * wrong amount while the mint is silent is still caught. */
  (stored(ctx, BOOK_KEYS.onchainOut, []) || []).forEach((r) => {
    if (!r || !/^(SENDING|UNKNOWN)$/.test(String(r.state)) || !(r.proofs || []).length) return;
    add(holds, r.mint, sum(r.proofs) - (Number(r.sats) || 0));
  });
  const out = {};
  new Set([...says.keys(), ...holds.keys()]).forEach((mint) => {
    const a = says.get(mint) || 0, b = holds.get(mint) || 0;
    out[mint] = { says: a, holds: b, off: a - b };
  });
  return out;
}
/* Money on its way, which the entries are not meant to account for yet. */
function limbo(ctx) {
  const W = ctx.W, n = (f) => { try { return Math.round(Number(f()) || 0); } catch (e) { return 0; } };
  return {
    // kept rows in every unit: dollars waiting to be swapped in are money on its way too
    unclaimed: n(() => W.unclaimedSats()) + n(() => (W.keptIn ? W.keptIn('usd', '') : 0)),
    // and a payment taken and still being swapped in, which is counted as arriving rather than kept
    arriving: n(() => (W.arrivingIn ? W.arrivingIn('sat') + W.arrivingIn('usd') : 0)),
    recovering: n(() => W.recoveringSats()),
    // (a payout on chain whose melt is unanswered is not here: its record is counted by `books`)
    melts: (stored(ctx, BOOK_KEYS.melting, []) || []).length || 0,
    move: n(() => (W.pendingMove && W.pendingMove() ? 1 : 0)),
  };
}
function watchBooks(ctx) {
  if (process.env.FOXY_BOOKS === '0') return;
  ctx.booksFrom = books(ctx);
  // where in the suite the page was made, to find the test by
  const frames = String(new Error().stack || '').split('\n').slice(1)
    .filter((l) => !/harness\.js|node:internal|node_modules/.test(l))
    .map((l) => (/([^\/\\(]+\.js:\d+)/.exec(l) || [])[1]).filter(Boolean);
  ctx.booksAt = frames.slice(0, 3).map((f, i) => (i ? f.replace(/^.*\.js/, '') : f)).join(' < ');
  if (!watched.length) process.on('exit', judgeBooks);
  watched.push(ctx);
}
/* The entries at a mint, newest first, short: which way, how much, the fee,
 * and what kind of entry. For the line that says they do not add up. */
function bookRows(ctx, mint) {
  return (stored(ctx, BOOK_KEYS.log, []) || []).filter((e) => e && bookMint(e.mint) === mint).map((e) =>
    (e.dir === 'in' ? '+' : '-') + (Number(e.sats) || 0)
    + (Number(e.feeSats) > 0 ? 'f' + Number(e.feeSats) : '')
    + (Number(e.grossSats) > 0 ? 'g' + Number(e.grossSats) : '')
    + (Number(e.changeSats) > 0 ? 'c' + Number(e.changeSats) : '')
    + (e.changeState ? '(' + e.changeState + ')' : '')
    + (e.state === 'pending' ? 'P' : '') + (e.state === 'failed' ? 'F' : '') + (e.atRisk ? 'R' : '')
    + (e.unit && e.unit !== 'sat' ? 'U' : '')
    + '<' + String(e.memo || '').slice(0, 14) + '|' + String(e.hash || '').slice(0, 10) + '>').join(' ');
}
function rebook(ctx) { ctx.booksFrom = books(ctx); }
function noBooks(ctx, why) { ctx.booksOff = why || 'not judged'; }
/* What does not add up on a page, as lines to print; none when it does. */
function booksWrong(ctx) {
  if (ctx.booksOff || !ctx.booksFrom) return [];
  const l = limbo(ctx);
  if (l.unclaimed || l.arriving || l.recovering || l.melts || l.move) return [];
  const now = books(ctx), was = ctx.booksFrom, wrong = [];
  new Set([...Object.keys(now), ...Object.keys(was)]).forEach((mint) => {
    const a = now[mint] || { says: 0, holds: 0, off: 0 }, b = was[mint] || { says: 0, holds: 0, off: 0 };
    if (a.off === b.off) return;
    wrong.push((mint || 'no mint named') + ': holds ' + a.holds + ' (' + (a.holds - b.holds >= 0 ? '+' : '') + (a.holds - b.holds)
      + ' since the page was made), its entries account for ' + (a.says - b.says >= 0 ? '+' : '') + (a.says - b.says)
      + ': ' + Math.abs(a.off - b.off) + ' sats ' + (a.off - b.off > 0 ? 'fewer are here than' : 'more are here than') + ' they explain'
      + '\n        entries: ' + (bookRows(ctx, mint) || 'none'));
  });
  return wrong;
}
function judgeBooks() {
  let bad = 0;
  watched.forEach((ctx, i) => {
    let wrong = [];
    try { wrong = booksWrong(ctx); } catch (e) { wrong = ['could not be read: ' + (e && e.message)]; }
    wrong.forEach((line) => { bad += 1; console.log('FAIL  the books of the page made at ' + (ctx.booksAt || 'page ' + (i + 1)) + ' do not add up — ' + line); });
  });
  if (bad) {
    console.log(bad + ' page(s) whose entries do not account for what they hold (tests/harness.js, "the books")');
    process.exitCode = 1;
  }
}

/* A mint made of cashu-ts's own crypto, for loadReal's page, answering the
 * bridge's mintRequest: `handle(message)` returns "status\nbody".
 *
 * Its keys come from a fixed seed, so two pages see the same keyset (a 00 id,
 * or 01 with versionByte 1). It signs what it is sent, refuses outputs it has
 * signed before and inputs already spent, and remembers what it signed for
 * restore. Every output sent to it is kept in `posted`, by path, the change
 * a melt returned in `change`, and the secret of every input it spent in
 * `spentSecrets`. Lightning is pretend: a mint quote is
 * paid when made, and a melt pays at once for 2 sat and returns the rest of
 * its 10-sat fee reserve as change (NUT-08). Not a mint: it checks no
 * signature on an input and no fee.
 *
 * `issuedSats()` and `takenSats()` are its books: every sat it has ever put
 * its signature to, and every sat it has taken as an input. The difference is
 * the ecash it still honours, which is what a wallet's own holdings are
 * measured against (tests/interleave.js).
 *
 * o.onchain: it settles on chain as well (NUT-30), as cdk-mintd's does.
 * Pretend in the same way and honest about state — an address reports only
 * what the test says has been paid to it (onchainCredit), and a payout answers
 * PENDING until the test says the transaction confirmed (onchainConfirm). It
 * comes with NUT-20 as such a mint does, because Foxy will not ask for an
 * address a quote it cannot sign for (quoteLock); a mint without o.onchain
 * advertises neither and answers 404 on every on-chain path, exactly as
 * before. */
function fakeMint(w, opts) {
  const o = opts || {};
  const C = w.CashuTS;
  // o.fill: the byte its key seed is made of, for mints with keysets of their own; o.seed: the 64-byte seed itself, as hex
  // (a mint another program's tests stood up, its keys given in a fixture: tests/engine-share.js)
  const keySeed = o.seed ? w.Uint8Array.from(Buffer.from(String(o.seed), 'hex')) : new w.Uint8Array(64).fill(o.fill || 7);
  // (o.keyBits: how many sizes its sat keyset has, 16 (1 to 32,768) where not given; 17 reaches 65,536, as forge.flashapp.me does)
  /* (o.v2FeeInId, with versionByte 1 and o.feePpk: the sat keysets' ids made with their fee, as NUT-02's second kind names a keyset that
   * charges one, and /v1/keys gives each its input_fee_ppk, unless o.noFeeInKeys) */
  const satKeysOpts = () => Object.assign({ versionByte: o.versionByte || 0 }, o.v2FeeInId && o.versionByte === 1 && Number(o.feePpk) > 0 ? { input_fee_ppk: Number(o.feePpk) } : {});
  const feeInKeys = () => (o.v2FeeInId && !o.noFeeInKeys ? { input_fee_ppk: Number(o.feePpk) || 0 } : {});
  let pair = C.createNewMintKeys(Number(o.keyBits) > 0 ? Number(o.keyBits) : 16, keySeed, satKeysOpts());
  let id = pair.keysetId;
  const hex = (b) => Buffer.from(Array.from(b)).toString('hex');
  let pubs = {};
  for (const [a, k] of Object.entries(pair.pubKeys)) pubs[a] = typeof k === 'string' ? k : hex(k);
  /* `rotate()`: the sat keyset is retired, as a mint rotates its keys. A new one (another key seed) is the active one; the old
   * stays listed inactive at /v1/keysets, its pieces are still taken as inputs, and nothing more is signed on it: outputs
   * on it are refused with NUT error 12002, as CDK and Nutshell refuse them. */
  const retired = [];
  const retiredOf = (kid) => retired.filter((r) => r.id === kid)[0] || null;
  // (`rotate({ keepActive: true })`: the old keyset stays active beside the new one, as a mint with two active keysets of a unit)
  const onRetired = (outs) => (outs || []).some((x) => !!retiredOf(x && x.id) && !retiredOf(x && x.id).active);
  /* o.units: ['sat', 'usd'] for a mint that issues dollars as well, as Forge
   * does. A second keyset of its own (another key seed), listed beside the
   * sat one; mint and melt quotes in either unit at a fixed o.usdPerBtc
   * (76,900, the rate Forge was seen quoting); a usd quote lives
   * o.usdQuoteTtl seconds (60). A melt of an invoice this mint made, in either
   * unit, marks that invoice paid: the two legs of a swap between units.
   * With o.quotesUnpaid an invoice waits for that (or `payQuote`) rather than
   * being paid as it is made. o.meltTtl: the seconds a melt quote lives (3600),
   * as short as a real mint's melt of a sixty-second invoice.
   * o.satFeeReserve: the reserve a melt in sats names (10), and 0 for a mint
   * that charges nothing to pay an invoice it made itself. */
  const units = Array.isArray(o.units) && o.units.length ? o.units : ['sat'];
  const hasUsd = units.indexOf('usd') >= 0;
  const usdPair = hasUsd ? C.createNewMintKeys(16, new w.Uint8Array(64).fill((o.fill || 7) + 100), { versionByte: o.versionByte || 0 }) : null;
  const usdId = usdPair ? usdPair.keysetId : null;
  const usdPubs = {};
  if (usdPair) for (const [a, k] of Object.entries(usdPair.pubKeys)) usdPubs[a] = typeof k === 'string' ? k : hex(k);
  const usdPerBtc = Number(o.usdPerBtc) || 76900;
  // which key signs a keyset's outputs, and the unit a keyset is in
  const privOf = (kid) => (usdPair && kid === usdId ? usdPair.privKeys : retiredOf(kid) ? retiredOf(kid).pair.privKeys : pair.privKeys);
  const unitOfKeyset = (kid) => (usdPair && kid === usdId ? 'usd' : kid === id || retiredOf(kid) ? 'sat' : '');
  const idOfUnit = (u) => (u === 'usd' ? usdId : id);
  const issuedBy = { sat: 0, usd: 0 }, takenBy = { sat: 0, usd: 0 };
  let nut20Checked = 0;
  // an invoice this mint made, by its text, so a melt of it can pay it
  const byInvoice = {};
  // a PENDING melt's inputs and change outputs, until `settleMelt` says how it went
  const pendingOf = {};
  let dropNext = '';
  /* `lockRefuse(n, words)`: the next n swaps are refused as a busy Nutshell
   * refuses them, a 400 whose detail is "failed to acquire database lock"
   * (or `words`), before anything is looked at; the one after is answered as
   * ever. `lockRefused()` is how many were refused that way. */
  let lockLeft = 0, lockWords = '', lockSaid = 0;
  // `refuseSwaps(count, status, detail)`: the next swaps answered with that HTTP status and nothing done (a 429 from a busy mint, say)
  let refuseLeft = 0, refuseStatus = 429, refuseWords = '';
  const quotes = {}, melts = {}, spent = new Set(), signed = new Map();
  const posted = [], change = [], spentSecrets = [];
  const witnesses = {};
  // addresses paid into this wallet, and payouts on their way out (NUT-30)
  const chainIn = {}, chainOut = {};
  /* o.onchainChangeLater (or `changeLater(true)`): a payout's change is signed only when its transaction confirms, and said
   * on the quote then, not in the melt's answer. Until then the blanks wait here: { outputs, back } by quote. */
  let changeLater = !!o.onchainChangeLater;
  /* o.onchainPaidAtOnce (or `paidAtOnce(true)`): a payout is answered PAID at once, its outpoint on the answer, as a mint
   * that broadcasts and counts the transaction as made before it confirms does. */
  let paidAtOnce = !!o.onchainPaidAtOnce;
  const chainChange = {};
  /* o.quoteFrom: the number this mint's quotes start from. Two mints in one
   * test must not hand out the same quote id — Foxy keys a history entry by
   * the quote alone, and a real mint's are UUIDs, so a collision here is the
   * harness inventing a coincidence rather than a wallet being wrong. */
  let n = Number(o.quoteFrom) || 0;
  // the mint's own books: what it has signed for, and what it has taken
  let issued = 0, taken = 0;
  const quoteId = () => (++n).toString(16).padStart(32, '0');
  const now = () => Math.floor(Date.now() / 1000);
  const ok = (j) => '200\n' + JSON.stringify(j);
  /* The mint's error codes and words, as one of the mints in the field says them (o.codes, or FOXY_MINT_CODES in the
   * environment, which tools/check-all.sh sets to run the refusal suites under each):
   *   'old'           as this fake mint always said them (the default): the NUT table before its renumbering, words of its own;
   *   'nutshell-old'  Nutshell up to 0.18.2: 10002 / 10003, and not balanced, a pending piece and an inactive keyset as
   *                   11000 with words, unit unsupported as 10000;
   *   'cdk-old'       CDK 0.14: 10002, 11002 not balanced, 11005 unit, 11012 a pending piece, and 9999 with HTTP 500 for
   *                   a bad signature and an inactive keyset;
   *   'nutshell'      Nutshell 0.21 and later (the NUT table now): 10001 / 11002 pending / 11003 signed / 11013 unit /
   *                   12002, and not balanced as 11000 with words, in Nutshell's words;
   *   'cdk'           CDK 0.15 and later: the same numbers, in CDK's words.
   * Each refusal below is written as it always was (the old number and words); `no` says it in the mint's own. */
  const codes = String(o.codes || process.env.FOXY_MINT_CODES || 'old');
  const MINT_SAYS = {
    signed: { 'nutshell-old': [10002, 'outputs have already been signed before.'], 'cdk-old': [10002, 'Blinded Message is already signed'],
              nutshell: [11003, 'outputs already signed'], cdk: [11003, 'Blinded Message is already signed'] },
    // CDK up to 0.14 sends a bad signature, an unknown keyset and an inactive one as 9999, with HTTP 500 (the third figure)
    forged: { 'nutshell-old': [10003, 'proofs could not be verified'], 'cdk-old': [9999, 'Token not verified', 500],
              nutshell: [10001, 'proofs could not be verified'], cdk: [10001, 'Token not verified'] },
    spent: { 'nutshell-old': [11001, 'Token already spent.'], 'cdk-old': [11001, 'Token Already Spent'],
             nutshell: [11001, 'proofs already spent'], cdk: [11001, 'Token Already Spent'] },
    pending: { 'nutshell-old': [11000, 'proofs are pending.'], 'cdk-old': [11012, 'Token Pending'],
               nutshell: [11002, 'proofs are pending'], cdk: [11002, 'Token Pending'] },
    // Nutshell never raises its not-balanced class: every version says it as 11000 with these words
    unbalanced: { 'nutshell-old': [11000, (d, n) => 'inputs (' + n.in + ') - fees (' + n.fee + ') vs outputs (' + n.out + ') are not balanced.'],
                  'cdk-old': [11002, (d, n) => 'Inputs: ' + n.in + ', Outputs: ' + n.out + ', expected_fee: ' + n.fee + '. Transaction inputs should equal outputs less fee'],
                  nutshell: [11000, (d, n) => 'inputs (' + n.in + ') - fees (' + n.fee + ') vs outputs (' + n.out + ') are not balanced.'],
                  cdk: [11005, (d, n) => 'Inputs: ' + n.in + ', Outputs: ' + n.out + ', expected_fee: ' + n.fee + '. Transaction inputs should equal outputs less fee'] },
    unit: { 'nutshell-old': [10000, "unit 'sat' not supported in any keyset."], 'cdk-old': [11005, 'Unit unsupported'], nutshell: [11013, 'Unit in request is not supported'], cdk: [11013, 'Unit unsupported'] },
    sameUnit: { 'nutshell-old': [11010, 'Inputs and outputs not of same unit'], 'cdk-old': [11010, 'Input unit must match output'],
                nutshell: [11010, 'Inputs and outputs not of same unit'], cdk: [11010, 'Input unit must match output'] },
    amountless: { 'nutshell-old': [11005, (d) => d], 'cdk-old': [11005, 'Unit unsupported'],
                  nutshell: [11011, 'Amountless invoice is not supported'], cdk: [11011, 'Amount Less Invoice is not allowed'] },
    inactive: { 'nutshell-old': [11000, 'keyset id inactive.'], 'cdk-old': [9999, 'Inactive Keyset', 500],
                nutshell: [12002, 'keyset is inactive, cannot sign messages'], cdk: [12002, 'Inactive Keyset'] },
    notPaid: { 'nutshell-old': [20001, 'quote not paid'], 'cdk-old': [20001, 'Quote not paid'], nutshell: [20001, 'quote not paid'], cdk: [20001, 'Quote not paid'] },
    issued: { 'nutshell-old': [11000, 'Mint quote already issued.'], 'cdk-old': [20002, 'Quote already issued'],
              nutshell: [20002, 'quote already issued'], cdk: [20002, 'Quote already issued'] },
    quotePending: { 'nutshell-old': [11000, 'Melt quote already paid or pending.'], 'cdk-old': [20005, 'Quote pending'],
                    nutshell: [20005, 'quote is pending'], cdk: [20005, 'Quote pending'] },
    invoicePaid: { 'nutshell-old': [11000, 'Melt quote already paid or pending.'], 'cdk-old': [20006, 'Invoice already paid.'],
                   nutshell: [20006, 'invoice already paid'], cdk: [20006, 'Invoice already paid.'] },
    duplicate: { 'nutshell-old': [11007, 'Duplicate inputs provided'], 'cdk-old': [11007, 'Duplicate Inputs'],
                 nutshell: [11007, 'Duplicate inputs provided'], cdk: [11007, 'Duplicate Inputs'] },
  };
  // which of these an old number and its words were
  const kindOf = (code, detail) => {
    const d = String(detail || '');
    if (code === 10002) return 'signed';
    if (code === 10003) return 'forged';
    if (code === 11001) return 'spent';
    if (code === 11002) return 'unbalanced';
    if (code === 11005) return /amountless/.test(d) ? 'amountless' : /one unit|unit of the quote|does not match the quote/.test(d) ? 'sameUnit' : 'unit';
    if (code === 11007) return 'duplicate';
    if (code === 12002) return 'inactive';
    if (code === 20001) return 'notPaid';
    if (code === 20002) return 'issued';
    if (code === 20005) return /PAID/.test(d) ? 'invoicePaid' : 'quotePending';
    return '';
  };
  // n: the figures a mint's words for "not balanced" carry ({ in, out, fee })
  const no = (code, detail, n) => {
    const said = MINT_SAYS[kindOf(code, detail)];
    const as = said && said[codes];
    let status = 400;
    if (as) {
      code = as[0];
      detail = typeof as[1] === 'function' ? as[1](detail, n || { in: 0, out: 0, fee: 0 }) : as[1];
      status = as[2] || 400;
    }
    return status + '\n' + JSON.stringify({ code, detail });
  };
  // pieces held by a melt still routing: a mint that tells them apart says so (`MINT_SAYS.pending`), the fake mint of old said spent
  const heldPending = (inputs) => codes !== 'old' && (inputs || []).some((pr) =>
    Object.keys(pendingOf).some((q) => (pendingOf[q].proofs || []).some((h) => h && pr && h.secret === pr.secret)));
  const pendingNo = () => { const as = MINT_SAYS.pending[codes]; return '400\n' + JSON.stringify({ code: as[0], detail: as[1] }); };
  const sum = (list) => (list || []).reduce((a, x) => a + Number(x.amount), 0);
  const yOf = (secret) => C.hashToCurve(new w.Uint8Array(Buffer.from(String(secret), 'utf8'))).toHex(true);
  const unsigned = (outs) => (outs || []).every((x) => !signed.has(x.B_));
  function sign(outs, amounts) {
    return outs.map((out, i) => {
      const amount = amounts ? amounts[i] : Number(out.amount);
      // an output on the usd keyset is signed by the usd keys, and counted as usd
      const kid = usdPair && out.id === usdId ? usdId : (retiredOf(out.id) && retiredOf(out.id).active) ? out.id : id;
      const priv = privOf(kid)[String(amount)];
      if (!priv) throw new Error('fake mint: no key for ' + amount);
      const sig = { id: kid, amount, C_: C.createBlindSignature(C.pointFromHex(out.B_), priv, kid).C_.toHex(true) };
      /* With its DLEQ (NUT-12), as a real mint sends it: Foxy takes locked
       * ecash as final only when the mint's signature can be checked, so a
       * mint that sent none would make every such payment wait for the swap.
       * o.dleq === false is a mint that sends none. */
      if (o.dleq !== false) {
        const d = C.createDLEQProof(C.pointFromHex(out.B_), priv);
        sig.dleq = { e: hex(d.e), s: hex(d.s) };
      }
      signed.set(out.B_, { out: { id: kid, amount, B_: out.B_ }, sig });
      if (kid === id || retiredOf(kid)) issued += amount;
      issuedBy[unitOfKeyset(kid)] += amount;
      return sig;
    });
  }
  function spend(inputs) {
    const ys = (inputs || []).map((p) => yOf(p.secret));
    if (ys.some((y) => spent.has(y))) return false;
    ys.forEach((y) => spent.add(y));
    // the signature a piece was spent with, kept to be said to whoever asks about the piece (NUT-07)
    (inputs || []).forEach((p, i) => { if (p && p.witness) witnesses[ys[i]] = typeof p.witness === 'string' ? p.witness : JSON.stringify(p.witness); });
    (inputs || []).forEach((p) => {
      spentSecrets.push(String(p.secret));
      const u = unitOfKeyset(p.id) || 'sat';
      if (u === 'sat') taken += Number(p.amount) || 0;
      takenBy[u] += Number(p.amount) || 0;
    });
    return true;
  }
  /* What a melt's routing cost: 2 of the reserve. With o.internalFree, an
   * invoice of this mint's own costs nothing, as Nutshell and CDK settle one
   * inside the melt with no route and hand the whole reserve back. */
  function routingFee(q, target) {
    if (o.internalFree && target) return 0;
    return Math.min(2, q.fee_reserve);
  }
  /* The change a melt hands back: the largest denominations that fit, signed
   * into as many of the wallet's blanks as there are (NUT-08), largest first
   * as Nutshell and CDK fill them. A wallet that sends fewer blanks than the
   * change needs forfeits the rest, the smallest pieces of it, which is the
   * mint's own behaviour and shows up in its books as a sat it kept. */
  function changeFor(outs, back) {
    const amounts = [];
    for (let bit = 1; back > 0; bit *= 2) if (back & bit) { amounts.push(bit); back -= bit; }
    amounts.reverse();
    const use = (outs || []).slice(0, amounts.length);
    return sign(use, amounts.slice(0, use.length));
  }
  /* An invoice for `amount` in `unit`: sats as before (amount × 10 nano-bitcoin),
   * or cents at the mint's rate, rounded to whole nano-bitcoin. With units on,
   * each invoice is told apart by its quote's number, so a melt can find it. */
  const BECH = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
  function invoiceFor(amount, unit, k) {
    const nano = unit === 'usd' ? Math.max(1, Math.round(amount * 1e9 / usdPerBtc / 100)) : Number(amount) * 10;
    let tag = '';
    if (hasUsd) { let v = k; for (let i = 0; i < 8; i++) { tag += BECH[v % 32]; v = Math.floor(v / 32); } }
    return 'lnbc' + nano + 'n1pvjluezpp5' + (tag || 'qqqsyqcy') + 'q5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypq';
  }
  // what an invoice is worth in a unit, as a melt quote names it
  function priceIn(bolt11, unit) {
    const s = sats(bolt11);
    if (unit !== 'usd') return s;
    const m = /^lnbc(\d+)([munp]?)1/.exec(String(bolt11));
    const msat = m ? Number(m[1]) * ({ '': 1e11, m: 1e8, u: 1e5, n: 100, p: 0.1 }[m[2]]) : s * 1000;
    return Math.ceil(msat * usdPerBtc / 1e9);
  }
  /* What this mint will do on chain, and what it charges. The floor is the one
   * a real mint advertises; Foxy raises it to its own (onchainFloor). */
  const CHAIN = {
    min: 10000, max: 1000000, confirmations: 3,
    fees: [{ fee_index: 0, fee_reserve: 64, estimated_blocks: 1 },
           { fee_index: 1, fee_reserve: 24, estimated_blocks: 6 }],
  };
  // an address of the shape a payer's wallet would see, made from the quote's number
  const BECH32 = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
  /* A segwit v0 address of twenty bytes made from k, with its checksum (BIP-173): the wallet keeps only a real address from
   * a mint (ONC-M2). */
  function chainAddress(k) {
    const prog = require('crypto').createHash('sha256').update('fake-mint-address-' + k).digest().subarray(0, 20);
    const data = [0];
    let acc = 0, bits = 0;
    for (const b of prog) { acc = (acc << 8) | b; bits += 8; while (bits >= 5) { bits -= 5; data.push((acc >> bits) & 31); } }
    if (bits) data.push((acc << (5 - bits)) & 31);
    const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
    const polymod = (v) => { let c = 1; for (const x of v) { const t = c >> 25; c = ((c & 0x1ffffff) << 5) ^ x; for (let i = 0; i < 5; i++) if ((t >> i) & 1) c ^= GEN[i]; } return c; };
    const hrp = [...'bc'].map((ch) => ch.charCodeAt(0) >> 5).concat([0], [...'bc'].map((ch) => ch.charCodeAt(0) & 31));
    const pm = polymod(hrp.concat(data, [0, 0, 0, 0, 0, 0])) ^ 1;
    const sum = [0, 1, 2, 3, 4, 5].map((i) => (pm >> (5 * (5 - i))) & 31);
    return 'bc1' + data.concat(sum).map((x) => BECH32[x]).join('');
  }
  const chainTxid = (quote) => String(quote).replace(/[^0-9a-f]/g, '').padStart(64, 'd');
  /* A mint quote as the mint answers it. Its state is read off the two amounts
   * rather than kept: nothing else decides whether an address has been paid. */
  const chainQuote = (q) => ({
    quote: q.quote, request: q.address, pubkey: q.pubkey, unit: 'sat', expiry: null,
    amount_paid: q.paid, amount_issued: q.issued,
    state: !q.paid && !q.issued ? 'UNPAID' : q.paid > q.issued ? 'PAID' : 'ISSUED',
  });
  function sats(bolt11) {
    const m = /^lnbc(\d+)([munp]?)1/.exec(String(bolt11));
    if (!m) return 0;
    const msat = { '': 1e11, m: 1e8, u: 1e5, n: 100, p: 0.1 }[m[2]];
    return Math.floor((Number(m[1]) * msat) / 1000);
  }
  function handle(m) {
    const p = new URL(m.url).pathname;
    const body = m.body ? JSON.parse(m.body) : {};
    const record = (outs) => posted.push({ path: p, B_: (outs || []).map((x) => x.B_) });
    const last = p.split('/').pop();
    if (p === '/v1/info') {
      /* The on-chain method sits beside bolt11 in each group, as a mint that
       * does both advertises it: the wallet has to pick it out rather than
       * take the first method it sees. */
      const methods = (extra) => units.map((u) => ({ method: 'bolt11', unit: u })).concat(
        o.onchain ? [Object.assign({ method: 'onchain', unit: 'sat',
          min_amount: CHAIN.min, max_amount: CHAIN.max }, extra || {})] : []);
      const nuts = {
        4: { methods: methods({ options: { confirmations: CHAIN.confirmations } }), disabled: false },
        5: { methods: methods().map((m) => (o.amountless && (m.unit === 'sat' || o.amountless === 'both') ? Object.assign({ options: { amountless: true } }, m) : m)), disabled: false },
        7: { supported: true }, 8: { supported: true }, 9: { supported: true } };
      // its signatures proved (NUT-12), as it sends them: a mint that sends none (o.dleq === false) does not say it does
      if (o.dleq !== false) nuts[12] = { supported: true };
      // o.nut07 === false: a mint that does not say it answers which pieces are spent (NUT-07)
      if (o.nut07 === false) delete nuts[7];
      // o.nut09 === false: a mint that does not say it gives signatures back (NUT-09): a card makes none of its own change there
      if (o.nut09 === false) delete nuts[9];
      // an on-chain quote is locked to a key of the wallet's (NUT-20), so a mint
      // that does one does the other
      if (o.onchain) nuts[20] = { supported: true };
      // o.nut20: an invoice locked to a key (NUT-20) on a mint that does not settle on chain, as Nutshell and CDK do
      if (o.nut20) nuts[20] = { supported: true };
      /* Spending conditions, for the tests that lock ecash to a key. Off by
       * default, because a mint that does not do NUT-11 is a case worth having
       * too: Foxy leaves the lock off a request such a mint would refuse. */
      if (o.p2pk) { nuts[10] = { supported: true }; nuts[11] = { supported: true }; }
      // o.nut17: a mint that pushes a mint quote's state over NUT-17's websocket (PERF-APP-06)
      if (o.nut17) nuts[17] = { supported: [{ method: 'bolt11', unit: 'sat', commands: ['bolt11_mint_quote'] }] };
      // a cap on inputs/outputs per request (NUT-06 max_array_length), when a test wants one
      // what the mint says it runs (NUT-06), when a test needs it to be a named implementation
      const info = { name: 'fake mint', pubkey: pubs['1'], version: o.version || 'fake/1', nuts: nuts };
      // o.urls: the mint's own addresses (NUT-06), as a mint that moved says where it was
      if (Array.isArray(o.urls)) info.urls = o.urls.slice();
      // a mint that does not hand back a melt's change (NUT-08), when a test wants one
      if (o.noNut8) delete nuts[8];
      // o.noNut9: a mint that does not say it gives its signatures again by their blinded messages (NUT-09)
      if (o.noNut9) delete nuts[9];
      if (o.maxArray > 0) info.max_array_length = o.maxArray;
      return ok(info);
    }
    if (p === '/v1/keysets') {
      // (a retired keyset kept active is ending: it says when, so a wallet makes new outputs in the new one, as at a real mint's rotation)
      const list = retired.map((r) => Object.assign({ id: r.id, unit: 'sat', active: !!r.active, input_fee_ppk: Number(o.feePpk) || 0 }, r.active ? { final_expiry: r.ends } : {}))
        .concat([{ id, unit: 'sat', active: true, input_fee_ppk: Number(o.feePpk) || 0 }]);
      if (usdId) list.push({ id: usdId, unit: 'usd', active: true, input_fee_ppk: Number(o.usdFeePpk) || 0 });
      return ok({ keysets: list });
    }
    if (retiredOf(last) && p === '/v1/keys/' + last) return ok({ keysets: [Object.assign({ id: last, unit: 'sat', active: !!retiredOf(last).active, keys: retiredOf(last).pubs }, retiredOf(last).active ? { final_expiry: retiredOf(last).ends } : {}, feeInKeys())] });
    if (p === '/v1/keys' || p === '/v1/keys/' + id || (usdId && p === '/v1/keys/' + usdId)) {
      const list = [];
      if (p !== '/v1/keys/' + usdId) list.push(Object.assign({ id, unit: 'sat', active: true, keys: pubs }, feeInKeys()));
      // (and a retired keyset kept active, in the whole list)
      if (p === '/v1/keys') retired.filter((r) => r.active).forEach((r) => list.push(Object.assign({ id: r.id, unit: 'sat', active: true, keys: r.pubs, final_expiry: r.ends }, feeInKeys())));
      if (usdId && p !== '/v1/keys/' + id) list.push({ id: usdId, unit: 'usd', active: true, keys: usdPubs });
      return ok({ keysets: list });
    }
    if (p === '/v1/mint/quote/bolt11') {
      const unit = String(body.unit || 'sat');
      if (units.indexOf(unit) < 0) return no(11005, 'unit not supported');
      // o.mintMin: the smallest invoice this mint makes in sats, as a mint whose Lightning node has a floor refuses less
      if (unit === 'sat' && Number(o.mintMin) > 0 && Number(body.amount) < Number(o.mintMin)) {
        return no(11006, 'Amount must be at least ' + Number(o.mintMin) + ' sat');
      }
      // cashu-ts checks the quote's amount against the one it asked for
      const k = n + 1;
      // o.quoteAmountOff: a mint whose quote is for that much more than was asked (a rounding mint, or one that is wrong)
      const qAmount = Number(body.amount) + (Number(o.quoteAmountOff) || 0);
      const q = { quote: quoteId(), request: invoiceFor(qAmount, unit, k), amount: qAmount, unit: unit,
                  state: o.quotesUnpaid ? 'UNPAID' : 'PAID',
                  expiry: now() + (unit === 'usd' ? (Number(o.usdQuoteTtl) || 60) : 3600) };
      byInvoice[q.request] = q.quote;
      // a quote asked for locked comes back locked, or cashu-ts refuses it (NUT-20)
      if (typeof body.pubkey === 'string' && body.pubkey) q.pubkey = body.pubkey;
      quotes[q.quote] = q;
      return ok(q);
    }
    if (p.startsWith('/v1/mint/quote/bolt11/')) return quotes[last] ? ok(quotes[last]) : no(20007, 'quote not found');
    // outputs on a keyset the mint has retired (`rotate`): NUT error 12002, before anything else is looked at
    if ((p === '/v1/mint/bolt11' || p === '/v1/swap' || p === '/v1/melt/bolt11') && onRetired(body.outputs)) {
      return no(12002, 'Keyset is inactive, cannot sign messages');
    }
    if (p === '/v1/mint/bolt11') {
      const q = quotes[body.quote];
      if (!q) return no(20007, 'quote not found');
      if (q.state === 'ISSUED') return no(20002, 'quote already issued');
      if (q.state !== 'PAID') return no(20001, 'quote not paid');
      if (sum(body.outputs) !== q.amount) return no(11002, 'outputs do not add up to the quote');
      /* A quote locked to a key (NUT-20) is minted only with that key's signature over the quote id and the outputs, as
       * a real mint insists; `nut20Checked` counts the signatures it verified. */
      if (q.pubkey) {
        if (typeof body.signature !== 'string' || !(C.verifyMintQuoteSignature(q.pubkey, q.quote, body.outputs, body.signature) || mintQuoteSigV1(q.pubkey, q.quote, body.outputs, body.signature))) {
          return no(20008, 'Signature for mint request invalid');
        }
        nut20Checked += 1;
      }
      // outputs on the keyset of the quote's unit, as Nutshell insists
      if ((body.outputs || []).some((x) => (unitOfKeyset(x.id) || 'sat') !== (q.unit || 'sat'))) return no(11005, 'keyset unit does not match the quote');
      if (!unsigned(body.outputs)) return no(10002, 'Blinded Message is already signed.');
      record(body.outputs);
      q.state = 'ISSUED';
      const sigs = sign(body.outputs);
      if (dropNext === 'mint') { dropNext = ''; return '504\n{"detail":"the answer was lost on the way back"}'; }
      return ok({ signatures: sigs });
    }
    /* Locked inputs have to be signed for, the way a real mint insists.
     *
     * This mint used to take a P2PK proof with no witness at all and swap it
     * happily, so every test about locks proved that Foxy *wrote* one, never that
     * anything would accept it. cashu-ts's own verifier is what says yes here:
     * not a mint, and it shares code with the signer, but it catches a missing
     * witness, a wrong key, the wrong secret signed, and SIG_ALL — which is the
     * whole class of mistake a wallet can make on its own. */
    const unauthorised = (inputs, outputs) => {
      const CT = w.CashuTS;
      if (!CT || !CT.isP2PKSpendAuthorised) return null;
      /* SIG_ALL, as CDK and Nutshell both hold it (asked of four of them
       * with the same twelve swaps): if any input carries the flag, every input
       * must, with the same key and the same tags; and there is ONE signature,
       * on the first input, over every input's secret and C and every output's
       * amount and B_. A signature for each piece, or over other outputs, or
       * pieces of two dates, is refused. */
      const sigAll = (pr) => {
        try { return (JSON.parse(pr.secret)[1].tags || []).some((t) => t[0] === 'sigflag' && t[1] === 'SIG_ALL'); } catch (e) { return false; }
      };
      if ((inputs || []).some(sigAll)) {
        try { CT.assertSigAllInputs(inputs); } catch (e) { return 'SIG_ALL inputs must all be SIG_ALL, with one key and the same tags'; }
        const msg = inputs.map((p) => String(p.secret) + String(p.C)).join('')
          + (outputs || []).map((o) => String(o.amount) + String(o.B_)).join('');
        let good = false;
        try { good = CT.isP2PKSpendAuthorised(inputs[0], undefined, msg) === true; } catch (e) { good = false; }
        if (!good) return inputs[0].witness ? 'signature for P2PK does not verify' : 'no witness for a P2PK-locked proof';
        return null;
      }
      for (const pr of (inputs || [])) {
        if (String((pr && pr.secret) || '').charAt(0) !== '[') continue;
        let allowed = false;
        try { allowed = CT.isP2PKSpendAuthorised(pr); } catch (e) { allowed = false; }
        if (!allowed) {
          return pr.witness
            ? 'signature for P2PK does not verify'
            : 'no witness for a P2PK-locked proof';
        }
      }
      return null;
    };

    /* And inputs have to be this mint's own signatures. It used to take any
     * point for a C, so ecash nobody had signed swapped like the real thing and
     * no test could tell forged from issued (audit N1). */
    const counterfeit = (inputs) => (inputs || []).some((pr) => {
      if (pr && pr.id && !unitOfKeyset(pr.id)) return true;
      const priv = privOf(pr && pr.id)[String(Number(pr && pr.amount))];
      if (!priv) return true;
      try {
        return !C.verifyUnblindedSignature({
          secret: new w.Uint8Array(Buffer.from(String(pr.secret), 'utf8')), C: C.pointFromHex(pr.C) }, priv);
      } catch (e) { return true; }
    });

    /* One proof named twice in a request. A real mint refuses it before it
     * looks at anything else (NUT error 11007); this one summed the amounts
     * and signed for both, so a test could mint money out of a repeat. */
    const repeated = (inputs) => {
      const seen = new Set();
      return (inputs || []).some((pr) => { const k = String(pr && pr.secret); if (seen.has(k)) return true; seen.add(k); return false; });
    };
    if (p === '/v1/swap' && refuseLeft > 0) {
      refuseLeft -= 1;
      return String(refuseStatus) + '\n' + JSON.stringify({ detail: refuseWords || 'Too many requests', code: 0 });
    }
    if (p === '/v1/swap' && lockLeft > 0) {
      lockLeft -= 1;
      lockSaid += 1;
      return '400\n' + JSON.stringify({ detail: lockWords || 'failed to acquire database lock', code: 0 });
    }
    if ((p === '/v1/swap' || p === '/v1/melt/bolt11') && repeated(body.inputs)) return no(11007, 'Duplicate inputs provided');
    // one unit on both sides of a swap or a melt, as Nutshell insists (verification: units match)
    const unitsOfAll = (list) => new Set((list || []).map((x) => unitOfKeyset(x && x.id) || 'sat'));
    if (p === '/v1/swap' && hasUsd) {
      const u = new Set([...unitsOfAll(body.inputs), ...unitsOfAll(body.outputs)]);
      if (u.size > 1) return no(11005, 'inputs and outputs are not of one unit');
    }
    if (p === '/v1/swap') {
      // a mint that charges per piece keeps the fee: inputs minus fee is what comes out
      /* By each input's own keyset when the dollar keyset names a fee of its own
       * (o.usdFeePpk), as a mint may set one per keyset; otherwise one fee for
       * every piece, as it always was here. */
      const ppkOf = (pr) => (o.usdFeePpk !== undefined && unitOfKeyset(pr && pr.id) === 'usd'
        ? Number(o.usdFeePpk) || 0 : Number(o.feePpk) || 0);
      const swapFee = Math.ceil((body.inputs || []).reduce((n, pr) => n + ppkOf(pr), 0) / 1000);
      if (sum(body.inputs) - swapFee !== sum(body.outputs)) {
        return no(11002, 'inputs and outputs do not balance', { in: sum(body.inputs), out: sum(body.outputs), fee: swapFee });
      }
      if (!unsigned(body.outputs)) return no(10002, 'Blinded Message is already signed.');
      if (counterfeit(body.inputs)) return no(10003, 'Proof could not be verified.');
      const badLock = unauthorised(body.inputs, body.outputs);
      if (badLock) return no(11000, badLock);
      if (heldPending(body.inputs)) return pendingNo();
      if (!spend(body.inputs)) return no(11001, 'Token already spent.');
      record(body.outputs);
      return ok({ signatures: sign(body.outputs) });
    }
    if (p === '/v1/checkstate') {
      return ok({ states: (body.Ys || []).map((Y) => ({ Y, state: spent.has(Y) ? 'SPENT' : 'UNSPENT',
                                                        witness: (spent.has(Y) && witnesses[Y]) || null })) });
    }
    if (p === '/v1/melt/quote/bolt11') {
      const unit = String(body.unit || 'sat');
      if (units.indexOf(unit) < 0) return no(11005, 'unit not supported');
      /* o.amountless: a mint that pays an invoice naming no amount, in sats, for the amount the wallet names beside it (NUT-05
       * `options.amountless`, advertised in its info); 'both' in dollars too, at its rate. Without it such a request is
       * refused, as a mint that does not do it. */
      const given = body.options && body.options.amountless ? Number(body.options.amountless.amount_msat) : 0;
      if (given && !(o.amountless && (unit === 'sat' || o.amountless === 'both'))) return no(11005, 'amountless not supported');
      const asked = !given ? priceIn(body.request, unit) : unit === 'usd' ? Math.ceil(given * usdPerBtc / 1e9) : Math.ceil(given / 1000);
      let satReserve = o.satFeeReserve !== undefined && Number(o.satFeeReserve) >= 0 ? Number(o.satFeeReserve) : 10;
      // o.satFeeReservePpk: a reserve in proportion to the payment (parts per thousand, at least one sat), as many mints name it
      if (Number(o.satFeeReservePpk) > 0) satReserve = Math.max(1, Math.ceil((given ? asked : priceIn(body.request, 'sat')) * Number(o.satFeeReservePpk) / 1000));
      const q = { quote: quoteId(), amount: asked, fee_reserve: unit === 'usd' ? (Number(o.usdFeeReserve) >= 0 && o.usdFeeReserve !== undefined ? Number(o.usdFeeReserve) : 2) : satReserve,
                  state: 'UNPAID', expiry: now() + (Number(o.meltTtl) > 0 ? Number(o.meltTtl) : 3600), request: body.request, unit: unit, payment_preimage: null };
      melts[q.quote] = q;
      return ok(q);
    }
    if (p.startsWith('/v1/melt/quote/bolt11/')) return melts[last] ? ok(melts[last]) : no(20007, 'quote not found');
    if (p === '/v1/melt/bolt11') {
      const q = melts[body.quote];
      if (!q) return no(20007, 'quote not found');
      if (q.state !== 'UNPAID') return no(20005, 'quote already ' + q.state);
      /* o.meltInputFee: the melt charges this mint's input fee on its inputs, as NUT-02 has Nutshell and CDK do (inputs less
       * their fee must cover the quote and its reserve, and the change is what is left after it). Without it, as it always was
       * here, a melt's inputs pay no fee. */
      const meltPpkOf = (pr) => (o.usdFeePpk !== undefined && unitOfKeyset(pr && pr.id) === 'usd' ? Number(o.usdFeePpk) || 0 : Number(o.feePpk) || 0);
      const meltFee = o.meltInputFee ? Math.ceil((body.inputs || []).reduce((n, pr) => n + meltPpkOf(pr), 0) / 1000) : 0;
      const paidIn = sum(body.inputs) - meltFee;
      if (paidIn < q.amount + q.fee_reserve) {
        return no(11002, 'not enough inputs for the quote', { in: sum(body.inputs), out: q.amount + q.fee_reserve, fee: meltFee });
      }
      // pieces and change in the quote's unit (Nutshell: "inputs have different units")
      if (hasUsd && [...unitsOfAll(body.inputs)].some((u) => u !== (q.unit || 'sat'))) return no(11005, 'inputs are not in the unit of the quote');
      if (hasUsd && (body.outputs || []).some((x) => (unitOfKeyset(x.id) || 'sat') !== (q.unit || 'sat'))) return no(11005, 'change outputs are not in the unit of the quote');
      if (!unsigned(body.outputs)) return no(10002, 'Blinded Message is already signed.');
      if (counterfeit(body.inputs)) return no(10003, 'Proof could not be verified.');
      if (o.meltRefuse) return no(20000, 'the payment could not be routed');
      if (heldPending(body.inputs)) return pendingNo();
      if (!spend(body.inputs)) return no(11001, 'Token already spent.');
      record(body.outputs);
      if (o.meltPending) {
        // the payment is still routing: the inputs are the mint's, no change yet (`settleMelt`)
        q.state = 'PENDING';
        pendingOf[q.quote] = { inputs: paidIn, outputs: body.outputs, proofs: body.inputs };
        return ok(q);
      }
      // the paying of the invoice: one of this mint's own, in either unit, is now paid
      const target = byInvoice[q.request];
      if (target && quotes[target] && quotes[target].state === 'UNPAID') quotes[target].state = 'PAID';
      const sigs = changeFor(body.outputs, paidIn - q.amount - routingFee(q, target));
      change.push(...sigs);
      Object.assign(q, { state: 'PAID', payment_preimage: o.preimage === undefined ? '00'.repeat(32) : o.preimage, change: sigs });
      if (dropNext === 'melt') { dropNext = ''; return '504\n{"detail":"the answer was lost on the way back"}'; }
      return ok(q);
    }
    /* ---- on chain (NUT-30) -------------------------------------------------
     *
     * Only with o.onchain; without it these paths 404 like any other the fake
     * mint has never heard of.
     *
     * The shape matters as much as the numbers: cashu-ts refuses an answer
     * that does not carry amount_paid and amount_issued on a mint quote, or
     * fee_options, request, selected_fee_index and outpoint on a melt one, so
     * these are answered in full rather than with the fields Foxy happens to
     * read. What it does NOT do is decide: nothing is ever paid to an address
     * until a test says so, and a payout stays PENDING until a test confirms
     * it, because on chain that is a miner's decision and not a mint's. */
    if (o.onchain && p === '/v1/mint/quote/onchain') {
      const q = { quote: quoteId(), address: chainAddress(n), paid: 0, issued: 0,
                  pubkey: typeof body.pubkey === 'string' ? body.pubkey : null };
      chainIn[q.quote] = q;
      return ok(chainQuote(q));
    }
    if (o.onchain && p.startsWith('/v1/mint/quote/onchain/')) {
      return chainIn[last] ? ok(chainQuote(chainIn[last])) : no(20007, 'quote not found');
    }
    if (o.onchain && p === '/v1/mint/onchain') {
      const q = chainIn[body.quote];
      if (!q) return no(20007, 'quote not found');
      const want = sum(body.outputs);
      // what has confirmed and is not yet ecash is all there is to take
      if (want > q.paid - q.issued) return no(20002, 'the quote has only ' + (q.paid - q.issued) + ' available');
      if (!unsigned(body.outputs)) return no(10002, 'Blinded Message is already signed.');
      record(body.outputs);
      q.issued += want;
      return ok({ signatures: sign(body.outputs) });
    }
    if (o.onchain && p === '/v1/melt/quote/onchain') {
      const want = Number(body.amount) || 0;
      // the limits it advertises are the ones it keeps
      if (want < CHAIN.min || want > CHAIN.max) return no(11006, 'that is not an amount this mint will send on chain');
      const q = { quote: quoteId(), request: String(body.request || ''), amount: want,
                  unit: 'sat', state: 'UNPAID', expiry: now() + 3600,
                  // the slower the transaction may be, the less it reserves
                  fee_options: CHAIN.fees.map((f) => Object.assign({}, f)),
                  selected_fee_index: null, outpoint: null };
      chainOut[q.quote] = q;
      return ok(q);
    }
    if (o.onchain && p.startsWith('/v1/melt/quote/onchain/')) {
      return chainOut[last] ? ok(chainOut[last]) : no(20007, 'quote not found');
    }
    if (o.onchain && p === '/v1/melt/onchain') {
      const q = chainOut[body.quote];
      if (!q) return no(20007, 'quote not found');
      if (q.state !== 'UNPAID') return no(20005, 'quote already ' + q.state);
      let pick = null;
      q.fee_options.forEach((f) => { if (f.fee_index === Number(body.fee_index)) pick = f; });
      if (!pick) return no(11002, 'that fee is not one this quote offers');
      const paidIn = sum(body.inputs);
      if (paidIn < q.amount + pick.fee_reserve) return no(11002, 'not enough inputs for the quote');
      if (!unsigned(body.outputs)) return no(10002, 'Blinded Message is already signed.');
      if (!spend(body.inputs)) return no(11001, 'Token already spent.');
      record(body.outputs);
      // the reserve is a ceiling: the transaction costs half of it and the rest comes back
      const fee = Math.ceil(pick.fee_reserve / 2);
      if (changeLater) chainChange[q.quote] = { outputs: body.outputs, back: paidIn - q.amount - fee };
      const sigs = changeLater ? [] : changeFor(body.outputs, paidIn - q.amount - fee);
      change.push(...sigs);
      /* PENDING, not PAID. The mint has the ecash and a transaction to
       * broadcast; whether it confirms is what onchainConfirm below decides. */
      Object.assign(q, { state: paidAtOnce ? 'PAID' : 'PENDING', selected_fee_index: pick.fee_index,
                         outpoint: chainTxid(q.quote) + ':0' });
      return ok(Object.assign({}, q, { change: sigs }));
    }
    if (p === '/v1/restore') {
      record(body.outputs);
      const outputs = [], signatures = [];
      for (const x of body.outputs || []) {
        const s = signed.get(x.B_);
        if (s) { outputs.push(s.out); signatures.push(s.sig); }
      }
      return ok({ outputs, signatures });
    }
    return '404\n' + JSON.stringify({ detail: 'the fake mint has no ' + m.method + ' ' + p });
  }
  return {
    id, pubs, posted, change, spentSecrets, handle,
    // the sat keyset retired and a new one made active; answers the new id (`keysetId()` reads the active one)
    rotate: (ro) => {
      retired.push({ id, pair, pubs, active: !!(ro && ro.keepActive), ends: now() + 30 * 86400 });
      pair = C.createNewMintKeys(16, new w.Uint8Array(64).fill(((o.fill || 7) + 50 + retired.length) % 256), satKeysOpts());
      id = pair.keysetId;
      pubs = {};
      for (const [a, k] of Object.entries(pair.pubKeys)) pubs[a] = typeof k === 'string' ? k : hex(k);
      return id;
    },
    keysetId: () => id,
    retiredIds: () => retired.map((r) => r.id),
    // the usd keyset, with o.units
    usdId, usdPerBtc,
    quotes, melts,
    // the mint's books, for a wallet's holdings to be measured against
    issuedSats: () => issued,
    takenSats: () => taken,
    issuedIn: (u) => issuedBy[u] || 0,
    takenIn: (u) => takenBy[u] || 0,
    // how many NUT-20 signatures a mint of a locked quote came with, each verified
    nut20Checked: () => nut20Checked,
    // an invoice paid by somebody else (o.quotesUnpaid)
    payQuote: (q) => { if (quotes[q] && quotes[q].state === 'UNPAID') { quotes[q].state = 'PAID'; return true; } return false; },
    // the next answer to 'mint' or 'melt' is lost after the mint has acted on it
    dropAnswerOf: (what) => { dropNext = what; },
    // the next n swaps refused as a mint too busy to take its database lock (or with `words`)
    refuseSwaps: (count, status, words) => { refuseLeft = Math.max(0, Math.round(Number(count) || 0)); refuseStatus = Number(status) || 429; refuseWords = String(words || ''); },
    lockRefuse: (count, words) => { lockLeft = Math.max(0, Math.round(Number(count) || 0)); lockWords = String(words || ''); },
    lockRefused: () => lockSaid,
    // the input fee it charges from now on, in ppk (and says it charges, at /v1/keysets): a mint that changes its fee
    feeIs: (ppk) => { o.feePpk = Math.max(0, Math.round(Number(ppk) || 0)); },
    // the mint's signatures from now on with their proofs (NUT-12) or without, and its info saying so
    dleqIs: (on) => { o.dleq = on ? undefined : false; },
    /* A PENDING melt (o.meltPending) settles: 'paid' pays the invoice and keeps
     * the change for whoever asks; 'failed' gives the inputs back as unspent. */
    settleMelt: (quote, how) => {
      const q = melts[quote];
      const held = pendingOf[quote];
      if (!q || q.state !== 'PENDING' || !held) return false;
      delete pendingOf[quote];
      if (how === 'failed') {
        q.state = 'FAILED';
        // its inputs unspent again, as a mint gives back a payment that did not go
        (held.proofs || []).forEach((p) => {
          const y = yOf(p.secret);
          if (!spent.has(y)) return;
          spent.delete(y);
          delete witnesses[y];
          const i = spentSecrets.indexOf(String(p.secret));
          if (i >= 0) spentSecrets.splice(i, 1);
          const u = unitOfKeyset(p.id) || 'sat';
          if (u === 'sat') taken -= Number(p.amount) || 0;
          takenBy[u] -= Number(p.amount) || 0;
        });
        return true;
      }
      const target = byInvoice[q.request];
      if (target && quotes[target] && quotes[target].state === 'UNPAID') quotes[target].state = 'PAID';
      const sigs = changeFor(held.outputs, held.inputs - q.amount - routingFee(q, target));
      change.push(...sigs);
      Object.assign(q, { state: 'PAID', payment_preimage: '00'.repeat(32), change: sigs });
      return true;
    },
    /* What the world does on chain, which a mint only reports: `onchainCredit`
     * is a payment to that address confirming, `onchainConfirm` is a payout's
     * transaction confirming. Both answer false for a quote it never made. */
    onchainCredit: (quote, amount) => {
      const q = chainIn[quote];
      if (!q) return false;
      q.paid += Math.round(Number(amount) || 0);
      return true;
    },
    onchainConfirm: (quote) => {
      const q = chainOut[quote];
      if (!q || q.state !== 'PENDING') return false;
      q.state = 'PAID';
      // the change of a mint that signs it only now (o.onchainChangeLater), on the quote as such a mint says it
      const later = chainChange[quote];
      if (later) {
        delete chainChange[quote];
        const sigs = changeFor(later.outputs, later.back);
        change.push(...sigs);
        q.change = sigs;
      }
      return true;
    },
    // from now on, a payout's change is signed only when it confirms (o.onchainChangeLater), or with the answer again
    changeLater: (on) => { changeLater = !!on; },
    // from now on, a payout is answered PAID at once (o.onchainPaidAtOnce), or PENDING again
    paidAtOnce: (on) => { paidAtOnce = !!on; },
  };
}

/* The native side of "the seed on the phone" (build/wallet/03-seed-counters-logs.js),
 * in node, as the app answers it: the whole contract, from a keychain that
 * holds words the page never sees.
 *
 *   const phone = nativePhone({ words, window: 1000 });
 *   phone.attach(w)                  // in loadReal's `before`, with the page's own bip39 and cashu-ts
 *   phone.answer(w, message)         // [text, error], a promise of one (a screen still open), or null
 *                                    // for an action that is not the seed's
 *   phone.background()               // Foxy went to the background: native drops every candidate
 *   phone.relaunch()                 // a new app session: what restoreSecrets served is forgotten
 *
 * NATIVE_RULES and NATIVE_SAYS below are native's rules and its words for each
 * refusal, as they stand after the native seed review's fixes, each
 * naming the Swift it mirrors. The mock follows them and nothing looser: a page
 * that passes here must pass on the phone. A page load on a new window is a
 * reload, and drops candidates as native does.
 *
 * Counters are kept per seed in memory, as native's one counter file is: the
 * file of the seed held now is `counters.get(keychain.words)`, keyed as native
 * keys it (a 00 keyset's by the first id stored for its derivation index).
 * Adopting a candidate and wiping set the old seed's aside (`aside`) and start
 * the new one's from nothing. After attach, secrets are NUT-13's, from the
 * bundled cashu-ts and bip39; without it (a page on a stubbed cashu-ts) they are
 * stand-ins, an HMAC of the words, keyset and counter, which no stub turns into
 * outputs. Candidates are ids for words that `hooks.enter()` returns (null is
 * "cancelled"). The screens answer through test hooks: `hooks.show({ verify })`
 * -> verified, `hooks.enter()` -> words, either of them a promise to keep the
 * screen open; `hooks.adopt(words)` and `hooks.wipe()` -> true for yes;
 * `hooks.unlock(action, why)` -> false for a cancelled Face ID or passcode on a
 * read of the saved seed; `hooks.refuse(message)` returning text refuses any
 * action with it. `asks` is every action asked with its message, including
 * seedRead, seedWrite, seedDelete and seedSecrets, which the app no longer has
 * and answers as unknown; `refusals` every refusal as { action, error };
 * `lowered` any counter the phone was asked to move down (it never does), and
 * `keychain` an object whose `words` the phone reads and writes (pass one in to
 * share it). */
/* Native's rules and its words for each refusal, read from the one file that
 * holds them: tests/fixtures/native-rules.json. They used to be written out
 * here as well as in the Swift, kept in step by hand; the Swift tests named in
 * that file's `where` now compare both sides, so a rule cannot change on one
 * side alone. The mock follows them and nothing looser: a page that passes
 * here must pass on the phone. */
const NATIVE = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'native-rules.json'), 'utf8'));
const NATIVE_RULES = NATIVE.rules;
const NATIVE_SAYS = NATIVE.says;

/* A 00 keyset's derivation index, NUT13.swift keysetIndex: the id as a number,
 * mod 2^31 - 1. Every 00 id with the same index is one keyset's counters
 * (review H1). A 01 keyset is its id. */
function counterSlot(id) {
  const k = String(id).toLowerCase();
  return /^00/.test(k) ? '00:' + (BigInt('0x' + k) % (2n ** 31n - 1n)).toString() : k;
}

/* ---- the lock keys a payment request locks ecash to ------------------------
 *
 * NUT-13's P2PK path, m/129373'/10'/0'/0'/{index}, derived here from nothing but
 * node's own crypto: HMAC-SHA512 for BIP-32's CKDpriv, BigInt for the scalar
 * addition, and `createECDH('secp256k1')` for the public keys.
 *
 * A second implementation on purpose. Foxy/Keychain/P2PK.swift walks the same
 * path with libsecp256k1 and CryptoKit; if the mock called the same code, or
 * copied its answers, the two agreeing would say nothing. Written from the spec
 * separately, they agree only if both are right — and the round-trip test locks
 * ecash to a key this file derived and opens it with one the Swift derived, so a
 * difference between them is a test that fails rather than a phone that cannot
 * open its own money.
 *
 * **The last level is a NORMAL child, not a hardened one.** That is the spec and
 * it is the one thing easy to get wrong: hardened here would give a wallet whose
 * keys are perfectly self-consistent and match no other implementation.
 */
const SECP_ORDER = BigInt('0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141');

function secpPublic(privateKey) {
  const e = crypto.createECDH('secp256k1');
  e.setPrivateKey(Buffer.from(privateKey));
  return e.getPublicKey(null, 'compressed');
}

/* BIP-32's CKDpriv. A hardened index hashes 0x00 || k; a normal one hashes the
 * compressed public key of k, which is the whole difference. */
function bip32Child(node, index) {
  const data = Buffer.alloc(37);
  if (index >= 0x80000000) node.key.copy(data, 1);
  else secpPublic(node.key).copy(data, 0);
  data.writeUInt32BE(index >>> 0, 33);
  const mac = crypto.createHmac('sha512', node.chain).update(data).digest();
  const tweak = BigInt('0x' + mac.subarray(0, 32).toString('hex'));
  const child = (tweak + BigInt('0x' + Buffer.from(node.key).toString('hex'))) % SECP_ORDER;
  if (tweak >= SECP_ORDER || child === 0n) throw new Error('an invalid BIP-32 child');
  return { key: Buffer.from(child.toString(16).padStart(64, '0'), 'hex'), chain: mac.subarray(32) };
}

/* The four hardened levels, which every index shares. `account`: 10 for a lock key (NUT-13), 30 for a mint quote's NUT-20
 * key (P2PK.Use.quote, Build 33). */
function p2pkParent(seed, account) {
  const mac = crypto.createHmac('sha512', 'Bitcoin seed').update(Buffer.from(seed)).digest();
  let node = { key: mac.subarray(0, 32), chain: mac.subarray(32) };
  for (const level of [129373, account === undefined ? 10 : account, 0, 0]) node = bip32Child(node, level + 0x80000000);
  return node;
}

function p2pkAt(parent, index) {
  const child = bip32Child(parent, index);
  return { priv: child.key.toString('hex'), pub: secpPublic(child.key).toString('hex') };
}

/* ---- the Ecash ID (Foxy/Keychain/CashuID.swift) ---------------------------
 *
 * The phone's half, written here a second time from docs/ECASH-ID.md with
 * nothing but node's crypto and BigInt: the keys at m/129373'/20'/0'/0'/0',
 * /1'/0'/0' and /2'/0'/0' (every level hardened), NUT-28's blinding (the shared
 * x of d·E by a plain double-and-add, rᵢ = SHA-256("Cashu_P2BK_v1" ‖ Zx ‖ i) with
 * its 0xFF retry, P′ = P + rᵢ·G, the one-time key d + r₀ or −d + r₀), the payer's
 * proved name (SHA-256("foxy-cashu-id-from-v1" ‖ x(d·peer) ‖ E)), the paying
 * key's base for a payment's throwaway keys, and BIP-340's Schnorr signature. The
 * page's half uses the bundled cashu-ts and noble curve; the two agreeing with
 * each other and with NUT-28's own vectors is the test that they are both right.
 */
const SECP_P = BigInt('0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFFFFFC2F');
const SECP_G = [BigInt('0x79BE667EF9DCBBAC55A06295CE870B07029BFCDB2DCE28D959F2815B16F81798'),
                BigInt('0x483ADA7726A3C4655DA4FBFC0E1108A8FD17B448A68554199C47D08FFB10D4B8')];
const fmod = (a, m) => ((a % m) + m) % m;
function fpow(b, e, m) { let r = 1n; b = fmod(b, m); while (e > 0n) { if (e & 1n) r = r * b % m; b = b * b % m; e >>= 1n; } return r; }
const finv = (a) => fpow(a, SECP_P - 2n, SECP_P);
function ptAdd(a, b) {
  if (!a) return b;
  if (!b) return a;
  if (a[0] === b[0] && fmod(a[1] + b[1], SECP_P) === 0n) return null;
  const l = a[0] === b[0] && a[1] === b[1]
    ? fmod(3n * a[0] * a[0] * finv(2n * a[1]), SECP_P)
    : fmod((b[1] - a[1]) * finv(b[0] - a[0]), SECP_P);
  const x = fmod(l * l - a[0] - b[0], SECP_P);
  return [x, fmod(l * (a[0] - x) - a[1], SECP_P)];
}
function ptMul(k, P) { let R = null, Q = P; while (k > 0n) { if (k & 1n) R = ptAdd(R, Q); Q = ptAdd(Q, Q); k >>= 1n; } return R; }
const n32 = (x) => Buffer.from(x.toString(16).padStart(64, '0'), 'hex');
const ptBytes = (P) => Buffer.concat([Buffer.from([P[1] & 1n ? 3 : 2]), n32(P[0])]);
function ptParse(buf) {
  if (buf.length !== 33 || (buf[0] !== 2 && buf[0] !== 3)) throw new Error('not a point');
  const x = BigInt('0x' + buf.subarray(1).toString('hex'));
  let y = fpow(fmod(x * x * x + 7n, SECP_P), (SECP_P + 1n) / 4n, SECP_P);
  if (fmod(y * y, SECP_P) !== fmod(x * x * x + 7n, SECP_P)) throw new Error('not on the curve');
  if ((y & 1n) !== BigInt(buf[0] & 1)) y = SECP_P - y;
  return [x, y];
}
const tagged = (tag, ...parts) => {
  const t = crypto.createHash('sha256').update(tag, 'utf8').digest();
  return crypto.createHash('sha256').update(Buffer.concat([t, t, ...parts])).digest();
};
const sha = (...parts) => crypto.createHash('sha256').update(Buffer.concat(parts.map((x) => Buffer.from(x)))).digest();
const big = (buf) => BigInt('0x' + Buffer.from(buf).toString('hex'));
// ID k's keys sit at the last level (m/129373'/20'/0'/0'/k', …/1'/0'/k'); the paying and recovery keys at index 0
function cashuIdPath(seed, branch, index) {
  const mac = crypto.createHmac('sha512', 'Bitcoin seed').update(Buffer.from(seed)).digest();
  let node = { key: mac.subarray(0, 32), chain: mac.subarray(32) };
  for (const level of [129373, 20, branch, 0, index || 0]) node = bip32Child(node, level + 0x80000000);
  return BigInt('0x' + node.key.toString('hex'));
}
// NativeSeedBridge.cashuIdIndex: `index` absent or null is 0; a whole number below 2^31 is itself; anything else null
function cidIx(m) {
  const v = m ? m.index : undefined;
  if (v === undefined || v === null) return 0;
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 2147483648 ? v : null;
}
// SHA-256(prefix ‖ ID ‖ delivery key): what the ID key signs to bind its delivery key
const cashuIdBindDigest = (idHex, nostrHex) => sha(Buffer.from('foxy-cashu-id-bind-v1'), Buffer.from(idHex, 'hex'), Buffer.from(nostrHex, 'hex'));
function cashuIdKeys(seed, index) {
  const d = cashuIdPath(seed, 0, index), q = cashuIdPath(seed, 1, index), pay = cashuIdPath(seed, 2), rec = cashuIdPath(seed, 3);
  const id = ptBytes(ptMul(d, SECP_G)).toString('hex'), nostr = n32(ptMul(q, SECP_G)[0]).toString('hex');
  // the recovery key (m/129373'/20'/3'/0'/0'): the copies of this phone's own payments go to its x-only public half
  const recovery = n32(ptMul(rec, SECP_G)[0]).toString('hex');
  return { d, q, pay, rec, id, nostr, recovery, sig: schnorrSign(d, cashuIdBindDigest(id, nostr)) };
}
// NUT-28's rᵢ from the shared x and a slot, with its one retry
function p2bkTweak(zx, slot) {
  let r = big(sha(Buffer.from('Cashu_P2BK_v1'), zx, Buffer.from([slot])));
  if (r === 0n || r >= SECP_ORDER) r = big(sha(Buffer.from('Cashu_P2BK_v1'), zx, Buffer.from([slot, 0xff])));
  if (r === 0n || r >= SECP_ORDER) throw new Error('P2BK: tweak derivation failed');
  return r;
}
const sharedX = (scalar, pointHex) => n32(ptMul(scalar, ptParse(Buffer.from(pointHex, 'hex')))[0]);
// the payer's side: P′ = P + rᵢ·G, rᵢ from e·P
function cashuIdBlind(pHex, e, slot) {
  const r = p2bkTweak(sharedX(e, pHex), slot);
  return ptBytes(ptAdd(ptParse(Buffer.from(pHex, 'hex')), ptMul(r, SECP_G))).toString('hex');
}
/* The receiver's side for the lock key (slot 0): r₀ from d·E, and the one-time key
 * d + r₀ where P′ = ID + r₀·G, −d + r₀ where P′ = −ID + r₀·G; null for any other key.
 * `lock` omitted: the first. */
function cashuIdOneTime(d, eHex, lock) {
  const r = p2bkTweak(sharedX(d, eHex), 0);
  const ID = ptMul(d, SECP_G);
  const plus = ptBytes(ptAdd(ID, ptMul(r, SECP_G))).toString('hex');
  const minus = ptBytes(ptAdd([ID[0], SECP_P - ID[1]], ptMul(r, SECP_G))).toString('hex');
  if (!lock || lock === plus) return { r, k: (d + r) % SECP_ORDER, L: plus };
  if (lock === minus) return { r, k: fmod(r - d, SECP_ORDER), L: minus };
  return null;
}
// SHA-256("foxy-cashu-id-from-v1" ‖ x(d·peer) ‖ E)
const cashuIdTag = (d, peerHex, eHex) => sha(Buffer.from('foxy-cashu-id-from-v1'), sharedX(d, peerHex), Buffer.from(eHex, 'hex')).toString('hex');
// HMAC-SHA256 keyed by the paying key over prefix ‖ ID ‖ index (4) ‖ locktime (8)
function cashuIdPayBase(pay, idHex, index, locktime) {
  const msg = Buffer.alloc(18 + 33 + 12);
  Buffer.from('foxy-cashu-id-e-v1').copy(msg, 0);
  Buffer.from(idHex, 'hex').copy(msg, 18);
  msg.writeUInt32BE(index >>> 0, 51);
  msg.writeBigUInt64BE(BigInt(locktime), 55);
  return crypto.createHmac('sha256', n32(pay)).update(msg).digest('hex');
}
// piece j's throwaway key from a payment's base: SHA-256(base ‖ j as 2 bytes), once more with 0xFF
function cashuIdPieceKey(baseHex, j) {
  const head = Buffer.concat([Buffer.from(baseHex, 'hex'), Buffer.from([(j >> 8) & 255, j & 255])]);
  let e = big(sha(head));
  if (e === 0n || e >= SECP_ORDER) e = big(sha(head, Buffer.from([0xff])));
  if (e === 0n || e >= SECP_ORDER) throw new Error('no throwaway key');
  return e;
}
/* The drop boxes (CashuID.swift `dropTweak`): t = SHA-256("foxy-cashu-id-drop-v1" ‖ Q ‖ day (4) ‖ j), once more with
 * 0xFF; key(day, j) = x(lift_x(Q) + t·G); its secret q′ + t, q′ the delivery secret of the even point. An ANY WALLET
 * request's key is the same move by SHA-256("foxy-cashu-id-any-v1" ‖ Q ‖ its 4-byte id). */
function cashuIdMoveTweak(msg) {
  let t = big(sha(msg));
  if (t === 0n || t >= SECP_ORDER) t = big(sha(msg, Buffer.from([0xff])));
  if (t === 0n || t >= SECP_ORDER) throw new Error('no drop-box tweak');
  return t;
}
function cashuIdDropTweak(nostrHex, day, slot) {
  const d4 = Buffer.alloc(4); d4.writeUInt32BE(day >>> 0, 0);
  return cashuIdMoveTweak(Buffer.concat([Buffer.from('foxy-cashu-id-drop-v1'), Buffer.from(nostrHex, 'hex'), d4, Buffer.from([slot])]));
}
const cashuIdAnyTweak = (nostrHex, idHex) => cashuIdMoveTweak(Buffer.concat([Buffer.from('foxy-cashu-id-any-v1'), Buffer.from(nostrHex, 'hex'), Buffer.from(idHex, 'hex')]));
const cashuIdMoved = (nostrHex, t) => n32(ptAdd(ptParse(Buffer.from('02' + nostrHex, 'hex')), ptMul(t, SECP_G))[0]).toString('hex');
function cashuIdMovedSecret(q, t) {
  const even = ptMul(q, SECP_G)[1] & 1n ? SECP_ORDER - q : q;
  return fmod(even + t, SECP_ORDER);
}
/* A till sale's key (build/wallet/08d-till.js `tillSaleKey`): t = SHA-256("foxy-till-lock-v1" ‖ L (33) ‖ n (16)), once
 * more with 0xFF; K = L + t·G, L with its own parity; its secret l + t. Written here a second time, with BigInt. */
function tillSaleTweak(lockHex, nonceHex) {
  const msg = Buffer.concat([Buffer.from('foxy-till-lock-v1'), Buffer.from(lockHex, 'hex'), Buffer.from(nonceHex, 'hex')]);
  let t = big(sha(msg));
  if (t === 0n || t >= SECP_ORDER) t = big(sha(msg, Buffer.from([0xff])));
  if (t === 0n || t >= SECP_ORDER) throw new Error('no till sale tweak');
  return t;
}
const tillSaleKey = (lockHex, nonceHex) => ptBytes(ptAdd(ptParse(Buffer.from(lockHex, 'hex')), ptMul(tillSaleTweak(lockHex, nonceHex), SECP_G))).toString('hex');
const tillSaleSecret = (privHex, lockHex, nonceHex) => n32(fmod(BigInt('0x' + privHex) + tillSaleTweak(lockHex, nonceHex), SECP_ORDER)).toString('hex');
const cashuIdDropKey = (nostrHex, day, slot) => cashuIdMoved(nostrHex, cashuIdDropTweak(nostrHex, day, slot));
const cashuIdAnyKey = (nostrHex, idHex) => cashuIdMoved(nostrHex, cashuIdAnyTweak(nostrHex, idHex));
// BIP-340 signing, auxiliary randomness all zero (a test model's)
function schnorrSign(k, msg) {
  const P = ptMul(k, SECP_G);
  const d = P[1] & 1n ? SECP_ORDER - k : k;
  const t = Buffer.from(n32(d).map((b, i) => b ^ tagged('BIP0340/aux', Buffer.alloc(32))[i]));
  let r = BigInt('0x' + tagged('BIP0340/nonce', t, n32(P[0]), msg).toString('hex')) % SECP_ORDER;
  const R = ptMul(r, SECP_G);
  if (R[1] & 1n) r = SECP_ORDER - r;
  const e = BigInt('0x' + tagged('BIP0340/challenge', n32(R[0]), n32(P[0]), msg).toString('hex')) % SECP_ORDER;
  return Buffer.concat([n32(R[0]), n32((r + e * d) % SECP_ORDER)]).toString('hex');
}

/* ---- the owner key (P-256) --------------------------------
 *
 * What the phone's native side does for a card, as Foxy/Keychain (CardOwner) does it, with Node's own crypto, and held to the
 * same fixture (tests/fixtures/card-owner-vectors.json). A card's owner key is
 * derived per card from the seed and never leaves native; the page gets the
 * public half and signatures, and that is what these answer. */
const P256_ORDER = BigInt('0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551');
/* The labels native signs for, and no others (never "lock", never "tag"). What is signed is "CashuCard/" and the label. */
const CARD_LABELS = ['change-pin', 'set-limit', 'set-owner', 'set-card', 'load', 'reset', 'refresh'];
function cardOwnerScalar(seed, cardKeyHex) {
  for (let counter = 0; ; counter++) {
    const message = Buffer.concat([Buffer.from('CashuCard/owner', 'utf8'), Buffer.from([0]), Buffer.from(cardKeyHex, 'hex'),
      counter ? Buffer.from([counter]) : Buffer.alloc(0)]);
    const d = BigInt('0x' + crypto.createHmac('sha256', seed).update(message).digest('hex')) % P256_ORDER;
    if (d !== 0n) return d;
  }
}
const scalarBytes = (d) => Buffer.from(d.toString(16).padStart(64, '0'), 'hex');
/* The card's c from the words (CardOwnerC.swift): s = HMAC-SHA256(seed, "CashuCard/c" || 00 || P), c = SHA-256("CashuCard/c" || s || n),
 * and the envelope that seals s to the card's PIN key Q: E (65) || s XOR block 1 || block 0's first sixteen, block i =
 * SHA-256("CashuCard/c" || i || x(e*Q) || E [|| the sealed bytes, for block 0]). */
function cardOwnerS(seed, cardKeyHex) {
  return crypto.createHmac('sha256', seed).update(Buffer.concat([Buffer.from('CashuCard/c', 'utf8'), Buffer.from([0]), Buffer.from(cardKeyHex, 'hex')])).digest();
}
function cardOwnerCOf(s, n) {
  const count = Buffer.alloc(4); count.writeUInt32BE(n >>> 0, 0);
  return sha(Buffer.from('CashuCard/c'), s, count).toString('hex');
}
function cardOwnerEnvelope(s, pinKeyHex, eHex) {
  const e = eHex ? BigInt('0x' + eHex) : fmod(big(crypto.randomBytes(32)), SECP_ORDER - 1n) + 1n;
  const Ep = ptMul(e, SECP_G);
  const E = Buffer.concat([Buffer.from([4]), n32(Ep[0]), n32(Ep[1])]);
  const x = n32(ptMul(e, ptParse(Buffer.from(pinKeyHex, 'hex')))[0]);
  const block = (i, more) => sha(Buffer.from('CashuCard/c'), Buffer.from([i]), x, E, more || Buffer.alloc(0));
  const b1 = block(1);
  const sealed = Buffer.from(Buffer.from(s).map((v, k) => v ^ b1[k]));
  return Buffer.concat([E, sealed, block(0, sealed).subarray(0, 16)]).toString('hex');
}
/* A card of secret `k` (a BigInt) proving its key (AUTH, 0x15), as the page asks it and the card answers: { key, apdu, answer }, for
 * cardGate's `saw` (CardOwner.authProved). `signer` (default `k`) signs: another makes the answer of a device that cannot. */
function cardAuthFor(k, signer, nonceHex) {
  const P = ptMul(k, SECP_G);
  const key = Buffer.concat([Buffer.from([P[1] & 1n ? 3 : 2]), n32(P[0])]);
  // over `nonceHex`, the phone's sixteen bytes for the tap (cardGate's `nonce`, B3-H7); else bytes of the caller's own
  const mine = nonceHex ? Buffer.from(nonceHex, 'hex') : Buffer.alloc(16, 0xa5), theirs = Buffer.alloc(16, 0x5a);
  const tag = sha(Buffer.from('CashuCard/auth'));
  const sig = schnorrSign(signer || k, sha(tag, tag, mine, theirs, key));
  return { key: key.toString('hex'), apdu: 'b0150000' + '10' + mine.toString('hex') + '50', answer: theirs.toString('hex') + sig + '9000', k, signer };
}
// BIP-340 verification of `sigHex` over a 32-byte digest by the x of a compressed key
/* NUT-20's v1 message, which Nutshell 0.22.1 checks first: "Cashu_MintQuoteSig_v1" ‖ u32(len(quote)) ‖ quote ‖ for each output
 * u32(len(a)) ‖ a (minimal big-endian) ‖ u32(33) ‖ B_, its SHA-256 signed BIP-340 (a printed code's convert, card33-qr SPEC 2.7) */
function mintQuoteSigV1(pub, quote, outputs, sigHex) {
  const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
  const q = Buffer.from(String(quote), 'utf8');
  const parts = [Buffer.from('Cashu_MintQuoteSig_v1'), u32(q.length), q];
  for (const o of outputs || []) {
    let h = BigInt(o.amount).toString(16); if (h.length % 2) h = '0' + h;
    const a = Buffer.from(h, 'hex');
    parts.push(u32(a.length), a, u32(33), Buffer.from(String(o.B_), 'hex'));
  }
  return schnorrVerify(String(pub), crypto.createHash('sha256').update(Buffer.concat(parts)).digest(), String(sigHex));
}
function schnorrVerify(keyHex, digest, sigHex) {
  try {
    const P0 = ptParse(Buffer.from(keyHex, 'hex'));
    const P = P0[1] & 1n ? [P0[0], SECP_P - P0[1]] : P0;
    const sig = Buffer.from(sigHex, 'hex');
    const r = big(sig.subarray(0, 32)), sv = big(sig.subarray(32, 64));
    if (r >= SECP_P || sv >= SECP_ORDER) return false;
    const e = big(tagged('BIP0340/challenge', sig.subarray(0, 32), n32(P[0]), digest)) % SECP_ORDER;
    const R = ptAdd(ptMul(sv, SECP_G), ptMul(SECP_ORDER - e, P));
    return !!R && (R[1] & 1n) === 0n && R[0] === r;
  } catch (x) { return false; }
}
function p256Public(d) {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.setPrivateKey(scalarBytes(d));
  return ecdh.getPublicKey('hex', 'uncompressed');
}
function p256Sign(d, message) {
  const pub = Buffer.from(p256Public(d), 'hex');
  const key = crypto.createPrivateKey({ key: { kty: 'EC', crv: 'P-256', d: scalarBytes(d).toString('base64url'),
    x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33, 65).toString('base64url') }, format: 'jwk' });
  return crypto.sign('sha256', message, { key, dsaEncoding: 'der' }).toString('hex');
}
/* Whether `sig` (DER hex) is a good signature over `message` by the P-256 public key `pubHex` (04 || X || Y). */
function p256Verify(pubHex, message, sig) {
  try {
    const pub = Buffer.from(pubHex, 'hex');
    const key = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'),
      y: pub.subarray(33, 65).toString('base64url') }, format: 'jwk' });
    return crypto.verify('sha256', message, { key, dsaEncoding: 'der' }, Buffer.from(sig, 'hex'));
  } catch (e) { return false; }
}

/* ---- the keeper's yes, as the phone holds it (a model, for the suites) -----------------------------------------------
 *
 * NativeSeedBridge.swift `cardOwnerAllows` and CardOwner (NUT13.swift), rule for rule: the yeses given before a card session, the
 * card's own answers as the session carried them (`saw`: its key, its limits and its rate after its owner's grant, its record), what signs
 * unasked, a lift and the limits it put back, kept moves. A suite that sets `phone.gate = cardGate()` has every owner's signature
 * but a top-up go through it, the card's answers given to it by flashcard-kit.js, so a flow whose bytes the phone would refuse fails
 * there as it would on the phone. `trace` is every step, for FoxyTests to replay through the Swift itself (CardGateReplayTests,
 * tests/fixtures/card-gate-flows.json): the model is checked against the real rule, and the rule against the page's real bytes. */
// the most pegs the phone keeps (CardOwner.mostPegs), the most card keys kept as set up (mostSetUp), and the rates a yes may name
const MOST_PEGS = 512, MOST_SETUP = 512, RATE_LOWEST = 100, RATE_HIGHEST = 20000;
// the largest figure the keeper can set (CardOwner.mostFigure, the keypad's nine digits)
const MOST_FIGURE = 999999999;
function cardGate() {
  const hex = (b) => Buffer.from(b).toString('hex');
  const bytes = (h) => [...Buffer.from(String(h || ''), 'hex')];
  const eq = (a, b) => a != null && b != null && hex(a) === hex(b);
  const u32 = (b, i) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
  const figuresOf = (v) => { const o = {}; if (v.length >= 4) o.day = u32(v, 0); if (v.length >= 8) o.tap = u32(v, 4); if (v.length >= 12) o.noPin = u32(v, 8); return o; };
  const limitsSeen = (a, granted) => {
    if (a.length === 29 || a.length === 30) return (a[0] === 0 || (a[0] === 1 && a[1] < 3)) ? { day: u32(a, 12) } : null;
    if (![42, 43, 51, 55, 59].includes(a.length)) return null;
    const o = { day: u32(a, 12), noPin: u32(a, 34) };
    if (granted || (a[6] & 16) === 0) o.tap = u32(a, 30);
    return o;
  };
  const recordMint = (v) => (v.length > 100 && v.length >= 100 + v[99]) ? { unit: v[0], mint: hex(v.slice(100, 100 + v[99])) } : null;
  // `setUp`: the card keys seen take an owner (SET_OWNER answered 9000, or limits signed in a set-up), as the phone keeps them (`CardsSetUp`)
  const g = { trace: [], approvals: [], moves: [], lifts: [], session: 0, open: false, seen: {}, declined: [], setUp: [], pegs: [] };
  const fresh = () => ({ limits: null, unowned: false, owned: false, granted: false, key: null, unit: null, mint: null, moveSigned: null, setUpBefore: false, rate: null,
    said: null, rateSigned: false, resetSigned: null, budget: null, window: null, heldPegs: null, proved: false, authNonce: null,
    // a record and a limit this phone signed in the tap, until the card answers 9000 to it (CardOwner.Seen.recordSigned, FOXY-HIGH-16)
    recordSigned: null, limitSigned: null });
  g.seen = fresh();
  /* sixteen random bytes for this tap's AUTH, made by the phone (cardAuthNonce, FoxyBridge+Flashcard.swift): only for the card that gave
   * its key in an open session; kept in the tap's `seen` and used once. An AUTH proves the key only over them (B3-H7). Null: refused. */
  g.nonce = () => {
    if (!g.open || !g.seen.key) return null;
    g.seen.authNonce = crypto.randomBytes(16).toString('hex');
    // recorded, so the replay hands the Swift the same nonce the card signed over (CardGateReplayTests)
    g.trace.push({ step: 'nonce', nonce: g.seen.authNonce });
    return g.seen.authNonce;
  };
  /* this phone's owner key for each card it was asked for (cardOwnerKey's answer, FoxyBridge.cardOwnerKeys, the newest 16): a claim is
   * noted and pegged only where it gave the card that key (CardOwner.claimIsOurs, external audit 2026-11-23 B3-H7) */
  g.ownerKeys = {};
  g.ownerKey = (card, pub) => {
    card = String(card).toLowerCase(); pub = String(pub).toLowerCase();
    g.trace.push({ step: 'ownerKey', card, pub });
    delete g.ownerKeys[card]; g.ownerKeys[card] = pub;
    const all = Object.keys(g.ownerKeys);
    if (all.length > 16) delete g.ownerKeys[all[0]];
  };
  // the owner key a claim (SET_OWNER P1 = 0) gives the card: its data's first 65 bytes, from 04 (CardOwner.claimOwner)
  const claimOwner = (c) => (c.length >= 5 && c[2] === 0 && [65, 81, 145, 161].includes(c[4]) && c.length >= 5 + c[4] && c[5] === 4 ? hex(c.slice(5, 70)) : null);
  /* a limit's rate (17 or 18 bytes, at 13; a shorter limit carries none): within half and twice the rate the card holds as this tap knows
   * it (`seen.rate`: the one it said to its owner's grant, or one signed after it; CardOwner.rateKept), and a price (100,000,000 / rate)
   * within 10% of the price the keeper last agreed to for the card, the card's own included, up or down: rate x 11 >= agreed x 10 and
   * rate x 9 <= agreed x 10, exactly (CardOwner.rateAgreed, rateWithin; whole numbers under 2^36, which a double holds exactly); with
   * none agreed, only none, on a card that said none. Its
   * budget (byte 12) and no-PIN switch (byte 17) the card's own as its record said them in this tap (CardOwner.settingsKept) */
  const rateOf = (v) => (v.length === 17 || v.length === 18 ? u32(v, 13) : null);
  const near = (r, c) => c != null && (c === 0 ? r === 0 : r * 2 >= c && r <= c * 2);
  const within = (r, agreed) => agreed > 0 && r * 11 >= agreed * 10 && r * 9 <= agreed * 10;
  // the rate the keeper last agreed to for the card (CardOwner.Peg.rate, agreedRate), 0 for none
  const agreedOf = (key) => (g.pegs.find((x) => x.card === key) || {}).rate || 0;
  const rateKept = (v) => rateOf(v) === null || near(rateOf(v), g.seen.rate);
  const rateAgreed = (key, v) => rateOf(v) === null || (agreedOf(key) > 0 ? within(rateOf(v), agreedOf(key)) : rateOf(v) === 0 && g.seen.said === 0);
  const rateHeld = (key, v) => rateKept(v) && rateAgreed(key, v);
  /* (as kept for the card in its peg, `Peg.budget` and `Peg.window`, or where none is kept as said in this tap: CardOwner.settingsKept,
   * FOXY-HIGH-16) */
  const pegOf = (key) => g.pegs.find((x) => x.card === key) || null;
  // (the tap's own only from a card that proved its key in it, on every path: R3)
  const settingsKept = (v, key, s) => {
    const seen = trusted(s || g.seen), peg = pegOf(key) || {};
    const budget = peg.budget != null ? peg.budget : seen.budget, window = peg.window != null ? peg.window : seen.window;
    return (v.length < 13 || v[12] === budget) && (v.length !== 18 || v[17] === window);
  };
  /* what a tap's own answers stand for when nobody is asked: all of them for a card that proved its key in this tap, and where it did not,
   * nothing of its record (CardOwner.trusted, FOXY-HIGH-16) */
  const trusted = (s) => (s.proved ? s : Object.assign({}, s, { unit: null, mint: null, budget: null, window: null }));
  // the card's unit and mint as kept for it (Peg, pinned together), or where none is kept as said in this tap (CardOwner.recordHeld)
  const recordHeld = (key, s) => {
    const peg = pegOf(key);
    if (peg && peg.unit != null && peg.mint != null) return { unit: peg.unit, mint: peg.mint };
    return s.key === key && s.unit != null && s.mint != null ? { unit: s.unit, mint: s.mint } : null;
  };
  // a REFRESH header's time (bytes 68 to 71, little-endian) within 3 h of the phone's clock (CardOwner.headerFresh, FOXY-HIGH-17)
  const headerFresh = (v) => (v.length === 80 || v.length === 81)
    && Math.abs(g.now() / 1000 - (v[68] + v[69] * 256 + v[70] * 65536 + v[71] * 16777216)) <= 3 * 3600;
  /* each figure the one kept as the keeper's (the peg), or on a bitcoin card within half and twice of the sats it was kept at; never
   * merely what the card said in this tap, which a relay can rewrite (CardOwner.repegged, AND-H10) */
  const repegged = (key, v, s) => {
    const seen = s || g.seen;
    if (!seen.limits) return false;
    const found = g.pegs.find((x) => x.card === key) || {};
    const peg = found.figures || {}, held = found.held || {};
    // a bitcoin card as kept for it, or as it said in this tap where none is kept (FOXY-HIGH-16)
    const unit = found.unit != null ? found.unit : seen.unit;
    return Object.entries(figuresOf(v)).every(([f, n]) => {
      // a figure kept at 0 (turned off) passes only as 0, to a card that says 0
      if (peg[f] !== undefined) {
        if (n === peg[f]) return peg[f] !== 0 || seen.limits[f] === 0;
        return unit === 0 && peg[f] !== 0 && n * 2 >= peg[f] && n <= peg[f] * 2;
      }
      // held as the card had it at its first owner's read: exactly, never re-pegged
      if (held[f] === undefined) return false;
      return n === held[f] && (held[f] !== 0 || seen.limits[f] === 0);
    });
  };
  const keepPeg = (key, figs, rate) => {
    const was = g.pegs.find((x) => x.card === key) || {};
    const kept = { card: key, figures: Object.assign({}, was.figures || {}, figs || {}) };
    if (was.held) kept.held = Object.assign({}, was.held);
    const r = rate > 0 ? rate : (was.rate || 0);
    if (r > 0) kept.rate = r;
    ['unit', 'mint', 'budget', 'window'].forEach((k) => { if (was[k] != null) kept[k] = was[k]; });
    g.pegs = g.pegs.filter((x) => x.card !== key).concat([kept]).slice(-MOST_PEGS);
  };
  // the card's peg with its record (unit and mint) and the budget and switch given, where given (CardPegs.keep(card:record:budget:window:))
  const settlePeg = (key, o) => {
    keepPeg(key, {});
    const kept = pegOf(key);
    if (o.unit != null && o.mint != null) { kept.unit = o.unit; kept.mint = o.mint; }
    if (o.budget != null) kept.budget = o.budget;
    if (o.window != null) kept.window = o.window;
  };
  const budgetOf = (v) => (v.length >= 13 ? v[12] : null);
  const windowOf = (v) => (v.length === 18 ? v[17] : null);
  /* a card that proved its key in this tap: its record (unit and mint together), budget and switch kept where its peg had none of them
   * yet, and only while the pegs kept have room (CardOwner.recordAdopted, FOXY-HIGH-16) */
  const adoptRecord = (key) => {
    const s = g.seen;
    if (!key || !s.proved || !s.owned || s.key !== key) return;
    const was = pegOf(key);
    if (!was && g.pegs.length >= MOST_PEGS) return;
    const add = {};
    if ((!was || was.unit == null || was.mint == null) && s.unit != null && s.mint != null) { add.unit = s.unit; add.mint = s.mint; }
    if ((!was || was.budget == null) && s.budget != null) add.budget = s.budget;
    if ((!was || was.window == null) && s.window != null) add.window = s.window;
    if (Object.keys(add).length) settlePeg(key, add);
  };
  /* a card's rate at an owner's read taken as the one agreed (CardOwner.seedsAgreed): one it said, for a card with none agreed, not once a
   * rate was signed in the tap, and only while the pegs kept have room (once full, a card missing from them may have been pushed out) */
  // the card keys seen take an owner (CardsSetUp, CardOwner.keepSetUp): none pushed out; once full, a new one is not kept
  const keepSetUp = (key) => {
    if (g.setUp.includes(key)) return true;
    if (g.setUp.length >= MOST_SETUP) return false;
    g.setUp.push(key);
    return true;
  };
  // (only a rate the keeper could agree to here, RATE_LOWEST to RATE_HIGHEST: external audit 2026-11-23, B3-H7)
  // (and only from a card that proved its key in this tap: FOXY-HIGH-16)
  const seedsAgreed = (key, said, signed) => said >= RATE_LOWEST && said <= RATE_HIGHEST && !signed && g.seen.proved && !(agreedOf(key) > 0) && g.pegs.length < MOST_PEGS;
  const adopt = (key) => { if (key && seedsAgreed(key, g.seen.said, g.seen.rateSigned)) keepPeg(key, {}, g.seen.said); };
  /* the figures a card said to its owner's grant, kept as the keeper's where none are kept for them: a card that said it has an owner,
   * no lift kept for it, nothing signed in the tap, and room in the pegs (CardOwner.figuresAdopted, AND-H10) */
  const adoptFigures = (key) => {
    const l = g.seen.limits;
    // (only from a card that proved its key in this tap: FOXY-HIGH-16)
    if (!key || !l || !g.seen.proved || !g.seen.owned || !g.seen.granted || g.seen.rateSigned || g.seen.key !== key || g.lifts.some((x) => x.card === key)) return;
    const peg = g.pegs.find((x) => x.card === key);
    if (!peg && g.pegs.length >= MOST_PEGS) return;
    const have = Object.assign({}, (peg && peg.held) || {}, (peg && peg.figures) || {});
    const missing = {};
    // (a figure off, 0, or past the largest the keeper can set is not taken as the keeper's: CardOwner.figuresAdopted)
    Object.keys(l).forEach((f) => { if (have[f] === undefined && l[f] !== 0 && l[f] <= MOST_FIGURE) missing[f] = l[f]; });
    if (!Object.keys(missing).length) return;
    keepPeg(key, {});
    const kept = g.pegs.find((x) => x.card === key);
    kept.held = Object.assign({}, kept.held || {}, missing);
  };
  const isLift = (asked, seen, value, key) => {
    const l = seen.limits;
    if (!l || !((l.day || 0) > 0 || (l.tap || 0) > 0) || !rateHeld(key, value)) return false;
    if (!settingsKept(value, key) || !Object.keys(asked).every((f) => l[f] !== undefined) || asked.day !== 0) return false;
    if (l.tap !== undefined && asked.tap !== 0) return false;
    if (asked.noPin !== undefined && asked.noPin !== l.noPin) return false;
    return true;
  };
  const holds = (lift, l) => !!l && Object.keys(lift.from).every((f) => l[f] === lift.from[f]);
  /* the card's figures a set-limit holds to where the yes named none (CardOwner.held): as it said them, or, where a lift is kept for it
   * and it is seen lifted (the day's 0, and the one payment's 0 where the lift has one), as they were before that lift */
  const held = (key) => {
    if (!g.seen.limits) return null;
    const out = Object.assign({}, g.seen.limits);
    const k = g.lifts.find((x) => x.card === key);
    if (k && out.day === 0 && (k.from.tap === undefined || out.tap === 0)) Object.assign(out, k.from);
    return out;
  };
  const matches = (m, value, a) => {
    if (a.label !== m.label) return false;
    if (a.card && a.card !== m.key) return false;
    if (['change-pin', 'reset', 'set-owner'].includes(m.label)) return hex(a.value || []) === hex(value);
    if (m.label === 'set-card') { const r = recordMint(value); return !!r && r.mint === a.mint && (!a.units || a.units.includes(r.unit)); }
    if (m.label === 'set-limit') {
      const asked = figuresOf(value);
      if (a.lift) return isLift(asked, g.seen, value, m.key);
      // the rate the keeper was shown, or the card's own, or one within 10% of the one agreed
      if (rateOf(value) !== null && rateOf(value) !== a.rate && !rateHeld(m.key, value)) return false;
      // the rate alone: that rate, every figure the card's own (`held`)
      if (!a.figures) {
        const others = held(m.key);
        return a.rate != null && rateOf(value) === a.rate && settingsKept(value, m.key) && !!others && Object.keys(asked).every((f) => others[f] === asked[f]);
      }
      // the numbers in its record's unit as it said it, its budget and switch its own
      if (!a.numbers || typeof a.cents !== 'boolean') return false;
      const rec = recordHeld(m.key, g.seen), unit = rec ? rec.unit : g.seen.unit;
      if (unit == null || (unit === 1) !== a.cents || !settingsKept(value, m.key)) return false;
      const set = a.figures || [];
      if (!set.every((f) => asked[f] !== undefined)) return false;
      // each figure named at the number the keeper was shown; every other held to the card's own (`held`)
      const others = held(m.key);
      return Object.keys(asked).every((f) => (set.includes(f) ? a.numbers[f] === asked[f] : (!!others && others[f] === asked[f])));
    }
    return false;
  };
  const unasked = (m, value) => {
    if (m.label === 'set-limit') {
      // (never on the card's own "no owner": NUT13.swift `signsUnasked`, red team 2026-11-19)
      // the card's record as kept for it, or said in a tap it proved its key in (FOXY-HIGH-16)
      const said = trusted(g.seen);
      return rateOf(value) !== null && rateHeld(m.key, value) && settingsKept(value, m.key, said) && repegged(m.key, value, said);
    }
    // (only a header within 3 h of the phone's clock: FOXY-HIGH-17)
    if (m.label === 'refresh') return g.seen.owned && g.seen.key === m.key && headerFresh(value);
    if (m.label === 'set-card') {
      const r = recordMint(value), held = recordHeld(m.key, trusted(g.seen));
      return !!r && !!held && r.unit === held.unit && r.mint === held.mint;
    }
    return false;
  };
  // a lift kept for the card that a GET_INFO answer shows it holding again is done with: from that answer's own figures alone
  const settle = (l) => {
    if (!g.seen.key || !l) return;
    g.lifts = g.lifts.filter((x) => !(x.card === g.seen.key && holds(x, l)));
  };
  // a yes lasts 90 seconds, or the session it is for, and four at the most are kept (NativeSeedBridge.swift `dropSpentCardApprovals`)
  g.now = () => Date.now();
  const dropSpent = () => {
    const now = g.now();
    g.approvals = g.approvals.filter((x) => !((now - x.at > 90000 && !(x.a.lift && x.session !== null))
      || (x.session !== null && (x.session !== g.session || !g.open))));
  };
  g.approve = (m) => {
    // a rate a yes names: a whole number of sats a dollar from the page's own price check, 100 to 20,000 (CardOwner.approval, rateLowest)
    if (m.rate !== undefined && !(typeof m.rate === 'number' && Number.isInteger(m.rate) && m.rate >= RATE_LOWEST && m.rate <= RATE_HIGHEST)) return false;
    g.trace.push({ step: 'approve', body: m });
    const a = { label: m.label, value: m.value !== undefined ? bytes(m.value) : null, mint: m.mint ? hex(Buffer.from(String(m.mint), 'ascii')) : null,
                units: m.units ? m.units.map((u) => (u === 'usd' ? 1 : 0)) : null, figures: m.figures || null, off: m.off || null, card: m.card || null, keep: !!m.keep, lift: !!m.lift,
                numbers: m.numbers ? Object.assign({}, m.numbers) : null, cents: m.unit === 'usd' ? true : m.unit === 'sat' ? false : null,
                rate: typeof m.rate === 'number' ? m.rate : null };
    const own = Object.assign({}, a, { lift: false });
    const liftOnly = a.label === 'set-limit' && !a.figures;
    const list = a.lift ? (liftOnly ? [Object.assign({}, a, { lift: true })] : [own, { label: 'set-limit', card: a.card, lift: true }]) : [a];
    list.forEach((x) => {
      if (x.keep) g.moves = g.moves.filter((y) => y.card !== x.card).concat([x]);
      else { g.approvals.push({ a: x, session: null, at: g.now() }); if (g.approvals.length > 4) g.approvals.splice(0, g.approvals.length - 4); }
    });
  };
  g.begin = () => {
    g.trace.push({ step: 'begin' });
    g.session += 1; g.open = true; g.seen = fresh();
    dropSpent();
    g.approvals.forEach((x) => { x.session = g.session; });
  };
  g.again = () => { g.trace.push({ step: 'again' }); g.seen = fresh(); };
  g.end = () => { g.trace.push({ step: 'end' }); g.open = false; g.seen = fresh(); g.approvals = g.approvals.filter((x) => x.session === null); };
  g.saw = (apdu, answer) => {
    const c = bytes(apdu), a = bytes(answer);
    // a card of 2.3 answers its owner's grant 6200 (the grant given, nothing written); every other answer read here is 9000
    const grantGiven = c.length >= 4 && c[1] === 0x45 && a.length === 2 && a[0] === 0x62 && a[1] === 0x00;
    if (c.length < 4 || a.length < 2 || !(grantGiven || (a[a.length - 2] === 0x90 && a[a.length - 1] === 0x00))) return;
    // (only the answers the rule reads: GET_INFO, GET_KEY, GET_CARD and the owner's grant)
    if ([0x01, 0x10, 0x15, 0x16, 0x32, 0x33, 0x34, 0x43, 0x45, 0x51].includes(c[1])) g.trace.push({ step: 'saw', apdu, answer });
    const body = a.slice(0, -2);
    if (c[1] === 0x01) {
      const l = limitsSeen(body, g.seen.granted);
      if (l) { g.seen.limits = l; settle(l); }
      // "no owner" and "an owner" never both held (CardOwner.seenAfterInfo)
      if ([29, 30, 42, 43, 51, 55, 59].includes(body.length) && body[16] === 0) { g.seen.unowned = true; g.seen.owned = false; }
      if ([29, 30, 42, 43, 51, 55, 59].includes(body.length) && body[16] === 1) { g.seen.owned = true; g.seen.unowned = false; }
      adoptFigures(g.seen.key);
      /* and its record, now that "has an owner" is known: a tap that reads GET_KEY, AUTH, the grant, GET_CARD and GET_INFO kept none, and a
       * limit in sats was signed for a card that proved itself a dollar card (Android's RECORD_KEPT_AT_INFO, backlog 551, M04) */
      adoptRecord(g.seen.key);
      // the rate, said to its owner's grant alone
      if (g.seen.granted && (body.length === 51 || body.length === 55 || body.length === 59)) {
        g.seen.rate = u32(body, 44);
        g.seen.said = g.seen.rate;
        // a card with no agreed rate kept: the rate it holds now taken as the one agreed, at this first owner's read (either order)
        adopt(g.seen.key);
      }
    } else if (c[1] === 0x10) {
      if (body.length === 33) {
        // another key in the same tap is another card: nothing the first one said is this one's (AND-H10)
        if (g.seen.key && g.seen.key !== hex(body)) g.seen = fresh();
        if (g.seen.key !== hex(body)) g.seen.setUpBefore = g.setUp.includes(hex(body));
        g.seen.key = hex(body);
        adopt(g.seen.key);
        adoptFigures(g.seen.key);
      }
    } else if (c[1] === 0x15) {
      /* AUTH: the card proved it holds the key it gave, checked here (CardOwner.authProved), only over the sixteen bytes the phone handed
       * out for this tap's AUTH (`g.nonce`), used once (B3-H7) */
      const nonce = g.seen.authNonce;
      g.seen.authNonce = null;
      if (g.seen.key && nonce && c.length >= 21 && c[4] === 16 && hex(c.slice(5, 21)) === nonce && body.length === 80) {
        const tag = sha(Buffer.from('CashuCard/auth'));
        const digest = sha(tag, tag, c.slice(5, 21), body.slice(0, 16), Buffer.from(g.seen.key, 'hex'));
        if (schnorrVerify(g.seen.key, digest, hex(body.slice(16, 80)))) {
          g.seen.proved = true;
          // what it said before its proof, kept now that it is proved (FOXY-HIGH-16)
          adopt(g.seen.key); adoptFigures(g.seen.key); adoptRecord(g.seen.key);
        }
      }
    } else if (c[1] === 0x43) {
      /* the claim (P1 = 0; never the c's seal, P1 = 1, NFC-M5), and only one that gave the card this phone's own owner key for it (B3-H7):
       * the card's key kept as set up here, and the holder's numbers held from this tap's SET_LIMIT_PIN pegged now, only for a card that
       * proved its key in this tap, over this tap's nonce from the phone (CardOwner.pegsAtClaim, red team 2026-11-23 H3, B3-H7); then, whoever's key it
       * took, it is no longer one being set up */
      if (c[2] === 0) {
        const ours = !!(g.seen.key && g.ownerKeys[g.seen.key] && claimOwner(c) === g.ownerKeys[g.seen.key]);
        if (ours) keepSetUp(g.seen.key);
        const key = ours ? g.seen.key : null, v = g.seen.heldPegs;
        // proved in this tap, over this tap's nonce from the phone (B3-H7): a proof from an earlier tap stands for nothing
        const proved = g.seen.proved;
        // (only numbers the keeper can set here: each figure 0 to MOST_FIGURE, a rate 0 or RATE_LOWEST to RATE_HIGHEST, CardOwner.numbersSettable, B3-H7)
        const settable = Object.values(figuresOf(v || [])).every((n) => n <= MOST_FIGURE)
          && (rateOf(v || []) === null || rateOf(v || []) === 0 || (rateOf(v || []) >= RATE_LOWEST && rateOf(v || []) <= RATE_HIGHEST));
        if (key && v && proved && settable && g.seen.unowned && !g.seen.setUpBefore && !g.pegs.some((x) => x.card === key)
          && [4, 8, 12, 13, 17, 18].includes(v.length)) {
          keepPeg(key, figuresOf(v), rateOf(v) || 0);
          // with the budget and switch they carry (FOXY-HIGH-16)
          settlePeg(key, { budget: budgetOf(v), window: windowOf(v) });
        }
        g.seen.unowned = false; g.seen.heldPegs = null;
      }
    }
    else if (c[1] === 0x16) {
      if (body.length >= 107 && body[105] >= 1 && body[105] <= 80 && (body.length === 106 + body[105] || body.length === 109 + body[105])) {
        g.seen.unit = body[2]; g.seen.mint = hex(body.slice(106, 106 + body[105]));
        g.seen.budget = body[77] === 0 ? 7 : body[77]; g.seen.window = body[87];
        adoptRecord(g.seen.key);
      }
    } else if (c[1] === 0x33) {
      /* the holder's numbers at a first set-up, held for the claim (above) and pegged at those sats there (CardsPegs): only in the tap
       * that sets the card up, the card having said no owner and its key never set up here, and never over a peg kept for the key
       * (CardOwner.pegsAtSetUp) */
      const v = c.slice(5, 5 + c[4]);
      if (g.seen.key && g.seen.unowned && !g.seen.setUpBefore && !g.pegs.some((x) => x.card === g.seen.key)) g.seen.heldPegs = v;
    } else if (c[1] === 0x51 && c[2] === 0) {
      // only after this phone signed a reset for the key in this tap (CardOwner.dropsAtReset)
      if (g.seen.key && g.seen.resetSigned === g.seen.key) {
        g.setUp = g.setUp.filter((k) => k !== g.seen.key); g.pegs = g.pegs.filter((x) => x.card !== g.seen.key); g.seen.resetSigned = null;
      }
    } else if (c[1] === 0x45) g.seen.granted = true;
    else if (c[1] === 0x32) {
      if (g.seen.moveSigned) { const k = g.seen.moveSigned; g.moves = g.moves.filter((x) => x.card !== k); g.seen.moveSigned = null; }
      // the record this phone signed, taken: its mint and unit are the ones kept for the card (FOXY-HIGH-16)
      // (only from a card that proved its key in this tap: R3)
      // (let go at this 9000 either way: R6)
      const signed = g.seen.recordSigned;
      g.seen.recordSigned = null;
      const r = g.seen.key && g.seen.proved && signed ? recordMint(signed) : null;
      if (r) { g.seen.unit = r.unit; g.seen.mint = r.mint; settlePeg(g.seen.key, r); }
    } else if (c[1] === 0x34) {
      // a limit this phone signed, taken: the budget and switch it carries are the ones kept for the card (FOXY-HIGH-16), let go either way
      const v = g.seen.limitSigned;
      g.seen.limitSigned = null;
      if (v && g.seen.key && g.seen.proved && (budgetOf(v) != null || windowOf(v) != null)) settlePeg(g.seen.key, { budget: budgetOf(v), window: windowOf(v) });
    }
  };
  /* CardOwner.way: how the phone signs `m` ({ key, label, value }), with no side: 'lift' under a lift's yes; 'unasked'; 'putBack';
   * 'yes:i' for a yes it matches; null for none. `i` indexes this session's yeses, in order. */
  g.way = (m) => {
    const value = bytes(m.value);
    const key = String(m.key).toLowerCase();
    const r = Object.assign({}, m, { key });
    const asked = figuresOf(value);
    if (!g.seen.key || g.seen.key !== key) return null;
    const yeses = g.approvals.filter((x) => x.session === g.session && g.open).map((x) => x.a);
    if (m.label === 'set-limit' && g.seen.limits && yeses.some((a) => a.lift && matches(r, value, a))
        && (() => { const k = g.lifts.find((x) => x.card === key); return !k || holds(k, g.seen.limits); })()) return 'lift';
    if (unasked(r, value)) return 'unasked';
    if (m.label === 'set-limit' && g.seen.limits && rateHeld(key, value) && settingsKept(value, key) && g.lifts.some((x) => x.card === key && asked.day === x.from.day
        && (x.from.tap === undefined || asked.tap === x.from.tap) && Object.keys(asked).every((f) => x.from[f] === asked[f])
        && g.seen.limits.day === 0 && (x.from.tap === undefined || g.seen.limits.tap === 0))) return 'putBack';
    const n = yeses.findIndex((a) => !a.lift && matches(r, value, a));
    return n >= 0 ? 'yes:' + n : null;
  };
  /* CardOwner.loadSigns: a load is signed only for the card held, as it gave its key in this tap (red team 2026-11-22 M5); a wallet
   * call a suite makes with the card as its link has no session the phone carried, as for `allows` */
  g.loadAllows = (m) => {
    if (!g.open) { g.unwatched = (g.unwatched || 0) + 1; return true; }
    return !!g.seen.key && g.seen.key === String(m.key).toLowerCase();
  };
  // cardOwnerAllows: true where the phone signs `m` ({ key, label, nonce, value }, a label other than load)
  g.allows = (m) => {
    // a wallet call a suite makes with the card as its link has no session the phone carried: nothing to hold it to
    if (!g.open) { g.unwatched = (g.unwatched || 0) + 1; return true; }
    const value = bytes(m.value);
    const key = String(m.key).toLowerCase();
    const r = Object.assign({}, m, { key });
    let yes = false;
    dropSpent();
    const asked = figuresOf(value);
    const way = g.way(m);
    if (way === 'lift') {
      g.lifts = g.lifts.filter((x) => x.card !== key).concat([{ card: key, from: Object.assign({}, g.seen.limits) }]);
      yes = true;
    } else if (way === 'unasked') {
      // a card set up in this tap is kept as one that has taken an owner, or nothing is signed for it (the list full: CardOwner.keepSetUp)
      yes = !(m.label === 'set-limit' && g.seen.unowned) || keepSetUp(key);
    } else if (way === 'putBack') yes = true;
    else if (way && way.indexOf('yes:') === 0) {
      const open = g.approvals.map((x, j) => j).filter((j) => g.approvals[j].session === g.session && g.open);
      const i = open[Number(way.slice(4))];
      // a bitcoin card's figures the keeper set, pegged at the sats signed now
      if (m.label === 'set-limit' && g.approvals[i].a.numbers) keepPeg(key, g.approvals[i].a.numbers);
      // a rate the yes named, written: the rate agreed
      if (m.label === 'set-limit' && g.approvals[i].a.rate != null && rateOf(value) === g.approvals[i].a.rate) keepPeg(key, {}, g.approvals[i].a.rate);
      g.approvals.splice(i, 1);
      if (m.label === 'set-limit') g.lifts = g.lifts.filter((x) => x.card !== key);
      yes = true;
    } else if (g.seen.key === key && m.label === 'set-card') {
      // a kept move: used up only when the card takes the record (SET_CARD answered 9000, `saw`)
      const j = g.moves.findIndex((x) => x.keep && x.card === key && matches(r, value, x));
      if (j >= 0) { g.seen.moveSigned = key; yes = true; }
    }
    // what the card holds once it takes this (CardOwner.seen(after:)): its figures and its rate, which is never taken as agreed
    if (yes && m.label === 'set-limit' && g.seen.limits) g.seen.limits = Object.assign({}, g.seen.limits, asked);
    if (yes && m.label === 'set-limit' && rateOf(value) !== null) { g.seen.rate = rateOf(value); g.seen.rateSigned = true; }
    // a reset signed: only now may a RESET_CARD answered 9000 let the phone forget this card (CardOwner.dropsAtReset)
    // (a whole reset only, an empty value: a give-up with a value leaves the card set up, CRD-H1)
    if (yes && m.label === 'reset' && !m.value) g.seen.resetSigned = key;
    // and what the peg keeps once the card answers 9000 to it (`saw`, FOXY-HIGH-16)
    if (yes && m.label === 'set-card') g.seen.recordSigned = value;
    if (yes && m.label === 'set-limit') g.seen.limitSigned = value;
    g.trace.push({ step: 'sign', body: { key: m.key, label: m.label, nonce: m.nonce, value: m.value }, allowed: yes });
    if (!yes) {
      g.declined.push(m.label + ' ' + m.value);
      console.log('[gate] not signed: ' + m.label + ' ' + m.value + ' | the card said ' + JSON.stringify({ limits: g.seen.limits, granted: g.seen.granted, unit: g.seen.unit, mint: g.seen.mint && Buffer.from(g.seen.mint, 'hex').toString(), rate: g.seen.rate, agreed: agreedOf(key) })
        + ' | yeses ' + JSON.stringify(g.approvals.map((x) => [x.a.label, x.session, g.session])) + ' | moves ' + g.moves.length);
    }
    return yes;
  };
  /* cardOwnerNeedsProof (CardOwner.needsProof): whether a read that asks no proof should ask it, where nothing is kept for the card's unit,
   * mint, budget or switch and it has not proved its key in this tap (review of b32/ios-native, R2) */
  g.needsProof = (key) => {
    key = String(key || '').toLowerCase();
    if (g.seen.proved && g.seen.key === key) return false;
    const peg = pegOf(key);
    return !peg || peg.unit == null || peg.mint == null || peg.budget == null || peg.window == null;
  };
  g.agreedOf = agreedOf;
  g.seedsAgreed = seedsAgreed;
  g.keepSetUp = keepSetUp;
  return g;
}

function nativePhone(opts) {
  const o = opts || {};
  const R = NATIVE_RULES, SAYS = NATIVE_SAYS;
  const keychain = o.keychain || { words: o.words || '' };
  const phone = {
    keychain,
    rules: R,
    window: o.window || R.window,
    candidateMax: o.candidateMax || R.candidateCap,
    counters: new Map(),        // words -> Map(keysetId -> next): each seed's counter file
    reach: new Map(),           // words -> Map(slot -> end): how far typed words were read when adopted (foxy-reach.json)
    locks: new Map(),           // words -> next: each seed's foxy-p2pk.json
    lockServed: 0,              // the end of the furthest p2pkPubkeys range this app session
    // words -> the quote keys' next (foxy-p2pk.json's "quote", CounterStore.p2pkQuoteReserve, Build 33); absent: the lock keys'
    quotes: new Map(),
    quoteServed: 0,             // the same as lockServed, for the quote keys' own walks
    restoreSince: null,         // when typed words were adopted this app session (CounterStore.restoreStarted, B4-H13)
    cardSecrets: new Map(),     // card key -> [{ c, refundKey }], the newest last: the keychain's card secrets (CardSecrets.swift)
    aside: [],
    candidates: new Map(),      // id -> { words, served: Map(slot -> highest end) }
    served: new Map(),          // slot -> the highest end restoreSecrets served for the saved seed this app session
    imported: false,            // countersImport has run on this install
    asks: [],
    said: [],                   // what the phone answered, action by action: a test can look for a secret in it
    refusals: [],
    lowered: [],
    screen: null,               // the seed screen open or queued: { close }
    faceIdCancelledAt: null,
    now: () => Date.now(),
    /* The phone's own clock, in milliseconds: the real one unless a test sets `clockMs`. */
    clockMs: () => Date.now(),
    page: null,
    hooks: { enter: null, show: null, adopt: null, wipe: null, refuse: null, unlock: null, cardApprove: null },
    // the keeper's yes as the phone holds it, where a suite turns it on (`cardGate`); null signs as before
    gate: null,
    toSeed: null, generate: null, wordlist: null, derive: null, validate: null,
    /* seedMigrate's one-time window (SeedMigrationWindow.swift): open as on an
     * install that had page storage before this launch (o.migration false:
     * closed from the start). Closed by an answer about the words (migrated,
     * same, different), by seedStatus finding a seed, by seedCreate, and by an
     * adopt; never by an error. */
    migrationOpen: o.migration !== false,
  };
  const seeds = new Map();
  let made = 0, generated = 0;
  // stand-ins until attach: never NUT-13, and never needed to be
  const standIn = {
    toSeed: (words) => crypto.createHash('sha512').update('stand-in seed|' + words).digest(),
    derive: (seed, id, counter) => ({
      secret: crypto.createHmac('sha256', seed).update(id + '|' + counter + '|secret').digest(),
      blindingFactor: crypto.createHmac('sha256', seed).update(id + '|' + counter + '|r').digest(),
    }),
    generate: () => Array(11).fill('zoo').concat(['wrong' + (++generated)]).join(' '),
    validate: (x) => typeof x === 'string' && x.trim().split(/\s+/).length === 12,
  };
  const toSeed = (words) => (phone.toSeed || standIn.toSeed)(words);
  /* The seed is kept as the page that first derived it made it: a Uint8Array of that page's JavaScript context. A page launched
   * again on this phone (`page({ phone })`) has its own context, and its cashu-ts refuses a Uint8Array of another one ("seed must
   * be a 16 to 64 byte Uint8Array"), so a relaunched page could not get a secret. The seed is copied into the context of the page
   * the phone is attached to now (`realm`), as the phone hands every page the same bytes. */
  /* (only where the phone derives with that page's own cashu-ts: a suite that hands the phone another derive keeps what it gave) */
  const inRealm = (seed) => (phone.realm && phone.realm.CashuTS && phone.derive === phone.realm.CashuTS.deriveSecretAndBlindingFactor
    ? phone.realm.Uint8Array.from(seed) : seed);
  const derive = (seed, id, counter) => (phone.derive ? phone.derive(inRealm(seed), id, counter) : standIn.derive(seed, id, counter));
  const generate = () => (phone.generate || standIn.generate)();
  const validate = (x) => (phone.validate || standIn.validate)(x);
  const WORDS = new Set(['seedRead', 'seedWrite', 'seedDelete', 'seedSecrets']);
  const hex = (b) => Buffer.from(Array.from(b)).toString('hex');
  const goodId = (id) => typeof id === 'string' && /^(00[0-9a-f]{14}|01[0-9a-f]{64})$/i.test(id);
  const int = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
  const largest = (id) => R.largestNext[String(id).slice(0, 2)];
  const ok = (j) => [JSON.stringify(j), null];
  const no = (why) => [null, why];
  const words = () => keychain.words;
  // the seed held now, as native derives from it
  const seedNow = () => {
    const seedKey = (phone.toSeed ? 'real|' : 'stand-in|') + words();
    if (!seeds.has(seedKey)) seeds.set(seedKey, toSeed(words()));
    return Buffer.from(seeds.get(seedKey));
  };

  /* The counter file of the seed held now, and native's keying of it. */
  const book = (w) => {
    if (!phone.counters.has(w)) phone.counters.set(w, new Map());
    return phone.counters.get(w);
  };
  const keyIn = (b, id) => {
    const slot = counterSlot(id);
    for (const key of b.keys()) if (counterSlot(key) === slot) return key;
    return null;
  };
  const nextIn = (b, id) => { const key = keyIn(b, id); return key === null ? 0 : b.get(key); };
  /* Stored under the first id seen for its index; false when that would be a keyset past the cap. */
  const store = (b, id, n) => {
    const key = keyIn(b, id);
    if (key === null && b.size >= R.keysets) return false;
    b.set(key === null ? id.toLowerCase() : key, n);
    return true;
  };
  const snapshot = () => Object.fromEntries(book(words()));
  const unlock = (action, why) => !phone.hooks.unlock || phone.hooks.unlock(action, why) !== false;
  const closeWindow = () => { phone.migrationOpen = false; };
  /* A seed change: native closes any seed screen (verified false, cancelled) and
   * forgets what it served for the seed before. */
  const seedChanged = () => {
    phone.served.clear();
    if (phone.screen) phone.screen.close();
  };
  /* CounterStore.moveAside: both files, and the served window cleared. The lock
   * index goes with the counters because the seed it belonged to is going. */
  const moveAside = (w) => {
    const b = phone.counters.get(w);
    if (b && b.size) phone.aside.push({ words: w, counters: Object.fromEntries(b), locks: phone.locks.get(w) || 0 });
    phone.reach.delete(w);       // CounterStore.dropReach: the reach is the seed's that is going
    phone.counters.delete(w);
    phone.locks.delete(w);
    phone.quotes.delete(w);
    phone.lockServed = 0;
    phone.quoteServed = 0;
    phone.restoreSince = null;
  };

  phone.attach = (w) => {
    /* TEST MODEL ONLY. The model of a card of software 1.14 and before (tests/flashcard-card.js, the cards the tests use unless
     * they ask for 1.15 or on) keeps a clock that was once told by a signed time. The app no longer sends one (no key for it
     * exists), so the model reads this phone's clock itself at each SELECT, standing in for what the signed time did. */
    w.__foxyTestPhoneClockMs = () => phone.clockMs();
    // before the page wraps or replaces its libraries: the phone's own copy of each
    const B = w.FoxyBip39;
    phone.toSeed = B.mnemonicToSeedSync;
    phone.generate = () => B.generateMnemonic(B.wordlist, 128);
    phone.validate = (x) => B.validateMnemonic(x, B.wordlist);
    phone.derive = w.CashuTS.deriveSecretAndBlindingFactor;
    /* (and the context the seed is handed to it in: `inRealm`). A seed made where an earlier page ran (a page relaunched on the
     * same phone, tests/flashcard-kill.js) is a Uint8Array of a realm the new page's cashu-ts does not take as one, and the
     * relaunched page hung on its first derivation: `inRealm` copies it into this page's realm. */
    phone.realm = w;
  };
  phone.background = () => { phone.candidates.clear(); };
  /* CounterStore.restoreStarted / restoreLasts: typed words adopted, a restore the person started; for an hour a walk's find
   * may move the lock index far (B4-H13, the keeper 2026-12-02, 6b). Memory only, as the Swift. */
  phone.restoreStarted = () => { phone.restoreSince = phone.now(); };
  phone.restoring = () => {
    if (phone.restoreSince === null) return false;
    const gone = phone.now() - phone.restoreSince;
    return gone >= 0 && gone < 3600 * 1000;
  };
  phone.relaunch = () => {
    phone.candidates.clear();
    phone.served.clear();
    phone.lockServed = 0;
    phone.quoteServed = 0;
    phone.restoreSince = null;
    phone.page = null;
  };

  /* The lock keys of one seed, derived once and kept: node's ECDH is slow
   * enough that a 20,000-index walk twice over would be felt. The Swift derives
   * them afresh every time; caching here changes no answer. */
  const lockParents = new Map();
  const lockKeys = new Map();

  /* `use` 'quote': a mint quote's NUT-20 key, m/129373'/30'/0'/0'/{index} (P2PK.Use.quote, Build 33), from the same index. */
  function lockKeyAt(w, index, use) {
    const q = use === 'quote';
    const at = w + '|' + index + (q ? '|quote' : '');
    if (lockKeys.has(at)) return lockKeys.get(at);
    const seedKey = (phone.toSeed ? 'real|' : 'stand-in|') + w;
    if (!seeds.has(seedKey)) seeds.set(seedKey, toSeed(w));
    const parentKey = seedKey + (q ? '|quote' : '');
    if (!lockParents.has(parentKey)) lockParents.set(parentKey, p2pkParent(seeds.get(seedKey), q ? 30 : 10));
    const pair = p2pkAt(lockParents.get(parentKey), index);
    lockKeys.set(at, pair);
    return pair;
  }

  const lockPubs = (w, start, count, use) => {
    const out = [];
    for (let i = 0; i < count; i++) out.push(lockKeyAt(w, start + i, use).pub);
    return out;
  };
  /* NativeSeedBridge.p2pkUseCheck: absent or 'lock' a lock key, 'quote' a quote key, anything else refused. A phone
   * built before Build 33 (`phone.noQuoteUse`) reads no `use` and answers a lock key, saying nothing of it. */
  const useOf = (m) => {
    if (phone.noQuoteUse) return { use: 'lock', said: {} };
    if (m.use === undefined || m.use === null || m.use === 'lock') return { use: 'lock', said: {} };
    if (m.use === 'quote') return { use: 'quote', said: { use: 'quote' } };
    return null;
  };
  /* P2PK.largestNext: a normal BIP-32 index stops one below the hardened half,
   * which is the same 2^31 a 00 keyset's hardened counters stop at. */
  const lockCeiling = R.largestNext['00'];

  function secrets(w, m, start, count) {
    const key = (phone.toSeed ? 'real|' : 'stand-in|') + w;
    if (!seeds.has(key)) seeds.set(key, toSeed(w));
    const seed = seeds.get(key);
    const id = m.keysetId.toLowerCase();
    const s = [], r = [];
    for (let i = 0; i < count; i++) {
      const d = derive(seed, id, start + i);
      s.push(hex(d.secret));
      r.push(hex(d.blindingFactor));
    }
    // native echoes the id as sent; `shout` echoes it in uppercase, to see the page not mind
    return [JSON.stringify({ keysetId: phone.shout ? m.keysetId.toUpperCase() : m.keysetId, start, secrets: s, blindingFactors: r }), null];
  }
  // NativeSeedBridge.swift counterRangeCheck: an id native derives for, count 1..1000, every counter inside the version's
  const rangeOk = (m, least) => goodId(m.keysetId) && int(m.start, 0, Number.MAX_SAFE_INTEGER) &&
    int(m.count, least, R.batch) && m.start + m.count <= largest(m.keysetId);

  /* A seed screen: `value` a hook's answer, or a promise of one while the screen stays open. */
  function screen(value, done, closed) {
    if (!value || typeof value.then !== 'function') return done(value);
    return new Promise((res) => {
      let settled = false;
      const finish = (out) => { if (settled) return; settled = true; phone.screen = null; res(out); };
      phone.screen = { close: () => finish(closed()) };
      value.then((v) => finish(done(v)), () => finish(closed()));
    });
  }

  const RULES = {
    // NativeSeedBridge.swift handleSeedStatus: a seed found closes the migration window
    seedStatus() {
      if (words()) closeWindow();
      return ok({ exists: !!words() });
    },
    // NativeSeedBridge.swift createSeed: counters with no seed beside them go aside; the window closes
    seedCreate() {
      if (words()) return no(SAYS.exists);
      moveAside('');
      keychain.words = generate();
      phone.counters.delete(keychain.words);
      phone.locks.delete(keychain.words);
      closeWindow();
      seedChanged();
      return ok({ created: true });
    },
    /* NativeSeedBridge.swift handleSeedMigrate, SeedMigrationWindow.swift. With
     * the window closed it still compares with a saved seed (review M4); only
     * writing needs it open. An error never closes it. */
    seedMigrate(m) {
      if (!phone.migrationOpen && !words()) return no(SAYS.noMigration);
      // seedMigrateCheck: a string or an array of words, capitals folded, spaces collapsed
      const list = typeof m.words === 'string' ? m.words.split(/\s+/) : Array.isArray(m.words) ? m.words : null;
      const given = list && list.every((x) => typeof x === 'string') ? list.map((x) => x.trim().toLowerCase()).filter(Boolean).join(' ') : '';
      if (!given || !validate(given)) return no(SAYS.bad);
      if (!words()) {
        keychain.words = given;
        // native's one counter file stays: counters imported before now are these words'
        if (phone.counters.has('')) { phone.counters.set(given, phone.counters.get('')); phone.counters.delete(''); }
        closeWindow();
        return ok({ migrated: true });
      }
      if (!unlock('seedMigrate', 'read')) return no(SAYS.unreadable);
      closeWindow();
      return given === words() ? ok({ migrated: false, same: true }) : ok({ migrated: false, different: true });
    },
    // NativeSeedBridge.swift handleCountersImport, CounterStore importMax: no seed needed, once per install
    countersImport(m) {
      const c = m.counters;
      if (!c || typeof c !== 'object' || Array.isArray(c) || Object.entries(c).some(([k, v]) => !goodId(k) || !int(v, 0, Number.MAX_SAFE_INTEGER))) return no(SAYS.bad);
      if (phone.imported) return no(SAYS.imported);
      const b = book(words()), trial = new Map(b);
      for (const [k, v] of Object.entries(c)) {
        if (!store(trial, k, Math.max(nextIn(trial, k), Math.min(v, largest(k))))) return no(SAYS.keysets);
      }
      phone.counters.set(words(), trial);
      phone.imported = true;
      return ok({ counters: snapshot() });
    },
    // handleCounterReserve: a count of 0 is a peek, with no seed read and nothing moved
    counterReserve(m) {
      if (!goodId(m.keysetId) || !int(m.count, 0, R.batch)) return no(SAYS.bad);
      const b = book(words()), next = nextIn(b, m.keysetId);
      if (m.count === 0) return secrets(words(), m, next, 0);
      if (!words()) return no(SAYS.noSeed);
      if (!unlock('counterReserve', 'read')) return no(SAYS.unreadable);
      if (next + m.count > largest(m.keysetId)) return no(SAYS.outOfRange);
      if (!store(b, m.keysetId, next + m.count)) return no(SAYS.keysets);
      return secrets(words(), m, next, m.count);
    },
    // handleCounterReserveAt, CounterStore reserve(at:): below next is issued, more than 100 past it too far
    counterReserveAt(m) {
      if (!rangeOk(m, 1)) return no(SAYS.bad);
      const b = book(words()), next = nextIn(b, m.keysetId);
      if (m.start < next) return no(SAYS.issued);
      if (m.start > next + R.ahead) return no(SAYS.ahead);
      if (!words()) return no(SAYS.noSeed);
      if (!unlock('counterReserveAt', 'read')) return no(SAYS.unreadable);
      if (!store(b, m.keysetId, m.start + m.count)) return no(SAYS.keysets);
      return secrets(words(), m, m.start, m.count);
    },
    /* handleCounterAdvance, CounterStore advance: never down; up to 100 past
     * next, or to the highest end restoreSecrets served this session, and never
     * past the version's largest next. No seed read. */
    counterAdvance(m) {
      if (!goodId(m.keysetId) || !int(m.next, 0, Number.MAX_SAFE_INTEGER)) return no(SAYS.bad);
      const b = book(words()), now = nextIn(b, m.keysetId);
      if (m.next < now) phone.lowered.push({ keysetId: m.keysetId.toLowerCase(), asked: m.next, was: now });
      if (m.next > now) {
        if (m.next > largest(m.keysetId)) return no(SAYS.outOfRange);
        if (m.next > Math.max(now + R.ahead, phone.served.get(counterSlot(m.keysetId)) || 0)) return no(SAYS.ahead);
        if (!store(b, m.keysetId, m.next)) return no(SAYS.keysets);
      }
      return ok({ keysetId: m.keysetId, next: Math.max(now, m.next) });
    },
    // handleCounterSnapshot: no seed read
    counterSnapshot() {
      return ok({ counters: snapshot(), reach: Object.fromEntries(phone.reach.get(words()) || new Map()) });
    },
    /* handleRestoreSecrets, RestoreWindow: the saved seed up to next + 1000 (and
     * what it served raises how far counterAdvance may go); a candidate from 0,
     * 1000 past what it was served, 20,000 a keyset. */
    restoreSecrets(m) {
      if (!rangeOk(m, 1)) return no(SAYS.bad);
      const slot = counterSlot(m.keysetId);
      if (m.candidate != null) {
        if (typeof m.candidate !== 'string' || !m.candidate) return no(SAYS.bad);
        const cand = phone.candidates.get(m.candidate);
        if (!cand) return no(SAYS.unknown);
        const served = cand.served.get(slot) || 0;
        if (m.start > served + phone.window || m.start + m.count > phone.candidateMax) return no(SAYS.window);
        cand.served.set(slot, Math.max(served, m.start + m.count));
        return secrets(cand.words, m, m.start, m.count);
      }
      // as far as the counter, or as far as typed words were read when adopted (CounterStore.reach)
      const reach = (phone.reach.get(words()) || new Map()).get(slot) || 0;
      if (m.start + m.count > Math.max(nextIn(book(words()), m.keysetId), reach) + phone.window) return no(SAYS.window);
      if (!words()) return no(SAYS.noSeed);
      if (!unlock('restoreSecrets', 'read')) return no(SAYS.unreadable);
      phone.served.set(slot, Math.max(phone.served.get(slot) || 0, m.start + m.count));
      return secrets(words(), m, m.start, m.count);
    },
    /* handleP2PKReserve, SeedActions.p2pkReserve: `next ..< next + count`,
     * written first, public halves only. A count of 0 is a peek, with no seed
     * read and nothing moved. The seed is read before the range is checked, as
     * the Swift does. */
    p2pkReserve(m) {
      const u = useOf(m);
      if (!u) return no(SAYS.bad);
      if (!int(m.count, 0, R.lockBatch)) return no(SAYS.bad);
      /* A quote key's own index (CounterStore.p2pkQuoteReserve): no pace, no 20,000, up to the last normal child; where none
       * is written yet, the lock keys' next */
      if (u.use === 'quote') {
        const qn = phone.quotes.has(words()) ? phone.quotes.get(words()) : (phone.locks.get(words()) || 0);
        if (m.count === 0) return ok(Object.assign({ start: qn, next: qn, pubkeys: [] }, u.said));
        if (!words()) return no(SAYS.noSeed);
        if (!unlock('p2pkReserve', 'read')) return no(SAYS.unreadable);
        if (qn + m.count > lockCeiling) return no('past the last quote key');
        phone.quotes.set(words(), qn + m.count);
        return ok(Object.assign({ start: qn, next: qn + m.count, pubkeys: lockPubs(words(), qn, m.count, u.use) }, u.said));
      }
      const next = phone.locks.get(words()) || 0;
      if (m.count === 0) return ok(Object.assign({ start: next, next: next, pubkeys: [] }, u.said));
      if (!words()) return no(SAYS.noSeed);
      if (!unlock('p2pkReserve', 'read')) return no(SAYS.unreadable);
      if (next + m.count > lockCeiling) return no(SAYS.outOfRange);
      phone.locks.set(words(), next + m.count);
      return ok(Object.assign({ start: next, next: next + m.count, pubkeys: lockPubs(words(), next, m.count, u.use) }, u.said));
    },
    /* handleP2PKPubkeys, SeedActions.p2pkPubkeys: public halves for exactly that
     * range, moving nothing, and the range noted so p2pkKey will answer inside
     * it. This is the walk a restore does to find which index a token in hand is
     * locked to. */
    p2pkPubkeys(m) {
      const u = useOf(m);
      if (!u) return no(SAYS.bad);
      // (a quote walk to the last normal child, NativeSeedBridge.p2pkQuotePubkeysCheck; a lock walk to 20,000)
      if (!int(m.start, 0, Number.MAX_SAFE_INTEGER) || !int(m.count, 1, R.lockScan) ||
          m.start + m.count > (u.use === 'quote' ? lockCeiling : R.lockCap)) return no(SAYS.bad);
      if (!words()) return no(SAYS.noSeed);
      if (!unlock('p2pkPubkeys', 'read')) return no(SAYS.unreadable);
      const keys = lockPubs(words(), m.start, m.count, u.use);
      phone.pubkeysAsked = (phone.pubkeysAsked || 0) + 1;
      if (u.use === 'quote') {
        phone.quoteServed = Math.max(phone.quoteServed, m.start + m.count);
        const qn = phone.quotes.has(words()) ? phone.quotes.get(words()) : (phone.locks.get(words()) || 0);
        return ok(Object.assign({ start: m.start, next: qn, pubkeys: keys }, u.said));
      }
      phone.lockServed = Math.max(phone.lockServed, m.start + m.count);
      return ok(Object.assign({ start: m.start, next: phone.locks.get(words()) || 0, pubkeys: keys }, u.said));
    },
    /* handleP2PKKey, SeedActions.p2pkKey: one index's private half, inside 1000
     * of the last index reserved or inside a range this session's walk served.
     * The window is checked before the seed is read, as the Swift does. */
    p2pkKey(m) {
      const u = useOf(m);
      if (!u) return no(SAYS.bad);
      if (!int(m.index, 0, lockCeiling - 1)) return no(SAYS.bad);
      /* A quote key: its own index's window and its own walks' (SeedActions.p2pkKey with use quote); a walk's find moves the
       * quote index past it, by at most P2PK.quoteConfirmMost (CounterStore.p2pkQuoteConfirm, review L5) */
      if (u.use === 'quote') {
        const qn = phone.quotes.has(words()) ? phone.quotes.get(words()) : (phone.locks.get(words()) || 0);
        if (!(m.index < phone.quoteServed || m.index < qn + R.window)) return no(SAYS.lockWindow);
        if (!words()) return no(SAYS.noSeed);
        if (!unlock('p2pkKey', 'read')) return no(SAYS.unreadable);
        const qp = lockKeyAt(words(), m.index, 'quote');
        if (m.index >= qn && m.index < phone.quoteServed && (phone.restoring() || m.index + 1 - qn <= 100000)) phone.quotes.set(words(), m.index + 1);
        return ok(Object.assign({ index: m.index, privkey: qp.priv, pubkey: qp.pub }, u.said));
      }
      const next = phone.locks.get(words()) || 0;
      if (!(m.index < phone.lockServed || m.index < next + R.window)) return no(SAYS.lockWindow);
      if (!words()) return no(SAYS.noSeed);
      if (!unlock('p2pkKey', 'read')) return no(SAYS.unreadable);
      const pair = lockKeyAt(words(), m.index, u.use);
      /* CounterStore.p2pkConfirm: a key a walk found moves the lock index past it (STR-H5), however far only during a
       * restore the person started, otherwise by at most a reservation's 64 (B4-H13; the pace is not modelled here) */
      if (m.index >= next && m.index < phone.lockServed && m.index < R.lockCap - R.lockBatch
          && (phone.restoring() || m.index + 1 - next <= R.lockBatch)) phone.locks.set(words(), m.index + 1);
      return ok(Object.assign({ index: m.index, privkey: pair.priv, pubkey: pair.pub }, u.said));
    },
    /* handleCashuIdPublic, SeedActions.cashuIdPublic: the ID key's public half
     * (33 bytes), the delivery key's x-only one (32), and the ID key's signature
     * binding the two (no auxiliary randomness, so the same every time). */
    cashuIdPublic(m) {
      const ix = cidIx(m);
      if (ix === null) return no(SAYS.bad);
      if (!words()) return no(SAYS.noSeed);
      if (!unlock('cashuIdPublic', 'read')) return no(SAYS.unreadable);
      const k = cashuIdKeys(seedNow(), ix);
      return ok({ id: k.id, nostr: k.nostr, sig: k.sig, recovery: k.recovery });
    },
    /* handleCashuIdSign, SeedActions.cashuIdSign: every piece a P2PK secret (not
     * SIG_ALL) with its E a point, before the seed is read; then each lock key must
     * be this ID blinded by that piece's E (NUT-28 slot 0), or nothing is signed.
     * Never the key itself. */
    cashuIdSign(m) {
      const lockOf = (sec) => {
        try {
          if (typeof sec !== 'string' || sec.length > 1024) return null;
          const j = JSON.parse(sec);
          if (!Array.isArray(j) || j.length !== 2 || j[0] !== 'P2PK' || !j[1] || typeof j[1].data !== 'string'
              || !/^0[23][0-9a-fA-F]{64}$/.test(j[1].data)) return null;
          if ((j[1].tags || []).some((t) => Array.isArray(t) && String(t[0]).toLowerCase() === 'sigflag' && String(t[1]).toUpperCase() === 'SIG_ALL')) return null;
          return j[1].data.toLowerCase();
        } catch (x) { return null; }
      };
      const pieces = Array.isArray(m.pieces) ? m.pieces : null;
      if (!pieces || !pieces.length || pieces.length > 100
          || !pieces.every((p) => p && typeof p === 'object' && lockOf(p.secret) !== null
            && typeof p.e === 'string' && /^0[23][0-9a-fA-F]{64}$/.test(p.e)) || cidIx(m) === null) return no(SAYS.bad);
      if (!words()) return no(SAYS.noSeed);
      if (!unlock('cashuIdSign', 'read')) return no(SAYS.unreadable);
      const d = cashuIdKeys(seedNow(), cidIx(m)).d;
      phone.cashuIdSignedAt = (phone.cashuIdSignedAt || []).concat([cidIx(m)]);
      const keys = [];
      for (const p of pieces) {
        let t = null;
        try { t = cashuIdOneTime(d, p.e.toLowerCase(), lockOf(p.secret)); } catch (x) { return no('That is not a payment to this Ecash ID.'); }
        if (!t) return no('That ecash is not locked to this Ecash ID.');
        keys.push(t.k);
      }
      phone.cashuIdSigned = (phone.cashuIdSigned || 0) + pieces.length;
      return ok({ sigs: pieces.map((p, i) => schnorrSign(keys[i], crypto.createHash('sha256').update(p.secret, 'utf8').digest())) });
    },
    /* handleCashuIdSignUnblinded, SeedActions.cashuIdSignUnblinded: the ID key's own
     * signature (TAKE IT ANYWAY), over 1 to 100 P2PK secrets (not SIG_ALL) whose
     * `data` is the ID itself, either parity; anything else signs nothing. */
    cashuIdSignUnblinded(m) {
      const lockOf = (sec) => {
        try {
          if (typeof sec !== 'string' || sec.length > 1024) return null;
          const j = JSON.parse(sec);
          if (!Array.isArray(j) || j.length !== 2 || j[0] !== 'P2PK' || !j[1] || typeof j[1].data !== 'string'
              || !/^0[23][0-9a-fA-F]{64}$/.test(j[1].data)) return null;
          if ((j[1].tags || []).some((t) => Array.isArray(t) && String(t[0]).toLowerCase() === 'sigflag' && String(t[1]).toUpperCase() === 'SIG_ALL')) return null;
          return j[1].data.toLowerCase();
        } catch (x) { return null; }
      };
      const secrets = Array.isArray(m.secrets) ? m.secrets : null;
      if (!secrets || !secrets.length || secrets.length > 100 || !secrets.every((t) => lockOf(t) !== null) || cidIx(m) === null) return no(SAYS.bad);
      if (!words()) return no(SAYS.noSeed);
      if (!unlock('cashuIdSignUnblinded', 'read')) return no(SAYS.unreadable);
      const k = cashuIdKeys(seedNow(), cidIx(m));
      if (!secrets.every((t) => lockOf(t).slice(2) === k.id.slice(2))) return no('That ecash is not locked to this Ecash ID.');
      phone.cashuIdSignedBare = (phone.cashuIdSignedBare || 0) + secrets.length;
      return ok({ sigs: secrets.map((t) => schnorrSign(k.d, crypto.createHash('sha256').update(t, 'utf8').digest())) });
    },
    /* handleCashuIdTag, SeedActions.cashuIdTag: the payer's name, proved. */
    cashuIdTag(m) {
      const pt = /^0[23][0-9a-fA-F]{64}$/;
      if (typeof m.peer !== 'string' || !pt.test(m.peer) || typeof m.e !== 'string' || !pt.test(m.e) || cidIx(m) === null) return no(SAYS.bad);
      if (!words()) return no(SAYS.noSeed);
      if (!unlock('cashuIdTag', 'read')) return no(SAYS.unreadable);
      try { return ok({ tag: cashuIdTag(cashuIdKeys(seedNow(), cidIx(m)).d, m.peer.toLowerCase(), m.e.toLowerCase()) }); }
      catch (x) { return no('That is not a payment to this Ecash ID.'); }
    },
    /* handleCashuIdEphemeral, SeedActions.cashuIdEphemeral: a payment's base. */
    cashuIdEphemeral(m) {
      if (typeof m.to !== 'string' || !/^0[23][0-9a-fA-F]{64}$/.test(m.to)
          || !int(m.index, 0, 4294967295) || !int(m.locktime, 0, Number.MAX_SAFE_INTEGER)) return no(SAYS.bad);
      if (!words()) return no(SAYS.noSeed);
      if (!unlock('cashuIdEphemeral', 'read')) return no(SAYS.unreadable);
      return ok({ base: cashuIdPayBase(cashuIdKeys(seedNow()).pay, m.to.toLowerCase(), m.index, m.locktime) });
    },
    /* handleCardOwnerKey, SeedActions.cardOwnerKey: the owner PUBLIC key for a
     * card, 04 || X || Y. The private half is HMAC-SHA256 keyed with the seed over
     * "CashuCard/owner", a zero byte and the card's key (33 bytes), taken mod the
     * order of P-256, and it never leaves here: the key is checked before the seed
     * is read, no counter moves and no window applies. */
    cardOwnerKey(m) {
      const key = typeof m.key === 'string' ? m.key.toLowerCase() : '';
      if (!/^0[23][0-9a-f]{64}$/.test(key)) return no(SAYS.bad);
      if (!words()) return no(SAYS.noSeed);
      if (!unlock('cardOwnerKey', 'read')) return no(SAYS.unreadable);
      const pub = p256Public(cardOwnerScalar(seedNow(), key));
      // noted for the card before the page hears it: a claim is this phone's only where it gives the card this key (B3-H7)
      if (phone.gate && typeof phone.gate.ownerKey === 'function') phone.gate.ownerKey(key, pub);
      return ok({ pub });
    },
    /* handleCardOwnerSign, SeedActions.cardOwnerSign: a signature (ECDSA, SHA-256,
     * DER) over "CashuCard/" + label || nonce (16) || value, for one of six fixed
     * labels and the shape each takes. Every check comes before the seed is read.
     * Nothing else is signed: not "lock", not "time". */
    cardOwnerSign(m) {
      const key = typeof m.key === 'string' ? m.key.toLowerCase() : '';
      if (!/^0[23][0-9a-f]{64}$/.test(key)) return no(SAYS.bad);
      if (typeof m.label !== 'string' || !CARD_LABELS.includes(m.label)) return no(SAYS.bad);
      if (typeof m.nonce !== 'string' || !/^[0-9a-f]{32}$/i.test(m.nonce)) return no(SAYS.bad);
      if (typeof m.value !== 'string' || !/^([0-9a-f]{2})*$/i.test(m.value)) return no(SAYS.bad);
      const value = Buffer.from(m.value, 'hex');
      // a card's design, as a card of software 1.10 and on reads it after its mint: three bytes, each a capital letter or a digit, or all three zero for none
      const design = (d) => d.length === 3 && (d.every((b) => b === 0) || d.every((b) => (b >= 0x41 && b <= 0x5a) || (b >= 0x30 && b <= 0x39)));
      const shaped = {
        'change-pin': value.length >= 4 && value.length <= 8 && value.every((b) => b >= 0x30 && b <= 0x39),
        // (Cashu Card 2.3: the three figures, then the rollover budget 1 to 30, then the rate, then the no-PIN window's switch 00 or 01)
        'set-limit': [4, 8, 12, 13, 17, 18].includes(value.length) && (value.length < 13 || (value[12] >= 1 && value[12] <= 30))
          && (value.length !== 18 || value[17] <= 1),
        /* the new owner's key, and after it nothing or the Bitcoin block header (80) that anchors the card's clock, and after those
         * the check of the owner's c (16) where it is given (CardOwner.Label.setOwner) */
        'set-owner': [65, 145, 81, 161].includes(value.length) && value[0] === 4,
        // the 65 bytes from 34 the card does not read start 04, or are all zeros; the mint is 1 to 77 bytes; and after it
        // there is nothing, or the card's design (CardOwner.Label.setCard)
        'set-card': value.length >= 101 && value.length <= 180 && value[99] >= 1 && value[99] <= 77
          && (value.length === 100 + value[99] || design(value.subarray(100 + value[99])))
          && (value[34] === 4 || value.subarray(34, 99).every((b) => b === 0)),
        'load': value.length === 0,
        // RESET (card software 1.17): the proof is over the label and a nonce alone; and its let-go (1.22): over the number of one opening, 0 to 7
        'reset': value.length === 0 || (value.length === 1 && value[0] <= 7) || value.length === 80,
        // REFRESH: a block header, or the header and 01 (the owner's back form)
        'refresh': value.length === 80 || (value.length === 81 && value[80] === 1),
      }[m.label];
      if (!shaped) return no(SAYS.bad);
      // a record's refund key, only where it is this phone's own: derived again at the lock-key index the page names
      // (the keeper's yes, where the suite holds the phone to it: NativeSeedBridge.swift `cardOwnerAllows`)
      if (phone.gate && m.label !== 'load' && !phone.gate.allows(m)) return no('Nothing was changed on the card.');
      if (phone.gate && m.label === 'load' && !phone.gate.loadAllows(m)) return no('Nothing was changed on the card.');
      if (m.label === 'set-card' && !(Number.isInteger(m.refundIndex) && m.refundIndex >= 0)) return no('Nothing was changed on the card.');
      if (!words()) return no(SAYS.noSeed);
      if (!unlock('cardOwnerSign', 'read')) return no(SAYS.unreadable);
      if (m.label === 'set-card' && lockPubs(words(), m.refundIndex, 1)[0] !== value.subarray(1, 34).toString('hex')) return no('Nothing was changed on the card.');
      const message = Buffer.concat([Buffer.from('CashuCard/' + m.label, 'ascii'), Buffer.from(m.nonce, 'hex'), value]);
      return ok({ sig: p256Sign(cardOwnerScalar(seedNow(), key), message) });
    },
    /* handleCardOwnerC, SeedActions.cardOwnerC (CardOwnerC.swift): the card's c from the words. With the card's PIN key and the card
     * key's BIP-340 signature over it (checked first): s = HMAC-SHA256(seed, "CashuCard/c" || 00 || P) sealed to that key, and the
     * check; with a c, the n from 1 that c = SHA-256("CashuCard/c" || s || n) is, 0 for none. s is never answered. Only for the card
     * held in this tap, where the suite holds the phone to its session (`gate`). */
    cardOwnerC(m) {
      const key = typeof m.key === 'string' ? m.key.toLowerCase() : '';
      if (!/^0[23][0-9a-f]{64}$/.test(key)) return no(SAYS.bad);
      if (m.n !== undefined) {
        if (!(Number.isInteger(m.n) && m.n >= 1 && m.n <= 256) || m.c !== undefined || m.pinKey !== undefined) return no(SAYS.bad);
        if (!words()) return no(SAYS.noSeed);
        if (!unlock('cardOwnerC', 'read')) return no(SAYS.unreadable);
        return ok({ c: cardOwnerCOf(cardOwnerS(seedNow(), key), m.n) });
      }
      const hasC = typeof m.c === 'string';
      if (hasC ? (!/^[0-9a-f]{64}$/.test(m.c) || m.pinKey !== undefined || m.pinSig !== undefined)
        : !(typeof m.pinKey === 'string' && /^0[23][0-9a-f]{64}$/.test(m.pinKey) && typeof m.pinSig === 'string' && /^[0-9a-f]{128}$/.test(m.pinSig)
            && schnorrVerify(key, sha(Buffer.from('CashuCard/pinkey'), Buffer.from(m.pinKey, 'hex')), m.pinSig))) return no(SAYS.bad);
      if (phone.gate && phone.gate.open && phone.gate.seen.key !== key) return no(SAYS.bad);
      if (!words()) return no(SAYS.noSeed);
      if (!unlock('cardOwnerC', 'read')) return no(SAYS.unreadable);
      const s = cardOwnerS(seedNow(), key);
      phone.cardOwnerCAsked = (phone.cardOwnerCAsked || 0) + 1;
      if (hasC) {
        for (let n = 1; n <= 256; n++) if (cardOwnerCOf(s, n) === m.c) return ok({ n });
        return ok({ n: 0 });
      }
      return ok({ envelope: cardOwnerEnvelope(s, m.pinKey), check: sha(Buffer.from('CashuCard/c'), s).subarray(0, 16).toString('hex') });
    },
    /* handleCardSecretKeep, CardSecrets.keep: a card's secret c kept under the card's key, beside any kept for it before, the newest
     * last (the same c is moved last, never kept twice), at most 64; with the refund key its record named, or '' for none. No seed is
     * read. handleCardSecretRead, CardSecrets.read: that list, [] for none. */
    cardSecretKeep(m) {
      const key = typeof m.key === 'string' && /^0[23][0-9a-f]{64}$/.test(m.key) ? m.key : '';
      const c = typeof m.c === 'string' && /^[0-9a-f]{64}$/.test(m.c) && !/^0+$/.test(m.c) ? m.c : '';
      const r = m.refundKey === '' ? '' : (typeof m.refundKey === 'string' && /^0[23][0-9a-f]{64}$/.test(m.refundKey) ? m.refundKey : null);
      if (!key || !c || r === null) return no(SAYS.bad);
      const had = phone.cardSecrets.get(key) || [];
      const last = had[had.length - 1];
      if (last && last.c === c && last.refundKey === r) return ok({ kept: true });
      const list = had.filter((x) => x.c !== c).concat([{ c, refundKey: r }]);
      if (list.length > 64) return no('too many secrets kept for that card');
      phone.cardSecrets.set(key, list);
      return ok({ kept: true });
    },
    cardSecretRead(m) {
      const key = typeof m.key === 'string' && /^0[23][0-9a-f]{64}$/.test(m.key) ? m.key : '';
      if (!key) return no(SAYS.bad);
      return ok({ secrets: (phone.cardSecrets.get(key) || []).map((x) => ({ c: x.c, refundKey: x.refundKey })) });
    },
    /* handleCardOwnerApprove: the keeper's yes before an owner's command, in the phone's own alert. Yes unless a test's hook
     * says no (`phone.hooks.cardApprove`); which yes a signature needs is the Swift's to hold (CardOwner.matches, FoxyTests). */
    cardOwnerApprove(m) {
      if (typeof m.label !== 'string' || !CARD_LABELS.includes(m.label) || m.label === 'load') return no(SAYS.bad);
      // a yes to a reset: the whole reset (no value) or one opening's let-go (one byte), never 80 bytes (CardOwner.approval, red team H4)
      if (m.label === 'reset' && typeof m.value === 'string' && m.value.length > 2) return no(SAYS.bad);
      // no limit (`off`) only for figures the yes sets, each once (CardOwner.approval)
      if (m.off !== undefined && !(Array.isArray(m.off) && m.label === 'set-limit' && Array.isArray(m.figures)
          && m.off.every((f, i) => m.figures.includes(f) && m.off.indexOf(f) === i))) return no(SAYS.bad);
      // a rate named is a whole number of sats per dollar a card holds, never on the lift alone; with no figures, the rate alone
      if (m.label === 'set-limit' && m.rate !== undefined) {
        if (!(typeof m.rate === 'number' && Number.isInteger(m.rate) && m.rate >= RATE_LOWEST && m.rate <= RATE_HIGHEST)) return no(SAYS.bad);
        if (!Array.isArray(m.figures) && (m.lift !== undefined || m.off !== undefined || m.numbers !== undefined || m.unit !== undefined)) return no(SAYS.bad);
      }
      /* a yes that sets figures carries each one's number, a whole number a card holds and 0 exactly where it is in `off`, and nothing
       * else, and what they are counted in (CardOwner.approval) */
      if (m.label === 'set-limit' && Array.isArray(m.figures)) {
        const n = m.numbers;
        const good = !!n && typeof n === 'object' && !Array.isArray(n) && Object.keys(n).length === m.figures.length
          && m.figures.every((f) => typeof n[f] === 'number' && Number.isInteger(n[f]) && n[f] >= 0 && n[f] <= 4294967295
            && (n[f] === 0) === (m.off || []).includes(f))
          && (m.unit === 'usd' || m.unit === 'sat');
        if (!good) return no(SAYS.bad);
      }
      phone.cardApprovals = (phone.cardApprovals || []).concat([m]);
      const yes = phone.hooks.cardApprove ? phone.hooks.cardApprove(m) : true;
      if (yes && phone.gate) phone.gate.approve(m);
      return yes ? ok({ approved: true }) : no('Nothing was changed on the card.');
    },
    // handleSeedShow, SeedScreens: one screen at a time, and none within 10 s of a cancelled Face ID
    seedShow(m) {
      if (phone.screen) return no(SAYS.screenOpen);
      if (phone.faceIdCancelledAt != null && phone.now() - phone.faceIdCancelledAt < R.showAfterCancelMs) return no(SAYS.again);
      if (!words()) return no(SAYS.noSeed);
      if (!unlock('seedShow', 'read')) { phone.faceIdCancelledAt = phone.now(); return no(SAYS.unreadable); }
      const shown = phone.hooks.show ? phone.hooks.show({ verify: !!m.verify }) : !!m.verify;
      return screen(shown, (v) => ok({ verified: !!v }), () => ok({ verified: false }));
    },
    /* handleSeedEnter: one screen at a time, at most two candidates. Words Foxy
     * itself copied are refused on the screen (review M8), which needs nothing
     * from the page: here that is hooks.enter returning null. */
    seedEnter() {
      if (phone.screen) return no(SAYS.screenOpen);
      if (phone.candidates.size >= R.candidates) return no(SAYS.full);
      const typed = phone.hooks.enter ? phone.hooks.enter() : null;
      return screen(typed, (t) => {
        if (!t || !validate(t)) return no(SAYS.cancelled);
        if (phone.candidates.size >= R.candidates) return no(SAYS.full);
        const id = 'candidate-' + (++made);
        phone.candidates.set(id, { words: t, served: new Map() });
        return ok({ candidate: id });
      }, () => no(SAYS.cancelled));
    },
    /* handleSeedAdopt: same, or the Replace alert and then Face ID or the
     * passcode. Adopted or same, each counter is raised to at least 1000 short of
     * what the candidate was served (review M2), and the candidate is kept until the page
     * forgets it (M6); the other candidates go with the seed write. */
    seedAdopt(m) {
      if (typeof m.candidate !== 'string' || !m.candidate) return no(SAYS.bad);
      const cand = phone.candidates.get(m.candidate);
      if (!cand) return no(SAYS.unknown);
      /* The page's counters, when it sends them (`counters`, its proved finds): each raised to at most what the words
       * were served for its slot, and no slot it does not name (RestoreWindow.adoptedCounters, review R6). */
      const given = m.counters && typeof m.counters === 'object' ? m.counters : null;
      if (given && Object.entries(given).some(([id, n]) => !/^(00[0-9a-f]{14}|01[0-9a-f]{64})$/i.test(id) || !Number.isSafeInteger(n) || n < 0)) return no(SAYS.bad);
      const raise = () => {
        const b = book(words());
        // CounterStore.raiseReach: only how far the page's walks proved each keyset (m.reach), no further than served (review X1)
        const r = phone.reach.get(words()) || new Map();
        const proved = m.reach && typeof m.reach === 'object' ? m.reach : {};
        for (const [id, n] of Object.entries(proved)) {
          const slot = counterSlot(id), end = cand.served.get(slot) || 0;
          const to = Math.min(Number(n) || 0, end);
          if (to > 0) r.set(slot, Math.max(r.get(slot) || 0, to));
        }
        phone.reach.set(words(), r);
        if (given) {
          for (const [id, n] of Object.entries(given)) {
            const end = cand.served.get(counterSlot(id)) || 0;
            const to = Math.min(n, end);
            if (to > nextIn(b, id)) store(b, id, to);
          }
          return;
        }
        for (const [slot, end] of cand.served) {
          // served is kept by slot; the counter file by the first id stored for it
          const id = cand.ids && cand.ids.get(slot);
          // RestoreWindow.adoptedCounters: 1000 short of what was served, the end of
          // the scan's last batch with a signature, inside every restore's reach
          const to = Math.max(0, end - phone.window);
          if (id && to > nextIn(b, id)) store(b, id, to);
        }
      };
      if (words() && !unlock('seedAdopt', 'read')) return no(SAYS.unreadable);
      if (cand.words === words()) {
        raise();
        closeWindow();
        // only a candidate's first adoption starts a restore (SeedCandidates.firstAdoption, review b30/security L1)
        if (!cand.adopted) { cand.adopted = true; phone.restoreStarted(); }
        return ok({ adopted: false, same: true });
      }
      if (phone.hooks.adopt && !phone.hooks.adopt(cand.words)) return no(SAYS.unchanged);
      if (words() && !unlock('seedAdopt', 'replace')) return no(SAYS.unchanged);
      moveAside(words());
      keychain.words = cand.words;
      phone.counters.delete(cand.words);
      phone.reach.delete(cand.words);
      phone.locks.delete(cand.words);
      for (const id of [...phone.candidates.keys()]) if (id !== m.candidate) phone.candidates.delete(id);
      closeWindow();
      seedChanged();
      // a refusal after the keychain write (SeedActions.adopt's "the seed was replaced, but …"): the words are saved
      if (phone.hooks.adoptAfterWrite) {
        const why = phone.hooks.adoptAfterWrite(cand.words);
        // a string is the refusal; anything else (a promise that never settles) is no answer: the page killed meanwhile
        if (why) return typeof why === 'string' ? no(why) : why;
      }
      raise();
      if (!cand.adopted) { cand.adopted = true; phone.restoreStarted(); }
      return ok({ adopted: true });
    },
    // handleSeedCandidateForget: known or not
    seedCandidateForget(m) {
      if (typeof m.candidate !== 'string' || !m.candidate) return no(SAYS.bad);
      phone.candidates.delete(m.candidate);
      return ok({ forgotten: true });
    },
    // handleSeedWipe: the Delete alert, then the seed, every candidate and the counters go, and a new seed is made
    seedWipe() {
      if (phone.hooks.wipe && !phone.hooks.wipe()) return no(SAYS.notErased);
      moveAside(words());
      phone.candidates.clear();
      keychain.words = generate();
      phone.counters.delete(keychain.words);
      phone.locks.delete(keychain.words);
      closeWindow();
      seedChanged();
      return ok({ wiped: true, created: true });
    },
  };

  phone.answer = function (w, m) {
    if (!RULES[m.action] && !WORDS.has(m.action)) return null;
    // a page loaded again: native drops the candidates (SeedVault.forgetNativeSeed on a reload)
    if (w && phone.page !== w) { if (phone.page) phone.candidates.clear(); phone.page = w; }
    phone.asks.push(Object.assign({}, m));
    const said = (got) => { if (got[1]) phone.refusals.push({ action: m.action, error: got[1] }); else phone.said.push({ action: m.action, text: got[0] }); return got; };
    if (WORDS.has(m.action)) return said(no('Unknown action: ' + m.action));
    const refusal = phone.hooks.refuse && phone.hooks.refuse(m);
    if (refusal) return said(no(refusal));
    // a candidate's served ranges are kept by slot; remember an id for each, to raise the counter file by
    if (m.action === 'restoreSecrets' && m.candidate && goodId(m.keysetId) && phone.candidates.has(m.candidate)) {
      const cand = phone.candidates.get(m.candidate);
      cand.ids = cand.ids || new Map();
      if (!cand.ids.has(counterSlot(m.keysetId))) cand.ids.set(counterSlot(m.keysetId), m.keysetId.toLowerCase());
    }
    const got = RULES[m.action](m);
    return got && typeof got.then === 'function' ? got.then(said) : said(got);
  };
  /* The counters of the seed the phone holds now, { keysetId: next }. */
  phone.countersNow = () => Object.fromEntries(phone.counters.get(keychain.words) || new Map());
  /* One keyset's next counter, by any id with its index. */
  phone.nextOf = (id) => nextIn(phone.counters.get(keychain.words) || new Map(), id);
  return phone;
}

/* A person opening the menu sees only its headings (the keeper, 2026-11-15): this taps the heading named `label` open, if it is shut, and waits
   for the screen to draw. It returns the heading's row. A section already open is left as it is. */
async function openMenuSection(A, label, ms) {
  const head = () => A.renderVals().menuItems.find((m) => m.section && m.label === label);
  let h = head();
  if (!h) throw new Error('no menu heading ' + label + ' among ' + A.renderVals().menuItems.map((m) => m.label).join(', '));
  if (h.chevRot === 'rotate(0deg)') { h.tap(); await new Promise((r) => setTimeout(r, ms || 60)); h = head(); }
  return h;
}

/* The same for every heading the menu has just now. */
async function openAllMenuSections(A, ms) {
  for (const l of A.renderVals().menuItems.filter((m) => m.section).map((m) => m.label)) await openMenuSection(A, l, ms);
}

module.exports = { openMenuSection, openAllMenuSections, cardAuthFor, cardOwnerS, cardOwnerCOf, cardOwnerEnvelope, schnorrVerify, cardGate, load, proof, stubCashu, connected, loadReal, unseededSends, fakeMint, books, booksWrong, rebook, noBooks, nativePhone, NATIVE_RULES, NATIVE_SAYS, counterSlot, PHONE_WORDS,
                   p2pkParent, p2pkAt, cardOwnerScalar, p256Public, p256Sign, p256Verify, CARD_LABELS,
                   cashuIdKeys, cashuIdOneTime, cashuIdBlind, cashuIdTag, cashuIdPayBase, cashuIdPieceKey, cashuIdBindDigest,
                   p2bkTweak, sharedX, schnorrSign, cashuIdDropTweak, cashuIdAnyTweak, cashuIdDropKey, cashuIdAnyKey, cashuIdMovedSecret,
                   tillSaleTweak, tillSaleKey, tillSaleSecret };
