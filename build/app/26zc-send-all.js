  /* ---- SEND ALL: empty the mints and currencies ticked, to one place (the keeper's design, 2026-12-09) ----------------------
   *
   * The wallet's half is build/wallet/08s-send-all.js (`sendAllPlan`, `sendAllRun`, `sendAllState`). Screens, all existing ones:
   *
   *   MENU > MINTS > SEND ALL .... the mint list's rows (`tillList: 'sendall'`, `saListVals`): each mint and currency with
   *                                money, its balance and a tick, all ticked; NOT INCLUDED under them, with why; NEXT.
   *   NEXT ....................... the SEND screen in SEND ALL's mode (the keeper's final shape, 10 Dec): the camera, PASTE,
   *                                TYPE, CONTACTS, BANK ACCOUNT, MAKE ECASH; FOXY CARD hidden (Build 35). What is read is a
   *                                destination (`saAccept`): a Lightning address or LNURL (paid from each mint, split to its
   *                                cap), an Ecash ID (EACH AS IT IS or GATHER FIRST), a bitcoin address (gathered at one mint
   *                                that sends on chain; under its least every balance is listed as not included), or an
   *                                invoice. An invoice for anything but exactly what everything makes goes to PASTE AN INVOICE
   *                                ('saExact', `saExactSpec`): ASK FOR EXACTLY ₿ N, the gathering's fee, COPY AMOUNT, PASTE
   *                                and SCAN at the foot. CONTACTS: an Ecash ID or a Lightning address. BANK ACCOUNT: Strike and
   *                                Cash App by their address, River by an exact invoice.
   *     MAKE ECASH ............... KEEP THEM AT EACH MINT or GATHER THEM AT ONE MINT (its fee said; which mint next), on the list's
   *                                rows (`saStep`, `saBack`). It ends on the token screen, one code a mint ("TOKEN 1 OF 3"),
   *                                COPY, SHARE, TAKE IT BACK, NEXT TOKEN / DONE at the foot.
   *   the confirmation ........... 'saConfirm' (`saSpec`): what they get in large type, the full destination, what leaves,
   *                                the conversion fee for dollars, the network fees, each mint's part, what stays and why.
   *                                SEND ALL asks Face ID (or the phone's passcode) first.
   *   sending and sent ........... 'saDone' (`saDoneSpec`): each payment as it goes, then what went and what stayed. Tokens:
   *                                SHOW TOKEN for each, and DONE asks whether every one was saved.
   *   a run cut short ............ opening SEND ALL again shows the last run's report first, until OK. */

  SA_SCREENS = ['switchMint', 'sendHow', 'sendType', 'contacts', 'saConfirm', 'saExact', 'saDone', 'bankAsk', 'tokenOut'];

  // SEND ALL's mode is on only while its screens are (`syncSendAll`, from the update)
  saMode() { return !!(this.state && this.state.saOn); }

  syncSendAll() {
    const s = this.state;
    if (!s.saOn) return;
    if (this.SA_SCREENS.indexOf(s.screen) < 0) { this.setState({ saOn: false, saPlan: null }); return; }
    // back from BANK ACCOUNT's list of exchanges to the pick list: the pick list again, not switching
    if (s.screen === 'switchMint' && !s.bankPick && s.tillList !== 'sendall') this.setState({ tillList: 'sendall' });
    // on the SEND screen, MAKE ECASH's steps start again, so back from it is the pick list as it was
    if (s.screen === 'sendHow' && s.saStep && s.saStep !== 'pick') this.setState({ saStep: 'pick', saSteps: [] });
  }

  saKey(m, u) { return String(m || '').replace(/\/+$/, '') + '|' + (u || 'sat'); }

  // MENU > MINTS > SEND ALL
  saOpen() {
    const W = window.FoxyWallet;
    if (!W || !W.sendAllSources) return;
    const last = W.sendAllState ? W.sendAllState() : null;
    if (W.sendAllRunning && W.sendAllRunning()) { this.setState(p => ({ screen: 'saDone', stack: p.stack.concat([p.screen]), saRun: last, saOn: true })); return; }
    // the last run, cut short or not seen to its end: its report first
    if (last && last.state === 'stopped') { this.setState(p => ({ screen: 'saDone', stack: p.stack.concat([p.screen]), saRun: last, saOn: true })); return; }
    if (this.offlineNow && this.offlineNow()) { this.offlineNo('Sending everything'); return; }
    const src = W.sendAllSources();
    if (!src.piles.length) { this.toast('There is no money to send.', true); return; }
    this.goSwitchMint({ tillList: 'sendall', saOn: true, saTick: src.piles.map((p) => this.saKey(p.m, p.u)), saPlan: null, saRun: null,
      saStep: 'pick', saSteps: [], saKind: '', saGather: false, saGatherAt: '', saAsk: -1, saTokIx: 0 });
  }

  saFig(n, u) { return this.state.hidden ? '••••' : this.unitFigure(n, u); }

  SA_WHY = {
    locked: 'Locked: it cannot be spent as it is.', sending: 'On its way out already.', held: 'Held until the mint answers.',
    unclaimed: 'Arrived, not claimed yet.', arriving: 'Still arriving.', mint: 'The mint did not answer or said no.',
    fees: 'Too small to send after fees.', 'below-min': 'Less than that address takes.', 'no-locks': 'This mint cannot lock to an Ecash ID.',
    'no-price': 'No dollar price from this mint yet.', 'too-big': 'Not enough for that invoice.', 'invoice-smaller': 'The invoice was for less.',
    'below-onchain-min': 'Less than the mint sends on chain.', waiting: 'A payment is still with the mint.', stopped: 'SEND ALL stopped.',
    elsewhere: 'Foxy had moved to another mint. Nothing was sent from it.',
    reserve: 'Kept back for network fees that were not needed. The invoice was already made, so it stays here.',
    'move-change': 'Change from moving it. The invoice was already made, so it stays here.',
    'usd-here': 'Dollars at the mint it gathers at. Swap them to bitcoin first.',
    'onchain-no': 'The mint would not quote this on-chain payment.',
  };
  saWhy(w) { return this.SA_WHY[w] || 'Not sent.'; }

  /* A payment row that is SEND ALL's own (a crossing's landing, a move's melt, a leg's payment): its screen reports it, so
   * no RECEIVED or SENT is raised for it (12-receive.js `announcePayment`). While the run goes, every payment out is the
   * run's (its hold on the visit keeps any other waiting); a payment in, and anything once the run has ended (its report
   * up), is the run's only when the wallet says so (`sendAllOwns`), so another payment out is said (outside audit #2,
   * low: with the report up, every payment out was taken for the run's). */
  saOwnsEv(ev) {
    const W = window.FoxyWallet;
    if (!ev || !W) return false;
    const h = String(ev.hash || '');
    // a SEND ALL token claimed later, or a request paid, is never the run's own: it says SENT on its own screen (review M1)
    if (/^(tokenclaim|request)-/.test(h)) return false;
    if (h && W.sendAllOwns && W.sendAllOwns(h)) return true;
    return !!(W.sendAllRunning && W.sendAllRunning()) && ev.dir !== 'in';
  }

  // the pick list: the mint list's rows
  saListVals() {
    const s = this.state;
    if (s.saStep && s.saStep !== 'pick') return this.saStepVals();
    const W = window.FoxyWallet;
    const src = W && W.sendAllSources ? W.sendAllSources() : { piles: [], out: [] };
    const ticked = s.saTick || [];
    const row = (o) => Object.assign({
      dim: '1', down: false, downText: '', tint: 'var(--acc)', logo: 'none', busy: false, bg: 'var(--surface)',
      border: 'rgba(var(--ink-rgb),.12)', ink: 'rgba(var(--ink-rgb),.55)',
    }, o, { initial: String(o.name || '?').slice(0, 1).toUpperCase() });
    const rows = src.piles.map((p) => {
      const k = this.saKey(p.m, p.u);
      const on = ticked.indexOf(k) >= 0;
      return row({ name: this.mintNameOf(p.m) + ' · ' + this.unitWord(p.u), host: this.saFig(p.amt, p.u), here: on, notHere: !on, text: '',
        bg: on ? 'rgba(var(--acc-rgb),.1)' : 'var(--surface)', border: on ? 'rgba(var(--acc-rgb),.7)' : 'rgba(var(--ink-rgb),.12)',
        tap: () => this.saToggle(k) });
    });
    const past = src.out.map((o) => row({ name: this.mintNameOf(o.m) + ' · ' + this.unitWord(o.u), host: this.saWhy(o.why), dim: '0.7',
      here: false, notHere: true, text: this.saFig(o.amt, o.u), tap: () => {} }));
    return {
      title: 'SEND ALL',
      line: 'Tick what to empty. Everything ticked goes, down to zero.',
      rows, past, pastLabel: 'NOT INCLUDED',
      add: { shown: false, label: '', tap: () => {} },
      next: { shown: true, on: ticked.length > 0, label: 'NEXT', tap: () => this.saNext() },
    };
  }

  saToggle(k) {
    const t = (this.state.saTick || []).slice();
    const i = t.indexOf(k);
    if (i >= 0) t.splice(i, 1); else t.push(k);
    this.setState({ saTick: t });
  }

  saPicks() {
    return (this.state.saTick || []).map((k) => { const i = k.lastIndexOf('|'); return { m: k.slice(0, i), u: k.slice(i + 1) }; });
  }

  // NEXT: the SEND screen, in SEND ALL's mode (the keeper's final shape, 10 Dec)
  saNext() {
    if (!(this.state.saTick || []).length) { this.toast('Tick at least one.', true); return; }
    this.setState(p => ({ screen: 'sendHow', stack: p.stack.concat([p.screen]), flow: 'send', saOn: true, saKind: '', saStep: 'pick', saSteps: [] }));
  }

  // a step of MAKE ECASH's choice, on the list's rows; back is the step before (`saBack`), and off the first, the SEND screen
  saStepTo(step, extra) {
    this.setState(p => Object.assign({ saStep: step, saSteps: (p.saSteps || []).concat([p.saStep || 'pick']) }, extra || {}));
  }

  saBack() {
    const s = this.state;
    if (!s.saOn || s.screen !== 'switchMint' || s.tillList !== 'sendall' || !(s.saSteps || []).length) return false;
    const steps = s.saSteps.slice();
    this.setState({ saStep: steps.pop(), saSteps: steps });
    return true;
  }

  /* MAKE ECASH's rows: KEEP THEM AT EACH MINT, or GATHER THEM AT ONE MINT with its fee, then which mint. Each row: its words, the
   * line under them, and what a tap does. To change the choices, change these. */
  saStepVals() {
    const s = this.state;
    const row = (name, host, tap, o) => Object.assign({ name, host, tap, dim: '1', down: false, downText: '', tint: 'var(--acc)', logo: 'none',
      busy: false, bg: 'var(--surface)', border: 'rgba(var(--ink-rgb),.12)', ink: 'rgba(var(--ink-rgb),.55)', here: false, notHere: true, text: '',
      initial: String(name || '?').slice(0, 1).toUpperCase() }, o || {});
    const none = { shown: false, label: '', tap: () => {} };
    const L = (title, line, rows) => ({ title, line, rows, past: [], add: none, next: none });
    const fee = (f) => (f && (f.sat > 0 || f.usd > 0) ? this.saFigs(f) : '');
    if (s.saStep === 'ecash') {
      const f = fee(s.saGatherFee);
      // "No fees" only where every mint ticked says it charges none (review L4); otherwise its fee, or that there may be one
      const k = this.saKeepFee();
      const keep = k.free ? 'One for each mint and currency. No fees.'
        : k.fee ? 'One for each mint and currency. Fee about ' + k.fee + '.' : 'One for each mint and currency, less any fee its mint charges.';
      return L('MAKE ECASH', '', [
        row('KEEP THEM AT EACH MINT', keep, () => this.saDest({ kind: 'token', gather: false })),
        row('GATHER THEM AT ONE MINT', f ? 'Moved to one mint first. Fee about ' + f + '.' : s.saGatherFee === null ? 'Working out the fee…' : 'Moved to one mint first, with the fees of moving.',
          () => this.saStepTo('gatherAt', { saGather: true })),
      ]);
    }
    if (s.saStep === 'gatherAt') {
      const seen = {};
      const mints = this.saPicks().map((p) => p.m).filter((m) => (seen[m] ? false : (seen[m] = true)));
      return L('GATHER AT WHICH MINT?', '', mints.map((m) => row(this.mintNameOf(m), m.replace(/^https?:\/\//, ''),
        () => { this.setState({ saGatherAt: m }); this.saDest({ kind: 'token', gather: true }); })));
    }
    return L('SEND ALL', '', []);
  }

  // the fees of a gathering's moves, by unit, from a plan (nothing sent)
  saMoveFees(plan) {
    const f = { sat: 0, usd: 0 };
    ((plan && plan.legs) || []).forEach((l) => { if (l.op === 'move') f[l.u === 'usd' ? 'usd' : 'sat'] += Math.max(0, Math.round(Number(l.fee) || 0)); });
    return f;
  }

  // MAKE ECASH on the SEND screen: keep or gather, the gathering's fee worked out at once (nothing sent)
  saEcashOpen() {
    const W = window.FoxyWallet;
    this.goSwitchMint({ tillList: 'sendall', saStep: 'ecash', saSteps: [], saGather: false, saGatherAt: '', saGatherFee: null });
    if (!W || !W.sendAllPlan) return;
    Promise.resolve(W.sendAllPlan({ kind: 'token', gather: true }, this.saPicks(), { usdPerBtc: this.px ? (this.px() || 0) : 0 }))
      .then((plan) => this.setState({ saGatherFee: this.saMoveFees(plan) }), () => this.setState({ saGatherFee: { sat: 0, usd: 0 } }));
  }

  // what the camera, PASTE or TYPE read, in SEND ALL's mode: a destination, never an amount
  saAccept(t, kind) {
    const W = window.FoxyWallet;
    const k = kind || (W && W.classify ? W.classify(t) : null);
    if (k === 'lnurl') { this.saDest({ kind: 'ln', to: t, ex: this.saBankOf(t) }); return true; }
    if (k === 'invoice') { this.saDest({ kind: 'invoice', to: t }); return true; }
    // (outside audit 2, low) read whole first: a corrupt ID is refused before any balance is gathered for it
    if (k === 'cashuid') { this.saCidCheck(t, '', () => this.saHowAsk('cid', t)); return true; }
    if (k === 'address') { this.saDest({ kind: 'onchain', to: t }); return true; }
    this.toast('SEND ALL pays a Lightning address, an invoice, an Ecash ID or a bitcoin address.', true);
    return false;
  }

  /* An invoice not for exactly what everything ticked makes (none named, too much, or too little): PASTE AN INVOICE FOR EXACTLY
   * ₿ N, the figure from this invoice's own plan (the gathering at one mint and its fee counted), COPY AMOUNT on its pill, PASTE
   * and SCAN at the foot. One for exactly N goes straight on. */
  saExactSpec() {
    const s = this.state;
    const plan = s.saPlan || {};
    const most = Math.max(0, Math.round(Number(plan.askMost) || 0));
    const f = this.saMoveFees(plan);
    const why = plan.refuse === 'no-amount' ? 'That invoice names no amount.' : plan.refuse === 'too-big' ? 'That invoice is for more than all of it.'
      : 'That invoice is for less than all of it.';
    const stack = (f.sat > 0 || f.usd > 0 ? [{ label: 'GATHERING FEE', value: this.saFigs(f) }] : [])
      .concat([{ label: 'ASK FOR EXACTLY', value: this.saFig(most, 'sat'), big: true }]);
    return {
      title: 'PASTE AN INVOICE', stack, warn: why,
      subtitle: f.sat > 0 || f.usd > 0 ? 'Everything is gathered at one mint first, then paid from there.' : 'Make an invoice for exactly this amount, then paste or scan it.',
      from: { label: 'THE AMOUNT', word: 'COPY AMOUNT', go: () => { this.copyText(String(most)); this.toast('Copied'); } },
      close: () => this.back(),
      cta: 'PASTE', ctaTone: 'go', go: () => this.pasteRead((t) => this.saAccept(t), 'Use scan.'),
      secondary: { label: 'SCAN', go: () => this.back() },
    };
  }

  /* (outside audit 2, low) An Ecash ID for SEND ALL, read whole (`cashuIdCheck`: checksum, keys, signature, not this phone's
   * own) before HOW SHOULD IT GO?: one that will not be paid is said so here, and GATHER FIRST never spends a move's fees on
   * it. Nothing opens if the phone locked, or the screen changed, while it was read. */
  saCidCheck(t, name, go) {
    const W = window.FoxyWallet;
    if (!W || !W.cashuIdCheck) { go(); return; }
    const from = this.state.screen;
    Promise.resolve(W.cashuIdCheck(String(t || '').trim())).then((r) => {
      if (this._pinLocked || this.state.screen !== from) return;
      if (r && r.own) { this.cidOwnCard(); return; }
      go();
    }).catch((e) => { if (!this._pinLocked && this.state.screen === from) this.cidBadCard(e); });
  }

  // the exchange BANK ACCOUNT chose, while this is its address
  saBankOf(to) {
    const b = this.state.bank;
    return b && b.ex && String(b.to || '').toLowerCase() === String(to || '').toLowerCase() ? String(b.ex) : '';
  }

  // a contact picked on CONTACTS in SEND ALL's mode
  // a contact picked on CONTACTS in SEND ALL's mode: an Ecash ID asks EACH AS IT IS or GATHER FIRST; an address is Lightning
  saContact(c, typed) {
    if (c && c.cid) { this.saCidCheck(c.handle, c.name, () => this.saHowAsk('cid', c.handle, c.name)); return; }
    const to = c ? c.handle : String(typed || '');
    if (to) this.saDest({ kind: 'ln', to });
  }

  // BANK ACCOUNT's address (Strike): split to the exchange's cap, which its address says
  saBank(ex, addr) { this.setState({ bank: { ex, to: String(addr) } }); this.saDest({ kind: 'ln', to: String(addr), ex }); }

  /* The mints' fees for "each as it is", from their keysets on file (`sendAllKeepFee`): { free, fee } — free only where every
   * mint ticked says it charges nothing; `fee` the figure where it is known and above zero. */
  saKeepFee() {
    const W = window.FoxyWallet;
    const k = W && W.sendAllKeepFee ? W.sendAllKeepFee(this.saPicks()) : { sat: 0, usd: 0, known: false };
    const any = k.sat > 0 || k.usd > 0;
    return { free: !!k.known && !any, fee: any ? this.saFigs(k) : '' };
  }

  /* An Ecash ID or MAKE ECASH: each balance as it is (no fees where the mints charge none, every balance to zero), or gathered at
   * one mint first (one payment, the moves' fees). */
  saHowAsk(kind, to, name) {
    const ecash = kind === 'token';
    const free = this.saKeepFee().free;
    this.blockedCard('saHow', {
      tone: 'ask', title: 'HOW SHOULD IT GO?',
      reason: ecash
        ? (free ? 'Each balance as it is: one token for each mint and currency, no fees. Or gather everything at one mint first: one token, with the fees of moving. To lock it to someone, pick CONTACTS instead.'
          : 'Each balance as it is: one token for each mint and currency, less any fee its mint charges. Or gather everything at one mint first: one token, with the fees of moving. To lock it to someone, pick CONTACTS instead.')
        : (free ? 'Each balance as it is: one payment for each mint and currency, no fees, every balance to zero. Or gather everything at one mint first: one payment, with the fees of moving.'
          : 'Each balance as it is: one payment for each mint and currency, less any fee its mint charges. Or gather everything at one mint first: one payment, with the fees of moving.'),
      retry: 'EACH AS IT IS', go: () => this.saDest({ kind, to: to || '', name: name || '', gather: false }),
      shut: { label: 'GATHER FIRST', pill: true, tap: () => this.saDest({ kind, to: to || '', name: name || '', gather: true }) },
    });
  }

  // the plan for one destination: its quotes asked, nothing sent; then the confirmation
  saDest(dest) {
    const W = window.FoxyWallet;
    if (!W || !W.sendAllPlan || this.state.saBusy) return;
    if (this.offlineNow && this.offlineNow()) { this.offlineNo('Sending everything'); return; }
    this.setState({ saBusy: true });
    this.showMelt('Checking every mint…');
    const opts = Object.assign({ usdPerBtc: this.px ? (this.px() || 0) : 0 }, dest.gather && this.state.saGatherAt ? { target: this.state.saGatherAt } : {});
    Promise.resolve(W.sendAllPlan(dest, this.saPicks(), opts)).then((plan) => {
      this.hideMelt();
      /* An invoice for anything but exactly what everything makes: PASTE AN INVOICE FOR EXACTLY (`saExactSpec`). One made for
       * the figure that screen showed (`saAsk`) goes on while it still fits, though the mints' quotes moved a sat since. */
      const shown = Number(this.state.saAsk) || 0;
      const fits = !!plan && !plan.refuse && (Number(plan.asked) === Number(plan.askMost) || (shown > 0 && Number(plan.asked) === shown));
      const exact = dest.kind === 'invoice' && plan && plan.askMost > 0
        && (plan.refuse === 'no-amount' || plan.refuse === 'too-big' || !fits);
      this.setState(p => ({ saBusy: false, saPlan: plan, screen: exact ? 'saExact' : 'saConfirm', saAsk: exact ? plan.askMost : p.saAsk,
        stack: p.screen === 'saExact' ? p.stack : p.stack.concat([p.screen]) }));
    }, (e) => {
      this.hideMelt();
      this.setState({ saBusy: false });
      this.toast(W.reason ? W.reason(e) : String((e && e.message) || e), true);
    });
  }

  // the destination as the confirmation shows it: in full
  saToText(d) {
    if (!d) return '';
    if (d.kind === 'token') return 'ECASH';
    return (d.name ? d.name + ' · ' : '') + String(d.to || '');
  }

  // sums of one unit's figures, as "₿ 1,234 + $ 5.00"
  saFigs(by) {
    const o = by || {};
    return ['sat', 'usd'].filter((u) => o[u] > 0).map((u) => this.saFig(o[u], u)).join(' + ') || this.saFig(0, 'sat');
  }

  /* The conversion fee of dollars paid out as sats: the cents the invoices cost less what their sats are worth at the market
   * price (0 with no price). */
  saConversion(legs) {
    const px = this.px ? Number(this.px()) || 0 : 0;
    if (!(px > 0)) return 0;
    let n = 0;
    (legs || []).forEach((l) => {
      if (l.u !== 'usd' || l.op === 'cid' || l.op === 'token') return;
      const cents = l.op === 'move' ? (l.amt - l.fee) : (l.pay || 0);
      n += cents - Math.round((l.get || 0) * px / 1e6);
    });
    return Math.max(0, n);
  }

  /* The keeper's rule (10 Dec): the main button at the foot of every screen, a small MORE DETAILS above it. Each SEND ALL
   * screen is drawn in the confirmations' stacked look (`saLook`): the few lines named in `SA_TOP` stacked down the middle,
   * the big figure last, and every other line (each mint's part, what stayed) under MORE DETAILS. To change what shows at
   * once, change `SA_TOP`. */
  SA_TOP = ['TO', 'TOTAL', 'CONVERSION FEE', 'NETWORK FEES', 'FEES', 'LEAST ON CHAIN'];

  saLook(sp) {
    const rows = sp.rows || [];
    // what stayed, on SEND ALL's report, is shown at once with why: never only under MORE DETAILS (the keeper's test, 2026-12-11)
    const isTop = (r) => this.SA_TOP.indexOf(r.label) >= 0 || (!!sp.stayedTop && !!r.stayed);
    const top = rows.filter(isTop);
    const rest = rows.filter((r) => !isTop(r));
    const stack = top.map((r) => ({ label: r.label, value: r.value, small: r.label === 'TO' || !!r.stayed }))
      .concat([{ label: sp.amountLabel || '', value: sp.amount || '', big: true, sub: sp.amountSub || '', ink: sp.amountInk || '' }]);
    return Object.assign({}, sp, { stack, details: rest.length ? rest.map((r) => ({ label: r.label, value: r.value, wide: true })) : null });
  }

  saSpec() { return this.saLook(this.saSpecRaw()); }

  saSpecRaw() {
    const s = this.state;
    const plan = s.saPlan || {};
    const d = plan.dest || {};
    const back = { label: 'CANCEL', go: () => this.back() };
    const rows = [this.cfRow('TO', this.saToText(d), { wide: true })];
    const leftRows = (plan.left || []).map((l) => this.cfRow(this.mintNameOf(l.m).toUpperCase() + ' · ' + this.unitWord(l.u), this.saFig(l.amt, l.u) + ' · ' + this.saWhy(l.why), { ink: '#F7931A', wide: true }));
    const refuse = {
      nothing: 'Nothing ticked holds money.', 'no-onchain-mint': 'None of these mints sends on chain.', 'no-target': 'There is no mint to gather at.',
      'no-amount': 'That invoice names no amount.', 'too-big': 'That invoice is for more than all of it.',
      'below-onchain-min': 'Too little to send on chain.',
      'onchain-amount': 'That address asks for a set amount. SEND ALL sends everything.',
    }[plan.refuse];
    if (refuse) {
      // an invoice too large, or with no amount: the most to ask for, copyable
      if (plan.askMost > 0) {
        // (an invoice not for exactly this goes to PASTE AN INVOICE, never paid: the words say only that, review L3)
        return { title: 'SEND ALL', amountLabel: 'ASK FOR EXACTLY', amount: this.saFig(plan.askMost, 'sat'), amountInk: '#F7931A', rows: rows.concat(leftRows),
          warn: refuse, subtitle: 'Make an invoice for exactly this amount, then paste or scan it.',
          cta: 'COPY AMOUNT', ctaTone: 'warn', go: () => { this.copyText(String(plan.askMost)); this.toast('Copied'); }, secondary: back };
      }
      if (plan.refuse === 'below-onchain-min') rows.push(this.cfRow('LEAST ON CHAIN', this.saFig(plan.onchainMin, 'sat')));
      return { title: 'SEND ALL', amountLabel: 'SENDING', amount: this.saFig(0, 'sat'), amountInk: '#FF5C5C', rows: rows.concat(leftRows), warn: refuse,
        cta: 'BACK', ctaTone: 'warn', go: () => this.back() };
    }
    const sum = plan.sum || {};
    const out = {}, fees = {};
    Object.keys(sum).forEach((u) => { out[u] = sum[u].out; fees[u] = sum[u].fee; });
    rows.push(this.cfRow('TOTAL', this.saFigs(out), { half: true }));
    const conv = this.saConversion(plan.legs);
    if (conv > 0) rows.push(this.cfRow('CONVERSION FEE', this.saFig(conv, 'usd'), { half: true }));
    /* Ecash (an Ecash ID or MAKE ECASH, each as it is) goes over no network: its only fee is the mint's for the pieces, from
     * their keysets (`saPiecesFee`), and none is NONE, never a figure (the keeper's test, 2026-12-11). */
    const ecashOnly = (plan.legs || []).length > 0 && (plan.legs || []).every((l) => l.op === 'cid' || l.op === 'token');
    const est = (plan.legs || []).some((l) => l.est);
    const noFee = !Object.keys(fees).some((u) => fees[u] > 0);
    if (ecashOnly) rows.push(this.cfRow('FEES', noFee && !est ? 'NONE' : this.saFigs(fees) + (est ? ' +' : ''), { half: true }));
    else rows.push(this.cfRow('NETWORK FEES', this.saFigs(fees) + (est ? ' +' : ''), { half: true }));
    // each mint's part
    (plan.legs || []).forEach((l) => {
      const what = l.op === 'move' ? 'TO ' + this.mintNameOf(l.to).toUpperCase() : this.saFig(l.get, (l.op === 'cid' || l.op === 'token') ? l.u : 'sat');
      rows.push(this.cfRow(this.mintNameOf(l.m).toUpperCase() + ' · ' + this.unitWord(l.u), this.saFig(l.amt, l.u) + ' → ' + what, { wide: true }));
    });
    const get = plan.get || {};
    const main = get.sat > 0 ? this.saFig(get.sat, 'sat') : this.saFig(get.usd || 0, 'usd');
    const sub = get.sat > 0 && get.usd > 0 ? '+ ' + this.saFig(get.usd, 'usd') : '';
    const warn = plan.paidBefore ? 'This address was paid before. A new address keeps your payments apart.' : '';
    return {
      title: 'SEND ALL', amountLabel: 'THEY GET', amount: main, amountSub: sub, rows: rows.concat(leftRows), warn,
      subtitle: (plan.legs || []).some((l) => l.est) ? 'Fees are known as each payment goes. Every one is in your history.' : '',
      cta: s.saBusy ? 'SENDING…' : 'SEND ALL', ctaTone: 'go', ctaBusy: !!s.saBusy, go: () => this.saGo(), secondary: back,
    };
  }

  /* SEND ALL: Face ID (or the phone's passcode), then the run. With a Foxy PIN or FACE ID LOCK on, the lock asks, as every
   * locked step does (`lockAsk`, audit 2026-12-11 H3): the PIN pad where the face will not scan or the phone has no passcode
   * ('unavailable' never passes a PIN), and an answer that comes while Foxy is locked waits for it to be unlocked. */
  saGo() {
    const W = window.FoxyWallet;
    const plan = this.state.saPlan;
    if (!W || !plan || this.state.saBusy) return;
    const go = () => { if (!this.state.saBusy) this.saRun(plan); };
    if ((W.pinIsSet && W.pinIsSet()) || (W.faceLock && W.faceLock())) { this.lockAsk(go, 'Send everything', () => {}); return; }
    if (!W.biometric) { go(); return; }
    Promise.resolve(W.biometric('Send everything', true)).then((a) => {
      // a phone with no passcode and no Face ID has nothing to ask: the person chose none
      if (a === 'yes' || a === 'unavailable') go();
    }, () => {});
  }

  saRun(plan) {
    const W = window.FoxyWallet;
    this.setState({ saBusy: true, saRun: { state: 'running', legs: [], left: [], sent: {}, fees: {}, got: {} }, screen: 'saDone', stack: [] });
    // home again after the visits, whichever way it ends (07-history-tokens-mints.js `crossComeHome`)
    const home = String((W.homeMint && W.homeMint()) || W.mintUrl || '').replace(/\/+$/, '');
    if (home && !this._crossCameFrom) this._crossCameFrom = home;
    const saStage = (what) => { if (what === 'leg') this.setState({ saRun: W.sendAllState() }); };
    Promise.resolve(W.sendAllRun(plan, saStage)).then((run) => {
      this.setState({ saBusy: false, saRun: run });
      // ecash made: its codes on screen at once, one a mint, the report behind them
      /* And a run that ended with the person elsewhere (outside audit #2 M7): a card says the tokens are made and opens
       * them, so a token is never left to be found in the history alone. */
      /* (outside audit #3, iOS LOW) never over the lock: with Foxy locked as the run ended, the token waits for it to come down */
      if (run && (run.tokens || []).length) {
        const show = () => { if (this.state.screen === 'saDone') this.saShowToken(0); else this.saTokensCard(run); };
        if (this.pinUnlocked) this.pinUnlocked().then(show, () => {}); else show();
      }
    }, (e) => {
      this.setState({ saBusy: false, saRun: W.sendAllState() });
      this.toast(W.reason ? W.reason(e) : String((e && e.message) || e), true);
    }).then(() => {
      if (this.crossComeHome) this.crossComeHome();
      if (this.refreshBalance) this.refreshBalance();
      if (this.loadHistory) this.loadHistory();
    });
  }

  SA_ST = { paid: 'SENT', pending: 'WAITING', failed: 'DID NOT GO', unknown: 'NOT KNOWN YET', going: 'SENDING' };

  /* An Ecash ID leg whose payment is still only on this phone (no relay took it yet): checks the live outbox when
   * available so the label updates to SENT once a relay has taken it. */
  saCidUnsent(l) {
    if (!l || l.op !== 'cid' || l.st !== 'paid' || !l.cidUnsent) return false;
    const W = window.FoxyWallet;
    if (l.h && W && W.cashuIdOutbox) {
      try {
        const row = (W.cashuIdOutbox() || []).filter((x) => x && x.hash === l.h)[0];
        if (row && (row.sentAt || (row.state !== 'out' && row.state !== 'making'))) return false;
      } catch (e) {}
    }
    return true;
  }

  saDoneSpec() { return this.saLook(this.saDoneSpecRaw()); }

  saDoneSpecRaw() {
    const s = this.state;
    const r = s.saRun || { legs: [], left: [] };
    const running = r.state === 'running';
    let anyUnsent = false;
    const rows = (r.legs || []).map((l) => {
      const unsent = this.saCidUnsent(l);
      if (unsent) anyUnsent = true;
      const stLabel = l.op === 'token' && l.st === 'paid' ? 'MADE' : (unsent ? 'STILL GOING' : (this.SA_ST[l.st] || ''));
      return this.cfRow(this.mintNameOf(l.m).toUpperCase() + ' · ' + stLabel,
        l.op === 'move' ? 'TO ' + this.mintNameOf(l.to || r.target).toUpperCase() : this.saFig(l.get || l.amt, (l.op === 'cid' || l.op === 'token') ? l.u : 'sat'),
        { ink: (l.st === 'paid' && !unsent) ? 'var(--ink)' : '#F7931A', wide: true });
    });
    (r.left || []).forEach((l) => rows.push(Object.assign(this.cfRow('STAYED · ' + this.mintNameOf(l.m).toUpperCase(), this.saFig(l.amt, l.u) + ' · ' + this.saWhy(l.why), { ink: '#F7931A', wide: true }), { stayed: true })));
    if (!running && r.fees) rows.push(this.cfRow('FEES', this.saFigs(r.fees)));
    const got = (r.got && (r.got.sat > 0 || r.got.usd > 0)) ? r.got : this.saGotSoFar(r);
    /* While it goes: what the plan sends, from the confirmation (`saPlan.get`), never the nothing that has arrived yet
     * (SENDING $0.00 on the keeper's phone, 2026-12-11); and as each leg ends, what has gone, once that is more. */
    const planned = (s.saPlan && s.saPlan.get) || {};
    const pick = (o) => (o.sat > 0 ? this.saFig(o.sat, 'sat') + (o.usd > 0 ? ' + ' + this.saFig(o.usd, 'usd') : '') : o.usd > 0 ? this.saFig(o.usd, 'usd') : '');
    const fig = got.sat > 0 ? this.saFig(got.sat, 'sat') : this.saFig(got.usd || 0, 'usd');
    const runFig = pick(planned) || pick(this.saGotSoFar(r)) || fig;
    const toks = (r.tokens || []).length;
    const unknown = (r.legs || []).some((l) => l.st === 'unknown');
    const warn = unknown ? 'Foxy was closed while a payment was going. It is not sent again: your history says how it ended.'
      : r.state === 'stopped' ? 'SEND ALL stopped before the end. What stayed is listed.'
      : anyUnsent ? 'An Ecash ID payment has not left this phone yet. Wait for it to go, or it will be lost.' : '';
    const saClose = () => this.saClose();
    if (running) return { title: 'SEND ALL', amountLabel: 'SENDING', amount: runFig, rows, cta: 'SENDING…', ctaBusy: true, go: () => {} };
    if (toks) {
      return { title: 'SEND ALL', amountLabel: 'TOKENS MADE', amount: fig, amountSub: got.sat > 0 && got.usd > 0 ? '+ ' + this.saFig(got.usd, 'usd') : '', rows, warn, stayedTop: true,
        subtitle: 'Each token is money until someone claims it. Until then it is in your history, with TAKE IT BACK.',
        cta: 'SHOW TOKEN 1 OF ' + toks, go: () => this.saShowToken(0), secondary: { label: 'DONE', go: () => this.saSavedAsk(saClose) } };
    }
    return { title: 'SEND ALL', amountLabel: r.state !== 'done' ? 'SENT SO FAR' : (anyUnsent ? 'STILL GOING' : 'SENT'), amount: fig,
      amountSub: got.sat > 0 && got.usd > 0 ? '+ ' + this.saFig(got.usd, 'usd') : '', rows, warn, stayedTop: true, cta: 'OK', go: saClose };
  }

  // what the legs that have ended so far got, by unit (a run's `got` is made only at its end)
  saGotSoFar(r) {
    const o = {};
    ((r && r.legs) || []).forEach((l) => {
      if (l.st !== 'paid' || l.op === 'move') return;
      const u = (l.op === 'cid' || l.op === 'token') ? (l.u || 'sat') : 'sat';
      o[u] = (o[u] || 0) + (Number(l.get) || 0);
    });
    return o;
  }

  /* A token of the run on the token screen, its code and COPY and SHARE as any token's, and at its foot "TOKEN 1 OF 3", TAKE IT
   * BACK, and NEXT TOKEN or DONE (`renderSendAll`). Back from it is the report. */
  saShowToken(i) {
    const W = window.FoxyWallet;
    const r = this.state.saRun || {};
    const h = (r.tokens || [])[i];
    const tag = h && W && W.tagsFor ? W.tagsFor(h) : {};
    if (!tag || !tag.token) { this.toast('That token is in your history.', true); return; }
    const leg = (r.legs || []).filter((l) => l.h === h)[0] || {};
    this.setState(p => ({ screen: 'tokenOut', stack: p.screen === 'tokenOut' ? p.stack : p.stack.concat([p.screen]), saTokIx: i, tokenOut: tag.token, tokenOutHash: h, tokenCopied: false,
      tokenOutSats: leg.u === 'usd' ? 0 : (leg.get || 0), tokenOutUnit: leg.u === 'usd' ? 'usd' : '', tokenOutAmount: leg.get || 0,
      tokenOutFee: 0, tokenForPayee: false }));
  }

  /* The tokens of a run that ended off its report: TOKENS MADE, in the report's own words, and SHOW TOKEN 1 OF n opens the
   * report with the first token over it. */
  saTokensCard(run) {
    const toks = ((run && run.tokens) || []).length;
    if (!toks) return;
    this.blockedCard('saTokens', {
      tone: 'ask', title: 'TOKENS MADE',
      reason: 'Each token is money until someone claims it. Until then it is in your history, with TAKE IT BACK.',
      retry: 'SHOW TOKEN 1 OF ' + toks,
      go: () => this.setState(p => ({ screen: 'saDone', stack: p.screen === 'saDone' ? p.stack : p.stack.concat([p.screen]), saRun: run, saOn: true }),
        () => this.saShowToken(0)),
      shut: { label: 'NOT YET', pill: true, tap: () => {} },
    });
  }

  /* While SEND ALL runs its report stays up (outside audit #2 M7): BACK and the edge swipe leave it alone. The run would
   * go on, but its tokens were then shown nowhere and its own payments were raised as SENT one by one. */
  saHoldsScreen() {
    return this.state.screen === 'saDone' && this.sendAllGoing();
  }

  // the end of SEND ALL: its record let go, home
  saClose() {
    const W = window.FoxyWallet;
    /* Before the run's record goes (it is how `sendAllOwns` knows its rows): its rows in the history read so far are marked
     * said, so a history pass after OK does not raise them over home. */
    /* Every row the run made, by its hash, whether a history read has met it yet or not (a late crossing, a melt asked
     * again, the last payment's row): review L2. */
    try {
      const ids = (W && W.sendAllOwnIds) ? (W.sendAllOwnIds() || []) : [];
      this._seenTx = this._seenTx || {};
      ids.forEach((h) => { this._seenTx[h] = true; });
      if (this._paidQueue && ids.length) this._paidQueue = this._paidQueue.filter((q) => !(q && q.hash && ids.indexOf(String(q.hash)) >= 0));
    } catch (e) {}
    if (W && W.sendAllForget) W.sendAllForget();
    this.setState({ screen: 'home', stack: [], saOn: false, saRun: null, saPlan: null, tokenOut: '', saTaken: [] });
  }

  // NEXT TOKEN, or DONE on the last (asking whether every one was saved); the token screen's X does the same
  saTokDone() {
    const r = this.state.saRun || {};
    const n = (r.tokens || []).length, i = Number(this.state.saTokIx) || 0;
    if (i < n - 1) { this.saShowToken(i + 1); return; }
    this.saSavedAsk(() => this.saClose());
  }

  // TAKE IT BACK: this token comes home (it is not money handed over any more); said, and the button says so
  saTokTake() {
    const W = window.FoxyWallet;
    const s = this.state;
    const i = Number(s.saTokIx) || 0;
    if ((s.saTaken || [])[i] || !W || !W.takeBackToken || !s.tokenOut) return;
    Promise.resolve(W.takeBackToken(s.tokenOut)).then(() => {
      const t = (this.state.saTaken || []).slice(); t[i] = true;
      this.setState({ saTaken: t });
      this.toast('Taken back');
      if (this.refreshBalance) this.refreshBalance();
    }, (e) => this.toast(W.reason ? W.reason(e) : String((e && e.message) || e), true));
  }

  /** @param {RenderContext} c */
  renderSendAll(c) {
    const { s, sc } = c;
    const r = s.saRun || {};
    const n = (r.tokens || []).length, i = Number(s.saTokIx) || 0;
    const taken = !!(s.saTaken || [])[i];
    return {
      saTokShown: sc === 'tokenOut' && !!s.saOn && n > 0,
      saTokPage: 'TOKEN ' + (i + 1) + ' OF ' + n,
      saTokCta: i < n - 1 ? 'NEXT TOKEN' : 'DONE',
      saTokInk: CTA_INK(s),
      saTokGo: () => this.saTokDone(),
      saTokTake: () => this.saTokTake(),
      saTokTakeLabel: taken ? 'TAKEN BACK' : 'TAKE IT BACK',
      saTokTakeDim: taken ? '0.45' : '1',
    };
  }

  // DONE with tokens: the person says every one was saved
  saSavedAsk(then) {
    this.blockedCard('saSaved', {
      tone: 'ask', title: 'DID YOU SAVE EVERY TOKEN?',
      reason: 'A token is money. One lost before it is claimed can only come back with TAKE IT BACK, from your history.',
      retry: 'YES, SAVED', go: then,
      shut: { label: 'NOT YET', pill: true, tap: () => {} },
    });
  }
