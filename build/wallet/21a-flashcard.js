
    /* ---- a card that holds ecash (08a-flashcard.js) --------------------- */

    /* The pure parts, for the screens and the tests. */
    cardSecret: function (nonce, cardKey, date, refundKey, format) { return cardSecret(nonce, cardKey, date, refundKey, format); },
    /* (2.3, keys per load: a card's keys for a date from its secret c, `cardKeysFrom`, { key, refund } and t as hex; the keys this phone
     * knows for a card and a date, or null, `cardKeysOf`; and the date its next load would be locked to, `cardDateFor`) */
    cardKeysFrom: function (cardKey, cHex, refundKey, date) { var k = cardKeysFrom(cardKey, cHex, refundKey, date); return { key: k.key, refund: k.refund, t: ('0'.repeat(64) + k.t.toString(16)).slice(-64) }; },
    cardKeysOf: function (cardKey, date, refundKey) { var k = cardKeysOf(cardKey, date, refundKey); return k ? { key: k.key, refund: k.refund } : null; },
    // (and the keys a new load of that date would be locked to, or null where nothing would be made, `cardKeysToLock`)
    cardKeysToLock: function (cardKey, date, refundKey) { var k = cardKeysToLock(cardKey, date, refundKey); return k ? { key: k.key, refund: k.refund } : null; },
    cardDateFor: function (card) { return cardDateFor(card); },
    cardParse: { info: cardInfoOf, record: cardRecordOf, slot: cardSlotOf, page: cardPageOf, short: cardShortOf, seal: cardSeal, pinBlock: cardPinBlock,
                 // a test build's line of a sheet's commands, from the page's sum and the phone's list (`cardTimesLine`)
                 times: cardTimesLine,
                 // a slot as a proof under the keys given (the pure form: the secret as `cardSecret` writes it)
                 proof: function (slot, cardKey, refundKey, id, format) { return { id: id || slot.keyset, amount: slot.amount, C: slot.C, secret: cardSecret(slot.nonce, cardKey, slot.date, refundKey, format) }; },
                 piece: cardPieceBytes, shortId: cardShortId, day: cardDayOf,
                 noPin: cardNoPinOf, tap: cardTapOf, log: cardLogOf, receipts: cardReceiptsOf, header: headerParse,
                 // (1.23: GET_CARD P1 = 2, the table of keysets; GET_BALANCE P1 = 1, each unit's pieces and sum)
                 table: cardTableOf, balances: cardBalancesOf,
                 // a figure of a payment as the card's limits count it, in its own unit, and back (the other unit turned at the rate)
                 ceil: cardCeil, ceilBack: cardCeilBack,
                 // the software a card says at SELECT ('known', 'old', '' for no card: 2.3 and later of major 02, any 3.x)
                 software: cardSoftwareKnown },
    /* The clock of a card of software 1.15 and on is the newest Bitcoin block header it has been shown, and this phone keeps
     * the newest it can get, from two block explorers over Tor (08b-block-headers.js). A tap uses what is kept and never
     * waits for the fetch. `headerKept` is { hex, time, hash, bits, at } or null; `headerRefresh` fetches if what is kept is
     * older than ten minutes and there is a route (`opts.force`: regardless), and resolves { kept, fetched, why };
     * `headerShort` is a block hash as a line of text says it. `_headersOff` is for the suites: the fetches that happen on
     * their own (Tor up, the app back, a card tapped) are not made. */
    headerKept: function () { return headerKept(); },
    headerHeightOf: function (hash) { return headerHeightOf(hash); },
    headerRefresh: function (opts) { return headerRefresh(opts); },
    /* The same, asked by a screen for a tap soon to come (a DEPOSIT's invoice up, its money in): fetched where what is kept is older
     * than ten minutes, never waited on by the tap; off where the suites turn the fetches that happen on their own off. */
    /* Whether a card's sheet is up, and work to do once none is (08a-flashcard.js, `cardAfter`): at once where none is. */
    cardSheetUp: function () { return cardSheetUp(); },
    cardAfter: function (fn) { cardAfter(fn); },
    headerWarm: function () {
      if (FoxyWallet._headersOff) return Promise.resolve({ kept: headerKept(), fetched: false, why: 'off' });
      return headerRefresh();
    },
    headerShort: function (hash) { return headerShort(hash); },
    _headersOff: false,
    // how long after Tor comes up, or the app comes back, the header is asked for, in ms (the suites set it short)
    _headerAfterMs: 4000,
    // how long one explorer may take, all its requests together, before it is given up on, in ms (the suites set it short)
    _headerAskMs: 8000,
    /* the least work a block header must show, as `bits`, where a suite mines its headers cheaply (08b-block-headers.js `headerFloor`):
     * read only on a page made for the suites; 0 is the card's own floor */
    _headerFloorBits: 0,
    // a test's wait before the block header's exits are asked (08b-block-headers.js `headerFetch`); null: HEADER_EXIT_AFTER_MS
    _headerExitAfterMs: null,
    cardPick: function (w, have, want, cap, card, tapCap) { return cardPick(w, have, want, cap, card, tapCap); },
    // a token's pieces as the card would hold them, or the refusal (`misfit`): for the suites, which hold it to the card's unit
    _cardPiecesOf: function (token, card) { return cardPiecesOf(token, card); },
    cardReach: function (amounts) { return cardReach(amounts); },
    /* What a payment waits, in signatures of the card's work, by the rule of the card's software: 1.13 and on (`leaves`, the
     * pieces less the change the card makes; `made`, the pieces of it; `second`, a payment signed in this time in the field
     * already; `costed`, a card of 1.14 or later, whose change counts for what it cost, two signatures for every three pieces,
     * where 1.13 took one off for each: `info.costed`), 1.12, and before it (the pieces whole). */
    /* The verdict on a card's certificate (`cardCertVerdict`), for the suites; the switch it runs behind (`CARD_CERT_CHECK`). */
    cardCertVerdict: function (containerHex, cardKey, applet, issuers) { return cardCertVerdict(containerHex, cardKey, applet, issuers); },
    cardCertOn: function () { return CARD_CERT_CHECK; },
    cardWaitSigns: function (limit, leaves, made, second, costed, over, more, floor, shape) { return cardWaitSigns(limit, leaves, made, second, costed, over, more, floor, shape); },
    cardExactPick: function (w, have, want, cap) { return cardExactPick(w, have, want, cap); },
    /* The pieces a card that signs once for a payment is paid with (`least`: one that waits, which a till takes for every card of its kind). */
    cardPickAll: function (w, have, want, cap, card, tapCap, exactOnly, least) { return cardPickAll(w, have, want, cap, card, tapCap, exactOnly, least); },
    // the most pieces an exact set may be and still be taken over any set with change
    cardExactMost: function () { return CARD_EXACT_MOST; },
    /* What goes onto a card is cut like a cash drawer, to fill the gaps in what it holds (08a-flashcard.js). */
    cardLadder: function (sats, most, biggest, have, plain) { return cardLadder(sats, most, biggest, have, plain); },
    // (`depth`: four for a card of 1.23 that holds both units, eight where not given)
    cardDeepLadder: function (sats, most, biggest, have, depth, sets, exact) { return cardDeepLadder(sats, most, biggest, have, depth, sets, exact); },
    /* The five seconds a tap (08a-flashcard.js, "five seconds a tap"): how many pieces a load and a payment's change write at
     * most, the first load's depth, and the time a tap of `pieces` holds the card for by that budget. */
    cardTapBudget: function (info) {
      return { tapMs: CARD_TAP_MS, changeTapMs: CARD_CHANGE_TAP_MS, pieceMs: CARD_PIECE_MS, provedPieceMs: cardProvedMs(), loadOwnMs: cardLoadOwnMs(), payOwnMs: CARD_PAY_OWN_MS,
               load: cardTapLoad(), firstLoad: CARD_FIRST_LOAD_PIECES, change: CARD_TAP_CHANGE, firstDepth: CARD_FIRST_DEPTH, deep: CARD_DEEP, deepTop: CARD_DEEP_TOP,
               // (2.3: a load in a tap that also teaches the card its mint's keys, `cardTeachKeys`)
               teachMs: CARD_TEACH_MS, loadTeaching: cardTapLoadTeaching(),
               // (the held taps: the askings the card wants and how long one takes)
               holdAskMs: cardHoldAskingMs(info), holdAskings: Object.assign({}, (info && info.holds) || CARD_HOLD_ASKINGS),
               // (what the bar of a long tap is paced by, measured on a phone: 08a-flashcard.js CARD_BAR_*)
               bar: { pieceMs: CARD_BAR_PIECE_MS, teachMs: CARD_BAR_TEACH_MS, readMs: CARD_BAR_READ_MS, afterMs: CARD_BAR_AFTER_MS, setupMs: CARD_BAR_SETUP_MS } };
    },
    cardTapEstimate: function (kind, pieces) { return cardTapEstimate(kind, pieces); },
    // a load's milliseconds a piece for this card (`cardProvedMs`: its own measured time where this phone has one, else 230) and the pieces a load's tap of it holds
    cardPieceMs: function (card) { return cardProvedMs(card); },
    cardLoadCap: function (card) { return cardTapCap(card, 'load'); },
    // and a top-up's one long tap (the keeper's rule of 2026-11-27, `cardTapTopUp`): up to the first load's 45, less any teaching's time
    cardTopUpCap: function (card) { return cardTapTopUp(card); },
    /* The small pieces a top-up stocks first (08a-flashcard.js, "the small pieces kept stocked"): the stock each small size is brought to,
     * the largest small size of a unit, and a deep card's load cut with them (`unit` 'usd' or 'sat'; `exact`: a first load, not stocked). */
    cardSmallStock: function () { return CARD_SMALL_STOCK; },
    cardSmallTop: function (unit) { return cardSmallTop(null, unit === 'usd' ? 'usd' : 'sat'); },
    /* (`sets`: a top-up that fills the whole sets back first, `cardSetFill`, as a card's own top-up at a mint that charges nothing is cut;
     * `sizes`: the mint's sizes, null for every power of two) */
    cardStockCut: function (unit, sats, most, biggest, have, depth, exact, sets, sizes) {
      var u = unit === 'usd' ? 'usd' : 'sat';
      var plan = sets ? cardSetPlanOf(u, cardWorthAfter(have, sats), biggest, sizes || null) : null;
      return cardStockCut(cardSmallTop(null, u), sats, most, biggest, have, depth || CARD_DEEP, exact, plan);
    },
    /* A card's first load in whole sets (08a-flashcard.js, "a first load in whole sets"): the cut (`sizes`: the keyset's amounts, null for
     * every power of two), the pieces that fill the sets back on a top-up or change, and the plan's numbers. */
    cardFirstSets: function (unit, sats, most, biggest, sizes) { return cardFirstSets(unit, sats, most, biggest, sizes || null); },
    cardSetFill: function (unit, sats, most, biggest, have, depth, sizes) { return cardSetFill(cardSetPlanOf(unit, cardWorthAfter(have, sats), biggest, sizes || null), sats, most, biggest, have, depth || CARD_DEEP); },
    // the plan a top-up's or change's sets are filled back by, for `card` at the mint of `w` holding `worth` after it (null: none)
    cardFillPlan: function (w, card, worth) { return cardFillPlan(w, card, worth); },
    // the whole sets a payment keeps (`cardKeepPlan`): the card's rule on what its pieces come to
    cardKeepPlan: function (w, card, pieces) { return cardKeepPlan(w, card, cardDateGroups(pieces || [])); },
    cardSetPlan: function () { return { top: Object.assign({}, CARD_SET_TOP), sets: Object.assign({}, CARD_FIRST_SETS), usdFrom: CARD_FIRST_SETS_USD_FROM, usdLow: CARD_FIRST_SETS_USD_LOW }; },
    // the change a deep card's payment brings back, cut as `cardChangeCut` cuts it (`unit`: the card's, for its whole sets)
    cardChangeFor: function (sats, room, top, held, depth, unit, sizes) {
      return cardChangeFor(sats, room, top, held, true, depth || CARD_DEEP, true, unit ? cardSetPlanOf(unit, cardWorthAfter(held, sats), top, sizes || null) : null);
    },
    // how many pieces are held as proved at earlier taps, and the forgetting of them (for the suites)
    // (how many pieces of a payment's change the card is asked to make, by its places and its free openings: tests/flashcard-change-eight.js)
    _cardChangeRoom: function (card) { return cardChangeRoom(wallet, card, []); },
    // (the most change pieces a payment with no route may leave: eight with no change open, four else, `cardOfflineMost`)
    _cardOfflineMost: function (card) { return cardOfflineMost(card); },
    // (a payment's change made here, cut for `card` as `cardChangeCut` cuts it: tests/flashcard-topup-fill.js holds it to the change tap's pieces)
    _cardChangeCut: function (card, sats, most) { return cardChangeCut(wallet, sats, card, [], most); },
    // (a card 3.3's change with the PIN: the most pieces it is shaped to, `cardShapedMost`; tests/card-ext-b32.js)
    _cardShapedMost: function (card, signedN) { return cardShapedMost(card, signedN); },
    /* (for the suites alone, `window.__foxyTestHooks` set when called: the card read, then its PIN given for each purpose of `purposes` in
     * turn in that one selection (`cardVerify`); resolves what the tap's talk says after each, [{ shown, paid }]; tests/card-ext-b32.js) */
    _cardPinPurposes: function (link, pin, purposes) {
      if (!(typeof window !== 'undefined' && window.__foxyTestHooks === true)) return Promise.reject(new Error('_cardPinPurposes: no __foxyTestHooks'));
      var t = cardTalk(link), out = [];
      return cardLook(link, { short: true, anyCard: true }).then(function (card) {
        var walk = Promise.resolve();
        (purposes || []).forEach(function (p) {
          walk = walk.then(function () { return cardVerify(t, card, cardPinHex(pin), p); }).then(function () { out.push({ shown: !!t.pinShown, paid: !!t.pinPaid }); });
        });
        return walk.then(function () { return out; });
      });
    },
    _cardProvedCount: function () { return cardProvedOrder.length; },
    _cardProvedReset: function () { cardProvedSet = {}; cardProvedOrder = []; },
    // what a piece held as proved is held by (for the suites)
    _cardProvedKey: function (p) { return cardProvedKey(p); },
    /* How many keysets a write with the PIN onto `card` (as read) would teach it, and the most pieces such a tap writes, a load ('load') or
     * change ('change'), with that teaching's time kept (08a-flashcard.js `cardTeachCount`, `cardTapCap`). */
    cardTeachCount: function (card, clearing) { return cardTeachCount(card, !!clearing); },
    /* For the suites only (a page in the app never has them, `CID_TESTS`): whether a card would be asked for change of its own at this
     * phone's mint now (`cardMintProves`), and a mint's pile written again as it stands, with no wallet named, as a pile's own writes are. */
    _cardChangeProves: function () { return CID_TESTS ? cardMintProves(wallet) : null; },
    _pileWrite: function (url, unit) { if (CID_TESTS) setProofs(proofs(url, unit || 'sat'), url, null, unit || 'sat'); },
    cardTapCap: function (card, kind) { return cardTapCap(card, kind); },
    // for the suites: a first load cut this many deep instead of one binary set (0: as decided, CARD_FIRST_DEPTH)
    _cardFirstDepth: 0,
    // for the suites: no five-second cap on the pieces of one tap (a drawer written in one go, as before 2026-11-06)
    _cardTapUncapped: false,
    // { loadOwn, provedPiece }: a load's tap costed another way (08a-flashcard.js, `cardLoadOwnMs`); for the suites only
    _tapCosts: null,
    /* What a card holds, as the amounts of its pieces, for cutting more for it. */
    cardHeld: function (card, except) { return cardHeldAmounts(card, except); },
    // (`unit`: the card's; a dollar card's largest piece is the dollar keyset's, in cents)
    cardMaxPiece: function (unit) { try { return (unitOf(unit) || 'sat') === 'sat' ? cardMaxPiece(need()) : cardMaxPiece(cardWalletNow(unit)); } catch (e) { return 0; } },
    /* A till with no route: whether a card may pay it at all (the card's own switch), whether this phone has a route,
     * and the question once put to the person first (no screen asks it now). */
    cardOffline: function (on) { return cardOffline(on); },
    /* And whether such a till lets the card make its own change (08a-flashcard.js `cardOfflineChangeBar`): the switch, and why it would not
     * for the mint this phone is at now ('' where it would: 'off', 'card', 'no-proof', 'no-restore', 'stale'). */
    cardOfflineChange: function (on) { return cardOfflineChangeOn(on); },
    // (and the tail of such change, made here once online and owed to the card: 08a2-offline-tail.js; off, refused as before)
    cardOfflineTail: function (on) { return cardOfflineTailOn(on); },
    cardOfflineChangeWhy: function () { try { return cardOfflineChangeBar(needLocal(), { info: { ownChange: true, shaped: true } }); } catch (e) { return 'no-mint'; } },
    cardOnline: function () { return routeOpen(); },
    // how long after a piece's date its card's owner can take it back, in seconds (`cardTakeBackAfter`: a day, scaled in a test build's hold)
    cardTakeBackAfterSecs: function () { return cardTakeBackAfter(); },
    cardOfflineAsk: function (sats) { return cardOfflineAsk(sats); },
    /* The card payments this phone took with no route and the mint has not swapped yet: [{ id, unit, amount, sats, date, state, at }]
     * (`amount` in `unit`, and `sats` the same for a bitcoin card's and 0 for a dollar card's),
     * `id` the unclaimed row's ('card-…', its entry is 'req-' and that), `date` the pieces' date in seconds (0 for none: the
     * card's owner can never take them back), `state` kept or posting. `cardKept(id)` is one record whole, as a copy, in any
     * state (kept, posting, settled, spent, retired, unwound), or null. */
    cardKeptWaiting: function () { return cardKeptWaiting(); },
    cardKept: function (id) { return cardKept(id); },
    // how near its date a card's money is renewed when its owner reads it online, in seconds (twenty days)
    cardRefreshLeft: function () { return CARD_REFRESH_LEFT; },

    /* Whether a card (as `cardLook` gave it) will ask for its PIN to sign for a payment that takes `net` sats off it (software
     * 1.16 and on): false for a card with no PIN and for one whose no-PIN allowance (`card.noPin`) has `net` left; true for
     * any other card with a PIN, and for every card before 1.16. The card's own answer at its signature (`pin-needed`) is
     * the truth: this is what the read says. A till knows `net` to be at least the price and the mint's fee. */
    cardNeedsPin: function (card, net) { return cardNeedsPin(card, net); },

    /* A card PIN the page keeps, held (08a-flashcard.js `cardPinHold`): made as the pad answers, read only through `cardPinRead`, which
     * gives '' once `cardPinsForget` (the app's lock and its put-away, the page's `fcPinsForget`) came after it was typed. */
    cardPinHold: function (pin) { return cardPinHold(pin); },
    cardPinRead: function (h) { return cardPinRead(h); },
    cardPinIsHeld: function (h) { return cardPinIsHeld(h); },
    cardPinsForget: function () { return cardPinsForget(); },
    cardPinGen: function () { return cardPinGenNow; },

    /* A card of software 1.23 (dollars and sats at its one mint): what it holds in each, as `cardLook` sorted its pieces, sats first:
     * [{ unit, balance, pieces }], one entry for each unit it holds or may (a card of format 5 lists both, a card of one unit its record's);
     * null for a card before 1.23. `cardBoth`: whether it holds both, or may (format 5). `cardInUnit`: the card as one of its units, its
     * pieces and balance that unit's, for the sums the screens ask (`cardLoadFits`, `cardNeedsPin`). */
    /* (A card its owner set up on this phone to hold both (`cardHoldOf` 'both') lists both from the moment it is set up, each at
     * nothing where it holds none: the choice made at set-up is what the screen shows, not only what the card holds yet. A card
     * set up here for one currency lists that one; a card read as a guest, or set up on another phone, lists what it holds or
     * may (format 5). A card before 1.23 has no `units` and is null here whatever its row says: one pill, as ever.) */
    /* Whether sats for `card` would be refused before anything is made (`cardSatsBlocked`): the error, or null. Asks nothing. */
    cardSatsBlocked: function (card, unit) { return cardSatsBlocked(card, unit); },
    cardUnits: function (card) {
      if (!card || !card.units) return null;
      var ru = card.record && card.record.unit === 'usd' ? 'usd' : 'sat';
      var both = cardBoth(card) || cardHoldOf(card) === 'both';
      return ['sat', 'usd'].filter(function (u) { return both || u === ru || card.units[u].balance > 0; })
        .map(function (u) { return { unit: u, balance: card.units[u].balance, pieces: card.units[u].pieces.length }; });
    },
    cardBoth: function (card) { return cardBoth(card); },
    // whether a taking-off by this phone lifts the card's limits: 'yes', 'no' or 'unknown' (08a-flashcard.js, `cardLiftWanted`)
    cardLiftWanted: function (card) { return cardLiftWanted(card); },
    /* What this phone promised a card of 1.23 to hold when it set it up (`cardHoldOf`): 'usd' or 'sat' (offer only that one when adding
     * to it), 'both' (ask which), or '' (no promise: ask, as for both). */
    cardHold: function (card) { return cardHoldOf(card); },
    cardInUnit: function (card, unit) { return cardInUnit(card, unit); },
    /* The rate a card of 1.23 would be given at `price` (dollars a bitcoin): floor(100,000,000 / price) sats a dollar, 0 for none. */
    cardRateOf: function (price) { return cardRateOf(price); },

    /* What a card says with no PIN (`cardLook`), after telling it the time.
     * `opts.mine`: also whether this phone is its owner (`card.mine`), for a
     * holder's own screen. Rejects with `card` on the error naming why:
     * not-a-card, wrong-signer, gone.
     *
     * `opts.change`, with `mine` and a card of software 1.12 or later whose owner
     * this phone is: the change the card has made for itself and nobody has handed
     * back is looked into as well (`cardOwnerChange`). Its openings are read; what
     * this phone owes already is the till's to write; what it does not is fetched
     * from the mint (NUT-09) and, in this tap, put on the card with the owner's
     * grant. `card.owes` says where it stands: { sats, count, parts: [{ state, sats,
     * count }], wrote, later }, and the card is read again if anything went on.
     * `opts.on` is told 'mint' while the mint is asked and 'writing' as the pieces
     * go on; `opts.progress` of what the card is held for ({ step: 'fetching' }) and of
     * each piece written. A tap that cannot wait for the mint goes on (`_cardFetchWait`),
     * and `owes.later` is a promise of the same once it has answered. */
    cardLook: function (link, opts) {
      return cardLook(link, opts).then(function (card) {
        /* (what this phone holds in doubt for the card, asked of the mint once it is let go: so that the next tap, the write, has the mint's
         * word in hand; the mint is never asked while the card is held) */
        if (card && card.key) cardWhenFree(function () { return cardOwedPrune(card); }).then(null, function () { return 0; });
        if (!(opts && opts.change)) return card;
        /* (the owner's own read: what was picked up for the card goes on first, as at any tap, `cardPickupTap`; its change is then finished,
         * the picked-up outputs neither asked of the mint again nor filed twice, re-review of b29 LOW 3) */
        var picked = cardPickupOf(card.key).length ? cardPickupTap(cardTalk(link), card).then(function (got) {
          if (got && got.amount > 0) card.balance = (Number(card.balance) || 0) + got.amount;
        }, function () { return null; }) : Promise.resolve();
        return picked.then(function () { return cardOwnerFinish(link, opts, card); });
      }).then(function (card) {
        /* Change picked up for this card at an earlier tap goes on, and the openings this phone holds nothing for are noted for the mint
         * once the card is let go (08a-flashcard.js `cardPickupTap`); in the owner's own read, above. */
        if (opts && opts.change) return card;
        return cardPickupTap(cardTalk(link), card).then(function (got) {
          if (got && got.amount > 0) card.balance = (Number(card.balance) || 0) + got.amount;
          return card;
        });
      }).then(function (card) { return cardLookTail(link, card); })
        .then(function (card) { cardPickupSoon(); return card; }, function (e) { cardPickupSoon(); throw e; });
    },

    /* ---- change picked up at any Foxy phone (08a-flashcard.js, `cardPickupTap`) ----
     * `cardChangePickup(link)`: the "Tap again" tap, once the mint has answered (`onCardPickup`): the card read the short way and what was picked
     * up for it put on, no PIN. Resolves { card, unit, amount, sats } (what went on). `onCardPickup(fn)`: told { key, unit, amount, sats }
     * each time the mint has signed change a card tapped here is owed; answers a function that stops it. `cardPickupWaiting(key)`: what is
     * kept here for a card, { unit, amount, sats, count }; never in history or in any balance. */
    cardChangePickup: function (link) {
      var t = cardTalk(link);
      return cardLook(link, { short: true, noAuth: true }).then(function (card) {
        return cardPickupTap(t, card).then(function (got) {
          var n = got ? got.amount : 0;
          card.balance = (Number(card.balance) || 0) + n;
          return Object.assign({ card: card }, cardGot((card.record && card.record.unit) || 'sat', n));
        });
      }).then(function (r) { cardPickupSoon(); return r; }, function (e) { cardPickupSoon(); throw e; });
    },
    onCardPickup: function (fn) {
      if (typeof fn !== 'function') return function () {};
      cardPickupHeard.push(fn);
      return function () { cardPickupHeard = cardPickupHeard.filter(function (x) { return x !== fn; }); };
    },
    cardPickupWaiting: function (cardKey) { return cardPickupWaiting(String(cardKey || '')); },
    // for the suites: the asking after a tap, run now and waited for (it runs by itself once the card is let go)
    _cardPickupRun: function () { return cardPickupRun(); },

    /* A new card made this phone's: a PIN, the record that says which mint its
     * money is at and who may take it back (with the key its time is signed by),
     * and, last, this phone as its owner. One tap. No limit is set: a new card
     * has none, and one is set later from CHANGE LIMIT.
     *
     * The card is open until it has an owner: while it has none it takes a PIN
     * and a record from anybody, and cannot be loaded. So the owner is given
     * last, and nothing before it needs a proof. A set-up cut off anywhere is
     * finished by the next, because every step is allowed again on a card that
     * still has no owner. The owner's public key is what native makes for this
     * card from the seed (`cardOwnerKey`); the private key never leaves it.
     *
     * `recoverable`: a key from this phone's words is written to the card, and
     * every piece loaded later names it, so a lost or blocked card's money
     * comes back to these words after the piece's date. On unless it is
     * `false`: every card is set up this way, and only a test makes one that is
     * cash. The key is on file here before the card is told it, and the card
     * is told once: its record cannot change while it holds money. */
    /* `opts.unit`: what the card holds, 'sat' (the default) or 'usd' (the mint's dollars), chosen here and changed only by
     * RESET and setting it up again. A dollar card is set up only at a mint that issues dollars: refused (`no-dollars-here`)
     * before anything is asked of the card. Any other unit is `bad-unit`. */
    /* `opts.tapLimit` and `opts.noPin`: the holder's two numbers, chosen on the set-up's screens, in the card's unit (zero or none is
     * none): the limit on one payment and the no-PIN allowance. They go in SET_LIMIT's PIN form, under the PIN just given and before
     * the claim, while the card has no owner (`cardPinLimits`). `opts.tapUsd` and `opts.noPinUsd`: the dollars a bitcoin card's figures
     * were chosen in, kept so that the card's sats follow the price, as LIMITS keeps them (`cardPaceNote`). */
    /* `opts.hold`: what its owner chose it to hold, 'usd', 'sat' (its record's unit: one currency) or 'both' (either), kept on this
     * phone's row for it (`cardHoldNote`) once the card is set up, and never told the card. `opts.pin` is needed: every card takes
     * its PIN before any money. */
    cardSetUp: function (link, opts) {
      var unbound = cardPinUnbound(opts);
      if (unbound) return Promise.reject(unbound);
      var o = opts || {};
      var recoverable = o.recoverable !== false;
      var unit = (o.unit === undefined || o.unit === null || o.unit === '') ? 'sat' : unitOf(o.unit);
      if (unit !== 'sat' && unit !== 'usd') return Promise.reject(cardError('bad-unit', 'A card holds bitcoin or dollars.'));
      var hold = (o.hold === undefined || o.hold === null || o.hold === '') ? '' : o.hold === 'both' ? 'both' : unitOf(o.hold);
      if (hold && hold !== 'both' && hold !== unit) return Promise.reject(cardError('bad-unit', 'A card that holds one currency is set up in it.'));
      var pin;
      try { pin = cardPinHex(o.pin); } catch (e) { return Promise.reject(e); }
      var tapLimit = Math.max(0, Math.round(Number(o.tapLimit) || 0)), noPinLimit = Math.max(0, Math.round(Number(o.noPin) || 0));
      var limits = tapLimit > 0 || noPinLimit > 0;
      var w;
      try { w = need(); } catch (e2) { return Promise.reject(e2); }
      var mint = mintOf(w);
      if (!mint || mint.length > CARD_MINT_MAX || /[^\x20-\x7e]/.test(mint)) {
        return Promise.reject(cardError('bad-mint', 'This mint\u2019s address is too long for a card.'));
      }
      if (unit === 'usd' && unitsOf(mint, w).indexOf('usd') < 0) {
        return Promise.reject(cardError('no-dollars-here', hostOf(mint) + ' does not issue dollars, so a card here can hold bitcoin only.'));
      }
      var t = cardTalk(link);
      var card, design = '';
      // the newest block this phone holds, the card's clock from its first set-up (none where this phone holds no fresh one)
      var tip = cardFreshHeader();
      /* read the short way: what is on the card is no part of setting it up. The card proves it is genuine (AUTH) in this tap too, over
       * the phone's own sixteen bytes (`authNonce`), though it proved it at the first scan before SET UP YOUR CARD: the phone keeps the
       * holder's numbers at the claim only for a card that proved its key in the tap that claims it (external audit 2026-11-23, B3-H7).
       * A card held up with another key than the one the set-up began on (`o.only`) is refused below. */
      var finishing = false;
      // what the set-up writes, for the read after it (`cardSetUpAfter`)
      var out = {};
      return cardLook(link, { short: true, setUpTap: true }).then(function (c) {
        card = c;
        /* `o.only`: the key of the card the set-up began on (its entries kept after NO CONNECTION, 26j-card-wheel.js `fcSetUpSteps`).
         * Any other card held up is refused before anything is written to it. */
        if (o.only && card.key !== o.only) throw cardError('wrong-card', 'That is another card. Hold up the card you began setting up, or go back and start again.');
        if (card.info.locked) throw cardRefused('6986');
        /* A set-up of this phone's cut short after its claim (the card left as it was taught its mint's keys, or in the read after): the
         * card the set-up began on (`o.only`), with nothing on it and this phone's refund key and mint in its record, is finished in this
         * tap once the card takes this phone's grant as its owner's (`setUpFinish`, below), not refused as somebody else's. */
        var row = o.only && recoverable ? cardsOnFile()[card.key] : null;
        if (card.info.owner && row && row.refundKey && card.record && card.record.refundKey === row.refundKey && !card.info.unspent && !card.info.changeOwed
            && canonicalMint(card.record.mint || '') === canonicalMint(mint) && (card.record.unit || 'sat') === unit) {
          finishing = true;
          design = String(card.record.design || o.design || '');
          return null;
        }
        /* A card with an owner is not open, set up or not: it is its owner's, and
         * only that owner's proof changes it. */
        if (card.info.owner) throw cardError('set-up', 'This card already belongs to a Foxy. Only that Foxy, or one restored from its seed phrase, can set it up again.');
        // the design chosen for it (`o.design`) goes in the record, and on this phone's file; a card that names a design already
        // (written at the factory, or by hand) keeps it, through a reset too; else the one this phone chose
        design = String((card.record && card.record.design) || o.design || '');
        /* who made it, where the certificate check is on (`cardCertCheck`, off in this build: nothing read, nothing refused) */
        return cardCertCheck(t, card, !!o.diyOk);
      }).then(function () {
        /* (finishing a set-up cut short after its claim: this phone's grant taken as the owner's, the PIN given, and the card's own
         * currency's keys taught where they were not, `cardTeachAtSetUp`; refused as any card with an owner is where the grant is not) */
        if (finishing) {
          return cardGrant(t, card.key).then(function (yes) {
            if (!yes) throw cardError('set-up', 'This card already belongs to a Foxy. Only that Foxy, or one restored from its seed phrase, can set it up again.');
            console.log('[foxy] card: a set-up of this phone\u2019s cut short after its claim is finished');
            return cardVerify(t, card, pin);
          }).then(function () { return cardTeachAtSetUp(t, mint, unit); });
        }
        /* (2.3: a card with no PIN takes the newest block this phone holds as its clock in its first set-up, however far ahead its clock
         * is (`cardFirstHeader`, and the claim's anchor). A set-up cut short, a card with a PIN and no owner, is finished after a reset by
         * its PIN, anchored at that block (`cardResetForSetUp`), and goes on with the card as it reads after it.) */
        if (!card.info.pinSet) return null;
        return cardResetForSetUp(t, link, card, pin, tip, o.onHold).then(function () {
          return cardLook(link, { short: true }).then(function (c2) { card = c2; });
        });
      }).then(function () {
        if (finishing) return null;
        return cardFirstSetUp(t, card, { pin: pin, mint: mint, unit: unit, hold: hold, design: design, recoverable: recoverable, tip: tip,
                                         tapLimit: tapLimit, noPin: noPinLimit, price: o.price, onHold: o.onHold, out: out });
      }).then(function () {
        // the dollars a bitcoin card's figures were chosen in, so that its sats follow the price
        if (limits && unit === 'sat') {
          cardPaceNote(card.key, tapLimit > 0 ? Number(o.tapUsd) || 0 : 0);
          cardPaceNoPinNote(card.key, noPinLimit > 0 ? Number(o.noPinUsd) || 0 : 0);
        }
        console.log('[foxy] card: a new card is set up at ' + hostOf(mint) + ' in ' + balanceWord(unit) + (recoverable ? ', recoverable' : ', as cash') + ', with '
          + (limits ? 'its holder\u2019s limits' : 'no limit'));
        // the design this phone chose for it (`o.design`, a code of three characters), on its own note
        cardDesignNote(card.key, design);
        // what its owner chose it to hold (a set-up with nothing chosen takes off what an earlier one left)
        cardHoldNote(card.key, hold);
        // (its limits were written in its own unit now: nothing for CHECK YOUR LIMITS to ask, `cardLimitsToCheck`)
        cardLimitsCheckedNote(card.key);
        /* The read after it: from what this tap wrote, and the card asked only what it alone can say (`cardSetUpAfter`: its grant, GET_INFO,
         * its record and its secret). A set-up cut short and finished here is read whole, as before. */
        if (finishing) return FoxyWallet.cardLook(link, { mine: true });
        return cardSetUpAfter(link, t, card, { mint: mint, unit: unit, price: o.price, out: out }).then(function (c) { return cardLookTail(link, c); });
      });
    },

    /* ---- the card of a holder with no phone (software 1.22) ---------------------------------------------------------------
     *
     * A card with a PIN and no owner is its holder's, and the holder may have no phone. The first Foxy that sends such a card money
     * sets it up for them (`cardSetUpFor`): the holder types a PIN on that phone, chooses what it holds and its two numbers, and the
     * money goes on under the PIN. That phone never becomes the card's owner and writes no key of its own into it: the card is cash,
     * and its dated pieces are nobody's to take back if it is lost. On any Foxy the holder can then see the card's history as a guest
     * (`cardGuestLook`), under the PIN and after holding the card still for a few seconds, which a till taking a payment does not do;
     * and, with the card empty, tie it to a phone of their own (`cardClaim`): reset by the PIN and set up again as that phone's. */

    /* Set-up for somebody else, in one tap: the PIN (`opts.pin`), sealed where the card takes it so, the PIN shown, the record (this
     * phone's mint, `opts.unit`, the design, and no refund key: 33 zeros), and the holder's numbers in SET_LIMIT's PIN form
     * (`opts.tapLimit`, `opts.noPin`, in the card's unit; none where both are none). No owner is given, and nothing about the card is
     * written down here but its design: the card shows on this phone, as on any other, as somebody else's. Resolves the card as read
     * after it (short). Rejects, with `card`: `bad-pin`, `bad-unit`, `bad-mint`, `no-dollars-here`, `locked`, `set-up` (it has an owner),
     * `has-pin` (it has a PIN already and money on it, or it was set up elsewhere: money goes on it with that PIN), `blocked`,
     * `wrong-pin` (with `tries`: a set-up taken up again whose PIN was not the one the card has), `gone`.
     *
     * A set-up cut short is taken up again here, by any phone where the card has a PIN and no record yet (the card takes a new PIN
     * then), and by this phone where it began the set-up and the card has its record and is still empty: the PIN is
     * shown first, then the record and the numbers are written again (`cardHolderNote`). Nothing is lost by writing them twice. */
    cardSetUpFor: function (link, opts) {
      var unbound = cardPinUnbound(opts);
      if (unbound) return Promise.reject(unbound);
      var o = opts || {};
      var unit = (o.unit === undefined || o.unit === null || o.unit === '') ? 'sat' : unitOf(o.unit);
      if (unit !== 'sat' && unit !== 'usd') return Promise.reject(cardError('bad-unit', 'A card holds bitcoin or dollars.'));
      var pin;
      try { pin = cardPinHex(o.pin); } catch (e) { return Promise.reject(e); }
      var tapLimit = Math.max(0, Math.round(Number(o.tapLimit) || 0)), noPinLimit = Math.max(0, Math.round(Number(o.noPin) || 0));
      var w;
      try { w = need(); } catch (e2) { return Promise.reject(e2); }
      var mint = mintOf(w);
      if (!mint || mint.length > CARD_MINT_MAX || /[^\x20-\x7e]/.test(mint)) {
        return Promise.reject(cardError('bad-mint', 'This mint\u2019s address is too long for a card.'));
      }
      if (unit === 'usd' && unitsOf(mint, w).indexOf('usd') < 0) {
        return Promise.reject(cardError('no-dollars-here', hostOf(mint) + ' does not issue dollars, so a card here can hold bitcoin only.'));
      }
      var t = cardTalk(link);
      var card, design = '';
      // the newest block this phone holds, the card's clock from its first set-up (none where this phone holds no fresh one)
      var tip = cardFreshHeader();
      /* `o.only`: the key of the card read at the send's first tap: another card is refused (`wrong-card`) before anything is written to it.
       * The card proves its key in this tap too (AUTH, a fresh nonce): its PIN key's signature covers no nonce, and a card replaying another
       * card's key and that signature would otherwise be set up and then written to as that card (review M1). */
      var out = {};
      return cardLook(link, { short: true, setUpTap: true }).then(function (c) {
        card = c;
        if (o.only && card.key !== o.only) throw cardError('wrong-card', 'That is another card. Hold up the card you began setting up, or go back and start again.');
        if (card.info.locked) throw cardRefused('6986');
        if (card.info.owner) throw cardError('set-up', 'This card already belongs to a Foxy. Only that Foxy, or one restored from its seed phrase, can set it up again.');
        var empty = !(card.info.unspent > 0) && !card.info.changeOwed;
        // taken up again: a card with a PIN and no record (anyone's to take up), or one this phone began to set up for its holder
        var again = card.info.pinSet && empty && (!card.info.hasRecord || cardHolderNoted(card.key));
        if (card.info.pinSet && !again) throw cardError('has-pin', 'This card already has a PIN. Money goes on it with that PIN.');
        /* a card with a PIN keeps it: the set-up taken up again is under the PIN it has, and a blocked one cannot be, but for a factory
         * card's (no holder's record), which is forgotten and replaced in the reset (`cardFactoryPin`) */
        if (again && card.info.pin === 'blocked' && !(card.record && card.record.factory)) throw cardRefused('6983');
        design = String((card.record && card.record.design) || o.design || '');
        /* (2.3: a card's record and numbers are written in its first set-up alone, the one its first PIN begins. A set-up taken up again
         * is finished after a reset by the PIN it has, typed again, held for and anchored at the newest block this phone holds
         * (`cardResetForSetUp`); the card is then set up as new, with that PIN.) */
        if (!again) return null;
        return cardResetForSetUp(t, link, card, pin, tip, o.onHold).then(function () {
          return cardLook(link, { short: true }).then(function (c2) { card = c2; });
        });
      }).then(function () {
        var record = cardRecordHex('', mint, design, unit);
        out.record = record;
        cardHolderNote(card.key, true);
        // sealed where the card takes it so; then the first set-up's clock (`cardFirstHeader`, the card program's "At set-up")
        return cardFirstPin(t, card, pin).then(function () {
          return cardFirstHeader(t, tip);
        }).then(function () {
          return cardFirstPinGiven(t, card, pin);
        }).then(function () {
          return t.want(cardCommand(CARD_INS.setCard, 0, record), 'its record');
        }).then(function () {
          // the holder's numbers, in the card's unit, numbers or none, with the window off
          return cardPinLimits(t, tapLimit, noPinLimit, o.price);
        }).then(function () {
          /* and its keys for the date 0, under the PIN just given (2.3, keys per load: a card with no refund key takes undated pieces
           * alone), so that the money this phone sends it next is locked to them (`cardPrepare`) */
          return cardGroupKeys(t, card, 0).then(function () { out.keys = true; }, function (e) {
            if (e && e.card === 'gone') throw e;
            console.log('[foxy] card: it did not give its keys at its set-up; they are asked for at the next send');
          });
        }).then(function () {
          /* and, under the same PIN, the mint's keysets of its currency, as the owner's set-up teaches them (`cardTeachAtSetUp`): the first
           * deposit's tap is then its pieces alone. Never fails the set-up: what is not taught here is taught at that deposit. */
          return cardTeachAtSetUp(t, mint, unit, out);
        });
      }).then(function () {
        console.log('[foxy] card: a new card is set up for its holder at ' + hostOf(mint) + ' in ' + balanceWord(unit) + ', as cash, with no owner'
          + (tapLimit > 0 ? ', a limit on one payment' : '') + (noPinLimit > 0 ? ', a no-PIN allowance' : ''));
        cardHolderNote(card.key, false);
        cardDesignNote(card.key, design);
        /* The card as it is now: what this tap wrote and read, and the card's own word on its state (one GET_INFO, under the PIN given),
         * not a second read from SELECT (`cardHolderAfter`). The money is made after this tap, with no card held, and goes on in a tap of
         * its own (26f-flashcard.js `fcSendLoad`). */
        return cardHolderAfter(link, t, card, { mint: mint, unit: unit, design: design, out: out });
      }).then(function (c) {
        // (its rate is the one this set-up just wrote with its numbers, `cardPinLimits`: noted in this page's memory, so its first deposit of sats is not refused as unknown)
        if (c && c.key) cardRateWritten[c.key] = cardRateOf(cardPriceFor(o.price));
        return c;
      });
    },

    /* VIEW AS GUEST: a card with a PIN and no owner (software 1.22), read whole and then, under its PIN (`opts.pin`), its history,
     * held for: the card answers keep holding nine times and then gives it (`opts.onHold(n)` is told each asking), then its receipts
     * and its limit on one payment (`cardGuestRead`). Nothing is paid in the tap, and the card pays nothing in it after. Nothing of
     * the history is kept on this phone. Resolves the card with `log`, `receipts`, `tap` and `guest: true`. Rejects, with `card`:
     * `bad-pin`, `wrong-pin` (with `tries`), `blocked`, `no-pin` (a card with no PIN has no history to hold for), `has-owner` (its
     * history is its owner's phone's to read), `paid-here` (the card paid in this tap: 6985),
     * `keep-holding` (the card stopped answering keep holding before it answered), `gone`.
     *
     * A card owed change (software 1.22) has it looked into in the same held tap (`cardGuestChange`): what the mint signed for it goes
     * on, a piece a till bound to a key of its own included, since the PIN and the hold are its holder's say; `card.owes` says where it
     * stands, and nothing of it is kept here either. `opts.on` is told 'mint' and 'writing' as `cardLook`'s owner's read tells them. */
    cardGuestLook: function (link, opts) {
      var unbound = cardPinUnbound(opts);
      if (unbound) return Promise.reject(unbound);
      var o = opts || {};
      var pin;
      try { pin = cardPinHex(o.pin); } catch (e) { return Promise.reject(e); }
      var t = cardTalk(link);
      var card;
      return cardLook(link, {}).then(function (c) {
        card = c;
        // `o.only`: the card VIEW AS GUEST began on, by its key; another card is refused before its PIN goes to it (red team 2026-11-23 CRD-C3 3b)
        if (o.only && card.key !== o.only) throw cardError('wrong-card', 'That is not the card on the screen. Nothing was done to it.');
        if (card.info.owner) {
          if (o.balanceOnly) return null;
          throw cardError('has-owner', 'This card belongs to a Foxy. Its history is on that phone.');
        }
        if (!card.info.pinSet) throw cardRefused('6984');
        if (card.info.pin === 'blocked') throw cardRefused('6983');
        return cardVerify(t, card, pin);
      }).then(function (verified) {
        if (verified === null && o.balanceOnly && card && card.info && card.info.owner) return card;
        return cardGuestRead(t, card, o.onHold).then(function (c) {
          return cardGuestRefresh(t, c).then(function () { return c; });
        });
      }).then(function (c) {
        if (o.balanceOnly && c && c.info && c.info.owner) return c;
        console.log('[foxy] card: read as a guest: ' + c.log.last.length + ' tap(s) of its log, ' + c.receipts.list.length + ' receipt(s), kept nowhere');
        /* Change owed to it, in the same held tap: what the mint signed goes on, an opening a till bound to a key of its own
         * included (the PIN and the hold are the holder's say), and nothing of it is kept here (`cardGuestChange`). */
        if (!c.info.changeOwed) return c;
        return cardGuestChange(t, c, { on: o.on }).then(function (owes) {
          if (owes) { c.owes = owes; c.balance = (Number(c.balance) || 0) + (Number(owes.wrote) || 0); }
          return c;
        }, function (e) {
          if (e && e.card === 'gone') throw e;
          return c;
        });
      });
    },

    /* The change a till bound to a key that is not the mint's, mended (software 1.22): the mint's answer for the opening's blinded
     * message (NUT-09 restore, as the owner's read fetches change) goes on under the mint's own key, which the card takes only under
     * the PIN given in this tap (`opts.pin`), in a tap that has paid nothing, and with the holder's say: on a card with an owner this
     * phone's grant (ALLOW_LOAD), on one with none the history held for (GET_LOG asked until it answers, `opts.onHold(n)` told each
     * asking). Every other piece of the card's own change that can go on goes on with it. One tap: VERIFY_PIN, ALLOW_LOAD or the held
     * GET_LOG, GET_CHANGE, then LOAD_CHANGE for each opening.
     *
     * Resolves { card, amount, unit, refused, owes }: the card as it reads after, `amount` what went on (in its unit), `refused` how
     * many of the card's openings it would not take under the mint's key (the mint's answer does not fit it: it can only be given up,
     * `cardGiveUp`), and `owes` where the card's change stands now. Rejects, with `card`: `bad-pin`, `locked`, `no-pin`, `blocked`, `wrong-pin`, `not-owner`, `paid-here`, `gone`. */
    cardMend: function (link, opts) {
      var unbound = cardPinUnbound(opts);
      if (unbound) return Promise.reject(unbound);
      var o = opts || {};
      var pin;
      try { pin = cardPinHex(o.pin); } catch (e) { return Promise.reject(e); }
      // room for what the mending writes once the card has acted, or the card is asked nothing (`cardRoom`)
      var noRoom = cardRoom();
      if (noRoom) return Promise.reject(noRoom);
      var t = cardTalk(link);
      var card;
      return cardLook(link, { short: true }).then(function (c) {
        card = c;
        // `o.only`: the card on the screen, by its key; another card held up is refused before its PIN is sent (red team 2026-11-22 CRD-C3)
        if (o.only && card.key !== o.only) throw cardError('wrong-card', 'That is not the card on the screen. Nothing was done to it.');
        if (card.info.locked) throw cardRefused('6986');
        if (!card.info.pinSet) throw cardRefused('6984');
        if (card.info.pin === 'blocked') throw cardRefused('6983');
        return cardVerify(t, card, pin);
      }).then(function () {
        if (card.info.owner) {
          return cardGrant(t, card.key).then(function (yes) {
            if (!yes) throw cardRefused('6a91');
            card.mine = true;
          });
        }
        return cardHoldOn(t, cardCommand(CARD_INS.log, 0, '', 0), o.onHold, 'its history').then(function () { card.guest = true; }, function (e) {
          if (e && e.sw === '6985') throw cardError('paid-here', 'This card has just paid, so it does not take this change in the same tap. Take it away from the phone and tap it again.');
          throw e;
        });
      }).then(function () {
        // the PIN is in this tap: the card is taught the keysets of its mint it holds untaught first, so that its change can be shown
        return cardTeachKeys(t, card, []).then(null, function (e) { if (e && e.card === 'gone') throw e; });
      }).then(function () {
        return card.info.owner ? cardOwnerChange(t, card, { mend: true, on: o.on, progress: o.progress }) : cardGuestChange(t, card, { on: o.on });
      }).then(function (owes) {
        if (owes && owes.error && owes.error.card === 'gone' && !(owes.wrote > 0)) throw owes.error;
        if (owes && owes.error && owes.error.card === 'paid-here') throw owes.error;
        var amount = owes ? Number(owes.wrote) || 0 : 0;
        console.log('[foxy] card: mended: ' + amount + ' of its change went on' + (owes && owes.refused ? ', ' + owes.refused + ' refused by the card' : ''));
        var unit = (card.record && card.record.unit) || 'sat';
        var after = amount > 0 ? cardLook(link, card.info.owner ? { mine: true, short: true } : { short: true }).then(null, function () {
          card.balance = (Number(card.balance) || 0) + amount;
          return card;
        }) : Promise.resolve(card);
        return after.then(function (fresh) {
          fresh.owes = owes || null;
          if (!card.info.owner) fresh.guest = true;
          return { card: fresh, amount: amount, unit: unit, refused: owes ? Number(owes.refused) || 0 : 0, owes: owes || null };
        });
      });
    },

    /* One opening of the card's own change given up (software 1.22, RESET_CARD with P1 = 1 and P2 = its number, `opts.number`): its
     * piece is never loaded, and its money is gone. For an opening nothing can load: a till bound it to a key that is not the mint's
     * and the mint has no answer for it, or the card would not take the one it has. On a card with an owner, this phone's proof over
     * "CashuCard/reset", a nonce the card gives and the number, then the number (and the PIN on a locked card); on one with none, the
     * PIN (`opts.pin`) and the history held for (`opts.onHold(n)`), then the number alone. The card writes it in its log (bit 4 of the
     * tap's flags). What this phone held toward that opening is dropped.
     *
     * The opening is named by its number and by its blinded message (`opts.B_`, as the read that offered it had it), and nothing is sent
     * for it unless the card's opening of that number is still that one: numbers are used again once an opening is closed, and a screen
     * left open must not give up the change of a later payment.
     *
     * Resolves { card, amount, unit, number }: the card as it reads after, and what the opening was worth (in its unit). Rejects, with
     * `card`: `old-card` ("This card’s software cannot do that.": said of a card that answers 6B00), `nothing-owed` (the opening waits for nothing now, or is another's), `on-card` (its piece is on the card already: nothing was lost), `bad-pin`, `wrong-pin`, `blocked`, `no-pin`,
     * `not-owner`, `locked`, `paid-here`, `gone`. */
    cardGiveUp: function (link, opts) {
      var unbound = cardPinUnbound(opts);
      if (unbound) return Promise.reject(unbound);
      var o = opts || {};
      var n = Number(o.number);
      var named = String(o.B_ || '').toLowerCase();
      /* (an opening's number below the most a card keeps: sixteen on a card 3.3, eight before, `cardChangeCap`, held to again once the card
       * is read; review M12) */
      if (!(n >= 0 && n < CARD_CHANGE_MOST_33 && Math.floor(n) === n) || !/^0[23][0-9a-f]{64}$/.test(named)) return Promise.reject(cardError('refused', 'That is not change owed to the card.'));
      // room for what is written once the card has let go, or the card is asked nothing (`cardRoom`)
      var noRoom = cardRoom();
      if (noRoom) return Promise.reject(noRoom);
      var pin = '';
      if (!(o.pin === undefined || o.pin === null || o.pin === '')) { try { pin = cardPinHex(o.pin); } catch (e) { return Promise.reject(e); } }
      var t = cardTalk(link);
      var card, op;
      var cannot = function () { return cardError('old-card', 'This card\u2019s software cannot do that.'); };
      return cardLook(link, { short: true }).then(function (c) {
        card = c;
        // (`o.only`: as `cardMend`, before any PIN; CRD-C3)
        if (o.only && card.key !== o.only) throw cardError('wrong-card', 'That is not the card on the screen. Nothing was done to it.');
        if (n >= cardChangeCap(card)) throw cardError('refused', 'That is not change owed to the card.');
        /* (card 3.3, D263: what change is owed is the holder's to read, so GET_CHANGE answers 6982 to a phone with neither the PIN to
         * read nor the owner's grant. An owned card's reads are opened by the grant alone (its PIN opens none), so the owner's phone asks
         * it first, as `cardLook`'s `mine` does; outside review of Build 32, H8. A locked card refuses the grant, and its list stays hidden,
         * refused below) */
        if (card.info.owner) {
          var shownPin = card.info.locked && pin ? cardVerify(t, card, pin) : Promise.resolve();
          return (!card.info.locked && cardFast33(card)) ? shownPin.then(function () { return cardGrantSaid(t, card.key); }) : shownPin;
        }
        // a card with no owner: its holder's PIN and the held history
        if (!card.info.pinSet) throw cardRefused('6984');
        if (card.info.pin === 'blocked') throw cardRefused('6983');
        if (!pin) throw cardError('bad-pin', 'A card PIN is 4 to 8 digits.');
        return cardVerify(t, card, pin).then(function () {
          return cardHoldOn(t, cardCommand(CARD_INS.log, 0, '', 0), o.onHold, 'its history');
        }).then(null, function (e) {
          if (e && e.sw === '6985') throw cardError('paid-here', 'This card has just paid, so it gives up nothing in the same tap. Take it away from the phone and tap it again.');
          throw e;
        });
      }).then(function () {
        return cardOpenings(t);
      }).then(function (list) {
        /* (a list the card would not give, 6982: nothing of what it is owed is known here, so nothing is given up, on the card or in this
         * phone's books. Never "not listed": change the card keeps and this phone's row of it dropped would leave the card owing it with
         * nobody looking for it; outside review of Build 32, H8) */
        if (/** @type {any} */ (list).hidden && card.info.owner && card.info.locked && !pin) throw cardError('locked', 'This card is locked. Its change can be given up only with its PIN.');
        if (/** @type {any} */ (list).hidden) throw cardError('refused', 'The card did not say what its change is made of.', { sw: '6982' });
        op = list.filter(function (x) { return x.number === n; })[0];
        /* Change this phone owes the card whose opening the card does not list (another phone may have written it, and its holder spent it,
         * or the card's word is a reader's): given up here, by its owner's choice, with the PIN given in this tap (decision 12 = A: only
         * its owner ends it). Nothing is sent to the card; the payment's entry says it was given up. */
        var listedB = list.some(function (x) { return String(x.B_ || '').toLowerCase() === named; });
        var owedHere = cardStore(CARD_OWED).filter(function (row) { return row && row.card === card.key && Array.isArray(row.blind) && row.blind.some(function (b) { return b && String(b.B_).toLowerCase() === named; }); })[0];
        /* (The PIN is checked by VERIFY_PIN alone, whose 9000 a reader between the phone and the card can make up: neither card program answers
         * anything after VERIFY that proves it was the real card that took the PIN, AUTH proving the card's key and not the PIN. So this is
         * bookkeeping only: the change given up is this phone's record of it, and should a reader have lied, the opening is still on the card,
         * and its holder's phone can still have its signatures from the mint by its blinded messages and put it on.) */
        if (!listedB && owedHere) {
          if (!pin) throw cardError('bad-pin', 'A card PIN is 4 to 8 digits.');
          var verified = (card.info.owner && !(card.info.locked)) ? cardVerify(t, card, pin) : Promise.resolve();
          return verified.then(function () {
            var out = owedHere.blind.filter(function (b) { return String(b.B_).toLowerCase() === named; })[0];
            var rows = cardStore(CARD_OWED).map(function (row) {
              if (!(row && row.id === owedHere.id)) return row;
              var keep = row.blind.filter(function (b) { return !(b && String(b.B_).toLowerCase() === named); });
              return keep.length ? Object.assign({}, row, { blind: keep }, cardFig(cardRowUnit(row), keep.reduce(function (m, b) { return m + satsOf(b.amount); }, 0))) : null;
            }).filter(function (row) { return row !== null; });
            mustSave(CARD_OWED, rows);
            if (owedHere.forHash) { try { amendTx(owedHere.forHash, { changeState: 'given up' }); } catch (x) {} }
            console.log('[foxy] card: change owed to it that it does not list, ' + satsOf(out.amount) + ', is given up by its owner');
            op = { number: n, amount: satsOf(out.amount), B_: named, here: true };
            return { sw: 'here' };
          });
        }
        // the opening the screen showed, and not one that has taken its number since
        if (!op || String(op.B_ || '').toLowerCase() !== named || (o.amount !== undefined && o.amount !== op.amount)) throw cardError('nothing-owed', 'That change is not owed to the card any more.');
        if (!card.info.owner) return t.ask(cardCommand(CARD_INS.reset, 1, cardByte(n), undefined, n));
        // the owner's proof over the reset's label, the nonce and the number, then the number
        return cardOwned(t, card.key, 'reset', cardByte(n)).then(function (data) {
          return t.ask(cardCommand(CARD_INS.reset, 1, data, undefined, n));
        });
      }).then(function (r) {
        // (given up on this phone alone: the card was asked nothing)
        if (r.sw === 'here') return cardLook(link, card.info.owner ? { mine: true, short: true } : { short: true }).then(null, function () { return card; });
        if (r.sw === '6b00') throw cannot();
        if (r.sw === '6a88') throw cardError('nothing-owed', 'That change is not owed to the card any more.');
        if (r.sw === '6a94') throw cardError('on-card', 'That change is on the card already.');
        if (r.sw === '6982' && card.info.owner) throw cardError('locked', 'This card is locked. Its change can be given up only with its PIN.');
        if (r.sw === '6985') throw cardError('paid-here', 'This card has just paid, so it gives up nothing in the same tap. Take it away from the phone and tap it again.');
        if (r.sw !== '9000') throw cardRefused(r.sw, 'to give up its change');
        // what this phone held toward that opening is nobody's now
        var gone = String(op.B_ || '').toLowerCase();
        if (gone) {
          var rows = cardStore(CARD_OWED).map(function (row) {
            if (!(row && row.card === card.key && Array.isArray(row.blind))) return row;
            var keep = row.blind.filter(function (b) { return !(b && String(b.B_).toLowerCase() === gone); });
            if (keep.length === row.blind.length) return row;
            return keep.length ? Object.assign({}, row, { blind: keep }, cardFig(cardRowUnit(row), keep.reduce(function (m, b) { return m + satsOf(b.amount); }, 0))) : null;
          }).filter(function (row) { return row !== null; });
          mustSave(CARD_OWED, rows);
        }
        console.log('[foxy] card: an opening of its change, ' + op.amount + ', is given up');
        return cardLook(link, card.info.owner ? { mine: true, short: true } : { short: true }).then(null, function () { return card; });
      }).then(function (fresh) {
        if (!card.info.owner) fresh.guest = true;
        return { card: fresh, amount: op.amount, unit: (card.record && card.record.unit) || 'sat', number: n };
      });
    },

    /* CONNECT TO PHONE: a card that has a PIN and no owner, a holder's with no phone (`cardSetUpFor`), made this phone's. Only an EMPTY
     * card: one with money on it, or change owed to it, is refused before anything is sent (`has-money`). A card of 2.3 takes a claim in
     * its first set-up alone, so it is reset by its PIN (`opts.pin`, shown, its history held for, the reset held for, about a minute,
     * each asking told to `opts.onHold`), and set up again at once as this phone's (`cardFirstSetUp`), keeping what the holder had: the
     * same PIN, its record's mint, unit and design, and the holder's numbers as the card said them before the reset (the limit on one
     * payment and the no-PIN allowance), with this phone's refund key, so that its money can be taken back if it is lost, as every card
     * this phone sets up can. A claim cut short after the reset leaves a card with that PIN and no owner, and CONNECT TO PHONE again
     * finishes it. Resolves the card as its owner reads it. Rejects, with `card`: `bad-pin`, `wrong-pin`, `blocked`, `no-pin`, `set-up`
     * (it has an owner), `has-money`, `bad-mint`, `no-owner-key`, `no-key`, `gone`, and `refused` with `sw` 6985 for a tap that paid. */
    cardClaim: function (link, opts) {
      var unbound = cardPinUnbound(opts);
      if (unbound) return Promise.reject(unbound);
      var o = opts || {};
      var pin;
      try { pin = cardPinHex(o.pin); } catch (e) { return Promise.reject(e); }
      var w;
      try { w = need(); } catch (e2) { return Promise.reject(e2); }
      var t = cardTalk(link);
      // the newest block this phone holds: the reset's anchor and the first set-up's clock (none where this phone holds no fresh one)
      var tip = cardFreshHeader();
      var card, mint, unit, design;
      var money = function () {
        return cardError('has-money', 'Spend or move the money on this card first. Only an empty card can be tied to a phone.');
      };
      return cardLook(link, { short: true }).then(function (c) {
        card = c;
        // `o.only`: the card CONNECT TO PHONE began on; another card is refused before its PIN or a reset goes to it (CRD-C3 3b)
        if (o.only && card.key !== o.only) throw cardError('wrong-card', 'That is not the card on the screen. Nothing was done to it.');
        if (card.info.locked) throw cardRefused('6986');
        if (card.info.owner) throw cardError('set-up', 'This card already belongs to a Foxy. Only that Foxy, or one restored from its seed phrase, can change that.');
        if (!card.info.pinSet) throw cardRefused('6984');
        if (card.info.pin === 'blocked') throw cardRefused('6983');
        if (card.info.unspent > 0 || card.info.changeOwed) throw money();
        // what the holder had: its record's mint (this phone's where it has none yet), unit and design
        var rec = card.record || {};
        mint = (card.info.hasRecord && rec.mint && !rec.factory) ? String(rec.mint) : mintOf(w);
        unit = rec.unit === 'usd' ? 'usd' : 'sat';
        design = String(rec.design || cardDesignNoted(card.key) || '');
        if (!mint || mint.length > CARD_MINT_MAX || /[^\x20-\x7e]/.test(mint)) throw cardError('bad-mint', 'This mint\u2019s address is too long for a card.');
        return cardResetForSetUp(t, link, card, pin, tip, o.onHold, true);
      }).then(function (kept) {
        var numbers = kept || {};
        return cardLook(link, { short: true }).then(function (c2) {
          card = c2;
          return cardFirstSetUp(t, card, { pin: pin, mint: mint, unit: unit, design: design, recoverable: true, tip: tip,
                                           tapLimit: numbers.tapLimit, noPin: numbers.noPin, price: o.price, onHold: o.onHold });
        });
      }).then(function () {
        console.log('[foxy] card: this phone has claimed a card that had no owner, set up again under its PIN as it was');
        cardDesignNote(card.key, design);
        return FoxyWallet.cardLook(link, { mine: true });
      }, function (e) {
        if (e && e.card === 'in-use') throw money();
        throw e;
      });
    },

    /* The PIN changed by the card's owner: this phone's proof over the new PIN,
     * and nothing else. The old PIN is not asked for, because this phone does
     * not know it and the cards that most need this are the blocked and the
     * forgotten. It sets the new PIN, gives the tries back and unblocks a blocked
     * card. A phone that does not hold the words the card was set up with is
     * refused with `not-owner`, which costs no try and changes nothing. */
    cardChangePin: function (link, opts) {
      var unbound = cardPinUnbound(opts);
      if (unbound) return Promise.reject(unbound);
      var o = opts || {};
      var newPin;
      try { newPin = cardPinHex(o.newPin); } catch (e) { return Promise.reject(e); }
      var t = cardTalk(link);
      // read the short way: a PIN changes, and what is on the card is not looked at
      return cardLook(link, { short: true }).then(function (card) {
        // said before anything is signed: nothing here can change a card that has no owner
        if (!card.info.owner) throw cardRefused('6a90');
        if (card.info.locked) throw cardRefused('6986');
        // the card on the screen when the new PIN was typed, and no other (`only`, the page's `fcOnly`; the keeper, 2026-11-24)
        if (o.only && card.key !== o.only) throw cardError('wrong-card', 'That is not the card on the screen. Nothing was done to it.');
        // the owner's proof over the new PIN, and the PIN sealed where the card takes it so
        return cardNewPin(t, card, newPin);
      }).then(function () { return true; });
    },

    /* RESET: the card's owner gives the card back to what it was in its packet, so that another person can set it up.
     * Under the owner's proof over "CashuCard/reset" and nothing else; a LOCKED card also needs its PIN, verified in this tap
     * (`opts.pin`), and an unlocked one needs none (a blocked PIN is no bar). The card then has no PIN (three tries), no owner,
     * no record, no limits, allowance, log or receipts, and a NEW KEY; it keeps its clock and its software. It must hold no money:
     * it is `has-money` while any piece is unspent (`cardEmptyAndReset` takes the money off first). One tap. Resolves
     * { reset: true, key: <the card's old key> }. After it, everything this phone kept under the old key that is not money (the
     * pace rows, the receipts it copied, a lifted limit's note, the day's note of when it was checked, its design, and where it had read
     * the log to) is dropped, and the same tap's later reads ask the card for its new key.
     *
     * Rejects, with `card`: `no-owner`, `not-owner` (these words are not the ones the card was set
     * up with: costs no try and changes nothing), `has-money` ("Take the money off the card first."), `locked` (a locked card, no PIN
     * given, or the card's 6982), `bad-pin` (a PIN that is not 4 to 8 digits), `wrong-pin` (with `tries`), `blocked` (a locked card
     * whose PIN is blocked cannot be reset), `gone`, `change-owed` and `unsettled`.
     *
     * `change-owed` ("The card is owed change from its last payment. Tap it once more first."): the card keeps what the change it made for
     * itself is made of, and a reset wipes it; the change is locked to the key the reset destroys, so it would be lost. The owner's read
     * first finishes it (asks the mint for what it signed, puts it on the card, in this same tap); where that cannot be done now (no road to
     * the mint, the till has not made its swap) the card is not reset and nothing is changed, `e.owes` says what ({ openings, sats }). What was
     * put on by it is money on the card (`has-money` for `cardReset`; `cardEmptyAndReset` takes it off with the rest).
     *
     * `unsettled` is this phone's own guard, not the card's: the reset wipes the card's memory of the change it made for itself
     * and the signature it would give again, and this phone's own rows of money owed to the card (ecash locked to the old key,
     * which nothing could ever write to the card again). While any of it is open the card is not reset and nothing is changed:
     * `e.owes` says what ({ openings, owed, due, asked, held, sats }). `opts.abandon: true` resets all the same, and the rows owed to the
     * old key are dropped, which loses what they hold (the pieces stay locked to the old key; a card set up as recoverable gives
     * them back to this phone's key after their date, `cardTakeBack`). */
    cardReset: function (link, opts) {
      var unbound = cardPinUnbound(opts);
      if (unbound) return Promise.reject(unbound);
      var o = opts || {};
      var pin = '';
      if (!(o.pin === undefined || o.pin === null || o.pin === '')) { try { pin = cardPinHex(o.pin); } catch (e) { return Promise.reject(e); } }
      var t = cardTalk(link);
      var card;
      return cardResetLook(link, t, o, pin).then(function (c) {
        card = c;
        if (card.info.unspent > 0) throw cardError('has-money', 'Take the money off the card first.', Object.assign(cardGot(card.record.unit, card.balance), { cardUnit: card.record.unit }));
        return card.info.locked && pin ? cardVerify(t, card, pin) : null;
      }).then(function () {
        // the owner's proof over the label and an empty value; the card's own word is the truth (a card that is not this phone's says 6A91)
        return cardOwned(t, card.key, 'reset', '');
      }).then(function (data) {
        return t.ask(cardCommand(CARD_INS.reset, 0, data, undefined, CARD_RESET_CONFIRM));
      }).then(function (r) {
        if (r.sw === '6a8d') throw cardError('has-money', 'Take the money off the card first.');
        if (r.sw === '6982') throw cardError('locked', 'This card is locked. It can be reset only with its PIN.');
        if (r.sw !== '9000') throw cardRefused(r.sw, 'to be reset');
        // the card is another card now: its key, and the proof of it, are asked for again in this tap
        if (link && link.one) { delete link.one.key; link.one.proved = null; delete link.one.later; }
        cardForget(card.key, !!o.abandon);
        // and it comes off MY CARDS where nothing ties it (`cardResetOff`)
        cardResetOff(card);
        console.log('[foxy] card: a card is reset; this phone has forgotten what it kept for its old key');
        return { reset: true, key: card.key };
      });
    },

    /* RESET for the app: a card that holds money has all of it taken off to this phone first (as `cardWithdraw` all does, with the
     * owner's proof and the PIN where the card wants it: `opts.pin`), and is then reset, in the one tap. Resolves
     * { reset: true, key, withdrew: <sats> } (`withdrew` is 0 for an empty card, which is just `cardReset`). Everything is checked
     * that can be before the money is moved, so a card that cannot be reset is not emptied: the rejections are `cardReset`'s.
     * A failure after the money came off carries `e.withdrew` (the sats now on this phone) and `e.hashes`; the card is then
     * empty and the next tap resets it (`cardReset`). `opts.on` and `opts.progress` are `cardWithdraw`'s. */
    /* The mint is never asked with the card held (the keeper's rule of 2026-11-21; M3 of the red team's report of 2026-11-22): the card signs
     * all it holds, the signed pieces are written down here (`foxy.flashcard.taken`, before anything else is asked of the card), the card is
     * reset in the same tap, and only once it is let go does the mint swap what it signed into this phone. A reset destroys the card's key,
     * and the signed pieces need it no more: the card's signature is in them. The mint's word on the pieces is asked before the tap
     * (`cardWordAhead`); with none fresh, nothing is signed and the tap is refused `check-first` (`e.checking`: the mint asked once the card is
     * let go), and the next tap goes on. A swap the mint has not answered once the card is reset leaves the money on its way in, as any
     * taking-off's (`swapWaiting` on the result, the rows settled later, `cardSettle`). */
    cardEmptyAndReset: function (link, opts) {
      var unbound = cardPinUnbound(opts);
      if (unbound) return Promise.reject(unbound);
      var o = opts || {};
      // the money comes off first (`cardWithdraw`), and that is a signature: room for it, before the card is read (`cardRoom`)
      var noRoom = cardRoom();
      if (noRoom) return Promise.reject(noRoom);
      var pin = '';
      if (!(o.pin === undefined || o.pin === null || o.pin === '')) { try { pin = cardPinHex(o.pin); } catch (e) { return Promise.reject(e); } }
      var t = cardTalk(link);
      var withdrew = 0, hash = '', unit = 'sat', also = null, later = /** @type {any} */ (null), alsoHash = '';
      var late = function (e) { if (e && typeof e === 'object' && withdrew > 0) { e.withdrew = withdrew; e.unit = unit; e.hash = hash; if (also) e.also = also; } throw e; };
      // the swaps of what the card signed, with the card let go: whatever the reset did
      var swapNow = function () {
        if (!later) return Promise.resolve(null);
        var run = later;
        later = null;
        return cardLetGo(link, {}, false).then(function () { return run(); }).then(function () { return null; }, function (e) {
          console.warn('[foxy] card: what came off the card for its reset is not swapped yet; it is kept and swapped when the mint answers:', (e && e.message) || e);
          return e || true;
        });
      };
      return cardResetLook(link, t, Object.assign({}, o, { money: true }), pin).then(function (card) {
        if (!(card.info.unspent > 0)) return null;
        // (`opts.dropUnchecked`: its owner's yes to letting go of pieces that can't be checked, the card's key, `cardTake`)
        return FoxyWallet.cardWithdraw(link, { pin: pin ? o.pin : undefined, on: o.on, progress: o.progress, hold: true, swapLater: true, noHeldAsk: true, readAfter: false,
                                               dropUnchecked: o.dropUnchecked, forReset: true, only: o.only || undefined, anyCard: o.anyCard === true || undefined }).then(function (got) {
          // in the card's unit (cents for a dollar card), which `unit` says
          withdrew = got.amount; hash = got.hash; unit = got.unit || 'sat';
          // (a card of 1.23 that held both: the other, apart, never added in)
          if (got.also) also = got.also;
          if (got.alsoHash) alsoHash = got.alsoHash;
          if (got.swapLater) later = got.swapLater;
        });
      }).then(function () {
        return FoxyWallet.cardReset(link, o);
      }).then(function (r) {
        var out = /** @type {any} */ ({ reset: true, key: r.key, withdrew: withdrew, unit: unit, hash: hash });
        if (also) out.also = also;
        if (alsoHash) out.alsoHash = alsoHash;
        return swapNow().then(function (waiting) { if (waiting) out.swapWaiting = true; return out; });
      }, function (e) {
        // not reset: what the card signed is swapped all the same, once it is let go, and the failure says what came off
        return swapNow().then(function () { return late(e); });
      });
    },

    /* The card's daily limit: the most it signs for in one day, in sats, set to
     * `sats` (zero removes it). The owner's proof and no PIN: only a phone that
     * holds the words the card was set up with can, and it does not need to know
     * the PIN. A limit starts a new day at the card's clock, so the card has
     * been told the time first (`cardLook` does it). */
    /* `opts.tap`: the limit on ONE TAP is the one set (the most the card signs
     * for in ten seconds of its own clock), and the day's is left as it is.
     * Both go in the one command, the day's as the card has it, so the day's
     * window and count are not begun again. */
    /* `opts.noPin`: the NO-PIN ALLOWANCE is the one set, the most the card signs for without its PIN (zero is none: every payment
     * asks for it). `noPin: true` takes the figure from `opts.sats`, as `tap: true` does; a number is the figure itself. The command
     * is the twelve-byte one, the day's limit and the limit on one tap as the card has them (so neither's window or count begins
     * again) and then the allowance. A card with no PIN has no allowance to set (`no-pin`). `opts.usd` is the dollars it was set in, where it was,
     * and the card's sats follow the price from then on, as the limit on one tap's do (`cardLook`, `cardPaceNoPinNote`). */
    cardSetLimit: function (link, opts) {
      var unbound = cardPinUnbound(opts);
      if (unbound) return Promise.reject(unbound);
      var o = opts || {};
      var npGiven = o.noPin !== undefined && o.noPin !== null && o.noPin !== false;
      var raw = npGiven ? (o.noPin === true ? o.sats : o.noPin) : o.sats;
      if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0 || raw > 4294967295) {
        return Promise.reject(cardError('bad-limit', 'That is not a limit a card can hold.'));
      }
      var sats = raw;
      var t = cardTalk(link);
      var key, dollars = false;
      /* Read the short way: a limit is set, and what is on the card is not looked at. The allowance's twelve bytes carry the limit
       * on one tap as the card has it, which only its owner is told, so that one is read as its owner. */
      /* (and as its owner wherever this phone holds a limit it lifted and did not put back: the read puts it back first, so that the
       * figures this write carries as the card has them are not the lifted ones, which the phone would not sign) */
      var asOwner = npGiven || Object.keys(cardLiftedAll()).length > 0;
      return cardLook(link, asOwner ? { short: true, mine: true } : { short: true }).then(function (card) {
        // (`o.only`: as `cardMend`; CRD-C3)
        if (o.only && card.key !== o.only) throw cardError('wrong-card', 'That is not the card on the screen. Nothing was done to it.');
        if (!card.info.owner) throw cardRefused('6a90');
        if (card.info.locked) throw cardRefused('6986');
        key = card.key;
        /* Every figure is in the card's own unit (sats, or cents on a dollar card). A dollar card's limits are cents, set in dollars and held in dollars: no note of dollars to follow the price is kept
         * for it (and any there was is cleared), so nothing ever re-pegs it (`cardLook`). */
        dollars = card.record && card.record.unit === 'usd';
        // (a figure said to be in another unit than the card's own, `o.unit`, is refused before anything is written: the card takes it as it is)
        if (o.unit !== undefined && o.unit !== null && o.unit !== '' && unitOf(o.unit) !== (dollars ? 'usd' : 'sat')) {
          throw cardError('bad-limit', 'That limit is not in this card\u2019s own currency, so it was not written.');
        }
        if (npGiven) {
          if (sats > 0 && !card.info.pinSet) throw cardRefused('6984');
          if (!card.mine) throw cardRefused('6a91');
          return cardLimitTo(t, key, card.info.limit, card.info.tapLimit, sats).then(function () {
            cardPaceNoPinNote(key, (sats > 0 && !dollars) ? Number(o.usd) || 0 : 0);
          });
        }
        if (o.tap) {
          return cardLimitTo(t, key, card.info.limit, sats).then(function () {
            // the dollars it was set in, where it was (`o.usd`), so that the card's sats follow the price (`cardLook`)
            cardPaceNote(key, (sats > 0 && !dollars) ? Number(o.usd) || 0 : 0);
          });
        }
        return cardLimitTo(t, key, sats);
      }).then(function () {
        /* What the owner has just chosen is the limit now. A note of a limit
         * lifted for a withdrawal and not put back is older than this, and the
         * read below would act on it: a card told NO LIMIT on purpose would be
         * given the old limit back in the same tap. */
        cardLiftNote(key, 0);
        // as its owner, for the screen: short, since nothing of what is on the card has changed
        return cardLook(link, { mine: true, short: true });
      }).then(function (card) {
        /* A limit on one tap set on a card that holds pieces larger than it:
         * with the PIN (`o.pin`), the card's money is taken off and put back
         * cut under the limit, in this same tap (`cardLimitCap`), so that no
         * payment under the limit falls on a piece the card waits for. Without
         * the PIN the card is left as it is, and `aboveLimit` says how much of
         * its money is in such pieces. A card of sixty-four places, or one
         * that signs for eight at a time, is not cut that way at all. */
        card.aboveLimit = cardAboveLimit(card);
        // (a card with no PIN needs none to be emptied and filled)
        // (not a card of 1.23 that holds both: its money would come off in two units and go back in one)
        if (!(o.tap && !npGiven && sats > 0 && (o.pin || !card.info.pinSet) && card.aboveLimit > 0 && cardIsDeep(card)) || cardBoth(card)) return card;
        var on = function (step) { try { if (typeof o.on === 'function') o.on(step); } catch (e) {} };
        /* The re-cut in two taps, and the card never held while the mint is asked (the keeper's rule of 2026-11-21; M3 of the red team's
         * report of 2026-11-22): in this tap the card signs all it holds and is let go; with no card held the mint swaps it into this phone and
         * the pieces cut under the limit are made, owed to the card (`cardPrepare`); the caller's second tap writes them (`cardWrite`, with
         * the PIN, or the owner's proof on a card with none), as a load's second tap. The card resolved is this one's read, with `recut`
         * 'owed' and `owed` what waits for that tap. With no fresh word of the mint's on its pieces (`check-first`), the limit stands and
         * nothing is taken off: the card is resolved with `recut` false and `checking`. Cut short after the money came off: `e.withdrew`,
         * `e.unit` and `e.stage` 'off' (the money is in this phone), the limit set. */
        var off = /** @type {any} */ (null);
        return FoxyWallet.cardWithdraw(link, { pin: o.pin, on: o.on, progress: o.progress, only: key, noHeldAsk: true }).then(function (got) {
          off = got;
          var c0 = got.card;
          if (!c0 || !c0.key) throw cardError('gone', 'The card was taken away.');
          /* (the limit on one tap the pieces are cut under is the one this tap set, as its owner's phone read it after: 2.3 says it to its
           * owner's read alone, which the taking-off's own read may not be) */
          if (!(c0.info && Number(c0.info.tapLimit) > 0)) c0 = Object.assign({}, c0, { info: Object.assign({}, c0.info, { tapLimit: card.info.tapLimit }) });
          on('making');
          return cardWhenFree(function () { return FoxyWallet.cardPrepare(c0, got.amount, { only: key }); });
        }).then(function (made) {
          card.recut = 'owed';
          card.made = made;
          card.owed = FoxyWallet.cardOwed().filter(function (r) { return r.card === key; });
          card.write = o.pin ? { pin: true } : { owner: true };
          console.log('[foxy] card: its money is off it, to be cut again under its new limit on one tap at the next tap');
          return card;
        }, function (e) {
          if (e && e.card === 'check-first' && !off) { card.recut = false; card.checking = e.checking; return card; }
          if (e && typeof e === 'object' && off && off.amount > 0) { e.withdrew = off.amount; e.unit = off.unit || 'sat'; e.stage = 'off'; e.limitSet = true; if (off.hash) e.hash = off.hash; }
          throw e;
        });
      });
    },

    /* The keeper's yes before an owner's command, asked by the phone itself before the card is held up (`cardApprove`). */
    cardApprove: function (op) { return cardApprove(op); },
    /* The number a limit will be written with, for the keeper's yes before the tap (08a-flashcard.js `cardLimitFigure`): { n, unit, rate }. */
    cardLimitFigure: function (o) { return cardLimitFigure(o); },
    /* CHECK YOUR LIMITS: true when an owner's read of a dollar card with limits should prompt once (`cardLimitsToCheck`),
     * and `cardLimitsCheckedNote` to record that the owner has acknowledged it. */
    cardLimitsToCheck: function (card) { return cardLimitsToCheck(card); },
    cardLimitsCheckedNote: function (cardKey) { return cardLimitsCheckedNote(cardKey); },

    /* The cards on file here: those this phone set up with a key to take their money back, and those it claimed (TIE OWNERSHIP),
     * { key: { mint, refundKey, at, ... } }. Not a card it only loaded, nor one it set up as cash for somebody else. */
    cardsKnown: function () { return cardsOnFile(); },
    /* Whether a card has ever been tied to this phone: one on file (`cardsKnown`), or the lasting mark a read leaves when a card
     * answers that it belongs to this phone (`cardTiedMark`), which a phone restored from its words earns on the first read of a
     * card of its own, since the card file is not rebuilt by a restore. */
    cardsTied: function () { return Object.keys(cardsOnFile()).length > 0 || load(CARD_TIED, 0) === 1; },
    // the hold a card's pieces are dated ahead by, in seconds (fourteen days; a local test build may shorten it)
    cardHoldSecs: function () { return cardHoldSecs(); },
    /* And the margins that scale with it, in seconds: `ahead` (a piece's date from now), `offline` (what a receiver with no route
     * needs left), `online` (one with a route), `own` (the card's own phone), `reuse` (a top-up keeps a date this far off). At the
     * fourteen days: 14 d, 7 d, 24 h, 10 min, 10 d. */
    cardMargins: function () {
      return { hold: cardHoldSecs(), ahead: cardDateAhead(), offline: cardDateMargin(), online: cardOnlineMargin(), own: cardOwnMargin(), reuse: cardDateReuse() };
    },
    // the last card read in any flow (its key and info), or null
    cardLastRead: function () { return lastCardRead; },

    /* Whether `key` is a card on file here (`cardsKnown`: set up by this phone with a key to take its money back, or claimed by it;
     * not a card it only loaded): its entries are the card's business, shown in the card's own history and left out of home's
     * (26-render-history-and-contacts.js `renderHistory`). */
    cardKnownHere: function (key) {
      return typeof key === 'string' && !!key && Object.prototype.hasOwnProperty.call(cardsOnFile(), key);
    },

    /* A card's name on this phone ('' for none: the app then says what it always said), and naming it (`name` '' takes it off). The
     * name is cut at 24 characters and trimmed; what is kept is answered. Nothing is told to the card. */
    /* MY CARDS (08a-flashcard.js): the cards this phone owns with what each held when last read here, a card's last-seen record, and
     * taking off the list a card this phone no longer owns. Nothing here asks a card or a mint. */
    cardsMine: function () { return cardsMine(); },
    cardSeen: function (key) { var r = cardSeenAll()[key]; return r && typeof r === 'object' ? Object.assign({}, r) : null; },
    cardSeenNote: function (card) { return cardSeenNote(card); },
    cardTakeOff: function (key) { return cardTakeOff(key); },
    cardName: function (key) { return cardNameOf(key); },
    cardSetName: function (key, name) { return cardNameKeep(key, name); },

    /* The same, for a screen: what each held when last seen, and when it can
     * be taken back. Newest first. Each in the unit it holds (`unit`, a row from
     * before cards held dollars is bitcoin): `amount`, and `sats` the same for a
     * bitcoin card and 0 for a dollar card. */
    cardsList: function () {
      var all = cardsOnFile();
      var now = Math.floor(Date.now() / 1000);
      return Object.keys(all).map(function (key) {
        var row = all[key] || {};
        var unit = unitOf(row.unit) || 'sat';
        var pieces = row.pieces && typeof row.pieces === 'object' ? row.pieces : {};
        var byUnit = { sat: 0, usd: 0 };
        var first = 0, last = 0;
        Object.keys(pieces).forEach(function (n) {
          var x = pieces[n];
          // off the card when this phone last read it, kept on file only for the taking back; or spent, as the mint has said (`cardsStillAtMint`)
          if (!x || x.gone || x.spent || x.givenUp) return;
          var pu = unitOf(x.unit) || unit;
          byUnit[pu] = (byUnit[pu] || 0) + satsOf(x.amount);
          if (x.date) { first = first ? Math.min(first, x.date) : x.date; last = Math.max(last, x.date); }
        });
        var mainAmt = byUnit[unit] || 0;
        /* (money sent to it for pickup that this phone never saw on it and has not taken back, in the card's unit: `sent`, and when the
         * first of it comes back, `sentAt`, a day after its date; 08j-card-delivery.js) */
        var sent = 0, sentAt = 0;
        cdRows().forEach(function (r) {
          if (r.card !== key || !cdBackable(r) || (r.unit === 'usd' ? 'usd' : 'sat') !== unit) return;
          sent += satsOf(r.amount) || 0;
          var at = Number(r.D) + cardTakeBackAfter();
          sentAt = sentAt ? Math.min(sentAt, at) : at;
        });
        return { key: key, mint: row.mint || '', at: row.at || 0, seen: row.seen || 0, unit: unit, amount: mainAmt, sats: byUnit.sat, byUnit: byUnit,
                 // `first` the soonest of its pieces' dates, when the first of it can be taken back (`due` from then)
                 // (from a day after it, as the take-back itself waits, `cardTakeBackAfter`: RESTORE said Ready a day early, then refused, CRD-M5)
                 date: last, first: first, due: !!first && first + cardTakeBackAfter() <= now, takenBack: row.takenBack || 0,
                 sent: sent, sentAt: sentAt, sentDue: sent > 0 && sentAt <= now,
                 /* a take-back the mint refused as already spent, kept and asked again at every RESTORE, given up or not (`unrestored`
                  * rows): the row keeps its press for it, whatever its figure says */
                 checkAgain: cardStore(CARD_TAKEN).some(function (t) { return t && t.unrestored && t.lost && t.card === key; }) };
      }).sort(function (a, b) { return (b.seen || b.at) - (a.seen || a.at); });
    },

    /* RESTORE CARD's look (26f-flashcard.js `fcAskAtMint`): of the pieces this phone knew on a card and has not seen leave it, which
     * the mint still holds unspent. One request for the card (`cardFiledStates`, the take-back's own), and nothing spent or swapped.
     * Resolves { unit, amount, sats, spent }: what is still at the mint in the unit the card's row says it holds (`amount`, all of it,
     * due or not: the take-back brings what is due and says the rest is for later), `sats` the same for a bitcoin card and 0 for a
     * dollar one, and `spent` what the mint said is spent, in that unit too. The spent pieces are stamped on the card's row (`cardFiledSpent`), so what the
     * list says it held (`cardsList`) is that much less from now on. A piece the mint calls pending is neither: not at the mint for
     * the take-back, and not spent yet. What the card was given that this phone never saw is not known either way.
     *
     * Resolves null, and never rejects: a card not on file or already taken back, one whose money is at a mint this phone is not
     * connected to (not asked at all), no wallet, no route, no piece to ask about, or no answer from the mint. */
    cardsStillAtMint: function (cardKey) {
      var row = cardsOnFile()[cardKey];
      if (!row || row.takenBack) return Promise.resolve(null);
      var w;
      try { w = need(); } catch (e) { return Promise.resolve(null); }
      if (canonicalMint(row.mint) !== mintOf(w) || !routeOpen()) return Promise.resolve(null);
      var pieces = row.pieces && typeof row.pieces === 'object' ? row.pieces : {};
      // (and only about the pieces filed at it: one left at a mint the card's record moved from is not this mint's to answer, P2-H9)
      var hereMint = mintOf(w);
      var asked = [], nonces = [], units = [];
      var unit = unitOf(row.unit) || 'sat';
      // (pieces whose proof this phone cannot rebuild are not asked about, and are said: `unknown`)
      var unknown = 0, unknownByUnit = { sat: 0, usd: 0 };
      return cardSecretsLoad(cardKey).then(null, function () { return null; }).then(function () {
        Object.keys(pieces).forEach(function (nonce) {
          var x = pieces[nonce];
          if (!x || x.gone || x.spent) return;
          if (cardPieceMint(row, x) !== hereMint) return;
          var pu = unitOf(x.unit) || unit;
          try { asked.push(cardFiledProof(w, cardKey, row, nonce, x)); nonces.push(nonce); units.push(pu); } catch (e) { unknown += satsOf(x.amount); unknownByUnit[pu] = (unknownByUnit[pu] || 0) + satsOf(x.amount); }
        });
        if (!asked.length) return null;
        return cardFiledStates(w, cardKey, asked).then(function (states) {
          var left = 0, spent = 0, once = 0, gone = [], here = [];
          var byUnit = { sat: 0, usd: 0 }, unsureByUnit = { sat: 0, usd: 0 };
          asked.forEach(function (pr, i) {
            if (states[i] === 'UNSPENT') { left += satsOf(pr.amount); byUnit[units[i]] = (byUnit[units[i]] || 0) + satsOf(pr.amount); here.push(nonces[i]); }
            else if (states[i] === 'SPENT') gone.push(nonces[i]);
          });
          cardFiledUnspent(cardKey, here);
          /* (spent only once the mint has said so at two askings some minutes apart, `cardFiledSpent`: said once, a piece is `unsure`,
           * neither at the mint nor spent, and its row keeps it) */
          var said = cardFiledSpent(cardKey, gone);
          asked.forEach(function (pr, i) {
            if (said.spent.indexOf(nonces[i]) >= 0) spent += satsOf(pr.amount);
            else if (said.once.indexOf(nonces[i]) >= 0) { once += satsOf(pr.amount); unsureByUnit[units[i]] = (unsureByUnit[units[i]] || 0) + satsOf(pr.amount); }
          });
          console.log('[foxy] card: the mint holds ' + cardSaid(byUnit[unit] || 0, unit) + ' of what this phone knew on a card' + (spent ? '; ' + cardSaid(spent, unit) + ' of it is spent' : '')
            + (once ? '; it says ' + cardSaid(once, unit) + ' is spent, not yet confirmed' : ''));
          return Object.assign(cardGot(unit, byUnit[unit] || 0), { spent: spent, unsure: once, unknown: unknown, byUnit: byUnit, unsureByUnit: unsureByUnit, unknownByUnit: unknownByUnit });
        });
      }).then(null, function (e) {
        console.warn('[foxy] card: the mint did not say what is left of a card: ' + ((e && e.message) || e));
        return null;
      });
    },

    /* A lost or blocked card's money, taken back with no card.
     *
     * Every piece this phone knew to be on the card names this phone's key as
     * the one that may spend it once its date has passed. So: the pieces
     * whose date has passed, asked of the mint, and those still unspent are
     * signed with that key (the phone derives it from its words) and swapped
     * in like any signed piece. What the card was given by somebody else
     * after this phone last read it (a receiver's change) is not known here
     * and is not taken back.
     *
     * Resolves { unit, amount, sats, hash, later }: in the unit the card's row
     * says it holds (bitcoin for a row from before cards held dollars), `sats`
     * the same for a bitcoin card and 0 for a dollar one; `later` is what is not
     * due yet, in that unit too. The pieces are taken back by the wallet of
     * their own keyset's unit, a dollar card's by the dollar wallet: a card's
     * row holds one unit, and one that somehow holds two has each taken back
     * apart (and said so in the log).
     * The pieces taken back, and those the mint says are spent, are stamped spent on the card's row (`cardFiledSpent`), so the
     * list says only what is left; and the row is marked taken back only when nothing is left for later. A card loaded on two
     * dates is taken back twice, each part on its own date: marked taken back after the first, the rest could not be asked for.
     * Rejects with `card`: unknown, other-mint, no-route, too-soon. */
    cardTakeBack: function (cardKey) {
      // (its sends for pickup never seen on it come back first: 08j-card-delivery.js `cdCardTakeBack`)
      return cdCardTakeBack(cardKey, function () { return FoxyWallet._cardTakeBackPieces(cardKey); });
    },
    _cardTakeBackPieces: function (cardKey) {
      var row = cardsOnFile()[cardKey];
      if (!row || !row.refundKey || !(row.refundIndex >= 0)) return Promise.reject(cardError('unknown', 'This phone cannot take that card back: it did not set it up.'));
      var w;
      try { w = need(); } catch (e) { return Promise.reject(e); }
      /* Taken back at the mint each piece is at (`cardPieceMint`): a card whose record moved to another mint can have pieces left at the
       * old one, which are taken back there, and those at this mint here (P2-H9). Refused only where none of what is left is here. */
      var hereMint = mintOf(w);
      var filed = row.pieces && typeof row.pieces === 'object' ? row.pieces : {};
      var leftAt = function (n) { var x = filed[n]; return !!(x && x.date && !x.spent && !x.givenUp) ? cardPieceMint(row, x) : ''; };
      var anyHere = Object.keys(filed).some(function (n) { return leftAt(n) === hereMint; });
      if (canonicalMint(row.mint) !== hereMint && !anyHere) {
        var away = Object.keys(filed).map(leftAt).filter(function (m) { return !!m; })[0] || canonicalMint(row.mint);
        return Promise.reject(cardError('other-mint', 'That card\u2019s money is at ' + hostOf(away) + '. Switch to it first.', { mint: away }));
      }
      if (!routeOpen()) return Promise.reject(cardError('no-route', 'There is no connection to the mint.'));
      // room for the signed pieces' row and the swap after it, before this phone's key signs anything (`cardRoom`)
      var noRoom = cardRoom();
      if (noRoom) return Promise.reject(noRoom);
      /* (2.3: a piece is taken back only a day after its date, `cardTakeBackAfter`, timed by the network's newest block this phone holds,
       * where it holds one, and never later than its own clock says) */
      var now = Math.floor(Date.now() / 1000);
      var tipNow = headerKept();
      if (tipNow && Number(tipNow.time) > 0) now = Math.min(now, Number(tipNow.time));
      var after = cardTakeBackAfter();
      var pieces = row.pieces && typeof row.pieces === 'object' ? row.pieces : {};
      var rowUnit = unitOf(row.unit) || 'sat';
      /* What is not taken back by this RESTORE, said in its answer, never left out in silence (each in the row's unit): `unrestored`,
       * what the mint refused as already spent and whose outputs it has not given back (this phone's own swap may be what spent it:
       * if so it comes back here, `recoverSwaps`); `spentElsewhere`, what it has refused so twice, a day or more apart, and is given up
       * as spent by somebody else; `pending`, what the mint says is being spent; `noAnswer`, what it said nothing of; `unknown`, pieces
       * whose proof this phone cannot rebuild; `noKey`, sets of pieces this phone holds no key to unlock (skipped, the rest taken
       * back); `paused`, pieces in a take-back the mint refused as pieces it never signed, not split again while the run of counters it
       * signed nothing for is at its budget (`budgetFor`): split at a later RESTORE, once a swap signed at this mint has ended the run.
       * What the mint SAYS is spent (NUT-07) is never acted on: such a piece is sent to be swapped all the same, apart from
       * the rest so that it spoils no other, and only a refusal of that swap counts (08a-flashcard.js `cardFiledRefused`). */
      /* (and, said in no figure a screen shows: `noPoint`, pieces whose C is no point, which no mint signed, given up before anything is
       * signed; `refused`, a piece the mint refused a take-back of alone, as one it did not sign, over days, and given up: red team
       * 2026-11-26 F1, F2) */
      var why = { unrestored: 0, spentElsewhere: 0, pending: 0, noAnswer: 0, unknown: 0, noKey: 0, dust: 0, noPoint: 0, refused: 0, paused: 0, pausedRefused: 0 };
      var elsewhere = 0;
      var totals = /** @type {Object<string, number>} */ ({}), firstId = '', taken = /** @type {string[]} */ ([]);
      var CT = window.CashuTS;
      /* The take-backs of this card the mint refused as already spent before it gave their outputs back (`unrestored` rows,
       * 08a-flashcard.js `cardSwapTaken`). The same swap is never sent again: the mint has its answer to it already ("already spent",
       * or "already signed" where it was made), and a swap with new outputs could prove nothing about this one. Asked instead, at
       * every RESTORE (two small reads, nothing spent): NUT-09 for that swap's own outputs (`askSwapsInto`: found, the money is back), and NUT-07 for its pieces (one UNSPENT,
       * and that swap was never made, since a swap spends all its pieces or none: its row and record go and the pieces are taken
       * back afresh below). NUT-09 answering nothing again, a day or more after the refusal, gives the pieces up (`refusedAt`,
       * `cardFiledGivenUp`): said as spent, not by this phone; the row and the record stay, and every RESTORE after asks again. A
       * NUT-09 that does not answer counts toward nothing (`noAnswer`). */
      var again = cardStore(CARD_TAKEN).filter(function (t) { return t && t.unrestored && t.lost && t.card === cardKey && t.token; });
      /* A take-back row's id, its entry's and its swap record's (`into`): the same pieces taken back again while an older take-back of
       * them is kept (`superseded`) get an id of their own, or the two rows and their records would be one to every lookup. */
      var cardBackId = function (base) {
        var ids = {};
        cardStore(CARD_TAKEN).forEach(function (t) { if (t && t.id) ids[t.id] = true; });
        if (!ids[base] && !FoxyWallet.txSeen(base)) return base;
        for (var k = 2; ; k++) { if (!ids[base + '-' + k] && !FoxyWallet.txSeen(base + '-' + k)) return base + '-' + k; }
      };
      /* A swap of these pieces signed now: an older take-back of any of them that the mint called unspent (`superseded`) was never
       * made (an honest mint signs one swap of a piece, not two), and its row and record go. */
      var retired = function (signedNonces) {
        if (!signedNonces.length) return;
        cardStore(CARD_TAKEN).filter(function (t) {
          return t && t.superseded && t.card === cardKey && cardRowNonces(t).some(function (n) { return signedNonces.indexOf(n) >= 0; });
        }).forEach(function (t) {
          dropSwapsInto(t.id);
          mustSave(CARD_TAKEN, cardStore(CARD_TAKEN).filter(function (x) { return !(x && x.id === t.id); }));
          console.log('[foxy] card: a take-back the mint called unspent is let go: its pieces were signed for by a newer one');
        });
      };
      var checkAgain = function () {
        return again.reduce(function (chain, t) {
          return chain.then(function () {
            var nonces = cardRowNonces(t);
            // (what it is worth: a take-back's row says nothing kept, `cardFig(u, 0)`, and its worth is the pieces')
            var amt = Math.max(0, (Number(t.worth) || 0) - (Number(t.cardChange) || 0)), tu = cardRowUnit(t);
            var times = (Array.isArray(t.refusedAt) ? t.refusedAt : []).map(Number).filter(function (x) { return x > 0; });
            console.log('[foxy] card: a take-back the mint refused as already spent is asked about again');
            return askSwapsInto(t.id).then(function (asked) {
              if (asked.found) {
                // (the recovery filed it, wrote its entry and finished the row: `cardTakenFound`)
                totals[tu] = (totals[tu] || 0) + amt;
                firstId = firstId || t.id;
                return null;
              }
              /* NUT-09 not reached: no answer, and nothing more is read into this asking, NUT-07 included (round 3: an UNSPENT then let
               * the made swap's record go) */
              if (!asked.answered) { if (!t.superseded) why.noAnswer += amt; return null; }
              var tok = null;
              try { tok = FoxyWallet.tokenInfo(t.token); } catch (xT) { tok = null; }
              var ins = (tok && tok.proofs) || [];
              return statesOf(onCircuit(w, 'card:' + cardKey.slice(-16)), ins).then(null, function () { return null; }).then(function (states) {
                /* One UNSPENT: this swap was not made, if the mint is honest; but its word is not enough to let go of the only record
                 * of the swap's outputs (it may lie, and this swap may be made after all). The row and the record stay, marked
                 * `superseded`: still asked about at every RESTORE, counted in no figure, and no longer holding its pieces back, which
                 * are taken back below with a swap of their own. The old record goes only once that new swap is signed
                 * (`retired`): an honest mint cannot sign both. */
                if (states && states.length === ins.length && states.some(function (st) { return st === 'UNSPENT'; })) {
                  if (!t.superseded) {
                    cardTakenNote(t.id, { superseded: Date.now() });
                    cardFiledUnspent(cardKey, nonces);
                    console.log('[foxy] card: the mint says a refused take-back\u2019s pieces are unspent; they are taken back with a swap of their own, and the first swap\u2019s record is kept until that one is signed');
                  }
                  return null;
                }
                // (a row superseded is asked about, and counted in nothing: its pieces are the newer take-back's to say)
                if (t.superseded) return null;
                /* A piece the mint calls pending (or one it says nothing of): being spent, by somebody or by this very swap. No
                 * ending either way: the row waits, said as pending, and nothing is counted toward giving it up. */
                if (!states || states.length !== ins.length) { why.noAnswer += amt; return null; }
                if (states.some(function (st) { return st !== 'SPENT'; })) { why.pending += amt; return null; }
                var now = times.concat([Date.now()]).slice(-4);
                var give = !!t.givenUp || Date.now() - Math.min.apply(null, now) >= CARD_REFUSED_APART;
                cardTakenNote(t.id, give ? { refusedAt: now, givenUp: t.givenUp || Date.now() } : { refusedAt: now });
                if (give) {
                  cardFiledGivenUp(cardKey, nonces);
                  why.spentElsewhere += amt;
                  if (!t.givenUp) console.warn('[foxy] card: a take-back of ' + cardSaid(amt, tu) + ' refused as already spent, with nothing at its outputs a day apart: given up as spent, not by this phone; asked again at every RESTORE');
                } else why.unrestored += amt;
                return null;
              });
            });
          });
        }, Promise.resolve());
      };
      /* This card's key, from this phone's words, asked once in a RESTORE and only where something is to be signed. */
      var keyAsked = /** @type {?Promise<string>} */ (null);
      var keyNow = function () {
        if (!keyAsked) {
          keyAsked = p2pkKeyAt(row.refundIndex, 60000).then(function (j) {
            var key = String((j && j.privkey) || '').toLowerCase();
            if (!/^[0-9a-f]{64}$/.test(key) || String((j && j.pubkey) || '').toLowerCase() !== row.refundKey) {
              throw cardError('no-key', 'This phone’s words do not give the key that card was set up with.');
            }
            return key;
          });
        }
        return keyAsked;
      };
      // the nonces of a list of a card's proofs, by their secrets
      var noncesIn = function (list) {
        return (list || []).map(function (pr) { var q = cardSecretParts(pr && pr.secret); return q ? String(q.nonce) : ''; }).filter(Boolean);
      };
      // a take-back row's pieces as the mint is shown them, less any witness: what is signed again where its swap is tried in parts
      var bareOf = function (t) {
        var tok = null;
        try { tok = FoxyWallet.tokenInfo(t.token); } catch (eT) { tok = null; }
        return ((tok && tok.proofs) || []).map(function (p) { return { id: String(p.id), amount: satsOf(p.amount), secret: String(p.secret), C: String(p.C) }; });
      };
      /* A take-back's rows for `mine` (bare proofs of one unit, `u`, at `uw`'s mint), signed by this phone's key and not yet written:
       * [{ back, group }]. A one-signature card's (format 4) one a set of one date and one refund key, CARD_SWAP_MOST pieces at most, each
       * with its swap set out and written first (`cardSwapPlan`, `cardSwapWrite`); any other card's, one row of them all. A set with no key
       * here is counted `noKey`, one worth no more than the mint's fee `dust`, and neither has a row. */
      /* `opt.pass`: the pieces are this phone's own (vouched) and the mint has just said every one is unspent: one set of them may have
       * the RESTORE's one pass past the budget (`passTake`). */
      var signRows = function (uw, u, mine, key, opt) {
        var out = /** @type {Array<{back: any, group: any[]}>} */ ([]);
        var ids = /** @type {Object<string, boolean>} */ ({});
        var idFor = function (base) {
          var id = cardBackId(base);
          for (var k = 2; ids[id]; k++) id = cardBackId(base + '-x' + k);
          ids[id] = true;
          return id;
        };
        var rowFor = function (pieces, base) {
          return Object.assign({ id: idFor(base), token: encodeToken(mintOf(uw), pieces, u), worth: sumProofs(pieces), over: 0, all: true,
                                 card: cardKey, memo: 'from card', lost: true, at: Date.now() }, cardFig(u, 0));
        };
        // (format 5, a card of 1.23 that held both units, is filed as 4: its secrets are format 4's)
        if (cardAllFormat(row.format)) {
          /* (2.3: the pieces of one date and one refund key sign together, each such set with its own key, r + u of its date; a set
           * whose refund key no secret this phone holds gives is not taken back, and is said so, and the others are) */
          var sets = {};
          mine.forEach(function (pr) {
            var parts = cardSecretParts(pr.secret);
            var at = parts ? (parts.date + '|' + parts.key + '|' + parts.refundKey) : '';
            (sets[at] = sets[at] || []).push(pr);
          });
          var groups = [];
          Object.keys(sets).forEach(function (at) { groups = groups.concat(cardAllGroups(sets[at], CARD_SWAP_MOST)); });
          /* One set's error costs that set alone (review of b30/card-money-fix, H1b part 3): it is said as not answered, and the sets
           * after it are set out as ever. Only where every set failed, and none was left for a reason of its own, is the first error the
           * batch's. */
          var failed = /** @type {any[]} */ ([]), settled = 0;
          return groups.reduce(function (chain, group) {
            return chain.then(function () {
              var gkey = cardRefundPriv(cardKey, key, group[0].secret, row.refundKey);
              if (!gkey) {
                why.noKey += sumProofs(group);
                settled += 1;
                console.warn('[foxy] card: ' + cardSaid(sumProofs(group), u) + ' of a lost card is locked under a secret of the card’s this phone does not hold; left, and the rest taken back');
                return null;
              }
              /* (a set worth no more than the mint charges to take it in can never come back: counted as `dust`, and the
               * other dates taken back, as `cdTakeBack` does. Nothing was signed, counted or sent for it) */
              var fee = swapFeeFor(uw, group.map(function (p) { return { id: p.id, amount: p.amount, secret: p.secret, C: p.C }; }));
              if (!(sumProofs(group) - (isFinite(fee) && fee > 0 ? fee : 0) > 0)) { dustOf(group, u); settled += 1; return null; }
              /* Room in the one budget before the set's swap is set out (`takeBudget`, 07-request-delivery.js `runClaim`): its counters
               * are written in the ledger of counters reserved as `cardSwapPlan` reserves them (03-seed-counters-logs.js `counterOutBegin`),
               * so a kill, a throw or an error after it leaves them counted where they lie. A set with no room gets no swap and no
               * counters, and waits (`paused`) for a later RESTORE; one budget for every set, however many dates a holder of the PIN
               * planted (review of b30/card-money, H1). */
              return takeBudget(uw, u, cardGroupOuts(uw, group)).then(function (claim) {
                if (!claim) claim = passTake(uw, u, group, opt);
                if (!claim) { pausedFor(uw, u, group, !!(opt && opt.refused)); settled += 1; return null; }
                return cardSwapPlan(uw, group).then(function (plan) { runClaimEnd(claim); return plan; },
                                                    function (e) { runClaimEnd(claim); throw e; });
              }).then(function (plan) {
                if (!plan) return null;
                // the library's own signer, given the whole message: (proofs, key, logger, message)
                var by = CT.signP2PKProofs([plan.inputs[0]], gkey, undefined, plan.message)[0];
                var one = /** @type {any} */ ({ id: plan.inputs[0].id, amount: plan.inputs[0].amount, secret: plan.inputs[0].secret, C: plan.inputs[0].C,
                                                witness: typeof by.witness === 'string' ? by.witness : JSON.stringify(by.witness) });
                var good = false;
                try { good = CT.isP2PKSpendAuthorised(one, undefined, plan.message) === true; } catch (e) { good = false; }
                if (!good) throw cardError('too-soon', 'The mint would not take this phone’s key for that card yet.');
                cardSwapWrite(plan, null);
                var made = rowFor([one].concat(plan.inputs.slice(1)), 'cardback-' + plan.id);
                out.push({ back: made, group: group });
                return null;
              }).then(null, function (e) {
                if (e && e.card === 'not-enough') { dustOf(group, u); settled += 1; return null; }
                failed.push(e);
                why.noAnswer += sumProofs(group);
                console.warn('[foxy] card: ' + cardSaid(sumProofs(group), u) + ' of a lost card could not be set out (' + String((e && e.message) || e).slice(0, 120) + '); it waits, and the rest are taken back');
                return null;
              });
            });
          }, Promise.resolve()).then(function () {
            if (!out.length && failed.length && !settled) throw failed[0];
            return out;
          });
        }
        var signed = CT.signP2PKProofs(mine, key);
        var bad = signed.filter(function (pr) { try { return !CT.isP2PKSpendAuthorised(pr); } catch (e) { return true; } });
        if (bad.length) return Promise.reject(cardError('too-soon', 'The mint would not take this phone’s key for that card yet.'));
        out.push({ back: rowFor(signed, 'cardback-' + piecesFingerprint(signed)), group: mine });
        return Promise.resolve(out);
      };
      /* The run of counters the mint has signed nothing for at `uw`'s mint and unit, with the room taken by what is about to reserve
       * (07-request-delivery.js `runAhead`, CARD_REFUSED_OUTS_MOST), and a heal asked where it would not leave room for `outs` more: a swap
       * of one of this phone's own pieces there, whose signed outputs end the run (20-helpers.js `_requestHeal`; at most
       * REQUEST_HEAL_FEES_DAY in fees a day at a mint that charges). Asked again at each time the budget is met, until one leaves no room
       * (nothing to swap, the day's fees spent), and then not again in this RESTORE. Rows a killed page set out are on the ledger of
       * counters reserved like any other reservation, and so in the run. */
      var healGone = false;
      var dustOf = function (group, u) {
        why.dust += sumProofs(group);
        console.log('[foxy] card: ' + cardSaid(sumProofs(group), u) + ' of a lost card is worth no more than the mint charges to take it back: left, and the rest taken back');
      };
      /* `refused`: pieces the mint turned down as pieces it never made, not split again for the budget (`pausedRefused`); else pieces
       * never sent, held back so that a restore from the words still finds what comes after them. Both are in `paused`. */
      var pausedSaid = false;
      var pausedFor = function (uw, u, group, refused) {
        why.paused += sumProofs(group);
        if (refused) why.pausedRefused += sumProofs(group);
        if (pausedSaid) return;
        pausedSaid = true;
        console.warn('[foxy] card: ' + runAhead(mintOf(uw), u) + ' outputs refused or set out in a row at this mint: the rest of a lost card\u2019s take-back waits, so that a restore from the words still finds what comes after');
      };
      // whether `outs` more fit, a heal asked first where they do not: asked before a split, which then takes its halves' own room
      var budgetFor = function (uw, u, outs) {
        var at = mintOf(uw);
        var fits = function () { return runAhead(at, u) + outs <= CARD_REFUSED_OUTS_MOST; };
        if (fits() || healGone || at !== hereMint) return Promise.resolve(fits());
        var h;
        try { h = Promise.resolve(FoxyWallet._requestHeal(u)); } catch (eH) { h = Promise.resolve(null); }
        var after = function () { var ok = fits(); if (!ok) healGone = true; return ok; };
        return h.then(after, after);
      };
      /* Room for `outs` more taken (07-request-delivery.js `runClaim`, named a take-back's), a heal asked first where there is none.
       * Resolves the claim, or null with nothing taken. The caller reserves nothing without one, and ends it once its swap is set out. */
      var takeBudget = function (uw, u, outs) {
        var at = mintOf(uw);
        var take = function () { return cardRunClaim(uw, u, 'take-back', outs, CARD_REFUSED_OUTS_MOST); };
        var c = take();
        if (c || healGone || at !== hereMint) return Promise.resolve(c);
        var h;
        try { h = Promise.resolve(FoxyWallet._requestHeal(u)); } catch (eH) { h = Promise.resolve(null); }
        var after = function () { var m = take(); if (!m) healGone = true; return m; };
        return h.then(after, after);
      };
      /* The one pass past the budget a RESTORE gives (review of b30/card-money-fix, M3): the owner's own money waited for as long as the run
       * stayed full, with no heal possible (dollars at a mint that charges fees, or no piece of this phone's there). One set of pieces this
       * phone vouches for and the mint has just said are all unspent (`opt.pass`), of CARD_OUTPUTS_MOST outputs at the most, may go while
       * the run with it stays within REQUEST_RUN_MOST: under every line the request path stops at, and far under the restore gap. Its
       * pieces are marked first (`cardFiledPassed`) and never have the pass again: refused, the mint calls them spent at the next RESTORE,
       * and they wait as any other. Answers the room taken (`runClaim`), or null. */
      var passUsed = false;
      var passTake = function (uw, u, group, opt) {
        if (passUsed || !(opt && opt.pass)) return null;
        var outs = cardGroupOuts(uw, group);
        if (outs > CARD_OUTPUTS_MOST) return null;
        var at = mintOf(uw);
        if (runAhead(at, u) + outs > REQUEST_RUN_MOST) return null;
        if (!cardFiledPassed(cardKey, noncesIn(group))) return null;
        var c = cardRunClaim(uw, u, 'take-back', outs, REQUEST_RUN_MOST);
        if (!c) return null;
        passUsed = true;
        console.warn('[foxy] card: past the take-back budget, one set of this phone\u2019s own pieces the mint calls unspent goes once (' + outs + ' outputs)');
        return c;
      };
      /* A take-back row sent to the mint (`again`: a row written before, asked again, `cardSwapTaken`). Its answer is counted, and the
       * RESTORE goes on with the rest:
       *   made: its pieces are back, and stamped off the card's row at the end (`taken`);
       *   spent and not given back (`unrestored`): kept, said, asked again at later RESTOREs, as ever;
       *   refused as pieces the mint did not sign ("not verified", or a C it could not read, `cardRefusal`'s `notVerified`), or let go
       *     so over days (`bad-pieces`): a row of more than one piece is taken back again in halves (`splitRow`), so that one piece the
       *     mint will not take costs only itself (red team 2026-11-26 F2); one piece alone waits, and is given up after days
       *     (`cardRefusal`, its file's `upWhy`);
       *   no answer, or no answer yet (`waiting`): the row is kept as it is, and asked again at the next settle or RESTORE (F1); this
       *     RESTORE says it as `noAnswer` and goes on, never signing those pieces again;
       *   anything else ends this RESTORE, as ever. */
      var sendRow = function (uw, u, back, group, again) {
        firstId = firstId || back.id;
        held = held.concat(noncesIn(group));
        /* A row of a format-4 card had its swap set out, and its counters reserved, as it was signed (`signRows`, which checked the
         * budget first): sending it uses no new counter, and may end the run. Any other card's row sets its swap out as it is first
         * sent (`cardSwapTaken`): that first sending is held to the budget, and past it the row waits as it is, said `paused`, asked
         * again at a later RESTORE (review of b30/card-money, H1: the budget's answer was not read). */
        var first = !cardAllFormat(row.format) && !cardRowSetOut(back);
        // (room taken before its swap is set out as it is sent, `takeBudget`, and let go once that sending is answered)
        return (first ? takeBudget(uw, u, cardRowOuts(back)) : Promise.resolve(true)).then(function (c) {
          if (!c) { pausedFor(uw, u, group, false); return null; }
          var end = function () { if (c !== true) runClaimEnd(c); };
          return sendNow(uw, u, back, group, again).then(function (r) { end(); return r; }, function (e) { end(); throw e; });
        });
      };
      var sendNow = function (uw, u, back, group, again) {
        return Promise.resolve().then(function () {
          return cardSwapTaken(Object.assign({}, back, { u: u }), again);
        }).then(function (got) {
          totals[u] = (totals[u] || 0) + ((got && got.amount) || 0);
          taken = taken.concat(noncesIn(group));
          retired(noncesIn(group));
          /* (stamped off the card's row now, not only when the RESTORE ends: a kill before its end leaves no piece this phone has
           * swapped in looking left, to be signed again into a swap the mint can only call spent) */
          cardFiledSpent(cardKey, noncesIn(group), true);
          try { cardTookBackNonces(cardKey, noncesIn(group)); } catch (eT) {}
        }, function (e) {
          var kind = e && e.card;
          if (kind === 'unrestored') { why.unrestored += Number(e.owed) || 0; return null; }
          if ((kind === 'waiting' && e.notVerified) || kind === 'bad-pieces') {
            /* Each swap the mint refuses has used its outputs' counters for nothing, on the ledger of counters reserved since they were
             * reserved (03-seed-counters-logs.js `counterOutRun`). Asked again, a row posts the outputs it was made with
             * (`cardSwapFor`), and burns no more. A row of more than one piece is split only where its two halves fit what is left of
             * the budget (together they take about as many outputs as the row), after one heal where they do not (`budgetFor`). Past
             * it the row waits as it is, said as such (`paused`), and is asked again, burning nothing, at the next RESTORE, which
             * splits it once a swap signed at this mint (a payment received, a heal) has ended the run. */
            var outs = cardRowOuts(back);
            if (group.length > 1) {
              return budgetFor(uw, u, outs).then(function (fits) {
                if (fits) return splitRow(uw, u, back, group);
                pausedFor(uw, u, group, true);
                return null;
              });
            }
            if (kind === 'bad-pieces') { why.refused += sumProofs(group); return null; }
            why.noAnswer += sumProofs(group);
            return null;
          }
          if (kind === 'waiting') { why.noAnswer += sumProofs(group); return null; }
          throw e;
        });
      };
      /* A row of more than one piece the mint has refused as pieces it did not sign, taken back again in two halves: both signed, then
       * written in the old row's place in one write (so a kill before it leaves the old row, and after it the two, never both, and no piece
       * is in two rows the mint may still take), then sent in turn. A half refused so is halved again, down to single pieces: a set of n
       * pieces makes at most 2n - 1 swaps in one RESTORE, and leaves at most n rows. The old row's swap was refused outright, so nothing
       * came of its outputs, and its record goes (`dropSwapsInto`). */
      var splitRow = function (uw, u, back, group) {
        var half = Math.ceil(group.length / 2);
        var halves = [group.slice(0, half), group.slice(half)];
        return keyNow().then(function (key) {
          var made = /** @type {Array<{back: any, group: any[]}>} */ ([]);
          return halves.reduce(function (chain, part) {
            return chain.then(function () { return signRows(uw, u, part, key, { refused: true }); }).then(function (rs) { made = made.concat(rs); });
          }, Promise.resolve()).then(function () {
            dropSwapsInto(back.id);
            mustSave(CARD_TAKEN, cardStore(CARD_TAKEN).filter(function (x) { return !(x && x.id === back.id); }).concat(made.map(function (m) { return m.back; })));
            console.warn('[foxy] card: the mint will not take a lost card’s take-back of ' + group.length + ' pieces as pieces it signed; taken back in halves, so that one it will not take costs only itself');
            return made.reduce(function (chain, m) {
              return chain.then(function () { return sendRow(uw, u, m.back, m.group, false); });
            }, Promise.resolve());
          });
        });
      };
      /* The take-backs of this card written before and not answered yet (F1: a RESTORE never signs again pieces such a row holds, whatever
       * left it waiting: no answer, a 500, words no table knows): each asked again, as a settle asks it (`cardSettle`), and counted as
       * above. A row that names a C no mint can read (written before such pieces were left out) can never be taken: its swap's record
       * goes, those pieces are given up on the file (`no-point`), and the rest, where no other row holds them, are taken back in a row of
       * their own, in its place. */
      var held = /** @type {string[]} */ ([]);
      var askWaiting = function () {
        var rows = cardStore(CARD_TAKEN).filter(function (t) { return t && t.lost && t.card === cardKey && t.token && !t.unrestored && !t.superseded; });
        return rows.reduce(function (chain, t) {
          return chain.then(function () {
            var tu = cardRowUnit(t);
            var bare = bareOf(t);
            var amt = sumProofs(bare);
            var at = cardRowMint(t);
            if (at && at !== hereMint) return null;
            if (FoxyWallet.txSeen(t.id)) {
              cardTakenFound(t.id);
              totals[tu] = (totals[tu] || 0) + Math.max(0, (Number(t.worth) || 0) - (Number(t.cardChange) || 0));
              taken = taken.concat(noncesIn(bare));
              return null;
            }
            var noPoint = bare.filter(function (p) { return !cardCParses(p.C); });
            if (!noPoint.length) {
              if (Number(t.spentLast) > 0 && Date.now() - Number(t.spentLast) < CARD_SPENT_EVERY) { held = held.concat(noncesIn(bare)); why.noAnswer += amt; return null; }
              asked += amt;
              return cardWalletFor(tu, w, false).then(function (uw) { return sendRow(uw, tu, t, bare, true); });
            }
            cardFiledGivenUp(cardKey, noncesIn(noPoint), 'no-point');
            why.noPoint += sumProofs(noPoint);
            var rest = bare.filter(function (p) { return noPoint.indexOf(p) < 0 && held.indexOf(noncesIn([p])[0]) < 0; });
            dropSwapsInto(t.id);
            if (!rest.length) {
              mustSave(CARD_TAKEN, cardStore(CARD_TAKEN).filter(function (x) { return !(x && x.id === t.id); }));
              return null;
            }
            asked += sumProofs(rest);
            return Promise.all([cardWalletFor(tu, w, false), keyNow()]).then(function (got) {
              var uw = got[0];
              return signRows(uw, tu, rest, got[1]).then(function (made) {
                mustSave(CARD_TAKEN, cardStore(CARD_TAKEN).filter(function (x) { return !(x && x.id === t.id); }).concat(made.map(function (m) { return m.back; })));
                return made.reduce(function (chain2, m) { return chain2.then(function () { return sendRow(uw, tu, m.back, m.group, false); }); }, Promise.resolve());
              });
            });
          });
        }, Promise.resolve());
      };
      var asked = 0;
      // what is due now and what waits, read from the file after the rows kept are asked again (`afterDue`)
      var due = /** @type {any[]} */ ([]), dueNonces = /** @type {string[]} */ ([]), later = 0, soonest = 0;
      var noPoint = /** @type {string[]} */ ([]), noKeyFor = /** @type {string[]} */ ([]), unkeyed = /** @type {any[]} */ ([]);
      return cardSecretsLoad(cardKey).then(null, function () { return null; }).then(checkAgain).then(askWaiting).then(function () {
        // (the file as the posting again has left it: pieces it gave up are spent there now)
        var fresh = cardsOnFile()[cardKey];
        if (fresh && fresh.pieces && typeof fresh.pieces === 'object') pieces = fresh.pieces;
        // (every row of this card's still kept holds its pieces: one the mint said was spent, and one not answered yet, F1)
        var inFlight = {};
        held.forEach(function (n) { inFlight[n] = true; });
        cardStore(CARD_TAKEN).forEach(function (t) {
          if (!t || !t.lost || t.superseded || t.card !== cardKey || !t.token) return;
          cardRowNonces(t).forEach(function (n) { inFlight[n] = true; });
        });
        due = []; dueNonces = []; later = 0; soonest = 0; noPoint = []; noKeyFor = []; unkeyed = [];
        Object.keys(pieces).forEach(function (nonce) {
          var x = pieces[nonce];
          if (!x || !x.date || x.spent) return;
          if (inFlight[nonce] || x.givenUp) return;
          /* (a piece at another mint is taken back there: counted as left, so the card is not marked taken back, P2-H9; one gone from
           * the card is not, as `later` counts none) */
          if (cardPieceMint(row, x) !== hereMint) { if (!x.gone) elsewhere += satsOf(x.amount); return; }
          if (taken.indexOf(nonce) >= 0) return;
          if (x.date + after > now) {
            if (!x.gone) { later += satsOf(x.amount); soonest = soonest ? Math.min(soonest, x.date) : x.date; }
            return;
          }
          /* (a C that is no point: no mint signed it, and a swap that named it is a request no mint can read, so it would hold every
           * other piece of its swap back. Never sent: given up on the file, with why, F1) */
          if (!cardCParses(x.C)) { noPoint.push(nonce); why.noPoint += satsOf(x.amount); return; }
          var pf = null;
          try { pf = cardFiledProof(w, cardKey, row, nonce, x); }
          catch (e) { why.unknown += satsOf(x.amount); return; }
          /* (an amount the mint's keyset has no key for: no mint signed it, and its swap cannot even be set out ("Undefined key for amount"),
           * which ended the whole RESTORE and left the real pieces after it. Given up on the file, as a C that is no point is, with why;
           * counted with those. Review of b5/card-planted, fix 3) */
          var ksF = null;
          try { ksF = keysetFor(w, String(pf.id)); } catch (eK) { ksF = null; }
          if (ksF && ksF.keys && !Object.prototype.hasOwnProperty.call(ksF.keys, String(satsOf(pf.amount)))) {
            noKeyFor.push(nonce); why.noPoint += satsOf(x.amount); return;
          }
          // (a keyset this phone holds no keys for: asked of the mint below, before anything is set out, `keyedOrNot`)
          if (!ksF) { unkeyed.push({ pf: pf, nonce: nonce, x: x }); return; }
          due.push(pf); dueNonces.push(nonce);
        });
        return keyedOrNot().then(afterDue);
      });
      /* Pieces whose keyset this phone holds no keys for, asked of the mint by id (02-dleq-lock-holds-imports.js `keysFetchMissing`, the
       * wallet of the keyset's unit) before anything is set out. Its keys had: taken back with the rest. The mint's own no (the id is not
       * one of its keysets): no mint of this card's signed them, and they are given up on the file as an amount with no key is
       * (`no-keyset`), never set out. Set out, such a piece's swap could not even be made ("not a keyset of this mint"), which ended the
       * whole batch after every set before it had its counters reserved: 288 counters a RESTORE that nothing counted, four RESTOREs past the
       * restore gap (review of b30/card-money-fix, H1b part 2). No answer: they wait, said as not answered, and the rest go. */
      function keyedOrNot() {
        if (!unkeyed.length) return Promise.resolve();
        var byUnit = /** @type {Object<string, any[]>} */ ({});
        unkeyed.forEach(function (e) {
          var u = keysetUnit(row.mint, e.pf.id, w) || rowUnit;
          (byUnit[u] = byUnit[u] || []).push(e);
        });
        var noKeyset = /** @type {string[]} */ ([]);
        return Object.keys(byUnit).reduce(function (chain, u) {
          return chain.then(function () { return cardWalletFor(u, w, false); }).then(function (uw) {
            var list = byUnit[u];
            var ids = list.map(function (e) { return String(e.pf.id); }).filter(function (id, k, all) { return all.indexOf(id) === k && !keysetFor(uw, id); });
            return keysFetchMissing(uw, ids).then(function (said) {
              list.forEach(function (e) {
                var ks = keysetFor(uw, String(e.pf.id)) || keysetFor(w, String(e.pf.id));
                if (ks && ks.keys && !Object.prototype.hasOwnProperty.call(ks.keys, String(satsOf(e.pf.amount)))) { noKeyFor.push(e.nonce); why.noPoint += satsOf(e.x.amount); return; }
                if (ks) { due.push(e.pf); dueNonces.push(e.nonce); return; }
                if (said === 'no') { noKeyset.push(e.nonce); why.noPoint += satsOf(e.x.amount); return; }
                why.noAnswer += satsOf(e.x.amount);
              });
            });
          }, function () { byUnit[u].forEach(function (e) { why.noAnswer += satsOf(e.x.amount); }); });
        }, Promise.resolve()).then(function () {
          if (!noKeyset.length) return;
          cardFiledGivenUp(cardKey, noKeyset, 'no-keyset');
          console.warn('[foxy] card: ' + noKeyset.length + ' piece(s) on a lost card\u2019s file name a keyset its mint says is not one of its own, so no mint of this card\u2019s signed them; given up, and the rest taken back');
        });
      }
      function afterDue() {
        if (noKeyFor.length) {
          cardFiledGivenUp(cardKey, noKeyFor, 'no-key');
          console.warn('[foxy] card: ' + noKeyFor.length + ' piece(s) on a lost card’s file are of an amount its mint has no key for, so no mint signed them; given up, and the rest taken back');
        }
        if (noPoint.length) {
          cardFiledGivenUp(cardKey, noPoint, 'no-point');
          console.warn('[foxy] card: ' + noPoint.length + ' piece(s) on a lost card’s file are no point on the curve, so no mint signed them; given up, and the rest taken back');
        }
        if (why.unknown) console.warn('[foxy] card: ' + cardSaid(why.unknown, rowUnit) + ' of a lost card cannot be asked about: this phone does not know the card’s keys for those pieces');
        var something = why.unknown + why.unrestored + why.spentElsewhere + asked + Object.keys(totals).reduce(function (n, u) { return n + totals[u]; }, 0);
        if (!due.length) {
          if (later > 0 && !(something > 0)) throw cardError('too-soon', 'That card can be taken back a day after its date.', { date: soonest, after: soonest + after, sats: later });
          // (a card whose pieces on file are all spent or taken back answers nothing taken, as ever; one with none on file, `nothing`)
          var filedAny = Object.keys(pieces).some(function (n) { return !!(pieces[n] && pieces[n].date); });
          if (!(something > 0) && !again.length && !filedAny) throw cardError('nothing', 'Nothing is known to be left on that card.');
          return finish(later);
        }
        return cardFiledStates(w, cardKey, due).then(function (states) {
          return takeBackLive(due, dueNonces, states, later);
        });
      }
      function finish(later) {
        // what was swapped in is off the card's row; the row is taken back once nothing is left for later, or unsaid
        cardFiledSpent(cardKey, taken, true);
        // (and the very pieces this take-back swapped in, for the openings their payments' change made: 08a-flashcard.js `cardTookBackOf`)
        try { cardTookBackNonces(cardKey, taken); } catch (eT) {}
        var open = why.pending + why.noAnswer + why.unknown + why.noKey + why.unrestored + why.paused;
        var all = cardsOnFile();
        /* (not "Restored to this phone" where nothing came back and what was there was given up as spent by somebody else: that row
         * reads Empty) */
        var cameBack = Object.keys(totals).some(function (u) { return totals[u] > 0; });
        // (a row of this card's still kept, spent and not given back or not answered yet: the card is not taken back while it is)
        var kept = cardStore(CARD_TAKEN).some(function (t) { return t && t.lost && !t.superseded && t.card === cardKey; });
        if (all[cardKey] && !(later > 0) && !(elsewhere > 0) && !(open > 0) && !kept && (cameBack || !(why.spentElsewhere > 0))) { all[cardKey].takenBack = Date.now(); save(CARDS, all); }
        if (elsewhere > 0) console.log('[foxy] card: ' + cardSaid(elsewhere, rowUnit) + ' of it is at another mint, and is taken back there');
        Object.keys(totals).forEach(function (u) {
          if (totals[u] > 0) console.log('[foxy] card: ' + cardSaid(totals[u], u) + ' taken back from a card with this phone’s own key');
        });
        var out = /** @type {any} */ (Object.assign(cardGot(rowUnit, totals[rowUnit] || 0), { hash: firstId, later: later }, why));
        // the other unit, where a card's row held both (it should not): said apart, never added in
        var also = Object.keys(totals).filter(function (u) { return u !== rowUnit && totals[u] > 0; });
        if (also.length) {
          console.warn('[foxy] card: a card taken back held pieces of more than one unit; each was taken back apart');
          out.also = also.map(function (u) { return cardGot(u, totals[u]); });
        }
        return out;
      }
      function takeBackLive(due, dueNonces, states, later) {
          // what the mint says is unspent goes first; what it says is spent is sent all the same, after, in swaps of its own
          var live = due.filter(function (pr, i) { return states[i] === 'UNSPENT'; });
          /* (not a piece already off the card when this phone last read it, `gone`: the card let it go, and the mint saying it is spent
           * is what this phone's own read says too. It is taken back only where the mint holds it unspent, as ever.) */
          var tried = due.filter(function (pr, i) { return states[i] === 'SPENT' && !(pieces[dueNonces[i]] && pieces[dueNonces[i]].gone); });
          cardFiledUnspent(cardKey, dueNonces.filter(function (n, i) { return states[i] === 'UNSPENT'; }));
          // (noted and shown, never acted on: `cardFiledSpent`)
          cardFiledSpent(cardKey, dueNonces.filter(function (n, i) { return states[i] === 'SPENT'; }));
          due.forEach(function (pr, i) {
            if (states[i] === 'PENDING') why.pending += satsOf(pr.amount);
            else if (states[i] !== 'SPENT' && states[i] !== 'UNSPENT') why.noAnswer += satsOf(pr.amount);
          });
          if (!live.length && !tried.length) return finish(later);
          /* Which pieces this phone can vouch for (F2): those it put on the card itself, or whose mint proof held here, by the file's mark
           * (`cardRemember`'s `pv`) or by what this phone knows now (its record of its own loads, the proofs it has held). They are swapped
           * together, and every other piece apart from them, after them: a piece the mint will not take then spoils no piece of theirs. */
          var loadedRow = cardLoadedAll()[cardKey] || null;
          var realNow = cardRealSet(cardKey);
          var vouched = function (pr) {
            var n = noncesIn([pr])[0] || '';
            var x = pieces[n];
            return !!((x && (x.pv === 'own' || x.pv === 'dleq')) || realNow[n] || (loadedRow && cardLoadedIn(loadedRow, pr)));
          };
          return keyNow().then(function (key) {
            // by the unit of each piece's keyset (`keysetUnit`): the row's own where the keyset is not known here
            var batches = [];
            [live, tried].forEach(function (set) {
              var byUnit = {};
              set.forEach(function (pr) {
                var u = keysetUnit(row.mint, pr.id, w) || rowUnit;
                (byUnit[u] = byUnit[u] || []).push(pr);
              });
              Object.keys(byUnit).forEach(function (u) {
                var sure = byUnit[u].filter(vouched), unsure = byUnit[u].filter(function (pr) { return !vouched(pr); });
                // (the mint has just said every piece of `live` is unspent: the owner's own may have the one pass, `passTake`)
                if (sure.length) batches.push({ u: u, list: sure, pass: set === live });
                if (unsure.length) batches.push({ u: u, list: unsure });
              });
            });
            return batches.reduce(function (chain, b) {
              return chain.then(function () { return cardWalletFor(b.u, w, false); }).then(function (uw) {
                totals[b.u] = totals[b.u] || 0;
                /* Each row signed, written and sent before the next is signed: a kill leaves every row it wrote, each to be asked again, and
                 * none signed and not written. */
                return signRows(uw, b.u, b.list, key, { pass: !!b.pass }).then(function (made) {
                  return made.reduce(function (chain2, m) {
                    return chain2.then(function () {
                      mustSave(CARD_TAKEN, cardStore(CARD_TAKEN).concat([m.back]));
                      return sendRow(uw, b.u, m.back, m.group, false);
                    });
                  }, Promise.resolve());
                });
              });
            }, Promise.resolve()).then(function () { return finish(later); });
          });
      }
    },

    /* ---- money onto a card --------------------------------------------------
     *
     * Two steps, so the mint is asked before the card is: `cardPrepare` makes
     * the pieces (a locked send from this phone's balance, to the card's key)
     * and files them as owed to the card; `cardWrite`, in a tap with the PIN,
     * writes whatever is owed to that card onto it. A tap that is cut short,
     * or a wrong PIN, leaves the pieces owed, and the next tap finishes it.
     * `cardAdd` is both in one tap, card first. */

    /* Does a load of `sats` fit the card, before anything is made? The keypad
     * asks as the amount is typed (ADD FUNDS), with the card it read a moment
     * ago, and refuses an amount the card has no room for, so THE CARD IS FULL
     * is said at the keypad and not after the tap.
     *
     * The very cut `cardPrepare` makes and refuses on (`cardLoadCut`), in the
     * words it refuses in. Answers { ok, why, sats, rounded, room }: `why`
     * empty when it fits, `sats` what the cut comes to and `rounded` how many
     * of those the places forced on top of the amount asked, `room` the
     * card's free places. Null where the wallet cannot say: no wallet, no
     * card, or one that has not been set up. Local, and at once. */
    /* `sats` is in the card's own unit (cents for a dollar card), whose keyset the cut is made with (`cardWalletNow`). */
    /* (`unit`: on a card of 1.23 the unit the load is in, either of its two; the card as that unit is cut, `cardInUnit`) */
    cardLoadFits: function (card, sats, unit) {
      var want = Math.round(Number(sats));
      if (!(want > 0) || !card || !card.info || !card.info.setUp) return null;
      if (card.units) card = cardInUnit(card, unit || card.record.unit);
      var w = cardWalletNow((card.record && card.record.unit) || 'sat');
      if (!w) return null;
      var cut = cardLoadCut(w, card, want);
      return { ok: !cut.full, why: cut.full ? CARD_FULL_WORDS : '', sats: cut.ladder.sats,
               rounded: cut.ladder.extra, room: cut.room };
    },

    /* Pieces for `sats`, locked to this card, made and filed as owed to it.
     * `card` is what `cardLook` gave. Resolves { id, unit, amount, sats, hash,
     * rounded, pieces }.
     *
     * In the card's own unit: `sats` is the figure in it (cents for a dollar
     * card, which is loaded from this phone's dollars, on the dollar keyset and
     * at its fee, its drawer cut in cents from one cent up). `amount` in the
     * result is that figure, and `sats` the same for a bitcoin card and 0 for a
     * dollar one. `opts.unit`, where given (the unit the amount was typed in),
     * must be the card's: refused (`wrong-unit`) before anything is made. */
    cardPrepare: function (card, sats, opts) {
      /* `opts.moving`: the card is still at another mint and is on its way to
       * this one (`cardMoveLoad`). The pieces are made here, and their row
       * says so, so that the card is told its new mint before they are
       * written (`cardRepointFor`). */
      var moving = !!(opts && opts.moving);
      /* `opts.visit`: made on a card's visit to its own mint, as part of it (`cardLoadAcross`): not held for this phone to be home,
       * which is what everything else started during a visit waits for (99-proof-lock-and-export.js). */
      var onVisit = !!(opts && opts.visit && cardAway);
      /* `opts.toUnit`: a TRANSFER's pieces at a mint that issues no dollars, of a dollar card (`cardTransfer`): `card` is the card as
       * it will be there, in bitcoin, and the row says so, for the record its write gives the card first (`cardRepointFor`). */
      var toUnit = (opts && (opts.toUnit === 'sat' || opts.toUnit === 'usd')) ? opts.toUnit : '';
      /* `opts.only`: the key of the card these pieces are for (a card's swap, whose second tap is held to the card on the screen,
       * 26f-flashcard.js `fcSwapOn`). Any other card read at the tap is refused (`wrong-card`) before anything is made for it, so
       * nothing is owed to it and nothing is written on it. */
      if (opts && opts.only && !(card && card.key === opts.only)) {
        return Promise.reject(cardError('wrong-card', 'That is not the card on the screen. Nothing was put on it.'));
      }
      var want = Math.round(Number(sats));
      if (!(want > 0)) return Promise.reject(cardError('bad-amount', 'Ask for an amount above zero.'));
      var unit = (card && card.record && card.record.unit) || 'sat';
      /* A card of 1.23 holds both units at its one mint: a load of either is made for it, as the card in that unit (`cardInUnit`: its drawer,
       * its rows, its depth), and the card's own table says at the write whether it may take it. Before 1.23 a card takes its own unit alone. */
      var asked = (opts && opts.unit !== undefined && opts.unit !== null && opts.unit !== '') ? unitOf(opts.unit) : '';
      // (a card of 1.23 read without its pieces sorted by unit is sorted here, so it is never taken for a card of its record's unit alone)
      if (card && cardIs123(card) && card.record && !card.units) cardSortUnits(card);
      // (sats for a dollar card with no owner whose rate is not known to take them: nothing made, `cardSatsBlocked`)
      var blocked = cardSatsBlocked(card, asked);
      if (blocked) return Promise.reject(blocked);
      if (card && card.units && (asked === 'sat' || asked === 'usd' || !asked)) {
        card = cardInUnit(card, asked || unit);
        unit = card.record.unit;
      }
      if (asked && asked !== unit) {
        return Promise.reject(cardError('wrong-unit', 'This card holds ' + balanceWord(unit) + ', so it is loaded from your ' + balanceWord(unit) + '.',
                                        { cardUnit: unit, askUnit: asked }));
      }
      /* Sats for a card of 1.23 that has a limit and no rate, which would refuse them (6A99): said before anything is made, where the card
       * said its rate (to its holder) and this phone is not its owner, which would give it one at the write. */
      if (card && card.info && card.info.units && unit === 'sat' && card.info.rateSaid && !(Number(card.info.rate) > 0) && !card.mine
          && ((Number(card.info.limit) || 0) > 0 || (Number(card.info.tapLimit) || 0) > 0 || (Number(card.info.noPin && card.info.noPin.limit) || 0) > 0)) {
        // (a card with no owner has no phone to set it: the words say what can be done, `cardNoRateHolder`)
        if (!card.info.owner) return Promise.reject(cardError('no-rate-holder', CARD_NO_RATE_HOLDER_WORDS));
        return Promise.reject(cardError('no-rate', 'This card cannot take bitcoin until its owner’s phone sets it again. Nothing was put on it.'));
      }
      var w0;
      try { w0 = need(); } catch (e) { return Promise.reject(e); }
      var no = cardUnusable(card, w0, null, true);
      if (no && no.card !== 'empty' && !(moving && no.card === 'other-mint')) return Promise.reject(no);
      // a bitcoin card's load is made with the sat wallet at once, as ever; a dollar card's with the dollar wallet
      if (unit === 'sat') return cardPrepareIn(w0);
      return cardWalletFor(unit, w0, false).then(cardPrepareIn);
      function cardPrepareIn(w) {
      if (!card.info.setUp) return Promise.reject(cardError('no-record', 'Set this card up first.'));
      if (card.info.locked) return Promise.reject(cardRefused('6986'));
      /* A card with no owner cannot be loaded: nobody could change its PIN or its
       * limit, and a terminal that had the PIN could never be bounded or
       * corrected. Said before any money is made for it. */
      /* (From software 1.22 a card with a PIN and no owner is a holder's with no phone, and is loaded under that PIN: its
       * numbers are the holder's, set with the PIN.) */
      if (!card.info.owner && !(card.info.guests && card.info.pinSet)) return Promise.reject(cardError('no-owner', 'This card has no owner, so it cannot be loaded.'));
      // nor a set-up stopped before its claim: a refund key in its record and no owner (`cardHalfSetUp`)
      if (cardHalfSetUp(card)) return Promise.reject(cardError('no-record', 'Set this card up first.'));
      // nor a card that said it has no room for proofs (`cardNoRoomNote`), nor at a mint that gives none (`cardMintProves`)
      if (cardNoRoomOf(card.key)) return Promise.reject(cardError('no-proof-room', CARD_NO_ROOM_WORDS));
      // nor a 3.0 card with no room for its paid list, which takes no piece (`cardNoPaidList`)
      if (cardNoPaidList(card)) return Promise.reject(cardError('no-paid-list', CARD_NO_PAID_LIST_WORDS));
      if (!cardMintProves(w)) return Promise.reject(cardNoProofMint(mintOf(w)));
      /* The amount is cut like a cash drawer, to fill the gaps in what the card
       * holds (and has owed to it): the small rungs a few deep for paying small
       * amounts offline with exact change, the big value in a handful of large
       * proofs, and no more than CARD_LOAD_PIECES pieces (about half the card's
       * places), so the rest stay free for an online payment's change. An amount
       * that needs more has a shallower drawer, and is rounded up only where even
       * that is too many; `rounded` says by how much. A few more places are kept
       * for what the mint's fee may add. */
      // a card of 128 places is cut deep instead: eight of each small size, as far as the money goes (`cardDeepLadder`)
      /* And nothing larger than its limit on one tap, where it has one this phone was told
       * (`cardLimitCap`): a payment under the limit is then never made from a piece the
       * card waits for. Where that is more pieces than the places left, the rest goes in
       * larger ones (`cardCutUnder`), and `above` says how much. */
      var cut = cardLoadCut(w, card, want);
      var ladder = cut.ladder;
      /* (`opts.split`, GET CHANGE's pieces: made in swaps of at most `opts.split` outputs and no more than the mint takes in one request
       * with seventeen left for this phone's own, each its own row, so the load taps write whole rows, `cardChangeFill`) */
      var chunk = (opts && Number(opts.split) > 0) ? Math.max(1, Math.min(Math.floor(Number(opts.split)), mintArrayCap(w) - 17)) : 0;
      if (cut.full) return Promise.reject(cardError('full', CARD_FULL_WORDS));
      if (ladder.above > 0) console.log('[foxy] card: ' + cardSaid(ladder.above, unit) + ' of a top-up go on in pieces above the card\u2019s limit on one tap: the places for smaller ran out');
      /* Whether this mint's ecash fits a card, asked before any is made. It
       * was asked after: the pieces were made, locked to the card, found not
       * to fit, and the error left them filed nowhere. */
      var misfit = cardMintMisfit(w);
      if (misfit) return Promise.reject(misfit);
      var recoverable = !!card.record.refundKey;
      /* Locked to the card's keys for the load's date (2.3, keys per load): the card's key for it and its refund key for it, never the
       * card's own key. This phone works them out from the card's secret where it holds it (the card's holder, `cardSecretsLoad`), or
       * the card gave them in a tap with its PIN (`cardKeysAsk`). Where neither, nothing is made: refused before any money moves. On the
       * holder's phone only from c it trusts, never from the card's word (`cardKeysToLock`). */
      return cardLockKeys(card).then(function (lock) {
      var date = lock.date;
      var keys = lock.keys;
      cardDateTaken(card.key, date);
      var makeSome = function (sats, denominations) {
        return FoxyWallet.sendToken(sats, { unit: unit, lockTo: keys.key, lockUntil: date || undefined,
                                            refundTo: date ? keys.refund : undefined, sigAll: cardIsAll(card),
                                            denominations: denominations, purpose: 'card', cardVisit: onVisit || undefined });
      };
      var dens = ladder.denominations || [];
      if (chunk > 0 && dens.length > chunk && dens.reduce(function (a, b) { return a + b; }, 0) === ladder.sats) {
        var parts = [];
        for (var at = 0; at < dens.length; at += chunk) parts.push(dens.slice(at, at + chunk));
        console.log('[foxy] card: ' + dens.length + ' pieces made in ' + parts.length + ' swaps of at most ' + chunk);
        /* (outside review of Build 31, H4: a later swap that fails leaves the earlier ones filed and owed to the card; the error says which
         * and how much, `filedRows` and `filedSum`, so the caller never makes them again from its own money) */
        var filedList = /** @type {any[]} */ ([]);
        return parts.reduce(function (chain, part) {
          return chain.then(function (list) {
            return makeSome(part.reduce(function (a, b) { return a + b; }, 0), part).then(fileMade).then(function (m) { filedList.push(m); return list.concat([m]); });
          });
        }, Promise.resolve(/** @type {any[]} */ ([]))).then(null, function (e) {
          if (filedList.length && e && typeof e === 'object') {
            e.filedRows = filedList.map(function (m) { return m.id; });
            e.filedHashes = filedList.map(function (m) { return m.hash; });
            e.filedSum = filedList.reduce(function (n, m) { return n + satsOf(m.amount); }, 0);
          }
          throw e;
        }).then(function (list) {
          var sum = list.reduce(function (n, m) { return n + satsOf(m.amount); }, 0);
          return Object.assign({}, list[0], cardGot(unit, sum), { rows: list.map(function (m) { return m.id; }), hashes: list.map(function (m) { return m.hash; }),
                                                                 sizes: list.map(function (m) { return m.pieces; }), pieces: list.reduce(function (n, m) { return n + m.pieces; }, 0) });
        });
      }
      // `ladder.sats` is the cut's figure, in the card's unit (cents for a dollar card)
      return makeSome(ladder.sats, ladder.denominations).then(fileMade).then(function (m) { return chunk > 0 ? Object.assign(m, { rows: [m.id], hashes: [m.hash], sizes: [m.pieces] }) : m; });
      });
      function fileMade(made) {
          var n = cardMade(made);
          /* Filed first, whatever else is true of it. From this line the
           * pieces exist, only this card can spend them, and this row is how
           * they reach it: nothing that can throw comes before it. */
          var row = /** @type {any} */ (Object.assign({ id: made.hash, card: card.key, token: made.token, kind: 'load', forHash: made.hash, at: Date.now() }, cardFig(unit, n)));
          if (moving) { row.mint = mintOf(w); row.repoint = true; if (toUnit) row.toUnit = toUnit; }
          mustSave(CARD_OWED, cardStore(CARD_OWED).concat([row]));
          try { amendTx(made.hash, { memo: 'to card', card: card.key }); } catch (x) {}
          try { FoxyWallet.tag(made.hash, { to: 'card' }); } catch (x2) {}
          // what the token must be for the card to take it. Not so, it stays owed, and the error says that it is kept
          try { cardPiecesOf(made.token, card); } catch (e) {
            throw cardError('misfit-kept', String((e && e.message) || 'That ecash does not fit this card.')
              + ' It is kept for the card: nothing is lost, and it cannot be written yet.', Object.assign(cardGot(unit, n), { hash: made.hash }));
          }
          // (this phone's own swap made them: filed as its own, `pv`)
          if (recoverable) cardRemember(card, cardPiecesOf(made.token, card), false, true);
          console.log('[foxy] card: ' + cardSaid(n, unit) + ' made for a card, in ' + cardPiecesOf(made.token, card).length + ' pieces'
            + (ladder.extra ? ' (' + ladder.extra + ' more than asked, so there are fewer)' : '') + '; to be written at the next tap');
          return Object.assign({ id: row.id }, cardGot(unit, n), { hash: made.hash, rounded: ladder.extra, pieces: cardPiecesOf(made.token, card).length });
      }
      }
    },

    /* A tap: everything owed to this card is written onto it. Resolves
     * { card, sats, left } with the card as it now reads.
     *
     * Three ways to be allowed to, and one of them is asked for:
     *   `owner: true`  this phone's own proof that it owns the card lets this tap
     *                  load with no PIN (the card's grant): the PIN is never
     *                  asked for, and never known to this phone after set-up. A
     *                  phone that is not the owner is refused, with everything
     *                  still owed to the card;
     *   `change: true` the tap after a payment: the card lets pieces on with no
     *                  PIN then, once, for the change (`card.info.changeOwed`,
     *                  which it says of this tap). A card that does not is
     *                  refused ('pin-needed'), with everything still owed, and
     *                  the PIN is asked for;
     *   `pin`          the card's PIN is typed, as a till's is.
     * The card's day is not touched any way: loading gives it nothing back. */
    cardWrite: function (link, opts) {
      var unbound = cardPinUnbound(opts);
      if (unbound) return Promise.reject(unbound);
      var o = opts || {};
      var pin = '';
      var pinGiven = !(o.pin === undefined || o.pin === null || o.pin === '');
      /* No PIN given is a card with none (software 1.16): found out below, once the card is read, and written to by whoever
       * holds it, as the card takes it: no PIN and no grant. A card that has a PIN is refused as before, for want of one. */
      /* (with `owner`, a PIN passed is used only on a card of 3.0, which wants it; on any other its owner's grant loads it and the PIN is let
       * go unsent, so a stale one never fails the write: `ownerPin` keeps it until the card is read) */
      var ownerPin = '', ownerPinBad = null;
      if (!o.change && pinGiven) {
        try { pin = cardPinHex(o.pin); } catch (e) { if (!o.owner) return Promise.reject(e); ownerPinBad = e; }
        if (o.owner) { ownerPin = pin; pin = ''; }
      }
      var t = cardTalk(link);
      var wrote;
      var asOwner = !!o.owner;
      /* A till putting change back (or anything, under the PIN) reads a card
       * of 128 places the short way, before and after: it wants what the card
       * comes to and nothing else of what is on it. Its owner's phone reads
       * it whole, as it always has. */
      /* Its owner's phone too, now: what it writes it writes down itself
       * (`cardWriteOwed`), and what else is on the card it reads whole on
       * the card's own screen, which is where the bookkeeping is. */
      // (and its table of keysets, under the PIN: the write teaches it the keysets it was not taught, `cardTeachKeys`)
      var how = (pin || ownerPin) ? { short: true, table: true } : { short: true };
      /* The tap after a payment, putting its change on, does not ask the card to prove its key (AUTH, most of a second): the change is
       * the payer's own, the card checks the mint's proof of each piece as it takes it, and a pretend card gains nothing, since the
       * openings stay on the real card and its change is asked of the mint again at its next tap. */
      if (o.change && !o.owner && !pin) how.noAuth = true;
      /* `o.only`: the key of the card this flow read a moment ago (a send's second tap, a holder's card's first deposit, a swap's write,
       * 26f-flashcard.js `fcSendLoad`, `fcSwapWrite`): any other card is refused (`wrong-card`) before anything is written. The card is still
       * asked to prove its key in this tap (AUTH, a fresh nonce): its PIN key's signature covers the key alone and not a nonce, so a pretend
       * card replaying another card's key and that signature would pass every other check here, take a VERIFY it cannot open as 9000, and
       * have the pieces written to it, recorded as on the real card and on no card at all (review of 933181fe and 68c55971, M1). */
      // (`uncapped`: a write that is to take everything waiting for the card in this tap, the pickup's; the card read is marked, no global)
      var uncapped = !!o.uncapped;
      // (and asked again once this write lets the card go: a row it left in doubt, a write cut short, is asked of the mint for the next tap)
      var pruneAfter = null;
      var pruneLater = function () { if (pruneAfter) { var c0 = pruneAfter; cardWhenFree(function () { return cardOwedPrune(c0); }).then(null, function () { return 0; }); } };
      var before = null;
      // (a link that is not a sheet of the phone's, a card held to a reader in a suite, is timed from this write's own read)
      if (link && !link.one) { try { link.firstAnswerAt = 0; } catch (e0) {} }
      return cardLook(link, how).then(function (card) {
        before = card;
        if (o.only && card.key !== o.only) throw cardError('wrong-card', 'That is not the card that was read. Nothing was put on it.');
        if (uncapped) card.uncapped = true;
        if (card.info.pin === 'blocked') throw cardRefused('6983');
        if (!o.owner && !o.change && !pin && card.info.pinSet) throw cardError('bad-pin', 'A card PIN is 4 to 8 digits.');
        if (asOwner && !card.info.owner) throw cardRefused('6a90');
        /* A card of software 3.0 takes no load by its owner's grant alone (the card program: "The owner's grant opens no load"): its owner's
         * load wants the PIN as anybody's does, said before anything is written (`pin-needed`), and with it the PIN is shown and then the
         * grant given. A card of 2.3 is loaded by its owner as it always was.
         * The card's own change (LOAD_CHANGE) is no load: it goes on with no PIN on 3.0 as on 2.3, so an owner's change tap with no PIN
         * is let through where this phone holds change of the card's own for it, and `cardWriteOwed` puts that on and holds every load
         * row for a tap with the PIN (`pin-needed`). With none of the card's own change here, nothing could go on: said before anything
         * is written, as before. */
        if (asOwner && cardIs30(card) && card.info.pinSet) {
          if (ownerPinBad) throw ownerPinBad;
          pin = ownerPin;
          if (!pin && !cardStore(CARD_OWED).some(function (r) { return r && r.card === card.key && !r.stuck && Array.isArray(r.blind); })) {
            throw cardError('pin-needed', 'Card needs PIN entered.');
          }
        }
        ownerPin = '';
        // not the tap after a payment after all (a read came between, say): the PIN is what writes
        if (o.change && !o.owner && !card.info.changeOwed) throw cardRefused('6982');
        // (`inHandOnly`, the pickup's: THIS card's rows decide it; with nothing this phone can put on for it, nothing is written)
        if (o.inHandOnly && !(cardInHand(card.key) > 0)) throw cardError('nothing-in-hand', 'This phone holds nothing for that card to put on.');
        // what was found for this card is asked of the mint before any of it is written
        /* (what was found for this card is asked of the mint with the card let go, for the next tap: never while it is held, the keeper's rule;
         * a row in doubt waits until it has been asked, `cardWriteOwed`) */
        cardWhenFree(function () { return cardOwedPrune(card); }).then(null, function () { return 0; });
        pruneAfter = card;
        return Promise.resolve(0).then(function () {
          if (o.change && !o.owner) return null;
          // a card with no PIN (1.16) is written by whoever holds it: nothing to give
          if (!asOwner && !pin) return null;
          /* (1.23: under the PIN, and with the owner's grant too where this phone is the card's owner, as before every ADD FUNDS of such a
           * card: the holder's say in the tap, which a new currency on it wants and marks; a phone that is not its owner loads under the
           * PIN alone, as a till does) */
          if (!asOwner) {
            return cardVerify(t, card, pin).then(function () {
              card.pinGiven = true;
              /* (not asked of a card this phone is not the holder of: its grant is the holder's phone's alone, and the card answers 6A91 to
               * anybody else's, two commands for nothing, GET_NONCE and ALLOW_LOAD) */
              if (!(cardIs123(card) && card.info.owner) || !cardHolderOf(card.key, card.record && card.record.refundKey)) return null;
              return cardGrant(t, card.key).then(function (yes) { if (yes) { card.granted = true; card.mine = true; } }, function (e) {
                if (e && e.card === 'gone') throw e;
              });
            });
          }
          return (pin ? cardVerify(t, card, pin).then(function () { card.pinGiven = true; }) : Promise.resolve()).then(function () {
            return cardGrant(t, card.key);
          }).then(function (yes) {
            if (!yes) throw cardRefused('6a91');
            // (1.23: the holder's say in this tap, which marks a keyset it enters, and lets this phone give the card a rate it lacks, `cardLoadSend`)
            card.granted = true;
          });
        }).then(function () {
          // its used places freed before its record can change: their pieces were made under the record it has now (`cardFreeSpent`)
          return cardFreeSpent(t, card);
        }).then(function () {
          return cardRepointFor(t, card);
        }).then(function (moved) {
          if (moved) card.repointed = true;
          // (1.23: the price a rate is written at where the card wants one, and the held tap's askings for the screen)
          card.price = o.price;
          card.onHold = o.onHold;
          /* (GET CHANGE's load taps, `cardChangeFill`: `o.rows`, the rows of this tap alone, the rest left for the next; `o.fast`, the fast
           * PIN load on a card of 3.3, each piece with the mint's proof in the 33-byte form, `cardWriteOwed`) */
          card.fastPlain = !!o.fast && !!pin;
          return cardWriteOwed(t, card, o.progress, Array.isArray(o.rows) && o.rows.length ? o.rows : undefined);
        });
      }).then(function (r) {
        wrote = r;
        /* After the write, what the card comes to: from what was read before it and what went on, where that says it for certain
         * (`cardAfterWrite`); otherwise read again, the short way for an owner as for a till. */
        var after = cardAfterWrite(before, r);
        /* (the owner's read after (2026-11-22): what only its owner is told, its limits, rate, day, no-PIN window and log, is asked in
         * this same selection under the grant this write gave (`cardOwnerPart`), not by reading the card again from SELECT, which drops the
         * grant and asks for it again: about a third of a second on an iPhone 17. A load changes none of the record, the limits or the
         * rate; where this write changed what the owner's read shows otherwise (a rate written, a mint repointed, a new keyset in its table,
         * keysets taught, the card's own change), `cardAfterWrite` says null, or `cardOwnerAfter` does, and the card is read again.) */
        if (after && asOwner) return cardOwnerAfter(t, before, after, r);
        if (after) return after;
        // (the change tap's read after it asks no proof of the key either, as its read before did not: `how.noAuth`)
        return cardLook(link, asOwner ? { mine: true, short: true } : { short: true, noAuth: !!how.noAuth });
      }).then(function (card) {
        // (the mint asked after this write of what is in doubt, as the card reads now)
        if (pruneAfter && card && card.key === pruneAfter.key) pruneAfter = card;
        /* The line a phone test of the five seconds is read from: the pieces this write put on, the milliseconds from its first load
         * command to its last answer, and the card's time in the field, from its first answer in this sheet to its last. */
        try {
          var contact = (link && link.firstAnswerAt && link.lastAnswerAt) ? link.lastAnswerAt - link.firstAnswerAt : 0;
          console.log('[foxy] card: wrote ' + (Number(wrote.written) || 0) + ' piece(s) in ' + (Number(wrote.loadMs) || 0) + ' ms, contact ' + contact + ' ms from read to done');
        } catch (eLog) {}
        // a short read lists no nonces, and says nothing of which pieces have left the card
        if (!card.bare && card.record.refundKey && cardsOnFile()[card.key]) cardRemember(card, card.pieces, true);
        /* what MY CARDS says of it, where this phone owns it: the card as it is after this write (a set-up's first deposit, ADD FUNDS, a
         * payment's change, SEND > FOXY CARD to it), with no new read and whatever screen comes next (`cardSeenNote` holds to whose it is) */
        cardSeenNote(card);
        // what went on, in the card's unit: `amount`, and `sats` for a bitcoin card only (`back`, `change` and `refund` are in it too)
        // (`taught`: the keysets of its mint the card was taught in this tap, `cardTeachKeys`; `words`: what stopped a row, as the screen says it)
        var out = /** @type {any} */ ({ card: card, unit: wrote.unit || 'sat', amount: wrote.amount || 0, sats: wrote.sats, back: wrote.back || 0, change: wrote.change || 0, refund: wrote.refund || 0,
                 left: wrote.left.length, why: wrote.why || '', taught: wrote.taught || 0, words: wrote.words || '' });
        // (a card of 1.23 written in both units in the tap: the other, apart)
        if (wrote.also) out.also = wrote.also;
        // (what this write put on, for a change tap's rest, 26f-flashcard.js `fcChangeLeft`)
        out.wroteAmount = Number(wrote.wroteAmount) || 0;
        // the nonces this write put on the card, in order (a pickup proof names them: 08j-card-delivery.js `cdProve`)
        out.landed = (wrote.pieces || []).map(function (p) { return p && p.nonce; }).filter(Boolean);
        // and the rows it finished, whole (a row whose pieces were on the card already, from a tap cut short, among them)
        out.done = (wrote.done || []).slice();
        pruneLater();
        return out;
      }, function (e) { pruneLater(); throw e; }).then(function (out) {
        // what this phone made for a card and is still owed: dropped off for the card's next tap at any Foxy phone once it is let go (`cdHandOffSoon`)
        if (out.left > 0) cdHandOffSoon();
        return out;
      }, function (e) {
        cdHandOffSoon();
        /* (a refusal for want of the PIN names the card read in this tap, `pinCard`, so the PIN asked for next is held to that card and its
         * money alone, never to another card the screen last showed; outside audit B4-H07) */
        if (e && e.card === 'pin-needed' && before && before.key && !e.pinCard) { try { e.pinCard = before.key; } catch (x) {} }
        throw e;
      });
    },

    /* Both: read the card, make the pieces, write them (`opts.owner` or `opts.pin`, as `cardWrite`). The figure is `opts.amount` or
     * `opts.sats`, in the card's unit, and `opts.unit` (where given) must be the card's (`cardPrepare`).
     *
     * Two taps, and the card is never held while the mint is asked (the keeper's rule of 2026-11-21): the first reads it (its own change
     * looked into, as ADD FUNDS opens the card) and learns its keys for the load's date under the PIN where this phone does not hold them
     * (`cardKeysAsk`), and lets it go; the pieces are made with no card held; the second writes them, under the PIN, held to the same card
     * (`only`: the first tap's proof of it taken). `link` is the first tap's: a sheet of the phone's (`cardSession`) is let go after the
     * read (`link.release`) and the write gets a sheet of its own; a card held to a reader in a suite is selected again by the write; or
     * `opts.tap(fn)` runs `fn(link)` in a tap of the caller's own. Each tap shows the PIN once. */
    cardAdd: function (link, opts) {
      var unbound = cardPinUnbound(opts);
      if (unbound) return Promise.reject(unbound);
      var o = opts || {};
      if (!o.owner && !(o.pin === undefined || o.pin === null || o.pin === '')) { try { cardPinHex(o.pin); } catch (e) { return Promise.reject(e); } }
      /* the short way, as its owner: the cut needs the sizes of what is on the card, its room and its limit, not the pieces themselves;
       * and its own change looked into, as the app's ADD FUNDS opens the card first: what the mint signed for it is fetched and kept
       * (`cardOwnerChange`), and the write below, with the PIN, puts it on, the card taught first where it was not */
      var how = { short: true, mine: true, change: true };
      var seen = null;
      return cardLook(link, how).then(function (got) { return cardOwnerFinish(link, how, got); }).then(function (card) {
        seen = card;
        // the card the PIN was typed for, and no other: compared before anything is asked of it under the PIN (re-review N2, 2026-11-24)
        if (o.only && card.key !== o.only) throw cardError('wrong-card', 'That is not the card on the screen. Nothing was done to it.');
        // a card that has a PIN is written with it, or by its owner's grant: said before any money is made for it
        // (every load wants the PIN given in its tap: the owner's grant opens none, so none is made for a write without it)
        if ((o.pin === undefined || o.pin === null || o.pin === '') && card.info.pinSet) throw cardError('bad-pin', 'A card PIN is 4 to 8 digits.');
        /* (the keys the load is locked to: from c on the holder's phone, and on any other asked of the card under the PIN in this tap,
         * `cardKeysAsk`) */
        return FoxyWallet.cardKeysAsk(link, card, o.pin, { only: o.only || (o.anyCard === true ? card.key : undefined), unit: o.unit });
      }).then(function () {
        // the first tap is over: the card let go before the mint is asked
        /* (A note, re-review of ccce61fc, L5: the call still holds `link` in `cardHolding` until it ends, through the making and the second
         * tap, as `cardHeldRun` counts calls and not sheets. So an ask that waits for no card held, `cardWhenFree`, waits for the second
         * tap too, and none is made inside this call: `cardPrepare` asks the mint directly, with the first sheet let go.) */
        return (link && typeof link.release === 'function') ? Promise.resolve(link.release()).then(null, function () {}) : null;
      }).then(function () {
        return FoxyWallet.cardPrepare(seen, (o.amount !== undefined && o.amount !== null) ? o.amount : o.sats, { unit: o.unit, only: seen.key });
      }).then(function () {
        var write = function (l) { return FoxyWallet.cardWrite(l, { owner: !!o.owner, pin: o.pin, price: o.price, onHold: o.onHold, only: seen.key, progress: o.progress }); };
        if (typeof o.tap === 'function') return o.tap(write);
        if (link && typeof link.release === 'function') return FoxyWallet.cardSession('Tap the card again.', write);
        // (a card held to a reader in a suite, with no sheet to let go: the write's own read selects it again, as a new tap would)
        return write(link);
      });
    },

    /* The card's keys for the date the next load to it is locked to (2.3, keys per load), learnt in this tap under its PIN (GROUP_KEYS)
     * where this phone does not know them already: a phone that is not the card's holder knows a card's keys only from the card. `card`
     * is the card as read in this tap (`cardLook`). The date is noted as this phone's for the card (`cardDateTaken`), so that the load
     * made next takes it (`cardPrepare`). Resolves once they are known; rejects as a PIN shown to the card does (`bad-pin`, a wrong
     * PIN, `gone`), and `keys-needed` where there is no PIN to show. Nothing is made or written. */
    /* On the holder's phone the keys come from c alone: nothing is asked, and a c it does not trust now is `keys-needed` (CARD_KEYS_CHECK_WORDS).
     * Any other phone asks the card every time, in this tap: keys heard in an earlier tap (or said by a payment) are never what a load is
     * locked to. */
    /* `opts.only`: the key of the card the PIN was typed for: the card read before the PIN was asked, or, with the PIN typed first (the
     * keeper, 2026-12-02, option B), the card read in this tap, named by the page once it passed the PIN's checks. A PIN is sent to `card` only where that is the card named (`wrong-card` otherwise, and `no-card` with none named: re-review
     * N1, 2026-11-24, a PIN typed for one card sent to the next one read). */
    cardKeysAsk: function (link, card, pin, opts) {
      var ko = opts || {};
      if (pin !== undefined && pin !== null && pin !== '') {
        if (!(typeof ko.only === 'string' && ko.only)) return Promise.reject(cardPinUnbound({ pin: pin }));
        if (card && card.key && card.key !== ko.only) return Promise.reject(cardError('wrong-card', 'That is not the card the PIN was typed for. Nothing was asked of it.'));
        /* And never to a card that has not proved itself (AUTH) in the read it comes from, nor to one that is not set up with a PIN: the PIN
         * may have been typed before the card was tapped (the keeper, 2026-12-02, option B), and these are asked before VERIFY_PIN. */
        if (card && card.key && card.proved !== true) return Promise.reject(cardError('not-a-card', 'That card could not prove it is the card it says it is.'));
        if (card && card.info && !(card.info.setUp && card.info.pinSet)) return Promise.reject(cardError('no-record', 'Set this card up first.'));
        /* Nor to a card that takes no money now: locked, or its PIN blocked (outside review of Build 31, M10). `cardPrepare` refused
         * them anyway, but only after the PIN had gone to the card. And a card before 1.23 (no `units`) takes only its record's unit. */
        if (card && card.info && card.info.locked) return Promise.reject(cardRefused('6986'));
        if (card && card.info && card.info.pin === 'blocked') return Promise.reject(cardRefused('6983'));
        if (card && card.info && !card.info.units && card.record && ko.unit
            && (card.record.unit === 'usd' ? 'usd' : 'sat') !== (ko.unit === 'usd' ? 'usd' : 'sat')) {
          return Promise.reject(cardError('wrong-unit', card.record.unit === 'usd' ? 'This card holds dollars, so it is loaded from your dollars.' : 'This card holds bitcoin, so it is loaded from your bitcoin.'));
        }
      }
      if (!card || !card.key || !card.record || !card.info) return Promise.resolve(null);
      return cardSecretsLoad(card.key).then(function () {
        var date = card.record.refundKey ? cardDateFor(card) : 0;
        if (cardHolderOf(card.key, card.record.refundKey)) {
          if (cardKeysToLock(card.key, date, card.record.refundKey)) return null;
          throw cardError('keys-needed', CARD_KEYS_CHECK_WORDS);
        }
        if (pin === undefined || pin === null || pin === '') throw cardError('keys-needed', CARD_KEYS_PIN_WORDS);
        var pinHex = cardPinHex(pin);
        var t = cardTalk(link);
        /* (`ko.unit` 'sat' to a dollar card with no owner: its rate asked in this same tap, before anything is made, `cardRateBeforeSats`) */
        return cardVerify(t, card, pinHex).then(function () { return cardRateBeforeSats(t, card, ko.unit); }).then(function () { return cardGroupKeys(t, card, date); }).then(function (keys) {
          cardDateTaken(card.key, date);
          return keys;
        });
      });
    },

    /* Whether this phone knows the keys the next load to `card` (as read) is locked to, before any money moves for it: true where it
     * does; false where it is not the card's holder and must ask the card for them under its PIN in a tap (`cardKeysAsk`); rejects with
     * `keys-needed` where it is the holder and cannot use the card's secret now. A card at another mint (26f-flashcard.js `fcXlRun`)
     * asks this before its money crosses. Nothing is asked of the card. */
    cardLoadKeysKnown: function (card) {
      if (!card || !card.key || !card.record) return Promise.reject(cardError('no-record', 'Set this card up first.'));
      return cardLockKeys(card).then(function () { return true; }, function (e) {
        if (e && e.card === 'keys-needed' && !cardHolderOf(card.key, card.record.refundKey)) return false;
        throw e;
      });
    },

    /* ---- a card moved to another mint ----------------------------------------
     *
     * A card's money is at one mint, the one its record names. Moving the
     * card is moving the money: off the card into this phone (`cardWithdraw`,
     * a tap), across by Lightning as any move between this phone's mints
     * goes (`moveRun`, no card needed), and back on at the far mint, where
     * the card is told its new mint and then written (`cardWrite`, a second
     * tap). Three things here are the card's: how much of what came off it
     * can cross, what is put back on, and a card with nothing on it. */

    /* A plan for moving `sats` that came off a card, paid for by those sats
     * alone. An ordinary move asks for an amount to land and takes its fee on
     * top, out of whatever else is at that mint. A card's money pays its own
     * way: the amount is taken down until what leaves is no more than what
     * came off the card, and what is left over is a few sats in this phone at
     * the mint it left. Resolves a plan for `moveRun`; `plan.net` lands.
     *
     * `opts.quoteOnly` asks before the card is touched, for the figure a
     * person agrees to: `sats` is then the card's balance and `opts.pieces`
     * how many pieces that is, and the plan's `gross` is what will have left
     * the card by the end, the swap that takes it off included. */
    cardMoveQuote: function (fromUrl, toUrl, sats, opts) {
      // a dollar card's money crosses only through this phone (a guard: the screen refuses first)
      if (opts && (unitOf(opts.unit) === 'usd' || (opts.card && opts.card.record && opts.card.record.unit === 'usd'))) {
        return Promise.reject(cardError('wrong-unit', 'A card\u2019s dollars move between mints only through this phone.', { cardUnit: 'usd' }));
      }
      var have = Math.round(Number(sats) || 0);
      var tries = 0;
      var ask = function (n) {
        if (!(n > 0)) return Promise.reject(cardError('too-little', 'That is too little to move by Lightning: the fee would take it all.'));
        return FoxyWallet.transferQuote(fromUrl, n, Object.assign({ to: toUrl }, opts || {})).then(function (plan) {
          // asked before the card is touched, what leaves is worked out as it will be (`cardMoveAhead`)
          if (opts && opts.quoteOnly) plan.gross = cardMoveAhead(String(fromUrl || '').replace(/\/+$/, ''), have, opts.pieces, plan);
          var over = plan.gross - have;
          if (!(over > 0)) return plan;
          if (tries >= 6) throw cardError('too-little', 'That is too little to move by Lightning: the fee would take it all.');
          tries += 1;
          return ask(n - over);
        }, function (e) {
          var fits = Number(e && e.foxyFits);
          if (!(e && e.foxyFits !== undefined) || tries >= 6) throw e;
          tries += 1;
          return ask(Math.min(Math.max(0, fits), n - 1));
        });
      };
      return ask(have);
    },

    /* What landed at this mint for a card, made into pieces for it and owed
     * to it, less what the pieces cost to make here. Called at the far mint,
     * after the move. Resolves as `cardPrepare`. */
    cardMoveLoad: function (card, landed) {
      if (card && card.record && card.record.unit === 'usd') {
        return Promise.reject(cardError('wrong-unit', 'A card\u2019s dollars move between mints only through this phone.', { cardUnit: 'usd' }));
      }
      var w;
      try { w = need(); } catch (e) { return Promise.reject(e); }
      var back = changeFromPile(w, Math.round(Number(landed) || 0));
      if (!(back > 0)) {
        return Promise.reject(cardError('too-little', 'What arrived is too little to put on a card. It is in this phone, at ' + hostOf(mintOf(w)) + '.'));
      }
      return FoxyWallet.cardPrepare(card, back, { moving: true });
    },

    /* A card with nothing on it, told it is at this phone's mint, by its owner:
     * the owner's proof, no PIN. One tap. */
    cardRepoint: function (link) {
      var w;
      try { w = need(); } catch (e2) { return Promise.reject(e2); }
      var here = mintOf(w);
      var t = cardTalk(link);
      // read the short way: whether it holds anything is all that is asked of what is on it
      return cardLook(link, { short: true }).then(function (card) {
        if (card.info.pin === 'blocked') throw cardRefused('6983');
        if (!card.info.setUp) throw cardError('no-record', 'Set this card up first.');
        if (canonicalMint(card.record.mint) === here) return null;
        if (card.pieces.length) throw cardError('in-use', 'This card still holds money at ' + hostOf(card.record.mint) + '. Take that off it first.');
        /* A dollar card keeps its unit at a mint that issues dollars; at one that issues none it holds bitcoin there (TRANSFER, the
         * card's MENU: empty, it has nothing to change but its record), and the row this phone keeps for it says so. */
        var unit = (card.record.unit === 'usd' && unitsOf(here, w).indexOf('usd') < 0) ? 'sat' : card.record.unit;
        if (!card.info.owner) throw cardRefused('6a90');
        var record = cardRecordHex(card.record.refundKey, here, cardCanDesign(card) ? card.record.design : '', unit);
        return cardOwned(t, card.key, 'set-card', record).then(function (data) {
          return t.want(cardCommand(CARD_INS.setCard, 0, data), 'its new mint');
        }).then(function () {
          console.log('[foxy] card: an empty card moved from ' + hostOf(card.record.mint) + ' to ' + hostOf(here) + (unit !== card.record.unit ? ', now in ' + balanceWord(unit) : ''));
          // (SET_CARD lets go of the card's keyset table: read again before it is taught, review of 1146c52d L3)
          card.keysets = null;
          if (card.whole && card.whole !== card) card.whole.keysets = null;
          var files = cardsOnFile();
          if (files[card.key]) {
            files[card.key] = Object.assign({}, files[card.key], { mint: here, unit: unit });
            try { mustSave(CARDS, files); } catch (e3) { console.warn('[foxy] card: its row here could not be brought up to date with its record'); }
          }
        });
      }).then(function () { return FoxyWallet.cardLook(link); });
    },

    /* TRANSFER (08a-flashcard.js, `cardTransferPlan`): what it would be, asked of both mints before the card is touched, with this
     * phone at the card's mint (`cardTransferQuote`); and the move itself, in one tap. */
    cardTransferQuote: function (card, to) { return cardTransferQuote(card, to); },
    // what is left of a TRANSFER cut short, by card: { <key>: { from, to, unit, toUnit, amount, land, stage, at } }
    cardTransfers: function () { return cardTransfers(); },

    /* (Two taps, and the card never held while the mint is asked: the keeper's rule of 2026-11-21, M3 of the red team's report of 2026-11-22.
     * This call is the first tap: the card signs all it holds and is let go (`cardWithdraw`, as WITHDRAW ALL; taken up again, `opts.resume`,
     * a read alone), and with no card held the money crosses and the pieces for the card are made at the new mint, owed to it. It resolves
     * with `write: true` and `stage` 'owed', the phone still at the new mint on `visit`; the second tap is the caller's: `cardWrite` there, with
     * the PIN or the owner's proof, which tells the card its new mint (SET_CARD, under the keeper's yes kept for the move) and puts the
     * pieces on. `lands` is then what was made for it, and `left` none. The mint's word on the card's pieces is had before the tap
     * (`cardWordAhead`); with none fresh the tap signs nothing, `check-first`, and `e.checking`.) */
    /* The tap: `opts.to` the new mint, `opts.pin` the card's PIN (none for a card that has none), `opts.most` the most the fees may
     * come to, as agreed on the confirmation (in the card's unit; a sat or two of rounding over it is let through, and more stops the
     * move with the money in this phone, the note kept: `fee-up`, with `fee`), `opts.only` the card on the screen. This phone is at
     * the card's mint, and is at the new one when this resolves, on a visit that the caller ends (`visit.end()`) once nothing more
     * is wanted there. `opts.resume`: a TRANSFER cut short (its note), finished: nothing is taken off the card, which is empty, and
     * the money is what the note says is in this phone, at the old mint or the new. Resolves { card, unit, toUnit, amount (what came
     * off), lands (what went on, in `toUnit`), left (pieces still owed), visit }. Rejects with what cut it short, `stage` on the
     * error saying where the money is ('card': nothing moved; 'off': in this phone at the old mint; 'paid': at the new; 'owed':
     * made for the card and owed to it) and `visit` where one is open. */
    cardTransfer: function (link, opts) {
      var unbound = cardPinUnbound(opts);
      if (unbound) return Promise.reject(unbound);
      var o = opts || {};
      var w;
      try { w = need(); assertRoute(); } catch (e) { return Promise.reject(e); }
      var to = canonicalMint(o.to), from = mintOf(w);
      var key = '', unit = 'sat', toUnit = 'sat', amount = 0, card = null, visit = null, stage = 'card', land = 0;
      var fail = function (e) {
        var x = (e && typeof e === 'object') ? e : new Error(String(e));
        try { x.stage = stage; if (visit) x.visit = visit; } catch (y) {}
        throw x;
      };
      var noted = function (more) {
        var was = cardTransfers()[key] || {};
        cardTransferPut(key, Object.assign({}, was, { from: from, to: to, unit: unit, toUnit: toUnit, amount: amount, at: was.at || Date.now() }, more));
      };
      // (the card let go once it is done with: what follows asks the mint, `cardWhenFree`)
      var letGo = function () { return cardLetGo(link, {}, false); };
      var begin = o.resume ? cardLook(link, { short: true, mine: true }).then(function (c) {
        card = c; key = c.key;
        if (o.only && key !== o.only) throw cardError('wrong-card', 'That is not the card on the screen. Nothing was done to it.');
        var note = cardTransfers()[key];
        if (!note) throw cardError('nothing-owed', 'This card has no transfer left to finish.');
        unit = note.unit === 'usd' ? 'usd' : 'sat';
        toUnit = note.toUnit === 'usd' ? 'usd' : 'sat';
        to = canonicalMint(note.to);
        if (note.stage === 'paid') { stage = 'paid'; land = Math.round(Number(note.land) || 0); amount = Math.round(satsOf(note.amount)); return null; }
        stage = 'off';
        if (canonicalMint(note.from) !== from) throw cardError('other-mint', 'This phone is not at ' + hostOf(note.from) + ', where the money is.', { mint: canonicalMint(note.from) });
        // what is still in this phone of it: the note's figure, or less where this phone has spent some since
        amount = Math.min(Math.round(satsOf(note.amount)), FoxyWallet.balanceOf(unit, from));
        return null;
      }) : FoxyWallet.cardWithdraw(link, { pin: o.pin, on: o.on, progress: o.progress, only: o.only, anyCard: o.anyCard === true || undefined, unit: o.unit || undefined, noHeldAsk: true }).then(function (got) {
        card = got.card || null;
        key = (card && card.key) || (lastCardRead && lastCardRead.key) || '';
        unit = (got.unit === 'usd') ? 'usd' : 'sat';
        toUnit = (o.toUnit === 'usd' || o.toUnit === 'sat') ? o.toUnit : unit;
        amount = Math.round(satsOf(got.amount));
        stage = 'off';
        if (key) noted({ stage: 'off' });
        console.log('[foxy] card: TRANSFER: ' + cardSaid(amount, unit) + ' off the card at ' + hostOf(from) + ', on its way to ' + hostOf(to));
        return null;
      });
      return begin.then(letGo).then(function () {
        if (!card) throw cardError('gone', 'The card was taken away.');
        return cardWhenFree(function () { return null; });
      }).then(function () {
        if (stage === 'paid') {
          // at the new mint already: claimed there (`finishMove`) and made into pieces for the card from what landed
          return cardVisit(to).then(function (v) {
            visit = v;
            return Promise.resolve(FoxyWallet.finishMove()).then(null, function () { return null; }).then(function () {
              var there = Math.min(land, FoxyWallet.balanceOf(toUnit, to));
              if (!(there > 0)) throw cardError('too-little', 'The money for this card has not arrived at ' + hostOf(to) + ' yet.');
              return FoxyWallet.cardPrepare(cardEmptyCopy(card, { unit: toUnit }), there, { unit: toUnit, moving: true, toUnit: toUnit, visit: true });
            });
          }).then(function (made) { stage = 'owed'; cardTransferPut(key, null); return made; });
        }
        if (typeof o.on === 'function') { try { o.on('checking'); } catch (e) {} }
        return cardTransferPlan(to, amount, toUnit, unit, card, false).then(function (plan) {
          var fee = Math.max(0, amount - (toUnit === unit ? plan.lands : plan.worth));
          if (o.most !== undefined && o.most !== null && fee > Math.round(Number(o.most) || 0) + 2) {
            throw cardError('fee-up', 'The fees are now ' + cardSaid(fee, unit) + ', more than was shown.', { fee: fee });
          }
          land = plan.lands;
          return cardLoadAcross(plan, cardEmptyCopy(card, { unit: toUnit }), function () {}, { moving: true, toUnit: toUnit }).then(function (r) {
            visit = r.visit;
            stage = 'owed';
            cardTransferPut(key, null);
            return r.made;
          }, function (e) {
            // paid and not made into pieces for the card yet: the money is at the new mint, and the note says how much
            if (e && e.movePaid) { stage = 'paid'; noted({ stage: 'paid', land: land }); }
            throw e;
          });
        });
      }).then(function (made) {
        // the card is empty, and let go: told its new mint with the owner's proof and written at the second tap, the caller's (`cardWrite`)
        // (with `only` the card this TRANSFER took the money off, `card.key`, and no other: the caller's ActiveCardFlow, red team CRD-C3)
        console.log('[foxy] card: TRANSFER: the money is at ' + hostOf(to) + ', made for the card; the next tap tells it its new mint and puts it on');
        var owed = FoxyWallet.cardOwed().filter(function (r) { return r.card === key; });
        return { card: card, unit: unit, toUnit: toUnit, amount: amount, lands: owed.reduce(function (n, r) { return n + (satsOf(r.amount) || 0); }, 0),
                 made: made, owed: owed, left: 0, visit: visit, stage: 'owed', write: true };
      }).then(null, fail);
    },

    // how long an owner's tap waits for the mint's word on the change a card is owed, in milliseconds; the suites set it short
    _cardFetchWait: CARD_FETCH_WAIT,
    /* The mint asked, before a tap, about the change an earlier read of a card (`key`, or every card) saw and had no answer for: the next
     * tap then has the answer in hand, and the card is never held waiting on the network (`cardChangeAhead`). Never touches a card. */
    cardChangeAhead: function (key) { return cardChangeAhead(key); },
    // the keys of the mint's keysets this phone has not loaded, asked before a card tap that may need them (08a-flashcard.js `cardKeysAhead`)
    cardKeysAhead: function () { return cardKeysAhead(); },

    /* What is waiting to be written onto cards: [{ id, card, sats, kind, mint, out, payment }]. Not what cannot be: a card's
     * own change (1.12) that its card no longer has the means to finish (`cardStuck`) is kept, and not promised. `out`: it
     * came of a payment the card made out of this phone (SEND on its screen), whose card was gone by the time it was owed;
     * `payment`, that payment's entry where it is its change. */
    /* Each in its own unit (`unit`, `amount`; `sats` the same for a bitcoin card's row and 0 for a dollar card's). */
    cardOwed: function () {
      return cardStore(CARD_OWED).filter(function (r) { return r && !r.stuck; }).map(function (r) {
        var at = r.mint || '';
        if (!at && r.token) { try { at = (FoxyWallet.tokenInfo(r.token) || {}).mint || ''; } catch (e) { at = ''; } }
        return Object.assign({ id: r.id, card: r.card }, cardGot(cardRowUnit(r), cardRowAmt(r)),
                             { kind: r.kind, forHash: r.forHash || '', mint: at ? canonicalMint(at) : '',
                               out: !!(r.outBack || r.outChange), payment: r.payment || '',
                               // (the card's change from a payment taken with no route: it may have been picked up at another phone)
                               elsewhere: !!r.elsewhere,
                               // the card's own change (its openings, LOAD_CHANGE), which goes on with no PIN; anything else is a load, which wants it
                               own: !!r.blind,
                               // (change a cashier's till made for the card in the payment's own swap, 08d-till.js `tillCardBackSplit`)
                               tillBack: !!r.tillBack });
      });
    },
    /* The card's own change that could not be finished and is kept: [{ id, card, sats, forHash, why, blind }], `blind`
     * being what the mint signed for each output (the blinded message, its signature and the key), which is what
     * a restore of the card's openings by the owner's phone (NUT-09) would be given. */
    /* The card's own change this phone owes it whose opening the card, as `card` was read, does not list: where the read says the card owes no
     * change, every such output; where it lists its openings (`card.owes.openings`), those of this phone's that are not among them;
     * otherwise none (nothing read says). Each { B_, amount, unit, unlisted: true }: its owner may give it up (`cardGiveUp`, with the PIN). */
    cardOwedUnlisted: function (card) {
      if (!card || !card.key || !card.info) return [];
      var listed = null;
      if (card.info.changeOwed === false) listed = {};
      else if (card.owes && Array.isArray(card.owes.openings)) {
        listed = {};
        card.owes.openings.forEach(function (x) { if (x && x.B_) listed[String(x.B_).toLowerCase()] = true; });
      }
      if (!listed) return [];
      var out = [];
      cardStore(CARD_OWED).forEach(function (r) {
        if (!(r && r.card === card.key && !r.stuck && Array.isArray(r.blind))) return;
        r.blind.forEach(function (b) {
          if (b && b.B_ && !listed[String(b.B_).toLowerCase()]) out.push({ B_: String(b.B_).toLowerCase(), amount: satsOf(b.amount), unit: cardRowUnit(r), unlisted: true });
        });
      });
      return out;
    },

    cardStuck: function () {
      return cardStore(CARD_OWED).filter(function (r) { return r && r.stuck; }).map(function (r) {
        return Object.assign({ id: r.id, card: r.card }, cardGot(cardRowUnit(r), cardRowAmt(r)),
                             { forHash: r.forHash || '', why: r.why || '', blind: (r.blind || []).slice() });
      });
    },

    /* ---- money off a card --------------------------------------------------
     *
     * `cardPay` is a receiver being paid `sats` by a card whose holder types
     * its PIN here. `cardWithdraw` is a holder emptying their own card, or
     * part of it, into this phone. They are one flow:
     *
     *   1. read the card, and refuse here, with nothing signed, anything that
     *      can be known already: another mint, too little, a card to renew,
     *      more than the card's limit has left (a till: the holder's own phone
     *      raises it, with the owner's proof), no route to the mint;
     *   2. the PIN, and the card signs for the pieces chosen. From here the
     *      card has marked them spent;
     *   3. the signed pieces are written down (TAKEN), and the card is let go
     *      (its sheet ends, "Done. See the screen."): its part is over. Foxy's
     *      own screen goes on saying it is checking with the mint;
     *   4. the pieces are swapped at the mint by the ordinary receive, with no
     *      question first (the swap refuses spent pieces itself), which is where
     *      this phone's own pieces come from and where the payment becomes true.
     *      If the mint refuses, whatever of the pieces is still good is owed back
     *      to the card and the next tap puts it there (`putback`); if it does not
     *      answer, the swap record and the row wait for the wallet's own recovery;
     *   5. change: what the pieces were worth over the amount is made into
     *      pieces locked to the card again, cut to fill the gaps in what it holds,
     *      and left owed to it for its next tap.
     *
     * `opts.hold` keeps the card in the field instead (a renewal writes to it
     * next, a move reads it last): then the mint is asked with the card still
     * there, and change is written back in the same tap if it stays.
     *
     * `opts.pin` is optional (software 1.16): with none, the card is shown none, and signs if it has no PIN or its no-PIN
     * allowance covers the payment. Otherwise it rejects with `pin-needed`, with nothing asked of the card or nothing left
     * pending (`early: true` when the read said so before the card was asked, `sw: '6a94'` when the card did), and the
     * sheet it ends reads `Enter the card's PIN`; the card is then tapped again with `opts.pin`.
     *
     * `opts.on(step)` is told 'reading', 'signing', 'checking' (the card has been
     * let go), 'making' (the change), 'done' for the screen; with `hold`, 'mint'
     * and 'change' for the same. Resolves { sats, hash, change: { sats, written } }. */
    /* `opts.holdFor` and `opts.only`: the card paying out of this phone (SEND from its own screen, 26f-flashcard.js). The tap is a
     * till's in every way, and the pieces the swap gives for the price are held for the payment (`cardOutHold`): the result
     * names the hold (`held`, `heldSats`) for `pay` to melt. `only` is the key of the card on the screen, and any other card is
     * refused (`wrong-card`) before anything is asked of it. */
    /* In a unit: a card holds bitcoin or dollars, and pays only the kind it holds. `opts.asks` is what the till takes, one
     * figure a unit ([{ unit, amount, terms }]: a dollar receive that would take sats as well, say), and the card's unit
     * says which is paid; `opts.sats` alone is [{ unit: 'sat', amount: sats }], as every caller before dollar cards (and
     * `opts.unit` with it names another unit). `terms`, on the ask a card pays: what was agreed for it in the other unit,
     * which a payment kept with no route writes on its entry. With no ask in the card's unit it is refused before any PIN
     * or BEGIN: `other-unit` for a dollar card asked for sats at a mint that issues both (with `unit`, `asked`, `balance`
     * in cents, `mint`, `pinSet`, `noPinLeft` and `key`, for the screen to work out a figure in dollars the holder agrees
     * to), `wrong-unit` for a bitcoin card asked for dollars. A dollar card at a mint that no longer issues dollars is
     * `no-dollars-here`, and with no route, one this phone holds no dollar keys for is `offline-no-keys`. Every figure of
     * the result is in the card's unit: `unit`, `amount`, and `sats` the same for a bitcoin card and 0 for a dollar card
     * (`change`, `heldAmount` likewise); every refusal once the card is read has `cardUnit`. */
    cardPay: function (link, opts) {
      var unbound = cardPinUnbound(opts);
      if (unbound) return Promise.reject(unbound);
      /* (a payment refused for want of money where an earlier payment's change is owed to the card: its openings on the error, `waiting`,
       * `cardTakeShort`) */
      /* (and in flight until it is done, for the look in the card's boxes after its tap to wait for: 08l-dropoff-pickup.js `cdpPayWatch`) */
      cardShortClear();
      return cdpPayWatch(cardTake(link, opts || {}, 'card').then(null, function (e) { cardShortRefused(e); cdpNoteShort(link, e); return cardTakeShort(link, e); }));
    },
    /* Whether the last card payment left card `key`'s drawer short (a big piece broken, change of more than four pieces, or refused for
     * no piece that fits): the till's GET CHANGE glows. From that payment alone; nothing is read for it. */
    cardDrawerShort: function (key) { return !!(key && cardShortSeen[String(key)]); },
    /* The pickup order (the keeper, 2026-11-21). `cardPickupFetch(waiting)`: the mint asked, with the card gone, for the change `waiting`
     * names (a payment's `pickup`, or a refusal's `waiting`); resolves { unit, amount, count, unmade, unmadeAmount }. `cardPickupPay(link,
     * opts)`: one tap that writes ALL the change this phone holds for the card first (LOAD_CHANGE, no PIN; not held to the change tap's
     * seconds), then pays as `cardPay` does; resolves the payment with `picked` (what went on first). `cardInHand(key)`: what this phone
     * holds for a card, written at its next tap. The mint is never asked with the card held. */
    cardPickupFetch: function (waiting) { return cardPickupFetch(waiting); },
    cardInHand: function (key) { return cardInHand(String(key || '')); },
    cardPickupPay: function (link, opts) {
      var unbound = cardPinUnbound(opts);
      if (unbound) return Promise.reject(unbound);
      var o = opts || {};
      var self = this;
      var picked = null;
      /* This card's own rows alone decide it (a read, the short way, in the same tap): with nothing this phone can put on for it, the payment
       * goes on as `cardPay` does; with some, all of it is written first, the write not held to the change tap's seconds (`uncapped`). */
      return self.cardWrite(link, { change: true, progress: o.progress, uncapped: true, inHandOnly: true }).then(function (r) { picked = r; }, function (e) {
        // nothing owed to the card after all (6982: it says it owes nothing): the payment goes on
        if (e && e.card === 'gone') throw e;
      }).then(function () {
        return self.cardPay(link, o);
      }).then(function (r) { if (r && picked) r.picked = picked; return r; });
    },
    // paying out of this phone from a card: what it costs, the way back, the ones left behind, and a payment done with its hold
    // (`unit`: the card's, whose keyset's fee it is; sats when not named)
    cardOutTotal: function (amount, reserve, unit) { return cardOutTotal(amount, reserve, unit); },
    // a till paid by a card at another mint: what that mint asks for the till's invoice, in the card's unit (`cardCrossQuote`)
    cardCrossQuote: function (at, bolt11, unit, card) { return cardCrossQuote(at, bolt11, unit, card); },
    // a card at another mint loaded from this phone: what it costs, asked of both mints (`cardLoadCrossQuote`), and the load made (`cardLoadAcross`)
    cardLoadQuote: function (at, amount, opts) { return cardLoadCrossQuote(at, amount, opts); },
    /* The same plan's invoice, paid from this phone's other balance (`payUnit`): this phone's mint asked again, the card's mint not. */
    cardLoadRepay: function (plan, payUnit) {
      if (!plan || !plan.invoice || !plan.mintQuote) return Promise.reject(new Error('No load to quote.'));
      return cardLoadCrossPay(plan, unitOf(payUnit) || 'sat');
    },
    cardLoadAcross: function (plan, card, onStage) { return cardLoadAcross(plan, card, onStage); },
    /* this phone at a card's mint for what is done there, and home after (`cardVisit`: resolves { end }, `end()` resolving once
     * home); whether a card's visit has it away now; and what card payments left at other mints, settled there (`cardAwayLeft`) */
    cardVisit: function (at) { return cardVisit(at); },
    cardAwayNow: function () { return cardAway ? cardAway.mint : ''; },
    cardAwayLeft: function (opts) { return cardAwayLeft(opts); },
    cardOutBack: function (id) { return cardOutBack(id); },
    // a hold for this phone's own invoice whose payment was not made: this phone's, into its pile (`cardOutKeep`)
    cardOutKeep: function (id) { return cardOutKeep(id); },
    cardOutsLeft: function () { return cardOutsLeft(); },
    cardOutDone: function (id) { cardOutDone(id); },
    cardOutHeld: function () {
      var all = load(K.held, {});
      return Object.keys(all).filter(function (id) { return all[id] && all[id].kind === 'card out'; })
        .map(function (id) { return Object.assign({ id: id, card: all[id].card }, cardGot(recordUnit(all[id]), sumProofs(all[id].proofs || [])), { at: Number(all[id].at) || 0 }); });
    },
    /* A withdrawal that holds the card (`opts.hold`) ends by reading it once
     * more, for its holder's screen (`card` on the result). Only this one: a
     * till being paid learns no more of a card than it needs. A card that has
     * left by then is no failure: the money moved, and the result simply has no
     * card on it. One that was let go when it had signed is not read again, and
     * its result carries the card as the tap knows it instead: what was read at
     * its start less the pieces it signed for (`cardAfterTake`). It is on the
     * error too, if the mint has not answered (`after`, on `waiting`). */
    /* (A card of 1.23 that holds both units: `opts.unit` the one taken from, `opts.sats` in it; all of it with no unit named is both, one
     * after the other in the same tap, the second said in `also` (in its own unit, never added in) and its entry in `alsoHash`.) */
    cardWithdraw: function (link, opts) {
      var unbound = cardPinUnbound(opts);
      if (unbound) return Promise.reject(unbound);
      var o0 = opts || {};
      /* (`opts.swapLater` with `opts.hold`: the swaps wait until the caller has let the card go, and are its to run, `swapLater` on the result;
       * RESET's taking-off, whose reset follows in the same tap. A card that holds both units taken off with `opts.noHeldAsk` has the first
       * unit's swaps held back the same way until the other is signed for, and they are run here once the card is let go: the mint is never
       * asked with the card held, M3) */
      var mine = !!(o0.swapLater && o0.hold);
      var runLater = function (r) {
        if (!(r && r.swapLater) || mine) return Promise.resolve(r);
        var later = r.swapLater;
        delete r.swapLater;
        return cardLetGo(link, {}, false).then(function () { return later(); }).then(function () { return r; });
      };
      // the holder's own: where this phone is the card's owner, the day's limit is lifted, with its proof, for the taking, and put back
      return cardTake(link, Object.assign({ all: !(opts && opts.sats), lift: true }, opts || {}, o0.unit ? { from: o0.unit } : {}), 'from card').then(function (r) {
        if (!(r && r.more)) return r;
        return cardTake(link, Object.assign({}, o0, { all: true, lift: true, sats: undefined, from: r.more }, mine ? {} : { swapLater: undefined }), 'from card').then(function (r2) {
          r.also = [cardGot(r2.unit, r2.amount)];
          r.alsoHash = r2.hash;
          if (r2.card) r.card = r2.card;
          // (both units' swaps for the caller to run: the second's after the first's)
          if (mine && r2.swapLater) { var first = r.swapLater, second = r2.swapLater; r.swapLater = function () { return (first ? first() : Promise.resolve()).then(function () { return second(); }); }; }
          return runLater(r);
        }, function (e) {
          // the first unit is in this phone; the other is still on the card, and the next taking-off takes it
          console.warn('[foxy] card: its ' + balanceWord(r.more) + ' did not come off in the same tap:', (e && e.message) || e);
          r.moreLeft = r.more;
          return runLater(r);
        });
      }).then(function (r) {
        // the card has been let go once it signed (`opts.hold` keeps it), and is not read again: the next tap shows it as it is
        if (!(opts && opts.hold) || o0.readAfter === false) return r;
        return FoxyWallet.cardLook(link, { mine: true }).then(function (card) { r.card = card; return r; }, function () { return r; });
      });
    },

    /* Finish a withdrawal interrupted as the card signed: asks for the signature under the PIN and nothing else, then swaps it into this phone. */
    cardAskBackTap: function (link, opts) {
      var unbound = cardPinUnbound(opts);
      if (unbound) return Promise.reject(unbound);
      return cardAskBackTap(link, opts);
    },

    /* Pending interrupted withdrawals in CARD_SWAPS (including Build 34 rows marked by memo 'from card') that can be finished on a PIN tap. */
    cardAskedPending: function (cardKey) {
      return cardStore(CARD_SWAPS).filter(function (r) {
        if (!r || !r.asked || r.lost) return false;
        if (cardKey && r.asked.card !== cardKey) return false;
        return !!(r.asked.lift || r.asked.all || r.asked.memo === 'from card');
      }).map(function (r) {
        var u = cardAskedUnit(r, (cardsOnFile()[r.asked.card] && cardsOnFile()[r.asked.card].mint) || '') || 'sat';
        var sum = sumProofs(r.asked.proofs || []);
        var want = Math.max(0, Math.round(Number(r.asked.want) || 0));
        return Object.assign({ id: r.id, card: r.asked.card, want: want, at: Number(r.asked.at) || 0 }, cardGot(u, want || sum));
      });
    },

    /* A card's money given a new date: all of it off the card and on again, in two taps, and the card is never held while the mint is
     * asked (the keeper's rule of 2026-11-21; M3 of the red team's report of 2026-11-22). The pieces that come back carry a date fourteen
     * days from now, which is the only way a piece's date changes: it is part of the piece. At a mint that charges for inputs this costs
     * what a withdrawal and a top-up cost.
     *
     * This call is the first tap: the card signs all it holds (`cardWithdraw`, the PIN and the owner's lifted limit, as WITHDRAW ALL) and
     * is let go; with no card held, the mint swaps what it signed into this phone and the pieces for the card are made (`cardPrepare`),
     * owed to it. The second tap is the caller's: `cardWrite` with the same PIN, as a load's second tap (NOT ON THE CARD YET until then).
     * Resolves { hashes, card (as the first tap left it), unit, amount, also, made, owed: <what waits for the second tap>, write: true }.
     *
     * The mint's word on the pieces is asked before the tap (`cardWordAhead`); where it is not fresh the tap signs nothing and is refused
     * `check-first`, the mint asked once the card is let go (`e.checking`), and the next tap goes on. A failure after the money came off
     * carries `e.withdrew`, `e.unit`, `e.also` and `e.stage` 'off' (the money is in this phone: put it on the card, or leave it), and
     * `e.hashes` always. */
    cardRenew: function (link, opts) {
      var unbound = cardPinUnbound(opts);
      if (unbound) return Promise.reject(unbound);
      var o = opts || {};
      var hashes = [], off = /** @type {any} */ (null);
      var failed = function (e) {
        if (e && typeof e === 'object') {
          e.hashes = hashes;
          if (off && off.amount > 0) { e.withdrew = off.amount; e.unit = off.unit; if (off.also) e.also = off.also; e.stage = 'off'; if (off.card && !e.after) e.after = off.card; }
          if (e.card === 'interrupted' && e.askBack) {
            e.renewing = true;
            e.message = 'The card was taken away while renewing. Tap it again with its PIN to bring the money into this phone, then add it back onto the card.';
          }
        }
        throw e;
      };
      // (`o.only`: the card on the screen; another card is refused before its PIN is sent, `cardTake`, and the pieces are made for it alone)
      return FoxyWallet.cardWithdraw(link, { pin: o.pin, on: o.on, progress: o.progress, only: o.only || undefined, anyCard: o.anyCard === true || undefined, noHeldAsk: true }).then(function (got) {
        hashes.push(got.hash);
        if (got.alsoHash) hashes.push(got.alsoHash);
        off = { amount: got.amount, unit: got.unit || 'sat', also: got.also, card: got.card || null };
        var card = got.card;
        if (!card || !card.key) throw cardError('gone', 'The card was taken away.');
        if (typeof o.on === 'function') { try { o.on('making'); } catch (e) {} }
        // in the card's own unit: cents for a dollar card; a card of 1.23 that held both: each made apart, in its own unit
        var again = [{ unit: got.unit || 'sat', amount: got.amount }].concat(Array.isArray(got.also) ? got.also : []).filter(function (x) { return x && x.amount > 0; });
        if (!again.length) throw cardError('nothing', 'There is nothing on the card to renew.');
        // made with no card held (the card was let go when it signed, `cardLetGo`)
        return cardWhenFree(function () {
          return again.reduce(function (chain, x) {
            return chain.then(function (list) {
              var how = (card.units || again.length > 1) ? { unit: x.unit } : {};
              if (o.only) how.only = o.only;
              return FoxyWallet.cardPrepare(card, x.amount, how).then(function (m) { if (m && m.hash) hashes.push(m.hash); return list.concat([m]); });
            });
          }, Promise.resolve(/** @type {any[]} */ ([])));
        });
      }).then(function (made) {
        return { hashes: hashes, card: off.card, unit: off.unit, amount: off.amount, also: off.also, made: made, owed: FoxyWallet.cardOwed().filter(function (r) { return r.card === off.card.key; }), write: true };
      }).then(null, failed);
    },

    /* GET CHANGE at a till (the keeper, 2026-12-03: "GET CHANGE fills up to 45 pieces"), under the PIN, bound to the card that paid (`o.only`).
     * The first tap of three at the most: on a card of 3.3 the card signs over only its big pieces (`cardBigPieces`; a card before 3.3
     * all of them, as RENEW) and is let go. With no card held the mint swaps them and the pieces for the card are made, up to 45 shaped as
     * small change (`cardPrepare`: the top-up's long load, `cardTapTopUp`, within the card's places, `cardRoomFor`), in swaps the mint
     * takes and the load tap holds (`opts.split`, `cardFillTapCap`). Resolves RENEW's answer and `rows`, `tap2` (the rows of the next tap,
     * as many pieces as fit the held limit by the fast PIN load) and `tap3` (the rest, for a third tap). The load taps are the caller's:
     * `cardChangeLoad` with the same PIN. */
    cardChangeFill: function (link, opts) {
      var unbound = cardPinUnbound(opts);
      if (unbound) return Promise.reject(unbound);
      /* (never at a cashier's till: the card's big pieces would be this phone's own until the load taps, and a cashier's phone holds
       * nothing of anybody's it could spend, 08d-till.js; the app offers none there, 26zz-till-card.js `fcTillChangeOn`) */
      if (tillCashierNow()) return Promise.reject(cardNotSent('Foxy could not set out the swap for this payment, so the card was not asked to sign.'));
      var o = opts || {};
      var hashes = [], off = /** @type {any} */ (null);
      var failed = function (e) {
        if (e && typeof e === 'object') {
          e.hashes = hashes;
          /* (outside review of Build 31, H4: a later swap refused after earlier ones were filed for the card: those rows are owed to it and go
           * on at its next tap, so only the rest came off and is in this phone; PUT IT BACK makes that rest alone, never the filed chunks
           * again. The filed rows are marked as left, as on the way that works, so a card with a printed code gets them by its mailbox.) */
          var filed = Array.isArray(e.filedRows) ? e.filedRows : [];
          if (filed.length) {
            (e.filedHashes || []).forEach(function (h) { if (h && hashes.indexOf(h) < 0) hashes.push(h); });
            var leftKey = (off && off.card && off.card.key) || o.only || '';
            if (leftKey && qrRow(leftKey).V) { try { qrLeftSoon(leftKey, filed); } catch (eL) { console.warn('[foxy] card: GET CHANGE rows not marked as left: ' + ((eL && eL.message) || eL)); } }
          }
          var rest = off ? off.amount - Math.max(0, Number(e.filedSum) || 0) : 0;
          if (off && rest > 0) { e.withdrew = rest; e.unit = off.unit; e.stage = 'off'; if (off.card && !e.after) e.after = off.card; }
        }
        throw e;
      };
      var cap = 0;
      /* (the keys the new pieces are locked to, asked of the card under the PIN in this same tap where this phone does not know them,
       * `cardKeysAsk`, as ADD FUNDS asks them: a till is not the card's holder) */
      var keysFirst = cardLook(link, {}).then(function (seen) {
        if (o.only && seen.key !== o.only) throw cardError('wrong-card', 'That is not the card on the screen. Nothing was done to it.');
        return FoxyWallet.cardLoadKeysKnown(seen).then(function (known) {
          return known ? null : FoxyWallet.cardKeysAsk(link, seen, o.pin, { only: o.only || seen.key });
        }, function () { return FoxyWallet.cardKeysAsk(link, seen, o.pin, { only: o.only || seen.key }); });
      });
      return keysFirst.then(function () {
        return FoxyWallet.cardWithdraw(link, { pin: o.pin, on: o.on, progress: o.progress, only: o.only || undefined, noHeldAsk: true, big: true });
      }).then(function (got) {
        hashes.push(got.hash);
        off = { amount: got.amount, unit: got.unit || 'sat', card: got.card || null };
        var card = got.card;
        if (!card || !card.key) throw cardError('gone', 'The card was taken away.');
        if (!(got.amount > 0)) throw cardError('nothing', 'There is nothing on the card to renew.');
        if (typeof o.on === 'function') { try { o.on('making'); } catch (e) {} }
        cap = cardFillTapCap(card);
        return cardWhenFree(function () {
          var how = /** @type {any} */ ({ split: cap });
          if (card.units) how.unit = got.unit || 'sat';
          if (o.only) how.only = o.only;
          return FoxyWallet.cardPrepare(card, got.amount, how);
        });
      }).then(function (m) {
        (m.hashes || [m.hash]).forEach(function (h) { if (h) hashes.push(h); });
        var rows = m.rows || [m.id], sizes = m.sizes || [m.pieces], tap2 = [], tap3 = [], n = 0;
        rows.forEach(function (id, i) {
          if (!tap2.length || (!tap3.length && n + sizes[i] <= cap)) { tap2.push(id); n += sizes[i]; } else tap3.push(id);
        });
        /* (a card with a printed code: its rows marked as left now, before the load tap, so a kill between the taps still posts them to its
         * mailbox after two minutes, 08n-qr-taps.js `qrLeftSoon`; a load tap before then puts them on and nothing is posted, review 2 LOW 3) */
        var leftKey = (off && off.card && off.card.key) || o.only || '';
        if (leftKey && rows.length && qrRow(leftKey).V) { try { qrLeftSoon(leftKey, rows); } catch (eL) { console.warn('[foxy] card: GET CHANGE rows not marked as left: ' + ((eL && eL.message) || eL)); } }
        return { hashes: hashes, card: off.card, unit: off.unit, amount: off.amount, made: [m], pieces: m.pieces, rows: rows, tap2: tap2, tap3: tap3, cap: cap,
                 owed: FoxyWallet.cardOwed().filter(function (r) { return r.card === off.card.key; }), write: true };
      }).then(null, failed);
    },
    /* A load tap of GET CHANGE: the rows named (`o.rows`), under the PIN, to the card on the screen alone (`o.only`), by the fast PIN load on
     * a card of 3.3 (LOAD_PROOF with the mint's proof, the 33-byte form, eight to a list). Resolves `cardWrite`'s answer. */
    cardChangeLoad: function (link, opts) {
      var o = opts || {};
      return FoxyWallet.cardWrite(link, { pin: o.pin, only: o.only, progress: o.progress, rows: o.rows, fast: true });
    },

    /* Before a holder's taking-off of all of a card (RENEW, RESET, a limit's re-cut): the mint asked about the pieces a card's last read
     * showed, with no card held, where its word on them is not fresh (`cardCheck`), so the tap that follows is never refused for want of
     * it (`check-first`). Resolves whether the word is in hand; never rejects, never touches a card. */
    /* (A read the short way lists no nonces: the pieces this phone has on file for the card and has not seen leave it (`cardRemember`,
     * `gone`, `spent`) are asked about instead. A piece on it this phone has never seen is not covered, and the tap is refused `check-first`.) */
    cardWordAhead: function (card) {
      try {
        var w = need();
        if (card && card.key && (card.bare || !(card.pieces || []).some(function (x) { return x && x.nonce; }))) {
          var row = cardsOnFile()[card.key];
          var filed = (row && row.pieces && typeof row.pieces === 'object') ? row.pieces : {};
          var list = Object.keys(filed).filter(function (n) { var x = filed[n]; return x && !x.gone && !x.spent && x.C; })
            .map(function (n) { var x = filed[n]; return { nonce: n, keyset: x.keyset, amount: x.amount, C: x.C, date: x.date || 0, unit: x.unit }; });
          card = list.length ? Object.assign({}, card, { bare: false, pieces: list, fromFile: true }) : card;
        }
        if (!card || !card.key || card.bare || !card.pieces || !card.pieces.length || !routeOpen()) return Promise.resolve(false);
        if (canonicalMint(card.record && card.record.mint) !== mintOf(w)) return Promise.resolve(false);
        var got = cardMintProofs(w, card);
        var word = cardMintWords[card.key];
        var secrets = got.proofs.map(function (p) { return String(p.secret); });
        if (word && Date.now() - word.at < CARD_WORD_FRESH && secrets.every(function (x) { return word.asked[x]; })) return Promise.resolve(true);
        if (!card.fromFile) return FoxyWallet.cardCheck(card).then(function () { return true; }, function () { return false; });
        /* (pieces from the file, not a read: only the word is kept, for the tap's own read to be held to; nothing is stamped as the card's
         * check, which is the screen's, of a read, `cardCheck`) */
        var asking = onCircuit(w, 'card:' + card.key.slice(-16));
        return withTimeout(cardWhenFree(function () { return null; }).then(function () { return asking.checkProofsStates(got.proofs); }), 30000, 'the mint\u2019s word on a card\u2019s pieces')
          .then(function (states) {
            var spentS = got.proofs.filter(function (pr, i) { var st = (states && states[i]) || {}; return String(st.state || st.State || '').toUpperCase() === 'SPENT'; })
              .map(function (pr) { return String(pr.secret); });
            cardMintWordNote(card.key, secrets, spentS);
            return true;
          }, function () { return false; });
      } catch (e) { return Promise.resolve(false); }
    },

    /* The mint's word on the pieces a card shows as unspent. A card is a
     * list of pieces and a promise not to sign twice; a copy of it, or a card
     * whose money was taken back, lists pieces the mint has already seen
     * spent. Resolves { sats, spent }: what the card says it holds, and how
     * much of that the mint says is gone. Rejects `other-mint`, `no-route`.
     * (Also `spentIn` { sat, usd }, the spent by currency, and `left`, what the card can spend in its record's currency. The card goes on
     * counting a spent piece until it signs for it: its holder's WITHDRAW ALL and RESET have it let them go, `cardSpentOnCard`.) */
    /* What a card holds in pieces larger than its limit on one tap, as its owner read it: a till holds longer for those. */
    cardAboveLimit: function (card) { return cardAboveLimit(card); },
    /* What a card cut deep holds, in its record's currency, in pieces larger than `limit` (in `unit`, the record's where not named: cents for
     * 'usd'), for the screen's line and the limit's confirmation. On a card of 1.23 the limit and each piece are weighed in cents, as the card
     * weighs them, at the card's rate where it said it, else this phone's price (`price`); a piece with no rate to weigh it at counts for
     * nothing. A card before 1.23 compares the figures as they are. */
    cardAboveFor: function (card, limit, unit, price) {
      if (!card || !card.info || !card.info.wide || !card.info.many) return 0;
      var lim = Math.max(0, Math.round(Number(limit) || 0));
      if (!(lim > 0)) return 0;
      var ru = (card.record && card.record.unit === 'usd') ? 'usd' : 'sat';
      var pieces = (card.units && card.units[ru]) ? card.units[ru].pieces : (card.pieces || []);
      /* (2.3: the limit is in the card's own unit, `unit` where said; pieces of that unit are weighed exactly, and a view of the other
       * unit's pieces (`cardInUnit`) in cents at the card's rate, as the card turns them) */
      var lu = unit ? ((unitOf(unit) || 'sat') === 'usd' ? 'usd' : 'sat') : (card.recordUnit || ru);
      if (!card.info.cents && lu === ru) return pieces.reduce(function (n, x) { return satsOf(x.amount) > lim ? n + satsOf(x.amount) : n; }, 0);
      var rate = cardRateNow(card, price);
      var limSaid = cardCentsOf(lim, lu, rate);
      if (limSaid === null) return 0;
      var limC = Number(limSaid);
      return pieces.reduce(function (n, x) {
        var c = cardCentsOf(x.amount, ru, rate);
        return (c !== null && c > limC) ? n + satsOf(x.amount) : n;
      }, 0);
    },

    cardCheck: function (card) {
      var w;
      try { w = need(); } catch (e) { return Promise.reject(e); }
      if (!card || !card.pieces || !card.pieces.length) return cardUsedAsk(card).then(function () { return { sats: 0, spent: 0 }; });
      // a short read lists sizes and no nonces: there is nothing to ask the mint about
      if (card.bare) return Promise.resolve({ sats: card.balance, spent: 0, at: 0, unchecked: true });
      if (canonicalMint(card.record.mint) !== mintOf(w)) {
        return Promise.reject(cardError('other-mint', 'This card\u2019s money is at ' + hostOf(card.record.mint) + '.', { mint: canonicalMint(card.record.mint) }));
      }
      if (!routeOpen()) return Promise.reject(cardError('no-route', 'There is no connection to the mint.'));
      /* (2.3: each piece's secret under the card's keys for its date. The pieces of a date whose keys this phone does not know are taken as
       * the card says them, and the rest asked: the same pieces the spent check before a taking-off counts (`cardMintProofs`), so the word
       * kept covers what it asks for. Before, one such piece left every piece unasked and no word kept, and a till's GET CHANGE on a card
       * its owner had loaded under a date the till never heard was check-first at every tap. None known: nothing asked, as before) */
      var proofs = [], pieces = [], unknownKeys = 0;
      try {
        card.pieces.forEach(function (x) {
          try { proofs.push(cardProofOf(x, card, cardFullId(w, x.keyset))); pieces.push(x); } catch (eK) {
            if (!(eK && eK.card === 'keys-unknown')) throw eK;
            unknownKeys += 1;
          }
        });
      } catch (eK2) { return Promise.reject(eK2); }
      if (!proofs.length) return Promise.resolve({ sats: card.balance, spent: 0, at: 0, unchecked: true });
      var asking = onCircuit(w, 'card:' + card.key.slice(-16));
      // and the pieces in its used places, where the read has them (`cardUsedAsk`): for the next write to free, with no card held
      cardUsedAsk(card);
      // (a card of 1.23 that holds both: each piece's own unit, as its table says it, else the record's)
      var ru = (card.record && card.record.unit === 'usd') ? 'usd' : 'sat';
      // (once no card is held, `cardWhenFree`: the card's screen asks after its read has let it go; re-review of ccce61fc, L1)
      return withTimeout(cardWhenFree(function () { return null; }).then(function () { return asking.checkProofsStates(proofs); }), 30000, 'the mint\u2019s word on a card\u2019s pieces')
        .then(function (states) {
          var spent = 0, spentIn = { sat: 0, usd: 0 }, gone = [];
          proofs.forEach(function (pr, i) {
            var st = (states && states[i]) || {};
            if (String(st.state || st.State || '').toUpperCase() !== 'SPENT') return;
            var x = pieces[i];
            spent += satsOf(pr.amount);
            spentIn[(x && (x.unit === 'usd' || x.unit === 'sat')) ? x.unit : ru] += satsOf(pr.amount);
            if (x && x.nonce) gone.push(String(x.nonce));
          });
          /* Kept for the holder's WITHDRAW ALL or RESET that follows (`cardSpentOnCard`), and stamped on the card's row where this phone can
           * take it back: a piece the mint has spent is not money, here or in what the list of cards says it held. */
          cardMintWordNote(card.key, proofs.map(function (pr) { return String(pr.secret); }),
                           proofs.filter(function (pr, i) { var st = (states && states[i]) || {}; return String(st.state || st.State || '').toUpperCase() === 'SPENT'; })
                             .map(function (pr) { return String(pr.secret); }));
          if (gone.length && cardMine(card)) cardFiledSpent(card.key, gone);
          // every piece good: written down with the time, for a phone that later has no connection to ask again
          /* `spentIn`: the same by currency, for a card of 1.23 that holds both (what it holds in each, less that, is what it can spend);
           * `left`: what the card can spend in its record's currency, which is what its screen says it holds once the mint has answered */
          // (`unknownKeys`: pieces of a date whose keys this phone does not know, taken as the card says them; not every piece good then)
          var res = /** @type {any} */ ({ sats: card.balance, spent: spent, spentIn: spentIn, left: Math.max(0, card.balance - spentIn[ru]), at: (spent > 0 || unknownKeys > 0) ? 0 : cardCheckedNote(card) });
          if (unknownKeys > 0) res.unknownKeys = unknownKeys;
          return res;
        }, function () { throw cardError('no-route', 'The mint did not answer.'); });
    },

    /* When this phone last had the mint's word that everything now on this
     * card was good, in milliseconds; nought when it never had (`cardCheck`
     * writes it down). */
    cardCheckedAt: function (card) { return cardCheckedAt(card); },

    /* Whether the pieces of a card of software 1.20 are real, which the mint's word that they are unspent does not say: the mint's proofs
     * the card was read for (`cardLook`'s `opts.real`) are checked with the keys this wallet has (08a-flashcard.js, `cardRealCheck`).
     * Resolves 'ok' (every piece on the card is real), 'fake' (a proof does not verify) or 'unproven' (not every piece is shown real, and
     * none is shown false); null for a read that lists no nonces (`bare`). Never rejects. What it finds real is kept by nonce. */
    cardRealCheck: function (card) { return cardRealCheck(wallet, card); },

    /* Ecash found for this card (`cardAdopt`), asked of the mint: what was on
     * a card once and spent is struck off. Resolves how many rows went. */
    cardOwedCheck: function (card) { return cardOwedPrune(card); },

    /* Whether this phone is the one that can take this card back. */
    cardIsMine: function (card) { return !!(card && card.key && card.record && cardMine(card)); },

    /* Change due to cards that could not be made when they paid, made now
     * where it can be (`cardDueRetry`): [{ forHash, state, sats }]. */
    cardDueRetry: function () { return cardDueRetry(); },
    /* The tails of offline card payments' change, owed back to their cards (08a2-offline-tail.js): each row as it is, and the step that
     * moves them on (set aside at settling, locked to the card, dropped off). `cardTailOwed(key, unit)`: what this phone owes one card in
     * tails now, the figure its cap is held to. */
    cardTails: function () { return JSON.parse(JSON.stringify(cardTailRows())); },
    cardTailRun: function () { return cardTailRun(); },
    // what of the tails out for their re-lock is in the pile or held for its swap, in `unit` at `mint` (the connected one where none): set aside by the books
    cardTailAside: function (unit, mint) { return cardTailAside(mint, unit || 'sat'); },
    cardTailOwed: function (key, unit) { return cardTailOwedNow(String(key || ''), unit || 'sat'); },
    // (the caps, in a unit, and the suites' switch for the re-lock straight after settling: tests/flashcard-offline-tail.js)
    _cardTailCaps: function (unit, caps) { return caps === undefined ? cardTailCaps(unit || 'sat') : cardTailCapsLay(unit || 'sat', caps); },
    _cardTailAuto: function (on) { return cardTailAutoOn(on); },
    // (the order of the offline candidates, { change, tail, pieces }: below 0 where the first is the better, `cardOfflineOrder`)
    _cardOfflineOrder: function (a, b) { return cardOfflineOrder(a, b); },
    _cardOfflineBest: function (list) { return cardOfflineBest(list); },
    _cardOfflineTapMs: function (pieces, outs) { return cardOfflineTapMs(pieces, outs); },
    /* What is due: [{ forHash, card, sats }]. */
    cardDue: function () {
      return cardStore(CARD_DUE).map(function (d) { return Object.assign({ forHash: d.forHash, card: d.card }, cardGot(cardRowUnit(d), Math.round(Number(d.owed) || 0))); });
    },

    /* A payment a card left part way through and this phone holds for its next
     * tap (`cardHeld`): { card, held, want, at, fresh } or null. `cardHeldLetGo(key)`
     * gives it back instead (all held, with no key): what it signed is made into
     * pieces for the card and owed to it. Resolves { sats, made }. */
    cardHeldPayment: function (key) {
      var r = cardHeld(key);
      // `held` and `want` in the card's unit (`unit`)
      return r ? { card: r.card, unit: cardRowUnit(r), held: Number(r.worth) || 0, want: Number(r.resume.want) || 0, at: Number(r.at) || 0, fresh: cardHeldFresh(r) } : null;
    },
    /* Signatures this phone asked a card for and never saw: how many are still open (`cardAskedBack`). */
    cardAskedOpen: function () { return cardStore(CARD_SWAPS).filter(function (r) { return r && r.asked; }).length; },
    /* The limit on one payment, as its holder set it: the dollars, or 0 (`cardPaceNote`); and what a payment
     * that leaves the card for `sats` waits on a card of software 1.13 or later with that limit, in seconds: `made`, how many
     * pieces of change the card is asked to make (each counts as one signature done on the card of 1.13, two for every three
     * on a card that is `costed`, 1.14 and on: `info.costed`), and `second`, that a payment has been signed in the same time
     * in the field already and the owner's grant is not in the tap (`cardWaitSigns`). */
    cardPaceUsd: function (key) { var r = cardPaceAll()[key]; return (r && r.usd > 0) ? r.usd : 0; },
    // and the no-PIN allowance's (software 1.16): the dollars it was set in, or 0
    cardNoPinUsd: function (key) { var r = cardPaceAll()[key]; return (r && r.noPinUsd > 0) ? r.noPinUsd : 0; },
    /* NO PIN AMOUNT, this phone's own rule for a card (`cardNoPinTxNote`): { n, unit, usd } or null; set with `n` in `unit` ('usd'
     * cents, or 'sat'), 0 for none. The card is told nothing of it. */
    cardNoPinTx: function (key) { return cardNoPinTxOf(key); },
    cardSetNoPinTx: function (key, n, unit, usd) { cardNoPinTxNote(key, n, unit, usd); },
    /* `over` (the sixth): the card's `info.waitOver`, the signatures for the first limit's worth over (7 to software 1.16, 10 from 1.17);
     * without it the answer is by the older rule. `more` and `floor` (the seventh and eighth): `info.waitMore` and `info.waitFloor`, the
     * card's every-payment floor (2.3). */
    // (the seconds a wait of `signs` askings holds `card`, at its own pace: `cardWaitSeconds`, for the suites)
    _cardWaitSeconds: function (signs, card) { return cardWaitSeconds(signs, card); },
    cardWait: function (limit, sats, made, second, costed, over, more, floor, shape) { return cardWaitSeconds(cardWaitSigns(limit, sats, made, second, costed, over, more, floor, shape)); },
    /* The receipts this phone has read from its own card: [{ n, time, sats, hash, out }], oldest first (08a-flashcard.js). */
    /* The hashes of what the card signed to let go of pieces the mint had spent (`cardLetGoNote`): its receipts with these hashes moved no money. */
    cardSpentLetGo: function (key) { return cardLetGoOf(String(key || '')); },
    cardReceipts: function (key) { var r = cardReceiptsAll()[key]; return (r && Array.isArray(r.list)) ? r.list.slice() : []; },
    /* The hashes of what this phone itself asked the card to sign (`cardSignedHereOf`), and since when it kept them: its receipts with
     * one of these are payments made at this phone. For a card's HISTORY alone, which shows the others as made at another phone. */
    cardSignedHere: function (key) { return cardSignedHereOf(String(key || '')); },
    /* With no key, the cards held may hold different units, and sats and cents are never added together: the answer is the
     * first unit's, and `also` the rest, [{ unit, amount, sats, made }] a unit (as `cardTakeBack` answers). */
    cardHeldLetGo: function (key) {
      var w = null;
      try { w = need(); } catch (e) { w = null; }
      var rows = cardStore(CARD_TAKEN).filter(function (r) { return r && r.resume && (!key || r.card === key); });
      var by = {}, order = [];
      return rows.reduce(function (chain, r) {
        return chain.then(function () {
          return cardHeldRelease(r, w).then(function (x) {
            var u = x.unit || cardRowUnit(r);
            if (!by[u]) { by[u] = { amount: 0, made: false }; order.push(u); }
            by[u].amount += x.amount || 0;
            by[u].made = by[u].made || !!x.made;
          });
        });
      }, Promise.resolve()).then(function () {
        if (!order.length) return Object.assign(cardGot('sat', 0), { made: false });
        var each = order.map(function (u) { return Object.assign(cardGot(u, by[u].amount), { made: by[u].made }); });
        return each.length > 1 ? Object.assign(each[0], { also: each.slice(1) }) : each[0];
      });
    },

    /* Signed pieces the mint has not answered for yet: [{ id, sats, card }]. */
    cardTaken: function () {
      return cardStore(CARD_TAKEN).map(function (r) { return Object.assign({ id: r.id }, cardGot(cardRowUnit(r), cardRowAmt(r)), { card: r.card }); });
    },

    /* Ask the mint again about each. Resolves [{ id, state: 'paid' | 'spent' | 'bad' | 'putback' | 'waiting', sats }];
     * `bad` is pieces the mint never signed, `putback` a refusal with some of the pieces
     * still good: they are owed back to the card (`owed`, and `limited` where its day
     * stays charged for them). */
    cardSettle: function () {
      var out = [];
      /* A TAKEN row a card's payment kept with no route left behind (a tap cut off before its last step) is that payment's
       * copy, not another payment: struck here first, never posted (`cardKeptTidy`, 08a-flashcard.js). */
      try { cardKeptTidy(); } catch (eTidy) { console.warn('[foxy] card: kept payments could not be looked over:', (eTidy && eTidy.message) || eTidy); }
      var here = '';
      try { here = canonicalMint(mintOf(need())); } catch (eHere) { here = ''; }
      return cardStore(CARD_TAKEN).reduce(function (chain, row) {
        return chain.then(function () {
          /* A row of a card at another mint than this phone's (one that paid this phone from there, 26f-flashcard.js `fcXmPay`)
           * is settled at that mint, on a visit (`cardAwayLeft`): asked here, its pieces would be taken for this mint's, and what
           * it owes the card made from this mint's pile. */
          var rowAt = cardRowMint(row);
          if (here && rowAt && rowAt !== here) { out.push(Object.assign({ id: row.id, state: 'waiting', away: rowAt }, cardGot(cardRowUnit(row), 0))); return null; }
          /* A payment the card left part way through, held for its next tap
           * (`cardHeld`): left alone while it is fresh, and given back once it
           * is not. */
          if (row && row.resume) {
            if (cardHeldFresh(row)) { out.push(Object.assign({ id: row.id, state: 'held' }, cardGot(cardRowUnit(row), 0))); return null; }
            var wl = null;
            try { wl = need(); } catch (x0) { wl = null; }
            return cardHeldRelease(row, wl).then(function (r) { out.push({ id: row.id, state: 'released', unit: r.unit, amount: 0, sats: 0, owed: r.amount, refund: true, made: r.made }); });
          }
          /* A take-back the mint said was spent before it gave its outputs back (`unrestored`, 08a-flashcard.js `cardSwapTaken`): its
           * swap's record is what is asked again, in its own turn (`recoverSwaps`), and finishes it (`cardTakenFound`). Not posted
           * again here while that record is kept: said as waiting, with what it is. */
          /* (and a take-back whose swap the recovery has already found, its entry written: finished, never posted again) */
          if (row && row.lost && FoxyWallet.txSeen(row.id)) {
            cardTakenFound(row.id);
            out.push(Object.assign({ id: row.id, state: 'paid' }, cardGot(cardRowUnit(row), cardRowAmt(row)), { change: 0, refund: false, send: false }));
            return null;
          }
          /* (a lost card's take-back the mint refused as already spent is posted again only by a RESTORE a day after, which counts
           * the second refusal, `_cardTakeBackPieces`; a card payment's, only once its record has let go) */
          if (row && row.unrestored && (row.lost || cardSwapOpen(row.id))) {
            out.push(Object.assign({ id: row.id, state: 'waiting', unrestored: true }, cardGot(cardRowUnit(row), 0), { owed: cardRowAmt(row) }));
            return null;
          }
          /* Its pieces spent at the mint and its outputs not signed (`spent-unrestored`): asked again only now and then (`cardRefusal`). */
          if (Number(row.spentLast) > 0 && Date.now() - Number(row.spentLast) < CARD_SPENT_EVERY) {
            out.push({ id: row.id, state: 'spent-unrestored', sats: 0, owed: 0, limited: false, why: CARD_SPENT_UNFOUND_WORDS });
            return null;
          }
          /* (a lost card's row never counted in the run of counters the mint signed nothing for: counted before it is posted, and one
           * that would set its swap out as it is posted, past the budget, waits for a RESTORE; review of b30/card-money-fix, L6) */
          if (row && row.lost && !cardLostRunCount(row)) {
            out.push(Object.assign({ id: row.id, state: 'waiting' }, cardGot(cardRowUnit(row), 0)));
            return null;
          }
          /* Found paid: what it owes the card back (its over-payment, or all of a
           * refund) is made now, as the tap would have made it, and waits for the
           * card's next tap. Missing, a receiver whose answer was lost kept it. */
          return cardSwapTaken(row, true).then(function (r) {
            var w = null;
            try { w = need(); } catch (x) { w = null; }
            /* A card paying out of this phone (`row.send`) whose answer came late: the payment it was for was never made, so
             * none of it is this phone's. All of it goes back to the card, as a refund does. */
            var owing = row.send ? Object.assign({}, row, { refund: true }) : row;
            /* (a card crossing at a cashier's till: what its swap gave is held, `cardout-<id>`, never in the cashier's pile, and goes back
             * by a swap into the card's pieces, `cardOutLockBack`; never made from the pile, review of Build 32, H2) */
            var heldOut = 'cardout-' + row.id;
            var owe = (row.send && row.cashier)
              ? (load(K.held, {})[heldOut] ? cardOutBack(heldOut) : Promise.resolve({ amount: 0 }))
              : w ? cardOweBack(owing, w, null, null, r) : Promise.resolve({ amount: 0 });
            // the change the card made for itself (1.12) is owed to it already, and goes back with any made here
            var itself = function () { return row.all ? 0 : cardBlindOwed(row.id).amount; };
            // in the row's unit: `amount`, and `sats` for a bitcoin card's only
            return owe.then(function (o) {
              out.push(Object.assign({ id: row.id, state: 'paid' }, cardGot(r.unit, r.amount), { change: ((o && o.amount) || 0) + itself(), refund: !!(row.refund || row.send), send: !!row.send }));
            }, function () {
              out.push(Object.assign({ id: row.id, state: 'paid' }, cardGot(r.unit, r.amount), { change: itself(), refund: !!(row.refund || row.send), send: !!row.send }));
            });
          },
            function (e) {
              var kind = e && e.card;
              /* (`no-keyset`: the mint has no keyset of the unit active to sign the card's swap on, `cardSwapFixed`; said, and the row kept) */
              out.push({ id: row.id, state: kind === 'spent' ? 'spent' : kind === 'bad-pieces' ? 'bad' : kind === 'putback' ? 'putback' : kind === 'no-keyset' ? 'no-keyset' : kind === 'spent-unrestored' ? 'spent-unrestored' : 'waiting', sats: 0,
                         owed: (e && e.owed) || 0, limited: !!(e && e.limited), why: (kind === 'no-keyset' || kind === 'spent-unrestored') ? String(e.message || '') : undefined });
            });
        });
      }, Promise.resolve()).then(function () { return out; });
    },

    /* What the phone's card link says is happening, pushed from Swift
     * (Foxy/Flashcard/CardLink.swift through FoxyBridge+Flashcard.swift):
     * { stage: 'connected' | 'say' | 'end' | 'lost', text }. The card screen
     * shows the same line the sheet does. */
    /** @type {?function(*): void} */
    _onCard: null,
    onCard: function (fn) { FoxyWallet._onCard = typeof fn === 'function' ? fn : null; },
    _card: function (ev) {
      var fn = FoxyWallet._onCard;
      if (typeof fn !== 'function' || !ev || typeof ev !== 'object') return;
      var said = { stage: String(ev.stage || ''), text: String(ev.text || '') };
      // a card read at this tap says its design ('seen'), for the screen behind the sheet to draw it as itself
      if (ev.design !== undefined) said.design = String(ev.design || '');
      try { fn(said); } catch (e) { console.warn('[foxy] card progress watcher:', e && e.message); }
    },

    /* ---- a tap ------------------------------------------------------------
     *
     * One tap of a card on this phone: iOS's NFC session, opened with a line
     * of text for its sheet, and a `link` the functions above talk through
     * while it is open (Foxy/Flashcard/CardLink.swift). `fn(link)` is what to
     * do with the card; when it settles, the sheet is closed with a word of
     * how it went, and its result or its error is this call's.
     *
     * `link.say(text)` changes the sheet's line as the tap goes on. The PIN
     * is not this function's business: whoever calls has it, passes it to the
     * card through the functions above, and lets go of it.
     *
     * Rejects with `card: 'cancelled'` when the sheet was dismissed or timed
     * out with no card, and `card: 'no-nfc'` on a phone that cannot read one.
     *
     * `cardStop` takes the sheet down from the page's side: a session waiting
     * for a card then ends as cancelled, and one in the middle of a card as
     * the card having gone. */
    cardStop: function () { return bridgeAsk('cardEnd', { outcome: 'cancelled', error: 'Cancelled' }, 5000).then(null, function () {}); },

    // the sheet's words for each outcome that leaves the person something to do, and the outcome a failure is named as (08a-flashcard.js, `cardEndOf`)
    cardEndWords: function () { return Object.assign({}, CARD_END_WORDS); },
    cardEndOf: function (e) { return cardEndOf(e); },
    /* `opts.again(e)`: where `fn` failed because the card left part way through
     * and what was done stands (a payment held, a withdrawal kept, pieces
     * written), the line for the sheet to ask for the card again with, and
     * '' otherwise. The sheet then stays up and looks for the card
     * (`link.again`), and `fn` runs again in it: the person sees the same sheet
     * ask for the card, not a sheet that ends in red and a card to press. A
     * sheet dismissed or timed out while it looks rejects with `fn`'s error and
     * `sheetClosed`, and the screen says what is left. */
    /* (Build 32) The card sheets opened and the taps made in them since the page began, for a flow that spans several
     * (`card.pay`, `card.pickup`): read at its start and at its end. Counts only. */
    cardTapCount: function () { return { sheets: cardTapTally.sheets, taps: cardTapTally.taps }; },
    cardSession: function (text, fn, opts) {
      // the page's background work waits while this sheet is up (`cardAfter`): until the card is let go, or the tap settles
      cardSheets += 1;
      // (Build 32) for the beta reports' `card.pay` and `card.pickup`: every sheet, and every tap in it (`cardTapCount`)
      cardTapTally.sheets += 1;
      var down = false;
      var sheetDown = function () { if (down) return; down = true; cardSheetDown(); };
      var link = {
        released: false,
        // when the sheet was asked for: iOS ends it a minute on, which a card held for its change must fit in (08a-flashcard.js `cardHoldFits`)
        begunAt: Date.now(),
        // what is true of the card for as long as this sheet is up, and no longer (08a-flashcard.js, `cardProvedHere`)
        one: {},
        // the page's own time for the sheet's commands, for a test build's line of them (`cardTimesSay`): counts and times only
        timed: { n: 0, ms: 0, trips: 0, said: false },
        send: function (apdu) {
          // once let go, nothing more is asked of the card; the sheet is gone
          if (link.released) return Promise.reject(new Error('the card was let go'));
          return cardTimesTrip(link.timed, 1, bridgeAsk('cardSend', { apdu: String(apdu) }, 15000));
        },
        /* Several commands sent back to back by the phone (`cardSendMany`, FoxyBridge+Flashcard.swift): the answers in order, the
         * last the first that was not 9000, and `lost` where the card left part way. One trip to the phone and back for all of
         * them, where one each was most of a load's time on a busy phone. A phone with no such step answers `unsupported`, and
         * the commands are sent one at a time (`cardTalk`). */
        sendMany: function (apdus) {
          if (link.released) return Promise.reject(new Error('the card was let go'));
          if (link.noMany) return Promise.reject(Object.assign(new Error('unsupported'), { unsupported: true }));
          var list = (apdus || []).map(String);
          return cardTimesTrip(link.timed, list.length, bridgeAsk('cardSendMany', { apdus: list }, 15000 + 2000 * list.length)).then(function (text) {
            var parts = String(text || '').split(',').filter(function (x) { return x !== ''; });
            var lost = parts.length > 0 && parts[parts.length - 1] === 'lost';
            return { answers: lost ? parts.slice(0, -1) : parts, lost: lost };
          }, function (e) {
            if (/unknown action/i.test(String((e && e.message) || ''))) {
              link.noMany = true;
              throw Object.assign(new Error('unsupported'), { unsupported: true });
            }
            throw e;
          });
        },
        /* Sixteen random bytes from the phone for the card's proof of its key (AUTH) in this sheet's tap (`cardAuthNonce`,
         * FoxyBridge+Flashcard.swift): the phone takes an AUTH as proof only over its own, never over bytes this page chose (B3-H7).
         * Resolves 32 hex, or rejects. */
        authNonce: function () {
          if (link.released) return Promise.reject(new Error('the card was let go'));
          return bridgeAsk('cardAuthNonce', {}, 5000).then(function (text) {
            var h = String(text || '').toLowerCase();
            if (!/^[0-9a-f]{32}$/.test(h)) throw new Error('the phone gave no nonce');
            return h;
          });
        },
        /* Whether a read of the card `key` that asks no proof of its key should ask it after all (`cardOwnerNeedsProof`,
         * FoxyBridge+Flashcard.swift): yes where the phone keeps nothing yet that a lift or a put-back is held to. Resolves true or false;
         * a phone with no such step, or no answer, is false, as before. */
        needsProof: function (key) {
          if (link.released) return Promise.resolve(false);
          return bridgeAsk('cardOwnerNeedsProof', { key: String(key || '') }, 5000).then(function (text) {
            var j = null;
            try { j = JSON.parse(String(text)); } catch (e) {}
            return !!(j && j.needs === true);
          }, function () { return false; });
        },
        say: function (line) {
          if (link.released) return Promise.resolve();
          return bridgeAsk('cardSay', { text: String(line || '') }, 5000).then(null, function () {});
        },
        /* The card has done its part and the rest (the mint) needs no card: the
         * sheet ends now with its tick and a word, and what `fn` still has to do
         * goes on with no sheet. The end is not said twice. Resolves when the
         * phone has been told. */
        release: function (line) {
          if (link.released) return Promise.resolve();
          link.released = true;
          sheetDown();
          return bridgeAsk('cardEnd', { outcome: 'released', text: String(line || CARD_TICK_LINE) }, 5000).then(function () { cardTimesSay(link.timed); }, function () {});
        },
        /* The card left part way through: the sheet stays up and looks for it
         * again (`cardAgain`). Resolves when a card is there. Rejects
         * `cancelled` when the sheet was dismissed or timed out, and with
         * `unsupported` from a phone whose native side has no such step. */
        again: function (line) {
          if (link.released) return Promise.reject(cardError('cancelled', 'The card was not tapped.'));
          return bridgeAsk('cardAgain', { text: String(line || 'Tap behind the phone.') }, 63000).then(function () {
            // a card back in the field is powered up afresh: it has not been told the time this time, and it has signed nothing in it
            // (`cardPaid`: a second payment in one time in the field waits)
            /* nor is its key proved: the card held now may be another device giving the same key, and a read that asks the proof (AUTH,
             * about a second, inside a load tap's own time as at a first tap, CARD_LOAD_OWN_MS) asks it again. A change tap asks none, as
             * before (`noAuth`) (red team 2026-11-22 H1) */
            link.one.told = false; link.one.key = ''; link.one.paid = 0; link.one.proved = null;
            // and what was read of its places is not known to hold any more: it was out of the field (`cardPlacesNote`)
            delete link.one.places;
            // and a proof put off is the earlier card's, not this one's (`cardLater`)
            delete link.one.later;
          }, function (e) {
            var x = cardError('cancelled', 'The card was not tapped.');
            x.unsupported = /unknown action/i.test(String((e && e.message) || ''));
            throw x;
          });
        },
      };
      /* A tap that goes on to the mint opens the road to it as the sheet opens
       * (`opts.warm`), while the card is found and read and signs: the swap that
       * comes after takes the circuit made ready, and is not the one that waits
       * for a new one (`warmMint`). */
      if (opts && opts.warm) { try { FoxyWallet.warmMint(); } catch (e) {} }
      /* and the keys of the mint's keysets this phone has not loaded, asked now, before a card is held, so that no tap is held for them
       * (`cardKeysAhead`, backlog 501) */
      if (opts && opts.warm) { try { cardKeysAhead(); } catch (eK) {} }
      // and the newest block header, if the one kept is old: for the next tap, not this one (`cardClock`); a throw here must not leave the sheet counted up
      try { headerSoon(); } catch (eH) { /* the next tap fetches it */ }
      /* How the sheet ends, named for the phone (`outcome`), which holds the one table of outcomes to the tick or the "!" (Foxy/Flashcard/
       * CardGate.swift, `endMarks`): the tick is for a tap that finished what it was for (`done`, `released`), and anything that leaves the
       * person with something more to do, or that failed, is the "!" with a line that says what to do next (`cardEndLine`). The
       * words of the outcomes the screen explains are the app's own where it has them (`FoxyWallet.cardEndWords`). */
      var ended = function (e) {
        var end = cardEndOf(e);
        return bridgeAsk('cardEnd', end, 5000).then(function () { cardTimesSay(link.timed); throw e; }, function () { throw e; });
      };
      var tries = 0;
      /* The error that said what was kept (a payment held, a withdrawal taken
       * part way): a later tap of the same sheet that only lost the card again
       * says nothing new, and must not hide it. */
      var kept = null;
      var worst = function (e) { return (kept && e && (e.card === 'gone' || e.card === 'cancelled') && e !== kept) ? kept : e; };
      var run = function () {
        cardTapTally.taps += 1;
        return Promise.resolve().then(function () { return fn(link); }).then(function (r) {
          if (link.released) return r;
          // `link.doneText`: what the sheet ends with, where `fn` has more to say than "done" (the change back on the card)
          /* a tap that left some of what it was for still to do (money still owed to the card, a signature still to come) did not finish it */
          var more = !!(r && typeof r === 'object' && Number(r.left) > 0);
          /* (but a tap that put on all it could with no PIN, where what is left waits only for the card's PIN (`cardWriteOwed`'s
           * `pin-needed`), finished: another tap of it would put nothing on, and the screen asks for the PIN. The card-tail fix, F1) */
          var pinTail = more && r.why === 'pin-needed' && (r.amount > 0 || r.sats > 0);
          if (pinTail) more = false;
          return bridgeAsk('cardEnd', more ? { outcome: 'tap-again', text: cardEndLine('tap-again') } : { outcome: 'done', text: String(link.doneText || CARD_TICK_LINE) }, 5000).then(function () { cardTimesSay(link.timed); return r; }, function () { return r; });
        }, function (e) {
          // the sheet was ended when the card was let go, and has nothing to say about what came after
          if (link.released) throw e;
          if (e && (e.resumable || e.card === 'partial')) kept = e;
          var line = '';
          try { line = (opts && typeof opts.again === 'function' && tries < 6) ? String(opts.again(e) || '') : ''; } catch (x0) { line = ''; }
          if (!line) return ended(worst(e));
          tries += 1;
          return link.again(line).then(run, function (x) {
            // a phone with no such step: closed as it always was, and the screen takes it up
            if (x && x.unsupported) return ended(worst(e));
            var said = worst(e);
            try { said.sheetClosed = true; } catch (x1) {}
            throw said;
          });
        });
      };
      return bridgeAsk('cardBegin', { text: String(text || 'Tap behind the phone.') }, 63000).then(run, function (e) {
        var why = String((e && e.message) || '');
        if (/not available|cannot read|no nfc/i.test(why)) throw cardError('no-nfc', 'This phone cannot read a card.');
        /* Only the person's own dismissal of the sheet is a plain cancel. The sheet timing out, iOS ending it for any other reason, and
         * this deadline passing are the same kind but marked `quiet`, so the screen that asked can leave without making anything of it. */
        /* A wait a newer look for the card took the place of (the phone's `superseded`): the session goes on for that look, so the
         * sheet stays up for it; a quiet cancel for this one (review of b4/radio L3). */
        if (/newer look for the card/i.test(why)) throw cardError('cancelled', 'The card was not tapped.', { quiet: true, superseded: true });
        var quiet = /timed out|did not answer|interrupted/i.test(why);
        throw cardError('cancelled', /timed out|did not answer/i.test(why) ? 'No card was tapped.' : 'The card was not tapped.', quiet ? { quiet: true } : undefined);
      /* (every session counts itself down as it ends, the superseded one too: the newer look that took its place is a session of its own,
       * counted when it began. Skipped for a superseded one, the count stayed above 0 and every `cardAfter` job waited for a relaunch;
       * outside audit B4-H06) */
      }).then(function (r) { sheetDown(); return r; }, function (e) { sheetDown(); throw e; });
    },

