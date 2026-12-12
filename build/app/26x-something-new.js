  /* ---- SOMETHING NEW (Build 34; 08s-something-new.js, Foxy/Notify, docs/NOTIFICATIONS.md) ----
   *
   * A switch in SETTINGS, off by default, with its one line of what it costs under it. The first home screen after install
   * (or after the update to Build 34) shows iOS's own question by itself, once, with nothing of Foxy's before it: past the
   * opening screen and its PROCEED, past the lock, with no card, sheet or menu up and nothing moving money; a yes turns it
   * on, anything else leaves it off and it is never asked by itself again (the keeper, 2026-12-10). The switch turned on
   * later asks iOS if it never was, and where iOS was told no it says how to allow it in iOS's Settings. */

  newRow(icon, sw) {
    const W = window.FoxyWallet;
    if (!W || !W.newView) return [];
    // (the merge: a wallet that answers nothing, a stand-in or a page before its wallet, shows no row)
    const v = W.newView() || {};
    if (!v.phone) return [];
    /* (the keeper, 2026-12-12) Android's check runs on the phone alone (no Apple, no push server): its line says only that.
     * The platform as the page learns it elsewhere (26f-flashcard.js): what the phone says, else its user agent. */
    const said = String(/** @type {any} */ (window).FoxyPlatform || '').toLowerCase();
    const android = said ? said === 'android' : /Android/.test(String((window.navigator && window.navigator.userAgent) || ''));
    return [Object.assign({
      label: 'SOMETHING NEW', path: icon,
      note: android ? 'Foxy checks your mints every 6 hours and tells you if something arrived.'
        : 'Foxy checks your mints every 6 hours and tells you if something arrived. Apple and our server only learn that this is on.',
      tap: () => this.newToggle(),
    }, sw(!!v.on))];
  }

  newPaint() { this.setState({ menuTick: (this.state.menuTick || 0) + 1 }); }

  // the switch: off at once; on asks iOS if it never was, and a no from iOS's Settings is said with the way there
  newToggle() {
    const W = window.FoxyWallet;
    if (!W || !W.newView || this._newBusy) return;
    if ((W.newView() || {}).on) {
      Promise.resolve(W.newTurnOff()).catch(() => {}).then(() => this.newPaint());
      this.newPaint();
      return;
    }
    this._newBusy = true;
    Promise.resolve(W.newTurnOn()).then((st) => {
      this._newBusy = false;
      this.newPaint();
      if (st === 'on') return;
      this.blockedCard('newRefused', {
        tone: 'warn', title: 'NOTIFICATIONS ARE OFF',
        reason: 'Foxy is not allowed to notify you. Turn notifications on for Foxy in Settings, then try again.',
        retry: 'OPEN SETTINGS', go: () => { if (W.openSettings) W.openSettings(); },
        shut: { label: 'NOT NOW' },
      });
    }).catch((e) => {
      this._newBusy = false;
      this.newPaint();
      this.toast(W.reason ? W.reason(e) : String((e && e.message) || e), true);
    });
  }

  /* After every update (19-update-keypad-balance.js `componentDidUpdate`): the one ask by itself, when the home screen is
   * really in front and free. Asked once in the page's life at most; the wallet marks it asked before iOS is asked. */
  newMaybeAsk() {
    const W = window.FoxyWallet;
    if (this._newAsked || !W || !W.newFirstAsk || !W.newView) return;
    if (!this.newAskFree()) return;
    if (!(W.newView() || {}).phone) return;
    this._newAsked = true;
    // a turn-off owed to the phone first, and the page's switch made the phone's; then the ask, if it was never made, and only
    // if the screen is still free right before iOS's sheet (review L3): a tap or money step begun meanwhile waits it out
    Promise.resolve(W.newSettle ? W.newSettle() : null).catch(() => null)
      .then(() => W.newFirstAsk({ still: () => this.newAskFree() }))
      .then((st) => {
        if (st === 'later') { this._newAsked = false; return; }
        if (st === 'on' || st === 'off') this.newPaint();
      })
      .catch(() => {});
  }

  // the home screen really in front and free: no gate, lock, card, sheet, menu or till, and nothing moving money
  newAskFree() {
    if (this.state.screen !== 'home') return false;
    const G = window.FoxyGate;
    if (G && G.visible && G.visible()) return false;
    if (!this.state.walletLive || this._pinLocked || this._putAway || this._blockedEl || this.state.open0 || this.state.till) return false;
    // never over a money step: nothing moving money, no tap or card sheet (26x-report-replies.js `rpReplyQuiet`)
    if (this.rpReplyQuiet && !this.rpReplyQuiet()) return false;
    return true;
  }
