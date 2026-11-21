    /* ---- seed phrase ----------------------------------------------------
     *
     * Twelve words that recover everything. Written down once, whenever the
     * person gets round to it — the wallet works either way, because the seed
     * exists from the first launch. The words are the phone's: shown and typed
     * on its own screens, never in this page.
     */
    hasSeed: function () {
      return nativeSeedKnown;   // the phone's last seedStatus, or a seed it made or adopted since
    },

    /* False when the phone said it has no passcode: nothing stands before the
     * seed screen, a replace or a delete but an alert, and the app warns. */
    phoneHasPasscode: function () {
      return phonePasscode;
    },

    /* The phone shows the twelve words, and with `verify` its quiz. Resolves
     * { verified }; a quiz passed there marks the wallet backed up here, where
     * that flag has always lived. */
    showSeedNative: function (opts) {
      var verify = !!(opts && opts.verify);
      return nativeJson('seedShow', { verify: verify }, PERSON_MS).then(function (j) {
        var verified = j.verified === true;
        if (verified) {
          FoxyWallet.setBackedUp(true);
          console.log('[foxy] seed phrase verified on the phone');
        }
        // DELETE ALL DATA held on the phone's screen: the page asks before any wipe
        // and whether TAP TO REVEAL was pressed, which is what VERIFY WORDS waits for
        return { verified: verified, deleteAsked: j.delete === true, revealed: j.revealed === true };
      });
    },

    /* RESTORE's twelve words, typed on the phone's own screen. Resolves the
     * candidate the phone holds them under, for scanSeed({ candidate }) and
     * adoptScan(rows, { candidate }), or null when the person cancelled. */
    enterSeedNative: function () {
      return nativeJson('seedEnter', {}, PERSON_MS).then(function (j) {
        if (typeof j.candidate !== 'string' || !j.candidate) throw new Error('the phone’s answer to seedEnter was not understood');
        return j.candidate;
      }, function (e) {
        if (String(e && e.message) === 'cancelled') return null;
        throw e;
      });
    },

    /* The phone forgets words typed into RESTORE that were not adopted, or are
     * no longer needed by a scan. The phone keeps an adopted candidate until
     * this is asked, so it is asked only once every scan still using the
     * candidate has ended: a mint answering after the adopt is still walked
     * with the words (review M6). */
    forgetSeedCandidate: function (candidate) {
      if (!candidate) return Promise.resolve(false);
      var c = String(candidate);
      return candidateFree(c).then(function () {
        delete adoptedCandidates[c];
        delete candidateKeysets[c];
        return nativeJson('seedCandidateForget', { candidate: c });
      }).then(function (j) {
        return j.forgotten === true;
      });
    },

    /* A seed in the keychain and nothing else this app has ever written.
     *
     * Keychain items outlive app deletion, so this is what a reinstall looks
     * like: the seed survived and every file the app wrote is gone. Confirmed
     * on device — hasSeed() returns true on a genuinely fresh install, with a
     * balance of zero because the proofs went with the app.
     *
     * AN UPDATE MUST NEVER LOOK LIKE THIS. Updating through the App Store
     * replaces the binary and leaves the container alone, so mints, proofs,
     * history and counters all survive. Any one of them being present is
     * enough to say this is a running wallet, and the test is deliberately
     * generous in that direction: a single foxy.* key with content means no.
     *
     * Scanning for the prefix rather than naming keys is also deliberate. An
     * earlier version listed six key names and three of them did not exist,
     * and a key that is never written is always empty — so half the evidence
     * meant nothing.
     */
    looksLikeReinstall: function () {
      /* The seed is the phone's, and whether it exists is seedStatus's answer
       * (seedReady asks it); the question is unchanged. */
      if (!nativeSeedKnown) return false;
      try {
        for (var i = 0; i < FoxyStore.length; i++) {
          var k = FoxyStore.key(i);
          if (!k || k.indexOf('foxy.') !== 0) continue;
          if (k === LEGACY_SEED_KEY) continue;   // an older install's seed, which is the question
          if (k === SCHEMA_KEY) continue;        // stamped on every launch, even a fresh one
          if (k === COUNTERS_SENT_KEY) continue; // the one-time moves onto the phone
          if (k === SEED_MOVED_KEY) continue;
          if (k === RESERVE_KEY || k.indexOf(HOLD_PREFIX) === 0) continue;   // the store's reserve, written at every launch: room, not wallet data
          var v = FoxyStore.getItem(k);
          if (v && v !== '[]' && v !== '{}' && v !== 'null' && v !== '""' && v !== '0') {
            return false;                        // something is here: not a reinstall
          }
        }
      } catch (e) {
        return false;                            // cannot tell, so do not claim it
      }
      return true;
    },

    /* Read a NUT-18 payment request.
     *
     * creq + base64url CBOR. Just enough of a CBOR reader for the shapes the
     * spec uses: maps, arrays, integers, text and byte strings. Returns what
     * is being asked for, and how they wanted it delivered.
     */
    decodeRequest: function (text) {
      /* cashu-ts's decoder, not a hand-written CBOR reader.
       *
       * Foxy used to parse payment requests itself, and had to be taught that
       * a declared length is a claim, not a fact, after a crafted QR code froze
       * the app. The library's decoder passes the NUT-18 vectors, as Foxy's
       * did (tests/nut-vectors.js), and reads creqB as well — one less parser
       * in the wallet to get wrong. The shape returned is unchanged. */
      var t = FoxyWallet.unwrap(text);
      if (!/^creq[ab]/i.test(t)) return null;
      var CT = window.CashuTS;
      if (!CT || typeof CT.decodePaymentRequest !== 'function') return null;
      var r;
      try { r = CT.decodePaymentRequest(t); } catch (e) { return null; }
      if (!r || typeof r !== 'object') return null;
      var sats = 0;
      sats = satsOf(r.amount);
      /* Text where text is expected, and nothing else. A crafted request put
       * a number where the id, the unit or the description goes, and the
       * reader handed it on as it was (tests/fuzz-parsers.js,
       * seeds 1–5: id -21, unit -16, description -14132). */
      var str = function (v) { return typeof v === 'string' ? v : ''; };
      /* The amount is in the request's unit, read the way tokenInfo reads a
       * token: `amount` always, `sats` only when the unit is sats. A usd
       * request's 500 is five dollars, and it used to come back as 500 sats
       * — about forty cents. A caller that reads `sats` gets null for usd
       * and must refuse (or read `unit` first). */
      var reqUnit = (unitOf(str(r.unit)) || str(r.unit)) || 'sat';
      var amount = isFinite(sats) ? sats : 0;
      /* The dollars and price a request says beside a sat amount (a cashier's asked with no route, 20-helpers.js
       * `paymentRequest`) are believed only where they make that amount: the sats rounded up from the dollars at that
       * price, give or take one. Otherwise they are nobody's figures and are read as none, so a request asking 50,000
       * sats for "$5.00 at $90,000" is an ordinary request for 50,000 sats, not a price to weigh (review of 9a4478a1, L2). */
      var said = /foxy1 usd=(\d{1,9})/.exec(String(r.description || ''));
      var saidRate = /foxy1 [^\n]*rate=(\d{1,12})/.exec(String(r.description || ''));
      var saidAt = /foxy1 [^\n]*at=(\d{1,12})/.exec(String(r.description || ''));
      var usdSaid = said ? Number(said[1]) : 0, rateSaid = saidRate ? Number(saidRate[1]) : 0;
      if (reqUnit === 'sat' && amount > 0 && usdSaid > 0
          && !(rateSaid > 0 && Math.abs(amount - Math.ceil(usdSaid * 1e6 / rateSaid)) <= 1)) { usdSaid = 0; rateSaid = 0; saidAt = null; }
      return {
        id: str(r.id),
        unit: reqUnit,
        amount: amount,
        sats: reqUnit === 'sat' ? amount : null,
        /* The key the payer must lock its ecash to, if this request asks for
         * one. Checked for shape here so nothing downstream has to wonder: a
         * compressed secp256k1 point and nothing else. */
        lockTo: (function () {
          var n10 = r.nut10;
          if (!n10 || n10.kind !== 'P2PK' || typeof n10.data !== 'string') return '';
          return /^0[23][0-9a-f]{64}$/i.test(n10.data) ? n10.data : '';
        })(),
        /* Text only: a crafted request carried numbers and byte arrays here.
         * In the wallet's own spelling (`canonicalMint`), so a mint written
         * with capitals or :443 is the mint it is, wherever it is compared. */
        mints: Array.isArray(r.mints) ? r.mints.filter(function (m) { return typeof m === 'string'; }).map(canonicalMint) : [],
        description: str(r.description),
        /* What a phone with no route asked for, when it asked in dollars: the
         * amount in cents and the price it last saw, both written into the
         * description (`paymentRequest`). Zeroes when this is an ordinary
         * request, which is every request with a sat amount on it. */
        usd: usdSaid,
        theirRate: rateSaid,
        theirRateAt: saidAt ? Number(saidAt[1]) * 1000 : 0,
        transports: (r.transport || []).map(function (x) { return x && x.type; }).filter(Boolean),
        // how Foxy pays it straight to them, when it can (07-request-delivery.js)
        delivery: deliveryFor(r.transport),
        /* The second road: a Nostr inbox named beside an onion, taken when
         * the onion cannot be reached in its budget (20-helpers.js). A
         * simulator's onion left a payer at the token screen with the
         * receiver's Nostr key in hand and never asked. */
        nostrFallback: nostrFallbackFor(r.transport),
        /* Set by whoever opened it, never by the request itself: paying over
         * the tap link is only safe when this request is the one that came
         * over that link. A request scanned from a screen must never be paid
         * to whichever phone happens to be connected at the time. */
        viaTap: false,
        deliverable: !!deliveryFor(r.transport),
      };
    },

    /* Take back a token nobody claimed.
     *
     * The proofs in it are still ours until somebody else swaps them, so this
     * is just a receive of our own token. Whoever swaps first wins: if they
     * already took it, the mint refuses and says so.
     *
     * Foxy never locks what it sends, so a locked token is not one of ours.
     */
    reclaimToken: function (text) {
      assertRoute();
      // room for what the swap writes, or nothing is sent (`roomFor`)
      try { roomFor('small'); } catch (eRoom) { return Promise.reject(eRoom); }
      var info = FoxyWallet.tokenInfo(text);
      if (!info) return Promise.reject(new Error('That is not a Cashu token.'));
      var tok = info;           // not null, in the callbacks below as well
      /* Foxy sends sats, and usd at a mint that issues it. A token in any
       * other unit is not one of ours. A usd one is taken back by the usd
       * wallet into the usd pile, like any usd token received. */
      var unit = unitOf(tok.unit) || '';
      if (unit !== 'sat' && unit !== 'usd') {
        return Promise.reject(new Error('That token holds ' + unitName(tok.unit) +
          ' ecash, which Foxy never sends, so there is nothing to take back. Receive it as a token instead.'));
      }
      if (lockedProofs(tok.proofs).length) return Promise.reject(new Error(LOCKED));

      var here = String(mintUrl || '').replace(/\/+$/, '');
      var from = String(tok.mint || '').replace(/\/+$/, '');
      // at a mint the person did not choose (`mintsChosen`), a visit: taking back is not choosing it
      var ready = (from && from !== here)
        ? FoxyWallet.connect(from, null, null, FoxyWallet.mintChosen(from) ? undefined : { remember: false })
        : Promise.resolve(null);

      var intoMint, intoWallet, guard;
      /* The entry's name, chosen before the swap and kept on its record (`entry`): the entry is written before the record goes, and
       * a kill between filing the money and writing the entry leaves the record, whose recovery writes the entry under this name,
       * once (15-receiving.js `recoverSwaps`, `entryOwed`), as a receive's is (19-bill-split.js `entryHash`). */
      var entryHash = 'reclaim-' + Date.now();
      return ready.then(function () {
        return unitWalletOn(need(), unit);
      }).then(function (w) {
        intoWallet = w;
        intoMint = mintOf(w);
        var decoded = null;
        try { decoded = w.decodeToken(FoxyWallet.unwrap(text)); } catch (e) {}
        var incoming = (decoded && decoded.proofs) || [];
        // asked before any counter is reserved (refuseSpent, W5): a token already taken uses none
        return refuseSpent(w, incoming.length ? incoming : tok.proofs,
          'That token is already spent: whoever you sent it to has taken it, so there is nothing to take back.'
        ).then(function () {
          // its outputs on disk until the answer is in (swapGuard), with what they add up to:
          // the token less the mint's input fee on it, as cashu-ts asks the mint to sign
          // (a sat token, so its amount is its sats)
          guard = swapGuard(w, 'reclaim', { amount: tok.amount, unit: unit, entry: entryHash,
            expect: incoming.length ? sumProofs(incoming) - swapFeeFor(w, incoming) : undefined });
          return guard.run('receive', function () {
            return w.receive(FoxyWallet.unwrap(text));
          });
        });
      }).then(function (fresh) {
        var got = sumProofs(fresh);
        addProofs(fresh, intoMint, intoWallet, unit);
        // the entry first, then the record let go (a kill between the two: the recovery finds the entry written, and drops the record)
        logTx(unitRow(unit, {
          dir: 'in',
          sats: got,
          feeSats: Math.max(0, tok.amount - got),
          settled: true,
          state: 'success',
          memo: 'reclaimed',
          hash: entryHash,
          mint: intoMint,
        }));
        guard.done();
        console.log('[foxy] reclaimed', formatAmount(got, unit), 'at', hostOf(tok.mint));
        return { sats: unit === 'sat' ? got : 0, unit: unit, amount: got, host: hostOf(tok.mint) };
      });
    },

    /* Has the outstanding token been claimed?
     *
     * Asked only while the token's screen is open (watchToken), on a circuit
     * of its own. Asks the mint whether the proofs inside it are spent. That is the only
     * authority — the token is a bearer instrument, so nothing tells us it
     * moved except the mint refusing to sign for it twice.
     *
     * Resolves 'claimed', 'waiting', or null when there is nothing to watch.
     */
    tokenState: function () {
      var out = load(K.outtok, null);
      if (!out || !out.token) return Promise.resolve(null);
      var info = FoxyWallet.tokenInfo(out.token);
      if (!info || !info.proofs.length) return Promise.resolve(null);
      var w;
      // one circuit for this token's checks, used for nothing else
      try { w = onCircuit(need(), out.hash ? 'token:' + out.hash : null); } catch (e) { return Promise.resolve('waiting'); }
      if (String(out.mint || '').replace(/\/+$/, '') !== String(mintUrl).replace(/\/+$/, '')) {
        // watching would mean asking the wrong mint
        return Promise.resolve('waiting');
      }
      var sent = info.proofs;
      return w.checkProofsStates(sent).then(function (states) {
        var spent = states.filter(function (st) {
          return (st && (st.state || st.State)) === 'SPENT';
        }).length;
        return spent === sent.length ? 'claimed' : 'waiting';
      }).catch(function () { return 'waiting'; });
    },

    /* Flip a logged transaction to settled. */
    settleTx: function (hash) {
      var list = load(K.log, []);
      var hit = false;
      list.forEach(function (e) {
        if (e.hash === hash) { e.settled = true; e.state = 'success'; hit = true; }
      });
      if (hit) save(K.log, list);
      return hit;
    },

    /* The hash of the entry for the outstanding token, if there is one. */
    lastTokenHash: function () {
      var out = load(K.outtok, null);
      return (out && out.hash) || null;
    },

