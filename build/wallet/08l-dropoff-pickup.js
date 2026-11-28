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
   *   2. at another phone, an owned card's money is put on only where a payment is short and it covers it (`cdpPay`, the app's `fcDpShort`);
   *   3. a card with no owner: the same where it is needed, and otherwise offered right after the payment (the app's `fcDpOffer`);
   *   4. no look, and so no pickup, with no route (`routeOpen`). */

  // a look in flight for a card, so that the app's look and the one after the sheet are one (`cdpLook`)
  var cdpLooking = /** @type {Object<string, Promise<any>|undefined>} */ ({});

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
    return found.concat(handed, own).filter(function (d) {
      var ns = Array.isArray(d && d.nonces) ? d.nonces : [];
      if (ns.length && ns.every(function (n) { return seen[n] || onFile[n]; })) return false;
      ns.forEach(function (n) { seen[n] = true; });
      return satsOf(d && d.amount) > 0;
    });
  }
  // what waits, as the screens say it: { amount, unit, also, drops, owner, checked }
  function cdpWaiting(key) {
    var k = String(key || '').toLowerCase();
    var d = cdpDrops(k);
    var who = cdpOwner(k);
    // (`checked`: the owner's phone rebuilt every piece from the card's secret; anywhere else only the PIN tap can say they are the card's)
    return Object.assign(cdByUnit(d), { drops: d.length, owner: who, checked: who === 'mine' });
  }

  /* A look in a card's boxes now (the hand-off box, and its delivery box where a read here gave its inbox names), or what one made in the
   * last half hour found; one at a time a card, joined with the look that follows a read (`cdHandLookSoon`, `cdLookSoon`). Never while a
   * card's sheet is up, and never with no route. Resolves `cdpWaiting`. */
  /* (`owned`: the owner's look at a connect, which is not held back by the half hour after a read of the card here, a look made before the
   * money was dropped off; it has its own, shorter, CDP_OWNED_AGAIN_MS a card) */
  var CDP_OWNED_AGAIN_MS = 5 * 60 * 1000;
  var cdpOwnedAt = /** @type {Object<string, number>} */ ({});
  function cdpLook(key, owned) {
    // (`owned` true, or { force: true }: a short payment of a card with no owner looks as the owner's connect does, red team L4)
    if (owned && typeof owned === 'object') owned = !!owned.force;
    var k = String(key || '').toLowerCase();
    if (!CD_HEX33.test(k)) return Promise.resolve(cdpWaiting(k));
    if (cdpLooking[k]) return cdpLooking[k];
    if (!routeOpen() || cardSheetUp()) return Promise.resolve(cdpWaiting(k));
    if (cdpMine(k)) { cdpSeed(k); cdpOnFile(k); }
    var jobs = [];
    var ownNow = !!owned && Date.now() - (cdpOwnedAt[k] || 0) >= CDP_OWNED_AGAIN_MS;
    if (ownNow) cdpOwnedAt[k] = Date.now();
    if (CARD_HANDOFF && cdHandSeen[k] && !cdHandLooking[k] && (ownNow || Date.now() - (cdHandLookedAt[k] || 0) >= CD_HANDOFF_LOOK_MS)) jobs.push(function () { return cdHandOffLook(k); });
    else if (CARD_HANDOFF && cdHandLooking[k]) jobs.push(function () { return cdHandLooking[k]; });
    if (CARD_DELIVERY && cdInboxSeen[k] && Date.now() - (cdLookedAt[k] || 0) >= CD_LOOK_AGAIN_MS && Date.now() >= (cdLookUntil[k] || 0)) jobs.push(function () { return cdPickupLook(k); });
    else if (CARD_DELIVERY && cdPickLooking[k]) jobs.push(function () { return cdPickLooking[k]; });
    var run = jobs.reduce(function (p, job) { return p.then(job).then(null, function () { return null; }); }, Promise.resolve(null))
      .then(function () { return cdpWaiting(k); });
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
