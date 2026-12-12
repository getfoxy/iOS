  /* The seventeen functions that read-then-write the proof list, made mutually
   * exclusive. Wrapping here rather than editing nine bodies keeps the lock
   * visible in one place and each function's own code untouched.
   *
   * None of these calls another (checked), so none can wait on itself. The
   * callers that do call them — moveRun, sweepQuotes, splitReconcile,
   * payLnurl, finishMove — stay unwrapped and wait their turn on each call. */
  var HOME_FIRST = { pay: 1, sendToken: 1, receiveToken: 1, reclaimToken: 1, onchainPay: 1 };
  /* And these wait a few seconds for a route that is on its way (`routeSoon`),
   * because each takes a worse branch without one: a token scanned in the
   * first seconds of a session got the HIGH RISK card, a payment was refused
   * for want of a connection that was two seconds off, a send dropped to the
   * pieces on hand. With a route, or with none coming, nothing is waited
   * for. */
  var ROUTE_FIRST = { pay: 1, sendToken: 1, receiveToken: 1, reclaimToken: 1, onchainPay: 1 };
  /* The wallet a locked call was given, if any: one passed as it is (`_onchainClaimAwayWith(ow, …)`) or as `.w`
   * in its options (`claim(q, { w })`, `_sweepMeltsOnce({ w, here })`). */
  function walletGiven(args) {
    for (var i = 0; i < args.length; i++) {
      var a = args[i];
      if (!a || typeof a !== 'object') continue;
      if (a.w && typeof a.w === 'object') return a.w;
      if (a.mint && typeof a.mint === 'object' && a.mint.mintUrl) return a;
    }
    return null;
  }
  /* The options a call was given that name the mint it must pay from (`atMint`), if any. */
  function atMintOf(args) {
    for (var i = 0; i < args.length; i++) {
      var a = args[i];
      if (a && typeof a === 'object' && typeof a.atMint === 'string' && a.atMint) return a;
    }
    return null;
  }
  /* The refusal when the phone is not on mint `m` (null when it is): nothing has left. */
  function notAtMint(m) {
    if (canonicalMint(String(mintUrl || '')) === canonicalMint(String(m || ''))) return null;
    var e = /** @type {any} */ (new Error('Foxy had moved to another mint, so nothing was sent from ' + hostOf(canonicalMint(String(m || ''))) + '.'));
    e.unsent = true;
    e.elsewhere = true;
    return e;
  }
  ['claimQuote', 'claim', 'pay', 'reconcile', 'reclaimToken',
   'receiveToken', 'sendToken', 'importProofs', 'adoptScan',
   /* Settles held payments and puts proofs back: it ran outside the lock, and
    * could return proofs while a payment was spending them.
    *
    * The inner one, not `sweepMelts` itself. `sweepMelts` shares one walk
    * between everyone who asks (00-header-and-mint-errors.js, `sweeping`),
    * and that has to happen in front of the lock: wrapped the other way
    * round, a second caller waits for the first to finish and then runs
    * against a list the first already emptied. */
   '_sweepMeltsOnce',
   // add proofs restored from a lost claim's or a lost swap's counters
   // (the inner walk, one mint at a time: `recoverSwaps` calls it for each mint, as `sweepMelts` does)
   'recoverIssued', '_recoverSwapsOnce',
   // swaps the pieces of a refused payment for fresh ones, or takes spent ones out of the pile
   '_settleAtRiskOnce',
   // rewrites a pile; outside the lock, a payment waiting on the mint saved
   // its older copy over what it had just written. `dedupeProofs` stood beside
   // it here until it was deleted for want of a caller (finding 19)
   'unquarantine',
   // swaps a piece of the pile for small change, and merges the pieces beyond it
   'tidyChange', 'mergePile',
   // and swaps one piece of it to end a run of counters refused request payments left unsigned (20-helpers.js)
   '_requestHeal',
   // and swaps a card's payments taken with no route into the seed's own pieces (08a-flashcard.js `cardFreePrepare`)
   '_cardReseed',
   /* The on-chain paths read the pile, await the mint, then write it back —
    * the same read-then-write every name above is here for. Outside the lock,
    * ecash that arrived while a payout's split was in flight was wiped by the
    * setProofs that followed it, and a claim could drop sats the mint had
    * already issued (tests/onchain-faults.js). None of the three calls another,
    * so none waits on itself; the watcher chains them one at a time anyway. */
   /* And making an address, which writes the same list the claims write: made
    * while a claim was at the mint, it was erased by that claim's save. */
   /* And a claim at another mint (`onchainClaimAway`): it writes the same list, and its proofs to the same store.
    * The inner one, with the wallet for that mint already made outside the lock (`_onchainClaimAwayWith`). */
   /* A payout followed at another mint, the same: its wallet made outside the lock (`onchainFollow`), and the follow itself
    * inside it (`_onchainFollowWith`); made under the lock, a silent mint held it for the wallet's load (ONC-L3). */
   'onchainPay', 'onchainClaim', '_onchainClaimAwayWith', '_onchainFollowWith', 'onchainAddress',
   /* And bringing in what another version of Foxy left (17a-bring-in.js): it works out the piles, asks the mints, then
    * writes them, the same read-then-write. */
   'bringIn'].forEach(function (name) {
    var inner = FoxyWallet[name];
    if (typeof inner !== 'function') return;
    FoxyWallet[name] = function () {
      var self = this, args = arguments;
      /* Read now, while the caller is still on the stack: the late-claim walk
       * marks its own call for exactly that long (`walkCalling`). */
      var own = walkCalling;
      /* And a card's visit to its own mint (08a-flashcard.js, `cardVisit`) marks the calls it makes there itself (`cardVisit` in
       * their options): the rest of what is started meanwhile waits for this phone to be home, as for a late claim's visit. */
      if (!own && cardAway) {
        for (var ai = 0; ai < args.length; ai++) {
          var ao = args[ai];
          if (ao && typeof ao === 'object' && ao.cardVisit === true) { own = true; break; }
        }
      }
      /* Paid from one mint, or not at all (`opts.atMint`: SEND ALL's legs, PAY FROM's payment): checked inside the lock, as
       * the money leaves, so a walk that brought the wallet home (or anything else that moved it) meanwhile makes the call
       * refuse, nothing sent, rather than pay from the mint the phone is on now (review of SEND ALL, M2). SEND ALL holds the
       * visit for its whole run (`saHold`), and its own calls, named by its run (`opts.sendAll`), do not wait for it. */
      var at = atMintOf(args);
      if (!own && at && at.sendAll && saHold && at.sendAll === saHold.id) own = true;
      /* A payment that found some of its ecash spent elsewhere has taken it out
       * of the pile and says so with foxyAgain (retryWithoutSpent): it is made
       * again from what is left, inside the same turn of the lock. At most
       * three times, each of which removed ecash. */
      var attempt = function (left) {
        // some of these answer synchronously (importProofs)
        return Promise.resolve().then(function () { return inner.apply(self, args); }).catch(function (e) {
          if (e && e.foxyAgain && left > 0) {
            e.foxyAgain = false;
            return attempt(left - 1);
          }
          throw e;
        });
      };
      var turn = function () {
        return withProofs(name, function () {
          if (at) { var no = notAtMint(at.atMint); if (no) return Promise.reject(no); }
          return attempt(3);
        }).catch(function (e) {
          // invalid signatures, from whichever operation met them
          /* Against the mint the call was made at: a claim at another mint (the away walk, TRY AGAIN, an on-chain
           * deposit claimed from home) carries that mint's wallet, and naming the connected mint told the person to
           * move an honest balance away while the mint that sent them went unnamed. */
          if (badSignatures(e)) {
            var used = walletGiven(args);
            reportBadSignatures(hostOf(used ? mintOf(used) : (mintUrl || '')),
              name === 'claim' || name === 'claimQuote' ? 'claim' : name === 'pay' || name === 'sweepMelts' ? 'pay' : 'swap');
          }
          throw e;
        });
      };
      /* What a person starts waits for a late claim to bring the wallet home
       * (`claimAway`): in the gaps between that walk's claims the lock is
       * free and the wallet is somebody else's mint, and a payment made then
       * was made there, from that mint's pile.
       *
       * Only these. The sweeps a connect starts belong at whatever mint was
       * connected to, the visit's included, and are left to run there. Nor
       * the walk's own claim, which is what the visit is for; nor change
       * for an overpayment, which is made where the payment was just taken. */
      var changeBack = name === 'sendToken' && args[1] && args[1].purpose === 'change';
      var go = function () {
        if (!HOME_FIRST[name] || own || changeBack) return turn();
        return homeFirst(turn);
      };
      // not the walk's own claim, nor change being made: both only ever run with a route
      // (or for a mint switched to that has not answered yet, `mintComing`: the same wait, for that mint)
      if (ROUTE_FIRST[name] && !own && !changeBack && FoxyWallet._routeWaitMs > 0 && (routeComing() || mintComing())) {
        return routeSoon(FoxyWallet._routeWaitMs).then(go);
      }
      return go();
    };
  });

  /* (Build 34) The wake's prepared claim (08t-prepared-collect.js) is shared, and waited for, outside the proof lock: it files
   * its money under that lock, so a locked caller waiting on it would wait for itself (review of b34/wake-collect, M-new).
   * One who shares it says the money by its own road, and the wake's note for the open goes (`prepToldTake`). */
  (function () {
    var lockedClaim = FoxyWallet.claim;
    var share = function (quoteId, going) {
      return going.then(function (got) { prepToldTake(quoteId); return got; });
    };
    FoxyWallet.claim = function (quoteId) {
      var going = prepRuns[String(quoteId)];
      if (going) return share(quoteId, going);
      return lockedClaim.apply(this, arguments).then(null, function (e) {
        if (e && e.foxyWakeClaim) return share(quoteId, e.foxyWakeClaim);
        throw e;
      });
    };
    var lockedRecover = FoxyWallet.recoverIssued;
    var recover = function (quoteId, away) { return lockedRecover.call(FoxyWallet, quoteId, away); };
    FoxyWallet.recoverIssued = function (quoteId, away) {
      if (claiming[String(quoteId)]) return recoverAfterClaim(quoteId, away, recover);
      return recover(quoteId, away);
    };
  })();

  /* Taking a token in, this wallet's own included, ends any watch on it
   * (dropTokenWatchesFor). */
  ['receiveToken', 'reclaimToken'].forEach(function (name) {
    var locked = FoxyWallet[name];
    if (typeof locked !== 'function') return;
    FoxyWallet[name] = function (text) {
      /* The refund of a refused payment, arriving late as a code: the
       * pieces it was made from are spent, and stop being counted. Known
       * before the token is taken, because taking it strikes its key off. */
      var refundOf = '';
      try { refundOf = name === 'receiveToken' ? atRiskRefundOf(text) : ''; } catch (e0) { refundOf = ''; }
      return locked.apply(this, arguments).then(function (r) {
        if (refundOf) {
          // in the refund's own unit: a dollar refund says its cents as `amount`, and 0 sats
          var ru = unitOf((r && r.unit) || 'sat') || 'sat';
          var rn = Math.round(satsOf(r && (r.amount != null ? r.amount : r.sats))) || 0;
          atRiskRefunded(refundOf, rn, 'row').then(function (how) {
            if (typeof FoxyWallet._onAtRisk === 'function') {
              try { FoxyWallet._onAtRisk({ state: 'refunded', hash: refundOf, sats: ru === 'sat' ? rn : 0, unit: ru, amount: rn,
                                           short: how === 'partial' }); } catch (x) {}
            }
            // a refund for part of it: the mint says which pieces were spent before any is struck (`atRiskRefunded`)
            if (how === 'partial' && routeOpen() && FoxyWallet.settleAtRisk) return FoxyWallet.settleAtRisk();
          }, function () {});
        }
        try { dropTokenWatchesFor(text); } catch (e) {}
        // one of this wallet's own sent tokens, taken back: its entry is no longer waiting
        try { FoxyWallet.forgetClaimedToken(text); } catch (e) {}
        return r;
      });
    };
  });

  /* For the console and the tests: how many locked calls are running — 1 while
   * one runs, 0 between. It never counts callers still waiting: the count goes
   * up when a call starts, not when it joins the chain. This used to say
   * "queued or running", which it never measured. */
  FoxyWallet.proofLockDepth = function () { return proofDepth; };
  FoxyWallet.giveUpWaiting = function () { giveUpWaiting(); };
  // and who, for how long: null between calls (the diary's, 09-melt-paste-switch.js)
  FoxyWallet.proofLockHolder = function () {
    return proofDepth > 0 ? { what: proofHolder, ms: Date.now() - proofSince } : null;
  };

  /* The last price this phone was told, back off the disk (K.rate).
   *
   * It used to live only in `_rate`/`_rateAt`, so killing the app threw it away.
   * That is fine with a route — the next fetch is a second away — and useless
   * without one, which is exactly when there is no next fetch: a phone
   * relaunched in airplane mode came up with no price at all, twenty-two seconds
   * after being told 84,746.
   *
   * Restored, never trusted as current. `rate()` still serves it for only a
   * minute before asking again, and every screen that shows it shows its age.
   * A stored figure outside the sane band, or with no timestamp, is ignored:
   * this is a convenience, and a wrong price is worse than none. */
  (function lastPriceBack() {
    try {
      var kept = load(K.rate, null);
      if (!kept || typeof kept !== 'object') return;
      var n = Number(kept.rate);
      var at = Number(kept.at);
      if (!isFinite(n) || n < 5000 || n > 1000000) return;
      if (!isFinite(at) || at <= 0 || at > Date.now() + 86400000) return;
      FoxyWallet._rate = n;
      FoxyWallet._rateAt = at;
      // `rate()`'s minute, as it stood before the relaunch
      FoxyWallet._askedAt = at;
      console.log('[foxy] the last price this phone was told: '
        + Math.round(n) + ', ' + Math.round((Date.now() - at) / 1000) + 's ago');
    } catch (e) {}
  }());

  /* The hosts this wallet already used, told to the native side at load.
   *
   * The first request to a host Foxy has not used now waits for an Allow in an
   * iOS alert (HostApprovals). A wallet from before that would have been asked
   * about its own mint on the first launch, so its saved mint, every mint it has
   * connected to and its contacts' payment domains are carried over. The native
   * side accepts this once, the first time the version runs; after that it
   * changes nothing, so a script injected later cannot add a host this way.
   * Sent before anything asks a mint: messages reach the native side in order. */
  (function carryOverHosts() {
    var mh = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.foxy;
    if (!mh) return;
    var hosts = [];
    function add(u) {
      try { var h = new URL(String(u || '')).hostname; if (h) hosts.push(h); } catch (e) {}
    }
    add(load(K.mint, ''));
    (load(K.mints, []) || []).forEach(add);
    (load('foxy.contacts', []) || []).forEach(function (c) {
      var h = String((c && c.handle) || '').trim().replace(/^lightning:/i, '');
      var at = h.indexOf('@');
      if (at > 0) hosts.push(h.slice(at + 1));
      else if (/^lnurl1/i.test(h)) { try { add(FoxyWallet.decodeLnurl(h)); } catch (e) {} }
      else add(h);
    });
    bridgeAsk('hostsKnown', { hosts: hosts }, 5000).catch(function () {});
  }());

  /* And the change a token asked for, once the token is in. Here rather than
   * at each door a token comes through — the scan, the paste, the receive
   * screen's own scan — so none of them can forget it. Not waited for: the
   * payment is in, and the change is a second thing that follows it. */
  (function () {
    var take = FoxyWallet.receiveToken;
    FoxyWallet.receiveToken = function (text, opts) {
      return take.call(FoxyWallet, text, opts).then(function (r) {
        if (r && Number(r.changeDue) > 0) {
          try { FoxyWallet.changeForScanned(text, r); }
          catch (e) { console.warn('[foxy] change for a scanned token:', e && e.message); }
        }
        return r;
      });
    };
  }());

  // no keeper's till is open as the page opens, whatever an app killed in one left on file (`tillKeeperForget`)
  tillKeeperForget();

  // and the mint lists in today's spelling of each mint, each once (`mintListTidy`)
  try { mintListTidy(); } catch (e) { console.warn('[foxy] the mint lists could not be tidied:', (e && e.message) || e); }

  /* (when this phone began to write down what it asks its cards to sign, once, as the first page of this build opens: a card's
   * receipt from before then is matched to this phone's rows by its time, 08a-flashcard.js `cardSignedSince`) */
  try { cardSignedSince(); } catch (e) { /* stamped at the first note or the first look instead */ }

  /* The store's growth trimmed as the page opens (`trimStore`): the notes'
   * kept tokens and the audit trail to their budgets, nothing that money or a
   * recovery reads. Here, last, so every budget it reads is set. Measured and
   * trimmed again whenever an operation needs room (`roomFor`, `mustSave`). */
  /* Tight when the store opens without room for a swap: the phone that lost
   * a payment opened with 5.1 million characters, which the ordinary budgets
   * leave above the cap when its notes' tokens are ones nothing can yet prove
   * claimed. */
  (function trimAtLaunch() {
    try {
      // the per-operation holds an earlier build of this fix wrote, if any are left
      dropOldHolds();
      var tight = storeBytes() - reserveBytes() + STORE_ROOM.swap > storeCap();
      trimStore(tight);
      // and the store's reserve, written where the store has room for it (`growReserve`)
      if (!growReserve()) console.error('[foxy] storage: the store\u2019s reserve could not be written; payments wait until there is room');
      if (storeBytes() - reserveBytes() + STORE_ROOM.swap > storeCap()) {
        console.error('[foxy] storage: ' + storeBytes() + ' bytes in use after the trim; money that needs the mint waits for room (clear history, or the claimed tokens the mint is asked about)');
      }
    } catch (e) { console.warn('[foxy] storage: the trim at launch failed:', e && e.message); }
  }());
  // for the tests: the store as measured, and the trim (tests/store-full.js)
  FoxyWallet._storeBytes = storeBytes;
  FoxyWallet._trimStore = trimStore;
  FoxyWallet._storeRoom = STORE_ROOM;
  // (the money guard's parts, for tests/money-record-first.js only: where the tests' hooks are on, as a test's page alone sets them)
  if (typeof window !== 'undefined' && window.__foxyTestHooks === true) {
    FoxyWallet._moneyGuard = { newWallet: newWallet, watchReserved: watchReserved, watchLockedOutputs: watchLockedOutputs };
  }
  FoxyWallet._tidySentTokens = tidySentTokens;
  // for the tests: the card loads' sweep (`cardLoadsSpent`), and its hour's notes made older by `ms` (tests/card-loads-spent.js)
  FoxyWallet._cardLoadsSpent = function (at) { return cardLoadsSpent(wallet, at || mintUrl); };
  FoxyWallet._cardLoadsAge = function (ms) {
    Object.keys(cardLoadsAskedAt).forEach(function (k) { cardLoadsAskedAt[k] -= Math.max(0, Number(ms) || 0); });
  };
  FoxyWallet._roomShort = function () { roomShortAt = Date.now(); };
  // (no per-operation holds any more: the store keeps one reserve, `growReserve`)
  FoxyWallet._holds = function () { return []; };
  FoxyWallet._reserve = function () { return reserveNow(); };
  FoxyWallet._mustSave = mustSave;
  // for the tests: the hooks that wait for the store and the ones that do not (tests/store-doors.js)
  FoxyWallet._storeDoors = storeDoorLists;

  // the screen door, last, over everything above (98z-store-doors.js); nothing while the old store is the truth
  storeDoors(FoxyWallet);
  /* Every API that takes a card's link holds it for as long as it runs (`cardHeldRun`, 08a-flashcard.js): the mint is asked of a card's
   * change only once every link is let go (`cardWhenFree`). */
  ['cardAdd', 'cardChangePin', 'cardClaim', 'cardEmptyAndReset', 'cardGiveUp', 'cardGuestLook', 'cardKeysAsk', 'cardLook', 'cardMend', 'cardPay',
   'cardPickup', 'cardPickupPay', 'cardDropPay', 'cardDropAdd', 'cardQrTap', 'cardQrLoad', 'cardQrSearch', 'cardQrAdd', 'cardQrLoadFast', 'cardRenew', 'cardChangeFill', 'cardChangeLoad', 'cardRepoint', 'cardReset', 'cardSetLimit', 'cardSetUp', 'cardSetUpFor', 'cardSetUpSign', 'cardSetUpForSign', 'cardTransfer',
   'cardWithdraw', 'cardWrite'].forEach(function (name) {
    var fn = FoxyWallet[name];
    if (typeof fn !== 'function') return;
    FoxyWallet[name] = function (link) {
      var self = this, args = arguments;
      return cardHeldRun(link, function () { return fn.apply(self, args); });
    };
  });
  // (for the suites: how many card links a call holds now, and whether the mint may be asked)
  FoxyWallet._cardLinksHeld = function () { return cardHolding.length; };
  FoxyWallet._cardWhenFree = function (fn, ms) { return cardWhenFree(fn, ms); };
  FoxyWallet._cardHoldFor = function (link) { cardHeldOpen(link); return function () { cardHeldClose(link); }; };
  FoxyWallet._cardHeldAsks = function () { return cardHeldAsks.slice(); };
  // (for the suites: the once-a-launch check of stored pieces never checked, run now; resolves how many it checked)
  FoxyWallet._dleqSweep = function () { return dleqSweep(); };
  // (for the suites: the pieces this phone just wrote, forgotten, as a minute later, `cardWroteNote`)
  FoxyWallet._cardWroteClear = function () { cardWroteHere = {}; };
  // (for the suites: the fast load of several against a stand-in's answers, `cardFastMany`)
  FoxyWallet._cardFastMany = function (t, entries, each) { return cardFastMany(t, entries, each); };
  // (the openings a card has free for a payment's change, `cardOpeningsFree`: eight before 3.3, sixteen on it; for the price suite)
  FoxyWallet._cardOpeningsFree = function (card) { return cardOpeningsFree(card); };
  // (for the suites: the journal's launch again, as a new page would make it, and its in-memory view dropped, 08p-journal.js)
  FoxyWallet._journalRelaunch = function () { jFlush(); jHead = null; aHead = null; jLaunched = false; journalLaunch(); };
  // (for the suites: one entry written as the wallet writes it, and the cap in characters, `jBytesMost`)
  FoxyWallet._journal = function (kind, fields) { var id = journal(kind, fields); jFlush(); return id; };
  // (for the suites: what waits written now, `jFlush`)
  FoxyWallet._journalFlush = function () { jFlush(); };
  // (for the suites: a history row written and changed as the wallet writes them, `logTx`, `amendTx`)
  FoxyWallet._logTxTest = function (row) { return logTx(row); };
  FoxyWallet._amendTxTest = function (hash, fields) { return amendTx(hash, fields); };
  FoxyWallet._journalBytesMost = function () { return jBytesMost(); };
  // (for the suites: a relay delivery through the phone, to time it, `journalRelay`)
  FoxyWallet._journalRelayTest = function () { return bridgeAsk('nostrSend', { target: {}, body: '' }, 2000); };
  window.FoxyWallet = FoxyWallet;
  /* (Build 33) The journal's launch: steps left open by the last run, the balances, the clock (08p-journal.js). A tick after the
   * page's script, so the build stamp (zz-build-stamp.js) is on each entry, and never while a newer Foxy's store is here. */
  setTimeout(function () { try { journalLaunch(); } catch (e) {} }, 0);
})();
