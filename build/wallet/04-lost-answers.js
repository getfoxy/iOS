  /* ---- answers the wallet never heard -----------------------------------
   *
   * A mint can do what it was asked and the answer can still be lost: the
   * connection drops after the request arrived, Tor rebuilds a circuit, the
   * app is killed. A claim then leaves its quote ISSUED, a swap leaves its
   * inputs spent, and in both the outputs the mint signed exist nowhere on
   * this device. They were derived from the seed and counters, though, so a
   * restore of exactly the counters that operation reserved (NUT-09) brings
   * them back.
   *
   * Before this, a claim whose answer was lost was dropped by the next sweep as
   * "already claimed", and a lost swap stayed hidden until reconcile removed
   * its spent inputs; either way the sats came back only from a full seed
   * restore that nothing prompted. The ranges are now written as cashu-ts
   * reserves them, and a later check restores those ranges and nothing else.
   * Only proofs the mint calls UNSPENT and this wallet does not already hold
   * are kept, so running a recovery twice adds nothing the second time. */

  /* Did the mint answer with a refusal?
   *
   * A refusal means nothing was signed: a 4xx, a coded mint error, outputs it
   * has signed before, or signatures that do not verify (which Foxy never
   * accepts, so there is nothing to recover). Anything else — no answer, a
   * timeout, a 5xx from a proxy that may have passed the request on — leaves
   * open that the mint did the work.
   *
   * A coded answer is read by `mintSaid`, whatever its status: the pieces
   * pending (new 11002, CDK's old 11012, Nutshell's old 11000 "proofs are
   * pending"), a quote pending, a busy database, or a code in neither NUT table
   * (CDK's 50000) is not a refusal anything may be dropped, ended or given back
   * on. Before, any 400 or any code of 10000 and over was, and the new 11002
   * ("proofs are pending") ended a card's kept payment as "not balanced". */
  function mintRefused(e) {
    if (!e) return false;
    if (e.definite) return true;
    if (alreadySigned(e) || badSignatures(e)) return true;
    var status = Number(e.status || (e.response && e.response.status)) || 0;
    /* A 5xx is never a refusal, whatever code it carries. CDK up to 0.8 answered every refusal 500, and 0.14 answers
     * 500 with 9999 for a bad signature or a keyset it does not know; a proxy's 5xx may follow a mint that did the work.
     * The mint is asked afterwards (NUT-07 on the inputs, NUT-09 on the outputs: `answerLost`). */
    if (status >= 500) return false;
    // a C the mint could not read as a point: it read the request and did nothing of it (`keyUnparsed`, red team 2026-11-26 F1)
    if (keyUnparsed(e)) return true;
    /* Nutshell's code 0: any exception it did not name ("failed to acquire database lock", a constraint, a None), on a
     * 400. Read by its words alone, never final on its status (review 2026-11-20, L4). */
    var body = (e.body && typeof e.body === 'object') ? e.body : null;
    if (e.code === 0 || (body && body.code === 0)) { var zero = mintWordsKind(e); return !!zero && !MINT_NOT_FINAL[zero]; }
    // cashu-ts's own MintOperationError carries the mint's NUT error code
    if (mintCodeOf(e)) return mintSaid(e).definite;
    if (status >= 400 && status < 500) return true;
    return false;
  }

  /* A refusal that means "there is nothing to give back", for a decision that throws away the only note of where money is
   * (a confirmed payout's change counters, `onchainFollow`). `mintRefused` counts any 4xx without a code, and 408, 425 and
   * 429 are "not now" (asked too often, too soon, or too slowly), which the wallet tries again everywhere else: read as a
   * refusal, a restore turned away as busy cleared the counters and booked the whole reserve as fee (review of lows-b, 1).
   * Here only a coded refusal, the wallet's own definite one, or a 400 with no code is final. A 404 with no code of the mint's is
   * no answer at a melt or a swap: a proxy's page has said nothing of what was done (backlog 478). At a restore it is the mint's
   * having no restore route (`restoreRouteMissing`). */
  function mintRefusedOutright(e) {
    if (!mintRefused(e)) return false;
    if (e.definite || alreadySigned(e) || badSignatures(e) || mintCodeOf(e)) return true;
    var body = (e.body && typeof e.body === 'object') ? e.body : null;
    if (e.code === 0 || (body && body.code === 0)) return true;
    var status = Number(e.status || (e.response && e.response.status)) || 0;
    return status === 400;
  }
  /* A NUT-09 restore answered 404 with no code of the mint's: the mint has no restore route, and so no change to give back by one. Final
   * for the restore alone (16a-onchain.js `onchainFollow`), never for a melt or a swap, whose 404 says nothing (`mintRefusedOutright`).
   * Read as no answer, a mint with no NUT-09 was asked for ever, and the change it can never give kept it on the list for good
   * (`mintRemoveHolds`; review of b30/card-money, L1). */
  /* Whether the mint's info lists NUT-09 (the restore): true, false, or null where its info is not here to say. A 404 at the restore
   * is the mint having no restore route only where its info does not list one (16a-onchain.js `onchainFollow`): a mint that has NUT-09
   * can answer 404 with no code all the same (a proxy, a deploy, a hidden service's front end), and read as final, the payout's
   * change was given up and its counters, the only note of where it is, dropped (review of b30/card-money-fix, M2). */
  function mintListsRestore(w) {
    var info = null;
    try { info = (w && typeof w.getMintInfo === 'function') ? w.getMintInfo() : null; } catch (e) { info = null; }
    var nuts = info && typeof info === 'object' ? info.nuts : null;
    if (!nuts || typeof nuts !== 'object') return null;
    var n9 = nuts['9'] || nuts[9];
    return !!(n9 && n9.supported === true);
  }
  function restoreRouteMissing(e) {
    if (!e || e.definite || mintCodeOf(e)) return false;
    var body = (e.body && typeof e.body === 'object') ? e.body : null;
    if (e.code === 0 || (body && body.code === 0)) return false;
    return Number(e.status || (e.response && e.response.status)) === 404;
  }

  /* What a melt cost beyond its amount: the inputs it spent (with the split's
   * fee, where the split swapped) less the amount and the change kept. The
   * input fee a mint charges on those proofs (NUT-02) is inside that, where
   * "fee reserve less change" left it out. */
  /* `satsOf`, not `Number`.
   *
   * cashu-ts hands amounts back as an `Amount` object, and `Number(amount)`
   * reaches it through Symbol.toPrimitive — which that library deprecated and
   * says will THROW in v5. It fired on every melt, in the middle of one, which
   * is the worst place in this wallet to start throwing: the sats have left the
   * mint and the change has not come back (seen mid melt-home).
   *
   * `satsOf` asks the object for its number the way the library wants to be
   * asked, and falls back to `toString` for a build that has neither. Every
   * other amount in the wallet already goes through it; this was the one that
   * did not. */
  function meltFee(spent, amount, change) {
    return Math.max(0, satsOf(spent) - satsOf(amount) - sumProofs(change || []));
  }

  /* Does this mint issue the keyset `id`? Keyset ids are derived from a mint's
   * public keys, so one found here came from here. */
  function keysetHere(w, id) {
    if (!w || !id) return false;
    try {
      var sets = (w.keyChain && typeof w.keyChain.getKeysets === 'function') ? w.keyChain.getKeysets() : [];
      if ((sets || []).some(function (k) { return k && k.id === id; })) return true;
    } catch (e) {}
    if (keysetIdsFor(w).indexOf(id) >= 0) return true;
    return !!(w.keysetId && w.keysetId === id);
  }

  function copyRange(r) {
    var c = /** @type {any} */ ({ keysetId: String(r.keysetId), start: Number(r.start) || 0, count: Number(r.count) || 0 });
    // (outputs made with no counter, named by themselves: a card payment's taken with no route, 08a-flashcard.js `cardFreePrepare`)
    if (r && Array.isArray(r.free) && r.free.length) c.free = r.free;
    return c;
  }

  /* The counter ranges one operation reserves, written as they are reserved.
   *
   * `write(list)` gets the whole list on every change, so a process that dies
   * mid-request still left the ranges on disk. An attempt the mint refused
   * signed nothing, and its ranges come off the list: a refusal for used
   * counters names counters that belong to an EARLIER operation, and restoring
   * those later would bring back that operation's outputs — a token already
   * handed to someone, counted again. */
  /* `kind`: what the ranges it records are named in the ledger of counters reserved (`counterOutLabel`), where the caller says. */
  function outputsRecorder(w, initial, write, kind) {
    var list = (Array.isArray(initial) ? initial : []).filter(function (r) {
      return r && r.keysetId && Number(r.count) > 0;
    }).map(copyRange);
    /* `stop()`: the swap this records has been settled some other way while its
     * request was still out (found at the mint: `swapGuard`). The watches on the
     * wallet are let go at once, so that counters another operation reserves from
     * now on are never written to this record, and what the request does when it
     * finally returns writes nothing: not a range, and not the record itself. */
    var watches = [];
    var quiet = false;
    /* Every counter reserved, and of those the ones an attempt the mint refused as already signed: those are signed (by an
     * earlier operation), every other is one the mint has signed none of unless this swap was made (`burnt`, said on the error as `foxyReserved`). */
    var countOf = function (r) { var c = Number(r && r.count); return c > 0 && isFinite(c) ? c : 0; };
    var reservedN = list.reduce(function (n, r) { return n + countOf(r); }, 0), signedN = 0;
    /* `after`: written once the request has had its answer (a refusal's ranges
     * taken off), not before it: `write(list, after)`. A record written before
     * the request is the one whose refusal must stop it (`swapGuard`). */
    var put = function (after) { if (!quiet) write(list.map(copyRange), !!after); };
    return {
      list: function () { return list.slice(); },
      burnt: function () { return Math.max(0, reservedN - signedN); },
      stop: function () {
        quiet = true;
        var offs = watches;
        watches = [];
        offs.forEach(function (off) { try { off(); } catch (e) {} });
      },
      attempt: function (run) {
        var mine = [];
        var off = watchReserved(w, function (r) {
          if (quiet) return;
          if (kind) { try { counterOutLabel(r, kind); } catch (eK) {} }
          reservedN += countOf(r);
          mine.push(r);
          list.push(r);
          put();
        });
        watches.push(off);
        var done = function () {
          var at = watches.indexOf(off);
          if (at >= 0) watches.splice(at, 1);
          off();
        };
        var call;
        try { call = Promise.resolve(run()); } catch (e) { done(); return Promise.reject(e); }
        return call.then(function (res) { done(); return res; }, function (e) {
          done();
          /* (and named as signed by another operation, so that no record keeps them among the ranges ever reserved, `rangesEver`;
           * re-review of caf44f4e: a range refused 10002 restored by a later sweep credited that operation's pieces again) */
          /* (Neither, nor taken off below, for a locked send whose "already signed" was this request made: its change's ranges
           * are how its change comes back, `signedCheck` in `swapGuard`; a plain send's the same, its outputs.) */
          var madeHere = !!(e && e.foxyMadeHere);
          if (alreadySigned(e) && !madeHere) mine.forEach(function (r) { signedN += countOf(r); signedElsewhereNote(r); });
          /* Not on "already spent" (`spentSaid`): the request may have been delivered twice and done the first time, and its
           * outputs are the only road to that money. They stay on the record for the mint to be asked about them (NUT-09, `lost`),
           * and come off when it has answered. */
          if (mine.length && mintRefused(e) && !spentSaid(e) && !madeHere) {
            list = list.filter(function (r) { return mine.indexOf(r) < 0; });
            try { put(true); } catch (x) { console.warn('[foxy] a refused request\u2019s counters could not be taken off its record:', x && x.message); }
          }
          throw e;
        });
      },
    };
  }

  /* Restore the recorded ranges: [{ range, proofs }], one row per range, with
   * every proof the mint had signed there, spent or not. A range longer than
   * `cap` is cut to it; longer ranges are asked 100 at a time. */
  function restoreRanges(w, outputs, label, cap) {
    if (!w || typeof w.restore !== 'function') return Promise.resolve([]);
    var max = Number(cap) || 1000;
    var ranges = (Array.isArray(outputs) ? outputs : []).map(function (r) {
      return { id: r ? String(r.keysetId || '') : '', start: Number(r && r.start) || 0,
               count: Math.min(max, Number(r && r.count) || 0), free: (r && Array.isArray(r.free) && r.free.length) ? r.free : null };
    }).filter(function (r) { return r.id && r.start >= 0 && r.count > 0; });
    var rows = [];
    /* Outputs made with no counter are asked for by their blinded messages, whole or not at all (`restoreLocked`), and what comes back
     * is no seed's (`cardFreeNote`) */
    var freeRow = function (r) {
      var row = { range: { id: r.id, start: r.start, count: r.count }, proofs: /** @type {any[]} */ ([]) };
      rows.push(row);
      return restoreLocked(w, { locked: r.free }).then(function (got) {
        // (marked before they are filed; refused, nothing of this range is filed now: `cardFreeNote` throws, and it is asked again later)
        if (got && got.length) cardFreeNote(got);
        row.proofs = got || [];
      });
    };
    // asked in the mint's own batch size where it is under a hundred: a mint that caps lower refused every recovery (BKP-M4)
    var step = Math.max(1, Math.min(100, mintArrayCap(w)));
    return ranges.reduce(function (chain, r) {
      if (r.free) return chain.then(function () { return freeRow(r); });
      var row = { range: r, proofs: [] };
      rows.push(row);
      for (var at = r.start; at < r.start + r.count; at += step) {
        (function (from, n) {
          chain = chain.then(function () {
            return withTimeout(restoreFrom(w, from, n, r.id), 30000, label)
              .then(function (res) { row.proofs = row.proofs.concat((res && res.proofs) || []); });
          });
        })(at, Math.min(step, r.start + r.count - at));
      }
      return chain;
    }, Promise.resolve()).then(function () { return rows; });
  }

  /* Of these, the proofs the mint calls UNSPENT that are held nowhere here —
   * no pile, no held melt, no quarantine. */
  function liveUnheld(w, found) {
    var held = {};
    everyHeldProof().forEach(function (p) { if (p && p.secret) held[p.secret] = true; });
    var fresh = (found || []).filter(function (p) {
      if (!p || !p.secret || held[p.secret]) return false;
      held[p.secret] = true;
      return true;
    });
    if (!fresh.length) return Promise.resolve([]);
    return statesOf(w, fresh).then(function (states) {
      /* Held again as the mint answered (review L-a): a claim of the same money that landed meanwhile (the wake's, 08t) holds
       * these pieces now, and they are not counted a second time. */
      var now = /** @type {Object<string, boolean>} */ ({});
      everyHeldProof().forEach(function (p) { if (p && p.secret) now[p.secret] = true; });
      return fresh.filter(function (p, k) { return states[k] === 'UNSPENT' && !now[p.secret]; });
    });
  }

  /* Secrets already spoken for: handed to a payment still routing, set aside in
   * quarantine, or inside a token this wallet made and sent. The mint calls all
   * of those unspent until the payment settles or the token is claimed, so a
   * seed scan must not file them as balance again. It did: switching back to an
   * emptied mint put a sent token's and a held payment's proofs back in the
   * balance (audit W1). */
  function spokenForSecrets() {
    var out = {};
    load(K.melting, []).forEach(function (m) {
      ((m && m.proofs) || []).forEach(function (p) { if (p && p.secret) out[p.secret] = true; });
    });
    /* An on-chain payout holds its proofs on its own record rather than in
     * K.melting: that sweep asks the bolt11 endpoint about everything it finds,
     * and an on-chain quote must not go to it (16a-onchain.js). Left out here,
     * a seed scan run while a payout was in flight filed those proofs as
     * balance again — W1 over again, on the newer path. */
    load(K.onchainOut, []).forEach(function (m) {
      ((m && m.proofs) || []).forEach(function (p) { if (p && p.secret) out[p.secret] = true; });
    });
    quarantineEntries().forEach(function (q) { out[q.proof.secret] = true; });
    // and every piece held in K.held, a swap's or a card's: a restore filed them as balance as well as held
    heldRowProofs().forEach(function (p) { if (p && p.secret) out[p.secret] = true; });
    // and an offline card payment's tail, held for its card: this phone's own outputs, which a scan of the seed finds unspent (08a2-offline-tail.js)
    cardTailHeldProofs().forEach(function (p) { if (p && p.secret) out[p.secret] = true; });
    FoxyWallet._sentTokens().forEach(function (e) {
      var info = null;
      try { info = FoxyWallet.tokenInfo(e.token); } catch (x) {}
      ((info && info.proofs) || []).forEach(function (p) { if (p && p.secret) out[p.secret] = true; });
    });
    return out;
  }

  /* ---- a claim whose answer was lost ---- */

  /* The claim's output ranges, on the quote's own record: the invoice list,
   * the archive, or the mint-switch note that carries the quote. */
  /* Answers the refusal when a write that had to land did not (null when every
   * one did). Called before the claim leaves, from cashu-ts's
   * `countersReserved`, which swallows throws: the caller puts it on the view
   * the claim goes by (`refuseOn`), and the claim is not sent. They were `save`,
   * and a refusal sent the claim with its ranges named only by the seed. */
  function noteQuoteOutputs(quoteId, list, mint, after, extra) {
    var ranges = (list || []).map(copyRange);
    var refused = /** @type {any} */ (null);
    var put = function (key, value) {
      if (after) { save(key, value); return; }
      try { mustSave(key, value, true); } catch (e) { if (!refused) refused = e; }
    };
    [K.quotes, K.quotesOld].forEach(function (key) {
      var all = load(key, []);
      var hit = false;
      all.forEach(function (q) {
        if (q && q.quote === quoteId) {
          q.outputs = ranges; q.outputsMint = mint; q.outputsEver = rangesEver(q.outputsEver, ranges); hit = true;
          /* a claim writing its ranges: every range on the record counts as sent from here on (review of b34/audit-money,
           * M-1; the wake's own prepared ranges are named again by `prepKeep` after this write) */
          delete q.prepRng;
        }
      });
      if (hit) put(key, all);
    });
    var m = moveNote(quoteId);
    if (m) { m.outputs = ranges; m.outputsMint = mint; m.outputsEver = rangesEver(m.outputsEver, ranges); try { putMoveNote(m, !after); } catch (e) { if (!refused) refused = e; } }
    /* An on-chain address is a quote too, and its claim reserves counters the
     * same way. Its record lives in its own key, so none of the above found it
     * and every range was written nowhere: a claim whose answer was lost left
     * ecash the mint had already issued reachable only by a seed restore
     * (tests/onchain-faults.js). */
    var chain = load(K.onchain, []);
    var onIt = false;
    chain.forEach(function (q) {
      if (q && q.quote === quoteId) {
        q.outputs = ranges; q.outputsMint = mint; onIt = true;
        // what else the claim writes with them (16a-onchain.js `claimTo`): a value of nought is taken off
        Object.keys(extra || {}).forEach(function (k) { if (extra[k]) q[k] = extra[k]; else delete q[k]; });
      }
    });
    if (onIt) put(K.onchain, chain);
    return refused;
  }

  /* Every range a quote's claim ever reserved, never taken off (`outputs` loses a range the mint refused): what a sweep restores before it
   * lets an ISSUED quote go with no outputs on record (`recoverIssued`; review of 45fd4c4f, defence in depth). The newest
   * RANGES_EVER_MOST, each once. */
  var RANGES_EVER_MOST = 16;
  /* Ranges the mint refused as signed already (10002): another operation's signatures, never this quote's, by keyset:start:count. In
   * memory: the write that follows the refusal (`outputsRecorder`'s `put(true)`) takes them out of `outputsEver` on disk. */
  var signedElsewhere = /** @type {Object<string, boolean>} */ (Object.create(null));
  function rangeKey(r) { return r.keysetId + ':' + r.start + ':' + r.count; }
  function signedElsewhereNote(r) { if (r && r.keysetId) signedElsewhere[rangeKey(r)] = true; }
  function rangesEver(had, ranges) {
    var all = (Array.isArray(had) ? had : []).concat(ranges || []);
    var seen = {}, out = [];
    all.forEach(function (r) {
      if (!r || !r.keysetId) return;
      var k = rangeKey(r);
      if (seen[k] || signedElsewhere[k]) return;
      seen[k] = true;
      out.push(copyRange(r));
    });
    return out.slice(-RANGES_EVER_MOST);
  }

  /* The record a quote's claim wrote, wherever it is: { key, entry }. */
  function quoteRecord(quoteId) {
    var keys = [K.quotes, K.quotesOld];
    for (var i = 0; i < keys.length; i++) {
      var list = load(keys[i], []);
      for (var j = 0; j < list.length; j++) {
        if (list[j] && list[j].quote === quoteId) return { key: keys[i], entry: list[j] };
      }
    }
    var m = moveNote(quoteId);
    if (m) return { key: K.move, entry: m };
    return null;
  }

  /* The notes of crossings that have paid and not yet claimed, oldest first.
   *
   * It was one note in one slot. `moveRun` wrote it before every melt and a
   * second crossing wrote over the first: with the first one's melt paid and
   * its claim still to make, the quote and the key that claims it were gone
   * — a 1,000-sat payment carried home that never arrived, and a payer down
   * 1,011 for a 500-sat payment (tools/live/offline-cross-scenarios.js
   * `carry-twice`, `move-twice`). A list, keyed by the quote; one
   * written by an older Foxy is read as a list of one. */
  function moveNotes() {
    var m = load(K.move, null);
    if (!m) return [];
    return (Array.isArray(m) ? m : [m]).filter(function (n) { return n && n.quote; });
  }
  function moveNote(quoteId) {
    return moveNotes().filter(function (n) { return n.quote === quoteId; })[0] || null;
  }
  /* How many transfers may be in flight at once, and how large their list may grow.
   *
   * Both lists below (crossings' notes and payments being carried home) were cut to their last 20 on every write, the
   * oldest dropped without a word. A note or a job is the only way back to a payment that has been made and not yet
   * claimed, so the one dropped was money paid at the far mint that nothing could claim. Now a list holds up to 200
   * rows or 256 KB; past that, only a row that holds no money (`settledRow`) is let go, oldest first, and a NEW
   * transfer that would need more room is refused before anything is paid (`unsent`). A row already on file, or one
   * written as money arrives, is never refused for room: it is written, over the bound if it has to be. */
  var IN_FLIGHT_MOST = 200;
  var IN_FLIGHT_BYTES = 256 * 1024;
  /* `say(n)`: the refusal's words, for a list whose rows are not transfers (the handed-on list, 07-request-delivery.js). */
  function boundedRows(l, fresh, settledRow, must, what, say) {
    var over = function () {
      if (l.length > IN_FLIGHT_MOST) return true;
      try { return JSON.stringify(l).length > IN_FLIGHT_BYTES; } catch (e) { return false; }
    };
    while (over()) {
      var at = -1;
      for (var i = 0; i < l.length - 1; i++) { if (settledRow(l[i])) { at = i; break; } }
      if (at < 0) break;
      l.splice(at, 1);
    }
    if (over() && fresh && must) {
      var e = /** @type {any} */ (new Error(typeof say === 'function' ? say(l.length - 1)
        : (l.length - 1) + ' ' + what + ' are still waiting to finish, and Foxy keeps the only way '
        + 'to claim each. It will not start another until some of them have finished: connect, let them finish, and try again.'));
      e.unsent = true;
      e.inFlightFull = true;
      throw e;
    }
    return l;
  }
  /* `must`: the note is the only way back to a payment about to be made, so
   * a write that is refused has to stop it (mustSave). A note is dropped only
   * when its crossing is finished (`dropMoveNote`), so none on file is settled. */
  function putMoveNote(note, must) {
    var had = moveNotes();
    var l = had.filter(function (n) { return n.quote !== note.quote; });
    var fresh = l.length === had.length;
    l.push(note);
    l = boundedRows(l, fresh, function () { return false; }, must, 'transfers between mints');
    if (must) mustSave(K.move, l, true); else save(K.move, l);
  }
  /* The melt for this invoice was given back: it was not paid and will not
   * be, so nothing is on its way and its note is a note of nothing. */
  function dropMoveNoteFor(bolt11) {
    if (!bolt11) return;
    moveNotes().forEach(function (n) { if (n.request && n.request === bolt11) dropMoveNote(n.quote); });
  }
  function dropMoveNote(quoteId) {
    var l = moveNotes().filter(function (n) { return n.quote !== quoteId; });
    save(K.move, l.length ? l : null);
  }

  /* A wallet for a mint the phone is not connected to, built as `connect`
   * builds the one it connects with — on this phone's seed, with the phone's
   * counters — so it can claim and restore there. Connects the phone nowhere
   * and changes nothing about where it is. */
  function awayWallet(at) {
    return connectSeed().then(function (seed) {
      var ow = newWallet(at, seed ? { bip39seed: seed, secretsPolicy: 'deterministic',
                                      counterSource: sharedCounters, requireSigDleq: true } : {});
      return withTimeout(ow.loadMint(), 25000, hostOf(at)).then(function () { return ow; });
    });
  }

  /* ---- a payment taken at the payer's mint, to be brought home ----------
   *
   * A payer with no route, at another mint, can only hand over ecash its own
   * mint issued. The receiver goes there, takes it, and melts it home. Until
   * it is home it is not received: it is money at a mint this person did not
   * choose. So the job is written down BEFORE the visit —
   *
   *   { id, home, from, net, ask, at, state, reqId, hash, payerKey, kept,
   *     quote, invoice, lost, refusals }
   *
   * — and every later step finds it: the payment arriving (`carryArrived`),
   * its swap (`carryPaid`), the walk home (`carryHome`), a launch that finds
   * it unfinished (`carryResume`), and the way back to the payer when it
   * cannot be brought home at all (`carryRefund`). The visit itself is never
   * saved as the phone's own mint, so an app killed there opens at home.
   *
   * States: 'asked' (nothing has come), 'arrived' (written down, its swap
   * not known), 'paid' (this phone's, at their mint), 'moving' (a melt home
   * is made or may be), 'refunding' (being sent back). */
  function carryJobs() {
    var l = load(K.carry, []);
    return (Array.isArray(l) ? l : []).filter(function (j) { return j && j.id && j.from && j.home; });
  }
  function carryJob(id) {
    return carryJobs().filter(function (j) { return j.id === id; })[0] || null;
  }
  /* A job still 'asked' holds nothing: no payment has come for it, and one that comes later is written down afresh
   * (`carryArrived`). Every other state is money at a mint this person did not choose, and is never let go for room. */
  function putCarryJob(job, must) {
    var had = carryJobs();
    var l = had.filter(function (j) { return j.id !== job.id; });
    var fresh = l.length === had.length;
    l.push(job);
    l = boundedRows(l, fresh, function (j) { return j.state === 'asked'; }, must, 'payments being brought home');
    if (must) mustSave(K.carry, l, true); else save(K.carry, l);
  }
  function dropCarryJob(id) {
    var l = carryJobs().filter(function (j) { return j.id !== id; });
    save(K.carry, l.length ? l : null);
  }
  function carryJobOfRequest(reqId) {
    return carryJobs().filter(function (j) { return j.reqId === reqId; })[0] || null;
  }
  /* The payment for one has been written down: which request it answered,
   * the entry it is on, and the key the payer sent for anything going back. */
  function carryArrived(p) {
    try {
      if (!p || !/^carry:/.test(String(p.purpose || ''))) return;
      var from = canonicalMint(String(p.mint || ''));
      var job = carryJobOfRequest(p.id);
      if (!job) {
        job = carryJobs().filter(function (j) {
          return j.state === 'asked' && !j.reqId && canonicalMint(j.from) === from;
        }).pop() || null;
      }
      if (!job) {
        /* Nothing was written down for it (an older page asked). Home is the
         * mint the phone has saved, which a visit never is. */
        var home = canonicalMint(load(K.mint, '') || '');
        if (!home || home === from) return;
        job = { id: 'c' + Date.now().toString(36), home: home, from: from, net: 0,
                ask: Number(p.asked) || Number(p.sats) || 0, at: Date.now() };
      }
      job.reqId = p.id;
      job.hash = 'req-' + p.id;
      job.payerKey = typeof p.changeTo === 'string' ? p.changeTo : '';
      job.state = 'arrived';
      putCarryJob(job);
    } catch (e) { console.warn('[foxy] the payment to carry home could not be noted:', e && e.message); }
  }
  /* Swapped in at their mint: this phone's now, and still to be brought home. */
  function carryPaid(reqId, kept) {
    var job = carryJobOfRequest(reqId);
    if (!job || (job.state !== 'arrived' && job.state !== 'asked')) return null;
    job.state = 'paid';
    job.kept = Math.max(0, Math.round(Number(kept) || 0));
    job.paidAt = Date.now();
    putCarryJob(job);
    return job;
  }
  /* It was not taken after all: the request is open again, or nothing is. */
  function carryGone(reqId, forGood) {
    var job = carryJobOfRequest(reqId);
    if (!job || (job.state !== 'arrived' && job.state !== 'asked')) return;
    if (forGood) { dropCarryJob(job.id); return; }
    job.state = 'asked';
    delete job.reqId; delete job.hash; delete job.payerKey;
    putCarryJob(job);
  }

  /* Back to the phone's own mint, if it is somewhere else. Never rejects. */
  function carryGoHome(home) {
    var to = canonicalMint(home || load(K.mint, '') || '');
    if (!to || canonicalMint(mintUrl || '') === to) return Promise.resolve();
    return FoxyWallet.connect(to, null, null, { remember: false }).then(function () {}, function (e) {
      console.warn('[foxy] could not get back to', hostOf(to), 'after a visit:', e && e.message);
    });
  }
  function carryVisit(at) {
    if (canonicalMint(mintUrl || '') === canonicalMint(at)) return Promise.resolve();
    return FoxyWallet.connect(at, null, null, { remember: false });
  }
  function carryWhy(e) {
    return FoxyWallet.reason ? FoxyWallet.reason(e) : String((e && e.message) || e);
  }

  /* A crossing has landed (`moveRun`, `finishMove`): if it was a payment
   * being brought home, that payment is received now, and said. */
  function moveLanded(note, sats) {
    try {
      var job = carryJobs().filter(function (j) { return j.quote && j.quote === note.quote; })[0] || null;
      if (job) {
        dropCarryJob(job.id);
        if (job.cid) { try { cidCameHome(job, note.quote, sats, null); } catch (x) {} }
        if (typeof FoxyWallet._onCarry === 'function') {
          FoxyWallet._onCarry({ state: 'home', sats: Number(sats) || 0, job: job, late: true, quote: note.quote });
        }
        return;
      }
      if (typeof FoxyWallet._onMoveFinished === 'function') {
        FoxyWallet._onMoveFinished({ sats: sats, to: note.to, from: note.from, quote: note.quote });
      }
    } catch (e) { console.warn('[foxy] a finished crossing could not be said:', e && e.message); }
  }

  /* A way home for what one payment brought, quoted now.
   *
   * It has to fit inside what the payer paid for: the amount asked, the
   * route and both mints' fees were all in the figure they agreed to, and a
   * route that has become dearer since is not this phone's to make up out of
   * its own pocket without being asked. Stepped down until it fits;
   * `lands` is what would arrive. */
  /* In units: a job taken in dollars (`job.unit`, a payment to this phone's
   * Ecash ID at a mint it does not use, 08e-cashu-id.js `bringHome`) melts its
   * dollars there, and lands as `job.toUnit` at home, dollars at a home that
   * issues them and sats at one that does not. The budget is in the job's unit
   * and what lands in the other, so a step down across units is in proportion,
   * from the figure the crossing was first quoted at (`job.guess`). */
  function carryPlan(job) {
    var ju = unitOf(job.unit) || 'sat', du = unitOf(job.toUnit) || 'sat';
    var budget = Math.max(0, (Number(job.kept) || Number(job.ask) || 0) - (Number(job.lost) || 0));
    var want = Number(job.net) > 0 ? Number(job.net) : Number(job.guess) > 0 ? Number(job.guess) : budget;
    var how = { to: job.home };
    if (ju !== 'sat') how.unit = ju;
    if (du !== 'sat') how.toUnit = du;
    var less = function (amount, cost) {
      return ju === du ? amount - (cost - budget) : Math.min(amount - 1, Math.floor(amount * budget / cost));
    };
    var step = function (amount, n) {
      if (!(amount > 0)) return Promise.reject(new Error('Bringing it home costs more than it is worth.'));
      return FoxyWallet.transferQuote(job.from, amount, how).then(function (plan) {
        var over = Math.max(0, Number(plan.gross) - budget);
        if (over > 0 && n < 4) return step(less(amount, Number(plan.gross)), n + 1);
        if (over > 0) throw new Error('The cost of bringing it home kept changing. Try again in a moment.');
        return { plan: plan, lands: amount };
      }, function (e) {
        var fits = Number(e && e.foxyFits) || 0;
        if (fits > 0 && fits < amount && n < 4) return step(fits, n + 1);
        // across units, what it would take, and a step down in proportion
        var needs = Number(e && e.foxyNeed) || 0;
        if (needs > budget && n < 4 && (ju !== 'sat' || du !== 'sat')) return step(less(amount, needs), n + 1);
        throw e;
      });
    };
    return step(want, 0);
  }

  /* One walk home, and what became of it (the states: `carryHome`). */
  // how many times a way home may come back dearer than its plan before the mint is taken to have said no (`carryGo`)
  var CARRY_REPRICED_MOST = 3;

  function carryGo(job, plan, onStage, o) {
    var id = job.id;
    var short = function (q) {
      job.state = 'paid'; job.short = q.lands; putCarryJob(job);
      console.log('[foxy] bringing ' + job.net + ' sats home would now land ' + q.lands + '; the person is asked');
      return { state: 'short', lands: q.lands, net: job.net, job: job, plan: q.plan };
    };
    var quoted = function (again) {
      return carryPlan(job).then(function (q) {
        if (Number(job.net) > 0 && q.lands < Number(job.net) && !o.less) return short(q);
        return run(q.plan, q.lands, again);
      }, function (e) {
        /* A mint that answered no is a refusal; twice is for good. Anything
         * else is a mint not reached, and is tried again later. */
        if (mintRefused(e) && !neverSent(e)) {
          job.refusals = (Number(job.refusals) || 0) + 1; putCarryJob(job);
          if (job.refusals >= 2) return carryBack(job, carryWhy(e));
        }
        if (/more than it is worth/i.test(String((e && e.message) || ''))
            || (e && e.foxyFits !== undefined && !(Number(e.foxyFits) > 0))) return carryBack(job, carryWhy(e));
        return { state: 'retry', why: carryWhy(e), job: job };
      });
    };
    var ju = unitOf(job.unit) || 'sat';
    var run = function (pl, lands, again) {
      var before = sumProofs(proofs(canonicalMint(job.from), ju));
      job.state = 'moving';
      job.quote = pl.mintQuote.quote;
      job.invoice = pl.mintQuote.request;
      job.lands = lands;
      // across units: what the invoice cost at the source, in its unit, for the fee its row says (`cidCameHome`)
      if (pl.amountUnit != null) job.priceUnit = Number(pl.amountUnit) || 0;
      delete job.short;
      putCarryJob(job);
      return carryVisit(job.from).then(function () {
        /* The visit's own payment, made while it holds what a person starts (`visitTake`): `moveRun` calls `pay`
         * before it returns, and `pay` reads this mark as it is called, as the late claim's own claim does. */
        var was = walkCalling;
        walkCalling = true;
        // (the far mint made ready while the melt runs, `warm`, as every crossing a person waits on: the XS log's unwarmed crossings took 13 to 19 s)
        try { return FoxyWallet.moveRun(pl, onStage, { visit: true, warm: true }); }
        finally { walkCalling = was; }
      }).then(function (done) {
        dropCarryJob(id);
        // the row at home is the same payment: its QUICK CODE is the one the payment's own row keeps (09a-payment-words.js)
        try { carryCodeHome(job.hash, pl.mintQuote.quote); } catch (xC) {}
        // a payment to this phone's Ecash ID at a mint it does not use: its row at home says so, with the fee (08e-cashu-id.js)
        if (job.cid) { try { cidCameHome(job, pl.mintQuote.quote, Number(done && done.sats) || lands, done); } catch (x) {} }
        return { state: 'home', sats: Number(done && done.sats) || lands, done: done, job: job, quote: pl.mintQuote.quote };
      }, function (e) {
        var why = carryWhy(e);
        if (e && e.movePaid) {
          console.log('[foxy] the payment home was made and is not claimed yet; it is finished from here');
          return { state: 'moving', why: why, job: job };
        }
        if (e && e.pending) {
          job.state = 'waiting'; putCarryJob(job);
          return { state: 'waiting', why: why, job: job };
        }
        /* Nothing is on its way: what was to be melted is back in the pile,
         * less whatever a split that was made and not used cost. */
        var after = sumProofs(proofs(canonicalMint(job.from), ju));
        if (after < before) job.lost = (Number(job.lost) || 0) + (before - after);
        job.state = 'paid';
        delete job.quote; delete job.invoice;
        putCarryJob(job);
        /* The source mint's fee went up past the plan's (`pay`'s e.repriced): nothing left, and nobody said no. A fresh
         * way home is asked, once; it is not counted as a refusal, two of which send the payment back. */
        /* Three times at most (`CARRY_REPRICED_MOST`): a mint that names a dearer fee on every try is then answered as
         * one that said no (review N7), so a job does not ask it again for ever. */
        if (e && e.repriced) {
          job.repriced = (Number(job.repriced) || 0) + 1; putCarryJob(job);
          if (job.repriced <= CARRY_REPRICED_MOST) {
            if (!again) return quoted(true);
            return { state: 'retry', why: why, job: job };
          }
        }
        if (e && e.definite) {
          // the mint tried and said no: once more with a fresh way home, and the second no is for good
          job.refusals = (Number(job.refusals) || 0) + 1; putCarryJob(job);
          if (job.refusals >= 2) return carryBack(job, why);
          if (!again) return quoted(true);
        }
        if (!again && /not enough ecash/i.test(String((e && e.message) || ''))) return quoted(true);
        return { state: 'retry', why: why, job: job };
      });
    };
    if (plan && plan.mintQuote) return run(plan, Number(job.net) || Number(plan.net) || 0, false);
    return quoted(false);
  }

  /* It cannot be brought home, so it goes back: the whole of what this
   * payment left at their mint, less what that mint charges to make the
   * token, locked to the key the payer sent with it.
   *
   * It is the same thing change is — ecash made at the payer's mint and
   * locked to the payer — so it travels the same way: over the link while
   * the two phones are still together, and otherwise as a code on the
   * payment's own entry for the payer to scan. The entry stops saying the
   * payment was received, because it was not. */
  function carryBack(job, why) {
    var hash = job.hash || '';
    /* Stuck is the end of the job, said once.
     *
     * It is this phone's money at their mint, and the card says so and
     * offers the screen that moves it. Left written down, the job was tried
     * again on every launch, every return and every route coming back, and
     * each try raised the same card (in testing: ten of them in nine
     * minutes). Nothing is lost by forgetting it: the sats are in that mint's
     * balance either way. */
    var stuck = function (reason) {
      dropCarryJob(job.id);
      return { state: 'stuck', why: reason, job: job };
    };
    if (!job.payerKey || !/^0[23][0-9a-f]{64}$/i.test(String(job.payerKey))) {
      console.warn('[foxy] a payment could not be brought home, and the payer sent no key to send it back to; it stays at their mint');
      return Promise.resolve(stuck((why ? why + ' ' : '') + 'The payer\u2019s phone sent nothing to send it back to.'));
    }
    /* In the job's unit (sats when it names none): a dollar payment that is
     * refused goes back in dollars, from the dollar pile. */
    var ju = unitOf(job.unit) || 'sat';
    var said = function (n) { return ju === 'sat' ? n + ' sats' : moneyWords(n, ju); };
    return carryVisit(job.from).then(function () {
      return ju === 'sat' ? wallet : unitWalletLocal(ju);
    }).then(function (w) {
      var owed = Math.max(0, (Number(job.kept) || 0) - (Number(job.lost) || 0));
      var back = changeFromPile(w, owed, ju);
      if (!(back > 0)) return stuck(why);
      /* The entry first, then the swap, so a phone killed between them wakes
       * to an entry the recovered token finishes (`writeLockedSend` settles
       * change against it exactly as below). */
      var was = load(K.log, []).filter(function (e) { return e && e.hash === hash; })[0] || null;
      /* What the entry says now, less what is going back. A melt home that
       * was prepared and refused cost a split, and that is charged to this
       * same entry when it is the newest at the mint (`chargeTopUpFee`) and
       * to the mint's own tally when it is not: either way the entry keeps
       * whatever it said beyond what is owed, and no fee is counted twice. */
      job.state = 'refunding'; job.was = was ? amountOfRecord(was) : 0;
      putCarryJob(job);
      try {
        amendTx(hash, amountFields(ju, job.was - owed, ju === 'sat'
          ? { changeSats: owed, changeState: 'making', refund: true, memo: 'ecash, sent back' }
          : { changeAmount: owed, changeState: 'making', refund: true, memo: 'ecash, sent back' }));
      } catch (x) {}
      console.log('[foxy] a payment could not be brought home (' + (why || 'the person chose to send it back')
        + '); sending ' + said(back) + ' back to the payer');
      return FoxyWallet.sendToken(back, { unit: ju, lockTo: job.payerKey, purpose: 'change',
                                          forHash: hash, owed: owed }).then(function (made) {
        try { FoxyWallet.tag(hash, { changeToken: String(made.token || ''), refund: true }); } catch (x) {}
        settleChangeMade(hash, owed, { sats: amountOfRecord(made), fee: made.fee, back: back });
        dropCarryJob(job.id);
        var out = { state: 'refunded', sats: ju === 'sat' ? back : 0, unit: ju, amount: back, token: made.token,
                    hash: hash, why: why, job: job, handed: false };
        var stuck = function (e) {
          owedChangeOnEntry(hash, made.token);
          try {
            if (typeof FoxyWallet._onChangeStuck === 'function') {
              FoxyWallet._onChangeStuck({ sats: ju === 'sat' ? back : 0, unit: ju, amount: back, token: made.token, hash: hash, refund: true,
                                          why: String((e && e.message) || ''), paid: owed, asked: 0 });
            }
          } catch (x) { console.warn('[foxy] the refund card could not be raised:', x && x.message); }
          return out;
        };
        if (!FoxyWallet.tapChange) return stuck(null);
        return FoxyWallet.tapChange(made.token).then(function () {
          try { amendTx(hash, { changeState: 'given back', changeKept: true }); } catch (x) {}
          out.handed = true;
          return out;
        }, stuck);
      }, function (e) {
        // not made: the entry says what it said, and the job is as it was
        try {
          amendTx(hash, amountFields(ju, job.was, ju === 'sat' ? { changeSats: 0, changeState: '', refund: false, memo: 'ecash' }
            : { changeAmount: 0, changeState: '', refund: false, memo: 'ecash' }));
        } catch (x) {}
        job.state = 'paid'; putCarryJob(job);
        console.warn('[foxy] the payment could not be sent back either:', e && e.message);
        if (mintRefused(e)) return stuck(carryWhy(e));
        return { state: 'retry', why: carryWhy(e), job: job };
      });
    });
  }

  /* One job, on a launch or a connection (`carryResume`). */
  function carryStep(job) {
    var age = Date.now() - (Number(job.at) || 0);
    if (job.state === 'asked') {
      // nothing came, and the payer's patience is ninety seconds
      if (age > 180000) dropCarryJob(job.id);
      return Promise.resolve({ state: 'asked', job: job });
    }
    if (job.state === 'arrived') {
      /* Written down, and its swap not known: the late claim settles it
       * (`claimUnclaimed` marks it paid, or gone). With nothing waiting any
       * more there is nothing to bring. */
      if (!unclaimed()[job.reqId]) { dropCarryJob(job.id); return Promise.resolve(null); }
      return Promise.resolve({ state: 'arrived', job: job });
    }
    if (job.state === 'refunding') {
      var t = FoxyWallet.tagsFor(job.hash) || {};
      if (t.changeToken || t.token) {
        // made, perhaps by the recovery after a kill: it is on the entry, to be shown
        dropCarryJob(job.id);
        var token = String(t.changeToken || t.token || '');
        try { owedChangeOnEntry(job.hash, token); FoxyWallet.tag(job.hash, { changeToken: token, refund: true }); } catch (x) {}
        return Promise.resolve({ state: 'refunded', sats: 0, token: token, hash: job.hash, job: job, handed: false });
      }
      var pendingSwap = loadSwaps().some(function (r) { return r && r.pay && r.pay.forHash === job.hash; });
      if (pendingSwap) return Promise.resolve({ state: 'waiting', job: job });
      // never made: the entry goes back to what it said, and it is tried from the top
      // in the job's own unit: a dollar entry's figure is cents in `amount`, never written into `sats` (STR-M4)
      try { amendTx(job.hash, amountFields(job.unit, Number(job.was) || 0, { changeSats: 0, changeState: '', refund: false, memo: 'ecash' })); } catch (x) {}
      job.state = 'paid'; putCarryJob(job);
    }
    if (job.state === 'moving' || job.state === 'waiting') {
      if (job.quote && moveNote(job.quote)) {
        var held = load(K.melting, []).some(function (h) { return h && h.bolt11 === job.invoice; });
        return Promise.resolve({ state: held ? 'waiting' : 'moving', job: job });
      }
      // no note: the melt was never made, or was given back. It is at their mint still.
      job.state = 'paid'; delete job.quote; delete job.invoice; putCarryJob(job);
    }
    if (job.state !== 'paid') return Promise.resolve(null);
    /* Paid, and nothing was paid to it: not a payment.
     *
     * A job is written down when the terms are asked for, and the payment
     * is written on it when it arrives (`carryArrived`). Asked twice for one
     * payment — the link dropped while the fee was being worked out, and the
     * payer came back — there were two jobs and one payment, and the walk
     * home was started on the empty one, which a failed walk then marked
     * 'paid'. The real one came home; the empty one went on asking to bring
     * a sum home out of whatever else this phone held at that mint,
     * every time the phone woke. */
    if (!(Number(job.kept) > 0)) {
      console.log('[foxy] a payment to bring home was written down with nothing paid to it; forgotten');
      dropCarryJob(job.id);
      return Promise.resolve(null);
    }
    // a payment this phone refused and took in to send back (`refundRefused`): back it goes
    if (job.kind === 'refusal') return carryBack(job, 'refused');
    /* Still there to bring? Moved by hand from the mint screen, or spent,
     * it is no longer this job's to carry, and bringing "it" home would take
     * whatever else this phone holds at that mint. */
    var there = sumProofs(proofs(canonicalMint(job.from), unitOf(job.unit) || 'sat'));
    var owed = Math.max(1, (Number(job.kept) || 0) - (Number(job.lost) || 0));
    if (there < owed) {
      console.log('[foxy] a payment that was to be brought home is no longer at ' + hostOf(job.from)
        + ' (' + there + ' there, ' + owed + ' taken); nothing left to carry');
      dropCarryJob(job.id);
      return Promise.resolve(null);
    }
    return carryGo(job, null, null, {});
  }

  /* What a pile must hold to pay a melt of `owed` (the invoice and the
   * route's reserve), and whether it does.
   *
   * Three sums were being done in three places and they did not agree.
   * `pay`'s check and the crossing's quote both counted the invoice, the
   * reserve and the fee for swapping the pile — and left out that the pieces
   * cut for the melt pay this mint's fee again when the melt spends them
   * (includeFees). At a mint that charges, the largest amount the quote
   * allowed was one the payment then refused: "Not enough funds available to
   * send", with the fee card already agreed
   * (tools/live/offline-cross-scenarios.js `edge-move`). One
   * sum now, put to the same selection the swap makes, the way the tap
   * card's own check is (`sendShortfall`). */
  function meltNeed(w, pile, owed) {
    var n = Math.round(Number(owed) || 0);
    var bits = function (v) { return String(Math.max(0, v).toString(2)).split('1').length - 1; };
    var held = sumProofs(pile || []);
    var whole = swapFeeFor(w, pile || []);
    // the melt's own fee on the pieces cut for it: one per set bit, and four to spare
    var cutFee = w ? feeForInputs(w, bits(n) + 4) : 0;
    /* A wallet that cannot be asked what it would pick is given the plain
     * sum: the amount, the fee for swapping the whole pile, and the melt's
     * fee on the pieces cut for it (a stand-in pricing a mint the phone is not
     * on, 08s-send-all.js `saFeeWallet`, left it out: 1,028 sats left a pile
     * planned at 1,017, outside audit #2 NEW-H6). */
    if (!w || typeof w.selectProofsToSend !== 'function') {
      return { ok: held >= n + whole + cutFee, need: n + whole + cutFee, have: held, fee: whole + cutFee };
    }
    var out = n + cutFee;
    var can = false, spend = whole, asked = true;
    try {
      var sel = w.selectProofsToSend(pile || [], out, true);
      var picked = (sel && sel.send) || [];
      can = picked.length > 0 && sumProofs(picked) - swapFeeFor(w, picked) >= out;
      if (can) spend = swapFeeFor(w, picked);
    } catch (e) { asked = false; }
    if (!asked) return { ok: held >= n + whole + cutFee, need: n + whole + cutFee, have: held, fee: whole + cutFee };
    var need = can ? out + spend : Math.max(out + spend, held + 1);
    return { ok: can, need: need, have: held, fee: need - n };
  }

  /* Pieces of the pile that pay a swap's melt as they are, with no swap first.
   *
   * `pay` cuts the pile into exactly what the melt needs on every payment
   * (`w.send`, which always swaps in a seeded wallet), a whole round trip to
   * the mint before the payment itself. For a swap between units two cases
   * need no cut:
   *
   *  - exact pieces: pieces that come to the invoice, the reserve and this
   *    mint's fee on the pieces themselves (NUT-02), to the sat. The melt is
   *    the one the cut would have sent.
   *  - change on the melt: the pieces the cut would have spent,
   *    `w.selectProofsToSend` as the cut picks them, handed to the melt whole.
   *    What they come to over the melt's need comes back with the reserve's
   *    own change (NUT-08). Only at a mint that can be trusted to hand it
   *    back (`meltChangeTrusted`), only when every sum it can owe back fits
   *    the blank outputs that go with the melt (`meltChangeFits`), and never
   *    more over than the need itself, so a mint that kept what it owed could
   *    never take most of a balance in one payment.
   *
   * Every other Lightning payment takes the first case alone (`exactOnly`,
   * 16-sending.js `pay`): pieces of the pile that come to the invoice, the
   * reserve and their own fee to the sat go to the melt as they are, with no
   * split in front of it, a whole round trip over Tor (1.5 to 2.5 s) off the
   * payment. The melt is the very one the split would have sent: the same
   * reserve, the same blanks for its change, the same hold before it leaves
   * and the same counters reserved on it. Paying over the need is for a swap
   * alone, at a mint trusted with the change (P2-H5).
   *
   * Never past what the mint takes in one request (`mintArrayCap`). Returns
   * { path: 'exact' | 'change', send, keep, over } (`keep` the pile less
   * `send`, `over` what comes back beyond the reserve's change), or null: the
   * pile is cut as before. */
  function meltAsIs(w, pile, owed, quote, exactOnly) {
    var all = (pile || []).filter(function (p) { return p && p.secret && satsOf(p.amount) > 0; });
    if (!w || !all.length || !(owed > 0) || all.length !== (pile || []).length) return null;
    // a piece locked to a key goes to no melt as it is: it would need a signature the melt does not carry
    var stuck = lockedProofs(all);
    var have = stuck.length ? all.filter(function (p) { return stuck.indexOf(p) < 0; }) : all;
    if (!have.length) return null;
    var cap = mintArrayCap(w);
    var answer = function (path, send, over) {
      var out = {};
      send.forEach(function (p) { out[p.secret] = true; });
      return { path: path, send: send, keep: all.filter(function (p) { return !out[p.secret]; }), over: over };
    };
    var exact = exactPieces(w, have, owed);
    if (exact && exact.length && exact.length <= cap) return answer('exact', exact, 0);
    if (exactOnly) return null;
    if (typeof w.selectProofsToSend !== 'function' || !meltChangeTrusted(w)) return null;
    var picked = [];
    try { picked = (w.selectProofsToSend(have, owed, true) || {}).send || []; } catch (e) { picked = []; }
    if (!picked.length || picked.length > cap) return null;
    var fee = swapFeeFor(w, picked);
    if (!isFinite(fee)) return null;
    var over = sumProofs(picked) - fee - owed;
    if (over < 0) return null;
    if (over === 0) return answer('exact', picked, 0);
    if (over > owed) return null;
    // asked through FoxyWallet so a suite can stand in a library or mint whose blanks carry less
    if (!FoxyWallet._meltChangeFits(w, sumProofs(picked), satsOf(quote && quote.amount), satsOf(quote && quote.fee_reserve), fee)) return null;
    return answer('change', picked, over);
  }

  /* Whether a mint can be paid more than a melt needs and trusted to hand the
   * rest back as change. All three must hold:
   *
   *  - it says it does NUT-08 (`"8": {"supported": true}` in its info). A mint
   *    that does not ignores the blanks and keeps everything over the
   *    invoice.
   *  - it says it runs Nutshell or CDK (`version`, NUT-06). Both sign every
   *    blank they are sent, largest first, with all they owe back; that is
   *    read in their code, and NUT-08 does not require it of a mint, which
   *    may fill only the blanks the reserve alone would need and keep the
   *    rest without a word.
   *  - it has never kept part of such change before (`meltChangeShortAt`).
   *
   * Info that cannot be read answers no. */
  function meltChangeTrusted(w) {
    var info = null;
    try { info = w.getMintInfo(); } catch (e) { return false; }
    if (!info) return false;
    var nut8 = false;
    try { nut8 = !!(info.isSupported(8) || {}).supported; } catch (e) { nut8 = false; }
    if (!nut8) return false;
    var version = '';
    try { version = String(info.version || (info.cache && info.cache.version) || ''); } catch (e) { version = ''; }
    if (!/^(nutshell|cdk-mintd)\//i.test(version)) return false;
    return !meltChangeShortAt(mintOf(w));
  }

  /* Mints that once handed back less change than a melt paid over its need
   * was owed: in memory, and kept in storage so a launch does not forget. */
  var meltShortHere = {};
  function meltChangeShortAt(mint) {
    var m = canonicalMint(mint || '');
    if (!m) return true;
    if (meltShortHere[m]) return true;
    var all = load(K.meltShort, {});
    return !!(all && typeof all === 'object' && all[m]);
  }

  /* What came back from a melt paid with more than it needed, against what the
   * mint owed: the inputs, less the invoice, less their own input fee
   * (NUT-02). Nothing is taken off for routing: a swap's melt pays this
   * mint's own invoice, which Nutshell and CDK settle inside the melt at no
   * cost, handing back the whole reserve. Short of that, the mint kept some
   * of what it owed: said, and this mint is paid only exactly from then on.
   * The books still close, as the shortfall is in the payment's fee. True
   * when all came back. */
  function noteMeltChangeBack(w, mint, sent, amount, change, unit, quoteId) {
    var owedBack = sumProofs(sent || []) - satsOf(amount) - swapFeeFor(w, sent || []);
    var back = sumProofs(change || []);
    if (!(owedBack > 0) || back >= owedBack) return true;
    console.warn('[foxy] melt ' + String(quoteId || '').slice(0, 12) + '\u2026: the mint gave back '
      + formatAmount(back, unit) + ' of the ' + formatAmount(owedBack, unit) + ' it owed; '
      + 'from now on it is paid only what a melt needs');
    var m = canonicalMint(mint || '');
    if (!m) return false;
    meltShortHere[m] = true;
    var all = load(K.meltShort, {});
    if (!all || typeof all !== 'object') all = {};
    all[m] = Math.floor(Date.now() / 1000);
    save(K.meltShort, all);
    return false;
  }

  /* Can the mint hand back, in the melt's blank outputs, every sum it may
   * owe for these inputs?
   *
   * The blanks are cashu-ts's (4.13.1, `prepareMelt`, the count
   * `legacyChangeCount` mirrors and docs/MONEY.md §2 records):
   * max(ceil(log2(over)), 1) of them, `over` being the inputs less the
   * quote's amount. Each blank carries one piece of the mint's choosing:
   * Nutshell and CDK split what they owe into powers of two and fill the
   * blanks largest first, and what does not fit is kept by the mint
   * (NUT-08). So a sum fits when it has no more set bits than there are
   * blanks and no bit above the keyset's largest piece.
   *
   * What the mint owes is the inputs, less the amount, less their input fee
   * (NUT-02), less what routing cost: anything from nothing to the whole
   * reserve, so every one of those sums is asked about, and a keyset whose
   * largest piece cannot be read answers no. Past a few thousand sums, the
   * bound that holds for all of them at once: nothing below 2^blanks has
   * more set bits than that. */
  /** @param {number=} count the blanks, when not cashu-ts's own count (the suites) */
  function meltChangeFits(w, inputs, amount, reserve, inputFee, count) {
    var blanks = count === undefined ? legacyChangeCount(inputs - amount) : Math.floor(Number(count) || 0);
    var biggest = cardMaxPiece(w);
    var most = inputs - amount - inputFee;
    if (most === 0) return true;
    if (!(blanks > 0) || !(biggest > 0) || most < 0) return false;
    if (most >= 2 * biggest) return false;
    var least = Math.max(0, most - Math.max(0, reserve));
    if (most - least > 4096) return most < Math.pow(2, blanks);
    var bits = function (v) { var n = 0; while (v > 0) { n += v & 1; v = Math.floor(v / 2); } return n; };
    for (var c = least; c <= most; c++) if (bits(c) > blanks) return false;
    return true;
  }

  /* What is said of a payment the pile cannot cover. One sentence in one
   * place, for the confirmation that says it before SEND (`payNeed`) and for
   * the payment that refuses it (`pay`), so the two are never in different
   * words or at different figures. */
  function notEnoughWords(mn, unit) {
    var u = unitOf(unit) || 'sat';
    // in the unit being paid from: dollars are said as dollars, never as a number of sats
    if (u !== 'sat') {
      return 'Your balance isn\'t enough to cover the payment and its fee: this needs '
        + moneyWords(mn.need, u) + ' and you hold ' + moneyWords(mn.have, u) + '.';
    }
    return 'Your balance isn\'t enough to cover the payment and its fee: this needs '
      + mn.need + ' sats and you hold ' + mn.have + '.';
  }

  /* What a send of `want` sats finds at the connected mint, and whether it is
   * enough: the one sum `sendToken` refuses on and `sendShortfall` asks ahead
   * of it, so the screen that says no before the send and the send that says
   * no after it are never at different figures or in different words.
   *
   * The pile less any locked piece (nothing locked leaves in a token this
   * phone makes), and what this mint charges to swap that pile. Ecash that
   * arrived locked to this phone and waits for a swap counts where it can be
   * handed on as it is: with no route, and no lock asked for (`lockTo`).
   * `held` is all of that; `need` the amount and the fee; `why` is the
   * sentence (`notEnoughWords`, and a note of ecash taken at risk, which
   * cannot be spent) when `held` falls short, and empty when it does not. */
  /* `unit`: the pile it is sent from (sats when not named), and the kept
   * rows of that unit only. `waitingSats` is what those rows come to, in
   * that unit, whatever its name says. */
  function sendCover(w, want, lockTo, unit) {
    var u = unitOf(unit) || 'sat';
    var have = proofs(mintOf(w), u);
    var stuck = lockedProofs(have);
    if (stuck.length) have = have.filter(function (p) { return stuck.indexOf(p) < 0; });
    var fee = swapFeeFor(w, have);
    var waiting = (!lockTo && !routeOpen()) ? lockedPieces(u) : [];
    var waitingSats = waiting.reduce(function (n, r) { return n + (Math.round(amountOfRecord(r)) || 0); }, 0);
    var held = sumProofs(have) + waitingSats;
    var need = want + fee;
    return { have: have, stuck: stuck, fee: fee, waiting: waiting, waitingSats: waitingSats,
             held: held, need: need, short: held < need,
             why: held < need ? notEnoughWords({ need: need, have: held }, u) + (u === 'sat' ? FoxyWallet._atRiskNote() : '') : '' };
  }

  function dropQuoteRecord(found) {
    if (found.key === K.move) { dropMoveNote(found.entry.quote); return; }
    var gone = function (p) { return !(p && p.quote === found.entry.quote); };
    save(K.quotes, load(K.quotes, []).filter(gone));
    save(K.quotesOld, load(K.quotesOld, []).filter(gone));
  }

  /* ---- a swap whose answer was lost ---- */

  /* foxy.cashu.swaps: [{ id, kind, mint, unit, at, amount, outputs, expect | inputs }].
   *
   * kind is what the swap was for. receive, reclaim and import took proofs
   * from outside, and `expect` is what their outputs add up to; send (a token)
   * and split (a payment's) took proofs from the pile, which still holds those
   * inputs after a lost answer, and `inputs` names the proofs it was handed. */
  var SWAP_IN = { receive: true, reclaim: true, import: true };
  /* The swaps this page is itself waiting on, by record id. A record that is
   * not here was written by a page that is gone — the app was killed with the
   * swap at the mint — and nothing in this one will ever hear its answer. */
  var liveSwap = {};

  function loadSwaps() {
    var l = load(K.swaps, []);
    return Array.isArray(l) ? l.filter(function (r) { return r && r.id; }) : [];
  }

  /* A record is worth keeping when it names anything the mint may have signed:
   * counter ranges, or the written-down outputs of a locked send.
   *
   * It used to be ranges alone. A locked send reserves a counter only for its
   * change, so a send whose amount the pile can make exactly — which is the
   * common case, because `tidyChange` keeps small pieces on hand for it — had
   * no range, and the whole record was dropped on the floor with the locked
   * rows inside it. A lost answer then found nothing to restore from and the
   * entire payment was destroyed: 128 sats of 400, every time.
   *
   * mustSave, not save, for the same reason the rows exist at all: a locked
   * send has no seed to fall back on, so a record that does not land is a
   * payment that cannot be recovered. A refusal throws before the swap leaves,
   * which is the whole of W6.
   *
   * `before`: written before the request leaves (its ranges as they are
   * reserved, its locked outputs as they are made, its inputs as it goes).
   * Every such write is mustSave with `unsent`, ranges too: a refusal stops
   * the request (`swapGuard`, `onLabel`), and is said as nothing sent. The
   * ranges were written with `save`, whose refusal nothing read. After the
   * answer, a record that names no locked output is written as it was. */
  function writeSwap(rec, before) {
    var l = loadSwaps().filter(function (x) { return x.id !== rec.id; });
    var worth = (rec.outputs && rec.outputs.length) || (rec.locked && rec.locked.length);
    if (worth) l.push(rec);
    l = swapsCut(l);
    if (before) mustSave(K.swaps, l, true);
    else if (rec.locked && rec.locked.length) mustSave(K.swaps, l);
    else save(K.swaps, l);
  }
  /* The store keeps the newest SWAPS_KEPT records, and never cuts one that is the only road to money: a locked send's (its outputs
   * no seed rebuilds), one the mint said was spent before it gave its outputs back (`unrestored`), or a lost card's take-back
   * (`cardback-`). Fifty refused till payments pushed a take-back's record out, and its money with it. */
  var SWAPS_KEPT = 50;
  /* Nor one whose inputs are held for it (K.held): cut, nothing ever let them go, and they were held out of the balance for good
   * (neon MED-10). */
  function swapsCut(l) {
    var heldNow = null;
    try { heldNow = load(K.held, {}); } catch (e) { heldNow = {}; }
    var always = function (x) {
      return !!(x && ((x.locked && x.locked.length) || x.unrestored || /^cardback-/.test(String(x.into || ''))
        || (heldNow && x.id && Object.prototype.hasOwnProperty.call(heldNow, x.id))));
    };
    var others = l.filter(function (x) { return !always(x); });
    var drop = {};
    others.slice(0, Math.max(0, others.length - SWAPS_KEPT)).forEach(function (x) { drop[x.id] = true; });
    return l.filter(function (x) { return !drop[x.id]; });
  }

  /* When each of these was last asked about, so the sweep can space itself out.
   *
   * `recoverSwaps` walks every unresolved record over the one Tor circuit on
   * every connect and every resume, and a locked send's record is never
   * dropped — so a few of them become a fixed cost on every return to the
   * foreground, with whatever screen the person is on waiting behind it
   * (16.6 seconds in testing for one batch while a receive code
   * could not be drawn).
   *
   * Written before the walk rather than after, so a walk that never finishes —
   * backgrounded, circuit dropped — still counts. `save`, not `mustSave`: a
   * lost write here costs one extra sweep, which is the thing this is trying to
   * avoid rather than the money it is protecting.
   */
  function noteSwapTried(ids, whenS) {
    if (!ids || !ids.length) return;
    var want = {};
    ids.forEach(function (id) { want[id] = true; });
    var l = loadSwaps();
    var touched = false;
    l.forEach(function (r) {
      if (!want[r.id]) return;
      r.tried = (Number(r.tried) || 0) + 1;
      r.lastTry = whenS;
      touched = true;
    });
    if (touched) save(K.swaps, l);
  }

  /* The inputs of a swap whose answer was lost, out of the pile until the
   * mint says what became of them.
   *
   * They stayed in the pile: "the inputs a send or split spent are still in
   * the pile after its answer was lost", to be pruned once the outputs were
   * back. Between the two the wallet counted money it did not have, and
   * offline it paid five pieces to another phone of which the mint had
   * already spent one — refused as a whole, 192 sats stranded in a token
   * nobody will take. The full proofs are kept here,
   * keyed by the record, so that a swap the mint
   * never made gives them back and one it did drops them. */
  /* Only when the answer really was lost on the wire. A swap the wallet
   * itself refused before or after the request — a lock the mint cannot
   * make, a bad reply — leaves the pile as it was; it is only the mint having
   * possibly acted that puts the inputs in doubt. */
  function answerLost(e) {
    if (!e || mintRefused(e)) return false;
    /* A request that never left — the gate shut, Tor down, offline mode —
     * asked the mint nothing, so the inputs are exactly where they were.
     * "Foxy is not connected to Tor." matched /tor/ and held 16,384 sats out
     * of a balance for a swap the mint never saw. */
    if (neverSent(e)) return false;
    /* A 5xx is a server between here and the mint, or the mint itself, failing
     * after the request reached it: a 500 mid-swap, a 502 or 503 from a proxy
     * that may have passed it on, a 504 whose answer was lost on the way back.
     * Any of them may come after the mint did the work. (A 4xx, or a coded mint
     * error, is a refusal, and `mintRefused` has already said so above.) "The
     * mint answered 502." matched no word below, and the pieces stayed in the
     * pile, spendable, until a sweep. */
    var status = Number(e.status || (e.response && e.response.status)) || 0;
    if (status >= 500 && status < 600) return true;
    var m = String(e.message || e.detail || e);
    return LOST_ON_THE_WIRE.test(m);
  }
  /* What a request cut short on the wire is called by the phone's network
   * (URLSession), by a browser's fetch, by Tor, and by this page's own timers.
   * Specific phrases, not words: a bare /tor/ matched "storage", "history" and
   * "restore", and so any message that held one of those. */
  var LOST_ON_THE_WIRE = new RegExp([
    'network connection was lost', 'network ?error', 'networkerror', 'failed to fetch', 'fetch failed', 'load failed',
    'connection (was |has been )?(lost|reset|closed|dropped|interrupted|aborted)', 'private connection was rebuilt',
    'socket', 'econnreset', 'epipe', 'did not answer', 'timed out', 'timeout', 'no answer', 'aborted', 'aborterror',
    'over tor', 'tor circuit', 'circuit (was )?(closed|failed|destroyed)', 'stream (was )?(closed|failed|reset)',
    'the answer was lost', 'cancell?ed',
  ].join('|'), 'i');

  function holdInputs(rec, e) {
    if (e !== undefined && !answerLost(e)) return 0;
    /* Checked unspent as the Tor window closed (`topUpClosing`): the piece
     * stays in the pile, spendable with no connection, and the record stays
     * so the next connection asks the mint what became of the swap. */
    if (rec.freeInputs) {
      console.log('[foxy] ' + rec.kind + ': the mint had not taken the piece when Foxy was put away; it is kept spendable, and asked about on return');
      writeSwap(rec);
      return 0;
    }
    var secrets = {};
    (rec.inputs || []).forEach(function (p) { if (p && p.secret) secrets[p.secret] = true; });
    var at = rec.mint, unit = rec.unit || 'sat';
    // what this record kept out in memory is moved by this write, so it is read with the pile
    letIn(rec.id);
    var pile = proofs(at, unit);
    var take = pile.filter(function (p) { return p && secrets[p.secret]; });
    if (!take.length) return 0;
    var all = load(K.held, {});
    /* With what a held copy already has of them: a kill between the two writes below left them in both, and the next
     * launch finishes the move (`holdUnanswered`). */
    var both = take.slice();
    var prev = all[rec.id];
    if (prev && Array.isArray(prev.proofs)) {
      var inTake = {};
      take.forEach(function (p) { inTake[p.secret] = true; });
      prev.proofs.forEach(function (p) { if (p && p.secret && !inTake[p.secret]) both.push(p); });
    }
    all[rec.id] = { mint: at, unit: unit, proofs: both };
    /* A write refused here used to be the end of it: thrown to a caller that only said so, the pieces left in the pile,
     * counted and spendable with no route although the mint may have spent them (a pile merge's hundred). Kept out in
     * memory instead (`keepOut`), and held again from the record at the next launch. */
    try {
      mustSave(K.held, all);
    } catch (eHeld) {
      keepOut(rec, take);
      console.warn('[foxy] the held copy of a ' + rec.kind + ' swap\u2019s pieces could not be written (' + ((eHeld && eHeld.message) || eHeld)
        + '); they are kept out of the balance until the mint says, and held again at the next launch');
      return sumProofs(take);
    }
    try {
      setProofs(pile.filter(function (p) { return !(p && secrets[p.secret]); }), at, null, unit);
    } catch (ePile) {
      // held on disk and still in the pile: kept out here, and the next launch takes them out of the pile
      keepOut(rec, take);
    }
    var sats = sumProofs(take);
    console.warn('[foxy] ' + formatAmount(sats, unit) + ' of a ' + rec.kind
      + ' swap that never answered is held back until the mint says whether it was made');
    return sats;
  }

  /* `back` puts them in the pile again (the mint never made the swap); otherwise
   * they were spent and are let go. */
  /* Tokens kept after they were claimed, and change kept after it was handed
   * over, are for showing — and a token of a hundred pieces is ninety
   * kilobytes. The page's store is a few megabytes and everything Foxy
   * remembers shares it, so these are capped at half a million characters
   * (half a megabyte, as WebKit counts: `storeBytes`): past that the oldest
   * go first. It was a million and a half, which is more than half of what
   * WebKit allows the whole page, and the notes were the largest thing on the
   * phone whose store filled. Only ever `kept` and `changeToken`, which
   * are spent or safely locked to somebody else; never `token`, which may be
   * the only copy of money nobody has taken. Changes `all` in place.
   * `budget`: a smaller one, for a store short of room (`trimStore`). */
  var KEPT_TOKENS_TIGHT = 50000;
  function trimKeptTokens(all, budget) {
    var BUDGET = 500000;
    if (typeof budget === 'number' && budget >= 0 && budget < BUDGET) BUDGET = budget;
    var size = 0;
    var keys = Object.keys(all || {});
    keys.forEach(function (h) {
      var m = all[h] || {};
      size += (typeof m.kept === 'string' ? m.kept.length : 0)
            + (typeof m.changeToken === 'string' ? m.changeToken.length : 0);
    });
    for (var i = 0; i < keys.length && size > BUDGET; i++) {
      var m = all[keys[i]];
      if (!m) continue;
      if (typeof m.kept === 'string') { size -= m.kept.length; delete m.kept; }
      // change still owed is on `token` as well, and stays there
      if (size > BUDGET && typeof m.changeToken === 'string') { size -= m.changeToken.length; delete m.changeToken; }
    }
    return size;
  }

  /// Whether a swap record's inputs are being held back.
  function heldHas(id) {
    try { return !!load(K.held, {})[id]; } catch (e) { return false; }
  }

  /* The pile first, then the record: a pile that will not take them (full,
   * or pieces of another unit: `unitGuard`) throws with the record still
   * here, for the next pass. Only what the pile does not hold already goes
   * in, so a record whose drop was refused cannot put them back twice. */
  /* `skip`: secrets not to put back (spent some other way, `mergeByInputs`). */
  function releaseHeld(id, back, skip) {
    // what the record kept out in memory is the pile's again from here, as the held copy is
    letIn(id);
    var all = load(K.held, {});
    var h = all[id];
    if (!h) return;
    if (back && h.proofs && h.proofs.length) {
      var pile = proofs(h.mint, h.unit);
      var have = {};
      pile.forEach(function (p) { if (p && p.secret) have[p.secret] = true; });
      var add = h.proofs.filter(function (p) { return p && p.secret && !have[p.secret] && !(skip && skip[p.secret]); });
      if (add.length) setProofs(pile.concat(add), h.mint, null, h.unit);
      // a pile with money in it again is never under a mint hidden from the list (as `addProofs` does, SWP-H4)
      if (add.length && mintHidden(h.mint)) unhideMint(h.mint, true);
      console.log('[foxy] ' + formatAmount(sumProofs(h.proofs), h.unit || 'sat') + ' held back for a swap the mint never made is in the pile again');
    }
    all = load(K.held, {});
    delete all[id];
    mustSave(K.held, all);
  }

  /* ---- what a record still owes the store --------------------------------------------------------------------------
   *
   * A record the mint has answered for, whose last step was a write the store refused: the pieces that file it
   * (`fileFound`), or a pile merge's fee row (`mergeRow`). Kept here, in memory, so the next recovery tries that write
   * first and asks the mint nothing unless the store takes it (`_recoverSwapsOnce`). Asked again while the store stayed
   * full, the mint was asked every few seconds for the same answer, and each time it ended at the same refused write. A
   * relaunch forgets this, and the record is asked about once more from the start. */
  var storeOwed = /** @type {Object<string, {take?: Array<any>, fee?: number}>} */ ({});
  function oweFiling(rec, take) {
    if (rec && rec.id && Array.isArray(take) && take.length) storeOwed[rec.id] = { take: take.slice() };
  }
  /// What a record still owes the store, or null.
  function owedToStore(id) { return (id && storeOwed[id]) || null; }
  /* Of the answer a record remembers, the pieces nothing here holds yet: no pile, no payment holding them, the quarantine,
   * nor a token this wallet sent (`everyHeldProof`, `spokenForSecrets`). Something else may have filed some
   * since the store refused the write: a seed scan of the same words. Answers { whole, left }, or null when there is no
   * remembered answer or every piece of it is held already; the answer is then forgotten, and the record is asked about
   * as any other is. */
  function owedUnfiled(id) {
    var o = owedToStore(id);
    if (!o || !o.take) return null;
    var held = spokenForSecrets();
    everyHeldProof().forEach(function (p) { if (p && p.secret) held[p.secret] = true; });
    var left = o.take.filter(function (p) { return p && p.secret && !held[p.secret]; });
    if (!left.length) { delete storeOwed[id]; return null; }
    return { whole: o.take, left: left };
  }

  /* A cashier's till filed the change it made for card swap `id` (08d-till.js `tillCardBackFile`): every record of that swap says so
   * (`keeperBack.backFiled`), so a recovery that finds the card swap's row gone files it no second time (`tillBackSpecOf`). */
  function swapsBackFiled(id) {
    var l = loadSwaps(), hit = false;
    l.forEach(function (x) {
      if (x.keeperBack && x.keeperBack.id === id && !x.keeperBack.backFiled) { x.keeperBack = Object.assign({}, x.keeperBack, { backFiled: true }); hit = true; }
    });
    // (with the store's reserve: under a full store this flag is what a recovery reads, re-review of Build 32, F1)
    if (hit) mustSave(K.swaps, l, false, true);
  }
  function swapsSayBackFiled(id) {
    return loadSwaps().some(function (x) { return !!(x.keeperBack && x.keeperBack.id === id && x.keeperBack.backFiled); });
  }

  function dropSwap(id) {
    letIn(id);
    if (id) delete storeOwed[id];
    var l = loadSwaps();
    var left = l.filter(function (x) { return x.id !== id; });
    if (left.length !== l.length) save(K.swaps, left);
  }

  /* The entry a receive's or a reclaim's swap is written under when the recovery finds it: the entry it is for (`into`: a request's
   * or a card's row), else the entry's own name, named before the swap and written by the receive under it (`entry`, 19-bill-split.js
   * `entryHash`), else, for a record written before either was kept, one named after the record itself, so that the recovery that
   * finds it twice (killed between the entry and the record's drop) sees the entry and writes no second one. */
  function swapEntryHash(r) {
    if (r && typeof r.into === 'string' && r.into) return r.into;
    if (r && typeof r.entry === 'string' && r.entry) return r.entry;
    return (r && r.kind === 'reclaim' ? 'reclaim-' : 'token-') + String((r && r.id) || Date.now());
  }

  /* The records of one entry's swap (`into`) asked about now, whatever their turn (`recoverSwaps`). Resolves whether NUT-09 answered
   * for one of them (`emptyAt`, written by the recovery when it answered with nothing at the outputs) or the swap was found (its entry
   * written): { found, answered }. */
  function askSwapsInto(into) {
    var startS = Math.floor(Date.now() / 1000);
    var l = loadSwaps(), any = false;
    l.forEach(function (r) { if (r.into === into) { r.tried = 0; r.lastTry = 0; any = true; } });
    if (!any) return Promise.resolve({ found: txSeen(into), answered: false });
    save(K.swaps, l);
    return FoxyWallet.recoverSwaps().then(null, function () { return null; }).then(function () {
      return { found: txSeen(into), answered: loadSwaps().some(function (r) { return r.into === into && Number(r.emptyAt) >= startS; }) };
    });
  }
  // a record's mark that NUT-09 answered with nothing at its outputs, written in place
  function noteSwapEmpty(id, whenS) {
    var l = loadSwaps(), touched = false;
    l.forEach(function (r) { if (r.id === id) { r.emptyAt = whenS; touched = true; } });
    if (touched) save(K.swaps, l);
  }

  // the records the mint said were spent before they gave their outputs back, asked about now, whatever their turn
  function unrestoredAgain() {
    var l = loadSwaps(), any = false;
    l.forEach(function (r) { if (r.unrestored) { r.tried = 0; r.lastTry = 0; any = true; } });
    if (!any) return Promise.resolve();
    save(K.swaps, l);
    return FoxyWallet.recoverSwaps().then(function () {}, function () {});
  }

  // every record of a swap for one entry (`into`): a card's row whose swap is over one way or the other
  function dropSwapsInto(into) {
    if (!into) return;
    loadSwaps().filter(function (x) { return x.into === into; }).forEach(function (x) { dropSwap(x.id); });
  }

  function swapKept(id) {
    return loadSwaps().some(function (x) { return x.id === id; });
  }

  /* What a swap's outputs add up to, if the mint made it: a number, or null
   * when the record cannot say.
   *
   * A receive, reclaim or import wrote it when it started: the incoming
   * proofs less the mint's input fee on them (NUT-02), which is exactly what
   * cashu-ts asks the mint to sign. A send or split was handed the whole pile
   * and cashu-ts picked from it, so the number is worked out from the mint:
   * the pile proofs it now calls SPENT are the ones the swap took, and the
   * outputs are those less their fee — kept plus sent. An input spent some
   * other way makes the number too big, which refuses a match rather than
   * adding anything. Records written before this carry neither, and give
   * null. */
  /* A pile merge as well: it asked for exactly its `expect` (`mergePile`), and worked out again from the fee the mint
   * charges now, a fee changed between the request and its recovery matched nothing, and the merge the mint had made
   * was never finished, its sats held out of the balance for good. */
  function swapExpectation(w, rec) {
    if (SWAP_IN[rec.kind] || (rec.kind === 'merge' && rec.expect != null)) {
      var n = Number(rec.expect);
      return Promise.resolve(rec.expect != null && isFinite(n) ? n : null);
    }
    var ins = (Array.isArray(rec.inputs) ? rec.inputs : []).filter(function (p) { return p && p.secret; });
    if (!ins.length) return Promise.resolve(null);
    return statesOf(w, ins).then(function (states) {
      var taken = ins.filter(function (p, k) { return states[k] === 'SPENT'; });
      return taken.length ? sumProofs(taken) - swapFeeFor(w, taken) : 0;
    });
  }

  /* The restored proofs that are this swap's: all of them when their sum is
   * what the swap should have made, or the one range whose sum is; otherwise
   * null.
   *
   * There was no amount check. A record whose ranges pointed at another
   * operation's outputs — two answers lost in a row, a refusal the wallet did
   * not recognise as one — added whatever unspent proofs sat there: a token
   * already handed to someone, counted as balance again. A per-range match
   * still lets a record that also holds a stray range find its own. */
  function matchExpected(rows, live, want) {
    if (want == null || !(want > 0)) return null;
    if (sumProofs(live) === want) return live;
    var ok = {};
    live.forEach(function (p) { ok[p.secret] = true; });
    var hits = rows.map(function (r) {
      var seen = {};
      return r.proofs.filter(function (p) {
        if (!p || !ok[p.secret] || seen[p.secret]) return false;
        seen[p.secret] = true;
        return true;
      });
    }).filter(function (ps) { return ps.length && sumProofs(ps) === want; });
    return hits.length === 1 ? hits[0] : null;
  }

  /* What a swap record's ranges hold: { signed, live, take }. signed counts
   * every proof the mint had signed there; live is what the mint calls
   * UNSPENT and nothing here holds; take is the part of live that matches
   * what the swap should have made (matchExpected), and is the only thing
   * ever added — null when nothing matches. */
  /* A locked send's outputs, asked for by their blinded messages.
   *
   * NUT-09's restore takes outputs, not only the counter ranges `restoreRanges`
   * walks — which is what makes a P2PK output recoverable at all, since no
   * counter ever named it. Whole or nothing: a token missing one proof is not
   * the payment that was promised, and half a payment is worse than a refusal.
   * The proofs come back locked to the receiver, so this wallet cannot spend
   * them; what it can do is hand the token over, which is what a failed
   * delivery already offers (`payRequest`). */
  /* A NUT-09 restore by blinded messages (`outs`: what `mint.restore` takes), asked in the mint's own batch size where it is
   * under a hundred, as `restoreRanges` asks (BKP-M4): sent whole, a list over the mint's cap was refused whole, and the
   * payment or the card's change it was for was never found (review of lows-b, 4). One batch at a time; the answers are
   * joined in order, each batch's outputs beside its own signatures. */
  function restoreOutputs(w, outs, label) {
    var step = Math.max(1, Math.min(100, mintArrayCap(w)));
    var all = /** @type {{ outputs: any[], signatures: any[] }} */ ({ outputs: [], signatures: [] });
    var chain = Promise.resolve();
    for (var i = 0; i < outs.length; i += step) {
      (function (part) {
        chain = chain.then(function () {
          return withTimeout(Promise.resolve(w.mint.restore({ outputs: part })), 30000, label).then(function (res) {
            var back = (res && res.outputs) || [], sigs = (res && res.signatures) || [];
            // a batch whose two lists do not pair is kept to the pairs it has, so no signature is read against another output
            var n = Math.min(back.length, sigs.length);
            all.outputs = all.outputs.concat(back.slice(0, n));
            all.signatures = all.signatures.concat(sigs.slice(0, n));
          });
        });
      })(outs.slice(i, i + step));
    }
    return chain.then(function () { return all; });
  }

  function restoreLocked(w, rec) {
    var rows = (rec && Array.isArray(rec.locked) ? rec.locked : []).filter(function (r) {
      return r && r.B_ && r.id && r.secret && r.r && satsOf(r.amount) > 0;
    });
    var C = window.CashuTS;
    if (!rows.length || !w || !w.mint || typeof w.mint.restore !== 'function'
        || !C || !C.Amount || !C.OutputData) return Promise.resolve(null);
    var outs = rows.map(function (r) {
      return { amount: C.Amount.from(r.amount), B_: r.B_, id: r.id };
    });
    return restoreOutputs(w, outs, 'the locked restore')
      .then(function (res) {
        var sigs = (res && res.signatures) || [];
        var back = (res && res.outputs) || [];
        /* Whole means every one of ours, not merely as many as we asked for.
         * A mint that answers with one output repeated passes a count test,
         * every lookup below succeeds, and the same proof is built again and
         * again — a 21-sat payment handed over as a 48-sat token holding one
         * 16-sat proof three times. Sets, not lengths. */
        /* (`B_` compared lower-cased: hex, and a mint that answers it in upper case is answering about the same output; outside
         * review of Build 32, L3) */
        var seen = {};
        back.forEach(function (o) { if (o && o.B_) seen[String(o.B_).toLowerCase()] = true; });
        if (sigs.length !== rows.length || back.length !== rows.length
            || Object.keys(seen).length !== rows.length
            || !rows.every(function (r) { return seen[String(r.B_).toLowerCase()]; })) {
          console.warn('[foxy] lost locked send: the mint signed', sigs.length, 'of', rows.length,
                       'outputs — not a whole payment, so nothing is rebuilt');
          return null;
        }
        /* Paired by blinded message, not by position: the mint answers with
         * the outputs it matched and nothing says the order is ours. */
        var byB = {};
        rows.forEach(function (r) { byB[String(r.B_).toLowerCase()] = r; });
        var proofs = [];
        for (var i = 0; i < back.length; i++) {
          var row = byB[String(back[i] && back[i].B_).toLowerCase()];
          if (!row) return null;
          try { proofs.push(lockedOutput(row).toProof(sigs[i], w.keysetForSignature(sigs[i].id))); }
          catch (e) {
            console.warn('[foxy] lost locked send: an output would not rebuild —', e && e.message);
            return null;
          }
        }
        return proofs.length === rows.length ? proofs : null;
      }, function (e) {
        console.warn('[foxy] lost locked send: the mint would not say what it signed —', e && e.message);
        return null;
      });
  }

  /* Did the mint sign any of these locked outputs (NUT-09)? true or false when it answered, a rejection when it could not be
   * asked. Random outputs no other request names: one of them signed says this request was processed. Only after an "already
   * signed" answer to a locked send whose inputs' states could not be had (`signedCheck` in `swapGuard`). */
  function lockedSeen(w, rows) {
    var mine = (Array.isArray(rows) ? rows : []).filter(function (r) { return r && r.B_ && r.id && satsOf(r.amount) > 0; });
    var C = window.CashuTS;
    if (!mine.length || !w || !w.mint || typeof w.mint.restore !== 'function' || !C || !C.Amount) {
      return Promise.reject(new Error('no locked outputs to ask about'));
    }
    var ours = {};
    mine.forEach(function (r) { ours[String(r.B_).toLowerCase()] = true; });
    var outs = mine.map(function (r) { return { amount: C.Amount.from(r.amount), B_: r.B_, id: r.id }; });
    return restoreOutputs(w, outs, 'the locked lookup').then(function (res) {
      return ((res && res.outputs) || []).some(function (o) { return o && o.B_ && ours[String(o.B_).toLowerCase()]; });
    });
  }

  /* A locked send's payment, looked for in each attempt's outputs: the last attempt's (`locked`, its change at `outputs`), then
   * any earlier one set aside when it was sent again (`earlier`, `signedCheck`): a states answer that was wrong (a replica
   * behind) sent it again on new outputs, and the outputs the mint had signed were written over (review of 59bb80b1, H).
   * Resolves { send, outputs } for the attempt found whole, or null. The earlier ones are asked only when there are any. */
  function restoreLockedAny(w, rec) {
    var groups = [{ locked: rec && rec.locked, outputs: rec && rec.outputs }]
      .concat((rec && Array.isArray(rec.earlier) ? rec.earlier : []));
    return groups.reduce(function (chain, g) {
      return chain.then(function (hit) {
        if (hit || !g || !Array.isArray(g.locked) || !g.locked.length) return hit;
        return restoreLocked(w, { locked: g.locked }).then(function (made) {
          return made ? { send: made, outputs: Array.isArray(g.outputs) ? g.outputs : [] } : null;
        });
      });
    }, Promise.resolve(/** @type {any} */ (null)));
  }

  /* A swap record's counters as a log line says them: the keyset, where they start and how many. Never its `free` outputs, whose
   * secrets and blinding factors are the money itself (review of Build 32, H1). */
  function countersSaid(outputs) {
    return JSON.stringify((Array.isArray(outputs) ? outputs : []).map(function (o) {
      return o ? { keysetId: o.keysetId, start: o.start, count: o.count } : o;
    }));
  }

  /* A card's payment at a cashier's till that made the card's change in the same swap (08d-till.js `tillCardBackFile`, the record's
   * `keeperBack`): those outputs are the card's, locked to it, which this phone can never spend. Once they are filed for the card they
   * may be on the card and spent, and they are no part of what the keeper's half is matched against: the price alone is. Filed before
   * the keeper's price, and the outbox's write then refused (a store full), the record kept asking for price and change, and once the
   * card had spent its change it matched nothing again, and the keeper's price was never filed (review of Build 32, H1). Not by the
   * flags alone, which the same full store may refuse (re-review F1): the change counts as filed where a flag says so, where its owed
   * row (`tb-`) is there, or where any of its outputs is not among what is unspent and unheld (`live`): spent, which only the card can
   * have done. Answers { secrets, amount, filed } to take out, or null where the record names no such change. */
  function keeperBackOf(rec) {
    var kb = rec && rec.forKeeper ? rec.keeperBack : null;
    if (!kb || !kb.id || !(Number(kb.n) > 0)) return null;
    var spec = tillBackSpecOf(rec);
    if (!spec) return null;
    var list = tillBackSecrets(spec);
    if (!list.length) return null;
    var secrets = /** @type {Object<string, boolean>} */ ({});
    list.forEach(function (h) { secrets[h] = true; });
    var owedIds = ['tb-' + String(kb.id), 'tb-' + String(spec.fp || spec.id || '')];
    var filed = !!kb.backFiled || !!(spec.keeper && spec.keeper.backFiled) || swapsSayBackFiled(String(kb.id))
      || cardStore(CARD_OWED).some(function (x) { return !!(x && x.tillBack && owedIds.indexOf(String(x.id)) >= 0); });
    return { secrets: secrets, n: list.length, amount: Math.max(0, Math.round(satsOf(kb.amount) || 0)), filed: filed };
  }
  function keeperBackCutFrom(cut, list) {
    return (list || []).filter(function (p) { return !(p && typeof p.secret === 'string' && cut.secrets[tillSecretHex(p.secret)]); });
  }

  function restoreSwap(w, rec) {
    var unit = rec.unit || 'sat';
    return restoreRanges(w, rec.outputs, 'the swap restore', 1000).then(function (rows) {
      var back = keeperBackOf(rec);
      var found = [];
      rows.forEach(function (r) { found = found.concat(r.proofs); });
      if (!found.length) return { signed: 0, live: [], take: null };
      return liveUnheld(w, found).then(/** @returns {*} */ function (live) {
        /* (the card's change, filed or spent by the card: out of what is matched, `keeperBackOf`; `signed` still counts it) */
        var signedN = found.length;
        var cut = null;
        if (back) {
          var liveHex = /** @type {Object<string, boolean>} */ ({}), seen = 0;
          live.forEach(function (p) { if (p && typeof p.secret === 'string') liveHex[tillSecretHex(p.secret)] = true; });
          Object.keys(back.secrets).forEach(function (h) { if (liveHex[h]) seen += 1; });
          if (back.filed || seen < back.n) cut = back;
        }
        if (cut) {
          var c0 = cut;
          rows = rows.map(function (r) { return Object.assign({}, r, { proofs: keeperBackCutFrom(c0, r.proofs) }); });
          found = keeperBackCutFrom(c0, found);
          live = keeperBackCutFrom(c0, live);
        }
        /* (`found`: what is signed at its counters, for a recovery that asks whether it is already in the pile; and the ranges,
         * `rows`: a receive found filed here already is matched against them, `recoverSwaps`) */
        if (!live.length) return { signed: signedN, live: live, take: null, found: found, rows: rows };
        return swapExpectation(w, rec).then(function (want) {
          if (cut && want != null) want = want - cut.amount;
          var take = matchExpected(rows, live, want);
          if (take) {
            console.log('[foxy] lost ' + rec.kind + ' swap: restored', formatAmount(sumProofs(take), unit),
              'from counters', countersSaid(rec.outputs));
          } else {
            console.warn('[foxy] lost ' + rec.kind + ' swap: its counters hold ' + formatAmount(sumProofs(live), unit) +
              ' unspent, ' + (want == null ? 'and the record has no amount to check it against'
                : 'not the ' + formatAmount(Math.max(0, want), unit) + ' the swap would have made') +
              ' — nothing added, the record kept; a seed restore finds what is this wallet’s. Counters',
              countersSaid(rec.outputs));
          }
          return { signed: signedN, live: live, take: take, want: want };
        });
      });
    });
  }

  /* The inputs a send or split spent are still in the pile after its answer
   * was lost. Once its outputs are back, the mint is asked about the pile and
   * the SPENT proofs this seed can rebuild are removed — what reconcile would
   * do on its next pass, done now so the balance is not counted twice until
   * then. Imported ones are left for reconcile, which sets them aside. */
  /// A top-up swap's fee, charged to the newest settled payment at that mint
  /// (its card then shows the full cost), or kept in the per-mint tally when
  /// no payment is there to carry it.
  /* The same for a Lightning payment that never left. The pile is split into
   * exactly what the melt needs before the melt is asked for, and that swap
   * costs this mint's fee whatever becomes of the payment: a melt that did
   * not go gave its pieces back and left a sat or two gone, on no entry
   * (tools/live/tap-scenarios.js F11). It is a fee the mint was
   * paid for a swap that was nobody's payment, which is exactly what this
   * tally is for. */
  function chargeUnsentFee(at, fee) {
    fee = Math.round(Number(fee) || 0);
    if (!(fee > 0)) return;
    console.log('[foxy] a payment that did not go through still cost ' + fee + ' sat(s) to prepare at this mint');
    chargeTopUpFee(at, fee);
  }

  function chargeTopUpFee(at, fee) {
    var here = canonicalMint(at);
    var list = load(K.log, []);
    var row = null;
    for (var i = 0; i < list.length; i++) {
      var e = list[i];
      if (!e || !e.hash || e.failed || e.state === 'failed') continue;
      if (e.unit && e.unit !== 'sat') continue;
      if (e.mint && canonicalMint(e.mint) !== here) continue;
      if (!(Number(e.sats) > 0) || !(e.dir === 'in' || e.dir === 'out')) continue;
      row = e;
      break;
    }
    if (row) {
      var fields = { feeSats: (Number(row.feeSats) || 0) + fee, topUpFee: (Number(row.topUpFee) || 0) + fee };
      if (row.dir === 'in') fields.sats = Math.max(0, Math.round(Number(row.sats)) - fee);
      amendTx(row.hash, fields);
      console.log('[foxy] small change: ' + fee + ' sat(s) of fee, charged to the payment before it');
      return;
    }
    try {
      var fees = load(K.topUpFees, {});
      fees[at] = (Number(fees[at]) || 0) + fee;
      save(K.topUpFees, fees);
    } catch (x) {}
  }

  /* What merging a pile cost (`mergePile`): a history row of its own, out, for
   * the fee alone, under the merge's own record id. Written once whichever
   * road finishes the merge (its answer, a lost answer found, the next
   * connect's recovery): a row already there under that id is left as it is.
   * A merge that cost nothing has no row; nothing moved. */
  /* Answers whether the books are right now: true with no fee, with its row there already, or with the row written; false
   * when the store would not take it, and the record is then kept so the next recovery writes it (`mergeByInputs`). */
  function mergeRow(rec, fee) {
    fee = Math.round(Number(fee) || 0);
    if (!rec || !rec.id || !(fee > 0)) return true;
    var hash = 'merge-' + rec.id;
    if (txSeen(hash)) { delete storeOwed[rec.id]; return true; }
    var unit = unitOf(rec.unit) || 'sat';
    var at = canonicalMint(rec.mint || '');
    logTx(unit === 'sat'
      ? { dir: 'out', sats: 0, feeSats: fee, settled: true, state: 'success', mint: at, memo: 'merge', hash: hash }
      : { dir: 'out', unit: unit, amount: 0, feeAmount: fee, sats: 0, feeSats: 0, settled: true, state: 'success',
          mint: at, memo: 'merge', hash: hash });
    if (!txSeen(hash)) {
      console.warn('[foxy] pile merged: its fee\u2019s row could not be written; its record stays for the next recovery to write it');
      storeOwed[rec.id] = { fee: fee };
      return false;
    }
    delete storeOwed[rec.id];
    console.log('[foxy] pile merged: ' + formatAmount(fee, unit) + ' of fee, on a history row of its own');
    return true;
  }

  /* A pile merge whose outputs were not found as it would have made them: the mint is asked what became of its inputs
   * (NUT-07, which reads and changes nothing), and the record is settled on that word alone. Resolves 'made', 'never'
   * or 'kept'.
   *
   * It was settled on its counters alone. Counters the mint had signed for this wallet's words before (a restore, the
   * same words on a second phone), with nothing unspent there, were taken for a merge answered and filed, and its inputs
   * were dropped from the pile: 752,632 sats the mint still called unspent, gone with no row. And where the pieces
   * signed there were somebody else's and unspent, the record was kept for good with the inputs held behind it.
   *
   * A swap spends all of its inputs or none. Every one SPENT: the merge was made. `filed` says its outputs are in the
   * pile already (nothing unspent and unheld at its counters), and then the inputs go, its row is written and the
   * record with it; otherwise it is left for the counters to settle. Any UNSPENT: the mint did not make it, and a
   * request still on its way would be refused, its outputs being signed already. The unspent pieces go back to the
   * pile, any spent some other way go, and the record goes. Anything else (PENDING, no answer): kept, and asked again. */
  /** @returns {Promise<string>} */
  function mergeByInputs(w, rec, filed) {
    var ins = (Array.isArray(rec.inputs) ? rec.inputs : []).filter(function (p) { return p && p.secret; });
    if (!ins.length) return Promise.resolve('kept');
    return statesOf(w, ins).then(function (states) {
      if (states.length !== ins.length) return 'kept';
      var spent = /** @type {Object<string, boolean>} */ ({}), nSpent = 0, nUnspent = 0;
      ins.forEach(function (p, k) {
        if (states[k] === 'SPENT') { spent[p.secret] = true; nSpent += 1; }
        else if (states[k] === 'UNSPENT') nUnspent += 1;
      });
      if (nSpent + nUnspent !== ins.length) return 'kept';
      if (!nUnspent) {
        if (!filed) return 'kept';
        dropInputsOf(rec);
        releaseHeld(rec.id, false);
        if (rec.expect != null && !mergeRow(rec, satsOf(rec.amount) - Math.round(Number(rec.expect) || 0))) return 'kept';
        dropSwap(rec.id);
        return 'made';
      }
      if (nSpent) dropInputsOf(rec, spent);
      releaseHeld(rec.id, true, spent);
      dropSwap(rec.id);
      console.log('[foxy] a pile merge the mint did not make: ' + nUnspent + ' of its ' + ins.length
        + ' pieces are unspent and back in the balance' + (nSpent ? ', ' + nSpent + ' spent some other way are let go' : ''));
      return 'never';
    });
  }

  /* A swap of any other kind ended by the mint's word on what it holds back, not by its counters alone (neon HIGH-01). Its
   * counters found only spent pieces, which says nothing of whether this swap made them: counters signed before for these
   * words (a restore, a second phone on the same words) look the same. Asked about, the inputs held for it tell: all spent,
   * the swap was made and they go as before (answers 'spent', for the caller to end the record); any unspent, the mint never
   * made it, so the unspent are back in the pile, those spent some other way let go, and the record ended ('never'); no
   * clear answer keeps the record and its hold ('kept'). With nothing held there is nothing to lose: 'spent' at once. Before
   * this, only a merge was asked (`mergeByInputs`), and every other kind's held inputs were dropped as spent. */
  function swapByInputs(w, rec) {
    var h = rec && rec.id ? load(K.held, {})[rec.id] : null;
    var ins = (h && Array.isArray(h.proofs) ? h.proofs : []).filter(function (p) { return p && p.secret; });
    if (!ins.length) return Promise.resolve('spent');
    return statesOf(w, ins).then(function (states) {
      if (states.length !== ins.length) return 'kept';
      var spent = /** @type {Object<string, boolean>} */ (Object.create(null)), nSpent = 0, nUnspent = 0;
      ins.forEach(function (p, k) {
        if (states[k] === 'SPENT') { spent[p.secret] = true; nSpent += 1; }
        else if (states[k] === 'UNSPENT') nUnspent += 1;
      });
      if (nSpent + nUnspent !== ins.length) return 'kept';
      if (!nUnspent) return 'spent';
      if (nSpent) dropInputsOf(rec, spent);
      releaseHeld(rec.id, true, spent);
      dropSwap(rec.id);
      console.log('[foxy] a ' + rec.kind + ' swap the mint did not make: ' + nUnspent + ' of its ' + ins.length
        + ' pieces are unspent and back in the balance' + (nSpent ? ', ' + nSpent + ' spent some other way are let go' : ''));
      return 'never';
    }, function () { return 'kept'; });
  }

  /* Change that was made, settled against what was left over to make it from.
   *
   * The rule: the receiver keeps exactly what it asked
   * for, and the payer who paid over carries the cost of getting the
   * difference back. So the change is cut to what is left over LESS what it
   * costs to make and to take (`changeFor`), and normally the two sides of
   * that sum meet: what left the pile for the change is exactly what was
   * left over, and the payment's entry stands at what was asked.
   *
   * The cost is worked out before the swap and the swap is cashu-ts's to
   * shape, so it can land a sat either side. Whichever way, the entry is
   * what stayed on this phone and nothing else: `changeFee` when making it
   * cost more than was allowed for, `changeDust` when it cost less.
   *
   * Before this the whole cost was the receiver's: a request for 100 paid
   * with 128 left it 98, and one for 700 left it 698, at a mint charging
   * 150 ppk (tools/live/tap-scenarios.js 2b). And before that it was on no
   * entry at all. */
  function settleChangeMade(hash, owed, made) {
    if (!hash) return;
    var left = Math.round(Number(owed) || 0)
      - Math.round(Number(made && made.sats) || 0) - Math.round(Number(made && made.fee) || 0);
    try {
      var row = load(K.log, []).filter(function (e) { return e && e.hash === hash; })[0];
      if (!row) return;
      // in the entry's own unit: `sats` and `feeSats` on a sat entry, `amount` and `feeAmount` on any other
      var ru = recordUnit(row);
      var amtKey = ru === 'sat' ? 'sats' : 'amount', feeKey = ru === 'sat' ? 'feeSats' : 'feeAmount';
      var fields = /** @type {any} */ ({ changeCost: Math.max(0, Math.round(Number(owed) || 0) - Math.round(Number(made && made.back) || 0)) });
      if (left < 0) {
        fields[feeKey] = (Number(row[feeKey]) || 0) - left;
        fields.changeFee = (Number(row.changeFee) || 0) - left;
        fields[amtKey] = Math.max(0, Math.round(Number(row[amtKey])) + left);
        console.log('[foxy] making that change cost ' + (-left) + ' ' + (ru === 'sat' ? 'sat(s)' : ru + ' unit(s)') + ' more than was allowed for, on the payment it belongs to');
      } else if (left > 0) {
        fields.changeDust = (Number(row.changeDust) || 0) + left;
        fields[amtKey] = Math.round(Number(row[amtKey])) + left;
        console.log('[foxy] making that change cost ' + left + ' ' + (ru === 'sat' ? 'sat(s)' : ru + ' unit(s)') + ' less than was allowed for; they stay with the payment');
      }
      amendTx(hash, fields);
    } catch (e) { console.warn('[foxy] the change could not be settled on its entry:', e && e.message); }
  }

  /* Out of the balance at launch: what went into a locked send nobody heard
   * back from.
   *
   * A page that loses an answer holds the swap's inputs back itself
   * (`holdInputs`, in the guard's own catch). A page that was KILLED with the
   * swap at the mint never got that far: its record is on disk and the pieces
   * are still in the pile, counted, although the mint may have spent them —
   * 303 sats of a 300-sat payment shown as held and already gone, and 512
   * where one large piece went in (tools/live/tap-scenarios.js F3).
   * Held here instead, as the app opens, with or without a
   * route, until `recoverSwaps` has the mint's word on it. Only locked sends:
   * theirs is the swap where the value leaves, so theirs are the pieces that
   * must not be shown or spent on a guess. And pile merges, below.
   *
   * Every mint the phone holds pieces at, not only the one it connects to
   * (`at`, kept for the callers): a locked send cut short at another mint
   * left its pieces in that mint's pile, spendable from there (a payment
   * from it, a card loaded from it) while the mint may have spent them.
   * Each record's pieces are taken from its own mint's pile (`holdInputs`),
   * and `recoverSwaps` asks each mint about them, the away ones with a
   * wallet made for them. */
  function holdUnanswered(at) {
    var sats = 0;
    var mints = {};
    if (at) mints[canonicalMint(at)] = true;
    loadSwaps().forEach(function (r) { if (r && r.mint) mints[canonicalMint(r.mint)] = true; });
    // a send that finished, all but its record's drop, holds nothing back (`swapFinished`)
    Object.keys(mints).forEach(function (m) { dropFinishedSwaps(m); });
    loadSwaps().forEach(function (r) {
      if (!r || !r.mint || liveSwap[r.id]) return;
      /* And a pile merge's (`mergePile`): hundreds of pieces the mint may have spent, which a phone with no route would
       * otherwise hand over as payment. They are pieces beyond the change pool, so exact change offline is not short. */
      var merge = r.kind === 'merge';
      /* A merge whose record says its request never left (`leaving` false: the write made as it leaves was refused,
       * so the gate stopped it) holds nothing: none of its pieces can have reached the mint. A record with no mark at
       * all is held, as an older build's is. */
      if (merge && r.leaving === false) return;
      if (!merge && (r.kind !== 'send' || !(r.locked && r.locked.length))) return;
      /* A held copy is not enough: a kill between its write and the pile's left the pieces in both, and skipped here they
       * stayed in the pile to be spent with no route. `holdInputs` takes only what the pile still has. */
      if (r.freeInputs) return;
      sats += holdInputs(r);
    });
    return sats;
  }

  /* A locked send whose answer never came, asked about from its record alone.
   *
   * Resolves { state }: 'made' with the payment (`send`) and its change, when
   * the mint had signed it; 'never' when the mint says the pieces that went
   * in are unspent, so nothing happened and they are back in the pile;
   * 'kept' when it cannot be settled yet and the record stays as it is.
   *
   * `recoverSwaps` used to hand these to `restoreSwap`, which walks counter
   * ranges and nothing else. A locked payment has no counter — its outputs
   * are written down in the record as they are made — so the payment itself
   * was never looked for: with exact pieces in and no change the record had
   * no range at all, the mint was asked nothing, and after two minutes the
   * record was dropped as "never made by the mint" with the only copy of the
   * payment inside it. The live page already knew how (`restoreLocked`, in
   * the guard); this is the same question put after a relaunch. */
  /* How far apart the two settles that let a locked payment go as never made must be (`unspentAt`): another walk, not the same. */
  var UNSPENT_APART_MS = 2000;
  /* The same marks, kept in memory as well: a mark the store refuses to write (store full) is lost with the walk's copy of the record,
   * and two settles never lined up while the store refused, the pieces held all that time (review of b32/ext2-lost, F3). */
  var unspentMarks = /** @type {Object<string, number>} */ ({});
  /* A record's mark (`unspentAt`), first written down now: on the record, and here too. */
  function markUnspent(rec) {
    var now = Date.now();
    rec.unspentAt = now;
    unspentMarks[rec.id] = now;
    try { if (swapKept(rec.id)) writeSwap(rec); }
    catch (xU) { console.warn('[foxy] a locked payment\u2019s mark could not be written (' + ((xU && xU.message) || xU) + '); kept in memory'); }
  }
  /** @returns {Promise<any>} */
  function finishLockedSend(w, rec) {
    var ins = (Array.isArray(rec.inputs) ? rec.inputs : []).filter(function (p) { return p && p.secret; });
    return restoreLockedAny(w, rec).then(function (hit) {
      var made = hit ? hit.send : null;
      if (!made) {
        /* Not signed, or not whole, or the mint would not say. Whether the
         * swap happened is the inputs' to tell: all unspent means the mint
         * never made it. Anything else and the record is the only thing that
         * can still rebuild the payment, so it is never dropped on its age. */
        if (!ins.length) return { state: 'kept' };
        return statesOf(w, ins).then(function (states) {
          var whole = states.length === ins.length;
          var unspent = whole && states.every(function (st) { return st === 'UNSPENT'; });
          var pending = !whole || states.some(function (st) { return st === 'PENDING'; });
          /* Only 'SPENT' counts as spent: a state missing or unknown ('', or anything not UNSPENT, SPENT or PENDING) keeps the
           * record and removes nothing (review of 577b0add, LOW: a live piece dropped from the pile on a short answer). */
          var unknown = !whole || states.some(function (st) { return st !== 'UNSPENT' && st !== 'SPENT' && st !== 'PENDING'; });
          var spent = /** @type {Object<string, boolean>} */ ({});
          var someUnspent = false;
          ins.forEach(function (p, i) { if (states[i] === 'UNSPENT') someUnspent = true; else if (states[i] === 'SPENT') spent[p.secret] = true; });
          /* All unspent, and the payment not found: the same two answers a mint reading from a replica behind gives for a send it
           * made (an empty NUT-09, every piece UNSPENT). Once is not the end of it: the record is marked (`unspentAt`) and kept with
           * its pieces held, and a later settle that hears both again lets it go (the next walk, at least UNSPENT_APART_MS on). An
           * honest mint answers the same then, and the pieces come back a few seconds later; a replica behind has caught up, and
           * the payment is found. (Beyond the outside review of Build 32: a locked send with no answer, one empty lookup and one
           * all-UNSPENT answer at its first settle, was dropped with the payment the mint had made.) */
          var markedAt = Number(rec.unspentAt) || Number(unspentMarks[rec.id]) || 0;
          /* A mark in the future (written by a clock that ran fast, put right since) is no mark: taken as this settle's, the first,
           * or the pieces stayed held until the clock caught up with it, a day for a clock a day fast (review of b32/ext2-lost, F1) */
          if (unspent && markedAt > Date.now()) markedAt = 0;
          if (unspent && !(markedAt > 0 && Date.now() - markedAt >= UNSPENT_APART_MS)) {
            if (!markedAt) markUnspent(rec);
            console.warn('[foxy] a locked payment that never answered is not found and its pieces are unspent; kept, and asked again at the next settle');
            return { state: 'kept' };
          }
          if (unspent) {
            // the pieces back first, then the record: a refused write leaves the record, never pieces held with none (STR-H9)
            releaseHeld(rec.id, true);
            dropSwap(rec.id);
            delete unspentMarks[rec.id];
            console.log('[foxy] a locked payment that never answered was never made by the mint: its pieces are unspent and back in the balance');
            return { state: 'never' };
          }
          /* Some unspent and none pending: a swap is all or nothing, so this one was never made, and the spent pieces were
           * spent some other way (a stale piece in the pile). The unspent ones back, the spent ones out of the pile and the
           * hold, then the record (review of 727cd72f, MEDIUM: the unspent piece was held for good). */
          if (!pending && !unknown && someUnspent) {
            releaseHeld(rec.id, true, spent);
            dropInputsOf(rec, spent);
            dropSwap(rec.id);
            console.log('[foxy] a locked payment that never answered was never made by the mint: some of its pieces were spent elsewhere and are let go; the rest are back in the balance');
            return { state: 'never' };
          }
          /* All spent: kept, never ended on the mint's word that it signed none of the outputs. One empty restore (a replica
           * behind, a proxy's 200, a restore that misses a keyset) ended a payment the mint had made, and it was gone (review of
           * 577b0add, HIGH). */
          console.warn('[foxy] a locked payment the mint took the pieces for could not be rebuilt yet; its record is kept');
          return { state: 'kept' };
        });
      }
      return restoreRanges(w, hit.outputs, 'the locked send\u2019s change', 1000).then(function (rows) {
        var found = [];
        rows.forEach(function (r) { found = found.concat(r.proofs); });
        var ranges = /** @type {Array<any>} */ (hit.outputs || []);
        var wanted = ranges.reduce(function (n, r) { return n + Math.min(1000, Number(r && r.count) || 0); }, 0);
        // both halves or neither, as in the guard: the payment without all of its change is not written (L3, as `findLocked`)
        if (wanted > 0 && found.length < wanted) {
          console.warn('[foxy] a locked payment is back but its change is not; nothing is written and the record is kept');
          return { state: 'kept' };
        }
        return (found.length ? liveUnheld(w, found) : Promise.resolve([])).then(function (change) {
          return { state: 'made', send: made, change: change };
        });
      });
    });
  }

  /* The payment a relaunch rebuilt, written down as `sendToken` would have.
   *
   * The pile first — the change in, the spent pieces out, held or not — then
   * the payment on its entry, and the record last, so a write that fails
   * leaves the record to try again. The entry's id comes from the record's,
   * so a second pass amends it instead of adding another.
   *
   * It was never handed over: the page that made it died before it had the
   * token. So it goes where an undelivered payment goes — on its own entry,
   * with its token, to be shown and scanned. It is locked to the receiver, so
   * nobody else can take it and this phone cannot take it back. Change that
   * was being made for a payer goes on the payment it is the rest of. */
  function writeLockedSend(w, rec, send, change) {
    var at = rec.mint, unit = rec.unit || 'sat';
    if (change && change.length) addProofs(change, at, w, unit);
    dropInputsOf(rec);
    releaseHeld(rec.id, false);
    var token = encodeToken(at, send, unit);
    var sats = sumProofs(send);
    var fee = swapFeeFor(w, rec.inputs || []);
    var pay = rec.pay || {};
    if (pay.purpose === 'change' && pay.forHash) {
      /* The token is the change's only lasting copy once the record below goes: written with mustSave, and a refused
       * write throws here, before `dropSwap`, so the record stays to write it again (red team 2026-11-22, STR-H8). */
      FoxyWallet.tag(pay.forHash, { changeToken: token }, true);
      owedChangeOnEntry(pay.forHash, token);
      settleChangeMade(pay.forHash, Math.round(Number(pay.owed) || 0) || (sats + fee), { sats: sats, fee: fee });
      console.log('[foxy] change of ' + (unit === 'sat' ? sats + ' sats' : moneyWords(sats, unit)) + ' that was being made when Foxy closed is on its payment\u2019s entry, to be shown');
    } else {
      // the entry the send would have written, when its record names it (`swapFinished`)
      var hash = (typeof rec.hash === 'string' && rec.hash) ? rec.hash : 'token-' + String(rec.id).replace(/^send-/, '');
      // on its note first, as every token this phone makes (`keepSentToken`), then the last-token slot
      noteLastToken();
      // (with the fingerprint of its pieces: its QUICK CODE, as the receiver's entry keeps it)
      var rebuiltNote = Object.assign({ to: 'ecash', token: token, interrupted: true, fp: piecesFingerprint(send) },
        pay.purpose !== 'card' ? { locked: true } : {});
      FoxyWallet.tag(hash, rebuiltNote, true);
      // in the send's own unit: a dollar payment rebuilt is a dollar entry, in cents
      mustSave(K.outtok, unit === 'sat'
        ? { token: token, sats: sats, unit: unit, mint: at, hash: hash, at: Date.now(), swapped: true }
        : { token: token, sats: 0, unit: unit, amount: sats, mint: at, hash: hash, at: Date.now(), swapped: true });
      logTx(unitRow(unit, { dir: 'out', sats: sats, grossSats: sats, changeSats: 0, changeState: '', feeSats: fee,
              settled: true, state: 'success', memo: 'ecash', hash: hash, mint: canonicalMint(at), fp: piecesFingerprint(send) || undefined }), hash);
      logAudit(unit === 'sat' ? { hash: hash, sats: sats, feeSats: fee, kind: 'token',
                                  inputs: (rec.inputs || []).slice(), outputs: (change || []).map(scrub) }
        : { hash: hash, sats: 0, feeSats: 0, unit: unit, amount: sats, kind: 'token',
            inputs: (rec.inputs || []).slice(), outputs: (change || []).map(scrub) });
      try { FoxyWallet.tag(hash, rebuiltNote); } catch (e2) {}
      console.log('[foxy] a locked payment of ' + (unit === 'sat' ? sats + ' sats' : moneyWords(sats, unit)) + ' that was being made when Foxy closed is rebuilt;'
        + ' it is on its own entry, to be handed over');
    }
    dropSwap(rec.id);
    // a payment to an Ecash ID, whose outbox row names this entry: into that row, to be delivered (08e-cashu-id.js `cidMakingFinish`)
    try { cidMakingFinish(); } catch (eCid) { console.warn('[foxy] ecash id: a rebuilt payment could not go to its outbox row yet:', eCid && eCid.message); }
    return { sats: sats, fee: fee, token: token };
  }

  /* ---- a send's token, written before its record goes ---------------------
   *
   * The string is the money once a send has made it, and the swap's record is
   * what can rebuild it. The record used to be let go first and the token
   * written after; with the store full the write was refused, and a locked
   * card top-up existed in one local variable and then nowhere
   * (its P2PK outputs are random, so no seed finds them). Now the token is
   * written first (`keepSentToken`) and the record is let go after it
   * (`sendToken`, `_sendUnitToken`).
   *
   * A relaunch can then find both, the record and the written token: the send
   * finished, and only the record's drop was not reached. The record names the
   * entry the send writes (`rec.hash`), and a record whose token is on file
   * under it (the last token, or its history entry) is let go and nothing else
   * is done (`swapFinished`, in `recoverSwaps` before any record is asked
   * about). That matters most for a plain send: its outputs are derived from
   * the seed, and a restore of the record's ranges would bring the token's own
   * pieces back into the balance while the token is out. */
  /* The entry a send writes, named before it is made: a fresh name, or the caller's (`opts.hash`) where the caller wrote it
   * down first (a payment to an Ecash ID puts it on its outbox row before anything is spent, 08e-cashu-id.js `cidPay`), so
   * whatever finishes the send (its own write, or `writeLockedSend` after a relaunch) files the token under the name the
   * row knows. Only a token entry's shape, and never one already in the history. */
  function sendHashFor(opts) {
    var h = opts && typeof opts.hash === 'string' ? opts.hash : '';
    if (/^token-[0-9a-z][0-9a-z-]{3,63}$/.test(h) && !txSeen(h)) return h;
    return 'token-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
  }

  function swapFinished(rec) {
    if (!rec || rec.kind !== 'send' || typeof rec.hash !== 'string' || !rec.hash) return false;
    var last = load(K.outtok, null);
    if (last && last.hash === rec.hash) return true;
    return txSeen(rec.hash);
  }

  /* Every such record at a mint let go: the send's inputs out of the pile if
   * any are still there, held ones let go as spent, and the record dropped.
   * Asks the mint nothing, so it runs with no route (`holdUnanswered`) as
   * well as before a sweep asks (`recoverSwaps`). Answers how many. */
  function dropFinishedSwaps(at) {
    var here = canonicalMint(at);
    var n = 0;
    loadSwaps().forEach(function (r) {
      if (canonicalMint(r.mint) !== here || liveSwap[r.id] || !swapFinished(r)) return;
      try {
        dropInputsOf(r);
        releaseHeld(r.id, false);
        dropSwap(r.id);
        n += 1;
        console.log('[foxy] a send whose token was written down before Foxy closed left its swap\u2019s record behind; let go, nothing added');
      } catch (e) { console.warn('[foxy] a finished send\u2019s record could not be let go yet:', e && e.message); }
    });
    return n;
  }

  /* The token written down (`out`, the last-token record), with `mustSave`'s
   * one retry after making room. Refused even so:
   *   a plain send (`lockTo` empty): its pieces are this phone's own and were
   *     handed to nobody, so they go back into the pile, the record is let go
   *     and what the swap cost is charged as a payment that did not go
   *     (`meltBackFee`, `chargeUnsentFee` for sats). Refused as never sent, in
   *     words that say what to do.
   *   a locked send: its pieces are locked to the receiver and cannot be held
   *     here, so the record stays, and it is what rebuilds the payment as a
   *     token to hand over on the next connect with room (`finishLockedSend`).
   * `back` is what goes back for a plain send (pieces signed on from a locked
   * payment are not: they are still in the unclaimed store, struck off only
   * once a token holds them). Throws in either case. */
  /* The token in the last-token slot, on its note before anything writes over the slot: the slot holds one token, and
   * a send whose note was refused had its only lasting copy there (a review found it: send A's note refused, send B
   * written over the slot, A's text nowhere on the phone). A token already on its note as `token` or `kept` costs
   * nothing; one that is not is put there with mustSave, and a refusal throws (`unsent`), so whatever was about to
   * write over the slot does not. */
  function noteLastToken() {
    var last = load(K.outtok, null);
    if (!last || typeof last.token !== 'string' || !last.token) return;
    var hash = (typeof last.hash === 'string' && last.hash) ? last.hash : 'token-' + (Number(last.at) || 0);
    var note = load('foxy.txmeta', {})[hash] || {};
    if (note.token === last.token || note.kept === last.token || note.changeToken === last.token) return;
    console.warn('[foxy] the last token made was on no note; it is put on one before the slot is written over');
    FoxyWallet.tag(hash, note.to ? { token: last.token } : { to: 'ecash', token: last.token }, 'before');
  }

  /* `note`: what the token's note says (`tag`), written with the token before the last-token slot, and both before the
   * swap's record is let go: the note is where the token lasts, the slot where the screen finds it. */
  function keepSentToken(out, o) {
    try {
      noteLastToken();
      if (o.note) FoxyWallet.tag(out.hash, o.note, true);
      mustSave(K.outtok, out);
      return;
    }
    catch (e) {
      var unit = o.unit || 'sat';
      var said = formatAmount(sumProofs(o.split.send || []), unit);
      console.error('[foxy] STORAGE FULL: the token for ' + said + ' could not be written down after it was made'
        + (o.lockTo ? '; its swap\u2019s record is kept, to rebuild it' : '; its pieces go back into the balance'));
      if (o.lockTo) {
        var kept = /** @type {any} */ (new Error('The payment of ' + said + ' was made, but Foxy\u2019s storage on this phone is full, '
          + 'so its token could not be written down. It is kept on record and comes back as a token to hand over once there is room. '
          + storeFullWay() + ' Then reopen Foxy.'));
        kept.storageFull = true;
        kept.definite = true;
        throw kept;
      }
      try {
        var pile = proofs(o.at, unit);
        var have = {};
        pile.forEach(function (p) { if (p && p.secret) have[p.secret] = true; });
        var add = (o.back || []).filter(function (p) { return p && p.secret && !have[p.secret]; });
        if (add.length) setProofs(pile.concat(add), o.at, o.w, unit);
        /* And off its note, which was written first: a token whose pieces are back in the balance is not money out, and
         * left there it would read as a sent token nobody has claimed (`tokensNotClaimed`), the same pieces twice. The
         * note goes when this send made it; a note it only added the token to loses the token. A shrinking write. */
        try {
          var notes = load('foxy.txmeta', {});
          var mine = notes && notes[out.hash];
          if (mine && mine.token === out.token) {
            var rest = Object.assign({}, mine);
            delete rest.token;
            var only = Object.keys(rest).every(function (k) { return o.note && Object.prototype.hasOwnProperty.call(o.note, k) && rest[k] === o.note[k]; });
            if (only) delete notes[out.hash]; else notes[out.hash] = rest;
            save('foxy.txmeta', notes);
          }
        } catch (eN) { console.warn('[foxy] a put-back token\u2019s note could not be cleared:', eN && eN.message); }
        if (o.split.guard) o.split.guard.done();
        if (o.fee > 0) meltBackFee(o.at, unit, o.fee);
      } catch (e2) {
        console.error('[foxy] STORAGE FULL: and the pieces could not go back into the pile; the swap\u2019s record is kept, and a seed restore finds them');
        throw e;
      }
      /* Not `unsent`: a swap may have been made for it, and its fee charged (`neverSent` is for nothing asked of the mint).
       * `putBack`: nothing was handed to anybody, and the pieces are in the balance again. */
      var none = /** @type {any} */ (new Error('Foxy\u2019s storage on this phone is full, so the token could not be written down and was not made. '
        + 'Your ecash is back in your balance' + (o.split && o.split.swapped && o.fee > 0 ? ' (less the mint\u2019s fee for the swap)' : '') + '. '
        + storeFullWay()));
      none.storageFull = true;
      none.putBack = true;
      throw none;
    }
  }

  /* ---- sent tokens the mint says are claimed, when the store is short ------
   *
   * A sent token's text stays on its note (`token`) until the token screen
   * hears it claimed (`forgetClaimedToken`), because until then it can be the
   * only copy of money nobody has taken. A token whose screen was never
   * opened again is never heard claimed, and on the phone whose store filled,
   * 300 notes held 2.78 million characters in such fields. So, only when an
   * operation has been refused for room in the last ten minutes (`roomFor`
   * sets `roomShortAt`), plain tokens at the connected mint are asked about
   * (NUT-07: reads and changes nothing), each on the circuit its own screen
   * asks on (`token:<hash>`), at most TOKEN_TIDY_MOST a pass; one the mint
   * calls spent in every piece is forgotten as claimed: its text goes to
   * `kept`, which the trim may let go. Asking about sent tokens on every
   * connect was taken out because it shows a mint who paid whom; this asks
   * only then, and only about a few.
   *
   * Never a locked token: a mint that says SPENT wrongly would take with it
   * the only way back to a payment locked to somebody else (its refund, or
   * proof of who took it), so only tokens whose every piece is plain are
   * asked about. Anything unspent, pending, unread or unasked keeps its text,
   * and so does change owed to a payer. After a connect's and a return's
   * sweeps, and when an operation is refused for room. Resolves how many were
   * forgotten. */
  var TOKEN_TIDY_MOST = 20;
  var TOKEN_TIDY_AFTER_MS = 10 * 60 * 1000;
  var roomShortAt = 0;
  var tokenTidying = /** @type {?Promise<number>} */ (null);
  /** @returns {Promise<number>} */
  function tidySentTokens() {
    if (tokenTidying) return /** @type {Promise<number>} */ (tokenTidying);
    if (!wallet || !routeOpen() || !(roomShortAt > 0) || Date.now() - roomShortAt > TOKEN_TIDY_AFTER_MS) return Promise.resolve(0);
    var here = mintOf(wallet);
    var meta = load('foxy.txmeta', {});
    var asks = [];
    Object.keys(meta || {}).forEach(function (h) {
      var m = meta[h];
      if (asks.length >= TOKEN_TIDY_MOST || !m || typeof m.token !== 'string' || !m.token || m.owedChange || m.change) return;
      var info = null;
      try { info = FoxyWallet.tokenInfo(m.token); } catch (e) { info = null; }
      if (!info || !info.proofs || !info.proofs.length || canonicalMint(info.mint || '') !== here) return;
      // plain pieces only: a locked one's secret is a JSON array (NUT-10)
      if (info.proofs.some(function (p) { return !p || typeof p.secret !== 'string' || p.secret.replace(/^\s+/, '').charAt(0) === '['; })) return;
      asks.push({ hash: h, token: m.token, proofs: info.proofs });
    });
    if (!asks.length) return Promise.resolve(0);
    var gone = 0;
    tokenTidying = asks.reduce(function (chain, a) {
      return chain.then(function () {
        return statesOf(onCircuit(wallet, 'token:' + a.hash), a.proofs).then(function (states) {
          if (states.length === a.proofs.length && states.every(function (st) { return st === 'SPENT'; })) {
            if (FoxyWallet.forgetClaimedToken(a.token)) gone += 1;
          }
        }, function () { /* not answered: kept, and asked another time */ });
      });
    }, Promise.resolve()).then(function () {
      tokenTidying = null;
      if (gone) {
        console.warn('[foxy] storage: ' + gone + ' sent token(s) the mint says are claimed are let go from their notes');
        trimStore(true);
      }
      return gone;
    }, function () { tokenTidying = null; return gone; });
    return /** @type {Promise<number>} */ (tokenTidying);
  }

  /// A swap's inputs out of the pile on the mint's word that the swap was made (`only`: of those, these secrets alone).
  function dropInputsOf(rec, only) {
    var took = {};
    (rec && Array.isArray(rec.inputs) ? rec.inputs : []).forEach(function (p) {
      if (p && p.secret && (!only || only[p.secret])) took[p.secret] = true;
    });
    if (!Object.keys(took).length) return 0;
    // kept out in memory until now (`keepOut`): this is the write that moves them
    letIn(rec.id);
    var at = rec.mint, unit = rec.unit || 'sat';
    var pile = proofs(at, unit);
    var keep = pile.filter(function (p) { return !(p && took[p.secret]); });
    if (keep.length === pile.length) return 0;
    setProofs(keep, at, null, unit);
    return pile.length - keep.length;
  }

  /* A swap found made at the mint, filed: its outputs into the pile at `at` and its inputs out of it, in one write, on
   * the mint's word that it was made.
   *
   * It was two writes, the outputs in (`addProofs`) and then the inputs out (`dropInputsOf`), and neither kept anything
   * out when the store refused it. Refused the first, a pile merge found made with its answer lost left its hundred
   * spent inputs in the balance, not held and not kept out, to go out in payments with a route and without one; refused
   * the second, the outputs and the spent inputs were counted together. Refused now, the inputs still in the pile are
   * kept out in memory (`keepOut`) and the error goes on marked `keptOut`, with the record left for the recovery to
   * file once the store has room. */
  function fileFound(rec, take, w, at) {
    var unit = rec.unit || 'sat';
    var took = /** @type {Object<string, boolean>} */ ({});
    (Array.isArray(rec.inputs) ? rec.inputs : []).forEach(function (p) { if (p && p.secret) took[p.secret] = true; });
    // kept out in memory until now: this is the write that moves them
    letIn(rec.id);
    var pile = proofs(at, unit);
    /* A piece this pile holds already is not added again, nor one piece twice: filed by something else in between (a
     * seed scan of the same words), it was counted twice. */
    var have = /** @type {Object<string, boolean>} */ ({});
    pile.forEach(function (p) { if (p && p.secret && !took[p.secret]) have[p.secret] = true; });
    var add = (Array.isArray(take) ? take : []).filter(function (p) {
      if (!p || !p.secret || have[p.secret]) return false;
      have[p.secret] = true;
      return true;
    });
    var gone = pile.filter(function (p) { return p && took[p.secret]; });
    if (!gone.length && !add.length) return;
    try {
      setProofs(pile.filter(function (p) { return !(p && took[p.secret]); }).concat(add), at, w, unit);
    } catch (e) {
      if (gone.length) keepOut(rec, gone);
      /* the next recovery tries this write again before it asks the mint anything (`owedToStore`): the whole answer, so
       * its sums stay right, and an earlier one for this record kept, which is the same answer and no smaller */
      if (!(storeOwed[rec.id] && storeOwed[rec.id].take)) oweFiling(rec, Array.isArray(take) ? take : []);
      try { /** @type {any} */ (e).keptOut = true; } catch (x) {}
      throw e;
    }
    if (storeOwed[rec.id] && storeOwed[rec.id].take) delete storeOwed[rec.id];
    // money landing at a mint the keeper removed shows again, not chosen, as `addProofs` has it
    if (add.length && mintHidden(at)) unhideMint(at, true);
  }

  function pruneSpent(w, at, unit, inputs) {
    /* Only the swap's inputs, when the record has them: asking about the whole
     * pile was the launch's fingerprint list again (MINT-PRIVACY.md C8). */
    var took = {};
    (Array.isArray(inputs) ? inputs : []).forEach(function (p) { if (p && p.secret) took[p.secret] = true; });
    var pile = proofs(at, unit).filter(function (p) { return p && took[p.secret]; });
    if (!pile.length) return Promise.resolve(0);
    return statesOf(w, pile).then(function (states) {
      var imported = importedSet();
      var dead = {};
      pile.forEach(function (p, k) {
        if (states[k] === 'SPENT' && seedDerived(p, imported)) dead[p.secret] = true;
      });
      var now = proofs(at, unit);
      var keep = now.filter(function (p) { return !(p && dead[p.secret]); });
      if (keep.length === now.length) return 0;
      setProofs(keep, at, w, unit);
      var gone = sumProofs(now) - sumProofs(keep);
      console.log('[foxy] removed', formatAmount(gone, unit || 'sat'), 'of spent inputs from the pile');
      return gone;
    }, function () { return 0; });
  }

  /* Did the mint answer a swap "already spent"? Read by the one reading of the mint's answers (`mintSaid`): 11001 in the old
   * numbering and the new, at HTTP 400 or 500, in any words but gonuts's "proof is pending" (which is pending, never spent), and
   * the words of "already spent" with no code. A pending answer is no ending of anything: the swap's record and a card's row wait. */
  function spentSaid(e) {
    return !!e && typeof e === 'object' && mintKind(e) === 'spent';
  }

  /* Did the mint refuse because some of the ecash sent was already spent? */
  function inputsSpent(e) {
    return !!e && mintKind(e) === 'spent';
  }

  /* A payment refused because some of its ecash was already spent: which of
   * the proofs it sent, and those out of the pile.
   *
   * The whole pile used to be asked about at every launch, return and pull to
   * refresh (reconcile). The same fingerprints arriving each time let the mint
   * know this wallet whenever it came back, over any exit, and work out its
   * balance once those proofs were spent. Now a proof is asked about only here,
   * when a request carrying it was refused: the mint has just seen every one,
   * so asking tells it nothing new. Ecash spent somewhere else (the seed
   * restored in another wallet, a backup redeemed) is found when a payment
   * picks it, rather than at launch.
   *
   * SPENT proofs this seed can rebuild are removed; the rest are set aside in
   * quarantine, as reconcile does. Sats only, like the payments that call it.
   * Resolves the sats removed. */
  function dropSpentInputs(w, sent) {
    var ask = (sent || []).filter(function (p) { return p && p.secret; });
    if (!w || !ask.length) return Promise.resolve(0);
    var at = mintOf(w);
    // the pile of the unit the payment was in: the wallet's own (08c-units.js)
    var unit = 'sat';
    try { unit = unitOf(w.unit) || 'sat'; } catch (e) { unit = 'sat'; }
    return statesOf(w, ask).then(function (states) {
      var dead = {};
      ask.forEach(function (p, k) { if (states[k] === 'SPENT') dead[p.secret] = true; });
      var imported = importedSet();
      var pile = proofs(at, unit);
      var gone = 0, setAside = [], goneList = [];
      var keep = pile.filter(function (p) {
        if (!p || !dead[p.secret]) return true;
        gone += satsOf(p.amount);
        goneList.push(p);
        if (!seedDerived(p, imported)) setAside.push(p);
        return false;
      });
      if (keep.length === pile.length) return 0;
      if (setAside.length) {
        var pen = load(K.quarantine, []);
        var known = {};
        quarantineEntries().forEach(function (q) { known[q.proof.secret] = true; });
        setAside.forEach(function (p) {
          if (known[p.secret]) return;
          var row = /** @type {any} */ ({ mint: at, proof: p });
          if (unit !== 'sat') row.unit = unit;
          pen.push(row);
        });
        // before the pile, and throws if it does not land (W6)
        mustSave(K.quarantine, pen);
      }
      setProofs(keep, at, w, unit);
      // (Build 33) a row for it, and the journal's line: the balance never drops with no record (08p-journal.js)
      noteSpentElsewhere(at, unit, goneList);
      console.warn('[foxy] a payment found', formatAmount(gone, unit), 'of this wallet\u2019s ecash already spent at', hostOf(at),
        '\u2014 removed' + (setAside.length ? ', ' + setAside.length + ' proof(s) set aside' : ''));
      if (typeof FoxyWallet._onSpentElsewhere === 'function') {
        try { FoxyWallet._onSpentElsewhere({ sats: unit === 'sat' ? gone : 0, unit: unit, amount: gone, mint: at }); } catch (x) {}
      }
      return gone;
    });
  }

  /* A payment's swap refused for spent inputs: those removed, and the error
   * marked `foxyAgain` so the proof lock makes the payment once more from what
   * is left (99-proof-lock-and-export.js). Always rejects. Anything else, or a
   * refusal that removed nothing, is the error it was. */
  function retryWithoutSpent(w, e) {
    /* A locked send told "spent" whose lookup (NUT-09, `findLocked`) could not be made (`foxyLockedUnasked`): the mint may have
     * made it, so it is not sent again from other pieces; it waits with its record, as with no answer (review of C1: a 503 on
     * the lookup, and the send was made a second time). */
    if (e && e.foxyLockedUnasked) return Promise.reject(e);
    if (!inputsSpent(e) || !w || !w.foxySentInputs) return Promise.reject(e);
    return dropSpentInputs(w, w.foxySentInputs).then(function (gone) {
      if (gone) e.foxyAgain = true;
      throw e;
    }, function () { throw e; });
  }

  /* A swap, with its output ranges on disk until the answer is in.
   *
   * run(label, fn) makes the request (retried on used counters, as before).
   * The record is written as cashu-ts reserves the outputs, before the request
   * leaves. A refusal clears it. No answer: those ranges are restored at once,
   * on a circuit made for the asking and never the one that went silent. If the
   * mint had signed them, and what is unspent there adds up to what
   * this swap would have made (restoreSwap), a swap that brought proofs in resolves with
   * them as if the answer had come; one that spent the pile's own proofs puts
   * them back and still fails, since no token was made and nothing was paid.
   * If nothing is signed yet — or the mint cannot be reached — the record
   * stays for recoverSwaps on the next connect or resume.
   *
   * A request that is still out and has said nothing for a while is looked into
   * before the transport gives up on it (below). The swap is never sent again;
   * what comes sooner is the wallet's finding out what became of it.
   *
   * done() clears the record. A swap that took from the pile calls it before
   * anything is written, so a token's proofs can never later be restored as
   * balance; one that brought proofs in calls it right after adding them, and
   * a restore of proofs already held adds nothing. */
  /* meta.expect (receive, reclaim, import): what the outputs add up to, the
   * incoming amount less its input fee. meta.inputs (send, split): the proofs
   * the swap was handed, kept as secret, amount and keyset only — no
   * signature, so nothing here can be spent — for swapExpectation to ask the
   * mint about. Only a restore that matches those is ever added. */
  /* How long a swap's request may say nothing before the mint is asked what became of
   * it, how often it is asked after that, and how many times at most
   * (`FoxyWallet._swapSilentMs` and `_swapLookMs`, which the tests shorten). */
  var SWAP_SILENT_MS = 12000;
  var SWAP_LOOK_MS = 5000;
  var SWAP_LOOKS_MOST = 12;


  function swapGuard(w, kind, meta) {
    var rec = {
      id: kind + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      kind: kind,
      mint: mintOf(w),
      unit: unitOf(meta && meta.unit) || 'sat',
      at: Math.floor(Date.now() / 1000),
      amount: satsOf(meta && meta.amount) || 0,
      outputs: [],
    };
    if (meta && meta.expect != null && isFinite(Number(meta.expect))) rec.expect = Math.round(Number(meta.expect));
    // the history entry this swap finishes (a request's `req-…`), so a restore amends it rather than adding one
    if (meta && typeof meta.into === 'string' && meta.into) rec.into = meta.into;
    // a receive's QUICK CODE fingerprint (`piecesFingerprint` of the pieces taken): the entry a restore writes keeps it
    if (meta && typeof meta.fp === 'string' && /^[0-9a-z]{14}$/.test(meta.fp)) rec.fp = meta.fp;
    /* A receive's own entry, named before the swap (19-bill-split.js `entryHash`): a recovery that finds the swap filed and no
     * entry for it writes the entry under this name, once (`recoverSwaps`). */
    if (meta && typeof meta.entry === 'string' && meta.entry) rec.entry = meta.entry;
    /* What a locked send was for: a payment, or change that is the rest of
     * one (`forHash`). If the app dies with the swap at the mint, this is all
     * that is left to say which history entry the rebuilt token belongs on
     * (`writeLockedSend`). Three short fields, nothing that can be spent. */
    if (meta && meta.pay && typeof meta.pay === 'object') {
      rec.pay = { want: Math.round(Number(meta.pay.want) || 0), owed: Math.round(Number(meta.pay.owed) || 0),
                  purpose: String(meta.pay.purpose || ''), forHash: String(meta.pay.forHash || '') };
    }
    var keep = function (list) {
      return list.filter(function (p) { return p && p.secret; }).map(function (p) {
        return { id: p.id, amount: satsOf(p.amount) || 0, secret: p.secret };
      });
    };
    if (meta && Array.isArray(meta.inputs)) rec.inputs = keep(meta.inputs);
    /* A receive's token (a take-back's, an import's): the pieces it spends, which are not this wallet's (secret, amount and keyset only). Read for their states
     * (NUT-07) after "outputs already signed" or "pending" (`signedCheck`), and by nothing else: never written on the record, never
     * held nor let go from the pile (`holdInputs`, `dropInputsOf`), which they are not in (outside review of Build 32, H4). */
    var theirs = (meta && Array.isArray(meta.theirs)) ? keep(meta.theirs) : [];
    /* A cashier's payment at this phone's till (08d-till.js `tillSaleRec`): what the cashier said of its sale, so that a
     * recovery after a kill marks the row and passes its tip on (`tillSaleFiled`). Numbers and a code's id, nothing spendable. */
    if (meta && meta.till && typeof meta.till === 'object') {
      var t = meta.till, n = function (x) { var v = Number(x); return Math.floor(v) === v && v >= 0 ? v : null; };
      rec.till = { pass: String(t.pass || '').slice(0, 32), notSale: t.notSale === true, tip: n(t.tip), base: n(t.base), sum: n(t.sum) || 0, at: n(t.at),
        // the sale's nonce and when this phone first read the delivery, for its one tip (neon CRIT-03)
        n: typeof t.n === 'string' && /^[0-9a-f]{32}$/.test(t.n) ? t.n : '', arrived: n(t.arrived),
        across: t.across && typeof t.across === 'object' ? { unit: String(t.across.unit || ''), value: Number(t.across.value) || 0, rate: Number(t.across.rate) || 0 } : null };
    }
    /* A card's pieces this swap spends (a receive bound by a card's signature): their secrets, for asking the mint whether they are
     * spent when such a swap's record has found nothing for long (15-receiving.js). Nothing that can be spent. */
    if (meta && Array.isArray(meta.spends)) rec.spends = meta.spends.filter(function (x) { return typeof x === 'string'; }).slice(0, 200);
    /* A card's payment at a cashier's till (08d-till.js `tillKeeperFile`): its outputs are the keeper's, locked to the sale's key,
     * and a recovery files them for the keeper under the entry's name, never as this phone's receive (15-receiving.js `swapEntry`). */
    if (meta && meta.forKeeper === true) rec.forKeeper = true;
    /* And the change a cashier's till made for the card in that swap (08d-till.js `tillCardBackSplit`): the card swap's row it is
     * named on, the card, and how many of the swap's last outputs it is, so a recovery that finds that row gone still owes them to
     * the card (`tillBackSpecOf`). Their secrets are on the record already, with its outputs (`fixed`). Nothing spendable. */
    if (rec.forKeeper && meta && meta.keeperBack && typeof meta.keeperBack === 'object' && Math.round(Number(meta.keeperBack.n) || 0) > 0) {
      var kb = meta.keeperBack;
      rec.keeperBack = { id: String(kb.id || ''), key: String(kb.key || ''), card: String(kb.card || ''), n: Math.round(Number(kb.n) || 0),
                         amount: Math.round(satsOf(kb.amount) || 0) };
    }
    /* A card crossing at a cashier's till (08a-flashcard.js `row.cashier`): the hold its outputs belong in, the card's and the payment's
     * names. A recovery puts what it finds there, never into the cashier's own pile (15-receiving.js; review of Build 32, H2). Names only. */
    if (meta && meta.cardOut && typeof meta.cardOut === 'object' && /^cardout-/.test(String(meta.cardOut.id || ''))) {
      rec.cardOut = { id: String(meta.cardOut.id), card: String(meta.cardOut.card || ''), forHash: String(meta.cardOut.forHash || ''), cashier: true };
    }
    /* The history entry a send will write when it has its token (`sendToken`):
     * with the token written down under it, a relaunch that finds this record
     * as well knows the send finished (`swapFinished`), and adds nothing. */
    if (meta && typeof meta.hash === 'string' && meta.hash) rec.hash = meta.hash;
    /* A merge's record says whether its request may have left: `leaving` is false in the writes made before, and true
     * from the write made as the request leaves (`foxyOnSwap`). A launch holds a merge's pieces only when it may have
     * left (`holdUnanswered`). Only on a view that tells the guard as its request leaves: elsewhere the record carries
     * no mark and is held as every merge record was. */
    if (kind === 'merge' && w && w.foxyCircuit) rec.leaving = false;

    /* ---- nothing leaves without its record ----------------------------------
     *
     * Every write this record needs before the request is mustSave with
     * `unsent` (`writeSwap(rec, true)`). One that is refused is remembered here
     * and on the view (`foxyRefuse`), because two of them happen inside
     * cashu-ts: the ranges as it reserves counters, in a callback whose throws
     * it swallows, and the locked outputs as it makes them, which throws
     * through (`sawLockedOutputs`). The view's gate where the request leaves
     * then refuses it (`onLabel`), and the request is never sent: the
     * swap that cost a payment went with its locked outputs written nowhere,
     * and nothing could rebuild them when its token's write was refused. */
    var unwritten = /** @type {any} */ (null);
    var refused = function (e) {
      if (!unwritten) unwritten = e;
      try { if (w && w.foxyCircuit) w.foxyRefuse = e; } catch (x) {}
      console.error('[foxy] ' + kind + ' swap: its record could not be written before the request (' + ((e && e.message) || e) + '); it is not sent');
    };
    var writeBefore = function () {
      try { writeSwap(rec, true); } catch (e) { refused(e); throw e; }
    };
    /* What has to be on disk as the request leaves: this record, whole, once it
     * names anything the mint may sign (counter ranges or locked outputs). */
    var onDisk = function () {
      var worth = (rec.outputs && rec.outputs.length) || (rec.locked && rec.locked.length);
      if (!worth) return true;
      var there = loadSwaps().filter(function (x) { return x.id === rec.id; })[0];
      return !!there && ((there.outputs || []).length === (rec.outputs || []).length)
        && ((there.locked || []).length === (rec.locked || []).length);
    };
    /* The swap as it goes out says which proofs it carries, to the view it goes by,
     * before the request leaves.
     *
     * A send or a split: cashu-ts picks from the pile inside send, so the record
     * keeps only those it took. A lost answer then asks the mint about what that
     * swap sent, which it has seen, and not about every proof held.
     *
     * Every kind: the request is out from this moment, and its silence is timed
     * from it (`swapOut`). What it carries is held in memory for the mint to be asked
     * about; for a receive it is not written down. */
    if (w && w.foxyCircuit) {
      w.foxyOnSwap = function (out) {
        // a swap already settled while out is not this record's to answer for
        if (phase !== 'out') return;
        if (unwritten) throw unwritten;
        if (meta && Array.isArray(meta.inputs)) {
          rec.inputs = keep(out);
          /* The last write before the request: a merge's record is marked as leaving in it. Refused, nothing is sent and
           * the record on disk keeps the mark it had. */
          if (rec.leaving === false) rec.leaving = true;
          if (swapKept(rec.id)) writeBefore();
        }
        if (!onDisk()) {
          var gone = /** @type {any} */ (new Error(storeFullUnsent()));
          gone.storageFull = true;
          gone.unsent = true;
          refused(gone);
          throw gone;
        }
        // it leaves: from here what follows its answer is what the store's reserve is for (`storeStep`)
        storeStep('swap');
        swapOut(out);
      };
    }
    /* `meta.fixed`: the outputs are made already, at these counters, and the
     * swap can be for no others (a card's one signature is over them:
     * 08a-flashcard.js). The ranges are on the record from the start; the
     * body is not run again with other outputs, which that signature would
     * not be good for; and a mint that says it has signed these outputs
     * already has done this very swap, so that is an answer lost and found,
     * and they are restored. */
    var fixed = (meta && Array.isArray(meta.fixed) && meta.fixed.length) ? meta.fixed.map(copyRange) : null;
    if (fixed) rec.outputs = fixed.map(copyRange);
    /* Before the request, a refusal is remembered (`refused`) and thrown into
     * cashu-ts, which drops it: the gate is what stops the request. After the
     * answer it is written as before. */
    /* The kind of swap this is, for the ledger of counters reserved (`counterOutLabel`): a request payment's (`into` a `req-` entry), or
     * what the caller says (`runKind`: a heal, an Ecash ID pool's). */
    var runKind = (meta && typeof meta.runKind === 'string') ? meta.runKind : (rec.into && /^req-/.test(rec.into) ? 'request' : '');
    var recorder = outputsRecorder(w, fixed || [], function (list, after) {
      rec.outputs = list;
      if (after) writeSwap(rec);
      else writeBefore();
    }, runKind);
    /* A locked send's outputs carry no counter and no seed can rebuild them,
     * so they are written down as they are made rather than named by a range
     * (03-seed-counters-logs.js). Synchronously, before the request: that is
     * the whole point of the record. */
    var locked = !!(meta && meta.locked);
    /* Whose "already signed" and "pending" answers are read before the swap is set out again (`signedCheck`): a locked send's; and
     * a send's, split's, merge's or receive's whose outputs are seed outputs at counters it chose (not `fixed`), a receive only with
     * its token's pieces to ask about (`theirs`): with nothing to ask, "pending" would hold one never made for good. A take-back
     * (`reclaim`) and an import the same as a receive, with their token's pieces (review of b32/ext2-lost, F2: 500 stranded). */
    var theirsKind = kind === 'receive' || kind === 'reclaim' || kind === 'import';
    var statesChecked = locked || (!fixed && (kind === 'send' || kind === 'split' || kind === 'merge' || (theirsKind && theirs.length > 0)));

    /* ---- a request that has said nothing ----------------------------------------
     *
     * A swap's request can leave on a Tor circuit that never answers. The transport
     * gives up on it after a minute, and only then was the mint asked what became
     * of it, on that same circuit, which was as silent as before. The swap is never
     * sent a second time for that. What is shortened is how soon the wallet finds
     * out what became of it, and by which road.
     *
     * Once the request has been out for twelve seconds with no word, the mint is
     * asked, on a circuit made for the asking, what became of the proofs the swap
     * carries (NUT-07, which reads and changes nothing), and again every five
     * seconds on another, until the request answers, the transport gives up on it,
     * or a dozen askings are done.
     *   unspent, or pending: the request may still be on its way. Left out.
     *   spent: the swap reached the mint and its answer is what is lost. The outputs
     *     it reserved are asked for (NUT-09), on the circuit that answered, as the
     *     recovery below asks for them, and a swap that is found by that is
     *     finished at once with what comes back (`findEarly`).
     *
     * Where the swap stands is `phase`, and it leaves 'out' once: the request answers
     * ('answered'), the transport gives up on it ('gave up': the recovery below runs,
     * on a circuit made for it), or a look finds it ('found'). `claim` says which came
     * first, and only that one does anything more. A look that is under way when the
     * request answers or is given up on finishes nothing. And once a look has found the
     * swap, what its request does (answers late, fails, is given up on) changes
     * nothing: its watches on the wallet are let go, what it would write is not written,
     * what it carries is not used, a retry on used counters is not sent, and a card's
     * own change is not written a second time (`superseded`, handed to `fn`).
     *
     * What is written to disk before the request leaves is as it was, and a look
     * writes nothing: a kill at any moment leaves the record, and `recoverSwaps` on
     * the next launch finishes the swap once. */
    var phase = 'out';
    var claim = function (to) {
      if (phase !== 'out') return false;
      phase = to;
      return true;
    };
    var superseded = function () { return phase === 'found'; };
    var parkedError = function () {
      var gone = /** @type {any} */ (new Error('This swap was let go of while its request was out; the next recovery settles it.'));
      gone.parked = true;
      return gone;
    };
    var settle = /** @type {any} */ (null);            // how the promise `_run` returned is answered from the looks
    var asked = '';                                    // what the swap is called in the log
    var sent = /** @type {any} */ (null);              // the proofs the request carries, as the mint is asked about them
    var lookT = /** @type {any} */ (null);
    var looks = 0, finding = false;
    var releases = /** @type {Array<function(): void>} */ ([]);   // what lets go of each attempt's watch on locked outputs
    var silentMs = function () { return Number(FoxyWallet._swapSilentMs) > 0 ? Number(FoxyWallet._swapSilentMs) : SWAP_SILENT_MS; };
    var lookMs = function () { return Number(FoxyWallet._swapLookMs) > 0 ? Number(FoxyWallet._swapLookMs) : SWAP_LOOK_MS; };
    var stopLooking = function () { clearTimeout(lookT); lookT = null; };

    // the request is on its way: its silence is timed from now
    function swapOut(out) {
      if (phase !== 'out') return;
      stopLooking();
      looks = 0;
      sent = (out || []).filter(function (p) { return p && p.secret; }).map(function (p) { return { secret: p.secret }; });
      if (sent.length) lookT = setTimeout(lookInto, silentMs());
    }

    // one asking, on a circuit made for it; the next is set before this one is answered
    function lookInto() {
      lookT = null;
      if (phase !== 'out' || !sent || looks >= SWAP_LOOKS_MOST) return;
      looks += 1;
      var via = /** @type {any} */ (null);
      try { via = onCircuit(w); } catch (e) { via = null; }
      if (via && typeof via.checkProofsStates === 'function') {
        console.log('[foxy] ' + asked + ': the mint has said nothing of this swap yet; asking what became of its inputs on another circuit (' + looks + ')');
        Promise.resolve().then(function () { return via.checkProofsStates(sent); }).then(function (rows) {
          if (phase !== 'out') return;
          var spent = (rows || []).some(function (r) { return String((r && (r.state || r.State)) || '').toUpperCase() === 'SPENT'; });
          if (spent) findEarly(via);
        }, function () { /* no word from this circuit: the next asking is on another */ });
      }
      if (looks < SWAP_LOOKS_MOST) lookT = setTimeout(lookInto, lookMs());
    }

    /* The proofs were spent. Whether it was this swap that spent them is the
     * outputs' to tell, exactly as in the recovery below: the ranges (or, for a
     * locked send, the written-down outputs) are asked for, on the circuit that
     * has just answered, and the swap is found only if what is unspent there adds
     * up to what it would have made. Nothing found, or the mint not saying: the
     * request is left to answer, and the next look tries again. */
    function findEarly(via) {
      if (finding || phase !== 'out' || !settle) return;
      finding = true;
      var seek = locked
        ? findLocked(via).then(function (both) { return both ? { both: both } : null; })
        : restoreSwap(via, rec).then(function (got) { return got.take ? { take: got.take } : null; });
      seek.then(function (hit) {
        finding = false;
        if (!hit || !claim('found')) return;
        // settled from here: the request that is still out is no longer listened to. The promise is answered below whatever this comes to.
        try {
          stopLooking();
          recorder.stop();
          releases.forEach(function (release) { release(); });
        } catch (x) { console.warn('[foxy] ' + asked + ': a request let go of imperfectly:', x && x.message); }
        console.log('[foxy] ' + asked + ': its inputs are spent at the mint and its outputs are there, so the swap was made and only its answer is lost; finished from the mint, on another circuit');
        if (hit.both) { settle.no(lockedMade(hit.both)); return; }
        Promise.resolve().then(function () { return swapMade(via, hit.take); }).then(settle.ok, settle.no);
      }, function () { finding = false; });
    }

    // a locked payment found whole at the mint: the error `sendToken` carries on from, as if the answer had come
    function lockedMade(both) {
      var got = /** @type {any} */ (new Error('The mint did not answer, but it had already made the payment. ' +
        'Foxy rebuilt it; hand it over as a token.'));
      got.recovered = true;
      got.definite = true;
      got.lockedProofs = both.send;
      got.changeProofs = both.keep;
      /* Which proofs the swap actually spent. cashu-ts picks a subset of
       * the pile, so the change it made is not the whole of what is left
       * — everything it never touched is still the wallet's, and the
       * caller has to put both back or the difference is lost. */
      got.spentInputs = (rec.inputs || []).slice();
      return got;
    }

    // a swap found at the mint, with the proofs it made: what the answer would have been
    function swapMade(wv, take) {
      releaseHeld(rec.id, false);
      if (SWAP_IN[kind]) return take;
      /* The spent input goes before the record does. With the input left
       * in the pile (`freeInputs`), a prune that failed after the record
       * was dropped left the piece counted with nothing to say it was
       * spent (an audit finding). The mint said so (swapExpectation):
       * it is removed on that word, in the write that files the outputs,
       * and the record falls after. A refused write keeps the inputs out
       * and the record with them (`fileFound`). */
      fileFound(rec, take, wv, rec.mint);
      // a merge's fee on its row before the record goes, so a kill between the two leaves the record to write it again
      if (kind !== 'merge' || mergeRow(rec, satsOf(rec.amount) - sumProofs(take))) dropSwap(rec.id);
      return pruneSpent(wv, rec.mint, rec.unit, rec.inputs).then(function () {
        var back = /** @type {any} */ (new Error('The mint did not answer, but it had already swapped the ecash. ' +
          'Foxy restored it from this wallet’s seed; nothing was sent.'));
        back.recovered = true;
        back.definite = true;
        throw back;
      });
    }

    /* A locked send's outputs are the money that left, and no counter names
     * them. Whole, they are the payment, and the caller is handed them to make
     * the token it was going to make anyway. Resolves { send, keep }, or null. */
    function findLocked(wv) {
      return restoreLockedAny(wv, rec).then(function (hit) {
        if (!hit) return null;
        var madeLocked = hit.send;
        /* The payment is back. Its change is not: those outputs are
         * ordinary and deterministic, named by the ranges the recorder
         * kept, so they come back the way every other lost answer's do.
         * Both halves or neither — handing back the payment while the
         * change stayed lost would be a worse trade than refusing. */
        return restoreRanges(wv, hit.outputs, 'the locked send’s change', 1000).then(function (rows) {
          var found = [];
          rows.forEach(function (r) { found = found.concat(r.proofs); });
          /* Both halves or neither, and this is where that is decided.
           *
           * It said so and did not do it: an empty or short change restore
           * fell through as `change = []`, `sendToken` wrote that as the
           * whole remaining pile and the record — the only thing naming the
           * change's counters — was dropped straight after. 107 sats of 400
           * destroyed and reported as a success. A record that
           * reserved ranges and cannot get them back is left alone for the
           * next connect instead. */
          var ranges = /** @type {Array<any>} */ (hit.outputs || []);
          /* (one change output at each counter reserved: fewer back than that is a short answer, not the whole change; the record
           * was dropped on it with the rest at its counters, the fee booked wrong; outside review of Build 32, L3) */
          var wanted = ranges.reduce(function (n, r) { return n + Math.min(1000, Number(r && r.count) || 0); }, 0);
          if (wanted > 0 && found.length < wanted) {
            console.warn('[foxy] lost locked send: the payment is back but not all of its change (' + found.length + ' of ' + wanted + ');'
              + ' nothing is written and the record is kept');
            return null;
          }
          return (found.length ? liveUnheld(wv, found) : Promise.resolve([])).then(function (change) {
            console.log('[foxy] lost locked send: the mint had signed it —',
                        formatAmount(sumProofs(madeLocked), rec.unit || 'sat'), 'rebuilt, with',
                        formatAmount(sumProofs(change), rec.unit || 'sat'), 'change');
            return { send: madeLocked, keep: change };
          });
        });
      });
    }

    /* A send answered "outputs already signed" or "outputs pending" (11003, 11004, `alreadySigned`): either this very request
     * processed (delivered twice, the first answer lost), or its counters behind what the mint has seen. Read inside the attempt
     * (`tried` in `_run`), only on that answer, never on a payment's normal path.
     *
     * A locked send: its payment's outputs are random. A swap is all or nothing, so the inputs' states tell first (NUT-07): some
     * unspent and none pending or unknown, it was not made, and the counters are moved on and the request set out again as before
     * (`onceMoreIfSigned`); spent, pending or unknown, it is taken as made or being made (`foxyMadeHere`). With no states, its own
     * outputs are the witness (NUT-09, `lockedSeen`): one signed, made; none, "already signed" was the counters behind, set out
     * again (review of 59bb80b1, G: a mint with no NUT-07 held a send never made, 512 for good). "Pending" with no states, or
     * neither witness answering: taken as being made, and held (`lost`), until the states can be had (`finishLockedSend`).
     * Marked, it is not set out again, which wrote new outputs over the ones the mint signed, and its change's ranges stay on the
     * record (`outputsRecorder`). (The probe's B and C: 8155 for 8667, the payment made twice.) Set out again, this attempt's
     * outputs are kept on the record as their own group (`earlier`, `restoreLockedAny`), so a states answer that was wrong (a
     * replica behind) does not lose the payment (review of 59bb80b1, H).
     *
     * A plain send (`kind` 'send', not locked, not `fixed`): its outputs are seed outputs at counters, which say nothing either
     * way. Marked only when the states answer and show no piece unspent: then its ranges stay on the record, it is not set out
     * again, and `lost` restores them (review of 59bb80b1, K: sent again, refused "spent", the record let go and paid a second
     * time from other pieces, 8155 for 8667). No states: set out again, as before.
     *
     * And a split, a merge, and a receive with its token's pieces (`theirs`) the same (outside review of Build 32, H4): their outputs
     * are seed outputs too, and set out again on "already signed" for a swap the mint had made (a request delivered twice), the
     * first attempt's ranges came off the record, the retry was told "spent" and the record let go, the money stranded at counters
     * (768 of a Lightning payment's split, a receive's 500). "Pending" (11004) with no states: held as made, as a locked send is:
     * the mint has the request and is making it; set out again, it was told "spent" and dropped (512 for good). */
    function signedCheck(e, from) {
      var plain = statesChecked && !locked;
      if ((!locked && !plain) || !alreadySigned(e) || neverSent(e)) throw e;
      var mark = function () { try { e.foxyMadeHere = true; } catch (xM) {} throw e; };
      var again = function () {
        if (locked && Array.isArray(rec.locked) && rec.locked.length) {
          var mine = recorder.list().slice(from || 0).map(copyRange);
          rec.earlier = (Array.isArray(rec.earlier) ? rec.earlier : []).concat([{ locked: rec.locked.slice(), outputs: mine }]).slice(-4);
        }
        throw e;
      };
      var ins = (theirsKind ? theirs : Array.isArray(rec.inputs) ? rec.inputs : []).filter(function (p) { return p && p.secret; });
      var witness = function () {
        if (mintKind(e) === 'outputs-pending') return mark();
        if (plain) throw e;
        return lockedSeen(w, rec.locked).then(function (seen) { return seen ? mark() : again(); },
                                              function (x) { if (x === e) throw e; return mark(); });
      };
      if (!ins.length) return witness();
      return statesOf(w, ins).then(function (states) {
        var known = states.length === ins.length && states.every(function (st) { return st === 'UNSPENT' || st === 'SPENT'; });
        if (known && states.some(function (st) { return st === 'UNSPENT'; })) return again();
        if (plain && (states.length !== ins.length || states.some(function (st) { return st !== 'SPENT' && st !== 'PENDING'; }))) throw e;
        return mark();
      }, function () { return witness(); });
    }

    /* The request failed, or the transport gave up on it: what became of the swap
     * is not known, and the mint is asked for the outputs it reserved, on a circuit
     * made for the asking and not the one that went silent. */
    function lost(label, e) {
      // refused, or never sent at all: nothing of it is at the mint to restore
      /* Fixed outputs the mint has signed before. Either this very swap (its
       * answer lost, and found below), or this phone's counters are behind
       * what the mint has seen of its seed: then they are moved on, as any
       * other swap's are before it tries again (`onceMoreIfSigned`), so
       * that the next payment set out here is not refused the same way. */
      /* (Not for outputs made with no counter, a card's payment taken with no route (`cardFreePrepare`, `free` on its ranges): their
       * secrets are random, so "already signed" says nothing of this phone's counters, and moving them spent a session's skips for
       * nothing; review of b30/card-money-fix3, L4.) */
      var counted = (fixed || []).some(function (r) { return r && !(Array.isArray(r.free) && r.free.length) && Number(r.count) > 0; });
      if (fixed && counted && alreadySigned(e)) { try { skipSignedCounters(w, COUNTER_SKIPS[1]).then(null, function () {}); } catch (x0) {} }
      /* "Already spent", in any of its forms (`spentSaid`), to a swap whose outputs are this phone's from its seed: the inputs are
       * spent, and this very swap may be what spent them (its request delivered twice, its first answer lost; one answer of the
       * mint's is never the end of it). Not an ending until the mint has been asked for these outputs (NUT-09): they restore, and
       * the money is this phone's; they do not, and a swap whose outputs a signature binds (`fixed`: a card's, or this phone's own
       * key's in a take-back) keeps its record, marked spent and not restored (`unrestored`), and is asked again at later settles
       * (`_recoverSwapsOnce`); any other is let go, as before, once asked. A locked send's outputs are no seed's, and are not asked. */
      var spentOurs = !locked && spentSaid(e) && !neverSent(e) && swapKept(rec.id) && !!(rec.outputs && rec.outputs.length);
      /* A locked send told "spent": the mint is asked for the payment first (`findLocked`, NUT-09), as for no answer at all; this very
       * swap may be what spent its inputs (a raced copy, or a request delivered twice), and its outputs are random, no restore from the
       * words brings them back. Found, it is the payment; not found, it is let go as before (`notRestored`). One NUT-09 more, only when a
       * locked send is refused as spent (outside review of Build 31, C1, the reviewer's change 1). */
      var spentLocked = locked && spentSaid(e) && !neverSent(e) && swapKept(rec.id);
      /* A locked send answered "outputs already signed" or "pending" and taken as made (`signedCheck`):
       * made, or being made. Never dropped here as a refusal: the record is the only thing that can rebuild the payment. */
      var signedLocked = locked && !!(e && e.foxyMadeHere) && swapKept(rec.id);
      /* A plain send the same (`signedCheck`): its outputs are restored from the counters it used, below; never let go as a
       * refusal, nor sent again from other pieces (review of 59bb80b1, K). */
      var madePlain = !locked && !!(e && e.foxyMadeHere) && swapKept(rec.id);
      /* Either: when the lookup does not find the payment, it is held (`lockedUnasked`), never dropped on one empty answer (a
       * replica behind, a proxy's 200), and never settled from its change alone (`swapMade` dropped the record with the payment
       * in it: the probe's A, A2 and D, 8334, 8155 and 808 for 8667 and 808 with a token of 8192). */
      /* And a locked send with an earlier attempt set aside (`earlier`, `signedCheck`: "already signed", the states said not made,
       * and it was set out again), whose retry was refused: that earlier attempt may be the one the mint made (states that were
       * wrong once), and its outputs are random. Looked for before it is let go (outside review of Build 32, H3: 333 for good).
       * Only on that path; an honest refusal is let go here once the states say so (`lockedUnasked`). */
      var heldLocked = spentLocked || signedLocked || (locked && Array.isArray(rec.earlier) && rec.earlier.length > 0 && swapKept(rec.id));
      if (!spentOurs && !heldLocked && !madePlain && !(fixed && alreadySigned(e) && swapKept(rec.id)) && (mintRefused(e) || neverSent(e) || !swapKept(rec.id))) { dropSwap(rec.id); throw e; }
      var notRestored = function () {
        if (fixed) {
          rec.unrestored = rec.unrestored || Math.floor(Date.now() / 1000);
          try { writeSwap(rec, true); }
          catch (xW) { console.error('[foxy] ' + label + ': its record could not be marked spent and not restored (' + ((xW && xW.message) || xW) + ')'); }
          console.warn('[foxy] ' + label + ': the mint says its inputs are spent and has not given its outputs back; the record is kept and asked again later');
          try { e.foxyUnrestored = true; } catch (xE) {}
          throw e;
        }
        dropSwap(rec.id);
        throw e;
      };
      /* A locked send told "spent" whose lookup could not be made: no answer either way. Its inputs wait with the record, as
       * a request with no answer's do (`holdInputs`, which keeps a refusal's in the pile), and the refusal is marked
       * (`foxyLockedUnasked`) so the send is not made again from other pieces (`retryWithoutSpent`): the mint may have made
       * this one, and the next settle looks for it (review of C1, the C1 verifier: 8334 for 8667). */
      /* First the inputs' states (NUT-07, on the lookup's own circuit): a swap is all or nothing, so one of them unspent and
       * none pending says this send was not made, and a piece in it was spent some other way (a stale piece). Then nothing is
       * held, the record goes, and the refusal is left to `retryWithoutSpent` as before (review of 727cd72f, MEDIUM: held,
       * the unspent piece was never given back). States that cannot be had either: held, as above. */
      var lockedUnasked = function () {
        var ins = (Array.isArray(rec.inputs) ? rec.inputs : []).filter(function (p) { return p && p.secret; });
        // (states already read for an "already signed" answer, `signedCheck`: not asked again)
        if (signedLocked) ins = [];
        var hold = function () {
          holdInputs(rec);
          try { e.foxyLockedUnasked = true; } catch (xL) {}
          console.warn('[foxy] ' + label + ': "spent", and the mint could not be asked whether this send made it; it waits with its record');
          throw e;
        };
        if (!ins.length) return hold();
        return statesOf(w2, ins).then(function (states) {
          /* Every state known (UNSPENT or SPENT), not merely none pending: one unknown beside an UNSPENT let a made payment go
           * (outside review of Build 32, M11: 8500 for good). */
          var none = states.length === ins.length && states.every(function (st) { return st === 'UNSPENT' || st === 'SPENT'; });
          /* All of them UNSPENT after "spent": that answer and this one cannot both be true of one mint, and a mint whose reads
           * come from a replica behind gives both (its lookup came back empty too). One such answer does not end it: the send
           * waits with its record and its pieces held, and the next settle asks again (`finishLockedSend`, NUT-09 then NUT-07),
           * and lets it go there when they are still unspent. Only on this path; one piece spent beside the unspent ones (a stale
           * piece, an honest "spent") is let go at once, as before. (Beyond the outside review of Build 32, the M0 hole: an empty
           * NUT-09 and one all-UNSPENT NUT-07 dropped a made payment, paid again from other pieces.) */
          var allUnspent = states.length === ins.length && states.every(function (st) { return st === 'UNSPENT'; });
          if (spentLocked && allUnspent) {
            console.warn('[foxy] ' + label + ': "spent", and every piece of it unspent: one answer is wrong; it waits with its record and the next settle asks again');
            // (this answer is the first of the two `finishLockedSend` needs to let it go: the next settle's is the second)
            if (!rec.unspentAt) markUnspent(rec);
            return hold();
          }
          if (none && states.some(function (st) { return st === 'UNSPENT'; })) {
            dropSwap(rec.id);
            console.warn('[foxy] ' + label + ': "spent", and some of its pieces are unspent: not made; a piece was spent elsewhere');
            throw e;
          }
          return hold();
        }, function () { return hold(); });
      };
      var w2 = onCircuit(w);
      console.warn('[foxy] ' + label + ': no answer from the mint (' + String((e && e.message) || e).slice(0, 60) +
        '); asking for the outputs it reserved, on another circuit');
      var first = locked ? findLocked(w2) : Promise.resolve(null);
      return first.then(function (both) {
        if (both) {
          letGoNow();
          /* Not dropped here. The caller writes the change first and clears
           * the record after, so a pile that cannot be written leaves the
           * record in place and the next connect tries again (W6). */
          throw lockedMade(both);
        }
        if (phase === 'parked') throw parkedError();
        if (heldLocked) { letGoNow(); return lockedUnasked(); }
        return restoreSwap(w2, rec).then(function (got) {
          letGoNow();
          if (!got.take) {
            // signed, and none of it unspent and unheld: nothing there to add, ever.
            // Unspent but not what this swap made: the record stays, nothing is added.
            if (got.signed && !got.live.length) { dropSwap(rec.id); releaseHeld(rec.id, false); }
            // "already spent", and nothing at its counters: kept where its outputs are bound, else let go (`notRestored`)
            else if ((spentOurs || spentLocked) && !got.signed) return notRestored();
            // a plain send the mint has taken the pieces for and not signed yet ("pending"): held with its record, asked again later
            else if (madePlain && !got.signed) {
              holdInputs(rec);
              try { e.foxyLockedUnasked = true; } catch (xP) {}
            }
            else if (!got.signed) holdInputs(rec, e);
            throw e;
          }
          return swapMade(w2, got.take);
        }, function (x) {
          if (x && (x.recovered || x.parked)) throw x;
          letGoNow();
          /* "already spent" and the mint not asked for the outputs: a bound swap's record is kept as spent and not restored, and
           * marked as not asked (`foxyNotAsked`): a NUT-09 that could not be reached is no answer, and counts toward nothing */
          if (spentOurs && fixed && swapKept(rec.id)) { try { e.foxyNotAsked = true; } catch (xN) {} return notRestored(); }
          if (heldLocked && swapKept(rec.id)) return lockedUnasked();
          // (a plain send taken as made, `madePlain`: held whatever the answer was, since the answer was a refusal)
          if (madePlain && swapKept(rec.id)) { holdInputs(rec); try { e.foxyLockedUnasked = true; } catch (xQ) {} throw e; }
          // the mint could not be asked (offline): the inputs wait with the record
          if (swapKept(rec.id)) holdInputs(rec, e);
          throw e;
        });
      }, function (x) {
        if (x && (x.recovered || x.parked)) throw x;
        letGoNow();
        if (heldLocked && swapKept(rec.id)) return lockedUnasked();
        if (swapKept(rec.id)) holdInputs(rec, e);
        throw e;
      });
    }

    /* A swap let go of by its caller while `lost` was asking the mint (`park`): what the asking comes to is not used. The
     * record stays, its inputs held by the caller, and the recovery settles it. What `lost` does after this, up to its
     * pile write, runs with no wait in between, so a park cannot come in the middle of it. */
    function letGoNow() {
      if (phase === 'parked') throw parkedError();
    }

    return {
      record: rec,
      run: function (label, fn) {
        liveSwap[rec.id] = true;
        // a refusal an earlier job left on this view is not this swap's (`foxyRefuse`)
        try { if (w && w.foxyCircuit) w.foxyRefuse = false; } catch (x) {}
        var settled = function () { delete liveSwap[rec.id]; };
        var going;
        // a record that could not be written before anything was asked (`fixed`) is a refusal, not a throw
        try { going = this._run(label, fn); } catch (e) { settled(); return Promise.reject(e); }
        // (what it reserved is in the ledger of counters from the moment it was reserved, and its landing is read from the mint's answer:
        // 03-seed-counters-logs.js `counterOutBegin`, `counterOutSigned`. Nothing is counted or cleared here.)
        return going.then(function (r) { settled(); return r; }, function (e) {
          settled();
          // what it reserved and the mint signed none of, said on the error for the caller's own counts (an Ecash ID request's refusals)
          try { if (e && typeof e === 'object') e.foxyReserved = (e.recovered ? 0 : recorder.burnt()); } catch (x) {}
          throw e;
        });
      },
      _run: function (label, fn) {
        asked = label;
        /* Watched inside the retried body, not around it.
         *
         * `onceMoreIfSigned` runs the body again when the mint says it has seen
         * these outputs before, and the watch used to be armed once outside it
         * and released when the first attempt settled — so the second attempt's
         * outputs, the ones the mint actually signed, were recorded nowhere,
         * while the first attempt's refused ones stayed in the record and were
         * restored against for ever. Each attempt records its own,
         * and starts by forgetting the last one's: outputs the mint refused as
         * already signed are not this wallet's to rebuild. */
        if (fixed) writeBefore();
        var request = (fixed ? function (w0, l0, body) { return body(); } : onceMoreIfSigned)(w, label, function () {
          // a retry on used counters, after the swap was found at the mint while the request was out: not sent
          if (phase !== 'out') return Promise.reject(new Error('This swap was settled while its request was out; it is not sent again.'));
          var stop = null;
          if (locked) {
            rec.locked = [];
            stop = watchLockedOutputs(function (made) {
              if (phase === 'found') return;
              rec.locked = (rec.locked || []).concat(made.map(lockedRow).filter(Boolean));
              // thrown through to cashu-ts, which is making these outputs for the request: it is not sent
              writeBefore();
            }, w);
          }
          var release = function () { if (stop) { stop(); stop = null; } };
          releases.push(release);
          /* (a send's "already signed" read inside the attempt, so the recorder keeps its ranges when it was made, `signedCheck`) */
          var tried = !statesChecked ? function () { return fn(superseded); } : function () {
            var from = recorder.list().length;
            var call;
            try { call = Promise.resolve(fn(superseded)); } catch (x) { call = Promise.reject(x); }
            return call.then(null, function (e) { return signedCheck(e, from); });
          };
          return recorder.attempt(tried).then(function (r) { release(); return r; },
                                              function (e) { release(); throw e; });
        });
        return new Promise(function (ok, no) {
          settle = { ok: ok, no: no };
          request.then(function (r) {
            // found at the mint while it was out: this late answer changes nothing
            if (!claim('answered')) { lateParked(); return; }
            stopLooking();
            ok(r);
          }, function (e) {
            // found at the mint while it was out: nor does this late failure
            if (!claim('gave up')) { lateParked(); return; }
            stopLooking();
            Promise.resolve().then(function () { return lost(label, e); }).then(ok, no);
          });
          /* Let go of by its caller while out (`park`): the request has ended now, and the swap is the recovery's from
           * here. Answered as such, which lets `run` say it is no longer this page's to wait on (`liveSwap`). */
          function lateParked() {
            if (phase !== 'parked') return;
            no(parkedError());
          }
        });
      },
      done: function () { dropSwap(rec.id); },
      /* The caller stops waiting on a request that is out and has said nothing (`mergePile`'s deadline). Only once it
       * has left (`swapOut`): one not yet sent may still be stopped at the gate by its record. From here what the
       * request does is not listened to, as when a look has found the swap: no look is made, its counters' watch is let
       * go, so counters another operation reserves are never written to this record, and a retry is not sent. The
       * record stays, and the caller holds its inputs (`holdInputs`). It is not let go by this page (`liveSwap`) until
       * the request has ended, so the recovery never asks about a swap whose request may still reach the mint. Answers
       * whether it was let go of. */
      /* And one whose request has ended with no answer while `lost` asks the mint what became of it (phase 'gave up'):
       * that asking can take as long as a silent mint lets it, and what it comes to is dropped (`letGoNow`). */
      park: function () {
        if (!sent || (phase !== 'out' && phase !== 'gave up')) return false;
        phase = 'parked';
        try {
          stopLooking();
          recorder.stop();
          releases.forEach(function (release) { release(); });
        } catch (x) { console.warn('[foxy] ' + asked + ': a request let go of imperfectly:', x && x.message); }
        console.warn('[foxy] ' + asked + ': no answer yet; its pieces are held and the next recovery settles it');
        return true;
      },
    };
  }

