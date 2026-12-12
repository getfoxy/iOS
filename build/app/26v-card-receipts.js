  /* ---- a card's receipts in its own HISTORY -----------------------------------
   *
   * A card's HISTORY (`fcHistory`) is this phone's rows for the card. A payment the card made at somebody else's phone has no
   * row here, but the card kept a receipt of it (the last sixteen), and this phone keeps what it reads at each tap as the
   * card's owner (the wallet's `cardReceiptsRead`, two hundred at the most). Those that are not this phone's own payments are
   * shown in the list too, by time, as "Paid on this card".
   *
   * Which are this phone's: a receipt holds the SHA-256 of the message the card signed, and this phone writes down the same
   * hash of every message it asks the card to sign (the wallet's `cardSignedHere`: its own notes, the swaps still open, the
   * payments kept offline, the pieces let go). A receipt with one of those hashes is this phone's and is not shown: its row is.
   * A receipt from before this phone kept the notes (`since`) cannot be matched by its hash, and is matched by its time: one
   * within FC_RCPT_NEAR_MS of a row of this phone's in which the card signed (a payment taken here, one made from the card's
   * screen, a withdrawal), in the same unit, is taken for that row. That errs on the side of not showing a payment twice: a
   * payment at another phone inside the same three minutes as one here, before this build, is left to the card's own log.
   *
   * Display only. The rows are made here, on each drawing of the card's list, and are in no store: never in the books
   * (`histAudit` reads `history`, which they are not put in), the balances, a backup or an export, and nothing can be done
   * with one but look at it. What a card says is a card's word: only numbers and a hash are read from a receipt, each held
   * to its form, and every line shown is this phone's own words around this phone's own figures. */
  FC_RCPT_NEAR_MS = 180000;

  /* Whether the list of card `key` is one this phone may show the card's receipts in: a card it owns, read as its owner
   * (never a guest's view, `guestRead`, whose history this phone keeps nowhere). */
  fcReceiptsHere(fc, key) {
    return !!(fc && key && fc.key === key && fc.ownedHere === true && !fc.guestRead);
  }

  /* The receipts of card `key` made at another phone, as rows of its list, newest first. `rows`: this phone's rows for the
   * card, from `history` (for the time match of a receipt from before the notes). Kept from one drawing to the next while
   * nothing it is made of has changed: the card's read (`fc.receipts`) and this phone's history. */
  fcReceiptRows(fc, key, rows) {
    if (!this.fcReceiptsHere(fc, key)) return [];
    const W = window.FoxyWallet;
    if (!W || typeof W.cardReceipts !== 'function') return [];
    const memo = this._fcRcptMemo;
    if (memo && memo.key === key && memo.read === fc.receipts && memo.hist === this.state.history) return memo.out;
    let list = [], here = { since: 0, digests: [] };
    try { list = W.cardReceipts(key) || []; } catch (e) { list = []; }
    try { if (typeof W.cardSignedHere === 'function') here = W.cardSignedHere(key) || here; } catch (e) { here = { since: 0, digests: [] }; }
    const mine = new Set((Array.isArray(here.digests) ? here.digests : []).map((d) => String(d).slice(0, 16)));
    const since = Number(here.since) || 0;
    const u32 = (v) => Number.isInteger(v) && v >= 0 && v <= 0xffffffff;
    const unitOf = (t) => (t.unit === 'usd' ? 'usd' : 'sat');
    // this phone's rows in which the card signed: a payment taken here (in, to this phone), one made from its screen, a withdrawal
    const signed = (rows || []).filter((t) => t && !t.cardReceipt && t.kind !== 'swap'
      && (t.fromCard === key || (t.card === key && t.dir === 'in')) && Number(t.atMs) > 0);
    const now = new Date();
    const seen = new Set();
    const out = [];
    (Array.isArray(list) ? list : []).forEach((x) => {
      if (!x || typeof x !== 'object') return;
      const hash = String(x.hash || '');
      if (!/^[0-9a-f]{64}$/.test(hash) || !u32(x.sats) || !u32(x.time) || !(x.told === undefined || u32(x.told))) return;
      // the same payment read twice (or a card that says it twice) is one row
      if (seen.has(hash)) return;
      seen.add(hash);
      // a payment that moved nothing (all of it back as the card's own change) is no payment
      if (!(x.sats > 0)) return;
      // this phone's own: its row says it
      if (mine.has(hash.slice(0, 16))) return;
      const unit = x.unit === 'usd' || x.unit === 'sat' ? x.unit : (fc.unit === 'usd' ? 'usd' : 'sat');
      // the time the till told the card, where it told one; the card's own clock (its newest block) otherwise
      const ms = (x.told > 0 ? x.told : x.time) * 1000;
      if (since > 0 && ms < since && signed.some((t) => unitOf(t) === unit && Math.abs(Number(t.atMs) - ms) <= this.FC_RCPT_NEAR_MS)) return;
      const d = new Date(ms > 0 ? ms : 0);
      out.push({ cardReceipt: true, card: key, fromCard: '', dir: 'in', memo: '', kind: '', note: '', name: '', party: '', hash: '',
                 unit: unit === 'usd' ? 'usd' : '', amount: x.sats, sats: unit === 'usd' ? 0 : x.sats, rUnit: unit, rAmount: x.sats,
                 n: Number.isInteger(x.n) ? x.n : 0, net: 'cashu', atMs: ms > 0 ? ms : 0,
                 time: ms > 0 ? this.txLabel(d, now) : '—', stamp: ms > 0 ? this.txStamp(d, now) : '—' });
    });
    out.sort((a, b) => b.atMs - a.atMs);
    this._fcRcptMemo = { key: key, read: fc.receipts, hist: this.state.history, out: out };
    return out;
  }

  /* A card's list with its receipts from other phones put in, by time, into the day they fall on (TODAY, YESTERDAY,
   * EARLIER, as `loadHistory` groups). This phone's rows keep their order; each receipt goes before the first of them
   * that is older. The groups are new arrays: `history` is not changed. */
  fcReceiptMerge(groups, st) {
    const s = st || this.state || {};
    const key = String(s.histCard || '');
    const src = Array.isArray(groups) ? groups : [];
    if (!key || !this.fcReceiptsHere(s.fc, key)) return src;
    const rcpts = this.fcReceiptRows(s.fc, key, [].concat(...src.map((g) => g.items || [])).filter((t) => this.histCardHas(t, key)));
    if (!rcpts.length) return src;
    const now = new Date();
    const yest = new Date(now.getTime() - 86400000);
    // (a time after today's, which only a till's clock that is wrong can tell a card, is today's: at the top, not under EARLIER)
    const labelOf = (ms) => {
      const d = new Date(ms);
      return (d.toDateString() === now.toDateString() || ms > now.getTime()) ? 'TODAY' : d.toDateString() === yest.toDateString() ? 'YESTERDAY' : 'EARLIER';
    };
    const by = { TODAY: [], YESTERDAY: [], EARLIER: [] };
    src.forEach((g) => { if (by[g.label]) by[g.label] = by[g.label].concat(g.items || []); });
    const extra = { TODAY: [], YESTERDAY: [], EARLIER: [] };
    rcpts.forEach((r) => { extra[labelOf(r.atMs)].push(r); });
    return ['TODAY', 'YESTERDAY', 'EARLIER'].map((label) => {
      const mine = by[label], theirs = extra[label];
      if (!theirs.length) return { label: label, items: mine };
      const items = [];
      let j = 0;
      mine.forEach((t) => {
        const at = Number(t && t.atMs) || 0;
        while (j < theirs.length && theirs[j].atMs > at) items.push(theirs[j++]);
        items.push(t);
      });
      while (j < theirs.length) items.push(theirs[j++]);
      return { label: label, items: items };
    }).filter((g) => g.items.length);
  }

  /* How a receipt's row reads in the card's list: "Paid on this card", the amount in the receipt's own unit, its time, and
   * no balance. `two`: a card of both currencies, whose rows are signed as `histRowTwo`'s. */
  fcReceiptLook(t, two) {
    const _tx = (w) => (typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(w) : w);
    const u = t.rUnit === 'usd' ? 'usd' : 'sat';
    return {
      // (what the row is, for the list's own use: a receipt, in its unit, at its time)
      cardReceipt: true, rUnit: u, atMs: t.atMs,
      name: _tx('Paid on this card'),
      initial: u === 'usd' ? '$' : '₿',
      amtText: (two ? '- ' : '−') + this.unitFigure(t.rAmount, u),
      amtSub: '',
      balText: '',
      metaRail: '',
      metaTime: t.time,
      open: () => this.fcReceiptOpen(t),
    };
  }

  /* A receipt's row opened: the transaction screen, with what the receipt says and nothing to do (`fcReceiptDetail`). */
  fcReceiptOpen(t) {
    if (!t || !t.cardReceipt) return;
    this._hxDetail = null;
    this.setState(p => ({ screen: 'txDetail', stack: p.stack.concat([p.screen]), tx: t }));
  }

  /* The transaction screen's values for a receipt (`renderTxDetail`): the amount, the time and the line that says where it
   * is from, in the grey box the screen has for a payment's change; the fee, the total, the status, the network, whom it was
   * paid to and from which mint, and the note, are not known from a receipt and not shown (`txFull`), and nothing on the
   * screen moves money or writes anything. */
  fcReceiptDetail(tx) {
    const u = tx.rUnit === 'usd' ? 'usd' : 'sat';
    const none = () => {};
    return {
      txFull: false,
      txSentLabel: 'SENT',
      txSent: '−' + this.unitFigure(tx.rAmount, u),
      txTime: tx.stamp || '—',
      txCardShow: true,
      txCardLine: 'Shown from the card’s own record.',
      txCardBg: 'var(--surface)',
      txCardEdge: 'rgba(var(--ink-rgb),.12)',
      txCardInk: 'rgba(var(--ink-rgb),.55)',
      txCardTapShow: false, txCardTap: none,
      txAtRisk: false, txClaimNow: none,
      txHasChange: false, txSwapShown: false, txAskShown: false, txConvertShown: false,
      txHasQuick: false, txHasPaymentId: false, txHasTxid: false, txHasPreimage: false, txHasPayHash: false,
      txHasReceipt: false, txHasAudit: false, txHasNote: false, txNoteEdit: none,
      txHasToken: false, txCanReclaim: false, txReclaim: none, txCopyToken: none, txShowQr: none,
    };
  }

  /* The line at the foot of a card's HISTORY, where this phone owns the card: where the payments made at other phones come
   * from, and so when they are not here yet. '' for any other list. */
  fcReceiptFoot(st) {
    const s = st || this.state || {};
    const key = String(s.histCard || '');
    return (key && this.fcReceiptsHere(s.fc, key)) ? 'Tap the card here to bring in its latest payments.' : '';
  }
