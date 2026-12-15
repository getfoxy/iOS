
  /* switchMint: the mint list. */
  /** @param {RenderContext} c */
  renderMints(c) {
    const { s, sc } = c;
    /* And the till's lists, in the same rows (26p-till-tips.js, `tillListVals`): who its tips go to, a group's shares, and its
     * CASHIER CODES with those that have ended under PAST. Null outside them. */
    const L = (sc === 'switchMint' && s.tillList && this.tillListVals) ? this.tillListVals() : null;
    /* And MY CARDS, a tile for each card this phone owns (26u-my-cards.js, `myCardsVals`): the card's own tiles, SCAN A CARD at the
     * foot in the orange of NEXT (the keeper, 2026-11-27), and the pencil whenever there is a card. Null outside it. */
    const MC = (sc === 'switchMint' && s.myCards && !L && this.myCardsVals) ? this.myCardsVals() : null;
    /* The lists of mints are drawn as tiles (the keeper's design of 2026-11-06, "To which mint?"): the name large, its host, a rule,
     * and under it what is held there. The till's lists of people and codes keep their rows; BANK ACCOUNT's exchanges are tiles too. */
    /* And MY IDS, a tile for each Ecash ID made on this phone, newest first (26o-cashu-id.js, `cidListVals`): the screen scrolls, and
     * has no pencil, no foot and no ADD A MINT. Null outside it. */
    const CI = (sc === 'switchMint' && s.cidList && !L && !MC && this.cidListVals) ? this.cidListVals() : null;
    const tiles = !L;
    /* A card's WITHDRAW TO (`wdPick`) and TRANSFER TO (`fcPick`): the card's own mint first, ticked, then the others, the line under
     * each rule what the crossing there costs where that is asked (26n-card-withdraw-to.js). A tap picks a mint, NEXT goes on. */
    const cardList = tiles && (!!s.wdPick || !!s.fcPick);
    /* HISTORY's question (16-history-lists.js, `goHistMints`): whose history to show. The tiles as switching has them, the mint
     * shown ticked; a tap shows that mint's history and the wallet stays where it is. */
    const histPick = tiles && !!s.histPick && !s.wdPick && !s.fcPick && !s.tillPick && !s.trStep;
    const cardNextOn = cardList && !!this.fcListNextOn && this.fcListNextOn();
    const tillOn = L ? !!L.next.on : MC ? true : cardList ? cardNextOn : s.tillPick === 'set' && !!this.tillSetNow && this.tillSetNow().length > 0;
    const nowLine = L ? L.line
      : CI ? CI.line
      : MC ? ''
      : s.bankPick ? 'Trade your Foxy balance for dollars with one of these exchanges.'
      : histPick ? 'Only the history shown changes. Foxy stays at ' + (this.mintNameOf(window.FoxyWallet && window.FoxyWallet.mintUrl) || ((t) => (typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(t) : t))('its mint')) + '.'
      : s.wdPick ? (this.fcWdLine ? this.fcWdLine() : '')
      : s.tillPick === 'default' ? 'Payments from mints you did not pick are moved here. Invoices are made here.'
      : s.tillPick ? 'Pick every mint this till takes. Payments from other mints cross into the default, the payer paying the fee.'
      : s.fcPick ? 'This card is at ' + this.mintNameOf(s.fc && s.fc.mint) + '. Other mints cost a Lightning fee.'
      : s.trStep === 'from' ? 'Move money between the mints you use.'
      // a removal's question (26s-mint-remove.js): where all of it goes before the mint leaves the list
      : (s.mrMint && s.trStep === 'to') ? 'Everything at ' + this.mintNameOf(s.trFrom) + ' moves to the mint you pick. Then '
        + this.mintNameOf(s.trFrom) + ' leaves your list.'
      : s.trStep === 'to' ? 'Moving from ' + this.mintNameOf(s.trFrom) + '.'
      /* switching: no line, as designed; the mint you are on is the ticked tile, and each tile says what it holds in every unit.
       * Only a phone on no mint is told so, which no tile says. */
      : this.mintHost() ? '' : 'Connected to no mint.';
    /* The pencil at the top right while switching (the keeper's words, 2026-11-07): edit mode puts a bin on each tile and a
     * tick where the pencil was; a tile tapped then switches nothing (26s-mint-remove.js). */
    // plain switching, SWITCH MINT itself: no other job of the list's, and not MY CARDS
    const switching = !MC && !CI && sc === 'switchMint' && tiles && !s.trStep && !s.fcPick && !s.tillPick && !s.wdPick && !s.tillList && !histPick
      && !s.bankPick && !s.mrMint;
    const editable = MC ? MC.canEdit : switching;
    const editing = editable && !!s.mrEdit;
    const FUR = "radial-gradient(120% 84% at 26% 0%,rgba(255,240,220,.26),rgba(255,240,220,0) 62%),"
      + "linear-gradient(168deg,rgba(247,154,60,.62),rgba(232,98,42,.72) 48%,rgba(194,74,27,.78)),url('foxy-fur.webp')";
    return {
      isSwitchMint: sc === 'switchMint',
      mintEditShown: editable,
      mintEditOff: editable && !editing,
      mintEditOn: editing,
      mintEditTap: () => this.mrEditToggle(),
      mintTilesShown: tiles,
      mintRowsShown: !tiles,
      // the tiles sit closer to the screen's edges than the rows did, as designed, and a card's list closer to each other
      mintListPad: tiles ? '22px 18px 12px' : '12px 24px 12px',
      mintListGap: (cardList || MC || CI) ? '12px' : tiles ? '16px' : '12px',
      // the foot holds NEXT, or the till's second button; with neither, only the room the screen's edge wants
      mintFootPad: (L ? (!!L.next.shown || !!L.add.shown) : (cardList || MC || s.tillPick === 'set')) ? '12px 24px 30px' : '0 0 22px',
      // adding a mint belongs to switching, not to picking one to move between
      // (and a removal's TO WHICH MINT?, where the money can go to a mint added now, through the gate as ever)
      mintPickers: !MC && !CI && (!s.trStep || (!!s.mrMint && s.trStep === 'to')) && !s.fcPick && !s.tillPick && !s.wdPick && !s.tillList && !histPick && !s.bankPick,
      /* The same list does three jobs: switching, and the two steps of a
       * transfer between your own mints. */
      /* And a fourth, for a card: which mint it moves to (26f-flashcard.js).
       * `fcPick` says so, and like trStep it is named by whoever opens the
       * list and cleared by every other way in. */
      /* And the till's two (26m-till.js): every mint it takes, ticked, then NEXT (`tillPick` 'set'); then which of those is
       * the default (`tillPick` 'default'). */
      // and a card's WITHDRAW TO (26n-card-withdraw-to.js, `wdPick`): where all of it lands, the cheapest first
      // and SEND's BANK ACCOUNT (26q-bank.js, `bankPick`): the exchanges, in the list's look
      mintTitle: L ? L.title
        : CI ? 'MY IDS'
        : MC ? 'MY CARDS'
        : s.bankPick ? 'BANK ACCOUNT'
        : histPick ? 'WHICH MINT\u2019S HISTORY?'
        : s.wdPick ? 'WITHDRAW TO'
        : s.tillPick === 'default' ? 'DEFAULT MINT'
        : s.tillPick ? 'TILL AT WHICH MINTS?'
        : s.fcPick ? 'TRANSFER TO'
        : s.trStep === 'from' ? 'FROM WHICH MINT?'
        // TRANSFER's second question keeps its words; plain switching, the one these tiles are reached from, is SWITCH MINT
        : s.trStep || s.mrMint ? 'TO WHICH MINT?' : 'SWITCH MINT',
      mintNowLine: nowLine,
      mintNowShown: !!nowLine,
      /* The mint you are on comes first and looks different. It used to be
       * filtered out, which left the screen showing every mint except the one
       * that matters. */
      // (a tile with no shadow of its own has none: the till's, MY CARDS', BANK ACCOUNT's and a card's lists)
      mintRows: (L ? L.rows : CI ? CI.rows : MC ? MC.rows : (() => {
        const all = this.allMints();
        const strip = (u) => String(u || '').replace(/^https?:\/\//, '').replace(/\/+$/, '');
        const row = (m, here) => {
          const pile = this.mintPile(m.url);
          const busy = s.mintBusy === m.url.replace(/\/+$/, '');
          // "not answering since 10:42", once the wallet counts it down (11-mint-risk.js)
          const downText = this.mintDownText(m.url);
          /* Working offline, a mint whose keysets are not on this phone cannot
           * be connected to. Greyed out, with the reason under its name, and a
           * tap says it rather than doing nothing. */
          const reach = this.mintReachable(m.url);
          /* The tile's line: what is held there, the sat sign and the sats, then each other unit ('25,066 + $10.33'), and what it all
           * comes to in dollars ('≈ $29.12') where there is a price and nothing in a unit that has none. */
          const rate = (this.satUsd && this.satUsd()) || 0;
          const dol = (v) => '$' + (this.usd ? this.usd(v) : v.toFixed(2));
          const held = (pile.units || []).filter(b => b && b.amount > 0);
          const satSign = pile.sats > 0 || !held.length;
          const usdOnly = held.every(b => b.unit === 'usd');
          const cents = held.reduce((n, b) => n + (b.unit === 'usd' ? Number(b.amount) || 0 : 0), 0);
          const balMain = (satSign ? [this.group(pile.sats)] : []).concat(held.map(b => b.unit === 'usd' ? dol(b.amount / 100) : this.unitMoney(b.amount, b.unit))).join(' + ');
          const balAbout = (rate > 0 && usdOnly && pile.sats > 0) ? '\u2248 ' + dol(pile.sats * rate + cents / 100) : '';
          return {
            name: m.name, host: m.host,
            big: String(m.name || '').toUpperCase(),
            // under the rule: the balance, or a word in grey (CONNECTING…), or a fee (a card's lists, 26n-card-withdraw-to.js), or nothing
            lineBal: !busy, lineWait: busy, lineFee: false,
            // (under HIDE BALANCE, dots for every figure: outside review of Build 32, L11)
            balSym: satSign && !s.hidden, balMain: s.hidden ? '\u2022\u2022\u2022\u2022\u2022\u2022' : balMain, balAbout: s.hidden ? '' : balAbout,
            balAboutShown: !!balAbout && !s.hidden,
            wait: busy ? 'CONNECTING\u2026' : '', fee: '', feeNote: '', feeNoteShown: false,
            linePad: cardList ? '12px' : '16px',
            nameSize: cardList ? '32px' : '38px', hostSize: cardList ? '16px' : '17px',
            pad: cardList ? '20px 22px' : '24px 22px', radius: cardList ? '26px' : '28px', gap: cardList ? '14px' : '18px',
            /* SWITCH MINT's tiles are buttons, and look it (the keeper, 2026-11-27: they blended in): the app's raised button, the
             * edge and shadow of REMOVE FROM MY CARDS and CONNECT TO PHONE. The other jobs of the list keep their flat tiles. */
            edge: here ? '2px' : switching ? '1.5px' : '1px',
            sh: switching ? 'inset 0 2px 0 rgba(255,255,255,.14),inset 0 -3px 0 rgba(0,0,0,.16),0 9px 18px rgba(0,0,0,.26)' : 'none',
            // (a mint's history is on this phone: one that cannot be reached is not greyed when it is history that is asked)
            dim: (reach || histPick) ? '1' : '0.4',
            down: !!downText, downText: downText,
            initial: m.name.slice(0, 1).toUpperCase(),
            tint: m.tint,
            logo: m.logo ? "url('" + m.logo + "')" : 'none',
            here: here, notHere: !here,
            // edit mode's bin (26s-mint-remove.js `mrTrash`)
            trash: editing, trashTap: () => this.mrTrash(m.url),
            text: busy ? 'CONNECTING\u2026' : pile.text,
            ink: (here || busy) ? 'var(--acc-ink)' : pile.ink,
            busy: busy,
            // (on the fill of the menu's rows, a shade lighter than the screen's own tiles)
            bg: here ? 'rgba(var(--acc-rgb),.12)' : switching ? 'rgba(var(--ink-rgb),.1)' : 'var(--surface)',
            border: here ? 'var(--acc)' : switching ? 'rgba(var(--ink-rgb),.16)' : 'rgba(var(--ink-rgb),.12)',
            // tapping the one you are already on should do nothing at all
            tap: editing ? (() => {})
              : histPick ? (() => this.histMintPick(m.url))
              : !reach ? (() => this.offlineNo('Switching to ' + m.name))
              : s.tillPick === 'default' ? (() => this.tillMintPick(m.url))
              : s.tillPick ? (() => this.tillSetToggle(m.url))
              : s.fcPick ? (() => this.fcSwitchPick(m.url))
              : s.trStep ? (() => this.trPick(m.url)) : here ? (() => {})
              // a mint only visited asks the lock before it is added (09-melt-paste-switch.js `mintTileTap`)
              : (() => this.mintTileTap(m.url)),
          };
        };
        /* The till's questions: the mints this phone uses (26m-till.js `tillMints`), the one it is on first, each ticked or
         * not in the look of the mint you are on; then only the ticked, to pick the default from. */
        if (s.tillPick) {
          const use = this.tillMints ? this.tillMints() : all;
          const ordered = use.filter(m => this.onMint(m.url)).concat(use.filter(m => !this.onMint(m.url)));
          if (s.tillPick === 'default') return ordered.filter(m => this.tillTicked(m.url)).map(m => row(m, false));
          return ordered.map(m => row(m, this.tillTicked(m.url)));
        }
        if (s.bankPick) return this.bankRows ? this.bankRows() : [];
        // HISTORY's: every mint, the one on first, the one whose history is shown ticked
        if (histPick) {
          const shown = String((this.histShown && this.histShown().mint) || '').replace(/\/+$/, '');
          const ticked = (m) => !!shown && m.url.replace(/\/+$/, '') === shown;
          /* And the mints removed from the list (26s-mint-remove.js `mrRemovedMints`), after the rest and greyed, REMOVED under
           * the name: their history stays, and so does anything left there, which their tile shows. */
          const gone = (this.mrRemovedMints ? this.mrRemovedMints() : []).map(m => Object.assign(row(m, ticked(m)), {
            host: ((t) => (typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(t) : t))('REMOVED') + ' \u00b7 ' + m.host, dim: '0.55',
          }));
          return all.filter(m => this.onMint(m.url)).concat(all.filter(m => !this.onMint(m.url))).map(m => row(m, ticked(m))).concat(gone);
        }
        if (s.wdPick) return this.fcWdRows ? this.fcWdRows(row) : [];
        // a card's TRANSFER TO (26n-card-withdraw-to.js), each other mint with what the move there costs
        if (s.fcPick) return this.fcMoveRows ? this.fcMoveRows(row) : [];
        if (s.trStep === 'from') {
          // only mints with something at them can be moved from (dollars too: a mint holding only dollars is one to move from)
          return all.filter(m => this.mintPile(m.url).sats > 0 || (this.mintPile(m.url).units || []).some(b => b && b.unit === 'usd' && b.amount > 0))
            .map(m => row(m, false));
        }
        if (s.trStep === 'to') {
          const from = String(s.trFrom || '').replace(/\/+$/, '');
          return all.filter(m => m.url.replace(/\/+$/, '') !== from).map(m => row(m, false));
        }
        return all.filter(m => this.onMint(m.url)).map(m => row(m, true))
          .concat(all.filter(m => !this.onMint(m.url)).map(m => row(m, false)));
      })()).map(r => Object.assign({ sh: 'none' }, r)),
      // NEXT under the till's set list: the fur once a mint is ticked, grey and nothing before (26m-till.js, `tillSetNext`)
      // (and under a card's WITHDRAW TO and TRANSFER TO, in fur once a mint it can go to is picked: 26n-card-withdraw-to.js, `fcListNext`)
      // (and MY CARDS' SCAN A CARD, the phone's sheet for a card: `myCardsAdd`)
      tillNextShown: L ? !!L.next.shown : !!MC || cardList || s.tillPick === 'set',
      tillNext: L ? L.next.tap : MC ? () => this.myCardsAdd() : cardList ? () => this.fcListNext() : () => this.tillSetNext(),
      tillNextLabel: L ? L.next.label : MC ? 'SCAN A CARD' : 'NEXT',
      // the till's lists' second button (ADD, PASTE AN ECASH ID), and CASHIER CODES' PAST
      tillAddShown: !!(L && L.add.shown),
      tillAddLabel: L ? L.add.label : '',
      tillAdd: L ? L.add.tap : () => {},
      tillPastShown: !!(L && L.past.length),
      tillPastRows: L ? L.past : [],
      // the heading over them: PAST, or SEND ALL's NOT INCLUDED
      tillPastLabel: (L && L.pastLabel) || 'PAST',
      tillNextBg: tillOn ? 'var(--acc)' : 'rgba(var(--ink-rgb),.14)',
      tillNextFur: tillOn ? FUR : 'none,none,none',
      tillNextInk: tillOn ? '#fff' : 'rgba(var(--ink-rgb),.4)',
      tillNextSh: tillOn ? 'inset 0 2px 0 rgba(255,255,255,.4),inset 0 -4px 0 rgba(0,0,0,.16),0 12px 24px rgba(var(--acc-rgb),.34)' : 'none',
      scanOtherMint: () => this.scanOtherMint(),
      // past the lock where one is set (09-melt-paste-switch.js `mintGate`)
      typeOtherMint: () => this.typeMintGated(),
    };
  }

  /* newMint: a token from a mint this wallet has no balance at. */
  /** @param {RenderContext} c */
  renderNewMint(c) {
    const { s, sc } = c;
    const keepName = s.nmInfo ? this.mintNameOf(s.nmInfo.mint) : '';
    return {
      isNewMint: sc === 'newMint',
      nmSats: s.nmInfo ? (this.nmUnit() ? this.unitMoney(s.nmInfo.amount, s.nmInfo.unit) : this.group(s.nmInfo.sats) + ' sats') : '\u2014',
      nmHost: s.nmInfo ? String(s.nmInfo.mint).replace(/^https?:\/\//, '') : '',
      // a range, because the reserve and the margin usually come back
      nmFee: s.nmPlan
        ? (s.nmPlan.feeMin === s.nmPlan.feeMax
            ? this.group(s.nmPlan.feeMax) + ' sats'
            : 'between ' + this.group(s.nmPlan.feeMin) + ' \u2013 '
              + this.group(s.nmPlan.feeMax) + ' sats')
        : '\u2014',
      // the floor: the quote reserves for the worst case, and change comes back
      nmNetBig: this.nmUnit() ? this.unitMoney(s.nmInfo.amount, s.nmInfo.unit) : s.nmPlan ? 'at least ' + this.group(s.nmPlan.net) + ' sats' : '\u2014',
      // dollars under every figure, always — sats alone mean little to most
      nmSatsUsd: s.nmInfo ? (this.nmUnit() ? this.unitLabel(s.nmInfo.unit) + ' ecash' : '$ ' + this.usd(s.nmInfo.sats * this.satUsd())) : '\u2014',
      nmFeeUsd: s.nmPlan
        ? (s.nmPlan.feeMin === s.nmPlan.feeMax
            ? '$ ' + this.usd(s.nmPlan.feeMax * this.satUsd())
            : '$ ' + this.usd(s.nmPlan.feeMin * this.satUsd()) + ' \u2013 $'
              + this.usd(s.nmPlan.feeMax * this.satUsd()))
        : '\u2014',
      nmNetUsd: this.nmUnit() ? 'kept at that mint' : s.nmPlan ? '$ ' + this.usd(s.nmPlan.net * this.satUsd()) : '\u2014',
      // an error, a step or another unit's note; nothing otherwise
      nmNote: s.nmErr || s.nmStage || this.nmUnitNote() || '',
      nmNoteInk: s.nmErr ? '#FF5C5C' : 'rgba(var(--ink-rgb),.55)',
      nmRedeemCta: s.nmBusy ? 'WORKING\u2026'
        : s.nmTooSmall ? 'KEEP IT AT ' + keepName.toUpperCase()
        : (s.nmPlan || this.nmUnit()) ? 'REDEEM'
        : s.nmErr ? 'RETRY'
        : 'WAITING FOR THE FEE\u2026',
      // live when there is a plan to act on, and again when there is an error
      // to retry — dead only while it is actually waiting
      // a quieter way to keep a token of sats at its own mint, asked for, never assumed
      nmKeepShow: !!s.nmInfo && !this.nmUnit() && !s.nmTooSmall && !s.nmBusy,
      nmKeepLabel: 'Keep it at ' + keepName,
      nmKeep: () => this.newMintKeep(),
      nmGoBg: ((!!s.nmPlan || !!s.nmErr || this.nmUnit()) && !s.nmBusy)
        ? 'var(--acc)' : 'rgba(var(--ink-rgb),.14)',
      nmGoImg: ((!!s.nmPlan || !!s.nmErr || this.nmUnit()) && !s.nmBusy)
        ? "radial-gradient(120% 84% at 26% 0%,rgba(255,240,220,.26),rgba(255,240,220,0) 62%),"
          + "linear-gradient(168deg,rgba(247,154,60,.62),rgba(232,98,42,.72) 48%,"
          + "rgba(194,74,27,.78)),url('foxy-fur.webp')"
        : 'none',
      nmGoInk: ((!!s.nmPlan || !!s.nmErr || this.nmUnit()) && !s.nmBusy) ? '#fff' : 'rgba(var(--ink-rgb),.4)',
      nmGoCur: ((!!s.nmPlan || !!s.nmErr || this.nmUnit()) && !s.nmBusy) ? 'pointer' : 'default',
      nmRedeem: () => ((this.nmUnit() || this.state.nmTooSmall) ? this.newMintKeep()
        : this.state.nmPlan ? this.newMintRedeem() : this.nmQuote()),
      nmReject: () => this.setState({ screen: 'home', stack: [], nmInfo: null, nmPlan: null, nmErr: '', nmTooSmall: false }),
    };
  }

  /* importSeed and rsConfirm: the twelve-word restore and what it found. */
  /** @param {RenderContext} c */
  renderRestore(c) {
    const { s, sc } = c;
    /* The twelve words are typed on the phone's own screen: no cells here,
     * and the button asks the phone for them, so it is always ready. */
    const ready = true;
    // what a Replace would write off, by mint and unit, and whether that is more than one mint (98a-replace-write-off.js)
    const woMints = (s.rsWriteOff && Array.isArray(s.rsWriteOff.mints)) ? s.rsWriteOff.mints : [];
    const woSeveral = woMints.map((m) => m.mint).filter((m, i, a) => a.indexOf(m) === i).length > 1;
    return {
      isImportSeed: sc === 'importSeed',
      /* Paste proofs back in.
       *
       * The seed covers the normal case. This is for when it does not: a mint
       * that refuses deterministic restore, a lost counter, proofs saved out
       * of a wallet that is now gone. importProofs takes either a cashuB
       * token or a raw proofs array, and reconcile drops anything already
       * spent — so a stale paste is safe, it just recovers less. */
      goImportSeed: () => this.setState(p => ({
        screen: 'importSeed', stack: p.stack.concat([p.screen]),
        rsRows: [], rsErr: '', rsBusy: false, rsKept: '',
      })),
      rsScan: () => this.runSeedScan(false),
      rsRetry: () => this.runSeedScan(true),
      rsSubtitle: 'Type the twelve words from your other wallet on the phone\u2019s own screen, then tap a mint.',
      rsScanCta: s.rsBusy ? 'LOOKING\u2026' : 'ENTER YOUR 12 WORDS',
      rsScanBg: ready ? 'var(--acc)' : 'rgba(var(--ink-rgb),.14)',
      rsScanImg: ready
        ? "radial-gradient(120% 84% at 26% 0%,rgba(255,240,220,.26),rgba(255,240,220,0) 62%),"
          + "linear-gradient(168deg,rgba(247,154,60,.62),rgba(232,98,42,.72) 48%,"
          + "rgba(194,74,27,.78)),url('foxy-fur.webp')"
        : 'none',
      rsScanInk: ready ? '#fff' : 'rgba(var(--ink-rgb),.4)',
      rsScanCur: ready ? 'pointer' : 'default',
      rsScanSh: ready
        ? 'inset 0 2px 0 rgba(255,255,255,.4),inset 0 -4px 0 rgba(0,0,0,.16),'
          + '0 12px 24px rgba(var(--acc-rgb),.34)'
        : 'none',
      rsIdle: !s.rsBusy && !(s.rsRows || []).length,
      rsLooking: !!s.rsBusy,
      rsDone: !s.rsBusy && (s.rsRows || []).some(r => r.state === 'done'),
      // A mint holding something is the orange button; one that answered with
      // nothing is still selectable, just quiet about it.
      rsRows: (s.rsRows || []).map(r => {
        const live = r.state === 'done' && (r.sats > 0 || this.rowUnits(r).length > 0);
        const done = r.state === 'done';
        return {
          host: r.host,
          line: r.state === 'looking' ? '\u2026'
            : r.state === 'failed' ? 'no answer'
            : r.partial ? (live ? this.rowAmounts(r) + ' so far' : 'incomplete')
            : live ? this.rowAmounts(r) : 'nothing',
          bg: live
            ? 'linear-gradient(168deg,rgba(247,154,60,.92),rgba(232,98,42,.94) 48%,'
              + 'rgba(194,74,27,.96))'
            : 'var(--surface)',
          border: live ? 'rgba(255,255,255,.22)'
            : r.state === 'failed' ? 'rgba(255,92,92,.4)' : 'rgba(var(--ink-rgb),.12)',
          ink: live ? '#fff'
            : r.state === 'failed' ? '#FF5C5C' : 'rgba(var(--ink-rgb),.5)',
          sh: live ? 'inset 0 2px 0 rgba(255,255,255,.4),inset 0 -3px 0 rgba(0,0,0,.16),'
                     + '0 8px 18px rgba(var(--acc-rgb),.3)' : 'none',
          cursor: done ? 'pointer' : 'default',
          tap: () => this.pickRestoreMint(r),
        };
      }),
      isRsConfirm: sc === 'rsConfirm',
      rsPickHost: (s.rsPick && s.rsPick.host) || '',
      rsPickSats: s.rsPick ? (s.rsPick.partial ? ((this.rowUnits(s.rsPick).length || s.rsPick.sats > 0) ? (this.rowUnits(s.rsPick).length ? this.rowAmounts(s.rsPick) : this.group(s.rsPick.sats) + ' sats') + ' (incomplete)' : 'incomplete') : (this.rowUnits(s.rsPick).length ? this.rowAmounts(s.rsPick) : this.group(s.rsPick.sats) + ' sats')) : '\u2014',
      rsPickErr: s.rsPickErr || '',
      rsConfirmCta: s.rsBusy2 ? 'WORKING\u2026' : 'REPLACE AND RESTORE',
      rsConfirmGo: () => this.adoptRestoreMint(),
      rsConfirmCancel: () => this.setState({ screen: 'importSeed', rsPick: null, rsPickErr: '', rsWriteOff: null, rsWriteOffYes: false, rsWriteOffFull: false, rsOtherWords: 0 }),
      /* Held only by a cashier's payment at a mint that has not answered Foxy for two weeks (06-wallet-boot-and-restore.js
       * `adoptRestoreMint`): each mint and its money, dollars first, and the one button that writes it off. A payment the
       * mint's keys could not check is named apart, by count, and counted in no amount (98a-replace-write-off.js
       * `writeOffPlan`). The words say what the wallet does: kept, the words take it in if the mint answers; replaced, only
       * those words back on this phone bring it home (`writeOffReconcile`), and ERASE deletes the copy. Written by FOXY. */
      rsWriteOff: !!s.rsWriteOff,
      rsNoWriteOff: !s.rsWriteOff,
      rsWriteOffLead: woSeveral
        ? 'Some money is waiting at mints that haven\u2019t answered Foxy in over two weeks, not even a moment ago:'
        : 'Some money is waiting at a mint that hasn\u2019t answered Foxy in over two weeks, not even a moment ago:',
      rsWriteOffLines: woMints.reduce((out, m) => {
        if (Number(m.amount) > 0) {
          if (m.unit !== 'sat') out.push({ text: this.unitMoney(m.amount, m.unit) + ' at ' + m.host });
          else {
            const v = this.money(m.amount);
            out.push({ text: v.main + (v.sub ? ' (' + v.sub + ')' : '') + ' at ' + m.host });
          }
        }
        const n = Number(m.unchecked) || 0;
        if (n > 0) out.push({ text: (n === 1 ? '1 payment' : n + ' payments') + ' at ' + m.host + ', not checked' });
        return out;
      }, []),
      rsWriteOffTail: (woSeveral
        ? 'This money can\u2019t move to your new words. Keep your current words, and Foxy takes it in from each mint that answers again. '
          + 'Replace them, and each mint\u2019s money is lost unless that mint answers and you put your current words back on this phone. '
        : 'This money can\u2019t move to your new words. Keep your current words, and Foxy takes it in if the mint answers again. '
          + 'Replace them, and it\u2019s lost unless the mint answers and you put your current words back on this phone. ')
        + 'Foxy keeps a copy here for that. Erasing Foxy or deleting the app deletes it. Write your current words down first.'
        + (woMints.some((m) => Number(m.unchecked) > 0)
          ? ' Foxy couldn\u2019t check the payments marked not checked, so their amounts may not be real. They aren\u2019t counted above.'
          : ''),
      /* Under the settling words: cashier's payments that wait for the words their code was made under (they hold nothing,
       * 98a-replace-write-off.js `replaceOtherWords`), and why nothing is offered where the written-off store is full. */
      rsWriteOffNote: [
        (Number(s.rsOtherWords) || 0) === 1
          ? '1 cashier payment waits on this phone for the words its code was made with. Foxy takes it in if you put those words back.'
          : (Number(s.rsOtherWords) || 0) > 1
            ? Number(s.rsOtherWords) + ' cashier payments wait on this phone for the words their codes were made with. Foxy takes them in if you put those words back.'
            : '',
        s.rsWriteOffFull
          ? 'Foxy can\u2019t offer to write this money off. The space it keeps for money written off at earlier replaces is full. Foxy won\u2019t delete anything to make room.'
          : '',
      ].filter(Boolean).join(' '),
      rsWriteOffCta: s.rsBusy2 ? 'WORKING\u2026' : 'THIS MONEY IS LOST. REPLACE ANYWAY',
      rsWriteOffGo: () => this.adoptRestoreWriteOff(),
      rsShowSeedFirst: () => this.showSeed(),
      rsCanRetry: !s.rsBusy && (s.rsRows || []).some(r => r.state === 'failed' || r.partial),
      rsNote: s.rsErr || s.rsKept || '',
      rsNoteInk: s.rsErr ? '#FF5C5C' : 'rgba(var(--ink-rgb),.55)',
    };
  }

  /* bkStart, and the sheet that asks for a backup. The words themselves and
   * their quiz are the phone's screens, opened by showSeed. */
  /** @param {RenderContext} c */
  renderBackup(c) {
    const { s, sc } = c;
    return {
      // the sheet, raised the first time a payment lands
      bkAskOpen: !!s.bkAskOpen,
      // not now, and not again for a day (`backupAskedLately`)
      bkAskLater: () => this.setState({ bkAskOpen: false, bkAsk: false }),
      // The seed screen is an overlay, not a template screen: bkStart renders
      // blank, which is why this went nowhere. Close the card and open it.
      bkAskNow: () => { this.setState({ bkAskOpen: false, bkAsk: false }); this.showSeed(); },
      // ---- recovery phrase flow ----
      isBkStart: sc === 'bkStart',
      /* bkStart's button: the phone's own screen for the words, and its quiz.
       * The page's word grid and quiz are gone; the page never has the words. */
      goBkPhrase: () => this.showSeed(),
    };
  }
}
