    /* ---- a bill being collected ------------------------------------------
     *
     * The invoices and their watchers lived in memory, so closing the flow
     * lost every one of them: the payers still had payable invoices, and this
     * wallet had no idea they existed. Kept on disk instead, so a pending
     * split survives a relaunch and can be picked up where it stopped.
     */
    splitSave: function (obj) {
      /* Stamp the mint on the way in.
       *
       * The rows are quote ids, and a quote belongs to the mint that issued
       * it. Without this, a reconcile running while another mint is connected
       * asks that mint about quotes it has never seen — a 400 per row, on
       * every launch. */
      if (obj && !obj.mint) obj.mint = String(mintUrl || '').replace(/\/+$/, '');
      // a bill is collected in sats (hard rule 3: the record says so)
      if (obj && !obj.unit) obj.unit = 'sat';
      // another bill in its place: the requests of the one it replaces are closed (`splitCloseBill`)
      var was = load(K.split, null);
      if (was && was.id && (!obj || obj.id !== was.id)) splitCloseBill(was);
      save(K.split, obj || null);
      return obj;
    },

    splitPending: function () {
      var s = load(K.split, null);
      if (!s || !s.rows || !s.rows.length) return null;
      if (s.rows.every(function (r) { return r.paid; })) return null;
      return s;
    },

    /* The bill's record, finished or not.
     *
     * `splitPending` answers "is anything still owed", so it hides a bill the
     * moment its last share lands. The collecting screen has to see that
     * share land: it read `splitPending`, got nothing, and left the last
     * payer unticked with the money already in history (a share paid by its
     * invoice while Foxy was away, collected by the sweep on return). The
     * record stays on file until the all-paid screen is dismissed
     * (`splitClear`), and this is how that screen reads it. */
    splitRecord: function () {
      var s = load(K.split, null);
      return (s && s.rows && s.rows.length) ? s : null;
    },

    /* Settle every row the split's own watcher missed.
     *
     * Each share is watched with a poll, and a poll can die — backgrounded,
     * a dropped circuit, a timeout — leaving a row "still owed" after the
     * money has arrived. Two sources can answer what the watcher missed:
     *
     *   the ledger — free, instant, but gone if history was cleared
     *   the mint   — authoritative, cannot be deleted from the phone
     *
     * The ledger goes first for the common case. The mint is asked only about
     * rows the ledger could not settle. A row the mint reports PAID has money
     * waiting that nothing claimed, so it is claimed here; ISSUED means a
     * claim was made, and the share is ticked only once that claim's ecash is
     * in the history (recovered here when its answer was lost). Resolves with
     * the number of rows newly marked paid. */
    splitReconcile: function () {
      /* One walk at a time, however many things ask (see `reconciling`). */
      if (reconciling) return reconciling;
      var answer = FoxyWallet._splitReconcileOnce();
      reconciling = answer;
      var free = function () { reconciling = null; };
      answer.then(free, free);
      return answer;
    },

    _splitReconcileOnce: function () {
      var s = load(K.split, null);
      if (!s || !s.rows) return Promise.resolve(0);

      var paid = {};
      load(K.log, []).forEach(function (t) {
        if (t && t.dir === 'in' && t.settled && t.hash) paid[t.hash] = true;
      });
      var n = 0;
      /* The rows this walk marked, by the names of their invoices (see `finish`): `true` for one marked by its own
       * invoice, or the name of the card's payment that marked it. */
      var marked = {};
      function mark(r, card) { r.paid = true; if (r.hash) marked[r.hash] = card || true; n++; }
      s.rows.forEach(function (r) {
        /* Paid by its invoice's own entry, or by a card's payment, which is an entry of its own and is noted on the
         * row as soon as it has a name (`splitNoteCard`). Only an entry that has settled counts, so a payment taken
         * on trust ticks nothing until it has been swapped. */
        if (!r.paid && r.hash && paid[r.hash]) mark(r);
        else if (!r.paid && r.card && paid[r.card]) mark(r, r.card);
      });

      function finish() {
        if (!n) return n;
        /* Onto the record as it is now, and not over it.
         *
         * A walk asks the mint a row at a time and can take a while, and the record can change under it: a share
         * ticked by hand, a card's payment noted on a row, another bill begun. Writing back what was read when the
         * walk began would undo all of those. What the walk found is put onto the record as it stands when the walk
         * ends, and nowhere if the bill has gone. */
        var now = load(K.split, null);
        if (!now || !now.rows) return n;
        /* A row marked by a card's payment is ticked only while that payment still stands: on the row as it is now,
         * and settled in the history as it is now. The walk can take a while, and a card's payment kept offline can
         * end unsettled under it (`cardKeptEnd` opens its share again and marks its entry failed): ticking the row
         * from what the walk read at its start said that share was paid with the money gone (red team 2026-11-22,
         * SPL-H1). */
        var settledNow = {};
        load(K.log, []).forEach(function (t) {
          if (t && t.dir === 'in' && t.settled && t.hash) settledNow[t.hash] = true;
        });
        now.rows.forEach(function (r, k) {
          var how = r.hash && marked[r.hash];
          if (!how) return;
          if (how !== true && !(r.card === how && settledNow[how])) {
            console.warn('[foxy] split: a card\u2019s payment that marked a share no longer stands \u2014 the share stays owed');
            n -= 1;
            return;
          }
          r.paid = true; splitCloseShare(now, k);
        });
        if (now.rows.every(function (r) { return r.paid; })) {
          /* Marked, not deleted.
           *
           * The collecting screen reads this object on every render. Deleting
           * it the moment the last share landed pulled the data out from
           * under the screen: every amount went to $0.00 and the final payer
           * stayed pending forever, while the payment sat in history.
           *
           * splitClear() removes it when the all-paid screen is dismissed. */
          now.done = true;
          save(K.split, now);
          console.log('[foxy] split settled in full');
        } else {
          save(K.split, now);
        }
        console.log('[foxy] split: marked', n, 'row(s) paid');
        return n;
      }

      /* Only rows this mint issued.
       *
       * A split made on one mint, reconciled while another is connected,
       * asked the wrong mint about every unpaid row — a 400 each, on every
       * launch, forever. The melt sweep had the same defect. */
      var hereNow = String(mintUrl || '').replace(/\/+$/, '');
      var splitMint = String(s.mint || '').replace(/\/+$/, '');
      if (splitMint && splitMint !== hereNow) {
        console.log('[foxy] the pending split belongs to', splitMint, '\u2014 not asking', hereNow);
        return Promise.resolve(finish());
      }

      var open = s.rows.filter(function (r) { return !r.paid && r.hash; });
      var w = wallet;
      if (!open.length || !w || !w.checkMintQuoteBolt11 || !routeOpen()) return Promise.resolve(finish());

      // the ledger could not settle these — ask the mint, one at a time
      var chain = Promise.resolve();
      open.forEach(function (r) {
        chain = afterPause(chain).then(function () {
          // each row's invoice on its own circuit
          return onCircuit(w, 'quote:' + r.hash).checkMintQuoteBolt11(r.hash).then(function (q) {
            var state = q && q.state;
            /* ISSUED says somebody claimed the invoice, not that this phone holds what was claimed.
             *
             * It used to tick the share on that word alone. A claim whose answer was lost, a second device on the
             * same words, or a mint that says ISSUED wrongly all read the same, and the collecting screen said that
             * person had paid while the sats were in no balance here. The issued-invoice recovery runs first
             * (`recoverIssued`: the claim's recorded outputs, what the mint signed there and nothing here holds),
             * and the share is ticked only once a settled entry for its invoice is in the history. ISSUED with no
             * ecash on record leaves the share owed: the person can still tick it by hand, and a seed restore finds
             * sats a claim recorded nowhere. */
            if (state === 'ISSUED') {
              return FoxyWallet.recoverIssued(r.hash).then(function () {
                var landed = load(K.log, []).some(function (t) {
                  return t && t.dir === 'in' && t.settled && t.hash === r.hash;
                });
                if (landed) { mark(r); return; }
                console.warn('[foxy] split: the mint says', String(r.hash).slice(0, 12) + '\u2026',
                  'was claimed, but no ecash for it is on this phone \u2014 the share stays owed');
              });
            }
            if (state === 'PAID') {
              /* Not a quote Foxy has given up on, as the sweep and the watcher hold it (15-receiving.js): each claim
               * reserves counters the mint may never sign, and this walk runs on every history load. A refused claim
               * is filed as paid and not collected (`noteClaimTrouble`), so its card offers TRY AGAIN by hand (red
               * team 2026-11-22, SPL-H3). */
              var onFile = load(K.quotes, []).concat(load(K.quotesOld, []))
                .filter(function (e) { return e && e.quote === r.hash; })[0];
              var u = onFile && onFile.unclaimed;
              /* The person paid: the mint says so. The share is ticked as paid, and the money is the invoice's card's to
               * collect (paid, not collected, with TRY AGAIN): left unticked, the collecting screen said they still owed
               * it (red team 2026-11-22, SPL-H3). The invoice's record stays, as a PAID one always does. */
              if (u && (u.gaveUp || u.badSignatures || u.refused >= 3)) {
                console.log('[foxy] split: a share\u2019s invoice is paid and Foxy gave up claiming it: ticked, and left for its card');
                mark(r);
                return;
              }
              // paid and never claimed: the money is at the mint waiting
              return FoxyWallet.claim(r.hash).then(function () {
                mark(r);
              }).catch(function (e) {
                noteClaimTrouble(r.hash, e);
                console.warn('[foxy] split: claim of', r.hash, 'failed —', FoxyWallet.reason(e));
              });
            }
          }).catch(function (e) {
            console.warn('[foxy] split: could not check', r.hash, '—', FoxyWallet.reason(e));
          });
        });
      });
      return chain.then(function () {
        console.log('[foxy] splitReconcile: asked the mint about', open.length, 'row(s)');
        return finish();
      });
    },

    splitMarkPaid: function (hash) {
      var s = load(K.split, null);
      if (!s || !s.rows) return null;
      var hit = false;
      s.rows.forEach(function (r, k) { if (r.hash === hash) { r.paid = true; hit = true; splitCloseShare(s, k); } });
      if (!hit) return s;
      if (s.rows.every(function (r) { return r.paid; })) {
        // marked rather than deleted, so the screen watching it keeps its rows
        s.done = true;
        save(K.split, s);
        console.log('[foxy] split settled in full');
        return s;
      }
      save(K.split, s);
      return s;
    },

    /* A share paid by a card: the entry of the card's payment, noted on the share's row before that entry exists.
     *
     * A card's payment is an entry of its own and not the share's invoice's, so nothing else would know which share it
     * pays: the reconcile marks a row by its invoice's entry. The app notes the card's as soon as the card has signed,
     * when its name is known and the mint has not yet answered, or when a payment taken with no route is kept. Then
     * however late that entry settles (the wallet's own settling when it connects, or the swap of a payment taken on
     * trust), the reconcile marks the row. A refused payment never settles, and one taken on trust is pending until it
     * has been swapped, so neither ticks a share. Answers the record, or nothing where no unpaid row has this name. */
    splitNoteCard: function (hash, entry) {
      var s = load(K.split, null);
      if (!s || !s.rows || !hash || !entry) return null;
      var hit = false;
      s.rows.forEach(function (r) { if (r.hash === hash && !r.paid) { r.card = String(entry); hit = true; } });
      if (!hit) return null;
      save(K.split, s);
      return s;
    },

    /* Whether a card's payment noted on a share's row (`splitNoteCard`) still stands: its entry in history being
     * checked or settled. One refused, or one that never got an entry, does not, and the share can be paid again. */
    splitCardOpen: function (entry) {
      if (!entry) return false;
      /* Before its entry is written: the card has signed and the mint has not answered (its pieces' row in
       * foxy.flashcard.taken, not one going back to the card), or it was kept with no route and its swap is still to be
       * made (foxy.flashcard.kept). A second card would pay the share twice (red team 2026-11-23, SPL-H7b). */
      /* By either name the payment is noted under: its pieces' row id while the card is checked (`hash: row.id`), and the
       * entry a payment kept with no route is written as, `'req-' + row.id` (08a-flashcard.js), which the kept record names
       * bare. Read by the bare id alone, a kept payment never stood (review 2026-11-23). */
      var named = function (r) { return !!r && (r.id === entry || 'req-' + r.id === entry); };
      var rows = function (key) { var l = load(key, []); return Array.isArray(l) ? l : []; };
      if (rows('foxy.flashcard.taken').some(function (r) { return named(r) && !r.refund; })) return true;
      if (rows('foxy.flashcard.kept').some(function (r) { return named(r) && (r.state === 'kept' || r.state === 'posting'); })) return true;
      var t = load(K.log, []).filter(function (x) { return x && x.hash === entry; })[0];
      if (!t) return false;
      return t.state !== 'failed' && t.state !== 'refused';
    },

    splitClear: function () {
      var was = load(K.split, null);
      if (was) splitCloseBill(was);
      try { FoxyStore.removeItem(K.split); } catch (e) {}
    },

    /* Has the seed been written down and checked?
     *
     * Survives relaunches, which the old in-state flag did not — so the prompt
     * kept its promise to stop asking. Cleared by a wipe, since a new seed has
     * not been backed up.
     */
    backedUp: function () { return !!load(K.backed, false); },
    setBackedUp: function (v) { save(K.backed, !!v); return !!v; },

    /* A token that was made and not yet marked as handed over. */
    lastToken: function () { return load(K.outtok, null); },

    /* Its token on its note first (`noteLastToken`), so that letting the slot go never lets the only copy go; where the
     * note cannot be written, the slot stays. */
    clearLastToken: function () {
      try { noteLastToken(); FoxyStore.removeItem(K.outtok); }
      catch (e) { console.warn('[foxy] the last token is kept: it could not be put on its note first'); }
    },

    /* The launch reminder about the last token has been shown: once per token. */
    noteTokenReminded: function () {
      var out = load(K.outtok, null);
      if (out && out.token && !out.reminded) save(K.outtok, Object.assign({}, out, { reminded: true }));
    },

    /* Which mint issued this token, without needing to be connected to it.
     * Returns { mint, sats } or null. */
    tokenInfo: function (text) {
      var t = FoxyWallet.unwrap(text);
      if (!/^cashu[AB]/.test(t)) return null;

      // The connected wallet's decoder checks the token belongs to ITS mint, so
      // a token from anywhere else threw and the catch below turned that into
      // a flat "not a Cashu token". Decode with the plain reader first — the
      // whole point here is to read a token before deciding what to do with it.
      /* Two decoders, and which one works depends on the mint.
       *
       * A v2 keyset id is short and only means something alongside that mint's
       * keyset list, so the full decoder throws for any mint whose keysets are
       * not loaded — which is every mint you have not used. That is exactly
       * the case this function exists to handle. getTokenMetadata reads the
       * mint and the amounts without needing any of it.
       */
      /* A v3 token's keyset ids as written, before the decoder reads them: it widens a short id to whichever of the wallet's
       * keysets begins with it, so `01` was taken for a whole keyset (red team FSV-M4). An id is 8 or 33 bytes, or an old
       * 12-character one, or the token is not read. (A v4 token's ids are bytes the decoder alone reads; the mint checks the
       * id at the swap.) */
      if (/^cashuA/.test(t)) {
        var rawIds = [];
        try {
          var bin3 = atob(t.slice(6).replace(/-/g, '+').replace(/_/g, '/'));
          var j3 = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin3, function (ch) { return ch.charCodeAt(0); })));
          (Array.isArray(j3 && j3.token) ? j3.token : []).forEach(function (part) {
            (Array.isArray(part && part.proofs) ? part.proofs : []).forEach(function (pr) { rawIds.push(pr && pr.id); });
          });
        } catch (eRaw) { rawIds = []; }
        if (rawIds.some(function (id) { return typeof id !== 'string' || !(/^[0-9a-f]{16}$|^[0-9a-f]{66}$/i.test(id) || /^[A-Za-z0-9+/]{12}$/.test(id)); })) {
          console.warn('[foxy] token names a keyset id no mint has (not 8 or 33 bytes)');
          return null;
        }
      }
      var d = null, fromMeta = false;
      try {
        d = window.CashuTS.getDecodedToken(t, keysetIdsFor(wallet));
      } catch (e1) {
        try {
          fromMeta = true;
          var meta = window.CashuTS.getTokenMetadata(t);
          d = {
            mint: meta.mint,
            unit: meta.unit,
            proofs: (meta.incompleteProofs || []).map(function (pr, k) {
              return Object.assign({ amount: (meta.proofAmounts || [])[k] }, pr);
            }),
          };
        } catch (e2) {
          console.warn('[foxy] token would not decode:', (e2 && e2.message) || e2);
          return null;
        }
      }
      if (!d) return null;

      // v4 puts the proofs at the top level; v3 nests them under token[]
      var mint = d.mint;
      var proofs = d.proofs;
      if (!proofs && Array.isArray(d.token) && d.token.length) {
        proofs = [];
        d.token.forEach(function (part) {
          if (!mint) mint = part.mint;
          (part.proofs || []).forEach(function (pr) { proofs.push(pr); });
        });
      }
      if (!proofs || !proofs.length) {
        console.warn('[foxy] token decoded but held no proofs');
        return null;
      }
      /* The amount is in the token's own unit. It used to be added up as sats
       * whatever the unit, so a $1.00 usd token read as 100 sats. `sats` is
       * that amount only for a sat token; for any other unit it is null, so
       * nothing can mistake cents for sats. */
      var unit = String(d.unit || 'sat').trim().toLowerCase() || 'sat';
      /* Every proof a whole, positive amount, and a total that counts exactly.
       * A crafted token of 2^53-sat proofs added up to a wrong total
       * (tests/fuzz-parsers.js); no mint signs amounts like that. */
      var badAmount = proofs.some(function (pr) {
        var a = satsOf(pr && pr.amount);
        return !(Number.isSafeInteger(a) && a > 0);
      });
      // and, where the keyset is here, an amount it has a key for (`amountsIssued`, neon CRIT-01)
      if (badAmount || !amountsIssued(wallet, proofs) || !Number.isSafeInteger(sumProofs(proofs))) {
        console.warn('[foxy] token holds an amount no mint issues');
        return null;
      }
      /* And every proof the shape a mint signs: a secret of text, C a compressed point (33 bytes), a keyset id of 8 or 33 bytes
       * (or an old 12-character one), and where they are given a DLEQ of three 32-byte numbers and a blinding key of 33 bytes.
       * A v3 token is decoded with no type checks at all: `secret: null` read as an ordinary 5,000, and the checks after this
       * one passed over a proof with no secret as if it were not there (red team FSV-H2, FSV-M4). */
      var HEX32 = /^[0-9a-f]{64}$/i, POINT = /^0[23][0-9a-f]{64}$/i;
      var badShape = proofs.some(function (pr) {
        if (!pr || typeof pr.secret !== 'string' || !pr.secret || pr.secret.length > 10000) return true;
        if (typeof pr.C !== 'string' || !POINT.test(pr.C)) return true;
        // (read by `getTokenMetadata`, a token of a mint whose keysets are not here: its proofs come with no id, read again at the take)
        if (!(fromMeta && pr.id == null)
            && (typeof pr.id !== 'string' || !(/^[0-9a-f]{16}$|^[0-9a-f]{66}$/i.test(pr.id) || /^[A-Za-z0-9+/]{12}$/.test(pr.id)))) return true;
        if (pr.dleq != null) {
          if (typeof pr.dleq !== 'object' || !HEX32.test(String(pr.dleq.e)) || !HEX32.test(String(pr.dleq.s))) return true;
          if (pr.dleq.r != null && !HEX32.test(String(pr.dleq.r))) return true;
        }
        if (pr.p2pk_e != null && !(typeof pr.p2pk_e === 'string' && POINT.test(pr.p2pk_e))) return true;
        return false;
      });
      if (badShape || typeof (mint == null ? '' : mint) !== 'string') {
        console.warn('[foxy] token holds a proof no mint signs (its secret, C, keyset id or DLEQ is not one)');
        return null;
      }
      var amount = sumProofs(proofs);
      return {
        mint: String(mint || '').replace(/\/+$/, ''),
        unit: unit,
        amount: amount,
        sats: unit === 'sat' ? amount : null,
        proofs: proofs,
        // the token's own note, which is where a key for change rides (`changeNoteOf`)
        memo: typeof d.memo === 'string' ? d.memo.slice(0, 200) : '',
      };
    },

    /* Take a bearer token, whichever mint issued it.
     *
     * Ecash is only redeemable at the mint that signed it, so a token from
     * elsewhere means connecting there and filing it under that mint. That is
     * a real consequence — the wallet gains a mint — so the caller is told
     * which one, and whether it had to switch.
     */
    /* `opts.unlockWith`: the private key this phone put in a payment request,
     * for proofs the payer locked to it (NUT-11). Without it, a locked token is
     * refused exactly as before — a lock somebody else chose is not this
     * wallet's money. */
    /* The public half of a lock key, which both the claim and the hand-on need to
     * ask "is this locked to me". One copy: it was a local inside receiveToken,
     * and forwardLocked reaching for it is the second caller that makes it worth
     * naming once. */
    _lockPubOf: function (k) {
      return hexOf(window.CashuTS.getPubKeyFromPrivKey(bytesOfHex(k)));
    },

    /* Hand ecash locked to this phone straight on, without swapping it in first.
     *
     * A P2PK proof is spent by whoever submits it with a valid witness — NUT-11's
     * signature authorises the spend, and with SIG_INPUTS it says nothing about
     * who creates the outputs. So this phone can sign a locked proof and give it
     * away, and the next person redeems it. Signing is local: the key comes from
     * the seed on the phone, no mint is asked anything, and `assertRoute` is not
     * called because nothing leaves.
     *
     * Why it exists. Locked ecash arrives and waits in `foxy.req.unclaimed` until
     * there is a route to swap it in, and Foxy's balance counts it meanwhile —
     * "a balance that counts unswapped sats has to be able to spend them"
     * (20-helpers.js). Offline it could not. That was the one place the balance
     * lied, and it is also what made offline change a one-way ratchet: every
     * payment taken in locked ecash was money that could not go out again until
     * the phone found a network.
     *
     * What it refuses. A token not locked to a key this phone holds. A SIG_ALL
     * lock, whose signature commits to the outputs as well, so it cannot be
     * handed to somebody who will choose their own. A proof whose signature does
     * not verify once made — checked here rather than discovered by the person
     * it was given to. And a second attempt at the same proofs: the secrets go on
     * a handed-on list, because the one failure that costs somebody else money is
     * giving the same signed proof to two people.
     *
     * What it does not do. It does not know whether the recipient is online, and
     * a signed proof is bearer money from the moment the witness exists — so the
     * caller hands it over a sealed link, and only to somebody who can redeem it
     * now. That is the payer's own rule (an offline party takes only locked
     * ecash), reflected. */
    forwardLocked: function (text, opts) {
      var w;
      try { w = needLocal(); } catch (e) { return Promise.reject(e); }
      var CT = window.CashuTS;
      if (!CT || !CT.signP2PKProofs) {
        return Promise.reject(new Error('This build cannot sign locked ecash.'));
      }
      var tok = FoxyWallet.tokenInfo(text);
      if (!tok || !tok.proofs || !tok.proofs.length) {
        return Promise.reject(new Error('That is not a Cashu token.'));
      }
      var locked = lockedProofs(tok.proofs);
      if (locked.length !== tok.proofs.length) {
        return Promise.reject(new Error('That ecash is not locked, so it can be handed on as it is.'));
      }
      try { if (CT.isP2PKSigAll && CT.isP2PKSigAll(tok.proofs)) {
        return Promise.reject(new Error('That lock signs the whole payment, so it cannot be passed on.'));
      } } catch (e) {}
      /* What the callback needs, read before it: the type check cannot narrow `tok`
       * across a closure, and `receiveToken` solves the same thing the same way a
       * few lines down ("not null, in the callbacks below as well"). */
      var mineProofs = tok.proofs;
      var at = String(tok.mint || '').replace(/\/+$/, '');
      // and its unit, read here for the same reason
      var tokUnit = unitOf(tok.unit) || 'sat';
      var already = mineProofs.filter(function (pr) { return handedOn(pr.secret); });
      if (already.length) {
        return Promise.reject(new Error('That ecash has already been handed on once.'));
      }
      // room on the handed-on list before anything is signed (`handedRoom`): a note that cannot be kept stops it here
      try { handedRoom(mineProofs.length); } catch (eRoom) { return Promise.reject(eRoom); }
      return lockKeyMatching(lockedTo(mineProofs[0]), FoxyWallet._lockPubOf).then(function (key) {
        var mine = '';
        try { mine = key ? FoxyWallet._lockPubOf(key) : ''; } catch (e) { mine = ''; }
        var ours = mine && mineProofs.every(function (pr) { return onlyLockedTo(pr, mine); });
        if (!ours) throw new Error(LOCKED);
        var signed = CT.signP2PKProofs(mineProofs, key);
        /* Checked before it is handed over, with the same verifier a mint would
         * use, because the person who finds out otherwise is the one who was
         * given it. */
        if (CT.isP2PKSpendAuthorised) {
          var bad = signed.filter(function (pr) {
            try { return !CT.isP2PKSpendAuthorised(pr); } catch (e) { return true; }
          });
          if (bad.length) throw new Error('This phone could not sign that ecash.');
        }
        /* Written down before the token exists, and `mustSave`, for the same
         * reason the unclaimed store is: a note that does not land would let the
         * same proofs go out twice. */
        // in the token's own unit: a dollar row handed on is dollars (`encodeToken` refuses a mismatch)
        var out = encodeToken(at, signed, tokUnit);
        /* `defer`: signed and nothing written. A payment out of several
         * locked payments signs them one after another, each a trip to the
         * keychain, and each used to be struck off as it was signed — before
         * the token that would carry it existed. Killed, or refused the
         * second key, the pieces signed first were in no pile, no waiting
         * payment and no token: 256 of 602 sats
         * (offline-cross-scenarios.js `fwd-kill`, `fwd-refuse`). The caller
         * strikes them all off together once the token is saved. */
        var fu = tokUnit;
        if (opts && opts.defer) {
          return { token: out, sats: fu === 'sat' ? sumProofs(signed) : 0, unit: fu, amount: sumProofs(signed), signed: signed };
        }
        rememberHandedOn(signed);
        // by the pieces, so a row handed on in part keeps the rest
        takeFromUnclaimed(signed);
        console.log('[foxy] handed on ' + (fu === 'sat' ? sumProofs(signed) + ' sats' : moneyWords(sumProofs(signed), fu)) + ' of locked ecash, signed here');
        return { token: out, sats: fu === 'sat' ? sumProofs(signed) : 0, unit: fu, amount: sumProofs(signed) };
      });
    },

    /* What the balance counts and a payment cannot use: money accepted at
     * risk, which is somebody else's to spend until it has been swapped in.
     * Said where a payment falls short, because the balance on the screen
     * says there is enough (300 sats more was shown than could be spent,
     * and nothing to say why). '' when there is none. */
    _atRiskNote: function () {
      var n = 0;
      try { FoxyWallet.trustedWaiting().forEach(function (t) { n += Number(t.sats) || 0; }); } catch (e) { n = 0; }
      // and a card's payments kept with no route: in the balance, signed to this phone, and not to be handed on before they settle
      var c = 0;
      try { cardKeptWaiting().forEach(function (t) { c += Number(t.sats) || 0; }); } catch (e) { c = 0; }
      return (n > 0 ? ' Another ' + n + ' sats were accepted at risk and cannot be spent until this phone is online.' : '')
        + (c > 0 ? (n > 0 ? ' And ' : ' Another ') + c + ' sats a card paid while this phone was offline cannot be spent until the mint has settled them.' : '');
    },

    /* A token's note asking for change: { changeTo, asked }, or null. */
    changeNoteOf: function (text) {
      var info = null;
      try { info = FoxyWallet.tokenInfo(text); } catch (e) { info = null; }
      var m = info && typeof info.memo === 'string'
        ? /^foxy:change:(0[23][0-9a-f]{64}):(\d{1,12})$/i.exec(info.memo) : null;
      if (!m) return null;
      var asked = Number(m[2]);
      if (!(Number.isSafeInteger(asked) && asked > 0)) return null;
      return { changeTo: m[1].toLowerCase(), asked: asked };
    },

    /* The open request of this phone's that a token's change note answers: its id, or ''.
     *
     * The note is the payer's word, in ecash anybody can make: `foxy:change:<key>:1` on a
     * 10,000-sat token made 9,999 sats of change locked to a stranger's key out of any receive,
     * and PAID said 10,000 (red team 2026-11-22, POS-C2). So change is made only for what this
     * phone asked: a sat request still open here, at the mint the token was taken at, for the
     * amount the note names — or more, which leaves this phone no less than it asked — and, for
     * a till's sale asked at a price that may be old, within the till's 2% under it
     * (08d-till.js `tillNearPrice`). */
    changeAskOpen: function (asked, mint, onScreen) {
      var want = Math.round(Number(asked) || 0);
      var at = canonicalMint(String(mint || ''));
      if (!(want > 0) || !at) return '';
      /* Only the request made last, over every unit and mint: the one on the screen (with its twin in the other currency and the
       * other shares of its bill). An older, smaller one still open from a screen since closed let a full-price token name its
       * amount and take the difference back as change (neon HIGH-08); taking the newest of the sat requests at the token's mint
       * alone still answered by the stale one while the screen asked in dollars or at another mint (review of b32/wallet, F4). */
      var now = Date.now();
      var live = Object.keys(openRequests).filter(function (id) {
        var o = openRequests[id];
        return !!o && !o.twinPaid && !o.closed && Date.now() - (Number(o.at) || 0) <= OPEN_REQUEST_MS && (Number(o.at) || 0) <= now + 60000;
      });
      var newest = '';
      live.forEach(function (id) { if (!newest || (Number(openRequests[id].at) || 0) > (Number(openRequests[newest].at) || 0)) newest = id; });
      if (!newest) return '';
      var top = openRequests[newest];
      var groupOf = function (o) { var m = /^(split:[^:]+:)/.exec(String((o && o.purpose) || '')); return m ? m[1] : ''; };
      var group = groupOf(top);
      var inGroup = function (id) {
        var o = openRequests[id];
        return id === newest || (typeof top.twin === 'string' && top.twin === id) || (typeof o.twin === 'string' && o.twin === newest)
          || (!!group && groupOf(o) === group);
      };
      /* And on screen, where the app can say what its screen shows (`_requestsOnScreen`, 12-receive.js `requestsOnScreen`): the
       * newest request, or one of its group, must be one of them. A stale one alone, its screen closed and nothing newer made,
       * still answered (review of b32/wallet, F4 residual; backlog 492). `onScreen`: what the receive screen's SCAN saw as it
       * scanned, before it closed (`receiveToken`'s opts), over what the hook says now. An app that cannot say answers none; a
       * page with no app hook (a browser, a test) is as before. */
      var hook = typeof FoxyWallet !== 'undefined' && FoxyWallet && typeof FoxyWallet._requestsOnScreen === 'function' ? FoxyWallet._requestsOnScreen : null;
      if (Array.isArray(onScreen) || hook) {
        var shown = Array.isArray(onScreen) ? onScreen : null;
        if (!shown) { try { shown = hook(); } catch (eS) { shown = null; } }
        if (!Array.isArray(shown) || !shown.some(function (id) { return typeof id === 'string' && Object.prototype.hasOwnProperty.call(openRequests, id) && inGroup(id); })) return '';
      }
      for (var i = 0; i < live.length; i++) {
        var o = openRequests[live[i]];
        if (!inGroup(live[i]) || recordUnit(o) !== 'sat') continue;
        /* (whose change was made for a scanned token already: one request lets one payment ask for change, red team 2026-11-23,
         * POS-C2 residual) */
        if (o.changeAnswered) continue;
        var n = amountOfRecord(o);
        if (!(n > 0)) continue;
        var mints = [o.mint].concat(Array.isArray(o.mints) ? o.mints : []);
        if (!mints.some(function (m) { return canonicalMint(String(m || '')) === at; })) continue;
        if (want >= n || (o.purpose === 'till' && tillPricedOf(o) && tillNearPrice(want, n))) return live[i];
      }
      return '';
    },

    // The request `id` (`changeAskOpen`) has had the change a scanned token asked for made: it lets no second one ask (POS-C2)
    changeAskAnswered: function (id) {
      var o = id && Object.prototype.hasOwnProperty.call(openRequests, id) ? openRequests[id] : null;
      if (!o) return;
      o.changeAnswered = true;
      saveOpenRequests();
    },

    /* The change a scanned token asked for, made and shown.
     *
     * The payer had no route and no exact pieces, so it paid over and named a
     * key. This phone has the money — the swap has come back, which is the
     * whole of the risk — and makes the difference locked to that key. There
     * is no link to hand it over, so it is shown as a code for the payer to
     * scan, and kept on the payment's entry in case they have walked off.
     * Nothing is made with no route, no note, or nothing over. */
    changeForScanned: function (text, got) {
      var changeInHand = FoxyWallet._changeInHand || (FoxyWallet._changeInHand = {});
      var note = FoxyWallet.changeNoteOf(text);
      var paid = Math.round(Number(got && (got.gross != null ? got.gross : got.sats)) || 0);
      if (!note || !got || got.kept || !(Number(got.changeDue) > 0) || !(paid > note.asked) || !routeOpen()) {
        return Promise.resolve(null);
      }
      // from the mint the token was taken at, which is the one this phone is on: never another mint's money (POS-C2)
      if (!got.mint || canonicalMint(String(got.mint)) !== canonicalMint(String(mintUrl || ''))) {
        console.warn('[foxy] change for a scanned token was not made: the phone is no longer on the mint it was taken at');
        // this phone kept the lot, and its entry says so, not change waiting for good (neon HIGH-08)
        if (got.hash && FoxyWallet.changeSettled) { try { FoxyWallet.changeSettled(String(got.hash), 0); } catch (eS) {} }
        return Promise.resolve(null);
      }
      var asked = note.asked;
      var owed = paid - asked;
      var hash = String(got.hash || '');
      /* Once. `receiveToken` calls this itself for every door a token comes
       * through (99-proof-lock-and-export.js), and anything else that called
       * it as well made the change a second time out of the receiver's own
       * money: 300 asked, 215 kept (offline-cross-scenarios.js `over-cut`).
       * A payment whose change is being made, or has been, makes none. */
      if (hash) {
        if (changeInHand[hash]) return Promise.resolve(null);
        var done = null;
        try { done = FoxyWallet.tagsFor ? FoxyWallet.tagsFor(hash) : null; } catch (eT) { done = null; }
        if (done && done.changeToken) return Promise.resolve(null);
        changeInHand[hash] = true;
      }
      // less what it costs to make and to take; nothing when that leaves nothing (`changeFor`)
      var back = changeFromPile(wallet, owed);
      if (!(back > 0)) {
        // nothing left to make once its cost is taken: kept, and said so on its entry (neon HIGH-08)
        if (hash && FoxyWallet.changeSettled) { try { FoxyWallet.changeSettled(hash, 0); } catch (eS) {} }
        return Promise.resolve(null);
      }
      console.log('[foxy] a scanned token paid ' + paid + ' for ' + note.asked
        + ' and named a key: making ' + owed + ' sats of change locked to it');
      /* Said before the change is made, so the screen can hold the payment's
       * confirmation behind the change card (11-cards.js, changeStuckCard). */
      if (typeof FoxyWallet._onChangeMaking === 'function') {
        try { FoxyWallet._onChangeMaking({ sats: owed, hash: hash }); } catch (x) {}
      }
      return FoxyWallet.sendToken(back, { unit: 'sat', lockTo: note.changeTo, purpose: 'change', forHash: hash, owed: owed })
        .then(function (made) {
          if (hash) settleChangeMade(hash, owed, { sats: made.sats, fee: made.fee, back: back });
          if (hash) {
            try {
              FoxyWallet.tag(hash, { token: String(made.token || ''), handed: 'tap', owedChange: true,
                                     changeToken: String(made.token || '') });
              amendTx(hash, { changeState: 'not handed' });
            } catch (e) { console.warn('[foxy] the change could not be put on its entry:', e && e.message); }
          }
          if (typeof FoxyWallet._onChangeStuck === 'function') {
            try { FoxyWallet._onChangeStuck({ sats: owed, token: made.token, hash: hash, why: 'scanned', paid: paid, asked: asked }); }
            catch (x) { console.warn('[foxy] the change card could not be raised:', x && x.message); }
          }
          return { sats: owed, token: made.token };
        }, function (e) {
          console.warn('[foxy] change of ' + owed + ' sats for a scanned token could not be made: '
            + (e && e.message));
          // this phone kept the lot, and its entry says so
          if (hash && FoxyWallet.changeSettled) FoxyWallet.changeSettled(hash, 0);
          return null;
        });
    },

    receiveToken: function (text, opts) {
      /* The route is asserted below, once it is known what kind of token this
       * is, and not here.
       *
       * Asserted here, a token scanned or pasted with no route was refused
       * before anybody looked at it — including one locked to this very phone,
       * which needs no mint to be safe and is exactly what an offline receiver
       * is meant to be able to take. It happened face to face: the tap's
       * delivery failed, the payer showed the token instead, SCAN on the receive
       * screen said COULD NOT REACH THE MINT. */
      var unlockWith = opts && typeof opts.unlockWith === 'string' ? opts.unlockWith : '';
      /* The history entry this claim belongs to, where one is already written.
       *
       * Ecash locked to this phone is written into history the moment it
       * arrives, not when it is swapped in — the swap is bookkeeping, and it
       * is deliberately held back by minutes so the mint cannot pair it with
       * the payer's (_requestPaid). Without this the swap wrote a second entry
       * and the same sats appeared twice. Named, it amends the first. */
      var into = opts && typeof opts.hash === 'string' ? opts.hash : '';
      // the pieces this swap gives for the amount kept are held for a card's payment out of this phone (08a-flashcard.js, `cardOutHold`)
      var holdAs = (opts && opts.holdAs && opts.holdAs.id) ? opts.holdAs : null;
      var info = FoxyWallet.tokenInfo(text);
      if (!info) {
        // (marked so: a waiting row of it is never ecash, and is set aside after a few walks, `claimUnclaimed`)
        var notToken = /** @type {any} */ (new Error('That is not a Cashu token.'));
        notToken.foxyNotEcash = true;
        return Promise.reject(notToken);
      }
      var tok = info;           // not null, in the callbacks below as well
      /* Each piece once. A token is worth the sum of its pieces, and one
       * repeated was counted for each time it appeared — kept offline as 128
       * sats for 64 (`repeatedProof`). */
      if (repeatedProof(tok.proofs || [])) {
        return Promise.reject(new Error('That token names the same ecash more than once, so it is not worth what it says. Nothing was taken.'));
      }
      var unit = unitOf(tok.unit);
      if (!unit) {
        return Promise.reject(new Error('That token is in a unit Foxy does not know (' +
          String(tok.unit).slice(0, 16) + '), so it was not taken.'));
      }
      if (!tok.amount) return Promise.reject(new Error('That token is empty.'));
      /* Locked proofs, and whether they are locked to us.
       *
       * Every one of them has to name the key this phone holds. A token that
       * mixes a lock we can open with one we cannot is refused whole rather
       * than half-claimed. */
      var locked = lockedProofs(tok.proofs);
      /* A promise where this used to be three lines.
       *
       * The key a request locks ecash to is derived from the seed now
       * (07-request-delivery.js), and the seed is on the phone, so finding the
       * key that opens a token is a round trip. Nothing else about the rule
       * moved: every proof must name the one key this phone holds, and a lock
       * this phone never asked for is refused as it always was. */
      /* Already signed for, by whoever it was locked to.
       *
       * A P2PK proof carrying a witness that verifies needs no key from anybody:
       * NUT-11's signature is the authorisation, and with SIG_INPUTS it says
       * nothing about who creates the outputs — so this wallet can swap it as it
       * stands. That is what `forwardLocked` produces on the other phone.
       *
       * Checked with cashu-ts's own verifier rather than by asking whether a
       * witness is merely present, because "has a signature" and "has a signature
       * that works" are different claims and only one of them is worth anything.
       *
       * It widens what is accepted and narrows nothing: a token locked to a
       * stranger with no valid witness is refused exactly as it was, and the mint
       * remains the arbiter of whether these proofs are still unspent. */
      /* Asked of the locked proofs, not of all of them.
       *
       * An offline payer pays out of what it has: signed rows of ecash that
       * arrived locked to it earlier, PLUS plain pieces from its own pile, in
       * one token (`exactWithLocked`). That is its ordinary output, not an edge
       * case. Both tests here demanded every proof in the token be locked, so
       * a token holding one of each failed both — `signedAlready` false, `ours`
       * false — and was refused whole with LOCKED.
       *
       * Which is money stuck at both ends: the receiver cannot claim it, the
       * payer is answered 422 and has already handed over ecash only it could
       * have unlocked. Two phones in testing: a payment that
       * worked for neither.
       *
       * A plain proof needs no authorisation, so it can never be the reason to
       * refuse one. The question is only ever about the locked ones. */
      var signedAlready = (function () {
        var CT = window.CashuTS;
        if (!locked.length || !CT || !CT.isP2PKSpendAuthorised) return false;
        /* One signature over the whole swap (SIG_ALL) is good for the outputs
         * it was made over and no others. This phone can use it only where it
         * holds those outputs: a card's payment, set out here before the card
         * signed (`cardSwapFor`, 08a-flashcard.js). */
        try {
          if (CT.isP2PKSigAll && CT.isP2PKSigAll(tok.proofs)) {
            return !!(locked.length === tok.proofs.length && tok.proofs[0] && tok.proofs[0].witness && cardSwapFor(tok.proofs));
          }
        } catch (e) { return false; }
        return locked.every(function (pr) {
          if (!pr || !pr.witness) return false;
          /* A P2PK lock, and only that: the verifier checks the signature of an HTLC's key too and not its preimage, so an HTLC
           * proof signed by its own key passed, and the phone swapped what the mint then refused (red team FSV-M2). */
          var kind = '';
          try { kind = CT.getSecretKind ? CT.getSecretKind(pr.secret) : JSON.parse(pr.secret)[0]; } catch (eK) { kind = ''; }
          if (kind !== 'P2PK') return false;
          try { return CT.isP2PKSpendAuthorised(pr); } catch (e) { return false; }
        });
      })();
      if (signedAlready) {
        console.log('[foxy] this ecash is locked but already signed for; taking it as it stands');
      }

      // nothing locked, or locked and already signed for: no key is needed
      var opened = (!locked.length || signedAlready) ? Promise.resolve(unlockWith) : (
        /* No key named, but this phone may still hold the one this token is
         * locked to: a payment that arrived and was never claimed can be
         * pasted in afterwards, and by then nobody remembers which request it
         * belonged to. Only locks this phone asked for — or that its seed
         * derives — can be found that way, so a stranger's token is refused
         * exactly as before. */
        /* The first LOCKED proof, not the first proof: an offline payer's token
         * is plain pieces and then locked ones, and the key named by a plain
         * piece is no key at all. */
        unlockWith ? Promise.resolve(unlockWith) : lockKeyMatching(lockedTo(locked[0]), FoxyWallet._lockPubOf)
      ).then(function (key) {
        var mine = '';
        try { mine = key ? FoxyWallet._lockPubOf(key) : ''; } catch (e) { mine = ''; }
        /* Every proof locked to this key and to nobody else. `lockedTo` names
         * the key the lock is written to; `onlyLockedTo` asks who can actually
         * open it, which is the question, and the two differ whenever the
         * secret carries tags (00-header-and-mint-errors.js). */
        // again, only the locked proofs: a plain one is nobody's to open
        var swapNow = !!routeOpen() && !into;
        var ours = mine && locked.every(function (pr) { return onlyLockedTo(pr, mine, { swapNow: swapNow }); });
        if (!ours) {
          /* Ours, but with a deadline on it: said as that, not as somebody
           * else's. Offline it cannot be taken — the sender can have it back
           * when the time passes, and nothing here can swap it first. */
          var oursLater = !!mine && locked.some(function (pr) { return hasLocktime(pr) && sameLockKey(lockedTo(pr), mine); });
          if (oursLater) {
            throw new Error(lockedUntilWords(locked, swapNow));
          }
          throw new Error(LOCKED);
        }
        return key;
      });

      var here = String(mintUrl || '').replace(/\/+$/, '');
      /* `opts.away`: taken at its own mint by a wallet made for it (`awayWallet`), the phone staying on the mint it is
       * on, and filed in that mint's pile: a payment at another of a till's mints (08d-till.js), which stays where it
       * was paid. Without it a token from another mint is taken by going there, as ever. */
      var awayAt = (opts && opts.away && tok.mint && canonicalMint(String(tok.mint)) !== canonicalMint(here))
        ? canonicalMint(String(tok.mint)) : '';
      var switched = !awayAt && tok.mint && tok.mint !== here;

      /* The seed first, before the mint is asked anything: this claim's
       * secrets come from it, and read here the Face ID belongs to the tap
       * that started the receive rather than to the middle of the swap
       * (openSeedForVisit). Nothing depends on the answer — a refusal fails
       * at the read that needs it, as it did before. */
      /* `opened` before it, and its refusal is not caught by the handler below:
       * a token locked to somebody else is refused before this wallet connects
       * to the mint that issued it, which is what it did when the check was a
       * line of its own. */
      /* ---- with no route: locked ecash is kept, nothing else is taken ------
       *
       * Locked to this phone, a token is already final. The sender had to swap
       * at the mint to make it, only this phone can ever spend it, and its DLEQ
       * verifies against the cached keyset without asking anyone anything. So it
       * is written down exactly as a delivered one is (`keepUnclaimed`) and
       * swapped in on the next connect (`claimUnclaimed`), which amends the same
       * history entry rather than adding a second.
       *
       * Anything else is refused, in the words that say why. Unlocked ecash is a
       * race the sender can win, and the only thing that settles it is this
       * phone's own swap. Refused, the sender still holds it and can hand it over
       * again when either phone has a route.
       *
       * This is the same rule `_requestPaid` applies to a payment that arrives
       * over the air; it had simply never been applied to one that arrives
       * through the camera. */
      var offlineKeep = opened.then(function (key) {
        if (routeOpen()) return null;
        /* Only for a token nobody has written down yet.
         *
         * `into` means a caller already has a row for this — `_requestPaid`'s
         * claim, or `claimUnclaimed` walking the list — and that row is the one
         * copy of the money. Keeping a second one here would count the same sats
         * twice and leave one of them behind for ever. Those callers want the
         * old answer: the claim fails, their row stays, and the next connect
         * takes it. */
        if (into) {
          throw new Error('This phone is offline, so the ecash cannot be swapped in yet.'
            + ' It is written down and will be taken when there is a connection.');
        }
        /* In its own unit. What is kept offline is counted in that unit's
         * balance (`unclaimedIn`) and written on a row of that unit until the
         * next connect swaps it in, so a dollar token is kept as dollars and
         * never counted as sats. Only a unit the mint issues, and of that
         * unit in fact: a token that says one unit and holds another's pieces
         * is refused, whatever it says. The giver still holds it. */
        var mine = key ? FoxyWallet._lockPubOf(key) : '';
        /* Whose it is, refused: a payer's own plain ecash is still theirs, and ecash locked to this phone is no longer
         * anybody else's to spend (red team 2026-11-22, TAP-H10). */
        var lockedHere = !!mine && locked.filter(function (pr) { return sameLockKey(lockedTo(pr), mine); }).length;
        var whose = !lockedHere ? ' It is still theirs.'
          : lockedHere === (tok.proofs || []).length ? ' It is locked to this phone, so only this phone can spend it.'
          : ' Part of it is locked to this phone, so only this phone can spend that part.';
        var unitNo = unitRefusal(unit, tok.mint || mintUrl);
        if (unitNo) throw unitNo;
        if (wrongUnitPieces(tok.proofs, tok.mint || mintUrl, unit, wallet).length) {
          throw new Error('That token says ' + (unit === 'sat' ? 'sats' : balanceWord(unit))
            + ' but holds another unit’s ecash, so it was not taken.' + whose);
        }
        // the key chain the signatures are checked against: the unit's own wallet when it has been built
        var dw = unit === 'sat' ? wallet : (unitWalletNow(unit) || wallet);
        var inUnit = function (n) { return { sats: unit === 'sat' ? n : 0, unit: unit, amount: n }; };
        var said = function (n) { return unit === 'sat' ? n + ' sats' : moneyWords(n, unit); };
        /* What it is worth here: net of the fee the mint keeps when its pieces are swapped in, by the keysets on file,
         * as a payment over the air is counted (`readPayment`). It was the gross, with no limit on pieces: at a mint that
         * charges per piece, a token of many small pieces was counted at its face and netted far less, or nothing, on
         * the next connect (red team 2026-11-22, TAP-H10). More pieces than the mint takes in one swap could never be
         * swapped in at all. */
        if ((tok.proofs || []).length > mintArrayCap(dw)) {
          throw new Error('That token has more pieces than ' + hostOf(tok.mint || mintUrl || '') + ' takes at once, so it was not taken.' + whose);
        }
        var inFee = swapFeeFor(dw, tok.proofs || []);
        var net = Math.round(satsOf(tok.amount) || 0) - inFee;
        if (!(net > 0)) {
          throw new Error('That token is worth nothing after ' + hostOf(tok.mint || mintUrl || '') + '\u2019s fee, so it was not taken.' + whose);
        }
        var oursAlone = !!mine && !!locked.length && locked.length === tok.proofs.length
          && tok.proofs.every(function (pr) { return onlyLockedTo(pr, mine); });
        /* Signed by the mint, before anything else is weighed. A piece whose
         * DLEQ is there and wrong was never issued by this mint, locked or
         * not, and no card should ask anybody to trust it (audit N1). */
        var sameMint = String(tok.mint || '').replace(/\/+$/, '') === String(mintUrl || '').replace(/\/+$/, '');
        if (sameMint && dleqAudit(dw, tok.proofs).invalid) {
          throw new Error('That token\u2019s signatures do not match the keys ' + hostOf(mintUrl || '')
            + ' publishes, so it was not taken.');
        }
        /* Plain ecash, handed over as a code, with no route to settle it.
         *
         * Refused flat until now, and the person holding the phone was never
         * asked. It is the same risk the HIGH RISK card was written for — the
         * giver keeps a copy and can spend it until this phone gets online —
         * and the same answer: it is a question about the person standing
         * there, so it is put to the person standing here.
         *
         * Only plain ecash at this phone's own mint. A lock this phone cannot
         * open is not a risk to weigh, it is money that can never be claimed,
         * and another mint's token needs a connect. No card registered means
         * no, as it always has. */
        if (!oursAlone) {
          var plainHere = !locked.length
            && String(tok.mint || '').replace(/\/+$/, '') === String(mintUrl || '').replace(/\/+$/, '');
          var ask = FoxyWallet._onOfflineOffer;
          if (!plainHere || typeof ask !== 'function') {
            throw new Error('This phone is offline, so it can only take ecash locked to it.'
              + ' Ask them to send it again when either of you is online.');
          }
          var fp = 'scan-' + FoxyWallet.piecesFingerprint(tok.proofs);
          if (unclaimed()[fp]) {
            throw new Error('You have already taken this ecash. It is waiting to be swapped in'
              + ' as soon as there is a connection.');
          }
          /* And one already swapped in, as the locked branch below asks. The
           * row goes when it is claimed, so the store above then has nothing
           * to say: the same token shown again was put to the person again,
           * counted again, and on the next connection found spent, by this
           * phone's own earlier claim. Both entries were then written "taken
           * back" and the person told the payer had taken money that was in
           * their pile. History is named after the same pieces and knows. */
          if (FoxyWallet.txSeen('req-' + fp) || takenAnyBefore(tok.proofs)) {
            throw new Error('You have already been paid this ecash.');
          }
          /* And within what this phone takes before it settles (`tillRefusal`),
           * before the person is asked: a token names no payer, so it is
           * counted with every other payment that names none. Refused, it is
           * still theirs. */
          var capNo = tillRefusal(net, unit, '', false);
          if (capNo) throw new Error(capNo);
          // the HIGH RISK card is asked in the token's unit: `amount` and `unit`, `sats` only for sats; net of the fee
          return Promise.resolve(ask(Object.assign(inUnit(net), { id: fp, purpose: 'scan', scanned: true })))
            .then(function (yes) {
              if (yes !== true) {
                throw new Error('This phone is offline and that ecash was not taken. It is still theirs.');
              }
              keepUnclaimed(fp, FoxyWallet.unwrap(text), net, true, false, unit, { payer: '' });
              logTx(unitRow(unit, {
                dir: 'in', sats: net, feeSats: inFee, settled: false, state: 'pending',
                trusted: true, memo: 'ecash, offline', hash: 'req-' + fp,
                // its pieces' fingerprint, for its QUICK CODE (09a-payment-words.js)
                fp: FoxyWallet.piecesFingerprint(tok.proofs),
              }));
              console.log('[foxy] offline: ' + said(net) + ' of plain ecash taken on trust,'
                + ' to be swapped in when there is a route');
              return Object.assign(inUnit(net), { host: hostOf(mintUrl || ''),
                       hash: 'req-' + fp, switched: false, kept: true, trusted: true });
            });
        }
        var at = String(tok.mint || '').replace(/\/+$/, '');
        if (at && at !== String(mintUrl || '').replace(/\/+$/, '')) {
          throw new Error('That token is from ' + hostOf(at) + ' and this phone is offline,'
            + ' so it cannot switch mints to take it.');
        }
        /* Named after the ecash, not after the clock.
         *
         * The id used to be the second it arrived, so the same locked token
         * handed over twice — a second apart — made two rows. An offline phone
         * cannot ask the mint whether it has seen these proofs before, so it
         * counted 128 sats of pending money for one payment of 64 and showed
         * the person two payments. The balance came right on the next connect,
         * when the second claim was refused as spent; the merchant who had
         * already handed over the goods twice did not (probe).
         *
         * Derived from the secrets, a second hand-over of the same ecash lands
         * on the same id and is caught below. Different ecash for the same
         * amount in the same second, which the clock could not tell apart, now
         * has its own row as it always should have. */
        /* Locked to this phone, and signed by the mint: both, or it is not
         * final. The lock was the whole test, and a token nobody had signed
         * was counted and written into history as received. */
        /* And as the mint made it: a witness filled in, or a blinded lock's key, left pieces locked to this phone that it
         * could not sign for, kept as received (red team 2026-11-22, TAP-H7). */
        if ((tok.proofs || []).some(addedToProof)) {
          throw new Error('This phone is offline and cannot check that ecash\u2019s signatures,'
            + ' so it was not taken. Scan it again when there is a connection.');
        }
        if (!mintSigned(dw, tok.proofs)) {
          throw new Error('This phone is offline and cannot check that ecash\u2019s signatures,'
            + ' so it was not taken. Scan it again when there is a connection.');
        }
        /* And only for a request this phone still has open (`lockRowFor`).
         * Locked to this phone is necessary and not enough: a request that
         * has been paid, or was made before this wallet was restored from its
         * words, has no row, and with no connection there is no telling
         * whether that payment is new. */
        var row = lockRowFor(mine);
        /* Nor a row that serves every payment to its key — a cashier code's (`till-`, 08d-till.js) or ANY WALLET's
         * (`cid-any-`, 08e-cashu-id.js): it stays after a payment is swapped in, so with no route it said yes to the same
         * ecash again, taken online a minute before (red team 2026-11-22, POS-C1). Answered as for no row at all. */
        if (!row || /^till-/.test(row) || /^cid-any-/.test(row)) {
          throw new Error('This phone is offline and has no open request that ecash answers, so it cannot'
            + ' tell whether it has been paid this before. Take it when there is a connection, or show them a new request.');
        }
        /* And in the unit that request asked for: the row says which (a row
         * with none is a sat request's). The same number in the other unit is
         * a different amount of money, and offline nobody can swap it. A
         * cashier code's key that takes both takes either (08d-till.js). */
        var rowUnit = lockRowUnit(row);
        if (rowUnit !== unit && !(rowUnit === 'both' && (unit === 'sat' || unit === 'usd'))) {
          throw new Error('That ecash is in ' + balanceWord(unit) + ' and the request was for ' + balanceWord(rowUnit)
            + ', so it was not taken.' + whose);
        }
        /* And for no less than the request asked (its row's `amount`, in its unit): a payer who paid [price, 1] online
         * could show [price] again here (TAP-C2). A row with no amount (any amount, or change) asks none. */
        // (net of the mint's fee, as `readPayment` counts one over the air: TAP-H10)
        var rowWants = Math.round(satsOf((lockKeys()[row] || {}).amount) || 0);
        if (rowWants > 0 && net < rowWants) {
          throw new Error(unit === 'sat' ? 'That payment would be ' + net + ' sats; the request is for ' + rowWants + '.'
            : 'That payment would be ' + moneyWords(net, unit) + '; the request is for ' + moneyWords(rowWants, unit) + '.');
        }
        var id = 'scan-' + FoxyWallet.piecesFingerprint(tok.proofs);
        var before = lockTaken(row);
        if (before && before !== id) {
          throw new Error('That request has already been paid on this phone. Show them a new request.');
        }
        if (unclaimed()[id]) {
          throw new Error('You have already taken this ecash. It is waiting to be swapped in'
            + ' as soon as there is a connection.');
        }
        /* And one already swapped in. The row goes when it is claimed, so the
         * store above has nothing to say about ecash that has already landed —
         * the history entry does, and it is named after the same fingerprint. */
        // (and one swapped in online, filed under the clock: its pieces were noted as taken, `noteTaken`)
        if (FoxyWallet.txSeen('req-' + id) || takenAnyBefore(tok.proofs)) {
          throw new Error('You have already been paid this ecash.');
        }
        // and one this phone is already holding under another name
        if (heldAlready(FoxyWallet.unwrap(text))) {
          throw new Error('This phone already has that ecash.');
        }
        /* Locked to this phone, so already this phone's: taken whatever the till
         * caps say (refusing it would only strand it), and counted toward them,
         * as a payment that names no payer. */
        keepUnclaimed(id, FoxyWallet.unwrap(text), net, false, false, unit, { payer: '' });
        markLockTaken(row, id);
        /* Received, not pending. It is locked to this phone alone: nobody else
         * can spend it and the giver cannot take it back, which is the whole of
         * what "received" means. A payment that arrives the same way over a tap
         * has always been written as settled; this one was written as pending
         * and sat in history looking unfinished, with no confirmation, for
         * money that was as final as money gets. The swap
         * on the next connect is bookkeeping and finishes this same entry. */
        logTx(unitRow(unit, {
          dir: 'in', sats: net, feeSats: inFee, settled: true, state: 'success',
          memo: 'ecash', hash: 'req-' + id,
          // its pieces' fingerprint, for its QUICK CODE (09a-payment-words.js)
          fp: FoxyWallet.piecesFingerprint(tok.proofs),
          // and their Ys (T7, 08c-units.js `rowYs`): locked to this phone, the money is in
          ys: rowYs(tok.proofs, ECASH_ROW_YS_MOST),
        }));
        console.log('[foxy] offline: ' + said(net) + ' locked to this phone kept,'
          + ' to be swapped in when there is a route');
        return Object.assign(inUnit(net), { host: hostOf(at || mintUrl || ''),
                 hash: 'req-' + id, switched: false, kept: true });
      });

      var ready = offlineKeep.then(function (keptAlready) {
        if (keptAlready) return keptAlready;
        return opened.then(function (key) {
          unlockWith = key;
          /* Swapped as the mint made them: a blinded lock's key or a witness a sender put on a piece locked to a key this
           * phone holds a row for is dropped (`plainProof`), as a payment over the link already is. Such a refund or change
           * kept offline could never be signed, and stayed unclaimed for good (red team 2026-11-23, finding 6). An Ecash
           * ID's payment comes here with its `p2pk_e` already taken off (08e-cashu-id.js). */
          if (key) {
            var ownAdded = function (pr) {
              if (!pr) return false;
              if (ownLockWitness(pr)) return true;
              var to = '';
              try { to = String(lockedTo(pr) || ''); } catch (eTo) { to = ''; }
              return pr.p2pk_e != null && !!to && !!lockRowFor(to);
            };
            if ((tok.proofs || []).some(ownAdded)) {
              var cleaned = tok.proofs.map(function (pr) { return ownAdded(pr) ? plainProof(pr) : pr; });
              text = encodeToken(tok.mint, cleaned, unit, tok.memo ? { memo: tok.memo } : undefined);
              console.log('[foxy] a witness or blinded key put on ecash locked to this phone was taken off before the swap');
            }
          }
          /* `opts.visit`: taken at its own mint and the phone left where it
           * banks (`claimUnclaimed` goes home afterwards). A mint the person
           * did not choose (`mintsChosen`: a take-back or change at a mint
           * only visited) is a visit too: taking money there is not choosing
           * it, and saving the phone there would add it with no lock asked. */
          var how = ((opts && opts.visit) || (switched && !FoxyWallet.mintChosen(tok.mint))) ? { remember: false } : undefined;
          return FoxyWallet.openSeedForVisit({ arriving: true }).then(function () {
            return switched ? FoxyWallet.connect(tok.mint, null, null, how) : null;
          }, function () {
            return switched ? FoxyWallet.connect(tok.mint, null, null, how) : null;
          });
        });
      });

      /* A token in another unit is swapped by a wallet of that unit — cashu-ts
       * refuses a token that is not in its wallet's unit — and filed in that
       * unit's pile at the mint, never the sat pile. */
      var intoMint, intoWallet, guard;
      // a card's payment at a cashier's till: its swap's row says its outputs are the keeper's (08d-till.js `tillKeeperFile`)
      var forKeeper = false;
      /* (and its card swap's row, let go only once what the swap made is filed for the keeper: the row is what finds the till's change
       * for the card among the outputs, 08d-till.js `tillCardBackSplit`; let go first, a kill before the filing left a record whose
       * recovery threw on the card's change for good, re-review of b32/cashier-card, N1) */
      var dropAfter = '';
      /* The entry this receive writes, named before its swap and kept on the swap's record (`entry`): a kill after the pieces are
       * in the pile and before the entry is written leaves the record, and the recovery writes the entry under this name from it,
       * once (`recoverSwaps`, 15-receiving.js). Unnamed, a payment landed in the pile with no entry for good. */
      var entryHash = into || ('token-' + Date.now());
      return ready.then(function (keptAlready) {
        // kept with no route: there is nothing to swap and nothing to ask
        if (keptAlready && keptAlready.kept) return keptAlready;
        /* On the circuit kept ready when the caller is a person's wait
         * (`opts.now`: a card's payment, whose swap is the last thing between
         * a till and "paid"; and a token the person pasted or scanned, a
         * circuit already built to the mint, about a second off the wait).
         * Its spent check (`refuseSpent`) and its swap both go on it: one job.
         * Sweeps and late claims, nobody's wait, never take it. */
        // (at another mint, a wallet made for it on a circuit of its own, below)
        if (awayAt) assertRoute();
        var connected = awayAt ? null : (opts && opts.now) ? needNow() : need();
        /* room for what this swap writes, or it is refused before anything is sent (`roomFor`): the token stays with whoever holds
         * it. A receive needs little (`small`); a card's signed pieces, whose step is behind them, only room for the swap (`inner`). */
        roomFor('small', !!(opts && opts.signed));
        if (awayAt) {
          return awayWallet(awayAt).then(function (ow) {
            var aw = onCircuit(ow);
            intoMint = mintOf(aw);
            return unit === 'sat' ? aw : unitWallet(ow, unit).then(function (uw) { return sameCircuit(aw, uw); });
          });
        }
        intoMint = mintOf(connected);
        /* A token in another unit is swapped by a wallet of its own, on the circuit this job has, so that its swap
         * is looked into when it goes silent like any other's (`swapGuard`). */
        return unit === 'sat' ? connected : unitWallet(connected, unit).then(function (uw) { return sameCircuit(connected, uw); });
      }).then(function (w) {
        if (w && w.kept) return w;      // already kept, with no route
        intoWallet = w;
        // Swap at the mint rather than filing the proofs as they arrived.
        // The sender still holds a copy of what they sent; until these are
        // exchanged for secrets only this wallet knows, they could spend it
        // first. The swap is also what makes a second claim fail instead of
        // silently counting the same money twice.
        // Before the swap: a DLEQ this token carries must verify against the
        // mint's published keys. One that does not means the proofs were not
        // signed with those keys, and the token is refused.
        var incoming = null;
        try { incoming = w.decodeToken(FoxyWallet.unwrap(text)); } catch (e) {}
        var audit = dleqAudit(w, (incoming && incoming.proofs) || []);
        if (audit.invalid) {
          throw new Error('That token\u2019s signatures do not match the keys ' + hostOf(w.mint && w.mint.mintUrl || mintUrl || '') +
            ' publishes, so it was not accepted. Nothing was taken from you.');
        }
        var incomingProofs = (incoming && incoming.proofs) || [];
        /* By this mint's own keys, before any counter is reserved: every piece an amount its keyset signs (neon CRIT-01). */
        if (!amountsIssued(w, incomingProofs.length ? incomingProofs : tok.proofs)) {
          var forged = /** @type {any} */ (new Error('That token holds an amount ' + hostOf(w.mint && w.mint.mintUrl || mintUrl || '')
            + ' does not issue, so it was not accepted. Nothing was taken from you.'));
          forged.foxyNotEcash = true;
          forged.noCounters = true;
          throw forged;
        }
        /* Spent, or being spent, is refused before any counter is reserved
         * (refuseSpent, W5). It used to swap straight away, and each refusal
         * left counters the mint never signed. A check that cannot be made
         * swaps as before. */
        /* Not when the caller asks for the swap alone (`opts.noPrecheck`): a
         * card's pieces, which the swap refuses itself if they are spent, and
         * whose payment waits on the answer. The refusal reserves a few
         * counters the mint never signs; a question asked first is a round trip
         * over Tor in front of every payment. */
        return ((opts && opts.noPrecheck) ? Promise.resolve() : refuseSpent(w, incomingProofs.length ? incomingProofs : tok.proofs,
          'That token is already spent, so there was nothing to take. Nothing was taken from you.'
        )).then(function () {
          /* The outputs' counter ranges are on disk until the answer is in. A
           * lost answer used to leave the token's proofs spent and the fresh ones
           * nowhere: the sender's token was gone and nothing here held its value
           * until a seed restore. Now those ranges are restored at once, or by
           * recoverSwaps on the next connect or resume. */
          // with what the outputs add up to: the token less the mint's input fee on it
          // `into` goes on the record: a lost answer restored later finishes that entry, not a new one
          /* Pieces a one-signature card signed for are swapped for the outputs
           * it signed for and no others (`cardSwapFor`, 08a-flashcard.js): the
           * mint takes its signature for nothing else. Their counters go on
           * the record before the request does, as any swap's do. */
          /* In any unit: a dollar card's pieces are swapped on the dollar wallet for the outputs it signed for, on the dollar
           * keyset the row names. Only the exact pieces a card signed find a row (`cardSwapFor` holds them to the fingerprint of
           * the whole set). */
          var fixed = cardSwapFor(incomingProofs);
          /* A card's payment at a cashier's till swaps only into the outputs the card signed for, locked to the keeper (08a-flashcard.js
           * `cardKeeperPrepare`): anything else would be the cashier's own money, and is never asked of the mint here. */
          /* (`opts.keeper`: a card's row taken at a cashier's till, swapped again by 08a-flashcard.js `cardSwapTakenOnce`: with no swap's row
           * locked to the keeper it is never swapped as a plain receive into this phone's pile. Said as no answer yet, so the card's row is
           * kept, never as a refusal) */
          if (opts && opts.keeper && !(fixed && fixed.keeper)) {
            console.error('[foxy] till: a card payment for the keeper has no swap locked to the keeper on record; not sent');
            throw new Error('The card has signed and the mint has not answered yet.');
          }
          /* (and the row alone says so, whoever asks: a claim swapped at a later tap, a row taken up again; `opts.keeper` or not) */
          forKeeper = !!(fixed && fixed.keeper);
          /* The card's own change (software 1.12) is in that swap too, as outputs this phone has no part in: the amount the record
           * keeps is what the token came to for this phone, so that what is not found of it later is the mint's fee and not the card's change. */
          var forCard = (fixed && fixed.change && Array.isArray(fixed.change.outs)) ? fixed.change.outs.reduce(function (n, x) { return n + satsOf(x.amount); }, 0) : 0;
          guard = swapGuard(w, 'receive', { unit: unit, amount: tok.amount - forCard, into: into || undefined, entry: entryHash,
            // (what kind of swap it is, for the ledger of counters reserved: an Ecash ID pool's, say; `counterOutLabel`)
            runKind: (opts && typeof opts.runKind === 'string') ? opts.runKind : undefined,
            // its QUICK CODE's fingerprint, for the entry a relaunch writes if the app dies with the swap at the mint (`recoverSwaps`)
            fp: receivedCodeMarks(tok.proofs, opts).fp,
            expect: fixed ? fixed.amounts.reduce(function (n, a) { return n + Number(a); }, 0)
              : (incomingProofs.length ? sumProofs(incomingProofs) - swapFeeFor(w, incomingProofs) : undefined),
            fixed: fixed ? [cardSpecRange(fixed)] : undefined,
            spends: fixed ? incomingProofs.map(function (p) { return String(p.secret); }) : undefined,
            // the token's pieces, asked about (NUT-07) only after "outputs already signed" or "pending" (`signedCheck`); never written
            theirs: fixed ? undefined : incomingProofs,
            // a cashier's payment at this phone's till: what the cashier said of its sale (08d-till.js `tillSaleRec`)
            till: (opts && opts.till && opts.tillRec) || undefined,
            // a card's payment at this phone's till as a cashier: its outputs are the keeper's (08d-till.js `tillKeeperFile`)
            forKeeper: forKeeper || undefined,
            /* (and the till's change for the card in it: which of the outputs are the card's, by the swap's row's id and their count, so a
             * recovery with that row gone still files them for the card and never for the keeper or the pile, 15-receiving.js) */
            keeperBack: (forKeeper && fixed.keeper.back) ? Object.assign({ id: String(fixed.id) }, fixed.keeper.back) : undefined,
            /* (a card crossing at a cashier's till: its outputs are held for the card by a recovery too, never filed in the pile,
             * 15-receiving.js; review of Build 32, H2) */
            cardOut: (holdAs && holdAs.cashier) ? { id: holdAs.id, card: holdAs.card, forHash: holdAs.forHash } : undefined });
          /* `superseded`: whether the swap was found at the mint while its request was still out (`swapGuard`). The
           * request may yet return, and what it would do then is not done: the card's own change is had from the mint
           * by the payment's entry, from the swap's row, which is left where it is. */
          return guard.run('receive', function (superseded) {
            if (fixed) {
              return cardSwapFixed(w, FoxyWallet.unwrap(text), fixed, superseded).then(function (made) {
                if (!(superseded && superseded())) {
                  if (fixed.keeper) dropAfter = String(fixed.id); else cardSwapDrop(fixed.id);
                }
                return made;
              });
            }
            /* Its outputs fill the pool (shapeOutputs): what comes in is the
             * pieces the next payment needs, not a few large ones to break
             * later. Only when the fee is known, which is what the amount of
             * the outputs rests on. */
            var expect = incomingProofs.length ? sumProofs(incomingProofs) - swapFeeFor(w, incomingProofs) : NaN;
            /* Not when the money is only passing through. A payment taken at
             * the payer's mint to be melted home is spent whole a second
             * later, and every piece of it costs this mint's fee to spend:
             * 1,024 sats arrived as 46 pieces, 7 sats to melt where the quote
             * had allowed 6, and the way home was refused for want of three
             * (tools/live/tap-scenarios.js 6). `opts.plain`
             * leaves the split to cashu-ts, which makes the fewest pieces. */
            /* Held for a payment out of this phone (`opts.holdAs`): cut as the amount kept in powers of two and the rest after
             * it, so the amount is always an exact set of what comes in (`cardOutHold`, below). */
            // (the amount kept in the token's own unit: `keptAmount` for any unit but sats)
            var keepN = Math.round(Number(opts && (unit === 'sat' ? opts.keptSats : opts.keptAmount)) || 0);
            var cut = (holdAs && isFinite(expect) && keepN > 0 && expect >= keepN)
              ? cardBinary(keepN, cardMaxPiece(w)).concat(cardBinary(expect - keepN, cardMaxPiece(w))) : [];
            // (within what the mint takes in one request; otherwise shaped as ever, and all of it is held)
            if (cut.length && cut.length <= mintArrayCap(w)) {
              return w.receive(FoxyWallet.unwrap(text), unlockWith ? { privkey: unlockWith } : undefined, { type: 'deterministic', counter: 0, denominations: cut });
            }
            var shaped = (isFinite(expect) && expect > 0 && !(opts && opts.plain))
              /* within what the mint takes in one request, less the powers of two the
               * remainder may need (a 60-piece shape at a 25-cap mint was refused, the
               * live array-cap suite) */
              ? { type: 'deterministic', counter: 0, denominations: shapeOutputs(proofs(intoMint, unit), expect, mintArrayCap(w) - 16) }
              : undefined;
            // the key unlocks the inputs; without one this is what it always was
            return unlockWith ? w.receive(FoxyWallet.unwrap(text), { privkey: unlockWith }, shaped)
                              : w.receive(FoxyWallet.unwrap(text), undefined, shaped);
          });
        });
      }).then(function (fresh) {
        // kept with no route: no proofs were swapped, so there is nothing to file
        if (fresh && fresh.kept) return fresh;
        var got = sumProofs(fresh);
        /* A card's payment at a cashier's till: the keeper's, filed for the keeper under the card's row's name and sent (08d-till.js
         * `tillKeeperFile`), never into this phone's pile, and no entry of this phone's own beside the till's row. The swap's record
         * is let go only once it is filed: a filing refused throws, and the recovery files it later from the record. */
        if (forKeeper) {
          tillKeeperFile(fresh, intoMint, unit, { hash: entryHash });
          try { noteTaken(tok.proofs, got); } catch (eTk) {}
          guard.done();
          if (dropAfter) cardSwapDrop(dropAfter);
          return { sats: unit === 'sat' ? got : null, unit: unit, amount: got, mint: tok.mint, host: hostOf(tok.mint), switched: switched,
                   hash: entryHash, till: true };
        }
        /* Held for a payment out of this phone: the pieces that make the amount kept go to one side, out of the pile, before
         * the swap's record is let go, and only the rest (the change this phone makes for the card) is filed in the pile. */
        var toPile = holdAs ? cardOutHold(holdAs, fresh, intoMint, Math.round(Number(unit === 'sat' ? opts.keptSats : opts.keptAmount) || 0), unit) : fresh;
        addProofs(toPile, intoMint, intoWallet, unit);
        // a payment that was arriving is in the pile now, and counted there alone (`arrivingLand`)
        if (/^req-/.test(into)) arrivingLand(into.slice(4));
        /* The swap's record is let go only once the entry is written (`guard.done()` after each `logTx` below): killed between
         * the pile and the entry, the record is still there, and the recovery that finds its outputs in the pile writes the entry a
         * lost card's take-back needs (15-receiving.js). Let go first, a take-back killed there had its money in the pile on no
         * entry, and its row was posted again at every settle and refused for good. */
        // remembered, so the same ecash offered again is said to be this phone's (`mineIfTaken`)
        try { noteTaken(tok.proofs, got); } catch (eT) {}
        if (unit !== 'sat') {
          /* History in the token's unit. sats and feeSats are 0 because no
           * sats moved; amount and feeAmount carry the figures in `unit`.
           *
           * With the same care the sat branch below takes, in this unit's
           * names: the request it answered is paid, so its lock row goes; a
           * caller keeping less than it swapped in (`keptAmount`, an
           * over-payment whose change goes straight back) is written at what
           * stays, never more than arrived less that change; and an entry
           * being finished (`into`, a payment kept offline and swapped in
           * now) keeps what was already charged to it. */
          /* Not a till's: its code's lock row serves every payment by that code (08d-till.js). */
          if (!(opts && opts.till)) { try { dropLockKeysByPub(lockPubsOf(tok.proofs)); } catch (eLu) {} }
          var keptU = opts && opts.keptAmount != null ? Number(opts.keptAmount) : NaN;
          var recU = (keptU >= 0 && keptU <= got) ? keptU : got;
          var changeU = Math.max(0, Number(opts && opts.changeAmount) || 0);
          if (changeU > 0) recU = Math.max(0, Math.min(recU, got - changeU));
          /* What of the token went to outputs a dollar card made for itself (`opts.toCard`, 08a-flashcard.js): not this
           * phone's, and not the mint's fee either, as on the sat entry below. */
          var toCardU = (opts && Number(opts.toCard) > 0) ? Math.round(Number(opts.toCard)) : 0;
          // (and a kept payment's card change, said on its entry apart, `opts.cardOwn`: as on the sat entry below)
          var ownU = (opts && Number(opts.cardOwn) > 0) ? Math.round(Number(opts.cardOwn)) : 0;
          var entryU = /** @type {any} */ ({
            dir: 'in',
            unit: unit,
            amount: recU,
            feeAmount: Math.max(0, tok.amount - got - toCardU - ownU),
            sats: 0,
            feeSats: 0,
            settled: true,
            state: 'success',
            memo: (opts && typeof opts.memo === 'string' && opts.memo) || 'ecash',
            hash: entryHash,
          });
          // what its QUICK CODE is made from, as the payer's entry has it (`receivedCodeMarks`, 09a-payment-words.js)
          Object.assign(entryU, receivedCodeMarks(tok.proofs, opts));
          // and the Ys of the pieces taken (T7, 08c-units.js `rowYs`: at most 8; the swap's journal step has them all), the money in
          entryU.ys = rowYs(tok.proofs, ECASH_ROW_YS_MOST);
          // (a card's payment to this phone: what the card signed, 08a-flashcard.js `cardSignedOfRow`)
          if (opts && /^[0-9a-f]{16}$/.test(String(opts.cardSigned || ''))) {
            entryU.cardSigned = String(opts.cardSigned);
            if (typeof opts.cardSignedOf === 'string' && opts.cardSignedOf) entryU.cardSignedOf = opts.cardSignedOf;
          }
          if (changeU > 0 || toCardU > 0) {
            entryU.grossAmount = Number(opts && opts.grossAmount) || (got + toCardU);
            entryU.changeAmount = changeU + toCardU;
          }
          if (into) {
            try {
              var priorU = load(K.log, []).filter(function (e) { return e && e.hash === into; })[0];
              var chargedU = priorU ? (Number(priorU.changeFee) || 0) + (Number(priorU.topUpFee) || 0) : 0;
              if (chargedU > 0) {
                entryU.amount = Math.max(0, entryU.amount - chargedU);
                entryU.feeAmount += chargedU;
              }
              if (priorU && Number(priorU.changeDust) > 0) entryU.amount += Number(priorU.changeDust);
              // a payment kept while it was paid out of piece by piece: what it was worth here is decided by the sweep (`whole`)
            } catch (e0U) {}
          }
          // a new entry is filed where the pieces went; one being finished stays where it was written
          if (!into || !txSeen(into)) entryU.mint = intoMint;
          // taken from a cashier at this phone's till (`opts.till`, 08d-till.js)
          if (opts && opts.till) { entryU.till = true; entryU.who = 'cashier'; }
          logTx(entryU, into);
          guard.done();
          console.log('[foxy] took', formatAmount(got, unit), 'of', unitName(unit), 'ecash at', hostOf(tok.mint),
                      tok.amount !== got + toCardU + ownU ? '(' + formatAmount(tok.amount - got - toCardU - ownU, unit) + ' to the mint fee)' : '',
                      (toCardU + ownU) ? '(' + formatAmount(toCardU + ownU, unit) + ' went to the card’s own change)' : '');
          return { sats: null, unit: unit, amount: got, mint: tok.mint, host: hostOf(tok.mint), switched: switched,
                   hash: entryU.hash };
        }
        /* A sat token: its amount is its sats — unless the caller is keeping
         * less than it swapped in.
         *
         * `_requestPaid` is: an over-payment whose change goes straight back is
         * not money kept, and the entry that says 4 for a 3-sat sale is the one
         * the person reads afterwards. It passes what stays; nobody
         * else passes anything and nothing else changes. */
        // swapped in, so the request it answered is paid: its row goes with it (`lockRowFor`)
        // not a till's: its code's lock row serves every payment by that code (08d-till.js)
        if (!(opts && opts.till)) { try { dropLockKeysByPub(lockPubsOf(tok.proofs)); } catch (eL) {} }
        var recorded = (opts && Number(opts.keptSats) >= 0
                        && Number(opts.keptSats) <= got) ? Number(opts.keptSats) : got;
        /* A token that paid over and named a key for its change: what stays
         * is what was asked, and the rest goes back (`changeForScanned`). Only
         * where the caller has not already said what stays. */
        // and never more than what arrived less the change that leaves again
        if (opts && Number(opts.changeSats) > 0) {
          recorded = Math.max(0, Math.min(recorded, got - Number(opts.changeSats)));
        }
        var noted = (opts && opts.keptSats != null) ? null : FoxyWallet.changeNoteOf(text);
        /* Only for a request of this phone's, taken into the wallet the phone is on (`changeAskOpen`):
         * anything else is a plain payment of all that arrived, and its entry says a change request was
         * not followed (POS-C2). */
        var noteIgnored = false;
        var askedBy = '';
        if (noted && got > noted.asked) {
          var homeHere = !(opts && (opts.away || opts.visit)) && !!intoMint
            && canonicalMint(String(intoMint)) === canonicalMint(String(mintUrl || ''));
          askedBy = homeHere ? FoxyWallet.changeAskOpen(noted.asked, intoMint, opts && Array.isArray(opts.onScreen) ? opts.onScreen : undefined) : '';
          if (!askedBy) {
            console.warn('[foxy] a scanned token asked for ' + (got - noted.asked) + ' sats of change for '
              + noted.asked + ', which is no request open here: none is made, and all ' + got + ' is kept');
            noted = null;
            noteIgnored = true;
          }
        }
        var noteOwed = (noted && got > noted.asked && routeOpen()) ? got - noted.asked : 0;
        if (noteOwed > 0 && !(changeFor(wallet, noteOwed) > 0)) noteOwed = 0;
        if (noted && noteOwed > 0) recorded = noted.asked;
        // the request answered: its change is made for this token, and no second token's note is followed on it (POS-C2)
        if (noted && noteOwed > 0 && askedBy) FoxyWallet.changeAskAnswered(askedBy);
        /* Some of the token may have gone to outputs that are not this phone's: a card's own
         * change (`opts.toCard`, 08a-flashcard.js), which the card made and the mint signed
         * in this swap. That is not in `got` and is not the mint's fee either. */
        var toCard = (opts && Number(opts.toCard) > 0) ? Math.round(Number(opts.toCard)) : 0;
        /* (Build 29) A card's payment kept with no route and settled by the walk (20-helpers.js): the card's own change in it
         * (`opts.cardOwn`, the kept record's `cardChange`) is the card's, said on its entry apart (`cardChange`) and never counted
         * as change here: not the mint's fee either. Its history said "7,092 fee" for the card's own change. */
        var own = (opts && Number(opts.cardOwn) > 0) ? Math.round(Number(opts.cardOwn)) : 0;
        var entry = {
          dir: 'in',
          sats: recorded,
          feeSats: Math.max(0, tok.amount - got - toCard - own),
          settled: true,
          state: 'success',
          memo: (opts && typeof opts.memo === 'string' && opts.memo) || 'ecash',
          hash: entryHash,
        };
        // what its QUICK CODE is made from, as the payer's entry has it (`receivedCodeMarks`, 09a-payment-words.js)
        Object.assign(entry, receivedCodeMarks(tok.proofs, opts));
        // and the Ys of the pieces taken (T7, 08c-units.js `rowYs`: at most 8; the swap's journal step has them all), the money in
        /** @type {any} */ (entry).ys = rowYs(tok.proofs, ECASH_ROW_YS_MOST);
        // (a card's payment to this phone: what the card signed, 08a-flashcard.js `cardSignedOfRow`)
        if (opts && /^[0-9a-f]{16}$/.test(String(opts.cardSigned || ''))) {
          /** @type {any} */ (entry).cardSigned = String(opts.cardSigned);
          if (typeof opts.cardSignedOf === 'string' && opts.cardSignedOf) /** @type {any} */ (entry).cardSignedOf = opts.cardSignedOf;
        }
        // the over-payment breakdown, where the caller has one, so an amend
        // does not drop what the arrival wrote
        if ((opts && Number(opts.changeSats) > 0) || toCard > 0) {
          entry.grossSats = Number(opts && opts.grossSats) || (got + toCard);
          entry.changeSats = Math.max(0, Number(opts && opts.changeSats) || 0) + toCard;
        }
        if (noteOwed > 0) { entry.grossSats = got; entry.changeSats = noteOwed; }
        if (noteIgnored) /** @type {any} */ (entry).changeIgnored = true;
        /* What was already charged to this entry stays charged.
         *
         * Ecash locked to this phone is announced first and swapped in after,
         * so the change for an overpayment is made, and its cost put on this
         * entry, before this swap lands. Writing `sats` and `feeSats` afresh
         * here wiped that out, and the books were short by what the change
         * cost (found by tests/change-leg.js at a fee mint). The
         * same for a top-up's fee that reached the entry first. */
        if (into) {
          try {
            var prior = load(K.log, []).filter(function (e) { return e && e.hash === into; })[0];
            var charged = prior ? (Number(prior.changeFee) || 0) + (Number(prior.topUpFee) || 0) : 0;
            if (charged > 0) {
              entry.sats = Math.max(0, entry.sats - charged);
              entry.feeSats += charged;
            }
            // and the sat or two that making change cost less than was allowed for
            if (prior && Number(prior.changeDust) > 0) entry.sats += Number(prior.changeDust);
          } catch (e0) {}
        }
        // a new entry is filed where the pieces went; one being finished stays where it was written
        if (!into || !txSeen(into)) entry.mint = intoMint;
        // taken from a cashier at this phone's till (`opts.till`, 08d-till.js)
        if (opts && opts.till) { /** @type {any} */ (entry).till = true; /** @type {any} */ (entry).who = 'cashier'; }
        logTx(entry, into);
        guard.done();
        console.log('[foxy] took', got, 'sats of ecash at', hostOf(tok.mint),
                    tok.amount !== got + toCard + own ? '(' + (tok.amount - got - toCard - own) + ' to the mint fee)' : '',
                    (toCard + own) ? '(' + (toCard + own) + ' went to the card\u2019s own change)' : '');
        /* `sats` is what stays here where a note's change goes back, as the entry has it: PAID showed
         * what arrived, the change in it (POS-C2). `gross` is what arrived. */
        return { sats: noteOwed > 0 ? recorded : got, gross: got, unit: 'sat', amount: got, mint: tok.mint, host: hostOf(tok.mint), switched: switched,
                 hash: entry.hash, changeDue: noteOwed, changeIgnored: noteIgnored };
      }).then(null, function (e) {
        // spent, and by this phone: marked so the screen can say that, whether the check found it or the swap was refused
        throw mineIfTaken(e, tok.proofs);
      });
    },

    /* Hand out a bearer token for an amount. Splits the pile so only what is
     * being sent leaves; the rest stays. */
    /* `opts.lockTo`: a public key to lock the ecash to (NUT-11), so only the
     * phone holding the matching private key can ever spend it.
     *
     * `opts.denominations`: with a lock, the sizes of the pieces to make (powers
     * of two, summing to no more than the amount), instead of the library's own
     * choice. A card is cut into the ladder of its amount (`cardLadder`).
     *
     * A lock cannot be put on pieces already held — it lives in the secret, so
     * the proofs have to be made afresh. That means the exact-change path below
     * is skipped and the mint is asked every time, which costs a second or two
     * and needs the network. The caller decides whether that trade is worth it
     * (payRequest), because it is the difference between a stolen token being
     * useless and being money. */
    /* Can this phone cover a send, fee included — before anything is made.
     *
     * The same sum `sendToken` refuses on (`sendCover`), asked ahead of it so
     * the confirmation can say no. A phone held 979 sats and was asked for
     * 980 at the same mint: the card said SEND, the person pressed it, and
     * only then came "Not enough ecash. That needs 991 sats including this
     * mint's fee" — three times in a row. The answer: what is
     * needed with the fee, what is held, whether that is short, and the
     * sentence that says so (`why`, the one `sendToken` refuses in, and empty
     * when it fits). Null when there is no wallet to ask; the send itself
     * says so then. */
    /* `opts.unit`: 'usd' asks the same of the dollar pile, in cents, said
     * in dollars ('sat' when not named). */
    sendShortfall: function (sats, opts) {
      var w;
      try { w = needLocal(); } catch (e) { return null; }
      var want = Math.round(Number(sats));
      if (!(want > 0)) return null;
      var su = unitOf((opts && opts.unit) || 'sat') || 'sat';
      if (su !== 'sat') {
        var uw = unitWalletNow(su) || w;
        var ucover = sendCover(uw, want, opts && opts.locked ? 'locked' : '', su);
        var uneed = ucover.need, ushort = ucover.short;
        /* With a route, a token made by a swap covers the receiver's fee as
         * well (includeFees), as the sat sum below asks; the selection is the
         * dollar wallet's own, when it has been built. */
        if (!ushort && routeOpen() && uw !== w && typeof uw.selectProofsToSend === 'function') {
          var uexact = null;
          try { uexact = (opts && opts.locked) ? null : exactPieces(uw, ucover.have, want); } catch (e0) { uexact = null; }
          if (!exactGoesAsIs(uw, uexact)) {
            var ubits = function (n) { return String(n.toString(2)).split('1').length - 1; };
            var uout = want + feeForInputs(uw, ubits(want) + 4);
            var ucan = false;
            try {
              var usel = uw.selectProofsToSend(ucover.have, uout, true);
              var upicked = (usel && usel.send) || [];
              ucan = upicked.length > 0 && sumProofs(upicked) - swapFeeFor(uw, upicked) >= uout;
            } catch (e1) { ucan = false; }
            if (!ucan) { uneed = Math.max(uout + ucover.fee, ucover.held + 1); ushort = true; }
          }
        }
        return { need: uneed, fee: uneed - want, have: ucover.held, short: ushort, unit: su,
                 why: ushort ? notEnoughWords({ need: uneed, have: ucover.held }, su) : '' };
      }
      var cover = sendCover(w, want, '');
      var have = cover.have;
      var fee = cover.fee;
      var held = cover.held;
      var need = cover.need;
      var short = cover.short;
      /* And what the swap itself will ask for. A token made by a swap covers
       * the receiver's fee as well (includeFees), which the sum above does not
       * count: a phone held 26 sats, was asked for 22, passed the card
       * and was refused by cashu-ts — "Not enough funds available to send" —
       * because 22 and 3 for the receiver and 1 for the swap is not 26.
       * So the question is put to the same selection the swap
       * makes. Only with a route, where a swap is what happens; and not where
       * pieces on hand make the amount exactly and no lock is asked for, which
       * goes as it is and asks the mint nothing.
       *
       * Unless that exact set is more than 24 pieces, which the send swaps
       * for a handful (`exactGoesAsIs`). This said yes to it all the same,
       * and the swap's fees did not fit in a set that covers only the amount:
       * at a mint that charges, the confirmation offered a send and cashu-ts
       * refused it with the same words as the 26 sats. So the send's own rule
       * is asked here, and a set it would swap is put to the swap's selection
       * like any other. */
      if (!short && routeOpen()) {
        var locked = !!(opts && opts.locked);
        var exact = null;
        try { exact = locked ? null : exactPieces(w, have, want); } catch (e0) { exact = null; }
        if (!exactGoesAsIs(w, exact)) {
          /* What leaves is the amount and the receiver's fee on the pieces
           * the amount is cut into (includeFees). How many pieces is
           * cashu-ts's to decide, so the count is one per set bit and four
           * to spare, the allowance the locked send itself leaves; at a mint
           * that charges, that refuses a sat or two early and never a
           * payment the swap would then refuse. Then the inputs have to
           * cover that and their own fee, which is cashu-ts's selection. */
          var bits = function (n) { return String(n.toString(2)).split('1').length - 1; };
          var out = want + feeForInputs(w, bits(want) + 4);
          /* It does not refuse. Asked for more than the pile can cover it
           * hands back nothing to send and everything to keep, and the
           * refusal comes later from the swap; so it is what it picked, less
           * the fee on those pieces, that is measured. */
          var can = false;
          try {
            var sel = w.selectProofsToSend(have, out, true);
            var picked = (sel && sel.send) || [];
            can = picked.length > 0 && sumProofs(picked) - swapFeeFor(w, picked) >= out;
          } catch (e) { can = false; }
          if (!can) {
            need = Math.max(out + fee, held + 1);
            short = true;
          }
        }
      }
      return { need: need, fee: need - want, have: held, short: short,
               why: short ? notEnoughWords({ need: need, have: held }) + FoxyWallet._atRiskNote() : '' };
    },

    sendToken: function (sats, opts) {
      /* Sats only. Sending another unit's ecash is not built: the amount, the
       * fee and the pile would all need their unit, and a mistake here sends
       * cents as sats or sats as cents. Refused before anything is touched. */
      var askedUnit = opts && opts.unit !== undefined ? unitOf(opts.unit) : 'sat';
      /* Dollars, at a mint that issues them: a send of its own, plainer than
       * this one (16b-two-balances.js, `_sendUnitToken`). Every other unit is
       * refused as before. */
      if (askedUnit === 'usd') return FoxyWallet._sendUnitToken(sats, askedUnit, opts);
      if (askedUnit !== 'sat') {
        return Promise.reject(new Error('Foxy can only send sats as ecash. Sending ' +
          (askedUnit ? unitName(askedUnit) : 'that unit\u2019s') + ' ecash is not supported yet; nothing was sent.'));
      }
      /* The route is asserted where the mint is actually asked, below, and not
       * here.
       *
       * It was asserted here, which refused an exact-change send that makes no
       * network request at all: the pieces are already held, the token is built
       * from them, and nothing leaves the phone. Fail-closed is there to stop
       * traffic escaping outside Tor, and there is no traffic to escape — so
       * the guard was refusing an operation it has nothing to say about, and
       * with it the only way a payer with no signal could pay anyone.
       *
       * Everything between here and the branch is local: the pile, the cached
       * keyset the fee comes from, and `exactPieces`. The swap branch asserts
       * before it touches the mint, so a send that needs the network is refused
       * exactly as it always was. */
      var w;
      try { w = needLocal(); } catch (e) { return Promise.reject(e); }
      var want = Math.round(satsOf(sats));   // `satsOf`: an `Amount` passed in is read without the coercion cashu-ts v5 refuses
      if (!(want > 0)) return Promise.reject(new Error('Ask for an amount above zero.'));
      var at = mintOf(w);
      /* The pile, the fee and what is held, as one sum (`sendCover`): the
       * confirmation asked the same before it offered the send
       * (`sendShortfall`), and this says it in the same words.
       *
       * Nothing locked leaves in a token this phone makes.
       *
       * The pile is meant to hold plain ecash and nothing else, and a send
       * picks from it without looking. So when a locked piece was in there, a
       * token made from exact change carried it out: MAKE ECASH on a phone
       * produced a token that the phone itself refused a moment later as
       * "locked to a key this wallet does not hold", and which nobody it was
       * handed to could have claimed either.
       *
       * Left where they are and out of every selection below — a swap would
       * be refused by the mint for them as surely as a receiver would — and
       * put back untouched when the pile is written. How one got into the
       * pile is `setProofs`'s to say, in the diary, the next time it happens.
       *
       * What arrived locked to this phone counts, where it can be handed on.
       *
       * It is in the balance and not in the pile, and this looked only at the
       * pile — so a phone that had been paid while offline was told
       * "you hold 0" when it tried to pay part of it. Only with no route:
       * with one, the claim swaps them into the pile before a send is reached. */
      // (the pile as this send read it, for its write below: `pileSince`)
      var readPile = /** @type {Object<string, boolean>} */ ({});
      try { proofs(at).forEach(function (p) { if (p && p.secret) readPile[p.secret] = true; }); } catch (eR) {}
      var held = sendCover(w, want, opts && typeof opts.lockTo === 'string' ? opts.lockTo : '');
      var have = held.have;
      var stuck = held.stuck;
      if (stuck.length) {
        console.warn('[foxy] the pile holds ' + stuck.length + ' locked piece(s), ' + sumProofs(stuck)
          + ' sats; left out of this send');
      }
      var fee = held.fee;
      var waiting = held.waiting;
      var waitingSats = held.waitingSats;
      if (held.short) return Promise.reject(new Error(held.why));
      /* Pieces already held that add up to exactly the amount, the receiver's
       * fee on them included, go into the token as they are: no swap, nothing
       * asked of the mint. The mint then has no moment to tie a later question
       * about the token to, so its watch can ask within seconds
       * (05-paying-this-mint.js). Foxy keeps small pieces on hand for this
       * (tidyChange). */
      var lockTo = opts && typeof opts.lockTo === 'string' ? opts.lockTo : '';
      var changeNoteKey = '';
      // pieces already held carry no lock, so locking means a swap, always
      var exact = lockTo ? null : exactPieces(w, have, want);
      /* With a route, an exact set of dozens of small pieces is swapped for a
       * handful: the swap asks the mint once and the token is a dozen pieces.
       * With no route there is no swap, and it goes as it is — the link
       * carries that now. The rule is `exactGoesAsIs`, which `sendShortfall`
       * asks as well, so what the confirmation offers is what is sent. */
      if (!exactGoesAsIs(w, exact)) exact = null;
      /* Nothing in the pile makes it, and no route to swap for it — but ecash
       * locked to this phone might.
       *
       * It has arrived and is counted in the balance, and it is not in the pile
       * because taking it into the pile is a swap. NUT-11 with SIG_INPUTS means
       * a proof this phone signs is one anybody can spend, so it can be handed
       * straight on (`forwardLocked`). That is what makes a day of taking
       * payments with no connection into a day of also being able to make them.
       *
       * Only where the pile alone cannot do it: pieces on hand cost nobody a
       * signature and leave the receiver less to swap. And never for a locked
       * send, which is a swap by definition. */
      /** @type {any} */
      var withLocked = null;
      if (!exact && !lockTo && !routeOpen()) {
        withLocked = exactWithLocked(w, have, lockedPieces(), want);
      }
      /* No exact pieces and no route: cover it and let the change come back.
       *
       * A swap is how an awkward amount is normally made, and a swap needs a
       * mint. So offline the choice is between paying a little too much and not
       * paying at all — and paying too much costs nothing, because the receiver
       * hands the difference back locked to this phone over the same Bluetooth
       * link (changeBack, M7). Only over that link: `opts.over` is set by the
       * tap's own path, which is the one place there is a link to hand change
       * back over. Without it, exact amounts went through and
       * anything needing change died on the spot. */
      /* And piece by piece, when whole payments will not make it. The pile
       * and every locked piece are one pool, and what is picked from a row is
       * signed and handed on without the rest of that row. Tried after whole
       * rows, which are fewer signatures for the same result. */
      /** @type {{ proof: any, row: string }[]} */
      var lockedFlat = (!exact && !withLocked && !lockTo && !routeOpen()) ? lockedProofsFlat() : [];
      var partsOf = function (picked) {
        var rowOf = {};
        lockedFlat.forEach(function (f) { rowOf[String(f.proof.secret)] = f.row; });
        var groups = {}, pieces = [];
        (picked || []).forEach(function (pr) {
          var id = rowOf[String(pr.secret)];
          if (id === undefined) { pieces.push(pr); return; }
          (groups[id] = groups[id] || []).push(pr);
        });
        var at = String(mintUrl || '').replace(/\/+$/, '');
        var rows = Object.keys(groups).map(function (id) {
          return { id: id, sats: sumProofs(groups[id]), part: true,
                   token: encodeToken(at, groups[id], 'sat') };
        });
        return { rows: rows, pieces: pieces };
      };
      if (lockedFlat.length) {
        var pool = have.concat(lockedFlat.map(function (f) { return f.proof; }));
        var combo = exactPieces(w, pool, want);
        if (combo && combo.length) {
          var parts = partsOf(combo);
          if (parts.rows.length) {
            withLocked = { rows: parts.rows, pieces: parts.pieces, over: 0, part: true };
          }
        }
      }
      /** @type {?{ picked: any[], total: number, over: number }} */
      var cover = null;
      if (!exact && !withLocked && !lockTo && !routeOpen() && opts && opts.cover) {
        cover = coverPieces(w, have, want);
        /* Over-paying is the person's to agree to, not this function's.
         *
         * Where the receiver has a route the difference comes straight back and
         * the question is small. Where neither phone has one it cannot come back
         * at all — the receiver would have to swap to make change — so the extra
         * is a gift, and a wallet does not give somebody's money away because the
         * arithmetic was convenient. Refused here with the figures attached, for
         * the screen to ask with. */
        /* And the payments that arrived locked, where the pile cannot cover it
         * or covers it worse. They go whole — a payment is signed as it arrived
         * — so the fewest that reach the amount are handed on and the rest
         * comes back as change like any other over-payment. */
        if (waiting.length) {
          var up = waiting.slice().sort(function (a, b) { return a.sats - b.sats; });
          var one = up.filter(function (r) { return r.sats >= want; })[0];
          /** @type {any[]} */
          var rows = one ? [one] : [];
          if (!rows.length) {
            var sum = 0;
            waiting.slice().sort(function (a, b) { return b.sats - a.sats; }).some(function (r) {
              rows.push(r); sum += r.sats; return sum >= want;
            });
            if (sum < want) rows = [];
          }
          var rowsTotal = rows.reduce(function (n, r) { return n + r.sats; }, 0);
          /* Less the receiver's fee on those pieces, which comes off what
           * arrives: payments that add up to the amount exactly land short
           * of it at a mint that charges, and are refused. */
          var rowsFee = swapFeeFor(w, rows.reduce(function (l, r) { return l.concat(r.proofs || []); }, []));
          if (rows.length && rowsTotal < want + rowsFee) rows = [];
          if (rows.length && (!cover || rowsTotal < cover.total)) {
            withLocked = { rows: rows, pieces: [], over: rowsTotal - want - rowsFee };
            cover = { picked: [], total: rowsTotal, over: rowsTotal - want - rowsFee };
          }
          /* Neither alone, but the two together: everything that is waiting,
           * and the pile on top of it. The balance counts both, so a payment
           * the balance can afford has to be one this can make. */
          if (!cover && !rows.length) {
            var all = waiting.reduce(function (n, r) { return n + r.sats; }, 0);
            // the fee is on everything in the token: the pile's pieces and the locked ones beside them
            var beside = waiting.reduce(function (l, r) { return l.concat(r.proofs || []); }, []);
            var rest = coverPieces(w, have, Math.max(1, want - all), beside);
            if (rest) {
              // what is over, of the whole token: everything in it, less the amount and the fee on every piece
              var overAll = Math.max(0, all + rest.total - want - swapFeeFor(w, rest.picked.concat(beside)));
              withLocked = { rows: waiting.slice(), pieces: rest.picked, over: overAll };
              cover = { picked: rest.picked, total: all + rest.total, over: overAll };
            }
          }
        }
        /* Change can come back to a token shown as a code, where this phone
         * can name a key to lock it to: the key rides in the token's note, the
         * receiver makes the change locked to it and shows that as a code in
         * turn. Then over-paying gives nothing away and nobody is asked. With no key to name, it is asked as before. */
        /* The same overpayment, from pieces: the least that covers it out of
         * everything held, loose or locked, when that is less than whole
         * payments would hand over. Paying 1,180 with a 23,606 payment is
         * 22,426 to wait for; with that payment's own pieces it is a few sats,
         * or none. */
        if (lockedFlat.length) {
          var cp = coverPieces(w, have.concat(lockedFlat.map(function (f) { return f.proof; })), want);
          if (cp && (!cover || cp.total < cover.total)) {
            var cparts = partsOf(cp.picked);
            if (cparts.rows.length) {
              withLocked = { rows: cparts.rows, pieces: cparts.pieces, over: cp.over, part: true };
              cover = { picked: cparts.pieces, total: cp.total, over: cp.over };
            }
          }
        }
        if (cover && !opts.overpayOk && opts.changeNote && cover.over > 0) {
          changeNoteKey = changeKeyFor('tok-' + Date.now().toString(36)
            + Math.random().toString(36).slice(2, 6)) || '';
          if (changeNoteKey) {
            console.log('[foxy] no exact pieces: paying ' + cover.total + ' for ' + want
              + ', with a key in the token for the ' + cover.over + ' sats of change');
          }
        }
        /* A key the caller already has for this payment's change — a tap puts
         * it in the message it sends — goes in the token as well. The message
         * is only one of the roads the token can take: when the link dropped
         * and the token was shown as a code instead, it named no key, the
         * receiver could lock change to nobody and kept the lot — 83 sats
         * over on a 300-sat payment (offline-cross-scenarios.js `over-cut`). */
        /* Only once paying over has been agreed to (`overpayOk`): the key
         * says where change goes, not that the person was asked. */
        if (cover && cover.over > 0 && !changeNoteKey && opts.overpayOk && typeof opts.changeKey === 'string'
            && /^0[23][0-9a-f]{64}$/i.test(opts.changeKey)) {
          changeNoteKey = opts.changeKey;
        }
        if (cover && !opts.overpayOk && !changeNoteKey) {
          var needs = /** @type {any} */ (
            new Error('This phone has no exact change for ' + want + ' sats.'));
          needs.foxyNeedsOverpay = { asked: want, pay: cover.total, over: cover.over };
          return Promise.reject(needs);
        }
      }
      var made;
      /* The entry this send writes, named now: its swap's record carries it, so
       * a relaunch that finds the record beside the token written under it knows
       * the send finished (`swapFinished`). Unique, not only the millisecond: a
       * token made from pieces already held asks the mint nothing, so two can be
       * made in the same millisecond, and a shared name lost one of them from
       * the books (tests/interleave.js). */
      var sendHash = sendHashFor(opts);
      /* A send that asks the mint nothing (pieces on hand, or locked ones signed on: every send with no route) still writes
       * its token, its note and its entry: room for those first (`roomFor`), and the last token already on its note
       * (`noteLastToken`), or it is refused here with nothing moved. */
      if (withLocked || exact || cover) {
        try { roomFor('token'); noteLastToken(); } catch (eRoom) { return Promise.reject(eRoom); }
      }
      // and room on the handed-on list for every locked piece going out, asked before any is signed (`handedRoom`)
      if (withLocked) {
        try { handedRoom(piecesOfRows(withLocked.rows)); } catch (eHand) { return Promise.reject(eHand); }
      }
      if (withLocked) {
        /* Signed now, and only the rows that are really going out: signing
         * writes them down as handed on (`rememberHandedOn`) and drops them from
         * the unclaimed store, which is what stops the same proofs leaving
         * twice. So the selection happens first and the signatures follow. */
        var lockedOut = [];
        var fromPile = withLocked.pieces || [];
        var took = {};
        fromPile.forEach(function (p) { took[p.secret] = true; });
        console.log('[foxy] no exact pieces in the pile; handing on '
          + (withLocked.part ? 'pieces of ' : '')
          + withLocked.rows.length + ' locked payment(s) that arrived earlier'
          + (fromPile.length ? ' with ' + fromPile.length + ' piece(s) beside them' : '')
          + (withLocked.over > 0 ? ', ' + withLocked.over + ' sats over, to come back as change' : ''));
        made = withLocked.rows.reduce(function (chain, row) {
          return chain.then(function () {
            return FoxyWallet.forwardLocked(row.token, { defer: true }).then(function (r) {
              (r.signed || []).forEach(function (pr) { lockedOut.push(pr); });
            });
          });
        }, Promise.resolve()).then(function () {
          return { send: fromPile.concat(lockedOut),
                   keep: have.filter(function (p) { return !took[p.secret]; }),
                   // signed, not yet struck off: that waits for the token (below)
                   handedOn: lockedOut.slice(),
                   swapped: false, over: Math.max(0, Number(withLocked.over) || 0) };
        });
      } else if (exact || cover) {
        var use = exact || (cover && cover.picked) || [];
        var out = {};
        use.forEach(function (p) { out[p.secret] = true; });
        var overBy = cover ? cover.over : 0;
        if (cover) {
          console.log('[foxy] no route and no exact pieces: paying ' + cover.total
            + ' sats for ' + want + ', with ' + overBy + ' sats of change to come back');
        }
        made = Promise.resolve({ send: use, keep: have.filter(function (p) { return !out[p.secret]; }),
                                 swapped: false, over: overBy });
      } else {
        /* The mint is about to be asked, so the route has to be there — and
         * this job needs its own circuit, which is the other half of what
         * `need()` does and the reason the swap re-acquires rather than using
         * the local view from above. The one kept ready, when there is one:
         * this is a swap somebody is standing and waiting for (`needNow`). */
        try { w = needNow(); } catch (e) { return Promise.reject(e); }
        /* room for what this swap writes, and the last token on its note, or it is refused before anything is sent (`roomFor`,
         * `noteLastToken`): a plain send needs little (`small`); a locked one, or one cut as the caller says (a card's top-up), the most */
        var sendKind = (lockTo || (opts && Array.isArray(opts.denominations) && opts.denominations.length)) ? 'swap' : 'small';
        try { roomFor(sendKind); noteLastToken(); } catch (e) { return Promise.reject(e); }
        /* The swap's output ranges are on disk until the answer is in, and
         * cleared before anything else once it is: the token's proofs must never
         * be restorable as balance after the token exists. A lost answer used to
         * leave the pile holding spent inputs and the swap's outputs nowhere. */
        // the pile it was handed, so a lost answer's restore can be checked against what the swap took
        var guard = swapGuard(w, 'send', { inputs: have, locked: !!lockTo, hash: sendHash,
          pay: { want: want, purpose: (opts && opts.purpose) || '', forHash: (opts && opts.forHash) || '',
                 owed: (opts && opts.owed) || 0 } });
        /* One large piece in, the pool's pieces back. A locked payment is a
         * swap whatever goes in, and letting it pick its own inputs spent the
         * small pieces that exact change needs, so a top-up followed every
         * payment. The smallest piece that covers the amount and
         * its fee goes in alone, and what comes back is shaped to fill the
         * pool (shapeOutputs). Without such a piece, the old way. */
        var oneIn = null, keepShape, others = [];
        if (lockTo) {
          /* Covering the amount, the input fee, and the fee cashu-ts adds to the
           * sent outputs (includeFees) — without that last, a fee mint refused a
           * one-piece send the whole pile could have made (an audit finding). */
          /* How many pieces go out: the amount's binary places, or, where the
           * caller cut them (a card is cut like a cash drawer), as many as it
           * named. The fee is paid for each. */
          var piecesOut = (opts && Array.isArray(opts.denominations) && opts.denominations.length)
            ? opts.denominations.length : String(want.toString(2)).split('1').length - 1;
          var outFee = feeForInputs(w, piecesOut + 4);
          var big = have.filter(function (p) { return satsOf(p.amount) - swapFeeFor(w, [p]) >= want + outFee; })
            .sort(function (a, b) { return satsOf(a.amount) - satsOf(b.amount); });
          if (big.length) {
            oneIn = big[0];
            /* What comes back is the piece less the input fee, the amount, and
             * the fee cashu-ts adds to the sent outputs so the receiver's own
             * swap is paid for (includeFees). That last figure depends on how
             * many pieces the amount splits into, which is cashu-ts's to
             * decide, so a generous allowance is left out of the shape and
             * cashu-ts fills the gap with powers of two: a shape that sums to
             * less than the change is padded, one that sums to more is refused. */
            var pieces = piecesOut;
            var slack = feeForInputs(w, pieces + 4);
            var back = satsOf(oneIn.amount) - swapFeeFor(w, [oneIn]) - want - slack;
            others = have.filter(function (p) { return p !== oneIn; });
            // the sent pieces and the change share one request's cap
            keepShape = { type: 'deterministic', counter: 0, denominations: shapeOutputs(others, back, mintArrayCap(w) - pieces - 20) };
          }
        }
        made = guard.run('token', function () {
          /* Locked outputs when the request asked for them: the proofs come
           * back with a P2PK secret naming the receiver's key, and only that
           * key can ever spend them. */
                         /* As cashu.me and Nutshell send: a refund to the sender
                          * after a time. Foxy never sets one for its own payments;
                          * this is for making such a token where a test needs one. */
          var lockOut = { type: 'p2pk', options: (opts && opts.lockUntil > 0)
                         ? { pubkey: lockTo, locktime: Math.floor(opts.lockUntil),
                             refundKeys: opts.refundTo ? [String(opts.refundTo)] : undefined }
                         : { pubkey: lockTo } };
          /* The pieces of a locked send, cut as the caller says (a card is cut
           * into the ladder of its amount: 08a-flashcard.js). Whatever the sum
           * of them leaves of the amount, and the fee on them, is filled by the
           * library as it always was. */
          /* `opts.sigAll`: pieces for a card that signs once for a payment
           * (08a-flashcard.js). The flag is part of each piece's secret, and
           * the card can sign for no piece written without it. */
          if (lockTo && opts && opts.sigAll) /** @type {any} */ (lockOut.options).sigFlag = 'SIG_ALL';
          /* NUT-28 (pay-to-blinded-key): every key of the lock blinded for each piece by a throwaway key of its own,
           * whose public half goes on the proof (`p2pk_e`). A payment to an Ecash ID (08e-cashu-id.js) is made so. */
          if (lockTo && opts && opts.blindKeys) /** @type {any} */ (lockOut.options).blindKeys = true;
          if (lockTo && opts && Array.isArray(opts.denominations) && opts.denominations.length) {
            lockOut.denominations = opts.denominations.map(function (d) { return Math.round(Number(d)); });
          }
          /* `opts.keyset`: a locked send's outputs in a keyset the caller names, one the mint still signs in (a card's change in the keyset
           * of the piece it paid with, 08a-flashcard.js `cardPickedKeyset`, backlog 574); else the wallet's in use */
          var sendCfg = /** @type {any} */ ({ includeFees: !(opts && opts.exactOut) });
          if (lockTo && opts && typeof opts.keyset === 'string' && opts.keyset) sendCfg.keysetId = opts.keyset;
          return lockTo
            /* (a deposit to a card's printed code, `exactOut`: its pieces carry the claim's fee already, 08o-qr-pay.js `qrpTotal`) */
            ? (oneIn ? w.send(want, [oneIn], sendCfg, { send: lockOut, keep: keepShape })
                     : w.send(want, have, sendCfg, { send: lockOut }))
            : w.send(want, have, { includeFees: true });
        }).catch(function (e) {
          /* The mint never answered, but it had signed the locked outputs and
           * the record was enough to rebuild them (`restoreLocked`). The money
           * has left this wallet and is locked to the receiver, so there is
           * nothing to put back in the pile — what there is, is the payment,
           * and the send carries on with it as if the answer had arrived. */
          if (e && e.recovered && Array.isArray(e.lockedProofs) && e.lockedProofs.length) {
            /* What is left is the swap's change *and* every proof it never
             * selected: cashu-ts takes a subset of the pile, and `setProofs`
             * below replaces the pile whole. Returning the change alone threw
             * the untouched proofs away — 272 of 400 sats on the first run of
             * tests/locked-send-lost.js, which is why that test counts the
             * whole balance rather than the token. */
            var spent = {};
            (e.spentInputs || []).forEach(function (p) { if (p && p.secret) spent[p.secret] = true; });
            var untouched = have.filter(function (p) { return p && p.secret && !spent[p.secret]; });
            return { send: e.lockedProofs, keep: untouched.concat(e.changeProofs || []),
                     swapped: true, guard: guard };
          }
          // some of that ecash was spent elsewhere: out of the pile, and made again
          return retryWithoutSpent(w, e);
        }).then(function (split) {
          /* cashu-ts hands back the keep outputs and whatever inputs it did
           * not select. With one piece in, nothing was left unselected, and
           * the rest of the pile is this wallet's to put back itself. Once
           * only: an answer that was lost and then restored (above) already
           * carries the untouched pile, and putting it back twice doubled the
           * balance (the live p2pk suite). */
          var keep = split.keep || [];
          if (oneIn) {
            var seen = {};
            keep.forEach(function (p) { if (p && p.secret) seen[p.secret] = true; });
            keep = others.filter(function (p) { return p && p.secret && !seen[p.secret]; }).concat(keep);
          }
          return { send: split.send, keep: keep, swapped: true, guard: guard };
        });
      }
      return made.then(function (split) {
        /* The rest is written, then the token, and the record cleared last.
         * The record used to be cleared first, so a pile that could not be
         * written (storage full) left the swap's outputs nowhere; now the write
         * throws with the record in place, no token exists, and recoverSwaps
         * puts everything back on the next connect (audit W6). And the token
         * used to be written after the record went: refused there, a locked
         * payment was in no pile, no hold and no record (a payment on a
         * phone). Now it is written while the record still stands
         * (`keepSentToken`), and a relaunch that finds both lets the record go
         * and adds nothing (`swapFinished`), so the token's pieces are never
         * restored as balance while it is out. */
        setProofs(pileSince(at, readPile, have.concat(stuck), (split.keep || []).concat(stuck)), at, w);
        /* Change for an over-payment was set aside from the balance when the
         * payment landed (`holdChange`). Its pieces have just left the pile,
         * so it is let go here and nowhere later: between this line and the
         * caller hearing of it the balance would be short by the change. */
        if (opts && opts.purpose === 'change' && opts.forHash) changeHoldOver(opts.forHash);
        var token = encodeToken(at, split.send, 'sat', changeNoteKey && Number(split.over) > 0
          ? { memo: CHANGE_NOTE + changeNoteKey + ':' + want } : null);
        var hash = sendHash;
        /* What the swap cost: what the mint charges for the pieces that went
         * in (`swapCost`). It was written as 0, so a 945-sat token that took
         * 956 from the pile left the audit 11 short, and another phone 4 short
         * over two payments. Then it was the difference between what went in
         * and what came out, which booked a lost piece of change as fee. Exact
         * pieces swap nothing and cost nothing. */
        var cost = split.swapped ? swapCost(w, have, split) : null;
        var tokFee = cost ? cost.fee : 0;
        // the swap that did not add up says so on its entry: what went in and what came back
        var costOff = cost && cost.off !== 0 ? { swapInSats: cost.wentIn, swapOutSats: cost.cameBack } : {};

        /* The string IS the money now — those proofs are out of the balance
         * and exist nowhere else. Written down before anything else can go
         * wrong, so losing the screen cannot lose the sats: mustSave, with a
         * retry once room is made, and the swap's record still on disk.
         * Refused even so, a plain send's pieces go back into the balance and a
         * locked one's record stays to rebuild it (`keepSentToken`). */
        var handed = {};
        (split.handedOn || []).forEach(function (p) { if (p && p.secret) handed[p.secret] = true; });
        // the fingerprint of the pieces sent: its QUICK CODE, on its note and its entry (09a-payment-words.js)
        var sendFp = piecesFingerprint(split.send);
        var sendNote = (opts && opts.purpose === 'change') ? { to: 'change', change: true, token: token, fp: sendFp }
          : Object.assign({ to: 'ecash', token: token, fp: sendFp },
              (opts && opts.inflight) ? { inflight: true } : {},
              (lockTo && !(opts && opts.purpose === 'card')) ? { locked: true } : {});
        keepSentToken({ token: token, sats: sumProofs(split.send), unit: 'sat', mint: at,
                        hash: hash, at: Date.now(), swapped: split.swapped },
                      { split: split, at: at, w: w, unit: 'sat', lockTo: lockTo, fee: tokFee,
                        back: (split.send || []).filter(function (p) { return !(p && handed[p.secret]); }),
                        note: sendNote });
        try {
          /* The token exists and is written down: now the locked pieces in it
           * are struck off, all of them, in the same breath. */
          if (split.handedOn && split.handedOn.length) {
            rememberHandedOn(split.handedOn);
            takeFromUnclaimed(split.handedOn);
            console.log('[foxy] handed on ' + sumProofs(split.handedOn) + ' sats of locked ecash, signed here');
          }

          /* Paid over by too little to come back. The receiver's phone does
           * the same sum from the same mint's fees (`changeFor`) and makes no
           * change, so none is waited for here: the entry is the whole of what
           * left, the link is not held open, and nothing is flagged as change
           * that never came. */
          var dust = 0;
          if (Number(split.over) > 0 && !(changeFor(w, Number(split.over)) > 0)) {
            dust = Number(split.over);
            split.over = 0;
            console.log('[foxy] ' + dust + ' sat(s) over is too little to come back at this mint; it goes with the payment');
          }
          var isChange = !!(opts && opts.purpose === 'change');
          /* Change handed back writes no entry of its own.
           *
           * It is the tail of a payment that already has one, and filing it
           * separately is what showed two transactions for one sale.
           * The token is still recoverable — `K.outtok` above is
           * what the token screen reads, not this — and the payment's own entry
           * carries the figures (`changeSats`). */
          if (isChange) {
            console.log('[foxy] change of ' + sumProofs(split.send)
              + ' sats made; it belongs to the payment it came from, not to a row of its own');
          } else logTx({
            dir: 'out',
            /* What was paid, not the piece it was paid with. An offline payer
             * with no exact pieces covers the amount and the receiver hands the
             * difference back, so a 2-sat payment made with a 4-sat piece is a
             * 2-sat payment — with `grossSats` and `changeSats` beside it so the
             * detail screen can show all three, and so a report about it has the
             * figures in it. `over` is 0 on every ordinary send. */
            sats: sumProofs(split.send) - (Number(split.over) || 0),
            grossSats: sumProofs(split.send),
            changeSats: Number(split.over) || 0,
            changeState: Number(split.over) > 0 ? 'owed' : '',
            // paid over by too little to come back: said on the entry, counted in what it cost
            dustSats: dust || undefined,
            feeSats: tokFee,
            swapInSats: costOff.swapInSats,
            swapOutSats: costOff.swapOutSats,
            // settled as far as this wallet is concerned: the proofs left the
            // balance. Whether anyone claimed the token is the mint's business,
            // and nothing here checks after the fact.
            settled: true,
            state: 'success',
            memo: 'ecash',
            hash: hash,
            mint: at,
            // the fingerprint of the pieces in the token, which the receiver's entry keeps too: its QUICK CODE (09a-payment-words.js)
            fp: sendFp,
          });
          logAudit({
            hash: hash,
            sats: sumProofs(split.send),
            feeSats: tokFee,
            kind: 'token',
            // what went into the token, and what stayed behind as change
            inputs: (split.send || []).map(scrub),
            outputs: (split.keep || []).map(scrub),
          });
          // the token rides along with the entry, so it can be handed over again
          // if the first attempt never reached anyone
          /* Change handed back is not a payment leaving. It is the tail of one
           * that arrived, and the receiver's own screens must not announce it as
           * money going out: a receiver was paid 3 sats with a 4-sat piece and saw
           * a confirmation for 4, then a second one for 1 sat withdrawn, for a
           * single 3-sat sale.
           *
           * The entry itself stays. `sendToken` writes one either way, and it is
           * what puts an undelivered change token on the token screen instead of
           * losing it. What changes is only what it is called. */
          /* `inflight` while a payment is still on its way to somebody.
           *
           * `sendToken` writes a settled entry the moment the token exists, which
           * is before it has been handed over — and the history pass announces
           * every new settled entry as a payment that happened. On a both-offline
           * tap the receiver is reading a card, so the payer was shown a
           * confirmation of withdrawal thirteen seconds before they said no.
           * Tagged as it is written, not a
           * moment later: the pass runs on a heartbeat and would race it. */
          FoxyWallet.tag(hash, isChange ? { to: 'change', change: true, token: token, fp: sendFp }
                      : Object.assign({ to: 'ecash', token: token, fp: sendFp },
                          (opts && opts.inflight) ? { inflight: true } : {},
                          (lockTo && !(opts && opts.purpose === 'card')) ? { locked: true } : {}));
          return { token: token, sats: sumProofs(split.send), mint: at, hash: hash,
                   swapped: split.swapped, lockedTo: lockTo || '',
                   // what the swap cost; change has no row of its own, so its
                   // caller puts this on the payment it belongs to
                   fee: tokFee,
                   /* What was paid over the amount asked, which the receiver owes
                    * back as change. Zero on every ordinary send. */
                   over: Number(split.over) || 0, asked: want, dust: dust,
                   // whether the token names a key for its change to be locked to
                   changeAsked: !!(changeNoteKey && Number(split.over) > 0) };
        } finally {
          // the token is written down: the swap's record has done its job, whatever came after it
          if (split.guard) split.guard.done();
        }
      });
    },

    /* The change for a payment came back, or never did: the payment's own entry
     * is finished, rather than a second one being written.
     *
     * `hash` is the send's and `sats` is what arrived. Nothing arriving is not a
     * failure of the payment — the money left and the goods changed hands — so
     * the entry becomes what really happened: the whole piece, gone. Either way
     * the three figures stay on it, which is what a person can send in a report
     * about a payment that looked wrong. */
    /* `sats` is in the entry's own unit: cents on a dollar entry, whose
     * figures are `amount`, `grossAmount` and `changeAmount`. */
    changeSettled: function (hash, sats, opts) {
      var got = Number(sats) || 0;
      var rows = [];
      try { rows = (load(K.log, []) || []).filter(function (e) { return e && e.hash === hash; }); }
      catch (e) { rows = []; }
      if (!rows.length) return false;
      var one = rows[0];
      /* Part of the change came, well short of what was owed (`opts.short`, TAP-H6): the rest is still owed on the entry,
       * and what came is beside it (`changeBack`). The entry's own figure, the payment, stays; what is still owed is out
       * as owed change is, so the books count what left less what came. */
      if (opts && opts.short && got > 0) {
        var usdShort = recordUnit(one) !== 'sat';
        var owedNow = usdShort ? (satsOf(one.changeAmount) || 0) : (Number(one.changeSats) || 0);
        if (got < owedNow) {
          amendTx(hash, Object.assign(usdShort ? { changeAmount: owedNow - got } : { changeSats: owedNow - got },
                                      { changeState: 'owed', changeBack: got }));
          console.warn('[foxy] part of the change for that payment came back: ' + got + ' of ' + owedNow + '; the rest is still owed');
          return true;
        }
      }
      if (recordUnit(one) !== 'sat') {
        var cu = recordUnit(one);
        var cgross = satsOf(one.grossAmount) || satsOf(one.amount) || 0;
        if (got > 0 && opts && opts.refund && one.changeState === 'came back') {
          got = Math.min(cgross, got + (Number(one.changeAmount) || 0));
        }
        if (got > 0) {
          amendTx(hash, { changeAmount: got, amount: Math.max(0, cgross - got), changeState: 'came back' });
          console.log('[foxy] the change for that payment came back: ' + moneyWords(got, cu)
            + ', so it cost ' + moneyWords(Math.max(0, cgross - got), cu));
        } else {
          var cmine = one.dir === 'in';
          amendTx(hash, { amount: cgross, changeState: cmine ? 'never sent' : 'never came' });
          console.warn(cmine ? '[foxy] the change for that payment could not be sent, so this phone kept all ' + moneyWords(cgross, cu)
            : '[foxy] no change came back for that payment, so it cost the whole ' + moneyWords(cgross, cu));
        }
        return true;
      }
      var gross = Number(one.grossSats) || Number(one.sats) || 0;
      /* The payment itself sent back (`opts.refund`), on top of change that
       * had already come: both are back. Written over the change, a payment
       * of 312 for 310 whose 2 came back and whose 310 was then returned read
       * as having cost 2, when it cost nothing (tests/crossings.js, by the
       * books). Never more than went. */
      if (got > 0 && opts && opts.refund && one.changeState === 'came back') {
        got = Math.min(gross, got + (Number(one.changeSats) || 0));
      }
      if (got > 0) {
        amendTx(hash, { changeSats: got, sats: Math.max(0, gross - got),
                        changeState: 'came back' });
        console.log('[foxy] the change for that payment came back: ' + got
          + ' sats, so it cost ' + Math.max(0, gross - got));
      } else {
        /* Which way the change was going decides what to call its absence: a
         * payer's never arrived, a receiver's never went. Either way the entry
         * becomes the gross, because that is what this phone is holding. */
        var mine = one.dir === 'in';
        amendTx(hash, { sats: gross, changeState: mine ? 'never sent' : 'never came' });
        console.warn(mine
          ? '[foxy] the change for that payment could not be sent, so this phone kept all '
            + gross + ' sats'
          : '[foxy] no change came back for that payment, so it cost the whole '
            + gross + ' sats');
      }
      return true;
    },

    /* Keep small change on hand: two of each piece from 1 to 128 sats, while
     * the balance allows. A token of an amount those pieces make needs no swap
     * (sendToken, exactPieces), and is heard about as soon as it is redeemed.
     *
     * One larger piece is swapped for what is missing, in the mint's own
     * denominations, with the rest back as powers of two. It runs when the app
     * finds a quiet moment, at a random time (the app's tidyChangeLater), on a
     * circuit of its own, so it is not tied to the payment before it. Not at a
     * mint that charges more than 1 sat for it. Resolves { split } with the
     * piece swapped, or { skipped } with why nothing was done. */
    tidyChange: function () {
      var w;
      try { w = need(); } catch (e) { return Promise.resolve({ skipped: 'no mint' }); }
      var at = mintOf(w);
      var have = proofs(at);
      var plan = changePlan(w, have);
      if (!plan.input) return Promise.resolve({ skipped: plan.why });
      // room, with the store's reserve whole, as every money operation begins (`roomFor`)
      try { roomFor('swap'); } catch (eRoom) { return Promise.resolve({ skipped: 'storage full' }); }
      var guard = swapGuard(w, 'split', { inputs: [plan.input] });
      // on the record while it is out, for `topUpClosing`
      FoxyWallet._topUp = guard.record;
      var clearTopUp = function (r) { if (FoxyWallet._topUp === guard.record) FoxyWallet._topUp = null; return r; };
      return guard.run('change', function () {
        return w.send(plan.amount, [plan.input], { includeFees: false }, {
          send: { type: 'deterministic', counter: 0, denominations: plan.denominations },
          keep: { type: 'deterministic', counter: 0 },
        });
      }).catch(function (e) {
        return retryWithoutSpent(w, e).catch(function (x) {
          // a piece spent elsewhere is out of the pile now; nothing else to do
          if (x && x.foxyAgain) return null;
          throw x;
        });
      }).then(clearTopUp, function (e) { clearTopUp(); throw e; }).then(function (split) {
        if (!split) return { skipped: 'that piece was spent elsewhere' };
        var gone = plan.input.secret;
        var now = proofs(at).filter(function (p) { return p.secret !== gone; })
          .concat(split.send || [], split.keep || []);
        setProofs(now, at, w);
        /* The fee this swap cost is written down, per mint. It is the one
         * fee no history row carries, and at a mint that charges one the
         * audit drifted a sat or two behind the balance with every top-up
         * (at macadamia). The audit counts it. Before the swap's record goes: a kill between the two left the pieces filed,
         * the record let go and the fee written nowhere. */
        var topFee = Math.max(0, satsOf(plan.input.amount) - satsOf(plan.amount));
        if (topFee > 0) chargeTopUpFee(at, topFee);
        guard.done();
        console.log('[foxy] small change: a', plan.input.amount, 'sat piece into',
          (split.send || []).concat(split.keep || []).length, 'pieces');
        // whether what is still short is only the larger tiers, which can wait for a quiet phone
        var left = shortOf(now);
        return { split: satsOf(plan.input.amount),
                 deepOnly: left.length > 0 && left.every(function (d) { return d > 128; }) };
      });
    },

    /* The fee a top-up swap cost goes on the payment it followed: the newest
     * settled payment at that mint, which is the one that left the pool
     * short. A receive's amount drops by it and its FEE
     * shows it; a send's FEE grows and its total with it. Only when there is
     * no such row is it kept in the per-mint tally the audit counts. */
    /* How many swaps `tidyChange` would make from here, worked out on a copy
     * of the pile and asking no one: what MAKING CHANGE counts toward. */
    /* The Tor window is closing with a top-up swap still unanswered. The
     * mint is asked, quickly, whether it has taken the piece: if not, the
     * piece is left in the pile rather than held, so somebody who stays
     * offline can spend all they have. The record stays
     * and the next connection settles it. A request that lands at the mint
     * in the moment after this check is the one case this gets wrong; the
     * twelve-second rule on starting swaps keeps that moment rare. */
    topUpClosing: function () {
      var rec = FoxyWallet._topUp;
      if (!rec || !rec.inputs || !rec.inputs.length) return Promise.resolve(false);
      var w;
      try { w = need(); } catch (e) { return Promise.resolve(false); }
      return withTimeout(statesOf(w, rec.inputs), 4000, 'the closing check').then(function (states) {
        var free = states.length === rec.inputs.length && states.every(function (s) { return s === 'UNSPENT'; });
        if (free) { rec.freeInputs = true; writeSwap(rec); }
        console.log('[foxy] small change: the window is closing with a swap out; the piece is ' + (free ? 'still unspent, kept spendable' : 'spoken for'));
        return free;
      }, function () { return false; });
    },

    tidySteps: function () {
      var w;
      try { w = need(); } catch (e) { return 0; }
      var have = proofs(mintOf(w)).slice();
      var n = 0;
      for (; n < 24; n++) {
        var plan = changePlan(w, have);
        if (!plan.input) break;
        var input = plan.input;
        have = have.filter(function (p) { return p !== input; })
          .concat((plan.denominations || []).map(function (d) { return { amount: d, id: input.id, secret: '', C: '' }; }));
      }
      return n;
    },

    /* The pile merged: the pieces beyond the change pool in one swap for the
     * fewest their sum needs (`mergePlan`, which says which and what it may
     * cost). The app asks for it only where it asks for a top-up, while Foxy is
     * put away with nothing else under way (`tidyChangeLater`); here it is
     * refused with no route, with a card on the phone, and while any swap at
     * this mint is still to be settled (a lost answer may have spent these very
     * pieces). One pile, one swap, a call; never tried again straight after.
     *
     * Record first: `swapGuard` writes the record, with every input and the
     * output ranges, before the request leaves, and refuses the request when it
     * cannot. The answer is filed as one pile write (inputs out, outputs in),
     * then the fee's row (`mergeRow`), then the record is let go. A kill before
     * the request leaves sends nothing; anywhere after, the record is finished
     * by the next connect (`recoverSwaps`), which files the outputs once and
     * writes the row once. Resolves { merged, into, fee, unit, before, after }
     * or { skipped }. */
    mergePile: function () {
      var w;
      try { w = need(); } catch (e) { return Promise.resolve({ skipped: 'no route' }); }
      var at = mintOf(w);
      var here = canonicalMint(at);
      var pick = mergePick(at, Date.now());
      if (!pick) return Promise.resolve({ skipped: 'no pile to merge' });
      if (cardSheetUp()) return Promise.resolve({ skipped: 'a card is on the phone' });
      if (loadSwaps().some(function (r) { return canonicalMint(r.mint || '') === here; })) {
        return Promise.resolve({ skipped: 'a swap at this mint is still to be settled' });
      }
      var unit = pick.unit;
      var unitArg = unit === 'sat' ? undefined : unit;
      var restKey = here + '|' + unit;
      var rest = function (ms) { mergeRest[restKey] = Date.now() + ms; };
      return (unit === 'sat' ? Promise.resolve(w)
        : unitWallet(w, unit).then(function (x) { return sameCircuit(w, x); })).then(function (uw) {
        var plan = mergePlan(proofs(at, unitArg), unit, function (l) { return swapFeeFor(uw, l); }, mintArrayCap(uw) - 16);
        if (!plan.inputs) { rest(MERGE_REST_FAILED_MS); return { skipped: plan.why }; }
        var inputs = /** @type {Array<any>} */ (plan.inputs);
        // room, with the store's reserve whole, as every money operation begins (`roomFor`)
        try { roomFor('swap'); } catch (eRoom) { return { skipped: 'storage full' }; }
        /* Not put on `topUpClosing`'s record, as a top-up is. That check leaves a swap's inputs spendable when the mint
         * calls them unspent as Tor is let go, and is wrong only when the request lands in the moment after: for one
         * top-up piece a rare risk, for a merge's hundreds of pieces too many to hand to somebody offline on a guess. So
         * a merge cut off by the window holds its pieces out of the balance until the next connection says what became
         * of them (`holdInputs`); they are pieces beyond the change pool, so what pays exact change offline stays. */
        var guard = swapGuard(uw, 'merge', { amount: plan.sum, expect: plan.amount, unit: unit, inputs: inputs });
        rest(MERGE_REST_MS);
        var running = guard.run('merge', function () {
          return uw.receive(encodeToken(at, inputs, unit), undefined, { type: 'deterministic', counter: 0 });
        }).then(/** @returns {any} */ function (got) {
          // the inputs out of the pile and what came back in, in one write
          var gone = {};
          inputs.forEach(function (p) { gone[p.secret] = true; });
          /* Refused, the inputs the mint has just spent stayed in the pile, counted and spendable with no route, while
           * the outputs waited for the record's recovery: kept out in memory instead (`keepOut`), and the record stays. */
          try {
            setProofs(proofs(at, unitArg).filter(function (p) { return !(p && gone[p.secret]); }).concat(got || []), at, uw, unitArg);
          } catch (eWrite) {
            keepOut(guard.record, inputs);
            // what the mint answered is filed by the next recovery, the store tried before the mint (`owedToStore`)
            oweFiling(guard.record, got || []);
            throw eWrite;
          }
          var fee = plan.sum - sumProofs(got || []);
          // the record goes only once the fee's row is written: a refused row is written by the next recovery, from the record
          if (mergeRow(guard.record, fee)) guard.done();
          var after = proofs(at, unitArg).length;
          console.log('[foxy] pile merged: ' + inputs.length + ' pieces into ' + (got || []).length
            + ' (' + plan.before + ' to ' + after + ' in the pile), ' + formatAmount(fee, unit) + ' of fee');
          return { merged: inputs.length, into: (got || []).length, fee: fee, unit: unit, before: plan.before, after: after };
        }, /** @returns {any} */ function (e) {
          // let go of at the deadline below, and answered there: what its request came to is the recovery's
          if (e && e.parked) return { skipped: 'kept, to be settled' };
          // the answer was lost and the mint had made it: filed, and its row written, on the way (`swapMade`)
          if (e && e.recovered) return { merged: inputs.length, fee: plan.fee, unit: unit, recovered: true };
          rest(MERGE_REST_FAILED_MS);
          /* Found made, and the store refused the write that files it (`fileFound`): the inputs are kept out and the
           * record stays for the recovery. Not "the mint did not make it": it did. */
          if (e && e.keptOut) {
            console.warn('[foxy] pile merge: made, and kept out of the balance until the store takes it — ' + FoxyWallet.reason(e));
            return { skipped: 'kept, to be settled', error: e };
          }
          console.warn('[foxy] pile merge: not made — ' + FoxyWallet.reason(e));
          // refused before it left (its record could not be written, `swapGuard`): nothing was sent
          if (e && e.unsent) return { skipped: 'not sent: ' + FoxyWallet.reason(e) };
          // pieces the mint calls spent are taken out of the pile, and that is all: it is not tried again now
          return retryWithoutSpent(uw, e).then(null, function (x) {
            if (x && x.foxyAgain) { x.foxyAgain = false; return { skipped: 'a piece was spent elsewhere' }; }
            return { skipped: 'the mint did not make it', error: x };
          });
        });
        /* A deadline of its own. The merge holds the proof lock, so a payment the holder starts waits behind it, and it
         * waited for as long as a silent mint's request took to give up. Out past the deadline with no answer, the
         * merge is let go of (`park`): its inputs are held (`holdInputs`), the lock is free, and the record is the
         * recovery's, which files what the mint made or gives the pieces back. */
        var limit = Number(FoxyWallet._mergeDeadlineMs) > 0 ? Number(FoxyWallet._mergeDeadlineMs) : MERGE_DEADLINE_MS;
        return new Promise(function (ok, no) {
          var over = false;
          var timer = /** @type {any} */ (null);
          var due = function () {
            timer = null;
            if (over) return;
            // not out yet (the gate may still stop it), or settling already: looked at again shortly
            if (!guard.park()) { timer = setTimeout(due, 250); return; }
            over = true;
            try { holdInputs(guard.record); } catch (eHold) { keepOut(guard.record, inputs); }
            ok({ skipped: 'kept, to be settled' });
          };
          timer = setTimeout(due, limit);
          running.then(function (r) { if (over) return; over = true; clearTimeout(timer); ok(r); },
                       function (e) { if (over) return; over = true; clearTimeout(timer); no(e); });
        });
      }, function (e) {
        // no wallet for that unit, or anything else before a request: nothing was sent, and it rests
        rest(MERGE_REST_FAILED_MS);
        return { skipped: 'not ready: ' + FoxyWallet.reason(e) };
      });
    },

    /* Whether a pile at the connected mint is big enough to be merged and not
     * resting: the app arms the put-away work for it (`putAway`). Asks no one. */
    mergeDue: function () {
      try { return !!(mintUrl && mergePick(mintUrl, Date.now())); } catch (e) { return false; }
    },

    /* For tests: the plan for a list as it would be made, with a fee per piece
     * in ppk and a cap. */
    _mergePlan: function (have, unit, ppk, cap) {
      return mergePlan(have, unit, function (l) { return Math.ceil(l.length * (Number(ppk) || 0) / 1000); }, cap);
    },
    _mergeRest: function () { mergeRest = {}; },
    /* For tests, on a page a test marked as its own (tests/harness.js, `__foxyTestHooks`): a found swap filed as the
     * recovery files one (`fileFound`). A page in the app has no such mark, and this does nothing there. */
    _fileFound: function (rec, take, at) {
      if (!(typeof window !== 'undefined' && window.__foxyTestHooks === true)) return;
      fileFound(rec, take, null, at);
    },

    exportProofs: function () {
      var have = proofs();
      /* A backup is sats. Dollars are not in it: they come back with the
       * recovery words, as every piece this wallet made does. */
      var dollars = mintUrl ? sumProofs(proofs(mintUrl, 'usd')) : 0;
      if (!have.length) throw new Error(dollars > 0 ? 'Nothing to back up yet. Dollars come back with your recovery words.' : 'Nothing to back up yet.');
      if (!mintUrl) throw new Error('No mint connected yet.');
      return encodeToken(mintUrl, have, 'sat');
    },

    /* Accepts a token, or the JSON the older builds produced. */
    importProofs: function (text) {
      var t = String(text || '').trim();
      if (t.indexOf('cashu:') === 0) t = t.slice(6);

      if (/^cashu[AB]/.test(t)) {
        // getDecodedToken needs the mint's keyset ids to resolve short ones.
        // The connected wallet knows them; without one, pass an empty list,
        // which is enough for full-length ids.
        var decoded = wallet
          ? wallet.decodeToken(t)
          : window.CashuTS.getDecodedToken(t, []);
        if (!decoded || !decoded.proofs) throw new Error('That token could not be read.');
        // a backup is sats; another unit's ecash is received as a token, into its own pile
        if (decoded.unit && unitOf(decoded.unit) !== 'sat') {
          throw new Error('That token holds ' + unitName(decoded.unit) +
            ' ecash. Import takes sats only; receive it as a token instead.');
        }
        if (mintUrl && canonicalMint(decoded.mint) !== canonicalMint(mintUrl)) {
          throw new Error('That token is from a different mint (' + decoded.mint + ').');
        }
        return importChecked(decoded.proofs);
      }

      var data;
      try {
        data = JSON.parse(t);
      } catch (e) {
        throw new Error('That is not a Cashu token or a Foxy backup.');
      }
      if (!data || !data.proofs) throw new Error('That is not a Foxy backup.');
      if (!Array.isArray(data.proofs)) throw new Error('That backup has no proofs in it.');
      // a legacy backup names no mint, so it can only be trusted to the one
      // that is connected; a mismatch is refused the same way a token is
      if (data.mint && mintUrl && canonicalMint(data.mint) !== canonicalMint(mintUrl)) {
        throw new Error('That backup is from a different mint (' + data.mint + ').');
      }
      return importChecked(data.proofs);
    },

