
  /* ---- money waiting for a card: the keeper's pickup rules (2026-11-27) -------------------------------------------------------
   *
   * Money waiting for a card (a change tail another phone dropped off, money its owner sent, a Drop Off ID's drop-off: the wallet's
   * 08l-dropoff-pickup.js) goes on only in a tap with the card's PIN. When it is offered:
   *   1. on the phone that owns the card: when Foxy opens or reconnects the wallet looks in the boxes of every card it owns, and what waits
   *      is said with the one MONEY FOUND screen, ADD NOW or ADD LATER (`fcDpNotice`, `fcDpFound`). ADD NOW: the PIN, the tap, ON THE
   *      CARD, and DONE lands on that card's screen (`fcDpOwnerRun`, `fcDpLand`). ADD LATER leaves it waiting; MY CARDS' tile says so and
   *      offers it again when pressed (`fcDpTileWarn`, `fcDpTileTap`);
   *   2. an owned card at any other phone, a friend's or a till (the keeper, 2026-12-03, decision 5 option B: "Always. Any phone collects
   *      an owned card's waiting money at any tap."; it was left alone unless a payment was short): as a card with no owner, rule 3;
   *   3. a card with no owner: where a payment is more than the card holds and what waits makes it enough, put on first in the same tap
   *      as the payment, with the PIN (`fcDpShort`); otherwise offered once the payment's own flow is over, with LATER (`fcDpOffer`,
   *      `fcDpWhenFree`);
   *   4. never with no route: the wallet does not look, and a short payment offline is refused as it always was.
   * The look never stands between the card arriving and its signing: it is made with the card gone (after a read, or after a refusal). */

  // how long an offer waits for a card flow to end before it is let go (the money still waits, and MY CARDS still says so)
  FC_DP_WAIT_MS = 90000;
  FC_DP_POLL_MS = 400;
  // how long a short payment's pickup counts as tried for its card: a second refusal within it is said as not enough, never looped
  FC_DP_TRIED_MS = 180000;
  // how long the pickup a short payment's PIN was typed for stays this flow's (its TRY AGAIN included), never the next customer's
  FC_DP_NEXT_MS = 180000;
  /* how long LOOKING FOR MONEY WAITING holds the screen: past it the refusal stands, and the look goes on behind (red team L4); about a
   * second, so a look never stands long in a payment's way (the keeper, 2026-12-02: it was 4 s) */
  FC_DP_LOOK_MS = 1000;

  /* The hook at the top of `fcPickupOffer` (26v-card-delivery.js): true where these rules have taken the offer. */
  fcDpOffer(ev) {
    const W = this.fcW ? this.fcW() : null;
    if (!W || !W.cardDropOwner || !ev || !ev.card) return false;
    const who = W.cardDropOwner(ev.card);
    if (who === 'mine') { this.fcDpNotice(ev); return true; }
    /* (rule 2, the keeper 2026-12-03, decision 5 option B: "Always. Any phone collects an owned card's waiting money at any tap." Another
     * phone's card is no longer left alone here: as a card with no owner, rule 3, on a friend's phone and at a till alike. Its PIN tap
     * checks every piece against the card's own keys and refund key for its date, `cardWriteKeys`, so the owner's phone is not needed) */
    if (who !== 'none' && who !== 'owned') return false;
    // (rules 2 and 3: a short payment's own pickup is under way for it)
    if (this._fcDpShort === ev.card) return true;
    this.fcDpWhenFree(() => this.fcDpStranger(ev));
    return true;
  }

  /* `fn` once no card flow is going (a payment's change tap, its PIN pad, its sheet) and the app is not locked; each dropped after
   * FC_DP_WAIT_MS, and all of them once the lock comes up. Any number may wait (red team L5); one timer for all of them, which also shows
   * the next card's notice once the one up has gone however it went (`fcDpNext`), and stops when nothing is left, on every way out. */
  fcDpWhenFree(fn) {
    if (typeof fn === 'function') (this._fcDpWait = this._fcDpWait || []).push({ fn, until: Date.now() + this.FC_DP_WAIT_MS, lockGen: this._lockGen });
    if (this.fcDpStep()) return;
    if (!this._fcDpT) this._fcDpT = setInterval(() => this.fcDpStep(), this.FC_DP_POLL_MS);
  }
  // one turn of that timer: true where nothing is left for it
  fcDpStep() {
    const stop = () => { clearInterval(this._fcDpT); this._fcDpT = null; return true; };
    const now = Date.now();
    // (the lock: every offer waiting is let go, and the queue of notices too; MY CARDS still says what waits)
    if (this._pinLocked) { this._fcDpWait = []; this._fcDpQueue = []; this._fcDpUp = null; return stop(); }
    this._fcDpWait = (this._fcDpWait || []).filter((x) => x.until > now && x.lockGen === this._lockGen);
    const busy = !!(this.cardFlowBusy && this.cardFlowBusy());
    if (!busy) {
      const due = this._fcDpWait;
      this._fcDpWait = [];
      due.forEach((x) => { try { x.fn(); } catch (e) { console.warn('[foxy] card: an offer of money waiting could not be shown'); } });
      // (a notice taken down by something else, the lock or another screen: the next one in the queue now)
      const up = !!(this.stageUp && this.stageUp('cardDrop'));
      if (!up) this._fcDpUp = null;
      if (!up && (this._fcDpQueue || []).length) { const n = this._fcDpQueue.shift(); this.fcDpNotice(n.ev, n.again); }
    }
    return (this._fcDpWait || []).length || (this._fcDpQueue || []).length ? false : stop();
  }

  /* Rules 2 and 3, another phone's card or a card with no owner, its payment made: what waits for it, offered now with LATER (the PIN is never asked before a payment
   * for this). What it is, read again now: a pickup made meanwhile leaves nothing to offer. A drop-off cannot be checked here before the
   * PIN tap, so no amount is promised for it; what is proved is said with its amount (as `fcPickupOffer`, once a card a day unless what
   * was found changed). */
  fcDpStranger(ev) {
    const W = this.fcW ? this.fcW() : null;
    if (!W || (this.offlineNow && this.offlineNow())) return;
    const w = W.cardDropWaiting ? W.cardDropWaiting(ev.card) : null;
    if (!w || !(w.amount > 0)) return;
    const said = (this._fcMayAsked = this._fcMayAsked || {})[ev.card];
    if (said && said.amount === w.amount && Date.now() - said.at < 24 * 3600 * 1000) return;
    this._fcMayAsked[ev.card] = { at: Date.now(), amount: w.amount };
    const unit = w.unit === 'usd' ? 'usd' : 'sat';
    /* (the proved part's amount on any phone: an owned card's sends, under its owner's mark; with a drop-off only the PIN tap can check
     * beside it, that amount and "More may be waiting.", and the PIN tap is asked as for money not checked) */
    /* (never at a till: the amount the card's owner sent stays off a screen the cashier may hold, as POS-H4 keeps an owner's own waiting
     * amount off it; "Money may be waiting." there, review of b30 mailbox-owned L2) */
    if (this.state && this.state.till) {
      this.fcDpFound({ proved: false, add: () => this.fcPickupRun(ev.card, w.amount, unit, w.also, true) });
      return;
    }
    const pv = w.proved || { amount: 0 };
    if (!w.checked && pv.amount > 0) {
      const pu = pv.unit === 'usd' ? 'usd' : 'sat';
      this.fcDpFound({ proved: true, more: true, amount: this.fcPriceAll(pv.amount, pu, pv.also), add: () => this.fcPickupRun(ev.card, w.amount, unit, w.also, true) });
      return;
    }
    this.fcDpFound({ proved: !!w.checked, amount: this.fcPriceAll(w.amount, unit, w.also), add: () => this.fcPickupRun(ev.card, w.amount, unit, w.also, !w.checked) });
  }

  /* Rule 1, the owner's phone: MONEY WAITING for one of its cards, ADD IT NOW or LATER. Said once for what was found (again where it
   * changed, or from MY CARDS, `again`); over a card flow or the lock it waits for them; in the till it waits for the till's end. */
  fcDpNotice(ev, again) {
    const W = this.fcW ? this.fcW() : null;
    if (!W || !ev || !ev.card) return;
    if (this.state && this.state.till && this.tillLater) { this.tillLater('dropoff:' + ev.card, () => this.fcDpNotice(ev, again)); return false; }
    if ((this.cardFlowBusy && this.cardFlowBusy()) || this._pinLocked) { if (!this._pinLocked) this.fcDpWhenFree(() => this.fcDpNotice(ev, again)); return false; }
    const w = W.cardDropWaiting ? W.cardDropWaiting(ev.card) : null;
    if (!w || !(w.amount > 0)) { this.fcDpNext(); return false; }
    const sig = w.unit + ':' + w.amount + ':' + (w.also || []).map((x) => x.unit + x.amount).join(',');
    const said = (this._fcDpSaid = this._fcDpSaid || {});
    if (!again && said[ev.card] === sig) { this.fcDpNext(); return false; }
    // (one notice at a time: another card's waits for this one's answer, or for it to be taken down, `fcDpStep`)
    if (this._fcDpUp && this._fcDpUp !== ev.card && this.stageUp && this.stageUp('cardDrop')) {
      this._fcDpQueue = (this._fcDpQueue || []).filter((x) => x.ev.card !== ev.card).concat([{ ev, again }]);
      this.fcDpWhenFree(null);
      return false;
    }
    said[ev.card] = sig;
    this._fcDpUp = ev.card;
    const unit = w.unit === 'usd' ? 'usd' : 'sat';
    this.fcDpFound({
      proved: true, amount: this.fcPriceAll(w.amount, unit, w.also),
      // (which card: its name, as MY CARDS shows it)
      chip: String(this.fcName ? this.fcName(ev.card) : ''),
      add: () => { this._fcDpUp = null; this.fcDpOwnerRun(ev.card); },
      later: () => { this._fcDpUp = null; if (again && typeof again === 'function') again(); else this.fcDpNext(); },
    });
    return true;
  }

  // the next card's notice, once the one before is answered and its flow is over
  fcDpNext() {
    const q = this._fcDpQueue || [];
    if (!q.length) return;
    const n = q.shift();
    this._fcDpQueue = q;
    this.fcDpWhenFree(() => this.fcDpNotice(n.ev, n.again));
  }

  /* ADD IT NOW: the card's PIN, the mint asked again with no card held, the tap (held to this card alone), ON THE CARD, and DONE on that
   * card's screen. A refusal or a failure leaves it waiting. The lock coming up, or another card flow, before the tap: no tap, PIN let go. */
  fcDpOwnerRun(key) {
    const W = this.fcW ? this.fcW() : null;
    if (!W || !W.cardDropAdd) return;
    const w0 = W.cardDropWaiting ? W.cardDropWaiting(key) : null;
    if (!w0 || !(w0.amount > 0)) return;
    const unit = w0.unit === 'usd' ? 'usd' : 'sat';
    const said = this.fcPriceAll(w0.amount, unit, w0.also);
    this.fcAskPin({ subtitle: 'To put ' + said + ' on the card.', cta: 'NEXT' }, (pin) => {
      const flow = this.fcFlowStart(pin, key);
      const lockGen = this._lockGen;
      const fresh = W.cardHandOffFresh ? W.cardHandOffFresh(key).then(null, () => null) : Promise.resolve(null);
      fresh.then(() => {
        if (this._pinLocked || this._lockGen !== lockGen || !this.fcFlowLive(flow)) {
          flow.pin = '';
          console.log('[foxy] card: the app locked, or another card flow began, while the mint was asked; the pickup tap is not made');
          return null;
        }
        // (the mint asked again, and nothing waits after all: put on elsewhere and spent, say; no tap)
        const w1 = W.cardDropWaiting ? W.cardDropWaiting(key) : null;
        if (!w1 || !(w1.amount > 0)) { flow.pin = ''; this.toast('Nothing is waiting for this card.', true); return null; }
        return this.fcTap({ flow: 'load', amount: said, warm: true }, (link) => W.cardDropAdd(link, { pin: flow.pin, card: key }));
      }).then((r) => {
        flow.pin = '';
        if (r === null) return;
        const went = (r && r.went) || { amount: 0, unit };
        if (!(went.amount > 0)) {
          if (r && r.already) this.toast('That was on the card already.', true);
          else this.toast('That money can’t go on this card. Nothing was put on it.', true);
          return;
        }
        this.fcDpLand(key, r, went);
        this.fcDpNext();
      }, (e) => { flow.pin = ''; this.fcFailed(e, { again: () => this.fcDpOwnerRun(key) }); this.fcDpNext(); });
    });
  }

  /* The confirmation, ON THE CARD (24-render-receive-and-send.js `renderPaid`, as a load from the send screen ends), over that card's
   * screen: its DONE lands there (`paidDismiss` goes to the card's screen where the stack holds it). The card's screen is the card written,
   * and only it: the screen up already where it is that card's, else that card as MY CARDS last saw it, else as this tap read it. With
   * none of those, or in a till (which has no card screen), DONE goes home, never to another card's screen (it used to keep whichever
   * card was up, or none). */
  fcDpLand(key, r, went) {
    const W = this.fcW ? this.fcW() : null;
    let row = null;
    try { row = (W && W.cardsMine ? W.cardsMine() : []).filter((x) => x.key === key)[0] || null; } catch (e) { row = null; }
    const read = !!(r && r.card && r.card.key === key);
    const u = went.unit === 'usd' ? 'usd' : 'sat';
    const own = (this.state.fc && this.state.fc.key === key) ? this.state.fc : (row && row.seen && this.myCardFc) ? this.myCardFc(row) : null;
    // (a stand-in of that card alone, filled from this tap's read below, `fcShow`)
    const fc = own || (read ? { key, unit: u, balance: 0 } : null);
    const toCard = !!fc && !(this.state && this.state.till);
    this._lastFee = 0;
    this._lastPay = null;
    this.setState((p) => ({
      fc: toCard ? fc : p.fc, fcFrom: '',
      screen: 'paid', stack: !toCard ? ['home'] : (p.screen === 'flashcard' && p.fc && p.fc.key === key) ? p.stack.concat(['flashcard']) : ['home', 'flashcard'],
      payOut: true, paidSays: 'ON THE CARD', paidTo: 'FOXY CARD', paidPlace: null, paidUnit: u, paidAmount: went.amount,
      paidAsked: 0, paidAskedSats: 0, paidAskOwn: false, paidConvert: false,
      recvResolved: true, recv: Object.assign({}, p.recv, { live: 'in' }),
    }));
    // (the card's screen brought up to date from this tap's read, where it stands)
    if (toCard && read) this.fcShow(r.card);
    if (this.haptic) this.haptic('success');
    if ((went.also || []).some((x) => x && x.amount > 0)) this.toast(this.fcPriceAll(went.amount, u, went.also) + ' are on the card.');
    if (r && r.waitingLeft && r.waitingLeft.amount > 0) this.toast('More is waiting for its next tap.');
    this.refreshBalance && this.refreshBalance();
  }

  /* MY CARDS: a tile's line where money waits for a card this phone owns (`myCardWarn`), and the tile pressed offers it again before the
   * card's screen; LATER there goes on to the screen as before (`myCardOpen`). */
  fcDpTileWarn(key) {
    const W = this.fcW ? this.fcW() : null;
    const w = (W && W.cardDropWaiting && W.cardDropOwner && W.cardDropOwner(key) === 'mine') ? W.cardDropWaiting(key) : null;
    return (w && w.amount > 0) ? { rank: 4, text: 'Money waiting for your card. Tap it to add.', ink: '#F7931A' } : null;
  }
  // (a tile pressed always shows something: the notice, or where it cannot come up now, the card's screen as before; red team L5)
  fcDpTileTap(key) {
    if (!this.fcDpTileWarn(key) || (this.cardFlowBusy && this.cardFlowBusy()) || this._pinLocked) return false;
    if (this.stageUp && this.stageUp('cardDrop')) this.hideStage('cardDrop');
    this._fcDpUp = null;
    return !!this.fcDpNotice({ card: key }, () => this.myCardOpen(key, true));
  }

  /* Rules 2 and 3, a payment more than the card holds (`not-enough`, the card gone, nothing signed): what waits for the card is looked for
   * now, and where it makes the payment enough, the PIN, the mint asked again with no card held, and one tap that puts it on first and
   * then pays (`go(pin)`, the wallet's `cardDropPay`). Otherwise the refusal as it always was (`refuse`). Online only; once a payment:
   * a second refusal for the same card is said as not enough. Answers whether it took the refusal. */
  fcDpShort(e, need, go, refuse) {
    const W = this.fcW ? this.fcW() : null;
    const dc = e && e.dropCard;
    if (!W || !W.cardDropLook || !W.cardDropPay || !dc || !dc.key || (this.offlineNow && this.offlineNow())) return false;
    // (the owner's own phone: its own flows, rule 1)
    const who = W.cardDropOwner ? W.cardDropOwner(dc.key) : '';
    /* (Build 29) Not picked up in the payment here either, but its refusal says that money waits for the card and offers ADD IT NOW, the
     * owner's own path (`fcDpOwnerRun`); the payment is then made again. It said only "It holds ₿21". Never over a till (POS-H4): whoever
     * holds the phone there may be the cashier. */
    if (who === 'mine') {
      const ow = (!(this.state && this.state.till) && W.cardDropWaiting) ? W.cardDropWaiting(dc.key) : null;
      if (ow && ow.amount > 0) e.ownWaiting = { key: dc.key, amount: ow.amount, unit: ow.unit === 'usd' ? 'usd' : 'sat', also: ow.also || [] };
      return false;
    }
    const tried = this._fcDpTried;
    if (tried && tried.key === dc.key && Date.now() - tried.at < this.FC_DP_TRIED_MS) { this._fcDpTried = null; this.fcDpDrop(); return false; }
    const cu = e.cardUnit === 'usd' ? 'usd' : (dc.unit === 'usd' ? 'usd' : 'sat');
    const has = Math.max(0, Math.round(Number(e.balance) || 0));
    if (!(need > 0)) return false;
    this._fcDpShort = dc.key;
    this.blockedCard('fc-pickup', { tone: 'warn', title: 'MONEY WAITING', reason: 'Looking for money waiting for this card.', chip: 'You can take the card away.' });
    const lockGen = this._lockGen;
    /* (a short time at the most: past FC_DP_LOOK_MS the refusal stands as it always was, and the look goes on behind; red team L4. A card
     * with no owner is looked for again even within the half hour after a read, `force`) */
    let settled = false, cap = null;
    const end = (w) => {
      if (settled) return;
      settled = true;
      clearTimeout(cap);
      this._fcDpShort = null;
      if (this.dismissCard) this.dismissCard('fc-pickup');
      if (this._pinLocked || this._lockGen !== lockGen) return;
      // (by the card's dates and the mint's fee: one payment spends the pieces of one date, the wallet's `cardDropCovers`)
      const cov = (w && W.cardDropCovers) ? W.cardDropCovers(dc.key, need, cu) : { covers: false, waits: 0 };
      const waits = Math.round(Number(cov.waits) || 0);
      if (!(waits > 0) || !cov.covers || has + waits < need) {
        console.log('[foxy] card: a payment the card is short of; what waits for it ' + (waits > 0 ? 'does not make it enough' : 'is nothing, or not known in time') + ', so nothing is picked up');
        refuse();
        return;
      }
      // (money only the PIN tap can check is promised as no amount, as MONEY MAY BE WAITING is; red team M3)
      // (and never at a till: an owner's waiting amount stays off a screen the cashier may hold, POS-H4; review of b30 mailbox-owned L2)
      const checked = !!(w && w.checked) && !(this.state && this.state.till);
      this.fcAskPin({ subtitle: checked ? 'To put ' + this.fcPrice(waits, cu) + ' waiting for this card on it, then pay.' : 'To check the money waiting for this card, put it on and pay.', cta: 'NEXT' }, (pin) => {
        const lock2 = this._lockGen;
        const fresh = W.cardHandOffFresh ? W.cardHandOffFresh(dc.key).then(null, () => null) : Promise.resolve(null);
        fresh.then(() => {
          if (this._pinLocked || this._lockGen !== lock2) { pin = ''; console.log('[foxy] card: the app locked while the mint was asked; the pickup tap is not made'); return; }
          this._fcDpTried = { key: dc.key, at: Date.now() };
          /* (this flow's alone: its card, when, and the lock as it was; a cancelled sheet, an error or the lock lets it go, `fcDpAfterError`,
           * and a paying tap uses it only for the card its PIN is for, `fcDpTake`; red team M1. The PIN goes to that card alone, its TRY
           * AGAIN included, M2) */
          this._fcDpNext = { key: dc.key, at: Date.now(), lockGen: this._lockGen };
          this._fcPinCard = dc.key;
          const p = pin;
          pin = '';
          go(p);
        });
      });
    };
    cap = setTimeout(() => end(null), this.FC_DP_LOOK_MS);
    // (looked for first, whatever the waits, on any phone and at a till for an owned card too: the keeper, 2026-12-02)
    W.cardDropLook(dc.key, { force: true }).then((w) => w, () => null).then(end);
    return true;
  }

  /* The card the paying tap puts what waits for on first (`fcDpShort`), or '': this flow's pickup only, for the card the tap's PIN is
   * for (`pinCard`), within FC_DP_NEXT_MS, with the app not locked since. Kept for that flow's retries; anything else lets it go.
   * A PIN for no card named takes no pickup either: the drop-off's card is never the card a PIN goes to in place of one (the paying
   * call names `pinCard` alone, which is then the same key; tests/pin-names-card.js). */
  fcDpTake(pinCard) {
    const d = this._fcDpNext;
    if (!d || !d.key) return '';
    if (Date.now() - d.at > this.FC_DP_NEXT_MS || d.lockGen !== this._lockGen || this._pinLocked || !pinCard || pinCard !== d.key) { this.fcDpDrop(); return ''; }
    return d.key;
  }
  fcDpDrop() { this._fcDpNext = null; }
  // a paying tap's refusal: the pickup stays for a wrong PIN's TRY AGAIN, and goes for anything else (a cancelled sheet among them)
  fcDpAfterError(e) {
    if (this._fcDpNext && !(e && (e.card === 'wrong-pin' || e.card === 'pin-needed'))) this.fcDpDrop();
  }

  /* What a short payment asks of the card in its own unit (`fcDpShort`): the ask in that unit, or the sats where it is a bitcoin card; 0
   * where the payment is asked in another unit, which is then refused as before. */
  fcDpNeed(e, sats, asks) {
    const cu = (e && e.cardUnit === 'usd') ? 'usd' : ((e && e.dropCard && e.dropCard.unit === 'usd') ? 'usd' : 'sat');
    const a = (Array.isArray(asks) ? asks : []).filter((x) => x && x.unit === cu)[0];
    if (a) return Math.max(0, Math.round(Number(a.amount) || 0));
    return cu === 'sat' ? Math.max(0, Math.round(Number(sats) || 0)) : 0;
  }
