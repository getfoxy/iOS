
    /* ---- money waiting for a card: who picks it up, and when (08l-dropoff-pickup.js, the keeper's rules of 2026-11-27) ----
     *
     * `cardDropOwner(key)`: 'mine', 'owned', 'none' or '' (no read here said). `cardDropWaiting(key)`: what waits for the card here,
     * { amount, unit, also, drops, owner, checked }. `cardDropLook(key)`: its boxes looked in now (or what a look of the last half hour
     * found), resolving the same. `cardDropCovers(key, need, unit)`: whether it makes a short payment enough. `cardDropOwnedLook()`: the owner's look at every card it owns, as each connect makes it.
     * `cardDropPay(link, opts)`: one tap with the PIN that puts what waits for `opts.only` on first, then pays as `cardPay`.
     * `cardDropAdd(link, { pin, card })`: the owner's ADD IT NOW, resolving the write with `went` and `waitingLeft`. */
    cardDropOwner: function (cardKey) { return cdpOwner(cardKey); },
    cardDropWaiting: function (cardKey) { return cdpWaiting(cardKey); },
    // (`opts.force`: a payment the card is short of, which looks first whatever the waits; the keeper, 2026-12-02)
    cardDropLook: function (cardKey, opts) { return cdpLook(cardKey, { force: !!(opts && opts.force) }); },
    // whether this phone is a till now (26m-till.js `syncTill`): a till looks after a covered payment by its waits, any other phone every tap
    cardDropTill: function (on) { return cdpTill(on === undefined ? undefined : !!on); },
    cardDropOwnedLook: function () { return cdpOwnedLook(); },
    // whether what waits makes a short payment of `need` (in `unit`) enough, by the dates one payment can spend: { covers, waits }
    cardDropCovers: function (cardKey, need, unit) { return cdpCovers(cardKey, Math.max(0, Math.round(Number(need) || 0)), unit); },
    cardDropPay: function (link, opts) {
      var o = opts || {};
      var unbound = cardPinUnbound(o);
      return unbound ? Promise.reject(unbound) : cdpPay(this, link, o);
    },
    cardDropAdd: function (link, opts) {
      var o = opts || {};
      var unbound = cardPinUnbound({ pin: o.pin, only: o.card || undefined });
      return unbound ? Promise.reject(unbound) : cdpAdd(this, link, o);
    },
