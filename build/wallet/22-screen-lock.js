    /* ---- the screen lock ---------------------------------------------
     *
     * A PIN in front of the app. The PIN itself is never stored: what is kept
     * is sha256 iterated over a random salt and the digits, so the stored
     * value cannot be turned back into the PIN without trying candidates.
     *
     * Six digits is a million candidates, which an attacker holding this hash
     * can exhaust offline. The iteration count makes that cost real rather
     * than instant; it does not make it impossible. This gates the app, it
     * does not protect the seed — see THREAT-MODEL.md §7.
     */
    PIN_ROUNDS: 120000,

    /* What would this invoice cost, before committing to it?
     *
     * createMeltQuoteBolt11 asks the mint for an amount and a fee reserve and
     * commits to nothing. The confirmation screen needs it: without it the FEE
     * row read UNKNOWN until after the money had gone.
     *
     * The reserve is a ceiling. Whatever routing does not use comes back as
     * change, so the real cost is usually lower and never higher. */
    quoteFee: function (bolt11, opts) {
      // a quote from the mint a late claim is visiting is a quote for the wrong pile (`claimAway`)
      if (claimAway) return homeFirst(function () { return FoxyWallet.quoteFee(bolt11, opts); });
      assertRoute();
      if (!wallet || !bolt11) return Promise.resolve(null);
      /* In the unit it would be paid from: a usd melt quote names the
       * invoice in cents and its reserve in cents (NUT-05 in usd), and the
       * mint's price is read off it (`rate`). */
      var unit = unitOf(opts && opts.unit);
      if (!unit) return Promise.resolve(null);
      var refused = unitRefusal(unit);
      if (refused) return Promise.resolve(null);
      // on the circuit kept ready, when there is one
      var inv = String(bolt11);
      var msat = 0;
      try { msat = Number(FoxyWallet.msatOf(inv)) || 0; } catch (e) { msat = 0; }
      /* `opts.stop()`: whoever asked has stopped listening (the confirmation,
       * PAY pressed on the other balance's quote). No more circuits are
       * built for this one then; the asking already out runs its course. */
      var stop = opts && typeof opts.stop === 'function' ? opts.stop : null;
      /* An invoice that names no amount is quoted for the sats typed beside it (`opts.sats`), as `pay` quotes it, and only
       * in sats: dollars pay no such invoice (`pay`). No sats, or another unit: no quote, and the fee reads UNKNOWN. A mint
       * that does not pay such invoices gives none either (`pay` says so at PAY). */
      var forSats = msat ? 0 : Math.round(Number(opts && opts.sats) || 0);
      if (!msat && (!(forSats > 0) || unit !== 'sat')) return Promise.resolve(null);
      return unitWalletOn(viewNow(wallet), unit).then(function (w) {
        var another = function () { return (stop && stop()) ? null : onCircuit(w); };
        // asked again on another circuit after five seconds of nothing, longer at a slow mint (`askedAgain`), inside the twenty allowed
        return withTimeout(askedAgain(w, 'the mint\u2019s fee quote', function (via) {
          if (!forSats) return via.createMeltQuoteBolt11(String(bolt11));
          var info = null;
          try { info = via.getMintInfo ? via.getMintInfo() : null; } catch (e) { info = null; }
          if (!(info && info.supportsAmountless && info.supportsAmountless('bolt11', unit))) {
            throw new Error(hostOf(mintOf(via)) + ' does not pay invoices that name no amount.');
          }
          return via.createMeltQuoteBolt11(String(bolt11), forSats * 1000);
        }, another, 20000), 20000, 'the mint\u2019s fee quote');
      })
        .then(function (won) {
          var q = won.got;
          var amount = satsOf(q.amount) || 0;
          var rate = null;
          if (unit === 'usd') {
            var r = rateFrom(amount, msat);
            if (r > 0) {
              rate = { usdPerBtc: r };
              mintRates[canonicalMint(mintOf(won.w))] = { usdPerBtc: r, at: Date.now(), mint: canonicalMint(mintOf(won.w)) };
            }
          }
          /* The whole quote, the circuit it answered on and when, beside the
           * two figures the screen shows: `pay` takes it (`opts.quote`) while
           * it is fresh and in the same unit, rather than asking the mint the
           * same thing again. */
          return {
            unit: unit,
            amount: amount,
            feeReserve: satsOf(q.fee_reserve) || 0,
            msat: msat || null,
            rate: rate,
            quote: q, w: won.w, bolt11: inv, at: Date.now(),
            // the sats an invoice with no amount was quoted for: `pay` holds to this quote only for that amount
            forSats: forSats || null,
          };
        })
        .catch(function (e) {
          console.warn('[foxy] could not quote the fee:', FoxyWallet.reason(e));
          return null;
        });
    },

    /* Can this phone cover a melt, the mint's fees included, before anything
     * is made: a Lightning payment, or a payout on chain (`onchainNeed`, which
     * is this)? `sats` is the amount the quote is for and `reserve` the fee
     * reserve it names: the confirmation asks once the quote is in, and does
     * not offer SEND to a payment that is short.
     *
     * The very sum `pay` refuses on (`meltNeed`: the amount, the reserve, this
     * mint's own fee for the split and its fee again on the pieces the melt
     * spends), against the same pile and in the same words (`notEnoughWords`),
     * so the screen and the payment cannot disagree. Answers
     * { ok, need, have, fee, why, unit } with `why` empty when it fits, and
     * null when there is no wallet or nothing to pay. Local, and at once.
     *
     * `opts.unit` is the pile it is paid from; amounts are in that unit (a
     * usd quote's cents). Before the usd wallet has been built once, the fee
     * on the pieces is left to the plain sum: Forge charges none. */
    payNeed: function (sats, reserve, opts) {
      var w;
      try { w = needLocal(); } catch (e) { return null; }
      var unit = unitOf(opts && opts.unit);
      if (!unit) return null;
      var owed = Math.round(Number(sats) || 0) + Math.round(Number(reserve) || 0);
      if (!(owed > 0)) return null;
      var at = mintOf(w);
      var uw = unit === 'sat' ? w : unitWalletNow(unit);
      var mn = meltNeed(uw || null, proofs(at, unit), owed);
      return { ok: !!mn.ok, need: mn.need, have: mn.have, fee: mn.fee, why: mn.ok ? '' : notEnoughWords(mn, unit), unit: unit };
    },

    /* Resolves once the phone has said it has a seed, and an older install
     * has been moved onto it (nativeReady). Boot calls this after the lock and
     * before any mint work.
     *
     * The phone's seed is asked whether it exists, and made if not, never read.
     * A failure is kept for connect to refuse with, and the next connect asks
     * again: a phone that could not answer is not a wallet with no seed. With no
     * bridge there is nothing to ask. */
    /* And, the seed known, a Seed Replace's written-off records looked at against the words in use, not waited for
     * (98a-replace-write-off.js `writeOffReconcile`): a page killed while the phone's Replace alert was up comes back to
     * its rows in the inbox. */
    seedReady: function () {
      if (!bridged()) return Promise.resolve(null);
      return nativeReady().then(function () {
        Promise.resolve().then(writeOffReconcile).then(null, function () {});
        return null;
      }, function (e) {
        seedError = (e && e.message) || String(e);
        console.error('[foxy] the phone could not say whether it has a seed:', seedError);
        return null;
      });
    },

    /* Whether the phone made this wallet's seed in this launch (nativeReady): true from then until the page closes. */
    seedMade: function () { return seedMadeNow; },

    /* For the tests of native secrets (tests/run.js): how many secrets from
     * the phone the page holds, and a restore fetch into that cache. */
    _secretsHeld: function () { return secretCache.size; },
    _fetchSecrets: function (keysetId, start, count, candidate) { return fetchSecrets(keysetId, start, count, candidate || null); },

    /* Called when a mint issues proofs whose DLEQ does not verify. */
    /** @type {?function(*): void} */
    _onMintTrouble: null,
    onMintTrouble: function (fn) { FoxyWallet._onMintTrouble = fn; },
    /* Pieces a restore set aside, out of the balance, because their mint says it proves its signatures and sent no proof
     * with them: [{ host, mint, unit, amount }] (13-restore.js adoptScan). */
    /** @type {?function(*): void} */
    _onSetAside: null,
    onSetAside: function (fn) { FoxyWallet._onSetAside = fn; },
    /* Let go of what is set aside, at one mint or all (no mint named): the pieces stay at their mint, where a restore
     * finds them again. Answers how many pieces went. No screen asks for it yet (review N4). */
    clearUnprovedAside: function (mint) { return setAsideClear(mint); },
    // What is set aside: [{ mint, unit, amount, count }], for the person to act on later. Never in a balance.
    unprovedAside: function () {
      return setAsideRows().map(function (r) {
        return { mint: r.mint, unit: unitOf(r.unit) || 'sat', amount: sumProofs(r.proofs), count: r.proofs.length };
      });
    },

    /* What Foxy has been doing, for the ERRORS and LOGS screens: the native
     * lines and the page's own in one list, oldest first, each
     * { at, text, bad }. Redacted by the phone on the way in (FieldLog.swift)
     * — tokens, invoices, payment requests, onion addresses, nostr keys and
     * long hex are gone before the page can see them, so nothing here can copy
     * out what it never had. `bad` is the short list for ERRORS. */
    fieldLog: function (bad) {
      return bridgeAsk('fieldLog', { bad: !!bad }, 8000).then(function (text) {
        try { return JSON.parse(text) || []; } catch (e) { return []; }
      }, function () { return []; });
    },

    clearFieldLog: function () {
      return bridgeAsk('fieldLogClear', {}, 5000).then(function () { return true; },
                                                      function () { return false; });
    },

    /* The route changed: { tor, progress, everUp, unprotected, ... }.
     *
     * The home screen's banner is drawn from this, and a banner that says
     * the connection is secure must stop saying it the moment it is not —
     * waiting for whatever would have redrawn the screen next is too late
     * for that one. */
    /** @type {?function(*): void} */
    _onPrivacy: null,
    onPrivacy: function (fn) { FoxyWallet._onPrivacy = fn; },

    /* A job took the spare circuit while it was being opened, and the spare then failed: told the circuit's label
     * (03-seed-counters-logs.js, `spareFailedForJob`). */
    /** @type {?function(string): void} */
    _onSpareFailed: null,

    /* A payment found some of this wallet's ecash already spent and removed
     * it: { sats, mint }. */
    /** @type {?function(*): void} */
    _onSpentElsewhere: null,
    onSpentElsewhere: function (fn) { FoxyWallet._onSpentElsewhere = fn; },

    /* Both phones are offline and a payment has arrived that this phone cannot
     * settle: { sats, id, purpose, memo }. The handler returns a promise of true
     * to take it on trust or false to reject it, and the person is the one who
     * answers. No handler means no, which is what Foxy did before the card
     * existed — money is never taken on a question nobody was asked.
     *
     * It is asked over Bluetooth only, and only for the exact amount asked for:
     * both are settled before this is called (offlineOffer). */
    /** @type {?function(*): (boolean|Promise<boolean>)} */
    _onOfflineOffer: null,
    onOfflineOffer: function (fn) { FoxyWallet._onOfflineOffer = fn; },

    /* Change that was made and could not be handed over, said to the screen
     * the moment it happens (07-request-delivery.js, `changeBack`). */
    /* Sats held back at this mint for swaps whose answer was lost, until the
     * mint says whether it made them (04-lost-answers.js, holdInputs). Not in
     * the balance, and the history screen's audit says so. At `mint` when one is named (the history of another mint). */
    heldSats: function (mint) {
      var here = mint ? canonicalMint(String(mint)) : (wallet ? mintOf(wallet) : '');
      var all = load(K.held, {});
      var sum = 0;
      Object.keys(all).forEach(function (id) {
        var h = all[id];
        if (!h || (h.unit && h.unit !== 'sat') || canonicalMint(h.mint) !== here) return;
        sum += sumProofs(h.proofs || []);
      });
      // and what is kept out of the pile in memory because its held copy could not be written (`keepOut`)
      return sum + keptOutSats(here, all);
    },
    /* Sats on their way back from a swap the mint answered after Foxy was
     * put away: the piece was checked unspent and left in the pile as the Tor
     * window closed (`topUpClosing`), the mint took it after all, and the
     * swap's record is still here for the next connection to collect its
     * outputs with. Out of the pile, not held, and nothing on screen said
     * where it was. Named here so the audit and the home screen can. */
    /// Input fees this mint's top-up swaps have cost, which no history row shows (tidyChange).
    topUpFeeSats: function (mint) {
      var here = mint ? canonicalMint(String(mint)) : (wallet ? mintOf(wallet) : '');
      var fees = load(K.topUpFees, {});
      return Math.max(0, Math.round(Number(fees[here]) || 0));
    },

    recoveringSats: function (mint) {
      var here = mint ? canonicalMint(String(mint)) : (wallet ? mintOf(wallet) : '');
      var pile = {};
      proofs(here).forEach(function (p) { if (p && p.secret) pile[p.secret] = true; });
      var held = {};
      try {
        var all = load(K.held, {});
        Object.keys(all).forEach(function (id) {
          ((all[id] && all[id].proofs) || []).forEach(function (p) { if (p && p.secret) held[p.secret] = true; });
        });
      } catch (e) {}
      var sum = 0;
      loadSwaps().forEach(function (r) {
        if (!r || !r.freeInputs || canonicalMint(r.mint) !== here || (r.unit && r.unit !== 'sat')) return;
        (r.inputs || []).forEach(function (p) {
          if (p && p.secret && !pile[p.secret] && !held[p.secret]) sum += satsOf(p.amount) || 0;
        });
      });
      return sum;
    },
    onChangeStuck: function (fn) { FoxyWallet._onChangeStuck = fn; },
    /* A money operation refused for want of room (`roomFor`): what holds the store, by what it is, the words that are
     * true of this store about what frees room (`storeFullWay`), and the text of every sent token nobody is known to have
     * claimed (`tokens`), so the person can copy them before anything is cleared. Said at most every thirty seconds. */
    onStorageFull: function (fn) { FoxyWallet._onStorageFull = fn; },
    /** @type {?function(any): void} */
    _onStorageFull: null,
    // the same, asked: { total, cap, reserve, clearable, trimmable, sent, sentCount, cardLoads, cardLoadCount, money, cards,
    // other, history, sentTokens, cardTokens, words }
    storageReport: function () { return Object.assign(storageReport(), { words: storeFullWay() }); },
    /* A text kept outside Foxy as a file the person puts where they choose (the share sheet, with Copy left out:
     * Foxy/Bridge/TextExport.swift), never the pasteboard, which reaches the person's other devices and never expires.
     * The unclaimed tokens a full store lists, before anything is cleared. Resolves 'saved' or 'cancelled'; nothing of
     * the text is logged. Ten minutes for the person to choose. */
    exportText: function (text, label) {
      return bridgeAsk('exportText', { text: String(text || ''), label: String(label || '') }, 600000);
    },
    /* The unclaimed tokens as one text to export, in two parts said apart, with what each is. */
    unclaimedTokensText: function () {
      var r = storageReport();
      var parts = [];
      if (r.sentTokens.length) {
        parts.push('TOKENS YOU SENT THAT NOBODY IS KNOWN TO HAVE CLAIMED (' + r.sentTokens.length + ')\n'
          + 'Each is money until somebody claims it. Whoever holds the text can claim it, so keep this file to yourself. '
          + 'One that never reached its receiver can be taken back by receiving it in Foxy.\n\n' + r.sentTokens.join('\n\n'));
      }
      if (r.cardTokens.length) {
        parts.push('LOADS PUT ON YOUR CARDS (' + r.cardTokens.length + ')\n'
          + 'Their money is on the card, not in these texts. They are kept so that this phone can take a lost or broken '
          + 'card\u2019s money back after its date; a load whose pieces a card has since paid out reads as spent.\n\n'
          + r.cardTokens.join('\n\n'));
      }
      return parts.join('\n\n\n');
    },
    /** @type {?function(any): void} */
    _onChangeStuck: null,
    /* Change about to be made for a scanned payment, said before the swap so
     * the payment's confirmation can wait for the card (19-bill-split.js). */
    onChangeMaking: function (fn) { FoxyWallet._onChangeMaking = fn; },
    /** @type {?function(any): void} */
    _onChangeMaking: null,

    /* Whether a payment between two offline phones is offered at all.
     *
     * Off as it ships: the card and everything behind it
     * work, and what is unsettled is what a payer should be able to do after
     * handing money over on trust. The suites drive both sides through here, so
     * the day it comes back it comes back tested. */
    _offlineToOffline: function (on) { return offlineToOffline(on); },

    /* A payment taken on trust while both phones were offline turned out to have
     * been spent by the payer: { unit, amount, sats, id }, in the payment's own
     * unit (`sats` is 0 for dollars). The money was shown and counted and is
     * now gone, so this is news, not bookkeeping. The other events here carry
     * `unit` and `amount` the same way: late claims, trust settled, at risk,
     * taken back, change stuck, and the HIGH RISK card's question. */
    /** @type {?function(*): void} */
    _onTrustLost: null,
    /** @type {?function(any): void} */
    _onTrustSettled: null,
    /* A card's payment taken with no route that will not settle, or is late to: { id, sats, cause, date }, `cause` one of
     * spent, retired, unwound (it is over, and out of the balance) or late (the mint has not answered and its date is near;
     * said once a session). `date` is the pieces' date in seconds, 0 for none (08a-flashcard.js, `cardKeptFailed`). */
    /** @type {?function(any): void} */
    _onCardKeptLost: null,
    onCardKeptLost: function (fn) { FoxyWallet._onCardKeptLost = fn; },
    onTrustSettled: function (fn) { FoxyWallet._onTrustSettled = fn; },
    /** @type {?function(any): void} */
    _onLateClaim: null,
    onLateClaim: function (fn) { FoxyWallet._onLateClaim = fn; },
    /* Sats paid to a dollars wallet are in the pile and may be swapped now:
     * told the request id, after the claim that put them there has finished.
     * The app decides whether this is a moment for it (never while put away,
     * nor with money moving) and asks `convertOne`. */
    /** @type {?function(string): void} */
    _onConvertDue: null,
    onConvertDue: function (fn) { FoxyWallet._onConvertDue = typeof fn === 'function' ? fn : null; },
    /* invoices paid while away, claimed by a sweep (`sweepQuotes`): [{ quote, unit, amount, sats }], and one claimed at
     * another mint than the phone is on adds { mint, away, awayAt, dir, hash }, a confirmation as it stands */
    /** @type {?function(Array<any>): void} */
    _onSwept: null,
    onSwept: function (fn) { FoxyWallet._onSwept = fn || null; },
    // a locked payment Foxy was killed in the middle of, rebuilt on reopening: { sats, change }
    /** @type {?function(any): void} */
    _onSendRebuilt: null,
    /* What became of a payment being brought home (`carryHome`'s states),
     * when it is the wallet that found out: on a launch, or a claim made
     * late. */
    /** @type {?function(any): void} */
    _onCarry: null,
    onCarry: function (fn) { FoxyWallet._onCarry = fn; },
    /** @type {?function(any): void} */
    _onMoveFinished: null,
    onMoveFinished: function (fn) { FoxyWallet._onMoveFinished = fn; },
    /** @type {?function(any): void} */
    _onTakenBack: null,
    onTakenBack: function (fn) { FoxyWallet._onTakenBack = fn; },
    /* What became of ecash at risk once there was a route: { state, hash,
     * unit, amount, sats } with state 'safe' (swapped for fresh pieces),
     * 'taken' (the other phone redeemed it after refusing) or 'refunded' (it
     * came back). */
    /** @type {?function(any): void} */
    _onAtRisk: null,
    onAtRisk: function (fn) { FoxyWallet._onAtRisk = fn; },
    onSendRebuilt: function (fn) { FoxyWallet._onSendRebuilt = fn; },
    /* connected, and everything that was waiting for a route has been dealt with: { cardOwed }, the sats that sweep made
     * into money owed to cards that were not here */
    /** @type {?function(any): void} */
    _onCaughtUp: null,
    /* Set by the app. `_putAway(true)` is the phone saying Foxy has left the
     * screen; `_tidying` is true while a small-change top-up is waiting or
     * with the mint, and the phone keeps Tor on the network while it is. */
    /** @type {((on: boolean) => void) | null} */
    _putAway: null,
    /* Native host-approval alert up (true) or down (false): pauses retry timers while the person reads the alert. */
    _hostPrompt: function (on) { setHostPrompt(!!on); },
    /* Foxy has left the screen: no question waiting to be asked again on a fresh circuit is (`askedAgain`, `statesOf`). */
    _stopAskingAgain: function () {
      // (Build 31) the road kept open for a card's tap stops with Foxy put away; a return starts it again (`_resumed`, `keepWake`)
      keepAway = true;
      keepStop();
      torSilentAway();                        // the askings unanswered are counted from the return (`torSilentAsked`)
      var held = askAgainStops.splice(0, askAgainStops.length);
      held.forEach(function (letGo) { try { letGo(); } catch (e) {} });
      return held.length;
    },
    /* Tor was asked for new circuits after askings unanswered since a return, and no mint has answered since
     * (`torSilentAsked`): for the shield on the money card. */
    torRebuilding: function () { return torSilent.until > Date.now(); },
    /* And it went on unanswered after those, with no host answering anything: Tor's connections are being started
     * again (network off and on), for the shield's words. */
    torRestarting: function () { return torSilent.restarting && torSilent.until > Date.now(); },
    // for the tests: the count of askings unanswered in a row since the return, and whether one is counted at all
    _torSilent: function () { return { armed: torSilent.armed, count: torSilent.count }; },
    _tidying: false,
    /** @type {any} */
    _topUp: null,
    /** @param {function(any): void} fn */
    onCaughtUp: function (fn) { FoxyWallet._onCaughtUp = fn; },
    /* A mint switched to at once (`switchTo`, a lazy `connect`) has answered, or has not:
     * { url, ok, why, back, noKeys, ms }. `back`: a switch with no keys on file went back to the mint it was on. */
    /** @type {?function(any): void} */
    _onMintConnected: null,
    /** @param {function(any): void} fn */
    onMintConnected: function (fn) { FoxyWallet._onMintConnected = fn; },
    onTrustLost: function (fn) { FoxyWallet._onTrustLost = fn; },

    /* A paid invoice whose claim failed: { quote, amount, mint, unclaimed }. */
    /** @type {?function(*): void} */
    _onClaimTrouble: null,
    onClaimTrouble: function (fn) { FoxyWallet._onClaimTrouble = fn; },

    /* Invoices paid at the mint but not collected, with why, and in which unit
     * their amount is (cents for dollars). */
    stuckInvoices: function () {
      return load(K.quotes, []).concat(load(K.quotesOld, [])).filter(function (q) {
        // (not one kept and marked ISSUED-unmatched, T6: TRY AGAIN could do nothing for it. Build 33, M1)
        return q && q.unclaimed && !q.issuedUnmatched;
      }).map(function (q) {
        /* A record written before `unsent` was: its reason says whether the
         * mint was asked, in the words a refusal that never left uses. */
        var u = q.unclaimed;
        var unsent = !!u.unsent || NEVER_SENT.indexOf(String(u.reason || '')) >= 0;
        return { quote: q.quote, amount: q.amount, unit: recordUnit(q), mint: q.mint, unclaimed: Object.assign({}, u, { unsent: unsent }) };
      });
    },
    /* What stands in front of the seed (the SECURE FOXY card, 10-pin.js).
     *
     * 'device' is the seed behind Face ID or the phone's passcode, which is
     * what every Foxy did before there was a choice. 'none' moves it to the
     * older keychain item, where the phone's own lock screen is the only thing
     * in front of it. The phone does the moving and never leaves itself
     * without a seed on the way (SeedVault.setProtection). */
    seedProtection: function () {
      return nativeJson('seedProtection', {}).then(function (j) {
        return { mode: j.mode === 'none' ? 'none' : 'device', passcode: j.passcode !== false };
      }, function () { return { mode: 'device', passcode: true }; });
    },

    setSeedProtection: function (mode) {
      var want = mode === 'none' ? 'none' : 'device';
      return nativeJson('seedProtect', { mode: want }, PERSON_MS).then(function (j) {
        if (j.mode !== want) throw new Error('the phone did not change how the seed is kept');
        /* Taking Face ID off reads the seed on the way, and putting it on
         * rewrites it: either way what the page holds is stale. */
        clearNativeSecrets(false, false);
        // (and how the seed is kept, as 08t-prepared-collect.js `prepSeedQuiet` read it)
        prepProtection = want;
        return want;
      });
    },

    /* Forget this wallet's seed.
     *
     * The phone has no delete that leaves it without a seed. Its seedWipe
     * (after its own Delete alert) erases the seed, sets its counters aside and
     * makes a new one; that is what forgetting is. Storage here is left alone,
     * as forgetting always left it. Resolves 'replaced'. Rejects when the phone
     * does not erase it — a No in its alert, a cancelled Face ID, no answer —
     * and then nothing is forgotten (audit W7). Nothing calls it
     * today. */
    seedForget: function () {
      return nativeJson('seedWipe', {}, PERSON_MS).then(function (j) {
        if (j.wiped !== true) throw new Error('the phone did not say it erased the seed');
        clearNativeSecrets(true, true);
        nativeSeedKnown = j.created === true;
        seedReplaced = null;
        return 'replaced';
      }, function (e) {
        throw new Error('The seed was not removed from this phone (' + e.message + '). Nothing was forgotten.');
      });
    },

    /* What cashu-ts hands a customRequest, over the bridge and back.
     *
     * It receives { endpoint, method, requestBody, headers } and must return
     * the parsed response or throw. The mint's own refusals are carried
     * through with their status and body, because claimFailed() reads them to
     * tell "already spent" from "P2PK locked" from a network failure.
     */
    /* Open the road to the mint before it is needed.
     *
     * An invoice is one request, and most of its two to three seconds is not
     * the mint thinking: it is a circuit being built and a connection made on
     * it. The amount is not known until NEXT, so the invoice itself cannot be
     * asked for early, but the road can be opened while the amount is typed.
     *
     * This asked the mint for its keysets on no circuit in particular, from
     * when every request to a mint shared one. Each job has had a circuit of
     * its own since, so the invoice left on a new one and what had been
     * warmed was a road it did not take. It is the circuit kept ready that is
     * opened now, and the invoice takes that one (`warmSpare`, `needNow`). */
    warmMint: function () { return warmSpare(); },
    /* The same for a screen that will ask a mint something within seconds (`warmRoad`): the connected mint's, or
     * `url`'s, at most once a minute a mint, never offline, before Tor is up, or under a switch still to answer. */
    warm: function (url, o) { return warmRoad(url, o); },
    /* For the tests: the circuit kept for the next quote at `url`, '' where there is none. */
    _farRoad: function (url) { var at = canonicalMint(String(url || '')); return farRoadReady(at) ? farRoads[at].label : ''; },
    /* For the tests: a mint host's recent answer times, newest last, and the
     * wait before asking it again (`askAgainWait`; `least` as statesOf's six
     * seconds, `first` for the first asking again). */
    _answerTimes: function (u) { return (answerTimes[busyKey(u)] || []).map(function (a) { return a.ms; }); },
    _askAgainWait: function (u, least, first) { return askAgainWait(u, least, first); },
    // (the suites: how many askings again still have a timer that can fire, tests/flashcard-swap-again.js)
    _askAgainOpen: function () { return askAgainStops.length; },
    // (the suites: the circuits noted as answered on, and all but `keep` forgotten)
    _circuitAnswers: function (keep) {
      if (keep !== undefined) Object.keys(circuitAnswers).forEach(function (l) { if (l !== keep) delete circuitAnswers[l]; });
      return Object.keys(circuitAnswers);
    },
    /* For the tests: whether a circuit is ready, and its label. */
    _spare: function () { return spareReady() ? /** @type {{ label: string }} */ (spare).label : ''; },
    /* For the tests (Build 31): the twin kept ready beside the spare, its label or ''; and whether the road's keeper has a tick armed. */
    _twin: function () { return twinReady() ? /** @type {{ label: string }} */ (twin).label : ''; },
    _keepArmed: function () { return !!keepT; },
    // (the suites: which of every copy's failure a race ends with, `raceVerdict`)
    _raceVerdict: function (errs) { return raceVerdict(errs); },
    // (the suites: the twin kept at another mint for a crossing's landing, its label or '')
    _farTwin: function (url) { var r = farTwins[canonicalMint(String(url || ''))]; return r ? r.label : ''; },
    // (the suites: a card held as a wallet call holds one, until the returned call; and the five minutes a card's screen holds the road for, over)
    _cardHeldTest: function () { var link = {}; cardHeldOpen(link); return function () { cardHeldClose(link, true); }; },
    _holdOver: function () { spareHoldUntil = 0; },
    _holdFor: function (ms) { spareHoldUntil = Date.now() + (Number(ms) || 0); },
    /* For the tests: whether a job's circuit came from the spare, and how it went (`spareRode`). */
    _spareRode: function (label) { return spareRode(label); },

    nativeRequest: function (opts) {
      var o = opts || {};
      /* Room before money, at the one door every request to a mint goes by: a
       * swap, a melt or a mint (a claim) is not sent while the store has no room
       * for what it writes after (`roomFor`), whatever path it came by. The
       * screens' own doors ask first; this is the one nothing goes round. */
      var money = moneyRequestKind(o);
      if (money) { try { roomFor(money, true); } catch (eRoom) { return Promise.reject(eRoom); } }
      /* What this mint says about itself, if it said it a moment ago
       * (cachedKeyBody). GETs of info, keysets and keys only — a POST is never
       * answered from here, so nothing that moves money is.
       *
       * Answers are remembered per circuit as well as per url, so a question
       * asked on a fresh circuit is never answered by what another circuit
       * said — see cacheableKeyUrl. `foxyFresh` says the same thing outright
       * and stays, for a caller that wants no doubt about it:
       * checkKeysetsElsewhere asks a mint for its keysets again on a new
       * circuit, to see whether the keys it handed this wallet are keys it
       * shows anybody else — a keyset shown to one wallet alone marks
       * everything signed with it. Answered from the cache that check would
       * compare an answer with itself and never see a thing. */
      var keyUrl = o.foxyFresh ? '' : cacheableKeyUrl(o.method, o.endpoint, o.foxyCircuit);
      if (keyUrl) {
        var had = cachedKeyBody(keyUrl);
        if (had !== null) {
          try { return Promise.resolve(had ? parseBody(had) : null); }
          catch (e) { forgetMintKeys(keyUrl); }
        }
        // the same question already on its way is shared rather than asked twice
        var going = keyRequestInFlight(keyUrl);
        if (going) return going;
      }
      /* `circuit`: the job's Tor circuit (onCircuit); none, and the phone
       * gives the request one of its own. */
      var busyOnce = false;
      // how many times this swap has been asked again after a mint was too busy to take its lock (`lockBusy`)
      var lockTries = 0;
      // when the request now out left, for how long the mint took to answer it (`noteAnswerTime`)
      var sentAt = 0;
      var ask = function (circuit) { sentAt = Date.now(); mintAsksLeft++; noteRequestLeft(circuit, !!o.foxyWarm); return bridgeAsk('mintRequest', withMark({
        url: String(o.endpoint || ''),
        method: String(o.method || 'GET'),
        headers: o.headers || null,
        circuit: circuit,
        /* cashu-ts's serialiser, not JSON's.
         *
         * Amounts are Amount value objects backed by BigInt, and
         * JSON.stringify throws on a BigInt. So every GET worked — info,
         * keysets, keys — and every POST failed silently inside a promise
         * nobody was awaiting: mint quote, swap, melt. Which is invoice
         * generation, token generation and sending.
         *
         * JSONInt is exported for exactly this. */
        body: o.requestBody ? serialiseBody(o.requestBody) : '',
        // the mint's own clock back with the answer (its `Date` header after the status), for what goes by the mint's time (`mintClockNote`)
        clock: true,
      }), 65000); };
      /* A fresh mark for each request that leaves, asked again ones included,
       * and only for a test mint (`requestMarkFor`); for any other host the
       * message has no such field at all. */
      function withMark(msg) {
        var mark = requestMarkFor(o.endpoint);
        if (mark) msg.requestId = mark;
        /* The spare being opened (`warmSpare`): the phone keeps the connection
         * it makes to the mint for the job that takes this circuit. */
        /* (Build 31) the twin beside it (`warmTwin`): kept in the phone's second slot, beside the spare's, never in place of it. A
         * phone before Build 31 reads only `true`, and asks this one as any question. */
        if (o.foxyWarm) msg.warm = o.foxyWarm === 'twin' ? 'twin' : true;
        /* (Build 32) Not a mint's question (`foxyText`: a block explorer, the help chat; `foxyNoPace`: an address's server, a
         * bank's): the phone leaves it out of the beta reports' mint steps, where it was counted as `mint.other` and its long
         * waits as a mint's timeouts. The block header has its own step (`clock.header`). */
        if (o.foxyText || o.foxyNoPace) msg.notMint = true;
        return msg;
      }
      /* (Build 33) The money journal: a swap, melt or claim is written down here, before it leaves, in the batch the
       * request waits on; its answer marks it done (08p-journal.js). Nothing here changes the request or its answer. */
      var jr = journalBefore(o);
      var asked = ask(o.foxyCircuit ? String(o.foxyCircuit) : '');
      // (and once it has left, the inputs' Ys for its entry: nothing heavier than the entry itself goes before the request)
      journalLeft(jr);
      var run = asked.then(function answered(text) {
        torCarried();
        var s = String(text || '');
        var nl = s.indexOf('\n');
        // "<status>" or "<status> <the mint's Date as unix seconds>" (FoxyBridge.swift `clock`)
        var head = s.slice(0, nl).split(' ');
        var code = Number(head[0]) || 0;
        var raw = s.slice(nl + 1);
        // (from a good answer only: an error page's Date says nothing of the mint's clock, M11)
        if (head.length === 2 && code >= 200 && code < 300) mintClockNote(String(o.endpoint || ''), Number(head[1]));
        /* Too many requests (429). A mint counts them by where they come
         * from, and through Tor that is an exit shared with strangers:
         * forge.flashapp.me turned away nineteen requests in twenty-one from
         * one exit, with an nginx page or `Rate limit exceeded.`, and the same
         * exit was still refused two seconds later (mint survey).
         * A refusal at the door did nothing, so the request is asked once
         * more — on a circuit of its own, which is another exit. */
        /* After 300 to 500 ms, not a second and a half: the exit that was
         * turned away is not the one asked, so the wait is not for the mint
         * to calm down, only so the two are not one burst at it. Once, as
         * before; a second 429 is the answer (`_busyPauseMs` for a suite). */
        if (code === 429) noteMintBusy(String(o.endpoint || ''));
        /* `foxyKeepCircuit` (the help chat): never asked again here. Its 429 is the answer, and the chat decides whether
         * to ask once more, on the same circuit, only while the question is still wanted and the route still open
         * (26x-help-chat.js `hcSend`): a retry here could not see either. */
        if (code === 429 && !busyOnce && !o.foxyKeepCircuit) {
          busyOnce = true;
          var busyPause = Number(FoxyWallet._busyPauseMs) >= 0 && FoxyWallet._busyPauseMs !== undefined && FoxyWallet._busyPauseMs !== null
            ? Number(FoxyWallet._busyPauseMs) : 300 + Math.floor(Math.random() * 201);
          console.log('[foxy] ' + hostOf(String(o.endpoint || '')).split('/')[0] + ' is turning requests away (429); asking once more on another circuit in ' + busyPause + ' ms');
          return new Promise(function (go) { setTimeout(go, busyPause); }).then(function () { return ask(''); }).then(answered);
        }
        /* Parsed the same way, or large amounts lose precision silently. */
        var parsed = null, unread = false;
        try { parsed = raw ? parseBody(raw) : null; } catch (e) { unread = true; }
        // any answer is a mint that is there; 502-504 is a proxy saying it is
        // not. Counted in 98-mint-health.js. (Not for what is not a mint: a record is kept for each address
        // asked, and a block explorer's has the block's hash in it, so every block would add one.)
        if (!o.foxyText) noteMintAnswer(o.endpoint, classifyAnswer(code, null));
        /* A swap refused because the mint could not take its own database lock
         * (`lockBusy`): nothing was done, so the very same request is sent
         * again, on the same circuit, after a short random pause. Twice at
         * most; the third refusal, and any other, is final as before. */
        if (code === 400 && lockTries < LOCK_RETRIES && !o.foxyText && isSwapRequest(o.method, o.endpoint)
            && parsed && lockBusy(typeof parsed.detail === 'string' ? parsed.detail : parsed.error)) {
          lockTries += 1;
          FoxyWallet._lockAsked = (Number(FoxyWallet._lockAsked) || 0) + 1;
          var pause = lockPauseMs();
          console.log('[foxy] ' + hostOf(String(o.endpoint || '')).split('/')[0] + ': mint busy (lock), asked again ('
            + lockTries + ' of ' + LOCK_RETRIES + ', after ' + pause + ' ms; ' + FoxyWallet._lockAsked + ' in all)');
          return new Promise(function (go) { setTimeout(go, pause); })
            .then(function () { return ask(o.foxyCircuit ? String(o.foxyCircuit) : ''); }).then(answered);
        }
        if (code >= 200 && code < 300) {
          /* A mint's answer, and how long it took: what paces asking it again
           * (`askAgainWait`). Only here, on a 2xx: a refusal or no answer at
           * all says nothing about how long the mint takes to do the work.
           * Nor does a melt, which waits on Lightning (`waitsOnLightning`), or
           * what is not a mint's question at all (`foxyNoPace`: a Lightning
           * address's lookup, whose server may share a mint's host). */
          if (!o.foxyText && !o.foxyNoPace && !waitsOnLightning(o.method, o.endpoint)) noteAnswerTime(o.endpoint, Date.now() - sentAt);
          // (and the circuit it answered on, `circuitAnswered`)
          if (o.foxyCircuit && !o.foxyNoPace) noteCircuitAnswered(o.foxyCircuit, o.endpoint);
          /* `foxyText`: the answer as it came, for the few things asked of this road that are not a mint's JSON (a block
           * explorer's hex: build/wallet/08b-block-headers.js). Nothing of a mint's is read out of it. */
          if (o.foxyText) return raw;
          /* A 2xx whose answer cannot be read (not JSON, or a key said twice) is no answer: it was handed on as null, and a caller
           * that reads null as "nothing to say" went on (red team FSV-M3). */
          if (unread) throw new Error('The mint\u2019s answer could not be read, so it was not used.');
          // keys this phone will not use are refused before they are cached
          var badKey = mintKeysProblem(parsed);
          if (badKey) { console.warn('[foxy]', badKey); throw mintAnsweredNo(badKey); }
          // a mint's own description of itself, for the next wallet to ask
          if (keyUrl) rememberKeyBody(keyUrl, raw);
          /* An answer about another quote than the one asked, or in another unit or amount: refused whole, before
           * anything reads it (`quoteAnswerProblem`), and said once. */
          var badQuote = o.foxyText ? '' : quoteAnswerProblem(o.method, o.endpoint, o.requestBody, parsed);
          if (badQuote) {
            console.warn('[foxy] ' + hostOf(String(o.endpoint || '')).split('/')[0] + ' answered about a quote other than the one asked ('
              + badQuote + '); refused, and nothing was done with it');
            var wrongQuote = /** @type {any} */ (new Error('The mint’s answer was not about the quote asked, so it was not used. Nothing was done.'));
            wrongQuote.foxyQuoteRefused = true;
            throw wrongQuote;
          }
          return parsed;
        }
        /* The errors cashu-ts throws itself, not a plain Error.
         *
         * cashu-ts decides by the mint's error code — and by recognising its
         * own MintOperationError. A plain Error carried neither, so everything
         * that reads the code went blind over the bridge. The costliest: a mint
         * on Nutshell 0.18 refuses a signed quote's amended NUT-20 signature
         * with 20008, and cashu-ts retries with the legacy one only on that
         * code — so every signed invoice at such a mint (testnut)
         * failed "Signature for mint request invalid" and was never claimed.
         * Shaped as cashu-ts's own request does: a 400 with a numeric code and
         * a detail is a MintOperationError, anything else an HttpResponseError.
         * status and body still ride along for claimFailed(). */
        var CT = window.CashuTS || {};
        var detail = parsed && typeof parsed.detail === 'string' ? parsed.detail : null;
        var message = detail || (parsed && typeof parsed.error === 'string' && parsed.error)
          || ((o.foxyText ? 'The server' : 'The mint') + ' answered ' + code + '.');
        // said as what it is: nothing was done, and a minute usually clears it
        if (code === 429) {
          message = hostOf(String(o.endpoint || '')).split('/')[0] + ' is turning requests away for now: too many have reached it this way. '
            + 'Nothing was done. Try again in a minute.';
        }
        var err;
        if (code === 400 && parsed && typeof parsed.code === 'number' && detail !== null
            && typeof CT.MintOperationError === 'function') {
          err = new CT.MintOperationError(parsed.code, detail);
        } else if (typeof CT.HttpResponseError === 'function') {
          err = new CT.HttpResponseError(message, code);
        } else {
          err = new Error(message);
        }
        if (parsed && typeof parsed.code === 'number' && err.code === undefined) err.code = parsed.code;
        err.status = code;
        err.body = parsed;
        /* (a refusal whose body is not JSON, CDK's 422 from its JSON reader above all: its first words kept for reading, `keyUnparsed`,
         * and for nothing a screen says) */
        if (!parsed && code >= 400 && code < 500 && typeof raw === 'string' && raw) err.text = raw.slice(0, 300);
        throw err;
      }, function (e) {
        // no answer at all — or refused on this side, which classifyAnswer leaves out
        if (!o.foxyText) noteMintAnswer(o.endpoint, classifyAnswer(0, e));
        throw e;
      });
      if (jr) {
        run.then(function (v) { journalAfter(jr, v, null, lockTries + (busyOnce ? 1 : 0)); },
                 function (e) { journalAfter(jr, null, e, lockTries + (busyOnce ? 1 : 0)); });
      }
      if (keyUrl) noteKeyRequest(keyUrl, run);
      return run;
    },

    pinIsSet: function () { return !!load('foxy.pin.v1', null); },

    /* ---- what guards the SEED, and what guards the SCREEN ----------------
     *
     * One answer, read for two questions, and one switch in the menu for it:
     *
     *   secureChoice()      the SEED. 'device' keeps it behind .userPresence
     *                       in the keychain, so a face is asked when money is
     *                       SPENT and when the twelve words are shown. 'none'
     *                       moves it to the older keychain item, where the
     *                       phone's own lock screen is the only thing in front
     *                       of it. '' is nobody having been asked yet, which
     *                       Foxy reads as 'device' — guarded until someone
     *                       says otherwise.
     *
     *   faceLock()          the SCREEN, by a face. The same stored answer read
     *                       for a second question, because somebody who wants
     *                       a face in front of their money wants one in front
     *                       of the balance and the history too. With no PIN
     *                       the face is the lock; with a PIN it is the quick
     *                       way in, and the PIN is the way in when a face
     *                       will not scan.
     *
     * There was a third, and it is gone. Setting a PIN asked, once, whether a
     * face might stand in for the digits, and kept that answer by itself with
     * no switch anywhere. So somebody set a PIN, let iOS scan their face when
     * it asked, and from then on Foxy opened by face without the PIN screen
     * ever showing, under a menu whose FACE / FINGER LOCK switch was off; the only
     * way to change it was to remove the PIN (reported from a phone). A lock
     * setting the menu cannot show is a lock the person cannot reason about.
     * The switch is the whole of it now: off, a PIN is typed every time; on,
     * a face opens the screen. What that gives up is a face on the keychain
     * with the PIN still typed at every opening.
     *
     * Neither of the Face ID settings used to lock the screen at
     * all. `pinLock()` opened with `if (!W.pinIsSet()) return`, so Face ID on
     * with no PIN was no lock: kill Foxy, open it again, and the balance, the
     * history and the mint were simply there.
     *
     * A face is now a lock in its own right — for somebody who asked for one.
     *
     * ASKED FOR. This read `!== 'none'`, and nobody-has-chosen is '', so a
     * wallet nobody had configured locked its screen behind a face by default:
     * Face ID on opening, Face ID on returning, Face ID at moments the person
     * had never agreed to guard. A lock the person did not choose is not security,
     * it is an obstacle with their money behind it.
     *
     * So the screen is locked by a face only where the answer is `device` —
     * chosen, in the menu. This says nothing about the SEED: `secureChoice`
     * still reads '' as guarded, so spending and showing the words ask the
     * phone exactly as they did. What changes is the balance and the history,
     * which is what a screen lock is about. */
    faceLock: function () { return FoxyWallet.secureChoice() === 'device'; },

    /* Is anything at all in front of the wallet: a PIN, or a face, or both? */
    screenLocked: function () { return FoxyWallet.pinIsSet() || FoxyWallet.faceLock(); },

    /* Face ID or Touch ID. Resolves 'yes', 'no' or 'unavailable'.
     *
     * `passcode` lets the phone's own passcode stand in for a face, and only
     * the screen lock asks for it: when Face ID is the only thing set there is
     * nothing behind it, so a face that will not scan would otherwise mean the
     * money cannot be reached at all. See handleBiometric. */
    biometric: function (reason, passcode) {
      var mh = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.foxy;
      if (!mh) return Promise.resolve('unavailable');
      return new Promise(function (ok) {
        var id = 'b' + Date.now() + Math.random().toString(36).slice(2, 7);
        var settled = false;
        FoxyWallet._scans[id] = {
          ok: function (t) { if (!settled) { settled = true; ok(String(t)); } },
          no: function () { if (!settled) { settled = true; ok('no'); } }
        };
        FoxyStore.post({ action: 'biometric', id: id, reason: String(reason || 'Unlock Foxy'),
                         passcode: !!passcode }, { timeoutMs: 60000 });
        setTimeout(function () {
          if (!settled) { settled = true; delete FoxyWallet._scans[id]; ok('no'); }
        }, 60000);
      });
    },

    /* Which network a receive opens on.
     *
     * The NETWORK sheet answered one question — which network this screen is
     * on — and every receive still began on Lightning whatever the person
     * picked last time. The default was real but invisible and unchangeable. LIGHTNING unless they have said otherwise. */
    defaultRail: function (rail) {
      if (rail === undefined) {
        var saved = load('foxy.rail.default', 'LIGHTNING');
        return (saved === 'CASHU' || saved === 'ON-CHAIN') ? saved : 'LIGHTNING';
      }
      save('foxy.rail.default', (rail === 'CASHU' || rail === 'ON-CHAIN') ? rail : 'LIGHTNING');
      return FoxyWallet.defaultRail();
    },

    /* What they answered on the SECURE FOXY card, and what MENU changes
     * later: 'device', 'none', or '' when they have not been asked yet.
     *
     * This is the SEED's guard. It is the page's copy of where the phone
     * actually keeps the seed (seedProtection), kept here because the page
     * needs it on every wake and asking the phone means asking the keychain —
     * the two are written together in chooseProtection, and the phone's answer
     * is the one that decides. faceLock() reads this same answer for the
     * screen. */
    secureChoice: function (mode) {
      if (mode === undefined) {
        var saved = load('foxy.secure.choice', '');
        return (saved === 'device' || saved === 'none') ? saved : '';
      }
      save('foxy.secure.choice', (mode === 'device' || mode === 'none') ? mode : '');
      return FoxyWallet.secureChoice();
    },

    /* Wrong PINs, counted across launches.
     *
     * The count used to live in the app's memory, so closing Foxy and opening
     * it again gave five fresh tries — and each guess only delayed its own
     * check, so a burst of guesses was all checked anyway. Now the count and
     * the time of the last miss are stored, and while the wait runs a PIN is
     * not checked at all, however many are typed. Five free tries, then 1s,
     * 2s, 4s… up to an hour. A clock moved backwards restarts the wait. */
    PIN_FREE_TRIES: 5,
    PIN_MAX_WAIT_MS: 3600000,

    _pinWait: function (n) {
      return n < FoxyWallet.PIN_FREE_TRIES ? 0
        : Math.min(FoxyWallet.PIN_MAX_WAIT_MS, 1000 * Math.pow(2, n - FoxyWallet.PIN_FREE_TRIES));
    },

    /* { ok } on the right PIN; { ok: false, waitMs, locked } while waiting —
     * the PIN was not checked; { ok: false, waitMs, tries } after a miss. */
    pinAttempt: function (pin) {
      var rec = load('foxy.pin.tries', null) || { n: 0, at: 0 };
      // a miss the store would not keep is still counted for as long as the page lives (red team 2026-11-22, P2-M3)
      var mem = FoxyWallet._pinMissed;
      if (mem && (Number(mem.n) || 0) > (Number(rec.n) || 0)) rec = mem;
      var n = Number(rec.n) || 0, at = Number(rec.at) || 0, now = Date.now();
      var u = window.__foxyUptime;
      var up = (u && typeof u.s === 'number' && typeof u.p === 'number')
        ? u.s + (performance.now() - u.p) / 1000 : null;
      var wait = FoxyWallet._pinWait(n);
      /* Time waited: by the clock and by the phone's uptime, whichever is less.
       * The clock alone could be moved forward in Settings past every wait.
       * Uptime starts again when the phone restarts, and then the clock is
       * all there is. A clock moved back never shortens a wait. */
      var waited = now < at ? 0 : now - at;
      if (up !== null && typeof rec.up === 'number' && up >= rec.up) {
        waited = Math.min(waited, (up - rec.up) * 1000);
      } else if (up !== null && typeof rec.up === 'number') {
        /* The phone restarted since the miss: no more than its uptime is known to have passed. A restart and a clock moved
         * forward together no longer end the wait (red team 2026-11-22, P2-M3). */
        waited = Math.min(waited, up * 1000);
      }
      var left = wait - waited;
      if (wait > 0 && left > 0) return { ok: false, waitMs: left, locked: true };
      if (FoxyWallet.pinCheck(pin)) {
        FoxyWallet.pinTriesClear();
        return { ok: true, waitMs: 0 };
      }
      n += 1;
      FoxyWallet._pinMissed = { n: n, at: now, up: up };
      try { save('foxy.pin.tries', { n: n, at: now, up: up }); } catch (eSave) {}
      return { ok: false, waitMs: FoxyWallet._pinWait(n), tries: n };
    },

    /* Face ID, or a new PIN, is the owner: the count starts again. */
    pinTriesClear: function () {
      FoxyWallet._pinMissed = null;
      try { FoxyStore.removeItem('foxy.pin.tries'); } catch (e) {}
    },

    pinSet: function (pin) {
      var digits = String(pin || '').replace(/\D/g, '');
      if (digits.length < 4) throw new Error('A PIN needs at least four digits.');
      var salt = new Uint8Array(16);
      (window.crypto || window.msCrypto).getRandomValues(salt);
      var saltHex = Array.prototype.map.call(salt, function (b) {
        return ('0' + b.toString(16)).slice(-2);
      }).join('');
      /* A write the store refused said PIN set all the same, and the phone then opened with none (neon MED-05). */
      if (!saveMoney('foxy.pin.v1', {
        salt: saltHex,
        rounds: FoxyWallet.PIN_ROUNDS,
        hash: pinHash(digits, saltHex, FoxyWallet.PIN_ROUNDS),
      })) throw new Error('Foxy could not save the PIN, so no PIN is set. ' + storeFullWay());
      FoxyWallet.pinTriesClear();
      // the answer an older Foxy kept about a face standing in for the PIN: read by nothing now
      try { FoxyStore.removeItem('foxy.pin.bio'); } catch (e) {}
      return true;
    },

    pinCheck: function (pin) {
      var rec = load('foxy.pin.v1', null);
      if (!rec) return true;                       // no PIN set: nothing to check
      var digits = String(pin || '').replace(/\D/g, '');
      var got = pinHash(digits, rec.salt, rec.rounds || FoxyWallet.PIN_ROUNDS);
      // constant-time-ish: compare every character rather than bailing early
      if (got.length !== String(rec.hash).length) return false;
      var diff = 0;
      for (var i = 0; i < got.length; i++) {
        diff |= got.charCodeAt(i) ^ String(rec.hash).charCodeAt(i);
      }
      return diff === 0;
    },

    pinClear: function () {
      try { FoxyStore.removeItem('foxy.pin.v1'); } catch (e) {}
      try { FoxyStore.removeItem('foxy.pin.bio'); } catch (e) {}
      FoxyWallet.pinTriesClear();
      return true;
    },

    /* Ask the native side a question with a one-word answer. */
    _ask: function (action) {
      var mh = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.foxy;
      if (!mh) return Promise.reject(new Error('no bridge'));
      return new Promise(function (ok, no) {
        var id = 'q' + Date.now() + Math.random().toString(36).slice(2, 7);
        var settled = false;
        FoxyWallet._scans[id] = {
          ok: function (t) { if (!settled) { settled = true; ok(String(t)); } },
          no: function (e) { if (!settled) { settled = true; no(new Error(e)); } }
        };
        FoxyStore.post({ action: action, id: id }, { timeoutMs: 4000 });
        setTimeout(function () {
          if (!settled) { settled = true; delete FoxyWallet._scans[id]; no(new Error('timed out')); }
        }, 4000);
      });
    },

    /* How long a PASTE waits for the phone's answer. Every PASTE reads here, and iOS asks "Allow Paste" first (the keeper,
     * 2026-11-24): the phone answers once the person has, so the wait is the person's, not the bridge's. Four seconds read a
     * slow ALLOW as an empty clipboard. */
    CLIPBOARD_WAIT_MS: 60000,

    clipboard: function () {
      return new Promise(function (ok) {
        var mh = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.foxy;
        if (!mh) { ok(''); return; }
        var id = 'c' + Date.now() + Math.random().toString(36).slice(2, 7);
        var settled = false;
        var done = function (text) {
          if (settled) return;
          settled = true;
          delete FoxyWallet._scans[id];
          ok(text || '');
        };
        FoxyWallet._scans[id] = { ok: done, no: function () { done(''); } };
        FoxyStore.post({ action: 'clipboard', id: id }, { timeoutMs: FoxyWallet.CLIPBOARD_WAIT_MS });
        /* The one bridge call that had no deadline. Every other one arms a
         * timer that settles the promise and forgets the id — an answer that
         * never comes left this promise pending for the life of the page, and
         * the paste waiting on it with it. */
        setTimeout(function () { done(''); }, FoxyWallet.CLIPBOARD_WAIT_MS);
      });
    },

    /* Foxy's own page in the Settings app, for a permission refused once
     * that iOS will not ask about again (Bluetooth, the camera). Nothing else
     * can be opened: the native side opens the one URL iOS provides for this. */
    openSettings: function () {
      return bridgeAsk('openSettings', {}, 5000).catch(function () {});
    },

    /* One of the GET DOLLARS screen's companies, by name, in the phone's
     * browser. The addresses live on the native side; this can only pick. */
    openCompany: function (which) {
      return bridgeAsk('openCompany', { which: String(which || '') }, 5000).catch(function () {});
    },

    share: function (text) {
      var mh = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.foxy;
      if (!mh) return false;
      FoxyStore.post({ action: 'share', id: 's' + Date.now(), text: String(text || '') });
      return true;
    },

