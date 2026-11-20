  /* ---- BETA REPORTS (08j-beta.js, Foxy/Debug/BetaReports.swift, docs/BETA-REPORTS.md) ----
   *
   * Only in a beta build (TestFlight, or Xcode): the phone says which, and a build from the App Store shows none of this.
   * Told once, at the first launch past the lock (`betaNoticeMaybe`), before anything is kept: OK keeps it on, TURN OFF
   * turns it off. In SETTINGS, SHARE BETA REPORTS is the switch (off deletes everything waiting at once) and BETA REPORTS
   * opens the LOGS screen on what is waiting, every word of it, with DELETE. */

  BETA_NOTICE = 'While Foxy is in testing, it sends us how long its steps take and whether they worked, so we can fix '
    + 'what’s slow or broken. Never an amount, an address, a key, a name or anything you type. It does send the build, '
    + 'your iOS version, your phone’s model and your network type. Reports go over Tor, 1 to 6 hours late, with a tag '
    + 'that changes every week. We delete them after 90 days and keep only totals. See what’s waiting, or turn this '
    + 'off, in MENU under SETTINGS.';

  /* Once a launch, past the lock: the phone's answer for the menu, and the notice if it has never been shown. */
  betaNoticeMaybe() {
    const W = window.FoxyWallet;
    if (!W || !W.betaReports || this._betaAsked) return;
    this._betaAsked = true;
    Promise.resolve(W.betaReports('state')).then((v) => {
      this.betaKeep(v);
      if (v && v.beta && !v.seen) this.betaNoticeCard();
    }).catch(() => {});
  }

  betaNoticeCard() {
    this.blockedCard('betaNotice', {
      tone: 'ask', title: 'BETA REPORTS', reason: this.BETA_NOTICE,
      retry: 'OK', go: () => this.betaSet('seen'),
      shut: { label: 'TURN OFF', tap: () => this.betaSet('off', 'Beta reports are off.') },
    });
  }

  betaKeep(v) {
    this._beta = v || null;
    this.setState({ menuTick: (this.state.menuTick || 0) + 1 });
  }

  betaSet(op, said) {
    const W = window.FoxyWallet;
    if (!W || !W.betaReports) return Promise.resolve(null);
    return Promise.resolve(W.betaReports(op)).then((v) => {
      this.betaKeep(v);
      if (said) this.toast(said);
      if (this.state.screen === 'fieldLog' && this.state.flView === 'beta') this.betaShow(v);
      return v;
    });
  }

  // SHARE BETA REPORTS, in SETTINGS: off at once, and everything waiting with it
  betaToggle() {
    const on = !!(this._beta && this._beta.on);
    if (on) this.betaSet('off', 'Beta reports are off. Everything waiting was deleted.');
    else this.betaSet('on', 'Beta reports are on.');
  }

  // BETA REPORTS, in SETTINGS: the LOGS screen, on what is waiting
  goBetaReports() {
    this.setState(p => ({
      screen: 'fieldLog', stack: p.stack.concat([p.screen]),
      flLines: null, flView: 'beta', flCopied: false,
    }));
    this.betaLoad();
  }

  betaLoad() {
    const W = window.FoxyWallet;
    if (!W || !W.betaReports) { this.betaShow(null); return; }
    Promise.resolve(W.betaReports('state')).then((v) => { this.betaKeep(v); this.betaShow(v); }, () => this.betaShow(null));
  }

  /* The screen's lines, newest first: each step word for word as it would go, and last of all (first sent) the line every
   * batch carries. */
  betaShow(v) {
    const waiting = (v && v.waiting) || [];
    const lines = waiting.map(w => ({ at: 0, hour: w.hour, text: w.text, bad: false })).reverse();
    if (v && v.envelope) lines.push({ at: 0, hour: 'batch', text: v.envelope, bad: false });
    this.setState({ flLines: lines });
  }

  betaNote() {
    const v = this._beta;
    return 'This is every word Foxy would send: each step, and the batch line with the build, the iOS version, the phone '
      + 'model and this week’s random tag. It goes over Tor only, hours after each step. Never amounts, addresses, '
      + 'keys, mints you added or anything you type.'
      + (v && v.addressed ? '' : ' Nothing has been sent yet: these stay on this phone until our server is ready.');
  }

  betaDeleteAsk() {
    this.blockedCard('betaDelete', {
      tone: 'ask', title: 'DELETE BETA REPORTS?',
      reason: 'Everything waiting is deleted from this phone. Beta reports stay on: turn them off in SETTINGS.',
      retry: 'DELETE', go: () => this.betaSet('clear', 'Deleted'),
      shut: { label: 'KEEP THEM' },
    });
  }
