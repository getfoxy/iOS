
  /* ---- the till's PAYMENT RECEIVED after a card's payment: CHECK BALANCE and GET CHANGE (the keeper, 2026-12-03) --------------------
   *
   * Beside DISMISS, two buttons in the screen's own outline style, for the card that has just paid (`_fcPaidCard`, noted as the card
   * signed, `fcHoldConfirm`), and the same on a card payment's failure screen for the card that was tapped (`fcTillFailPills`):
   * CHECK BALANCE, the card's PIN and a held tap that reads its balance and its history as a guest (the wallet's
   * `cardGuestLook`); GET CHANGE, the card's PIN and two taps (three where the pieces do not fit the held limit), which take its big pieces
   * off and put them back as up to 45 pieces of small change (the wallet's `cardChangeFill` and `cardChangeLoad`, `fcTillChangeLoad`). Both keep the PIN-before-tap rules: the PIN is bound to the card that paid (`fcFlowStart`,
   * any other card refused `wrong-card`) and let go with the lock. Neither opens a card's screen in the till (it has none): BALANCE says what it
   * read on one of the till's own notices. */
  /* A cashier's till (the keeper, 2026-12-04): the id of the request on screen, which a card pays here (the wallet's `cardPay`,
   * `tillReq`). Its ecash is locked to that sale's key and goes to the keeper (08d-till.js `tillKeeperFile`); at a till in both, the
   * wallet takes the request's other half where the card holds the other currency. The request a tap at this screen pays
   * (12-receive.js `tapOnlyRequest`: made at once where it is not yet, locked to the keeper as every request of a cashier's is),
   * so a card and a tap never both pay one sale. '' anywhere else. */
  fcTillReq() {
    if (!(this.tillRole && this.tillRole() === 'cashier')) return '';
    const s = this.state;
    const W = window.FoxyWallet;
    if (!W || !W.decodeRequest || !this.tapOnlyRequest || s.screen !== 'confirm') return '';
    const usdReq = !!(this.twoUnitsOn && this.twoUnitsOn() && this.walletNow('receive') === 'usd');
    /* The request the tap offer and, on the CASHU rail, the QR are (26d-tap.js `tapOffering`): one request for the sale, paired with its
     * other half at a till in both (`tillTwinRequest`), so a card, a tap and a scan never pay it as two sales and a card in the other
     * currency finds its half (review of b32/cashier-card, M1 and M2). */
    let text = '';
    try {
      const off = this.tapOffering ? this.tapOffering() : null;
      if (off && off.req) text = String(off.req);
    } catch (e) { text = ''; }
    if (!text) try {
      if (usdReq) text = this.tapOnlyRequest(Math.round(Number(s.recvAmount != null ? s.recvAmount : (this.centsTyped ? this.centsTyped() : 0)) || 0), undefined, 'usd');
      else text = this.tapOnlyRequest(Math.round(Number((!s.invoiceIsAddress && W.amountOf && W.amountOf(s.invoice)) || this.wantedSats()) || 0));
    } catch (e) { text = ''; }
    const r = text ? W.decodeRequest(text) : null;
    return (r && typeof r.id === 'string') ? r.id : '';
  }

  fcTillCardOn(s) {
    const p = this._fcPaidCard;
    return !!(s && s.till && !s.payOut && p && p.key && p.hash && p.hash === String(s.paidHash || ''));
  }

  fcTillBalance(tapped) {
    const p = this._fcPaidCard;
    const key = tapped || (p && p.key) || '';
    if (!key) return;
    if (!tapped) this.paidDismiss(false);
    this.fcAskPin({ title: 'CARD PIN', subtitle: 'To see this card’s history. Hold the card still for a few seconds when you tap it.', cta: 'NEXT' }, (pin) => {
      const W = this.fcW ? this.fcW() : null;
      if (!W) return;
      const flow = this.fcFlowStart(pin, key);
      this.fcTap({ flow: 'read' }, (link, on) => W.cardGuestLook(link, Object.assign({ pin: flow.pin, balanceOnly: true, onHold: () => on('writing'), on }, this.fcFlowOnly(flow))))
        .then((card) => {
          flow.pin = '';
          this.fcTillBalanceShow(card);
        }, (e) => { flow.pin = ''; this.fcFailed(e, { again: () => this.fcTillBalance(tapped) }); });
    });
  }
  // what BALANCE read: the card's money in each of its units, then its history, newest first, on the till's own notice
  fcTillBalanceShow(card) {
    const bal = (card && card.units) ? ['usd', 'sat'].map((u) => ({ u, a: (card.units[u] && card.units[u].sum) || 0 })).filter((x) => x.a > 0) : [];
    const amount = bal.length ? bal.map((x) => this.fcBoth(x.a, x.u)).join(' and ') : this.fcBoth((card && card.balance) || 0, (card && card.record && card.record.unit) === 'usd' ? 'usd' : 'sat');
    const lines = ((card && card.receipts && card.receipts.list) || []).slice().reverse().slice(0, 8)
      .map((r) => (r.time ? new Date(r.time * 1000).toLocaleDateString() + '  ' : '') + this.fcBoth(r.sats || 0, r.unit === 'usd' ? 'usd' : 'sat'));
    const ownedNote = (!lines.length && card && card.info && card.info.owner) ? 'Its history is on its owner\u2019s phone.' : '';
    this.blockedCard('tillCardBalance', {
      tone: 'ask', title: 'BALANCE',
      reason: amount + (lines.length ? '\n\n' + lines.join('\n') : ownedNote ? '\n\n' + ownedNote : ''),
      retry: 'DISMISS', go: () => {},
    });
  }

  /* GET CHANGE is the keeper's till's alone (the keeper, 2026-12-04, builder's note): its first tap takes the card's big pieces into this
   * phone's own balance and its load taps put small change back on from there, and at a cashier's till nothing of a card's is ever the
   * cashier's to spend, even for the seconds between the taps (08d-till.js). A cashier's till offers CHECK BALANCE and PICKUP MONEY. */
  fcTillChangeOn() {
    return !(this.tillRole && this.tillRole() === 'cashier');
  }

  fcTillChange(tapped) {
    if (!this.fcTillChangeOn()) return;
    const p = this._fcPaidCard;
    const key = tapped || (p && p.key) || '';
    if (!key) return;
    if (!tapped) this.paidDismiss(false);
    this.fcAskPin({ title: 'CARD PIN', subtitle: 'To check it and put it on the card.', cta: 'NEXT' }, (pin) => {
      const W = this.fcW ? this.fcW() : null;
      if (!W) return;
      const flow = this.fcFlowStart(pin, key);
      /* (the keeper, 2026-12-03: GET CHANGE fills up to 45 pieces. The first tap signs over the card's big pieces alone, `cardChangeFill`;
       * the load taps put the small change on by the fast PIN load, `fcTillChangeLoad`, the PIN still bound to this card) */
      this.fcTap({ flow: 'renew', warm: true }, (link, on, progress) => W.cardChangeFill(link, Object.assign({ pin: flow.pin, on, progress }, this.fcFlowOnly(flow))))
        .then((r) => this.fcTillChangeLoad(flow, key, r, r.tap2 || r.rows || [], r.tap3 || [], tapped), (e) => {
          if (this.fcCheckFirst(e, () => this.fcTillChange(tapped))) return;
          if (e && e.withdrew > 0) { this.fcOffNotOn(e, flow.pin, key); return; }
          flow.pin = '';
          this.fcFailed(e, { again: () => this.fcTillChange(tapped) });
        });
    });
  }

  /* GET CHANGE's load taps: the rows of this tap (`rows`) by the fast PIN load, held no longer than the card's held limit; what the wallet
   * left for a third tap (`rest`) is asked for once this one is done ("Hold for the rest."). The PIN goes to the card that asked alone,
   * and is let go once the last tap is done or fails. A tap left part way is asked again for what is still owed of these rows. */
  fcTillChangeLoad(flow, key, r, rows, rest, tapped) {
    const W = this.fcW ? this.fcW() : null;
    if (!W || !rows.length) { flow.pin = ''; return; }
    const unit = r.unit === 'usd' ? 'usd' : 'sat';
    const third = !!(r.tap2 && rows !== r.tap2);
    // (`pinGen`: a lock since the PIN was typed and no card is asked, review M9)
    return this.fcTap({ flow: 'load', amount: this.stageMoney(r.amount, unit), pieces: Number(r.pieces) || 0, sheet: third ? 'Hold for the rest.' : '', pinGen: flow.lock },
      (link, on, progress) => { on('writing'); return W.cardChangeLoad(link, Object.assign({ pin: flow.pin, rows, progress }, this.fcFlowOnly(flow))); })
      .then((w) => {
        if (rest.length) return this.fcTillChangeLoad(flow, key, r, rest, [], tapped);
        flow.pin = '';
        this.fcWrote(w, Object.assign({ renewed: true, sats: r.amount, only: key }, unit === 'usd' ? { unit: 'usd' } : {}));
        return null;
      }, (e) => {
        const owed = (W.cardOwed ? W.cardOwed() : []).map((x) => x.id);
        const left = rows.filter((id) => owed.indexOf(id) >= 0).concat(rest);
        // (the keeper, 2026-12-03: pieces the holder leaves here go to the card's mailbox as they are after two minutes, unless loaded first)
        if (left.length && W.cardQrLeftovers) W.cardQrLeftovers(key, left).then(null, () => null);
        if (!left.length || !this.fcFlowLive(flow)) { flow.pin = ''; this.fcFailed(e, {}); return null; }
        this.fcFailed(e, { again: () => this.fcTillChangeLoad(flow, key, r, left, [], tapped),
          // (a wrong PIN, or one a lock let go: the pad again, bound to this card, and the rows left go on with it, review M9)
          pinAgain: () => { flow.pin = ''; this.fcAskPin({ title: 'CARD PIN', subtitle: 'To check it and put it on the card.', cta: 'NEXT' }, (p2) => this.fcTillChangeLoad(this.fcFlowStart(p2, key), key, r, left, [], tapped)); } });
        return null;
      });
  }

  /* ---- PICKUP MONEY at the till (the keeper, 2026-12-03): the till looks in a card's printed-code mailbox only when its holder asks ----
   * On PAYMENT RECEIVED beside BALANCE and GET CHANGE, and on a card payment's failure screen beside DISMISS, for a card with a printed
   * code (`fcTillPickupKey`). PIN first, bound to the card that was tapped and let go with the lock; then three taps with it:
   *   "Tap to search": the printed code's keys and the counts (about 0.3 s), then the relays asked with no card held; MONEY FOUND says
   *     how many payments may be waiting, no amount, or "Nothing is waiting for this card.";
   *   ADD NOW, "Tap to add": the notes opened, checked offline, the claim signed (about 1 s); the swap goes with no card held, on the
   *     circuit kept warm since the search found money;
   *   FINISH, "Tap to load": the pieces put on by the fast load, and the amount added said.
   * A holder who leaves before FINISH leaves the pieces owed on the card: they go on at its next PIN tap, or on its owner's phone. */
  /* A till's card payment that failed (the keeper, 2026-12-03): the same three as PAYMENT RECEIVED, CHECK BALANCE, GET CHANGE and, for a
   * card with a printed code, PICKUP MONEY, each with its PIN and its tap bound to the card that was tapped (the last card read, which
   * is the card that tried to pay). [] where no card was read, or outside a till. */
  fcTillFailPills() {
    const W = this.fcW ? this.fcW() : null;
    if (!W || !this.state || !this.state.till || !W.cardLastRead) return [];
    const last = W.cardLastRead();
    const key = last && last.key;
    if (!key) return [];
    const pills = [
      { label: 'CHECK BALANCE', tap: () => this.fcTillBalance(key) },
    ];
    if (this.fcTillChangeOn()) pills.push({ label: 'GET CHANGE', tap: () => this.fcTillChange(key), glow: this.fcTillChangeGlow(key) });
    if (this.fcTillPickupKey && this.fcTillPickupKey(key)) pills.push({ label: 'PICKUP MONEY', tap: () => this.fcTillPickup(key), glow: this.fcTillChangeWaits(last) });
    return pills;
  }
  /* GET CHANGE lit (the keeper, 2026-12-03): the card's last payment here left its drawer short (a big piece broken, change of more than
   * four pieces, or refused for no piece that fits), judged by the wallet from that payment alone (`cardDrawerShort`); nothing read for it. */
  fcTillChangeGlow(key) {
    const W = this.fcW ? this.fcW() : null;
    const k = key || (this._fcPaidCard && this._fcPaidCard.key) || '';
    return !!(W && W.cardDrawerShort && k && W.cardDrawerShort(k));
  }
  // the card a till's PICKUP MONEY is for: the card just tapped, where it has a printed code; '' otherwise
  fcTillPickupKey(key) {
    const W = this.fcW ? this.fcW() : null;
    if (!W || !W.cardQrHas || !W.cardLastRead) return '';
    const last = W.cardLastRead();
    if (!last || !last.key || (key && last.key !== key) || !(W.cardQrHas(last) || this.fcTillChangeWaits(last))) return '';
    return last.key;
  }
  /* PICKUP MONEY lit (the keeper, 2026-12-03): the card's read in the payment's own tap said it is owed change that only its PIN puts on
   * (card 3.3). Nothing more is read for it. */
  fcTillChangeWaits(card) {
    const W = this.fcW ? this.fcW() : null;
    const c = card || (W && W.cardLastRead ? W.cardLastRead() : null);
    return !!(W && W.cardChangeWaits && c && W.cardChangeWaits(c));
  }
  fcTillPickupOn(s) {
    const p = this._fcPaidCard;
    return !!(this.fcTillCardOn && this.fcTillCardOn(s) && this.fcTillPickupKey(p && p.key));
  }
  fcTillPickupFromPaid() {
    const p = this._fcPaidCard;
    const key = this.fcTillPickupKey(p && p.key);
    if (!key) return;
    this.paidDismiss(false);
    this.fcTillPickup(key);
  }
  /* ---- a brand-new card at the till's request: its holder sets it up there (the keeper, 2026-12-03) -------------------------------
   * The keeper's main flow. The till asks "Tap your card to pay $5" and a new card is tapped: tap 1 is the payment's own read, which finds
   * the card new (`fresh`, nothing taken) and reads its printed code's keys with no PIN; the card's mailbox is looked in while its holder
   * types a PIN twice here and chooses its no-PIN limit (CREATE A PIN, RE-ENTER PIN, NO PIN MAXIMUM; the wallet's `qrEarlyLook`). Tap 2 sets
   * the card up for its holder (`cardSetUpFor`: no owner, that limit, the till's own currency) and, where the look found money, opens and signs it in the same hold (`cardSetUpForSign`),
   * never waiting on the mint, with Foxy waking behind the sheet; the swap goes with no card held; tap 3 is "Tap to load" (FINISH). Money
   * found and not signed in tap 2 (the look not over) is PICKUP MONEY's own taps. The keeper's till and a cashier's alike. */
  fcTillSetUp(e) {
    const s = this.state;
    // (a cashier's till too, the keeper 2026-12-03: nothing in it goes through the till's takings, only onto the card or to its mailbox)
    if (!s || !s.till || !e || !e.fresh || !e.key) return false;
    const W = this.fcW ? this.fcW() : null;
    if (!W || !W.cardSetUpFor) return false;
    console.log('[foxy] card: a new card at the till; its holder sets it up here');
    this.fcTillReqKeep(String(e.key));
    // (with the card's software as the payment's read found it: CREATE A PIN says a card 3.3's PIN can never be replaced, `fcSuPinHint`)
    this.fcTillSetUpPin(String(e.key), String(e.version || ''));
    return true;
  }
  /* The holder's steps, the phone set-up's own for a card set up for its holder (26j-card-wheel.js `fcSetUpSteps` with `other`, the keeper
   * 2026-12-03): CREATE A PIN, RE-ENTER PIN, then NO PIN MAXIMUM on SET AMOUNT with its own words, default and SKIP (none: every payment
   * asks the PIN). SET AMOUNT gives the request back as it is left (`fcSuLeave`). The mailbox search runs on through all of it. */
  fcTillSetUpPin(key, version) {
    const unit = (this.tillMain && this.tillMain() === 'usd') ? 'usd' : 'sat';
    this.fcSetUpSteps({ other: true, tillSetUp: true, unit, info: { key, version: version || '' }, run: (c) => this.fcTillSetUpRun(key, c) });
  }
  fcTillSetUpRun(key, typed) {
    const W = this.fcW ? this.fcW() : null;
    if (!W || (this.fcSuStale && this.fcSuStale(typed))) return;
    // (the holder's figures typed in dollars, worked out at this moment's price, or nothing written, as SEND's set-up for a holder does)
    const c = this.fcSuAtPrice ? this.fcSuAtPrice(typed) : typed;
    if (!c) { this.fcFailed(this.fcSuNoPrice(), { setUp: true, again: () => this.fcTillSetUpRun(key, typed), cancelled: () => this.fcSuReturn() }); return; }
    const unit = c.unit === 'usd' ? 'usd' : 'sat';
    const sign = this.fcQrSignTap ? this.fcQrSignTap(key, 'cardSetUpForSign') : null;
    // (the card tapped first, and no other: `wrong-card`; the holder's no-PIN limit written in the set-up tap, as the phone set-up writes it)
    const how = /** @type {any} */ ({ pin: c.pin, anyCard: true, unit, design: this.FC_SETUP_DESIGN, only: key, tapLimit: c.tapLimit, noPin: c.noPin,
                                      tapUsd: c.tapUsd, noPinUsd: c.noPinUsd, price: (this.fcRatePrice ? this.fcRatePrice() : (this.px && this.px()) || 0) });
    this.fcTap({ flow: 'setup', film: !!(sign && sign.film) }, (link, on) => {
      on('writing');
      how.onHold = () => on('writing');
      return sign ? W.cardSetUpForSign(link, how) : W.cardSetUpFor(link, how);
    }).then((card) => {
      this._fcSuLast = null;
      if (this.haptic) this.haptic('success');
      this.toast('The card is set up for the person who holds it.');
      this.fcTillAfterSetUp(card, c.pin);
    }, (e) => this.fcFailed(e, { setUp: true, cancelled: () => this.fcSuReturn(), again: () => this.fcTillSetUpRun(key, c),
                                 pinAgain: () => this.fcSuPinAgain(c, (c2) => this.fcTillSetUpRun(key, c2)) }));
  }
  // signed in tap 2: FINISH ("Tap to load") once the swap is answered, the PIN just given bound to this card; found and not signed: PICKUP MONEY
  fcTillAfterSetUp(card, pin) {
    const W = this.fcW ? this.fcW() : null;
    const key = card && card.key;
    if (!W || !key) return;
    const s = card.qrSign;
    const got = s && s.signed ? (s.claimed || s.loadsFound) : null;
    if (got) { this.fcQrFinishWhenSwapped(key, got, this.fcFlowStart(pin, key)); return; }
    const w = W.cardQrWaiting ? W.cardQrWaiting(key) : null;
    if ((s && s.needSign) || (w && w.any)) { this.fcTillPickup(key); return; }
    // (nothing found: the screen never left the request, which is the till's to go on with)
    this._fcTillReq = null;
  }

  /* The request a till's set-up began at (the keeper, 2026-12-03): DISMISS on the screen that ends that set-up (ON THE CARD, with or without
   * money found and loaded) comes back to the same request, the same amount and code, ready for the card to pay it. Where the request was
   * paid meanwhile, or has run out, or the set-up is long gone (FC_TILL_REQ_MS), the till's SET AMOUNT as ever. Kept in memory only. */
  FC_TILL_REQ_MS = 15 * 60000;
  FC_TILL_REQ_KEYS = ['screen', 'stack', 'flow', 'amount', 'unit', 'invoice', 'invoiceHash', 'invoiceIsAddress', 'invoiceErr', 'recvRail', 'recvUnit',
    'recvAmount', 'recvExpiresAt', 'recvResolved', 'recv', 'note'];
  fcTillReqKeep(key) {
    const s = this.state || {};
    if (!s.till || (s.screen !== 'confirm' && s.screen !== 'fcXmConfirm')) { this._fcTillReq = null; return; }
    const kept = {};
    this.FC_TILL_REQ_KEYS.forEach((k) => { if (k in s) kept[k] = s[k]; });
    kept.stack = (s.stack || []).slice();
    this._fcTillReq = { key: String(key || ''), at: Date.now(), paid: false, state: kept };
  }
  // a payment that came in for the kept request: it is paid, and DISMISS goes to SET AMOUNT (12-receive.js `announcePayment`)
  fcTillReqSeen(ev) {
    const r = this._fcTillReq;
    if (r && ev && ev.hash && r.state.invoiceHash && String(ev.hash) === String(r.state.invoiceHash)) r.paid = true;
  }
  // what DISMISS puts back (`paidDismiss`, in the till): the kept request where it is still to be paid, or null; taken once
  fcTillReqBack() {
    const r = this._fcTillReq;
    const s = this.state || {};
    this._fcTillReq = null;
    if (!r || !s.till || s.paidSays !== 'ON THE CARD' || r.paid || Date.now() - r.at > this.FC_TILL_REQ_MS) return null;
    const ends = Number(r.state.recvExpiresAt) || 0;
    if (ends > 0 && Date.now() >= ends) return null;
    if (!r.state.invoice) return null;
    console.log('[foxy] card: set up at the till; back to the request it began at');
    return Object.assign({}, r.state, { recvResolved: false });
  }

  fcTillPickup(key) {
    const W0 = this.fcW ? this.fcW() : null;
    if (!W0 || !key || !W0.cardQrLook) return;
    this.fcAskPin({ title: 'CARD PIN', subtitle: 'To check it and put it on the card.', cta: 'NEXT' }, (pin) => {
      const W = this.fcW ? this.fcW() : null;
      if (!W) return;
      const flow = this.fcFlowStart(pin, key);
      const lockGen = this._lockGen;
      // (and the PIN still held by the page: a put-away with no lock lets it go, `fcPinLive`, review M9)
      const live = () => !this._pinLocked && this._lockGen === lockGen && this.fcFlowLive(flow) && (!this.fcPinLive || !!this.fcPinLive(flow.pin));
      // (the screen left: pieces this till made for the card and did not put on go to its mailbox now, the keeper 2026-12-03)
      const done = () => { flow.pin = ''; if (W.cardQrLetGo) W.cardQrLetGo(key); if (W.cardQrLeftovers) W.cardQrLeftovers(key, [], { now: true }).then(null, () => null); };
      const nothing = () => { done(); this.toast('Nothing is waiting for this card.', true); };
      const failed = (e, again) => { done(); this.fcFailed(e, { again }); };
      // "Tap to add": the claim signed in one short tap; FINISH comes once its swap is answered
      const add = (unitOk) => {
        if (!live()) { done(); return null; }
        /* (the keeper, 2026-12-03: one tap where the mint is quick, `oneTap`: signed, swapped on the warm circuit and loaded in the same hold
         * when the mint answers within 2 s; otherwise the card is let go and "Tap to load" follows, as before) */
        return this.fcTap({ flow: 'load', warm: true }, (link) => W.cardQrAdd(link, { pin: flow.pin, only: key, unitOk: !!unitOk, oneTap: true })).then((r) => {
          const now = r && r.loadedNow && r.loadedNow.amount > 0 ? r.loadedNow : null;
          if (now && r.left > 0) { this.fcQrFinish(key, { amount: r.left, unit: now.unit }, flow); return null; }
          if (now) { done(); this.fcDpLand(key, r, { amount: now.amount, unit: now.unit }); return null; }
          // (a claim signed, or pieces a till left for the card found in its mailbox: FINISH once they are ready, "Tap to load")
          const got = (r && r.claimed) || (r && r.loadsFound && r.loadsFound.amount > 0 ? r.loadsFound : null);
          if (got) { this.fcQrFinishWhenSwapped(key, got, flow); return null; }
          nothing();
          return null;
        }, (e) => {
          // (NOT NOW lets the held PIN and the warm road go, review M9)
          if (e && e.card === 'qr-unit') { if (this.fcQrNewUnitAsk) this.fcQrNewUnitAsk(key, () => add(true), () => done()); else done(); return null; }
          failed(e, () => this.fcTillPickup(key));
          return null;
        });
      };
      // "Tap to search" (change the card is owed put on first, under the PIN), then the look with no card held
      this.fcTap({ flow: 'load', warm: true }, (link) => W.cardQrSearch(link, { pin: flow.pin, only: key })).then((r) => {
        const change = r && r.change && r.change.amount > 0 ? r.change : null;
        if (change) { this.toast(this.fcPriceAll(change.amount, change.unit || 'sat', []) + ' is on the card.'); if (this.haptic) this.haptic('success'); }
        /* (card 3.3: the openings of change it is owed, read in this tap under the PIN; once the mint has signed them, MONEY FOUND with
         * FINISH, "Tap to load", puts them on with the same PIN, as a pickup's pieces go on) */
        const changeAfter = () => {
          const until = Date.now() + this.FC_QR_SWAP_WAIT_MS;
          const tick = () => {
            if (!live()) { done(); return; }
            const got = W.cardPickupWaiting ? W.cardPickupWaiting(key) : null;
            if (got && got.amount > 0) { this.fcQrFinish(key, { amount: got.amount, unit: got.unit || 'sat' }, flow); return; }
            if (Date.now() < until) { this.fcQrTimer(key, setTimeout(tick, this.FC_QR_POLL_MS)); return; }
            done();
          };
          this.fcQrTimer(key, null);
          tick();
        };
        if (r && r.noCode) {
          if (r.changeNoted > 0) { changeAfter(); return null; }
          done(); if (!change) this.toast('Nothing is waiting for this card.', true); return null;
        }
        if (!live()) { done(); return null; }
        return W.cardQrLook(key, { kind: 'till', tap: true }).then((w) => {
          const n = (w && w.notes) || 0;
          if (!(r && r.owed) && (!w || !w.any || n < 1)) { if (r && r.changeNoted > 0) changeAfter(); else if (change) done(); else nothing(); return null; }
          // (the circuit to the mint opened now, for the swap after "Tap to add"; let go with the screen)
          if (W.cardQrWarm) W.cardQrWarm(key);
          const words = n === 1 || !n ? 'A payment may be waiting.' : n + ' payments may be waiting.';
          this.fcDpFound({ proved: false, words, add: () => add(false), later: () => done() });
          return null;
        }, () => nothing());
      }, (e) => { failed(e, () => this.fcTillPickup(key)); return null; });
    });
  }
