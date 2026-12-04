  /* ---- money waiting for a card: who picks it up, and when (the keeper's rules, 2026-11-27) ----------------------------------------
   *
   * "Waiting" is money locked to a card's key that is not on the card yet: what another phone made for it and dropped off in the card's
   * hand-off box (a change tail, `cdHandOffAll`, switch CARD_HANDOFF), what a reader found in its delivery box 0 (money its owner sent, and
   * the Drop Off ID drop-offs its owner checked and posted there, `cdPickupLook`, switch CARD_DELIVERY), and, on the owner's phone, its own
   * open sends and checked drop-offs (`cdOwnerTapRows`). It never is this phone's: no balance, no history. It goes on only in a tap with the
   * card's PIN (every 2.3 card takes no piece without it), each secret rebuilt under the card's own keys first (`cardWriteKeys`), and only
   * once the mint has said UNSPENT for it within two minutes with no card held (`cdHandOffFresh`). This part only says whose card it is,
   * what waits, when the boxes are looked in, and joins the pickup to a payment's tap; the write is the existing one.
   *   1. the owner's phone looks in the boxes of every card it owns at each connect (`cdpOwnedSoon`), and tells the app what it found;
   *   2. at another phone, an owned card's money as a card with no owner's, rule 3 (the keeper, 2026-12-03, decision 5 option B: "Always.
   *      Any phone collects an owned card's waiting money at any tap."; it used to go on there only where a payment was short);
   *   3. a card with no owner: put on first where a payment is short and it covers it (`cdpPay`, the app's `fcDpShort`), and otherwise
   *      offered right after the payment (the app's `fcDpOffer`);
   *   4. no look, and so no pickup, with no route (`routeOpen`).
   *
   * When the boxes are looked in (the keeper, 2026-12-02, option D amended), one look in both of a card's boxes, its hand-off box and its
   * box 0, one after the other, each at a relay of its own (`cdpLookBoth`):
   *   - after every tap of a card, once the card is let go and the tap's payment is done (`cdpReadLook`): at the owner's phone and at any
   *     other phone not in a till, every time, with no wait; at a till, once in CD_HANDOFF_LOOK_MS (and CD_LOOK_AGAIN_MS) a card;
   *   - a payment the card is short of looks first, before it is paid, on any phone (the app's `fcDpShort`, `cdpLook` with `force`): at a
   *     till for an owned card too, with about a second for it on the screen (the app's FC_DP_LOOK_MS);
   *   - never more than once in CD_LOOK_CAPPED_MS for a box a look found flooded, never with no route, never with a card's sheet up. */

  // a look in flight for a card, so that the app's look and the one after the sheet are one (`cdpLook`)
  var cdpLooking = /** @type {Object<string, Promise<any>|undefined>} */ ({});

  /* Whether this phone is a till now: the app says so as the till opens and ends (`cardDropTill`, 26m-till.js `syncTill`). */
  var cdpTillOn = false;
  function cdpTill(on) {
    if (on !== undefined) cdpTillOn = !!on;
    return cdpTillOn;
  }

  /* A card payment in flight here (`cardPay`): the look after its tap waits for it to be done, so the look never stands in the payment's way
   * (its mint, its route). Never longer than CDP_PAY_WAIT_MOST_MS: a payment that never ends holds no look back for good. */
  var CDP_PAY_WAIT_MOST_MS = 150000;
  var cdpPaying = 0;
  var cdpPaidQ = /** @type {Array<Function>} */ ([]);
  function cdpPayWatch(run) {
    cdpPaying += 1;
    var once = false;
    var done = function () {
      if (once) return;
      once = true;
      cdpPaying = Math.max(0, cdpPaying - 1);
      if (!cdpPaying) cdpPaidQ.splice(0).forEach(function (fn) { setTimeout(fn, 0); });
    };
    Promise.resolve(run).then(done, done);
    return run;
  }
  function cdpAfterPaid(fn) {
    if (!cdpPaying) { fn(); return; }
    var ran = false;
    var go = function () { if (ran) return; ran = true; clearTimeout(t); fn(); };
    var t = setTimeout(go, CDP_PAY_WAIT_MOST_MS);
    cdpPaidQ.push(go);
  }

  /* The look after a tap of a card (a read of its INBOX, `cdInboxRead`, and of its pieces, `cdHandOffNote`): one look in both its boxes,
   * once the card's sheet is gone and the tap's payment is done; at a till no sooner than its waits allow, anywhere else every time. What
   * it found is told to the app once (`_onCardWaiting`): with its amount only where every drop of it is proved (`checked`); a drop-off
   * only the card's PIN tap can check is said as money that may be waiting. One a card at a time. */
  var cdpReadDue = /** @type {Object<string, boolean>} */ ({});
  function cdpReadLook(cardKey) {
    var k = String(cardKey || '').toLowerCase();
    if (!k || cdpReadDue[k]) return;
    cdpReadDue[k] = true;
    // (Build 32) the read's time and the taps by then, the tap itself counted: where the beta reports' `card.pickup` begins
    var seenAt = Date.now(), tapsAt = { sheets: Math.max(0, cardTapTally.sheets - 1), taps: Math.max(0, cardTapTally.taps - 1) };
    var tick = function () {
      if (cardSheetUp()) { cardAfter(function () { setTimeout(tick, 0); }); return; }
      if (cdpPaying) { cdpAfterPaid(function () { setTimeout(tick, 0); }); return; }
      delete cdpReadDue[k];
      // (3.3: the printed code's mailbox, by its own waits, and the card's pickups settled, 08n-qr-taps.js)
      qrAfterRead(k);
      cdpLookBoth(k, { waits: cdpTillOn }).then(function (r) {
        if (!r || !r.looked) return;
        var w = cdpWaiting(k);
        if (!(w.amount > 0) || typeof FoxyWallet._onCardWaiting !== 'function') return;
        var hand = cdHandOffDrops(k, true).length > 0;
        /* (`checked`: the owner's phone rebuilt every piece from the card's secret; elsewhere a delivery is proved only where its pieces
         * were held to the card's keys for its date, `cdHeldToCard`; a drop-off is not) */
        var checked = !!w.checked;
        try { FoxyWallet._onCardWaiting({ card: k, amount: w.amount, unit: w.unit, also: w.also || [], drops: w.drops, handoff: hand, checked: checked, seenAt: seenAt, tapsAt: tapsAt }); } catch (e) {}
      }, function () {});
    };
    setTimeout(tick, 0);
  }

  /* One look in a card's boxes: its hand-off box (`cdHandOffPrep`) and its box 0 (`cdPickupPrep`), one after the other where both are
   * due, each its own request at its own relay (never both boxes' REQs to one relay), each box's messages held to its own keys as they
   * arrive (`cdMail`), and each box's flood pausing that box alone. `o.waits`: a till's after a covered payment, CD_HANDOFF_LOOK_MS and
   * CD_LOOK_AGAIN_MS a card. Resolves { looked } (whether any box was looked in). One a card at a time, joined with either box's own look
   * in flight. */
  var cdpBoth = /** @type {Object<string, Promise<any>|undefined>} */ ({});
  function cdpLookBoth(key, o) {
    var opt = o || {};
    if (cdpBoth[key]) return cdpBoth[key];
    if (cdHandLooking[key] || cdPickLooking[key]) {
      return Promise.all([cdHandLooking[key], cdPickLooking[key]].map(function (x) { return x ? x.then(null, function () { return null; }) : null; })).then(function () { return { looked: true }; });
    }
    if (!routeOpen() || cardSheetUp()) return Promise.resolve({ looked: false });
    var now = Date.now();
    var hand = (opt.waits && now - (cdHandLookedAt[key] || 0) < CD_HANDOFF_LOOK_MS) ? null : cdHandOffPrep(key);
    var pick = (opt.waits && now - (cdLookedAt[key] || 0) < CD_LOOK_AGAIN_MS) ? null : cdPickupPrep(key);
    if (!hand && !pick) return Promise.resolve({ looked: false });
    /* Both due: two looks, one after the other, each a request of its own to a relay picked at random for it (FoxyBridge+CardMail.swift),
     * so no one relay is asked for the hand-off box (which anyone who knows the card's key can work out) beside box 0's boxes: a relay
     * that saw both together, working with any merchant that read the card, could tie the owner's sends to the card (review of b30 M2).
     * And box 0's at a relay other than the one the hand-off look was just made at, where there is another (each look names its box,
     * `box`, and the phone keeps the two apart, `cardMailAvoid`): one relay asked both in a row could tie them by timing (L-c).
     * Still one look as the phone tells it: one flow, one answer, one screen. The hand-off box first (a short payment's look holds the
     * screen about a second, FC_DP_LOOK_MS; box 0 may finish after it). */
    var run;
    if (!pick) run = cdHandOffLook(key);
    else if (!hand) run = cdPickupLook(key);
    else run = cdHandOffLook(key).then(null, function () { return null; }).then(function () { return cdPickupLook(key); });
    var both = Promise.resolve(run).then(function () { return { looked: true }; }, function () { return { looked: true }; });
    cdpBoth[key] = both;
    var done = function () { if (cdpBoth[key] === both) delete cdpBoth[key]; };
    both.then(done, done);
    return both;
  }

  // whether this phone owns the card: its holder (`cardHolderOf`) of a card not handed on since, nor taken off its list
  function cdpMine(key) {
    var k = String(key || '').toLowerCase();
    var row = cardsOnFile()[k];
    if (!row || row.removed) return false;
    var rec = cardSeenAll()[k];
    if (rec && rec.handed) return false;
    // (the record a read here gave, where there was one: a card set up again by another phone names another refund key)
    var seen = cdHandSeen[k] && cdHandSeen[k].card;
    return cardHolderOf(k, (seen && seen.record.refundKey) || row.refundKey);
  }

  /* Whose a card is: 'mine' (this phone owns it), 'owned' (another phone does), 'none' (no phone has claimed it), or '' where no read here
   * said (the app keeps to what it did before then). */
  function cdpOwner(key) {
    var k = String(key || '').toLowerCase();
    if (cdpMine(k)) return 'mine';
    var s = cdHandSeen[k] && cdHandSeen[k].card;
    if (s && s.info && typeof s.info.owner === 'boolean') return s.info.owner ? 'owned' : 'none';
    // (an inbox is read only from a card with an owner, `cdInboxWanted`)
    if (cdInboxSeen[k] && cdInboxSeen[k].card) return 'owned';
    return '';
  }

  /* The owner's phone looks in a card's hand-off box with no read of it: what the look checks against is taken from the card's file (its
   * mint, unit and refund key, and the pieces this phone last saw on it). A read here since replaces it. */
  function cdpSeed(key) {
    if (cdHandSeen[key]) return true;
    var row = cardsOnFile()[key];
    if (!row || !row.mint) return false;
    var onCard = {};
    var pieces = row.pieces && typeof row.pieces === 'object' ? row.pieces : {};
    Object.keys(pieces).forEach(function (n) { var x = pieces[n]; if (x && !x.gone && !x.spent) onCard[n] = true; });
    var rec = cardSeenAll()[key];
    var units = !!(rec && Array.isArray(rec.units) && rec.units.length > 1);
    cdHandSeen[key] = { at: 0, onCard: onCard, sets: {}, fromFile: true,
      card: { key: key, record: { mint: canonicalMint(row.mint), unit: unitOf(row.unit) || 'sat', refundKey: String(row.refundKey || '').toLowerCase() },
              info: { units: units, limit: 0, owner: true } } };
    return true;
  }

  // the pieces the owner's file says are on the card, added to what the look leaves out as on it already (`cdHandOffCheck`)
  function cdpOnFile(key) {
    var seen = cdHandSeen[key];
    var row = cardsOnFile()[key];
    if (!seen || !row || !row.pieces || typeof row.pieces !== 'object') return;
    seen.onCard = seen.onCard || {};
    Object.keys(row.pieces).forEach(function (n) { var x = row.pieces[n]; if (x && !x.gone && !x.spent && !seen.onCard[n]) seen.onCard[n] = true; });
  }

  /* What waits for a card here, as one list of drops ({ unit, amount, nonces }), each piece once: a delivery found for it, a drop-off found
   * for it, and on its owner's phone its own open sends. */
  function cdpDrops(key) {
    var k = String(key || '').toLowerCase();
    var found = (CARD_DELIVERY && cdFound[k] && cdFound[k].drops) || [];
    var handed = cdHandOffDrops(k, true);
    var own = [];
    // (on the owner's phone, what its file says is on the card already is not waiting: the look's boxes still hold it, UNSPENT)
    var onFile = /** @type {Object<string, boolean>} */ ({});
    var mine = cdpMine(k);
    if (mine) {
      var frow = cardsOnFile()[k];
      var fp = frow && frow.pieces && typeof frow.pieces === 'object' ? frow.pieces : {};
      Object.keys(fp).forEach(function (n) { var x = fp[n]; if (x && !x.gone && !x.spent) onFile[n] = true; });
    }
    if (mine) {
      var row = cardsOnFile()[k];
      try { own = cdOwnerTapRows({ key: k, record: { refundKey: String((row && row.refundKey) || '') } }); } catch (e) { own = []; }
    }
    var seen = /** @type {Object<string, boolean>} */ ({});
    /* (and what this phone knows is on the card now, whoever put it on: its last read, and every write here since, `cdOnCardNow`. A piece
     * on the card is never offered as waiting, nor counted toward a short payment (`cdpCovers`, `cdLeftOf`), review of b30 M1 and L1) */
    var onNow = cdOnCardNow(k);
    return found.concat(handed, own).map(function (d) { return d ? cdLeftOf(d, onNow) : null; }).filter(function (d) {
      if (!d) return false;
      var ns = Array.isArray(d.nonces) ? d.nonces : [];
      if (ns.length && ns.every(function (n) { return seen[n] || onFile[n]; })) return false;
      ns.forEach(function (n) { seen[n] = true; });
      return satsOf(d && d.amount) > 0;
    });
  }
  /* what waits, as the screens say it: { amount, unit, also, drops, owner, checked, proved }. `checked`: every drop of it is proved;
   * `proved` ({ amount, unit, also }): the part that is, on any phone. On the owner's phone all of it (every piece rebuilt from the card's
   * secret); anywhere else what box 0 held (the owner's sends and the drop-offs it checked: each message under the owner's mark, `cdOwnOk`,
   * the mint's proof and UNSPENT, `cdCheckAll`, and every piece locked to the card's keys for its date where this phone knows them,
   * `cdHeldToCard`). A drop-off in the hand-off box only the PIN tap can say is the card's (the keeper's
   * coordinator, b30 mailbox-owned: a friend's phone showed no amount for owner sends) */
  function cdpWaiting(key) {
    var k = String(key || '').toLowerCase();
    var d = cdpDrops(k);
    var who = cdpOwner(k);
    // (a box-0 drop whose pieces this phone could not hold to the card's keys for its date is not proved, `cdHeldToCard`, L1)
    var proved = who === 'mine' ? d : d.filter(function (x) { return !(x && (x.handoff || x.unproved)); });
    return Object.assign(cdByUnit(d), { drops: d.length, owner: who, checked: proved.length === d.length && d.length > 0 || who === 'mine', proved: cdByUnit(proved) });
  }

  /* A look in a card's boxes now (`cdpLookBoth`), or what one in flight finds; never while a card's sheet is up, and never with no route.
   * Resolves `cdpWaiting`. `owned` true: the owner's look at a connect, at most once in CDP_OWNED_AGAIN_MS a card. `{ force: true }`: a
   * payment the card is short of, which looks first whatever the waits (the keeper, 2026-12-02). Otherwise as the phone looks after a tap:
   * a till by its waits, any other phone every time. */
  var CDP_OWNED_AGAIN_MS = 5 * 60 * 1000;
  var cdpOwnedAt = /** @type {Object<string, number>} */ ({});
  function cdpLook(key, owned) {
    var force = false;
    if (owned && typeof owned === 'object') { force = !!owned.force; owned = false; }
    var k = String(key || '').toLowerCase();
    if (!CD_HEX33.test(k)) return Promise.resolve(cdpWaiting(k));
    if (cdpLooking[k]) return cdpLooking[k];
    if (!routeOpen() || cardSheetUp()) return Promise.resolve(cdpWaiting(k));
    if (cdpMine(k)) { cdpSeed(k); cdpOnFile(k); }
    var look;
    if (owned) {
      if (Date.now() - (cdpOwnedAt[k] || 0) >= CDP_OWNED_AGAIN_MS) { cdpOwnedAt[k] = Date.now(); look = cdpLookBoth(k, {}); }
      else look = (cdpBoth[k] || cdHandLooking[k] || cdPickLooking[k]) ? cdpLookBoth(k, { waits: true }) : Promise.resolve(null);
    } else look = cdpLookBoth(k, { waits: !force && cdpTillOn });
    var run = look.then(null, function () { return null; }).then(function () { return cdpWaiting(k); });
    cdpLooking[k] = run;
    var done = function () { delete cdpLooking[k]; };
    run.then(done, done);
    return run;
  }

  /* At every connect, once its own work is done (`cdOnConnect`): the owner's phone looks in the boxes of each card it owns, one card at a
   * time, and tells the app what waits for each (`_onCardWaiting`, `owned`). One timer, which runs once. */
  var cdpOwnedRun = null;
  function cdpOwnedSoon() {
    setTimeout(function () { cardAfter(function () { cdpOwnedLook().then(null, function () {}); }); }, 0);
  }
  function cdpOwnedLook() {
    if (cdpOwnedRun) return cdpOwnedRun;
    if (!routeOpen()) return Promise.resolve([]);
    var keys = [];
    try { keys = cardsMine().filter(function (r) { return r && !r.handed && cdpMine(r.key); }).map(function (r) { return r.key; }); } catch (e) { keys = []; }
    var out = [];
    var run = keys.reduce(function (p, k) {
      return p.then(function () { return cdpLook(k, true); }).then(function (w) {
        if (!w || !(w.amount > 0)) return;
        out.push(Object.assign({ card: k }, w));
        if (typeof FoxyWallet._onCardWaiting === 'function') {
          try { FoxyWallet._onCardWaiting({ card: k, amount: w.amount, unit: w.unit, also: w.also || [], drops: w.drops, handoff: true, checked: true, owned: true }); } catch (e) {}
        }
      }, function () { return null; });
    }, Promise.resolve()).then(function () { return out; });
    cdpOwnedRun = run;
    var done = function () { cdpOwnedRun = null; };
    run.then(done, done);
    return run;
  }

  /* A payment refused for want of money on the card: which card, and whether it has an owner, on the refusal (`dropCard`), for the app to
   * look for money waiting for it with the card gone (`cdpLook`). Read from the tap's own read (`cardTakeSeen`); nothing asked of anybody. */
  // what a short payment's read saw on the card, by date (one payment spends the pieces of one date: `two-dates`), for `cdpCovers`
  var cdpShortSeen = /** @type {Object<string, {at: number, unit: string, byDate: Object<string, number>, nDate?: Object<string, number>}>} */ ({});
  function cdpNoteShort(link, e) {
    if (!(e && e.card === 'not-enough')) return;
    try {
      var got = cardTakeSeen && link && typeof link === 'object' ? cardTakeSeen.get(link) : null;
      var c = got && got.card;
      if (!(c && c.key)) return;
      // (the unit the payment was asked of the card in: a card of both units pays from one, red team L7)
      var unit = unitOf(e.cardUnit) || (c.record && c.record.unit) || 'sat';
      e.dropCard = { key: c.key, owner: !!(c.info && c.info.owner), unit: unit };
      var byDate = /** @type {Object<string, number>} */ ({}), nDate = /** @type {Object<string, number>} */ ({});
      (c.pieces || []).forEach(function (p) {
        if (!p || p.spent || p.gone || ((p.unit && unitOf(p.unit)) || (c.record && c.record.unit) || 'sat') !== unit) return;
        var d = String(Number(p.date) || 0);
        byDate[d] = (byDate[d] || 0) + (satsOf(p.amount) || 0);
        nDate[d] = (nDate[d] || 0) + 1;
      });
      cdpShortSeen[c.key] = { at: Date.now(), unit: unit, byDate: byDate, nDate: nDate };
    } catch (x) {}
  }
  /* Whether what waits for a card makes a payment of `need` (in `unit`) enough: the pieces of one date, the card's and what waits of that
   * date together (a payment spends one date's pieces, `two-dates`), as the short payment's read saw the card. { covers, waits }: `waits`
   * all that waits in that unit, which all goes on. */
  function cdpCovers(key, need, unit) {
    var k = String(key || '').toLowerCase();
    var u = unitOf(unit) || 'sat';
    var seen = cdpShortSeen[k];
    var drops = cdpDrops(k).filter(function (d) { return (unitOf(d.unit) || 'sat') === u; });
    var waits = drops.reduce(function (n, d) { return n + (satsOf(d.amount) || 0); }, 0);
    if (!seen || seen.unit !== u || Date.now() - seen.at > 10 * 60 * 1000 || !(waits > 0)) return { covers: false, waits: waits };
    var byDate = Object.assign({}, seen.byDate), nDate = Object.assign({}, seen.nDate || {});
    drops.forEach(function (d) {
      var D = Number(d.D);
      if (!(D >= 0) || d.D === undefined) {
        var info = null;
        try { info = FoxyWallet.tokenInfo(d.token); } catch (eT) { info = null; }
        var shape = info ? cdHandOffParts(info.proofs || []) : null;
        D = shape ? shape.D : -1;
      }
      if (D < 0) return;
      byDate[String(D)] = (byDate[String(D)] || 0) + (satsOf(d.amount) || 0);
      nDate[String(D)] = (nDate[String(D)] || 0) + (Array.isArray(d.nonces) ? d.nonces.length : 1);
    });
    /* (less the mint's fee on every piece of that date, the most a payment from it can be asked to pay as inputs: so the PIN is never
     * asked for a payment that is still short once it is on, red team M4) */
    var w = null;
    try { w = u === 'sat' ? wallet : null; } catch (eW) { w = null; }
    var feeOf = function (n) { try { return w && n > 0 ? feeForInputs(w, n) : 0; } catch (eF) { return 0; } };
    var covers = Object.keys(byDate).some(function (D) { return byDate[D] - feeOf(nDate[D] || 0) >= need; });
    return { covers: covers, waits: waits };
  }

  /* One tap with the PIN: what waits for the card goes on first (`cdPickup`, which writes this phone's own rows for it too), then the
   * payment as `cardPay` makes it. Nothing waiting after all: the payment alone. The card is the one named (`only`), never the one held. */
  function cdpPay(self, link, o) {
    var key = String(o.only || '');
    if (!key || !o.pin) return Promise.reject(cardError('no-card', 'No card was named for this. Nothing was put on a card.'));
    var picked = null;
    return cdPickup(link, { pin: o.pin, card: key }).then(function (r) { picked = r; }, function (e) {
      // (only "nothing waits" lets the payment go on; a card gone, another card or a wrong PIN ends the tap as a payment's would)
      if (!(e && e.card === 'nothing')) throw e;
    }).then(function () {
      return self.cardPay(link, o);
    }).then(function (r) { if (r && picked) r.dropped = picked; return r; });
  }

  /* The owner's ADD IT NOW: one tap with the PIN that puts on everything waiting for the card here (drops found, its own sends and rows).
   * Resolves the write's result with `went` (what went on, by unit, from what waited before and after) and `waitingLeft` (what still waits). */
  function cdpAdd(self, link, o) {
    var key = String((o && o.card) || '').toLowerCase();
    if (!key || !o.pin) return Promise.reject(cardError('no-card', 'No card was named for this. Nothing was put on a card.'));
    var before = cdpDrops(key);
    var hasDrops = ((CARD_DELIVERY && cdFound[key] && cdFound[key].drops) || []).length > 0 || cdHandOffDrops(key).length > 0;
    var run = hasDrops ? cdPickup(link, { pin: o.pin, card: key }) : self.cardWrite(link, { pin: o.pin, only: key });
    return run.then(function (r) {
      var after = cdpDrops(key);
      var sum = function (list) { var s = {}; list.forEach(function (d) { var u = unitOf(d.unit) || 'sat'; s[u] = (s[u] || 0) + (satsOf(d.amount) || 0); }); return s; };
      var b = sum(before), a = sum(after);
      var went = Object.keys(b).map(function (u) { return { unit: u, amount: Math.max(0, b[u] - (a[u] || 0)) }; }).filter(function (x) { return x.amount > 0; });
      var first = went[0] || { unit: (r && r.unit) || 'sat', amount: 0 };
      return Object.assign({}, r, { went: { amount: first.amount, unit: first.unit, also: went.slice(1) }, waitingLeft: cdByUnit(after), already: !!(r && r.already) });
    });
  }

  /* A drop-off the card under its PIN gave no keys for at its date, or other keys (`cardWriteOwed`'s `otherKeys`): never this card's money
   * as far as this tap can tell. Every piece of it is kept off for this session (`cdHandRefusedAdd`), so it is not offered again, not asked
   * of the mint, and not counted toward a payment (`cdpCovers`); a look after a restart finds it again and the next PIN tap refuses it
   * again, with nothing written. Only another phone's drop-off, never this phone's own rows. */
  function cdpRefuse(card, row) {
    var isHand = !!(row && (row.handoff || (row._drop && row._drop.handoff)));
    if (!card || !card.key || !isHand) return;
    var info = null;
    try { info = FoxyWallet.tokenInfo(row.token); } catch (e) { info = null; }
    ((info && info.proofs) || []).forEach(function (p) { if (p && p.secret) cdHandRefusedAdd(String(p.secret)); });
    var dropId = String(row.drop || (row._drop && row._drop.id) || '');
    var f = cdHandFound[card.key];
    if (f && dropId) f.drops = f.drops.filter(function (d) { return d.id !== dropId; });
    console.warn('[foxy] card: a drop-off for it was refused at its PIN tap (the card gave no keys of its own for it); not offered again');
  }
