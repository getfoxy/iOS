
    /* ---- money sent to a Cashu Card 2.3 for pickup (08j-card-delivery.js) ----
     *
     * The owner's side: `cardDropSend(cardKey, amount, { unit })` makes the pieces at the card's mint, locked to the card's keys for
     * a date fourteen days on, files them and posts them to the card's box; `cardDropSummary(cardKey)` is what is waiting, came
     * back, or was picked up; `cardDropRows()` every send. `cardDropOwnerLook()` looks for pickup proofs, `cardDropTakeBack()` takes
     * back what was not picked up a day after its date (both also run at every connect).
     *
     * A reader's side: `cardPickupLook(cardKey)` looks in the boxes of a card whose inbox a tap read and checks what it finds
     * ({ amount, unit, drops }); `cardPickup(link, { pin, card })` puts it on in a tap with the PIN. `_cardMail(body)` is the phone's
     * hand-over of a message heard in a look (FoxyBridge+CardMail.swift). Hooks for the app: `_onCardWaiting({ card, amount, unit })`
     * after a look found money for a card read here, `_onCardPicked({ card, sat, usd })` when a pickup proof moved a send on. */
    // whether any of it is on in this build (`CARD_DELIVERY`): the app offers none of it where it is not; on as Foxy ships since 2026-11-27, the suites turn it off or on
    cardDeliveryOn: function () { return cardDelivery(); },
    // (turned on or off only by the suites: page code in a shipped build reads it and cannot set it)
    _cardDelivery: function (on) { return cdTests() ? cardDelivery(on) : cardDelivery(); },
    cardDropSend: function (cardKey, amount, opts) { return cdSend(cardKey, amount, opts); },
    cardDropSummary: function (cardKey) { return cdSummary(cardKey); },
    cardDropRows: function () { return cdRows().map(function (r) { return Object.assign({}, r, { token: undefined }); }); },
    cardDropOwnerLook: function () { return cdOwnerLook(); },
    cardDropTakeBack: function () { return cdTakeBack(); },
    cardDropPost: function () { return cdPostAll(); },
    cardPickupLook: function (cardKey) { return cdPickupLook(cardKey); },
    cardPickupFound: function (cardKey) {
      var f = cdFound[cardKey];
      var drops = (f && f.drops) || [];
      // (each unit on its own: `also` the other's)
      return Object.assign(cdByUnit(drops), { drops: drops.length });
    },
    // (the drop-off's card, `card`, is the card its PIN is for: the one name this function takes for it, `cdPickup` holding the tap to it)
    cardPickup: function (link, opts) {
      var o = opts || {};
      var key = typeof o.card === 'string' ? o.card : (o.card && typeof o.card.key === 'string') ? o.card.key : '';
      var unbound = cardPinUnbound({ pin: o.pin, only: key || undefined, anyCard: o.anyCard });
      return unbound ? Promise.reject(unbound) : cdPickup(link, opts);
    },
    // whether a tap read a card's inbox in this session (a card with an owner, read at a phone that is not its owner, with a route)
    cardInboxRead: function (cardKey) { var s = cdInboxSeen[cardKey]; return !!(s && Object.keys(s.names).length); },
    _cardMail: function (body) { cdMail(body); },
    _cardDropCopy: function (j) { return cdCopyOne(j); },
    // (tests: the box keys and the inbox name as this page works them out, for a second implementation to hold them to)
    _cardBox: function (nameHex, j) { return cdTests() ? cdBox(nameHex, j) : null; },
    /* Money a phone made for a card and could not write, dropped off for the card's next tap at any Foxy phone (08j-card-delivery.js,
     * `cdHandOffAll`, `cdHandOffLook`): run by themselves after such a write and a read; here for the suites and the screens.
     * `cardHandOffWaiting(key)`: what was found for a card, { amount, unit, drops }, put on at its next tap here with the PIN. */
    cardHandOff: function (on) { return cardHandOff(on); },
    cardHandOffPost: function () { return cdHandOffAll(); },
    /* A payment's change held back from the drop-off while its flow still asks for its card (`cdHandOffHold`): `ms` for how long (at
     * most the app's confirmation hold), 0 to let it go, which posts it at once. */
    cardHandOffHold: function (forHash, ms) { return cdHandOffHold(String(forHash || ''), ms); },
    cardHandOffLook: function (cardKey) { return cdHandOffLook(String(cardKey || '')); },
    cardHandOffWaiting: function (cardKey) { var d = cdHandOffDrops(String(cardKey || ''), true); return Object.assign(cdByUnit(d), { drops: d.length }); },
    // the mint asked again, with no card held, right before a sheet that writes such money opens (`cdHandOffFresh`)
    cardHandOffFresh: function (cardKey) { return cdHandOffFresh(String(cardKey || '')); },
    // the cards this phone holds dropped-off money for, its own rows or found ones: each refreshed on its own before a write (`fcWriteRun`)
    cardHandOffCards: function () {
      var k = {};
      Object.keys(cdHandFound).forEach(function (x) { if (cdHandOffDrops(x, true).length) k[x] = true; });
      cardStore(CARD_OWED).forEach(function (r) { if (r && r.elsewhere && !Array.isArray(r.blind) && r.card) k[r.card] = true; });
      return Object.keys(k);
    },
    // (tests: the page opened again, as after the app was shut mid-post: no drop-off is being posted in this session, `cdHandOffPosting`)
    /* (as the app opens again: what this session posted, and what its looks found, are forgotten; a phone now looks at every tap, so a
     * test's reopened app must not keep a look's fresh word from before, the keeper 2026-12-02) */
    _cardHandOffRestart: function () { if (cdTests()) { cdHandOffPosting = {}; cdHandFound = {}; cdFound = {}; } },
    _cardHandOffBox: function (cardKey, W) { return cdTests() ? cdHandOffBox(cardKey, W) : null; },
    _cardInboxName: function (cHex, week) { return cdTests() ? cdInboxName(cHex, week) : null; },
    _cardDropSplit: function (amount, most) { return cdTests() ? cdSplit(amount, most) : null; },
    // (tests: the owner's key for its card, `cdOwnerKey`, to sign as only the owner can)
    _cardOwnerKey: function (cardKey) { return cdTests() ? cdOwnerKey(cardKey) : Promise.resolve(''); },
    _cardProofMs: undefined,
    // (tests: what a connect does for sends and Drop Off IDs, `cdOnConnect`, and how a reader's figures are cut by unit, `cdByUnit`)
    _cardDropOnConnect: function () { return cdTests() ? cdOnConnect() : Promise.resolve(null); },
    // (tests: the check at the mint of what was filed or rebuilt unchecked, `cdRecheck`, as an owner's look runs it)
    _cardDropRecheck: function () { return cdTests() ? cdRecheck() : Promise.resolve(0); },
    _cardDropByUnit: function (drops) { return cdTests() ? cdByUnit(drops) : null; },

    /* ---- Drop Off IDs (08k-card-dropoff.js) ----
     *
     * The owner's side: `dropOffShare(cardKey, name, label)` gives the person a code ({ code, name, j }; a ninth is refused, `full`);
     * `dropOffList(cardKey)` the people with one; `dropOffDelete(cardKey, id)` ends one. The person's side: `dropIdRead(text)` reads a
     * code ({ tag, label, state }), `dropIdKeep(text, name)` saves it, `dropIds()` lists what is saved, `dropIdRefresh(tag)` reads the
     * newest renewal from the relays, `dropIdSend(tag, amount)` drops off money for the card ({ amount, unit, sent }). */
    dropOffShare: function (cardKey, name, label) { return doShare(cardKey, name, label); },
    dropOffList: function (cardKey) { return doList(cardKey); },
    dropOffDelete: function (cardKey, id) { return doDelete(cardKey, id); },
    dropOffRenew: function () { return doRenewAll(); },
    dropIdRead: function (text) { var r = doRead(text); return { tag: r.tag, label: r.label, state: r.batch.state }; },
    dropIdKeep: function (text, name) { return doKeep(text, name); },
    dropIds: function () { return doIds().map(function (r) { return { tag: r.tag, name: r.name, label: r.label, state: r.batch.state, unit: unitOf(r.batch.unit) || 'sat' }; }); },
    dropIdRefresh: function (tag) { return doRefresh(tag); },
    dropIdSend: function (tag, amount) { return doSend(tag, amount); },
    dropSentPost: function () { return doSentPostAll(); },
    // the list's copy to the recovery key, where due (also at every connect), and a copy read back after a restore (the Ecash ID's inbox)
    dropOffCopy: function () { return doCopyGrants(); },
    _dropOffCopyRead: function (j) { return doGrantsCopyOne(j); },
    // (tests: a code's batch as it was signed, to be held to the card's own keys)
    _dropIdBatch: function (text) { return cdTests() ? doRead(text).batch : null; },
    // (tests: a person's own mark on a message for their box, from their code's g, `doMark`)
    _dropOffMark: function (gHex, m) { return cdTests() ? doMark(m, gHex) : null; },
