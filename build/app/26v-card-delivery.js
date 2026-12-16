
  /* ---- money sent to a card for pickup (the wallet's 08j-card-delivery.js) --------------------------------------------------
   *
   * The send screens are still to be designed; until then the function sits behind the placement chosen for it (card screen > DEPOSIT >
   * SET AMOUNT > where the iOS tap sheet would come up, a screen with TAP CARD NOW or SEND FOR PICKUP), built from the tap family's own
   * screen (`fcFamilyScreen`) and buttons. It is offered on a card's screen as last seen from MY CARDS (the card is not in hand), for
   * the phone that owns the card. A live card's DEPOSIT is as it always was, and on this phone the card's next tap with its PIN puts
   * what was sent on in the same write (the wallet's `cdOwnerTapRows`).
   *
   * On any other phone a read of a card with an owner looks in its boxes once the card is let go; money found is offered with the
   * tap family's screen, PUT IT ON (`fcPickupOffer`), and goes on in a tap with the card's PIN (`fcPickupRun`). MY CARDS' tile and the
   * card's screen say what waits (`fcDropLine`), and the "as of" line says when a pickup proof moved it (`myCardWhen`). */

  /* whether this phone can send the card on show money for pickup: the card's owner, a card not handed on, not locked or blocked; and
   * only where the wallet's switch for it is on (`cardDeliveryOn`, off as Foxy ships: DEPOSIT is then as it always was) */
  fcDropCan(fc) {
    const W = this.fcW ? this.fcW() : null;
    return !!(fc && fc.key && fc.ownedHere === true && !fc.handed && !fc.locked && fc.pin !== 'blocked' && W && typeof W.cardDropSend === 'function'
      && typeof W.cardDeliveryOn === 'function' && W.cardDeliveryOn() === true);
  }

  /* DEPOSIT on a card's screen as last seen: SET AMOUNT in the card's own currency (its record's; one set up here for one currency, that
   * one), with no card read; NEXT then asks how (`fcDropChoice`). */
  fcDropDeposit() {
    const fc = this.state.fc;
    if (!this.fcDropCan(fc)) return;
    this._fcFlowUnit = fc.only || (fc.unit === 'usd' ? 'usd' : 'sat');
    this._fcAddFirst = false;
    this.fcAmount('cardAdd');
  }

  /* DEPOSIT's NEXT on a card's screen as last seen: where the sheet would come up, TAP CARD NOW (the card read first, then the load as
   * ever) or SEND FOR PICKUP. `sats` is the figure in `unit` (cents for dollars). */
  fcDropChoice(sats, unit) {
    const fc = this.state.fc;
    const have = unit === 'usd' ? Math.max(0, Math.round(Number(this.state.balUsdCents) || 0)) : Math.floor(this.balNow().sats || 0);
    if (sats > have) { this.toast('You have ' + this.fcBoth(have, unit) + '.', true); return; }
    this.fcFamilyScreen('cardDrop', {
      screen: '1a', title: 'DEPOSIT', amount: this.fcPrice(sats, unit),
      words: 'Tap the card now, or send it for pickup. It goes on at the card’s next tap with its PIN, at any Foxy, within 7 days.',
      chip: { icon: 'lock', text: 'Only this card can take it. If it isn’t picked up, it comes back to you.' },
      solid: { label: 'TAP CARD NOW', go: () => { this.fcLeaveAmount(); this.fcLiveFirst(() => this.fcAddPin(sats)); } },
      plain: { label: 'SEND FOR PICKUP', go: () => this.fcDropSend(fc && fc.key, sats, unit) },
    });
  }

  fcDropSend(key, sats, unit) {
    const W = this.fcW ? this.fcW() : null;
    if (!W || !key) return;
    // (one send at a time: SEND FOR PICKUP pressed again while this one is on its way sends nothing more, and says so, red team P2-M14)
    if (this._fcDropBusy) { this.toast('Money for this card is still being sent. Nothing more was sent.'); return; }
    /* (this send's own mark, let go when it settles or after FC_DROP_BUSY_MS with no answer, so a send that never answers cannot
     * leave SEND FOR PICKUP doing nothing for good; a send that throws at once settles as one refused) */
    const mine = {};
    this._fcDropBusy = mine;
    const free = () => { clearTimeout(t); if (this._fcDropBusy === mine) this._fcDropBusy = null; };
    const t = setTimeout(free, this.FC_DROP_BUSY_MS || 120000);
    Promise.resolve().then(() => W.cardDropSend(key, sats, { unit })).then((r) => {
      free();
      this.fcLeaveAmount();
      this.toast(this.fcBoth(r.amount, r.unit) + ' sent for pickup. It goes on at the card’s next tap with its PIN.');
      if (this.haptic) this.haptic('success');
      this.setState({});
    }, (e) => {
      free();
      const kind = String((e && e.card) || '');
      /* (the wallet's own mark: a send to this card past the button's two minutes is still on its way, `cdSend`, L4) */
      if (kind === 'sending') { this.toast(String(e.message || 'Money for this card is still being sent. Nothing more was sent.')); return; }
      const words = kind === 'too-many' && e.most > 0
        ? 'That is more than one tap puts on the card. Send up to ' + this.fcBoth(e.most, unit) + ' at a time.'
        : String((e && e.message) || 'That did not work. Nothing was sent.');
      /* (money made but not the way the card takes it: kept here, and back to this phone after its date, `cdSend`; not "Nothing was sent", L4) */
      if (kind === 'misfit-kept') {
        this.fcLeaveAmount();
        this.blockedCard('fc-drop', { tone: 'warn', title: 'KEPT FOR YOU', reason: words, shut: { label: 'OK' } });
        return;
      }
      this.blockedCard('fc-drop', { tone: 'warn', title: 'NOT SENT', reason: words, shut: { label: 'OK' } });
    });
  }

  /* The line for money waiting for pickup on a card: "$20.00 waiting for pickup until 20 Nov", or '' for none; and money that came
   * back in the last week: "$5.00 wasn't picked up and came back to you". */
  fcDropLine(key) {
    const W = this.fcW ? this.fcW() : null;
    const none = { waiting: '', back: '', by: '', due: '', dueAmount: '', dueBy: '', dueNow: false };
    if (!W || !W.cardDropSummary || !key) return none;
    let s = null;
    try { s = W.cardDropSummary(key); } catch (e) { s = null; }
    if (!s) return none;
    const say = (v) => [].concat(v.usd > 0 ? [this.fcPrice(v.usd, 'usd')] : [], v.sat > 0 ? [this.fcPrice(v.sat, 'sat')] : []).join(' and ');
    const w = say(s.waiting), b = say(s.back);
    /* (money whose pickup has closed with nothing seen on the card here: it still shows until it comes back, a day after its date, and
     * from then RESTORE LOST CARD takes it back as well as the next connect does) */
    const d = s.due ? say(s.due) : '';
    const dueNow = !!d && Number(s.dueAt) > 0 && Number(s.dueAt) <= Math.floor(Date.now() / 1000);
    return {
      waiting: w ? w + ' waiting for pickup until ' + this.fcDayShort(s.closes) : '',
      by: w ? this.fcDayShort(s.closes) : '',
      amount: w,
      back: b ? b + ' wasn’t picked up and came back to you' : '',
      due: !d ? '' : dueNow ? d + ' wasn’t picked up. Take it back from RESTORE LOST CARD'
        : d + ' wasn’t picked up. It comes back to you after ' + this.fcDayShort(s.dueAt),
      dueAmount: d, dueBy: d && !dueNow ? this.fcDayShort(s.dueAt) : '', dueNow,
    };
  }

  /* A reader's look found money for the card it just read (the wallet's `_onCardWaiting`): offered with the tap family's screen, as
   * TAP AGAIN is. Never at a till over a sale's own screens, and never while another card flow is going. */
  fcPickupOffer(ev) {
    const W = this.fcW ? this.fcW() : null;
    // (Build 32) the beta reports' `card.pickup`: from the tap that read the card (`seenAt`, with the taps then), to the money on it
    if (ev && ev.seenAt && ev.tapsAt && this.fcDiagBegin) this.fcDiagBegin('pickup', ev.seenAt, ev.tapsAt);
    // (money another phone dropped off for the card, `cardHandOff`, is offered whatever the delivery switch says)
    const on = !!(W && ((W.cardDeliveryOn && W.cardDeliveryOn() === true) || (ev && ev.handoff && W.cardHandOff && W.cardHandOff())));
    // (who may pick it up, and when: the keeper's rules of 2026-11-27, 26y-dropoff-pickup.js `fcDpOffer`; before the busy check, which it waits out)
    if (ev && ev.amount > 0 && on && this.fcDpOffer && this.fcDpOffer(ev)) return;
    if (!ev || !(ev.amount > 0) || this.cardFlowBusy && this.cardFlowBusy() || !on) return;
    // not over a till: offered once it ends (11-cards.js `tillLater`, red team 2026-11-22, POS-H6)
    if (this.state && this.state.till && this.tillLater) { this.tillLater('pickup:' + String(ev.card || ''), () => this.fcPickupOffer(ev)); return; }
    const unit = ev.unit === 'usd' ? 'usd' : 'sat';
    /* (dropped off by another phone, and this phone cannot check the pieces are the card's: no amount promised until the PIN tap checks
     * them, 08j-card-delivery.js `cdHandOffLook`) */
    if (ev.handoff && !ev.checked) {
      // (at most once a card a day, unless what was found changed: anybody who knows the card's key can post to its box)
      const said = (this._fcMayAsked = this._fcMayAsked || {})[ev.card];
      if (said && said.amount === ev.amount && Date.now() - said.at < 24 * 3600 * 1000) return;
      this._fcMayAsked[ev.card] = { at: Date.now(), amount: ev.amount };
      this.fcDpFound({ proved: false, add: () => this.fcPickupRun(ev.card, ev.amount, unit, ev.also, true) });
      return;
    }
    this.fcDpFound({ proved: true, amount: this.fcPriceAll(ev.amount, unit, ev.also), add: () => this.fcPickupRun(ev.card, ev.amount, unit, ev.also) });
  }

  /* The one screen for money found waiting for a card, whoever's phone it is (the keeper, 2026-12-02): MONEY FOUND, the amount, "Waiting to
   * go onto this card.", ADD NOW and ADD LATER. The amount only where every drop of it is proved (`proved`: the owner's phone rebuilt its
   * pieces, or a look checked a delivery); a drop-off only the card's PIN tap can check says "Money may be waiting." and no amount.
   * `chip`: the line under it (the card's name on its owner's phone); `add` and `later`: what the two buttons do. */
  fcDpFound(o) {
    this.fcFamilyScreen('cardDrop', {
      screen: '1e', title: 'MONEY FOUND', amount: o.proved ? String(o.amount || '') : '',
      words: o.words ? String(o.words) : (o.proved ? 'Waiting to go onto this card.' : 'Money may be waiting.'),
      chip: { icon: 'lock', text: o.chip !== undefined ? String(o.chip) : 'Only this card can take it.' },
      solid: { label: 'ADD NOW', go: () => { if (typeof o.add === 'function') o.add(); } },
      plain: { label: 'ADD LATER', go: () => { if (typeof o.later === 'function') o.later(); } },
    });
  }

  // what is waiting or went on, each unit on its own (the wallet never sums sats and cents into one figure): "$1.00 and $0.40 (₿500)"
  fcPriceAll(amount, unit, also) {
    return [this.fcPrice(amount, unit)].concat((also || []).filter((x) => x && x.amount > 0).map((x) => this.fcBoth(x.amount, x.unit))).join(' and ');
  }

  fcPickupRun(key, amount, unit, also, unchecked) {
    const W = this.fcW ? this.fcW() : null;
    if (!W || !W.cardPickup) return;
    const said = unchecked ? '' : this.fcPriceAll(amount, unit, also);
    this.fcAskPin({ subtitle: unchecked ? 'To check it and put it on the card.' : 'To put ' + said + ' on the card.', cta: 'NEXT' }, (pin) => {
      /* The card bound as the PIN is typed (`fcFlowStart`): the wallet writes to that card alone (`only`, 08j-card-delivery.js `cdPickup`).
       * And the lock as the wait below began: the lock coming up in it, or a newer card flow, ends the tap and lets the PIN go, so no
       * card sheet comes up over FOXY IS LOCKED with it (external audit 2026-11-23, B3-H5). */
      const flow = this.fcFlowStart(pin, key);
      const lockGen = this._lockGen;
      // (the mint asked again with no card held, right before the sheet: nothing it has not just said is unspent is written, `cdHandOffFresh`)
      const fresh = (W.cardHandOffFresh && W.cardHandOff && W.cardHandOff()) ? W.cardHandOffFresh(key).then(null, () => null) : Promise.resolve(null);
      fresh.then(() => {
        if (this._pinLocked || this._lockGen !== lockGen || !this.fcFlowLive(flow)) {
          flow.pin = '';
          console.log('[foxy] card: the app locked, or another card flow began, while the mint was asked; the pickup tap is not made');
          return null;
        }
        return this.fcTap({ flow: 'load', amount: said, warm: true }, (link) => W.cardPickup(link, { pin: flow.pin, card: flow.card }));
      }).then((r) => {
        if (r === null) return;
        if (r && r.amount > 0) {
          if (this.fcDiagEnd) this.fcDiagEnd('pickup');
          const two = (r.also || []).some((x) => x && x.amount > 0);
          this.toast(this.fcPriceAll(r.amount, r.unit || unit, r.also) + (two ? ' are' : ' is') + ' on the card.' + (r.left > 0 ? ' More is waiting for its next tap.' : ''));
          if (this.haptic) this.haptic('success');
        } else if (r && r.already) {
          this.toast('That was on the card already.', true);
        } else {
          // (the card would not take it: money that is not this card's. Nothing went on)
          this.toast('That money can’t go on this card. Nothing was put on it.', true);
        }
      // (TRY AGAIN asks as this did: money not checked yet is promised as no amount on the retry's pad either)
      }, (e) => this.fcFailed(e, { again: () => this.fcPickupRun(key, amount, unit, also, unchecked) }));
    });
  }
