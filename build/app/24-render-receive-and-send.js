
  /* confirm: the receive screen — the invoice, its QR, what it asks for. */
  /** @param {RenderContext} c */
  renderReceive(c) {
    const { s, sc, val, landed, invSats, sats } = c;
    const usd = invSats ? (invSats / 1e8) * this.px()
      : (s.unit === 'SATS' ? landed / 1e8 * this.px() : landed);
    const cashu = s.recvRail === 'CASHU';
    const onchain = s.recvRail === 'ON-CHAIN';
    // what this phone holds unsettled with no route, said on the receive screen only (26j-till-caps.js)
    const tillNote = (sc === 'confirm' && !onchain && this.tillNoticeText) ? this.tillNoticeText() : '';
    // the same screen test as renderVals: no request unless this screen is up
    // (a dollar receive's request is in dollars, the one `cashuRequest` makes and the QR shows)
    const usdReq = !!(this.twoUnitsOn && this.twoUnitsOn() && this.walletNow('receive') === 'usd');
    const creq = () => (sc === 'confirm'
      ? (usdReq ? this.cashuRequest() : this.railRequest(s.invoiceIsAddress ? 0 : window.FoxyWallet.amountOf(s.invoice))) : '');
    /* On chain the code is an address, with the amount only as a hint: it can
     * be paid with anything, and under the mint's floor it is lost. */
    const ocSats = () => (s.invoiceIsAddress ? 0 : (window.FoxyWallet.amountOf(s.invoice) || 0));
    const ocCode = () => {
      if (sc !== 'confirm' || !onchain) return '';
      const address = this.ocReceiveAddress();
      return address ? window.FoxyWallet.bip21(address, ocSats()) : '';
    };
    const recvReady = () => !!(s.recvVia === 'wire' || s.network === 'BANK WIRE'
      || (onchain ? ocCode() : cashu ? creq() : s.invoice));
    /* At a mint with two balances: the title between the round buttons, the
     * WALLET chip beside NETWORK, and for dollars the cents asked for, TAP (a
     * request in dollars goes on the air beside the invoice), CARD once the
     * invoice is there, and on Lightning the minute the code lives counted
     * down. A request in dollars (CASHU, and every dollar receive offline)
     * does not run out, so it has no clock.
     * A card holds one kind of money. A dollar card pays the cents asked,
     * straight into the dollar balance, and needs no invoice, so CARD is there
     * before the mint has made one, and offline where cards are taken with no
     * route. A bitcoin card pays the sats the dollar invoice names, and they
     * pay it (26f-flashcard.js, `payUsdByCard`); until the code is up it is
     * told to tap again then. */
    const two = !!(this.twoUnitsOn && this.twoUnitsOn());
    const usdIn = two && this.walletNow('receive') === 'usd';
    const left = (usdIn && s.recvExpiresAt) ? Math.max(0, Math.ceil((s.recvExpiresAt - Date.now()) / 1000)) : 0;
    const usdCents = usdIn ? (s.recvAmount != null ? s.recvAmount : this.centsTyped()) : 0;
    const usdPx = (usdIn && usdCents > 0 && this.unitPx) ? this.unitPx() : 0;
    const usdSats = usdPx > 0 ? Math.round(usdCents / 100 / usdPx * 1e8) : 0;
    // a till that takes both has no WALLET chip: it receives in its main, and a tap is offered either (26m-till.js, `tillMain`)
    const tillBoth = !!(this.tillBoth && this.tillBoth());
    /* At a cashier's till (the keeper, 2026-12-04), online only: a card's pieces are swapped into ecash locked to the keeper, which
     * goes to the keeper as the till's other payments do (08d-till.js `tillKeeperFile`), and with no route there is no swap. */
    const cashierTill = !!(this.tillRole && this.tillRole() === 'cashier');
    const cardOk = cashierTill ? !this.offlineNow() : (!usdIn || (!!s.invoice && !s.invoiceIsAddress) || !this.offlineNow()
      || !!(window.FoxyWallet && window.FoxyWallet.cardOffline && window.FoxyWallet.cardOffline()));
    /* In the till the screen is for the payer in front of it: no NOTE, COPY, SCAN or CARD under the code, and the big button
     * is PAY WITH FOXY CARD, which does what CARD does, greyed and doing nothing where CARD would not be there. */
    const tillRecv = !!s.till;
    const shareQr = () => {
      if (tillRecv || !recvReady()) return;
      const inv = onchain ? ocCode() : cashu ? creq() : s.invoice;
      if (!inv) { this.toast('Nothing to share yet.', true); return; }
      if (!window.FoxyWallet.share(inv)) this.toast('Sharing is only available in the app.', true);
    };
    return Object.assign({
      isConfirm: sc === 'confirm',
      recvHeadOne: !two,
      recvHeadTwo: two,
      /* The WALLET chip is drawn only where tapping it could change something: never in the till (its currency is fixed, or it
       * receives in its main), so there the NETWORK chip has the row alone, as at a mint of one balance. */
      recvChipsOne: !two || tillBoth || tillRecv,
      recvChipsTwo: two && !tillBoth && !tillRecv,
      // the chip says the money in full, DOLLARS or BITCOIN, with no WALLET label over it
      recvWalletWord: two ? (this.walletNow('receive') === 'usd' ? 'DOLLARS' : 'BITCOIN') : '',
      // offline too: only the request changes, and that needs no mint
      pickRecvWallet: () => this.pickRecvWallet(),
      recvTapShown: true,
      recvCardShown: cardOk,
      recvRoundShown: !tillRecv,
      recvRoundGone: tillRecv,
      recvBigLabel: tillRecv ? 'PAY WITH FOXY CARD' : 'SHARE',
      recvBigTap: () => (tillRecv ? (cardOk ? this.payByCard() : undefined) : shareQr()),
      /* The code's life is not shown: the mint sets it (a dollar code at Forge lives a minute) and the screen asks for
       * a new one in place when it lapses (12-receive.js `recvRequote`), so there is nothing for the person to do about
       * it. `recvClock` stays for the tests and the log. */
      recvClockShown: false,
      recvClock: 'NEW CODE IN ' + Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0'),
      /* COPY and SHARE wait for the code. Until the rail on screen has
       * something real behind its QR — the invoice, the request, the address —
       * there is nothing to copy or share, and they are greyed and do nothing. */
      recvReadyDim: recvReady() ? '1' : '0.35',
      recvBigDim: tillRecv ? (cardOk ? '1' : '0.35') : (recvReady() ? '1' : '0.35'),
      invoiceCopy: () => {
        if (!recvReady()) return;
        const wire = s.recvVia === 'wire' || s.network === 'BANK WIRE';
        if (!wire && onchain && ocCode()) {
          this.toast(this.copyText(ocCode()) ? 'Address Copied' : 'Could not copy');
          return;
        }
        if (!wire && cashu && creq()) {
          /* Device-only, like a token. A Cashu request of Foxy's names the
           * onion address this phone is listening on, and the general
           * pasteboard syncs to every Apple device the person owns (audit
           * finding 6). Nothing about where this phone can be reached belongs
           * on someone's iPad. */
          this.toast(this.copySecret(creq()) ? 'Request Copied' : 'Could not copy');
          return;
        }
        if (!wire && s.invoice) {
          this.toast(this.copyText(s.invoice) ? 'Invoice Copied' : 'Could not copy');
          return;
        }
        this.toast(wire ? 'Info Copied' : 'Nothing to copy yet');
      },
      /* A payer has tapped and is looking at this screen for the four digits
       * to match against their own. Above the amount, the same size as it and
       * in the accent, because it is the thing being checked at that moment —
       * not a caption under a QR code. The QR stays
       * exactly as it was: somebody else may still be scanning it. */
      /* Offline, the figure is the dollars asked for and there is no sat line
       * under it. This phone has refused to convert — its price may be hours
       * old — so a sat figure here would be a conversion it is not making, and
       * a wrong one: the sats are whatever the paying phone's current price
       * makes of the amount, which is the number this phone is then asked to
       * agree to (`dollarsOnly`, `priceTermsCard`). */
      /* Dollars asked for in dollars: the cents, and under them what they come to in sats at this phone's price
       * (`unitPx`), whichever unit was typed: the amount in both. No price, no sat line. */
      confirmAmount: usdIn ? (usdCents > 0 ? this.unitFigure(usdCents, 'usd') : 'ANY AMOUNT')
        : val <= 0 ? 'ANY AMOUNT'
        : this.dollarsOnly() ? '$ ' + this.usd(val)
        : s.asset === 'BITCOIN' ? this.money(sats).main : '$ ' + this.usd(usd),
      confirmAlt: usdIn ? (usdSats > 0 ? '₿ ' + this.group(usdSats) : '') : this.dollarsOnly() ? '' : s.asset === 'BITCOIN' ? this.money(sats).sub : '',
      showSats: usdIn ? usdSats > 0 : (s.asset === 'BITCOIN' && val > 0 && !this.dollarsOnly()),
      confirmTitle: onchain ? 'RECEIVE ON CHAIN' : 'RECEIVE INVOICE',
      confirmNetwork: onchain ? 'ON-CHAIN' : cashu ? 'CASHU' : (s.network || 'LIGHTNING'),
      // the middle of the QR says which it is: the bolt, ecash, or a coin
      qrBolt: !cashu && !onchain,
      qrEcash: cashu,
      qrChain: onchain,
      /* The code shares the screen with the mint's floor on this network — and
       * on a short phone it has to give way.
       *
       * It was a flat 300px, which is right on a 15 Pro Max and 36pt too tall
       * on an iPhone XS: the four buttons under it kept their circles and lost
       * their labels off the bottom of the screen. The XS
       * is the oldest phone Foxy will ever run on — iOS 17 needs an A12 — so
       * it is the floor to fit, and the SE is shorter still.
       *
       * A viewport-height cap leaves every tall phone exactly as it was and
       * shrinks the code on the ones that cannot afford it; the box also
       * shrinks under flex pressure (`flex:0 1 auto` in the markup), so a
       * screen shorter than any of these still gets a whole row of buttons
       * rather than half of one. A QR that is smaller still scans.
       *
       * The cap is a `max-width`/`max-height` pair rather than the `min()`
       * that says the same thing in one value: the snapshot renderer drops a
       * declaration it cannot parse, and `min()` is one of them, so writing it
       * that way would have left every receive snapshot with no size at all
       * and nothing to catch the next phone that does not fit. */
      qrBoxW: onchain ? '252px' : '300px',
      qrBoxCap: onchain ? '30vh' : '34vh',
      // what the network costs the person to know, under the code
      /* and under a Cashu request, when payments by message that could be refused are stopped here (`recvRunNote`) */
      recvNote: onchain ? this.ocReceiveNote() : cashu ? this.recvRunNote(usdIn ? 'usd' : 'sat') : '',
      recvNoteShown: onchain || (cashu && !!this.recvRunNote(usdIn ? 'usd' : 'sat')),
      recvNoteInk: 'rgba(var(--ink-rgb),.55)',
      /* With no route, what this phone is holding and has not settled, at
       * half its cap and at the cap (26j-till-caps.js), in the app's amber
       * notice (the box with the warning sign). */
      recvAmber: tillNote,
      recvAmberShown: !!tillNote,
      /* No network to pick offline: Cashu is the only one this phone can offer
       * by itself, so the chooser says why rather than listing two rails that
       * cannot be made. */
      pickNetwork: () => {
        if (this.offlineNow()) { this.offlineNo('Choosing a network'); return; }
        this.chooseRail(onchain ? 'ON-CHAIN' : cashu ? 'CASHU' : 'LIGHTNING',
          rail => this.setState({ recvRail: rail }));
      },
      // the pill goes grey with it, so it does not look tappable
      networkPillDim: this.offlineNow() ? '0.45' : '1',
      openNote: () => this.editSendNote(),
      shareQr,
      closeToHome: () => this.closeReceive(),
      // tap to pay: a payer's phone connected, and this is the code it shows
      tapCodeShown: sc === 'confirm' && !!s.tapShownCode && !s.tapCardOff,
      tapShownCode: s.tapShownCode || '',
      hideTapCode: () => this.tapDropPayer(),
      /* TAP, and this time it does something.
       *
       * There was no button here for a day. That was right while the payer was
       * the phone on the air: this screen was already listening, so a button
       * would have explained itself and nothing else, and a control nobody
       * presses is only in the way.
       *
       * The roles are the other way round now (TapLink.swift). This phone is
       * the one that advertises, and a receive screen that did it by itself
       * would be a till standing on the air for as long as it was open. So the
       * press is the arming, and nothing goes out without it.
       *
       * It lights up while it is on the air, and goes back to plain once a
       * payer is found — pressing it again then is the next customer, which
       * the bridge answers with a fresh service UUID and fresh keys. */
      tapArm: () => this.tapArm(),
      /* On the air, and saying so over the code somebody was about to scan.
       *
       * A QR and an orange card cannot both be the instruction. Once TAP is
       * pressed the instruction is "hold your phone here", so the card covers
       * the code until a payer arrives — and then the same card becomes the
       * four digits, which is the next thing to look at.
       * The X lifts it and the QR is back, ready to be scanned instead. */
      // (and never over a radio that is off or refused: HOLD A PHONE HERE would be untrue, red team 2026-11-20, L-B)
      tapArmedShown: sc === 'confirm' && !!s.tapArmed && !s.tapShownCode && !s.tapCardOff
        && ['off', 'denied', 'unsupported'].indexOf(s.tapRecvStage) < 0,
      /* What it is actually doing. It said HOLD A PHONE HERE whatever was
       * happening underneath, including when the radio had been refused and
       * the phone was not on the air at all (26d-tap.js). */
      tapArmedHint: s.tapRecvStage === 'connecting' ? 'CONNECTING\u2026'
        : s.tapNotYet ? String(s.tapNotYet).toUpperCase()
        : 'HOLD A PHONE HERE',
      /* The card's X, as CONNECT TO PAY's (26e-loaders.js `ctpParts`: black, the accent's cross, in the corner): the keeper, 2026-11-27.
       * It lifts the card and the QR is back, to be scanned instead; the phone stays on the air, as TAP pressed with the card up
       * (26d-tap.js `tapArm`), and the waves bring the card back. */
      hideTapCard: () => {
        console.log('[foxy] tap: TAP HERE put away by its X; the phone stays on the air');
        this.setState({ tapCardOff: true });
      },
      /* The label never changes. It is TAP, the way SCAN is SCAN — a button
        * that renames itself is a button somebody has to read twice. What says this phone is on the air is the accent, which
        * it shares with the card over the QR, and the card itself. */
      /* Greyed with the radio off, denied or missing: pressing it then says
       * "Enable Bluetooth to use tap to pay.". */
      tapArmBg: ['off', 'denied', 'unsupported'].indexOf(s.tapRecvStage) >= 0 ? 'rgba(var(--ink-rgb),.18)'
        : s.tapArmed ? 'var(--acc)' : 'var(--ink)',
      tapArmInk: ['off', 'denied', 'unsupported'].indexOf(s.tapRecvStage) >= 0 ? 'rgba(var(--ink-rgb),.45)'
        : '#050505',
      /* CARD: paid by a card that holds ecash, its PIN typed on this phone
       * (26f-flashcard.js). The button is where TAP was; TAP is the emblem in
       * the middle of the QR. */
      cardPay: () => this.payByCard(),
      scanToReceive: () => this.scanTokenToReceive(),
    // and in the till, its tip buttons under the amount where it offers tips (26p-till-tips.js, `tillTipVals`)
    }, this.tillTipVals ? this.tillTipVals(sc) : { tipRowShown: false, tipAddShown: false, tipAdd: () => {}, tipChips: [], tipLine: '' });
  }

  /* paid: the confirmation after money moves. A Lightning send ends here. */
  /** @param {RenderContext} c */
  renderPaid(c) {
    const c0 = c;
    const s0 = c0.s;
    /* The sats figure: what the screen was told arrived or left (`paidAmount`, in sats where `paidUnit` is sats), and the
     * keypad's figure (`c.sats`, from the typed amount at the price) only where nothing was said. The keypad's figure is
     * nothing on a screen reached with no amount typed: money put on a card at the tap after the one that was cut short
     * (26f-flashcard.js `fcWriteDone`) came up as ON THE CARD $0.00 for ₿3,254 (2026-11-01). */
    const told = (s0.paidUnit === 'sat' && s0.paidAmount !== null && s0.paidAmount !== undefined && s0.paidAmount !== '' && Number.isFinite(Number(s0.paidAmount)))
      ? Math.max(0, Math.round(Number(s0.paidAmount))) : null;
    c = told !== null ? Object.assign({}, c0, { sats: told }) : c0;
    const { s, sc, sats } = c;
    /* Dollars arrived (or left): the figure in cents, as it is, with no sats
     * under it and no coins, and the words name the dollar balance. */
    const usdPaid = s.paidUnit === 'usd';
    const two = !!(this.twoUnitsOn && this.twoUnitsOn());
    if (usdPaid) {
      const cents = Math.round(Number(s.paidAmount) || 0);
      const fee = s.payOut ? Math.round(Number(this._lastPay && this._lastPay.fee) || 0) : 0;
      const out = Object.assign(this.renderPaidBase(c), {
        paidHeadline: this.unitFigure(cents + fee, 'usd'),
        paidHeadlineSub: '',
        paidBreakdown: !!s.payOut && fee > 0,
        paidSentAmt: this.unitFigure(cents, 'usd'),
        paidFeeAmt: this.unitFigure(fee, 'usd'),
        // (a screen that names its own place, `paidPlace`: a card's TRANSFER, NOW AT the new mint)
        paidAddedTo: s.paidPlace ? s.paidPlace.to : s.payOut ? this.paidTargetLabel() : 'DOLLARS',
        paidStack: '',
      });
      /* Dollars a dollar card paid for sats this phone asked (26f-flashcard.js, `fcOtherUnit`). To be swapped into bitcoin
       * (`paidConvert`, holding bitcoin alone): the sats asked are the headline, the dollars that came under them with whose
       * price it was and how old, and where they go: dollars now, bitcoin once swapped. Kept as dollars (holding both): the
       * dollars are the headline, and the line under them says that is what was paid. */
      const askedSats = Math.round(Number(s.paidAskedSats) || 0);
      if (!s.payOut && askedSats > 0) {
        if (s.paidConvert) {
          const words = this.priceAgeWords ? this.priceAgeWords(Number(s.paidAskAgeMs) || 0) : '';
          out.paidHeadline = this.unitFigure(askedSats, 'sat');
          out.paidHeadlineSub = this.unitFigure(cents, 'usd')
            + (words ? ' \u00b7 ' + (s.paidAskOwn ? 'THIS PHONE\u2019S PRICE ' : 'THEIR PRICE ') + words : '');
          out.paidAddedTo = 'DOLLARS, THEN BITCOIN';
        } else {
          out.paidHeadlineSub = 'Paid in dollars: ' + this.unitFigure(cents, 'usd') + ' for ' + this.unitFigure(askedSats, 'sat');
        }
      }
      return this.renderPaidRest(c, out);
    }
    const base = this.renderPaidBase(c);
    // bitcoin at a mint with two balances is named as the balance it went into
    if (two && !s.payOut && !s.paidPlace) base.paidAddedTo = 'BITCOIN';
    /* Sats paid for dollars this phone asked for, to be swapped into
     * dollars (`paidConvert`): the dollars asked are the headline, the sats
     * that came under them, with how old the payer's price was, and where
     * they go: bitcoin now, dollars once swapped. A payment agreed in dollars
     * that stays bitcoin is shown as it always was. */
    const asked = Math.round(Number(s.paidAsked) || 0);
    if (two && !s.payOut && asked > 0 && s.paidConvert) {
      const words = this.priceAgeWords ? this.priceAgeWords(Number(s.paidAskAgeMs) || 0) : '';
      base.paidHeadline = this.unitFigure(asked, 'usd');
      // whose price: the payer's, over a tap; this phone's own, for a card (`askOwn`)
      base.paidHeadlineSub = '\u20bf ' + this.group(sats) + (words ? ' \u00b7 ' + (s.paidAskOwn ? 'THIS PHONE\u2019S PRICE ' : 'THEIR PRICE ') + words : '');
      base.paidAddedTo = 'BITCOIN, THEN DOLLARS';
    }
    return this.renderPaidRest(c, base);
  }

  /* RECEIVED (the keeper's 2026-11-06 design, 1h): where every receive comes to rest once its flash has played, on green, with the
   * amount at 76px, the black circle with the green tick, and DONE. A payment out keeps the screen it had (`isPaidOut`). What the
   * screen said beside the headline is kept, in lines under the amount: the line under the headline (`paidHeadlineSub`: the other
   * currency, the price it was worked out at) and where the money went (`paidAddedLabel` and `paidAddedTo`: ADDED TO a balance,
   * NOW AT a mint, SENT TO THE KEEPER). */
  /**
   * @param {RenderContext} c
   * @param {any} v
   */
  renderPaidRest(c, v) {
    // (nothing for any other screen: its values are as they were)
    if (!v.isPaid) return v;
    const s = c.s;
    const lines = [];
    if (v.paidHeadlineSub) lines.push({ text: String(v.paidHeadlineSub) });
    /* (one line, made of the label and the place: the label is Foxy's, and so is a balance's word, ADDED TO DOLLARS, which are put in
     * the person's language here; a place, NOW AT a mint, is shown as it is, and so is a payment out's recipient, SENT TO as typed,
     * unless it is Foxy's own FOXY CARD, the money put on a card) */
    if (v.paidAddedTo) {
      const own = !s.paidPlace && (!s.payOut || (s.paidSays === 'ON THE CARD' && s.paidTo === 'FOXY CARD'));
      const to = !own ? String(v.paidAddedTo) : ((t) => (typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(t) : t))(String(v.paidAddedTo));
      lines.push({ text: (v.paidAddedLabel ? ((t) => (typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(t) : t))(v.paidAddedLabel) + ' ' : '') + to });
    }
    const fig = String(v.paidHeadline || '');
    return Object.assign(v, {
      isPaidIn: !!v.isPaid && !s.payOut,
      isPaidOut: !!v.isPaid && !!s.payOut,
      paidRestTitle: s.paidSays || 'RECEIVED',
      paidRestLines: lines,
      // 76px for a figure of seven characters and fewer, as the design's; a longer one is made smaller to stay on one line
      paidRestSize: fig.length <= 7 ? '76px' : Math.max(36, Math.floor(76 * 7 / fig.length)) + 'px',
      // (dark as it goes, as the screen it replaced did)
      paidRestBg: (s.recv && s.recv.live) === 'out' ? '#050505' : 'linear-gradient(180deg,#5FD58C 0%,#1FAF5A 55%,#138A44 100%)',
      paidRestDone: (s.paidPlace && s.paidPlace.dismiss) || 'DONE',
    }, this.paidBulkVals ? this.paidBulkVals(s) : {});
  }

  /* The bulk RECEIVED (the keeper's 2026-11-06 design): two or more receives in one opening of Foxy (`paidBulk`, 15-paid-wake-keyboard.js)
   * on the same green screen, its flash played once: RECEIVED, their total, a row each, DISMISS and SEE HISTORY. */
  /** @param {any} s */
  paidBulkVals(s) {
    /* Only the screen's own list: one whose rows hold the payment it shows (`paidHash`), on a RECEIVED with no words or button of
     * its own. A RECEIVED raised over it by another way (the receive screen's own invoice, a card's CARD MOVED) is that one. */
    const own = String(s.paidHash || '');
    const rows = !s.payOut && !s.paidSays && !(s.paidPlace && s.paidPlace.dismiss) && Array.isArray(s.paidBulk) && s.paidBulk.length >= 2
      && s.paidBulk.some((r) => !!r && String(r.hash || '') === own) ? s.paidBulk : null;
    if (!rows) return { isPaidBulk: false, paidSingle: true, paidBulkRows: [] };
    const total = this.paidBulkTotal(rows);
    const fig = String(total.main);
    return {
      isPaidBulk: true, paidSingle: false,
      paidHeadline: total.main,
      paidRestTitle: 'RECEIVED',
      paidRestLines: total.sub ? [{ text: total.sub }] : [],
      paidRestSize: fig.length <= 7 ? '76px' : Math.max(36, Math.floor(76 * 7 / fig.length)) + 'px',
      paidRestDone: 'DISMISS',
      paidBulkRows: this.paidBulkRows(rows),
    };
  }

  /* Their total: in the one unit they share, or in dollars at this phone's price where both came; both figures with no price. */
  /** @param {any[]} rows */
  paidBulkTotal(rows) {
    let sats = 0, cents = 0;
    rows.forEach((r) => { if (r.unit === 'usd') cents += Number(r.amount) || 0; else sats += Number(r.amount) || 0; });
    if (!cents) { const m = this.money(sats); return { main: m.main, sub: m.sub }; }
    if (!sats) return { main: this.unitFigure(cents, 'usd'), sub: '' };
    const m = this.money(sats);
    if (m.usd != null && isFinite(m.usd)) return { main: '$ ' + this.usd(m.usd + cents / 100), sub: this.unitFigure(cents, 'usd') + ' + ' + m.sub };
    return { main: this.unitFigure(cents, 'usd') + ' + ' + this.unitFigure(sats, 'sat'), sub: '' };
  }

  /* The rows, newest first: the amount in its unit (bitcoin with its dollars first and the sats under, as the single screen
   * shows it), when, the mint, and the payer's name or the note. */
  /** @param {any[]} rows */
  paidBulkRows(rows) {
    const now = new Date();
    return rows.slice().sort((x, y) => (Number(y.atMs) || 0) - (Number(x.atMs) || 0)).map((r, i) => {
      const m = r.unit === 'usd' ? { main: this.unitFigure(r.amount, 'usd'), sub: '' } : this.money(r.amount);
      // and, for one to be swapped into the other unit, where it goes next (`paidRowOf`)
      const sub = [m.sub || '', r.then || ''].filter(Boolean).join(' \u00b7 ');
      return {
        key: String(r.hash || i), amt: m.main, sub: sub, subOn: !!sub,
        time: this.paidBulkWhen(Number(r.atMs) || Date.now(), now),
        mint: String(r.mint || ''), who: String(r.who || ''), whoOn: !!r.who,
      };
    });
  }

  /* When, as history says it: "2:14 PM" today, "Yesterday 9:03 AM", and the date before that (16-history-lists.js `txClock`, `txDay`). */
  /**
   * @param {number} at
   * @param {Date} now
   */
  paidBulkWhen(at, now) {
    const d = new Date(at);
    if (d.toDateString() === now.toDateString()) return this.txClock(d);
    if (d.toDateString() === new Date(now.getTime() - 86400000).toDateString()) return 'Yesterday ' + this.txClock(d);
    return this.txDay(d, now) + ' ' + this.txClock(d);
  }

  /** @param {RenderContext} c */
  renderPaidBase(c) {
    const { s, sc, sats } = c;
    return {
      isPaid: sc === 'paid',
      /* Outgoing shows what left the wallet; incoming shows what arrived.
       *
       * This screen is the one a Lightning send lands on — "WITHDRAWAL SENT" —
       * and it showed the amount while the balance fell by amount plus fee. */
      paidHeadline: this.money(sats + (s.payOut ? (this._lastFee || 0) : 0)).main,
      paidHeadlineSub: this.money(sats + (s.payOut ? (this._lastFee || 0) : 0)).sub,
      /* What the total is made of. Only outgoing, and only when there is a
       * fee — "SENT 102 / FEE 0" says nothing the headline did not. */
      paidBreakdown: !!s.payOut && (this._lastFee || 0) > 0,
      paidSentAmt: this.money(sats).main,
      paidFeeAmt: this.money(this._lastFee || 0).main,
      /* A screen that names its own place line and button (`paidPlace`: a card's TRANSFER, NOW AT the new mint and DONE,
       * 26f-flashcard.js `fcMovedScreen`) has them in place of what the money's own unit would have said. */
      paidAddedTo: s.paidPlace ? s.paidPlace.to : s.payOut ? this.paidTargetLabel()
        : (s.asset === 'BITCOIN' ? 'Bitcoin Balance' : 'Cash Balance'),
      paidStack: this.fitStack(H => this.satsStack(sats, s.recv && s.recv.live, H)),
      paidBolts: this.boltField((s.recv && s.recv.live) === 'in'),
      paidBoltFlash: (s.recv && s.recv.live) === 'in' ? 'boltFlash 1s cubic-bezier(.3,0,.5,1) both' : 'none',
      paidChromeAnim: (s.recv && s.recv.live) === 'out' ? 'chromeOut .23s cubic-bezier(.4,0,.7,.4) 60ms both' : 'none',
      paidBg: (s.recv && s.recv.live) === 'out' ? '#050505'
        : (s.recvResolved ? "var(--acc)" : 'var(--bg)'),
      paidGrid: ((s.recv && s.recv.live) === 'out') ? 'rgba(var(--ink-rgb),.05)' : (s.recvResolved ? 'transparent' : 'rgba(var(--ink-rgb),.05)'),
      paidInk: s.recvResolved ? '#050505' : 'var(--ink)',
      paidInkDim: s.recvResolved ? 'rgba(5,5,5,.5)' : 'rgba(var(--ink-rgb),.5)',
      paidBadgeBg: s.recvResolved ? '#050505' : 'var(--acc)',
      paidTitle: s.paidSays || (s.payOut ? 'WITHDRAWAL SENT' : 'PAYMENT RECEIVED'),
      paidAddedLabel: s.paidPlace ? s.paidPlace.label : s.payOut ? 'SENT TO' : 'ADDED TO',
      // the button under it
      paidDismissLabel: (s.paidPlace && s.paidPlace.dismiss) || 'DISMISS',
      paidBadgeTick: s.recvResolved ? 'var(--acc)' : CTA_INK(s),
      paidLive: (s.recv && s.recv.live) !== 'gone',
      dismissPaid: () => this.paidDismiss(false),
      // (the till, after a card's payment: CHECK BALANCE and GET CHANGE beside DISMISS, 26zz-till-card.js)
      paidCardOn: !!(this.fcTillCardOn && this.fcTillCardOn(s)),
      paidCardBalance: () => this.fcTillBalance(),
      paidCardChange: () => this.fcTillChange(),
      // (never at a cashier's till: GET CHANGE takes the card's money through this phone's own balance, `fcTillChangeOn`)
      paidCardChangeOn: !!(this.fcTillChangeOn && this.fcTillChangeOn()),
      paidCardChangeDisplay: (this.fcTillChangeOn && !this.fcTillChangeOn()) ? 'none' : 'flex',
      paidCardBalanceLabel: 'CHECK BALANCE',
      paidCardChangeLabel: 'GET CHANGE',
      // (lit, in the same pulse as PICKUP MONEY's, where this payment left the card's drawer short, `fcTillChangeGlow`)
      paidCardChangeAnim: (this.fcTillCardOn && this.fcTillCardOn(s) && this.fcTillChangeGlow && this.fcTillChangeGlow()) ? 'receivePulse 2.4s ease-in-out infinite' : 'none',
      // (and PICKUP MONEY, for a card with a printed code: the till looks in its mailbox only when its holder asks)
      paidPickupOn: !!(this.fcTillPickupOn && this.fcTillPickupOn(s)),
      paidPickup: () => this.fcTillPickupFromPaid(),
      paidPickupLabel: 'PICKUP MONEY',
      // (lit where the card's read in the payment's tap said it is owed change only its PIN puts on, `fcTillChangeWaits`)
      paidPickupAnim: (this.fcTillPickupOn && this.fcTillPickupOn(s) && this.fcTillChangeWaits && this.fcTillChangeWaits()) ? 'receivePulse 2.4s ease-in-out infinite' : 'none',
      // the bulk RECEIVED's SEE HISTORY: DISMISS, and HISTORY over where it went, so back from HISTORY is there
      paidSeeHistory: () => this.paidDismiss(true),
    };
  }

  /* DONE / DISMISS on PAID; `history`: then HISTORY over the screen it went to (the bulk RECEIVED's SEE HISTORY). */
  /** @param {boolean} history */
  paidDismiss(history) {
    // a second tap while the first is on its way is the same dismissal (the button is drawn until the screen goes)
    if (this.paidDismissingNow()) return;
    // nothing more joins a screen on its way out, and nothing new is raised to be swept off with it (`announcePayment`)
    this._paidOpenAt = 0;
    this._paidDismissing = Date.now();
    this.setState(p => ({ recv: Object.assign({}, p.recv, { live: 'out' }) }));
    const lane = this.state.paidUnit === 'usd' ? 'usd' : 'btc';
    setTimeout(() => {
      try {
        // counts to whatever the wallet holds now, in either direction, on the pill it landed on
        this.settleAnimate(lane);
        // back to whatever the confirmation interrupted, when it interrupted
        // something. Cleared either way so it cannot leak into the next one.
        const back = this._returnTo;
        this._returnTo = null;
        if (back) {
          setTimeout(() => this.setState({ screen: back.screen, stack: back.stack }), 0);
        }
        this.paidDismissed();
        /* A payment begun on the card's screen (the stack under the confirmation holds it) ends back on the card's screen, not
         * home: the design's rule. The card is not read again for it, so what came off it for the payment (26f-flashcard.js,
         * `fcOutPay` keeps `_fcPaidOff`) is stepped off the figure shown; the change the card is owed is its own flow's. */
        const fc = this.state.fc;
        const off = this._fcPaidOff;
        this._fcPaidOff = null;
        const toCard = !!fc && (this.state.stack || []).indexOf('flashcard') >= 0 && (!off || off.key === fc.key);
        const fcNext = (toCard && off && off.off > 0) ? Object.assign({}, fc, {
          balance: fc.unit === off.unit ? Math.max(0, (Number(fc.balance) || 0) - off.off) : fc.balance,
          bal: fc.bal ? Object.assign({}, fc.bal, { [off.unit]: Math.max(0, (Number(fc.bal[off.unit]) || 0) - off.off) }) : fc.bal,
        }) : fc;
        this.setState(Object.assign({ screen: toCard ? 'flashcard' : 'home', fc: fcNext, stack: [], amount: '', asset: '', network: '', unit: 'USD', payOut: false, paidSays: '', paidPlace: null, paidUnit: '', paidAmount: null, paidAsked: 0, paidAskedSats: 0, paidAskOwn: false, paidAskAgeMs: 0, paidConvert: false, paidRow: null, paidBulk: null, recv: Object.assign({}, this.state.recv, { live: 'gone' }) },
          // in the till, its SET AMOUNT for the next customer (26m-till.js, `homeState`)
          // (a card set up from a request of the till's, the keeper 2026-12-03: that request again, where it is still to be paid, `fcTillReqBack`)
          toCard || !this.state.till ? {} : ((this.fcTillReqBack && this.fcTillReqBack()) || this.homeState())));
        // (after the screen it interrupted is put back, above)
        if (history) setTimeout(() => this.setState(p => ({ screen: 'history', stack: p.stack.concat([p.screen]), histCid: null })), 0);
      } finally {
        // (after the screens above are set: an arrival from now on is raised over where DISMISS went; and whatever failed above)
        setTimeout(() => { this._paidDismissing = 0; }, 0);
      }
    }, 450);
  }

  /* Whether a DISMISS is on its way (`paidDismiss`). Honoured for 2 s at most, so a dismissal that never finished does not hold
   * every later arrival back. */
  paidDismissingNow() {
    return !!this._paidDismissing && Date.now() - Number(this._paidDismissing) < 2000;
  }

  /* sendHow, sendType, sendScan: the ways to pay someone.
   *
   * There is no tap screen any more. It existed to be the payer's arming
   * gesture, and the payer no longer arms anything: this phone listens from
   * home and from here, and the merchant's press is what puts a payment on the
   * air (TapLink.swift). */
  /** @param {RenderContext} c */
  renderSend(c) {
    const { s, sc, emailOk } = c;
    /* Offline, two of these four cannot work and the other two can.
     *
     * TYPE and CONTACTS both end in a Lightning address, which has to be
     * resolved and then paid — network, twice over. SCAN and PASTE can carry a
     * Cashu payment request, which a phone with the right pieces already held
     * can answer without asking the mint anything (19-bill-split.js), so they
     * stay live. MAKE ECASH is the same send and stays live too.
     *
     * Greyed rather than hidden: a control that disappears leaves somebody
     * hunting for a feature they used yesterday, and the row of four is a shape
     * people learn. Dimmed, still tappable, and it says why. */
    const off = this.offlineNow();
    /* Paying from a card (SEND on the card's own screen, 26f-flashcard.js `fcOutOpen`): the same screen and camera, with the
     * card's WITHDRAW at the top of the rows, and SEND ECASH and FOXY CARD gone (neither is a payment from the card).
     * PASTE, CONTACTS and TYPE read what they read as ever; what they lead to is paid from the card (`fcOutNext`). */
    const cardOut = !!(this.fcOutMode && this.fcOutMode());
    /* SEND ALL's mode (26zc-send-all.js): the same screen, FOXY CARD hidden (it is not a destination yet), and what each way
     * leads to is a destination for everything ticked, never an amount. */
    const sa = !!s.saOn && !cardOut;
    return {
      isSendHow: sc === 'sendHow', isSendType: sc === 'sendType', isSendScan: sc === 'sendScan',
      clWdOn: cardOut,
      // (SEND ALL's own title and line: where everything ticked goes)
      sendHowTitle: sa ? 'SEND ALL TO' : 'SEND MONEY',
      sendHowLine: !sa ? 'Scan a QR or select another way.' : s.saKind === 'onchain' ? 'Scan or paste the bitcoin address.'
        : s.saKind === 'cid' ? 'Scan or paste the Ecash ID.' : 'Scan or paste the invoice or Lightning address.',
      // (in SEND ALL's mode the screen only reads: what it reads for was chosen on its own rows, 26zc-send-all.js)
      clEcashOn: !cardOut && !sa,
      goWithdraw: () => this.fcOutWithdraw(),
      pickType: () => {
        if (off) { this.offlineNo('Typing an address'); return; }
        this.setState(p => ({
          screen: 'sendType', stack: p.stack.concat([p.screen]), flow: 'send',
          asset: 'DOLLARS', recipientKind: 'email', unit: 'USD', amount: '',
        }));
      },
      // through the phone, iOS's "Allow Paste" each time (09-melt-paste-switch.js `pasteRead`)
      pickPaste: () => this.pasteRead((t) => this.acceptTarget(t), 'Use scan.'),
      camOn: !!s.camOk, camOff: !s.camOk,
      scanHint: !s.camOk ? 'CAMERA IS OFF' : (s.scanWhy || 'HOLD STEADY'),
      /* The viewfinder is not a button.
       *
       * It holds a live camera that reads codes on its own — tapping it used
       * to open the full-screen scanner on top, which froze the preview
       * underneath and did nothing the preview was not already doing. Its
       * twin on the scan screen was disarmed earlier; this is the one on the
       * send screen. */
      howTap: () => {},
      scanTap: () => {},
      emailDraft: s.emailDraft || '',
      onEmail: e => this.setState({ emailDraft: e.target.value }),
      /* PASTE beside the box (the keeper, 2026-12-03: no system Paste in the page): the clipboard read through the phone, where
       * iOS asks Allow Paste (09-melt-paste-switch.js `pasteRead`), into the box as if typed. */
      emailNoText: !String(s.emailDraft || '').length,
      emailPaste: () => this.pasteRead((t) => this.setState({ emailDraft: String(t).trim() })),
      emailPasteInk: CTA_INK(s),
      // a disabled CTA goes grey rather than a dimmed accent
      emailActSh: emailOk ? 'inset 0 2px 0 rgba(255,255,255,.4),inset 0 -2px 0 rgba(0,0,0,.16),0 5px 12px rgba(var(--acc-rgb),.3)' : 'none',
      emailSh: emailOk ? 'inset 0 2px 0 rgba(255,255,255,.4),inset 0 -4px 0 rgba(0,0,0,.16),0 12px 24px rgba(var(--acc-rgb),.34)' : 'none',
      emailAnim: emailOk ? 'shineLoop 3.4s cubic-bezier(.32,0,.28,1) 3s infinite' : 'none',
      emailBg: emailOk ? 'var(--acc)' : 'rgba(var(--ink-rgb),.14)',
      emailInk: emailOk ? CTA_INK(s) : 'rgba(var(--ink-rgb),.4)',
      emailNext: () => { if (emailOk && sa) { this.saAccept(String(s.emailDraft || '').trim()); return; } if (emailOk) this.setState(p => ({ screen: 'amount', stack: p.stack.concat([p.screen]), recipient: (p.emailDraft || '').trim() })); },
      // TYPE, CONTACTS and PASTE are always on this screen. The markup still
      // asks, so the flags stay; what it asked — clHide over the fork's hide-*
      // props, which nothing here sets — is gone (finding 19).
      clTypeOn: true, clContactsOn: !sa, clPasteOn: true,
      // and offline the two that need a network are dimmed, not removed
      clTypeDim: off ? '0.38' : '1',
      clContactsDim: off ? '0.38' : '1',
      /* FOXY CARD, last: money onto a card held to this phone (26f-flashcard.js, `fcSendCard`). The card is written to
       * through the mint, so it is dimmed offline too, and says why when pressed. */
      clCardOn: !cardOut && !sa,
      clCardDim: off ? '0.38' : '1',
      goSendCard: () => this.fcSendCard(),
      /* BANK ACCOUNT, under it: the balance to an exchange the person uses, for dollars (26q-bank.js). Lightning, so dimmed
       * offline and said why; not from a card, whose rows are the card's. */
      clBankOn: !cardOut && !sa,
      clBankDim: off ? '0.38' : '1',
      goBank: () => this.bankStart(),
      goMakeEcash: () => (sa ? null : this.setState(p => ({
        screen: 'amount', stack: p.stack.concat([p.screen]),
        flow: 'send', tokenMode: true, asset: 'BITCOIN',
        // dollars, like receive's pad; the toggle swaps to sats
        amount: '', unit: 'USD', recipient: '', recipientKind: '',
        note: '', noteDraft: '',
      }))),
    };
  }

  /* sendDone: the sending overlay and what it settles into. */
  /** @param {RenderContext} c */
  renderSent(c) {
    const { s, sc, sats } = c;
    const sendPhase = s.sendPhase || 'in';
    /* At a mint with two balances the screen says which paid: FROM DOLLARS or
     * FROM BITCOIN. Dollars that paid are shown as dollars, the fee in them,
     * and what the payee was paid in sats under it: that is the conversion. */
    const two = !!(this.twoUnitsOn && this.twoUnitsOn());
    const paying = this._paying || null;
    const lastPay = this._lastPay || null;
    const unitOut = (lastPay && lastPay.unit) || (paying && paying.unit) || 'sat';
    const usdOut = two && unitOut === 'usd';
    const usdVals = !usdOut ? {} : (() => {
      const done = !!lastPay;
      const amount = done ? Math.round(Number(lastPay.amount) || 0) : Math.round(Number(paying && paying.amount) || 0);
      const fee = done ? Math.round(Number(lastPay.fee) || 0) : Math.round(Number(paying && paying.fee) || 0);
      const asked = Math.round(Number((lastPay && lastPay.asked) || (paying && paying.asked)) || 0);
      return {
        sentHeadline: this.unitFigure(amount + fee, 'usd'),
        sentHeadlineSub: asked ? '\u20bf ' + this.group(asked) + ' delivered' : '',
        sentBreakdown: fee > 0,
        sentSentAmt: this.unitFigure(amount, 'usd'),
        sentFeeAmt: this.unitFigure(fee, 'usd'),
        sentStack: '',
      };
    })();
    return Object.assign(this.renderSentBase(c), {
      // (not from a card: FROM BITCOIN would name this phone's balance, which did not pay)
      sentFromShown: two && sc === 'sendDone' && (sendPhase === 'done' || sendPhase === 'settled') && !(this.cardSendNow && this.cardSendNow()),
      sentFrom: ((t) => (typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(t) : t))('FROM ' + this.unitWord(unitOut)),
    }, usdVals);
  }

  /* Is this payment waiting behind some other job's request, on the wallet's proof lock? The holder named something that is
   * not a send: a send with the lock is the payment itself, and what it waits for is the mint or the other phone. */
  sendBehindOther() {
    const W = window.FoxyWallet;
    const holder = W && W.proofLockHolder && W.proofLockHolder();
    return !!holder && !/^(sendToken|pay|payLnurl)$/.test(String(holder.what || ''));
  }

  /** @param {RenderContext} c */
  renderSentBase(c) {
    const { s, sc, sats } = c;
    const sendPhase = s.sendPhase || 'in';
    return {
      isSendDone: sc === 'sendDone',
      // eight seconds in and still sending: say so, and offer the way off
      sendSlowShown: sc === 'sendDone' && !!s.sendSlow && (sendPhase === 'in'),
      /* What it is waiting for. Behind another job's request to the mint (the lock is held by something that is not this
       * payment) it says so, rather than blaming a phone that has not been asked yet. */
      sendSlowText: this.sendBehindOther() ? 'Still waiting for an earlier request to the mint to finish.'
        : 'Still waiting for their phone to answer.',
      sendStopWaiting: () => {
        /* Still behind something else — the change top-up, usually — means
         * the payment has not begun, and it is dropped rather than made later
         * (`giveUpWaiting`). One already with the mint or the other phone
         * cannot be taken back, and is left to finish. */
        const W = window.FoxyWallet;
        const holder = W && W.proofLockHolder && W.proofLockHolder();
        const notBegun = !!holder && !/^(sendToken|pay|payLnurl)$/.test(String(holder.what || ''));
        if (W && W.giveUpWaiting) W.giveUpWaiting();
        console.log(notBegun
          ? '[foxy] sending: the person stopped waiting before the payment was made; dropped'
          : '[foxy] sending: the person stopped waiting; the payment is in history, unconfirmed');
        // `sendPhase` left at 'in' kept this phone from listening for a tap
        this.setState({ screen: 'home', stack: [], sendSlow: false, sendPhase: null });
        this.toast(notBegun ? 'Stopped. The payment was not made.' : 'Still being confirmed. It is in History.', false);
      },
      sentTitle: 'PAYMENT SENT',
      sendingNow: sendPhase === 'in' || sendPhase === 'onchain',
      sentDone: sendPhase === 'done' || sendPhase === 'settled',
      onchainSending: sendPhase === 'onchain',
      etaClock: Math.floor((s.etaLeft == null ? 600 : s.etaLeft) / 60) + ':' + String((s.etaLeft == null ? 600 : s.etaLeft) % 60).padStart(2, '0'),
      copyTracking: () => {},
      // with how far it has got, when it is big enough to take a while
      pendingLabel: s.recvPending ? 'PAYMENT PENDING'
        : (Number(s.sendPct) > 0 && Number(s.sendPct) < 100 ? 'SENDING ' + Math.round(s.sendPct) + '%'
          // waiting behind the change top-up says so, not SENDING to nobody
          : (this.sendBehindChange() ? 'FINISHING CHANGE' : 'SENDING')),
      trackLabel: s.recvPending ? 'VIEW PENDING TRANSACTION' : 'COPY TRACKING INFO',
      dismissOnchain: () => (s.recvPending ? this.dismissPending() : this.dismissOnchain()),
      /* What left the wallet, not what the recipient got.
       *
       * This said "9,862 withdrawn" after a payment that moved 9,877. The
       * amount and the fee are both real, and the one worth showing on a
       * confirmation is the one the balance actually fell by. */
      /* What left the wallet, read from a key nothing else clears. */
      sentHeadline: this.money(sats + (this._lastFee || 0)).main,
      // the dollar figure, matching the received screen
      /* asset is never set on the live send path — it exists only in the
       * preview fixtures — so branching on it left this blank. */
      sentHeadlineSub: this.money(sats + (this._lastFee || 0)).sub,
      /* What the total is made of.
       *
       * The headline is what left the wallet. Someone who typed 500 and sees
       * 502 needs the other two numbers, or the difference looks like an
       * error. Hidden when the fee is zero, because 500 and 0 on two lines
       * says nothing the headline did not. */
      sentBreakdown: (this._lastFee || 0) > 0,
      sentSentAmt: this.money(sats).main,
      sentFeeAmt: this.money(this._lastFee || 0).main,
      // the money stays on screen through the strike and past it — DONE clears it
      /* (not under BANK ACCOUNT's words, once sent: they take its room, 26q-bank.js) */
      sentStack: (sendPhase === 'done' || sendPhase === 'settled') && this.bankNow && this.bankNow() ? ''
        : this.fitStack(H => this.satsStack(sats, 'in', H)),
      sentToLabel: s.recvPending ? 'DELIVERING TO'
        : (sendPhase === 'done' || sendPhase === 'settled') ? 'DELIVERED TO' : 'SENDING TO',
      // (an invoice River or Cash App made for BANK ACCOUNT is said as theirs: 26q-bank.js)
      sentTo: s.recipientKind === 'email' ? (s.recipient || '').toUpperCase()
        : (this.bankOwn && this.bankOwn()) ? this.bankOwn() : this.shortId(s.recipient || ''),
      sentBg: (sendPhase === 'done' || sendPhase === 'settled')
        ? "var(--acc)" : 'var(--bg)',
      sentGrid: (sendPhase === 'done' || sendPhase === 'settled') ? 'transparent' : 'rgba(var(--ink-rgb),.05)',
      sentInk: (sendPhase === 'done' || sendPhase === 'settled') ? '#050505' : 'var(--ink)',
      sentInkDim: (sendPhase === 'done' || sendPhase === 'settled') ? 'rgba(5,5,5,.5)' : 'rgba(var(--ink-rgb),.38)',
      sentBolts: this.boltField(sendPhase === 'done'),
      sentBoltFlash: sendPhase === 'done' ? 'boltFlash 1s cubic-bezier(.3,0,.5,1) both' : 'none',
      // dismissing the sent / pending screen: chrome lifts away, then home lands
      sentExitAnim: s.sendExit ? 'chromeOut .4s cubic-bezier(.4,0,.7,.4) both' : 'none',
      sentHome: () => {
        if (s.sendExit) return;
        this.setState({ sendExit: true });
        const lane = (this._lastPay && this._lastPay.unit === 'usd') ? 'usd' : 'btc';
        setTimeout(() => {
          this.settleAnimate(lane);
          this.setState({
            // (a payment from a card ends here too: home is out of its flow)
            screen: 'home', stack: [], amount: '', asset: '', network: '', unit: 'USD', sendFrom: '',
            flow: 'receive', recipient: '', emailDraft: '', sendPhase: null, sendExit: false,
            // and BANK ACCOUNT's payment is over (26q-bank.js)
            bank: null, bankShort: false,
          });
        }, 380);
      },
    };
  }

  /* tokenOut: a generated ecash token. */
  /** @param {RenderContext} c */
  renderToken(c) {
    const { s, sc } = c;
    const base = this.renderTokenBase(c);
    /* A dollar token: its cents, as they are, and no sats line. */
    if (s.tokenOutUnit === 'usd') {
      return Object.assign(base, {
        tokenAmount: this.unitFigure(s.tokenOutAmount, 'usd'),
        tokenAlt: '',
        tokenShowAlt: false,
        tokenFee: this.unitFigure(s.tokenOutFee || 0, 'usd'),
      });
    }
    return base;
  }

  /** @param {RenderContext} c */
  renderTokenBase(c) {
    const { s, sc } = c;
    return {
      isTokenOut: sc === 'tokenOut',
      // made to pay someone at this mint instead of by Lightning (payThisMintWithToken)
      tokenForPayee: !!s.tokenForPayee,
      tokenAmount: (() => {
        const n = s.tokenOutSats
          || ((window.FoxyWallet && window.FoxyWallet.lastToken() || {}).sats) || 0;
        return this.money(n).main;
      })(),
      tokenAlt: (() => {
        const n = s.tokenOutSats
          || ((window.FoxyWallet && window.FoxyWallet.lastToken() || {}).sats) || 0;
        return this.money(n).sub;
      })(),
      tokenShowAlt: true,
      // only when the mint actually charged for the swap
      tokenHasFee: !!s.tokenOutFee,
      tokenFee: this.money(s.tokenOutFee || 0).main,
      /* The badge in the middle of the token's code: on a still code, which
       * has the correction to spare for it, and not on one that moves
       * (TOKEN_QR, 07-history-tokens-mints.js). */
      tokenQrBadge: (() => {
        if (sc !== 'tokenOut') return true;
        const W = window.FoxyWallet;
        const tk = s.tokenOut || ((W && W.lastToken && W.lastToken() || {}).token);
        return !(tk && W && W.tokenQrAnimates && W.tokenQrAnimates(tk));
      })(),
      // falls back to what is on file, so navigating away cannot lose it
      tokenOutQr: (() => {
        /* Only on its own screen. It was drawn on every render of every
         * screen, from the last token on file — thirty times in half a
         * minute for a 3,149-character token nobody was looking at, each one
         * a code too long to make. */
        if (sc !== 'tokenOut') return '';
        const tk = s.tokenOut
          || ((window.FoxyWallet && window.FoxyWallet.lastToken() || {}).token);
        // an animated code's latest frame (syncTokenQr), so a render does not put the dense one back
        if (tk && this._tokQr && this._tokQr.token === tk && this._tokQr.src) return this._tokQr.src;
        return tk ? window.FoxyWallet.qr(tk) : '';
      })(),
      // one word: 'COPY TOKEN' is wide enough to wrap NFC onto its own row
      tokenOutCta: s.tokenCopied ? 'COPIED' : 'COPY',
      tokenOutShare: () => window.FoxyWallet.share(
        this.state.tokenOut
        || ((window.FoxyWallet && window.FoxyWallet.lastToken() || {}).token) || ''),
      tokenNote: () => this.editTokenNote(),
      tokenOutCopy: () => {
        const ok = this.copySecret(this.state.tokenOut || '');
        this.setState({ tokenCopied: ok });
        if (!ok) this.toast('Could not copy.', true);
      },
      tokenOutDone: () => {
        // SEND ALL's tokens: the next, or the end (26zc-send-all.js)
        if (this.state.saOn && this.saTokDone && ((this.state.saRun || {}).tokens || []).length) { this.saTokDone(); return; }
        const lane = this.state.tokenOutUnit === 'usd' ? 'usd' : 'btc';
        window.FoxyWallet.clearLastToken();
        this.setState({ screen: 'home', stack: [], tokenOut: '', tokenCopied: false, tokenForPayee: false, tokenOutUnit: '' });
        // a watch not kept ends with its screen; a kept one goes on elsewhere
        setTimeout(() => this.claimWatchTick(), 0);
        this.settleAnimate(lane);
      },
    };
  }

  /* reqOffer: a scanned payment request, on the same shell a Lightning send
   * is confirmed on (confirmSpec). Foxy delivers it where
   * the request asks — its phone over Tor, or Nostr — or makes a token to
   * show when it names nowhere Foxy can reach (07-request-delivery.js). */
  /* THEIR BITCOIN PRICE, for a receiver with no route.
   *
   * It was a card, and a card is for something that went wrong. This is a
   * person looking at two figures and deciding — which is exactly what the
   * confirmation shell is for, and what every other decision about money in
   * Foxy uses.
   *
   * The order is: what is being offered, then the price behind it,
   * then how that price compares with the last one this phone saw, then the
   * question. The comparison is worked out here, from what this phone knows,
   * so a payer cannot dress it up (`readQuote`).
   */
  priceSpec() {
    const q = this.state.priceQ || {};
    /* Answered, and still here.
     *
     * A yes is followed by whatever that yes set in motion — a mint quote, a
     * swap — and over Tor on a phone with no route that can take the whole 25
     * seconds before it gives up. This screen stays up for it. It used to clear
     * the figures the moment the answer went, so what the person watched for
     * those seconds was this same screen showing "AMOUNT OFFERED ₿ 0", "THE
     * PAYER'S BITCOIN PRICE OF $0" and "this phone has never seen a bitcoin
     * price" — the question they had just answered, asked again with nothing in
     * it.
     *
     * So the figures stay, and the screen says it is working. */
    const said = !!this.state.priceSaid;
    const sats = Math.round(Number(q.sats) || 0);
    const usd = Number(q.usd) || 0;
    const theirs = Math.round(Number(q.theirRate) || 0);
    const pct = (q.differsPct == null) ? null : Number(q.differsPct);
    /* How old each price is, where it is more than a few minutes: theirs,
     * which the amount is worked out from, and this phone's, which it is
     * weighed against. A fresh price says nothing, as on home. */
    const ageOf = (ms) => (this.priceAgeWords && ms != null ? this.priceAgeWords(Number(ms)) : '');
    const theirWords = ageOf(q.theirAgeMs);
    const myWords = Number(q.myRateAgeMs) > 0 ? ageOf(q.myRateAgeMs) : '';
    // sats for this phone's request in dollars, swapped into dollars here afterwards (`convertOnReturn`)
    const forUsd = q.forUnit === 'usd';
    /* A receiver online is being paid by a payer that is not, at the payer's
     * price: the price has not changed since it was last online, it is just
     * not this phone's, and the swap into dollars follows at once. */
    const online = forUsd && !!this.offlineNow && !this.offlineNow();
    /* Under a tenth of a percent is the same price as far as anybody reading
     * this is concerned, and "0.0% higher" reads as a warning about nothing. */
    const near = pct != null && Math.abs(pct) < 0.1;
    /* The copy, the same screen from either side.
     *
     * What it says, in order: that the price has moved since this phone was
     * last online, what it is now, by how much it moved, and what that does to
     * the sats — which is the part a person can weigh. A dollar amount at a
     * higher price is fewer sats and at a lower one is more, whichever way the
     * money is going, so the direction is the opposite of the difference.
     *
     * The amount stays at the top. It is not in the copy, and it is what is
     * being agreed to. */
    const paying = q.side === 'pay';
    const verb = paying ? 'pay' : 'receive';
    const doing = paying ? 'paying' : 'receiving';
    const size = pct == null ? '' : (Math.abs(pct) < 1 ? Math.abs(pct).toFixed(1) : String(Math.round(Math.abs(pct))));
    /* The layout: the price is the big figure, because
     * the price is what is being agreed; then the difference, what it does to
     * the sats, and the question, each on its own line down the middle. */
    const intro = (pct == null && q.myTooOld)
      ? 'What you ' + verb + ' is based on the Bitcoin price. The one this phone last saw is too old to compare it with.'
      : pct == null
      ? 'What you ' + verb + ' is based on the Bitcoin price. This phone has no earlier price to compare it with.'
      : online && near
      ? 'What you ' + verb + ' is based on their Bitcoin price, which is the same as the one this phone sees now.'
      : online
      ? 'What you ' + verb + ' is based on their Bitcoin price, which is not the one this phone sees now.'
      : near
      ? 'What you ' + verb + ' is based on the Bitcoin price, which is the same as when you were last online.'
      : 'What you ' + verb + ' is based on the Bitcoin price, which has changed since you were last online.';
    const difference = pct == null ? '\u2014' : near ? '0%' : (pct > 0 ? '+' : '\u2212') + size + '%';
    const result = pct == null ? 'There is nothing to compare it with.'
      : near ? 'You are ' + doing + ' the same in terms of sats.'
      : 'You are ' + doing + ' ' + size + '% ' + (pct > 0 ? 'less' : 'more') + ' in terms of sats.';
    /* What their price makes of what this phone asked, at this phone's own
     * price, under the price: for a request in dollars paid in sats, which
     * crosses units (26k-price-line.js). Not on the payer's side of this
     * screen, which is sats for sats; nor with no price here to weigh by. */
    const diffLine = (!paying && pct != null && Number(q.usd) > 0 && this.priceDiffLine)
      ? this.priceDiffLine({ askUnit: 'usd', askAmount: Math.round(Number(q.usd) || 0), payUnit: 'sat',
                             askerRate: Number(q.myRate) || 0, askerAgeMs: Number(q.myRateAgeMs) || 0,
                             payerRate: theirs, payerAgeMs: q.theirAgeMs, side: 'ask' })
      : null;
    return {
      title: 'BITCOIN PRICE',
      subtitle: intro,
      diffLine: diffLine,
      // an old price is theirs to own: CURRENT is only what a price seen just now can be called
      amountLabel: theirWords ? 'THEIR BITCOIN PRICE' : 'CURRENT BITCOIN PRICE',
      amount: '$ ' + this.group(theirs),
      amountSub: '',
      // the question is the buttons; a row asking it again was one too many
      rows: (forUsd ? [this.cfRow('YOU ASKED FOR', this.unitFigure(Math.round(Number(q.usd) || 0), 'usd'))] : []).concat([
        this.cfRow('DIFFERENCE', (typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(difference) : difference)),
        this.cfRow('RESULT', (typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(result) : result)),
      ]).concat(theirWords ? [this.cfRow('THEIR PRICE SEEN', (typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(theirWords) : theirWords))] : [])
        .concat(myWords ? [this.cfRow('YOUR PRICE SEEN', (typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(myWords) : myWords))] : [])
        .concat(forUsd ? [this.cfRow('THEN', (typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(online ? 'Foxy swaps it into dollars at the mint as soon as it is in.'
          : 'Foxy swaps it into dollars at the mint as soon as you are online.') : (online ? 'Foxy swaps it into dollars at the mint as soon as it is in.'
          : 'Foxy swaps it into dollars at the mint as soon as you are online.')))] : [])
        .concat(said ? [this.cfRow('YOU AGREED TO THIS PRICE', (typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx('Working out the rest with their phone\u2026') : 'Working out the rest with their phone\u2026'))] : []),
      // answered: there is nothing left to reject, and the tap leg owns what happens next
      secondary: said ? null : { label: 'NO, CANCEL', go: () => this.priceAnswer(false) },
      close: said ? null : () => this.priceAnswer(false),
      cta: said ? 'WORKING\u2026' : 'YES, CONTINUE',
      ctaTone: 'go',
      ctaBusy: said,
      go: () => { if (!said) this.priceAnswer(true); },
    };
  }

  /* The one answer, whichever control gave it. Resolves the promise the tap
   * leg is waiting on and leaves the screen it came from. */
  priceAnswer(yes) {
    const say = this._priceSay;
    this._priceSay = null;
    /* Home only when the answer ends it. A yes is followed by a confirmation —
     * the payer's, or this phone's own — and dropping to home in between is a
     * flash of the wrong screen on the way to the right one ("it should go straight to confirmation and not show home in
     * between"). The screen the answer leads to sets itself. */
    /* The figures are kept on a yes, because this screen is still the one
     * showing while the answer is acted on (`priceSpec`). They are dropped
     * when the screen actually leaves, in `syncPriceQ`. */
    /* A receiver that says yes goes back to the screen it was asked on: the
     * invoice, with the four digits. That is what there is to look at while
     * the payer decides — whether the code on their phone is this one — and
     * WORKING… over a spinner showed neither. A payer
     * that says yes is a moment from its own confirmation and stays put. */
    const paying = !!(this.state.priceQ && this.state.priceQ.side === 'pay');
    if (yes && !paying) {
      this.setState(p => (p.stack && p.stack.length
        ? { screen: p.stack[p.stack.length - 1], stack: p.stack.slice(0, -1), priceSaid: false }
        : { priceSaid: true }));
    } else if (yes) this.setState({ priceSaid: true });
    else this.setState({ screen: 'home', stack: [], priceQ: null, priceSaid: false });
    if (typeof say === 'function') say(!!yes);
  }

  /* THEY USE ANOTHER MINT, and the only button that sends.
   *
   * This used to be a card, and agreeing to it opened the ordinary
   * confirmation, which then had to be sent — so the person agreed to a fee and
   * was then asked to agree to the payment, twice for one decision ("when they agree to the use of another mint that should be the
   * last thing they need to do").
   *
   * So it IS the confirmation. Everything it needs is already known — the
   * amount, what the receiver gets, what the crossing costs — and pressing PAY
   * moves the money and makes the payment, in that order, with nothing else to
   * press.
   */
  crossSpec() {
    const c = this.state.crossQ || {};
    const net = Math.round(Number(c.net) || 0);
    /* `fee` is null until the two mints have answered. Until then there is no
     * total to agree to, so the button says what it is doing and does nothing —
     * a button that could be pressed then would be agreeing to a number Foxy
     * has not worked out yet. */
    const known = c.fee != null && isFinite(Number(c.fee));
    const waiting = !known;
    const fee = known ? Math.max(0, Math.round(Number(c.fee))) : 0;
    const total = net + fee;
    const px = this.px();
    const d = (n) => (px ? ' (\u20bf ' + this.group(n) + ')' : '');
    const m = (n) => (px ? '$ ' + this.usd((n / 1e8) * px) : '\u20bf ' + this.group(n));
    return {
      title: 'THEY USE ANOTHER MINT',
      amountLabel: 'TOTAL PAYMENT',
      amount: waiting ? m(net) + ' + fee' : m(total),
      amountSub: (!waiting && px) ? '\u20bf ' + this.group(total) : '',
      /* The four digits of the phone this is going to, first and large, as on
       * every other confirmation a tap opens. It is the one check that the
       * money is going where the person thinks, and this screen sends it. */
      // only for a crossing a tap began, while that tap is live: a QR's crossing has no other phone (TAP-M3)
      code: (this._tapGot || this._tapKeep) ? (this.state.tapCode || '') : '',
      rows: [
        this.cfRow('RECEIVER GETS', m(net), { sub: d(net).trim() }),
        // the same FEE row, in the same words, as every payment that crosses mints or units (C16)
        this.cfRow('FEE', waiting ? (typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx('WORKING IT OUT…') : 'WORKING IT OUT…') : m(fee),
          { sub: waiting ? '' : d(fee).trim(), ink: 'var(--btc-ink)', sub2: 'You pay the mint\u2019s fees' }),
        this.cfRow('THEIR MINT', String(c.them || '').toUpperCase(), { half: true }),
        this.cfRow('PAYING FROM', String(c.mine || '').toUpperCase(), { half: true }),
      ].concat(this.peerRateRow()),
      secondary: { label: 'CANCEL', go: () => this.crossAnswer(false) },
      close: () => this.crossAnswer(false),
      cta: waiting ? 'WORKING OUT THE FEE…'
        : 'PAY ' + m(total),
      ctaTone: 'go',
      ctaBusy: waiting || !!this.state.crossBusy,
      go: () => { if (!waiting) this.crossAnswer(true); },
    };
  }

  crossAnswer(yes) {
    if (this.state.crossBusy) return;
    const say = this._crossSay;
    if (!yes) {
      this._crossSay = null;
      /* Said to the phone in hand, or it reads the leaving as a payment lost
       * in flight and offers to scan. */
      const W = window.FoxyWallet;
      if (this.state.tapCode && (this._tapGot || this._tapKeep) && W && W.tapQuote) {
        W.tapQuote(JSON.stringify({ gaveUp: 'The payer cancelled.' })).catch(() => {});
      }
      this.setState({ screen: 'home', stack: [], crossQ: null });
      if (typeof say === 'function') say(false);
      return;
    }
    /* The button stays where it is and says what it is doing: the move is a
     * real Lightning payment and takes seconds, and a screen that vanished
     * would leave the person wondering whether they had pressed it. */
    this.setState({ crossBusy: true });
    this._crossSay = null;
    if (typeof say === 'function') say(true);
  }

  /* Whose bitcoin price the dollar figures on this screen are in.
   *
   * Nothing at all when they are this phone's own, which is the normal case. A
   * phone with no route is converting at the price the phone it is tapping
   * gave it — fresher than its own and the one this payment is agreed at — and
   * that is worth saying rather than leaving somebody to wonder why the dollars
   * moved.
   */
  peerRateRow() {
    const label = this.peerRateLabel();
    if (!label) return [];
    return [this.cfRow('BITCOIN PRICE', '$ ' + this.group(Math.round(this.peerRate())),
                       { sub: 'theirs, not this phone\u2019s', ink: 'var(--btc-ink)' })];
  }

  requestSpec() {
    const s = this.state;
    const req = s.req;
    /* The open Bluetooth link is a delivery too.
     *
     * `delivery` comes from the transports the request names, and an offline
     * receiver names none — so this screen told the person it would GENERATE
     * ECASH TOKEN and that it would arrive WHEN THEY TAKE IT, while showing the
     * four-digit code of the phone it was about to be handed straight to. It
     * sends; it should say send. */
    /* A request in dollars is drawn in dollars: the cents it asks for, from
     * the dollar balance (FROM DOLLARS), the fee and the shortfall in dollars,
     * and no price anywhere. Sats held back with the mint are not why a
     * dollar payment is short, so they are not named on it. `sats` is then the cents, so the screen below is
     * the one it always was; `fig` says each figure in the request's unit. */
    const usdReq = !!(req && req.unit === 'usd');
    const amt = (req ? (req.unit === 'usd' ? Math.max(0, Math.round(Number(req.amount) || 0)) : req.sats) : 0);
    const fig = (n) => (usdReq ? { main: this.unitFigure(n, 'usd'), sub: '' } : this.money(n));
    const d = req && amt > 0
      ? (req.delivery || (req.viaTap ? { kind: 'tap' } : null)) : null;
    const onion = !!(d && d.kind === 'onion');
    const sats = req ? amt : 0;
    // the mint it is paid at, of those it names (`reqPayMint`)
    const paidAt = req ? this.reqPayMint(req) : '';
    const mint = paidAt ? String(paidAt).replace(/^https?:\/\//, '') : 'any mint';
    /* Paid by tap: the phone it goes to is the one being held against this
     * one, and the four digits are what says so. They are the thing to check
     * before sending, so they are the value of this row rather than a note
     * under it, in the accent so the eye finds them. */
    const byTap = !!(req && req.viaTap && s.tapCode);
    const W = window.FoxyWallet;
    // locked exactly when the send will be (makeTokenForRequest): a key named, and a route
    const lockedNow = !!(req && req.lockTo && !(this.offlineNow && this.offlineNow()));
    /* Judged at the mint the payment is made from, not the one this phone is on.
     *
     * The shortfall below was always this phone's own mint's, so a request at
     * another mint where the person held enough there, and less here, was
     * answered CLOSE, "More than your balance". Now: the source chosen on PAY
     * FROM (26l-pay-from.js) where there is one, and otherwise the request's
     * own mint, which is visited to pay it. Only where that mint holds too
     * little is this mint's own judged, as before, because then PAY offers to
     * move the sats here across (`makeTokenForRequest`). A source that
     * crosses was quoted on PAY FROM, whose quote is what said it covers it. */
    const src = this.pfReqSource ? this.pfReqSource(req) : null;
    const crossFee = (src && src.plan) ? Math.max(0, Math.round(Number(src.plan.feeSats) || 0)) : 0;
    /* Paid from the other balance at this mint, swapped first (26l-pay-from.js `pfSwapSource`): PAY FROM's quote said it
     * covers it, so nothing here is judged short; a SWAP row says from what, and what the swap costs. */
    const swapSrc = (src && src.swap && src.swap.e) ? src.swap : null;
    const want = paidAt;
    const judgeAt = src ? src.mint : want;
    const atHere = !judgeAt || this.requestHere({ mints: [judgeAt] });
    // what is held there in the request's unit: dollars where it asks for dollars (`reqHeldAt`)
    const thereHas = atHere || !W ? null
      : usdReq ? (W.balanceOf ? Math.round(Number(W.balanceOf('usd', judgeAt)) || 0) : null)
      : (W.balanceAt ? Math.round(Number(W.balanceAt(judgeAt)) || 0) : null);
    let lack = null;
    if (sats > 0 && W && W.sendShortfall && !(src && src.plan) && !swapSrc) {
      if (atHere || ((thereHas == null || thereHas < sats) && !src)) {
        lack = usdReq ? W.sendShortfall(sats, { unit: 'usd', locked: lockedNow }) : W.sendShortfall(sats, { locked: lockedNow });
      } else if (thereHas != null && thereHas >= sats) {
        // paid there, on a visit: what that mint charges for the pieces is known once there
        /* paid there, on a visit: what that mint charges for the pieces is known once there, unless its keysets on file
         * say it charges nothing (`piecesFreeAt`), which is said as no fee */
        const free = !!(W.piecesFreeAt && W.piecesFreeAt(judgeAt, usdReq ? 'usd' : 'sat') === true);
        lack = { short: false, need: sats, have: thereHas, fee: 0, there: true, free: free };
      } else {
        const name = this.pfName ? this.pfName(judgeAt) : judgeAt;
        lack = { short: true, need: sats, have: thereHas || 0, fee: 0, there: true,
          why: 'You hold ' + fig(thereHas || 0).main + ' at ' + name + '. This needs ' + fig(sats).main + '.' };
      }
    }
    /* Waiting on a connection that is on its way.
     *
     * A request that names somewhere to be paid, or a lock to be made, or
     * another mint, is paid over the route, and the way without one (a token
     * to show them) is a worse way for a route a few seconds off. So the
     * button says CHECKING and does nothing until Tor is up, and then reads
     * what it reads (`requestNeedsRoute`); the FEE row says the same, since
     * the lock's swap is part of it. One that needs no route, a token to show
     * or a payment over the link in hand, is not waited on. If the
     * connection does not come the button is simply what it is with none:
     * the token. */
    const held = !!(sats > 0 && this.connecting() && this.requestNeedsRoute(req));
    /* A website is reached as a mint is (FoxyBridge+Delivery.swift
     * `httpsPost`, Route.start): over Tor when Tor is up, and over the open
     * connection when the person chose it. The row said OVER TOR either way,
     * and named no host; it says which, and where. */
    const pv = (d && d.kind === 'https' && W && W.privacy) ? W.privacy() : null;
    const siteOverTor = !!(pv && pv.tor === 'up' && !pv.unprotected);
    let siteHost = '';
    if (d && d.kind === 'https') { try { siteHost = new URL(d.target).hostname; } catch (x) { siteHost = ''; } }
    const to = byTap ? s.tapCode
      : d ? (onion ? 'THEIR PHONE, OVER TOR'
             : d.kind === 'tap' ? 'THE PHONE IN YOUR HAND'
             : d.kind === 'https' ? (siteOverTor ? 'THEIR WEBSITE, OVER TOR' : 'THEIR WEBSITE') : 'THEIR NOSTR INBOX, OVER TOR')
      : (req && !req.transports.length) ? 'A TOKEN TO SHOW THEM' : 'A TOKEN YOU SEND THEM';
    /* Sats for dollars they asked for, at this phone's price, which they
     * agreed to over the tap (`tapQuoteTheirDollars`): what the sats are for,
     * and whose price made them, with its age where it is more than a few
     * minutes. Only on the request that answered that price. */
    const agreed = !!(req && req.id && s.tapQuoteFor && s.tapQuoteFor === req.id && Number(s.tapQuoteUsd) > 0);
    // the FEE row: while it is being checked, where the mint takes a fee for the pieces, or across units
    const feeShown = held || !!(lack && lack.fee > 0) || agreed || crossFee > 0;
    const agreedRows = () => {
      const words = this.priceAgeWords ? this.priceAgeWords(Number(s.tapQuoteAgeMs) || 0) : '';
      return [
        this.cfRow('FOR', this.unitFigure(Math.round(Number(s.tapQuoteUsd) || 0), 'usd')),
        this.cfRow('BITCOIN PRICE', '$ ' + this.group(Math.round(Number(s.tapQuoteRate) || 0)),
          { sub: words ? 'this phone\u2019s, seen ' + words.toLowerCase() : 'this phone\u2019s' }),
      ];
    };
    /* Sats paying a request in dollars (`agreed`): the payment crosses units,
     * so the big number is the sats this phone holds and pays, at its own
     * price, and the dollars they asked for are under it (the design's rule,
     * 26k-price-line.js). The asker's price is not carried by a request in
     * dollars, so there is no difference line here; their phone weighed this
     * phone's price against its own before it answered (`priceSpec`). */
    const head = (n) => (agreed && sats > 0
      ? { main: '\u20bf ' + this.group(n), sub: this.unitFigure(Math.round(Number(s.tapQuoteUsd) || 0), 'usd') }
      : fig(n));
    const _tx = (v) => (typeof v === 'string' && typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(v) : v);
    const rows = (byTap ? [] : [this.cfRow('DELIVERED TO', to, siteHost ? { sub: siteHost } : undefined)]).concat([
      // (the source chosen on PAY FROM, its mint and balance: 26l-pay-from.js)
      // (or the mint it is paid at on a visit, where this phone holds enough: `reqHeldAt`)
      this.cfRow('PAYING FROM', src && this.pfLabel ? this.pfLabel(src.mint, src.unit || 'sat')
        : (lack && lack.there && judgeAt && this.pfLabel) ? this.pfLabel(judgeAt, usdReq ? 'usd' : 'sat')
        : (this.mintName() || _tx('THIS MINT')).toUpperCase(), { half: true }),
      this.cfRow('NETWORK', _tx('CASHU'), { half: true }),
      // not in the accent: the accent on this screen belongs to the code, and
      // two orange things is one too many to look at
      this.cfRow('ARRIVES', _tx(d ? 'IN SECONDS' : 'WHEN THEY TAKE IT'),
        { ink: d ? 'var(--ink)' : 'var(--btc-ink)', half: feeShown }),
    ]).concat(feeShown ? [
      /* The design's rule for fees (C16): paid in the unit asked, at the mint it
       * is asked at, Foxy charges nothing and says nothing; a fee the mint
       * itself takes for the pieces, or a payment across units, is the
       * payer's, and the row says whose. */
      this.cfRow('FEE', held ? _tx('CHECKING…') : fig(crossFee > 0 ? crossFee : lack && lack.fee > 0 ? lack.fee : 0).main,
        { half: true, sub2: held ? '' : 'You pay the mint\u2019s fees' }),
    ] : []).concat(swapSrc ? [this.cfRow('SWAP', this.pfSwapText(swapSrc.e, swapSrc.q), { sub2: 'Swapped at the mint, then paid' })] : [])
      .concat(usdReq ? (swapSrc ? [] : [this.cfRow('FROM', _tx('DOLLARS'))]) : agreed ? agreedRows() : this.peerRateRow());
    /* The keeper's 1m (2026-11-06): RECEIVER GETS, FEE and PAYING stacked, with no RECEIVER (the four digits of a tap are
     * above them, DELIVERED TO), and PAYING FROM's pill at the foot, which opens PAY FROM again where it offered a choice
     * (`pfReopen`). Paid from the other balance, swapped first: what the swap takes, in what leaves. */
    const swapFrom = swapSrc ? (swapSrc.e.unit === 'usd' ? 'usd' : 'sat') : '';
    const feeAmt = crossFee > 0 ? crossFee : (lack && lack.fee > 0 ? lack.fee : 0);
    const payFig = (n) => (agreed ? '\u20bf ' + this.group(n) : fig(n).main);
    const swapQ = swapSrc && swapSrc.q ? swapSrc.q : null;
    /* Paid on a visit to a mint this phone holds money at: what that mint charges for the pieces is known only there
     * (`lack.there`), so the fee is not said to be nothing. */
    const feeThere = !!(lack && lack.there && !lack.free && !(src && (src.plan || src.swap)));
    // what leaves, as PAYING says it and PAY's figure: the amount and the fee, or the swap's whole, in the unit that leaves
    const payingText = !sats ? 'ANY AMOUNT' : held ? 'CHECKING…'
      /* the swap covers what is missing (`pfSwapSource`): what leaves is the other balance's whole for the swap, and the
       * rest of the request from the balance in its own unit */
      : swapSrc ? (swapQ ? this.unitFigure(Math.round(Number(swapQ.total) || 0), swapFrom)
          + (Math.max(0, sats - Math.round(Number(swapQ.get) || 0)) > 0
            ? ' + ' + this.unitFigure(Math.max(0, sats - Math.round(Number(swapQ.get) || 0)), usdReq ? 'usd' : 'sat') : '')
        : 'CHECKING…')
      : feeThere ? payFig(sats) + ' + FEE'
      : payFig(sats + feeAmt);
    const payWords = /^(CHECKING|ANY)/.test(payingText) ? head(sats).main : payingText;
    // the way out, the same from every one of these screens: a phone over a tap is told the payer gave up
    const leave = () => {
      if (req && req.viaTap && W && W.tapQuote) {
        W.tapQuote(JSON.stringify({ gaveUp: 'The payer cancelled.' })).catch(() => {});
      }
      this.setState({ screen: 'home', stack: [], req: null, note: '', noteDraft: '', tapQuoteFor: '' });
    };
    const look = (sp) => {
      if (!this.cfPayLook) return sp;
      const many = !!(this.pfMany && this.pfMany('req'));
      const unitNow = src ? (src.unit || 'sat') : (usdReq ? 'usd' : 'sat');
      // the mint the money leaves: the source chosen, the mint visited to pay it there, or this phone's own (it crosses from here)
      const leaves = src ? src.mint : (lack && lack.there) ? judgeAt : this.pfHere ? this.pfHere() : '';
      // sats for dollars agreed over a tap: the dollars they asked, at this phone's price and how old it is
      const ageWords = agreed && this.priceAgeWords ? this.priceAgeWords(Number(s.tapQuoteAgeMs) || 0) : '';
      return this.cfPayLook(sp, {
        gets: sats ? head(sats).main : 'ANY AMOUNT',
        getsSub: agreed ? 'For ' + this.unitFigure(Math.round(Number(s.tapQuoteUsd) || 0), 'usd') + ' at $ '
          + this.group(Math.round(Number(s.tapQuoteRate) || 0)) + ', this phone\u2019s price' + (ageWords ? ', seen ' + ageWords.toLowerCase() : '') : '',
        fee: held ? 'CHECKING…'
          : swapSrc ? (swapQ && this.pfSwapFee ? this.unitFigure(this.pfSwapFee(swapQ, swapFrom), swapFrom) : 'CHECKING…')
          : feeThere ? 'NOT KNOWN YET'
          : payFig(feeAmt),
        paying: payingText,
        // paid from the other balance, swapped first: from what
        payingSub: (swapSrc && this.pfSwapText) ? this.pfSwapText(swapSrc.e, swapQ) : '',
        // a website is named, as the money goes to it
        receiver: (d && d.kind === 'https' && siteHost) ? siteHost : '',
        word: (this.pfLabel && leaves) ? this.pfLabel(leaves, unitNow) : (this.mintName() || 'THIS MINT').toUpperCase(),
        go: many && this.pfReopen ? () => this.pfReopen() : null,
      });
    };
    /* Short with the fee counted, as the send itself counts it. The balance
     * alone let a 980-sat request through on a phone holding 979, to be
     * refused after SEND.
     *
     * The wallet answers with the very sum `sendToken` refuses on (the amount
     * and this mint's fee for making it) against what is held at the mint the
     * payment is made from, in the words it refuses in (`sendShortfall`). So
     * the button is held here and says why, and the way out is back. A
     * request paid at the mint this phone is on, or at none in particular, is
     * judged so; one for another mint is not (`requestHere`): that mint is
     * connected to when the button is pressed, and what is held there, and
     * what it charges, are known only then, so the figures below stay as they
     * were. */
    if (lack && lack.short && (this.requestHere(req) || lack.there)) {
      return look({
        title: 'CONFIRMATION', amountLabel: 'SENDING', code: byTap ? s.tapCode : '',
        amount: head(sats).main, amountSub: head(sats).sub, amountInk: '#FF5C5C', rows: rows,
        // (what is held back with this mint says nothing of a pile at another)
        warn: (lack.there ? '' : this.heldBlocks(usdReq ? 0 : lack.need - lack.have)) || lack.why,
        cta: 'NOT ENOUGH', ctaTone: 'warn', go: () => {},
        close: leave,
      });
    }
    // (not this mint's balance where the payment is made from another, or crosses from one: judged above)
    const shortBy = (src && src.plan) || swapSrc || (lack && lack.there) ? 0 : lack && lack.short ? lack.need - lack.have
      : Math.max(0, sats - (usdReq ? this.unitBalance('usd') : (s.balSats || 0)));
    const short = shortBy > 0;
    if (short) {
      return look({
        title: 'CONFIRMATION', amountLabel: 'SENDING', code: byTap ? s.tapCode : '',
        amount: head(sats).main, amountSub: head(sats).sub, amountInk: '#FF5C5C', rows: rows,
        warn: this.heldBlocks(usdReq ? 0 : shortBy)
          || 'More than your balance \u2014 short by ' + fig(shortBy).main
             + (lack && lack.fee > 0 ? ' with the mint\u2019s fees' : ''),
        cta: 'CLOSE', ctaTone: 'warn', go: () => this.setState({ screen: 'home', stack: [], req: null, tapQuoteFor: '' }),
        close: leave,
      });
    }
    return look({
      title: 'CONFIRMATION',
      code: byTap ? s.tapCode : '',
      amountLabel: 'SENDING',
      amount: sats ? head(sats).main : 'ANY AMOUNT',
      amountSub: sats ? head(sats).sub : '',
      rows: rows,
      /* The same pair the Lightning confirmation has: the note where the
       * second button goes, and the X at the top to back out. */
      secondary: { label: (s.note || '').trim() ? 'EDIT NOTE' : 'ADD A NOTE',
        go: () => this.editSendNote(), filled: !!(s.note || '').trim() },
      /* Backing out of a request that came over a tap: the other phone is
       * told, so its screen does not offer to scan a payment that is not
       * coming (`leave`, every one of these screens' way out). */
      close: leave,
      /* PAY over the link in your hand and over Tor alike (it was SEND on a
       * tap until the keeper's 2026-11-06 confirmations). What it must never
       * say is GENERATE ECASH TOKEN, which is what it said while showing the
       * code of the phone it was about to send to. */
      /* COLLECTING… while a move to that mint, paid and not yet collected, is
       * collected first (`makeTokenForRequest`): PAY stayed live under it for
       * up to 45 seconds, with nothing on screen to say anything was running. */
      cta: held ? 'CHECKING…' : s.reqCollecting ? 'COLLECTING\u2026' : s.reqSwapping ? 'SWAPPING\u2026'
        : s.reqBusy ? (d ? (d.kind === 'tap' ? 'SENDING\u2026' : 'PAYING\u2026') : 'MAKING\u2026')
        // PAY on every one, a tap's too (the keeper, 2026-11-06)
        : d ? 'PAY ' + payWords
        : 'GENERATE ECASH TOKEN',
      ctaTone: 'go',
      ctaBusy: held || !!s.reqBusy || !!s.reqCollecting || !!s.reqSwapping,
      go: (held || s.reqCollecting || s.reqSwapping) ? () => {} : () => this.makeTokenForRequest(),
    });
  }
