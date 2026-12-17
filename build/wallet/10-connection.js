  /* How long DELETE ALL DATA's store erase waits for the proof lock after the phone has erased the seed (review of
   * b34/audit-money, L-6). `FoxyWallet._wipeLockWaitMs` stands in for it in tests. */
  var WIPE_LOCK_WAIT_MS = 30000;
  /* (outside audit #3, iOS LOW) The ERASE under way, if one is: a second one while it runs is answered by it, so the phone is
   * never asked to erase twice (the second erase would take the seed the first one made). */
  var wipeRunning = null;

  var FoxyWallet = {

    /* ---- connection ---------------------------------------------------- */

    get connected() { return !!wallet; },
    get mintUrl() { return mintUrl; },
    /* Whether a late claim has the wallet at another mint just now, and a
     * promise for when it is home (`claimAway`). For the screens: a balance
     * read in between is the other mint's. */
    awayClaiming: function () { return !!claimAway; },
    /* The mint a trip home is still owed to (`homeOwed`), or '': for DELETE ALL DATA's own refusal on the page. */
    homeOwedTo: function () { return homeOwed ? String(homeOwed.home || '') : ''; },
    whenHome: function () { return homeFirst(function () { return Promise.resolve(); }); },

    /* Where a fresh install points itself. Nothing asks; boot just connects. Forge, which issues dollars as well as bitcoin. */
    defaultMint: 'https://forge.flashapp.me',

    /* Instant pay: an invoice's watch asks the phone for a NUT-17 socket to its mint over Tor (`watch`'s `pushStart`,
     * PERF-APP-06). ON, with the phone's own switch (MintPush.enabled), in one commit of their own. The socket only ever
     * makes the watch ask the mint sooner; the poll keeps its own pace beside it (tests/instant-paid.js). Off is exactly
     * polling alone. */
    MINT_PUSH: true,

    /* A restore walk's batches asked at once ahead of the one read (`walkKeyset`, PERF-APP-11). */
    RESTORE_AHEAD: 3,

    /* The mint hosts whose requests carry a test mark (`requestMarkFor`).
     * Empty: only tests, and a debug build launched with -FoxyRequestIdHosts
     * (FoxyWebView), fill it. */
    requestIdHosts: (function () {
      var given = typeof window !== 'undefined' && window.__foxyRequestIdHosts;
      return Array.isArray(given) ? given.map(String) : [];
    }()),

    /* Erase this device and start over.
     *
     * Every foxy.* key goes: the seed, every mint's proofs, counters, quotes,
     * history, contacts and the mint list. There is no undo and no copy
     * anywhere else — proofs are bearer tokens, so deleting them is destroying
     * the money. The phone makes a new seed so the app has something to run on.
     */
    wipeDevice: function () {
      /* The phone erases the seed and makes the new one (seedWipe), after its
       * own Delete alert, which a script in the page cannot tap, and sets the
       * old counters aside. Nothing here is erased until it has: a No there
       * ("Nothing was erased.") rejects with everything as it was. Storage used
       * to be erased first, and the seed deleted after with no approval. No
       * words come back: the new seed's are shown on the phone. */
      /* Not while money moves (review of b34/audit-money, L-3): the screen asked first, and this asks again here, where every
       * caller passes. SEND ALL between its legs, or anything holding the proof lock. */
      if (wipeRunning) return wipeRunning;
      if (saRunning || proofDepth > 0) return Promise.reject(new Error('Something else is moving money right now. Try again in a moment.'));
      var wipeStore = function (j) {
        var gone = [];
        try {
          for (var i = 0; i < FoxyStore.length; i++) {
            var k = FoxyStore.key(i);
            if (k && k.indexOf('foxy.') === 0) gone.push(k);
          }
          gone.forEach(function (k) { FoxyStore.removeItem(k); });
        } catch (e) {}
        wallet = null;
        mintUrl = '';
        /* And the old wallet's ways home (outside audit #2 NEW-H7): a trip home SEND ALL still owed (`homeOwed`) went on
         * trying the erased wallet's mint, and landing there made it the new wallet's mint. Ended, with any visit, and
         * nothing the new wallet starts waits for them. */
        homeOwedEnd();
        if (visitAway) visitEnd(visitAway);
        claimAway = null;
        /* and a switch still waiting on its mint's answer (`mintPending`): let go, and its late landing is a switch overtaken
         * (`mintPendingGen`), never the new wallet's mint (outside audit #2, review R1) */
        if (mintPending) mintPendingSettle(mintPending, false, 'erased', { superseded: true });
        mintPendingGen += 1;
        // and every code drawn and kept: a token's code is the token (FoxyWallet.qr, PERF-APP-08)
        qrMemo.clear();
        lnurlPaidClear();
        clearNativeSecrets(true, true);   // the secrets held were the erased seed's
        nativeSeedKnown = j.created === true;
        movedToPhone = false;             // the stamps went with storage; nothing is left to move
        seedReplaced = null;
        seedError = null;
        console.log('[foxy] wiped', gone.length, 'keys; the phone made a new seed');
        return { removed: gone.length, created: j.created === true };
      };
      var run = nativeJson('seedWipe', {}, PERSON_MS).then(function (j) {
        if (j.wiped !== true) throw new Error('the phone did not say it erased the seed');
        /* (outside audit #3, iOS LOW) The old seed's secrets let go now, as the phone says it is gone, not only once the store
         * is erased under the proof lock (up to WIPE_LOCK_WAIT_MS on): an answer for the old seed in between is not kept. */
        secretEpoch++; secretCache.clear();
        /* The seed is gone by now, so nothing can be refused here. What started under the phone's Delete alert and Face ID (a
         * sweep, a wake, a tidy) holds the proof lock: the store is erased under it, after that has written, never before it
         * writes the old wallet's records into the new one. */
        /* No longer than WIPE_LOCK_WAIT_MS (review of b34/audit-money, L-6): a holder that never lets go would leave the seed
         * erased and the old wallet's store standing. Past it the store is erased anyway, and the log says so; the holder's
         * own later write, if any, comes after. Erased once, whichever comes first. */
        var erased = null;
        var once = function () { if (!erased) erased = wipeStore(j); return erased; };
        var cap = Number(FoxyWallet._wipeLockWaitMs) > 0 ? Number(FoxyWallet._wipeLockWaitMs) : WIPE_LOCK_WAIT_MS;
        var timer = null;
        var late = new Promise(function (go) {
          timer = setTimeout(function () {
            if (!erased) console.warn('[foxy] wipe: the proof lock was still held by ' + proofHolder + ' after ' + Math.round(cap / 1000) + ' s; the store is erased anyway');
            go(once());
          }, cap);
        });
        var locked = withProofs('wipeDevice', function () { return once(); });
        return Promise.race([locked, late]).then(function (r) { clearTimeout(timer); return r; });
      });
      var whole = run.then(function (result) {
        /* What the phone keeps outside the page's store, put in step with it (red team 2026-11-22 AUTH-M4): the reminder
         * after fifteen days, which went on reminding about a wallet that was erased, is cancelled; and the seed's
         * protection, which stays as it was on the phone (the new seed is behind Face ID if the old one was), is written
         * back as this wallet's choice, so the menu's FACE ID LOCK says what the phone does. With none, the page asks, as
         * on a new install. */
        var after = [
          bridgeAsk('reminder', { cancel: true }, 20000).then(null, function () {}),
          // the phone's own answer only: no answer writes nothing, and the page asks as on a new install
          nativeJson('seedProtection', {}).then(function (m) {
            if (m && m.mode === 'device') FoxyWallet.secureChoice('device');
          }, function () {}),
        ];
        return Promise.all(after).then(function () { return result; }, function () { return result; });
      }).then(function (r) { wipeRunning = null; return r; }, function (e) { wipeRunning = null; throw e; });
      wipeRunning = whole;
      return whole;
    },

    /* Mints this device has used, defaults excluded — the interface adds its
     * own. Ordered by when each was first connected. */
    mints: function () {
      var seen = load(K.mints, []);
      return Array.isArray(seen) ? seen.slice() : [];
    },

    /* Has this device connected to that mint before? The list of mints can be
     * pruned; this record of them is not. */
    mintUsedBefore: function (url) {
      var c = canonicalMint(url);
      if (!c) return false;
      var used = load(K.mintsUsed, []);
      var seen = load(K.mints, []);
      return (Array.isArray(used) ? used : []).concat(Array.isArray(seen) ? seen : [])
        .some(function (u) { return canonicalMint(u) === c; });
    },

    /* Did the person choose this mint (`mintsChosen`): the phone's own mint, one it was saved on, or one passed through
     * the lock's gate for adding a mint? A mint only visited is not. For the page's gate (09-melt-paste-switch.js,
     * `mintOnPhone`). */
    mintChosen: function (url) {
      var c = canonicalMint(String(url || ''));
      if (!c) return false;
      if (canonicalMint(String(load(K.mint, '') || '')) === c) return true;
      return mintsChosen().indexOf(c) >= 0;
    },

    /* The person passed the gate for adding this mint: chosen from now (`mintsChosen`). */
    chooseMint: function (url) { chooseMint(url); },

    /* Drop one from the list. The proofs under it are left alone. It is no longer chosen either: adding it again asks the
     * lock, as any new mint does (`mintsChosen`). */
    forgetMintFromList: function (url) {
      var seen = load(K.mints, []);
      if (!Array.isArray(seen)) return;
      mintsChosen();
      save(K.mints, seen.filter(function (u) { return u !== url; }));
      var c = canonicalMint(String(url || ''));
      if (c) save(K.mintsChosen, mintsChosen().filter(function (u) { return u !== c; }));
    },

    /* Removing a mint from the list (SWITCH MINT's bin, 27-render-mints-restore-backup.js `mrTrash`). */

    /* What still holds money at `url`, or is on its way there, in plain words: [] when nothing does. Each is a reason the
     * mint is not removed yet: an invoice asked for and not yet paid or collected, a payment arriving and not yet swapped
     * in, a card's load whose pieces are at it, a payment still routing, a
     * transfer in flight from or to it, a payment being brought home from or to it, a swap between its two balances, an
     * on-chain address there in its first week or with a payment the mint has not issued yet, a payment to an Ecash ID still waiting to be collected, a till open at it, a
     * cashier code that names it while the code lives and a week after, a cashier's till at it, and what the till still has to take,
     * send or pass on there. Local, and at once. */
    mintRemoveHolds: function (url) {
      var c = canonicalMint(String(url || ''));
      if (!c) return [];
      var at = function (u) { return !!u && canonicalMint(String(u)) === c; };
      var now = Date.now();
      var out = [];
      var add = function (why) { if (out.indexOf(why) < 0) out.push(why); };
      var tokenAt = function (text) {
        var info = null;
        try { info = FoxyWallet.tokenInfo(String(text || '')); } catch (e) { info = null; }
        return !!(info && at(info.mint));
      };
      [K.quotes, K.quotesOld].forEach(function (key) {
        var l = load(key, []);
        (Array.isArray(l) ? l : []).forEach(function (q) {
          if (!q || !at(q.mint)) return;
          var live = q.unclaimed || !(Number(q.expiry) > 0) || Number(q.expiry) * 1000 > now;
          if (live) add('An invoice there is not paid or collected yet.');
        });
      });
      if (unclaimedIn('sat', c) > 0 || unclaimedIn('usd', c) > 0 || arrivingIn('sat', c) > 0 || arrivingIn('usd', c) > 0) {
        add('A payment there is still arriving.');
      }
      /* A token sent from there and not claimed does not hold it (the keeper, 2026-11-07: "let it through"): it stays on its
       * note, and the page names it (`mintUnclaimedSent`). A card's load does. */
      var meta = load('foxy.txmeta', {}) || {};
      Object.keys(meta).forEach(function (h) {
        var m = meta[h];
        if (!m || m.to !== 'card' || typeof m.token !== 'string' || !m.token || !tokenAt(m.token)) return;
        add('A card holds money loaded from there.');
      });
      (load(K.melting, []) || []).forEach(function (h) { if (h && at(h.mint)) add('A payment from there is still going through.'); });
      // a SEND ALL under way from it, or gathering at it, between its legs too (08s-send-all.js `saRunning`; audit 2026-12-11 M7)
      if (saRunning && (at(saRunning.target) || (saRunning.piles || []).some(function (p) { return p && at(p.m); }))) add('A payment from there is still going through.');
      moveNotes().forEach(function (n) { if (at(n.from) || at(n.to)) add('A transfer from or to it is still in flight.'); });
      carryJobs().forEach(function (j) { if (at(j.from) || at(j.home)) add('A payment is still being brought home from or to it.'); });
      unitSwaps().forEach(function (r) { if (at(r.mint)) add('A swap between its two balances has not finished.'); });
      /* Only one still to be swapped: `converts()` keeps finished ones for thirty days, and one auto-conversion held the
       * mint on the list for a month after it was done (SWP-H4). */
      FoxyWallet.convertsOwed().forEach(function (r) { if (at(r.mint)) add('A swap between its two balances has not finished.'); });
      /* An address in its first week, and an address of any age with a key that the mint said, when last asked, was
       * paid more than it has issued: that money is claimed at that mint, so the mint stays until it is in. */
      var watchFrom = now - ONCHAIN_WATCH_DAYS * 86400000;
      (load(K.onchain, []) || []).forEach(function (r) {
        if (!r || !at(r.mint)) return;
        if (onchainSince(r) > watchFrom) add('An on-chain address there is still watched.');
        if (r.privkey && (onchainOwed(r) || onchainClaimOpen(r))) add('An on-chain payment there is not collected yet.');
      });
      /* A payout that has confirmed and holds nothing more (no proofs, no change to rebuild) is kept on file for history
       * only: up to thirty of them held the mint on the list for good (ONC-M4). */
      (load(K.onchainOut, []) || []).forEach(function (r) {
        if (!r || !at(r.mint)) return;
        var done = String(r.state || '').toUpperCase() === 'PAID' && !(r.proofs || []).length && !(r.outputs || []).length;
        // a confirmed one whose change could not be collected (`changeStuck`) says so: its counters are the only way to it
        if (!done) add(r.changeStuck ? 'The change of an on-chain payment from there is not collected yet.' : 'An on-chain payment from there has not confirmed.');
      });
      cidOutboxRows().forEach(function (r) { if (tokenAt(r.token)) add('A payment to an Ecash ID from there is not collected yet.'); });
      /* Pieces from there set aside as spent that the mint has not confirmed spent: PUT IT BACK asks the mint they came from
       * (`unquarantine`), and a mint taken off the list could not be asked (FSU-H3). */
      /* And rows from before the mint was recorded (a bare proof, or one with no mint): theirs when the proof's keyset is
       * one this mint issues, by its keys on file (`K.mintCache`) or the wallet connected to it. Keyset ids come from a
       * mint's own keys, so one found under this mint is this mint's; `unquarantine` asks only the mint whose keyset it
       * is. One whose keyset is on file for no mint here cannot be placed, and holds none. */
      var keysetsHere = null;
      var keysetIsHere = function (id) {
        if (!id) return false;
        if (!keysetsHere) {
          keysetsHere = {};
          try {
            var cache = load(K.mintCache, {}) || {};
            Object.keys(cache).forEach(function (u) {
              if (!at(u)) return;
              var sets = cache[u] && cache[u].keys && cache[u].keys.keysets;
              (Array.isArray(sets) ? sets : []).forEach(function (k) { if (k && k.id) keysetsHere[String(k.id)] = true; });
            });
          } catch (eC) {}
        }
        if (keysetsHere[String(id)]) return true;
        try { return !!wallet && at(mintOf(wallet)) && keysetHere(wallet, id); } catch (eW) { return false; }
      };
      (load(K.quarantine, []) || []).forEach(function (r) {
        if (!r || r.confirmedSpent) return;
        if (r.proof && r.mint) { if (at(r.mint)) add('Money from there that was set aside can still be put back.'); return; }
        var pr = r.proof || r;
        if (pr && pr.secret && keysetIsHere(pr.id)) add('Money from there that was set aside can still be put back.');
      });
      var till = tillKeeperNow();
      if (till && till.mints.some(at)) add('Your till is open at it.');
      /* A code is listened on for a week after it ends (`TILL_LISTEN_AFTER_MS`): what its cashiers send in that week is taken at its
       * mints, so they stay as long. And what the till holds for a mint and has not finished with: a cashier's payment kept to be
       * taken (the keeper's inbox), one taken and not yet sent (a cashier's outbox), and a tip not yet sent (red team 2026-11-22,
       * POS-H13). */
      (load(K.tillPasses, []) || []).forEach(function (r) {
        if (!r || !(Number(r.exp) * 1000 + TILL_LISTEN_AFTER_MS > now)) return;
        if (!(at(r.mint) || (Array.isArray(r.mints) && r.mints.some(at)))) return;
        add(Number(r.exp) * 1000 > now && !r.endedAt ? 'A cashier code names it until the code ends.' : 'A cashier code that ended names it for a week after.');
      });
      tillInboxRows().forEach(function (r) {
        var j = null;
        try { j = JSON.parse(r.body); } catch (e) { j = null; }
        if (j && at(j.mint)) add('A payment from a cashier there is not taken yet.');
      });
      // (and one past its week, not sent and held here for the keeper: `stranded`, POS-M5)
      tillOutboxRows().forEach(function (r) { if ((tillUnsent(r) || (r.stranded && !r.sentAt)) && at(r.mint)) add('A payment taken at the till there has not reached its keeper yet.'); });
      tipJobRows().forEach(function (r) { if ((r.state === 'due' || r.state === 'sending') && at(r.mint)) add('A tip from there is not sent yet.'); });
      var cashier = tillCashierRaw();
      if (cashier && cashier.pass && (at(cashier.pass.mint) || (cashier.pass.mints || []).some(at))) add('A cashier\u2019s till is open at it.');
      return out;
    },

    /* The tokens sent from `url` that nobody has claimed yet (a card's loads aside), each on its note: { count, sat, usd }.
     * They do not hold the mint on the list; the page names them before it is removed. */
    mintUnclaimedSent: function (url) {
      var c = canonicalMint(String(url || ''));
      var out = { count: 0, sat: 0, usd: 0 };
      if (!c) return out;
      var seen = {};
      var one = function (text) {
        var t = String(text || '');
        if (!t || seen[t]) return;
        var info = null;
        try { info = FoxyWallet.tokenInfo(t); } catch (e) { info = null; }
        if (!info || canonicalMint(String(info.mint || '')) !== c) return;
        seen[t] = true;
        out.count += 1;
        if ((unitOf(info.unit) || 'sat') === 'usd') out.usd += satsOf(info.amount) || 0;
        else out.sat += Number(info.sats) || satsOf(info.amount) || 0;
      };
      var meta = load('foxy.txmeta', {}) || {};
      Object.keys(meta).forEach(function (h) { var m = meta[h]; if (m && m.to !== 'card' && typeof m.token === 'string') one(m.token); });
      var last = load(K.outtok, null);
      if (last && typeof last.token === 'string') one(last.token);
      return out;
    },

    /* Off the list: off `K.mints` and not chosen (`forgetMintFromList`), and hidden (`K.mintsHidden`), which keeps a
     * shipped mint off too until it is chosen again through the gate or a connect takes money there. Nothing else is
     * touched: the history rows at it stay, and so do any pieces left in its pile (too little to move). The page moves the
     * phone off it first; a mint the phone is on, or is saved on, is refused. */
    removeMint: function (url) {
      var c = canonicalMint(String(url || ''));
      if (!c) throw new Error('No mint to remove.');
      if (canonicalMint(String(mintUrl || '')) === c || canonicalMint(String(load(K.mint, '') || '')) === c) {
        throw new Error('Foxy is on ' + hostOf(c) + '. Move to another mint first.');
      }
      var seen = load(K.mints, []);
      (Array.isArray(seen) ? seen : []).forEach(function (u) { if (canonicalMint(String(u || '')) === c) FoxyWallet.forgetMintFromList(u); });
      FoxyWallet.forgetMintFromList(c);
      var hid = mintsHidden();
      if (hid.indexOf(c) < 0) mustSave(K.mintsHidden, hid.concat([c]));
      console.log('[foxy] ' + hostOf(c) + ' removed from the mint list');
      return true;
    },

    // the mints removed (`K.mintsHidden`), and whether one is
    mintsHidden: function () { return mintsHidden(); },
    mintHidden: function (url) { return mintHidden(url); },
    // a removed mint money came back to: shown, and not the phone's own until chosen (`K.mintsReturned`)
    mintReturned: function (url) { var c = canonicalMint(String(url || '')); return !!c && mintsReturned().indexOf(c) >= 0; },

    /* A choice undone (a mint added for a removal that was then dropped): not chosen, off the list, and hidden again with
     * `o.hide` (it had been removed before). Its pile, if any, untouched. Refused for the mint the phone is on or saved on. */
    unchooseMint: function (url, o) {
      var c = canonicalMint(String(url || ''));
      if (!c) return false;
      if (canonicalMint(String(mintUrl || '')) === c || canonicalMint(String(load(K.mint, '') || '')) === c) return false;
      var seen = load(K.mints, []);
      (Array.isArray(seen) ? seen : []).forEach(function (u) { if (canonicalMint(String(u || '')) === c) FoxyWallet.forgetMintFromList(u); });
      FoxyWallet.forgetMintFromList(c);
      if (o && o.hide) { var hid = mintsHidden(); if (hid.indexOf(c) < 0) save(K.mintsHidden, hid.concat([c])); }
      return true;
    },
    /* A restore from words: every removed mint back on the list, so the scan looks at them as at any mint and money the
     * words hold there, or left there at the removal, is found. Back as a mint visited is: on the list, not chosen. */
    unhideAllMints: function () {
      var hid = mintsHidden();
      if (!hid.length) { save(K.mintsReturned, []); return; }
      mintsChosen();
      var seen = load(K.mints, []);
      if (!Array.isArray(seen)) seen = [];
      hid.forEach(function (c) {
        if (!seen.some(function (u) { return canonicalMint(String(u || '')) === c; })) seen.push(c);
      });
      save(K.mints, seen);
      save(K.mintsHidden, []);
      // and the ones money came back to are chosen like the rest of the list, as a restore finds them
      save(K.mintsReturned, []);
    },

    saved: function () {
      var url = load(K.mint, '');
      return url ? { url: url } : null;
    },

