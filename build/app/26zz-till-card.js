
  /* ---- the till's PAYMENT RECEIVED after a card's payment: BALANCE and GET CHANGE (the keeper, 2026-12-03) --------------------------
   *
   * Beside DISMISS, two buttons in the screen's own outline style, for the card that has just paid (`_fcPaidCard`, noted as the card
   * signed, `fcHoldConfirm`): BALANCE, the card's PIN and a held tap that reads its balance and its history as a guest (the wallet's
   * `cardGuestLook`); GET CHANGE, the card's PIN and RENEW's two taps, which take its pieces off and put them back cut small at the mint
   * (the wallet's `cardRenew` and `cardWrite`). Both keep the PIN-before-tap rules: the PIN is bound to the card that paid (`fcFlowStart`,
   * any other card refused `wrong-card`) and let go with the lock. Neither opens a card's screen in the till (it has none): BALANCE says what it
   * read on one of the till's own notices. */
  fcTillCardOn(s) {
    const p = this._fcPaidCard;
    return !!(s && s.till && !s.payOut && p && p.key && p.hash && p.hash === String(s.paidHash || ''));
  }

  fcTillBalance() {
    const p = this._fcPaidCard;
    if (!p || !p.key) return;
    const key = p.key;
    this.paidDismiss(false);
    this.fcAskPin({ title: 'CARD PIN', subtitle: 'To see this card’s history. Hold the card still for a few seconds when you tap it.', cta: 'NEXT' }, (pin) => {
      const W = this.fcW ? this.fcW() : null;
      if (!W) return;
      const flow = this.fcFlowStart(pin, key);
      this.fcTap({ flow: 'read' }, (link, on) => W.cardGuestLook(link, Object.assign({ pin: flow.pin, onHold: () => on('writing'), on }, this.fcFlowOnly(flow))))
        .then((card) => {
          flow.pin = '';
          this.fcTillBalanceShow(card);
        }, (e) => { flow.pin = ''; this.fcFailed(e, { again: () => this.fcTillBalance() }); });
    });
  }
  // what BALANCE read: the card's money in each of its units, then its history, newest first, on the till's own notice
  fcTillBalanceShow(card) {
    const bal = (card && card.units) ? ['usd', 'sat'].map((u) => ({ u, a: (card.units[u] && card.units[u].sum) || 0 })).filter((x) => x.a > 0) : [];
    const amount = bal.length ? bal.map((x) => this.fcBoth(x.a, x.u)).join(' and ') : this.fcBoth((card && card.balance) || 0, (card && card.record && card.record.unit) === 'usd' ? 'usd' : 'sat');
    const lines = ((card && card.receipts && card.receipts.list) || []).slice().reverse().slice(0, 8)
      .map((r) => (r.time ? new Date(r.time * 1000).toLocaleDateString() + '  ' : '') + this.fcBoth(r.sats || 0, r.unit === 'usd' ? 'usd' : 'sat'));
    this.blockedCard('tillCardBalance', {
      tone: 'ask', title: 'BALANCE',
      reason: amount + (lines.length ? '\n\n' + lines.join('\n') : ''),
      retry: 'DISMISS', go: () => {},
    });
  }

  fcTillChange() {
    const p = this._fcPaidCard;
    if (!p || !p.key) return;
    const key = p.key;
    this.paidDismiss(false);
    this.fcAskPin({ title: 'CARD PIN', subtitle: 'To check it and put it on the card.', cta: 'NEXT' }, (pin) => {
      const W = this.fcW ? this.fcW() : null;
      if (!W) return;
      const flow = this.fcFlowStart(pin, key);
      this.fcTap({ flow: 'renew', warm: true }, (link, on, progress) => W.cardRenew(link, Object.assign({ pin: flow.pin, on, progress }, this.fcFlowOnly(flow))))
        .then((r) => {
          const owed = (r.owed || []).reduce((n, x) => n + (Math.round(Number(String(x.amount))) || 0), 0);
          this.fcWriteRun(flow.pin, Object.assign({ notYet: true, renewed: true, sats: owed || r.amount, only: key }, r.unit === 'usd' ? { unit: 'usd' } : {}));
        }, (e) => {
          if (this.fcCheckFirst(e, () => this.fcTillChange())) return;
          if (e && e.withdrew > 0) { this.fcOffNotOn(e, flow.pin, key); return; }
          flow.pin = '';
          this.fcFailed(e, { again: () => this.fcTillChange() });
        });
    });
  }
