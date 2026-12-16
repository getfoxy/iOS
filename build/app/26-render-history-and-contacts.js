
  /* HISTORY's values while another screen is up: the way there, and the screen off. */
  renderHistoryAway() {
    return {
      isHistory: false,
      historyMint: (window.FoxyWallet && window.FoxyWallet.mintHost
        && window.FoxyWallet.mintHost()) || 'MINT',
      goSwitchFromHistory: () => this.goSwitchMint({ mintReturn: 'history' }),
      histScrollRef: this._refHist || (this._refHist = (el) => this.histRef(el)),
      goHistory: () => this.go('history'),
      historyGroups: [], histNotes: [], historyEmpty: true, histAuditShown: false, histFabs: false, histFilterOpen: false,
      histCardFoot: '', histCardFootShown: false,
      histPendingShown: false, histPendingSub: '', histPendingGo: () => {},
      histGuestBannerShown: false, histGuestBanner: '',
    };
  }

  /* history: the transaction list and its filters. */
  /** @param {RenderContext} c */
  renderHistory(c) {
    const { s, sc } = c;
    // the till's own list: this session's money in, and nothing to open (26m-till.js, `tillHistory`)
    if (s.till && this.tillHistory) return this.tillHistory(c);
    /* Off the screen, the list is not made (PERF-APP-08): every render of every screen (each key of the keypad, each
     * second of a clock) walked, filtered and grouped the whole history for a screen not drawn. Nothing the markup reads
     * outside HISTORY is made here but these. */
    const isPendingScreen = sc === 'pending';
    if (sc !== 'history' && !isPendingScreen) return this.renderHistoryAway();
    const hf = s.histFilter || 'all';
    /* One card's entries, when this screen was opened from that card's own
     * (26f-flashcard.js): only then, read from where it was opened and not
     * from a flag left behind, so the ordinary history can never come up
     * filtered. */
    const ofCard = (sc === 'history' && s.histCard && (s.stack || [])[(s.stack || []).length - 1] === 'flashcard') ? String(s.histCard) : '';
    /* HISTORY and a card's own list have the FILTER and the SEARCH (the keeper, 2026-11-22: a card's history matches HISTORY,
     * with no MINTS); an Ecash ID's own list (`cidAll`), PENDING, and the till's have neither. */
    const findable = !isPendingScreen && (!!ofCard || !s.cidAll);
    /* One Ecash ID's receives, opened from MY IDS (26o-cashu-id.js, `cidIdHistory`): the rows `loadHistory` read for it from
     * every mint (`histCidRows`, by the wallet's `cashuIdRowIndex`, the rule MY IDS counts by), with no tabs, filters or
     * books; ALL PAYMENTS, or any other way into HISTORY, is the whole list again. */
    const ofCid = (!ofCard && sc === 'history' && Number.isInteger(s.histCid) && s.histCid >= 0) ? s.histCid : -1;
    if (ofCid >= 0) return this.cidHistoryVals(c, ofCid);
    /* A running balance on every settled row: what the wallet held after that
     * payment, walked back from the balance now. The list is newest first, so
     * a receive is taken off on the way down and a send (with its fee) put
     * back. Rows that moved nothing yet — pending, failed, at risk, a bill
     * still being collected, another unit's ecash — carry the balance through
     * unchanged. So that a person can see the numbers add up, or where they
     * stop doing so ("$121.69 is wrong"). */
    /* At a mint with two balances: a tab at the foot, DOLLARS or BITCOIN.
     * The list, the running balance on each row and the card at the top all
     * follow it, each in its own unit. A swap between them is two rows, one
     * in each tab, each with the other leg's figure under it. */
    /* A dollar card's own list is in dollars: its entries are dollar rows, and its books are the dollar books. A card of software
     * 1.23 that holds both (`cardTwo`) has both in one list, each row in its own unit with its currency on its tile, as HISTORY
     * has them; the filter's CURRENCY picks one (the keeper, 2026-11-22: no tabs). */
    const cardTwo = !!ofCard && !!(s.fc && s.fc.key === ofCard && s.fc.v123 && s.fc.bal && this.fcTwoUnits && this.fcTwoUnits(s.fc));
    /* HISTORY is every mint's activity in one list, newest first (`histRowsAll`, 16-history-lists.js; the keeper, 2026-11-12):
     * its rows, their books and the filter's parts are every mint's. A card's own list is the card's, as it was, and so is one
     * Ecash ID's (`cidAll`, from `cidHistoryVals`): its rows as they were read for it, with no filter, search or books. */
    const allMode = !ofCard && !s.cidAll;
    const H = null;
    const other = false;
    const src = undefined;
    const W1 = window.FoxyWallet;
    const atMint = undefined;
    const rowsAll = s.fresh ? [] : (allMode && this.histRowsAll) ? this.histRowsAll(s) : (s.history || []);
    /* No list has DOLLARS and BITCOIN tabs: on HISTORY and on a card's own list the currency is a part of the filter. An ID's
     * own list (`cidHistoryVals`, `cidAll`) has none either: what came to it in either unit, in one list */
    const two = false;
    const usdCard = !!ofCard && !cardTwo && !!(s.fc && s.fc.key === ofCard && s.fc.unit === 'usd');
    // another mint's first tab: what was chosen to be held there, dollars unless that is bitcoin
    const firstTab = () => {
      if (!other) return this.homePills()[0];
      try { return (W1 && W1.walletChoice && W1.walletChoice(H.mint) || {}).hold === 'bitcoin' ? 'sat' : 'usd'; } catch (e) { return 'usd'; }
    };
    const tab = two ? (s.histUnit === 'usd' || s.histUnit === 'sat' ? s.histUnit : firstTab()) : usdCard ? 'usd' : 'sat';
    const A = ((two || usdCard) && this.histAuditIn) ? this.histAuditIn(tab, src) : usdCard && this.histAuditUsd ? this.histAuditUsd() : this.histAudit(src);
    // (a card of both: the rows the dollar books pick out as well as the bitcoin ones, both in its one list)
    const Ausd = (cardTwo && this.histAuditUsd) ? this.histAuditUsd(src) : null;
    const balOf = A.balOf, balNow = A.balNow, run = A.run;
    const dueChange = A.dueChange, dueCount = A.dueCount;
    const W0bw = this.histBookWords(A, tab, atMint, rowsAll.length > 0, s);
    let auditTitle = W0bw.title, auditBody = W0bw.body, auditAction = W0bw.action, showChange = W0bw.showChange, auditShow = A.toShow;
    /* HISTORY's filter and search (16-history-lists.js). The search looks at every row, whatever the filter leaves out: a
     * receipt the wallet found (`histFind`), or words in a row's note, name or address. */
    const F = (findable && this.histFilterNow) ? this.histFilterNow(s) : { mintsOff: [], curOff: [], netOff: [], from: '', to: '', kind: hf, card: '' };
    // (a card that holds both currencies offers CURRENCY whatever its rows are: `histFindVals`)
    F.both = cardTwo;
    const findText = findable && s.histSearch ? String(s.histFindText || '').trim() : '';
    const looking = !!findText;
    const findHashes = new Set(looking && s.histFind ? (s.histFind.hashes || []) : []);
    const receipt = looking && !!s.histFind && s.histFind.kind && s.histFind.kind !== 'id';
    const q = findText.toLowerCase().replace(/\s+/g, ' ');
    /* And an amount, typed as digits (with or without its commas): the payments of exactly that many sats, or of that many
     * dollars and cents on a dollar row (FIND LOST MONEY's "a payment in your history?", 26zb-find-lost.js). */
    const qAmt = /^[0-9][0-9,. ]*$/.test(q) ? q.replace(/[, ]/g, '') : '';
    const amtHit = (t) => !!qAmt && (t.unit === 'usd'
      ? (/^\d+(\.\d{1,2})?$/.test(qAmt) && Math.round(Number(qAmt) * 100) === Math.round(Number(t.amount) || 0))
      : (/^\d+$/.test(qAmt) && Number(qAmt) > 0 && Number(qAmt) === Math.round(Number(t.sats) || 0)));
    const found = (t) => findHashes.has(t.hash) || (!receipt && q.length >= 2
      && [t.note, t.name, t.party, t.memo].some((x) => String(x || '').toLowerCase().indexOf(q) >= 0)) || (!receipt && amtHit(t));
    /* The books of every mint and currency in the list (`histBooks`): each row's running balance is its own mint's in its own
     * currency, and the card under the list says them all. */
    const books = (allMode && this.histBooks) ? this.histBooks(rowsAll, s) : [];
    const balRow = allMode ? new Map() : balOf;
    const flagged = allMode ? new Map() : new Map(A.flagged);
    if (Ausd) Ausd.flagged.forEach((v, t) => { if (!flagged.has(t)) flagged.set(t, v); });
    const twoAt = new Map();
    books.forEach((b) => {
      twoAt.set(b.mint, b.two);
      /* a row's balance in its own currency at a mint of two; at a mint of one, the bitcoin balance on its bitcoin rows. A dollar row
       * there has none: it was given the bitcoin book's, written "BAL ₿" under a dollar figure (outside red team 2) */
      b.A.balOf.forEach((v, t) => {
        const ru = t.unit === 'usd' ? 'usd' : 'sat';
        if (ru === b.unit && (b.two || ru === 'sat')) balRow.set(t, v);
      });
      b.A.flagged.forEach((v, t) => flagged.set(t, v));
    });
    /* Every mint HISTORY knows of, rows or money (`histMintsKnown`), and each one's name, told apart where two share one
     * (`histMintLabels`): the card's line, the filter's MINTS and the books say the same name. */
    const mintsKnown = allMode && this.histMintsKnown ? this.histMintsKnown(rowsAll) : [];
    const mintNames = allMode && this.histMintLabels ? this.histMintLabels(mintsKnown) : new Map();
    const mintLabel = (m) => {
      if (!mintNames.has(m)) mintNames.set(m, this.histMintPlain ? this.histMintPlain(m) : String(m));
      return mintNames.get(m);
    };
    if (allMode) {
      /* What the card says, of every book: each mint and currency that has rows or holds money (`histBooks`). A book that does
       * not add up, or asks for something to be done, is always said, whatever the filter leaves out: a filter never hides
       * money no payment explains (red team 2026-11-20 M1, M2). Otherwise the books the filter's MINTS and CURRENCY show, and
       * only those ("Every balance shown"); under KIND, NETWORK or a date, whose rows are not a whole book, none. */
      const plain = !looking && F.kind === 'all' && !F.netOff.length && !F.from && !F.to;
      const narrowed = !!(F.mintsOff.length || F.curOff.length);
      const said = books.map((b) => ({ b: b, w: this.histBookWords(b.A, b.unit, b.mint, true, s) }));
      const bad = said.filter((x) => x.w.title === 'DOES NOT ADD UP' || x.w.action);
      // the books the filter's MINTS and CURRENCY show; the others are said only when something is wrong in them
      const shownBooks = said.filter((x) => F.mintsOff.indexOf(x.b.mint) < 0 && F.curOff.indexOf(x.b.unit) < 0);
      auditTitle = ''; auditBody = ''; auditAction = false; showChange = false; auditShow = null;
      const perMint = {};
      said.forEach((x) => { perMint[x.b.mint] = (perMint[x.b.mint] || 0) + 1; });
      const mints = Object.keys(perMint).length;
      // each book named by its mint while there are several, and by its currency where its mint has two books
      const label = (b) => {
        const name = mints > 1 ? 'At ' + mintLabel(b.mint) : '';
        const unit = perMint[b.mint] > 1 ? (b.unit === 'usd' ? 'dollars' : 'bitcoin') : '';
        return (name && unit ? name + ', in ' + unit : name || (unit ? 'In ' + unit : '')) + ': ';
      };
      if (bad.length === 1 && said.length === 1) {
        auditTitle = bad[0].w.title; auditBody = bad[0].w.body; auditAction = bad[0].w.action; showChange = bad[0].w.showChange;
        auditShow = bad[0].b.A.toShow;
      } else if (bad.length) {
        auditTitle = bad.some((x) => x.w.title === 'DOES NOT ADD UP') ? 'DOES NOT ADD UP' : bad[0].w.title;
        // (each mint's paragraph put in the person's language on its own, before they are joined: one line of every mint's
        // sentences would be longer than the translator takes)
        auditBody = bad.map((x) => ((t) => (typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(t) : t))(label(x.b) + x.w.body)).join(' ');
        const act = bad.filter((x) => x.w.action)[0];
        if (act) { auditAction = true; showChange = act.w.showChange; auditShow = act.b.A.toShow; }
      } else if (plain && shownBooks.length === 1) {
        // one book shown (one mint, or one picked by the filter): its words, as they always read
        auditTitle = shownBooks[0].w.title; auditBody = shownBooks[0].w.body; auditAction = shownBooks[0].w.action;
        showChange = shownBooks[0].w.showChange; auditShow = shownBooks[0].b.A.toShow;
      } else if (plain && shownBooks.length > 1) {
        if (shownBooks.some((x) => x.w.title === 'LAST 500 PAYMENTS')) {
          auditTitle = 'LAST 500 PAYMENTS';
          auditBody = 'Only the latest five hundred are kept, so the balance cannot be checked back to the start.';
        } else if (shownBooks.every((x) => !!x.w.title)) {
          auditTitle = 'ADDS UP';
          // under a filter, only what it shows is claimed
          auditBody = [narrowed ? 'Every balance shown is accounted for by the payments above.' : 'Every balance is accounted for by the payments above.']
            .concat(shownBooks.filter((x) => x.w.extra).map((x) => ((t) => (typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(t) : t))(label(x.b) + x.w.extra))).join(' ');
        }
      }
    }
    /* One card's list is the card's own account, read from this phone's
     * entries, so each is turned round: money this phone was paid by the card
     * left the card, and money this phone put on it came in. Named for what it
     * was to the card, and counted at what reached or left the card (a load's
     * fee was this phone's). It read the other way: a $5 payment off the card
     * as a $5 credit, and $50 put on it as a withdrawal. */
    /* One kind is not turned round: a payment made from the card's own screen (`fromCard`) is the card's pieces paying, out of
     * the card as it is out of this phone's entry. */
    /* A swap begun from the card is, to the card, its two taps: what came off it ('from card', Withdrawn) and what the swap
     * brought put on it ('to card', Added). The swap's own legs, between the taps, are this phone's: they name no card and are
     * in home's list as any swap is (`swapMarks`, 08c-units.js). In a card's list they would count the swap twice, and a leg
     * that landed in this phone (a swap still pending at its end) would read as the card's. */
    const swapLeg = (t) => t.kind === 'swap';
    const dirOf = (t) => (!ofCard ? t.dir : t.fromCard === ofCard ? t.dir : (t.dir === 'in' ? 'out' : 'in'));
    const unfinished = (t) => !!ofCard && t.memo === 'card, not completed';
    // (Foxy's own words for the row, which the list shows as it shows a name: in the person's language here)
    const cardName = (t) => ((w) => (typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(w) : w))(t.fromCard === ofCard ? 'Paid'
      : t.dir !== 'in' ? 'Added' : t.memo === 'from card' ? 'Withdrawn' : unfinished(t) ? 'Not completed' : 'Paid');
    const cardRail = (t) => {
      if (unfinished(t)) return t.changeState === 'given back' ? 'Put back on the card' : 'To go back on the card';
      if (t.dir === 'in' && t.changeState === 'not handed' && (t.changeSats > 0 || t.changeAmount > 0)) return 'Change to go back on the card';
      return '';
    };
    // the other leg of a swap, by the swap they share: its figure goes under this one
    const unitOf = (t) => (t.unit === 'usd' ? 'usd' : 'sat');
    const legOf = new Map();
    if (two || allMode || cardTwo) rowsAll.forEach(g => g.items.forEach(t => { if (t.kind === 'swap' && t.swap) legOf.set(t.swap + '|' + unitOf(t), t); }));
    const legFigure = (t) => {
      const u = unitOf(t) === 'usd' ? 'sat' : 'usd';
      const o = legOf.get(t.swap + '|' + u);
      if (!o) return '';
      return this.unitFigure(u === 'usd' ? o.amount : o.sats, u);
    };
    const inTab = (t) => !two || unitOf(t) === tab;
    /* Whose list a row is in. A card's own list (`ofCard`): the rows that name that card, its loads and withdrawals, the two
     * taps of a swap among them (`card`), and what it paid from its own screen (`fromCard`); never a swap's legs. Home's:
     * everything else. A row that names a card on file here (the wallet's `cardKnownHere`: set up here to be taken back, or claimed), or that a card paid
     * from its own screen, is that card's business and is left to the card's list. A till's receipt of someone else's card (a
     * `card` this phone has no row for) is the till's own income and stays. A swap's legs stay, whatever they name: a leg
     * written while the legs still named the card is this phone's swap all the same. And the take-back of a lost card
     * (`lost`, RESTORE LOST CARD) stays: that card cannot be read, so its own list cannot be opened, and the money it brought
     * would be explained nowhere. The books (`histAudit`) still walk every row, these included, so home's ADDS UP is the whole
     * wallet's; the running balance on a row is what the wallet held after it, so it can step by a card's row that is not shown. */
    /* Open: the rows of a card on file here that was then given away (its "Added" rows) are still left to the card's own list,
     * which this phone can open only while it can read that card, as a lost card's was. */
    const known = (k) => !!(k && W1 && typeof W1.cardKnownHere === 'function' && W1.cardKnownHere(k));
    const isUnpaidInv = (t) => !!(t && (t.invoice === 'waiting' || t.invoice === 'expired'));
    const inList = (t) => {
      if (t && t.forKeeper) return false;
      if (isPendingScreen) return isUnpaidInv(t);
      if (isUnpaidInv(t)) return false;
      return ofCard ? !swapLeg(t) && (t.card === ofCard || t.fromCard === ofCard)
        : swapLeg(t) || t.lost || !(t.fromCard || known(t.card));
    };
    const pendingCount = (!isPendingScreen && allMode)
      ? rowsAll.reduce((n, g) => n + (g.items || []).filter((t) => isUnpaidInv(t) && !t.forKeeper).length, 0)
      : 0;
    const guestPending = (!isPendingScreen && allMode && !s.till && W1 && typeof W1.tillPendingCount === 'function')
      ? Math.max(0, Math.floor(Number(W1.tillPendingCount()) || 0))
      : 0;
    /* The cards are drawn only on HISTORY (markup.html, under `isHistory`), and every screen's values are worked out on each
     * render (`renderVals`): off HISTORY no card is made, so a list of every mint's rows costs nothing while the person types
     * an amount or reads home. */
    /* A card's own list, with the card's receipts of payments made at other phones put in by time, where this phone owns the
     * card (26v-card-receipts.js, `fcReceiptMerge`): rows made here for this drawing alone, never in `history` or its books. */
    const cardSrc = ofCard ? (this.fcReceiptMerge ? this.fcReceiptMerge(s.fresh ? [] : (s.history || []), s) : (s.fresh ? [] : (s.history || []))) : null;
    // (`rowTitle`; on a card's own list, what the row was to the card in place of its name)
    const rowName = (t) => this.rowTitle(ofCard ? Object.assign({}, t, { name: cardName(t) }) : t);
    const nowAt = new Date();
    const histGroups = ((sc !== 'history' && !isPendingScreen) ? [] : ofCard ? cardSrc : rowsAll).map(g => ({
      label: g.label,
      /* (HISTORY's search looks at every row, a card's own list's at the card's; the filter's kind is RECEIVED or SENT as the list
       * reads the row: on a card's own list, as it was to the card) */
      items: g.items.filter(t => (!findable ? inTab(t) && (isPendingScreen || hf === 'all' || dirOf(t) === hf) && inList(t)
        : looking ? found(t) && inList(t)
        : (F.kind === 'all' || dirOf(t) === F.kind) && inList(t) && (!F.mintsOff.length || F.mintsOff.indexOf(this.histMintKey(t)) < 0)
          && F.curOff.indexOf(unitOf(t)) < 0 && (!F.netOff.length || F.netOff.indexOf(this.histNetOf(t)) < 0)
          && this.histInRange(t, F.from, F.to))).map(t => Object.assign({
        // HIDE only masks balances on the home screen — history stays readable
        /* The note, where the person wrote one: "Lunch" says more than
         * "ecash" or the first characters of an invoice. One line, as wide
         * as the card allows, cut with an ellipsis; the card is no taller for
         * it. */
        /* And where the person gave it nothing of their own and the name is only the wallet's fallback ("Received",
         * "ecash", an invoice's text: `txWhoPlain`), its QUICK CODE, which the other side's Foxy shows too. */
        /* The keeper, 2026-11-27: the note the person gave it, else its QUICK CODE, else the name it had (on a card's own list,
         * what it was to the card). */
        name: rowName(t),
        /* its first letter, of the same name (home's recent list and a till's session name it the same: 16-history-lists.js,
         * 26m-till.js); on HISTORY the round tile says the currency instead (`allMode`, below) */
        initial: rowName(t).slice(0, 1).toUpperCase(),
        /* The card's outline and its icon say how the payment stands: green
         * done (sent, received or redeemed), amber pending, red failed. The
         * amount says which way it went: green in, red out. */
        /* A payment taken on trust while both phones were offline is pending
         * like any other, and it is not like any other: the payer keeps a copy
         * and can spend it back until this phone can swap. So it says what it
         * is, in red rather than amber, instead of sitting in a list reading
         * "Pending" beside a broadcast nobody can undo.
         *
         * It stops the moment the claim lands, because the claim is what ends
         * the risk. Once it has, the row is an ordinary settled receive. */
        atRisk: !!t.atRisk,
        /* The payments the card's notice is about, picked out: red, with a
         * red edge that turns, so it is plain which row to open. */
        cardBg: flagged.has(t)
          ? 'linear-gradient(var(--surface),var(--surface)) padding-box,conic-gradient(from var(--fxa),#FF5C5C,rgba(255,92,92,.12) 40%,#FF5C5C) border-box'
          : 'var(--surface)',
        cardEdge: flagged.has(t) ? '2.5px' : '1.5px',
        cardSpin: flagged.has(t) ? 'foxyEdge 1.6s linear infinite' : 'none',
        metaRail: flagged.has(t) ? flagged.get(t) : (ofCard && cardRail(t)) ? cardRail(t)
          // at a mint this phone does not use, waiting for its receiver's answer (26o-cashu-id.js)
          : t.cidWait ? (t.cidLine || 'Waiting \u00b7 tap to decide')
          // a till's sale whose tip could not be passed on: it stayed in this balance (26p-till-tips.js)
          : (t.tillTipFailed && t.tillTipFailed.length) ? 'Tip not sent to ' + t.tillTipFailed.join(', ') + ' \u00b7 kept'
          // a till's sale on the keeper's own HISTORY: its tip beside its sale, and one that is no sale to give back (26m-till.js)
          : (t.till && !t.forKeeper && this.tillRowWords && this.tillRowWords(t)) ? this.tillRowWords(t)
          // paid to a till that took it for its keeper as no sale (`tillKept`): not paid, and the shop has it (a payer's word)
          : t.tillKept ? 'Not paid \u00b7 the shop has it'
          : t.highRisk ? 'HIGH RISK \u00b7 refused, not returned'
          // a cashier's payment at a mint that had not answered Foxy for two weeks, written off at a Seed Replace (98a-replace-write-off.js)
          : t.writtenOff ? 'Written off \u00b7 mint didn\u2019t answer'
          // (Build 33) a payment the mint refused or gave back, and pieces somebody else spent (16-history-lists.js)
          : t.didNotGo ? 'Did not go \u00b7 your money stayed'
          : t.spentElsewhere ? 'Spent elsewhere \u00b7 the mint says so'
          : t.cidSpent ? 'Taken back or collected \u00b7 the mint shows it spent'
          // an invoice's own row (Build 33): not paid yet, or past its time with nobody paying it
          : t.invoice === 'expired' ? 'EXPIRED' : t.invoice === 'waiting' ? 'NOT PAID YET'
          : t.failed ? 'Failed' : t.atRisk ? 'AT RISK \u00b7 not settled'
          // paid by a card while this phone was offline: received, and settled with the mint the next time it is online
          : t.cardWaits ? 'Paid by card \u00b7 settles online'
          // paid from a card (SEND on the card's screen), not from this phone's balance
          : (t.fromCard && t.dir === 'out' && !t.pending) ? 'Paid from the Foxy Card'
          /* A payment that is "pending" has left: what is waiting is the other
           * side taking it. The word alone read as if nothing had happened
           * yet. */
          /* A website that said yes is paid as far as it is concerned; the
           * token is kept and watched until its mint says it is spent, which
           * is what amber means here (07-history-tokens-mints.js `requestDelivered`). */
          : (t.pending && t.dir === 'out' && t.bySite) ? 'PAID \u00b7 WATCHING'
          : (t.pending && t.dir === 'out' && t.locked && !t.card && !t.bySite) ? 'NOT PICKED UP YET'
          : t.pending ? (t.dir === 'in' ? 'Pending' : 'Sent \u00b7 not yet claimed') : '',
        /* Its date (TODAY, YESTERDAY or the month and day) and its time, each on a line of its own (`histWhen`); and its mint's
         * name on the right, where the running balance was (the keeper, 2026-11-27), as the filter's MINTS names it. */
        metaDay: this.histWhen(t, nowAt).day,
        metaTime: this.histWhen(t, nowAt).clock,
        mintText: mintLabel(this.histMintKey(t)),
        // (a card's payment waiting for the mint is amber, as a pending one is: it is in the balance, and not finished)
        // (an invoice that expired is no failure: grey, as a row with nothing to say)
        metaColor: t.invoice === 'expired' ? 'rgba(var(--ink-rgb),.5)' : (t.failed || t.atRisk || flagged.has(t)) ? 'var(--bad)'
          : (t.pending || t.cardWaits) ? 'var(--btc-ink)' : 'rgba(var(--ink-rgb),.5)',
        // (settled: the bitcoin tile orange, home's bitcoin pill's #F2742B, and the dollar tile green: the keeper, 2026-11-27)
        tileBg: t.invoice === 'expired' ? 'rgba(var(--ink-rgb),.3)' : (t.failed || t.atRisk || flagged.has(t)) ? 'var(--bad)' : (t.pending || t.cardWaits) ? 'var(--btc-ink)'
          : (usdCard || unitOf(t) === 'usd') ? 'var(--ok)' : '#F2742B',
        stroke: flagged.has(t) ? 'transparent' : t.invoice === 'expired' ? 'rgba(var(--ink-rgb),.3)' : (t.failed || t.atRisk) ? 'rgba(var(--bad-rgb),.7)'
          : (t.pending || t.cardWaits) ? 'var(--btc-ink)' : 'rgba(var(--ok-rgb),.7)',
        amtColor: flagged.has(t) ? 'var(--bad)' : unfinished(t) ? 'rgba(var(--ink-rgb),.55)' : dirOf(t) === 'in' ? 'var(--ok-ink)' : 'var(--bad)',
        /* Dollars, and the dollars of the day it settled: `fiat` is written on
         * the entry then and never worked out again, so yesterday's coffee
         * does not change price with bitcoin. */
        amtText: ofCard
          ? (unfinished(t) ? '' : dirOf(t) === 'in' ? '+' : '−') + (usdCard ? this.unitFigure(t.amount, 'usd') : this.money(t.sats, this.txFiat(t, t.sats)).main)
          : (t.dir === 'in' ? '+' : '−') + (t.unit ? this.unitMoney(this.txTotalUnit(t), t.unit) : t.usd != null ? '$ ' + t.usd.toFixed(2) : this.money(this.txTotalOut(t), this.txFiat(t, this.txTotalOut(t))).main),
        amtSub: ofCard ? (usdCard ? '' : this.money(t.sats, this.txFiat(t, t.sats)).sub)
          : t.unit ? this.unitLabel(t.unit) + ' ecash' : t.usd != null ? 'Cash' : this.money(this.txTotalOut(t), this.txFiat(t, this.txTotalOut(t))).sub,
        // the collecting screen, not a transaction detail, while a bill is open
        // (Build 34) ASK FOXY waiting for a payment (FIND LOST MONEY's YES): the one tapped goes back to the chat
        open: () => (this._hxPick && this.hxPicked ? this.hxPicked(t) : t.split ? this.openPendingSplit() : t.cidWait ? this.cidOfferOpen(t) : this.openTx(t)),
      /* The card is three lines, each shared with a figure on the right: the title beside the amount, so a note runs as far as
       * the amount and no further; the date beside the amount's other figure; the time, and how the payment stands where it has
       * something to say, beside the mint's name. */
      }, two ? this.histRowTwo(t, tab, balOf, legFigure, legOf)
        // a row at a mint of two currencies, in its own: its figure, and the other leg's under it for a swap
        : (allMode && books.length && twoAt.get(this.histMintKey(t))) ? this.histRowTwo(t, unitOf(t), balRow, legFigure, legOf) : {},
      /* On a card of both currencies each row has the figure in its own unit (`histRowTwo`), signed as the card saw it and with no
       * wallet balance beside it, as on a card of one. */
      cardTwo ? Object.assign(this.histRowTwo(t, unitOf(t), balOf, legFigure, legOf), {
                  amtText: (unfinished(t) ? '' : dirOf(t) === 'in' ? '+ ' : '- ') + this.unitFigure(t.unit === 'usd' ? Math.round(Number(t.amount) || 0) : Math.round(Number(t.sats) || 0), unitOf(t)) }) : {},
      /* (a swap's row as well: on HISTORY every tile says its currency, and on a card's own list too, a dollar card's every row in
       * dollars) */
      allMode || ofCard ? { initial: (usdCard || unitOf(t) === 'usd') ? '$' : '\u20bf' } : {},
      // (a receipt of the card's, of a payment made at another phone: its own words, figure and detail, `fcReceiptLook`)
      (t.cardReceipt && this.fcReceiptLook) ? this.fcReceiptLook(t, cardTwo) : {})).map(r => Object.assign(r, r.cardReceipt ? {
        // (a card's receipt says its moment as a row does: its `atMs`, which `fcReceiptLook` keeps)
        metaDay: this.histWhen(r, nowAt).day, metaTime: this.histWhen(r, nowAt).clock } : {})).map(r => Object.assign(r, {
        /* Three lines on the left (the keeper, 2026-11-27): the name, the date, the time; how the payment stands, where it has
         * something to say ("Pending", "Failed"), after the time on the third, in its colour. The words are translated before
         * the time is put in front of them: the line as a whole is no key of the catalog, as the words alone are (on the second
         * line, before 2026-11-27, they were the whole text and the page translated them as drawn: tests/i18n-sweep.js). */
        line2: r.metaDay || '',
        line3: r.metaRail ? (r.metaTime ? r.metaTime + ' \u00b7 ' : '') + ((w) => (typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(w) : w))(r.metaRail) : r.metaTime,
        line2Color: 'rgba(var(--ink-rgb),.45)',
        line2Weight: '500',
        line3Color: r.metaRail ? r.metaColor : 'rgba(var(--ink-rgb),.45)',
        line3Weight: r.metaRail ? '600' : '500',
      })),
    })).filter(g => g.items.length);
    /* A card's own list opens with what its screen does not say (26f-flashcard.js, `fcHistNotes`): what the mint says is already
     * spent, in red; money waiting to go onto a card, in amber, which a press puts on; how fresh the mint's word is and the card's
     * limits, in grey. Rows of this list's own kind, above the payments. */
    const notes = (ofCard && s.fc && s.fc.key === ofCard && typeof this.fcHistNotes === 'function') ? this.fcHistNotes(s.fc) : [];
    /* (the card's rows, whatever the filter leaves out: what its filter's CURRENCY and NETWORK offer) */
    const cardRows = ofCard ? [].concat(...(cardSrc || []).map((g) => g.items)).filter(inList) : null;
    const cardFiltered = !!ofCard && !!this.histFilterCount && this.histFilterCount(s) > 0;
    return {
      historyEmptySub: isPendingScreen ? 'Unpaid invoices show up here.'
        : (ofCard && !cardFiltered) ? 'Nothing has been done with this card on this phone yet.'
        : s.fresh ? 'Your transactions will show up here.' : 'No transactions match this filter.',
      isHistory: sc === 'history' || isPendingScreen,
      // the mint's name, as the mint list names it, in the place of HISTORY; a chevron after it to change mints (`goHistMints`)
      // HISTORY, every mint's: no mint's name and no chevron (the keeper, 2026-11-12)
      histTitle: isPendingScreen ? 'PENDING' : ofCard ? 'CARD HISTORY' : 'HISTORY',
      histMintPick: false,
      histTitlePlain: true,
      histMintGo: () => (this.goHistMints ? this.goHistMints() : null),
      // clearing history is the whole wallet's, not one card's or PENDING's
      histClearVis: (ofCard || isPendingScreen) ? 'hidden' : 'visible',
      historyMint: (window.FoxyWallet && window.FoxyWallet.mintHost
        && window.FoxyWallet.mintHost()) || 'MINT',
      // switching from here comes back here, showing that mint's activity
      goSwitchFromHistory: () => this.goSwitchMint({ mintReturn: 'history' }),
      histScrollRef: this._refHist || (this._refHist = (el) => this.histRef(el)),
      goHistory: () => this.go('history'),
      historyGroups: histGroups,
      histPendingShown: !isPendingScreen && allMode && !looking && pendingCount > 0,
      histPendingSub: pendingCount === 1 ? '1 unpaid invoice' : pendingCount + ' unpaid invoices',
      histPendingGo: () => this.go('pending'),
      histGuestBannerShown: !isPendingScreen && allMode && !looking && guestPending > 0,
      histGuestBanner: guestPending === 1 ? '1 payment still to send' : guestPending + ' payments still to send',
      /* (a card this phone owns: where its payments made at other phones come from, at the foot of its list, `fcReceiptFoot`) */
      histCardFoot: (ofCard && this.fcReceiptFoot) ? this.fcReceiptFoot(s) : '',
      histCardFootShown: !!(ofCard && this.fcReceiptFoot && this.fcReceiptFoot(s)),
      /* (a card's own rows at the top, its books: what the mint says, money owed, its limits. Never hidden by its filter or its
       * search: they are no payment, and say what no filter should take away) */
      histNotes: notes,
      ...((findable && this.histFindVals) ? this.histFindVals(true, looking, histGroups, F, ofCard ? [{ label: '', items: cardRows }] : rowsAll, s,
        ofCard ? [] : mintsKnown, mintLabel) : this.HIST_FIND_NONE),
      // (a card's list with rows of its own at the top is not empty: NOTHING TO SEE YET! is not said under them)
      // (and another mint's rows still being read are not nothing)
      // (a search says what it found under its own box: `histFindLine`)
      historyEmpty: histGroups.length === 0 && notes.length === 0 && !(findable && s.histSearch) && !(!isPendingScreen && (guestPending > 0 || pendingCount > 0)),
      histAuditShown: !isPendingScreen && !!auditTitle && (hf === 'all' || allMode) && !ofCard && !looking,
      /* Where the books sit (the keeper, 2026-11-06: "If audit adds up put it at the end of the history screen. If it doesn't
       * then it's above."): above the first row when they do not add up, or ask for something to be done (change to collect
       * or to hand over), in their warning look with the figure; after the last row otherwise, quiet. Per mint and per tab,
       * as the books are. */
      histAuditTop: !isPendingScreen && !!auditTitle && (hf === 'all' || allMode) && !ofCard && !looking && (auditTitle === 'DOES NOT ADD UP' || auditAction),
      histAuditEnd: !isPendingScreen && !!auditTitle && (hf === 'all' || allMode) && !ofCard && !looking && !(auditTitle === 'DOES NOT ADD UP' || auditAction),
      histAuditTitle: auditTitle,
      histAuditBody: auditBody,
      histAuditAction: !isPendingScreen && auditAction && !!auditTitle && (hf === 'all' || allMode) && !ofCard && !looking,
      histAuditCta: showChange ? 'SHOW QR CODE' : 'SCAN CHANGE',
      histAuditGo: () => (showChange && auditShow ? this.openTx(auditShow)
        : this.setState(p => ({ screen: 'sendScan', stack: p.stack.concat([p.screen]), flow: 'send' }))),
      histAuditInk: (auditTitle === 'DOES NOT ADD UP' || auditAction) ? 'var(--bad)' : auditTitle === 'ADDS UP' ? 'var(--ok-ink)' : 'var(--btc-ink)',
      histAuditEdge: (auditTitle === 'DOES NOT ADD UP' || auditAction) ? 'rgba(var(--bad-rgb),.5)' : 'rgba(var(--ink-rgb),.12)',
    };
  }

  // an Ecash ID's own list has no FILTER and no SEARCH: nothing of either is drawn
  HIST_FIND_NONE = { histFabs: false, histFilterOpen: false, histFilterBadge: false, histFilterCount: '', histFilterAria: 'Filter', histActiveShown: false,
    histSearchOpen: false, histFindCountShown: false, histFindLineShown: false, histFMintsShown: false, histFCurShown: false, histFNetsShown: false,
    histFMints: [], histFKinds: [], histFCur: [], histFNets: [], histFindText: '', histFindCount: '', histFindLine: '',
    histFindHasText: false, histFindNoText: false };

  /* HISTORY's FILTER and SEARCH, for the template: the two buttons over the list, the filter's panel and its parts, the
   * line that says a filter is on, and the search's box and what it found. `allMode`: a list that has them (HISTORY, or a
   * card's own list, whose card is `F.card`: no MINTS, CURRENCY where the card holds both or its rows are of both, NETWORK
   * where its rows moved on more than one; `rowsAll` is then the card's rows). */
  histFindVals(allMode, looking, histGroups, F, rowsAll, st, known, labelOf) {
    const s = st || this.state || {};
    const W = window.FoxyWallet;
    const none = () => {};
    const count = allMode ? this.histFilterCount(s) : 0;
    const searching = allMode && !!s.histSearch;
    const pill = (label, on, tap, aria) => ({ label: label, on: !!on, tap: tap, aria: aria || label,
      bg: on ? 'var(--acc)' : 'transparent', fg: on ? CTA_INK(s) : 'rgba(var(--ink-rgb),.55)',
      edge: on ? 'transparent' : 'rgba(var(--ink-rgb),.18)' });
    // the mints in the list, in the order they first come
    // every mint HISTORY knows of, rows or money (`histMintsKnown`), so a mint left out always has its button to come back
    const mints = Array.isArray(known) ? known.slice() : this.histMintsKnown(rowsAll);
    const card = !!(F && F.card);
    const anyUsd = card
      ? !!F.both || (rowsAll.some((g) => g.items.some((t) => t.unit === 'usd')) && rowsAll.some((g) => g.items.some((t) => t.unit !== 'usd')))
      : rowsAll.some((g) => g.items.some((t) => t.unit === 'usd'))
        || mints.some((m) => { try { return !!(W && W.twoUnits && W.twoUnits(m)); } catch (e) { return false; } });
    const netsAll = [['cashu', 'CASHU'], ['ln', 'LIGHTNING'], ['chain', 'ON CHAIN']];
    // a card's list offers the networks its rows moved on (and any it has left out, so it can be put back)
    const netsHad = card ? new Set([].concat(...rowsAll.map((g) => g.items.map((t) => this.histNetOf(t)))).concat(F.netOff || [])) : null;
    const nets = card ? netsAll.filter((n) => netsHad.has(n[0])) : netsAll;
    const shown = histGroups.reduce((n, g) => n + g.items.length, 0);
    const find = s.histFind || null;
    const taken = looking && !shown && find && find.taken ? find.taken : null;
    return {
      // the two round buttons at the foot: SEARCH on the left, FILTER on the right
      histFabs: allMode && !searching && !s.histFilterOpen && !s.fresh,
      histSearchGo: allMode ? () => this.histSearchOpen() : none,
      histFilterGo: allMode ? () => this.setState({ histFilterOpen: true }) : none,
      histFilterCount: count > 0 ? String(count) : '',
      histFilterBadge: count > 0,
      // what a screen reader says of the button: its count with it
      histFilterAria: count > 0 ? 'Filter, ' + count + ' on' : 'Filter',
      // the filter's panel, over the list
      histFilterOpen: allMode && !!s.histFilterOpen,
      histFilterDone: () => this.setState({ histFilterOpen: false }),
      histFilterClear: () => this.histFilterClear(),
      histFMintsShown: mints.length > 1,
      histFMints: mints.map((m) => pill(String(labelOf ? labelOf(m) : (this.histMintPlain ? this.histMintPlain(m) : m)).toUpperCase(), F.mintsOff.indexOf(m) < 0,
        () => this.histFilterFlip('mints', m, mints))),
      histFKinds: [pill('RECEIVED', F.kind !== 'out', () => this.histKindFlip('in')), pill('SENT', F.kind !== 'in', () => this.histKindFlip('out'))],
      histFCurShown: anyUsd,
      histFCur: ['usd', 'sat'].map((u) => pill(u === 'usd' ? 'DOLLARS' : 'BITCOIN', F.curOff.indexOf(u) < 0, () => this.histFilterFlip('cur', u, ['usd', 'sat']))),
      histFFrom: F.from, histFTo: F.to,
      histFFromInput: (e) => this.histDateSet('from', e && e.target ? e.target.value : ''),
      histFToInput: (e) => this.histDateSet('to', e && e.target ? e.target.value : ''),
      histFFromClear: () => this.histDateSet('from', ''),
      histFToClear: () => this.histDateSet('to', ''),
      histFFromSet: !!F.from, histFToSet: !!F.to,
      histFDateNote: String(s.histDateNote || ''), histFDateNoteShown: !!s.histDateNote,
      histFNets: nets.map((n) => pill(n[1], F.netOff.indexOf(n[0]) < 0, () => this.histFilterFlip('net', n[0], nets.map((x) => x[0])))),
      histFNetsShown: !card || nets.length > 1,
      // over the list while a filter is on: that some payments are hidden, and CLEAR
      histActiveShown: allMode && count > 0 && !searching,
      // the search: its box in place of the title, what it found under it
      histSearchOpen: searching,
      histSearchClose: () => this.histSearchClose(),
      histFindText: searching ? String(s.histFindText || '') : '',
      histFindInput: (e) => this.histFindSet(e && e.target ? e.target.value : ''),
      histFindPaste: () => this.histFindPaste(),
      histFindClear: () => this.histFindSet(''),
      histFindHasText: searching && !!String(s.histFindText || '').length,
      histFindNoText: searching && !String(s.histFindText || '').length,
      histFindPasteInk: CTA_INK(s),
      histFindCount: looking && shown > 0 ? (shown === 1 ? '1 MATCH' : shown + ' MATCHES') : '',
      histFindCountShown: looking && shown > 0,
      histFindLine: !looking || shown > 0 ? ''
        : card ? 'Nothing in this card\u2019s history matches that.'
        : taken ? 'You received this ecash on ' + this.txStamp(new Date(taken.at)) + '.'
        : 'No payment in your history matches that.',
      histFindLineShown: looking && shown === 0,
    };
  }

  /* The words of one book: its title (ADDS UP, DOES NOT ADD UP, LAST 500 PAYMENTS, or a change to collect or hand over),
   * the sentence under it, and whether it asks for something to be done. `A` is the book (`histAudit`, `histAuditUsd`),
   * `tab` its currency, `atMint` its mint (none: the connected mint), `any` whether it has rows, `st` the state drawn. HISTORY's card says one
   * book as it always did, and several together (`renderHistory`). */
  histBookWords(A, tab, atMint, any, st) {
    const s = st || this.state || {};
    const W1 = window.FoxyWallet;
    const balNow = A.balNow;
    const dueChange = A.dueChange, dueCount = A.dueCount;
    /* The audit. Walked back through every entry, the balance before the
     * first one should be nothing: a wallet starts empty. Whatever is left is
     * money no payment here accounts for — a restore from the words, a swap
     * whose record was lost — and it is said in red so the person can go and
     * find out, rather than trusting a number. Only when
     * the list is the whole ledger; five hundred of more cannot be checked
     * to the start. Sats held back for a lost swap are outside the balance and are
     * named too. */
    const held = Math.round(Number(W1 && W1.heldSats && W1.heldSats(atMint)) || 0);
    const whole = !!s.historyComplete && !s.fresh && any;
    const off = A.off;
    // (under HIDE BALANCE the books' figures are dots, the balance's own among them: outside review of Build 32, L11)
    const money = (n) => (s.hidden ? '\u2022\u2022\u2022\u2022\u2022\u2022' : tab === 'usd' ? this.unitFigure(Math.abs(n), 'usd') : this.stageMoney(Math.abs(n)));
    let auditTitle = '', auditBody = '';
    if (whole && off !== 0) {
      auditTitle = 'DOES NOT ADD UP';
      auditBody = 'Your balance is ' + money(balNow) + '. The payments below account for '
        + money(balNow - off) + '. ' + money(off) + (off > 0 ? ' more is here than' : ' less is here than')
        + ' they explain. A restore from your words, or a swap whose record was lost, can do this.';
    } else if (whole) {
      auditTitle = 'ADDS UP';
      // (said after the last row: `histAuditEnd`)
      auditBody = 'Every ' + (tab === 'usd' ? 'cent' : 'sat') + ' of your ' + money(balNow) + ' is accounted for by the payments above.';
    } else if (!s.fresh && any) {
      auditTitle = 'LAST 500 PAYMENTS';
      auditBody = 'Only the latest five hundred are kept, so the balance cannot be checked back to the start.';
    }
    // what the books say before anything held, recovered or charged is added: the sentences after it are `extra`
    const baseBody = auditBody;
    // held back in this tab's own unit: the dollar books name dollars held for a swap
    const heldHere = tab === 'usd' ? Math.round(Number(A.held) || 0) : held;
    if (heldHere > 0) {
      auditBody += (auditBody ? ' ' : '') + money(heldHere)
        + ' is held back for a swap the mint has not answered; it is not in the balance until it does.';
    }
    const fees = tab === 'usd' ? 0 : (this.topUpFeeSats ? this.topUpFeeSats(atMint) : 0);
    if (fees > 0 && whole) {
      auditBody += (auditBody ? ' ' : '') + money(fees)
        + ' went to the mint in fees for making small change, or for a payment that did not go through.';
    }
    const back = tab === 'usd' ? Math.round(Number(A.back) || 0) : (this.recoveringSats ? this.recoveringSats(atMint) : 0);
    if (back > 0) {
      auditBody += (auditBody ? ' ' : '') + money(back)
        + ' is being recovered from the mint: it took that piece for a swap after Foxy was put away, and the new pieces are collected the next time Foxy is online.';
    }
    /* Change that never arrived, and what to do about it.
     *
     * The receiver made it and holds it as a code on that payment's entry; it
     * is locked to this phone, so only this phone can take it. The card says
     * so and opens the scanner, instead of leaving a red number and no way
     * on. */
    /* And the other side of it: change this phone made for a payer and could
     * not hand over. It is a code on that payment's entry, and the card
     * takes the person straight to it. */
    const showChange = !dueChange && A.toShowCount > 0;
    if (showChange) {
      if (auditTitle === 'ADDS UP') auditTitle = 'CHANGE TO HAND OVER';
      auditBody = money(A.toShowSats) + ' of change for ' + (A.toShowCount === 1 ? 'a payer' : A.toShowCount + ' payers')
        + ' was made and has not reached them. Show them its code to scan.'
        + (auditTitle === 'CHANGE TO HAND OVER' ? ' Everything else adds up.' : ' ' + auditBody);
    }
    const auditAction = dueChange > 0 || showChange;
    if (dueChange > 0) {
      if (auditTitle === 'ADDS UP') auditTitle = 'CHANGE NOT COLLECTED';
      auditBody = money(dueChange) + ' of change from ' + (dueCount === 1 ? 'a payment' : dueCount + ' payments')
        + ' has not reached this phone. Ask the receiver to open that payment in their history and show its code, then scan it.'
        + (auditTitle === 'CHANGE NOT COLLECTED' ? ' Everything else adds up.' : ' ' + auditBody);
    }
    return { title: auditTitle, body: auditBody, action: auditAction, showChange: showChange,
             extra: auditBody.indexOf(baseBody) === 0 ? auditBody.slice(baseBody.length).trim() : '' };
  }

  /* One half of the two-way pill (a dark track, the chosen half raised, the other dimmed): history's DOLLARS | BITCOIN at the foot.
   * `look` is the chosen half's: 'frost', the pale frost pill, or 'fur', the fox's orange. */
  segLook(on, look) {
    if (!on) return { bg: 'transparent', blend: 'normal', ink: 'rgba(var(--ink-rgb),.55)', shadow: 'none' };
    return look === 'fur'
      ? { bg: "linear-gradient(160deg,rgba(255,255,255,.18) 0%,rgba(255,255,255,0) 45%,rgba(0,0,0,.22) 100%),"
            + "url('foxy-fur.webp') center/150% auto no-repeat,linear-gradient(160deg,#F2742B,#D9561A)",
          blend: 'normal,soft-light,normal', ink: '#fff',
          shadow: 'inset 0 2px 0 rgba(255,255,255,.35),inset 0 -3px 0 rgba(0,0,0,.18)' }
      : { bg: 'linear-gradient(160deg,#D6EEF7,#B9DCEA)', blend: 'normal', ink: '#10161B',
          shadow: 'inset 0 2px 0 rgba(255,255,255,.5),inset 0 -3px 0 rgba(0,0,0,.12)' };
  }

  /* txDetail: one transaction — amounts, fee, mint, payment id, audit record. */
  /** @param {RenderContext} c */
  renderTxDetail(c) {
    const { s, sc, tx } = c;
    const two = !!(this.twoUnitsOn && this.twoUnitsOn());
    // the proofs this payment consumed and produced, if the record is still kept
    const audit = (window.FoxyWallet && window.FoxyWallet.auditTrail && tx.hash)
      ? window.FoxyWallet.auditTrail(tx.hash) : [];
    const txText = String((tx && (tx.token || (tx.dir === 'in' ? tx.changeToken : tx.kept))) || '');
    const txLocked = !!(tx && (tx.locked || (audit || []).some(a => a && a.lockedTo)));
    const txRefundUntil = (tx && tx.dir !== 'in' && tx.token && txLocked && !tx.card && window.FoxyWallet && window.FoxyWallet.tokenRefundUntil)
      ? Number(window.FoxyWallet.tokenRefundUntil(tx.token)) || 0 : 0;
    // PROOF OF PAYMENT (`txProof`): the record shown and shared, one field a line
    const proof = sc === 'txDetail' && this.txProof ? this.txProof(tx, audit) : null;
    const proofText = proof ? JSON.stringify(proof, null, 1) : '';
    const vals = {
      isTxDetail: sc === 'txDetail',
      /* (false for a card's receipt of a payment made at another phone, which says its amount and time and no more:
       * 26v-card-receipts.js, `fcReceiptDetail`) */
      txFull: true,
      /* SENT is what the recipient got; TOTAL is what left the wallet. The
       * difference is the fee, and the screen now shows all three rather than
       * two numbers that do not visibly relate. */
      txSentLabel: tx.dir === 'in' ? 'RECEIVED' : 'SENT',
      txSent: (tx.dir === 'in' ? '+' : '\u2212') + (tx.unit ? this.unitMoney(tx.amount, tx.unit) : this.money(tx.sats, this.txFiat(tx, tx.sats)).main),
      txTotal: (tx.dir === 'in' ? '+' : '\u2212') + (tx.unit ? this.unitMoney(this.txTotalUnit(tx), tx.unit) : this.money(this.txTotalOut(tx), this.txFiat(tx, this.txTotalOut(tx))).main),
      txTotalAlt: (tx.unit === 'usd' && two) ? 'DOLLARS'
        : tx.unit ? this.unitLabel(tx.unit) + ' ecash' : this.money(this.txTotalOut(tx), this.txFiat(tx, this.txTotalOut(tx))).sub,
      /* Which mint carried this. The screen said LIGHTNING and never said
       * whose — and the mint is the party that held the money. At a mint with
       * two balances, the row's own mint, which a swap or a payment names. */
      /* (HISTORY lists every mint's payments, so the row's own mint, wherever the wallet is now; one that names none was the
       * connected mint's) */
      txMint: tx.mint ? (this.mintNameOf(tx.mint) || String(tx.mint).replace(/^https?:\/\//, ''))
        : this.mintName() || 'unknown',
      // a swap between balances: the rate the mint gave, kept on the row
      txSwapShown: two && tx.kind === 'swap',
      /* The wallet keeps the rate on the row as a plain number (dollars per
       * bitcoin); an object with usdPerBtc is read the same way. */
      txSwapRate: (two && tx.kind === 'swap' && this.swapRateOf(tx.mintRate) > 0)
        ? '\u20bf 1 = $ ' + this.group(Math.round(this.swapRateOf(tx.mintRate))) : 'The mint\u2019s rate',
      /* Sats paid for a dollar amount that was talked over first: what was
       * asked, the payer's price it was worked out at and how old that was,
       * and, when the sats are to be swapped into dollars here, what the
       * swap gave or how it stands. */
      /* And the mirror: dollars a dollar card paid for sats this phone asked, at this phone's own price (`askOwn`, said as
       * THIS PHONE'S PRICE: it was not the payer's), and what the swap into bitcoin gave. */
      txAskShown: tx.dir === 'in' && ((!tx.unit && Number(tx.usdAsked) > 0) || (tx.unit === 'usd' && Number(tx.satsAsked) > 0)),
      txAsked: tx.unit === 'usd' ? this.unitFigure(Math.round(Number(tx.satsAsked) || 0), 'sat')
        : this.unitFigure(Math.round(Number(tx.usdAsked) || 0), 'usd'),
      txAskPriceHead: tx.askOwn ? 'THIS PHONE\u2019S PRICE' : 'THEIR PRICE',
      txAskPrice: Number(tx.askRate) > 0
        ? '\u20bf 1 = $ ' + this.group(Math.round(Number(tx.askRate)))
          + ((() => {
            const words = (this.priceAgeWords && tx.askAgeMs != null) ? this.priceAgeWords(Number(tx.askAgeMs)) : '';
            return words ? ', seen ' + words.toLowerCase() : '';
          })())
        : '\u2014',
      txConvertShown: tx.dir === 'in' && ((!tx.unit && Number(tx.usdAsked) > 0) || (tx.unit === 'usd' && Number(tx.satsAsked) > 0)) && !!tx.convert,
      txConverted: tx.unit === 'usd' ? (tx.convert === 'done'
        ? (Number(tx.convertSats) > 0 ? this.unitFigure(Math.round(Number(tx.convertSats)), 'sat') : 'Bitcoin')
        : tx.convert === 'owed' ? 'Once online'
        : tx.convert === 'claimed' ? 'Soon'
        : tx.convert === 'swapping' ? 'Under way'
        : tx.convert === 'failed' ? 'Not swapped, still dollars'
        : (tx.convert === 'kept' && tx.convertWhy === 'small') ? 'Too little after the fee'
        : (tx.convert === 'kept' && tx.convertWhy === 'spent') ? 'Spent first'
        : tx.convert === 'kept' ? 'Kept as dollars' : '')
        : tx.convert === 'done'
        ? (Number(tx.convertUsd) > 0 ? this.unitFigure(Math.round(Number(tx.convertUsd)), 'usd') : 'Dollars')
        // owed waits for a connection; in the pile, it waits only for a quiet moment
        : tx.convert === 'owed' ? 'Once online'
        : tx.convert === 'claimed' ? 'Soon'
        : tx.convert === 'swapping' ? 'Under way'
        : tx.convert === 'failed' ? 'Not swapped, still bitcoin'
        : (tx.convert === 'kept' && tx.convertWhy === 'small') ? 'Too little after the fee'
        : (tx.convert === 'kept' && tx.convertWhy === 'spent') ? 'Spent first'
        : tx.convert === 'kept' ? 'Kept as bitcoin' : '',
      /* The payment's QUICK CODE: three words the other side's Foxy shows for this same payment (09a-payment-words.js), for
       * naming it over the phone or against a shop's order. Only where the entry kept what it is made from; tap to copy. */
      txQuick: tx.quick || '',
      txHasQuick: !!tx.quick,
      txCopyQuick: () => {
        if (!tx.quick) return;
        this.toast(this.copyText(tx.quick) ? 'Quick code copied' : 'Could not copy');
      },
      /* PAYMENT ID on a payment only (the review of 2026-11-27). A receive's id is the mint's quote id, which at a mint
       * without signed quotes (NUT-20) is money to whoever reads it while the quote is paid and not yet minted. A payment's
       * mints nothing: a Lightning payment's is its melt quote's id, an on-chain one's `onchain-` and its melt quote's id,
       * an ecash payment's the token's own name on this phone. */
      /* Money in by an invoice: the quote, short, beside its QUICK CODE, so the mint can be asked about it (T7, Build 33); its
       * whole id is on the row and in a report */
      txPaymentId: tx.dir !== 'in' ? (tx.hash || '') : tx.quote ? (tx.quote.length > 12 ? tx.quote.slice(0, 12) + '\u2026' : tx.quote) : '',
      txHasPaymentId: tx.dir !== 'in' ? !!tx.hash : !!tx.quote,
      /* The one identifier on this screen an explorer can find.
       *
       * PAYMENT ID is the mint's melt quote id with `onchain-` in front — the
       * one pasted into mempool.space finds nothing, which is how this row
       * came to exist. The transaction id comes from the NUT-30
       * outpoint and is a real one. It appears only once the mint has broadcast,
       * and only on an on-chain payment; everything else has no such field and
       * the row stays away rather than showing an empty label.
       *
       * Tap to copy, because sixty-four characters is not something anybody
       * reads off a screen into another one. */
      txTxid: tx.txid || '',
      txHasTxid: !!tx.txid,
      txCopyTxid: () => {
        if (!tx.txid) return;
        this.toast(this.copyText(tx.txid) ? 'TXID Copied' : 'Could not copy');
      },
      /* The proof that a Lightning payment was made: its preimage, which only
       * somebody paid that invoice can know. Shown where the mint gave one;
       * a payment between two wallets at one mint has none. Tap to copy, as
       * the transaction id is. */
      txPreimage: tx.preimage || '',
      txHasPreimage: !!tx.preimage,
      /* PROOF OF PAYMENT, for a receive and a payment alike (the keeper, 2026-11-27): what this phone can send the other side
       * in a dispute, shown as it is sent. SHARE PROOF hands it to the phone's share sheet, as SHARE TOKEN does a token; where
       * there is none, it is copied. */
      txProofShown: !!proof,
      // (PENDING beside the heading, the status line's own word, while it is not settled)
      txProofPending: !!proof && proof.status === 'pending',
      txProofText: proofText,
      txProofCta: 'SHARE PROOF',
      txShareProof: () => {
        if (!proofText) return;
        const W = window.FoxyWallet;
        if (W && W.share && W.share(proofText)) return;
        const copied = this.copyText(proofText);
        this.toast(copied ? 'Proof of payment copied' : 'Could not copy', !copied);
      },
      /* PROVE THIS PAYMENT, under the proof (26zb-find-lost.js `flProve`): the mint asked again now, and the proof shared with
       * what it said. FIND THIS MONEY, for any payment of this phone's own: its rules, and the button that fixes it. */
      txProveCta: 'PROVE THIS PAYMENT',
      txProve: () => this.flProve(tx),
      txFindShown: sc === 'txDetail' && !!tx && !!tx.hash && !tx.cardReceipt && !tx.forKeeper,
      txFindCta: 'FIND THIS MONEY',
      txFindLost: () => this.flFromRow(tx),
      txCopyPreimage: () => {
        if (!tx.preimage) return;
        this.toast(this.copyText(tx.preimage) ? 'Proof of payment copied' : 'Could not copy');
      },
      /* And on a Lightning receive, the payment hash of the invoice: what a
       * payer's proof of payment is held against. */
      txPayHash: tx.payHash || '',
      txHasPayHash: !!tx.payHash,
      txCopyPayHash: () => {
        if (!tx.payHash) return;
        this.toast(this.copyText(tx.payHash) ? 'Payment hash copied' : 'Could not copy');
      },
      /* What this payment consumed and produced: a count and a copy button.
       * The proofs themselves are hex, they are long, and the outputs of a
       * recent payment are live change with no business on screen. */
      txHasAudit: !!(audit && audit.length),
      /* A record older than the last hundred is a receipt: the counts, and the
       * public values of what left, with the pieces themselves let go. */
      txAuditLine: (audit && audit.length)
        ? (audit[0].slim ? Number(audit[0].ins) || 0
           : Math.max((audit[0].inputs || []).length, (audit[0].ys || []).length)) + ' proofs in  \u00b7  '
          + (audit[0].slim ? Number(audit[0].outs) || 0 : (audit[0].outputs || []).length) + ' proofs out'
        : '',
      /* A payment locked to the phone that asked for it, once the mint says
       * its pieces are spent: they could only be spent by that phone's key,
       * and the signature they were spent with is kept here. That is what
       * shows somebody else who took the payment. The pieces are spent, so
       * copying them hands over nothing. DELETE is the person's to press:
       * a receipt is also a record of who was paid. */
      txHasReceipt: !!(audit && audit[0] && audit[0].spent && (audit[0].inputs || []).length),
      txReceiptLine: (audit && audit[0] && audit[0].spent)
        ? 'Taken by the key it was locked to.' : '',
      txReceiptCta: s.txReceiptCopied ? 'COPIED' : 'COPY RECEIPT',
      txCopyReceipt: () => {
        const a = audit && audit[0];
        if (!a || !a.spent) return;
        const text = JSON.stringify({
          what: 'a Cashu payment locked to one key (NUT-11), and the signature its pieces were spent with (NUT-07)',
          mint: a.mint, paid: a.at, sats: a.sats, lockedTo: a.lockedTo, spentSeenAt: a.spent.at,
          proofs: (a.inputs || []).map((p, i) => ({ amount: p.amount, id: p.id, secret: p.secret, C: p.C,
                                                    witness: a.spent.witness[i] })),
        });
        if (!this.copyText(text)) { this.toast('Could not copy', true); return; }
        this.setState({ txReceiptCopied: true });
        setTimeout(() => this.setState({ txReceiptCopied: false }), 1600);
      },
      txDeleteReceipt: () => {
        const W = window.FoxyWallet;
        if (!W || !W.forgetReceipt || !tx.hash) return;
        if (W.forgetReceipt(tx.hash)) { this.toast('Receipt deleted'); this.setState({ txReceiptAt: 0 }); }
      },
      txAuditCta: s.txAuditCopied ? 'COPIED' : 'COPY RECORD',
      txCopyAudit: () => {
        /* A record to share, not money. A proof's secret with its signature
         * spends it, and the outputs here can be live change. The copy keeps
         * amounts, keysets and a secret's first characters to match on. */
        const brief = p => ({ amount: p && p.amount, id: p && p.id,
          secret: String((p && p.secret) || '').slice(0, 8) + '\u2026' });
        const shareable = (audit || []).map(a => Object.assign({}, a, {
          inputs: (a.inputs || []).map(brief),
          outputs: (a.outputs || []).map(brief),
        }));
        const ok = this.copySecret(JSON.stringify(shareable, null, 2));
        this.setState({ txAuditCopied: ok });
        clearTimeout(this._auditT);
        this._auditT = setTimeout(() => this.setState({ txAuditCopied: false }), 2000);
      },
      /* A payment taken on trust says so where the word PENDING would be, and
       * then says what that means. "Pending" on its own is what a broadcast
       * says, and a broadcast cannot be taken away from anybody. */
      // FAILED before PENDING: a refused payment taken back is not settled, and is not waiting either
      // (Build 33) a payment that did not go and pieces spent elsewhere say so; an invoice's own row says EXPIRED, or NOT PAID YET while it waits
      txStatus: tx.tillKept ? 'NOT PAID' : tx.highRisk ? 'HIGH RISK' : tx.atRisk ? 'AT RISK' : tx.writtenOff ? 'WRITTEN OFF'
        : tx.didNotGo ? 'DID NOT GO' : tx.spentElsewhere ? 'SPENT ELSEWHERE' : tx.cidSpent ? 'TAKEN BACK OR COLLECTED' : tx.invoice === 'expired' ? 'EXPIRED' : tx.invoice === 'waiting' ? 'NOT PAID YET' : tx.failed ? 'FAILED' : tx.cardWaits ? 'SETTLES ONLINE' : (tx.pending && tx.dir === 'out' && txLocked && !tx.card) ? 'NOT PICKED UP YET' : tx.pending ? 'PENDING' : 'COMPLETE',
      txStatusInk: (tx.atRisk || tx.highRisk) ? 'var(--bad)' : 'var(--ink)',
      /* An over-payment and its change, which are one transaction.
       *
       * Offline with no exact pieces the payer covers the amount and the
       * receiver hands the difference back, so the list shows the net — and
       * this is where the arithmetic lives: what moved, what came back, what it
       * came to. Kept on the entry, so somebody reporting a payment that looked
       * wrong can send these three numbers rather than describe them. Nothing shows on an ordinary payment. */
      /* A row in dollars has the same three figures under its own names, in
       * cents (`grossAmount`, `changeAmount`, `amount`), said as dollars. */
      txHasChange: (tx.unit === 'usd' ? Number(tx.changeAmount) : Number(tx.changeSats)) > 0,
      txGross: (tx.dir === 'in' ? 'Received ' : 'Paid ')
        + (tx.unit === 'usd' ? this.moneyIn(tx.grossAmount, 'usd')
          : this.money(Number(tx.grossSats) || 0, this.txFiat(tx, Number(tx.grossSats) || 0)).main),
      txChange: (tx.unit === 'usd' ? this.moneyIn(tx.changeAmount, 'usd')
        : this.money(Number(tx.changeSats) || 0, this.txFiat(tx, Number(tx.changeSats) || 0)).main)
        + (tx.changeState === 'never came' || tx.changeState === 'never sent' ? ' expected'
           : tx.changeState === 'not handed' ? (tx.fromCard ? ' owed to the card' : ' owed to them')
           : (tx.changeState === 'given back' && tx.fromCard) ? ' put back on the card'
           : tx.changeState === 'owed' || tx.changeState === 'making' ? ' due'
           : tx.changeState === 'collected' ? ' collected later'
           : tx.changeState === 'given up' ? ' given up'
           : tx.dir === 'in' ? ' given back' : ' back'),
      txChangeNet: (tx.dir === 'in' ? '+' : '\u2212')
        + (tx.unit === 'usd' ? this.moneyIn(tx.amount, 'usd') : this.money(tx.sats, this.txFiat(tx, tx.sats)).main),
      txChangeState: tx.changeState === 'never came' ? 'The change never arrived.'
        : tx.changeState === 'never sent' ? 'The change could not be sent, so it was all kept.'
        /* Paid from a card on chain: the reserve the transaction did not use
         * is the card's, made into pieces for it and put on at its next tap. */
        : (tx.changeState === 'not handed' && tx.fromCard)
          ? 'The fee the payment did not use is waiting for the card it was paid from. Tap that card to put it back on.'
        : (tx.changeState === 'given back' && tx.fromCard) ? 'The fee the payment did not use is back on the card.'
        : (tx.changeState === 'not handed' && /^card/.test(String(tx.memo || '')))
          ? 'Their change was made and is waiting for their card. It is locked to that card: '
            + 'open CARD at the top left of home, and tap the card, to put it back.'
        : tx.changeState === 'not handed' ? 'Their change was made and could not be handed over. '
          + 'Show them the token below: it is locked to their phone, so only they can take it.'
        : tx.changeState === 'owed' ? 'Waiting for the change.'
        : tx.changeState === 'collected' ? 'The change was collected later, and is a payment of its own in this list.'
        : tx.changeState === 'making' ? 'Making the change.'
        : tx.changeState === 'given up' ? 'The card’s owner gave up this change: the card no longer listed it, so it could not be put back.'
        : '',
      txChangeStateInk: (tx.changeState === 'never came' || tx.changeState === 'never sent'
                         || tx.changeState === 'not handed')
        ? 'var(--bad)' : 'rgba(var(--ink-rgb),.55)',
      txAtRisk: !!tx.atRisk || !!tx.highRisk,
      txClaimCta: s.txClaiming ? (tx.highRisk ? 'CHECKING\u2026' : 'CLAIMING\u2026') : tx.highRisk ? 'MAKE IT SAFE NOW' : 'CLAIM NOW',
      txClaimNow: () => (tx.highRisk ? this.settleAtRiskNow() : this.claimAtRiskNow()),
      txAtRiskLine: tx.atRisk
        ? 'You accepted this while you and the payer were both offline, so nothing here could '
          + 'settle it. It is counted in your balance, and until this phone is online the payer '
          + 'can still spend their copy and take it back. Connect to settle it.'
        : tx.highRisk
        ? 'They refused this payment and did not send it back locked to you. They have seen this '
          + 'ecash and can still redeem it. It is in your balance and you can spend it, and Foxy swaps '
          + 'it for ecash nobody has seen as soon as it has a connection.'
        : '',
      /* A card's payment taken while this phone was offline: what it is while it waits for the mint, and, where it did
       * not settle, why, in one sentence (the card that said so at the time had more: 11-cards.js, `cardKeptLostCard`).
       * Amber while it waits, red once it failed. No CLAIM NOW: the claim runs by itself whenever there is a route. */
      txCardLine: tx.loadWaits
        ? 'This money is made for the card and waits on this phone. Only that card can take it. Tap TAP CARD and hold the card to put it on.'
        : tx.cardWaits
        ? 'A card paid this while this phone was offline. The card signed it over to this phone, and Foxy settles it with '
          + 'the mint the next time this phone is online.'
          + (tx.cardDate > 0 && this.fcDay ? ' Be online before ' + this.fcDay(tx.cardDate) + ': after that the card\u2019s owner can take it back.' : '')
        : (tx.failed && tx.cardWhy === 'signature' && /^(unwound|retired)$/.test(String(tx.cardKept || '')))
        ? 'The mint would not take the card\u2019s signature, so it is not in your balance, and the money goes back to the card\u2019s owner.'
        : (tx.failed && tx.cardKept === 'spent')
        ? 'The mint said this card\u2019s money had already been spent before this phone could settle it, so it is not in your balance.'
        : (tx.failed && tx.cardKept === 'unwound')
        ? 'This phone could not settle it before its date, and the money went back to the card\u2019s owner.'
        : (tx.failed && tx.cardKept === 'retired')
        ? 'The mint changed its keys or its fee after the card paid, and would not take the card\u2019s signature, so it is not in your balance.'
        : '',
      txCardShow: !!(tx.loadWaits || tx.cardWaits || (tx.failed && /^(spent|unwound|retired)$/.test(String(tx.cardKept || '')))),
      // (money made for a card and not on it yet: TAP CARD puts it on, with the card's PIN, `fcWriteAsk`)
      txCardTapShow: !!tx.loadWaits,
      // (held to the card its row is owed to: the PIN typed goes to that card alone, `only`)
      txCardTap: () => { if (this.fcWriteAsk) this.fcWriteAsk(tx.card ? { only: tx.card } : {}); },
      txCardBg: tx.failed ? 'rgba(var(--bad-rgb),.1)' : 'rgba(247,147,26,.1)',
      txCardEdge: tx.failed ? 'rgba(var(--bad-rgb),.45)' : 'rgba(247,147,26,.45)',
      txCardInk: tx.failed ? 'var(--bad)' : 'var(--btc-ink)',
      /* RECLAIM is a swap that takes a token's proofs back, and offering it is
       * only safe while this phone can find out whether anybody has taken them.
       * Offline it cannot: the receiver may be holding that very payment on
       * trust, unswapped, because they have no route either — and taking it back
       * is the double spend they agreed to risk, handed to them by a button.
       * The token is still on the screen to show
       * or copy; what goes is the offer to undo it. */
      // the token is still there to show or copy: handing it to the same person
      // again is not a double spend
      /* And it stays after it is claimed, and the change a
       * receiver made stays on the payment it was for: somebody who says the
       * money never reached them can be shown the very token, and their own
       * wallet tells them whether it was taken. What is shown is `txText`:
       * the unclaimed token, or the kept one, or — on a payment received —
       * the change made for the payer. */
      txHasToken: !!txText,
      txTokenTitle: tx.dir === 'in' ? 'PAYER CHANGE TOKENS' : (tx.token ? 'PAYMENT TOKEN' : 'PAYMENT TOKEN \u00b7 CLAIMED'),
      txTokenNote: tx.dir === 'in'
        ? (tx.token ? 'Not handed over yet. Locked to the payer\u2019s phone: only they can take it.'
                    : 'Locked to the payer\u2019s phone. If they say it never came, show them this: their wallet will take it, or say it was already claimed.')
        : (tx.token
          ? (txLocked && !tx.card
            ? (txRefundUntil > Date.now()
              ? 'This ecash is locked to the person you sent it to, so only they can take it. It is waiting for them. If they don\u2019t take it by ' + this.histDayName(new Date(txRefundUntil), new Date()) + ', it comes back to you by itself.'
              : txRefundUntil > 0
              ? 'Nobody took it in time. Foxy is bringing it back to you.'
              : 'This ecash is locked to the person you sent it to, so only they can take it. It is waiting for them, and it can\u2019t be taken back.')
            : '')
          : 'Already claimed. Shown to whoever was paid, their wallet will say so.'),
      txTokenNoteShown: !(tx.dir !== 'in' && tx.token && !(txLocked && !tx.card)),
      /* Taking it back is. RECLAIM swaps the proofs away from whoever has them,
       * and on a payment that crossed a tap that is somebody holding it on
       * trust with no route to settle it — the mint will honour the swap and
       * they have no way to see it coming. Offline it is worse again: this
       * phone cannot even find out whether anybody took it. A locked token
       * carries someone else's key and cannot be reclaimed by this phone. */
      // (Build 34, the review's L5) hidden while ASK FOXY's TAKE IT BACK runs on this payment (26x-help-flows.js `hxTakeBack`)
      txCanReclaim: !!tx.token && tx.dir !== 'in' && !tx.handedByTap && !txLocked && !this.offlineNow() && !(this._hxTaking && tx.hash && this._hxTaking[tx.hash]),
      txReclaimCta: s.txReclaiming ? 'RECLAIMING\u2026' : 'RECLAIM THESE SATS',
      txReclaimInk: s.txReclaiming ? 'rgba(var(--ink-rgb),.4)' : 'var(--ink)',
      txReclaim: () => this.reclaimFromTx(tx.token, tx.hash),
      /* The same token as a code, for somebody standing there with a camera.
       * It is the token screen a send ends on, opened on this entry's token,
       * with the way back leading here. */
      txShowQr: () => {
        if (!txText) return;
        console.log('[foxy] history: showing an entry\u2019s token as a code');
        /* A token still unclaimed goes to the token screen, which watches for
         * it being taken. One already claimed, or change made for a payer, is
         * only shown: that screen would see "claimed" and close under the
         * person looking at it. */
        if (tx.token && tx.dir !== 'in') { this.showTokenCode(tx.token, tx.hash || ''); return; }
        if (this.stageScreen) {
          this.stageScreen('keptToken', {
            title: tx.dir === 'in' ? 'Payer<br>change' : 'Payment<br>token',
            qr: txText,
            body: tx.dir === 'in'
              ? 'The payer scans this to take their change. If it was already taken, their wallet will say so.'
              : 'Already claimed. Scanned by whoever was paid, their wallet will say so.',
            button: 'DONE', go: () => {},
          });
        }
      },
      txTokenCta: 'SHARE TOKEN',
      txCopyToken: () => {
        const W = window.FoxyWallet;
        if (!txText) return;
        if (!W || !W.share || !W.share(txText)) {
          const ok = this.copySecret(txText);
          this.toast(ok ? 'Copied.' : 'Could not share.', !ok);
        }
      },
      // an ecash transaction never touched lightning
      /* An ecash transfer is not Lightning.
       *
       * A token receive showed NETWORK: Lightning while its payment id read
       * token-1789157866360 — no Lightning was involved. The send side got
       * this right because its memo says 'ecash'; the receive side had
       * nothing to go on but the quote id, which is exactly the signal.
       *
       * An on-chain payment read Lightning the same way, with a bc1 address
       * under TO and onchain-01a0c093… under PAYMENT ID.
       * Nothing sets rail on those entries, so they fell through to the
       * default, and the id is the signal here too (16a-onchain.js). */
      /* And a request another Foxy paid, by tap or over Tor: its id starts
       * req-, and it showed as a Lightning payment on the receiver between
       * two phones at one mint. Change that
       * came back and ecash taken back are ecash the same way. */
      // the network HISTORY's filter files it under (`histNetOf`), where the row says; otherwise read as it always was
      txNetwork: tx.net ? ({ cashu: 'CASHU', ln: 'LIGHTNING', chain: 'ON-CHAIN' })[tx.net] || 'LIGHTNING' : (tx.token || tx.memo === 'ecash'
        || /^(token-|req-|tap-change-|reclaim-)/.test(String(tx.hash || ''))) ? 'CASHU'
        : String(tx.hash || '').indexOf('onchain-') === 0 ? 'ON-CHAIN'
        : (tx.rail || 'LIGHTNING'),
      txPartyLabel: tx.dir === 'in' ? 'FROM' : 'TO',
      txParty: this.legacyName(tx.party || tx.name || '—'),
      txHasNote: !!tx.note,
      txNote: tx.note || '',
      // a note can be added to any payment, and changed
      txNoteCta: tx.note ? 'EDIT NOTE' : 'ADD A NOTE',
      txNoteEdit: () => this.editTxNote(),
      txFee: tx.unit ? this.unitMoney(tx.feeAmount || 0, tx.unit) : this.money(tx.fee == null ? 0 : tx.fee, this.txFiat(tx, tx.fee == null ? 0 : tx.fee)).main,
      txFeeAlt: tx.unit ? this.unitLabel(tx.unit) : this.money(tx.fee == null ? 0 : tx.fee, this.txFiat(tx, tx.fee == null ? 0 : tx.fee)).sub,
      txTime: tx.stamp || tx.time || '—',
    };
    return (tx && tx.cardReceipt && this.fcReceiptDetail) ? Object.assign(vals, this.fcReceiptDetail(tx)) : vals;
  }

  /* One row of history at a mint with two balances, as designed:
   * the figure in the row's own unit (sats big on the bitcoin tab, cents on
   * the dollar tab), the running balance in that unit, and for a swap the
   * other leg's figure under it with the words that say so. */
  /* A payment's PROOF OF PAYMENT (the keeper, 2026-11-27): what one side of a payment can send the other in a dispute, made
   * from what this phone kept of it, and nothing that can spend money. A record in JSON, one field a line; the other side's
   * Foxy finds its own row of the payment by it, pasted into HISTORY's SEARCH (`findPayment`). By the network it moved on:
   *   Lightning  the invoice paid (`invoice`, a payment's own: a receive keeps none), its payment hash (`paymentHash`), and on
   *              a payment the preimage the mint was given for it (`preimage`): only whoever was paid can know the number
   *              that hashes to the invoice's payment hash, so the pair proves the invoice was paid. An invoice paid, its
   *              hash and its preimage are all spent: none of them pays anything to anybody.
   *   ecash      the fingerprint of the pieces paid (`fingerprint`, which the payer's and the receiver's entries both keep) and
   *              the value a mint knows each piece by (`ys`, NUT-00's Y, the record of what left this phone, `auditTrail`):
   *              with a piece's Y anybody can ask its mint whether it was spent (NUT-07) and nobody can spend it, which needs
   *              the piece's secret and its signature, never put here. A card's payment and a tap's are ecash or Lightning
   *              under the same rules.
   *   on chain   the transaction id (`txid`), and the address it went to where this phone kept one (`address`): public on
   *              the chain already.
   * And for every kind: the mint (`mint`), which way (`dir`, in or out), how much (`amount` in `unit`) and when (`at`). Never
   * the token, its secrets or signatures, a key, or the mint's quote id (`hash`: a paid quote not yet minted is money to
   * whoever holds its id). null where this phone kept nothing that proves the payment. */
  txProof(tx, audit) {
    if (!tx || tx.cardReceipt) return null;
    // nor for an invoice's own row (NOT PAID YET, EXPIRED, Build 33): no money came; the claim's own row is the payment
    if (tx.invoice) return null;
    /* Never for a payment that did not happen (the review of 2026-11-27): a failed one, one taken back by this phone, or the
     * taking back itself (`reclaimed`), whose pieces read as spent at the mint and could be shown as a payment made. */
    // (and pieces somebody else spent, Build 33: nothing this phone paid)
    if (tx.failed || tx.takenBack || tx.spentElsewhere || tx.cidSpent || tx.memo === 'reclaimed' || /^reclaim-/.test(String(tx.hash || ''))) return null;
    const hex = (v) => (typeof v === 'string' && /^[0-9a-f]{64}$/i.test(v.trim()) ? v.trim().toLowerCase() : '');
    const net = this.histNetOf ? this.histNetOf(tx) : (tx.net || 'ln');
    const W = window.FoxyWallet;
    const p = {};
    if (net === 'ln') {
      const inv = /^ln[a-z0-9]+$/i.test(String(tx.bolt11 || '')) ? String(tx.bolt11) : '';
      let ph = hex(tx.payHash);
      if (!ph && inv) { try { ph = hex(W && W.invoiceHash ? W.invoiceHash(inv) : ''); } catch (e) { ph = ''; } }
      if (inv) p.invoice = inv;
      if (ph) p.paymentHash = ph;
      if (tx.dir !== 'in' && hex(tx.preimage)) p.preimage = hex(tx.preimage);
    } else if (net === 'chain') {
      const txid = String(tx.txid || '').trim().toLowerCase().replace(/:\d+$/, '');
      if (hex(txid)) p.txid = txid;
      if (/^(bc1|tb1|bcrt1|[123mn])[a-zA-Z0-9]{20,90}$/.test(String(tx.address || ''))) p.address = String(tx.address);
    } else {
      if (/^[0-9a-z]{14}$/.test(String(tx.fp || ''))) p.fingerprint = String(tx.fp);
      const rec = (audit || [])[0];
      const ys = (rec && Array.isArray(rec.ys) ? rec.ys : []).map((y) => String(y || '').toLowerCase()).filter((y) => /^0[23][0-9a-f]{64}$/.test(y));
      if (ys.length) p.ys = ys;
    }
    if (!Object.keys(p).length) return null;
    const when = Number(tx.atMs) > 0 ? new Date(Number(tx.atMs)).toISOString() : '';
    // (`status`: "paid" once settled, "pending" while it is not: waiting for the other side, taken on trust, or for the mint)
    return Object.assign({ mint: String(tx.mint || (W && W.mintUrl) || '').replace(/\/+$/, ''), network: net, dir: tx.dir === 'in' ? 'in' : 'out',
      amount: tx.unit === 'usd' ? Math.round(Number(tx.amount) || 0) : Math.round(Number(tx.sats) || 0), unit: tx.unit === 'usd' ? 'usd' : 'sat' },
      when ? { at: when } : {}, { status: this.txProofPending(tx) ? 'pending' : 'paid' }, p);
  }

  /// Whether a payment's proof is of one not settled yet: said in it ("status") and beside its heading (PENDING).
  txProofPending(tx) {
    return !!(tx && (tx.pending || tx.atRisk || tx.cardWaits || tx.highRisk));
  }

  histRowTwo(t, tab, balOf, legFigure, legOf) {
    if (!t) return {};
    const usd = t.unit === 'usd';
    const sign = t.dir === 'in' ? '+ ' : '- ';
    const amount = usd ? Math.round(Number(t.amount) || 0) + (t.dir === 'in' ? 0 : Math.max(0, Math.round(Number(t.feeAmount) || 0)))
      : this.txTotalOut(t);
    const swap = t.kind === 'swap';
    const out = {
      amtText: sign + this.unitFigure(amount, usd ? 'usd' : 'sat'),
      amtSub: swap ? legFigure(t)
        : usd ? '' : (this.money(amount, this.txFiat(t, amount)).usd != null ? '$ ' + this.usd(this.money(amount, this.txFiat(t, amount)).usd) : ''),
    };
    /* Sats paid for dollars this phone asked for: the dollars asked under
     * the sats, and how the swap into dollars went where it has something to
     * say. What the swap gave is on the row once it has, or read from the
     * swap's own dollar row. A payment that is failed or at risk says that
     * instead, as every other row does. */
    const asked = !usd && !swap ? Math.round(Number(t.usdAsked) || 0) : 0;
    if (asked > 0) {
      out.amtSub = 'Asked ' + this.unitFigure(asked, 'usd');
      const leg = (t.convertSwap && legOf && legOf.get) ? legOf.get(t.convertSwap + '|usd') : null;
      const gave = t.convertUsd != null && Number(t.convertUsd) > 0 ? Number(t.convertUsd) : leg ? Math.round(Number(leg.amount) || 0) : 0;
      const said = t.convert === 'done' || (gave > 0 && t.convert === 'swapping' && !!leg)
        ? (gave > 0 ? 'Swapped into ' + this.unitFigure(gave, 'usd') : 'Swapped into dollars')
        : t.convert === 'owed' ? 'To be swapped into dollars once online'
        // in the pile already, so only waiting for nothing else to be going on
        : t.convert === 'claimed' ? 'To be swapped into dollars'
        : t.convert === 'swapping' ? 'Being swapped into dollars'
        : t.convert === 'failed' ? 'Not swapped. It stays bitcoin'
        : (t.convert === 'kept' && t.convertWhy === 'small') ? 'Too little to swap after the mint\u2019s fee'
        : (t.convert === 'kept' && t.convertWhy === 'spent') ? 'Spent before it was swapped'
        : t.convert === 'kept' ? 'Kept as bitcoin'
        : '';
      // (a card's payment waiting for the mint says that first: `cardWaits`)
      if (said && !t.failed && !t.atRisk && !t.highRisk && !t.cardWaits) out.metaRail = said;
    }
    /* The mirror on a dollar row: dollars a dollar card paid for sats this phone asked, the sats asked under them, and how
     * the swap into bitcoin went where the person holds bitcoin alone ("Asked ₿ 5,000 · Swapped into ₿ 4,961"). */
    const askedSats = usd && !swap ? Math.round(Number(t.satsAsked) || 0) : 0;
    if (askedSats > 0) {
      out.amtSub = 'Asked ' + this.unitFigure(askedSats, 'sat');
      const leg = (t.convertSwap && legOf && legOf.get) ? legOf.get(t.convertSwap + '|sat') : null;
      const gave = Number(t.convertSats) > 0 ? Number(t.convertSats) : leg ? Math.round(Number(leg.sats != null ? leg.sats : leg.amount) || 0) : 0;
      const said = t.convert === 'done' || (gave > 0 && t.convert === 'swapping' && !!leg)
        ? (gave > 0 ? 'Swapped into ' + this.unitFigure(gave, 'sat') : 'Swapped into bitcoin')
        : (t.convert === 'owed' || t.convert === 'claimed') ? 'To be swapped into bitcoin once online'
        : t.convert === 'swapping' ? 'Being swapped into bitcoin'
        : t.convert === 'failed' ? 'Not swapped. It stays dollars'
        : (t.convert === 'kept' && t.convertWhy === 'small') ? 'Too little to swap after the mint\u2019s fee'
        : t.convert === 'kept' ? 'Kept as dollars' : '';
      if (said && !t.failed && !t.atRisk && !t.highRisk && !t.cardWaits) out.metaRail = said;
    }
    if (swap) {
      return Object.assign(out, {
        name: ((t) => (typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(t) : t))('Swap'), initial: 'S',
        metaRail: (usd ? (t.dir === 'in' ? 'Bitcoin \u2192 dollars' : 'Dollars \u2192 bitcoin')
          : (t.dir === 'in' ? 'Dollars \u2192 bitcoin' : 'Bitcoin \u2192 dollars')),
        metaTime: 'At the mint\u2019s rate \u00b7 ' + t.time,
        metaColor: 'rgba(var(--ink-rgb),.6)',
      });
    }
    return out;
  }

  /* contacts: saved handles, and the search over them. */
  /** @param {RenderContext} c */
  renderContacts(c) {
    const { s, sc } = c;
    // the rows once a render: sorted by name, each with its star (16-history-lists.js)
    const rows = this.contactRows();
    const favs = rows.filter(r => r.star);
    const rest = rows.filter(r => !r.star);
    return {
      isContacts: sc === 'contacts',
      // FAVORITES first, the starred ones; RECENTS and ALL CONTACTS are the rest, each in the order it had
      contactFavs: favs,
      contactFavsShown: favs.length > 0,
      contactAll: rest,
      contactLetter: (rest[0] || {}).ini || '',
      contactRecents: rest.slice(0, 3),
      contactRestShown: rest.length > 0,
      // PASTE and SCAN, on the empty CONTACTS (the keeper, 2026-12-11): an Ecash ID or a Lightning address / LNURL added as a
      // contact, nothing paid (26o-cashu-id.js `ctAddAsk`); not offered where the wallet cannot read an ID, nor SCAN where it
      // cannot scan. PASTE reads the clipboard.
      ctAddShown: !!(window.FoxyWallet && window.FoxyWallet.cashuIdCheck),
      ctAddGo: () => this.cidClipboardAdd(),
      ctScanShown: !!(window.FoxyWallet && window.FoxyWallet.cashuIdCheck && window.FoxyWallet.scan),
      ctScanGo: () => this.cidScanAsk(),
      /* A contact is paid at a Lightning address, which offline can be neither
       * resolved nor paid. The list itself is local and could be shown, but a
       * screen of people none of whom can be paid is a worse answer than saying
       * so at the door. */
      goContacts: () => {
        if (this.offlineNow()) { this.offlineNo('Paying a contact'); return; }
        this.go('contacts');
      },
      openContactSearch: () => this.setState({ ctSearch: true, ctQuery: '' }),
      closeContactSearch: () => this.setState({ ctSearch: false, ctQuery: '' }),
      ctSearchOpen: !!s.ctSearch,
      ctQuery: s.ctQuery || '',
      /* Deliberate, not residue. Most people this app is for hold a Wallet
       * of Satoshi account, and a lightning address is easy to mistype in a
       * way that sends money to a stranger. This appends the domain to a
       * recipient being typed — it never claims to be the user's own
       * address, which is the thing the audit found and which stays gone. */
      ctQueryInput: (e) => this.setState({ ctQuery: e.target.value }),
      // PASTE beside the box while it is empty, through the phone (`pasteRead`; no system Paste in the page, 2026-12-03)
      ctPaste: () => this.pasteRead((t) => this.setState({ ctQuery: String(t).trim() })),
      ctPasteInk: CTA_INK(s),
      ctFocusRef: this._refCt || (this._refCt = (el) => this.autoFocus('ct', el)),
      ctEmpty: (s.ctQuery || '').trim().toLowerCase().length === 0,
      contactsEmptyText: 'Scan or paste an Ecash ID or a Lightning address to add a contact.',
      contactsEmpty: s.walletLive ? rows.length === 0 : !!s.fresh,
      contactsAny: s.walletLive ? rows.length > 0 : !s.fresh,
      ctResults: (function (qq) {
        if (!qq || s.fresh) return [];
        // favourites first, then the rest, each by name as CONTACTS lists them, each row with its star
        const hit = (c) => String(c.name || '').toLowerCase().indexOf(qq) >= 0 || String(c.handle || '').toLowerCase().indexOf(qq) >= 0;
        const found = (s.contacts || []).filter(hit);
        const byName = (a, b) => String(a.name || a.handle).localeCompare(String(b.name || b.handle), window.FoxyI18n ? window.FoxyI18n.lang() : undefined, { sensitivity: 'base' });
        return found.filter(c => c.star).sort(byName).concat(found.filter(c => !c.star).sort(byName))
          // each row pays its own contact: one shared handler paid the first match whichever row was tapped
          .map(c => Object.assign({ name: c.cid && this.cidRowName ? this.cidRowName(c) : this.legacyName(c.name), handle: c.cid ? 'ECASH ID' : c.handle, initial: this.legacyName(c.name).charAt(0), tint: c.tint,
            tap: () => this.ctPayOne(c) }, {
            starFill: c.star ? 'var(--acc)' : 'none', starInk: c.star ? 'var(--acc)' : 'rgba(var(--ink-rgb),.4)',
            starLabel: c.star ? 'Remove from favorites' : 'Add to favorites',
            starTap: (e) => { if (e && e.stopPropagation) e.stopPropagation(); this.contactStar(c); },
          }));
      }).call(this, (s.ctQuery || '').trim().toLowerCase()),
      ctHasResults: (function (qq) {
        if (!qq || s.fresh) return false;
        return (s.contacts || []).some(c => c.name.toLowerCase().indexOf(qq) >= 0 || c.handle.toLowerCase().indexOf(qq) >= 0);
      })((s.ctQuery || '').trim().toLowerCase()),
      ctCount: (function (qq) {
        if (!qq) return '';
        const n = (s.contacts || []).filter(c => c.name.toLowerCase().indexOf(qq) >= 0 || c.handle.toLowerCase().indexOf(qq) >= 0).length;
        return n === 1 ? '1 MATCH' : n + ' MATCHES';
      })((s.ctQuery || '').trim().toLowerCase()),
      // a full handle nobody has saved still resolves — payable, flagged as not a contact
      ctStrangerShown: (function (qq) {
        if (qq.indexOf('@') < 0 || qq.length < 5) return false;
        return !(s.contacts || []).some(c => c.handle.toLowerCase() === qq);
      })((s.ctQuery || '').trim().toLowerCase()),
      ctStrangerHandle: (s.ctQuery || '').trim().toLowerCase(),
      ctStrangerInitial: (s.ctQuery || '').trim().toLowerCase().charAt(0).toUpperCase(),
      ctNoneShown: (function (qq) {
        if (!qq) return false;
        const hit = !s.fresh && (s.contacts || []).some(c => c.name.toLowerCase().indexOf(qq) >= 0 || c.handle.toLowerCase().indexOf(qq) >= 0);
        return !hit && qq.indexOf('@') < 0;
      })((s.ctQuery || '').trim().toLowerCase()),
      // the stranger row pays the handle typed, never a saved contact whose handle merely contains it
      payStranger: () => this.ctPayOne(null, (this.state.ctQuery || '').trim().toLowerCase()),
    };
  }

  /* One search row's tap: an Ecash ID contact is paid as one (26o-cashu-id.js), a saved handle or the typed stranger
   * handle goes to the amount. */
  ctPayOne(c, typed) {
    // SEND ALL's destination (26zc-send-all.js)
    if (this.state.saOn && this.saContact) { this.saContact(c, typed); return; }
    if (c && c.cid) { this.cidPayStart(c); return; }
    const to = c ? c.handle : String(typed || '');
    if (!to) return;
    this.setState(p => ({
      screen: 'amount', stack: p.stack.concat([p.screen]), flow: 'send',
      recipient: to,
      recipientKind: 'email', ctSearch: false,
      amount: '', unit: 'USD', asset: '',
      wallet: '', walletAuto: false, walletTapped: false, feeQ: null,
    }));
  }
