  /* ---- FOXY CARD: a card that holds ecash ----------------------------------
   *
   * The screens over the wallet's card functions (build/wallet/08a-flashcard.js
   * and 21a-flashcard.js). These places use them:
   *
   *   the receive screen's CARD button   somebody pays this phone with their
   *                                      card: its PIN on this phone's pad,
   *                                      a tap, paid or not;
   *   a split bill's share screen        the same CARD, for one payer's share
   *                                      of the bill (`payShareByCard`): one
   *                                      share to a tap, and a share the mint
   *                                      has vouched for is ticked and the
   *                                      screen moves on to the next payer;
   *   CARD (home, top left)              a holder's own card: what it holds,
   *                                      money on and off it, its PIN and its
   *                                      limit, and the cards this phone can
   *                                      take back if they are lost.
   *   a card's address, from outside     a card held to the phone raises one
   *                                      address and iOS opens Foxy with it:
   *                                      the same as CARD on home, if it is
   *                                      a moment for it (`cardTapped`);
   *   SEND > FOXY CARD                   money onto any card held to this phone
   *                                      (`fcSendCard`);
   *   RESET (software 1.17)              the first of the row of round buttons
   *                                      under the holder's card (`fcReset`).
   *
   * The daily limit is the most the card signs for in one day. The card keeps
   * its own clock, counts the whole worth of every piece it signs against the
   * day it falls in, and starts the count again by itself when the day is over.
   * A card has none until its owner sets one; only the phone that holds the
   * words the card was set up with, the owner, can set, change or remove it,
   * change the card's PIN, or add funds without the PIN (a card of 2.3; a card of 3.0 takes no load by its owner's grant alone, and its
   * owner's ADD FUNDS asks its PIN first, as anybody's load does: the wallet's `cardWrite`, `fcCardPinFirst`).
   *
   * A card of software 1.15 and on takes its clock from the newest Bitcoin
   * block header it has been shown (build/wallet/08b-block-headers.js): no one
   * can show it a block from a time that has not come, so no terminal can walk
   * its day forward, and a screen of ours says the block its clock reads
   * ("Block #970809", under the title). The phone's own time is only a note the card
   * writes in its log and receipts, and the log shows it beside the block's.
   *
   * Three things here are not this app's to draw. The sheet that slides up
   * while the phone looks for a card is the phone's own, and one line of text
   * on it is ours (`link.say`). The page behind it cannot be touched while it
   * is up. And a card is let go as soon as it has signed: its sheet ends with
   * "Done. See the screen.", and a screen of ours says that the mint is being
   * asked for as long as that takes (the card's part is seconds; the mint's is
   * as long as Tor).
   *
   * A card's PIN is not Foxy's PIN. It is typed on the same pad because that
   * is the pad a person already knows; it is held in a variable for the length
   * of one flow, passed to the card, and never stored.
   *
   * A card of software 1.16 and on need not have one. It is set up with none
   * and asked for none (no pad: SET UP, then the tap), and a PIN can be added
   * to it later (ADD PIN, in CHANGE PIN's place). A card with a PIN has a third limit, the NO
   * PIN LIMIT: how much it signs for in a day without the PIN. At a till the
   * card is tapped first, with no PIN asked for: a card with none, or one
   * whose no PIN limit covers the payment, pays in that tap; any other ends
   * the tap asking for its PIN, and the pad comes up for a second tap. A card
   * of an older software always needs it, and is asked the same way.
   */

  /* A tap, step by step: the line on the phone's sheet. The wallet names the steps as it reaches them; the screen behind
   * the sheet is drawn from where the tap has got to (26h-tap-screen.js), not from these. */
  // the screen's lead over the sheet, in ms: the screen asking for the card (1a) is seen before iOS's sheet comes up
  /* No head start for the screen before the sheet. A phone with its screen on reads a card's tag by itself and offers
   * its banner whenever no card sheet is up, so a card already at the phone in that half second was taken by the
   * system and not by the payment. The sheet is asked for at once; the screen behind it comes up with it. */
  FC_TAP_LEAD = 0;
  // how long after a card was read here the mint's word on change it is owed still asks for one more tap (`fcPickupHeard`)
  FC_PICKUP_ASK_MS = 20000;
  // the most a write waits for the mint's fresh word on money dropped off for a card (08j-card-delivery.js `cdHandOffFresh`)
  FC_FRESH_WAIT_MS = 10000;
  FC_STEPS = {
    hold: 'Tap behind the phone.',
    reading: 'Reading the card',
    signing: 'Keep holding.',
    mint: 'Asking the mint',
    change: 'Putting change back on the card',
    /* The card has signed and been let go, and these are said on our screen alone (`fcTap`'s `on`): there is no sheet. */
    checking: '',
    making: '',
    writing: 'Keep holding.',
    resetting: 'Keep holding.',
    // (the tick's line, the keeper's words of 2026-11-19: the wallet's CARD_TICK_LINE)
    done: 'Done. See the screen.',
  };
  FC_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  /* How near its date a card's own phone starts saying RENEW: a card's money is good for fourteen days, and is renewed with ten
   * left, which is above the week a phone with no route needs left on a piece (the wallet's `cardMargins().offline`), so a card is
   * renewed before such a phone starts refusing it. */
  FC_RENEW_DAYS = 10;
  // the hold the renewal threshold is ten days of (the wallet's CARD_HOLD_DEFAULT)
  FC_HOLD_DAYS = 14;
  // the renewal threshold in seconds: ten of the hold's fourteen days, scaled with a shortened hold (the wallet's `cardHoldSecs`)
  fcRenewSecs() {
    const W = this.fcW ? this.fcW() : null;
    const hold = (W && W.cardHoldSecs) ? Number(W.cardHoldSecs()) || 0 : 0;
    return hold > 0 ? Math.round(hold * this.FC_RENEW_DAYS / this.FC_HOLD_DAYS) : this.FC_RENEW_DAYS * 86400;
  }
  // the hold as a person reads it, in whole days ("Renew it for 14 days"): the wallet's, a day at least for a test build's shorter one
  fcHoldDays() {
    const W = this.fcW ? this.fcW() : null;
    const hold = (W && W.cardHoldSecs) ? Number(W.cardHoldSecs()) || 0 : 0;
    return hold > 0 ? Math.max(1, Math.round(hold / 86400)) : this.FC_HOLD_DAYS;
  }
  /* The owner's own margin before a date, the wallet's (`cardMargins`: a day of the fourteen days (2.3: as any reader's), scaled with a test build's
   * shorter hold): a renewal is not offered closer to the date than that. */
  fcOwnSecs() {
    const W = this.fcW ? this.fcW() : null;
    const m = (W && W.cardMargins) ? W.cardMargins() : null;
    return (m && Number(m.own) > 0) ? Number(m.own) : 600;
  }
  // the longest a payment's confirmation waits for its change to be taken
  FC_HOLD_MS = 150000;
  /* The wait for the mint's word on a card that has signed, which the CHECKING card makes (`fcChecking`) and the screen behind the sheet
   * counts too (26h-tap-screen.js): the first asking this long after the card is let go, then one every FC_CHECK_EVERY_MS, FC_CHECK_ASKS in all.
   * CHECKING until the last has gone unanswered, and STILL CHECKING after it. */
  FC_CHECK_FIRST_MS = 3000;
  FC_CHECK_EVERY_MS = 5000;
  FC_CHECK_ASKS = 12;
  // what a mint's melt quote agreed to at a tap must still have before its expiry, for the card's payment of it (`fcQuoteFresh`)
  FC_QUOTE_LEFT_MS = 75000;
  /* A card at another mint than this phone's pays from there, with this phone at that mint for the tap and the melt (`fcXmGo`). A tap
   * left part way, or a mint that has not answered, keeps it there for the card's flows to finish; after this long with none of them
   * running, it goes home whatever happened (`fcXmStay`). */
  FC_XM_STAY_MS = 200000;
  // how long after a card screen has come down a confirmation waits to be sure the card flow has not gone straight on to its next screen
  FC_END_SETTLE_MS = 300;
  /* Every new card can be taken back.
   *
   * A card set up here names a key of the phone that loaded it, and that phone
   * can take its money back after the pieces' date (fourteen days from when it
   * was put on) if the card is lost or blocked. Set-up asks nothing about it:
   * there is no "like cash" card to choose. This switch is the list that makes
   * that true for a person: the cards this phone loaded are shown on the
   * FOXY CARD screen, with TAKE BACK for any past its date, and the screen
   * with no card on it is opened first, since a lost card cannot be tapped.
   * False hides the list and that screen as they once were
   * (tests/flashcard-screens.js runs both ways); a card is set up recoverable
   * either way. A cash card set up before still reads and pays as what it is. */
  FC_RECOVERABLE = true;

  fcW() {
    const W = window.FoxyWallet;
    return (W && W.cardSession) ? W : null;
  }

  /* A card's name: the one given it on this phone (NAME CARD, 26j-card-wheel.js `fcNameKept`), or, for a card with none, the last four
   * characters of its key, which tell two apart. */
  fcName(key) { return this.fcNameKept(key) || 'CARD ··' + String(key || '').slice(-4).toUpperCase(); }

  /* A card holds one kind of money, bitcoin or dollars, chosen when it is set up (21a-flashcard.js, `cardSetUp`). Every figure
   * below is in the unit it is given: sats where none is named, as every caller from before cards held dollars, and cents for
   * 'usd', said as dollars to the cent with no price in it. A dollar is a dollar. */
  fcSats(n, unit) {
    if (unit === 'usd') return '$ ' + this.usd(Math.round(Number(n) || 0) / 100);
    return '₿' + this.group(Math.round(Number(n) || 0));
  }

  /* An amount for a button or a sentence: dollars where this phone has a
   * price to say them at, the sats where it has not, and the sats too for an
   * amount under half a cent, which in dollars would read as nothing. A dollar card's cents are dollars already. */
  fcPrice(n, unit) {
    if (unit === 'usd') return '$' + this.usd(Math.round(Number(n) || 0) / 100);
    const sats = Math.round(Number(n) || 0);
    const usd = (sats / 1e8) * ((this.px && this.px()) || 0);
    return usd >= 0.005 ? '$' + this.usd(usd) : this.fcSats(sats);
  }

  /* The same with the sats after it: "$1.28 (₿1,499)". A dollar card's has no sats after it: none were asked of it. */
  fcBoth(n, unit) {
    if (unit === 'usd') return this.fcPrice(n, 'usd');
    const sats = Math.round(Number(n) || 0);
    const usd = (sats / 1e8) * ((this.px && this.px()) || 0);
    return usd >= 0.005 ? '$' + this.usd(usd) + ' (' + this.fcSats(sats) + ')' : this.fcSats(sats);
  }

  /* A figure as the screens of two balances write it, "₿ 5,000" or "$ 4.21" (01-ui-basics.js, `unitFigure`): for the words
   * that put the two side by side, where a dollar card is asked for sats. */
  fcFig(n, unit) {
    if (this.unitFigure) return this.unitFigure(n, unit);
    const v = Math.round(Number(n) || 0);
    return unit === 'usd' ? '$ ' + this.usd(v / 100) : '₿ ' + this.group(v);
  }

  // the unit of the card on show: 'usd' for a dollar card, 'sat' for any other (and for none)
  /* (a card of software 1.23: the currency this ADD FUNDS or WITHDRAW is in, where it was asked, `fcFlowUnit`; else its record's) */
  fcUnit() {
    const fc = this.state.fc;
    if (fc && fc.v123 && (this._fcFlowUnit === 'usd' || this._fcFlowUnit === 'sat')) return this._fcFlowUnit;
    return (fc && fc.unit === 'usd') ? 'usd' : 'sat';
  }

  /* What a card holds in one currency: for a card of 1.23 that currency's own balance (`fc.bal`), for any other its balance. */
  fcHeld(fc, unit) {
    if (!fc) return 0;
    if (fc.v123 && fc.bal) return Math.max(0, Math.round(Number(fc.bal[unit === 'usd' ? 'usd' : 'sat']) || 0));
    return Math.max(0, Math.round(Number(fc.balance) || 0));
  }

  /* The price a card's rate is written at (software 1.23, the sats a dollar its sats payments are weighed at): this phone's own, never
   * another phone's (`peerRate`, shown while this phone is offline after an offline payment) and never one older than the wallet trusts
   * (`priceTooOld`); 0 for none, and the wallet then writes no rate where one is needed (`no-price`). */
  fcRatePrice() {
    const peer = (this.peerRate && this.peerRate()) || 0;
    let p = (this.px && this.px()) || 0;
    if (peer > 0 && p === peer) p = (this.state.satUsd ? this.state.satUsd * 1e8 : 0) || Number(this.state.livePrice) || 0;
    const W = this.fcW ? this.fcW() : null;
    const lp = (W && W.lastPrice) ? W.lastPrice() : null;
    if (p > 0 && lp && Number(lp.rate) > 0 && Math.round(Number(lp.rate)) === Math.round(p) && W.priceTooOld && W.priceTooOld(lp.at)) p = 0;
    return p > 0 ? p : 0;
  }

  /* What a card as the wallet read it holds in `unit`: a card of 1.23 that currency's own balance (its `balance` is its record's), any
   * other its balance. */
  fcCardHolds(card, unit) {
    if (!card) return 0;
    if (card.units && card.units[unit === 'usd' ? 'usd' : 'sat']) return Math.max(0, Math.round(Number(card.units[unit === 'usd' ? 'usd' : 'sat'].balance) || 0));
    return Math.max(0, Math.round(Number(card.balance) || 0));
  }

  /* Whether a card holds money in any currency: a card of 1.23 in either of its two (its record's balance may be nothing while it holds
   * the other), any other card its balance. */
  fcAnyMoney(fc) {
    if (!fc) return false;
    if (fc.v123 && fc.bal) return this.fcHeld(fc, 'usd') > 0 || this.fcHeld(fc, 'sat') > 0;
    return Math.round(Number(fc.balance) || 0) > 0;
  }

  /* What all of a card holds, in words: each currency it holds money of, dollars first ("$15.00 and $2.00 (2,000 sats)"); a card of one
   * currency its balance. */
  fcWholeWords(fc) {
    if (!fc) return '';
    if (!(fc.v123 && fc.bal)) return this.fcBoth(fc.balance, fc.unit);
    const each = ['usd', 'sat'].filter((u) => this.fcHeld(fc, u) > 0).map((u) => this.fcBoth(this.fcHeld(fc, u), u));
    return each.length ? each.join(' and ') : this.fcBoth(0, fc.unit);
  }

  /* The figure a tap that takes all of a card is shown with: its record's currency where it holds any, else the other it holds. */
  fcWholeStage(fc) {
    if (!fc) return '';
    if (!(fc.v123 && fc.bal) || this.fcHeld(fc, fc.unit) > 0) return this.stageMoney(fc.balance, fc.unit);
    const other = fc.unit === 'usd' ? 'sat' : 'usd';
    return this.stageMoney(this.fcHeld(fc, other), other);
  }

  /* The unit a card's limit is typed in: the one the card keeps its limits in, its record's (`fc.unit`: cents on a dollar card, sats on
   * any other), whatever it holds now. The card takes a limit as the number it is given, in its own unit, and turns only payments of
   * the other currency at its rate: so a dollar card that holds bitcoin is set in dollars, and a bitcoin card that holds dollars alone
   * in dollars or sats, as a bitcoin card's keypad offers them. A card before 1.23 in its own unit. */
  fcLimitUnit() {
    const fc = this.state.fc;
    if (!(fc && fc.v123)) return this.fcUnit();
    return fc.unit === 'usd' ? 'usd' : 'sat';
  }

  /* A wallet result's figure in its own unit. A card's results say `amount` in the card's unit and keep `sats` for
   * bitcoin, with `sats` 0 for a dollar card (08a-flashcard.js, `cardGot`): read here, so a dollar card's cents are never
   * read as nothing, and never under a sats name. A result from before results said `amount` is read by its sats. */
  fcAmt(x) {
    if (!x) return 0;
    const n = (x.amount !== undefined && x.amount !== null) ? x.amount : x.sats;
    return Math.max(0, Math.round(Number(n) || 0));
  }

  // the unit a wallet result or error is in: its own word for the card's unit, else its own unit, else sats
  fcUnitOf(x) {
    const u = x && (x.cardUnit || x.unit);
    return u === 'usd' ? 'usd' : 'sat';
  }

  /* A piece's date, as a day. Written out here and not left to the phone's
   * region, so the same card reads the same on every phone. */
  fcDay(secs) {
    const d = new Date((Number(secs) || 0) * 1000);
    return d.getDate() + ' ' + this.FC_MONTHS[d.getMonth()] + ' ' + d.getFullYear();
  }

  /* CARD, home's round button at the top left, asks for the card at once: the phone's own sheet
   * comes up with no screen of ours to read first. A card tapped, and the
   * screen is that card. The sheet dismissed, and the person is where they
   * were: there is no screen for no card.
   *
   * Except where cards can be taken back (FC_RECOVERABLE): the screen with
   * no card on it is opened first. It stays when the sheet goes for a swipe or a
   * card's address; for the press of CARD it is left again, and a phone that has
   * never had a card is told what one is (`fcCancelled`). A lost card
   * cannot be tapped: its money is taken back from home's MENU, RESTORE LOST
   * CARD (`fcRestoreLost`), not from this screen. */
  goFlashcard(how) {
    /* Never in the till (26m-till.js): the card's screen has LOAD and SEND on it, which move this phone's money, the very
     * thing the till keeps out of reach. A card tapped to the phone on the till's HISTORY opened it (review u1). */
    if (this.state.till) { console.log('[foxy] card: not in the till'); return; }
    /* The first read of FOXY CARD, pressed on its own (home's CARD button): a sheet dismissed with no card has an answer of its
     * own (`fcCancelled`). A swipe and a card's address (`how` 'swipe', 'tap') are not that press, and a TRY AGAIN or any read
     * inside a flow never comes through here at all. `pushed`: this press put the card's screen on the stack. */
    const own = !how ? { pushed: this.state.screen !== 'flashcard' } : null;
    // a card read on an earlier visit is not shown again: it may be somebody else's, and what it held may have changed
    this._fcCard = null;
    clearInterval(this._fcRollT);
    if (this.state.fcRoll) this.setState({ fcRoll: null });
    if (this.FC_RECOVERABLE) {
      // (from the card's own screen, which a card's address can come to, it is not put on the stack again)
      // (`fcFrom`: from MY CARDS, whose list the card's round button then goes back to, 26u-my-cards.js)
      this.setState(p => ({ fc: null, screen: 'flashcard', stack: p.screen === 'flashcard' ? p.stack : p.stack.concat([p.screen]),
        fcFrom: p.screen === 'flashcard' ? (p.fcFrom || '') : (p.screen === 'switchMint' && p.myCards) ? 'myCards' : '' }));
      this.fcRead(false, own);
      return;
    }
    if (this.state.fc) this.setState({ fc: null });
    this.fcRead(true, own);
  }

  /* The phone's sheet dismissed on the first read of FOXY CARD, with no card held up (`own` from `goFlashcard`; `e`, the error).
   * The empty card screen the read opened is left, so the person is on the screen CARD was pressed on (home). If something else
   * was raised over it meanwhile (a payment arriving), its place in the stack is taken out and nothing more is said. Then:
   *   a dismissal that was not the person's (the sheet timing out, iOS ending it: `e.quiet`)   nothing more;
   *   a phone that has tied a card to itself                                                  nothing more;
   *   a phone that never has                                                                  is shown what a Foxy Card is, with
   *                                                                                           a button to the website.
   * "Has tied a card" is `cardsTied`: a card on file (the row kept for a card this phone set up with a key to take its money
   * back, or claimed), or the lasting mark left when a card answered that it is this phone's. A phone restored from its words has
   * no card file until it sets up or claims a card, and the mark only when a card of its own has been read: until then it is shown
   * the screen. A card only read or loaded leaves neither. */
  fcCancelled(own, e) {
    // (where cards can be taken back the press opened the card's screen; if it is no longer the one showing, something came over it)
    const moved = !!this.FC_RECOVERABLE && this.state.screen !== 'flashcard';
    this.setState(p => {
      if (p.screen === 'flashcard' && own.pushed) return { screen: p.stack.length ? p.stack[p.stack.length - 1] : 'home', stack: p.stack.slice(0, -1), fc: null };
      const at = p.stack.lastIndexOf('flashcard');
      if (this.FC_RECOVERABLE && own.pushed && p.screen !== 'flashcard' && at >= 0) return { stack: p.stack.slice(0, at).concat(p.stack.slice(at + 1)) };
      return {};
    });
    /* A confirmation raised over the card's screen remembers that screen to go back to when it is dismissed (12-receive.js,
     * `announcePayment`): the empty card screen is gone, so it goes back to the one under it. */
    const back = this._returnTo;
    if (own.pushed && back && (back.screen === 'flashcard' || (back.stack || []).indexOf('flashcard') >= 0)) {
      const st = (back.stack || []).slice();
      if (back.screen === 'flashcard') this._returnTo = { screen: st.length ? st[st.length - 1] : 'home', stack: st.slice(0, -1) };
      else { st.splice(st.lastIndexOf('flashcard'), 1); this._returnTo = { screen: back.screen, stack: st }; }
    }
    const W = this.fcW();
    let tied = true;
    try { tied = !!(W && (W.cardsTied ? W.cardsTied() : (W.cardsKnown && Object.keys(W.cardsKnown() || {}).length))); } catch (x) { tied = true; }
    const quiet = !!(e && e.quiet) || moved;
    console.log('[foxy] card: sheet cancelled, ' + (quiet ? 'not by the person' : tied ? 'a card was tied before' : 'no card was ever tied'));
    if (quiet || tied) return;
    this.stageScreen('cardLearn', {
      art: 'cardspin', title: 'FOXY CARD',
      body: 'A Foxy Card holds your ecash. Tap it to another phone to pay, with no phone of your own.',
      above: 'VISIT WEBSITE',
      aboveGo: () => { if (W && W.openCompany) W.openCompany('foxycard'); },
      button: 'DONE',
    });
  }

  /* ---- a card's address, from outside Foxy -----------------------------------
   *
   * A Foxy card answers as an NFC tag that carries one address, the same on every
   * card (https://getfoxy.io/card; Foxy/Flashcard/CardAddress.swift). With the
   * screen on, iOS reads the tag by itself and shows a banner, and a tap on the
   * banner opens Foxy, or brings it forward, with that address. iOS gives no
   * session with the card; it gives the address, and the phone passes on one
   * thing, `FoxyWallet._cardTapped()`: a card was tapped. Nothing of the address
   * comes with it. What is done is what CARD on home does (`goFlashcard`:
   * the screen, the phone's sheet, the card still behind the phone), when it is
   * a moment for that. `cardTapRule` is the one place that says whether it is:
   *
   *   act      the person is at home, or on a screen where nothing is in
   *            progress (CARD_TAP_FREE);
   *   keep     Foxy is locked, or still starting (the launch screens, the
   *            first-run warning, the Tor gate's screens). The request waits
   *            for the person to be in and is acted on then, if that is within
   *            CARD_TAP_KEEP_MS; after that it lapses;
   *   ignore   a payment, an amount being typed, a confirmation, a sending or a
   *            paid screen, a split bill, a card sheet or a card flow, a card
   *            on the screen, or anything else up over it. A card resting behind
   *            the phone must never pull a person out of a payment.
   *
   * A screen is a place to leave only if it is named in CARD_TAP_FREE, so one
   * added later is ignored until somebody decides, and so is anything drawn over
   * the screen that this code does not know. Each outcome is one log line, and
   * none of them says anything of the address.
   *
   * A Cashu Card 2.3 whose tag rotates says more in its address's fragment, and the phone reads it for a route
   * (Foxy/Flashcard/CardTag.swift) and passes that on with the tap, `_cardTapped(kind, key)`: a hint for the first screen
   * and nothing else (`cardTapRouteOf`, `cardTapAct`):
   *
   *   (none)   an older card's plain address, or a fragment that is not one: what it always did, whether or not this
   *            phone owns a card: the card's screen and the phone's sheet (`goFlashcard('tap')`), which reads the card and
   *            shows what it is (a new card's set-up, one of this phone's cards, anybody else's);
   *   new      a card with no owner: the same, which is where its set-up begins;
   *   mine     one of this phone's cards, by its key: that card's screen as last seen, its sheet up (MY CARDS' `myCardOpen`);
   *   other    somebody else's set-up card: SET AMOUNT for a receive, since the person paying is in front of this phone.
   *
   * Nothing is kept or written because of it, and the card read that follows decides everything about money and who
   * owns the card. The lines say nothing of the route or the card. */

  // the screens on which nothing is in progress: a card's address may take the person away from any of them
  // (RESTORE CARD, 'fcRestore', is a list: a take-back under way is its stage, drawn over it)
  CARD_TAP_FREE = ['home', 'history', 'pending', 'contacts', 'txDetail', 'flashcard', 'change', 'fieldLog', 'switchMint', 'fcRestore'];
  // how long a request waits for Foxy to be open before it lapses, and how often it looks again meanwhile
  CARD_TAP_KEEP_MS = 60000;
  CARD_TAP_POLL_MS = 250;

  /* The phone's word that a card was tapped (registered as `FoxyWallet._cardTapped` by bootWallet, once the lock has
   * been decided). Answers true when this page has the request, whatever it then does with it: that is how the phone
   * knows to stop asking. A second request while one waits is the same tap said twice. */
  cardTapped(kind, key) {
    if (this._cardTapAt) {
      console.log('[foxy] card tap: ignored, one is already waiting');
      return true;
    }
    this._cardTapRoute = this.cardTapRouteOf(kind, key);
    this._cardTapAt = Date.now();
    this._cardTapKept = false;
    this.cardTapSettle();
    return true;
  }

  /* The phone's route as this page takes it: { kind, key }, kind '' (the plain address), 'new', 'mine' or 'other', key a card's
   * key for 'mine' only. Anything else the call might carry is the plain address. */
  cardTapRouteOf(kind, key) {
    const k = typeof kind === 'string' ? kind : '';
    if (k === 'new' || k === 'other') return { kind: k, key: '' };
    if (k === 'mine' && typeof key === 'string' && /^0[23][0-9a-f]{64}$/.test(key)) return { kind: k, key };
    return { kind: '', key: '' };
  }

  /* What is true of the screen right now, as plain values for `cardTapRule`. While a screen of the gate's is up the
   * overlays are not looked at, because the gate's own are among them; the request is kept, and looked at again when
   * the gate has gone. */
  cardTapFacts() {
    const s = this.state;
    const G = window.FoxyGate;
    let starting = false;
    try { starting = !!(G && G.visible && G.visible()); } catch (e) { starting = false; }
    return {
      locked: !!this._pinLocked,
      starting,
      screen: String(s.screen || ''),
      // the mint list asked for a transfer's mint, or for the one a card moves to: money, not a list
      transfer: !!s.trStep,
      // (and the till's lists: who its tips go to, and its cashier codes, 26p-till-tips.js)
      // (and every other list the mint list is opened as: WITHDRAW TO, HISTORY's mints, the till's set, a removal's edit, CRD-M9)
      pick: !!s.fcPick || !!s.tillList || !!s.bankPick || !!s.wdPick || !!s.histPick || !!s.tillPick || !!s.mrEdit,
      // the till, which has no card screen whatever screen of its own is up (26m-till.js)
      till: !!s.till,
      over: starting ? '' : this.cardTapOver(),
    };
  }

  /* What is up over the screen, by name, or ''. Nearly everything this app draws over a screen is a fixed element on the
   * body (the PIN pad, the cards, the stage and loading screens, the explainer, the seed screens), so any such element is
   * a reason to leave the person where they are. Not the lock's own pad (that is `locked`), the app itself, the gate, a
   * field that is only there to hold focus, or the list of apps that sell bitcoin, which is only to be read and which
   * a card's tap closes (`cardTapAct`). The one question the template draws over a screen that is free, the one that
   * asks for a backup of the words over home, is named by its flag. */
  cardTapOver() {
    if (this.state.bkAskOpen) return 'the backup question';
    // the help chat, drawn by the template over any screen (26x-help-chat.js)
    if (this.state.hc && this.state.hc.open) return 'the help chat';
    const lockPad = this._pinLocked ? this._pinEl : null;
    const kids = document.body ? Array.prototype.slice.call(document.body.children) : [];
    for (let i = 0; i < kids.length; i++) {
      const n = /** @type {any} */ (kids[i]);
      if (!n || n === lockPad || n.tagName === 'INPUT' || n.tagName === 'TEXTAREA') continue;
      const id = String(n.id || '');
      if (id === 'dc-root' || id === 'foxy-get-dollars' || id.indexOf('ftg-') === 0) continue;
      if (n.style && n.style.position === 'fixed') return id || (n === this._pinEl ? 'a PIN pad' : n === this._blockedEl ? 'a card' : 'an overlay');
    }
    return '';
  }

  /* Act, keep or ignore, for the facts of `cardTapFacts`. What is on screen decides first: a request that finds a
   * payment under the lock is ignored there and then, not kept to be acted on a minute later from wherever the person
   * has got to. */
  cardTapRule(f) {
    // in the till a card's tap takes nobody anywhere: its HISTORY is a free screen everywhere else, and opened the card's (review u1)
    if (f.till || (this.state && this.state.till)) return 'ignore';
    if (f.over) return 'ignore';
    const free = this.CARD_TAP_FREE.indexOf(f.screen) >= 0 && !(f.screen === 'switchMint' && (f.transfer || f.pick));
    if (!free) return 'ignore';
    if (f.locked || f.starting) return 'keep';
    return 'act';
  }

  /* One look at the request: acted on, ignored, or kept and looked at again a moment from now, until it lapses. */
  cardTapSettle() {
    clearTimeout(this._cardTapT);
    this._cardTapT = null;
    const at = this._cardTapAt;
    if (!at) return;
    const f = this.cardTapFacts();
    const say = this.cardTapRule(f);
    if (say === 'keep') {
      if (Date.now() - at >= this.CARD_TAP_KEEP_MS) {
        this._cardTapAt = 0;
        console.log('[foxy] card tap: lapsed, Foxy was not open within ' + Math.round(this.CARD_TAP_KEEP_MS / 1000) + ' s');
        return;
      }
      if (!this._cardTapKept) {
        this._cardTapKept = true;
        console.log('[foxy] card tap: kept until Foxy is open, ' + (f.locked ? 'it is locked' : 'it is starting'));
      }
      this._cardTapT = setTimeout(() => this.cardTapSettle(), this.CARD_TAP_POLL_MS);
      return;
    }
    this._cardTapAt = 0;
    if (say === 'ignore') {
      console.log('[foxy] card tap: ignored, ' + (f.till ? 'the till is open' : f.over ? 'something is up over the screen (' + f.over + ')'
        : 'the screen is ' + f.screen + (f.screen === 'switchMint' && (f.transfer || f.pick) ? ', asking where money moves' : '')));
      return;
    }
    const route = this._cardTapRoute || { kind: '', key: '' };
    this._cardTapRoute = null;
    // one line for every route: the log does not tell a coded tag from a plain one, nor which card
    console.log('[foxy] card tap: acting on it from ' + f.screen
      + (this._cardTapKept ? ', after ' + Math.round((Date.now() - at) / 1000) + ' s kept' : ''));
    this.cardTapAct(route);
  }

  /* What a card's address does when it opens Foxy: a drawer that is open closes, and the tap begins (as the menu's CARD
   * button's tap does, 21-render-values.js `menuTiles`). With a rotating tag's route (`cardTapRouteOf`): one of this
   * phone's cards opens as MY CARDS opens it, where it is on MY CARDS and the card's screen is not already up; somebody
   * else's opens SET AMOUNT. Anything else, and a card this phone does not list or has no record of (as after a restore from
   * the words), is the tap as it always was. */
  cardTapAct(route) {
    if (this.state.open0) this.setState({ open0: false });
    if (this.hideGetDollars) this.hideGetDollars();
    const r = route || { kind: '', key: '' };
    // a card payment: no Bluetooth question over it while it lasts (26d-tap.js `syncTap`)
    if (r.kind === 'other' && this.goReceiveAmount) { this._cardRecv = 1; this.goReceiveAmount(); return; }
    if (r.kind === 'mine' && this.myCardOpen && this.state.screen !== 'flashcard') {
      const W = this.fcW ? this.fcW() : null;
      let listed = false;
      try { listed = !!(W && W.cardsMine && W.cardsMine().some((x) => x.key === r.key && !!x.seen)); } catch (e) { listed = false; }
      if (listed) { this.myCardOpen(r.key); return; }
    }
    /* A card with no owner (`new`): straight on to its set-up once the read has found it one this phone can set up, past WELCOME TO YOUR
     * FOXY CARD (the keeper's rule of 2026-11-19). The read still comes first and decides: the tag's word is not taken for the card. */
    this._fcTagNew = r.kind === 'new' ? Date.now() : 0;
    this.goFlashcard('tap');
  }

  /* The owner's REMOVE on MONEY THIS PHONE CAN'T CHECK (`fcFailed`'s `unchecked-drop`): the card it was said for and the set of pieces it
   * named (`set`), for the WITHDRAW ALL or RESET run again just after it, and for no other card or later run; the wallet holds it to that
   * very set. Taken once. */
  FC_DROP_OK_MS = 120000;
  FC_DROP_BUSY_MS = 120000;
  /** @type {number|undefined} */
  spInvoiceGapMs = undefined;
  fcDropOkFor() {
    const ok = this._fcDropOk;
    const fc = this.state && this.state.fc;
    this._fcDropOk = null;
    if (!ok || !ok.key || !ok.set || !fc || fc.key !== ok.key || Date.now() - ok.at > this.FC_DROP_OK_MS) return undefined;
    return { key: ok.key, set: ok.set };
  }

  // how long after a `new` tag's tap its read may still go straight on to the set-up (`fcTagNewSetUp`)
  FC_TAG_NEW_MS = 90000;
  /* After the read a `new` tag began (`cardTapAct`): where it found a card this phone can set up (`fcWelcomeCard`), the set-up's first
   * step (`fcWelcomeSetUp`: NAME CARD, then the PIN) at once, in place of WELCOME TO YOUR FOXY CARD. Any other card is shown as read. */
  fcTagNewSetUp() {
    const at = Number(this._fcTagNew) || 0;
    this._fcTagNew = 0;
    if (!(at > 0) || Date.now() - at > this.FC_TAG_NEW_MS) return false;
    if (this.state.screen !== 'flashcard' || !this.fcWelcomeCard || !this.fcWelcomeCard(this.state)) return false;
    console.log('[foxy] card tap: a new card, straight on to its set-up');
    this.fcWelcomeSetUp();
    return true;
  }

  /* ---- an arrival, on the first run ------------------------------------------
   *
   * A person without Foxy who taps a card is sent to get it, installs it, and
   * taps the card again: that address opens a Foxy with no wallet yet. The phone
   * keeps it as an arrival (Foxy/Flashcard/CardTapDelivery.swift, `Arrival`: a
   * kind, `card`, and a code, none for a card) and asks the page about it,
   * `FoxyWallet._arrived(kind, code)`, every half second, from before the page
   * has booted until it answers:
   *
   *   keep     the first run is going on (the launch, the warning, the words,
   *            what to hold, the notices over home, the lock): it is kept here
   *            and at the phone, so a page loaded again has it too;
   *   shown    home is reached, with nothing over it, for the first time since
   *            this page loaded: it is opened now (`arrivalOpen`; a card's is
   *            CARD on home, the phone's sheet, and a new card read is WELCOME
   *            TO YOUR FOXY CARD) and forgotten, here and at the phone;
   *   over     home had been reached before it came: the first run was over,
   *            and the phone makes it what it is on any other run (a card's is
   *            a tap, `cardTapped`).
   *
   * Opened only on the phone's question, so the answer and the opening are one
   * step and a page loaded again cannot open it twice. Kept in memory only.
   * Off a first run the phone never asks. A kind this page does not know is
   * `over`; a build adds its kinds by wrapping `arrivalOpen`. */
  ARRIVAL_SETTLE_MS = 1800;   // past walletReady's notices and the question of what to hold (09-melt-paste-switch.js)
  ARRIVAL_POLL_MS = 400;

  arrived(kind, code) {
    const k = String(kind == null ? '' : kind), c = String(code == null ? '' : code);
    if (!/^[a-z]{1,16}$/.test(k) || !/^[0-9A-Za-z]{0,32}$/.test(c)) return 'over';
    if (!this._arrival && this._homeReached) {
      console.log('[foxy] arrival: home was reached before it came');
      return 'over';
    }
    if (!this._arrival) console.log('[foxy] arrival: kept for when home is reached');
    this._arrival = { kind: k, code: c };
    if (!this.arrivalHomeNow()) return 'keep';
    const a = this._arrival;
    this._arrival = null;
    this._homeReached = true;
    if (!this.arrivalOpen(a)) {
      console.log('[foxy] arrival: not a kind this page opens');
      return 'over';
    }
    console.log('[foxy] arrival: home reached, opened');
    return 'shown';
  }

  /* What an arrival opens; false for a kind this page does not know. */
  arrivalOpen(a) {
    if (a && a.kind === 'card') { this.cardTapAct(); return true; }
    return false;
  }

  /* Home, reached: the home screen with nothing over it, past the launch and the lock, the mint answered a moment ago
   * (`walletReady`, whose notices and question of what to hold come in its first second and a half), and nothing still to
   * be asked of what to hold. */
  arrivalHomeNow() {
    const s = this.state || {};
    if (this._pinLocked || s.till || s.open0 || String(s.screen || '') !== 'home') return false;
    let starting = false;
    try { const G = window.FoxyGate; starting = !!(G && G.visible && G.visible()); } catch (e) { starting = false; }
    if (starting) return false;
    if (!this._readyAt || Date.now() - this._readyAt < this.ARRIVAL_SETTLE_MS) return false;
    if (this.holdDue && this.holdDue() && !this._holdGaveUp) return false;
    return this.cardTapOver() === '';
  }

  /* From the boot until home is first reached: whether it has been, so an arrival after that is `over`. */
  arrivalWatch() {
    clearTimeout(this._arrivalT);
    if (this._homeReached) return;
    if (this.arrivalHomeNow()) {
      // (an arrival waiting is opened at the phone's next question, which is never more than half a second away)
      if (!this._arrival) this._homeReached = true;
      if (this._homeReached) return;
    }
    this._arrivalT = setTimeout(() => this.arrivalWatch(), this.ARRIVAL_POLL_MS);
  }

  /* ---- one tap ------------------------------------------------------------
   *
   * `o`: amount (a heading under the title) and body, for the screen behind
   * the sheet, and `warm`, for a tap that goes on to the mint (the road to it
   * is opened as the sheet opens). `fn(link, on)` is what to do with the card;
   * `on(step)` moves both screens on, and after the card is let go
   * (`link.released`) only ours. Resolves and rejects as `fn` does, with our
   * screen down either way. */
  fcTap(o, fn) {
    const W = this.fcW();
    if (!W) return Promise.reject(new Error('The wallet is not ready.'));
    /* Never under FOXY IS LOCKED, nor with Foxy put away: a step of a card flow that comes back by itself (a sheet asked again after a
     * pause) opened the phone's sheet over the lock and finished with whatever card was held to it (neon audit FOXY-HIGH-14). One
     * place for every tap: it ends as a sheet that timed out with no card read (`quiet`), so each flow says what it says then, once
     * the app is unlocked, and no PIN goes to any card. */
    if (this._pinLocked || this._putAway) {
      console.log('[foxy] card: ' + (this._pinLocked ? 'Foxy is locked' : 'Foxy is put away') + '; no card is asked for');
      return Promise.reject(Object.assign(new Error('No card was tapped.'), { card: 'cancelled', quiet: true, locked: true }));
    }
    /* `o.pinGen`: the lock's number as the PIN this tap sends was typed (`fcPinStale`). A lock since, and no card is asked for; and it is
     * asked again as the card is found, before anything goes to it (review of b30/card-pin-till, M1 and L1). Kept as the last tap's, for
     * NOT ON THE CARD YET to hold that PIN under (`fcNotYet`). */
    const pinGen = (o && o.pinGen !== undefined && o.pinGen !== null) ? o.pinGen : this.fcPinGen();
    this._fcTapPinGen = pinGen;
    if (this.fcPinStale(pinGen)) {
      console.log('[foxy] card: the app locked after the PIN was typed; no card is asked for');
      return Promise.reject(Object.assign(new Error('No card was tapped.'), { card: 'cancelled', quiet: true, locked: true }));
    }
    // a tap is in progress from here until it settles, whatever is on the screen meanwhile (`cardFlowBusy`)
    this._fcTaps = (this._fcTaps || 0) + 1;
    // (the card's picture, which does not turn under a tap, goes on turning once the tap is over and nothing else is up: 26j-card-wheel.js)
    const free = () => { this._fcTaps = Math.max(0, (this._fcTaps || 1) - 1); if (this.fcSpinOn) this.fcSpinOn(); };
    /* The tap that follows the PIN pad (the last sheet ended asking for it) asks for the card again (1a), on the screen
     * the last tap left up (26h-tap-screen.js). */
    const was = document.getElementById('foxy-stage');
    const afterPin = !!(was && was.getAttribute('data-stage') === 'card' && was.getAttribute('data-look') === 'pin');
    this._fcTapO = Object.assign({}, o || {});
    delete this._fcTapO.t;
    if (afterPin) this._fcTapO.pinAgain = true;
    // this tap's own options, for what its screen saw (a later tap, or a pause that stands in for one, puts others in their place)
    const tapO = this._fcTapO;
    this.fcStage('hold');
    // one line for the whole tap, written as it settles (26v-card-tap-log.js)
    if (this.fcTapLogBegin) this.fcTapLogBegin(o);
    /* What the phone's own link says is happening, as it says it: the card found, the card lost. The sheet's lines are
     * ours already, and the screen behind it does not repeat them. */
    if (W.onCard) W.onCard((ev) => { if (this.fcTapLogEvent) this.fcTapLogEvent(ev); this.fcTapEvent(ev); });
    /* The screen comes down with the tap, except when the sheet ended asking for the PIN: it stays up under the pad, and
     * the tap that follows takes it up again. */
    const over = (pinNeeded) => {
      if (W.onCard) W.onCard(null);
      if (pinNeeded) this.fcTapPin(); else this.hideStage('card');
      // a screen CLOSE took down: nothing of this tap's is left to time out (`fcTapClose`)
      if (tapO.t && tapO.t.closed && !this.stageUp()) { clearTimeout(this._stageT); this._stageT = null; }
    };
    /* The screen and the sheet together. The sheet could follow the screen by FC_TAP_LEAD, and did by half a second
     * so that the screen asking for the card was seen first; with a tag on the card, that half second was one in which the system
     * read the card and raised its banner. The lead is nothing now, and a lead that is set is still honoured. */
    const lead = Math.max(0, Number(this.FC_TAP_LEAD) || 0);
    // with no lead the sheet is asked for in this very turn
    const after = (start) => (lead > 0 ? new Promise((go) => setTimeout(go, lead)).then(start) : start());
    // (the waking film behind the sheet, for the set-up + sign tap: screen only, nothing of the card's waits on it, 26h-tap-anim.js)
    if (o && o.film) this.fcAnimHook('fcWakeFilmOn');
    return after(() => W.cardSession((o && o.sheet) || this.FC_STEPS.hold, (link) => {
      const on = (step, info) => {
        if (this.fcTapLogStep) this.fcTapLogStep(step, info, link);
        // (a card held for its change in this tap: noted before the screen is drawn, `fcHoldStep`)
        this.fcHoldStep(step, info);
        const line = this.FC_STEPS[step];
        if (line === undefined) return;
        // the bar behind the sheet moves with the card's work (26h-tap-screen.js, `fcTapBar`)
        this.fcTapBarStep(step);
        // the card has been let go and the sheet is gone: nothing to say on it, and "remove the card" has been said
        if (link.released && step === 'done') return;
        // a card that says which design it is (a till does not know until it has read it)
        if (info && Object.prototype.hasOwnProperty.call(info, 'design')) this.fcTapSeen(info.design);
        // the card let go: whether change comes back to it, which the animation behind the sheet goes by (26h-tap-anim.js)
        if ((step === 'checking' || step === 'mint') && info && Object.prototype.hasOwnProperty.call(info, 'change')) this.fcAnimHook('fcAnimReleased', !!info.change);
        // a step of the card's own work means it is in the field, whether or not the phone has said so
        if (this.FC_TAP_CONTACT[step]) this.fcContact();
        /* 'checking' and 'making' are said whether or not the sheet is still up: with it kept for the change the card is
         * still there, and the screen is told it is (mint, change), not that it can go. */
        this.fcStage(!link.released && step === 'checking' ? 'mint' : !link.released && step === 'making' ? 'change' : step);
        // (or the part of the hold the tap is in, where a card may be held for its change: `fcHoldSay`)
        if (!link.released && !this.fcHoldSay(link, step, info)) link.say(line);
        const paying = !!(this._fcTapO && this._fcTapO.paying);
        /* The card's part is over. The mint's work can take as long as Tor does
         * (this screen is not the sheet, which iOS ends after a minute), and what
         * is said under the heading is what a person who has taken the card away
         * needs to hear. */
        /* The card has signed and something is coming back to it in this sheet (`info.change`: its change, or a payment held
         * for another amount): the page asks for three buzzes, so that whoever holds the card would know a second tap is
         * coming (the card has been let go, `cardLetGo`, and its change is asked for when the mint has answered). Nothing else in the
         * app asks for three. */
        // (not for a card held for its change: there is no second tap)
        if ((step === 'checking' || step === 'mint') && info && info.change && !info.hold) this.fcChangeBuzz();
        if (step === 'checking') {
          // (only for a screen that is up: one CLOSE took down leaves no timer behind to take down a later tap's)
          if (this.stageUp('card')) {
            clearTimeout(this._stageT);
            this._stageT = setTimeout(() => this.hideStage('card'), 180000);
          }
          /* The card has signed for a payment: its PAYMENT RECEIVED waits from
           * here, before the mint has said paid, until its change is back on
           * the card or is left for later. Held as this payment's and no
           * other's (`info.hash`, its entry). */
          if (paying) this.fcHoldConfirm(info && info.hash);
        }
        if (step === 'making' && paying) this.fcHoldConfirm(info && info.hash);
      };
      /* Which piece, of how many: said on the sheet before the card is asked, so the line is up for as long as it works
       * on that piece and a person keeps holding. A card that has said its design (`design`) is drawn as it. */
      /* "Writing i of n" is said at most every FC_SAY_EVERY_MS (its first and its last always): each line is a trip to the phone
       * and a change to its sheet, and a card's load is many pieces in a few seconds. */
      let saidAt = 0;
      const progress = (p) => {
        if (this.fcTapLogProgress) this.fcTapLogProgress(p);
        // (a payment's plan: whether its change could be made in this tap, `fcHoldProgress`)
        this.fcHoldProgress(p);
        if (p && Object.prototype.hasOwnProperty.call(p, 'design')) this.fcTapSeen(p.design);
        // the bar behind the sheet moves with the piece or the wait (26h-tap-screen.js), and the animation is paced by the plan (26h-tap-anim.js)
        this.fcAnimHook('fcAnimProgress', p);
        this.fcTapBarProgress(p);
        if (this.stageUp && this.stageUp('card')) this.fcTapDraw();
        // a piece being written: some of the change is going on, and contact breaking now breaks it part way
        if (p && p.step === 'writing' && Math.round(Number(p.i)) > 0) this.fcTapState().wrote = true;
        const text = this.fcProgressText(p);
        if (!text) return;
        if (p && p.step === 'writing') {
          const i = Math.round(Number(p.i)), n = Math.round(Number(p.n));
          const now = Date.now();
          if (i > 1 && i < n && now - saidAt < this.FC_SAY_EVERY_MS) return;
          saidAt = now;
        }
        // (the part of the hold the tap is in, where a card may be held for its change: `fcHoldSayWork`)
        if (!this.fcHoldSayWork(link, p, text)) link.say(text);
      };
      on('reading');
      if (this.fcPinStale(pinGen)) {
        console.log('[foxy] card: the app locked after the PIN was typed; nothing is sent to the card');
        return Promise.reject(Object.assign(new Error('No card was tapped.'), { card: 'cancelled', quiet: true, locked: true }));
      }
      return fn(link, on, progress);
      // a tap that goes on to the mint opens the road to it as the sheet opens, not when the card has signed
    }, { warm: !!(o && o.warm), again: (o && typeof o.again === 'function') ? (e) => {
      const line = o.again(e);
      /* The card left and the same sheet is about to ask for it again: the screen says so from now until the card is
       * found. */
      if (line) this.fcTapLost();
      return line;
    } : null }).then((r) => { free(); this.fcAnimHook('fcAnimTapEnd', tapO, true); if (tapO.film) this.fcAnimHook('fcWakeFilmOff', true); over(false); this.fcFakeSeen(r); if (this.fcTapLogEnd) this.fcTapLogEnd(r, null); return r; },
            (e) => {
              this.fcFakeSeen(e);
              /* What the screen behind the sheet had seen, for the flow to settle on (`fcFailed`): the card lost mid-tap (CARD LOST,
               * 1g) and whether it had signed by then, and the amount the tap was for. */
              const seen = tapO.t || {};
              if (e && typeof e === 'object') {
                try { e.tapLost = !!seen.lost; e.tapSigned = !!seen.signed; e.tapAmount = String(tapO.amount || ''); } catch (x) { /* a frozen error says nothing more */ }
              }
              free(); this.fcAnimHook('fcAnimTapEnd', tapO, false); if (tapO.film) this.fcAnimHook('fcWakeFilmOff', false); over(!!(e && e.card === 'pin-needed')); if (this.fcTapLogEnd) this.fcTapLogEnd(null, e); throw e;
            }));
  }

  /* A hook of the animation behind the sheet (26h-tap-anim.js), called so that it can never break a card flow: one that is missing (a page
   * made without that part) or throws is passed over with a line in the log, and answers null. */
  fcAnimHook(name, ...args) {
    const fn = /** @type {any} */ (this)[name];
    if (typeof fn !== 'function') return null;
    try { return fn.apply(this, args); } catch (e) {
      console.warn('[foxy] card tap animation: ' + name + ' failed, passed over: ' + String((e && e.message) || e).slice(0, 120));
      return null;
    }
  }

  // the least time between two "Writing i of n" lines on the sheet
  FC_SAY_EVERY_MS = 500;

  /* "Signing piece 3 of 9", "Writing 2 of 4": the words for one step of a
   * card's work, or '' for a step with none. */
  fcProgressText(p) {
    /* A card made to wait by its own limit on one tap (08a-flashcard.js,
     * `cardWaitSigns`): how long is left, counted down as the card says. */
    if (p && p.step === 'waiting') {
      // a card of software 1.12 waits a limit's worth for the change it makes, within the limit as well as over it
      if (p.making) return 'Keep holding.';
      /* A card before 1.12 waits by what its pieces come to. A small payment made
       * with a piece worth much more than the price is not over anybody's
       * limit, and was being told it was: it is the piece that is. */
      if (p.want > 0 && p.sum >= 2 * p.want) return 'Paying from a larger piece.';
      // a card of 1.13 slows a second payment signed in one time in the field, limit or no limit (08a-flashcard.js, `cardPaid`)
      if (p.second) return 'Keep holding.';
      /* Over the limit: the first limit's worth over takes ten askings of the card (seven before software 1.17, `info.waitOver`),
       * and each further limit's worth three or four (`info.waitMore`); said as the level it has come to, "x2" when the second begins, and so on. */
      /* (2.3, `p.floor`: every payment waits its floor of three askings first, within the limit or not; only an asking past the floor
       * is over the limit: the first limit's worth `over` askings, and each after it `more`) */
      const floor = Math.round(Number(p.floor) || 0);
      if (floor > 0) {
        const polls23 = Math.round(Number(p.polls) || 0);
        if (p.ahead ? !(Number(p.left) > floor) : polls23 <= floor) return 'Keep holding.';
        const over23 = Number(p.over) || this.fcWaitOver();
        const more23 = Number(p.more) || this.fcWaitMore();
        const past = polls23 - floor;
        const level23 = past <= over23 ? 1 : 2 + Math.floor((past - over23 - 1) / more23);
        return 'Over per tap limit' + (level23 > 1 ? ' x' + level23 : '');
      }
      const over = Number(p.over) || this.fcWaitOver();
      const more = Number(p.more) || this.fcWaitMore();
      const polls = Math.round(Number(p.polls) || 0);
      const level = polls > over ? 2 + Math.floor((polls - over - 1) / more) : 1;
      return 'Over per tap limit' + (level > 1 ? ' x' + level : '');
    }
    // the card is owed change that no till has handed back, and the mint is being asked for it (08a-flashcard.js, `cardOwnerChange`)
    if (p && p.step === 'fetching') return 'Asking for change owed.';
    const i = Math.round(Number(p && p.i)), n = Math.round(Number(p && p.n));
    if (!(i > 0 && n > 0)) return '';
    // a card that signs once for a payment has no pieces to count
    if (p.step === 'signing') return p.all ? 'Signing' : 'Signing piece ' + i + ' of ' + n;
    if (p.step === 'writing') return 'Writing ' + i + ' of ' + n;
    /* The card makes its change a piece at a time, about half a second each over NFC, between the pieces being
     * named and the signature: said before each, so that the sheet is never quiet for seconds and the card is not
     * taken away (08a-flashcard.js, `cardSignGroup`). */
    if (p.step === 'change') return 'Making change ' + i + ' of ' + n + '.';
    return '';
  }

  /* Three buzzes, 0.15 s apart (Foxy/Bridge/FoxyBridge.swift, "triple"), silent: change is coming back to the card, so
   * there is a second tap to make. The page asks for them as the card is let go. Not felt while the phone's own NFC
   * sheet is up, which it is at that moment: iOS keeps its haptics to itself under its sheet. Kept for the day it does
   * not, and for a sheet that is already down. */
  fcChangeBuzz() {
    this.haptic && this.haptic('triple', true);
  }

  /* The screen behind the sheet, for this step of the tap (26h-tap-screen.js). The steps that change what is true of
   * the tap are noted first: the card has signed (`mint`, `change`), has been let go (`checking`, `making`, `done`),
   * is asked for again (`receive`), or has been lost (`lost`). */
  fcStage(step) {
    const t = this.fcTapState();
    if (step !== 'hold') t.touched = true;
    if (step === 'mint' || step === 'change') t.signed = true;
    /* The card is let go with the mint not yet heard from (`checking`): REMOVE, then CHECKING (26h-tap-screen.js). With the mint's word in
     * (`making`: the change is being made; `done`: the tap is over) there is nothing left to check, and the screen keeps the look it had, whichever
     * of REMOVE, CHECKING and STILL CHECKING that was, until it comes down. */
    if (step === 'checking') { t.signed = true; t.gone = true; t.connected = false; if (!t.goneAt) t.goneAt = Date.now(); }
    if (step === 'making' || step === 'done') {
      if (t.gone && t.goneAt && !t.kept) t.kept = this.fcGoneKey(t);
      t.signed = true; t.gone = true; t.connected = false;
    }
    if (step === 'receive') { t.signed = true; t.connected = false; t.gone = false; t.goneAt = 0; t.kept = ''; t.sheetGoneAt = 0; }
    if (step === 'lost') { t.lost = true; t.connected = false; }
    this.fcTapDraw();
  }

  /* A card's PIN, on the pad the lock uses. `o`: title, subtitle, warn, and
   * `cta`, what the button says: it names the thing the PIN is for ("PAY
   * $0.43"), and it cannot be pressed until four digits are in. The way out
   * is a back button at the top left, where every screen's is; `o.onBack`
   * runs after it.
   *
   * A pad that `then` opens in the same turn (a PIN asked twice, and asked again where the two differed) takes the
   * place of the one that was answered, and comes up with no fade (`cover`, as the lock's pad has). A pad fades in
   * from the screen under it, and with the first gone and the second still faint, the card's screen showed through
   * for an instant between the two. */
  fcAskPin(o, then) {
    const opt = o || {};
    /* Never over the app's lock, and never in its place: the lock's pad is the one pad that is up while it is locked. A card's PIN
     * asked then is asked once the app is unlocked (`pinUnlocked`); one the lock came over is asked again then (10-pin.js, `pinLock`). */
    if (this._pinLocked) { this.pinUnlocked().then(() => this.fcAskPin(o, then)); return; }
    // the pad is remembered, so that a card flow waiting on a PIN can be told from a pad that is gone (`cardFlowBusy`)
    this._fcPadEl = this.pinOverlay({
      title: opt.title || 'CARD PIN',
      subtitle: opt.subtitle || '',
      hint: opt.hint || '',
      warn: opt.warn || '',
      cta: opt.cta || 'NEXT',
      gate: true,
      cover: !!this._fcPadSwap,
      /* backed out of: the screen left up under the pad by a tap that ended asking for the PIN (ENTER PIN) goes with it */
      back: () => { if (!opt.keepStage) this.hideStage('card'); if (opt.onBack) opt.onBack(); },
      onSubmit: (pin) => {
        this.pinDismiss();
        /* The PIN's digits go no further than here: what the flow gets, and keeps, is the held PIN (`fcPinHold`), read only through
         * `fcPinRead`, which a lock or a put-away since makes read '' (the review of b30/card-pin-till-fix's design change). */
        const held = this.fcPinHold(pin);
        this._fcPadSwap = true;
        try { then(held); } finally { this._fcPadSwap = false; }
      },
    });
    // what it asks, so that the lock coming over it can ask it again once the app is unlocked
    if (this._fcPadEl) /** @type {any} */ (this._fcPadEl).__fcAsk = { o, then };
  }

  /* Whether the card on screen has no PIN (software 1.16 and on can be set up without one). */
  fcHasNoPin() {
    const fc = this.state.fc;
    return !!(fc && fc.setUp && !fc.pinSet);
  }

  /* The card's PIN, asked for on the pad; or, for a card that has none, nothing is asked and `then` is
   * called with an empty PIN, which the wallet takes as none. */
  fcPinOr(o, then) {
    if (this.fcHasNoPin()) { then(''); return; }
    this.fcAskPin(o, then);
  }

  /* An amount for a card, typed where every other amount in Foxy is typed:
   * the SET AMOUNT screen, with its dollars first, its swap to sats, its 00
   * key, the back button at the top and NEXT at the bottom. `flow` says which
   * question is being asked ('cardAdd', 'cardWd', 'cardLimit', and 'cardSend' from
   * the send screen); NEXT comes
   * back through `fcAmountNext`. */
  fcAmount(flow) {
    // a dollar card's own amounts are dollars, typed exactly with no ₿ toggle (`usdKeypad`), whatever the price
    const usd = this.fcTypedUnitFor(flow) === 'usd';
    const initUnit = (usd || this.px()) ? 'USD' : 'SATS';
    this.setState(p => ({
      // one keypad at a time: asked from another card question's keypad, this takes its place
      screen: 'amount', stack: p.screen === 'amount' ? p.stack : p.stack.concat([p.screen]), flow,
      // dollars, as the receive flow starts; sats where there is no price to say dollars at
      amount: '', amountDefault: false, unit: initUnit,
      asset: '', network: '', note: '', noteDraft: '', recipient: '', recipientKind: '',
    }));
    if ((flow === 'cardAdd' || flow === 'cardSend') && !usd) {
      const dualSend = flow === 'cardSend' && this.twoUnitsOn && this.twoUnitsOn() && !(this.walletNow && this.walletNow('send'));
      if (initUnit === 'USD' || dualSend) this.fcWarmPrice();
    }
  }

  /* The unit a card's amount is typed in. ADD FUNDS, WITHDRAW and LIMITS are in the card's own unit: a dollar card's are
   * cents, typed in dollars. FOXY CARD on the send screen has no card on show: it is in the balance the money comes from,
   * dollars where this phone sends from its dollars at a mint with two, and the card tapped must hold that kind. */
  fcTypedUnitFor(flow) {
    // (a card of 1.23's limit: in the unit the card keeps its limits in, its record's, `fcLimitUnit`)
    if (String(flow) === 'cardLimit' || String(flow) === 'cardLimitTx') return this.fcLimitUnit();
    // (the two amounts of a card's set-up: in what the card will hold, 26j-card-wheel.js `fcSuUnitNow`)
    if (/^cardSu(NoPinTx|NoPin|Tap)$/.test(String(flow))) return this.fcSuUnitNow();
    // (DEPOSIT's amount on a card of both currencies, before the currency is asked: as a payment from either balance, `fcAddWhich`)
    if (String(flow) === 'cardAdd' && this._fcAddFirst) return 'sat';
    if (/^card(Add|Wd)$/.test(String(flow))) return this.fcUnit();
    if (flow === 'cardSend') return (this.twoUnitsOn && this.twoUnitsOn() && this.walletNow && this.walletNow('send') === 'usd') ? 'usd' : 'sat';
    // (a drop-off for a card through a Drop Off ID: in the card's own unit, 26w-card-dropoff.js)
    if (flow === 'cardDropTo') {
      const W = /** @type {any} */ (window).FoxyWallet;
      const to = this._dropTo;
      const row = (to && W && W.dropIds) ? W.dropIds().filter((x) => x.tag === to.tag)[0] : null;
      return row && row.unit === 'usd' ? 'usd' : 'sat';
    }
    return 'sat';
  }

  fcTypedUnit() { return this.fcTypedUnitFor(String(this.state.flow)); }

  // the figure typed on the keypad, in that unit: cents exactly for dollars, the keypad's sats for bitcoin
  fcTyped() {
    if (this.fcTypedUnit() !== 'usd') return this.wantedSats();
    if (this.centsTyped) return this.centsTyped();
    const v = parseFloat(this.state.amount) || 0;
    return v > 0 ? Math.round(v * 100) : 0;
  }

  /* ADD FUNDS: does the card on show have the room for `sats`? The wallet's
   * answer ({ ok, why, … }, `cardLoadFits`) to the amount typed, for the card
   * read a moment ago, or null where there is none to ask about: no card on
   * show (FOXY CARD on the send screen), a card other than the one read last,
   * or a wallet that cannot say. The keypad asks as it is typed
   * (`renderContext`), and NEXT asks again (`fcAmountNext`). */
  fcLoadFits(sats) {
    const W = this.fcW();
    const fc = this.state.fc;
    const card = this._fcCard;
    if (!W || !W.cardLoadFits || !fc || !card || card.key !== fc.key || !(sats > 0)) return null;
    // (a card of 1.23: in the currency being added, `fcUnit`)
    try { return W.cardLoadFits(card, sats, fc.v123 ? this.fcUnit() : undefined); } catch (e) { return null; }
  }

  /* Pre-warm W.agreedRate() when opening the card amount screen for a cross-unit DEPOSIT/SEND so tapping NEXT finds a
   * warm figure in `_fcAgreed` and proceeds synchronously. Never changes the screen; a failure or refusal is silently
   * ignored so NEXT asks again. */
  fcWarmPrice() {
    const W = (this.fcW && this.fcW()) || (typeof window !== 'undefined' && window.FoxyWallet);
    if (!W || typeof W.agreedRate !== 'function') return;
    const cached = this._fcAgreed;
    if (cached && cached.rate > 0 && (Date.now() - cached.at) < 60000) return;
    if (this._fcWarming) return;
    this._fcWarming = true;
    Promise.resolve().then(() => W.agreedRate()).then((px) => {
      this._fcWarming = false;
      const rate = Number(px) || 0;
      if (rate > 0) this._fcAgreed = { rate, at: Date.now() };
    }, () => {
      this._fcWarming = false;
    });
  }

  /* Card SEND and DEPOSIT across units (e.g. typing dollars for a bitcoin card, or dual-balance SEND/DEPOSIT): verify the
   * BTC/USD rate against W.agreedRate() before converting, refusing if no agreed price is available or if it moved > 2%.
   * Reuses a verified agreed rate under 60 s old synchronously (0 ms) so repeated taps or post-load retries never stall.
   * Same-unit flows (dollars to a dollar card, sats to a bitcoin card) proceed immediately with zero extra latency. */
  fcCheckPrice(proceed) {
    const W = (this.fcW && this.fcW()) || (typeof window !== 'undefined' && window.FoxyWallet);
    if (!W || !W.agreedRate) { this.toast('Could not verify the Bitcoin price. Try again.', true); return; }
    if (this._fcPriceChecking) return;
    const shown = Number(this.px ? this.px() : this.state.btcUsd) || Number(this.state.btcUsd) || 0;
    const cached = this._fcAgreed;
    if (cached && cached.rate > 0 && (Date.now() - cached.at) < 60000 && shown > 0) {
      if (Math.abs(cached.rate - shown) / cached.rate > 0.02) {
        this.setState({ btcUsd: cached.rate });
        this.toast('The Bitcoin price moved. Check the amount and try again.', true);
        return;
      }
      if (cached.rate !== shown) this.setState({ btcUsd: cached.rate });
      proceed(cached.rate);
      return;
    }
    const run = this._fcPriceRun = (this._fcPriceRun || 0) + 1;
    this._fcPriceChecking = true;
    Promise.resolve().then(() => W.agreedRate()).then((px) => {
      if (run === this._fcPriceRun) this._fcPriceChecking = false;
      if (run !== this._fcPriceRun || this.state.screen !== 'amount') return;
      const rate = Number(px) || 0;
      if (!(rate > 0)) { this.toast('Could not verify the Bitcoin price. Try again.', true); return; }
      this._fcAgreed = { rate, at: Date.now() };
      if (!(shown > 0)) {
        this.setState({ btcUsd: rate });
        this.toast('Bitcoin price loaded. Check the amount and tap NEXT again.', true);
        return;
      }
      if (Math.abs(rate - shown) / rate > 0.02) {
        this.setState({ btcUsd: rate });
        this.toast('The Bitcoin price moved. Check the amount and try again.', true);
        return;
      }
      if (rate !== shown) this.setState({ btcUsd: rate });
      proceed(rate);
    }, () => {
      if (run === this._fcPriceRun) this._fcPriceChecking = false;
      if (run !== this._fcPriceRun || this.state.screen !== 'amount') return;
      this.toast('Could not verify the Bitcoin price. Try again.', true);
    });
  }

  fcAmountNext(priceChecked) {
    const flow = String(this.state.flow);
    // the set-up's amounts carry on the set-up (26j-card-wheel.js), with no card on show to check them against
    if (/^cardSu(NoPinTx|NoPin|Tap)$/.test(flow)) { this.fcSuAmountNext(); return; }
    // a drop-off through a Drop Off ID has no card on show (26w-card-dropoff.js)
    if (flow === 'cardDropTo') { this.dropToNext(); return; }
    const fc = this.state.fc;
    // in the unit it is typed in: sats for a bitcoin card, whatever the screen showed; cents, exactly, for a dollar card
    const unit = this.fcTypedUnit();
    const sats = this.fcTyped();
    // FOXY CARD on the send screen has no card on show: the card is the one held to the phone when NEXT is pressed
    if (!fc && flow !== 'cardSend') { this.back(); return; }
    /* Card SEND and DEPOSIT converting across units (dollars typed for bitcoin, or sats typed for dollars) verify the
     * price via agreedRate() first instead of trusting the shown price unchecked. */
    const typedUsd = this.state.unit === 'USD';
    const dualSend = flow === 'cardSend' && this.twoUnitsOn && this.twoUnitsOn() && !(this.walletNow && this.walletNow('send'));
    if (!priceChecked && !dualSend && (flow === 'cardSend' || (flow === 'cardAdd' && !this._fcAddFirst))) {
      const crossUnit = (unit === 'sat' && typedUsd) || (unit === 'usd' && !typedUsd);
      if (crossUnit && (parseFloat(this.state.amount) || 0) > 0) {
        this.fcCheckPrice(() => this.fcAmountNext(true));
        return;
      }
    }
    // DEPOSIT on a card of both currencies: the amount was typed first, and which pays is asked now
    if (flow === 'cardAdd' && this._fcAddFirst) { this.fcAddWhich(); return; }
    /* SEND > FOXY CARD from home at a mint with two balances, the send not started in either: the figure is kept in both (dollars
     * exactly or at the price, and sats), and the card held to the phone decides (`fcSendRun`, `fig`): the one currency it holds, or,
     * for a card that takes both, the question which, where both of this phone's balances could pay. */
    if (flow === 'cardSend' && this.twoUnitsOn && this.twoUnitsOn() && !(this.walletNow && this.walletNow('send'))) {
      const fig = { usd: this.centsTyped(), sat: this.wantedSats() };
      if (!(fig.usd > 0) && !(fig.sat > 0)) { this.toast('Type an amount first.', true); return; }
      /* The design's rule: the amount, then the currency, asked only where both of this phone's balances could pay it; where one
       * can, that one, with nothing asked; where neither can, said. The card then takes it in the one it holds (`fcSendGuard`). */
      const canUsd = fig.usd > 0 && fig.usd <= this.fcHave('usd');
      const canSat = fig.sat > 0 && fig.sat <= this.fcHave('sat');
      let goInChecked = false;
      const goIn = (u2) => {
        if (!goInChecked && ((u2 === 'sat' && typedUsd) || (u2 === 'usd' && !typedUsd))) {
          this.fcCheckPrice(() => { goInChecked = true; goIn(u2); });
          return;
        }
        const figNow = { usd: this.centsTyped(), sat: this.wantedSats() };
        const alt2 = u2 === 'usd' ? { sats: figNow.sat, have: this.fcHave('sat') } : null;
        this._fcSendTapped = false;
        // (the PIN first, then the card, the PIN bound to the card tapped: the keeper, 2026-12-02, option B; `fcSendPinFirst`)
        if (this.fcSendPinFirst()) this.fcSendAsk(figNow[u2], u2, alt2); else this.fcSendRun(figNow[u2], '', u2, alt2);
      };
      if (canUsd && canSat) {
        this.fcPickUnit({ question: 'SEND WHICH TO THE CARD?', foot: 'Either balance could pay. The card takes it in the one it holds.',
                          short: { usd: '', sat: '' }, why: '' }, goIn);
        return;
      }
      if (canUsd || canSat) { goIn(canUsd ? 'usd' : 'sat'); return; }
      this.toast('You have ' + this.fcBoth(this.fcHave('usd'), 'usd') + ' and ' + this.fcBoth(this.fcHave('sat'), 'sat') + '.', true);
      return;
    }
    if (!(sats > 0)) { this.toast('Type an amount first.', true); return; }
    /* DEPOSIT on a card's screen as last seen (from MY CARDS), at the phone that owns it: TAP CARD NOW or SEND FOR PICKUP where the
     * sheet would come up (26v-card-delivery.js, `fcDropChoice`) */
    if (flow === 'cardAdd' && fc && fc.asOf && this.fcDropCan && this.fcDropCan(fc)) { this.fcDropChoice(sats, unit); return; }
    // NO PIN AMOUNT from CARD LIMITS: held, and on to 24HR LIMIT (26j-card-wheel.js, `fcLimitTxNext`), the dollars kept as a limit's are
    if (flow === 'cardLimitTx') { this.fcLimitTxNext(sats, unit === 'usd' ? 0 : this.state.unit === 'USD' ? Number(this.state.amount) || 0 : 0); return; }
    /* In sats, whatever the screen was typed in. The line under the figure
     * says the same thing in red, but it is worked out in dollars and has
     * nothing to say with no price. A dollar card is loaded from this phone's dollars, and says them. */
    const have = unit === 'usd' ? Math.max(0, Math.round(Number(this.state.balUsdCents) || 0)) : Math.floor(this.balNow().sats || 0);
    /* ADD FUNDS to a card at another mint: what this phone can cover, the fees in it and in whichever balance pays, is the
     * confirmation's to say (`fcXlBegin`), asked of both mints. */
    if (flow === 'cardAdd' && this.fcAddAway()) { this.fcXlAdd(sats); return; }
    /* DEPOSIT of more than this phone holds in the card's currency: the receive invoice for the whole of it, and the card
     * tapped again once it has come in (`fcDepOpen`). Not where the card could not take it. */
    if (flow === 'cardAdd' && sats > have && this.fcDepCan()) {
      const fits = this.fcLoadFits(sats);
      if (fits && !fits.ok) { this.toast(fits.why, true); return; }
      this.fcDepOpen(sats, unit);
      return;
    }
    // the card's room first, as the line under the figure names it first: the wallet's own words, asked of what the phone holds at the most
    const room = flow === 'cardAdd' ? this.fcLoadFits(Math.min(sats, have)) : null;
    if (room && !room.ok) { this.toast(room.why, true); return; }
    if ((flow === 'cardAdd' || flow === 'cardSend') && sats > have) { this.toast('You have ' + this.fcBoth(have, unit) + '.', true); return; }
    /* The sheet comes up at once, over the keypad, which stays where it is (`fcSendRun`). Typed in dollars, the card held to
     * the phone may yet turn out to hold bitcoin, as every card did: it is then loaded with the sats those dollars are at
     * this phone's price, from this phone's bitcoin (`alt`), as it always was. */
    if (flow === 'cardSend') {
      const alt = unit === 'usd' ? { sats: this.wantedSats(), have: Math.floor(this.balNow().sats || 0) } : null;
      /* The amount, then the PIN, then the tap (the keeper, 2026-12-02, option B, in place of 2026-11-24's card first, then PIN): two
       * taps instead of three. The PIN is bound to whichever card is tapped, and only once that card has proved itself (AUTH), is set
       * up with a PIN, and is at this phone's mint in the unit sent; any of those failing, the PIN is not sent to it (`fcSendRun`).
       * A card this phone knows to have no PIN is read first, as before (`fcSendPinFirst`). */
      // (a new send: no card has been tapped for it yet, whatever the last one did)
      this._fcSendTapped = false;
      if (this.fcSendPinFirst()) { this.fcSendAsk(sats, unit, alt); return; }
      this.fcSendRun(sats, '', unit, alt);
      return;
    }
    // (a card of 1.23: what it holds in the currency being taken off)
    if (flow === 'cardWd' && sats > this.fcHeld(fc, unit)) { this.toast('The card holds ' + this.fcBoth(this.fcHeld(fc, unit), unit) + '.', true); return; }
    /* The PIN pad goes up over the keypad, which stays where it is: back
     * from the pad is back to the amount, still typed. The keypad is left
     * only when the PIN has been given (`fcLeaveAmount`). */
    if (flow === 'cardAdd') this.fcAddPin(sats);
    else if (flow === 'cardWd') this.fcWithdrawPin(sats);
    /* A limit typed in dollars is kept in dollars (`fcLimitRun`): the card holds sats, and the price moves. A dollar card's
     * limit is dollars, and is never kept at anything: no dollars are sent to keep it at. */
    // (the limit on a payment of a card that waits for it is typed as a rate: the card is sent one second of it, 26j-card-wheel.js)
    else if (flow === 'cardLimit') {
      const k = (this._fcLimitTap && this.fcPacedNow && this.fcPacedNow()) ? this.FC_SPEED_SECS : 1;
      this.fcLimitConfirm(sats * k, (unit === 'usd' ? 0 : this.state.unit === 'USD' ? Number(this.state.amount) || 0 : 0) * k);
    }
  }

  /* Off the keypad and back to the card's own screen, once an amount has
   * been taken from it. */
  fcLeaveAmount() {
    if (this.state.screen !== 'amount' || !/^card/.test(String(this.state.flow))) return;
    this.setState(p => ({
      screen: p.stack.length ? p.stack[p.stack.length - 1] : 'flashcard', stack: p.stack.slice(0, -1),
      flow: 'receive', amount: '', unit: 'USD',
    }));
  }

  /* ---- (Build 32) the beta reports' `card.pay` and `card.pickup`: from the first tap to done, with the sheets and taps between
   * (`cardTapCount`). Begun as the flow begins (a payment's first tap, `fcPayStart`; a pickup's read, `fcPickupOffer`); said once, as it
   * ends: done, or failed (`fcFailed`, the card's error read by `betaCardOutcome`). A new one of the same kind replaces one never ended.
   * Never waits on anything. */
  /* (review L8) Each in a try/catch: a report never breaks the card flow it times. (review L7) A flow over `FC_BETA_MOST_MS` old, ended
   * either way, says nothing: a pickup set aside and finished much later is not one long pickup. */
  FC_BETA_MOST_MS = 600000;
  fcBetaBegin(kind, began, at) {
    try {
      const W = this.fcW ? this.fcW() : null;
      if (!W || !W.betaStep || !W.cardTapCount) return;
      const t = at && typeof at === 'object' && Number(at.sheets) >= 0 && Number(at.taps) >= 0 ? { sheets: Number(at.sheets), taps: Number(at.taps) } : W.cardTapCount();
      this._fcBeta = this._fcBeta || {};
      this._fcBeta[kind] = { began: Number(began) || Date.now(), at: t };
    } catch (x) { /* a report is never worth an error */ }
  }
  fcBetaEnd(kind, e) {
    try {
      const W = this.fcW ? this.fcW() : null;
      const b = this._fcBeta && this._fcBeta[kind];
      if (!b || !W || !W.betaStep || !W.cardTapCount) return;
      this._fcBeta[kind] = null;
      if (!(Date.now() - b.began <= this.FC_BETA_MOST_MS)) return;
      const now = W.cardTapCount();
      const sheets = Math.max(0, now.sheets - b.at.sheets), taps = Math.max(0, now.taps - b.at.taps);
      const began = b.began;
      if (kind === 'pay') {
        if (!e) W.betaStep('card.pay', began, 'ok', { counts: { sheets: sheets, taps: taps } });
        else W.betaStep('card.pay', began, W.betaCardOutcome(e), { counts: { sheets: sheets, taps: taps } });
      } else if (!e) W.betaStep('card.pickup', began, 'ok', { counts: { sheets: sheets, taps: taps } });
      else W.betaStep('card.pickup', began, W.betaCardOutcome(e), { counts: { sheets: sheets, taps: taps } });
    } catch (x) { /* a report is never worth an error */ }
  }

  /* ---- what went wrong, as a card --------------------------------------------
   *
   * Every refusal the wallet or the card can give, by its kind, in the words
   * of the screen list. `o.again` is what TRY AGAIN does, where trying again
   * can work; `o.pinAgain` what it does after a wrong PIN, where the tap was
   * run with a PIN typed earlier: the pad again, never the same PIN at the
   * card a second time (which would only cost another try). `o.taken` says
   * whether "nothing was taken" is a true thing to add (it is for a payment
   * and a withdrawal, and means nothing for a read).
   */
  fcFailed(e, o) {
    const opt = o || {};
    // (Build 32) a card flow the beta reports were timing ends here, as it failed: whichever was going
    this.fcBetaEnd('pay', e || {});
    this.fcBetaEnd('pickup', e || {});
    // the receive's invoice, held while the card paid (`fcHoldInvoice`), is asked again: the card's payment did not land
    if (this._fcHeldWatch) this.fcLetInvoice();
    const kind = String((e && e.card) || '');
    const said = String((e && e.message) || 'That did not work.');
    // whatever is said next is said on its own: the screen of a tap that ended asking for the PIN, and no pad followed, goes
    this.hideStage('card');
    const safe = opt.taken ? ' Nothing was taken.' : '';
    /* (`stalePin`: the wallet refused a held PIN typed before a lock or a put-away, `cardPinHex`'s `gone`: nothing was sent, and the PIN is
     * typed again, on the flow's own pad, as after a wrong one; review of b30/pin-holder, L1) */
    const stalePin = kind === 'bad-pin' && !!(e && e.gone);
    const retry0 = ((kind === 'wrong-pin' || stalePin) && typeof opt.pinAgain === 'function') ? opt.pinAgain : opt.again;
    /* (TRY AGAIN pressed after a lock that came while this screen was up: the pad again where the flow has one, `pinAgain`, never the PIN
     * typed before the lock; review of b30/card-pin-till, M1. A flow's own tap refuses it too, `fcTap`'s `pinGen`) */
    const lockAt = this.fcPinGen();
    const retry = (retry0 && retry0 === opt.again && typeof opt.pinAgain === 'function')
      ? () => (this.fcPinStale(lockAt) ? opt.pinAgain() : opt.again()) : retry0;
    const again = retry ? { retry: 'TRY AGAIN', go: retry, shut: { label: 'CANCEL' } } : {};
    console.log('[foxy] card: ' + (kind || 'failed') + ' — ' + said);
    /* A payment whose card was not read and signed nothing: taken away before it signed (`gone`, the sheet closed on it), or lost
     * mid-tap (CARD LOST, 1g) and the sheet then dismissed. TAP AGAIN (1f) settles it: nothing has been paid. */
    if (opt.paying && !(e && e.tapSigned) && (kind === 'gone' || (kind === 'cancelled' && e && e.tapLost))) { this.fcMissedPay(e, opt); return; }
    // their own cancel, or no card held up: the screen they were on is the answer
    if (kind === 'cancelled') { if (typeof opt.cancelled === 'function') opt.cancelled(e); return; }
    if (kind === 'waiting') {
      // (the amount the tap was for, for the CHECKING screen to say)
      const o2 = Object.assign({}, opt, (e && e.tapAmount) ? { tapAmount: e.tapAmount } : {});
      this.fcChecking(e && e.id, (e && e.after) ? Object.assign(o2, { after: e.after }) : o2);
      return;
    }
    // the unit of the card that refused, which every figure below is in: a dollar card's are its cents (08a-flashcard.js puts it on each)
    const u = this.fcUnitOf(e);
    /* A bitcoin card at a dollar receive, which asked it for dollars alone: why it could not be asked for its sats instead. With
     * the dollar code not up yet there were none to ask; with no route, no price to work them out at, or no way to turn them
     * into dollars later (`payUsdByCard`). */
    const satsNo = () => {
      const why = opt.usd ? String(opt.usd.satsWhy || '') : '';
      if (why === 'old' || why === 'none') {
        const lp = opt.usd.price || { ageMs: 0 };
        return {
          title: 'BITCOIN PRICE TOO OLD',
          reason: (why === 'old' ? 'This phone last saw the Bitcoin price ' + this.agoWords(lp.ageMs) + '. That is too old'
            : 'This phone has not seen the Bitcoin price, so it has nothing') + ' to work out what to take from the card.',
          chip: 'Nothing was taken. Get online once and Foxy has a new price.',
        };
      }
      if (opt.offline) {
        return { title: 'THIS CARD HOLDS BITCOIN',
          reason: 'This card holds bitcoin here, not dollars. A phone that is offline takes dollars only from a dollar card. Take this payment in bitcoin, or when this phone is online.',
          chip: 'Nothing was taken.' };
      }
      if (!opt.codeUp) {
        return { title: 'THIS CARD HOLDS BITCOIN',
          reason: 'This card holds bitcoin. Tap it again when the dollar code is on screen, and it pays that.', chip: 'Nothing was taken.' };
      }
      return { title: 'THIS CARD HOLDS BITCOIN', reason: said, chip: 'Nothing was taken.' };
    };
    const cards = {
      // (a card with no owner never blocks: each wrong try makes the next one wait longer, `waits`)
      'wrong-pin': () => Object.assign({ tone: 'warn', title: 'WRONG PIN',
        reason: (e.waits ? 'Each wrong try makes the next one wait a little longer.' : (e.tries === 1) ? '1 try left.' : (e.tries + ' tries left.')) + safe,
        // the last one is said for what it is: the card blocks itself for good
        chip: e.tries === 1 ? 'One more wrong PIN blocks this card for good.' : '' }, again),
      /* A PIN typed before Foxy was locked or left, refused by the wallet before anything went to the card (`stalePin`): TRY AGAIN is the
       * pad. Any other PIN the wallet will not take is said as before. */
      'bad-pin': () => (stalePin
        ? Object.assign({ tone: 'warn', title: 'ENTER PIN', reason: 'Nothing was sent to the card. Foxy was locked or you left it, so the PIN was cleared. Type it again.' }, again)
        : { tone: 'warn', title: 'THAT DID NOT WORK', reason: said + safe }),
      'blocked': () => ({ title: 'CARD BLOCKED',
        reason: 'Too many wrong PINs. This card can no longer pay until its owner sets a new PIN on it.' }),
      /* (on its owner's phone with money waiting for it: said, with ADD NOW (the MONEY FOUND screen's words, b30), the owner's own path to
       * put it on; the payment is then made again, 26y-dropoff-pickup.js `fcDpShort`) */
      'not-enough': () => ((e && e.ownWaiting && e.ownWaiting.amount > 0 && this.fcDpOwnerRun)
        ? { tone: 'warn', title: 'NOT ENOUGH ON THE CARD',
            reason: 'It holds ' + this.fcSats(e.balance, u) + '. ' + this.fcPriceAll(e.ownWaiting.amount, e.ownWaiting.unit, e.ownWaiting.also) + ' is waiting for your card. Add it now with the card’s PIN, then pay again.' + safe,
            retry: 'ADD NOW', go: () => this.fcDpOwnerRun(e.ownWaiting.key), shut: { label: 'CLOSE' } }
        : { tone: 'warn', title: 'NOT ENOUGH ON THE CARD',
            reason: 'It holds ' + this.fcSats(e.balance, u) + '.' + safe }),
      'other-mint': () => ({ tone: 'warn', title: 'A DIFFERENT MINT', reason: said }),
      /* A card asked for the other kind of money than it holds, said before any PIN or signature. A dollar card at a till
       * taking bitcoin; a bitcoin card at a till taking dollars (`satsNo` says why it was not asked for its sats); and either,
       * loaded from the other balance, in the wallet's own words. */
      // (`noPrice`: no Bitcoin price to turn dollars typed into sats, which a dollar card never needs: it is told to type dollars)
      'wrong-unit': () => (u === 'usd'
        ? { tone: 'warn', title: 'THIS CARD HOLDS DOLLARS',
            reason: opt.paying ? 'This card holds dollars here, not bitcoin. Ask for dollars, and it pays.' : (e && e.noPrice) ? 'This card holds dollars. Type the amount in dollars.' : said,
            chip: 'Nothing was taken.' }
        : opt.cross ? { tone: 'warn', title: 'THIS CARD HOLDS BITCOIN',
            reason: 'This is not the dollar card that was tapped first. It holds bitcoin: press CARD again, and it pays the bitcoin asked.', chip: 'Nothing was taken.' }
        : opt.dollarAsk ? Object.assign({ tone: 'warn' }, satsNo())
        : { tone: 'warn', title: 'THIS CARD HOLDS BITCOIN', reason: said, chip: 'Nothing was taken.' }),
      // a dollar card asked for sats where the phone being paid cannot work out the dollars for them (`fcOtherUnit`)
      'other-unit': () => ({ tone: 'warn', title: 'THIS CARD HOLDS DOLLARS', reason: said, chip: 'Nothing was taken.' }),
      /* Software 1.23, a card of dollars and bitcoin, in the wallet's own words (08a-flashcard.js, `cardRefused`): a limit and no rate to
       * weigh bitcoin at; both currencies asked at once; money of the currency the card keeps that kind as the other of; no room for
       * another kind; a new currency only its owner may start; and a limit in sats with no price to turn it into dollars. */
      'no-rate': () => ({ tone: 'warn', title: 'CARD NEEDS ITS OWNER', reason: said, chip: opt.taken ? 'Nothing was taken.' : '' }),
      // (a card with no owner, a limit and no rate: no phone can give it one, so the words say what can be done, the wallet's `cardRateBeforeSats`)
      'no-rate-holder': () => ({ tone: 'warn', title: 'NO BITCOIN ON THIS CARD', reason: said, chip: '' }),
      'rate-unknown': () => ({ tone: 'warn', title: 'NO BITCOIN ON THIS CARD', reason: said, chip: '' }),
      'two-units': () => ({ tone: 'warn', title: 'ONE CURRENCY AT A TIME', reason: said, chip: '' }),
      'unit-taken': () => ({ tone: 'warn', title: 'THE OTHER CURRENCY', reason: said, chip: '' }),
      'table-full': () => ({ tone: 'warn', title: 'NO ROOM ON THE CARD', reason: said, chip: '' }),
      'owner-unit': () => ({ tone: 'warn', title: 'A NEW CURRENCY', reason: said, chip: '' }),
      'no-price': () => ({ tone: 'warn', title: 'NO BITCOIN PRICE', reason: said, chip: '' }),
      // a dollar card at a mint that does not issue dollars (now, or at all): the wallet's words name the mint
      'no-dollars-here': () => ({ tone: 'warn', title: 'NO DOLLARS AT THIS MINT', reason: said, chip: 'Nothing was taken.' }),
      // with no route, a dollar card is checked against the mint's dollar keys this phone has seen; it has seen none
      'offline-no-keys': () => ({ tone: 'warn', title: 'CARD NOT TAKEN', reason: said,
        chip: 'Nothing was taken. Take this payment when this phone is online.' }),
      /* Online, a card whose money is a day from its date; offline, one with under a week left, which the wallet says in
       * its own words (the owner can take it back after the date, and a payment kept here must settle before then). */
      'renew': () => ({ tone: 'warn', title: 'CARD NEEDS RENEWING',
        reason: /offline/.test(said) ? said + safe : 'Its owner must renew it with their own phone before it can pay.' }),
      'past-date': () => ({ tone: 'warn', title: 'ITS DATE HAS PASSED',
        reason: 'This phone can take this card’s money back with no card.',
        chip: 'MENU › SECURITY › RESTORE LOST CARD' }),
      'empty': () => ({ tone: 'warn', title: 'NO MONEY ON THIS CARD',
        reason: 'It has not been set up, or nothing has been put on it.' }),
      'not-a-card': () => ({ title: 'NOT A FOXY CARD', reason: said }),
      // a card whose software is older than this phone reads (it said 02 00 to 02 02 on being chosen, or does not know the name)
      'needs-update': () => ({ tone: 'warn', title: 'THIS CARD NEEDS AN UPDATE', reason: said }),
      // this phone's store too full for what the tap writes once the card has signed: refused before the card was asked anything
      'storage-full': () => ({ tone: 'warn', title: 'PHONE STORAGE FULL', reason: said, chip: 'Nothing was taken.' }),
      'no-route': () => Object.assign({ tone: 'warn', title: opt.taken ? 'NOT PAID' : 'NO CONNECTION',
        reason: 'The mint could not be reached.' + safe }, again),
      /* money on the card that can't be checked and that this phone did not put on it, on its owner's WITHDRAW ALL or RESET: asked whether
       * to let it go, with the amount (08a-flashcard.js, `unchecked-drop`); REMOVE is the yes, for this card, and the same flow again */
      // (pieces whose proof failed, and nothing else: money the mint never made, red team 2026-11-26 F3)
      'unchecked-drop': () => ({ tone: 'ask', title: (e && e.onlyFailed) ? 'MONEY THE MINT DIDN\u2019T MAKE' : 'MONEY THIS PHONE CAN\u2019T CHECK', reason: said,
        retry: 'REMOVE', go: () => { this._fcDropOk = { key: String((e && e.key) || ''), set: String((e && e.set) || ''), at: Date.now() }; if (typeof opt.again === 'function') opt.again(); },
        shut: { label: 'CANCEL', tap: () => { this._fcDropOk = null; } } }),
      // pieces on the card with no proof from the mint, which are never named: nothing was asked of the card (08a-flashcard.js `unprovedRefusal`)
      // (TRY AGAIN only where another tap may read what this one could not: `e.retry`)
      'unproved': () => Object.assign({ tone: 'warn', title: opt.taken ? 'NOT PAID' : 'THAT DID NOT WORK', reason: said }, (e && e.retry) ? again : {}),
      // the card's keys for a load not known after all, nothing made: TRY AGAIN asks the PIN again for the same card (`fcSendLoad`)
      'keys-needed': () => Object.assign({ tone: 'warn', title: 'THAT DID NOT WORK', reason: said }, again),
      /* A till, and the card's day has too little left for this payment: said
       * before the PIN was sent, in the amounts a person reads, with when the
       * day turns. */
      'limit': () => ({ tone: 'warn', title: 'OVER THE CARD’S DAILY LIMIT',
        reason: (e.left !== undefined ? this.fcLimitRefusal(e) : said) + safe }),
      /* The same for the limit on one tap: said before the PIN was sent, with
       * what to do about it, which is to charge it in parts. */
      'tap-limit': () => ({ tone: 'warn', title: 'OVER THE CARD’S PER TAP LIMIT',
        reason: (e.left !== undefined ? this.fcTapRefusal(e) : said) + safe }),
      /* A card topped up with under ten days left on its money holds money of two dates,
       * and one signature is for one of them: said before the PIN was sent,
       * with the most it can pay at once. */
      'two-dates': () => ({ tone: 'warn', title: 'TAKE IT IN TWO PARTS',
        reason: 'This card’s money was put on it at two different times, and one payment can use only one of them. The most it can pay at once is '
          + this.fcSats(e.most, u) + '.' + safe }),
      /* A card whose money is in more pieces than it signs for in one go:
       * said before the PIN was sent, with the most it can pay at once, where
       * that is known; and as the card's own refusal where it is the card
       * that said so. */
      'too-many': () => ({ tone: 'warn', title: 'TAKE IT IN PARTS',
        reason: (e.most > 0 ? 'This card can pay ' + this.fcSats(e.most, u) + ' at once. Its money is in more pieces than it signs for in one go.'
          : 'That is more pieces than the card signs for at once.') + safe }),
      'old-card': () => ({ tone: 'warn', title: 'NOT ON THIS CARD',
        reason: /limit on one tap/.test(said) ? 'This card’s software has no per tap limit.' : said }),
      // software 1.21: a card with no PIN takes nothing; 1.22: a card that paid in this tap shows no history in it, and one with an owner none to a guest
      'pin-first': () => ({ tone: 'warn', title: 'THIS CARD HAS NO PIN', reason: said }),
      'paid-here': () => ({ tone: 'warn', title: 'THE CARD HAS JUST PAID', reason: said }),
      // software 1.22: the card would not take change a till bound to another key, under the mint's (`fcMendRun`); and what is given up
      'mend-refused': () => ({ tone: 'warn', title: 'CHANGE NOT PUT ON', reason: said }),
      'nothing-owed': () => ({ tone: 'warn', title: 'NOTHING TO GIVE UP', reason: said }),
      'has-owner': () => ({ tone: 'warn', title: 'THIS CARD HAS AN OWNER', reason: said }),
      'keep-holding': () => Object.assign({ tone: 'warn', title: 'HOLD IT LONGER', reason: said }, again),
      // software 1.16: a card with no PIN has no limit for payments without one; a card that has a PIN cannot be given another
      'no-pin': () => ({ tone: 'warn', title: 'THIS CARD HAS NO PIN', reason: said }),
      'has-pin': () => ({ tone: 'warn', title: 'THIS CARD HAS A PIN', reason: said }),
      // a PIN is wanted where none was given (the card's word at a tap that was not a payment's)
      'pin-needed': () => (e && e.limitReached ? { tone: 'warn', title: 'LIMIT REACHED. ENTER PIN.', reason: this.FC_LIMIT_REACHED + safe }
        : { tone: 'warn', title: 'THE CARD WANTS ITS PIN', reason: said + safe }),
      'not-owner': () => ({ tone: 'warn', title: 'NOT THIS PHONE’S CARD',
        reason: 'This phone does not hold the seed phrase this card was set up with, so it cannot change the card’s PIN or limit.',
        chip: 'Restore that seed phrase in Foxy, on this phone or another, to do it.' }),
      'no-owner': () => ({ tone: 'warn', title: 'THIS CARD HAS NO OWNER', reason: said }),
      'set-up': () => ({ tone: 'warn', title: 'THIS CARD HAS AN OWNER', reason: said }),
      'no-owner-key': () => ({ tone: 'warn', title: 'NO SEED PHRASE', reason: said }),
      'wrong-signer': () => ({ title: 'NOT A FOXY CARD', reason: said }),
      'no-time': () => ({ tone: 'warn', title: 'THE CARD HAS NO TIME', reason: said }),
      'gone': () => Object.assign({ tone: 'warn', title: 'THE CARD LEFT TOO SOON',
        reason: 'Hold it still until the phone says to remove it.' + safe }, again),
      /* The card left part-way through signing: nothing moved, and what it did
       * sign goes back on it at its next tap (with no PIN), or, where the mint
       * has not answered yet, once it has. Said by what the person was doing. */
      /* Not made yet (no route to the mint): there is nothing to write, and a
       * TAP CARD here only found "nothing was waiting for this card". */
      'interrupted': () => e.askBack
        ? { tone: 'warn', title: 'THE CARD LEFT TOO SOON',
            reason: e.renewing
              ? 'The card was taken away while renewing. Tap it again with its PIN to bring the money into this phone, then add it back onto the card.'
              : 'The card was taken away as it was signing. Tap it again with its PIN to finish the withdrawal.',
            chip: 'Hold it still until the phone says to remove it.',
            retry: 'TAP CARD', go: () => this.fcAskBackStart(e.key, u), shut: { label: 'LATER' } }
        : Object.assign({ tone: 'warn', title: opt.paying ? 'NOT PAID' : 'THE CARD LEFT TOO SOON',
            reason: 'The card was taken away too soon. ' + (opt.paying ? 'Nothing was paid. ' : 'Nothing was taken. ')
              + (e.made === false
                ? 'What it signed for is made ready to go back on it once this phone reaches the mint, and the card\u2019s next tap here puts it back.'
                : 'Tap it again to put back the ' + this.fcSats(e.owed, u) + ' it signed for. ' + this.fcNoPinWords()),
            chip: 'Hold it still until the phone says to remove it.' },
            e.made === false ? { shut: { label: 'OK' } } : { retry: 'TAP CARD', go: () => this.fcWriteAsk({}), shut: { label: 'LATER' } }),
      'spent': () => ({ title: opt.taken ? 'NOT PAID' : 'ALREADY SPENT',
        reason: 'The mint says this card’s money was already spent.' }),
      'no-nfc': () => ({ tone: 'warn', title: 'NO CARD READER', reason: 'This phone cannot read a card.' }),
      'full': () => ({ tone: 'warn', title: 'THE CARD IS FULL', reason: said }),
      // offline, only an exact set of the card's pieces can be taken: said before the PIN, so nothing was taken
      'inexact': () => ({ tone: 'warn', title: 'NO CHANGE WHILE OFFLINE', reason: said + safe }),
      'bad-pieces': () => ({ tone: 'warn', title: 'THE CARD’S PIECES ARE NOT GOOD', reason: said }),
      /* With no route, a card pays only with money it proves with the mint's own proofs (software 1.20, format 4): the
       * card is too old for that, cannot prove it, or holds money the mint never signed. All three are said before the
       * PIN, so nothing was taken; the first two can still pay this phone once it is online. */
      'offline-old': () => ({ tone: 'warn', title: 'TOO OLD TO PAY OFFLINE', reason: said + safe }),
      // (or what it signed before it left, which is not "nothing taken": that goes back on it once this phone is online)
      'offline-unproven': () => ({ tone: 'warn', title: 'CANNOT PROVE ITS MONEY', reason: said + (e.held ? '' : safe) }),
      'fake': () => ({ title: 'NOT THE MINT’S MONEY', reason: said }),
      /* The mint refused after the card had signed. The card burned the pieces
       * when it signed, so it has to be tapped again to have them put back (the
       * next tap clears the places and loads the same pieces). Its day stays
       * charged: only the owner's phone can give a day back. */
      // put back in the same sheet already: said, with nothing more to do
      /* (Cashu Card 2.3: the card never takes back a piece it signed for, `noPutBack`: the money comes back to the card's owner by its key
       * after its date, and there is nothing to tap for) */
      'putback': () => e.noPutBack ? ({ tone: 'warn', title: opt.paying ? 'PAYMENT FAILED' : 'NOT TAKEN OFF',
        reason: 'The mint refused it, and the card had already signed for it, so ' + this.fcSats(e.owed, u) + ' can\u2019t go back onto the card. '
          + (e.holder ? 'It comes back to this phone after its date, with RESTORE LOST CARD.' : 'It comes back to the card\u2019s owner after its date.'),
        chip: e.limited ? 'The card\u2019s daily limit stays used for it.' : '', shut: { label: 'OK' } })
        : (e.putBackDone > 0) ? ({ tone: 'warn', title: opt.paying ? 'PAYMENT FAILED' : 'NOT TAKEN OFF',
        reason: 'The mint refused it. ' + this.fcSats(e.putBackDone, u) + ' is back on the card.',
        chip: e.limited ? 'The card\u2019s daily limit stays used for it.' : '' }) : ({ tone: 'warn', title: opt.paying ? 'PAYMENT FAILED' : 'NOT TAKEN OFF',
        reason: 'The mint refused it, and the card had already signed for it. Tap the card again to put ' + this.fcSats(e.owed, u) + ' back on it.',
        chip: e.limited ? 'The card’s daily limit stays used for it.' : '',
        retry: 'TAP CARD', go: () => this.fcWriteAsk({}), shut: { label: 'LATER' } }),
      'misfit': () => ({ tone: 'warn', title: 'NOT AT THIS MINT', reason: said, chip: 'Nothing was taken.' }),
      'misfit-kept': () => ({ tone: 'warn', title: 'KEPT FOR THE CARD', reason: said }),
      'locked': () => ({ tone: 'warn', title: 'THE CARD IS LOCKED',
        reason: opt.resetting ? said : 'Nothing more can be written to it. It can still pay.' }),
      // RESET CARD (software 1.17): the wallet's own words, written for the person
      'has-money': () => ({ tone: 'warn', title: 'MONEY ON THE CARD', reason: said }),
      'change-owed': () => Object.assign({ tone: 'warn', title: 'THE CARD IS OWED CHANGE', reason: said }, again),
      'unsettled': () => Object.assign({ tone: 'warn', title: 'MONEY ON ITS WAY', reason: said }, again),
      'too-soon': () => ({ tone: 'warn', title: 'NOT YET',
        reason: e.date ? 'This card can be taken back after ' + this.fcDay(e.date) + '.' : said }),
      'nothing': () => ({ tone: 'warn', title: 'NOTHING WAS LEFT ON IT', reason: said }),
      // paying out of this phone from a card's screen, and another card was held to it (08a-flashcard.js, `o.only`)
      'wrong-card': () => ({ tone: 'warn', title: 'A DIFFERENT CARD', reason: said }),
      // a card at another mint whose pieces cost more to spend there than its confirmation showed (`fcXmPay`): refused before it signed
      'fee-more': () => ({ tone: 'warn', title: 'NOT PAID', reason: said }),
      /* Paying out of this phone from a card, and the payment was not made after the card had paid this phone for it: what it
       * paid goes back on it, as a till's refusal does, at its next tap (`fcOutBack`). With no route yet, once there is one. */
      'not-paid-out': () => (e.made ? {
        tone: 'warn', title: 'NOT PAID',
        reason: said + ' ' + this.fcSats(this.fcAmt(e), u) + ' goes back on the card: tap it to put it back.',
        chip: this.fcNoPinWords(),
        retry: 'TAP CARD', go: () => this.fcOutWrite(), shut: { label: 'LATER' },
      } : {
        tone: 'warn', title: 'NOT PAID',
        reason: said + ' ' + this.fcSats(this.fcAmt(e), u) + ' goes back on the card once this phone reaches the mint, and the card\u2019s next tap here puts it back.',
        shut: { label: 'OK' },
      }),
    };
    /* A card's set-up (26j-card-wheel.js, `fcSetUpStepsRun`): the route gone between NEXT and the tap is NO CONNECTION, as it is
     * before the tap (`fcSuNoRoute`), with nothing asked of the card; and every refusal keeps the entries, with TRY AGAIN where
     * trying again can work and BACK to the last step, never the start (`fcSuKeepCard`). */
    if (opt.setUp && this.fcSuNoRoute && !kind && this.fcRouteRefusal(e)) {
      const go = opt.again;
      this.fcSuNoRoute(() => (go ? go() : null), said);
      return;
    }
    let spec = (cards[kind] || (() => ({ tone: 'warn', title: 'THAT DID NOT WORK', reason: said + safe })))();
    // (a set-up's TRY AGAIN with another card held up: its entries are the first card's, and nothing was written)
    if (opt.setUp && kind === 'wrong-card') spec = { tone: 'warn', title: 'THAT IS ANOTHER CARD', reason: said, chip: 'Nothing was written to it.' };
    if (opt.setUp && this.fcSuKeepCard && this._fcSuLast) {
      if (!spec.retry && retry && kind !== 'blocked') spec = Object.assign({}, spec, again);
      spec = this.fcSuKeepCard(spec);
    }
    /* (a till's card payment that failed: CHECK BALANCE, GET CHANGE and, for a card with a printed code, PICKUP MONEY, then DISMISS, the
     * same three as PAYMENT RECEIVED, for the card that was tapped, 26zz-till-card.js `fcTillFailPills`; the keeper, 2026-12-03) */
    const tillPills = (opt.paying && this.state && this.state.till && this.fcTillFailPills) ? this.fcTillFailPills() : [];
    if (tillPills.length && (!spec.retry || kind === 'not-enough')) {
      spec = Object.assign({}, spec, { pills: tillPills, pillsFirst: true, shut: { label: 'DISMISS' } });
      delete spec.retry; delete spec.go; delete spec.back;
    }
    this.haptic && this.haptic('error');
    /* (`tapRefusal`: the answer to a tap this screen made, which in a till is the till's own: shown there, 11-cards.js `tillLaterCard`) */
    this.blockedCard('fc-' + (kind || 'failed'), Object.assign({ tapRefusal: true }, spec));
  }

  /* A refusal that asked the mint nothing for want of a route: the wallet's own words for it (`assertRoute`), or the route shut now. */
  fcRouteRefusal(e) {
    const said = String((e && e.message) || '');
    if (/^Foxy is working offline\.|^Foxy is securing its connection\.|^Tor is reconnecting\.|^Foxy is still connecting to Tor\.|^Foxy is not connected to Tor\./.test(said)) return true;
    const W = this.fcW ? this.fcW() : null;
    return !!(W && W.routeOpen && !W.routeOpen());
  }

  /* A time as a person reads it on a card's day: "3:40 PM" for today, and
   * with the day after it for any other. Written out here and not left to the
   * phone's region, as fcDay is. */
  fcWhen(secs) {
    const d = new Date((Number(secs) || 0) * 1000);
    const h = d.getHours();
    const clock = ((h % 12) || 12) + ':' + ('0' + d.getMinutes()).slice(-2) + (h < 12 ? ' AM' : ' PM');
    const t = new Date();
    return (d.getFullYear() === t.getFullYear() && d.getMonth() === t.getMonth() && d.getDate() === t.getDate())
      ? clock : clock + ', ' + this.fcDay(secs);
  }

  /* When, as the card's screen says it under its title: the time of day in the phone's own habit (twelve hours or twenty-four,
   * `txClock`), "11:42am", and the day after it for any other than today. */
  fcAt(ms) {
    const d = new Date(Number(ms) || 0);
    const h = d.getHours(), m = d.getMinutes();
    const mm = (m < 10 ? '0' : '') + m;
    let clock = this.txClock ? String(this.txClock(d)) : (((h % 12) || 12) + ':' + mm + (h < 12 ? ' AM' : ' PM'));
    clock = clock.replace(/\s*([AP])M$/i, (x, p) => p.toLowerCase() + 'm');
    const t = new Date();
    return (d.getFullYear() === t.getFullYear() && d.getMonth() === t.getMonth() && d.getDate() === t.getDate())
      ? clock : clock + ', ' + d.getDate() + ' ' + this.FC_MONTHS[d.getMonth()];
  }

  /* What a till is told when the card's day cannot cover the payment: how much
   * the card can still spend today and when its day turns. `e.left`, `e.turns`
   * and `e.limit` are the card's own, read before the PIN was sent. */
  /* Why a payment was over the limit on one tap: what the tap has left where
   * some of it is used (a tap is ten seconds to the card), or the limit. */
  fcTapRefusal(e) {
    // a card whose limit on one tap is waited for: said as the wait it would be, and what can be taken instead
    // the card does not say what its limit is to a till: only that this was too long to hold it for
    if (e.paced && e.hidden) return 'To pay this the card would have to be held longer than a tap lasts. It has a per tap limit: take it in smaller parts.';
    if (e.paced) {
      return 'To pay this the card would have to be held for ' + e.wait + ' seconds, which is longer than a tap lasts. Its per tap limit is '
        + this.fcBoth(e.limit, this.fcUnitOf(e)) + ': take ' + this.fcBoth(e.left, this.fcUnitOf(e)) + ' or less at a time.';
    }
    if (e.turns > 0 && e.left < e.limit) {
      return 'The card has ' + this.fcBoth(e.left, this.fcUnitOf(e)) + ' left in this tap. Tap it again in ten seconds.';
    }
    return 'The card pays at most ' + this.fcBoth(e.limit || e.left, this.fcUnitOf(e)) + ' in one tap, and this payment is more than that. Charge it in parts, a tap for each.';
  }

  fcLimitRefusal(e) {
    if (e.turns > 0 && e.left < e.limit) {
      return 'The card can still spend ' + this.fcBoth(e.left, this.fcUnitOf(e)) + ' today. Its day turns at ' + this.fcWhen(e.turns) + '.';
    }
    return 'The card can spend ' + this.fcBoth(e.limit || e.left, this.fcUnitOf(e)) + ' in a day, and this payment is more than that.';
  }

  /* The card has signed and the mint has not answered.
   *
   * The one state in which nobody knows yet: the card has marked its pieces
   * spent, and whether they became this phone's is the mint's to say. Asked
   * again every five seconds, a dozen times (FC_CHECK_*; the screen behind
   * the card sheet says CHECKING and STILL CHECKING by the same wait), and
   * never past this screen: the wallet asks again by itself whenever it
   * connects, and the payment is in HISTORY when it lands. */
  fcChecking(id, o) {
    const W = this.fcW();
    const opt = o || {};
    let tries = 0;
    clearTimeout(this._fcCheckT);
    /* The card has signed and the mint has not answered yet: CHECKING (1d), CHARGING for a load, VERIFYING for a read, over the
     * amount the tap was for. */
    const flow = opt.paying ? this.FC_TAP_FLOWS.pay : this.fcTapFlow();
    this.fcFamilyScreen('cardChecking', {
      screen: '1d', title: flow.check, amount: String(opt.tapAmount || ''), dots: 'fast',
      // (a card at another mint: the asking is over, and this phone goes home, `fcXmHome`)
      plain: { label: 'CLOSE', go: () => { clearTimeout(this._fcCheckT); if (opt.xm || opt.away) this.fcXmHome(); } },
    }, 70000);
    const settled = (how, row) => {
      clearTimeout(this._fcCheckT);
      this.hideStage('cardChecking');
      /* A card at another mint: what the mint's answer comes to has been worked out there (`cardSettle`), and this phone goes home
       * before it is said. Its pieces were held for this phone's invoice and never melted, so a late "paid" is the card's, back on
       * it at its next tap, as a payment out of a card's own screen. */
      if (opt.xm || opt.away) this.fcXmHome();
      /* Paying out of this phone: the mint's answer came too late, and the payment it was for was never made. The wallet has
       * owed all of it back to the card (21a-flashcard.js, `cardSettle`), and its next tap puts it back. */
      /* The same for a dollar card's cents held for this phone's own bitcoin invoice (`opt.btc.holding`): the invoice was never
       * paid with them, so they went back to the card too, and are said so. */
      const outKey = opt.send ? opt.send.key : (opt.btc && opt.btc.holding) ? opt.btc.key : opt.xm ? opt.xm.key : '';
      if (how === 'paid' && outKey) {
        const mine = this.fcOwed().filter((x) => x.key === outKey);
        const owed = mine.reduce((n, x) => n + x.amount, 0);
        this.fcFailed({ card: 'not-paid-out', message: 'The mint answered too late, so nothing was paid.', amount: owed || (row && row.change) || 0,
                        unit: (mine[0] && mine[0].unit) || this.fcUnitOf(row || opt.send || { unit: 'usd' }), made: owed > 0 }, opt);
        return;
      }
      if (how === 'paid') {
        if (opt.share) this.fcShareMoved(opt.share, id);
        /* A dollar card paid a dollar receive in cents, straight into this phone's dollars: there is no invoice for its sats to
         * pay (`fcMoved`). And one paid for sats asked has its cents pay the sats invoice (`fcBtcPay`): the cents are not announced. */
        if (opt.usd && this.fcUnitOf(row) === 'usd') { opt.usd = null; this._fcUsd = null; }
        // (only where they pay a code: a dollar receive's card pays none now, its sats announced as they are, `payUsdByCard`)
        if (opt.usd && opt.usd.bolt11) this.fcUsdHush(id);
        if (opt.btc && this.fcUnitOf(row) !== 'usd') opt.btc = null;
        if (opt.btc) this.fcBtcHush(id);
        if (id) opt.entry = id;
        this.fcMoved(opt);
        // the mint's answer came late, and the change it made waits for the card's second tap (RECEIVE)
        if (opt.paying && row && row.change > 0 && !row.refund) this.fcReceiveNow(row.change, this.fcAmt(row), { unit: this.fcUnitOf(row) });
        return;
      }
      if (how === 'spent') { this.fcFailed({ card: 'spent' }, { taken: opt.taken }); return; }
      if (how === 'putback') { this.fcFailed({ card: 'putback', owed: row && row.owed, limited: row && row.limited }, opt); return; }
      if (how === 'bad') { this.fcFailed({ card: 'bad-pieces', message: 'The card gave pieces the mint did not sign. Nothing was paid.' }, opt); return; }
      this.blockedCard('fc-still', { tone: 'warn', title: 'STILL CHECKING',
        reason: 'The mint has not answered. Foxy keeps asking, and this will be in HISTORY when it does.',
        chip: opt.paying ? 'It is not paid until then.' : '' });
    };
    const ask = () => {
      // closed, or timed out: the asking stops with the screen
      if (!this.stageUp('cardChecking')) return;
      W.cardSettle().then((rows) => {
        if (!this.stageUp('cardChecking')) return;
        const mine = (rows || []).filter(r => r.id === id)[0];
        if (mine && mine.state === 'paid') return settled('paid', mine);
        if (mine && mine.state === 'spent') return settled('spent');
        if (mine && mine.state === 'putback') return settled('putback', mine);
        if (mine && mine.state === 'bad') return settled('bad');
        if (!mine) {
          // answered by the wallet's own asking, between two of ours: the entry says which way, and in which unit it was paid
          // the whole of HISTORY, not its last fifty (REL-CONN-44)
          const look = W.transactionByHash ? W.transactionByHash(id)
            : W.transactions(50).then((list) => (list || []).filter(x => x.hash === id)[0] || null);
          return look.then((t) => {
            return settled(t ? 'paid' : 'spent', t ? { unit: t.unit === 'usd' ? 'usd' : 'sat', amount: t.unit === 'usd' ? t.amount : t.sats } : null);
          });
        }
        tries += 1;
        if (tries >= this.FC_CHECK_ASKS) return settled('waiting');
        this._fcCheckT = setTimeout(ask, this.FC_CHECK_EVERY_MS);
        return null;
      }, () => {
        /* An asking that failed (a Tor blip, the mint slow once) is one of the dozen, not the end of them: it ended them all,
         * and the person was shown STILL CHECKING a few seconds in (REL-CONN-44). */
        if (!this.stageUp('cardChecking')) return null;
        tries += 1;
        if (tries >= this.FC_CHECK_ASKS) return settled('waiting');
        this._fcCheckT = setTimeout(ask, this.FC_CHECK_EVERY_MS);
        return null;
      });
    };
    this._fcCheckT = setTimeout(ask, this.FC_CHECK_FIRST_MS);
  }

  /* Money has moved by a card and the screens catch up. A payment is
   * announced by the history pass like any other; a holder's own move is said
   * by the flow that made it (16-history-lists.js keeps the pass quiet). */
  /* The receive screen's invoice watch held while a card that has signed pays the screen directly (`fcPayRun`'s `onPay`), for at most
   * a minute; let go when that payment fails (`fcFailed`), and stopped with the receive when it lands (`fcMoved`, `closeReceive`). */
  fcHoldInvoice() {
    const W = this.fcW();
    const hash = String((this.state && this.state.invoiceHash) || '');
    if (!W || !W.watchHold || !hash || !this._watching || this.state.screen !== 'confirm') return;
    if (W.watchHold(hash, 60000)) {
      this._fcHeldWatch = hash;
      console.log('[foxy] card: signed for this receive; its invoice is asked nothing while the mint answers the card');
    }
  }

  fcLetInvoice() {
    const hash = this._fcHeldWatch;
    this._fcHeldWatch = '';
    const W = this.fcW();
    if (hash && W && W.watchHold) W.watchHold(hash, 0);
  }

  fcMoved(o) {
    const opt = o || {};
    /* A card paid this screen directly: its invoice is marked so (`quoteByCard`), kept, and asked once a launch until it expires, not on
     * every return to Foxy (the XS log, 2026-11-29) */
    if (opt.paying && !opt.usd && !opt.btc && !opt.xm) {
      const W = this.fcW();
      if (this._fcHeldWatch) {
        try { if (W && W.quoteByCard) W.quoteByCard(this._fcHeldWatch); } catch (e) {}
      }
      if (this.state && this.state.invoiceHash && W && W.retireInvoiceRow) {
        try { W.retireInvoiceRow(this.state.invoiceHash); } catch (e) {}
      }
    }
    this._fcHeldWatch = '';
    /* A dollar receive paid by a bitcoin card is not over when the card has paid: the receive screen stays, watching its
     * invoice, and the sats pay that invoice (`fcUsdPay`). A dollar card paid it in cents, and there is no invoice in it
     * (`fcPayRun` puts `usd` down for that). */
    if (opt.usd && opt.usd.bolt11) { this.fcUsdPay(opt.usd); return; }
    // the mirror: a dollar card paid a bitcoin receive's invoice in cents, which pay that invoice (`fcBtcPay`)
    if (opt.btc && opt.btc.bolt11) { this.fcBtcPay(opt.btc); return; }
    // a card at another mint: its pieces held there pay this phone's own invoice from there (`fcXmMelt`)
    if (opt.xm && opt.xm.bolt11) { this.fcXmMelt(opt.xm); return; }
    // (named for the card payment's entry, `opt.entry`, which a till's tip on this screen goes with: 26p-till-tips.js `tillTipBind`)
    // (not one the keeper has as no sale: the sale's code stays up, `fcPayRun`)
    if (opt.paying && !opt.notSale && this.state.screen === 'confirm') this.closeReceive(opt.entry ? String(opt.entry) : '');
    if (opt.paying && this.noteReceived) this.noteReceived();
    this.refreshBalance();
    this.loadHistory();
    if (opt.paying && this.tidyChangeNow) this.tidyChangeNow();
    if (!opt.paying && opt.done) opt.done(opt.after);
  }

  /* The entry that will pay a share of a split bill, noted on the share's row in the bill's ledger (`splitNoteCard`) as soon as it has a
   * name: when the card has signed, before the mint has answered, or when the card has paid while this phone is offline. However late
   * that entry settles (the mint's answer after CHECKING was closed, or found by the wallet's own settling; a card's payment taken
   * offline is received at once), the ledger ticks the share then, and the screens follow it as they follow a share paid by its invoice (`spSyncPaid`). A failure to
   * note it does not stop the payment: the share is then ticked only if the mint answers while the screen is waiting (`fcShareMoved`). */
  fcShareNote(share, hash) {
    const W = this.fcW();
    try {
      if (W && W.splitNoteCard) W.splitNoteCard(share.hash, hash);
    } catch (e) {
      console.warn('[foxy] a share’s card payment could not be noted on its row:', (e && e.message) || e);
    }
  }

  /* A share of a split bill, paid by a card: the mint has given this phone its pieces (`hash`: the payment's entry).
   *
   * The bill's own screens say a share is paid: its row turns green on COLLECTING, and EVERYONE HAS PAID sums them
   * up. So the payment is not announced as well, as a share paid over the tap is not (12-receive.js,
   * `requestPaidHere`): its entry is marked as announced before a history pass can queue it, and one already queued,
   * or held for the change, is let go. Its entry stays in HISTORY as a payment from a card, as the receive screen's
   * does. Then the share is ticked, which also ends the asking about its invoice, and the screen moves on to the next
   * payer (17-split-bill-and-copy.js).
   *
   * A bill that is no longer being collected (stopped by hand while the mint was asked) has no share to tick: the
   * payment is an ordinary one, with its own PAYMENT RECEIVED. */
  fcShareMoved(share, hash) {
    const W = this.fcW();
    try {
      const bill = W && (W.splitRecord ? W.splitRecord() : (W.splitPending && W.splitPending()));
      const row = bill && bill.rows ? bill.rows.filter((r) => r && r.hash === share.hash)[0] : null;
      if (!row) return;
      const entry = String(hash || '');
      if (entry) {
        this.txIsNew(entry);
        this._paidQueue = (this._paidQueue || []).filter((q) => !(q && q.hash === entry));
        if (this._heldConfirm && this._heldConfirm.hash === entry) this._heldConfirm = null;
      }
      // the next share is a new tap, not this one's radio (a fresh screen arms afresh)
      if (this.state.tapArmed) this.setState({ tapArmed: false });
      if (!row.paid) this.spMarkPaid(share.idx, share.hash);
      this.spPaidOnScreen(share.idx, 'by card');
    } catch (e) {
      /* The payment is made whatever this comes to, and what is left of its handling (the change, the confirmation) goes
       * on after it. The ledger is the bill's truth, and the next history pass puts the screen right by it (`spSyncPaid`). */
      console.warn('[foxy] a share paid by a card could not be ticked on screen:', (e && e.message) || e);
    }
  }

  /* ---- being paid by a card (the receive screen's CARD button) -------------- */

  payByCard() {
    const s = this.state;
    /* At a cashier's till, online only (24-render-receive-and-send.js, `recvCardShown`): the card's pieces are swapped into ecash
     * locked to the keeper, for the request on screen (`fcTillReq`), and none of it is this phone's (08d-till.js `tillKeeperFile`). */
    if (this.tillRole && this.tillRole() === 'cashier' && this.offlineNow()) { this.offlineNo('A card payment'); return; }
    // (a card taken at another of the till's mints is that payment's alone: `fcTillAway`)
    this._fcTillAway = null;
    // a till that takes both: the card pays in what it holds, and it stays in that (`payBothByCard`)
    if (this.tillBoth && this.tillBoth()) { this.payBothByCard(); return; }
    // a receive into the dollar balance: a dollar card pays its cents, a bitcoin card the dollar invoice's sats (`payUsdByCard`)
    if (s.recvUnit === 'usd' && this.walletNow && this.walletNow('receive') === 'usd') { this.payUsdByCard(); return; }
    const W = this.fcW();
    if (!W) return;
    const sats = (!s.invoiceIsAddress && W.amountOf && W.amountOf(s.invoice)) || this.wantedSats();
    if (!(sats > 0)) { this.toast('Enter an amount first.', true); return; }
    this.fcPayBegin(sats);
  }

  /* ---- a till that takes both, paid by a card ----------------------------------------------------------------------
   *
   * The card is asked the price in each currency, the dollars typed (or the sats typed put into cents at this phone's price)
   * and the sats they come to, and pays in the one it holds, which stays in that one: a dollar card's cents are dollars here,
   * a bitcoin card's sats are sats, and no invoice is paid with either, so nothing is converted and no fee is paid for it (the
   * keeper, 2026-11-02: "the POS will accept the dollars as dollars to save any conversion fees and to make things faster").
   * The invoice on screen, in the till's main, is for a card at a mint the till does not take, which pays it from there
   * (`fcXmBegin`); a card at another mint the till does take is taken there (`fcTillAway`). */
  payBothByCard() {
    const s = this.state;
    const W = window.FoxyWallet;
    if (this.cardFlowBusy && this.cardFlowBusy()) return;
    const main = this.tillMain ? this.tillMain() : 'sat';
    const cents = Math.round(Number(main === 'usd' && s.recvAmount != null ? s.recvAmount : (this.centsTyped ? this.centsTyped() : 0)) || 0);
    const sats = main === 'sat'
      ? Math.round(Number((!s.invoiceIsAddress && W && W.amountOf && W.amountOf(s.invoice)) || this.wantedSats()) || 0)
      : Math.round(Number(this.wantedSats()) || 0);
    if (!(cents > 0) && !(sats > 0)) { this.toast('Enter an amount first.', true); return; }
    // (`both`: no invoice for a bitcoin card's sats to pay, as a dollar receive's has, `fcPayRun`)
    const usd = { cents, bolt11: '', hash: '', sats: 0, both: true, main };
    if (W && W.cardOnline && !W.cardOnline()) {
      if (!(W.cardOffline && W.cardOffline()) || !this.fcW()) { this.offlineNo('A card payment'); return; }
      this.fcPayStart(sats, true, null, null, usd);
      return;
    }
    if (!this.fcW()) return;
    if (this.offlineNow()) { this.offlineNo('A card payment'); return; }
    console.log('[foxy] card: a till in both asks the card for ' + cents + ' cents or ' + sats + ' sats, whichever it holds');
    this.fcPayStart(sats, false, null, null, usd);
  }

  /* A card whose money is at another of the keeper's till's mints, not the one the phone is on (`fcXmBegin`): taken there, in
   * what it holds, as a phone's token at that mint is (the keeper, 2026-11-02), with no crossing and no invoice. The phone
   * visits the card's mint for the tap (`fcXmGo`, the same visit a card paying from its mint makes), the card pays this
   * phone's pile there as it pays one at the mint the phone is on, and the phone comes home when the card's part is over
   * (`fcTillAwayHome`). A dollar till's code is not handed to a bitcoin card there: dollars only. */
  fcTillAway(e, sats, usd) {
    const x = { mint: this.fcMintKey(e.mint), tillAway: true };
    const ask = (usd && !usd.both) ? { cents: Math.round(Number(usd.cents) || 0), bolt11: '', hash: '', sats: 0 } : usd;
    const n = (usd && !usd.both) ? 0 : sats;
    this._fcTillAway = x;
    /* (the card's change or put-back owed at that mint goes on from here too, whatever mint this phone is at by then, `fcWriteAsk`:
     * a change tap dismissed and asked again from home was A DIFFERENT MINT and SWITCH MINT, which the till throws out, POS-H2) */
    this._fcXmAt = Object.assign({}, this._fcXmAt || {}, { [x.mint]: true });
    console.log('[foxy] card: its money is at ' + x.mint + ', one of the till’s mints; taken there');
    this.fcXmGo(x, () => this.fcPayStart(n, false, null, null, ask));
  }

  /* Home from a card taken at another of the till's mints, once the card's part is over: at once, or where change is still to
   * go back on at a second tap, when that is done (a card flow no longer running), and in ten minutes whatever. */
  fcTillAwayHome() {
    const x = this._fcTillAway;
    this._fcTillAway = null;
    clearTimeout(this._fcTillAwayT);
    if (!x) return;
    const until = Date.now() + 600000;
    const go = () => {
      // (and a change tap asked for, in its pause before the sheet: `fcReceiveNow`)
      if (((this.cardFlowBusy && this.cardFlowBusy()) || this._fcReceiveT) && Date.now() < until) { this._fcTillAwayT = setTimeout(go, 1500); return; }
      this._fcTillAwayT = null;
      this.fcXmHome();
    };
    go();
  }

  /* ---- a dollar receive, paid by a card -----------------------------------------------------------------------------
   *
   * A card holds one kind of money, and which is known only once it is tapped, so the till asks in both where it can and the
   * card pays the one it holds, in one tap (08a-flashcard.js, `cardAsks`).
   *
   * A dollar card pays the cents asked, straight into this phone's dollars: a dollar is a dollar, and no invoice, no price
   * and no melt come into it. It needs no code on screen, so CARD is there before the mint has made the invoice, and with no
   * route (24-render-receive-and-send.js, `recvCardShown`); with no route the card signs its cents over to this phone as a
   * bitcoin card signs its sats (`cardKeepSigned`).
   *
   * A bitcoin card is asked for sats as well: the dollars shown, at this phone's own price, as a tap pays a dollar price in
   * sats (`sats4usd`, tests/sats-for-dollars-tap.js). Online or not, nothing waits for the mint's dollar invoice: that code is
   * for a Lightning payer, and a card tapped the moment the screen opened was held up by it for nothing (the keeper,
   * 2026-11-02). The card's sheet says the dollars with the sats under them, which is the figure its holder agrees to by
   * paying; the price is kept with the payment (`terms`), and the sats become dollars once they have settled with the mint
   * (`convert`), as the offline payment's always have. With no price, one too old, or a build that cannot turn sats into
   * dollars (`W.convertOne`), a bitcoin card is asked for nothing it holds, and is told why once it is read (`fcFailed`, before
   * its PIN); a dollar card pays as ever. With the card's switch off and no route, the words are the ones a card payment with
   * no connection always has.
   *
   * A card at another mint than this phone's pays the code on screen from its own mint, with the charge shown first
   * (`fcXmBegin`): that one does need the code, and waits for it there. */
  payUsdByCard() {
    const s = this.state;
    const W = window.FoxyWallet;
    // (a cashier's till, online only, as `payByCard`)
    if (this.tillRole && this.tillRole() === 'cashier' && this.offlineNow()) { this.offlineNo('A card payment'); return; }
    /* A card flow already going (a sheet up, its PIN asked, a card asking to be tapped again): CARD starts no second one. */
    if (this.cardFlowBusy && this.cardFlowBusy()) return;
    // the cents asked, as the receive screen holds them, or as typed while the mint is still making the code
    const cents = Math.round(Number(s.recvAmount != null ? s.recvAmount : (this.centsTyped ? this.centsTyped() : 0)) || 0);
    const cardOff = !!(W && W.cardOnline && !W.cardOnline());
    if (cardOff && (!(W.cardOffline && W.cardOffline()) || !this.fcW())) { this.offlineNo('A card payment'); return; }
    if (!cardOff) {
      if (!this.fcW()) return;
      if (this.offlineNow()) { this.offlineNo('A card payment'); return; }
    }
    if (!(cents > 0)) { this.toast('Enter an amount first.', true); return; }
    const lp = (W && W.lastPrice && W.lastPrice()) || { rate: 0, at: 0, ageMs: 0 };
    const old = !(lp.rate > 0) || !!(W.priceTooOld && W.priceTooOld(lp.at));
    // (no invoice in it: a bitcoin card's sats are kept as bitcoin until they settle and convert, and announced as they land)
    const usd = { cents, bolt11: '', hash: '', sats: 0 };
    if (!W.convertOne || old) {
      // why a bitcoin card is not asked for sats here, said if one is tapped (`fcFailed`)
      usd.satsWhy = !W.convertOne ? 'build' : lp.rate > 0 ? 'old' : 'none';
      usd.price = lp;
      this.fcPayStart(0, cardOff, null, null, usd);
      return;
    }
    const sats = Math.round(cents / 100 / lp.rate * 1e8);
    console.log('[foxy] card: a dollar receive asks a bitcoin card for ' + sats + ' sats at this phone’s price, with no invoice waited for');
    // the price is this phone's own (`own`), which the payment's screens and history say it is
    this.fcPayStart(sats, cardOff, null, null, usd, { usd: cents, rate: lp.rate, ageMs: lp.ageMs, seenAt: lp.at, convert: true, own: true });
  }

  /* Whether the dollar code `hash` is being paid by a card at this moment: tapped, its PIN asked for, waiting for the
   * mint, or its sats on their way to the invoice. The receive screen does not swap it for a new code meanwhile
   * (12-receive.js, `recvClockTick`), which would leave the sats paying a code nobody is watching. */
  /* Whether the dollar code on screen is being paid by a card's sats right now, or was paid moments ago and its dollars are
   * landing: melting, pending with the mint, or paid with the watch's twenty seconds running (`fcUsdPay`, `fcUsdLand`). */
  fcUsdLanding() {
    const u = this._fcUsd;
    const hash = this.state && this.state.invoiceHash;
    if (!u || !hash || u.hash !== hash || u.done) return false;
    /* Pending with the mint, and the wallet holds that melt no longer: the mint has answered (`fcUsdHolds` takes it from here). It is
     * not landing on the card's word: a melt that failed kept VERIFYING up, and CARD saying the code was paid, until the code's clock
     * ran out. */
    if (u.pending && !this.fcUsdInFlight(u)) {
      if (this.hideStage && (!this.stageUp || this.stageUp('paidCheck'))) this.hideStage('paidCheck');
      return false;
    }
    return !!(u.melting || u.pending || (u.landingUntil && u.landingUntil > Date.now()));
  }

  fcUsdHolds(hash) {
    // a card at another mint paying this very code from there (`fcXmPay`): kept until that payment is over
    const x = this._fcXmLive;
    if (x && hash && x.hash === hash) return true;
    /* Its melt at the card's mint pending, with this phone home again: kept until the mint answers it (the wallet's own asking settles
     * it), then twenty seconds for the watch, as a card's sats paying a dollar code (POS-L2). */
    const xp = this._fcXmPending;
    if (xp && hash && xp.hash === hash) {
      if (this.fcUsdInFlight(xp)) return true;
      if (!xp.until) xp.until = Date.now() + 20000;
      if (Date.now() < xp.until) return true;
      this._fcXmPending = null;
    }
    /* A dollar card's cents paying this very bitcoin code (`fcBtcPay`): kept while they melt, and while that melt is with the mint
     * unanswered (CRD-L4). */
    const b = this._fcBtcLive;
    if (b && hash && b.hash === hash && !b.done) {
      if (b.melting || this.fcUsdInFlight(b)) return true;
    }
    const u = this._fcUsd;
    if (!u || !hash || u.hash !== hash || u.done) return false;
    /* Its sats' payment with the mint, unanswered: the code is the one being paid, and stays until the mint answers
     * (the wallet's own asking settles it). Answered, the screen's watch is asked at once, and has its twenty seconds. */
    if (u.pending) {
      if (this.fcUsdInFlight(u)) return true;
      u.pending = false;
      u.landingUntil = Date.now() + 20000;
      this.fcUsdLand(u);
    }
    // paid, and the watch about to say so: twenty seconds for the mint's answer, before a new code may be asked for
    if (u.landingUntil && Date.now() < u.landingUntil) return true;
    return !!u.melting || this.cardFlowBusy() || !!(this.stageUp && this.stageUp('cardChecking'));
  }

  /* What the screen behind the card's sheet says the payment is: the dollars asked, with the sats the card pays under
   * them, for a dollar receive; and for every other payment what it always said. */
  /* An offline dollar receive (`terms`, from `payUsdByCard`) is said the same way, in the dollars asked: it has no invoice. */
  /* A dollar receive asks a bitcoin card for sats only where there are sats to ask (`payUsdByCard`): with none, nothing is
   * under the dollars. And a dollar card asked for sats (`fcOtherUnit`): the cents it pays, with the sats asked under them
   * and whose price made the one of the other, and the sheet saying what the hold pays. */
  fcPayLook(sats, usd, terms) {
    // a card at another mint: what it pays from there, its fee in it (`fcXmPay`)
    if (terms && terms.xm) {
      const u = terms.payUnit === 'usd' ? 'usd' : 'sat';
      const main = this.fcPrice(terms.pay, u);
      return { amount: main, amountSub: (u === 'sat' && main.charAt(0) === '$' ? this.fcSats(terms.pay) + ', ' : '') + 'its fee included',
               sheet: 'Hold to pay ' + main };
    }
    if (terms && terms.payUnit === 'usd') {
      return {
        amount: this.fcFig(terms.pay, 'usd'),
        amountSub: this.fcFig(terms.sats, 'sat') + (terms.online ? ' at ' + this.fcRateWho()
          : ' at this phone’s price, seen ' + this.agoWords(terms.ageMs)),
        sheet: 'Hold to pay ' + this.fcFig(terms.pay, 'usd'),
      };
    }
    const cents = usd ? usd.cents : (terms && terms.usd > 0) ? terms.usd : null;
    if (cents === null) return { amount: this.fcPrice(sats) };
    const look = { amount: '$' + this.usd(Math.round(Number(cents) || 0) / 100) };
    if (Math.round(Number(sats) || 0) > 0) look.amountSub = this.fcSats(sats);
    /* A card of software 1.23 whose holder chose its bitcoin to pay a dollar receive (`fcPayChoose`): the chosen currency's figure big,
     * the other under it. */
    const from = (this._fcFrom && Date.now() - this._fcFrom.at < 180000) ? this._fcFrom.unit : '';
    if (from === 'sat' && look.amountSub) return { amount: look.amountSub, amountSub: look.amount };
    return look;
  }

  // "Forge's rate": whose rate a dollar card's cents for sats are at, online (26i-swap.js, `swapRateWho`)
  fcRateWho() {
    if (this.swapRateWho) return this.swapRateWho();
    const who = String((this.mintName && this.mintName()) || 'the mint');
    return who + (/s$/i.test(who) ? '’' : '’s') + ' rate';
  }

  /* What a card is asked to pay, in each unit the till takes, for the wallet to pick by the card's unit (08a-flashcard.js,
   * `cardAsks`): the figures this payment's steps carry, as a list. A payment out of this phone from a card's screen (`send`)
   * is in the card's own unit. A dollar card asked for sats and agreed to (`terms.payUnit`) pays the cents agreed. A dollar
   * receive asks dollars, and sats as well where there are some to ask a bitcoin card for. Any other is the sats asked. */
  fcAsks(sats, usd, terms, send) {
    const n = Math.max(0, Math.round(Number(sats) || 0));
    if (send) return [{ unit: send.unit === 'usd' ? 'usd' : 'sat', amount: n }];
    // a card at another mint pays the total its mint quoted, in its own unit (`fcXmPay`)
    // (what the hold needs: the most it comes to with its mint's fee on the card's own pieces is `pay`, held to by `feeMost`)
    if (terms && terms.xm) return [{ unit: terms.payUnit === 'usd' ? 'usd' : 'sat', amount: Math.max(0, Math.round(Number(terms.want || terms.pay) || 0)) }];
    if (terms && terms.payUnit === 'usd') {
      // (what the payment keeps of the agreement: the figures and whose price, not the mint's quote, which `fcBtcPay` keeps)
      const kept = { payUnit: 'usd', pay: terms.pay, sats: terms.sats, rate: terms.rate, ageMs: terms.ageMs, seenAt: terms.seenAt, own: terms.own, convert: terms.convert };
      return [{ unit: 'usd', amount: Math.round(Number(terms.pay) || 0), terms: kept }];
    }
    if (!usd) return [Object.assign({ unit: 'sat', amount: n }, terms ? { terms } : {})];
    // (dollars asked only where there are cents to ask: a receive under a cent asks no card for $0.00, which every card refuses, CRD-M6)
    const cents = Math.max(0, Math.round(Number(usd.cents) || 0));
    const asks = cents > 0 ? [{ unit: 'usd', amount: cents }] : [];
    /* (a cashier's till in dollars alone: a bitcoin card's sats would pay the dollar invoice by a melt of this phone's, and what a card pays
     * here is the keeper's, locked, which this phone cannot spend: the cents alone are asked, `fcTillReq`) */
    if (!usd.both && cents > 0 && this.tillRole && this.tillRole() === 'cashier') return asks;
    if (n > 0 || !asks.length) asks.push(Object.assign({ unit: 'sat', amount: n }, terms ? { terms } : {}));
    return asks;
  }

  // the figure of this payment asked in `unit`, or the sats where none is (what a screen says the payment was)
  fcAskIn(unit, sats, usd, terms, send) {
    const a = this.fcAsks(sats, usd, terms, send).filter((x) => x.unit === unit)[0];
    return a ? a.amount : Math.round(Number(sats) || 0);
  }

  /* The card's sats are this phone's: their entry is not a payment of its own to announce (the dollars are), and they pay
   * the dollar invoice. */
  fcUsdHush(hash) {
    const entry = String(hash || '');
    if (!entry) return;
    this.txIsNew(entry);
    this._paidQueue = (this._paidQueue || []).filter((q) => !(q && q.hash === entry));
    if (this._heldConfirm && this._heldConfirm.hash === entry) this._heldConfirm = null;
  }

  /* The sats the card paid, paying the dollar invoice it was tapped for. The fee is asked first so that the payment's own
   * entry is known before it is written, and is not announced as a payment sent: it is the other half of the dollars
   * arriving. Paid, the receive screen's own watch of the invoice says PAYMENT RECEIVED in dollars. Not paid, the sats are
   * in the bitcoin balance, and said so. */
  fcUsdPay(usd) {
    const W = this.fcW();
    this.refreshBalance();
    this.loadHistory();
    if (!W || usd.melting || usd.done) return;
    console.log('[foxy] card: ' + usd.sats + ' sats taken; they pay the dollar invoice on screen');
    /* The code ran out while the card was read (a PIN, a card held, a tap finished later), or has too few seconds left
     * for the fee's question and the melt to reach the mint in time: the mint refuses a melt of it, so none is sent, and
     * the sats are this phone's bitcoin. The screen moves on to a new code. */
    if (usd.ends && usd.ends - Date.now() < 5000) {
      usd.done = true;
      this.fcUsdKept(usd, null, 'The code ran out while the card paid.');
      return;
    }
    usd.melting = true;
    /* VERIFYING over the code, from the card's payment until PAYMENT RECEIVED: the code stayed on screen for the seconds
     * the mint took and read as unpaid, and the owner tapped the card at it again. The receive's watch takes this screen
     * down as it says paid (12-receive.js); a refusal takes it down here, and a payment the mint has not answered keeps it
     * up with that said. */
    this.fcUsdVerifying(usd, 'The card paid ' + this.fcPaidWords(usd.sats, 'sat') + '. Foxy is confirming the payment with your mint.', 60000);
    const end = (paid) => {
      usd.melting = false;
      if (paid) usd.landingUntil = Date.now() + 20000; else usd.done = true;
      if (!paid && this.hideStage) this.hideStage('paidCheck');
      this.refreshBalance();
      this.loadHistory();
    };
    // with the mint and unanswered: the code is held until it answers (`fcUsdHolds`), and the dollars may yet land
    const waiting = () => {
      usd.melting = false;
      usd.pending = true;
      this.fcUsdVerifying(usd, 'The card paid ' + this.fcPaidWords(usd.sats, 'sat') + '. The mint has not answered yet; the dollars land when it does.', 120000,
        'The mint has not answered yet. The dollars land when it does.');
      this.refreshBalance();
      this.loadHistory();
      this.fcUsdWaiting();
    };
    /* The mint's fee is paid from this phone's bitcoin, beside the card's sats. Where that cannot cover it, nothing is
     * sent, and the reason is said in plain words rather than as the wallet's sum of sats needed and held. */
    const noFee = 'This phone\u2019s bitcoin could not cover the mint\u2019s fee.';
    const quote = W.quoteFee ? W.quoteFee(usd.bolt11, { unit: 'sat' }) : Promise.resolve(null);
    Promise.resolve(quote).then((q) => {
      if (q && q.quote && q.quote.quote) this.txIsNew(String(q.quote.quote));
      const need = (q && W.payNeed) ? W.payNeed(q.amount, q.feeReserve, { unit: 'sat' }) : null;
      if (need && !need.ok) { const e = /** @type {any} */ (new Error(noFee)); e.plain = noFee; throw e; }
      // this phone's own invoice, paid from its own bitcoin: one leg of its own money (`leg`), never a QUICK CODE on the card
      return W.pay(usd.bolt11, () => {}, q ? { unit: 'sat', quote: q, leg: true } : { unit: 'sat', leg: true });
    }).then((paid) => {
      if (paid && paid.hash) this.txIsNew(String(paid.hash));
      if (paid && paid.pending) { waiting(); return; }
      end(true);
      this.fcUsdLand(usd);
    }, (e) => {
      /* Not refused: with the mint, its answer not in (the payment is held, and the wallet's own asking settles it). The
       * sats are not in the bitcoin balance to be said to be, and the dollars may yet land. */
      if ((e && e.pending) || this.fcUsdInFlight(usd)) { waiting(); return; }
      end();
      this.fcUsdKept(usd, e, e && e.plain);
    });
  }

  /* The VERIFYING screen over the dollar code a card has paid (the receive's `paidCheck` stage, as a tap payment's
   * "Confirming payment"): what the card paid and what Foxy is waiting on. CLOSE shows the code again, where CARD says the code
   * is paid already (`fcUsdLanding`). Not drawn where the code is no longer the one on screen. */
  fcUsdVerifying(usd, body, forMs, words) {
    if (!usd || this.state.invoiceHash !== usd.hash || this.state.screen !== 'confirm') return;
    this.fcCardVerifying(body, forMs, this.stageMoney(usd.sats, 'sat'), words);
  }

  /* An amount a card paid, said dollars first with the sats in brackets ("$5.00 (₿6,182)"), as the owner reads figures; sats alone
   * where this phone has no price. A dollar card's cents are dollars alone. */
  fcPaidWords(amount, unit) {
    if (unit === 'usd') return this.unitFigure(amount, 'usd');
    const m = (this.px && this.px() > 0 && this.money) ? this.money(amount) : null;
    return (m && m.main && /\$/.test(m.main)) ? m.main + ' (' + this.fcSats(amount) + ')' : this.fcSats(amount);
  }

  /* The card has paid, and Foxy is confirming the payment with the mint: CHECKING (1d) over what it paid, `amount`. `body` is the
   * diary's line; `words`, said under the dots, only where there is something more to know than that it is being checked. */
  fcCardVerifying(body, forMs, amount, words) {
    if (this.hideConnecting) this.hideConnecting();
    console.log('[foxy] blocked: paidCheck \u2014 ' + body);
    if (this.fcFamilyScreen) {
      this.fcFamilyScreen('paidCheck', { screen: '1d', title: this.FC_TAP_FLOWS.pay.check, amount: String(amount || ''), dots: 'fast',
        words: String(words || ''), plain: { label: 'CLOSE', go: () => {} } }, forMs || 60000);
      return;
    }
    const o = { art: 'phone', title: 'Verifying', dots: true, forMs: forMs || 60000, body, button: 'CLOSE', go: () => {} };
    // (the tap screens' `waitingScreen` where the app has it; the stage itself where a page has only the card's methods)
    if (this.waitingScreen) this.waitingScreen('paidCheck', o);
    else if (this.stageScreen) this.stageScreen('paidCheck', o);
  }

  // whether the wallet still holds a melt of this dollar invoice whose outcome the mint has not given
  fcUsdInFlight(usd) {
    const W = window.FoxyWallet;
    const want = String((usd && usd.bolt11) || '').toLowerCase();
    if (!want || !W || !W.pendingMelts) return false;
    return W.pendingMelts().some((m) => m && m.bolt11 && String(m.bolt11).toLowerCase() === want);
  }

  // the sats' payment of the dollar invoice is with the mint, unanswered: the dollars land when it answers
  fcUsdWaiting() {
    console.log('[foxy] card: the dollar invoice’s payment is pending with the mint');
    this.toast('The mint has not answered yet. The dollars land when it does.', true);
  }

  /* The invoice is paid: the receive screen's watch of it is asked now rather than at its next turn. Where the watch has
   * ended (the card took longer than the code's minute and a quarter), the same watch is begun again for it, while the
   * screen still shows that code; otherwise the wallet's own asking claims it, and HISTORY says so. */
  fcUsdLand(usd) {
    const W = this.fcW();
    // the mint that made the code has just said the melt into it is paid: the watch claims it at once, with no question first
    if (W && W.watchKick && W.watchKick(usd.hash, 20000, { paid: true })) return;
    const s = this.state;
    /* The code has run out by now, so its clock counts the watch's own twenty seconds rather than a minute it does not
     * have; then a new code is asked for. */
    if (s.screen === 'confirm' && s.recvUnit === 'usd' && s.invoiceHash === usd.hash && usd.run === this._invoiceRun && this.usdInvoiceUp) {
      this.usdInvoiceUp({ hash: usd.hash, bolt11: usd.bolt11, amount: usd.cents, expiresIn: 20, expiresAt: Date.now() + 20000 }, usd.run);
    }
  }

  // the card paid and the dollar invoice did not take its sats: they are this phone's bitcoin
  fcUsdKept(usd, e, plain) {
    const W = this.fcW();
    if (this.hideStage) this.hideStage('paidCheck');
    const said = String(plain || (e ? (W && W.reason ? W.reason(e) : e.message) : '') || '').trim();
    console.log('[foxy] card: the dollar invoice was not paid; the card’s sats stay in bitcoin — ' + said);
    this.haptic && this.haptic('error');
    this.blockedCard('fc-usd-kept', {
      tone: 'warn', title: 'PAID IN BITCOIN',
      reason: 'The card paid ' + this.fcSats(usd.sats) + ', and the mint did not turn it into dollars.'
        + (said ? ' ' + said.replace(/\.?$/, '.') : '') + ' It is in your bitcoin balance.',
      shut: { label: 'OK' },
    });
  }

  /* CARD on a payer's own screen of a split bill: that payer's share, taken as the receive screen's CARD takes an
   * invoice, in every way but one. It is the bill's own share that is paid, and the screen is told so (`fcShareMoved`).
   *
   * The share is the row of the bill's ledger that the code on this screen was made for, and its amount the row's, so
   * the card pays what the code says. Until the code is made there is no row to settle, and a share that is paid
   * has nothing left to pay. */
  payShareByCard(idx) {
    const W = this.fcW();
    if (!W) return;
    const code = (this.state.spInvoices || [])[idx] || '';
    const bill = W.splitPending && W.splitPending();
    const row = code && bill && bill.rows ? bill.rows[idx] : null;
    const sats = row ? Math.round(Number(row.sats) || 0) : 0;
    if (!row || row.bolt11 !== code || !(sats > 0)) { this.toast('That share\u2019s invoice is still being made.', true); return; }
    if (row.paid) { this.toast('That share is already paid.', true); return; }
    // a card's payment for it is still being checked (`splitNoteCard`): a second card would pay it twice
    if (row.card && (!W.splitCardOpen || W.splitCardOpen(row.card))) {
      this.toast('A card is already paying that share. Wait for it to finish.', true);
      return;
    }
    this.fcPayBegin(sats, { idx: Number(idx), hash: row.hash });
  }

  /* Where a card payment begins, for the receive screen's invoice and for a share of a bill alike. `share`: the share
   * of a split bill this payment is for (its place in the bill, and its row's hash), and none for an invoice. It is
   * carried through every step the payment can be taken up by again (the PIN's pad, a wrong PIN's TRY AGAIN, a card
   * that left part way), so that it is the same share that is ticked when the mint says paid. */
  fcPayBegin(sats, share) {
    const W = this.fcW();
    /* The dollar code on screen has been paid by a card already, and its dollars are landing (the card's sats are with the
     * mint, or paid and the code's watch about to say so): no second sheet, which read the card again for the same code and
     * refused it as short. The owner tapped twice in the seconds between the card's payment and PAYMENT RECEIVED. */
    if (!share && this.fcUsdLanding()) {
      this.toast('The card has paid this code. The dollars land in a moment.', true);
      return;
    }
    /* No route to the mint: a card still pays, with nothing asked of the person. The wallet takes it only from a card
     * that proves its money with the mint's own proofs and has a week or more left on it, and only an exact set of its
     * pieces; the card signs the swap over to this phone, which nobody else can use, and this phone settles it with the
     * mint when it is online (08a-flashcard.js, `cardKeepSigned`). A card it cannot take so is refused before its PIN.
     * The switch off (`cardOffline`), a card payment needs a connection, as any other does. */
    if (W.cardOnline && !W.cardOnline()) {
      if (W.cardOffline && W.cardOffline()) { this.fcPayStart(sats, true, share); return; }
      this.offlineNo('A card payment');
      return;
    }
    if (this.offlineNow()) { this.offlineNo('A card payment'); return; }
    this.fcPayStart(sats, false, share);
  }

  /* The CARD button: the sheet comes up and the card is tapped at once, with no PIN asked for first. A card
   * with no PIN, or one whose no PIN limit covers the payment, pays in this tap. Any other says so (the sheet
   * ends with "Enter the card\u2019s PIN"; software before 1.16 always does), and the PIN pad comes up for a
   * second tap (`fcPayAsk`, from the rejection in `fcPayRun`). `offline`: this phone has no route, and the card
   * signs the payment over to it to be settled later (`fcPayBegin`). */
  /* `usd`: a dollar receive this payment is for (`payUsdByCard`), carried as `share` and `send` are, or none. `terms`: an
   * offline dollar receive's price, kept with the payment so its sats become dollars once it settles (`payUsdByCard`). */
  fcPayStart(sats, offline, share, send, usd, terms) {
    // a new payment: no card yet that a PIN would be for (`_fcPinCard`, set by the card's answer)
    this._fcPinCard = null;
    // (Build 32) the beta reports' `card.pay`, from this first tap (`fcBetaBegin`)
    this.fcBetaBegin('pay');
    this.fcPayRun(sats, '', offline, false, share, send, usd, terms);
  }

  /* The card's PIN, for the second tap: asked for after the card has said it wants one, or after a wrong
   * one. TAP AGAIN pays with it. `cardUnit`: the unit of the card that asked for it, where it said (its `pin-needed`):
   * a dollar card is told the cents it pays, whatever else the till asked. */
  /* A card whose no-PIN total is used up (6A9E): LIMIT REACHED. ENTER PIN., in the card's style, and ENTER PIN goes on to the PIN
   * (`then`), with which the same payment is signed. Nothing was signed or taken. */
  FC_LIMIT_REACHED = 'This card has paid all it pays without its PIN. With its PIN this payment goes through.';
  fcLimitReached(then) {
    this.blockedCard('fc-limit-reached', {
      tone: 'warn', title: 'LIMIT REACHED. ENTER PIN.',
      reason: this.FC_LIMIT_REACHED,
      retry: 'ENTER PIN', go: () => then(),
      shut: { label: 'CANCEL', tap: () => { if (this.fcTapClose) this.fcTapClose(); } },
    });
  }

  /* The design's notice before the PIN where a card pays this phone with no route and makes its own change (`offlineChange` on the refusal
   * that asked for the PIN): what it pays, and what it gets back once this phone is online. Said once, for that pad. */
  fcPayNoteWords(offline) {
    const n = this._fcPayNote;
    this._fcPayNote = null;
    if (!offline || !n || !(n.back > 0)) return '';
    const u = n.unit === 'usd' ? 'usd' : undefined;
    // (and the tail of it, made by this phone once online and not by the card: said apart, 08a2-offline-tail.js)
    const tail = Number(n.tail) > 0 ? ' ' + this.fcPrice(n.tail, u) + ' of change goes back to the card once this phone is online.' : '';
    return ' This phone is offline. The card pays ' + this.fcPrice(n.pays, u) + ' and gets ' + this.fcPrice(n.back, u) + ' back once this phone is online.' + tail;
  }

  fcPayAsk(sats, offline, resuming, share, send, usd, terms, cardUnit) {
    const figure = this.fcPayFigure(sats, send, usd, terms, cardUnit);
    this.fcAskPin({
      title: 'CARD PIN',
      subtitle: 'To pay ' + figure + '. The card’s owner types its PIN here.' + this.fcPayNoteWords(offline),
      cta: 'TAP AGAIN',
      // a card at another mint: backing out of the pad ends the visit to its mint (`fcXmHome`)
      /* and the currency its holder chose for this payment is this payment's alone (`fcPayChoose`): backed out of, the next payment asks
       * again */
      onBack: () => { this._fcFrom = null; if (terms && terms.xm) this.fcXmHome(); if (this._fcTillAway) { this._fcTillAway = null; this.fcXmHome(); } },
    }, (pin) => this.fcPayRun(sats, pin, offline, resuming, share, send, usd, terms));
  }

  // what a card payment's PIN pad says it pays (`fcPayAsk`)
  fcPayFigure(sats, send, usd, terms, cardUnit) {
    let figure;
    // a card at another mint: the total it pays from there, its fee in it (`fcXmPay`)
    if (terms && terms.xm) {
      figure = this.fcBoth(terms.pay, terms.payUnit === 'usd' ? 'usd' : 'sat') + ', its fee included';
    } else if (terms && terms.payUnit === 'usd') {
      figure = this.fcFig(terms.sats, 'sat') + ' for ' + this.fcFig(terms.pay, 'usd')
        + (terms.online ? ' at ' + this.fcRateWho() + ', its fee included' : ' at this phone’s price, seen ' + this.agoWords(terms.ageMs));
    } else if (cardUnit === 'usd') {
      // a dollar card pays the cents asked of it, exactly
      figure = this.fcSats(this.fcAskIn('usd', sats, usd, terms, send), 'usd');
    } else if (usd || (terms && terms.usd > 0)) {
      // a dollar receive: the dollars asked, with the sats the card pays after them
      figure = this.fcPayLook(sats, usd, terms).amount + ' (' + this.fcSats(sats) + ')';
    } else {
      figure = this.fcBoth(sats);
    }
    return figure;
  }

  /* A card payment is two taps, and is said as two every time, so a person
   * learns one way of paying: SEND (the card signs no more than two pieces and
   * is let go), VERIFY (this screen, while the mint swaps them), RECEIVE (the
   * change goes back on, with no PIN) and COMPLETE. Paid exactly, there is
   * nothing to receive, and the payment is complete at once. With no route
   * it is one tap: only an exact set is taken then. */
  /* `resuming`: the same payment, taken up again after the card left part way
   * through: the card signs only what it had not (08a-flashcard.js, `cardHeld`). `share`: the share of a split bill
   * this payment is for (`payShareByCard`), or none. `send`: the card paying out of this phone (SEND on the card's own
   * screen, `fcOutNext`): the tap is a till's in every way, and what the card pays is held for that payment (`fcOutPay`)
   * and is not this phone's; { to, key, unit, inv | found, quote }. */
  /* The card is asked in every unit the till takes (`fcAsks`) and pays in the one it holds, so the result says which
   * (`r.unit`), and its figures are in that unit: a dollar card's cents are `amount`, with `sats` 0. */
  fcPayRun(sats, pin, offline, resuming, share, send, usd, terms) {
    const W = this.fcW();
    /* A card at another mint than this phone's, paying this phone's own invoice from there (`fcXmPay`): this phone goes to that mint
     * first, for the tap and the melt, and comes home after (`fcXmGo`, `fcXmHome`). A quote that has run short is asked again before
     * the card is touched, on the confirmation it was agreed on. */
    const xm = !!(terms && terms.xm);
    if (xm && !resuming && !this.fcQuoteFresh(terms.quote)) {
      console.log('[foxy] card: the quote from the card’s mint is about to run out; asked again');
      this.fcXmHome();
      this.toast('The card’s mint gave a new fee. Check it and press PAY again.', true);
      this.fcXmOpen(terms);
      return;
    }
    if (xm && (!this._fcXmVisit || !this.fcXmThere(terms))) { this.fcXmGo(terms, () => this.fcPayRun(sats, pin, offline, resuming, share, send, usd, terms)); return; }
    const cross = !xm && !!(terms && terms.payUnit === 'usd');
    /* Online, the figure agreed is the mint's quote, which it honours until its own expiry: one that would be within
     * FC_QUOTE_LEFT_MS of it by the time the card has paid is asked for again, and the new figure agreed, before the card
     * is touched. Otherwise the payment would be refused at the melt and end in dollars. */
    /* (Not a quote just asked for: a mint whose quotes are all shorter than that is paid with what it gives.) */
    if (cross && terms.online && !resuming && terms.read && !this.fcQuoteFresh(terms.quote)
        && Date.now() - (Number(terms.quote && terms.quote.at) || 0) > 20000) {
      console.log('[foxy] card: the mint’s quote the holder agreed to is about to run out; asked again');
      this.fcOtherUnitOnline(terms.read, sats);
      return;
    }
    /* Online, a dollar card paying a bitcoin receive pays this phone exactly as it pays SEND from its own screen: the pieces it
     * pays are held for this phone's invoice (`holdFor`) and are what is melted, and they are this phone's (`holdKeep`) if
     * that payment is not made (`fcBtcPay`). Only the card agreed with pays it (`only`). */
    const btcHold = !!(cross && terms.online && terms.key && !send);
    /* A card at another mint: its pieces are held for this phone's invoice and melted at its mint (`fcXmMelt`), and they are the card's
     * (not this phone's) if that payment is not made, back on it at its next tap, as a payment out of a card's own screen is. */
    const xmHold = !!(xm && terms.key && !send);
    // (after a try with no PIN, trying again is the same: the card says whether it wants one)
    const opt = { paying: true, taken: true, share: share || null, send: send || null, offline: !!offline,
                  /* a dollar receive asks a bitcoin card for sats only where there are some to ask (`fcFailed` says why not),
                   * and a dollar card asked for sats has the cents agreed (`cross`) */
                  dollarAsk: !!usd && !send, codeUp: !!(usd && usd.bolt11), cross,
                  /* (the pad asked again is in the unit of the card that refused, where it said: `opt.cardUnit`, set as it refuses) */
                  again: () => (pin ? this.fcPayAsk(sats, offline, false, share, send, usd, terms, opt.cardUnit) : this.fcPayStart(sats, offline, share, send, usd, terms)) };
    // a dollar receive: when the mint has said paid, a bitcoin card's sats pay its invoice (`fcMoved`, `fcUsdPay`)
    // (not a till in both's, whose card's sats stay sats: `payBothByCard`)
    if (usd && !usd.both) opt.usd = usd;
    // a card taken at another of the till's mints, the phone there for it: home when the card's part is over (`fcTillAway`)
    const away = !!(this._fcTillAway && this.fcXmThere(this._fcTillAway));
    if (away) opt.away = true;
    // a bitcoin receive paid by a dollar card online: its cents pay the receive's own invoice (`fcMoved`, `fcBtcPay`)
    if (cross && terms.online) opt.btc = terms;
    if (btcHold) terms.holding = true;
    // a card at another mint: its pieces pay this phone's invoice from there (`fcMoved`, `fcXmMelt`)
    if (xm) opt.xm = terms;
    const look = this.fcPayLook(sats, usd, terms);
    const asks = this.fcAsks(sats, usd, terms, send);
    /* A new payment: a confirmation still held for the one before (its change
     * tap never ended in anything this screen heard of) is not this one's, and
     * is not raised over it. It is in HISTORY. */
    if (!resuming) this.fcDropConfirm();
    // (paying out of this phone, nobody here is being paid: no PAYMENT RECEIVED is held for it)
    const tapO = { flow: 'pay', amount: look.amount, lost: !!resuming,
                   sheet: resuming ? 'Hold to finish paying' : (look.sheet || ''), warm: !offline, paying: !send,
                   /* the card left part way through: the same sheet asks for it again, and the payment is taken up in it */
                   again: (e) => (e && e.card === 'interrupted' && e.resumable) ? 'Hold to finish paying'
                     : (e && e.card === 'gone') ? 'Tap behind the phone.' : '' };
    // the sats under the dollars, for a dollar receive (26h-tap-screen.js)
    if (look.amountSub) tapO.amountSub = look.amountSub;
    /* What the wallet is asked: the sats alone, as it always was, for a payment asked in nothing else (a bitcoin card's
     * steps are then exactly what they were), and the list for one asked in two units or in dollars. */
    const plain = asks.length === 1 && asks[0].unit === 'sat';
    const satAsk = asks.filter((x) => x.unit === 'sat')[0];
    const asking = plain ? Object.assign({ sats }, terms ? { terms } : {}) : Object.assign({ asks }, satAsk ? { sats: satAsk.amount } : {});
    this.fcTap(tapO,
               (link, on, progress) => {
                 /* A tap to feel the moment the card has signed and may be lifted: the
                  * phone's own sheet takes about three seconds to go after it is told
                  * to, and nothing on it says the card's part is over. Its own kind,
                  * and silent: the payment's buzz and sound are for PAYMENT RECEIVED. */
                 let felt = false;
                 const onPay = (step, info) => {
                   // (with change coming it is three buzzes instead, which the tap's own step handler gives: `fcChangeBuzz`)
                   if (!felt && (step === 'checking' || step === 'mint')) { felt = true; if (!(info && info.change)) this.haptic && this.haptic('tap', true); }
                   /* The payment's entry has a name from here, before the mint is asked: a share of a bill has it noted on its
                    * row, so that the share is ticked whenever the payment lands, however late (`fcShareNote`). */
                   if (share && info && info.hash && (step === 'checking' || step === 'mint')) this.fcShareNote(share, info.hash);
                   /* (at a till, the card's payment is the sale's own from here: never held as another's, 26m-till.js `tillSaleCard`) */
                   if (!share && !send && !xm && info && info.hash && (step === 'checking' || step === 'mint') && this.tillSaleCard) this.tillSaleCard(info.hash);
                   /* The card has signed to pay this screen directly (its own pieces, swapped at this phone's mint): the receive's invoice
                    * beside it is not what is being paid, and is asked nothing while the card's swap is with the mint (`watchHold`; the XS
                    * log, 2026-11-29). Its record stays, and a socket's PAID still asks. A payment into the invoice itself (a dollar code
                    * paid by sats, a bitcoin code by cents, a card at another mint) keeps its watch as it was. */
                   if ((step === 'checking' || step === 'mint') && !send && !share && !opt.usd && !opt.btc && !opt.xm && !offline) this.fcHoldInvoice();
                   on(step, info);
                   /* (the card let go with a tail planned and no PIN: no PIN is asked for change pieces, the keeper 2026-11-27; the card's own change
                    * goes on with no PIN and the tail is dropped off for its next tap with the PIN, `fcChangeTail`. `fcTailPinStart` is no longer
                    * asked here) */
                 };
                 /* (a card of software 1.23 that holds both: the currency its holder chose for this payment, `fcPayChoose`; the card it
                  * was chosen for alone, and for a few minutes) */
                 // a PIN goes to the card that asked for it (`_fcPinCard`), or the one these terms are for; the wallet refuses a PIN for no card
                 const pinCard = pin ? (this._fcPinCard || (terms && terms.key) || '') : '';
                 // (never a card crossing from its mint, which pays the till's own invoice, `fcXmMelt`)
                 const tillReq = (!send && !share && !xm && this.fcTillReq) ? this.fcTillReq() : '';
                 const from = (this._fcFrom && Date.now() - this._fcFrom.at < 180000) ? this._fcFrom : null;
                 /* (this receive's unit, picked by the person for it, 12-receive.js `recvPicked`: what is paid in it stays in it, and a
                  * payment kept offline is not swapped into the unit the phone holds) */
                 const picked = !send && !xm && !!(this.recvPicked && this.recvPicked(usd ? 'usd' : 'sat'));
                 /* The pickup order (the keeper, 2026-11-21): where this phone holds change the mint signed for a card (`fetched`), the tap writes
                  * all of it first and then pays (`cardPickupPay`): the owner's one tap, and a till's second tap after it fetched a card's
                  * waiting change with the card gone (`fcPickupShort`). Otherwise the payment alone. Which card it is is the tap's to say: the
                  * wallet writes first only where THIS card has rows it can put on (`cardInHand`), and pays straight away where it has none. */
                 /* (not where the card pays out of this phone, `send`, or a hold for another mint: a write first in that tap reads the card as a
                  * change tap does, without the owner's word on its limit, and the limit's wait would go unplanned; its change goes on at its
                  * owner's next read) */
                 const pickupFirst = !offline && !send && !btcHold && !xmHold && (this._fcPickupNext || ((W.cardOwed && W.cardOwed()) || []).some((x) => x && x.fetched));
                 this._fcPickupNext = false;
                 // (money waiting for the card, put on first in this tap with its PIN where the payment needs it: 26y-dropoff-pickup.js `fcDpShort`)
                 /* (b5/hold-through merge: compute `dropKey` before the hold-through decision, and hold through nothing where it is set, so a
                  * pickup, a payment and a hold never fall in one contact; red team L1) */
                 const dropKey = (!offline && !send && !btcHold && !xmHold && pin && this.fcDpTake) ? this.fcDpTake(pinCard) : '';
                 // (one tap for the payment and its change where the card makes all of it: the wallet's say, by the cap; never with `dropKey`, `fcHoldThrough`)
                 const holdMs = this.fcHoldThrough({ offline, send, btcHold, xmHold, xm, away, pickupFirst, dropKey });
                 if (holdMs > 0 && this._fcTapO) { this._fcTapO.holdThrough = true; this._fcTapO.pinIn = !!pin; }
                 return (dropKey ? W.cardDropPay : pickupFirst ? W.cardPickupPay : W.cardPay).call(W, link, Object.assign(asking, { pin, on: onPay, progress, offline: !!offline, keepSheet: !offline },
                                                      holdMs > 0 ? { holdThrough: holdMs } : {},
                                                      pinCard ? { only: pinCard } : {},
                                                      // (a cashier's till: the request on screen the card pays, its ecash locked to the keeper, `fcTillReq`)
                                                      /* (and the sale's other requests on screen and its invoice, closed once the card pays it whole: a QR scanned
                                                       * or a tap begun before the card never pays the sale a second time, review of b32/cashier-card M2) */
                                                      tillReq ? { tillReq, tillSiblings: this.tillSaleReqIds ? this.tillSaleReqIds() : [], tillQuote: String(this.state.invoiceHash || '') } : {},
                                                      /* (no PIN typed: a card 3.3 whose BEGIN wants it ends the tap with nothing signed, pin-needed, and the PIN
                                                       * is asked with the card let go, `fcPayAsk`: never a PIN pad while the card is held, review 2 M2) */
                                                      picked ? { kept: true } : {},
                                                      from ? { from: from.unit, fromKey: from.key } : {},
                                                      send ? { holdFor: true, only: send.key }
                                                        : btcHold ? { holdFor: true, holdKeep: true, only: terms.key }
                                                        : xmHold ? { holdFor: true, only: terms.key, feeMost: Math.max(0, Number(terms.cardFee) || 0) } : {}))
                   .then((r) => this.fcHoldAfter(link, on, progress, r, pin), (e) => {
                     // a card whose money is at another mint: the read is the news, said on the screen that follows; the sheet ends with a tick, not in red
                     if (e && e.card === 'other-mint' && !send && !share && !xm) e.sheetText = 'Card read';
                     return this.fcPutBackInSheet(link, on, progress, e, pin);
                   });
               })
      .then((r) => {
        // (the currency chosen is this payment's, and the next asks again; and a pickup's second tap is over)
        this._fcFrom = null;
        this._fcPickupNext = false;
        this._fcPickupTried = null;
        /* The animation behind the sheet (26h-tap-anim.js): a second tap for the change carries it on (`fcReceiveNow`, below), and otherwise
         * it is DONE, or, the change not made, over with no DONE. Read from the result only. */
        {
          const chA = r && !r.kept ? r.change : null;
          const owedA = this.fcAmt(chA);
          const backA = r && !r.kept && r.letGo && r.letGo.made ? this.fcAmt(r.letGo) : 0;
          this.fcAnimHook('fcAnimPaid', !!(chA && !chA.written && !chA.unmade && owedA > 0) || backA > 0, !!(chA && chA.unmade && owedA > 0));
        }
        // paying out of this phone: the card has paid this phone, and the payment it is for is made now
        if (send) { this.fcBetaEnd('pay'); this.fcOutPay(r, send, sats); return; }
        this.haptic && this.haptic('success');
        // the unit the card paid in, and what it paid in it: a dollar card's cents, a bitcoin card's sats
        const unit = this.fcUnitOf(r);
        /* VERIFYING from here to PAYMENT RECEIVED: the card's sheet has gone and the code would show as unpaid for the second the
         * mint takes (a dollar code's melt says its own words a moment later, `fcUsdPay`). The paid screen takes it down. */
        // (not where the card is owed change: the next thing is its second tap, said by TAP TO RECEIVE, not a wait)
        const owesChange = !!(r && r.change && this.fcAmt(r.change) > 0);
        /* taken at another of the till's mints: home, once the change (if any) is back on the card (`fcTillAwayHome`). Not here: the
         * change tap, a pickup and a let-go are asked for below, and home before them wrote the card's change at the other mint
         * (red team 2026-11-22, POS-H2a). After them, and after a pickup's answer. */
        const awayHome = () => {
          if (!away) return;
          const pick = r && r.pickup && typeof r.pickup.then === 'function' ? r.pickup : null;
          if (pick) pick.then(() => this.fcTillAwayHome(), () => this.fcTillAwayHome());
          else this.fcTillAwayHome();
        };
        /* For every card payment of the code on screen (the design's rule: never the code read as unpaid while the mint works): at the
         * card's own mint PAYMENT RECEIVED follows in the next moment and takes it down; a melt (another mint, a dollar card paying
         * sats, sats paying a dollar code) keeps it up until the mint answers. */
        /* A cashier's till whose keeper has the payment as no sale (its request closed or paid while the mint answered, review of
         * b32/cashier-card M1): no PAYMENT RECEIVED, and the sale still asks its whole price, as for a tap's (12-receive.js
         * `requestPaidHere`). What is owed to the card goes back on it as ever. */
        if (r && r.notSale) {
          opt.notSale = true;
          this.fcDropConfirm();
          if (this.state.screen === 'confirm') this.toast('Not paid. The sale still asks its whole price.', true);
        }
        if (!share && !owesChange && !(r && r.notSale) && this.state.screen === 'confirm') {
          this.fcCardVerifying('The card paid ' + this.fcPaidWords(this.fcAmt(r), unit) + '. Foxy is confirming the payment with your mint.', 60000,
            this.stageMoney(this.fcAmt(r), unit));
          /* A payment settled within the tap (the card's own mint, sats) reaches PAYMENT RECEIVED in the next moment, which takes this
           * down; one still with a mint (a melt, at the card's mint or for a dollar code) keeps it. Nothing of either a moment on, with
           * no melt out: down, and the code stands as it was. */
          setTimeout(() => {
            if (!(this.stageUp && this.stageUp('paidCheck'))) return;
            const W2 = this.fcW();
            // still the code's screen, with a melt out or the dollars landing: kept; anything else, down
            const out = this.state.screen === 'confirm' && (!!(W2 && W2.pendingMelts && W2.pendingMelts().length) || this.fcUsdLanding());
            if (!out) this.hideStage('paidCheck');
          }, 700);
        }
        const paid = this.fcAskIn(unit, sats, usd, terms, send);
        /* A dollar card paid a dollar receive in cents, straight into this phone's dollars: the code on screen is not held for
         * it and nothing pays it (`fcMoved`). A bitcoin card paid in sats, which do (`fcUsdPay`). */
        if (unit === 'usd' && opt.usd) { opt.usd = null; this._fcUsd = null; }
        if (unit !== 'usd') opt.btc = null;
        // the pieces held for the invoice, which pay it (`fcBtcPay`)
        if (opt.btc) opt.btc.held = (r && r.held) || '';
        /* A card at another mint: the pieces held at its mint pay this phone's invoice (`fcXmMelt`), and what came off the card is not a
         * payment received here: the invoice, paid, is. */
        if (opt.xm) { opt.xm.held = (r && r.held) || ''; this.fcUsdHush(r && r.hash); }
        /* With no route: the card proved its money and signed it over to this phone, which keeps what it signed and
         * settles it with the mint when it is online. It is received now, and counts in the balance: the receive closes and
         * the history pass says PAYMENT RECEIVED, as for any payment. A share of a bill has the entry noted on its row,
         * and is ticked from it, since the entry is settled. */
        if (r && r.kept) {
          this.fcBetaEnd('pay');
          if (opt.share) this.fcShareNote(opt.share, r.hash);
          if (r.hash) opt.entry = r.hash;
          this.fcMoved(opt);
          // (the card made its own change, which this phone posts when it is online: said in the keeper's words, `fcChangeOffline`)
          if (r.change && r.change.offline && this.fcAmt(r.change) > 0) { this.fcChangeOffline(this.fcAmt(r.change), unit, Number(r.date) || 0, Number(r.change.tail) || 0); return; }
          this.toast('Paid by card while this phone is offline. Foxy settles it with the mint when it is online.');
          awayHome();
          return;
        }
        /* The mint has given this phone its own pieces: a share of a bill is paid, and the bill's screens say so
         * before anything else is done with the payment, which is not announced on top of them. */
        if (opt.share) this.fcShareMoved(opt.share, r && r.hash);
        // a dollar receive: the card's sats are not announced; the dollars they buy are (and the mirror: the sats the cents buy)
        if (opt.usd && opt.usd.bolt11) this.fcUsdHush(r && r.hash);
        if (opt.btc) this.fcBtcHush(r && r.hash);
        const ch = r && r.change;
        const owe = this.fcAmt(ch);
        /* (the card's own change on in the held tap and the tail left owed with no PIN, `ch.tailLater`; or, with no PIN, nothing owed for this
         * payment but a tail: no change tap and no PIN asked for change pieces (the keeper, 2026-11-27), the tail dropped off, `fcChangeTail`) */
        const tailLater = !!(ch && !ch.written && !ch.unmade && owe > 0 && ch.card
          && ((ch.held && ch.tailLater) || (!pin && !send && this.fcTailOnly(r && r.hash, ch.card))));
        const receiving = !!(ch && !ch.written && !ch.unmade && owe > 0) && !tailLater;
        // (Build 32) the beta reports' `card.pay`: done here, unless a change tap is still to come (`fcWriteRunNow` ends it then)
        if (!receiving) this.fcBetaEnd('pay');
        // the change went back in the same sheet: the payment is whole, and its PAYMENT RECEIVED goes up now
        if (ch && ch.written && owe > 0) this.fcReleaseConfirm('the change is back on the card');
        // no change to take after all (too small, or not made): the confirmation is not held for it
        else if (!receiving && !tailLater) this.fcReleaseConfirm('no change to take');
        if (r && r.hash) opt.entry = r.hash;
        this.fcMoved(opt);
        /* Made, and not written back in that sheet (it was dismissed, or the
         * phone's minute ran out): the second tap is asked for at once, with
         * TAP TO CONFIRM up from now until it is over, so the till is never
         * looking at its home screen between a payment and its change. */
        // (the PIN typed for the payment goes with it, so that what the card cannot take with no PIN goes on at that tap and nobody is asked for it twice)
        // (held to the card that paid, by its key, `ch.card`: the PIN goes with the tap only where it is, so it never reaches another card)
        /* (the card's own change went on in that sheet, and the rest waits for its PIN, `fcChangeInSheet`'s `pinTail`: no second sheet, which
         * could put nothing on with no PIN; the payment's confirmation now, and the one question over it, `fcChangeTail`) */
        const tailPin = this.fcTailPinFor(r && r.hash);
        if (tailPin && !(receiving && ch.card && !ch.pinTail)) this.fcTailPinDrop(tailPin);
        if (tailLater) { this.hideStage('card'); this.fcChangeTail(Math.round(Number(ch.wentOn) || 0), unit, ch.card || '', r.hash, true); }
        else if (receiving && ch.pinTail) { this.hideStage('card'); this.fcChangeTail(ch.pinTail.back, ch.pinTail.unit, ch.card || '', r.hash); }
        /* (the PIN asked as the card was let go, `fcTailPinStart`: the one change tap carries it, and puts the card's own change and the tail on
         * with it; backed out of, the change tap puts the card's own change on and the tail is left for later, with no question) */
        else if (receiving && tailPin && ch.card) {
          this.fcTailPinThen(tailPin, (typed) => this.fcReceiveNow(owe, paid, Object.assign({ unit }, this.fcPinLive(typed) ? { paidPin: typed, only: ch.card } : { tailLater: true }, r && r.hash ? { forHash: r.hash } : {})));
        }
        /* (held to the card that paid, `only`, PIN or none: another card held up is refused as A DIFFERENT CARD before anything is written, never
         * asked a PIN for change that is not its own) */
        else if (receiving) this.fcReceiveNow(owe, paid, Object.assign({ unit }, (this.fcPinLive(pin) && ch.card) ? { paidPin: pin, only: ch.card } : ch.card ? { only: ch.card } : {}, r && r.hash ? { forHash: r.hash } : {}));
        /* Change an earlier payment left owed to the card, read in this tap and asked of the mint with the card gone (`r.pickup`): where this
         * payment has change of its own, its change tap writes that too (what the mint has answered by then); where it has none, a short
         * ADDING CHANGE tap of its own, once the mint has answered. */
        if (r && r.pickup && typeof r.pickup.then === 'function') {
          r.pickup.then((p) => { if (p && p.amount > 0 && !receiving && this.fcOwedAfterPaying()) this.fcReceiveNow(p.amount, 0, { unit: p.unit === 'usd' ? 'usd' : undefined }); }, () => {});
        }
        // not made: this phone tries again when it connects, and says so
        if (ch && ch.unmade && owe > 0) this.fcChangeLater(owe, paid, unit);
        /* A payment of this card's held for another amount was let go as this
         * one finished: its pieces go back on at the same second tap. */
        const back = r && r.letGo && r.letGo.made ? this.fcAmt(r.letGo) : 0;
        if (back > 0 && !receiving) this.fcReceiveNow(back, paid, { unit });
        // a piece the card signed as it was taken away, whose answer never came: said, quietly
        if (r && r.torn > 0) this.toast(this.fcSats(r.torn, unit) + ' the card signed as it was taken away never reached this phone.', true);
        awayHome();
      }, (e) => {
        // (a pickup's second tap asked for is over, whatever ended it: a cancelled sheet among them)
        this._fcPickupNext = false;
        // (and a short payment's pickup is this flow's alone: kept only for a wrong PIN's TRY AGAIN, 26y-dropoff-pickup.js `fcDpAfterError`)
        if (this.fcDpAfterError) this.fcDpAfterError(e);
        // (not paid: a PIN asked for its change tap as the card was let go is asked no more, `fcTailPinStart`)
        if (this._fcTailPin) this.fcTailPinDrop(this._fcTailPin);
        // not paid: nothing of this payment's is held back (a hold begun as the mint was asked is let go)
        this.fcDropConfirm();
        /* A card at another mint than this phone's, at a receive (not a share of a bill, nor a card paying out of this phone): it pays
         * this phone's own invoice from its mint, online, with the charge shown first (`fcXmBegin`); with no route it is refused. */
        /* (Not a payment in the card's other currency already agreed to, `cross`, of a card at another of the keeper's till's mints: sent
         * there again it was asked as at first, said "other currency" again, and agreed to again, round and round: a dollar card at a
         * till's other mint, the till in bitcoin, POS-H2. It is refused as at a different mint, and nothing is taken.) */
        const atTillMint = !!(e && e.mint && this.tillRole && this.tillRole() === 'keeper'
          && (this.tillMintsNow ? this.tillMintsNow() : []).some((m) => this.fcMintKey(m) === this.fcMintKey(e.mint)));
        /* (a cashier's till: never a payment from the card's mint, nor one in its other currency by a melt, whose pieces would be this
         * phone's to spend; said as the read found it, and nothing is taken) */
        const cashierHere = !!(this.tillRole && this.tillRole() === 'cashier');
        /* (a cashier's till, the keeper 2026-12-04: a card from another of the code's mints crosses to pay the till's own invoice, whose
         * ecash is minted locked to the keeper, its fee shown first, as a keeper's till shows it (`fcXmBegin`); a card from a mint the
         * code does not list is said as the read found it, and nothing is taken) */
        const cashierCross = cashierHere && !!(e && e.mint) && (this.tillMintsNow ? this.tillMintsNow() : []).some((m) => this.fcMintKey(m) === this.fcMintKey(e.mint));
        if (e && e.card === 'other-mint' && !send && !share && !xm && !(cross && atTillMint) && (!cashierHere || cashierCross)) { this.fcXmBegin(e, sats, offline, usd); return; }
        /* Taken at another of the till's mints, and not paid: home, except for a PIN's second tap, which is at the same mint (its
         * pad's back comes home, `fcPayAsk`), or a tap left part way, taken up there (`fcTillAwayHome` waits for it). */
        if (away && !(e && e.card === 'pin-needed' && !pin) && !(e && e.card === 'waiting')) this.fcTillAwayHome();
        /* Paying from another mint, and not paid: home again, except where the card's own flows go on at that mint (a tap left part way,
         * to be taken up there; a mint that has not answered, asked again there), which come home when they end (`fcXmStay`). */
        /* (And the card wanting its PIN, whose pad comes up next: the tap after it is at the same mint, and backing out of the pad comes
         * home, `fcPayAsk`.) */
        if (xm) {
          /* (and a wrong PIN or a card gone before it signed, whose TRY AGAIN is a tap at the same mint for the same code: the visit and the
           * code's hold stay for it, CRD-H10, POS-L2) */
          const goesOn = (e && e.card === 'interrupted' && e.resumable) || (e && e.card === 'waiting') || (e && e.card === 'pin-needed' && !pin)
            || (e && (e.card === 'wrong-pin' || e.card === 'gone'));
          if (goesOn) this.fcXmStay(); else this.fcXmHome();
        }
        // the unit of the card read, for TRY AGAIN's pad: a dollar card is asked its PIN for the cents it pays
        if (e && e.cardUnit) opt.cardUnit = e.cardUnit;
        /* A dollar card asked for sats alone: nothing was asked of it but its read, and the phone being paid works out the
         * dollars for them, for the holder to agree to by tapping again (`fcOtherUnit`). Not for one that has agreed already
         * (another card was held up for the second tap), nor for a card paying out of this phone. */
        if (e && e.card === 'other-unit' && !cross && !send && !cashierHere) { this._fcFrom = null; this.fcOtherUnit(e, sats, offline, share); return; }
        /* A card of software 1.23 that holds dollars and bitcoin, either of which could pay this: its holder is asked which, every time, on
         * the CURRENCY screen, before any PIN; nothing was asked of the card but its read. The payment goes on with the one chosen. */
        if (e && e.card === 'choose-unit') { this.fcPayChoose(e, () => opt.again()); return; }
        /* The card wants its PIN for this payment (it has one and no no PIN limit covers it, or its software
         * always asks): the sheet ended saying so, nothing was signed or taken, and the pad comes up. */
        /* (1.25: the no-PIN total for these 24 hours is used up, 6A9E, `limitReached`: said first, LIMIT REACHED. ENTER PIN., and the same
         * payment is then signed with the PIN, `fcLimitReached`) */
        // the PIN typed next is for this card and no other (the wallet's `pinCard` on the refusal; `only` on the tap that sends it)
        if (e && e.card === 'pin-needed' && !pin) this._fcPinCard = e.pinCard || null;
        if (e && e.card === 'pin-needed' && !pin) {
          // (with no route, change the card will make itself: said on the pad before the PIN, `offlineChange`)
          this._fcPayNote = (e && e.offlineChange) || null;
          const ask = () => this.fcPayAsk(sats, offline, resuming, share, send, usd, terms, e.cardUnit);
          if (e.limitReached) { this.fcLimitReached(ask); return; }
          ask();
          return;
        }
        /* The card left part way through signing, and the sheet that looked for
         * it again was dismissed: what it signed is held, said with TAP CARD.
         * Where the phone could not keep the sheet up (an older one), a new
         * sheet comes up by itself instead, once iOS has taken the last down. */
        if (e && e.card === 'interrupted' && e.resumable) {
          if (e.sheetClosed) this.fcHeldCard(sats, pin, offline, share, send, usd, terms, e.cardUnit, e.key); else this.fcResumeNow(sats, pin, offline, share, send, usd, terms);
          return;
        }
        // taken up, and the card could not make the rest: what it signed goes back, and why is said
        if (e && e.card === 'not-enough' && e.still > 0) { this.fcShortHeld(e, this.fcAskIn(this.fcUnitOf(e), sats, usd, terms, send)); return; }
        /* Not enough on the card, and change an earlier payment left is owed to it (`e.waiting`): fetched now, with the card gone, and paid at
         * a second tap that writes it first (`fcPickupShort`). */
        this._fcPickupNext = false;
        /* Not enough on the card, and money may be waiting for it (dropped off, or sent): looked for now, with the card gone, and where it
         * makes the payment enough, put on first in the next tap with the PIN (26y-dropoff-pickup.js `fcDpShort`, the keeper's rules 2 and 3). */
        if (e && e.card === 'not-enough' && !e.waiting && !offline && !send && !xm && !btcHold && !xmHold && !away && this.fcDpShort
            && this.fcDpShort(e, this.fcDpNeed(e, sats, asks), (p) => this.fcPayRun(sats, p, offline, false, share, send, usd, terms), () => { this._fcFrom = null; this.fcFailed(e, opt); })) return;
        if (e && e.card === 'not-enough' && e.waiting && !offline) {
          this.fcPickupOnShort(e, () => this.fcPayRun(sats, pin, offline, false, share, send, usd, terms));
          return;
        }
        this._fcPickupTried = null;
        // that tap read no card, or the card left before signing anything more: the hold stands, said with TAP CARD
        if (resuming && e && (e.card === 'cancelled' || e.card === 'gone')) { this.fcHeldCard(sats, pin, offline, share, send, usd, terms, e.cardUnit, e.key); return; }
        /* A brand-new card at a till's request (the simple card's first visit, the keeper 2026-12-03): its holder sets it up here, its
         * printed code's mailbox looked in while the PIN is typed (26zz-till-card.js `fcTillSetUp`) */
        if (e && e.card === 'empty' && e.fresh && !send && !share && !xm && !offline && !resuming && this.fcTillSetUp && this.fcTillSetUp(e)) return;
        this._fcFrom = null;
        this.fcFailed(e, opt);
      });
  }

  /* A till payment the card's balance is short of, where change an earlier payment left is owed to the card (the pickup order, the keeper
   * 2026-11-21): PICKING UP CHANGE while the phone asks the mint for it, no card held; then the card is asked for again, and that tap writes
   * all of the change first and pays (`again`). Change the mint has not signed (the phone that owes it has not posted its swap) is refused in
   * words that say so. */
  FC_PICKUP_WORDS = 'Picking up your waiting change.';
  /* A payment short of money where change is waiting for the card: one pickup a payment. A second refusal for the same card after the
   * pickup's tap (it put nothing on, or not enough) is said as not enough, and the change is never asked for again in a loop. Answers
   * 'picking' or 'refused'. */
  fcPickupOnShort(e, rerun) {
    const key = String((e.waiting && e.waiting.card && e.waiting.card.key) || '');
    if (this._fcPickupTried && this._fcPickupTried === key) {
      this._fcPickupTried = null;
      this.fcPickupRefuse(Math.round(Number(e.waiting.amount) || 0), this.fcUnitOf(e));
      return 'refused';
    }
    this.fcPickupShort(e, () => { this._fcPickupNext = true; this._fcPickupTried = key; rerun(); });
    return 'picking';
  }
  fcPickupShort(e, again) {
    const W = this.fcW();
    const u = this.fcUnitOf(e);
    this.blockedCard('fc-pickup', { tone: 'warn', title: 'PICKING UP CHANGE', reason: this.FC_PICKUP_WORDS, chip: 'You can take the card away.' });
    const done = (p) => {
      const got = Math.round(Number(p && p.amount) || 0) + Math.round(Number(e.waiting && e.waiting.here) || 0);
      if (got > 0) { again(); return; }
      const still = Math.round(Number(p && p.unmadeAmount) || Number(e.waiting && e.waiting.amount) || 0);
      this._fcPickupTried = null;
      this.fcPickupRefuse(still, u);
    };
    if (!W || !W.cardPickupFetch) { done(null); return; }
    W.cardPickupFetch(e.waiting).then(done, () => done(null));
  }
  fcPickupRefuse(amount, unit) {
    this.blockedCard('fc-pickup', { tone: 'warn', title: 'NOT ENOUGH ON THE CARD', reason: this.fcPickupLater(amount, unit), shut: { label: 'OK' } });
  }
  // the refusal's words where the waiting change cannot be had yet
  fcPickupLater(amount, unit) {
    return 'Not enough on this card. ' + this.fcPrice(amount, unit) + ' of change is still waiting from an earlier payment. It can be added once that payment\u2019s phone is back online.';
  }

  /* Which currency pays, from a card of software 1.23 that holds both (the wallet's `choose-unit`, with each currency's balance and what is
   * asked in it): the CURRENCY screen, asked "PAY FROM WHICH?", a currency that cannot cover what is asked greyed and not offered. The one
   * chosen is this payment's (`_fcFrom`, for that card alone), and `again` takes the payment up with it. */
  fcPayChoose(e, again) {
    const bal = {}, short = {};
    (Array.isArray(e.units) ? e.units : []).forEach((x) => {
      if (!x || (x.unit !== 'usd' && x.unit !== 'sat')) return;
      bal[x.unit] = Math.max(0, Math.round(Number(x.balance) || 0));
      short[x.unit] = x.short ? 'NOT ENOUGH ON THE CARD' : '';
    });
    this.haptic && this.haptic('warning');
    this.fcPickUnit({
      question: 'PAY FROM WHICH?',
      foot: 'This card holds dollars and bitcoin. The one you pick pays this time; you are asked every time.',
      bal, short, why: 'The card holds too little of that for this payment.',
    }, (u) => { this._fcFrom = { key: String(e.key || ''), unit: u, at: Date.now() }; again(); });
  }

  /* The "lost" answers a sheet asked again in a pause leaves for after the lock (`fcPinsForget`), made here and not in
   * the method that asks the sheet: an arrow made there shares its scope with the timer that reads the PIN, which kept
   * the PIN reachable for the whole lock (backlog 496, review of b32/web R4). These take only what holds no PIN. */
  fcLostHeld(sats, offline, share, send, usd, terms) {
    return () => this.fcHeldCard(sats, '', offline, share, send, usd, terms);
  }
  fcLostRelease(forHash) {
    return forHash === undefined
      ? () => { this.hideStage('card'); this.fcReleaseConfirm('the app locked before the card was tapped'); }
      : () => { this.hideStage('card'); this.fcReleaseConfirm('the app locked before the card was tapped', forHash); };
  }

  /* The sheet again, a moment after the one the card left: iOS refuses a
   * reading session started on the heels of the last. The PIN typed for this
   * payment is used again, as it is for every tap of the one payment. And a
   * settling once the hold could be stale, so one nobody came back for goes
   * back to the card even with Foxy left open. */
  fcResumeNow(sats, pin, offline, share, send, usd, terms) {
    clearTimeout(this._fcResumeT);
    // (the lock or a put-away in the pause lets this go with its PIN, and NOT PAID YET's TAP CARD asks for it again: `fcPinsForget`)
    this._fcResumeLost = this.fcLostHeld(sats, offline, share, send, usd, terms);
    // (as long as the last sheet still needs, and no longer: `fcSheetWaitMs`; and only for this flow, unlocked)
    const wait = this.fcSheetWaitMs(), gen = this._fcFlowGen;
    this._fcResumeT = setTimeout(() => {
      this._fcResumeT = null; this._fcResumeLost = null;
      if (gen !== this._fcFlowGen || this._pinLocked) { console.log('[foxy] card: the payment’s next sheet is not asked: the lock or another card flow came first'); pin = ''; return; }
      this.fcPayRun(sats, pin, offline, true, share, send, usd, terms);
    }, wait);
    // TAP AGAIN stays up through the pause, with nothing to press
    const look = this.fcPayLook(sats, usd, terms);
    this._fcTapO = { amount: look.amount, paying: !send, lost: true };
    if (look.amountSub) this._fcTapO.amountSub = look.amountSub;
    this.fcStage('reading');
    this.fcHeldClock();
  }

  /* A payment taken up again that the card could not finish: it holds too
   * little for the rest (often because a piece it signed as it was taken away
   * never arrived). What it signed for the payment is given back; the tap that
   * puts it on is one press away. In the card's own unit (`e.cardUnit`), `sats` the payment asked in it. */
  fcShortHeld(e, sats) {
    const u = this.fcUnitOf(e);
    const back = e.letGo && e.letGo.made ? this.fcAmt(e.letGo) : 0;
    this.fcReleaseConfirm('the payment was not finished');
    this.blockedCard('fc-short', Object.assign({
      tone: 'warn', title: 'NOT PAID',
      reason: 'The card holds ' + this.fcSats(e.balance, u) + ', and ' + this.fcSats(e.still, u) + ' of ' + this.fcSats(sats, u) + ' was still to pay.'
        + (e.torn > 0 ? ' ' + this.fcSats(e.torn, u) + ' it signed as it was taken away never reached this phone, and cannot be spent.' : '')
        + (back > 0 ? ' What it signed for this payment goes back on it: tap it to put it back.' : ' What it signed for this payment goes back on it once this phone reaches the mint.'),
    }, back > 0 ? { retry: 'TAP CARD', go: () => this.fcWriteAsk({ sheet: 'Tap to put back signatures.' }), shut: { label: 'LATER' } }
                : { shut: { label: 'OK' } }));
  }

  fcHeldClock() {
    const W = this.fcW();
    clearTimeout(this._fcHeldT);
    this._fcHeldT = setTimeout(() => { if (W && W.cardSettle) W.cardSettle().then(null, () => {}); }, 185000);
  }

  /* Held, and the tap to finish read no card: said, with the tap again, and
   * CANCEL, which gives back what the card signed (`fcLetGo`). `cardUnit`: the unit the held card pays in, which the
   * words are in; `cardKey`: that card, whose hold alone CANCEL lets go. */
  fcHeldCard(sats, pin, offline, share, send, usd, terms, cardUnit, cardKey) {
    const u = cardUnit === 'usd' ? 'usd' : 'sat';
    this.fcHeldClock();
    // (the lock's number as this screen came up: a lock since, and its PIN is asked again, not sent; review of b30/card-pin-till, M1)
    const lockAt = this.fcPinGen();
    this.blockedCard('fc-held', {
      tone: 'warn', title: 'NOT PAID YET',
      reason: 'The card was taken away before it had signed for all of ' + this.fcSats(this.fcAskIn(u, sats, usd, terms, send), u) + '. Tap it again to finish paying.',
      chip: 'Nothing is paid until then. CANCEL puts back what it signed.',
      retry: 'TAP CARD', go: () => (this.fcPinOld(pin, lockAt) ? this.fcPayAsk(sats, offline, true, share, send, usd, terms, cardUnit)
        : this.fcPayRun(sats, pin, offline, true, share, send, usd, terms)),
      /* (a card at another mint: what it signed is let go at its mint, and then this phone goes home, `fcXmHome`) */
      shut: { label: 'CANCEL', tap: () => {
        if (!(terms && terms.xm)) { this.fcLetGo(cardKey); return; }
        /* (at the card's mint, where what it signed was signed: a visit gone home meanwhile, `fcXmStay`, goes back there for it) */
        const letGo = () => Promise.resolve(this.fcLetGo(cardKey)).then(() => this.fcXmHome(), () => this.fcXmHome());
        if (this._fcXmVisit && this.fcXmThere(terms)) letGo(); else this.fcXmGo(terms, letGo);
      } },
    });
  }

  /* ---- a dollar card, asked for sats --------------------------------------------------------------------------------
   *
   * A card pays only the kind of money it holds. A dollar card tapped at a phone that asked for sats has been read and
   * nothing more (08a-flashcard.js, `cardWrongUnit`: `other-unit`), and this phone works out what to take in dollars, for
   * the holder to see and agree to by tapping the card again; nothing is taken at the first tap.
   *
   * Online, the mint sets the figure: the dollars its quote says this phone's own invoice costs, its fee included, and those
   * cents pay the invoice from this phone (`fcOtherUnitOnline`, `fcBtcPay`), so the sats asked are what arrive. With no
   * route, this phone's own Bitcoin price sets it, and the price and how old it is are said with the figure: one over a day
   * old, or none, is refused. The cents are kept as dollars, and swapped into bitcoin once online only where the person
   * chose to hold bitcoin alone (16b-two-balances.js, `convertOne`). The card's own limits hold, in its cents.
   *
   * Only at a mint that issues both, for a receive into bitcoin, and never for a share of a split bill (bills are in sats). */
  fcOtherUnit(e, sats, offline, share) {
    const W = this.fcW();
    const two = !!(this.twoUnitsOn && this.twoUnitsOn());
    const into = this.walletNow ? this.walletNow('receive') : 'sat';
    if (!W || e.unit !== 'usd' || !two || !(W.twoUnits && W.twoUnits(e.mint)) || (into && into !== 'sat') || share) {
      this.fcFailed(e, { paying: true, taken: true });
      return;
    }
    if (!offline) { this.fcOtherUnitOnline(e, sats); return; }
    const lp = (W.lastPrice && W.lastPrice()) || { rate: 0, at: 0, ageMs: 0 };
    if (!(lp.rate > 0)) {
      this.haptic && this.haptic('error');
      this.blockedCard('noPrice', {
        tone: 'warn', title: 'NO BITCOIN PRICE',
        reason: 'This phone has never seen the Bitcoin price, so it cannot work out what to take from a dollar card.',
        chip: 'Nothing was taken. Get online once and Foxy has a price.',
      });
      return;
    }
    const tooOld = () => (this.haptic && this.haptic('error'), this.blockedCard('priceTooOld', {
      tone: 'warn', title: 'BITCOIN PRICE TOO OLD',
      reason: 'This phone last saw the Bitcoin price ' + this.agoWords(lp.ageMs) + '. That is too old to work out what to take from the card.',
      chip: 'Nothing was taken. Get online once and Foxy has a new price.',
    }));
    if (W.priceTooOld && W.priceTooOld(lp.at)) { tooOld(); return; }
    // the mint's dollar keys, as this phone has them: with no route a dollar card is checked against them, and they are not asked for
    if (!(W.unitKeysOffline && W.unitKeysOffline('usd'))) {
      this.haptic && this.haptic('error');
      this.blockedCard('fc-no-usd-keys', {
        tone: 'warn', title: 'CARD NOT TAKEN',
        reason: 'This phone has not seen the mint’s dollar keys yet, so it cannot check a dollar card while offline.',
        chip: 'Nothing was taken. Take this payment when this phone is online.',
      });
      return;
    }
    // typed in dollars (a bitcoin receive's keypad is, offline): the card pays the cents typed, not a figure turned round twice
    const typed = (this.state.unit === 'USD' && this.centsTyped) ? this.centsTyped() : 0;
    const q = W.centsFor ? W.centsFor(sats, typed) : null;
    if (!q) { tooOld(); return; }
    const choice = (W.walletChoice && W.walletChoice()) || {};
    const terms = { payUnit: 'usd', pay: q.cents, sats: q.sats, rate: q.rate, ageMs: q.ageMs, seenAt: q.at, own: true,
                    convert: choice.hold === 'bitcoin' };
    this.fcOtherAgree(e, terms, sats, offline, share);
  }

  /* A card of software 1.23 that holds bitcoin too little for a bitcoin payment, and dollars enough: what it holds in bitcoin, said before
   * its dollars are asked for (the wallet's `other-unit`, `satsToo`). Nothing for a card of dollars alone. */
  fcSatsShort(e) {
    const n = Math.round(Number(e && e.satsToo) || 0);
    return n > 0 ? 'Its ' + this.fcFig(n, 'sat') + ' in bitcoin is not enough. ' : '';
  }

  /* The holder agrees by tapping again: with its PIN where the card will want one for this (it has one, and what it pays
   * without one today does not cover the cents and a cent of the mint's fee), and otherwise on the confirmation that says the
   * figure (`fcOuSpec`), with TAP CARD. */
  fcOtherAgree(e, terms, sats, offline, share) {
    if (e.pinSet && !(Number(e.noPinLeft) >= terms.pay + 1)) {
      this._fcPinCard = (e && e.pinCard) || null;
      this.fcPayAsk(sats, offline, false, share, null, null, terms, 'usd');
      return;
    }
    // a step of the payment, not a refusal: felt as one to look at
    this.haptic && this.haptic('warning');
    const x = { e, terms, sats, offline: !!offline, share: share || null, asking: false, err: '', lapsed: false, requotes: 0 };
    if (this.state.screen === 'fcOuConfirm') this.setState({ fcOu: x });
    else this.setState(p => ({ screen: 'fcOuConfirm', stack: p.stack.concat([p.screen]), fcOu: x }));
    this.fcOuClock();
  }

  /* Online: the mint's quote for this phone's own invoice in dollars (a melt quote commits to nothing). The card pays its
   * amount and its fee reserve, so the receiver, who may hold no dollars to pay a fee from, gets exactly the sats asked; what
   * of the reserve the mint does not use comes back to this phone's dollars as a melt's change. A code about to run out is
   * renewed first, as for a dollar receive (`payUsdByCard`). */
  fcOtherUnitOnline(e, sats) {
    const W = this.fcW();
    const s = this.state;
    const bolt11 = s.invoiceIsAddress ? '' : String(s.invoice || '');
    if (!bolt11 || !W.quoteFee) { this.fcFailed(e, { paying: true, taken: true }); return; }
    const ends = Number(s.recvExpiresAt) || 0;
    if (ends && ends - Date.now() < 15000) {
      this.toast('This code has almost run out. A new one is being made; press CARD when it is up.', true);
      if (this.recvRequote) this.recvRequote(this._invoiceRun);
      return;
    }
    this.fcOuQuote(e, sats).then((terms) => {
      if (terms) this.fcOtherAgree(e, terms, sats, false, null);
    }).catch(() => {
      this.haptic && this.haptic('error');
      this.blockedCard('fc-other-unit', {
        tone: 'warn', title: 'THIS CARD HOLDS DOLLARS',
        reason: 'This card holds dollars here, not bitcoin, and the mint could not say what this invoice costs in dollars just now.',
        chip: 'Nothing was taken.',
      });
    });
  }

  /* The mint's figure for the invoice on screen, in dollars: the terms a dollar card pays it on, or null where the screen has moved
   * on while the mint was asked. Refused, or no figure: an error. */
  fcOuQuote(e, sats) {
    const W = this.fcW();
    const s = this.state;
    const bolt11 = s.invoiceIsAddress ? '' : String(s.invoice || '');
    const ends = Number(s.recvExpiresAt) || 0;
    const run = this._invoiceRun;
    return Promise.resolve().then(() => W.quoteFee(bolt11, { unit: 'usd' })).then((q) => {
      if (!q || !(q.amount > 0)) throw new Error('no quote');
      // the screen has moved on while the mint was asked: nothing to agree to
      if (this.state.invoice !== bolt11) return null;
      /* What the card pays: the quote and its reserve, and the mint's fee for spending the very pieces it pays them in, which
       * are held for this invoice and melted, every one and nothing of this phone's (`cardOutTotal`, as SEND from a card's
       * screen pays). The receiver pays no fee for being paid, whatever it holds. */
      const cents = W.cardOutTotal ? W.cardOutTotal(q.amount, q.feeReserve, 'usd')
        : Math.round(Number(q.amount) || 0) + Math.round(Number(q.feeReserve) || 0);
      // `key` and `read`: the card agreed with, which alone pays it, and what its read said (to ask again by, `fcPayRun`)
      return { payUnit: 'usd', pay: cents, sats, online: true, bolt11, hash: String(s.invoiceHash || ''), quote: q, run, ends,
               key: String(e.key || ''), read: e };
    });
  }

  /* ---- the confirmation for a dollar card asked for sats (`fcOuConfirm`) ----------------------------------------------
   *
   * What the card pays, dollars first with the sats asked under them; what this phone receives, the fee, and whose rate made the
   * one of the other: the mint's online, held for as long as its quote is good for a payment (`fcQuoteFresh`) and asked again when
   * that runs out, or this phone's own price with no route, with how old it is. TAP CARD is the second tap; the round back
   * button puts the card away with nothing taken. */

  /* Milliseconds the mint's rate on the confirmation is still held for: until its quote has too little left for a payment
   * (FC_QUOTE_LEFT_MS before its expiry), and at least the twenty seconds after it was asked that a payment takes it anyway
   * (`fcPayRun`). null where nothing counts down: a quote with no expiry, and this phone's own price. */
  fcOuHeld(t) {
    if (!t || !t.online || !t.quote) return null;
    const exp = Number(t.quote.quote && t.quote.quote.expiry) || 0;
    if (!(exp > 0)) return null;
    const until = Math.max(exp * 1000 - (Number(this.FC_QUOTE_LEFT_MS) || 75000), (Number(t.quote.at) || 0) + 20000);
    return Math.max(0, until - Date.now());
  }

  /* The countdown under the rate, once a second while the confirmation is up, and the mint asked again when it runs out, three
   * times with nobody pressing anything; then it waits for GET A NEW RATE. It stops as soon as the screen has gone or there is
   * nothing to count. */
  fcOuClock() {
    if (this._fcOuT) return;
    this._fcOuT = setInterval(() => {
      const x = this.state.fcOu;
      const held = x ? this.fcOuHeld(x.terms) : null;
      if (this.state.screen !== 'fcOuConfirm' || !x || x.lapsed || (held === null && !x.asking)) {
        clearInterval(this._fcOuT);
        this._fcOuT = null;
        return;
      }
      if (x.asking || x.err) return;
      if (held > 0) { this.setState({ fcOuTick: Date.now() }); return; }
      if (x.requotes >= 3) {
        console.log('[foxy] card: the mint’s rate ran out with nobody looking; waiting for a press');
        this.setState({ fcOu: Object.assign({}, x, { lapsed: true }) });
        return;
      }
      console.log('[foxy] card: the mint’s rate ran out, so it is asked again');
      this.fcOuRequote(x.requotes + 1);
    }, 1000);
  }

  // the mint asked again for the invoice on screen, with the confirmation up: its figures put on it, or why not
  fcOuRequote(requotes) {
    const x0 = this.state.fcOu;
    if (!x0 || !x0.terms.online) return;
    const run = (this._fcOuRun = (this._fcOuRun || 0) + 1);
    const put = (more) => {
      const x = this.state.fcOu;
      if (run !== this._fcOuRun || !x || this.state.screen !== 'fcOuConfirm') return;
      this.setState({ fcOu: Object.assign({}, x, more) });
    };
    put({ asking: true, err: '', lapsed: false, requotes: Number(requotes) || 0 });
    this.fcOuClock();
    this.fcOuQuote(x0.e, x0.sats).then((terms) => {
      put(terms ? { asking: false, terms } : { asking: false, err: 'The code on screen changed. Nothing was taken.' });
    }, () => {
      put({ asking: false, err: 'The mint could not say what this invoice costs in dollars just now. Nothing was taken.' });
    });
  }

  /* TAP CARD: back to the receive screen, and the card's second tap, which pays the figure on the screen; a rate that has run
   * out, or a code changed under it, is asked again first, on the screen. */
  fcOuGo() {
    const x = this.state.fcOu;
    if (!x || x.asking) return;
    const t = x.terms;
    if (t.online && (x.err || x.lapsed || this.fcOuHeld(t) === 0 || this.state.invoice !== t.bolt11)) { this.fcOuRequote(0); return; }
    this.setState(p => ({ fcOu: null, screen: p.stack.length ? p.stack[p.stack.length - 1] : 'confirm', stack: p.stack.slice(0, -1) }));
    this.fcPayStart(x.sats, x.offline, x.share, null, null, t);
  }

  // "02:41": minutes and seconds
  fcOuClockText(ms) {
    const n = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    return String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
  }

  /* The confirmation (confirmSpec). */
  /** @returns {ConfirmSpec} */
  fcOuSpec() {
    const x = this.state.fcOu || { e: null, terms: { pay: 0, sats: 0 }, sats: 0, asking: false, err: '', lapsed: false };
    const t = x.terms || {};
    const own = !t.online;
    const sats = Math.round(Number(own ? t.sats : x.sats) || 0);
    const cents = Math.round(Number(t.pay) || 0);
    const q = t.quote || {};
    // the mint's rate, off its quote (`quoteFee`), or the cents for the invoice over the sats asked where it names none
    const rate = own ? Number(t.rate) || 0
      : (Number(q.rate && q.rate.usdPerBtc) || (sats > 0 ? Number(q.amount) * 1e6 / sats : 0));
    const satsOf = (c) => (rate > 0 ? Math.round(c * 1e6 / rate) : 0);
    const usd = (c, n) => ({ main: this.fcFig(c, 'usd'), sub: n > 0 ? '(' + this.fcFig(n, 'sat') + ')' : '' });
    const fee = own ? 0 : Math.max(0, cents - Math.round(Number(q.amount) || 0));
    const _tx = (v) => (typeof v === 'string' && typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(v) : v);
    const rateText = rate > 0 ? '₿ 1 = $ ' + this.group(Math.round(rate)) : _tx('UNKNOWN');
    const held = this.fcOuHeld(t);
    const rows = [
      this.cfRow('YOU RECEIVE', this.fcFig(sats, 'sat')),
      this.cfRow('FEE', own ? _tx('NONE') : usd(fee, satsOf(fee)).main, { sub: own ? '' : usd(fee, satsOf(fee)).sub, ink: 'var(--btc-ink)' }),
      own
        ? this.cfRow('THIS PHONE’S PRICE', rateText, { sub: 'Seen ' + this.agoWords(t.ageMs) })
        : this.cfRow(this.fcRateWho().toUpperCase(), rateText, {
          sub: x.asking ? 'Checking the rate…' : x.lapsed ? 'The rate ran out' : held !== null ? 'Rate held for ' + this.fcOuClockText(held) : '' }),
    ];
    const subtitle = this.fcSatsShort(x.e) + 'They asked for ' + this.fcFig(sats, 'sat') + '. '
      + (own ? 'At this phone’s Bitcoin price, seen ' + this.agoWords(t.ageMs) + ', that is ' + this.fcFig(cents, 'usd') + '.'
        : 'At ' + this.fcRateWho() + ' that is ' + this.fcFig(cents, 'usd') + ' with its fee.');
    const base = { title: 'THIS CARD HOLDS DOLLARS', amountLabel: 'THE CARD PAYS', amount: this.fcFig(cents, 'usd'),
                   // (the shell puts the brackets round it: "(₿ 12,391)")
                   amountSub: this.fcFig(sats, 'sat'), rows, subtitle };
    if (x.asking) return Object.assign(base, { cta: 'CHECKING THE RATE…', ctaTone: 'go', ctaBusy: true, go: () => {} });
    if (x.err) return Object.assign(base, { warn: x.err, cta: 'TRY AGAIN', ctaTone: 'warn', go: () => this.fcOuRequote(0) });
    if (x.lapsed) {
      return Object.assign(base, { chip: 'The rate ran out. Nothing was taken.', cta: 'GET A NEW RATE', ctaTone: 'go',
                                   go: () => this.fcOuRequote(0) });
    }
    return Object.assign(base, { cta: 'TAP CARD', ctaTone: 'go', go: () => this.fcOuGo() });
  }

  /* A dollar card's cents, paying the bitcoin invoice it was tapped for: the mirror of `fcUsdPay`, with the quote the holder
   * agreed to, while it is fresh. Paid, the receive screen's own watch of the invoice says PAYMENT RECEIVED in sats. Not paid,
   * the cents are in the dollar balance, and said so; nothing is left to swap them later (the person has SWAP). */
  fcBtcPay(btc) {
    const W = this.fcW();
    this.refreshBalance();
    this.loadHistory();
    if (!W || btc.melting || btc.done) return;
    console.log('[foxy] card: ' + btc.pay + ' cents taken; they pay the bitcoin invoice on screen');
    /* The card's pieces held for the invoice (`btc.held`), where they were: they are what is melted. Not paid, they are this
     * phone's, into its dollars (`cardOutKeep`), before it is said. */
    const held = String(btc.held || '');
    const keep = () => (held && W.cardOutKeep ? Promise.resolve(W.cardOutKeep(held)).catch(() => null) : Promise.resolve(null));
    // (the code ran out while the card was read: the mint refuses a melt of it, so none is sent)
    if (btc.ends && btc.ends - Date.now() < 5000) {
      btc.done = true;
      keep().then(() => { this.refreshBalance(); this.loadHistory(); this.fcBtcKept(btc, null, 'The code ran out while the card paid.'); });
      return;
    }
    btc.melting = true;
    // (the code it pays is held while the cents melt into it, `fcUsdHolds`)
    this._fcBtcLive = btc;
    const end = (paid) => {
      btc.melting = false;
      btc.done = true;
      this.refreshBalance();
      this.loadHistory();
      if (paid) this.fcBtcLand(btc);
    };
    if (btc.quote && btc.quote.quote && btc.quote.quote.quote) this.txIsNew(String(btc.quote.quote.quote));
    const how = Object.assign({ unit: 'usd' }, btc.quote ? { quote: btc.quote } : {}, held ? { held } : {});
    Promise.resolve().then(() => W.pay(btc.bolt11, () => {}, how)).then((paid) => {
      if (paid && paid.hash) this.txIsNew(String(paid.hash));
      if (paid && paid.pending) { btc.melting = false; this.refreshBalance(); this.loadHistory(); this.fcBtcWaiting(); return; }
      end(true);
    }, (e) => {
      if (e && e.pending) { btc.melting = false; this.refreshBalance(); this.loadHistory(); this.fcBtcWaiting(); return; }
      keep().then(() => {
        end(false);
        this.fcBtcKept(btc, e, e && e.plain);
      });
    });
  }

  // the card's cents are this phone's, paying its own invoice: their entry is not a payment of its own to announce (the sats are)
  fcBtcHush(hash) { this.fcUsdHush(hash); }

  /* Whether a mint's melt quote still has FC_QUOTE_LEFT_MS before its own expiry (a quote that names none is fresh): the
   * time a PIN, a tap and the card's swap take, and the half minute `pay` leaves before an expiry. */
  fcQuoteFresh(q) {
    const exp = Number(q && q.quote && q.quote.expiry) || 0;
    return !(exp > 0) || exp * 1000 - Date.now() > (Number(this.FC_QUOTE_LEFT_MS) || 75000);
  }

  // paid: the receive screen's watch of its invoice is asked now rather than at its next turn
  fcBtcLand(btc) {
    const W = this.fcW();
    if (W && W.watchKick) W.watchKick(btc.hash, 20000);
  }

  // the cents' payment of the bitcoin invoice is with the mint, unanswered: the sats land when it answers
  fcBtcWaiting() {
    console.log('[foxy] card: the bitcoin invoice’s payment is pending with the mint');
    this.toast('The mint has not answered yet. The sats land when it does.', true);
  }

  // the card paid and the bitcoin invoice did not take its cents: they are this phone's dollars
  fcBtcKept(btc, e, plain) {
    const W = this.fcW();
    const said = String(plain || (e ? (W && W.reason ? W.reason(e) : e.message) : '') || '').trim();
    console.log('[foxy] card: the bitcoin invoice was not paid; the card’s cents stay in dollars — ' + said);
    // (nothing is being checked now: the VERIFYING over the code goes, CRD-L4)
    if (this.hideStage) this.hideStage('paidCheck');
    this.haptic && this.haptic('error');
    this.blockedCard('fc-btc-kept', {
      tone: 'warn', title: 'PAID IN DOLLARS',
      reason: 'The card paid ' + this.fcFig(btc.pay, 'usd') + ', and the mint did not turn it into bitcoin.'
        + (said ? ' ' + said.replace(/\.?$/, '.') : '') + ' It is in your dollar balance.',
      shut: { label: 'OK' },
    });
  }

  /* ---- a card at another mint ----------------------------------------------------------------------------------------
   *
   * A card's money is at the mint its record names, and a till at another mint cannot take it as it is: ecash of one mint is
   * nothing at another. Online, the card pays the till's own invoice from its mint instead, as SEND on a card's screen pays an
   * invoice (`fcOutNext`): the invoice on the receive screen (a mint quote this phone's own mint made for the amount asked) is
   * quoted at the card's mint in the card's unit, the charge is shown on a confirmation before anything is asked of the card or
   * its holder, and PAY taps the card for that total. Its pieces are held for the invoice at its mint and melted there; the till's
   * mint then says the invoice is paid, and the receive screen's own watch lands it, PAYMENT RECEIVED, the amount asked exactly.
   * The payer pays the fee: the quote's reserve and the card's mint's fee on the pieces are in the total. What of the reserve the
   * Lightning payment does not use comes back as the melt's change, to this phone, at the card's mint (as every melt's does).
   *
   * A dollar card paying a bitcoin ask and a bitcoin card paying a dollar ask are the same: the invoice is in bitcoin as every
   * invoice is, and the card's mint quotes it in the card's unit.
   *
   * This phone goes to the card's mint for the tap and the melt, and comes home after (`fcXmGo`, `fcXmHome`): a visit, never saved as
   * its own mint, so a Foxy closed there opens at home. The card's change, and what goes back on it when the payment is not made,
   * are a card payment's as ever (put on in the same sheet, or at the card's next tap here, from whatever mint this phone is at).
   *
   * Offline it is refused, before anything is asked of the card: between two mints, both must be online. */
  fcMintKey(u) {
    const m = /^(https?:\/\/[^/?#]+)(.*)$/i.exec(String(u || '').trim());
    return m ? m[1].toLowerCase() + m[2].replace(/\/+$/, '') : String(u || '').trim().replace(/\/+$/, '');
  }

  // whether this phone is at the card's mint now
  fcXmThere(x) {
    const W = this.fcW();
    return !!(W && x && this.fcMintKey(W.mintUrl) === this.fcMintKey(x.mint));
  }

  // the one sentence a card at another mint is refused with, with no route
  fcXmOffline() {
    this.haptic && this.haptic('error');
    this.blockedCard('fc-xm-offline', { tone: 'warn', title: 'A DIFFERENT MINT', reason: 'Paying a card from another mint needs the connection.' });
  }

  /* The card was read, and its money is at another mint (`fcPayRun`, the wallet's `other-mint`, which says the card's unit, its key,
   * what it holds and whether it wants its PIN). Nothing has been asked of it. The receive screen's own invoice is what it pays: a
   * dollar receive's code (`usd`), or the bitcoin receive's. A code not up yet is waited for. */
  fcXmBegin(e, sats, offline, usd) {
    const W = this.fcW();
    const s = this.state;
    if (!W) return;
    if (offline || this.offlineNow() || (W.cardOnline && !W.cardOnline())) { this.fcXmOffline(); return; }
    /* At another of the keeper's till's mints: taken there, in what the card holds, and no invoice paid (`fcTillAway`). Only a
     * card at a mint the till does not take pays the till's invoice from its own. */
    const key = this.fcMintKey(e && e.mint);
    if (this.tillRole && this.tillRole() === 'keeper' && key && (this.tillMintsNow ? this.tillMintsNow() : []).some((m) => this.fcMintKey(m) === key)) {
      this.fcTillAway(e, sats, usd);
      return;
    }
    /* A cashier's till: only from a mint its code lists, paying the till's own invoice (its ecash locked to the keeper); any other is
     * said as at a different mint, and nothing is asked of the card (the keeper, 2026-12-04) */
    if (this.tillRole && this.tillRole() === 'cashier' && !(key && (this.tillMintsNow ? this.tillMintsNow() : []).some((m) => this.fcMintKey(m) === key))) {
      this.haptic && this.haptic('error');
      this.blockedCard('fc-xm-away', { tone: 'warn', title: 'A DIFFERENT MINT', reason: 'This till does not take ecash from that mint.' });
      return;
    }
    /* A till in both: the invoice on screen is in its main, and that is what the card pays from its mint, so a payment from a
     * mint the till does not take lands in the main (the keeper, 2026-11-02). */
    if (usd && usd.both) {
      usd = usd.main === 'usd' && !s.invoiceIsAddress && s.invoice
        ? { cents: Math.round(Number(usd.cents) || 0), bolt11: String(s.invoice), hash: String(s.invoiceHash || ''), sats: 0, ends: Number(s.recvExpiresAt) || 0 }
        : null;
    }
    /* A dollar receive's card carries no code (`payUsdByCard` waits for none): a card at a mint this phone does not take pays the
     * one on screen, which it needs, and waits for it here. */
    if (usd && !usd.bolt11 && !s.invoiceIsAddress && s.invoice) {
      usd = Object.assign({}, usd, { bolt11: String(s.invoice), hash: String(s.invoiceHash || ''), ends: Number(s.recvExpiresAt) || 0 });
    }
    const bolt11 = usd ? String(usd.bolt11 || '') : (s.invoiceIsAddress ? '' : String(s.invoice || ''));
    if (!bolt11) { this.toast('The invoice is still being made. Press CARD when it is up.', true); return; }
    /* A card of software 1.23 that holds dollars and bitcoin pays from there in either: its holder is asked which, every time, on the
     * CURRENCY screen, before its mint is asked anything (`fcPayChoose`'s question). What it pays is then that currency's alone. */
    const held = (e && e.units && typeof e.units === 'object') ? e.units : null;
    if (held && Number(held.usd) > 0 && Number(held.sat) > 0) {
      this.haptic && this.haptic('warning');
      this.fcPickUnit({
        question: 'PAY FROM WHICH?',
        foot: 'This card holds dollars and bitcoin. The one you pick pays this time; you are asked every time.',
        bal: { usd: Math.round(Number(held.usd) || 0), sat: Math.round(Number(held.sat) || 0) }, short: {}, why: '',
      }, (u) => {
        const one = u === 'usd' ? 'usd' : 'sat';
        const picked = Object.assign({}, e, { units: null, cardUnit: one, balance: Math.round(Number(held[one]) || 0) });
        // (and the card as read, which is not copied with the rest: its mint's fee on the pieces of the chosen currency is worked out from it)
        try { Object.defineProperty(picked, 'cardRead', { value: e.cardRead || null, enumerable: false }); } catch (eR) { /* the fee is then found at the tap */ }
        this.fcXmBegin(picked, sats, offline, usd);
      });
      return;
    }
    /* A card of 1.23 holding one currency, and not its record's (a dollar card loaded with bitcoin, say): it pays in the one it
     * holds, with that balance. It was asked in its record's, with its record's balance of nothing: a card with ₿95,000 on it at
     * Forge, tapped at a phone on Minibits, was quoted in dollars and told "The card holds $0.00" (2026-11-01). */
    if (held && !(Number(held.usd) > 0 && Number(held.sat) > 0) && (Number(held.usd) > 0 || Number(held.sat) > 0)) {
      const one = Number(held.usd) > 0 ? 'usd' : 'sat';
      const was = e.cardUnit === 'usd' ? 'usd' : 'sat';
      if (one !== was || Math.round(Number(e.balance) || 0) !== Math.round(Number(held[one]) || 0)) {
        const picked = Object.assign({}, e, { units: null, cardUnit: one, balance: Math.round(Number(held[one]) || 0) });
        try { Object.defineProperty(picked, 'cardRead', { value: e.cardRead || null, enumerable: false }); } catch (eR) { /* the fee is then found at the tap */ }
        console.log('[foxy] card: at another mint it holds ' + (one === 'usd' ? 'dollars' : 'bitcoin') + ' only, so it pays in that');
        e = picked;
      }
    }
    // the code on screen is paid by the card from its mint, not by sats from this phone (`fcUsdPay`)
    if (usd) this._fcUsd = null;
    const ask = usd ? { unit: 'usd', amount: Math.round(Number(usd.cents) || 0) }
      : { unit: 'sat', amount: Math.round(Number((W.amountOf && W.amountOf(bolt11)) || sats) || 0) };
    const x = {
      xm: true, mint: this.fcMintKey(e.mint), home: this.fcMintKey(W.mintUrl), payUnit: e.cardUnit === 'usd' ? 'usd' : 'sat',
      key: String(e.key || ''), pinSet: !!e.pinSet, noPinLeft: Math.round(Number(e.noPinLeft) || 0), balance: Math.round(Number(e.balance) || 0),
      usdAsk: !!usd, ask, bolt11, hash: usd ? String(usd.hash || '') : String(s.invoiceHash || ''), ends: usd ? (Number(usd.ends) || 0) : 0,
      quote: null, pay: 0, want: 0, cardFee: 0, fee: 0, err: '', short: false,
    };
    // the card as read, in memory only: what its mint charges on the pieces it would pay with is worked out from it (`cardCrossQuote`)
    this._fcXmCard = e.cardRead || null;
    // the card's pieces owed back to it at its mint go on from here, whatever mint this phone is at (`fcWriteAsk`)
    this._fcXmAt = Object.assign({}, this._fcXmAt || {}, { [x.mint]: true });
    console.log('[foxy] card: its money is at ' + x.mint + '; it is asked to pay this phone’s invoice from there');
    this.fcXmOpen(x);
  }

  // the confirmation, for the agreement `x`: its figures asked of the card's mint afresh
  fcXmOpen(x) {
    const fresh = Object.assign({}, x, { quote: null, pay: 0, want: 0, cardFee: 0, fee: 0, err: '', short: false });
    if (this.state.screen === 'fcXmConfirm') this.setState({ fcXm: fresh });
    else this.setState(p => ({ screen: 'fcXmConfirm', stack: p.stack.concat([p.screen]), fcXm: fresh }));
    this.fcXmQuote();
  }

  /* What the card's mint asks for this phone's invoice, in the card's unit (21a-flashcard.js, `cardCrossQuote`), asked with this
   * phone at its own mint: a melt quote commits to nothing. */
  fcXmQuote() {
    const W = this.fcW();
    const x0 = this.state.fcXm;
    if (!W || !x0) return;
    const run = (this._fcXmRun = (this._fcXmRun || 0) + 1);
    const put = (more) => {
      const x = this.state.fcXm;
      if (run !== this._fcXmRun || !x || x.bolt11 !== x0.bolt11) return;
      this.setState({ fcXm: Object.assign({}, x, more) });
    };
    put({ quote: null, err: '', pay: 0, want: 0, cardFee: 0, fee: 0, short: false });
    /* `pay`: the most that comes off the card, its mint's fee on its own pieces in it (`cardFee`); `want`: what the tap asks it for, the
     * hold that pays the invoice. A card that does not hold `pay` is `short`: nothing on the screen can change that. */
    Promise.resolve().then(() => W.cardCrossQuote(x0.mint, x0.bolt11, x0.payUnit, this._fcXmCard || undefined)).then((q) => {
      const short = q.total > x0.balance;
      put({ quote: q.quote, pay: q.total, want: q.want || q.total, cardFee: Math.max(0, Number(q.cardFee) || 0), fee: q.fee, short, err: short
        ? 'The card holds ' + this.fcSats(x0.balance, x0.payUnit) + ', and this needs ' + this.fcSats(q.total, x0.payUnit) + ' with its fee.' : '' });
    }, (e) => {
      put({ err: 'The card’s mint could not say what this costs: ' + String((W.reason ? W.reason(e) : (e && e.message)) || 'it did not answer').replace(/\.?$/, '.') });
    });
  }

  // the receive screen's code was renewed under the confirmation (12-receive.js, `recvRequote`): the card pays the new one
  fcXmRenew() {
    const x = this.state.fcXm;
    const s = this.state;
    if (!x || !s.invoice || s.invoice === x.bolt11) return;
    this.fcXmOpen(Object.assign({}, x, { bolt11: String(s.invoice), hash: String(s.invoiceHash || ''), ends: Number(s.recvExpiresAt) || 0 }));
  }

  /* The confirmation (confirmSpec): what the card pays, dollars first, before its PIN is asked or it is touched again. The rows: what
   * this phone receives, the fee the card pays on top, and the two mints. */
  fcXmSpec() {
    const x = this.state.fcXm || { ask: { unit: 'sat', amount: 0 }, payUnit: 'sat' };
    const u = x.payUnit === 'usd' ? 'usd' : 'sat';
    const fig = (n, unit) => (unit === 'usd' ? { main: this.fcSats(n, 'usd'), sub: '' } : this.money(n));
    const known = !!x.quote && x.pay > 0;
    const gets = fig(x.ask.amount, x.ask.unit);
    const _tx = (v) => (typeof v === 'string' && typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(v) : v);
    const rows = [
      this.cfRow('YOU RECEIVE', gets.main, { sub: gets.sub }),
      this.cfRow('FEE, PAID BY THE CARD', x.err && !known ? _tx('UNKNOWN') : known ? _tx('UP TO ' + fig(x.fee, u).main) : _tx('CHECKING…'),
                 { sub: known ? fig(x.fee, u).sub : '', ink: 'var(--btc-ink)' }),
      this.cfRow('THE CARD’S MINT', String(this.mintNameOf(x.mint) || '').toUpperCase(), { half: true }),
      this.cfRow('YOUR MINT', String(this.mintNameOf(x.home) || '').toUpperCase(), { half: true }),
    ];
    const subtitle = 'This card’s money is at another mint. It pays your invoice from there, and pays the fee.'
      + (known ? ' What the fee does not use goes back on the card.' : '');
    /* A card that does not hold enough: said, with the PAY it would take greyed. Asking the mint again cannot change it; the way out is the
     * round back button. */
    if (x.err && x.short && known) {
      return {
        title: 'A CARD FROM ANOTHER MINT', amountLabel: 'THE CARD PAYS',
        amount: fig(x.pay, u).main, amountSub: fig(x.pay, u).sub, amountInk: '#FF5C5C', rows,
        subtitle, warn: x.err, cta: 'PAY ' + fig(x.pay, u).main, ctaTone: 'go', ctaBusy: true, go: () => {},
      };
    }
    if (x.err) {
      return {
        title: 'A CARD FROM ANOTHER MINT', amountLabel: 'THE CARD PAYS',
        amount: known ? fig(x.pay, u).main : gets.main + ' + fee', amountSub: known ? fig(x.pay, u).sub : '', amountInk: '#FF5C5C', rows,
        subtitle, warn: x.err, cta: 'TRY AGAIN', ctaTone: 'warn', go: () => this.fcXmQuote(),
      };
    }
    return {
      title: 'A CARD FROM ANOTHER MINT', amountLabel: 'THE CARD PAYS',
      amount: known ? fig(x.pay, u).main : gets.main + ' + fee', amountSub: known ? fig(x.pay, u).sub : '', rows, subtitle,
      cta: known ? 'PAY ' + fig(x.pay, u).main : 'CHECKING THE FEE…', ctaTone: 'go', ctaBusy: !known,
      go: () => { if (known) this.fcXmPay(); },
    };
  }

  /* PAY on the confirmation: back to the receive screen, and the card tapped for the total, with its PIN first where it will want it
   * (it has one, and what it pays without one does not cover the total). The tap is a till's in every way (`fcPayRun`). */
  fcXmPay() {
    const W = this.fcW();
    const x = this.state.fcXm;
    if (!W || !x || !x.quote || !(x.pay > 0) || x.short) return;
    if (this.offlineNow() || (W.cardOnline && !W.cardOnline())) { this.fcXmOffline(); return; }
    // a dollar code with less than half a minute left is renewed first (12-receive.js), and the card pays the new one (`fcXmRenew`)
    if (x.ends && x.ends - Date.now() < 30000) {
      this.toast('This code has almost run out. A new one is being made, and the fee asked again.', true);
      if (this.recvRequote) this.recvRequote(this._invoiceRun);
      return;
    }
    if (!this.fcQuoteFresh(x.quote)) { this.fcXmOpen(x); return; }
    const terms = Object.assign({}, x);
    this.setState(p => ({ fcXm: null, screen: p.stack.length ? p.stack[p.stack.length - 1] : 'confirm', stack: p.stack.slice(0, -1) }));
    this._fcXmLive = terms;
    /* The card is asked for the hold (`want`), and its mint's fee on its own pieces comes on top, up to what was shown (`cardFee`,
     * `feeMost`): `pay`, the most it is charged, is what the screens say. */
    const want = Math.max(0, Math.round(Number(x.want || x.pay) || 0));
    if (x.pinSet && !(x.noPinLeft >= x.pay)) { this.fcPayAsk(want, false, false, null, null, null, terms, x.payUnit); return; }
    this.fcPayStart(want, false, null, null, null, terms);
  }

  /* To the card's mint, for the tap and the melt: a visit (21a-flashcard.js, `cardVisit`), never saved as this phone's own, and with
   * what else is started meanwhile (an invoice, a payment, the late claims) waiting for this phone to be home. `fcXmHome` ends it. */
  fcXmGo(x, then) {
    const W = this.fcW();
    if (!W) return;
    if (this.offlineNow() || (W.cardOnline && !W.cardOnline())) { this.fcXmOffline(); return; }
    clearTimeout(this._fcXmStayT);
    this._fcXmLive = x;
    const v = this._fcXmVisit;
    if (v && this.fcMintKey(v.mint) === this.fcMintKey(x.mint) && this.fcXmThere(x)) { then(); return; }
    /* The seconds this takes showed the receive's code bare, as if nothing had happened to it (the owner saw "the receive invoice
     * screen for a second" between confirming and the sheet): a screen says what is going on instead. */
    if (this.showMelt) this.showMelt('Reaching ' + this.mintNameOf(x.mint) + '\u2026', 30000);
    Promise.resolve().then(() => W.cardVisit(x.mint)).then((visit) => {
      if (this.hideMelt) this.hideMelt();
      // a visit already ended by the time this one is there (a back out of the pad meanwhile) ends this one too
      if (this._fcXmLive !== x) { visit.end(); return; }
      this._fcXmVisit = visit;
      then();
    }, (e) => {
      if (this.hideMelt) this.hideMelt();
      console.warn('[foxy] card: the card’s mint could not be reached:', (W.reason ? W.reason(e) : (e && e.message)));
      this._fcXmLive = null;
      this.haptic && this.haptic('error');
      this.blockedCard('fc-xm-away', { tone: 'warn', title: 'NOT PAID',
        reason: 'Foxy could not reach ' + this.mintNameOf(x.mint) + ', where this card’s money is. Nothing was taken.' });
    });
  }

  /* The visit is over, however the payment went: this phone goes home, and keeps trying until it is there (`cardVisit`). Resolves
   * once it is home; what is said on the screen meanwhile does not wait for that. What the payment left at the card's mint is
   * settled there by the wallet, on a visit of its own (`cardAwayLeft`), once home. */
  fcXmHome() {
    const W = this.fcW();
    clearTimeout(this._fcXmStayT);
    this._fcXmLive = null;
    const v = this._fcXmVisit;
    this._fcXmVisit = null;
    if (!W || !v) return Promise.resolve();
    return Promise.resolve(v.end()).then(() => {
      this.refreshBalance();
      this.loadHistory();
      // and anything the payment left at the card's mint, settled there now that nothing else is (a minute's wait is the wallet's)
      if (W.cardAwayLeft) W.cardAwayLeft({ skipDue: true }).then((at) => { if (at && at.length) { this.refreshBalance(); this.loadHistory(); if (this.fcMoneyWaiting) this.fcMoneyWaiting(); } }, () => {});
    });
  }

  /* Kept at the card's mint for a flow that goes on there (a tap left part way, a mint that has not answered), which comes home when it
   * ends; and home after FC_XM_STAY_MS whatever, once no card flow is running. */
  fcXmStay() {
    clearTimeout(this._fcXmStayT);
    const wait = () => {
      this._fcXmStayT = setTimeout(() => {
        if (this.cardFlowBusy && this.cardFlowBusy()) { wait(); return; }
        this.fcXmHome();
      }, Number(this.FC_XM_STAY_MS) || 200000);
    };
    wait();
  }

  /* The card has paid this phone, and its pieces are held at its mint for this phone's own invoice: they are melted there, with the
   * quote agreed (`pay`, `opts.held`), and this phone goes home. Paid, the receive screen's watch of the invoice is asked at once,
   * and lands it. With the mint and unanswered, the wallet's own asking settles the melt, as any payment it is waiting on, and the
   * invoice lands when it is paid. Not paid (refused, or the code ran out first), the pieces go back to the card: made into pieces
   * for it at its mint and owed to it, put on at its next tap, with nothing taken (`cardOutBack`). */
  fcXmMelt(xm) {
    const W = this.fcW();
    this.refreshBalance();
    this.loadHistory();
    if (!W || xm.melting || xm.done) return;
    const held = String(xm.held || '');
    // (said at once: the way home does not hold up what is said)
    const back = (e, plain) => {
      const said = String(plain || (e ? (W.reason ? W.reason(e) : e.message) : '') || 'The payment was not made.').trim().replace(/\.?$/, '.');
      console.log('[foxy] card: the invoice was not paid from the card’s mint; what the card paid goes back to it — ' + said);
      // made into pieces for the card while this phone is still at its mint (`cardOutBack`), then home
      Promise.resolve(held && W.cardOutBack ? W.cardOutBack(held) : null).catch(() => null).then((r) => {
        this.fcXmHome();
        this.refreshBalance();
        this.loadHistory();
        this.fcFailed({ card: 'not-paid-out', message: said, amount: this.fcAmt(r) || xm.pay, unit: xm.payUnit, made: !!(r && r.made) }, { paying: true });
      });
    };
    if (!held) { xm.done = true; back(null, 'The card’s pieces were not kept for this payment.'); return; }
    // the code ran out while the card was read: the mint refuses a melt of it, so none is sent
    if (xm.ends && xm.ends - Date.now() < 5000) { xm.done = true; back(null, 'The code ran out while the card paid.'); return; }
    xm.melting = true;
    console.log('[foxy] card: ' + xm.want + (xm.payUnit === 'usd' ? ' cents' : ' sats') + ' held at the card’s mint; they pay this phone’s invoice');
    if (xm.quote && xm.quote.quote && xm.quote.quote.quote) this.txIsNew(String(xm.quote.quote.quote));
    /* The mint has not said yet: the wallet's own asking settles the melt (from home as well), and the invoice lands when it is paid;
     * the melt's change, and the whole of a melt found not to have gone, are the card's, owed to it at its mint (`cardAwayLeft`). */
    const waiting = () => {
      // (the code it pays is held until the mint answers, home or not: `fcUsdHolds`)
      if (xm.hash && xm.bolt11) this._fcXmPending = { hash: xm.hash, bolt11: xm.bolt11 };
      this.fcXmHome();
      console.log('[foxy] card: the payment from the card’s mint is pending');
      this.toast('The card’s mint has not answered yet. The payment lands when it does.', true);
    };
    /* The reserve the Lightning payment did not use is the card's (`changeToCard`), held for it and owed to it here, at its mint,
     * before this phone goes home: it goes on at the card's next tap, as the change of a payment out of a card always does. */
    Promise.resolve().then(() => W.pay(xm.bolt11, () => {}, { unit: xm.payUnit, quote: xm.quote, held, card: xm.key, changeToCard: true, cardVisit: true })).then((paid) => {
      xm.melting = false;
      xm.done = true;
      if (paid && paid.hash) this.txIsNew(String(paid.hash));
      if (paid && paid.pending) { waiting(); return; }
      const ch = paid && paid.cardChange;
      Promise.resolve(ch && this.fcAmt(ch) > 0 && W.cardOutBack ? W.cardOutBack(ch.id) : null).catch(() => null).then((r) => {
        this.fcXmHome().then(() => this.fcBtcLand(xm));
        // owed to the card now: its change tap, as after any till payment with change (TAP TO RECEIVE, no PIN)
        if (r && r.made && this.fcAmt(r) > 0) {
          this.refreshBalance();
          this.loadHistory();
          this.fcChangeWaiting(this.fcAmt(r), 0, xm.payUnit);
        }
      });
    }, (e) => {
      xm.melting = false;
      xm.done = true;
      if (e && e.pending) { waiting(); return; }
      back(e, e && e.plain);
    });
  }

  /* The payment is given up: what the card signed for it is made into pieces
   * for the card again, and the sheet comes up by itself to put them back. With
   * no route to the mint they are made once there is one, and said so. */
  /* `key`: the card held, where it is known; with none, every card held is let go, and the wallet answers each unit apart
   * (`also`), so a bitcoin card's sats and a dollar card's cents are never said as one figure. */
  fcLetGo(key) {
    const W = this.fcW();
    if (!W || !W.cardHeldLetGo) return Promise.resolve();
    return W.cardHeldLetGo(key || undefined).then((r) => {
      if (r && r.made && this.fcAmt(r) > 0) { this.fcReceiveNow(this.fcAmt(r), 0, { putBack: true, unit: this.fcUnitOf(r) }); return; }
      if (r && this.fcAmt(r) > 0) {
        this.blockedCard('fc-let-go', {
          tone: 'warn', title: 'NOT PAID',
          reason: 'What the card signed goes back on it once this phone reaches the mint, and the card\u2019s next tap here puts it back.',
          shut: { label: 'OK' },
        });
        return;
      }
      /* A card that signs once for a payment, taken away as it signed: whether
       * it signed is the card's to say, at its next tap here. */
      if (W.cardAskedOpen && W.cardAskedOpen() > 0) {
        this.blockedCard('fc-let-go', {
          tone: 'warn', title: 'NOT PAID',
          reason: 'If the card signed as it was taken away, its next tap on this phone finds that out and puts the money back on it.',
          shut: { label: 'OK' },
        });
      }
    }, () => {});
  }

  /* The change for a payment could not be made (the mint did not make it):
   * the payment stands, and this phone makes the change when it next
   * connects, after which a tap of the card here receives it. */
  /* The mint has signed change a card tapped here is owed from another phone's payment (08a-flashcard.js `cardPickupAsk`, `onCardPickup`). Where
   * that card was read here a moment ago (the keeper's decision 3 = A: a few seconds, the sheet's screen still in mind), one more tap is asked
   * for, and puts it on with no PIN; otherwise nothing is said, and the card's next tap here puts it on by itself. */
  fcPickupHeard(info) {
    const W = this.fcW ? this.fcW() : null;
    const last = W && W.cardLastRead ? W.cardLastRead() : null;
    if (!info || !(Number(info.amount) > 0) || !last || last.key !== info.key || Date.now() - (Number(last.at) || 0) > this.FC_PICKUP_ASK_MS) return;
    // (never over another card flow: the card's next tap here puts it on by itself)
    if (this.cardFlowBusy && this.cardFlowBusy()) return;
    const unit = info.unit === 'usd' ? 'usd' : undefined;
    this.blockedCard('fc-pickup', {
      title: 'ADDING CHANGE',
      reason: 'This card is owed ' + this.fcPrice(info.amount, unit) + ' from an earlier payment. Hold it to the phone.',
      retry: 'TAP CARD', go: () => this.fcPickupTap(info),
      shut: { label: 'LATER' },
    });
  }
  /* (`info`: what the card is owed, so its tap is drawn as a change tap is: TAP FOR CHANGE, ADDING CHANGE, the change, and the sheet
   * "Hold to add $0.53 change"; red team of b5/change-tap-amount, 3) */
  fcPickupTap(info) {
    const W = this.fcW ? this.fcW() : null;
    if (!W || !W.cardChangePickup) return Promise.resolve(null);
    const n = Math.round(Number(info && info.amount) || 0);
    const lk = n > 0 ? this.fcReceiveLook(0, n, info && info.unit === 'usd' ? 'usd' : undefined) : null;
    const o = lk ? { flow: 'change', look: lk.look, amount: lk.amount, sheet: lk.sheet } : {};
    return this.fcTap(o, (link) => W.cardChangePickup(link)).then((r) => {
      if (r && r.amount > 0) this.toast('Added ' + this.fcPrice(r.amount, r.unit === 'usd' ? 'usd' : undefined) + ' to this card. It\u2019s the card\u2019s money, not this phone\u2019s.');
      return r;
    }, () => null);
  }

  /* A card paid this phone with no route and made its own change (08a-flashcard.js `cardOfflinePick`): the change is signed by the mint once
   * this phone posts the payment, and goes on at the card's next tap on any Foxy phone. The keeper's words (2026-11-21). */
  /* `date`: the payment's pieces' date (seconds), 0 for undated pieces (a simple card): what happens if this phone never gets back online. */
  /* `tail`: the part of it this phone makes once online and sends back to the card, and not the card itself (08a2-offline-tail.js): said
   * to the cashier plainly. */
  fcChangeOffline(amount, unit, date, tail) {
    const d = Number(date) || 0;
    const t = Number(tail) || 0;
    const tailSay = t > 0 ? ' ' + this.fcPrice(t, unit) + ' of change goes back to the card once this phone is online.' : '';
    // (the day its owner can take it back: the pieces' date and the take-back's margin after it, a day)
    const W = this.fcW ? this.fcW() : null;
    const margin = (W && W.cardTakeBackAfterSecs) ? Number(W.cardTakeBackAfterSecs()) || 86400 : 86400;
    const never = d > 0
      ? ' If this phone never gets back online, the card\u2019s owner can take the whole payment back after ' + this.fcDayShort(d + margin) + '.'
      : ' If this phone never gets back online, this change is lost.';
    this.blockedCard('fc-change-offline', {
      tone: 'warn', title: this.fcPrice(amount, unit) + ' is due in change.',
      reason: 'It will be ready once this phone is back online, and goes on your card the next time you tap it on any Foxy phone. You can\u2019t spend this change until then.' + never,
      // (the tail, made by this phone and not the card: told to the cashier plainly)
      chip: 'This phone holds the customer\u2019s change until it\u2019s online. Connect it soon.' + tailSay,
      shut: { label: 'OK' },
    });
  }

  fcChangeLater(sats, paid, unit) {
    const p = Math.round(Number(paid) || 0);
    this.blockedCard('fc-change-later', {
      tone: 'warn', title: 'CHANGE NOT MADE YET',
      reason: (p > 0 ? 'Paid ' + this.fcSats(p, unit) + '. ' : '') + 'The mint did not make its ' + this.fcSats(sats, unit)
        + ' of change. This phone tries again whenever it connects, and then a tap of the card here receives it.',
      chip: 'It is owed to that card and no other.',
      shut: { label: 'OK' },
    });
  }

  /* The second tap of a payment, asked for as soon as the mint has said paid:
   * the phone's sheet comes up by itself for the card again, with nothing to
   * press first. PIN, tap, remove the card, wait, tap again. A sheet that ends
   * with no card read (cancelled, timed out, Foxy put away) leaves TAP TO
   * RECEIVE up instead, so the change is never left without a way to it. A
   * moment's pause first: iOS refuses a reading session started on the heels
   * of the last one. */
  /* `o.unit`: the unit of the card the change is for, which its figures are in. */
  fcReceiveNow(sats, paid, o) {
    const p = Math.round(Number(paid) || 0);
    const n = Math.round(Number(sats) || 0);
    const putBack = !!(o && o.putBack);
    const unit = (o && o.unit === 'usd') ? 'usd' : undefined;
    clearTimeout(this._fcReceiveT);
    // (as long as the last sheet still needs, and no longer: `fcSheetWaitMs`, read before TAP TO CONFIRM's look starts a new tap's)
    const wait = this.fcSheetWaitMs(), gen = this._fcFlowGen;
    // TAP TO CONFIRM from now, through the pause and the tap, with nothing to press until the sheet is up
    if (!putBack) { this._fcTapO = this.fcReceiveLook(p, n, unit, o && o.only); this.fcStage('receive'); }
    // (the lock or a put-away in the pause: no sheet, and what waits stays owed to the card, as `fcWriteRun` leaves it: `fcPinsForget`)
    this._fcReceiveLost = this.fcLostRelease();
    this._fcReceiveT = setTimeout(() => {
      this._fcReceiveT = null;
      this._fcReceiveLost = null;
      // (the lock or another card flow first: no sheet, and what waits stays owed to the card)
      if (gen !== this._fcFlowGen || this._pinLocked) { console.log('[foxy] card: the change tap is not asked: the lock or another card flow came first'); return; }
      const W = this.fcW();
      // written meanwhile (or never owed here): nothing to ask for, and nothing to hold a confirmation for
      if (!W || !this.fcOwedAfterPaying()) {
        this.hideStage('card');
        this.fcReleaseConfirm('nothing is waiting for the card');
        return;
      }
      this.fcWriteRun('', Object.assign({ change: true, receive: !putBack, paid: p, sats: n,
                                          sheet: putBack ? 'Tap to put back signatures.' : '' }, unit ? { unit } : {}, (o && this.fcPinLive(o.paidPin) && o.only) ? { paidPin: o.paidPin, only: o.only } : (o && o.only) ? { only: o.only } : {},
                                          // (the PIN asked for this tap backed out of: the tail left for later with no question, `fcTailPinStart`)
                                          (o && o.tailLater) ? { tailLater: true } : {},
                                          // (the payment it is the change of, where known: its own rows named, `fcChangeTail`)
                                          (o && o.forHash) ? { forHash: String(o.forHash) } : {}));
    }, wait);
  }

  /* How long the next sheet of a card flow waits after the last (neon audit PERF-CARD-01). It was 2.5 s, always: iOS refuses a reading
   * session begun on the heels of the last, while that one's sheet is still going away (about 1.2 s, Foxy/Flashcard/SheetClock.swift), and
   * the phone's own link asks again by itself when it says busy (CardLink.swift). So: none on Android, which has no such sheet; none on an
   * iPhone once the last sheet is known gone (`fcSheetGone`, the app given the screen back) after the card was let go; otherwise what is
   * left of FC_SHEET_SETTLE_MS from the card's release (or from now, where none is known). The change tap is asked after the mint's
   * swap, which most often outlasts the sheet: that wait was all dead air. */
  FC_SHEET_SETTLE_MS = 1300;
  fcSheetWaitMs() {
    let android = false;
    try {
      const said = String(/** @type {any} */ (window).FoxyPlatform || '').toLowerCase();
      android = said ? said === 'android' : /Android/.test(String((window.navigator && window.navigator.userAgent) || ''));
    } catch (e) { android = false; }
    if (android) return 0;
    const t = (this._fcTapO && this._fcTapO.t) || null;
    const let_go = t && t.goneAt ? Number(t.goneAt) : 0;
    if (t && t.sheetGoneAt && Number(t.sheetGoneAt) >= let_go) return 0;
    const since = let_go ? Math.max(0, Date.now() - let_go) : 0;
    return Math.max(0, this.FC_SHEET_SETTLE_MS - since);
  }

  /* What TAP TO CONFIRM is drawn with for a tap that only takes change: the change that goes back on the card, never the payment
   * it is the second tap of (the keeper, 2026-11-27: "You are owed $0.53 in change", and the tap says the $0.53). Where the caller
   * has no figure for it, what this phone owes cards after paying, in that unit (and that card's alone, `only`, where it is named).
   * The phone's sheet names it too. `paid` is kept for the callers and not drawn. */
  fcReceiveLook(paid, sats, unit, only) {
    let n = Math.round(Number(sats) || 0);
    if (!(n > 0)) n = this.fcChangeOwed(unit, only);
    const amount = this.fcPrice(n, unit);
    return { look: 'receive', amount, sheet: n > 0 ? 'Hold to add ' + amount + ' change' : '', change: n };
  }

  /* What is still owed of a change tap's change once the card has left part way: the change it was for (`_changeLeft`, set as the tap
   * begins) less what went on (`wroteAmount`, said by the write that ended, 08a-flashcard.js `cardWriteOwed`; counted once, `_counted`).
   * The rows owed keep a row whole until all of it is on, so they are not what is left. Red team of b5/change-tap-amount, 1. */
  fcChangeLeft(opt, w) {
    if (!opt || !(Number(opt._changeLeft) > 0)) return 0;
    if (w && typeof w === 'object' && !w._counted) {
      opt._changeLeft = Math.max(0, Number(opt._changeLeft) - (Math.round(Number(w.wroteAmount) || 0)));
      try { w._counted = true; } catch (x) { /* a frozen error is counted again at most */ }
    }
    return Number(opt._changeLeft) || 0;
  }

  /* What this phone owes cards of a payment (change, a refund, a put back), in one unit: a change tap's figure where it was given none. */
  fcChangeOwed(unit, only) {
    const W = this.fcW();
    const u = unit === 'usd' ? 'usd' : 'sat';
    return ((W && W.cardOwed()) || [])
      .filter((r) => r && (r.kind === 'change' || r.kind === 'refund' || r.kind === 'putback') && (!only || r.card === only) && this.fcUnitOf(r) === u)
      .reduce((a, r) => a + (Number(this.fcAmt(r)) || 0), 0);
  }

  /* The second tap of a payment: RECEIVE. `paid` is what was paid, where
   * this phone was the till; a holder's own withdrawal with change has none. */
  /* `paidPin`, `only`: the PIN typed for the payment and the key of the card that paid; the PIN is carried only with the key, and the
   * tap is held to that card (`fcWriteRun`). */
  // (`forHash`: the payment, where known, carried into its tap, `fcChangeTail`)
  fcChangeWaiting(sats, paid, unit, paidPin, only, forHash) {
    const p = Math.round(Number(paid) || 0);
    this.blockedCard('fc-change', {
      tone: 'warn', title: 'TAP TO RECEIVE',
      reason: (p > 0 ? 'Paid ' + this.fcSats(p, unit) + '. ' : 'The money is off the card. ')
        + 'Tap the card again to receive its ' + this.fcSats(sats, unit) + ' of change. ' + (this.fcOwedHasOwn(only) ? 'No PIN is needed.' : this.fcNoPinWords()),
      chip: (p > 0 ? 'Tap 2 of 2. ' : '') + 'The change is kept for that card and no other.',
      retry: 'TAP CARD', go: () => this.fcWriteAsk(Object.assign({ paid: p, receive: true }, unit === 'usd' ? { unit } : {}, (this.fcPinLive(paidPin) && only) ? { paidPin, only } : {}, forHash ? { forHash: String(forHash) } : {})),
      shut: { label: 'LATER', tap: () => this.fcReleaseConfirm('the change is left for later') },
    });
  }

  /* ---- the rest of a payment's change, which needs the card's PIN (the card-tail fix, 2026-11-26) ------------------------------
   *
   * A card makes four pieces of its change at the most; the rest (the tail) is made here, and is plain pieces, which a card takes only
   * with its PIN given in the tap (08a-flashcard.js `cardWriteOwed`). A payment made with no PIN, whose change has a tail, has the
   * card's own change put on at the change tap and the tail left owed, `pin-needed`. The keeper's decision (B1): asked once, on the
   * spot. The payment's confirmation goes up at once (it no longer waits for the tail, F3), and one card over it says what is back
   * and what is still to go on: ENTER PIN is the card's PIN pad, held to that card, and then one tap that writes the tail; LATER drops
   * it off for the card at once and says where it turns up. Its PIN pad backed out of is LATER; that tap's sheet cancelled is CHANGE
   * NOT ON THE CARD YET, as a change tap's always is (`fcStillWaiting`). A payment made with the PIN puts the tail on in its change tap
   * with that PIN, as before (`paidPin`), and never comes here.
   *
   * Not a card flow that holds other payments' confirmations (`cardFlowBusy`): this payment's own is up already, and a till where
   * nobody presses it would keep the next sale's back; its PIN pad and its tap are, as every card's are. Taken down by itself, as
   * LATER, when the hold begun as the card signed runs out (`fcHoldConfirm`, FC_HOLD_MS at the most), with the drop-off's hold. */
  /* ---- the PIN for the change tap, asked as the card is let go (the keeper, 2026-11-27: "right now it's confusing because I tap to get
   * change twice") ---------------------------------------------------------------------------------------------------------------
   *
   * A payment made with no PIN whose change has a tail (more pieces than the card makes itself, CARD_CHANGE_PIECES, or than it has openings
   * free; made here after the swap and put on only with the card's PIN, 08a-flashcard.js `cardWriteOwed`): the wallet says the tail it
   * planned as the card is let go (`tail` on CHECKING), and the PIN pad comes up at once, while the mint swaps and the tail is made, so
   * no time is added. The one change tap then carries that PIN (`paidPin`, as for a payment made with the PIN) and puts the card's own
   * change and the tail on in the same tap: pay tap, PIN, change tap, PAID. Backed out of: the change tap puts the card's own change on
   * with no PIN, and the tail is left for later as LATER leaves it (`fcChangeTail`'s `later`), with no second question. The payment not
   * made, or with no change after all: the pad is taken down. */
  fcTailPinStart(info) {
    if (this._fcTailPin && this._fcTailPin.hash === String(info.hash)) return;
    if (this._fcTailPin) this.fcTailPinDrop(this._fcTailPin);
    const u = info.unit === 'usd' ? 'usd' : 'sat';
    const back = Math.max(Math.round(Number(info.back) || 0), Math.round(Number(info.tail) || 0));
    const tp = { hash: String(info.hash), state: 'asking', pin: '', then: null, pad: null };
    this._fcTailPin = tp;
    console.log('[foxy] card: ' + this.fcSats(info.tail, u) + ' of the change is made here and goes on only with the PIN; the PIN is asked for the change tap now');
    const settle = (state, pin) => {
      if (tp.state !== 'asking') return;
      tp.state = state;
      tp.pin = pin || '';
      // (handed on and let go here: kept no longer than the hand-over, CRD-H5)
      if (tp.then) { const f = tp.then; tp.then = null; const p = tp.pin; tp.pin = ''; f(p); }
    };
    this.fcAskPin({
      title: 'CARD PIN',
      subtitle: 'To put ' + this.fcBoth(back, u) + ' of change on the card.',
      cta: 'PUT ' + this.fcPrice(back, u) + ' ON CARD',
      // (backed out of: the screen under it stays, the payment is still with the mint; the card's own change goes on with no PIN)
      keepStage: true,
      onBack: () => settle('cancelled', ''),
    }, (pin) => settle('typed', pin));
    tp.pad = this._fcPadEl || null;
  }
  // the PIN asked for the change tap of payment `hash`, or null
  fcTailPinFor(hash) {
    const tp = this._fcTailPin;
    return (tp && hash && tp.hash === String(hash)) ? tp : null;
  }
  // `then(pin)` once the pad is answered: the PIN typed, or '' where it was backed out of
  /* (kept as `_fcTailPin` until it is handed on, so that the lock or Foxy put away lets it go meanwhile, `fcPinsForget`; and wiped as it is
   * handed on, CRD-H5. Review of b5/pin-first-long-change, 2) */
  fcTailPinThen(tp, then) {
    if (tp.state === 'asking') {
      tp.then = (p) => { if (this._fcTailPin === tp) this._fcTailPin = null; then(p); };
      return;
    }
    if (this._fcTailPin === tp) this._fcTailPin = null;
    const p = tp.pin;
    tp.pin = '';
    then(p);
  }
  // asked no more: the pad, where it is still up, taken down
  fcTailPinDrop(tp) {
    if (!tp) return;
    if (this._fcTailPin === tp) this._fcTailPin = null;
    const was = tp.state;
    tp.state = 'dropped';
    tp.then = null;
    tp.pin = '';
    if (was === 'asking' && tp.pad && this._fcPadEl === tp.pad && this.pinDismiss) this.pinDismiss();
  }

  // a write's result whose rest waits only for the card's PIN, after some of it went on
  fcPinTailOf(w) {
    return !!(w && Number(w.left) > 0 && w.why === 'pin-needed' && this.fcAmt(w) > 0);
  }
  fcPinTail(r, o, went, u) {
    const opt = o || {};
    const key = (r && r.card && r.card.key) || opt.only || '';
    if (opt.receive || opt.change) { this.fcChangeTail(went, u, key, opt.forHash, !!opt.tailLater); return; }
    // (any other write: the PIN pad for the rest at once, held to the card just written to, as a tap refused for want of it is)
    this.fcWriteAsk(Object.assign({}, opt, { pin: true, owner: false, change: false, noPin: false, lost: false }, key ? { only: key } : {}));
  }
  /* `back`: what of the change went on at the change tap, in `unit`; `key`: the card; `hash`: the payment (else the one whose drop-off
   * is held, `_fcTailHash`). */
  /* `later`: the PIN asked as the card was let go was backed out of (`fcTailPinStart`): the tail is left for later as LATER leaves it, and
   * not asked about again. */
  fcChangeTail(back, unit, key, hash, later0) {
    const u = unit === 'usd' ? 'usd' : 'sat';
    /* (this payment's own rows alone, by its entry (`forHash`), in its own unit: what an older payment left owed to the card keeps its
     * own row and its own TAP CARD in history and is not named here, and sats are never added to cents; review of 2026-11-26, 1. With
     * no payment known, every row owed to that card in that unit, as before: the card said its PIN is wanted, and it is asked; delta D1) */
    const h = String(hash || this._fcTailHash || '');
    const W = this.fcW();
    const rest = ((W && W.cardOwed && W.cardOwed()) || [])
      .filter((x) => x && x.card === key && this.fcUnitOf(x) === u && (!h || String(x.forHash || '') === h))
      .reduce((n, x) => n + this.fcAmt(x), 0);
    const ru = u;
    // (nothing left after all: the change is back, said as a change tap says it)
    if (!key || !(rest > 0)) {
      this.toast(this.fcSats(back, u) + ' of change is back on the card.');
      this.fcReleaseConfirm('the change is back on the card', h);
      return;
    }
    /* The rest is plain pieces, which a card takes only with its PIN: no PIN is asked for change pieces (the keeper, 2026-11-27). The
     * payment's confirmation now, the drop-off of the rest let go with it (posted once no sheet is up, 08j-card-delivery.js
     * `cdHandOffSoon`), and where it goes on said plainly: the card's next tap with its PIN (a write with the PIN, which puts on what a
     * phone dropped off for it, `cdRowsForTap`), on any Foxy phone where drop-offs are on, here where they are not. */
    console.log('[foxy] card: ' + this.fcSats(back, u) + ' of change is back on the card; ' + this.fcSats(rest, ru) + ' more is dropped off for its next tap with the PIN');
    this._fcTailAsk = null;
    this.fcReleaseConfirm('the card’s own change is back on the card', h);
    this.fcTailLetGo('the rest of the change goes on at the card’s next tap with its PIN', h);
    const anywhere = !!(W && W.cardHandOff && W.cardHandOff());
    this.toast(anywhere ? this.fcSats(rest, ru) + ' more change goes on at the card’s next tap with its PIN, on any Foxy phone.'
      : this.fcSats(rest, ru) + ' more change goes on at the card’s next tap here, with its PIN.');
  }

  /* With no PIN in the payment: every row this phone owes card `key` for payment `hash` is plain pieces (a tail, none of the card's own
   * change), which no change tap with no PIN could put on. */
  fcTailOnly(hash, key) {
    const W = this.fcW();
    const rows = ((W && W.cardOwed && W.cardOwed()) || []).filter((x) => x && x.card === key && hash && String(x.forHash || '') === String(hash));
    return rows.length > 0 && rows.every((x) => !x.own);
  }

  /* ---- what this phone owes cards -------------------------------------------
   *
   * Pieces made for a card and not on it yet: a top-up whose tap was cut
   * short, a payer's change, something a card signed for and was not paid.
   * They are locked to that card, so only it can spend them, and they go on
   * at the next tap with its PIN. */
  /* By card, in the card's own unit: `amount` is cents for a dollar card's (a card's rows are of its one unit, 08a-flashcard.js
   * `cardWriteOwed`). */
  fcOwed() {
    const W = this.fcW();
    const by = {};
    const unitOf = {};
    ((W && W.cardOwed()) || []).forEach((r) => {
      by[r.card] = (by[r.card] || 0) + this.fcAmt(r);
      if (!unitOf[r.card]) unitOf[r.card] = this.fcUnitOf(r);
    });
    return Object.keys(by).map(key => ({ key, unit: unitOf[key], amount: by[key] }));
  }

  /* What is owed to cards, in all, in one unit: one figure for a line that names no card. The unit is the one asked for
   * (`unit`, a change tap's), else that of the card on show where something is owed to it, else that of the first card owed:
   * sats and cents are never added together, and a dollar card being tapped is told its own cents. */
  /* (`key`: that card's alone, the one a PIN is asked for; B4-H07) */
  fcOwedSum(unit, key) {
    const owed = this.fcOwed().filter((r) => !key || r.key === key);
    const fc = this.state.fc;
    const shown = key ? owed[0] : fc && fc.key ? owed.filter((r) => r.key === fc.key)[0] : null;
    const u = (unit === 'usd' || unit === 'sat') ? unit : shown ? shown.unit : owed.length ? owed[0].unit : 'sat';
    return { unit: u, amount: owed.filter((r) => r.unit === u).reduce((n, r) => n + r.amount, 0) };
  }

  fcWriteAsk(o) {
    const opt = o || {};
    /* Money moved for a card waits at the mint it was moved to, and can only
     * be written from there: said here, with the way to get there, and not
     * found out at the tap. */
    const W = this.fcW();
    const here = String((W && W.mintUrl) || '').replace(/\/+$/, '');
    /* (Not what is owed at the mint of a card that has just paid this phone from there, `fcXmPay`: a card's own pieces go on it from any
     * phone, whatever mint the phone is at.) */
    const xmAt = this._fcXmAt || {};
    /* (the card on its screen, and only while that screen is up: `back()` leaves `state.fc` as it was, and a PIN typed on another screen was
     * held to the card last viewed, with its money and another's added together on the pad; outside audit B4-H07) */
    const fc0 = this.state.screen === 'flashcard' ? this.state.fc : null;
    const owedAll = (W && W.cardOwed()) || [];
    const isAway = (r) => !!(r.mint && here && r.mint !== here && !xmAt[this.fcMintKey(r.mint)]);
    /* Only the money this tap is for: the card on screen's own when it is known, or all of it. Money owed at this mint is written
     * here, and a row left at another mint for some other card does not stop it (it is told of only when nothing waits here). */
    const forThis = fc0 && fc0.key && owedAll.some(r => r.card === fc0.key) ? owedAll.filter(r => r.card === fc0.key) : owedAll;
    const away = forThis.some(r => !isAway(r)) ? null : forThis.filter(isAway)[0];
    /* Money for the card on its own screen, at another mint (a TRANSFER's new pieces, cut off before they went on): this phone visits
     * that mint for the tap and comes back (`fcMoveWrite`), and is not sent to switch. */
    if (away && !opt.here && fc0 && away.card === fc0.key && this.state.screen === 'flashcard') { this.fcMoveWrite(away.mint); return; }
    if (away && !opt.here) {
      this.blockedCard('fc-other-mint', {
        tone: 'warn', title: 'A DIFFERENT MINT',
        reason: 'That money is at ' + this.mintNameOf(away.mint) + '. Switch this phone to it, then tap the card.',
        retry: 'SWITCH MINT', go: () => this.goSwitchMint(), shut: { label: 'CANCEL' },
      });
      return;
    }
    /* The card on screen is this phone's own: it loads it with its own proof and
     * no PIN. Any other card is written to as a till writes change, with its PIN. */
    const fc = this.state.fc;
    /* A card of 1.21 and on on its screen wants its PIN for every load, its owner's and a payment's change included: the PIN is asked
     * before the card is, so it is tapped once (`fcCardPinFirst`); a tap with none, refused for want of it, then the pad and a second tap,
     * was what the owner's phone did. */
    const pinFirst = !!(fc && this.state.screen === 'flashcard' && this.fcCardPinFirst()) || this.fcKnownPinFirst();
    if (fc && fc.ownedHere && this.state.screen === 'flashcard' && !opt.pin && !pinFirst) { this.fcWriteRun('', Object.assign({}, opt, { owner: true })); return; }
    /* What is owed is a payment's change, or pieces a card signed for a payment
     * that was not made: the card has just paid, and lets the tap after a payment
     * put pieces on with no PIN. Tapped first without one; a card that asks for
     * it after all is given it on the next tap. */
    if (!opt.pin && !pinFirst && this.fcOwedAfterPaying()) { this.fcWriteRun('', Object.assign({}, opt, { change: true })); return; }
    // money made for a card that has no PIN (FOXY CARD on the send screen): nothing to ask, whoever holds it writes it
    if (opt.noPin) { this.fcWriteRun('', opt); return; }
    // (2.3: the card's own change alone, LOAD_CHANGE, goes on with no PIN: the tap asks none)
    if (!opt.pin && this.fcOwedOwnOnly()) { this.fcWriteRun('', Object.assign({}, opt, { change: true })); return; }
    /* (a change tap where some of it is the card's own change: no PIN is asked for change pieces (the keeper, 2026-11-27); its own goes on
     * with none, and the rest is dropped off for its next tap with the PIN, `fcChangeTail`) */
    if (!opt.pin && opt.receive && this.fcOwedHasOwn(opt.only || (fc0 && fc0.key) || '')) { this.fcWriteRun('', Object.assign({}, opt, { change: true })); return; }
    let sum = this.fcOwedSum(opt.unit);
    let owed = sum.amount;
    /* The PIN typed here is the card on the screen's, where the money waiting is that card's (`forThis`): the write is held to that
     * card (`only`), fixed now, as the pad opens, so the PIN never goes to another card held up, nor to a fake one that would learn it
     * (review of the post-fix follow-ups, 2026-11-23, 2). A card already named (`opt.only`) is kept. */
    const mine = !!(fc0 && fc0.key && forThis.length && forThis.every((r) => r.card === fc0.key));
    /* (and where the money waiting is all one card's, from any screen, YOUR CARD HAS MONEY WAITING's TAP CARD: that card; the wallet refuses
     * a PIN that names no card, so money waiting for two cards is put on from each card's own screen) */
    const one = forThis.length && forThis.every((r) => r.card && r.card === forThis[0].card) ? forThis[0].card : '';
    const held = opt.only ? opt : mine ? Object.assign({}, opt, { only: fc0.key }) : one ? Object.assign({}, opt, { only: one }) : opt;
    // (the pad says what goes on that card, and no other card's money beside it; B4-H07)
    if (held.only) { sum = this.fcOwedSum(opt.unit, held.only); owed = sum.amount; }
    /* No card known for the PIN (money waiting for more than one card, off any card's screen): the card first, then its PIN (the keeper,
     * 2026-11-24). The tap reads the card, and the pad then asks the PIN for that card alone; the write after it is held to it. */
    if (!held.only) {
      this.fcTap({ flow: 'load' }, (link) => W.cardLook(link, { short: true }))
        .then((c) => { if (c && c.key) this.fcWriteAsk(Object.assign({}, opt, { only: c.key, pin: true })); },
              (e) => this.fcFailed(e, { again: () => this.fcWriteAsk(opt) }));
      return;
    }
    this.fcAskPin({
      title: 'CARD PIN',
      subtitle: owed > 0 ? 'To put ' + this.fcBoth(owed, sum.unit) + ' on the card.' : 'To write to the card.',
      cta: owed > 0 ? 'PUT ' + this.fcPrice(owed, sum.unit) + ' ON CARD' : 'WRITE TO CARD',
      // backed out of: a payment's confirmation held for this goes up
      onBack: () => this.fcReleaseConfirm('the change was not taken'),
    }, (pin) => this.fcWriteRun(pin, Object.assign({}, held, { pinGen: this.fcPinGen() })));
  }

  /* Whether what this phone owes cards came of a payment: change, a refund of
   * what a card signed and left with, or a payment the mint refused put back. */
  fcOwedAfterPaying() {
    const W = this.fcW();
    return ((W && W.cardOwed()) || []).some((r) => r && (r.kind === 'change' || r.kind === 'refund' || r.kind === 'putback'));
  }

  /* `opt.owner`: this phone's own proof that it owns the card, and no PIN.
   * `opt.change`: the tap after a payment, which needs none either. */
  /* (build 3: money dropped off for a card, this phone's own or another's, is written only where the mint said UNSPENT for it in the last two
   * minutes, asked with no card held right before the sheet: 08j-card-delivery.js `cdHandOffFresh`) */
  fcWriteRun(pin, o) {
    const W = this.fcW();
    // (a tap begun: a PIN an earlier NOT ON THE CARD YET held is let go at once, before the asking below, `fcNotYet`)
    this.fcNotYetDrop();
    const cards = (W && W.cardHandOffCards && W.cardHandOff && W.cardHandOff()) ? W.cardHandOffCards() : [];
    if (!cards.length) { this.fcWriteRunNow(pin, o); return; }
    // the card on screen alone where it is one of them; otherwise each in turn, each asked on its own (never every card's in one asking)
    const fc = this.state.fc;
    const these = fc && fc.key && cards.indexOf(fc.key) >= 0 ? [fc.key] : cards;
    const asked = these.reduce((p, k) => p.then(() => W.cardHandOffFresh(k)).then(null, () => null), Promise.resolve());
    // (never waited on long: what was not asked in time stays unwritten, and the write goes on)
    let went = false, cap = null;
    /* The lock and the card flow as the wait began: the lock coming up in it (or a newer card flow) ends the tap, the PIN let go, and no
     * card sheet comes up over FOXY IS LOCKED with it after (external audit 2026-11-23). */
    const lockGen = this.fcPinGen(), flowGen = this._fcFlowGen;
    // (the cap's timer ends with the asking: no timer outlives what it waits for)
    const go = () => {
      clearTimeout(cap);
      if (went) return;
      went = true;
      if (this._pinLocked || this.fcPinGen() !== lockGen || this._fcFlowGen !== flowGen) {
        pin = '';
        console.log('[foxy] card: the app locked, or another card flow began, while the mint was asked; this tap is not made');
        this.fcReleaseConfirm('the app locked before the card was tapped', o && o.forHash);
        return;
      }
      this.fcWriteRunNow(pin, o);
    };
    cap = setTimeout(go, this.FC_FRESH_WAIT_MS);
    asked.then(go, go);
  }
  fcWriteRunNow(pin, o) {
    const W = this.fcW();
    const opt = o || {};
    // (a tap begun: a PIN an earlier NOT ON THE CARD YET held is let go, whatever took it down, `fcNotYet`)
    this.fcNotYetDrop();
    /* (a held PIN a lock or a put-away came after, `fcPinRead`: never sent; the pad asks for it again, held to the same card, as a tap
     * refused for want of it does) */
    if (pin && !this.fcPinLive(pin)) {
      console.log('[foxy] card: the app locked after the PIN was typed; it is asked for again, not sent');
      this.fcWriteAsk(Object.assign({}, opt, { pin: true, owner: false, change: false, noPin: false, paidPin: undefined, pinGen: undefined }));
      return;
    }
    const how = opt.owner ? { owner: true } : opt.change ? { change: true } : { pin };
    /* (a change tap, and the PIN tap for the rest of a payment's change, `tail` (REST OF THE CHANGE NEEDS THE PIN): drawn as the change, with
     * its sheet line; red team of b5/change-tap-amount, 2) */
    const changeTap = !!(opt.receive || opt.tail);
    const looks = changeTap ? this.fcReceiveLook(Math.round(Number(opt.paid) || 0), Math.round(Number(opt.sats) || 0), opt.unit, opt.only) : {};
    // (the change this tap is for, less what goes on as the card leaves and comes back: `fcChangeLeft`)
    if (changeTap) opt._changeLeft = Number(looks.change) || 0;
    this.fcTap({ flow: changeTap ? 'change' : 'load',
                 amount: looks.amount || (opt.sats ? this.stageMoney(opt.sats, opt.unit) : ''), look: looks.look || '', lost: !!opt.lost, wrote: !!opt.lost,
                 // (a change tap's sheet names the change, "Hold to add $0.53 change", where no other line was asked for)
                 sheet: opt.sheet || looks.sheet || '',
                 // (the pieces just made for it, known before the tap: the animation is paced on them, 26h-tap-anim.js `fcAnimFor`)
                 pieces: Number(opt.pieces) || 0,
                 // (the lock's number as its PIN was typed, where the caller knows it: a lock since, and nothing is sent, `fcTap`)
                 pinGen: (pin || opt.paidPin) ? opt.pinGen : undefined,
                 // what went on stays on: the same sheet asks for the card again for the rest
                 /* (a change tap the card left part way: the screen and the sheet say what is still owed to it, no longer the whole change; red
                  * team of b5/change-tap-amount, 1) */
                 again: (e) => {
                   if (!(e && e.card === 'gone')) return '';
                   if (changeTap) {
                     const rest = this.fcChangeLeft(opt, e);
                     if (rest > 0) {
                       const lk = this.fcReceiveLook(0, rest, opt.unit, opt.only);
                       if (this._fcTapO) this._fcTapO.amount = lk.amount;
                       return lk.sheet;
                     }
                   }
                   return (opt.receive || opt.change) ? this.FC_STEPS.hold : 'Hold for the rest.';
                 } },
               (link, on, progress) => {
                 on(opt.receive || opt.change ? 'change' : 'writing');
                 /* The change tap after a payment: the card's own change goes on with no PIN, and what the card cannot take with none goes on in
                  * the same tap with the PIN typed for the payment, so nobody is asked for it twice (`paidPin`). Only once the card has taken some of
                  * its change (so it is the card that is owed it): a card that took none and wants a PIN is asked for it, as any other, and the PIN of
                  * one card is never put to another. */
                 // (the payment's PIN goes only to the payment's own card, `only`, and only once that card has taken some change with none)
                 /* (read as the card is found, through the one accessor: a payment's PIN a lock or a put-away came after is dropped here, and the
                  * card's own change goes on with none, the rest asked for on the pad; the review of b30/card-pin-till-fix, M1b and M1c) */
                 const paidPin = this.fcPinLive(opt.paidPin);
                 if (opt.change && paidPin && opt.only) {
                   const first = (w) => W.cardWrite(link, Object.assign({ progress }, w, opt.only ? { only: opt.only } : {}));
                   return first({ change: true }).then((w) => {
                     if (!(w && Number(w.amount) > 0 && w.left > 0 && w.why === 'pin-needed')) return w;
                     return first({ pin: paidPin }).then((w2) => Object.assign({}, w2, { amount: (Number(w.amount) || 0) + (Number(w2.amount) || 0), sats: (Number(w.sats) || 0) + (Number(w2.sats) || 0) }));
                   /* (all of the change the tail: the card made none of it itself (its openings owed, the payment begun again with all of it made
                    * here, no places free), so the write with no PIN puts nothing on and says pin-needed: the PIN goes on in this same tap, still
                    * held to the card that paid, `only`, whose key the wallet checks before it says so. Review of b5/pin-first-long-change, 1) */
                   }, (e) => { if (e && e.card === 'pin-needed' && !(Number(e.wrote) > 0)) return first({ pin: paidPin }); throw e; });
                 }
                 // (money made for one card between its taps, `fcNotYet`: the write held to that card, any other refused before anything is written)
                 return W.cardWrite(link, Object.assign({ progress }, how, opt.only ? { only: opt.only } : {}));
               })
      // (Build 32) a payment's change tap ends its `card.pay` (`fcBetaEnd`; nothing where no payment is being timed)
      .then((r) => { if (changeTap) this.fcBetaEnd('pay'); return this.fcWrote(r, opt); },
            /* Not the owner after all (another card was tapped), or not the tap
             * after a payment after all: the PIN is what writes then. */
            /* And a card that wants its PIN where none was given (a card of 1.21 and on wants it for every load, its owner's too): the
             * PIN is asked, and what is waiting for the card is written with it; nothing is made again. */
            /* (held to the card that refused for want of its PIN, `pinCard`, where the caller named none: the PIN goes to that card alone;
             * outside audit B4-H07) */
            (e) => ((opt.owner && e && e.card === 'not-owner') || (opt.change && e && e.card === 'pin-needed') || (!pin && e && e.card === 'pin-needed'))
              ? this.fcWriteAsk(Object.assign({}, opt, { pin: true, owner: false, change: false, noPin: false }, (!opt.only && e && e.pinCard) ? { only: e.pinCard } : {}))
              // (TRY AGAIN on NOT ON THE CARD YET with another card held up: nothing written to it, and the same two choices, `fcNotYet`)
              : ((opt.notYet || opt.receive) && e && e.card === 'wrong-card')
                ? this.fcNotYet(Object.assign({}, opt, { other: true }, opt.receive ? { notYet: true, changeNotYet: true } : {}), pin)
              : (e && e.card === 'cancelled')
                ? this.fcStillWaiting(opt, pin)
                /* The card left after some pieces went on: the sheet again by
                 * itself for the rest. A tap of it that reads no card says what
                 * is still waiting. Where nothing went on, the card says so and
                 * waits to be asked, so a card that keeps leaving is not asked forever. */
                // the sheet asked for the card again and was dismissed: what is still waiting is said, with TAP CARD
                : (e && e.card === 'gone' && e.sheetClosed)
                  ? this.fcStillWaiting(opt, pin)
                : (e && e.card === 'gone' && e.wrote > 0)
                  ? this.fcWriteAgain(opt, e)
                  /* (and with none of it on: the money still waits for the card, TAP AGAIN, 1e) */
                  : (e && e.card === 'gone')
                    ? this.fcStillWaiting(opt, pin)
                    : (this.fcReleaseConfirm('the change tap failed', opt.forHash), this.fcFailed(e, { again: () => this.fcWriteAsk(
                      /* (a wrong PIN carried from the pad before the change tap, `paidPin`: the card's own change went on with none, and TRY AGAIN is
                       * the card's PIN pad for the rest, then one tap, as a tap refused for want of it is; not the paid PIN's tap again, which asks
                       * the card with no PIN first and finds nothing it may write, `fcTailPinStart`) */
                      (e && e.card === 'wrong-pin' && opt.paidPin) ? Object.assign({}, opt, { pin: true, owner: false, change: false, noPin: false, paidPin: undefined }) : opt) })));
  }

  /* RECEIVE in the same sheet as SEND.
   *
   * The card has signed and may be taken away; the sheet stayed up saying so
   * (`keepSheet`, 08a-flashcard.js) while the mint answered and the change was
   * made. Now the same sheet asks for the card again and puts the change on,
   * with no PIN, and ends saying the change is back. A second sheet opened for
   * this was refused by iOS as often as not, and the person was left a card to
   * press. Never throws: whatever is not done here (the sheet dismissed, or
   * timed out at iOS's minute, or a card that wants its PIN) is left on the
   * result unwritten, and the screen takes it from there. */
  /* (`lineOf`: the line the sheet asks for the card again with, where the caller has one: a held tap's rest, `fcHoldAfter`) */
  fcChangeInSheet(link, on, progress, r, pin, lineOf) {
    const askLine = () => (typeof lineOf === 'function' && lineOf()) || this.FC_STEPS.hold;
    // (the payment's PIN through the one accessor: none, where a lock or a put-away came after it was typed)
    pin = this.fcPinLive(pin);
    const W = this.fcW();
    const ch = r && r.change;
    if (!W || !link || link.released || typeof link.again !== 'function' || !(ch && !ch.written && !ch.unmade && this.fcAmt(ch) > 0)) return Promise.resolve(r);
    // (the PIN for the change tap asked as the card was let go: its own tap carries it, `fcTailPinStart`)
    if (!pin && this.fcTailPinFor(r && r.hash)) return Promise.resolve(r);
    let tries = 0;
    // TAP TO CONFIRM from the moment the card is asked for, and not only once it is found
    const once = (line) => { this.fcStage('receive'); return ask(line); };
    // and TAP AGAIN once the card has left part way through being written to
    const lost = () => { if (this._fcTapO) this._fcTapO.lost = true; };
    /* With no PIN, as the card allows the one tap after a payment. A card that
     * left part way through has used that tap up, and wants its PIN for the
     * rest: it is given the one typed for this payment, as every tap of the
     * one payment is (`fcResumeNow`), and nobody is asked for it twice. */
    /* (held to the card that paid, by its key, `ch.card`: another card held up is refused, `wrong-card`, before anything is written
     * to it or its PIN asked, so the payment's PIN never reaches another card; with no card named, no PIN goes at all; red team M1) */
    const only = (ch && ch.card) || '';
    const put = (withPin) => W.cardWrite(link, Object.assign(withPin ? { pin, progress } : { change: true, progress }, only ? { only } : {}))
      .then(null, (e) => { if (!withPin && pin && only && e && e.card === 'pin-needed') return put(true); throw e; });
    const ask = (line) => link.again(line).then(() => {
      on('writing');
      /* (what is left after the card's own change waits only for the PIN, `pin-needed`: with the payment's PIN it goes on in this same
       * tap, held to the card that paid; with none, the sheet is done and the screen asks once, `fcChangeTail`. Never asked for again
       * with no PIN: that tap would put nothing on. The card-tail fix, F1) */
      return put(false).then((w) => ((this.fcPinTailOf(w) && pin && only)
        ? put(true).then((w2) => Object.assign({}, w2, { amount: this.fcAmt(w) + this.fcAmt(w2), sats: (Number(w.sats) || 0) + (Number(w2 && w2.sats) || 0) }))
        : w)).then((w) => {
        const tail = this.fcPinTailOf(w);
        if (w && w.left > 0 && this.fcAmt(w) > 0 && !tail && tries < 3) { tries += 1; lost(); return once(askLine()); }
        // written when nothing made for this payment is still owed to a card
        const still = ((W.cardOwed && W.cardOwed()) || []).some((x) => x && r && x.forHash === r.hash);
        /* (what is left for the PIN only is an older payment's, owed to the same card, with nothing of this one's: this one's change is all
         * on; review of 2026-11-26, 1) */
        ch.written = !!(w && (!(w.left > 0) || tail) && !still);
        if (ch.written) link.doneText = 'Done. See the screen.';
        // the card's own change on, the rest for its PIN: the screen says so once the sheet is gone
        if (!ch.written && tail) {
          ch.pinTail = { back: this.fcAmt(w), unit: this.fcUnitOf(w) };
          link.doneText = 'Done. See the screen.';
          // (a withdrawal's: its drop-off held from here, as a payment's is from its signature)
          if (r && r.hash && this._fcTailHash !== String(r.hash)) this.fcTailHold(r.hash);
        }
        /* A holder's withdrawal has the card as the tap knew it (`r.card`); that tap read it after the change went on, and that is the card as it
         * stands. It was not read as the owner, so what only that read says (`mine`, its log, its receipts, the change it owes itself) is kept
         * from the one before. */
        if (ch.written && r && r.card && w && w.card && w.card.key === r.card.key) {
          r.card = Object.assign({}, w.card, { mine: r.card.mine, log: r.card.log, receipts: r.card.receipts, owes: r.card.owes, design: w.card.design || r.card.design });
        }
        return r;
      }, (e) => {
        // taken away while it was written: what went on stays on, and the same sheet asks again
        if (e && e.card === 'gone' && tries < 3) { tries += 1; lost(); return once(askLine()); }
        return r;
      });
    }, () => r);
    return once(askLine());
  }

  /* The mint refused a payment after the card had signed, with the sheet still
   * up (`keepSheet`): what is still good goes back on the card in the same
   * sheet, and the payment's failure is said once it is back. Always rejects
   * with the payment's own error; `putBackDone` says it went back, and
   * `sheetText` ends the sheet calmly. */
  fcPutBackInSheet(link, on, progress, e, pin) {
    const W = this.fcW();
    // (2.3: a card never takes back a piece it signed for, `noPutBack`: nothing to tap for)
    if (!W || !e || e.card !== 'putback' || e.noPutBack || !(e.owed > 0) || !link || link.released || typeof link.again !== 'function') return Promise.reject(e);
    let tries = 0;
    // the same ground as a payment's second tap, saying what this one is for
    if (this._fcTapO) this._fcTapO.putBack = true;
    const once = (line) => { this.fcStage('receive'); return ask(line); };
    // with the payment's own PIN where the card has used up its tap without one (`fcChangeInSheet`), held to the card that paid (`forCard`)
    const only = e.forCard || '';
    const put = (withPin) => W.cardWrite(link, Object.assign(withPin ? { pin, progress } : { change: true, progress }, only ? { only } : {}))
      .then(null, (x) => { if (!withPin && pin && only && x && x.card === 'pin-needed') return put(true); throw x; });
    const ask = (line) => link.again(line).then(() => {
      on('writing');
      // (a rest that waits only for the PIN: with the payment's PIN in this tap, never asked for again with none, `fcChangeInSheet`)
      return put(false).then((w) => ((this.fcPinTailOf(w) && pin && only)
        ? put(true).then((w2) => Object.assign({}, w2, { amount: this.fcAmt(w) + this.fcAmt(w2), back: (Number(w.back) || 0) + (Number(w2 && w2.back) || 0) }))
        : w)).then((w) => {
        if (w && w.left > 0 && this.fcAmt(w) > 0 && !this.fcPinTailOf(w) && tries < 3) { tries += 1; return once(this.FC_STEPS.hold); }
        if (w && w.back > 0 && !(w.left > 0)) {
          e.putBackDone = w.back;
          e.sheetText = 'Payment did not go through.';
        }
        throw e;
      }, (x) => {
        if (x && x.card === 'gone' && tries < 3) { tries += 1; return once('Tap behind the phone.'); }
        throw e;
      });
    }, () => { throw e; });
    return once('Payment did not go through.');
  }

  /* ---- one tap for a payment and its change (the keeper, 2026-11-27: "Let's do it right") -------------------------------------------
   *
   * Where the card makes all of a payment's change itself (no tail, nothing that wants the PIN), the till online and the payment not kept
   * offline, the card is not let go as it signs: the same sheet stays up, the swap goes to the mint at once, and its change goes on in the
   * same tap once the mint answers (08a-flashcard.js `cardHoldFits`, `cardHoldSwap`, `cardHoldWrite`). The phone's log of 2026-11-27: the
   * mint answered 0.6 to 1.3 s after the card was let go, and the change was on the card 6 to 8 s after it, for the closing of one sheet
   * (~2.65 s), the wait for it (~1.9 s), iOS refusing the next once, and the card brought back. The sheet and the screen say which part of
   * the hold it is in, one at a time: "Paying $10.00" while the card pays (its limit's waits among it), then "Adding $0.53 change" (and
   * "i of n" as each piece goes on), with the screen in contact saying ADDING CHANGE over the change's amount.
   *
   * FC_HOLD_THROUGH_MS is the cap on the wait for the mint with the card held: 3,000 ms. The answers measured came in 0.6 to 1.3 s; the cap
   * is more than twice the slowest, so a mint as it was measured is never cut off, and a mint slower than that costs the holder at most
   * three seconds more than today's flow, which then takes over unchanged (the card let go with CHECKING, the change tap when the mint has
   * answered). The wallet holds no card past 8 s whatever is asked, and begins no hold that would not fit in iOS's minute. */
  FC_HOLD_THROUGH_MS = 3000;

  /* The cap to ask the wallet to hold this payment's card by, or 0 for today's two taps: online, a payment to this phone (not a card paying
   * out of it, `send`; not one held for this phone's own invoice at a melt, `btcHold`, or at another mint, `xmHold`, `xm`; not taken at
   * another of a till's mints, `away`, whose way home follows the change tap; nor the pickup order's write-first tap, `pickupFirst`). The
   * wallet says the rest: change the card made all of, and room in the sheet's minute. */
  fcHoldThrough(o) {
    const x = o || {};
    /* (`dropKey`: a tap that puts on money waiting for the card first (26y-dropoff-pickup.js `fcDpTake`, `cardDropPay`) is never held for change: its write is its own, under the
     * PIN, with the mint's fresh word asked first with no card held; red team of b9fab9c3, 5) */
    if (x.offline || x.send || x.btcHold || x.xmHold || x.xm || x.away || x.pickupFirst || x.dropKey) return 0;
    if (this._pinLocked || this._putAway) return 0;
    return Math.max(0, Math.round(Number(this.FC_HOLD_THROUGH_MS) || 0));
  }

  /* A step of the tap (`fcTap`'s `on`): the card held for its change (`mint` with `hold`): the change's figure kept for the sheet and the
   * screen, and the payment's PAYMENT RECEIVED and the drop-off of its change held from here, as from the card's let-go (`fcHoldConfirm`),
   * so neither goes out while the same payment still holds its card. Let go at the cap (`checking`): today's flow from there. */
  fcHoldStep(step, info) {
    const o = this._fcTapO;
    if (!o || !info) return;
    if (step === 'mint' && info.hold) {
      /* (what goes on in this tap: all of the change with the payment's PIN; without it the card's own change, the tail being dropped off
       * for the card's next tap with its PIN, `fcChangeTail`) */
      const onNow = o.pinIn ? Number(info.back) || 0 : Math.max(0, (Number(info.back) || 0) - (Number(info.tail) || 0));
      o.held = { amount: this.fcPrice(onNow, info.unit === 'usd' ? 'usd' : 'sat'), hash: String(info.hash || ''), at: Date.now() };
      console.log('[foxy] card: held for its change in this tap; ' + o.held.amount + ' of change');
      if (o.paying) this.fcHoldConfirm(info.hash);
    }
    if (step === 'checking' && o.held) {
      o.heldLetGo = true;
      console.log('[foxy] card: let go after ' + (Date.now() - o.held.at) + ' ms held; its change goes on at the change tap');
    }
  }

  // a report of the wallet's work: a payment's plan says change is coming, and the sheet says "Paying" until it is being added
  fcHoldProgress(p) {
    const o = this._fcTapO;
    // (only where the wallet plans to hold the card: a payment it will not hold keeps the sheet's lines it always had)
    if (o && o.holdThrough && p && p.step === 'payplan') o.payChange = !!(p.change && p.hold);
  }

  /* The sheet's line for a step, in the part of the hold the tap is in, said here: "Paying $10.00" while the card signs, "Keep holding.
   * Adding $0.53 change." once it has signed and is held. Answers whether it said it; any other tap, and any other step, has the line it
   * always had (`FC_STEPS`). */
  fcHoldSay(link, step, info) {
    const o = this._fcTapO;
    if (!o || !link) return false;
    if (step === 'mint' && info && info.hold && o.held) { link.say('Keep holding. Adding ' + o.held.amount + ' change.'); return true; }
    if (step === 'signing' && o.holdThrough && o.payChange && !o.held && o.amount) { link.say('Paying ' + o.amount); return true; }
    return false;
  }

  /* The sheet's line for a report of the card's work (`fcProgressText`'s `text`), in the part of the hold the tap is in, said here: while
   * the card pays, "Paying $10.00", or "Paying $10.00. Over per tap limit" (×2, ...) while its limit makes it wait; once it is held,
   * "Adding $0.53 change: 2 of 3" for each piece. Only one part is said at a time. Answers whether it said it. */
  fcHoldSayWork(link, p, text) {
    const o = this._fcTapO;
    if (!o || !o.holdThrough || !p || !link || !text) return false;
    if (o.held && !o.heldLetGo) {
      const i = Math.round(Number(p.i)), n = Math.round(Number(p.n));
      if (p.step === 'writing' && i > 0 && n > 0) { link.say('Adding ' + o.held.amount + ' change: ' + i + ' of ' + n); return true; }
      return false;
    }
    if (o.held || !o.payChange || !o.amount) return false;
    const m = /^Over per tap limit(?: x(\d+))?$/.exec(String(text));
    const level = (m && m[1]) ? Math.round(Number(m[1])) : 0;
    // (the level as the card's own line says it, "x2", written ×2: a sentence a translator is handed whole)
    if (level > 1) link.say('Paying ' + o.amount + '. Over per tap limit \u00d7' + level);
    else if (m) link.say('Paying ' + o.amount + '. Over per tap limit');
    else link.say('Paying ' + o.amount);
    return true;
  }

  /* The screen in contact while the card is held for its change: ADDING CHANGE, over the change's figure (26h-tap-screen.js `fcTapSpec`). */
  fcHoldSpec(spec, k) {
    const o = this._fcTapO;
    if (!o || !o.held || o.heldLetGo || !spec || !k || k.scheme !== '1c') return spec;
    if (!this.fcTapState().signed) return spec;
    spec.title = 'ADDING CHANGE';
    spec.amount = o.held.amount;
    spec.amountSub = '';
    return spec;
  }

  /* The card left while it was held (the phone's link says so): not CARD LOST. The payment is made, and what of the change went on is on;
   * the rest is asked for in the same sheet (TAP FOR CHANGE), as the change tap asks for it (`fcHoldAfter`). Answers whether it was so. */
  fcHoldLost(t) {
    const o = this._fcTapO;
    if (!o || !o.held || o.heldLetGo || !t || !t.signed) return false;
    t.connected = false;
    t.lost = false;
    return true;
  }

  /* The pay tap's end, where the card was held (`ch.held`): its change on, the tap is over; cut short (the card lifted part way, or before any
   * of it), what is left is asked for in the same sheet as the change tap asks for it (`fcChangeInSheet`), with no PIN: there is no tail.
   * Not with the app locked or put away: the sheet ends, and today's change tap takes the rest once Foxy is open again. The card let go once
   * its own change was on, with the tail dropped off (`tailLater`): over. Any other tap goes on as it always did. */
  fcHoldAfter(link, on, progress, r, pin) {
    const ch = r && r.change;
    if (!(ch && ch.held)) return this.fcChangeInSheet(link, on, progress, r, pin);
    console.log('[foxy] card: change ' + (ch.written ? 'on' : 'cut short') + ' in the held tap, ' + (Number(ch.holdMs) || 0) + ' ms from the mint’s answer to the write’s last');
    if (ch.written || ch.tailLater) { link.doneText = 'Done. See the screen.'; return Promise.resolve(r); }
    if (this._pinLocked || this._putAway) return Promise.resolve(r);
    /* (the payment's PIN read through the one accessor: one a lock or a put-away came after is dropped, and the rest goes on as with no
     * PIN; the review of b30/card-pin-till-fix, M1c's held tap, which asked `_pinLocked` alone) */
    pin = this.fcPinLive(pin);
    const t = this.fcTapState();
    t.lost = false;
    // (what is left of it, said as what is left)
    /* (the rest asked for as a change tap asks for it, "Hold to add $0.53 change", and drawn as what is still owed to that card: `fcReceiveLook`,
     * from the rows owed as each try ends) */
    const u = this.fcUnitOf(ch) === 'usd' ? 'usd' : undefined;
    let first = true;
    const rest = () => {
      // (the first time, what the held write left, `ch`; later, with no PIN, the card's own change alone: a tail is dropped off, never asked for)
      const W = this.fcW();
      /* (with no PIN, never the tail: only what goes on with none, the card's own change left, `ch.ownLeft`; re-review of b9fab9c3, N4) */
      const ownRows = () => ((W && W.cardOwed && W.cardOwed()) || []).filter((x) => x && x.own && x.card === ch.card && this.fcUnitOf(x) === (u || 'sat'))
        .reduce((n, x) => n + (Number(this.fcAmt(x)) || 0), 0);
      const own = first ? (pin ? this.fcAmt(ch) : (ch.ownLeft !== undefined ? Math.round(Number(ch.ownLeft) || 0) : ownRows())) : pin ? 0 : ownRows();
      first = false;
      const lk = this.fcReceiveLook(0, own, u, ch.card || undefined);
      if (this._fcTapO && this._fcTapO.held && lk.amount) { this._fcTapO.held.amount = lk.amount; this._fcTapO.amount = lk.amount; }
      return lk.sheet;
    };
    // (the payment's own PIN, where it was paid with one, for a tail that goes on with it, held to that card, `fcChangeInSheet`)
    return this.fcChangeInSheet(link, on, progress, r, pin || '', rest);
  }

  /* A card payment's PAYMENT RECEIVED (announcePayment, 12-receive.js) waits
   * while its change is made and taken: it came up the moment the payment
   * landed, with the payer still to tap for their change, and read as if it
   * were over. It goes up when the change is back on the card, when the
   * change is left for later, when nothing is owed for the payment any more
   * however that came about, or after two and a half minutes whatever
   * happens, so it is never lost.
   *
   * `hash` is the payment's entry: only its confirmation is held. A hold that
   * held whatever came kept one payment's confirmation through the next
   * payment, and raised it, with its amount, when that one's change went back. */
  fcHoldConfirm(hash) {
    // (the card that has just paid, for the till's BALANCE and GET CHANGE on its PAYMENT RECEIVED: 26zz-till-card.js)
    try { const W0 = this.fcW ? this.fcW() : null; const last = W0 && W0.cardLastRead ? W0.cardLastRead() : null; this._fcPaidCard = { hash: String(hash || ''), key: (last && last.key) || '' }; } catch (e0) { this._fcPaidCard = null; }
    this._holdConfirmUntil = Date.now() + this.FC_HOLD_MS;
    this._holdConfirmFor = String(hash || '');
    clearTimeout(this._holdConfirmT);
    this._holdConfirmT = setTimeout(() => this.fcReleaseConfirm('the change tap took too long'), this.FC_HOLD_MS);
    /* And what this phone makes of the payment's change is not dropped off for the card while this flow still asks for it (the
     * card-tail fix, F2): held by the payment's entry for no longer than this hold, and let go with it (`fcTailLetGo`). */
    this.fcTailHold(hash);
  }

  /* The drop-off of `hash`'s change held for FC_HOLD_MS from now (the wallet's `cardHandOffHold`): from the card's signature for a payment
   * (`fcHoldConfirm`); for a holder's withdrawal, whose flow has no such hold, from the change tap that left a tail for the PIN
   * (`fcChangeInSheet`), before that tap ends and the drop-off would go out. */
  fcTailHold(hash) {
    const W = this.fcW ? this.fcW() : null;
    if (!hash || !W || !W.cardHandOffHold) return;
    this._fcTailHash = String(hash);
    this._fcTailHoldUntil = Date.now() + this.FC_HOLD_MS;
    W.cardHandOffHold(this._fcTailHash, this.FC_HOLD_MS);
  }

  /* The drop-off of a payment's change let go (`fcHoldConfirm`): posted at once, for the card's next tap on any Foxy phone. */
  fcTailLetGo(why, hash) {
    // (`hash`: that payment's only, where another payment's may be held by now; this flow's own otherwise)
    const h = hash === undefined ? this._fcTailHash : String(hash || '');
    if (h === this._fcTailHash) this._fcTailHash = '';
    const W = this.fcW ? this.fcW() : null;
    if (h && W && W.cardHandOffHold && W.cardHandOffHold(h, 0)) console.log('[foxy] card: the change still owed to the card is dropped off (' + (why || 'the flow is over') + ')');
  }

  /* `hash`: one payment's flow (REST OF THE CHANGE NEEDS THE PIN and its tap, `forHash`): only that payment's drop-off and confirmation
   * are let go, never another payment's begun meanwhile (review of 2026-11-26, 5). With none, this flow's, as ever. */
  fcReleaseConfirm(why, hash) {
    /* The flow is over, and the drop-off of its change goes out; but not while REST OF THE CHANGE NEEDS THE PIN is up, which raises the
     * payment's confirmation and still asks for the card (`fcChangeTail`). */
    const h = hash ? String(hash) : '';
    const asked = this._fcTailAsk;
    if (!(asked && Date.now() < asked.until && asked.hash === (h || this._fcTailHash))) this.fcTailLetGo(why, h || undefined);
    if (this.releaseHeldConfirm) { this.releaseHeldConfirm(why, h); return; }
    if (h && this._holdConfirmFor && String(this._holdConfirmFor) !== h) return;
    clearTimeout(this._holdConfirmT);
    this._holdConfirmUntil = 0;
    this._holdConfirmFor = '';
  }

  /* The hold let go with nothing raised: for a payment that was not made, and
   * for one left over when the next payment begins. */
  fcDropConfirm() {
    this.fcTailLetGo('the payment was not made');
    if (this._heldConfirm) console.log('[foxy] confirmation: a held one is dropped, not raised; it is in HISTORY');
    this._heldConfirm = null;
    clearTimeout(this._holdConfirmT);
    this._holdConfirmUntil = 0;
    this._holdConfirmFor = '';
  }

  /* Whether anything made for a card after a payment is still to go back on
   * one; and the confirmation let go when nothing is. Asked after every tap
   * that could have written it, whatever that tap came to: the change of a
   * payment went back on a tap that ended as cancelled, nothing said so, and
   * its PAYMENT RECEIVED never came. */
  fcConfirmIfSettled(why, hash) {
    if (this.fcOwedAfterPaying()) return false;
    this.fcReleaseConfirm(why || 'nothing is waiting for the card', hash);
    return true;
  }

  /* ---- no confirmation over a card that is being read or written ------------------------------------------------------
   *
   * A payment's PAYMENT RECEIVED is raised over whatever screen is up (`announcePayment`, 12-receive.js), and one that came while a card
   * was being tapped (the late end of an earlier payment's swap, say) rose over the card's own screen, with the phone's sheet up
   * under it. It waits instead, in the queue of confirmations (`_paidQueue`, which `nextPaidScreen` empties one at a time, in order),
   * until the card flow is over.
   *
   * A card flow is going on while: a tap is in progress (the phone's sheet is up, or the screen behind it, or the pause between two taps
   * of one flow, which keeps that screen), the pieces for a tap are being made (GETTING IT READY, TAKING IT BACK), a card's PIN is being
   * asked for a tap, or a card is up that asks for the card to be tapped again (TAP CARD: the rest of a withdrawal, a payment held, change
   * still to take). Nothing is kept for ever: a confirmation that has waited FC_HOLD_MS is raised whatever is on the screen. */
  cardFlowBusy() {
    return (this._fcTaps || 0) > 0 || this.stageUp('card') || this.stageUp('cardReady') || this.stageUp('cardBack') || this.fcPadUp() || this.fcAskingForCard()
      // (the set-up's SET AMOUNT, 26j-card-wheel.js, and its MAX PER SECOND)
      || !!(this.fcSuAsking && this.fcSuAsking()) || !!(this._fcSu && this.state.screen === 'fcSpeed');
  }

  // a card's PIN pad, asked for a tap, is still up
  fcPadUp() {
    const pad = this._fcPadEl;
    return !!(pad && pad.parentNode && pad === this._pinEl);
  }

  // a card of the card screens is up, and its button is the card to be tapped again
  fcAskingForCard() {
    /* (TAP AGAIN for money waiting to go onto a card, 1e, is a screen of the family, `fcStillWaiting`, and asks for the card as the
     * card it replaced did. TAP AGAIN for a payment, 1f, rests: nothing is held for it, and other payments' confirmations are not
     * kept behind it.) */
    if (this.stageUp && this.stageUp('cardAgain')) {
      const up = document.getElementById('foxy-stage');
      return !!(up && up.getAttribute('data-scheme') === '1e');
    }
    const up = this._blockedEl;
    // (NOT ON THE CARD YET, `fcNotYet`, asks for the card with TRY AGAIN)
    return !!(up && up.parentNode && /^fc-/.test(String(this._blockedKind || '')) && (/TAP CARD/.test(up.textContent || '') || this._blockedKind === 'fc-not-yet'));
  }

  /* Whether this payment's confirmation waits for the card flow: there is one, and the payment is not the one it is making. The flow's
   * own payment is held by the flow, from the moment the card has signed until its change is back (`fcHoldConfirm`), and that is not
   * touched here. */
  cardFlowHolds(ev) {
    if (!this.cardFlowBusy()) return false;
    const hash = String((ev && (ev.hash || ev.tokenHash)) || '');
    return !(hash && hash === String(this._holdConfirmFor || '') && Date.now() < (this._holdConfirmUntil || 0));
  }

  /* A confirmation that came while a card was being tapped: kept in the queue, behind the ones before it, to be raised when the card
   * flow is over. One already queued under its name (the history pass found it) waits where it is. */
  keepForCardFlow(ev) {
    const hash = String((ev && (ev.hash || ev.tokenHash)) || '');
    const queue = this._paidQueue = this._paidQueue || [];
    if (!(hash && queue.some((q) => q && q.hash === hash))) {
      queue.push({ dir: ev.dir || 'in', sats: ev.sats, hash: ev.hash, party: ev.to || '', ev: Object.assign({}, ev), held: Date.now() });
    }
    console.log('[foxy] confirmation held back: a card is being read or written; it is raised when that is over');
    this.queueLater();
  }

  /* A card screen has come down. If that was the end of the card flow, the confirmations kept for it are raised; a moment later, so that a flow that
   * goes straight on to its next screen (a pause, a card, the next tap) is not mistaken for one that has ended. */
  cardFlowMayHaveEnded() {
    clearTimeout(this._fcEndT);
    this._fcEndT = setTimeout(() => {
      this._fcEndT = null;
      if (this.cardFlowBusy()) return;
      if (this._paidQueue && this._paidQueue.length) this.nextPaidScreen();
    }, this.FC_END_SETTLE_MS);
  }

  /* `w`: the error or result the write ended with, which says what of the change went on (`fcChangeLeft`). */
  fcWriteAgain(o, w) {
    clearTimeout(this._fcResumeT);
    // (the lock or a put-away in the pause: no sheet, and the rest stays owed to the card, as `fcWriteRun` leaves it: `fcPinsForget`)
    this._fcResumeLost = this.fcLostRelease();
    /* (and another card flow begun in the pause, `_fcFlowGen`, as the payment's next sheet and the change tap are held: this sheet is not
     * opened into a newer tap, which made two sessions overlap; outside audit M23, one road to B4-H06. The rest stays owed to the card.) */
    const gen = this._fcFlowGen;
    /* (what is still owed of the change: the rest's tap shows it, not the whole change; red team of b5/change-tap-amount, 1) */
    const rest = (o && (o.receive || o.tail)) ? this.fcChangeLeft(o, w) : 0;
    const rl = rest > 0 ? this.fcReceiveLook(0, rest, o.unit, o.only) : null;
    this._fcResumeT = setTimeout(() => {
      this._fcResumeT = null; this._fcResumeLost = null;
      if (gen !== this._fcFlowGen || this._pinLocked) { console.log('[foxy] card: the rest is not asked for again: the lock or another card flow came first'); return; }
      // (a change tap's rest: its sheet names what is still owed, `rest` above)
      this.fcWriteAsk(Object.assign({}, o, { sheet: (rest > 0 && rl) ? rl.sheet : (o.receive || o.change) ? this.FC_STEPS.hold : 'Hold for the rest.', lost: true },
                                    rest > 0 ? { sats: rest } : {}));
    }, 2500);
    // a payment's second tap, which the card left part way through: TAP AGAIN stays up through the pause
    if (o && o.receive) {
      // (some of it went on: that is why the card is asked for again)
      this._fcTapO = Object.assign(rl || this.fcReceiveLook(Math.round(Number(o.paid) || 0), Math.round(Number(o.sats) || 0), o.unit, o.only), { lost: true, wrote: true });
      this.fcStage('receive');
    }
  }

  /* A write tap that closed with no card read (the sheet went without a tap,
   * or was cancelled): what is still waiting is said again, with the tap to
   * try once more, instead of nothing. A person who has just been told to tap
   * for their change must not be left wondering whether anything happened. */
  /* `pin`: the PIN typed for this tap, which NOT ON THE CARD YET keeps while it is up (`fcNotYet`) and nothing else does. */
  fcStillWaiting(opt, pin) {
    /* money made for this card before its sheet (`notYet`: a send's load and a holder's first deposit, ADD FUNDS, a card's SWAP, a load at
     * the card's other mint): NOT ON THE CARD YET, TRY AGAIN or LATER; and a change tap (`receive`: a payment's change, a withdrawal's),
     * CHANGE NOT ON THE CARD YET with the same two (the keeper's rule of 2026-11-21) */
    if (opt && (opt.notYet || opt.receive)) { this.fcNotYet(opt.receive ? Object.assign({}, opt, { notYet: true, changeNotYet: true }) : opt, pin); return; }
    const sum = this.fcOwedSum(opt.unit);
    const owed = sum.amount;
    // it all went on after all, in a tap that ended as if it had not: the payment is whole
    if (!(owed > 0)) { this.fcReleaseConfirm('nothing is waiting for the card', opt.forHash); return; }
    const after = this.fcOwedAfterPaying();
    /* TAP AGAIN (1e): what waits, and that it is the card's alone. LATER leaves it owed, as it is until a tap puts it on. */
    this.haptic && this.haptic('warning');
    console.log('[foxy] card: not read; ' + this.fcSats(owed, sum.unit) + ' still waits for it');
    this.fcFamilyScreen('cardAgain', {
      screen: '1e', title: 'TAP AGAIN', amount: this.fcPrice(owed, sum.unit),
      words: after ? this.FC_TAP_WORDS.back + ' ' + this.fcNoPinWords() : this.FC_TAP_WORDS.load,
      chip: { icon: 'lock', text: this.FC_TAP_CHIPS.lock },
      solid: { label: 'TAP CARD', go: () => this.fcWriteAsk(opt) },
      plain: { label: 'LATER', go: () => this.fcReleaseConfirm('the change is left for later', opt.forHash) },
    });
  }

  /* The keeper's rule for every flow that makes money for a card before its sheet (a send's load and a holder's first deposit,
   * `fcSendLoad`; ADD FUNDS, `fcAddRun`; a card's SWAP, `fcSwapWrite`; a load at the card's other mint, `fcXlWrite`) and for a change tap
   * (`changeNotYet`: a payment's change, a withdrawal's): once the money is made the sheet comes up by itself, with nothing to press
   * first. That sheet cancelled, timed out or Foxy put away: NOT ON THE CARD YET (CHANGE NOT ON THE CARD YET), with two choices. TRY
   * AGAIN is the sheet again, held to this card (`only`); cancelled again, this screen again. LATER leaves the money on this phone, owed
   * to this card alone, for its next tap here (`cardOwed`, and the history's row of it keeps TAP CARD, `loadWaits`). `opt`: { only,
   * unit, noPin, changeNotYet }; `other`: TRY AGAIN found another card, which was refused before anything was written to it, and the
   * screen says so with the same two choices.
   *
   * The PIN typed for this flow (`pin`, or for a change tap the payment's own, `paidPin`) is kept while this screen is up and nowhere
   * else, so TRY AGAIN is the sheet at once with no PIN pad (the keeper's rule of 2026-11-21): in one holder, `_fcNotYetHeld`, whose PIN
   * is dropped on LATER, on any close of the screen, when another tap begins (`fcWriteRun`) and when the flow ends; TRY AGAIN takes it
   * into its own tap and keeps no copy. The tap is held to this card before the PIN goes to it (`cardWrite`'s `only`), so it never
   * reaches another card. With none typed (a card with no PIN, its owner's own load) TRY AGAIN is the sheet as `fcWriteAsk` asks it.
   * `pinGen`: the lock's number as that PIN was typed (`fcPinStale`; else `opt.pinGen`, else the last tap's, `fcTap`). A PIN typed before
   * a lock is never kept nor sent after the unlock: iOS ends the sheet as the app leaves, and the page hears that end after the lock has
   * let go of what was held (`fcPinsForget`), so the PIN is checked here and again at TRY AGAIN, which then asks for it on the pad
   * (review of b30/card-pin-till, M1). */
  fcNotYet(opt, pin, pinGen) {
    this.fcNotYetDrop();
    const W = this.fcW();
    const owedAll = (W && W.cardOwed()) || [];
    const change = !!(opt && opt.changeNotYet);
    let key = (opt && opt.only) || '';
    // (a change tap names no card: the one card the change after a payment is owed to)
    if (!key && change) {
      const cards = owedAll.filter((r) => r && (r.kind === 'change' || r.kind === 'refund' || r.kind === 'putback')).map((r) => r.card)
        .filter((k, i, all) => !!k && all.indexOf(k) === i);
      if (cards.length === 1) key = cards[0];
    }
    // it all went on after all, in a tap that ended as if it had not: nothing to say
    if (!owedAll.some((r) => r && (!key || r.card === key))) { this.fcReleaseConfirm('nothing is waiting for the card', opt && opt.forHash); return; }
    this.haptic && this.haptic('warning');
    console.log('[foxy] card: not read; the ' + (change ? 'change' : 'money') + ' made for it waits on this phone');
    // the PIN of this flow: this tap's, or a change tap's payment's (`paidPin`, put to the card with no PIN first)
    // (only with the payment's own card named, `opt.only`: a card guessed here from what is owed is never sent the payment's PIN)
    const viaPaid = !pin && change && !!(opt && opt.paidPin) && !!(opt && opt.change) && !!(opt && opt.only) && key === opt.only;
    /* (kept only while this screen is up: one that waits behind another card, `blockedCard`'s queue, keeps none, and its TRY AGAIN asks
     * for the PIN; red team M1) */
    const shownNow = !this._blockedEl || this._blockedKind === 'fc-not-yet';
    const gen = (pinGen !== undefined && pinGen !== null) ? pinGen
      : (opt && opt.pinGen !== undefined && opt.pinGen !== null) ? opt.pinGen
      : (this._fcTapPinGen !== undefined && this._fcTapPinGen !== null) ? this._fcTapPinGen : this.fcPinGen();
    const stale = this.fcPinStale(gen);
    if (stale && (pin || viaPaid)) console.log('[foxy] card: the app locked after the PIN was typed; it is not kept, and TRY AGAIN asks for it');
    // (the held PIN itself, never its digits: `fcPinLive` gives '' for one a lock or a put-away came after)
    const held = { pin: (shownNow && !stale) ? this.fcPinLive(pin || (viaPaid ? opt.paidPin : '') || '') : '', gen };
    this._fcNotYetHeld = held;
    const o = Object.assign({}, opt, { notYet: true, other: undefined, paidPin: undefined }, key ? { only: key } : {});
    const other = !!(opt && opt.other);
    const what = change ? 'change' : 'money';
    /* (build 3: a send's money for a card (`opt.dropOff`, `fcSendLoad`: a send's load and a holder's first deposit), left, is dropped off for
     * the card, and any Foxy phone puts it on at the card's next tap with its PIN, 08j-card-delivery.js `cdHandOffAll`: there LATER is PUT ON
     * CARD LATER, in the keeper's words, and posts it at once. ADD FUNDS, a SWAP, a load at the other mint and a change tap keep LATER, as
     * does a phone with drop-offs off) */
    const dropOff = !change && !!(opt && opt.dropOff) && !!(W && W.cardHandOff && W.cardHandOff()) && owedAll.some((r) => r && !r.own && (!key || r.card === key));
    this.blockedCard('fc-not-yet', {
      tone: 'warn', title: other ? 'A DIFFERENT CARD' : change ? 'CHANGE NOT ON THE CARD YET' : 'NOT ON THE CARD YET',
      reason: other ? 'That is not the card the ' + what + ' is ' + (change ? 'for' : 'made for') + '. Nothing was put on it. Tap the right card to put it on.'
        : change ? 'The change is ready for this card. Tap the card to put it on.'
        : dropOff ? 'This money is waiting for the card. It goes on at the card\u2019s next tap on any Foxy phone, with its PIN.'
        : 'The money is made for this card. Tap the card to put it on.',
      retry: 'TRY AGAIN', go: () => {
        const typed = held.pin;
        held.pin = '';
        // (none kept, or a lock since it was typed: not sent, and the tap is asked as `fcWriteAsk` asks it, its pad held to this card)
        if (!this.fcPinLive(typed) || this.fcPinStale(held.gen)) { this.fcWriteAsk(Object.assign({}, o, { pinGen: undefined })); return; }
        if (viaPaid) { this.fcWriteRun('', Object.assign({}, o, { change: true, paidPin: typed, pinGen: held.gen })); return; }
        this.fcWriteRun(typed, Object.assign({}, o, { pinGen: held.gen }));
      },
      // (any close, TRY AGAIN's among them, which has taken it by then: the button's own work runs straight after the close)
      onClose: () => setTimeout(() => this.fcNotYetDrop(held), 0),
      shut: dropOff
        ? { label: 'PUT ON CARD LATER', pill: true, tap: () => {
          this.fcNotYetDrop(held);
          if (W.cardHandOffPost) W.cardHandOffPost().then(null, () => {});
          this.fcReleaseConfirm('the money is dropped off for the card’s next tap', opt && opt.forHash);
        } }
        : { label: 'LATER', tap: () => { this.fcNotYetDrop(held); this.fcReleaseConfirm(change ? 'the change is left for later' : 'the money is left for the card’s next tap here', opt && opt.forHash); } },
    });
  }

  /* Card PINs kept for a screen's next step, let go as the app locks (10-pin.js `pinLock`, red team CRD-H5): NOT ON THE CARD YET's
   * (`fcNotYet`), and a load at the card's other mint's (`fcXl`, a send's PIN typed before its confirmation). TRY AGAIN and PAY on those
   * screens then ask for the PIN again. Not one a tap in flight holds, which ends with its tap. */
  fcPinsForget() {
    /* Every PIN the page holds goes out of date at once: the one PIN number, which the lock and a put-away both raise (they both call
     * this; the review of b30/card-pin-till-fix, L-a: a put-away with no screen lock forgot the PINs but left the lock's number as it
     * was, so NOT ON THE CARD YET heard after it still kept its PIN). Every holder (`fcPinHold`) then reads '' (`fcPinRead`). */
    const W = window.FoxyWallet;
    if (W && W.cardPinsForget) W.cardPinsForget();
    this.fcNotYetDrop();
    /* And the PIN asked for a change tap as the card was let go (`fcTailPinStart`), typed or not: let go, and its pad with it, so it is not
     * asked again after the unlock. Where the payment had already answered and was waiting on the pad, its change stays owed to the card
     * and is said as a change tap the lock came before (`_fcReceiveLost`); where it had not, its change tap is asked with no PIN, after the
     * unlock, by whatever comes next (review of b5/pin-first-long-change, 2, CRD-H5) */
    if (this._fcTailPin) {
      const tp = this._fcTailPin;
      const waiting = tp.state === 'asking' && !!tp.then;
      this.fcTailPinDrop(tp);
      if (waiting && !this._fcReceiveLost) {
        this._fcReceiveLost = this.fcLostRelease(tp.hash);
      }
    }
    const xl = this.state && this.state.fcXl;
    if (xl && xl.pin && !xl.busy) this.setState({ fcXl: Object.assign({}, xl, { pin: '' }) });
    /* And the sheet asked again after a 2.5 s pause (`fcResumeNow`, `fcWriteAgain`, `fcReceiveNow`, a withdrawal's rest), whose timer
     * held the PIN: let go, and what each says when its sheet reads no card is said once the app is unlocked, with no PIN in it
     * (neon audit FOXY-HIGH-14). */
    const lost = [this._fcResumeLost, this._fcReceiveLost].filter((f) => typeof f === 'function');
    clearTimeout(this._fcResumeT);
    clearTimeout(this._fcReceiveT);
    this._fcResumeT = null;
    this._fcReceiveT = null;
    this._fcResumeLost = null;
    this._fcReceiveLost = null;
    if (!lost.length) return;
    console.log('[foxy] card: a sheet waiting to come back by itself is let go as the app locks');
    // (after the lock is up, which `pinLock` raises after asking this, and then behind it)
    setTimeout(() => {
      const after = this.pinUnlocked ? this.pinUnlocked() : Promise.resolve();
      Promise.resolve(after).then(() => lost.forEach((f) => { try { f(); } catch (e) { console.warn('[foxy] card: after the lock:', (e && e.message) || e); } }), () => {});
    }, 0);
  }

  /* The PIN NOT ON THE CARD YET keeps, let go (`fcNotYet`): that holder's, or whichever is held. */
  fcNotYetDrop(only) {
    const held = this._fcNotYetHeld;
    if (only) only.pin = '';
    if (!held || (only && held !== only)) return;
    held.pin = '';
    this._fcNotYetHeld = null;
  }

  /* TAP AGAIN (1f): a payment whose card was not read, and nothing signed. TAP CARD asks for it again as the flow's own TRY AGAIN
   * did; CANCEL leaves the payment unpaid. */
  fcMissedPay(e, opt) {
    console.log('[foxy] card: not read; nothing was paid');
    this.haptic && this.haptic('error');
    this.fcFamilyScreen('cardAgain', {
      screen: '1f', title: 'TAP AGAIN', amount: String((e && e.tapAmount) || ''), words: this.FC_TAP_WORDS.pay,
      chip: { icon: 'shield', text: this.FC_TAP_CHIPS.shield },
      solid: typeof opt.again === 'function' ? { label: 'TAP CARD', go: () => opt.again() } : null,
      plain: { label: 'CANCEL', go: () => {} },
    });
  }

  fcWrote(r, o) {
    // a card that was at another mint and has been moved by this write is told so, below
    const was = String((this.state.fc && this.state.fc.mint) || '').replace(/\/+$/, '');
    // what the balance on its screen says before this write, which it counts from (where a count is still going, the figure it has got to)
    const before = (this.state.fc && r.card && this.state.fc.key === r.card.key) ? this.fcBalanceShown(this.state.fc, this.state) : null;
    this.fcShow(r.card);
    const now = String((r.card && r.card.record && r.card.record.mint) || '').replace(/\/+$/, '');
    const moved = !!(was && now && was !== now);
    // what went on, in the card's own unit (a dollar card's cents are `amount`; its `sats` are 0)
    /* The unit of what went on: a card of both loaded with sats says `sats` while its record is in dollars, so a figure of nought in the
     * card's unit is read again in the other (the success screen once said "$0.00" for 3,094 sats). */
    const u0 = this.fcUnitOf(r);
    const went0 = this.fcAmt(r);
    const u = (went0 > 0 || !(Number(r && r.sats) > 0)) ? u0 : 'sat';
    const went = went0 > 0 ? went0 : Math.max(0, Math.round(Number(r && r.sats) || 0));
    this.refreshBalance();
    this.loadHistory();
    /* Cut short with some of it written: the sheet comes up again by itself
     * for the rest (a tap of it that reads no card says what is still waiting,
     * `fcStillWaiting`). Not where nothing went on: that would ask forever. */
    /* (2.3) The card's keys changed since that money was made for it: another tap would not put it on, and the words say where it is
     * (08a-flashcard.js `cardWriteOwed`, `keys-changed`). */
    if (r.left > 0 && r.why === 'keys-changed' && r.words) {
      this.blockedCard('fc-more', {
        tone: 'warn', title: 'THE CARD\u2019S KEYS HAVE CHANGED',
        reason: (went > 0 ? this.fcSats(went, u) + ' went on. ' : '') + r.words,
        shut: { label: 'DONE', tap: () => this.fcReleaseConfirm('the card\u2019s keys have changed', o && o.forHash) },
      });
      return;
    }
    /* Some went on, and what is left waits only for the card's PIN (08a-flashcard.js `cardWriteOwed`, `pin-needed`): the card did not
     * leave part way, and another tap with no PIN would put nothing on. Never TAP AGAIN for it (the card-tail fix, F1): a change tap asks
     * once, over the payment's confirmation (`fcChangeTail`); any other write asks for the PIN at once, as a tap refused for it does. */
    if (r.left > 0 && r.why === 'pin-needed' && went > 0) { this.fcPinTail(r, o, went, u); return; }
    if (r.left > 0 && r.why !== 'full' && went > 0) { this.fcWriteAgain(o, r); return; }
    if (r.left > 0) {
      this.blockedCard('fc-more', {
        tone: 'warn', title: r.why === 'full' ? 'THE CARD IS FULL' : 'TAP THE CARD AGAIN',
        reason: (went > 0 ? this.fcSats(went, u) + ' went on. ' : '')
          + (r.why === 'full' ? 'There is no room for the rest. Take some money off it first.' : 'The rest is still waiting for it.'),
        retry: 'TAP CARD', go: () => this.fcWriteAsk(o),
        shut: { label: 'LATER', tap: () => this.fcReleaseConfirm('the rest is left for later', o && o.forHash) },
      });
      return;
    }
    /* Nothing made after a payment is waiting for a card any more: that
     * payment's confirmation is not held for it, whatever this tap put on.
     * (A payment's change says so itself, below.) */
    if (!(r.change > 0 && r.change + (r.refund || 0) === went)) this.fcConfirmIfSettled('nothing is waiting for the card', o && o.forHash);
    /* (2.3) Some of the card's own change couldn't go on here (08a-flashcard.js `cardLoadChange`): the card wasn't taught the keyset it's
     * in, and this tap had no PIN to teach it (`keys`), or it wants the holder's say, being bound to another key or made in another keyset
     * than the one the mint signed it in (`key`). It goes on at the holder's phone: on a card with an owner, at the next add of money there
     * (which opens the card and puts its change on, `cardAdd`), or with FINISH THIS CHANGE; on a card with no owner, when the card is
     * opened with VIEW AS GUEST and its PIN, on any phone. */
    if (r.why === 'keys' || r.why === 'key') {
      const ownerless = !!(r.card && r.card.info && r.card.info.owner === false);
      const where = ownerless
        ? 'The rest of the card\u2019s change goes on the next time the card is opened with VIEW AS GUEST and its PIN.'
        : r.why === 'key'
          ? 'The rest of the card\u2019s change goes on at your phone. Open the card there and tap FINISH THIS CHANGE.'
          : 'The rest of the card\u2019s change goes on at your phone, the next time you add money to the card there.';
      this.blockedCard('fc-keys', {
        tone: 'warn', title: ownerless ? 'CHANGE GOES ON WITH THE PIN' : 'CHANGE GOES ON AT YOUR PHONE',
        reason: (went > 0 ? this.fcSats(went, u) + ' went on. ' : '') + where,
        shut: { label: 'DONE', tap: () => this.fcReleaseConfirm('the change goes on at the holder\u2019s phone', o && o.forHash) },
      });
      return;
    }
    if (!(went > 0)) {
      /* Nothing was owed to the card that was tapped. Where something is
       * still owed, it is owed to another card, and saying so is the only way
       * the person finds out they picked up the wrong one. */
      const owed = this.fcOwed();
      this.blockedCard('fc-none', {
        tone: 'warn', title: owed.length ? 'A DIFFERENT CARD' : 'NOTHING TO WRITE',
        reason: owed.length
          ? 'Nothing was waiting for this card. ' + this.fcSats(owed[0].amount, owed[0].unit) + ' is waiting for ' + (this.fcNameKept(owed[0].key) ? this.fcName(owed[0].key) : ((t) => (typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(t) : t))(this.fcName(owed[0].key))) + '.'
          : 'Nothing was waiting for this card.',
      });
      return;
    }
    this.haptic && this.haptic('success');
    /* A payment the mint refused, put back: said as that, with what else went on in the same tap. */
    if (r.back > 0) {
      this.blockedCard('fc-put-back', {
        tone: 'ask', title: 'PUT BACK ON THE CARD',
        reason: this.fcSats(r.back, u) + ' is back on the card. The payment was not made.'
          + (went > r.back ? ' ' + this.fcSats(went - r.back, u) + ' more went on.' : '')
          + (this.state.screen === 'flashcard' ? ' It now holds ' + this.fcSats(this.fcCardHolds(r.card, u), u) + '.' : ''),
        shut: { label: 'DONE' },
      });
      return;
    }
    /* The second tap of a payment: its change is back on the card, and the
     * payment is COMPLETE. */
    /* The change of a payment, back on the card: said in passing, and the
     * payment's own PAYMENT RECEIVED, held until now, goes up at once. It was
     * a COMPLETE card with DONE, and the confirmation waited on the press,
     * which did not always come. */
    if (r.change > 0 && r.change + (r.refund || 0) === went) {
      // (one sentence each way, so neither has a piece of English put into it)
      this.toast(r.refund > 0 ? this.fcSats(r.change, u) + ' of change is back on the card, and ' + this.fcSats(r.refund, u) + ' from a payment that was not finished.'
        : this.fcSats(r.change, u) + ' of change is back on the card.');
      this.fcReleaseConfirm('the change is back on the card', o && o.forHash);
      return;
    }
    /* What a card signed for a payment that was not made, back on it: said
     * as that, and not as money put on it. */
    if (r.refund > 0 && r.refund === went) {
      this.blockedCard('fc-refunded', {
        tone: 'ask', title: 'BACK ON THE CARD',
        reason: this.fcSats(r.refund, u) + ' is back on the card. The payment was not made.'
          + (this.state.screen === 'flashcard' ? ' It now holds ' + this.fcSats(this.fcCardHolds(r.card, u), u) + '.' : ''),
        shut: { label: 'DONE' },
      });
      return;
    }
    /* What it now holds is said to its holder by the FOXY CARD screen itself: the balance counts up to it, and no card is raised over
     * it. The two things the balance cannot say are said in a line: that the card was moved to this phone's mint by the same tap, and
     * that more than was asked for went on. */
    if (this.state.screen === 'flashcard' && !(o && o.renewed)) {
      this.fcRollStart(before);
      const note = (moved ? 'The card is now at ' + this.mintNameOf(now) + '.' : '')
        // an amount of too many pieces is rounded up, so the card has fewer to sign for and is quicker to use
        + ((o && o.rounded > 0) ? (moved ? ' ' : '') + this.fcSats(o.rounded, u) + ' more than you asked for, so the card holds fewer pieces and is quicker to use.' : '');
      if (note) this.toast(note);
      return;
    }
    /* Money put on a card that is not on show (FOXY CARD on the send screen, which leaves the person at Home) or renewed ends on the
     * app's own success screen, ON THE CARD, with its flash, as a payment does (24-render-receive-and-send.js, `renderPaid`): the sheet
     * that said it was out of place among the other endings (the design's rule). What the balance cannot say goes in a line after. */
    // nothing went on (a read after a write that put nothing, a reset): nothing to celebrate
    if (!(went > 0)) return;
    /* A payment's change put back on the card (TAP TO RECEIVE, `fcChangeWaiting`; the change tap of a till): the ending is the
     * payment's own confirmation, held for this and released now, not a success screen of its own (which once came up over it as
     * ON THE CARD $0.00). A line says the change is back. */
    if (o && (o.receive || o.change || o.tail)) {
      this.toast(this.fcSats(went, u) + ' of change is back on the card.');
      this.fcReleaseConfirm('the change is back on the card', o && o.forHash);
      return;
    }
    this._lastFee = 0;
    this._lastPay = null;
    this.setState(p => ({
      screen: 'paid', stack: p.stack.concat([p.screen]),
      payOut: true, paidSays: 'ON THE CARD', paidTo: 'FOXY CARD', paidPlace: null, paidUnit: u, paidAmount: went,
      paidAsked: 0, paidAskedSats: 0, paidAskOwn: false, paidConvert: false,
      recvResolved: true, recv: Object.assign({}, p.recv, { live: 'in' }),
    }));
    this.haptic && this.haptic('success');
    const said = (moved ? 'The card is now at ' + this.mintNameOf(now) + '.' : '')
      // an amount of too many pieces is rounded up, so the card has fewer to sign for and is quicker to use
      + ((o && o.rounded > 0) ? (moved ? ' ' : '') + this.fcSats(o.rounded, u) + ' more than you asked for, so the card holds fewer pieces and is quicker to use.' : '');
    if (said) this.toast(said);
  }

  /* ---- the balance counts to what the card holds ---------------------------------------
   *
   * Money put on a card or taken off it from its own screen is not said by a card raised over it: the screen is there, and its balance
   * counts from the figure it showed to the one the card holds now, as home's does when money lands (`runBalanceAnim`,
   * 19-update-keypad-balance.js: the same length, the same ease out). What the card holds is state, and the count is a lerp from
   * `fcRoll.from` to it, so a count that another read cuts short still ends on the right figure. A phone set to reduce motion is shown the
   * new figure at once. */
  FC_ROLL_MS = 1150;

  fcRollStart(from) {
    const fc = this.state.fc;
    clearInterval(this._fcRollT);
    // from nothing known (another card was on show), or from what it already shows, or with reduced motion: there is nothing to count
    const was = (from === null || from === undefined) ? NaN : Math.round(Number(from));
    let still = false;
    try { still = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { still = false; }
    if (!fc || !(was >= 0) || was === Math.round(fc.balance) || still) { if (this.state.fcRoll) this.setState({ fcRoll: null }); return; }
    const began = Date.now();
    this.setState({ fcRoll: { key: fc.key, from: was }, fcRollT: 0 });
    this._fcRollT = setInterval(() => {
      const t = Math.min((Date.now() - began) / this.FC_ROLL_MS, 1);
      // done, or the screen was left: what it holds is what it shows
      if (t >= 1 || this.state.screen !== 'flashcard') { clearInterval(this._fcRollT); this.setState({ fcRoll: null, fcRollT: 1 }); return; }
      this.setState({ fcRollT: t });
    }, 40);
  }

  /* Does this card hold two balances? Only a card whose software reports more than one unit, and none does yet:
   * a card of software 1.20 and before holds sats alone and reports no units at all. */
  /* When a card of 1.25's 24 hours without the PIN start over (`noPin.turns`: its window's start and 24 hours, by the card's header
   * clock), said after what is left: " · resets 3:04 PM", or nothing where no window is running (nothing spent without the PIN yet). */
  fcNoPinResets(noPin) {
    const at = Math.round(Number(noPin && noPin.turns) || 0);
    if (!(at > 0) || !(Number(noPin.spent) > 0)) return '';
    const d = new Date(at * 1000);
    const clock = this.txClock ? this.txClock(d) : d.toISOString().slice(11, 16);
    const sameDay = new Date().toDateString() === d.toDateString();
    return ' \u00b7 resets ' + (sameDay ? clock : (this.txDay ? this.txDay(d, new Date()) + ' ' : '') + clock);
  }

  fcTwoUnits(fc) {
    return !!(fc && Array.isArray(fc.units) && fc.units.length > 1);
  }

  /* The currencies a card's screen has a row for (`units`): those its table lists (the wallet's `cardUnits`), less any its own mint
   * does not issue, from what this phone knows of that mint (`mintUnits`, the keys on file: the card's mint, not the one this phone is
   * connected to). A card of 1.23 moved to a mint of bitcoin alone still lists dollars in its table, and its screen showed a dollar row
   * of $0.00 at a mint that has no dollars (2026-11-03). A currency the card holds money in keeps its row; a mint this phone knows
   * nothing of takes nothing away. */
  fcUnitsAt(card) {
    const W = this.fcW();
    const list = (W && W.cardUnits && W.cardUnits(card)) ? W.cardUnits(card).map((x) => x.unit) : null;
    if (!list) return null;
    const mint = card && card.record && card.record.mint;
    const issued = (mint && W && typeof W.mintUnits === 'function') ? (W.mintUnits(mint) || []) : [];
    if (!issued.length) return list;
    const holds = (u) => !!(card.units && card.units[u] && Number(card.units[u].balance) > 0);
    const kept = list.filter((u) => issued.indexOf(u) >= 0 || holds(u));
    if (kept.length < list.length) {
      console.log('[foxy] card: no ' + list.filter((u) => kept.indexOf(u) < 0).join(', ') + ' row: ' + String(mint).replace(/^https?:\/\//, '')
        + ' issues ' + issued.join(', ') + ' only');
    }
    return kept.length ? kept : list;
  }

  /* The sats the balance on the card's screen says now: what it holds, or where its count has got to. */
  /* A card's pills under HIDE BALANCE: the figure dots and nothing under it (L11). */
  fcPillsHidden(s, rows) {
    return s && s.hidden ? rows.map((r) => Object.assign({}, r, { big: '\u2022\u2022\u2022\u2022\u2022\u2022', small: '' })) : rows;
  }

  fcBalanceShown(fc, s) {
    if (!fc) return 0;
    const r = s && s.fcRoll;
    if (!r || r.key !== fc.key) return fc.balance;
    const t = Math.min(1, Math.max(0, Number(s.fcRollT) || 0));
    return Math.round(r.from + (fc.balance - r.from) * (1 - Math.pow(1 - t, 3)));
  }

  /* ---- CARD on home: reading a card ------------------------------------- */

  /* `open`: the card's screen is opened by what is read (the menu's way in).
   *
   * The owner's read also looks into the change the card has made for itself and no till has handed
   * back (`change`, 08a-flashcard.js `cardOwnerChange`): fetched from the mint, and put on the card
   * in this tap when there is any, with the sheet saying so.
   *
   * And it is the read that asks a card of software 1.20 for the mint's proofs of the pieces this phone
   * does not know to be real (`real`): they are checked once the card is let go (`fcReal`). */
  fcRead(open, own, after, ended, rate) {
    const W = this.fcW();
    if (!W) return;
    // with the price, so that a limit this phone set in dollars is kept at those dollars (08a-flashcard.js, `cardLook`)
    /* (none for a dollar card on show: its limits are dollars, and are never re-pegged; the wallet holds to that whatever it is
     * sent, since the card read may be another) */
    // (software 1.23: every card's rate follows the price, a dollar card's too, so the price is sent for a card of it)
    // (and never another phone's price, or one too old to trust, for a card's rate: `fcRatePrice`)
    const price = (this.state.fc && this.state.fc.unit === 'usd' && !this.state.fc.v123) ? 0 : (this.fcRatePrice ? this.fcRatePrice() : (this.px && this.px()) || 0);
    // (`rate`: the rate its owner just said yes to, `fcRateAsk`, written at this read)
    // the mint asked now about change an earlier read saw, so that the tap has the answer in hand and is not held for it
    if (W.cardChangeAhead) W.cardChangeAhead();
    /* (`proveLater`: a card whose key was proved while the app has been up is not asked to prove it again first; it proves it before
     * anything more than a look, 08a-flashcard.js `cardLater`, backlog 501) */
    this.fcTap({ flow: 'read' }, (link, on, progress) => W.cardLook(link, Object.assign({ mine: true, price, change: true, real: true, on, progress, proveLater: true }, rate > 0 ? { rate } : {}))
      .then((card) => {
        if (card && card.owes && card.owes.wrote > 0) link.doneText = 'Done. See the screen.';
        return card;
      }))
      .then((card) => {
        this.fcShow(card, open);
        // (a `new` tag's read: on to the set-up, once the screen has the card, `fcTagNewSetUp`)
        if (this._fcTagNew) this.setState({}, () => this.fcTagNewSetUp());
        // (what was pressed on a card's screen as last seen goes on once the card is read: `fcLiveFirst`, 26u-my-cards.js)
        if (typeof after === 'function') after(card);
        // change a till never handed over has been fetched and put on: said in passing, as change put back always is
        if (card && card.owes && card.owes.wrote > 0) { this.haptic && this.haptic('success'); this.refreshBalance(); this.loadHistory(); }
        // its owner, online, and its money near its date: the renewal is offered now
        const renewShown = this.fcRefreshMaybe(card);
        // a dollar card whose limits were set before this build: its owner is asked once to look at them (not over a pending flow or renewal)
        if (typeof after !== 'function' && !renewShown) this.fcLimitsCheckMaybe(card);
      }, (e) => {
        this._fcTagNew = 0;
        // (the way a read ends that read nothing, for the caller that wants to say so: `myCardOpen`)
        if (typeof ended === 'function') ended(e);
        this.fcFailed(e, { again: () => this.fcRead(open), cancelled: own ? (er) => this.fcCancelled(own, er) : null });
      });
  }

  /* What a card said, kept for the screen. Only on the FOXY CARD screen, or
   * on the way to it (`open`): a payer's card read at the till is not left
   * on show in the menu. */
  fcShow(card, open) {
    if (!card || !card.key) return;
    // the currency an ADD, WITHDRAW or SEND chose is that card's flow's, never another card's shown next (red team 2026-11-23, CRD-L3)
    if (this._fcFlowUnit && !(this.state.fc && this.state.fc.key === card.key)) this._fcFlowUnit = null;
    if (this.state.screen !== 'flashcard') {
      /* The card this screen already says something of, read again away from its screen (the change tap after a payment or a
       * withdrawal, which is its own tap, once the card has been let go): what the screen says is brought up to date where it stands. */
      const same = !open && !this.state.till && !!this.state.fc && this.state.fc.key === card.key;
      if (!same) {
        // (and never onto it in the till, which has no card screen: 26m-till.js)
        if (!open || this.state.till) return;
        this.setState(p => ({ screen: 'flashcard', stack: p.stack.concat([p.screen]), fcFrom: (p.screen === 'switchMint' && p.myCards) ? 'myCards' : '' }));
      }
    }
    const W = this.fcW();
    const dates = (card.pieces || []).map(x => x.date).filter(Boolean);
    // what the screen already says of this same card
    // (a card's screen as last seen is not a read: it tells nothing of what this one found, `myCardFc`)
    const prior = (this.state.fc && this.state.fc.key === card.key && !this.state.fc.asOf) ? this.state.fc : null;
    /* The limit on one payment is said to the card's holder alone (its owner's proof, or the PIN in a held tap): a read that gave neither
     * (a load under the PIN, a till's) hears 0, which is not "no limit". The screen keeps what the holder's last read heard of it. */
    const tapHeard = !!(card.info && card.info.tapSaid);
    const tapKept = !tapHeard && !!prior && prior.tapHeard === true;
    this._fcCard = card;
    // what MY CARDS shows of a card this phone owns: when it was read and what it held (the wallet keeps it for cards on file only)
    try { if (W && W.cardSeenNote) W.cardSeenNote(card); } catch (e) { /* MY CARDS is not worth a failed read */ }
    this.setState({ fc: {
      /* The one kind of money it holds, from its record: 'usd' for a dollar card, 'sat' for any other. Its balance, its
       * limits and every figure the screen says of it are in that unit: cents for a dollar card. */
      unit: (card.record && card.record.unit === 'usd') ? 'usd' : 'sat',
      key: card.key, balance: card.balance, count: (card.pieces || []).length,
      room: card.info.empty + card.info.spent,
      /* the rate (sats a dollar) today's price wants where it is more than 10% from the one its owner last agreed to, or where the card
       * holds none (`rateAskNone`), or one the phone would not sign with nobody asked: kept, and asked of the owner from its screen
       * (`fcRateAsk`); 0 for none */
      rateAsk: Number(card.rateAsk) > 0 ? Number(card.rateAsk) : 0,
      rateAskNone: Number(card.rateAsk) > 0 && !!card.info.rateSaid && !(Number(card.info.rate) > 0),
      pin: card.info.pin, locked: !!card.info.locked, hasRecord: !!card.info.hasRecord,
      /* software 1.16 and on: the PIN is optional. `setUp`: the card has its record (and, before 1.16, a PIN); `pinSet`: it has a PIN (a blocked one does);
       * `noPinKnown`: its software can be without one and has the no PIN limit; `noPin`: that limit and what is left of it today (`known`, `set`, `limit`, `left`) */
      setUp: !!card.info.setUp, pinSet: !!card.info.pinSet, noPinKnown: !!card.info.noPinKnown, noPin: card.noPin || null,
      /* the no-PIN allowance's window of 24 hours, where the card keeps one (GET_CARD byte 87 00): a card set up here has none (the
       * keeper's rule), and its allowance comes back when the card next visits its holder's phone, never by the clock alone */
      noPinDay: !!card.info.noPinOwn && !(card.record && card.record.windowOff),
      // software 1.21 and on: a PIN before any money, every load under it, and the owner taken in a held claim
      pinFirst: true,
      /* software 1.22 and on: a card with a PIN and no owner is a holder's with no phone, shown with VIEW AS GUEST and TIE OWNERSHIP
       * TO THIS PHONE; `guestRead`, the history it showed as a guest in this tap (`fcGuestRun`), which this phone keeps nowhere */
      guests: !!card.info.guests, guestRead: !!card.guest,
      // a set-up this phone began for the card's holder and did not finish (`cardSetUpFor`): not this phone's to set up as its own
      forHolder: !!card.forHolder,
      limit: (card.record && card.record.limit) || 0,
      day: card.day || null,
      // the limit on one tap: { known, limited, limit, left, turns }; `known` false on a card whose software has none
      tap: tapKept ? prior.tap : (card.tap || null),
      tapHeard: tapHeard || tapKept,
      // the card's own log, where this phone is its owner and the card keeps one: counts, the last eight taps, what is new
      log: card.log || null,
      // its receipts, as this phone has them: { count, list, fresh }; and how far its clock is ahead of this phone's, in seconds
      receipts: card.receipts || null,
      // (for a card before 1.15 only: a card of 1.15 and on is ahead of this phone's newest block header at most, which no screen says)
      clockAhead: (card.info && card.info.headers) ? 0 : Math.round(Number(card.clockAhead) || 0),
      // a card of software 1.15 and on keeps its time by Bitcoin block headers: the block its clock reads (the hash of the last it was shown, and the time in it)
      headers: !!(card.info && card.info.headers),
      clock: (card.info && card.info.headers) ? { hash: String(card.info.headerHash || ''), short: (W && card.info.headerHash) ? W.headerShort(card.info.headerHash) : '', time: Number(card.info.now) || 0 } : null,
      owner: !!(card.info && card.info.owner),
      // software 1.17 and on: its owner can reset it (RESET CARD)
      resetKnown: !!(card.info && card.info.resetKnown),
      /* whether this phone is its owner, which the card was asked (a till does not ask). A read that did not ask (`card.mine`
       * undefined: the short read after money went on under the PIN, say) keeps the answer the card gave before: the $10 put on a
       * 1.23 card under its PIN left SWAP and CHANGE LIMIT saying NOT THIS PHONE'S CARD to the phone that had set it up. */
      ownedHere: card.mine === true || (card.mine === undefined && !!prior && prior.ownedHere === true),
      mint: (card.record && card.record.mint) || '',
      /* Software 1.23: dollars and sats at its one mint. `v123`: the card is of it, and its ceiling is cents for both its currencies
       * (`cents`); `units`: the two it holds (or may: format 5), for `fcTwoUnits`, or the one; `bal`: what it holds in each; `rate`: the
       * sats a dollar its sats payments are weighed at, where it said (to its owner). */
      v123: !!(card.info && card.info.units), cents: !!(card.info && card.info.cents),
      units: this.fcUnitsAt(card),
      bal: card.units ? { usd: card.units.usd.balance, sat: card.units.sat.balance } : null,
      /* `only`: the one currency its owner chose for it when this phone set it up ('usd' or 'sat'), which this phone's ADD FUNDS and
       * SEND put on it and nothing else; '' for a card of both, one this phone made no such promise for, or one that holds the other
       * currency all the same (given it elsewhere): that is a card of both (the wallet's `cardHold`) */
      only: (() => { const h = (W && W.cardHold) ? W.cardHold(card) : ''; return h === 'usd' || h === 'sat' ? h : ''; })(),
      /* `both`: the card holds both or may (format 5, the wallet's `cardBoth`), as against one shown with two pills only because its
       * owner chose BOTH when this phone set it up (`units` lists both for either): that one is not swapped until it holds some of each */
      both: !!(W && W.cardBoth && W.cardBoth(card)),
      rate: (card.info && card.info.rateSaid) ? Number(card.info.rate) || 0 : 0,
      recoverable: !!(card.record && card.record.refundKey),
      mine: !!(W && W.cardIsMine(card)),
      first: dates.length ? Math.min.apply(null, dates) : 0,
      last: dates.length ? Math.max.apply(null, dates) : 0,
      /* A card read the short way (after money went on or off it, say) lists no nonces, so there is nothing to put to the mint (`fcCheck`): what the
       * screen said of the mint's word, and when, stands, and is not left asking. */
      check: (card.bare && prior) ? prior.check : (card.pieces || []).length ? 'asking' : 'none',
      // (a card that held nothing had nothing for the mint to dispute, and what has gone on it since this phone has just made)
      checkedAt: (card.bare && prior) ? (prior.checkedAt || (prior.check === 'none' ? Date.now() : undefined)) : undefined,
      /* A card of software 1.20 keeps the mint's proof with its pieces, and the line under the title also says whether this phone found them
       * real (`fcReal`): 'ok', 'fake' or 'unproven', 'asking' while it is worked out. A read of the short kind lists no nonces and has nothing
       * to say of them, so what the screen said stands; a card with nothing on it has no piece to doubt. */
      proofs: !!(card.info && card.info.proofs),
      real: (card.bare && prior) ? prior.real : !(card.info && card.info.proofs) ? undefined : (card.pieces || []).length ? 'asking' : 'ok',
      // the design it is drawn in: what the card says, or what this phone wrote down for it (`FoxyWallet.cardLook`)
      design: String(card.design || ''),
      // what it holds in pieces larger than its limit on one tap, as its owner read it: a till holds longer for those
      // (a card of 1.23 says its limit in cents: `fcAbove` weighs each piece in them)
      above: card.mine === true ? this.fcAbove(card, (card.tap && card.tap.limited) ? card.tap.limit : 0, (card.info && card.info.cents) ? 'usd' : '') : 0,
      // the change it made for itself that no till has handed back, as its owner's read left it (08a-flashcard.js, `cardOwnerChange`)
      // (in the card's own unit: `amount`, which is the sats of a bitcoin card's and the cents of a dollar card's)
      // (and each opening by its number on the card, with whether it may be given up: `fcGiveUp`)
      owes: (card.owes && card.owes.parts && card.owes.parts.length) ? { amount: this.fcAmt(card.owes), parts: card.owes.parts, openings: card.owes.openings || [] } : null,
      // the change this phone owes the card whose opening the card no longer lists, which its owner may give up (`fcGiveUp`, `unlisted`)
      unlisted: (this.fcW() && this.fcW().cardOwedUnlisted) ? this.fcW().cardOwedUnlisted(card) : [],
    } });
    // a short read after money went on keeps what the mint said of the pieces it could not list: those are still on the card, and still spent
    if (card.bare && prior && prior.check && prior.check.spent > 0) this.setState({ fc: Object.assign({}, this.state.fc, this.fcLessSpent(card, prior.check)) });
    this.fcOwesLater(card);
    if ((card.pieces || []).length) { this.fcCheck(card); this.fcReal(card); }
    // ecash found for this card is asked of the mint, and the line about it redrawn if any of it was not owed after all
    if (W && W.cardOwedCheck) W.cardOwedCheck(card).then((gone) => { if (gone) this.forceUpdate(); }, () => {});
  }

  /* What the line under the balance says of the change the card is owed (`fc.owes`), by where it stands. */
  FC_OWES = {
    put: 'FETCHED AND PUT ON',
    fetched: 'FETCHED, WAITING TO GO ON',
    fetching: 'BEING FETCHED',
    unmade: 'NOT YET MADE BY THE TILL',
    offline: 'NO CONNECTION TO FETCH IT',
    away: 'AT ANOTHER MINT',
    silent: 'THE MINT DID NOT ANSWER',
    stuck: 'CANNOT BE FINISHED',
    // software 1.22: a till bound it to a key that is not the mint's; the mint's answer goes on with the card's PIN (`fcMend`)
    mend: 'NEEDS THE CARD\u2019S PIN',
    // 2.3: the card wasn't taught the keyset it's in; it goes on at the next tap with the PIN, which teaches it (08a `cardUnstickKeys`)
    keys: 'GOES ON WHEN YOU NEXT ADD MONEY',
  };

  /* The mint was still being asked for the card's change when its owner's tap went on: when it has answered, the line
   * says where that stands (what was fetched is owed to the card and goes on at the next tap), if it is the card on show. */
  fcOwesLater(card) {
    const later = card && card.owes && card.owes.later;
    if (!later || typeof later.then !== 'function') return;
    later.then((o) => {
      if (!o || !o.parts || !this.state.fc || this.state.fc.key !== card.key || this._fcCard !== card) return;
      this.setState({ fc: Object.assign({}, this.state.fc, { owes: { amount: this.fcAmt(o), parts: o.parts, openings: o.openings || [] } }) });
    }, () => {});
  }

  /* ---- change a till bound to a key of its own (software 1.22) -------------------------------------------------------
   *
   * A till names the mint's key for each piece of change the card makes for itself, and the card keeps the key with the opening.
   * One that named another made change the mint's answer can never be loaded under. The owner's read sees it (the key the card
   * kept is not the mint's) and fetches the mint's answer all the same, and the line under the card says the change NEEDS THE
   * CARD'S PIN: FINISH THIS CHANGE asks for it, and one tap puts the mint's answer on under the mint's own key, which the card
   * takes only with the PIN and its owner's say (on a card with no owner, the history held for), in a tap that paid nothing.
   *
   * What the mint has no answer for, or what the card would not take, cannot be finished, and is the owner's to give up: GIVE UP
   * THIS CHANGE, for that opening, with one sentence first that its money is gone. */

  // what the change NEEDS THE CARD'S PIN comes to, from the card's last read
  fcMendAmount(fc) {
    const p = ((fc && fc.owes && fc.owes.parts) || []).filter((x) => x && x.state === 'mend')[0];
    return p ? this.fcAmt(p) : 0;
  }

  fcMend() {
    const fc = this.state.fc;
    const amt = this.fcMendAmount(fc);
    if (!fc || !(amt > 0)) return;
    this.fcAskPin({
      title: 'CARD PIN',
      subtitle: 'To put ' + this.fcBoth(amt, fc.unit) + ' of change on the card.' + (fc.owner ? '' : ' Hold the card still for a few seconds when you tap it.'),
      cta: 'FINISH ' + this.fcPrice(amt, fc.unit),
    }, (pin) => this.fcMendRun(pin, this.fcFlowStart(pin, fc.key)));
  }

  /* The card on this screen, by its key, for an owner's flow that asks its PIN here: the wallet refuses any other card held up before
   * the PIN goes to it (`wrong-card`, A DIFFERENT CARD; red team 2026-11-22 CRD-C3). Undefined where no card is on the screen. */
  fcOnly() {
    const fc = this.state.fc;
    return (fc && fc.key) || undefined;
  }

  /* ActiveCardFlow: an owner's or a holder's flow that sends a PIN, as it began: { card, pin, gen }. `card` is the key of the card on
   * the screen when the flow started, captured once; every tap of the flow, its TAP CARD, its TRY AGAIN and the sheet that comes back by
   * itself for the rest, sends the PIN with `only: card`, never the card on the screen by then (`fcOnly` read again mid-flow sent a PIN
   * with no card named once a cut-short tap had taken the screen away, and the next card held up was asked for it: red team 2026-11-23
   * CRD-C3). `gen` is the flow's: a newer flow makes it stale, and what would run by itself for a stale flow does not. `key`: the card
   * the flow is for where the caller knows it (undefined: the one on the screen). */
  fcFlowStart(pin, key) {
    this._fcFlowGen = (this._fcFlowGen || 0) + 1;
    /* (`lock`: the lock's number as the flow began, its PIN just typed: a lock since, and its taps send nothing, `fcTap`'s `pinGen`;
     * `appLock`: the app's own lock count as it began, `_lockGen`, for the printed code's steps: a PIN never outlives a lock, review 2
     * of qr/phone LOW 1, `fcQrFinish`) */
    return { card: (key === undefined ? this.fcOnly() : key) || undefined, pin: pin || '', gen: this._fcFlowGen, lock: this.fcPinGen(), appLock: this._lockGen };
  }

  // whether `flow` is still the newest card flow (`fcFlowStart`)
  fcFlowLive(flow) {
    return !!flow && flow.gen === this._fcFlowGen;
  }

  /* A flow's step about to run with the PIN it began with (`flow.pin`) after a lock that came since it was typed (`flow.lock`,
   * `fcPinStale`): a TAP CARD or TRY AGAIN left up across the lock. Not run, and `ask` asks for the PIN again on the flow's own pad, so
   * the button is never dead and the PIN typed before the lock never goes to a card (b30/card-pin-till, the review's follow-up). True
   * where it was asked. */
  fcFlowPinGone(pin, flow, ask) {
    // (and any held PIN that no longer reads, whatever flow it came with: `fcPinRead`)
    if (!pin) return false;
    if (this.fcPinLive(pin) && !(flow && pin === flow.pin && this.fcPinStale(flow.lock))) return false;
    console.log('[foxy] card: the app locked after the PIN was typed; it is asked for again, not sent');
    ask();
    return true;
  }

  /* The same for a step that holds a PIN typed under the lock's number `gen` with no flow of its own (limits, SWAP, set-up): run it as it
   * was, or after a lock ask for the PIN on `ask(then)`'s pad and run it with that one (`run(pin, gen)`). */
  fcPinKept(pin, gen, run, ask) {
    if (pin && (this.fcPinStale(gen) || !this.fcPinLive(pin))) {
      console.log('[foxy] card: the app locked after the PIN was typed; it is asked for again, not sent');
      ask((p2) => run(p2, this.fcPinGen()));
      return;
    }
    run(pin, gen);
  }

  // the wallet's `only` for a flow: `{ only }` where it names a card, otherwise nothing
  fcFlowOnly(flow) {
    return flow && flow.card ? { only: flow.card } : {};
  }

  // `flow`: the card FINISH THIS CHANGE began on (`fcFlowStart`); its PIN goes to that card alone, TRY AGAIN included (CRD-C3)
  fcMendRun(pin, flow) {
    const W = this.fcW();
    if (!W) return;
    if (W.cardChangeAhead) W.cardChangeAhead();
    const f = flow || this.fcFlowStart(pin);
    if (this.fcFlowPinGone(pin, f, () => this.fcMend())) return;
    const only = f.card;
    this.fcTap({ pinGen: (pin && pin === f.pin) ? f.lock : undefined, flow: 'change' }, (link, on, progress) => { on('writing'); return W.cardMend(link, { pin, onHold: () => on('writing'), on, progress, only }); })
      .then((r) => {
        this.fcShow(r.card);
        if (r.amount > 0) {
          this.haptic && this.haptic('success');
          this.toast(this.fcSats(r.amount, r.unit) + ' went onto the card.');
          this.refreshBalance && this.refreshBalance();
        }
        // the card's own refusal: the mint's answer does not fit the opening, which can now only be given up
        if (r.refused > 0) this.fcFailed({ card: 'mend-refused', message: 'The card would not take this change.' });
      }, (e) => this.fcFailed(e, { again: () => this.fcMendRun(pin, f), pinAgain: () => this.fcMend() }));
  }

  /* GIVE UP THIS CHANGE, for one opening (`x`: { number, amount }): one sentence that its money is gone, then the tap. The owner's
   * phone gives it up with its proof; a card with no owner, under its PIN, held. */
  fcGiveUp(x) {
    const fc = this.state.fc;
    if (!fc || !x) return;
    // a card before 1.22 cannot give change up: said at once, with no warning first and nothing sent
    const price = this.fcPrice(x.amount, fc.unit);
    const cta = 'GIVE UP ' + price;
    this.blockedCard('fc-give-up', {
      tone: 'warn', title: 'GIVE UP THIS CHANGE?',
      // (change the card no longer lists: one sentence more, and the PIN always, since nothing is sent to the card to prove its owner)
      reason: (x.unlisted ? 'The card no longer lists this change. ' : '') + 'The ' + this.fcBoth(x.amount, fc.unit) + ' of this change will be gone for good: nothing can put it on the card.',
      retry: cta,
      go: () => ((fc.owner && !x.unlisted) ? this.fcGiveUpRun(x, '', this.fcFlowStart('', fc.key)) : this.fcAskPin({
        title: 'CARD PIN',
        subtitle: 'To give up ' + this.fcBoth(x.amount, fc.unit) + ' of change. Hold the card still for a few seconds when you tap it.',
        cta,
      }, (pin) => this.fcGiveUpRun(x, pin, this.fcFlowStart(pin, fc.key)))),
    });
  }

  // `flow`: the card GIVE UP THIS CHANGE began on (`fcFlowStart`); its PIN goes to that card alone, TRY AGAIN included (CRD-C3)
  fcGiveUpRun(x, pin, flow) {
    const W = this.fcW();
    if (!W) return;
    const f = flow || this.fcFlowStart(pin);
    if (this.fcFlowPinGone(pin, f, () => this.fcGiveUp(x))) return;
    const only = f.card;
    // (change the card no longer lists is given up on this phone alone: no owner's command goes to the card, so none is approved)
    (x.unlisted ? Promise.resolve() : this.fcApprove({ label: 'reset', number: x.number }))
      .then(() => this.fcTap({ pinGen: (pin && pin === f.pin) ? f.lock : undefined, flow: 'write' }, (link, on) => { on('writing'); return W.cardGiveUp(link, { number: x.unlisted ? 0 : x.number, B_: x.B_, amount: x.unlisted ? undefined : x.amount, pin, onHold: () => on('writing'), only }); }))
      .then((r) => {
        // what the screen said of the card's change, without the one given up
        const card = Object.assign({}, r.card, { owes: x.unlisted ? (this.state.fc && this.state.fc.owes ? Object.assign({}, this.state.fc.owes) : undefined) : this.fcOwesWithout(this.state.fc && this.state.fc.owes, x.number) });
        this.fcShow(card);
        this.haptic && this.haptic('success');
        this.toast('The change is given up.');
      }, (e) => this.fcFailed(e, { again: () => this.fcGiveUpRun(x, pin, f), pinAgain: () => this.fcGiveUp(x) }));
  }

  // the change the card is owed, as the screen has it, less the opening `n`
  fcOwesWithout(owes, n) {
    const list = ((owes && owes.openings) || []).filter((o) => o && o.number !== n);
    const parts = [];
    Object.keys(this.FC_OWES).forEach((state) => {
      const of = list.filter((o) => o.state === state);
      if (of.length) parts.push({ state, amount: of.reduce((m, o) => m + (Number(o.amount) || 0), 0), count: of.length });
    });
    return { amount: list.reduce((m, o) => m + (Number(o.amount) || 0), 0), parts, openings: list };
  }

  /* Whether the pieces on a card of software 1.20 are real, which the mint's word that they are unspent does not say: the mint's proofs the
   * card was read for are checked with the keys this phone has (08a-flashcard.js, `cardRealCheck`), once the card has been let go, and the
   * line under the title waits for it as it waits for the mint. */
  fcReal(card) {
    const W = this.fcW();
    if (card.bare || !(card.info && card.info.proofs) || !W || !W.cardRealCheck) return;
    // only the newest asking is heard: a card shown again, whole, while this one is still worked out has its own, and a short read after it asks nothing
    const mine = this._fcRealN = (this._fcRealN || 0) + 1;
    W.cardRealCheck(card).then((real) => {
      if (!real || mine !== this._fcRealN || !this.state.fc || this.state.fc.key !== card.key) return;
      this.setState({ fc: Object.assign({}, this.state.fc, { real }) });
    });
  }

  /* A tap that put pieces aside, a payment's or a taking-off's (08a-flashcard.js, `cardPayProve`: `fake` on its answer or its refusal,
   * with the card's key): on the screen of that card, the line under its title says so as a read that found such a piece does. */
  fcFakeSeen(x) {
    if (!(x && typeof x === 'object' && Number(x.fake) > 0 && x.key)) return;
    const fc = this.state && this.state.fc;
    if (!fc || fc.key !== x.key || !fc.proofs) return;
    this._fcRealN = (this._fcRealN || 0) + 1;
    this.setState({ fc: Object.assign({}, fc, { real: 'fake' }) });
  }

  /* The mint's word on what the card says it holds. A card is a list of
   * pieces and a promise not to sign twice; whether the pieces are still good
   * is something only the mint knows. */
  fcCheck(card) {
    const W = this.fcW();
    /* A card read the short way (after a write or a limit set, say) lists no
     * nonces, so there is nothing to put to the mint: what the screen says of
     * the mint's word is what the card's own screen found when it was opened,
     * reading the card whole, and it stands. */
    if (card.bare) return;
    /* With the mint's word goes when it was given: now, or, where the mint
     * could not be asked, when this phone last had it for these same pieces
     * (`cardCheckedAt`). The screen says that under its title. */
    const put = (check, at) => {
      if (!this.state.fc || this.state.fc.key !== card.key || this._fcCard !== card) return;
      this.setState({ fc: Object.assign({}, this.state.fc, { check, checkedAt: Number(at) || 0 }, this.fcLessSpent(card, check)) });
    };
    const before = () => { try { return W.cardCheckedAt ? W.cardCheckedAt(card) : 0; } catch (e) { return 0; } };
    W.cardCheck(card).then((r) => put(r.spent > 0 ? { spent: r.spent, spentIn: r.spentIn || null } : 'ok', r.spent > 0 ? 0 : (r.at || Date.now())),
                           (e) => put((e && e.card) === 'other-mint' ? 'other' : 'off', before()));
  }

  /* What the screen says a card holds once the mint has said some of it is spent: what it can spend, the card's own figure less that, in
   * each currency (`check.spentIn`, a card of 1.23 that holds both; else the whole of `check.spent` in its record's). The card goes on
   * counting those pieces until its holder's WITHDRAW ALL or RESET has it let them go (the wallet's `cardSpentOnCard`), so `spentOn`
   * says they are still on it: RESET asks for the PIN for that, whatever the balance says. Nothing where the mint has not said so. */
  fcLessSpent(card, check) {
    if (!(card && check && check.spent > 0)) return { spentOn: false };
    const ru = (card.record && card.record.unit === 'usd') ? 'usd' : 'sat';
    const by = check.spentIn || { [ru]: check.spent };
    const less = (n, u) => Math.max(0, Math.round(Number(n) || 0) - Math.round(Number(by[u]) || 0));
    const out = { spentOn: true, balance: less(card.balance, ru) };
    if (card.units) out.bal = { usd: less(card.units.usd.balance, 'usd'), sat: less(card.units.sat.balance, 'sat') };
    return out;
  }

  /* How long ago, as a title says it: "Just Now", "2 Hours Ago" (`agoWords`,
   * with its words capitalised). */
  fcAgo(ms) {
    const n = Math.max(0, Number(ms) || 0);
    if (n < 90 * 1000) return 'Just Now';
    return String(this.agoWords(n)).replace(/\b[a-z]/g, (c) => c.toUpperCase());
  }

  /* Whether money can be moved on or off the card that is on screen, said
   * before any pad is raised. */
  fcReady(doing) {
    const fc = this.state.fc;
    if (!fc || !this._fcCard) return false;
    if (this.offlineNow()) { this.offlineNo(doing); return false; }
    const W = this.fcW();
    const here = (W && W.mintHost && W.mintHost()) || '';
    const there = String(fc.mint || '').replace(/^https?:\/\//, '').replace(/\/+$/, '');
    if (there && here && there !== String(here).replace(/^https?:\/\//, '').replace(/\/+$/, '')) {
      this.fcOtherMint(doing);
      return false;
    }
    return true;
  }

  /* The card is at another mint than this phone. ADD FUNDS to a card with money on it, or to one this phone does not own, loads it
   * at its own mint, online (`fcAddAway`, `fcXlAdd`), and does not come here. What is left:
   *
   *   ADD FUNDS to an empty card, on its owner's phone: SWITCH TO <this phone's mint> goes straight
   *   to the amount, and the card's record is rewritten in the same tap that
   *   writes the funds (`fcAddRun`, the owner's proof, no PIN; its PIN, its
   *   owner, its limit and its time key stay as they are), which costs no fee;
   *   the other things a card does offer to move the phone to the card's mint, as ever. */
  fcOtherMint(doing) {
    const fc = this.state.fc;
    const adding = doing === 'Adding funds';
    const at = this.mintNameOf(fc.mint), here = this.mintName();
    if (adding && fc.ownedHere && fc.owner) {
      this.blockedCard('fc-other-mint', {
        tone: 'warn', title: 'A DIFFERENT MINT',
        reason: 'This card holds nothing, and is set up at ' + at + '. This phone is at ' + here + '.',
        // (the currency of no earlier flow carried in: SET AMOUNT as ADD FUNDS opens it fresh, red team CRD-L3)
        retry: 'SWITCH TO ' + String(here).toUpperCase(), go: () => { this._fcFlowUnit = null; this._fcAddFirst = false; this.fcAmount('cardAdd'); }, shut: { label: 'CANCEL' },
      });
      return;
    }
    this.blockedCard('fc-other-mint', {
      tone: 'warn', title: 'A DIFFERENT MINT',
      reason: 'This card’s money is at ' + at + '. This phone is at ' + here + '.',
      retry: 'SWITCH MINT', go: () => this.goSwitchMint(), shut: { label: 'CANCEL' },
    });
  }

  /* ---- a new card ----------------------------------------------------------
   * A card is set up with its PIN, typed twice, then one tap that writes the PIN, its record and, last, its owner, then the
   * card's screen, with a line saying it is set up (26j-card-wheel.js, `fcSetUpSteps`). Every card
   * is set up so that this phone can take its money back if it is lost, with nothing asked about it (the question IF THE
   * CARD IS LOST, `fcSetUpKind`, is no longer reached); and nothing is read between the PIN and the tap and
   * nothing after it (a notice that this phone becomes the owner, and one that
   * the card is cash, were two screens before a card that holds nothing; what
   * they said is in docs/CARD.md). No limit is asked for or suggested: a new
   * card has none, and one is set later from LIMITS. A PIN is typed
   * here, once, and never again to add funds. The mint is this phone's, shown
   * and not chosen. It is reached from WELCOME TO YOUR FOXY CARD's SET UP CARD (26j-card-wheel.js, `fcWelcomeSetUp`), the screen a
   * new card lands on. */
  fcSetUp() {
    const fc = this.state.fc;
    if (!fc) return;
    // a set-up this phone began for the card's holder is finished by sending it money, never by setting it up as this phone's own
    if (fc.forHolder && fc.pinSet && !fc.setUp) {
      this.fcFailed({ card: 'for-holder', message: 'This phone began setting this card up for the person who holds it. Send it money to finish.' });
      return;
    }
    /* A card holds no money without a PIN: the owner's steps, in his order (26j-card-wheel.js): the PIN twice, then its two numbers
     * on SET AMOUNT, and one tap. Its currency is not asked: dollars where this phone's mint issues them, else bitcoin. */
    this.fcSetUpSteps({});
  }

  /* A card's question on the CURRENCY screen (25-render-confirm-and-blocked.js, `renderCurrency`, its `card` flow), asked in the flow's
   * own words (`card`, `fcPickUnit`). The pick is that flow's and nobody's remembered choice (`currencyPick` writes nothing for it);
   * `then(unit)` goes on with it. Back is where it was asked from. */
  fcUnitAsk(then, card) {
    this._fcUnitThen = then;
    this.setState(p => ({ screen: 'currency', currencyFlow: 'card', currencyNext: p.screen, stack: p.stack.concat([p.screen]), curCard: card || null }));
  }

  /* Which of a card's two currencies (software 1.23): the same CURRENCY screen, asked in this flow's words. `o`: { question, foot, bal (the
   * figures each card shows: the card's own, or this phone's where the money comes from it), short ({ unit: why it cannot }, greyed and
   * not offered), why (said when a greyed one is tapped), mark ({ unit: a word said on one that is still offered }) }. `then(unit)` goes on with the one chosen; back is where it was asked from. */
  fcPickUnit(o, then) {
    this.fcUnitAsk(then, Object.assign({ question: '', foot: '', bal: null, short: {}, why: '' }, o || {}));
  }

  /* `pinGen`: the lock's number as the new PIN was typed (now, where not given): its TRY AGAIN and the RECOVERABLE / LIKE CASH question
   * after a lock start the set-up again, its PIN asked afresh, and never send the one typed before it (`fcSetUp`). */
  fcSetUpRun(pin, recoverable, unit, pinGen) {
    const W = this.fcW();
    const gen = (pinGen !== undefined && pinGen !== null) ? pinGen : this.fcPinGen();
    if (this.fcPinOld(pin, gen)) { console.log('[foxy] card: the app locked after the PIN was typed; the set-up starts again'); this.fcSetUp(); return; }
    // (the unit only where one was chosen: a card set up at a mint with one balance is set up as every card was)
    // (`anyCard`: a blank card's set-up, whose PIN is the one being given to whatever card is held up, the wallet's one exception)
    const how = /** @type {any} */ (Object.assign({ pin, anyCard: true, recoverable, design: this.FC_SETUP_DESIGN }, unit ? { unit } : {}));
    /* A card of 1.21 takes this phone as its owner only after about ten seconds of asking: each asking says Keep holding again. */
    const sign = this.fcQrSignTap ? this.fcQrSignTap(this.state.fc && this.state.fc.key) : null;
    this.fcTap({ flow: 'setup', pinGen: pin ? gen : undefined, film: !!(sign && sign.film) }, (link, on) => { on('writing'); how.onHold = () => on('writing'); return sign ? W.cardSetUpSign(link, how) : W.cardSetUp(link, how); })
      .then((card) => {
        this.fcNameSettle(card && card.key);
        this.fcShow(card);
        this.haptic && this.haptic('success');
        this.toast(unit === 'usd' ? 'The card is set up. It holds dollars.' : 'The card is set up.');
        // (decision 7: the printed code's mailbox looked in at once, MONEY FOUND where something waits; signed in the same tap: "Tap to load")
        if (this.fcQrAfterSetUpTap) this.fcQrAfterSetUpTap(card, pin); else if (this.fcQrAfterSetUp) this.fcQrAfterSetUp(card);
      }, (e) => this.fcFailed(e, { again: () => this.fcSetUpRun(pin, recoverable, unit, gen), pinAgain: () => this.fcSetUp() }));
  }

  // (`unit`: the one chosen for the card, carried to the tap as `fcSetUpRun` takes it, so a choice of dollars is never lost here)
  fcSetUpKind(pin, unit) {
    const gen = this.fcPinGen();
    this.blockedCard('fc-kind', {
      tone: 'ask', title: 'IF THE CARD IS LOST',
      reason: 'RECOVERABLE: this phone can take the money back after a year.\n'
        + 'LIKE CASH: lose the card and the money is gone. Choose it for a gift.',
      chip: 'Its money will be at ' + this.mintName() + '.',
      retry: 'RECOVERABLE', go: () => this.fcSetUpRun(pin, true, unit, gen),
      shut: { label: 'LIKE CASH', tap: () => this.fcSetUpRun(pin, false, unit, gen) },
    });
  }

  /* ---- add funds ------------------------------------------------------------
   * The amount, the card's PIN, then the mint, then the card: the pieces are
   * made before the tap, so the card is held for as long as writing takes and
   * no longer. A tap that fails leaves them owed to the card. */
  fcAdd() {
    /* A card at another mint with money on it, or one this phone cannot switch (not its owner): loaded at its own mint, online
     * (`fcXlAdd`). An empty card this phone owns is still offered the switch to this phone's mint, which costs nothing (`fcOtherMint`). */
    if (this.fcAddAway()) {
      if (this.offlineNow()) { this.fcXlOffline(); return; }
    } else if (!this.fcReady('Adding funds')) return;
    // one at a time: the pieces of the last ADD FUNDS are still being made (a second sheet would take the reader from the first's)
    if (this._fcAdding) { this.toast('Still getting the last amount ready for the card.', true); return; }
    this._fcFlowUnit = null;
    this._fcAddFirst = false;
    /* A card of software 1.23 at a mint with both currencies takes either: SET AMOUNT first, and then which pays, offering only the
     * currencies this phone holds enough of for it (`fcAddWhich`). One its owner set up here to hold one currency (`fc.only`) is asked
     * nothing: SET AMOUNT in that one. */
    const fc = this.state.fc;
    if (fc && fc.v123 && fc.only) { this._fcFlowUnit = fc.only; this.fcAmount('cardAdd'); return; }
    /* A card of both at another mint: which goes on it is asked the same way, with nothing greyed, since either of this phone's balances
     * pays for it there (`fcXlQuote` asks which, where both can) */
    if (fc && fc.v123 && this.fcAddAway() && this.fcTakesBoth(this._fcCard)) {
      this.fcPickUnit({
        question: 'ADD WHICH TO THE CARD?',
        foot: 'The card keeps dollars and bitcoin side by side. Either of this phone’s balances can pay for it.',
        short: { usd: '', sat: '' },
      }, (u) => { this._fcFlowUnit = u; this.fcAmount('cardAdd'); });
      return;
    }
    if (fc && fc.v123 && this.twoUnitsOn && this.twoUnitsOn()) {
      // the amount first, typed as a payment of either balance is (`fcTypedUnitFor`); which pays is asked at NEXT (`fcAddWhich`)
      this._fcAddFirst = true;
      this.fcAmount('cardAdd');
      return;
    }
    this.fcAmount('cardAdd');
  }

  /* NEXT on DEPOSIT's SET AMOUNT for a card of both currencies, typed before the currency (`_fcAddFirst`): the figure in each (dollars
   * exactly or at the price, and sats), and which of this phone's balances covers it. Both: the question, ADD WHICH TO THE CARD?, with
   * both offered. One: that one, with nothing asked. Neither: where the deposit can be asked for by invoice (`fcDepCan`), the question
   * which currency it is in, both offered and marked BY INVOICE, and the one chosen goes on to the invoice as it always did (`fcDepOpen`);
   * where it cannot, both greyed and not offered, saying why. Back from the question is the amount, still typed. The one chosen goes on as
   * it always did, as if SET AMOUNT had been in it (`fcAmountNext`). */
  fcAddWhich() {
    const s = this.state;
    const v = parseFloat(s.amount) || 0;
    const fig = {
      usd: this.centsTyped ? this.centsTyped() : (v > 0 && s.unit !== 'SATS' ? Math.round(v * 100) : 0),
      sat: this.wantedSats(),
    };
    if (!(fig.usd > 0) && !(fig.sat > 0)) { this.toast('Type an amount first.', true); return; }
    const covers = (u) => fig[u] > 0 && fig[u] <= this.fcHave(u);
    const goIn = (u) => { this._fcAddFirst = false; this._fcFlowUnit = u; this.fcAmountNext(); };
    if (covers('usd') !== covers('sat')) { goIn(covers('usd') ? 'usd' : 'sat'); return; }
    const byInvoice = !covers('usd') && !covers('sat') && this.fcDepCan();
    const short = (u) => (covers(u) || byInvoice ? '' : 'NOT ENOUGH ON THIS PHONE');
    this.fcPickUnit({
      question: 'ADD WHICH TO THE CARD?',
      foot: byInvoice ? 'This phone holds less than that. The one you pick is asked for by invoice.'
        : 'From what this phone holds. The card keeps dollars and bitcoin side by side.',
      short: { usd: short('usd'), sat: short('sat') },
      mark: byInvoice ? { usd: 'BY INVOICE', sat: 'BY INVOICE' } : {},
      why: 'This phone holds less than that. Type a smaller amount.',
      // (once CURRENCY has given the keypad back, so what follows leaves SET AMOUNT as it always did, `fcLeaveAmount`)
    }, (u) => setTimeout(() => goIn(u), 0));
  }

  // whether ADD FUNDS on the card on screen loads it at its own mint, another than this phone's (`fcAdd`)
  fcAddAway() {
    const fc = this.state.fc;
    const card = this._fcCard;
    if (!fc || !card || card.key !== fc.key || !this.fcXlAway(card)) return false;
    return fc.count > 0 || !(fc.ownedHere && fc.owner);
  }

  /* The owner's phone adds funds with its own proof and no PIN: the PIN was
   * typed once, at set-up. Any other phone, with the card's PIN, adds them as a
   * till writes change. The daily limit is not touched by putting money on. */
  /* `prep`: the pieces already being made for this load (`fcAddPrep`, a DEPOSIT whose money came in), and `onBack` what backing
   * out of the PIN does then. */
  fcAddPin(sats, prep, onBack) {
    const fc = this.state.fc;
    /* (from 1.21 every load wants the PIN, the owner's own included: decided from the card just read, `fcCardPinFirst`, and never from a
     * figure of the screen's that may not be there) */
    if (fc && fc.ownedHere && !this.fcCardPinFirst()) { this.fcLeaveAmount(); this.fcAddRun(sats, '', true, prep); return; }
    this.fcAddAskPin(sats, prep, onBack);
  }

  /* Whether the card in hand is of software 1.21 or later, whose every load wants its PIN: from the card as it was read (its version,
   * which the wallet's `pinFirst` is worked out from); a card with no version said is taken to want it, so the PIN is asked, not refused.
   * A card read with no PIN set (`pinSet` false) has none to ask, whatever its software. */
  fcCardPinFirst() {
    const info = this.fcPinInfo();
    if (!info) return true;
    if (info.pinSet === false) return false;
    if (info.pinFirst === true) return true;
    const v = String(info.version || '').split('.');
    if (v.length < 2 || !v[0]) return true;
    return Number(v[0]) > 1 || (Number(v[0]) === 1 && Number(v[1]) >= 21);
  }

  /* The card the PIN-first rule is asked of, as it was read (`info`), or null. Off the card's own screen (a payment's change at a till,
   * money waiting after a payment) it is the last card read by any flow (the wallet's `cardLastRead`), never the card on the screen this
   * phone was last on: a till whose owner had opened his own 1.21 card and swiped home asked a customer's 1.20 card, which has no PIN, for
   * one. On the card's screen it is the card shown (`_fcCard`) where that is the card last read, and the last read where another card
   * has been read since. */
  fcPinInfo() {
    const W = this.fcW();
    const last = (W && W.cardLastRead) ? W.cardLastRead() : null;
    const shown = this._fcCard;
    const useShown = this.state && this.state.screen === 'flashcard' && !!(shown && shown.info) && (!last || last.key === shown.key);
    return (useShown ? shown.info : (last && last.info)) || null;
  }

  /* Whether the card in hand, as the last flow read it, wants its PIN before any load: a payment's change included (software 1.21 and
   * on). Unknown card: no, as before (the tap after a payment puts change on with no PIN on older cards). */
  fcKnownPinFirst() {
    return !!this.fcPinInfo() && this.fcCardPinFirst();
  }

  // the sentence after "tap the card again": whether its PIN comes first (none for the card's own change alone, which needs none)
  fcNoPinWords() {
    return (this.fcKnownPinFirst() && !this.fcOwedOwnOnly()) ? 'Its PIN is asked first.' : 'No PIN is needed.';
  }

  /* Whether all that this phone owes the card on screen (or every card, with none on screen) is the card's own change, which goes on by
   * LOAD_CHANGE with no PIN (2.3): its tap asks no PIN. */
  // whether any of what this phone owes card `only` (or the card on screen, or any card) is the card's own change, which needs no PIN
  fcOwedHasOwn(only) {
    const W = this.fcW();
    const fc = this.state.fc;
    const key = only || (fc && fc.key) || '';
    const all = ((W && W.cardOwed && W.cardOwed()) || []);
    return (key && all.some((r) => r.card === key) ? all.filter((r) => r.card === key) : all).some((r) => r && r.own);
  }

  fcOwedOwnOnly() {
    const W = this.fcW();
    const fc = this.state.fc;
    const all = ((W && W.cardOwed && W.cardOwed()) || []);
    const mine = fc && fc.key && all.some((r) => r.card === fc.key) ? all.filter((r) => r.card === fc.key) : all;
    return mine.length > 0 && mine.every((r) => r && r.own);
  }

  fcAddAskPin(sats, prep, onBack) {
    // (a card with no PIN is loaded by whoever holds it: nothing to ask)
    const u = this.fcUnit();
    this.fcPinOr(Object.assign({
      title: 'CARD PIN',
      subtitle: 'To add ' + this.fcBoth(sats, u) + ' to the card.',
      cta: 'ADD ' + this.fcPrice(sats, u) + ' TO CARD',
    }, onBack ? { onBack } : {}), (pin) => { this.fcLeaveAmount(); this.fcAddRun(sats, pin, false, prep); });
  }

  /* The pieces for `sats` onto the card on show, begun now (`cardPrepare`): { run, u, v123, p, done, made, err }. `p` settles as they
   * are made or refused; `done` says it has. Nothing is shown. ADD FUNDS begins them as its PIN goes in (`fcAddRun`); a DEPOSIT whose
   * money has come in begins them at once, while its PIN is being typed (`fcDepLoad`). */
  fcAddPrep(sats) {
    const W = this.fcW();
    const card = this._fcCard;
    // in the card's own unit: a dollar card is loaded from this phone's dollars, in cents (a card of 1.23: the currency chosen, `fcUnit`)
    const u = (this.state.fc && this.state.fc.v123) ? this.fcUnit() : (card && card.record && card.record.unit === 'usd') ? 'usd' : 'sat';
    const v123 = !!(this.state.fc && this.state.fc.v123);
    /* A card that holds nothing and is at another mint than this phone's is told
     * its new mint in the tap that writes the funds (the owner's proof; `fcOtherMint`
     * only offers this to its owner): the money is made for the mint this phone is at. */
    const there = String((card && card.record && card.record.mint) || '').replace(/\/+$/, '');
    const here = String(W.mintUrl || '').replace(/\/+$/, '');
    const moving = !!(there && here && there !== here && !((card.pieces || []).length));
    /* `run`: CLOSE on GETTING READY, or the PIN backed out of, while the pieces are being made lets the person go, and the pieces,
     * once made, wait for the next tap as anything made for a card does (`cardOwed`): no sheet comes up by itself later, over whatever
     * they are doing then. */
    const prep = { run: { closed: false }, u, v123, p: null, done: false, made: null, err: null, key: (card && card.key) || '' };
    /* That record is the owner's command: the keeper's set-card yes is asked first, in the phone's own alert, for this card, at this
     * phone's mint, in the unit the card holds (a card of 1.23 in either), and kept for it until the card takes the record (`fcApprove`,
     * `keep`): the pieces may take longer to make than a yes lasts. A no ends here, with nothing made. */
    const unitHeld = (card && card.record && card.record.unit === 'usd') ? 'usd' : 'sat';
    const prepare = () => W.cardPrepare(card, sats, Object.assign({ moving }, (u === 'usd' || v123) ? { unit: u } : {}));
    // (not moving: asked in this very turn, as ADD FUNDS always has; a throw is a refusal like any other)
    let asked;
    try {
      asked = moving
        ? this.fcApprove(Object.assign({ label: 'set-card', mint: here, keep: true, card: card.key }, v123 ? {} : { units: [unitHeld] })).then(prepare)
        : Promise.resolve(prepare());
    } catch (e) { asked = Promise.reject(e); }
    prep.p = asked.then((made) => {
      prep.done = true;
      prep.made = made;
      // said by this flow, so not announced as a payment sent (16-history-lists.js)
      if (made && made.hash) this.txIsNew(made.hash);
      return made;
    }, (e) => {
      prep.done = true;
      prep.err = e || new Error('The pieces for the card could not be made.');
      throw prep.err;
    });
    prep.p.then(null, () => {});
    return prep;
  }

  /* `prep`: pieces already begun for this load (`fcAddPrep`); with them made, the sheet comes up at once, and GETTING READY is
   * shown only while they are still being made. */
  fcAddRun(sats, pin, owner, prep) {
    /* The run in hand. Two runs at once once put two sheets on one reader, and neither wrote: one already running is refused, unless
     * it is the very one whose pieces were begun for this load. */
    if (this._fcAdding && !(prep && this._fcAdding === prep.run)) { this.toast('Still getting the last amount ready for the card.', true); return; }
    const pr = prep || this.fcAddPrep(sats);
    // (the lock's number as the PIN was typed: a lock while the pieces are made, and the write sends it to no card, `fcTap`'s `pinGen`)
    const pinGen = this.fcPinGen();
    // (taken on by this run: the deposit's pieces no longer let go of it by themselves, `fcDepLoad`)
    pr.taken = true;
    const run = pr.run;
    const u = pr.u, v123 = pr.v123;
    this._fcAdding = run;
    const staged = !pr.done;
    // GETTING READY (1b), while the pieces are made: the tap's own screens follow it
    if (staged) {
      this.fcFamilyScreen('cardReady', {
        screen: '1b', title: 'GETTING READY', amount: this.stageMoney(sats, u), dots: 'slow',
        plain: { label: 'CLOSE', go: () => { run.closed = true; } },
      }, 90000);
    }
    pr.p.then((made) => {
      if (this._fcAdding === run) this._fcAdding = null;
      if (staged) this.hideStage('cardReady');
      if (run.closed) {
        this.toast(this.fcPrice(this.fcAmt(made), u) + ' is ready for the card. It goes on at the next tap.');
        return;
      }
      // (the sheet cancelled, timed out or Foxy put away: NOT ON THE CARD YET, `fcNotYet`, its TRY AGAIN held to this card)
      this.fcWriteRun(pin, Object.assign({ sats: this.fcAmt(made), owner: !!owner, asked: sats, rounded: Number(made.rounded) || 0, notYet: true, pieces: Number(made.pieces) || 0, pinGen },
                                         pr.key ? { only: pr.key } : {}, (u === 'usd' || v123) ? { unit: u } : {}));
    }, (e) => {
      if (this._fcAdding === run) this._fcAdding = null;
      if (staged) this.hideStage('cardReady');
      // a deposit's money that no pieces could be made of stays on this phone, and its history row says so (`fcDepKept`)
      if (pr.dep && !this.fcPrepOwed(e)) this.fcDepKept(pr.dep, true);
      if (run.closed) return;
      if (e && e.card === 'keys-pin' && pin) {
        this.fcSendRun(sats, pin, u, null, null, (pr && pr.key) || undefined, pinGen);
        return;
      }
      this.fcFailed(e, {});
    });
  }

  /* ---- DEPOSIT above what this phone holds ---------------------------------
   * Decided 2026-11-04: DEPOSIT, an amount more than this phone holds in the card's currency at its mint, opens the app's
   * own receive invoice for the WHOLE amount (RECEIVE's screen, its tap to pay and its card with it); when the money has
   * come in, that amount goes on the card by ADD FUNDS' own steps (`fcAddPin`). What the phone held before is not touched:
   * the load is the amount that came in.
   * Decided 2026-11-06: nothing is asked in between. The money in, the card's PIN pad comes up at once (a card with no PIN:
   * the sheet), and the pieces for the card are made while the PIN is typed, so the sheet opens as the PIN goes in
   * (`fcDepLoad`). The card clock is asked for as the invoice goes up, the wait for the payer being idle time (`fcDepOpen`).
   * Backed out of the PIN: pieces made are owed to the card and go on at its next tap, as anything made for a card does;
   * where none could be made the money stays on this phone, its history row saying so (`fcDepKept`). */

  // the history row's words for money that came in for the card and stayed on this phone
  FC_DEP_KEPT = 'For the card · kept on this phone';

  /* Whether DEPOSIT may ask for what this phone lacks by invoice: a card on show at this phone's own mint (not one loaded
   * at its own mint from here, `fcAddAway`), a route, and no till. */
  fcDepCan() {
    const W = this.fcW();
    const s = this.state;
    return !!(s.fc && W && W.invoice && !this.offlineNow() && !s.till && !this.fcAddAway());
  }

  /* The receive invoice for a DEPOSIT of `amount` (cents for dollars, else sats), in the card's currency: SET AMOUNT gives
   * way to RECEIVE's screen, made as RECEIVE makes it, with the figure typed (`openReceive`). Back from it is the card. */
  fcDepOpen(amount, unit) {
    const u = unit === 'usd' ? 'usd' : 'sat';
    const fc = this.state.fc;
    this._fcDep = { key: String((fc && fc.key) || ''), amount: Math.round(Number(amount) || 0), unit: u,
                    flowUnit: this._fcFlowUnit || null, hash: '', arrived: false, codes: [] };
    console.log('[foxy] card: a deposit of ' + this.fcBoth(amount, u) + ' is more than this phone holds; asking for it by invoice');
    this.setState(p => ({
      screen: 'confirm', stack: p.screen === 'amount' ? p.stack : p.stack.concat([p.screen]),
      flow: 'receive', wallet: u, walletAuto: false, asset: 'BITCOIN', network: 'LIGHTNING', depositVia: '',
    }));
    this.openReceive();
    /* The newest block header for the card's clock, asked for as the invoice goes up and kept (ten minutes, 08b-block-headers.js): the tap uses what is
     * kept and never waits for a fetch, and a fetch begun at the tap is for the tap after. Nothing waits on it here either. */
    const W = this.fcW();
    if (W && W.headerWarm) { try { W.headerWarm().then(null, () => {}); } catch (e) { /* the clock is the next tap's then */ } }
  }

  /* Called on every update: the deposit's money come in (PAID, money in, in the card's currency, at least the amount),
   * or the invoice left with nothing come (the card's screen, or home), which lets it go. */
  syncFcDep(prev) {
    const d = this._fcDep;
    if (!d || d.arrived) return;
    const s = this.state;
    /* The deposit's own invoices, as RECEIVE shows them (a code that ran out is replaced by another): only one of those paid is the
     * deposit, never another payment that comes in meanwhile of the same currency and amount (CRD-H6). */
    if (!Array.isArray(d.codes)) d.codes = [];
    if (s.screen === 'confirm' && s.flow === 'receive' && s.invoiceHash && d.codes.indexOf(String(s.invoiceHash)) < 0) d.codes.push(String(s.invoiceHash));
    if (s.screen === 'paid' && !s.payOut && (!prev || prev.screen !== 'paid')) {
      const u = s.paidUnit === 'usd' ? 'usd' : 'sat';
      if (!s.paidHash || d.codes.indexOf(String(s.paidHash)) < 0 || u !== d.unit || !(Math.round(Number(s.paidAmount) || 0) >= d.amount)) {
        console.log('[foxy] card: money came in that is not the deposit asked for; the card is not asked');
        return;
      }
      d.arrived = true;
      d.hash = String(s.paidHash);
      setTimeout(() => this.fcDepArrived(d), 0);
      return;
    }
    if (s.screen === 'home' || s.screen === 'flashcard') {
      console.log('[foxy] card: the deposit\u2019s invoice was left with nothing come in');
      this._fcDep = null;
    }
  }

  /* The deposit's money is in: the card's screen, and at once its PIN pad (`fcDepLoad`). PAID is up for the moment it takes to
   * get here (this runs a turn after it rose), as before. */
  fcDepArrived(d) {
    if (this._fcDep !== d) return;
    this._fcDep = null;
    console.log('[foxy] card: the deposit came in; on to the card');
    this.setState(p => {
      const at = (p.stack || []).lastIndexOf('flashcard');
      return { screen: 'flashcard', stack: at >= 0 ? p.stack.slice(0, at) : [], amount: '', network: '', unit: 'USD', payOut: false,
               paidPlace: null, paidUnit: '', paidAmount: null, recv: Object.assign({}, p.recv, { live: 'gone' }) };
    });
    // (the balance was read again as the money landed: RECEIVE's watch)
    if (this.paidDismissed) this.paidDismissed();
    this.fcDepLoad(d);
  }

  /* The money that came in for the card stays on this phone, spendable: said in its history row and once on screen (`quiet`: the
   * row only, where the screen says something else already: a failure's card). */
  fcDepKept(d, quiet) {
    const W = this.fcW();
    if (d.hash && W && W.tag) { try { W.tag(d.hash, { note: this.FC_DEP_KEPT }); } catch (x) { /* the toast still says it */ } }
    console.log('[foxy] card: the deposit stays on this phone');
    if (!quiet) this.toast(this.fcBoth(d.amount, d.unit) + ' stays on this phone. DEPOSIT puts it on the card.');
    if (this.loadHistory) this.loadHistory();
  }

  /* Whether pieces were made for the card though the making failed after (`misfit-kept`: filed as owed to it, `cardPrepare`): the
   * money is the card's then, not this phone's. */
  fcPrepOwed(e) {
    return !!(e && (e.card === 'misfit-kept' || e.hash));
  }

  /* The amount that came in, onto the card it was asked for, by ADD FUNDS' own steps: its PIN where the card wants one, then the
   * tap. Not onto another card. The pieces are begun first (`fcAddPrep`), so that they are made while the PIN is typed and the
   * sheet opens as it goes in; the card clock is asked for again (kept from the invoice's, where that is fresh). */
  fcDepLoad(d) {
    const fc = this.state.fc;
    if (!fc || String(fc.key || '') !== d.key || !this._fcCard || this._fcCard.key !== fc.key) {
      this.toast(this.fcBoth(d.amount, d.unit) + ' stays on this phone. Open the card it was for to put it on.', true);
      return;
    }
    const W = this.fcW();
    if (W && W.headerWarm) { try { W.headerWarm().then(null, () => {}); } catch (e) { /* the clock is the next tap's then */ } }
    this._fcFlowUnit = d.flowUnit;
    // another load still being made for a card: this one waits on the phone, as before (ADD FUNDS says the same)
    if (this._fcAdding) { this.fcDepKept(d); return; }
    const prep = this.fcAddPrep(d.amount);
    prep.dep = d;
    this._fcAdding = prep.run;
    /* The run lets go of itself once its pieces are made or refused, unless the PIN has taken it on (`fcAddRun`, `taken`): a pad that
     * goes some way other than its back button or its PIN (the lock coming over it) must not hold ADD FUNDS shut until a relaunch. */
    prep.p.then(() => {}, () => {}).then(() => { if (!prep.taken && this._fcAdding === prep.run) this._fcAdding = null; });
    // backed out of the PIN: pieces made are owed to the card and said so; none made, the money stays on this phone
    const back = () => {
      prep.run.closed = true;
      prep.p.then((made) => {
        if (this._fcAdding === prep.run) this._fcAdding = null;
        console.log('[foxy] card: the deposit\u2019s PIN was backed out of; its pieces wait for the card');
        this.toast(this.fcPrice(this.fcAmt(made), prep.u) + ' is ready for the card. It goes on at the next tap.');
      }, (e) => {
        if (this._fcAdding === prep.run) this._fcAdding = null;
        // made and filed as owed, and then found not to fit: the card's, said in the wallet's own words
        if (this.fcPrepOwed(e)) { this.toast(String((e && e.message) || 'It is kept for the card.'), true); return; }
        this.fcDepKept(d);
      });
    };
    /* The PIN (or, for a card with none, the sheet) once the app is unlocked: a deposit that lands under the app's lock (a return
     * from paying it in another wallet) never puts a card's pad in the lock's place. The pieces are being made meanwhile. */
    this.pinUnlocked().then(() => {
      if (prep.run.closed) return;
      this.fcAddPin(d.amount, prep, back);
    });
  }

  /* ---- withdraw --------------------------------------------------------------
   * An amount on the keypad, or ALL OF IT, which is the button under its
   * NEXT (23-render-home-and-amount.js). */
  fcWithdraw() {
    if (!this.fcReady('Withdrawing')) return;
    const fc = this.state.fc;
    this._fcFlowUnit = null;
    /* A card of software 1.23 that holds both currencies: which is asked first, on the CURRENCY screen with what the card holds of each,
     * and then SET AMOUNT in it. One that holds one is taken off in that one. */
    if (fc.v123 && fc.bal && this.fcTwoUnits(fc)) {
      const have = (u) => fc.bal[u] > 0;
      if (!have('usd') && !have('sat')) { this.toast('There is nothing on this card.', true); return; }
      if (have('usd') && have('sat')) {
        this.fcPickUnit({
          question: 'WITHDRAW WHICH?',
          foot: 'From the card into this phone, in the same currency.',
          bal: { usd: fc.bal.usd, sat: fc.bal.sat },
          short: { usd: '', sat: '' },
        }, (u) => { this._fcFlowUnit = u; this.fcAmount('cardWd'); });
        return;
      }
      this._fcFlowUnit = have('usd') ? 'usd' : 'sat';
      this.fcAmount('cardWd');
      return;
    }
    if (fc.v123 && fc.bal) this._fcFlowUnit = fc.bal.usd > 0 && !(fc.bal.sat > 0) ? 'usd' : fc.bal.sat > 0 && !(fc.bal.usd > 0) ? 'sat' : null;
    if (!(fc.balance > 0) && !(fc.v123 && fc.bal && (fc.bal.usd > 0 || fc.bal.sat > 0))) {
      // (all it counts is what the mint says is spent: nothing to withdraw, and RESET clears it)
      this.toast(fc.spentOn ? 'The mint says everything on this card is spent. RESET clears it.' : 'There is nothing on this card.', true);
      return;
    }
    this.fcAmount('cardWd');
  }

  fcWithdrawPin(sats, asked) {
    const fc = this.state.fc;
    if (!fc) return;
    /* ALL OF IT, on a phone that uses other mints too: where it lands is asked first, WITHDRAW TO, the card's own mint at no fee and
     * each other with what crossing there costs (26n-card-withdraw-to.js, `fcWdToAsk`). A typed amount lands at the card's mint. */
    if (!sats && !asked && this.fcWdToAsk && this.fcWdToAsk(() => this.fcWithdrawPin(0, true))) return;
    if (sats || !asked) this._fcWdTo = '';
    const u = this.fcUnit();
    this.fcPinOr({
      title: 'ENTER PIN TO WITHDRAW',
      subtitle: (sats ? this.fcBoth(sats, u) : 'Everything') + ' from the card to this phone.',
      cta: sats ? 'WITHDRAW ' + this.fcPrice(sats, u) : 'WITHDRAW ALL',
    }, (p) => { this.fcLeaveAmount(); this.fcWithdrawRun(sats, p, undefined, undefined, undefined, this.fcFlowStart(p, fc.key)); });
  }

  /* `before`: what earlier taps of this same withdrawal took off the card
   * (a tap cut short keeps what the card signed, and the next takes the rest).
   * The PIN is held for the length of the withdrawal, as for one tap: the
   * card that says TAP CARD for the rest is still this flow, and LATER ends it. */
  /* `again`: { rest } where this is the sheet come up by itself for the rest of
   * a withdrawal cut short; a tap of it that reads no card puts the TAP CARD
   * card up instead. */
  /* `unit`: the card's, carried to the taps for the rest (the screen that knew it may be gone by then). */
  /* `flow`: the withdrawal's ActiveCardFlow (`fcFlowStart`), carried by every tap for the rest, so the PIN goes to that card alone. */
  fcWithdrawRun(sats, pin, before, again, unit, flow) {
    const W = this.fcW();
    const f = flow || this.fcFlowStart(pin);
    const u = unit || this.fcUnit();
    /* (TAP CARD for the rest, or TAP AGAIN, left up across a lock: the PIN asked again on the withdrawal's own pad, then the rest taken
     * with it; never the PIN typed before the lock, and never a button that does nothing) */
    if (this.fcFlowPinGone(pin, f, () => this.fcAskPin({
      title: 'ENTER PIN TO WITHDRAW',
      subtitle: (sats ? this.fcBoth(sats, u) : 'Everything') + ' from the card to this phone.',
      cta: sats ? 'WITHDRAW ' + this.fcPrice(sats, u) : 'WITHDRAW ALL',
    }, (p) => this.fcWithdrawRun(sats, p, before, undefined, u, this.fcFlowStart(p, f.card))))) return;
    // (a card of 1.23: the currency chosen is named to the wallet, and stays named for the taps for the rest)
    const named = !!(unit || (this.state.fc && this.state.fc.v123 && this._fcFlowUnit));
    const prior = Math.round(Number(before) || 0);
    /* What came off in this tap's sheet, as it is cut short and taken up again
     * in the same sheet (`again` below), and what is still to take. */
    let took = prior, ask = sats;
    const counted = new Set();
    const absorb = (e) => {
      if (!e || e.card !== 'partial' || counted.has(e)) return;
      counted.add(e);
      took += this.fcAmt(e);
      if (e.hash) this.txIsNew(e.hash);
      ask = sats ? Math.round(Number(e.left) || 0) : 0;
    };
    const partCard = (got, rest) => this.blockedCard('fc-part', {
      tone: 'warn', title: 'TAP THE CARD AGAIN',
      reason: this.fcSats(got, u) + ' came off the card into this phone before it was taken away. Tap it again for the rest'
        + (rest > 0 ? ', ' + this.fcSats(rest, u) + '.' : '.'),
      chip: 'Hold it still until the phone says to remove it.',
      retry: 'TAP CARD', go: () => this.fcWithdrawRun(sats ? rest : 0, pin, got, undefined, u, f),
      shut: { label: 'LATER' },
    });
    const said = (r) => {
      this.haptic && this.haptic('success');
      const got = took + this.fcAmt(r);
      /* The card's own screen is still up, and the card as it stands now is known (`r.card`: what the tap read of it less what it signed
       * for, or the card as the sheet that put its change back read it; for a mint that answered late, the same, from the error): the
       * screen comes back with its balance counting down to it, under the success screen that ends the withdrawal. */
      if (r && r.card && this.fcWithdrew(r.card)) { if (got > 0) this.fcWithdrawnScreen(got, u); return; }
      /* Otherwise (a withdrawal that was cut short took the screen away, or the card is not known) what the screen knew of the card is out
       * of date, and is not shown as if it were current: the screen goes, and the success screen says what came off. */
      this.fcGone();
      if (got > 0) { this.fcWithdrawnScreen(got, u); return; }
      this.blockedCard('fc-out', {
        tone: 'ask', title: 'IN YOUR WALLET',
        reason: 'The money from the card is in this phone now.',
        shut: { label: 'DONE' },
      });
    };
    const opt = { taken: true, again: () => this.fcWithdraw(), done: (after) => said(after ? { card: after } : null) };
    // the card the withdrawal began on, never the one on the screen by now (`fcFlowStart`, CRD-C3 3a)
    const only = f.card;
    // the keeper's yes to the card's limit lifted for this and put back, before the card is held up (`fcApprove`)
    /* (WITHDRAW ALL: the mint's word on the card's pieces first, with no card held, and never asked while it is held: `noHeldAsk`; M3, the
     * keeper's yes of 2026-11-23) */
    const all = !ask;
    ((all && !again) ? this.fcWordFirst() : Promise.resolve()).then(() => this.fcApprove({ label: 'set-limit', lift: true })).then(() => this.fcTap({ pinGen: (pin && pin === f.pin) ? f.lock : undefined, flow: 'withdraw', amount: sats ? this.stageMoney(sats, u) : '', warm: true, sheet: again ? 'Hold for the rest.' : '',
                 again: (e) => {
                   if (e && e.card === 'partial' && Number(e.left) > 0) { absorb(e); return 'Hold for the rest.'; }
                   return (e && e.card === 'gone') ? 'Tap behind the phone.' : '';
                 } },
               // (a card of 1.23: in the currency chosen, `unit`; all of it in that one)
               (link, on, progress) => W.cardWithdraw(link, Object.assign(ask ? { pin, sats: ask, on, progress, keepSheet: true } : { pin, on, progress, keepSheet: true, dropUnchecked: this.fcDropOkFor(), noHeldAsk: true },
                                                                          named ? { unit: u } : {}, only ? { only } : {}))
                 .then((r) => this.fcChangeInSheet(link, on, progress, r, pin))))
      .then((r) => {
        if (r && r.hash) this.txIsNew(r.hash);
        this.fcMoved({});
        said(r);
        // and on to the mint WITHDRAW TO chose, where it was another (26n-card-withdraw-to.js, `fcWdCross`)
        if (this.fcWdCross) this.fcWdCross(took + this.fcAmt(r), u);
        const ch = r && r.change;
        /* (the card's own change went on in the withdrawal's sheet and the rest waits for its PIN: asked once, as after a payment,
         * `fcChangeTail`, not TAP TO RECEIVE, whose tap with no PIN would put nothing on) */
        if (ch && ch.pinTail && !ch.written) this.fcChangeTail(ch.pinTail.back, ch.pinTail.unit, ch.card || '', r.hash);
        else if (ch && !ch.written && !ch.unmade && this.fcAmt(ch) > 0) this.fcChangeWaiting(this.fcAmt(ch), 0, u, pin, ch.card, r.hash);
      }, (e) => {
        if (this.fcCheckFirst(e, () => this.fcWithdrawRun(sats, pin, before, again, unit, f))) return;
        absorb(e);
        /* The sheet looked for the card again and was dismissed, or a sheet for
         * the rest read no card: the TAP CARD card, with what came off so far. */
        if (took > prior || (again && e && (e.card === 'cancelled' || e.card === 'gone'))) {
          if (e && (e.sheetClosed || e.card === 'cancelled' || e.card === 'gone')) {
            this.fcMoved({});
            this.fcGone();
            partCard(took, sats ? ask : 0);
            return;
          }
        }
        // a card that wants its PIN where none was given: asked for, and the withdrawal run again with it
        if (e && e.card === 'pin-needed' && !pin && took === prior) {
          this.fcAskPin({
            title: 'ENTER PIN TO WITHDRAW',
            subtitle: (sats ? this.fcBoth(sats, u) : 'Everything') + ' from the card to this phone.',
            cta: sats ? 'WITHDRAW ' + this.fcPrice(sats, u) : 'WITHDRAW ALL',
          }, (p) => this.fcWithdrawRun(sats, p, before, again, unit, f));
          return;
        }
        if (!(e && e.card === 'partial')) { this.fcFailed(e, opt); return; }
        /* Cut short where the phone could not keep the sheet up (an older one):
         * a new sheet comes up by itself for the rest, once iOS has taken the
         * last down, with the PIN already given. */
        this.fcMoved({});
        this.fcGone();
        this.haptic && this.haptic('warning');
        // nothing left on the card to take: the withdrawal is whole
        if (!(Math.round(Number(e.left) || 0) > 0)) { said({ sats: 0 }); return; }
        clearTimeout(this._fcResumeT);
        // (its own flow's mark ends it under the lock: nothing else to say, `fcPinsForget`)
        this._fcResumeLost = null;
        // (by itself only for the flow still current: a newer card flow has the sheet now)
        this._fcResumeT = setTimeout(() => { if (this.fcFlowLive(f)) this.fcWithdrawRun(sats ? ask : 0, pin, took, { rest: ask }, u, f); }, 2500);
      });
  }

  /* Finish a withdrawal cut off as the card signed: asks for the PIN, then runs a tap that asks for the signature and nothing else. */
  fcAskBackStart(key, unit) {
    const W = window.FoxyWallet;
    if (!W) return;
    const u = unit === 'usd' ? 'usd' : (unit === 'sat' ? 'sat' : '');
    this.fcAskPin({
      title: 'CARD PIN',
      subtitle: 'Tap the card to finish the withdrawal.',
      cta: 'TAP CARD',
    }, (pin) => {
      const f = this.fcFlowStart(pin, key);
      this.fcTap({ pinGen: f.lock, flow: 'withdraw', warm: true },
        (link, on, progress) => W.cardAskBackTap(link, Object.assign({ pin, on, progress }, f.card ? { only: f.card } : {}, u ? { unit: u } : {})))
        .then((r) => {
          const got = this.fcAmt(r);
          const ru = (r && r.unit) || u || 'sat';
          if (r && r.hash) this.txIsNew(r.hash);
          this.fcMoved({});
          if (got > 0) {
            if (r && r.card && this.fcWithdrew(r.card)) { this.fcWithdrawnScreen(got, ru); }
            else { this.fcGone(); this.fcWithdrawnScreen(got, ru); }
            const ch = r && r.change;
            if (ch && !ch.written && !ch.unmade && this.fcAmt(ch) > 0) this.fcChangeWaiting(this.fcAmt(ch), 0, ru, pin, ch.card, r.hash);
            return;
          }
          if (r && r.card) this.fcWithdrew(r.card);
          if (r && r.found > 0) {
            this.blockedCard('fc-askback-found', {
              tone: 'warn', title: 'MONEY ON ITS WAY',
              reason: 'Nothing is lost. Wait for it to settle before paying again.',
              shut: { label: 'OK' },
            });
            return;
          }
          if (r && r.lost) {
            this.blockedCard('fc-askback-lost', {
              tone: 'warn', title: 'NOT TAKEN OFF',
              reason: 'This card no longer holds that signature. If this phone set it up, you can recover it after its date with RESTORE LOST CARD.',
              shut: { label: 'OK' },
            });
            return;
          }
          this.blockedCard('fc-askback-none', {
            tone: 'warn', title: 'NOT TAKEN OFF',
            reason: 'The card did not finish signing. Your money is still on the card.',
            shut: { label: 'OK' },
          });
        }, (e) => {
          this.fcFailed(e, { taken: true, again: () => this.fcAskBackStart(key, u) });
        });
    });
  }

  /* The end of a withdrawal that took money off the card: the app's own success screen, RECEIVED, with its flash, as money that
   * arrives ends (12-receive.js), in the card's unit, ADDED TO the balance it went into. DONE there is where the withdrawal began. */
  fcWithdrawnScreen(got, unit) {
    const u = unit === 'usd' ? 'usd' : 'sat';
    const n = Math.round(Number(got) || 0);
    this._lastFee = 0;
    this._lastPay = null;
    this.setState(p => ({
      screen: 'paid', stack: p.screen === 'paid' ? p.stack : p.stack.concat([p.screen]),
      payOut: false, paidSays: 'RECEIVED', paidTo: '', paidPlace: null, paidUnit: u, paidAmount: n,
      paidAsked: 0, paidAskedSats: 0, paidAskOwn: false, paidConvert: false,
      asset: 'BITCOIN', unit: 'SATS', amount: String(u === 'usd' ? 0 : n),
      recvResolved: true, recv: Object.assign({}, p.recv, { live: 'in' }),
    }));
  }

  /* A withdrawal finished with the card's own screen up for that card: it shows the card as it stands now, and its balance counts down to
   * that. False where the screen is not up for it (a withdrawal cut short took it away, `fcGone`), and the caller says it another way. */
  fcWithdrew(card) {
    const fc = this.state.fc;
    if (!fc || this.state.screen !== 'flashcard' || !card || card.key !== fc.key) return false;
    const before = this.fcBalanceShown(fc, this.state);
    // (the change the card owes itself is what the owner's read of it said: this tap did not look into that)
    const was = this._fcCard;
    this.fcShow(card.owes === undefined && was && was.key === card.key ? Object.assign({}, card, { owes: was.owes }) : card);
    this.fcRollStart(before);
    return true;
  }

  /* What the screen knew of the card is out of date and is not shown as if it
   * were current: the next thing to do with the card is to tap it. */
  fcGone() {
    // no count is left half done for the next card, or the next read of this one, to show
    clearInterval(this._fcRollT);
    if (this.state.fcRoll) this.setState({ fcRoll: null });
    this._fcCard = null;
    // (and the currency its flow chose: a withdrawal's taps for the rest carry their own, `fcWithdrawRun`'s `unit`)
    this._fcFlowUnit = null;
    if (this.state.fc) this.setState({ fc: null });
    // with no list of cards to show, the screen with no card on it is not one to be left on
    if (!this.FC_RECOVERABLE && this.state.screen === 'flashcard') this.back();
  }

  /* ---- its PIN, its limit, its date ------------------------------------------ */

  /* CHANGE PIN, and UNBLOCK, which is the same: the owner's phone sets a new PIN
   * with its proof. The old PIN is not asked for, because this phone does not
   * know it and a blocked or forgotten PIN is the case that needs this. */
  /* The keeper's yes to an owner's command, asked by the phone itself, in its own alert and (for all but a limit) with Face ID or
   * the passcode, at the screen where the command begins and before the card is held up (the wallet's `cardApprove`). The owner
   * key signs that command in the next tap and nothing like it that was not said yes to, so this is asked before the tap and
   * never during it, where the phone's alert would sit under the card sheet. Named for the card on screen. A no rejects
   * `declined`, said as any refusal is. */
  /* `op.lift`: the tap takes money off the card, and this phone lifts the card's limits for it and puts them back (the wallet's
   * `cardUnderPin`); the one yes names that too (`fcMayLift` says where there is nothing to lift, and then it is not named, and a
   * yes to the lift alone is not asked at all). Every flow that takes money off the keeper's own card asks it: WITHDRAW, the SWAP's
   * first tap, RENEW, RESET of a card with money on it, TRANSFER, and a per tap limit that recuts the money under it. */
  /* A card on this phone's file whose c no n of the seed phrase gives (the wallet's `cardNoWordsCMark`, on its row as `noWordsC`). */
  FC_NO_WORDS_C_TILE = 'Seed phrase can\u2019t bring it back';
  FC_NO_WORDS_C_NOTE = 'If you lose this phone and this card, your seed phrase can\u2019t bring back this card\u2019s money. When it\u2019s empty, reset it and set it up again.';
  fcNoWordsC(key) {
    const W = this.fcW();
    if (!W || !W.cardsKnown || !key) return false;
    try { const row = W.cardsKnown()[key]; return !!(row && row.noWordsC); } catch (e) { return false; }
  }

  /* The card's Bitcoin price, asked of its owner (`fc.rateAsk`, the rate today's price wants): the phone's own question for the rate
   * alone ("Change this card's Bitcoin price?", `fcApprove`), then the owner's read, which writes that rate and nothing else
   * (`fcRead`'s `rate`). A no changes nothing, and the note stays until the price comes back near or a later yes. */
  FC_RATE_ASK_NOTE = 'This card\u2019s Bitcoin price is out of date. Press here, then tap your card.';
  // a card that holds no price at all (set up while this phone had none): the same question, its first
  FC_RATE_NONE_NOTE = 'This card doesn\u2019t have a Bitcoin price yet. Press here, then tap your card.';
  fcRateAsk() {
    const fc = this.state.fc;
    const rate = fc && Number(fc.rateAsk) > 0 ? Number(fc.rateAsk) : 0;
    if (!rate) return;
    this.fcApprove({ label: 'set-limit', rate }).then(() => this.fcRead(false, null, null, null, rate), (e) => this.fcFailed(e, {}));
  }

  fcApprove(op) {
    const W = this.fcW();
    const fc = this.state.fc;
    const card = fc && /^0[23][0-9a-f]{64}$/.test(String(fc.key || '')) ? fc.key : undefined;
    if (!W || !W.cardApprove) return Promise.resolve(true);
    let o = op || {};
    if (o.lift && !this.fcMayLift(o.card || card)) {
      o = Object.assign({}, o);
      delete o.lift;
      if (o.label === 'set-limit' && !(o.figures || []).length) return Promise.resolve(true);
    }
    return W.cardApprove(Object.assign(card ? { card } : {}, o));
  }

  /* Whether this phone may lift the card's limits for money it takes off: the wallet's own rule (`cardLiftWanted`, the one `cardTake`
   * lifts by), on the card as it was last read, and never a guess from what the screen shows. Only a card known to have no limit, or
   * known to be another phone's, is asked nothing; anything not known is asked about, rather than the tap refused. */
  fcMayLift(key) {
    const W = this.fcW();
    const card = this._fcCard;
    // (no card named: asked, whatever card the screen last read)
    if (!key) return true;
    if (!card || !card.info || card.key !== key || !W || !W.cardLiftWanted) return true;
    // (another phone's, as the card said to this phone's grant: `mine` false; a read that asked no grant says nothing of it)
    if (card.mine === false) return false;
    return W.cardLiftWanted(card) !== 'no';
  }

  fcChangePin() {
    const fc = this.state.fc;
    if (!fc) return;
    // the card on the screen as CHANGE PIN is pressed: the new PIN goes to it alone (`only`; the keeper, 2026-11-24)
    const key = this.fcOnly();
    const W = this.fcW();
    // said before anything is asked
    if (!fc.owner) { this.fcFailed({ card: 'no-owner', message: 'This card has no owner, so its PIN cannot be changed.' }); return; }
    if (fc.ownedHere === false) { this.fcFailed({ card: 'not-owner' }); return; }
    const was = fc.pin === 'blocked';
    const fresh = (warn) => this.fcAskPin({
      title: 'NEW PIN', subtitle: 'Four to eight digits.', warn: warn || '',
    }, (a) => this.fcAskPin({ title: 'NEW PIN AGAIN', subtitle: 'So a mistyped digit does not become the card’s PIN.' }, (b) => {
      // (each is held, `fcAskPin`: compared through the one accessor, `fcPinSame`)
      if (!this.fcPinSame(a, b)) { fresh('Those did not match. Start again.'); return; }
      this.fcApprove({ label: 'change-pin', pin: a })
        .then(() => this.fcTap({ flow: 'pin' }, (link, on) => { on('writing'); return W.cardChangePin(link, { newPin: a, only: key }); }))
        .then(() => {
          this.haptic && this.haptic('success');
          this.blockedCard('fc-pin', { tone: 'ask', title: was ? 'CARD UNBLOCKED' : 'PIN CHANGED', reason: 'The card asks for the new one from now on.', shut: { label: 'DONE' } });
          // what the screen knew of the card is out of date: a blocked card is not blocked now
          if (was && this.state.fc) this.setState({ fc: Object.assign({}, this.state.fc, { pin: 'set' }) });
        }, (e) => this.fcFailed(e, { again: () => this.fcChangePin() }));
    }));
    fresh('');
  }

  /* How many signatures the card on show asks for the first limit's worth over its limit on one tap: ten from software 1.17, seven
   * before (`info.waitOver`, 08a-flashcard.js). Ten for a card not read yet, as the newest is. */
  fcWaitOver() {
    const c = this._fcCard;
    return Number(c && c.info && c.info.waitOver) || 10;
  }
  /* And for each further limit's worth: four from software 1.18, three before (`info.waitMore`). Four for a card not read yet. */
  fcWaitMore() {
    const c = this._fcCard;
    return Number(c && c.info && c.info.waitMore) || 4;
  }
  /* What the screen behind the sheet counts to by the time a payment of `askings` askings is signed, on a card held well. The
   * count runs from the card being found; measured on a phone, a payment with change took about 3.3 seconds for the read, the
   * pieces and the change, and 0.58 seconds an asking (a card of 1.17: ten askings reached 9, thirteen 10, sixteen 12). The
   * screen shows whole seconds, so the figure is the count reached, not rounded up. What the limit's
   * confirmation says; a payment within the limit is one second, up to about four with change. */
  FC_TAP_SECS = { found: 3.3, asking: 0.58 };
  fcWaitSecs(askings) {
    const T = this.FC_TAP_SECS;
    return Math.floor(T.found + T.asking * Math.max(0, Number(askings) || 0));
  }

  /* Whether the card on show waits by the rule of software 1.13 (`cardWaitSigns`), which the words on its limit screens
   * say: a card read as the one before it (a card that signs once, of format 4, and is not 1.13 yet: the rule of 1.12 is
   * its words) has the old rule's words. Anything else, and a card not read yet, has the newest. */
  fcShaped() {
    const c = this._fcCard;
    // (format 5, a card of 1.23 that holds both units, is format 4 in this)
    return !(c && c.info && (c.info.format === 4 || c.info.format === 5) && c.info.shaped === false);
  }

  /* ---- the daily limit ---------------------------------------------------------
   *
   * The most the card signs for in one day. LIMITS asks for it in three
   * steps, and the owner's phone sets it with its proof and
   * no PIN:
   *
   *   a warning       what a daily limit is, and who can change it
   *   an amount       the keypad every amount is typed on, dollars first, with
   *                   NO LIMIT as the way to remove one
   *   a confirmation  the amount again, and what it means
   *
   * `fcLimitAsk(done)` runs them and calls `done(sats)` with the screens that
   * were opened for them gone: `sats` is 0 for NO LIMIT.
   *
   * A card has a second limit, on ONE TAP, asked for by the same steps in its
   * own words (`tap`): the card that makes its own change has no first step
   * and opens on its amount (the keeper, 2026-11-21: straight to the screen
   * the limit is set on), and the card of 1.12 a warning in its own words.
   *
   * A card of software 1.16 and on that has a PIN has a third, the NO PIN
   * LIMIT (`tap` is 'nopin'): the most it signs for in a day without its PIN,
   * asked for in the same three steps; none (NO LIMIT under the keypad) is 0,
   * and every payment then asks for the PIN. */
  fcLimitAsk(done, tap) {
    const np = tap === 'nopin';
    this._fcLimitDone = done;
    this._fcLimitTap = tap === true;
    this._fcLimitNoPin = np;
    if (tap === true && this.fcShaped()) {
      // (straight to the rate, MAX PER SECOND, for a card that waits for its limit, 26j-card-wheel.js `fcLimitAmount`: no first step)
      this.fcLimitAmount();
      return;
    }
    this.blockedCard('fc-limit-warn', np ? {
      tone: 'warn', title: 'SET NO PIN MAXIMUM',
      // (from 1.21 the allowance is refilled each time the PIN is entered on the card, not by the day)
      /* (2.3, a card that keeps a no-PIN window of its own, `noPinDay`: the owner's proof ends the window whatever its switch, so it is
       * this phone that fills it again, and a PIN typed for a payment does not; the clock alone never does) */
      reason: (this.state.fc && this.state.fc.noPinDay
        ? 'A \u201cNo PIN\u201d limit is how much this card can pay by tap alone before it asks for your PIN. It counts from its first payment without the PIN.\n\n'
          + 'Once it\u2019s used up, the card says LIMIT REACHED and asks for the PIN, and a payment with the PIN goes through. A PIN typed for a payment doesn\u2019t fill it again. It fills again when the card is next held to this phone.\n\n'
        : this.state.fc && this.state.fc.pinFirst
        ? 'A \u201cNo PIN\u201d limit is how much this card can pay by tap alone before it asks for your PIN.\n\n'
          + 'Once it\u2019s used up, the card says LIMIT REACHED and asks for the PIN. It fills again when the card next visits your phone.\n\n'
        : 'A \u201cNo PIN\u201d limit is the most this card will pay in one day without requiring your PIN.\n\n'
          + 'Once you reach your limit, the PIN is asked for every payment until the next day.\n\n')
        + 'Only this phone, or a phone restored from its seed phrase, can change or remove the limit.',
      retry: 'CONTINUE', go: () => this.fcLimitAmount(),
      shut: { label: 'CANCEL', tap: () => { this._fcLimitDone = null; } },
    } : {
      tone: 'warn', title: 'SET PER TAP LIMIT',
      reason: 'A per tap limit is the most this card pays in one tap straight away, when it pays exactly. A payment that makes change holds the card 3 seconds; one over the limit, 3 seconds for every limit\u2019s worth of what leaves the card. Lift the card and the payment stops, with nothing taken.\n\n'
        + 'Only this phone, or a phone restored from its seed phrase, can change or remove the limit.\n\n'
        + 'If you lose the seed phrase for this Foxy app, the PIN and the limits on this card can never be changed.\n\n'
        + 'Do you wish to continue?',
      retry: 'CONTINUE', go: () => this.fcLimitAmount(),
      shut: { label: 'CANCEL', tap: () => { this._fcLimitDone = null; } },
    });
  }

  /* What the keypad asks, for whichever limit is being set (23-render-home-and-amount.js). */
  fcLimitQuestion() {
    // (from 1.21 the allowance is filled again by the PIN, not by the day)
    if (this._fcLimitNoPin) {
      // (1.25: a 24-hour total of its own, `noPinDay`)
      if (this.state.fc && this.state.fc.noPinDay) return 'What is the most this card should pay in 24 hours without asking for your PIN?';
      return (this.state.fc && this.state.fc.pinFirst) ? 'What\u2019s the most this card should pay in total before asking for a PIN?'
        : 'What is the most this card should pay in a day without its PIN?';
    }
    // (a card that waits for its limit: the figure typed is a rate, 26j-card-wheel.js)
    if (this.fcPacedNow && this.fcPacedNow()) return 'What is the most this card should pay each second?';
    return 'What is the most this card should pay in one tap straight away?';
  }

  /* What the no PIN limit's confirmation says of NO PIN AMOUNT, the figure on one payment chosen before it (26j-card-wheel.js,
   * `fcLimitTxNext`): this phone asks for the PIN above it, and the card does not know it. '' where none was chosen. */
  /* (kept on this phone alone: not on the card, not restored from the seed phrase, and gone when the card is reset) */
  fcLimitTxLine() {
    const t = this._fcLimitTxPick;
    if (!t || !(t.n > 0)) return '';
    return ' This phone alone asks for the PIN above ' + (t.unit === 'usd' ? this.fcPrice(t.n, 'usd') : t.usd > 0 ? '$' + this.usd(t.usd) : this.fcSats(t.n))
      + '; a phone restored from the seed phrase, or any other phone, does not.';
  }

  /* After NEXT on the keypad, or NO LIMIT under it: the confirmation, over it. */
  fcLimitConfirm(sats, usd) {
    this.setState(p => ({ screen: 'fcLimitConfirm', stack: p.stack.concat([p.screen]),
                          fcLimit: { sats: Math.max(0, Math.round(Number(sats) || 0)), usd: Math.max(0, Number(usd) || 0) } }));
  }

  /* The confirmation shell's contents (confirmSpec). */
  fcLimitSpec() {
    const sats = ((this.state.fcLimit || {}).sats) || 0;
    /* A dollar card's limit is cents, said as the dollars they are, with nothing under them: no price is in it, and it is
     * never kept at anything (`fcLimitRun`). */
    // (a card of 1.23: in the unit it was typed in, `fcLimitUnit`)
    const U = this.fcLimitUnit();
    const fig = (n) => (U === 'usd' ? { main: this.fcSats(n, 'usd'), sub: '' } : this.money(n));
    const secondary = { label: 'CANCEL', go: () => this.fcLimitCancel() };
    if (this._fcLimitNoPin) {
      return !(sats > 0) ? {
        title: 'CONFIRMATION', amountLabel: 'YOU ARE REMOVING THIS CARD\u2019S NO PIN MAXIMUM.',
        amount: 'NO LIMIT', amountSub: '', rows: [],
        warn: 'Every payment will ask for the PIN.',
        secondary, cta: 'CONFIRM', ctaTone: 'go',
        go: () => this.fcLimitConfirmed(),
      } : {
        title: 'CONFIRMATION', amountLabel: 'YOU ARE APPLYING A NO PIN MAXIMUM OF:',
        amount: fig(sats).main, amountSub: fig(sats).sub, rows: [],
        // (from 1.21 the PIN fills the allowance again, and no day does)
        warn: ((this.state.fc && this.state.fc.noPinDay) ? 'This card will pay up to this much in 24 hours without its PIN; the 24 hours end early when the card is held to this phone, not when the PIN is entered. '
          : (this.state.fc && this.state.fc.pinFirst) ? 'This card will pay up to this much without its PIN, until it next visits your phone. '
          : 'This card will pay up to this much a day without its PIN. ') + 'Over it, the PIN is asked for the whole payment. '
          + (((this.state.fcLimit || {}).usd > 0) ? 'It is kept at this many dollars: this phone sets the card again when the price has moved. ' : '')
          + 'Only this phone, or a phone restored from its seed phrase, can change or remove it.'
          + this.fcLimitTxLine(),
        secondary, cta: 'CONFIRM', ctaTone: 'go',
        go: () => this.fcLimitConfirmed(),
      };
    }
    /* A card that waits for its limit: the limit said as the rate it makes (26j-card-wheel.js, `fcSpeedText`), and the limit itself in the
     * words under it. */
    if (this.fcPacedNow && this.fcPacedNow()) {
      const usd = ((this.state.fcLimit || {}).usd) || 0;
      const fc = this.state.fc;
      const L = U === 'usd' ? this.fcSats(sats, 'usd') : usd > 0 ? '$ ' + this.usd(usd) : fig(sats).main;
      return !(sats > 0) ? {
        title: 'CONFIRMATION', amountLabel: 'YOU ARE REMOVING THIS CARD\u2019S PER SECOND LIMIT.',
        amount: 'NO LIMIT', amountSub: '', rows: [],
        warn: 'One tap will be able to pay as much as the card holds straight away.',
        secondary, cta: 'CONFIRM', ctaTone: 'go',
        go: () => this.fcLimitConfirmed(),
      } : {
        title: 'CONFIRMATION', amountLabel: 'YOU ARE APPLYING A PER SECOND LIMIT OF:',
        amount: this.fcSpeedText(sats, U, usd) + ' / sec', amountSub: '', rows: [],
        warn: 'This card pays up to ' + L + ' straight away, change or no change. Over it, the card has to be held about ' + this.fcHoldSecs(2) + ' seconds, and ' + (this.fcHoldSecs(3) - this.fcHoldSecs(2)) + (this.fcHoldSecs(3) - this.fcHoldSecs(2) === 1 ? ' second' : ' seconds') + ' more for every ' + L + ' beyond that. '
          + (usd > 0 ? 'It is kept at this many dollars: this phone sets the card again when the price has moved. ' : '')
          + (this.fcAbove(this._fcCard, sats, U, true) > 0 ? 'It holds ' + this.fcPrice(this.fcAbove(this._fcCard, sats, U, true), (fc && fc.unit) || U) + ' in pieces larger than that: with your PIN they are recut under the new limit, in two taps of the card. ' : '')
          + this.fcAboveKept(this._fcCard, sats, U)
          + 'Only this phone, or a phone restored from its seed phrase, can change or remove it.',
        secondary, cta: 'CONFIRM', ctaTone: 'go',
        go: () => this.fcLimitConfirmed(),
      };
    }
    return !(sats > 0) ? {
      title: 'CONFIRMATION', amountLabel: 'YOU ARE REMOVING THIS CARD\u2019S PER TAP LIMIT.',
      amount: 'NO LIMIT', amountSub: '', rows: [],
      warn: 'One tap will be able to pay as much as the card holds straight away.',
      secondary, cta: 'CONFIRM', ctaTone: 'go',
      go: () => this.fcLimitConfirmed(),
    } : {
      title: 'CONFIRMATION', amountLabel: 'YOU ARE APPLYING A PER TAP LIMIT OF:',
      amount: fig(sats).main, amountSub: fig(sats).sub, rows: [],
      warn: (this.fcShaped()
        ? 'This card will pay up to this straight away, change or no change. Over it, the card has to be held about ' + this.fcHoldSecs(2) + ' seconds, and ' + (this.fcHoldSecs(3) - this.fcHoldSecs(2)) + (this.fcHoldSecs(3) - this.fcHoldSecs(2) === 1 ? ' second' : ' seconds') + ' more for every limit\u2019s worth beyond that. '
        : 'This card will pay up to this straight away when it pays exactly. With change, or over the limit, it has to be held 3 seconds for every limit\u2019s worth. ')
        + (((this.state.fcLimit || {}).usd > 0) ? 'It is kept at this many dollars: this phone sets the card again when the price has moved. ' : '')
        + (this.fcAbove(this._fcCard, sats, U, true) > 0 ? 'It holds ' + this.fcPrice(this.fcAbove(this._fcCard, sats, U, true), (this.state.fc && this.state.fc.unit) || U) + ' in pieces larger than that: with your PIN they are recut under the new limit, in two taps of the card. ' : '')
        + this.fcAboveKept(this._fcCard, sats, U)
        + 'Only this phone, or a phone restored from its seed phrase, can change or remove it.',
      secondary, cta: 'CONFIRM', ctaTone: 'go',
      go: () => this.fcLimitConfirmed(),
    };
  }

  /* Off the confirmation and the keypad and MAX PER SECOND under it, to where the flow began. */
  fcLimitLeave() {
    this.setState(p => {
      const LEAVE = ['fcLimitConfirm', 'amount', 'fcSpeed'];
      let screen = p.screen, at = 0;
      while (LEAVE.indexOf(screen) >= 0) { at += 1; screen = p.stack.length >= at ? p.stack[p.stack.length - at] : 'flashcard'; }
      return at ? { screen, stack: p.stack.slice(0, Math.max(0, p.stack.length - at)), fcLimit: null, fcSpeed: null, flow: 'receive', amount: '', unit: 'USD' } : { fcLimit: null };
    });
  }

  fcLimitCancel() {
    this._fcLimitDone = null;
    this._fcLimitTxPick = null;
    this.fcLimitLeave();
  }

  fcLimitConfirmed() {
    const sats = ((this.state.fcLimit || {}).sats) || 0;
    const usd = ((this.state.fcLimit || {}).usd) || 0;
    const done = this._fcLimitDone;
    this._fcLimitDone = null;
    this.fcLimitLeave();
    /* A limit on one tap, lower than pieces the card holds: with the PIN the
     * card's money is recut under it in the same tap (the wallet's
     * cardSetLimit), so the PIN is asked first. Zero is a choice: NO LIMIT. */
    if (done && this._fcLimitTap && sats > 0 && this.fcAbove(this._fcCard, sats, this.fcLimitUnit(), true) > 0) {
      this.fcPinOr({ title: 'CARD PIN', subtitle: 'To recut its money under the new limit' }, (pin) => done(sats, usd, pin));
      return;
    }
    if (done) done(sats, usd);
  }

  /* A card that holds both currencies is not recut under a new limit on one payment (the wallet's `cardSetLimit` skips it: taking its
   * money off would take both and put back one). What it holds in pieces larger than the limit, in each currency, is said as it is:
   * they stay, and a till holds the card longer for them. '' for any other card, or none above. */
  fcAboveKept(card, limit, unit) {
    const W = this.fcW ? this.fcW() : null;
    if (!card || !card.info || !(card.info.cents || card.info.units) || !W || !W.cardBoth || !W.cardBoth(card) || !W.cardInUnit) return '';
    const each = ['usd', 'sat'].map((u) => ({ u, n: this.fcAbove(W.cardInUnit(card, u), limit, unit) })).filter((x) => x.n > 0);
    if (!each.length) return '';
    return 'It holds ' + each.map((x) => this.fcBoth(x.n, x.u)).join(' and ') + ' in pieces larger than that. On a card that holds both currencies they are not recut: they stay as they are, and a till holds the card longer to pay with them. ';
  }

  /* What a card holds in pieces larger than `limit`: the pieces a till holds
   * longer for. Only a card cut deep is cut to a limit; 0 for any other. */
  /* (A card that keeps units, every card of 2.3: `limit` is in the card's own unit, and the pieces of that unit alone are weighed against
   * it (the wallet's `cardAboveFor`); a card that counted in cents weighs each piece in cents at its rate. `recut`: for the promise that
   * the pieces are recut under a new limit, which a card of both currencies is not: 0 for it.) */
  fcAbove(card, limit, unit, recut) {
    if (!card || !card.info || !card.info.wide || !card.info.many || !(limit > 0)) return 0;
    const W = this.fcW ? this.fcW() : null;
    if ((card.info.cents || card.info.units) && W && W.cardAboveFor) {
      if (recut && W.cardBoth && W.cardBoth(card)) return 0;
      return W.cardAboveFor(card, limit, unit || '', (this.px && this.px()) || 0);
    }
    return (card.pieces || []).reduce((n, x) => (Number(x.amount) > limit ? n + Number(x.amount) : n), 0);
  }

  /* ---- the card's own log -----------------------------------------------------
   *
   * Kept by the card and written by nothing else: every tap in which it signed
   * for anything, or refused to because a limit was reached (08a-flashcard.js,
   * `cardLogOf`). The card cannot know a price, so it cannot say a payment was
   * too much; it says what it signed for and when, and the person judges. What
   * it can say by itself is that a terminal asked for more than its limit
   * three times or more inside ten seconds, which a terminal that keeps to the
   * limits never does once: that tap is marked. */
  fcLogCard() {
    const fc = this.state.fc || {};
    const W = this.fcW();
    const log = fc.log;
    if (!log || !log.last) return;
    /* The card's counts are its own, of no unit (they keep their sats names), and in the unit of the card's money
     * (`log.unit`): a dollar card's are cents, said as the dollars they are, with no price in them. */
    const U = (log.unit === 'usd' || fc.unit === 'usd') ? 'usd' : 'sat';
    /* A card of software 1.15 and on cannot be told a false time: its clock is block headers, which no one can make for a time
     * that has not come, so nothing here speaks of one (`fc.headers`). A mark the card counted that this phone cannot find in
     * its eight taps is, for such a card, a run of refusals that has left the ring. */
    const blocks = !!fc.headers;
    const refusals = log.last.some((x) => x.tamper) || (blocks && !!log.since && log.since.tampers > 0);
    const counted = !blocks && !log.last.some((x) => x.tamper) && !!log.since && log.since.tampers > 0;
    const clock = !blocks && (log.last.some((x) => x.clock) || fc.clockAhead > 0 || counted);
    const marked = refusals || clock;
    const n = (count, one, many) => count + ' ' + (count === 1 ? one : many);
    /* When a tap was. A card of 1.15 and on writes the time its terminal told it beside the time in the newest block header it
     * had: the phone's own, to the second, with the block's beside it. A card before it has the one time, its own clock. */
    const when = (x) => {
      if (!blocks) return this.fcWhen(x.time);
      const block = x.time > 0 ? 'block ' + this.fcWhen(x.time) : 'no block yet';
      return x.told > 0 ? this.fcWhen(x.told) + ' (' + block + ')' : block;
    };
    // in dollars, at the price now: the card keeps sats and knows no price
    const line = (x) => {
      const said = [];
      const put = x.loaded > 0 || x.loads > 0;
      // (software 1.23: each entry is of one currency, which the card says, bit 5 of its flags: its figures are in that one)
      const XU = (x.unit === 'usd' || x.unit === 'sat') ? x.unit : U;
      /* An opening of the card's own change given up in the tap (software 1.22, bit 4 of its flags): a line of its own, after the
       * tap's other line where it had anything else. */
      const gaveUp = x.letGo ? when(x) + ': change owed to the card given up' : '';
      if (gaveUp && !(x.sats > 0 || x.pieces > 0 || put || x.refused || x.noPin || x.waited || x.tamper || x.clock)) return gaveUp;
      // what it signed for (which is the pieces, and may be more than the price), unless the tap only put money on
      if (x.sats > 0 || x.pieces > 0 || !put) said.push(this.fcPrice(x.sats, XU) + (x.pieces ? ', ' + n(x.pieces, 'piece', 'pieces') : ''));
      if (put) said.push(this.fcPrice(x.loaded, XU) + ' put on');
      if (x.noPin) said.push('no PIN');
      if (x.waited) said.push('over the per tap limit');
      if (x.refused) said.push(x.refused + ' refused');
      return when(x) + ': ' + said.join(', ')
        + (x.tamper ? ' — TAMPER' : '') + (x.clock ? ' — TOLD A FALSE TIME' : '') + (gaveUp ? '\n' + gaveUp : '');
    };
    const since = (log.since && (log.since.taps > 0 || log.since.refused > 0))
      ? 'Since this phone last looked: ' + n(log.since.taps, 'tap', 'taps') + ', ' + this.fcPrice(log.since.sats, U) + ' signed for'
        + (log.since.refused > 0 ? ', ' + log.since.refused + ' refused' : '') + '.\n\n'
      : '';
    const ahead = fc.clockAhead > 0
      ? 'This card’s clock is ' + this.fcSpan(fc.clockAhead) + ' ahead of this phone’s: it has been told a time that had not come.\n\n'
      : '';
    // a guest's view (software 1.22) is kept nowhere on this phone: what the card says, and nothing to copy
    const guest = !!fc.guestRead;
    /* Pieces the mint had already spent, let go of by WITHDRAW ALL or RESET (the wallet's `cardSpentLetGo`): the card wrote each as a payment
     * in this log and its receipts, and no money moved. Said once, with how many, for the receipts this phone kept. */
    const letGo = (!guest && fc.receipts && W && W.cardSpentLetGo) ? (() => {
      const mine = new Set(W.cardSpentLetGo(fc.key));
      return (fc.receipts.list || []).filter((r) => r && mine.has(String(r.hash))).length;
    })() : 0;
    const receipts = fc.receipts && fc.receipts.count > 0
      ? (guest ? '\n\nThe card has signed ' + n(fc.receipts.count, 'payment', 'payments') + '.'
        : '\n\nReceipts kept on this phone: ' + fc.receipts.list.length + ' of ' + n(fc.receipts.count, 'payment', 'payments')
          + '. Each names the swap its money went into, which can be matched to the wallet that took it.'
          + (letGo ? ' ' + (letGo === 1 ? 'One of them went into no swap: it is' : letGo + ' of them went into no swap: they are')
            + ' spent pieces let go, which the mint had already spent. The card signs to let a piece go, and writes that as a payment; no money moved.' : ''))
      : '';
    this.blockedCard('fc-log', Object.assign({
      long: true,
      tone: marked ? 'warn' : 'ask', title: marked ? 'TAMPER ON THIS CARD' : 'THIS CARD’S OWN LOG',
      reason: (refusals ? 'A terminal asked this card for more than its limit allows, three times or more ' + (blocks ? 'before its clock moved on' : 'within ten seconds') + '. The card refused each time and wrote it down.\n\n' : '')
        + ((!blocks && (log.last.some((x) => x.clock) || counted)) ? 'A terminal told this card the time twice in one tap, more than two minutes apart. No phone’s clock does that.\n\n' : '')
        + (blocks ? 'This card keeps its time by Bitcoin blocks, which no terminal can set. Each tap is shown at the time the phone that tapped it told the card, with the block the card had beside it.\n\n' : '')
        + ahead
        + 'Kept by the card itself. No phone or terminal can change it.'
        + (guest ? ' Shown as a guest: nothing of it is kept on this phone.' : '') + '\n\n' + since
        + log.last.map(line).join('\n')
        + '\n\nIn all: ' + n(log.taps, 'tap', 'taps') + ', ' + this.fcPrice(log.sats, U)
        // (software 1.23: and what was signed for in its other currency, apart, never added in)
        + ((Number(log.other) > 0 && log.otherUnit) ? ' and ' + this.fcPrice(log.other, log.otherUnit === 'usd' ? 'usd' : 'sat') : '')
        + ' signed for, ' + log.refused + ' refused.'
        + ((U !== 'usd' && ((this.px && this.px()) || 0) > 0) ? '\n\nIn dollars at the price now.' : '')
        + receipts,
      shut: { label: 'CLOSE' },
    }, (receipts && !guest) ? { retry: 'COPY RECEIPTS', go: () => this.fcCopyReceipts() } : {}));
  }

  /* A length of time in words, for how far a clock is out. */
  fcSpan(seconds) {
    const s = Math.max(0, Math.round(Number(seconds) || 0));
    if (s < 5400) return Math.max(1, Math.round(s / 60)) + ' minutes';
    if (s < 172800) return Math.round(s / 3600) + ' hours';
    return Math.round(s / 86400) + ' days';
  }

  /* The card's receipts as text, for whoever has to be shown them: the card,
   * and for each payment its number, when (the card's clock, in UTC), what
   * the pieces were worth in sats, the hash of what the card signed, and the
   * first output of the swap it went into. */
  fcCopyReceipts() {
    const fc = this.state.fc || {};
    const W = this.fcW();
    const list = (W && W.cardReceipts) ? W.cardReceipts(fc.key) : [];
    if (!list.length) { this.toast('No receipts to copy.', true); return; }
    const iso = (secs) => new Date(secs * 1000).toISOString().replace('.000Z', 'Z');
    /* A card of software 1.15 and on writes two times in a receipt: the one its terminal told it (the phone's own clock, a note the
     * card trusts for nothing) and the time in the newest block header the card had (its own clock). A card before it has the one, which
     * was told it under a signature: it goes in the first column, and the second has none. */
    const blocks = list.some((r) => r.told !== undefined);
    // a dollar card's receipts count cents (the card's own figures, which name no unit)
    const col0 = (fc.unit === 'usd' || (fc.receipts && fc.receipts.unit === 'usd')) ? 'cents' : 'sats';
    /* (a card of software 1.23 says each receipt's unit, which may be either: the column is then the amount, each with its unit after it) */
    const mixed = list.some((r) => r.unit === 'usd' || r.unit === 'sat');
    const col = mixed ? 'amount (cents or sats, as said)' : col0;
    // (a receipt of spent pieces let go, the wallet's `cardSpentLetGo`: said so after it, since no swap has that output)
    const gone = new Set((W && W.cardSpentLetGo) ? W.cardSpentLetGo(fc.key) : []);
    const amt = (r) => (mixed ? r.sats + ' ' + (r.unit === 'usd' ? 'cents' : r.unit === 'sat' ? 'sats' : col0) : String(r.sats));
    const tail = (r) => (gone.has(String(r.hash)) ? ', spent pieces let go (no swap)' : '');
    const text = (blocks
      ? ['Foxy card receipts', 'card ' + fc.key, 'payment, time (UTC, as the phone that tapped it told the card), block time (UTC, the card’s clock), ' + col + ', sha256 of the message signed, first output (B_)']
        .concat(list.map((r) => '#' + r.n + ', ' + (r.told !== undefined ? (r.told > 0 ? iso(r.told) : '-') : iso(r.time)) + ', '
          + (r.told !== undefined ? (r.time > 0 ? 'block ' + iso(r.time) : '-') : '-') + ', ' + amt(r) + ', ' + r.hash + ', ' + r.out + tail(r)))
      : ['Foxy card receipts', 'card ' + fc.key, 'payment, time (UTC, by the card’s clock), ' + col + ', sha256 of the message signed, first output (B_)']
        .concat(list.map((r) => '#' + r.n + ', ' + iso(r.time) + ', ' + amt(r) + ', ' + r.hash + ', ' + r.out + tail(r))))
      .join('\n');
    const copied = this.copySecret ? this.copySecret(text) : false;
    this.toast(copied ? 'Receipts copied.' : 'Could not copy the receipts.', !copied);
  }

  /* LIMITS. */
  fcSetLimit() {
    const fc = this.state.fc;
    if (!fc) return;
    // said before anything is asked: a card with no owner has nobody to set its limit, and another phone's card is not this one's to
    if (!fc.owner) { this.fcFailed({ card: 'no-owner', message: 'This card has no owner, so its limit cannot be changed.' }); return; }
    if (fc.ownedHere === false) { this.fcFailed({ card: 'not-owner' }); return; }
    /* The limit on one payment and the no-PIN limit. This phone sets no daily limit (the card's own rule since 1.21), and says
     * nothing of one a card has. A card whose software has no limit on one tap (an older one) has none this phone sets. */
    if (!(fc.tap && fc.tap.known)) { this.fcFailed({ card: 'old-card', message: 'This card\u2019s software has no limit on one tap.' }); return; }
    // CARD LIMITS (26j-card-wheel.js): a row for each, and a second for a card that has a PIN and a software that has the no PIN limit (1.16 and on)
    this.fcLimitsOpen();
  }

  /* One tap that sets the limit with this phone's proof that it is the owner. No PIN is asked, unless the card holds
   * pieces larger than a new limit on one tap (`pin`): then its money is recut under the limit in the same tap. */
  /* `answer`: where given, what the limit's write is worked out with (`had`, the card's rate as last read). No price is asked about:
   * the rate follows this phone's price at each visit with nobody asked (08a-flashcard.js `cardVisitLimits`). */
  /* `tx`: NO PIN AMOUNT chosen with the no PIN limit ({ n, unit, usd }, 26j-card-wheel.js `fcLimitTxNext`), kept on this phone once the
   * card has taken the limit. */
  /* `pinGen`: the lock's number as `pin` was typed (`fcPinStale`; now, where not given): a TRY AGAIN after a lock asks for it again
   * (`fcPinKept`), and the taps refuse it (`fcTap`'s `pinGen`). */
  fcLimitRun(typedSats, tap, usd, pin, answer, typedTx, pinGen) {
    const W = this.fcW();
    const gen = (pinGen !== undefined && pinGen !== null) ? pinGen : this.fcPinGen();
    // TRY AGAIN: as it was, or after a lock with the PIN asked again on its pad
    const again = () => this.fcPinKept(pin, gen, (p, g) => this.fcLimitRun(typedSats, tap, usd, p, answer, typedTx, g),
      (then) => this.fcPinOr({ title: 'CARD PIN', subtitle: 'To recut its money under the new limit' }, then));
    // 'nopin': the no PIN limit (software 1.16 and on), whose dollars are kept like the limit on one tap's
    const np = tap === 'nopin';
    /* A card of software 1.23: one figure for both its currencies, kept in cents on the card, written with the rate at this phone's price;
     * typed in dollars it is those dollars exactly, typed in sats it is turned into cents at that rate (`unit`). Nothing is kept here to
     * follow the price: the rate does that. */
    const v123 = !!(this.state.fc && this.state.fc.v123);
    const lu = this.fcLimitUnit();
    // a dollar card's limit is its cents, and is kept at nothing: no dollars are sent for it (the wallet writes no pace note for one)
    const keep = v123 ? (lu === 'sat' ? usd : 0) : this.fcUnit() === 'usd' ? 0 : usd;
    /* A bitcoin card's limit typed in dollars was turned into sats at NEXT, at whatever price this phone had then, which offline is the
     * last one seen, of any age. It is worked out again here from those dollars at this phone's own price (`fcRatePrice`, none older
     * than a day), and with no such price nothing is written (`no-price`), as a card's set-up does (26j-card-wheel.js `fcSuAtPrice`).
     * NO PIN AMOUNT chosen with it (`typedTx`) the same. */
    const txUsd = typedTx && typedTx.unit !== 'usd' && Number(typedTx.usd) > 0;
    let sats = typedSats;
    let tx = typedTx;
    if (Number(keep) > 0 || txUsd) {
      const p = this.fcRatePrice ? this.fcRatePrice() : 0;
      if (!(p > 0)) {
        this.fcFailed(Object.assign(new Error('This phone has no Bitcoin price, so the card\u2019s limit was not written: the card weighs its bitcoin against the limit at a price. Get online once and try again.'), { card: 'no-price' }),
                      { again });
        return;
      }
      if (Number(keep) > 0) sats = Math.round(Number(keep) / p * 1e8);
      if (txUsd) tx = Object.assign({}, typedTx, { n: Math.round(Number(typedTx.usd) / p * 1e8) });
    }
    const more = v123 ? Object.assign({ unit: lu, price: (this.fcRatePrice ? this.fcRatePrice() : (this.px && this.px()) || 0) }, answer || {}) : { unit: lu };
    /* (a per tap limit on a card with pieces larger than it: its money is recut under it in the same tap, under its limits lifted, as the
     * wallet's `cardSetLimit` does it: with the PIN or on a card that has none, a card of the deep drawer, not one that holds both currencies) */
    const fcL = this.state.fc;
    const recut = !np && !!tap && sats > 0 && !!fcL && (!!pin || fcL.pin === 'none') && !fcL.both
      && this.fcAbove(this._fcCard, sats, this.fcLimitUnit(), true) > 0;
    // NO LIMIT (none typed): the yes names it, and the phone says so in its own words
    const fig = np ? 'noPin' : tap ? 'tap' : 'day';
    /* The number the card will be written with, worked out here as the tap will (the wallet's `cardLimitFigure`): the yes carries it, the
     * phone's alert says it, and the phone signs that number and no other. A card of 1.23 in sats: at this phone's price, else at the
     * card's own rate as last read, or as the rate guard just said it (`answer.had`). */
    const card0 = (this._fcCard && fcL && this._fcCard.key === fcL.key) ? this._fcCard : null;
    const had = (answer && Number(answer.had) > 0) ? Number(answer.had) : (card0 && card0.info && card0.info.rateSaid ? Number(card0.info.rate) || 0 : 0);
    let figure;
    try {
      figure = W.cardLimitFigure(Object.assign({ v123, cardUnit: fcL && fcL.unit, sats, usd: keep, had }, more));
    } catch (e) {
      this.fcFailed(e, { again });
      return;
    }
    // (a card of 1.23: and the rate written with it, which the phone's alert says in dollars for one bitcoin)
    // (a re-cut takes all of the card off: the mint's word on its pieces first, with no card held; M3)
    (recut ? this.fcWordFirst() : Promise.resolve()).then(() => this.fcApprove(Object.assign({ label: 'set-limit', figures: [fig], numbers: { [fig]: figure.n }, unit: figure.unit }, figure.n > 0 ? {} : { off: [fig] },
                                 v123 && figure.rate > 0 ? { rate: figure.rate } : {}, recut ? { lift: true } : {}))).then(() => this.fcTap({ flow: 'limit', pinGen: pin ? gen : undefined }, (link, on, progress) => {
      on('writing');
      return W.cardSetLimit(link, Object.assign(np ? { sats, noPin: true, usd: keep, on, progress } : { sats, tap: !!tap, usd: (tap || v123) ? keep : 0, pin, on, progress }, more,
                                                fcL && fcL.key ? { only: fcL.key } : {}));
    }))
      .then((card) => {
        if (np && tx) this.fcNoPinTxKeep(card && card.key, { noPinTx: tx.n, noPinTxUnit: tx.unit, noPinTxUsd: tx.usd });
        this.fcShow(card);
        this.haptic && this.haptic('success');
        /* A re-cut is two taps (M3): the limit set and the money taken off in the first, the pieces cut under it made with the card let go,
         * and the second, its sheet up by itself, puts them on (NOT ON THE CARD YET where it is cancelled, `fcNotYet`). */
        const owedNow = (card && card.recut === 'owed') ? (card.owed || []).reduce((n, x) => n + (Math.round(Number(String(x.amount))) || 0), 0) : 0;
        this.toast((np ? 'No PIN maximum ' : (this.fcPacedNow && this.fcPacedNow()) ? 'Per second limit ' : 'Per tap limit ') + (sats > 0 ? 'set.' : 'removed.')
          + (owedNow > 0 ? ' Tap the card again to put its money back on, recut under it.' : ''));
        if (owedNow > 0) {
          const key = card.key;
          const unit = card.record && card.record.unit === 'usd' ? { unit: 'usd' } : {};
          this.fcWriteRun(pin || '', Object.assign({ notYet: true, only: key, sats: owedNow, pinGen: gen }, (card.write && card.write.owner) ? { owner: true } : {}, unit));
        }
      }, (e) => {
        if (e && e.withdrew > 0 && e.limitSet) {
          this.refreshBalance();
          this.loadHistory();
          this.fcOffNotOn(e, pin, fcL && fcL.key, gen);
          return;
        }
        this.fcFailed(e, { again,
                           // (a wrong PIN for the recut: the pad again, not the same PIN)
                           pinAgain: pin ? () => this.fcPinOr({ title: 'CARD PIN', subtitle: 'To recut its money under the new limit' }, (p2) => this.fcLimitRun(typedSats, tap, usd, p2, answer, typedTx)) : undefined });
      });
  }

  /* ---- SWAP between a card's two balances (software 1.23) ------------------------------------------------------------
   *
   * The card cannot reach a mint, and a swap between dollars and bitcoin is the mint's, which takes longer than a card is held. So it is
   * this phone's own SWAP (26i-swap.js) with the card at each end: the amount on SET AMOUNT is what arrives, the swap's own
   * confirmation (RECEIVING, FEE, SPENDING, the mint's rate), then
   *
   *   tap 1, the PIN    what the swap spends, its fee with it, taken off the card in that currency, as WITHDRAW takes it;
   *   no card           the swap at the mint, on this phone, at the rate shown while it holds (a new one for what came off where not);
   *   tap 2             what arrived put on the card in the other currency, as ADD FUNDS puts it on, under the PIN and the design's say.
   *
   * Cut short anywhere, the money is in this phone, in whichever currency it was then, and the screen offers to put it on the card or
   * leave it. Only the card's owner's phone swaps. */
  fcSwap() {
    const fc = this.state.fc;
    if (!fc || !fc.v123 || !fc.bal) return;
    if (!this.fcReady('Swapping')) return;
    if (fc.ownedHere === false) { this.fcFailed({ card: 'not-owner' }); return; }
    if (!this.twoUnitsOn || !this.twoUnitsOn()) { this.toast('This mint issues only bitcoin, so there is nothing to swap with.', true); return; }
    const from = fc.bal.usd > 0 || !(fc.bal.sat > 0) ? 'usd' : 'sat';
    if (!(fc.bal[from] > 0)) { this.toast('There is nothing on this card to swap.', true); return; }
    this._swapCard = { key: fc.key, bal: { usd: fc.bal.usd, sat: fc.bal.sat } };
    console.log('[foxy] card: SWAP opened on the card, from ' + this.unitWord(from).toLowerCase());
    // as home's SWAP opens (26i-swap.js, `goSwap`), from the card's balances
    this._swapAhead = null;
    this._swapShortFor = null;
    this._swapProbed = {};
    this._swapProbeWanted = null;
    clearTimeout(this._swapTypedT);
    this._swapTypedT = null;
    this.setState(p => ({
      screen: 'swap', stack: p.stack.concat([p.screen]),
      swapFrom: from, swapTo: from === 'usd' ? 'sat' : 'usd',
      swapQuote: null, swapNewRate: false, swapAmount: 0, swapAll: false,
      swapErr: '', swapErrAmount: false, swapQuoting: false, swapBusy: false, swapResult: null,
      swapRequotes: 0, swapLapsed: false, swapProbing: false,
    }));
    this.swapProbe(from);
  }

  // SWAP pressed on the confirmation of a card's swap (26i-swap.js, `swapGo`): the PIN, then the first tap
  fcSwapGo(q) {
    const W = this.fcW();
    const sc = this._swapCard;
    const { from, to } = this.swapUnits();
    if (!W || !sc || !q) return;
    if (this.moneyBusy && this.moneyBusy()) { this.toast('Something else is moving money right now. Try again in a moment.', true); return; }
    // all that can leave: the quote and the fee on the pieces it is paid with (`spend`), or the melt is refused for want of that fee
    const total = Math.round(Number(q.spend) || Number(q.total) || 0);
    this.fcPinOr({
      title: 'CARD PIN',
      subtitle: 'To take ' + this.fcBoth(total, from) + ' off the card for the swap. Then tap the card again to put on what the swap brings.',
      cta: 'TAKE ' + this.fcPrice(total, from) + ' OFF',
    }, (pin) => {
      // (the lock's number as the PIN was typed: the swap's later taps and TAP CARDs go by it, `fcSwapOn`)
      const gen = this.fcPinGen();
      this.setState({ swapBusy: true, swapErr: '', swapErrAmount: false });
      let took = 0, seen = null;
      this.fcApprove({ label: 'set-limit', lift: true, card: sc.key }).then(() => this.fcTap({ flow: 'swap', amount: this.stageMoney(total, from), warm: true, pinGen: pin ? gen : undefined },
                 (link, on, progress) => W.cardWithdraw(link, { pin, sats: total, unit: from, on, progress, only: sc.key })))
        .then((r) => {
          took = this.fcAmt(r);
          // (the card as this tap left it, its pieces signed away taken off: what the swap's pieces are cut for, with no second read, `fcSwapOn`)
          seen = (r && r.card && r.card.key === sc.key) ? r.card : null;
          if (r && r.hash) this.txIsNew(r.hash);
          this.refreshBalance();
          // the swap at the mint, with no card: at the rate shown while it holds, a new one for what came off where not
          const fresh = Number(q.expiresAt) - Date.now() > (this.SWAP_MARGIN_MS || 15000);
          this.showMelt('Swapping ' + this.unitWord(from).toLowerCase() + ' into ' + this.unitWord(to).toLowerCase() + '\u2026', 120000);
          /* the card the swap is for (`opts.card`, kept on the quote and the swap's records); the swap's own rows are this phone's and
           * name no card: in the card's history it is the two taps. The quote the swap screen asked is marked here, a new one is asked with it. */
          if (fresh) q.card = sc.key;
          // a new one asked as the figure was typed (`mode` on `asked`), so what arrives is still that figure
          /* What the swap spends is held to what came off the card (CRD-H8): a quote asked again that would spend more is asked once more
           * for what came off, and one still over is not run (what came off is in this phone, NOT SWAPPED puts it back). */
          const spends = (x) => Math.round(Number(x && (x.spend || x.total)) || 0);
          const capped = (x) => {
            if (spends(x) <= took) return x;
            console.log('[foxy] card: the swap asked again would spend ' + spends(x) + ', more than the ' + took + ' that came off; asked for what came off');
            return W.swapQuote(from, to, took, { card: sc.key }).then((x2) => {
              if (spends(x2) <= took) return x2;
              const over = /** @type {any} */ (new Error('The swap now costs more than came off the card. Nothing was swapped.'));
              over.swapOver = true;
              throw over;
            });
          };
          const again = () => (q.mode ? W.swapQuote(from, to, q.asked, { card: sc.key, [q.mode]: true }) : W.swapQuote(from, to, took, { card: sc.key })).then(capped);
          this._swapRun = (fresh ? Promise.resolve(q) : again()).then((q2) => W.swapRun(q2, (stage) => console.log('[foxy] card: swap ' + stage)));
          return this._swapRun.then((sw) => { this._swapRun = null; return sw; }, (e) => { this._swapRun = null; throw e; });
        })
        .then((sw) => {
          this.hideMelt();
          this.refreshBalance();
          this.loadHistory();
          this.setState({ swapBusy: false, swapQuote: null });
          if (sw && sw.state === 'pending') { this.fcSwapPending(sw, took, from); return; }
          if (!(sw && sw.state === 'done')) { this.fcSwapBack(took, from, pin, sc.key, seen, gen); return; }
          /* (what the mint's fee reserve did not use came back to this phone in the currency that left: it goes back on the card in the
           * same tap, `back`) */
          const left = Math.max(0, took - Math.round(Number(sw.from && sw.from.amount) || 0));
          this.fcSwapOn(Math.round(Number(sw.to && sw.to.amount) || 0), to, pin, sw, left > 0 ? { amount: left, unit: from } : null, sc.key, seen, gen);
        }, (e) => {
          this.hideMelt();
          this.setState({ swapBusy: false });
          // (a tap cut short after part came off: that part is in this phone, and is put back or kept as any that came off, CRD-H8)
          if (!(took > 0) && e && e.card === 'partial' && this.fcAmt(e) > 0) {
            took = this.fcAmt(e);
            if (e.hash) this.txIsNew(e.hash);
            this.refreshBalance();
          }
          // nothing came off the card: said as any card's refusal is, and the confirmation stays
          if (!(took > 0)) { this.fcFailed(e, { taken: true, again: () => this.fcSwapGo(q) }); return; }
          this.fcSwapBack(took, from, pin, sc.key, seen, gen);
        });
    });
  }

  /* The swap's first half made and the second not answered: back on the card's screen, not home, with what came off the card
   * (`took`, which the card signed away) taken from its figures, since the card is not read again here; the card over it says
   * where the swap stands (26i-swap.js, `swapPendingCard`). The sweeps finish the swap when the mint answers: what it brings
   * lands in this phone, in the other currency, and ADD FUNDS puts it on the card; a swap the mint never made leaves what
   * came off in this phone, in the currency it left in. */
  fcSwapPending(sw, took, unit) {
    const sc = this._swapCard;
    this._swapCard = null;
    this._preSettle = null;
    const fc = this.state.fc;
    const off = Math.max(0, Math.round(Number(took) || 0));
    const next = (fc && sc && fc.key === sc.key && off > 0) ? Object.assign({}, fc, {
      balance: fc.unit === unit ? Math.max(0, (Number(fc.balance) || 0) - off) : fc.balance,
      bal: fc.bal ? Object.assign({}, fc.bal, { [unit]: Math.max(0, (Number(fc.bal[unit]) || 0) - off) }) : fc.bal,
    }) : fc;
    this.setState({ screen: 'flashcard', stack: [], fc: next, swapResult: null });
    this.swapPendingCard(sw, { card: true });
  }

  // the swap was not made: what came off the card is in this phone, in the currency it left in, to put back or keep
  // (`key`: the card it came off, which PUT IT BACK puts it on and no other)
  fcSwapBack(took, unit, pin, key, seen, pinGen) {
    this._swapCard = null;
    this.setState({ screen: 'flashcard', stack: [] });
    this.haptic && this.haptic('warning');
    this.blockedCard('fc-swap-back', {
      tone: 'warn', title: 'NOT SWAPPED',
      reason: this.fcBoth(took, unit) + ' came off the card and is in this phone. Put it back on the card, or leave it in this phone.',
      retry: 'PUT IT BACK', go: () => this.fcSwapOn(took, unit, pin, null, null, key, seen, pinGen),
      shut: { label: 'LEAVE IT', pill: true },
    });
  }

  // the second tap: what the swap brought (or what came off, put back) onto the card, in its currency
  /* `back`: what the mint's fee reserve did not use, { amount, unit } in the currency that left, put back on in the same tap; where it
   * cannot be made for the card it stays in this phone, and the swap's end says so. */
  /* `key`: the card the swap is for (the one whose first tap it took from). The pieces are made for it alone (`cardPrepare`'s `only`), and
   * the write is held to it: another card at the reader is refused before anything is written to it (`wrong-card`, `cardWrite`'s `only`),
   * nothing is owed to that card, and the screen asks for the right card again. */
  /* The card is never held while the mint is asked (the keeper's rule of 2026-11-21): the pieces are made first, with no card held, for the
   * card as the swap's first tap left it (`seen`), locked to the keys of the load's date as this phone holds them (the owner's c, or the
   * card's word in that tap); then one tap writes them, under the PIN, taking the first tap's proof of the card (`only`). With no such read
   * (PUT IT BACK after a swap not made, a phone that must ask the card its keys), a tap reads the card and asks its keys under the PIN
   * first, and lets it go (`fcSwapRead`). */
  /* `pinGen`: the lock's number as `pin` was typed (now, where not given). A lock since, and the PIN is asked again on the pad before
   * anything is made or tapped, never sent (b30/card-pin-till, the review's follow-up). */
  fcSwapOn(amount, unit, pin, sw, back, key, seen, pinGen) {
    const W = this.fcW();
    if (!W || !(amount > 0)) return;
    const gen = (pinGen !== undefined && pinGen !== null) ? pinGen : this.fcPinGen();
    if (this.fcPinOld(pin, gen)) {
      this.fcPinKept(pin, gen, (p, g) => this.fcSwapOn(amount, unit, p, sw, back, key, seen, g),
        (then) => this.fcPinOr({ title: 'CARD PIN', subtitle: 'To put ' + this.fcBoth(amount, unit) + ' on the card.', cta: 'TAP CARD' }, then));
      return;
    }
    const only = key || undefined;
    // (nothing of an earlier swap's card is kept for this one's SWAPPED, 26i-swap.js `swapDoneClose`)
    this._fcSwapWrote = null;
    let backOn = 0;
    const make = (card) => W.cardPrepare(card, amount, { unit, only }).then((m) => {
      if (m && m.hash) this.txIsNew(m.hash);
      if (!(back && back.amount > 0)) return m;
      return W.cardPrepare(card, back.amount, { unit: back.unit, only }).then((b) => {
        backOn = back.amount;
        if (b && b.hash) this.txIsNew(b.hash);
        return m;
      }, (eB) => { console.warn('[foxy] card: the swap fee’s unused part stays in this phone:', (eB && eB.message) || eB); return m; });
    });
    if (this.showMelt) this.showMelt('Making ' + this.fcBoth(amount, unit) + ' for this card. Tap the card once more to finish.', 0);
    const ready = (seen && seen.key === key && W.cardLoadKeysKnown)
      ? Promise.resolve().then(() => W.cardLoadKeysKnown(seen)).then((yes) => (yes ? seen : this.fcSwapRead(pin, key, gen)), () => this.fcSwapRead(pin, key, gen))
      : this.fcSwapRead(pin, key, gen);
    ready.then((card) => {
      if (this.showMelt) this.showMelt('Making ' + this.fcBoth(amount, unit) + ' for this card. Tap the card once more to finish.', 0);
      return make(card);
    }).then(() => {
      if (this.hideMelt) this.hideMelt();
      this.fcSwapWrite(amount, unit, pin, sw, back, key, () => backOn, gen);
    }, (e) => {
      if (this.hideMelt) this.hideMelt();
      this.refreshBalance();
      this.loadHistory();
      this.haptic && this.haptic('warning');
      // nothing made for the card: what the swap brought is in this phone
      this.blockedCard('fc-swap-left', {
        tone: 'warn', title: sw ? 'SWAPPED, NOT ON THE CARD' : 'NOT ON THE CARD',
        reason: this.fcBoth(amount, unit) + ' is in this phone. Tap the card to put it on, or leave it in this phone.'
          + ((e && e.message) ? ' ' + String(e.message) : ''),
        retry: 'TAP CARD', go: () => this.fcSwapOn(amount, unit, pin, sw, back, key, null, gen),
        shut: { label: 'LEAVE IT', pill: true, tap: () => { this._swapCard = null; } },
      });
    });
  }

  /* A tap that reads the swap's card and asks its keys for the load's date under its PIN (`cardKeysAsk`: nothing asked of the card where this
   * phone holds them), held to that card (`wrong-card`), and lets it go. Resolves the card as read. */
  fcSwapRead(pin, key, pinGen) {
    const W = this.fcW();
    if (this.hideMelt) this.hideMelt();
    return this.fcTap({ flow: 'swap', pinGen: pin ? pinGen : undefined }, (link, on) => {
      on('reading');
      return W.cardLook(link, { short: true }).then((card) => {
        if (key && card.key !== key) {
          const e = /** @type {any} */ (new Error('That is not the card on the screen. Nothing was put on it.'));
          e.card = 'wrong-card';
          throw e;
        }
        return (pin && W.cardKeysAsk ? W.cardKeysAsk(link, card, pin, { only: key }) : Promise.resolve()).then(() => card);
      });
    });
  }

  /* The swap's write: one tap, the pieces made for the card (`key`) under its PIN. Another card held up: nothing written to it, A DIFFERENT
   * CARD, and TAP CARD writes them on the right one. Cut short: they are owed to the card and go on at its next tap. */
  fcSwapWrite(amount, unit, pin, sw, back, key, backOn, pinGen) {
    const W = this.fcW();
    if (!W) return;
    const gen = (pinGen !== undefined && pinGen !== null) ? pinGen : this.fcPinGen();
    // (A DIFFERENT CARD's TAP CARD after a lock: the PIN asked again, `fcPinKept`)
    if (this.fcPinOld(pin, gen)) {
      this.fcPinKept(pin, gen, (p, g) => this.fcSwapWrite(amount, unit, p, sw, back, key, backOn, g),
        (then) => this.fcPinOr({ title: 'CARD PIN', subtitle: 'To put ' + this.fcBoth(amount, unit) + ' on the card.', cta: 'TAP CARD' }, then));
      return;
    }
    this.fcTap({ flow: 'swap', amount: this.stageMoney(amount, unit), pinGen: pin ? gen : undefined }, (link, on, progress) => {
      on('writing');
      return W.cardWrite(link, { pin: pin || undefined, progress, only: key || undefined, price: (this.fcRatePrice ? this.fcRatePrice() : (this.px && this.px()) || 0) });
    }).then((r) => {
      this._swapCard = null;
      this.refreshBalance();
      this.loadHistory();
      this.haptic && this.haptic('success');
      /* The card as the write read it: shown now where the card's screen is up, and kept for SWAPPED's close onto it (26i-swap.js,
       * `swapDoneClose`), which is off the card's screen while this runs and found it stale ("I had to go home and rescan"). */
      if (r && r.card) { this._fcSwapWrote = r.card; this.fcShow(r.card); }
      const on = backOn();
      if (back && back.amount > 0) {
        this.toast(on > 0 ? this.fcBoth(on, back.unit) + ' of the mint’s fee was not used and is back on the card.'
          : this.fcBoth(back.amount, back.unit) + ' of the mint’s fee was not used. It is in this phone.');
      }
      if (sw) { this.setState({ swapBusy: false, swapResult: sw, screen: 'swapDone', stack: ['flashcard'] }); return; }
      this.setState({ screen: 'flashcard', stack: [] });
      this.toast(this.fcBoth(amount, unit) + ' is back on the card.');
    }, (e) => {
      this.refreshBalance();
      this.loadHistory();
      this.haptic && this.haptic('warning');
      // another card at the write: nothing was written to it or owed to it; what was made waits for the card on the screen
      if (e && e.card === 'wrong-card') {
        this.blockedCard('fc-swap-left', {
          tone: 'warn', title: 'A DIFFERENT CARD',
          reason: 'That is not the card on the screen. Nothing was put on it. ' + this.fcBoth(amount, unit)
            + ' waits for the card on the screen. Tap it to put it on.',
          retry: 'TAP CARD', go: () => this.fcSwapWrite(amount, unit, pin, sw, back, key, backOn, gen),
          shut: { label: 'LATER', pill: true, tap: () => { this._swapCard = null; } },
        });
        return;
      }
      // made for the card and not written: it goes on at the card's next tap, as anything made for a card does
      this._swapCard = null;
      this.setState({ screen: 'flashcard', stack: [] });
      // (the sheet cancelled, timed out or Foxy put away: TRY AGAIN or LATER, `fcNotYet`)
      if (e && (e.card === 'cancelled' || e.card === 'gone')) { this.fcNotYet(Object.assign({ noPin: !pin, only: key || undefined }, unit === 'usd' ? { unit } : {}), pin, gen); return; }
      this.fcStillWaiting({ noPin: !pin });
    });
  }

  /* ---- its mint: TRANSFER ---------------------------------------------------
   *
   * TRANSFER, in the card's MENU above RESET, moves the card, and its money with it, to another mint, in one tap. It is built of
   * screens the app already has:
   *
   *   which mint            the app's own list of mints, asked "TO WHICH MINT?"
   *   what it costs         the confirmation every move has: what moves, the card's mint's fee, the Lightning fee, the new mint's
   *                         fee, and about what arrives on the card, asked of both mints before the card is touched
   *                         (the wallet's `cardTransferQuote`). Nothing moves until it is agreed to
   *   the PIN, and one tap  the card's sheet, the card drawn upright: the money comes off the card, crosses by Lightning, the
   *                         empty card is told its new mint with this phone's proof that it owns it, and the new pieces go on,
   *                         all in the one tap (`cardTransfer`)
   *   the end               the orange success screen: CARD MOVED, what is on the card now, NOW AT the new mint, DONE
   *
   * The money pays for its own crossing: this phone's own balance is not dipped into. A dollar card goes to a mint that issues
   * dollars as dollars, and to one that issues none as bitcoin, which the confirmation says before anything moves ("macadamia
   * has no dollars, so the money becomes bitcoin.") and the card's record is changed to at the write.
   *
   * Cut short anywhere, nothing is only in memory: a tap that drops once the new pieces are made leaves them owed to the card at
   * its new mint, and TAP CARD (now, or the line on the card's screen later) writes them, the record first; a crossing that did
   * not go leaves the money in this phone at the old mint with the TRANSFER noted, and the card's screen offers to finish it
   * (`fcMoveResume`), which is the confirmation again and one tap. Only the phone that owns the card is offered TRANSFER: the new
   * mint is written into the card with the owner's proof.
   *
   * The phone is taken to the card's mint for as long as this lasts, and to the new one for the tap's end, and put back when it
   * ends, however it ends (`fcMoveEnd`). */
  fcSwitchMint() {
    const fc = this.state.fc;
    const W = this.fcW();
    if (!fc || !this._fcCard || !W) return;
    if (this.offlineNow()) { this.offlineNo('Moving a card to another mint'); return; }
    if (fc.ownedHere !== true) {
      this.blockedCard('fc-move-owner', { tone: 'warn', title: 'NOT THIS PHONE’S CARD', reason: 'Only the phone that owns this card can move it to another mint.' });
      return;
    }
    // a move connects to another mint, and waits like every switch for money that is already moving
    if (this.refuseSwitchWhileBusy && this.refuseSwitchWhileBusy()) return;
    if (this.fcOwed().some(r => r.key === fc.key)) {
      this.blockedCard('fc-owed-first', {
        tone: 'warn', title: 'PUT IT ON FIRST',
        reason: 'Money is waiting to go onto this card. Put it on, then move the card.',
        retry: 'TAP CARD', go: () => this.fcWriteAsk({}), shut: { label: 'CANCEL' },
      });
      return;
    }
    // (a card of software 1.23 holding both currencies moves one currency at a time: its SWAP makes it one first)
    if (fc.bal && fc.bal.usd > 0 && fc.bal.sat > 0) {
      this.blockedCard('fc-move-both', { tone: 'warn', title: 'TWO CURRENCIES', reason: 'This card holds dollars and bitcoin. SWAP it to one of them first, then transfer it.' });
      return;
    }
    /* Whichever mint this phone is at. The money comes off the card at the
     * card's own mint, and this phone is taken there for as long as the move
     * lasts (`fcMoveQuote`) and put back after (`fcMoveEnd`). */
    // the list of mints, TRANSFER TO, each asked what the move there costs (26n-card-withdraw-to.js, `fcMoveAsk`)
    if (this.fcMoveAsk) this.fcMoveAsk();
    else this.goSwitchMint({ fcPick: true });
  }

  /* A mint tapped on that list. */
  fcSwitchPick(url) {
    if (!this.state.fcPick) return;
    this.fcMoveOpen(url, false);
  }

  /* The TRANSFER confirmation for the mint `url`: in the list's place (`fcSwitchPick`), or over the card's screen (`again`: TRY AGAIN
   * after a TRANSFER that moved nothing, `fcMoveCut`, whose confirmation had gone; red team CRD-M4). */
  fcMoveOpen(url, again) {
    const fc = this.state.fc;
    const W = this.fcW();
    const to = String(url || '').replace(/\/+$/, '');
    if (!fc || !W || !to) { if (!again) { this.setState({ fcPick: false }); this.back(); } return; }
    this._fcMoveWas = String(W.mintUrl || '').replace(/\/+$/, '');
    if (!this.fcAnyMoney(fc)) {
      // nothing to move: off the list, and the card is told its new mint in one tap, with this phone's proof that it owns it
      this.setState(p => ({ fcPick: false, screen: p.stack.length ? p.stack[p.stack.length - 1] : 'flashcard', stack: p.stack.slice(0, -1) }));
      this.fcRepointRun(to);
      return;
    }
    const unit = (fc.bal && !(fc.bal[fc.unit] > 0) && fc.bal[fc.unit === 'usd' ? 'sat' : 'usd'] > 0) ? (fc.unit === 'usd' ? 'sat' : 'usd') : fc.unit;
    const have = fc.bal ? fc.bal[unit] : fc.balance;
    // the confirmation takes the list's place: back from it is the card's own screen (over that screen, for TRY AGAIN)
    const move = { from: String(fc.mint || '').replace(/\/+$/, ''), to, unit, have, sats: have, quote: null, fee: null, lands: 0, err: '', busy: false };
    if (again) this.setState((p) => ({ fcPick: false, screen: 'fcMoveConfirm', stack: p.stack.concat([p.screen]), fcMove: move }));
    else this.setState({ fcPick: false, screen: 'fcMoveConfirm', fcMove: move });
    this.fcMoveQuote();
  }

  fcRepointRun(to) {
    const W = this.fcW();
    const end = () => this.fcMoveEnd();
    Promise.resolve()
      .then(() => (String(W.mintUrl || '').replace(/\/+$/, '') === to ? null : W.connect(to, null, null, { remember: false })))
      // the keeper's yes to the mint it goes to, before the card is held up (`fcApprove`)
      .then(() => this.fcApprove({ label: 'set-card' }))
      .then(() => this.fcTap({ flow: 'move' }, (link, on) => { on('writing'); return W.cardRepoint(link); }))
      .then((card) => {
        this.fcShow(card);
        end();
        this.haptic && this.haptic('success');
        this.fcMovedScreen(to, card && card.balance, (card && card.record && card.record.unit) === 'usd' ? 'usd' : 'sat');
      }, (e) => { end(); this.fcFailed(e, { again: () => this.fcSwitchMint() }); });
  }

  /* What it will cost, asked of both mints before the card is touched (the wallet's `cardTransferQuote`, with this phone at the
   * card's mint). Nothing is spent by asking. A TRANSFER being finished from its note (`fcMove.resume`) is asked the same, of the
   * money in this phone. */
  fcMoveQuote() {
    const W = this.fcW();
    const m = this.state.fcMove;
    if (!W || !m) return;
    const bare = (u) => String(u || '').replace(/\/+$/, '');
    /* Only the mint the holder chose, and only while its confirmation is the one up (`gen`): a quote for a mint picked and backed out
     * of went on in the background on 2026-11-03 (macadamia, quoted for 25 s beside minibits) and could have landed its figures on the
     * other mint's confirmation. What it says when it is not this one's is let go, and said in the log. */
    const gen = this._fcMoveGen = (this._fcMoveGen || 0) + 1;
    const mine = () => gen === this._fcMoveGen && !!this.state.fcMove && bare(this.state.fcMove.to) === bare(m.to);
    const put = (more) => {
      if (!mine()) {
        console.log('[foxy] card: TRANSFER quote for ' + bare(m.to).replace(/^https?:\/\//, '') + ' let go: it is not the confirmation on screen');
        return;
      }
      this.setState({ fcMove: Object.assign({}, this.state.fcMove, more) });
    };
    put({ quoting: true, err: '' });
    // to the card's mint first, where this phone is not there already: a visit, not a change of this phone's own mint
    this._fcVisit = Promise.resolve()
      .then(() => (bare(W.mintUrl) === bare(m.from) ? null : W.connect(m.from, null, null, { remember: false })));
    /* (a TRANSFER being finished: the card on show, empty, as if it held what is in this phone for it, so that the new mint's pieces
     * are cut for it as they will be; with none on show, the figure alone) */
    const shown = this._fcCard;
    const card = !m.resume ? shown
      : shown ? Object.assign({}, shown, { balance: m.have, pieces: [], units: undefined, whole: undefined, record: Object.assign({}, shown.record, { unit: m.unit }) })
      : { record: { unit: m.unit, mint: m.from }, balance: m.have, pieces: [], info: null };
    const ask = () => {
      if (mine()) return W.cardTransferQuote(card, m.to);
      console.log('[foxy] card: TRANSFER quote for ' + bare(m.to).replace(/^https?:\/\//, '') + ' not asked: it is not the confirmation on screen');
      return Promise.reject(Object.assign(new Error('let go'), { letGo: true }));
    };
    this._fcVisit.then(ask).then((q) => {
      put({ quoting: false, quote: q, lands: q.lands, fee: q.fee, toUnit: q.toUnit });
    }, (e) => {
      if (e && e.letGo) return;
      put({ quoting: false, quote: null, fee: null, err: (e && (e.card === 'too-little' || e.card === 'both-units')) ? String(e.message) : W.reason(e) });
    });
  }

  // a figure of a TRANSFER in its own unit, as the confirmation says it: dollars with the sats under them, or the money line for sats
  fcMoveFig(n, unit) {
    if (unit !== 'usd') return this.money(n);
    const sat1 = (this.satUsd && this.satUsd()) || 0;
    return { main: this.unitFigure(n, 'usd'), sub: sat1 ? '₿ ' + this.group(Math.round(n / 100 / sat1)) : '' };
  }

  /* The confirmation screen's contents (confirmSpec), in the transfer's own shape: what goes, the three fees, what lands. */
  fcMoveSpec() {
    const m = this.state.fcMove || { sats: 0, unit: 'sat' };
    const u = m.unit === 'usd' ? 'usd' : 'sat';
    const q = m.quote;
    const from = (this.mintNameOf(m.from) || '').toUpperCase();
    const to = (this.mintNameOf(m.to) || '').toUpperCase();
    const _tx = (v) => (typeof v === 'string' && typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(v) : v);
    const asking = m.err ? _tx('UNKNOWN') : !q ? _tx('CHECKING…') : '';
    const fee = (n, prefix) => asking || (prefix ? _tx(prefix + this.fcMoveFig(n, u).main) : this.fcMoveFig(n, u).main);
    // what lands, in the unit it lands in: sats where the money becomes bitcoin, with what that is worth in the card's dollars under it
    const lands = !q ? null : q.converts ? { main: '₿ ' + this.group(q.lands), sub: '' } : this.fcMoveFig(q.lands, q.toUnit);
    const rows = [
      this.cfRow('FROM', from, { half: true }),
      this.cfRow('TO', to, { half: true }),
      this.cfRow(from + ' FEE', fee(q ? q.fees.from : 0), { half: true }),
      this.cfRow('LIGHTNING FEE', fee(q ? q.fees.lightning : 0, 'UP TO '), { half: true }),
      // the new mint's fee is in what lands there: in sats where the money becomes bitcoin
      this.cfRow(to + ' FEE', asking || this.fcMoveFig(q.fees.to, q.toUnit).main),
      this.cfRow('ARRIVES ON THE CARD', asking || _tx('ABOUT ' + lands.main),
                 { ink: 'var(--acc)', sub: (q && q.converts) ? this.unitFigure(q.worth, u) : '' }),
    ];
    const cancel = { label: 'CANCEL', go: () => this.fcMoveCancel() };
    const what = this.fcMoveFig(m.have, u);
    if (m.err) {
      return {
        title: 'CONFIRMATION', amountLabel: 'MOVING THIS CARD',
        amount: what.main, amountSub: what.sub, amountInk: '#FF5C5C', rows,
        warn: m.err, cta: 'TRY AGAIN', ctaTone: 'warn', go: () => this.fcMoveQuote(), secondary: cancel,
      };
    }
    return {
      title: 'CONFIRMATION', amountLabel: 'MOVING THIS CARD',
      amount: what.main, amountSub: what.sub, rows,
      subtitle: !q ? '' : q.converts ? this.mintNameOf(m.to) + ' has no dollars, so the money becomes bitcoin.'
        // (two taps: the money off, then, once it has crossed, onto the card at its new mint; M3)
        : 'Tap your card, then tap it again when asked. Its money moves to ' + this.mintNameOf(m.to) + '.',
      secondary: cancel,
      cta: m.busy ? 'MOVING…' : !q ? 'CHECKING THE FEE…' : 'TRANSFER ' + what.main,
      ctaTone: 'go', ctaBusy: !!m.busy || !q,
      go: () => { if (q && !m.busy) this.fcMoveGo(); },
    };
  }

  /* CANCEL on the confirmation: nothing has moved, and the phone goes back to the mint it was at. */
  fcMoveCancel() {
    this.fcMoveEnd(null);
  }

  fcMoveGo() {
    const m = this.state.fcMove;
    if (!m || !m.quote || m.busy) return;
    if (this.refuseSwitchWhileBusy && this.refuseSwitchWhileBusy()) return;
    const what = this.fcMoveFig(m.have, m.unit).main;
    // the card on the screen as the pad opens: the PIN goes to it, whatever card's screen is up when it is typed (`fcFlowStart`, CRD-C3)
    const key = (this.state.fc && this.state.fc.key) || undefined;
    this.fcPinOr({
      title: 'CARD PIN',
      subtitle: 'To transfer this card to ' + this.mintNameOf(m.to) + '.',
      cta: 'TRANSFER ' + what,
    }, (pin) => this.fcMoveRun(pin, this.fcFlowStart(pin, key)));
  }

  /* Two taps, and the card never held while the mint is asked (the keeper's rule of 2026-11-21; M3): the first takes it all off and lets
   * the card go, the money crosses and is made for the card at the new mint with no card held (the wallet's `cardTransfer`); the second,
   * its sheet up by itself in the visit the crossing left open (`fcMoveHold`), tells the card its new mint and puts the money on
   * (`fcMoveWrite`). One yes before the first tap covers both: the lift, and the move kept for the card until it takes its record. */
  /* (`flow`: the TRANSFER's ActiveCardFlow where this is its TAP AGAIN, `fcCheckFirst`) */
  fcMoveRun(pin, flow) {
    const W = this.fcW();
    const m = this.state.fcMove;
    const fc = this.state.fc;
    if (!m || !W) return;
    // the card the TRANSFER began on, for this tap, its second tap and the write after a cut (`fcFlowStart`, CRD-C3)
    const f = flow || this.fcFlowStart(pin, (fc && fc.key) || undefined);
    if (this.fcFlowPinGone(pin, f, () => this.fcMoveGo())) return;
    const busy = (on) => { if (this.state.fcMove) this.setState({ fcMove: Object.assign({}, this.state.fcMove, { busy: on }) }); };
    busy(true);
    /* One thing was asked for, and it writes entries: off the card, out of one mint, into the other, onto the card. None is a
     * payment to announce. Quiet from here, as a crossing made for a tap is (26d-tap.js), and every entry it wrote is marked seen
     * when it ends (`fcMoveEnd`). */
    this._quiet = true;
    this._fcQuiet = true;
    W.transactions(50).then((list) => { this._sweepBefore = new Set(list.map(x => x.hash)); },
                            () => { this._sweepBefore = null; });
    // the keeper's yes to the mint and currency it goes to, kept for this card until the card takes its record (`fcApprove`)
    // (in the currency it is turned into, where the quote says it changes; otherwise the one its record holds)
    // (and, where the money is still on the card, its limits lifted for it to come off and put back: not on a TRANSFER taken up again)
    // (the mint's word on the card's pieces first, with no card held, where its money is still on it)
    (m.resume ? Promise.resolve() : this.fcWordFirst())
      .then(() => this.fcApprove(Object.assign({ label: 'set-card', mint: m.to, keep: true }, m.quote && m.quote.toUnit ? { units: [m.quote.toUnit] } : {}, m.resume ? {} : { lift: true })))
      .then(() => this.fcTap({ pinGen: (pin && pin === f.pin) ? f.lock : undefined, flow: 'move', amount: this.stageMoney(m.have, m.unit), warm: true },
        (link, on, progress) => W.cardTransfer(link, { pin, on, progress, to: m.to, most: m.quote.fee, toUnit: m.quote.toUnit, unit: m.unit,
                                                       only: f.card, resume: !!m.resume })))
      .then((r) => {
        if (r && r.write) {
          // the second tap, at once, in the visit the crossing left open: TAP THE CARD AGAIN where it does not happen (`fcMoveWrite`)
          const held = this.fcMoveHold(m.to, r.visit);
          this.fcMoveEnd(null, held.over);
          // to the card the money came off and no other: the TRANSFER's ActiveCardFlow, named by the card tap 1 read where none was on the screen (CRD-C3)
          const wf = f.card ? f : Object.assign({}, f, { card: (r.card && r.card.key) || undefined });
          /* (the card taken away, or the sheet closed: TAP THE CARD AGAIN, with TAP CARD and LATER, as for any TRANSFER whose money waits at
           * the new mint, `fcMoveCut`) */
          // (`pf`: the flow the failed tap ran under, a PIN asked again after a lock its own: the review of b30/card-pin-till-fix, L-b)
          this.fcMoveWrite(m.to, pin, wf, (e, p, pf) => {
            if (!(e && (e.card === 'gone' || e.card === 'cancelled')) || held.ended) return false;
            // the visit stays open for TAP CARD, as a cut-short TRANSFER's does (`fcMoveCut`); LATER, any other close or two minutes end it
            this._fcMoveHeld = held;
            clearTimeout(this._fcMoveHoldT);
            this._fcMoveHoldT = setTimeout(() => held.end(), 120000);
            this.haptic && this.haptic('warning');
            this.blockedCard('fc-move-tap', {
              tone: 'warn', title: 'TAP THE CARD AGAIN',
              reason: 'Its money is at ' + this.mintNameOf(m.to) + ', waiting to go onto this card.',
              retry: 'TAP CARD', go: () => this.fcMoveWrite(m.to, p, pf || wf), shut: { label: 'LATER', tap: () => held.end() },
              onClose: () => setTimeout(() => { if (this._fcMoveHeld === held) held.end(); }, 0),
            });
            return true;
          });
          return;
        }
        const end = r.visit ? r.visit.end() : Promise.resolve();
        this.fcMoveEnd(r.card, end);
        this.haptic && this.haptic('success');
        this.fcMovedScreen(m.to, r.lands, r.toUnit);
      }, (e) => {
        busy(false);
        if (this.fcCheckFirst(e, () => this.fcMoveRun(pin, f))) return;
        this.fcMoveCut(m, e, pin, f);
      });
  }

  /* A TRANSFER cut short: said with where the money is (the wallet's `stage` on the error). */
  // `flow`: the TRANSFER's (`fcMoveRun`), whose card alone the write after it goes to
  fcMoveCut(m, e, pin, flow) {
    const W = this.fcW();
    const to = this.mintNameOf(m.to);
    const end = (e && e.visit) ? () => e.visit.end() : () => Promise.resolve();
    // nothing moved: the card was not read, or refused before anything came off it
    if (!e || !e.stage || e.stage === 'card') {
      end();
      this.fcMoveEnd(null);
      // (the confirmation has gone with the move: TRY AGAIN opens it again, for the same mint, CRD-M4)
      this.fcFailed(e, { again: () => this.fcMoveOpen(m.to, true) });
      return;
    }
    // made for the card and owed to it at the new mint: the next tap writes it, with the phone still there
    /* Still there: the visit the crossing made is kept open for that tap (`_fcMoveHeld`), and TAP CARD writes in it. It used to be
     * ended here, the phone went home to the card's old mint and came straight back for the write, two connects over Tor between the
     * swap and the write (2026-11-03, 09:04:41 to 09:04:46). LATER, the card closed any other way, or two minutes with no tap end it. */
    if (e.stage === 'owed') {
      const held = this.fcMoveHold(m.to, e && e.visit);
      this.fcMoveEnd(null, held.over);
      this.blockedCard('fc-move-tap', {
        tone: 'warn', title: 'TAP THE CARD AGAIN',
        reason: 'Its money is at ' + to + ', waiting to go onto this card.',
        retry: 'TAP CARD', go: () => this.fcMoveWrite(m.to, pin, flow),
        shut: { label: 'LATER', tap: () => held.end() },
        // closed without TAP CARD (outside the card, say): the visit is let go; TAP CARD has taken it by then (`fcMoveWrite`)
        onClose: () => setTimeout(() => { if (this._fcMoveHeld === held) held.end(); }, 0),
      });
      return;
    }
    // in this phone, at the old mint or the new: noted, and finished from the card's screen
    this.fcMoveEnd(null, end());
    const where = this.mintNameOf(e.stage === 'paid' ? m.to : m.from);
    this.blockedCard('fc-move-failed', {
      tone: 'warn', title: 'NOT MOVED YET',
      reason: (e.card === 'fee-up' ? String(e.message) : (e.card ? String(e.message) : W.reason(e))),
      chip: 'The money is in this phone, at ' + where + '. The card is empty. Finish the transfer from the card’s screen.',
      retry: 'FINISH', go: () => this.fcMoveResume(), shut: { label: 'LATER' },
    });
  }

  /* The visit a TRANSFER's crossing made to the new mint, kept open for the tap that writes the card (`fcMoveCut`, `fcMoveWrite`):
   * { to, end(), ended, over }. `end()` ends the visit once, which brings the phone home; `over` resolves then, and is what
   * `fcMoveEnd` waits on before it puts the phone back where it was. Ended by itself after two minutes with no tap. */
  fcMoveHold(to, visit) {
    clearTimeout(this._fcMoveHoldT);
    let done = null;
    const held = { to: String(to || ''), ended: false, over: null, end: null };
    held.over = new Promise((res) => { done = res; });
    held.end = () => {
      if (held.ended) return held.over;
      held.ended = true;
      clearTimeout(this._fcMoveHoldT);
      if (this._fcMoveHeld === held) this._fcMoveHeld = null;
      Promise.resolve().then(() => (visit && visit.end ? visit.end() : null)).then(done, done);
      return held.over;
    };
    this._fcMoveHeld = held;
    this._fcMoveHoldT = setTimeout(() => held.end(), 120000);
    return held;
  }

  /* What a TRANSFER left owed to the card at its new mint, written: the phone visits that mint for the tap (the wallet's `cardVisit`),
   * the card is told its new mint and the pieces go on, under its PIN where it wants one for every load (software 1.21). */
  /* `flow`: the ActiveCardFlow of the TRANSFER that left this owed (`fcMoveRun`, `fcMoveCut`), or one begun here on the card on the
   * screen: the PIN goes to that card alone, TAP CARD and TRY AGAIN included (CRD-C3). */
  /* (`failed`: what a failed write does instead of the plain failure, a TRANSFER's own second tap, `fcMoveRun`) */
  fcMoveWrite(to, pin0, flow, failed) {
    const W = this.fcW();
    if (!W) return;
    let f = flow || this.fcFlowStart(pin0 || '');
    // the visit the crossing left open for this tap, where there is one: the write is made in it, with no second visit (`fcMoveHold`)
    const bare = (u) => String(u || '').replace(/\/+$/, '');
    let kept = (this._fcMoveHeld && !this._fcMoveHeld.ended && bare(this._fcMoveHeld.to) === bare(to)) ? this._fcMoveHeld : null;
    if (kept) this._fcMoveHeld = null;
    const visitFor = () => {
      const k = kept;
      kept = null;
      if (k && !k.ended) {
        console.log('[foxy] card: the write is made in the visit the TRANSFER left open at ' + bare(to).replace(/^https?:\/\//, ''));
        return Promise.resolve({ end: () => k.end() });
      }
      return W.cardVisit(to);
    };
    const only = f.card;
    const go = (pin) => visitFor().then((v) => this.fcTap({ pinGen: (pin && pin === f.pin) ? f.lock : undefined, flow: 'move' },
      (link, on, progress) => { on('writing'); return W.cardWrite(link, Object.assign(pin ? { pin, progress } : { owner: true, progress }, only ? { only } : {})); })
      .then((r) => {
        v.end();
        this.fcShow(r.card);
        this.refreshBalance();
        this.loadHistory();
        this.haptic && this.haptic('success');
        this.fcMovedScreen(to, r.amount, r.unit);
      }, (e) => { if (failed && failed(e, pin, f)) return; v.end(); this.fcFailed(e, { again: () => this.fcMoveWrite(to, pin, f), pinAgain: ask }); }),
    (e) => this.fcFailed(e, { again: () => this.fcMoveWrite(to, pin, f), pinAgain: ask }));
    // (a PIN typed here is this flow's from now: its lock's number is now's, `fcFlowStart`)
    const ask = () => this.fcAskPin({ title: 'CARD PIN', subtitle: 'To put its money on the card at ' + this.mintNameOf(to) + '.', cta: 'TAP CARD' },
                                    (p) => { f = this.fcFlowStart(p, f.card); go(p); });
    // (TAP CARD left up across a lock: the PIN typed before it is not sent; this pad asks for it again, `fcFlowPinGone`)
    if (pin0 && ((pin0 === f.pin && this.fcPinStale(f.lock)) || !this.fcPinLive(pin0))) { console.log('[foxy] card: the app locked after the PIN was typed; it is asked for again, not sent'); ask(); return; }
    if (pin0 || !this.fcKnownPinFirst()) { go(pin0 || ''); return; }
    ask();
  }

  /* A TRANSFER the card's screen says is not finished (the wallet's `cardTransfers`): its money is in this phone. Where it is at the
   * old mint, the confirmation again, for what it holds of it, and one tap; where it has crossed already, one tap. */
  fcMoveResume() {
    const W = this.fcW();
    const fc = this.state.fc;
    const note = (W && W.cardTransfers && fc) ? W.cardTransfers()[fc.key] : null;
    if (!note) return;
    if (this.offlineNow()) { this.offlineNo('Finishing a card’s transfer'); return; }
    this._fcMoveWas = String(W.mintUrl || '').replace(/\/+$/, '');
    const unit = note.unit === 'usd' ? 'usd' : 'sat';
    const base = { from: String(note.from || '').replace(/\/+$/, ''), to: String(note.to || '').replace(/\/+$/, ''), unit, resume: true,
                   have: Math.round(Number(note.amount) || 0), sats: Math.round(Number(note.amount) || 0), err: '', busy: false };
    if (note.stage === 'paid') {
      // across already: nothing more to agree to, the new mint's own fee aside, and the tap is the write
      const q = { fee: Number.MAX_SAFE_INTEGER, toUnit: note.toUnit === 'usd' ? 'usd' : 'sat', lands: Math.round(Number(note.land) || 0) };
      this.setState({ fcMove: Object.assign(base, { quote: q, lands: q.lands }) });
      // (the card whose TRANSFER this is, taken as the pad opens, `fcFlowStart`)
      this.fcPinOr({ title: 'CARD PIN', subtitle: 'To finish moving this card to ' + this.mintNameOf(base.to) + '.', cta: 'FINISH' }, (pin) => this.fcMoveRun(pin, this.fcFlowStart(pin, fc.key)));
      return;
    }
    this.setState(p => ({ screen: 'fcMoveConfirm', stack: p.stack.concat([p.screen]),
                          fcMove: Object.assign(base, { quote: null, fee: null, lands: 0 }) }));
    this.fcMoveQuote();
  }

  /* The end of a TRANSFER that went: the app's own success screen, orange, as money that arrives ends (12-receive.js; the design's
   * rule): CARD MOVED, what is on the card now in the unit it holds, NOW AT the new mint, DONE (back to the card's screen). */
  fcMovedScreen(to, amount, unit) {
    const u = unit === 'usd' ? 'usd' : 'sat';
    const got = Math.round(Number(amount) || 0);
    this._lastFee = 0;
    this._lastPay = null;
    this.setState(p => ({
      screen: 'paid', stack: (p.screen === 'paid' ? p.stack : p.stack.concat([p.screen])).filter((x) => x !== 'fcMoveConfirm'),
      payOut: false, paidSays: 'CARD MOVED', paidTo: '', paidUnit: u, paidAmount: got,
      paidPlace: { label: 'NOW AT', to: this.mintNameOf(to), dismiss: 'DONE' },
      paidAsked: 0, paidAskedSats: 0, paidAskOwn: false, paidConvert: false,
      asset: 'BITCOIN', unit: 'SATS', amount: String(u === 'usd' ? 0 : got),
      recvResolved: true, recv: Object.assign({}, p.recv, { live: 'in' }),
    }));
  }

  /* The quiet a move began is ended, with what it wrote marked as seen. */
  fcLoud() {
    if (!this._fcQuiet) return;
    this._fcQuiet = false;
    const loud = () => { this._quiet = false; };
    (this.hushSweepEntries ? this.hushSweepEntries() : Promise.resolve()).then(loud, loud);
  }

  /* The end of a move, however it went: the confirmation gives way to the
   * card's screen (showing `card` where there is one to show), and the phone
   * goes back to the mint it was at, once a visit the tap left open
   * (`after`, the wallet's `visit.end()`) has brought it back from the new one. */
  fcMoveEnd(card, after) {
    const W = this.fcW();
    const was = this._fcMoveWas;
    this._fcMoveWas = '';
    if (this.state.screen === 'fcMoveConfirm') {
      this.setState(p => ({ fcMove: null, screen: p.stack.length ? p.stack[p.stack.length - 1] : 'flashcard', stack: p.stack.slice(0, -1) }));
    } else if (this.state.fcMove) {
      this.setState({ fcMove: null });
    }
    if (card) this.fcShow(card);
    const home = () => { this.fcLoud(); this.refreshBalance(); this.loadHistory(); };
    // after a visit that is still being made (CANCEL pressed while it was): put back from where that leaves it
    const visit = Promise.all([this._fcVisit || Promise.resolve(), after || Promise.resolve()]);
    this._fcVisit = null;
    const put = () => {
      if (W && was && String(W.mintUrl || '').replace(/\/+$/, '') !== was) (this.connectBack ? this.connectBack(was) : W.connect(was)).then(home, home);
      else home();
    };
    visit.then(put, put);
  }

  /* Everything off the card and on again, which is the only way its pieces
   * get a new date: the date is part of each piece. */
  fcRenew() {
    if (!this.fcReady('Renewing a card')) return;
    const W = this.fcW();
    const fc = this.state.fc;
    this.fcPinOr({
      title: 'CARD PIN',
      subtitle: 'Its money is good until ' + this.fcDay(fc.first) + '. Renew it for ' + this.fcHoldDays() + ' days: ' + this.fcWholeWords(fc) + '.',
      cta: 'RENEW',
    }, (pin) => this.fcRenewRun(fc, pin, this.fcFlowStart(pin, (fc && fc.key) || undefined)));
  }

  /* RENEW's taps under its ActiveCardFlow (`fcFlowStart`): the first, the second that puts the new pieces on, and TAP AGAIN all go to the
   * card it began on, with its PIN (CRD-C3). `fc`: that card as the screen showed it. */
  fcRenewRun(fc, pin, flow) {
    const W = this.fcW();
    if (!W) return;
    const f = flow || this.fcFlowStart(pin, (fc && fc.key) || undefined);
    if (this.fcFlowPinGone(pin, f, () => this.fcRenew())) return;
    // (the rows owed to this card before the renew: one cut short after the card was emptied leaves its money owed to it, CRD-H9)
    const key0 = String(f.card || (fc && fc.key) || '');
    const owedNow = () => ((W.cardOwed && W.cardOwed()) || []).filter((r) => r && r.card === key0).length;
    const owedBefore = owedNow();
    this.fcWordFirst().then(() => this.fcApprove({ label: 'set-limit', lift: true })).then(() => this.fcTap({ pinGen: (pin && pin === f.pin) ? f.lock : undefined, flow: 'renew', amount: this.fcWholeStage(fc), warm: true },
      (link, on, progress) => W.cardRenew(link, Object.assign({ pin, on, progress }, this.fcFlowOnly(f)))))
      .then((r) => {
        (r.hashes || []).forEach(h => this.txIsNew(h));
        this.refreshBalance();
        this.loadHistory();
        /* Two taps, and the card never held while the mint is asked (the keeper's rule of 2026-11-21; M3): the first took it all off and the
         * new pieces were made with the card let go; the second puts them on, its sheet up by itself, NOT ON THE CARD YET where it is
         * cancelled (`fcNotYet`), TRY AGAIN or LATER, as any money made for a card before its sheet. */
        const key = f.card || (r.card && r.card.key) || '';
        const owed = (r.owed || []).reduce((n, x) => n + (Math.round(Number(String(x.amount))) || 0), 0);
        this.fcWriteRun(pin, Object.assign({ notYet: true, renewed: true, sats: owed || r.amount, pinGen: f.lock }, key ? { only: key } : {}, r.unit === 'usd' ? { unit: 'usd' } : {}));
      }, (e) => {
        ((e && e.hashes) || []).forEach(h => this.txIsNew(h));
        this.refreshBalance();
        this.loadHistory();
        if (this.fcCheckFirst(e, () => this.fcRenewRun(fc, pin, f))) return;
        // the money came off and nothing was made for the card: it is in this phone, to put back on or leave
        if (e && e.withdrew > 0) { this.fcOffNotOn(e, pin, f.card || (fc && fc.key), f.lock); return; }
        /* Cut short once its money came off and was made again for it: the card is empty and that money is owed to it. Renewing again
         * would find nothing to renew, so the choices are NOT ON THE CARD YET's: the write, held to this card, or later (CRD-H9). */
        if (key0 && owedNow() > owedBefore && (!e || (e.card !== 'wrong-card' && e.card !== 'wrong-pin'))) {
          this.fcNotYet(Object.assign({ noPin: !pin, only: key0 }, fc && fc.unit === 'usd' ? { unit: 'usd' } : {}), pin);
          return;
        }
        this.fcFailed(e, { again: () => this.fcRenew() });
      });
  }

  /* Before a tap that takes all of a card off (RENEW, RESET, a limit's re-cut): the mint's word on the pieces its last read showed, asked
   * now with no card held where it is not fresh (the wallet's `cardWordAhead`), so the tap never waits on the mint (the keeper's rule of
   * 2026-11-21; M3). Never rejects. */
  fcWordFirst() {
    const W = this.fcW();
    const fc = this.state.fc;
    const c = this._fcCard;
    if (!W || !W.cardWordAhead || !c || !fc || c.key !== fc.key) {
      console.log('[foxy] card: the mint\u2019s word on its pieces not asked before the tap: ' + (!c ? 'no read of it kept' : !fc ? 'no card on the screen' : 'another card read last'));
      return Promise.resolve(false);
    }
    const shown = setTimeout(() => { if (this.showMelt) this.showMelt('Checking the card\u2019s money with the mint\u2026', 30000); }, 400);
    const done = (v) => {
      clearTimeout(shown);
      if (this.hideMelt) this.hideMelt();
      console.log('[foxy] card: the mint\u2019s word on its pieces before the tap: ' + (v ? 'in hand' : 'not had (' + (c.bare ? 'a short read' : 'no answer') + ')'));
      return v;
    };
    return W.cardWordAhead(c).then(done, () => done(false));
  }

  /* A tap refused `check-first`: nothing was taken off the card, and the mint is being asked about its money with the card let go (`e.checking`).
   * Once it has answered: TAP AGAIN, which runs the flow again (`again`), or LATER. Whether it was that refusal. */
  fcCheckFirst(e, again) {
    if (!(e && e.card === 'check-first')) return false;
    const up = () => {
      this.haptic && this.haptic('warning');
      this.blockedCard('fc-check-first', {
        tone: 'warn', title: 'TAP AGAIN',
        reason: 'Nothing was taken off the card. The mint has now said what its money is. Tap the card again to go on.',
        retry: 'TAP CARD', go: again,
        shut: { label: 'LATER' },
      });
    };
    Promise.resolve(e.checking).then(up, up);
    return true;
  }

  /* The money came off the card (`e.withdrew`, in `e.unit`, and `e.also` on a card of both) and nothing was made for it: it is in this phone.
   * TAP CARD makes it for the card and puts it on (`fcSwapOn`: a tap that reads the card for its keys first where this phone needs them),
   * LEAVE IT keeps it here. */
  /* (`pinGen`: the lock's number as `pin` was typed; TAP CARD after a lock asks for it again, `fcSwapOn`) */
  fcOffNotOn(e, pin, key, pinGen) {
    const unit = e.unit === 'usd' ? 'usd' : 'sat';
    this.haptic && this.haptic('warning');
    this.blockedCard('fc-swap-left', {
      tone: 'warn', title: 'NOT ON THE CARD',
      reason: this.fcBoth(e.withdrew, unit) + ' came off the card and is in this phone. Tap the card to put it back on, or leave it in this phone.',
      retry: 'TAP CARD', go: () => this.fcSwapOn(e.withdrew, unit, pin, null, null, key || undefined, (e.after && e.after.key === key) ? e.after : null, pinGen),
      shut: { label: 'LEAVE IT', pill: true },
    });
  }

  /* Its owner's phone, online, reads a card whose money has under FC_RENEW_DAYS left: it is offered the renewal at once,
   * since a card with under a week left is refused by a phone that is offline, and one a day from its date by any phone.
   * RENEW is `fcRenew` (its PIN, then the tap); LATER leaves the line on the card's screen that offers it too. Asked once
   * for a card in a session, so a card read again and again is not asked again and again. The whole card is renewed:
   * one payment signs pieces of one date, and a card of two dates could pay only part of what it holds at once. Not for a
   * card past its date (that is TAKE BACK), one at another mint, a locked one, or one with money still owed to it to be
   * written, which its next tap puts on first. */
  fcRefreshMaybe(card) {
    const W = this.fcW();
    const fc = this.state.fc;
    if (!W || !card || !fc || fc.key !== card.key || this.state.screen !== 'flashcard') return;
    this._fcRefreshAsked = this._fcRefreshAsked || {};
    if (this._fcRefreshAsked[fc.key]) return;
    if (!(W.cardOnline && W.cardOnline()) || this.offlineNow()) return;
    // (a locked card cannot give its money up to be renewed until its owner has opened it)
    if (!(fc.mine && fc.recoverable && this.fcAnyMoney(fc)) || fc.locked) return;
    const now = Math.floor(Date.now() / 1000);
    if (!(fc.first > 0 && fc.first - now < this.fcRenewSecs() && fc.first > now + this.fcOwnSecs())) return;
    const here = String((W.mintHost && W.mintHost()) || '').replace(/^https?:\/\//, '').replace(/\/+$/, '');
    const there = String(fc.mint || '').replace(/^https?:\/\//, '').replace(/\/+$/, '');
    if (!here || (there && there !== here)) return;
    const owed = ((W.cardOwed && W.cardOwed()) || []).some((r) => r && r.card === fc.key);
    const coming = !!(card.owes && card.owes.parts && card.owes.parts.some((x) => x && x.state !== 'put'));
    if (owed || coming) return;
    this._fcRefreshAsked[fc.key] = true;
    console.log('[foxy] card: its money has ' + Math.floor((fc.first - now) / 86400) + ' days left; its owner is offered the renewal');
    this.blockedCard('fc-renew-ask', {
      tone: 'ask', title: 'RENEW THIS CARD',
      reason: 'Its money is good until ' + this.fcDay(fc.first) + '. Renew it for ' + this.fcHoldDays() + ' days.',
      retry: 'RENEW', go: () => this.fcRenew(),
      shut: { label: 'LATER' },
    });
    return true;
  }

  /* CHECK YOUR LIMITS, once, at its owner's read on the card's screen: a dollar card whose limits were written before
   * this build (the wallet's `cardLimitsToCheck` decides; `cardLimitsCheckedNote` marks it once the owner acts on or closes the prompt).
   * LIMITS opens the card's limits as its menu does; nothing is written to the card, and nothing is changed by itself. */
  fcLimitsCheckMaybe(card) {
    const W = this.fcW();
    const fc = this.state.fc;
    if (!W || !W.cardLimitsToCheck || !card || !fc || fc.key !== card.key || this.state.screen !== 'flashcard' || this._blockedEl) return;
    let due = false;
    try { due = W.cardLimitsToCheck(card) === true; } catch (e) { due = false; }
    if (!due) return;
    console.log('[foxy] card: its limits were set before this build; its owner is asked to check them');
    const mark = () => { try { if (W.cardLimitsCheckedNote) W.cardLimitsCheckedNote(card.key); } catch (e) {} };
    this.blockedCard('fc-limits-check', {
      tone: 'warn', title: 'CHECK YOUR LIMITS',
      reason: 'A limit changed while this card held bitcoin may be higher than you typed. Open LIMITS and check each one.',
      retry: 'LIMITS', go: () => { mark(); this.fcSetLimit(); },
      shut: { label: 'CLOSE', tap: mark },
      onClose: mark,
    });
  }

  /* ---- a lost card ---------------------------------------------------------- */
  fcTakeBack(key) {
    const W = this.fcW();
    if (this.offlineNow()) { this.offlineNo('Taking a card back'); return; }
    this.stageScreen('cardBack', { art: 'card', title: 'TAKING<br>IT BACK', body: 'Asking the mint what is left on it.',
                                   dots: true, forMs: 90000, button: 'CLOSE' });
    W.cardTakeBack(key).then((r) => {
      this.hideStage('cardBack');
      // (RESTORE CARD's word from the mint for this card is out of date now: its row says what is on file, what is left for later)
      if (this._fcAtMint) delete this._fcAtMint[key];
      if (r && r.hash) this.txIsNew(r.hash);
      this.refreshBalance();
      this.loadHistory();
      this.forceUpdate();
      // in the card's own unit: a dollar card's cents are back in this phone's dollars
      let u = this.fcUnitOf(r);
      let got = this.fcAmt(r);
      const alsoPos = Array.isArray(r && r.also) ? r.also.filter((x) => x && this.fcAmt(x) > 0) : [];
      if (!(got > 0) && alsoPos.length) {
        u = this.fcUnitOf(alsoPos[0]);
        got = this.fcAmt(alsoPos[0]);
        alsoPos.shift();
      }
      // what this RESTORE did not take back and is not known to be spent (the wallet's `unrestored`, `pending`, `noAnswer`, `paused`, `unknown`, `noKey`)
      const open = this.fcBackOpen(r, u);
      // and what it has given up as spent by somebody else (`spentElsewhere`: refused as already spent twice, a day apart)
      const gone = Math.max(0, Math.round(Number(r && r.spentElsewhere) || 0));
      const goneSaid = gone > 0 ? 'The mint says ' + this.fcSats(gone, u) + ' of it was spent, and not by this phone.' : '';
      if (!(got > 0)) {
        // NOTHING WAS LEFT only when every piece is taken back or given up as spent by somebody else
        if (open) { this.blockedCard('fc-back', { tone: 'warn', title: 'NOT RESTORED YET', reason: (goneSaid ? goneSaid + ' ' : '') + open }); return; }
        this.blockedCard('fc-back', { tone: 'warn', title: 'NOTHING WAS LEFT ON IT', reason: goneSaid || 'Everything this phone put on that card has been spent.' });
        return;
      }
      /* Back in this phone: the app's own success screen, RESTORED, with its flash, as money that arrives ends (12-receive.js; the
       * owner's rule), in the card's unit, ADDED TO the balance it went into. DONE there is home. What is not due yet goes in a line. */
      this._lastFee = 0;
      this._lastPay = null;
      this.setState(p => ({
        screen: 'paid', stack: p.screen === 'paid' ? p.stack : p.stack.concat([p.screen]),
        payOut: false, paidSays: 'RESTORED', paidTo: '', paidPlace: null, paidUnit: u, paidAmount: got,
        paidAsked: 0, paidAskedSats: 0, paidAskOwn: false, paidConvert: false,
        asset: 'BITCOIN', unit: 'SATS', amount: String(u === 'usd' ? 0 : got),
        recvResolved: true, recv: Object.assign({}, p.recv, { live: 'in' }),
      }));
      this.haptic && this.haptic('success');
      if (alsoPos.length) {
        const extra = alsoPos.map((x) => this.fcBoth(this.fcAmt(x), this.fcUnitOf(x))).join(' and ');
        this.toast(extra + ' was also restored.');
      }
      if (r.later > 0) this.toast(this.fcSats(r.later, u) + ' more can be taken back from the card later.');
      if (open || goneSaid) this.toast([goneSaid, open].filter(Boolean).join(' '));
    }, (e) => {
      this.hideStage('cardBack');
      if ((e && e.card) === 'other-mint') {
        this.blockedCard('fc-other-mint', { tone: 'warn', title: 'A DIFFERENT MINT', reason: String(e.message || ''),
          retry: 'SWITCH MINT', go: () => this.goSwitchMint(), shut: { label: 'CANCEL' } });
        return;
      }
      this.fcFailed(e, { again: () => this.fcTakeBack(key) });
    });
  }

  /* What a RESTORE LOST CARD did not take back and is not known to be spent, in words, or '' for nothing (21a-flashcard.js
   * `cardTakeBack`): what the mint refused as already spent and has not given back (if this phone's own swap spent it, the wallet's
   * recovery brings it here), what it says is being spent, what it did not answer for, and what this phone cannot unlock. Each in the
   * card's unit. */
  fcBackOpen(r, u) {
    if (!r) return '';
    const n = (k) => Math.max(0, Math.round(Number(r[k]) || 0));
    const out = [];
    if (n('unrestored') > 0) out.push('The mint says ' + this.fcSats(n('unrestored'), u) + ' of it was already spent. If this phone spent it, it comes back here.');
    if (n('pending') > 0) out.push('The mint says ' + this.fcSats(n('pending'), u) + ' of it is being spent right now. Tap RESTORE LOST CARD again later.');
    if (n('noAnswer') > 0) out.push('The mint did not answer for ' + this.fcSats(n('noAnswer'), u) + ' of it. Tap RESTORE LOST CARD again later.');
    /* (what waits while the run of counters the mint signed nothing for is at its budget, `paused`: pieces the mint turned down as
     * pieces it never made, not split again (`pausedRefused`), and pieces never sent at all, held back so that a restore from the
     * words still finds what comes after them. The next swap this phone makes at the mint in the card's unit, a payment received
     * included, ends that run; for a dollar card that is dollars. Review of b30/card-money-fix, M3) */
    const turnedDown = Math.min(n('paused'), n('pausedRefused'));
    const heldBack = n('paused') - turnedDown;
    if (turnedDown > 0) out.push(this.fcSats(turnedDown, u) + ' of it waits: the mint turned down pieces in it that it never made.');
    if (heldBack > 0) out.push(this.fcSats(heldBack, u) + ' of it waits, so that a restore from your words still finds all of your money.');
    if (n('paused') > 0) out.push(u === 'usd' ? 'Tap RESTORE LOST CARD again after this phone next receives dollars at this mint.' : 'Tap RESTORE LOST CARD again after this phone next receives bitcoin at this mint.');
    if (n('unknown') + n('noKey') > 0) out.push('This phone can\u2019t unlock ' + this.fcSats(n('unknown') + n('noKey'), u) + ' of it.');
    return out.join(' ');
  }

  /* The designs a card's face can be drawn in, each by a code of three
   * digits: the code a card is encoded with, the code the shop lists it by
   * and the code this table draws it from, one and the same (docs/CARD-DESIGNS.md).
   *
   * A new design takes the next code and adds its drawing. 001 is Foxy's, a
   * picture; 002 is the beaker, drawn in CSS and SVG and animated
   * (build/markup.html, the card on the FOXY CARD screen, and the face behind
   * the sheet in 26h-tap-screen.js). FL1 is the first Flash design, drawn in
   * CSS and kept as it was: it is no shop design. OBP is the green design, a
   * picture, named in letters because the card's design field takes any three of A to Z and 0 to 9. A card encoded before the
   * digits names its design as FX1 or EL1, and FC_DESIGN_ALIASES reads those as
   * 001 and 002. From software 1.10 the card's record names its design; a card
   * that names none is drawn as the design this phone wrote down for it when it
   * set it up (FC_SETUP_DESIGN), and FC_DESIGN where it wrote none. */
  FC_DESIGNS = {
    FL1: { name: 'Flash, first design', by: 'Flash' },
    '001': { name: 'Foxy, first design', by: 'Foxy' },
    '002': { name: 'Beaker, first design', by: 'Foxy' },
    OBP: { name: 'Green, offline borderless private', by: 'Foxy' },
  };
  FC_DESIGN_ALIASES = { FX1: '001', EL1: '002' };
  FC_DESIGN = 'FL1';
  /* EL1's face, the block build/markup.html holds inside the card on the FOXY CARD screen, for the face behind the sheet (26h-tap-screen.js);
   * shown only under [data-card-design="002"]. The two must stay the same. */
  FC_EL1_FACE = '<div data-el1 style="position:absolute;inset:0;overflow:hidden;border-radius:inherit;background:radial-gradient(120% 90% at 50% 100%,#1A1D20 0%,#0B0C0D 60%,#050505 100%);font-family:Sora,sans-serif"><div style="position:absolute;inset:0;background:linear-gradient(115deg,rgba(255,255,255,0) 30%,rgba(255,255,255,.06) 46%,rgba(255,255,255,0) 60%);pointer-events:none"></div><div style="position:absolute;left:7.69cqw;top:7.69cqw;width:13.08cqw;height:10.38cqw;border-radius:1.92cqw;background-image:linear-gradient(90deg,transparent 32%,rgba(90,55,10,.3) 32% 34%,transparent 34% 66%,rgba(90,55,10,.3) 66% 68%,transparent 68%),linear-gradient(0deg,transparent 48%,rgba(90,55,10,.3) 48% 52%,transparent 52%),linear-gradient(135deg,#F6D58A,#C9963F)"></div><div style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:29.81cqw;height:44.23cqw"><div style="position:absolute;inset:0;animation:foxyEl1Sway 3.2s ease-in-out infinite;transform-origin:50% 90%"><div style="position:absolute;left:16.4%;width:67.2%;top:30%;height:22.9%;overflow:hidden"><div style="position:absolute;left:-25%;width:150%;top:0;bottom:-40%;transform-origin:50% 41%;animation:foxyEl1Slosh 3.2s ease-in-out infinite"><svg viewBox="0 0 237 147" preserveAspectRatio="none" style="position:absolute;inset:0;width:100%;height:100%"><g style="animation:foxyEl1FlowB 4.6s linear infinite"><path d="M0 147 L0 51 L0 58.6 L3 58.1 L6 57.4 L9 56.5 L12 55.6 L15 54.5 L18 53.3 L21 52.0 L24 50.8 L27 49.5 L30 48.3 L33 47.1 L36 46.0 L39 45.1 L42 44.3 L45 43.7 L48 43.3 L51 43.0 L54 43.0 L57 43.2 L60 43.5 L63 44.1 L66 44.8 L69 45.7 L72 46.7 L75 47.8 L78 49.0 L81 50.3 L84 51.6 L87 52.8 L90 54.0 L93 55.2 L96 56.2 L99 57.1 L102 57.8 L105 58.4 L108 58.8 L111 59.0 L114 59.0 L117 58.8 L120 58.3 L123 57.7 L126 57.0 L129 56.1 L132 55.0 L135 53.9 L138 52.6 L141 51.4 L144 50.1 L147 48.9 L150 47.7 L153 46.6 L156 45.6 L159 44.7 L162 44.0 L165 43.5 L168 43.1 L171 43.0 L174 43.1 L177 43.3 L180 43.8 L183 44.4 L186 45.2 L189 46.2 L192 47.3 L195 48.4 L198 49.7 L201 50.9 L204 52.2 L207 53.4 L210 54.6 L213 55.7 L216 56.7 L219 57.5 L222 58.1 L225 58.6 L228 58.9 L231 59.0 L234 58.9 L237 58.6 L240 58.1 L243 57.4 L246 56.5 L249 55.6 L252 54.5 L255 53.3 L258 52.0 L261 50.8 L264 49.5 L267 48.3 L270 47.1 L273 46.0 L276 45.1 L279 44.3 L282 43.7 L285 43.3 L288 43.0 L291 43.0 L294 43.2 L297 43.5 L300 44.1 L303 44.8 L306 45.7 L309 46.7 L312 47.8 L315 49.0 L318 50.3 L321 51.6 L324 52.8 L327 54.0 L330 55.2 L333 56.2 L336 57.1 L339 57.8 L342 58.4 L345 58.8 L348 59.0 L351 59.0 L354 58.8 L357 58.3 L360 57.7 L363 57.0 L366 56.1 L369 55.0 L372 53.9 L375 52.6 L378 51.4 L381 50.1 L384 48.9 L387 47.7 L390 46.6 L393 45.6 L396 44.7 L399 44.0 L402 43.5 L405 43.1 L408 43.0 L411 43.1 L414 43.3 L417 43.8 L420 44.4 L423 45.2 L426 46.2 L429 47.3 L432 48.4 L435 49.7 L438 50.9 L441 52.2 L444 53.4 L447 54.6 L450 55.7 L453 56.7 L456 57.5 L459 58.1 L462 58.6 L465 58.9 L468 59.0 L471 58.9 L474 58.6 L474 147 Z" fill="#FFA24D"></path></g><g style="animation:foxyEl1Flow 2.8s linear infinite"><path d="M0 147 L0 55 L0 55.0 L3 56.0 L6 56.9 L9 57.8 L12 58.6 L15 59.3 L18 59.9 L21 60.4 L24 60.7 L27 60.9 L30 61.0 L33 60.9 L36 60.7 L39 60.3 L42 59.8 L45 59.1 L48 58.4 L51 57.5 L54 56.6 L57 55.7 L60 54.8 L63 53.8 L66 52.9 L69 52.0 L72 51.2 L75 50.6 L78 50.0 L81 49.5 L84 49.2 L87 49.0 L90 49.0 L93 49.1 L96 49.4 L99 49.8 L102 50.4 L105 51.1 L108 51.8 L111 52.7 L114 53.6 L117 54.5 L120 55.5 L123 56.4 L126 57.3 L129 58.2 L132 58.9 L135 59.6 L138 60.2 L141 60.6 L144 60.9 L147 61.0 L150 61.0 L153 60.8 L156 60.5 L159 60.0 L162 59.4 L165 58.8 L168 58.0 L171 57.1 L174 56.2 L177 55.2 L180 54.3 L183 53.4 L186 52.5 L189 51.6 L192 50.9 L195 50.2 L198 49.7 L201 49.3 L204 49.1 L207 49.0 L210 49.1 L213 49.3 L216 49.6 L219 50.1 L222 50.7 L225 51.4 L228 52.2 L231 53.1 L234 54.0 L237 55.0 L240 56.0 L243 56.9 L246 57.8 L249 58.6 L252 59.3 L255 59.9 L258 60.4 L261 60.7 L264 60.9 L267 61.0 L270 60.9 L273 60.7 L276 60.3 L279 59.8 L282 59.1 L285 58.4 L288 57.5 L291 56.6 L294 55.7 L297 54.8 L300 53.8 L303 52.9 L306 52.0 L309 51.2 L312 50.6 L315 50.0 L318 49.5 L321 49.2 L324 49.0 L327 49.0 L330 49.1 L333 49.4 L336 49.8 L339 50.4 L342 51.1 L345 51.8 L348 52.7 L351 53.6 L354 54.5 L357 55.5 L360 56.4 L363 57.3 L366 58.2 L369 58.9 L372 59.6 L375 60.2 L378 60.6 L381 60.9 L384 61.0 L387 61.0 L390 60.8 L393 60.5 L396 60.0 L399 59.4 L402 58.8 L405 58.0 L408 57.1 L411 56.2 L414 55.2 L417 54.3 L420 53.4 L423 52.5 L426 51.6 L429 50.9 L432 50.2 L435 49.7 L438 49.3 L441 49.1 L444 49.0 L447 49.1 L450 49.3 L453 49.6 L456 50.1 L459 50.7 L462 51.4 L465 52.2 L468 53.1 L471 54.0 L474 55.0 L474 147 Z" fill="#F68200"></path></g></svg></div></div><img src="img/card-el1-beaker.png" alt="" style="position:absolute;inset:0;width:100%;height:100%"></div><div style="position:absolute;left:20%;right:13%;top:18%;bottom:9.5%;overflow:hidden;border-radius:0 0 3.46cqw 3.46cqw;pointer-events:none"><span style="position:absolute;left:4%;bottom:-4%;width:1.35cqw;height:1.35cqw;border-radius:50%;border:0.38cqw solid #FFFFFF;background:rgba(255,255,255,.35);box-shadow:0 0 0.77cqw rgba(255,255,255,.4);box-sizing:border-box;opacity:0;animation:foxyEl1Bub 5.2s cubic-bezier(.4,0,.6,1) -2.91s infinite"></span><span style="position:absolute;left:9%;bottom:-4%;width:0.77cqw;height:0.77cqw;border-radius:50%;border:0.38cqw solid #FFFFFF;background:rgba(255,255,255,.35);box-shadow:0 0 0.77cqw rgba(255,255,255,.4);box-sizing:border-box;opacity:0;animation:foxyEl1Bub 4.4s cubic-bezier(.4,0,.6,1) -4.07s infinite"></span><span style="position:absolute;left:76%;bottom:-4%;width:1.15cqw;height:1.15cqw;border-radius:50%;border:0.38cqw solid #FFFFFF;background:rgba(255,255,255,.35);box-shadow:0 0 0.77cqw rgba(255,255,255,.4);box-sizing:border-box;opacity:0;animation:foxyEl1Bub 5.8s cubic-bezier(.4,0,.6,1) -4.04s infinite"></span><span style="position:absolute;left:84%;bottom:-4%;width:0.77cqw;height:0.77cqw;border-radius:50%;border:0.38cqw solid #FFFFFF;background:rgba(255,255,255,.35);box-shadow:0 0 0.77cqw rgba(255,255,255,.4);box-sizing:border-box;opacity:0;animation:foxyEl1Bub 4.8s cubic-bezier(.4,0,.6,1) -0.49s infinite"></span><span style="position:absolute;left:90%;bottom:-4%;width:0.96cqw;height:0.96cqw;border-radius:50%;border:0.38cqw solid #FFFFFF;background:rgba(255,255,255,.35);box-shadow:0 0 0.77cqw rgba(255,255,255,.4);box-sizing:border-box;opacity:0;animation:foxyEl1Bub 6.2s cubic-bezier(.4,0,.6,1) -1.06s infinite"></span><span style="position:absolute;left:40%;bottom:-4%;width:0.58cqw;height:0.58cqw;border-radius:50%;border:0.38cqw solid #FFFFFF;background:rgba(255,255,255,.35);box-shadow:0 0 0.77cqw rgba(255,255,255,.4);box-sizing:border-box;opacity:0;animation:foxyEl1Bub 3.6s cubic-bezier(.4,0,.6,1) -0.63s infinite"></span><span style="position:absolute;left:56%;bottom:-4%;width:0.77cqw;height:0.77cqw;border-radius:50%;border:0.38cqw solid #FFFFFF;background:rgba(255,255,255,.35);box-shadow:0 0 0.77cqw rgba(255,255,255,.4);box-sizing:border-box;opacity:0;animation:foxyEl1Bub 4.2s cubic-bezier(.4,0,.6,1) -2.56s infinite"></span><span style="position:absolute;left:14%;bottom:-4%;width:0.58cqw;height:0.58cqw;border-radius:50%;border:0.38cqw solid #FFFFFF;background:rgba(255,255,255,.35);box-shadow:0 0 0.77cqw rgba(255,255,255,.4);box-sizing:border-box;opacity:0;animation:foxyEl1Bub 5s cubic-bezier(.4,0,.6,1) -1.0s infinite"></span></div></div><div style="position:absolute;right:7.69cqw;bottom:5.77cqw;display:flex;flex-direction:column;align-items:center;gap:1.54cqw"><svg viewBox="0 0 28 34" style="width:5.96cqw;height:7.31cqw" fill="none" stroke="#EB6A2E" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 5v24M8 5h9a5.5 5.5 0 0 1 0 11H8M8 16h10a6.5 6.5 0 0 1 0 13H8M12 1.5v3.5M16.5 1.5v3.5M12 29v3.5M16.5 29v3.5"></path></svg><span style="font-weight:700;font-size:2.5cqw;letter-spacing:.32em;color:#BDBDBD">BEARER</span></div></div>';
  /* The design this phone gives the cards it sets up, written on its own file
   * for each (the card itself does not yet carry one): a card of this phone's
   * is drawn as OBP, and a card read at it as a till as Flash's. */
  FC_SETUP_DESIGN = 'OBP';

  /* The design to draw a card in: the one it names (a digit code, or an old
   * code through FC_DESIGN_ALIASES), where it names one this build can draw,
   * and FC_DESIGN otherwise. */
  fcDesignOf(card) {
    let code = String((card && card.design) || '').toUpperCase();
    if (Object.prototype.hasOwnProperty.call(this.FC_DESIGN_ALIASES, code)) code = this.FC_DESIGN_ALIASES[code];
    return (/^(\d{3}|FL1|OBP)$/.test(code) && this.FC_DESIGNS[code]) ? code : this.FC_DESIGN;
  }

  /* What has been done with this card, as this phone knows it: the history
   * screen, with only the entries that name it, and, for a card this phone
   * owns, the card's own receipts of payments it made at somebody else's
   * phone, as this phone read them at its last tap here (26v-card-receipts.js). */
  /* Its FILTER and SEARCH are HISTORY's (16-history-lists.js), with no MINTS: the filter is the card's own (`histCard*`), cleared
   * each time the list is opened, and HISTORY's is left as it was. `unit` ('usd' or 'sat'): opened from one of the pills of a card
   * that holds both, that currency's rows, by the filter's CURRENCY, as home's pills open HISTORY (`goHistoryIn`). */
  fcHistory(unit) {
    const fc = this.state.fc;
    if (!fc || !fc.key) return;
    const both = (unit === 'usd' || unit === 'sat') && !!(fc.v123 && fc.bal && this.fcTwoUnits && this.fcTwoUnits(fc));
    this.setState(p => ({ screen: 'history', stack: p.stack.concat([p.screen]), histCard: fc.key, histCid: null,
      histCardKind: 'all', histCardOffCur: both ? [unit === 'usd' ? 'sat' : 'usd'] : [], histCardOffNet: [], histCardFrom: '', histCardTo: '',
      histCardDateNote: '', histSearch: false, histFindText: '', histFind: null, histFilterOpen: false }));
    this.loadHistory();
  }

  /* ---- RESET CARD (software 1.17) --------------------------------------------
   *
   * RESET, the first of the row under the card's screen, for its owner. One warning, then one tap: the money on the card comes off to this
   * phone and the card is reset, in that tap (the wallet's `cardEmptyAndReset`; an empty card is just `cardReset`). A locked
   * card, or one that holds money and has a PIN, asks for the PIN first, on the pad. The card is then another card: it has
   * no owner and no PIN, a key of its own, and nothing this phone knew of the old one is kept, so the screen does not stay
   * on it: Home, with a line. */
  fcReset() {
    const fc = this.state.fc;
    if (!fc) return;
    if (!fc.owner) { this.fcFailed({ card: 'no-owner', message: 'This card has no owner, so there is nothing to reset.' }); return; }
    // a locked card is not asked whether this phone is its owner; its own word is the proof, at the tap
    if (fc.ownedHere === false && !fc.locked) { this.fcFailed({ card: 'not-owner' }); return; }
    // the money comes off at the card's own mint
    if ((this.fcAnyMoney(fc) || fc.spentOn) && !this.fcReady('Resetting a card')) return;
    // (decision 5: a deposit to its printed code that may still be on its way is asked about first, 26z-qr-claim.js)
    if (this.fcQrResetWarn && !this._fcQrWarned) { this.fcQrResetWarn(fc.key, () => { this._fcQrWarned = true; try { this.fcReset(); } finally { this._fcQrWarned = false; } }); return; }
    this.blockedCard('fc-reset', {
      tone: 'warn', title: 'RESET CARD',
      reason: 'This takes the card back to how it was in its packet. Its PIN, its owner, its limits and its log are wiped, and it gets a new key. It is then anyone\u2019s to set up.\n\n'
        /* (said as a figure once the mint has answered, which is what the card can spend; while it is still being asked, the card's own
         * figure may count pieces the mint has spent, so it is said in words: the tap asks the mint itself before anything moves) */
        + (!this.fcAnyMoney(fc) ? '' : fc.check === 'asking' ? 'What the mint says is unspent on it comes off to this phone first.\n\n'
          : 'The ' + this.fcWholeWords(fc) + ' on it ' + (/ and /.test(this.fcWholeWords(fc)) ? 'come' : 'comes') + ' off to this phone first.\n\n')
        + (fc.spentOn ? 'What the mint says is already spent is cleared off it too.\n\n' : '')
        + 'This cannot be undone.\n\nDo you wish to continue?',
      retry: 'CONTINUE', go: () => this.fcResetGo(),
      shut: { label: 'CANCEL' },
    });
  }

  fcResetGo() {
    const fc = this.state.fc;
    if (!fc) return;
    // the PIN is the card's, for the money to come off and for a locked card; an empty one that is not locked is reset with this phone's proof alone
    /* (and for pieces the mint has spent that are still on the card, `spentOn`: the card lets them go only by signing for them, under its
     * PIN, and is not reset while it counts them) */
    if (!(fc.locked || this.fcAnyMoney(fc) || fc.spentOn)) { this.fcResetRun(''); return; }
    this.fcPinOr({
      title: 'CARD PIN',
      subtitle: (this.fcAnyMoney(fc) && fc.check === 'asking') ? 'To take what the mint says is unspent off the card and reset it.'
        : this.fcAnyMoney(fc) ? 'To take ' + this.fcWholeWords(fc) + ' off the card and reset it.'
        : fc.spentOn ? 'To clear what the mint says is spent and reset the card.' : 'To reset the card. It is locked.',
      cta: 'RESET CARD',
      // (the card on the screen as the pad opens: the PIN goes to it, whatever card's screen is up when it is typed, `fcFlowStart`)
    }, (pin) => this.fcResetRun(pin, this.fcFlowStart(pin, fc.key || undefined)));
  }

  /* (`flow`: RESET's ActiveCardFlow where this is its TAP AGAIN, `fcCheckFirst`: the PIN goes to the card it began on alone, CRD-C3) */
  fcResetRun(pin, flow) {
    const W = this.fcW();
    const fc = this.state.fc;
    if (!W || !fc) return;
    const f = flow || this.fcFlowStart(pin, fc.key || undefined);
    if (this.fcFlowPinGone(pin, f, () => this.fcReset())) return;
    const money = this.fcAnyMoney(fc);
    // (the money, or the spent pieces, come off under its limits lifted and put back: the one yes says so)
    /* (the mint's word on the card's pieces first, with no card held: the tap signs them all, resets the card, and only then, the card let go,
     * is what it signed swapped into this phone; M3) */
    ((money || fc.spentOn) ? this.fcWordFirst() : Promise.resolve()).then(() => this.fcApprove(Object.assign({ label: 'reset' }, (money || fc.spentOn) ? { lift: true } : {}))).then(() => this.fcTap({ pinGen: (pin && pin === f.pin) ? f.lock : undefined, flow: 'reset', amount: (money && fc.check !== 'asking') ? this.fcWholeStage(fc) : '', warm: money || !!fc.spentOn },
      (link, on, progress) => {
        // the card is held through the money coming off and the reset: the steps that say it may go are not said
        const held = (step, info) => { if (step !== 'done' && step !== 'checking') on(step, info); };
        on('resetting');
        return W.cardEmptyAndReset(link, { pin: pin || undefined, on: held, progress, dropUnchecked: this.fcDropOkFor(), only: f.card });
      }))
      .then((r) => {
        if (r && r.hash) this.txIsNew(r.hash);
        if (r && r.withdrew > 0) this.fcMoved({});
        // (the printed code's viewing key and what was filed for it, let go here: its next holder's deposits are not this phone's)
        if (this.fcQrGivenAway) this.fcQrGivenAway(f.card || fc.key);
        // the card on show is not that card any more
        this._fcCard = null;
        this.setState({ fc: null, screen: 'home', stack: [], flow: 'receive', amount: '', unit: 'USD' });
        this.haptic && this.haptic('success');
        // (the swap of what came off, made once the card was let go, not answered yet: it lands when the mint answers)
        this.toast(r && r.swapWaiting ? 'The card is reset. Its money comes into this phone when the mint answers.' : 'The card is reset.');
      }, (e) => {
        if (this.fcCheckFirst(e, () => this.fcResetRun(pin, f))) return;
        /* The money came off and the reset did not: the card is empty and this phone has the money. The next tap finishes it. */
        if (e && e.withdrew > 0) {
          if (e.hash) this.txIsNew(e.hash);
          this.fcMoved({});
          if (this.state.fc) this.setState({ fc: Object.assign({}, this.state.fc, { balance: 0, count: 0 }, this.state.fc.bal ? { bal: { usd: 0, sat: 0 } } : {}) });
          this.haptic && this.haptic('warning');
          // (in the currency it came off in, and a card of both its other apart: `e.unit`, `e.also`)
          const came = [this.fcBoth(e.withdrew, e.unit === 'usd' ? 'usd' : 'sat')].concat((Array.isArray(e.also) ? e.also : []).filter((x) => x && this.fcAmt(x) > 0)
            .map((x) => this.fcBoth(this.fcAmt(x), x.unit === 'usd' ? 'usd' : 'sat'))).join(' and ');
          this.blockedCard('fc-reset-part', {
            tone: 'warn', title: 'EMPTY, BUT NOT RESET',
            reason: came + ' came off the card into this phone. The card is not reset yet: tap it again to finish.',
            chip: 'Hold it still until the phone says to remove it.',
            retry: 'TAP CARD', go: () => this.fcResetGo(), shut: { label: 'LATER' },
          });
          return;
        }
        // (a pickup from its printed code not finished: the card refuses a reset, 6A8D, until it is, SPEC.md 5.8)
        if (e && e.sw === '6a8d' && W.cardQrBusy && W.cardQrBusy(f.card || fc.key)) { this.toast('This card is finishing an old pickup. Try again in a few minutes.', true); return; }
        this.fcFailed(e, { resetting: true, again: () => this.fcResetGo() });
      });
  }

  /* ---- FOXY CARD on the send screen -----------------------------------------------
   *
   * Money onto a card held to this phone, any card: the amount first (the keypad every amount is typed on), then its PIN, then the card
   * (the keeper, 2026-12-02, option B: amount, PIN, tap, with the PIN bound to whichever card is tapped; in place of 2026-11-24's card
   * first, then PIN), and the card is never held while the mint is asked (the keeper's rule of 2026-11-21). Two taps: the first proves
   * the card (AUTH), checks it is set up with a PIN and at this phone's mint in the unit sent, and only then binds the PIN to its key
   * (`only`), shows it (VERIFY_PIN) and asks its keys for the load's date (GROUP_KEYS), and lets it go; the mint makes the pieces for
   * that card's key with no card held; the second tap writes them under the PIN, held to the same card (`fcSendLoad`). A PIN typed
   * before the app locked is never sent after it is unlocked (`pinGen`). A card this phone knows to have no PIN is read first, with
   * no pad (`fcSendPinFirst`); a card that turns out to want its PIN with none typed ends the first sheet asking for it, bound to it
   * (`pinFor`, TAP AGAIN), as before.
   * A tap that fails after they were made leaves them owed to the card, and the way to finish is the same as for any money
   * owed (`fcWriteRun`, `fcWriteAsk`). */
  fcSendCard() {
    if (!this.fcW()) return;
    if (this.offlineNow()) { this.offlineNo('Putting money on a card'); return; }
    this.fcAmount('cardSend');
  }

  // `pinFor`: the key of the card that asked for its PIN (TAP AGAIN): the PIN typed goes to that card alone (re-review N1, 2026-11-24)
  // (none: the PIN asked before any tap, bound to the card tapped next once it has passed `fcSendPinOk`, the keeper's option B)
  fcSendAsk(sats, unit, alt, pinFor) {
    // asked by the card after its tap, the pad says TAP AGAIN; before any tap, TAP CARD
    const tapped = !!(this._fcTaps > 0) || this._fcSendTapped === true;
    this._fcSendTapped = false;
    this.fcAskPin({
      title: 'CARD PIN',
      subtitle: 'To put ' + this.fcBoth(sats, unit) + ' on the card.',
      cta: tapped ? 'TAP AGAIN' : 'TAP CARD',
    // (the lock's number as the PIN is typed: a lock after it, and the PIN is never sent, `pinGen`)
    }, (pin) => this.fcSendRun(sats, pin, unit, alt, undefined, pinFor, this.fcPinGen()));
  }

  /* Whether SEND > FOXY CARD asks the PIN before the card is tapped (the keeper, 2026-12-02, option B): yes, except where the card most
   * likely to be held to it (the last card read in this run, `cardLastRead`, where that is one of this phone's own on file or the card on
   * screen) is known to have no PIN, or to be at another mint. A PIN typed for a card that turns out to have none is never sent to it (`fcSendRun`). */
  fcSendPinFirst() {
    const W = this.fcW();
    const known = /** @type {any} */ ((W && W.cardsKnown) ? W.cardsKnown() : null) || {};
    const last = (W && W.cardLastRead) ? W.cardLastRead() : null;
    const fc = this.state.fc;
    const likely = !!(last && last.info && last.key) && (Object.prototype.hasOwnProperty.call(known, last.key) || !!(fc && fc.key === last.key));
    if (!likely) return true;
    // (a card known to be at another mint is read first: its PIN would not be sent to it in that tap, and its own way asks it, `fcSendPinOk`)
    if (last.mint && W && W.mintUrl && this.fcMintKey(last.mint) !== this.fcMintKey(W.mintUrl)) return false;
    return last.info.pinSet !== false;
  }

  /* The checks a card held up must pass before a PIN typed ahead of the tap is sent to it (the keeper, 2026-12-02, option B), each made
   * in the tap before VERIFY_PIN: it proved itself in this tap (AUTH, `cardLook`), it is set up and has a PIN, and its money is at this
   * phone's mint (the unit is `fcSendGuard`'s, and a card at another mint goes `fcXlAway`'s way with no PIN sent). '' where it passes,
   * or what it failed. And it takes money now: not locked, its PIN not blocked, and a card before 1.23 (no `units`) that this phone
   * does not hold is sent its record's unit (`unit`, `alt` as `fcSendGuard` has them; outside review of Build 31, M10). */
  fcSendPinOk(card, unit, alt) {
    const W = this.fcW();
    if (!card || card.proved !== true) return 'auth';
    if (!card.info || !card.info.setUp || !card.info.pinSet) return 'set-up';
    if (card.info.locked) return 'locked';
    if (card.info.pin === 'blocked') return 'blocked';
    const at = card.record && card.record.mint;
    if (!W || !at || !W.mintUrl || this.fcMintKey(at) !== this.fcMintKey(W.mintUrl)) return 'mint';
    if (unit && !card.info.units && !(W.cardHold && W.cardHold(card))) {
      const own = card.record && card.record.unit === 'usd' ? 'usd' : 'sat';
      if (own !== (unit === 'usd' ? 'usd' : 'sat') && !(own === 'sat' && alt)) return 'unit';
    }
    return '';
  }

  // whether a PIN typed with the PIN number at `gen` (`fcPinGen`) is out of date: the app locked or was put away since, or is locked now
  fcPinStale(gen) {
    return !!this._pinLocked || (gen !== undefined && gen !== null && gen !== this.fcPinGen());
  }

  /* ---- a card PIN held by the page (the design change after the third bypass of the lock's check: the review of b30/card-pin-till-fix)
   * Every card PIN the page keeps, for a TAP CARD, a TRY AGAIN, a screen's next step, a sheet, a timer or the change tap after a payment,
   * is a held value made as the pad answers (`fcAskPin`), never the PIN's digits: the wallet's `cardPinHold`. It is read in one place,
   * `fcPinRead` (the wallet's `cardPinRead`), which gives '' once the app has been locked or put away since it was typed: both raise the
   * one PIN number (`fcPinsForget` → `cardPinsForget`, `fcPinGen`). The wallet reads it the same way as it seals it for the card
   * (`cardPinHex`), so a path that forgets to ask `fcPinStale` still sends nothing typed before a lock. */
  fcPinHold(pin) {
    const W = window.FoxyWallet;
    return (W && W.cardPinHold) ? W.cardPinHold(pin) : '';
  }

  // the one accessor: the PIN a holder keeps, or '' after a lock or a put-away since it was typed, or while the app is locked
  fcPinRead(h) {
    const W = window.FoxyWallet;
    if (!h || this._pinLocked || !(W && W.cardPinRead)) return '';
    return W.cardPinRead(h);
  }

  // whether a PIN kept from the PIN number `gen` must not be sent: a lock or a put-away since (`fcPinStale`), or a holder that no longer reads
  fcPinOld(pin, gen) {
    return !!pin && (this.fcPinStale(gen) || !this.fcPinLive(pin));
  }

  // the holder itself where it still reads, '' where it does not: what a step about to send it passes on
  fcPinLive(h) {
    return (h && this.fcPinRead(h)) ? h : '';
  }

  // whether two PINs typed on the pad are the same (a new PIN typed twice); neither is kept
  fcPinSame(a, b) {
    const x = this.fcPinRead(a);
    return !!x && x === this.fcPinRead(b);
  }

  // the PIN number: raised by the lock and by a put-away (`fcPinsForget`); a PIN typed under another is out of date (`fcPinStale`)
  fcPinGen() {
    const W = window.FoxyWallet;
    return (W && W.cardPinGen) ? W.cardPinGen() : 0;
  }




  /* `unit`: the balance the money comes from ('usd' from this phone's dollars), which the card held to the phone must hold:
   * the wallet refuses one of the other kind before anything is made for it (`cardPrepare`, `wrong-unit`). `alt`: typed in
   * dollars, what a bitcoin card is loaded with instead ({ sats, have }: the sats at this phone's price, and its bitcoin);
   * a dollar card typed in sats is refused as ever. */
  /* `fig`: { usd, sat }, where the send was not started in either balance (unit ''): the figure in each, and the currency is chosen
   * once the card is read (`fcSendUnit`). `pinFor`: the card the PIN was typed for, the one read first that asked for it (TAP AGAIN);
   * another card held up is refused before anything is asked of it (`wrong-card`). With a PIN and no `pinFor` (typed before the tap,
   * the keeper's option B, 2026-12-02), the PIN is bound to the card tapped, once it passes `fcSendPinOk`. `pinGen`: the lock's number
   * as the PIN was typed (`fcPinStale`). */
  fcSendRun(sats, pin, unit, alt, fig, pinFor, pinGen) {
    const W = this.fcW();
    if (!W) return;
    const made = null;
    const typedUsd = this.state.unit !== 'SATS';
    // the dollars typed, exactly, for a dollar card at another mint (`fcXlSend`), whatever balance the figure was sent in
    const cents = (typedUsd && this.state.screen === 'amount' && this.centsTyped) ? this.centsTyped() : 0;
    let away = null;
    this.fcTap({ flow: 'load', amount: unit ? this.stageMoney(sats, unit) : typedUsd ? this.stageMoney(fig.usd, 'usd') : this.stageMoney(fig.sat, 'sat'), warm: true },
      (link, on) => {
        on('mint');
        return W.cardLook(link, { short: true }).then((card) => {
          // the card has been tapped for this send: a PIN asked after this says TAP AGAIN (`fcSendAsk`)
          this._fcSendTapped = true;
          // a PIN typed for one card, and another held up: nothing is asked of it (re-review N1). A PIN is typed only after its card
          // was read (`pinFor`), so a PIN with no card it was typed for is refused the same way
          if (pin && pinFor && card.key !== pinFor) {
            const wc = /** @type {any} */ (new Error('That is not the card that asked for its PIN. Nothing was asked of it.'));
            wc.card = 'wrong-card';
            throw wc;
          }
          // (a card that did not prove itself in this tap is never shown a PIN: the read proves it, `cardLook`, and this says so again)
          if (pin && card.proved !== true) {
            const na = /** @type {any} */ (new Error('That card could not prove it is the card it says it is.'));
            na.card = 'not-a-card';
            throw na;
          }
          /* A new card, with no PIN and no owner, of software 1.22: the first phone that sends it money sets it up for its holder
           * (`fcSendSetUp`). The sheet ends calmly, nothing made, and the set-up's steps come up. */
          // (a new card of 1.21 takes no money with no owner: its holder sets it up on a Foxy of their own first)
          if (!card.info.setUp && !card.info.pinSet && !card.info.owner && card.info.pinFirst && !card.info.guests) {
            const o = /** @type {any} */ (new Error('This card is new, and its software cannot be set up on somebody else\u2019s phone. Its holder sets it up on their own Foxy first.'));
            o.card = 'old-card';
            throw o;
          }
          /* And a set-up cut short (1.22): a card with a PIN and no record yet, which any phone takes up again, or one this phone began
           * for its holder and did not finish (`forHolder`: its record written, the holder's two numbers perhaps not), while it is
           * empty. Its steps come up again; where the card has its record, its PIN is the holder's already and is asked once. */
          /* (a card 3.3 with a record read with no PIN to read says none of its places, `placesHidden`: what it holds is not known, so it
           * is not taken for empty; outside review of Build 32, L7a. One with no record holds nothing, hidden or not) */
          const empty = !(card.info.unspent > 0) && !card.info.changeOwed && !(card.info.placesHidden && card.info.hasRecord);
          const cut = !!card.info.guests && !card.info.owner && !card.info.locked && !!card.info.pinSet && empty
            && (!card.info.hasRecord || (!!card.forHolder && card.info.pin !== 'blocked'));
          if ((!card.info.setUp && !card.info.pinSet && !card.info.owner && card.info.guests && !card.info.locked) || cut) {
            const n = /** @type {any} */ (new Error('The card is new.'));
            n.card = 'needs-set-up';
            n.sheetText = cut ? 'Finish setting up the card' : 'Set up the card first';
            // (and its key, for the name typed for it on NAME CARD, 26j-card-wheel.js `fcNameSettle`)
            // (a PIN on a card with any record is kept by the card, the card maker's design-only record among them: `recordSet`)
            n.info = Object.assign({}, card.info, { keepPin: cut && !!(card.info.hasRecord || card.info.recordSet), key: card.key });
            throw n;
          }
          /* A card whose money is at another mint than this phone's: loaded there, online, from this phone's balance (`fcXlBegin`), with
           * what it costs shown first. Nothing is made here, and the sheet ends calmly. */
          if (this.fcXlAway(card)) {
            away = card;
            const xa = /** @type {any} */ (new Error('This card’s money is at another mint.'));
            xa.card = 'xl-away';
            xa.sheetText = 'Card read';
            /* (its PIN typed before the read is not sent to it: a card at another mint than the amount's fails the PIN's checks, the
             * keeper's option B, 2026-12-02. Its keys are asked under its PIN in a tap of the load's own, `fcXlKeys`) */
            pin = '';
            throw xa;
          }
          /* Not started in a currency: the card's own (one currency), or, for a card that takes both, the one of this phone's that can
           * pay, or the question which where both can: the sheet ends calmly, nothing made, and the CURRENCY screen asks. */
          if (!unit && fig) {
            const pick = this.fcSendUnit(card, fig);
            if (pick.ask) {
              const q = /** @type {any} */ (new Error('Which currency to send.'));
              q.card = 'choose-unit';
              q.sheetText = 'Choose a currency';
              q.pinSet = !!card.info.pinSet;
              q.key = card.key;
              throw q;
            }
            unit = pick.unit;
            sats = fig[unit];
            alt = null;
          }
          // a card set up for the other currency alone is refused before anything is made for it (its PIN may have been typed ahead of the read)
          if (unit) this.fcSendGuard(card, unit, alt);
          // (a PIN for a card that, read again, says it has none: not sent to it)
          if (pin && !card.info.pinSet) pin = '';
          /* The PIN's checks, made before VERIFY_PIN (the keeper, 2026-12-02, option B; `fcSendPinOk`): proved, set up, with a PIN, at this
           * phone's mint, in the unit sent (`fcSendGuard`, above). A card that fails one is refused, and the PIN is not sent to it. */
          if (pin) {
            const why = this.fcSendPinOk(card, unit, alt);
            if (why) {
              pin = '';
              const say = {
                auth: ['not-a-card', 'That card could not prove it is the card it says it is.'],
                locked: ['locked', 'This card is locked: nothing more can be written to it.'],
                blocked: ['blocked', 'This card is blocked: its PIN was typed wrong too many times.'],
                unit: ['wrong-unit', card.record && card.record.unit === 'usd' ? 'This card holds dollars, so it is loaded from your dollars.' : 'This card holds bitcoin, so it is loaded from your bitcoin.'],
              }[why] || ['no-record', 'Set this card up first.'];
              const ns = /** @type {any} */ (new Error(say[1]));
              ns.card = say[0];
              throw ns;
            }
            // and a PIN typed before the app locked is never sent after it is unlocked: let go, and the tap ends as a cancel
            if (this.fcPinStale(pinGen)) {
              pin = '';
              console.log('[foxy] card: the app locked after the PIN was typed; it is not sent');
              throw Object.assign(new Error('No card was tapped.'), { card: 'cancelled', quiet: true, locked: true });
            }
            // bound to this card at once: what is asked under the PIN, here and in the write, is asked of it alone (`only`)
            pinFor = card.key;
          }
          // a card that has a PIN is asked for it before any money is made for it: the sheet ends saying so
          if (card.info.pinSet && !pin) {
            const x = /** @type {any} */ (new Error('The card wants its PIN first.'));
            x.card = 'pin-needed';
            x.sheetText = 'Enter the card\u2019s PIN';
            // (the card that asks: its PIN, typed next, goes to it alone, `pinFor`)
            x.key = card.key;
            throw x;
          }
          /* the card's keys for the load's date, under the PIN in this tap, where this phone does not hold them (`cardKeysAsk`); and the
           * card let go: the mint makes its pieces with no card held, and they go on in a tap of their own (`fcSendLoad`) */
          // (to the card the PIN was typed for, `pinFor`, the card read first)
          // (and, for sats to a dollar card with no owner, its rate in the same tap: refused before anything is made where it has a limit and none)
          // (the unit loaded: a dollar card is loaded in the unit sent, `fcSendPrepare`; `alt` is a bitcoin card's sats, and a bitcoin card has no rate to ask)
          return (W.cardKeysAsk ? W.cardKeysAsk(link, card, pin, { only: pinFor, unit }) : Promise.resolve()).then(() => ({ card, unit, sats, alt }));
        });
      })
      .then((r) => {
        this.fcSendLoad(r.card, r.sats, r.unit, r.alt, pin || '', { pinGen: pinGen });
      }, (e) => {
        if (e && e.card === 'xl-away' && !made && away) { this.fcXlSend(away, pin, sats, unit, alt, fig, typedUsd, cents); return; }
        if (e && e.card === 'choose-unit' && !made && fig) {
          this.fcPickUnit({ question: 'SEND WHICH TO THE CARD?', foot: 'This card holds dollars and bitcoin. You are asked when both could pay.',
                            short: { usd: fig.usd > this.fcHave('usd') ? 'NOT ENOUGH' : '', sat: fig.sat > this.fcHave('sat') ? 'NOT ENOUGH' : '' },
                            why: 'This phone does not hold that much of it.' },
                          (u) => { if (e.pinSet) this.fcSendAsk(fig[u], u, null, e.key); else this.fcSendRun(fig[u], '', u, null); });
          return;
        }
        // (not started in a currency, and decided by the card: what is asked again is in the one decided)
        if (e && e.card === 'pin-needed' && !pin && !made) { this.fcSendAsk(sats, unit || 'sat', alt, e.key); return; }
        /* (WELCOME TO YOUR FOXY CARD first, the one way into any card's set-up, 26j-card-wheel.js `fcWelcomeSend`: its SET UP CARD is
         * the set-up for the holder, with what is being sent) */
        if (e && e.card === 'needs-set-up' && !made) {
          // (a new card, not started in a currency: the one typed in, where this phone holds it)
          if (!unit && fig) { const u = typedUsd && fig.usd > 0 && fig.usd <= this.fcHave('usd') ? 'usd' : 'sat'; this.fcWelcomeSend(fig[u], u, null, e.info); return; }
          this.fcWelcomeSend(sats, unit, alt, e.info);
          return;
        }
        if (made) {
          // the pieces exist and are owed to that card; they go on at its next tap
          this.refreshBalance();
          this.loadHistory();
          if (e && (e.card === 'cancelled' || e.card === 'gone')) {
            this.setState({ screen: 'home', stack: [], flow: 'receive', amount: '', unit: 'USD' });
            this.fcStillWaiting({ noPin: !pin });
            return;
          }
          this.fcFailed(e, { again: () => ((e && e.card === 'wrong-pin') ? this.fcWriteAsk({}) : this.fcWriteRun(pin || '', pin ? { pinGen } : {})) });
          return;
        }
        this.fcFailed(e, { again: () => (pin ? this.fcSendAsk(sats, unit || 'sat', alt, pinFor) : this.fcSendRun(sats, '', unit, alt, fig)) });
      });
  }

  // what this phone holds to send in `unit`: cents of its dollars, or its sats
  fcHave(unit) {
    return unit === 'usd' ? Math.max(0, Math.round(Number(this.state.balUsdCents) || 0)) : Math.floor((this.balNow() && this.balNow().sats) || 0);
  }

  /* A card of 1.23 its owner set up on this phone to hold one currency (`cardHold`) takes that one alone from here: the other is refused
   * before anything is made, and before its PIN is asked, in the wallet's words for a card of the other kind. A bitcoin card typed in
   * dollars is loaded with their sats (`alt`). A card set up for both, or holding both, is never refused here: it takes either. */
  fcSendGuard(card, unit, alt) {
    const W = this.fcW();
    const only = (W && W.cardHold && W.cardHold(card)) || '';
    const from = unit === 'usd' ? 'usd' : 'sat';
    if ((only === 'usd' || only === 'sat') && from !== only && !(only === 'sat' && alt)) {
      const wu = /** @type {any} */ (new Error('This card holds ' + (only === 'usd' ? 'dollars' : 'bitcoin') + ', so it is loaded from your '
        + (only === 'usd' ? 'dollars' : 'bitcoin') + '.'));
      wu.card = 'wrong-unit';
      wu.cardUnit = only;
      throw wu;
    }
  }

  /* SEND > FOXY CARD not started in a currency (`fig`: the figure in each): which the card read takes it in. A card of software 1.23 that
   * takes both (its owner set it up here for both, or it holds both or may: `cardHold`, `cardUnits`) is sent the one of this phone's
   * balances that covers the figure, or asks which (`ask`) where both do; any other card its own currency, as it always was (a one-currency
   * card of 1.23 its owner set up here: that one). Where nothing covers it, the currency that came nearest, and the wallet says it is short. */
  fcSendUnit(card, fig) {
    const W = this.fcW();
    const hold = (W && W.cardHold && W.cardHold(card)) || '';
    const both = this.fcTakesBoth(card);
    const own = (hold === 'usd' || hold === 'sat') ? hold : (card && card.record && card.record.unit === 'usd') ? 'usd' : 'sat';
    if (!both) return { unit: own };
    const covers = ['usd', 'sat'].filter((u) => fig[u] > 0 && fig[u] <= this.fcHave(u));
    if (covers.length === 2) return { ask: true };
    if (covers.length === 1) return { unit: covers[0] };
    return { unit: this.state.unit === 'SATS' ? 'sat' : (fig.usd > 0 ? 'usd' : 'sat') };
  }

  // whether the card read takes both currencies: a card of 1.23 set up for both, or holding both or able to (`cardHold`, `cardUnits`, `cardBoth`)
  fcTakesBoth(card) {
    const W = this.fcW();
    const hold = (W && W.cardHold && W.cardHold(card)) || '';
    const cu = (W && W.cardUnits && W.cardUnits(card)) || null;
    const v123 = !!(card && card.info && card.info.units);
    return v123 && hold !== 'usd' && hold !== 'sat' && (hold === 'both' || !!(cu && cu.length === 2) || !!(W && W.cardBoth && W.cardBoth(card)));
  }

  /* The pieces for the card held to the phone, in its unit (`fcSendRun`). Typed in dollars, a bitcoin card is loaded with the sats
   * those dollars are at this phone's price, from this phone's bitcoin (`alt`). */
  fcSendPrepare(card, sats, unit, alt) {
    const W = this.fcW();
    this.fcSendGuard(card, unit, alt);
    /* A card of software 1.23 takes the currency sent where it holds it already, or where it is its record's: dollars onto its dollars,
     * as they are (a new currency on it is its holder's to start, and a phone that is not its owner would be refused). */
    const cu = W.cardUnits ? W.cardUnits(card) : null;
    if (cu && (unit === 'usd' || unit === 'sat') && cu.some((x) => x.unit === unit)) return W.cardPrepare(card, sats, { unit });
    // (a card this phone holds as dollars, by its record or by what its owner set it up here to hold, is loaded with the dollars typed)
    const holdsUsd = !!(card.record && card.record.unit === 'usd') || !!(W && W.cardHold && W.cardHold(card) === 'usd');
    if (unit === 'usd' && !holdsUsd && alt) {
      /* a bitcoin card, typed in dollars: its sats, from this phone's bitcoin, checked as the keypad checks them. Worked out again here
       * from the cents typed (`sats`) at this phone's own price (`fcRatePrice`, none older than a day), not at the price of NEXT, which
       * offline is the last one seen, of any age. */
      const p = this.fcRatePrice ? this.fcRatePrice() : 0;
      alt.sats = p > 0 ? Math.round(Number(sats) / 100 / p * 1e8) : 0;
      if (!(alt.sats > 0)) {
        const np = /** @type {any} */ (new Error('This phone has no Bitcoin price to load the card at. Type the amount in sats.'));
        np.card = 'wrong-unit';
        // (the card's unit, which the screen's words are chosen by, `fcFailed`: this is a bitcoin card)
        np.cardUnit = 'sat';
        np.noPrice = true;
        throw np;
      }
      if (alt.sats > alt.have) {
        const short = /** @type {any} */ (new Error('You have ' + this.fcBoth(alt.have) + '.'));
        short.card = 'bad-amount';
        throw short;
      }
      return W.cardPrepare(card, alt.sats);
    }
    return W.cardPrepare(card, sats, unit ? { unit } : undefined);
  }

  /* ---- a card at another mint, loaded from this phone ---------------------------------------------------------------
   *
   * SEND > FOXY CARD (home) and ADD FUNDS (the card's screen) for a card whose money is at another mint than this phone's. Its money
   * stays where it is: this phone's money goes there by Lightning and is made into pieces for the card at the card's mint (the wallet's
   * `cardLoadQuote`, `cardLoadAcross`, 08a-flashcard.js). The card is read once (SEND's tap, or the card on screen), and then:
   *
   *   the confirmation (`fcXlSpec`)  what goes on the card, the most that leaves this phone, the fee and the two mints, asked of both
   *                                  mints before anything moves; where this phone cannot cover it, said, with the button greyed;
   *   PUT ... ON CARD                the card's PIN, where it wants one and it was not typed after SEND's read of it (`pinFor`); the
   *                                  owner's own proof on its screen where the card
   *                                  takes it (`fcAddPin`'s rule); on a phone that is not the card's holder, a tap in which the
   *                                  card gives its keys for the load under the PIN (`fcXlKeys`), before anything moves; then the
   *                                  crossing, with this phone visiting the card's mint for the claim and the pieces (`cardVisit`),
   *                                  and one tap that writes them under the PIN;
   *   home                           this phone goes home after the tap, whatever it did (`fcXmHome`); SEND ends at Home, ADD FUNDS
   *                                  on the card's screen.
   *
   * This phone pays every fee, as it pays a move between its own mints. A tap that does not take the pieces leaves them owed to the
   * card and written at its next tap, from any mint (`_fcXmAt`). A melt not answered is held as any is, and the sweeps settle it. Offline
   * nothing is asked of anybody: between two mints, the connection is needed. */
  fcXlAway(card) {
    const W = this.fcW();
    const at = card && card.record && card.record.mint;
    return !!(W && at && card.info && card.info.setUp && W.mintUrl && this.fcMintKey(at) !== this.fcMintKey(W.mintUrl));
  }

  fcXlOffline() {
    this.haptic && this.haptic('error');
    this.blockedCard('fc-xm-offline', { tone: 'warn', title: 'A DIFFERENT MINT', reason: 'Putting money on a card at another mint needs the connection.' });
  }

  /* The unit the card is loaded in: the one a card of 1.23 its owner set up to hold alone, the one typed where it takes that one, and
   * otherwise its own. */
  fcXlUnit(card, typed) {
    const W = this.fcW();
    const hold = (W && W.cardHold && W.cardHold(card)) || '';
    if (hold === 'usd' || hold === 'sat') return hold;
    const cu = (W && W.cardUnits && W.cardUnits(card)) || null;
    if (cu && (typed === 'usd' || typed === 'sat') && cu.some((x) => x.unit === typed)) return typed;
    return (card && card.record && card.record.unit === 'usd') ? 'usd' : 'sat';
  }

  /* SEND > FOXY CARD's tap found the card at another mint (`fcSendRun`): the figure typed, in the card's unit, and the balance of this
   * phone's that pays. A dollar card is loaded with the dollars typed (a figure typed in sats is not a dollar amount: said, and nothing
   * is asked); a bitcoin card with the sats typed, or with the sats the dollars typed are at this phone's price, as at its own mint. */
  /* A card of both, the send not started in a currency (`fig`): which goes on the card is asked first, as at its own mint (`chosen`), with
   * nothing greyed: either of this phone's balances pays for it there, and which is the confirmation's to settle (`fcXlQuote`). */
  fcXlSend(card, pin, sats, unit, alt, fig, typedUsd, cents, chosen) {
    if (fig && !unit && !chosen && this.fcTakesBoth(card)) {
      this.fcPickUnit({ question: 'SEND WHICH TO THE CARD?', foot: 'This card holds dollars and bitcoin. Either of this phone’s balances can pay for it.',
                        short: { usd: '', sat: '' } },
                      (u) => this.fcXlSend(card, pin, sats, unit, alt, fig, typedUsd, cents, u));
      return;
    }
    const typed = chosen || unit || (typedUsd ? 'usd' : 'sat');
    const cu = (chosen === 'usd' || chosen === 'sat') ? chosen : this.fcXlUnit(card, typed);
    let amount = 0;
    let pay = unit === 'usd' ? 'usd' : 'sat';
    if (cu === 'usd') {
      if (!fig && !typedUsd) {
        this.haptic && this.haptic('error');
        this.blockedCard('fc-xl-unit', { tone: 'warn', title: 'A DOLLAR CARD', reason: 'This card holds dollars. Type the amount in dollars.' });
        return;
      }
      amount = fig ? fig.usd : unit === 'usd' ? sats : cents;
      if (fig) pay = (this.twoUnitsOn && this.twoUnitsOn() && fig.usd > 0 && fig.usd <= this.fcHave('usd')) ? 'usd' : 'sat';
    } else {
      if (fig) {
        amount = fig.sat;
        pay = (fig.sat > this.fcHave('sat') && fig.usd > 0 && fig.usd <= this.fcHave('usd')) ? 'usd' : 'sat';
      } else if (unit === 'usd') {
        amount = alt ? Math.round(Number(alt.sats) || 0) : 0;
        if (!(amount > 0)) {
          this.fcFailed({ card: 'wrong-unit', cardUnit: 'sat', noPrice: true, message: 'This phone has no Bitcoin price to load the card at. Type the amount in sats.' });
          return;
        }
      } else amount = sats;
    }
    if (!(amount > 0)) { this.toast('Type an amount first.', true); return; }
    // (a send started in one of this phone's balances pays from it: not asked again, though the other pays where it cannot, `fcXlQuote`)
    // (the PIN as it is held, read through the one accessor: a held PIN is never made text here, and one a lock has made stale is none)
    this.fcXlBegin({ from: 'send', card, pin: (card.info && card.info.pinSet) ? this.fcPinLive(pin) : '', cardUnit: cu, payUnit: pay, amount, payFixed: !!unit && !fig });
  }

  /* ADD FUNDS on the screen of a card at another mint: the amount typed is in the card's unit (`fcUnit`), and this phone pays from its
   * dollars where it loads dollars and holds some at a mint with two balances, from its bitcoin otherwise: first asked, and the other
   * asked too where this phone has two balances, so that one that cannot pay gives way to one that can, and where both can the person
   * is asked which (`fcXlQuote`). */
  fcXlAdd(amount) {
    const card = this._fcCard;
    const fc = this.state.fc;
    if (!card || !fc) return;
    const cu = fc.v123 ? this.fcUnit() : (card.record && card.record.unit === 'usd') ? 'usd' : 'sat';
    const pay = (cu === 'usd' && this.twoUnitsOn && this.twoUnitsOn() && this.fcHave('usd') > 0) ? 'usd' : 'sat';
    this.fcXlBegin({ from: 'add', card, pin: '', cardUnit: cu, payUnit: pay, amount });
  }

  fcXlBegin(o) {
    const W = this.fcW();
    if (!W || !o || !o.card) return;
    if (this.offlineNow() || (W.cardOnline && !W.cardOnline())) { this.fcXlOffline(); return; }
    const card = o.card;
    const x = {
      from: o.from === 'add' ? 'add' : 'send', mint: this.fcMintKey(card.record.mint), home: this.fcMintKey(W.mintUrl),
      key: String(card.key || ''), cardUnit: o.cardUnit === 'usd' ? 'usd' : 'sat', payUnit: o.payUnit === 'usd' ? 'usd' : 'sat',
      amount: Math.round(Number(o.amount) || 0), pinSet: !!(card.info && card.info.pinSet), pin: this.fcPinLive(o.pin),
      plan: null, err: '', short: false, busy: false, payFixed: !!o.payFixed,
    };
    // the card as read, in memory only: its pieces are cut at its mint from it, and made for it there (`cardLoadQuote`, `cardPrepare`)
    this._fcXlCard = card;
    console.log('[foxy] card: its money is at ' + x.mint + '; this phone at ' + x.home + ' puts money on it there');
    this.fcXlOpen(x);
  }

  // the confirmation for `x`, its figures asked of both mints afresh
  fcXlOpen(x) {
    const fresh = Object.assign({}, x, { plan: null, err: '', short: false, busy: false });
    if (this.state.screen === 'fcXlConfirm') this.setState({ fcXl: fresh });
    else this.setState(p => ({ screen: 'fcXlConfirm', stack: p.stack.concat([p.screen]), fcXl: fresh }));
    this.fcXlQuote();
  }

  /* What it costs, asked of both mints with this phone at its own: the card's mint's invoice for the amount (a mint quote, which commits
   * to nothing), and this phone's mint's melt quote for it. A refusal that is the card's (no owner, full, its mint's keys) is said as the
   * card's, off the confirmation; a mint that did not answer, on it, with TRY AGAIN. */
  fcXlQuote() {
    const W = this.fcW();
    const x0 = this.state.fcXl;
    if (!W || !x0) return;
    const run = (this._fcXlRun = (this._fcXlRun || 0) + 1);
    const live = () => run === this._fcXlRun && !!this.state.fcXl && this.state.fcXl.key === x0.key;
    const put = (more) => { if (live()) this.setState({ fcXl: Object.assign({}, this.state.fcXl, more) }); };
    put({ plan: null, err: '', short: false });
    const show = (plan) => put({ plan, payUnit: plan.payUnit === 'usd' ? 'usd' : 'sat', short: !!plan.short,
                                 err: plan.short ? String(plan.why || 'This phone does not hold enough for that.') : '' });
    Promise.resolve().then(() => W.cardLoadQuote(x0.mint, x0.amount, { cardUnit: x0.cardUnit, payUnit: x0.payUnit, card: this._fcXlCard || undefined })).then((plan) => {
      if (!live()) return;
      /* This phone's other balance, where it has two and holds some of the other: the same invoice quoted from it. One that cannot pay
       * gives way to one that can (never a greyed button while the other could pay); where both can, the person is asked which, the
       * same question as a payment's (`fcPickUnit`), unless the send was started in one (`payFixed`). */
      const other = plan.payUnit === 'usd' ? 'sat' : 'usd';
      if (!(this.twoUnitsOn && this.twoUnitsOn()) || !(this.fcHave(other) > 0) || !W.cardLoadRepay) { show(plan); return; }
      return W.cardLoadRepay(plan, other).then((alt) => {
        if (!live()) return;
        if (plan.short && !alt.short) {
          const word = (u) => (u === 'usd' ? 'dollars' : 'bitcoin');
          console.log('[foxy] card: this phone\u2019s ' + word(plan.payUnit) + ' cannot cover the load at another mint; its ' + word(other) + ' pays it');
          show(alt);
          return;
        }
        if (plan.short || alt.short || x0.payFixed) { show(plan); return; }
        show(plan);
        this.fcPickUnit({ question: 'PAY FROM WHICH?', foot: 'Either of this phone’s balances can pay for this. You are asked when both could pay.',
                          bal: { usd: this.fcHave('usd'), sat: this.fcHave('sat') }, short: { usd: '', sat: '' } },
                        (u) => {
                          if (!live()) return;
                          show(u === plan.payUnit ? plan : alt);
                          // chosen: a quote asked again before the load (`fcXlGo`) keeps it, and does not ask again
                          put({ payFixed: true });
                        });
      }, (e2) => {
        console.warn('[foxy] card: the other balance could not be quoted for the load:', (e2 && e2.message) || e2);
        show(plan);
      });
    }).then(null, (e) => {
      if (!live()) return;
      if (e && e.card) {
        this.setState(p => ({ fcXl: null, screen: p.stack.length ? p.stack[p.stack.length - 1] : 'home', stack: p.stack.slice(0, -1) }));
        this.fcFailed(e, {});
        return;
      }
      put({ err: 'Foxy could not find out what this costs: ' + String((W.reason ? W.reason(e) : (e && e.message)) || 'a mint did not answer').replace(/\.?$/, '.') });
    });
  }

  /* The confirmation (confirmSpec), dollars first: what goes on the card, the most that leaves this phone (`total`) with the fee in it
   * (`fee`: the Lightning reserve, this mint's fee on what it melts and the card's mint's on the pieces it makes), and the two mints. */
  fcXlSpec() {
    const x = this.state.fcXl || { amount: 0, cardUnit: 'sat', payUnit: 'sat', mint: '', home: '' };
    const cu = x.cardUnit === 'usd' ? 'usd' : 'sat';
    const pu = x.payUnit === 'usd' ? 'usd' : 'sat';
    /* (the design: dollars first and the sats under them, the sats the main figure where this phone has no price; a dollar figure's
     * sats are at the market price) */
    const rate = (this.satUsd && this.satUsd()) || 0;
    const fig = (n, unit) => (unit === 'usd' ? { main: this.fcSats(n, 'usd'), sub: rate ? '\u20bf ' + this.group(Math.round(n / 100 / rate)) : '' } : this.money(n));
    // (the figure YOU PAY has its sats under it in brackets, "(₿ 126)": the confirmation shell's own)
    const p = x.plan;
    const known = !!p;
    // what the card will get: the pieces as cut at its mint (`plan.land`), which can differ from the amount typed
    const on = fig(this.fcXlLand(x), cu);
    const _tx = (v) => (typeof v === 'string' && typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(v) : v);
    const rows = [
      this.cfRow('ON THE CARD', on.main, { sub: on.sub }),
      this.cfRow('FEE, PAID BY YOU', x.err && !known ? _tx('UNKNOWN') : known ? _tx('UP TO ' + fig(p.fee, pu).main) : _tx('CHECKING…'),
                 { sub: known ? fig(p.fee, pu).sub : '', ink: 'var(--btc-ink)' }),
      this.cfRow('CARD’S MINT', String(this.mintNameOf(x.mint) || '').toUpperCase(), { half: true }),
      this.cfRow('YOUR MINT', String(this.mintNameOf(x.home) || '').toUpperCase(), { half: true }),
    ];
    const subtitle = 'This card is at another mint. Your money goes there by Lightning, and you pay the fee.';
    const cta = 'PUT ' + on.main + ' ON CARD';
    const head = { title: 'CARD AT DIFFERENT MINT', amountLabel: 'YOU PAY', rows, subtitle };
    // this phone cannot cover it: said, with the button greyed; asking again cannot change it, and the way out is the round back button
    if (known && x.short) {
      return Object.assign(head, { amount: 'UP TO ' + fig(p.total, pu).main, amountSub: fig(p.total, pu).sub, amountInk: '#FF5C5C',
                                   warn: x.err, cta, ctaTone: 'go', ctaBusy: true, go: () => {} });
    }
    if (x.err) {
      return Object.assign(head, { amount: on.main + ' + fee', amountSub: '', amountInk: '#FF5C5C', warn: x.err, cta: 'TRY AGAIN', ctaTone: 'warn',
                                   go: () => this.fcXlQuote() });
    }
    return Object.assign(head, {
      amount: known ? 'UP TO ' + fig(p.total, pu).main : on.main + ' + fee', amountSub: known ? fig(p.total, pu).sub : '',
      cta: x.busy ? 'PUTTING IT ON…' : known ? cta : 'CHECKING THE FEE…', ctaTone: 'go', ctaBusy: !known || !!x.busy,
      go: () => { if (known && !x.busy) this.fcXlGo(); },
    });
  }

  // what goes on the card: the plan's pieces as cut (`land`) once it is known, the amount typed before
  fcXlLand(x) {
    const land = Math.round(Number(x && x.plan && x.plan.land) || 0);
    return land > 0 ? land : Math.round(Number(x && x.amount) || 0);
  }

  /* PUT ... ON CARD: the PIN where the card wants one and none was typed (on its own screen, its owner's proof where the card takes it,
   * as ADD FUNDS at its own mint), then the load. A quote that has gone stale is asked again first, so the fee shown is the one paid. */
  fcXlGo() {
    const W = this.fcW();
    const x = this.state.fcXl;
    if (!W || !x || !x.plan || x.short || x.busy) return;
    if (this.offlineNow() || (W.cardOnline && !W.cardOnline())) { this.fcXlOffline(); return; }
    if (!this.fcQuoteFresh(x.plan.melt) || Date.now() - Number(x.plan.at || 0) > 60000) { this.fcXlOpen(x); return; }
    const fc = this.state.fc;
    const land = this.fcXlLand(x);
    const price = this.fcPrice(land, x.cardUnit);
    if (x.from === 'add' && fc && fc.key === x.key && fc.ownedHere && !this.fcCardPinFirst()) { this.fcXlRun(x, '', true); return; }
    // (a PIN kept on the confirmation that a lock or a put-away has made stale is asked again on the pad, `fcPinLive`)
    const kept = this.fcPinLive(x.pin);
    if (!x.pinSet || kept) { this.fcXlRun(x, kept, false); return; }
    this.fcAskPin({ title: 'CARD PIN', subtitle: 'To put ' + this.fcBoth(land, x.cardUnit) + ' on the card.', cta: 'PUT ' + price + ' ON CARD' },
                  (pin) => this.fcXlRun(x, pin, false));
  }

  /* The load: off the confirmation to where the flow ends (Home for SEND, the card's screen for ADD FUNDS), the crossing with a screen
   * saying so, and then the one tap. */
  fcXlRun(x, pin, owner) {
    const W = this.fcW();
    const card = this._fcXlCard;
    if (!W || !card || card.key !== x.key) return;
    /* (the lock's number now, as the PIN was typed or kept on the confirmation, which a lock clears, `fcPinsForget`: the crossing's two taps
     * go by it, and a lock while the money crosses sends it to no card, `fcTap`'s `pinGen`) */
    const pinGen = this.fcPinGen();
    if (this.state.fcXl) this.setState({ fcXl: Object.assign({}, this.state.fcXl, { busy: true }) });
    const plan = x.plan;
    const to = this.mintNameOf(x.mint);
    // what this writes to the history is this flow's to say: none of it is announced as a payment (16-history-lists.js)
    if (plan.mintQuote && plan.mintQuote.quote) this.txIsNew(String(plan.mintQuote.quote));
    if (plan.melt && plan.melt.quote && plan.melt.quote.quote) this.txIsNew(String(plan.melt.quote.quote));
    this.setState(x.from === 'add'
      ? (p) => { const i = p.stack.lastIndexOf('flashcard'); return { fcXl: null, screen: 'flashcard', stack: i >= 0 ? p.stack.slice(0, i) : ['home'], flow: 'receive', amount: '', unit: 'USD' }; }
      : { fcXl: null, screen: 'home', stack: [], flow: 'receive', amount: '', unit: 'USD' });
    // the pieces it leaves owed to the card at its mint go on from any mint this phone is at (`fcWriteAsk`)
    this._fcXmAt = Object.assign({}, this._fcXmAt || {}, { [x.mint]: true });
    /* The keys the card's pieces are locked to, known before any money moves: a phone that is not the card's holder asks the card for
     * them under its PIN in a tap first (`fcXlKeys`), as a load at its own mint asks in its own tap. Not known, nothing crosses, and the
     * load ends with nothing taken (`fcXlFailed`): it crossed first, paid its fee, and was then refused at the card's mint. */
    const known = W.cardLoadKeysKnown ? Promise.resolve().then(() => W.cardLoadKeysKnown(card)) : Promise.resolve(true);
    /* (and sats for a dollar card with no owner whose rate this phone was not told: asked in that same tap, `fcXlKeys`, and refused before
     * anything crosses where it has a limit and none, the wallet's `cardSatsBlocked`) */
    const rateNeeded = () => !!(W.cardSatsBlocked && W.cardSatsBlocked(card, x.cardUnit));
    known.then((yes) => ((yes && !rateNeeded()) ? null : this.fcXlKeys(card, x.pinSet ? pin : '', this.fcXlLand(x), x.cardUnit, pinGen))).then(() => {
      const no = W.cardSatsBlocked ? W.cardSatsBlocked(card, x.cardUnit) : null;
      if (no) throw no;
      if (this.showMelt) this.showMelt('Moving ' + this.fcPrice(this.fcXlLand(x), x.cardUnit) + ' to ' + to + '…', 0, { mint: to });
      return W.cardLoadAcross(plan, card, () => {});
    }).then((done) => {
      if (this.hideMelt) this.hideMelt();
      const made = done.made;
      if (done.paid && done.paid.hash) this.txIsNew(String(done.paid.hash));
      if (made && made.hash) this.txIsNew(String(made.hash));
      // the visit stays open for the tap, and `fcXmHome` ends it
      this._fcXmVisit = done.visit;
      this.refreshBalance();
      this.loadHistory();
      this.fcXlWrite(x, made, pin, owner, pinGen);
    }, (e) => this.fcXlFailed(x, e));
  }

  /* The card's keys for the load's date, asked of it under its PIN in a tap before anything crosses (the wallet's `cardKeysAsk`), on a
   * phone that is not its holder. The card held up must be the one read for the load; with no PIN to give, refused with no tap. */
  fcXlKeys(card, pin, land, cu, pinGen) {
    const W = this.fcW();
    if (!pin) return Promise.resolve().then(() => W.cardKeysAsk(null, card, ''));
    return this.fcTap({ flow: 'load', amount: this.stageMoney(land, cu), pinGen }, (link) => W.cardLook(link, { short: true }).then((c) => {
      if (!c || c.key !== card.key) {
        const e = /** @type {any} */ (new Error('That is not the card that was read. Nothing was put on it.'));
        e.card = 'wrong-card';
        throw e;
      }
      // (what the card said of its rate and limits in this tap, onto the card the load is made for)
      return W.cardKeysAsk(link, c, pin, { only: card.key, unit: cu }).then((keys) => {
        if (c.info && c.info.rateSaid && card.info) ['rate', 'rateSaid', 'limit', 'tapLimit', 'noPin'].forEach((k) => { card.info[k] = c.info[k]; });
        return keys;
      });
    }));
  }

  // the one tap: the pieces made at the card's mint, written under its PIN (or its owner's proof), and home after
  fcXlWrite(x, made, pin, owner, pinGen) {
    const W = this.fcW();
    const cu = x.cardUnit;
    // (held to the card that was read: another card held up is refused before anything is written, `cardWrite`'s `only`)
    const how = Object.assign(owner ? { owner: true } : { pin: pin || undefined }, x.key ? { only: x.key } : {});
    this.fcTap({ flow: 'load', amount: this.stageMoney(this.fcAmt(made), cu), pieces: Number(made && made.pieces) || 0, pinGen: (pin && !owner) ? pinGen : undefined }, (link, on, progress) => { on('writing'); return W.cardWrite(link, Object.assign({ progress }, how)); })
      .then((r) => {
        this.fcXmHome();
        this.fcWrote(r, { rounded: Number(made && made.rounded) || 0, unit: cu });
      }, (e) => {
        // the pieces exist and are owed to that card; they go on at its next tap, from any mint
        this.fcXmHome();
        this.refreshBalance();
        this.loadHistory();
        if (e && (e.card === 'cancelled' || e.card === 'gone')) { this.fcNotYet(Object.assign({ noPin: !x.pinSet, unit: cu, only: x.key || undefined }, owner ? { owner: true } : {}), owner ? '' : pin, pinGen); return; }
        /* (TRY AGAIN is held to the card that was read, `only`, and keeps no PIN: it is asked again, `fcWriteAsk`, as nothing but NOT ON
         * THE CARD YET keeps one; red team M1) */
        const only = x.key ? { only: x.key } : {};
        this.fcFailed(e, { again: () => (owner && !(e && e.card === 'wrong-pin')) ? this.fcWriteRun('', Object.assign({ owner: true, unit: cu }, only))
          : this.fcWriteAsk(Object.assign({ unit: cu, here: true, pin: true, noPin: !x.pinSet }, only)) });
      });
  }

  /* The load did not get as far as the card. Where the money is is said: still here (refused, nothing taken), on its way (the melt not
   * answered: held, and settled by the sweeps), or this phone's at the card's mint (paid, and not made into pieces for the card). */
  fcXlFailed(x, e) {
    const W = this.fcW();
    if (this.hideMelt) this.hideMelt();
    this.refreshBalance();
    this.loadHistory();
    const to = this.mintNameOf(x.mint);
    const said = String((e ? (W && W.reason ? W.reason(e) : e.message) : '') || 'That did not work.').trim().replace(/\.?$/, '.');
    console.log('[foxy] card: the load at ' + x.mint + ' did not reach the card — ' + said);
    this.haptic && this.haptic('error');
    /* (a payment that failed with its melt still held is on its way as much as one not answered: `cardLoadAcross` passes the error
     * on, and the wallet keeps the melt until the mint says either way) */
    const held = !!(x && x.plan && x.plan.invoice && W && W.pendingMelts
      && W.pendingMelts().some((m) => m && m.bolt11 && String(m.bolt11).toLowerCase() === String(x.plan.invoice).toLowerCase()));
    if (e && (e.pending || (held && !e.movePaid))) {
      this.blockedCard('fc-xl-waiting', {
        tone: 'warn', title: 'NOT ON THE CARD',
        reason: 'The payment to ' + to + ' has not finished. Foxy holds the money until the mint says either way. Nothing went on the card.',
        chip: 'If it goes through, the money is in this phone at ' + to + '. If not, it comes back here.',
      });
      return;
    }
    if (e && e.movePaid) {
      this.blockedCard('fc-xl-across', {
        tone: 'warn', title: 'NOT ON THE CARD', reason: said,
        chip: 'The money is in this phone, at ' + to + '. The card is as it was.',
      });
      return;
    }
    // (the card's own refusal of bitcoin, before anything crossed: its own words, which say nothing was taken)
    if (e && (e.card === 'no-rate-holder' || e.card === 'rate-unknown')) { this.blockedCard('fc-xl-not', { tone: 'warn', title: 'NO BITCOIN ON THIS CARD', reason: said }); return; }
    this.blockedCard('fc-xl-not', { tone: 'warn', title: 'NOT ON THE CARD', reason: said + ' Nothing was taken.' });
  }

  /* ---- a new card, set up by the first phone that sends it money (software 1.22) ------------------------------------
   *
   * SEND > FOXY CARD to a card that has no PIN and no owner: the card's holder may have no phone, and this one sets the card up
   * for them, with the set-up's own steps (26j-card-wheel.js): the holder types their PIN twice here, and chooses the two numbers.
   * The card holds what is being sent. This phone does not become its owner, and never says it is: read again, the card is somebody
   * else's here as on any phone (VIEW AS GUEST, TIE OWNERSHIP TO THIS PHONE). A record with no key of this phone's in it: a cash
   * card, whose money cannot be got back if it is lost.
   *
   * Three taps, and the card is never held while the mint is asked (the keeper's rule of 2026-11-21):
   *   1  SEND's own read, which proves the card genuine (`fcSendRun`), and ends on WELCOME TO YOUR FOXY CARD;
   *   2  the set-up alone (`fcSendSetUpRun`): the PIN, the clock, the record, the numbers, the card's keys for its pieces and its
   *      mint's keys taught, under the PIN, with the first tap's proof taken for the same card (`only`);
   *   -  with no card held, the mint makes the pieces for the card, locked to the keys it gave in tap 2 (`fcSendLoad`);
   *   3  the first deposit: the pieces, under the holder's PIN.
   * A person who leaves after tap 2 leaves a card set up with nothing on it. Where the mint had made the pieces by then, they are
   * owed to the card, kept on this phone and written at its next tap with the holder's PIN, as any load cut short is
   * (`fcNotYet`). (A screen of its own between taps 2 and 3, the tap animations of b24/tap-animations, goes in
   * `fcSendBetween`.) */
  fcSendSetUp(sats, unit, alt, info) {
    // (the card read at SEND's first tap: the set-up's tap is held to it, and takes that tap's proof for it)
    const only = (info && info.key) ? String(info.key) : '';
    // (its main currency is not what is being sent: dollars where this phone's mint issues them, as any card's, 26j-card-wheel.js `fcSuUnit`)
    this.fcSetUpSteps({ other: true, info: info || null, keepPin: !!(info && info.keepPin),
                        run: (c) => this.fcSendSetUpRun(sats, unit, alt, c, only) });
  }

  fcSendSetUpRun(sats, unit, alt, typed, only) {
    const W = this.fcW();
    if (!W || (this.fcSuStale && this.fcSuStale(typed))) return;
    // (the holder's figures typed in dollars, worked out at this moment's price, or nothing written: 26j-card-wheel.js `fcSuAtPrice`)
    const c = this.fcSuAtPrice ? this.fcSuAtPrice(typed) : typed;
    if (!c) { this.fcFailed(this.fcSuNoPrice(typed), { setUp: true, again: () => this.fcSendSetUpRun(sats, unit, alt, typed, only), cancelled: () => this.fcSuReturn() }); return; }
    /* tap 2: the set-up, nothing asked of the mint while the card is held; where the printed code's search (tap 1) found money, the PIN
     * just given opens and signs it in the same hold, with Foxy waking behind the sheet (`cardSetUpForSign`, the keeper 2026-12-03) */
    const sign = (only && this.fcQrSignTap) ? this.fcQrSignTap(only, 'cardSetUpForSign') : null;
    this.fcTap({ flow: 'load', amount: this.stageMoney(sats, unit), film: !!(sign && sign.film) }, (link, on) => {
      on('writing');
      // (the dollars each number was chosen in, and the price: a card of software 1.23 keeps them in cents with its rate)
      const how = { pin: c.pin, anyCard: true, unit: c.unit, design: this.FC_SETUP_DESIGN, tapLimit: c.tapLimit, noPin: c.noPin,
                    tapUsd: c.tapUsd, noPinUsd: c.noPinUsd, price: (this.fcRatePrice ? this.fcRatePrice() : (this.px && this.px()) || 0),
                    only: only || undefined };
      return sign ? W.cardSetUpForSign(link, how) : W.cardSetUpFor(link, how);
    }).then((card) => {
      this._fcSuLast = null;
      this.fcNameSettle(card && card.key);
      // (signed in the set-up's tap: its pieces go on after the send's own, at FINISH; not signed, MONEY FOUND as before)
      const qs = card && card.qrSign;
      const got = qs && qs.signed ? (qs.claimed || qs.loadsFound) : null;
      if (!got && this.fcQrAfterSetUp) this.fcQrAfterSetUp(card);
      this.fcSendLoad(card, sats, unit, alt, c.pin, got ? { setUp: true, qr: got } : { setUp: true });
    }, (e) => {
      /* Cut short before the set-up was finished: the set-up again with the same PIN and the same two numbers (`cardSetUpFor` takes up a
       * set-up cut after the PIN or after the record), its entries kept as the keeper's own set-up keeps them (`fcSuKeepCard`). A wrong
       * PIN (a card that keeps one): the pad once more, the numbers kept. */
      this.fcFailed(e, { setUp: true, cancelled: () => this.fcSuReturn(), again: () => this.fcSendSetUpRun(sats, unit, alt, c, only),
                         pinAgain: () => this.fcSuPinAgain(c, (c2) => this.fcSendSetUpRun(sats, unit, alt, c2, only)) });
    });
  }

  /* Between a send's first tap and its second, with no card held (the keeper's rule of 2026-11-21): the pieces made at the mint for the
   * card read in the first tap (`card`, as that tap left it), locked to the keys it gave there under its PIN; then the write's tap, under
   * the PIN, held to the same card (`only`: any other card refused). The
   * PIN is held in this flow's memory only, from the pad to the second tap. A holder's card just set up (`setUp`, `fcSendSetUpRun`) is the
   * same, its first deposit. The mint not reached: nothing made, TRY AGAIN makes the pieces again, with no card held. */
  fcSendLoad(card, sats, unit, alt, pin, o) {
    const W = this.fcW();
    if (!W || !card) return;
    const setUp = !!(o && o.setUp);
    /* The lock's number the PIN was typed under (`fcSendRun`'s `pinGen`), or now: a lock while the mint makes the pieces, and the PIN is
     * let go before the write's tap, never sent after the unlock (review of build 29: `fcTap` refuses only while the app is locked at the
     * moment of the tap). The pieces are then owed to the card, as any load cut short is. */
    const pinGen = (o && o.pinGen !== undefined && o.pinGen !== null) ? o.pinGen : this.fcPinGen();
    let made = null;
    this.fcSendBetween(card, sats, unit);
    Promise.resolve().then(() => this.fcSendPrepare(card, sats, unit, alt)).then((m) => {
      made = m;
      if (this.hideMelt) this.hideMelt();
      // said by this flow, so not announced as a payment sent (16-history-lists.js)
      if (m && m.hash) this.txIsNew(m.hash);
      if (this.fcPinOld(pin, pinGen)) {
        pin = '';
        console.log('[foxy] card: the app locked while the mint made the pieces; the PIN is let go and the write is not made');
        throw Object.assign(new Error('No card was tapped.'), { card: 'cancelled', quiet: true, locked: true });
      }
      /* the second tap: the pieces alone. (The lock asked again as the card is found, right before the write, `fcTap`'s `pinGen`: a lock
       * while the sheet was up, and nothing is sent; review of b30/card-pin-till, L1) */
      return this.fcTap({ flow: 'load', amount: this.stageMoney(sats, unit), pieces: Number(m && m.pieces) || 0, pinGen: pin ? pinGen : undefined }, (link, on, progress) => {
        on('writing');
        if (this.fcPinOld(pin, pinGen)) throw Object.assign(new Error('No card was tapped.'), { card: 'cancelled', quiet: true, locked: true });
        return W.cardWrite(link, { pin: pin || undefined, progress, only: card.key });
      });
    }).then((r) => {
      // the money is on the card: the person is home, and the card says so
      this.setState({ screen: 'home', stack: [], flow: 'receive', amount: '', unit: 'USD' });
      if (setUp) this.toast('The card is set up for the person who holds it.');
      this.fcWrote(r, { rounded: Number(made && made.rounded) || 0 });
      // (money its printed code's search found, signed in the set-up's tap: FINISH puts it on next, `fcQrAfterSendLoad`)
      if (o && o.qr && this.fcQrAfterSendLoad) this.fcQrAfterSendLoad(card.key, o.qr, pin);
    }, (e) => {
      if (this.hideMelt) this.hideMelt();
      this.refreshBalance();
      this.loadHistory();
      if (made) {
        // the pieces exist and are owed to that card: they go on at its next tap, with its PIN
        if (e && (e.card === 'cancelled' || e.card === 'gone')) {
          this.setState({ screen: 'home', stack: [], flow: 'receive', amount: '', unit: 'USD' });
          // (`dropOff`: a send's money, dropped off for the card where it is left: PUT ON CARD LATER, `fcNotYet`)
          // (in the unit of the pieces made: a bitcoin card's load typed in dollars is sats, red team CRD-L2)
          const madeUnit = made.unit === 'usd' ? 'usd' : made.unit ? 'sat' : unit;
          // (the PIN kept for TRY AGAIN only where no lock came after it was typed, `pinGen`; review of b30/card-pin-till, M1)
          this.fcNotYet(Object.assign({ noPin: !pin, only: card.key, dropOff: true }, madeUnit === 'usd' ? { unit: 'usd' } : {}), pin, pinGen);
          return;
        }
        // (the PIN is not kept for a TRY AGAIN: the pad asks it again, and the write is held to this card, `cardWrite`'s `only`)
        this.fcFailed(e, { again: () => this.fcWriteAsk({ notYet: true, only: card.key, dropOff: true }), pinAgain: () => this.fcWriteAsk({ pin: true, notYet: true, only: card.key, dropOff: true }) });
        return;
      }
      /* nothing made. The card's keys for the load were not known after all (`keys-needed`): back to a tap that asks them, the PIN asked
       * again; otherwise the pieces made again with no card held, and then the write's tap */
      // (to this card: the PIN typed again is for the card read first, `pinFor`, re-review R2)
      if (e && e.card === 'keys-needed') { pin = ''; this.fcFailed(e, { again: () => this.fcSendAsk(sats, unit, alt, card.key) }); return; }
      /* (the PIN is not held by the screen that says so: TRY AGAIN asks it again, so it lives only until this flow's screen closes) */
      const again = () => {
        if (!(card.info && card.info.pinSet)) { this.fcSendLoad(card, sats, unit, alt, '', o); return; }
        this.fcAskPin({ title: 'CARD PIN', subtitle: 'To put ' + this.fcBoth(sats, unit) + ' on the card.', cta: 'TAP CARD' },
                      (p2) => this.fcSendLoad(card, sats, unit, alt, p2, Object.assign({}, o || {}, { pinGen: this.fcPinGen() })));
      };
      pin = '';
      if (e && e.card) { this.fcFailed(e, { again }); return; }
      // (the mint not reached, or its own refusal: said with TRY AGAIN, which the card's own failures have and this one would not)
      this.haptic && this.haptic('error');
      this.blockedCard('fc-send-unloaded', {
        tone: 'warn', title: 'NOT ON THE CARD',
        reason: String((e && e.message) || 'That did not work.').trim().replace(/\.?$/, '.') + (setUp ? ' The card is set up, with nothing on it yet.' : ' Nothing went on the card.'),
        retry: 'TRY AGAIN', go: again, shut: { label: 'LATER' },
      });
    });
  }

  /* What the screen says between a send's two taps, while the mint makes the pieces (no card held). The place for the tap animations' own
   * screen (b24/tap-animations): the card read (or set up), and TAP AGAIN once the pieces are made. */
  /* (said plainly before the swap, the keeper's rule: the money is made for this card next, and the card is tapped once more to finish; no
   * LATER here. Once it is made the last tap's sheet comes up by itself; that sheet cancelled, NOT ON THE CARD YET with TRY AGAIN and LATER,
   * `fcNotYet`, and the history's row of it keeps a TAP CARD, `loadWaits`.) */
  fcSendBetween(card, sats, unit) {
    void card;
    if (this.showMelt) this.showMelt('Making ' + this.fcBoth(sats, unit) + ' for this card. Tap the card once more to finish.', 0);
  }


  /* ---- a card with no owner, on any Foxy (software 1.22) ----------------------------------------------------------
   *
   * A card with a PIN and no owner is its holder's, who may have no phone. Read on the FOXY CARD screen of any Foxy, it shows what
   * it holds at once (nothing of that is held for), and two buttons:
   *
   *   VIEW AS GUEST                  its PIN, then a held tap: the card answers Keep holding for some seconds and then gives its
   *                                  history, which the screen shows with what it holds (the card's own log). A till that was
   *                                  handed the PIN for a payment does not hold a card that long, and the card shows nothing in a
   *                                  tap that paid. Nothing is paid in this tap, and nothing of the history is kept here.
   *   CONNECT TO PHONE               its PIN, then the card reset by it and set up again as this phone's, under the same PIN and
   *                                  as its holder had it (about a minute of Keep holding): this phone is then its owner. Only an
   *                                  empty card: one with money on it is told to spend or move it first (`fcGuestTie`). */
  fcGuestView() {
    const fc = this.state.fc;
    if (!fc) return;
    this.fcAskPin({
      title: 'CARD PIN',
      subtitle: 'To see this card\u2019s history. Hold the card still for a few seconds when you tap it.',
      cta: 'VIEW AS GUEST',
    }, (pin) => this.fcGuestRun(pin, this.fcFlowStart(pin, fc.key)));
  }

  // `flow`: the card VIEW AS GUEST began on (`fcFlowStart`); its PIN goes to that card alone, TRY AGAIN included (CRD-C3 3b)
  fcGuestRun(pin, flow) {
    const W = this.fcW();
    if (!W) return;
    const f = flow || this.fcFlowStart(pin);
    if (this.fcFlowPinGone(pin, f, () => this.fcGuestView())) return;
    // (`on`: the sheet says what the card is held for when its change is looked into in the same tap)
    if (W.cardChangeAhead) W.cardChangeAhead();
    this.fcTap({ pinGen: (pin && pin === f.pin) ? f.lock : undefined, flow: 'read' }, (link, on) => W.cardGuestLook(link, Object.assign({ pin, onHold: () => on('writing'), on }, this.fcFlowOnly(f))))
      .then((card) => {
        this.fcShow(card);
        this.haptic && this.haptic('success');
        this.fcLogCard();
      }, (e) => this.fcFailed(e, { again: () => this.fcGuestRun(pin, f), pinAgain: () => this.fcGuestView() }));
  }

  /* CONNECT TO PHONE: straight to the card's PIN ("We set the card up again under this PIN…", CONNECT), then one held tap of about a
   * minute: the card is reset by its PIN and set up again as this phone's, keeping its PIN, its mint, its currency, its design and
   * its holder's limits (the wallet's `cardClaim`). Only an empty card: one with money on it is told to spend or move it first, as the
   * card could not be reset with it. */
  fcGuestTie() {
    const fc = this.state.fc;
    if (!fc) return;
    if (fc.balance > 0 || fc.count > 0) {
      this.fcFailed({ card: 'has-money', message: 'Spend or move the money on this card first. Only an empty card can be tied to a phone.' });
      return;
    }
    this.fcAskPin({
      title: 'CARD PIN',
      subtitle: 'We set the card up again under this PIN to connect it to this phone. Hold it still for about a minute when you tap it.',
      cta: 'CONNECT',
    }, (pin) => this.fcTieRun(pin, this.fcFlowStart(pin, fc.key)));
  }

  // `flow`: the card CONNECT TO PHONE began on (`fcFlowStart`); its PIN and the reset go to that card alone (CRD-C3 3b)
  fcTieRun(pin, flow) {
    const W = this.fcW();
    if (!W) return;
    const f = flow || this.fcFlowStart(pin);
    if (this.fcFlowPinGone(pin, f, () => this.fcGuestTie())) return;
    this.fcTap({ pinGen: (pin && pin === f.pin) ? f.lock : undefined, flow: 'card' }, (link, on) => {
      on('writing');
      // (the price: the holder's limits are written again with the card's rate at it, as at set-up)
      return W.cardClaim(link, Object.assign({ pin, onHold: () => on('writing'), price: (this.fcRatePrice ? this.fcRatePrice() : (this.px && this.px()) || 0) }, this.fcFlowOnly(f)));
    }).then((card) => {
      this.fcShow(card);
      this.haptic && this.haptic('success');
      this.toast('Connected to this phone.');
    }, (e) => this.fcFailed(e, { again: () => this.fcTieRun(pin, f), pinAgain: () => this.fcGuestTie() }));
  }

  /* ---- RESTORE LOST CARD ------------------------------------------------------------------------------------------------
   *
   * From home's MENU (21-render-values.js): RESTORE CARD, a screen of its own, 'fcRestore' (the design; drawn by
   * 26j-card-wheel.js `renderCardScreens`). Under CARDS TIED TO YOUR PHONE a row for each card this phone set up (`fcLostRows`): its
   * name, what it held when last seen, and on the right whether its money can be taken back. Only an unlocked card with money on it
   * can be pressed (the design's rule): the take-back (`fcTakeBack`), which ends on the app's success screen. A card whose date has
   * not come says when it unlocks and cannot be pressed; nor can one with nothing to take back. Not on a card's own screens: a card
   * being read is not lost. Opened, it asks the mint what is still there (`fcAskAtMint`). */
  fcRestoreLost() {
    const W = this.fcW();
    // the till has no menu and no card screens; this is here so that no way round to it is found later (26m-till.js)
    if (!W || this.state.till) return;
    const rows = (W.cardsList() || []);
    if (!rows.length) {
      this.blockedCard('fc-restore', { tone: 'ask', title: 'RESTORE LOST CARD',
        reason: 'This phone has set up no card whose money it can take back. A card set up for somebody else is cash, and its money cannot be restored if it is lost.' });
      return;
    }
    this._fcCard = null;
    this.setState(p => ({ fc: null, screen: 'fcRestore', stack: p.screen === 'fcRestore' ? p.stack : p.stack.concat([p.screen]), open0: false }));
    this.fcAskAtMint(rows);
  }

  /* RESTORE CARD's word from the mint (the owner's ask): on opening, with a route, each card whose money is at the mint this phone is
   * connected to is asked after, one request a card (21a-flashcard.js `cardsStillAtMint`, the take-back's own check, which spends
   * and swaps nothing), and its row then says what is still there, "$ 0.60 at the mint" or Empty at the mint, and a ready one takes
   * that back. Only this opening's answers say "at the mint" (`_fcAtMint`, begun again at each opening): the wallet stamps the pieces
   * the mint called spent, so the next opening's "when last seen" is already the smaller figure. A card at another mint, one taken
   * back, offline, an answer that does not come: the row as it was. */
  fcAskAtMint(list) {
    const W = this.fcW();
    const asked = this._fcAtMint = {};
    if (!W || typeof W.cardsStillAtMint !== 'function' || this.offlineNow()) return;
    (list || []).forEach((r) => {
      if (!r || !r.key || r.takenBack) return;
      Promise.resolve().then(() => W.cardsStillAtMint(r.key)).then((got) => {
        // (an answer for an opening that is over is not this one's)
        if (!got || this._fcAtMint !== asked) return;
        asked[r.key] = got;
        if (this.state.screen === 'fcRestore') this.forceUpdate();
      }, () => {});
    });
  }

  /* RESTORE CARD's rows: { key, name, sub, top, bottom, ink, ready, plain, tap }. The name in capitals (`fcName`: CARD ··C2C9 for a
   * card with none); what it held when last seen, dollars first (`fcPrice`, a dollar card's cents as they are), or Empty, and once the
   * mint has answered in this opening (`fcAskAtMint`) what is still there, at the mint, never more than it held; on the right
   * Ready / To Restore on the app's fur, Unlocks in / 2 Days in amber, or Nothing / To Restore in grey. A card is unlocked from the
   * soonest of its pieces' dates (the wallet's `first`, `due` from then). `tap` only on a ready row: the others are drawn with no
   * press at all. Ready rows first, then the locked ones, the soonest to unlock first, then the rest; newest first within each, as
   * the wallet lists them. */
  fcLostRows() {
    const W = this.fcW();
    const now = Math.floor(Date.now() / 1000);
    const list = (W && W.cardsList ? W.cardsList() : null) || [];
    const atMint = this._fcAtMint || {};
    const rows = list.map((r) => {
      const mint = r.takenBack ? null : atMint[r.key];
      /* (what the mint has said is spent only once, and what this phone could not ask about, stay in the figure: one answer of the
       * mint's never empties a row, `cardsStillAtMint`) */
      const notSure = mint ? Math.max(0, Number(mint.unsure) || 0) + Math.max(0, Number(mint.unknown) || 0) : 0;
      const shown = mint ? Math.min(this.fcAmt(mint) + notSure, this.fcAmt(r)) : this.fcAmt(r);
      const rByU = r.byUnit && !r.takenBack ? r.byUnit : null;
      const byU = !r.takenBack && mint && mint.byUnit ? {
        usd: Math.min((mint.byUnit.usd || 0) + ((mint.unsureByUnit && mint.unsureByUnit.usd) || 0) + ((mint.unknownByUnit && mint.unknownByUnit.usd) || 0), rByU ? (rByU.usd || 0) : Infinity),
        sat: Math.min((mint.byUnit.sat || 0) + ((mint.unsureByUnit && mint.unsureByUnit.sat) || 0) + ((mint.unknownByUnit && mint.unknownByUnit.sat) || 0), rByU ? (rByU.sat || 0) : Infinity),
      } : rByU;
      /* (money sent to the card for pickup that this phone never saw on it, the wallet's `sent`: still this phone's to take back, a day
       * after its date, `sentAt`, whether or not the card's own pieces are) */
      const sent = Math.max(0, Math.round(Number(r.sent) || 0));
      const sentAt = sent > 0 ? Number(r.sentAt) || 0 : 0;
      const cardAny = !r.takenBack && (byU ? ((byU.usd || 0) > 0 || (byU.sat || 0) > 0) : shown > 0);
      const had = (cardAny ? 1 : 0) + sent;
      const cardOpens = r.takenBack ? 0 : Number(r.first || r.date) || 0;
      const cardDue = !r.takenBack && !!r.due && cardAny;
      const sentDue = sent > 0 && !!r.sentDue;
      const opens = [cardOpens, sentAt].filter((x) => x > 0).reduce((a, b) => (a ? Math.min(a, b) : b), 0);
      const locked = !cardDue && !sentDue && opens > now;
      // (and a card with a take-back the mint refused as already spent, which every RESTORE asks about again: its press stays, Empty or not)
      const ready = (!locked && (cardDue || sentDue) && had > 0) || (!!r.checkAgain && !r.takenBack);
      // (what it held, and when: one sentence each way, so each has its words in the person's language)
      const inMint = mint && !(notSure > 0);
      const held = (fig) => (inMint ? fig + ' at the mint' : fig + ' when last seen');
      const shownAll = (r.takenBack ? 0 : shown) + sent;
      const lostFig = () => {
        if (byU) {
          const uUsd = (byU.usd || 0) + (this.fcUnitOf(r) === 'usd' ? sent : 0);
          const uSat = (byU.sat || 0) + (this.fcUnitOf(r) === 'sat' ? sent : 0);
          const parts = [];
          if (uUsd > 0) parts.push(this.fcPrice(uUsd, 'usd').replace(/^\$/, '$ '));
          if (uSat > 0) parts.push(this.fcPrice(uSat, 'sat').replace(/^\$/, '$ '));
          if (parts.length) return parts.join(' + ');
        }
        return this.fcPrice(shownAll, this.fcUnitOf(r)).replace(/^\$/, '$ ');
      };
      const hasAny = cardAny || sent > 0;
      const row = {
        key: r.key,
        // (a name this phone gave the card is the person's own; the CARD ··35D8 it falls back to is Foxy's)
        name: (this.fcNameKept(r.key) ? this.fcName(r.key) : ((t) => (typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(t) : t))(this.fcName(r.key))).toUpperCase(),
        sub: r.takenBack && !(sent > 0) ? 'Restored to this phone'
          : hasAny ? held(lostFig()) : (inMint ? 'Empty at the mint' : 'Empty when last seen'),
        top: ready ? 'Ready' : locked ? 'Unlocks in' : 'Nothing',
        bottom: locked ? this.fcLockLeft(opens - now) : 'To Restore',
        ink: ready ? '#fff' : locked ? '#F7931A' : 'rgba(var(--ink-rgb),.5)',
        ready, plain: !ready,
        tap: ready ? () => this.fcTakeBack(r.key) : null,
      };
      // (the order's own figures are kept off the row: a row is what the screen draws)
      return { row, rank: ready ? 0 : locked ? 1 : 2, opens };
    });
    return rows.map((x, i) => Object.assign(x, { i }))
      .sort((a, b) => (a.rank - b.rank) || (a.rank === 1 ? a.opens - b.opens : 0) || (a.i - b.i))
      .map((x) => x.row);
  }

  // how long until a locked card unlocks, rounded up: 2 Days, 1 Hour, 3 Hours, 9 Minutes
  fcLockLeft(secs) {
    const left = Math.max(0, Number(secs) || 0);
    const say = (n, one) => n + ' ' + one + (n === 1 ? '' : 's');
    if (left >= 86400) return say(Math.ceil(left / 86400), 'Day');
    if (left >= 3600) return say(Math.ceil(left / 3600), 'Hour');
    return say(Math.max(1, Math.ceil(left / 60)), 'Minute');
  }

  /* ---- home and the card --------------------------------------------------------------------------------------------
   *
   * CARD, the third of home's buttons under the balance (home's round button at the top left was CARD, and is MY ECASH ID now), opens the
   * card's screen as a card's address does (`goFlashcard`), which asks for the card to be tapped; nothing of a card is shown before it has been read. The card's screen has the HOME
   * button in the same place, which comes back home (`fcGoHome`). A swipe does the same (`fcSwipe`): to the left on home is CARD,
   * to the right on the card's screen is HOME; nothing is drawn for it and nothing of a card is kept for it. */
  // the stores an earlier build kept for a swipe between home and the card: a card's last read and the newest card; cleared once
  FC_OLD_STORES = ['foxy.flashcard.reads', 'foxy.flashcard.last'];

  fcDropOldStores() {
    this.FC_OLD_STORES.forEach((k) => { try { FoxyStore.removeItem(k); } catch (e) {} });
  }

  // HOME, the round button at the top left of the card's screen
  fcGoHome() {
    if (this._pinLocked || this.cardTapOver() || this.cardFlowBusy()) return false;
    this._fcCard = null;
    this.setState({ screen: 'home', stack: [], fc: null, open0: false, fcFrom: '' });
    return true;
  }

  /* The swipe: `edge`, the strip at the left that is the back gesture's (`watchEdgeSwipe`); `travel`, how far sideways a swipe goes
   * at the least; `slop`, how far up or down it may wander; `ms`, how long it may take. */
  FC_SWIPE = { edge: 24, travel: 72, slop: 48, ms: 700 };

  fcWatchSwipe() {
    if (this._fcSwipeOn) return;
    this._fcSwipeOn = true;
    const S = this.FC_SWIPE;
    let live = false, x0 = 0, y0 = 0, t0 = 0;
    const start = (e) => {
      const t = e.touches && e.touches[0];
      live = !!t && e.touches.length === 1 && t.clientX > S.edge && this.fcSwipeFrom(e.target);
      if (t) { x0 = t.clientX; y0 = t.clientY; t0 = Date.now(); }
    };
    const end = (e) => {
      if (!live) return;
      live = false;
      const t = e.changedTouches && e.changedTouches[0];
      if (!t) return;
      const dx = t.clientX - x0, dy = Math.abs(t.clientY - y0);
      if (Math.abs(dx) < S.travel || dy > S.slop || Date.now() - t0 > S.ms) return;
      if (this.fcSwipe(dx < 0 ? 'left' : 'right') && this.haptic) this.haptic('light');
    };
    document.addEventListener('touchstart', start, { passive: true });
    document.addEventListener('touchend', end, { passive: true });
    this._fcSwipeOff = () => {
      document.removeEventListener('touchstart', start);
      document.removeEventListener('touchend', end);
      this._fcSwipeOn = false;
    };
  }

  /* whether a touch that starts on `target` may be this swipe: not in a field, not in anything that scrolls sideways, and not on the
   * turning card, the welcome's or the card screen's own, which a finger turns (26j-card-wheel.js, `fcSpinOn`): a quick turn to the
   * right is not HOME */
  fcSwipeFrom(target) {
    for (let n = /** @type {any} */ (target); n && n !== document.body && n.nodeType === 1; n = n.parentNode) {
      const tag = String(n.tagName || '');
      if (n.getAttribute && n.getAttribute('data-card-stage') === '1') return false;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return false;
      if (n.scrollWidth > n.clientWidth + 1) {
        let ox = '';
        try { ox = window.getComputedStyle(n).overflowX; } catch (e) {}
        if (ox === 'auto' || ox === 'scroll') return false;
      }
    }
    return true;
  }

  /* A swipe, `dir` 'left' or 'right': on home to the left is CARD (`goFlashcard`, which asks for the tap), on the card's screen to the
   * right is HOME (`fcGoHome`). Nothing while Foxy is locked, the menu is open, anything is up over the screen (a sheet, a pad, a card)
   * or a card flow is under way. Answers whether it did anything. */
  fcSwipe(dir) {
    const s = this.state;
    if (this._pinLocked || s.open0 || this.cardTapOver() || this.cardFlowBusy()) return false;
    // nor in the till, which has no card screen (26m-till.js)
    if (s.till) return false;
    if (s.screen === 'home' && dir === 'left') {
      console.log('[foxy] swipe: to the card');
      this.cardButton('swipe');
      return true;
    }
    if (s.screen === 'flashcard' && dir === 'right') {
      // from MY CARDS, back to its list (26u-my-cards.js)
      if (this.fcFromList()) { console.log('[foxy] swipe: back to MY CARDS'); return this.fcBackToList(); }
      console.log('[foxy] swipe: home');
      return this.fcGoHome();
    }
    return false;
  }

  /* ---- paying from the card (SEND on the card's screen) ----------------------------------------------------------
   *
   * SEND on a card's screen opens the app's own SEND MONEY screen in card mode: the camera as ever, PASTE, CONTACTS and
   * TYPE, and the card's WITHDRAW at the top; SEND ECASH and FOXY CARD are not there. What is read goes to the same
   * confirmation, with the card in a FROM row and NEXT for PAY. NEXT reads the payment's total (the amount and the fee the
   * confirmation showed) off the card exactly as a till reads a card that pays it (`fcPayRun`, with `send`): the PIN,
   * the per tap limit's wait, the card's own change, a tap taken up again. The pieces the card pays this phone are held
   * for the payment and nothing else (08a-flashcard.js, `cardOutHold`), and the app's own payment (`startSendNow`) is
   * made with them. Made: PAYMENT SENT as ever. Not made: they go back on the card at its next tap, as a till's refusal
   * does, and the screen says NOT PAID.
   *
   * A bitcoin address is paid on chain the same way, where the mint pays on chain (`fcOutAddress`): the phone's own
   * on-chain confirmation (26b-onchain.js) with the FROM FOXY CARD row and NEXT, the card read for the amount and the fee
   * option's reserve (`fcOcNext`), and the phone's own on-chain melt made with the held pieces (`fcOcPay`). PENDING is then
   * the phone's to follow, for as long as it follows any payment on chain. What comes back after the card has gone (the
   * reserve the transaction did not use, or all of it where the mint does not take it) is the card's, owed to it and put
   * on at its next tap; until then each launch says so (`fcMoneyWaiting`).
   *
   * Card mode is `sendFrom: 'card'` in the state, set by SEND and by nothing else, and true only while the card's screen
   * is under the flow (`fcOutMode`). Leaving the flow by any way (back past SEND MONEY, home, another screen) ends it
   * (`syncCardOut`). A Cashu request is said no to (12-receive.js, `acceptTarget`), and a bitcoin address at a mint that
   * does not pay on chain. */
  FC_OUT_SCREENS = ['sendHow', 'sendType', 'contacts', 'sendConfirm', 'sendDone', 'ocConfirm'];

  fcOutMode() {
    const s = this.state;
    return s.sendFrom === 'card' && !!s.fc && !!this._fcCard && (s.stack || []).indexOf('flashcard') >= 0;
  }

  // card mode is put down as soon as the flow is not on screen, so it cannot come back with a later SEND
  syncCardOut() {
    const s = this.state;
    if (s.sendFrom !== 'card') return;
    const on = this.fcOutMode() && (this.FC_OUT_SCREENS.indexOf(s.screen) >= 0 || (s.screen === 'amount' && (s.flow === 'send' || s.flow === 'onchain')));
    if (!on) this.setState({ sendFrom: '' });
  }

  // SEND, the tile on the card's screen, and SCAN under it (the same camera); PASTE brings what it read (`pasted`), taken as the camera takes it
  fcOutOpen(pasted) {
    if (!this.fcReady('Paying from the card')) return;
    const fc = this.state.fc;
    /* The way to pay first (the camera, PASTE, CONTACTS, TYPE, or the card's WITHDRAW): no currency is asked before it. A card of software
     * 1.23 that holds both is asked which pays once what is paid is known, and only where both could pay it (`fcOutUnitAsk`, on the
     * confirmation); WITHDRAW asks its own question. One that holds one pays in that one. */
    this._fcFlowUnit = null;
    this._fcOutUnitFor = '';
    this._fcOutAsking = false;
    const both = !!(fc.v123 && fc.bal && fc.bal.usd > 0 && fc.bal.sat > 0);
    if (fc.v123 && fc.bal && !both) this._fcFlowUnit = fc.bal.usd > 0 ? 'usd' : fc.bal.sat > 0 ? 'sat' : null;
    if (!both && !(this.fcHeld(fc, this.fcUnit()) > 0)) { this.toast('There is nothing on this card.', true); return; }
    this.setState(p => ({
      screen: 'sendHow', stack: p.stack.concat([p.screen]), flow: 'send', sendFrom: 'card', tokenMode: false,
      amount: '', asset: '', unit: 'USD', recipient: '', recipientKind: '', emailDraft: '', note: '', noteDraft: '',
    }));
    if (pasted) this.acceptTarget(pasted);
  }

  /* PASTE, in the row at the bottom of the card's screen: what the clipboard holds, paid from the card as SEND pays what its
   * camera reads (`fcOutOpen`, card mode). The clipboard is read at the press, before any tap of the card: through the phone,
   * iOS's "Allow Paste" each time (09-melt-paste-switch.js `pasteRead`). */
  fcOutPaste() {
    this.pasteRead((t) => {
      const text = String(t || '').trim();
      if (!text) { this.toast('There is nothing to paste.', true); return; }
      this.fcOutOpen(text);
    }, 'Use scan.');
  }

  /* A card of software 1.23 that holds both, paying from SEND: which pays, asked on the confirmation once what is paid is known (the
   * wallet's own rule, 08a-flashcard.js `cardPayUnit`): where both of the card's balances cover it, the CURRENCY screen asks, and the
   * fee is asked in the one chosen; where one does, that one, with nothing asked; where neither does, its bitcoin, and NEXT says what
   * the card holds. Answers whether the question is up (nothing is quoted meanwhile). Asked again for another payment. */
  fcOutUnitAsk() {
    const s = this.state;
    const fc = s.fc;
    if (s.screen !== 'sendConfirm' || !this.fcOutMode() || !fc || !(fc.v123 && fc.bal && fc.bal.usd > 0 && fc.bal.sat > 0)) return false;
    const ask = this.sendAsk ? this.sendAsk() : null;
    if (!ask) return false;
    if (this._fcOutUnitFor === ask.key && (this._fcFlowUnit === 'usd' || this._fcFlowUnit === 'sat')) return false;
    const W = this.fcW();
    const sats = ask.inv ? Math.round(Number(W && W.amountOf ? W.amountOf(ask.inv) : 0) || 0) : Math.round(Number(ask.sats) || 0);
    const px = Number(this.px && this.px()) || 0;
    const cents = px > 0 ? Math.ceil(sats / 1e8 * px * 100) : 0;
    // (with no price, whether the dollars cover it is not known here: they are offered, and the card's own total says at NEXT)
    const covers = { sat: fc.bal.sat >= sats, usd: px > 0 ? fc.bal.usd >= cents : true };
    if (covers.sat && covers.usd) {
      /* Asked already: chosen and on its way (`currencyPick` takes the question down first), or backed out of, the question still
       * waiting for an answer, which is a way back from this payment: back past the confirmation to where it came from. */
      if (this._fcOutAsking) {
        if (!this._fcUnitThen) return true;
        this._fcUnitThen = null;
        this._fcOutAsking = false;
        this.back();
        return true;
      }
      this._fcOutAsking = true;
      this.fcPickUnit({ question: 'PAY FROM WHICH?', foot: 'This card holds dollars and bitcoin. You are asked when both could pay.',
                        bal: { usd: fc.bal.usd, sat: fc.bal.sat }, short: { usd: '', sat: '' } },
                      (u) => {
                        this._fcOutAsking = false;
                        this._fcFlowUnit = u;
                        this._fcOutUnitFor = ask.key;
                        // the fee is asked again, in the currency chosen
                        this._quotedFor = null;
                        this.forceUpdate();
                      });
      return true;
    }
    this._fcFlowUnit = covers.usd && !covers.sat ? 'usd' : 'sat';
    this._fcOutUnitFor = ask.key;
    this._quotedFor = null;
    return false;
  }

  /* WITHDRAW, the row on SEND MONEY in card mode: back to the card's screen, out of card mode, and the withdrawal as the
   * card's own tile always began it (`fcWithdraw`), so that it ends on the card's screen as it always did. */
  fcOutWithdraw() {
    this.setState(p => {
      const stack = (p.stack || []).slice();
      const to = stack.length ? stack.pop() : 'flashcard';
      return { screen: to, stack, sendFrom: '', flow: 'receive', amount: '', unit: 'USD', recipient: '', recipientKind: '' };
    });
    this.fcWithdraw();
  }

  /* NEXT on the confirmation in card mode. Everything that can be said before the card is touched is said here: no route,
   * another mint, a payment of this already going, a fee not known yet, a card that does not hold the total. Then the tap. */
  fcOutNext() {
    const W = this.fcW();
    const s = this.state;
    if (!W || !this.fcOutMode()) { this.back(); return; }
    if (!W.connected) { this.offlineNo('Paying from the card'); return; }
    if (!this.fcReady('Paying from the card')) return;
    const fc = s.fc;
    const to = String(s.recipient || '').trim().replace(/^lightning:/i, '');
    const want = to.toLowerCase();
    if ((W.pendingMelts && W.pendingMelts().some(m => m && ((m.bolt11 && m.bolt11.toLowerCase() === want) || (m.payee && m.payee === want))))
        || this._sendRun) { this.showPayPending(); return; }
    // the fee the confirmation showed, on the very invoice that is paid: never a tap for a total that is not known
    const ask = this.sendAsk();
    const q = this._feeQuote;
    /* A dollar card pays in dollars, as a melt of its cents at the card's mint (the quote was asked in dollars,
     * 03-send.js `quoteSendFee`), and its total is in cents; a bitcoin card's is in sats, as ever. A quote in the other unit
     * (asked before the card was read) is not paid with. */
    // (a card of software 1.23 that holds both: the currency chosen to pay from, `fcUnit`)
    const unit = this.fcUnit() === 'usd' ? 'usd' : 'sat';
    const inUnit = !!q && (q.unit || 'sat') === unit;
    let send = null;
    if (inUnit && ask && ask.inv && q.bolt11 === ask.inv) send = { to, key: fc.key, quote: q, unit };
    else if (inUnit && ask && ask.addr && this._found && this._found.addr === ask.addr && this._found.sats === ask.sats && q.bolt11 === this._found.pr) {
      send = { to, key: fc.key, quote: q, found: this._found, unit };
    }
    if (!send) { this.toast('Foxy is still asking the mint for the fee.', true); return; }
    const total = W.cardOutTotal ? W.cardOutTotal(q.amount, q.feeReserve, unit) : q.amount + q.feeReserve;
    if (total > this.fcHeld(fc, unit)) { this.fcFailed({ card: 'not-enough', balance: this.fcHeld(fc, unit), cardUnit: unit }, { taken: true }); return; }
    // Tor can drop while the confirmation sits open: given a moment to come back, as a payment from this phone is (`startSend`)
    const G = window.FoxyGate;
    const fresh = (G && G.recheck) ? G.recheck() : null;
    Promise.resolve(fresh).then((ok) => {
      if (fresh && !ok) { this.offlineNo('Paying from the card'); return; }
      this.fcPayRun(total, '', false, false, null, send);
    });
  }

  /* The card has paid this phone the total, and its pieces for it are held: the payment is made with them, on the screen a
   * payment from this phone is made on. Change the card is still owed (its sheet was closed before it went on) is asked for
   * once the payment is over (`fcOutSettled`). */
  fcOutPay(r, send, sats) {
    // the money that came off the card is the holder's own move, said by this flow and not announced
    if (r && r.hash) this.txIsNew(r.hash);
    const ch = r && r.change;
    // the change in the card's own unit: a dollar card's is in cents, with its `sats` 0 (08a-flashcard.js, `cardGot`)
    const owe = this.fcAmt(ch);
    const o = Object.assign({}, send, {
      held: (r && r.held) || '', card: send.key, sats, unit: send.unit === 'usd' ? 'usd' : 'sat',
      change: (ch && !ch.written && !ch.unmade && owe > 0) ? owe : 0,
      changeLater: (ch && ch.unmade && owe > 0) ? owe : 0,
      /* (the card's own change went on in the sheet and the rest waits for its PIN, `fcChangeInSheet`'s `pinTail`, its drop-off held from
       * there: the one question once the payment is made, as after a payment to this phone; review of 2026-11-26, 4) */
      pinTail: (ch && !ch.written && ch.pinTail) || null, tailHash: (r && r.hash) || '', tailCard: (ch && ch.card) || send.key,
    });
    this.refreshBalance();
    this.loadHistory();
    if (!o.held) {
      // (not to be: the pieces were not held, and are in this phone's own balance)
      this.blockedCard('fc-out-lost', {
        tone: 'warn', title: 'NOT PAID',
        reason: this.fcSats(sats, send.unit) + ' came off the card into this phone, and could not be kept for this payment. Nothing was paid.',
      });
      return;
    }
    // a bitcoin address: paid on chain, on the confirmation it was read on
    if (send.onchain) { this.fcOcPay(o, send); return; }
    /* What came off the card for this payment, for the card's screen the confirmation returns to (24-render-receive-and-send.js,
     * `dismissPaid`): the card is not read again there, so its figure is stepped down by this much. */
    this._fcPaidOff = { key: send.key, unit: o.unit, off: Math.max(0, Math.round(Number(sats) || 0)) };
    clearTimeout(this._sendA); clearTimeout(this._sendB); clearInterval(this._eta);
    this.setState(p => ({ screen: 'sendDone', stack: p.stack.concat([p.screen]), sendPhase: 'in', etaLeft: 600 }));
    this.startSendNow(send.to, o);
  }

  // whether the card's pieces for this payment are still held, and so not in a melt
  fcOutStillHeld(o) {
    const W = this.fcW();
    return !!(W && W.cardOutHeld && o && o.held && W.cardOutHeld().some((h) => h.id === o.held));
  }

  /* The payment was not made, and the card's pieces are still held for it: they go back to the card (made into pieces for it
   * and owed to it), and NOT PAID says so, with TAP CARD to put them on. Once only, however many ways it ended. */
  fcOutBack(o, e) {
    const W = this.fcW();
    if (!W || !o || o.done) return;
    o.done = true;
    // nothing left the card for good: no confirmation is to step its figure down (`_fcPaidOff`, kept by `fcOutPay` for `dismissPaid`)
    this._fcPaidOff = null;
    const said = e ? String(W.reason ? W.reason(e) : (e.message || '')) : 'The payment could not be started.';
    console.log('[foxy] card: a payment from the card was not made; what it paid goes back to it');
    const tell = (r) => {
      this.refreshBalance();
      this.loadHistory();
      // in the card's own unit: a dollar card's cents
      const amount = this.fcAmt(r) || Math.round(Number(o.sats) || 0);
      this.fcFailed({ card: 'not-paid-out', message: said, amount, unit: o.unit === 'usd' ? 'usd' : 'sat', made: !!(r && r.made) }, { paying: true });
    };
    W.cardOutBack(o.held).then(tell, () => tell(null));
  }

  /* TAP CARD on NOT PAID: the card's own phone writes with its own proof and no PIN; any other, as a till writes change. */
  fcOutWrite() {
    const fc = this.state.fc;
    // (a card of 1.21 and on wants its PIN for every load, its owner's too: asked before the tap, `fcWriteAsk`)
    if (fc && fc.ownedHere && !this.fcCardPinFirst()) { this.fcWriteRun('', { owner: true }); return; }
    this.fcWriteAsk({});
  }

  // a payment from the card is over: made (`paid`), or pending; change the card is still owed is asked for once it is made
  fcOutSettled(o, paid) {
    if (!o || o.done) return;
    o.done = true;
    const W = this.fcW();
    if (W && W.cardOutDone) W.cardOutDone(o.held);
    /* Not made (pending, or stopped): no confirmation comes to step the card's figure down, and what `fcOutPay` kept for one
     * (`_fcPaidOff`) would be taken by the next, a payment on chain from the card's screen that keeps none. Made, it is kept:
     * the confirmation raised after this is what takes it (24-render-receive-and-send.js, `dismissPaid`). */
    if (!paid) { this._fcPaidOff = null; if (o.pinTail) this.fcTailLetGo('the payment from the card was not made', o.tailHash); return; }
    // (the tail: held again for the question's time, which the payment's own may have used up, and asked once, `fcChangeTail`)
    if (o.pinTail && this.fcOwedAfterPaying()) { this.fcTailHold(o.tailHash); this.fcChangeTail(o.pinTail.back, o.pinTail.unit, o.tailCard, o.tailHash); }
    else if (o.change > 0 && this.fcOwedAfterPaying()) this.fcChangeWaiting(o.change, 0, o.unit, '', '', o.tailHash);
    else if (o.changeLater > 0) this.fcChangeLater(o.changeLater, 0, o.unit);
  }

  /* The sats a card holds, as its screen read it: a card of 1.23's bitcoin balance, a bitcoin card's balance, and none on a dollar card
   * (whose `balance` is cents). What a payment on chain from the card is held to (26b-onchain.js, red team CRD-M8). */
  fcSatsHeld(fc) {
    if (!fc) return 0;
    if (fc.bal && typeof fc.bal === 'object') return Math.max(0, Math.round(Number(fc.bal.sat) || 0));
    return fc.unit === 'usd' ? 0 : Math.max(0, Math.round(Number(fc.balance) || 0));
  }

  /* A payment from the card that did not end paid (03-send.js, `startSendNow`): one pending with the mint keeps its hold marked in use
   * (its melt holds the pieces, and the mint's answer settles it, as any pending payment), and is over for the screen; anything else is
   * over as not made (`fcOutSettled`). The pending check came after the settling, which let the hold go (red team CRD-H11). */
  fcOutFailedSettle(o, e) {
    if (!o) return;
    if (e && e.pending) {
      if (o.done) return;
      o.done = true;
      this._fcPaidOff = null;
      return;
    }
    this.fcOutSettled(o, false);
  }

  /* A bitcoin address read in card mode (12-receive.js, `acceptTarget`). Whether this mint pays on chain at all is asked of it
   * first (its NUT-30 melt, `onchainLimits`, once a mint): one that does not is said in the card's words, and nothing moves.
   * A mint that could not be asked has not said no: the address goes to the confirmation, which asks it for the fee and
   * says what it answers. */
  fcOutAddress(text) {
    const W = this.fcW();
    if (!W || !W.connected) { this.offlineNo('Paying from the card'); return; }
    /* A dollar card pays Lightning, by a melt of its dollars: a mint's payment on chain is in sats (16a-onchain.js), and is
     * not made from one. Said before the mint is asked anything. */
    // (a card of 1.23 that holds bitcoin as well pays an address from its bitcoin: nothing to ask, only sats go on chain)
    const fc0 = this.state.fc;
    if (fc0 && fc0.v123 && fc0.bal && fc0.bal.sat > 0) this._fcFlowUnit = 'sat';
    if (this.fcUnit() === 'usd') {
      this.blockedCard('fcOutNot', {
        tone: 'warn', title: 'THAT WON\u2019T WORK',
        reason: 'A dollar card pays Lightning invoices. To pay a bitcoin address, WITHDRAW to this phone and pay it from your bitcoin.',
        chip: 'Nothing was taken from the card.',
      });
      return;
    }
    // with the mint they are this mint's (`onchainAsk`)
    const ocAt = W.canonicalMint ? W.canonicalMint(W.mintUrl) : String(W.mintUrl || '').replace(/\/+$/, '');
    Promise.resolve(W.onchainLimits ? W.onchainLimits() : null).then((limits) => {
      // left card mode while the mint was asked: nothing to do
      if (!this.fcOutMode()) return;
      const known = !!(W.onchainKnown && W.onchainKnown());
      if (known) this.setState({ ocLimits: limits || null, ocLimitsMint: ocAt });
      if (known && !(limits && limits.send)) {
        this.blockedCard('fcOutNot', {
          tone: 'warn', title: 'THAT WON\u2019T WORK',
          reason: this.mintName() + ' does not pay bitcoin addresses, so a Foxy Card cannot pay one from here. '
            + 'Ask them for a Lightning invoice, or WITHDRAW to this phone and pay from a mint that does.',
          chip: 'Nothing was taken from the card.',
        });
        return;
      }
      this.payOnchain(text);
    }, () => this.payOnchain(text));
  }

  /* NEXT on the on-chain confirmation in card mode, as `fcOutNext` is for Lightning: what can be said before the card is
   * touched is said here. The card is then read for the amount and the reserve of the fee option chosen, with the mint's fee
   * on the pieces they are cut into (`cardOutTotal`), as a till reads it: the PIN, the per tap limit and its wait, all as
   * they are for any payment. */
  fcOcNext() {
    const W = this.fcW();
    const s = this.state;
    if (!W || !this.fcOutMode()) { this.back(); return; }
    if (!W.connected) { this.offlineNo('Paying from the card'); return; }
    if (!this.fcReady('Paying from the card')) return;
    const fc = s.fc;
    // (a dollar card never reaches the on-chain confirmation: `fcOutAddress` says so first)
    if (this.fcUnit() === 'usd') { this.fcOutAddress(''); return; }
    const plan = s.ocPlan;
    const pick = plan ? plan.options.filter(o => o.index === s.ocFee)[0] : null;
    if (!plan || !pick) { this.toast('Foxy is still asking the mint for the fee.', true); return; }
    // a quote for another address or amount than the one on screen is asked again, never paid (`ocPlanFits`)
    if (this.ocPlanFits && !this.ocPlanFits(plan)) { this.setState({ ocPlan: null, ocFee: null }); this.toast('The amount or the address changed. Nothing was paid.', true); this.ocQuote(); return; }
    // this one already handed to the mint (here or at another mint, `onchainOpen`): it is followed, and not paid twice (ONC-X1)
    let onFile = false;
    try { onFile = !!(W.onchainOpen ? W.onchainOpen(plan.id) : (W.onchainSending && W.onchainSending().some(r => r && r.quote === plan.id))); } catch (eF) { onFile = false; }
    if (s.ocBusy || onFile) {
      this.setState({ ocPlan: null, ocFee: null, ocTo: '', ocSats: 0 });
      this.showPayPending();
      return;
    }
    // (nor while a new quote is being asked for: NEXT pays the one that lands)
    if (s.ocQuoting) { this.toast('Foxy is still asking the mint for the fee.', true); return; }
    /* A payout to this address still going through: asked first, on the same two-button card as from this phone (`ocPay`),
     * before the card is read. GO AHEAD reads it, for this quote. */
    const again = this._ocPayAgain === plan;
    this._ocPayAgain = null;
    if (!again && this.ocSameAddressOut && this.ocSameAddressOut(plan).length) {
      this.blockedCard('ocTwice', {
        tone: 'warn', title: 'PAYMENT PENDING',
        reason: 'A payment to this address is still going through. Pay it again?',
        retry: 'GO AHEAD', go: () => { if (this.state.ocPlan === plan) { this._ocPayAgain = plan; this.fcOcNext(); } },
        shut: { label: 'CANCEL', pill: true, tap: () => {} },
      });
      return;
    }
    const total = W.cardOutTotal ? W.cardOutTotal(plan.sats, pick.fee) : plan.sats + pick.fee;
    if (total > this.fcHeld(fc, 'sat')) { this.fcFailed({ card: 'not-enough', balance: this.fcHeld(fc, 'sat') }, { taken: true }); return; }
    const send = { to: plan.address, key: fc.key, onchain: { plan, fee: pick.index } };
    const G = window.FoxyGate;
    const fresh = (G && G.recheck) ? G.recheck() : null;
    Promise.resolve(fresh).then((ok) => {
      if (fresh && !ok) { this.offlineNo('Paying from the card'); return; }
      this.fcPayRun(total, '', false, false, null, send);
    });
  }

  /* The card has paid this phone the total, and its pieces are held: they are handed to the mint on chain by the phone's own
   * on-chain payment (`onchainPay`, with them), on the screen the phone's own is handed over on, and said as it says it.
   * Whatever the mint gives back of the reserve is owed to the card now (`cardOutBack`), and said (`fcMoneyWaiting`). Not
   * made with the pieces still held (refused before the melt, or by the mint at once): back to the card, NOT PAID, as for
   * Lightning (`fcOutBack`). A melt whose answer did not come is the mint's to say: followed as any payment on chain is. */
  fcOcPay(o, send) {
    const W = this.fcW();
    const plan = send.onchain.plan;
    this.setState({ ocBusy: true });
    this.showMelt('Handing it to the mint\u2026');
    /* Asked inside a promise: the card has paid by now, and a wallet that refused by throwing (no route, say) went past
     * both handlers below, with the card's pieces left held, nothing owed to the card and the overlay up. */
    Promise.resolve()
      .then(() => W.onchainPay(plan, send.onchain.fee, (stage) => { if (stage === 'paying') this.meltSays('Sending it on chain\u2026'); },
                               { held: o.held, card: o.card }))
      .then((done) => {
        this.hideMelt();
        this.setState({ ocBusy: false, ocPlan: null, ocTo: '', ocSats: 0 });
        this.refreshBalance();
        this.loadHistory();
        this.onchainWatchLater();
        const txid = this.ocTxidOf(done.outpoint);
        if (txid) W.tag('onchain-' + done.quote, { txid: txid });
        // the card's own change from the tap, as after a Lightning payment
        this.fcOutSettled(o, true);
        if (done.state === 'UNKNOWN') this.showPayPending();
        else this.announcePayment({ dir: 'out', sats: done.sats, hash: 'onchain-' + done.quote, to: 'a bitcoin address', force: true });
        const back = done.cardChange;
        if (!(back && back.sats > 0)) return null;
        return W.cardOutBack(back.id).then(() => null, () => null).then(() => {
          this.refreshBalance();
          this.loadHistory();
          this.fcMoneyWaiting();
        });
      }, (e) => {
        this.hideMelt();
        this.setState({ ocBusy: false });
        if (this.fcOutStillHeld(o)) { this.fcOutBack(o, e); return; }
        o.done = true;
        // with the mint, its answer lost: the plan goes with it, so nothing on screen can pay that quote again (ONC-X1)
        this.setState({ ocPlan: null, ocFee: null, ocTo: '', ocSats: 0 });
        this.refreshBalance();
        this.loadHistory();
        this.onchainWatchLater();
        this.showPayPending();
      });
  }

  /* The connect's sweep is over (06-wallet-boot-and-restore.js, `onCaughtUp`). Where it made money owed to a card that was
   * not here (a payment's change left in its hold when Foxy closed, or a payment found never to have gone), it is said now:
   * the launch's own word came before the sweep had made it, and found nothing. */
  fcCaughtUp(info) {
    if (info && Number(info.cardOwed) > 0) this.fcMoneyWaiting();
  }

  /* Money owed to a card from a payment it made out of this phone, whose card was gone by the time it was owed: an on-chain
   * payment's unused reserve, or the whole of one the mint did not take. Said at every launch until it is on the card, and
   * when it comes to be owed; one button, the tap that puts it on (`fcWriteAsk`). It is also a row at the top of the card's
   * HISTORY (`fcHistNotes`), with the card's menu turning amber. Answers whether it said anything. */
  fcMoneyWaiting() {
    const W = this.fcW();
    const owed = ((W && W.cardOwed && W.cardOwed()) || []).filter((r) => r && r.out);
    // in the unit of the card it is owed to (a card's rows are of its one unit)
    const u = owed.length ? this.fcUnitOf(owed[0]) : 'sat';
    const sats = owed.filter((r) => this.fcUnitOf(r) === u).reduce((n, r) => n + this.fcAmt(r), 0);
    if (!(sats > 0)) return false;
    this.blockedCard('fc-money-waiting', {
      tone: 'warn', title: 'YOUR CARD HAS MONEY WAITING',
      reason: 'Tap your card to put ' + this.fcSats(sats, u) + ' back on it.',
      retry: 'TAP CARD', go: () => this.fcWriteAsk({}),
    });
    return true;
  }

  /* ---- What the card's screen does not say, and its HISTORY does --------------------------------------------------------------
   *
   * The card's screen is its name, its picture, its balance and DEPOSIT and WITHDRAW. What the mint says is already spent, money
   * waiting to go onto a card, how fresh the mint's word is and the card's limits are rows at the top of the card's HISTORY
   * (`fcHistNotes`, drawn by 26-render-history-and-contacts.js in that screen's own row style). The two that want the person
   * (the mint's word, red; money waiting, amber) turn a ring on the card's menu button and make HISTORY in its menu glow
   * (`fcAlert`), red over amber, until they clear. */

  /* What the mint says is already spent on this card, in words, or ''. */
  fcSpentWords(fc) {
    if (!(fc && fc.check && fc.check.spent)) return '';
    const si = fc.check.spentIn;
    if (si && (si.usd > 0 || si.sat > 0)) {
      const parts = [];
      if (si.usd > 0) parts.push(this.fcSats(si.usd, 'usd'));
      if (si.sat > 0) parts.push(this.fcSats(si.sat, 'sat'));
      return 'The mint says ' + parts.join(' and ') + ' is already spent';
    }
    return 'The mint says ' + this.fcSats(fc.check.spent, fc.unit) + ' is already spent';
  }

  /* How fresh the mint's word on this card is: [words, ink]. The time where it has just been asked, or was asked before about these
   * same pieces; not verified where it never has, or where the mint says some of it is spent. A card with nothing on it has nothing a
   * mint could dispute. A card of software 1.20 keeps the mint's proof with its pieces, and for it the words say more than the mint's
   * word: that every piece on it is real, which the mint's word that a piece is unspent does not. Red where the mint says a piece is
   * spent or this phone found a proof false; the time where the mint was asked (or was, for these same pieces) and every piece was
   * found real; amber otherwise, a card loaded by a build that sends no proofs among them. A card of 1.19 and before has no proofs,
   * and its words are the mint's word alone. (The mint's word is dated by the time of day it was had, in this phone's clock: "Verified
   * At 11:42am".) */
  fcVerifiedWords(fc) {
    const AMBER = '#F7931A';
    const RED = '#FF5C5C';
    const DIMMED = 'rgba(var(--ink-rgb),.62)';
    const fresh = !!fc && !fc.setUp && fc.pin !== 'blocked';
    const blocked = !!fc && fc.pin === 'blocked';
    const proofs = !!(fc && fc.proofs);
    const sound = !proofs || !(fc.count > 0) || fc.real === 'ok';
    return (!fc || fresh || blocked || !fc.hasRecord) ? ['', DIMMED]
      : ((fc.check && fc.check.spent) || (proofs && fc.real === 'fake')) ? ['Not Verified', RED]
      : (fc.check === 'asking' || (proofs && fc.real === 'asking')) ? ['Verifying\u2026', DIMMED]
      : (sound && (fc.check === 'ok' || !(fc.count > 0))) ? ['Verified At ' + this.fcAt(fc.checkedAt || Date.now()), DIMMED]
      : (sound && fc.checkedAt) ? ['Verified At ' + this.fcAt(fc.checkedAt), DIMMED]
      : ['Not Verified', AMBER];
  }

  /* The card's limit, as its face said it: its limit on one payment, or NO LIMIT; a card with no PIN says so after a bar, "NO LIMIT |
   * NO PIN". What it pays without its PIN is what LIMITS in the menu says. A card whose one limit is a daily one (set by an older Foxy)
   * says nothing of limits at all: this phone sets no daily limit, and says nothing about one. A card that waits for its limit says it
   * as the rate it makes (26j-card-wheel.js `fcSpeedText`). A blocked card says nothing. Its parts: `label`, `figure` and `noPin`;
   * `fcLimitWords` joins them as the face did. */
  fcLimitParts(fc) {
    const none = { label: '', figure: '', noPin: false };
    if (!(fc && fc.hasRecord) || fc.pin === 'blocked') return none;
    const U = fc.unit === 'usd' ? 'usd' : 'sat';
    // (software 1.23: for both its currencies together, in dollars)
    const LU = fc.cents ? 'usd' : U;
    const tapped = !!(fc.tap && fc.tap.limited);
    const noPin = !!(fc.setUp && fc.pinSet && fc.noPin && fc.noPin.known && fc.noPin.set);
    const base = (tapped && fc.tap.paced) ? { label: 'PER SECOND LIMIT', figure: this.fcSpeedText(fc.tap.limit, LU, this.fcKeptUsd(fc)) }
      : tapped ? { label: 'PER TAP LIMIT', figure: this.fcPrice(fc.tap.limit, LU) }
      // another phone's card keeps its per tap limit to its owner: it is not said to have none
      : (fc.tap && fc.tap.paced && fc.ownedHere !== true && !fc.guestRead) ? { label: '', figure: '' }
      // only a no PIN limit: nothing is said of it here (the LIMITS row does)
      : noPin ? { label: '', figure: '' }
      : (Number(fc.limit) > 0) ? { label: '', figure: '' } : { label: 'NO LIMIT', figure: '' };
    return Object.assign(base, { noPin: !!fc.setUp && !fc.pinSet });
  }
  fcLimitWords(fc) {
    const p = this.fcLimitParts(fc);
    const base = p.label + (p.figure ? ' ' + p.figure : '');
    return p.noPin ? (base ? base + ' | NO PIN' : 'NO PIN') : base;
  }

  /* What this phone owes cards, each card's in one row: the card in view is "this card", any other is named. */
  fcOwedWords(fc) {
    return this.fcOwed().map((r) => ({
      key: r.key,
      text: this.fcSats(r.amount, r.unit) + ' is waiting to go onto ' + ((fc && fc.key === r.key) ? ((t) => (typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(t) : t))('this card') : this.fcNameKept(r.key) ? this.fcName(r.key) : ((t) => (typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(t) : t))(this.fcName(r.key))),
      sub: (fc && fc.key === r.key) ? 'Press here, then tap it.' : 'Press here, then tap that card.',
    }));
  }

  /* Pending interrupted withdrawals for this card (including Build 34 rows) that can be finished with a PIN tap. */
  fcAskedPending(fc) {
    const W = this.fcW();
    if (!(W && W.cardAskedPending && fc && fc.key)) return [];
    try { return W.cardAskedPending(fc.key) || []; } catch (e) { return []; }
  }

  /* What the card's menu button and its HISTORY row say: 'red' while the mint says something on the card is already spent, 'amber'
   * while money waits to go onto a card or a withdrawal waits to finish, red over amber, and '' when neither stands. */
  fcAlert(fc) {
    if (this.fcSpentWords(fc)) return 'red';
    return (this.fcOwed().some((r) => r.amount > 0) || this.fcAskedPending(fc).length > 0) ? 'amber' : '';
  }

  /* The look of it: the ring that turns on home's shield and menu button ('foxyRing'), in the colour, on the card's menu button; and
   * on HISTORY in the card's menu the same ring, its label in the colour, and a soft glow (home's BACKUP row's, `alertGlow`, red; the
   * same in amber, `warnGlow`). */
  fcAlertLook(kind) {
    const ink = kind === 'red' ? '#FF5C5C' : kind === 'amber' ? '#F7931A' : '';
    const ink2 = kind === 'red' ? 'rgba(255,92,92,.28)' : kind === 'amber' ? 'rgba(247,147,26,.28)' : '';
    const ring = ink ? 'foxyRing 1.15s linear infinite' : 'none';
    return {
      kind, ringInk: ink || 'transparent', ringInk2: ink2 || 'transparent', ring,
      row: !ink ? {} : { ringInk: ink, ringInk2: ink2, ring, labelInk: ink,
        glow: (kind === 'red' ? 'alertGlow' : 'warnGlow') + ' 10.4s ease-in-out infinite' },
    };
  }

  /* The rows at the top of the card's HISTORY, in that screen's own row style (26-render-history-and-contacts.js, `histNotes`): the
   * mint's word in red, with what clears it under it; each card owed money in amber, which a press puts on (the tap the amber box on
   * the card's screen had, `fcWriteAsk`); how fresh the mint's word is, in grey; the card's limits, in grey. */
  fcHistNotes(fc) {
    if (!fc || !fc.key) return [];
    const RED = 'var(--bad)';
    const AMBER = 'var(--btc-ink)';
    const GREY = 'rgba(var(--ink-rgb),.5)';
    const row = (o) => Object.assign({ initial: '', amtText: '', amtColor: 'var(--ink)', amtSub: '', line3: '', balText: '',
      line2Weight: '600', cardEdge: '1.5px', cardSpin: 'none', cardBg: 'var(--surface)', open: () => {} }, o);
    const rows = [];
    const spent = this.fcSpentWords(fc);
    if (spent) {
      rows.push(row({ kind: 'spent', name: spent, initial: '!', tileBg: RED, stroke: 'rgba(var(--bad-rgb),.7)',
        line2: 'WITHDRAW ALL or RESET clears it off the card', line2Color: RED }));
    }
    this.fcOwedWords(fc).forEach((o) => {
      rows.push(row({ kind: 'owed', name: o.text, initial: '!', tileBg: AMBER, stroke: AMBER, line2: o.sub, line2Color: AMBER,
        open: () => this.fcHistWrite() }));
    });
    this.fcAskedPending(fc).forEach((p) => {
      rows.push(row({ kind: 'askback', name: 'Withdrawal did not finish', amtText: this.fcSats(p.want || p.amount, p.unit),
        initial: '!', tileBg: AMBER, stroke: AMBER, line2: 'Tap the card to finish the withdrawal.', line2Color: AMBER,
        open: () => this.fcHistAskBack(p.card, p.unit) }));
    });
    const v = this.fcVerifiedWords(fc);
    if (v[0]) {
      rows.push(row({ kind: 'verified', name: v[0], initial: '\u2713', tileBg: 'rgba(var(--ink-rgb),.18)', stroke: 'rgba(var(--ink-rgb),.12)',
        line2: '', line2Color: GREY, line2Weight: '500' }));
    }
    const lim = this.fcLimitParts(fc);
    if (lim.label || lim.noPin) {
      const words = (t) => t.charAt(0) + t.slice(1).toLowerCase();
      rows.push(row({ kind: 'limit', name: lim.label ? words(lim.label) : 'No PIN', amtText: lim.figure,
        initial: '\u2014', tileBg: 'rgba(var(--ink-rgb),.18)', stroke: 'rgba(var(--ink-rgb),.12)',
        line2: (lim.label && lim.noPin) ? 'No PIN' : '', line2Color: GREY, line2Weight: '500' }));
    }
    const above = this.fcAboveWords(fc);
    if (above) {
      rows.push(row({ kind: 'above', name: above.name, amtText: above.figure, initial: '\u2014', tileBg: 'rgba(var(--ink-rgb),.18)',
        stroke: 'rgba(var(--ink-rgb),.12)', line2: 'A till holds longer for those', line2Color: GREY, line2Weight: '500' }));
    }
    this.fcOwesParts(fc).forEach((o) => {
      rows.push(row({ kind: 'owes', name: 'Change owed to this card', amtText: o.figure, initial: '\u2014', tileBg: 'rgba(var(--ink-rgb),.18)',
        stroke: 'rgba(var(--ink-rgb),.12)', line2: o.state, line2Color: GREY, line2Weight: '500' }));
    });
    return rows;
  }

  /* The pieces a card holds above its limit on one tap: { name, figure }, or null. */
  fcAboveWords(fc) {
    if (!(fc && fc.hasRecord && fc.pin !== 'blocked' && fc.above > 0)) return null;
    return { name: 'In pieces above the limit', figure: this.fcPrice(fc.above, fc.unit === 'usd' ? 'usd' : 'sat') };
  }

  /* The change a card made for itself that no till has handed back (software 1.12), what it comes to and where it stands, one for each
   * state it is in: { figure, state } (dollars first and the sats after, as the balance is), and `fcOwesWords` as the screen said them. */
  fcOwesParts(fc) {
    if (!(fc && fc.hasRecord && fc.pin !== 'blocked')) return [];
    const U = fc.unit === 'usd' ? 'usd' : 'sat';
    return ((fc.owes && fc.owes.parts) || []).map((p) => {
      const pu = (p && (p.unit === 'usd' || p.unit === 'sat')) ? p.unit : U;
      return { figure: this.fcBoth(this.fcAmt(p), pu), state: this.FC_OWES[p.state] || '' };
    });
  }
  fcOwesWords(fc) {
    return this.fcOwesParts(fc).map((o) => ({ text: 'CHANGE OWED TO THIS CARD \u00b7 ' + o.figure + ' \u2014 ' + o.state }));
  }

  /* The amber row's press: what the box on the card's screen did. The write asks differently off the card's screen (`fcWriteAsk`: the
   * owner's own proof, the PIN before the tap, a visit to the mint the money is at), so HISTORY gives way to the card's screen first,
   * and the write is asked from there once it is up. */
  fcHistWrite() {
    if (this.state.screen === 'history' && (this.state.stack || []).slice(-1)[0] === 'flashcard') {
      this.setState((p) => ({ screen: 'flashcard', stack: p.stack.slice(0, -1) }));
      setTimeout(() => this.fcWriteAsk({}), 0);
      return;
    }
    this.fcWriteAsk({});
  }

  fcHistAskBack(key, unit) {
    if (this.state.screen === 'history' && (this.state.stack || []).slice(-1)[0] === 'flashcard') {
      this.setState((p) => ({ screen: 'flashcard', stack: p.stack.slice(0, -1) }));
      setTimeout(() => this.fcAskBackStart(key, unit), 0);
      return;
    }
    this.fcAskBackStart(key, unit);
  }

  /* The Foxy Card screen (`flashcard`): the card that was tapped, or the invitation to tap one. */
  /** @param {RenderContext} c */
  renderFlashcard(c) {
    const { s, sc } = c;
    const on = sc === 'flashcard';
    const W = on ? this.fcW() : null;
    const fc = (on && s.fc) || null;
    const now = Math.floor(Date.now() / 1000);
    const AMBER = '#F7931A';
    const RED = '#FF5C5C';
    /* A card's screen as last seen (`fc.asOf`, 26u-my-cards.js `myCardFc`): what needs the card asks for it first (`live`), and a card
     * that is another phone's now (`fc.handed`) is offered nothing that moves money. */
    const asOf = !!(fc && fc.asOf);
    const handed = !!(fc && fc.handed);
    const live = (go) => (asOf ? () => this.fcLiveFirst(go) : go);

    /* What this phone owes cards is not on this screen: it is a row at the top of the card's HISTORY (`fcHistNotes`), and the
     * menu button turns amber and HISTORY in the menu glows until it is written (`fcAlert`). What is left in the warning box is
     * what the card itself is waiting on: a tamper it marked, a renewal, a backup to move, a transfer to finish. */
    /* A card with no record has no menu, so no HISTORY to say it in: its screen keeps the amber line, as before. */
    const notes = !(on && fc && !fc.hasRecord) ? [] : this.fcOwedWords(fc).map((o) => ({ text: o.text + '. ' + o.sub, tap: live(() => this.fcWriteAsk({})) }));

    /* The card's own log, which only the card writes, is on this screen only
     * when the card has something to accuse: a tap it marked (a terminal
     * asked for more than its limit, three times or more inside ten seconds)
     * or a false time it was told. What else the card did is in its HISTORY,
     * its payments at other phones too, from its receipts (26v-card-receipts.js);
     * the log itself opens from the mark. */
    const log = fc && fc.log;
    if (on && log && log.last && log.last.length) {
      const marked = log.last.filter((x) => x.tamper);
      const tried = marked.reduce((n, x) => n + (Number(x.refused) || 0), 0);
      // a false time: the card saw it (told twice in a tap, far apart), or this phone does (the card's clock is ahead of its own)
      // (a mark made in a tap that signed for nothing is in the card's count of marked things and in no entry: new since this phone last looked)
      // A card of software 1.15 and on cannot be told a false time (its clock is block headers): the same mark, with no tap to show it, is a run of refusals.
      const blocks = !!fc.headers;
      const lost = !marked.length && !!log.since && log.since.tampers > 0;
      const falseTime = !blocks && (log.last.some((x) => x.clock) || fc.clockAhead > 0 || lost);
      if (marked.length || falseTime || (blocks && lost)) {
        notes.push({
          text: marked.length
            ? 'TAMPER: a terminal tried ' + tried + ' times to take more than this card\u2019s limit. Press here.'
            : falseTime ? 'TAMPER: this card has been told a false time. Press here.'
            : 'TAMPER: a terminal tried to take more than this card\u2019s limit, again and again. Press here.',
          tap: () => this.fcLogCard(),
        });
      }
    }

    // (software 1.16 and on can be set up without a PIN: `setUp` is a record, and before 1.16 a PIN as well)
    const fresh = !!fc && !fc.setUp && fc.pin !== 'blocked';
    const holderCut = fresh && !!fc.forHolder && !!fc.pinSet;
    const blocked = !!fc && fc.pin === 'blocked';
    // the owner's phone is offered UNBLOCK on a blocked card, which is CHANGE PIN
    const unblock = blocked && !!fc.ownedHere;
    /* software 1.22: a card with a PIN and no owner is a holder's with no phone (set up here as the first phone to send it money, or
     * anywhere else): its balance, and VIEW AS GUEST and TIE OWNERSHIP TO THIS PHONE, and nothing that moves its money from here */
    const guest = !!fc && !!fc.guests && !fc.owner && !!fc.pinSet && !!fc.setUp && fc.pin !== 'blocked';
    const usable = !!fc && !!fc.setUp && fc.pin !== 'blocked' && !guest && !handed;
    // what a card with a PIN pays without it in a day: the no PIN limit and what is left of it today
    const noPin = (fc && fc.setUp && fc.pinSet && fc.noPin && fc.noPin.known && fc.noPin.set) ? fc.noPin : null;
    const near = !!fc && fc.mine && fc.first > 0 && fc.first - now < this.fcRenewSecs();
    const past = near && fc.first <= now;

    /* One line on the card's own face, for what is true of the card itself
     * and is not the ordinary state: blocked, new or locked. How fresh the
     * mint's word is, and what it says is spent, are in the card's HISTORY
     * (`fcHistNotes`). The card is drawn dark whatever the app's theme, so its
     * inks are its own. */
    const ON_CARD = 'rgba(255,255,255,.46)';
    const check = !fc ? ['', ON_CARD]
      : blocked ? ['Blocked', RED]
      // (what the mint says is already spent is a red row at the top of the card's HISTORY, `fcHistNotes`, and the menu turns red)
      : (fc.pin === 'none' && !fc.setUp) ? ['No PIN yet', AMBER]
      : !fc.hasRecord ? ['Not finished', AMBER]
      : fc.locked ? ['Locked', AMBER]
      : ['', ON_CARD];

    /* The card's mint and what it holds are in the pill, as home's are, and
     * under what it holds how much of its limit is left. LIMITS is where
     * it is changed. */
    // a card with under FC_RENEW_DAYS left before its date: said in the warning box, and renewed from there
    if (on && fc && near && !past && this.fcAnyMoney(fc)) {
      notes.push({ text: 'This card must be renewed by ' + this.fcDay(fc.first) + '. Press here, then tap it.', tap: live(() => this.fcRenew()) });
    }
    /* A card's screen as last seen whose money is past its date: what the card can do is renewed by a tap, and what cannot be is taken
     * back from RESTORE LOST CARD. */
    if (on && asOf && !handed && past && this.fcAnyMoney(fc)) {
      notes.push({ text: 'Its date has passed. Tap it to renew it, or take its money back from RESTORE LOST CARD.', tap: live(() => this.fcRenew()) });
    }
    // pending interrupted withdrawals (e.g. after pressing LATER, or Build 34 rows): offer TAP CARD right on the card screen
    if (on && fc && fc.key) {
      this.fcAskedPending(fc).forEach((p) => {
        notes.push({
          text: this.fcSats(p.want || p.amount, p.unit) + ' withdrawal did not finish. Tap the card to finish the withdrawal.',
          tap: () => this.fcAskBackStart(fc.key, p.unit),
        });
      });
    }
    // money this phone sent the card for pickup, waiting, or come back unpicked (26v-card-delivery.js, `fcDropLine`)
    if (on && fc && fc.key && fc.ownedHere === true && this.fcDropLine) {
      const drop = this.fcDropLine(fc.key);
      if (drop.waiting) notes.push({ text: drop.waiting + '. It goes on at the card\u2019s next tap with its PIN.', tap: () => {} });
      if (drop.due) notes.push({ text: drop.due + '.', tap: drop.dueNow ? () => this.fcRestoreLost() : () => {} });
      if (drop.back) notes.push({ text: drop.back + '.', tap: () => {} });
    }
    /* Its owner's read found today's price more than 10% from the one its owner last agreed to, or a card with no price, or a price
     * the phone would not write with nobody asked (the wallet's `cardVisitLimits`): nothing was moved, and the phone's own question for
     * the card's Bitcoin price is asked from here. */
    if (on && fc && !asOf && !handed && fc.mine && fc.rateAsk > 0) {
      notes.push({ text: fc.rateAskNone ? this.FC_RATE_NONE_NOTE : this.FC_RATE_ASK_NOTE, tap: () => this.fcRateAsk() });
    }
    /* A card this phone owns whose c was not made from the seed phrase (the wallet's `cardNoWordsCMark`): a card set up before its c
     * came from the words, or one whose seal was left out at its set-up. The card cannot be given a new c in place, so the person is told
     * what that means and how it ends. Nothing to press. */
    if (on && fc && !handed && this.fcNoWordsC(fc.key)) {
      notes.push({ text: this.FC_NO_WORDS_C_NOTE, tap: () => {} });
    }
    // a TRANSFER cut short with the money in this phone (the wallet's `cardTransfers`): finished from here (`fcMoveResume`)
    const moving = (on && fc && fc.key && W && W.cardTransfers) ? W.cardTransfers()[fc.key] : null;
    if (moving) {
      notes.push({ text: 'Moving this card to ' + this.mintNameOf(moving.to) + ' is not finished. Press here, then tap it.', tap: live(() => this.fcMoveResume()) });
    }

    /* RESET, for the card's owner (software 1.17 and on): a locked card is not asked whether this phone owns it, so it is offered to
     * any phone that holds the card and the card's own word at the tap decides. */
    const resettable = !!fc && fc.owner && fc.resetKnown && (fc.ownedHere === true || fc.locked);
    // TRANSFER, for the phone that owns the card: the new mint is written into the card with this phone's proof that it owns it
    const transferable = usable && fc.ownedHere === true && !fc.locked;


    // the change this card made for itself that no till has handed back (software 1.12): in its HISTORY (`fcOwesWords`)
    const owes = (on && fc && fc.owes && fc.owes.parts) || [];

    const px = this.px ? this.px() : 0;
    // a dollar card's figures are its cents, as dollars with no price in them: its limit lines say them whether or not there is a price
    const U = (fc && fc.unit === 'usd') ? 'usd' : 'sat';
    const usdCard = U === 'usd';
    const sat1 = (this.satUsd && this.satUsd()) || 0;
    /* Software 1.23: a card that holds both currencies (or may) shows both pills, the dollar pill with its worth in sats under it and the
     * bitcoin pill with its worth in dollars, at the market price (`two`); its ceiling is cents for both together, said once, in dollars,
     * under them (`LU`). A card of one unit shows its one pill, as ever. */
    const two = !!(fc && fc.hasRecord && fc.v123 && fc.bal && this.fcTwoUnits(fc));
    const LU = (fc && fc.cents) ? 'usd' : U;
    /* The card's MENU, at the top right, home's own menu button and drawer (build/markup.html, `open0`): the card's settings, in this
     * order. HISTORY, what has been done with this card on this phone (`fcHistory`: its own log and the tampers it marked, for its
     * owner), the clock as home's HISTORY row has it; RENAME CARD; LIMITS, with what the card pays without its PIN under it; CHANGE PIN
     * (ADD PIN on a card that has none); TRANSFER, for the phone that owns it (`fcSwitchMint`); SWAP, for a card of two currencies
     * (`fcSwap`); RESET, for its owner (software 1.17 and on).
     * Restoring a lost card is home's MENU's: a card
     * being read is not lost. LIMITS and the PIN are the owner's: only the phone that holds the words the card was set up with can
     * change them. The round button at the top left is HOME (`fcGoHome`). */
    const shut = (go) => () => { this.setState({ open0: false }); go(); };
    // what waits in the card's HISTORY: the menu button turns and HISTORY glows, red for the mint's word, amber for money owed
    const alert = this.fcAlertLook(on ? this.fcAlert(fc) : '');
    // (software 1.23: for both its currencies together, in dollars, `LU`)
    const noPinSub = !(noPin && fc && fc.pin !== 'blocked') ? '' : 'No PIN up to ' + this.fcPrice(noPin.limit, LU) + (fc.noPinDay ? ' in 24 hours' : '') + ' \u00b7 '
      + (noPin.left > 0 || !px || LU === 'usd' ? this.fcPrice(noPin.left, LU) : '$0.00') + ' left' + (fc.noPinDay ? this.fcNoPinResets(noPin) : fc.pinFirst ? '' : ' today')
      + (two ? ' \u00b7 both currencies' : '');
    /* A card of two currencies swaps whenever either holds something: from the side with money into the other, which may be empty
     * (the card then holds both); where both hold, the swap screen's own from and to choose. Only a card that holds nothing at all is
     * told so when SWAP is pressed. */
    const swappable = !!(fc && this.fcTwoUnits(fc));
    const swapEarly = swappable && !!fc.bal && !(fc.bal.usd > 0) && !(fc.bal.sat > 0);
    // (a card this phone set up or claimed: the wallet's `cardKnownHere`)
    const renamable = !!(fc && fc.key && W && typeof W.cardKnownHere === 'function' && W.cardKnownHere(fc.key));
    // (SHARE DROP OFF ID and the people who have one are rows of this menu after RENAME CARD, for the card's owner: 26w-card-dropoff.js)
    const menu = !(fc && fc.hasRecord) ? [] : [
      Object.assign({ label: 'HISTORY', sub: '', tap: shut(() => this.fcHistory()),
        path: 'M12 7v5l3.5 2M12 3.5a8.5 8.5 0 1 0 8.5 8.5A8.5 8.5 0 0 0 12 3.5Z' }, alert.row),
    ].concat(!renamable ? [] : [
      // RENAME CARD: its name on this phone (26j-card-wheel.js `fcRename`), for a card this phone set up or claimed
      { label: 'RENAME CARD', sub: '', tap: shut(() => this.fcRename()),
        path: 'M4 20h4.2L19.4 8.8a2 2 0 0 0 0-2.8l-1.4-1.4a2 2 0 0 0-2.8 0L4 15.8V20ZM13.8 6l4.2 4.2' },
    ]).concat(!(this.fcDropShareCan && this.fcDropShareCan(fc)) ? [] : this.fcDropMenuRows(fc, shut)).concat(!usable ? [] : [
      { label: 'LIMITS', sub: noPinSub, tap: shut(live(() => this.fcSetLimit())),
        path: 'M4.6 16.8a8.2 8.2 0 1 1 14.8 0M12 13.6l3.7-4.4M12 14.6a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z' },
      { label: 'CHANGE PIN', sub: '', tap: shut(live(() => this.fcChangePin())),
        path: 'M6.4 10.4V7.6a5.6 5.6 0 0 1 11.2 0v2.8M5.2 10.4h13.6a1.4 1.4 0 0 1 1.4 1.4v7.4a1.4 1.4 0 0 1-1.4 1.4H5.2a1.4 1.4 0 0 1-1.4-1.4v-7.4a1.4 1.4 0 0 1 1.4-1.4Z' },
    ]).concat(!transferable ? [] : [
      // TRANSFER: the whole card to another mint, in one tap (`fcSwitchMint`), with the swap arrows SWAP has
      { label: 'TRANSFER', sub: '', tap: shut(live(() => this.fcSwitchMint())),
        path: 'M4 8h13m0 0-3.5-3.5M17 8l-3.5 3.5M20 16H7m0 0 3.5-3.5M7 16l3.5 3.5' },
    ]).concat(!(usable && swappable) ? [] : [
      /* SWAP, which moves money between a card's two balances (software 1.23, `fcSwap`), for a card of two currencies only. A card
       * that holds nothing at all says why when it is pressed; offline the swap says why itself. It was a button under DEPOSIT and
       * WITHDRAW. */
      { label: 'SWAP', sub: '', tap: shut(live(() => (swapEarly ? this.toast('Put money on the card to swap.', true) : this.fcSwap()))),
        path: 'M4 8h13m0 0-3.5-3.5M17 8l-3.5 3.5M20 16H7m0 0 3.5-3.5M7 16l3.5 3.5' },
    ]).concat(!resettable ? [] : [
      { label: 'RESET', sub: '', tap: shut(live(() => this.fcReset())),
        path: 'M3.8 12a8.2 8.2 0 1 0 2.5-5.9M3.8 4.2v4.4h4.4' },
    ]).map((m) => Object.assign({ indent: '0', glow: 'none', ringInk: 'transparent', ringInk2: 'transparent', ring: 'none', labelInk: 'var(--ink)' }, m));
    // what the balance says now: what the card holds, or, while it counts after money went on or off, where it has got to
    const shown = this.fcBalanceShown(fc, s);
    return {
      isFlashcard: on,
      /* the screen's title: the card's name on this phone (NAME CARD), FOXY CARD for a card with none, and with no card; alone
       * (how fresh the mint's word is, is in the card's HISTORY, `fcHistNotes`) */
      fcTitle: (fc && fc.key && this.fcNameKept(fc.key)) || 'FOXY CARD',
      /* The room the card's picture leaves under itself for the lines that are under it (build/markup.html, `data-card-room`): the
       * card stands upright and is as tall as the screen leaves room for, 160px at the least, and 26px less for each line under it
       * (its 14px, and the 12px between). */
      fcCardCap: check[0] ? '26px' : '0px',
      // which design the card on screen is drawn in (FC_DESIGNS)
      fcDesign: this.fcDesignOf(fc),
      /* The picture stands on the welcome's turntable (26j-card-wheel.js, `fcSpinOn`, started by `renderCardScreens`): it turns by itself,
       * a finger turns it, and its back shows when it faces away. Not while the welcome is drawn over it, which has its own. */
      fcSpin: on && !(this.fcWelcomeCard && this.fcWelcomeCard(s)) ? '1' : '',
      fcPersp: on ? '1100px' : 'none',
      // a card that has been read says what it is on its own face
      fcSub: fc ? '' : 'Ecash on a card, spent with a tap and a PIN.',
      fcNone: on && !fc,
      fcHas: !!fc,
      fcNotes: notes,
      /* Home's own money card, for a card that has a mint: headed by the card's mint alone, by the name this
       * phone knows it by (the card's own, from its record, which need not be this phone's), and home's bitcoin
       * pill with the card's sats big and their worth in dollars under them. A card with no mint yet keeps
       * CARD BALANCE. */
      fcPill: !!fc && !!fc.hasRecord,
      fcPillMint: (fc && fc.hasRecord) ? String(this.mintNameOf(fc.mint) || '') : '',
      fcMintShown: !!fc && !!fc.hasRecord && !!fc.mint,
      fcMintNone: !(fc && fc.hasRecord && fc.mint),
      fcMintName: (fc && fc.hasRecord) ? String(this.mintNameOf(fc.mint) || '').toUpperCase() : '',
      /* A dollar card has home's dollar pill instead: frost and dark ink, its cents big, and their worth in sats under them at the
       * market price where there is one, as home has it (display only: the card holds dollars). */
      // (a card set up for both shows both from the start, each at nothing where it holds none: "$0.00" with "₿ 0" under, and the other way)
      // (under HIDE BALANCE the card's figures are dots, as home's and MY CARDS' are: outside review of Build 32, L11)
      fcPillRows: this.fcPillsHidden(s, two ? [{
        ...this.USD_PILL,
        label: 'This card\u2019s history',
        big: this.usd(fc.bal.usd / 100),
        small: (sat1 || !(fc.bal.usd > 0)) ? '\u20bf ' + this.group(sat1 ? Math.round(fc.bal.usd / 100 / sat1) : 0) : '',
        glow: '0 10px 24px rgba(0,0,0,.3)',
        tap: () => this.fcHistory('usd'),
        badge: false,
      }, {
        ...this.BTC_PILL,
        label: 'This card\u2019s history',
        big: this.group(fc.bal.sat),
        small: (px > 0 || !(fc.bal.sat > 0)) ? '$' + this.usd(px > 0 ? (fc.bal.sat / 1e8) * px : 0) + ' USD' : '',
        glow: '0 10px 24px rgba(0,0,0,.3)',
        tap: () => this.fcHistory('sat'),
        badge: false,
      }] : (fc && fc.hasRecord && usdCard) ? [{
        ...this.USD_PILL,
        label: 'This card\u2019s history',
        big: this.usd(shown / 100),
        small: sat1 ? '\u20bf ' + this.group(Math.round(shown / 100 / sat1)) : '',
        glow: '0 10px 24px rgba(0,0,0,.3)',
        tap: () => this.fcHistory(),
        badge: false,
      }] : (fc && fc.hasRecord) ? [{
        ...this.BTC_PILL,
        label: 'This card\u2019s history',
        big: this.group(shown),
        // their worth in dollars, only where there is a price to say it at
        small: px > 0 ? '$' + this.usd((shown / 1e8) * px) + ' USD' : '',
        glow: '0 10px 24px rgba(0,0,0,.3)',
        tap: () => this.fcHistory(),
        badge: false,
      }] : []),
      // what the card holds, in words: the pill's figure with its sign
      fcBalance: !fc ? '' : s.hidden ? '\u2022\u2022\u2022\u2022\u2022\u2022' : two ? '$ ' + this.usd(fc.bal.usd / 100) + ' \u00b7 \u20bf ' + this.group(fc.bal.sat)
        : usdCard ? '$ ' + this.usd(shown / 100) : '\u20bf ' + this.group(shown),
      /* The card's badge, under the card in the spaced capitals the card's face had it in (build/markup.html, `data-card-lines`):
       * Blocked, Locked. Its limits are a row in its HISTORY (`fcHistNotes`), and in LIMITS in its menu. */
      fcFaceLines: !!check[0],
      /* What the card holds above its limit, and the change it is owed and where that stands, are grey rows in its HISTORY
       * (`fcAboveWords`, `fcOwesWords`, `fcHistNotes`). What can be done about the change stays here (software 1.22): FINISH THIS CHANGE where a till's key kept it off the card and the
       * mint's answer is here, and GIVE UP THIS CHANGE for each opening that cannot be finished, and only for those. */
      fcChangeRows: (!!fc && !!fc.hasRecord && fc.pin !== 'blocked' && (owes.length > 0 || (fc.unlisted || []).length > 0)) ? [].concat(
        this.fcMendAmount(fc) > 0 ? [{ name: 'FINISH THIS CHANGE (' + this.fcPrice(this.fcMendAmount(fc), U) + ')', sub: 'With the card\u2019s PIN', text: '', ink: 'var(--ink)', tap: () => this.fcMend() }] : [],
        ((fc.owes && fc.owes.openings) || []).filter((x) => x && x.giveUp).map((x) => ({
          name: 'GIVE UP THIS CHANGE (' + this.fcPrice(x.amount, U) + ')', sub: '', text: '', ink: 'var(--ink)', tap: () => this.fcGiveUp(x) })),
        // and change this phone owes that the card no longer lists: given up the same way, with the PIN (decision 12 = A)
        (fc.unlisted || []).map((x) => ({
          name: 'GIVE UP THIS CHANGE (' + this.fcPrice(x.amount, U) + ')', sub: '', text: '', ink: 'var(--ink)', tap: () => this.fcGiveUp(x) }))) : [],
      fcCheck: check[0], fcCheckInk: check[1],
      fcHasCheck: !!check[0],
      // (what has been done with this card, on this phone, is HISTORY at the top of its menu, and its pill)
      // the MENU at the top right, which is the close button where it has no rows (SWAP is a row in it, `menu`)
      fcMenuShown: menu.length > 0,
      fcMenuRingInk: alert.ringInk, fcMenuRingInk2: alert.ringInk2, fcMenuRing: alert.ring,
      fcCloseShown: !menu.length,
      fcMenuItems: menu,
      fcMenuOpen: on && !!s.open0 && menu.length > 0,
      fcNew: fresh,
      /* SET UP CARD, but not on a card whose set-up this phone began for its holder: sending it money finishes
       * that set-up (`fcSendRun`), and this phone does not become its owner */
      fcNewSetUp: fresh && !holderCut,
      fcNewLine: holderCut
        ? 'Its set-up for the person who holds it was cut short. Send it money to finish it.'
        : (fc && fc.pin === 'set' && !fc.hasRecord)
        ? 'Its set-up was cut short. Finish it to put money on it.'
        : 'Welcome to Foxy Card. Set it up to put money on it.',
      // a holder's card with no owner (software 1.22): what it is, and its two buttons
      fcGuest: guest,
      fcGuestLine: 'This card belongs to whoever holds it. It is not tied to any phone.',
      fcGuestView: () => this.fcGuestView(),
      fcGuestTie: () => this.fcGuestTie(),
      fcBlocked: blocked,
      fcUnblock: unblock,
      fcUnblockTap: live(() => this.fcChangePin()),
      /* A blocked card's money: gone, where the card is cash; the loader's to
       * take back, where it is not (and here, where this phone can). */
      fcBlockedLine: (fc && fc.ownedHere)
        ? 'Too many wrong PINs. This phone can unblock the card by giving it a new PIN.'
        : (fc && fc.owner)
        ? 'Too many wrong PINs. Only the phone that owns this card can unblock it, with a new PIN.'
        : (fc && !fc.recoverable)
        ? 'Too many wrong PINs. This card is cash, so what is on it cannot be got back.'
        : (fc && fc.mine && this.FC_RECOVERABLE)
        ? 'Too many wrong PINs. This phone can take its money back after its date, from RESTORE LOST CARD in the menu.'
        : 'Too many wrong PINs. Only the phone that loaded it can take its money back, after its date.',
      fcUsable: usable,
      fcTap: () => this.fcRead(),
      // DEPOSIT: money onto the card, on SET AMOUNT ("How much to deposit?")
      // (on a card's screen as last seen at the phone that owns it, DEPOSIT goes to the amount with no tap: 26v-card-delivery.js)
      fcAdd: (asOf && this.fcDropCan && this.fcDropCan(fc)) ? () => this.fcDropDeposit() : live(() => this.fcAdd()),
      // WITHDRAW: money off the card into this phone, straight to SET AMOUNT ("How much to withdraw?", with ALL OF IT under NEXT)
      fcSend: live(() => this.fcWithdraw()),
      fcWithdraw: live(() => this.fcWithdraw()),
      fcSetUp: () => this.fcSetUp(),
      // HOME, the round button at the top left
      fcHome: () => { if ((this.fcFromList() ? this.fcBackToList() : this.fcGoHome()) && this.haptic) this.haptic('light'); },
      // the round button at the top left: the back arrow where the card was opened from MY CARDS, HOME otherwise
      fcBackGlyph: !!on && this.fcFromList(),
      fcHomeGlyph: !(on && this.fcFromList()),
      /* A card's screen as last seen says so, under its balance, in the grey line a card's other states have; pressing it reads the card
       * ("As of 5 hours ago, from a pickup." for a record a pickup proof moved on: `myCardWhen`) */
      fcAsOfShown: asOf,
      fcAsOfLine: asOf ? this.myCardWhen({ at: fc.asOf.at, src: fc.asOf.src }) + '. Press here, then tap it.' : '',
      fcAsOfTap: () => this.fcRead(false),
      // a card another phone owns now: said in the same grey, with REMOVE FROM MY CARDS once nothing of this phone's is tied to it
      fcHanded: handed,
      fcHandedLine: handed ? 'You handed this card over on ' + this.fcDayShort(Math.round(fc.handed / 1000)) + '. It belongs to another phone now.' : '',
      fcRemoveShown: handed && this.myCardsRemovable(fc.key),
      fcRemove: () => this.myCardsRemove(fc && fc.key),
    };
  }

