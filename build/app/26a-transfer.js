  /* ---- moving money between the mints you already use ----------------------
   *
   * Five steps, the way a send goes: which mint it leaves, which mint it lands
   * at, how much, a confirmation with the fee, and the screen a payment ends on.
   *
   * The wallet already knows how to do this — it is what a sweep does when a
   * token comes from a mint you do not use: connect to the destination, quote
   * an invoice there, pay it from the source (14-moving-between-mints.js). The
   * fee is that invoice's routing reserve, which is why it is quoted before the
   * confirmation rather than guessed.
   */
  goTransfer() {
    if (!window.FoxyWallet || !window.FoxyWallet.transferQuote) return;
    /* Quoting connects to the destination, which makes this a mint switch like
     * any other, and the audit's finding 17 asks every one of them to wait for
     * money that is already moving. */
    if (this.refuseSwitchWhileBusy()) return;
    // the mint to come back to if the transfer is dropped (quoting connects
    // to the destination, and cancelling used to leave the wallet there)
    this._trWas = window.FoxyWallet.mintUrl || '';
    this.setState(p => ({
      screen: 'switchMint', stack: p.stack.concat([p.screen]),
      trStep: 'from', trFrom: '', trTo: '', trUnit: 'sat', trSats: 0, trPlan: null, trFee: null, trErr: '', mrMint: '', mrEdit: false, myCards: false, cidList: false, fcPick: false, wdPick: false, bankPick: false, tillPick: false, histPick: false,
    }));
  }

  /* What this phone holds at a mint, in each unit: { sat, usd } (cents for dollars). */
  trHeldAt(url) {
    const pile = this.mintPile(url);
    const usd = (pile.units || []).find((b) => b && b.unit === 'usd');
    return { sat: Math.max(0, Math.round(Number(pile.sats) || 0)), usd: Math.max(0, Math.round(Number(usd && usd.amount) || 0)) };
  }

  /* A mint tapped on the list while a transfer is being set up. */
  trPick(url) {
    const mint = String(url || '').replace(/\/+$/, '');
    /* Only while one is. The two steps were told apart by 'from' against
     * everything else, so called with no transfer in progress this fell into
     * the second step and began one nobody had asked for. The list only
     * routes a tap here while trStep is set, so this never fired — but it
     * read the flow's state from outside the flow, which is the same shape as
     * the bug above. */
    if (!this.state.trStep) return;
    if (this.state.trStep === 'from') {
      /* Which balance it leaves, asked when the mint holds both on this phone (2026-11-03: forge to minibits took sats
       * with no question). The CURRENCY screen, in this flow's words, as a card asks which of its two (`fcPickUnit`);
       * a mint holding only one is that one, asked nothing. */
      const held = this.trHeldAt(mint);
      if (held.sat > 0 && held.usd > 0 && this.fcPickUnit) {
        this.fcPickUnit({
          question: 'TRANSFER WHICH?',
          foot: this.mintNameOf(mint) + ' holds dollars and bitcoin for you. The one you pick is what leaves; bitcoin lands at the other mint.',
          bal: { usd: held.usd, sat: held.sat }, short: {}, why: '',
        }, (u) => this.setState({ trFrom: mint, trUnit: u === 'usd' ? 'usd' : 'sat', trStep: 'to' }));
        return;
      }
      this.setState({ trFrom: mint, trUnit: held.usd > 0 && !(held.sat > 0) ? 'usd' : 'sat', trStep: 'to' });
      return;
    }
    /* The mint it lands at is where the phone ends up (`moveRun` saves it as the phone's own): a mint only visited asks the
     * lock first, as adding any mint does (09-melt-paste-switch.js `mintGate`). Passing it does not choose the mint; the
     * transfer landing does, so a quote dropped leaves it as it was. */
    if (this.mintGate) { this.mintGate(mint, () => this.trPickTo(mint), 'To add this mint.', { choose: false }); return; }
    this.trPickTo(mint);
  }

  /* TRANSFER TO's mint, past the lock: the keypad. */
  trPickTo(mint) {
    // a mint being removed moves all of it: no keypad (26s-mint-remove.js `mrPickTo`)
    if (this.state.mrMint && this.mrPickTo) { this.mrPickTo(mint); return; }
    const dollars = this.state.trUnit === 'usd';
    this.setState(p => ({
      trTo: mint, trStep: '',
      screen: 'amount', stack: p.stack.concat([p.screen]),
      // a dollar transfer is typed in dollars; what lands is sats at the price, and the confirmation says both
      flow: 'transfer', asset: dollars ? '' : 'BITCOIN', unit: dollars ? 'USD' : 'SATS', amount: '',
      note: '', noteDraft: '', recipient: '', recipientKind: '',
    }));
  }

  /* What is at the mint the money leaves, for the keypad's line and its cap: sats, or cents on a dollar transfer. */
  trFromSats() {
    const held = this.trHeldAt(this.state.trFrom);
    return this.state.trUnit === 'usd' ? held.usd : held.sat;
  }

  /* The keypad's line: what is at the mint it leaves, in the balance it leaves. */
  trFromText() {
    const at = this.mintNameOf(this.state.trFrom) || 'that mint';
    if (this.state.trUnit === 'usd') return 'From ' + at + ' \u00b7 ' + this.unitFigure(this.trFromSats(), 'usd') + ' there';
    return 'From ' + at + ' \u00b7 \u20bf ' + this.group(this.trFromSats()) + ' there';
  }

  trNext() {
    const sats = this.amountInSats();
    const have = this.trFromSats();
    if (!(sats > 0)) { this.toast('Enter an amount first', true); return; }
    // in dollars the cap is the dollar pile, against the figure typed (or the sats typed, at the price)
    const px = this.px ? this.px() : 0;
    const typed = this.state.trUnit !== 'usd' ? sats
      : this.state.unit === 'USD' ? Math.round((parseFloat(this.state.amount) || 0) * 100)
      : (px ? Math.round(sats / 1e8 * px * 100) : 0);
    if (typed > have) {
      this.toast('That is more than the ' + this.mintNameOf(this.state.trFrom) + ' balance.', true);
      return;
    }
    /* The amount typed is what lands at the other mint; the fee comes out of
     * the same pile on top of it. The exact fee is the
     * quote's to say, so the room for it is checked there. */
    this.setState(p => ({
      screen: 'trConfirm', stack: p.stack.concat([p.screen]),
      trSats: sats, trPlan: null, trFee: null, trErr: '', trFits: 0, cfMore: '',
    }));
    this.quoteTransfer();
  }

  /* The fee, quoted before anything moves: an invoice at the destination and a
   * melt quote at the source. Nothing is spent by asking. */
  quoteTransfer() {
    const W = window.FoxyWallet;
    const { trFrom, trTo, trSats } = this.state;
    if (!W || !trFrom || !trTo || !(trSats > 0)) return;
    /* Asked again here, not only when the flow opened: between the two the
     * person picks two mints and types an amount, and a payment or a claim can
     * start in that window (finding 17). A quote is cheap to ask again, so
     * this waits on the confirmation screen rather than dropping the flow —
     * the watcher's own claims hold the lock for a moment at a time. */
    if (this.moneyBusy()) {
      this.setState({ trQuoting: false,
        trErr: 'Something else is moving money right now. Try again in a moment.' });
      return;
    }
    this.setState({ trQuoting: true, trErr: '', trFits: 0 });
    /* A visit: a quote is not a choice, and one dropped leaves the mint as it was; the transfer landing saves the phone
     * there. Its connect and its quote are counted while they are out (`_trQuoteGoing`, `moneyBusy`), and a way home started meanwhile
     * (the back arrow, `homeAgain`) waits for it, so its late landing never takes the phone back to this mint. */
    let going = null;
    try { going = W.mintUrl === trTo ? null : W.connect(trTo, null, null, { remember: false }); } catch (e0) { going = Promise.reject(e0); }
    /* Only the latest ask lands, and only while the screen still shows what it asked for: an earlier ask answering late
     * would put its own amount under the button. */
    const run = this._trQuoteRun = (this._trQuoteRun || 0) + 1;
    const still = () => run === this._trQuoteRun && this.state.trTo === trTo && this.state.trFrom === trFrom
      && this.state.trSats === trSats && this.state.screen === 'trConfirm';
    const late = () => { if (run === this._trQuoteRun && this.state.trQuoting) this.setState({ trQuoting: false }); };
    /* Counted until the quote itself is back, not only its connect: a way home started while `transferQuote` ran (the
     * repriced path's `homeAgain`, right after this) connected home under it, and the quote was asked of the wrong mint
     * (red team 2026-11-22, SWP-M2). With no connect to make, the quote is counted the same. */
    const asking = Promise.resolve(going)
      .then(() => {
        // left meanwhile (the back arrow): no quote, and the way home is already on its way
        if (going && !still()) { const e = new Error('left'); /** @type {any} */ (e).left = true; throw e; }
        return W.transferQuote(trFrom, trSats, this.state.trUnit === 'usd' ? { unit: 'usd' } : undefined);
      });
    const out = () => { if (this._trQuoteGoing === asking) this._trQuoteGoing = null; };
    this._trQuoteGoing = asking;
    asking.then(out, out);
    asking
      .then(plan => {
        if (!still()) { late(); return; }
        // a removal's dollars, quoted again at the mint's own rate where the first figure left some behind (26s-mint-remove.js)
        if (this.state.mrMint && this.mrQuoted && this.mrQuoted(plan)) return;
        this.setState({ trQuoting: false, trPlan: plan, trFee: plan.feeSats });
      })
      .catch(e => {
        if (e && e.left) { this.setState({ trQuoting: false }); return; }
        if (!still()) { late(); return; }
        // a removal asks again for what fits, or asks about what is too little to move (26s-mint-remove.js `mrQuoteShort`)
        if (this.state.mrMint && this.mrQuoteShort && this.mrQuoteShort(e)) return;
        // what would have fitted, when the fee is the only thing in the way
        this.setState({ trQuoting: false, trErr: W.reason(e),
                        trFits: (e && e.foxyFits) || 0 });
      });
  }

  /* Move what the fee leaves room for, instead of the amount that did not fit.
   *
   * Straight back into the quote with the smaller figure: the screen is
   * already the confirmation, and there is nothing to go back to the keypad
   * for. */
  trMoveLess(sats) {
    if (!(sats > 0)) return;
    this.setState({ trSats: sats, trPlan: null, trFee: null, trErr: '', trFits: 0 });
    this.quoteTransfer();
  }

  /* Run it: the source pays the destination's invoice, and the destination
   * issues the ecash. An interrupted one is finished on the next launch
   * (FoxyWallet.finishMove). */
  runTransfer() {
    const W = window.FoxyWallet;
    const plan = this.state.trPlan;
    if (!plan || this.state.trBusy) return;
    // a quote for another amount than the one on screen is asked again, never run
    if (plan.net != null && plan.net !== this.state.trSats) {
      this.setState({ trPlan: null, trFee: null });
      this.toast('The amount changed. Nothing was moved.', true);
      this.quoteTransfer();
      return;
    }
    // and once more before anything moves, for the same reason
    if (this.refuseSwitchWhileBusy()) return;
    const to = this.mintNameOf(this.state.trTo);
    /* Pressed: the person chose the mint it lands at, past the gate at TRANSFER TO (`trPick`); the landing saves the phone
     * there (`moveRun` saves only a chosen mint). */
    if (W.chooseMint && this.state.trTo) W.chooseMint(this.state.trTo);
    this.setState({ trBusy: true });
    // the fox, the figure following the move's own stages (26r-fox-wait.js); the melt loader where it cannot be drawn
    const fox = !!(this.foxUp && this.foxUp('trMove', 'move', { forMs: this.MELT_PATIENCE_MS }));
    if (!fox) this.showMelt((plan.unit === 'usd' ? 'Moving your dollars to ' : 'Moving your sats to ') + to + '…', 0, { sats: this.state.trSats, mint: to });
    /* Back on the mint the money leaves: the quote was made while connected to
     * the destination, and moveRun pays from whichever wallet is connected —
     * run from the destination it found nothing to spend (seen in the
     * simulator). */
    // a visit too: what is left at the mint it leaves is not a choice of it; `moveRun` saves the phone where it lands
    W.connect(this.state.trFrom, null, null, { remember: false }).then(() => W.moveRun(plan, fox ? this.foxHears('trMove') : () => {}, { warm: true })).then(done => {
      if (fox) this.foxEnd('trMove', true); else this.hideMelt();
      this.setState({ trBusy: false, trPlan: null, trStep: '', trErr: '' });
      this.refreshBalance();
      this.loadHistory();
      this.announcePayment({
        dir: 'out', sats: done.sats || this.state.trSats,
        hash: 'move-' + (plan.mintQuote ? plan.mintQuote.quote : Date.now()),
        to: to, force: true,
      });
      // a removal: the next balance, or the mint off the list once nothing is left (26s-mint-remove.js `mrMoved`)
      if (this.state.mrMint && this.mrMoved) this.mrMoved();
    }).catch(e => {
      if (fox) this.foxEnd('trMove', false); else this.hideMelt();
      /* The mint's fee (or its price, for dollars) moved past the one confirmed: nothing left (`pay`, e.repriced). The
       * confirmation asks again and shows the new figure to be confirmed, as SEND does (03-send.js). */
      if (e && e.repriced) {
        this.setState({ trBusy: false, trPlan: null, trFee: null, trErr: '' });
        this.toast(W.reason(e), true);
        if (this.state.screen === 'trConfirm') this.quoteTransfer();
        if (this.homeAgain) this.homeAgain();
        return;
      }
      const thisQuote = plan && plan.mintQuote && plan.mintQuote.quote ? String(plan.mintQuote.quote) : '';
      const thisMoved = !!(e && e.movePaid) || (!!thisQuote && !!(W && W.pendingMoves && (W.pendingMoves() || []).some((m) => m && String(m.mintQuote || m.quote || '') === thisQuote)));
      if (thisMoved) {
        this.setState({ screen: 'home', stack: [], trPlan: null, trStep: '', trErr: '', trBusy: false });
        this.toast('Money left ' + (this.mintNameOf(this.state.trFrom) || 'the mint') + ' and is on its way. Foxy will finish claiming it automatically.', true);
        if (this.homeAgain) this.homeAgain();
        return;
      }
      this.setState({ trBusy: false, trErr: W.reason(e) });
      this.toast(W.reason(e), true);
      // not left on the mint it was leaving, or the one it was quoted at
      if (this.homeAgain) this.homeAgain();
    });
  }

  /* Dropped: back to the mint the wallet was on before the quote. */
  trCancel() {
    const W = window.FoxyWallet;
    const back = this._trWas;
    // a removal dropped: a mint added for it let go again (26s-mint-remove.js `mrUndoAdd`)
    if (this.state.mrMint && this.mrUndoAdd) this.mrUndoAdd();
    this.setState({ screen: 'home', stack: [], trPlan: null, trStep: '', trErr: '', trBusy: false, mrMint: '', mrDustWhy: {} });
    /* Home as every other exit goes (09-melt-paste-switch.js `homeAgain`): after the quote's connect where it is still out,
     * and counted as the way home until it lands. */
    if (this.homeAgain) { this.homeAgain(); return; }
    if (W && back && W.mintUrl !== back) (this.connectBack ? this.connectBack(back) : W.connect(back)).then(() => this.refreshBalance(), () => {});
  }

  /* The keeper's 1k (2026-11-06): MOVING, FEE and RECEIVING stacked, RECEIVING in the accent, and MORE DETAILS, which opens
   * FROM and TO and the three fees the quote is made of: the source's for spending its pieces, the route's reserve (UP TO:
   * what it does not use comes back), and the far mint's for the pieces it issues (`transferQuote`'s padding). `fig` says a
   * figure in the unit that leaves. A dollar transfer says what it becomes, in the words the card's move uses. */
  trLook(spec, o) {
    const s = this.state;
    const plan = s.trPlan;
    const W = window.FoxyWallet;
    const from = (this.mintNameOf(s.trFrom) || 'the other mint').toUpperCase();
    const to = (this.mintNameOf(s.trTo) || 'this mint').toUpperCase();
    const red = spec.amountInk === '#FF5C5C';
    const waiting = s.trErr ? 'UNKNOWN' : 'CHECKING\u2026';
    const reserve = plan ? Math.max(0, Math.round(Number(plan.reserve) || 0)) : 0;
    const pad = plan ? Math.max(0, Math.round(Number(plan.padSats) || 0)) : 0;
    const own = plan && o.fee != null ? Math.max(0, o.fee - reserve - (o.usd ? 0 : pad)) : null;
    let note = '';
    if (o.usd) {
      let issued = [];
      try { issued = (W && typeof W.mintUnits === 'function') ? (W.mintUnits(s.trTo) || []) : []; } catch (e) { issued = []; }
      note = (issued.length && issued.indexOf('usd') < 0)
        ? (this.mintNameOf(s.trTo) || ((t) => (typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(t) : t))('That mint')) + ' has no dollars, so the money becomes bitcoin.'
        : 'The dollars leave ' + (this.mintNameOf(s.trFrom) || ((t) => (typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(t) : t))('the other mint')) + '; bitcoin lands at ' + (this.mintNameOf(s.trTo) || ((t) => (typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(t) : t))('this mint')) + '.';
    }
    const _tx = (v) => (typeof v === 'string' && typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(v) : v);
    const waitingTx = _tx(waiting);
    return Object.assign({}, spec, {
      stack: [
        { label: 'MOVING', value: o.moving != null ? o.fig(o.moving) : waitingTx },
        { label: 'FEE', value: o.fee != null ? o.fig(o.fee) : waitingTx },
        { label: 'RECEIVING', value: o.receiving, big: true, ink: red ? '#FF5C5C' : 'var(--acc)', sub: o.receivingSub || '' },
      ],
      details: [
        { label: 'FROM', value: from },
        { label: 'TO', value: to },
        { label: from + ' FEE', value: own != null ? o.fig(own) : waitingTx },
        { label: 'LIGHTNING FEE', value: plan ? _tx('UP TO ' + o.fig(reserve)) : waitingTx },
        // (the far mint's fee is in what it issues: sats)
        { label: to + ' FEE', value: plan ? this.money(pad).main : waitingTx, wide: true },
      ],
      detailNote: note,
    });
  }

  /* The confirmation screen's contents (confirmSpec). */
  transferSpec() {
    const _tx = (v) => (typeof v === 'string' && typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(v) : v);
    const s = this.state;
    if (s.trUnit === 'usd') return this.transferSpecUsd();
    const sats = s.trSats || 0;
    const fee = s.trFee;
    // (what leaves is what lands and the fee, the most it can be)
    const look = (sp) => (!this.trLook ? sp : this.trLook(sp, { fig: (n) => this.money(n).main, moving: fee != null && !s.trErr ? sats + fee : null,
      fee: fee != null && !s.trErr ? fee : null, receiving: this.money(sats).main }));
    const rows = [
      this.cfRow('LANDING AT', (this.mintNameOf(s.trTo) || '').toUpperCase()),
      this.cfRow('PAYING FROM', (this.mintNameOf(s.trFrom) || '').toUpperCase(), { half: true }),
      this.cfRow('NETWORK', _tx('LIGHTNING'), { half: true }),
      this.cfRow('ARRIVES', _tx('IN A MOMENT'), { ink: 'var(--acc)', half: true }),
      // between two mints: the mints' fees are this phone's to pay, said in the words every crossing uses (C16)
      this.cfRow('FEE', s.trErr ? _tx('UNKNOWN')
        : fee == null ? _tx('CHECKING…') : _tx('UP TO ' + this.money(fee).main), { half: true, sub2: 'You pay the mint\u2019s fees' }),
    ];
    if (s.trErr) {
      /* Only the fee was in the way, and this is how much would go instead.
       * Asking again for the same amount would only be refused again, so that
       * is the button this replaces; CANCEL is still there. */
      const fits = s.trFits || 0;
      return look({
        title: 'CONFIRMATION', amountLabel: 'MOVING',
        amount: this.money(sats).main, amountSub: this.money(sats).sub, amountInk: '#FF5C5C', rows: rows,
        warn: s.trErr,
        cta: fits > 0 ? 'MOVE ' + this.money(fits).main + ' INSTEAD' : 'TRY AGAIN',
        ctaTone: fits > 0 ? 'go' : 'warn',
        go: () => { if (fits > 0) this.trMoveLess(fits); else this.quoteTransfer(); },
        secondary: { label: 'CANCEL', go: () => this.trCancel() },
      });
    }
    return look({
      title: 'CONFIRMATION',
      amountLabel: 'MOVING',
      amount: this.money(sats).main,
      subtitle: [fee == null ? '' : 'Up to ' + this.money(sats + fee).main + ' leaves '
        + (this.mintNameOf(s.trFrom) || ((t) => (typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(t) : t))('the other mint')) + '.', this.mrConfirmLine ? this.mrConfirmLine() : ''].filter(Boolean).join(' '),
      amountSub: this.money(sats).sub,
      rows: rows,
      secondary: { label: 'CANCEL', go: () => this.trCancel() },
      // TRANSFER and what leaves (the keeper's 1k)
      cta: s.trBusy ? 'MOVING…' : fee == null ? 'CHECKING THE FEE…' : 'TRANSFER ' + this.money(sats + fee).main,
      ctaTone: 'go',
      ctaBusy: !!s.trBusy || fee == null,
      go: () => { if (fee != null && !s.trBusy) this.runTransfer(); },
    });
  }

  /* A transfer from dollars: the sats that land, and the dollars that leave at the source's quote, both on the one
   * screen; the fee is the mint's, in cents, inside what leaves. */
  transferSpecUsd() {
    const s = this.state;
    const sats = s.trSats || 0;
    const plan = s.trPlan;
    const out = plan && plan.unit === 'usd' ? Math.round(Number(plan.gross) || 0) : null;
    const fee = plan && plan.unit === 'usd' ? Math.max(0, Math.round(Number(plan.feeUnit) || 0)) : null;
    const from = (this.mintNameOf(s.trFrom) || '').toUpperCase();
    /* Dollars leave and sats land: RECEIVING in dollars as drawn, at the source's own rate from its quote (`plan.rate`), so
     * MOVING less FEE comes to it bar the far mint's fee; the market's price before there is a quote; the sats under it. */
    const rate = (plan && plan.rate) ? Number(plan.rate.usdPerBtc) || 0 : 0;
    const lands = rate > 0 ? this.unitFigure(Math.round(sats / 1e8 * rate * 100), 'usd') : this.money(sats).main;
    const look = (sp) => (!this.trLook ? sp : this.trLook(sp, { usd: true, fig: (n) => this.unitFigure(n, 'usd'),
      moving: out != null && !s.trErr ? out : null, fee: fee != null && !s.trErr ? fee : null,
      receiving: lands, receivingSub: this.unitFigure(sats, 'sat') }));
    const _tx = (v) => (typeof v === 'string' && typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(v) : v);
    const rows = [
      this.cfRow('LANDING AT', (this.mintNameOf(s.trTo) || '').toUpperCase()),
      this.cfRow('LANDING', this.unitFigure(sats, 'sat'), { half: true }),
      this.cfRow('LEAVING', s.trErr ? _tx('UNKNOWN') : out == null ? _tx('CHECKING\u2026') : _tx('UP TO ' + this.unitFigure(out, 'usd')), { half: true }),
      this.cfRow('PAYING FROM', from + ' \u00b7 ' + _tx('DOLLARS'), { half: true }),
      this.cfRow('FEE', s.trErr ? _tx('UNKNOWN') : fee == null ? _tx('CHECKING\u2026') : _tx('UP TO ' + this.unitFigure(fee, 'usd')),
                 { half: true, sub2: 'You pay the mint\u2019s fees' }),
    ];
    if (s.trErr) {
      return look({
        title: 'CONFIRMATION', amountLabel: 'MOVING',
        amount: this.unitFigure(sats, 'sat'), amountSub: '', amountInk: '#FF5C5C', rows: rows,
        warn: s.trErr, cta: 'TRY AGAIN', ctaTone: 'warn',
        go: () => this.quoteTransfer(),
        secondary: { label: 'CANCEL', go: () => this.trCancel() },
      });
    }
    return look({
      title: 'CONFIRMATION',
      amountLabel: 'MOVING',
      amount: this.unitFigure(sats, 'sat'),
      subtitle: [out == null ? '' : 'Up to ' + this.unitFigure(out, 'usd') + ' leaves ' + (this.mintNameOf(s.trFrom) || ((t) => (typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(t) : t))('the other mint')) + '.',
        this.mrConfirmLine ? this.mrConfirmLine() : ''].filter(Boolean).join(' '),
      amountSub: out == null ? '' : this.unitFigure(out, 'usd'),
      rows: rows,
      secondary: { label: 'CANCEL', go: () => this.trCancel() },
      cta: s.trBusy ? 'MOVING\u2026' : out == null ? 'CHECKING THE FEE\u2026' : 'TRANSFER ' + this.unitFigure(out, 'usd'),
      ctaTone: 'go',
      ctaBusy: !!s.trBusy || out == null,
      go: () => { if (out != null && !s.trBusy) this.runTransfer(); },
    });
  }
