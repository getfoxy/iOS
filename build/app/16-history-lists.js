
  // one row per contact, for the template's loops
  contactRows() {
    const s = this.state;
    const list = (s.contacts || [])
      .slice()
      .sort((a, b) => String(a.name || a.handle)
        .localeCompare(String(b.name || b.handle), window.FoxyI18n ? window.FoxyI18n.lang() : undefined, { sensitivity: 'base' }));
    return list.map(c => ({
      /* The star on the row's left (the keeper, 2026-11-24, PROTOTYPE): its own tap, which toggles it and opens nothing.
       * A starred contact is listed under FAVORITES and not again below (`renderContacts`). */
      star: !!c.star,
      starFill: c.star ? 'var(--acc)' : 'none',
      starInk: c.star ? 'var(--acc)' : 'rgba(var(--ink-rgb),.4)',
      starLabel: c.star ? 'Remove from favorites' : 'Add to favorites',
      starTap: (e) => { if (e && e.stopPropagation) e.stopPropagation(); this.contactStar(c); },
      // (one still called "Ecash ID" with its last characters, so two left unnamed are told apart: 26o-cashu-id.js `cidRowName`)
      name: c.cid && this.cidRowName ? this.cidRowName(c) : this.legacyName(c.name || c.handle),
      // an Ecash ID is a hundred characters nobody reads: said as what it is (26o-cashu-id.js)
      handle: c.cid ? 'ECASH ID' : c.handle,
      ini: String(this.legacyName(c.name || c.handle)).charAt(0).toUpperCase(),
      tint: c.tint || 'var(--acc)',
      // route through ctPayOne so SEND ALL, Ecash ID contacts, and Lightning addresses all follow the same path
      tap: () => this.ctPayOne(c),
    }));
  }

  /* Star a contact, or take its star off: written to the book on this phone (`starContact`), and the list on screen
   * at once. */
  contactStar(c) {
    const on = !c.star;
    const W = window.FoxyWallet;
    if (W && W.starContact) {
      try { W.starContact(c.handle, on); } catch (e) {
        this.toast(e && e.code === 'favorites-full' ? 'Up to 50 favorites' : 'That contact could not be changed.', true);
        return;
      }
    }
    this.setState(p => ({ contacts: (p.contacts || []).map(x => x.handle === c.handle
      ? Object.assign({}, x, { star: on }) : x) }));
  }

  // on launch, offer whatever payable thing is already on the clipboard
  /* ---- history and contacts ---- */

  /* What actually left the wallet for this transaction.
   *
   * A send of 500 that cost 2 in fees moved 502. Showing 500 means a week of
   * history cannot be reconciled against the balance, and nothing in the list
   * explains the difference.
   *
   * Incoming is unchanged: the mint's fee came out before the money arrived,
   * so the credited amount is already the true one. */
  /* The audit's arithmetic, in one place: the history screen draws it and
   * the HISTORY button rings for it, and the two must not disagree.
   *
   * Walked back from the balance now, newest first: a receive is taken off on
   * the way down and a send, with its fee, put back. Rows that moved nothing
   * yet — pending, failed, at risk, a bill still being collected, another
   * unit's ecash — carry the balance through unchanged. A payment whose
   * change has not come back cost its gross so far. */
  /* Part of the balance is with the mint and cannot be spent this minute.
   *
   * A swap that got no answer has its pieces held back until the mint says
   * whether it was made (04-lost-answers.js). The balance drops by that much
   * and a payment can only use the rest, with nothing on the screen to say
   * why — a phone showed only a small part of its balance for two minutes
   * while a top-up cut off by the network was being asked about. Said where
   * a person is about to pay: under the amount, and on the confirmation. ''
   * when nothing is held. */
  heldNote() {
    const W = window.FoxyWallet;
    const held = Math.round(Number(W && W.heldSats && W.heldSats()) || 0);
    if (!(held > 0)) return '';
    return this.stageMoney(held) + ' of your balance is currently pending with the mint. '
      + 'Please wait a minute and try again.';
  }

  /// The same, short, for under the balance on home. '' when nothing is held.
  heldPill() {
    const W = window.FoxyWallet;
    /* Under HIDE BALANCE the words stay and every figure is dots, as the balance's own are (outside review of Build 32, L11:
     * home said "$ 9.88 pending with the mint" under a hidden balance). */
    const fig = (text) => (this.state && this.state.hidden ? '\u2022\u2022\u2022\u2022\u2022\u2022' : text);
    const held = Math.round(Number(W && W.heldSats && W.heldSats()) || 0);
    if (held > 0) return fig(this.stageMoney(held)) + ' pending with the mint';
    /* A swap between balances the mint has not finished: what it took, in the
     * balance it came from ("$ 10.00 pending with the mint"), until the wallet
     * finishes it (26i-swap.js). Read first, so a dollar leg is not named twice. */
    if (this.twoUnitsOn && this.twoUnitsOn() && W && W.unitSwapsPending) {
      let swaps = [];
      try { swaps = W.unitSwapsPending() || []; } catch (e) { swaps = []; }
      const sum = { usd: 0, sat: 0 };
      swaps.forEach(r => { const u = r && r.from && r.from.unit === 'sat' ? 'sat' : 'usd'; sum[u] += Math.max(0, Math.round(Number(r && r.from && r.from.amount) || 0)); });
      const parts = ['usd', 'sat'].filter(u => sum[u] > 0).map(u => this.unitFigure(sum[u], u));
      if (parts.length) return fig(parts.join(' and ')) + ' pending with the mint';
    }
    /* Dollars held the same way, at a mint with two balances: a swap the mint
     * has not finished, named in dollars. */
    if (this.twoUnitsOn && this.twoUnitsOn() && W && W.heldIn) {
      let cents = 0;
      try { cents = Math.round(Number(W.heldIn('usd')) || 0); } catch (e) { cents = 0; }
      if (cents > 0) return fig(this.unitFigure(cents, 'usd')) + ' pending with the mint';
    }
    /* A held Lightning payment (`pendingMelts`) or an Ecash ID payment being made when Foxy closed (`cidOutbox` state 'making'):
     * shown on home while pending instead of disappearing silently until settled (read after swaps so a swap leg is not named twice). */
    if (W && (W.pendingMelts || W.cashuIdOutbox)) {
      const mSum = { usd: 0, sat: 0 };
      try {
        (W.pendingMelts ? W.pendingMelts() : []).forEach(m => {
          if (!m) return;
          const u = m.unit === 'usd' ? 'usd' : 'sat';
          mSum[u] += Math.max(0, Math.round(Number(m.amount != null ? m.amount : m.sats) || 0));
        });
      } catch (e) {}
      try {
        (W.cashuIdOutbox ? W.cashuIdOutbox() : []).forEach(r => {
          if (!r || r.state !== 'making') return;
          const u = r.unit === 'usd' ? 'usd' : 'sat';
          mSum[u] += Math.max(0, Math.round(Number(r.amount) || 0));
        });
      } catch (e) {}
      const mParts = [];
      if (mSum.usd > 0) mParts.push(this.unitFigure(mSum.usd, 'usd'));
      if (mSum.sat > 0) mParts.push(this.stageMoney(mSum.sat));
      if (mParts.length) return fig(mParts.join(' and ')) + ' pending with the mint';
    }
    const back = this.recoveringSats();
    if (back > 0) return fig(this.stageMoney(back)) + ' being recovered from the mint';
    /* A payment taken and still being swapped in at the mint: in the balance
     * already, and said here for the seconds until the swap lands
     * (`W.arrivingIn`). Dollars by their own figure, at a mint with two. */
    const arriving = this.arrivingNow ? this.arrivingNow() : { sat: 0, usd: 0 };
    const coming = [];
    if (arriving.usd > 0) coming.push(this.unitFigure(arriving.usd, 'usd'));
    if (arriving.sat > 0) coming.push(this.stageMoney(arriving.sat));
    if (coming.length) return fig(coming.join(' and ')) + ' arriving from the mint';
    /* A payment kept that nothing here has proved to be money (`W.unprovedWaiting`, 20-helpers.js `_requestPaid`): out of the balance,
     * and said with no figure, since its sender chose it (red team of b5/request-burn-29) */
    let unproved = 0;
    try { unproved = Math.max(0, Number(W && W.unprovedWaiting && W.unprovedWaiting()) || 0); } catch (e) { unproved = 0; }
    return unproved > 0 ? 'a payment waiting to be checked with the mint' : '';
  }

  /* Money arriving at this mint, per unit: taken (PAID) and still being swapped
   * in. { sat, usd }, each 0 when nothing is; dollars only at a mint with two. */
  arrivingNow() {
    const W = window.FoxyWallet;
    const of = (u) => { try { return Math.max(0, Math.round(Number(W && W.arrivingIn && W.arrivingIn(u)) || 0)); } catch (e) { return 0; } };
    return { sat: of('sat'), usd: this.twoUnitsOn && this.twoUnitsOn() ? of('usd') : 0 };
  }

  /* The audit's bucket for money arriving, in one unit: the hashes of the
   * entries it belongs to, and its share of the balance. Both are set aside
   * together, so a payment being swapped in neither counts nor reads as
   * missing (`W.arriving`). */
  /* Each of these four is at the connected mint, or at `mint` when one is named: HISTORY shows one mint's books at a time,
   * and not always the connected one's (`histShown`). */
  arrivingBucket(unit, mint) {
    const W = window.FoxyWallet;
    let list = [];
    try { list = (W && W.arriving) ? (W.arriving(unit, mint || undefined) || []) : []; } catch (e) { list = []; }
    const byHash = new Map();
    let amount = 0;
    list.forEach(a => {
      const n = Math.max(0, Math.round(Number(a && a.amount) || 0));
      amount += n;
      const h = String((a && a.hash) || '');
      if (h) byHash.set(h, (byHash.get(h) || 0) + n);
    });
    return { byHash, amount, count: list.length };
  }

  /// Fees the top-up swaps have cost at this mint, which no history row shows. 0 when none.
  topUpFeeSats(mint) {
    const W = window.FoxyWallet;
    return Math.round(Number(W && W.topUpFeeSats && W.topUpFeeSats(mint || undefined)) || 0);
  }

  /// What a melt the mint has not settled holds at this mint, in `unit` (W.meltingIn): for the audit only. 0 when none.
  meltingIn(unit, mint) {
    const W = window.FoxyWallet;
    try { return Math.max(0, Math.round(Number(W && W.meltingIn && W.meltingIn(unit, mint || undefined)) || 0)); } catch (e) { return 0; }
  }

  /// Sats a swap took after Foxy was put away, still to be collected (recoveringSats). 0 when none.
  recoveringSats(mint) {
    const W = window.FoxyWallet;
    return Math.round(Number(W && W.recoveringSats && W.recoveringSats(mint || undefined)) || 0);
  }

  /* Why a payment that is `shortBy` sats over the balance cannot go: because
   * that much is held back with the mint, when it is — or '' when it is
   * simply more than this phone has, held or not. It is a block, the same as
   * MORE THAN YOUR BALANCE is: the amount goes red, there is no button that
   * sends, and the words say to wait, not to pay less. */
  heldBlocks(shortBy) {
    const W = window.FoxyWallet;
    const held = Math.round(Number(W && W.heldSats && W.heldSats()) || 0);
    const short = Math.round(Number(shortBy) || 0);
    return (held > 0 && short > 0 && short <= held) ? this.heldNote() : '';
  }

  /* The books of one balance: `histAudit` for bitcoin, as it always was, and
   * `histAuditUsd` for dollars. At a mint with two balances each adds up on its
   * own, in its own unit: dollars walked back from the dollar balance in cents
   * with the rows' own `amount` and `feeAmount`, bitcoin from the sats with
   * `sats` and the fee. A row of the other unit carries the balance through
   * untouched. */
  /* `src`, where given, is another mint's history to add up instead of the connected mint's (`histShown`): its rows, its
   * balances and its url, each figure set aside (held, arriving, melting, recovering, fees) read at that mint. Home's ring
   * and every other caller ask with none, and get the connected mint's as they always did. */
  histAuditIn(unit, src) {
    return unit === 'usd' ? this.histAuditUsd(src) : this.histAudit(src);
  }

  /* Whose history HISTORY shows: the connected mint's, or another picked by the chevron beside its title (`histMint`, the
   * keeper's words of 2026-11-06: "It should say the mint name in the place of HISTORY. And there should be a chevron to make
   * it easy to change between mint histories."). Only what is shown changes; the wallet stays where it is. Another mint's
   * rows are `histOther`, read by `loadHistory`; until they come, `loading`. Its balances are read at it, and so is whether
   * it has two. */
  histShown() {
    const s = this.state;
    const W = window.FoxyWallet;
    const strip = (u) => String(u || '').replace(/\/+$/, '');
    const here = strip(W && W.mintUrl);
    const want = strip(s.histMint);
    if (!want || want === here) return { mint: here, other: false, history: s.history || [], loading: false };
    const o = (s.histOther && s.histOther.mint === want) ? s.histOther : null;
    const bal = (u) => { try { return Math.max(0, Math.round(Number(W && W.balanceOf && W.balanceOf(u, want)) || 0)); } catch (e) { return 0; } };
    let two = false;
    try { two = !!(W && W.twoUnits && W.twoUnits(want)); } catch (e) { two = false; }
    return { mint: want, other: true, history: o ? o.history : [], loading: !o, balSats: bal('sat'), balUsdCents: bal('usd'), two: two };
  }

  /* A mint's name as the mint list names it (27-render-mints-restore-backup.js), in capitals: HISTORY's title. */
  histMintName(url) { return this.histMintPlain(url).toUpperCase(); }

  /* The same name as it is written, for a HISTORY card's line ("10:42 · Minibits"): one name for a mint on the card, in the
   * filter's MINTS and in the mint list. */
  histMintPlain(url) {
    const strip = (u) => this.histCanon(u).replace(/^https?:\/\//, '');
    if (!strip(url)) return '';
    const m = (this.allMints ? this.allMints() : []).find(x => strip(x.url) === strip(url));
    return String((m && m.name) || (this.mintNameOf ? this.mintNameOf(url) : strip(url)) || '');
  }

  // the chevron by HISTORY's title: the mint list, to show another mint's history (`histPick`, 27-render-mints-restore-backup.js)
  goHistMints() { this.goSwitchMint({ histPick: true }); }

  /* A mint picked there: HISTORY again, showing that mint's, its tab chosen afresh. The connected mint is shown as ''. */
  histMintPick(url) {
    const W = window.FoxyWallet;
    const strip = (u) => String(u || '').replace(/\/+$/, '');
    const at = strip(url) === strip(W && W.mintUrl) ? '' : strip(url);
    this.setState(p => ({
      histMint: at, histUnit: '', histPick: false,
      screen: (p.stack || []).length ? p.stack[p.stack.length - 1] : 'history', stack: (p.stack || []).slice(0, -1),
    }), () => { if (this.loadHistory) this.loadHistory(); });
  }

  /* ---- HISTORY across every mint: the list, its filter and its search ----
   *
   * The keeper's words of 2026-11-12: one list of every mint's activity, newest first; each card with its currency and,
   * while money is held at more than one mint, the mint's name; a FILTER button (mints, kind, currency, a date range, the
   * network) and a SEARCH button (a receipt pasted, a payment's three words, a note, an address). */

  /// Every mint's rows, grouped by day, as HISTORY shows them; the connected mint's where no list of every mint goes with them.
  histRowsAll(st) {
    const s = st || this.state || {};
    if (s.fresh) return [];
    return (s.histAll && s.histAllFor === s.history) ? s.histAll : (s.history || []);
  }

  /// The mint a row is at: its own, or the connected mint for a row from before rows named one.
  histMintKey(t) {
    const W = window.FoxyWallet;
    return this.histCanon(t && t.mint) || this.histCanon(W && W.mintUrl);
  }

  /* One mint's one name, however it was written ("https://MINT.example:443/"): the wallet's own `canonicalMint`, so a
   * mint written two ways is one book and one button. Where the wallet has none (a test's stand-in), the same rule here. */
  histCanon(u) {
    const W = window.FoxyWallet;
    try { if (W && W.canonicalMint) return String(W.canonicalMint(u) || ''); } catch (e) { /* the rule below */ }
    const v = String(u || '').trim();
    const m = /^(https?):\/\/([^/?#]+)(.*)$/i.exec(v);
    if (!m) return v.replace(/\/+$/, '');
    const scheme = m[1].toLowerCase();
    const host = m[2].toLowerCase().replace(scheme === 'https' ? /:443$/ : /:80$/, '').replace(/\.+(?=(:\d+)?$)/, '');
    return scheme + '://' + host + (m[3] || '').replace(/\/+$/, '');
  }

  /* Every mint HISTORY knows of: those its rows are at, in the order they first come, then those holding money with no row
   * (the wallet's `balances`). The filter's MINTS and the books are of these. */
  histMintsKnown(rowsAll) {
    const W = window.FoxyWallet;
    const out = [];
    const add = (m) => { const k = this.histCanon(m); if (k && out.indexOf(k) < 0) out.push(k); };
    (rowsAll || []).forEach((g) => g.items.forEach((t) => add(this.histMintKey(t))));
    try { (W && W.balances ? W.balances() : []).forEach((b) => { if (b && Number(b.amount) > 0) add(b.mint); }); } catch (e) { /* none */ }
    return out;
  }

  /* Each mint's name for HISTORY, as the mint list says it (`histMintPlain`); two mints of one name are told apart by their
   * host after it ("Minibits (mint.minibits.cash)"). */
  histMintLabels(mints) {
    const plain = new Map();
    (mints || []).forEach((m) => plain.set(m, (this.histMintPlain ? this.histMintPlain(m) : '') || m));
    const count = {};
    plain.forEach((n) => { const k = n.toLowerCase(); count[k] = (count[k] || 0) + 1; });
    const out = new Map();
    plain.forEach((n, m) => {
      const host = String(m).replace(/^https?:\/\//, '');
      out.set(m, count[n.toLowerCase()] > 1 && host.toLowerCase() !== n.toLowerCase() ? n + ' (' + host + ')' : n);
    });
    return out;
  }

  /* The network a payment moved on: 'chain', 'ln' or 'cashu'. On chain by its entry; Lightning where it names an invoice,
   * its payment hash or its preimage, a move between mints or a swap between balances; Cashu where it was ecash (a token,
   * a tap, a till, a Foxy Card, a Cashu ID, a bill's share, change). Anything else is Lightning, as the detail's NETWORK
   * line has always read it. `t` is an entry or a row of the list; `meta` its note. */
  histNetOf(t, meta) {
    if (!t) return 'ln';
    if (t.net === 'chain' || t.net === 'ln' || t.net === 'cashu') return t.net;
    const m = meta || {};
    const h = String(t.hash || '');
    if (/^onchain-/.test(h) || t.network === 'ON-CHAIN' || m.to === 'on chain' || !!t.txid) return 'chain';
    if (t.bolt11 || t.payHash || t.preimage || t.memo === 'mint switch' || t.kind === 'swap') return 'ln';
    if (t.fp || m.fp || m.token || m.kept || t.token || t.kept || m.to === 'ecash' || m.to === 'card' || t.till || t.cid
        || t.card || t.fromCard || t.memo === 'ecash' || t.memo === 'reclaimed' || t.memo === 'merge' || t.memo === 'opening'
        || /^(token-|req-|tap-|reclaim-|till-|card|cid|scan-|merge|split)/.test(h)) return 'cashu';
    return 'ln';
  }

  /* Whether the wallet holds money at more than one mint now: a balance above zero, in either currency, as the wallet reads
   * it (the pile, money arriving and ecash kept to swap in). The cards name their mint only then (the keeper, 2026-11-12:
   * "if the user carries a balance at only one mint, you don't need to show the mint name"). */
  histManyMints() {
    const W = window.FoxyWallet;
    if (!W) return false;
    const seen = new Set();
    try { (W.mints ? W.mints() : []).forEach((m) => seen.add(this.histCanon(m))); } catch (e) {}
    try { (W.balances ? W.balances() : []).forEach((b) => b && seen.add(this.histCanon(b.mint))); } catch (e) {}
    let n = 0;
    seen.forEach((m) => {
      if (!m) return;
      let held = 0;
      try { held = W.balanceOf ? (Number(W.balanceOf('sat', m)) || 0) + (Number(W.balanceOf('usd', m)) || 0) : 0; } catch (e) { held = 0; }
      if (held > 0) n += 1;
    });
    return n > 1;
  }

  /* A card's own HISTORY (26f-flashcard.js, `fcHistory`): the card's key while the screen shown is that card's list, opened
   * from its screen, and '' on every other HISTORY. Read from where it was opened, never from a flag left behind. */
  histOfCard(st) {
    const s = st || this.state || {};
    const stack = s.stack || [];
    return (s.screen === 'history' && s.histCard && stack[stack.length - 1] === 'flashcard') ? String(s.histCard) : '';
  }

  /* Whether a row is in a card's own list: the rows that name the card (its loads, withdrawals and the two taps of a swap)
   * and what it paid from its own screen (`fromCard`); never a swap's legs, which are this phone's. */
  histCardHas(t, card) {
    return !!t && !!card && t.kind !== 'swap' && (t.card === card || t.fromCard === card);
  }

  /* Where each part of the filter is kept: HISTORY's own, or a card's (`histCard*`), which is its own filter, cleared each
   * time a card's list is opened, so a card's list and HISTORY never leave a filter on each other. A card has no MINTS. */
  histFilterKeys(card) {
    return card
      ? { kind: 'histCardKind', mints: '', cur: 'histCardOffCur', net: 'histCardOffNet', from: 'histCardFrom', to: 'histCardTo', note: 'histCardDateNote' }
      : { kind: 'histFilter', mints: 'histOffMints', cur: 'histOffCur', net: 'histOffNet', from: 'histFrom', to: 'histTo', note: 'histDateNote' };
  }

  /* The filter as it stands: what each part leaves out. Empty is everything; the kind is 'all', 'in' or 'out' (RECEIVED and
   * SENT in the filter's KIND). `card` is the card whose list it is, '' for HISTORY's (`histOfCard`). */
  histFilterNow(st) {
    const s = st || this.state || {};
    const card = this.histOfCard ? this.histOfCard(s) : '';
    const K = this.histFilterKeys ? this.histFilterKeys(card) : { kind: 'histFilter', mints: 'histOffMints', cur: 'histOffCur', net: 'histOffNet', from: 'histFrom', to: 'histTo' };
    const list = (v) => (Array.isArray(v) ? v.slice() : []);
    let from = this.histDayOf(s[K.from]), to = this.histDayOf(s[K.to]);
    if (from && to && from > to) { const x = from; from = to; to = x; }
    /* A mint left out that HISTORY no longer knows of (no row, no money) has no button to turn it back on: it is no part of
     * the filter, so the filter's count and its strip say only what can be undone. */
    const known = card ? [] : this.histMintsKnown(this.histRowsAll(s));
    const mintsOff = card ? [] : list(s[K.mints]).map((m) => this.histCanon(m)).filter((m, i, a) => known.indexOf(m) >= 0 && a.indexOf(m) === i);
    const kind = s[K.kind] === 'in' || s[K.kind] === 'out' ? s[K.kind] : 'all';
    return { mintsOff: mintsOff, curOff: list(s[K.cur]), netOff: list(s[K.net]),
             from: from, to: to, kind: kind, card: card };
  }

  /// How many parts of the filter are on: what FILTER's button says.
  histFilterCount(st) {
    const F = this.histFilterNow(st);
    return (F.kind !== 'all' ? 1 : 0) + (F.mintsOff.length ? 1 : 0) + (F.curOff.length ? 1 : 0) + (F.netOff.length ? 1 : 0) + (F.from || F.to ? 1 : 0);
  }

  /* A day as the date picker gives it, `YYYY-MM-DD`, or ('') when it is not one: empty, malformed, or a day that does not
   * exist (the 30th of February). */
  histDayOf(v) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || ''));
    if (!m) return '';
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]) ? m[0] : '';
  }

  /// The day a moment falls on, in the phone's own time: `YYYY-MM-DD`.
  histDayKey(ms) {
    const d = new Date(ms);
    const p = (n) => (n < 10 ? '0' : '') + n;
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  /* Whether a row's day is from FROM to TO, both days counted whole, in the phone's own time. Either may be empty: no start,
   * no end; both empty is any day. A FROM after the TO is read the other way round, as the filter reads it. */
  histInRange(t, from, to) {
    let a = this.histDayOf(from), b = this.histDayOf(to);
    if (!a && !b) return true;
    if (a && b && a > b) { const x = a; a = b; b = x; }
    const day = this.histDayKey(Number(t && t.atMs) || this.txWhen(t || {}).getTime());
    return (!a || day >= a) && (!b || day <= b);
  }

  /* FROM or TO picked (`which` is 'from' or 'to'; an empty value takes the day away). When FROM lands after TO the two change
   * places and the panel says so: the person most likely meant the span between them, and an empty list would say nothing. */
  histDateSet(which, value) {
    const K = this.histFilterKeys(this.histOfCard(this.state));
    const key = which === 'to' ? K.to : K.from;
    const other = which === 'to' ? K.from : K.to;
    let mine = this.histDayOf(value), theirs = this.histDayOf(this.state[other]);
    let note = '';
    if (mine && theirs) {
      const from = which === 'to' ? theirs : mine, to = which === 'to' ? mine : theirs;
      if (from > to) { mine = which === 'to' ? from : to; theirs = which === 'to' ? to : from; note = 'FROM came after TO, so the two dates changed places.'; }
    }
    this.setState({ [key]: mine, [other]: theirs, [K.note]: note });
  }

  /* One choice of the filter turned on or off. A part keeps one choice at least: an empty list is never a choice. `options`
   * is every choice the part shows. */
  histFilterFlip(part, value, options) {
    const K = this.histFilterKeys(this.histOfCard(this.state));
    const key = { mints: K.mints, cur: K.cur, net: K.net }[part];
    if (!key) return;
    const off = Array.isArray(this.state[key]) ? this.state[key].slice() : [];
    const at = off.indexOf(value);
    if (at >= 0) off.splice(at, 1);
    else {
      const onNow = (options || []).filter((o) => off.indexOf(o) < 0).length;
      if (onNow <= 1) return;
      off.push(value);
    }
    this.setState({ [key]: off });
  }

  /// RECEIVED or SENT turned on or off: the kind, which keeps one of the two on.
  histKindFlip(dir) {
    const k = this.histFilterKeys(this.histOfCard(this.state)).kind;
    const hf = this.state[k] || 'all';
    const inOn = hf !== 'out', outOn = hf !== 'in';
    if (dir === 'in') { if (inOn && !outOn) return; this.setState({ [k]: inOn ? 'out' : 'all' }); return; }
    if (outOn && !inOn) return;
    this.setState({ [k]: outOn ? 'in' : 'all' });
  }

  /// CLEAR: every part of the filter back to everything.
  histFilterClear() {
    const card = this.histOfCard(this.state);
    this.setState(card
      ? { histCardOffCur: [], histCardOffNet: [], histCardFrom: '', histCardTo: '', histCardDateNote: '', histCardKind: 'all' }
      : { histOffMints: [], histOffCur: [], histOffNet: [], histFrom: '', histTo: '', histDateNote: '', histFilter: 'all' });
  }

  /* SEARCH: the box at the top of HISTORY. What is typed or pasted is held in memory while the box is open and nowhere
   * else: it is not written to the store and not logged, and closing the box forgets it. */
  histSearchOpen() { this.setState({ histSearch: true, histFindText: '', histFind: null, histFilterOpen: false }); }
  histSearchClose() { this.setState({ histSearch: false, histFindText: '', histFind: null }); }

  /* The box's text changed. A receipt is looked up by the wallet (`findPayment`), on this phone alone: no mint and no
   * network is asked. One payment found by a receipt opens its detail; several are listed; none is said. Words that are no
   * receipt find a note or an address in the list itself (`renderHistory`). A QUICK CODE is looked up the same way. */
  histFindSet(text) {
    const t = String(text == null ? '' : text);
    if (!t.trim()) { this.setState({ histFindText: t, histFind: null }); return; }
    const W = window.FoxyWallet;
    let r = null;
    try { r = (W && W.findPayment) ? W.findPayment(t) : null; } catch (e) { r = null; }
    const kind = (r && r.kind) || 'id';
    const hits = ((r && r.hits) || []).map((h) => String(h && h.hash || '')).filter(Boolean);
    const taken = r && r.taken && Number(r.taken.at) > 0 ? { at: Number(r.taken.at), sats: Number(r.taken.sats) || 0 } : null;
    this.setState({ histFindText: t, histFind: { kind: kind, hashes: hits, taken: taken } });
    /* (A QUICK CODE is listed, never opened: it names a payment and proves none, and two payments can share one, so the
     * person tells it from its amount and date: 09a-payment-words.js.) */
    if (hits.length === 1 && kind !== 'id' && kind !== 'words') {
      /* (on a card's own list, only a payment in that list: a receipt of the wallet's other payments is not the card's) */
      const card = this.histOfCard(this.state);
      const rows = [].concat(...(card ? (this.state.history || []) : this.histRowsAll()).map((g) => g.items))
        .filter((x) => !card || this.histCardHas(x, card));
      const one = rows.filter((x) => x && x.hash === hits[0])[0];
      /* Its detail, opened as a tap opens it but without `receiptCheck`, which asks the mint about a locked payment's pieces:
       * a search asks no mint and no network (red team 2026-11-20 P1). A tap on its card afterwards is the person's own. */
      if (one) this._hxDetail = null;
      if (one) this.setState(p => ({ screen: 'txDetail', stack: p.stack.concat([p.screen]), tx: one }));
    }
  }

  /// PASTE beside the box: the clipboard, read through the phone (iOS asks its paste question there), into the box.
  histFindPaste() {
    const W = window.FoxyWallet;
    if (!W || !W.clipboard) return;
    // one read at a time, its answer only on this screen and visit (09-melt-paste-switch.js `pasteTicket`)
    const ticket = this.pasteTicket();
    if (!ticket) return;
    Promise.resolve(W.clipboard()).then((text) => {
      if (!this.pasteDone(ticket)) return;
      const t = String(text || '').trim();
      if (!t) { this.toast('Nothing on the clipboard.', true); return; }
      this.histFindSet(t);
    }, () => { if (this.pasteDone(ticket)) this.toast('Could not read the clipboard.', true); });
  }

  /* The books of every mint in HISTORY's list: one for each mint and currency it has rows in, each worked out as that mint's
   * books always were (`histAuditIn`, with the mint's own rows and balances). The connected mint's balances are the ones
   * on screen; another mint's are read at it. */
  histBooks(rowsAll, st) {
    const s = st || this.state || {};
    const W = window.FoxyWallet;
    const here = this.histCanon(W && W.mintUrl);
    const byMint = new Map();
    (rowsAll || []).forEach((g) => g.items.forEach((t) => {
      const m = this.histMintKey(t);
      if (!byMint.has(m)) byMint.set(m, []);
      byMint.get(m).push(t);
    }));
    /* And every mint and currency holding money, rows or none: a balance no row explains is what the books are for, never
     * a book left out (red team 2026-11-20 M1). */
    const held = {};
    try {
      (W && W.balances ? W.balances() : []).forEach((b) => {
        if (!b || !(Number(b.amount) > 0)) return;
        const m = this.histCanon(b.mint) || here;
        held[m + '|' + (b.unit === 'usd' ? 'usd' : 'sat')] = true;
        if (!byMint.has(m)) byMint.set(m, []);
      });
    } catch (e) { /* the rows' books alone */ }
    const books = [];
    byMint.forEach((items, m) => {
      const isHere = !m || m === here;
      const bal = (u) => {
        if (isHere) return Math.max(0, Math.round(Number(u === 'usd' ? s.balUsdCents : s.balSats) || 0));
        try { return Math.max(0, Math.round(Number(W && W.balanceOf && W.balanceOf(u, m)) || 0)); } catch (e) { return 0; }
      };
      let two = false;
      try { two = !!(W && W.twoUnits && W.twoUnits(m || undefined)); } catch (e) { two = false; }
      const src = { mint: m, history: [{ label: '', items: items }], balSats: bal('sat'), balUsdCents: bal('usd'), two: two };
      ['sat', 'usd'].forEach((u) => {
        const has = items.some((t) => (t.unit === 'usd' ? 'usd' : 'sat') === u);
        if (!has && !held[m + '|' + u] && !(src[u === 'usd' ? 'balUsdCents' : 'balSats'] > 0)) return;
        books.push({ mint: m, unit: u, two: two, A: this.histAuditIn(u, src), count: items.filter((t) => (t.unit === 'usd' ? 'usd' : 'sat') === u).length });
      });
    });
    return books;
  }

  /* (Build 29) Whether HISTORY's list is older than the entries: one was written since it was read (the wallet's `historyStamp`). Money
   * that has landed in the balance is then on no row of it yet, and the books read off by it for the moment until the list is read
   * again (50 ms on a phone: "off by 19" for a dollar card's payment, 2026-11-28). The books say nothing for that moment, in either
   * unit, and the list is read again now. */
  histStale() {
    const W = window.FoxyWallet;
    if (!W || typeof W.historyStamp !== 'function' || this._histStamp === undefined || this._histStamp === null) return false;
    if (W.historyStamp() === this._histStamp) return false;
    if (!this._histStaleT) this._histStaleT = setTimeout(() => { this._histStaleT = null; this.loadHistory(); }, 0);
    return true;
  }

  histAudit(src) {
    /* The books of the connected wallet are walked once a render (PERF-APP-08): the history screen and the ring on home
     * both asked, and every row was walked twice. Only within one render (`_renderPass`): the money arriving and the
     * balance are read afresh by the next. */
    const pass = this._renderPass;
    if (!src && pass && pass.audit && pass.auditState === this.state) return pass.audit;
    const s = this.state;
    const at = src ? src.mint : undefined;
    const rows = s.fresh ? [] : src ? (src.history || []) : (s.history || []);
    const balOf = new Map();
    // the payments a notice on the card is about, and what to call each
    const flagged = new Map();
    const balNow = Math.round(Number(src ? src.balSats : s.balSats) || 0);
    /* Money arriving: a payment taken and still being swapped in. It is in the
     * balance and its entry is in the list, but neither is settled yet, so
     * both are set aside here, together: a payment that is three seconds from
     * landing is not a payment missing (the audit read "balance 0, off by
     * -1216" behind PAID for those seconds). */
    const arriving = this.arrivingBucket ? this.arrivingBucket('sat', at) : { byHash: new Map(), amount: 0, count: 0 };
    let run = balNow, dueChange = 0, dueCount = 0, toShow = null, toShowSats = 0, toShowCount = 0;
    const seen = { in: 0, out: 0, inSats: 0, outSats: 0, skipped: 0, skippedSats: 0, arriving: 0, arrivingSats: 0 };
    rows.forEach(g => g.items.forEach(t => {
      balOf.set(t, run);
      /* A cashier's till row is the keeper's money, taken and sent on, never in this phone's balance (08d-till.js,
       * `forKeeper`): counted, it read as money missing from these books. */
      if (t.forKeeper) return;
      /* Its entry goes with the money, and by the money's figure: in the
       * arriving bucket, neither counted by its own figure nor "not counted". */
      const coming = t.dir === 'in' ? arriving.byHash.get(String(t.hash || '')) : undefined;
      if (coming !== undefined) {
        run -= coming;
        seen.arriving += 1; seen.arrivingSats += coming;
        return;
      }
      /* Change that came back over the link has a row of its own, and the
       * payment it is the rest of is already shown at its net. Counting both
       * counted the change twice: a 2,366 sat payment with 1 sat of change
       * was -2,365 and +1, and the card said DOES NOT ADD UP by that one sat
       * for the rest of the wallet's life. The row stays
       * in the list; it is the payment that carries the arithmetic. */
      const changeRow = t.dir === 'in' && (!!t.changeRow || /^(tap|req)-change-/.test(String(t.hash || '')));
      /* Pending means two different things. A receive that is pending has not
       * arrived: nothing moved. A payment that is pending has left — its
       * pieces are out of the balance — and is only waiting to be confirmed.
       * Skipping both left a payment whose answer never came (the payer was
       * put away mid-tap) out of the sum, and the card said DOES NOT ADD UP
       * by exactly that payment. */
      const waitingIn = !!t.pending && t.dir === 'in';
      /* A row another version of Foxy wrote, brought in with its money (09-bring-in.js): what it says happened in that
       * wallet. The row that brought the money in carries the sum, so the brought rows are shown and never counted. */
      /* (nor an invoice's own row, whatever it says: the claim's row is the payment, Build 33) */
      const moved = !changeRow && !waitingIn && !t.failed && !t.atRisk && !t.split && !t.brought && !t.invoice && !(t.unit && t.unit !== 'sat');
      const owedBack = t.dir !== 'in' && t.changeState === 'owed' ? (Number(t.changeSats) || 0) : 0;
      if (owedBack > 0 || (t.dir !== 'in' && t.changeState === 'never came' && Number(t.changeSats) > 0)) {
        dueChange += Number(t.changeSats) || 0;
        dueCount += 1;
      }
      if (owedBack > 0 || (t.dir !== 'in' && t.changeState === 'never came' && Number(t.changeSats) > 0)) flagged.set(t, 'Change not collected');
      /* And an on-chain payout's change the wallet could not collect: flagged as change that never came is, but not counted
       * as owed, since how much the mint signed back is only known once it is collected (16a-onchain.js `changeStuck`). */
      else if (t.onchainChangeStuck && t.dir !== 'in') flagged.set(t, 'Change not collected');
      // change made here for a payer and still here, as a code on its payment
      if (t.dir === 'in' && t.changeState === 'not handed' && Number(t.changeSats) > 0 && t.token) {
        flagged.set(t, 'Change to hand over');
        if (!toShow) toShow = t;
        toShowSats += Number(t.changeSats) || 0;
        toShowCount += 1;
      }
      if (moved) {
        const by = t.dir === 'in' ? (Number(t.sats) || 0) : this.txTotalOut(t) + owedBack;
        run += t.dir === 'in' ? -by : by;
        if (t.dir === 'in') { seen.in += 1; seen.inSats += by; } else { seen.out += 1; seen.outSats += by; }
      } else {
        seen.skipped += 1; seen.skippedSats += Number(t.sats) || 0;
      }
    }));
    // (and not from a list older than the entries, `histStale`: the money on its way to a row)
    /* Like with like: the balance and the rows of one mint. Read a moment apart across a switch (a crossing lands the phone
     * at the other mint), they were one mint's balance against the other's books for a second, and the audit said "off by
     * -703700" about money that had not moved (a phone, 2026-11-28). Not judged until both are of the same mint; a balance
     * or a list set with no mint named (a test's, a card's) is judged as before. */
    const unlike = !src && !!s.balAt && typeof s.historyAt === 'string' && s.balAt !== s.historyAt;
    const whole = !!s.historyComplete && !s.fresh && rows.length > 0 && !unlike && (src || !this.histStale());
    /* Less what is held back for a swap the mint has not answered. Those
     * sats are out of the balance on purpose until the mint says whether the
     * swap was made, and the card names them — so they are accounted for, not
     * missing. A top-up cut off by a network that dropped held 32,768 back
     * for two minutes, and for those two minutes the card and the red ring
     * said DOES NOT ADD UP about money Foxy knew the whereabouts of. */
    const W0 = window.FoxyWallet;
    const held = Math.round(Number(W0 && W0.heldSats && W0.heldSats(at)) || 0);
    // and what a swap took after Foxy was put away, to be collected on the next connection
    const back = this.recoveringSats ? this.recoveringSats(at) : 0;
    // and the fees the top-ups cost at this mint, which no row carries
    const fees = this.topUpFeeSats ? this.topUpFeeSats(at) : 0;
    // and money arriving whose entry is not written yet (it is written when it lands): in the balance, set aside
    run -= Math.max(0, arriving.amount - seen.arrivingSats);
    /* And what a melt still with the mint holds: a payment, a swap's first leg, a card's payment. Out of the balance and
     * on no row until the mint answers, so on its way, as money arriving is (`W.meltingIn`). The audit read "off by" the
     * melt for as long as the mint took, and the ring went red for a payment that was only slow. */
    const melting = this.meltingIn ? this.meltingIn('sat', at) : 0;
    /* And an offline payment's tail out for its re-lock: its pieces are put in the pile only for the send, and are the card's, while
     * the entry says the price alone; set aside, as a held tail is (08a2-offline-tail.js `cardTailAside`; off by 2 for 0.3 s, Build 28). */
    let aside = 0;
    try { aside = Math.round(Number(W0 && W0.cardTailAside && W0.cardTailAside('sat', at)) || 0); } catch (e) { aside = 0; }
    /* Ecash taken offline on trust (`trustedWaiting`): in the balance until online claim, skipped as `atRisk` above; set aside
     * here so HISTORY does not turn red with DOES NOT ADD UP while offline. */
    let trusted = 0;
    try {
      if (W0 && W0.trustedWaiting) {
        (W0.trustedWaiting() || []).forEach(r => {
          if (!r || (r.unit && r.unit !== 'sat')) return;
          if (at && r.mint && r.mint !== at) return;
          trusted += Math.max(0, Math.round(Number(r.sats != null ? r.sats : r.amount) || 0));
        });
      }
    } catch (e) { trusted = 0; }
    const off = whole ? Math.round(run) + held + back + fees + melting - aside - trusted : 0;
    /* Said in the log when it changes, with what it was worked out from: a
     * card that says DOES NOT ADD UP and a diary that cannot say why is a
     * report nobody can act on. */
    const sig = [balNow, off, dueChange, toShowCount, seen.in, seen.out, seen.skipped, arriving.amount, melting, aside].join('|');
    // (another mint's books, shown on HISTORY, are not the wallet's: the log follows the connected mint's)
    if (whole && !src && sig !== this._auditSig) {
      // (Build 33) the books check's result in the money journal, when it changes (08p-journal.js)
      if (this._auditOff !== off) {
        this._auditOff = off;
        try { if (W0 && W0.journalBooks) W0.journalBooks({ mint: s.balAt || (W0 && W0.mintUrl) || '', unit: 'sat', bal: balNow, off, whole }); } catch (eJ) {}
      }
      this._auditSig = sig;
      console.log('[foxy] audit: balance ' + balNow + ', off by ' + off + '; ' + seen.in + ' in for ' + seen.inSats
        + ', ' + seen.out + ' out for ' + seen.outSats + ', ' + seen.skipped + ' not counted (' + seen.skippedSats
        + ' sats: pending, failed, at risk, a bill, another unit); arriving ' + arriving.amount + ' ('
        + arriving.count + ' being swapped in, ' + seen.arriving + ' with an entry); with the mint in a melt ' + melting
        + (aside ? '; a card\u2019s tail out for its re-lock ' + aside : '')
        + '; change due here ' + dueChange
        + ', change to hand over ' + toShowSats);
      /* And when it does not add up, the rows it was worked out from, newest
       * first: which way, how much, the fee, and what kind of row. Amounts are
       * already in this log; this puts them in one place, in order. */
      if (off !== 0) {
        const lines = [];
        rows.forEach(g => g.items.forEach(t => {
          lines.push((t.dir === 'in' ? '+' : '-') + (Number(t.sats) || 0)
            + (Number(t.fee || t.feeSats) > 0 ? 'f' + Number(t.fee || t.feeSats) : '')
            + (Number(t.grossSats) > 0 ? 'g' + Number(t.grossSats) : '')
            + (Number(t.changeSats) > 0 ? 'c' + Number(t.changeSats) : '')
            + (t.changeState ? '(' + t.changeState + ')' : '')
            + (t.pending ? 'P' : '') + (t.failed ? 'F' : '') + (t.atRisk ? 'R' : '') + (t.split ? 'S' : '')
            + (t.memo === 'opening' ? 'O' : '') + (t.changeRow ? 'C' : '') + (Number(t.sats) < 10 ? '<' + String(t.hash || '').slice(0, 14) + '>' : ''));
        }));
        for (let i = 0; i < lines.length; i += 20) console.log('[foxy] audit rows ' + i + ': ' + lines.slice(i, i + 20).join(' '));
      }
    }
    const out = { balOf, balNow, run, whole, off, held, melting, arriving: arriving.amount, dueChange, dueCount, toShow, toShowSats, toShowCount, flagged };
    if (!src && pass) { pass.audit = out; pass.auditState = this.state; }
    return out;
  }

  histAuditUsd(src) {
    const s = this.state;
    const W0 = window.FoxyWallet;
    const at = src ? src.mint : undefined;
    const rows = s.fresh ? [] : src ? (src.history || []) : (s.history || []);
    const balOf = new Map();
    const balNow = Math.max(0, Math.round(Number(src ? src.balUsdCents : s.balUsdCents) || 0));
    // dollars arriving, set aside with their entries as in the bitcoin books (`histAudit`)
    const arriving = this.arrivingBucket ? this.arrivingBucket('usd', at) : { byHash: new Map(), amount: 0, count: 0 };
    let run = balNow, arrivingSeen = 0;
    // change owed and change to hand over, as the bitcoin books say them (`histAudit`); they were always none (POS-M8)
    let dueChange = 0, dueCount = 0, toShow = null, toShowSats = 0, toShowCount = 0;
    const flagged = new Map();
    rows.forEach(g => g.items.forEach(t => {
      balOf.set(t, run);
      // (nor a cashier's till row, which is the keeper's: `histAudit`)
      if (t.forKeeper) return;
      if (t.unit !== 'usd') return;
      const due = Math.max(0, Math.round(Number(t.changeAmount) || 0));
      if (t.dir !== 'in' && (t.changeState === 'owed' || t.changeState === 'never came') && due > 0) {
        dueChange += due;
        dueCount += 1;
        flagged.set(t, 'Change not collected');
      }
      if (t.dir === 'in' && t.changeState === 'not handed' && due > 0 && t.token) {
        flagged.set(t, 'Change to hand over');
        if (!toShow) toShow = t;
        toShowSats += due;
        toShowCount += 1;
      }
      const coming = t.dir === 'in' ? arriving.byHash.get(String(t.hash || '')) : undefined;
      if (coming !== undefined) { run -= coming; arrivingSeen += coming; return; }
      /* Change that came back over the link has a row of its own, and the
       * payment it is the rest of is already shown at its net: the payment
       * carries the arithmetic, as in the bitcoin books (`histAudit`). */
      const changeRow = t.dir === 'in' && (!!t.changeRow || /^(tap|req)-change-/.test(String(t.hash || '')));
      const moved = !changeRow && !(t.pending && t.dir === 'in') && !t.failed && !t.atRisk && !t.split && !t.brought;
      if (!moved) return;
      // change still owed on a payment that went out whole: out of the balance until it comes back
      const owedBack = t.dir !== 'in' && t.changeState === 'owed' ? Math.max(0, Math.round(Number(t.changeAmount) || 0)) : 0;
      const by = t.dir === 'in' ? Math.round(Number(t.amount) || 0)
        : Math.round(Number(t.amount) || 0) + Math.max(0, Math.round(Number(t.feeAmount) || 0)) + owedBack;
      run += t.dir === 'in' ? -by : by;
    }));
    // (and not from a list older than the entries, `histStale`: the money on its way to a row)
    // the same mint's balance and rows only (`histAudit`)
    const unlike = !src && !!s.balUsdAt && typeof s.historyAt === 'string' && s.balUsdAt !== s.historyAt;
    const whole = !!s.historyComplete && !s.fresh && rows.length > 0 && !unlike && (src || !this.histStale());
    let held = 0, back = 0;
    try { held = Math.round(Number(W0 && W0.heldIn && W0.heldIn('usd', at)) || 0); } catch (e) { held = 0; }
    try { back = Math.round(Number(W0 && W0.recoveringIn && W0.recoveringIn('usd', at)) || 0); } catch (e) { back = 0; }
    // and a melt still with the mint, in dollars, that no swap's held figure already names (`histAudit`, `W.meltingIn`)
    const melting = this.meltingIn ? this.meltingIn('usd', at) : 0;
    // (and a dollar card's tail out for its re-lock, `histAudit`)
    let aside = 0;
    try { aside = Math.round(Number(W0 && W0.cardTailAside && W0.cardTailAside('usd', at)) || 0); } catch (e) { aside = 0; }
    let trusted = 0;
    try {
      if (W0 && W0.trustedWaiting) {
        (W0.trustedWaiting() || []).forEach(r => {
          if (!r || r.unit !== 'usd') return;
          if (at && r.mint && r.mint !== at) return;
          trusted += Math.max(0, Math.round(Number(r.amount) || 0));
        });
      }
    } catch (e) { trusted = 0; }
    const off = whole ? Math.round(run) - Math.max(0, arriving.amount - arrivingSeen) + held + back + melting - aside - trusted : 0;
    const sig = [balNow, off, arriving.amount, melting, aside].join('|');
    if (whole && !src && sig !== this._auditSigUsd) {
      if (this._auditOffUsd !== off) {
        this._auditOffUsd = off;
        try { if (W0 && W0.journalBooks) W0.journalBooks({ mint: s.balAt || (W0 && W0.mintUrl) || '', unit: 'usd', bal: balNow, off, whole }); } catch (eJ) {}
      }
      this._auditSigUsd = sig;
      console.log('[foxy] audit (dollars): balance ' + balNow + ' cents, off by ' + off + '; arriving ' + arriving.amount + ' cents'
        + '; with the mint in a melt ' + melting + ' cents');
    }
    return { balOf, balNow, run, whole, off, held, back, melting, arriving: arriving.amount, dueChange, dueCount, toShow, toShowSats,
      toShowCount, flagged };
  }

  txTotalOut(t) {
    const sats = Number((t && t.sats) || 0);
    if (!t || t.dir === 'in') return sats;
    return sats + Math.max(0, Number(t.fee || t.feeSats || 0));
  }

  /* The same for a row in a unit (dollars): what left the wallet is the
   * amount and the fee, in the unit's own minor units (`feeAmount`, cents).
   * A card paying a $1.01 invoice with a 5-cent fee showed SENT $1.01, FEE
   * $0.05 and TOTAL $1.01, and the person read the fee as a cent. */
  txTotalUnit(t) {
    const amount = Number((t && t.amount) || 0);
    if (!t || t.dir === 'in') return amount;
    return amount + Math.max(0, Number(t.feeAmount || 0));
  }

  txWhen(t) {
    const v = t.at;
    if (!v) return new Date();
    if (typeof v === 'number') return new Date(v * (v > 1e11 ? 1 : 1000));
    const d = new Date(v);
    return isNaN(d.getTime()) ? new Date() : d;
  }

  /* When, as the phone's own clock would say it.
   *
   * The time of day, in the phone's time zone; and once a payment is more
   * than twenty-four hours old, the date in front of it, two digits for the
   * month and two for the day: `2:45 PM`, then `10/03 2:45 PM`. It was "3h
   * ago", which has to be worked back to a time by whoever reads it and is
   * wrong the moment the screen has been open a while. A year is added only
   * when it is not this one. */
  txLabel(d, now) {
    if (now - d < 86400000) return this.txClock(d);
    return this.txDay(d, now) + ' ' + this.txClock(d);
  }
  /* What a payment is called on its HISTORY card, and wherever else it is listed (home's recent list, a till's session): the
   * note the person wrote, else its QUICK CODE, else the name it had (the keeper, 2026-11-27: "first the quick code or the note
   * added to the transaction"). A swap between this phone's own balances keeps its word: its code would name a payment nobody
   * else holds. Nor does a title that warns or says how the payment stands (the review of 2026-11-27): the wallet's own words
   * for what happened to it (`ROW_SAYS`: reclaimed, offline, refused, sent back, not completed, not picked up, written off…),
   * a lost card's money taken back, or one taken back by this phone. A plain name (an address, a contact, a memo) still gives
   * way to the code. `t` a row of the list, whose `name` is what it was called before. */
  rowTitle(t) {
    const note = t && t.note && String(t.note).trim();
    if (note) return note;
    // (`ROW_SAYS`: the wallet's memos, matched whole or with more after them, as a pattern and not as words to translate)
    const ROW_SAYS = /^(swap|reclaimed|ecash, offline|ecash, refused|ecash, sent back|card, not completed|card, offline|not picked up|the same change, scanned again|fee of a payment that did not go|written off|sent back to|merge|opening|mint switch)(?=$|[ ,\u2014])/;
    const said = String((t && t.memo) || '').trim().toLowerCase();
    const own = !!t && (t.kind === 'swap' || !!t.lost || !!t.takenBack || ROW_SAYS.test(said));
    return (!own && t.quick) || (t && t.name) || '';
  }

  /* A HISTORY card's date and time, a line each (the keeper, 2026-11-27): the date as the list's headings say it, TODAY or
   * YESTERDAY, and before that the month and day (`txDay`); the time as the phone's clock says it (`txClock`). A row that
   * kept no moment (`atMs`) has its time line as it was, and no date. */
  histWhen(t, now) {
    const ms = Number(t && t.atMs);
    if (!(ms > 0)) return { day: '', clock: String((t && t.time) || '') };
    const d = new Date(ms);
    const n = now || new Date();
    const y = new Date(n.getTime() - 86400000);
    const day = d.toDateString() === n.toDateString() ? 'TODAY' : d.toDateString() === y.toDateString() ? 'YESTERDAY' : this.histDayName(d, n);
    return { day: day, clock: this.txClock(d) };
  }
  /* A day before yesterday on a HISTORY card: the month's short name and the day, in the person's language and its order
   * ("Nov 25", "25. Nov.", "25 nov."), the year only when it is not this one (the review of 2026-11-27: MM/DD read as a day
   * first in de, fr, es and the rest). The app has no month names of its own in every language, so the phone's own date
   * words in Foxy's language; where those cannot be had, the month and day in figures, as before (`txDay`). */
  histDayName(d, now) {
    const n = now || new Date();
    let lang = 'en';
    try { lang = (typeof window !== 'undefined' && window.FoxyI18n && window.FoxyI18n.lang && window.FoxyI18n.lang()) || 'en'; } catch (e) { lang = 'en'; }
    const o = d.getFullYear() !== n.getFullYear() ? { month: 'short', day: 'numeric', year: 'numeric' } : { month: 'short', day: 'numeric' };
    try { return d.toLocaleDateString(lang, o); } catch (e) {
      try { return d.toLocaleDateString('en', o); } catch (e2) { return this.txDay(d, n); }
    }
  }
  /* The date and the time, always: the detail screen has the room. */
  txStamp(d, now) {
    return this.txDay(d, now || new Date()) + ' ' + this.txClock(d);
  }
  txDay(d, now) {
    const two = (n) => (n < 10 ? '0' : '') + n;
    return two(d.getMonth() + 1) + '/' + two(d.getDate())
      + (d.getFullYear() !== now.getFullYear() ? '/' + two(d.getFullYear() % 100) : '');
  }
  /* Twelve hours or twenty-four, as the phone is set. The phone says which
   * (`__foxyClock24`, FoxyWebView.swift): the page's own locale knows the
   * region's habit and not the switch in Settings. */
  txClock(d) {
    const pref = typeof window !== 'undefined' ? /** @type {any} */ (window).__foxyClock24 : undefined;
    const h = d.getHours(), m = d.getMinutes();
    const mm = (m < 10 ? '0' : '') + m;
    if (pref === true) return (h < 10 ? '0' : '') + h + ':' + mm;
    if (pref === false) return ((h % 12) || 12) + ':' + mm + (h < 12 ? ' AM' : ' PM');
    try { return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); }
    catch (e) { return ((h % 12) || 12) + ':' + mm + (h < 12 ? ' AM' : ' PM'); }
  }

  // (a card's payment taken while this phone was offline is from a card as well, settled or not)
  CARD_MEMOS = { 'card': 'From a card', 'to card': 'To card', 'from card': 'From card', 'card, not completed': 'Card, not completed', 'paid from card': 'Paid from card',
                 'card, offline': 'From a card', 'card, offline \u2014 not settled': 'From a card' };

  // the same with the card's name after them (NAME CARD, 26j-card-wheel.js): "To Lunch card"
  CARD_NAMED = { 'card': 'From ', 'to card': 'To ', 'from card': 'From ', 'card, not completed': 'Not completed: ', 'paid from card': 'Paid from ',
                 'card, offline': 'From ', 'card, offline \u2014 not settled': 'From ' };

  // the name this phone gave the card an entry is for (the wallet's `cardName`), or ''
  txCardName(t) {
    const W = window.FoxyWallet;
    const key = String((t && (t.card || t.fromCard)) || '');
    try { return (key && W && typeof W.cardName === 'function') ? String(W.cardName(key) || '') : ''; } catch (e) { return ''; }
  }

  // best guess at who the other side was: a lightning address if one shows up
  // in the payment's metadata, otherwise the memo, otherwise the rail
  txWho(t) {
    const _tx = (s) => (typeof s === 'string' && typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(s) : s);
    const hay = (t.memo || '') + ' ' + JSON.stringify(t.extra || {});
    const m = hay.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i);
    if (m) return m[0];
    // the row clearing history leaves behind: the balance that was there
    if (t.memo === 'opening') return _tx('Balance carried forward');
    // the fee for merging the pile's pieces (the wallet's `mergeRow`)
    if (t.memo === 'merge') return _tx('Pieces merged');
    // the wallet's own words for money that moved by a card (08a-flashcard.js), with the card's name where this phone gave it one
    if (this.CARD_MEMOS[t.memo]) {
      const named = this.txCardName(t);
      return named ? _tx(this.CARD_NAMED[t.memo] || 'From ') + named : _tx(this.CARD_MEMOS[t.memo]);
    }
    if (t.memo && t.memo.trim() && t.memo !== 'Foxy') {
      const rawMemo = this.legacyName(t.memo.trim());
      if (rawMemo === 'Swap' || rawMemo === 'Reclaimed') return _tx(rawMemo);
      return rawMemo;
    }
    return _tx(t.dir === 'in' ? 'Received' : 'Sent');
  }

  /* Whether the name a row would show (`txWho`, or the note's `to`) is only the wallet's fallback: nothing a person chose
   * or was told. Then the HISTORY card shows the payment's QUICK CODE in its place, where it has one (26-render-history-
   * and-contacts.js). Those are: "Received" and "Sent" (no memo), the bare word "ecash" (a token sent, or one taken with
   * no memo of its own), "on chain" (a deposit), and a Lightning invoice's own text (paid by pasting it). A note, a
   * contact's or a card's name, an address, a memo that came with the payment, an Ecash ID's payment, and every word the
   * wallet says of what happened (reclaimed, refused, offline, swap, merge…) are kept; but a till's own sale, "till". */
  txWhoPlain(t, meta) {
    if (!t || t.lost) return false;
    /* One leg of this phone's own money moving between mints (a TRANSFER, a payment brought home, a crossing, PAY FROM: the
     * wallet's `leg`): its invoice is this phone's own, so its code names no payment anybody else holds. It keeps its own
     * word ("Sent"). */
    if (t.leg) return false;
    const m = meta || {};
    if (m.bank) return false;
    /* An Ecash ID's payment names its contact on the entry ("To Bob", "From Alice"): the contact's name wins, so the title
     * stays as it is, even where a payer's card says "ecash" from its note (`to`). */
    if (t.cid) return false;
    /* A till's own sale says only the wallet's word "till" (its memo): its QUICK CODE in its place, here and in the till's
     * THIS SESSION alike, so the sale can be told by it at the counter and both lists name it the same (red team 2026-11-22,
     * POS-M10; 26m-till.js `tillHistory`) */
    if (t.till && !m.to && String(t.memo || '').trim() === 'till') return true;
    if (m.to) {
      const to = String(m.to).trim();
      if (to === 'ecash' || to === 'on chain') return true;
      // an invoice: the wallet reads its payment hash from it (`invoiceHash`)
      const W = window.FoxyWallet;
      return !!(W && typeof W.invoiceHash === 'function' && W.invoiceHash(to));
    }
    const hay = (t.memo || '') + ' ' + JSON.stringify(t.extra || {});
    if (/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(hay)) return false;
    const memo = String(t.memo || '').trim();
    return !memo || memo === 'Foxy' || memo === 'ecash';
  }

  loadHistory() {
    const _tx = (s) => (typeof s === 'string' && typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(s) : s);
    const W = window.FoxyWallet;
    if (!W || !W.connected) return;
    // nor the history, which is read mint by mint (`refreshBalance`)
    if (W.awayClaiming && W.awayClaiming()) {
      if (!this._histWhenHome) {
        this._histWhenHome = W.whenHome().then(() => { this._histWhenHome = null; this.loadHistory(); });
      }
      return;
    }
    // change made and never handed over belongs on its payment's entry
    W._onHistoryChanged = () => { clearTimeout(this._histAgainT); this._histAgainT = setTimeout(() => this.loadHistory(), 50); };
    // change that was being shown as a code has been taken: the screen showing it comes down
    W._onChangeTaken = () => { if (this.hideStage) this.hideStage('changeStuck'); this.refreshBalance(); };
    /* While a payment here still shows change to hand over, ask again every
     * fifteen seconds whether it has been taken — the mint is the only one
     * who can say a payer scanned it. One timer, renewed here and nowhere
     * else, and not renewed once nothing is owed or Foxy is not in front. */
    clearTimeout(this._owedPollT);
    try {
      const owing = (this.state.history || []).some(g => g.items.some(t => t.dir === 'in' && t.changeState === 'not handed'));
      if (owing && !document.hidden) this._owedPollT = setTimeout(() => this.loadHistory(), 15000);
    } catch (e) {}
    try { if (W.repairOwedChange) W.repairOwedChange(); } catch (e) {}
    // and entries from before prices were kept stop moving with bitcoin
    try { if (W.stampRates) W.stampRates(); } catch (e) {}
    // (what the entries' writes stood at as they were read: the books are worked out from this list only while it stands, `histStale`)
    const stamp = W.historyStamp ? W.historyStamp() : null;
    W.transactions(500).then(all => {
      this._histStamp = stamp;
      /* The entries' tags, read from the store once for this whole load (SPD-09): a read a row was 1.45 s at 500 rows. */
      const tagsAll = W.allTags ? W.allTags() : null;
      const tagsOf = (h) => (tagsAll ? (tagsAll[h] || {}) : (W.tagsFor(h) || {}));
      // One mint at a time: a balance belongs to a mint, so its history should
      // too. Entries written before mints were recorded carry none, and show
      // everywhere rather than vanishing.
      const here = String(W.mintUrl || '').replace(/\/+$/, '');
      /* Except in a till at more than one mint, whose session is every mint it takes: a payment at one of them stays at that
       * mint, and is still this session's (26m-till.js, `tillMintsNow`). */
      const tillAt = (this.tillMintsNow ? this.tillMintsNow() : []).map(u => String(u).replace(/\/+$/, ''));
      const list = all.filter(x => !x.mint || x.mint === here || (tillAt.length > 1 && tillAt.indexOf(String(x.mint).replace(/\/+$/, '')) >= 0));
      /* HISTORY showing another mint's (`histMint`, picked by the chevron beside its title): that mint's rows, grouped as these
       * are, kept apart as `histOther`. The connected mint's stay `history`, which home, its books and the arrivals below go
       * on reading; the wallet does not move. Entries that name no mint show at every mint, as they do here. */
      const strip = (u) => String(u || '').replace(/\/+$/, '');
      const shownAt = strip(this.state.histMint);
      const otherAt = shownAt && shownAt !== strip(here) ? shownAt : '';
      const otherList = otherAt ? all.filter(x => !x.mint || strip(x.mint) === otherAt) : [];

      // history already showing money in counts, so the prompt survives a
      // relaunch rather than waiting for the next payment (never count a guest till's keeper sales as this phone's own)
      if (all.some(x => x.dir === 'in' && !x.forKeeper)) this.setState({ everReceived: true });
      const now = new Date();
      const yest = new Date(now.getTime() - 86400000);
      const buckets = { TODAY: [], YESTERDAY: [], EARLIER: [] };
      const otherBuckets = { TODAY: [], YESTERDAY: [], EARLIER: [] };
      const seen = {};

      // (`own`: the connected mint's list, whose addresses go to the book)
      const into = (rows, buckets, own) => rows.forEach(t => {
        const d = this.txWhen(t);
        const key = d.toDateString() === now.toDateString() ? 'TODAY'
          : d.toDateString() === yest.toDateString() ? 'YESTERDAY' : 'EARLIER';
        const meta = tagsOf(t.hash);
        /* The take-back of a lost card (RESTORE LOST CARD, `lost`) is in home's list, the one list it can be in, and says what it
         * was: "From card" alone read as a card tapped here. */
        // a payment to an exchange from SEND > BANK ACCOUNT (26q-bank.js): "To Strike", whatever its address or invoice
        const who = t.lost ? (this.txCardName(t) ? 'Taken back from ' + this.txCardName(t) : 'Taken back from a lost card') : (meta.bank && this.bankName)
          ? 'To ' + this.bankName(meta.bank) : (meta.to || this.txWho(t));
        buckets[key].push({
          name: who,
          /* The payment's QUICK CODE (the wallet's `paymentWords`): three words the other side's Foxy shows for the same
           * payment, worked out now from what the entry kept, '' where it kept nothing to make one from. Shown on the
           * detail, and on the card in place of `who` where that is only the fallback (`txWhoPlain`). */
          quick: (W.paymentWords && W.paymentWords(t, meta)) || '',
          whoPlain: this.txWhoPlain(t, meta),
          /* The detail screen gets the whole address where there is one.
           *
           * `who` is elided to seventeen characters for the tile, which is all
           * the room a row has. The detail screen has a line that wraps, and an
           * address a person cannot read in full cannot be checked against a
           * block explorer — which is the only reason to look at it there. On chain writes `address`; every other rail
           * has no such field and falls back to what it always showed. */
          party: meta.address || who,
          note: meta.note || '',
          hash: t.hash,
          // the card an entry is for (26f-flashcard.js), so one card's entries can be shown on their own
          card: t.card || '',
          // a payment made from a card (SEND on the card's screen): which card, for the line that says so
          fromCard: t.fromCard || '',
          // the take-back of a lost card, which home keeps (26-render-history-and-contacts.js `renderHistory`)
          lost: !!t.lost,
          // and what the wallet called it, which is what a card's own list names it by
          memo: t.memo || '',
          dir: t.dir,
          /* An invoice's own row (the wallet's `invoiceRowOf`, Build 33): on the wallet's row nothing is on it, and here the
           * figure asked is shown; it is never settled, so the books never count it (`histAudit`). */
          sats: t.invoice ? (t.unit && t.unit !== 'sat' ? 0 : Number(t.asked) || 0) : t.sats,
          fee: t.feeSats,
          // another unit's ecash: its own amount and fee, never shown as sats
          unit: t.unit && t.unit !== 'sat' ? t.unit : '',
          amount: t.invoice && t.unit && t.unit !== 'sat' ? Number(t.asked) || 0 : t.amount,
          // how an invoice stands, on its own row: 'waiting', 'paid', 'refused', 'unmatched', 'expired'; '' on every other row
          invoice: t.invoice || '',
          // the quote an invoice's payment is, by name (T7): the detail's PAYMENT ID
          quote: typeof t.quote === 'string' ? t.quote : '',
          feeAmount: t.feeAmount,
          // the mint it was at, and for one leg of a swap between balances: the swap, and the mint's rate then
          mint: t.mint || '',
          kind: t.kind || '',
          swap: t.swap || '',
          mintRate: t.mintRate || null,
          rail: 'Lightning',
          time: this.txLabel(d, now),
          // the same moment with its date, for the detail screen
          stamp: this.txStamp(d, now),
          /* The till's: when, in milliseconds, for its session's list; whether a till took it, and a cashier's, whether it has
           * reached the keeper (26m-till.js, `tillHistory`; the wallet tags the row). */
          atMs: d.getTime(),
          till: !!t.till,
          tillSent: !!t.tillSent,
          // a cashier's not sent within the week after its code ended: kept here, locked to the keeper (08d-till.js)
          tillStranded: !!t.tillStranded,
          /* this phone's own money by a way no till takes (its Ecash ID, on chain, a lost card's take-back, its own money moving
           * between mints): left out of a keeper's till's list (26m-till.js `tillHistory`) */
          ownWay: !!t.cid || t.network === 'ON-CHAIN' || /^onchain-/.test(String(t.hash || '')) || !!t.lost || !!t.leg,
          // and a cashier's: the keeper's money, which this phone's books leave out (`histAudit`)
          forKeeper: !!t.forKeeper,
          // a row another version of Foxy wrote, brought in with its money: shown, never counted (`histAudit`)
          brought: !!t.brought,
          /* A till's tips (26p-till-tips.js): on a sale, the part that was a tip and those it could not be passed on to; on a
           * payment out, whose tip it was. */
          tillTip: Number(t.tillTip) > 0 ? Number(t.tillTip) : 0,
          tillTipUnit: t.tillTipUnit === 'usd' ? 'usd' : 'sat',
          tillTipFailed: Array.isArray(t.tillTipFailed) ? t.tillTipFailed.slice() : [],
          tillTipTo: t.tillTipTo ? String(t.tillTipTo) : '',
          /* and a till's word of its sale (08d-till.js `tillSaleMarks`): no sale, for the keeper to give back; or paid in
           * the other unit, counted as so much of the sale's at a price */
          tillNotSale: !!t.tillNotSale,
          tillFor: t.tillFor === 'usd' || t.tillFor === 'sat' ? t.tillFor : '',
          tillValue: Number(t.tillValue) >= 0 ? Number(t.tillValue) : 0,
          tillRate: Number(t.tillRate) > 0 ? Number(t.tillRate) : 0,
          /* A token this wallet sent is pending (amber) until it is known to be
           * redeemed: its text is kept until then (forgetClaimedToken). */
          pending: !t.settled || (t.dir === 'out' && meta.to === 'ecash' && !!meta.token),
          failed: t.state === 'failed',
          // a confirmed on-chain payout whose change could not be collected (16a-onchain.js `changeStuck`)
          onchainChangeStuck: t.onchainChange === 'stuck',
          /* Taken on trust while both phones were offline, and not swapped in
           * yet: the payer can still spend their copy back. Read off the log
           * entry the arrival wrote, and true only while it is still waiting —
           * the claim settles the same entry, and a settled one is ordinary
           * money (20-helpers.js, `trusted`). */
          atRisk: !!t.trusted && !t.settled && t.state !== 'failed',
          /* Paid by a card while this phone was offline: received and counted, and the mint has still to swap what the
           * card signed over (08a-flashcard.js, `cardKeepSigned`). Nobody else can take it, so it is amber and not red;
           * `cardKept` is how it ended where it did not settle (spent, retired, unwound), and `cardDate` the date it must
           * settle by (0: none). */
          cardWaits: t.cardKept === 'waiting' && t.state !== 'failed',
          /* Money made for a card and not on it yet (a send whose last tap did not happen, 26f-flashcard.js `fcSendLoad`): kept on this
           * phone, owed to that card alone, and put on at its next tap here (the detail's TAP CARD). */
          loadWaits: (() => { try { const Wd = this.fcW && this.fcW(); return !!(t.card && t.dir === 'out' && Wd && Wd.cardOwed
            && (Wd.cardOwed() || []).some((r) => r && r.card === t.card && (r.forHash === t.hash || r.id === t.hash) && r.kind === 'load')); } catch (e) { return false; } })(),
          cardKept: t.cardKept || '',
          cardDate: Number(t.cardDate) || 0,
          // 'signature' where the mint refused the card's signature, which is said as that
          cardWhy: t.cardWhy || '',
          /* Refused over the link with nothing sent back, or locked to a
           * phone that then refused it: seen by them, not safe yet. */
          highRisk: !!t.highRisk,
          /* Taken back by this phone: ecash a receiver refused (the wallet's `takenBack`), or a token taken back from its
           * detail (`reclaimFromTx`). Its money never went: the detail has no PROOF OF PAYMENT (`txProof`). */
          takenBack: !!(t.takenBack || meta.takenBack),
          /* (Build 33) A Lightning payment the mint refused or gave back: its money stayed (the wallet's `noteDidNotGo`); and
           * pieces of this wallet the mint says somebody else spent (`noteSpentElsewhere`). */
          didNotGo: !!t.didNotGo,
          spentElsewhere: !!t.spentElsewhere,
          cidSpent: !!t.cidSpent,
          /* Paid to a till that took it for its keeper as no sale, and said so (the wallet's `afterRefusal`, `tillKept`):
           * gone to the keeper, theirs to give back, and not a payment that went through (review 2, round 2, M-a). */
          tillKept: !!t.tillKept,
          /* An over-payment and its change are one transaction, and the list
           * shows the net. These carry the other two figures through to the
           * detail screen, which is where a person looks when a payment did not
           * match what they expected — and what they send in a report about it. Absent on every ordinary payment. */
          grossSats: Number(t.grossSats) || 0,
          changeSats: Number(t.changeSats) || 0,
          // the same two on a row in another unit (dollars): its own names, in cents, never in the sat ones
          grossAmount: Number(t.grossAmount) || 0,
          changeAmount: Number(t.changeAmount) || 0,
          changeState: t.changeState || '',
          // dollars per bitcoin when this settled; its dollar figures come from this and nothing else
          rate: Number(t.rate) || 0,
          token: meta.token || '',
          // the same text after it was claimed, kept to be shown; and the change this phone made for a payer
          kept: meta.kept || '',
          changeToken: meta.changeToken || '',
          // change that came back for a payment: a row of its own, already netted on that payment
          changeRow: !!meta.change || /^(tap|req)-change-/.test(String(t.hash || '')),
          /* This payment crossed a Bluetooth link. Its token may be shown again
           * to the same person; it may not be taken back. */
          handedByTap: meta.handed === 'tap',
          // paid to a website that answered yes, its token kept and watched until the mint says it is spent
          bySite: meta.site === true,
          // locked to the receiver's key: kept until spent, cannot be reclaimed by this phone
          locked: meta.locked === true,
          /* The mint's word for where the money went on chain: `txid:vout` from
           * the NUT-30 melt quote, kept as the transaction id alone. Empty
           * until the mint has broadcast — it answers `outpoint: null` before
           * that — and empty for every other rail. */
          txid: meta.txid || '',
          /* For the detail's PROOF OF PAYMENT (`txProof`): the invoice a payment paid, the fingerprint of the ecash pieces paid
           * (09a-payment-words.js), and the address an on-chain payment went to. None of them spends anything. */
          bolt11: typeof t.bolt11 === 'string' ? t.bolt11 : '',
          fp: (typeof t.fp === 'string' && t.fp) || (typeof meta.fp === 'string' && meta.fp) || '',
          address: typeof meta.address === 'string' ? meta.address : '',
          /* A Lightning payment's preimage, when the mint gave one: the proof
           * that the invoice was paid, for the detail screen. */
          preimage: t.preimage || '',
          // and on a receive, the payment hash of the invoice this phone made
          payHash: t.payHash || '',
          // the network it moved on, for HISTORY's filter (`histNetOf`)
          net: this.histNetOf(t, meta),
          /* Sats paid for dollars asked for: the dollars asked (cents), the
           * payer's price and how old it was, and how the swap into dollars
           * went (20-helpers.js, `termsFields`; 16b-two-balances.js,
           * `convertOne`). For reading only; the books never look at them. */
          usdAsked: Number(t.usdAsked) || 0,
          // and the mirror, on a dollar row: the sats asked of a dollar card, whose price, and what the swap into bitcoin gave
          satsAsked: Number(t.satsAsked) || 0,
          askOwn: !!t.askOwn,
          convertSats: t.convertSats == null ? null : Number(t.convertSats),
          askRate: Number(t.askRate) || 0,
          askAgeMs: t.askAgeMs == null ? null : Number(t.askAgeMs),
          askSeenAt: Number(t.askSeenAt) || 0,
          convert: t.convert || '',
          convertSwap: t.convertSwap || '',
          convertUsd: t.convertUsd == null ? null : Number(t.convertUsd),
          convertWhy: t.convertWhy || '',
        });
        if (t.lost || (meta.bank && this.bankName)) {
          const entry = buckets[key][buckets[key].length - 1];
          const txWho = t.lost
            ? (this.txCardName(t) ? _tx('Taken back from ') + this.txCardName(t) : _tx('Taken back from a lost card'))
            : _tx('To ') + this.bankName(meta.bank);
          entry.name = txWho;
          if (!meta.address) entry.party = txWho;
        }
        // Anyone address-shaped is saved to the book on sight, once.
        //
        // Contacts used to be the book plus whatever history happened to
        // contain, recomputed on every load — so clearing history also
        // cleared half the contact list. Writing them through means the two
        // are independent: clear history and the names stay; clear contacts
        // and history does not put them back.
        if (own && who.indexOf('@') > 0 && !seen[who.toLowerCase()]) {
          seen[who.toLowerCase()] = true;
          if (W.remember && !this._contactsCleared) W.remember(who, who.split('@')[0]);
        }
      });
      into(list, buckets, true);
      if (otherAt) into(otherList, otherBuckets, false);
      /* HISTORY shows every mint's rows in one list, newest first (the keeper, 2026-11-12: "HISTORY shows all activity across
       * ALL mints"). The connected mint's list stays `history`, which home, its books and the arrivals go on reading. */
      const allBuckets = { TODAY: [], YESTERDAY: [], EARLIER: [] };
      into(all, allBuckets, false);
      /* One Ecash ID's own list (26o-cashu-id.js, `cidIdHistory`): its receives from every mint, by the rule MY IDS counts
       * them by (the wallet's `cashuIdRowIndex`), so the two say the same. */
      const cidAt = this.state.histCid;
      const cidBuckets = { TODAY: [], YESTERDAY: [], EARLIER: [] };
      const cidOn = Number.isInteger(cidAt) && cidAt >= 0 && typeof W.cashuIdRowIndex === 'function';
      if (cidOn) into(all.filter(x => W.cashuIdRowIndex(x) === cidAt), cidBuckets, false);

      // a bill still being collected sits at the top, above settled payments.
      // Reconcile first: these transactions are exactly what tells us a share
      // has landed, and a watch may have died without noticing.
      if (W.splitReconcile && !this._spReconciling) {
        this._spReconciling = true;
        W.splitReconcile().then(n => {
          this._spReconciling = false;
          /* Always, not only when this run marked something: the collecting
           * screen's tally is a copy of the ledger's, and this is where the
           * two are put back together whoever settled the row (spSyncPaid). */
          this.spSyncPaid();
          if (n) { this.refreshBalance(); this.loadHistory(); }
        }).catch(() => { this._spReconciling = false; });
      }
      const sp = W.splitPending && W.splitPending();
      // a finished split is kept until its screen is dismissed; it does not
      // belong in history claiming 0 of 3 still owed
      if (sp && !sp.done) {
        const owed = sp.rows.filter(r => !r.paid).length;
        /* Its mint, its day and its network, as every other row has (red team 2026-11-22, SPL-M6): it was listed under
         * whichever mint was connected, always as today, and filtered as ecash. On the connected mint's own list only
         * when it is that mint's bill. */
        const spAtMs = Number(sp.at) || Date.now();
        const spDay = new Date(spAtMs);
        const spKey = spDay.toDateString() === now.toDateString() ? 'TODAY' : spDay.toDateString() === yest.toDateString() ? 'YESTERDAY' : 'EARLIER';
        const spMint = String(sp.mint || '');
        const row = {
          name: _tx('Split \u2014 ' + owed + ' of ' + sp.rows.length + ' still owed'),
          party: _tx('Split the bill'),
          note: '',
          hash: 'split-pending',
          dir: 'in',
          sats: sp.rows.filter(r => !r.paid).reduce((a, r) => a + (r.sats || 0), 0),
          fee: 0,
          rail: 'Lightning',
          net: 'ln',
          mint: spMint,
          atMs: spAtMs,
          time: 'Collecting',
          pending: true,
          split: true,
          token: '',
        };
        if (!spMint || this.histCanon(spMint) === this.histCanon(W.mintUrl || '')) buckets[spKey].unshift(row);
        allBuckets[spKey].unshift(row);
      }

      /* Payments to this phone’s Ecash ID at a mint it does not use, waiting for an answer (26o-cashu-id.js): listed
       * where they arrived, pending, in no balance. */
      (this.cidWaitingRows ? this.cidWaitingRows() : []).forEach(t => {
        const d = new Date(t.atMs || Date.now());
        const key = d.toDateString() === now.toDateString() ? 'TODAY' : d.toDateString() === yest.toDateString() ? 'YESTERDAY' : 'EARLIER';
        buckets[key].unshift(t);
        allBuckets[key].unshift(t);
      });

      const grouped = (b) => ['TODAY', 'YESTERDAY', 'EARLIER']
        .map(label => ({ label: label, items: b[label] }))
        .filter(g => g.items.length);
      const history = grouped(buckets);

      // saved addresses first, then anything the payments implied
      const book = (W.book() || []).map(c => ({
        name: c.name, handle: c.handle,
        tint: 'var(--acc)',
      }));
      // the book is the whole list now; remember() above has written to it
      const merged = W.book().map((c, i) => Object.assign({
        name: c.name, handle: c.handle,
        tint: ['var(--acc)', '#5B45D0', '#0E9E93', '#D4409A', '#2E7CF6', '#E0602E'][i % 6],
      // an Ecash ID's two keys go with its name: they are how it is paid (26o-cashu-id.js)
      }, c.cid ? { cid: c.cid } : {}, c.star === true ? { star: true } : {}));

      // Everything settled that has not been announced yet. Incoming ones queue
      // up and are shown one at a time, each waiting for its own dismissal, so
      // coming back to four payments means four confirmations in order rather
      // than one screen standing in for all of them.
      /* A mint switch is not a wave of arrivals.
       *
       * _seenTx is seeded by the first history load, and everything after is
       * a new arrival. Switching mints loads a different mint's transactions,
       * none of which are in _seenTx — so all of them were announced. Eight
       * confirmation screens in a row, each waiting to be dismissed.
       *
       * The seed belongs to a mint. The first load on a mint seeds quietly,
       * however many mints came before it. */
      const W0 = window.FoxyWallet;
      const mintNow = (W0 && W0.mintHost && W0.mintHost()) || '';
      if (this._seededFor !== mintNow) {
        this._seenSeeded = false;
        this._seededFor = mintNow;
      }

      const fresh = [];
      // the card payments that pay a share of the bill being collected, which its own screens report (`splitCardEntries`)
      const shareCards = this.splitCardEntries();
      list.forEach(t => {
        /* Money written down and not yet swapped in, which the person has
         * already been shown.
         *
         * An offline receive tells them at the moment it arrives — the amount
         * is on screen, and the row goes into history as PENDING, which is
         * true. Settling it later changes nothing they need to act on: the
         * ecash was locked to this phone from the start, their own twelve words
         * open it, and `forwardLocked` lets them spend it before it settles.
         * Nothing was ever at risk and nothing was ever unavailable.
         *
         * Skipped outright, the pending row was never marked seen — so the
         * moment the route came back, settling it read as a brand-new payment
         * and threw a confirmation screen over whatever they were doing. Three
         * of them in nine seconds, for payments they had already been told
         * about. Marked as seen on the way past, the settle is the
         * bookkeeping it always was.
         *
         * A payment that arrives while the app is closed is not this: it is
         * never pending on a screen anybody is looking at, so it lands settled,
         * has never been seen, and is announced exactly as before. */
        if (!t.settled) { this.txIsNew(t.hash); return; }
        // the balance carried forward past a cleared history is not a payment
        if (t.memo === 'opening') { this.txIsNew(t.hash); return; }
        /* Change handed back to somebody who over-paid is the tail of a payment
         * that has already been confirmed, not a payment of its own. It was
         * announced as one: 3 sats sold, a confirmation for 4, and then a
         * second for 1 sat withdrawn. It is still
         * in the list, where it belongs; it just does not interrupt anybody. */
        const tags = tagsOf(t.hash);
        if (tags.change) { this.txIsNew(t.hash); return; }
        /* Money moved between this phone and a card somebody was holding to
         * it: a top-up, a withdrawal, a renewal, a lost card taken back. The
         * FOXY CARD screens say how each went, at the moment it did, and a
         * confirmation screen a second later would say it twice. A payment
         * taken from a card is not this: it is tagged apart and announced like
         * any other. */
        if (tags.to === 'card') { this.txIsNew(t.hash); return; }
        /* A till's tip passed on to a person in the tip group (08f-till-tips.js `tipOne`): the till's own work, in the
         * background. Raised, every tip was a WITHDRAWAL SENT over the till, and its DISMISS took the next customer's
         * QR with it (red team 2026-11-22, POS-H7). In the list, never announced. */
        if (t.tillTipTo) { this.txIsNew(t.hash); return; }
        /* A card's payment of a share of a split bill, which the bill's row
         * names: the bill's own screens report it, as they report a share paid
         * over the tap, so it is not announced as well, however late it
         * settles. A bill that has been stopped names none, and then it is
         * announced like any other payment. */
        if (shareCards[t.hash]) { this.txIsNew(t.hash); return; }
        /* Still on its way to somebody. The entry exists because the token
         * does; the payment has not happened yet, and announcing it is how the
         * payer came to see a confirmation of withdrawal while the receiver was
         * still reading a card. `requestDelivered` clears
         * the mark and announces it at the moment it is true. */
        if (tags.inflight) return;
        /* Another unit's receive is confirmed where it was taken; this screen
         * counts sats. Except dollars at a mint with two balances, which this
         * screen shows as dollars; and never a leg of a swap between them,
         * which its own screen reports. */
        const usdHere = t.unit === 'usd' && !!(this.twoUnitsOn && this.twoUnitsOn());
        if (t.kind === 'swap') { this.txIsNew(t.hash); return; }
        /* A till payment that is no sale (NOT PAID, short, at a mint the sale did not name, extra): it went to the keeper to
         * give back, and its own card said so where it was taken. Raised here it was PAYMENT RECEIVED, SENT TO THE KEEPER,
         * behind the NOT PAID card (review of 9a4478a1, H1). Never raised on the cashier's phone, and not marked seen
         * either: a paying row under the same name (a row from before each had its own) is still raised when it lands. */
        if (t.tillNotSale && t.forKeeper) return;
        /* In the till, nothing from before it opened is a new arrival: a till at another mint than the phone had been on loads that
         * mint's whole past, and on the phone every row of it came up as PAYMENT RECEIVED, one after another, for minutes. Marked seen,
         * never raised. */
        const before = !!(this.state.till && this.txWhen(t).getTime() < Number(this.state.till.since || 0));
        /* (and on a cashier's phone, this phone's own money arriving in the shift: held for its end, `tillHoldsPaid`) */
        if (this.txIsNew(t.hash) && !before && (!(t.unit && t.unit !== 'sat') || usdHere)) {
          if (this.tillHoldsPaid && this.tillHoldsPaid(t)) this.tillHoldPaid(t);
          else fresh.push(t);
        }
      });
      this._seenSeeded = true;

      // oldest first: they arrived in that order, so they should be shown in it.
      // Sent payments queue too — one you made from elsewhere deserves the same
      // confirmation as one that arrived.
      if (fresh.length) {
        this._paidQueue = (this._paidQueue || []).concat(fresh.slice().reverse());
        this.nextPaidScreen();
      }

      this.setState({
        book: W.book(),
        history: history,
        // the mint these are (`histAudit` compares a balance with its own mint's rows only)
        historyAt: here,
        /* Every mint's, for HISTORY, and the connected mint's list it was read with: a `history` set from anywhere else
         * (a test, a card's list) is shown as it is, never beside an older list of every mint (`histRowsAll`). */
        histAll: grouped(allBuckets),
        histAllFor: history,
        // another mint's, while HISTORY shows it (`histShown`)
        histOther: otherAt ? { mint: otherAt, history: grouped(otherBuckets) } : null,
        // one Ecash ID's receives, while HISTORY shows them (`cidHistoryVals`)
        histCidRows: cidOn ? grouped(cidBuckets) : null,
        // five hundred payments is the most kept; fewer means this is every one there is (invoice rows do not count, N1)
        historyComplete: (W.moneyRows ? W.moneyRows(all) : all.length) < 500,
        // (never an invoice's own row that expired: HISTORY keeps it, home's recent list has no room for it; the keeper's
        //  board d22, option B as recommended, Build 33)
        txs: buckets.TODAY.concat(buckets.YESTERDAY).filter(t => t.invoice !== 'expired').slice(0, 3).map(t => ({
          // the name its HISTORY card shows (`rowTitle`): the note, else its QUICK CODE, else the name
          name: this.rowTitle(t), dir: t.dir, sats: t.sats, time: t.time, rail: 'LIGHTNING', fee: t.fee || 0,
          // what the detail screen names the network by
          hash: t.hash, memo: t.memo,
        })),
        contacts: merged,
      });
    }).catch(() => {
      /* Another mint's rows that could not be read are none: its list says NOTHING TO SEE YET! rather than staying blank,
       * waiting for rows that are not coming (`histShown`, `loading`). Rows of it already read are kept. */
      const strip = (u) => String(u || '').replace(/\/+$/, '');
      const shownAt = strip(this.state.histMint);
      if (!shownAt || shownAt === strip(W.mintUrl)) return;
      if (this.state.histOther && this.state.histOther.mint === shownAt) return;
      this.setState({ histOther: { mint: shownAt, history: [] } });
    });
  }
