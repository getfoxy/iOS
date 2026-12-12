    /* ---- on chain (NUT-30) ---------------------------------------------
     *
     * Some mints settle in ordinary Bitcoin as well as Lightning. The Minibits
     * mint does (cdk-mintd): it gives an address to be paid into, credits ecash
     * once a payment has three confirmations, and pays out to an address for a
     * fee it quotes first.
     *
     * Three things make this unlike an invoice, and each one is a way to lose
     * money if it is treated like one:
     *
     *   - an address is not an invoice. It has no amount, it can be paid any
     *     number of times, and this mint gives it no expiry. So the amount the
     *     person types is only what the QR suggests (bip21), and what is
     *     watched is the quote, not a payment.
     *   - anything under the mint's floor is gone. The spec says a payment
     *     below `min_amount` does not count towards the quote and cannot be
     *     recovered, so Foxy will not show an address for less (onchainFloor).
     *   - a payout is not instant. The mint answers PENDING when it takes the
     *     ecash and PAID only once the transaction has confirmed, so a send is
     *     followed until the mint says PAID rather than settled on the spot.
     *
     * cashu-ts speaks NUT-30 itself; what is here is the wallet's side.
     */

    /* What this mint will do on chain: { receive, send } in sats, or null.
     * Read from the mint's own answer, because the amounts decide what the
     * screens allow. */
    onchainLimits: function () {
      var at = String(mintUrl || '').replace(/\/+$/, '');
      if (!at) return Promise.resolve(null);
      if (FoxyWallet._onchain && FoxyWallet._onchain.mint === at) {
        return Promise.resolve(FoxyWallet._onchain.limits);
      }
      /* A mint switched to that has not answered (`mintPending`): asked once it has, when what it says about itself is
       * this session's already. Asked at the switch, it was a second load of the mint's info beside the switch's own
       * (review, double load). One that did not answer has none to say. */
      var pend = mintPendingNow();
      if (pend && pend.url === canonicalMint(at)) {
        if (pend.failed) return Promise.resolve(null);
        return mintPendingSoon(30000).then(function (landed) { return landed ? FoxyWallet.onchainLimits() : null; });
      }
      return FoxyWallet._onchainLimitsAt(at).then(function (limits) {
        FoxyWallet._onchain = { mint: at, limits: limits };
        return limits;
      }, function () { return null; });
    },

    /* The same, asked of any mint and kept nowhere: `_onchain` is the connected mint's, and the screens read it. */
    _onchainLimitsAt: function (at) {
      return FoxyWallet.nativeRequest({ endpoint: at + '/v1/info', method: 'GET' }).then(function (info) {
        var nuts = (info && info.nuts) || {};
        var find = function (n) {
          var group = nuts[String(n)] || {};
          if (group.disabled) return null;
          var list = group.methods || [];
          for (var i = 0; i < list.length; i++) {
            var m = list[i];
            if (m && m.method === 'onchain' && (m.unit || 'sat') === 'sat') return m;
          }
          return null;
        };
        var mint = find(4), melt = find(5);
        var limits = (mint || melt) ? {
          receive: mint ? {
            min: onchainFloor(satsOf(mint.min_amount) || 0),
            max: satsOf(mint.max_amount) || 0,
            confirmations: Number((mint.options || {}).confirmations) || 0,
          } : null,
          send: melt ? { min: satsOf(melt.min_amount) || 0, max: satsOf(melt.max_amount) || 0 } : null,
        } : null;
        return limits;
      });
    },

    /** @type {any} */
    _onchain: null,

    /* Whether `onchainLimits` has this mint's own answer on file, so that its
     * null means the mint does nothing on chain rather than that it could not
     * be asked (a card's SEND says no to an address only on the first). */
    onchainKnown: function () {
      var at = String(mintUrl || '').replace(/\/+$/, '');
      return !!(at && FoxyWallet._onchain && FoxyWallet._onchain.mint === at);
    },

    /* How many on-chain addresses this phone gave out that money may still arrive at: made in the last month, or paid more
     * than the mint has issued. Their keys are random and only on this phone, so the words cannot claim them on another
     * (ONC-H2): DELETE ALL DATA says so first (build/app/14-reconcile-seed-restore.js `askDeleteAll`). */
    onchainAtRisk: function () {
      var since = Date.now() - ONCHAIN_DAILY_DAYS * 86400000;
      return load(K.onchain, []).filter(function (r) {
        return !!r && !!r.privkey && (onchainSince(r) > since || onchainOwed(r));
      }).length;
    },

    /* An address to be paid into this wallet, kept on disk: a payment that
     * confirms tomorrow, or next year, is still claimable after a restart. This
     * mint sets no expiry, and an address can be paid again, so a record that
     * holds a key is never dropped (`onchainSlim` makes an old one smaller).
     *
     * Every call makes a new address, and none is ever given out twice: an
     * address shown again ties together everyone who paid it. RECEIVE >
     * ON-CHAIN asks once a visit (26b-onchain.js `syncOcAddr`). */
    onchainAddress: function () {
      assertRoute();
      var w;
      try { w = need(); } catch (e) { return Promise.reject(e); }
      return FoxyWallet._onchainAddressNew(w);
    },

    // A new address at the mint `w` is on, with a key of its own (`quoteLock`), written down before it is shown.
    _onchainAddressNew: function (w) {
      /* Room first, before the mint is asked for anything: the new row, and a small payment's room and reserve behind it
       * (`STORE_ROOM.address`), so an address never uses room a payment needs. Short of that nothing is asked of the mint,
       * no key is made, and the store-full words are told (`roomFor`). Rows already on file are never dropped for room. */
      try { roomFor('address'); } catch (eRoom) { return Promise.reject(eRoom); }
      var lock = quoteLock(w);
      if (!lock) return Promise.reject(new Error('This mint wants a signed quote Foxy cannot make.'));
      var privkey = lock.privkey;               // kept here: the claim signs with it later
      var keyIndex = lock.qk, keyVersion = lock.qkv;   // and the words' index it came from, where it did
      return withTimeout(w.createMintQuoteOnchain(lock.pubkey), 30000, 'the mint’s address')
        .then(function (q) {
        var at = mintOf(w);
        var address = q && q.request;
        if (!address) throw new Error('The mint did not give an address.');
        /* Only an address, by its own checksum, goes on a QR (ONC-M2): what the mint sends there is drawn as it is, and a
         * URI or anything else in its place would carry its own amount or fields to the payer's wallet. */
        if (typeof address !== 'string' || !bitcoinAddress(address)) throw new Error('The mint did not give a bitcoin address.');
        var pending = load(K.onchain, []);
        pending.unshift({
          quote: q.quote, address: address, at: Date.now(), mint: at,
          // the whole answer: cashu-ts signs the NUT-20 message from it when claiming
          answer: q,
          privkey: privkey,
          // the words' index its key came from, where it did (03-seed-counters-logs.js `takeQuoteKey`)
          qk: keyIndex !== undefined ? keyIndex : undefined,
          qkv: keyIndex !== undefined ? keyVersion : undefined,
          issued: 0,
        });
        /* Nothing is dropped: an address can be paid at any time, and its key is in its row and nowhere else. A row past
         * its first week with nothing owed keeps only what a later payment needs (`onchainSlim`).
         *
         * A write that must land: an address whose row was refused is never shown (a payment to it could not be
         * claimed). It throws, and the screen says the store is full. */
        var now = Date.now();
        mustSave(K.onchain, pending.map(function (r) { return onchainSlim(r, now); }));
        // its row in history from now, NOT PAID YET, until the first payment to it has a row of its own (08c-units.js)
        invoiceRowWrite({ quote: q.quote, mint: at, qk: keyIndex, qkv: keyVersion }, true);
        console.log('[foxy] on chain: an address from', hostOf(at));
        return { quote: q.quote, address: address, mint: at };
      });
    },

    /* What the mint has seen for one address: { paid, issued }. `paid` counts
     * only what has confirmed — this mint waits for three blocks. */
    onchainSeen: function (quoteId) {
      assertRoute();
      var w;
      try { w = onCircuit(need(), 'quote:' + quoteId); } catch (e) { return Promise.reject(e); }
      return w.checkMintQuoteOnchain(String(quoteId)).then(function (q) {
        return {
          address: q.request,
          paid: satsOf(q.amount_paid),
          issued: satsOf(q.amount_issued),
          answer: q,
        };
      });
    },

    /* Claim what has confirmed and is not yet issued, up to the mint's ceiling.
     * Resolves with the sats taken, or 0 when there is nothing yet. */
    onchainClaim: function (quoteId) {
      assertRoute();
      var pending = load(K.onchain, []);
      var record = null;
      for (var i = 0; i < pending.length; i++) if (pending[i].quote === quoteId) record = pending[i];
      if (!record) return Promise.reject(new Error('That address was not made on this device.'));
      var w;
      try { w = onCircuit(need(), 'quote:' + quoteId); } catch (e) { return Promise.reject(e); }
      if (mintOf(w) !== record.mint) {
        return Promise.reject(new Error('That address belongs to ' + hostOf(record.mint) + '.'));
      }
      return FoxyWallet._onchainClaimWith(w, record, FoxyWallet.onchainSeen(quoteId), FoxyWallet.onchainLimits());
    },

    /* An address made at another mint (`onchainWatchingAway`), claimed with a wallet made for that mint on this phone's
     * seed (`awayWallet`), which connects the phone nowhere, as payouts made away are followed (`onchainFollow`). An
     * address made on a visit was asked about only while the phone was on that mint, so a deposit to it waited for a
     * visit nobody had reason to make, and was given up when the watch window closed. */
    onchainClaimAway: function (quoteId) {
      assertRoute();
      var record = /** @type {any} */ (null);
      load(K.onchain, []).forEach(function (r) { if (r && r.quote === quoteId) record = r; });
      if (!record) return Promise.reject(new Error('That address was not made on this device.'));
      var at = String(record.mint || '').replace(/\/+$/, '');
      if (!at || at === String(mintUrl || '').replace(/\/+$/, '')) {
        return Promise.reject(new Error('That address is at the mint this phone is on.'));
      }
      /* The wallet and the mint's limits outside the proof lock, and only the claim inside it
       * (`_onchainClaimAwayWith`). Made under the lock, a slow or silent mint held it for the wallet's load (25 s)
       * and a fresh /v1/info, every pass, and a tap arriving meanwhile waited on it. */
      var limits = FoxyWallet._onchainLimitsAt(at).then(null, function () { return null; });
      return awayWallet(at).then(function (ow) { return FoxyWallet._onchainClaimAwayWith(ow, quoteId, limits); });
    },

    /* The claim itself, under the proof lock (99-proof-lock-and-export.js): the record read again here, so what it
     * says was issued is what the last claim wrote, and refused once the phone is on that mint (claimed as here). */
    _onchainClaimAwayWith: function (ow, quoteId, limitsAsked) {
      assertRoute();
      var record = /** @type {any} */ (null);
      load(K.onchain, []).forEach(function (r) { if (r && r.quote === quoteId) record = r; });
      if (!record) return Promise.reject(new Error('That address was not made on this device.'));
      var at = String(record.mint || '').replace(/\/+$/, '');
      if (!at || at === String(mintUrl || '').replace(/\/+$/, '')) {
        return Promise.reject(new Error('That address is at the mint this phone is on.'));
      }
      if (mintOf(ow) !== canonicalMint(at)) return Promise.reject(new Error('That address belongs to ' + hostOf(at) + '.'));
      var w = onCircuit(ow, 'quote:' + quoteId);
      var seen = w.checkMintQuoteOnchain(String(quoteId)).then(function (q) {
        return { address: q.request, paid: satsOf(q.amount_paid), issued: satsOf(q.amount_issued), answer: q };
      });
      return FoxyWallet._onchainClaimWith(w, record, seen, limitsAsked);
    },

    /* What `onchainClaim` does once it has the wallet the address belongs to, what that mint has seen for it, and its
     * limits. */
    _onchainClaimWith: function (w, record, seenAsked, limitsAsked) {
      var quoteId = record.quote;
      /* What a claim writes back is what it changed, into the list as it is
       * NOW. It loaded the whole list before its round trip and saved that
       * copy after, several seconds later over Tor: an address made meanwhile
       * (the watcher claims on its own, and a person can be at RECEIVE) was
       * written into the list and then erased by the claim's save, with the
       * random key the mint needs before it releases ecash for that quote.
       * Bitcoin sent to the address on the screen was unclaimable for good.
       * `onchainAddress` is behind the proof lock as well now
       * (99-proof-lock-and-export.js), so the two never run at once. */
      // (and the claim it waited for, if any, has landed: `claimTo`)
      var saveOnchainIssued = function (quote, issued) {
        var now = load(K.onchain, []);
        for (var k = 0; k < now.length; k++) {
          if (now[k].quote === quote) { now[k].issued = issued; delete now[k].claimTo; }
        }
        save(K.onchain, now);
      };
      /* What the mint said at this ask, kept on the record: when it last answered (the pacing, `onchainEvery`) and what
       * it counted as paid and issued (`onchainOwed`, which holds the mint on the list while money waits there). */
      var noteSeen = function (seen) {
        var now = Date.now();
        var list = load(K.onchain, []);
        list.forEach(function (r) {
          if (r && r.quote === quoteId) { r.seenAt = now; r.paid = seen.paid; r.seenIssued = seen.issued; }
        });
        save(K.onchain, list);
      };
      return Promise.all([seenAsked, limitsAsked])
        .then(function (both) {
        var seen = both[0], limits = both[1];
        noteSeen(seen);
        var ceiling = (limits && limits.receive && limits.receive.max) || 0;
        var left = Math.max(0, seen.paid - seen.issued);
        // more than the mint will issue at once stays credited for the next pass
        var want = ceiling ? Math.min(left, ceiling) : left;

        /* Ecash the mint says it issued that this wallet never received.
         *
         * A claim whose answer was lost leaves exactly this: the mint counts
         * the outputs as issued, so `paid − issued` is nothing to claim, and
         * the sats sit in signatures the page never saw. The counters those
         * outputs came from were written down before the request
         * (noteQuoteOutputs), so they can be rebuilt here rather than waiting
         * for someone to think of a seed restore. `liveUnheld` is what keeps
         * it honest: proofs already in the pile, or spent, are not added.
         *
         * `open`: the rebuild did not finish (the restore failed, or found nothing signed on those counters). The
         * counters stay on the record for the next pass, and a claim made meanwhile keeps them beside its own. */
        var missed = Math.max(0, seen.issued - (Number(record.issued) || 0));
        var behind = missed > 0 && Array.isArray(record.outputs) && record.outputs.length
          ? restoreRanges(w, record.outputs, 'the on-chain claim restore', 64).then(function (rows) {
            var signed = [];
            rows.forEach(function (r) { signed = signed.concat(r.proofs); });
            if (!signed.length) return { sats: 0, hash: '', open: true };
            return liveUnheld(w, signed).then(function (live) {
              if (!live.length) {
                // everything the mint signed on those counters is here already, or spent: nothing is missing
                record.issued = seen.issued;
                saveOnchainIssued(quoteId, record.issued);
                return { sats: 0, hash: '' };
              }
              addProofs(live, mintOf(w), w);
              onchainListMint(mintOf(w));
              var back = sumProofs(live);
              var lostHash = 'onchain-' + quoteId + '-lost-' + (Number(record.issued) || 0);
              logTx({
                dir: 'in', sats: back, feeSats: 0, settled: true, state: 'success',
                hash: lostHash, to: 'on chain', network: 'ON-CHAIN', mint: mintOf(w),
              });
              FoxyWallet.tag(lostHash, { to: 'on chain' });
              record.issued = seen.issued;
              saveOnchainIssued(quoteId, record.issued);
              console.log('[foxy] on chain: a claim answer was lost \u2014 restored', back,
                          'sats from its counters');
              return { sats: back, hash: lostHash };
            });
          }, function (e) {
            console.warn('[foxy] on chain: could not rebuild a lost claim \u2014', (e && e.message) || e);
            return { sats: 0, hash: '', open: true };
          })
          : Promise.resolve({ sats: 0, hash: '' });

        return behind.then(function (restored) {
        // nothing left to claim, but what was rebuilt is still news for the screen
        if (!want) return { sats: restored.sats, hash: restored.hash };
        // room for what the claim files, with the reserve at least a claim's room, or the money waits at the mint (`roomFor`)
        roomFor('mint');
        /* A lost claim not rebuilt yet: its counters stay on the record beside this claim's, and the record counts only
         * what this claim brings, so the next pass still finds it short and rebuilds it. */
        var open = !!(/** @type {any} */ (restored)).open;
        var kept = /** @type {any[]} */ ([]);
        if (open) load(K.onchain, []).forEach(function (r) { if (r && r.quote === quoteId && Array.isArray(r.outputs)) kept = r.outputs; });
        /* Before the claim leaves, a refusal stops it (`refuseOn`). With its counters, what the mint will have issued once
         * the claim lands (`claimTo`): until then the record holds the seed (`settling`), and a refusal takes it off. */
        var claimTo = seen.issued + want;
        var rec = outputsRecorder(w, kept, function (list, after) {
          refuseOn(w, noteQuoteOutputs(quoteId, list, mintOf(w), after, { claimTo: after ? 0 : claimTo }));
        });
        return rec.attempt(function () {
          return w.mintProofsOnchain(want, seen.answer || record.answer, record.privkey);
        }).then(function (fresh) {
          addProofs(fresh, mintOf(w), w);
          onchainListMint(mintOf(w));
          var got = sumProofs(fresh);
          /* One address can be paid many times, so the entry is keyed by what
           * the mint had issued before this claim. The screen announcing it
           * needs the same key, and building its own from the amount just
           * taken matched nothing after a second payment to the same address. */
          var hash = 'onchain-' + quoteId + '-' + seen.issued;
          // with its pieces' Ys (T7), and the address's own row let go in the same write: this payment has its row (M3)
          logTx({
            dir: 'in', sats: got, feeSats: 0, settled: true, state: 'success',
            hash: hash, to: 'on chain',
            network: 'ON-CHAIN', mint: mintOf(w),
            ys: rowYs(fresh),
          }, undefined, invoiceRowHash(quoteId));
          FoxyWallet.tag(hash, { to: 'on chain' });
          record.issued = open ? (Number(record.issued) || 0) + got : seen.issued + got;
          saveOnchainIssued(quoteId, record.issued);
          console.log('[foxy] on chain:', got, 'sats claimed');
          return { sats: got, hash: hash };
        });
        });
      });
    },

    /* The addresses at this mint: every one on file. An address has no expiry and can be paid again, so none stops
     * being asked about. How often each is asked is `onchainDue`'s question. */
    onchainWatching: function () {
      var at = String(mintUrl || '').replace(/\/+$/, '');
      return load(K.onchain, []).filter(function (r) {
        return !!r && r.mint === at;
      });
    },

    /* Of those, the ones worth asking about on this pass.
     *
     * An address is asked about for as long as it is on file, and the loop
     * asked the mint about every one of them every two minutes, on its own Tor
     * circuit. An address made in testing was still being asked about nearly
     * five hours later, 130 times over, alongside a second address and two
     * invoices. That is the phone's whole connection spent on asking, for money
     * that, if it were coming, almost always arrives in the first few minutes.
     *
     * So the cadence follows the address's age rather than being flat
     * (`onchainEvery`). It never stops: the earlier bug was a watch that
     * stopped, and a deposit was lost to it. It only slows, and anything paid in
     * the meantime is still claimed the next time round. */
    onchainDue: function () {
      return FoxyWallet.onchainDuePass().here;
    },

    /* Addresses made at another mint than the one the phone is on (on a visit), asked about from here
     * (`onchainClaimAway`) as payouts made away are (`onchainSendingAway`). */
    onchainWatchingAway: function () {
      var at = String(mintUrl || '').replace(/\/+$/, '');
      return load(K.onchain, []).filter(function (r) {
        return !!(r && r.mint) && String(r.mint).replace(/\/+$/, '') !== at;
      });
    },

    // Of those, the ones due on this pass (`onchainDue`).
    onchainDueAway: function () {
      return FoxyWallet.onchainDuePass().away;
    },

    /* One pass's questions, here and away together: { here, away }, ONCHAIN_ASK_MAX at most between them, the longest
     * overdue first. An address never asked about is the most overdue of all, so a new one is asked at once. One left
     * out of this pass has waited longer by the next, so every address due is asked within a few passes. */
    onchainDuePass: function () {
      var now = Date.now();
      var at = String(mintUrl || '').replace(/\/+$/, '');
      var due = FoxyWallet._onchainDueOf(load(K.onchain, []).filter(function (r) { return !!(r && r.mint && r.quote); }), now);
      var here = [], away = [];
      due.forEach(function (r) { (String(r.mint).replace(/\/+$/, '') === at ? here : away).push(r); });
      return { here: here, away: away };
    },

    _onchainDueOf: function (list, when) {
      var now = when || Date.now();
      /* (Build 34) A deposit SOMETHING NEW's look saw paid and not yet taken (`seenPaid`, 08s-something-new.js) is due at once
       * and first, whatever its pacing says: the look marked it asked. */
      var over = function (r) {
        if (Number(r.seenPaid) > (Number(r.issued) || 0)) return Number.MAX_SAFE_INTEGER;
        return (now - (Number(r.checked) || 0)) - onchainEvery(r, now);
      };
      return list.filter(function (r) { return over(r) >= 0; })
        .sort(function (a, b) { return over(b) - over(a); })
        .slice(0, ONCHAIN_ASK_MAX);
    },

    /* Remembers that this pass asked, so the pacing above has something to
     * measure from. */
    onchainAsked: function (quotes) {
      var mark = {};
      (quotes || []).forEach(function (q) { mark[q] = true; });
      if (!Object.keys(mark).length) return;
      var now = Date.now();
      save(K.onchain, load(K.onchain, []).map(function (r) {
        return r && mark[r.quote] ? Object.assign({}, r, { checked: now }) : r;
      }));
    },

    /* A quote for paying an address: what it costs, and the fees the mint
     * offers — each one a reserve and a rough wait in blocks. Nothing is spent
     * by asking, and the mint refuses an address it cannot pay, so this is also
     * where a mistyped address is caught. */
    /* `opts.atMint`: asked only of that mint (SEND ALL's leg, outside audit #2 NEW-H6); the phone elsewhere, refused with
     * nothing asked (`notAtMint`). */
    onchainQuote: function (address, sats, opts) {
      if (opts && opts.atMint) { var away = notAtMint(opts.atMint); if (away) return Promise.reject(away); }
      assertRoute();
      var w;
      try { w = need(); } catch (e) { return Promise.reject(e); }
      var to = String(address || '').trim();
      var want = Math.round(Number(sats) || 0);
      if (!to) return Promise.reject(new Error('No address to pay.'));
      if (!(want > 0)) return Promise.reject(new Error('Ask for an amount above zero.'));
      var host = '';
      try { host = hostOf(mintOf(w)); } catch (eH) { host = ''; }
      return withTimeout(w.createMeltQuoteOnchain(to, want), 30000, 'the mint’s fee quote')
        .then(function (q) {
        /* The mint melts the quote it made, not what was typed: a quote for another address or another amount is
         * refused here, before the confirmation shows it and before anything is split or sent. */
        if (!sameAddress(q && q.request, to)) {
          console.warn('[foxy] on chain: asked ' + (host || 'the mint') + ' to pay ' + shortAddress(to) + ' and its quote pays ' + shortAddress(q && q.request));
          throw new Error((host || fallbackWord('The mint')) + ' sent a quote for a different address. Nothing was paid.');
        }
        var said = satsOf(q.amount);
        if (said !== want) {
          console.warn('[foxy] on chain: asked ' + (host || 'the mint') + ' for a quote for ' + want + ' and its quote is for ' + said);
          throw new Error((host || fallbackWord('The mint')) + ' quoted ' + said.toLocaleString() + ' sats, not the '
            + want.toLocaleString() + ' asked for. Nothing was paid.');
        }
        var options = (q.fee_options || []).map(function (o) {
          return {
            index: Number(o.fee_index),
            fee: satsOf(o.fee_reserve),
            blocks: Number(o.estimated_blocks) || 0,
          };
        }).sort(function (a, b) { return a.blocks - b.blocks || a.fee - b.fee; });
        if (!options.length) throw new Error('The mint offered no fee for that payment.');
        // one fee to a number: the number is all the melt names, so two fees under one are two prices for one choice
        if (feeIndexTwice(options)) throw new Error((host || fallbackWord('The mint')) + ' listed two fee choices under the same number. Nothing was paid.');
        return {
          quote: q, id: q.quote, address: bitcoinAddress(to) || to,
          sats: want,
          // the mint it was quoted at: paid there and nowhere else (`onchainPay`, ONC-C1)
          mint: mintOf(w),
          options: options,
          expiry: Number(q.expiry) || null,
        };
      });
    },

    /* Can this phone cover a payout, the mint's fees included, before anything
     * is made? `sats` is the amount the quote is for and `fee` the reserve of
     * the fee option picked: the confirmation asks once the quote is in, and
     * does not offer SEND to a payout that is short.
     *
     * A payout is split and melted the way a Lightning payment is, so it is
     * the same sum (`payNeed`, which is `meltNeed`: the amount, the reserve,
     * this mint's fee for the split and its fee again on the pieces the melt
     * spends), and `onchainPay` refuses on it in the same words
     * (`notEnoughWords`). Answers { ok, need, have, fee, why } with `why`
     * empty when it fits, and null when there is no wallet or nothing to pay.
     * Local, and at once. */
    onchainNeed: function (sats, fee) {
      return FoxyWallet.payNeed(sats, fee);
    },

    /* Pay it with one of the quote's fee options.
     *
     * The mint takes the ecash and answers PENDING: it has the transaction to
     * broadcast, not a confirmation. So this resolves once the ecash is gone
     * and the payment is followed afterwards (onchainSent).
     *
     * `opts.held`: paid from a card's pieces held for it (SEND on the card's own screen, 08a-flashcard.js `cardOutHold`), as
     * a Lightning payment from a card is (`pay`). The card was charged for this quote's amount and reserve, so those pieces
     * are what is melted, every one, with no split of the pile and nothing of the pile's added; they move from their hold
     * to this payment's record before the melt, never in neither. The card is owed whatever comes back: the reserve the
     * transaction did not use (the melt's change) and, if the mint does not take the payment, all of it. Both go back into
     * a hold for the card here (`cardOutReturn`), outside this function's lock, and the caller makes them the card's
     * (`cardOutBack`), as for any card payment that is not made; the connect's sweep does it if Foxy is closed first. */
    onchainPay: function (plan, feeIndex, onStage, opts) {
      var stage = typeof onStage === 'function' ? onStage : function () {};
      /* A refusal is a rejection, never a throw: a caller that has already taken a card's pieces for this payment gives
       * them back from its rejection handler, and a throw went past it with the pieces still held. */
      try { assertRoute(); } catch (eR) { return Promise.reject(eR); }
      var w;
      try { w = onCircuit(need(), 'melt:' + (plan && plan.id)); } catch (e) { return Promise.reject(e); }
      if (!plan || !plan.quote) return Promise.reject(new Error('No quote to pay.'));
      var pick = null;
      for (var i = 0; i < plan.options.length; i++) if (plan.options[i].index === feeIndex) pick = plan.options[i];
      if (!pick) return Promise.reject(new Error('That fee is not one this quote offers.'));
      if (feeIndexTwice(plan.options)) return Promise.reject(new Error('The mint listed two fee choices under the same number. Nothing was paid.'));
      /* A quote already on file is never paid again: the record below is written per quote, and a second payment wrote over
       * the first one's, so its proofs were held nowhere, and once the first confirmed the second split's sats sat in no pile
       * and no record (ONC-L5). Refused before anything is split, the card's pieces still in their hold. */
      var onFile = load(K.onchainOut, []).some(function (r) { return !!r && r.quote === plan.id; });
      if (onFile) {
        var twice = /** @type {any} */ (new Error('This payment is already with the mint. Nothing more was paid.'));
        twice.unsent = true;
        if (opts && typeof opts.held === 'string') twice.held = opts.held;
        return Promise.reject(twice);
      }
      // room for what it writes, or nothing is sent (`roomFor`)
      try { roomFor('melt'); } catch (eRoom) { if (opts && opts.held) eRoom.held = opts.held; return Promise.reject(eRoom); }

      var at = mintOf(w);
      /* A quote is paid at the mint that made it. One asked before a PAY FROM visit switched mints and paid at the other was
       * refused there as an unknown quote, its record then asked about forever (ONC-C1). */
      if (plan.mint && canonicalMint(plan.mint) !== canonicalMint(at)) {
        var elsewhere = /** @type {any} */ (new Error('This fee was quoted by another mint. Nothing was paid.'));
        elsewhere.unsent = true;
        // (outside audit #3 IOS-M3) said as another mint's, as `pay` and a move say it (SEND ALL's 'elsewhere')
        elsewhere.elsewhere = true;
        if (opts && typeof opts.held === 'string') elsewhere.held = opts.held;
        return Promise.reject(elsewhere);
      }
      var owed = plan.sats + pick.fee;
      var heldId = (opts && typeof opts.held === 'string') ? opts.held : '';
      var hold = heldId ? load(K.held, {})[heldId] : null;
      // (with its unit, as `pay` gives it: a hold made again from these pieces is of their unit, `cardOutReturn`)
      var cardHold = hold ? { card: hold.card || '', forHash: hold.forHash || '', token: hold.token || '', unit: recordUnit(hold) } : null;
      // refused before anything moves: the card's pieces stay in their hold, for the card
      var unsent = function (message) {
        var e = /** @type {any} */ (new Error(message));
        e.unsent = true;
        if (heldId) e.held = heldId;
        return e;
      };
      if (heldId) {
        if (!hold || hold.kind !== 'card out' || !(hold.proofs || []).length) return Promise.reject(unsent('The card’s pieces for this payment are not here any more. Nothing was paid.'));
        /* A payment on chain is a melt in sats, and a card's pieces pay in their own unit and no other: a dollar card's are
         * never melted against a figure in sats (the screens refuse it first, 26f-flashcard.js `fcOutAddress`). */
        if (recordUnit(hold) !== 'sat') return Promise.reject(unsent('This card’s money is in dollars, so it pays Lightning invoices. Nothing was paid.'));
        if (canonicalMint(hold.mint) !== canonicalMint(at)) return Promise.reject(unsent('The card’s pieces are at another mint than this payment. Nothing was paid.'));
        var heldWorth = sumProofs(hold.proofs) - feeForInputs(w, hold.proofs.length);
        if (heldWorth < owed) return Promise.reject(unsent('The fee went up while the card was read, so the card’s ' + sumProofs(hold.proofs) + ' sats do not cover it. Nothing was paid.'));
      }
      var have = heldId ? hold.proofs.slice() : proofs(at);
      /* The one sum (`meltNeed`), as for a Lightning payment: the amount, the
       * reserve, this mint's fee for the split and its fee again on the
       * pieces the melt spends. The confirmation asks the same before it
       * offers SEND (`onchainNeed`), and this says it in the same words
       * (`notEnoughWords`). */
      var mn = heldId ? { ok: true } : meltNeed(w, have, owed);
      /* (outside audit #3 IOS-M3) Refused before anything is split or melted: nothing has left (`unsent`, `short`), so SEND
       * ALL counts the leg failed, not WAITING with a figure sent that never went, as for a Lightning payment (`pay`). */
      if (!mn.ok) { var shortOf = unsent(notEnoughWords(mn)); shortOf.short = true; return Promise.reject(shortOf); }
      /* The most this payment may take (`opts.most`, SEND ALL's ticked figure for the pile): over it, refused before anything
       * moves, so money that arrived after the plan is never spent as the fee (outside audit #2 NEW-H6, as `pay`). */
      var most = opts && Number(opts.most) > 0 ? Math.floor(Number(opts.most)) : 0;
      if (most > 0 && !heldId && mn.need > most) {
        var over = unsent(notEnoughWords({ need: mn.need, have: most }));
        over.short = true;
        over.overMost = true;
        return Promise.reject(over);
      }
      stage('quote');
      // (a card's held pieces were never in the pile: nothing is split, and the pile is not touched)
      var splitGuard = heldId ? { done: function () {} } : swapGuard(w, 'split', { inputs: have });
      var splitting = heldId ? Promise.resolve({ send: have, keep: null }) : splitGuard.run('on-chain split', function () {
        return w.send(owed, have, { includeFees: true });
      }).catch(function (e) {
        return retryWithoutSpent(w, e);
      });
      return splitting.then(function (split) {
        if (!heldId) setProofs(split.keep || [], at, w);
        var spending = split.send || [];
        var splitFee = heldId ? 0 : Math.max(0, sumProofs(have) - sumProofs(split.keep || []) - sumProofs(spending));

        /* Written before the melt, with the proofs in it.
         *
         * These proofs have just left the pile. If the app dies between here
         * and the mint's answer they exist nowhere else, so the record is what
         * gets them back (onchainFollow returns them when the mint says the
         * payment never happened). The Lightning path holds them in K.melting
         * for sweepMelts; an on-chain quote must not go there, because that
         * sweep asks the bolt11 endpoint about every hold it finds. */
        /* A record of this quote written while the split was out is never written over: it may be the only copy of another
         * payment's proofs (ONC-L5). The split's pieces go back into the pile, as for a record that cannot be written below,
         * and nothing is sent; a card's pieces are still in their hold. */
        var already = load(K.onchainOut, []).some(function (r) { return !!r && r.quote === plan.id; });
        if (already) {
          if (!heldId) {
            try { addProofs(spending, at, w); splitGuard.done(); chargeUnsentFee(at, splitFee); }
            catch (eBack) { console.error('[foxy] on chain: the split’s pieces could not go back into the pile either; its record is kept for the next connect'); }
          }
          return Promise.reject(unsent('This payment is already with the mint. Nothing more was paid.'));
        }
        var sending = load(K.onchainOut, []).slice();
        sending.unshift(Object.assign({
          quote: plan.id, address: plan.address, sats: plan.sats,
          feeSats: 0, splitFee: splitFee, proofs: spending,
          at: Date.now(), mint: at, state: 'SENDING',
        // a card's payment: whose pieces these are, so that whatever comes back goes back to that card and not into the pile
        }, heldId ? { cardOut: heldId, card: (cardHold && cardHold.card) || '', cardHold: cardHold } : {}));
        /* The cap keeps the list small, but a record holding proofs is the
         * only copy of them: trimming by age alone pushed the oldest payout —
         * proofs and all — off the end once thirty settled ones had piled up
         * in front of it, and those sats were then in no pile, no hold and no
         * spoken-for list. Records still holding something stay, whatever
         * their age; the settled ones are what gets trimmed. */
        var holding = sending.filter(function (r) { return ((r && r.proofs) || []).length; });
        var settled = sending.filter(function (r) { return !((r && r.proofs) || []).length; });
        /* Not written, and the payment is not sent. The split was made, and its
         * pieces are only here: they go back into the pile before its record is
         * let go, as a Lightning payment's do (16-sending.js). A pile that will
         * not take them either keeps the split's record for recoverSwaps. */
        // (after the split, which cannot be undone: the store's reserve answers a refusal, `mustSave`)
        try { mustSave(K.onchainOut, holding.concat(settled.slice(0, Math.max(0, 30 - holding.length))), true, true); }
        catch (eOut) {
          if (!heldId) {
            try { addProofs(spending, at, w); splitGuard.done(); chargeUnsentFee(at, splitFee); }
            catch (eBack) { console.error('[foxy] on chain: the split\u2019s pieces could not go back into the pile either; its record is kept for the next connect'); }
          }
          return Promise.reject(eOut);
        }
        /* The card's pieces are this payment's now: out of their hold, once the record has them (never in neither). A hold that
         * cannot be let go is a payment that is not sent: the record goes, and the pieces stay where they were. */
        if (heldId) {
          var heldAll = load(K.held, {});
          delete heldAll[heldId];
          try { mustSave(K.held, heldAll); } catch (eH) {
            onchainForgetOut(plan.id);
            return Promise.reject(unsent('Foxy could not write to this phone\u2019s storage (it may be full), so the payment was not sent. Nothing was paid.'));
          }
        }
        /* The split's record has done its job: the proofs it was insurance for
         * are on the payout record above, which is now the thing that holds
         * them. Left open, it sat in K.swaps until the next recoverSwaps —
         * costing a restoreRanges round trip on every connect and resume,
         * refusing a seed replacement while `settling()` could see it, and
         * able to evict a genuine record from that list's last fifty. Its
         * Lightning twin has always called this (16-sending.js). */
        splitGuard.done();

        /* History, before the melt and for the same reason as the record.
         *
         * Written in the melt's error handler, this entry only existed once an
         * answer or a rejection came back — and the window it is for is the one
         * where neither ever does. An app killed there left the balance lower
         * with nothing on the history screen, and the follow that settles the
         * payment later had no entry to settle (tests/onchain-faults.js). What
         * the mint says is filled in below, on the one entry rather than a
         * second under the same hash. */
        var entry = 'onchain-' + plan.id;
        logTx({
          dir: 'out', sats: plan.sats, feeSats: splitFee, settled: false, state: 'pending',
          hash: entry, to: shortAddress(plan.address), network: 'ON-CHAIN', mint: at,
          // paid with a card's pieces (SEND from the card's screen): said so on the entry, with the card, as a Lightning one is
          memo: heldId ? 'paid from card' : undefined,
          fromCard: heldId ? ((cardHold && cardHold.card) || undefined) : undefined,
        });
        /* History names the counterparty from the tags, not the entry — and it
         * keeps the whole address beside the short one.
         *
         * `to` stays elided because several screens show it as a line of text
         * that has room for seventeen characters and not for forty-two: the
         * paid confirmation (paidTo), the announcement, the list tile. The
         * detail screen is the one place with somewhere to put an address, and
         * an address a person cannot read in full is no use for checking a
         * payment against a block explorer. So the full one
         * is its own field, and nothing that reads `to` sees any change. */
        FoxyWallet.tag(entry, { to: shortAddress(plan.address), address: plan.address });
        console.log('[foxy] on chain: holding', sumProofs(spending), 'sats against melt', plan.id);

        stage('paying');
        /* The counters of the melt's change outputs, on the record as cashu-ts reserves them, as a Lightning melt's are on
         * its hold (`noteMeltOutputs`). A mint that signs the change only once the transaction confirms, or an answer that
         * never came, leaves the change to be restored from these when the follow reads PAID (`onchainFollow`). */
        var meltOutputs = [];
        var stopWatching = watchReserved(w, function (r) {
          meltOutputs.push(r);
          // before the melt: not written, not sent (`refuseOn`)
          try { noteOnchainOut(plan.id, { outputs: meltOutputs.slice() }, true); } catch (eW) { refuseOn(w, eW); }
        });
        var meltCall;
        // it leaves: from here what follows is what the store's reserve is for (`storeStep`)
        storeStep('melt');
        try { meltCall = Promise.resolve(w.meltProofsOnchain(plan.quote, spending, feeIndex)); }
        catch (eM) { meltCall = Promise.reject(eM); }
        meltCall.then(stopWatching, stopWatching);
        return meltCall.then(function (out) {
          /* The mint's change is read the way every other answer is: as
           * something that may be any shape at all. `(out.change || [])` let a
           * string through `change.length` and into the pile, and threw inside
           * sumProofs — in the success handler, where the sibling failure
           * handler could not see it, so a payment the mint had taken ended as
           * a TypeError on screen with the record still saying SENDING. */
          var change = usableProofs(out && out.change);
          /* The fee is measured from the proofs that actually went, not from
           * the quote's figure. With `includeFees` the split hands the melt
           * enough to cover the mint's own input fee as well as the amount and
           * the reserve, so `owed` is short by exactly that — the balance fell
           * by one sat more than the payment said it cost (testnut, live
           * on-chain run). */
          /* A card's: the reserve the transaction did not use is the card's, and goes into a hold of its own for it (the
           * caller owes it to the card, `cardOutBack`), never into this phone's pile. */
          var changeId = heldId ? heldId + '-change' : '';
          if (change.length) {
            if (heldId) cardOutReturn(changeId, change, at, Object.assign({}, cardHold || {}, { change: true, payment: entry }));
            else addProofs(change, at, w);
          }
          // a fee that cannot be counted is not a fee: never NaN into history
          var counted = sumProofs(spending) - plan.sats - sumProofs(change);
          var paidFee = (isFinite(counted) ? Math.max(0, counted) : 0) + splitFee;
          var raw = out && (out.state || (out.quote && out.quote.state));
          /* No state means unknown, not paid: the payment is left standing and
           * onchainFollow asks the mint what became of it. */
          var state = raw ? String(raw).toUpperCase() : 'UNKNOWN';
          var gone = state === 'UNPAID' || state === 'FAILED';
          if (gone) {
            // the mint refused it: the ecash is still good, so it goes back (a card's, to its hold for the card)
            if (heldId) cardOutReturn(heldId, spending, at, cardHold || {});
            else addProofs(spending, at, w);
            onchainForgetOut(plan.id);
          } else {
            /* Only PAID is the end of it. PENDING means the mint holds the
             * ecash and the transaction has not confirmed, and UNKNOWN means
             * it never said what it did — and from either the quote can still
             * come back UNPAID or FAILED, at which point onchainFollow's only
             * way to give the money back is the proofs written here. Clearing
             * them on anything but PAID left nothing to return, so a payout
             * the mint dropped was gone for good. onchainFollow has always
             * cleared them on PAID alone; this now agrees with it. */
            /* Change that came with the answer is in hand: the counters it was made at have nothing more to give, and a
             * follow that restored them as well would find it again. */
            noteOnchainOut(plan.id, Object.assign(state === 'PAID'
              ? { state: state, feeSats: paidFee, proofs: [] }
              : { state: state, feeSats: paidFee }, change.length ? { outputs: [] } : {}));
          }
          // on chain it is not done until the mint says the transaction confirmed
          amendTx(entry, {
            feeSats: paidFee,
            settled: state === 'PAID',
            state: gone ? 'failed' : state === 'PAID' ? 'success' : 'pending',
          });
          if (heldId) cardOutDone(heldId);
          if (gone) {
            if (heldId) {
              var back = /** @type {any} */ (new Error('The mint did not take that payment. Nothing was paid.'));
              back.definite = true;
              back.held = heldId;
              throw back;
            }
            throw new Error('The mint did not take that payment. Your ecash is still here.');
          }
          console.log('[foxy] on chain: handed over', plan.sats, 'sats, fee', paidFee, '\u2014', state);
          return Object.assign({ sats: plan.sats, feeSats: paidFee, state: state, quote: plan.id,
            /* The transaction the mint broadcast (`txid:vout`): cashu-ts 4.13 answers a melt as { quote, change, outputData },
             * the outpoint on the quote, and `out.outpoint` was always empty. A payout the mint answered PAID at once is
             * followed by nobody after this (`onchainSending` leaves PAID out), so its transaction id and its QUICK CODE came
             * from nowhere (review B6). */
            outpoint: (out && typeof out.outpoint === 'string' && out.outpoint)
              || (out && out.quote && typeof out.quote.outpoint === 'string' && out.quote.outpoint) || '' },
            // what of a card's payment came back, held for the card: the caller owes it to the card (`cardOutBack`)
            heldId ? { card: (cardHold && cardHold.card) || '', cardChange: change.length ? { id: changeId, sats: sumProofs(change) } : null } : {});
        }, function (e) {
          /* The mint may still have taken it: a timeout is not a refusal. The
           * proofs stay in the record and onchainFollow decides, so nothing is
           * spent twice and nothing is silently lost. */
          console.warn('[foxy] on chain: the melt did not answer cleanly \u2014', (e && e.message) || e);
          /* Never sent (its record could not be written, `onLabel`): nothing of it is at the mint, so
           * the pieces go back now rather than wait for a follow to hear UNPAID. */
          if (e && e.unsent) {
            try {
              if (heldId) cardOutReturn(heldId, spending, at, cardHold || {});
              else addProofs(spending, at, w);
              onchainForgetOut(plan.id);
              amendTx(entry, { settled: false, state: 'failed' });
              if (!heldId) chargeUnsentFee(at, splitFee);
            } catch (eBack) { noteOnchainOut(plan.id, { state: 'UNKNOWN' }); }
            if (heldId) cardOutDone(heldId);
            throw e;
          }
          noteOnchainOut(plan.id, { state: 'UNKNOWN' });
          /* The mint refused it (an expired quote, a 4xx): asked about the proofs at once (NUT-07), and back if it never spent
           * them, rather than two minutes on, or never for a quote it then forgets (ONC-C2). */
          if (mintRefused(e)) {
            return FoxyWallet._onchainUnspentBack(w, plan.id).then(function (back) {
              if (back && heldId) { e.held = heldId; e.definite = true; }
              if (heldId) cardOutDone(heldId);
              throw e;
            });
          }
          if (heldId) cardOutDone(heldId);
          // the entry is already on the history screen, pending, from before the melt
          throw e;
        });
      });
    },

    /* Payments on their way out, and where they have got to. Asking the mint
     * moves them on: PENDING means broadcast is its business, PAID means the
     * transaction confirmed. */
    onchainSending: function () {
      var at = String(mintUrl || '').replace(/\/+$/, '');
      return load(K.onchainOut, []).filter(function (r) {
        return r.mint === at && r.state !== 'PAID';
      });
    },

    /* Whether a payout of this quote is still on file and not yet PAID: the mint may hold it (an answer that was lost, a
     * melt the mint is still working on), so the screen says it is pending rather than offering to pay it again
     * (build/app/26b-onchain.js `ocPay`, ONC-X1). */
    onchainOpen: function (quoteId) {
      if (!quoteId) return false;
      return load(K.onchainOut, []).some(function (r) { return !!r && r.quote === quoteId && r.state !== 'PAID'; });
    },

    /* The same, for payouts made on a visit to another mint (PAY FROM, build/app/26l-pay-from.js): the phone comes home
     * once the payout has gone, and a payout followed only while the phone is at its mint was followed by nobody after
     * that: its change, and its ecash when the mint never took it, waited for a visit nobody had reason to make. */
    onchainSendingAway: function () {
      var at = String(mintUrl || '').replace(/\/+$/, '');
      return load(K.onchainOut, []).filter(function (r) {
        return !!r.mint && String(r.mint).replace(/\/+$/, '') !== at && r.state !== 'PAID';
      });
    },

    /* A payout the mint cannot settle: it has forgotten the quote (a 404), it answers a state outside the four, it says
     * PENDING long after the melt with no transaction, or it refused the melt. Left alone, the whole payout and its reserve
     * sat on the record for good, asked about every two minutes (ONC-C2). The mint is asked about the proofs themselves
     * (NUT-07): only when every one is UNSPENT do they go back (a card's into a hold for the card), the history line is
     * marked failed and the record goes. Anything PENDING or SPENT, or no answer, leaves the record as it is, for the next
     * follow. Resolves the follow's answer for a payout given back ({ state: 'FAILED', ... }), or null.
     * `when`: the age a card's hold is given (`cardOutReturn`); the follow gives 0, so the sweep owes it to the card. */
    _onchainUnspentBack: function (w, quoteId, when) {
      var at = mintOf(w);
      var hit = /** @type {any} */ (null);
      load(K.onchainOut, []).forEach(function (r) { if (r && r.quote === quoteId) hit = r; });
      var held = (hit && hit.proofs) || [];
      if (!held.length) return Promise.resolve(null);
      var where = hit.mint || at;
      var mine = {};
      proofs(where).forEach(function (p) { if (p && p.secret) mine[p.secret] = true; });
      var candidates = held.filter(function (p) { return p && p.secret && !mine[p.secret]; });
      if (!candidates.length || candidates.length !== held.length) return Promise.resolve(null);
      return statesOf(w, candidates).then(function (states) {
        if (!allUnspent(states)) {
          console.log('[foxy] on chain: the mint says the payout’s proofs are ' + states.join(', ').toLowerCase() + ' — still held');
          return null;
        }
        if (hit.cardOut) cardOutReturn(hit.cardOut, candidates, where, hit.cardHold || {}, when);
        else addProofs(candidates, where, w);
        console.log('[foxy] on chain: the mint never spent the payout’s proofs —', sumProofs(candidates), 'sats back' + (hit.cardOut ? ', for the card' : ''));
        var log = load(K.log, []);
        log.forEach(function (e) {
          if (e.hash === 'onchain-' + quoteId) { e.state = 'failed'; e.settled = true; }
        });
        save(K.log, log);
        onchainForgetOut(quoteId);
        return { state: 'FAILED', outpoint: '', sats: hit.sats || 0, card: hit.card || '', held: hit.cardOut ? sumProofs(candidates) : 0 };
      }, function (e) {
        console.warn('[foxy] on chain: could not ask the mint about the payout’s proofs —', (e && e.message) || e);
        return null;
      });
    },

    /* Asked of the mint the payout was made at: the connected one's wallet on a circuit of its own, or for a payout at
     * another mint (`onchainSendingAway`) a wallet made for that mint on this phone's seed, as the sweep of melts held
     * elsewhere makes one (`awayWallet`), which connects the phone nowhere. */
    onchainFollow: function (quoteId) {
      assertRoute();
      var rec = /** @type {any} */ (null);
      load(K.onchainOut, []).forEach(function (r) { if (r.quote === quoteId) rec = r; });
      // a payout whose change was flagged as not collected waits its turn (`changeNextAt`): no mint is asked before it
      if (rec && !onchainFollowDue(rec)) {
        return Promise.resolve({ state: 'PENDING', outpoint: '', sats: rec.sats || 0, card: rec.card || '', waiting: true });
      }
      var here = String(mintUrl || '').replace(/\/+$/, '');
      var away = rec && rec.mint && String(rec.mint).replace(/\/+$/, '') !== here ? String(rec.mint).replace(/\/+$/, '') : '';
      if (away) return awayWallet(away).then(function (ow) { return FoxyWallet._onchainFollowWith(ow, quoteId); });
      var w;
      try { w = onCircuit(need(), 'melt:' + quoteId); } catch (e) { return Promise.reject(e); }
      return FoxyWallet._onchainFollowWith(w, quoteId);
    },

    _onchainFollowWith: function (w, quoteId) {
      var at = mintOf(w);
      /* A quote the mint has forgotten (a 404, "quote not found") never answers again: once the melt is past the wait it
       * could still land in, the proofs are asked about and go back if the mint never spent them (ONC-C2). */
      var forgotten = function (e) {
        var status = Number(e && (e.status || (e.response && e.response.status))) || 0;
        var text = String((e && e.message) || e || '');
        if (status === 404 || /\b404\b/.test(text)) return true;
        return /quote\b.{0,24}\b(not found|does not exist|unknown)|unknown quote|no such quote/i.test(text);
      };
      return w.checkMeltQuoteOnchain(String(quoteId)).then(function (q) {
        var state = String(q.state || '').toUpperCase();
        var hit = /** @type {any} */ (null);
        load(K.onchainOut, []).forEach(function (r) { if (r.quote === quoteId) hit = r; });
        if (!hit) return { state: state, outpoint: q.outpoint || '', sats: 0 };

        /* The mint never took it. The proofs written down before the melt are
         * still good, so they go back to the pile rather than sitting in a
         * record forever — this is the only way back for a payment whose melt
         * was interrupted (a killed app, a dropped connection).
         *
         * Two guards, both learned on the Lightning side as W4:
         *
         *  - UNPAID is not a verdict until the record is two minutes old. A
         *    melt whose answer never arrived may still be on its way, and the
         *    mint reads UNPAID until it lands. Handed back at once, the ecash
         *    was spendable while the payout could still go through — and if it
         *    did, it was gone twice with no record left to reconcile from.
         *    FAILED is the mint's verdict on a payment it tried, and goes back
         *    at once.
         *  - Whatever the mint says, the proofs are only worth taking back if
         *    they are still unspent: `liveUnheld` asks, and drops anything the
         *    mint has already taken. */
        /* No stamp means no age, and an unknown age holds: the wait below is a
         * safety margin, so the direction to fail in is keeping the ecash. */
        var age = hit.at ? Date.now() - Number(hit.at) : 0;
        if (state === 'UNPAID' && age <= 120000) {
          console.log('[foxy] on chain: the mint reads UNPAID but the melt is only',
                      Math.round(age / 1000) + 's old \u2014 still held');
          noteOnchainOut(quoteId, { state: state });
          return { state: 'PENDING', outpoint: '', sats: hit.sats || 0 };
        }
        if (state === 'UNPAID' || state === 'FAILED') {
          var held = hit.proofs || [];
          /* Against the pile and the mint — not `liveUnheld`.
           *
           * `liveUnheld` drops whatever `everyHeldProof()` names, and since
           * these records became spoken for (so a seed scan would not count
           * them twice) this record is one of the places it looks. Every proof
           * was therefore its own reason to be dropped: nothing came back, the
           * mint was never asked, and `onchainForgetOut` then deleted the only
           * copy — a refund that destroyed exactly what it exists to return
           * (caught by tests/onchain-faults.js). */
          var mine = {};
          proofs(hit.mint || at).forEach(function (p) { if (p && p.secret) mine[p.secret] = true; });
          var candidates = held.filter(function (p) { return p && p.secret && !mine[p.secret]; });
          return (candidates.length ? statesOf(w, candidates) : Promise.resolve([])).then(function (states) {
            var live = candidates.filter(function (p, k) { return states[k] === 'UNSPENT'; });
            if (live.length) {
              // the pile first, the record after it: a write that fails leaves the way back (W6)
              /* A card's payment: they are the card's, and go back into a hold for it, aged so the next sweep for ones left
               * behind owes them to the card at once (`cardOutsLeft`, which the caller runs outside this lock), never into this
               * phone's pile. */
              if (hit.cardOut) cardOutReturn(hit.cardOut, live, hit.mint || at, hit.cardHold || {}, 0);
              else addProofs(live, hit.mint || at, w);
              console.log('[foxy] on chain: the mint did not take it —', sumProofs(live), 'sats back' + (hit.cardOut ? ', for the card' : ''));
            }
            if (held.length && live.length < held.length) {
              console.warn('[foxy] on chain:', held.length - live.length,
                           'of the payout\u2019s proofs are spent or already in the pile — not put back');
            }
            var log = load(K.log, []);
            log.forEach(function (e) {
              if (e.hash === 'onchain-' + quoteId) { e.state = 'failed'; e.settled = true; }
            });
            save(K.log, log);
            onchainForgetOut(quoteId);
            return { state: state, outpoint: '', sats: hit.sats || 0, card: hit.card || '', held: hit.cardOut ? sumProofs(live) : 0 };
          });
        }

        /* A payout the mint cannot settle (ONC-C2): a state outside the four (EXPIRED, UNKNOWN), or PENDING past the wait
         * with no transaction named. The proofs are asked about (NUT-07), and go back only if every one is UNSPENT; else it is
         * held as before. A PENDING with an outpoint has been broadcast: nothing to ask. */
        var standard = state === 'UNPAID' || state === 'PENDING' || state === 'PAID' || state === 'FAILED';
        var stuck = !!state && age > 120000 && (!standard || (state === 'PENDING' && !q.outpoint));
        if (stuck) {
          return FoxyWallet._onchainUnspentBack(w, quoteId, 0).then(function (back) {
            if (back) return back;
            noteOnchainOut(quoteId, { state: state });
            return { state: state, outpoint: q.outpoint || '', sats: hit.sats || 0, card: hit.card || '', cardChange: 0, changeBack: 0 };
          });
        }

        /* The change, where it never came with an answer: a mint that signs it only once the transaction confirms, or a
         * melt whose answer was lost. Restored from the counters its outputs were made at (`outputs`, written as cashu-ts
         * reserved them), as a Lightning melt's lost change is (`recoverMeltChange`), and only what the mint calls UNSPENT
         * and nothing here holds. A card's goes into a hold of its own for the card, never this phone's pile, and the
         * caller owes it to the card (`cardOutsLeft`); this phone's goes back to its pile. A restore that fails leaves the
         * record as it is, for the next follow: dropped, the counters were the only note of where it is. */
        var restoring = state === 'PAID' && (hit.outputs || []).length
          ? recoverMeltChange(w, hit.outputs, hit.mint || at).catch(function (e) {
            /* Not only where the answer named change. A mint that signs change without sending it, and a restore that
             * failed on this pass (a 5xx, a dropped circuit), read as "no change": the counters went and the unused
             * reserve was booked as fee (ONC-H1). Only a mint that refused the restore outright has none to give: a coded
             * refusal, a 400 with no code, or a 404 with no code (`restoreRouteMissing`: the mint has no NUT-09 route, and asked for
             * ever it was held on the list for good, review of b30/card-money L1). A 408, 425 or 429 is "not now", and is asked
             * again at the next follow. */
            if (((q && q.change) || []).length) throw e;
            if (mintRefusedOutright(e)) return [];
            if (!restoreRouteMissing(e)) throw e;
            /* (a 404 with no code is final only where the mint's info does not list NUT-09, or a day or more after the first such 404:
             * else it is no answer, and asked again at the next follow; review of b30/card-money-fix, M2) */
            if (mintListsRestore(w) === false) return [];
            var first404 = Number(hit.restore404At) || 0;
            if (first404 > 0 && Date.now() - first404 >= ONCHAIN_RESTORE_404_APART) return [];
            if (!(first404 > 0)) noteOnchainOut(quoteId, { restore404At: Date.now() });
            throw e;
          })
          : Promise.resolve([]);
        return restoring.then(function (change) {
          var back = sumProofs(change || []);
          if (back > 0) {
            if (hit.cardOut) {
              cardOutReturn(hit.cardOut + '-change', change, hit.mint || at,
                            Object.assign({}, hit.cardHold || {}, { change: true, payment: 'onchain-' + quoteId }), 0);
            } else {
              addOwnProofs(change, hit.mint || at, w, 'sat', true);
            }
            console.log('[foxy] on chain: the change of a confirmed payment,', back, 'sats, restored' + (hit.cardOut ? ' for the card' : ''));
          }
          /* What it really cost, when the answer that would have said so was
           * lost. The entry written from the melt's error path knows only the
           * split's fee — the rest is read from the mint's answer, which is the
           * thing that went missing — so a payout that cost 1,022 sats showed as
           * 1,000 and one (live fault run f1). The proofs held are
           * what went to the mint, less any change restored above, and the rest
           * of the difference is the fee.
           *
           * Only when it was lost. A melt that answered wrote what the mint
           * charged onto the record (`feeSats`) and put its change back in the
           * pile, so the proofs held are no longer what the payment cost —
           * correcting from them then charged the reserve twice, and a payout
           * that cost 12 sats settled in history at 24 (the interleavings).
           * A record still carrying no fee is one whose answer
           * never arrived. One that answered with no change counted the whole
           * reserve as fee, and what was restored now comes off it. */
          var lost = (hit.proofs || []).length && !(Number(hit.feeSats) > 0);
          var cost = -1;
          if (state === 'PAID' && (lost || back > 0)) {
            var went = sumProofs(hit.proofs || []);
            cost = lost
              ? Math.max(0, went - (Number(hit.sats) || 0) - back) + (Number(hit.splitFee) || 0)
              : Math.max(0, (Number(hit.feeSats) || 0) - back);
            var entries = load(K.log, []);
            var told = false;
            entries.forEach(function (e) {
              if (e.hash !== 'onchain-' + quoteId) return;
              if (lost ? (Number(e.feeSats) || 0) < cost : (Number(e.feeSats) || 0) !== cost) {
                e.feeSats = cost;
                told = true;
              }
            });
            if (told) {
              save(K.log, entries);
              console.log('[foxy] on chain: the payout really cost', cost, 'sats in fees');
            }
          }
          /* An answer with no state says nothing; writing it over the record's
           * last known state loses the little that was known. */
          noteOnchainOut(quoteId, state === 'PAID' ? Object.assign({ state: state, proofs: [], outputs: [], changeStuck: false, changeNextAt: 0, changeWait: 0 }, cost >= 0 ? { feeSats: cost } : {})
            : state ? { state: state } : {});
          // change that was shown as not collected, and has now been: the line says nothing more about it
          if (state === 'PAID' && hit.changeStuck) {
            var cleared = load(K.log, []);
            cleared.forEach(function (x) { if (x.hash === 'onchain-' + quoteId) delete x.onchainChange; });
            save(K.log, cleared);
          }
          if (state === 'PAID') {
            FoxyWallet.settleTx('onchain-' + quoteId);
            console.log('[foxy] on chain: a payment confirmed');
          }
          return { state: state, outpoint: q.outpoint || '', sats: hit.sats || 0, card: hit.card || '',
                   cardChange: hit.cardOut && back > 0 ? back : 0, changeBack: !hit.cardOut && back > 0 ? back : 0,
                   // said once already (`changeStuck`): the confirmation is not said again
                   wasStuck: !!hit.changeStuck };
        }, function (e) {
          console.warn('[foxy] on chain: a payment confirmed, but its change could not be restored yet \u2014',
                       (e && e.message) || e, '\u2014 asked again at the next follow');
          /* Counted, so a restore that can never work (this wallet's own error, with no status) does not keep the line
           * PENDING for good: past the tries or the wait it settles, marked "change not collected", once. The record keeps
           * its outputs and proofs, and the next follows go on trying. */
          /* Only a failure that is not "not now" counts toward the tries: no route, a lost answer, a 5xx, 408, 425 or 429
           * is an outage, and twenty minutes of one flagged the change as not collected (review of the lows-b fixes, 4).
           * The day's wait counts every failure. Once flagged, the follow is asked less and less often (`changeNextAt`,
           * doubling from four minutes to an hour), never every two minutes for good. */
          var passing = onchainChangeFailPasses(e);
          var tries = (Number(hit.changeTries) || 0) + (passing ? 0 : 1);
          var since = Number(hit.changeSince) > 0 ? Number(hit.changeSince) : Date.now();
          var stuckNow = !hit.changeStuck && (tries >= ONCHAIN_CHANGE_TRIES || Date.now() - since > ONCHAIN_CHANGE_WAIT_MS);
          var stuckAfter = !!hit.changeStuck || stuckNow;
          var wait = stuckAfter ? Math.min(ONCHAIN_CHANGE_BACKOFF_MOST_MS, Math.max(ONCHAIN_CHANGE_BACKOFF_FIRST_MS, (Number(hit.changeWait) || 0) * 2)) : 0;
          noteOnchainOut(quoteId, Object.assign({ changeTries: tries, changeSince: since, changeStuck: stuckAfter },
            stuckAfter ? { changeWait: wait, changeNextAt: Date.now() + wait } : {}));
          if (stuckNow) {
            var marked = load(K.log, []);
            marked.forEach(function (x) { if (x.hash === 'onchain-' + quoteId) x.onchainChange = 'stuck'; });
            save(K.log, marked);
            FoxyWallet.settleTx('onchain-' + quoteId);
            console.warn('[foxy] on chain: the change of a confirmed payment is not collected after', tries, 'tries \u2014 shown as such');
            return { state: 'PAID', outpoint: q.outpoint || '', sats: hit.sats || 0, card: hit.card || '', cardChange: 0, changeBack: 0,
                     changeStuck: true };
          }
          return { state: 'PENDING', outpoint: q.outpoint || '', sats: hit.sats || 0, card: hit.card || '' };
        });
      }, function (e) {
        if (!forgotten(e)) throw e;
        var gone = /** @type {any} */ (null);
        load(K.onchainOut, []).forEach(function (r) { if (r && r.quote === quoteId) gone = r; });
        // (no stamp, no age: held, as above)
        if (!gone || !gone.at || Date.now() - Number(gone.at) <= 120000) throw e;
        return FoxyWallet._onchainUnspentBack(w, quoteId, 0).then(function (back) {
          if (back) return back;
          throw e;
        });
      });
    },

    /* BIP-21, so a payer's wallet fills the amount in for them. */
    bip21: function (address, sats) {
      var to = String(address || '').trim();
      // an address alone, never a URI of someone else's making with fields of its own (ONC-M2)
      if (!to || !bitcoinAddress(to)) return '';
      var n = Math.round(Number(sats) || 0);
      if (!(n > 0)) return 'bitcoin:' + to;
      var btc = (n / 1e8).toFixed(8).replace(/0+$/, '').replace(/\.$/, '');
      return 'bitcoin:' + to + '?amount=' + btc;
    },

    /* A scanned or pasted address, with the amount when the code carries one
     * (BIP-21). Null when it is not an address Foxy can pay. */
    readAddress: function (text) {
      return readBitcoinAddress(FoxyWallet.unwrap(text));
    },

