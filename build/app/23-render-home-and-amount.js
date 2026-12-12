
  /* home: the balances, the price chart, RECEIVE and SEND, the backup prompt. */
  /** @param {RenderContext} c */
  renderHome(c) {
    const { s, sc, chart } = c;
    const bal = this.balNow();
    const crediting = s.animFrom ? s.animLane : null;
    return {
      isHome: sc === 'home',
      // SEND opens the ways to pay — scan, type, contacts, paste. This asked
      // clSend() whether only one of them was left, to skip the screen and go
      // straight to the scanner; the fork's hide-* props that could take the
      // others away are gone, so all four are always there (finding 19).
      /* SEND, the first time, asks Foxy's Bluetooth question first (26d-tap.js `bluetoothAsk`): its screen listens for a
       * phone to pay by tap. Whatever the answer, SEND opens. */
      goSend: () => this.bluetoothAskThen(() => this.setState(p => ({
        screen: 'sendHow', stack: p.stack.concat([p.screen]), flow: 'send',
        amount: '', asset: '', unit: 'USD', recipient: '', emailDraft: '',
        // home's SEND pays from this phone, never from a card (26f-flashcard.js, `fcOutMode`)
        note: '', noteDraft: '', sendFrom: '',
        // which balance pays is asked again (`syncWalletAsk`)
        wallet: '', walletAuto: false, walletTapped: false, feeQ: null,
      }))),
      // home's SCAN: straight to the scanner, which is how a payment request,
      // an invoice or a token gets in
      goScan: () => this.setState(p => ({
        screen: 'sendScan', stack: p.stack.concat([p.screen]), flow: 'send',
        amount: '', asset: '', unit: 'USD', recipient: '', emailDraft: '',
        note: '', noteDraft: '', sendFrom: '',
        // which balance pays is asked again (`syncWalletAsk`)
        wallet: '', walletAuto: false, walletTapped: false, feeQ: null,
      })),
      // RECEIVE, the first time, asks Foxy's Bluetooth question first, and then receives whatever the answer
      goReceive: () => this.bluetoothAskThen(() => this.goReceiveAmount()),
      bkBadge: this.BK_BADGE,
      bkAskAgain: (e) => { e.stopPropagation(); this.setState({ bkAsk: true }); },
      goRecovery: () => this.setState(p => ({ screen: 'bkStart', stack: p.stack.concat([p.screen]) })),
      chartPath: chart ? chart.d : '',
      /* The same line, closed to the bottom of the box: a wash under the
       * price, which the snow-fox design uses to give it weight. It ends where the drawing does — past both edges — so the
       * wash bleeds off the screen with it. */
      chartFill: chart ? this.chartFillPath(chart.d) : '',
      /* Sats held for a swap the mint has not answered are out of the
       * balance, and a balance that has simply dropped looks like money gone.
       * The pill under it says where they are until they are back. */
      /* And a stale price says its age in this same pill, in red, instead of on a line of its own under the price: the line came
       * and went as the connection did, and everything under it moved with it (the design's rule). Held sats first, then the age,
       * then the day's change. */
      deltaText: this.heldPill() || this.priceAgeWords() || (chart ? chart.t : ''),
      deltaShown: !!this.heldPill() || !!this.priceAgeWords() || !!chart, markerDisplay: chart ? 'block' : 'none',
      deltaInk: (!this.heldPill() && this.priceAgeWords()) ? 'var(--bad)' : 'rgba(var(--ink-rgb),.62)',
      /* Once per visit to this screen, not once per session: the ride is what
       * the home screen opens with. The element is made
       * when the screen is drawn and let go when it is left, so this fires on
       * arrival, and `_rolled` only stops it restarting on every render while
       * the screen is up. A ride that cannot start yet — no line drawn — parks
       * instead, and the balance pass starts it when the series lands. */
      /* A tap anywhere on the price line's panel runs the ride again, for
       * anyone who missed it. He is off the right of the
       * screen the rest of the time, so there is nothing else to aim at. */
      markerTap: this._markerTap || (this._markerTap = e => {
        if (e && e.stopPropagation) e.stopPropagation();
        this.markerRoll();
      }),
      markerRef: this._markerRef || (this._markerRef = el => {
        this._marker = el;
        if (!el) { this._rolled = false; cancelAnimationFrame(this._mraf); return; }
        if (!this._rolled) {
          this._rolled = this.riderShow();
          // the element was made while this screen is up: an arrival already
          this._wasHome = this.state.screen === 'home';
        }
      }),
      priceText: s.livePrice
        ? '$ ' + Math.round(s.livePrice).toLocaleString('en-US')
        : '\u2014',
      /* The label carries the price's age once it has one.
       *
       * `livePrice` is never cleared, so a price that stopped refreshing goes on
       * being shown — and dollar figures go on being computed from it — with
       * nothing on screen to say how old it is. That is the exact thing the
       * comment in refreshBalance warns against: "a dollar figure that is simply
       * wrong, and there is no way to tell from the screen". Offline it can be
       * hours.
       *
       * So the age goes where the eye already is, in the one label both the
       * collapsed pill and the open chart share. Under three minutes it says
       * nothing, because that is the window the app already treats as current. */
      priceLabel: 'BITCOIN PRICE',
      /* (Build 34) At every mint the price is Flash's, one price for every Foxy. Further than 2% from the market's, the market's is
       * shown instead and this line says so (98b-one-price.js `priceWarning`); a payment typed in dollars waits meanwhile. */
      homePriceWarn: this.priceWarnWords(),
      homePriceWarnShown: !!this.priceWarnWords(),
      homePriceWarnTop: s.priceCollapsed ? 8 : 4,
      /* The age beside the label in the collapsed pill, in red (as part of the title it read as the title). Opened, the chart
       * has no line of its own for it: the age is in the pill under the price that otherwise says the day's change (`deltaText`). */
      priceAge: this.priceAgeWords(),
      priceAgeShown: !!this.priceAgeWords(),
      markerTop: chart ? (chart.y / 92 * 100).toFixed(1) + '%' : '50%',
      toggleRange: () => this.setState(p => ({ rangeOpen: !p.rangeOpen })),
      fiatDisplay: s.hidden ? '••••••' : this.usd(bal.usd),
      fiatSub: s.hidden ? '' : 'USD',
      /* Money landing still lights the pill up, in the snow-fox design's own
       * frost rather than the accent — the orange is kept
       * for the price line, which is the one warm thing on the screen. */
      balGlowUsd: crediting === 'usd'
        ? '0 0 0 2.5px rgba(255,255,255,.6),0 0 38px rgba(207,224,236,.8)'
        : '0 0 26px rgba(207,224,236,.24)',
      // an open eye while hidden (tap to show), struck through while showing
      hideIconPath: s.hidden
        ? 'M2.5 12S6 6 12 6s9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z'
          + 'M12 14.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4'
        : 'm3.5 3.5 17 17M10.6 6.2A9.4 9.4 0 0 1 12 6c5 0 8.5 6 8.5 6'
          + 'a15 15 0 0 1-2.2 3M6.3 8A15.4 15.4 0 0 0 3.5 12s3.5 6 8.5 6'
          + 'a9 9 0 0 0 3.2-.6',
      showLimitsCta: !!s.priceCollapsed,
      homeTxs: [].map(t => ({
        name: s.hidden ? '••••••••' : t.name,
        // (`t.name` is the name its HISTORY card gives it already, `loadHistory`)
        initial: s.hidden ? '•' : String(t.name || '').slice(0, 1).toUpperCase(),
        time: s.hidden ? '•••••' : t.time,
        tileBg: s.hidden ? 'rgba(var(--ink-rgb),.16)' : (t.dir === 'in' ? 'var(--acc)' : 'rgba(var(--ink-rgb),.16)'),
        stroke: s.hidden ? 'rgba(var(--ink-rgb),.14)' : (t.dir === 'in' ? 'rgba(var(--acc-rgb),.7)' : 'rgba(229,72,77,.7)'),
        amtColor: s.hidden ? 'rgba(var(--ink-rgb),.55)' : (t.dir === 'in' ? 'var(--acc-ink)' : 'rgba(var(--ink-rgb),.8)'),
        amtText: s.hidden ? '••••••' : (t.dir === 'in' ? '+' : '−') + '₿ ' + this.txTotalOut(t).toLocaleString(),
        open: () => this.openTx(t),
      })),
      // shown from the first payment in until the phrase is verified
      showCtaBackup: !!(window.FoxyWallet && window.FoxyWallet.backedUp
        && !window.FoxyWallet.backedUp())
        && !!s.everReceived
        && !s.dismissedBackup,
      dismissBackup: (e) => { e.stopPropagation(); this.setState({ dismissedBackup: true }); },
      // The pill toggles too, and this button sits inside it — without
      // stopping the event here, one tap fires both handlers and the balance
      // hides and shows again in the same frame.
      toggleHide: (e) => {
        if (e && e.stopPropagation) e.stopPropagation();
        const hide = !this.state.hidden;
        this.setState({ hidden: hide });
        /* Kept until the person turns it off (the keeper, 2026-12-05, L12): read before home's first render
         * (01-ui-basics.js, the first state's `hidden`), so a hidden balance never shows for a frame at launch or on a reload.
         * Only this toggle writes it; DELETE ALL DATA takes it with every other foxy.* key. */
        try { if (hide) FoxyStore.setItem('foxy.balance.hidden', '1'); else FoxyStore.removeItem('foxy.balance.hidden'); } catch (err) {}
      },
      priceCollapsed: !!s.priceCollapsed, priceExpanded: !s.priceCollapsed,
      ...this.renderHomeTwo(c),
      // the price area while an opening connects, and MONEY FOUND (26zd-home-connecting.js)
      ...this.renderHomeConnecting(c),
      /* The banner is the one thing on the home screen that says how Foxy
       * reaches the world, and it says it in a few words: one, "Tor", when
       * Tor is carrying everything. Tapping it says the rest.
       *
       * It used to be fixed markup: "Secure Tor Connection" was on the home
       * screen whenever the home screen was, whatever the route underneath it
       * was doing. Someone who tapped past the gate to continue unprotected
       * was told their connection was secure while their IP address was in
       * the clear. Now it is drawn from the route and
       * says only what is true of it: blue and just "Tor" when Tor is carrying
       * everything, red and plain about it when nothing is, and nothing at
       * all while Tor is still connecting — there is no claim to make yet,
       * and the gate is already saying so. */
      ...this.torBannerVals(),
      // and the shield on the money card that draws it now, in place of the banner at the bottom of the screen
      ...this.shieldVals(),
      /* The banner's tap, which is the shield's. Offline it is the way back — which is the whole of
       * what TAP TO RETRY promises, so it must do that and not open a card
       * explaining what Tor is to somebody who has already read it once and
       * chosen to go without. Every other state has nothing a tap could change,
       * so it keeps the explainer. */
      torBanner: () => {
        const now = this.torBannerVals();
        if (now.torBannerOffline) {
          /* The connecting screen, which is where the count, RESTART TOR and
           * the way to go without Tor now live. It comes down by itself once
           * Tor is through. */
          if (window.FoxyGate && window.FoxyGate.leaveOffline) window.FoxyGate.leaveOffline();
          if (!now.torBannerMaking) this.toast('Looking for Tor again\u2026');
          return;
        }
        /* A mint switched to that has not answered: what is on screen is this phone's, and what waits is said. */
        const sv = this.shieldVals();
        if (sv.shieldState === 'mint' || sv.shieldState === 'mintDown') {
          const W = window.FoxyWallet;
          const pend = (W && W.connectPending && W.connectPending()) || {};
          const host = pend.host || this.mintHost() || 'the mint';
          this.blockedCard('torConnection', {
            tone: sv.shieldState === 'mint' ? 'ask' : 'warn',
            title: sv.shieldLabel,
            reason: 'The balance and history shown are the ones on this phone. Receiving by Lightning, paying, '
              + 'swapping and anything else that needs ' + host + ' waits until it answers.'
              // checked by the mint's keys on file, so only where there are some
              + (pend.noKeys ? '' : ' Ecash locked to this phone can still be taken by tap.')
              + (pend.failed ? ' Foxy keeps asking it: ' + pend.failed : ''),
            chip: sv.shieldLabel,
          });
          return;
        }
        this.blockedCard('torConnection', {
          tone: 'ask',
          title: 'TOR CONNECTION',
          reason: 'Tor is a privacy network that hides your IP address while you use Foxy.',
          // the shield says its state by colour alone, so the card it opens says it in words
          chip: this.shieldVals().shieldLabel,
        });
      },
      toggleCollapse: () => this.setState(p => ({ priceCollapsed: !p.priceCollapsed })),
      chevronRot: s.priceCollapsed ? 'rotate(-90deg)' : 'rotate(0deg)',
      priceFlex: s.priceCollapsed ? '0 0 auto' : '1 1 0%',
      // BITCOIN PRICE level with the round buttons, at a mint with two balances (the design)
      priceTopPad: s.priceCollapsed ? 2 : (this.twoUnitsOn && this.twoUnitsOn()) ? 8 : 4,
      moneyFlex: (s.priceCollapsed || s.priceRemoved) ? '1 1 0%' : '0 0 auto',
      showPriceSection: !s.priceRemoved,
    };
  }

  /* The bitcoin pill's look: fox fur with white ink and the ₿ at its left. Home's, and a card's on its own screen. */
  BTC_PILL = {
    sym: '₿', ink: '#FFFFFF', inkRgb: '255,255,255', blend: 'normal,soft-light,normal',
    bg: "linear-gradient(160deg,rgba(255,255,255,.18) 0%,rgba(255,255,255,0) 45%,rgba(0,0,0,.22) 100%),"
      + "url('foxy-fur.webp') center/150% auto no-repeat,linear-gradient(160deg,#F2742B,#D9561A)",
  };

  /* The dollar pill's look: frost with dark ink and the $ at its left. Home's, and a dollar card's on its own screen. */
  USD_PILL = {
    sym: '$', ink: '#10161B', inkRgb: '16,22,27', blend: 'normal',
    bg: 'radial-gradient(circle at 18% 30%,rgba(255,255,255,.06) 0 1px,transparent 1px),linear-gradient(160deg,#D6EEF7,#B9DCEA)',
  };

  /* The ! on the bitcoin pill that asks about the backup again (`bkAskAgain`), drawn where this is true. */
  BK_BADGE = false;

  /* The money card's heading and pills, as designed, at every mint.
   *
   * The sheet is headed by the mint's own name and MINT under it, and the tap
   * opens SWITCH MINT. Then the pills: dollars over bitcoin, or the one the
   * person holds (`homePills`). The dollar pill is frost with dark ink, its
   * figure the cents held, and their worth in sats under it at the market
   * price (the owner's change: the mirror of the bitcoin pill). The bitcoin
   * pill is fox fur with white ink, the sats on the big line and their worth in
   * dollars under, when there is a price. Money landing lights its own pill.
   * A tap on a pill opens history on that balance.
   *
   * A mint with one balance has the same card with one pill, the bitcoin one: it
   * had YOUR MONEY over a dark pill with the mint's first letter, and someone
   * holding bitcoin wants to see the sats. What still differs there is the row of
   * round buttons under the card (`homeOneMint`, `homeButtons`), which has no
   * SWAP, and the backup's ! (`BK_BADGE`), which sits on that one pill as it sat
   * on the old one. */
  /** @param {RenderContext} c */
  renderHomeTwo(c) {
    const { s } = c;
    const two = !!(this.twoUnitsOn && this.twoUnitsOn());
    const bal = this.balNow();
    const crediting = s.animFrom ? s.animLane : null;
    const REST = '0 10px 24px rgba(0,0,0,.3)';
    const cents = bal.cents != null ? bal.cents : s.balUsdCents;
    const left = two && this.holdLeftover ? this.holdLeftover() : null;
    const pill = (u) => (u === 'usd' ? {
      label: 'Dollars', ...this.USD_PILL,
      big: s.hidden ? '••••••' : cents == null ? '···' : this.usd(Math.max(0, cents) / 100),
      /* The dollars' worth in sats under them, at the same market price the
       * bitcoin pill's dollar line uses, so the sats can be seen to move with
       * the price; nothing under them where there is no price. */
      small: s.hidden ? '' : cents == null ? ((t) => (typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(t) : t))('Loading balance…')
        : this.satUsd() ? '₿ ' + this.group(Math.round(Math.max(0, cents) / 100 / this.satUsd())) : '',
      glow: (crediting === 'usd' || crediting === 'both') ? '0 0 0 2.5px rgba(255,255,255,.6),0 0 38px rgba(207,224,236,.8)' : REST,
      tap: () => this.goHistoryIn('usd'),
    } : {
      ...this.BTC_PILL,
      label: 'Bitcoin',
      big: s.hidden ? '••••••' : bal.sats == null ? '···' : this.group(bal.sats),
      // the sats' worth in dollars under them, only where there is a price to say it at
      small: s.hidden ? '' : bal.sats == null ? ((t) => (typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(t) : t))('Loading balance…')
        : this.satUsd() ? '$' + this.usd(bal.sats * this.satUsd()) + ' USD' : '',
      glow: (crediting === 'btc' || crediting === 'both') ? '0 0 0 2.5px rgba(255,255,255,.6),0 0 38px rgba(247,147,26,.85)' : REST,
      // HISTORY with no filter, with one balance as with two (`goHistoryIn`; the review of 2026-11-27)
      tap: () => this.goHistoryIn('sat'),
    });
    return {
      homeOneMint: !two,
      homeTwo: two,
      /* The card is headed by the mint's name alone, with no MINT under it and no chevron after it, so the
       * card is shorter and the price line above gets the height. The name is still the tap that switches
       * mints; before a mint is known it reads MINT, so the tap is never on an empty heading. */
      homeMintName: String(this.mintName() || ((t) => (typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(t) : t))('MINT')).toUpperCase(),
      goMintHeading: () => this.goSwitchMint(),
      homePillRows: this.homePills().map(pill)
        .map((p, i) => Object.assign(p, { badge: !two && i === 0 && !!this.BK_BADGE })),
      // what the currency not chosen still holds here, too little to be a balance of its own (`holdLeftover`)
      homeLeftShown: !!left,
      homeLeft: !left ? '' : s.hidden ? 'Also here: ••••••'
        : 'Also here: ' + this.unitFigure(left.amount, left.unit) + ' in ' + this.unitWord(left.unit).toLowerCase(),
    };
  }

  /* Home's RECEIVE: SET AMOUNT for a receive. Also where someone else's card held to this phone opens (26f-flashcard.js,
   * `cardTapAct`): the person paying is in front of this one. */
  /* Foxy's Bluetooth question before `then`, where the app has it (26d-tap.js); `then` at once where it does not. */
  bluetoothAskThen(then) {
    if (this.bluetoothAsk) this.bluetoothAsk(then); else then();
  }

  goReceiveAmount() {
    this.setState(p => ({
      screen: 'amount', stack: p.stack.concat([p.screen]), flow: 'receive',
      asset: '', network: '', amount: '', unit: 'USD',
      note: '', noteDraft: '',
      // these belong to sending; left set, they decide what the receive
      // invoice screen displays instead of the amount just typed
      recipient: '', recipientKind: '',
      // the balance it goes into is asked again (`syncWalletAsk`)
      wallet: '', walletAuto: false, walletTapped: false,
    }));
  }

  /* History, opened from one balance's pill: HISTORY with no filter, every mint's rows in both currencies (the keeper,
   * 2026-11-27: it opened on that currency's rows alone, by the filter's CURRENCY, and should open with no filter). Every part
   * of HISTORY's filter is cleared, as its CLEAR does (16-history-lists.js `histFilterClear`), and no search is open. */
  goHistoryIn(unit) {
    this.setState(p => ({ screen: 'history', stack: p.stack.concat([p.screen]), histUnit: unit, histMint: '', histCid: null,
      histOffMints: [], histOffCur: [], histOffNet: [], histFrom: '', histTo: '', histDateNote: '', histFilter: 'all',
      histSearch: false, histFindText: '', histFind: null, histFilterOpen: false }));
  }

  /* SWAP, from home's button or the menu's row: dollars into bitcoin or back,
   * at this mint. It needs the mint, so offline it only says so. */
  swapStart() {
    if (this.offlineNow()) { this.toast('Swapping needs the mint.', true); return; }
    const go = /** @type {any} */ (this).goSwap;
    if (typeof go === 'function') { go.call(this); return; }
    const first = this.homePills()[0] === 'sat' && this.unitBalance('sat') > 0 ? 'sat' : 'usd';
    this.setState(p => ({ screen: 'swap', stack: p.stack.concat([p.screen]),
      swapFrom: first, swapTo: first === 'usd' ? 'sat' : 'usd', swapQuote: null, swapNewRate: false }));
  }

  /* A keypad with no ₿ toggle: a card's own dollar amounts, typed in dollars
   * exactly. The dollar balance's receive and send are not: they take sats as
   * well (`usdKeypad`, `centsTyped`). */
  keypadLocked() {
    const s = this.state;
    return s.screen === 'amount' && /^card(Add|Wd|Limit|LimitTx|Send|SuNoPin|SuNoPinTx|SuTap)$/.test(String(s.flow)) && !!(this.usdKeypad && this.usdKeypad());
  }

  /* Is the keypad typing for a dollar balance, whose amount is cents? A
   * dollar receive, and a dollar send of ecash or of an invoice's own amount,
   * typed in dollars exactly or in sats put into cents (`centsTyped`). Not a
   * dollar balance paying an address, which is asked in sats and converts. */
  usdKeypad() {
    const s = this.state;
    /* A dollar card's own amounts (ADD FUNDS, WITHDRAW, LIMITS), and money onto a card from the dollar balance: cents,
     * typed in dollars exactly, as the card holds them (26f-flashcard.js, `fcTypedUnit`). */
    if (s.screen === 'amount' && /^card(Add|Wd|Limit|LimitTx|Send|SuNoPin|SuNoPinTx|SuTap)$/.test(String(s.flow))) return !!(this.fcTypedUnit && this.fcTypedUnit() === 'usd');
    if (s.screen !== 'amount' || (s.flow !== 'receive' && s.flow !== 'send')) return false;
    if (!(this.twoUnitsOn && this.twoUnitsOn())) return false;
    if (this.walletNow(s.flow === 'receive' ? 'receive' : 'send') !== 'usd') return false;
    return !(s.flow === 'send' && s.recipientKind === 'email');
  }

  /* Is the figure on the keypad put into the other unit offline, at a price that may be hours old? Dollars typed for
   * bitcoin, or sats typed for the dollar balance. Then the price's age is said under it (`priceWarn`). */
  keypadStale() {
    const s = this.state;
    if (!this.offlineNow() || !this.satUsd()) return false;
    if (this.keypadLocked && this.keypadLocked()) return false;
    return (this.usdKeypad && this.usdKeypad()) ? s.unit === 'SATS' : s.unit === 'USD';
  }

  /* SET AMOUNT's NEXT on a send at a mint with two balances: the picked
   * balance cannot cover what was typed and the other can, so the other pays
   * (once, said in a toast, and not remembered). Not after a pick by hand. */
  keypadWallet() {
    const s = this.state;
    // (a payment from a card is bitcoin only, and capped by the card: no other balance pays it)
    if (!(this.twoUnitsOn && this.twoUnitsOn()) || s.walletTapped || (this.cardSendNow && this.cardSendNow())) return;
    const pick = this.walletNow('send') || 'sat';
    const other = pick === 'usd' ? 'sat' : 'usd';
    const typedUsd = s.unit === 'SATS' ? (parseFloat(s.amount) || 0) * (this.satUsd() || 0) : (parseFloat(s.amount) || 0);
    const capUsd = (u) => (u === 'usd' ? this.unitBalance('usd') / 100 : this.unitBalance('sat') * (this.satUsd() || 0));
    if (!(typedUsd > 0) || typedUsd <= capUsd(pick) + 0.005 || typedUsd > capUsd(other) + 0.005) return;
    const patch = { wallet: other, walletAuto: true };
    // dollars are typed in dollars: sats on the keypad become their worth
    if (other === 'usd' && s.unit === 'SATS') Object.assign(patch, { unit: 'USD', amount: typedUsd.toFixed(2) });
    this.setState(patch);
    this.toast(other === 'sat' ? 'Bitcoin was chosen for you' : 'Dollars were chosen for you');
  }

  /* The home banner's three states, from the route as it is right now.
   *
   * Secure is the strict reading: Tor up AND not continuing unprotected, and
   * the banner then says just Tor. Anything short of that is not a secure
   * connection and must not be described as one. Red is for the one state
   * where the person is actually exposed and might not know it; while Tor is
   * merely connecting the banner is absent, because nothing has been claimed
   * and nothing has leaked. */
  torBannerVals() {
    const W = window.FoxyWallet;
    const p = (W && W.privacy) ? W.privacy() : null;
    /* Chosen first, and a claim about the connection needs a connection.
     *
     * `secure` was Tor saying "up" and nothing else — not whether there was a
     * network under it, and not whether the person had chosen to work offline.
     * Tor reports bootstrap 100% from a state it cannot use: the phone loses
     * wifi, every request times out, the path monitor says none, and the
     * control port still says done. So the home screen told somebody who had
     * deliberately gone offline, on a phone that could not reach a mint, that
     * their connection was secure.
     *
     * This is the one banner whose whole job is to make a claim about the
     * connection, so it now asks what the rest of the app asks: a route is Tor
     * up AND a network under it, which is `setOffline`'s own test. And working
     * offline is a state the person chose and stays in, so it outranks every
     * reading of a route they have told Foxy not to use. */
    const chosen = !!p && !!p.offline;
    const live = !!p && p.tor === 'up' && p.network !== 'none';
    /* Exposure is the louder claim and outranks the choice: somebody whose
     * traffic is leaving unprotected needs telling whatever mode they think
     * they are in. Offline outranks everything below that. */
    const secure = live && !p.unprotected && !chosen;
    const off = !!p && !secure && !!p.unprotected;
    /* Working offline says so, and offers the way back.
     *
     * While Tor is merely connecting the banner is absent, and rightly: nothing
     * has been claimed and nothing has leaked. Offline is not that. It is a state
     * the person chose and stays in, in which most of the app will refuse them,
     * so a home screen that made no claim at all would be the same screen as a
     * healthy one. It is not red either — nothing is exposed, nothing is being
     * sent — so it takes the same amber the tunnels use, and its own tap. */
    const offline = chosen && !p.unprotected;
    /* Not on Foxy's Tor, but behind a tunnel they chose: say which, rather
     * than calling it exposure. Orbot is named because it is not a VPN like
     * the others — it IS Tor, so somebody on it is still on Tor, just not on
     * Foxy's own.
     *
     * Read from the route every time, never remembered: switch the tunnel off
     * and the banner turns red on its own, with no tap and no memory of what
     * was answered. */
    const viaOrbot = off && !!p.orbot && p.orbot !== 'none';
    const viaVpn = off && !viaOrbot && !!p.vpn;
    const exposed = off && !viaOrbot && !viaVpn;
    /* Working offline, and the radios have come back.
     *
     * "OFFLINE — TAP TO RETRY" is right for a phone with nothing to try; it is
     * wrong for one sitting next to the wifi it just rejoined, where the tap is
     * likely to work and the person has no way of knowing that from Foxy. The
     * path monitor knows, so the banner says so — carefully: a network is not a
     * Tor circuit, and "may be" is the whole of what this can honestly claim. It is the same tap either way. */
    /* Offline is where every session begins now, and the banner says which
     * kind it is. Foxy opens on the home screen and works offline until Tor is
     * up (`homeFirst`, foxy-tor-gate.js), so this line is what the connecting
     * screen used to be:
     *
     *   SECURING YOUR CONNECTION   a network, and Tor at work on a circuit:
     *                              nothing to do, it turns to Tor by itself
     *   OFFLINE - NO CONNECTION    no network at all
     *   CANNOT CONNECT             a network, and Tor has stopped or given up:
     *                              the tap brings the screen with the ways on
     *
     * Read from the route every time, as the rest of this banner is. A stale
     * `up` over no network is no connection (the path monitor wins, as it does
     * in the gate), and with a network under it `up` is not offline at all. */
    const noNet = !!p && p.network === 'none';
    const making = offline && !noNet && (p.tor === 'connecting' || p.tor === 'stuck');
    // their own choice, kept while Tor is up: said so, rather than offering a retry of nothing
    const keptOffline = offline && !noNet && !!p.offlineChosen && p.tor === 'up';
    return {
      torBannerShown: secure || off || offline,
      torBannerText: offline
        ? (noNet ? 'OFFLINE - NO CONNECTION'
           : keptOffline ? 'WORKING OFFLINE \u2014 TAP TO GO ONLINE'
           : making ? 'SECURING YOUR CONNECTION' : 'CANNOT CONNECT \u2014 TAP TO RETRY')
        : exposed ? 'IP Address Exposed'
        : viaOrbot ? 'Connected Via Orbot'
        : viaVpn ? 'Connected To Your VPN' : 'Tor',
      torBannerBg: offline ? '#E6D8A8' : exposed ? '#FF5C5C'
        : (viaOrbot || viaVpn) ? '#E6D8A8' : '#BFE3EC',
      torBannerInk: offline ? '#3A2F0B' : exposed ? '#3A0B0B'
        : (viaOrbot || viaVpn) ? '#3A2F0B' : '#123642',
      // read by the banner's tap, which is the way back out of offline
      torBannerOffline: offline,
      // and whether there is anything for that tap to announce: Tor is already at it
      torBannerMaking: making,
      /* Which of these it is, by name, for the shield on the money card to draw (`shieldVals`): read off the
       * same flags as the words and colours above, never worked out again. Empty where the banner made no claim. */
      torBannerState: !(secure || off || offline) ? ''
        // (offline by the person's own choice is offline, the slash, not CANNOT CONNECT's exclamation: red team 2026-11-22, POS-L3)
        : offline ? (noNet ? 'noNet' : keptOffline ? 'kept' : making ? 'making' : 'cannot')
        : exposed ? 'exposed' : viaOrbot ? 'orbot' : viaVpn ? 'vpn' : 'secure',
    };
  }

  /* The shield on the money card: the banner's states, drawn as a round button in the card's top right corner.
   *
   * The banner sat at the bottom of the home screen and said its state in words. The shield says it by its colour
   * and the mark inside it, and its tap is the banner's tap (`torBanner`), so the connection card it opens says the
   * words. Nothing here decides anything about the route: each state is `torBannerVals`' own, by name.
   *
   * One difference, which is the owner's: while Tor is connecting the banner made no claim and was not drawn, and
   * the shield is. It shows SECURING, a dark circle with a ring turning round it, so the corner never jumps when Tor
   * comes up.
   *
   * The banner was blank in more states than that one, and a turning ring says something is under way. With no
   * network, or with Tor stopped or given up, nothing is, even when the person has not chosen to work offline (the
   * launch makes that choice for them, `homeFirst`, but a route can get there by other ways). So a blank banner is
   * read once more, from the same route: no network is OFFLINE, Tor stopped or failed is CANNOT CONNECT, and only
   * the rest, a connection on its way or no wallet yet, is SECURING. */
  shieldVals() {
    const b = this.torBannerVals();
    const st = b.torBannerState;
    const W = window.FoxyWallet;
    const p = (!st && W && W.privacy) ? W.privacy() : null;
    const blank = st ? ''
      : (p && p.network === 'none') ? 'offline'
      : (p && (p.tor === 'failed' || p.tor === 'stopped')) ? 'cannot'
      : 'securing';
    /* Tor up, and asked for new circuits because none it had carried anything since Foxy came back (the wallet's
     * `torRebuilding`): the securing look, with words that say that, until a mint answers. */
    const rebuilding = st === 'secure' && !!W && typeof W.torRebuilding === 'function' && !!W.torRebuilding();
    /* And after those, no host answering anything, Tor's connections started again (`torRestarting`): its listener is
     * down for a moment then, and the route may say it is being made; the same look, with those words. */
    const restarting = (st === 'secure' || st === 'making') && !!W && typeof W.torRestarting === 'function' && !!W.torRestarting();
    const route = blank || (rebuilding || restarting || st === 'making' ? 'securing'
      : (st === 'noNet' || st === 'kept') ? 'offline'
      : (st === 'orbot' || st === 'vpn') ? 'tunnel'
      : st);
    /* A mint switched to at once that has not answered yet (`switchTo`, the wallet's `connectPending`): over a route
     * that is up, CONNECTING TO it, the securing look with its turning ring, until it answers; and if it would not,
     * NOT ANSWERING, amber with the exclamation, while Foxy asks again. Tor's own states come first (the route is what
     * is missing then, not the mint), and so does IP EXPOSED, which is never quietened. */
    const pend = (W && W.connectPending && (route === 'secure' || route === 'tunnel')) ? W.connectPending() : null;
    const state = pend ? (pend.failed ? 'mintDown' : 'mint') : route;
    const pendHost = pend ? String(pend.host || pend.url || '').toUpperCase() : '';
    const AMBER = ['#E6D8A8', '#3A2F0B'];
    const look = {
      secure: ['#BFE3EC', '#123642'],
      securing: ['var(--frost-chip)', '#BFE3EC'],
      mint: ['var(--frost-chip)', '#BFE3EC'],
      offline: AMBER, cannot: AMBER, tunnel: AMBER, mintDown: AMBER,
      exposed: ['#FF5C5C', '#3A0B0B'],
    }[state];
    // what goes inside the shield: a tick, a slash, a lock or an exclamation (its dot is a stroke with no length)
    const BANG = 'M12 8v4.6M12 15.8h.01';
    const mark = {
      secure: 'M8.6 12.3l2.3 2.3 4.5-4.9',
      securing: '',
      mint: '',
      mintDown: BANG,
      offline: 'M6 18.5 18 5.5',
      cannot: BANG,
      tunnel: 'M10.2 11.2h3.6a1 1 0 0 1 1 1v2.4a1 1 0 0 1-1 1h-3.6a1 1 0 0 1-1-1v-2.4a1 1 0 0 1 1-1zM10.3 11.2V9.9a1.7 1.7 0 0 1 3.4 0v1.3',
      exposed: BANG,
    }[state];
    const turning = state === 'securing' || state === 'mint';
    return {
      shieldState: state,
      /* Its words, for whoever cannot see the colour: the banner's own, and for the two states it said in one
       * word or none, the sentence the word stood for. */
      shieldLabel: state === 'mint' ? 'CONNECTING TO ' + pendHost
        : state === 'mintDown' ? pendHost + ' IS NOT ANSWERING'
        : state === 'securing' ? (restarting ? 'RESTARTING TOR CIRCUITS' : rebuilding ? 'BUILDING NEW TOR CIRCUITS' : 'SECURING YOUR CONNECTION')
        : state === 'secure' ? 'Connected Over Tor'
        /* a blank banner has no words of its own; the banner's for these, short of TAP TO RETRY, which is the
         * offline tap's promise and not this one's (`torBanner` opens the connection card here) */
        : blank === 'offline' ? 'OFFLINE - NO CONNECTION'
        : blank === 'cannot' ? 'CANNOT CONNECT' : b.torBannerText,
      shieldBg: look[0],
      shieldInk: look[1],
      // the dark circle has the round buttons' own edge; the coloured ones have none
      shieldEdge: turning ? '1px solid var(--frost-chip-edge)' : '0',
      shieldMark: mark,
      // the ring the history and menu buttons turn, in the shield's blue
      shieldRing: turning ? 'foxyRing 1.15s linear infinite' : 'none',
      shieldRingInk: turning ? '#BFE3EC' : 'transparent',
      shieldRingInk2: turning ? 'rgba(191,227,236,.3)' : 'transparent',
      /* Red stays loud: for the few seconds after the route turns to exposed (`shieldWatch`) the circle pulses, in
       * an animation that runs three times and ends by itself. */
      shieldPulse: (state === 'exposed' && this.state.shieldPulse) ? 'shieldPulse 1s ease-out 3' : 'none',
    };
  }

  /* Run on every push of the route (06-wallet-boot-and-restore.js, `onPrivacy`): when the shield turns to IP
   * EXPOSED it says so once, in a toast, and pulses for three seconds. Once per change, not once per render: the
   * state it was is kept here, and only a change into exposed counts. The timer that ends the pulse is one shot,
   * replaced rather than doubled when the route turns again inside it, and cleared when the app goes away
   * (`componentWillUnmount`). */
  shieldWatch() {
    const now = this.shieldVals().shieldState;
    const was = this._shieldWas;
    this._shieldWas = now;
    if (now !== 'exposed' || was === 'exposed') return;
    this.toast('IP address exposed', true);
    clearTimeout(this._shieldT);
    this.setState({ shieldPulse: true });
    this._shieldT = setTimeout(() => { this._shieldT = null; this.setState({ shieldPulse: false }); }, this.SHIELD_PULSE_MS);
  }

  SHIELD_PULSE_MS = 3000;
  /* amount: the keypad, for sending, receiving and making a token. */
  /** @param {RenderContext} c */
  renderAmount(c) {
    const { s, sc, sendOver, val } = c;
    const sendHeld = /** @type {any} */ (c).sendHeld || '';
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '00', '0'].map(k => ({
      label: k, size: '30px', tap: () => this.press(k),
    }));
    // the till's SET AMOUNT: X for the way out, HISTORY at the top right (26m-till.js)
    const tillHere = !!s.till && sc === 'amount' && !!(this.tillIdle && this.tillIdle());
    // (a receive's SET AMOUNT reached from its CURRENCY: an X at the top right, `amtCloseShown`)
    const amtX = !tillHere && s.flow === 'receive' && sc === 'amount' && (s.stack || [])[(s.stack || []).length - 1] === 'currency';
    const amtEdit = !tillHere && !amtX && s.flow === 'receive' && sc === 'amount' && !s.till && !this.cardSendNow() && this.twoUnitsOn();
    return {
      isAmount: sc === 'amount',
      /* The round button at the top left: back, or in the till its close, which the keeper's lock or the cashier's question
       * stands behind (`tillClose`). */
      amtBack: () => ((this.tillIdle && this.tillIdle()) ? this.tillClose() : this.back()),
      amtBackPath: tillHere ? 'M6 6l12 12M18 6L6 18' : 'M19.5 12H5m0 0 6-6m-6 6 6 6',
      /* A receive's SET AMOUNT after its CURRENCY (01-ui-basics.js `currencyPick`): back is the question again, and an X at the top
       * right goes home (the keeper, 2026-11-27). */
      amtCloseShown: amtX,
      amtClose: () => this.setState({ screen: 'home', stack: [] }),
      // and its HISTORY, this session's (`tillHistory`), where home's menu would have it
      amtHistShown: tillHere,
      amtHistPath: 'M12 7v5l3.5 2M12 3.5a8.5 8.5 0 1 0 8.5 8.5A8.5 8.5 0 0 0 12 3.5Z',
      amtHistTap: () => this.go('history'),
      /* And CASHIER CODE, the keeper's only (26m-till.js `tillPassShow`): on the till's own screen, so the code follows the mints and
       * the currency the till was opened with, and nowhere else. Behind the lock, as opening the till was. */
      amtCodeShown: tillHere && !!(this.tillRole && this.tillRole() === 'keeper'),
      amtCodePath: 'M3.5 3.5h7v7h-7zM13.5 3.5h7v7h-7zM3.5 13.5h7v7h-7zM13.5 13.5h3v3h-3zM20.5 13.5v3M17.5 20.5h3M13.5 20.5h1',
      // (the list of codes: several cashiers at once, and the codes that have ended, 26p-till-tips.js)
      amtCodeTap: () => this.tillGate(() => this.tillCodesShow(), 'To show the cashier codes.'),
      nextFur: (val > 0 && !sendOver)
        ? "radial-gradient(120% 84% at 26% 0%,rgba(255,240,220,.26),"
          + "rgba(255,240,220,0) 62%),"
          + "linear-gradient(168deg,rgba(247,154,60,.62),rgba(232,98,42,.72) 48%,"
          + "rgba(194,74,27,.78)),url('foxy-fur.webp')"
        : 'none,none,none',
      _amtOverStash: (this._amtOver = !!sendOver) ? 1 : 0,
      nextSh: (val > 0 && !sendOver) ? 'inset 0 2px 0 rgba(255,255,255,.4),inset 0 -4px 0 rgba(0,0,0,.16),0 12px 24px rgba(var(--acc-rgb),.34)' : 'none',
      nextBg: (val > 0 && !sendOver) ? 'var(--acc)' : 'rgba(var(--ink-rgb),.14)',
      nextInk: (val > 0 && !sendOver) ? CTA_INK(s) : 'rgba(var(--ink-rgb),.4)',
      /* Offline, a dollar amount is converted at whatever price this phone was
       * last told, which may be hours old. The person naming the amount is the
       * one who carries that, so it is said under the figure, in the age's own
       * words, rather than left to a chip on another screen. Only where it is true: with a route, or in sats, there is
       * nothing to warn about. */
      /* And, when the amount is over the balance only because part of it is
       * held back with the mint, that — the block's own words (heldBlocks).
       * It goes first: it is why this payment cannot go. */
      /* For the dollar balance the other way round: dollars typed are exact
       * and need no price, and sats typed are put into cents at it (`usdKeypad`). */
      priceWarn: sendHeld ? sendHeld
        : this.keypadStale()
        ? 'WARNING: This is based on the price of Bitcoin '
          + (this.priceAgo() ? this.priceAgo().toLowerCase() : 'from a moment ago') + '.'
        : '',
      priceWarnShown: (sendHeld || this.keypadStale()) ? '1' : '0',
      /* A card's set-up names its amounts (the design): NO PIN AMOUNT (one payment), NO PIN MAXIMUM (the card's allowance) and, typed
       * rather than chosen, MAX PER SECOND (26j-card-wheel.js), as LIMITS does for the two without the PIN and for the rate of a card
       * that waits for its limit. */
      // the till's own screen is named for what it is (either role)
      amountTitle: tillHere ? 'POS MODE'
        : (s.flow === 'cardSuNoPinTx' || s.flow === 'cardLimitTx') ? 'NO PIN AMOUNT'
        // (NO PIN MAXIMUM, its question by the card's software, 26j-card-wheel.js `fcSuDayWords`)
        : s.flow === 'cardSuNoPin' ? (this.fcSuDayWords ? this.fcSuDayWords().title : 'NO PIN MAXIMUM')
        : (s.flow === 'cardLimit' && this._fcLimitNoPin && s.fc && s.fc.noPinDay) ? '24HR LIMIT'
        : s.flow === 'tillTip' ? 'TIP'
        : (s.flow === 'cardSuTap' || (s.flow === 'cardLimit' && this._fcLimitTap && this.fcPacedNow && this.fcPacedNow())) ? 'MAX PER SECOND'
        : 'SET AMOUNT',
      amountSubtitle: s.flow === 'onchain'
        ? 'How much to send on chain?'
        : s.flow === 'transfer'
        // what is at the mint it leaves, so the amount is typed against it
        ? this.trFromText()
        : s.flow === 'deposit' ? 'How much do you want to deposit?'
        : s.flow === 'cardAdd' ? 'How much to deposit?'
        : s.flow === 'cardSend' ? 'How much to put on the card?'
        : s.flow === 'cardDropTo' ? 'How much to send?'
        : s.flow === 'cardWd' ? 'How much to withdraw?'
        : s.flow === 'cardLimit' ? (this.fcLimitQuestion ? this.fcLimitQuestion() : 'What would you like the daily limit to be?')
        // a card's set-up (26j-card-wheel.js): LIMITS' own questions for the three
        // (one payment without the PIN: this phone's own rule, NO PIN AMOUNT; and from CARD LIMITS too)
        : (s.flow === 'cardSuNoPinTx' || s.flow === 'cardLimitTx') ? 'What is the most this card should pay in one transaction without asking for your PIN?'
        // (the set-up's NO PIN MAXIMUM is the card's total without the PIN, written to the allowance with the no-PIN window off)
        : s.flow === 'cardSuNoPin' ? (this.fcSuDayWords ? this.fcSuDayWords().question : 'What\u2019s the most this card should pay in total before asking for a PIN?')
        : s.flow === 'cardSuTap' ? 'What is the most this card should pay each second?'
        : s.flow === 'receive' ? 'How much to receive?'
        : s.flow === 'swap' ? 'How much to swap?'
        // a contact's Ecash ID (26o-cashu-id.js)
        : (s.flow === 'send' && s.recipientKind === 'cashuid') ? this.cidAmountQuestion()
        // a Foxy Card's printed code (26z1-qr-pay.js)
        : (s.flow === 'send' && s.recipientKind === 'qrcard') ? 'How much to send to this Foxy Card?'
        // an exchange's account, from SEND > BANK ACCOUNT (26q-bank.js)
        : (s.flow === 'send' && this.bankNow && this.bankNow()) ? this.bankAmountQuestion()
        // a till cap, from SETTINGS (26j-till-caps.js)
        : s.flow === 'tillCap' ? (this.tillCapQuestion ? this.tillCapQuestion() : 'How much?')
        // the till's OTHER tip (26p-till-tips.js)
        : s.flow === 'tillTip' ? 'How much is the tip?'
        : 'How much to send?',
      // a swap's rate is no longer drawn under the question (the keeper, 2026-11-08): the confirmation says it (26i-swap.js)
      swapRateLine: '',
      swapRateShown: false,
      // what a till cap is, in a plain line under the question (26j-till-caps.js, `tillCapNote`)
      amountNote: s.flow === 'tillCap' && this.tillCapNote ? this.tillCapNote()
        // and on a till's SET AMOUNT at more than one mint, where it is (26m-till.js, `tillWhereLine`)
        : tillHere && this.tillWhereLine ? this.tillWhereLine() : '',
      amountNoteShown: !!(s.flow === 'tillCap' && this.tillCapNote) || !!(tillHere && this.tillWhereLine && this.tillWhereLine()),
      // the space that balances the back button, which the till's HISTORY takes
      /* A receive's SET AMOUNT where one balance was chosen for it (no CURRENCY before it, so no pencil there): the same pencil, to
       * CURRENCIES and back to the receive (10-pin.js, `holdEditFromReceive`). */
      amtEditShown: amtEdit,
      amtEdit: () => this.holdEditFromReceive(),
      hideSkip: !tillHere && !amtX && !amtEdit,
      /* The set-up's max per tap: what the figure typed means in seconds, under it, as it is typed (26j-card-wheel.js, `fcSuAmountLine`). */
      amountLine: this.fcSuAmountLine ? this.fcSuAmountLine() : '',
      amountLineShown: !!(this.fcSuAmountLine && this.fcSuAmountLine()),
      /* A second answer under NEXT, for the card question that has one that is
       * not a number: everything on the card, or, for the daily limit, no
       * limit at all, which is how one is removed (26f-flashcard.js). */
      /* And a swap's: the whole of the balance it leaves (26i-swap.js). */
      /* And a card's set-up's two amounts: SKIP, for none (26j-card-wheel.js, `fcSuSkip`). */
      /* And BANK ACCOUNT's, where it went straight to the address kept: CHANGE EXCHANGE, back to the list (26q-bank.js). */
      amtAlt: s.flow === 'cardWd' || s.flow === 'cardLimit' || s.flow === 'cardLimitTx' || s.flow === 'swap' || s.flow === 'tillCap' || s.flow === 'cardSuNoPinTx' || s.flow === 'cardSuNoPin' || s.flow === 'cardSuTap'
        || (this.bankShortHere && this.bankShortHere()),
      // (a card of software 1.23: all of the currency chosen, `fcUnit`)
      // (under HIDE BALANCE the figure is dots, as the balance's own are: outside review of Build 32, L11)
      amtAltLabel: s.flow === 'cardWd' ? 'ALL OF IT (' + (s.hidden ? '\u2022\u2022\u2022\u2022\u2022\u2022' : this.fcPrice(s.fc ? (this.fcHeld ? this.fcHeld(s.fc, this.fcUnit()) : s.fc.balance || 0) : 0, this.fcUnit ? this.fcUnit() : s.fc && s.fc.unit)) + ')'
        : (s.flow === 'cardLimit' || s.flow === 'cardLimitTx') ? 'NO LIMIT'
        : (s.flow === 'cardSuNoPinTx' || s.flow === 'cardSuNoPin' || s.flow === 'cardSuTap') ? 'SKIP'
        : s.flow === 'swap' ? 'ALL OF IT (' + (s.hidden ? '\u2022\u2022\u2022\u2022\u2022\u2022' : this.unitFigure(this.swapHave ? this.swapHave(this.swapUnits().from) : this.unitBalance(this.swapUnits().from), this.swapUnits().from)) + ')'
        : s.flow === 'tillCap' && this.tillCapDefaultLabel ? this.tillCapDefaultLabel()
        : (this.bankShortHere && this.bankShortHere()) ? 'CHANGE EXCHANGE' : '',
      amtAltTap: () => {
        if (this.state.flow === 'cardWd') this.fcWithdrawPin(0);
        else if (this.state.flow === 'cardLimit') this.fcLimitConfirm(0);
        else if (this.state.flow === 'cardLimitTx') this.fcLimitTxNext(0, 0);
        else if (this.state.flow === 'cardSuNoPinTx' || this.state.flow === 'cardSuNoPin' || this.state.flow === 'cardSuTap') this.fcSuSkip();
        else if (this.state.flow === 'swap') this.swapNext(true);
        else if (this.state.flow === 'tillCap') this.tillCapSet(0);
        else if ((this.bankShortHere && this.bankShortHere())) this.bankChange();
      },
      next: () => {
        // a card's amount: the screens that asked for it take it from here (26f-flashcard.js)
        if (/^card/.test(String(this.state.flow))) { this.fcAmountNext(); return; }
        if (this.state.flow === 'transfer') { this.trNext(); return; }
        // the till's OTHER tip, in cents (26p-till-tips.js)
        if (this.state.flow === 'tillTip') {
          if (val <= 0) { this.toast('Type an amount first.', true); return; }
          this.tillTipOtherSet(this.centsTyped());
          return;
        }
        // a till cap, kept in sats (26j-till-caps.js)
        if (this.state.flow === 'tillCap') {
          if (val <= 0) { this.toast('Type an amount first.', true); return; }
          this.tillCapSet(this.wantedSats());
          return;
        }
        // a swap's amount, in the balance it leaves (26i-swap.js)
        if (this.state.flow === 'swap') { if (!sendOver) this.swapNext(false); return; }
        if (this.state.flow === 'onchain') { if (!sendOver) this.ocNext(); return; }
        /* Over the balance already has its own line under the amount
         * (sendOverLabel), so the refusal is explained on screen and a toast
         * would only repeat it. Nothing said why a NEXT at zero did nothing,
         * which is the same wall the split screen's minimum was. */
        if (sendOver) return;
        if (val <= 0) { this.toast('Type an amount first.', true); return; }
        // a contact's Ecash ID: its own confirmation (26o-cashu-id.js)
        if (this.state.flow === 'send' && this.state.recipientKind === 'cashuid') {
          if (this.keypadWallet) this.keypadWallet();
          this.cidNext();
          return;
        }
        // a Foxy Card's printed code: its own confirmation (26z1-qr-pay.js)
        if (this.state.flow === 'send' && this.state.recipientKind === 'qrcard') {
          if (this.keypadWallet) this.keypadWallet();
          this.qrpNext();
          return;
        }
        /* One wallet holding one asset, so there is nothing to pick: a send
         * goes straight to its confirmation, anything else opens a Lightning
         * invoice.
         *
         * This used to ask clOneWallet() and clAsset() — true and 'BITCOIN'
         * since the fork's other wallets went — and fall through to a
         * `payFrom` or `asset` picker when they said otherwise. Neither screen
         * renders anything. Receiving went the same way through clGoRail,
         * whose one rail with a screen of its own is Lightning; the receive
         * screen's NETWORK chip is what chooses Cashu or on chain from there
         * (finding 19). The same two paths, said plainly. */
        if (this.state.flow === 'send') {
          // the other balance, where the picked one cannot cover this and the other can
          if (this.keypadWallet) this.keypadWallet();
          this.setState(p => ({ payFrom: 'BITCOIN', screen: 'sendConfirm', stack: p.stack.concat([p.screen]) }));
        } else {
          /* Dollars offline are asked for by a request in dollars, this
           * phone's own: no invoice and no mint (`openUsdReceive`). */
          this.setState({ asset: 'BITCOIN' });
          this.renderVals().pickLightning();
        }
      },
      pickLightning: () => { this.setState(p => ({ network: 'LIGHTNING', depositVia: '', screen: 'confirm', stack: p.stack.concat([p.screen]) })); this.openReceive(); },
      keys: keys, del: () => this.press('del'),
      amountDisplay: s.unit === 'SATS' ? '₿ ' + (s.amount === '' ? '0' : this.display()) : '$ ' + this.display(),
      /* The other unit, under the one being typed.
       *
       * Built from the keypad rather than from any screen's own figure — an
       * earlier definition took its number from elsewhere and sat stale while
       * this one changed. No price means no line, which is the same rule
       * wantedSats follows rather than inventing a rate. */
      amountSub: (() => {
        /* Offline, asking to be paid, there is no second figure: this phone is
         * not converting, so it has no sats to show. The payer's phone says
         * what the amount makes and this phone agrees to it or does not
         * (`dollarsOnly`). */
        if (this.dollarsOnly()) return '';
        /* A swap's own line in the other unit: about what the mint's last
         * rate would give, or, typed in the unit that does not leave, what
         * leaves (26i-swap.js). */
        if (s.flow === 'swap') return this.swapEstimate();
        // a card's own dollars: exact, and no second figure
        if (this.keypadLocked && this.keypadLocked()) return '';
        /* A dollar balance: the figure in the other unit, at the price the
         * sats are put into cents at (`centsTyped`); none without one. */
        if (this.usdKeypad && this.usdKeypad()) {
          const upx = this.unitPx();
          if (!upx) return '';
          const v = parseFloat(s.amount) || 0;
          return s.unit === 'SATS' ? '$ ' + this.usd(this.centsTyped() / 100) : '₿ ' + this.group(Math.round(v / upx * 1e8));
        }
        const px = this.satUsd();
        if (!px) return '';
        const sats = this.wantedSats() || 0;
        return s.unit === 'SATS'
          ? '$ ' + this.usd(sats * px)
          : '₿ ' + this.group(sats);
      })(),
      /* Hidden, not removed: it is a 46px circle above the keypad, and taking
       * it out of the flow moves every key under the thumb mid-entry — the
       * same reason PASTE ECASH is hidden rather than dropped. */
      /* Always there for a receive or a send, in either balance, online or not (the owner, 2026-10-22). Only a card's
       * own dollar amounts have none (`keypadLocked`). */
      swapVis: (this.keypadLocked && this.keypadLocked()) ? 'hidden' : 'visible',
      swapPE: (this.keypadLocked && this.keypadLocked()) ? 'none' : 'auto',
      toggleUnit: () => this.toggleUnit(),
      // a token carries its own amount, so the two are alternatives
      // gone entirely once there is an amount, back when the field is cleared:
      // a token carries its own value, so the two cannot both be true
      // hidden rather than removed: taking it out of the flow moves the keypad
      // and the amount under the user's thumb mid-entry
      // receiving only: there is nothing to paste into a payment you are making
      pasteSlot: false,
      // NEXT sits on the same line as home's menu button either way — the
      // paste button below it is 56px plus a 10px gap, so the padding absorbs
      // the difference when it is not there
      // NEXT sits where SHARE does on the receive invoice screen
      // (CHANGE EXCHANGE takes the room under NEXT that a send leaves: 26q-bank.js)
      amtPad: s.flow !== 'send' ? '7px 28px 26px' : (this.bankShortHere && this.bankShortHere()) ? '7px 28px 4px' : '7px 28px 70px',
      pasteVis: parseFloat(s.amount) > 0 ? 'hidden' : 'visible',
      pastePE: parseFloat(s.amount) > 0 ? 'none' : 'auto',
      ecashInk: !(parseFloat(s.amount) > 0) ? 'var(--ink)' : 'rgba(var(--ink-rgb),.3)',
      ecashBorder: !(parseFloat(s.amount) > 0)
        ? 'rgba(var(--acc-rgb),.6)' : 'rgba(var(--ink-rgb),.12)',
      ecashCur: !(parseFloat(s.amount) > 0) ? 'pointer' : 'default',
      scanEcash: () => this.scanEcashToken(),
      // tokenMode is not cleared on the way out of the send flow, so it has to
      // be read together with the flow — otherwise generating once leaves the
      // wrong button on the receive screen
      // Token mode has no recipient by definition, so a recipient is what ends
      // it. Keying on the flow alone left an lnurl send showing GENERATE
      // ECASH TOKEN, because that is a send too.
      tokenMode: !!s.tokenMode && s.flow === 'send' && !s.recipient,
      notTokenMode: !(s.tokenMode && s.flow === 'send' && !s.recipient),
      makeCta: s.makeBusy ? 'MAKING\u2026' : 'GENERATE ECASH TOKEN',
      makeInk: parseFloat(s.amount) > 0 ? 'var(--ink)' : 'rgba(var(--ink-rgb),.3)',
      makeBorder: parseFloat(s.amount) > 0
        ? 'rgba(var(--acc-rgb),.6)' : 'rgba(var(--ink-rgb),.12)',
      makeCur: parseFloat(s.amount) > 0 ? 'pointer' : 'default',
      makeEcash: () => this.makeEcashToken(),
      pasteEcash: () => this.pasteEcashToken(),
      nextAnim: (val > 0 && !sendOver) ? 'shineLoopFur 3.4s cubic-bezier(.32,0,.28,1) 3s infinite' : 'none',
      amountInk: sendOver ? '#FF5C5C' : 'var(--acc)',
      sendOverShown: sendOver ? '1' : '0',
      /* The room under the amount holds its two warnings; where neither shows (a card's NO PIN AMOUNT with a fresh price), most of it goes, and the
       * space is shared above the amount and below its sats line, so the two sit in the middle of the area between the rule and the swap. */
      amtRoom: /^cardSuNoPin(Tx)?$/.test(String(s.flow)) && !this.keypadStale() ? '23px' : '78px',
      amtRoomBottom: /^cardSuNoPin(Tx)?$/.test(String(s.flow)) && !this.keypadStale() ? 'auto' : '0',
      keysTop: /^cardSuNoPin(Tx)?$/.test(String(s.flow)) && !this.keypadStale() ? '0' : 'auto',
      sendOverLabel: sendHeld ? 'PENDING WITH THE MINT' : 'MORE THAN YOUR BALANCE',
      // withdrawing from a card, the ceiling is the card's and the line says so; and paying from one (`fcOutMode`)
      ...((s.flow === 'cardWd' || ((s.flow === 'send' || s.flow === 'onchain') && this.fcOutMode && this.fcOutMode())) ? { sendOverLabel: 'MORE THAN THE CARD HOLDS' } : {}),
      // adding to one, the card has no room for the amount: its limit, not the phone's
      ...(s.flow === 'cardAdd' && c.roomOver ? { sendOverLabel: 'MORE THAN THE CARD CAN TAKE' } : {}),
      // a swap: what arrives and the fee on top are more than the balance it leaves, and the line says what would fit
      ...(s.flow === 'swap' ? { sendOverLabel: (sendOver && this.swapShortLabel && this.swapShortLabel()) || 'NOT ENOUGH' } : {}),
    };
  }
