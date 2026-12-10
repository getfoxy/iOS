  /* ---- REPORT A PROBLEM (Build 33; 08q-problem.js, docs/PROBLEM-REPORTS.md) ------------------------------------------
   *
   * Three views on one screen (`reportProblem`):
   *   write    a few words (optional), what the report is about (a payment, or FIND LOST MONEY's answers), SEE WHAT'S
   *            SENT, and the case codes of reports already sent, with their dates
   *   preview  WHAT'S SENT: the exact text that will go, every byte of it (`FoxyWallet.problemBuild`), what was left out
   *            and why, and SEND. Nothing leaves before SEND, and SEND sends that same text (`problemSend` refuses any
   *            other)
   *   sent     the case code, kept on this phone with its date
   *   case     one case: its code and date, and the team's reply once there is one (26x-report-replies.js)
   *
   * Opened from MENU's HELP section, from a payment's detail (REPORT A PROBLEM), and from FIND LOST MONEY through
   * `openReportProblem({ path, answers, pasted, historyRowId })`, the one call that screen makes. The person's words are
   * held to the help chat's own rule first (`hcRefuse`: recovery words, a token, a key or an invoice is never shown or
   * sent). Replies: 26x-report-replies.js. */
  // the refusal, as a return value so tools/i18n/extract.js finds it and every language has it (review L1)
  rpRefused() {
    return "That looks like recovery words, a key or money. It was not added. Never share your words, keys or tokens with anyone, us included.";
  }

  rpNow() {
    return Object.assign({ view: 'write', draft: '', from: 'menu', path: [], answers: {}, pasted: null, historyRowId: '',
      body: '', code: '', bytes: 0, notes: [], busy: false }, this.state.rp || {});
  }

  rpSet(patch) {
    this.setState(p => ({ rp: Object.assign({}, this.rpNow(), p.rp || {}, patch) }));
  }

  /* The one call FIND LOST MONEY makes: the report prefilled with its path, the person's answers, what was pasted (sent
   * as references only, 08q-problem.js `problemPasted`) and the payment it was about. */
  openReportProblem(o) {
    const g = o && typeof o === 'object' ? o : {};
    const rowId = typeof g.historyRowId === 'string' ? g.historyRowId : '';
    const from = g.from === 'payment' || g.from === 'menu' ? g.from : (Array.isArray(g.path) || g.answers || g.pasted) ? 'findlost' : rowId ? 'payment' : 'menu';
    this._rpGen = (this._rpGen || 0) + 1;
    // the case code's proof of work starts now, while the person writes (08q-problem.js `problemPrepare`)
    try { if (window.FoxyWallet && window.FoxyWallet.problemPrepare) window.FoxyWallet.problemPrepare(); } catch (e) { /* made at SEE WHAT'S SENT */ }
    this.setState(p => ({
      screen: 'reportProblem', stack: p.stack.concat([p.screen]),
      rp: { view: 'write', draft: '', from, path: Array.isArray(g.path) ? g.path.slice() : [],
        answers: g.answers && typeof g.answers === 'object' ? Object.assign({}, g.answers) : {},
        pasted: g.pasted == null ? null : g.pasted, historyRowId: rowId, body: '', code: '', bytes: 0, notes: [], busy: false },
    }));
  }

  // from a payment's detail
  rpFromTx() {
    const t = this.state.tx;
    this.openReportProblem({ from: 'payment', historyRowId: t && typeof t.hash === 'string' ? t.hash : '' });
  }

  /* SEE WHAT'S SENT: the bundle made once, from its allowlists, and shown as it is. */
  rpPreview() {
    const r = this.rpNow();
    if (r.busy) return;
    const W = window.FoxyWallet;
    if (!W || !W.problemBuild) { this.toast('That is not in this build.', true); return; }
    if (this.hcRefuse && this.hcRefuse(r.draft)) { this.toast(this.rpRefused(), true); return; }
    const gen = this._rpGen = (this._rpGen || 0) + 1;
    this.rpSet({ busy: true });
    Promise.resolve(W.problemBuild({ text: r.draft, from: r.from, path: r.path, answers: r.answers, pasted: r.pasted,
      historyRowId: r.historyRowId })).then((b) => {
      if (gen !== this._rpGen || this.state.screen !== 'reportProblem') return;
      this.rpSet({ view: 'preview', body: b.body, code: b.code, bytes: b.bytes, notes: b.notes || [], busy: false });
    }, (e) => {
      if (gen !== this._rpGen) return;
      this.rpSet({ busy: false });
      this.toast((W.reason ? W.reason(e) : String((e && e.message) || e)), true);
    });
  }

  /* SEND: the text shown, and nothing else. */
  rpSend() {
    const r = this.rpNow();
    if (r.busy || r.view !== 'preview' || !r.body) return;
    const W = window.FoxyWallet;
    const gen = this._rpGen = (this._rpGen || 0) + 1;
    this.rpSet({ busy: true });
    Promise.resolve(W.problemSend(r.body)).then((got) => {
      if (gen !== this._rpGen) return;
      this.rpSet({ view: 'sent', code: (got && got.code) || r.code, body: '', busy: false });
    }, (e) => {
      if (gen !== this._rpGen) return;
      this.rpSet({ busy: false });
      this.toast("Couldn't send the report. " + (W.reason ? W.reason(e) : String((e && e.message) || e)), true);
    });
  }

  /* Back: WHAT'S SENT goes back to the words (the report made again at the next SEE WHAT'S SENT, with a new case code);
   * from the words or the case code, out (the screen's own back button, `rpBack`). */
  rpBackStep() {
    if (this.state.screen !== 'reportProblem') return false;
    const r = this.rpNow();
    if (r.view === 'preview') {
      this._rpGen = (this._rpGen || 0) + 1;
      try { if (window.FoxyWallet && window.FoxyWallet.problemPrepare) window.FoxyWallet.problemPrepare(); } catch (e) { /* made again later */ }
      this.rpSet({ view: 'write', body: '', busy: false });
      return true;
    }
    // a case opened from the list goes back to the list; one opened from home's banner, out
    if (r.view === 'case' && r.caseFromList) {
      this.rpSet({ view: 'write', caseCode: '', caseFromList: false });
      return true;
    }
    this._rpGen = (this._rpGen || 0) + 1;
    return false;
  }

  rpCaseList() {
    const W = window.FoxyWallet;
    const list = (W && W.problemCases) ? (W.problemCases() || []) : [];
    // each opens its case, and says when the team replied (26x-report-replies.js)
    return list.slice().reverse().map((c, i) => ({ key: 'rp' + i, code: String(c.c), date: new Date(c.t * 1000).toISOString().slice(0, 10),
      mark: c.r ? (c.n ? 'NEW REPLY' : 'REPLIED') : '', open: () => this.rpOpenCase(String(c.c), true) }));
  }

  // what the report is about, in one line: a payment's date, direction and amount, or FIND LOST MONEY
  rpAboutLine(r) {
    if (r.historyRowId) {
      const rows = this.state.history || [];
      const t = (this.state.tx && this.state.tx.hash === r.historyRowId) ? this.state.tx
        : rows.find(x => x && x.hash === r.historyRowId);
      if (!t) return r.historyRowId ? 'A payment from your history.' : '';
      const at = Number(t.at) > 1e11 ? Number(t.at) : Number(t.at) * 1000;
      const when = at ? new Date(at).toISOString().slice(0, 16).replace('T', ' ') : '';
      const unit = typeof t.unit === 'string' && t.unit ? t.unit : 'sat';
      const amt = Math.abs(Math.round(Number(unit === 'sat' ? t.sats : (t.amount != null ? t.amount : t.sats)) || 0));
      return [when, (t.dir === 'in' ? '+' : '−') + amt.toLocaleString('en-US') + ' ' + unit].filter(Boolean).join(' · ');
    }
    if (r.from === 'findlost') return 'Your answers from FIND LOST MONEY are added.';
    return '';
  }

  rpNoteText(n) {
    switch (n) {
      case 'journal.none': return 'Your money journal is not in this build, so it is not added.';
      case 'journal.cut': return 'Your money journal was too long: the entries nearest the payment are added.';
      case 'payment.none': return 'That payment is no longer in your history, so it is not added.';
      case 'text.cut': return 'Your words were cut to 600 letters.';
      case 'removed': return 'Something that looked like a key, a token or a quote was left out.';
      case 'pasted.hex': return 'What you pasted is not one of your payments, so it is not sent. It could be a key.';
      default: return '';
    }
  }

  /** @param {RenderContext} c */
  renderReportProblem(c) {
    const { sc } = c;
    const on = sc === 'reportProblem';
    const r = this.rpNow();
    const about = on && r.view === 'write' ? this.rpAboutLine(r) : '';
    const cases = on && r.view === 'write' ? this.rpCaseList() : [];
    const tx = sc === 'txDetail' ? this.state.tx : null;
    return {
      isReportProblem: on,
      rpView: r.view,
      rpTitle: r.view === 'preview' ? "WHAT'S SENT" : r.view === 'sent' ? 'REPORT SENT' : r.view === 'case' ? 'YOUR REPORT' : 'REPORT A PROBLEM',
      rpSub: r.view === 'preview'
        ? 'This is every word that will be sent, over Tor. Never your recovery words, keys, ecash, balance or contacts.'
        : r.view === 'sent' || r.view === 'case' ? 'Keep this code. It is how we find your report.'
        : 'Tell us what went wrong. A few words are enough. You see everything before it is sent.',
      rpWriting: on && r.view === 'write',
      rpPreviewing: on && r.view === 'preview',
      rpSentShown: on && r.view === 'sent',
      rpAboutShown: !!about,
      rpAboutTitle: r.from === 'findlost' && !r.historyRowId ? 'FIND LOST MONEY' : 'PAYMENT',
      rpAbout: about,
      rpDraft: r.draft,
      rpAsk: 'What happened?',
      rpCasesHead: 'YOUR REPORTS',
      rpCodeHead: 'YOUR CASE CODE',
      rpType: (e) => this.rpSet({ draft: String((e && e.target && e.target.value) || '').slice(0, 600) }),
      rpPreview: () => this.rpPreview(),
      rpPreviewCta: r.busy && r.view === 'write' ? 'MAKING IT...' : "SEE WHAT'S SENT",
      rpGoOpacity: r.busy ? '0.6' : '1',
      rpCasesShown: cases.length > 0,
      rpCases: cases,
      rpNotes: on && r.view === 'preview' ? (r.notes || []).map((n, i) => ({ key: 'rn' + i, text: this.rpNoteText(n) })).filter(x => x.text) : [],
      rpBody: on && r.view === 'preview' ? r.body : '',
      rpSize: on && r.view === 'preview' ? (Math.max(1, Math.round(r.bytes / 1024)) + ' KB') : '',
      rpSend: () => this.rpSend(),
      rpSendCta: r.busy && r.view === 'preview' ? 'SENDING...' : 'SEND',
      rpCode: r.code,
      rpDone: () => this.back(),
      rpBack: () => { if (!this.rpBackStep()) this.back(); },
      // REPORT A PROBLEM on a payment's detail
      txReportShown: !!(tx && typeof tx.hash === 'string' && tx.hash && window.FoxyWallet && window.FoxyWallet.problemBuild),
      txReport: () => this.rpFromTx(),
      txReportCta: 'REPORT A PROBLEM',
    };
  }

  // MENU's HELP section's REPORT A PROBLEM row, under FIND LOST MONEY (21-render-values.js)
  rpMenuRows(icon, shut) {
    if (!(window.FoxyWallet && window.FoxyWallet.problemBuild)) return [];
    return [{ label: 'REPORT A PROBLEM', path: icon, tap: shut(() => this.openReportProblem({ from: 'menu' })) }];
  }
