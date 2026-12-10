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

  /* (Build 33) TESTER CODE and PAIR CODE, in SETTINGS while beta reports are on. A tester the Foxy team works with types the code
   * the team gave them: every step kept from then on carries it and the exact minute, so the team can find that tester's steps.
   * PAIR CODE puts two phones' steps side by side for a test between them: one phone makes it (MAKE A CODE), the other types it.
   * (Review M2) A code can never be a PIN: a letter (T or P), four characters and a check character, typed in a text field on a
   * screen of its own ('betaCode', the look of BANK ACCOUNT's username screen), never on the PIN pad, and never compared with the
   * PIN; the phone takes only a code of its kind (BetaReports.swift `setCode`), so a PIN typed there by habit is refused and never
   * kept. (Review L2) The phone forgets each code a week after it was saved, and the row says when. With no code, the reports
   * are as before. */
  betaCode(which) {
    return String((this._beta && this._beta[which]) || '');
  }

  // the row's switch: on opens the code's screen, off forgets the code at once
  betaCodeToggle(which) {
    const W = window.FoxyWallet;
    if (!W || !W.betaReports) return;
    if (this.betaCode(which)) {
      this.betaSet(which, which === 'tester' ? 'Tester code removed.' : 'Pair code removed.', '');
      return;
    }
    this.betaCodeOpen(which);
  }

  betaCodeOpen(which) {
    this.setState(p => ({ screen: 'betaCode', stack: p.screen === 'betaCode' ? p.stack : p.stack.concat([p.screen]),
                          bcWhich: which === 'pair' ? 'pair' : 'tester', bcDraft: '', bcSay: '', bcMade: '' }));
  }

  // as typed, in capitals, with the spaces and dashes a code is read out with taken out; never longer than a code could be
  betaCodeClean(v) {
    return String(v == null ? '' : v).toUpperCase().replace(/[\s\-\u2010-\u2015]/g, '').slice(0, 12);
  }

  betaCodeType(e) {
    this.setState({ bcDraft: this.betaCodeClean(e && e.target ? e.target.value : ''), bcSay: '' });
  }

  // off the code's screen, to the one under it
  betaCodeLeave() {
    this.setState(p => ({ screen: p.stack.length ? p.stack[p.stack.length - 1] : 'home', stack: p.stack.slice(0, -1),
                          bcDraft: '', bcSay: '', bcMade: '' }));
  }

  // SAVE: the phone keeps it only if it is a code of its kind; anything else is said, and nothing is kept
  betaCodeSave() {
    const s = this.state;
    if (s.screen !== 'betaCode') return;
    if (s.bcMade) { this.betaCodeLeave(); return; }
    const which = s.bcWhich === 'pair' ? 'pair' : 'tester';
    const code = this.betaCodeClean(s.bcDraft);
    if (!code) { this.setState({ bcSay: 'Type the code first.' }); return; }
    const bad = () => { if (this.state.screen === 'betaCode') this.setState({ bcSay: 'That is not a code. Check it and type it again.' }); };
    this.betaSet(which, null, code).then((v) => {
      if (!v || String(v[which] || '') !== code) { bad(); return; }
      this.toast(which === 'tester' ? 'Tester code saved.' : 'Pair code saved.');
      if (this.state.screen === 'betaCode') this.betaCodeLeave();
    }, bad);
  }

  // MAKE A CODE, on PAIR CODE's screen: this phone makes it, keeps it, and shows it for the other phone to type
  betaPairMake() {
    if (this.state.screen !== 'betaCode' || this.state.bcWhich !== 'pair') return;
    this.betaSet('pairMake', null).then((v) => {
      const made = String((v && v.pair) || '');
      if (made && this.state.screen === 'betaCode') this.setState({ bcMade: made, bcSay: '', bcDraft: '' });
    }, () => {});
  }

  // the row's line under its code: when the phone forgets it
  betaCodeLeft(which) {
    const d = Number(this._beta && this._beta[which + 'Days']) || 0;
    if (!this.betaCode(which) || d <= 0) return '';
    return d <= 1 ? 'forgotten within a day' : `forgotten in ${d} days`;
  }

  /** @param {RenderContext} c */
  renderBetaCode(c) {
    const { s, sc } = c;
    const on = sc === 'betaCode';
    const pair = on && s.bcWhich === 'pair';
    const made = on ? String(s.bcMade || '') : '';
    const typed = on && !!this.betaCodeClean(s.bcDraft);
    const lit = !!made || typed;
    const keep = Number(this._beta && this._beta.keepDays) || 7;
    return {
      isBetaCode: on,
      bcTitle: pair ? 'PAIR CODE' : 'TESTER CODE',
      bcQuestion: made ? 'Type this code on the other phone.'
        : pair ? 'Make a code on one phone, then type it on the other.'
        : 'Only if the Foxy team gave you one. Your beta reports then carry the exact minute.',
      bcTyping: on && !made,
      bcMadeShown: !!made,
      bcMade: made,
      bcDraft: on ? String(s.bcDraft || '') : '',
      onBcType: (e) => this.betaCodeType(e),
      bcSay: on ? String(s.bcSay || '') : '',
      bcNote: on ? `Foxy forgets it ${keep} days after it is saved.` : '',
      bcCta: made ? 'DONE' : 'SAVE',
      bcGo: () => this.betaCodeSave(),
      bcMakeShown: pair && !made,
      bcMake: () => this.betaPairMake(),
      // SAVE, as BANK ACCOUNT's: the accent once something is typed, grey until then
      bcActSh: lit ? 'inset 0 2px 0 rgba(255,255,255,.4),inset 0 -2px 0 rgba(0,0,0,.16),0 5px 12px rgba(var(--acc-rgb),.3)' : 'none',
      bcSh: lit ? 'inset 0 2px 0 rgba(255,255,255,.4),inset 0 -4px 0 rgba(0,0,0,.16),0 12px 24px rgba(var(--acc-rgb),.34)' : 'none',
      bcAnim: lit ? 'shineLoop 3.4s cubic-bezier(.32,0,.28,1) 3s infinite' : 'none',
      bcBg: lit ? 'var(--acc)' : 'rgba(var(--ink-rgb),.14)',
      bcInk: lit ? CTA_INK(s) : 'rgba(var(--ink-rgb),.4)',
    };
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
