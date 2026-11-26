  /* ---- on chain (NUT-30) ---------------------------------------------------
   *
   * Receiving: ON-CHAIN is one of the receive screen's networks. The mint gives
   * an address, the QR carries it with the amount as a BIP-21 hint, and the
   * ecash is issued once the payment has the mint's confirmations. The floor
   * matters: under it a payment is lost rather than refused (16a-onchain.js).
   *
   * Sending: a scanned or pasted address (with its amount, when it carries one)
   * goes to the same confirmation a Lightning send uses, with the mint's fee
   * options — each a fee and a rough wait — to choose from. A payout is not
   * done when it leaves: the mint broadcasts and it is followed until the mint
   * says it confirmed.
   *
   * From a card (SEND on the card's screen, 26f-flashcard.js `fcOutMode`):
   * the same screens, held to what the card holds, with FROM FOXY CARD and
   * NEXT, which reads the card (`fcOcNext`); the payout is this phone's own,
   * made with the card's pieces, and followed the same way.
   */

  /* What this mint does on chain, kept in state so the screens can ask. */
  /* Kept with the mint it came from (`ocLimitsMint`), and asked again whenever the phone is on another. It was asked
   * at launch, on resume and for a payout, and nothing asked after a trip home: back from a PAY FROM visit, home's
   * address was shown under the visited mint's floor ("Send at least 10,000 sats" where home swallows anything under
   * 25,000). Returns the connected mint's limits once they are in, and null until then (and for a mint that does
   * nothing on chain), so a screen that reads them through here never reads another mint's. */
  onchainAsk() {
    const W = window.FoxyWallet;
    const s = this.state || {};
    const canon = (u) => (W && W.canonicalMint ? W.canonicalMint(u) : String(u || '').replace(/\/+$/, ''));
    const at = W && W.mintUrl ? canon(W.mintUrl) : '';
    // (limits written with no mint are from before this, and are the connected mint's)
    const mine = !s.ocLimitsMint || (!!at && canon(s.ocLimitsMint) === at);
    const resting = !!this._ocAgain && this._ocAgain.at === at && Date.now() < this._ocAgain.after;
    if (W && W.onchainLimits && at && this._ocAsked !== at && !resting) {
      this._ocAsked = at;
      W.onchainLimits().then(limits => {
        // an answer for a mint asked before the one asked last is not this screen's
        if (this._ocAsked !== at) return;
        this.setState({ ocLimits: limits || null, ocLimitsMint: at });
        /* A question that got no answer (the wallet keeps nothing for it, and says null) is not "this mint does
         * nothing on chain": let go after a rest of thirty seconds, so the next render asks again, and a redraw
         * then, so a screen waiting on it (ON-CHAIN receive, blank until the limits are in) is not left with no
         * clock. One lost request over Tor left on chain off until a mint switch or a relaunch. */
        if (W.onchainKnown && !W.onchainKnown()) {
          const rest = 30000;
          this._ocAsked = null;
          this._ocAgain = { at, after: Date.now() + rest };
          setTimeout(() => {
            if (this._ocAsked || !W.mintUrl || canon(W.mintUrl) !== at) return;
            this.setState({ ocMade: Date.now() });
          }, rest + 50);
        }
      }, () => {});
    }
    return mine ? (s.ocLimits || null) : null;
  }

  ocCan(which) {
    const limits = this.onchainAsk ? this.onchainAsk() : this.state.ocLimits;
    return !!(limits && limits[which]);
  }

  // MARK: receiving

  /* The receive screen's ON-CHAIN network: an address for this wallet, made
   * once per visit and kept while the screen is up. Left, it is let go
   * (`syncOcAddr`), so it is never shown again. */
  /* Not while the phone is on its way home (`_homeGoing`): an address made at the mint being visited names a mint the
   * phone is no longer on a moment later. Made once the trip has landed or failed (the QR waits as it does for any
   * address being made). */
  ocReceiveAddress() {
    const W = window.FoxyWallet;
    if (!W || !W.onchainAddress) return '';
    /* Shown only once this mint's own limits are in (`onchainAsk`, asked here when they are not): the floor under the
     * QR is the floor of the mint that makes the address, and the limits come with a redraw. The address is made
     * meanwhile. */
    const limitsIn = this.onchainAsk ? !!this.onchainAsk() : true;
    if (this._ocAddr && this._ocAddr.mint === W.mintUrl) return limitsIn ? this._ocAddr.address : '';
    if (this._ocMaking) return '';
    /* A store without room is told once a visit: asking again at every redraw would only be refused again. So is any other
     * failure: each redraw asked the mint for a new address, with a toast, for as long as the screen was open (red team
     * 2026-11-22 ONC-L1). The next visit asks again. */
    if (this._ocFull || this._ocFailed) return '';
    if (this._homeGoing) {
      if (this._ocAddrWait !== this._homeGoing) {
        const trip = this._homeGoing;
        this._ocAddrWait = trip;
        const after = () => { if (this._ocAddrWait === trip) this._ocAddrWait = null; this.setState({ ocMade: Date.now() }); };
        trip.then(after, after);
      }
      return '';
    }
    this._ocMaking = true;
    W.onchainAddress().then(made => {
      this._ocMaking = false;
      this._ocAddr = made;
      this.setState({ ocMade: Date.now() });
      this.onchainWatchLater();
    }, e => {
      this._ocMaking = false;
      if (e && e.storageFull) this._ocFull = true;
      else this._ocFailed = true;
      this.setState({ ocErr: W.reason(e) });
      this.toast(W.reason(e), true);
    });
    return '';
  }

  /* An address is shown once: for one visit to RECEIVE > ON-CHAIN (the screen `ocReceiveAddress` keeps it for). Off it (another network, back to the amount, anywhere
   * else) it is let go, so the next visit makes a new one (16a-onchain.js `onchainAddress`). Its key stays on file and
   * the watcher goes on asking about it. After every update (19-update-keypad-balance.js). */
  syncOcAddr() {
    const s = this.state || {};
    if (!(s.screen === 'confirm' && s.recvRail === 'ON-CHAIN')) { this._ocAddr = null; this._ocFull = false; this._ocFailed = false; }
  }

  /* What the receive screen shows under the QR on this network. */
  /* Nothing until the connected mint's limits are in: another mint's floor here is a promise this one does not keep. */
  ocReceiveNote() {
    const limits = this.onchainAsk ? this.onchainAsk() : this.state.ocLimits;
    if (!limits || !limits.receive) return '';
    const floor = limits.receive.min || 0;
    const blocks = limits.receive.confirmations || 0;
    /* An address has no end date at the mint, and the watcher asks about it less often as it ages
     * (16a-onchain.js `onchainDue`): said here, where the address is given out. */
    const lasts = 'This address keeps working on this phone. Foxy checks it less often as it gets older, about once a week after a month.';
    if (!floor) return 'This mint takes ordinary Bitcoin payments. ' + lasts;
    return 'Send at least ' + this.group(floor) + ' sats. Less than that is lost, not returned. '
      + (blocks ? 'Your ecash arrives after ' + blocks + ' confirmations. ' : '') + lasts;
  }

  /* Why a small amount cannot be asked for on chain. */
  /* The same fact in the space a greyed row has for it. The long form explains
   * why and belongs where there is room; a row under a network's name has one
   * line, and what a person needs there is the number. */
  ocFloorShort() {
    const limits = this.onchainAsk ? this.onchainAsk() : this.state.ocLimits;
    const floor = limits && limits.receive ? limits.receive.min : 0;
    return 'Minimum \u20bf ' + this.group(floor);
  }

  ocFloorSays() {
    const limits = this.onchainAsk ? this.onchainAsk() : this.state.ocLimits;
    const floor = limits && limits.receive ? limits.receive.min : 0;
    return 'On chain this mint takes ' + this.group(floor) + ' sats or more. '
      + 'Anything less is swallowed, not returned.';
  }

  /* Below the floor the address is worth nothing, so the screen says so rather
   * than showing a QR that eats the money. */
  /* The connected mint's floor (`onchainAsk`), never the last mint asked's. */
  ocReceiveBlocked(sats) {
    const limits = this.onchainAsk ? this.onchainAsk() : this.state.ocLimits;
    const floor = limits && limits.receive ? limits.receive.min : 0;
    return !!(floor && sats && sats < floor);
  }

  // MARK: sending

  /* A scanned or pasted address. With an amount it goes straight to the
   * confirmation; without one, to the keypad. */
  payOnchain(text) {
    const W = window.FoxyWallet;
    /* Not while a request payment is still out (STOP WAITING): it may be on a
     * visit, and its ending takes the phone home from under a payout quoted
     * at the mint it is on. A payout from another mint wrote the mint being
     * visited as home, too. */
    if (this.reqRunLive && this.reqRunLive()) { this.refuseForRun(false); return; }
    /* Nor while the phone is on its way home (`_homeGoing`): PAY FROM's mints and the quote would be read at the mint
     * being visited. Taken up once the trip has landed or failed, if the screen is still the one it was scanned on. */
    if (this._homeGoing) {
      const screen = this.state.screen;
      const after = () => { if (this.state.screen === screen && !this._homeGoing) this.payOnchain(text); };
      this.toast('Foxy is getting back to your mint. The payout follows.');
      this._homeGoing.then(after, after);
      return;
    }
    const read = W.readAddress ? W.readAddress(text) : null;
    if (!read) { this.toast('That is not a Bitcoin address Foxy can read.', true); return; }
    // the connected mint's, never the last mint asked's (`onchainAsk`)
    const asked = this.onchainAsk();
    const limits = asked !== undefined ? asked : this.state.ocLimits;
    if (limits && !limits.send) {
      this.toast(this.mintName() + ' does not send on chain. Move your sats to a mint that does.', true);
      return;
    }
    /* From a card, an address that carries its amount is held to the mint's
     * limits here, in the words the keypad uses for them (`ocNext`), before
     * the mint is asked for a fee: the card is read for nothing it cannot pay. */
    if (read.sats && this.fcOutMode && this.fcOutMode()) {
      const floor = limits && limits.send ? limits.send.min : 0;
      const ceiling = limits && limits.send ? limits.send.max : 0;
      if (floor && read.sats < floor) { this.toast('This mint sends at least ' + this.group(floor) + ' sats on chain.', true); return; }
      if (ceiling && read.sats > ceiling) { this.toast('This mint sends at most ' + this.group(ceiling) + ' sats on chain.', true); return; }
    }
    this.setState(p => ({
      ocTo: read.address, ocSats: read.sats || 0, ocPlan: null, ocErr: '', ocFee: null,
      screen: read.sats ? 'ocConfirm' : 'amount',
      stack: p.stack.concat([p.screen]),
      flow: read.sats ? p.flow : 'onchain',
      /* Dollars on the keypad, as every other amount screen opens — while
       * there is a price to turn them into sats with. */
      asset: 'BITCOIN', unit: (!read.sats && this.satUsd() > 0) ? 'USD' : 'SATS', amount: '',
      recipient: read.address, recipientKind: 'address',
    }));
    // with enough at more than one mint, which pays first (PAY FROM, 26l-pay-from.js), and its fee once chosen
    if (read.sats && !(this.pfOnchain && this.pfOnchain())) this.ocQuote();
  }

  /* The keypad's NEXT during an on-chain send. */
  ocNext() {
    const sats = this.amountInSats();
    if (!(sats > 0)) { this.toast('Enter an amount first', true); return; }
    // not while a request payment is still out (`payOnchain`)
    if (this.reqRunLive && this.reqRunLive()) { this.refuseForRun(false); return; }
    // nor while the phone is on its way home (`payOnchain`): NEXT again once it is there, if the keypad is still up
    if (this._homeGoing) {
      const screen = this.state.screen;
      const after = () => { if (this.state.screen === screen && !this._homeGoing) this.ocNext(); };
      this.toast('Foxy is getting back to your mint. The payout follows.');
      this._homeGoing.then(after, after);
      return;
    }
    /* More than is here is refused at the keypad, before the mint is asked
     * for a fee: the confirmation said so only after its quote, a screen
     * later. The fee comes on top and is still
     * checked there. */
    // from a card, what the card holds (26f-flashcard.js, `fcOutMode`), and not this phone's balance
    const fromCard = !!(this.fcOutMode && this.fcOutMode()) && !!this.state.fc;
    // (in sats, the card's bitcoin: never a dollar card's cents, `fcSatsHeld`, CRD-M8)
    if (fromCard && sats > this.fcSatsHeld(this.state.fc)) { this.toast('That is more than the card holds.', true); return; }
    /* (unless another of this phone's mints holds enough, which PAY FROM offers next: 26l-pay-from.js) */
    const elsewhere = !fromCard && this.pfPiles && this.pfPiles().some((p) => p.unit === 'sat' && p.have >= sats);
    if (!fromCard && sats > (this.state.balSats || 0) && !elsewhere) { this.toast('That is more than your balance.', true); return; }
    const asked = this.onchainAsk ? this.onchainAsk() : undefined;
    const limits = asked !== undefined ? asked : this.state.ocLimits;
    const floor = limits && limits.send ? limits.send.min : 0;
    const ceiling = limits && limits.send ? limits.send.max : 0;
    if (floor && sats < floor) {
      this.toast('This mint sends at least ' + this.group(floor) + ' sats on chain.', true);
      return;
    }
    if (ceiling && sats > ceiling) {
      this.toast('This mint sends at most ' + this.group(ceiling) + ' sats on chain.', true);
      return;
    }
    this.setState(p => ({ screen: 'ocConfirm', stack: p.stack.concat([p.screen]), ocSats: sats,
      ocPlan: null, ocFee: null, ocErr: '' }));
    if (!(this.pfOnchain && this.pfOnchain())) this.ocQuote();
  }

  /* The mint's fees for this payment. Nothing is spent by asking, and a
   * mistyped address is refused here, before any ecash moves. */
  /* Not while the phone is on its way home (`_homeGoing`): a quote asked at the mint being visited was paid from home's
   * pile once the trip landed. Asked once it is there. */
  ocQuote() {
    const W = window.FoxyWallet;
    const { ocTo, ocSats } = this.state;
    if (!ocTo || !(ocSats > 0)) return;
    /* The plan on screen goes as the new ask goes out: it stayed payable under SEND until the new one landed (ONC-C1). */
    if (this._homeGoing) {
      this.setState({ ocQuoting: true, ocErr: '', ocPlan: null, ocFee: null });
      const after = () => {
        if (this.state.ocTo === ocTo && this.state.ocSats === ocSats) this.ocQuote();
        else if (this.state.ocQuoting) this.setState({ ocQuoting: false });
      };
      this._homeGoing.then(after, after);
      return;
    }
    this.setState({ ocQuoting: true, ocErr: '', ocPlan: null, ocFee: null });
    /* Only the latest ask lands, and only while the screen still shows what it asked for: an earlier ask answering late
     * (an amount or an address changed meanwhile) would put its own address and amount under SEND. */
    const run = this._ocQuoteRun = (this._ocQuoteRun || 0) + 1;
    const still = () => run === this._ocQuoteRun && this.state.ocTo === ocTo && this.state.ocSats === ocSats
      && this.state.screen === 'ocConfirm';
    W.onchainQuote(ocTo, ocSats).then(plan => {
      if (!still()) { if (run === this._ocQuoteRun && this.state.ocQuoting) this.setState({ ocQuoting: false }); return; }
      if (!this.ocPlanFits(plan)) { this.setState({ ocQuoting: false, ocPlan: null, ocErr: 'The mint quoted another address or amount. Nothing was paid.' }); return; }
      this.setState({
        ocQuoting: false, ocPlan: plan, ocErr: '',
        // the quickest by default; the person can pick another
        ocFee: plan.options.length ? plan.options[0].index : null,
      });
    }, e => {
      if (!still()) { if (run === this._ocQuoteRun && this.state.ocQuoting) this.setState({ ocQuoting: false }); return; }
      this.setState({ ocQuoting: false, ocErr: W.reason(e) });
    });
  }

  /* Whether a quote is for the address and the amount on screen: the same sats, and the same address (a bech32 one in
   * either case, as it is read). Asked again before anything is paid (`ocPay`, `fcOcNext`). */
  ocPlanFits(plan, state) {
    const s = state || this.state;
    if (!plan || plan.sats !== s.ocSats) return false;
    const a = String(plan.address || '').trim(), b = String(s.ocTo || '').trim();
    if (!a || !b) return false;
    return a === b || (/^bc1/i.test(a) && a.toLowerCase() === b.toLowerCase());
  }

  /* The fee sheet, when the mint offers more than one. */
  ocPickFee() {
    const plan = this.state.ocPlan;
    if (!plan || plan.options.length < 2) return;
    this.chooseFrom('SPEED', plan.options.map(o => ({
      label: this.ocFeeLabel(o),
      on: o.index === this.state.ocFee,
      tap: () => this.setState({ ocFee: o.index }),
    })));
  }

  ocFeeLabel(option) {
    const blocks = option.blocks;
    const when = !blocks ? 'NEXT BLOCK'
      : blocks === 1 ? 'ABOUT 10 MINUTES'
      : blocks <= 6 ? 'ABOUT ' + blocks + ' BLOCKS'
      : 'ABOUT ' + Math.round(blocks / 6) + ' HOURS';
    return when + ' · ' + this.money(option.fee).main;
  }

  /* Hand it over. The mint takes the ecash and broadcasts; the confirmation
   * screen says it is on its way, and the watcher marks it done. */
  /* The transaction id out of a NUT-30 outpoint, or ''.
   *
   * The mint answers `txid:vout` once it has broadcast, and `null` before that.
   * This is the only explorer-searchable thing in an on-chain payout: PAYMENT ID
   * is the mint's own melt quote id with `onchain-` in front of it, which no
   * explorer has ever heard of. The wallet has
   * been resolving the outpoint all along (16a-onchain.js) and the app threw it
   * away every time.
   *
   * Checked rather than trusted: 64 hex characters, or nothing. It remains the
   * mint's claim — Foxy does not verify that this transaction pays the address
   * that was asked for, and a receipt is not a proof. */
  ocTxidOf(outpoint) {
    const txid = String(outpoint || '').split(':')[0].trim().toLowerCase();
    return /^[0-9a-f]{64}$/.test(txid) ? txid : '';
  }

  /* Another payout to the same address that has not confirmed (`onchainSending`, here and away), other than this quote's. */
  ocSameAddressOut(plan) {
    const W = window.FoxyWallet;
    let list = [];
    try { list = (W.onchainSending ? W.onchainSending() : []).concat(W.onchainSendingAway ? W.onchainSendingAway() : []); } catch (e) { list = []; }
    const to = String((plan && plan.address) || '').trim();
    const same = (a) => { const x = String(a || '').trim(); return !!x && (x === to || (/^bc1/i.test(x) && x.toLowerCase() === to.toLowerCase())); };
    return list.filter((r) => r && r.quote !== (plan && plan.id) && same(r.address));
  }

  ocPay() {
    const W = window.FoxyWallet;
    const { ocPlan, ocFee } = this.state;
    // GO AHEAD on the card that asks first when a payout to this address is still going through (ONC-X1), for this quote
    const again = !!ocPlan && this._ocPayAgain === ocPlan;
    this._ocPayAgain = null;
    // (nor while a new quote is being asked for: SEND pays the one that lands)
    if (!ocPlan || ocFee == null || this.state.ocBusy || this.state.ocQuoting) return;
    if (!this.ocPlanFits(ocPlan)) { this.setState({ ocPlan: null, ocFee: null }); this.toast('The amount or the address changed. Nothing was paid.', true); this.ocQuote(); return; }
    /* A payout to this address still going through: a second one pays it twice, on chain, for good, if the first went. Asked
     * first, on the two-button card (ONC-X1). */
    if (!again && this.ocSameAddressOut(ocPlan).length) {
      const plan = ocPlan;
      this.blockedCard('ocTwice', {
        tone: 'warn', title: 'PAYMENT PENDING',
        reason: 'A payment to this address is still going through. Pay it again?',
        retry: 'GO AHEAD', go: () => { if (this.state.ocPlan === plan) { this._ocPayAgain = plan; this.ocPay(); } },
        shut: { label: 'CANCEL', pill: true, tap: () => {} },
      });
      return;
    }
    this.setState({ ocBusy: true });
    this.showMelt('Handing it to the mint…');
    W.onchainPay(ocPlan, ocFee, stage => {
      if (stage === 'paying') this.meltSays('Sending it on chain…');
    }).then(done => {
      this.hideMelt();
      this.setState({ ocBusy: false, ocPlan: null, ocTo: '', ocSats: 0 });
      // home from a mint visited to pay from (PAY FROM): the payout is followed from home (`onchainSendingAway`)
      if (this.pfOcHome) this.pfOcHome();
      // and a come-home that waited for this payout (`crossComeHome`)
      if (this.syncHome) this.syncHome();
      this.refreshBalance();
      this.loadHistory();
      this.onchainWatchLater();
      /* PENDING is what an on-chain payout looks like when it has gone: the
       * mint holds the transaction and the confirmation screen says so. An
       * answer with no state at all is different — the ecash has left and
       * nobody knows whether the mint took it — and saying SENT for that is
       * the mistake finding 9 is about, so it gets the same pending screen a
       * Lightning payment in flight gets. */
      const txid = this.ocTxidOf(done.outpoint);
      if (txid) W.tag('onchain-' + done.quote, { txid: txid });
      if (done.state === 'UNKNOWN') { this.showPayPending(); return; }
      this.announcePayment({ dir: 'out', sats: done.sats, hash: 'onchain-' + done.quote,
        to: 'a bitcoin address', force: true });
    }, e => {
      this.hideMelt();
      /* The answer was lost, or the mint holds this quote already: the payout is on file and the mint may have it. Never
       * TRY AGAIN, which kept this quote and paid it again, and then quoted and paid the address a second time (ONC-X1):
       * the pending screen an UNKNOWN answer gets, with the plan cleared. The follow settles it. */
      let open = false;
      try { open = !!(W.onchainOpen && W.onchainOpen(ocPlan.id)); } catch (eO) { open = false; }
      if (open) {
        this.setState({ ocBusy: false, ocErr: '', ocPlan: null, ocFee: null, ocTo: '', ocSats: 0, screen: 'home', stack: [] });
        if (this._ocVisit) this.pfOcHome();
        this.refreshBalance();
        this.loadHistory();
        this.onchainWatchLater();
        this.showPayPending();
        return;
      }
      /* From a mint visited to pay from: home, and off the confirmation, whose figures were that mint's and whose TRY AGAIN
       * would ask this one. A payout whose answer was lost is followed from home. */
      if (this._ocVisit) {
        // off the payout first: the come-home waits while a payout is being handed over (`homeWaitsFor`)
        this.setState({ ocBusy: false, ocErr: '', screen: 'home', stack: [], ocPlan: null, ocTo: '', ocSats: 0 });
        this.pfOcHome();
        this.toast(W.reason(e), true);
        return;
      }
      this.setState({ ocBusy: false, ocErr: W.reason(e) });
      this.toast(W.reason(e), true);
    });
  }

  /* The confirmation screen (confirmSpec), the same shell a Lightning send
   * uses, with the fee and the wait it buys. */
  onchainSpec() {
    const s = this.state;
    const W = window.FoxyWallet;
    const plan = s.ocPlan;
    const pick = plan ? plan.options.filter(o => o.index === s.ocFee)[0] : null;
    // from the quote once it is in: what SEND pays is the quote's address and amount
    const short = String((plan && plan.address) || s.ocTo || '');
    const shown = (plan && plan.sats > 0) ? plan.sats : s.ocSats;
    /* Paying from a card (SEND on the card's screen, 26f-flashcard.js): the
     * card it is paid from in a row of its own after NETWORK, where PAYING
     * FROM would name this phone's mint, the fee's sats under its dollars, and
     * NEXT, which reads the card (`fcOcNext`). */
    const out = !!(this.fcOutMode && this.fcOutMode()) && !!s.fc;
    const cardHas = out ? this.fcSatsHeld(s.fc) : 0;
    const _tx = (v) => (typeof v === 'string' && typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(v) : v);
    const rows = [
      this.cfRow('DELIVERED TO', short.slice(0, 12) + '…' + short.slice(-8)),
      // (with a choice on PAY FROM, the mint and the balance: 26l-pay-from.js)
      out ? null : this.cfRow('PAYING FROM', (this.pfMany && this.pfMany('oc') && this.pfLabel)
        ? this.pfLabel(s.payMint || this.pfHere(), 'sat') : (this.mintName() || _tx('THIS MINT')).toUpperCase(), { half: true }),
      this.cfRow('NETWORK', _tx('ON-CHAIN'), { half: true }),
      this.cfRow('ARRIVES', pick ? _tx(this.ocFeeLabel(pick).split(' · ')[0]) : _tx('CHECKING…'),
        { ink: 'var(--btc-ink)', half: true }),
      this.cfRow('FEE', s.ocErr ? _tx('UNKNOWN') : pick ? _tx('UP TO ' + this.money(pick.fee).main) : _tx('CHECKING…'),
        out && pick && !s.ocErr ? { half: true, sub: this.money(pick.fee).sub, sub2: 'You pay the mint\u2019s fees' } : { half: true, sub2: 'You pay the mint\u2019s fees' }),
    ].filter(Boolean);
    if (out) rows.splice(2, 0, this.cfRow('FROM', _tx('FOXY CARD'), { half: true, sub: String(this.mintNameOf(s.fc.mint) || '') }));
    const many = !!(plan && plan.options.length > 1);
    /* Once the quote is in: can the balance cover the payout and its fees?
     *
     * The wallet answers with the very sum `onchainPay` refuses on (the
     * amount, the fee option's reserve, this mint's own fee for the split and
     * its fee again on the pieces the melt spends) against what is held at
     * the mint it pays from, in the words it refuses in (`onchainNeed`). The
     * balance alone fitting the amount and the reserve is not the payout
     * fitting. So the button is held here and says why, and the way out is
     * back, to the amount; a slower speed, where the mint offers one, costs
     * less, and stays there to be chosen. A render must not fail on the wallet
     * failing to say, and then SEND is there as it was: `onchainPay` refuses. */
    let covers = null;
    try {
      /* From a card, the card pays: the amount, the reserve, and the mint's
       * fee on the pieces they are cut into, against what the card holds
       * (`cardOutTotal`, the very figure NEXT reads off it). */
      if (out && pick && W && W.cardOutTotal) {
        const total = W.cardOutTotal(plan.sats, pick.fee);
        covers = total > cardHas
          ? { ok: false, need: total, have: cardHas, why: 'The card holds ' + this.money(cardHas).main + '. This needs ' + this.money(total).main + ' with the mint\u2019s fees.' }
          : { ok: true };
      } else {
        covers = (pick && W && W.onchainNeed) ? W.onchainNeed(plan.sats, pick.fee) : null;
      }
    } catch (e) { covers = null; }
    if (covers && !covers.ok) {
      return {
        title: 'CONFIRMATION', amountLabel: 'SENDING',
        amount: this.money(shown).main, amountSub: this.money(shown).sub, amountInk: '#FF5C5C', rows: rows,
        // (what this phone holds with the mint is no part of what a card holds)
        warn: this.heldBlocks(out ? 0 : covers.need - covers.have) || covers.why,
        secondary: many ? { label: 'CHANGE THE SPEED', go: () => this.ocPickFee(), filled: true } : undefined,
        cta: 'NOT ENOUGH', ctaTone: 'warn', go: () => {},
      };
    }
    if (s.ocErr) {
      return {
        title: 'CONFIRMATION', amountLabel: 'SENDING',
        amount: this.money(shown).main, amountSub: this.money(shown).sub, amountInk: '#FF5C5C', rows: rows,
        warn: s.ocErr,
        secondary: { label: 'CANCEL', go: () => this.ocCancel() },
        cta: 'TRY AGAIN', ctaTone: 'warn', go: () => this.ocQuote(),
      };
    }
    return {
      title: 'CONFIRMATION',
      amountLabel: 'SENDING',
      amount: this.money(shown).main,
      amountSub: this.money(shown).sub,
      rows: rows,
      chip: 'A payment on chain is not instant. It is done when it confirms.',
      secondary: many
        ? { label: 'CHANGE THE SPEED', go: () => this.ocPickFee(), filled: true }
        : { label: 'CANCEL', go: () => this.ocCancel() },
      cta: s.ocBusy ? 'SENDING…' : !pick ? 'CHECKING THE FEE…' : out ? 'NEXT' : 'SEND ' + this.money(shown).main,
      ctaTone: 'go',
      ctaBusy: !!s.ocBusy || !pick,
      go: () => { if (pick && !s.ocBusy) { if (out) this.fcOcNext(); else this.ocPay(); } },
    };
  }

  ocCancel() {
    // home from a mint visited to pay from (PAY FROM, 26l-pay-from.js)
    if (this.pfOcHome) this.pfOcHome();
    // from a card, back to the card's screen it was paid from; from this phone, home
    const at = (this.fcOutMode && this.fcOutMode()) ? (this.state.stack || []).lastIndexOf('flashcard') : -1;
    if (at >= 0) {
      this.setState(p => ({ screen: 'flashcard', stack: p.stack.slice(0, at), sendFrom: '', ocPlan: null, ocTo: '', ocSats: 0, ocErr: '' }));
      return;
    }
    this.setState({ screen: 'home', stack: [], ocPlan: null, ocTo: '', ocSats: 0, ocErr: '' });
  }

  // MARK: watching

  /* Addresses waiting on a payment, and payouts waiting on a block. Asked on
   * launch, on return, and every few minutes while the app is open: on-chain
   * settlement is bounded by blocks, so there is nothing to gain by asking
   * more often than that. */
  onchainWatchLater(ms) {
    clearTimeout(this._ocWatchT);
    /* Soon when there is something to ask about.
     *
     * A phone is open for seconds at a time: in testing, a launch was in the
     * background again seventeen seconds later, where the first pass waited
     * twenty — and nothing on chain was asked
     * about for the rest of the day. An address or a payout on file gets a few
     * seconds; an empty wallet can wait, since nothing can arrive for it
     * without this app making it first. */
    const W = window.FoxyWallet;
    let wait = ms;
    if (wait === undefined) {
      let waiting = 0;
      try {
        const due = W && W.connected && (W.onchainDue || W.onchainWatching);
        waiting = (due ? due.call(W).length : 0)
          + (W && W.connected && W.onchainDueAway ? W.onchainDueAway().length : 0)
          + (W && W.connected && W.onchainSending ? W.onchainSending().length : 0)
          + (W && W.connected && W.onchainSendingAway ? W.onchainSendingAway().length : 0);
      } catch (e) { waiting = 0; }
      wait = waiting ? 3000 : 20000;
    }
    this._ocWatchT = setTimeout(() => this.onchainWatch(), wait);
  }

  /* The loop must outlive a pass that does nothing.
   *
   * Every early return here used to leave no timer behind, so one pass with
   * the wallet between mints, or with nothing yet to watch, ended the watching
   * for the rest of the session — and nothing re-armed it except a launch, a
   * new address or a payout. On a phone that goes in and out of a pocket that
   * is most of the time: a deposit confirmed at the mint and Foxy never asked
   * again (on a device: an address made, asked about seven minutes later, and
   * never again in the 27 minutes the app kept running). So every path out of
   * this sets the next one. */
  onchainWatch() {
    const W = window.FoxyWallet;
    clearTimeout(this._ocWatchT);
    const again = ms => { this._ocWatchT = setTimeout(() => this.onchainWatch(), ms); };
    // no wallet yet, or between mints: ask again soon rather than never
    if (!W || !W.onchainWatching || !W.connected) { again(20000); return; }
    /* Only those due this pass, and a few at most (`onchainDuePass`): an address a week old is not asked about every two
     * minutes, and a month old about once a week. And addresses made on a visit to another mint: claimed from here,
     * with a wallet made for that mint (`onchainClaimAway`). Once the phone was home nothing asked about them. */
    const pass = W.onchainDuePass ? W.onchainDuePass() : null;
    const here = pass ? pass.here : (W.onchainDue ? W.onchainDue() : W.onchainWatching());
    const away = !W.onchainClaimAway ? [] : pass ? pass.away : (W.onchainDueAway ? W.onchainDueAway() : []);
    const waiting = here.concat(away);
    if (waiting.length && W.onchainAsked) W.onchainAsked(waiting.map(r => r.quote));
    /* And payouts made on a visit to another mint (PAY FROM): followed from here, with a wallet made for that mint
     * (`onchainFollow`), since the phone came home once each had gone. */
    const sending = (W.onchainSending ? W.onchainSending() : []).concat(W.onchainSendingAway ? W.onchainSendingAway() : []);
    if (!waiting.length && !sending.length) { again(120000); return; }

    // one at a time: every claim reserves counters, and two at once derive the same secrets
    const claims = waiting.reduce((chain, record) => chain.then(() => (away.indexOf(record) >= 0
      ? W.onchainClaimAway(record.quote) : W.onchainClaim(record.quote))
      .then(got => {
        if (!got || !got.sats) return;
        this.refreshBalance();
        this.loadHistory();
        // the hash the wallet logged, so the confirmation and the entry are one thing
        /* And claimed away, the mint it was claimed at (`awayAt`): the sats are in that mint's pile, and the screen
         * says NOW AT it rather than ADDED TO a balance that did not move. */
        this.announcePayment(Object.assign({ dir: 'in', sats: got.sats, hash: got.hash, to: 'on chain' },
          away.indexOf(record) >= 0 ? { awayAt: record.mint } : {}));
      }, () => {})), Promise.resolve());

    claims.then(() => sending.reduce((chain, record) => chain.then(() => W.onchainFollow(record.quote)
      .then(answer => {
        /* Before the PAID test, because a payment that is still PENDING is
         * exactly the one whose outpoint has only just appeared: the mint
         * answers `null` until it broadcasts, so the melt above almost never
         * has it and this pass is where it arrives. */
        const txid = this.ocTxidOf(answer.outpoint);
        if (txid) W.tag('onchain-' + record.quote, { txid: txid });
        if (answer.state === 'PAID') {
          this.loadHistory();
          // said once, when its change could not be collected (`changeStuck`): not said again when the change comes
          if (!answer.wasStuck) this.toast('Your ' + this.group(record.sats) + ' sat payment confirmed on chain');
          // change the mint signed only now, restored by the follow: this phone's is in the balance
          if (answer.changeBack > 0) this.refreshBalance();
          /* A card's is held for the card (onchainFollow) and owed to it here,
           * outside the follow's lock, as a refused one is just below; its next
           * tap puts it on. */
          if (answer.cardChange > 0 && answer.card) {
            return (W.cardOutsLeft ? W.cardOutsLeft() : Promise.resolve()).catch(() => {}).then(() => {
              this.refreshBalance();
              this.loadHistory();
              if (this.fcMoneyWaiting) this.fcMoneyWaiting();
            });
          }
          return;
        }
        /* A card's payment, refused or never sent: the pieces are the card's,
         * held for it (onchainFollow), and owed to it here (`cardOutsLeft`),
         * outside the follow's lock; its next tap puts them on. */
        if ((answer.state === 'UNPAID' || answer.state === 'FAILED') && answer.card) {
          return (W.cardOutsLeft ? W.cardOutsLeft() : Promise.resolve()).catch(() => {}).then(() => {
            this.refreshBalance();
            this.loadHistory();
            this.toast('That on-chain payment did not go. Nothing was paid from the card.', true);
            if (this.fcMoneyWaiting) this.fcMoneyWaiting();
          });
        }
        // refused or never sent: the ecash has been put back (onchainFollow)
        if (answer.state === 'UNPAID' || answer.state === 'FAILED') {
          this.refreshBalance();
          this.loadHistory();
          this.toast('That on-chain payment did not go. Your ' + this.group(record.sats)
            + ' sats are back.', true);
        }
      }, () => {})), Promise.resolve()))
      .then(() => again(120000), () => again(120000));
  }

