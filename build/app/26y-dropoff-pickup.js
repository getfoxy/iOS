
  /* ---- money waiting for a card: the keeper's pickup rules (2026-11-27) -------------------------------------------------------
   *
   * Money waiting for a card (a change tail another phone dropped off, money its owner sent, a Drop Off ID's drop-off: the wallet's
   * 08l-dropoff-pickup.js) goes on only in a tap with the card's PIN. When it is offered:
   *   1. on the phone that owns the card: when Foxy opens or reconnects the wallet looks in the boxes of every card it owns, and what waits
   *      is said with the tap family's screen, MONEY WAITING, ADD IT NOW or LATER (`fcDpNotice`). ADD IT NOW: the PIN, the tap, ON THE
   *      CARD, and DONE lands on that card's screen (`fcDpOwnerRun`). LATER leaves it waiting; MY CARDS' tile says so and offers it
   *      again when pressed (`fcDpTileWarn`, `fcDpTileTap`);
   *   2. an owned card at any other phone: only where a payment is more than the card holds and what waits makes it enough, put on first
   *      in the same tap as the payment, with the PIN (`fcDpShort`); never otherwise (`fcDpOffer` takes the offer and shows nothing);
   *   3. a card with no owner: the same where the payment needs it; otherwise offered once the payment's own flow is over, with LATER
   *      (`fcDpOffer`, `fcDpWhenFree`);
   *   4. never with no route: the wallet does not look, and a short payment offline is refused as it always was.
   * The look never stands between the card arriving and its signing: it is made with the card gone (after a read, or after a refusal). */

  // how long an offer waits for a card flow to end before it is let go (the money still waits, and MY CARDS still says so)
  FC_DP_WAIT_MS = 90000;
  FC_DP_POLL_MS = 400;
  // how long a short payment's pickup counts as tried for its card: a second refusal within it is said as not enough, never looped
  FC_DP_TRIED_MS = 180000;

  /* The hook at the top of `fcPickupOffer` (26v-card-delivery.js): true where these rules have taken the offer. */
  fcDpOffer(ev) {
    const W = this.fcW ? this.fcW() : null;
    if (!W || !W.cardDropOwner || !ev || !ev.card) return false;
    const who = W.cardDropOwner(ev.card);
    if (who === 'mine') { this.fcDpNotice(ev); return true; }
    // (rule 2: another phone's card is left alone here, unless a payment needs it, `fcDpShort`)
    if (who === 'owned') { console.log('[foxy] card: money waits for a card another phone owns; left for it (picked up here only where a payment needs it)'); return true; }
    if (who !== 'none') return false;
    // (rule 3: a short payment's own pickup is under way for it)
    if (this._fcDpShort === ev.card) return true;
    this.fcDpWhenFree(() => this.fcDpStranger(ev));
    return true;
  }

  /* `fn` once no card flow is going (a payment's change tap, its PIN pad, its sheet) and the app is not locked; dropped after
   * FC_DP_WAIT_MS, or once the lock comes up. One timer at a time, stopped on every way out. */
  fcDpWhenFree(fn) {
    clearInterval(this._fcDpT);
    this._fcDpT = null;
    const lockGen = this._lockGen;
    const until = Date.now() + this.FC_DP_WAIT_MS;
    const free = () => !(this.cardFlowBusy && this.cardFlowBusy()) && !this._pinLocked;
    const stop = () => { clearInterval(this._fcDpT); this._fcDpT = null; };
    const step = () => {
      if (this._pinLocked || this._lockGen !== lockGen || Date.now() > until) { stop(); return false; }
      if (!free()) return false;
      stop();
      fn();
      return true;
    };
    if (step()) return;
    if (this._pinLocked || this._lockGen !== lockGen) return;
    this._fcDpT = setInterval(step, this.FC_DP_POLL_MS);
  }

  /* Rule 3, a card with no owner, its payment made: what waits for it, offered now with LATER (the PIN is never asked before a payment
   * for this). What it is, read again now: a pickup made meanwhile leaves nothing to offer. The pieces cannot be checked here before the
   * PIN tap, so no amount is promised (as `fcPickupOffer`, once a card a day unless what was found changed). */
  fcDpStranger(ev) {
    const W = this.fcW ? this.fcW() : null;
    if (!W || (this.offlineNow && this.offlineNow())) return;
    const w = W.cardDropWaiting ? W.cardDropWaiting(ev.card) : null;
    if (!w || !(w.amount > 0)) return;
    const said = (this._fcMayAsked = this._fcMayAsked || {})[ev.card];
    if (said && said.amount === w.amount && Date.now() - said.at < 24 * 3600 * 1000) return;
    this._fcMayAsked[ev.card] = { at: Date.now(), amount: w.amount };
    const unit = w.unit === 'usd' ? 'usd' : 'sat';
    this.fcFamilyScreen('cardDrop', {
      screen: '1e', title: 'MONEY MAY BE WAITING', amount: '',
      words: 'Money may be waiting for this card. Tap it with its PIN to check and put it on.',
      chip: { icon: 'lock', text: 'Only this card can take it.' },
      solid: { label: 'CHECK', go: () => this.fcPickupRun(ev.card, w.amount, unit, w.also, true) },
      plain: { label: 'LATER', go: () => {} },
    });
  }

  /* Rule 1, the owner's phone: MONEY WAITING for one of its cards, ADD IT NOW or LATER. Said once for what was found (again where it
   * changed, or from MY CARDS, `again`); over a card flow or the lock it waits for them; in the till it waits for the till's end. */
  fcDpNotice(ev, again) {
    const W = this.fcW ? this.fcW() : null;
    if (!W || !ev || !ev.card) return;
    if (this.state && this.state.till && this.tillLater) { this.tillLater('dropoff:' + ev.card, () => this.fcDpNotice(ev, again)); return; }
    if ((this.cardFlowBusy && this.cardFlowBusy()) || this._pinLocked) { this.fcDpWhenFree(() => this.fcDpNotice(ev, again)); return; }
    const w = W.cardDropWaiting ? W.cardDropWaiting(ev.card) : null;
    if (!w || !(w.amount > 0)) { this.fcDpNext(); return; }
    const sig = w.unit + ':' + w.amount + ':' + (w.also || []).map((x) => x.unit + x.amount).join(',');
    const said = (this._fcDpSaid = this._fcDpSaid || {});
    if (!again && said[ev.card] === sig) { this.fcDpNext(); return; }
    // (one notice at a time: another card's waits for this one's answer, `fcDpNext`)
    if (this._fcDpUp && this._fcDpUp !== ev.card && this.stageUp && this.stageUp('cardDrop')) {
      this._fcDpQueue = (this._fcDpQueue || []).filter((x) => x.ev.card !== ev.card).concat([{ ev, again }]);
      return;
    }
    said[ev.card] = sig;
    this._fcDpUp = ev.card;
    const unit = w.unit === 'usd' ? 'usd' : 'sat';
    this.fcFamilyScreen('cardDrop', {
      screen: '1e', title: 'MONEY WAITING', amount: this.fcPriceAll(w.amount, unit, w.also),
      words: 'This is waiting for your card. Add it now with the card’s PIN.',
      // (which card: its name, as MY CARDS shows it)
      chip: { icon: 'lock', text: String(this.fcName ? this.fcName(ev.card) : '') },
      solid: { label: 'ADD IT NOW', go: () => { this._fcDpUp = null; this.fcDpOwnerRun(ev.card); } },
      plain: { label: 'LATER', go: () => { this._fcDpUp = null; if (again && typeof again === 'function') again(); else this.fcDpNext(); } },
    });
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
   * screen: its DONE lands there (`paidDismiss` goes to the card's screen where the stack holds it). */
  fcDpLand(key, r, went) {
    const W = this.fcW ? this.fcW() : null;
    let row = null;
    try { row = (W && W.cardsMine ? W.cardsMine() : []).filter((x) => x.key === key)[0] || null; } catch (e) { row = null; }
    const fc = (this.state.fc && this.state.fc.key === key) ? this.state.fc : (row && row.seen && this.myCardFc) ? this.myCardFc(row) : this.state.fc;
    const u = went.unit === 'usd' ? 'usd' : 'sat';
    this._lastFee = 0;
    this._lastPay = null;
    this.setState((p) => ({
      fc, fcFrom: '',
      screen: 'paid', stack: (p.screen === 'flashcard' ? p.stack.concat(['flashcard']) : ['home', 'flashcard']),
      payOut: true, paidSays: 'ON THE CARD', paidTo: 'FOXY CARD', paidPlace: null, paidUnit: u, paidAmount: went.amount,
      paidAsked: 0, paidAskedSats: 0, paidAskOwn: false, paidConvert: false,
      recvResolved: true, recv: Object.assign({}, p.recv, { live: 'in' }),
    }));
    // (the card's screen brought up to date from this tap's read, where it stands)
    if (r && r.card && r.card.key === key) this.fcShow(r.card);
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
  fcDpTileTap(key) {
    if (!this.fcDpTileWarn(key)) return false;
    this.fcDpNotice({ card: key }, () => this.myCardOpen(key, true));
    return true;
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
    if (W.cardDropOwner && W.cardDropOwner(dc.key) === 'mine') return false;
    const tried = this._fcDpTried;
    if (tried && tried.key === dc.key && Date.now() - tried.at < this.FC_DP_TRIED_MS) { this._fcDpTried = null; return false; }
    const cu = e.cardUnit === 'usd' ? 'usd' : (dc.unit === 'usd' ? 'usd' : 'sat');
    const has = Math.max(0, Math.round(Number(e.balance) || 0));
    if (!(need > 0)) return false;
    this._fcDpShort = dc.key;
    this.blockedCard('fc-pickup', { tone: 'warn', title: 'MONEY WAITING', reason: 'Looking for money waiting for this card.', chip: 'You can take the card away.' });
    const lockGen = this._lockGen;
    W.cardDropLook(dc.key).then((w) => w, () => null).then((w) => {
      this._fcDpShort = null;
      if (this.dismissCard) this.dismissCard('fc-pickup');
      if (this._pinLocked || this._lockGen !== lockGen) return;
      // (by the card's dates: one payment spends the pieces of one date, the wallet's `cardDropCovers`)
      const cov = (w && W.cardDropCovers) ? W.cardDropCovers(dc.key, need, cu) : { covers: false, waits: 0 };
      const waits = Math.round(Number(cov.waits) || 0);
      if (!(waits > 0) || !cov.covers || has + waits < need) {
        console.log('[foxy] card: a payment the card is short of; what waits for it ' + (waits > 0 ? 'does not make it enough' : 'is nothing') + ', so nothing is picked up');
        refuse();
        return;
      }
      this.fcAskPin({ subtitle: 'To put ' + this.fcPrice(waits, cu) + ' waiting for this card on it, then pay.', cta: 'NEXT' }, (pin) => {
        const lock2 = this._lockGen;
        const fresh = W.cardHandOffFresh ? W.cardHandOffFresh(dc.key).then(null, () => null) : Promise.resolve(null);
        fresh.then(() => {
          if (this._pinLocked || this._lockGen !== lock2) { pin = ''; console.log('[foxy] card: the app locked while the mint was asked; the pickup tap is not made'); return; }
          this._fcDpTried = { key: dc.key, at: Date.now() };
          this._fcDpNext = dc.key;
          const p = pin;
          pin = '';
          go(p);
        });
      });
    });
    return true;
  }

  // the card the next paying tap puts what waits for on first (`fcDpShort`): once, for that tap alone
  fcDpTake() {
    const k = this._fcDpNext || '';
    this._fcDpNext = null;
    return k;
  }

  /* What a short payment asks of the card in its own unit (`fcDpShort`): the ask in that unit, or the sats where it is a bitcoin card; 0
   * where the payment is asked in another unit, which is then refused as before. */
  fcDpNeed(e, sats, asks) {
    const cu = (e && e.cardUnit === 'usd') ? 'usd' : ((e && e.dropCard && e.dropCard.unit === 'usd') ? 'usd' : 'sat');
    const a = (Array.isArray(asks) ? asks : []).filter((x) => x && x.unit === cu)[0];
    if (a) return Math.max(0, Math.round(Number(a.amount) || 0));
    return cu === 'sat' ? Math.max(0, Math.round(Number(sats) || 0)) : 0;
  }
