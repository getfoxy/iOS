  /* ---- REPORT A PROBLEM (Build 33; 08q-problem.js, docs/PROBLEM-REPORTS.md) ------------------------------------------
   *
   * Views on one screen (`reportProblem`), each with its main button at the bottom (the keeper's layout, 2026-12-10):
   *   write    step 1: "What happened?", a few words that can be skipped, and NEXT
   *   review   step 2: everything at once, what the report is about (a payment, or FIND LOST MONEY's answers), the note
   *            and what was left out and why; SEND, with SEE WHAT IS SENT above it. The report is made at NEXT
   *            (`FoxyWallet.problemBuild`), so what this says was left out is what was left out of that text
   *   preview  WHAT'S SENT: the exact text that will go, every byte of it, and SEND. Nothing leaves before SEND, and SEND
   *            sends that same text (`problemSend` refuses any other), from here or from the review
   *   sent     the case code, kept on this phone with its date
   *   list     MY SUPPORT REPORTS, HELP's own row: the case codes of reports already sent, with their dates and SENT,
   *            NEW REPLY or REPLIED
   *   case     one case: its code and date, and the team's reply once there is one (26x-report-replies.js)
   *
   * Opened from a payment's detail (REPORT A PROBLEM), from ASK FOXY's "Report a problem" chip and from FIND LOST MONEY through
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
    // (Build 34) any report, wherever it starts, is made in ASK FOXY (26x-help-flows.js), and kept there with its answers
    if (this.hxReportStart) {
      const fromFind = g.from === 'findlost' || (g.from !== 'payment' && g.from !== 'menu' && (Array.isArray(g.path) || !!g.answers || !!g.pasted));
      this.hxReportStart(Object.assign({}, g, { from: fromFind ? 'findlost' : g.historyRowId ? 'payment' : 'menu' }));
      return;
    }
    const rowId = typeof g.historyRowId === 'string' ? g.historyRowId : '';
    // ('chat': ASK FOXY's "Report a problem" chip, 26x-help-chat.js `hcReport`, no payment and no answers)
    const from = g.from === 'payment' || g.from === 'menu' || g.from === 'chat' ? g.from : (Array.isArray(g.path) || g.answers || g.pasted) ? 'findlost' : rowId ? 'payment' : 'menu';
    this._rpGen = (this._rpGen || 0) + 1;
    // the case code's proof of work starts now, while the person writes (08q-problem.js `problemPrepare`)
    try { if (window.FoxyWallet && window.FoxyWallet.problemPrepare) window.FoxyWallet.problemPrepare(); } catch (e) { /* made at NEXT */ }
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

  /* NEXT: the bundle made once, from its allowlists, and the review of it (SEE WHAT IS SENT shows it as it is). */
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
      this.rpSet({ view: 'review', body: b.body, code: b.code, bytes: b.bytes, notes: b.notes || [], busy: false });
    }, (e) => {
      if (gen !== this._rpGen) return;
      this.rpSet({ busy: false });
      this.toast((W.reason ? W.reason(e) : String((e && e.message) || e)), true);
    });
  }

  /// SEE WHAT IS SENT: the text made at NEXT, as it is; not made again.
  rpSeeSent() {
    const r = this.rpNow();
    if (r.busy || r.view !== 'review' || !r.body) return;
    this.rpSet({ view: 'preview' });
  }

  /// MY SUPPORT REPORTS, from MENU's HELP section: the reports sent from this phone.
  rpOpenList() {
    this._rpGen = (this._rpGen || 0) + 1;
    this.setState(p => ({ screen: 'reportProblem', stack: p.stack.concat([p.screen]),
      rp: { view: 'list', draft: '', from: 'menu', path: [], answers: {}, pasted: null, historyRowId: '', body: '', code: '', bytes: 0, notes: [], busy: false } }));
  }

  /* SEND: the text made at NEXT, and nothing else, from the review or from WHAT'S SENT. */
  rpSend() {
    const r = this.rpNow();
    if (r.busy || (r.view !== 'preview' && r.view !== 'review') || !r.body) return;
    const W = window.FoxyWallet;
    const gen = this._rpGen = (this._rpGen || 0) + 1;
    this.rpSet({ busy: true });
    // (Build 34 audit review R1) a beta report just went: the wait is said, never a silent hold
    const waiting = () => { if (gen === this._rpGen) this.toast('Waiting a moment so your report goes on its own…'); };
    Promise.resolve(W.problemSend(r.body, { waiting })).then((got) => {
      if (gen !== this._rpGen) return;
      this.rpSet({ view: 'sent', code: (got && got.code) || r.code, body: '', busy: false });
    }, (e) => {
      if (gen !== this._rpGen) return;
      this.rpSet({ busy: false });
      this.toast("Couldn't send the report. " + (W.reason ? W.reason(e) : String((e && e.message) || e)), true);
    });
  }

  /* Back: WHAT'S SENT goes back to the review; the review to the words (the report made again at the next NEXT, with a
   * new case code); from the words, the case code or MY SUPPORT REPORTS, out (the screen's own back button, `rpBack`). */
  rpBackStep() {
    if (this.state.screen !== 'reportProblem') return false;
    const r = this.rpNow();
    if (r.view === 'preview') {
      this.rpSet({ view: 'review' });
      return true;
    }
    if (r.view === 'review') {
      this._rpGen = (this._rpGen || 0) + 1;
      try { if (window.FoxyWallet && window.FoxyWallet.problemPrepare) window.FoxyWallet.problemPrepare(); } catch (e) { /* made again later */ }
      this.rpSet({ view: 'write', body: '', busy: false });
      return true;
    }
    // a case opened from MY SUPPORT REPORTS goes back to it; one opened from home's banner, out
    if (r.view === 'case' && r.caseFromList) {
      this.rpSet({ view: 'list', caseCode: '', caseFromList: false });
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
      mark: c.r ? (c.n ? 'NEW REPLY' : 'REPLIED') : 'SENT', ink: c.r && c.n ? 'var(--acc)' : 'rgba(var(--ink-rgb),.55)', open: () => this.rpOpenCase(String(c.c), true) }));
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
      return [when, this.rpMoney(amt, unit, t.dir === 'in' ? 'in' : 'out')].filter(Boolean).join(' · ');
    }
    if (r.from === 'findlost') return 'Your answers from FIND LOST MONEY are added.';
    return '';
  }

  /* An amount as the app says amounts elsewhere (`cidMoney`: "2,100 sats", "1 sat", "$0.04", in the person's language
   * where the words are translated; review of b33/ux1, L3), signed by its direction. A dollar amount is in cents. */
  rpMoney(amt, unit, dir) {
    const sign = dir === 'in' ? '+' : dir === 'out' ? '−' : '';
    return sign + this.cidMoney(Math.round(Number(amt) || 0), unit === 'usd' ? 'usd' : 'sat');
  }

  // the person's words as the report carries them (its `text`), or '' (none, or a body that does not read)
  rpSentText(body) {
    let b = null;
    try { b = typeof body === 'string' && body ? JSON.parse(body) : null; } catch (e) { b = null; }
    return b && typeof b.text === 'string' ? b.text : '';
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
    // (worked out on the words too, where it is not drawn: what the report is about is known from the start)
    const about = on && (r.view === 'review' || r.view === 'write') ? this.rpAboutLine(r) : '';
    const cases = on && r.view === 'list' ? this.rpCaseList() : [];
    /* (review of b33/ux1, M1) The note shown on the review is the one in the report that goes (`problemBuild` can take out
     * what looks like a key, a quote or a 64-hex string, or the whole text), never the draft as typed; where the text sent
     * is not the draft and no line says so already, the "left out" line is added. */
    const built = on && (r.view === 'preview' || r.view === 'review');
    const sentNote = built ? this.rpSentText(r.body) : '';
    const noteCodes = (r.notes || []).slice();
    const flat = (t) => String(t || '').replace(/\s+/g, ' ').trim();
    if (built && flat(r.draft) && flat(sentNote).indexOf(flat(r.draft)) < 0 && noteCodes.indexOf('removed') < 0 && noteCodes.indexOf('text.cut') < 0) {
      noteCodes.push('removed');
    }
    const notes = built ? noteCodes.map((n, i) => ({ key: 'rn' + i, text: this.rpNoteText(n) })).filter(x => x.text) : [];
    const tx = sc === 'txDetail' ? this.state.tx : null;
    return {
      isReportProblem: on,
      rpView: r.view,
      rpTitle: r.view === 'preview' ? "WHAT'S SENT" : r.view === 'sent' ? 'REPORT SENT' : r.view === 'case' ? 'YOUR REPORT'
        : r.view === 'list' ? 'MY SUPPORT REPORTS' : 'REPORT A PROBLEM',
      rpSub: r.view === 'preview'
        ? 'This is every word that will be sent, over Tor. Never your recovery words, keys, ecash, balance or contacts.'
        : r.view === 'review' ? 'Check it, then send. Never your recovery words, keys, ecash, balance or contacts.'
        : r.view === 'sent' || r.view === 'case' ? 'Keep this code. It is how we find your report.'
        : r.view === 'list' ? 'The reports you sent from this phone, and any reply.'
        : 'Tell us what went wrong. A few words are enough. You see everything before it is sent.',
      rpWriting: on && r.view === 'write',
      rpReviewing: on && r.view === 'review',
      rpPreviewing: on && r.view === 'preview',
      rpSentShown: on && r.view === 'sent',
      rpListShown: on && r.view === 'list',
      rpAboutShown: !!about && r.view === 'review',
      rpAboutTitle: r.from === 'findlost' && !r.historyRowId ? 'FIND LOST MONEY' : 'PAYMENT',
      rpAbout: about,
      rpDraft: r.draft,
      rpAsk: 'What happened?',
      rpNoteHead: 'YOUR NOTE',
      rpNoteShown: !!sentNote,
      rpNoteNoneShown: !sentNote,
      rpNote: sentNote,
      rpNoteNone: 'No note.',
      rpCodeHead: 'YOUR CASE CODE',
      rpType: (e) => this.rpSet({ draft: String((e && e.target && e.target.value) || '').slice(0, 600) }),
      // NEXT: step 1's button; the report is made here (`rpPreview`)
      rpPreview: () => this.rpPreview(),
      rpPreviewCta: r.busy && r.view === 'write' ? 'MAKING IT...' : 'NEXT',
      rpSeeSent: () => this.rpSeeSent(),
      rpSeeSentCta: 'SEE WHAT IS SENT',
      rpGoOpacity: r.busy ? '0.6' : '1',
      rpCasesShown: cases.length > 0,
      rpCasesNone: on && r.view === 'list' && cases.length === 0,
      rpCasesEmpty: 'No reports yet.',
      rpCases: cases,
      rpNotesShown: notes.length > 0,
      rpNotes: notes,
      rpBody: on && r.view === 'preview' ? r.body : '',
      rpSize: on && r.view === 'preview' ? (Math.max(1, Math.round(r.bytes / 1024)) + ' KB') : '',
      rpSend: () => this.rpSend(),
      rpSendCta: r.busy && (r.view === 'preview' || r.view === 'review') ? 'SENDING...' : 'SEND',
      rpCode: r.code,
      rpDone: () => this.back(),
      rpBack: () => { if (!this.rpBackStep()) this.back(); },
      // REPORT A PROBLEM on a payment's detail
      txReportShown: !!(tx && typeof tx.hash === 'string' && tx.hash && window.FoxyWallet && window.FoxyWallet.problemBuild),
      txReport: () => this.rpFromTx(),
      txReportCta: 'REPORT A PROBLEM',
    };
  }

  /* MENU's HELP section's MY SUPPORT REPORTS row, under FIND LOST MONEY (21-render-values.js), with the count of replies
   * from Foxy not yet opened (`rpUnseenCount`, 26x-report-replies.js). REPORT A PROBLEM itself is not in the menu (the
   * keeper's layout, 2026-12-10): it is on a payment's detail and at the end of FIND LOST MONEY's paths. */
  rpMenuRows(icon, shut) {
    const W = window.FoxyWallet;
    if (!(W && W.problemBuild)) return [];
    // (Build 34) REPORT A PROBLEM, in ASK FOXY; the team's answers are counted on ASK FOXY's button
    return [{ label: 'REPORT A PROBLEM', path: icon, tap: shut(() => this.hxReportStart({})) }];
  }
