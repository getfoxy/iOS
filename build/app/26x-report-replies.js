  /* ---- REPORT A PROBLEM: replies (Build 33; 08r-problem-reply.js, docs/PROBLEM-REPORTS.md "Replies") -----------------
   *
   * The team can answer a report. The phone asks for the answer by itself (`rpReplyKick`): at launch and at each return,
   * once the home screen is up, the lock is off, Tor is up and no money moves (`rpReplyQuiet`), at most once an hour
   * (the wallet keeps the hour), never on the launch's own path: the first ask waits RP_REPLY_FIRST_MS, and a phone
   * that is not ready asks again later, RP_REPLY_TRIES times at most. A payment started while it asks stops it before
   * the next case (`busy`).
   *
   * A reply shows on home's banner, FOXY REPLIED and the case code, until it is opened; in REPORT A PROBLEM's list of
   * cases (NEW REPLY, then REPLIED); and on the case itself (`rpOpenCase`), as plain text, as the team wrote it. */
  RP_REPLY_FIRST_MS = 15000;
  RP_REPLY_AGAIN_MS = 30000;
  RP_REPLY_TRIES = 20;

  // nothing moves money, and no tap or card is under way
  rpReplyQuiet() {
    const W = window.FoxyWallet;
    return !((this.moneyBusy && this.moneyBusy()) || this._tapTalking || this.state.tapArmed || (W && W.cardSheetUp && W.cardSheetUp()));
  }

  // home is up (past the lock and the launch screen), Tor is up, and nothing moves money
  rpReplyReady() {
    const W = window.FoxyWallet;
    const G = window.FoxyGate;
    const p = W && W.privacy ? W.privacy() : null;
    return !!this.state.walletLive && !this._pinLocked && !(G && G.visible && G.visible())
      && !!p && p.tor === 'up' && p.network !== 'none' && !p.offline && this.rpReplyQuiet();
  }

  /* Ask, once the phone is ready: `first` waits RP_REPLY_FIRST_MS (launch and return), then every RP_REPLY_AGAIN_MS
   * until it is ready or RP_REPLY_TRIES have gone. One timer at a time; none with no case kept. */
  rpReplyKick(first, tries) {
    clearTimeout(this._rpReplyT);
    this._rpReplyT = null;
    const W = window.FoxyWallet;
    if (!W || !W.problemReplyCheck || !W.problemCases) return;
    const n = tries || 0;
    const rpReplyLater = (ms) => { if (n < this.RP_REPLY_TRIES) this._rpReplyT = setTimeout(() => this.rpReplyKick(false, n + 1), ms); };
    if (first) { rpReplyLater(this.RP_REPLY_FIRST_MS); return; }
    if (!(W.problemCases() || []).length) return;
    if (!this.rpReplyReady()) { rpReplyLater(this.RP_REPLY_AGAIN_MS); return; }
    Promise.resolve(W.problemReplyCheck({ busy: () => !this.rpReplyQuiet() })).then((r) => {
      if (r && r.found) this.rpRepliesChanged();
      if (r && r.skipped === 'busy') rpReplyLater(this.RP_REPLY_AGAIN_MS);
    }, () => {});
  }

  rpRepliesChanged() {
    this._rpUnseen = null;
    this.setState({ rpReplies: (this.state.rpReplies || 0) + 1 });
  }

  // the newest case with a reply not yet opened, or null (read again only when a reply arrives or is opened)
  rpUnseen() {
    if (this._rpUnseen !== undefined && this._rpUnseen !== null && this._rpUnseenAt === this.state.rpReplies) return this._rpUnseen || null;
    const W = window.FoxyWallet;
    const list = (W && W.problemCases) ? (W.problemCases() || []) : [];
    const hit = list.slice().reverse().find((c) => c && c.r && c.n) || null;
    this._rpUnseen = hit || false;
    this._rpUnseenAt = this.state.rpReplies;
    return hit;
  }

  /* One case: from the list (back returns to it) or from home's banner (back goes home). Opening it marks its reply read. */
  rpOpenCase(code, fromList) {
    const W = window.FoxyWallet;
    const c = ((W && W.problemCases && W.problemCases()) || []).find((x) => x && x.c === code);
    if (!c) return;
    if (c.r && c.n && W.problemReplySeen) { W.problemReplySeen(code); this._rpUnseen = null; }
    const rp = { view: 'case', caseCode: code, caseFromList: !!fromList, busy: false };
    if (fromList && this.state.screen === 'reportProblem') {
      this.setState(p => ({ rp: Object.assign({}, this.rpNow(), p.rp || {}, rp), rpReplies: (p.rpReplies || 0) + 1 }));
      return;
    }
    this._rpGen = (this._rpGen || 0) + 1;
    this.setState(p => ({ screen: 'reportProblem', stack: p.stack.concat([p.screen]), rp, rpReplies: (p.rpReplies || 0) + 1 }));
  }

  /** @param {RenderContext} c */
  renderReportReplies(c) {
    const { sc } = c;
    const r = this.rpNow();
    const on = sc === 'reportProblem' && r.view === 'case';
    const W = window.FoxyWallet;
    const cs = on ? (((W && W.problemCases && W.problemCases()) || []).find((x) => x && x.c === r.caseCode) || null) : null;
    const unseen = sc === 'home' ? this.rpUnseen() : null;
    return {
      rpCaseShown: on,
      rpCaseCode: cs ? String(cs.c) : '',
      rpCaseDate: cs ? new Date(cs.t * 1000).toISOString().slice(0, 10) : '',
      rpReplyShown: !!(cs && cs.r),
      rpReplyHead: 'FOXY REPLIED',
      rpReplyDate: cs && cs.r ? String(cs.rd || '') : '',
      // as the team wrote it: drawn as text, never as markup, and not run through the translator (foxy-render.js RAW_BINDINGS)
      rpReplyText: cs && cs.r ? String(cs.r) : '',
      rpNoReplyShown: !!(cs && !cs.r),
      rpNoReply: 'No reply yet. Foxy looks for one when you open the app.',
      // home's banner
      rpReplyBannerShown: !!unseen,
      rpReplyBanner: 'FOXY REPLIED',
      rpReplyBannerCode: unseen ? String(unseen.c) : '',
      rpReplyBannerTap: () => { if (unseen) this.rpOpenCase(String(unseen.c), false); },
    };
  }
