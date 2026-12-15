  /* ---- payment requests paid straight to whoever asked ---------------------
   *
   * A Cashu payment request (NUT-18) may say where the payer's wallet sends the
   * ecash: a POST of the payment to a URL, or a Nostr message. Without either,
   * the payer shows a token and it is scanned back, two scans for one payment.
   *
   * Foxy's own requests name an onion address on the requesting phone, open
   * only while the request is on screen (Foxy/Network/OnionInbox.swift). Paying
   * one, Foxy posts the payment there through Tor (OnionPost.swift). The payment
   * is NUT-18's: { id, memo, mint, unit, proofs }.
   *
   * What arrives is only a claim of payment. It is redeemed at the mint, like a
   * scanned token, and nothing is counted until the mint has swapped it. */

  /* Requests this wallet made and still answers: id -> { sats, mint, at, purpose }.
   *
   * Written down, not just held. It was memory only, and iOS reloads this page
   * whenever it feels like it — on an eviction, on a relaunch, on a WebView
   * restart. A payer who has the request in hand then arrives at a wallet that
   * has forgotten issuing it and is told "That payment answers no request open
   * here", while the key that opens their ecash is sitting in LOCK_KEYS where
   * it always was. The money is fine and nobody can move it until they try
   * again.
   *
   * The hour is unchanged and so is every check the record feeds: this only
   * stops the record vanishing inside that hour. A request answered after a
   * reload is a request the person made, on the phone they made it on, and the
   * door still has to be open for the payment to arrive at all. */
  var OPEN_REQUESTS = 'foxy.req.open';
  var OPEN_REQUEST_MS = 24 * 60 * 60 * 1000;
  var OPEN_REQUESTS_MAX = 60;
  var openRequests = (function () {
    try {
      var raw = FoxyStore.getItem(OPEN_REQUESTS);
      var was = JSON.parse(raw || '{}') || {};
      var now = Date.now(), live = {}, pruned = false;
      Object.keys(was).forEach(function (k) {
        var r = was[k];
        if (r && typeof r === 'object' && Number(r.at) > 0 && now - Number(r.at) <= OPEN_REQUEST_MS
            && typeof r.mint === 'string') live[k] = r;
        else pruned = true;
      });
      if (pruned) {
        try {
          if (Object.keys(live).length) FoxyStore.setItem(OPEN_REQUESTS, JSON.stringify(live));
          else FoxyStore.removeItem(OPEN_REQUESTS);
        } catch (e2) {}
      }
      return live;
    } catch (e) { return {}; }
  })();

  /* Losing the write is not worth ending a receive over: the request is in
   * memory either way, and the only thing at stake is whether it survives a
   * reload. */
  function saveOpenRequests() {
    try {
      if (Object.keys(openRequests).length) FoxyStore.setItem(OPEN_REQUESTS, JSON.stringify(openRequests));
      else FoxyStore.removeItem(OPEN_REQUESTS);
    } catch (e) {}
  }

  /* Prunes any open request older than 24 hours from both memory and store. */
  function pruneOpenRequests(now) {
    var at = Number(now) > 0 ? Number(now) : Date.now();
    var changed = false;
    Object.keys(openRequests).forEach(function (k) {
      var r = openRequests[k];
      if (!r || !(Number(r.at) > 0) || at - Number(r.at) > OPEN_REQUEST_MS) {
        delete openRequests[k];
        changed = true;
      }
    });
    if (changed) saveOpenRequests();
    return changed;
  }

  /* Wipes all open requests from both memory and store (DELETE ALL DATA and Replace Seed). */
  function dropAllOpenRequests() {
    Object.keys(openRequests).forEach(function (k) { delete openRequests[k]; });
    try { FoxyStore.removeItem(OPEN_REQUESTS); } catch (e) {}
  }

  /* Paid. Both halves — memory and store; its 24-hour Keychain Nostr key; and the other of a pair (`closeTwin`). */
  function dropOpenRequest(id) {
    if (!(id in openRequests)) return;
    closeTwin(id);
    notePaidRequest(id, openRequests[id]);
    delete openRequests[id];
    saveOpenRequests();
    try { bridgeAsk('reqKeyDrop', { reqId: String(id) }, 5000).catch(function () {}); } catch (e) {}
  }

  /* ---- a request paid a second time ----------------------------------------------------------------------------------
   *
   * One code can be paid twice: two customers scan it, or one pays it again. The phone keeps the request's address
   * answering for a while after its screen goes (12-receive.js `syncInbox`, at most 180 s: FoxyBridge+Delivery.swift
   * `handleInboxClose`), so the second payment reaches this page after the first has closed the request. A second,
   * different payment locked to the request's key is money only this phone can spend: it is taken as a payment of its
   * own, under its own name (`paidAgainOpen`), and a till's goes to its keeper as extra (`tillRequestPaid`'s `closed`).
   * Anything else is refused as before, and the payer keeps it. The same pieces twice are taken once.
   * A request just paid is held here for PAID_AGAIN_MS, in memory only (the address ends with the page). */
  var PAID_AGAIN_MS = 4 * 60 * 1000;
  // at most this many more payments per request, each a swap that may be refused (`reopenTaken`)
  var PAID_AGAIN_MOST = 3;
  var paidRequests = {};
  function notePaidRequest(id, open) {
    var now = Date.now();
    Object.keys(paidRequests).forEach(function (k) { if (now - paidRequests[k].at > PAID_AGAIN_MS) delete paidRequests[k]; });
    // (not one taken as a second payment itself, `again`, nor a payment to be carried home)
    if (!open || typeof open !== 'object' || open.again || /^carry:/.test(String(open.purpose || ''))) return;
    // the request's lock row as it is now: it goes once the first payment is swapped in (`dropLockKey`); never a row holding a key
    var row = null;
    try {
      var one = lockKeys()[id];
      if (one && typeof one === 'object' && typeof one.key !== 'string' && lockPubOf(one)) {
        row = Object.assign({}, one);
        delete row.taken;
      }
    } catch (e) { row = null; }
    paidRequests[id] = { open: Object.assign({}, open), row: row, at: now, n: 0, subs: {} };
  }

  /* A payment to `id`, which is not open: the request it was, if it was paid a moment ago and every piece is locked to
   * its key (the request's own row, or a till's keeper's), or null. Reads only. */
  function paidAgainFor(id, proofs) {
    var rec = id && Object.prototype.hasOwnProperty.call(paidRequests, id) ? paidRequests[id] : null;
    if (!rec || Date.now() - rec.at > PAID_AGAIN_MS || !Array.isArray(proofs) || !proofs.length) return null;
    var till = rec.open.purpose === 'till';
    var pub = till ? String(rec.open.tillLock || '').toLowerCase() : lockPubOf(rec.row);
    if (!pub) return null;
    var locked = false;
    try { locked = proofs.every(function (pr) { return !!pr && typeof pr === 'object' && onlyLockedTo(pr, pub); }); }
    catch (e) { locked = false; }
    var fp = locked ? piecesFingerprint(proofs) : '';
    if (!fp) return null;
    var open = Object.assign({}, rec.open);
    if (!till) { delete open.twin; delete open.twinPaid; delete open.closed; }
    return { id: id, rec: rec, fp: fp, till: till, open: open };
  }

  // whether history holds a row for these very pieces (`piecesFingerprint`, on every row a payment in writes: `fp`)
  function loggedPieces(fp) {
    if (!fp) return false;
    var list = load(K.log, []);
    return Array.isArray(list) && list.some(function (e) { return !!e && e.fp === fp; });
  }

  /* The second payment, checked (`readPayment`): refused if this phone has these pieces already, by any road. A till's
   * keeps the request's name (it is taken as extra, with no sale). Any other is opened as a request of its own, named
   * for its pieces, with a copy of the paid request's lock row, so everything after it (the unclaimed row, the claim,
   * the history entry `req-<name>`, its lock row going once it lands) is that payment's alone. Answers the name. */
  function paidAgainOpen(again, token, proofs) {
    var rec = again.rec;
    var sub = again.id + '-' + again.fp;
    // the same payment again after a refusal that took nothing, or still being taken (`_requestsBeingPaid` answers that)
    if (!again.till && Object.prototype.hasOwnProperty.call(openRequests, sub)) return sub;
    var have = !!rec.subs[again.fp] || loggedPieces(again.fp);
    try { have = have || !!heldAlready(token) || !!takenAnyBefore(proofs) || (again.till && !!tillOutboxHolds(proofs)); } catch (e) { /* the mint refuses a second spend all the same */ }
    if (have) throw paymentRefused(409, 'This phone already has that ecash. Nothing more was taken.');
    if (rec.n >= PAID_AGAIN_MOST) throw paymentRefused(422, 'That request has already been paid on this phone. Nothing was taken.');
    // a till's count advances only once accepted (`paidAgainCount`, in `tillRequestPaidRun`), so a refused attempt never burns it
    if (again.till) return again.id;
    if (rec.row) keepLockKey(sub, Object.assign({}, rec.row, { at: Date.now() }));
    rec.n += 1;
    rec.subs[again.fp] = true;
    openRequests[sub] = Object.assign({}, again.open, { at: Date.now(), again: again.id });
    saveOpenRequests();
    console.log('[foxy] a request paid a moment ago was paid again, locked to this phone; taken as a payment of its own');
    return sub;
  }

  /* A second payment refused before anything was taken: roll back its open row, its copied lock row, and its count, so
   * forged or failed attempts never leak rows or burn `PAID_AGAIN_MOST`. */
  function paidAgainUndo(sub) {
    var open = sub && Object.prototype.hasOwnProperty.call(openRequests, sub) ? openRequests[sub] : null;
    var orig = open && typeof open.again === 'string' ? open.again : '';
    if (!orig) return;
    delete openRequests[sub];
    saveOpenRequests();
    dropLockKey(sub);
    var rec = Object.prototype.hasOwnProperty.call(paidRequests, orig) ? paidRequests[orig] : null;
    if (rec) {
      var fp = sub.slice(orig.length + 1);
      if (rec.subs[fp]) { delete rec.subs[fp]; if (rec.n > 0) rec.n -= 1; }
    }
  }

  // an extra payment to a closed till request that was accepted and queued for the keeper (`tillRequestPaidRun`)
  function paidAgainCount(id) {
    var rec = id && Object.prototype.hasOwnProperty.call(paidRequests, id) ? paidRequests[id] : null;
    if (rec) rec.n += 1;
  }

  // dropped on seed replace, wipe, or backgrounding (`clearNativeSecrets`)
  function clearPaidRequests() {
    paidRequests = {};
  }

  /* Two requests for one price, one in each currency (a till that takes both, 12-receive.js `tillTwinRequest`): each names
   * the other, so whichever is paid first closes the other. `other` is the text of the first or its id. Nothing is paired
   * that is not open here, nor a request with itself. */
  function pairRequests(id, other) {
    var them = '';
    if (typeof other === 'string' && /^[0-9a-f]{8,64}$/.test(other)) them = other;
    else {
      var read = null;
      try { read = FoxyWallet.decodeRequest(String(other || '')); } catch (e) { read = null; }
      them = read && typeof read.id === 'string' ? read.id : '';
    }
    if (!id || !them || id === them) return false;
    if (!Object.prototype.hasOwnProperty.call(openRequests, id) || !Object.prototype.hasOwnProperty.call(openRequests, them)) return false;
    openRequests[id].twin = them;
    openRequests[them].twin = id;
    saveOpenRequests();
    return true;
  }

  /* The request `id` has been paid, or its payment written down to be claimed: its twin, if it has one, is closed, so a
   * payment to it is refused as already paid (`readPayment`, `answerIntent`), and its lock row is marked taken, so a token
   * scanned for it with no route is too. Kept, not dropped: "already paid" is the true answer, where "no request open
   * here" would send the payer looking for one. */
  function closeTwin(id) {
    var open = Object.prototype.hasOwnProperty.call(openRequests, id) ? openRequests[id] : null;
    var t = open && typeof open.twin === 'string' ? open.twin : '';
    if (!t || !Object.prototype.hasOwnProperty.call(openRequests, t) || openRequests[t].twinPaid) return false;
    openRequests[t].twinPaid = id;
    saveOpenRequests();
    console.log('[foxy] a request was paid, so its other half in the other currency is closed');
    try { if (lockKeys()[t]) markLockTaken(t, 'twin:' + id); } catch (e) { /* the open request's mark refuses it all the same */ }
    return true;
  }

  /* Undone, for a payment to `id` that was refused after all with nothing taken and nothing kept: the mark this payment put
   * on the request's lock row (`markLockTaken`, where `wasTaken` says there was none before it) and, where `closed`, its
   * twin's closing (`closeTwin`). Left, the next real payment to either was answered "already paid" (neon HIGH-03).
   * `refused`: the mint (or this wallet) said no for good. Counted on the request: from REQUEST_REFUSED_MOST on, it takes
   * only pieces whose mint's signature is proved here (`readPayment`), so one QR cannot burn counters for ever (review R2). */
  var REQUEST_REFUSED_MOST = 3;
  /* `spent`: the swap was refused as spent, and not by this phone (`_requestPaid`'s `spentElsewhere`): genuine pieces with
   * their DLEQ, spent by their sender between this phone's checkstate and its swap, which no proof of a signature stops.
   * From REQUEST_SPENT_MOST on, the request takes nothing more (`readPayment`), so one QR cannot burn counters this way for
   * ever (review of b32/lows-sweep, MEDIUM 2). Not for a till's request, which reserves no counters, nor a tap. */
  var REQUEST_SPENT_MOST = 3;

  /* ---- the run of empty counters a refused request swap leaves -------------------------------------------------------
   *
   * A restore from the words walks each keyset's counters and gives up after RESTORE_GAP (1,000) empty ones in a row, so
   * money signed past a longer run of counters the mint never signed is not found. A request payment whose swap the mint
   * refuses leaves its outputs' counters empty, and a stranger who has seen a request's QR can post such payments: forged
   * pieces (refused at the swap) or genuine ones they spend first (refused as spent). Counters are never given back
   * (`CounterStore.reserve(at:)` and `sharedCounters.setNext` refuse to move one down: a counter handed out again makes the
   * same blinded outputs, NUT-13), so the run is measured instead, per mint and unit, and kept under the gap (review of
   * b32/lows-sweep, MEDIUM 1 to 3; backlog 498):
   *   - a request swap that can be refused (not a till's, not one already locked to this phone and proved) is counted as
   *     REQUEST_SWAP_MOST while it is out, and one starts only while the run and every one out, itself counted, fit under
   *     REQUEST_RUN_MOST; otherwise it waits for one out to settle (`requestTurn`). Posts that arrive together therefore
   *     cannot all pass a check made before any of them is refused (review MEDIUM 1), and payers who pay together at once
   *     are not made to queue in the ordinary case: four fit at a fresh run;
   *   - a refused one leaves the counters it reserved in the run (the ledger, `counterOutRun`, holds them from the moment they
   *     were reserved); one that lands ends it as far as its own counters go (`counterOutLanded`);
   *   - before a swap that could take the run past REQUEST_RUN_MOST, one of this phone's own pieces is swapped first, and
   *     the mint's signature on those outputs ends the run (`_requestHeal`);
   *   - with no piece to do that with, a swap that could take it past REQUEST_RUN_HARD is not made: a payment by message is
   *     answered 422 with nothing reserved, until a landing or a heal ends the run. No clock ends it: let go a day after the
   *     run's last burn, one swap a day passed the gap by day 6 at a mint and unit the phone holds nothing of, the common case
   *     for dollars (review of b5/request-burn, fix 3). A payment that cannot be refused (locked to this phone alone with no
   *     locktime, the mint's signature proved: a request's `held`, ANY WALLET's `sure`) never takes a turn, so it still lands,
   *     and its landing ends the run. A tap and a till's request are never stopped.
   * Healed, the run before a request swap is at most REQUEST_RUN_MOST − REQUEST_SWAP_MOST and after a refusal at most
   * REQUEST_RUN_MOST; with a session's counter skips (SKIP_BUDGET) that stays under RESTORE_GAP, and so does
   * REQUEST_RUN_HARD with them (tests/request-burn-run.js `sums`), however many days the attack goes on
   * (tests/request-burn-restore.js `days`). No wallet-wide "proved only" lock: it shut out every honest wallet that sends no
   * DLEQ, with no end (review MEDIUM 3); the stop is per mint and unit, only where nothing can heal, and only for what could be
   * refused.
   *
   * One request swap reserves at most SHAPE_MOST shaped pieces and the remainder's powers of two, 53 at most for a safe
   * integer (`shapeOutputs`; `readPayment` holds the amount to one). */
  var REQUEST_SWAP_MOST = SHAPE_MOST + 53;
  var REQUEST_RUN_MOST = 500;
  var REQUEST_RUN_HARD = 800;
  // a tap's line (`requestTurn`'s `most`): the run with every counter skip a session may make (SKIP_BUDGET) stays under RESTORE_GAP
  var REQUEST_TAP_MOST = RESTORE_GAP - SKIP_BUDGET - 1;
  /* The run itself is no longer counted here (build 30, card-money-fix3): it is computed from the ledger of counters reserved and not
   * yet signed (03-seed-counters-logs.js `counterOutRun`), which every reservation writes and every landing ends in counter order. A
   * refused swap's counters are in it from the moment they were reserved, so nothing is added on a refusal, and a swap that lands takes
   * off its own counters and every one before them, so nothing is cleared by hand. */
  // the request swaps out now, per mint and unit (`requestTurn`, `requestSwapOut`), and the turns waiting for one to settle
  var requestOut = /** @type {Object<string, number>} */ ({});
  var requestWaiting = /** @type {Array<function(): void>} */ ([]);
  function requestRunKey(mint, unit) { return canonicalMint(String(mint || '')) + '|' + (unitOf(unit) || 'sat'); }
  // the run at `mint` in `unit`, as the ledger computes it ({ n }; the name kept for its many readers)
  function requestRunOf(mint, unit) {
    var n = 0;
    try { n = counterOutRun(mint, unit); } catch (e) { n = 0; }
    return { n: n };
  }
  /* ---- the one budget every reservation that the mint may refuse asks (build 30, card-money-fix3) -------------------------------
   * Room is the run, every request swap out (REQUEST_SWAP_MOST each, `requestOut`), and every room taken and not yet reserved
   * (`runClaims`): what is about to reserve is counted before its counters move. A claim lives in memory only from the moment room is
   * found to the moment its reservation is made: a kill in between leaves the reservation on the ledger, or none. Each budget asks
   * this with its own line: a lost card's take-back CARD_REFUSED_OUTS_MOST (300) and its one pass REQUEST_RUN_MOST, a payment by
   * message REQUEST_RUN_MOST then REQUEST_RUN_HARD, a tap and a till's card payment REQUEST_TAP_MOST. */
  var runClaims = /** @type {Object<string, Array<any>>} */ ({});
  function runAhead(mint, unit) {
    var k = requestRunKey(mint, unit);
    var held = (runClaims[k] || []).reduce(function (n, c) { return n + Math.max(0, c.n - c.used); }, 0);
    return requestRunOf(mint, unit).n + (requestOut[k] || 0) * REQUEST_SWAP_MOST + held;
  }
  /* Room for `outs` more counters of `kind` at `mint` in `unit`, where the run with them stays within `most`: a claim, or null with nothing
   * taken. `w`: the wallet that will reserve them, whose reservations are named `kind` in the ledger and come off the claim as they are
   * written there. Synchronous: the caller reserves only after it, and ends it (`runClaimEnd`) once its reservation is made or given up. */
  function runClaim(mint, unit, kind, outs, most, w) {
    var k = requestRunKey(mint, unit), n = Math.max(1, Math.floor(Number(outs) || 0));
    if (runAhead(mint, unit) + n > most) return null;
    var c = /** @type {any} */ ({ k: k, kind: kind, n: n, used: 0, off: null });
    (runClaims[k] = runClaims[k] || []).push(c);
    try {
      if (w && w.on && typeof w.on.countersReserved === 'function') {
        c.off = w.on.countersReserved(function (r) {
          if (!r || !(Number(r.count) > 0)) return;
          var named = 0;
          try { named = counterOutLabel({ keysetId: r.keysetId, start: Number(r.start) || 0 }, kind); } catch (e) { named = 0; }
          c.used += named;
        });
      }
    } catch (eW) { c.off = null; }
    return c;
  }
  function runClaimEnd(c) {
    if (!c || c.ended) return;
    c.ended = true;
    if (typeof c.off === 'function') { try { c.off(); } catch (e) {} }
    var l = runClaims[c.k] || [];
    var at = l.indexOf(c);
    if (at >= 0) l.splice(at, 1);
    if (!l.length) delete runClaims[c.k];
  }
  /* A request swap that can be refused is out: counted as the most it can reserve (REQUEST_SWAP_MOST) until `job`'s promise
   * settles. A turn that waits for room is looked at again then (`requestTurn`). `taken`: counted already, by the turn that
   * let it go (`requestTurn` counts it the moment it says 'go', so that turns woken together cannot all take one room). */
  function requestSwapOut(mint, unit, job, taken) {
    var k = requestRunKey(mint, unit);
    if (!taken) requestOut[k] = (requestOut[k] || 0) + 1;
    var done = false;
    var back = function () {
      if (done) return;
      done = true;
      requestOut[k] = Math.max(0, (requestOut[k] || 0) - 1);
      var them = requestWaiting;
      requestWaiting = [];
      them.forEach(function (f) { try { f(); } catch (e) { console.warn('[foxy] a request turn:', e && e.message); } });
    };
    var out;
    try { out = Promise.resolve(job()); } catch (e) { back(); return Promise.reject(e); }
    return out.then(function (r) { back(); return r; }, function (e) { back(); throw e; });
  }
  /* What heals cost in fees, per mint and unit and UTC day (`foxy.req.healfee`): REQUEST_HEAL_FEES_DAY at most, so forged payments
   * that pass every gate cannot spend the person's money a sat at a time without end (review of b5/request-burn: 9 heals for 60
   * refusals, about 1 sat each at a mint that charges). Past it a heal is skipped and the stop's rule holds. */
  var REQUEST_HEAL_FEES_DAY = 21;
  /* And what heals the mint turned down may leave unsigned (card-money-fix3): a heal is a swap like any other, its counters on the ledger
   * of counters reserved, and one refused (a mint that will not swap this phone's own piece) ends nothing and burns its outputs. Every
   * budget met asks a heal, so with no bound they could go on burning past every line. Past REQUEST_HEAL_BURN_MOST of them since the
   * last landing there (the ledger's ranges named a heal's), no heal is asked until one lands; the stop's rule holds meanwhile. */
  var REQUEST_HEAL_BURN_MOST = 64;
  var REQUEST_HEAL_FEE_KEY = 'foxy.req.healfee';
  function requestHealFeesLeft(mint, unit) {
    var all = load(REQUEST_HEAL_FEE_KEY, {});
    var r = all && typeof all === 'object' ? all[requestRunKey(mint, unit)] : null;
    var today = Math.floor(Date.now() / 86400000);
    var spent = r && Number(r.day) === today ? Math.max(0, Number(r.n) || 0) : 0;
    return Math.max(0, REQUEST_HEAL_FEES_DAY - spent);
  }
  function requestHealFeesNote(mint, unit, fee) {
    var all = load(REQUEST_HEAL_FEE_KEY, {});
    if (!all || typeof all !== 'object' || Array.isArray(all)) all = {};
    var today = Math.floor(Date.now() / 86400000), k = requestRunKey(mint, unit);
    var r = all[k];
    var spent = r && Number(r.day) === today ? Math.max(0, Number(r.n) || 0) : 0;
    Object.keys(all).forEach(function (x) { if (!all[x] || Number(all[x].day) !== today) delete all[x]; });
    all[k] = { day: today, n: spent + Math.max(0, Number(fee) || 0) };
    if (!save(REQUEST_HEAL_FEE_KEY, all)) console.warn('[foxy] a heal\u2019s fee could not be counted for the day');
  }
  /* The piece a heal swaps (20-helpers.js `_requestHeal`): the smallest of this phone's own at `at` in `u` whose swap fee is at most
   * 1 sat (none for dollars), or null. { piece, fee }. */
  function requestHealPiece(w, at, u) {
    var most = u === 'sat' ? 1 : 0;
    var pick = /** @type {any} */ (null), pickFee = 0;
    proofs(at, u).forEach(function (pc) {
      var fee = NaN;
      try { fee = swapFeeFor(w, [pc]); } catch (eF) { fee = NaN; }
      if (!isFinite(fee) || fee > most || satsOf(pc.amount) - fee < 1) return;
      if (!pick || satsOf(pc.amount) < satsOf(pick.amount)) { pick = pc; pickFee = fee; }
    });
    return pick ? { piece: pick, fee: pickFee } : null;
  }
  /* Whether a request swap at (mint, unit) may go: resolves 'go' or 'stop', never rejects. It goes once the run and every
   * swap out there, this one too, fit under REQUEST_RUN_MOST. Otherwise, with others out, it waits for one to settle,
   * REQUEST_TURN_MOST_MS at most (a swap that never answers holds no turn for longer: it stays counted as out). With none
   * out, or the wait over, `heal()` is asked once (a swap of one of this phone's own pieces, `_requestHeal`); after that it
   * goes while the run fits under REQUEST_RUN_HARD, and is stopped past it, with no clock: until a landing or a heal ends
   * the run. A 'go' is counted as out from that moment, and the caller makes its swap inside `requestSwapOut(…, true)`, which
   * lets it go when the swap settles. */
  /* 25 s at most: the onion inbox gives a payer 100 s (OnionInbox.answerPatience), and a heal and the swap come after the wait
   * (review of b5/request-burn, LOW). `most`: the stop's line, REQUEST_RUN_HARD unless given (a tap's, REQUEST_TAP_MOST). */
  var REQUEST_TURN_MOST_MS = 25000;
  function requestTurn(mint, unit, heal, most) {
    var hard = Number(most) > 0 ? Number(most) : REQUEST_RUN_HARD;
    var k = requestRunKey(mint, unit);
    var began = Date.now(), healed = false;
    return new Promise(function (answer) {
      var done = function (how) {
        if (how === 'go') requestOut[k] = (requestOut[k] || 0) + 1;
        answer(how);
      };
      var look = function () {
        var out = requestOut[k] || 0;
        // (the run, every request swap out and every room taken for another kind of swap: `runAhead`; review of b30/card-money-fix2, M2)
        var ahead = runAhead(mint, unit) + REQUEST_SWAP_MOST;
        if (ahead <= REQUEST_RUN_MOST) return done('go');
        var left = REQUEST_TURN_MOST_MS - (Date.now() - began);
        if (out > 0 && left > 0) {
          var once = false;
          var again = function () { if (once) return; once = true; clearTimeout(t); look(); };
          var t = setTimeout(again, left);
          requestWaiting.push(again);
          return;
        }
        if (!healed) {
          healed = true;
          var after = function () { look(); };
          var h;
          try { h = Promise.resolve(heal()); } catch (e) { h = Promise.resolve(); }
          h.then(after, after);
          return;
        }
        if (ahead <= hard) return done('go');
        return done('stop');
      };
      look();
    });
  }
  /* A take-in that can be refused, held to the request rule (`requestTurn`, `requestSwapOut`), as an ANY WALLET delivery is: an Ecash ID
   * payment, TAKE IT ANYWAY, a cashier's delivery to the till. Their pieces are proved and locked to this phone, so only a replay of one
   * already taken can be refused, and a new phone restored from the words has no list of those (review of b30/card-money-fix3, M2).
   * Stopped, it rejects `foxyRunStop` with nothing reserved, and the caller keeps the delivery for later. */
  function requestTurned(mint, unit, away, job) {
    var heal = function () { return away ? null : FoxyWallet._requestHeal(unit); };
    return requestTurn(mint, unit, heal).then(function (ready) {
      if (ready === 'stop') {
        var stopped = /** @type {any} */ (new Error('the run of counters refused swaps left unsigned at ' + hostOf(mint) + ' is stopped; not asked now'));
        stopped.foxyRunStop = true;
        stopped.unsent = true;
        throw stopped;
      }
      return requestSwapOut(mint, unit, job, true);
    });
  }
  function reopenTaken(id, wasTaken, closed, refused, spent) {
    var all = lockKeys(), changed = false;
    if (!wasTaken && all[id] && all[id].taken === String(id)) { delete all[id].taken; changed = true; }
    var open = Object.prototype.hasOwnProperty.call(openRequests, id) ? openRequests[id] : null;
    if (open && typeof open.again === 'string' && open.again) {
      paidAgainUndo(id);
      return;
    }
    var t = open && typeof open.twin === 'string' ? open.twin : '';
    if (open && spent) {
      open.spent = (Number(open.spent) || 0) + 1;
      saveOpenRequests();
      if (open.spent === REQUEST_SPENT_MOST) console.warn('[foxy] a request was paid ' + open.spent
        + ' times with ecash spent elsewhere before this phone could swap it; it takes no more payments');
    }
    if (open && refused) {
      open.refused = (Number(open.refused) || 0) + 1;
      saveOpenRequests();
      if (open.refused === REQUEST_REFUSED_MOST) console.warn('[foxy] a request was answered ' + open.refused
        + ' times with ecash its mint refused; it now takes only ecash whose signatures can be checked here');
    }
    if (closed && t && Object.prototype.hasOwnProperty.call(openRequests, t) && openRequests[t].twinPaid === id) {
      delete openRequests[t].twinPaid;
      saveOpenRequests();
      if (all[t] && all[t].taken === 'twin:' + id) { delete all[t].taken; changed = true; }
    }
    if (changed && !save(LOCK_KEYS, all)) console.warn('[foxy] a refused payment’s mark on its request could not be taken off');
  }

  /* Requests closed by what they were for, not by a payment to them: a share of a bill paid by another road (its
   * invoice, a card, a scan, another of its requests), or a bill stopped or replaced (19-bill-split.js). `purpose` is
   * one request's purpose ('split:<bill>:<share>'), or ends in ':' for every request it begins (a whole bill). A payment
   * to one is refused as nothing taken (`readPayment`, `answerIntent`), and its lock row is marked taken, so a token
   * scanned for it with no route is refused too. Kept, not dropped, as a twin is (`closeTwin`). Answers how many. */
  function closeRequests(purpose) {
    var want = String(purpose || '');
    if (!want) return 0;
    var whole = want.charAt(want.length - 1) === ':';
    var n = 0;
    Object.keys(openRequests).forEach(function (id) {
      var r = openRequests[id];
      var p = String((r && r.purpose) || '');
      if (!r || r.closed || !(whole ? p.indexOf(want) === 0 : p === want)) return;
      r.closed = true;
      n += 1;
      try { if (lockKeys()[id]) markLockTaken(id, 'closed'); } catch (e) { /* the open request's mark refuses it all the same */ }
    });
    if (n) {
      saveOpenRequests();
      console.log('[foxy] ' + n + ' request(s) closed: what they asked for is paid, or no longer asked');
    }
    return n;
  }

  // a bill's requests (19-bill-split.js): one share's once it is paid, every one when the bill is stopped or replaced
  function splitCloseShare(bill, k) { return (bill && bill.id) ? closeRequests('split:' + bill.id + ':' + k) : 0; }
  function splitCloseBill(bill) { return (bill && bill.id) ? closeRequests('split:' + bill.id + ':') : 0; }
  /* Whether an unpaid share of the bill on file is this invoice (`sweepQuotes` keeps its record while one is). */
  function splitHoldsQuote(quote) {
    if (!quote) return false;
    var bill = load(K.split, null);
    return !!(bill && Array.isArray(bill.rows) && bill.rows.some(function (r) { return r && !r.paid && r.hash === quote; }));
  }

  // why a request cannot be paid now that its twin has been, or it was closed (`closeRequests`), or ''
  function twinShut(open) {
    if (open && open.closed) return 'That share has already been paid, or the bill was closed. Nothing was taken.';
    if (!open || typeof open.twin !== 'string' || !open.twin) return '';
    if (open.twinPaid) return 'That request has already been paid on this phone in the other currency. Nothing was taken.';
    if (FoxyWallet._requestsBeingPaid && FoxyWallet._requestsBeingPaid[open.twin]) return 'That request is being paid already.';
    return '';
  }

  /* The key a payer's ecash is locked to, kept where it survives the app.
   *
   * `openRequests` is memory only, which is fine for the rest of what it holds
   * — but not for this. The redeem can fail, and the token then waits on the
   * unclaimed list for the next connect; a force-quit in between would leave
   * proofs only this key can spend and no key to spend them with: money nobody
   * can move, ever. Written before the request goes out, read when the payment
   * lands, and dropped once it is claimed.
   *
   * Old ones are swept on the way past. A key whose request was never paid is
   * worth nothing to anybody, but there is no reason to keep it. */
  /* A row holds no key at all: `{ i, pub }`, the index the
   * phone derived the key at and the public half it put in the request.
   *
   * The key used to be a random one made in the page, which is fine right up to
   * the moment the phone is gone. The twelve words rebuild every proof the seed
   * made and rebuild nothing whatever of a random key, so ecash locked to one,
   * on a phone that is lost, is money nobody can ever move — and the person
   * holding the words has no way of knowing it was ever there. NUT-13
   * standardises a path for these keys, m/129373'/10'/0'/0'/{index}, and the
   * phone walks it (Foxy/Keychain/P2PK.swift): the seed is not in this
   * page, so the derivation is native's and the page asks for
   * the private half only when there is ecash in front of it to open.
   *
   * Be straight about what that buys. A restore cannot *find* ecash locked to
   * these keys by walking anything — those proofs were minted by the payer,
   * from the payer's blinding factors, so NUT-09's restore never sees them.
   * What it buys is that a token already in hand — one that arrived and was
   * never claimed, one pasted in later, one copied off a dead phone — opens
   * from the twelve words on any device. `lockKeyMatching` does not even need
   * the index: it walks the path and compares public keys.
   *
   * ROWS FROM BEFORE HOLD REAL MONEY AND MUST WORK FOR EVER. They are
   * `{ key, at }`, a random private key in hex. There is no migration step and
   * there can never be one: a random key has no index to convert it to. Both
   * shapes are read here, for good. */
  var LOCK_KEYS = 'foxy.req.lockkeys';
  /* Nothing is swept by age.
   *
   * It was seven days, counted from when the key was written and never checked
   * against `unclaimed()` — so a payment that arrived and was still waiting
   * lost the only key that opens it. And "locked to someone else's key" is not
   * "already spent", so nothing dropped the unclaimed entry either:
   * `unclaimedSats` went on counting money nobody could move, for ever.
   * Nothing bounds when a payment arrives, so nothing about a
   * clock can bound when its key stops being needed.
   *
   * CDK never expires a lock key and neither does this. The cap is on how many
   * rows there are, oldest first, and it never takes one whose payment is still
   * waiting. */
  var LOCK_KEYS_MAX = 500;

  function lockKeys() {
    try { return JSON.parse(FoxyStore.getItem(LOCK_KEYS) || '{}') || {}; }
    catch (e) { return {}; }
  }

  /* A row's public key, whichever shape it is. A derived row carries it; a row
   * from before carries the private key, and the public half is derived from it
   * here, which is the same arithmetic the payer's wallet did. '' for a row this
   * build cannot read at all. */
  function lockPubOf(one) {
    if (!one || typeof one !== 'object') return '';
    if (typeof one.pub === 'string' && /^0[23][0-9a-f]{64}$/i.test(one.pub)) return one.pub.toLowerCase();
    if (typeof one.key !== 'string' || !/^[0-9a-f]{64}$/i.test(one.key)) return '';
    try { return hexOf(window.CashuTS.getPubKeyFromPrivKey(bytesOfHex(one.key))).toLowerCase(); }
    catch (e) { return ''; }
  }

  function keepLockKey(id, row) {
    if (!id || !row) return;
    var all = lockKeys();
    all[id] = row;
    var ids = Object.keys(all);
    if (ids.length > LOCK_KEYS_MAX) {
      var waiting = unclaimed();
      /* By the key, not only by the id. A payment kept from a scan waits
       * under the fingerprint of its pieces, not under the id of the request
       * whose key it is locked to, so its row was not spared: for a row from
       * before, a random key, that was the only copy, and the payment was
       * stranded for good. Every key a waiting payment names is read from
       * the payment itself. */
      var named = [];
      Object.keys(waiting).forEach(function (wid) {
        var tok = null;
        try { tok = FoxyWallet.tokenInfo((waiting[wid] || {}).token); } catch (eTok) { tok = null; }
        ((tok && tok.proofs) || []).forEach(function (pr) {
          var keys = null;
          try { keys = spendableBy(pr); } catch (eKeys) { keys = null; }
          (keys || []).forEach(function (key) { named.push(key); });
        });
      });
      var anyLive = Object.create(null);
      try { cidAnyKeys().forEach(function (r) { anyLive[String(r.id)] = true; }); } catch (eAny) {}
      // `forItself`: whether `k` is spared for what it is, leaving out that it is the row being kept now
      var spared = function (k, forItself) {
        if ((k === id && !forItself) || (k in waiting)) return true;
        /* A random key from before keys came from the seed: nothing can ever rebuild it (neon MED-22). And an ANY WALLET request's
         * while its listen lives (a year, CID_ANY_MOST at most: `cidAnyKeys`): a payment to it from another wallet is taken by its
         * row alone (neon HIGH-04). */
        if (all[k] && typeof all[k].key === 'string') return true;
        if (k.indexOf('cid-any-') === 0 && anyLive[k.slice(8)]) return true;
        if (!named.length) return false;
        var pub = lockPubOf(all[k]);
        return !!pub && named.some(function (key) { return sameLockKey(key, pub); });
      };
      /* The spared rows do not count toward the cap: counted, a year of ANY WALLET rows left the others no room, and each new row
       * pushed out every change and refund row at once, however new (review of b32/wallet, F3). The rest are held to the cap
       * among themselves, oldest out first. */
      /* (the row being kept is never the one pushed out, but it counts, unless it is spared for itself) */
      var rest = ids.filter(function (k) { return !spared(k); });
      var ownCounts = spared(id, true) ? 0 : 1;
      rest.sort(function (a, b) { return (all[a].at || 0) - (all[b].at || 0); })
        .slice(0, Math.max(0, rest.length + ownCounts - LOCK_KEYS_MAX))
        .forEach(function (k) { delete all[k]; });
    }
    /* mustSave, because this row is how the ecash paid to this request is found
     * again quickly.
     *
     * It was a bare try that threw the refusal away, so a full store still let
     * the request go out carrying the lock — and a request naming a public key
     * whose private half is written nowhere destroys whatever is paid to it.
     * Not at the far end, either: the payer's wallet swaps its good proofs into
     * proofs locked to that key *before* it delivers anything, so the money is
     * gone the moment they pay, and the token they are handed back when the
     * claim fails is a token nobody on earth can spend. W6 again:
     * a write that does not land is an error. `paymentRequest` catches this and
     * sends the request unlocked, which is what every request was before
     * requests were locked and is money that still arrives.
     *
     * The derived key softens that — the seed can rebuild the key whether this
     * row lands or not, so a lost row is a slow lookup rather than a loss — but
     * the rule stands. A row is what ties a payment to the request it answers,
     * and "the seed can find it by scanning" is not a thing to lean on while
     * somebody is standing there waiting to be paid. */
    mustSave(LOCK_KEYS, all);
  }

  /* ---- the pool of primed locks --------------------------------------------
   *
   * `paymentRequest` is synchronous — the receive screen builds a QR code in the
   * middle of a render — and deriving a key is a round trip to the phone. So the
   * phone is asked ahead of time for a handful of public keys, and a request
   * takes one off the front.
   *
   * An empty pool means the request goes out UNLOCKED. Never a random key: a
   * random key is the bug this whole change exists to remove, and quietly
   * falling back to one would put it back on the very path that is hardest to
   * notice. Unlocked is what every request was before requests were locked,
   * and it is money that still arrives. */
  var LOCK_POOL = 'foxy.req.lockpool';
  var LOCK_POOL_WANT = 8;
  /* How long the receive screen waits for a first fill before showing a code
   * without a lock on it (`primeLocks`). The phone derives eight keys in
   * microseconds; what this covers is a keychain read that is slow, or one
   * behind a Face ID prompt somebody is not answering. */
  var LOCK_PRIME_WAIT = 8000;
  var lockPriming = null;

  /* Rows this build can use: an index and the public key the phone derived. */
  function lockPool() {
    var raw;
    try { raw = JSON.parse(FoxyStore.getItem(LOCK_POOL) || '[]'); }
    catch (e) { return []; }
    if (!Array.isArray(raw)) return [];
    return raw.filter(function (x) {
      return x && typeof x === 'object' && Number.isInteger(x.i) && x.i >= 0
        && typeof x.pub === 'string' && /^0[23][0-9a-f]{64}$/i.test(x.pub);
    });
  }

  /* Thrown away with the seed they came from (clearNativeSecrets).
   *
   * A pool entry is a public key and nothing else, so nothing checks it on the
   * way into a request — that is what makes a stale one dangerous rather than
   * merely useless. `save`, not `mustSave`: a refusal here is logged loudly and
   * the entries are dropped from memory's point of view by the epoch anyway,
   * but there is nothing to throw to. The next prime overwrites the key. */
  function dropLockPool() {
    lockPoolChecked = false;
    if (!lockPool().length) return;
    console.log('[foxy] the seed changed; the primed lock keys go with it');
    if (!save(LOCK_POOL, [])) {
      console.error('[foxy] the primed lock keys of the old seed could not be dropped;'
        + ' requests are sent unlocked until they can be');
      lockPoolStale = true;
    }
  }

  /* Whether the pool on disk is this seed's, asked of the phone once a launch.
   *
   * The latch above lives in memory. One refused write at a seed change, then
   * a relaunch, and the old seed's keys were handed out again: the request
   * went out locked to a key the new seed cannot derive, the payment to it
   * was kept, and the claim found nothing to open it with. The pool carries
   * no mark of its seed, so the first entry is put to the phone: the key it
   * derives at that index is the pool's, or the pool is not this seed's and
   * goes. A phone that cannot answer leaves the pool as it is; a wrong one
   * costs nothing but the indices. */
  var lockPoolChecked = false;

  function lockPoolOfThisSeed(pool) {
    if (lockPoolChecked || !pool.length) { lockPoolChecked = true; return Promise.resolve(true); }
    var first = pool[0];
    if (!Number.isInteger(first.i) || first.i < 0) return Promise.resolve(true);
    return nativeJson('p2pkPubkeys', { start: first.i, count: 1 }, 60000).then(function (j) {
      var keys = (j && j.pubkeys) || [];
      var theirs = String(keys[0] || '').toLowerCase();
      lockPoolChecked = true;
      if (!/^0[23][0-9a-f]{64}$/.test(theirs)) return true;
      if (theirs === String(first.pub || '').toLowerCase()) return true;
      console.warn('[foxy] the primed lock keys are another seed\u2019s; they go, and this seed\u2019s are made');
      if (!save(LOCK_POOL, [])) { lockPoolStale = true; return false; }
      lockPoolStale = false;
      return false;
    }, function () { return true; });
  }

  /* Set when the write above failed. Belt and braces: `takeLockKey` hands out
   * nothing while it stands, so a request cannot carry a key from a seed that
   * is gone even if the store refuses every write. */
  var lockPoolStale = false;

  /* Fills the pool, one request at a time. Resolves with how many are in it —
   * never rejects, because every caller's answer to "no locks" is the same: send
   * the request without one. */
  function primeLockPool() {
    if (lockPriming) return lockPriming;
    var run = lockPoolOfThisSeed(lockPool()).then(function () {
      var have = lockPool();
      if (have.length >= LOCK_POOL_WANT) return have.length;
      var want = LOCK_POOL_WANT - have.length;
      return nativeJson('p2pkReserve', { count: want }, 60000).then(function (j) {
      var start = j && j.start, keys = (j && j.pubkeys) || [];
      if (!Number.isInteger(start) || start < 0 || !Array.isArray(keys) || keys.length !== want) {
        throw new Error('the phone’s lock keys were not for what was asked');
      }
      /* Read again rather than from `have`: a request may have taken one while
       * the phone was answering, and writing `have` back would hand that index
       * to a second request. */
      var pool = lockPool();
      for (var i = 0; i < keys.length; i++) {
        if (!/^0[23][0-9a-f]{64}$/i.test(String(keys[i]))) throw new Error('the phone’s lock keys were not for what was asked');
        pool.push({ i: start + i, pub: String(keys[i]).toLowerCase() });
      }
      /* `save`, not `mustSave`. A refusal here loses the indices the phone has
       * already moved past, which costs nothing — indices are free — and leaves
       * the pool as it was, which means the next request goes out unlocked. */
      if (!save(LOCK_POOL, pool)) {
        console.warn('[foxy] the primed lock keys could not be kept; requests go out unlocked until a write lands');
        return lockPool().length;
      }
      // these are this seed's, so the pool is usable again
      lockPoolStale = false;
      return pool.length;
    }, function (e) {
      console.warn('[foxy] the phone did not derive lock keys for payment requests:', (e && e.message) || e);
      return lockPool().length;
    });
    });
    lockPriming = run;
    function done() { if (lockPriming === run) lockPriming = null; }
    run.then(done, done);
    return run;
  }

  /* One primed lock, filed against `id`, or '' when there is none.
   *
   * The order matters and is the opposite of what it looks like it should be.
   * The pool is written FIRST, so an index can only ever be lost, never handed
   * to two requests — two requests carrying one lock would tie two payments
   * together at the mint, which is most of what the lock is for. Then the row.
   * If the row does not land, the request carries no lock and one index is
   * wasted; if the pool write does not land, nothing is taken at all. */
  /* `extra`: what the row says about the request beside its key, the
   * request's `unit` and `amount`, so that ecash scanned for it with no
   * route can be held to the unit it asked for (`receiveToken`). A row with
   * no unit is a sat request's. */
  function takeLockKey(id, extra) {
    // nor before the phone has confirmed, this launch, whose keys the pool holds (`lockPoolOfThisSeed`)
    if (lockPoolStale || !lockPoolChecked) return '';
    var pool = lockPool();
    if (!pool.length) return '';
    var one = pool.shift();
    mustSave(LOCK_POOL, pool);
    var row = /** @type {any} */ ({ i: one.i, pub: one.pub, at: Date.now() });
    if (extra && unitOf(extra.unit)) row.unit = unitOf(extra.unit);
    if (extra && extra.amount != null && satsOf(extra.amount) >= 0) row.amount = Math.round(satsOf(extra.amount));
    keepLockKey(id, row);
    return one.pub;
  }

  /* The public key this phone put in a request, without asking the phone for
   * anything: a derived row carries it, and a row from before derives it from
   * the key it holds. */
  /* A key for change on this payment to be locked to, kept under the request's own
   * id so `lockKeyMatching` finds it when the change arrives. '' when the pool is
   * empty, and then no change is asked for rather than an unlocked one accepted. */
  /* How a token's note names the key its change is to be locked to. */
  var CHANGE_NOTE = 'foxy:change:';

  /* `unit`: the unit of the payment the change is the rest of (sats when not
   * named). The row says it, so change scanned with no route is held to the
   * unit it was owed in (`receiveToken`, `lockRowUnit`): dollar change for a
   * dollar payment is kept, not refused as "the request was for bitcoin". */
  /* A fresh name for one payment's change key (`payRequest`, TAP-M6): never the request's id alone. */
  function changeNonce() {
    var b = new Uint8Array(6);
    (window.crypto || window.msCrypto).getRandomValues(b);
    return hexOf(b);
  }

  /* The change key of one payment is let go once it is done with no change owed: delivered and settled, with nothing
   * over (TAP-M6). The key itself stays the seed's, and a restore walks to it (`walkForLock`).
   *
   * Not at once: the row is marked done and kept for a week (`CHANGE_KEY_KEEP_MS`). A receiver at another mint that
   * carries the payment home and cannot sends it back locked to this same key (04-lost-answers.js, `carryArrived` keeps
   * it as the job's `payerKey`), and with no row an offline phone has nothing to take that refund on (`lockRowFor`).
   * Rows done more than a week ago go here, on the next payment that finishes; the row's shape is unchanged, `done`
   * beside it. */
  var CHANGE_KEY_KEEP_MS = 7 * 24 * 3600 * 1000;
  function dropChangeKey(ref) {
    var all = lockKeys(), now = Date.now(), changed = false;
    var id = ref ? 'change-' + ref : '';
    if (id && all[id] && typeof all[id] === 'object' && !(Number(all[id].done) > 0)) { all[id].done = now; changed = true; }
    Object.keys(all).forEach(function (k) {
      if (!/^change-/.test(k) || !all[k] || typeof all[k] !== 'object') return;
      var done = Number(all[k].done) || 0;
      if (done > 0 && now - done > CHANGE_KEY_KEEP_MS) { delete all[k]; changed = true; }
    });
    if (changed) save(LOCK_KEYS, all);
  }

  function changeKeyFor(id, unit) {
    if (!id) return '';
    var already = lockPubFor('change-' + id);
    if (already) return already;
    return takeLockKey('change-' + id, unitOf(unit) && unitOf(unit) !== 'sat' ? { unit: unitOf(unit) } : undefined);
  }

  function lockPubFor(id) {
    // and a till's request, whose key is the keeper's and is held on the request (08d-till.js)
    return lockPubOf(lockKeys()[id]) || tillRequestLock(id);
  }

  /* The private key for a request's lock, from the phone, or '' when this phone
   * never asked for one. Rejects only when the phone refuses.
   *
   * The public key the phone answers with is compared against the one the row
   * kept. That is the check that catches a row written under a seed which has
   * since been replaced: the index still exists, the phone still derives a key
   * at it, and it is a different key, which would fail at the mint with the
   * proofs already spent. */
  function lockPrivkey(id) {
    var one = lockKeys()[id];
    if (!one || typeof one !== 'object') return Promise.resolve('');
    // a row from before the derived keys: the key itself, and no phone involved
    if (typeof one.key === 'string' && /^[0-9a-f]{64}$/i.test(one.key)) return Promise.resolve(one.key);
    var pub = lockPubOf(one);
    if (!Number.isInteger(one.i) || one.i < 0 || !pub) return Promise.resolve('');
    return p2pkKeyAt(one.i, 60000).then(function (j) {
      var got = String((j && j.privkey) || '');
      if (!/^[0-9a-f]{64}$/i.test(got)) throw new Error('the phone’s lock key was not a key');
      if (String((j && j.pubkey) || '').toLowerCase() !== pub) {
        throw new Error('the phone derives a different key at index ' + one.i
          + ' than the one this request went out with; the seed is not the seed that made it');
      }
      return got.toLowerCase();
    });
  }

  /* Ecash that arrived and has not been claimed yet, written down before
   * anything is attempted with it.
   *
   * A payment delivered to this phone exists, for a moment, only as a string in
   * a local variable. If the claim fails — no network, the app closing, a timer
   * that died — that string goes and the money with it: the payer has already
   * let go of its copy, and proofs nobody holds are proofs nobody can spend.
   * 25 sats went that way once while a delayed redeem sat in a
   * setTimeout. Written first, tried second, cleared only once it is really in
   * the wallet, and retried on the next launch. */
  var UNCLAIMED = 'foxy.req.unclaimed';

  function unclaimed() {
    try { return JSON.parse(FoxyStore.getItem(UNCLAIMED) || '{}') || {}; }
    catch (e) { return {}; }
  }

  /* `trusted` marks the one kind of arrival this phone has not settled and
   * cannot settle: unlocked ecash taken while both phones were offline, on the
   * person's word that they trust the payer. Everything else here is either
   * locked to this phone or already swapped, so a failed claim is a hiccup. For
   * a trusted row a failed claim is the payer having taken their money back, and
   * the person who accepted it has to be told (claimUnclaimed). */
  /* The row already holding any of this token's pieces, or ''.
   *
   * By the pieces, not by the token's text or the name it was kept under: the
   * same change came over the link and was kept as `change-…`, and sixteen
   * seconds later was scanned off the other phone's screen and kept again as
   * `scan-…` — one payment, two rows, and a history that never
   * added up again. Offline there is no mint to say it
   * has seen these before, so this phone has to. */
  function heldAlready(token) {
    var tok = null;
    try { tok = FoxyWallet.tokenInfo(token); } catch (e) { tok = null; }
    if (!tok || !tok.proofs || !tok.proofs.length) return '';
    // (no prototype: a row piece whose secret is "toString" read as held for every token after it, neon MED-03)
    var mine = Object.create(null);
    tok.proofs.forEach(function (pr) { if (pr && pr.secret) mine[String(pr.secret)] = true; });
    var all = unclaimed();
    var hit = Object.keys(all).filter(function (id) {
      var row = all[id];
      if (!row || typeof row.token !== 'string') return false;
      var have = null;
      try { have = FoxyWallet.tokenInfo(row.token); } catch (e) { have = null; }
      return !!have && (have.proofs || []).some(function (pr) { return mine[String(pr.secret)]; });
    })[0];
    return hit || '';
  }

  /* `amount` is in the token's own unit (sats, or cents). The unit is read
   * from the token itself, never assumed: a row that said sat over dollar
   * ecash would count cents as sats in the balance (hard rule 3). `unit`,
   * when the caller names one, has to be the token's, or nothing is kept and
   * this throws (a payment to a dollar request that arrives in bitcoin is
   * refused, not filed under the wrong unit). A sat row also carries `sats`,
   * as every row did before units were kept. `extra`: fields of the caller's
   * own, copied onto the row (a card's payment kept with no route: `card`,
   * `cardKept`, `date`, 08a-flashcard.js). */
  function keepUnclaimed(id, token, amount, trusted, plain, unit, extra) {
    if (!id || !token) return;
    var info = null;
    try { info = FoxyWallet.tokenInfo(token); } catch (e) { info = null; }
    var u = unitOf(info && info.unit) || 'sat';
    if (unit && (unitOf(unit) || 'sat') !== u) {
      throw new Error('That ecash is in ' + balanceWord(u) + ', not ' + balanceWord(unit) + ', so it was not kept.');
    }
    var all = unclaimed();
    var n = Math.round(Number(amount) || 0);
    all[id] = { token: token, at: Date.now(), amount: n, unit: u };
    if (u === 'sat') all[id].sats = n;
    // which mint it is at, for the balance of that mint and no other (`unclaimedSats`)
    var at = unclaimedMint({ token: token });
    if (at) all[id].mint = at;
    if (trusted) all[id].trusted = true;
    // taken at another mint to be carried home: claimed as it is, not cut into small change
    if (plain) all[id].plain = true;
    if (extra && typeof extra === 'object') Object.keys(extra).forEach(function (k) { all[id][k] = extra[k]; });
    /* mustSave, and `_requestPaid` refuses the payment when it throws.
     *
     * The comment above this store is the whole reason it exists, and the write
     * it describes used to swallow its own refusal. With the store
     * full the payer was still answered 200, the sats were still written into
     * history and counted in the balance, and the only copy of the token was
     * still handed to a setTimeout — the loss that comment describes reached
     * through a full store instead of a backgrounded app. Refused, the payer
     * keeps their ecash and can pay again when there is room. */
    mustSave(UNCLAIMED, all);
  }

  /* Ecash that arrived and that no seed on this phone can open: still written
   * down, no longer counted as money in flight.
   *
   * `settling()` refuses a restore of different words while anything is waiting
   * here, because this seed is what opens it. A stranded entry is not waiting
   * for anything, and left counted it would refuse every restore for ever —
   * exactly the trap the locked-send carve-out was written for.
   * The token stays on disk: if the seed that opens it comes back, the next
   * connect claims it and the entry goes the ordinary way. */
  function strandUnclaimed(id) {
    var all = unclaimed();
    if (!all[id] || all[id].stranded) return;
    all[id].stranded = true;
    if (!save(UNCLAIMED, all)) {
      console.warn('[foxy] a payment nothing here can open could not be marked as stranded;'
        + ' it goes on holding the seed until a write lands');
    }
  }

  /* A payment waiting here that its mint said it could not verify (`notIssued`): ONE ANSWER, never the end of it (review
   * 2026-11-20, H1). Its row stays, and its lock key; the refusal is written on the row (`refusedNote`) and the mint's
   * keysets are read again for the next asking, which is the next walk (`claimUnclaimed`). Refused so over days
   * (`refusedLongEnough`), its pieces are set aside where the person can see them, out of the balance (`setAsideKeep`,
   * said by `_onSetAside` as a restore's are), and only then does the row go; its lock key stays, since the pieces kept
   * apart are locked to it. Where they cannot be kept apart (the store is full), the row stays, marked as not holding
   * the seed (`strandUnclaimed`). Resolves null; never rejects. */
  function unclaimedNotVerified(id, text, e) {
    var all = unclaimed();
    var row = all[id];
    if (!row) return Promise.resolve(null);
    var due = refusedNote(row, e);
    if (!save(UNCLAIMED, all)) console.warn('[foxy] a payment the mint could not verify could not be marked; it is asked again all the same');
    var info = null;
    try { info = FoxyWallet.tokenInfo(text || row.token); } catch (x) { info = null; }
    var mint = (info && info.mint) || unclaimedMint(row);
    if (!due || !info || !Array.isArray(info.proofs) || !info.proofs.length) {
      console.warn('[foxy] the mint could not verify a payment waiting here (' + String((e && (e.message || e.detail)) || e).slice(0, 80)
        + '); kept, refused ' + row.nv.n + ' time(s), and asked again with its keysets read again');
      return keysReadAgain(mint).then(function () { return null; });
    }
    var u = unitOf(info.unit) || recordUnit(row);
    var got = setAsideKeep(mint, u, info.proofs);
    if (!(got.added > 0) && got.left > 0) {
      strandUnclaimed(id);
      console.warn('[foxy] a payment its mint has refused as not verified for days could not be kept apart; it stays where it is');
      return Promise.resolve(null);
    }
    dropUnclaimed(id);
    // its entry: not money in the balance any more (the books, and the history card's audit), and said as not landed
    try { amendTx('req-' + id, { state: 'failed', settled: false, setAside: true }); } catch (x) {}
    console.warn('[foxy] a payment its mint has refused as not verified ' + row.nv.n + ' times since '
      + new Date(Number(row.nv.first) || Date.now()).toISOString() + ' is set aside, out of the balance, where it can be seen');
    if (got.added > 0 && typeof FoxyWallet._onSetAside === 'function') {
      try { FoxyWallet._onSetAside([{ host: hostOf(mint), mint: canonicalMint(String(mint || '')), unit: u, amount: got.added, left: got.left }]); } catch (x) {}
    }
    return Promise.resolve(null);
  }

  /* A waiting row this wallet refused as no mint's ecash CLAIM_TRIES_MOST times (`foxyNotEcash`, or signatures that do not
   * match the mint's keys): set aside (`unclaimedAside`). Only an answer counts. A claim begun and cut off (the page killed
   * or reloaded while the mint was slow) is no answer, and set a real payment aside for good (review R1); since the amount
   * check (`amountsIssued`) and the dividing splits, no row can freeze a claim either. Such a row is only asked after the
   * others (`claimUnclaimed`), so it holds up nothing. `claimTryBegin` before each claim, written first; `claimTryEnd`
   * after it, either way. */
  var CLAIM_TRIES_MOST = 3;
  // a row set aside is asked again this long after its last asking: it may be money after all
  var CLAIM_ASIDE_AGAIN_MS = 24 * 60 * 60 * 1000;
  function claimAsideDue(row) {
    var a = row && row.aside;
    if (!a) return true;
    var last = Number(a.tried) || Number(a.at) || 0;
    var now = Date.now();
    return !(last > 0 && last <= now && now - last < CLAIM_ASIDE_AGAIN_MS);
  }
  /* A waiting row its mint refused as not verified (`unclaimedNotVerified`, `refusedNote`'s `nv`) is asked again this long after
   * that refusal at the soonest: four askings still come within the three days `refusedLongEnough` sets it aside after. A clock
   * set back counts the time as gone. */
  var CLAIM_NV_AGAIN_MS = 12 * 60 * 60 * 1000;
  function claimNvDue(row) {
    var nv = row && row.nv;
    if (!nv || typeof nv !== 'object') return true;
    var last = Number(nv.last) || 0, now = Date.now();
    return !(last > 0 && last <= now && now - last < CLAIM_NV_AGAIN_MS);
  }
  /* Whether a row refused as not verified is asked again at the next walk all the same: one not marked `unproved` whose every
   * piece carries the mint's signature, proved here now (`mintSigned`). The 12 hours are for a forged post, which nothing here
   * can prove; a payment the mint signed is not a forgery, and its asking burns nothing its payer did not pay for. Making
   * that payment wait 12 hours on one "not verified" kept honest money out of the pile for half a day
   * (mint-answer-keeps A1, A3-A5). Any doubt waits: another mint's wallet not loaded, a unit's wallet not here, a token not read. */
  function claimNvProved(row) {
    if (!row || row.unproved || typeof row.token !== 'string') return false;
    var list = /** @type {Array<any>} */ ([]);
    try { list = (FoxyWallet.tokenInfo(row.token) || {}).proofs || []; } catch (e) { list = []; }
    if (!list.length) return false;
    var at = '', unit = 'sat', kw = null;
    try { at = canonicalMint(String(unclaimedMint(row) || '')); unit = recordUnit(row) || 'sat'; } catch (e) { return false; }
    try { kw = wallet && at === mintOf(wallet) ? (unit === 'sat' ? wallet : unitWalletNow(unit)) : null; } catch (e) { kw = null; }
    return mintSigned(kw, list);
  }
  /* Whether a waiting row's claim could be refused, and so takes the request rule's turn (`claimUnclaimed`): not a card's kept
   * payment (signed by the mint, its record settles it), not one taken on trust offline (its payer was there), and not one every
   * piece of which is locked to a key this phone holds a row for, alone and with no locktime (`onlyLockedTo`), with the mint's
   * signature proved here (`mintSigned`): nobody else can spend that. `at`, `unit`: where it is claimed. */
  function claimCanRefuse(row, text, at, unit) {
    if (!row || row.cardKept || row.trusted) return false;
    var info = null;
    try { info = FoxyWallet.tokenInfo(text); } catch (e) { info = null; }
    var list = (info && Array.isArray(info.proofs)) ? info.proofs : [];
    if (!list.length) return true;
    var ours = list.every(function (pr) {
      var to = '';
      try { to = String(lockedTo(pr) || ''); } catch (e) { to = ''; }
      return !!to && !!lockRowFor(to) && onlyLockedTo(pr, to);
    });
    if (!ours) return true;
    var kw = null;
    try { kw = wallet && canonicalMint(at) === mintOf(wallet) ? (unit === 'sat' ? wallet : unitWalletNow(unit)) : null; } catch (e) { kw = null; }
    return !mintSigned(kw, list);
  }
  function claimTryBegin(id) {
    var all = unclaimed(), row = all[id];
    if (!row || !claimAsideDue(row)) return false;
    if (row.aside) row.aside.tried = Date.now();
    var t = row.tries && typeof row.tries === 'object' ? row.tries : {};
    row.tries = { open: (Number(t.open) || 0) + 1, bad: Number(t.bad) || 0 };
    save(UNCLAIMED, all);
    return true;
  }
  function claimTryEnd(id, e) {
    var all = unclaimed(), row = all[id];
    if (!row) return;
    var no = !!e && (e.foxyNotEcash || badSignatures(e));
    var bad = (Number(row.tries && row.tries.bad) || 0) + (no ? 1 : 0);
    row.tries = { open: 0, bad: bad };
    save(UNCLAIMED, all);
    if (bad >= CLAIM_TRIES_MOST) unclaimedAside(id, 'refused ' + bad + ' times as ecash no mint issues (' + String((e && e.message) || e).slice(0, 80) + ')');
  }
  /* Out of the balance and of the seed's hold, and kept: its row and lock key stay, it is asked again each
   * CLAIM_ASIDE_AGAIN_MS (`claimAsideDue`), and its pieces are shown with the money set aside (`setAsideKeep`, said by
   * `_onSetAside`, as `unclaimedNotVerified` does). Its entry is said as not landed, never failed. */
  function unclaimedAside(id, why) {
    var all = unclaimed(), row = all[id];
    if (!row || row.aside) return;
    row.aside = { at: Date.now(), why: String(why || '').slice(0, 200) };
    row.stranded = true;
    if (!save(UNCLAIMED, all)) console.warn('[foxy] a waiting payment could not be marked as set aside; it is asked again');
    try { amendTx('req-' + id, { settled: false, setAside: true }); } catch (x) {}
    var info = null;
    try { info = FoxyWallet.tokenInfo(row.token); } catch (x) { info = null; }
    var mint = (info && info.mint) || unclaimedMint(row), u = (info && unitOf(info.unit)) || recordUnit(row);
    var got = info && Array.isArray(info.proofs) ? setAsideKeep(mint, u, info.proofs) : { added: 0, left: 0 };
    console.warn('[foxy] a waiting payment is set aside, out of the balance, and asked again in a day: ' + row.aside.why
      + (got.added > 0 ? '' : '; none of it can be read as money to show') + ' (foxy.req.unclaimed, ' + id + ')');
    if (got.added > 0 && typeof FoxyWallet._onSetAside === 'function') {
      try { FoxyWallet._onSetAside([{ host: hostOf(mint), mint: canonicalMint(String(mint || '')), unit: u, amount: got.added, left: got.left }]); } catch (x) {}
    }
  }
  /* Claimed after all: its pieces are no longer shown as set aside. */
  function unclaimedAsideBack(row) {
    var info = null;
    try { info = FoxyWallet.tokenInfo(row.token); } catch (x) { info = null; }
    if (!info || !Array.isArray(info.proofs)) return;
    var gone = {};
    info.proofs.forEach(function (p) { if (p && p.secret) gone[p.secret] = 1; });
    var n = 0, rows = setAsideRows();
    rows.forEach(function (r) { var k = r.proofs.length; r.proofs = r.proofs.filter(function (p) { return !(p && gone[p.secret]); }); n += k - r.proofs.length; });
    if (n) save(K.unprovedAside, rows.filter(function (r) { return r.proofs.length; }));
  }

  /* Whether a payment is still waiting on this wallet. `unclaimedSats` counts a
   * stranded one — it is on the books either way, and the person can see it —
   * but `settling()` does not hold the seed for it. */
  function unclaimedWaiting() {
    var all = unclaimed(), ids = Object.keys(all), n = 0;
    /* nor one `noHold` (`_requestPaid`): not both locked to this phone and proved, so not money only this seed opens; a forged one
     * held a restore of other words off for days */
    for (var i = 0; i < ids.length; i++) if (!(all[ids[i]] && (all[ids[i]].stranded || all[ids[i]].unproved || all[ids[i]].noHold))) n += 1;
    return n;
  }

  /* Sats that have arrived but are not swapped into this wallet's own secrets
   * yet. Counted as held, because they are: locked to a key only this phone
   * has, so the payer cannot take them back and nobody else can spend them.
   * What is left is a swap, and the swap is what waits. */
  /* Ecash that has arrived, is locked to this phone, and can be handed straight
   * on without a swap (`forwardLocked`).
   *
   * This is the answer to the question an offline market stall asks: money taken
   * this morning goes to the unclaimed store, counted in the balance and locked
   * to this phone — and a send reads the spendable pile, which that money is not
   * in. So it could not be spent until there was a route, however much of it had
   * arrived.
   *
   * NUT-11 with SIG_INPUTS is what makes it possible: a signature over the
   * inputs authorises the spend and says nothing about who creates the outputs,
   * so a proof this phone signs is one anybody can swap. Handing it on is
   * therefore a real payment, not an IOU.
   *
   * Each row is atomic here. A row is one token and `forwardLocked` signs it
   * whole, so a selection either uses all of a row or none of it. Rows already
   * handed on, rows for another mint, and rows nothing here can open are left
   * out: `[{ id, amount, sats, unit, token }]`, largest first.
   *
   * In one unit: `unit` ('sat' when not named, so every sat caller is as it
   * was), and only rows of that unit. A dollar row is never handed on in a
   * bitcoin payment, nor a bitcoin row in a dollar one. */
  function lockedPieces(unit) {
    var at = String(mintUrl || '').replace(/\/+$/, '');
    if (!at) return [];
    var want = unitOf(unit) || 'sat';
    var all = unclaimed();
    var out = [];
    Object.keys(all).forEach(function (id) {
      var row = all[id];
      if (!row || row.stranded || typeof row.token !== 'string' || !(amountOfRecord(row) > 0)) return;
      if (recordUnit(row) !== want) return;
      // swapped in already, its strike-off refused: the mint holds those pieces spent, and a payee handed them got nothing (neon MED-12)
      if (rowSwappedIn(row)) return;
      /* set aside as a row that cannot be claimed (`row.aside`, b31/crit-fixes' `unclaimedAside`): never handed on either. The field
       * is written only once that branch is merged; until then this reads nothing (review of b32/wallet, F7) */
      if (row.aside) return;
      var tok = null;
      try { tok = FoxyWallet.tokenInfo(row.token); } catch (e) { tok = null; }
      if (!tok || !tok.proofs || !tok.proofs.length) return;
      if (String(tok.mint || '').replace(/\/+$/, '') !== at) return;
      if ((unitOf(tok.unit) || 'sat') !== want) return;
      // locked, and locked whole: a mixed token cannot be handed on
      if (lockedProofs(tok.proofs).length !== tok.proofs.length) return;
      try { if (window.CashuTS && window.CashuTS.isP2PKSigAll
                && window.CashuTS.isP2PKSigAll(tok.proofs)) return; } catch (e) {}
      // and not already signed out once
      if (tok.proofs.some(function (pr) { return handedOn(pr.secret); })) return;
      // `proofs`: the pieces themselves, for the receiver's fee on them (`exactWithLocked`)
      var amt = amountOfRecord(row);
      var one = /** @type {any} */ ({ id: id, amount: amt, unit: want, token: row.token, proofs: tok.proofs });
      if (want === 'sat') one.sats = amt;
      out.push(one);
    });
    return out.sort(function (a, b) { return b.amount - a.amount; });
  }

  /* The same ecash, piece by piece.
   *
   * A row was all or nothing only because this code signed a token whole. The
   * lock is on each piece — NUT-11 puts the key in the piece's own secret and
   * the signature beside it — so a piece can be signed and handed on without
   * the others. That is what lets an offline phone holding one $10 payment
   * pay $3 with its own pieces instead of handing over all ten and waiting
   * for seven to come back.
   *
   * `[{ proof, row }]`: every piece of every row `lockedPieces` would offer,
   * and of a row that has already given some up — less any piece this phone
   * has signed away, which is the one thing that must never go out twice. */
  function lockedProofsFlat(unit) {
    var at = String(mintUrl || '').replace(/\/+$/, '');
    if (!at) return [];
    var want = unitOf(unit) || 'sat';
    var all = unclaimed();
    var out = [];
    Object.keys(all).forEach(function (id) {
      var row = all[id];
      if (!row || row.stranded || typeof row.token !== 'string' || !(amountOfRecord(row) > 0)) return;
      if (recordUnit(row) !== want) return;
      // swapped in already, its strike-off refused: the mint holds those pieces spent, and a payee handed them got nothing (neon MED-12)
      if (rowSwappedIn(row)) return;
      /* set aside as a row that cannot be claimed (`row.aside`, b31/crit-fixes' `unclaimedAside`): never handed on either. The field
       * is written only once that branch is merged; until then this reads nothing (review of b32/wallet, F7) */
      if (row.aside) return;
      var tok = null;
      try { tok = FoxyWallet.tokenInfo(row.token); } catch (e) { tok = null; }
      if (!tok || !tok.proofs || !tok.proofs.length) return;
      if (String(tok.mint || '').replace(/\/+$/, '') !== at) return;
      if ((unitOf(tok.unit) || 'sat') !== want) return;
      if (lockedProofs(tok.proofs).length !== tok.proofs.length) return;
      try { if (window.CashuTS && window.CashuTS.isP2PKSigAll
                && window.CashuTS.isP2PKSigAll(tok.proofs)) return; } catch (e) {}
      tok.proofs.forEach(function (pr) {
        if (!pr || !pr.secret || !(satsOf(pr.amount) > 0) || handedOn(pr.secret)) return;
        out.push({ proof: pr, row: id });
      });
    });
    return out;
  }

  /* These pieces have been signed away: off the rows they came from.
   *
   * A row that gave up every piece goes; one that gave up some is written
   * again with what is left, and remembers what it was worth whole so the
   * payment's entry in history can still say what arrived (`whole`). By the
   * pieces' secrets, not by the token's text, so it finds them whether the
   * row was handed on whole or in part. */
  function takeFromUnclaimed(proofs) {
    var gone = {};
    (proofs || []).forEach(function (pr) { if (pr && pr.secret) gone[String(pr.secret)] = true; });
    var all = unclaimed();
    var changed = false;
    Object.keys(all).forEach(function (id) {
      var row = all[id];
      if (!row || typeof row.token !== 'string') return;
      var tok = null;
      try { tok = FoxyWallet.tokenInfo(row.token); } catch (e) { tok = null; }
      if (!tok || !tok.proofs || !tok.proofs.length) return;
      var keep = tok.proofs.filter(function (pr) { return !gone[String(pr.secret)]; });
      if (keep.length === tok.proofs.length) return;
      changed = true;
      if (!keep.length) { delete all[id]; return; }
      // in the row's own unit: `whole`, `amount`, and `sats` only on a sat row
      if (!(row.whole > 0)) row.whole = amountOfRecord(row);
      row.token = encodeToken(tok.mint, keep, tok.unit || 'sat');
      row.amount = sumProofs(keep);
      if (recordUnit(row) === 'sat') row.sats = row.amount;
    });
    if (changed && !save(UNCLAIMED, all)) {
      console.warn('[foxy] could not take handed-on ecash off its row; the claim will leave those pieces out');
    }
    return changed;
  }

  /* A row's token without anything this phone has already signed away. A row
   * that could not be rewritten when its pieces went still names them, and
   * swapping it whole would be refused as already spent — and the row dropped,
   * with whatever it still held. '' when nothing is left. */
  function withoutHandedOn(text) {
    var tok = null;
    try { tok = FoxyWallet.tokenInfo(text); } catch (e) { tok = null; }
    if (!tok || !tok.proofs || !tok.proofs.length) return String(text || '');
    var keep = tok.proofs.filter(function (pr) { return !handedOn(pr.secret); });
    if (keep.length === tok.proofs.length) return String(text || '');
    if (!keep.length) return '';
    return encodeToken(tok.mint, keep, tok.unit || 'sat');
  }

  /* Whether this phone has already swapped a waiting row's pieces into its pile.
   *
   * A claimed row is struck off the list with a write the store may refuse, and the money is in the pile by then
   * (`dropUnclaimed`). Within the page that swapped it the row is left out of the balance as landed (`arrivingNow`),
   * but that is memory: after a relaunch the row was back on the list and counted again beside the pile, the same
   * payment twice until a later write happened to land. What this phone swaps in is noted by its pieces when it
   * lands (`noteTaken`), and the pieces a row would be claimed with are the token's less any handed on
   * (`withoutHandedOn`): when those are noted as taken, the row is the pile's. The decode is remembered by the token,
   * since a balance is asked for many times a second; the next claim pass lets such a row go (the mint calls its
   * pieces spent and `takenBefore` says by whom). */
  var unclaimedPieces = {};
  function rowSwappedIn(row) {
    var text = row && typeof row.token === 'string' ? row.token : '';
    if (!text) return false;
    var list = unclaimedPieces[text];
    if (list === undefined) {
      try { list = (FoxyWallet.tokenInfo(text) || {}).proofs || []; } catch (e) { list = []; }
      unclaimedPieces[text] = list;
    }
    var handed = handedList();
    var rest = list.filter(function (pr) { return pr && handed.indexOf(String(pr.secret || '')) < 0; });
    return rest.length > 0 && !!takenBefore(rest);
  }

  /* The mint a waiting payment is at: written on the row, and read from the
   * token for a row kept before that was. Remembered by the token, since a
   * balance is asked for many times a second and a token does not change. */
  var unclaimedMints = {};
  function unclaimedMint(row) {
    if (!row) return '';
    if (typeof row.mint === 'string' && row.mint) return canonicalMint(row.mint);
    var text = typeof row.token === 'string' ? row.token : '';
    if (!text) return '';
    if (unclaimedMints[text] !== undefined) return unclaimedMints[text];
    var at = '';
    try { at = canonicalMint(String((FoxyWallet.tokenInfo(text) || {}).mint || '')); } catch (e) { at = ''; }
    unclaimedMints[text] = at;
    return at;
  }

  /* What is waiting, in all — or, given a mint, what is waiting at that mint.
   *
   * The balance on screen is one mint's, and it added everything waiting at
   * every mint: 81 sats taken offline at one mint showed as part of the
   * balance at another, where 34 were all that could be spent. Another
   * phone showed 580 sats of one mint on another. A row whose mint
   * cannot be read is counted where the phone is, as it always was. */
  /* Sats only. A dollar row is counted in dollars (`unclaimedIn`), and a
   * figure is never added across units: before rows were per unit this
   * summed every row, and a dollar row would have added cents to sats. */
  /* How many wait unproved (`_requestPaid`'s `unproved`) at `at`: never counted in the balance, and said with no figure. */
  function unprovedCount(at) {
    var all = unclaimed(), here = at ? canonicalMint(String(at)) : '', n = 0;
    Object.keys(all).forEach(function (id) {
      var row = all[id];
      if (!row || !row.unproved || row.aside) return;
      if (here) { var m = unclaimedMint(row); if (m && m !== here) return; }
      n += 1;
    });
    return n;
  }
  function unclaimedSats(at) {
    return unclaimedIn('sat', at);
  }

  /* What is waiting in `unit`, in all or at one mint, in that unit. A row
   * with no unit is a sat row (they all were, once). */
  function unclaimedIn(unit, at) {
    var want = unitOf(unit) || 'sat';
    var all = unclaimed(), ids = Object.keys(all), total = 0;
    var here = at ? canonicalMint(String(at)) : '';
    for (var i = 0; i < ids.length; i++) {
      var row = all[ids[i]];
      if (!row || row.aside || recordUnit(row) !== want) continue;
      // one whose pieces nothing here has proved is not money until its swap is signed (`unproved`, `unprovedIn`)
      if (row.unproved) continue;
      // a payment being swapped in is counted as arriving (`arrivingIn`), or is in the pile already: not here as well
      if (arrivingNow && arrivingNow[ids[i]]) continue;
      // swapped in by this phone already, with its strike-off refused before a relaunch: the pile counts it
      if (rowSwappedIn(row)) continue;
      var n = amountOfRecord(row);
      if (!(n > 0)) continue;
      if (here) {
        var m = unclaimedMint(row);
        if (m && m !== here) continue;
      }
      total += n;
    }
    return total;
  }

  /* ---- till caps: what this phone takes with no route before it settles ----
   *
   * The owner's numbers (2026-10-16): $50 from one payer this phone does not
   * know, and $300 held in all, with a prompt at half of that ($150). Offline a
   * payment between phones is the risky kind ("when phone pays it's risky"),
   * and these bound how much of it one phone can be carrying when the route
   * comes back.
   *
   * Kept in sats, at the phone's last bitcoin price when the person set them
   * (SETTINGS › OFFLINE LIMITS › PER PERSON and TOTAL). Never set, each is its
   * dollar default at the phone's last price, worked out when it is asked, so
   * the default follows the price until somebody picks a figure.
   *
   * With no price at all (a phone that has never seen one) sats and dollars
   * cannot be added up, so each unit is held to its own figure: dollars to the
   * dollar figure, which needs no price ($50 and $300, or what was set, in the
   * cents it came to when it was set: `payerCents`, `holdCents`), and sats to
   * a figure set in sats, or to none when nothing was set (a default is a
   * dollar figure, and there is no price to make sats of it).
   *
   * What is counted is the unclaimed store: every payment this phone holds and
   * has not swapped in yet, in either unit (dollar rows at the last price),
   * less rows no seed here opens (`strandUnclaimed`), which are not money in
   * hand. A payment that has settled has left the store, so a payer whose
   * earlier payments settled is not counted again.
   *
   * By payer, the identity the payment carries: `from` (`payerTag`), which a
   * Foxy paying a phone that said it is offline puts on its question and its
   * payment. A payment that names none (an older Foxy, another wallet, a token
   * scanned off a screen) is counted with every other one that names none, as
   * one payer. Known contacts raise nothing: whether a payer is known is a hint
   * on a screen, never a larger cap (the design's rule).
   *
   * A card's payment counts toward what is held in all, and not toward any one
   * payer's cap ("when card pays, it's safe": the card proves its money and
   * signs it to this phone), so a card row (`card`) is left out of `payerHeld`. */
  var TILL_PAYER_CENTS = 5000;
  var TILL_HOLD_CENTS = 30000;
  // the highest bitcoin price Foxy believes, in dollars (`_rateFetch`, `lastPriceBack`): with none known, sats are counted at it
  var PRICE_TOP = 1000000;

  function tillStored() {
    var o = load(K.tillCaps, {});
    return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
  }

  // dollars (cents) as sats at the phone's last price, or 0 with none
  function lastRate() {
    var p = FoxyWallet.lastPrice();
    var r = Number(p && p.rate) || 0;
    return r > 0 ? r : 0;
  }
  // `r`: the price, read once by the caller (`lastRate`), so one question reads it once
  function centsAsSats(cents, r) {
    return r > 0 ? Math.round((Number(cents) || 0) / 100 / r * 1e8) : 0;
  }
  function satsAsCents(sats, r) {
    return r > 0 ? Math.round((Number(sats) || 0) / 1e8 * r * 100) : 0;
  }

  /* { payerSats, holdSats, promptSats, payerSet, holdSet, payerCents,
   * holdCents }: the sats figures 0 where there is none (no price and none
   * set), and then nothing in sats is held to it. The cents figures are what
   * dollars are held to when there is no price: with a price, the sats
   * figures at it; with none, the cents a set figure came to when it was set,
   * or the owner's dollars. */
  function tillCaps(rate) {
    var r = rate === undefined ? lastRate() : rate;
    var o = tillStored();
    var set = function (n) { return Number.isInteger(n) && n > 0; };
    var payer = set(o.payerSats) ? o.payerSats : centsAsSats(TILL_PAYER_CENTS, r);
    var hold = set(o.holdSats) ? o.holdSats : centsAsSats(TILL_HOLD_CENTS, r);
    var payerC = r > 0 ? satsAsCents(payer, r) : set(o.payerSats) && set(o.payerCents) ? o.payerCents : TILL_PAYER_CENTS;
    var holdC = r > 0 ? satsAsCents(hold, r) : set(o.holdSats) && set(o.holdCents) ? o.holdCents : TILL_HOLD_CENTS;
    return { payerSats: payer, holdSats: hold, promptSats: Math.floor(hold / 2),
             payerSet: set(o.payerSats), holdSet: set(o.holdSats),
             payerCents: payerC, holdCents: holdC };
  }

  /* One of them set, in sats ('payer' or 'hold'); null or 0 puts the default
   * back. Throws where the write does not land, so the screen can say so. */
  function setTillCap(which, sats) {
    var key = which === 'payer' ? 'payerSats' : which === 'hold' ? 'holdSats' : '';
    if (!key) throw new Error('No such setting.');
    var cKey = which === 'payer' ? 'payerCents' : 'holdCents';
    var o = tillStored();
    var n = Math.round(Number(sats) || 0);
    // and what it comes to in dollars now, for a later time with no price to say it (`tillCaps`)
    var c = satsAsCents(n, lastRate());
    if (n > 0) o[key] = n; else delete o[key];
    if (n > 0 && c > 0) o[cKey] = c; else delete o[cKey];
    mustSave(K.tillCaps, o);
    return tillCaps();
  }

  /* A row's worth in `m`, the unit it is counted in: with a price, in sats
   * ('sat'), a dollar row at the last price; with none, only a row in `m`
   * counts, in its own unit (sats and dollars cannot be added up with no
   * price, and each is held to its own figure, `tillCaps`). */
  function rowIn(row, r, m) {
    var n = amountOfRecord(row);
    if (!(n > 0)) return 0;
    var u = recordUnit(row) === 'usd' ? 'usd' : 'sat';
    if (r > 0) return u === 'usd' ? centsAsSats(n, r) : n;
    return u === (m === 'usd' ? 'usd' : 'sat') ? n : 0;
  }

  /* What this phone holds and has not settled: every row of the unclaimed
   * store, in both units, in sats; with no price, the rows in `m` alone, in
   * that unit (sats when `m` is not said). */
  function unsettledHeld(rate, m) {
    var r = rate === undefined ? lastRate() : rate;
    var all = unclaimed(), total = 0;
    Object.keys(all).forEach(function (id) {
      var row = all[id];
      if (!row || row.stranded) return;
      total += rowIn(row, r, m);
    });
    return total;
  }

  /* What one payer has handed this phone and is not settled, in sats. `who`
   * is their `from`, or '' for every payment that named none. Rows written
   * before payers were kept say nothing about who paid and are not counted
   * here (they are in `unsettledHeld`); nor is a card's. */
  function payerHeld(who, rate, m) {
    var r = rate === undefined ? lastRate() : rate;
    var all = unclaimed(), total = 0, want = String(who || '');
    Object.keys(all).forEach(function (id) {
      var row = all[id];
      if (!row || row.stranded || row.card || typeof row.payer !== 'string') return;
      if (row.payer !== want) return;
      total += rowIn(row, r, m);
    });
    return total;
  }

  // the shape a payer's identity has to have, or it is none
  function payerIdOf(v) {
    return (typeof v === 'string' && /^[0-9a-f]{16}$/.test(v)) ? v : '';
  }

  /* This phone's identity as a payer, to one receiver: sixteen hex characters
   * of a hash of a secret this phone makes once and keeps (32 random bytes,
   * nothing about the seed, the mint or the person) and that receiver's own
   * till tag (`tillTag`, from its tap offer). So one receiver sees the same
   * name from this payer every time, and can count it (`tillRefusal`), while
   * two receivers see two names that cannot be joined: a phone that says it
   * is offline only to collect names learns one that means nothing anywhere
   * else. (Two receivers that agree to show the same till tag see the same
   * name; that is as much as two shops sharing everything always learn.)
   * '' when the receiver gave no till tag: then nothing is named, and the
   * payment is counted with every other that names none. */
  function payerTag(till) {
    var t = payerIdOf(till);
    if (!t) return '';
    var secret = '';
    try { secret = String(FoxyStore.getItem(K.payerTag) || ''); } catch (e) { secret = ''; }
    if (!/^[0-9a-f]{64}$/.test(secret)) {
      var b = new Uint8Array(32);
      (window.crypto || window.msCrypto).getRandomValues(b);
      secret = hexOf(b);
      try { FoxyStore.setItem(K.payerTag, secret); } catch (e2) {}
    }
    var bytes = Array.prototype.slice.call(new TextEncoder().encode('foxy/payer/' + secret + '/' + t));
    return hexOf(sha256(bytes)).slice(0, 16);
  }

  /* The room for the text of one "ask first" question over the tap: one
   * sealed message of TapCrypto's `resultSize` (256 bytes), four of them its
   * length (`askFirst`). */
  var TAP_ASK_ROOM = 252;
  function utf8Length(t) { return new TextEncoder().encode(String(t)).length; }

  /* This phone's own till tag, as a receiver: sixteen random hex characters,
   * made once and kept, put on its tap offer only while it has no route
   * (26d-tap.js), so a payer can name itself to it and to no other
   * (`payerTag`). */
  function tillTag() {
    var have = '';
    try { have = String(FoxyStore.getItem(K.tillTag) || ''); } catch (e) { have = ''; }
    if (payerIdOf(have)) return have;
    var b = new Uint8Array(8);
    (window.crypto || window.msCrypto).getRandomValues(b);
    var made = hexOf(b);
    try { FoxyStore.setItem(K.tillTag, made); } catch (e2) {}
    return made;
  }

  /* Why this phone, with no route, cannot take `amount` (in `unit`) from
   * `who`, or ''. One sentence, said to the payer before they make anything
   * (`answerIntent`), or before a card is asked for anything. `card`: a card's
   * payment, held to the total and not to a payer's cap. Asked only with no
   * route: a phone that can settle at once is carrying nothing. */
  function tillRefusal(amount, unit, who, card) {
    // (and while the mint switched to has not answered, which settles nothing either: `mintPending`, review p4)
    if (routeOpen() && !mintPendingNow()) return '';
    // the price once, for every figure in this question
    var r = lastRate();
    var caps = tillCaps(r);
    var n = Math.round(Number(amount) || 0);
    var u = (unitOf(unit) || 'sat') === 'usd' ? 'usd' : 'sat';
    /* Counted in sats with a price; with none, in the payment's own unit,
     * against that unit's figures (`tillCaps`): a dollar figure needs no price. */
    var m = r > 0 ? 'sat' : u;
    var amt = (r > 0 && u === 'usd') ? centsAsSats(n, r) : n;
    if (!(amt > 0)) return '';
    var holdCap = m === 'usd' ? caps.holdCents : caps.holdSats;
    var payerCap = m === 'usd' ? caps.payerCents : caps.payerSats;
    /* No figure to hold sats to (no bitcoin price ever known, and none set in sats): the dollar defaults, read at the
     * highest price Foxy believes (`PRICE_TOP`, the sane band's top), so the fewest sats they could be. Sats were held to
     * no cap at all (POS-M4); now never to more than the defaults' dollars, whatever the price turns out to be. */
    if (m === 'sat' && !(holdCap > 0)) holdCap = centsAsSats(TILL_HOLD_CENTS, PRICE_TOP);
    if (m === 'sat' && !(payerCap > 0)) payerCap = centsAsSats(TILL_PAYER_CENTS, PRICE_TOP);
    var held = unsettledHeld(r, m);
    if (holdCap > 0 && held + amt > holdCap) {
      console.warn('[foxy] till cap: ' + (held + amt) + ' ' + m + ' would be held unsettled, over ' + holdCap + '; refused');
      return 'This phone is holding ' + tillMoney(holdCap, r, m) + ' of payments that are not settled yet, so it cannot take more until it connects.';
    }
    var theirs = card ? 0 : payerHeld(who, r, m);
    if (!card && payerCap > 0 && theirs + amt > payerCap) {
      console.warn('[foxy] till cap: one payer would have ' + (theirs + amt) + ' ' + m + ' unsettled here, over ' + payerCap + '; refused');
      return 'This phone takes up to ' + tillMoney(payerCap, r, m) + ' from one payer while it is offline, so it cannot take this until it connects.';
    }
    return '';
  }

  /* A cap as a person reads it: dollars at the last price, or sats with none;
   * a figure counted in dollars (`m`, with no price) is said in dollars. */
  function tillMoney(n, r, m) {
    if (m === 'usd') return moneyWords(n, 'usd');
    var c = satsAsCents(n, r);
    return c > 0 ? moneyWords(c, 'usd') : moneyWords(n, 'sat');
  }

  /* The receive screen's notice: '' under the prompt, 'prompt' at it, 'full'
   * at the cap; with what is held, in sats and in cents at the last price. */
  function tillNotice() {
    var r = lastRate();
    var caps = tillCaps(r);
    var levelOf = function (held, cap) {
      return cap > 0 && held >= cap ? 2 : cap > 0 && held >= Math.floor(cap / 2) ? 1 : 0;
    };
    var words = ['', 'prompt', 'full'];
    if (r > 0) {
      var held = unsettledHeld(r);
      return { level: words[levelOf(held, caps.holdSats)], heldSats: held, heldCents: satsAsCents(held, r), caps: caps };
    }
    /* No price: each unit against its own figure, and the one further along
     * is the one said (dollars, when both are as far). */
    var heldC = unsettledHeld(r, 'usd');
    var heldS = unsettledHeld(r, 'sat');
    var lc = levelOf(heldC, caps.holdCents), ls = levelOf(heldS, caps.holdSats);
    return ls > lc ? { level: words[ls], heldSats: heldS, heldCents: 0, caps: caps }
                   : { level: words[lc], heldSats: 0, heldCents: lc ? heldC : 0, caps: caps };
  }

  /* ---- money arriving ------------------------------------------------------
   *
   * A payment that has been accepted (PAID is on the screen) and whose swap at
   * the mint has not landed yet. For the few seconds of the proof check and the
   * swap, a phone in testing showed a balance of nought behind PAID and an audit
   * a whole payment out ("balance 0, off by -1216"): the money was on its way
   * in and the screens had nowhere to put it. Now it has a bucket of its own:
   *
   *   arriving   from the moment the payment is taken until its swap lands.
   *              Counted in the balance (`balanceSats`, `balanceOf`), and not
   *              also as kept: its row on the unclaimed list is left out of
   *              `unclaimedIn` while it is arriving.
   *   landed     the swap's pieces are in the pile. Counted there and nowhere
   *              else, until the row is struck off (`dropUnclaimed`).
   *   let go     the swap failed: the row is kept, and counted as kept, exactly
   *              as it was before any of this.
   *
   * In memory only. The row on disk is the money; this only says where it is
   * counted for the moment. A page killed between PAID and the swap starts with
   * nothing arriving and the token back on the kept list, to be claimed on the
   * next connect as ever.
   *
   * `holds` counts the claims under way for one payment: the request's own and
   * a late claim walking the list can both be swapping it, and the money is
   * arriving until the last of them has finished. */
  var arrivingNow = /** @type {Object<string, any>} */ ({});

  function arrivingSay() {
    if (typeof FoxyWallet._onArriving !== 'function') return;
    try { FoxyWallet._onArriving(); } catch (e) { console.warn('[foxy] arriving watcher:', e && e.message); }
  }

  /* `what`: { amount, unit, mint, hash }. `amount` is what the balance counts
   * for it while it arrives, in its unit: the payment less the mint's fee for
   * the swap, with any change going back still in it (`changeLeavingIn` takes
   * that off, as it does for a kept row). */
  function arrivingHold(id, what) {
    if (!id) return;
    var one = arrivingNow[id];
    if (one) { one.holds += 1; return; }
    var w = what || {};
    arrivingNow[id] = {
      amount: Math.max(0, Math.round(satsOf(w.amount) || 0)),
      unit: unitOf(w.unit) || 'sat',
      mint: canonicalMint(String(w.mint || mintUrl || '')),
      hash: String(w.hash || ('req-' + id)),
      holds: 1, landed: false, at: Date.now(),
    };
    console.log('[foxy] arriving: ' + moneyWords(arrivingNow[id].amount, arrivingNow[id].unit)
      + ' is being swapped in; counted as arriving until it lands');
    arrivingSay();
  }

  // the swap's pieces are in the pile: counted there from now on
  function arrivingLand(id) {
    var one = id ? arrivingNow[id] : null;
    if (!one || one.landed) return;
    one.landed = true;
    foundLandedSay(one.unit, one.amount);
    arrivingSay();
  }

  /* One claim of it has finished, whichever way. When it was the last: a payment
   * that landed is the pile's, and its row goes when it is struck off; one that
   * did not land is kept again, counted on its row as before. */
  function arrivingLetGo(id) {
    var one = id ? arrivingNow[id] : null;
    if (!one) return;
    one.holds -= 1;
    if (one.holds > 0) return;
    // landed, with its row still on the list (a strike-off that could not be written): the pile counts it, the row does not
    if (one.landed && unclaimed()[id]) { one.holds = 0; arrivingSay(); return; }
    delete arrivingNow[id];
    if (!one.landed) console.log('[foxy] arriving: the swap did not land; ' + moneyWords(one.amount, one.unit) + ' is kept as before');
    arrivingSay();
  }

  /* ---- money found, not yet arriving (Build 34, home's MONEY FOUND) ----------
   *
   * An invoice the open's sweep found PAID at the mint, from that answer until its claim has finished, whichever way.
   * Only said, never counted: nothing here is in a balance, an audit or a record, and a page killed meanwhile starts with
   * nothing found (the sweep asks again). Home shows it as MONEY FOUND with its amount (`moneyFound`). `amount` 0 is a
   * payment whose amount this phone does not know ("Money may be waiting."). */
  var foundNow = /** @type {Object<string, any>} */ ({});
  /* How many found or arriving payments have landed in this page's life (only counted up): home holds MONEY FOUND a moment
   * after money lands, for its RECEIVED to come up over it, and not when what it showed came to nothing (a failed claim). */
  var foundLandedN = 0;
  // and what they brought, by unit: home's hold says only what landed, never an amount that came to nothing (review N2)
  var foundLandedAmt = { sat: 0, usd: 0 };
  function foundLandedSay(unit, amount) {
    foundLandedN += 1;
    var u = unitOf(unit) || 'sat', n = Math.max(0, Math.round(satsOf(amount) || 0));
    if (u === 'sat' || u === 'usd') foundLandedAmt[u] += n;
  }

  function foundHold(id, what) {
    if (!id) return;
    var w = what || {};
    foundNow[id] = { amount: Math.max(0, Math.round(satsOf(w.amount) || 0)), unit: unitOf(w.unit) || 'sat', at: Date.now() };
    arrivingSay();
  }

  // `landed`: its claim brought the money in (counted for home's hold, `foundLandedN`); false or none, it came to nothing
  function foundLetGo(id, landed) {
    if (!id || !foundNow[id]) return;
    var one = foundNow[id];
    delete foundNow[id];
    if (landed === true) foundLandedSay(one.unit, one.amount);
    arrivingSay();
  }

  /* What home's MONEY FOUND says: money this open will collect, at every mint, not yet landed. Arriving (taken, its swap
   * under way: proved, counted in the balance) and found (an invoice the mint says is paid, being claimed). `unknown`:
   * how many found with no amount known. */
  function moneyFound() {
    var out = { sat: arrivingIn('sat', ''), usd: arrivingIn('usd', ''), unknown: 0, landed: foundLandedN,
      landedSat: foundLandedAmt.sat, landedUsd: foundLandedAmt.usd };
    Object.keys(foundNow).forEach(function (id) {
      var one = foundNow[id];
      if (!one) return;
      if (!(one.amount > 0)) { out.unknown += 1; return; }
      if (one.unit === 'usd') out.usd += one.amount; else if (one.unit === 'sat') out.sat += one.amount;
    });
    /* And what the 6-hour wake collected and nobody has been told of yet (08t-prepared-collect.js `foxy.new.collected`): in the
     * pile already, said as MONEY FOUND until the open's sweep tells it (RECEIVED, `prepToldTake`). Not twice where the walk
     * is finding the same invoice (`quote:` in `foundNow`). */
    var told = load(PREP_TOLD_KEY, []);
    (Array.isArray(told) ? told : []).forEach(function (x) {
      if (!x || !x.quote || foundNow['quote:' + x.quote]) return;
      var n = Math.max(0, Math.round(+x.n || 0));
      if (!(n > 0)) { out.unknown += 1; return; }
      if (x.unit === 'usd') out.usd += n; else out.sat += n;
    });
    return out;
  }

  // the row is struck off: nothing is left to say about where it is counted
  function arrivingRowGone(id) {
    var one = id ? arrivingNow[id] : null;
    if (one && one.landed && one.holds <= 0) delete arrivingNow[id];
  }

  /* What is arriving in `unit`, at one mint (or every mint), not yet landed:
   * [{ id, hash, amount, gross, unit, mint }]. `gross` is what the balance adds
   * for it; `amount` is its share of the balance, less change for it that is
   * about to go back (`holdChange`, which the balance takes off as a whole):
   * the figure its history entry says, and the one the audit sets aside. */
  function arrivingList(unit, at) {
    var want = unitOf(unit) || 'sat';
    var here = at ? canonicalMint(String(at)) : '';
    return Object.keys(arrivingNow).filter(function (id) {
      var one = arrivingNow[id];
      return one && !one.landed && one.unit === want && (!here || !one.mint || one.mint === here);
    }).map(function (id) {
      var one = arrivingNow[id];
      var back = changeLeaving[one.hash];
      var leaving = (back && recordUnit(back) === one.unit) ? Math.max(0, Math.round(satsOf(back.amount) || 0)) : 0;
      return { id: id, hash: one.hash, amount: Math.max(0, one.amount - leaving), gross: one.amount, unit: one.unit, mint: one.mint };
    });
  }

  // what the balance adds for money arriving in `unit` (change going back is taken off it with the rest, `changeLeavingIn`)
  function arrivingGross(unit, at) {
    return arrivingList(unit, at).reduce(function (n, one) { return n + one.gross; }, 0);
  }

  // its share of the balance, as its entries say it
  function arrivingIn(unit, at) {
    return arrivingList(unit, at).reduce(function (n, one) { return n + one.amount; }, 0);
  }

  /* `save`, not `mustSave`, and a refusal only logged: this runs *after* the
   * proofs are in the pile, which inverts the rule above. A throw here would
   * turn a receive that worked into a failure — the claim's rejection answers
   * the payer 422 — for money the mint has already handed over. What a refused
   * drop costs is a stale row: `unclaimedSats` leaves it out once its pieces
   * are in the pile (`rowSwappedIn`), and `claimUnclaimed` tries a token the
   * mint has taken and drops it on "already spent". `save` rather than a bare try, so a store a newer Foxy
   * wrote is still left alone (storageNewer). */
  /* Secrets this phone has signed and given away.
   *
   * Signing a locked proof makes it spendable by whoever holds the signature, so
   * handing the same one to two people is a double-spend with this phone's name on
   * it — the second person loses. The list is the guard, and it is `mustSave` for
   * the same reason the unclaimed store is: a note that does not land would let
   * exactly that happen.
   *
   * Bounded as the in-flight lists are (`boundedRows`: 200 entries or 256 KB). It
   * was cut to its last 200 on every write, oldest first, and the oldest are
   * exactly the ones whose row may still name them: a piece handed on while its
   * row could not be rewritten (`takeFromUnclaimed`) stays in that row's token,
   * and once its secret fell off the end the phone offered it again and handed it
   * to a second person.
   *
   *   holds money  a secret some row on the unclaimed list still names. Dropped,
   *                this phone would offer that piece again (`lockedPieces`,
   *                `lockedProofsFlat`) and claim it (`withoutHandedOn`). Never
   *                let go here.
   *   settled      a secret no waiting row names: the piece is off every row,
   *                so nothing on this phone can offer it again. What is left is
   *                the same ecash arriving a second time, and that is refused by
   *                the mint rather than here, which is a worse message but not a
   *                worse outcome. These go first, oldest first.
   *
   * A hand-on that would need more room than letting settled entries go can make
   * is refused before anything is signed (`handedRoom`). An entry written once
   * the token exists is never refused for room: it is written, over the bound if
   * it has to be. */
  var HANDED = 'foxy.req.handedon';

  function handedList() {
    try { var l = JSON.parse(FoxyStore.getItem(HANDED) || '[]'); return Array.isArray(l) ? l : []; }
    catch (e) { return []; }
  }

  function handedOn(secret) {
    return handedList().indexOf(String(secret || '')) >= 0;
  }

  // the secrets every row on the unclaimed list still names, read once for a whole pass over the handed-on list
  function namedByRows() {
    var named = {};
    var all = unclaimed();
    Object.keys(all).forEach(function (id) {
      var row = all[id];
      if (!row || typeof row.token !== 'string') return;
      var tok = null;
      try { tok = FoxyWallet.tokenInfo(row.token); } catch (e) { tok = null; }
      ((tok && tok.proofs) || []).forEach(function (pr) { if (pr && pr.secret) named[String(pr.secret)] = true; });
    });
    return named;
  }

  var HANDED_SAY = function (n) {
    return n + ' pieces of ecash this phone handed on are still on payments waiting to be claimed, and Foxy keeps the '
      + 'only note that stops each going out twice. It will not hand on more until some of them have been claimed: '
      + 'connect, let them finish, and try again.';
  };

  /* Room on the list for `count` more, or the refusal `boundedRows` gives (`inFlightFull`, `unsent`), before anything
   * is signed. Asks only: nothing is written. */
  function handedRoom(count) {
    var n = Math.max(0, Math.round(Number(count) || 0));
    if (!n) return;
    var named = namedByRows();
    var l = handedList().slice();
    var room = {};
    for (var i = 0; i < n; i++) { var k = '\u0000room-' + i; room[k] = true; l.push(k); }
    boundedRows(l, true, function (sec) { return !room[sec] && !named[String(sec)]; }, true, 'pieces handed on', function () {
      // (what is left once the settled ones are let go, less the room asked for)
      return HANDED_SAY(l.filter(function (sec) { return !room[sec]; }).length);
    });
  }

  // how many pieces the rows of a hand-on carry, for `handedRoom`
  function piecesOfRows(rows) {
    return (rows || []).reduce(function (n, row) {
      var tok = null;
      try { tok = FoxyWallet.tokenInfo(String((row && row.token) || '')); } catch (e) { tok = null; }
      return n + (((tok && tok.proofs) || []).length);
    }, 0);
  }

  function rememberHandedOn(proofs) {
    var all = handedList();
    (proofs || []).forEach(function (pr) {
      var sec = String((pr && pr.secret) || '');
      if (sec && all.indexOf(sec) < 0) all.push(sec);
    });
    // the token is written by now: settled entries let go to make room, and nothing refused (`handedRoom` asked first)
    var named = namedByRows();
    all = boundedRows(all, false, function (sec) { return !named[String(sec)]; }, false, 'pieces handed on');
    mustSave(HANDED, all);
  }

  /* The unclaimed row holding exactly this token, gone.
   *
   * `dropUnclaimed` wants the request id, and whoever hands a token on has the
   * token rather than the id — a payment that arrived and was never claimed can be
   * pasted in long after nobody remembers which request it belonged to. */
  function dropUnclaimedByToken(text) {
    var want = String(text || '');
    var all = unclaimed();
    var hit = Object.keys(all).filter(function (id) { return all[id] && all[id].token === want; });
    if (!hit.length) return false;
    hit.forEach(function (id) { delete all[id]; });
    if (!save(UNCLAIMED, all)) {
      console.warn('[foxy] could not clear the unclaimed row for ecash handed on');
    }
    return true;
  }

  /* Change, when somebody paid more than they were asked for.
   *
   * It happens because a payer with no route cannot swap: they can only hand over
   * pieces they already hold, so an amount their pile cannot make exactly is paid
   * by handing over more. The difference comes back here.
   *
   * Only over Bluetooth, and only while that link is open. An onion payment has no
   * link to answer on — by the time this runs the payer may be anywhere — and a
   * payer who could reach an onion could have swapped to the exact amount in the
   * first place, so the case does not arise.
   *
   * It lives here rather than beside `_requestPaid` because `openRequests` does,
   * and what was asked for is the whole question.
   *
   * Nothing here throws into the caller and nothing is awaited by it. The payment
   * has been taken and answered 200 by the time this runs, and a failure to hand
   * change back must not unwind that. When it fails the payer is owed, which is a
   * thing two people standing together can settle; a payment that half-happened is
   * not. The change token is written into history by `sendToken` either way, so an
   * undelivered one is on the token screen rather than lost. */
  /* How much of this payment is change going straight back out: 0 for every
   * ordinary one.
   *
   * Asked by `changeBack`, which hands it over, and by `_requestPaid`, which has
   * to know what this phone is actually keeping before it writes the entry and
   * tells the screen. Both used the gross and the receiver was shown 4 sats for a
   * 3-sat sale, on both phones. One function, so the figure on the
   * screen and the money that stays can never disagree. */
  /* What the mint adds to a token of `sats` so the phone that takes it is not
   * out of pocket for taking it (cashu-ts `includeFees`): the fee on the
   * pieces the amount is cut into, and on the pieces that fee is cut into. */
  function tokenFeeFor(w, sats) {
    var bits = function (n) { return String(Math.max(0, Math.round(n)).toString(2)).split('1').length - 1; };
    var n = Math.round(Number(sats) || 0);
    if (!(n > 0)) return 0;
    var fee = feeForInputs(w, bits(n));
    for (var i = 0; i < 8 && fee > 0; i++) {
      if (feeForInputs(w, bits(n) + bits(fee)) <= fee) break;
      fee += 1;
    }
    return fee;
  }

  /* How much change goes back, of `owed` sats paid over what was asked.
   *
   * All of it at a mint that charges nothing. At one that does, making the
   * change spends a piece and the token carries the fee for taking it, and
   * both come out of the change: the person who paid over pays for getting
   * it back, and the receiver keeps exactly what it asked for. Nought when
   * that leaves nothing — an overpayment of a sat or two at 150 ppk — and
   * then no change is made at all: sending it would cost more than it is.
   *
   * Both phones ask this, of the same mint's fees, and get the same answer:
   * the payer knows from it whether change is coming, so nothing has to
   * cross the link to say none is. */
  function changeFor(w, owed) {
    var n = Math.round(Number(owed) || 0);
    if (!(n > 0) || !w) return 0;
    var spend = feeForInputs(w, 1);
    for (var x = n - spend; x > 0; x--) {
      if (x + tokenFeeFor(w, x) + spend <= n) return x;
    }
    return 0;
  }

  /* The same, for the phone that is about to make it: what goes back given
   * the pieces it would actually spend making it.
   *
   * `changeFor` is the sum both phones can do, and it counts one piece
   * spent. A receiver whose pile is small change spends several, and the
   * difference came out of what it had asked for: 300 asked, 299 kept
   * (offline-cross-scenarios.js `over-cut`). So the amount is taken down
   * until what leaves — the change, the fee it carries and the fee on the
   * pieces that go in — is no more than what was paid over. It never says
   * nought where `changeFor` says something: the payer is waiting for it,
   * and then the difference is this phone's, on its entry. */
  /* `unit`: the pile the change is made from, and `w` that unit's wallet
   * (sats when not named). */
  function changeFromPile(w, owed, unit) {
    var most = changeFor(w, owed);
    if (!(most > 0)) return 0;
    var n = Math.round(Number(owed) || 0);
    var pile = [];
    try { pile = proofs(mintOf(w), unitOf(unit) || 'sat').filter(function (p) { return p && p.secret && !lockedTo(p); }); } catch (e) { pile = []; }
    var bits = function (v) { return String(Math.max(0, v).toString(2)).split('1').length - 1; };
    for (var x = most; x > 0; x--) {
      var out = x + tokenFeeFor(w, x);
      var spend = null;
      // one piece that covers it, as a locked send takes when it can (`sendToken`, oneIn)
      var slack = feeForInputs(w, bits(x) + 4);
      for (var i = 0; i < pile.length && spend === null; i++) {
        if (satsOf(pile[i].amount) - swapFeeFor(w, [pile[i]]) >= x + slack) spend = swapFeeFor(w, [pile[i]]);
      }
      if (spend === null) {
        try {
          var sel = w.selectProofsToSend(pile, out, true);
          var picked = (sel && sel.send) || [];
          if (picked.length) spend = swapFeeFor(w, picked);
        } catch (e2) { spend = null; }
      }
      if (spend === null) return most;
      if (out + spend <= n) return x;
    }
    return most;
  }

  /* ---- change on its way back, out of what this phone says it has --------
   *
   * An offline payer with no exact pieces pays with a larger one, and the
   * receiver hands the difference back. The entry is written at what stays
   * (`kept`) the moment the payment lands; the pieces say the whole of it until
   * the swap that makes the change has run, two to six seconds later. For
   * those seconds the balance was the payment plus its change, and the books
   * were out by the change: a phone paid 100 with a 128 piece showed the 28
   * it was about to give away, and DOES NOT ADD UP to anybody who opened the
   * history card just then.
   *
   * So what is going back is set aside from the start. Held by the payment's
   * own entry, in memory only: a page that dies in those seconds comes back
   * holding the lot, which is the truth, and the change's own record puts it
   * right (`repairOwedChange`, the swap record's `pay`). Let go at the instant
   * the pieces leave the pile (`sendToken`), or when no change is going to be
   * made after all and this phone keeps the lot. */
  var changeLeaving = {};

  /* `amount` in `unit` (sats when not named): change going back is in the
   * unit of the payment it is the rest of. */
  function holdChange(hash, amount, at, unit) {
    var n = Math.round(Number(amount) || 0);
    if (!hash || !(n > 0)) return;
    changeLeaving[hash] = { amount: n, unit: unitOf(unit) || 'sat', mint: canonicalMint(String(at || mintUrl || '')) };
  }

  /* Idempotent: every way out of making change calls it, and only one of
   * them is the one that had anything to let go. */
  function changeHoldOver(hash) {
    if (hash && changeLeaving[hash]) delete changeLeaving[hash];
  }

  function changeLeavingSats(at) {
    return changeLeavingIn('sat', at);
  }

  // in one unit: change going back in dollars is never taken off the sats
  function changeLeavingIn(unit, at) {
    var want = unitOf(unit) || 'sat';
    var here = at ? canonicalMint(String(at)) : '', total = 0;
    Object.keys(changeLeaving).forEach(function (k) {
      var one = changeLeaving[k];
      if (recordUnit(one) !== want) return;
      if (!here || !one.mint || one.mint === here) total += one.amount;
    });
    return total;
  }

  /* In the payment's own unit (`p.unit`, `p.amount`): change on a dollar
   * payment is cents, and its fees are the dollar keyset's. */
  function changeOwed(p, over) {
    if (over !== 'tap') return 0;
    var asked = Number(p.asked);
    var paid = amountOfRecord(p);
    if (!(asked > 0) || !(paid > asked)) return 0;
    /* Only what will really go back. With no route there is nothing to swap
     * with, and with no key from the payer there is nothing to lock it to — in
     * both cases this phone keeps the lot and the entry should say so. Nor while the mint this phone has just
     * switched to has not answered (`mintPending`): that is no route to swap with either. */
    if (!routeOpen() || mintPendingNow() || !p.changeTo) return 0;
    /* Less this mint's input fee on the pieces that came. A payer with no
     * route pays the amount plus that fee on purpose, so the receiver nets
     * what it asked (readPayment); treating the fee as an overpayment made
     * 8 sats of change for the 8 sats of fee, the receiver was 8 short, and
     * the payer was sent to scan a code for money it had meant to pay (seen
     * across mints). */
    var owed = Math.max(0, paid - asked - (Number(p.inFee) || 0));
    // too little to be worth sending back stays, and the entry says what stayed
    return changeFor(feeWalletFor(p.unit), owed) > 0 ? owed : 0;
  }

  /* Change that was made and not handed over, kept on the payment it is the
   * rest of. `handed: 'tap'` is what takes RECLAIM off the entry: the token is
   * locked to the payer, so it is theirs to take and nobody's to take back. */
  function owedChangeOnEntry(hash, token) {
    try {
      FoxyWallet.tag(hash, { token: String(token || ''), handed: 'tap', owedChange: true });
      amendTx(hash, { changeState: 'not handed' });
    } catch (e) {
      console.warn('[foxy] the change could not be put on its payment\u2019s entry:', e && e.message);
    }
  }

  /* And the ones from before that was done: change made, tagged under a hash of
   * its own with no row, for a payment whose entry still says the change is on
   * its way. Matched by the amount and by the minute it was made in, which is
   * in the token's own hash. Run when history is read; it finds nothing on a
   * phone that has none. */
  function repairOwedChange() {
    var log = load(K.log, []);
    var meta = load('foxy.txmeta', {});
    var nowS = Math.floor(Date.now() / 1000);
    var fixed = 0;
    log.forEach(function (e) {
      if (!e || e.dir !== 'in' || !(changeOfRecord(e) > 0)) return;
      /* Anything not known to have been handed over. Nothing used to
       * record that it had been, so an entry from before says `making`, or
       * nothing, either way. A day's worth: a token shown again to the person
       * it is locked to costs nobody anything, and older than that it has
       * been claimed or it has been forgotten. */
      if (e.changeState && e.changeState !== 'making' && e.changeState !== 'owed') return;
      if (nowS - (Number(e.at) || 0) < 60) return;          // it may still be on its way
      if (nowS - (Number(e.at) || 0) > 86400) return;
      if (meta[e.hash] && meta[e.hash].token) return;
      var hit = Object.keys(meta).filter(function (h) {
        var m = meta[h];
        if (!m || !m.change || typeof m.token !== 'string' || !m.token) return false;
        var when = /^token-(\d{10,})/.exec(h);
        if (!when || Math.abs(Math.floor(Number(when[1]) / 1000) - Number(e.at)) > 120) return false;
        var info = null;
        try { info = FoxyWallet.tokenInfo(m.token); } catch (x) { info = null; }
        return !!info && (unitOf(info.unit) || 'sat') === recordUnit(e) && satsOf(info.amount) === changeOfRecord(e);
      })[0];
      if (!hit) return;
      owedChangeOnEntry(e.hash, meta[hit].token);
      fixed += 1;
    });
    if (fixed) console.log('[foxy] ' + fixed + ' payment(s) had change that was never handed over; it is on their entries now');
    try { recheckGivenBack(log, meta, nowS); } catch (x) {}
    try { recheckNotHanded(log, meta, nowS); } catch (x) {}
    try { fixed += settleCollectedChange(); } catch (x) {}
    return fixed;
  }

  /* Change this phone wrote down as given back before it could know.
   *
   * "Given back" used to be written when the bytes left, not when
   * the payer said it had kept them, and a payer that put Foxy away a second
   * and a half after paying never read them: change, locked to
   * a phone that did not have it, on a receiver that showed nothing more.
   *
   * So an entry that says given back without the payer's word is asked about.
   * The change token is still here under its own hash; the mint knows whether
   * anyone took it. Taken, the entry is marked as confirmed and not asked
   * about again. Not taken, it goes on the payment's entry as a code to show —
   * it is locked to the payer, so showing it costs nobody anything. A week's
   * worth, once per entry per launch, and only with a route. */
  var givenBackAsked = {};
  // the payment whose change was last put on its entry, for a payer that answers late
  var lastStuckHash = '';
  var notHandedAsked = {};

  /* Change that was on its entry as a code and has since been taken: by a
   * payer whose "kept" came after this phone stopped waiting, or by one that
   * scanned the code. The entry stops saying it is owed and the code comes
   * off it — a code for money already taken is a thing to stop showing. */
  function changeWasTaken(hash, how) {
    try {
      amendTx(hash, { changeState: 'given back', changeKept: true });
      FoxyWallet.tag(hash, { token: '', owedChange: false });
    } catch (x) {}
    console.log('[foxy] the change on a payment\u2019s entry has been taken (' + how + '); it is no longer owed');
    if (typeof FoxyWallet._onChangeTaken === 'function') {
      try { FoxyWallet._onChangeTaken(hash); } catch (x) {}
    }
    if (typeof FoxyWallet._onHistoryChanged === 'function') {
      try { FoxyWallet._onHistoryChanged(); } catch (x) {}
    }
  }

  /* Asked of the mint for every entry still showing a code, no more than once
   * every fifteen seconds each: the receiver has no other way to learn that a
   * payer scanned it. A payer collected its change and the receiver went on
   * saying it was owed. */
  function recheckNotHanded(log, meta, nowS) {
    if (!routeOpen()) return;
    log.forEach(function (e) {
      if (!e || e.dir !== 'in' || e.changeState !== 'not handed') return;
      var m = meta[e.hash];
      if (!m || typeof m.token !== 'string' || !m.token) return;
      if (nowS - (notHandedAsked[e.hash] || 0) < 15) return;
      notHandedAsked[e.hash] = nowS;
      var info = null;
      try { info = FoxyWallet.tokenInfo(m.token); } catch (x) { info = null; }
      if (!info || !info.proofs || !info.proofs.length) return;
      var proofs = info.proofs;
      var w;
      try { w = onCircuit(need(), 'change:' + e.hash); } catch (x) { return; }
      w.checkProofsStates(proofs).then(function (states) {
        var spent = states.filter(function (st) {
          return (st && (st.state || st.State)) === 'SPENT';
        }).length;
        if (spent === proofs.length) changeWasTaken(e.hash, 'the mint says so');
      }).catch(function () {});
    });
  }

  function tapChangeKeptLate() {
    if (!lastStuckHash) return;
    var hash = lastStuckHash;
    lastStuckHash = '';
    changeWasTaken(hash, 'the payer said so, late');
  }
  function recheckGivenBack(log, meta, nowS) {
    if (!routeOpen()) return;
    log.forEach(function (e) {
      if (!e || e.dir !== 'in' || !(changeOfRecord(e) > 0)) return;
      if (e.changeState !== 'given back' || e.changeKept) return;
      if (givenBackAsked[e.hash]) return;
      var age = nowS - (Number(e.at) || 0);
      if (age < 60 || age > 7 * 86400) return;
      var hit = Object.keys(meta).filter(function (h) {
        var m = meta[h];
        if (!m || !m.change || typeof m.token !== 'string' || !m.token) return false;
        var when = /^token-(\d{10,})/.exec(h);
        if (!when || Math.abs(Math.floor(Number(when[1]) / 1000) - Number(e.at)) > 120) return false;
        var info = null;
        try { info = FoxyWallet.tokenInfo(m.token); } catch (x) { info = null; }
        return !!info && (unitOf(info.unit) || 'sat') === recordUnit(e) && satsOf(info.amount) === changeOfRecord(e);
      })[0];
      if (!hit) return;
      givenBackAsked[e.hash] = true;
      var token = meta[hit].token;
      var info = FoxyWallet.tokenInfo(token);
      if (!info || !info.proofs || !info.proofs.length) return;
      var w;
      try { w = onCircuit(need(), 'change:' + e.hash); } catch (x) { givenBackAsked[e.hash] = false; return; }
      w.checkProofsStates(info.proofs).then(function (states) {
        var spent = states.filter(function (st) {
          return (st && (st.state || st.State)) === 'SPENT';
        }).length;
        if (info && spent === info.proofs.length) {
          amendTx(e.hash, { changeKept: true });
          return;
        }
        console.warn('[foxy] change of ' + (recordUnit(e) === 'sat' ? changeOfRecord(e) + ' sats' : moneyWords(changeOfRecord(e), recordUnit(e))) + ' was written down as given back and the mint says '
          + 'nobody has taken it; it is on its payment\u2019s entry to be shown');
        owedChangeOnEntry(e.hash, token);
        if (typeof FoxyWallet._onHistoryChanged === 'function') {
          try { FoxyWallet._onHistoryChanged(); } catch (x) {}
        }
      }).catch(function () { givenBackAsked[e.hash] = false; });
    });
  }

  /* The payer's side of the same thing: change that never arrived, collected
   * later by scanning the receiver's code.
   *
   * Scanned, it comes in as a payment of its own. The payment it is the rest
   * of still says its change is owed, at its net figure — so the phone that
   * paid 23,606 and got 22,426 back as a separate row would count 1,180 out
   * and 22,426 in. The entry becomes its gross, which is what left, and says
   * the change was collected; the two rows then add up to what happened.
   * Matched by the amount, on the first later receive that nothing else has
   * claimed. */
  /// How far over the sats owed a change token may be: the fee the receiver pads for.
  function changeAllowance(owed) {
    return Math.max(4, Math.ceil((Number(owed) || 0) * 0.02));
  }

  function settleCollectedChange() {
    var log = load(K.log, []);
    var used = {};
    log.forEach(function (e) { if (e && e.changeFrom) used[e.changeFrom] = true; });
    var done = 0;
    log.forEach(function (e) {
      if (!e || e.dir !== 'out' || !(changeOfRecord(e) > 0)) return;
      if (e.changeState !== 'owed' && e.changeState !== 'never came') return;
      var eu = recordUnit(e);
      var want = changeOfRecord(e);
      var near = function (n) { var s = Math.round(Number(n)); return s >= want - changeAllowance(want) && s <= want + changeAllowance(want); };
      /* A code that was scanned or pasted, and no other kind of receive.
       * Change collected later is the receiver's code taken in by hand, which
       * is filed as a token (`token-`) or, offline, as a scan (`req-scan-`).
       * Any later receive near the size used to do: a payment by tap or an
       * invoice of about the same amount was bound as "collected", and the
       * change that was in fact still owed stopped being pointed at. */
      var byCode = function (r) { return /^(token-|req-scan-)/.test(String(r.hash || '')); };
      var got = log.filter(function (r) {
        return r && r.dir === 'in' && r.hash !== e.hash && !used[r.hash] && !r.failed
          && byCode(r) && recordUnit(r) === eu && near(amountOfRecord(r)) && Number(r.at) >= Number(e.at)
          && Number(r.at) - Number(e.at) < 7 * 86400;
      })[0];
      if (!got) return;
      used[got.hash] = true;
      var gross = eu === 'sat' ? (Number(e.grossSats) || (Number(e.sats) + want))
        : (Number(e.grossAmount) || (amountOfRecord(e) + want));
      amendTx(e.hash, amountFields(eu, gross, { changeState: 'collected', changeFrom: got.hash }));
      console.log('[foxy] the change for a payment was collected later, as a payment of its own: ' + (eu === 'sat' ? want + ' sats' : moneyWords(want, eu)));
      done += 1;
    });
    try { done += dropScannedTwice(); } catch (x) {}
    return done;
  }

  /* Change that came back over the link and was then scanned as well, from
   * before this phone could tell: the payment already says its change came
   * back, and the scan is a second row for the same sats. The duplicate was
   * refused by the mint on the next connection, so the balance is right and
   * the list is one row too long.
   *
   * Known by its pieces, and by nothing else. A scan's entry is named after
   * the pieces it held (`req-scan-` and their fingerprint), and the pieces of
   * change that came back are written down as it is checked (`checkChange`,
   * `changeSeenNote`). This matched by amount, to within the fee allowance,
   * inside a quarter of an hour: a real payment taken by code that happened to
   * be near the size of change that had just come back was written off as
   * that change, and written off again after every claim put it right, since
   * this runs on every reading of history. A scan from before the pieces were
   * written down is left as it is. */
  var CHANGE_SEEN = 'foxy.change.seen';

  function changeSeen() {
    var l = load(CHANGE_SEEN, []);
    return Array.isArray(l) ? l.filter(function (r) { return r && typeof r.f === 'string'; }) : [];
  }

  function changeSeenNote(list) {
    var f = piecesFingerprint(list);
    if (!f) return;
    var l = changeSeen().filter(function (r) { return r.f !== f; });
    l.push({ f: f, at: Date.now() });
    // `save`, and a refusal ignored: this is only for tidying a list, and the change itself is kept elsewhere
    save(CHANGE_SEEN, l.slice(-100));
  }

  function dropScannedTwice() {
    var seen = {};
    changeSeen().forEach(function (r) { seen[r.f] = true; });
    if (!Object.keys(seen).length) return 0;
    var log = load(K.log, []);
    var done = 0;
    log.forEach(function (r) {
      if (!r || r.dir !== 'in' || r.state === 'failed') return;
      var m = /^req-scan-(.+)$/.exec(String(r.hash || ''));
      if (!m || !seen[m[1]]) return;
      amendTx(r.hash, { state: 'failed', settled: false, memo: 'the same change, scanned again' });
      console.log('[foxy] a scan of change that had already come back is no longer counted: '
        + Math.round(Number(r.sats) || 0) + ' sats');
      done += 1;
    });
    return done;
  }

  /* ---- a refusal has to cost the payer nothing --------------------------
   *
   * A payment over the link is ecash in the other phone's hands the moment
   * it crosses, and a refusal after that was only a word: the receiver kept
   * a copy and could redeem it once the payer had gone, and a payer that had
   * locked the ecash to the receiver could never take it back at all
   * (MONEY.md §15). Three things hold it now.
   *
   *   Asking first (`askFirst`, `answerIntent`). Before any ecash is made
   *   the payer says what it is about to send, and the receiver checks what
   *   it can check without seeing it: the request is open, the amount, the
   *   mint, and with no route that it will be locked and in a keyset it can
   *   verify. Every honest refusal happens there, with nothing sent.
   *
   *   A refund, not a word (`refundRefused`). A receiver with a route that
   *   still has to refuse ecash it has been handed takes it in and sends
   *   the whole of it back locked to the payer, which uses the payer's
   *   pieces up.
   *
   *   HIGH RISK otherwise (`atRiskAdd`). A refusal with no such refund
   *   inside ten seconds leaves the payer's ecash seen by another phone and
   *   not locked to anybody. It is this phone's still, so it is in the
   *   balance and can be spent — and it is flagged, and swapped for pieces
   *   nobody has seen on the first connection (`settleAtRisk`). */

  /* A refusal after which this phone holds ecash it could give back. */
  function refundable(e) { try { e.foxyRefundable = true; } catch (x) {} return e; }

  /* The receiver's answer to "I am about to pay this": { intent, go, why }.
   * Everything here is known without the ecash. */
  function answerIntent(x) {
    var id = (x && typeof x.id === 'string') ? x.id : '';
    var no = function (why) { return { intent: id, go: false, why: why }; };
    var open = id && Object.prototype.hasOwnProperty.call(openRequests, id) ? openRequests[id] : null;
    if (!open) return no('That request is no longer open here.');
    if (FoxyWallet._requestsBeingPaid && FoxyWallet._requestsBeingPaid[id]) return no('That request is being paid already.');
    // its other half in the other currency paid, or being paid (`closeTwin`)
    var shut = twinShut(open);
    if (shut) return no(shut);
    var here = String(mintUrl || '').replace(/\/+$/, '');
    var at = typeof x.mint === 'string' ? x.mint.replace(/\/+$/, '') : '';
    /* A request with its mints listed (a till's) is paid at any of them, as `readPayment` takes it: a payer at another of the
     * till's mints asking first was told no, and its ecash was never made. */
    var atListed = !!at && Array.isArray(open.mints) && open.mints.some(function (m) { return canonicalMint(String(m || '')) === canonicalMint(at); });
    if (!at || !(atListed || (at === here && at === open.mint))) {
      return no('This phone takes that payment at ' + hostOf(open.mint || here) + ', not at ' + (hostOf(at) || fallbackWord('another mint')) + '.');
    }
    /* The unit first: a request names its unit, and a payment in the other
     * one is a different amount of money altogether. An intent that names no
     * unit is in sats (a Foxy from before units were kept). */
    var openUnit = recordUnit(open);
    var theirUnit = unitOf(x.unit) || (x.unit ? String(x.unit) : 'sat');
    // (a till's, in the other unit its code takes, at what it is worth at a fresh price: `readPayment` holds it the same)
    var across = theirUnit !== openUnit && tillPaysAcross(open, theirUnit);
    if (theirUnit !== openUnit && !across) {
      return no('That payment would be in ' + balanceWord(theirUnit) + '; the request is for ' + balanceWord(openUnit) + '.');
    }
    var wanted = amountOfRecord(open);
    var amount = Math.round(satsOf(x.amount != null ? x.amount : x.sats));
    /* A cashier's sale asked with no route, at a price that may be old, paid in the other unit: within 2% under it is
     * told go, as `readPayment` takes it (08d-till.js `tillNearPrice`). In its own unit its figure is exact. Further under
     * is told no here, before the payer makes anything. */
    var nearOk = function (v) { return open.purpose === 'till' && !!tillPricedOf(open) && tillNearPrice(v, wanted); };
    if (across) {
      var worth = tillWorth(amount, theirUnit, openUnit);
      if (!worth) return no(tillNoPriceWords(theirUnit, openUnit));
      if (!tillValuePays(worth.value, wanted, true) && !nearOk(worth.value)) {
        return no('That payment would be ' + moneyWords(amount, theirUnit) + ', worth ' + moneyWords(worth.value, openUnit)
          + ' at this till\u2019s bitcoin price. The request is for ' + moneyWords(wanted, openUnit) + '.');
      }
    } else if (wanted > 0 && amount < wanted) {
      if (openUnit === 'sat') return no('That payment would be ' + amount + ' sats; the request is for ' + wanted + '.');
      return no('That payment would be ' + moneyWords(amount, openUnit) + '; the request is for ' + moneyWords(wanted, openUnit) + '.');
    }
    // a till asks the mint about every payment before it takes it (08d-till.js, `tillAccept`)
    if (open.purpose === 'till' && !routeOpen()) return no('This till needs a connection to take that.');
    /* At a mint switched to that has not answered yet (`mintPending`), as with no route: a till asks its mint about
     * every payment, so it takes none; anything else takes only ecash locked to this request, which needs no mint. */
    var pendingHere = canonicalMint(at) === canonicalMint(here) && mintPendingNow();
    if (pendingHere && open.purpose === 'till') return no('This till is still connecting to its mint. Try again in a moment.');
    if (pendingHere && x.locked !== true) {
      return no('This phone is still connecting to its mint, so it can only take ecash locked to it. Try again in a moment.');
    }
    /* With no route, or at a mint switched to that has not answered (`pendingHere`), which can settle nothing either:
     * the same questions, and the same limits on what is held unsettled (review p4). */
    if (!routeOpen() || pendingHere) {
      var offWords = pendingHere ? 'This phone is still connecting to its mint' : 'This phone is offline';
      // with no route: only ecash locked to this request's own key, still unpaid, in a keyset this phone can check
      if (x.locked !== true) {
        return no(offWords + ', so it can only take ecash locked to it. Try again when either phone is online.');
      }
      var pub = lockPubFor(id);
      if (!pub) return no(offWords + ' and has no key on file for that request. Show them a new request.');
      if (lockTaken(id)) return no('That request has already been paid on this phone. Show them a new request.');
      /* A keyset this phone holds the keys of, and of the request's unit:
       * the DLEQ is checked against it, and a dollar payment made on a sat
       * keyset is cents counted as sats. */
      // (at another of a till's mints, by the keys on file for it: `tillKeysAt`)
      var onHereAt = canonicalMint(at) === canonicalMint(here);
      var kwAt = onHereAt ? wallet : tillKeysAt(at, openUnit);
      if (typeof x.keyset === 'string' && x.keyset && (kwAt
          ? (!keysetFor(kwAt, x.keyset) || (keysetUnit(onHereAt ? here : canonicalMint(at), x.keyset, kwAt) || 'sat') !== openUnit)
          : !onHereAt)) {
        return no(offWords + ' and cannot check ecash from that keyset. Try again when either phone is online.');
      }
      /* And within what this phone takes before it settles (`tillRefusal`): from
       * this payer, by the identity they name, and in all. Said here, before the
       * payer makes anything, so a payer over a cap keeps every sat. */
      var capNo = tillRefusal(amount, openUnit, payerIdOf(x.from), false);
      if (capNo) return no(capNo);
    }
    return { intent: id, go: true };
  }

  /* A refund arriving over the link for a payment that was just refused:
   * { ok, why, short, signed, sats }. It has to be locked to the key this
   * phone made for that very payment, signed by the mint, each piece once,
   * and it is short when it is well under what was paid. */
  /* `unit`: the unit of the payment it is the refund of (sats when not
   * named), and it has to be that unit, by its label and by its pieces. */
  function checkRefund(token, reqId, paid, unit) {
    var info = null;
    try { info = FoxyWallet.tokenInfo(token); } catch (e) {}
    var list = (info && info.proofs) || [];
    var u = unitOf(unit) || 'sat';
    var sum = list.reduce(function (a, pr) { return a + (satsOf(pr && pr.amount) || 0); }, 0);
    var no = function (why) { return { ok: false, why: why, short: false, signed: false, sats: u === 'sat' ? sum : 0, unit: u, amount: sum }; };
    if (!info || !list.length) return no('it could not be read');
    if (repeatedProof(list)) return no('it names the same ecash more than once');
    /* As the mint made it, as change must be (`checkChange`): a blinded lock's key or a witness the sender put on a piece
     * locked to this phone passed, the wait said YOUR PAYMENT CAME BACK, and the claim could never sign it (red team
     * 2026-11-23, finding 6). */
    if (list.some(addedToProof)) return no('its pieces carry a witness or a key this phone did not ask for');
    if ((unitOf(info.unit) || String(info.unit || 'sat')) !== u) return no('it is not ' + (u === 'sat' ? 'sats' : balanceWord(u)));
    if (wallet && wrongUnitPieces(list, String(info.mint || ''), u, wallet).length) return no('it is not ' + (u === 'sat' ? 'sats' : balanceWord(u)));
    var here = wallet ? mintOf(wallet) : '';
    if (!here || canonicalMint(String(info.mint || '')) !== here) return no('it is from another mint');
    var row = lockKeys()['change-' + reqId];
    var pub = row ? lockPubOf(row) : '';
    if (!pub) return no('this phone made no key for that payment');
    if (!list.every(function (pr) { return onlyLockedTo(pr, pub); })) return no('it is not locked to the key this phone made for that payment');
    /* And never pieces this phone already took, or already holds, as change asks (`checkChange`): the other phone may send
     * a refund over the link any number of times, and each time a short one came back after the wait it was kept once and
     * counted again on its entry, so the entry said more had come back than had (external audit 2026-11-23). */
    if (takenAnyBefore(list)) return no('this phone has already taken that ecash');
    var heldAs = '';
    try { heldAs = heldAlready(token); } catch (eHeld) { heldAs = ''; }
    if (heldAs) return no('this phone already holds that ecash');
    var want = Math.round(Number(paid) || 0);
    /* Judged by what it comes to once swapped in, net of the mint's fee on its pieces, and short when it is in more pieces
     * than one swap takes: a refund cut into dust at a fee mint lost the payer the fee and still read as whole (neon HIGH-07).
     * Short, the at-risk path asks the mint which of the original pieces were spent before it strikes any. */
    var fee = 0;
    try { fee = wallet ? Math.max(0, Math.round(Number(swapFeeFor(wallet, list)) || 0)) : 0; } catch (eF) { fee = 0; }
    var tooMany = list.length > mintArrayCap(wallet);
    return { ok: true, why: '', signed: mintSigned(wallet, list), sats: u === 'sat' ? sum : 0, unit: u, amount: sum,
             short: tooMany || sum - fee < want - Math.max(6, Math.ceil(want / 100)) };
  }

  /* ---- ecash at risk ----------------------------------------------------- */
  function atRiskAll() {
    var o = load(K.atRisk, {});
    return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
  }
  /* Each refused payment whose pieces are still in the pile:
   * [{ hash, unit, amount, sats, at, req, mint, why, pieces }], each in its
   * own unit's pile (a group with no unit is sats). `sats` is the amount on
   * a sat group and 0 on any other. */
  function atRiskGroups() {
    var all = atRiskAll();
    var out = [];
    Object.keys(all).forEach(function (h) {
      var g = all[h];
      if (!g || !Array.isArray(g.secrets) || !g.mint) return;
      var u = recordUnit(g);
      var want = {};
      g.secrets.forEach(function (sec) { want[String(sec)] = true; });
      var mine = proofs(g.mint, u).filter(function (pr) { return pr && want[pr.secret]; });
      if (!mine.length) return;
      var amt = sumProofs(mine);
      out.push({ hash: h, unit: u, amount: amt, sats: u === 'sat' ? amt : 0, at: Number(g.at) || 0, req: g.req || '',
                 mint: g.mint, why: g.why || '', pieces: mine, refund: Math.max(0, Number(g.refund) || 0) });
    });
    return out;
  }
  /* At every mint: what the home screen rings red for. It read the connected
   * mint's alone, so pieces refused at a mint the phone had visited rang for
   * 0 once it was home. */
  function atRiskSats() {
    return atRiskGroups().reduce(function (n, g) { return n + (g.unit === 'sat' ? g.amount : 0); }, 0);
  }
  // at the connected mint, in one unit
  function atRiskIn(unit) {
    var u = unitOf(unit) || 'sat';
    var here = canonicalMint(mintUrl || '');
    return atRiskGroups().reduce(function (n, g) { return n + (canonicalMint(g.mint) === here && g.unit === u ? g.amount : 0); }, 0);
  }
  /* A payment the receiver heard and refused, with nothing sent back: its
   * pieces go into the pile again, flagged. Only plain pieces; a token with
   * ecash locked to this phone in it stays on its entry and is taken back
   * whole (`takeBackToken`). Resolves the sats flagged. */
  /* `refund`: what a short refund already brought back (`refundArrived`), in the payment's unit. The group carries it, so
   * that once the mint says which pieces the receiver spent the entry is what they took less what they sent back. */
  /** @returns {Promise<any>} */
  function atRiskAdd(made, reqId, why, refund) {
    return withProofs('atRisk', function () {
      var info = FoxyWallet.tokenInfo(made.token);
      var list = usableProofs((info && info.proofs) || []).map(function (pr) {
        var keep = { id: pr.id, amount: satsOf(pr.amount), secret: pr.secret, C: pr.C };
        if (pr.dleq) keep.dleq = pr.dleq;
        return keep;
      });
      if (!list.length || lockedProofs(list).length) return Promise.resolve(0);
      var at = canonicalMint(String((info && info.mint) || mintUrl || ''));
      // back into the pile of their own unit, and the group says which (`atRiskGroups`)
      var u = unitOf(info && info.unit) || 'sat';
      var all = atRiskAll();
      all[made.hash] = { secrets: list.map(function (pr) { return pr.secret; }), unit: u, amount: sumProofs(list),
                         at: Date.now(), req: reqId || '', mint: at, why: String(why || '').slice(0, 200) };
      if (u === 'sat') all[made.hash].sats = sumProofs(list);
      if (Number(refund) > 0) all[made.hash].refund = Math.round(Number(refund));
      // the flag first, and it must land: unflagged in the pile they would be ordinary money
      mustSave(K.atRisk, all);
      addOwnProofs(list, at, wallet, u === 'sat' ? undefined : u, true);
      try {
        amendTx(made.hash, { state: 'failed', settled: false, highRisk: true, memo: 'ecash, refused' });
        FoxyWallet.tag(made.hash, { refused: false, atRisk: true });
        /* Its text is no longer a second way to the same pieces — and is
         * not kept to be shown either. `forgetClaimedToken` puts a claimed
         * token's text aside under `kept`, for a payee who says it never
         * came; here nobody was paid and the pieces are in this wallet's
         * pile, so that text would be live ecash offered under SHARE TOKEN
         * with the word CLAIMED over it. */
        FoxyWallet.forgetClaimedToken(made.token);
        FoxyWallet.tag(made.hash, { kept: '' });
      } catch (e) { console.warn('[foxy] a refused payment could not be marked on its entry:', e && e.message); }
      console.warn('[foxy] a payment was refused and nothing was sent back: '
        + (u === 'sat' ? sumProofs(list) + ' sats are' : moneyWords(sumProofs(list), u) + ' is')
        + ' in the wallet again, at risk until they are swapped');
      return Promise.resolve(sumProofs(list));
    });
  }
  /* The refund for one came after all (over the link late, or as a code):
   * the receiver made it out of these very pieces, so they are spent. */
  /* `how`: 'change' when the refund was kept as change is (its own row is
   * not counted, so the payment's entry becomes what it cost); 'row' when it
   * was taken in as a payment of its own (its row is counted, so the entry
   * stays the whole payment). */
  /* `short`: the refund is well under what was paid. It is then not the whole answer, and nothing is struck on its word:
   * the pieces stay in the pile, flagged, the refund is written on their group, and the mint is asked (`settleAtRisk`,
   * check-state) which of them the receiver spent. Those come out and the entry becomes what they took less what came
   * back; the rest are swapped back as a refusal's are. Resolves 'partial' then. A group already settled as taken
   * (its pieces asked about and gone) is struck as before. */
  /** @returns {Promise<any>} */
  function atRiskRefunded(hash, net, how, short) {
    return withProofs('atRisk', function () {
      var all = atRiskAll();
      var g = all[hash];
      if (!g) return Promise.resolve(false);
      // not said by the caller (a refund scanned as a code): short by the same measure `checkRefund` uses
      var want = amountOfRecord(g);
      if (short === undefined) short = Math.round(Number(net) || 0) < want - Math.max(6, Math.ceil(want / 100));
      if (short && !g.taken && Array.isArray(g.secrets) && g.secrets.length) {
        /* Taken as change (`how` 'change'), the refund has no row of its own, so the entry comes down by it once the
         * mint has answered; taken as a row of its own ('row'), that row already counts it. */
        if (how === 'change') g.refund = (Number(g.refund) || 0) + Math.max(0, Math.round(Number(net) || 0));
        mustSave(K.atRisk, all);
        try { FoxyWallet.tag(hash, { refundedPart: true }); } catch (e) {}
        console.log('[foxy] part of a refused payment came back; the mint is asked which of its pieces were spent before any is struck');
        return Promise.resolve('partial');
      }
      var gone = {};
      (g.secrets || []).forEach(function (sec) { gone[String(sec)] = true; });
      var gu = recordUnit(g);
      var pile = proofs(g.mint, gu);
      var keep = pile.filter(function (pr) { return !(pr && gone[pr.secret]); });
      if (keep.length !== pile.length) setProofs(keep, g.mint, wallet, gu);
      delete all[hash];
      save(K.atRisk, all);
      try {
        // the pieces left after all: the entry is a payment again, and the refund is what came of it
        // (and not taken, if the mint had said the pieces were spent before the refund was seen)
        amendTx(hash, { state: 'success', settled: true, highRisk: false, refunded: true, taken: false,
                        memo: 'ecash, refused and returned' });
        if (how === 'change') FoxyWallet.changeSettled(hash, Math.round(Number(net) || 0));
        FoxyWallet.tag(hash, { atRisk: false, refunded: true });
      } catch (e) {}
      console.log('[foxy] the refund for a refused payment arrived; its pieces are no longer counted');
      return Promise.resolve(true);
    });
  }
  /* The at-risk payment a token is the refund of, by the key it is locked
   * to: '' when it is not one. */
  function atRiskRefundOf(token) {
    var info = null;
    try { info = FoxyWallet.tokenInfo(token); } catch (e) {}
    var list = (info && info.proofs) || [];
    if (!list.length) return '';
    var rows = lockKeys();
    var all = atRiskAll(), hit = '';
    /* And at the payment's own mint, in its unit, by its label and by its pieces: a token of the same figure at another mint,
     * worth nothing, locked to the same key, struck the real pieces and rewrote the entry "refused and returned" (red team
     * 2026-11-22, TAP-C3). `checkRefund`, the link's way in, asks the same. */
    var at = canonicalMint(String((info && info.mint) || ''));
    var tu = unitOf(info && info.unit) || String((info && info.unit) || 'sat');
    Object.keys(all).forEach(function (h) {
      var g = all[h];
      var row = g && g.req ? rows['change-' + g.req] : null;
      var pub = row ? lockPubOf(row) : '';
      if (!pub || !g.mint || canonicalMint(String(g.mint)) !== at || tu !== recordUnit(g)) return;
      if (wallet && wrongUnitPieces(list, at, recordUnit(g), wallet).length) return;
      if (list.every(function (pr) { return onlyLockedTo(pr, pub); })) hit = h;
    });
    return hit;
  }

  /* How long a payer waits, after hearing no, for its ecash to come back
   * locked to it. A refund is a swap or two at the mint and a message. */
  var REFUND_WAIT_MS = 10000;

  /* Resolves { net, sats, short } when the refund for `made` arrives inside
   * the wait, null when it does not. `_tapChange` is where it arrives. */
  function waitRefund(reqId, made, paid, unit) {
    return new Promise(function (resolve) {
      var done = false;
      /** @type {any} */
      var wait = { req: reqId, hash: made.hash, token: made.token, paid: paid, unit: unitOf(unit) || 'sat', done: null };
      var t = setTimeout(function () { wait.done(null); }, Number(FoxyWallet._refundWaitMs) || REFUND_WAIT_MS);
      wait.done = function (v) {
        if (done) return;
        done = true;
        clearTimeout(t);
        if (FoxyWallet._refundWait === wait) FoxyWallet._refundWait = null;
        resolve(v);
      };
      FoxyWallet._refundWait = wait;
    });
  }

  /* A token that came back over the link: is it the refund of a refused
   * payment, and if so keep it. True when this dealt with it; false leaves
   * it to the app's own change handler. */
  function refundArrived(text) {
    var wait = FoxyWallet._refundWait;
    var lateHash = wait ? '' : atRiskRefundOf(text);
    if (!wait && !lateHash) return false;
    var late = lateHash ? (atRiskAll()[lateHash] || {}) : null;
    var reqId = wait ? wait.req : late.req;
    var refundUnit = wait ? (wait.unit || 'sat') : recordUnit(late);
    var paid = wait ? wait.paid : amountOfRecord(late);
    var chk = checkRefund(text, reqId, paid, refundUnit);
    if (!chk.ok) {
      // while a refund is being waited for, anything else is refused out loud; otherwise it may be ordinary change
      if (!wait) return false;
      console.warn('[foxy] what came back after the refusal was not taken: ' + chk.why);
      FoxyWallet.tapChangeKept(false).catch(function () {});
      return true;
    }
    var net = FoxyWallet.changeNet(text);
    var hash = wait ? wait.hash : lateHash;
    var kept = function (how) {
      FoxyWallet.tapChangeKept(true).catch(function () {});
      console.log('[foxy] a refused payment came back, locked to this phone: ' + moneyWords(chk.amount, refundUnit) + how
        + (chk.short ? ' — less than the ' + moneyWords(paid, refundUnit) + ' that was paid' : ''));
      if (wait && chk.short) {
        /* Short: not the whole answer. The entry is left to the at-risk path (`afterRefusal`), which asks the mint
         * which of the original pieces were spent before it strikes any; the refund is carried there. */
        try { FoxyWallet.tag(hash, { refundedPart: true, inflight: false }); } catch (x) {}
        wait.done({ net: net, sats: chk.sats, unit: refundUnit, amount: chk.amount, short: true });
        return;
      }
      if (wait) {
        try {
          amendTx(hash, { settled: true, state: 'success', refunded: true, memo: 'ecash, refused and returned' });
          FoxyWallet.changeSettled(hash, net);
          FoxyWallet.tag(hash, { refunded: true, refused: false, inflight: false });
          FoxyWallet.forgetClaimedToken(wait.token);
        } catch (x) { console.warn('[foxy] the refund could not be written on its entry:', x && x.message); }
        wait.done({ net: net, sats: chk.sats, unit: refundUnit, amount: chk.amount, short: chk.short });
        return;
      }
      atRiskRefunded(hash, net, 'change', chk.short).then(function (how) {
        if (typeof FoxyWallet._onAtRisk === 'function') {
          try { FoxyWallet._onAtRisk({ state: 'refunded', hash: hash, sats: refundUnit === 'sat' ? net : 0, unit: refundUnit, amount: net,
                                       short: how === 'partial' }); } catch (x) {}
        }
        // short: the mint is asked now, with a route, which of the pieces were spent (and on every connection after)
        if (how === 'partial' && routeOpen() && FoxyWallet.settleAtRisk) return FoxyWallet.settleAtRisk();
      }, function () {});
    };
    var no = function (why) {
      console.warn('[foxy] the refund could not be kept: ' + why);
      FoxyWallet.tapChangeKept(false).catch(function () {});
    };
    var changeHash = 'tap-change-' + Date.now();
    if (routeOpen()) {
      /* Change at a mint the person did not choose is taken there as a visit (`receiveToken`), and the phone comes back
       * to the mint it was on after, the session never left there. */
      var changeFrom = canonicalMint(mintUrl || '');
      var changeHome = function () {
        if (!changeFrom || canonicalMint(mintUrl || '') === changeFrom) return;
        FoxyWallet.connect(changeFrom, null, null, FoxyWallet.mintChosen(changeFrom) ? undefined : { remember: false })
          .then(null, function (e) { console.warn('[foxy] change: could not get back to ' + hostOf(changeFrom) + ':', (e && e.message) || e); });
      };
      FoxyWallet.receiveToken(text, { hash: changeHash }).then(function () {
        try { FoxyWallet.tag(changeHash, { change: true }); } catch (x) {}
        kept('');
        changeHome();
      }, function (e) {
        changeHome();
        // the mint said no (spent): nothing came back, whatever its lock says (TAP-C2)
        if (mintRefusedIt(e)) return no('the mint refused it: ' + String((e && e.message) || e));
        // locked to this phone and signed by the mint: kept as it is, and claimed on the next try
        if (!chk.signed) return no('the mint would not swap it and its signatures do not verify');
        try { keepChange(text, chk.amount); kept(', written down to settle later'); } catch (x) { no(String((x && x.message) || x)); }
      });
    } else {
      if (!chk.signed) { no('this phone is offline and cannot check its signatures'); return true; }
      try { keepChange(text, chk.amount); kept(', written down with no route'); } catch (x) { no(String((x && x.message) || x)); }
    }
    return true;
  }

  /* What a refusal over the link becomes, on the phone that paid. Always
   * rejects, with the error marked for the screen:
   *
   *   foxyRefunded { sats, short, paid }   it came back, locked to this phone
   *   foxyAtRisk   { sats, onEntry }       it did not: in the wallet again and
   *                                        flagged, or still on its entry
   *   foxyLockedRefusal                    it was locked to them: only they
   *                                        can take it, and nothing comes back */
  /* In the payment's unit: `foxyRefunded` and `foxyAtRisk` carry `unit`
   * and `amount` beside `sats` (0 for any unit but sats). */
  function afterRefusal(req, made, e) {
    var info = null;
    try { info = FoxyWallet.tokenInfo(made.token); } catch (x) {}
    var list = (info && info.proofs) || [];
    var u = unitOf(info && info.unit) || 'sat';
    var inUnit = function (n) { return { sats: u === 'sat' ? n : 0, unit: u, amount: n }; };
    var paid = list.reduce(function (a, pr) { return a + (satsOf(pr && pr.amount) || 0); }, 0);
    /* Locked to a till's sale and taken for its keeper as no sale (`foxyKept`): the money is the keeper's now, and theirs
     * to give back. Not at risk, and not a token to show anybody: the row is settled, the token kept as a claimed one is,
     * and nothing watches it (review 2 of b19/till, R1 and R5). */
    if (made.lockedTo && e && e.foxyKept) {
      try {
        FoxyWallet.tag(made.hash, { keeperHas: true, inflight: false });
        FoxyWallet.forgetClaimedToken(made.token);
        amendTx(made.hash, { settled: true, tillKept: true });
      } catch (x) {}
      e.foxyLockedRefusal = true;
      e.foxyKeeperHas = true;
      return Promise.reject(carryToken(e, made));
    }
    if (made.lockedTo) {
      try { FoxyWallet.tag(made.hash, { refusedLocked: true }); amendTx(made.hash, { highRisk: true }); } catch (x) {}
      e.foxyLockedRefusal = true;
      return Promise.reject(carryToken(e, made));
    }
    var onEntry = function () {
      try { FoxyWallet.tag(made.hash, { refused: true }); amendTx(made.hash, { highRisk: true }); } catch (x) {}
      e.foxyAtRisk = Object.assign(inUnit(paid), { onEntry: true });
      return Promise.reject(carryToken(e, made));
    };
    // some of it locked to this phone and signed on: it stays on its entry, and is taken back whole
    if (lockedProofs(list).length) return onEntry();
    // the payment's change key is kept under its own name (`made.changeRef`), the request's id for one made before that
    var ref = (made && made.changeRef) || (req && req.id) || '';
    var waited = (req && req.viaTap && req.id) ? waitRefund(ref, made, paid, u) : Promise.resolve(null);
    return waited.then(function (back) {
      if (back && !back.short) {
        e.foxyRefunded = Object.assign(inUnit(back.net), { short: false, paid: paid });
        throw e;
      }
      /* A short refund is kept, and is not the whole answer: the original pieces go into the pile flagged as any
       * refusal's do, and the mint says which were spent (`_settleAtRiskOnce`). Those are struck and the entry is what
       * they took less the refund; the rest come back. It used to end the wait, with the pieces the receiver had not
       * spent left for them to redeem whenever they liked. */
      var part = back || null;
      return atRiskAdd(made, ref, e && e.message, part ? part.net : 0).then(function (flagged) {
        if (!(flagged > 0)) {
          if (part) { e.foxyRefunded = Object.assign(inUnit(part.net), { short: true, paid: paid }); throw e; }
          return onEntry();
        }
        e.foxyAtRisk = Object.assign(inUnit(flagged), { onEntry: false });
        if (part) e.foxyRefunded = Object.assign(inUnit(part.net), { short: true, partial: true, paid: paid, recovered: 0 });
        /* With a route there is nothing to wait for: the pieces are swapped
         * now, while the person is still looking at the screen. They were
         * left for "the first connection", and a payer that already had one
         * was told its ecash was at risk until Foxy had a connection, with
         * nothing run until its next. The card says
         * which it turned out to be: `safe`, or `taken` when the phone that
         * said no had already redeemed them. */
        if (!routeOpen() || !FoxyWallet._settleAtRiskOnce) throw e;
        return FoxyWallet._settleAtRiskOnce().then(function (out) {
          (out || []).forEach(function (r) {
            if (!r || r.hash !== made.hash) return;
            if (r.state === 'safe') { e.foxyAtRisk.safe = true; Object.assign(e.foxyAtRisk, inUnit(amountOfRecord(r))); }
            if (r.state === 'taken') { e.foxyAtRisk.taken = true; Object.assign(e.foxyAtRisk, inUnit(amountOfRecord(r))); }
            // a short refund: what came back besides it, from the pieces the receiver did not spend
            if (part && e.foxyRefunded) {
              e.foxyRefunded.recovered = r.state === 'safe' ? amountOfRecord(r) : Math.max(0, Number(r.recovered) || 0);
            }
          });
        }, function (x) {
          console.warn('[foxy] the refused pieces could not be swapped just now; on the next connection:', x && x.message);
        }).then(function () { throw e; });
      }, function (x) {
        console.warn('[foxy] the refused pieces could not go back in the wallet; they stay on the payment’s entry:', x && x.message);
        return onEntry();
      });
    });
  }

  /* The receiver's half: a payment it has to refuse, sent back.
   *
   * Only where this phone ends up holding good ecash it will not keep — the
   * request it answers is closed, it is short, it names a piece twice — and
   * only with a route, a key from the payer, and plain pieces this mint
   * signed. It is taken in, which is what uses the payer's pieces up, and the
   * whole of it goes back locked to the payer by the road change takes
   * (`carryBack`): over the link, or as a code if the link has gone. A job
   * is written between the two swaps, so a phone killed there sends it back
   * when it is next opened. */
  function refundRefused(body, e) {
    try {
      if (!e || !e.foxyRefundable || !routeOpen() || !wallet) return false;
      var j = parseBody(String(body || ''));
      if (!j || typeof j !== 'object') return false;
      var at = typeof j.mint === 'string' ? canonicalMint(j.mint) : '';
      if (!at || at !== mintOf(wallet)) return false;
      var key = (typeof j.changeTo === 'string' && /^0[23][0-9a-f]{64}$/i.test(j.changeTo)) ? j.changeTo.toLowerCase() : '';
      if (!key) return false;
      var seen = {};
      var list = usableProofs(Array.isArray(j.proofs) ? j.proofs : []).filter(function (pr) {
        if (seen[pr.secret]) return false;
        seen[pr.secret] = true;
        return true;
      });
      if (!list.length || list.length > PAYMENT_PROOFS_MAX || lockedProofs(list).length) return false;
      /* Only pieces whose mint's signature is proved here (every one's DLEQ): a refund is a swap like any other, and forged pieces with
       * no DLEQ, sent again and again by a tap that names no request, burnt counters with no budget asked (review of
       * b30/card-money-fix3, H1: 200 taps, a run of 1,005). */
      if (!mintSigned(wallet, list)) return false;
      /* In the unit it came in, by its pieces as well as its label: a refund
       * of dollars goes back as dollars, by the dollar wallet, and a label
       * that does not match its pieces is not sent anywhere. */
      var u = unitOf(j.unit || 'sat');
      if (!u || unitRefusal(u, at) || wrongUnitPieces(list, at, u, wallet).length) return false;
      var token = encodeToken(at, list, u);
      var id = typeof j.id === 'string' ? j.id.slice(0, 64) : '';
      var hash = 'req-refused-' + (id || Date.now().toString(36)) + '-' + Date.now().toString(36);
      console.log('[foxy] a payment this phone will not keep is being sent back to the payer, locked to them');
      if (FoxyWallet.tapChangeDue) FoxyWallet.tapChangeDue();
      /* And the request rule's turn, with a tap's line (REQUEST_TAP_MOST): its swap can still be refused (pieces spent since), and is
       * held to the one budget; with no room, after one heal, nothing is taken and the pieces stay the payer's. */
      var heal = function () { return FoxyWallet._requestHeal(u); };
      requestTurn(at, u, heal, REQUEST_TAP_MOST).then(function (ready) {
        if (ready === 'stop') {
          console.warn('[foxy] a refused payment was not taken in to send back: ' + requestRunOf(at, u).n + ' counters in a row at '
            + hostOf(at) + ' are reserved and not signed; the pieces stay the payer\u2019s');
          return null;
        }
        return requestSwapOut(at, u, function () { return refundTake(); }, true);
      }).then(null, function (x) { console.warn('[foxy] a refused payment could not be taken in to send back:', x && x.message); });
      var refundTake = function () { return FoxyWallet.receiveToken(token, { hash: hash, plain: true, memo: 'ecash, refused' }).then(function (r) {
        var job = { id: 'r' + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36), kind: 'refusal',
                    home: at, from: at, net: 0, ask: (r && r.sats) || 0, at: Date.now(), state: 'paid',
                    reqId: id, hash: hash, payerKey: key, kept: (r && r.sats) || 0, paidAt: Date.now() };
        // a refund in another unit goes back in that unit (`carryBack`)
        if (u !== 'sat') { job.unit = u; job.ask = amountOfRecord(r); job.kept = amountOfRecord(r); }
        putCarryJob(job);
        carryBusy[job.id] = true;
        var free = function () { delete carryBusy[job.id]; };
        var sent = carryBack(job, String((e && e.message) || 'refused'));
        sent.then(free, free);
        return sent;
      }).then(function (out) {
        console.log('[foxy] the refused payment: ' + ((out && out.state) || 'not sent back')
          + (out && out.handed ? ', handed over the link' : out && out.state === 'refunded' ? ', as a code to scan' : ''));
      }, function (x) {
        console.warn('[foxy] a refused payment could not be taken in to send back:', x && x.message);
      }); };
      return true;
    } catch (x) {
      console.warn('[foxy] the refund of a refused payment could not be started:', x && x.message);
      return false;
    }
  }

  function changeBack(p, over) {
    /* Whatever was set aside for this payment's change stays set aside only
     * while change is really being made: each way out below that makes none
     * lets it go, and this phone is seen to hold what it holds. */
    var stays = function () { changeHoldOver('req-' + p.id); };
    /* No change will be made after all, and the entry was written as if it
     * would be: it says what stays less the change, and this phone holds the
     * lot. Put right here, as the failure to make it already was below. The
     * route had only to drop between the payment landing and this running,
     * which on the path that swaps first is the whole length of the swap, and
     * history said 100 for good over a phone holding 128. Only where the entry
     * is still waiting on that change. */
    var keptTheLot = function () {
      stays();
      try {
        var row = load(K.log, []).filter(function (e) { return e && e.hash === 'req-' + p.id; })[0];
        // the change on the entry in its own unit: `changeAmount` on a dollar entry, which has no `changeSats`
        var waiting = row && Number(recordUnit(row) === 'sat' ? row.changeSats : row.changeAmount) > 0
          && (!row.changeState || row.changeState === 'making');
        if (waiting && FoxyWallet.changeSettled) FoxyWallet.changeSettled('req-' + p.id, 0);
      } catch (eRow) { console.warn('[foxy] the entry could not be put right for change that was not made:', eRow && eRow.message); }
    };
    if (over !== 'tap') { stays(); return; }
    /* In the payment's unit: change on a dollar payment is made from the
     * dollar pile, by the dollar wallet, in cents, and said in dollars. */
    var u = unitOf(p.unit) || 'sat';
    var said = function (n) { return u === 'sat' ? n + ' sats' : moneyWords(n, u); };
    var asked = Number(p.asked);
    var paid = amountOfRecord(p);
    if (!(asked > 0) || !(paid > asked)) { stays(); return; }
    /* The same sum `changeOwed` does, fee and all. This one was left at
     * paid less asked, so at a mint that charges a fee every payment from
     * another Foxy "overpaid" by exactly that fee: the entry said no change
     * was owed, this made change anyway out of the receiver's own money, the
     * payer refused it over the link as change nobody owed it, and the
     * receiver put a code up to be scanned for one or two sats — every time. */
    var owed = Math.max(0, paid - asked - (Number(p.inFee) || 0));
    if (!(owed > 0)) { stays(); return; }
    /* The sat wallet is at hand; another unit's is built from what this
     * phone knows of the mint (`unitWalletLocal`), and a phone that cannot
     * build it keeps the lot, as one with no route does. */
    if (u !== 'sat') {
      unitWalletLocal(u).then(function (uw) { changeBackWith(uw); }, function (e) {
        console.warn('[foxy] they overpaid by ' + said(owed) + ' and the ' + balanceWord(u)
          + ' wallet could not be made to give change:', e && e.message);
        keptTheLot();
      });
      return;
    }
    changeBackWith(wallet);
    function changeBackWith(uw) {
    /* Less what it costs to make and to take, which is the payer's
     * (`changeFor`). When that leaves nothing, nothing is made: the payer's
     * phone has done the same sum and is not waiting. */
    var back = changeFromPile(uw, owed, u);
    if (!(back > 0)) {
      console.log('[foxy] they paid ' + said(owed) + ' over, which is too little to send back at this mint; it stays with the payment');
      keptTheLot();
      return;
    }
    if (!routeOpen() || mintPendingNow()) {
      console.warn('[foxy] they overpaid by ' + said(owed) + ' and this phone has no route to make change'
        + (routeOpen() ? ' (its mint has not answered yet)' : ''));
      keptTheLot();
      return;
    }
    /* Locked to the payer, or not sent at all.
     *
     * Unlocked change is a race, and it is the payer who cannot watch it: they
     * overpaid because they have no route, so they have no mint to settle it at
     * either. They could not even take it — `receiveToken` is a swap. Locked to
     * the key they sent, it is theirs alone and waits until they have a route.
     *
     * A payer who sent no key gets no change, and is owed instead. That is a
     * worse outcome for them and a plain one; handing back money neither phone
     * can account for is worse than both. */
    if (!p.changeTo) {
      console.warn('[foxy] they overpaid by ' + said(owed) + ' and sent no key to lock change to; they are owed');
      keptTheLot();
      return;
    }
    console.log('[foxy] they overpaid by ' + said(owed) + '; making change locked to them');
    /* Before the swap, not after it. The link's own teardown is two seconds and
     * the mint took three and a half, so the guard that keeps the link alive
     * was being set after the link had gone. */
    if (FoxyWallet.tapChangeDue) FoxyWallet.tapChangeDue();
    /* Timed, because the payer is holding a link open for exactly this and the
     * two clocks have to be compared to know whose fault a miss was. The first
     * one measured took 2,456 ms to make and arrived one second after the payer
     * had let go. */
    var began = Date.now();
    FoxyWallet.sendToken(back, { unit: u, lockTo: p.changeTo, purpose: 'change',
                                 forHash: 'req-' + p.id, owed: owed }).then(function (made) {
      var madeIn = Date.now() - began;
      // let go as the pieces left the pile (`sendToken`); again here costs nothing
      stays();
      console.log('[foxy] change of ' + said(back) + ' made in ' + madeIn + ' ms for the ' + said(owed)
        + ' paid over; handing it back');
      /* On the payment it is the rest of, whatever happens next. It is locked
       * to the payer, so this phone cannot spend it — and a payer who says
       * the change never came can be shown it, to scan and take or to be
       * told it was already claimed. */
      try { FoxyWallet.tag('req-' + p.id, { changeToken: String(made.token || '') }); } catch (x) {}
      // what left for it against what was left over: the entry is what stayed
      settleChangeMade('req-' + p.id, owed, { sats: amountOfRecord(made), fee: made.fee, back: back });
      return FoxyWallet.tapChange(made.token).then(function () {
        console.log('[foxy] change of ' + said(owed) + ' handed back over bluetooth, '
          + (Date.now() - began) + ' ms after the payment was answered');
        // said on the entry, so nothing later takes it for change still owed
        // and only now: the bridge answers when the payer says it kept it
        try { amendTx('req-' + p.id, { changeState: 'given back', changeKept: true }); } catch (x) {}
      }, function (e) {
        console.warn('[foxy] change could not be handed over ' + (Date.now() - began)
          + ' ms after the payment was answered, and is on the payment\u2019s own entry: '
          + (e && e.message));
        /* Where somebody can find it. It was "on the token screen", which is
         * one slot that the next token made overwrites and that nothing in
         * history leads to — a person opened the payment it belonged to and
         * there was no token there to show. It is the
         * rest of that payment, so that payment's entry carries it. */
        owedChangeOnEntry('req-' + p.id, made.token);
        lastStuckHash = 'req-' + p.id;
        /* And said, now, while the two of them are still standing there. The
         * payer's phone gives up waiting after thirty seconds and the person
         * walks off owed; the only moment this can be put right face to face
         * is this one. */
        try {
          if (typeof FoxyWallet._onChangeStuck === 'function') {
            FoxyWallet._onChangeStuck({ sats: u === 'sat' ? owed : 0, unit: u, amount: owed, token: made.token,
                                        hash: 'req-' + p.id, why: String((e && e.message) || ''), paid: paid, asked: asked });
          }
        } catch (x) { console.warn('[foxy] the change card could not be raised:', x && x.message); }
      });
    }, function (e) {
      console.warn('[foxy] change of ' + said(owed) + ' could not be made after '
        + (Date.now() - began) + ' ms: ' + (e && e.message));
      /* The entry was written the moment the payment landed, and it recorded
       * the net — what this phone would keep once the change went back. The
       * change could not be made, so this phone kept the lot, and the entry has
       * to say so or history claims it was paid 2 while it holds 4.
       *
       * Only on a failure to MAKE it. A change token that was made and could
       * not be handed over is money that has already left this pile — it is
       * locked to the payer and sitting on the token screen — so the net stands.
       */
      // and what was set aside for it is this phone's after all
      stays();
      if (FoxyWallet.changeSettled) FoxyWallet.changeSettled('req-' + p.id, 0);
    });
    }
  }

  /* ---- both phones offline: the person decides ---------------------------
   *
   * Unlocked ecash taken with no route is not settled and cannot be settled: the
   * payer keeps a copy, and until this phone can swap, nothing here can find out
   * whether they spent it again. That is not a risk software can price. It is a
   * question about the person standing there, so it is asked of the person
   * standing here — once, in front of the amount, before anything is written
   * down.
   *
   * No handler means no. A page that has not registered a card cannot have shown
   * one, and taking somebody's money on a question nobody was asked would be
   * worse than refusing it. So this is also exactly the behaviour Foxy had
   * before the card existed.
   *
   * Bluetooth only, and that is not a policy — it is arithmetic. A lock cannot
   * be made without a swap, so unlocked ecash proves the payer had no route
   * either; a payer with no route can reach no onion and no relay. Anything
   * arriving unlocked over one of those is not an offline payer, and the
   * question does not apply to it.
   *
   * Exact change or nothing. An offline receiver cannot make change — a locked
   * send is a swap — and paying change out of its own pile would mean a payer who
   * double-spends gets their money back AND keeps real change this phone paid
   * for. The loss would be the payment plus the change. Refused before the card,
   * so a person is never asked to trust a payment that could cost them more than
   * it is worth. */
  /* Off, for now.
   *
   * Everything below works and is tested — the card, the refusals that come
   * before it, the trusted row, the red ring, the telling when a payer takes it
   * back. What is not settled is what a person should be able to do afterwards:
   * a payer who has handed money over on trust can still spend it, and Foxy
   * removing its own RECLAIM button does not stop another wallet. That is a
   * design question, not a bug, and until it has an answer an offline phone
   * takes only ecash locked to it — which needs no trust from anybody.
   *
   * Left in place rather than torn out: one constant turns it back on, and the
   * suites still cover both sides of it. */
  var OFFLINE_TO_OFFLINE = false;

  /* Read everywhere, set only by the suites (`FoxyWallet._offlineToOffline`). */
  function offlineToOffline(on) {
    if (on !== undefined) OFFLINE_TO_OFFLINE = !!on;
    return OFFLINE_TO_OFFLINE;
  }

  function offlineOffer(p) {
    if (!offlineToOffline()) return Promise.resolve(false);
    var fn = FoxyWallet._onOfflineOffer;
    if (typeof fn !== 'function') return Promise.resolve(false);
    /* The payer is holding a link open with a clock on it. This tells their
     * phone a person is reading, so their wait stretches and their screen says
     * what it is waiting for rather than looking frozen. */
    if (FoxyWallet.tapAsking) {
      FoxyWallet.tapAsking().catch(function (e) {
        console.warn('[foxy] could not tell the payer a person is deciding:', e && e.message);
      });
    }
    var asked;
    try {
      // in the payment's unit: `amount`, with `sats` only for sats (a dollar payment is 0 sats)
      var u0 = unitOf(p.unit) || 'sat';
      asked = fn({ unit: u0, amount: amountOfRecord(p), sats: u0 === 'sat' ? amountOfRecord(p) : 0,
                   id: p.id, purpose: p.purpose, memo: p.memo });
    } catch (e) {
      console.error('[foxy] the offline risk card threw, so the payment is refused:', e && e.message);
      return Promise.resolve(false);
    }
    return Promise.resolve(asked).then(
      function (yes) { return yes === true; },
      function (e) {
        console.warn('[foxy] the offline risk card was not answered, so the payment is refused:',
                     e && e.message);
        return false;
      });
  }

  /* Change that arrived while this phone had no route to swap it in.
   *
   * It is locked to a key only this phone holds, so it is safe sitting there: the
   * receiver cannot take it back and nobody else can spend it. Written into the
   * same store a locked payment waits in, so the machinery that claims what is
   * waiting picks it up on its own the moment there is a route (`syncClaim`) —
   * there is no second sweep to write and no second thing to forget.
   *
   * Its own id, because the request's belongs to the payment that came in on it. */
  /* Change coming back over a link, before any of it is believed.
   *
   * It was kept as it arrived: "locked to a key only this phone holds, so it
   * is already ours". Nothing checked that. M7 is the other phone's word, and
   * a receiver — or anything that has done the handshake as one — could send a
   * token of any amount, locked to anybody or nobody, signed by no mint, at
   * any moment, and this phone wrote it into the unclaimed store, counted it
   * in the balance and rewrote what the payment had cost (an audit finding).
   *
   * So, before it is kept: it reads; it is this wallet's mint and sats; change
   * was owed, and this is no more than that; and every piece is locked to a
   * key this phone asked for. `signed` says whether the mint's signature on
   * every piece verifies here (NUT-12) — the caller needs that to keep it
   * without a swap, since a lock says who may spend a proof and nothing about
   * whether it is money (mintSigned). */
  /* `unit`: the unit of the payment the change is for (sats when not
   * named), which the change has to be in, by its label and its pieces. */
  function checkChange(token, owed, unit) {
    var info = null;
    try { info = FoxyWallet.tokenInfo(token); } catch (e) {}
    var list = (info && info.proofs) || [];
    var u = unitOf(unit) || 'sat';
    if (!info || !list.length) return { ok: false, why: 'it could not be read', signed: false, sats: 0, unit: u, amount: 0 };
    // satsOf, not Number: a proof's amount is cashu-ts's own type, and coercing it is what v5 will refuse
    var sum = list.reduce(function (a, pr) { return a + (satsOf(pr && pr.amount) || 0); }, 0);
    var inUnit = function (o) { o.sats = u === 'sat' ? sum : 0; o.unit = u; o.amount = sum; return o; };
    var no = function (why) { return inUnit({ ok: false, why: why, signed: false }); };
    var notIt = 'it is not ' + (u === 'sat' ? 'sats' : balanceWord(u));
    // the same pieces twice would be taken for twice what they are (`repeatedProof`)
    if (repeatedProof(list)) return no('it names the same ecash more than once');
    // as the mint made it, with no witness and no blinded lock's key on it (`plainProof`, TAP-H7)
    if (list.some(addedToProof)) return no('its pieces carry a witness or a key this phone did not ask for');
    if ((unitOf(info.unit) || String(info.unit || 'sat')) !== u) return no(notIt);
    if (wallet && wrongUnitPieces(list, String(info.mint || ''), u, wallet).length) return no(notIt);
    var here = wallet ? mintOf(wallet) : '';
    if (!here || canonicalMint(String(info.mint || '')) !== here) return no('it is from another mint');
    if (!(Number(owed) > 0)) return no('no change was owed');
    /* A little over is the receiver paying this phone's fee. Change made at
     * the payer's mint for a crossing is padded by what the swap in will
     * cost here — 853 for 850 owed — and the exact rule refused it, so the
     * payer let the link go, waited thirty seconds for change that had
     * already come, and was sent to scan a code (seen across
     * mints). Over by more than the fee is still refused. */
    if (sum > Number(owed) + changeAllowance(owed)) {
      return no('it is more than the ' + (u === 'sat' ? owed + ' sats' : moneyWords(owed, u)) + ' owed');
    }
    /* Locked to a key this phone asked for change on: a `change-` row, never a till's, an Ecash ID's or a receive
     * request's. A payment a stranger made to this phone's `cid-any-` code, already taken online, passed as change, and
     * passed again for the next payment (red team 2026-11-23, finding 7a). */
    var rows = lockKeys(), pubs = [];
    Object.keys(rows).forEach(function (id) {
      if (id.indexOf('change-') !== 0) return;
      var p = lockPubOf(rows[id]); if (p) pubs.push(p);
    });
    /* All to one of those keys: pieces locked each to a different `change-` key passed, and the swap signs with the first
     * piece's key alone, so the change was taken and could never be swapped in (neon HIGH-06). */
    var locked = pubs.some(function (pub) {
      return list.every(function (pr) { return onlyLockedTo(pr, pub); });
    });
    if (!locked) return no('it is not locked to a key this phone asked for');
    // and never pieces this phone already took, or already holds: the same change "came back" twice (finding 7a)
    if (takenAnyBefore(list)) return no('this phone has already taken that ecash');
    var heldAs = '';
    try { heldAs = heldAlready(token); } catch (eHeld) { heldAs = ''; }
    if (heldAs) return no('this phone already holds that ecash');
    // its pieces, so a later scan of the same change is known for what it is (`dropScannedTwice`)
    try { changeSeenNote(list); } catch (eSeen) {}
    return inUnit({ ok: true, why: '', signed: mintSigned(wallet, list) });
  }

  /* `amount` in the token's own unit, which the kept row takes from the
   * token (`keepUnclaimed`). */
  function keepChange(token, sats, forId) {
    // already here, by another road: kept is kept, and it is not kept twice
    var had = heldAlready(token);
    if (had) {
      console.log('[foxy] that change is already on this phone; not kept a second time');
      return had;
    }
    var id = 'change-' + (forId || String(Date.now()));
    keepUnclaimed(id, token, sats);
    var cu = '';
    try { cu = unitOf((FoxyWallet.tokenInfo(token) || {}).unit) || 'sat'; } catch (e) { cu = 'sat'; }
    console.log('[foxy] change kept for later: ' + (cu === 'sat' ? sats + ' sats' : moneyWords(sats, cu)) + ', locked to this phone');
    return id;
  }

  function dropUnclaimed(id) {
    var all = unclaimed();
    if (!(id in all)) return;
    delete all[id];
    if (!save(UNCLAIMED, all)) {
      // counted once all the same: as landed in this page, and by its pieces noted as taken after a relaunch (`rowSwappedIn`)
      console.warn('[foxy] the claimed payment could not be struck off the unclaimed list;'
        + ' it is counted in the pile alone, and the next claim pass lets the row go');
      return;
    }
    arrivingRowGone(id);
  }

  /* The phone derives no public key past this index, and a walk asks for them in
   * batches of this size (Foxy/Keychain/P2PK.swift: lastScanned, mostScanned). */
  var LOCK_SCAN_TO = 20000;
  var LOCK_SCAN_STEP = 300;

  /* The key for a lock, found by the lock itself rather than by request id.
   *
   * A token that was handed over and then lost — the app closed before it was
   * claimed, a delivery that went nowhere — can be pasted in later, and by then
   * nobody knows which request it belonged to. The locks this phone asked for
   * are all in the store, so the one that matches is the one to use; and when
   * the store itself is gone, the seed still knows them.
   *
   * Resolves with the private key in hex, or '' for a clean no — a lock this
   * wallet's seed does not derive and no row names. `receiveToken` turns '' into
   * the refusal it always gave.
   *
   * It REJECTS when the phone could not answer. Those are different things and
   * the difference is a statement about somebody's money: "that token is locked
   * to someone else's key" is a hard, final thing to tell a person, and a
   * keychain that did not answer is no evidence for it at all. A rejection
   * carries its own words out through `receiveToken`, the payment stays on the
   * unclaimed list, and the next connect tries again. */
  function lockKeyMatching(pubkey, derive) {
    var want = String(pubkey || '').toLowerCase();
    if (!/^0[23][0-9a-f]{64}$/.test(want)) return Promise.resolve('');
    /* A till sale's key (08d-till.js `tillSaleKey`): a cashier code's key L
     * moved by t, noted as its delivery was read (`tillSaleKeep`). Its private
     * half is L's, found as any lock's is (its row, or the walk), plus t; and
     * it must give back the very key asked for. Every road that spends a
     * till's ecash comes through here: the delivery's swap, a try after a
     * lost answer, a token pasted in later. */
    /* By the key's x alone, here and below: the mint reads a lock that way
     * (NUT-11, `sameLockKey`), so a payer who wrote K with the other prefix
     * made ecash the mint lets K's key spend, and a lookup by the whole 33
     * bytes found nothing for it, for good. */
    var sale = tillSaleFor(want);
    if (sale && !sameLockKey(sale.L, want)) {
      var moveBy = sale.t;
      return lockKeyMatching(sale.L, derive).then(function (l) {
        var k = l ? tillSalePriv(l, moveBy) : '';
        var back = '';
        try { back = k ? String(FoxyWallet._lockPubOf(k) || '').toLowerCase() : ''; } catch (e) { back = ''; }
        if (k && !sameLockKey(back, want)) {
          console.warn('[foxy] a till sale’s key did not come back as the key its ecash is locked to; not used');
          return '';
        }
        return k;
      });
    }
    var all = lockKeys(), ids = Object.keys(all), named = '';
    for (var i = 0; i < ids.length && !named; i++) {
      var one = all[ids[i]];
      // a row from before: the key itself, compared the way it always was
      if (one && typeof one.key === 'string') {
        try { if (sameLockKey(derive(one.key), want)) return Promise.resolve(one.key); } catch (e) {}
        continue;
      }
      if (sameLockKey(lockPubOf(one), want)) named = ids[i];
    }
    /* A row names it: one request to the phone, and the walk below is not run.
     * If that index does not open it — the phone refused, the seed was replaced,
     * the row is malformed — the walk still runs, because a token in hand is
     * worth the slow road. A row resolving '' counts as "did not open it": only
     * a rejection used to fall through here, so the one row shape that resolves
     * empty sent a recoverable token away (found in review). */
    if (named) {
      return lockPrivkey(named).then(function (key) {
        return key || walkForLock(want);
      }, function (e) {
        console.warn('[foxy] the index this request kept did not open its lock (' + ((e && e.message) || e)
          + '); walking the seed for it instead');
        return walkForLock(want);
      });
    }
    return walkForLock(want);
  }

  function walkForLock(want) {
    /* No row names it — so walk the path.
     *
     * This is the case the derived key was written for. A restore on a new
     * phone has the twelve words and nothing else: the rows that knew which
     * index each request used were in the old phone's page storage and are
     * gone. The lock the token carries is the only thing left to go on, and
     * the phone can derive every public key on the path and say which index
     * matches. The private half then comes back for that index alone.
     *
     * It is a linear walk and it is not free: at 300 to a batch, a token whose
     * lock is not ours at all costs 67 round trips before it is refused. That
     * is the price of the refusal, not of a payment — a locked token that is
     * ours matches in the first batch or two, because indices start at 0 and
     * count up — and it is only ever paid for a token that carries a lock, so
     * an ordinary paste never touches it.
     *
     * The phone stops at 20,000. A wallet that has asked for twenty thousand
     * payment requests is not the wallet this was written for, and an unbounded
     * walk is an unbounded wait in front of somebody holding a token.
     *
     * A walk that could not finish throws, and does not answer ''. Both used to
     * come back the same way, so a phone that failed on the third batch of
     * sixty-seven told the person their money was somebody else's — with
     * sixty-four batches never looked at (found in review). */
    var found = '';
    var at = 0;
    function stopped(e) {
      var why = (e && e.message) || String(e);
      console.warn('[foxy] the phone stopped walking the lock keys:', why);
      throw new Error('This phone could not check whether that token is yours (' + why + '). Nothing was taken.');
    }
    function walk() {
      if (found || at >= LOCK_SCAN_TO) return Promise.resolve(found);
      var start = at, count = Math.min(LOCK_SCAN_STEP, LOCK_SCAN_TO - at);
      at += count;
      return nativeJson('p2pkPubkeys', { start: start, count: count }, 60000).then(function (j) {
        var keys = (j && j.pubkeys) || [];
        if (!Array.isArray(keys) || keys.length !== count) {
          return stopped(new Error('the phone’s lock keys were not for what was asked'));
        }
        for (var k = 0; k < keys.length; k++) {
          if (!sameLockKey(String(keys[k]).toLowerCase(), want)) continue;
          var index = start + k;
          console.log('[foxy] this token’s lock is this wallet’s own key, at index', index,
                      '— found by walking the seed, with no record of the request it belonged to');
          /* Its own rejection handler: a throw inside this one does not reach
           * the one on the batch below it, so without this it escaped the walk
           * and `receiveToken` rejected with the bridge's own words. */
          return nativeJson('p2pkKey', { index: index }, 60000).then(function (got) {
            var priv = String((got && got.privkey) || '');
            if (!/^[0-9a-f]{64}$/i.test(priv) || !sameLockKey(String((got && got.pubkey) || '').toLowerCase(), want)) {
              return stopped(new Error('the answer for index ' + index + ' was not that lock’s key'));
            }
            found = priv.toLowerCase();
            return found;
          }, stopped);
        }
        return walk();
      }, stopped);
    }
    return walk();
  }

  // `save`, for the reason dropUnclaimed gives: the money is already in.
  function dropLockKey(id) {
    var all = lockKeys();
    if (!(id in all)) return;
    delete all[id];
    save(LOCK_KEYS, all);
  }

  /* The request a lock belongs to, if it is one this phone still has open:
   * the id of its row, or ''.
   *
   * A key can always be found again by walking the seed (`walkForLock`), and
   * online that is all a claim needs — the mint says whether the ecash is
   * still good. Offline nobody says, and "this phone can open the lock" is
   * not "this phone has not been paid this already": a locked token can be
   * spent by nobody but this phone, which means the one phone that may
   * already have spent it is this one. A payer paid by tap, the receiver
   * swapped it in, and later — the receiver now offline — the same token
   * shown as a code was taken again and PAYMENT RECEIVED raised for ecash
   * that was already in the pile and already gone from the mint
   * (tools/live/offline-cross-scenarios.js `replay-claimed`).
   *
   * A row is written when a request is made and goes when it is paid. So a
   * row still here is a request not yet paid, and that — not the key — is
   * what an offline phone can take a locked payment on. */
  function lockRowFor(pub) {
    var want = String(pub || '').toLowerCase();
    if (!/^0[23][0-9a-f]{64}$/.test(want)) return '';
    var all = lockKeys(), ids = Object.keys(all);
    for (var i = 0; i < ids.length; i++) {
      if (sameLockKey(lockPubOf(all[ids[i]]), want)) return ids[i];
    }
    return '';
  }
  /* The unit of the request a lock row was made for: a row with none is a
   * sat request's, as every row was before requests named their unit. */
  function lockRowUnit(id) {
    return recordUnit(lockKeys()[id]);
  }

  /* Taken offline, on this row: a second payment to the same request is not
   * taken on it. The row stays, because the claim still wants its key. */
  function markLockTaken(id, what) {
    var all = lockKeys();
    if (!id || !all[id]) return;
    all[id].taken = String(what || '1');
    mustSave(LOCK_KEYS, all);
  }
  function lockTaken(id) {
    var one = lockKeys()[id];
    return (one && typeof one.taken === 'string') ? one.taken : '';
  }
  /* Paid, by whatever road: every row for these keys goes. `dropLockKey`
   * needs the request's id, and a token scanned in has none — its row was
   * left behind, and with it the right to take the same ecash again. */
  /* By the key's x alone, as `lockRowFor` and `onlyLockedTo` match it (`sameLockKey`): the mint signs for either parity
   * byte, so a payment locked to the other one was taken online and left its request's row, and the same ecash was then
   * taken again with no route (red team 2026-11-22, TAP-C2). */
  function dropLockKeysByPub(pubs) {
    var want = {};
    var xOf = function (k) { k = String(k || '').toLowerCase(); return k.length === 66 ? k.slice(2) : k; };
    (pubs || []).forEach(function (k) { if (k) want[xOf(k)] = true; });
    if (!Object.keys(want).length) return 0;
    var all = lockKeys(), ids = Object.keys(all), gone = 0;
    ids.forEach(function (id) {
      // not a cashier code's: its row serves every payment by that code, and goes with the code (08d-till.js, `tillForget`)
      if (/^till-/.test(id)) return;
      /* nor ANY WALLET's (08e-cashu-id.js, `cidAnyRequest`): its code may be paid again by a second payer, and that
       * payment is found by the row rather than by a walk of the seed; the ID's inbox takes each delivery once (`cidSeenAdd`) */
      if (/^cid-any-/.test(id)) return;
      var pub = lockPubOf(all[id]);
      if (pub && want[xOf(pub)]) { delete all[id]; gone += 1; dropOpenRequest(id); }
    });
    if (gone) save(LOCK_KEYS, all);
    return gone;
  }
  function lockPubsOf(list) {
    var seen = {}, out = [];
    (list || []).forEach(function (pr) {
      var k = String(lockedTo(pr) || '').toLowerCase();
      if (k && !seen[k]) { seen[k] = true; out.push(k); }
    });
    return out;
  }

  /* A request names its unit, and its amount is in that unit (sats, or
   * cents). `sats` is the amount on a sat request and 0 on any other, so
   * nothing that reads sats finds cents there. */
  /* `kept`: the person picked this request's unit for this receive (`paymentRequest`'s `kept`), so what is paid in it
   * stays in it (08c-units.js, `convertDue`). */
  /* `mints`: every mint the request names, `mint` first, where a list was named for it (a till's, 08d-till.js, one
   * mint or several); a payment at any of them answers it (`readPayment`), wherever the phone is by then. */
  function noteOpenRequest(id, amount, mint, purpose, unit, kept, mints) {
    var now = Date.now();
    Object.keys(openRequests).forEach(function (k) {
      if (now - openRequests[k].at > OPEN_REQUEST_MS) delete openRequests[k];
    });
    var u = unitOf(unit) || 'sat';
    var n = Math.max(0, Math.round(Number(amount) || 0));
    openRequests[id] = { amount: n, sats: u === 'sat' ? n : 0, unit: u, mint: mint, at: now, purpose: purpose || 'receive' };
    if (kept === true) openRequests[id].kept = true;
    if (Array.isArray(mints) && mints.length >= 1) openRequests[id].mints = mints.slice();
    var allIds = Object.keys(openRequests);
    if (allIds.length > OPEN_REQUESTS_MAX) {
      allIds.sort(function (a, b) { return (Number(openRequests[a].at) || 0) - (Number(openRequests[b].at) || 0); });
      for (var oi = 0; oi < allIds.length - OPEN_REQUESTS_MAX; oi++) delete openRequests[allIds[oi]];
    }
    saveOpenRequests();
  }

  /* What a sat request was agreed for, when a price was talked over first:
   * the dollars asked for (cents), the payer's price and how old it was, when
   * that was on this phone's clock, the quote it answered, and whether the
   * sats are to be swapped into dollars once they are in (`convert`).
   *
   * Kept on the open request and nowhere else, never put into the request
   * itself, and read back with the payment that answers it (`readPayment`):
   * so only a payment to this very request picks the terms up. Only a sat
   * request that is still open takes them. Every field is checked here, so
   * nothing downstream has to wonder what kind of thing it is holding.
   * Answers whether they were kept. */
  function noteRequestTerms(id, terms) {
    var key = typeof id === 'string' ? id : '';
    if (!key || !Object.prototype.hasOwnProperty.call(openRequests, key)) return false;
    var open = openRequests[key];
    if (!open || recordUnit(open) !== 'sat') return false;
    var t = terms && typeof terms === 'object' ? terms : {};
    var num = function (v) { return typeof v === 'number' && isFinite(v) && v >= 0 ? v : null; };
    var usd = Math.round(Number(t.usd));
    var rate = Number(t.rate);
    open.terms = {
      usd: usd > 0 && isFinite(usd) ? usd : 0,
      rate: rate > 0 && isFinite(rate) ? rate : 0,
      ageMs: num(t.ageMs),
      seenAt: num(t.seenAt),
      from: typeof t.from === 'string' ? t.from.slice(0, 64) : '',
      convert: t.convert === true,
    };
    saveOpenRequests();
    return true;
  }

  /* The two rules every hand-over of ecash has to satisfy, in one place.
   *
   * They were true before this and enforced in three different functions, which
   * is how you end up with a fourth path that satisfies none of them. Written
   * down as one predicate, they can be argued about and tested:
   *
   *   NOTHING GETS STUCK. Whichever party has no route must end up holding
   *   ecash it can still do something with on its own — at a mint it uses, in a
   *   form its own twelve words reconstruct. A phone with no route cannot swap,
   *   cannot melt and cannot move mints, so ecash at somebody else's mint in
   *   its hands is money it can only watch.
   *
   *   NOBODY CAN DOUBLE SPEND, so long as one of the two is online. There are
   *   exactly two ways to get that. The payer has a route, in which case it
   *   swaps into proofs locked to the receiver and the copy it keeps is worth
   *   nothing to it. Or the receiver has a route, in which case it swaps the
   *   moment the ecash lands and the payer's copy is dead within the second.
   *   Neither with a route is neither of those, and it is the case this refuses.
   *
   *   AND IF EITHER IS UNSATISFIED, NOTHING MOVES. Not "moves and is refused at
   *   the far end" — the refusal happens before a proof is touched, because a
   *   swap that need not have happened is counters spent, a pile re-split, and
   *   a token in somebody's hand that has to be got rid of again.
   *
   * `receiverHasRoute` is what the request itself says: a receiver with a route
   * names somewhere to be paid — an onion address, a relay — and one without
   * can name neither. It is the payer's best knowledge and it is the right
   * knowledge, because that field is written by the receiver about itself.
   *
   * Answers `''` when the hand-over is sound, and the reason when it is not.
   */
  function handoverRefusal(o) {
    var payer = !!(o && o.payerHasRoute);
    /* Tri-state. `null` is "they did not say", which is an older Foxy or a
     * request that was scanned rather than tapped — and it is not "no". Guessed
     * from whether the request named an onion address, it read every online
     * receiver whose Tor had not published yet as an offline one, and refused
     * payments that would have settled in a second (tests/change-leg.js).
     * Unknown falls back to what Foxy did before this rule was written down:
     * make the payment and let the receiver, which knows, refuse it. */
    var receiver = (o && o.receiverHasRoute === null) ? null : !!(o && o.receiverHasRoute);
    var locked = !!(o && o.locked);
    var theirMint = !!(o && o.atTheirMint);

    /* Nothing to check against. The receiver knows its own state and is the one
     * that answers; this phone refusing on a silence would refuse every tap
     * from a build older than this field. */
    if (receiver === null) return '';

    /* RULE ONE — NOTHING GETS STUCK. Checked first and excused by nothing.
     *
     * A phone with no route cannot swap, cannot melt and cannot move mints, so
     * ecash from a mint it does not use is money it can only look at. There is
     * no arrangement between the two phones that makes that all right and no
     * switch that should be able to turn it off, which is why it is above the
     * one that has a switch rather than beside it. */
    if (receiver === false && !theirMint) {
      return 'They are offline and this ecash is not from their mint, so they could not '
        + 'do anything with it. Nothing was sent.';
    }

    /* RULE TWO — ONE OF THE TWO MUST BE ONLINE. No exceptions.
     *
     * The receiver has a route: it swaps the instant the ecash lands, and the
     * payer's copy is dead within the second. Or the payer has one: it swaps
     * into proofs locked to the receiver, and the copy it keeps is worthless
     * to it. Nobody online is neither of those.
     *
     * There is a third shape that survives the arithmetic — ecash locked to the
     * receiver, at the receiver's own mint, handed over with neither phone able
     * to reach anything. It takes a payer that swapped while it had a route and
     * lost it before delivering, and it is genuinely safe: the payer cannot
     * spend what it is holding. It is not allowed, because it is a scheme
     * nobody would set out to use and every case a wallet allows is a case it
     * has to keep right for ever. The rule that is easy to
     * say is the rule that is easy to hold: one of you must be online.
     *
     * The single exception has a switch and the switch is off as Foxy ships.
     * What it buys is a person accepting the risk knowingly (HIGH RISK,
     * `offlineOffer`); the receiver is the one who carries it, so the receiver
     * is the one asked. */
    if (receiver === true) return '';           // they settle it themselves
    if (!payer) {
      if (offlineToOffline()) return '';
      return 'You are both offline, so nothing here could settle this payment. '
        + 'One of you needs a connection.';
    }
    /* The payer has a route and the receiver does not, so this phone is the one
     * that has to make the payment safe, and a lock is how. */
    if (locked) return '';
    return 'They are offline, so ecash anyone could spend is not safe to hand them. '
      + 'Nothing was sent.';
  }

  /* A request with no route to pay it by is paid in its own unit or not at
   * all.
   *
   * Dollars to dollars and sats to sats is a hand-over of pieces this phone
   * already holds, and needs nobody. Dollars from bitcoin, or bitcoin from
   * dollars, is a swap between units, which is two Lightning legs at the
   * mint (`swapUnits`): with no route it cannot be done, and saying so before
   * anything moves is the whole of this. Only at a mint that issues both,
   * where the other unit is a thing a person could mean; at a one-unit mint
   * the payment is refused as it always was, by the sum `sendShortfall`
   * does.
   *
   * Null when the payment can go ahead (a route, or enough of the unit
   * here: the pile, and rows of the unit that arrived locked to this phone).
   * Otherwise an error marked `foxyNeedsMint` { title, unit, need, have }:
   * 'NEEDS THE MINT', in the words the card says. */
  function unitHeldRefusal(unit, want) {
    var u = unitOf(unit) || 'sat';
    if (routeOpen()) return null;
    var w;
    try { w = needLocal(); } catch (e) { return null; }
    var at = mintOf(w);
    var units = unitsOf(at, w);
    if (!(units.indexOf('sat') >= 0 && units.indexOf('usd') >= 0)) return null;
    var cover = sendCover(w, Math.max(1, Math.round(Number(want) || 0)), '', u);
    if (!cover.short) return null;
    var other = u === 'usd' ? 'sat' : 'usd';
    var e = /** @type {any} */ (new Error(cover.held > 0
      ? notEnoughWords({ need: cover.need, have: cover.held }, u)
      : 'This request is in ' + balanceWord(u) + '. You hold no ' + balanceWord(u) + ' here, and paying it from '
        + balanceWord(other) + ' needs the mint.'));
    e.foxyNeedsMint = { title: 'NEEDS THE MINT', unit: u, need: cover.need, have: cover.held };
    return e;
  }

  /* An error the payer is told, with the HTTP status that goes with it. */
  function paymentRefused(status, text) {
    var e = /** @type {any} */ (new Error(text));
    e.foxyStatus = status;
    return e;
  }

  /* The payment a payer posted, read and checked against the request it
   * answers, or a throw with foxyStatus. `here` is the mint this wallet is on.
   * Nothing here touches the mint. */
  /* A request with its mints listed (a till's, `open.mints`, one or several)
   * is answered at any of them, whichever the phone is on: one at another is
   * checked by that mint's keys on file (`tillKeysAt`) and taken there
   * (`receiveToken` with `opts.away`). A till that ran at another mint and
   * has closed, the phone gone home, is still paid where it asked to be: a
   * one-mint till's list was not kept, and its payment, locked to this phone,
   * was refused for the phone not being there (review, close-away). Any
   * other request is answered at its mint, with the phone on it, as ever. */
  // `over`: 'tap' for a payment over Bluetooth, which the spent count does not stop (`REQUEST_SPENT_MOST`)
  function readPayment(body, here, over) {
    var j = null;
    try { j = parseBody(String(body || '')); } catch (e) {}
    if (!j || typeof j !== 'object' || Array.isArray(j)) throw paymentRefused(400, 'That is not a payment.');
    var id = typeof j.id === 'string' ? j.id : '';
    var open = id && Object.prototype.hasOwnProperty.call(openRequests, id) ? openRequests[id] : null;
    if (open && (!(Number(open.at) > 0) || Date.now() - Number(open.at) > OPEN_REQUEST_MS)) {
      delete openRequests[id];
      saveOpenRequests();
      open = null;
    }
    // paid a moment ago, and this paid again locked to its key (`paidAgainFor`): read against the request it was
    var again = open ? null : paidAgainFor(id, j.proofs);
    if (again) open = again.open;
    if (!open) throw refundable(paymentRefused(422, 'That payment answers no request open here.'));
    /* Its other half paid first (a till in both, `closeTwin`): already paid, and nothing taken. Being paid at this moment:
     * 409, as a second payment to the one request is (`_requestPaid`). */
    var shut = twinShut(open);
    /* A cashier's, whose other half is being paid at this moment: not 409 here, but waited for (08d-till.js
     * `tillSaleGroup`), and then taken against the sale as it stands (review 2 of b19/till, R6). */
    if (shut && !(open.purpose === 'till' && !open.twinPaid)) throw (open.twinPaid || open.closed) ? refundable(paymentRefused(422, shut)) : paymentRefused(409, shut);
    var mint = typeof j.mint === 'string' ? j.mint.replace(/\/+$/, '') : '';
    var onHere = !!mint && mint === String(here || '').replace(/\/+$/, '');
    var listed = Array.isArray(open.mints) && open.mints.length >= 1
      && open.mints.some(function (m) { return canonicalMint(String(m || '')) === canonicalMint(mint); });
    if (listed) mint = canonicalMint(mint);
    if (!mint || !(listed || (mint === open.mint && onHere))) {
      throw paymentRefused(422, 'That payment is not at the mint the request named.');
    }
    /* In the request's unit, by its label and by its pieces' keysets: a
     * request names its unit, and the same number in the other unit is a
     * different amount of money. Pieces of the mint's dollar keyset sent as
     * "sat" are cents, which would be counted (and, offline, kept) as that
     * many sats, and the other way round. A request from before units were
     * kept is in sats. A till's request with an amount, on a code that takes
     * the other unit too, is paid in it as well, at what it is worth at the
     * till's fresh bitcoin price (08d-till.js `tillPaysAcross`, `tillWorth`):
     * held to its label and pieces the same way. */
    var unit = recordUnit(open);
    var notIn = 'That payment is not in ' + (unit === 'sat' ? 'sats' : balanceWord(unit)) + '.';
    var paidIn = unitOf(j.unit) || String(j.unit || 'sat');
    var across = paidIn !== unit && tillPaysAcross(open, paidIn);
    if (paidIn !== unit && !across) throw paymentRefused(422, notIn);
    if (across && !tillWorth(1, paidIn, unit)) throw paymentRefused(422, tillNoPriceWords(paidIn, unit));
    var notPaidIn = across ? 'That payment is not in ' + (paidIn === 'sat' ? 'sats' : balanceWord(paidIn)) + '.' : notIn;
    // the keys it is read by: the connected wallet's at the mint the phone is on, those kept on file for another
    var kw = (onHere || canonicalMint(mint) === canonicalMint(String(here || ''))) ? wallet : tillKeysAt(mint, paidIn);
    if (!kw && !onHere) throw paymentRefused(422, 'This phone has no keys on file for ' + hostOf(mint) + ', so it cannot read that payment.');
    var proofs = Array.isArray(j.proofs) ? j.proofs : [];
    if (kw && wrongUnitPieces(proofs.filter(function (x) { return x && typeof x === 'object'; }), mint, paidIn, kw).length) {
      throw paymentRefused(422, notPaidIn);
    }
    if (!proofs.length || proofs.length > PAYMENT_PROOFS_MAX) throw paymentRefused(422, 'That payment holds no usable proofs.');
    // each piece once, or the sum below counts ecash that is not there (`repeatedProof`)
    if (repeatedProof(proofs)) throw refundable(paymentRefused(422, 'That payment names the same ecash more than once.'));
    var amount = 0;
    for (var i = 0; i < proofs.length; i++) {
      var p = proofs[i];
      var one = p && typeof p === 'object' ? Number(String(p.amount)) : NaN;
      if (!(one > 0) || !isFinite(one) || typeof p.secret !== 'string' || typeof p.C !== 'string' ||
          typeof p.id !== 'string') {
        throw paymentRefused(422, 'That payment holds a proof Foxy cannot read.');
      }
      amount += one;
    }
    // each an amount its keyset signs, before anything is kept: a forged 2^33 was kept and froze every launch (neon CRIT-02)
    if (!amountsIssued(kw, proofs) || !Number.isSafeInteger(amount)) throw paymentRefused(422, 'That payment holds a proof Foxy cannot read.');
    /* Each piece as the mint made it and nothing else: { id, amount, secret, C, dleq }. A key for a blinded lock (`p2pk_e`,
     * an Ecash ID's alone) or a witness the payer filled in made pieces locked to this phone that this phone could not sign
     * for, shown paid all the same (red team 2026-11-22, TAP-H7). */
    if (proofs.some(function (pr) { return pr.p2pk_e != null; })) throw paymentRefused(422, 'That payment holds a proof Foxy cannot read.');
    /* A till's: forwarded to the keeper as it came, so its lock must be one the keeper's mint spends. One that names a key twice was
     * taken here and never went in there (`namesKeyTwice`, from the Android review). */
    if (open.purpose === 'till' && proofs.some(namesKeyTwice)) {
      throw refundable(paymentRefused(422, 'That payment names one key twice in its lock, so the till cannot pass it on. Pay the request on screen.'));
    }
    proofs = proofs.map(plainProof);
    /* And each signature a point on the curve, as every signature a mint makes is: a made-up one is refused here, with no
     * counter reserved for its swap (review R2). */
    var CT = window.CashuTS;
    if (CT && typeof CT.pointFromHex === 'function' && proofs.some(function (pr) { try { CT.pointFromHex(pr.C); return false; } catch (x) { return true; } })) {
      throw paymentRefused(422, 'That payment holds a proof Foxy cannot read.');
    }
    /* Refused by its mint REQUEST_REFUSED_MOST times already (`reopenTaken`): only pieces whose mint's signature is proved
     * here (NUT-12). Below that, a wallet that sends no proof is taken as ever (review R2). */
    if ((Number(open.refused) || 0) >= REQUEST_REFUSED_MOST && !mintSigned(kw, proofs)) {
      console.log('[foxy] a request refused ' + open.refused + ' times was paid with ecash whose signatures cannot be checked here; not taken');
      throw paymentRefused(422, 'This request now takes only ecash whose signatures can be checked. Ask for a new request.');
    }
    /* Refused as spent at the swap REQUEST_SPENT_MOST times, the pieces spent elsewhere after the checkstate said unspent
     * (`reopenTaken`): it takes nothing more, so a sender who spends its genuine ecash first cannot burn this request's
     * counters again and again (review of b32/lows-sweep, MEDIUM 2). Not a till's request (it reserves no counters) nor a
     * tap. Before the checkstate and the swap: nothing reserved. */
    if ((Number(open.spent) || 0) >= REQUEST_SPENT_MOST && open.purpose !== 'till' && over !== 'tap') {
      console.log('[foxy] a request whose payments were spent elsewhere ' + open.spent + ' times was paid again; not taken');
      throw paymentRefused(422, 'This request takes no more payments. Ask for a new request.');
    }
    /* Net of what the mint keeps when these pieces are swapped in (NUT-18:
     * sum(proofs) minus the input fee must cover the amount). It was the gross
     * sum, so at a mint that charges per piece a payment could add up to the
     * amount and land short of it (an audit finding). Foxy's own payer covers
     * the fee; this is for payments from other wallets. The fee is that of
     * the pieces' own keyset, so a dollar payment is net of the dollar fee. */
    var inFee = 0;
    try { inFee = kw ? swapFeeFor(kw, proofs) : 0; } catch (e) { inFee = 0; }
    var asked = amountOfRecord(open);
    // in the other unit: what it is worth in the request's, after the fee, at the price it is counted at
    var worth = across ? tillWorth(Math.max(0, amount - inFee), paidIn, unit) : null;
    if (across && !worth) throw paymentRefused(422, tillNoPriceWords(paidIn, unit));
    /* A cashier's sale asked with no route, in sats at a price that may be old (08d-till.js `tillPricedOf`). Paid in its
     * own unit, the figure it asks is exact: the price was the till's to choose and the payer's to accept, and a payment
     * short of it is put to the cashier (`short`, `tillRequestPaid`). Paid in the other unit, at this phone's price now,
     * within 2% under pays it, the two prices being apart by that much at most; further under is put to the cashier.
     * Never refused here: it is locked to the keeper, and a refusal would strand it. */
    var priced = open.purpose === 'till' && asked > 0 ? tillPricedOf(open) : null;
    var got = worth ? worth.value : Math.max(0, amount - inFee);
    var shortAsk = false;
    if (priced && got < asked && (worth ? !tillValuePays(got, asked, true) : true)) {
      if (!(worth && tillNearPrice(got, asked))) shortAsk = true;
    } else if (worth && !tillValuePays(worth.value, asked, true)) {
      throw refundable(paymentRefused(422, 'That payment is ' + moneyWords(amount, paidIn)
        + (inFee > 0 ? ', ' + moneyWords(amount - inFee, paidIn) + ' after this mint\u2019s fee' : '')
        + ', worth ' + moneyWords(worth.value, unit) + ' at this till\u2019s bitcoin price. The request was for ' + moneyWords(asked, unit) + '.'));
    }
    if (!priced && !across && asked > 0 && amount - inFee < asked) {
      var say = function (n) { return unit === 'sat' ? String(n) : moneyWords(n, unit); };
      throw refundable(paymentRefused(422, 'That payment is ' + (unit === 'sat' ? amount + ' sats' : moneyWords(amount, unit))
        + (inFee > 0 ? ', ' + say(amount - inFee) + ' after this mint\u2019s fee' : '')
        + '; the request was for ' + say(asked) + '.'));
    }
    /* A key the payer wants change locked to, if they sent one. Checked for shape
     * here and nowhere else: a malformed one would be discovered at the mint with
     * the change already swapped, which is money made and lost in one step. */
    var changeTo = typeof j.changeTo === 'string' && /^0[23][0-9a-f]{64}$/i.test(j.changeTo)
      ? j.changeTo.toLowerCase() : '';
    /* Paid again (`paidAgainOpen`): a till's keeps its request's name and goes to the keeper as extra (`paidBefore`, the
     * request as it was); any other is a request of its own from here on. Last, so nothing is opened for a payment refused above. */
    var paidBefore = null;
    if (again) {
      id = paidAgainOpen(again, encodeToken(mint, proofs, paidIn), proofs);
      if (again.till) paidBefore = again.open;
    }
    /* `unit` is what came, its own; a till's paid in the other unit says the request's (`forUnit`, in which `asked` is),
     * what it was worth there after the fee (`value`) and the price (`rate`). */
    return { id: id, mint: mint, proofs: proofs, unit: paidIn, amount: amount, sats: paidIn === 'sat' ? amount : 0,
             forUnit: unit, value: worth ? worth.value : Math.max(0, amount - inFee), rate: worth ? worth.rate : 0,
             inFee: inFee, purpose: open.purpose, asked: asked, kept: open.kept === true,
             // more than 2% under a sale asked with no route: the cashier is asked whether it pays it (`tillRequestPaid`)
             short: shortAsk, priced: priced,
             // what the request was agreed for, if a price was talked over first (`noteRequestTerms`)
             terms: open.terms && typeof open.terms === 'object' ? open.terms : null,
             changeTo: changeTo,
             /* The payer saying they over-paid on purpose and expect nothing
              * back. Only ever widens what is accepted — an over-payment
              * without it is refused exactly as it was. */
             overpaid: j.overpaid === true,
             // who paid, as the payer names itself to a phone with no route (`payerTag`), or ''
             from: payerIdOf(j.from),
             memo: typeof j.memo === 'string' ? j.memo.slice(0, 200) : '',
             paidBefore: paidBefore };
  }

  /* An ordinary web address a request is paid to, or false. A page on the web
   * asks for ecash this way (NUT-18 `post` with an https address), and it
   * used to be read as nowhere Foxy could pay, so the button said GENERATE
   * ECASH TOKEN at a page that was waiting to be paid. The payment goes there
   * through Tor on a circuit of its own, as a mint is reached, so the page
   * sees a Tor exit and the token and nothing else. https only, no sign-in
   * in the address, no fragment; an onion is the onion kind's. */
  function httpsTarget(t) {
    if (typeof t !== 'string' || t.length > 2048 || !/^https:\/\//i.test(t)) return false;
    var u;
    try { u = new URL(t); } catch (e) { return false; }
    /* An onion with a dot at the end ("…d.onion.") is still an onion to a
     * resolver, and was read as a web address: posted through an exit, or
     * looked up in DNS on the open connection. */
    return u.protocol === 'https:' && !!u.hostname && !/\.onion\.*$/i.test(u.hostname)
      && !u.username && !u.password && !u.hash;
  }

  /* How the payer's wallet can deliver to a request, best first: 'onion' for
   * a POST to an onion address, 'https' for a POST to a web address, 'nostr'
   * for a NIP-17 message; null for none Foxy speaks, when the token is shown
   * instead. The web address before Nostr: its answer says whether the
   * payment was taken, and a relay's does not. */
  function deliveryFor(transports) {
    var list = Array.isArray(transports) ? transports : [];
    for (var i = 0; i < list.length; i++) {
      var t = list[i] || {};
      if (t.type === 'post' && typeof t.target === 'string' && /^http:\/\/[a-z2-7]{55}d\.onion\/[0-9a-f]{16,64}$/.test(t.target)) {
        return { kind: 'onion', target: t.target };
      }
    }
    for (var h = 0; h < list.length; h++) {
      var p = list[h] || {};
      if (p.type === 'post' && httpsTarget(p.target)) return { kind: 'https', target: p.target };
    }
    for (var k = 0; k < list.length; k++) {
      var n = list[k] || {};
      var tags = Array.isArray(n.tags) ? n.tags : [];
      var nip17 = tags.some(function (g) { return Array.isArray(g) && g[0] === 'n' && g.indexOf('17') > 0; });
      if (n.type === 'nostr' && typeof n.target === 'string' && /^nprofile1[02-9ac-hj-np-z]+$/.test(n.target) && nip17) {
        return { kind: 'nostr', target: n.target };
      }
    }
    return null;
  }

  /* The Nostr inbox a request names beside its first road, for a payment
   * whose onion could not be reached: null when it names none Foxy speaks. */
  function nostrFallbackFor(transports) {
    var list = Array.isArray(transports) ? transports : [];
    for (var k = 0; k < list.length; k++) {
      var n = list[k] || {};
      var tags = Array.isArray(n.tags) ? n.tags : [];
      var nip17 = tags.some(function (g) { return Array.isArray(g) && g[0] === 'n' && g.indexOf('17') > 0; });
      if (n.type === 'nostr' && typeof n.target === 'string' && /^nprofile1[02-9ac-hj-np-z]+$/.test(n.target) && nip17) {
        return n.target;
      }
    }
    return null;
  }

  /* An error that carries the token made for a payment it could not deliver,
   * for the token screen to show instead. */
  /** @param {any} e @param {any} made */
  function carryToken(e, made) {
    e.foxyToken = made;
    return e;
  }

  /* A payment posted to an onion address, through Tor (OnionPost.swift).
   *
   * An address made a moment ago is not found at first: Tor publishes it over
   * the next half minute or so. So "could not be reached" is tried again.
   *
   * The receiver hands out an address published well before they showed it
   * (warmSpare, FoxyBridge+Delivery.swift), so most payments now reach one
   * first time. The retry is for the rest, and it is 1.5s rather than 4s: a
   * lookup that fails takes its own time, and waiting four more seconds on top
   * only added to it. Faster than this is not worth it — Tor holds on to a
   * failed lookup for a moment, so asking again immediately gets the same
   * answer back without troubling the directory. Nothing else is: once a payment has
   * been sent, a second copy is not, and a payment whose answer was lost is
   * left to the token's own claim watch, which sees it redeemed.
   *
   * The budget bounds the attempt, not only the gap between attempts.
   *
   * It was 90 s and was read only *between* tries, so one attempt was bounded
   * by nothing the page knew about: `OnionPost.send`'s own default of 120 s,
   * which is also Tor's `SocksTimeout`. In testing a tap that fell back to
   * the onion took 120893 ms and then 130714 ms — one ceiling, then two.
   * Now the remaining budget goes to the phone as the ceiling for that one
   * attempt, and the bridge is given it plus a little slack.
   *
   * 30 s, down from 90. A live rendezvous between two Foxys measured about
   * three seconds. A minute and a half was chosen for an address
   * that might not be published yet; the receiver's is warm before it is shown,
   * so what is left to wait for is a few lookups, and something that has not
   * answered in thirty seconds is not going to. The money is never lost either
   * way — the token is made first and the payer keeps it.
   *
   * That budget is for reaching their phone and handing the payment over, and
   * nothing more (neon audit REL-CONN-29). Once the payment went, the phone
   * gives the answer its own 105 s, as long as the receiver's inbox gives
   * itself to take it (OnionPost.answerPatience): one 30 s for both had a
   * payer whose receiver's mint took 32 s give up on a payment their phone
   * already had, and send the same proofs to three public relays as well. A
   * payment that went and was not answered is "may have reached them"
   * (`ONION_MAYBE`), never a road to try another way. The bridge waits for
   * both and its slack, 135 s at least. The retry, for an address Tor has not
   * found yet, waits 1, 2, 4 and then 8 s, each a quarter either way at
   * random, inside 35 s; an address Tor says will never be reached is not
   * asked again (OnionPost.permanent). */
  var ONION_REACH_MS = 35000;
  var ONION_RETRY_MS = 1000;
  var ONION_RETRY_MOST_MS = 8000;
  var ONION_SLACK_MS = 5000;
  var ONION_ANSWER_MS = 105000;
  var ONION_BRIDGE_LEAST_MS = 135000;
  /* The phone's words for a payment that went and was not answered (OnionPost.swift `answerLostText`). */
  var ONION_MAYBE = /has the payment and did not say whether it took it/;

  /* The wait before the `n`th retry (from 0): `ONION_RETRY_MS` doubled each time up to `ONION_RETRY_MOST_MS`, a quarter
   * either way at random, so payers retrying together do not ask Tor in step. */
  function onionRetryWait(n) {
    var base = Math.min(ONION_RETRY_MOST_MS, ONION_RETRY_MS * Math.pow(2, Math.max(0, n)));
    var b = new Uint8Array(1);
    try { (window.crypto || window.msCrypto).getRandomValues(b); } catch (e) { b[0] = 128; }
    return Math.round(base * (0.75 + (b[0] / 255) * 0.5));
  }

  /* The way to the receiver's onion, opened the moment PAY is pressed (`onionWarm`), beside the mint's work.
   *
   * Measured on two phones (2026-11-26): the token was made in 0.6 s at the same mint, in 5.3 s across two, and only then
   * did Tor start on the receiver's phone, and took 6 to 10 s more to reach it. Opened at PAY, the two run side by side,
   * and the payment goes on the connection Tor has made (OnionPost.Warm) or, where their phone has let that go, on a new
   * stream with the same circuit's name, the rendezvous already made. Nothing is contacted before PAY; nothing of the
   * payment goes on it before the payment is made; a payment that fails or is stopped first lets it go, nothing sent
   * (`onionCool`), and the phone lets it go by itself after 90 s. Everything else about the delivery is as it was: the
   * budget, the retry, what a failure means, and the Nostr fallback where it was allowed. Only for a request that names
   * an onion and did not come over a tap (a tap's payment goes over the link it came on). One at a time. */
  var onionWarmNow = null;
  function onionWarm(req, why) {
    var d = req && req.delivery;
    if (!d || d.kind !== 'onion' || req.viaTap || typeof d.target !== 'string' || !d.target) return null;
    if (!routeOpen()) return null;
    if (onionWarmNow && onionWarmNow.target === d.target && Date.now() - onionWarmNow.at < 80000) {
      if (onionWarmNow.early && !onionWarmNow.paid) {
        onionWarmNow.paid = true;
        console.log('[foxy] pay steps: PAY finds the way opened when the pay screen came up, ' + (Date.now() - onionWarmNow.at) + ' ms ago');
      }
      return onionWarmNow;
    }
    onionCool('another payment');
    var b = new Uint8Array(16);
    try { (window.crypto || window.msCrypto).getRandomValues(b); } catch (e) { return null; }
    var w = { target: d.target, name: hexOf(b), at: Date.now() };
    onionWarmNow = w;
    console.log('[foxy] pay steps: opening the way to their phone now (' + (why || 'PAY') + ')');
    bridgeAsk('onionOpen', { url: w.target, warm: w.name }, 45000).then(function () {
      console.log('[foxy] pay steps: the way to their phone is open, ' + (Date.now() - w.at) + ' ms after it began');
    }, function (e) {
      console.log('[foxy] pay steps: the way to their phone did not open ahead (' + ((e && e.message) || e) + '); the payment asks again as ever');
    });
    return w;
  }

  /* S4, the keeper's 2026-11-26: the way to the receiver's onion opened when the pay screen comes up for a request it
   * can pay, not only at PAY, so the rendezvous is made while the person reads the screen (same mint: about 9 s from PAY
   * to PAID before). The connection alone: nothing of the payment, no request line, nothing of this wallet. Their phone
   * learns that someone has the code open, and when; not who (docs/THREAT-MODEL.md). One at a time: a new pay screen
   * lets the old one go first. Let go after `ONION_EARLY_LIFE_MS` if PAY has not come, and by the screen on every way
   * out (07-history-tokens-mints.js `reqEarlyWatch`). PAY hands it on as it hands S1's (`onionWarm`, same address): fresh,
   * the payment goes on it; stale or ended, on a new stream under its circuit name (OnionPost.warmFresh). False here
   * switches it off: the way opens at PAY only, as S1. */
  var ONION_EARLY_AT_SCREEN = true;
  var ONION_EARLY_LIFE_MS = 60000;
  function onionEarly(req, lifeMs) {
    if (!ONION_EARLY_AT_SCREEN) return '';
    var d = req && req.delivery;
    if (!d || d.kind !== 'onion' || req.viaTap) return '';
    onionCool('a new pay screen');
    var w = onionWarm(req, 'the pay screen opened');
    if (!w) return '';
    w.early = true;
    var life = lifeMs > 0 ? lifeMs : ONION_EARLY_LIFE_MS;
    setTimeout(function () {
      if (onionWarmNow === w && !w.paid) onionCool('no PAY within ' + Math.round(life / 1000) + ' s of the pay screen', w.name);
    }, life);
    return w.name;
  }

  /* The way opened ahead, let go with nothing sent: the payment failed or was stopped before it was made. With `name`,
   * only that one (a screen letting its own go never ends a payment's). */
  function onionCool(why, name) {
    var w = onionWarmNow;
    if (!w || (name && w.name !== name)) return;
    onionWarmNow = null;
    bridgeAsk('onionDrop', { warm: w.name }, 5000).catch(function () {});
    if (why) console.log('[foxy] pay steps: the way opened to their phone is let go, nothing sent (' + why + ')');
  }

  /* The way opened ahead for `target`, handed to its payment once. */
  function onionWarmFor(target) {
    var w = onionWarmNow;
    if (!w || w.target !== target) return '';
    onionWarmNow = null;
    return w.name;
  }

  function deliverToOnion(target, body) {
    var started = Date.now();
    var tries = 0;
    var warm = onionWarmFor(target);
    function attempt() {
      var left = Math.max(ONION_REACH_MS - (Date.now() - started), 3000);
      var ask = { url: target, body: body, timeout: left };
      // the way opened at PAY, on the first try only (`onionWarm`)
      if (warm && tries === 0) ask.warm = warm;
      return bridgeAsk('onionPost', ask,
                       Math.max(ONION_BRIDGE_LEAST_MS, left + ONION_ANSWER_MS + ONION_SLACK_MS)).then(function (text) {
        var s = String(text || '');
        var nl = s.indexOf('\n');
        var code = Number(s.slice(0, nl)) || 0;
        if (code === 200) return true;
        var said = '';
        try { said = String((JSON.parse(s.slice(nl + 1)) || {}).error || ''); } catch (e) {}
        /* A 5xx is no answer about the payment: their phone had the pieces and may have taken them. The token stays
         * as it is and its claim watch decides, as for a website that did not answer (`foxyMaybeSent`). */
        if (code >= 500) {
          var maybe = /** @type {any} */ (new Error(HTTPS_MAYBE));
          maybe.foxyMaybeSent = true;
          throw maybe;
        }
        /* Any other 4xx but a 409 is their no after they had the pieces: a refusal, as one over the tap is (`tapSend`),
         * and `payRequest` deals with it as one (`afterRefusal`), which swaps the pieces back at once. Only a 422 was,
         * and a 400, 404 or 410 left plain ecash they had seen in a token on screen (red team 2026-11-22, TAP-H9).
         * A 422 used to be read as a delivery that failed: the token screen, "Show them this token instead", and a
         * watch that later said it was taken (review 2 of b19/till, R1). A 409 says the request is being paid at
         * this moment, which the tap reads as unconfirmed: the token and its watch, as before. */
        var refused = code >= 400 && code < 500 && code !== 409;
        if (code === 404 || code === 410) {
          var gone = /** @type {any} */ (new Error('That request is no longer open on their phone.'));
          gone.foxyRefused = true;
          throw gone;
        }
        /* Their till's mark (`TILL_KEPT_MARK`) says its keeper has the money, taken as no sale: only on a 422, and said
         * in Foxy's own words, their text after "They said:" (red team 2026-11-22, TAP-M12). */
        var kept = code === 422 && said.indexOf(TILL_KEPT_MARK) === 0;
        if (kept) said = said.slice(TILL_KEPT_MARK.length);
        var e = /** @type {any} */ (new Error(kept ? TILL_KEPT_SAY
          : said ? 'Their wallet did not take the payment: ' + said.slice(0, 200)
          : 'Their wallet did not take the payment (' + code + ').'));
        if (refused) { e.foxyRefused = true; if (kept) { e.foxyKept = true; if (said) e.theySaid = said.slice(0, 200); } }
        throw e;
      }, function (e) {
        console.warn('[foxy] delivering to their onion address:', (e && e.message) || e);
        var said = String(e && e.message);
        /* The payment went and no answer came: their phone may have it. The token stays as it is and its claim watch
         * decides, as for a 5xx, and nothing tries another road (REL-CONN-29). */
        if (ONION_MAYBE.test(said)) {
          var lost = /** @type {any} */ (new Error(HTTPS_MAYBE));
          lost.foxyMaybeSent = true;
          throw lost;
        }
        var wait = onionRetryWait(tries);
        if (/could not be reached/.test(said) && Date.now() - started + wait < ONION_REACH_MS) {
          tries += 1;
          return new Promise(function (r) { setTimeout(r, wait); }).then(attempt);
        }
        throw e;
      });
    }
    return attempt();
  }

  /* A payment posted to the web address the request names, through Tor
   * (FoxyBridge+Delivery.swift `httpsPost`), once. Never twice: a post whose
   * answer was lost may have been taken, and a second copy of the proofs on
   * the wire buys nothing; the token's own claim watch sees it redeemed. Their
   * server's words are not put on screen: it is anybody's website, not
   * another Foxy, and 200 characters of its choosing on a card is not a
   * refusal, it is a notice board. The status is said instead.
   *
   * Taken is any 2xx on the address asked, and nothing else. Only 200 used to
   * count, so a site that answered 201, 202 or 204 had the payment and the
   * person was told it had not arrived. The bridge never follows a redirect
   * for this post and says "redirected N" if one got through: a 301, 302 or
   * 303 turned the POST into a GET with no body, and that GET's 200 used to
   * read as paid while the handler that had the proofs had only said "go
   * elsewhere".
   *
   * A 5xx is not that: their server failing says nothing about whether the handler kept the proofs, so it is "may have reached them"
   * (`foxyMaybeSent`), as no answer is.
   * Any other answer is the site saying no after it has seen the proofs, so
   * it is a refusal (`foxyRefused`) and `payRequest` takes them back at once
   * (`afterRefusal`), as for a refusal over the link. It used to hand the
   * token back to "show them", and there is nobody at a website to show a
   * token to.
   *
   * The page waits as long as the post can run (the Tor session's 60 s) and
   * the bridge is told that ceiling. The page used to give up at 50 s while
   * the post ran on, and said the internal action's name. An answer that
   * never came is not a refusal: the post may have landed, so the token stays
   * as it is and its claim watch decides (`foxyMaybeSent`). */
  var HTTPS_REACH_MS = 60000;
  var HTTPS_MAYBE = 'The payment may have reached them; Foxy is checking.';
  function deliverOverHttps(target, body) {
    return bridgeAsk('httpsPost', { url: target, body: body, timeout: HTTPS_REACH_MS },
                     HTTPS_REACH_MS + ONION_SLACK_MS).then(function (text) {
      var s = String(text || '');
      var nl = s.indexOf('\n');
      var line = nl >= 0 ? s.slice(0, nl) : s;
      var code = /^\d{3}$/.test(line) ? Number(line) : 0;
      if (code >= 200 && code < 300) return true;
      /* A 5xx is their server, or a proxy in front of it, failing: a 502 or a 504 is often the proxy giving up on a handler that went on
       * and took the proofs. Not a no: the token is kept and watched, as for no answer (neon audit REL-CONN-35); the watch only marks it
       * claimed, and RECLAIM on its history row takes it back by hand. Taking it back at once raced the site that had it. */
      if (code >= 500 && code < 600) {
        console.log('[foxy] pay steps: their website answered ' + code + '; the payment may have reached them');
        var m5 = /** @type {any} */ (new Error(HTTPS_MAYBE));
        m5.foxyMaybeSent = true;
        m5.foxyWebsite = true;
        throw m5;
      }
      var e = /** @type {any} */ (/^redirected\b/.test(line)
        ? new Error('Their website sent the payment elsewhere (' + (line.split(' ')[1] || '?') + '), so it was not taken.')
        : code === 404 || code === 410 ? new Error('That request is no longer open at their website.')
        : new Error('Their website did not take the payment (' + (code || line.slice(0, 12) || '?') + ').'));
      e.foxyRefused = true;
      e.foxyWebsite = true;
      throw e;
    }, function (x) {
      var said = String((x && x.message) || x);
      // no answer in time, from the bridge or from the post itself
      if (/did not answer|may have reached them/.test(said)) {
        var m = /** @type {any} */ (new Error(HTTPS_MAYBE));
        m.foxyMaybeSent = true;
        throw m;
      }
      throw x;
    });
  }

  /* A payment handed to the relays the request names, as a NIP-17 private
   * message (Foxy/Nostr). The phone does the wrapping and the sending; the page
   * only says what to send and to whom. One relay taking it is enough — the
   * receiver reads from all of theirs. `ecashId`: a payment to an Ecash ID's day key, which the phone counts as sent only
   * once the relays that ID's inbox reads took it (NostrDelivery `verdict`); every other send goes as before (Build 30). */
  /* (Build 32) `said`, where given, is told how many relays took it (`relays`), for the beta reports' `deliver.id`.
   * (Build 35) `wrapKey`, where given (64 hex, Ecash ID later copies only), signs the outer wrap so the receiver's
   * background look recognizes a copy of a payment already dealt with. */
  function deliverOverNostr(target, body, ecashId, said, wrapKey) {
    var ask = /** @type {any} */ ({ target: target, body: body });
    if (ecashId === true) ask.ecashId = true;
    if (ecashId === true && typeof wrapKey === 'string' && /^[0-9a-f]{64}$/.test(wrapKey)) ask.wrapKey = wrapKey;
    return bridgeAsk('nostrSend', ask, 40000).then(function (count) {
      console.log('[foxy] the payment reached', String(count), 'relay(s)');
      if (said) said.relays = Math.max(0, Math.round(Number(count) || 0));
      return true;
    });
  }

