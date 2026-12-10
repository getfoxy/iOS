  /* ---- BETA REPORTS (08j-beta.js, Foxy/Debug/BetaReports.swift, docs/BETA-REPORTS.md) ----
   *
   * Only in a beta build (TestFlight, or Xcode): the phone says which, and a build from the App Store shows none of this.
   * Told on the opening screen of the first launch (foxy-tor-gate.js, `showWarning`), whose middle paragraph says what
   * is sent; its PROCEED is what tells the phone the notice was seen, and before that the phone keeps and sends nothing.
   * There is no card of its own any more (the keeper, 2026-11-19). In SETTINGS, SHARE BETA REPORTS is the switch (off
   * deletes everything waiting at once) and BETA REPORTS opens the LOGS screen on what is waiting, every word of it, with
   * DELETE. */

  /* Once a launch, past the lock: the phone's answer, for the menu's rows. It never marks the notice seen: only the
   * opening screen's PROCEED, and the switch, do that. */
  betaNoticeMaybe() {
    const W = window.FoxyWallet;
    if (!W || !W.betaReports || this._betaAsked) return;
    this._betaAsked = true;
    Promise.resolve(W.betaReports('state')).then((v) => this.betaKeep(v)).catch(() => {});
  }

  betaKeep(v) {
    this._beta = v || null;
    this.setState({ menuTick: (this.state.menuTick || 0) + 1 });
  }

  betaSet(op, said, code) {
    const W = window.FoxyWallet;
    if (!W || !W.betaReports) return Promise.resolve(null);
    return Promise.resolve(code === undefined ? W.betaReports(op) : W.betaReports(op, code)).then((v) => {
      this.betaKeep(v);
      if (said) this.toast(said);
      if (this.state.screen === 'fieldLog' && this.state.flView === 'beta') this.betaShow(v);
      return v;
    });
  }

  /* Whether beta reports are being kept and sent: the switch on, and the notice seen. A phone whose "seen" never
   * arrived keeps and sends nothing (BetaReports.swift), so its switch is not shown on. */
  betaSharing() {
    return !!(this._beta && this._beta.on && this._beta.seen);
  }

  // SHARE BETA REPORTS, in SETTINGS: off at once, and everything waiting with it
  betaToggle() {
    const on = this.betaSharing();
    if (on) this.betaSet('off', 'Beta reports are off. Everything waiting was deleted.');
    else this.betaSet('on', 'Beta reports are on.');
  }

  /* (Build 33) TESTER CODE and PAIR CODE, in SETTINGS while beta reports are on. A tester the Foxy team works with types a short code
   * the team gave them (4 to 8 digits, on the PIN pad): every step kept from then on carries it and the exact minute, so the team can
   * find that tester's steps. PAIR CODE is the same code typed on two phones for a test between them. Off forgets the code. Nothing is
   * made up by the app: with no code typed, the reports are as before. */
  betaCode(which) {
    return String((this._beta && this._beta[which]) || '');
  }

  betaCodeToggle(which) {
    const W = window.FoxyWallet;
    if (!W || !W.betaReports) return;
    const tester = which === 'tester';
    if (this.betaCode(which)) {
      this.betaSet(which, tester ? 'Tester code removed.' : 'Pair code removed.', '');
      return;
    }
    this.pinOverlay({
      title: tester ? 'TESTER CODE' : 'PAIR CODE',
      subtitle: tester ? 'Only if the Foxy team gave you one. Your beta reports then carry the exact minute.'
        : 'Type the same code on both phones for a test with two phones.',
      cta: 'SAVE',
      onCancel: () => {},
      onSubmit: (code, warn) => {
        this.betaSet(which, tester ? 'Tester code saved.' : 'Pair code saved.', String(code)).then((v) => {
          if (v && String(v[which] || '') === String(code)) this.pinDismiss();
          else warn('4 to 8 digits');
        }, () => warn('4 to 8 digits'));
      },
    });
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
