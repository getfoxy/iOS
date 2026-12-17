    /* ---- receiving ----------------------------------------------------- */

    /* Ask the mint for a quote. Returns the same shape the screens expect, so
     * `hash` here is the quote id rather than a payment hash. */
    invoice: function (sats, memo, opts) {
      var amount = Math.round(Number(sats));
      if (!(amount > 0)) return Promise.reject(new Error('Ask for an amount above zero.'));
      /* In a unit: 'sat' (the default, as every call before units) or 'usd',
       * in cents. The invoice is a mint quote in that unit (NUT-04), asked by
       * the wallet of that unit, and its record says the unit, so whatever
       * claims it later claims it into that unit's pile. */
      var unit = unitOf(opts && opts.unit);
      var refused = unitRefusal(opts && opts.unit);
      if (refused) return Promise.reject(refused);
      // not at a mint a late claim is visiting: asked once the phone is home (`claimAway`)
      if (claimAway) {
        var self = this, args = arguments;
        return homeFirst(function () { return FoxyWallet.invoice.apply(self, args); });
      }
      var w;
      // on the circuit kept ready, when there is one (`needNow`)
      try { w = needNow(); } catch (e) { return Promise.reject(e); }
      var at = mintOf(w);
      /* A till's invoice (`opts.lockPub`, 08d-till.js): its claim mints ecash
       * locked to the keeper and sends it there, and its record says where. */
      var tillExtra;
      if (opts && opts.lockPub) {
        try {
          var tp = tillTermsFor(opts.lockPub, unit || 'sat', at);
          // its ecash locked to a key of this invoice's own (08d-till.js `tillSaleKey`), never the code's key itself
          var sale = tillSaleNew(tp);
          tillExtra = /** @type {any} */ ({ lockPub: sale.lock, tillNonce: sale.nonce, till: true, tillPass: tp.id, tillTo: tp.to, tillExp: tp.exp });
          // the part that is a tip, on a code that offers tips (`opts.tillTip`, in the invoice's unit): sent to the keeper with it
          var tipAsk = Math.round(Number(opts.tillTip) || 0);
          if (tipAsk > 0 && tp.tips === true) tillExtra.tillTip = Math.min(tipAsk, Math.round(Number(amount) || 0));
        } catch (eTill) { return Promise.reject(eTill); }
      }

      // no default description: 'Foxy' on every invoice told the payer and the mint which wallet this is
      /* Asked again on another circuit after five seconds of nothing,
       * longer at a mint that has lately been slow (`askedAgain`, in
       * `makeQuote`), each asking with a one-time key of its own, so the two
       * quotes share nothing the mint could join them by. The first to
       * answer is the invoice, and it is its key that is kept. The other, if
       * it comes, is a quote nobody was shown. The record is written in the
       * same step (`keepQuote`). */
      /* An invoice of this phone's own (not a till's, which is the keeper's money) has a row in history from now on
       * (08c-units.js `invoiceRowWrite`): its record says so (`inv`), so a row a kill kept from being written is written later. */
      var extra = tillExtra || { inv: 1 };
      var askedBy = null;
      return unitWalletOn(w, unit).then(function (via) {
        askedBy = via;
        return makeQuote(via, amount, memo || '', unit, extra);
      }).then(function (made) {
        var q = made.q;
        // (`opts.replaces`: the quote of the code this one takes the place of on the same screen; its row goes, M2)
        if (invoiceRowWanted(made.record)) invoiceRowWrite(made.record, false, opts && typeof opts.replaces === 'string' ? opts.replaces : '');
        /* (Build 34) its claim made ready for SOMETHING NEW's wake, after the invoice is on its way to the screen and never in its
         * way (08t-prepared-collect.js); only where SOMETHING NEW is on */
        if (invoiceRowWanted(made.record) && newLoad().on) {
          var rec = made.record, by = made.w || askedBy;
          setTimeout(function () { prepLater(by, rec); }, 0);
        }
        var expiry = Number(q.expiry) || 0;
        return {
          bolt11: q.request,
          hash: q.quote,
          unit: unit,
          amount: amount,
          // sats only for a sat invoice: a usd invoice's amount is cents
          sats: unit === 'sat' ? amount : 0,
          /* The mint that issued it, for whoever files it (a bill's rows are
           * quote ids: `splitSave`). The wallet may be somewhere else by the
           * time this is read. */
          mint: at,
          // the mint sets the window, not us — often minutes, not hours
          expiresIn: expiry ? Math.max(60, expiry - Math.floor(Date.now() / 1000)) : 900,
          /* When the mint says the quote ends, in ms, or null. A usd quote at
           * Forge lives sixty seconds: the screen counts it down and asks
           * for a new one when it lapses. */
          expiresAt: expiry ? expiry * 1000 : null,
          qr: FoxyWallet.qr(q.request),
        };
      });
    },

    /* The watch on this invoice asks its mint now, and quickly for `ms` more
     * (twenty seconds unless said, a minute at most). False when nothing is
     * watching it. Nothing is believed on the strength of this: it is only
     * when the mint is asked.
     *
     * `opts.paid`: the kicker saw this very mint settle the invoice (a card's
     * sats melted into the code on screen, 26f-flashcard.js `fcUsdLand`: the
     * melt answered "paid" at the mint that made the code). The claim is then
     * made at once, with no question first; refused as not paid, the questions
     * begin as for any kick. The question and the second after its answer
     * came to three seconds a round over Tor, and the sats were claimed seven
     * seconds after the melt had answered (2026-11-01). */
    watchKick: function (quoteId, ms, opts) {
      var w = FoxyWallet._watches && FoxyWallet._watches[String(quoteId || '')];
      return !!(w && w.kick(ms, opts));
    },

    /* The watch on this invoice asks its mint nothing for `ms` (a minute at most; 0 lets it go now): a card has signed to pay
     * the receive screen directly, so the invoice beside it is not the one being paid, and its questions only crowd the card's
     * swap on the same mint (the XS log, 2026-11-29: a poll a second through a 26 s swap). Nothing else changes: the record
     * stays, the socket stays, a kick (the socket's PAID, a payer's word) ends the hold at once, and the clock picks up where it
     * was when the hold ends. False when nothing is watching it. */
    /* The receive screen's invoice `quoteId` was not what paid it: a card paid the screen directly (26f-flashcard.js, `fcMoved`). Its
     * record is kept, marked (`byCard`), and the sweep asks it at its next pass and then once in QUOTE_SIDELINED_AGAIN_MS until it has
     * expired (`quoteSidelined`), so a payment made to the code after the card paid is claimed in this launch. False where there is
     * no such record. */
    quoteByCard: function (quoteId) {
      var id = String(quoteId || '');
      if (!id) return false;
      var hit = false;
      var list = load(K.quotes, []).map(function (e) {
        if (!e || e.quote !== id) return e;
        hit = true;
        return Object.assign({}, e, { byCard: Date.now() });
      });
      if (hit) {
        save(K.quotes, list);
        delete quoteSideAsked[id];
      }
      // a card paid the screen directly: retire its unused NOT PAID YET invoice row (the record and its key stay)
      invoiceRowRetire(id);
      return hit;
    },

    /* Retire an unused waiting/expired invoice row when its receive screen was paid another way (tap, Cashu request, card). */
    retireInvoiceRow: function (quoteId) {
      return invoiceRowRetire(quoteId);
    },

    watchHold: function (quoteId, ms) {
      var w = FoxyWallet._watches && FoxyWallet._watches[String(quoteId || '')];
      return !!(w && w.hold(ms));
    },

    /* Watch a quote until it is paid, then CLAIM it. The claim is the step a
     * server-backed wallet does not have: until it runs, the sats sit at the
     * mint and this device holds nothing. */
    watch: function (quoteId, onPaid, opts) {
      var o = opts || {};
      var started = Date.now();
      var deadline = started + (o.timeoutMs || 900000);
      /* (Build 32) the beta reports' `receive.ln`, for a watch a person waits on (`early`, the receive screen's): from the
       * watch's start, as the request goes up, to the money claimed, with how many times the mint was asked about the
       * quote (`checks`, banded by the phone) and the claims that failed before it (`retries`). Said once, at the end: `ok` when a claim
       * takes the money, however many tries it took; `failed` only where the watch gives up (bad signatures, or its last try, the
       * sweep taking over). Review of 2be2bdcc, M1: the first failed claim said `failed` and the retry that took the money said nothing. */
      var lnBegan = started, lnChecks = 0;
      // (Build 33) said once a quote, by this watch's claim or by the lost answer brought back (08j-diagnostics.js `diagLnSay`)
      if (o.early) diagLnBegin(quoteId, lnBegan, function () { return { checks: lnChecks, retries: claimFails }; });
      var done = false;
      var timer = null;
      /* The caller let go. Its own flag, because `stop` alone only clears the
       * timer, and between passes there is no timer to clear: a pass is a
       * request over Tor and takes a second of every three, so a screen closed
       * during one had its watch armed again by the answer — with nothing left
       * holding the handle that could stop it. An invoice abandoned in testing
       * was still being asked about every three seconds a minute and a half later.
       * `done` cannot carry this: a failed claim sets it
       * back to false to try again. */
      var halted = false;
      /* The mint that made the invoice, which is the only one to ask.
       *
       * Each question went to whichever mint the wallet was on at that
       * moment. A phone that goes to a payer's mint to take a payment and
       * carry it home is on that mint for a while, with its own invoice
       * still on screen behind it: that invoice was asked about there every
       * three seconds, a quote the mint had never heard of, at a mint that
       * turns a phone away for asking too often (twenty-odd questions a
       * minute in testing, while it waited on that same mint for a fee quote
       * that then timed out). */
      var madeAt = '';
      /* And its unit, said to the screen with the amount: a usd invoice's
       * amount is cents, and the screen reads `unit` before anything else. */
      var unitQ = 'sat';
      try {
        var mineQ = load(K.quotes, []).filter(function (e) { return e && e.quote === quoteId; })[0];
        madeAt = canonicalMint(String((mineQ && mineQ.mint) || mintUrl || ''));
        unitQ = recordUnit(mineQ);
      } catch (e) { madeAt = canonicalMint(String(mintUrl || '')); }
      var paidSay = function (got, more) {
        var n = Math.round(Number(got) || 0);
        return Object.assign({ hash: quoteId, unit: unitQ, amount: n, sats: unitQ === 'sat' ? n : 0 }, more || {});
      };
      /* Asked from wherever the phone is: at another mint than `madeAt`, with a wallet made for that mint
       * (`awayWallet`), which connects the phone nowhere. It was not asked at all ("asked when the phone is back"), so
       * an invoice made on a visit and paid once the phone was home was never claimed from home. Built once per watch,
       * outside the proof lock: only the claim takes it. */
      var awayW = null;
      var awayFor = function () {
        return !!madeAt && canonicalMint(String(mintUrl || '')) !== madeAt;
      };
      /* The mint this watch asks: `madeAt` from away. Its "too many" is the one that paces the questions; the
       * connected mint's said nothing about this one. */
      var askedMint = function () { return awayFor() ? madeAt : mintUrl; };
      // what the screen is told of a payment claimed away: where its sats are
      var awaySay = function (on) { return on ? { mint: madeAt, away: true } : {}; };

      function stop() {
        if (timer) { clearTimeout(timer); timer = null; }
        if (hedgeStop) { hedgeStop(); hedgeStop = null; }
        if (unsub) { try { unsub(); } catch (e) {} unsub = null; }
        if (FoxyWallet._watches && FoxyWallet._watches[quoteId] === mine) delete FoxyWallet._watches[quoteId];
      }

      /* Asked now, and every second for a little while (`watchKick`).
       *
       * An invoice two minutes old is asked about every ten seconds, which is
       * right for a QR code waiting on a stranger and wrong the moment there
       * is a reason to think it has just been paid: a payer's phone held
       * against this one, saying so. Bounded, so it cannot become a poller
       * that never slows down again. */
      var fastUntil = 0;
      var asking = false;
      /* The question out now, asked once more on a circuit of its own when it has said nothing for eight seconds
       * (`hedge`, below): a quote's state is a read, and two of them change nothing. Let go with the watch. */
      var hedgeStop = /** @type {?function(): void} */ (null);
      /* A kick on the word of the mint itself (`watchKick`'s `paid`): the next thing this watch does is the claim, not
       * a question. Taken by `settle(true)` when nothing is in flight, else by the answer to what is. */
      var sure = false;
      // asked nothing until then (`watchHold`): a card is paying the screen directly
      var heldUntil = 0;
      var mine = {
        /* The phone's socket said this quote's state (`_quotePushed`), from the mint it was opened to (`mint`; a push
         * that names another is not this watch's). It never slows the poll, which keeps its own pace beside the socket
         * whatever the socket says or does not say (instant pay): a socket that opens and then hears nothing, or says
         * PAID for an invoice the mint has not settled, costs nothing; it can only make a payment seen sooner. A PAID or
         * ISSUED is a reason to ask the mint now, over HTTP, before anything is claimed (`kick`). Any other word is the
         * socket's end (`CLOSED`: the mint's, the frame cap's, the keepalive's, a refused subscribe, the fifteen minutes',
         * Foxy put away): it may be tried again from a later poll (`pushStart`'s rule). */
        pushed: function (state, mint) {
          if (done || halted) return false;
          if (mint !== undefined && (!pushAt || canonicalMint(String(mint)) !== canonicalMint(pushAt))) return false;
          if (state === 'PAID' || state === 'ISSUED') {
            socketWorks = true;
            var idle = !asking;
            var kicked = mine.kick(20000);
            // the question this started is the socket's: its PAID is logged as seen by the socket (`seenBy`)
            if (idle && asking) pushLed = true;
            return kicked;
          }
          if (state === 'UNPAID') return true;
          if (unsub || pushOut) console.log('[foxy] watch: the mint\u2019s socket ended; polling goes on at its own pace');
          socketWorks = false;
          unsub = null;
          return true;
        },
        // whether the socket has proved itself, and the wait the watch's clock would take now (pay-speed reads both)
        works: function () { return socketWorks; },
        nextWait: function () { return nextDelay(); },
        hold: function (ms) {
          if (done || halted) return false;
          var n = Math.max(0, Math.min(Number(ms) || 0, 60000));
          heldUntil = n ? Date.now() + n : 0;
          // let go: asked now, in place of the pass the hold put off
          if (!n && !asking) { if (timer) clearTimeout(timer); timer = null; poll(); }
          return true;
        },
        // whether it is held now (pay-speed reads it)
        held: function () { return Date.now() < heldUntil; },
        kick: function (ms, ko) {
          if (done || halted) return false;
          heldUntil = 0;
          fastUntil = Date.now() + Math.max(1000, Math.min(Number(ms) || 20000, 60000));
          // never away: a claim from another mint goes through the pass that makes its wallet (`awayW`)
          if (ko && ko.paid && !awayFor() && !mintBusy(askedMint())) {
            sure = true;
            if (!asking) { if (timer) clearTimeout(timer); timer = null; settle(true); }
            return true;
          }
          /* Waiting on its clock: ask now. Mid-question: the next one comes
           * a second after the answer. Never a second question beside the
           * first — `timer` still held the clock that had just fired, so a
           * hurry during a question started another chain of them, and
           * every hurry after that another (simulator: thirteen
           * questions in ten seconds). */
          /* And not at all while the mint is saying "too many": the hurry
           * is then only a shorter wait, never an extra question. */
          if (!asking && !mintBusy(askedMint())) { if (timer) clearTimeout(timer); timer = null; poll(); }
          return true;
        },
      };
      FoxyWallet._watches = FoxyWallet._watches || {};
      FoxyWallet._watches[quoteId] = mine;

      function nextDelay() {
        if (o.pollMs) return o.pollMs;
        // a mint that has just said "too many" is asked no more than once in five seconds
        if (mintBusy(askedMint())) return 5000;
        if (Date.now() < fastUntil) return 1000;
        var age = Date.now() - started;
        /* The first seconds, while the person shows the code to a payer who is paying it (PERF-APP-06): asked every second,
         * then every two. Only for a watch that says so (`o.early`: the receive screen's own invoice); a split bill's
         * shares, watched ten at a time and again every 25 minutes, ask as before (review of b4/pay, L1). The mint's
         * "too many" above still paces it; `o.pollMs` a suite's own. */
        if (o.early && age < POLL_EARLY_MS) return 1000;
        /* A usd quote lives a minute, and a mint with no socket for mint
         * quotes (Forge) tells nobody when it is paid: asked every two
         * seconds for its whole life, so the claim comes while it can. */
        if (unitQ !== 'sat' && age < 70000) return 2000;
        /* Never slower for a socket (instant pay): a socket's word, even PAID or ISSUED, is the mint's word only once the
         * mint says it over HTTP, and a socket that has said something may go quiet the next moment. The old back-off to
         * eight and thirty seconds made a forged or early PAID, or a socket that went silent, cost up to half a minute. */
        // two seconds to two minutes, five to five, ten to fifteen, then thirty (five was ten from two minutes on)
        return age < 120000 ? 2000 : age < 300000 ? 5000 : age < 900000 ? 10000 : 30000;
      }

      /* Instant path: the mint pushes the state change down an open socket.
       * Per NUT-17 it replays the current state on subscribe, so a payment that
       * landed between creating the quote and subscribing is not missed. */
      var unsub = null;
      var socketWorks = false;
      // the mint the socket was asked for (`pushStart`): a push is read only from it
      var pushAt = '';
      // the socket's tries (`pushStart`): how many, when the last began, and whether one is being opened now
      var pushTries = 0, pushLast = 0, pushOut = false;
      // the question out now was started by the socket's PAID (`pushed`), for the log line that says which saw it
      var pushLed = false;
      var claimFails = 0;
      // the slow claims after the three fast ones (REL-CONN-36): how many, and how long each waits
      var CLAIM_SLOW_TRIES = 5;
      function claimSlowWait() {
        var base = Number(o.claimSlowMs) > 0 ? Number(o.claimSlowMs) : 60000;
        var b = new Uint8Array(1);
        try { (window.crypto || window.msCrypto).getRandomValues(b); } catch (x) { b[0] = 128; }
        return Math.round(base + (b[0] / 255) * base / 2);
      }

      /* No socket from the page. cashu-ts would open wss://<mint>/v1/ws for NUT-17, and a
       * WebSocket from the page cannot be routed through the native side: it
       * resolves and connects in the clear whatever this app believes about
       * Tor. That socket is what leaked mint.macadamia.cash in capture 4.
       * Polling below does the same job a few seconds slower.
       *
       * The phone's own socket instead (PERF-APP-06, `mintQuoteSubscribe`): over Tor only, on this invoice's own circuit,
       * to a mint that says it takes NUT-17 for mint quotes. Instant pay, on or off by `MINT_PUSH` (with the phone's own
       * switch): the phone's socket has the relay sockets' keepalives (REL-CONN-01/02), without which iOS ended it at sixty seconds;
       * Android has no socket for it yet. What it says is never taken as paid: it only asks now (`kick`), and the mint is
       * asked over HTTP before anything is claimed. Polling goes on beside it at its own pace, never slower.
       *
       * Tried when the watch begins, and again only from a poll's pass (no clock of its own) while none is open or being
       * opened: at most `PUSH_TRIES` a watch, each `PUSH_GAP_MS` after the last began, so a socket that cannot open, is
       * refused, or keeps ending (Tor rebuilt, the network changed, Foxy put away and back) cannot loop. */
      function pushStart() {
        if (FoxyWallet.MINT_PUSH !== true || !bridged() || halted || done) return;
        /* Only an invoice a person is waiting on now (`o.early`: the receive screen's, the till's): the phone holds four
         * sockets at most, and a split bill's shares took all four, so the person's own RECEIVE invoice had none. A share
         * is asked about by its poll alone, as before instant pay. */
        if (!o.early) return;
        if (unsub || pushOut || pushTries >= PUSH_TRIES) return;
        if (pushTries > 0 && Date.now() - pushLast < PUSH_GAP_MS) return;
        if (!routeOpen()) return;
        var at = askedMint();
        var view = awayFor() ? awayW : wallet;
        if (!at || !view || !mintPushes(view, unitQ)) return;
        var circuit = circuitFor('quote:' + quoteId);
        pushAt = String(at);
        pushTries += 1;
        pushLast = Date.now();
        pushOut = true;
        /* A throw from the ask itself, after pushOut is set, is its refusal: it goes to the handler below, which clears
         * pushOut and lets the socket go, rather than out of here (instant-pay delta review, lows 1 and 2). */
        var opening;
        try { opening = bridgeAsk('mintQuoteSubscribe', { url: pushAt, quote: quoteId, circuit: circuit }, 15000); }
        catch (e) { opening = Promise.reject(e); }
        Promise.resolve(opening).then(function () {
          pushOut = false;
          if (halted || done) { pushStop(); return; }
          console.log('[foxy] watch: the mint\u2019s socket is open; polling goes on beside it');
          unsub = pushStop;
        }, function () {
          pushOut = false;
          /* Refused, or no answer in fifteen seconds: let go all the same, so a socket the phone opened late is closed
           * rather than kept to its fifteen minutes. */
          pushStop();
          console.log('[foxy] watch: the mint\u2019s socket could not be opened; polling as before');
        });
      }
      /* The phone keys its sockets by mint and quote: the same quote id at two mints is two sockets, and one quote watched
       * twice is one socket. Letting it go here ends the other watch's too, so that watch is told CLOSED, as the phone
       * would tell it, and may try its own again by its rule (`pushStart`). */
      function pushStop() {
        var at = pushAt;
        try { Promise.resolve(bridgeAsk('mintQuoteUnsubscribe', { url: at, quote: quoteId }, 15000)).then(null, function () {}); } catch (e) {}
        var other = FoxyWallet._watches ? FoxyWallet._watches[quoteId] : null;
        if (other && other !== mine && typeof other.pushed === 'function') {
          try { other.pushed('CLOSED', at); } catch (e) {}
        }
      }

      /* The next pass, from wherever this one ended.
       *
       * Every path out of poll() goes through here. The on-chain watcher died
       * of the opposite habit — an early return that set no timer — and took a
       * confirmed deposit with it (see
       * onchainWatch in build/app/26b-onchain.js). Nothing here is allowed to
       * be the pass that stops asking. */
      function again(ms) {
        if (done || halted) return;
        var wait = ms || nextDelay();
        /* `o.jitter`: each wait a quarter longer or shorter at random, so the invoices of one bill, made together, are
         * not asked about in step (red team 2026-11-22, SPL-H11). */
        if (o.jitter && !ms) wait = Math.round(wait * (0.75 + Math.random() * 0.5));
        timer = setTimeout(poll, wait);
      }

      /* The screen's own callbacks, kept out of the mint's promise chain.
       *
       * onPaid used to be called inside the claim's then, so a render that
       * threw landed in the claim's catch: a claim that had SUCCEEDED was
       * filed by noteClaimTrouble as money paid and not collected, which
       * raises the stuck-invoice card, and three of them put the quote past
       * the `refused >= 3` filter in sweepQuotes for good. A page error is a
       * page error. */
      function tell(fn, arg) {
        if (typeof fn !== 'function') return;
        try { fn(arg); }
        catch (e) { console.error('[foxy] watch: the screen threw on an answer:', (e && e.message) || e); }
      }

      /* `onWord`: claimed on the kicker's word that the mint has settled it (`sure`), with no question first. The mint saying
       * "not paid" is then not the claim's failure: it is asked at once, as for any kick, and nothing is filed as trouble. */
      function settle(onWord) {
        if (done) return;
        done = true;
        sure = false;
        stop();
        // at the mint that made it, by the wallet the poll asked with when the phone is elsewhere
        var away = awayFor() && awayW ? awayW : null;
        // two handlers, not then().catch(): only the mint's failure is the mint's failure
        // (the screen's watch: a person waits on it, so its claim is raced, `claim`'s `how`)
        // (Build 32) the beta reports' `store.write`: the claim's store writes, for a watch a person waits on
        var storeMark = diagLnSaid(quoteId) ? null : diagStoreMark();
        FoxyWallet.claim(quoteId, away ? { w: away } : undefined, { now: true }).then(function (got) {
          if (diagLnSay(quoteId, 'ok')) diagStoreTell(storeMark);
          // (said: no watch says it again from its row, `paidRowSaid`)
          paidRowSaid[quoteId] = true;
          tell(onPaid, paidSay(got, awaySay(!!away)));
        }, function (e) {
          if (onWord && quoteNotPaidYet(e)) {
            console.log('[foxy] watch: claimed on the payer’s word, and the mint has not marked the invoice paid yet; asking it');
            done = false;
            relist();
            poll();
            return;
          }
          noteClaimTrouble(quoteId, e);
          // invalid signatures: not asked again, so no more polling for it
          if (badSignatures(e)) {
            diagLnSay(quoteId, 'failed');
            tell(o.onError, e);
            return;
          }
          /* Paid but unclaimed: the quote stays on file. Tried again after 12
           * and 36 seconds, then left to the stuck-invoice card and the next
           * sweep. This retried every 4 seconds for as long as the screen was
           * open, reserving counters each time. */
          claimFails += 1;
          tell(o.onError, e);
          /* Past three fast tries, a slow one every minute or so (60 to 90 s at random) while the watch lasts, five at most:
           * three failed in under a minute of a Tor blip, and the screen stopped trying with the money paid (neon audit
           * REL-CONN-36). The next sweep still takes it if these do not. */
          if (claimFails >= 3 + CLAIM_SLOW_TRIES) {
            diagLnSay(quoteId, 'failed');
            console.warn('[foxy] claim: ' + claimFails + ' tries failed; leaving it for the next sweep');
            return;
          }
          done = false;
          relist();
          if (claimFails >= 3) {
            console.warn('[foxy] claim: ' + claimFails + ' tries failed; trying again in a minute or so');
            again(claimSlowWait());
            return;
          }
          again(4000 * Math.pow(3, claimFails));
        });
      }

      /* A watch that goes on after a claim (refused as not paid on the kicker's word, or failed and to be tried again) is
       * listed again under its invoice: `stop()` took it off the list for the claim, and a kick that came after found
       * nothing to hurry. */
      function relist() {
        if (halted) return;
        FoxyWallet._watches = FoxyWallet._watches || {};
        if (!FoxyWallet._watches[quoteId]) FoxyWallet._watches[quoteId] = mine;
      }

      function poll() {
        if (done || halted) return;
        timer = null;
        /* Held (`watchHold`): no question while a card pays the screen; the pass is put off to the hold's end, and nothing else. */
        if (Date.now() < heldUntil) { timer = setTimeout(poll, heldUntil - Date.now()); return; }
        pushLed = false;
        /* the socket again, if it has gone and its rule allows (`pushStart`). Never the pass that stops asking: a throw in
         * it is only "no socket this time", and the poll below goes on and arms the next one as without instant pay. */
        /* A throw comes only from its first checks, before it sets pushOut (the ask's own is its refusal, above): an open
         * still out stays out, and no second one starts beside it (instant-pay delta review, low 1). */
        try { pushStart(); } catch (e) {}
        var asked;
        try {
          // every poll of this invoice on one circuit: the quote id links them anyway
          var w = wallet && onCircuit(wallet, 'quote:' + quoteId);
          // no wallet, or the gate is closed: do not ask the mint, do not die
          if (!w || !routeOpen()) { again(); return; }
          // away at another mint: asked there, by a wallet made for it (`awayW`), never at the mint the phone is on
          if (awayFor()) {
            if (!awayW || mintOf(awayW) !== madeAt) {
              /* Made first, and the pass after asks with it. `asking` while it is made, so a hurry (`kick`) does not
               * start a second chain of passes beside the one this ends in. */
              asking = true;
              awayW = null;
              awayWallet(madeAt).then(function (ow) { awayW = ow; }, function (e) {
                console.warn('[foxy] watch: could not reach ' + hostOf(madeAt) + ' for its invoice \u2014', FoxyWallet.reason(e));
              }).then(function () { asking = false; again(); });
              return;
            }
            w = onCircuit(awayW, 'quote:' + quoteId);
          }
          /* By the wallet of the invoice's unit: cashu-ts reads a quote's
           * amount in its wallet's unit, and a sat wallet asked about a usd
           * quote finds the invoice "does not match" its cents. */
          var askOn = function (view) {
            return unitQ === 'sat' ? view.checkMintQuoteBolt11(quoteId)
              : unitWalletOn(view, unitQ).then(function (uw) { return uw.checkMintQuoteBolt11(quoteId); });
          };
          var base = awayFor() ? awayW : wallet;
          lnChecks += 1;
          asked = hedge(function () { return askOn(w); }, function () {
            var label = newCircuitLabel();
            return Promise.resolve().then(function () { return askOn(onLabel(base, label)); }).then(function (q) {
              // the circuit that answered is the invoice's from now on: its next questions and its claim go on it
              bindCircuit('quote:' + quoteId, label);
              /* and its socket, which rides the circuit just left: let go, so the next pass opens one on this circuit by
               * pushStart's rule, rather than the mint hearing the quote on two circuits (instant-pay review, note 7) */
              if (unsub) { unsub = null; socketWorks = false; pushStop(); }
              return q;
            });
          });
        } catch (e) {
          /* A throw on the way to the mint, rather than an answer from it: a
           * wallet object the switch left half-built, a keyset cashu-ts will
           * not use. Only the promise was guarded, so this ended the watching
           * for the rest of the session and the sats waited at the mint for a
           * sweep on the next launch. */
          console.warn('[foxy] watch: could not ask about the invoice —', FoxyWallet.reason(e));
          again();
          return;
        }

        asking = true;
        Promise.resolve(asked).then(function (q) {
          asking = false;
          if (q.state === 'PAID' || q.state === 'ISSUED') seenBy();
          if (q.state === 'PAID') { settle(); return; }
          if (q.state === 'ISSUED') {
            done = true; stop();
            /* Claimed — by this device, or by a claim whose answer was lost
             * after the mint issued. The second used to be taken for the
             * first. recoverIssued restores the claim's recorded outputs and
             * adds only what is not already held. */
            var awayR = awayFor() && awayW ? awayW : null;
            FoxyWallet.recoverIssued(quoteId, awayR ? { w: awayR } : undefined).then(function (got) {
              if (got > 0) { prepToldTake(quoteId); paidRowSaid[quoteId] = true; tell(onPaid, paidSay(got, Object.assign({ recovered: true }, awaySay(!!awayR)))); return; }
              /* (Build 34) collected by SOMETHING NEW's wake while this screen was up (08t-prepared-collect.js): said PAID
               * here, once, as the claim's own would be (review M1) */
              var bg = prepToldTake(quoteId)[0];
              if (bg && bg.amount > 0) { paidRowSaid[quoteId] = true; tell(onPaid, paidSay(bg.amount, awaySay(!!awayR))); return; }
              /* (Build 34, review M1 of b34/receive-speed) And where the note was taken already (a sweep told home first) or
               * there never was one (the sweep's own claim landed between this watch's questions): PAID from the invoice's own
               * settled row, once a quote, whoever asks (`paidRowSaid`). The page joins it with home's RECEIVED by its hash. */
              var row = paidRowSaid[quoteId] ? null : settledInRow(quoteId);
              if (row) { paidRowSaid[quoteId] = true; tell(onPaid, paidSay(row.amount, awaySay(!!awayR))); }
            }, function () {});
            return;
          }
          if (Date.now() > deadline) {
            done = true; stop();
            diagLnDrop(quoteId);
            tell(o.onExpired);
            return;
          }
          // a kick on the mint's own word came while this question was out: the claim now, not a second's wait and another question
          if (sure) { settle(true); return; }
          again();
        }).catch(function () {
          asking = false;
          if (sure) { settle(true); return; }
          again();
        });
      }

      /* Which saw the payment, and when (instant pay, docs/DEVICE-TESTS.md): the socket's PAID or a poll of the watch's own,
       * and seconds since the watch began. No quote id. */
      function seenBy() {
        console.log('[foxy] watch: invoice paid, seen by ' + (pushLed ? 'socket' : 'poll') + ', '
          + (Math.round((Date.now() - started) / 100) / 10) + ' s after the watch began');
      }

      /* `first()`, and `second()` beside it when the first has said nothing in 4.5 seconds (`_pollHedgeMs` for a suite), or
       * twice this mint's middle answer time where that is longer (`askAgainWait`), so a slow mint is not asked twice as
       * often; it was a flat eight seconds, a third of them waited on a circuit that went nowhere (PERF-APP-06):
       * whichever answers first is the answer. The invoice poll's question over a circuit that went nowhere sat there until
       * the phone gave up on it, sixty seconds, while the payer waited to see it paid. Not while the mint is saying "too
       * many", nor with no route, nor once the watch has stopped; a first that fails before then is the failure it was. */
      function hedge(first, second) {
        var wait = Number(FoxyWallet._pollHedgeMs) > 0 ? Number(FoxyWallet._pollHedgeMs) : askAgainWait(askedMint(), POLL_HEDGE_LEAST_MS);
        return new Promise(function (ok, no) {
          var settled = false, out = 1, clock = null;
          var end = function () { settled = true; if (clock) { clearTimeout(clock); clock = null; } if (hedgeStop === letGo) hedgeStop = null; };
          var letGo = function () { if (clock) { clearTimeout(clock); clock = null; } };
          var yes = function (q) { if (settled) return; end(); ok(q); };
          var bad = function (e) { out -= 1; if (settled || out > 0 || clock) return; end(); no(e); };
          var fail1 = function (e) { if (clock) { clearTimeout(clock); clock = null; } bad(e); };
          if (hedgeStop) hedgeStop();
          hedgeStop = letGo;
          clock = setTimeout(function () {
            clock = null;
            if (settled) return;
            if (done || halted || !routeOpen() || mintBusy(askedMint())) return;
            console.log('[foxy] watch: the invoice’s question has not been answered in ' + Math.round(wait / 1000) + ' s; asking it on another circuit');
            out += 1;
            Promise.resolve().then(second).then(yes, bad);
          }, wait);
          Promise.resolve().then(first).then(yes, fail1);
        });
      }

      poll();
      return function () { halted = true; stop(); diagLnDrop(quoteId); };
    },

    /* The phone's NUT-17 socket for a quote at a mint said its state (`mintQuoteSubscribe`, PERF-APP-06), or that it ended
     * (`CLOSED`): handed to that quote's watch, which only asks now, and only for the mint it asked about. Nothing else
     * reads it. */
    _quotePushed: function (quote, state, mint) {
      var w = FoxyWallet._watches && typeof quote === 'string' ? FoxyWallet._watches[quote] : null;
      if (!w || typeof w.pushed !== 'function') return false;
      return w.pushed(String(state || ''), mint === undefined ? undefined : String(mint));
    },

    /* Turn a paid quote into proofs on this device. */
    /* `away`: { w } — a wallet made for the mint that issued it, when the phone is on another (`awayWallet`): an
     * invoice made on a visit and paid once the phone was home was asked about only on that mint, and its sats sat
     * there as a PAID quote until somebody switched there by hand. */
    /* `how`: { now } where a person waits on this claim (the receive screen's watch): its NUT-04 mint is raced on the spare and the twin
     * (Build 31), its outputs on the invoice's record before either copy leaves. A sweep's, a relaunch's, a till's locked one: never. */
    claim: function (quoteId, away, how) {
      /* One claim per invoice, however many things ask.
       *
       * The screen's watcher and the resume sweep can both see the same
       * invoice turn PAID: they asked the mint about it twice within a second,
       * both called this, and the proof lock let them through one after the
       * other. The first took the money and dropped the quote from the list;
       * the second then found nothing on file and told the person "that
       * invoice is not on this device… restoring from your twelve words will
       * find it" — about money that had just arrived. Everyone waiting on the
       * same id now shares the first answer. */
      var going = claiming[quoteId];
      /* The wake's prepared claim (08t-prepared-collect.js) files its money under the proof lock this call holds: waited on
       * here, neither would ever end. Handed out instead, and shared outside the lock (99-proof-lock-and-export.js). */
      if (going && prepRuns[quoteId] === going) {
        var wake = /** @type {any} */ (new Error('the wake is claiming this invoice'));
        wake.foxyWakeClaim = going;
        wake.noCounters = true;
        return Promise.reject(wake);
      }
      if (going) return going;
      var answer = FoxyWallet._claimOnce(quoteId, away, how);
      claiming[quoteId] = answer;
      var done = function () { delete claiming[quoteId]; };
      answer.then(done, done);
      return answer;
    },

    _claimOnce: function (quoteId, away, how) {
      var w;
      try { w = onCircuit(away && away.w ? away.w : need(), 'quote:' + quoteId); }
      catch (e) {
        // no circuit, so nothing was asked and no counter reserved: this
        // failure must not spend one of CLAIM_TRIES_MAX (outputsRecorder)
        if (e && typeof e === 'object') e.noCounters = true;
        return Promise.reject(e);
      }
      /* Room for what the claim files, or the money waits at the mint and the claim is not sent (`roomFor`): `unsent`,
       * so it spends no try either. */
      try { roomFor('mint'); } catch (eRoom) { return Promise.reject(eRoom); }
      /* The seed, before the mint is asked for the money. A claim derives its
       * secrets from it, so it is read either way; read here the Face ID goes
       * with the invoice being paid rather than landing partway through, over
       * the confirmation. openSeedForVisit does nothing while Foxy is hidden,
       * so a watcher claiming in the background is unchanged. */
      FoxyWallet.openSeedForVisit({ arriving: true });
      var pending = load(K.quotes, []);
      var entry = null;
      for (var i = 0; i < pending.length; i++) {
        if (pending[i].quote === quoteId) { entry = pending[i]; break; }
      }
      // an invoice pushed past the list's cap is archived, not forgotten
      var archived = false;
      if (!entry) {
        var old = load(K.quotesOld, []);
        for (var j = 0; j < old.length; j++) {
          if (old[j].quote === quoteId) { entry = old[j]; archived = true; break; }
        }
      }
      if (!entry) {
        /* Already collected, moments ago.
         *
         * A claim deletes its record, so whatever asks next finds nothing —
         * and used to be told the money might be lost, about sats that were
         * already in the balance. The split reconcile and the screen's watcher
         * do exactly this to each other. */
        var done = claimedMomentsAgo(quoteId);
        if (done) {
          console.log('[foxy] invoice', String(quoteId).slice(0, 13) + '\u2026',
                      'was already collected a moment ago \u2014', done.sats, 'sats');
          return Promise.resolve(done.sats);
        }
        return Promise.reject(new Error('That invoice is not on this device. '
          + 'If it was paid, the money is still at the mint \u2014 restoring from your '
          + 'twelve words will find it.'));
      }
      /* At the mint that made it, or not now.
       *
       * The question "is it paid" and this claim are two steps, and the
       * phone can change mints between them: the invoice was found paid, the
       * person switched mints, and the claim went to the mint they had just
       * arrived at — "quote not found", and a card saying an invoice was
       * stuck. Nothing was asked and no counter is
       * spent; the sweep collects it when the phone is on that mint again. */
      if (entry.mint && canonicalMint(String(entry.mint)) !== canonicalMint(String(mintOf(w) || ''))) {
        var away = /** @type {any} */ (new Error('That invoice is at ' + hostOf(entry.mint) + ', and this phone is on another mint just now. '
          + 'Foxy asks ' + hostOf(entry.mint) + ' for it again on its next look.'));
        away.noCounters = true;
        away.foxyElsewhere = true;
        return Promise.reject(away);
      }
      // never asked again once the mint's signatures for it failed
      if (entry.unclaimed && entry.unclaimed.badSignatures) {
        return Promise.reject(new Error('This mint sent invalid signatures for that invoice, so Foxy will not ask it again.'));
      }

      /* In the invoice's own unit, by that unit's wallet (hard rule 3): a usd
       * quote claimed by the sat wallet is refused by the mint, and its cents
       * would never be sats anyway. */
      var unit = recordUnit(entry);
      // (a person waits, and the invoice is not a till's locked one: raced, `claim`'s `how`)
      if (how && how.now && !entry.lockPub) w = onLabel(w, w.foxyCircuit || newCircuitLabel(), { race: true });
      return unitWalletOn(w, unit).then(function (w) {
      // a till's invoice: minted locked to the keeper, into the outbox and not the pile (08d-till.js)
      if (entry.lockPub) return tillClaimQuote(w, entry, quoteId, archived, unit);
      /* The counter ranges this claim reserves go on the invoice's record as
       * they are reserved, before the request leaves. If the mint issues and
       * the answer is lost, the quote reads ISSUED and recoverIssued restores
       * exactly these. A range the mint refused is taken off (outputsRecorder). */
      var rec = outputsRecorder(w, entry.outputs, function (list, after) {
        // before the claim leaves, a refusal stops it (`refuseOn`): the money waits at the mint
        refuseOn(w, noteQuoteOutputs(quoteId, list, mintOf(w), after));
      });
      return onceMoreIfSigned(w, 'claim', function () {
        return rec.attempt(function () { return mintQuoteProofs(w, entry.amount, quoteId, entry); });
      }, quoteStillPaid(w, quoteId)).then(function (fresh) {
        // the record goes in this same tick (below), so its ranges are never restored as well
        addProofs(fresh, mintOf(w), w, unit);
        /* Read the list again, not the copy taken before the mint answered.
         * `invoice` is not in the proof lock: an invoice made while this claim
         * waited was written after that copy, and saving the copy erased it —
         * with its NUT-20 key — so a payment to it could never be claimed. */
        save(K.quotes, load(K.quotes, []).filter(function (p) { return p.quote !== quoteId; }));
        if (archived) save(K.quotesOld, load(K.quotesOld, []).filter(function (p) { return p.quote !== quoteId; }));
        // what was made ready for the wake goes with it (08t-prepared-collect.js)
        prepWipe(quoteId);
        // so a sweep or a reconcile arriving a moment later is not told the
        // money is missing (claimedMomentsAgo)
        noteClaimed(quoteId, sumProofs(fresh));
        logTx(unitRow(unit, swapMarks(entry, {
          dir: 'in',
          sats: sumProofs(fresh),
          feeSats: 0,
          settled: true,
          state: 'success',
          memo: entry.memo || '',
          hash: quoteId,
          // the invoice's payment hash, kept from when it was made
          payHash: entry.payHash || undefined,
          // where it was claimed, which is not always where the phone is by now (`logTx`)
          mint: mintOf(w),
          // the quote, by name, for asking the mint about it (T7), and the words' index its key came from
          quote: quoteId,
          qk: entry.qk !== undefined ? entry.qk : undefined,
          // and its pieces' Ys (T7, 08c-units.js `rowYs`)
          ys: rowYs(fresh),
        // the invoice's own row, NOT PAID YET until now, goes in the same write: this row is the payment (M3)
        })), undefined, invoiceRowHash(quoteId));
        // the second leg of a swap between units, landed (`swapRun`)
        if (entry.swap) unitSwapLanded(entry.swap, 'mint');
        return sumProofs(fresh);
      });
      });
    },

    /* Claim anything paid while the app was away. Safe to call repeatedly.
     *
     * With no route nothing is asked, and the sweep is marked held: the
     * route coming up runs it (`_sweepHeldNow`). A call while a sweep at the
     * same mint is running shares that sweep (`quoteSweep`).
     *
     * This mint's invoices first, and the page told of what they brought;
     * then the other mints (`_sweepAway`). `o.awayLater`: not the other
     * mints, for a caller that walks them itself once its own catch-up is
     * done (`connect`, `resumeSweeps`). The walk waited on each other mint
     * in turn before anything was said, 25 s for one that does not answer,
     * and the connect's melts, swaps and crossings waited behind it. */
    sweepQuotes: function (o) {
      if (!routeOpen()) {
        quoteSweepHeld = true;
        console.log('[foxy] quote sweep held \u2014 gate is closed; it runs when a route is up');
        return Promise.resolve([]);
      }
      if (!wallet) return Promise.resolve([]);
      var awayToo = function (homeRun) {
        if (o && o.awayLater) return homeRun;
        return homeRun.then(function (claimed) {
          return FoxyWallet._sweepAway().then(function (more) { return (claimed || []).concat(more || []); });
        });
      };
      var here = String(mintUrl || '').replace(/\/+$/, '');
      if (quoteSweep && quoteSweep.mint === here) {
        console.log('[foxy] quote sweep already running \u2014 this call waits for it');
        // (Build 34) and what the wake collected meanwhile is told now, not at that walk's end (taken once, `prepToldTake`); not one
        // a receive screen is watching, which that screen says (`quoteWatched`)
        toldSwept(prepToldTake(undefined, quoteWatched));
        // a hold this call came to run is run when the walk ends (`done` below)
        if (quoteSweepHeld) quoteSweep.heldShared = true;
        return awayToo(quoteSweep.run);
      }
      quoteSweepHeld = false;
      var mine = { mint: here, heldShared: false, run: /** @type {?Promise<Array<any>>} */ (null) };
      quoteSweep = mine;
      /* (Build 34) What SOMETHING NEW's wake collected while Foxy was away is in the pile already: told as the walk begins, not
       * after its questions. Taken once (`prepToldTake` removes what it returns); what lands during the walk is told at its end. */
      /* Not one a receive screen is watching (`quoteWatched`): its watch says PAID for it, from the note (review M1 of
       * b34/receive-speed: taken here, the screen up across the wake never said PAID); the walk's end takes what is left. */
      var early = prepToldTake(undefined, quoteWatched);
      toldSwept(early);
      var run;
      try { run = FoxyWallet._sweepQuotesOnce(); }
      catch (e) { run = Promise.reject(e); }
      /* What was claimed is told to the page (`onSwept`): a sweep the route
       * coming up ran has no connect or return to refresh the balance after
       * it, and a card about an invoice just claimed is no longer true. */
      /* (Build 34) and what SOMETHING NEW's wake collected while Foxy was away, said once like any claim (review M1) */
      /* not one a receive screen is watching: its watch says PAID for it (review NEW-H4, as at the walk's start) */
      run = run.then(function (claimed) { var all = (claimed || []).concat(early, prepToldTake(undefined, quoteWatched)); toldSwept(all); return all; });
      mine.run = run;
      /* A route that came up while this walk was running had its push
       * share the walk, and the walk may have skipped an invoice to a route
       * lost before that (the hold set at its pause). Nothing else would ask
       * again until the next push, so a hold such a call shared runs once the
       * walk is gone. Only then: a walk that ends with the hold set and no
       * call waiting on it leaves it to the next push, so a hold is never run
       * walk after walk on its own. */
      var done = function () {
        if (quoteSweep === mine) quoteSweep = null;
        if (mine.heldShared && quoteSweepHeld && routeOpen()) {
          Promise.resolve().then(function () { return FoxyWallet._sweepHeldNow(); });
        }
      };
      run.then(done, done);
      return awayToo(run);
    },

    /* Every other mint an invoice of this phone's is at, one at a time, each with a wallet made for it
     * (`awayWallet`), as the held melts and the lost swaps are (`sweepMelts`, `recoverSwaps`). An invoice made on a
     * visit, paid once the phone was home, sat at that mint as a PAID quote for as long as nobody switched there.
     * The wallet is made outside the proof lock; only each claim takes it.
     *
     * The archive too (`K.quotesOld`): past fifty newer invoices a visit's one is there, and a list of mints read
     * from the live list alone never walked its mint again (a dollar receive screen makes one a minute).
     * `_sweepQuotesOnce` takes 25 of a mint's archived ones a pass.
     *
     * A mint that could not be reached is left for five minutes (`awayDown`): each try costs a wallet's 25 s on a
     * mint that does not answer, on every connect and resume. A call while a walk is running shares it. */
    _sweepAway: function () {
      if (awaySweep) return awaySweep;
      if (!routeOpen() || !wallet) return Promise.resolve([]);
      var here = String(mintUrl || '').replace(/\/+$/, '');
      var away = {};
      load(K.quotes, []).concat(load(K.quotesOld, [])).forEach(function (e) {
        if (!e || !e.mint || (e.unclaimed && (e.unclaimed.gaveUp || e.unclaimed.badSignatures || e.unclaimed.refused >= 3))) return;
        // nor one kept and marked ISSUED-unmatched (T6): the sweep asks nothing of it, so its mint is not visited for it (M1)
        if (e.issuedUnmatched) return;
        var at = String(e.mint).replace(/\/+$/, '');
        if (canonicalMint(at) === canonicalMint(here)) return;
        if ((awayDown[canonicalMint(at)] || 0) > Date.now()) return;
        away[at] = true;
      });
      var mints = Object.keys(away);
      if (!mints.length) return Promise.resolve([]);
      var run = mints.reduce(function (chain, at) {
        return chain.then(function (all) {
          if (!routeOpen()) return all;
          return awayWallet(at).then(function (ow) {
            delete awayDown[canonicalMint(at)];
            return FoxyWallet._sweepQuotesOnce({ w: ow, here: at });
          }, function (e) {
            awayDown[canonicalMint(at)] = Date.now() + AWAY_DOWN_MS;
            throw e;
          }).then(function (more) { return all.concat(more || []); }, function (e) {
            console.warn('[foxy] could not ask', hostOf(at), 'about an invoice made there \u2014', FoxyWallet.reason(e));
            return all;
          });
        });
      }, Promise.resolve([]));
      run = run.then(function (claimed) { toldSwept(claimed); return claimed; });
      awaySweep = run;
      var done = function () { if (awaySweep === run) awaySweep = null; };
      run.then(done, done);
      return run;
    },

    /* A route has come up: a quote sweep held for want of one runs now, once.
     *
     * Not on a wallet built from storage. Its keysets may be old, and such a
     * wallet is connected for real as soon as there is a route, which sweeps
     * with the mint's current keysets (`connect`). The mark stays for that
     * sweep to clear. */
    _sweepHeldNow: function () {
      if ((!quoteSweepHeld && !meltSweepHeld && !swapRecoverHeld) || !routeOpen() || !wallet || wallet.foxyFromCache) return Promise.resolve([]);
      // a card's sheet is up: once it is down (`cardAfter`)
      if (cardSheetUp()) { cardAfter(function () { FoxyWallet._sweepHeldNow(); }); return Promise.resolve([]); }
      var runQuotes = quoteSweepHeld;
      var runMelts = meltSweepHeld;
      var runSwaps = swapRecoverHeld;
      meltSweepHeld = false;
      swapRecoverHeld = false;
      if (runQuotes) console.log('[foxy] a route is up and the quote sweep was held \u2014 running it now');
      var chain = runQuotes
        ? FoxyWallet.sweepQuotes().then(null, function (e) {
            console.warn('[foxy] the held quote sweep:', e && e.message);
            return [];
          })
        : Promise.resolve([]);
      if (runMelts) {
        chain = chain.then(function (claimed) {
          if (!routeOpen()) { meltSweepHeld = true; return claimed; }
          return FoxyWallet.sweepMelts().then(function (settled) {
            if (settled && settled.length && typeof FoxyWallet._onMeltsSettled === 'function') {
              try { FoxyWallet._onMeltsSettled(settled); } catch (e) {}
            }
            return claimed;
          }, function (e) {
            console.warn('[foxy] the held melt sweep:', e && e.message);
            return claimed;
          });
        });
      }
      if (runSwaps) {
        chain = chain.then(function (claimed) {
          if (!routeOpen()) { swapRecoverHeld = true; return claimed; }
          return FoxyWallet.recoverSwaps().then(function (recovered) {
            if (recovered && recovered.length && typeof FoxyWallet._onMeltsSettled === 'function') {
              try { FoxyWallet._onMeltsSettled(recovered); } catch (e) {}
            }
            return claimed;
          }, function (e) {
            console.warn('[foxy] the held swap recovery:', e && e.message);
            return claimed;
          });
        });
      }
      return chain;
    },

    /* `other`: { w, here } — a wallet for a mint the phone is not connected to, and that mint's address as its
     * invoices are written. Only the invoices made there are looked at, and claimed by that wallet. */
    _sweepQuotesOnce: function (other) {
      var w = other ? other.w : wallet;
      if (!w) return Promise.resolve([]);

      /* Only this mint's quotes.
       *
       * The third place that asked whichever mint happened to be
       * connected about quotes another had issued — a 400 per entry, on every
       * launch. The melt sweep and the split reconcile had the same defect.
       * An entry with no mint predates the stamp and is left alone rather
       * than guessed at. */
      var hereQ = String((other ? other.here : mintUrl) || '').replace(/\/+$/, '');
      var awayArg = other ? { w: other.w } : undefined;
      var nowS = Math.floor(Date.now() / 1000);
      // an invoice whose row a kill kept from being written has it now (08c-units.js `invoiceRowsOwed`); once, at home's sweep
      if (!other) invoiceRowsOwed();
      /* Archived invoices too, 25 a pass, least recently asked first, so every
       * one gets its turn. Nothing is dropped before the mint is asked: an
       * invoice paid before it expired stays claimable after. */
      var old = load(K.quotesOld, []);
      var archivedQ = old.filter(function (e) { return e && e.mint === hereQ; })
        .sort(function (a, b) { return (a.checked || 0) - (b.checked || 0); })
        .slice(0, 25);
      if (archivedQ.length) {
        var turn = {};
        archivedQ.forEach(function (e) { turn[e.quote] = true; });
        save(K.quotesOld, old.map(function (e) {
          return e && turn[e.quote] ? Object.assign({}, e, { checked: nowS }) : e;
        }));
      }
      var pending = load(K.quotes, []).filter(function (e) { return e && e.mint === hereQ; })
        .concat(archivedQ)
        /* Not a quote Foxy has given up on. Each claim reserves new counters
         * the mint may never sign, and a long enough run of them opens a gap
         * wider than a restore looks across (audit W2) — so a
         * quote is dropped from the automatic sweep once it has cost enough,
         * whether the mint refused it or simply never answered (`gaveUp`).
         * The card offers one more try by hand.
         *
         * The two older conditions stay for records written before `gaveUp`. */
        .filter(function (e) {
          return !(e.unclaimed && (e.unclaimed.gaveUp || e.unclaimed.badSignatures
                                   || e.unclaimed.refused >= 3));
        })
        // nor one ISSUED whose claim this phone could not account for: kept, marked, for the person (`recoverIssued`, T6)
        .filter(function (e) { return !e.issuedUnmatched; })
        /* Nor, more than once a launch, an old invoice with no expiry known (QUOTE_QUIET_MS): one that holds anything (paid
         * and not collected, outputs a claim reserved, a share of a bill, a swap's leg) is asked as before, every sweep. */
        .filter(function (e) {
          return Number(e.expiry) > 0 || !quoteQuiet(e) || !quoteQuietAsked[e.quote];
        })
        // nor, more than once in QUOTE_SIDELINED_AGAIN_MS, an invoice a card paid the screen of instead (`quoteSidelined`)
        .filter(function (e) {
          var heard = quoteSideAsked[e.quote] || 0;
          return !quoteSidelined(e) || !(heard > 0 && Date.now() - heard < QUOTE_SIDELINED_AGAIN_MS);
        });
      /* (Build 34) An invoice SOMETHING NEW's look saw PAID (`paidSeen`, 08s-something-new.js) is asked first, so the money a
       * notification spoke of lands first at the open; the rest keep their order. */
      pending = pending.filter(function (e) { return Number(e.paidSeen) > 0; })
        .concat(pending.filter(function (e) { return !(Number(e.paidSeen) > 0); }));
      if (!pending.length) return Promise.resolve([]);

      var claimed = [];
      // each claim's place in the list, so the walk's answer keeps the list's order whichever question came back first
      var placeOf = /** @type {Array<number>} */ ([]);
      var beside = /** @type {Array<Promise<any>>} */ ([]);
      var besideFound = /** @type {Array<string>} */ ([]);
      /* (Build 34) A claim landed is told to the page at once (`toldSwept`: home's balance and RECEIVED), and its MONEY FOUND let
       * go as landed just after, not when the walk ends: the keeper's phone (2026-12-11) had the RECEIVED of a claim landed at
       * +5.8 s raised at +15 s, after the walk's other questions. Told once: the walk's end tells only what was not told. */
      var walkLanded = function (item, place, foundId) {
        claimed.push(item);
        placeOf.push(place);
        toldSwept([item]);
        if (foundId) foundLetGo(foundId, true);
      };
      var jobs = /** @type {Array<function(): *>} */ ([]);
      pending.forEach(function (entry, place) {
        var step = function () {
          /* A pause can outlast a trip to the background: its timer fires the
           * moment Foxy is back, before Tor is. Seen on a phone.
           * The rest wait for the next sweep, which the route coming up
           * runs (`_sweepHeldNow`). */
          if (!routeOpen()) { quoteSweepHeld = true; return; }
          // each invoice on its own circuit: asked together, they were one wallet's list;
          // and by the wallet of its unit, which is the only one that reads its amount right
          return unitWalletOn(onCircuit(w, 'quote:' + entry.quote), recordUnit(entry)).then(function (qw) {
            return qw.checkMintQuoteBolt11(entry.quote);
          }).then(function (q) {
            /* Answered UNPAID: an old quiet one is not asked again this launch. Not on any other answer (PAID, ISSUED, a state
             * this does not know), which goes on as before, nor when nothing was asked (no route), asked at the next sweep. */
            if (q && q.state === 'UNPAID' && quoteQuiet(entry)) quoteQuietAsked[entry.quote] = true;
            if (q && q.state === 'UNPAID' && quoteSidelined(entry)) quoteSideAsked[entry.quote] = Date.now();
            /* ISSUED is claimed, but not necessarily by an answer that arrived.
             * It used to be dropped here in silence, and a claim whose answer
             * was lost left its sats reachable only by a full seed restore. */
            var u = recordUnit(entry);
            var said = function (got, more) {
              /* And where it went, when that is another mint than the phone is on: written so the page can raise it as
               * it is (`announcePayment`, NOW AT `awayAt`). Home's balance and history do not move for it, and its
               * row is filed at that mint, so nothing else would say it came. A leg of a swap between balances says
               * so (`swap`, as its row does), and the page leaves it to the swap's own screen. */
              /* A till's invoice (`lockPub`): the keeper's money, sent on and never this phone's, which the page does not
               * raise as a payment to it (red team 2026-11-22, POS-L1). */
              return Object.assign({ quote: entry.quote, unit: u, amount: got, sats: u === 'sat' ? got : 0 },
                entry.lockPub ? { till: true } : {},
                entry.swap ? { swap: String(entry.swap), kind: 'swap' } : {},
                other ? { mint: hereQ, away: true, awayAt: hereQ, dir: 'in', hash: entry.quote } : {}, more || {});
            };
            if (q.state === 'ISSUED') {
              return FoxyWallet.recoverIssued(entry.quote, awayArg).then(function (got) {
                if (got > 0) walkLanded(said(got, { recovered: true }), place, '');
              });
            }
            if (q.state !== 'PAID') {
              /* When it expires: the mint's word now, or what it said when the
               * invoice was made. forge.flashapp.me (Nutshell 0.20.3.1) gives
               * the expiry with the new quote and `null` on every later
               * check, so nothing asked here ever expired and every unpaid
               * invoice made at such a mint was asked about on every launch
               * for good (mint survey). */
              var expires = Number(q.expiry) || Number(entry.expiry) || 0;
              /* With no expiry from either, a week after it was made (QUOTE_GONE_MS): no node pays an invoice that old. */
              if (!expires && Number(entry.at) > 0 && quoteQuiet(entry)) expires = Math.floor((Number(entry.at) + QUOTE_GONE_MS) / 1000) - 300;
              /* Five minutes past it, not at once: a payment on its way when
               * the invoice ran out is still settled by the mint (a usd
               * invoice at Forge lives one minute), and a record dropped
               * first is money the mint would not release to anyone. Not
               * longer: each record left is a question to the mint on every
               * sweep, and a usd receive screen makes one a minute. And
               * never while the swap it is the second leg of still has its
               * payment with the mint (`swapRun`). */
              var legHeld = !!entry.swap && load(K.melting, []).some(function (m) { return m && m.swap === entry.swap; });
              /* Nor while an unpaid share of the bill being collected is this invoice: the collecting screen still
               * shows it and watches it, and its record holds the only key that claims it (NUT-20). Dropped, a share
               * paid late at a lenient mint could never be collected (red team 2026-11-22, SPL-H2). The bill's end
               * (`splitClear`, or a paid share) lets it go on the next pass. */
              var shareHeld = splitHoldsQuote(entry.quote);
              if (expires && expires + 300 < nowS && q.state === 'UNPAID' && !legHeld && !shareHeld) {
                var gone = function (p) { return p.quote !== entry.quote; };
                save(K.quotes, load(K.quotes, []).filter(gone));
                save(K.quotesOld, load(K.quotesOld, []).filter(gone));
                // and its row says so: EXPIRED, never paid (08c-units.js `invoiceRowSay`)
                invoiceRowSay(entry.quote, 'expired');
              }
              return;
            }
            // paid at the mint, and collected next: its row says paid until the claim's own row takes its place
            invoiceRowSay(entry.quote, 'paid');
            /* And said on home as MONEY FOUND until its claim has finished (`foundHold`): not a till's (the keeper's
             * money, never raised here), nor a swap's leg (its own screen says it). */
            var foundId = (entry.lockPub || entry.swap) ? '' : 'quote:' + entry.quote;
            if (foundId) foundHold(foundId, { amount: amountOfRecord(entry), unit: u });
            return FoxyWallet.claim(entry.quote, awayArg).then(function (got) {
              // found until its RECEIVED is told to the page (`toldSwept`), not only until it is in the pile: told now, then let go
              walkLanded(said(got), place, foundId);
            }, function (e) {
              foundLetGo(foundId);
              // only a claim that failed is "paid, not collected" — not an offline check
              noteClaimTrouble(entry.quote, e);
              // and a refusal is said on its row (the money is still at the mint, and the record still holds its key)
              if (mintRefused(e)) invoiceRowSay(entry.quote, 'refused');
              throw e;
            });
          }).catch(function (e) {
            // A paid invoice that will not claim used to fail here in silence,
            // and the sats sat at the mint with nothing said. Say it.
            /* And which of three it was, since they read alike and mean different things: nothing was asked (no route, a
             * switch under way), so the invoice is as it was; the mint answered no; or the answer was lost and the mint may
             * have acted, which a later pass settles. Only the last two are a paid invoice not collected. */
            var kind = (neverSent(e) || (e && (e.foxyElsewhere || e.foxyConnecting || e.offline))) ? 'no route, nothing was asked'
              : mintRefused(e) ? 'the mint refused'
              : answerLost(e) ? 'the answer was lost'
              : 'it failed';
            console.warn('[foxy] could not claim invoice', String(entry.quote).slice(0, 12) + '\u2026',
              '\u2014', kind + ':', FoxyWallet.reason(e));
          });
        };
        /* (Build 34) An invoice the wake is claiming right now (08t-prepared-collect.js) is settled beside the walk, not in it:
         * its question waits for that claim (`recoverAfterClaim`, up to its own time), and in the walk every invoice after it,
         * and everything after the sweep, waited too (review of b34/wake-collect fix 2, M1: 12.4 s). Not waited for at all:
         * once it is settled, what it took (and the wake's note) is said on its own (`toldSwept`). */
        /* (Build 34) Side by side (`sideBySide`, 03-seed-counters-logs.js): the first question at once, the rest a moment apart,
         * at most four out, each claim told as it lands. One after another with a pause before each, a paid invoice behind
         * three unpaid ones waited for their answers and four pauses before it was asked. */
        jobs.push(function () {
          if (claiming[entry.quote]) {
            /* MONEY FOUND for it while it settles beside the walk (home, 26zd-home-connecting.js): let go once, after what it
             * took is told (below); its landing is counted when the wake's note is told (`prepToldTake`), or by the walk's
             * own claim (`walkLanded`) where the wake's claim came to nothing and the walk claimed it. */
            if (!(entry.lockPub || entry.swap)) {
              foundHold('quote:' + entry.quote, { amount: amountOfRecord(entry), unit: recordUnit(entry) });
              besideFound.push('quote:' + entry.quote);
            }
            beside.push(Promise.resolve().then(step).then(null, function () {}));
            return;
          }
          return step();
        });
      });
      // (Build 34 merge) MONEY FOUND let go for what was settled beside the walk when that is told (`toldSwept`): an invoice the
      // wake was claiming stays found until its own end, never left found for good. What the walk took was let go as it landed.
      return sideBySide(jobs, hereQ).then(function () {
        // material made ready for the wake whose invoice is gone (claimed, expired and dropped): let go (08t-prepared-collect.js)
        if (!other) prepTidy();
        var n = claimed.length;
        // in the list's order, as one after another gave it
        var now = claimed.map(function (c, i) { return { c: c, at: placeOf[i] }; })
          .sort(function (x, y) { return x.at - y.at; }).map(function (x) { return x.c; });
        if (beside.length) {
          Promise.all(beside).then(function () {
            if (!other) prepTidy();
            toldSwept(claimed.slice(n).concat(prepToldTake(undefined, quoteWatched)));
            besideFound.forEach(function (id) { foundLetGo(id, false); });
            besideFound = [];
          });
        }
        return now;
      }, function (e) { besideFound.forEach(function (id) { foundLetGo(id, false); }); besideFound = []; throw e; });
    },

    /* A paid invoice whose record this phone no longer has, claimed with the twelve words (Build 33).
     *
     * The phone's data was lost, or this is a new phone restored from the words: the invoice's record, which held its
     * NUT-20 key, is gone, and the mint will release the money only to a signature from that key. Since Build 33 the key
     * comes from the words (03-seed-counters-logs.js `takeQuoteKey`), so with the quote's id, from wherever it was kept
     * (a receipt, a report, the history row of a phone that still has one), and its mint:
     *
     *   1. the mint is asked about the quote; its answer names the key it was made with (`pubkey`) and the amount;
     *   2. the words' quote path is walked for that key (`quoteKeyFind`): the index known first (`opts.index`, else the
     *      `qk` of a history row of this quote), then 50,000 back from the newest quote index this phone knows and 50,000
     *      on from it, 300 a question; `opts.further` k walks the k-th 50,000 beyond those;
     *   3. found, the record is written as RECEIVE would have written it, and claimed as any invoice is (`claim`), into
     *      the balance and history.
     *
     * `opts.method`: 'bolt11' (the default) or 'onchain' (an address: its record is written, and `onchainClaim` takes
     * what has confirmed). Resolves { state, sats } with state 'claimed', 'unpaid', 'issued' (already given out),
     * 'not-ours' (made with a key these words do not derive: a random key of an older Foxy, or another wallet's; with
     * `further`, the next `opts.further` to search further with, where quote keys are left to walk),
     * 'no-amount' (a mint that does not say a quote's amount) or the mint's own word. A record still on this phone is
     * claimed as it is. Nothing is spent and nothing is guessed: a key the walk does not find is no claim. */
    claimQuoteFromWords: function (mint, quoteId, opts) {
      var o = opts || {};
      var id = String(quoteId || '').trim();
      // (the words of the paste box's own refusal, which every language has)
      if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) return Promise.reject(new Error('That is not an invoice, an address or a token.'));
      var onchain = o.method === 'onchain';
      var at = canonicalMint(String(mint || mintUrl || ''));
      var bad = mintUrlProblem(at);
      if (bad) return Promise.reject(new Error(bad));
      try { assertRoute(); } catch (e) { return Promise.reject(e); }
      var home = at === canonicalMint(String(mintUrl || ''));
      var away = /** @type {any} */ (undefined);
      if (!onchain && quoteRecord(id)) {
        return (home ? FoxyWallet.claim(id) : awayWallet(at).then(function (ow) { return FoxyWallet.claim(id, { w: ow }); }))
          .then(function (sats) { return { state: 'claimed', sats: sats }; });
      }
      // an address is claimed from its own mint (`onchainClaim`), in its own words
      if (onchain && !home) return Promise.reject(new Error('That address belongs to ' + hostOf(at) + '.'));
      var base;
      try { base = home ? Promise.resolve(need()) : awayWallet(at); } catch (eW) { return Promise.reject(eW); }
      return base.then(function (w0) {
        if (!home) away = { w: w0 };
        var w = onCircuit(w0, 'quote:' + id);
        var asked = onchain ? w.checkMintQuoteOnchain(id) : w.checkMintQuoteBolt11(id);
        return withTimeout(Promise.resolve(asked), 20000, 'the invoice’s state').then(function (q) {
          var state = String((q && q.state) || '').toUpperCase();
          var pub = String((q && q.pubkey) || '').toLowerCase();
          if (!onchain && state === 'UNPAID') return { state: 'unpaid', sats: 0 };
          if (!onchain && state === 'ISSUED') return { state: 'issued', sats: 0 };
          if (!onchain && state !== 'PAID') return { state: state.toLowerCase() || 'unknown', sats: 0 };
          if (!pub) return { state: 'not-ours', sats: 0 };
          // the index known: the caller's, else a history row of this quote's (`qk`, never a key)
          var hint = Number.isInteger(o.index) ? o.index : (function () {
            var row = load(K.log, []).filter(function (e) { return e && (e.hash === id || e.hash === invoiceRowHash(id)) && Number.isInteger(e.qk); })[0];
            return row ? row.qk : undefined;
          })();
          // (`opts.span`: a shorter walk than 50,000, for the suites)
          return quoteKeyFind(pub, { index: hint, further: o.further, span: o.span }).then(function (found) {
            var key = found.key;
            if (!key) {
              var nope = /** @type {any} */ ({ state: 'not-ours', sats: 0 });
              if (found.more) nope.further = (Math.max(0, Math.floor(Number(o.further) || 0))) + 1;
              return nope;
            }
            console.log('[foxy] invoice', String(id).slice(0, 12) + '…', 'is this seed’s: its key is the words’ quote key', key.index);
            if (onchain) {
              var list = load(K.onchain, []);
              if (!list.some(function (r) { return r && r.quote === id; })) {
                list.unshift({ quote: id, address: q.request, at: Date.now(), mint: at, answer: q, privkey: key.privkey,
                               qk: key.index, qkv: QUOTE_KEY_VERSION,
                               // what the mint has given out already is no claim of this phone's to rebuild
                               issued: satsOf(q.amount_issued) || 0, fromWords: true });
                mustSave(K.onchain, list);
              }
              return FoxyWallet.onchainClaim(id).then(function (r) { return { state: 'claimed', sats: (r && r.sats) || 0 }; });
            }
            var amount = satsOf(q.amount);
            if (!(amount > 0)) return { state: 'no-amount', sats: 0 };
            var unit = unitOf(q.unit) || 'sat';
            var rec = { quote: id, amount: amount, quoted: amount, memo: '', at: Date.now(), unit: unit, expiry: Number(q.expiry) || null,
                        mint: at, pubkey: key.pubkey, privkey: key.privkey, qk: key.index, qkv: QUOTE_KEY_VERSION,
                        payHash: invoicePaymentHash(q.request) || undefined, fromWords: true };
            // written before anything is asked of the mint, as every record with a key is (`keepQuote`)
            mustSave(K.quotes, [rec].concat(load(K.quotes, []).filter(function (e) { return !(e && e.quote === id); })));
            return FoxyWallet.claim(id, away).then(function (sats) { return { state: 'claimed', sats: sats }; });
          });
        });
      });
    },

    // the quote keys made ahead (03-seed-counters-logs.js), for the suites and FIND LOST MONEY: how many, never the keys
    quoteKeysReady: function () { return quoteKeyPool().length; },
    primeQuoteKeys: function () { return primeQuoteKeys(); },

    /* One more claim on a paid invoice the mint refused three times, asked for
     * by the person. The count starts over, so a refusal here counts again. */
    retryRefusedClaim: function (quoteId) {
      var madeAt = '';
      [K.quotes, K.quotesOld].forEach(function (key) {
        var list = load(key, []);
        var changed = false;
        list.forEach(function (q) {
          if (q && q.quote === quoteId && q.unclaimed) {
            /* All of it: a quote Foxy gave up on for silence is held back by
             * the try count, and zeroing the refusals alone would leave the
             * TRY AGAIN button doing nothing. */
            q.unclaimed.refused = 0;
            q.unclaimed.tries = 0;
            q.unclaimed.gaveUp = '';
            changed = true;
          }
          if (q && q.quote === quoteId && q.mint) madeAt = String(q.mint);
        });
        if (changed) save(key, list);
      });
      var fail = function (e) {
        noteClaimTrouble(quoteId, e);
        throw e;
      };
      /* At the mint that made it, wherever the phone is: an invoice at another mint is claimed by a wallet made for that
       * mint (`awayWallet`), as the sweep claims it. With home's wallet the button never asked the mint at all. */
      if (madeAt && canonicalMint(madeAt) !== canonicalMint(String(mintUrl || ''))) {
        return awayWallet(madeAt).then(function (ow) { return FoxyWallet.claim(quoteId, { w: ow }); }, function (e) {
          // that mint not reached: no counter was spent, so not one of the tries
          var why = /** @type {any} */ (e instanceof Error ? e : new Error(FoxyWallet.reason(e)));
          why.noCounters = true;
          throw why;
        }).catch(fail);
      }
      return FoxyWallet.claim(quoteId).catch(fail);
    },

    /* A quote the mint has ISSUED that this device still has on file.
     *
     * A successful claim removes the record in the same tick it saves the
     * proofs, so a record still here means the claim's answer never arrived —
     * or the claim was made before outputs were recorded. With recorded ranges
     * (claim, claimQuote), the ranges are restored; a range whose signed
     * proofs add up to the quote's amount is the claim's. Of those, what the
     * mint calls UNSPENT and nothing here holds goes into this mint's pile,
     * the receive is logged, and the record goes, all in one tick. Run twice,
     * the second run finds the record gone, or the proofs held, and adds
     * nothing.
     *
     * Asks the mint first, so it never acts on a quote that is only PAID. A
     * record with no ranges is dropped as before, with a note; a restore that
     * cannot reach the mint leaves the record for next time. Another mint's
     * record is left alone. Resolves the sats added. */
    recoverIssued: function (quoteId, away) {
      /* A claim of this quote under way (the wake's prepared one, 08t-prepared-collect.js, or the screen's): it settles the
       * quote, and restoring beside it counted the money twice when its answer came after (review H1). Asked again later. */
      if (claiming[quoteId]) return Promise.resolve(0);
      // `away`: { w } — the quote's own mint, when the phone is at another (`finishMove`)
      var base = away && away.w ? away.w : wallet;
      var w = base && onCircuit(base, 'quote:' + quoteId);
      if (!w || !routeOpen()) return Promise.resolve(0);
      var here = mintOf(w);
      var short = String(quoteId).slice(0, 12) + '…';
      var first = quoteRecord(quoteId);
      if (!first) return Promise.resolve(0);
      // one already found not to add up is kept for the person, and not restored again on every pass (T6)
      if (first.entry.issuedUnmatched) return Promise.resolve(0);
      var at = canonicalMint(first.entry.outputsMint || first.entry.mint || first.entry.to || here);
      if (at !== here) return Promise.resolve(0);
      // asked by the wallet of the invoice's unit (`watch`)
      return unitWalletOn(w, recordUnit(first.entry)).then(function (qw) {
        return withTimeout(qw.checkMintQuoteBolt11(quoteId), 20000, 'the invoice’s state');
      }).then(function (q) {
        if (String((q && q.state) || '').toUpperCase() !== 'ISSUED') return 0;
        var found = quoteRecord(quoteId);
        if (!found) return 0;
        var rec0 = found;
        var entry = found.entry;
        var foundKey = found.key;
        // restored by the wallet of the invoice's unit, into that unit's pile (hard rule 3)
        var unit = recordUnit(entry);
        return unitWalletOn(w, unit).then(function (w) {
        // a till's invoice: rebuilt from its locked outputs, for the keeper (08d-till.js)
        if (entry.lockPub) return tillRecoverQuote(w, rec0, quoteId, unit);
        var memo = foundKey === K.move ? 'mint switch' : (entry.memo || '');
        /* (no outputs on record, but ranges this quote's claims ever reserved, `outputsEver`: those are restored first, never dropped
         * unasked; a claim that ended on a refusal of its own copy while another copy was made took its ranges off; review of 45fd4c4f) */
        var ever = Array.isArray(entry.outputsEver) ? entry.outputsEver : [];
        if ((!Array.isArray(entry.outputs) || !entry.outputs.length) && ever.length) {
          console.log('[foxy] invoice', short, 'is ISSUED with no claim outputs on record; every range its claims reserved is asked for');
          entry = Object.assign({}, entry, { outputs: ever });
        } else if (ever.length) {
          /* and every range a claim ever reserved besides: a claim that read the record before the wake's prepared ranges were
           * written to it wrote its own list over them (review L1). Each once; the newest range that adds up is taken. */
          var seenR = /** @type {Object<string, boolean>} */ ({});
          var all = [];
          ever.concat(entry.outputs).forEach(function (r) {
            if (!r || !r.keysetId) return;
            var k = r.keysetId + ':' + r.start + ':' + r.count;
            if (seenR[k]) return;
            seenR[k] = true;
            all.push(r);
          });
          if (all.length > entry.outputs.length) entry = Object.assign({}, entry, { outputs: all });
        }
        if (!Array.isArray(entry.outputs) || !entry.outputs.length) {
          /* Kept, marked, never dropped (Build 33): the record is the only thing on this phone that says the invoice was
           * made and the mint gave its money to somebody, and "a seed restore finds it" is not an answer anybody can check.
           * The sweep asks about it no more (`issuedUnmatched`); FIND LOST MONEY reads it. */
          console.log('[foxy] invoice', short, 'is ISSUED with no claim outputs on record; kept, marked, and not asked again');
          markIssuedUnmatched(rec0, quoteId, 'no outputs', []);
          return 0;
        }
        /* What the mint was asked to sign: the amount it quoted where that differs from the one asked (`mintAmountOf`),
         * as the claim itself asks (red team 2026-11-22, STR-H11). */
        var amount = mintAmountOf(entry, satsOf(entry.amount) || 0);
        return restoreRanges(w, entry.outputs, 'the claim restore', 64).then(function (rows) {
          var theirs = rows.filter(function (r) { return r.proofs.length && sumProofs(r.proofs) === amount; });
          if (!theirs.length) {
            /* A mint slow to answer a restore, or one answering it short, is asked again on later passes: the record is
             * let go only after the third answer in a row that holds nothing of it. */
            var was = issuedMisses[quoteId];
            var nowMs = Date.now();
            var misses = was ? was.n : 0;
            // a clock set back restarts the wait rather than counting
            if (was && nowMs < was.at) was.at = nowMs;
            else if (!was || nowMs - was.at >= ISSUED_MISS_GAP_MS) {
              misses += 1;
              issuedMisses[quoteId] = { n: misses, at: nowMs };
            }
            if (misses < ISSUED_MISSES_MAX) {
              console.warn('[foxy] invoice', short, 'is ISSUED but its recorded outputs hold',
                JSON.stringify(rows.map(function (r) { return sumProofs(r.proofs); })), 'not', amount, '— kept, asked again later');
              return 0;
            }
            delete issuedMisses[quoteId];
            /* Kept, marked (T6): the record of a paid invoice the mint says it gave out, whose outputs here hold
             * something else, was dropped at the third miss, and with it every trace of the payment on this phone. It
             * stays now, with what the restores found, out of the sweep (`issuedUnmatched`), for FIND LOST MONEY. */
            console.warn('[foxy] invoice', short, 'is ISSUED but its recorded outputs hold',
              JSON.stringify(rows.map(function (r) { return sumProofs(r.proofs); })), 'not', amount,
              '— kept, marked, and not asked again');
            markIssuedUnmatched(rec0, quoteId, 'outputs do not add up', rows.map(function (r) { return sumProofs(r.proofs); }));
            return 0;
          }
          delete issuedMisses[quoteId];
          /* One claim's money, once: the newest range that adds up to it, and no other (re-review of caf44f4e: two matching ranges, one of
           * them another operation's, were both credited). Ranges are kept in the order they were reserved. */
          var signed = theirs[theirs.length - 1].proofs.slice();
          return liveUnheld(w, signed).then(function (live) {
            /* The pile, then the record. The record went first, so a pile that
             * could not be written lost the claim's only way back (W6); now the
             * write throws and the record stays for the next sweep. */
            if (live.length) addProofs(live, here, w, unit);
            var again = quoteRecord(quoteId);
            if (again) dropQuoteRecord(again);
            // (ISSUED: what was made ready for the wake is no use now, 08t-prepared-collect.js)
            prepWipe(quoteId);
            if (!live.length) return 0;
            var got = sumProofs(live);
            logTx(unitRow(unit, swapMarks(entry, {
              dir: 'in',
              sats: got,
              feeSats: 0,
              settled: true,
              state: 'success',
              memo: memo,
              hash: quoteId,
              mint: here,
              payHash: entry.payHash || undefined,
              // (T7) the quote by name, as a claim's row carries it, and its pieces' Ys
              quote: quoteId,
              ys: rowYs(live),
            })), undefined, invoiceRowHash(quoteId));
            if (entry.swap) unitSwapLanded(entry.swap, 'mint');
            console.log('[foxy] invoice', short, 'was issued but its answer was lost — restored',
              formatAmount(got, unit), 'from its counters');
            // (Build 33) a receive a person waits on, taken this way, is said here (once: 08j-diagnostics.js `diagLnSay`)
            diagLnSay(quoteId, 'ok', 'recovered');
            return got;
          });
        });
        });
      }).catch(function (e) {
        console.warn('[foxy] could not recover issued invoice', short, '—', FoxyWallet.reason(e));
        return 0;
      });
    },

    /* Swaps whose answer never arrived (foxy.cashu.swaps), settled against
     * the connected mint on connect and resume.
     *
     * Each record's ranges are restored. What the mint signed there and calls
     * UNSPENT, held nowhere here, goes into that mint's pile in the record's
     * unit, and the record goes in the same tick — but only when it adds up to
     * what the swap would have made (restoreSwap). Unspent proofs that do not
     * are some other operation's, and adding them counted a token already
     * handed over as balance; the record stays, with a note, and nothing is
     * added. A receive or reclaim is
     * logged as it would have been. A send or split also had its inputs still
     * in the pile; the SPENT ones are removed (pruneSpent). A record whose
     * ranges hold no signatures is kept for two minutes — its request may still
     * be reaching the mint — then dropped: the mint never made that swap. A
     * restore that fails keeps the record. Resolves [{ kind, unit, amount }]. */
    /* This mint's, then every other mint a record is at.
     *
     * A swap whose answer was lost holds its pieces back until the mint says
     * what became of it, and only the mint it was sent to can say. A payer
     * that moved sats to a receiver's mint, tried to pay there and got no
     * answer now goes home (it used to be left there), so the record is at a
     * mint the phone is not on: asked with a wallet made for that mint, as
     * the held melts are (`sweepMelts`), or the pieces would stay out of the
     * balance until the person happened to switch there
     * (tools/live/offline-cross-scenarios.js `move-fail`). */
    recoverSwaps: function () {
      if (swapRecovering) return swapRecovering;
      if (!routeOpen()) { swapRecoverHeld = true; return Promise.resolve([]); }
      if (!wallet) return Promise.resolve([]);
      swapRecoverHeld = false;
      var answer = FoxyWallet._recoverSwapsOnce().then(function (out) {
        if (!routeOpen()) { swapRecoverHeld = true; return out; }
        var here = mintOf(wallet);
        var away = {};
        loadSwaps().forEach(function (r) {
          var at = canonicalMint((r && r.mint) || '');
          if (at && at !== here) away[at] = true;
        });
        return Object.keys(away).reduce(function (chain, at) {
          return chain.then(function (all) {
            return awayWallet(at).then(function (ow) { return FoxyWallet._recoverSwapsOnce({ w: ow, here: at }); })
              .then(function (more) { return all.concat(more || []); }, function (e) {
                console.warn('[foxy] could not ask', hostOf(at), 'about a swap that got no answer there \u2014', FoxyWallet.reason(e));
                return all;
              });
          });
        }, Promise.resolve(out || []));
      });
      swapRecovering = answer;
      var free = function () { if (swapRecovering === answer) swapRecovering = null; };
      answer.then(free, free);
      return answer;
    },

    /* `other`: { w, here } — a wallet for a mint the phone is not connected
     * to, and that mint's address. Only the records there are looked at. */
    _recoverSwapsOnce: function (other) {
      var w = other ? other.w : wallet;
      if (!routeOpen()) { swapRecoverHeld = true; return Promise.resolve([]); }
      if (!w) return Promise.resolve([]);
      var here = other ? canonicalMint(other.here) : mintOf(w);
      /* A send whose token is written down under the entry its record names
       * finished; only the record's drop was not reached. Let go before any
       * record is asked about, so a plain send's ranges are never restored
       * into the balance while its token is out (`swapFinished`). */
      dropFinishedSwaps(here);
      var nowS = Math.floor(Date.now() / 1000);
      /* Not every record, every time.
       *
       * This walks each unresolved record over the one Tor circuit, in turn,
       * on every connect AND every resume — and a locked send's record is
       * never dropped, because it is the only copy of its P2PK outputs. So a
       * handful of them become a fixed cost paid on every return to the
       * foreground: 16.6 seconds for one batch in testing, with a
       * receive screen waiting behind it for the code it could not draw until
       * the circuit was free.
       *
       * A record that has already been asked about twice and came back with
       * nothing is not urgent: the money it stands for is either gone or will
       * still be there in ten minutes. So the first two attempts are immediate,
       * as they were, and after that it is asked at most once every ten
       * minutes. Nothing is dropped and nothing is given up on — this is only
       * about how often the question is put, and the person waiting on a screen
       * is the one with somewhere to be. */
      var RETRY_EVERY = 600;
      /* The entry a receive's record is for (`swapEntryHash`, 04-lost-answers.js): a request's or a card's (`into`), or its own name
       * (`entry`, named before the swap, 19-bill-split.js `entryHash`), or for a record written before either, one named after the
       * record itself. */
      /* Whether that entry is still to be written: no settled entry of that name in the history (a request's entry is there from the
       * moment it arrived, unsettled; a card's kept payment is settled by its own record, `cardKeptSettled`). */
      var entryOwed = function (r) {
        var name = swapEntryHash(r);
        if (!name) return false;
        var keptId0 = /^req-card-/.test(name) ? name.slice(4) : '';
        if (keptId0 && (cardKeptRow(keptId0) || (unclaimed()[keptId0] || {}).cardKept)) return true;
        return !load(K.log, []).some(function (e) { return e && e.hash === name && e.settled === true; });
      };
      /* The entry the swap was for, when the record names one: a
       * request's payment already has its row from the moment it
       * arrived, and a restore wrote a second — the same sats twice,
       * and the audit off by that much once the pieces held on trust
       * were found spent (force-quit mid swap).
       * Amended instead, and the trust copy let go now: the mint has
       * taken it. */
      var swapEntry = function (r, amount, unit) {
        /* A card's payment at a cashier's till: filed for the keeper already, its till row under this name (08d-till.js
         * `tillKeeperFile`); never this phone's receive */
        if (r.forKeeper) return;
        var fee = r.amount ? Math.max(0, satsOf(r.amount) - amount) : 0;
        var into = typeof r.into === 'string' ? r.into : '';
        var name = swapEntryHash(r);
        /* A card's payment kept with no route (08a-flashcard.js): its entry is right as it stands, and only its
         * record and the entry's word for it change, to settled. Its walk would never come to it now, with its row
         * gone below, and it would say it waits for the mint for good. */
        var keptId = /^req-card-/.test(into) ? into.slice(4) : '';
        // (under the proof lock here, `_recoverSwapsOnce`: its tail is set aside at once)
        if (keptId && (cardKeptRow(keptId) || (unclaimed()[keptId] || {}).cardKept)) cardKeptSettled(keptId, amount, undefined, true);
        else logTx(Object.assign(unit === 'sat'
          ? { dir: 'in', sats: amount, feeSats: fee, settled: true, state: 'success', mint: here,
              memo: r.kind === 'reclaim' ? 'reclaimed' : 'ecash', hash: name }
          : { dir: 'in', unit: unit, amount: amount, feeAmount: fee, sats: 0, feeSats: 0, settled: true, mint: here,
              state: 'success', memo: r.kind === 'reclaim' ? 'reclaimed' : 'ecash', hash: name },
          // the fingerprint the receive's record kept (`swapGuard`): its QUICK CODE, the payer's (09a-payment-words.js)
          r.kind === 'receive' && typeof r.fp === 'string' && r.fp ? { fp: r.fp } : {},
          // a cashier's payment at this phone's till: the till's row, as `receiveToken` writes it (`opts.till`)
          r.kind === 'receive' && r.till ? { till: true, who: 'cashier', memo: 'till' } : {}), name);
        /* and what the cashier said of its sale, marked, and its tip passed on (08d-till.js `tillSaleFiled`): they were
         * lost with a kill after the swap (red team 2026-11-22, POS-C8) */
        if (r.kind === 'receive' && r.till) {
          try { tillSaleFiled(r.till, name, { amount: amount }, unit, here); }
          catch (eT) { console.warn('[foxy] till: a cashier’s payment found later could not be marked:', (eT && eT.message) || eT); }
        }
        if (/^req-/.test(into)) {
          try { dropUnclaimed(into.slice(4)); dropLockKey(into.slice(4)); } catch (x) {}
        }
      };
      // a card's row this swap was for (08a-flashcard.js `cardTakenFound`): its entry named, a take-back finished
      var cardRowFound = function (r) {
        var into = typeof r.into === 'string' ? r.into : '';
        if (into) { try { cardTakenFound(into); } catch (xT) { console.warn('[foxy] card: a swap found later could not finish its row:', (xT && xT.message) || xT); } }
      };
      /* (A record let go as never made leaves its reserved counters unsigned: they are in the ledger of counters reserved from the moment
       * they were reserved, 03-seed-counters-logs.js `counterOutBegin`, kill or no kill, and stay there until a landing after them.) */
      var mine = loadSwaps().filter(function (r) {
        if (canonicalMint(r.mint) !== here) return false;
        var tried = Number(r.tried) || 0;
        if (tried < 2) return true;
        /* A record whose pieces are held back is asked about every few
         * seconds, not every ten minutes. The ten minutes is for a record
         * that costs nothing to leave; this one has taken money out of the
         * balance, and after two tries inside a minute a phone sat 16,384 sats
         * short with nothing due to happen until much later. */
        /* And one whose pieces are kept out in memory because the store would not take their held copy or the pile
         * write that files them (`keepOut`): out of the balance the same, and with room again settled as soon. */
        /* And one that owes the store a write (`owedToStore`): that write is tried first, with nothing asked of the mint,
         * so with room again it lands within seconds, its row with it, and never twice. */
        /* A try written down after now was written by a clock that ran fast and has been put right since: long ago, not
         * "not yet", or the record waited for the clock to catch up (a day fast, a day with its pieces held). */
        var since = nowS - (Number(r.lastTry) || 0);
        if (since < 0) since = Infinity;
        if (heldHas(r.id) || keptOutHas(r.id) || owedToStore(r.id)) return since >= 3;
        /* A swap the mint says it spent and whose outputs it has not given back (`unrestored`, swapGuard's `lost`): never let go,
         * and asked less often as it ages, every ten minutes for its first hour, hourly for its first day, and daily after that,
         * so that what it costs stays bounded. */
        if (r.unrestored) {
          var age = nowS - (Number(r.unrestored) || nowS);
          if (age < 0) age = 0;
          return since >= (age < 3600 ? RETRY_EVERY : age < 86400 ? 3600 : 86400);
        }
        return since >= RETRY_EVERY;
      });
      if (!mine.length) return Promise.resolve([]);
      var out = [];
      /* Marked before the walk, not after: a walk that never finishes — the app
       * backgrounded, the circuit dropped — must still count, or a record that
       * always times out is retried every single time for ever. */
      noteSwapTried(mine.map(function (r) { return r.id; }), nowS);
      return mine.reduce(function (chain, r) {
        return chain.then(function () {
          var unit = unitOf(r.unit) || 'sat';
          var owed = owedToStore(r.id);
          /* Filed already, and only a pile merge's fee row refused by the store: that row is all that is left, and it is
           * written here with nothing asked of the mint. Refused again, the record waits for the next turn. */
          if (owed && owed.fee != null && !liveSwap[r.id]) {
            if (mergeRow(r, owed.fee)) { dropSwap(r.id); releaseHeld(r.id, false); }
            return;
          }
          // each record on its own circuit
          var rw = onCircuit(w, 'swap:' + r.id);
          return (unit === 'sat' ? Promise.resolve(rw)
            : unitWallet(rw, unit).then(function (x) { return sameCircuit(rw, x); })).then(function (uw) {
            /* A locked send is asked about by its written-down outputs, not by
             * counter ranges, and is finished here if the mint made it
             * (`finishLockedSend`). Not one this page is still waiting on:
             * that one's own guard will hear, or will ask. */
            /* Nor a pile merge this page is still waiting on: its guard files the answer, and filed here as well it went
             * into the pile twice. */
            if (r.kind === 'merge' && liveSwap[r.id]) return null;
            if (r.kind === 'send' && r.locked && r.locked.length) {
              if (liveSwap[r.id]) return null;
              return finishLockedSend(uw, r).then(function (got) {
                if (!got || got.state !== 'made') return;
                var wrote = writeLockedSend(uw, r, got.send, got.change);
                out.push({ kind: 'send', unit: unit, amount: wrote.sats, locked: true });
                if (typeof FoxyWallet._onSendRebuilt === 'function') {
                  try { FoxyWallet._onSendRebuilt({ sats: wrote.sats, change: (r.pay && r.pay.purpose) === 'change' }); }
                  catch (x) {}
                }
              });
            }
            /* What the mint gave back last time, whose filing the store refused: tried on the store first. Refused again,
             * nothing is asked of the mint (`fileFound` below throws, and the record waits). Taken, the mint is asked
             * below whether any of it has been spent since. */
            /* Only the pieces nothing here holds yet (`owedUnfiled`). Every one held already, the answer is forgotten
             * and the record goes the usual road, which finds its outputs filed. Some held, the rest are asked about
             * first, as the usual road asks (`liveUnheld`), and only the unspent are filed; the sums below are the
             * whole answer's, since the pieces held already were filed with no row of their own. */
            var unfiled = owed && owed.take ? owedUnfiled(r.id) : null;
            var cached = unfiled ? unfiled.whole : null;
            var part = !!unfiled && unfiled.left.length < cached.length;
            return (!unfiled ? restoreSwap(uw, r)
              : !part ? Promise.resolve({ signed: cached.length, live: cached, take: cached, whole: cached })
              : liveUnheld(uw, unfiled.left).then(function (live) {
                return { signed: cached.length, live: live, take: live.length ? live : null, whole: cached };
              })).then(function (got) {
              if (!got.signed) {
                /* Spent at the mint by its word, and nothing at its counters yet (`unrestored`): kept, and asked again in its turn.
                 * One answer, or two, of a mint's is never what ends a swap whose outputs a signature binds. */
                if (r.unrestored) {
                  // (NUT-09 answered, with nothing at its outputs: what a lost card's RESTORE counts, `askSwapsInto`)
                  noteSwapEmpty(r.id, nowS);
                  /* A card payment's (not a lost card's take-back, which only two refused RESTOREs a day apart end, 21a-flashcard.js):
                   * after CARD_UNRESTORED_DAYS with nothing at its counters and its pieces spent, not this phone's. Let go, said in
                   * the log, and its row with it (`cardUnrestoredEnded`): the record was kept for ever, at every till a copy paid. */
                  var unrestoredFor = nowS - (Number(r.unrestored) || nowS);
                  var back = /^cardback-/.test(String(r.into || ''));
                  if (!back && unrestoredFor >= CARD_UNRESTORED_DAYS * 86400) {
                    var ask = Array.isArray(r.spends) && r.spends.length
                      ? Promise.resolve(uw.checkProofsStates(r.spends.map(function (x) { return { secret: x }; }))).then(function (states) {
                        return (states || []).length === r.spends.length && states.every(function (st) { return String((st && (st.state || st.State)) || '').toUpperCase() === 'SPENT'; });
                      })
                      : Promise.resolve(true);
                    return ask.then(function (allSpent) {
                      if (!allSpent) return;
                      dropSwap(r.id);
                      console.warn('[foxy] a ' + r.kind + ' swap the mint said was spent has had nothing at its counters for ' + CARD_UNRESTORED_DAYS + ' days, and its pieces are spent: not this phone\u2019s, let go');
                      if (r.into) { try { cardUnrestoredEnded(r.into); } catch (xE) {} }
                    });
                  }
                  console.warn('[foxy] a ' + r.kind + ' swap the mint says it spent has still not given its outputs back; kept, and asked again later');
                  return;
                }
                /* Held, and the mint has made nothing: twenty seconds is
                 * enough to ask whether the pieces that went in are still
                 * unspent. They are either spent by now or they never will
                 * be — the request that carried them ended in an error, so
                 * nothing of it is still on its way. Unspent, they go back
                 * in the balance; anything else waits the two minutes it
                 * always did. A merge whose record says its request never
                 * left holds nothing (`holdUnanswered`), and is asked about
                 * the same way, so its record goes as soon. */
                var age = nowS - (Number(r.at) || 0);
                /* made by a clock that ran fast: its age is not known, so it is asked about the way an old one is, on the
                 * pieces that went in (below), and never dropped on its age alone */
                var ahead = age < 0;
                if (ahead) age = 121;
                var stopped = r.kind === 'merge' && r.leaving === false;
                if (age > 20 && age <= 120 && (heldHas(r.id) || stopped) && r.inputs && r.inputs.length) {
                  return uw.checkProofsStates(r.inputs).then(function (states) {
                    var unspent = states.length === r.inputs.length && states.every(function (st) {
                      return (st && (st.state || st.State)) === 'UNSPENT';
                    });
                    if (!unspent) return;
                    // the pieces back before the record goes: a refused write leaves the record, never held pieces with none (STR-H9)
                    releaseHeld(r.id, true);
                    dropSwap(r.id);
                    console.log('[foxy] a ' + r.kind + ' swap that never answered was never made, and its pieces are unspent: back in the balance after ' + age + 's');
                  });
                }
                if (age > 120) {
                  /* Not on the restore's word alone. A restore that answers, well formed, that nothing was signed at
                   * these counters is one answer, and a mint that made the swap and answers its restore wrongly (late,
                   * broken, or lying) had the record dropped and the piece it took put back in the pile: a spent piece
                   * counted, and the swap's new pieces known to no record. The pieces that went in say it (NUT-07): all
                   * unspent, it was never made; any spent or pending, or no answer, the record and the hold stay and
                   * the next asking tries the restore again. A record with no inputs to ask about goes as before. */
                  var gone = function () {
                    releaseHeld(r.id, true);
                    dropSwap(r.id);
                    console.log('[foxy] a', r.kind, 'swap that never answered was never made by the mint — record dropped');
                  };
                  if (!(r.inputs && r.inputs.length)) {
                    if (!ahead) { gone(); return; }
                    /* written by a clock that ran fast, with nothing to ask about: its age counted from now, so it goes
                     * two minutes on as any such record does, and is not held for ever (review 2026-11-20, L3) */
                    try {
                      var fix = loadSwaps();
                      fix.forEach(function (x) { if (x && x.id === r.id) x.at = nowS; });
                      save(K.swaps, fix);
                    } catch (xA) {}
                    return;
                  }
                  return uw.checkProofsStates(r.inputs).then(function (states) {
                    var unspent = states.length === r.inputs.length && states.every(function (st) {
                      return (st && (st.state || st.State)) === 'UNSPENT';
                    });
                    if (unspent) { gone(); return; }
                    console.warn('[foxy] a ' + r.kind + ' swap\u2019s restore found nothing, but the mint has taken its pieces: the record is kept and asked about again');
                  }, function () {});
                }
                return;
              }
              /* A locked send's record is the only copy of its P2PK outputs, and no
         * seed can rebuild them — so it is never dropped for having no live
         * change. It used to be, which deleted the one thing that could still
         * turn that payment back into a token. */
        if (!got.live.length) {
          /* A merge with nothing unspent at its counters: its outputs are in the pile already (answered and filed, only
           * its row and the record's drop not reached), or the mint refused it and what is signed there is somebody
           * else's, spent. Only its inputs can tell which, and the mint is asked about them (`mergeByInputs`). */
          if (r.kind === 'merge') return mergeByInputs(uw, r, true).then(function () {});
          /* Any other kind: its held inputs go as spent only on the mint's word that they are (`swapByInputs`, neon HIGH-01) */
          var endBySpent = function () {
            return swapByInputs(uw, r).then(function (v) { if (v === 'spent') { dropSwap(r.id); releaseHeld(r.id, false); } });
          };
          /* A receive whose outputs are in the pile already, with no entry: killed after its swap filed them and before its entry
           * was written (a lost card's take-back, a card payment, a token; the record goes after the entry, 19-bill-split.js). The
           * entry is written now, under the name the record gives it (`swapEntryHash`), from what is filed, when what is filed is what
           * the swap made (`matchExpected`), and only where no settled entry of that name is there yet (`entryOwed`). And a card's row
           * this was for is finished (08a-flashcard.js `cardTakenFound`), its entry written now or before. Left alone, it was posted
           * again for good, and the money stood in the balance on no entry. */
          if ((r.kind === 'receive' || r.kind === 'reclaim') && entryOwed(r) && Array.isArray(got.found)) {
            return swapExpectation(uw, r).then(function (want) {
              var heldNow = {};
              everyHeldProof().forEach(function (p) { if (p && p.secret) heldNow[p.secret] = true; });
              var filed = (got.found || []).filter(function (p) { return p && heldNow[p.secret]; });
              var mine = filed.length ? matchExpected(got.rows || [{ proofs: filed }], filed, want) : null;
              if (mine) {
                swapEntry(r, sumProofs(mine), unit);
                console.log('[foxy] lost ' + r.kind + ' swap: filed before the app closed and its entry not written; written now');
              } else if (filed.length) {
                console.warn('[foxy] lost ' + r.kind + ' swap: filed, with no entry, and what is filed is not what the record says it made; no entry written');
              }
              cardRowFound(r);
              if (!(r && r.locked && r.locked.length)) return endBySpent();
            });
          }
          if (r.kind === 'receive' || r.kind === 'reclaim') cardRowFound(r);
          if (!(r && r.locked && r.locked.length)) return endBySpent();
          return;
        }
              // unspent, but not what this swap made: said by restoreSwap, the record kept
              /* A merge's is settled by its inputs: all unspent, the mint refused it (its counters signed for somebody
               * else's pieces) and nothing else would ever end the record, its inputs held behind it. */
              if (!got.take) return r.kind === 'merge' ? mergeByInputs(uw, r, false).then(function () {}) : undefined;
              /* the input the mint took goes with the record (a `freeInputs` piece is still in the pile), in the write that
               * files the outputs: refused, the inputs are kept out and the record stays (`fileFound`) */
              /* (a card's payment at a cashier's till: its outputs are the keeper's, filed for the keeper under the card's row's name
               * first, 08d-till.js `tillKeeperFile`; refused, nothing is filed and the record waits. The pile's write below takes none of
               * them, `tillDivertLocked`) */
              /* (and the till's change for the card in the same swap: owed to the card first, by the record where the card swap's row is
               * gone, `tillBackSpecOf`; never the keeper's and never the pile's, re-review of b32/cashier-card, N1) */
              var takeN = got.take;
              if (r.forKeeper && r.keeperBack) takeN = tillCardBackSplit(takeN, here, unit, tillBackSpecOf(r));
              if (r.forKeeper) tillKeeperFile(takeN, here, unit, { hash: swapEntryHash(r) });
              /* (a card crossing at a cashier's till: its outputs are the card's, held under the payment's hold and given back to it by a swap
               * into its pieces, `cardOutLockBack`; never the cashier's pile, review of Build 32, H2) */
              if (r.cardOut && r.cardOut.cashier) cardOutFound(r.cardOut, takeN, here, unit);
              else fileFound(r, takeN, uw, here);
              // what the mint made: the whole remembered answer when part of it was filed already
              var amount = sumProofs(got.whole || got.take);
              out.push({ kind: r.kind, unit: unit, amount: amount });
              /* The entry first, then the record let go: killed between the two, the record finds its outputs in the pile and its
               * entry written, and goes (the branch above, `entryOwed`). The other way round, the money stood in the pile on no entry. */
              if (r.kind === 'receive' || r.kind === 'reclaim') {
                swapEntry(r, amount, unit);
                cardRowFound(r);
              }
              // a merge's fee on its row before its record goes (`mergeRow`), so a kill between them writes it next time; a row the store refused keeps the record
              if (r.kind !== 'merge' || mergeRow(r, satsOf(r.amount) - amount)) dropSwap(r.id);
              releaseHeld(r.id, false);
              var prune = (r.kind === 'send' || r.kind === 'split' || r.kind === 'merge') ? (r.inputs || []) : [];
              // filed from an earlier answer: whether any of it was spent since (the same words on another phone)
              if (cached && !part) prune = prune.concat(got.take);
              if (prune.length) return pruneSpent(uw, here, unit, prune);
            });
          }).catch(function (e) {
            console.warn('[foxy] could not settle a lost', r.kind, 'swap yet —', FoxyWallet.reason(e));
          });
        });
      }, Promise.resolve()).then(function () { return out; });
    },

    /* Quotes issued but not yet claimed — money that exists but is not yours
     * until it is fetched. Worth surfacing in the interface. */
    pendingQuotes: function () { return load(K.quotes, []); },

    /* Proofs reconcile set aside rather than deleted, and a way back.
     *
     * Deleted on the mint's word, they would be gone while possibly still
     * valid. Here they can be looked at, and put back if the mint was wrong
     * or lying. */
    quarantined: function () { return quarantineEntries(); },

    /* Back to the pile of the mint each came from. It used to go to whichever
     * mint was connected, where the proofs were worthless. Entries from before
     * the mint was recorded go to the connected mint, as they always did. */
    /* Runs in the proof lock, and asks the mint first.
     *
     * Only this mint's entries (and older ones with no mint) are looked at —
     * another mint's proofs cannot be checked from here and stay put. Of those,
     * the ones the mint now calls UNSPENT go back; the rest stay set aside,
     * marked as confirmed spent so they are not offered again. Written before
     * the quarantine is emptied, so nothing is ever in neither place.
     *
     * An entry with no mint (from before the mint was recorded) is looked at
     * only when its proof's keyset is one this mint issues. It used to be
     * checked against whichever mint was connected — and a mint calls a secret
     * it has never seen UNSPENT, so another mint's proof was filed here as
     * money. One whose keyset this mint does not know stays set aside and is
     * counted as `unknown`: where it came from cannot be told from here, so it
     * is not put back automatically.
     *
     * Resolves { back, stillSpent, elsewhere, unknown } in sats. */
    unquarantine: function () {
      var raw = load(K.quarantine, []);
      if (!raw.length) return Promise.resolve({ back: 0, stillSpent: 0, elsewhere: 0, unknown: 0 });
      var w = need();
      var here = mintOf(w);
      var entries = quarantineEntries();
      var mine = entries.filter(function (e) { return e.mint ? e.mint === here : keysetHere(w, e.proof.id); });
      var elsewhere = sumProofs(entries.filter(function (e) { return e.mint && e.mint !== here; })
        .map(function (e) { return e.proof; }));
      var unknown = sumProofs(entries.filter(function (e) { return !e.mint && !keysetHere(w, e.proof.id); })
        .map(function (e) { return e.proof; }));
      if (!mine.length) return Promise.resolve({ back: 0, stillSpent: 0, elsewhere: elsewhere, unknown: unknown });
      return statesOf(w, mine.map(function (e) { return e.proof; })).then(function (states) {
        /* Marked confirmed spent only on the mint's SPENT. PENDING (or no word) is the mint still holding the piece: marked,
         * it let go of what keeps the mint on the list (`mintRemoveHolds`) while the piece could still come back
         * (review 2026-11-23). Left as it was, to be asked again. */
        var live = [], spent = {};
        mine.forEach(function (e, k) {
          if (states[k] === 'UNSPENT') live.push(e.proof);
          else if (states[k] === 'SPENT') spent[e.proof.secret] = true;
        });
        // each goes back to the pile of its own unit; `back` stays sats
        var unitOfSecret = {};
        mine.forEach(function (e) { unitOfSecret[e.proof.secret] = e.unit || 'sat'; });
        var liveSat = live.filter(function (p) { return unitOfSecret[p.secret] === 'sat'; });
        var back = liveSat.length ? addNewProofs(liveSat, here, w) : 0;   // records them as imported again
        var backUnits = {};
        live.forEach(function (p) {
          var u = unitOfSecret[p.secret];
          if (u !== 'sat') (backUnits[u] = backUnits[u] || []).push(p);
        });
        Object.keys(backUnits).forEach(function (u) {
          backUnits[u] = addNewProofs(backUnits[u], here, w, u);
        });
        var returned = {};
        live.forEach(function (p) { returned[p.secret] = true; });
        var nowS = Math.floor(Date.now() / 1000);
        save(K.quarantine, load(K.quarantine, []).filter(function (r) {
          var p = r && r.proof ? r.proof : r;
          return !(p && returned[p.secret]);
        }).map(function (r) {
          var p = r && r.proof ? r.proof : r;
          if (!(p && spent[p.secret])) return r;
          // the unit stays: marked without it, a usd entry read as sats
          var marked = { mint: (r && r.mint) || here, proof: p, confirmedSpent: nowS };
          if (r && r.proof && r.unit) marked.unit = r.unit;
          return marked;
        }));
        var stillSpent = sumProofs(mine.map(function (e) { return e.proof; })
          .filter(function (p) { return spent[p.secret]; }));
        console.log('[foxy] quarantine: put back', back, 'sats; the mint still calls', stillSpent, 'spent' +
          (unknown ? '; ' + unknown + ' sats from an unrecorded mint left set aside' : ''));
        var out = { back: back, stillSpent: stillSpent, elsewhere: elsewhere, unknown: unknown };
        if (Object.keys(backUnits).length) out.backUnits = backUnits;
        return out;
      });
    },

    /* What is worth offering back: not what the mint has already confirmed
     * spent. Sats only — another unit's proofs are not sats. */
    quarantinedSats: function () {
      return sumProofs(load(K.quarantine, []).filter(function (r) {
        return !(r && r.confirmedSpent) && !(r && r.proof && unitOf(r.unit) !== 'sat');
      }).map(function (r) { return r && r.proof ? r.proof : r; }).filter(function (p) {
        return p && p.secret;
      }));
    },

    /* Of quarantinedSats, the part whose mint is unknown: entries from before
     * the mint was recorded, on a keyset the connected mint does not issue
     * (all of them, with no mint connected). unquarantine leaves these set
     * aside and counts them as `unknown`; the app said nothing about them, so
     * a card offered to put back ecash that would never go back. */
    quarantinedUnknown: function () {
      var w = wallet;
      return sumProofs(load(K.quarantine, []).filter(function (r) {
        if (!r || r.confirmedSpent) return false;
        if (r.proof && (r.mint || unitOf(r.unit) !== 'sat')) return false;
        return true;
      }).map(function (r) { return r.proof ? r.proof : r; }).filter(function (p) {
        return p && p.secret && !keysetHere(w, p.id);
      }));
    },

    clearQuarantine: function () { save(K.quarantine, []); return true; },

    /* Melts whose outcome is not yet known, and the proofs they are holding. */
    pendingMelts: function () { return load(K.melting, []); },

    /* Ask the mint about a quote this wallet has no record of.
     *
     * For a payment that vanished — the process died before anything was
     * written, which was possible until the hold moved ahead of the melt. The
     * mint still knows: it issued the quote, and it knows whether it paid.
     *
     * Returns what the mint says. It cannot bring proofs back on its own —
     * those are gone from storage — but a seed restore can, and knowing
     * whether the payment actually went is what decides if that is worth
     * doing. */
    askMint: function (quoteId) {
      assertRoute();
      var w = wallet && onCircuit(wallet, 'melt:' + quoteId);
      if (!w) return Promise.reject(new Error('No mint is connected.'));
      return w.checkMeltQuoteBolt11(String(quoteId)).then(function (q) {
        var state = String((q && q.state) || 'unknown').toUpperCase();
        console.log('[foxy] the mint says quote', quoteId, 'is', state);
        return { state: state, quote: q };
      });
    },

    /* Ask the mint about every melt still in flight, and settle it.
     *
     * PAID files it spent, as a normal payment. FAILED gives the proofs
     * back, and so does UNPAID once the hold is two minutes old. Anything else is still routing and is left for the next
     * pass. Runs on resume, beside the quote sweep. */
    sweepMelts: function () {
      /* One sweep at a time, and everyone gets its answer (see `sweeping`). */
      if (sweeping) return sweeping;
      if (!routeOpen()) { meltSweepHeld = true; return Promise.resolve([]); }
      if (!wallet) return Promise.resolve([]);
      meltSweepHeld = false;
      /* This mint's first, then every other mint a melt is held at.
       *
       * They used to be "left alone" until the phone was next connected
       * there. A payment carried home is melted at the PAYER's mint and the
       * phone goes straight back to its own, so a melt cut short there —
       * paid, with the answer lost — sat as a hold for as long as the person
       * stayed away from a mint they had no reason to visit: its entry
       * unwritten, and whatever the route did not use of the reserve
       * uncollected (tools/live/tap-scenarios.js F17: 19 of 20
       * sats). Asked now with a wallet made for that mint, which connects
       * the phone nowhere and changes nothing about where it is. */
      var answer = FoxyWallet._sweepMeltsOnce().then(function (settled) {
        if (!routeOpen()) { meltSweepHeld = true; return settled; }
        var here = String(mintUrl || '').replace(/\/+$/, '');
        var away = {};
        load(K.melting, []).forEach(function (e) {
          var at = String((e && e.mint) || '').replace(/\/+$/, '');
          if (at && at !== here) away[at] = true;
        });
        return Object.keys(away).reduce(function (chain, at) {
          return chain.then(function (all) {
            /* Built as `connect` builds the wallet it connects with: on this
             * phone's seed, with the phone's counters. A bare wallet can ask
             * whether the melt was paid and cannot restore its change, and
             * the first cut of this settled the melt and let the unused
             * reserve go — 19 sats, on no entry (F17 again). */
            return awayWallet(at).then(function (ow) { return FoxyWallet._sweepMeltsOnce({ w: ow, here: at }); })
              .then(function (more) { return all.concat(more || []); }, function (e) {
                console.warn('[foxy] could not ask', hostOf(at), 'about a melt held there \u2014', FoxyWallet.reason(e));
                return all;
              });
          });
        }, Promise.resolve(settled || []));
      }).then(function (settled) {
        /* A card's pieces a melt gave back to their hold (`cardOutReturn`) go back to the card now, as the connect's sweep
         * would (`cardOutsLeft`): the pending payment's own sweeps (03-send.js) are often the only ones before the next
         * connection, which can be days off. */
        if (!FoxyWallet.cardOutHeld().length) return settled;
        return FoxyWallet.cardOutsLeft().then(function () { return settled; }, function () { return settled; });
      });
      sweeping = answer;
      var free = function () { sweeping = null; };
      answer.then(free, free);
      return answer;
    },

    /* A held melt followed by the phone's NUT-17 socket (`mintQuoteSubscribe` with `kind: 'melt'`, build 30): a payment
     * the mint answered PENDING, at the connected mint, when it lists `bolt11_melt_quote` for the unit, on the circuit the
     * sweep asks that quote on ('melt:' + quote) and over Tor alone, as an invoice's socket is. Asked once a quote
     * (`meltPushAt`), with no clock of its own: a socket that cannot open, or ends, leaves the melt to what followed it
     * before (the pending screen's sweeps at 30 s and 150 s, and every resume's).
     *
     * A nudge, never a word to settle on: what the socket says only starts the sweep (`_meltPushed`), which asks the mint
     * over HTTP (`checkMeltQuoteBolt11`) and settles on that answer alone, by the same rules as on resume. Nothing is
     * settled, and no melt is sent again, on the socket's word. */
    _meltPushWatch: function (quoteId, at, unit) {
      if (FoxyWallet.MINT_PUSH !== true || !bridged() || !routeOpen()) return false;
      var q = String(quoteId || '');
      if (!q || Object.prototype.hasOwnProperty.call(meltPushAt, q)) return false;
      var here = canonicalMint(String(mintUrl || ''));
      if (!at || !here || canonicalMint(String(at)) !== here || !wallet || !meltPushes(wallet, unit)) return false;
      meltPushAt[q] = String(at);
      Promise.resolve(bridgeAsk('mintQuoteSubscribe',
        { url: String(at), quote: q, kind: 'melt', circuit: circuitFor('melt:' + q) }, 15000)).then(function () {
        console.log('[foxy] held melt', q, ': the mint\u2019s socket is open; the sweeps go on beside it');
      }, function () {
        // refused, or no answer in fifteen seconds: let go all the same, so a socket opened late is not kept
        Promise.resolve(bridgeAsk('mintQuoteUnsubscribe', { url: String(at), quote: q, kind: 'melt' }, 15000)).then(null, function () {});
        console.log('[foxy] held melt', q, ': the mint\u2019s socket could not be opened; the sweeps go on as before');
      });
      return true;
    },

    /* The phone's socket for a held melt said its state (`_meltPushWatch`), or that it ended (`CLOSED`). PAID or UNPAID
     * is a reason to ask the mint now (`sweepMelts`), and only that: the sweep's own GET decides. A sweep already out may
     * have asked before the mint's word changed, so a PAID that finds the melt still held after it asks once more. Any
     * other word does nothing. */
    _meltPushed: function (quote, state, mint) {
      var q = typeof quote === 'string' ? quote : '';
      if (!q || !Object.prototype.hasOwnProperty.call(meltPushAt, q)) return false;
      if (mint !== undefined && canonicalMint(String(mint)) !== canonicalMint(meltPushAt[q])) return false;
      if (state !== 'PAID' && state !== 'UNPAID') return state === 'PENDING' || state === 'CLOSED';
      var meltHeldStill = function () { return load(K.melting, []).some(function (e) { return e && e.quote === q; }); };
      if (!meltHeldStill()) return true;
      var meltSettledTold = function (settled) {
        if (settled && settled.length && typeof FoxyWallet._onMeltsSettled === 'function') {
          try { FoxyWallet._onMeltsSettled(settled); } catch (e) {}
        }
        return settled;
      };
      FoxyWallet.sweepMelts().then(meltSettledTold).then(function () {
        if (state === 'PAID' && meltHeldStill()) return FoxyWallet.sweepMelts().then(meltSettledTold);
      }).then(null, function () {});
      return true;
    },
    /* fn(settled), when a sweep a socket started settled a held melt: the screen shows the balance and history again. */
    onMeltsSettled: function (fn) { FoxyWallet._onMeltsSettled = typeof fn === 'function' ? fn : null; },

    /* `other`: { w, here } — a wallet for a mint the phone is not connected
     * to, and that mint's address. Only the melts held there are looked at. */
    _sweepMeltsOnce: function (other) {
      if (!routeOpen()) { meltSweepHeld = true; return Promise.resolve([]); }
      var w = other ? other.w : wallet;
      var held = load(K.melting, []);
      if (!w || !held.length) return Promise.resolve([]);

      /* Only one mint's melts at a time.
       *
       * holdMelt records which mint a melt belongs to, and this did not read
       * it — so after switching mints the sweep asked the new mint about the
       * old one's quotes and got a 400 for each. Seen on device with two held
       * melts that could never settle because they were being asked of a mint
       * that had never heard of them. Each is asked of its own mint
       * (`sweepMelts`): the connected one here, the others with `other`. */
      var here = String((other ? other.here : mintUrl) || '').replace(/\/+$/, '');
      var mine = held.filter(function (e) {
        // a hold that names no mint is from before holds named one, and is the connected mint's
        return other ? String(e.mint || '').replace(/\/+$/, '') === here : (!e.mint || e.mint === here);
      });
      if (!mine.length) return Promise.resolve([]);

      var settled = [];
      var chain = Promise.resolve();
      mine.forEach(function (entry) {
        chain = chain.then(function () {
          // each held melt on its own circuit, by the wallet of its unit (hard rule 3)
          var unit = recordUnit(entry);
          return unitWalletOn(onCircuit(w, 'melt:' + entry.quote), unit).then(function (mw) {
          return mw.checkMeltQuoteBolt11(entry.quote).then(function (q) {
            var state = String((q && q.state) || '').toUpperCase();
            if (state === 'PAID') {
              /* Deduplicated.
               *
               * A held melt whose quote had already settled — which is what a
               * crash recovery often is, and what a hand-made test entry
               * always is — returns change that this wallet already added
               * when the payment first completed. addProofs would put it in
               * twice, and the mint refuses any send containing a duplicate:
               * "Duplicate proof at index 47: each proof may appear only
               * once." Seen on device. */
              // blind signatures cannot be stored; restore the change from the melt's counters
              var usable = ((q && q.change) || []).filter(function (p) { return p && p.secret; });
              /* A hold from before `outputs` was recorded has only `counters`,
               * the snapshot taken just before the melt; its change used to
               * restore nothing here. recoverLegacyChange works out the one
               * range the melt reserved from that snapshot. */
              var restored = !usable.length;
              /* A restore that FAILED is not a melt with no change.
               *
               * It was swallowed here and read as "none came back": the entry
               * was written with the whole reserve as its fee and the hold
               * dropped, and with it the only note of where the change's
               * counters are. When the mint says it signed change and the
               * restore could not be made, the hold waits for a sweep that
               * can make it. */
              var restoreFailed = null;
              var getChange = usable.length
                ? Promise.resolve(usable)
                : (!Array.isArray(entry.outputs) && entry.counters
                  ? recoverLegacyChange(mw, entry)
                  : recoverMeltChange(mw, entry.outputs, here)).catch(function (e) { restoreFailed = e || true; return []; });
              return getChange.then(function (change) {
                if (restoreFailed && ((q && q.change) || []).length) {
                  console.warn('[foxy] held melt', entry.quote, 'was paid, but its change could not be restored yet \u2014',
                    FoxyWallet.reason(restoreFailed), '\u2014 left held for the next sweep');
                  return;
                }
                /* Not addNewProofs. That marks what it adds as imported, and
                 * change restored from this seed's counters is not: spent later,
                 * reconcile set it aside as if no restore could bring it back,
                 * where it removes this wallet's own spent proofs. */
                // (a card's payment from another mint: its change is the card's, held for it and owed to it, as `pay` holds it)
                if (change.length && entry.cardOut && entry.changeToCard) {
                  cardOutReturn(entry.cardOut + '-change', change, here,
                                Object.assign({}, entry.cardHold || { card: entry.card || '', unit: unit }, { change: true, payment: entry.quote }), 0);
                } else if (change.length) addOwnProofs(change, here, mw, unit, restored);
                // a swap's melt paid over its need: did all it was owed come back (`noteMeltChangeBack`)
                if (entry.changeOnMelt) noteMeltChangeBack(mw, here, entry.proofs, entry.amount, change, unit, entry.quote);
                logTx(unitRow(unit, swapMarks(entry, {
                  dir: 'out',
                  sats: satsOf(entry.amount) || 0,
                  // what it cost beyond the amount, as pay's landed() logs it (meltFee)
                  feeSats: meltFee(sumProofs(entry.proofs || []) + (Number(entry.splitFee) || 0), entry.amount, change),
                  settled: true,
                  state: 'success',
                  // paid with a card's pieces (SEND from the card's screen), as pay's own entry says it
                  memo: entry.cardOut ? 'paid from card' : entry.swap ? 'swap' : '',
                  fromCard: entry.cardOut ? (entry.card || undefined) : undefined,
                  hash: entry.quote,
                  bolt11: entry.bolt11 || '',
                  // the proof that this invoice was paid, as the mint now gives it (`preimageOf`)
                  preimage: preimageOf(q) || undefined,
                  // where it was made, which is not always where the phone is now
                  mint: here,
                  // one leg of this phone's own money moving between mints, as pay's own entry says it (`payLeg`)
                  leg: entry.leg === true || undefined,
                })));
                dropMelt(entry.quote);
                if (entry.cardOut) FoxyWallet.cardOutDone(entry.cardOut);
                if (entry.swap) unitSwapLanded(entry.swap, 'melt');
                settled.push({ quote: entry.quote, paid: true, unit: unit });
                console.log('[foxy] held melt', entry.quote, 'settled as paid');
              });
            }
            /* UNPAID only once the hold is two minutes old.
             *
             * A hold is written before its melt goes out, and a melt whose
             * answer never came may still be on its way: the mint reads UNPAID
             * until it arrives. Given back at once, the ecash was spendable
             * while the payment could still go through (W4). pay()
             * drops its own hold when the mint refused outright, so a hold
             * still here is one whose outcome was never learned. FAILED is the
             * mint's verdict on a payment it tried, and goes back at once. */
            var age = Math.floor(Date.now() / 1000) - (Number(entry.at) || 0);
            if (state === 'UNPAID' && age <= 120) {
              console.log('[foxy] held melt', entry.quote, 'reads UNPAID but is', age, 's old \u2014 left held');
              return;
            }
            if (state === 'UNPAID' || state === 'FAILED') {
              /* Given back only on the mint's word that every input is unspent, as PENDING is below: a mint that read UNPAID or
               * FAILED while it held them spent had them back in the balance, and history said the payment did not go (neon MED-04).
               * Anything else leaves the hold for the next sweep. */
              var giveBack = function () {
                /* addOwnProofs, not addProofs: the whole sequence has to survive
                 * being run twice. addProofs is a blind concat, and dropMelt
                 * reports a refused write by returning false — so a store that
                 * would not take the drop left the hold in place with the proofs
                 * already back in the pile, and the next sweep added the same
                 * proofs again. The mint then refuses any send containing them:
                 * "each proof may appear only once". That is the duplicate the
                 * PAID branch above was fixed for, reached from the other side.
                 * `restored` because these are this wallet's own proofs coming
                 * home, not ecash from anywhere else. */
                /* A card's pieces go back to the hold they came from, for the card (08a-flashcard.js, `cardOutsLeft` takes them
                 * there at once), and not into this phone's pile. */
                if (entry.cardOut) cardOutReturn(entry.cardOut, entry.proofs || [], here, entry.cardHold || { card: entry.card || '', unit: unit }, 0);
                else addOwnProofs(entry.proofs || [], here, mw, unit, true);
                /* Charged only when the hold really went: a drop that was refused
                 * leaves it for the next sweep, which would charge it again. */
                dropMelt(entry.quote);
                /* The crossing's note stays unless the mint said FAILED. UNPAID two minutes on is
                 * a guess that the melt never arrived, and it can still arrive: the far mint's
                 * invoice is then paid, and the note holds the only copy of that quote and of the
                 * key (NUT-20) that claims it. Dropped here, those sats sat at the far mint with
                 * no key anywhere. `finishMove` lets the note go once the far mint says how its
                 * quote ended (claimed, or UNPAID past its expiry), and runs on every connect and
                 * return to the app. */
                if (unit !== 'sat') { if (meltGone(entry.quote)) meltBackFee(here, unit, entry.splitFee); }
                else if (meltGone(entry.quote)) { chargeUnsentFee(here, entry.splitFee); if (state === 'FAILED') dropMoveNoteFor(entry.bolt11); }
                if (entry.swap) unitSwapLanded(entry.swap, 'melt', 'back');
                settled.push({ quote: entry.quote, paid: false, unit: unit });
                // (Build 33) a row that says so: the payment was shown going, and its money came back (`noteDidNotGo`)
                if (!entry.cardOut && !entry.swap && entry.leg !== true) {
                  noteDidNotGo({ quote: entry.quote, unit: unit, amount: satsOf(entry.amount) || 0, proofs: entry.proofs || [], mint: here,
                                 bolt11: entry.bolt11 || '', why: state === 'FAILED' ? 'failed' : 'returned' });
                }
                console.log('[foxy] held melt', entry.quote,
                  'did not go \u2014 returned', formatAmount(sumProofs(entry.proofs || []), unit));
              };
              if (!(entry.proofs || []).length) { giveBack(); return; }
              return statesOf(mw, entry.proofs).then(function (states) {
                if (!allUnspent(states)) {
                  console.warn('[foxy] held melt', entry.quote, 'reads', state, 'but its inputs read', states.join(','), '\u2014 left held');
                  return;
                }
                giveBack();
              });
            }
            /* PENDING with every input UNSPENT, two minutes on: the mint is not
             * spending them (see pay). Younger holds are left alone, in case the
             * melt request is still reaching the mint. */
            if (state === 'PENDING' && age > 120 && (entry.proofs || []).length) {
              return statesOf(mw, entry.proofs).then(function (states) {
                if (!allUnspent(states)) {
                  console.log('[foxy] held melt', entry.quote, 'still PENDING, inputs', states.join(','));
                  return;
                }
                // idempotent, like the UNPAID/FAILED branch above (and a card's pieces back to their hold, as there)
                if (entry.cardOut) cardOutReturn(entry.cardOut, entry.proofs, here, entry.cardHold || { card: entry.card || '', unit: unit }, 0);
                else addOwnProofs(entry.proofs, here, mw, unit, true);
                dropMelt(entry.quote);
                // the crossing's note kept, as on UNPAID above: PENDING is not the mint's last word
                if (unit !== 'sat') { if (meltGone(entry.quote)) meltBackFee(here, unit, entry.splitFee); }
                else if (meltGone(entry.quote)) chargeUnsentFee(here, entry.splitFee);
                if (entry.swap) unitSwapLanded(entry.swap, 'melt', 'back');
                settled.push({ quote: entry.quote, paid: false, unit: unit });
                if (!entry.cardOut && !entry.swap && entry.leg !== true) {
                  noteDidNotGo({ quote: entry.quote, unit: unit, amount: satsOf(entry.amount) || 0, proofs: entry.proofs, mint: here,
                                 bolt11: entry.bolt11 || '', why: 'returned' });
                }
                console.log('[foxy] held melt', entry.quote, 'left PENDING by the mint but never spent \u2014 returned',
                  formatAmount(sumProofs(entry.proofs), unit));
              });
            }
            console.log('[foxy] held melt', entry.quote, 'still', state || 'unknown');
            // still routing at the connected mint: its socket, if the mint pushes melt quotes (asked once a quote)
            if (state === 'PENDING' && !other) FoxyWallet._meltPushWatch(entry.quote, here, unit);
          });
          }).catch(function (e) {
            console.warn('[foxy] could not check held melt', entry.quote,
              '\u2014', FoxyWallet.reason(e));
          });
        });
      });
      return chain.then(function () { return settled; });
    },

