  /* ---- BETA REPORTS (08j-diagnostics.js, Foxy/Debug/Diagnostics.swift, docs/DIAGNOSTICS.md) ----
   *
   * On every build, TestFlight and the App Store alike, and named Diagnostics on screen (the keeper, 2026-12-12: SHARE
   * DIAGNOSTICS, DIAGNOSTICS); the code keeps its beta names until Build 35.
   * Told on the opening screen of the first launch (foxy-tor-gate.js, `showWarning`), whose middle paragraph says what
   * is sent; its PROCEED is what tells the phone the notice was seen, and before that the phone keeps and sends nothing.
   * There is no card of its own any more (the keeper, 2026-11-19). In SETTINGS, SHARE BETA REPORTS is the switch (off
   * deletes everything waiting at once) and BETA REPORTS opens the LOGS screen on what is waiting, every word of it, with
   * DELETE. */

  /* Once a launch, past the lock: the phone's answer, for the menu's rows. It never marks the notice seen: only the
   * opening screen's PROCEED, and the switch, do that. */
  diagNoticeMaybe() {
    const W = window.FoxyWallet;
    if (!W || !W.diagReports || this._diagAsked) return;
    this._diagAsked = true;
    if (W.onDiag) W.onDiag((v) => this.diagKeep(v));
    Promise.resolve(W.diagReports('state')).then((v) => this.diagKeep(v)).catch(() => {});
  }

  diagRefresh() {
    const W = window.FoxyWallet;
    if (!W || !W.diagReports) return;
    Promise.resolve(W.diagReports('state')).then((v) => this.diagKeep(v)).catch(() => {});
  }

  diagKeep(v) {
    const next = v || null;
    const prev = this._diag || null;
    this._diag = next;
    if (!prev || !next || prev.beta !== next.beta || prev.on !== next.on || prev.seen !== next.seen || prev.count !== next.count) {
      this.setState({ menuTick: (this.state.menuTick || 0) + 1 });
    }
  }

  diagSet(op, said) {
    const W = window.FoxyWallet;
    if (!W || !W.diagReports) return Promise.resolve(null);
    return Promise.resolve(W.diagReports(op)).then((v) => {
      this.diagKeep(v);
      if (said) this.toast(said);
      if (this.state.screen === 'fieldLog' && this.state.flView === 'diag') this.diagShow(v);
      return v;
    });
  }

  /* Whether beta reports are being kept and sent: the switch on, and the notice seen. A phone whose "seen" never
   * arrived keeps and sends nothing (Diagnostics.swift), so its switch is not shown on. */
  diagSharing() {
    return !!(this._diag && this._diag.on && this._diag.seen);
  }

  // SHARE DIAGNOSTICS, in SETTINGS: off at once, and everything waiting with it
  diagToggle() {
    const on = this.diagSharing();
    if (on) this.diagSet('off', 'Diagnostics are off. Everything waiting was deleted.');
    else this.diagSet('on', 'Diagnostics are on.');
  }

  /* (the keeper, 2026-12-12) TESTER CODE and PAIR CODE are gone, their rows, their screen and MAKE A CODE with them: nothing of a
   * code is kept or sent (Diagnostics.swift wipes any an earlier build kept). */

  // BETA REPORTS, in SETTINGS: the LOGS screen, on what is waiting
  goDiagnostics() {
    this.setState(p => ({
      screen: 'fieldLog', stack: p.stack.concat([p.screen]),
      flLines: null, flView: 'diag', flCopied: false,
    }));
    this.diagLoad();
  }

  diagLoad() {
    const W = window.FoxyWallet;
    if (!W || !W.diagReports) { this.diagShow(null); return; }
    Promise.resolve(W.diagReports('state')).then((v) => { this.diagKeep(v); this.diagShow(v); }, () => this.diagShow(null));
  }

  /* The screen's lines, newest first: each step word for word as it would go, and last of all (first sent) the line every
   * batch carries. */
  diagShow(v) {
    const waiting = (v && v.waiting) || [];
    const lines = waiting.map(w => ({ at: 0, hour: w.hour, text: w.text, bad: false })).reverse();
    if (v && v.envelope) lines.push({ at: 0, hour: 'batch', text: v.envelope, bad: false });
    this.setState({ flLines: lines });
  }

  diagNote() {
    const v = this._diag;
    return 'This is every word Foxy would send: each step, and the batch line with the build, the iOS version, the phone '
      + 'model and this week’s random tag. It goes over Tor only, hours after each step. Never amounts, addresses, '
      + 'keys, mints you added or anything you type.'
      + (v && v.addressed ? '' : ' Nothing has been sent yet: these stay on this phone until our server is ready.');
  }

  diagDeleteAsk() {
    this.blockedCard('diagDelete', {
      tone: 'ask', title: 'DELETE DIAGNOSTICS?',
      reason: 'Everything waiting is deleted from this phone. Diagnostics stay on: turn them off in SETTINGS.',
      retry: 'DELETE', go: () => this.diagSet('clear', 'Deleted'),
      shut: { label: 'KEEP THEM' },
    });
  }
