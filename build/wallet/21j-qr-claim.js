    /* ---- money sent to a card's printed code (08m-qr-claim.js, 08n-qr-taps.js; Cashu Card 3.3, the printed-QR claim) ----
     *
     * `cardQrWaiting(key)`: what waits for the card here, { verified, pending, late (each { usd, sat }, never added), may, hidden, units,
     * any }. `cardQrLook(key, { kind, mint })`: its boxes looked in now ('first', 'routine' or 'till'), resolving the same; the app is
     * told once (`_onCardQrWaiting`). `cardQrTap(link, { pin, only, unitOk, till })`: one tap with the PIN that does what is due (the
     * viewing key once, a till's notes opened, one claim, up to two converts). `cardQrLoad(link, { pin, only })`: "Tap to load" (the PIN is
     * needed: card 3.3 reads a pickup's rows to the PIN alone). `cardQrOnWay(key)`: whether a deposit may still be on its way (before a give-away). `cardQrAfterSetUp(key,
     * mint)`: the look right after a set-up (decision 7). `cardQrGivenAway(key)`: the viewing key wiped, and what was filed let go.
     * `cardQrForgetCheck(key)`: the 10-minute check of dropped claims, with no card held. `cardQrHas(card)`: a card of 3.3 with the
     * printed code. */
    cardQrWaiting: function (cardKey) { return qrWaiting(String(cardKey || '').toLowerCase()); },
    cardQrLook: function (cardKey, opts) {
      var o = opts || {};
      var key = String(cardKey || '').toLowerCase();
      if (o.mint) qrEdit(key, function (r) { r.mint = String(o.mint); });
      return qrLook(key, o.kind === 'first' || o.kind === 'routine' || o.kind === 'till' ? o.kind : '', { tap: !!o.tap });
    },
    cardQrTap: function (link, opts) {
      var o = opts || {};
      var unbound = cardPinUnbound({ pin: o.pin, only: o.only || undefined });
      if (unbound) return Promise.reject(unbound);
      if (!o.pin) return Promise.reject(cardError('pin-needed', 'Card needs PIN entered.'));
      var room = cardRoom();
      return room ? Promise.reject(room) : qrTap(this, link, o);
    },
    /* (card 3.3 candidate 13 reads a pickup's rows to the PIN alone, CLAIM_READ's HIGH-4: there is no tap with no PIN that puts them on.
     * With the PIN, "Tap to load"; with none, refused here before any card is asked, review C4.3) */
    cardQrLoad: function (link, opts) {
      var o = opts || {};
      if (!o.pin) return Promise.reject(cardError('pin-needed', 'Card needs PIN entered.'));
      return this.cardQrLoadFast(link, o);
    },
    /* Whether a card as read waits for change it is owed that only a tap with its PIN puts on (card 3.3, the keeper 2026-12-03): the till
     * lights PICKUP MONEY for it. From the read the tap already made; nothing more is asked of the card. */
    cardChangeWaits: function (card) { return !!(card && card.info && card.info.changeOwed && cardFast33(card)); },
    /* The till's pickup (the keeper, 2026-12-03), after PICKUP MONEY and the PIN, each tap with that PIN on that card:
     *   `cardQrSearch(link, { pin, only })` "Tap to search": the printed code's keys and the pickup's counts, and the card goes; then
     *     `cardQrLook(key, { kind: 'till' })` with no card held, whose `notes` is the count of payments that may wait (no amount);
     *   `cardQrAdd(link, { pin, only, unitOk, oneTap })` "Tap to add": the notes opened, checked offline, the claim signed; the card goes, and
     *     the swap goes on the circuit kept warm (`cardQrWarm`); with `oneTap` the swap goes in the same hold, and where the mint answers within
     *     2 s the pieces go on in it too (`loadedNow`, `left`; the keeper 2026-12-03);
     *   `cardQrLoadFast(link, { pin, only })` "Tap to load": the pieces put on by the fast load; `added` by unit.
     * Each resolves with `held`, the ms the card was held for. */
    cardQrSearch: function (link, opts) {
      var o = opts || {};
      var unbound = cardPinUnbound({ pin: o.pin, only: o.only || undefined });
      if (unbound) return Promise.reject(unbound);
      if (!o.pin) return Promise.reject(cardError('pin-needed', 'Card needs PIN entered.'));
      var t0 = Date.now();
      return qrTap(this, link, Object.assign({}, o, { search: true, till: true })).then(function (r) { r.held = Date.now() - t0; return r; });
    },
    cardQrAdd: function (link, opts) {
      var o = opts || {};
      var unbound = cardPinUnbound({ pin: o.pin, only: o.only || undefined });
      if (unbound) return Promise.reject(unbound);
      if (!o.pin) return Promise.reject(cardError('pin-needed', 'Card needs PIN entered.'));
      var t0 = Date.now();
      // (`oneTap`, PICKUP MONEY: the swap in this hold and the load where the mint answers in time, `qrOneTap`)
      return qrTap(this, link, Object.assign({}, o, { add: true, till: true, oneTap: !!o.oneTap, t0: t0 })).then(function (r) { r.held = Date.now() - t0; return r; });
    },
    cardQrLoadFast: function (link, opts) {
      var o = opts || {};
      var unbound = cardPinUnbound({ pin: o.pin, only: o.only || undefined });
      if (unbound) return Promise.reject(unbound);
      if (!o.pin) return Promise.reject(cardError('pin-needed', 'Card needs PIN entered.'));
      var t0 = Date.now();
      return qrLoadFastTap(this, link, o).then(function (r) { r.held = Date.now() - t0; return r; });
    },
    /* The circuit to the card's mint kept warm from "Tap to search" finding money to "Tap to add"'s swap (03-seed-counters-logs.js
     * `warmRoad`, as a card's screen opens one), and let go when the screen is left (`cardQrLetGo`). Resolves whether one is ready. */
    cardQrWarm: function (key) {
      var m = String(qrRow(String(key || '')).mint || '');
      if (!m) return Promise.resolve(false);
      return warmRoad(m, { hold: true }).then(null, function () { return false; });
    },
    cardQrLetGo: function (key) {
      var m = String(qrRow(String(key || '')).mint || '');
      if (!m) return false;
      var at = canonicalMint(m);
      // (a road kept at another mint than the one this phone is on: the spare at the connected mint is everyone's, and stays)
      if (farRoads[at]) { delete farRoads[at]; return true; }
      return false;
    },
    cardQrOnWay: function (cardKey) { return qrOnWay(String(cardKey || '').toLowerCase()); },
    cardQrAfterSetUp: function (cardKey, mint) { return qrAfterSetUp(String(cardKey || '').toLowerCase(), mint ? String(mint) : ''); },
    cardQrGivenAway: function (cardKey) { return qrGivenAway(String(cardKey || '').toLowerCase()); },
    cardQrForgetCheck: function (cardKey) { return qrForgetCheck(String(cardKey || '').toLowerCase()); },
    cardQrHas: function (card) { return !!(card && qrCardHas(card.info)); },
    /* The set-up + sign tap (the keeper, 2026-12-03): `cardSetUp(link, opts)` and, in the same hold, `qrSetUpSign` with the PIN the card
     * was just given. Resolves the set-up's card with `qrSign` { signed, claimed, loadsFound, needSign, held }. A card gone after its
     * set-up keeps the set-up: the sign is asked for after. Never waits on the mint: the swap goes once the card is let go. */
    cardSetUpSign: function (link, opts) {
      var self = this;
      var o = opts || {};
      var t0 = Date.now();
      return FoxyWallet.cardSetUp(link, o).then(function (card) {
        return qrSetUpSign(self, link, card, o.pin, t0).then(function (s) { card.qrSign = s; return card; },
          function () { card.qrSign = { signed: false, needSign: true }; return card; });
      });
    },
    /* The same for a card set up for its holder (`cardSetUpFor`): a till's simple card set-up from its request, and SEND's (the keeper,
     * 2026-12-03). The PIN the holder just gave opens and signs in the same hold; the swap goes once the card is let go. */
    cardSetUpForSign: function (link, opts) {
      var self = this;
      var o = opts || {};
      var t0 = Date.now();
      return FoxyWallet.cardSetUpFor(link, o).then(function (card) {
        return qrSetUpSign(self, link, card, o.pin, t0).then(function (s) { card.qrSign = s; return card; },
          function () { card.qrSign = { signed: false, needSign: true }; return card; });
      });
    },
    /* Pieces this till made for a card that its holder left before "Tap to load" (the keeper, 2026-12-03): GET CHANGE's rows named
     * (`ids`) marked as left, and with a pickup's posted to the card's mailbox as they are after two minutes, or at once with `o.now` (the
     * screen left). Resolves how many rows went (two relays took each of their notes). */
    cardQrLeftovers: function (cardKey, ids, o) { return qrLeftSoon(String(cardKey || '').toLowerCase(), Array.isArray(ids) ? ids : [], !!(o && o.now)); },
    // every check, swap, mint and restore a tap of the printed code left to run once the card was let go, settled (PICKUP MONEY waits on it)
    cardQrSettle: function () { var p = qrPendingWork.splice(0); return Promise.all(p.map(function (x) { return Promise.resolve(x).then(null, function () { return null; }); })).then(function () { return p.length; }); },
    /* what a claim of this phone's swapped and not yet on the card owes it (FINISH puts it on), and whether a pickup is not settled yet.
     * (and the till's pickups made here for the card, not yet on it: "Tap to load" with the PIN puts them on, `qrTillRows`.) Cents and
     * sats added up: whether anything is owed, never a figure to show; `cardQrOwedBy` is that (outside review of Build 32, M5). */
    cardQrOwed: function (cardKey) { var o = qrOwedBy(String(cardKey || '').toLowerCase()); return o.sat + o.usd; },
    // the same in each unit: { sat, usd }
    cardQrOwedBy: function (cardKey) { return qrOwedBy(String(cardKey || '').toLowerCase()); },
    cardQrBusy: function (cardKey) { return qrRow(String(cardKey || '').toLowerCase()).claims.some(function (c) { return c.state !== 'done' && c.state !== 'forgotten'; }); },
    /* ---- paying a card's printed code from this phone (08o-qr-pay.js) ----
     *
     * `qrPayRead(text)`: { mint, W, V } of a card's printed code, or null. `qrPayQuote(text, amount, unit)`: what it would take here.
     * `qrPay(text, amount, { unit })`: the deposit, made and posted. `qrPayRows()`: the receipts. `qrPayCatchUp()`: rows a kill left,
     * notes not yet held, and the money not picked up by its date taken back. */
    qrPayRead: function (text) { return qrpRead(text); },
    qrPayQuote: function (text, amount, unit) { return qrpQuote(text, amount, unit); },
    qrPay: function (text, amount, opts) { return qrpPay(text, amount, opts); },
    qrPayRows: function () { return qrpRows().map(function (r) { return { id: r.id, state: r.state, mint: r.mint, unit: r.unit, amount: r.amount, total: r.total, L: r.L, hash: r.hash, posted: Number(r.posted) || 0 }; }); },
    // (a look already running may have read the mint before the card claimed: this one waits for it and looks again)
    qrPayCatchUp: function () {
      qrpMakingFinish();
      return qrLeftAll().then(null, function () { return 0; }).then(function () { return qrpPostAll(); }).then(function () { return qrpWatching; }).then(null, function () { return null; }).then(function () { return qrpWatchAll(); })
        .then(function (r) { return qrpWatchAway().then(function () { return r; }, function () { return r; }); });
    },
    // the card's mint asked before any money moves or crosses: { mint, host, used }, or the refusal (`qrpMintCheck`)
    // (with `amount`, at another mint: `need`, what must land there, by that mint's fee, H6)
    qrPayMintCheck: function (text, unit, amount) { return qrpMintCheck(text, unit, amount); },
    // (tests: the payer's arithmetic, `QRP_TESTS` only)
    _qrPay: function () {
      if (!QRP_TESTS) return null;
      return { keys: qrpKeys, seal: qrpSeal, plainP: qrpPlainP, total: qrpTotal, satCap: qrpSatCap, read: qrpRead, rows: qrpRows,
               watch: qrpWatchAll, post: qrpPostAll, leftPlain: qrLeftPlain, finish: qrpMakingFinish, LOf: qrpLOf, parts: qrpParts, mintNow: qrpMintNowMs };
    },
    // (tests: the pure parts, `QR_TESTS` only)
    _qr: function () {
      if (!QR_TESTS) return null;
      return { fromS: qrFromS, sOf: qrSOf, nonceJ: qrNonceJ, rhoJ: function (s, j) { return qr64(qrRhoJ(s, j)); }, depSecret: qrDepSecret, Y: qrY,
               boxOf: qrBoxOf, dleqOk: qrDleqOk, nip44Open: qrNip44Open, nip44Len: qrNip44Len, eventId: qrEventId, zeroBits: qrZeroBits, workBits: qrWorkBits, workCommit: qrWorkCommit, eventSigOk: qrEventSigOk,
               outerOpen: qrOuterOpen, innerOpen: qrInnerOpen, noteOf: qrNoteOf, piecesOf: qrPiecesOf, classOf: qrClassOf, split: qrSplit,
               fee: qrFee, claimMessage: qrClaimMessage, hin: qrHin, cid: qrCid, convertMessage: function (q, o) { return qrHex(qrConvertMessage(q, o)); },
               sigOk: function (sig, msgHex, key) { return qrSigOk(sig, qrBytes(msgHex), key); }, keysOf: qrKeysOf, fragment: qrFragment,
               lOk: qrLOk, aeadOpen: function (k, n, aad, c) { var o = qrAeadOpen(qrBytes(k), qrBytes(n), qrBytes(aad), qrBytes(c)); return o ? qrHex(o) : null; },
               text: function (s) { return qrHex(qrText(s)); }, row: qrRow, edit: qrEdit, days: qrDays, plan: qrPlan, maySend: qrMaySend,
               swap: qrSwap, restore: qrRestore, boot: QR_BOOT, outputCap: qrOutputCap, inputsMost: qrInputsMost,
               claimSettle: qrClaimSettle, heldKept: qrHeldKept, convertDue: qrConvertDue, tillRetry: qrTillRetry,
               // the bytes of sealed bodies held in memory, as counted, and as held (outside review of Build 31, H10)
               memBytes: function () { return qrOuterBytes; },
               memHeld: function () { var n = 0; Object.keys(qrOuterMem).forEach(function (k) { Object.keys(qrOuterMem[k]).forEach(function (E) { qrOuterMem[k][E].forEach(function (x) { n += String(x.c).length + 200; }); }); }); return n; },
               // every swap, mint and restore this page started after a tap, settled
               settle: function () { var p = qrPendingWork.splice(0); return Promise.all(p).then(function () { return p.length; }); } };
    },
