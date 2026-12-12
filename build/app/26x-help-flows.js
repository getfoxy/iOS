  /* ---- Help inside ASK FOXY (Build 34; Local/designs/chat-help-2026-12-10/PLAN.md, docs/HELP-CHAT.md) ------------------
   *
   * HELP's two rows, FIND LOST MONEY and REPORT A PROBLEM, and ASK FOXY's two chips (orange "Report a problem", red "Money
   * missing? Tap here.") start their flows inside the chat (`hxFindStart`, `hxReportStart`); a payment's REPORT A PROBLEM
   * does too, with the payment. Nothing of these flows goes to the chat server or the AI: FIND LOST MONEY runs Build 33's
   * fixed rules on this phone (26zb-find-lost.js, whose cards are said here as chat lines: `hxCard`), and a report goes to
   * the team's collector as Build 33's does (08q-problem.js), made smaller: the person's words, what it is about and the
   * app line (`basic`).
   *
   * Lines of a flow live in memory (`hc.lines`) until a report is sent: then they become its thread (08s-help.js
   * `helpThreadOpen`), kept on this phone, and the team's messages join it there. Threads are drawn in the chat in the order
   * they began, among the chat's own lines; a closed one folds to a single line (its case code, what it was about, CLOSED and
   * the day), opened and folded again by a tap (`hxFold`).
   *
   * A team message may carry a REQUEST (08s-help.js): the card lists what would be sent, shows the exact text once it is made
   * (`helpAnswerBuild`) and offers APPROVE (that text, sealed by the phone) and DENY ("declined"). A request off the fixed
   * lists is shown as refused, with nothing to approve. */
  HX_KINDS = [['screen', 'SCREEN LOOKS WRONG'], ['frozen', 'BLANK OR FROZEN'], ['slow', 'SLOW'], ['contacts', 'CONTACTS'],
    ['money', 'MONEY'], ['other', 'SOMETHING ELSE']];

  hxT(s) {
    return (typeof s === 'string' && typeof window !== 'undefined' && window.FoxyI18n && window.FoxyI18n.tx) ? window.FoxyI18n.tx(s) : s;
  }

  hxNowS() { return Math.floor(Date.now() / 1000); }

  /* one line into the chat (memory), in this flow when one runs. FOXY's line is the answer the wheel stood for, and takes
   * its place (`hxWaitOff`), unless it is one of several still coming (`holdWait`: FIND LOST MONEY's findings as they come) */
  hxAdd(line) {
    this._hxN = (this._hxN || 0) + 1;
    const l = Object.assign({ t: this.hxNowS(), id: this._hxN, flow: this._hxFlow || 0 }, line);
    if (l.who === 'foxy' && !l.holdWait) this.hxWaitOff();
    this.hcAdd(l);
    return l;
  }

  /* ---- the wheel: ASK FOXY waiting on something (the keeper, 2026-12-11) ----
   *
   * While the chat waits (FIND LOST MONEY's checks, a mint's answer, a take back, a report being made or sent; the chat
   * server's answer is `hc.busy`), a wheel is FOXY's next bubble, under the last line (`helpChatVals` `hcWheel`), and goes
   * when the answer comes. Never stuck: past `ms` with no answer, the wheel goes and `late` says the existing words for no
   * answer. A wait stands for one answer: a new one takes the place of the one before, and FOXY's next line ends it, except a
   * `held` one (the checks of FIND LOST MONEY, a take back), which only its own end takes away, so a take back tapped while the
   * checks still run keeps the wheel until it is done, and the checks' end leaves the take back's (the review's L4). */
  HX_SCAN_MS = 60000;
  HX_MINT_MS = 30000;
  HX_TAKE_MS = 90000;
  HX_REPORT_MS = 60000;
  // SEND REPORT's wheel: the page's own wait for the phone's answer (`problemSendWaitMs`, 100 s) and this much more, so a
  // slow send that ends well never shows "did not send" first
  HX_SEND_PAD_MS = 10000;

  hxWaitOn(kind, ms, late, held) {
    this._hxWaitN = (this._hxWaitN || 0) + 1;
    const id = this._hxWaitN;
    const all = this._hxWaits = this._hxWaits || {};
    if (!held) Object.keys(all).forEach((k) => { if (!all[k].held) { clearTimeout(all[k].t); delete all[k]; } });
    const w = { id, kind: String(kind || ''), held: !!held, t: null, ms: Number(ms) || 0, late };
    all[id] = w;
    this.hxWaitClock(w);
    this.hxWaitShow();
    setTimeout(() => this.hcScroll(), 30);
    return id;
  }

  // a wait's time limit, from now
  hxWaitClock(w) {
    clearTimeout(w.t);
    w.t = null;
    if (!(w.ms > 0)) return;
    w.t = setTimeout(() => {
      if (!(this._hxWaits || {})[w.id]) return;
      this.hxWaitOff(w.id);
      if (typeof w.late === 'function') w.late();
    }, w.ms);
  }

  /* (the re-review's L-a) an answer came for this wait, and more are still coming: its time limit starts again, so "did not
   * answer" is said only when nothing has answered for that long */
  hxWaitAgain(id) {
    const w = (this._hxWaits || {})[id];
    if (w) this.hxWaitClock(w);
  }

  /* the wheel gone: the wait with this `id`; with none, every wait that is not `held`; `every`, all of them (a new flow) */
  hxWaitOff(id, every) {
    const all = this._hxWaits || {};
    Object.keys(all).forEach((k) => {
      const w = all[k];
      if (id ? w.id === id : (every || !w.held)) { clearTimeout(w.t); delete all[k]; }
    });
    this.hxWaitShow();
  }

  // `hc.wait`: the newest wait still standing, or none (what `helpChatVals` draws the wheel from)
  hxWaitShow() {
    const ids = Object.keys(this._hxWaits || {}).map(Number).sort((x, y) => x - y);
    const top = ids.length ? this._hxWaits[ids[ids.length - 1]] : null;
    const was = this.hcNow().wait;
    if (!top && !was) return;
    if (top && was && was.id === top.id) return;
    this.hcSet({ wait: top ? { id: top.id, kind: top.kind } : null });
  }

  // a team request's answer being made on this phone (`hxBuild`): the chat waits on that too
  hxBuilding() {
    const b = this._hxBuilt || {};
    return Object.keys(b).some((k) => b[k] && b[k].busy);
  }

  hxSay(text, more) { return this.hxAdd(Object.assign({ who: 'foxy', text: this.hxT(text) }, more || {})); }

  // the person's own words: as typed, never translated; a button pressed: its words
  hxYou(text, raw) { return this.hxAdd({ who: 'you', text: raw ? String(text) : this.hxT(text) }); }

  hxChip(label, tap, o) { return Object.assign({ label, tap }, o || {}); }

  // the sheet up (the chat's own `hcOpen`), at the bottom
  hxShow() { if (!this.hcNow().open) this.hcOpen(); }

  // a new flow: its lines marked, so a report sent from it takes them into its thread; any flow before it ends
  hxBegin() {
    if (this._fl && this._fl.chat && this.flEnd) this.flEnd('left');
    this._hxFlow = (this._hxFlow || 0) + 1;
    this._hx = null;
    // (a wait of the flow before is not this one's: its wheel goes with it)
    this.hxWaitOff(0, true);
    this.hcSet({ await: null });
    return this._hxFlow;
  }

  /* ---- FIND LOST MONEY, in the chat ---- */

  /* The checks start at once; what they found is said first, one line each with its button; then the questions. `report`:
   * MONEY chosen under "What's this about?", so a REPORT A PROBLEM at the end goes on to the written report. */
  hxFindStart(o) {
    const opt = o || {};
    this.hxShow();
    if (!opt.keep) this.hxBegin();
    this._fl = { path: 'menu', answers: {}, scan: null, scanRun: null, at: 'chat', began: Date.now(), trail: ['chat'], chat: true,
      report: !!opt.report };
    const fl = this._fl;
    this.hxSay('Let’s find it. I’m checking your mints now…');
    /* (Build 34, the keeper's phone test) each finding said as it is known, the wheel under the last until the checks end;
     * four at most, as before. (The review's M2) the four that matter most: one that comes after four are up takes the place
     * of the least of them when it ranks higher (`hxFindRank`), so money owed to the person is never pushed out by sent
     * ecash that came first; a card being taken back keeps its place. */
    const shown = [];
    const rank = (v) => this.hxFindRank(v);
    const sayFinding = (v) => {
      if (this._fl !== fl || !v || shown.some((x) => x.v === v)) return;
      if (shown.length >= 4) {
        let least = /** @type {any} */ (null);
        // (the re-review's L-c) a card whose button was pressed keeps its place, whatever its button does
        for (const x of shown) { if (!this.hxFindingTaking(x.v) && !(this._hxPressed || {})[x.id] && (!least || rank(x.v) >= rank(least.v))) least = x; }
        if (!least || rank(v) >= rank(least.v)) return;
        shown.splice(shown.indexOf(least), 1);
        this.hcSet((h) => ({ lines: h.lines.filter((l) => l.id !== least.id) }));
      }
      const l = this.hxFinding(v);
      shown.push({ v, id: l.id });
    };
    const wait = this.hxWaitOn('scan', this.HX_SCAN_MS, () => { if (this._fl === fl) this.hxSay('The mint did not answer.'); }, true);
    this.flScanStart((v) => { this.hxWaitAgain(wait); sayFinding(v); }, () => this.hxWaitAgain(wait)).then((scan) => {
      if (this._fl !== fl) return;
      // the whole answer, most important first: anything left out that ranks above a card shown takes its place
      ((scan && scan.items) || []).map((v, i) => ({ v, i })).sort((x, y) => (rank(x.v) - rank(y.v)) || (x.i - y.i)).forEach((x) => sayFinding(x.v));
      this.hxWaitOff(wait);
      const items = shown.map((x, i) => ({ v: x.v, i })).sort((x, y) => (rank(x.v) - rank(y.v)) || (x.i - y.i)).map((x) => x.v);
      if (!items.length) {
        this.hxSay(scan && scan.offline ? 'No connection: this phone’s own records show nothing stuck.'
          : 'I checked your mints and found nothing waiting or stuck.');
        this.hxHistoryAsk();
        return;
      }
      this.hxSay('Is your missing money one of these?', { chips: [
        this.hxChip('YES, THAT’S IT', () => { this.hxYou('YES, THAT’S IT'); this.hxWhich(items); }),
        this.hxChip('NO, SOMETHING ELSE', () => { this.hxYou('NO, SOMETHING ELSE'); this.hxHistoryAsk(); }),
      ] });
    });
  }

  /* (The review's M2) How much a finding matters to the person, lowest first: 0 money owed to them that a button brings in
   * (a paid invoice or a confirmed deposit to collect, money held for a mint, a step to finish), 1 ecash they sent that they
   * can take back, 2 everything else, 3 a finding with no button (ecash locked to the person it was sent to among them). */
  HX_OWED = ['ln-in-paid', 'chain-in-claim', 'ln-in-issued', 'held', 'open-step'];
  hxFindRank(v) {
    const code = v && v.code;
    if (this.HX_OWED.indexOf(code) >= 0) return 0;
    if (code === 'ecash-out-waiting' && v.fix && v.fix.op) return 1;
    if (code === 'ecash-out-locked' || !(v && v.fix && v.fix.op)) return 3;
    return 2;
  }

  // a finding whose TAKE IT BACK is running now (`hxTakeBack`)
  hxFindingTaking(v) {
    const ref = String((v && v.fix && v.fix.ref) || (v && v.hash) || '');
    return !!(ref && this._hxTaking && this._hxTaking[ref]);
  }

  /* One finding as a card: its words, the payment it is about named as HISTORY names it (`hxPayName`), a tap on it opening
   * that payment's detail (`hxOpenTx`), and the button that fixes it, which acts on this card alone. */
  hxFinding(v) {
    const w = this.flWords(v);
    const fix = v.fix && v.fix.op ? v.fix : null;
    const tx = this.hxTxOfFinding(v);
    const ref = { id: 0 };
    const chips = fix ? [this.hxChip(this.flFixLabel(fix.op, v), () => {
      this._hxPressed = this._hxPressed || {};
      this._hxPressed[ref.id] = true;
      this.hxYou(this.flFixLabel(fix.op, v));
      this.flDo(fix, v, { again: () => this.flRescan(), line: ref.id, tx: tx || undefined });
    }, { go: true })] : [];
    const l = this.hxSay(w.says, { title: w.title, keep: true, holdWait: true, chips,
      sub: tx ? this.hxPayName(tx) : this.hxFindingWhere(v), open: tx ? () => this.hxOpenTx(tx) : null });
    ref.id = l.id;
    return l;
  }

  /// The HISTORY row a finding is about: by its payment's hash, or the quote its button names.
  hxTxOfFinding(v) {
    if (!v || !this.flTxOf) return null;
    return this.flTxOf(v.hash) || (v.fix && v.fix.ref ? this.flTxOf(v.fix.ref) : null) || null;
  }

  /// A finding with no row of its own: its amount and mint, or its mint.
  hxFindingWhere(v) {
    if (!v) return '';
    const host = v.mint ? this.flHost(v.mint) : '';
    return Number(v.amount) > 0 ? [this.flMoney(v), host].filter(Boolean).join(' · ') : host;
  }

  /// A payment named as its HISTORY card names it: its title (`rowTitle`), its amount signed by its direction, its date and time.
  hxPayName(t) {
    if (!t) return '';
    const title = this.rowTitle ? String(this.rowTitle(t) || '') : '';
    const unit = typeof t.unit === 'string' && t.unit ? t.unit : 'sat';
    const amt = Math.abs(Math.round(Number(unit === 'sat' ? t.sats : (t.amount != null ? t.amount : t.sats)) || 0));
    const when = this.histWhen ? this.histWhen(t) : { day: '', clock: '' };
    const date = [when.day ? this.hxT(when.day) : '', when.clock].filter(Boolean).join(' ');
    return [title, this.rpMoney(amt, unit, t.dir === 'in' ? 'in' : 'out'), date].filter(Boolean).join(' · ');
  }

  /// A finding's payment, opened from the chat: HISTORY's detail, and back to the chat after (`hxDetailBack`).
  hxOpenTx(t) {
    if (!t) return;
    this.hcSet({ open: false });
    // (the review's L5) every other way into a payment's detail clears the marker (03-send.js `openTx`): this one sets it after
    this.openTx(t);
    this._hxDetail = { hash: String(t.hash || '') };
  }

  // back off that detail (01-ui-basics.js `back`): the chat again, where it was
  hxDetailBack() {
    const d = this._hxDetail;
    const st = this.state || {};
    if (!d || st.screen !== 'txDetail' || !st.tx || String(st.tx.hash || '') !== d.hash) return false;
    this._hxDetail = null;
    setTimeout(() => this.hxShow(), 0);
    return false;
  }

  /* TAKE IT BACK on a card in the chat (26zb-find-lost.js `flDo`): that token taken back here, the wheel while the mint
   * answers, the answer said under it, and the card's button gone once it is done. Never a new search, never another
   * screen. `refund`: an Ecash ID payment past its time lock, back by this phone's refund key (`cashuIdWatch`). */
  hxTakeBack(fix, v, ctx) {
    const W = window.FoxyWallet;
    const c = ctx || {};
    const refund = fix && fix.op === 'refund';
    const ref = String((fix && fix.ref) || (v && v.hash) || '');
    this._hxTaking = this._hxTaking || {};
    if (!W || this._hxTaking[ref]) return;
    // (the review's L5) not while the payment's own RECLAIM runs on it
    const st = this.state || {};
    if (st.txReclaiming && st.tx && ref && String(st.tx.hash || '') === ref) return;
    const tx = c.tx && c.tx.token ? c.tx : this.flTxOf(ref);
    if (!refund && !(tx && tx.token)) { this.flAnswer({ code: 'no-record', report: true }, c); return; }
    this._hxTaking[ref] = true;
    // held: the checks' end, or any line said meanwhile, leaves it up until the take back itself ends (the review's L4)
    const wait = this.hxWaitOn('takeBack', this.HX_TAKE_MS, () => this.hxSay('The mint did not answer in 90 seconds.'), true);
    const cardDone = () => {
      if (!c.line) return;
      this.hcSet((h) => ({ lines: h.lines.map((x) => (x.id === c.line ? Object.assign({}, x, { chips: [], keep: false }) : x)) }));
    };
    const taking = refund ? Promise.resolve().then(() => (W.cashuIdWatch ? W.cashuIdWatch() : null))
      : Promise.resolve().then(() => (W.takeBackToken ? W.takeBackToken(tx.token) : W.reclaimToken(tx.token)));
    taking.then((r) => {
      delete this._hxTaking[ref];
      this.hxWaitOff(wait);
      if (refund) {
        /* (the review's L3) what the watch did with this card's own payment, by its row: the watch walks every payment that is
         * due, and another one coming back is not this one's */
        const tok = tx && tx.token ? tx.token : '';
        const mine = ((r && r.rows) || []).filter((x) => x && ((ref && x.hash === ref) || (tok && x.token === tok)))[0] || null;
        if (mine && mine.how === 'back') {
          cardDone();
          this.hxSay('Foxy took back ' + this.moneyIn(Math.round(Number(mine.amount) || 0), mine.unit === 'usd' ? 'usd' : 'sat') + ' they had not spent.');
        } else if (mine && mine.how === 'collected') {
          cardDone();
          const w = this.flWords(Object.assign({}, v, { code: 'ecash-out-taken' }));
          this.hxSay(w.says, { title: w.title });
        } else this.hxSay('The mint did not answer.');
      } else {
        // its payment never went: marked so, as RECLAIM marks it (07-history-tokens-mints.js `reclaimFromTx`)
        if (tx.hash && W.tag) W.tag(tx.hash, { takenBack: true });
        const home = this.homeAgain ? this.homeAgain() : null;
        if (home && home.then) home.then(() => this.walletReady({ name: this.mintHost ? this.mintHost() : (r && r.host) }));
        else if (this.walletReady) this.walletReady({ name: r && r.host });
        cardDone();
        const unit = r && r.unit === 'usd' ? 'usd' : 'sat';
        const n = Math.round(Number(r && (r.amount != null ? r.amount : r.sats)) || 0);
        this.hxSay('Foxy took back ' + this.moneyIn(n, unit) + ' they had not spent.');
      }
      this.refreshBalance();
      this.loadHistory();
    }, (e) => {
      delete this._hxTaking[ref];
      this.hxWaitOff(wait);
      this.hxSay(W.reason ? W.reason(e) : String((e && e.message) || e));
    });
  }

  hxWhich(items) {
    if (items.length === 1) { this.flAnswer(items[0], { again: () => this.flRescan() }); return; }
    this.hxSay('Which one?', { chips: items.map((v) => {
      const label = this.flWords(v).title;
      const sub = Number(v.amount) > 0 ? this.flMoney(v) : this.flHost(v.mint);
      return this.hxChip(label, () => { this.hxYou(this.hxT(label) + ' · ' + sub, true); this.flAnswer(v, { again: () => this.flRescan() }); }, { sub });
    }) });
  }

  hxHistoryAsk() {
    const fl = this._fl;
    this.hxSay('Is this about a payment in your history?', { chips: [
      this.hxChip('YES', () => { this.hxYou('YES'); if (fl) { fl.answers.history = 'yes'; fl.path = 'history'; } this.flStep('history'); this.hxPickHistory(); }),
      this.hxChip('NO', () => { this.hxYou('NO'); if (fl) fl.answers.history = 'no'; this.flStep('not-history'); this.flQ2(); }),
    ] });
  }

  /* YES: the real HISTORY, with its search open. The payment tapped closes it and is posted as the person's own line; FIND THIS
   * MONEY's check answers it here. Back out of HISTORY with none picked, and the chat says so. */
  hxPickHistory() {
    this._hxPick = { flow: this._hxFlow };
    this.hcSet({ open: false });
    this.setState(p => ({ screen: 'history', stack: p.stack.concat([p.screen]), histSearch: true, histFindText: '', histFind: null,
      histFilterOpen: false, open0: false, menuReturn: null }));
  }

  // a row of HISTORY tapped while the chat waits for one
  hxPicked(t) {
    this._hxPick = null;
    this.setState(p => ({ screen: p.stack.length ? p.stack[p.stack.length - 1] : 'home', stack: p.stack.slice(0, -1), histSearch: false }));
    this.hxShow();
    this.hxAdd({ who: 'pay', title: (t && t.quick) || 'PAYMENT', text: this.hxPayLine(t) });
    this.flFromRow(t);
  }

  /* back out of HISTORY with nothing picked (01-ui-basics.js `back`); and (Build 34) back off a payment's detail opened from a
   * finding in the chat: the chat again (`hxDetailBack`) */
  hxPickBack() {
    if (this.hxDetailBack) this.hxDetailBack();
    if (!this._hxPick || this.state.screen !== 'history') return false;
    this._hxPick = null;
    setTimeout(() => { this.hxShow(); this.hxSay('No payment picked. Tap YES to look again, or NO for the other questions.'); this.hxHistoryAsk(); }, 0);
    return false;
  }

  // a payment as one line: its date and time, and its amount signed by its direction
  hxPayLine(t) {
    if (!t) return '';
    const at = Number(t.at) > 1e11 ? Number(t.at) : Number(t.at) * 1000;
    const when = at ? new Date(at).toISOString().slice(0, 16).replace('T', ' ') : '';
    const unit = typeof t.unit === 'string' && t.unit ? t.unit : 'sat';
    const amt = Math.abs(Math.round(Number(unit === 'sat' ? t.sats : (t.amount != null ? t.amount : t.sats)) || 0));
    return [this.rpMoney(amt, unit, t.dir === 'in' ? 'in' : 'out'), when].filter(Boolean).join(' · ');
  }

  /* FIND LOST MONEY's cards (`flCard`), said as chat lines while it runs in the chat: the card's title and words, its buttons
   * as chips under them (each pressed is echoed as the person's line), a paste card's field as the chat's own box, and
   * STILL MISSING? as the last chip. CLOSE and DONE are the chat's X. */
  hxCard(o) {
    const c = o || {};
    // (the keeper, 2026-12-11) a check under way is the wheel, which the answer's card takes the place of
    if (c.title === 'CHECKING') { this.hxWaitOn('mint', this.HX_MINT_MS, () => this.hxSay('The mint did not answer.')); return; }
    const text = [c.reason, c.chip].filter(Boolean).map((t) => this.hxT(t)).join('\n\n');
    const chips = [];
    (c.pills || []).forEach((p) => {
      if (!p || !p.label) return;
      chips.push(this.hxChip(p.label, () => { this.hxYou(p.note ? this.hxT(p.label) + ' · ' + p.note : p.label, !!p.note); if (p.tap) p.tap(); },
        { go: !!p.glow, sub: p.note || '' }));
    });
    if (c.field) this.hcSet({ await: { kind: 'paste', go: c.go } });
    else if (c.retry && typeof c.go === 'function') chips.push(this.hxChip(c.retry, () => c.go(), { go: true }));
    if (c.also && c.also.label) chips.push(this.hxChip(c.also.label, () => { this.hxYou(c.also.label); if (c.also.tap) c.also.tap(); }));
    const plain = c.title === 'FIND LOST MONEY';
    this.hxAdd({ who: 'foxy', text, title: plain ? '' : (c.title || ''), warn: c.tone === 'warn', chips });
  }

  /* What a paste card waited for, from the chat's box: checked on the phone only. Never drawn as itself (it may be ecash or an
   * invoice): its kind is said instead. */
  hxPasteGo(text, go) {
    const safe = this.flPastedSafe ? this.flPastedSafe(text) : null;
    const kind = safe && safe.kind;
    this.hxYou(kind === 'token' ? '(ecash pasted)' : kind === 'invoice' ? '(invoice pasted)' : kind === 'address' ? '(address pasted)'
      : kind === 'hex' ? '(ID pasted)' : '(text pasted)');
    this.hcSet({ await: null });
    if (typeof go === 'function') go(text);
  }

  /* ---- REPORT A PROBLEM, in the chat ---- */

  /* From HELP, the orange chip, a payment's detail (`historyRowId`) or FIND LOST MONEY's end (`from` 'findlost', with its
   * path and answers): what it is about first, unless that is known; then "What happened?". */
  hxReportStart(o) {
    const g = o && typeof o === 'object' ? o : {};
    this.hxShow();
    const known = g.from === 'findlost' || !!g.historyRowId;
    // (review L7) only FIND LOST MONEY's own end goes on in its flow: a payment's report starts a clean one, so no earlier
    // unsent flow's lines join its thread
    if (g.from !== 'findlost') this.hxBegin();
    if (g.historyRowId) {
      const t = this.flTxOf ? this.flTxOf(g.historyRowId) : null;
      if (t) this.hxAdd({ who: 'pay', title: t.quick || 'PAYMENT', text: this.hxPayLine(t) });
    }
    try { if (window.FoxyWallet && window.FoxyWallet.problemPrepare) window.FoxyWallet.problemPrepare(); } catch (e) { /* made at SEND */ }
    if (known) {
      this.hxWrite({ kind: 'money', from: g.from === 'findlost' ? 'findlost' : 'payment', path: g.path, answers: g.answers,
        pasted: g.pasted, historyRowId: g.historyRowId || '' });
      return;
    }
    this.hxSay('What’s this about?', { chips: this.HX_KINDS.map(([k, label]) => this.hxChip(label, () => {
      this.hxYou(label);
      if (k === 'money') { this.hxFindStart({ report: true, keep: true }); return; }
      // (the merge) the orange chip's report says it came from the chat; HELP's from the menu
      this.hxWrite({ kind: k, from: g.from === 'chat' ? 'chat' : 'menu' });
    })) });
  }

  hxWrite(r) {
    this._hx = Object.assign({ kind: 'other', from: 'menu', path: [], answers: {}, pasted: null, historyRowId: '' }, r || {});
    this.hxSay('What happened? Tell us in a few words.');
    this.hcSet({ await: { kind: 'report' } });
  }

  // the words, from the chat's box: held to the chat's own rule first; then the report made, as small as it can be
  hxWords(text) {
    const r = this._hx;
    if (!r) return;
    const said = String(text || '').trim().slice(0, 600);
    if (!said) return;
    if (this.hcRefuse && this.hcRefuse(said)) {
      this.hxYou('(hidden: it looked like a secret)');
      this.hxSay(this.HC_REFUSED);
      return;
    }
    this.hxYou(said, true);
    this.hcSet({ await: null });
    r.text = said;
    this.hxMake();
  }

  hxMake() {
    const r = this._hx;
    const W = window.FoxyWallet;
    if (!r || !W || !W.problemBuild) { this.hxSay('This build cannot send reports.'); return; }
    const answers = Object.assign({}, r.answers || {}, { about: r.kind });
    const gen = this._rpGen = (this._rpGen || 0) + 1;
    this.hxWaitOn('report', this.HX_REPORT_MS, () => { if (gen === this._rpGen) this.hxSay('The report did not send.', { chips: [this.hxChip('TRY AGAIN', () => this.hxMake())] }); });
    Promise.resolve(W.problemBuild({ basic: true, text: r.text, from: r.from, path: r.path, answers, pasted: r.pasted,
      historyRowId: r.historyRowId })).then((b) => {
      if (gen !== this._rpGen || this._hx !== r) return;
      r.body = b.body;
      r.code = b.code;
      const gone = (b.notes || []).map((n) => this.rpNoteText(n)).filter(Boolean).map((t) => this.hxT(t));
      this.hxSay(this.hxT(this.hxWhatGoes(r)) + '\n' + this.hxT('Never sent: your recovery words, keys, ecash, balance or contacts.')
        + (gone.length ? '\n\n' + gone.join('\n') : ''), { chips: this.hxSendChips() });
    }, (e) => {
      if (gen !== this._rpGen) return;
      this.hxSay((W.reason ? W.reason(e) : String((e && e.message) || e)), { chips: [this.hxChip('TRY AGAIN', () => this.hxMake())] });
    });
  }

  // what the first report carries, in words
  hxWhatGoes(r) {
    if (r && r.historyRowId) return 'This goes to the Foxy team: your words, the payment above, Foxy’s build and this phone’s model and system version.';
    if (r && r.from === 'findlost') return 'This goes to the Foxy team: your words, your answers here, Foxy’s build and this phone’s model and system version.';
    return 'This goes to the Foxy team: your words, what it is about, Foxy’s build and this phone’s model and system version.';
  }

  hxSendChips() {
    return [
      this.hxChip('SEE WHAT IS SENT', () => {
        const r = this._hx;
        if (!r || !r.body) return;
        this.hxYou('SEE WHAT IS SENT');
        this.hxAdd({ who: 'foxy', mono: true, text: r.body, title: 'WHAT’S SENT' });
        this.hxSay('Every word of it is above. Send it?', { chips: this.hxSendChips().slice(1) });
      }),
      this.hxChip('SEND REPORT', () => this.hxSend(), { go: true }),
    ];
  }

  /* SEND: the text made, and nothing else (`problemSend`). Sent, the flow's lines become the case's thread. */
  hxSend() {
    const r = this._hx;
    const W = window.FoxyWallet;
    if (!r || !r.body || r.sending || !W || !W.problemSend) return;
    r.sending = true;
    this.hxYou('SEND REPORT');
    // (the keeper, 2026-12-11) the wheel while it goes, where "Sending the report…" was
    const sendMs = () => ((W.problemSendWaitMs && Number(W.problemSendWaitMs())) || 100000) + this.HX_SEND_PAD_MS;
    const wait = { id: this.hxWaitOn('send', sendMs(), () => this.hxSay('The report did not send.')) };
    // (Build 34 audit L3) the flow this report belongs to, taken before the send: a new report begun while it is out keeps
    // its own lines and its own draft
    const flow = this._hxFlow;
    /* (Build 34 audit review R1) a beta report just went: the wait is said on screen, never a silent hold. The merge of the
     * two: the words are a line under the wheel, and the wheel's time limit starts again at the seconds waited plus the page's
     * whole wait for the phone's second answer, so it never says "did not send" while the report only waits its turn */
    let held = null;
    const waiting = (s) => {
      const w = (this._hxWaits || {})[wait.id];
      if (w) { w.ms = (Number(s) > 0 ? Number(s) * 1000 : 0) + sendMs(); this.hxWaitAgain(wait.id); }
      if (!held) held = this.hxAdd({ who: 'sys', text: this.hxT('Waiting a moment so your report goes on its own…') });
    };
    Promise.resolve(W.problemSend(r.body, { waiting })).then((got) => {
      r.sending = false;
      this.hxWaitOff(wait.id);
      const code = (got && got.code) || r.code;
      const day = new Date().toISOString().slice(0, 10);
      const still = this._hx === r;
      const lines = this.hcNow().lines.filter((l) => l !== held && l.flow === flow && l.who !== 'sys' && !l.mono);
      /* a payment's line is kept as PAYMENT, never its three words: the quick code is a title on screen only, never stored with
       * the case (tests/quick-code-cases.js, the merge's review) */
      const kept = lines.map((l) => ({ t: l.t, w: l.who, x: String(l.text || ''), h: l.who === 'pay' ? 'PAYMENT' : (l.title || ''), wr: !!l.warn }))
        .concat([{ t: this.hxNowS(), w: 'sys', x: 'REPORT ' + code + ' SENT · ' + day },
          { t: this.hxNowS(), w: 'foxy', x: this.hxT('Sent. The team’s answer will show here, in this chat.') }]);
      if (W.helpThreadOpen) W.helpThreadOpen(code, r.kind, kept);
      // the flow's lines are the thread now: drawn from it, not twice
      this.hcSet(h => Object.assign({ lines: h.lines.filter((l) => l !== held && l.flow !== flow) }, still ? { await: null } : {}));
      if (still) {
        this._hx = null;
        if (this._fl && this._fl.chat) this._fl = null;
      }
      this.setState(p => ({ rpReplies: (p.rpReplies || 0) + 1 }));
      setTimeout(() => this.hcScroll(), 30);
    }, (e) => {
      r.sending = false;
      this.hxWaitOff(wait.id);
      if (held) this.hcSet(h => ({ lines: h.lines.filter((l) => l !== held) }));
      /* (outside audit #2, Medium #5d) a newer report begun meanwhile owns the chat: nothing said into it, and no TRY AGAIN
       * whose `hxSend` would send the newer draft */
      if (this._hx !== r) return;
      this.hxSay(this.hxT('The report did not send.') + ' ' + (W.reason ? W.reason(e) : String((e && e.message) || e)),
        { chips: [this.hxChip('TRY AGAIN', () => this.hxSend(), { go: true })] });
    });
  }

  /* ---- the threads, drawn ---- */

  hxKindWord(k) { const hit = this.HX_KINDS.filter(([x]) => x === k)[0]; return hit ? hit[1] : 'SOMETHING ELSE'; }

  hxDay(s) { return Number(s) > 0 ? new Date(Number(s) * 1000).toISOString().slice(0, 10) : ''; }

  hxFold(code) {
    this.hcSet(h => ({ expanded: Object.assign({}, h.expanded || {}, { [code]: !(h.expanded || {})[code] }) }));
  }

  // what a request's fields are, in words
  hxFieldWords(f, q) {
    switch (f) {
      case 'basics': return 'Foxy’s build, your phone’s model and system version';
      case 'screen': return 'Screen size, Display Zoom, text size, language, light or dark';
      case 'screenshot': return 'A screenshot';
      case 'device': return 'Free memory, battery, Low Power Mode, heat';
      case 'startup': return 'How long Foxy took to start, step by step';
      case 'crash': return 'The phone’s crash report for Foxy';
      case 'network': return 'Network type, Low Data Mode, Low Power Mode';
      case 'connection': return 'Tor connection times, each mint’s answer times (mint names only), recent failures by code';
      case 'contacts': return 'How many contacts you have (no names or keys)';
      case 'journal': return q && q.from ? 'Your money journal from ' + this.hxDay(q.from) + ' to ' + this.hxDay(q.to) + ' (no balance)'
        : 'Your money journal for the last day (no balance)';
      case 'payment': return 'One payment’s receipts and proofs';
      case 'beta': return 'Recent beta timings';
      case 'settings': return 'App settings, with secrets removed';
      default: return '';
    }
  }

  // what the screen knows that a request may ask for: its language, light or dark, and the settings it shows
  hxCtx() {
    const I = typeof window !== 'undefined' ? window.FoxyI18n : null;
    let lang = 'en';
    try { lang = (I && I.lang && I.lang()) || 'en'; } catch (e) { lang = 'en'; }
    let dark = true;
    try { dark = !(window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches); } catch (e) { dark = true; }
    const s = this.state || {};
    return { lang, dark, settings: { lang, currency: typeof s.fiat === 'string' ? s.fiat : '', dark, hidden: !!s.hidden,
      workOffline: !!(this.offlineNow && this.offlineNow()), twoUnits: !!(this.twoUnitsOn && this.twoUnitsOn()) } };
  }

  // a request's answer, made once per request while it waits (the exact text it shows)
  hxBuild(code, q) {
    const W = window.FoxyWallet;
    const key = code + ':' + q.id;
    this._hxBuilt = this._hxBuilt || {};
    if (this._hxBuilt[key] || !W || !W.helpAnswerBuild) return this._hxBuilt[key] || null;
    this._hxBuilt[key] = { busy: true };
    Promise.resolve(W.helpAnswerBuild(code, q.id, this.hxCtx())).then((a) => {
      this._hxBuilt[key] = a;
      this.setState(p => ({ rpReplies: (p.rpReplies || 0) + 1 }));
    }, (e) => {
      this._hxBuilt[key] = { failed: (W.reason ? W.reason(e) : String((e && e.message) || e)) };
      this.setState(p => ({ rpReplies: (p.rpReplies || 0) + 1 }));
    });
    return this._hxBuilt[key];
  }

  // APPROVE (the text shown) or DENY
  hxAnswer(code, q, yes) {
    const W = window.FoxyWallet;
    const key = code + ':' + q.id;
    const built = (this._hxBuilt || {})[key];
    if (!W || !W.helpAnswerSend || (yes && !(built && built.body)) || this._hxSending) return;
    this._hxSending = key;
    this.setState(p => ({ rpReplies: (p.rpReplies || 0) + 1 }));
    Promise.resolve(W.helpAnswerSend(code, q.id, yes ? built.body : null)).then(() => {
      this._hxSending = null;
      if (this._hxBuilt) delete this._hxBuilt[key];
      this.setState(p => ({ rpReplies: (p.rpReplies || 0) + 1 }));
    }, (e) => {
      this._hxSending = null;
      this.setState(p => ({ rpReplies: (p.rpReplies || 0) + 1 }));
      this.toast("It did not send. " + (W.reason ? W.reason(e) : String((e && e.message) || e)), true);
    });
  }

  /* One request's card: what it asks for, in words; the exact text once made; APPROVE and DENY while it waits; or how it
   * ended. Never drawn for a request off the lists, which says it was refused. */
  hxReqVals(code, q) {
    const none = { req: false, reqRows: [], reqChips: [], reqBody: '', reqBodyShown: false, reqState: '', reqStateShown: false,
      reqNever: '', reqNone: '', reqNoneShown: false };
    if (!q) return none;
    if (q.s === 'refused' || !q.f) {
      return Object.assign(none, { req: true, reqStateShown: true,
        reqState: this.hxT('This request asked for something Foxy never sends. Nothing was shown or sent.') });
    }
    const rows = q.f.map((f, i) => ({ key: 'rq' + i, text: this.hxT(this.hxFieldWords(f, q)) })).filter((r) => r.text);
    const sending = this._hxSending === code + ':' + q.id;
    if (q.s === 'sent' || q.s === 'declined') {
      return Object.assign(none, { req: true, reqRows: rows, reqStateShown: true,
        reqState: this.hxT(q.s === 'sent' ? 'You sent this to the Foxy team.' : 'You said no. Nothing was sent.') });
    }
    // (review L1) a send that may have arrived, or was cut off when the app closed: never made again
    if (q.s === 'sending' && !sending) {
      return Object.assign(none, { req: true, reqRows: rows, reqStateShown: true,
        reqState: this.hxT('This may have reached the team already, so it is not sent again. The team can ask again.') });
    }
    const built = this.hxBuild(code, q) || {};
    const notYet = (built.none || []).map((f) => this.hxT(this.hxFieldWords(f, q))).filter(Boolean);
    // (review M1) a money journal too large for one answer: its oldest entries left out, and how many
    const cutWords = Number(built.cut) > 0 ? this.hxT('Oldest money journal entries left out to fit: ' + Number(built.cut)) : '';
    return Object.assign(none, {
      req: true, reqRows: rows,
      reqNever: this.hxT('Never sent: your recovery words, keys, ecash, balance or contacts.'),
      reqNoneShown: notYet.length > 0,
      reqNone: notYet.length ? this.hxT('Not in this build, so not sent:') + ' ' + notYet.join('; ') : '',
      reqBodyShown: !!built.body, reqBody: built.body || '',
      reqStateShown: !!built.failed || !!built.busy || !!cutWords,
      reqState: built.failed ? String(built.failed) : built.busy ? this.hxT('Making it…') : cutWords,
      reqChips: built.body ? [
        { label: sending ? 'SENDING...' : 'APPROVE', go: true, tap: () => this.hxAnswer(code, q, true) },
        { label: 'DENY', tap: () => this.hxAnswer(code, q, false) },
      ] : [{ label: 'DENY', tap: () => this.hxAnswer(code, q, false) }],
    });
  }

  /* The threads and the chat's own lines, as the sheet draws them: each thread where it began, among the chat's lines. */
  hxLines(sessionLines, busy) {
    const W = window.FoxyWallet;
    const hc = this.hcNow();
    let threads = [];
    try { threads = (W && W.helpThreads) ? (W.helpThreads() || []) : []; } catch (e) { threads = []; }
    const blocks = threads.map((th) => ({ t: th.t, th })).concat(sessionLines.map((l, i) => ({ t: l.t || 0, l, i, last: i === sessionLines.length - 1 })));
    blocks.sort((a, b) => a.t - b.t);
    const out = [];
    blocks.forEach((b) => {
      if (b.th) { this.hxThreadRows(b.th, hc, out); return; }
      out.push(this.hxRow(b.l, { last: b.last && !busy, key: 's' + b.l.id + '-' + b.i }));
    });
    return out;
  }

  hxThreadRows(th, hc, out) {
    const closed = th.st === 'closed';
    const open = !closed || !!(hc.expanded || {})[th.c];
    const head = this.hxT(this.hxKindWord(th.k));
    if (closed) {
      out.push(this.hxBlank({ key: 'f' + th.c, fold: true, at: th.c, foldRot: open ? 'rotate(90deg)' : 'rotate(0deg)',
        foldText: th.c + ' · ' + head + ' · ' + this.hxT('CLOSED') + ' · ' + this.hxDay(th.cd || th.a), foldTap: () => this.hxFold(th.c) }));
      if (!open) return;
    } else {
      out.push(this.hxBlank({ key: 'h' + th.c, sys: true, at: th.c, sysText: th.c + ' · ' + head }));
    }
    th.l.forEach((l, i) => {
      out.push(this.hxRow({ who: l.w, text: l.x, title: l.h || '', warn: !!l.wr, date: l.d || this.hxDay(l.t), sg: l.sg, q: l.q, n: l.n },
        { key: 't' + th.c + '-' + i, code: th.c, at: l.w === 'team' ? th.c + '-' + i : '' }));
    });
  }

  hxBlank(over) {
    return Object.assign({ key: '', at: '', sys: false, sysText: '', fold: false, foldText: '', foldTap: () => {}, foldRot: 'rotate(0deg)',
      bubble: false, team: false, teamWord: 'FOXY TEAM', reqHead: 'THE TEAM ASKS FOR', reqBodyHead: "WHAT'S SENT", date: '', safe: '', text: '', style: '', textStyle: '', title: '', hasTitle: false, titleInk: 'var(--ink)',
      standIn: false, standInText: '', next: [], chips: [], hasChips: false, sub: '', hasSub: false, opens: false, open: () => {},
      openLabel: '' }, this.hxReqVals(null, null), over);
  }

  hxRow(l, o) {
    const who = l.who;
    if (who === 'sys') return this.hxBlank({ key: o.key, sys: true, sysText: String(l.text || ''), at: o.at || '' });
    const styles = {
      you: 'background:var(--acc);color:#fff;align-self:flex-end;border-radius:22px 22px 6px 22px',
      pay: 'background:rgba(var(--ink-rgb),.06);border:1.5px solid var(--acc);color:var(--ink);align-self:flex-end;border-radius:22px 22px 6px 22px',
      team: 'background:rgba(var(--frost-rgb),.12);border:1.5px solid rgba(var(--frost-rgb),.45);color:var(--ink);align-self:flex-start;border-radius:22px 22px 22px 6px',
      foxy: 'background:rgba(var(--ink-rgb),.08);color:var(--ink);align-self:flex-start;border-radius:22px 22px 22px 6px',
    };
    const showChips = (o.last || l.keep) && Array.isArray(l.chips) && l.chips.length > 0;
    const chips = showChips ? l.chips.map((c) => ({ label: c.label, sub: c.sub || '', tap: c.tap,
      edge: c.red ? 'var(--bad)' : c.orange ? '#FFA24D' : c.go ? 'var(--acc)' : 'rgba(var(--ink-rgb),.28)',
      bg: c.go ? 'rgba(var(--acc-rgb,232,98,42),.16)' : 'transparent' })) : [];
    /* (review M2) FOXY TEAM, its badge and its safety line only for a message whose team signature the phone checked; a
     * plain reply is drawn as plain words under "Reply (not verified)", and can carry no request */
    const signed = who === 'team' && l.sg === true;
    const plain = who === 'team' && !signed;
    const req = signed && l.q ? this.hxReqVals(o.code, l.q) : this.hxReqVals(null, null);
    const title = plain ? this.hxT('Reply (not verified)') : (l.title || '');
    return this.hxBlank(Object.assign({
      key: o.key, at: o.at || '', bubble: true, team: signed, date: signed ? String(l.date || '') : '',
      safe: signed ? this.hxT('Foxy never asks for your words, keys or money.') : '',
      text: String(l.text || ''), style: (plain ? styles.foxy : (styles[who] || styles.foxy)) + (l.mono ? ';max-width:100%' : ''),
      textStyle: l.mono ? 'font-family:DM Mono,ui-monospace,monospace;font-size:12px;line-height:1.4;word-break:break-all;max-height:320px;overflow-y:auto' : '',
      title, hasTitle: !!title, titleInk: who === 'pay' || plain ? 'var(--ink)' : l.warn ? '#F7A94A' : 'var(--frost-ink,#BFE3EC)',
      standIn: !!l.standIn, standInText: l.why || this.hxT('STORED ANSWER · THE CHAT WAS NOT REACHED'),
      next: (o.last && l.next) ? l.next.map((q, k) => ({ q, tap: () => this.hcAsk(q, 'choice', (l.nextKeys || [])[k]) })) : [],
      chips, hasChips: chips.length > 0,
      // (Build 34) a finding's payment, named as HISTORY names it; the card's tap opens that payment's detail (`hxFinding`)
      sub: String(l.sub || ''), hasSub: !!l.sub, opens: typeof l.open === 'function',
      open: typeof l.open === 'function' ? l.open : () => {}, openLabel: typeof l.open === 'function' ? this.hxT('SEE THE PAYMENT') : '',
    }, req));
  }

  /* The chat's box while a flow waits for words: the report's "What happened?", or a paste card's text. True when it took
   * them (nothing goes to the chat server). */
  hxTyped(text) {
    const w = this.hcNow().await;
    if (!w) return false;
    if (w.kind === 'report') { this.hcSet({ draft: '' }); this.hxWords(text); return true; }
    if (w.kind === 'paste') { this.hcSet({ draft: '' }); this.hxPasteGo(text, w.go); return true; }
    return false;
  }

  /* The home banner FOXY REPLIED and the menu's count: the team's lines not yet seen; the banner opens the chat at the newest. */
  hxOpenAt(code) {
    // (Build 34) the thread a reply's watch keeps to while the chat stays open (26x-report-replies.js `rpWatchCase`)
    if (code && !(this.hcNow().open)) this._hxFocus = String(code);
    this.hxShow();
    const W = window.FoxyWallet;
    const un = (W && W.helpUnseen) ? (W.helpUnseen() || []) : [];
    const hit = un.filter((u) => !code || u.c === code).pop();
    this.hcSet(h => ({ expanded: Object.assign({}, h.expanded || {}, code ? { [code]: true } : {}) }));
    setTimeout(() => {
      const el = this._hcList;
      const at = hit ? hit.c + '-' + hit.i : '';
      const node = el && at && el.querySelector ? el.querySelector('[data-help-at="' + at + '"]') : null;
      try { if (node && node.scrollIntoView) node.scrollIntoView({ block: 'start' }); } catch (e) { /* drawn later */ }
      this.hxSeen();
    }, 60);
  }

  hxSeen() {
    const W = window.FoxyWallet;
    if (W && W.helpSeen && W.helpSeen() && this.rpRepliesChanged) this.rpRepliesChanged();
  }
