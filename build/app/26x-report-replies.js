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
    // (Build 34) and the quick asks of a screen that shows a case: none from the background
    if (this.rpWatchStop) this.rpWatchStop();
    clearTimeout(this._rpReplyT);
    this._rpReplyT = null;
    this._rpReplyOpen = (this._rpReplyOpen || 0) + 1;
  }

  /* ---- (Build 34, the keeper's ask) a reply reaches the phone quickly while the person looks for it ----------------------
   *
   * While a screen that shows a case waiting on the team is in front (the case, MY SUPPORT REPORTS' list, or ASK FOXY with
   * its threads: `rpWatchOn`), Foxy in front, past the lock, the phone asks about it every RP_WATCH_MS[0] (10 s), a small
   * random wait added (RP_WATCH_JITTER_MS), each lookup only once the one before is back; after RP_WATCH_STEP_MS (2 min)
   * with nothing, every 20 s, then every 30 s. It stops as the screen goes or Foxy is put away (`rpWatchStop`, from
   * `putAway`), and once nothing on the screen waits (the reply came: shown at once, the screen drawn again). Each lookup is
   * the opening's own (08r-problem-reply.js `problemReplyWatch`): the secret alone, its proof of work, a circuit of its own,
   * and the phone's two minutes from a beta batch (`OnionSpacing`: a lookup it refuses is no lookup, asked again at the
   * next step). One case a lookup: with more than one waiting on the screen, one picked at random each time. Nothing while
   * money moves, Tor is not up, or the screen is behind the lock or the gate. Nothing new on the launch's path or while
   * Foxy is away: the watch starts only from a screen the person opened. */
  RP_WATCH_MS = [10000, 20000, 30000];
  RP_WATCH_STEP_MS = 120000;
  RP_WATCH_JITTER_MS = 2000;

  // the screen in front shows cases that may wait on the team: their codes (none when nothing such is in front)
  rpWatchShown() {
    const W = window.FoxyWallet;
    if (!W || !W.problemReplyWatch || !W.problemCases) return [];
    if (!this.state.walletLive || this._pinLocked || this._putAway) return [];
    const G = window.FoxyGate;
    if (G && G.visible && G.visible()) return [];
    let codes = [];
    if (this.state.screen === 'reportProblem') {
      const r = this.rpNow();
      if (r.view === 'case' && r.caseCode) codes.push(String(r.caseCode));
      else if (r.view === 'list') codes = codes.concat((W.problemCases() || []).map((c) => c && String(c.c)));
    }
    if (this.hcNow && this.hcNow().open && W.helpThreads) {
      let th = [];
      try { th = W.helpThreads() || []; } catch (e) { th = []; }
      codes = codes.concat(th.filter((x) => x && x.st !== 'closed').map((x) => String(x.c)));
    }
    return codes.filter(Boolean);
  }

  // what decides the watch, cheaply (no store read): the screen, the case on it, the chat open or not, Foxy in front
  rpWatchKey() {
    if (!this.state.walletLive || this._pinLocked || this._putAway) return '';
    const r = this.state.screen === 'reportProblem' ? this.rpNow() : null;
    const view = r && (r.view === 'case' || r.view === 'list') ? r.view + ':' + (r.view === 'case' ? String(r.caseCode || '') : '') : '';
    let chat = '';
    if (this.hcNow && this.hcNow().open) {
      // the threads as the chat draws them on every render (08s-help.js `helpThreads`, read again only when the store changed):
      // an answer to the team's request, or a new line, and the watch looks again
      const W = window.FoxyWallet;
      let th = [];
      try { th = (W && W.helpThreads) ? (W.helpThreads() || []) : []; } catch (e) { th = []; }
      chat = 'chat:' + th.map((x) => {
        const l = x && x.l && x.l[x.l.length - 1];
        return x.c + x.st + x.l.length + (l && l.q ? l.q.s : '');
      }).join(',');
    }
    if (!view && !chat) return '';
    return view + '|' + chat + '|' + (this.state.rpReplies || 0);
  }

  /* After every update (19-update-keypad-balance.js `componentDidUpdate`) and as Foxy comes back: a watch starts when such a
   * screen comes up, and stops as it goes. Compares one short key: nothing read from the store. */
  rpWatchSync() {
    const key = this.rpWatchKey();
    if (key === (this._rwKey || '')) return;
    this._rwKey = key;
    if (!key) { this.rpWatchStop(); return; }
    // a new screen (or a reply in): the step starts again; the first ask at once, but never sooner than a step after the last
    this._rwStart = Date.now();
    this.rpWatchNext(true);
  }

  // the wait before the next ask: 10 s, 20 s after two minutes with nothing, then 30 s; a small random wait added
  rpWatchJitter() {
    const b = new Uint8Array(2);
    window.crypto.getRandomValues(b);
    return Math.floor((b[0] * 256 + b[1]) / 65536 * (this.RP_WATCH_JITTER_MS + 1));
  }

  rpWatchStep() {
    const since = Date.now() - (this._rwStart || Date.now());
    return this.RP_WATCH_MS[Math.min(this.RP_WATCH_MS.length - 1, Math.max(0, Math.floor(since / this.RP_WATCH_STEP_MS)))];
  }

  rpWatchWait() { return this.rpWatchStep() + this.rpWatchJitter(); }

  rpWatchNext(first) {
    clearTimeout(this._rwT);
    const gen = this._rwGen = (this._rwGen || 0) + 1;
    // first: at once (the small random wait), but a screen opened again soon after waits until the last ask is a step behind
    const ms = first ? Math.max(this.rpWatchJitter(), (this._rwLast || 0) + this.rpWatchStep() - Date.now()) : this.rpWatchWait();
    this._rwT = setTimeout(() => { if (gen === this._rwGen) this.rpWatchTick(gen); }, Math.max(0, ms));
  }

  rpWatchTick(gen) {
    this._rwT = null;
    const W = window.FoxyWallet;
    if (!this._rwKey || this.rpWatchKey() !== this._rwKey) { this.rpWatchSync(); return; }
    const waiting = (W && W.problemWaiting) ? (W.problemWaiting(this.rpWatchShown()) || []) : [];
    // nothing on the screen waits on the team (the reply came): no more asks until the screen changes
    if (!waiting.length) return;
    // Tor down, a payment, a tap or a card: not now, asked again at the next step
    if (!this.rpReplyReady()) { this.rpWatchNext(false); return; }
    const b = new Uint8Array(4);
    window.crypto.getRandomValues(b);
    const code = waiting[Math.floor((((b[0] * 256 + b[1]) * 256 + b[2]) * 256 + b[3]) / 4294967296 * waiting.length)];
    this._rwLast = Date.now();
    Promise.resolve(W.problemReplyWatch(code, { busy: () => !this.rpReplyQuiet() })).then((r) => {
      if (r && r.found) {
        // shown at once: the case's screen marks it read; the chat, open, marks its lines seen (26x-help-flows.js `hxSeen`)
        const rp = this.state.screen === 'reportProblem' ? this.rpNow() : null;
        if (rp && rp.view === 'case' && rp.caseCode === code && W.problemReplySeen) W.problemReplySeen(code);
        if (this.hcNow && this.hcNow().open && this.hxSeen) this.hxSeen();
        this.rpRepliesChanged();
        return;
      }
      if (gen === this._rwGen && this._rwKey) this.rpWatchNext(false);
    }, () => { if (gen === this._rwGen && this._rwKey) this.rpWatchNext(false); });
  }

  // the screen went, or Foxy was put away: no more asks (a lookup already out finishes; nothing follows it)
  rpWatchStop() {
    clearTimeout(this._rwT);
    this._rwT = null;
    this._rwGen = (this._rwGen || 0) + 1;
    this._rwKey = '';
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
      // (the truth: looked for while Foxy stays open, 1 to 10 minutes after it comes to the front: `rpReplyKick`; and, Build 34,
      // every 10 to 30 s while this screen is up and the case waits: `rpWatchSync`. The words are kept as they were: a new
      // sentence would need all 34 languages, and these are still true)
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
