    /* ---- the Ecash ID (08e-cashu-id.js, docs/ECASH-ID.md) -------------
     *
     * For the screens. MY ECASH ID shows `cashuIdMine` (its `text` is what the
     * QR holds); a pasted or scanned ID is read by `cashuIdCheck` and kept as
     * a contact by `cashuIdAdd`; `cashuIdPay` pays one; the phone hands what
     * arrives to `_cashuIdArrived`, and this seed's own copies, after a restore,
     * to `_cashuIdCopy`. What arrives at a mint this phone does not use waits for
     * its receiver in `cashuIdWaiting` (raised by `_onCashuIdOffer`), and is
     * answered by `cashuIdDecide`; a remembered answer (`cashuIdChoices`) runs
     * by itself. */

    /* A one-time request (no screen shows it now: MY ECASH ID has no ANY WALLET
     * button): a standard NUT-18 request any Cashu wallet pays, `opts.unit` 'sat' or
     * 'usd', no amount, this phone's mints that honour a lock (the default first), locked to a fresh key of the seed's
     * lock pool, delivered over Nostr to the ID's delivery key. Resolves { text (creqA…), id, pub, unit, mints, target };
     * rejects with the sentence to show. Each call takes a new key. */
    cashuIdAnyRequest: function (opts) { return cidAnyRequest(opts || {}); },

    /* PAID TO YOUR ID KEY answered: `take` true (TAKE IT ANYWAY) has the ID key sign for that delivery alone and takes
     * it; false (LEAVE IT) drops it; null (the card shut with neither) asks again at a later listen. Resolves { state, why };
     * never rejects. `_onCashuIdUnblinded(view)` raises the card: { key, name, mint, host, unit, amount, at, refund }. */
    cashuIdUnblinded: function (key, take) {
      if (take == null) return cidBareRelease(String(key || ''));
      return cidBareDecide(String(key || ''), !!take);
    },

    /* One of this phone's IDs: { text, id, nostr, sig, index }, from the seed's keys; ID 0 when no index is named. */
    cashuIdMine: function (index) { return cidMine(index); },

    /* A visit to MY ECASH ID (home's round button, the menu's row): the last ID again while nothing has been paid to it,
     * else the next fresh ID, its index written down before it is shown (`cidVisit`). Resolves { text, id, nostr, sig,
     * index, fresh, again, name }; `again` true for the unpaid one shown again, `fresh` false when storage would not take
     * the new index and the last one written is shown again. Rejects with the sentence to show when there is none.
     * Nothing else moves the counter: not a redraw, not a return from SHARE or from the background, not a listed ID
     * reopened. */
    cashuIdNext: function () {
      var v;
      try { v = cidVisit(); } catch (e) { return Promise.reject(e); }
      return cidMine(v.index).then(function (m) {
        cidNoteKey(v.index, m.id);
        var r = cidRow(cidIdsLoad(), v.index);
        return Object.assign({}, m, { index: v.index, fresh: v.fresh, again: !!v.again, name: String(r.n || '') });
      });
    },

    /* An ID shown again (from MY IDS, or its own HISTORY): { text, id, nostr, sig, index, name }. It counts as shown (hot for a
     * week); no counter moves. */
    cashuIdAt: function (index) {
      var k = cidIndexOf(index);
      if (k >= cidIdsLoad().next) return Promise.reject(new Error('That Ecash ID has not been shown on this phone.'));
      return cidMine(k).then(function (m) {
        cidShownAgain(k, m.id);
        var r = cidRow(cidIdsLoad(), k);
        return Object.assign({}, m, { index: k, name: String(r.n || '') });
      });
    },

    /* NAME THIS ID or RENAME: ID `index` named (at most forty characters). Returns the name kept; throws the sentence to
     * show. An ID with no name is "Ecash ID 7" wherever it is shown, and is listed all the same. */
    cashuIdName: function (index, name) { return cidName(index, name); },

    /* MY IDS: every ID made on this phone, newest first: { index, name, named, created, paid, shown, from }, `name` the
     * keeper's or "Ecash ID 7", `created` when it was made (0 where that is not on file), `from` the contact who proved
     * paying it (`cidListed`). */
    cashuIdList: function () { return cidListed(); },

    /* What each ID received: HISTORY's receive rows by the ID they came to, { index: [entry, …] }, newest first. MY IDS
     * counts them, and an ID's own HISTORY shows the rows `cashuIdRowIndex` gives that index: one rule for both. */
    cashuIdReceived: function () { return cidReceived(); },
    cashuIdRowIndex: function (entry) { return cidRowIx(entry); },

    /* CHECK NOW: every known ID's boxes asked at once, each for its own days. Resolves { ids, got }: how many IDs were
     * asked, and 1 when a relay ended every REQ, 0 when none did. */
    cashuIdCheckNow: function () {
      if (!cidInUse()) return Promise.resolve({ ids: 0, got: 0 });
      var before = cidListenRun || Promise.resolve(0);
      return before.then(function () {}, function () {}).then(function () { return cidListenNow({ all: true }); }).then(function (got) {
        return { ids: cidLastListen.ids, got: Number(got) || 0 };
      });
    },

    /* MY ECASH ID was shown: from now on the phone listens for payments to it
     * (`cidListenNow`), at once and after every connect, and names itself to
     * the contacts it pays. */
    cashuIdShown: function () {
      cidMarkInUse();
      return cidListenNow();
    },

    /* Whether `text` is shaped like an ID string (a bad checksum still is). */
    cashuIdLooks: function (text) { return cidShape(text); },

    /* An ID string read: { id, nostr }, or null. `cashuIdProblem` says why
     * not in a sentence, '' for a good one. Never throws. */
    legacyName: legacyName,
    cashuIdDecode: function (text) { var r = cidRead(text); return r.id ? { id: r.id, nostr: r.nostr } : null; },
    /* (outside audit 2, M1) An ID's fingerprint to show, from an ID string or its ID key: "k3Xq 9aB2 Lm0p", or ''. */
    cashuIdPrint: function (textOrId) { return cidPrintOf(textOrId); },
    /* A name as the contacts keep it (`cidCleanName`): to compare a name typed with the names already there. */
    cashuIdCleanName: function (name) { return cidCleanName(name); },
    cashuIdProblem: function (text) { var r = cidRead(text); return r.id ? '' : String(r.why || 'That is not an Ecash ID.'); },

    /* An ID string before it is kept: { id, nostr, text, own, name } (`name`
     * the contact's where this ID is one already). Rejects with the sentence for
     * one that is not an ID, a version 1 string among them. */
    cashuIdCheck: function (text) {
      var r = cidRead(text);
      if (!r.id) return Promise.reject(new Error(String(r.why || 'That is not an Ecash ID.')));
      // a seed that cannot be read now is not this phone's own ID for the check; adding it asks again (`cashuIdAdd`)
      return cidIsOwn(r.id).then(null, function () { return false; }).then(function (own) {
        var known = cidContactOf(r.id);
        return { id: r.id, nostr: r.nostr, text: cidEncode(r.id, r.nostr, r.sig), own: !!own, name: known ? known.name : '' };
      });
    },

    /* Kept as a contact under `name`: { handle, name, at, cid }. An ID that is a
     * contact already is renamed, not written twice; its address is the one the
     * ID itself signed. This phone's own is refused. */
    cashuIdAdd: function (text, name) {
      var r = cidRead(text);
      if (!r.id) return Promise.reject(new Error(String(r.why || 'That is not an Ecash ID.')));
      return cidMine(0).then(function () { return cidIsOwn(r.id); }).then(function (own) {
        if (own) throw new Error('That is your own Ecash ID.');
        return cidKeep(r, name);
      });
    },

    /* The contacts that are Ecash IDs, newest first. */
    cashuIdContacts: function () { return cidContactsNow(); },

    /* Pay a contact: `who` its ID string or ID key, `amount` in sats or, with
     * `opts.unit` 'usd', in cents; `opts.note` a few words they see. Resolves
     * { hash, token, sent, name, lockUntil, row } (see `cidPay`). */
    cashuIdPay: function (who, amount, opts) { return cidPay(who, amount, opts); },

    /* How long a payment waits for its contact before it comes back, in seconds. */
    cashuIdLockSeconds: function () { return CID_TESTS && Number(FoxyWallet._cashuIdLockS) > 0 ? Number(FoxyWallet._cashuIdLockS) : CID_LOCK_S; },

    /* Listen for payments to this phone's ID (once it is in use), and take what
     * was kept. Resolves 1 when a relay is listening, else 0. `cashuIdHush` stops. */
    cashuIdListen: function () { return cidListenNow(); },
    cashuIdHush: function () {
      cidListenGone();
      return bridgeAsk('cashuIdInboxClose', {}, 5000).then(function () { return true; }, function () { return false; });
    },

    /* One delivery, from the phone: 'taken', 'kept', 'waiting' (at another mint: for its receiver to decide, or too small
     * to bring home yet), 'away' (taken at another mint, its walk home left to `carryResume`), 'there' (kept at another
     * mint, now one this phone uses), 'back' (paid back to its payer), 'seen', 'held' (read before the mint was connected
     * for real, taken once it is) or 'refused'; never rejects. One every check on this phone has passed is said to the app
     * as arriving (`_onCashuIdArriving({ unit, amount, name, mint })`) before the mint swaps it, and as paid once it has. */
    _cashuIdArrived: function (body, index, wrap) {
      // a wrap whose payment this phone has handled already (`cidWraps`, memory only): nothing read again
      if (cidWrapSeen(wrap)) return Promise.resolve('seen');
      // the ID whose key it opened with, as the phone said, written into the text (`cidStamp`): the right ID signs for it later too
      var text = cidStamp(body, index);
      // read before the mint was connected for real: held until it is ('held', `cidHoldEarly`)
      if (cidHoldEarly(text)) return Promise.resolve('held');
      return cidArrived(text).then(function (state) {
        cidWrapDone(wrap, state);
        return state;
      }, function (e) {
        console.warn('[foxy] ecash id: a delivery could not be read:', (e && e.message) || e);
        return 'refused';
      });
    },

    /* The lock went up (10-pin.js `pinLock`): the wraps remembered as taken are forgotten (`cidWraps`). */
    cashuIdForgetSeen: function () { cidWrapsForget(); },
    /* The app's gate (`_cashuIdGate`) has opened: the lock came off, or the wake's wait ended. A listen held back while it
     * was shut goes now, if the route is open (`cidGateOpened`). True when one went. */
    cashuIdGateOpened: function () { return cidGateOpened(); },

    /* This seed's own copy of a payment it made, read back after a restore:
     * 'rebuilt', 'seen', 'collected' or 'refused'; never rejects. */
    _cashuIdCopy: function (body) { return cidCopyArrived(body); },

    /* The ANY WALLET requests (ids, comma-separated) whose REQs every relay asked has answered to their end, or
     * failed, from the bridge (FoxyBridge+CashuID.swift): marked asked today, so the next is due by their schedule
     * (`cidAnyDue`). */
    /* The IDs (indexes, comma-separated) whose REQs the relay listening has all ended, on UTC day `day`, from the bridge
     * as each is heard: asked from the day after at the next listen. */
    _cashuIdHeard: function (day, ids) {
      return cidIdsHeard(String(ids || '').split(',').filter(function (x) { return /^\d{1,10}$/.test(x); }), day);
    },

    /* This seed's copies read after a restore has ended at every relay, or failed there; `cut` of its REQs were cut
     * short, and are read again (`cidCopiesHeard`, REL-CONN-56). */
    _cashuIdCopiesHeard: function (cut) { return cidCopiesHeard(cut); },

    _cashuIdAnyHeard: function (ids) {
      var list = String(ids || '').split(',').filter(function (x) { return /^[0-9a-f]{8}$/.test(x); });
      cidAnyAsked(list, cidDay());
      return list.length;
    },

    /* Payments at mints this phone does not use waiting for their receiver, newest last: { key, name, mint, host, unit,
     * amount, at, drop, back, lands, toUnit, fee, why, small, others, total, choice } (`cidOfferView`), `name` a contact's
     * only where the payer proved it, `back` whether SEND IT BACK can be offered, `lands`/`toUnit`/`fee` the way home as
     * quoted and `why` why BRING IT HOME cannot be done now. HISTORY lists them and the card asks; one not answered goes
     * back to its payer after `drop`. */
    cashuIdWaiting: function () { return cidOfferRows().map(cidOfferView); },

    /* The card's answer for waiting delivery `key`: 'home' (BRING IT HOME), 'keep' (KEEP IT THERE) or 'back' (SEND IT
     * BACK), remembered for its mint with `always`; `how.unquoted`: the card pressed showed no fee, so BRING IT HOME asks it
     * first. Resolves { state, why, view } (`cidDecide`); never rejects. */
    cashuIdDecide: function (key, choice, always, how) {
      return cidDecide(String(key || ''), String(choice || ''), !!always, { unquoted: !!(how && how.unquoted === true) });
    },

    /* The answers remembered by the card's tick, by host: [{ host, choice }]. `cashuIdChoiceClear(host)` forgets one, and
     * with no host every one: the next payment at that mint asks again. */
    cashuIdChoices: function () { return cidChoiceList(); },
    cashuIdChoiceClear: function (host) { cidChoiceClear(host); return cidChoiceList(); },

    /* Money this phone holds at a mint it does not use, brought home to its default mint as one payment (08e-cashu-id.js
     * `cidCarry`): { mint, unit, amount, toUnit?, name?, hash?, before? }. Dollars land as dollars at a default mint that
     * issues them and as sats at one that does not; sats as sats. It goes by the carry-home job, so a crossing that dies
     * after its melt is finished on the next launch, connection or return. Resolves 'taken' once home, 'away' while it
     * is still that mint's, 'refused' for nothing to bring. What an Ecash ID payment's BRING IT HOME does, for any other
     * arrival at another mint to use. */
    bringHome: function (delivery) { return cidCarry(delivery || {}); },

    /* What bringing `amount` (in `unit`) home from `mint` would land, before anything is taken: { lands, toUnit, fee,
     * why } (`cidHomeQuote`; `fee` in `unit`, `lands` 0 with `why` where the fee would take it all). `pieces`: how many
     * pieces it comes in (the swap that takes them in is part of the cost). */
    bringHomeQuote: function (mint, unit, amount, pieces) {
      var from = canonicalMint(String(mint || '')), u = unitOf(unit) || 'sat';
      var home = canonicalMint(String(load(K.mint, '') || mintUrl || ''));
      if (!from || !home || from === home) return Promise.reject(new Error('That money is at this phone’s own mint.'));
      return tillMintLoad(from, false).then(function () {
        return cidHomeQuote(from, home, u, Math.round(Number(amount) || 0), Math.max(1, Math.round(Number(pieces) || 1)), tillKeysAt(from, u));
      });
    },

    /* Send what is due, and look at what is out: { collected, back }. And the
     * copies whose moment has come. */
    cashuIdDeliver: function () { return cidDeliverAll(); },
    cashuIdCopies: function () { return cidCopyAll(); },
    cashuIdWatch: function () { return cidWatchAll(); },

    /* What was sent to contacts, newest last, without the tokens. */
    cashuIdOutbox: function () {
      return cidOutboxRows().map(function (r) {
        return { id: r.id, name: r.name, contact: r.contact, mint: r.mint, unit: r.unit, amount: r.amount, hash: r.hash,
                 at: r.at, lockUntil: r.lockUntil, sentAt: r.sentAt || null, tries: Number(r.tries) || 0, state: r.state,
                 copyAt: Number(r.copyAt) || null, copiedAt: Number(r.copiedAt) || null, restored: !!r.restored };
      });
    },

    /* For the suites only (`CID_TESTS`, read as the wallet loads): the blinding
     * with a fixed throwaway key, a piece's key from a base, the ID string, the
     * nprofile, and the waits (s, ms). A page in the app answers null and reads
     * neither wait. */
    _cashuIdBackTo: function (idHex) { return CID_TESTS ? cidBackTo(idHex) : null; },
    _cashuIdBlind: function (idHex, eHex, refundHex) { return CID_TESTS ? cidBlind(idHex, eHex, refundHex) : null; },
    _cashuIdPieceKey: function (baseHex, j) { return CID_TESTS ? cidPieceKey(baseHex, j) : null; },
    _cashuIdEncode: function (idHex, nostrHex, sigHex) { return CID_TESTS ? cidEncode(idHex, nostrHex, sigHex) : null; },
    _cashuIdNprofile: function (xonlyHex, relays) { return CID_TESTS ? cidNprofile(xonlyHex, relays) : null; },
    _cashuIdDropKey: function (nostrHex, day, j) { return CID_TESTS ? cidDropKey(nostrHex, day, j) : null; },
    _cashuIdAnyKey: function (nostrHex, idHex) { return CID_TESTS ? cidAnyKey(nostrHex, idHex) : null; },
    _cashuIdListenPlan: function (nowMs, all) { return CID_TESTS ? cidListenPlan(nowMs, all) : null; },
    _cashuIdStamp: function (body, index) { return CID_TESTS ? cidStamp(body, index) : null; },
    _cashuIdLockS: 0,
    _cashuIdRetryMs: 0,
    _cashuIdFreshMs: 0,
    _cashuIdBackMs: 0,
    _cashuIdBackFloorMs: 0,
    _cashuIdCopyMs: 0,
    _cashuIdAheadMs: 0,

