
  /* ---- split the check ---- */

  // one real invoice per payer, watched from the moment they are made
  spStart() {
    const W = window.FoxyWallet;
    /* Nothing of a bill before this one is left on the payer screens: its invoices, its ticks, its watchers, and a run still
     * making them (`_spRun`). Each way out below says why, so TRY AGAIN shows; an early return kept the old bill's invoice QR
     * up for the new bill, watched, with no TRY AGAIN (red team 2026-11-23, spStart). */
    this.spStopWatch();
    this._spRun = (this._spRun || 0) + 1;
    this.setState({ spInvoices: [], spPaid: [], spErr: '' });
    if (!W || !W.connected) { this.setState({ spErr: 'No wallet connected.' }); this.toast('No wallet connected.', true); return; }

    // Same guard as sending. Asking the mint for invoices tells it someone is
    // collecting, so it waits for Tor like every other request.
    const G = window.FoxyGate;
    if (G && G.quiet) {
      const asked = this._spRun;
      return G.quiet().then(ok => {
        if (asked !== this._spRun) return;
        if (!ok) { this.setState({ spErr: 'Tor is reconnecting. Try again in a moment.' }); this.toast('Tor is reconnecting. Try again in a moment.', true); return; }
        console.log('[foxy] split invoices |', G.stamp());
        this.spMakeInvoices();
      });
    }
    return this.spMakeInvoices();
  }

  spMakeInvoices() {
    const W = window.FoxyWallet;
    const sh = this.spSharesArr();
    const n = this.spOthers();
    const px = this.px();
    if (!px) { this.setState({ spErr: 'No bitcoin price yet, so the shares can\u2019t be worked out. Try again in a moment.' }); this.showPriceError(); return; }

    this.spStopWatch();
    this.setState({ spInvoices: [], spPaid: [], spErr: '' });
    /* This run's number. A slower earlier run (TRY AGAIN pressed, or the bill stopped, while its invoices were still
     * being made) came back later and wrote its invoices, the saved bill and its watchers over this one's (red team
     * 2026-11-22, SPL-H6): a result or an error of any run but the last is dropped. */
    const run = this._spRun = (this._spRun || 0) + 1;
    const stale = () => run !== this._spRun;

    /* Asked a random half second to a second and a half apart, and with no description. Asked in one burst, each
     * saying "Split k of N" to the mint and to whoever decodes it, the invoices told the mint they were one bill's (red
     * team 2026-11-22, SPL-H11). The label stays on the bill's own record (`label`, below). And no third argument:
     * `invoice` takes options, never an expiry, and the mint sets the window (SPL-H2). `spInvoiceGapMs` is for tests. */
    const gap = () => (this.spInvoiceGapMs != null ? Number(this.spInvoiceGapMs) || 0 : 500 + Math.floor(Math.random() * 1000));
    const jobs = [];
    let at = 0;
    for (let i = 0; i < n; i++) {
      const sats = Math.round((sh[i + 1] / 100) / px * 1e8);
      if (i > 0) at += gap();
      jobs.push(at > 0
        ? new Promise(r => setTimeout(r, at)).then(() => {
          if (stale()) throw new Error('This bill\u2019s invoices are no longer wanted.');
          return W.invoice(sats, '');
        })
        : W.invoice(sats, ''));
    }

    Promise.all(jobs).then(list => {
      if (stale()) { console.log('[foxy] split: invoices of an earlier run came back late and were dropped'); return; }
      // a share already paid by tap while these were being made stays paid
      const paidBy = (this.state.spPaid || []).slice();
      // on disk before anything else: these are payable invoices in other
      // people's hands, and losing track of them is the whole problem
      W.splitSave({
        // the bill's name, which its shares' requests carry (`spPurpose`)
        id: this.state.spBill || undefined,
        ways: this.spWaysN(),
        /* The bill and its shares, in cents, so a bill opened again from history shows what each person owes. It
         * kept `spTotal`, which nothing ever set, and no shares: every amount on a reopened bill read $ 0.00. */
        total: this.spCents(),
        amt: String(this.spCents()),
        shares: sh.slice(),
        at: Date.now(),
        /* The mint that issued these, as the invoices say it. `splitSave`
         * used to fill this in from wherever the wallet was at the moment of
         * saving, and a late claim had it at another mint for those seconds:
         * the bill was filed against a mint that had never heard of its
         * quotes, and the check on return refused to ask the one that had. */
        mint: (list[0] && list[0].mint) || undefined,
        rows: list.map((inv, k) => ({
          hash: inv.hash, bolt11: inv.bolt11, sats: inv.sats,
          label: 'Split ' + (k + 2) + ' of ' + this.spWaysN(), paid: !!paidBy[k],
          // when the mint said its invoice ends (ms), so a share reopened long after is not watched for nothing (SPL-M8)
          exp: inv.expiresAt || undefined,
        })),
      });
      // the collecting screen is the confirmation for these — mark them known
      // so neither the socket nor the history sweep announces them separately
      this._seenTx = this._seenTx || {};
      list.forEach(inv => { this._seenTx[inv.hash] = true; });
      this.setState({ spInvoices: list.map(x => x.bolt11) });
      // an hour, as resumeSplitNow watches them: the second of two timeoutMs
      // keys, the first of which (the invoice's own expiry) never took effect
      this._spWatching = list.map(inv => inv.hash).join(',');
      this._spWatchedAt = Date.now();
      this._spStops = list.map((inv, i) => paidBy[i] ? (() => {})
        : W.watch(inv.hash, () => { this.spMarkPaid(i, inv.hash); this.spPaidOnScreen(i); }, { timeoutMs: 3600000, jitter: true }));
      // and watched again before that hour is up: a bill on a table outlasts it
      this.splitWatchLater();
    }).catch(e => {
      if (stale()) return;
      // shown on the payer screen with TRY AGAIN (`spErrShown`), as well as said once
      this.setState({ spErr: W.reason(e) || 'The invoices could not be made.' });
      this.toast(W.reason(e), true);
    });
  }

  /* One payer's share in sats, by the same sum the invoices are made with, so
   * a request made before the invoice asks for the same figure. */
  spShareSats(idx) {
    const sh = this.spSharesArr();
    const px = this.px();
    const cents = Number(sh[(Number(idx) || 0) + 1]) || 0;
    if (!px || !(cents > 0)) return 0;
    return Math.round((cents / 100) / px * 1e8);
  }

  spMarkPaid(i, hash) {
    const W = window.FoxyWallet;
    /* An invoice that is not on the bill on file pays nothing on it: a watcher left from a bill stopped or replaced
     * ticked the new bill's share of the same place. */
    const rec = hash && W.splitRecord ? W.splitRecord() : null;
    if (hash && W.splitRecord && !(rec && rec.rows && rec.rows.some(r => r && r.hash === hash))) {
      console.log('[foxy] split: an invoice of another bill was paid; nothing on this bill is ticked');
      this.spStopOne(i, hash);
      this.refreshBalance();
      this.loadHistory();
      return;
    }
    if (hash) W.splitMarkPaid(hash);
    /* Paid, so its other requests are closed: a second payment to one of them was taken and ticked nothing. */
    if (W.closeRequests) W.closeRequests(this.spPurpose(i));
    this.spForget(this.spPurpose(i) + '|');
    /* And its invoice stops being asked about. A share paid in ecash leaves a
     * Lightning invoice nobody will ever pay, and its watcher went on asking
     * the mint every second and a half, over Tor, for an hour — under every
     * payment made after it. */
    this.spStopOne(i, hash);
    const n = this.spOthers();
    this.setState(p => {
      const paid = (p.spPaid || []).slice();
      while (paid.length < n) paid.push(false);
      paid[i] = true;
      const done = paid.slice(0, n).every(Boolean);
      return { spPaid: paid, screen: done && p.screen === 'spWaiting' ? 'spAllPaid' : p.screen };
    });
    if (this.haptic) this.haptic('success');
    this.refreshBalance();
    this.loadHistory();
  }

  /* The share a payment to `split:<bill>:<idx>` pays, as { idx, row }, or null where it pays none.
   *
   * Its bill is the one on file (its row, unpaid, for no less than the row's sats), or the one on screen whose
   * invoices are still being made (row null, for no less than the share's sats at this phone's price). Anything else
   * is an ordinary payment: a bill stopped or replaced, a share already paid, a payment short of the share, or one in
   * dollars, which a share never asks for. */
  spShareHit(bill, idx, ev) {
    const W = window.FoxyWallet;
    if (!bill || !Number.isInteger(idx) || idx < 0) return null;
    if (ev && ev.unit && ev.unit !== 'sat') return null;
    const got = Number(ev && ev.sats) || 0;
    const rec = W && W.splitRecord ? W.splitRecord() : null;
    if (rec && rec.id === bill) {
      const row = rec.rows && rec.rows[idx];
      if (!row || row.paid || !(got >= Number(row.sats))) return null;
      return { idx: idx, row: row };
    }
    const s = this.state;
    if (bill !== s.spBill || (s.spInvoices || []).length || idx >= this.spOthers() || this.spPaidArr()[idx]) return null;
    const want = this.spShareSats(idx);
    return (want > 0 && got >= want) ? { idx: idx, row: null } : null;
  }

  /* The requests this screen made and keeps (`_creqs`) for a share or a bill, let go: `part` is '<purpose>|' for one
   * share, or 'split:<bill>:' for a whole bill. */
  spForget(part) {
    const all = this._creqs || {};
    Object.keys(all).forEach(k => { if (k.indexOf('|' + part) >= 0) delete all[k]; });
  }

  /* A share paid over the tap while its QR was up: on to the next payer.
   *
   * The screen stayed on the paid share, its code card came down, and the
   * radio re-armed for the same share — the next person had to be stepped to
   * by hand. Only from the payer screen showing that very
   * share; a share opened from the waiting list goes back there instead
   * (requestPaidHere). With every share paid it is EVERYONE HAS PAID.
   *
   * A share paid by a card moves on the same way (26f-flashcard.js,
   * `fcShareMoved`; `how` says so in the log). The next payer's screen has a
   * CARD of its own, and its payment is a tap of its own. */
  spAdvanceAfterPaid(idx, how) {
    const s = this.state;
    if (s.screen !== 'spPayer' || Number(s.spIdx || 0) !== Number(idx)) return;
    const n = this.spOthers();
    const paid = this.spPaidArr();
    let next = -1;
    for (let i = 0; i < n; i++) if (!paid[i]) { next = i; break; }
    // a fresh screen arms afresh
    this._tapPaidHere = false;
    console.log('[foxy] split: share ' + (idx + 1) + ' paid ' + (how || 'by tap') + '; '
      + (next < 0 ? 'everyone has paid' : 'on to payer ' + (next + 1)));
    this.setState(next < 0
      ? { screen: 'spAllPaid', spFromWaiting: false, spCopied: -1, spShared: -1, tapShownCode: '', tapRecvStage: '' }
      : { spIdx: next, spFromWaiting: false, spCopied: -1, spShared: -1, tapShownCode: '', tapRecvStage: '' });
  }

  /* What the ledger says has landed, into the screen's own tally.
   *
   * spPaid is the only thing the collecting screen draws its ticks from, and
   * until now only the per-invoice watcher wrote it (spMarkPaid). But a share
   * can settle by a different path entirely: splitReconcile, which every
   * history load runs, asks the mint about any row the ledger cannot answer
   * and claims one the mint reports PAID. When that got there first — as it
   * does whenever the watcher is late, has timed out, or lost its circuit —
   * the money was in the balance and in history, the ledger row said paid,
   * and the screen the person was actually looking at still read PENDING,
   * 0 of 3, for as long as they left it open.
   *
   * So the screen no longer depends on which path settled a share. Nothing is
   * set here that the ledger does not already say, and a tally that has not
   * moved sets no state at all rather than drawing the screen again on every
   * history load.
   *
   * A share paid by a card lands this way when the mint's answer came late, or
   * the card paid while this phone was offline (its entry is received at once): its row names the card payment's
   * entry (`splitNoteCard`), the reconcile marks the row when that entry settles,
   * and the screen follows. Its invoice, which nobody will pay, is no longer
   * asked about, as it is when the screen sees the share paid (`spMarkPaid`). */
  spSyncPaid() {
    const W = window.FoxyWallet;
    /* The record whether or not it is finished (`splitRecord`). It was
     * `splitPending`, which answers nothing once every row is paid: the last
     * share settled by the sweep was the one share this could never tick. */
    const led = W && (W.splitRecord ? W.splitRecord() : (W.splitPending && W.splitPending()));
    if (!led || !led.rows) return;
    const n = this.spOthers();
    const paid = this.spPaidArr();
    /* A finished record stays on file until its all-paid screen is dismissed,
     * so it may be an earlier bill's. Only the bill this screen is collecting
     * ticks anything: its rows are these invoices. */
    /* Whether or not it is finished, the record may be another bill's: one half collected and left on file while a
     * new bill's invoices are being made. Its ticks were copied onto the new bill, saved there as paid when its
     * invoices came, and never watched. Only a row whose invoice is the one this screen shows ticks anything, and
     * while this screen has no invoices nothing is ticked at all. */
    const mine = this.state.spInvoices || [];
    if (!mine.length) return;
    const here = (r, i) => !!r.bolt11 && r.bolt11 === mine[i];
    const landed = [];
    led.rows.slice(0, n).forEach((r, i) => { if (r.paid && !paid[i] && here(r, i)) { paid[i] = true; landed.push(i); } });
    if (!landed.length) return;
    const done = paid.every(Boolean);
    this.setState(p => ({
      spPaid: paid,
      // the all-paid screen belongs to the person still watching it collect
      screen: done && p.screen === 'spWaiting' ? 'spAllPaid' : p.screen,
    }));
    if (done && this.haptic) this.haptic('success');
    landed.forEach(i => {
      const row = led.rows[i];
      if (row.card) this.spStopOne(i, row.hash);
      this.spPaidOnScreen(i, row.card ? 'by card' : undefined);
    });
  }

  /* Shares a card's payment had ticked, open again because that payment did not settle (the wallet's `cardKeptEnd`): the
   * collecting screen unticks them, and their invoices, no longer watched since they were ticked, are watched again. Only
   * those shares: one ticked by hand or by its invoice stays as it is. */
  spReopened(shares) {
    const idx = (shares || []).filter(i => Number.isInteger(i) && i >= 0);
    if (!idx.length) return;
    this.setState(p => {
      const paid = (p.spPaid || []).slice();
      idx.forEach(i => { if (i < paid.length) paid[i] = false; });
      return { spPaid: paid, screen: p.screen === 'spAllPaid' ? 'spWaiting' : p.screen };
    });
    if (this.resumeSplitNow) this.resumeSplitNow(true);
  }

  /* The entries of the card payments that pay the shares of the bill being collected, by name (`splitNoteCard`). The bill's own screens
   * report those payments, as they report a share paid over the tap, so a history pass does not announce one as well, however
   * late it settles. A bill that has been stopped names none, and a payment that lands after it is an ordinary one. */
  splitCardEntries() {
    const W = window.FoxyWallet;
    const bill = W && W.splitRecord && W.splitRecord();
    const named = {};
    ((bill && bill.rows) || []).forEach(r => { if (r && r.card) named[r.card] = true; });
    return named;
  }

  /* A share paid by its invoice while its own screen was up: the screen says
   * so, as it does for a share paid over the tap (`spAdvanceAfterPaid`).
   *
   * It did nothing. The tally was marked and the payer's code stayed where it
   * was, so the person holding the phone saw no sign of the payment until
   * they went to the list. Back to the list when the share was opened from
   * it, otherwise on to the next payer; with every share paid it is EVERYONE
   * HAS PAID. `how`, for the log: a share paid by a card says 'by card'. */
  spPaidOnScreen(idx, how) {
    const s = this.state;
    if (s.screen !== 'spPayer' || Number(s.spIdx || 0) !== Number(idx)) return;
    if (s.spFromWaiting) { this.setState({ screen: 'spWaiting', spFromWaiting: false }); return; }
    this.spAdvanceAfterPaid(idx, how || 'by its invoice');
  }

  /* Pick up a bill left half-collected.
   *
   * Rewatches only the invoices nobody has paid yet. The watchers are the
   * point: without them a payment lands at the mint and this wallet never
   * claims it.
   */
  /* Stop collecting a bill, from the collecting screen's basket.
   *
   * The record is what makes a bill show as still being collected; removing
   * it is the whole of stopping. What it is NOT is a refund or a cancellation
   * of anything at the mint: a share already paid is in history and stays
   * there, and a share paid after this still reaches the wallet, because the
   * invoice stays on the pending list the quote sweep checks on every connect
   * and return (15-receiving.js). It simply stops having a screen of its own.
   *
   * Asked first, because a half-collected bill cannot be brought back: the
   * rows, the names and who has paid are only in this record. */
  spDiscard() {
    const W = window.FoxyWallet;
    const s = (W && W.splitPending) ? W.splitPending() : null;
    const open = s && s.rows ? s.rows.filter(r => !r.paid).length : 0;
    this.blockedCard('splitDiscard', {
      tone: 'warn',
      title: 'STOP COLLECTING THIS BILL?',
      reason: open
        ? open + ' share' + (open === 1 ? '' : 's') + ' still owed. This screen goes away and the bill '
          + 'stops being tracked. Shares already paid stay in your history, and if someone pays '
          + 'their share later it still reaches your wallet \u2014 you just will not see it here.'
        : 'This screen goes away. Everything collected stays in your history.',
      retry: 'STOP COLLECTING',
      go: () => this.spDiscardNow(),
      shut: { label: 'KEEP COLLECTING' },
    });
  }

  /* SPLIT BILL (the menu's button) with a bill still being collected: KEEP COLLECTING opens it, START A NEW BILL stops it (as STOP
   * COLLECTING does) and starts the new one. */
  spAskOpenBill(open) {
    const owed = (open && open.rows ? open.rows.filter(r => !r.paid).length : 0) || 1;
    this.blockedCard('splitOpenBill', {
      tone: 'warn',
      title: 'A BILL IS STILL BEING COLLECTED',
      reason: owed + ' share' + (owed === 1 ? '' : 's') + ' still owed on it. Pick it up where you left off, or stop '
        + 'collecting it and start a new bill. Shares already paid stay in your history, and if someone pays their '
        + 'share later it still reaches your wallet \u2014 you just will not see it here.',
      retry: 'KEEP COLLECTING',
      go: () => this.openPendingSplit(),
      shut: { label: 'START A NEW BILL', tap: () => {
        this.spStopBill('a new bill was started in its place');
        this.spBeginBill();
      } },
    });
  }

  /* The bill on file stopped: its watchers, its record and its requests. What STOP COLLECTING does, short of the
   * screen it leaves. */
  spStopBill(why) {
    const W = window.FoxyWallet;
    // invoices still being made for it are dropped when they come back (`spMakeInvoices`)
    this._spRun = (this._spRun || 0) + 1;
    clearTimeout(this._spResumeT);
    this.spStopWatch();
    this._spWatching = null;
    this._spWatchedAt = 0;
    if (W && W.splitClear) W.splitClear();
    this.spCloseBill();
    console.log('[foxy] the bill being collected was stopped: ' + why);
  }

  spDiscardNow() {
    /* Its watchers too (`spStopBill`). They were left running for up to an hour, and an invoice of the stopped bill paid
     * while a new bill was being collected ticked the new bill's share of the same place. The record's requests close
     * with it (`splitClear`), and any made before its invoices were (`spCloseBill`). */
    this.spStopBill('by hand');
    this.setState({
      screen: 'home', stack: [], flow: '',
      amount: '', asset: '', unit: 'USD', recipient: '', emailDraft: '',
      spPaid: [], spInvoices: [], spAssigns: [], spShares: null, spErr: '', spBill: '',
    });
  }

  /* Every request of the bill on screen closed and let go: a payment to one is refused, and nothing is taken. */
  spCloseBill() {
    const W = window.FoxyWallet;
    const bill = this.state.spBill;
    if (!bill) return;
    if (W && W.closeRequests) W.closeRequests('split:' + bill + ':');
    this.spForget('split:' + bill + ':');
  }

  resumeSplit(force) {
    const W = window.FoxyWallet;
    // between mints, or before the wallet script is up: come back to it, since
    // an unwatched share is a payment that lands at the mint and stays there
    if (!W) { this.splitWatchLater(); return; }
    // Settle what the watcher missed before deciding what to watch. This asks
    // the mint for anything the ledger cannot answer, so it is async; the
    // rest runs once it knows.
    const go = W.splitReconcile ? W.splitReconcile() : Promise.resolve(0);
    go.then(() => this.resumeSplitNow(force)).catch(() => this.resumeSplitNow(force));
  }

  /* Watch the open shares again, before the watchers time out.
   *
   * W.watch gives up after an hour (timeoutMs below), and nothing re-armed it:
   * a bill left collecting on the table stopped being watched at the hour mark
   * and every share paid after that landed at the mint unclaimed. The same
   * shape as the on-chain watcher that stopped asking — a timer that ends
   * without leaving another behind. Well
   * inside the hour, so a watch is always replaced rather than mourned. */
  SPLIT_REWATCH_MS = 1500000;

  splitWatchLater() {
    clearTimeout(this._spResumeT);
    /* Forced: this timer is the whole reason the watchers outlive the hour
     * they are given, so its pass always arms a new set. The wake and
     * mint-connect passes are the ones that must not. */
    this._spResumeT = setTimeout(() => this.resumeSplit(true), this.SPLIT_REWATCH_MS);
  }

  resumeSplitNow(force) {
    const W = window.FoxyWallet;
    clearTimeout(this._spResumeT);
    // the wallet cannot say yet whether a bill is open: come back to it
    if (!W || !W.splitPending) { this.splitWatchLater(); return; }
    /* A bill paid in full while no split screen was up: its record is let go here. It stays on file only for the
     * all-paid screen to read, and with no such screen up nothing ever dismissed it, so it sat on file for good. */
    const rec = W.splitRecord ? W.splitRecord() : null;
    if (rec && rec.rows.every(r => r.paid) && !/^sp/.test(String(this.state.screen || '')) && W.splitClear) {
      W.splitClear();
      console.log('[foxy] a bill paid in full while away is let go');
      return;
    }
    const s = W.splitPending();
    /* No bill half-collected needs no timer: one cannot appear on its own,
     * since spStart both makes the invoices and watches them. */
    if (!s) return;
    if (s.done) {
      // settled while the app was away; nothing to collect
      console.log('[foxy] the pending split is already settled');
      return;
    }
    // shares still owed: stay watched past the hour the watchers last
    this.splitWatchLater();
    /* Not an invoice that ran out more than an hour ago: nobody can pay it now, and asking the mint about it every few
     * seconds for an hour was all a reopened share got (red team 2026-11-22, SPL-M8). The reconcile on every history
     * load still asks the mint about it, and the share can still be paid another way. */
    const open = s.rows.filter(r => !r.paid && !(Number(r.exp) > 0 && Number(r.exp) + 3600000 < Date.now()));
    console.log('[foxy] resuming split:', open.length, 'of', s.rows.length, 'still owed');
    /* Same as when the split was created: the collecting screen is the
     * confirmation for these, so nothing else should announce them. Without
     * this the history sweep saw three unknown arrivals on every pass and
     * raised a confirmation for each, over and over. */
    this._seenTx = this._seenTx || {};
    s.rows.forEach(r => { if (r.hash) this._seenTx[r.hash] = true; });
    /* Already watching exactly these shares, and nowhere near the hour a
     * watcher lasts: leave them running.
     *
     * A watcher's own back-off is measured from when it was armed — one ask
     * every two seconds for the first two minutes, then ten, then thirty
     * (FoxyWallet.watch). Re-arming restarted that clock, and this runs on
     * every return to the foreground and every mint connect, so each return
     * put every open share back into the two-second phase. Nine returns in
     * five minutes on a phone held three invoices there the whole time: 165
     * mint requests over Tor in seven minutes for one bill on a table, each
     * its own circuit round trip (seen in a device log).
     *
     * The hour is still covered and nothing stops asking: splitWatchLater
     * above has already set the next pass at SPLIT_REWATCH_MS, well inside
     * it, and that pass passes force — it exists to replace the watchers and
     * always does. A share being paid changes which shares are open, which
     * arms a new set here too. A wake after a long sleep, where the watchers
     * may have run out while the app was away, ages out of the test below. */
    const want = open.map(r => r.hash).join(',');
    if (!force && this._spStops && this._spStops.length && this._spWatching === want
        && Date.now() - (this._spWatchedAt || 0) < this.SPLIT_REWATCH_MS) {
      console.log('[foxy] split: the open shares are already watched');
      return;
    }
    this.spStopWatch();
    this._spWatching = want;
    this._spWatchedAt = Date.now();
    // polled at uneven moments, so the shares of one bill are not asked about in step (SPL-H11)
    this._spStops = open.map(r => W.watch(r.hash, () => {
      W.splitMarkPaid(r.hash);
      // and the collecting screen ticks it at once, as a share paid while its screen was up is (SPL-M8)
      if (this.spSyncPaid) this.spSyncPaid();
      this.refreshBalance();
      this.loadHistory();
    }, { timeoutMs: 3600000, jitter: true }));
  }

  /* Back into the collecting screen from the history row. */
  openPendingSplit() {
    const W = window.FoxyWallet;
    const s = W.splitPending && W.splitPending();
    if (!s) { this.toast('That split is settled.'); this.loadHistory(); return; }
    // a bill kept before bills had names is given one, so its shares' requests say which bill they are for
    if (!s.id && W.splitSave) { s.id = this.spNewBill(); W.splitSave(s); }
    /* Its amounts as they were set (`amt`, `shares`), and a ways that is a number, as the screens compare it. A bill
     * kept before those were saved has its shares worked out from the sats each invoice asks, at this phone's price,
     * with nothing known of the collector's own part. */
    const ways = Number(s.ways) || (s.rows.length + 1);
    let shares = Array.isArray(s.shares) && s.shares.length === ways ? s.shares.map(x => Math.round(Number(x) || 0)) : null;
    let amt = shares ? String(shares.reduce((a, b) => a + b, 0)) : '';
    if (!shares) {
      const px = this.px ? this.px() : 0;
      const others = s.rows.map(r => (px > 0 ? Math.round((Number(r.sats) || 0) / 1e8 * px * 100) : 0));
      const all = Math.round(Number(s.amt || s.total) || 0);
      const sum = others.reduce((a, b) => a + b, 0);
      shares = [Math.max(0, all - sum)].concat(others);
      amt = String(Math.max(all, sum));
    }
    this.setState(p => ({
      spBill: s.id,
      screen: 'spWaiting',
      stack: p.stack.concat([p.screen]),
      spWays: ways,
      spAmt: amt,
      spShares: shares,
      spIdx: 0,
      spFromWaiting: false,
      spInvoices: s.rows.map(r => r.bolt11),
      spPaid: s.rows.map(r => !!r.paid),
    }));
  }

  /* A payer on Foxy can hand over ecash instead of paying their invoice: the
   * collector taps SCAN on that payer's screen and scans the token. A token
   * from this wallet's mint for exactly the share is taken and the payer
   * marked paid; anything else is refused and stays the payer's, with why. */
  spScanToken(idx) {
    const W = window.FoxyWallet;
    if (!W || !W.scan) return;
    const split = W.splitPending && W.splitPending();
    const row = split && split.rows && split.rows[idx];
    if (!row) { this.toast('That share\u2019s invoice is still being made.', true); return; }
    if (row.paid) { this.toast('That share is already paid.', true); return; }
    /* Not with no route. A token taken with no route is taken on trust, and a share ticked on it stayed ticked for
     * good, even when the mint later said that ecash was spent already. */
    if (this.offlineNow && this.offlineNow()) {
      this.toast('A share can be taken as a token only with a connection. Ask them to pay the invoice instead.', true);
      return;
    }
    // the bill's own mint, where its invoices are: not wherever the wallet is now
    const billMint = String(split.mint || W.mintUrl || '').replace(/\/+$/, '');
    W.scan('Scan an ecash token').then(text => {
      const t = String(text || '').trim();
      if (W.classify(t) !== 'token') { this.toast('That QR is not a Cashu token.', true); return; }
      const info = W.tokenInfo(t);
      if (!info || String(info.mint || '').replace(/\/+$/, '') !== billMint
          || String(W.mintUrl || '').replace(/\/+$/, '') !== billMint) {
        this.toast('That token is from ' + this.mintNameOf(info && info.mint) + '. Ask for one from '
          + this.mintNameOf(billMint) + ', or for the invoice to be paid.', true);
        return;
      }
      /* The share, or the share and the mint's fee on its pieces (a sat a piece at most): what it nets is checked
       * below. Anything more is another amount, and stays the payer's. */
      const face = Number(info.sats), want = Number(row.sats);
      const feeRoom = Array.isArray(info.proofs) ? info.proofs.length : 0;
      if ((info.unit && info.unit !== 'sat') || !(face >= want) || face > want + feeRoom) {
        this.toast('That token is for ' + this.group(info.sats) + ' sats; this share is '
          + this.group(row.sats) + ' sats.', true);
        return;
      }
      /* And still owed, by this bill, now the camera has closed: it may have been paid while it was open. */
      const now = W.splitPending && W.splitPending();
      const still = now && now.id === split.id && now.rows && now.rows[idx];
      if (!still || still.hash !== row.hash || still.paid) {
        this.toast('That share was paid while the camera was open. The token was not taken.', true);
        return;
      }
      this.showMelt('Receiving ecash\u2026');
      return W.receiveToken(t, { now: true }).then(r => {
        this.hideMelt();
        const got = Number(r && r.sats) || 0;
        if (r && r.trusted) {
          this.toast('The token is taken but not yet checked with the mint, so this share stays owed.', true);
          return;
        }
        if (!(got >= Number(row.sats))) {
          this.toast('That token came to ' + this.group(got) + ' sats after the mint\u2019s fee; this share is '
            + this.group(row.sats) + ' sats. It is in your wallet, and the share is still owed.', true);
          return;
        }
        // the share's screens report it: no confirmation of its own
        if (r && r.hash) this.txIsNew(r.hash);
        if (this.state.tapArmed) this.setState({ tapArmed: false });
        this.spMarkPaid(idx, row.hash);
        this.spPaidOnScreen(idx, 'by scan');
      });
    }).catch(e => { this.hideMelt(); this.claimFailed(e, () => this.spScanToken(idx)); });
  }

  /* One share's watcher, found by its invoice where that is known (the rows a
   * resumed split watches are only the open ones, so their positions are not
   * the shares' own) and by position otherwise. */
  spStopOne(i, hash) {
    const stops = this._spStops || [];
    const hashes = String(this._spWatching || '').split(',');
    let at = hash ? hashes.indexOf(String(hash)) : -1;
    if (at < 0 && !hash && hashes.length === this.spOthers()) at = i;
    if (at < 0 || typeof stops[at] !== 'function') return;
    try { stops[at](); } catch (e) {}
    stops[at] = () => {};
    console.log('[foxy] split: share ' + (i + 1) + ' is paid; its invoice is no longer watched');
  }

  spStopWatch() {
    (this._spStops || []).forEach(f => { try { f(); } catch (e) {} });
    this._spStops = [];
    // stopped on purpose, so the next pass arms rather than recognising these
    this._spWatching = null;
    this._spWatchedAt = 0;
  }

  /* Copy something that is money.
   *
   * A token is spendable by whoever holds the text, and the general
   * pasteboard has no expiry and syncs to every paired Apple device. The
   * native side can mark a copy device-only and short-lived; the web API
   * cannot. Falls back to the ordinary path off-device. */
  copySecret(text) {
    const str = String(text || '');
    if (!str) return false;
    const mh = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.foxy;
    if (mh) {
      try {
        FoxyStore.post({ id: 'copy-' + Date.now(), action: 'copy', text: str, sensitive: true });
        return true;
      } catch (e) {}
    }
    return this.copyText(str);
  }

  copyText(text) {
    const str = String(text || '');
    if (!str) return false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(str);
        return true;
      }
    } catch (e) {}
    try {
      const ta = document.createElement('textarea');
      ta.value = str;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, str.length);   // iOS ignores select() on its own
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch (e) { return false; }
  }
