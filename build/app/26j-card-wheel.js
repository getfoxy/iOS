  /* ---- a card's set-up: its questions, in order, and their amounts ----------------------------------------------------
   *
   * The owner's set-up of a card (software 1.21 and on, which holds no money without a PIN), in his own order:
   *
   *   CREATE A PIN       the PIN pad every card PIN is typed on (`fcAskPin`), four to eight digits
   *   RE-ENTER PIN       the same again; two that differ start it again
   *   (no CURRENCY)      what the card counts in, its main currency, is not asked (the keeper, 2026-12-03): dollars where the
   *                      card's mint issues dollars (a dollar keyset among its keysets), else bitcoin (`fcSuMainUnit`). Its limits are
   *                      in it, it is shown first, and it is what the PIN alone loads. A card of software 1.23 and on at a mint of
   *                      both is set up as one of both (kept beside the card's row, 08a-flashcard.js `cardHoldNote`): ADD FUNDS asks
   *                      which every time, and the other currency is counted against its limits at the rate
   *   NO PIN AMOUNT      SET AMOUNT for the most one payment may be without the PIN: this phone's own rule, kept on this phone
   *                      (the wallet's `cardSetNoPinTx`); the card has no such figure, and the phone asks for the PIN above it at
   *                      a tap it reads (`cardNeedsPin`)
   *   NO PIN MAXIMUM     SET AMOUNT for the most the card pays without the PIN, until it next visits its holder's phone: the card's own allowance
   *
   * The limit on a payment (MAX PER SECOND) is not asked (the keeper, 2026-11-27): a new card is written with none, 0, which every
   * software the phone sets up (2.3, 3.1, 3.2) takes as no limit and no wait (the card program's `waitsFor`). The owner who wants one
   * sets it in the card's LIMITS (`fcLimitAmount`), on MAX PER SECOND (`fcSpeedOpen`) and its CONFIRMATION, as before.
   *
   * The card holds one limit on a payment, L, which it pays at once, and waits about a second for each further L (software 3.1, the card
   * program's D228: two askings, about 0.95 s on a J3R180, for each limit's worth past the first and no larger first step, so with the payment's
   * own signature, about 1.1 s, as the first second, L = R × 1 s: $10 a second is a limit of $10, $20 about 2 s, $30 about 3 s; on the fastest
   * chip the card can be drained about 5% faster than R, which the keeper accepted on 2026-11-21; 2.3 and 3.0 wait ten askings and then four, about 4.7 s and then 1.9 s. Software 1.25 had a rule like it, on a floor:
   * every payment waits a floor of three askings, about 2.4 s into the tap, then two more, about 1.2 s, for each limit's worth after
   * the first; it has no clock, it counts the phone's askings). So a rate of R a second is L = R (FC_SPEED_SECS, one), and a card's limit is said as L a
   * second wherever it is shown (`fcSpeedText`): $5 a second is a limit of $5. A card before 1.25 waits about three seconds a limit,
   * and what the screens say a payment takes on one is worked out by its software (`fcHoldSecs`).
   *
   * The amounts are typed on the SET AMOUNT screen every amount is typed on (`fcAmount`, flows 'cardSuNoPinTx', 'cardSuNoPin' and 'cardSuTap'),
   * in the card's own money: a dollar card's in dollars and nothing else; a bitcoin card's in dollars first, with the screen's
   * own swap to sats (sats alone where this phone has no price, which is also where the rate is typed rather than chosen). What
   * the card is sent is what it takes, whichever is typed: cents for a dollar card, sats for a bitcoin card.
   *   the tap            one tap writes all of it (`fcSetUpStepsRun`), with Keep holding on the sheet while the card holds
   *
   * The same steps set a card up for somebody else, from SEND > FOXY CARD on a new card (`fcSendSetUp`): the holder types the
   * PIN on this phone, and the words say it is theirs; its main currency is chosen as for the owner's own card, whatever is
   * being sent; and the tap writes no owner and no key of this phone's, then the money under the holder's PIN.
   *
   * The way back is the round back button of the pad and of SET AMOUNT: one step back (from SET AMOUNT, to its question; from
   * NO PIN MAXIMUM, to NO PIN AMOUNT), and from the first, to where the set-up began. A question's card goes when
   * it is tapped beside, and the set-up with it.
   *
   * A card set up for its holder (`other`) is not asked NO PIN AMOUNT: the rule would be kept on this phone, which is not the one the
   * holder's card pays at, so it would hold nowhere; its first amount is NO PIN MAXIMUM, whose back button leaves the set-up.
   *
   * NO PIN AMOUNT comes up filled in at $10.00 (FC_SU_NOPIN_DEFAULT_CENTS) where it is typed in dollars, and NO PIN MAXIMUM, the
   * second amount, at three times what NO PIN AMOUNT was given (FC_SU_NOPIN_TIMES: $30.00 for the default), worked out again
   * whenever NO PIN AMOUNT changes until NO PIN MAXIMUM is typed by hand (`noPinHand`). Each is the figure chosen before where the
   * step is come back to, and the first key typed replaces it (`amountDefault`). A default set in dollars is kept in dollars for a bitcoin card, as a figure typed in dollars is, so that
   * this phone sets the card again when the price has moved.
   *
   * Every entry is kept until the card is written or the set-up is left on purpose, by the round back buttons. The connection is
   * looked at before the tap is asked for (`fcSuRouteThen`): with no route, NO CONNECTION says so, with TRY AGAIN and BACK, and no
   * sheet is opened. A tap that fails, or is cancelled, comes back to the same choice, TRY AGAIN with everything as it was or BACK
   * to the last step to change an entry (`fcSuReturn`), and never to the start. */

  /* The set-up's steps from the first. `o`: { other, unit, run, keepPin } — `other` for a card set up for somebody else (`fcSendSetUp`), `keepPin` for one of those taken up again on a card that keeps its PIN (asked once),
   * `unit` the card's where it is given (else its main currency is chosen, `fcSuUnit`), `run(choice)` what the tap does with { pin, unit, noPin, tapLimit, noPinUsd, tapUsd,
   * noPinTx, noPinTxUsd, noPinTxUnit } (this phone's own set-up when none is given). */
  /* (`key`: the card on the screen as the set-up begins, this phone's own set-up only. A TRY AGAIN after NO CONNECTION writes its
   * entries to that card alone: another card held up is refused, `wrong-card`, and nothing is written to it.) */
  fcSetUpSteps(o) {
    /* (its main currency is the mint's to say, `fcSuMainUnit`: where this phone does not know yet which currencies the mint issues, the
     * set-up does not begin, rather than take bitcoin for a mint that may issue dollars) */
    if (!(o && o.unit) && !this.fcSuMintUnits().length) {
      console.log('[foxy] card: set-up not begun: the mint’s currencies are not known on this phone yet');
      this.toast('Foxy doesn’t know yet which currencies this mint issues. Connect, then set the card up again.', true);
      return;
    }
    const fc = this.state && this.state.fc;
    const key = (!o || !o.other) && fc && fc.key ? String(fc.key) : '';
    this._fcSu = Object.assign({ pin: '', unit: '', noPin: 0, tapLimit: 0, noPinUsd: 0, tapUsd: 0, noPinTx: 0, noPinTxUsd: 0, key }, o || {});
    // (a set-up begun afresh: nothing of an earlier one's is taken up again)
    this._fcSuLast = null;
    this.fcSuPin('');
  }

  fcSuPin(warn) {
    const su = this._fcSu;
    if (!su) return;
    /* A set-up for the holder taken up again on a card that has its record (`keepPin`): the card keeps the PIN it was given, so the
     * holder types it once, as on every card PIN pad. */
    if (su.keepPin) {
      this.fcAskPin({
        title: 'CARD PIN',
        subtitle: 'This card’s set-up was cut short. The person who holds it types their PIN to finish it.',
        warn: warn || '',
        onBack: () => { this._fcSu = null; this.fcNameAgain(); },
      }, (a) => { su.pin = a; this.fcSuUnit(); });
      return;
    }
    this.fcAskPin({
      title: 'CREATE A PIN',
      subtitle: '4 to 8 digits',
      /* (a simple card set up for its holder, software 3.3 and on: its PIN can never be replaced, the keeper 2026-12-04 (card 3.3 candidate
       * 14, D276), so the holder is told to remember it, on CREATE A PIN alone; a card before 3.3 keeps its old rule and is told nothing) */
      hint: this.fcSuPinHint(su),
      warn: warn || '',
      onBack: () => { this._fcSu = null; this.fcNameAgain(); },
    }, (a) => this.fcAskPin({
      title: 'RE-ENTER PIN',
      subtitle: 'Type it again',
      onBack: () => this.fcSuPin(''),
    }, (b) => {
      // (each is held, `fcAskPin`: compared through the one accessor, `fcPinSame`)
      if (!this.fcPinSame(a, b)) { this.fcSuPin('Those did not match. Start again.'); return; }
      su.pin = a;
      this.fcSuUnit();
    }));
  }

  /* The line CREATE A PIN shows under "4 to 8 digits" for a simple card set up for its holder (`other`: SEND > FOXY CARD on a new card, and a
   * till's new card, `tillSetUp`) whose software is 3.3 or later (`info.version`, as the card was read before the set-up): a card with no
   * owner whose PIN can never be replaced, forgotten or not (the keeper, 2026-12-04; card 3.3 candidate 14, D276). '' for any other set-up,
   * this phone's own card (it has an owner), and a card whose software is not known to be 3.3 or later. */
  fcSuPinHint(su) {
    if (!su || !su.other || su.keepPin) return '';
    const v = String((su.info && su.info.version) || '').split('.');
    const major = Number(v[0]) || 0, minor = Number(v[1]) || 0;
    if (!(major > 3 || (major === 3 && minor >= 3))) return '';
    return 'This card isn’t tied to any phone, so its PIN can’t be reset. Remember it.';
  }

  /* The card's main currency, asked of nobody (the keeper, 2026-12-03): `fcSuMainUnit`. The owner's own card of software 1.23 and on
   * at a mint of both is set up as a card of both ('both': a dollar record, ADD FUNDS asking which); a holder's card, set up from SEND,
   * in dollars there. Then the amounts. */
  fcSuUnit() {
    const su = this._fcSu;
    if (!su) return;
    const fc = this.state.fc;
    // (`unit` given where the set-up began, `fcSetUpSteps`'s `o.unit`, is kept: no caller in the app gives one now)
    if (!su.unit) {
      const main = this.fcSuMainUnit();
      // (a card of both only where the mint issues both: at a mint of dollars alone, a dollar card)
      const both = main === 'usd' && this.fcSuMintUnits().indexOf('sat') >= 0;
      su.unit = (both && !su.other && fc && fc.v123) ? 'both' : main;
    }
    this.fcSuNoPin();
  }

  /* A new card's main currency: dollars where this phone's mint, the card's, has a dollar keyset among its active keysets (the wallet's
   * `mintUnits`), else bitcoin. */
  fcSuMainUnit() {
    return this.fcSuMintUnits().indexOf('usd') >= 0 ? 'usd' : 'sat';
  }

  // the currencies this phone's mint issues on its active keysets, as this phone knows them (the wallet's `mintUnits`): [] where it knows none
  fcSuMintUnits() {
    const W = /** @type {any} */ (window).FoxyWallet;
    try { return (W && W.mintUnits) ? (W.mintUnits() || []).slice() : []; } catch (e) { return []; }
  }

  /* The unit the card will hold, for its two amounts: what was chosen, or bitcoin. (BOTH is set up in dollars: dollars.) */
  fcSuUnitNow() {
    const su = this._fcSu;
    return (su && (su.unit === 'usd' || su.unit === 'both')) ? 'usd' : 'sat';
  }

  /* The amounts are asked straight away, with no question first (the design's rule): NO PIN AMOUNT on SET AMOUNT (one payment), then
   * NO PIN MAXIMUM (the card's allowance), then the tap; SKIP under NEXT on each (`fcSuSkip`) sets none. (The rate on MAX PER SECOND,
   * `fcSuTap`, is no longer one of them: the keeper, 2026-11-27, above.) */
  fcSuNoPin() {
    if (!this._fcSu) return;
    // (not for a card set up for its holder: see above)
    if (this._fcSu.other) { this.fcSuAmount('noPin'); return; }
    this.fcSuAmount('noPinTx');
  }

  fcSuNoPinDay() {
    if (!this._fcSu) return;
    this.fcSuAmount('noPin');
  }

  fcSuTap() {
    if (!this._fcSu) return;
    this.fcSuAmount('tap');
  }

  /* SET AMOUNT for one of the three (`which`: 'noPinTx', 'noPin' or 'tap'), in the card's unit, as LIMITS opens it (`fcAmount`): empty, dollars
   * first, NEXT to go on (`fcSuAmountNext`), SKIP for none (`fcSuSkip`), the round back button a step back (`fcSuAmountBack`).
   * Whatever screen the set-up was asked over (the card's own, or SEND's keypad for a card set up for somebody else) is put back as
   * it was when the amount is left either way. */
  FC_SU_FLOWS = { noPinTx: 'cardSuNoPinTx', noPin: 'cardSuNoPin', tap: 'cardSuTap' };
  /* (the limit on a payment is asked as a rate on MAX PER SECOND, `fcSpeedOpen`, where the card's figures can be said in dollars; on
   * SET AMOUNT in sats otherwise, a bitcoin card with no price, and from that screen when its figure is tapped, `other`) */
  fcSuAmount(which, other) {
    const su = this._fcSu;
    if (!su) return;
    const s = this.state;
    if (!su.was) su.was = { screen: s.screen, stack: s.stack, flow: s.flow, amount: s.amount, unit: s.unit };
    su.ask = which;
    // (the rate typed: whether it was reached from MAX PER SECOND, which its back button returns to)
    su.fromSpeed = which === 'tap' && !!other;
    // (at the rate chosen before, where the step is come back to)
    if (which === 'tap' && !other && this.fcSpeedChoosable(this.fcSuUnitNow())) { this.fcSpeedOpen('su', this.fcSuUnitNow(), su.tapRate || this.FC_SPEED_FIRST); return; }
    this.fcAmount(this.FC_SU_FLOWS[which]);
    if (which !== 'tap') this.fcSuPrefill(su, which);
  }

  /* What NO PIN AMOUNT and NO PIN MAXIMUM show before anything is typed: the figure chosen before, where the step is come back to
   * (from the next step's back button), in the unit it was typed in; else $10.00 for NO PIN AMOUNT where dollars are typed. NO PIN
   * MAXIMUM, until it is typed by hand (`noPinHand`), is three times NO PIN AMOUNT (FC_SU_NOPIN_TIMES), in the unit that was given in,
   * or three times the $10.00 where NO PIN AMOUNT was skipped. A bitcoin card with no price types sats, and is given no default (there
   * are no dollars to say it in). Marked the default: the first key typed starts from nothing (19-update-keypad-balance.js, `press`),
   * so $10.00 is not what a 5 is typed after. */
  FC_SU_NOPIN_DEFAULT_CENTS = { noPinTx: 1000 };
  FC_SU_NOPIN_TIMES = 3;
  fcSuPrefill(su, which) {
    const s = this.state;
    const tx = which === 'noPinTx';
    const k = this.FC_SU_NOPIN_TIMES;
    const usdCard = this.fcSuUnitNow() === 'usd';
    // NO PIN MAXIMUM not typed by hand: three times NO PIN AMOUNT, said as it was given
    const derived = !tx && !su.noPinHand;
    const n = tx ? su.noPinTx : derived ? su.noPinTx * k : su.noPin;
    const nUsd = tx ? su.noPinTxUsd : derived ? su.noPinTxUsd * k : su.noPinUsd;
    let amount = '';
    let unit = s.unit;
    if (n > 0) {
      if (usdCard) amount = (n / 100).toFixed(2);
      else if (s.unit === 'USD' && nUsd > 0) amount = Number(nUsd).toFixed(2);
      else { amount = String(Math.round(n)); unit = 'SATS'; }
    } else if (s.unit === 'USD') {
      amount = (this.FC_SU_NOPIN_DEFAULT_CENTS.noPinTx * (tx ? 1 : k) / 100).toFixed(2);
    }
    // (what came up, so that NEXT can tell a figure typed over it from the default taken as it was, `fcSuAmountNext`)
    su.shown = amount ? { which, amount, unit } : null;
    if (amount) this.setState({ amount, unit, amountDefault: true });
  }

  // which of the three SET AMOUNT is asking for, while it is up: 'noPinTx', 'noPin', 'tap', or ''
  fcSuAsking() {
    const s = this.state;
    if (!this._fcSu || s.screen !== 'amount') return '';
    return s.flow === 'cardSuNoPinTx' ? 'noPinTx' : s.flow === 'cardSuNoPin' ? 'noPin' : s.flow === 'cardSuTap' ? 'tap' : '';
  }

  // off SET AMOUNT, to the screen the set-up was asked over
  fcSuLeave() {
    const su = this._fcSu;
    const was = su && su.was;
    if (su) su.was = null;
    if (was) this.setState({ screen: was.screen, stack: was.stack, flow: was.flow, amount: was.amount, unit: was.unit, amountDefault: false });
  }

  /* NEXT: the figure in the card's unit (`fcTyped`: cents for a dollar card, sats for a bitcoin card) and, for a bitcoin card typed in
   * dollars, those dollars (as LIMITS keeps them, `fcAmountNext`); then the next step. Nothing typed is refused, as LIMITS refuses it. */
  /* (the limit on a payment is typed as a rate, so what the card is sent is one second of it: FC_SPEED_SECS) */
  fcSuAmountNext() {
    const su = this._fcSu;
    const which = this.fcSuAsking();
    if (!su || !which) return;
    const amount = this.fcTyped();
    if (!(amount > 0)) { this.toast('Type an amount first.', true); return; }
    const usd = this.fcSuUnitNow() === 'usd' ? 0 : this.state.unit === 'USD' ? Number(this.state.amount) || 0 : 0;
    const k = this.FC_SPEED_SECS;
    // (the rate typed, in dollars a second, for MAX PER SECOND to come up at where the step is come back to)
    if (which === 'tap') { su.tapLimit = amount * k; su.tapUsd = usd * k; su.tapRate = this.fcSuUnitNow() === 'usd' ? amount / 100 : usd; } else if (which === 'noPinTx') { su.noPinTx = amount; su.noPinTxUsd = usd; } else { su.noPin = amount; su.noPinUsd = usd; }
    // (NO PIN MAXIMUM typed by hand, not its default taken as it came up: it no longer follows NO PIN AMOUNT)
    const shown = su.shown;
    if (which === 'noPin' && (!this.state.amountDefault || !shown || shown.which !== 'noPin' || shown.amount !== String(this.state.amount) || shown.unit !== this.state.unit)) su.noPinHand = true;
    this.fcSuLeave();
    // (off NO PIN MAXIMUM, the tap: the rate is not asked at set-up, and the card is written with no limit on a payment)
    if (which === 'noPinTx') this.fcSuNoPinDay(); else this.fcSuGo();
  }

  /* SKIP under NEXT: none of it. No rule on one payment, and on to NO PIN MAXIMUM; no allowance without the PIN, and on to the tap. */
  fcSuSkip(which) {
    const su = this._fcSu;
    const w = which || this.fcSuAsking();
    if (!su || !w) return;
    this.fcSuLeave();
    if (w === 'tap') { su.tapLimit = 0; su.tapUsd = 0; su.tapRate = 0; this.fcSuGo(); } else if (w === 'noPinTx') { su.noPinTx = 0; su.noPinTxUsd = 0; this.fcSuNoPinDay(); } else { su.noPin = 0; su.noPinUsd = 0; su.noPinHand = false; this.fcSuGo(); }
  }

  /* The round back button on SET AMOUNT (01-ui-basics.js, `back`), a step back: off NO PIN AMOUNT, out of the set-up to the screen it
   * was asked over, with nothing written; off NO PIN MAXIMUM,
   * NO PIN AMOUNT; off the rate typed, MAX PER SECOND where it came from there, NO PIN MAXIMUM otherwise. True where it was the set-up's. */
  /* (and on MAX PER SECOND, while the set-up asks it: NO PIN MAXIMUM, `fcSpeedBack`) */
  fcSuAmountBack() {
    if (this._fcSu && this.state.screen === 'fcSpeed' && this.state.fcSpeed && this.state.fcSpeed.mode === 'su') { this.fcSpeedBack(); return true; }
    const which = this.fcSuAsking();
    if (!which) return false;
    const su = this._fcSu;
    if (which === 'noPin' && !su.other) {
      this.fcSuLeave();
      this.fcSuNoPin();
      return true;
    }
    // (the first amount asked: NO PIN AMOUNT, or NO PIN MAXIMUM for a card set up for its holder)
    if (which === 'noPinTx' || which === 'noPin') {
      this.fcSuLeave();
      this._fcSu = null;
      return true;
    }
    if (su.fromSpeed && this.state.fcSpeed && this.state.fcSpeed.mode === 'su') {
      // (SET AMOUNT was opened over MAX PER SECOND, `fcAmount`: off it, back to that screen, at the rate it showed)
      su.fromSpeed = false;
      this.setState(p => ({ screen: 'fcSpeed', stack: p.stack.slice(0, -1),
                            flow: su.was ? su.was.flow : p.flow, amount: su.was ? su.was.amount : p.amount, unit: su.was ? su.was.unit : p.unit }));
      return true;
    }
    this.fcSuLeave();
    this.fcSuNoPinDay();
    return true;
  }

  /* The second amount's words: NO PIN MAXIMUM, asked "in total": the card's allowance has no window of 24 hours on a card set up here. */
  fcSuDayWords() {
    const fc = this.state.fc;
    /* NO PIN MAXIMUM (the keeper's words, 2026-11-08). Every set-up writes the card's no-PIN window off (the wallet's `cardPinLimits`):
     * the allowance is a total that comes back when the card next visits its holder's phone, so the question says so, whatever the
     * card read before its set-up kept. */
    void fc;
    return { title: 'NO PIN MAXIMUM', question: 'What\u2019s the most this card should pay in total before asking for a PIN?' };
  }

  /* The line under the amount on SET AMOUNT for the rate: "It will take N seconds to pay $X." for the limit it makes (one second of
   * what is typed), in the unit it is typed in; '' for the other, and before anything is typed. */
  fcSuAmountLine() {
    if (this.fcSuAsking() !== 'tap') return '';
    return this.fcWaitLine(this.fcTyped() * this.FC_SPEED_SECS, this.fcSuUnitNow(), this.state.unit === 'SATS' ? 'sat' : 'usd');
  }

  /* "It will take 6 seconds to pay $40.00.": what a payment of four limits' worth waits on the card's software (`fcHoldSecs`). A
   * round figure above the limit, so that the line says something. In the unit the figure was chosen in (`as`): "₿ 40,000" for a
   * bitcoin card's limit chosen in sats. */
  FC_WAIT_EXAMPLE = 4;
  fcWaitLine(limit, unit, as) {
    if (!(limit > 0)) return '';
    const units = this.FC_WAIT_EXAMPLE;
    const pay = (unit !== 'usd' && as === 'sat') ? '₿ ' + this.group(Math.round(limit * units)) : this.fcPrice(limit * units, unit);
    return 'It will take ' + this.fcHoldSecs(units) + ' seconds to pay ' + pay + '.';
  }

  /* Whether the card on show is of software 1.25 or later, whose wait is a second a limit (a card not read yet is taken as the
   * newest, as `fcShaped` takes it). */
  fcCard125() {
    const c = this._fcCard;
    const v = String((c && c.info && c.info.version) || '').split('.');
    if (!v[0]) return true;
    return Number(v[0]) > 1 || (Number(v[0]) === 1 && Number(v[1]) >= 25);
  }

  /* How long a payment of `n` limits' worth holds the card, in whole seconds, by the card's software. 2.3 signs a payment within its limit
   * at its first asking (D205: the floor of "not yet" answers is the card's own word, `info.waitFloor`, none now), so it holds the card for
   * the tap's own work alone, about 1.5 s (the read, the pieces' proofs, the PIN, the outputs and the signing: the wallet's
   * CARD_PAY_OWN_MS); over the limit `over` more askings for the first limit's worth past it and `more` for each after (about 0.65 s
   * each): 1.5 + 0.65 × (floor + over + more × (n − 2)), counted down to whole seconds and never under one. (It said a floor of three
   * askings, 3 s, even within the limit, after the card had stopped waiting it: a payment of about 1.5 s was said to take 3.) A card
   * before 1.25 signs a payment within its limit at once and waits about three seconds for each limit's worth after: 3 × (n − 1). */
  /* Software 3.1 (the card program's D228, the keeper's "make the per second limit true"): a payment within the limit is signed at its
   * first asking, about 1.1 s held, and each limit's worth past the first is `waitMore` askings (two, about 0.95 s on a J3R180 on a reader,
   * about a second over a phone's NFC): 1.1 + 0.5 × more × (n − 1), so $20 at $10 a second is about 2 s, $30 about 3 s and $50 about 5 s. */
  FC_HOLD = { base: 1.5, wait: 0.65, eachBefore: 3, signed31: 1.1, wait31: 0.5 };
  fcHoldSecs(n) {
    const k = Math.max(1, Math.round(Number(n) || 0));
    const H = this.FC_HOLD;
    const c = this._fcCard;
    if (c && c.info && c.info.waitHalf) return Math.round(H.signed31 + H.wait31 * this.fcWaitMore() * (k - 1));
    const floor = Math.max(0, Number(c && c.info && c.info.waitFloor) || 0);
    if (this.fcCard125()) return Math.max(1, Math.floor(H.base + H.wait * (floor + (k > 1 ? this.fcWaitOver() + this.fcWaitMore() * (k - 2) : 0))));
    return H.eachBefore * (k - 1);
  }

  /* The end of the questions: the tap, once there is a route (`fcSuRouteThen`). The entries are kept (`_fcSuLast`) until the card is
   * written, so that a tap that fails, or no route, comes back to them (`fcSuReturn`). */
  fcSuGo() {
    const su = this._fcSu;
    if (!su) return;
    const noPinTxUnit = this.fcSuUnitNow();
    this._fcSu = null;
    this._fcSuLast = su;
    const choice = { pin: su.pin, unit: su.unit, noPin: su.noPin, tapLimit: su.tapLimit, noPinUsd: su.noPinUsd, tapUsd: su.tapUsd,
                     noPinTx: su.noPinTx || 0, noPinTxUsd: su.noPinTxUsd || 0, noPinTxUnit, key: su.key || '', su };
    this.fcSuRouteThen(() => {
      if (typeof su.run === 'function') { su.run(choice); return; }
      this.fcSetUpStepsRun(choice);
    });
  }

  /* The set-up's tap needs the mint (its first pieces, the refund key's lock), so the route is looked at before the TAP TO FINISH
   * screen and its sheet are shown, and again as the tap fires (`fcSetUpStepsRun`). A connection on its way is waited for, the
   * few seconds a money step waits (the wallet's `routeSoon`); with none, NO CONNECTION in the wallet's own words (`routeWords`),
   * TRY AGAIN to look again and BACK to the last step, every entry kept, and no sheet opened. `go` runs once the route is open. */
  fcSuRouteThen(go) {
    const W = this.fcW ? this.fcW() : null;
    const open = () => !W || !W.routeOpen || W.routeOpen();
    if (open()) { go(); return; }
    const soon = (W && W.routeSoon && W.routeComing && W.routeComing()) ? W.routeSoon() : Promise.resolve(false);
    Promise.resolve(soon).then(() => {
      if (open()) { go(); return; }
      this.fcSuNoRoute(go);
    }, () => this.fcSuNoRoute(go));
  }

  /* The entries kept for a TRY AGAIN, the card PIN among them, forgotten as Foxy locks or is put away (10-pin.js `pinLock`,
   * 07-history-tokens-mints.js `putAway`): a TRY AGAIN still on the screen then says to start again and writes nothing
   * (`fcSuStale`). Only in this page's memory, never on the disk. */
  /* A set-up still being typed is dropped too, its PIN with it: off its steps to the card's screen (or where the step was asked
   * over), to be begun again. */
  fcSuForget() {
    const su = this._fcSuLast;
    if (su) { su.pin = ''; this._fcSuLast = null; }
    const now = this._fcSu;
    if (!now) return;
    const s = this.state || {};
    const onStep = !!(this.fcSuAsking && this.fcSuAsking()) || (s.screen === 'fcSpeed' && s.fcSpeed && s.fcSpeed.mode === 'su');
    const was = now.was;
    now.pin = '';
    this._fcSu = null;
    if (!onStep) return;
    console.log('[foxy] card: the set-up being typed was closed as Foxy locked');
    if (was) { this.setState({ screen: was.screen, stack: was.stack, flow: was.flow, amount: was.amount, unit: was.unit, amountDefault: false }); return; }
    this.setState(p => {
      const at = (p.stack || []).lastIndexOf('flashcard');
      return { screen: 'flashcard', stack: at >= 0 ? p.stack.slice(0, at) : [], amount: '', amountDefault: false };
    });
  }

  // a choice whose kept entries were forgotten (`fcSuForget`), or another set-up's: said, and nothing is written
  fcSuStale(c) {
    if (!c || !c.su || c.su === this._fcSuLast) return false;
    this.toast('The set-up was closed. Start it again.', true);
    return true;
  }

  // NO CONNECTION, before the tap or from a tap the route went from: TRY AGAIN (the route looked at again, then `go`) and BACK
  fcSuNoRoute(go, said) {
    const W = this.fcW ? this.fcW() : null;
    let words = String(said || '');
    if (!words) { try { words = (W && W.routeWords && W.routeWords()) || ''; } catch (e) { words = ''; } }
    console.log('[foxy] card: the set-up waits for a connection, its entries kept');
    this.haptic && this.haptic('error');
    this.blockedCard('fc-no-route', this.fcSuKeepCard({
      tone: 'warn', title: 'NO CONNECTION',
      reason: words || 'Foxy needs a connection to finish setting up this card.',
      chip: 'Connect, then tap TRY AGAIN. Everything you chose is kept.',
      retry: 'TRY AGAIN', go: () => this.fcSuRouteThen(go),
    }));
  }

  /* A card over the set-up's tap with BACK as its second choice, and the card tapped beside it taken the same way: back to the last
   * step with every entry kept (`fcSuReturn`), never to the start. TRY AGAIN, and any other button the card has, are its own. */
  fcSuKeepCard(spec) {
    let chose = false;
    const mark = (f) => (typeof f === 'function' ? (...a) => { chose = true; return f(...a); } : f);
    const out = Object.assign({}, spec, { go: mark(spec.go), shut: { label: 'BACK', tap: () => { chose = true; this.fcSuReturn(); } } });
    out.onClose = () => setTimeout(() => { if (!chose) this.fcSuReturn(); }, 0);
    return out;
  }

  /* BACK from the set-up's tap: its last step again, NO PIN MAXIMUM at the figure chosen, with every entry as it was. False where there
   * is no set-up to go back to. */
  fcSuReturn() {
    const su = this._fcSuLast;
    if (!su) return false;
    this._fcSuLast = null;
    su.was = null;
    this._fcSu = su;
    this.fcSuNoPinDay();
    return true;
  }

  /* A set-up's figures at the price of the moment they are written. A bitcoin card's figures typed in dollars (`tapUsd`, `noPinUsd`,
   * `noPinTxUsd`) were turned into sats at NEXT, at whatever price this phone had then, which offline is the last one it saw, of any
   * age. Just before the write they are worked out again from those dollars at this phone's own price (`fcRatePrice`, none older
   * than a day); with no such price, null, and nothing is written (`no-price`). Figures typed in sats, and a dollar card's cents,
   * are as typed. */
  /* A dollar card (at a mint of dollars, `fcSuUnit`) given a limit on the card (NO PIN MAXIMUM, or a limit on a payment) is given its
   * rate with it, at this phone's price (the wallet's `cardPinLimits`, `cardFirstSetUp`): a card with a limit and no rate refuses
   * bitcoin, its other currency, in loads and payments alike (the card spec's "Two units on one card", 6A99). With no such price, null,
   * and nothing is written, as for a bitcoin card's dollars. (NO PIN AMOUNT is this phone's own rule, not the card's: no rate for it.) */
  fcSuAtPrice(c) {
    const usd = [c.tapUsd, c.noPinUsd, c.noPinTxUnit === 'usd' ? 0 : c.noPinTxUsd].some((v) => Number(v) > 0);
    const rated = (c.unit === 'usd' || c.unit === 'both') && (Number(c.tapLimit) > 0 || Number(c.noPin) > 0);
    if (!usd && !rated) return c;
    const p = this.fcRatePrice ? this.fcRatePrice() : 0;
    if (!(p > 0)) return null;
    if (!usd) return c;
    const at = (d) => Math.round(Number(d) / p * 1e8);
    const out = Object.assign({}, c);
    if (Number(c.tapUsd) > 0) out.tapLimit = at(c.tapUsd);
    if (Number(c.noPinUsd) > 0) out.noPin = at(c.noPinUsd);
    if (c.noPinTxUnit !== 'usd' && Number(c.noPinTxUsd) > 0) out.noPinTx = at(c.noPinTxUsd);
    return out;
  }

  /* the refusal for a set-up whose limits have no price to be written at, in the wallet's words for it (08a-flashcard.js, `cardNoPrice`);
   * for a dollar card (`c.unit`), the rate its limits need to count bitcoin */
  fcSuNoPrice(c) {
    const dollars = !!c && (c.unit === 'usd' || c.unit === 'both');
    const e = /** @type {any} */ (new Error(dollars
      ? 'This phone has no Bitcoin price, so the card was not set up: its limits need a price to count bitcoin against them. Get online once and try again.'
      : 'This phone has no Bitcoin price, so the card was not set up: a card of bitcoin needs a price for its limits. Get online once and try again.'));
    e.card = 'no-price';
    return e;
  }

  /* The owner's set-up, in one tap: the PIN, the record, the holder's numbers, and this phone as the owner, the card holding while
   * it is claimed (08a-flashcard.js, `cardHoldOn`). */
  fcSetUpStepsRun(typed) {
    const W = this.fcW();
    if (!W || this.fcSuStale(typed)) return;
    /* (the figures at this moment's price: `typed` is kept as chosen, in dollars, for a TRY AGAIN to work them out again) */
    const c = this.fcSuAtPrice(typed);
    const again = () => this.fcSetUpStepsRun(typed);
    if (!c) {
      this.fcFailed(this.fcSuNoPrice(typed), { setUp: true, again, cancelled: () => this.fcSuReturn() });
      return;
    }
    // (and the price: a card of software 1.23 keeps its numbers in cents and is given its rate at it, 08a-flashcard.js `cardSetUpCents`)
    // (`anyCard`: a blank card's set-up, whose PIN is the one being given to whatever card is held up, the wallet's one exception)
    const how = /** @type {any} */ ({ pin: c.pin, anyCard: true, recoverable: true, design: this.FC_SETUP_DESIGN, tapLimit: c.tapLimit, noPin: c.noPin,
                                      tapUsd: c.tapUsd, noPinUsd: c.noPinUsd, price: (this.fcRatePrice ? this.fcRatePrice() : (this.px && this.px()) || 0) });
    /* (a card of 1.23 at a mint of both: a dollar record, and 'both' kept on this phone as `hold`, which the card is never told) */
    if (c.unit) how.unit = c.unit === 'both' ? 'usd' : c.unit;
    if (c.unit === 'both') how.hold = 'both';
    // (the route looked at again as the tap fires: lost since NEXT, it is NO CONNECTION, nothing asked of the card)
    const W2 = /** @type {any} */ (W);
    if (W2.routeOpen && !W2.routeOpen()) { this.fcSuRouteThen(again); return; }
    // (the card the set-up began on, and no other: `wrong-card`)
    if (c.key) how.only = c.key;
    /* (the simple card's first visit, the keeper 2026-12-03: where its printed code's search found money, the set-up and the sign in one
     * hold, `cardSetUpSign`, with the waking film behind the sheet) */
    const sign = this.fcQrSignTap ? this.fcQrSignTap(c.key) : null;
    this.fcTap({ flow: 'setup', film: !!(sign && sign.film) }, (link, on) => { on('writing'); how.onHold = () => on('writing'); return sign ? W.cardSetUpSign(link, how) : W.cardSetUp(link, how); })
      .then((card) => {
        // written: nothing of the set-up is left to come back to
        this._fcSuLast = null;
        this.fcNameSettle(card && card.key);
        this.fcNoPinTxKeep(card && card.key, c);
        this.fcShow(card);
        this.haptic && this.haptic('success');
        // (decision 7: the printed code's mailbox looked in at once, MONEY FOUND where something waits; signed in the same tap: "Tap to load")
        if (this.fcQrAfterSetUpTap) this.fcQrAfterSetUpTap(card, c.pin); else if (this.fcQrAfterSetUp) this.fcQrAfterSetUp(card);
        this.toast(c.unit === 'both' ? 'The card is set up. It holds dollars and bitcoin.' : c.unit === 'usd' ? 'The card is set up. It holds dollars.' : 'The card is set up.');
      }, (e) => this.fcFailed(e, { setUp: true, again, pinAgain: () => this.fcSuPinAgain(typed, (c2) => this.fcSetUpStepsRun(c2)),
                                   cancelled: () => this.fcSuReturn() }));
  }

  /* NO PIN AMOUNT, once the card is set up: this phone's own rule for it, kept on this phone (the wallet's `cardSetNoPinTx`), none where
   * it was skipped. The card is told nothing of it. */
  fcNoPinTxKeep(key, c) {
    const W = this.fcW ? this.fcW() : null;
    if (!key || !c || !W || !W.cardSetNoPinTx) return;
    try { W.cardSetNoPinTx(key, Number(c.noPinTx) || 0, c.noPinTxUnit === 'usd' ? 'usd' : 'sat', Number(c.noPinTxUsd) || 0); } catch (e) { console.warn('[foxy] card: its no PIN amount could not be kept on this phone'); }
  }

  /* TRY AGAIN after the card refused the PIN the set-up's tap was run with (a card that keeps one): the pad once more, and the tap
   * again with the new PIN and everything else as chosen (`c`, the choice `fcSuGo` made), never the same PIN at the card twice. */
  fcSuPinAgain(c, then) {
    this.fcAskPin({ title: 'CARD PIN', subtitle: 'The card refused that PIN. Type it again.' }, (a) => then(Object.assign({}, c, { pin: a })));
  }

  /* ---- MAX PER SECOND -------------------------------------------------------------------------------------------
   *
   * The limit on a payment, asked as how fast the card pays (the design): the figure a second, big, six of them to choose
   * from, and why a card has a limit. A rate R is the limit L = FC_SPEED_SECS × R, one second of it (the card pays L at once and,
   * from software 1.25, waits a second for each further L), sent to the card as every limit is: cents for a dollar card; sats for a bitcoin card, at this
   * phone's price, with the dollars kept so that this phone sets the card again when the price has moved. Asked by the set-up
   * (`mode` 'su', `fcSuAmount`) and by CARD LIMITS (`mode` 'limit', `fcLimitAmount`) for a card that waits for its limit (`paced`);
   * a figure that is none of the six is typed on SET AMOUNT, by tapping the figure (`fcSpeedOther`), where it is a figure a second
   * too. A bitcoin card with no price has nothing to say dollars at, and is asked on SET AMOUNT in sats straight away. */
  FC_SPEED_CHIPS = [1, 2, 5, 10, 25, 50];
  FC_SPEED_SECS = 1;
  FC_SPEED_FIRST = 10;

  // whether a rate in dollars can be turned into a card's limit in `unit`: a dollar card's always, a bitcoin card's where there is a price
  fcSpeedChoosable(unit) {
    return unit === 'usd' || ((this.px && this.px()) || 0) > 0;
  }

  // the limit a rate of `r` dollars a second makes, in `unit`: cents, or sats at this phone's price (0 with none)
  fcSpeedLimit(r, unit) {
    const k = this.FC_SPEED_SECS;
    if (unit === 'usd') return Math.round(r * k * 100);
    const px = (this.px && this.px()) || 0;
    return px > 0 ? Math.round(r * k / px * 1e8) : 0;
  }

  /* A limit `n` in `unit` as the dollars a second it makes: exact for cents, and for the dollars a bitcoin card's limit was set at
   * (`usd`); at this phone's price otherwise; 0 where there is none. */
  fcSpeedDollars(n, unit, usd) {
    const k = this.FC_SPEED_SECS;
    if (!(n > 0)) return 0;
    if (unit === 'usd') return n / 100 / k;
    if (usd > 0) return usd / k;
    const px = (this.px && this.px()) || 0;
    return px > 0 ? (n / 1e8) * px / k : 0;
  }

  // the chip a rate is, within a hundredth of it (a bitcoin card's limit is whole sats, and follows the price), or 0
  fcSpeedChip(r) {
    return this.FC_SPEED_CHIPS.filter((x) => Math.abs(r - x) <= x / 100)[0] || 0;
  }

  /* A limit said as its rate: "$5" where it is a chip, "$1.67" where it is not, "₿100" for a bitcoin card with no dollars to say it in. */
  fcSpeedText(n, unit, usd) {
    const r = this.fcSpeedDollars(n, unit, usd);
    if (r >= 0.005) { const c = this.fcSpeedChip(r); return '$' + (c ? String(c) : this.usd(r)); }
    return '₿' + this.group(Math.round((Number(n) || 0) / this.FC_SPEED_SECS));
  }

  // the dollars this phone set a bitcoin card's limit on a payment at (the wallet's `cardPaceUsd`), or 0
  fcKeptUsd(fc) {
    const W = this.fcW ? this.fcW() : null;
    if (!fc || !fc.key || fc.unit === 'usd' || fc.cents || !W || !W.cardPaceUsd) return 0;
    return Number(W.cardPaceUsd(fc.key)) || 0;
  }

  // whether the card on show waits for its limit on a payment, rather than refusing past it: its limit is a rate
  fcPacedNow() {
    const fc = this.state.fc;
    return !!(fc && fc.tap && fc.tap.paced);
  }

  // the unit a card's limits are kept in: cents for a dollar card and for a card of 1.23 (both its currencies), sats otherwise
  fcLimitKeptUnit(fc) {
    return (fc && (fc.cents || fc.unit === 'usd')) ? 'usd' : 'sat';
  }

  fcSpeedOpen(mode, unit, r) {
    this.setState(p => ({ screen: 'fcSpeed', stack: p.screen === 'fcSpeed' ? p.stack : p.stack.concat([p.screen]),
                          fcSpeed: { mode: mode === 'su' ? 'su' : 'limit', unit: unit === 'usd' ? 'usd' : 'sat', r: Number(r) || this.FC_SPEED_FIRST } }));
  }

  fcSpeedPick(r) {
    this.setState(p => ({ fcSpeed: Object.assign({}, p.fcSpeed, { r }) }));
  }

  // NEXT: the limit the rate makes, to the set-up's tap or to the limit's confirmation
  fcSpeedNext() {
    const fs = this.state.fcSpeed;
    if (!fs) return;
    const limit = this.fcSpeedLimit(fs.r, fs.unit);
    if (!(limit > 0)) { this.toast('Choose an amount first.', true); return; }
    const usd = fs.unit === 'usd' ? 0 : fs.r * this.FC_SPEED_SECS;
    if (fs.mode === 'su') {
      const su = this._fcSu;
      if (!su) return;
      su.tapLimit = limit;
      su.tapUsd = usd;
      su.tapRate = fs.r;
      this.fcSuLeave();
      this.fcSuGo();
      return;
    }
    this.fcLimitConfirm(limit, usd);
  }

  // the figure tapped: another rate, typed on SET AMOUNT (with NO LIMIT under it on LIMITS)
  fcSpeedOther() {
    const fs = this.state.fcSpeed;
    if (!fs) return;
    if (fs.mode === 'su') { this.fcSuAmount('tap', true); return; }
    this.fcAmount('cardLimit');
  }

  // its round back button: the set-up's 24HR LIMIT again, or the card's screen
  fcSpeedBack() {
    const fs = this.state.fcSpeed;
    if (fs && fs.mode === 'su' && this._fcSu) { this.fcSuLeave(); this.fcSuNoPinDay(); return; }
    this.fcLimitCancel();
  }

  // the plain button under NEXT: SKIP in the set-up (no limit, on to the tap), NO LIMIT on LIMITS (the limit removed, its confirmation)
  fcSpeedAlt() {
    const fs = this.state.fcSpeed;
    if (!fs) return;
    if (fs.mode === 'su') { this.fcSuSkip('tap'); return; }
    this.fcLimitConfirm(0);
  }

  /* CONTINUE on a limit's first step (`fcLimitAsk`): the rate, for the limit on a payment of a card that waits for it; SET AMOUNT for
   * any other limit, and for that one where it cannot be said in dollars. */
  fcLimitAmount() {
    // (the no PIN limit: NO PIN AMOUNT first, this phone's rule on one payment, then the card's 24HR LIMIT, `fcLimitTxNext`)
    if (this._fcLimitNoPin) { this.fcLimitTxOpen(); return; }
    if (this._fcLimitTap && this.fcPacedNow() && this.fcSpeedChoosable(this.fcLimitUnit())) {
      const fc = this.state.fc;
      const now = (fc.tap && fc.tap.limited) ? this.fcSpeedChip(this.fcSpeedDollars(fc.tap.limit, this.fcLimitKeptUnit(fc), this.fcKeptUsd(fc))) : 0;
      this.fcSpeedOpen('limit', this.fcLimitUnit(), now || this.FC_SPEED_FIRST);
      return;
    }
    this.fcAmount('cardLimit');
  }

  /* NO PIN AMOUNT from CARD LIMITS' NO PIN LIMIT: SET AMOUNT (flow 'cardLimitTx'), with the figure chosen a moment ago (come back to
   * from 24HR LIMIT), else the rule this phone keeps for the card, filled in, NO LIMIT under NEXT for none; NEXT or NO LIMIT goes on to 24HR LIMIT (the allowance, flow 'cardLimit'), whose back button
   * comes back here. The figure is held (`_fcLimitTxPick`) until the card has taken its allowance, and kept on this phone then
   * (`fcLimitRun`). */
  fcLimitTxOpen() {
    const pick = this._fcLimitTxPick;
    this._fcLimitTxPick = null;
    this.fcAmount('cardLimitTx');
    const fc = this.state.fc;
    const W = this.fcW ? this.fcW() : null;
    const kept = (pick && pick.n > 0) ? pick : (fc && fc.key && W && W.cardNoPinTx) ? W.cardNoPinTx(fc.key) : null;
    if (!kept || kept.unit !== this.fcLimitUnit()) return;
    if (kept.unit === 'usd') this.setState({ amount: (kept.n / 100).toFixed(2), unit: 'USD' });
    else if (this.state.unit === 'USD' && kept.usd > 0) this.setState({ amount: Number(kept.usd).toFixed(2), unit: 'USD' });
    else this.setState({ amount: String(kept.n), unit: 'SATS' });
  }

  // NEXT on NO PIN AMOUNT (`n` in the limit's unit, 0 for NO LIMIT): held, and 24HR LIMIT
  fcLimitTxNext(n, usd) {
    this._fcLimitTxPick = { n: Math.max(0, Math.round(Number(n) || 0)), unit: this.fcLimitUnit(), usd: Math.max(0, Number(usd) || 0) };
    this.fcAmount('cardLimit');
  }

  // the round back button on 24HR LIMIT, from CARD LIMITS: NO PIN AMOUNT again (true where it was that)
  fcLimitTxBack() {
    const s = this.state;
    if (s.screen !== 'amount' || s.flow !== 'cardLimit' || !this._fcLimitNoPin || !this._fcLimitTxPick) return false;
    this.fcLimitTxOpen();
    return true;
  }

  /* ---- CARD LIMITS ------------------------------------------------------------------------------------------------------
   *
   * LIMITS in the card's menu (`fcSetLimit`): the card's picture and a row for each limit its owner can change, with what it is now.
   * PER SECOND LIMIT (PER TAP LIMIT on a card that refuses past its limit rather than waiting) and, on a card with a PIN whose
   * software has it, NO PIN LIMIT. A row opens that limit's own steps (`fcLimitAsk`) from the card's screen; CLOSE and the round
   * back button go back to it. */
  fcLimitsOpen() {
    this.setState(p => ({ screen: 'fcLimits', stack: p.screen === 'fcLimits' ? p.stack : p.stack.concat([p.screen]), open0: false }));
  }

  fcLimitsLeave() {
    if (this.state.screen !== 'fcLimits') return;
    this.setState(p => ({ screen: p.stack.length ? p.stack[p.stack.length - 1] : 'flashcard', stack: p.stack.slice(0, -1) }));
  }

  // the rows: { key, label, sub, value, unit, tap }
  fcLimitRows() {
    const fc = this.state.fc;
    if (!fc) return [];
    const LU = this.fcLimitKeptUnit(fc);
    const whole = (t) => String(t).replace(/\.00$/, '');
    const tap = fc.tap || {};
    const rows = [tap.paced ? {
      key: 'tap', label: 'PER SECOND LIMIT', sub: 'How fast the card can pay',
      value: tap.limited ? this.fcSpeedText(tap.limit, LU, this.fcKeptUsd(fc)) : 'NO LIMIT', unit: tap.limited ? 'per sec' : '',
    } : {
      key: 'tap', label: 'PER TAP LIMIT', sub: 'Most it pays in one tap',
      value: tap.limited ? whole(this.fcPrice(tap.limit, LU)) : 'NO LIMIT', unit: tap.limited ? 'per tap' : '',
    }];
    if (fc.pinSet && fc.noPinKnown && fc.pin !== 'blocked') {
      const n = (fc.noPin && fc.noPin.known && fc.noPin.set) ? Number(fc.noPin.limit) || 0 : 0;
      // (before 1.21 the allowance is a day's; from 1.21 the PIN fills it again)
      rows.push({ key: 'nopin', label: 'NO PIN MAXIMUM', sub: 'Most it pays without a PIN',
        value: n > 0 ? whole(this.fcPrice(n, LU)) : 'NONE', unit: n > 0 ? (fc.pinFirst ? 'per tap' : 'a day') : '' });
    }
    return rows.map((r) => Object.assign(r, { unitShown: !!r.unit, tap: () => this.fcLimitsGo(r.key) }));
  }

  fcLimitsGo(which) {
    this.fcLimitsLeave();
    if (which === 'nopin') {
      this.fcLimitAsk((sats, usd) => {
        const tx = this._fcLimitTxPick;
        this._fcLimitTxPick = null;
        this.fcLimitRun(sats, 'nopin', usd, undefined, undefined, tx);
      }, 'nopin');
    }
    else this.fcLimitAsk((sats, usd, pin) => this.fcLimitRun(sats, true, usd, pin), true);
  }

  /* ---- NAME CARD ----------------------------------------------------------------------------------------------------------
   *
   * The card's name, on this phone only (the wallet's `cardName`, kept on the card's row; the card is told nothing): asked first in the
   * set-up, right after SET UP CARD on the welcome (`fcWelcomeSetUp`), for this phone's card and for one set up for its holder from SEND
   * > FOXY CARD alike; and again from RENAME CARD in the card's menu (`fcRename`), with the name it has filled in. The screen is SEND >
   * TYPE's: the one field, the keyboard up and the field focused on arrival, NEXT under it, grey until something is typed. In the set-up
   * SKIP under NEXT goes on with no name; NEXT goes on with the name, which is kept once the card is set up (`fcNameSettle`). The round
   * back button is the welcome again, or the card's screen from RENAME CARD. A name is cut at FC_NAME_MAX characters and trimmed;
   * a card with none is called what it always was (26f-flashcard.js `fcName`, and FOXY CARD over its screen). */
  FC_NAME_MAX = 24;

  // `mode` 'su' (the set-up's step, `then` its next) or 'rename'; `key` the card's, where it is known
  fcNameOpen(mode, key, then, draft) {
    this._fcNameThen = typeof then === 'function' ? then : null;
    if (mode === 'su') this._fcNameSu = null;
    this.setState(p => ({ screen: 'fcName', stack: p.screen === 'fcName' ? p.stack : p.stack.concat([p.screen]),
                          fcNaming: { mode: mode === 'rename' ? 'rename' : 'su', key: String(key || '') },
                          fcNameDraft: this.fcNameCut(draft || '') }));
  }

  // what may be typed: no more than FC_NAME_MAX characters (as they are seen, not as they are stored)
  fcNameCut(v) {
    return Array.from(String(v || '')).slice(0, this.FC_NAME_MAX).join('');
  }

  // the name as it is kept: trimmed, and cut
  fcNameClean(v) {
    return this.fcNameCut(String(v || '').trim()).trim();
  }

  // the name this phone keeps for a card, or ''
  fcNameKept(key) {
    const W = /** @type {any} */ (window).FoxyWallet;
    return (key && W && typeof W.cardName === 'function') ? String(W.cardName(key) || '') : '';
  }

  fcNameType(e) {
    this.setState({ fcNameDraft: this.fcNameCut(e && e.target ? e.target.value : '') });
  }

  // off NAME CARD, to the screen under it
  fcNameLeave() {
    this._fcNameThen = null;
    this.setState(p => ({ screen: p.stack.length ? p.stack[p.stack.length - 1] : 'flashcard', stack: p.stack.slice(0, -1), fcNaming: null }));
  }

  /* NEXT: with a name only. From RENAME CARD, kept at once and the card's screen again; in the set-up, held for the card being set up
   * and on to its next step. */
  fcNameNext() {
    const n = this.state.fcNaming;
    if (!n || this.state.screen !== 'fcName') return;
    const name = this.fcNameClean(this.state.fcNameDraft);
    if (!name) { this.toast('Type a name first.', true); return; }
    if (n.mode === 'rename') {
      const W = /** @type {any} */ (window).FoxyWallet;
      try { if (W && W.cardSetName) W.cardSetName(n.key, name); } catch (e) { this.toast('The name could not be saved on this phone.', true); return; }
      this.fcNameLeave();
      return;
    }
    this.fcNameGoOn(name);
  }

  // SKIP under NEXT, in the set-up: no name, and on
  fcNameSkip() {
    const n = this.state.fcNaming;
    if (!n || n.mode !== 'su' || this.state.screen !== 'fcName') return;
    this.fcNameGoOn('');
  }

  fcNameGoOn(name) {
    const n = this.state.fcNaming;
    const then = this._fcNameThen;
    this._fcNameSu = { name, key: (n && n.key) || '', then };
    this.fcNameLeave();
    if (then) then();
  }

  // the round back button on NAME CARD (01-ui-basics.js, `back`): the welcome, or the card's screen; true where it was this screen's
  fcNameBack() {
    if (this.state.screen !== 'fcName') return false;
    if (this.state.fcNaming && this.state.fcNaming.mode === 'su') this._fcNameSu = null;
    this.fcNameLeave();
    return true;
  }

  // back off the set-up's first PIN: NAME CARD again, with what was typed there, where the set-up began on it
  fcNameAgain() {
    const su = this._fcNameSu;
    if (!su || typeof su.then !== 'function') return;
    this._fcNameSu = null;
    this.fcNameOpen('su', su.key, su.then, su.name);
  }

  /* The set-up's tap has set the card up: the name typed for it is kept (nothing where SKIP was pressed, or where it was typed for
   * another card). */
  fcNameSettle(key) {
    const su = this._fcNameSu;
    this._fcNameSu = null;
    if (!su || !su.name || !key || (su.key && su.key !== key)) return;
    const W = /** @type {any} */ (window).FoxyWallet;
    try { if (W && W.cardSetName) W.cardSetName(key, su.name); } catch (e) { console.warn('[foxy] card: its name could not be kept on this phone'); }
  }

  // RENAME CARD, in the card's menu, for a card this phone set up or claimed (the wallet's `cardKnownHere`)
  fcRename() {
    const fc = this.state.fc;
    if (!fc || !fc.key) return;
    this.fcNameOpen('rename', fc.key, null, this.fcNameKept(fc.key));
  }

  /* ---- NAME CARD's keyboard ----------------------------------------------------------------------------------------------
   *
   * The keeper (2026-11-23): the field ready and the keyboard up as soon as NAME CARD shows, with no tap. A web view raises its
   * keyboard only for a field focused inside a person's touch, and NAME CARD comes after the touch has ended (the card's sheet, the
   * welcome's SET UP CARD), so the page's field took the focus (`autoFocus`) and no keyboard came. On a phone the field typed into is
   * the phone's own, laid over the page's and drawn as it is (the wallet's `startNameField`, Foxy/Bridge/NameFieldHost.swift), its
   * keyboard up at once; what is typed comes back to the page's field (`fcNameType`, the page's draft stays the one that counts), and
   * RETURN is NEXT. It is laid once the screen has slid in, again wherever the field moves, and taken away when the screen goes or
   * anything is drawn over it: the lock, the connection's gate, a stage, a card (`syncNameField`, asked with `syncPreview`). Where there
   * is no phone (a browser, the suites with no bridge), or the phone would not lay it, the page's own field is focused as before. */
  fcNameRef(el) {
    const W = /** @type {any} */ (window).FoxyWallet;
    const phone = !(this.props && this.props.startStatic) && !!(W && W.nameFieldAvailable && W.nameFieldAvailable());
    if (!phone) { this.autoFocus('fn', el); return; }
    // a turn of the phone, or anything else that sizes the page again, lays it again where the field now is
    if (!this._fnResize && typeof window !== 'undefined' && window.addEventListener) {
      this._fnResize = () => this.syncNameField();
      window.addEventListener('resize', this._fnResize);
    }
    if (el) setTimeout(() => this.syncNameField(), 0);
  }

  // whatever is drawn over the screen, on which the phone's field must not sit
  fcNameCovered() {
    const w = /** @type {any} */ (window);
    const G = w.FoxyGate, R = w.FoxyReceiving, M = w.FoxyMoving;
    const doc = typeof document !== 'undefined' ? document : null;
    return !!(G && G.visible && G.visible()) || !!this._pinLocked || !!this._blockedEl || !!this._takingToken
      || !!(R && R.visible && R.visible()) || !!(M && M.visible && M.visible())
      || !!(doc && (doc.getElementById('foxy-stage') || doc.getElementById('foxy-connecting')));
  }

  syncNameField() {
    const W = /** @type {any} */ (window).FoxyWallet;
    if (!W || !W.startNameField || !W.nameFieldAvailable || !W.nameFieldAvailable() || (this.props && this.props.startStatic)) return;
    const doc = typeof document !== 'undefined' ? document : null;
    const el = this.state.screen === 'fcName' && !this.fcNameCovered() && doc
      ? /** @type {HTMLElement | null} */ (doc.querySelector('[data-foxy-name="1"]')) : null;
    if (!el) { this.fcNameNativeOff(); return; }
    // a screen sliding in is measured where it lands (`syncSlide`)
    const left = (this._slideUntil || 0) - Date.now();
    if (left > 0) { clearTimeout(this._fnWait); this._fnWait = setTimeout(() => this.syncNameField(), left + 20); return; }
    const box = el.closest('[data-foxy-name-box="1"]');
    const r = el.getBoundingClientRect(), b = box ? box.getBoundingClientRect() : null;
    const wide = (typeof window !== 'undefined' && window.innerWidth) || 0;
    if (!b || r.width < 30 || r.left < 0 || (wide && r.left + r.width > wide + 1)) {
      clearTimeout(this._fnWait);
      this._fnWait = setTimeout(() => this.syncNameField(), 120);
      return;
    }
    const key = [r.left, r.top, r.width, r.height, b.left, b.top, b.width, b.height].map(Math.round).join(':');
    if (this._fnOn && this._fnKey === key) return;
    this._fnOn = true;
    this._fnKey = key;
    // counted as typing at once: the phone's keyboard can be told to the page before the phone's answer (`kbTyping`)
    this._fnNative = true;
    el.setAttribute('aria-hidden', 'true');
    el.tabIndex = -1;
    const laid = W.startNameField(el, {
      max: this.FC_NAME_MAX,
      onText: (t) => { if (this.state.screen === 'fcName') this.fcNameType({ target: { value: t } }); },
      onDone: () => this.fcNameNext(),
      /* taken down by the phone: Foxy going to the background (laid again on the way back, `watchWake`, or once the lock is down), or
       * a screen of the phone's coming up over the page (a seed screen, an alert, a sheet): asked again in a moment (`fcNameAgain`) */
      onGone: () => { this._fnOn = false; this._fnKey = ''; this._fnNative = false; this.fcNamePageField(el, false); this.fcNameAgainSoon(); },
      /* Refused (a screen of the phone's up, Foxy away, the page's answer after a stop): the page's own field in reach and focused the
       * first time, and the phone asked again in a moment, so the keyboard comes back on this screen once it may (review 2026-11-23). */
      /* Foxy in front again after a refusal for not being so (the card's sheet, Face ID, Control Center held longer than the
       * tries last): fresh tries, and asked now (REVIEW-b4-paste F3) */
      onAgain: () => { this._fnTries = 0; this._fnKey = ''; clearTimeout(this._fnWait); this.syncNameField(); },
      onRefused: (why) => {
        console.warn('[foxy] name card: the phone kept its own field off (' + why + '); asked again in a moment');
        this._fnOn = false;
        this._fnKey = '';
        this._fnNative = false;
        this.fcNamePageField(el, !this._fnRefusedOnce);
        this._fnRefusedOnce = true;
        this.fcNameAgainSoon();
      },
    });
    if (!laid) { this._fnOn = false; this._fnKey = ''; this._fnNative = false; this.fcNamePageField(el, true); }
    if (this.kbMeasure) this.kbMeasure();
  }

  // the phone asked again for its field in a moment, while NAME CARD is up; a few times a visit, then the page's own field stays
  fcNameAgainSoon() {
    if (this.state.screen !== 'fcName' || (this._fnTries || 0) >= this.FC_NAME_TRIES) return;
    this._fnTries = (this._fnTries || 0) + 1;
    clearTimeout(this._fnWait);
    this._fnWait = setTimeout(() => this.syncNameField(), this.FC_NAME_AGAIN_MS);
  }
  FC_NAME_AGAIN_MS = 800;
  FC_NAME_TRIES = 20;

  // the page's own field back in reach, and focused where `focus` (the phone would not lay its own)
  fcNamePageField(el, focus) {
    if (el) { el.removeAttribute('aria-hidden'); el.removeAttribute('tabindex'); }
    if (focus && el) { this._af_fn = false; this.autoFocus('fn', el); }
    if (this.kbMeasure) this.kbMeasure();
  }

  fcNameNativeOff() {
    clearTimeout(this._fnWait);
    // a new visit to NAME CARD asks afresh
    this._fnTries = 0;
    this._fnRefusedOnce = false;
    if (!this._fnOn) return;
    this._fnOn = false;
    this._fnKey = '';
    this._fnNative = false;
    const W = /** @type {any} */ (window).FoxyWallet;
    if (W && W.stopNameField) W.stopNameField();
    const doc = typeof document !== 'undefined' ? document : null;
    const el = doc && doc.querySelector('[data-foxy-name="1"]');
    if (el) this.fcNamePageField(el, false);
    else if (this.kbMeasure) this.kbMeasure();
  }

  /** @param {RenderContext} c */
  renderCardName(c) {
    const { s, sc } = c;
    const on = sc === 'fcName';
    const n = (on && s.fcNaming) || null;
    const ok = on && !!this.fcNameClean(s.fcNameDraft);
    return {
      isFcName: on,
      fnTitle: n && n.mode === 'rename' ? 'RENAME CARD' : 'NAME CARD',
      fnDraft: on ? String(s.fcNameDraft || '') : '',
      onFnType: (e) => this.fcNameType(e),
      // the field ready and the keyboard up on arrival: the phone's own field over it (`syncNameField`), or, with no phone, the page's focused
      // as the note's and the contacts' search are (19-update-keypad-balance.js `autoFocus`)
      fnFocusRef: this._refFn || (this._refFn = (el) => this.fcNameRef(el)),
      fnSkipShown: !!n && n.mode === 'su',
      fnSkip: () => this.fcNameSkip(),
      fnNext: () => this.fcNameNext(),
      // NEXT, as SEND > TYPE's: the accent once there is a name, grey until then
      fnActSh: ok ? 'inset 0 2px 0 rgba(255,255,255,.4),inset 0 -2px 0 rgba(0,0,0,.16),0 5px 12px rgba(var(--acc-rgb),.3)' : 'none',
      fnSh: ok ? 'inset 0 2px 0 rgba(255,255,255,.4),inset 0 -4px 0 rgba(0,0,0,.16),0 12px 24px rgba(var(--acc-rgb),.34)' : 'none',
      fnAnim: ok ? 'shineLoop 3.4s cubic-bezier(.32,0,.28,1) 3s infinite' : 'none',
      fnBg: ok ? 'var(--acc)' : 'rgba(var(--ink-rgb),.14)',
      fnInk: ok ? CTA_INK(s) : 'rgba(var(--ink-rgb),.4)',
    };
  }

  /* ---- WELCOME TO YOUR FOXY CARD ------------------------------------------------------------------------------------------
   *
   * What a new card is met with, the one way into its set-up: its picture, SET UP CARD and CANCEL, and a line under the title
   * saying where to buy cards (build/markup.html). Drawn over the
   * card's screen for a card read there that this phone can set up (`fcWelcomeCard`; a set-up this phone began for a card's holder is
   * finished by sending it money, and is not offered), and as a screen of its own, 'fcWelcome', for a new card met by SEND > FOXY CARD
   * (`fcWelcomeSend`), whose SET UP CARD sets it up for its holder with the money being sent (`fcSendSetUp`). CANCEL is HOME from the card's
   * screen, and SEND's keypad from SEND. Restoring a lost card is home's MENU's (`fcRestoreLost`). */
  fcWelcomeCard(s) {
    const fc = s && s.fc;
    return !!fc && !fc.setUp && fc.pin !== 'blocked' && !(fc.forHolder && fc.pinSet);
  }

  fcWelcomeSend(sats, unit, alt, info) {
    this.setState(p => ({ screen: 'fcWelcome', stack: p.screen === 'fcWelcome' ? p.stack : p.stack.concat([p.screen]),
                          fcWelcome: { sats, unit, alt: alt || null, info: info || null } }));
  }

  /* SET UP CARD: NAME CARD first (`fcNameOpen`), then the set-up's own steps, for this phone's card or for the holder's. */
  fcWelcomeSetUp() {
    const w = this.state.screen === 'fcWelcome' ? this.state.fcWelcome : null;
    const fc = this.state.fc;
    const key = w ? String((w.info && w.info.key) || '') : String((fc && fc.key) || '');
    this.fcNameOpen('su', key, () => {
      if (w) { this.fcSendSetUp(w.sats, w.unit, w.alt, w.info); return; }
      this.fcSetUp();
    });
  }

  fcWelcomeCancel() {
    this._fcNameSu = null;
    if (this.state.screen === 'fcWelcome') {
      this.setState(p => ({ screen: p.stack.length ? p.stack[p.stack.length - 1] : 'home', stack: p.stack.slice(0, -1), fcWelcome: null }));
      return;
    }
    this.fcGoHome();
  }

  /* ---- the card's picture, turning ----------------------------------------------------------------------------------------
   *
   * On WELCOME TO YOUR FOXY CARD and on the card's own screen (26f-flashcard.js, `renderFlashcard`) the card's picture stands on a
   * turntable (build/markup.html, `data-card-stage="1"`): it turns slowly about its upright axis by itself, a dark back with the Foxy
   * mark coming round behind it, and a finger dragged across it turns it by hand, as the card's page on the site does (half a degree
   * a point dragged, and the turn let go of carries on and slows). While it is held, and for a moment after, it does not turn by
   * itself. Where the phone asks for less motion it never turns by itself, and a finger still turns it, with nothing carried on.
   * One turntable for both screens, and one stage drawn at a time (the welcome over a new card's screen has it, the screen under it
   * not). One loop, started when either screen is drawn (`fcSpinSync`), and only while the card is free to be seen (`fcSpinLive`):
   * the menu, a sheet, a stage or a pad over it, a tap under way or Foxy put away stops it, its touches let go, and it waits
   * without a loop (`fcSpinPark`: what is put on the page or taken off it, and Foxy coming back) to go on from where it stood.
   * Leaving the screen stops it and the wait for good, as does the picture gone from the page for a second. The touches are heard
   * on the document, since the screens' markup binds clicks only. */
  FC_SPIN = { auto: 24, perPx: 0.57, keep: 0.94, rest: 1600, gone: 60 };

  /* The card also turns on three screens drawn over the app as a stage (`#foxy-stage`): TAP TO READ and READING, and the screen a
   * tapped card opens to the site (`fcCardStageHtml`). A stage that holds the turntable is the screen then, whatever the app's own
   * screen is under it. */
  fcSpinStageUp() {
    return typeof document !== 'undefined' && !!document.querySelector('#foxy-stage [data-card-stage="1"]');
  }

  // what is up over that stage, by name, or '': any other fixed element on the page (the PIN pad, a card), as `cardTapOver` has it
  fcSpinOverStage() {
    const lockPad = this._pinLocked ? this._pinEl : null;
    const kids = document.body ? Array.prototype.slice.call(document.body.children) : [];
    for (let i = 0; i < kids.length; i++) {
      const n = /** @type {any} */ (kids[i]);
      if (!n || n === lockPad || n.tagName === 'INPUT' || n.tagName === 'TEXTAREA') continue;
      const id = String(n.id || '');
      if (id === 'foxy-stage' || id === 'dc-root' || id === 'foxy-get-dollars' || id.indexOf('ftg-') === 0) continue;
      if (n.style && n.style.position === 'fixed') return id || 'an overlay';
    }
    return '';
  }

  // whether the turning card is on screen with nothing over it: the welcome or the card's screen, no menu, no lock, no sheet or stage
  fcSpinLive() {
    const s = this.state || {};
    if (typeof document !== 'undefined' && document.hidden) return false;
    // (on a stage's own turntable the tap that stage belongs to is not "over" it; the menu is under it; a lock or another overlay is over it)
    if (this.fcSpinStageUp()) return !this._pinLocked && !this.fcSpinOverStage();
    if (s.screen !== 'fcWelcome' && s.screen !== 'flashcard') return false;
    if (s.open0 || this._pinLocked || (this._fcTaps || 0) > 0) return false;
    return !(this.cardTapOver && this.cardTapOver()) && !(this.cardFlowBusy && this.cardFlowBusy());
  }

  // on every render: the turntable runs where its screen is drawn (`drawn`), and stops for good, the angle forgotten, where not
  fcSpinSync(drawn) {
    if (drawn || this.fcSpinStageUp()) { this.fcSpinOn(); return; }
    if (this._fcSpin && this._fcSpin.stop) this._fcSpin.stop();
    this.fcSpinUnpark();
    this._fcSpinA = 0;
  }

  /* Waiting while something is over the card: no loop, only what wakes it, the page's own top-level elements coming and going
   * (every sheet, stage and pad is one) and Foxy coming back to the front; the menu closing and a tap ending draw the screen again. */
  fcSpinPark() {
    if (this._fcSpinWake || typeof document === 'undefined' || typeof window === 'undefined') return;
    const doc = /** @type {any} */ (document);
    const win = /** @type {any} */ (window);
    const wake = () => this.fcSpinOn();
    const mo = win.MutationObserver && doc.body ? new win.MutationObserver(wake) : null;
    if (mo) mo.observe(doc.body, { childList: true });
    doc.addEventListener('visibilitychange', wake);
    this._fcSpinWake = () => { if (mo) mo.disconnect(); doc.removeEventListener('visibilitychange', wake); this._fcSpinWake = null; };
  }

  fcSpinUnpark() {
    if (this._fcSpinWake) this._fcSpinWake();
  }

  fcSpinOn() {
    // (a static preview, a review page, shows the card still, as such pages run no loops)
    if (this._fcSpin || typeof document === 'undefined' || typeof window === 'undefined' || (this.props && this.props.startStatic)) return;
    const s0 = this.state || {};
    if (s0.screen !== 'fcWelcome' && s0.screen !== 'flashcard' && !this.fcSpinStageUp()) { this.fcSpinUnpark(); return; }
    if (!this.fcSpinLive()) { this.fcSpinPark(); return; }
    this.fcSpinUnpark();
    const doc = /** @type {any} */ (document);
    const win = /** @type {any} */ (window);
    const K = this.FC_SPIN;
    // (it goes on from where it stood when something came over it)
    const sp = /** @type {any} */ ({ a: Number(this._fcSpinA) || 0, vel: 0, drag: null, held: 0, last: Date.now(), miss: 0, stop: null });
    this._fcSpin = sp;
    const still = () => { try { return !!(win.matchMedia && win.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { return false; } };
    const spinEl = () => doc.querySelector('#foxy-stage [data-card-stage="1"] [data-card-spin]') || doc.querySelector('[data-card-stage="1"] [data-card-spin]');
    const paint = () => { const el = spinEl(); if (el) el.style.transform = 'rotateY(' + sp.a.toFixed(2) + 'deg)'; };
    const onStage = (e) => !!(e && e.target && e.target.closest && e.target.closest('[data-card-stage="1"]'));
    const xOf = (e) => Number((e.touches && e.touches[0]) ? e.touches[0].clientX : e.clientX) || 0;
    // (touch events only where there are no pointer events, so that one finger is not heard twice)
    const mine = (e) => !(String(e.type).indexOf('touch') === 0 && win.PointerEvent);
    // (one finger at a time, by its pointer id where there is one: a second finger does not make the card jump)
    const idOf = (e) => (e.pointerId === undefined ? null : e.pointerId);
    const down = (e) => { if (!mine(e) || !onStage(e) || sp.drag) return; sp.drag = { x: xOf(e), id: idOf(e) }; sp.vel = 0; sp.held = Date.now(); };
    const move = (e) => {
      if (!sp.drag || !mine(e) || sp.drag.id !== idOf(e)) return;
      const x = xOf(e);
      const d = (x - sp.drag.x) * K.perPx;
      sp.drag.x = x;
      sp.a += d;
      sp.vel = d;
      sp.held = Date.now();
      this._fcSpinA = sp.a;
      paint();
      if (e.cancelable && String(e.type) === 'touchmove') e.preventDefault();
    };
    const up = (e) => { if (!sp.drag || !mine(e) || sp.drag.id !== idOf(e)) return; sp.drag = null; sp.held = Date.now(); if (still()) sp.vel = 0; };
    const kinds = [['pointerdown', down], ['pointermove', move], ['pointerup', up], ['pointercancel', up],
                   ['touchstart', down], ['touchmove', move], ['touchend', up], ['touchcancel', up]];
    kinds.forEach(([k, f]) => doc.addEventListener(k, f, k === 'touchmove' ? { passive: false } : true));
    const next = (f) => (win.requestAnimationFrame ? win.requestAnimationFrame(f) : setTimeout(f, 16));
    const stop = () => {
      kinds.forEach(([k, f]) => doc.removeEventListener(k, f, k === 'touchmove' ? { passive: false } : true));
      if (this._fcSpin === sp) this._fcSpin = null;
    };
    sp.stop = stop;
    const tick = () => {
      if (this._fcSpin !== sp) return;
      // (something came over the card, or Foxy was put away: the loop ends here, and the card waits where it stood)
      if (!this.fcSpinLive()) { stop(); this.fcSpinOn(); return; }
      const now = Date.now();
      const dt = Math.min(0.05, Math.max(0, (now - sp.last) / 1000));
      sp.last = now;
      if (!spinEl()) { sp.miss += 1; if (sp.miss > K.gone) { stop(); this.fcSpinUnpark(); return; } next(tick); return; }
      sp.miss = 0;
      const was = sp.a;
      if (!sp.drag) {
        if (Math.abs(sp.vel) > 0.02 && !still()) { sp.a += sp.vel; sp.vel *= K.keep; }
        else { sp.vel = 0; if (!still() && now - sp.held > K.rest) sp.a += K.auto * dt; }
      }
      sp.a %= 360;
      this._fcSpinA = sp.a;
      // (painted only when it has turned: under Reduce Motion a card at rest is not drawn again every frame)
      if (sp.a !== was) paint();
      next(tick);
    };
    // (a card that went on from where it stood is drawn there at once)
    if (sp.a) paint();
    next(tick);
  }

  /* The card's picture on its turntable as a string, for the screens drawn over the app as a stage (TAP TO READ, READING, and the
   * screen a tapped card opens to the site): the same stage, turntable, portrait and dark back as the card's own screen
   * (build/markup.html, `data-card-stage`), in the design a card not yet met is shown in. `h` is the card's height as CSS. It turns
   * by itself and by hand (`fcSpinOn`), from the front each time it is put up. */
  fcCardStageHtml(h) {
    const ch = '--ch:' + h;
    return '<div data-card-stage="1" style="' + ch + ';flex:none;position:relative;perspective:1100px">'
      + '<div data-card-spin style="position:relative;transform-style:preserve-3d">'
      + '<div data-card-portrait data-card-design="' + this.FC_SETUP_DESIGN + '" style="' + ch + ';flex:none;position:relative;height:var(--ch);'
      + 'width:calc(var(--ch) * 54 / 85.6);border-radius:calc(var(--ch) * 3.18 / 85.6);overflow:hidden;'
      + 'box-shadow:inset 0 1px 0 rgba(255,255,255,.12),0 2px 0 rgba(255,255,255,.05),0 16px 34px rgba(0,0,0,.6)">'
      + '<div data-card-picture style="position:absolute;inset:0;background:url(img/card-fx1-portrait.jpg) center/cover no-repeat"></div></div>'
      + '<div data-card-back aria-hidden="true" style="position:absolute;left:0;top:0;width:100%;height:100%;box-sizing:border-box;'
      + 'border-radius:calc(var(--ch) * 3.18 / 85.6);background:linear-gradient(150deg,#2E2F32,#121315);'
      + 'box-shadow:inset 0 1px 0 rgba(255,255,255,.12),0 2px 0 rgba(255,255,255,.05),0 16px 34px rgba(0,0,0,.6);'
      + 'transform:rotateY(180deg);backface-visibility:hidden;-webkit-backface-visibility:hidden;display:flex;flex-direction:column;'
      + 'align-items:center;justify-content:center;gap:calc(var(--ch) * .035)">'
      + '<svg viewBox="0 0 236.5 366" style="height:calc(var(--ch) * .2);width:calc(var(--ch) * .129);display:block;opacity:.9">'
      + '<path d="M81.1,364.6c-11.8-3.1-21.4-11.1-26.8-22-5.1-10.1-6-22.6-1.5-33.1l15.3-33,17.8-37.6c.3-.7-.1-1.6-.4-2.1s-1-.9-1.9-.9h-40.8c-9,0-17.4-2.6-24.7-7.9-5-3.6-9.1-8.1-12.3-13.4-5.6-9.4-7.3-21.3-4.3-31.8l4.3-14.8L37.9,56.1c4.3-20.8,21.7-34.8,42.9-34.2,14.7.4,28.3,8.2,35.6,21,5.7,10,6.7,21.9,3.5,32.9l-6.6,22.7-15.4,51.9c-.2.8-.3,1.5.2,2.1s1,1.1,1.9,1.1h53.6c5.7,0,11,1.7,16,4,13.5,6.2,22.4,19.3,23.8,34,.8,8.4-.9,16.3-4.6,23.7l-8.2,17.8-50.5,108.9c-8.4,18.2-29.3,27.9-48.8,22.7Z" fill="#050505"></path><path d="M103,355c-11.8-3.1-21.4-11.1-26.8-22-5.1-10.1-6-22.6-1.5-33.1l15.3-33,17.8-37.6c.3-.7-.1-1.6-.4-2.1s-1-.9-1.9-.9h-40.8c-9,0-17.4-2.6-24.7-7.9-5-3.6-9.1-8.1-12.3-13.4-5.6-9.4-7.3-21.3-4.3-31.8l4.3-14.8L59.7,46.4c4.3-20.8,21.7-34.8,42.9-34.2,14.7.4,28.3,8.2,35.6,21,5.7,10,6.7,21.9,3.5,32.9l-6.6,22.7-15.4,51.9c-.2.8-.3,1.5.2,2.1s1,1.1,1.9,1.1h53.6c5.7,0,11,1.7,16,4,13.5,6.2,22.4,19.3,23.8,34,.8,8.4-.9,16.3-4.6,23.7l-8.2,17.8-50.5,108.9c-8.4,18.2-29.3,27.9-48.8,22.7Z" fill="#5C5C5C"></path><path d="M124.1,342.8c-11.8-3.1-21.4-11.1-26.8-22-5.1-10.1-6-22.6-1.5-33.1l15.3-33,17.8-37.6c.3-.7-.1-1.6-.4-2.1s-1-.9-1.9-.9h-40.8c-9,0-17.4-2.6-24.7-7.9-5-3.6-9.1-8.1-12.3-13.4-5.6-9.4-7.3-21.3-4.3-31.8l4.3-14.8,32.1-112C85.2,13.5,102.6-.5,123.8,0c14.7.4,28.3,8.2,35.6,21,5.7,10,6.7,21.9,3.5,32.9l-6.6,22.7-15.4,51.9c-.2.8-.3,1.5.2,2.1s1,1.1,1.9,1.1h53.6c5.7,0,11,1.7,16,4,13.5,6.2,22.4,19.3,23.8,34,.8,8.4-.9,16.3-4.6,23.7l-8.2,17.8-50.5,108.9c-8.4,18.2-29.3,27.9-48.8,22.7Z" fill="#C9C9C9"></path></svg>'
      + '<div style="font-family:Sora,sans-serif;font-weight:800;font-size:calc(var(--ch) * .06);letter-spacing:.3em;margin-right:-.3em;color:#C9C9C9">FOXY</div>'
      + '</div></div></div>';
  }

  /* The bindings of the three (build/markup.html): the welcome and CARD LIMITS share one block, the card's picture between a title
   * and what can be done (`isFcPanel`); MAX PER SECOND is its own (`isFcSpeed`). And RESTORE CARD, home's RESTORE LOST CARD
   * (`isFcRestore`, 26f-flashcard.js `fcRestoreLost`): CARD LIMITS' back button and title, and a row for each card (`fcLostRows`). */
  /** @param {RenderContext} c */
  renderCardScreens(c) {
    const { s, sc } = c;
    const sendWelcome = sc === 'fcWelcome';
    const welcome = sendWelcome || (sc === 'flashcard' && this.fcWelcomeCard(s));
    const limits = sc === 'fcLimits';
    const fc = (!sendWelcome && s.fc) || null;
    const w = sendWelcome ? (s.fcWelcome || {}) : null;
    const line = w ? ((w.info && w.info.keepPin) ? 'Its set-up was cut short. The person who holds it finishes it here.'
      : 'Set it up for the person who holds it. Then tap it once more to put the money on.')
      : (fc && fc.pin === 'set' && !fc.hasRecord) ? 'Its set-up was cut short. Finish it to put money on it.' : '';
    const fs = sc === 'fcSpeed' ? (s.fcSpeed || null) : null;
    const r = fs ? Number(fs.r) || 0 : 0;
    // (the card turns, by itself and by hand, on the welcome and on the card's own screen: `fcSpinSync`)
    this.fcSpinSync(sendWelcome || sc === 'flashcard');
    return {
      isFcPanel: welcome || limits,
      fpWelcome: welcome,
      fpLimits: limits,
      // (the picture's turntable: on the welcome only; CARD LIMITS' picture stands still)
      fpSpin: welcome ? '1' : '',
      fpPersp: welcome ? '1100px' : 'none',
      // (a new card names no design yet: it is met in the one this phone will give it, upright as on the card's screen)
      fpDesign: welcome && !(fc && fc.design) ? this.FC_SETUP_DESIGN : this.fcDesignOf(fc),
      // (the welcome's picture with more room round it, CARD LIMITS' a little wider for its rows)
      fpGap: welcome ? '40px' : '28px',
      // (the card stands upright: as tall as the welcome leaves room for, and shorter on CARD LIMITS, whose rows sit under it)
      fpCardH: welcome ? 'clamp(200px,calc(100vh - 470px),440px)' : 'clamp(160px,calc(100vh - 560px),300px)',
      fpSide: welcome ? '16px' : '20px',
      fpLine: line,
      fpLineShown: !!line,
      fpSetUp: () => this.fcWelcomeSetUp(),
      fpCancel: () => this.fcWelcomeCancel(),
      fpRows: limits ? this.fcLimitRows() : [],
      fpBack: () => this.fcLimitsLeave(),
      isFcSpeed: !!fs,
      fsFigure: String(r),
      fsChips: !fs ? [] : this.FC_SPEED_CHIPS.map((x) => ({
        label: '$' + x,
        bg: x === r ? 'var(--acc)' : 'var(--surface)',
        edge: x === r ? 'var(--acc)' : 'rgba(var(--ink-rgb),.1)',
        ink: x === r ? '#fff' : 'var(--ink)',
        tap: () => this.fcSpeedPick(x),
      })),
      fsNext: () => this.fcSpeedNext(),
      fsOther: () => this.fcSpeedOther(),
      fsBack: () => this.fcSpeedBack(),
      fsAltLabel: fs && fs.mode === 'su' ? 'SKIP' : 'NO LIMIT',
      fsAlt: () => this.fcSpeedAlt(),
      isFcRestore: sc === 'fcRestore',
      frRows: sc === 'fcRestore' ? this.fcLostRows() : [],
      frBack: () => this.back(),
    };
  }
