  /* ---- REPORT A PROBLEM: replies (Build 33; 08r-problem-reply.js, docs/PROBLEM-REPORTS.md "Replies") -----------------
   *
   * The team can answer a report. The phone asks for the answer by itself (`rpReplyKick`), once per opening (a launch
   * or a return): a random 1 to 10 minutes after Foxy comes to the front (RP_REPLY_DELAY_MIN_MS to RP_REPLY_DELAY_MAX_MS),
   * never on the launch's path, and only while Foxy stays in front (`rpReplyStop` as it is put away). Then once home is
   * up, the lock is off, Tor is up and no money moves (`rpReplyQuiet`); a phone not ready then asks again later in the
   * same visit, RP_REPLY_TRIES times at most. The wallet asks about one case, picked at random, at most once an hour.
   * A beta batch within two minutes, either side, makes the phone say not now (`spacing`): asked again RP_REPLY_SPACED_MS
   * on. Review M1: lookups that came at a fixed time after each opening, all cases together and beside the beta batch,
   * would let a logging collector tie a phone's cases to each other, to its beta weekly tag and to its opening times.
   * A person whose visits are short (under a minute) gets replies later: only a visit that lasts past the delay asks.
   *
   * A reply shows on home's banner, FOXY REPLIED and the case code, until it is opened; as a dot on the menu button and
   * a count on HELP's MY SUPPORT REPORTS row (`rpUnseenCount`), until each is opened; in MY SUPPORT REPORTS' list (SENT,
   * NEW REPLY, then REPLIED); and on the case itself (`rpOpenCase`): what was sent (its date, the payment, the person's
   * words), then the reply as plain text, as the team wrote it, with a fixed line under it that Foxy never asks for
   * words, keys or money (review L2). */
  RP_REPLY_DELAY_MIN_MS = 60000;
  RP_REPLY_DELAY_MAX_MS = 600000;
  RP_REPLY_AGAIN_MS = 30000;
  RP_REPLY_SPACED_MS = 150000;
  RP_REPLY_TRIES = 20;

  // nothing moves money, and no tap or card is under way
  rpReplyQuiet() {
    const W = window.FoxyWallet;
    return !((this.moneyBusy && this.moneyBusy()) || this._tapTalking || this.state.tapArmed || (W && W.cardSheetUp && W.cardSheetUp()));
  }

  // home is up (past the lock and the launch screen), Foxy in front, Tor is up, and nothing moves money
  rpReplyReady() {
    const W = window.FoxyWallet;
    const G = window.FoxyGate;
    const p = W && W.privacy ? W.privacy() : null;
    return !!this.state.walletLive && !this._pinLocked && !this._putAway && !(G && G.visible && G.visible())
      && !!p && p.tor === 'up' && p.network !== 'none' && !p.offline && this.rpReplyQuiet();
  }

  // the wait before this opening's lookup: uniform between the two, from the phone's random source
  rpReplyDelay() {
    const b = new Uint8Array(4);
    window.crypto.getRandomValues(b);
    const u = ((b[0] * 256 + b[1]) * 256 + b[2]) * 256 + b[3];
    return this.RP_REPLY_DELAY_MIN_MS + Math.floor(u / 4294967296 * (this.RP_REPLY_DELAY_MAX_MS - this.RP_REPLY_DELAY_MIN_MS + 1));
  }

  /* `first` (a launch or a return): a new opening, its one lookup after `rpReplyDelay`. Otherwise this opening's lookup
   * now, or later if the phone is not ready. One timer at a time; none with no case kept; one lookup asked per opening. */
  rpReplyKick(first, tries) {
    clearTimeout(this._rpReplyT);
    this._rpReplyT = null;
    const W = window.FoxyWallet;
    if (!W || !W.problemReplyCheck || !W.problemCases) return;
    if (first) { this._rpReplyOpen = (this._rpReplyOpen || 0) + 1; this._rpReplyAsked = false; }
    const open = this._rpReplyOpen;
    if (this._rpReplyAsked) return;
    const n = tries || 0;
    const rpReplyLater = (ms) => {
      if (n < this.RP_REPLY_TRIES) this._rpReplyT = setTimeout(() => { if (open === this._rpReplyOpen) this.rpReplyKick(false, n + 1); }, ms);
    };
    if (first) { this._rpReplyT = setTimeout(() => { if (open === this._rpReplyOpen) this.rpReplyKick(false, 0); }, this.rpReplyDelay()); return; }
    if (!(W.problemCases() || []).length) return;
    if (!this.rpReplyReady()) { rpReplyLater(this.RP_REPLY_AGAIN_MS); return; }
    this._rpReplyAsked = true;
    Promise.resolve(W.problemReplyCheck({ busy: () => !this.rpReplyQuiet() })).then((r) => {
      if (r && r.found) this.rpRepliesChanged();
      if (open !== this._rpReplyOpen || !r) return;
      if (r.skipped === 'busy' || r.skipped === 'spacing') {
        this._rpReplyAsked = false;
        rpReplyLater(r.skipped === 'busy' ? this.RP_REPLY_AGAIN_MS : this.RP_REPLY_SPACED_MS);
      }
    }, () => {});
  }

  // Foxy put away: this opening's lookup is not asked (a return starts a new one)
  rpReplyStop() {
    clearTimeout(this._rpReplyT);
    this._rpReplyT = null;
    this._rpReplyOpen = (this._rpReplyOpen || 0) + 1;
  }

  rpRepliesChanged() {
    this._rpUnseen = null;
    this._rpUnseenN = undefined;
    this.setState({ rpReplies: (this.state.rpReplies || 0) + 1 });
  }

  // the newest case with a reply not yet opened, or null (read again only when a reply arrives or is opened)
  rpUnseen() {
    if (this._rpUnseen !== undefined && this._rpUnseen !== null && this._rpUnseenAt === this.state.rpReplies) return this._rpUnseen || null;
    const W = window.FoxyWallet;
    // (Build 34) the team's newest line not yet seen in ASK FOXY's threads (08s-help.js `helpUnseen`)
    const un = (W && W.helpUnseen) ? (W.helpUnseen() || []) : null;
    const list = (W && W.problemCases) ? (W.problemCases() || []) : [];
    const hit = un ? (un.length ? { c: un[un.length - 1].c } : null) : (list.slice().reverse().find((c) => c && c.r && c.n) || null);
    this._rpUnseen = hit || false;
    this._rpUnseenAt = this.state.rpReplies;
    return hit;
  }

  /// How many replies wait unopened: the menu button's dot and MY SUPPORT REPORTS' count (read again only when a reply
  /// arrives or is opened, as `rpUnseen`).
  rpUnseenCount() {
    if (this._rpUnseenN !== undefined && this._rpUnseenNAt === this.state.rpReplies) return this._rpUnseenN;
    const W = window.FoxyWallet;
    let n = 0;
    try {
      n = (W && W.helpUnseen) ? (W.helpUnseen() || []).length
        : ((W && W.problemCases && W.problemCases()) || []).filter((c) => c && c.r && c.n).length;
    } catch (e) { n = 0; }
    this._rpUnseenN = n;
    this._rpUnseenNAt = this.state.rpReplies;
    return n;
  }

  /// A payment as MY SUPPORT REPORTS shows what was sent: its date, its direction and amount.
  rpPayLine(p) {
    if (!p || typeof p !== 'object') return '';
    const when = Number(p.t) > 0 ? new Date(Number(p.t) * 1000).toISOString().slice(0, 16).replace('T', ' ') : '';
    const unit = typeof p.u === 'string' && p.u ? p.u : 'sat';
    // as the app says amounts elsewhere (26x-report-problem.js `rpMoney`; review of b33/ux1, L3)
    const amt = Number(p.amt) >= 0 && p.amt != null ? this.rpMoney(p.amt, unit, p.dir) : '';
    return [when, amt].filter(Boolean).join(' · ');
  }

  /* One case: from the list (back returns to it) or from home's banner (back goes home). Opening it marks its reply read. */
  rpOpenCase(code, fromList) {
    const W = window.FoxyWallet;
    const c = ((W && W.problemCases && W.problemCases()) || []).find((x) => x && x.c === code);
    if (!c) return;
    if (c.r && c.n && W.problemReplySeen) { W.problemReplySeen(code); this._rpUnseen = null; this._rpUnseenN = undefined; }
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
    const pay = cs ? this.rpPayLine(cs.pay) : '';
    return {
      rpCaseShown: on,
      rpCaseCode: cs ? String(cs.c) : '',
      rpCaseDate: cs ? new Date(cs.t * 1000).toISOString().slice(0, 10) : '',
      // what was sent: the payment and the person's own words, as they went (08q-problem.js `problemSentOf`; not translated)
      rpSentHead: 'WHAT WAS SENT',
      rpSentPayShown: !!pay,
      rpSentPay: pay,
      rpSentWordsShown: !!(cs && typeof cs.w === 'string' && cs.w),
      rpSentWords: cs && typeof cs.w === 'string' ? cs.w : '',
      rpSentNone: 'No note.',
      rpSentNoneShown: !!cs && !(typeof cs.w === 'string' && cs.w),
      rpReplyShown: !!(cs && cs.r),
      // (Build 34 audit H6) a case's own reply is Build 33's plain one, never signed: said so, as in the chat (26x-help-flows.js)
      rpReplyHead: 'Reply (not verified)',
      rpReplyDate: cs && cs.r ? String(cs.rd || '') : '',
      // as the team wrote it: drawn as text, never as markup, and not run through the translator (foxy-render.js RAW_BINDINGS)
      rpReplyText: cs && cs.r ? String(cs.r) : '',
      rpNoReplyShown: !!(cs && !cs.r),
      // under every reply, whatever it says (review L2): the team never asks for these
      rpReplySafe: 'Foxy never asks for your words, keys or money.',
      // (the truth: looked for only while Foxy stays open, 1 to 10 minutes after it comes to the front: `rpReplyKick`)
      rpNoReply: 'No reply yet. Foxy looks while the app is open, a few minutes after you open it.',
      // home's banner
      rpReplyBannerShown: !!unseen,
      rpReplyBanner: 'FOXY REPLIED',
      rpReplyBannerCode: unseen ? String(unseen.c) : '',
      // (Build 34) the chat, at that message (26x-help-flows.js `hxOpenAt`)
      rpReplyBannerTap: () => { if (unseen) { if (this.hxOpenAt) this.hxOpenAt(String(unseen.c)); else this.rpOpenCase(String(unseen.c), false); } },
      // the menu button's dot while a reply from Foxy waits unopened
      menuReplyDot: (sc === 'home' || sc === 'flashcard') && this.rpUnseenCount() > 0,
    };
  }
