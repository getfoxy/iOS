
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
    // (a new code scanned ends an earlier send still waiting on its mint check: its answer pays nothing, review of b32/ext2-qrpay R1)
    this.qrpLetGo();
    if (this.offlineNow && this.offlineNow()) { this.offlineNo('Paying a Foxy Card'); return false; }
    this.setState(p => ({
      screen: 'amount', stack: p.stack.concat([p.screen]), flow: 'send',
      recipient: String(text || '').trim(), recipientKind: 'qrcard', recipientName: '',
      asset: '', network: '', amount: '', unit: 'USD', ctSearch: false,
      wallet: '', walletAuto: false, walletTapped: false, feeQ: null, qrpBusy: false, qrpErr: '',
    }));
    /* (a crossing made for another code is that payment's, never this one's; the same code scanned again after CANCEL pays from what
     * crossed for it, and crosses no second time) */
    if (this._qrpCrossed && this._qrpCrossed.text !== String(text || '').trim()) this._qrpCrossed = null;
    // (the road to the mint warmed with a spare held, so the deposit's swap, made by sendToken, goes on a circuit already up)
    if (this.warmRoad) this.warmRoad({ hold: true });
    return true;
  }

  /* NEXT on SET AMOUNT: in the balance the keypad is in (cents for dollars), and on to the confirmation. */
  qrpNext() {
    const usd = !!(this.usdKeypad && this.usdKeypad());
    const amount = usd ? this.centsTyped() : this.wantedSats();
    if (!(amount > 0)) { this.toast('Type an amount first.', true); return; }
    /* (an earlier payment to a card still going, its money moving on the person's yes: this one shows SENDING… until that one is over,
     * whose end clears it, never a SEND that does nothing, review of b32/ext2-qrpay R5) */
    const going = !!(this._qrpSending && this._qrpPaying);
    this.setState(p => ({ screen: 'qrpConfirm', stack: p.stack.concat([p.screen]), qrpAmount: amount, qrpUnit: usd ? 'usd' : 'sat', qrpBusy: going, qrpErr: '' }));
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
    // the card's mint by its host, never a name: a code can name any https host as the card's mint (review of qr/app-pay, finding 9)
    const at = read ? read.mint.replace(/^https:\/\//, '') : '';
    const known = !read || !W.mintUsedBefore || !!W.mintUsedBefore(read.mint);
    const fee = q && q.here ? Math.max(0, (q.total - amount) + (Number(q.fee) || 0)) : 0;
    const fig = (n) => (unit === 'usd' ? this.unitFigure(n, 'usd') : this.money(n).main);
    const back = { label: 'CANCEL', go: () => { this.qrpLetGo(); this.setState({ screen: 'home', stack: [], qrpBusy: false, qrpErr: '' }); } };
    const rows = [this.cfRow('TO', 'FOXY CARD'), this.cfRow('MINT', String(at).toUpperCase(), { half: true })];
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
      rows: rows, secondary: back, warn: known ? undefined : 'You have never used this mint.',
      cta: s.qrpBusy ? 'SENDING…' : 'SEND TO THIS FOXY CARD', ctaTone: 'go', ctaBusy: !!s.qrpBusy,
      go: () => { if (!this.state.qrpBusy) this.qrpSend(); },
    });
  }

  /* The X, CANCEL or back off the confirmation while its send waits on the card's mint (outside review of Build 32, M3): that send is
   * let go. Its mint check, answering later, finds the generation moved on and pays nothing, opens no crossing's sheet. Once the
   * money is going (`_qrpPaying`) it is not stopped, and the next send still waits for it. */
  qrpLetGo() {
    this._qrpGen = (this._qrpGen || 0) + 1;
    if (!this._qrpPaying) this._qrpSending = false;
  }

  /* SEND TO THIS FOXY CARD: the card's mint asked first (`qrPayMintCheck`: its locks, its keysets, the unit), then made here (and, from
   * another mint, crossed by Lightning first), the note posted over Tor. A crossing is made once for a payment: TRY AGAIN after it goes
   * back to the card's mint and pays from what crossed (`_qrpCrossed`), never crosses again. */
  qrpSend() {
    const W = window.FoxyWallet;
    const s = this.state;
    /* One send at a time, from this moment (outside review of Build 31, H6b): `qrpBusy` was set only once the mint check had answered
     * (up to 25 s across mints), so a second tap started a second check and a second crossing's fee sheet. */
    if (!W || !W.qrPay || s.qrpBusy || this._qrpSending) return;
    const text = String(s.recipient || '');
    const unit = s.qrpUnit === 'usd' ? 'usd' : 'sat';
    const amount = Math.round(Number(s.qrpAmount) || 0);
    const q = this.qrpQuoteNow();
    if (!q) return;
    this._qrpSending = true;
    this.setState({ qrpBusy: true });
    const gen = this._qrpGen = (this._qrpGen || 0) + 1;
    // (this send let go by the X, CANCEL or back, `qrpLetGo`: whatever answers later is no longer the person's)
    const gone = () => gen !== this._qrpGen;
    /* Let go only by a deliberate exit, which moves the generation (`qrpLetGo`: X, CANCEL, back, a deep link, a new code scanned), or
     * where the confirmation now shows another code, amount or unit (review of b32/ext2-qrpay R1). Never by the screen alone: an incoming
     * payment's RECEIVED over the confirmation is not the person leaving it, and the send they asked for goes on (R2). */
    const other = () => String(this.state.recipient || '') !== text || Math.round(Number(this.state.qrpAmount) || 0) !== amount
      || (this.state.qrpUnit === 'usd' ? 'usd' : 'sat') !== unit;
    /* (the send over, whichever way: the next may start. A send let go before its money moved was released by `qrpLetGo` and has no
     * say over a newer one; one let go after keeps the hold to its end.) */
    let paying = false;
    const release = () => { if (gone() && !paying) return; this._qrpSending = false; if (this.state.qrpBusy) this.setState({ qrpBusy: false }); };
    /* (not paid because it was let go: quietly where the person left it; where the confirmation changed under it with no exit, said, so
     * no one is left thinking the card was paid, R2) */
    const stale = () => {
      if (gone()) return true;
      if (!other()) return false;
      release();
      this.toast('Nothing was sent, and nothing was moved.', true);
      return true;
    };
    const LET_GO = {};
    const key = text + '|' + amount + '|' + unit;
    const pay = () => {
      paying = true;
      this._qrpPaying = true;
      this.setState({ qrpBusy: true, qrpErr: '' });
      this.showMelt('Sending to the Foxy Card…');
      // (a throw from the wallet in this turn is a refusal too, and never leaves the flags set, R4)
      return Promise.resolve().then(() => W.qrPay(text, amount, { unit: unit })).finally(() => { this._qrpPaying = false; }).then((r) => {
        this.hideMelt();
        this._qrpSending = false;
        this.setState({ qrpBusy: false, qrpErr: '' });
        if (this._qrpCrossed && this._qrpCrossed.text === text) this._qrpCrossed = null;
        this._seenTx = this._seenTx || {};
        ((r && r.hashes) || (r && r.hash ? [r.hash] : [])).forEach((h) => { this._seenTx[h] = true; });
        this.loadHistory();
        const sent = Math.round(Number(r && r.amount) || amount);
        this.announcePayment({ dir: 'out', sats: unit === 'sat' ? sent : 0, unit: unit, amount: sent, hash: (r && r.hash) || 'qrp-' + Date.now(), to: 'Foxy Card', force: true });
        // (a payment of several parts of which a later one did not go: what went is said above, and why the rest did not)
        if (r && r.partial) this.toast(W.reason ? W.reason(r.error) : String((r.error && r.error.message) || r.error), true);
        else if (r && !(r.posted > 0)) this.toast('The card hears of it once a relay will take it.', true);
      });
    };
    const failed = (e) => {
      // (a send let go before it paid: nothing to say, on a screen the person has left)
      if (gone() && !paying) return;
      if (paying) this._qrpPaying = false;
      this.hideMelt();
      this._qrpSending = false;
      const why = W.reason ? W.reason(e) : String((e && e.message) || e);
      /* (a send the person left, or whose confirmation now shows another code: its reason said apart, never on that confirmation with
       * TRY AGAIN, which would send the new code, re-review of b32/ext2-qrpay N1) */
      if (gone() || other()) { this.setState({ qrpBusy: false }); this.toast(why, true); return; }
      this.setState({ qrpBusy: false, qrpErr: why });
    };
    // (with the amount: across mints, the check says what must land there, by that mint's own fee, `need`: H6)
    const checked = W.qrPayMintCheck ? Promise.resolve().then(() => W.qrPayMintCheck(text, unit, amount)) : Promise.resolve(null);
    if (q.here) { checked.then(() => (stale() ? release() : pay())).catch(failed); return; }
    const mine = String(W.mintUrl || '').replace(/\/+$/, '');
    const theirs = q.mint;
    /* crossed already for this code (this payment, or the same code scanned again after CANCEL) and enough for this one: back to the
     * card's mint, and paid from what crossed there */
    const need0 = Math.max(1, Math.round(Number(q.total) || amount));
    const c0 = this._qrpCrossed;
    const crossed = c0 && c0.text === text && c0.unit === unit && c0.mint === theirs && Number(c0.need) >= need0 ? c0 : null;
    if (crossed) {
      console.log('[foxy] card code: the sats crossed already for this payment; paid from ' + theirs + ', not crossed again');
      if (!this._crossCameFrom) this._crossCameFrom = crossed.home;
      let going;
      try { going = W.connect(theirs, null, null, { remember: false }); } catch (e0) { going = Promise.reject(e0); }
      going.then(() => (stale() ? release() : pay())).then(() => { if (this.crossComeHome) this.crossComeHome(); }, (e) => { if (this.crossComeHome) this.crossComeHome(); failed(e); });
      return;
    }
    // another mint: the sats cross by Lightning first, on the crossing's own confirmation, and the phone comes home after
    if (unit !== 'sat' || !W.transferQuote || !this.crossMove) { failed(new Error('This card’s mint is not yours. Send it sats.')); return; }
    checked.then((chk) => {
      // (let go while the card's mint was asked: no crossing's sheet, over home or anywhere)
      if (stale()) { release(); return null; }
      /* What must land at the card's mint: its own fee for each part's reserve and swap (`need`, H6), never less than this phone's
       * figure. Priced with no fee, a payment of several parts ran short there and its last part was not sent. */
      const need = Math.max(1, Math.round(Number(q.total) || amount), Math.round(Number(chk && chk.need) || 0));
      // (let go while the fee is worked out: no crossing's sheet when it lands, R3)
      const quoting = Promise.resolve(W.transferQuote(mine, need, { to: theirs, land: true })).then((p) => { if (gone()) throw LET_GO; return p; });
      quoting.catch(() => {});
      return this.crossMintCard(quoting, theirs, mine).then((yes) => {
        if (!yes) { release(); return null; }
        // (said yes to: the sats are moving, and a later X no longer frees the next send until this one is over)
        paying = true;
        this._qrpPaying = true;
        return quoting.then((plan) => this.crossMove(plan, theirs, mine)).then(() => {
          this._qrpCrossed = { key: key, text: text, unit: unit, need: need, mint: theirs, home: mine };
          this.setState({ crossBusy: false, crossQ: null });
          return pay().then(() => { if (this.crossComeHome) this.crossComeHome(); }, (e) => { if (this.crossComeHome) this.crossComeHome(); throw e; });
        });
      }).catch((e) => {
        this._qrpPaying = false;
        if (e === LET_GO) { release(); return; }
        if (this.crossFailed && !this._qrpCrossed && String(W.mintUrl || '').replace(/\/+$/, '') !== theirs) { release(); this.crossFailed(e, mine); return; }
        failed(e);
      });
    }, failed);
  }
