  /* ---- the tail of a card's change at a till with no route (the keeper, 2026-11-27) ----------------------------------------------
   *
   * "Build out the more than 8 drop off you researched. The tail end of change should never be that much value." A till with no route
   * used to refuse a card's payment whose change needed more pieces than the card makes itself (eight with none open, four else,
   * `cardOfflineMost`). Now, where no set leaves change the card makes all of (`cardOfflinePick`, unchanged, first), a set may leave a
   * small TAIL:
   *
   *   - the card's share of the change is its LARGEST pieces, as many as its free openings take (`cardOwnChangeCut`), so the tail is as
   *     small as it can be; and the phone's own outputs and the card's still fit one record (16 on 3.x) with the phone's cut as the price
   *     in powers of two and the tail in powers of two after it (`cardTailCut`), so the tail is an exact set of what the swap gives;
   *   - the tail is in the signed swap as this phone's own outputs (the card's signature covers every output, SIG_ALL), and is written
   *     down at once as owed to that card (CARD_TAILS, `cardTailOwe`), never as this phone's: the kept payment counts the price alone,
   *     its entry says the tail as change owed ("not handed"), and the convert into the other unit leaves it out;
   *   - when the swap settles, the tail's pieces are taken out of the pile at once (`cardTailSettled`, before anything else can spend
   *     them) and kept on the tail's row, in no balance and no pile;
   *   - with a route, they are swapped into pieces locked to the card exactly as a payment's change is (`cardTailMake`: to the card's
   *     key for the paid pieces' date, with its refund key, SIG_ALL), filed as an owed row (CARD_OWED), which the card picks up at its next
   *     PIN tap here and which is dropped off for its next tap on any Foxy phone (`cdHandOffSoon`), as remote money to a card is.
   *
   * Caps, so the tail stays small: CARD_TAIL_ONE_* a payment, CARD_TAIL_ALL_* owed by this phone to one card in all (rows not yet on
   * the card). Over either the payment is refused, with no change made here, saying which (`cardTailRefusal`).
   *
   * KNOWN AND ACCEPTED: a hostile till can keep the tail (it holds the pieces, and nothing makes it re-lock them). That is why the caps
   * are small; the card's own change, in the card's openings, is beyond a till's reach as before.
   *
   * Not here (the next build): the owner's phone taking back a tail never re-locked after its date, and a till keeping a tail for a card
   * it does not know, locked, for a later tap back.
   *
   * A row of CARD_TAILS: { id (the kept payment's), entry ('req-' + id), card, mint, unit, n (the tail, in the unit), lock: { key, date,
   * refundKey, all }, state, token, at, why, owedId, made }. States:
   *   owed    the payment is kept and not settled: nothing to hold yet;
   *   held    settled, the tail's pieces on this row (`token`), out of the pile;
   *   pile    settled, and the tail's pieces could not be told apart in the pile: they stay there, and the entry counts them until the
   *           re-lock takes them out (a fallback that the exact cut makes all but impossible);
   *   making  the re-lock is out at the mint;
   *   made    locked to the card, filed as owed (`owedId`): counted toward the cap until the card has it;
   *   void    the payment did not settle (refused, spent, retired, taken back): no tail is owed;
   *   done    the card has it, or its owed row ended; kept a while, then let go. */
  var CARD_TAIL_ONE_SATS = 256;
  var CARD_TAIL_ONE_CENTS = 25;
  var CARD_TAIL_ALL_SATS = 1000;
  var CARD_TAIL_ALL_CENTS = 100;
  var CARD_TAILS = 'foxy.flashcard.tails';
  // the switch for all of it, as CARD_OFFLINE_CHANGE is for the card's own change with no route: off, such a payment is refused as before
  var CARD_OFFLINE_TAIL = true;
  function cardOfflineTailOn(on) {
    if (on !== undefined) CARD_OFFLINE_TAIL = !!on;
    return CARD_OFFLINE_TAIL;
  }
  var CARD_TAIL_DONE_KEEP_MS = 30 * 24 * 3600 * 1000;
  // (a test's switch: off, a settled tail is held and not re-locked until `cardTailRun` is called; the app is killed between the two)
  var cardTailAuto = true;
  function cardTailAutoOn(on) {
    if (on !== undefined) cardTailAuto = !!on;
    return cardTailAuto;
  }

  // the caps in a unit: sats, or cents for a dollar card (a suite may lay smaller ones over them, `cardTailCapsLaid`, to reach a cap in few payments)
  var cardTailCapsLaid = /** @type {Object<string, {one: number, all: number}>} */ ({});
  function cardTailCaps(unit) {
    var u = unitOf(unit) || 'sat';
    if (cardTailCapsLaid[u]) return cardTailCapsLaid[u];
    return u === 'sat' ? { one: CARD_TAIL_ONE_SATS, all: CARD_TAIL_ALL_SATS } : { one: CARD_TAIL_ONE_CENTS, all: CARD_TAIL_ALL_CENTS };
  }
  function cardTailCapsLay(unit, caps) {
    var u = unitOf(unit) || 'sat';
    if (caps && Number(caps.one) > 0 && Number(caps.all) > 0) cardTailCapsLaid[u] = { one: Math.round(Number(caps.one)), all: Math.round(Number(caps.all)) };
    else delete cardTailCapsLaid[u];
    return cardTailCaps(u);
  }
  function cardTailRows() { return cardStore(CARD_TAILS); }
  function cardTailSave(list) { mustSave(CARD_TAILS, list); }
  function cardTailRow(id) { return cardTailRows().filter(function (r) { return r && r.id === id; })[0] || null; }
  function cardTailAmend(id, fields) {
    cardTailSave(cardTailRows().map(function (r) {
      if (!(r && r.id === id)) return r;
      var y = Object.assign({}, r, fields);
      Object.keys(fields).forEach(function (k) { if (fields[k] === undefined) delete y[k]; });
      return y;
    }));
  }
  // what a kept payment's tail is, in its unit, while it is still this phone's to hand on (0 where there is none)
  function cardTailOf(id) {
    var r = cardTailRow(String(id || ''));
    return r && r.state === 'owed' ? Math.max(0, Math.round(Number(r.n) || 0)) : 0;
  }
  /* What this phone owes `cardKey` in tails, in `unit`: every row not ended, and a made one while its owed row is still here. */
  function cardTailOwedNow(cardKey, unit) {
    var u = unitOf(unit) || 'sat';
    var owed = {};
    cardStore(CARD_OWED).forEach(function (o) { if (o && o.id) owed[o.id] = true; });
    return cardTailRows().reduce(function (n, r) {
      if (!r || r.card !== cardKey || (unitOf(r.unit) || 'sat') !== u) return n;
      if (/^(owed|held|pile|making)$/.test(String(r.state))) return n + (Math.round(Number(r.n) || 0));
      if (r.state === 'made' && r.owedId && owed[r.owedId]) return n + (Math.round(Number(r.n) || 0));
      return n;
    }, 0);
  }
  /* The most a payment's tail may be on `card`, in its unit: the cap for one payment, and what is left of the cap for the card. Set on
   * the card for the pick (`card.offlineTailMost`), with what it owes already (`card.offlineTailOwed`). */
  function cardTailPrime(card, unit) {
    if (!card || !card.key || !CARD_OFFLINE_TAIL) return 0;
    var caps = cardTailCaps(unit);
    var owedNow = cardTailOwedNow(card.key, unit);
    card.offlineTailOwed = owedNow;
    card.offlineTailUnit = unitOf(unit) || 'sat';
    card.offlineTailMost = Math.max(0, Math.min(caps.one, caps.all - owedNow));
    card.offlineTailWhy = '';
    return card.offlineTailMost;
  }

  /* The card's share of `back`, the change of `group` (its largest pieces, as many as its openings free take: `cardOwnChangeCut`), with
   * the card's smallest given back to the tail until this phone's outputs, cut as the price and then the tail in powers of two, and the
   * card's come to one record at the most (16 on 3.x) and what the mint takes in one request. */
  function cardTailCut(w, card, group, back) {
    var cut = cardOwnChangeCut(w, card, group, back);
    var fee = swapFeeFor(w, group);
    if (!isFinite(fee) || fee < 0) fee = 0;
    var want = sumProofs(group) - fee - back, top = cardMaxPiece(w);
    var most = Math.min(cardIs30(card) ? CARD_RECORD_OUT_MOST : Infinity, mintArrayCap(w));
    var out = cut.slice();
    var made = function () { return out.reduce(function (n, a) { return n + a; }, 0); };
    while (out.length && out.length + cardBinary(want, top).length + cardBinary(back - made(), top).length > most) out.pop();
    return out;
  }
  // whether a tail's cut fits: this phone's outputs (the price, then the tail) and the card's, in one record and one request
  function cardTailFits(w, card, want, tail, cut) {
    var top = cardMaxPiece(w);
    var most = Math.min(cardIs30(card) ? CARD_RECORD_OUT_MOST : Infinity, mintArrayCap(w));
    return cut.length + cardBinary(want, top).length + cardBinary(tail, top).length <= most;
  }
  // the split a payment's change is made by: the tail's where this payment may leave one, else the card's own as ever
  function cardOfflineSplit(w, card, group, back) {
    return (card && card.offlineChange && Number(card.offlineTailMost) > 0) ? cardTailCut(w, card, group, back) : cardOwnChangeCut(w, card, group, back);
  }
  // the tail a set leaves, as the swap will be set out (`cardSwapPlan` with `cardOfflineSplit`)
  function cardTailFor(w, card, set, want) {
    var c = cardOverOf(w, set, want);
    if (!(c > 0)) return 0;
    return c - cardTailCut(w, card, set, c).reduce(function (n, a) { return n + a; }, 0);
  }

  /* With no route, no set leaving change the card makes all of itself (`cardOfflinePick`): the set whose tail is the least, within
   * `card.offlineTailMost`, then the least change, then the fewer pieces; null where none. `card.offlineTailWhy` says why none:
   * 'owed' (a tail within one payment's cap, over what is left of the card's) or 'big' (every tail over one payment's cap). */
  /* The keeper's rule for every payment with no route (2026-11-27): the least change value in all, the card's own change and any tail
   * together, so the least of the holder's money is locked up until this phone is online; then the least tail (none wins a tie); then the
   * fewest pieces paid. `a` and `b` are { change, tail, pieces }: below 0 where `a` is the better. */
  function cardOfflineOrder(a, b) {
    return (a.change - b.change) || (a.tail - b.tail) || (a.pieces - b.pieces);
  }
  // the best of the offline candidates, each { set, change, tail, pieces } with its real tail (`cardPickShaped`), by `cardOfflineOrder`; null where none
  function cardOfflineBest(list) {
    return (list || []).reduce(function (best, x) { return (x && (!best || cardOfflineOrder(x, best) < 0)) ? x : best; }, /** @type {any} */ (null));
  }
  /* A set of more pieces than CARD_ALL_EASY, offered with no route now that the least change wins across the tiers, only where the card can
   * sign it in one tap: on 3.x, a payment that makes the card's change names 32 pieces at the most (CARD_RECORD_IN_MOST, D224: it is
   * refused 6AA0 at SIGN, and with no route nothing can be begun again); and the pay tap's card time, estimated as its own work
   * (CARD_PAY_OWN_MS), each piece read whole and signed for (CARD_OFFLINE_IN_MS) and each change output the card makes (CARD_OFFLINE_OUT_MS,
   * the top of the 0.2 to 0.4 s measured), within the five seconds (CARD_TAP_MS). The outputs' limits (16, the mint's array cap) are the
   * picks' own (`cardOfflineOutsFit`, `cardTailFits`). A set of CARD_ALL_EASY or fewer is held to what it always was. */
  var CARD_OFFLINE_IN_MS = 30;
  var CARD_OFFLINE_OUT_MS = 400;
  function cardOfflineTapMs(pieces, outs) {
    return CARD_PAY_OWN_MS + Math.max(0, Number(pieces) || 0) * CARD_OFFLINE_IN_MS + Math.max(0, Number(outs) || 0) * CARD_OFFLINE_OUT_MS;
  }
  function cardOfflineSetOk(card, set, outs) {
    var n = (set || []).length;
    if (n <= CARD_ALL_EASY) return true;
    if (cardIs30(card) && outs > 0 && n > CARD_RECORD_IN_MOST) return false;
    return cardOfflineTapMs(n, outs) <= CARD_TAP_MS;
  }
  /* `below`: only sets whose change is less than this are looked for (a set the card makes all the change of already leaves that much,
   * `cardOfflinePick`). */
  function cardTailPick(w, groups, want, upper, many, card, below) {
    var under = (below === undefined || below === null) ? Infinity : Number(below);
    var tailMost = Math.max(0, Math.round(Number(card && card.offlineTailMost) || 0));
    var caps = cardTailCaps(card && card.offlineTailUnit);
    var best = /** @type {any} */ (null), least = Infinity;
    groups.forEach(function (g) {
      var budget = { left: CARD_PICK_STEPS };
      var base = cardLeastChange(w, g, want, upper, many, budget);
      if (!base || !(base.change < under)) return;
      var look = function (s, c) {
        var cut = cardTailCut(w, card, s, c);
        var tail = c - cut.reduce(function (n, a) { return n + a; }, 0);
        if (!(tail > 0)) return;
        if (!cardTailFits(w, card, want, tail, cut) || !cardOfflineSetOk(card, s, cut.length)) return;
        // (a tail too small to make back at this mint is never taken: it would stay here as this phone's)
        if (!(changeFor(w, tail) > 0)) return;
        if (tail < least) least = tail;
        if (tail > tailMost) return;
        var it = { set: s, change: c, tail: tail, pieces: s.length };
        if (!best || cardOfflineOrder(it, best) < 0) best = it;
      };
      look(base.set, base.change);
      for (var c = base.change + 1, n = 0; n < CARD_OFFLINE_TRIES; c++, n++) {
        if (upper !== null && upper !== undefined && want + c > upper) break;
        // (the least change wins: once one is found, a larger change never is; nor one as large as `below`)
        if ((best && c > best.change) || c >= under) break;
        var s = /** @type {any} */ (cardExactPick(w, g, want + c, upper, budget));
        if (s && s.length && s.length <= many && cardOverOf(w, s, want) === c) look(s, c);
        if (budget.left <= 0) break;
      }
    });
    if (card) card.offlineTailWhy = best ? '' : (least <= caps.one ? 'owed' : (least < Infinity ? 'big' : ''));
    return best ? best.set : null;
  }

  /* The refusal of a payment with no route whose tail is over a cap, in plain words; '' where it is not that. */
  function cardTailRefusal(card, want, unit) {
    var why = card ? String(card.offlineTailWhy || '') : '';
    var caps = cardTailCaps(unit);
    if (why === 'big') {
      return 'This phone is offline, and paying ' + cardSaid(want, unit) + ' from this card would leave more than ' + cardSaid(caps.one, unit)
        + ' of change for this phone to send back later. Pay another amount, or pay when this phone is online.';
    }
    if (why === 'owed') {
      return 'This phone is offline and already owes this card ' + cardSaid(Number(card.offlineTailOwed) || 0, unit) + ' of change, and it can owe one card '
        + cardSaid(caps.all, unit) + ' at the most. Pay another amount, or pay when this phone is online.';
    }
    return '';
  }

  /* A kept payment's tail, written down as owed to its card (`cardKeepSigned`, right after the kept record): with the keys the change
   * will be locked to, read from the pieces it paid with now, so the re-lock needs nothing else. Throws where the write does not land. */
  function cardTailOwe(rec, signed, card) {
    var n = Math.max(0, Math.round(Number(rec && rec.tail) || 0));
    if (!(n > 0)) return;
    var pairs = {}, lock = { key: '', date: 0, refundKey: '', all: false };
    (signed || []).forEach(function (pr) {
      var parts = cardSecretParts(pr && pr.secret);
      if (!parts) return;
      pairs[parts.key + '|' + (parts.date || 0) + '|' + (parts.refundKey || '')] = true;
      lock = { key: String(parts.key || ''), date: Number(parts.date) || 0, refundKey: String(parts.refundKey || ''), all: !!parts.all || lock.all };
    });
    if (Object.keys(pairs).length !== 1) lock = { key: '', date: 0, refundKey: '', all: false };
    // (written as the pieces it paid with were: a one-signature card's carry its flag, as `cardOweBack` has it)
    if (cardIsAll(card)) lock.all = true;
    var row = Object.assign({ id: rec.id, entry: 'req-' + rec.id, card: rec.card, mint: rec.mint, n: n, lock: lock, state: 'owed', at: Date.now() },
                            cardFig(rec.unit, n));
    cardTailSave(cardTailRows().filter(function (r) { return !(r && r.id === rec.id); }).concat([row]));
    console.log('[foxy] card: ' + cardSaid(n, rec.unit) + ' of this payment’s change is owed back to the card, made here once this phone is online');
  }

  // a tail's row struck (its kept record did not land: nothing of the payment is counted, and nothing is owed)
  function cardTailDrop(id) {
    try { cardTailSave(cardTailRows().filter(function (r) { return !(r && r.id === id); })); } catch (e) {}
  }
  /* The pieces of the tails held for their cards out of the pile, and those out for their re-lock: this phone's own outputs, which a scan
   * of the seed finds unspent, so they are held (02-dleq-lock-holds-imports.js `everyHeldProof`) and spoken for (04-lost-answers.js
   * `spokenForSecrets`), and never filed as balance (red team of a446ec4a, F1). */
  function cardTailHeldProofs() {
    var out = /** @type {Array<any>} */ ([]);
    cardTailRows().forEach(function (r) {
      if (!r || !/^(held|making)$/.test(String(r.state)) || typeof r.token !== 'string') return;
      try { out = out.concat((FoxyWallet.tokenInfo(r.token) || {}).proofs || []); } catch (e) {}
    });
    return out;
  }
  /* (Build 29) What of the tails out for their re-lock (`making`) is in the pile or held for the re-lock's swap at `mint`, in `unit`: the
   * pieces a held tail is put back into the pile with, only for the send (`cardTailMake`). The card's and never this phone's, while
   * its entry says the price alone: the books set them aside, as they do a held tail's (16-history-lists.js `histAudit`). The audit
   * read off by the tail for the swap's time (2 sats for about 0.3 s on a phone, 2026-11-28). */
  function cardTailAside(mint, unit) {
    var u = unitOf(unit) || 'sat';
    var here = canonicalMint(String(mint || (wallet ? mintOf(wallet) : '')));
    var making = cardTailRows().filter(function (r) {
      return r && r.state === 'making' && typeof r.token === 'string' && canonicalMint(String(r.mint || '')) === here && (unitOf(r.unit) || 'sat') === u;
    });
    if (!making.length) return 0;
    var at = /** @type {Object<string, boolean>} */ ({});
    proofs(here, u).forEach(function (p) { if (p && p.secret) at[p.secret] = true; });
    var held = load(K.held, {}) || {};
    Object.keys(held).forEach(function (id) {
      var h = held[id];
      if (!h || canonicalMint(String(h.mint || '')) !== here || (unitOf(h.unit) || 'sat') !== u) return;
      (h.proofs || []).forEach(function (p) { if (p && p.secret) at[p.secret] = true; });
    });
    var sum = 0;
    making.forEach(function (r) {
      var list = /** @type {Array<any>} */ ([]);
      try { list = (FoxyWallet.tokenInfo(r.token) || {}).proofs || []; } catch (e) { list = []; }
      list.forEach(function (p) { if (p && p.secret && at[p.secret]) sum += Math.round(satsOf(p.amount)); });
    });
    return sum;
  }
  // the mints other than `here` with a tail settled and not locked to its card yet: made there on a visit (`cardAwayMints`)
  function cardTailAwayMints(here) {
    var at = {};
    cardTailRows().forEach(function (r) {
      var m = canonicalMint(String((r && r.mint) || ''));
      if (r && /^(held|pile|making)$/.test(String(r.state)) && m && m !== here) at[m] = true;
    });
    return Object.keys(at);
  }

  /* The pieces of `pile` that come to `n` exactly: the powers of two of `n` where the pile has them (the swap gave them so), else any
   * set of the smaller pieces that does. Null where none. */
  function cardTailFind(pile, n) {
    var left = (pile || []).filter(function (p) { return p && p.secret && !lockedTo(p) && satsOf(p.amount) > 0 && satsOf(p.amount) <= n; });
    var bits = [], d = 1;
    while (d * 2 <= n) d *= 2;
    for (var r = n; d >= 1; d /= 2) { if (r >= d) { bits.push(d); r -= d; } }
    var used = {}, got = [];
    var all = bits.every(function (a) {
      for (var i = 0; i < left.length; i++) {
        if (!used[i] && satsOf(left[i].amount) === a) { used[i] = true; got.push(left[i]); return true; }
      }
      return false;
    });
    if (all) return got;
    // any set that comes to it: by sums reachable, the smallest pieces first, 64 of them at the most
    var small = left.slice().sort(function (a, b) { return satsOf(a.amount) - satsOf(b.amount); }).slice(0, 64);
    var from = /** @type {Object<number, Array<number>>} */ ({ 0: [] });
    for (var k = 0; k < small.length; k++) {
      var a = satsOf(small[k].amount);
      Object.keys(from).map(Number).sort(function (x, y) { return y - x; }).forEach(function (s) {
        var t = s + a;
        if (t <= n && !from[t]) from[t] = from[s].concat([k]);
      });
      if (from[n]) return from[n].map(function (j) { return small[j]; });
    }
    return null;
  }

  /* The swap of a kept payment has settled (`cardKeptSettled`, every road there): its tail's pieces out of the pile at once, onto its
   * row, before anything else can spend them; the entry said the price alone, and says so still. Where they cannot be told apart in the
   * pile, they stay there and the entry counts them until the re-lock (`pile`). Then the re-lock, soon. */
  /* The same under the proof lock, which every caller not already holding it goes through (backlog 573): outside it, a swap that had
   * picked its pieces and not yet listed them on its record (a reseed, `_cardReseed`) lost one to the tail, spent it at the mint, and the
   * re-lock put the spent piece back in the pile, the balance over by it. Queued, never waited on by a holder of the lock, so it cannot
   * wait on itself. Resolves when it has run. */
  function cardTailSettledLocked(id) {
    return withProofs('cardTailSettled', function () { cardTailSettled(id); }).then(null, function (e) {
      console.warn('[foxy] card: a settled payment’s tail was not set aside yet:', (e && e.message) || e);
    });
  }
  function cardTailSettled(id) {
    var t = cardTailRow(String(id || ''));
    if (!t || t.state !== 'owed') return;
    var u = unitOf(t.unit) || 'sat', n = Math.round(Number(t.n) || 0);
    try {
      var pile = proofs(t.mint, u);
      /* (not a piece a swap out now has taken: under the proof lock now (`cardTailSettledLocked`), but a swap's record outlives its
       * turn of the lock, and the piece is spent once the mint answers; review of b30/card-money-fix3, the ledger race) */
      var out = /** @type {Object<string, boolean>} */ ({});
      try { loadSwaps().forEach(function (r) { ((r && r.inputs) || []).forEach(function (p) { if (p && p.secret) out[p.secret] = true; }); }); } catch (eS) {}
      var pick = cardTailFind(pile.filter(function (p) { return !(p && out[p.secret]); }), n);
      if (!pick) {
        // (an entry a recovery wrote at the gross already counts it: else it is counted now, so the books add up while it waits)
        cardTailEntryFix(t, true);
        cardTailAmend(t.id, { state: 'pile', hitch: 'not-apart', at2: Date.now() });
        console.warn('[foxy] card: a settled payment’s tail could not be told apart in the pile; it is counted on its entry until it is made');
      } else {
        // (the row first: killed between the two, the pieces are in both, and `cardTailRun` takes them out of the pile again)
        cardTailAmend(t.id, { state: 'held', token: encodeToken(t.mint, pick, u), at2: Date.now() });
        var gone = {};
        pick.forEach(function (p) { gone[p.secret] = true; });
        setProofs(pile.filter(function (p) { return !(p && gone[p.secret]); }), t.mint, null, u);
        cardTailEntryFix(t, false);
      }
    } catch (e) {
      console.warn('[foxy] card: a settled payment’s tail was not set aside yet:', (e && e.message) || e);
      return;
    }
    if (cardTailAuto) setTimeout(function () { cardTailRun().then(null, function () {}); }, 0);
  }
  /* The entry of a payment whose tail settled: its figure the price, as it was kept (a recovery that wrote the gross is put right), or, with
   * `inPile`, the price and the tail, while the tail is counted there. */
  function cardTailEntryFix(t, inPile) {
    try {
      var e = (load(K.log, []) || []).filter(function (x) { return x && x.hash === t.entry; })[0];
      if (!e) return;
      var rec = cardKeptRow(t.id);
      var price = rec ? cardKeptAmt(rec) : 0, n = Math.round(Number(t.n) || 0);
      var now = Math.round(cardEntryFig(e, 'sats'));
      var should = inPile ? price + n : price;
      if (price > 0 && now !== should && (now === price || now === price + n)) cardAmend(t.entry, { sats: should }, t.unit);
      // (and still a card's payment by its memo, which the swap's own entry wrote over: its change line says it waits for the card)
      if (!/^card/.test(String(e.memo || ''))) amendTx(t.entry, { memo: 'card, offline' });
    } catch (x) {}
  }

  /* The payment did not settle (`cardKeptEnd`): no tail is owed. */
  function cardTailVoid(id, why) {
    var t = cardTailRow(String(id || ''));
    if (!t || !/^(owed)$/.test(String(t.state))) return;
    try {
      cardTailAmend(t.id, { state: 'void', hitch: String(why || '').slice(0, 80), endedAt: Date.now() });
      cardAmend(t.entry, { changeSats: 0, grossSats: 0, changeState: '' }, t.unit);
    } catch (e) { console.warn('[foxy] card: a tail of a payment that did not settle was not let go:', (e && e.message) || e); }
  }

  /* Tails to move on, one at a time, with a route at the tail's mint: a payment settled whose tail is not set aside yet; a held tail
   * (its pieces taken out of the pile again where a page was killed with them in both); a re-lock that was out when the page went
   * (`making`: the owed row, the change's token the recovery put on the entry, or the pieces back in the pile, tell which); a made one
   * whose owed row has ended. Resolves the rows as they are now. */
  var cardTailBusy = /** @type {Promise<any>|null} */ (null);
  function cardTailRun() {
    if (cardTailBusy) return cardTailBusy;
    if (!cardTailRows().length) return Promise.resolve([]);
    var run = cardTailRows().reduce(function (chain, t0) {
      return chain.then(function () {
        var t = cardTailRow(t0 && t0.id);
        if (!t) return null;
        try { return cardTailStep(t); } catch (e) { console.warn('[foxy] card: a tail could not be moved on:', (e && e.message) || e); return null; }
      }).then(null, function (e) { console.warn('[foxy] card: a tail could not be moved on:', (e && e.message) || e); return null; });
    }, Promise.resolve()).then(function () {
      // ended rows kept a while for MY CARDS and the cap's count, then let go
      var old = Date.now() - CARD_TAIL_DONE_KEEP_MS;
      var all = cardTailRows();
      var keep = all.filter(function (r) { return !(r && /^(done|void)$/.test(String(r.state)) && (Number(r.endedAt) || 0) < old); });
      if (keep.length !== all.length) { try { cardTailSave(keep); } catch (x) {} }
      return cardTailRows();
    });
    cardTailBusy = run;
    var done = function () { cardTailBusy = null; };
    run.then(done, done);
    return run;
  }
  function cardTailStep(t) {
    var u = unitOf(t.unit) || 'sat';
    if (t.state === 'owed') {
      var rec = cardKeptRow(t.id);
      if (rec && rec.state === 'settled') return cardTailSettledLocked(t.id).then(function () { return null; });
      if (rec && cardKeptOver(rec)) { cardTailVoid(t.id, rec.state); return null; }
      /* (no record: the page went between the tail's row and the record. While the payment's TAKEN row is there, it is that row's to settle,
       * which makes the whole change for the card as any card payment's (`cardSettle`, `cardOweBack`); once it is not, nothing is owed here) */
      if (!rec && !cardStore(CARD_TAKEN).some(function (x) { return x && x.id === t.id; })) cardTailVoid(t.id, 'no record');
      return null;
    }
    if (t.state === 'made') {
      var still = cardStore(CARD_OWED).some(function (o) { return o && o.id === t.owedId; });
      if (!still) {
        cardTailAmend(t.id, { state: 'done', endedAt: Date.now() });
        console.log('[foxy] card: a tail owed to a card is on it, or its row has ended');
      }
      return null;
    }
    if (!/^(held|pile|making)$/.test(String(t.state))) return null;
    if (!routeOpen() || !wallet || canonicalMint(mintOf(wallet)) !== canonicalMint(t.mint)) return null;
    var heldList = /** @type {Array<any>} */ ([]);
    try { heldList = t.token ? ((FoxyWallet.tokenInfo(t.token) || {}).proofs || []) : []; } catch (e) { heldList = []; }
    var heldSecrets = {};
    heldList.forEach(function (p) { if (p && p.secret) heldSecrets[p.secret] = true; });
    var pileNow = proofs(t.mint, u);
    var inPile = pileNow.filter(function (p) { return p && heldSecrets[p.secret]; });
    if (t.state === 'held' && inPile.length) {
      setProofs(pileNow.filter(function (p) { return !(p && heldSecrets[p.secret]); }), t.mint, null, u);
      console.warn('[foxy] card: a held tail’s pieces were in the pile too (a page closed between the two); taken out again');
    }
    if (t.state === 'making') {
      var owedRow = cardStore(CARD_OWED).filter(function (o) { return o && o.offTail && o.forHash === t.entry; })[0];
      if (owedRow) { cardTailEntryFix(t, false); cardTailAmend(t.id, { state: 'made', owedId: owedRow.id, token: undefined, made: cardRowAmt(owedRow) }); return null; }
      var tags = {};
      try { tags = FoxyWallet.tagsFor(t.entry) || {}; } catch (x) { tags = {}; }
      var found = String(tags.changeToken || '');
      if (found) return Promise.resolve(cardTailFiled(t, found, null, true));
      if (loadSwaps().some(function (r) { return r && r.pay && r.pay.forHash === t.entry; })) return null;
      /* never sent (or sent and refused): the pieces are back as they were, held or in the pile as before the re-lock began. All of a held
       * tail's pieces in the pile, or none of them (the page closed before they were put there): held again. Some only: they went, with
       * nothing to show for it. */
      var back = !heldList.length ? 'pile' : (inPile.length === heldList.length || inPile.length === 0) ? 'held' : '';
      if (back === 'held') {
        setProofs(proofs(t.mint, u).filter(function (p) { return !(p && heldSecrets[p.secret]); }), t.mint, null, u);
        cardTailAmend(t.id, { state: 'held' });
      } else if (back === 'pile') {
        cardTailAmend(t.id, { state: 'pile' });
        cardTailEntryFix(t, true);
      } else {
        // (the pieces went, with nothing to show for it: said, and the row kept for the books of the card it was owed to)
        cardTailAmend(t.id, { state: 'lost', hitch: 'relock-lost', endedAt: Date.now() });
        console.warn('[foxy] card: a tail’s re-lock left no trace; it is marked lost');
        return null;
      }
      t = cardTailRow(t.id);
      if (!t) return null;
    }
    return cardTailMake(t);
  }

  /* The re-lock: the tail swapped into pieces locked to the card (its key for the paid pieces' date and that date's refund key, SIG_ALL,
   * as a payment's change is, `cardOweBack`), filed as owed to it, and dropped off. A held tail goes into the pile only for the send,
   * and is taken out again if the send does not go. */
  function cardTailMake(t) {
    var u = unitOf(t.unit) || 'sat', n = Math.round(Number(t.n) || 0);
    var lock = t.lock || {};
    if (!/^0[23][0-9a-f]{64}$/.test(String(lock.key || '')) || String(lock.key).toLowerCase() === String(t.card || '').toLowerCase()) {
      if (t.hitch !== 'no-keys') { try { cardTailAmend(t.id, { hitch: 'no-keys' }); } catch (x) {} }
      console.warn('[foxy] card: a tail’s pieces do not name one date’s keys of the card; it stays owed here');
      return null;
    }
    var w;
    try { w = need(); } catch (e) { return null; }
    return cardWalletFor(u, w, false).then(function (uw) {
      var held = /** @type {Array<any>} */ ([]);
      try { held = t.token ? ((FoxyWallet.tokenInfo(t.token) || {}).proofs || []) : []; } catch (e) { held = []; }
      var wasPile = t.state === 'pile';
      if (!wasPile && !held.length) return null;
      // (marked first: a page that closes with the pieces in the pile is put right from here, `cardTailStep`)
      cardTailAmend(t.id, { state: 'making' });
      if (!wasPile) addProofs(held, t.mint, uw, u);
      var putBack = function (why) {
        var asking = false;
        try { asking = loadSwaps().some(function (r) { return r && r.pay && r.pay.forHash === t.entry; }); } catch (x) { asking = false; }
        if (asking) return;
        if (wasPile) { cardTailAmend(t.id, { state: 'pile', hitch: why }); cardTailEntryFix(t, true); return; }
        var pileNow = proofs(t.mint, u);
        var again = cardTailFind(pileNow, n);
        if (!again) { cardTailAmend(t.id, { state: 'pile', hitch: why, token: undefined }); cardTailEntryFix(t, true); return; }
        cardTailAmend(t.id, { state: 'held', hitch: why, token: encodeToken(t.mint, again, u) });
        var gone = {};
        again.forEach(function (p) { gone[p.secret] = true; });
        setProofs(pileNow.filter(function (p) { return !(p && gone[p.secret]); }), t.mint, uw, u);
      };
      var back = changeFromPile(uw, n, u);
      if (!(back > 0)) { putBack('too small to make'); return null; }
      /* (a tail counted on its entry while in the pile is counted there until its re-lock is made: the pieces are in the pile, or held for
       * the swap, until then; taken off the entry at the start, the books read off by the tail for the swap's time, Build 29) */
      var dated = !!(lock.refundKey && lock.date);
      return FoxyWallet.sendToken(back, { unit: u, lockTo: String(lock.key), lockUntil: dated ? lock.date : undefined,
                                          refundTo: dated ? String(lock.refundKey) : undefined, sigAll: !!lock.all,
                                          denominations: cardChangeCut(uw, back, null, null),
                                          purpose: 'change', forHash: t.entry, owed: n })
        .then(function (made) {
          // (what leaves the pile is the card's: counted on the entry no more)
          if (wasPile) cardTailEntryFix(t, false);
          settleChangeMade(t.entry, n, { sats: cardMade(made), fee: made.fee, back: back });
          return cardTailFiled(t, made.token, made.hash, false);
        }, function (e) {
          console.warn('[foxy] card: a tail owed to a card could not be made yet:', (e && e.message) || e);
          putBack(String((e && e.message) || e).slice(0, 80));
          return null;
        });
    });
  }
  /* The tail, locked to the card, filed as owed to it (CARD_OWED, as a payment's change is), its entry saying so, and dropped off. */
  function cardTailFiled(t, token, hash, recovered) {
    var info = null;
    try { info = FoxyWallet.tokenInfo(token); } catch (e) { info = null; }
    var madeN = sumProofs((info && info.proofs) || []);
    var u = unitOf((info && info.unit) || t.unit) || 'sat';
    var id = hash || ('tail-' + t.id);
    if (!cardStore(CARD_OWED).some(function (o) { return o && o.id === id; })) {
      mustSave(CARD_OWED, cardStore(CARD_OWED).concat([Object.assign({ id: id, card: t.card, token: token, kind: 'change', forHash: t.entry, at: Date.now(), offTail: true }, cardFig(u, madeN))]));
    }
    if (recovered) { try { FoxyWallet.tag(t.entry, { changeToken: '', token: '', owedChange: false, handed: '' }); } catch (x0) {} }
    // (a tail that was counted on its entry while in the pile is the card's now: the entry says the price alone)
    cardTailEntryFix(t, false);
    try { cardAmend(t.entry, { changeState: 'not handed' }, u); } catch (x1) {}
    cardTailAmend(t.id, { state: 'made', owedId: id, token: undefined, made: madeN, hitch: undefined });
    console.log('[foxy] card: ' + cardSaid(madeN, u) + ' of an offline payment’s change is locked to its card, for its next tap here or on any Foxy phone');
    try { cdHandOffSoon(); } catch (x2) {}
    return madeN;
  }
