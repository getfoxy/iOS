
  /* depConfirm, sendConfirm: one shell, filled in by confirmSpec(). */
  /** @param {RenderContext} c */
  renderConfirmShell(c) {
    const { s, sc } = c;
    const cf = CONFIRM_SCREENS.indexOf(sc) >= 0 ? this.confirmSpec() : {};
    /* The confirmations of the keeper's 2026-11-06 design (1k, 1l, 1m): the figures stacked down the middle, the last of
     * them in the accent, MORE DETAILS where the spec has details (a transfer's, for now), and PAYING FROM as a pill at the
     * foot. A spec with no `stack` is drawn as it always was. */
    const stack = (Array.isArray(cf.stack) && cf.stack.length) ? cf.stack : null;
    const details = (stack && Array.isArray(cf.details) && cf.details.length) ? cf.details : null;
    const moreOpen = !!details && s.cfMore === sc;
    const from = stack ? (cf.from || null) : null;
    return {
      // ---- CONFIRM shell: title, amount, rows, cta. One block renders them all ----
      isConfirmShell: CONFIRM_SCREENS.indexOf(sc) >= 0,
      cfTitle: cf.title || '',
      cfTitleInk: cf.titleInk || 'var(--ink)',
      /* The title between the round buttons, level with them (CONFIRM PAYMENT
       * at a mint with two balances), or under them as everywhere else. */
      // (level with them on the new confirmations, as drawn)
      cfTitleUp: !!cf.titleUp || !!stack,
      cfTitleDown: !cf.titleUp && !stack,
      // the new confirmations' stack: each label over its figure, 48px, the last 68px in the accent, a name 24px
      cfStackShown: !!stack,
      cfOldShown: !stack,
      cfStack: (stack || []).map((x) => ({
        label: String(x.label || ''), value: String(x.value == null ? '' : x.value),
        // (a long figure a size down, so it stays on one line in the phone's width)
        size: x.small ? '24px' : x.big ? (String(x.value).length <= 8 ? '68px' : String(x.value).length <= 10 ? '56px' : '44px')
          : (String(x.value).length <= 10 ? '48px' : String(x.value).length <= 13 ? '38px' : '30px'),
        ink: x.ink || (x.big ? 'var(--acc)' : 'var(--ink)'),
        sub: String(x.sub || ''), subShown: !!x.sub,
      })),
      // MORE DETAILS, closed until tapped, and the grid it opens: two to a row, a wide one across both
      cfMoreShown: !!details,
      cfMoreOpen: moreOpen,
      cfMoreRot: moreOpen ? 'rotate(180deg)' : 'rotate(0deg)',
      cfMoreTap: () => this.cfMoreToggle(),
      cfDetails: (details || []).map((d) => ({ label: String(d.label || ''), value: String(d.value == null ? '' : d.value),
        span: d.wide ? '1 / -1' : 'auto' })),
      cfDetailNote: details ? String(cf.detailNote || '') : '',
      cfDetailNoteShown: !!details && !!cf.detailNote,
      // PAYING FROM at the foot: the pill names the balance that pays, and opens the choice where there is one
      cfFromShown: !!from,
      cfFromWord: from ? String(from.word || '') : '',
      cfFromMany: !!(from && from.go),
      cfFromGo: (from && from.go) || (() => {}),
      cfFromCursor: (from && from.go) ? 'pointer' : 'default',
      // the WALLET button, last under the rows: which balance pays, and the way to change it
      // (not on the new confirmations: PAYING FROM's pill is their way to change it)
      cfWalletShown: !!cf.wallet && !stack,
      cfWalletWord: (cf.wallet || {}).word || '',
      // WALLET between a mint's two balances; PAY FROM where there is a choice of mints (26l-pay-from.js)
      cfWalletLabel: (cf.wallet || {}).label || 'WALLET',
      cfWalletGo: (cf.wallet || {}).go || (() => {}),
      cfSubtitle: cf.subtitle || '',
      cfSubShown: cf.subtitle ? '1' : '0',
      /* The four digits the two people compare, above the amount and the same
       * size as it, matching where the receiver's screen shows them. Only for
       * the payment that actually came over the tap — `recipient` being the
       * very invoice that crossed the link is what says so. */
      /* Or any confirmation that names the code itself (`code`): on every
       * confirmation with four digits they are the first section, DELIVERED
       * TO, above the amount. */
      cfCodeUp: !!cf.code || !!(s.tapCode && s.tapInvoice && s.recipient === s.tapInvoice),
      cfCode: cf.code || s.tapCode || '',
      cfAmountLabel: cf.amountLabel || '',
      cfAmount: cf.amount || '',
      cfAmountInk: cf.amountInk || 'var(--acc)',
      cfAmountSub: cf.amountSub || '',
      cfAmountSubShown: !!cf.amountSub,
      /* A payment across units: the one line under the amount that says how far
       * it is from what the ask would be at the asker's price, amber at 2 % or
       * more between the prices (26k-price-line.js, `priceDiffLine`): then it
       * is the app's amber notice, the box with the warning sign. */
      cfDiff: (cf.diffLine && cf.diffLine.text) || '',
      cfDiffShown: !!(cf.diffLine && cf.diffLine.text && !cf.diffLine.amber),
      cfDiffAmberShown: !!(cf.diffLine && cf.diffLine.text && cf.diffLine.amber),
      cfDiffInk: 'rgba(var(--ink-rgb),.55)',
      cfRows: cf.rows || [],
      cfChipBg: cf.warn ? 'rgba(255,92,92,.14)' : 'rgba(var(--acc-rgb),.12)',
      cfChipInk: cf.warn ? '#FF5C5C' : 'var(--acc-ink)',
      // a check when things are fine, a bar and a dot when they are not
      cfChipIcon: cf.warn ? 'M12 6.6v7.4M12 17.4v.3' : 'M4.5 12.5 10 18 19.5 7',
      // the mint-origin line was removed; the element remains for cf.warn
      cfChip: cf.warn || cf.chip || '',
      // the origin line is a chip too, so it has to open the same gate
      cfChipShown: !!cf.warn || !!cf.chip,
      // the top-right X: the way out of a screen whose second button is a note
      cfCloseShown: !!cf.close,
      cfClose: cf.close || (() => {}),
      cfCloseHidden: !cf.close,
      cfSecondaryShown: !!cf.secondary,
      cfSecondaryLabel: (cf.secondary || {}).label || '',
      cfSecondary: (cf.secondary || {}).go || (() => {}),
      cfSecBg: 'var(--surface)',
      cfSecInk: 'var(--ink)',
      cfSecBorder: (cf.secondary || {}).filled ? '1.5px solid rgba(var(--acc-rgb),.7)' : '1.5px solid rgba(var(--ink-rgb),.16)',
      cfSecSh: 'inset 0 2px 0 rgba(255,255,255,.14),inset 0 -3px 0 rgba(0,0,0,.16),0 9px 18px rgba(0,0,0,.26)',
      cfCtaLabel: cf.cta || '',
      // a quote being asked for, or a payment underway: the button says so
      cfCtaBusy: !!cf.ctaBusy,
      /* 'money' is the owner's green, whatever the accent: money moves when it
       * is pressed (SWAP, 26i-swap.js). */
      cfCtaBg: cf.ctaTone === 'warn' ? '#F7931A' : cf.ctaTone === 'money' ? '#3AB54A' : 'var(--acc)',
      cfCtaInk: cf.ctaTone === 'warn' ? '#2b1e05' : cf.ctaTone === 'money' ? '#0B1A0E' : CTA_INK(s),
      cfCtaGlow: cf.ctaTone === 'warn' ? 'rgba(247,147,26,.3)' : cf.ctaTone === 'money' ? 'rgba(58,181,74,.32)' : 'rgba(var(--acc-rgb),.32)',
      cfGo: cf.go || (() => {}),
    };
  }

  /* MORE DETAILS, tapped: open on this screen, or closed again. */
  cfMoreToggle() {
    const sc = this.state.screen;
    this.setState({ cfMore: this.state.cfMore === sc ? '' : sc });
  }

  /* 1l and 1m, from a payment's own figures: RECEIVER GETS, FEE, PAYING in the accent (red where the spec's amount is), and
   * RECEIVER where there is one to name; PAYING FROM as the pill at the foot, which opens PAY FROM, or the WALLET choice at a
   * mint with two balances, where there is a choice (`o.go`) and opens nothing where there is not. No note button: the
   * design has none (a confirmation at a mint with two balances had none already); a note already written is drawn. */
  cfPayLook(spec, o) {
    const _tx = (v) => (typeof v === 'string' && typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(v) : v);
    const red = spec.amountInk === '#FF5C5C';
    /* Each { label, value }: `big` the last, 68px in the accent (red where it cannot be paid), `small` a name or an invoice at
     * 24px, `sub` a line under it. */
    /** @type {Array<{ label: string, value: string, big?: boolean, small?: boolean, ink?: string, sub?: string }>} */
    const stack = [
      { label: 'RECEIVER GETS', value: _tx(String(o.gets || '')), sub: o.getsSub || '' },
      { label: 'FEE', value: _tx(String(o.fee || '')) },
      { label: 'PAYING', value: _tx(String(o.paying || spec.amount || '')), big: true, ink: red ? '#FF5C5C' : 'var(--acc)', sub: o.payingSub || '' },
    ];
    if (o.receiver) stack.push({ label: 'RECEIVER', value: String(o.receiver), small: true });
    // a note already written travels with the payment, so it is drawn; there is no button to add one (as drawn)
    const note = String((this.state && this.state.note) || '').trim();
    if (note) stack.push({ label: 'NOTE', value: note, small: true });
    // back and the X, as drawn: the X home where the spec has no way out of its own
    const look = Object.assign({}, spec, { stack: stack, from: { word: o.word || '', go: o.go || null },
      close: spec.close || (() => this.setState({ screen: 'home', stack: [] })) });
    delete look.secondary;
    return look;
  }

  /* The BLOCKED screens: an action that did not happen, and why. */
  /** @param {RenderContext} c */
  renderBlocked(c) {
    const { sc } = c;
    return {
      // ---- send: a failure state that fires before money moves ----
      // every blocked or reversed action lands here — the chip is part of the template
      isBlocked: !!BLOCKED[sc],
      blockedTitle: (BLOCKED[sc] || {}).title,
      blockedReason: (BLOCKED[sc] || {}).reason,
      blockedChip: (BLOCKED[sc] || {}).chip,
      blockedRetryLabel: (BLOCKED[sc] || {}).retry,
      blockedAmount: (BLOCKED[sc] || {}).showAmount ? this.sendAmountText() : '',
      blockedIsFail: (BLOCKED[sc] || {}).tone !== 'warn',
      blockedIsWarn: (BLOCKED[sc] || {}).tone === 'warn',
      blockedInk: (BLOCKED[sc] || {}).tone === 'warn' ? 'var(--btc-ink)' : '#FF5C5C',
      blockedGlyphBg: (BLOCKED[sc] || {}).tone === 'warn' ? 'rgba(247,147,26,.16)' : 'rgba(255,92,92,.14)',
      blockedRetry: () => this.setState({ screen: (BLOCKED[sc] || {}).back || 'amount' }),
      // (in the till, its SET AMOUNT: 26m-till.js, `homeState`)
      blockedClose: () => this.setState(Object.assign({ screen: 'home', stack: [], amount: '', asset: '', flow: 'receive', unit: 'USD' }, this.state.till ? this.homeState() : {})),
    };
  }

  /* CURRENCY, WALLET, and the last step of setting up: the screens that say
   * which of two balances, at a mint that issues dollars and bitcoin.
   *
   *   currency    "What do you want to receive?" (or send): two big cards with
   *               what each balance holds. Asked once for each kind of flow.
   *   walletPick  "Pay $ 10.00 from": the same cards from CONFIRM PAYMENT's
   *               WALLET button, a balance that cannot cover it greyed and
   *               saying so.
   *   holdChoice  CURRENCIES, "At <the mint>": Dollars, Bitcoin or Both, once,
   *               after every other first step, and from the menu; NEXT where
   *               the one chosen leaves money in the other (10-pin.js).
   *   payFrom     "Pay ₿ 1,000 from": with enough at more than one mint, a
   *               row for each balance that could pay, cheapest first and
   *               chosen, with NEXT (26l-pay-from.js, `pfRows`).
   *
   * Frost is dollars, fur is bitcoin, slate is both: the home's own pills. */
  /** @param {RenderContext} c */
  renderCurrency(c) {
    const { s, sc } = c;
    const pick = sc === 'walletPick';
    const SHADOW = 'inset 0 2px 0 rgba(255,255,255,.35),inset 0 -4px 0 rgba(0,0,0,.18),0 10px 24px rgba(0,0,0,.3)';
    const LOOK = {
      usd: { bg: 'radial-gradient(circle at 18% 30%,rgba(255,255,255,.07) 0 1.2px,transparent 1.2px),'
        + 'radial-gradient(circle at 62% 70%,rgba(255,255,255,.06) 0 1.2px,transparent 1.2px),linear-gradient(160deg,#D6EEF7,#B9DCEA)',
        ink: '#10161B', inkRgb: '16,22,27', blend: 'normal', edge: 'rgba(255,255,255,.22)', badgeBg: '#FFFFFF', badgeInk: '#10161B', sym: '$' },
      sat: { bg: "linear-gradient(160deg,rgba(255,255,255,.18) 0%,rgba(255,255,255,0) 45%,rgba(0,0,0,.22) 100%),"
        + "url('foxy-fur.webp') center/150% auto no-repeat,linear-gradient(160deg,#F2742B,#D9561A)",
        ink: '#FFFFFF', inkRgb: '255,255,255', blend: 'normal,soft-light,normal', edge: 'rgba(255,255,255,.22)', badgeBg: '#FFF6EE', badgeInk: '#E8622A', sym: '₿' },
      grey: { bg: 'linear-gradient(160deg,#2A3034,#1C2124)', ink: 'rgba(255,255,255,.55)', inkRgb: '255,255,255',
        blend: 'normal', edge: 'rgba(255,255,255,.1)', badgeBg: 'rgba(255,255,255,.14)', badgeInk: 'rgba(255,255,255,.55)' },
    };
    // (setting up a Foxy Card: what the card will hold, `fcUnitAsk`; nothing of this phone's own choice is written for it)
    const cardFlow = s.currencyFlow === 'card';
    /* (a card of software 1.23 asked which of its currencies, 26f-flashcard.js `fcPickUnit`: its own question, its own balances, and a
     * currency that cannot do what is asked greyed with why: `curCard` { question, foot, bal, short, mark }) */
    const cc = cardFlow ? (s.curCard || null) : null;
    const flow = s.currencyFlow === 'receive' ? 'receive' : 'send';
    const current = pick ? (this.walletNow('send') || 'sat') : '';
    const off = this.offlineNow();
    // on WALLET, a balance that cannot cover this payment is greyed, and says so
    const whyNot = (u) => {
      if (cc) return (cc.short && cc.short[u]) || '';
      if (!pick) return '';
      if (off && u !== current) return 'NEEDS A CONNECTION';
      return this.quoteFits(u) === false ? 'NOT ENOUGH FOR ' + this.sendAmountText() : '';
    };
    const balanceText = (u) => {
      // (the card's, dollars with their sats under them and bitcoin with its dollars, at the market price)
      if (cc && cc.bal) {
        const m = Math.round(Number(cc.bal[u]) || 0), r = this.satUsd ? this.satUsd() : 0;
        if (u === 'usd') return this.unitFigure(m, 'usd');
        return r ? '$ ' + this.usd(m * r) : this.unitFigure(m, 'sat');
      }
      const n = this.unitBalance(u);
      if (u === 'usd') return this.unitFigure(n, 'usd');
      // bitcoin as its dollar worth alone where there is a price (the owner: "show the dollar amount only"), its sats otherwise
      return (this.satUsd && this.satUsd()) ? '$ ' + this.usd(n * this.satUsd()) : this.unitFigure(n, 'sat');
    };
    // (a card's set-up asks from its own list, FC_SETUP_UNITS in 26j-card-wheel.js)
    const units = (cardFlow && Array.isArray(this.FC_SETUP_UNITS)) ? this.FC_SETUP_UNITS.filter((u) => !!LOOK[u]) : ['usd', 'sat'];
    /* A card of software 1.23 being set up (`curBoth`, `fcSuUnit`): BOTH is a third card of the same shape, in the slate of home's
     * buttons, its two balances on the one line where the others say CURRENT BALANCE. Three cards are drawn a size smaller to fit. */
    const both = cardFlow && !cc && !!s.curBoth;
    if (both) {
      LOOK.both = { bg: 'linear-gradient(160deg,var(--slate-a),var(--slate-b))', ink: 'var(--ink)', inkRgb: 'var(--ink-rgb)', blend: 'normal',
        edge: 'var(--slate-edge)', badgeBg: 'rgba(var(--ink-rgb),.12)', badgeInk: 'var(--ink)', sym: '$\u20bf' };
      units.push('both');
    }
    const three = units.length > 2;
    const setUp = cardFlow && !cc;
    // a receive's question shows no balances either (the design's rule): what is held says nothing about what to receive
    const receiving = !cardFlow && s.flow === 'receive';
    /* A card's set-up, as designed: tall tiles with the badge and the word and nothing else, and BOTH split between the two,
     * dollars' frost and bitcoin's fur. */
    if (both && setUp) {
      LOOK.both = { bg: 'linear-gradient(115deg,#D6EEF7 0%,#B9DCEA 49.8%,transparent 50.2%),' + LOOK.sat.bg, ink: '#FFFFFF', inkRgb: '255,255,255',
        blend: 'normal,' + LOOK.sat.blend, edge: 'rgba(255,255,255,.22)', badgeBg: '#FFFFFF', badgeInk: '#10161B', sym: '$\u20bf' };
    }
    /* The tiles' look (the keeper's design of 2026-11-06, "Currency"): dollars in frost, bitcoin in orange, BOTH split between the
     * two, each with its sign large and faint at the right and its word at the bottom left. Their own colours, not LOOK's, which PAY
     * FROM's rows still wear; the question of what to hold wears these too (`holdRows`). */
    const TILE = {
      usd: { bg: 'linear-gradient(160deg,#D6EEF4 0%,#BFE3EC 100%)', ink: '#0F2A33', inkRgb: '15,42,51', blend: 'normal', edge: 'rgba(255,255,255,.22)',
        sign: '$', signInk: 'rgba(15,42,51,.14)' },
      sat: { bg: 'linear-gradient(160deg,#F78A4A 0%,#EB6A2E 55%,#D9561C 100%)', ink: '#1A0A02', inkRgb: '26,10,2', blend: 'normal', edge: 'rgba(255,255,255,.22)',
        sign: '\u20bf', signInk: 'rgba(26,10,2,.16)' },
      both: { bg: 'linear-gradient(105deg,#CDEAF1 0%,#BFE3EC 49.8%,#EB6A2E 50.2%,#D9561C 100%)', ink: '#0A0A0A', inkRgb: '10,10,10', blend: 'normal',
        edge: 'rgba(255,255,255,.22)', sign: '', signInk: 'rgba(15,42,51,.16)' },
      grey: { sign: '', signInk: 'rgba(255,255,255,.08)' },
    };
    // (and the question of what to hold, below: its three choices by the tile each wears)
    const HOLD_TILE = { dollars: 'usd', bitcoin: 'sat', both: 'both' };
    const cards = (sc === 'currency' || pick) ? units.map(u => {
      const tag = u === 'both' ? '' : whyNot(u);
      // (a card's question may mark a currency it still offers, `curCard.mark`: said where a greyed one says why, and not greyed)
      const mark = (!tag && cc && cc.mark && cc.mark[u]) || '';
      const look = Object.assign({}, LOOK[u], TILE[u] || {}, tag ? LOOK.grey : {}, tag ? { signInk: TILE.grey.signInk } : {});
      const chosen = pick && u === current && !tag;
      return Object.assign(look, {
        sym: LOOK[u].sym,
        name: u === 'both' ? 'BOTH' : this.unitWord(u),
        // (setting a card up shows no balances: they would read as what the card already holds)
        balance: (setUp || receiving) ? '' : u === 'both' ? balanceText('usd') + ' \u00b7 ' + balanceText('sat') : balanceText(u),
        labelShown: u !== 'both' && !setUp && !receiving,
        badgePx: setUp ? '60px' : three ? '52px' : '92px', badgeFont: setUp ? (u === 'both' ? '20px' : '30px') : three ? '28px' : '50px',
        nameSize: '40px',
        balSize: three ? '20px' : '24px', gap: setUp ? '8px' : three ? '4px' : '10px', pad: three ? '12px 22px' : '22px',
        radius: '30px',
        /* The tile: its sign large and faint at the right (BOTH has the two, side by side at the top), its word 40px at the bottom
         * left, and under the word, where one is shown, the balance and why it cannot pay. The badge's keys are kept for the
         * questions that still read them; the tiles draw no badge. */
        sign: u === 'both' ? '' : (TILE[u] ? TILE[u].sign : LOOK[u].sym), signOne: u !== 'both', signTwo: u === 'both',
        signA: '$', signB: '\u20bf', signInkA: 'rgba(15,42,51,.16)', signInkB: 'rgba(26,10,2,.18)',
        labelPx: '40px',
        balShown: !setUp && !receiving,
        symOne: !(setUp && u === 'both'), symTwo: setUp && u === 'both',
        // (BOTH's word is in dark ink on its split, as the others', and needs no shadow)
        nameShadow: 'none',
        tag: tag || mark, tagShown: !!(tag || mark),
        shadow: tag ? 'none' : 'inset 0 1px 0 rgba(255,255,255,.35)',
        outline: chosen ? '3px solid var(--ink)' : 'none',
        cursor: tag ? 'default' : 'pointer',
        tap: () => ((cc && tag) ? this.toast(String(cc.why || 'That one cannot do this.'), true) : pick ? this.walletPickChoose(u, tag ? (tag === 'NEEDS A CONNECTION'
          ? 'Your ' + this.unitWord(u).toLowerCase() + ' need a connection to pay this.'
          : 'Your ' + this.unitWord(u).toLowerCase() + ' cannot cover this payment.') : '') : this.currencyPick(u)),
      });
    }) : [];
    const neither = pick && this.quoteFits('usd') === false && this.quoteFits('sat') === false;
    // PAY FROM: the sources as rows in the same looks, and NEXT under them (26l-pay-from.js)
    const pf = sc === 'payFrom';
    const pfOn = pf && !!(this.pfNextOn && this.pfNextOn());
    const holding = s.holdPick || '';
    // a choice of one with money in the other: NEXT, to the swap of it (10-pin.js, `holdSwapFrom`)
    const holdFrom = (sc === 'holdChoice' && this.holdNext && this.holdNext()) ? this.holdSwapFrom() : '';
    const holdHost = sc === 'holdChoice' ? String(this.mintHost() || '') : '';
    const holdFirstRun = sc === 'holdChoice' && !this.walletChoiceNow().hold;
    const HOLD = [
      { key: 'dollars', name: 'DOLLARS', sub: 'Steady. For spending.', look: LOOK.usd },
      { key: 'bitcoin', name: 'BITCOIN', sub: 'For saving.', look: LOOK.sat },
      { key: 'both', name: 'BOTH', sub: 'Two balances, one wallet.',
        look: { bg: 'linear-gradient(160deg,var(--slate-a),var(--slate-b))', ink: '#FFFFFF', inkRgb: '255,255,255',
          blend: 'normal', edge: 'var(--slate-edge)', sym: '$ ₿' } },
    ];
    const FUR_CTA = "radial-gradient(120% 84% at 26% 0%,rgba(255,240,220,.26),rgba(255,240,220,0) 62%),"
      + "linear-gradient(168deg,rgba(247,154,60,.62),rgba(232,98,42,.72) 48%,rgba(194,74,27,.78)),url('foxy-fur.webp')";
    return {
      isCurrency: sc === 'currency' || pick || pf,
      curTitle: pf ? 'PAY FROM' : pick ? 'WALLET' : 'CURRENCY',
      curQuestion: pf ? String(s.payFromAsk || 'Pay from')
        : pick ? 'Pay ' + this.sendAmountText() + ' from'
        : cc ? String(cc.question || '')
        : cardFlow ? 'What will this card hold?'
        : flow === 'receive' ? 'What do you want to receive?' : 'What do you want to send?',
      curCards: cards,
      curCardsFlex: pf ? '0' : '1',
      /* A receive's question (the keeper, 2026-11-27: "too big, too little margin at the bottom"): each tile a fifth smaller, the room
       * left under them, a quarter of the tiles' flex, so they take 80% of the height they took. */
      curRoomShown: sc === 'currency' && receiving && !cc,
      curRowsShown: pf,
      curRows: (pf && this.pfRows) ? this.pfRows(LOOK, SHADOW) : [],
      curNextShown: pf,
      curNext: () => { if (this.pfNext) this.pfNext(); },
      curNextBg: pfOn ? 'var(--acc)' : 'rgba(var(--ink-rgb),.14)',
      curNextFur: pfOn ? FUR_CTA : 'none,none,none',
      curNextInk: pfOn ? '#fff' : 'rgba(var(--ink-rgb),.4)',
      curNextSh: pfOn ? 'inset 0 2px 0 rgba(255,255,255,.4),inset 0 -4px 0 rgba(0,0,0,.16),0 12px 24px rgba(var(--acc-rgb),.34)' : 'none',
      // (the tiles 12px apart, as designed; PAY FROM's empty column as it was)
      curGap: pf ? '16px' : '12px',
      // the question: in grey under the rule on the tiles' screens (as designed); PAY FROM has its title alone (1p)
      curAskAbove: false, curAskBelow: !pf,
      // (the set-up's tiles stand alone, with nothing under them)
      // (PAY FROM has no line under its tiles either: the keeper, 2026-11-06)
      curFootShown: !setUp && !pf && !(flow === 'receive' && !pick && !cc && !both && !cardFlow),
      curTilesOnly: setUp,
      curFoot: pf ? (this.pfFoot ? this.pfFoot() : '')
        : pick
        ? (neither ? 'Neither balance covers this. You hold ' + this.unitFigure(this.unitBalance('usd'), 'usd')
            + ' and ' + this.unitFigure(this.unitBalance('sat'), 'sat') + '.'
          : s.walletAuto ? this.unitWord(current).charAt(0) + this.unitWord(current).slice(1).toLowerCase()
            + ' was chosen for you: your ' + this.unitWord(current === 'usd' ? 'sat' : 'usd').toLowerCase()
            + ' cannot cover this one.'
          : 'The one you pick is remembered for your next payment.')
        : cc ? String(cc.foot || '')
        : both ? 'DOLLARS or BITCOIN: the card holds that one, and ADD FUNDS never asks. BOTH: it holds either, and ADD FUNDS asks which each time.'
        : cardFlow ? 'A card holds one of them. To change it later, RESET the card and set it up again.'
        : flow === 'receive' ? ''
        : 'Asked once. After this, change it with the WALLET button before you pay.',
      curBack: pf ? () => this.pfBack() : () => this.back(),
      curClose: pf ? () => this.pfClose() : () => this.setState({ screen: 'home', stack: [] }),
      /* A receive's question is RECEIVE's first screen (the keeper, 2026-11-27): back, at the top left, is all it has, and it goes home.
       * Not the till's, whose back would only ask it again (`homeState`): its X stays. */
      curCloseShown: !(sc === 'currency' && receiving && !cc && !s.till),
      /* A pencil in that corner, to CURRENCIES and back to the receive (10-pin.js, `holdEditFromReceive`). */
      curEditShown: sc === 'currency' && receiving && !cc && !s.till && this.twoUnitsOn(),
      curEdit: () => this.holdEditFromReceive(),
      curCloseRoom: sc === 'currency' && receiving && !cc && !s.till && !this.twoUnitsOn(),
      isHoldChoice: sc === 'holdChoice',
      // the mint the choice is made at, by its address
      // (the first run's asking names no step and no mint, and the tiles take the room: the keeper, 2026-11-22)
      holdMint: holdFirstRun ? '' : holdHost ? 'At ' + holdHost : '',
      holdSub: holdFirstRun ? 'Which currency would you like to hold? You can change this later.'
        : 'What do you want to hold at this mint? You can change it any time from the menu.',
      holdStep: '',
      holdDoneLabel: holdFrom ? 'NEXT' : 'DONE',
      holdNote: holdFrom ? 'Your ' + this.unitFigure(this.unitBalance(holdFrom), holdFrom) + ' in ' + this.unitWord(holdFrom).toLowerCase()
        + ' is swapped into ' + this.unitWord(holdFrom === 'usd' ? 'sat' : 'usd').toLowerCase() + ' first. You see the fee before anything moves.' : '',
      /* In the currency tiles' look (`TILE`, the keeper's design of 2026-11-06): each choice a tile with its sign faint at the
       * right and its word 40px at the bottom left, the line under it smaller. */
      holdRows: HOLD.map(h => Object.assign({}, h.look, TILE[HOLD_TILE[h.key]], {
        name: h.name, sub: h.sub,
        sign: TILE[HOLD_TILE[h.key]].sign, signOne: h.key !== 'both', signTwo: h.key === 'both',
        signA: '$', signB: '\u20bf', signInkA: 'rgba(15,42,51,.16)', signInkB: 'rgba(26,10,2,.18)',
        labelPx: '40px', radius: '30px',
        // (the one chosen also has a dark halo, outside the tile and in a band inside the ring, so the ring reads on any half of a tile)
        shadow: holding === h.key ? 'inset 0 1px 0 rgba(255,255,255,.35),0 0 0 3px rgba(0,0,0,.55),inset 0 0 0 8px rgba(0,0,0,.45)' : 'inset 0 1px 0 rgba(255,255,255,.35)',
        /* The one chosen is what PAY FROM does for its chosen source: a 4px ring in the accent and the accent's tick, with the
         * white of both on the orange tile and the split one, where the accent would not show; every other tile is dimmed. */
        pickOn: holding === h.key,
        outline: holding === h.key ? '4px solid ' + (h.key === 'dollars' ? 'var(--acc)' : '#FFFFFF') : 'none',
        tickBg: h.key === 'dollars' ? 'var(--acc)' : '#FFFFFF', tickInk: h.key === 'dollars' ? '#FFFFFF' : '#D9561C',
        opacity: (!holding || holding === h.key) ? '1' : '.55',
        tap: () => this.setState({ holdPick: h.key }),
      })),
      holdBack: () => this.holdLater(),
      holdDone: () => this.holdDone(),
      holdDoneBg: holding ? 'var(--acc)' : 'rgba(var(--ink-rgb),.14)',
      holdDoneFur: holding ? FUR_CTA : 'none,none,none',
      holdDoneInk: holding ? '#fff' : 'rgba(var(--ink-rgb),.4)',
      holdDoneSh: holding ? 'inset 0 2px 0 rgba(255,255,255,.4),inset 0 -4px 0 rgba(0,0,0,.16),0 12px 24px rgba(var(--acc-rgb),.34)' : 'none',
    };
  }
