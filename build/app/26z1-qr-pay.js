
  /* ---- paying a Foxy Card's printed code from this phone (the wallet's 08o-qr-pay.js; card33-qr SPEC.md 3.5) ----------------------
   *
   * The scanner (home's SCAN, or SEND's camera) reads the code on a card's back (`acceptTarget`, kind 'qrcard'): SET AMOUNT for it,
   * as a contact is paid (26o-cashu-id.js), in the balance the keypad is in; then the confirmation (RECEIVER GETS, the FEE, PAYING, the
   * card) and SEND TO THIS FOXY CARD. No page is opened and nothing is fetched from it: the deposit is made here and its note posted by
   * the phone over Tor. Where the card's mint is not this phone's, the sats cross by Lightning first, on the crossing's own
   * confirmation (`crossMintCard`, `crossMove`, as a request at another mint is paid), and the phone comes home after. Dollars do not
   * cross. */

  /* A card's code, scanned or pasted. */
  qrpStart(text) {
    const W = window.FoxyWallet;
    const read = W && W.qrPayRead ? W.qrPayRead(text) : null;
    if (!read) { this.toast('That is not a Foxy Card’s code.', true); return false; }
    if (this.offlineNow && this.offlineNow()) { this.offlineNo('Paying a Foxy Card'); return false; }
    this.setState(p => ({
      screen: 'amount', stack: p.stack.concat([p.screen]), flow: 'send',
      recipient: String(text || '').trim(), recipientKind: 'qrcard', recipientName: 'Foxy Card',
      asset: '', network: '', amount: '', unit: 'USD', ctSearch: false,
      wallet: '', walletAuto: false, walletTapped: false, feeQ: null, qrpBusy: false, qrpErr: '',
    }));
    return true;
  }

  /* NEXT on SET AMOUNT: in the balance the keypad is in (cents for dollars), and on to the confirmation. */
  qrpNext() {
    const usd = !!(this.usdKeypad && this.usdKeypad());
    const amount = usd ? this.centsTyped() : this.wantedSats();
    if (!(amount > 0)) { this.toast('Type an amount first.', true); return; }
    this.setState(p => ({ screen: 'qrpConfirm', stack: p.stack.concat([p.screen]), qrpAmount: amount, qrpUnit: usd ? 'usd' : 'sat', qrpBusy: false, qrpErr: '' }));
  }

  // what the wallet says paying it takes here, or null where it cannot say
  qrpQuoteNow() {
    const W = window.FoxyWallet;
    const s = this.state;
    try { return W.qrPayQuote(String(s.recipient || ''), Math.round(Number(s.qrpAmount) || 0), s.qrpUnit === 'usd' ? 'usd' : 'sat'); } catch (e) { return null; }
  }

  /* The confirmation (confirmSpec): what the card gets, the fee (the pieces' reserve and this mint's swap), PAYING, the card, and when
   * what it does not pick up comes back. */
  qrpSpec() {
    const s = this.state;
    const W = window.FoxyWallet;
    const unit = s.qrpUnit === 'usd' ? 'usd' : 'sat';
    const amount = Math.round(Number(s.qrpAmount) || 0);
    const figure = unit === 'usd' ? { main: this.unitFigure(amount, 'usd'), sub: '' } : this.money(amount);
    const q = this.qrpQuoteNow();
    const read = W && W.qrPayRead ? W.qrPayRead(String(s.recipient || '')) : null;
    const at = read ? ((this.mintNameOf && this.mintNameOf(read.mint)) || read.mint.replace(/^https:\/\//, '')) : '';
    const fee = q && q.here ? Math.max(0, (q.total - amount) + (Number(q.fee) || 0)) : 0;
    const fig = (n) => (unit === 'usd' ? this.unitFigure(n, 'usd') : this.money(n).main);
    const back = { label: 'CANCEL', go: () => this.setState({ screen: 'home', stack: [], qrpBusy: false, qrpErr: '' }) };
    const rows = [this.cfRow('TO', 'FOXY CARD'), this.cfRow('AT', String(at).toUpperCase(), { half: true })];
    const look = (sp) => (!this.cfPayLook ? sp : this.cfPayLook(Object.assign(sp, { close: back.go }), {
      gets: figure.main, fee: fig(fee), paying: fig(amount + fee), receiver: 'FOXY CARD',
      word: String(at).toUpperCase() + ' · ' + this.unitWord(unit), go: null,
    }));
    const no = (why) => look({ title: 'CONFIRMATION', amountLabel: 'SENDING', amount: figure.main, amountSub: figure.sub, amountInk: '#FF5C5C',
      rows: rows, warn: why, cta: 'NOT ENOUGH', ctaTone: 'warn', go: () => {}, secondary: back });
    if (s.qrpErr) {
      return look({ title: 'CONFIRMATION', amountLabel: 'SENDING', amount: figure.main, amountSub: figure.sub, amountInk: '#FF5C5C', rows: rows,
        warn: s.qrpErr, cta: 'TRY AGAIN', ctaTone: 'warn', go: () => this.qrpSend(), secondary: back });
    }
    if (!q) return no('That is not a Foxy Card’s code.');
    if (!q.here && unit === 'usd') return no('This card’s mint is not yours. Send it sats.');
    if (q.short) return no(q.why);
    return look({
      title: 'CONFIRMATION', amountLabel: 'SENDING', amount: figure.main, amountSub: figure.sub,
      subtitle: 'It goes on the card at its next tap with the PIN. Not picked up in two weeks, it comes back to you.',
      rows: rows, secondary: back,
      cta: s.qrpBusy ? 'SENDING…' : 'SEND TO THIS FOXY CARD', ctaTone: 'go', ctaBusy: !!s.qrpBusy,
      go: () => { if (!this.state.qrpBusy) this.qrpSend(); },
    });
  }

  /* SEND TO THIS FOXY CARD: made here (and, from another mint, crossed by Lightning first), the note posted over Tor. */
  qrpSend() {
    const W = window.FoxyWallet;
    const s = this.state;
    if (!W || !W.qrPay || s.qrpBusy) return;
    const text = String(s.recipient || '');
    const unit = s.qrpUnit === 'usd' ? 'usd' : 'sat';
    const amount = Math.round(Number(s.qrpAmount) || 0);
    const q = this.qrpQuoteNow();
    if (!q) return;
    const pay = () => {
      this.setState({ qrpBusy: true, qrpErr: '' });
      this.showMelt('Sending to the Foxy Card…');
      return Promise.resolve(W.qrPay(text, amount, { unit: unit })).then((r) => {
        this.hideMelt();
        this.setState({ qrpBusy: false, qrpErr: '' });
        this._seenTx = this._seenTx || {};
        if (r && r.hash) this._seenTx[r.hash] = true;
        this.loadHistory();
        this.announcePayment({ dir: 'out', sats: unit === 'sat' ? amount : 0, unit: unit, amount: amount, hash: (r && r.hash) || 'qrp-' + Date.now(), to: 'Foxy Card', force: true });
        if (r && !(r.posted > 0)) this.toast('The card hears of it once a relay will take it.', true);
      });
    };
    const failed = (e) => {
      this.hideMelt();
      this.setState({ qrpBusy: false, qrpErr: W.reason ? W.reason(e) : String((e && e.message) || e) });
    };
    if (q.here) { pay().catch(failed); return; }
    // another mint: the sats cross by Lightning first, on the crossing's own confirmation, and the phone comes home after
    const mine = String(W.mintUrl || '').replace(/\/+$/, '');
    const theirs = q.mint;
    if (unit !== 'sat' || !W.transferQuote || !this.crossMove) { failed(new Error('This card’s mint is not yours. Send it sats.')); return; }
    const need = Math.max(1, Math.round(Number(q.total) || amount));
    const quoting = W.transferQuote(mine, need, { to: theirs, land: true });
    quoting.catch(() => {});
    this.crossMintCard(quoting, theirs, mine).then((yes) => {
      if (!yes) return null;
      return quoting.then((plan) => this.crossMove(plan, theirs, mine)).then(() => {
        this.setState({ crossBusy: false, crossQ: null });
        return pay().then(() => { if (this.crossComeHome) this.crossComeHome(); }, (e) => { if (this.crossComeHome) this.crossComeHome(); throw e; });
      });
    }).catch((e) => {
      if (this.crossFailed && String(W.mintUrl || '').replace(/\/+$/, '') !== theirs) { this.crossFailed(e, mine); return; }
      failed(e);
    });
  }
