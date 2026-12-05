'use strict';
/* flashcard-kit.js — what the Foxy Card suites share: a page with a phone and
 * a mint behind it, and a card to tap on it. */
const crypto = require('crypto');
const { loadReal, fakeMint, nativePhone, PHONE_WORDS, cardGate } = require('./harness');
const { makeCard } = require('./flashcard-card');

/* The two block explorers a card's clock is fetched from, by their onion addresses (build/wallet/08b-block-headers.js). A page made
 * with `headers: true` fetches from them on its own (Tor up, a card tapped); one made without does not, and a test asks
 * (`W.headerRefresh`). What they answer is `ctx.explorer(host, path)`: the answer's text with its status before it ('200\n...'),
 * a promise of one, or nothing at all for a source that does not answer. They are not the mint: their requests are in
 * `ctx.explored` and in neither `ctx.trace` nor `ctx.circuits`. */
const EXPLORERS = { mempool: 'mempoolhqx4isw62xs7abwphsq7ldayuidyx2v2oethdhhj6mlo2r6ad.onion', blockstream: 'explorerzydxu5ecjrkwceayqybizmpjjznk5izmitf2modhcusuqlid.onion',
  // the same two by their ordinary names, which the page asks through a Tor exit only when neither onion gave a header
  mempoolExit: 'mempool.space', blockstreamExit: 'blockstream.info' };

/* What the phone does with `cardEnd`: the tick or the "!" by the one table in Foxy/Flashcard/CardGate.swift (`endMarks`), read from there. */
const endMarks = {};
{
  const swift = require('fs').readFileSync(require('path').join(__dirname, '..', 'Foxy', 'Flashcard', 'CardGate.swift'), 'utf8');
  const table = /static let endMarks: \[String: EndMark\] = \[([\s\S]*?)\n    \]/.exec(swift);
  const rx = /"([a-z-]+)": \.(check|bang)/g;
  let m;
  while (table && (m = rx.exec(table[1]))) endMarks[m[1]] = m[2];
}
const endMark = (outcome, failed) => (!outcome ? (failed ? 'bang' : 'check') : (endMarks[outcome] || 'bang'));

const MINT = 'https://m.test';
// a second mint, for a card that is moved from one to another (`page({ second: true })`)
const MINT2 = 'https://n.test';
// a third, for a list of three mints (`page({ third: true })`)
const MINT3 = 'https://o.test';
const OTHER_WORDS = 'legal winner thank year wave sausage worth useful legal winner thank yellow';

/* A page as it ships, its bridge answered by a phone that holds `words` and by
 * a mint (`sharedMint`, or one of its own). `feePpk` is the mint's input fee,
 * and `dleq: false` a mint that gives no NUT-12 proof with its signatures. */
function page(o) {
  const opts = o || {};
  // `phone`: another page's phone, for a page that is that page launched again (its counters and lock keys)
  const phone = opts.phone || nativePhone({ words: opts.words || PHONE_WORDS });
  /* Every tap the phone's own sheet carries is held to the keeper's yes as the phone holds it (harness.js `cardGate`, the model of
   * NativeSeedBridge.swift `cardOwnerAllows`), in every suite: tools/smoke.py refuses a suite that turns it off. */
  if (!phone.gate) phone.gate = cardGate();
  let mint = null;
  let mint2 = null;
  let mint3 = null;
  let ctx = null;
  const reply = (w, id, text, err) => setTimeout(() => w.FoxyWallet._scanResult(id, text, err), 0);
  // a command and its answer as CardTimes notes them: [ins, p1, sw, ms, kind], never the data (`ctx.timesOn`)
  const timeOf = (apdu, r) => {
    if (!ctx.timesOn || !ctx.timesList) return;
    const a = String(apdu).toLowerCase(), sw = r ? String(r).slice(-4).toLowerCase() : '';
    const kind = sw === '6a98' ? 'hold' : (a.slice(2, 4) === '24' && sw === '9000' && String(r).length === 8) ? 'not-yet' : 'work';
    ctx.timesList.push([a.slice(0, 4) === '00a4' ? 0xa4 : parseInt(a.slice(2, 4), 16), parseInt(a.slice(4, 6), 16), sw, ctx.timesMs ? ctx.timesMs(kind, a) : 10, kind]);
  };
  /* What the phone's link reports to the page as a tap goes on (Foxy/Flashcard/CardLink.swift: connected, say, lost, end),
   * in order with the replies (`ctx.events` is every one, for a test to read). */
  const report = (w, stage, text) => {
    ctx.events.push(stage + (text ? ': ' + text : ''));
    setTimeout(() => { if (w.FoxyWallet._card) w.FoxyWallet._card({ stage, text: text || '' }); }, 0);
  };
  ctx = loadReal({
    // (`release`: the page as it ships, which never says it is a test's)
    release: !!opts.release,
    storage: opts.storage,
    spare: !!opts.spare,
    headers: !!opts.headers,
    bridge: (w, m) => {
      /* `opts.bridge(w, m, answer)`: a suite's own answer to a native action this kit does not know (a till's Nostr keys and relays,
       * tests/flashcard-cashier.js); anything but undefined is taken as handled. */
      if (opts.bridge) {
        const own = opts.bridge(w, m, (text, err) => reply(w, m.id, text, err));
        if (own !== undefined) return own;
      }
      if (m.action === 'mintRequest' && Object.values(EXPLORERS).indexOf(new URL(m.url).hostname) >= 0) {
        const at = new URL(m.url);
        ctx.explored.push({ host: at.hostname, path: at.pathname, circuit: m.circuit || '', method: m.method || 'GET', url: m.url });
        const got = ctx.explorer ? ctx.explorer(at.hostname, at.pathname) : null;
        return Promise.resolve(got).then((text) => (text === undefined || text === null)
          ? reply(w, m.id, null, 'The Internet connection appears to be offline') : reply(w, m.id, text));
      }
      if (m.action === 'mintRequest') {
        const askPath = new URL(m.url).pathname;
        // every request the mint is sent, in order with the card's sheet (`ctx.trace`), and which circuit it left on
        ctx.trace.push('mint ' + askPath);
        /* every request the mint is sent while a call of the wallet holds a card's link (08a-flashcard.js `cardHolding`): the keeper's rule of
         * 2026-11-21 is that there are none (`ctx.heldMint`, tests/flashcard-two-tap.js) */
        try { if (w.FoxyWallet._cardLinksHeld && w.FoxyWallet._cardLinksHeld() > 0) ctx.heldMint.push(askPath); } catch (eH) {}
        ctx.circuits.push({ path: new URL(m.url).pathname, circuit: m.circuit || '', at: Date.now() });
        if (ctx.deaf) return reply(w, m.id, null, 'The Internet connection appears to be offline');
        // by the address asked: the second mint's requests are the second mint's
        const at = (mint2 && new URL(m.url).origin === MINT2) ? mint2 : (mint3 && new URL(m.url).origin === MINT3) ? mint3 : mint;
        /* A swap whose request goes silent (`ctx.hang(message)`): { reach, answerAfter | failAfter } says whether the mint gets the
         * request and does what it asks, and then when the bridge hears the real answer, late, or the transport's own failure
         * (it gave up). With neither, never. Falsy: the swap goes as any other. */
        /* Any request held by the suite itself (`ctx.hold(message, at)`): it answers by `reply` when it likes, or returns false to let the
         * request go as any other. For a suite that times a mint by circuit (tests/swap-race-calls.js). */
        if (ctx.hold && ctx.hold(m, at, (text, err) => reply(w, m.id, text, err)) !== false) return null;
        if (ctx.hang && /\/v1\/swap$/.test(new URL(m.url).pathname)) {
          const hang = ctx.hang(m);
          if (hang) {
            const done = hang.reach ? at.handle(m) : null;
            if (hang.answerAfter != null) setTimeout(() => reply(w, m.id, done), hang.answerAfter);
            /* (the failure heard `failAfter` ms after the mint has done what it was asked, where it was reached: a lost answer is lost after
             * the mint answered, never before it swapped, review 2 of qr/phone LOW 6, P19's flake) */
            else if (hang.failAfter != null) Promise.resolve(done).then(null, () => null).then(() => setTimeout(() => reply(w, m.id, null, 'mintRequest did not answer.'), hang.failAfter));
            return null;
          }
        }
        /* An answer that comes late (`ctx.late(message)`: the milliseconds it takes, or nothing for an answer at once): the mint does
         * what it is asked when it is asked, and the bridge hears it that long after. */
        const lateMs = ctx.late ? ctx.late(m) : 0;
        if (lateMs > 0) {
          const done = (ctx.fate && ctx.fate(m)) || at.handle(m);
          setTimeout(() => reply(w, m.id, done), lateMs);
          return null;
        }
        return reply(w, m.id, (ctx.fate && ctx.fate(m)) || at.handle(m));
      }
      if (m.action === 'inboxAnswer') return reply(w, m.id, 'ok');
      /* The phone's NFC, as Foxy/Flashcard/CardLink.swift answers: `ctx.nfc`
       * is the card that will be tapped (or null for none, or 'off' for a
       * phone that cannot read one), `ctx.sheet` every line the sheet showed. */
      if (m.action === 'cardBegin') {
        ctx.sheet.push('begin: ' + m.text);
        ctx.trace.push('begin');
        ctx.ended = false;
        if (ctx.nfc === 'off') return reply(w, m.id, null, 'NFC is not available on this phone');
        if (!ctx.nfc) return reply(w, m.id, null, ctx.beginWhy || 'the session was cancelled');
        // the keeper's yeses given since the last session are for this one (`phone.gate`, harness.js `cardGate`)
        if (phone.gate) phone.gate.begin();
        // a test build's time for each command of the session (Foxy/Flashcard/CardTimes.swift), where the suite asks for it (`ctx.timesOn`)
        ctx.timesList = []; ctx.timesLooks = 0;
        ctx.nfc.tap();
        report(w, 'connected', 'Reading the card');
        return reply(w, m.id, 'ok');
      }
      /* The phone's list of the session's commands, as CardTimes.json gives it, once (FoxyBridge+Flashcard.swift, handleCardTimes): `off`
       * unless the suite made this a test build (`ctx.timesOn`). Each command is said to have taken `ctx.timesMs(kind)` ms. */
      if (m.action === 'cardTimes') {
        if (!ctx.timesOn) return reply(w, m.id, null, 'off');
        const out = JSON.stringify({ looks: ctx.timesLooks || 0, c: ctx.timesList || [] });
        ctx.timesList = []; ctx.timesLooks = 0;
        return reply(w, m.id, out);
      }
      /* Sixteen random bytes for the card's AUTH in this tap, made by the phone (FoxyBridge+Flashcard.swift, handleCardAuthNonce): kept by
       * the keeper's model (`phone.gate.nonce`), which takes an AUTH as proof only over them; refused with no session or no key (B3-H7).
       * `ctx.noAuthNonce`: a phone with no such step. */
      if (m.action === 'cardAuthNonce') {
        if (ctx.noAuthNonce) return reply(w, m.id, null, 'Unknown action: cardAuthNonce');
        if (ctx.ended || !ctx.nfc || ctx.nfc === 'off') return reply(w, m.id, null, 'the tag was lost');
        const n = phone.gate ? phone.gate.nonce() : require('crypto').randomBytes(16).toString('hex');
        return n ? reply(w, m.id, n) : reply(w, m.id, null, 'the tag was lost');
      }
      /* Whether a read that asks no proof should ask it (FoxyBridge+Flashcard.swift, handleCardOwnerNeedsProof): the keeper's model
       * answers (`phone.gate.needsProof`). `ctx.noNeedsProof`: a phone with no such step. */
      if (m.action === 'cardOwnerNeedsProof') {
        if (ctx.noNeedsProof) return reply(w, m.id, null, 'Unknown action: cardOwnerNeedsProof');
        const needs = phone.gate ? phone.gate.needsProof(m.key) : false;
        return reply(w, m.id, JSON.stringify({ needs }));
      }
      if (m.action === 'cardSend') {
        // the sheet has ended: the phone has no session to carry a command (Foxy/Bridge/FoxyBridge+Flashcard.swift)
        if (ctx.ended) { ctx.refusedAfterEnd += 1; return reply(w, m.id, null, 'the tag was lost'); }
        if (!ctx.nfc || ctx.nfc === 'off') return reply(w, m.id, null, 'no card');
        return ctx.nfc.send(m.apdu).then((r) => { timeOf(m.apdu, r); if (phone.gate) phone.gate.saw(m.apdu, r); reply(w, m.id, r); }, () => { timeOf(m.apdu, null); report(w, 'lost', 'The card was lost.'); reply(w, m.id, null, 'the tag was lost'); });
      }
      /* Several commands sent back to back (FoxyBridge+Flashcard.swift, handleCardSendMany): the answers joined by commas, stopping
       * after the first that is not 9000, and `lost` last where the card left part way. `ctx.noMany`: a phone with no such step.
       * `ctx.batches`: the size of every list sent. */
      if (m.action === 'cardSendMany') {
        if (ctx.noMany) return reply(w, m.id, null, 'Unknown action: cardSendMany');
        if (ctx.ended) { ctx.refusedAfterEnd += 1; return reply(w, m.id, null, 'the tag was lost'); }
        if (!ctx.nfc || ctx.nfc === 'off') return reply(w, m.id, null, 'no card');
        const list = Array.isArray(m.apdus) ? m.apdus : [];
        if (!list.length || list.length > 16 || list.some((a) => /^00a4/i.test(a))) return reply(w, m.id, null, 'That is not a command Foxy sends to a card.');
        ctx.batches.push(list.length);
        const out = [];
        const step = (i) => {
          if (i >= list.length) return reply(w, m.id, out.join(','));
          return ctx.nfc.send(list[i]).then((r) => {
            timeOf(list[i], r);
            out.push(r);
            if (!/9000$/i.test(r)) return reply(w, m.id, out.join(','));
            return step(i + 1);
          }, () => {
            report(w, 'lost', 'The card was lost.');
            if (!out.length) return reply(w, m.id, null, 'the tag was lost');
            return reply(w, m.id, out.concat(['lost']).join(','));
          });
        };
        return step(0);
      }
      if (m.action === 'cardSay') { ctx.sheet.push('say: ' + m.text); report(w, 'say', m.text); return reply(w, m.id, 'ok'); }
      // the same sheet looks for the card again (FoxyBridge+Flashcard.swift, handleCardAgain): the card is tapped anew, or none is
      if (m.action === 'cardAgain') {
        ctx.sheet.push('again: ' + m.text);
        if (ctx.ended) return reply(w, m.id, null, 'the session was cancelled');
        if (!ctx.nfc || ctx.nfc === 'off') { ctx.ended = true; if (phone.gate) phone.gate.end(); return reply(w, m.id, null, 'the session was cancelled'); }
        if (phone.gate) phone.gate.again();
        ctx.timesLooks = (ctx.timesLooks || 0) + 1;
        ctx.nfc.tap();
        report(w, 'connected', 'Reading the card');
        return reply(w, m.id, 'ok');
      }
      if (m.action === 'cardEnd') {
        // as the phone ends the sheet: the tick or the "!" by the table in CardGate.swift (`endMarks`), whatever the page said besides
        const bang = endMark(m.outcome, !!m.error) === 'bang';
        const said = m.error || m.text;
        ctx.sheet.push(bang ? 'error: ' + said : 'end: ' + said);
        ctx.ends.push({ outcome: m.outcome || '', mark: bang ? 'bang' : 'check', text: said });
        ctx.trace.push(bang ? 'error' : 'end');
        ctx.ended = true;
        if (phone.gate) phone.gate.end();
        report(w, 'end', said);
        return reply(w, m.id, 'ok');
      }
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    // versionByte 1: a mint whose keysets have the long names (NUT-02's second kind)
    before: (w) => {
      phone.attach(w);
      // `units`: ['sat', 'usd'] for a mint that issues dollars as well (fakeMint), as a mint with two balances does; `mintOpts`: any other of its options
      mint = opts.sharedMint || fakeMint(w, Object.assign({}, opts.mintOpts || {},
        { p2pk: true, feePpk: opts.feePpk, versionByte: opts.versionByte, dleq: opts.dleq, units: opts.units }));
      // keys and quote numbers of its own, as two real mints have (`units2`: the units it issues, as `units` for the first; `mintOpts2`: any other)
      if (opts.second) mint2 = opts.sharedMint2 || fakeMint(w, Object.assign({}, opts.mintOpts2 || {},
        { p2pk: true, fill: 9, quoteFrom: 5000, feePpk: opts.feePpk2, versionByte: opts.versionByte2, units: opts.units2 }));
      if (opts.third) mint3 = fakeMint(w, Object.assign({}, opts.mintOpts3 || {}, { p2pk: true, fill: 11, quoteFrom: 9000 }));
    },
  });
  ctx.deaf = !!opts.deaf;
  // a first load cut as before 2026-11-06 (eight deep), for a suite whose subject is such a drawer (`deepFirstLoads`)
  if (firstDepth) ctx.W._cardFirstDepth = firstDepth;
  if (tapUncapped) ctx.W._cardTapUncapped = true;
  if (mintInTap) ctx.W._cardFetchWait = 15000;
  // money sent to a card for pickup and Drop Off IDs, for the suites whose subject they are (`cardDeliveryOn`)
  if (deliveryOn && ctx.W._cardDelivery) ctx.W._cardDelivery(true);
  // (and off, for the suite whose subject is a build with it off: tests/card-delivery-off.js, `cardDeliveryOff`)
  if (deliveryOff && ctx.W._cardDelivery) ctx.W._cardDelivery(false);
  /* A load's tap is costed as it was before 2026-11-14 (1.8 s of its own and 110 ms a piece), so that the suites whose subject is a drawer cut
   * as it was cut hold; the suite whose subject is the time a tap takes asks for the measured costs (`realTapCosts`). */
  if (!opts.realTapCosts) ctx.W._tapCosts = { loadOwn: 1800, provedPiece: 110 };
  /* The headers the suites mine are cheap (`CHEAP`), and so is the least work the page takes from an explorer, as the card model's
   * `floorBits` is; the suite whose subject is that floor asks for the real one (`realHeaderFloor`). */
  if (!opts.realHeaderFloor) ctx.W._headerFloorBits = CHEAP;
  // every explorer asked at once, as before ONC-M1 (the onions' head start is tested in lowsa-wallet.js)
  if (ctx.W._headerExitAfterMs == null) ctx.W._headerExitAfterMs = 0;
  ctx.hang = null;
  ctx.hold = null;
  ctx.nfc = null;
  ctx.sheet = [];
  ctx.heldMint = [];
  ctx.ends = [];
  ctx.batches = [];
  ctx.events = [];
  ctx.trace = [];
  ctx.circuits = [];
  ctx.explorer = null;
  ctx.explored = [];
  ctx.ended = false;
  ctx.refusedAfterEnd = 0;
  ctx.mint = mint;
  ctx.mint2 = mint2;
  ctx.mint3 = mint3;
  ctx.phone = phone;
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  pagesMade.push(ctx);
  if (process.env.FOXY_HELD_PIN === '1') heldPins(ctx.W);
  return ctx;
}

/* FOXY_HELD_PIN=1 (tests/held-pin-runs.js): every PIN a suite gives the wallet's card calls as digits is given as the page gives it, held
 * (08a-flashcard.js `cardPinHold`: the pad's PIN is a handle, its digits read only by the wallet's `cardPinRead`). The suites were written
 * with digits; the page has given held PINs since Build 30, so this runs the same checks the way the page calls. (Build 31's merge.) */
function heldPins(W) {
  if (!W || !W.cardPinHold || W._heldPins) return;
  W._heldPins = true;
  for (const k of Object.keys(W)) {
    if (!/^card/.test(k) || /^cardPin/.test(k) || typeof W[k] !== 'function') continue;
    const fn = W[k];
    W[k] = function (...args) {
      const o = args[1];
      if (o && typeof o === 'object' && typeof o.pin === 'string' && o.pin) {
        // (the same options object, as the suite passed it, some suites reading back what the wallet wrote into it; held from now on, as a
        // flow keeps the pad's PIN for its next tap)
        o.pin = W.cardPinHold(o.pin);
      }
      return fn.apply(this, args);
    };
  }
}

/* Connected at MINT, with `sats` claimed from an invoice (0 for none). */
/* Two switches, each for the suites whose subject needs it, the defaults being one binary set for a first load and five seconds of
 * pieces a tap (08a-flashcard.js, "five seconds a tap"); flashcard-tap-time.js and flashcard-screens.js hold the defaults:
 *   `deepFirstLoads(depth)`  every page made from here on cuts a card's first load `depth` deep, as before 2026-11-06 (a cent of
 *                            change, the second unit cut four deep);
 *   `uncappedTaps()`         and writes a drawer of any size in one tap, as before 2026-11-06 (sixty-six pieces in one load, the
 *                            waits of a deep drawer). */
let firstDepth = 0;
let tapUncapped = false;
const deepFirstLoads = (depth) => { firstDepth = depth === undefined ? 8 : depth; };
const uncappedTaps = () => { tapUncapped = true; };
/* `cardDeliveryOn()`  every page made from here on has the switch for money sent to a card for pickup and Drop Off IDs on
 *                      (08j-card-delivery.js `CARD_DELIVERY`, on as Foxy ships since 2026-11-27): the suites whose subject they are
 *                      say so, whatever the default.
 * `cardDeliveryOff()` every page made from here on has it off (a page with the test hooks): what a build with it off does. */
let deliveryOn = false;
let deliveryOff = false;
const cardDeliveryOn = () => { deliveryOn = true; deliveryOff = false; };
const cardDeliveryOff = () => { deliveryOff = true; deliveryOn = false; };
/* `mintInTap()`  every page made from here on waits for the mint's word on a card's change in the tap, up to 15 s, as before
 *                 2026-11-21 (the keeper: the card is never held for the network, CARD_FETCH_WAIT 0): the suites whose subject is
 *                 what is written once the mint's answer is in hand. tests/flashcard-pickup.js holds the default. */
let mintInTap = false;
/* Every restore or state check sent while a card was held, in any page of the run: printed, and the run failed, as it exits. */
const heldAsks = [];
/* The keeper's rule (2026-11-21): the mint is never asked of a card's change (a restore, or the state of what is owed to it) while a card
 * is held. Each page's wallet counts any it made (`_cardHeldAsks`), and the run fails at its end where one did. */
const pagesMade = [];
process.on('exit', (code) => {
  pagesMade.forEach((c) => { try { (c.W._cardHeldAsks ? c.W._cardHeldAsks() : []).forEach((x) => heldAsks.push(x)); } catch (e) {} });
  if (!heldAsks.length) return;
  console.log('FAIL  the mint was asked of a card\u2019s change while the card was held (' + heldAsks.length + '): ' + heldAsks.slice(0, 3).join(' | '));
  if (!code) process.exitCode = 1;
});
const inTapMint = () => { mintInTap = true; };

async function funded(o, sats) {
  const c = page(o);
  await c.W.connect((o && o.mint) || MINT, null, null, { remember: true });
  if (sats) await c.W.claim((await c.W.invoice(sats, '')).hash);
  await c.W.primeLocks();
  return c;
}

/* The mint's word on what a card holds, had before a holder's tap that takes all of it off (RENEW, RESET, a limit's re-cut), as the card's
 * screen has it after its read: the wallet's `cardWordAhead`, with no card held (the keeper's rule of 2026-11-21; M3). From the last read
 * where it was this card's and listed its pieces, else from a read of the card now (a new time in the field). Resolves whether it is had. */
async function wordFirst(W, card) {
  const last = W.cardLastRead();
  if (last && card && last.key === card.key && await W.cardWordAhead(last)) return true;
  card.tap();
  const c = await W.cardLook(card, { mine: true });
  return W.cardWordAhead(c);
}

/* RENEW as the app makes it, in its two taps (M3): the mint's word first (`wordFirst`), the first tap (`cardRenew`: all of it off, the card let
 * go, the new pieces made with no card held) and the second (`cardWrite`, the same PIN). Resolves the write's result with the renewal's
 * `hashes` and `first` (what the first tap resolved). A refusal of either tap rejects as it did. `o.link`: the first tap's link, where it
 * is a session's (the second is the card's own). */
async function renewTaps(W, card, o) {
  const opts = o || {};
  await wordFirst(W, card);
  card.tap();
  const first = await W.cardRenew(opts.link || card, { pin: opts.pin, only: opts.only });
  card.tap();
  const w = await W.cardWrite(card, Object.assign({ pin: opts.pin }, opts.only ? { only: opts.only } : {}));
  return Object.assign({ hashes: first.hashes, first }, w);
}

/* A per tap limit that re-cuts the card's money, as the app makes it in two taps (M3): the limit and the money off in the first
 * (`cardSetLimit`), the pieces cut under it put on in the second (`cardWrite`). Resolves the card as the write left it, `recut` true and
 * `aboveLimit` weighed against the limit just set, as the one tap used to; or the first tap's card where it re-cut nothing. */
async function recutTaps(W, card, o) {
  await wordFirst(W, card);
  card.tap();
  const c = await W.cardSetLimit(card, o);
  if (c.recut !== 'owed') return c;
  card.tap();
  const w = await W.cardWrite(card, o.pin ? { pin: o.pin } : { owner: true });
  const after = w.card;
  const limitNow = (after.info && Number(after.info.tapLimit) > 0) ? after.info : Object.assign({}, after.info, { tapLimit: c.info.tapLimit });
  return Object.assign(after, { recut: true, aboveLimit: W.cardAboveLimit(Object.assign({}, after, { info: limitNow })), write: w });
}

/* TRANSFER as the app makes it, in two taps (M3): the mint's word first where money is still on the card, the first tap (`cardTransfer`: all
 * of it off and the card let go, the money across and made for the card at the new mint with no card held) and the second (`cardWrite` at
 * the new mint, in the visit the first left open: the card told its new mint, then written). Resolves the first tap's result with the
 * write's `card`, `lands` (what went on) and `left`; the caller ends `visit`. */
async function transferTaps(W, card, o) {
  if (!o.resume) await wordFirst(W, card);
  card.tap();
  const first = await W.cardTransfer(card, o);
  card.tap();
  const w = await W.cardWrite(card, o.pin ? { pin: o.pin } : { owner: true });
  return Object.assign({}, first, { card: w.card, lands: w.amount, left: w.left, write: w });
}

/* A new card, as it comes out of its packet. `o` is the model's options (`software`, `floorBits`, ...). */
const newCard = (ctx, key, o) => makeCard(Object.assign({ window: ctx.window, key }, o || {}));

/* ---- block headers, for the suites that need a clock on a card ---------------------------------------------------------
 * A header as the network carries it (80 bytes: version, the previous hash, the merkle root, the time, `bits`, the nonce;
 * every number little-endian), mined here: its nonce found with node's hash, at a difficulty so low it takes two tries.
 * `CHEAP` is that difficulty (the target is about 2^255), and a card that takes such a header is made with it for its floor
 * (`newCard(ctx, key, { floorBits: CHEAP })`): the real floor is 2^184 and cannot be mined in a test. */
const CHEAP = 0x207fffff;
const targetOfBits = (bits) => {
  const exp = bits >>> 24, man = bits & 0xffffff;
  return exp >= 3 ? BigInt(man) << BigInt(8 * (exp - 3)) : BigInt(man >> (8 * (3 - exp)));
};
const sha256d = (buf) => crypto.createHash('sha256').update(crypto.createHash('sha256').update(buf).digest()).digest();
let headerSeq = 0;
function mineHeader(time, bits, o) {
  const opts = o || {};
  const b = Buffer.alloc(80);
  b.writeInt32LE(0x20000000, 0);
  // the previous block and the merkle root are made up, and different for every header (or what `opts.prev` names)
  headerSeq += 1;
  (opts.prev ? Buffer.from(opts.prev, 'hex').reverse() : crypto.createHash('sha256').update('previous ' + headerSeq).digest()).copy(b, 4);
  crypto.createHash('sha256').update('merkle ' + headerSeq).digest().copy(b, 36);
  b.writeUInt32LE(time >>> 0, 68);
  b.writeUInt32LE((bits === undefined ? CHEAP : bits) >>> 0, 72);
  const target = targetOfBits(b.readUInt32LE(72));
  for (let nonce = 0; ; nonce++) {
    b.writeUInt32LE(nonce, 76);
    if (opts.fail ? BigInt('0x' + Buffer.from(sha256d(b)).reverse().toString('hex')) > target
                  : BigInt('0x' + Buffer.from(sha256d(b)).reverse().toString('hex')) <= target) return b.toString('hex');
  }
}
/* A height for a fake header, from its time: the same for the same header, and ordered as the times are. */
const heightOf = (hex) => 800000 + (Buffer.from(hex, 'hex').readUInt32LE(68) % 100000);
/* A header's hash as Bitcoin shows it. */
const hashOfHeader = (hex) => Buffer.from(sha256d(Buffer.from(hex, 'hex'))).reverse().toString('hex');
/* The explorers of a page answering as the network's tip is this header: both of them, or `only` ('mempool' or 'blockstream': an operator,
 * whose onion and ordinary name answer alike). A source that is left out does not answer. `lie` is a header a source gives for the tip it
 * names instead of the real one. `onions: 'down'` is onions that do not answer, `onions: 'hang'` ones that never do; `exits: 'down'` is
 * ordinary names that do not answer. */
function tipIs(ctx, hex, o) {
  const opts = o || {};
  const tip = hashOfHeader(hex);
  ctx.explorer = (host, path) => {
    const exit = host === EXPLORERS.mempoolExit || host === EXPLORERS.blockstreamExit;
    const who = (host === EXPLORERS.mempool || host === EXPLORERS.mempoolExit) ? 'mempool' : 'blockstream';
    if (exit ? opts.exits === 'down' : opts.onions === 'down') return null;
    if (!exit && opts.onions === 'hang') return new Promise(() => {});
    if (opts.only && opts.only !== who) return null;
    const mine = opts.per && opts.per[who];
    if (/^\/api\/blocks\/tip\/hash$/.test(path)) return '200\n' + (mine ? hashOfHeader(mine) : tip);
    // a height for the tip: made from its time, so that two sources with one tip say one height
    if (/^\/api\/blocks\/tip\/height$/.test(path)) return '200\n' + heightOf(mine || hex);
    const m = /^\/api\/block\/([0-9a-f]{64})\/header$/.exec(path);
    if (m) return '200\n' + ((mine && hashOfHeader(mine) === m[1]) ? mine : (opts.lie && opts.lie[who]) || hex);
    return '404\nnot found';
  };
}

/* Money onto a card cut the old way, in the powers of two the amount is made of and no more (a card is cut like a
 * cash drawer now, and has an exact set for any price): for a test that needs a card with no exact set, so that a
 * payment needs change. The card is told, for the cutting only, that it already holds every size eight deep (as deep as any drawer is cut), so no
 * gap is filled and no rung deepened. Written at a tap under the PIN (`o.pin`); the owner's proof alone loads nothing. */
async function binaryLoad(ctx, card, sats, o) {
  const opts = o || {};
  card.tap();
  const seen = await ctx.W.cardLook(card);
  const sizes = [];
  for (let i = 0; i < 46; i++) for (let k = 0; k < 8; k++) sizes.push({ nonce: 'x'.repeat(i + 1) + k, amount: Math.pow(2, i) });
  /* the drawer is cut from the card as one of its units (`cardInUnit`, `card.units`), so the sizes go in its unit's pieces too */
  const u = (seen.record && seen.record.unit) === 'usd' ? 'usd' : 'sat';
  const units = seen.units ? Object.assign({}, seen.units, { [u]: Object.assign({}, seen.units[u], { pieces: seen.units[u].pieces.concat(sizes) }) }) : seen.units;
  await ctx.W.cardPrepare(Object.assign({}, seen, { pieces: seen.pieces.concat(sizes), units }), sats);
  card.tap();
  return ctx.W.cardWrite(card, opts.pin ? { pin: opts.pin } : { owner: true });
}

const settle = async () => { for (let i = 0; i < 400; i++) await new Promise((r) => setTimeout(r, 0)); };
const history = (c) => JSON.parse(c.storage.getItem('foxy.cashu.log') || '[]');
/* The software of the run's cards (tests/flashcard-card.js: FOXY_CARD_VERSION=3.0 makes every card 3.0, tests/flashcard-30-runs.js), what
 * they answer when chosen, and whether the run's cards are held to the claim rules (`cardKeepsClaims`: a payment let go after SIGN keeps
 * its claim, asked for by digest at the card's later taps). For the few checks that are of one software's own words. */
const CARD_V = (/^3\.[012]$/.test(process.env.FOXY_CARD_VERSION || '') ? process.env.FOXY_CARD_VERSION : '2.3');
const CARD_V_HEX = ({ '2.3': '0203', '3.0': '0300', '3.1': '0301', '3.2': '0302' })[CARD_V];
const CLAIMS = true;
// and whether a signature asked of the card and never seen is asked for by its digest, "lost" never final (`cardAsksByDigest`): every card
const BY_DIGEST = true;
// and whether the card's own change stays owed whatever the card says of its opening (`cardKeepsChange`)
// (2.3 too since the owner's decision 12 = A, 2026-11-20: a card's own change stays owed whatever the card says, `cardKeepsChange`)
const CHANGE_KEPT = true;

/* The run's card's own numbers (2.3 and 3.0 keep one set, 3.1 has its own: D230 to D235 of the card program). `waitAskings(net, one, made, second)`:
 * the askings of "not yet" a payment of `net` waits under a limit on one payment of `one` (0: none) with `made` change outputs, `second` a second
 * payment in the same tap. 2.3, 3.0: none within the limit (a thirty-second over counts as within), else 10 + 4 x (N - 2) for N limits' worth,
 * less two for every three outputs. 3.1: 2 x (N - 1), less one for every two outputs, a second payment's two at the least after the credit.
 * `historyHold()` the askings a card with no owner holds its history (7; 3.1: 3; 3.2: 4), `resetHold()` the PIN's reset after it (17; 3.1: 4;
 * 3.2: 6). 3.2 waits for a payment as 3.1 (tests/flashcard-wait-32.js), so a check of 3.1's waits holds for 3.2 too. */
const waitAskings = (net, one, made, second) => {
  const within = !one || net <= one + Math.floor(one / 32), N = within ? 1 : Math.ceil(net / one), m = made || 0;
  if (/^3\.[12]$/.test(CARD_V)) { const w = Math.max(0, 2 * (N - 1) - Math.floor(m / 2)); return second ? Math.max(2, w) : w; }
  const w = Math.max(0, (N <= 1 ? 0 : 10 + 4 * (N - 2)) - Math.floor(2 * m / 3));
  return second ? Math.max(10, w) : w;
};
const historyHold = () => (CARD_V === '3.2' ? 4 : CARD_V === '3.1' ? 3 : 7);
const resetHold = () => (CARD_V === '3.2' ? 6 : CARD_V === '3.1' ? 4 : 17);
// the askings a claim is held for on 3.1 and on (4; 3.2: 5, its CLAIM_ASKINGS)
const claimHold = () => (CARD_V === '3.2' ? 5 : 4);

/* What a call rejected with: its `card` kind, or its message. */
const why = (p) => p.then(() => 'went through', (e) => (e && e.card) || (e && e.message) || String(e));

module.exports = { wordFirst, renewTaps, recutTaps, transferTaps, inTapMint, endMarks, endMark, deepFirstLoads, uncappedTaps, cardDeliveryOn, cardDeliveryOff, heightOf, page, funded, newCard, binaryLoad, settle,
                    history, why, MINT, MINT2, MINT3, OTHER_WORDS, PHONE_WORDS, EXPLORERS, CHEAP, mineHeader, hashOfHeader, tipIs, sha256d, targetOfBits, CARD_V, CARD_V_HEX, CLAIMS, CHANGE_KEPT,
                    BY_DIGEST, waitAskings, historyHold, resetHold, claimHold };
