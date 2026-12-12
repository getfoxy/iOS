  /* ---- a paid invoice collected in SOMETHING NEW's wake, from what was made for it with the invoice (Build 34) ----------------
   *
   * The keeper (2026-12-10): the 6-hour wake also collects a paid Lightning invoice, with no seed and no Face ID in the
   * background. So the claim is made ready when the invoice is made, while Foxy is open and the seed is in hand:
   *
   *   1. RECEIVE's invoice (`invoice`, an own one: `invoiceRowWanted`) is written as always; then, off the screen's path
   *      (`prepLater`), the claim's counters are reserved and its outputs made (cashu-ts `prepareMint`), and the NUT-20
   *      signature over the quote and those outputs is made with the quote's own key. The counter ranges go on the
   *      invoice's record first (`noteQuoteOutputs`, the same place a claim writes them), so an answer lost later is
   *      brought back by `recoverIssued` at the next open, from the words, as any claim's is. Then the material is kept
   *      in the wallet's own store (`foxy.cashu.prep.<hash of the quote>`, excluded from backups like every row of it):
   *      each output's amount, keyset, secret and blinding factor (64 hex each), the signature, and the keyset's public
   *      keys for those amounts. It turns this one quote into proofs, on this phone, and nothing else: the mint signs a
   *      quote once, and only for the outputs its signature covers.
   *   2. The wake (`newBackground`, 08s) first asks the mint about each prepared invoice. PAID: the prepared outputs and
   *      signature go to POST /v1/mint/bolt11, through the one door every request to a mint takes (`nativeRequest`, which
   *      writes the journal's step before it leaves and marks it done when it is answered); the signatures are unblinded
   *      with the kept keys (and their DLEQ checked where the mint gave one), and the proofs, the record's end and the
   *      history row are written in one run of script, so one batch on disk (`prepLand`, as `_claimOnce` writes them).
   *      ISSUED or expired unpaid: the material is let go. Anything else: kept for the next wake or the open.
   *   3. A cut anywhere is the open's: before the request left, the invoice is PAID and claimed as always; after it left,
   *      the mint says ISSUED and `recoverIssued` restores the ranges on the record; the same outputs sent again are refused
   *      by the mint as signed. Nothing is counted twice: the pile, the record and the row go together or not at all.
   *
   * Only invoices made after this update have material; an older one is claimed at the open, as before. Not a till's, a
   * swap's leg, a bill's or a card's. Not where making it would ask for Face ID (`prepSeedQuiet`): the material is made
   * only where the seed is already in hand this visit, or kept with no Face ID. Not for an invoice with under ten minutes
   * left (a dollar invoice at Forge lives one), and never past PREP_KEEP_MOST at once or where the counters reserved and
   * not signed at that mint would pass PREP_RUN_MOST (07-request-delivery.js `runClaim`). */
  var PREP_KEY = 'foxy.cashu.prep.';
  // the most invoices with material at once: each holds counters reserved and not signed until it is paid or let go
  var PREP_KEEP_MOST = 16;
  // the run of counters reserved and not signed, at the mint and unit, past which nothing more is made ready
  var PREP_RUN_MOST = 200;
  // an invoice with less than this left (seconds) is not made ready: it is paid while Foxy is open or not at all
  var PREP_LEAST_LEFT_S = 600;
  // one question or claim in the wake, at most
  var PREP_ASK_MS = 12000;

  /* Whether the seed is in hand without asking the person: kept with no Face ID, or read already this visit (a counter
   * reserved, a restore served, the visit's Face ID answered). Cleared with the page's secrets (`clearNativeSecrets`). */
  var prepSeedWarm = false;
  var prepProtection = '';
  function prepSeedQuiet() {
    if (!bridged()) return Promise.resolve(false);
    if (prepSeedWarm) return Promise.resolve(true);
    if (prepProtection) return Promise.resolve(prepProtection === 'none');
    return FoxyWallet.seedProtection().then(function (p) {
      prepProtection = p && p.mode === 'none' ? 'none' : 'device';
      return prepProtection === 'none' || prepSeedWarm;
    }, function () { return false; });
  }

  function prepKeyOf(quoteId) { return PREP_KEY + quoteRef(String(quoteId || '')); }

  // the keys of every material kept
  function prepKeys() {
    var out = [];
    try {
      for (var i = 0; i < FoxyStore.length; i++) {
        var k = String(FoxyStore.key(i) || '');
        if (k.indexOf(PREP_KEY) === 0) out.push(k);
      }
    } catch (e) {}
    return out;
  }

  var PREP_HEX64 = /^[0-9a-f]{64}$/;
  // material that reads as what it is, or null
  function prepGood(m) {
    if (!m || typeof m !== 'object' || m.v !== 1 || typeof m.quote !== 'string' || !m.quote) return null;
    if (typeof m.mint !== 'string' || !/^https?:\/\//.test(m.mint) || typeof m.kid !== 'string' || !m.kid) return null;
    if (!Array.isArray(m.outs) || !m.outs.length || m.outs.length > 64) return null;
    var keys = m.keys && typeof m.keys === 'object' ? m.keys : null;
    if (!keys) return null;
    for (var i = 0; i < m.outs.length; i++) {
      var o = m.outs[i];
      if (!o || !(Number.isSafeInteger(o.a) && o.a > 0) || !PREP_HEX64.test(String(o.s)) || !PREP_HEX64.test(String(o.r))) return null;
      if (!/^0[23][0-9a-f]{64}$/.test(String(keys[String(o.a)] || ''))) return null;
    }
    return m;
  }

  function prepLoad(quoteId) {
    var m = prepGood(load(prepKeyOf(quoteId), null));
    return m && m.quote === quoteId ? m : null;
  }

  function prepWipe(quoteId) {
    try { FoxyStore.removeItem(prepKeyOf(quoteId)); } catch (e) {}
  }

  /* The prepared ranges on an invoice's record that no claim has sent yet (audit 2026-12-11 H5), `prepRng` on the record: an
   * unpaid invoice made ready holds nothing, as one not made ready holds nothing. `ranges` null takes the mark off, which the
   * wake does before its claim leaves (`prepPost`); answers whether it is written (or was not there). */
  function prepUnsentMark(quoteId, ranges) {
    var good = true;
    [K.quotes, K.quotesOld].forEach(function (key) {
      var all = load(key, []);
      var hit = false;
      (Array.isArray(all) ? all : []).forEach(function (q) {
        if (!q || q.quote !== quoteId) return;
        if (ranges) { q.prepRng = ranges.map(copyRange); hit = true; }
        else if (q.prepRng) { delete q.prepRng; hit = true; }
      });
      if (!hit) return;
      try { mustSave(key, all, true); } catch (e) { good = false; }
    });
    return good;
  }
  /* At a seed change: every record's unsent prepared ranges taken off its `outputs` and `outputsEver`, and the mark with them
   * (review of b34/audit-money, M-1). They were the old seed's and never left; left on, the new seed's own claim of the same
   * invoice reserves the very same ranges and would be read as not sent. */
  function prepUnsentDrop() {
    [K.quotes, K.quotesOld].forEach(function (key) {
      var all = load(key, []);
      var hit = false;
      (Array.isArray(all) ? all : []).forEach(function (q) {
        if (!q || !Array.isArray(q.prepRng)) return;
        var unsent = function (r) { return prepUnsent(q, r); };
        if (Array.isArray(q.outputs)) q.outputs = q.outputs.filter(function (r) { return !unsent(r); });
        if (Array.isArray(q.outputsEver)) q.outputsEver = q.outputsEver.filter(function (r) { return !unsent(r); });
        delete q.prepRng;
        hit = true;
      });
      if (hit) { try { mustSave(key, all, true); } catch (e) { console.warn('[foxy] seed change: the prepared ranges could not be taken off'); } }
    });
  }
  /* Whether a record's range is one of its prepared ranges not sent yet. */
  function prepUnsent(rec, r) {
    return !!rec && Array.isArray(rec.prepRng) && !!r && rec.prepRng.some(function (p) {
      return p && String(p.keysetId) === String(r.keysetId) && Number(p.start) === Number(r.start) && Number(p.count) === Number(r.count);
    });
  }

  /* The material of every quote whose record is gone, or kept past a week after its invoice's end: let go. One whose
   * record is still there is kept (a paid invoice can be collected after its end), until the sweep drops the record. */
  function prepTidy(nowMs) {
    var now = nowMs || Date.now();
    prepKeys().forEach(function (k) {
      var m = prepGood(load(k, null));
      var rec = m ? quoteRecord(m.quote) : null;
      var end = m ? (Number(m.exp) > 0 ? Number(m.exp) * 1000 : Number(m.at) || 0) : 0;
      if (!m || !rec || rec.key === K.move || now - end > QUOTE_GONE_MS) {
        try { FoxyStore.removeItem(k); } catch (e) {}
      }
    });
  }

  // whether this record and this material belong together, and the record is one the wake may collect
  function prepFits(entry, m) {
    if (!entry || !m || entry.quote !== m.quote || !invoiceRowWanted(entry)) return false;
    if (entry.issuedUnmatched || (entry.unclaimed && (entry.unclaimed.gaveUp || entry.unclaimed.badSignatures))) return false;
    if (canonicalMint(String(entry.mint || '')) !== canonicalMint(m.mint)) return false;
    if (recordUnit(entry) !== (m.unit || 'sat')) return false;
    var sum = m.outs.reduce(function (n, o) { return n + o.a; }, 0);
    return sum === mintAmountOf(entry, satsOf(entry.amount) || 0);
  }

  /* After RECEIVE's invoice is written (`invoice`, 15-receiving.js): its claim made ready, off the screen's path. `w` the
   * unit's wallet the quote was asked by, `rec` its record. Never throws, never rejects; resolves true when kept. */
  /* Invoices being made ready now (audit 2026-12-11 M13): counted with those kept, so several made at once never pass
   * PREP_KEEP_MOST between the count and the keeping. */
  var prepMaking = 0;
  function prepLater(w, rec) {
    if (!w || !rec || !invoiceRowWanted(rec) || typeof w.prepareMint !== 'function') return Promise.resolve(false);
    var nowS = Math.floor(Date.now() / 1000);
    var exp = Number(rec.expiry) || 0;
    if (exp && exp - nowS < PREP_LEAST_LEFT_S) return Promise.resolve(false);
    if (prepKeys().length + prepMaking >= PREP_KEEP_MOST) return Promise.resolve(false);
    var mint = String(rec.mint || '');
    var unit = recordUnit(rec);
    var n = mintAmountOf(rec, satsOf(rec.amount) || 0);
    if (!(n > 0)) return Promise.resolve(false);
    prepMaking += 1;
    var made1 = function (kept) { prepMaking = Math.max(0, prepMaking - 1); return kept; };
    return prepSeedQuiet().then(function (quiet) {
      if (!quiet) { console.log('[foxy] invoice: not made ready for the wake (the seed would ask for Face ID)'); return false; }
      // room in the counters reserved and not signed: the outputs are at most one a bit of the amount, and a few more
      var room = runClaim(mint, unit, 'ordinary', piecesFor(n) + 8, PREP_RUN_MOST, w);
      if (!room) { console.log('[foxy] invoice: not made ready for the wake (counters waiting at the mint)'); return false; }
      var ranges = /** @type {Array<any>} */ ([]);
      var off = watchReserved(w, function (r) { ranges.push(r); });
      var quote = /** @type {any} */ ({ quote: rec.quote });
      if (rec.pubkey) quote.pubkey = rec.pubkey;
      // the seed this is made under (audit 2026-12-11 H5): one replaced meanwhile keeps nothing of it
      var epoch = secretEpoch;
      var made;
      try { made = Promise.resolve(w.prepareMint('bolt11', n, quote, rec.privkey ? { privkey: rec.privkey } : undefined)); }
      catch (e) { made = Promise.reject(e); }
      return made.then(function (prep) {
        off(); runClaimEnd(room);
        prepSeedWarm = true;
        // (the counters are this invoice's, not the next request's: kept out of the journal's next step, `jTakeRanges`)
        ranges.forEach(function (r) { jDropRange(r.keysetId, r.start, r.count); });
        if (epoch !== secretEpoch) { console.log('[foxy] invoice: not made ready for the wake (the seed changed meanwhile)'); return false; }
        return prepKeep(w, rec, prep, ranges, unit);
      }, function (e) {
        off(); runClaimEnd(room);
        console.log('[foxy] invoice: not made ready for the wake (' + ((e && e.message) || e) + ')');
        return false;
      });
    }).then(null, function (e) {
      console.warn('[foxy] invoice: making it ready for the wake failed:', (e && e.message) || e);
      return false;
    }).then(made1);
  }

  function prepKeep(w, rec, prep, ranges, unit) {
    var found = quoteRecord(rec.quote);
    // collected meanwhile (the screen's watch), or claiming now: nothing to make ready, and nothing written
    if (!found || found.key === K.move || claiming[rec.quote] || !ranges.length) return false;
    var outs = [];
    var keyset = null;
    try { keyset = w.getKeyset(prep.keysetId); } catch (e) { keyset = null; }
    var keys = {};
    try {
      prep.outputData.forEach(function (d) {
        var a = satsOf(d.blindedMessage.amount);
        var s = '';
        for (var i = 0; i < d.secret.length; i++) s += String.fromCharCode(d.secret[i]);
        outs.push({ a: a, s: s, r: d.blindingFactor.toString(16).padStart(64, '0') });
        var pub = keyset && keyset.keys ? keyset.keys[String(a)] : '';
        keys[String(a)] = typeof pub === 'string' ? pub : hexOf(pub);
      });
    } catch (e2) { return false; }
    /* Whether the mint says NUT-12 (audit 2026-12-11, H1): its signatures must then carry a DLEQ proof, as every other
     * claim of this wallet asks (`requireSigDleq`). False only where its info was read and says no; not read, required. */
    var info = null;
    try { info = typeof w.getMintInfo === 'function' ? w.getMintInfo() : null; } catch (e3) { info = null; }
    var nuts = info && info.nuts ? info.nuts : null;
    var n12 = nuts ? !!((nuts['12'] || nuts[12]) && (nuts['12'] || nuts[12]).supported === true) : true;
    var m = prepGood({
      v: 1, quote: rec.quote, mint: canonicalMint(String(rec.mint || '')), unit: unit || 'sat', kid: String(prep.keysetId), n12: n12,
      exp: Number(rec.expiry) || 0, at: Date.now(), outs: outs, keys: keys, rng: ranges.map(copyRange),
      sig: prep.payload && typeof prep.payload.signature === 'string' ? prep.payload.signature : '',
      lsig: typeof prep.legacySignature === 'string' ? prep.legacySignature : '',
    });
    if (!m) return false;
    // the ranges on the record first, where `recoverIssued` reads them; a write refused, nothing kept
    var refused = noteQuoteOutputs(rec.quote, (Array.isArray(found.entry.outputs) ? found.entry.outputs : []).concat(ranges), mintOf(w), false);
    if (refused) return false;
    /* and named as not sent yet (audit 2026-12-11 H5): only a claim that left holds Replace Seed (`settlingHolds`). Not written,
     * they count as sent, which holds it as before. */
    prepUnsentMark(rec.quote, ranges);
    if (!save(prepKeyOf(rec.quote), m)) return false;
    console.log('[foxy] invoice: made ready for the wake (' + outs.length + ' output(s))');
    return true;
  }

  /* The prepared outputs, as the mint is sent them: rebuilt from their secrets (`outputFromSecret`), so what goes is exactly
   * what the signature covers. */
  function prepOutputs(m) {
    return m.outs.map(function (o) { return outputFromSecret(o.a, m.kid, { s: o.s, r: o.r }); });
  }

  /* `recoverIssued` while a claim of the same quote is out (review M-new): it waits for that claim, no longer than the claim
   * itself can take (its question, the claim, and the claim again on a legacy signature), and does not restore beside it.
   * Landed: nothing to restore (0; the money was filed by the claim, and its note says it). Failed, or given up: restored
   * now, as if the claim had never been. Still out after the wait: 0, and the next pass asks again; it never loops here,
   * as the claim it waited on is gone or the wait has ended. */
  var RECOVER_WAIT_MS = 2 * PREP_ASK_MS + 4000;
  /* The wake's claims under way, by quote (the same promise as `claiming`'s): told apart from a screen's or a sweep's, which
   * run under the proof lock, where this one only files its money under it (`prepLand`). */
  var prepRuns = /** @type {Object<string, Promise<number>>} */ ({});
  /* `locked`: the proof lock's `recoverIssued` (99-proof-lock-and-export.js). Called outside the lock: the wait never holds
   * it, so the claim waited on can file its money (the reviewer's one-line wait held it, and the next sweep hung). */
  function recoverAfterClaim(quoteId, away, locked) {
    var again = function () { return locked(quoteId, away); };
    var going = claiming[quoteId];
    if (!going) return again();
    var timer = null;
    var slow = new Promise(function (go) { timer = setTimeout(function () { go('slow'); }, RECOVER_WAIT_MS); });
    return Promise.race([going.then(function () { return 'landed'; }, function () { return 'failed'; }), slow]).then(function (how) {
      if (timer) clearTimeout(timer);
      if (how === 'landed' || claiming[quoteId]) return 0;
      return again();
    });
  }

  /* The wake's question and claim for one prepared invoice. Resolves 'collected' (with `got`), 'unpaid', 'issued', 'lost'
   * (no answer: kept), 'refused', or 'none'. `left()` the run's time left. Never rejects. */
  function prepCollect(quoteId, left, seen, askLeft) {
    var asking = typeof askLeft === 'function' ? askLeft : left;
    var m = prepLoad(quoteId);
    var found = quoteRecord(quoteId);
    if (!m || !found || found.key === K.move || !prepFits(found.entry, m)) {
      if (m && !found) prepWipe(quoteId);
      return Promise.resolve({ state: 'none' });
    }
    if (claiming[quoteId]) return claiming[quoteId].then(function (got) { return { state: 'collected', got: got }; }, function () { return { state: 'lost' }; });
    var circuit = circuitFor('quote:' + quoteId);
    var ask = /** @type {any} */ ({ endpoint: m.mint + '/v1/mint/quote/bolt11/' + encodeURIComponent(quoteId), method: 'GET', foxyCircuit: circuit, foxyKeepCircuit: true });
    if (seen) seen(quoteId);
    return withTimeout(FoxyWallet.nativeRequest(ask), Math.max(1000, Math.min(PREP_ASK_MS, asking() - 500)), 'the invoice’s state').then(function (q) {
      var state = String((q && q.state) || '').toUpperCase();
      if (state === 'ISSUED') { prepWipe(quoteId); return { state: 'issued' }; }
      if (state !== 'PAID') {
        var exp = Number((q && q.expiry) || m.exp) || 0;
        if (exp && exp + 300 < Math.floor(Date.now() / 1000)) prepWipe(quoteId);
        return { state: 'unpaid' };
      }
      if (left() < 3000) return { state: 'paid' };
      if (claiming[quoteId]) return claiming[quoteId].then(function (got) { return { state: 'collected', got: got }; }, function () { return { state: 'lost' }; });
      // (the merge's type check: the sats `prepLand` landed, as `claiming` and `prepRuns` hold them)
      var claimRun = /** @type {Promise<number>} */ (/** @type {any} */ (prepPost(m, circuit, left)));
      claiming[quoteId] = claimRun;
      prepRuns[quoteId] = claimRun;
      var done = function () { if (claiming[quoteId] === claimRun) delete claiming[quoteId]; if (prepRuns[quoteId] === claimRun) delete prepRuns[quoteId]; };
      claimRun.then(done, done);
      return claimRun.then(function (got) { return { state: 'collected', got: got }; }, function (e) {
        var k = mintKind(e);
        if (k === 'quote-issued' || alreadySigned(e)) { prepWipe(quoteId); return { state: 'issued' }; }
        if (e && e.foxyBadAnswer) { prepWipe(quoteId); return { state: 'issued' }; }
        if (quoteNotPaidYet(e)) return { state: 'unpaid' };
        if (mintRefused(e)) { prepWipe(quoteId); return { state: 'refused' }; }
        return { state: 'lost' };
      });
    }, function () { return { state: 'lost' }; });
  }

  /* The claim itself, with the prepared outputs and signature; then the proofs, the record and the row in one run of
   * script (`prepLand`). Rejects with the mint's refusal, or `foxyBadAnswer` where its signatures are not for these
   * outputs (the quote is then ISSUED, and `recoverIssued` at the open restores the ranges by the words). Answers the sats
   * landed (`prepLand`'s sum).
   * @returns {Promise<number>} */
  function prepPost(m, circuit, left) {
    var outputs;
    try { outputs = prepOutputs(m); } catch (e) { return Promise.reject(e); }
    var blinded = outputs.map(function (d) { return d.blindedMessage; });
    var send = function (sig) {
      var body = /** @type {any} */ ({ quote: m.quote, outputs: blinded });
      if (sig) body.signature = sig;
      // (the journal's step names these ranges, `jTakeRanges`)
      (m.rng || []).forEach(function (r) { jNoteRange(r.keysetId, r.start, r.count); });
      /* (outside audit #2 M13) room for what the claim lands, asked before anything is marked or sent, as the open's claim
       * asks it (15-receiving.js): with none, the invoice is left to the open, its mark and ranges as they were */
      try { roomFor('mint', true); } catch (eRoom) { return Promise.reject(eRoom); }
      /* the ranges sent from here on (audit H5): they hold Replace Seed until the claim is settled; not written, not sent */
      if (!prepUnsentMark(m.quote, null)) return Promise.reject(new Error('the prepared claim was not marked sent; nothing was sent'));
      var o = { endpoint: m.mint + '/v1/mint/bolt11', method: 'POST', requestBody: body, foxyCircuit: circuit, foxyKeepCircuit: true };
      return withTimeout(FoxyWallet.nativeRequest(o), Math.max(2000, Math.min(PREP_ASK_MS, left() - 500)), 'the claim').then(null, function (e) {
        /* (outside audit #2 M13) refused before it left (no Tor, the store's own refusal): its ranges are unsent again, so
         * Replace Seed is not held for a claim that never was */
        if (neverSent(e) && m.rng && m.rng.length) prepUnsentMark(m.quote, m.rng);
        throw e;
      });
    };
    return send(m.sig).then(null, function (e) {
      // a mint that wants the NUT-20 signature of before its amendment (cashu-ts `withLegacyQuoteSigFallback`, 20008)
      if (m.sig && m.lsig && mintCodeOf(e) === 20008) return send(m.lsig);
      throw e;
    }).then(function (res) {
      var sigs = res && Array.isArray(res.signatures) ? res.signatures : [];
      var proofs = [];
      try {
        // (never shown: the log says what was wrong, and the open restores them by the words)
        if (sigs.length !== outputs.length) throw { why: 1, n: sigs.length };
        sigs.forEach(function (s, i) {
          if (String(s.id) !== m.kid || satsOf(s.amount) !== m.outs[i].a) throw { why: 2, n: i };
          /* (audit H1) a NUT-12 mint's signature with no DLEQ proof is refused, as the open's claim refuses it: cashu-ts checks
           * a proof only where one is sent. Material kept before this knew (no `n12`) is held to it too. */
          if (m.n12 !== false && !(s.dleq && typeof s.dleq === 'object')) throw { why: 3, n: i };
          var p = outputs[i].toProof({ id: String(s.id), amount: window.CashuTS.Amount.from(m.outs[i].a), C_: String(s.C_), dleq: s.dleq || undefined },
            { id: m.kid, keys: m.keys });
          p.amount = m.outs[i].a;
          proofs.push(p);
        });
      } catch (eBad) {
        console.warn('[foxy] something new: the mint’s signatures for a prepared invoice could not be used (' + (eBad && eBad.why === 1 ? 'a count of signatures not its outputs' : eBad && eBad.why === 2 ? 'a signature not for its output' : eBad && eBad.why === 3 ? 'a signature with no DLEQ proof' : String((eBad && eBad.message) || eBad)) + '); the open restores them');
        // (audit H1) a signature with no proof, or one that does not check: the mint's trouble flag, as a claim's
        if (eBad && (eBad.why === 3 || badSignatures(eBad) || /dleq/i.test(String(eBad.message || '')))) reportBadSignatures(hostOf(m.mint), 'claim');
        throw { foxyBadAnswer: true };
      }
      /* under the proof lock (02-dleq `withProofs`), as every write of the pile that may meet another: a payment that read
       * the pile before this landed and wrote its copy after would have erased these pieces */
      return withProofs('prepLand', function () { return prepLand(m, proofs); });
    });
  }

  /* The proofs into the pile, the record gone and the payment's row, in one run of script: one batch on disk. Written as
   * `_claimOnce` writes a claim (15-receiving.js), so a pile that cannot be written throws before the record goes, and the
   * open restores the ranges. Resolves the amount. */
  function prepLand(m, signed) {
    var found = quoteRecord(m.quote);
    var entry = found ? found.entry : null;
    var unit = m.unit || 'sat';
    /* Never counted twice (review H1): the open may have restored these very pieces while this answer was on its way
     * (`recoverIssued`, which waits while this claim is under way but not for an answer that came after it gave up).
     * Pieces already held go nowhere, and with the record gone or nothing left there is no payment to write. */
    var held = /** @type {Object<string, boolean>} */ ({});
    everyHeldProof().forEach(function (p) { if (p && p.secret) held[p.secret] = true; });
    var fresh = (signed || []).filter(function (p) { return p && p.secret && !held[p.secret]; });
    if (!found || found.key === K.move || !fresh.length) {
      prepWipe(m.quote);
      console.log('[foxy] something new: a prepared invoice\u2019s answer came after the open had taken it; nothing added');
      return 0;
    }
    var home = wallet && canonicalMint(mintOf(wallet)) === canonicalMint(m.mint) ? wallet : null;
    addProofs(fresh, m.mint, home, unit);
    save(K.quotes, load(K.quotes, []).filter(function (p) { return !(p && p.quote === m.quote); }));
    save(K.quotesOld, load(K.quotesOld, []).filter(function (p) { return !(p && p.quote === m.quote); }));
    noteClaimed(m.quote, sumProofs(fresh));
    logTx(unitRow(unit, swapMarks(entry || {}, {
      dir: 'in',
      sats: sumProofs(fresh),
      feeSats: 0,
      settled: true,
      state: 'success',
      memo: (entry && entry.memo) || '',
      hash: m.quote,
      payHash: (entry && entry.payHash) || undefined,
      mint: m.mint,
      quote: m.quote,
      qk: entry && entry.qk !== undefined ? entry.qk : undefined,
      ys: rowYs(fresh),
    })), undefined, invoiceRowHash(m.quote));
    prepWipe(m.quote);
    // to be told at the open, or by the receive screen still up for it (review M1): in this same batch
    prepToldKeep(m.quote, unit, sumProofs(fresh), m.mint);
    // the claim's journal line (done) in this same batch: the run may be put away before its two seconds pass (08p-journal.js)
    try { jFlush(); } catch (eJ) {}
    // the counters it signed are a landing (`counterOutLanded`): the ledger of counters reserved and not signed lets them go
    var top = /** @type {Object<string, number>} */ ({});
    (m.rng || []).forEach(function (r) {
      var k = String(r.keysetId || '').toLowerCase(), end = Number(r.start) + Number(r.count) - 1;
      if (k && end >= 0 && (top[k] === undefined || end > top[k])) top[k] = end;
    });
    if (Object.keys(top).length) { try { counterOutLanded(top, m.mint); } catch (e) {} }
    console.log('[foxy] something new: a paid invoice was collected in the background, from what was made with it');
    return sumProofs(fresh);
  }

  /* What the wake collected and nobody has been told of yet (review M1): { quote, unit, amount } in the order collected,
   * kept until the receive screen still up for it says PAID (`prepToldTake(quote)`) or the open's sweep announces it
   * (`prepToldTake()`), at most PREP_TOLD_MOST. The quote is ISSUED by then: its id no longer collects anything. */
  var PREP_TOLD_KEY = 'foxy.new.collected';
  var PREP_TOLD_MOST = 16;
  function prepToldKeep(quoteId, unit, amount, mint) {
    var l = load(PREP_TOLD_KEY, []);
    if (!Array.isArray(l)) l = [];
    l = l.filter(function (x) { return x && x.quote !== quoteId; });
    l.push({ quote: quoteId, unit: unit || 'sat', n: Math.max(0, Math.round(+amount || 0)), mint: String(mint || ''), at: Date.now() });
    save(PREP_TOLD_KEY, l.slice(-PREP_TOLD_MOST));
  }
  /* Taken: the one of `quoteId`, or every one; each as the sweep says a claim ({ quote, unit, amount, sats }). `leave(quote)`, when
   * given: true for one to leave where it is (Build 34, review M1 of b34/receive-speed: a quote a receive screen's watch is on,
   * which that screen says PAID for). */
  function prepToldTake(quoteId, leave) {
    var l = load(PREP_TOLD_KEY, []);
    if (!Array.isArray(l) || !l.length) return [];
    var out = l.filter(function (x) {
      return x && x.quote && (quoteId === undefined || x.quote === quoteId) && !(typeof leave === 'function' && leave(x.quote));
    });
    if (!out.length) return [];
    var left = l.filter(function (x) { return out.indexOf(x) < 0; });
    if (left.length) save(PREP_TOLD_KEY, left); else { try { FoxyStore.removeItem(PREP_TOLD_KEY); } catch (e) {} }
    // told now (RECEIVED follows): home's MONEY FOUND lets each go as landed, once, with what it brought (`moneyFound`)
    /* One the walk holds found (its claim shared the wake's, 99-proof-lock-and-export.js, or it settles beside the walk) is let
     * go here as landed, so the walk's own end lets go nothing and it is never counted twice (review of b34/hc-followup) */
    out.forEach(function (x) {
      if (foundNow['quote:' + x.quote]) foundLetGo('quote:' + x.quote, true);
      else foundLandedSay(x.unit || 'sat', x.n);
    });
    arrivingSay();
    var here = canonicalMint(String(mintUrl || ''));
    return out.map(function (x) {
      var u = x.unit || 'sat', n = Math.max(0, Math.round(+x.n || 0));
      var said = /** @type {any} */ ({ quote: x.quote, unit: u, amount: n, sats: u === 'sat' ? n : 0, background: true });
      /* At another mint than the phone is on: said as the sweep says a claim there (`said`, 15-receiving.js), so the page
       * raises it at that mint and never as money at home (review L-b) */
      var at = x.mint ? canonicalMint(String(x.mint)) : '';
      if (at && at !== here) { said.mint = at; said.away = true; said.awayAt = at; said.dir = 'in'; said.hash = x.quote; }
      return said;
    });
  }

  /* The wake's first step: every prepared invoice asked about, newest first, each mint's one after another and the mints
   * side by side (review M2, as the look asks), and each one PAID collected. No new question starts after `phaseEnd` (ms
   * since the epoch): the look gets the rest of the run. Adds to `out` (`checks`, `collected`) and calls `found` for each
   * collected. `seen(id)` is told of each quote asked, so the look does not ask it again. */
  function prepCollectAll(left, out, found, seen, phaseEnd) {
    prepTidy();
    var end = Number(phaseEnd) || Infinity;
    var askLeft = function () { return Math.min(left(), end - Date.now()); };
    var by = /** @type {Object<string, string[]>} */ ({});
    prepKeys().map(function (k) { return prepGood(load(k, null)); }).filter(Boolean)
      .sort(function (a, b) { return (Number(b.at) || 0) - (Number(a.at) || 0); })
      .forEach(function (m) { var at = canonicalMint(m.mint); (by[at] = by[at] || []).push(m.quote); });
    return Promise.all(Object.keys(by).map(function (mint) {
      var ids = by[mint].slice(0, NEW_ASKS_PER_MINT);
      return ids.reduce(function (chain, id) {
        return chain.then(function () {
          if (askLeft() < 2500) { out.cut = true; return; }
          out.checks += 1;
          return prepCollect(id, left, seen, askLeft).then(function (r) {
            if (r.state === 'collected') { out.collected += 1; found('q:' + id); }
            if (r.state === 'paid') found('q:' + id);
            if (r.state === 'lost') out.cut = out.cut || left() < 1500;
          });
        });
      }, Promise.resolve());
    })).then(function () {});
  }
