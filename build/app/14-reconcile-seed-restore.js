
  /* Ecash reconcile set aside instead of deleting: the person sees it and
   * decides. There was no way to see or restore it before. */
  /* Set-aside ecash with no record of its mint (quarantinedUnknown) is said
   * separately. It was counted in the card's figure and offered back, and
   * PUT IT BACK left it where it was without a word: unquarantine will not
   * guess a mint for it. When that is all there is, the card only says so \u2014
   * there is nothing to press. Nothing here deletes anything. */
  offerQuarantine() {
    const W = window.FoxyWallet;
    const sats = W && W.quarantinedSats ? W.quarantinedSats() : 0;
    const unknown = Math.min(sats, W && W.quarantinedUnknown ? W.quarantinedUnknown() : 0);
    const shown = sats + '|' + unknown;
    if (!sats || this._quarantineShown === shown) return;
    this._quarantineShown = shown;
    const noMint = (n) => this.group(n) + ' sats of set-aside ecash ' + (n === sats ? '' : 'also ')
      + 'have no record of which mint issued them, so Foxy keeps them aside rather than guess. '
      + 'They are not in your balance and nothing has been deleted.';
    if (unknown >= sats) {
      this.blockedCard('quarantine', {
        tone: 'warn',
        title: 'ECASH SET ASIDE',
        reason: noMint(unknown),
      });
      return;
    }
    this.blockedCard('quarantine', {
      tone: 'warn',
      title: 'ECASH SET ASIDE',
      reason: this.group(sats - unknown) + ' sats the mint called spent could not be rebuilt from your '
        + 'seed, so Foxy set them aside instead of deleting them. If you know this ecash is '
        + 'still good, put it back; otherwise leave it.',
      chip: unknown ? noMint(unknown) : undefined,
      retry: 'PUT IT BACK',
      go: () => {
        // asks the mint first, and waits its turn behind any payment
        W.unquarantine().then(r => {
          if (r.back) this.toast(this.group(r.back) + ' sats put back');
          else if (r.stillSpent) this.toast('The mint still says that ecash is spent, so it stays set aside.', true);
          else if (r.elsewhere) this.toast('That ecash is from another mint \u2014 switch to it to put it back.', true);
          else if (r.unknown) this.toast(this.group(r.unknown) + ' sats have no record of their mint, so they stay set aside.', true);
          this.refreshBalance();
        }).catch(e => this.toast(W.reason(e), true));
      },
    });
  }

  // The seed phrase, shown on demand. Built in plain DOM for the same reason
  // as the other overlays: it must appear reliably, and it must not depend on
  // the design runtime re-rendering.
  showSeed() {
    const _tx = (s) => (typeof s === 'string' && typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(s) : s);
    const W = window.FoxyWallet;
    if (!W || !W.showSeedNative) { this.toast('Seed phrases are not available on this build.', true); return; }
    /* The words are the phone's, and its own screen shows them
     * (W.showSeedNative), opened as this sheet opens. The sheet keeps what is
     * around them: showing them again and verifying. */

    const el = (style, text) => {
      const d = document.createElement('div');
      d.style.cssText = style;
      if (text) d.textContent = _tx(text);
      return d;
    };

    // Metrics lifted from the confirm screens so this reads as part of the app
    // rather than a panel bolted onto it.
    const TITLE = 'font-family:SatSymbol,Sora,system-ui,sans-serif;font-size:22px;font-weight:800;'
      + 'letter-spacing:-0.022em;color:#fff;text-align:center;line-height:1.25';
    const SUB = 'padding:3px 6px 16px;font-size:22px;font-weight:600;letter-spacing:-0.005em;'
      + 'color:rgba(255,255,255,.62);text-align:center;text-wrap:pretty;line-height:1.35';
    const RULE = 'height:1px;background:rgba(255,255,255,.12);margin:0 0 16px';
    const SECONDARY = 'height:56px;border-radius:28px;background:rgba(255,255,255,.07);'
      + 'border:1.5px solid rgba(255,255,255,.18);box-sizing:border-box;display:flex;'
      + 'align-items:center;justify-content:center;font-family:SatSymbol,Sora,system-ui,sans-serif;'
      + 'font-size:22px;font-weight:700;letter-spacing:0.02em;color:#fff;cursor:pointer';
    const CTA = 'height:60px;border-radius:30px;background-color:#DC7F1C;'
      + "background-image:radial-gradient(120% 84% at 26% 0%,rgba(255,240,220,.26),"
      + "rgba(255,240,220,0) 62%),linear-gradient(168deg,rgba(247,154,60,.62),"
      + "rgba(232,98,42,.72) 48%,rgba(194,74,27,.78)),url('foxy-fur.webp');"
      + 'background-repeat:no-repeat,no-repeat,no-repeat;background-size:auto,auto,150% auto;'
      + 'background-position:center,center,50% 34%;display:flex;align-items:center;'
      + 'justify-content:center;font-family:SatSymbol,Sora,system-ui,sans-serif;font-size:22px;'
      + 'font-weight:700;letter-spacing:0.02em;color:#fff;cursor:pointer;'
      + 'box-shadow:inset 0 2px 0 rgba(255,255,255,.4),inset 0 -4px 0 rgba(0,0,0,.16),'
      + '0 12px 24px rgba(220,127,28,.34)';
    const SHEET = 'position:absolute;inset:0;z-index:2147483551;background:#050805;'
      + 'overflow:auto;font-family:Figtree,system-ui,-apple-system,sans-serif;'
      + 'padding:0 22px 34px;box-sizing:border-box;display:flex;flex-direction:column';

    const root = document.createElement('div');
    root.style.cssText = SHEET.replace('2147483551', '2147483550');
    // its DELETE wipes the wallet: closed by the lock, as the delete prompts are (pinLock)
    root.setAttribute('data-foxy-close-on-lock', '');

    // header row: back on the left, title centred under. DELETE ALL DATA is in SETTINGS now, not here (the keeper, 2026-11-27).
    // Leaving by the back button changes nothing — the words are already saved.
    const bar = el('display:flex;align-items:center;justify-content:space-between;'
      + 'gap:12px;padding:56px 0 0;flex:none');
    const back = el('flex:none;width:52px;height:52px;border-radius:50%;'
      + 'background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.16);'
      + 'box-sizing:border-box;display:flex;align-items:center;justify-content:center;'
      + 'cursor:pointer');
    back.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" '
      + 'stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'
      + '<path d="M19.5 12H5m0 0 6-6m-6 6 6 6"></path></svg>';
    back.addEventListener('click', () => root.remove());
    bar.appendChild(back);
    bar.appendChild(el('flex:1'));
    root.appendChild(bar);

    root.appendChild(el('padding:14px 0 0;' + TITLE, 'YOUR SEED PHRASE'));
    root.appendChild(el(SUB,
      'These twelve words recover everything, on any Cashu wallet. The phone shows them '
      + 'on its own screen, where Foxy’s page cannot read them. Write them down on paper, '
      + 'never take a photo of them or save them on a computer.'));
    if (typeof window !== 'undefined' && window.FoxyI18n && window.FoxyI18n.lang() !== 'en') {
      const notice = window.FoxyI18n.recoveryWordsNotice ? window.FoxyI18n.recoveryWordsNotice() : '';
      if (notice) {
        root.appendChild(el('padding:0 6px 14px;font-size:16px;font-weight:700;color:rgba(242,128,46,.95);text-align:center',
          notice));
      }
    }
    root.appendChild(el(RULE));

    // the words are on the phone's screen, behind its TAP TO REVEAL; from here they are shown again
    const again = el('flex:none;' + SECONDARY, 'SHOW MY WORDS');
    again.addEventListener('click', () => this.showSeedOnPhone(false, shown));
    root.appendChild(again);

    root.appendChild(el('flex:1;min-height:16px'));

    

    // once the phrase has been checked there is nothing left to verify
    const done = el('margin-top:10px;flex:none;' + CTA, 'VERIFY WORDS');
    /* Hidden until the words have been looked at: there is nothing to verify
     * before TAP TO REVEAL has been pressed on the phone's screen. The phone says whether it was, and a quiz passed there
     * leaves nothing to verify here either. */
    done.style.display = 'none';
    const checked = !!(W.backedUp && W.backedUp());
    const shown = (r) => {
      if (checked || (r && r.verified)) { done.style.display = 'none'; return; }
      if (r && r.revealed) done.style.display = '';
    };
    done.addEventListener('click', () => {
      root.remove();
      // straight into the check, which is an overlay like this screen is
      this.showVerify();
    });
    root.appendChild(done);

    document.body.appendChild(root);
    this.showSeedOnPhone(false, shown);
  }

  /* DELETE ALL DATA, in SETTINGS under PRIVACY POLICY (the keeper, 2026-11-27; it was held on the phone's seed screen):
   * three prompts, then the wipe, which asks iOS for Face ID or the passcode. `overlay` is removed once it is done. */
  DELETE_ALL_PAUSE_MS = 600;
  /* SEND ALL's tokens still on this phone (MAKE ECASH, their notes marked `sendAll`): a token nobody has claimed is money in a
   * string, and TAKE IT BACK for it goes with the wipe. Said on DELETE ALL DATA's first prompt (the keeper's design, 9 Dec;
   * review L6); '' when there are none. Read from this phone's notes, with no request. */
  sendAllTokensWords() {
    const W = window.FoxyWallet;
    let list = [];
    try { list = W && W._sentTokens ? W._sentTokens() : []; } catch (e) { list = []; }
    // (the merge) a wallet that answers nothing (a stand-in, a page before its wallet): no tokens, and DELETE ALL DATA still asks
    if (!Array.isArray(list)) list = [];
    const any = list.some((e) => {
      try { return !!(e && e.hash && !e.card && W.tagsFor && W.tagsFor(e.hash).sendAll); } catch (x) { return false; }
    });
    return any ? ' You made tokens with SEND ALL. One not claimed yet cannot be taken back after this.' : '';
  }

  /* Unclaimed locked tokens still on this phone: erasing this phone deletes the payer's only copy. */
  lockedTokensWords() {
    const W = window.FoxyWallet;
    let list = [];
    try { list = W && W._sentTokens ? W._sentTokens() : []; } catch (e) { list = []; }
    if (!Array.isArray(list)) list = [];
    const any = list.some((e) => {
      try { return !!(e && e.hash && !e.card && W.tagsFor && W.tagsFor(e.hash).locked); } catch (x) { return false; }
    });
    return any ? ' Some ecash you sent has not been picked up yet. Erasing this phone deletes your only copy.' : '';
  }

  /* Ecash ID payments in the outbox that no relay has taken yet: the only copy is on this phone, so wiping now loses them. */
  cidUnsentWords() {
    const W = window.FoxyWallet;
    let rows = [];
    try { rows = W && W.cashuIdOutbox ? W.cashuIdOutbox() : []; } catch (e) { rows = []; }
    if (!Array.isArray(rows)) rows = [];
    const any = rows.some((r) => !!(r && (r.state === 'out' || r.state === 'making') && !r.sentAt));
    return any ? ' An Ecash ID payment has not left this phone yet. Wait for it to go, or it will be lost.' : '';
  }

  /* Guest till payments still waiting to be confirmed by the keeper: erasing this phone deletes the only copy (no amounts or details). */
  tillPendingWords() {
    const W = window.FoxyWallet;
    let n = 0;
    try { n = W && W.tillPendingCount ? Number(W.tillPendingCount()) || 0 : 0; } catch (e) { n = 0; }
    return n > 0 ? ' Some till payments are still waiting to be confirmed by the keeper. Erasing this phone deletes them.' : '';
  }

  /* DELETE ALL DATA is refused while money is moving (audit 2026-12-11 H4): a SEND ALL between its legs, a payment, a swap or
   * anything holding the proof lock would write its record or row into the new wallet, or strand what it carries. Asked at
   * the first prompt and again at the wipe. Answers true when refused (and said). Money in flight only (`moneyMoving`, a request
   * being paid, the phone on its way home), not a receive screen still watching its invoice, which would refuse it for an hour. */
  deleteAllRefused() {
    const W = window.FoxyWallet;
    /* And a trip home SEND ALL still owes (the wallet's `homeOwed`, outside audit #2 NEW-H7): landing after the erase made
     * the old wallet's mint the new wallet's. */
    const owed = !!(W && W.homeOwedTo && W.homeOwedTo());
    const moving = (this.moneyMoving && this.moneyMoving()) || this._homeGoing || this.state.reqBusy || this.state.reqSwapping || owed;
    if (!moving) return false;
    this.toast('Something else is moving money right now. Try again in a moment.', true);
    return true;
  }

  askDeleteAll(overlay) {
    if (this.deleteAllRefused()) return;
    const _tx = (s) => (typeof s === 'string' && typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(s) : s);
    const el = (style, text) => {
      const d = document.createElement('div');
      d.style.cssText = style;
      if (text) d.textContent = _tx(text);
      return d;
    };
    /* Three prompts before anything is erased. The first states what goes, the
     * others exist because the first is the one people tap through. */
    /* A card rather than a full sheet: dimmed backdrop, red-edged panel from
     * the bottom, bin in a red circle, the destructive action first and a
     * plain dismiss under it. Same words as before. */
    const ask = (title, body, onYes) => {
      const back = document.createElement('div');
      back.setAttribute('data-foxy-close-on-lock', '');     // pinLock closes it
      back.style.cssText =
        'position:fixed;inset:0;z-index:2147483600;background:rgba(0,0,0,.72);'
        + 'display:flex;flex-direction:column;justify-content:flex-end;'
        + 'animation:foxyIn .16s ease';

      const card = el(
        'position:relative;background:#141518;border-radius:28px 28px 0 0;'
        + 'padding:28px 26px calc(31px + env(safe-area-inset-bottom));display:flex;'
        + 'flex-direction:column;align-items:center;'
        + 'border-top:1px solid rgba(255,92,92,.5);'
        + 'box-shadow:inset 0 2px 0 rgba(255,92,92,.55)');

      const ring = el('width:72px;height:72px;border-radius:50%;background:rgba(255,92,92,.14);'
        + 'display:flex;align-items:center;justify-content:center;flex:none');
      ring.innerHTML =
        '<svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#FF5C5C" '
        + 'stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">'
        + '<path d="M4 7h16M9.5 7V5.4A1.4 1.4 0 0 1 10.9 4h2.2a1.4 1.4 0 0 1 1.4 1.4V7"></path>'
        + '<path d="M6.4 7 7.3 19a1.6 1.6 0 0 0 1.6 1.5h6.2a1.6 1.6 0 0 0 1.6-1.5L17.6 7"></path>'
        + '</svg>';
      card.appendChild(ring);

      card.appendChild(el('font-family:Sora,system-ui,sans-serif;font-size:22px;font-weight:700;'
        + 'letter-spacing:-0.022em;color:#fff;text-align:center;margin-top:16px', title));
      card.appendChild(el('font-size:18px;font-weight:500;line-height:1.4;'
        + 'color:rgba(255,255,255,.62);text-align:center;margin-top:7px;text-wrap:pretty', body));

      const go = el('align-self:stretch;margin-top:24px;flex:none;height:60px;border-radius:30px;'
        + 'background:#E05252;display:flex;align-items:center;justify-content:center;'
        + 'font-family:Sora,system-ui,sans-serif;font-size:20px;font-weight:800;'
        + 'letter-spacing:0.02em;color:#fff;cursor:pointer', 'DELETE');
      const no = el('align-self:stretch;margin-top:12px;flex:none;height:56px;border-radius:28px;'
        + 'border:1.5px solid rgba(255,255,255,.22);box-sizing:border-box;display:flex;'
        + 'align-items:center;justify-content:center;font-family:Sora,system-ui,sans-serif;'
        + 'font-size:18px;font-weight:800;color:#fff;cursor:pointer', 'DISMISS');

      /* DELETE sits at the same place on all three cards: a tap within DELETE_ALL_PAUSE_MS of a card appearing is not taken, so a
       * fast double or triple tap cannot answer the next card before it has been seen (red team, 2026-11-27) */
      const shownAt = Date.now();
      go.addEventListener('click', () => {
        if (Date.now() - shownAt < this.DELETE_ALL_PAUSE_MS) return;
        back.remove();
        onYes();
      });
      no.addEventListener('click', () => back.remove());
      back.addEventListener('click', (e) => { if (e.target === back) back.remove(); });
      card.appendChild(go);
      card.appendChild(no);
      back.appendChild(card);
      document.body.appendChild(back);
    };

    /* An on-chain address given out from this phone has a key only this phone holds: money sent to it after the wipe
     * cannot be collected, words or not (ONC-H2). Said on the first prompt, with no step added. */
    let atRisk = 0;
    try { atRisk = (window.FoxyWallet && window.FoxyWallet.onchainAtRisk) ? window.FoxyWallet.onchainAtRisk() : 0; } catch (e) { atRisk = 0; }
    /* Three prompts (the keeper, 2026-11-27): first what is deleted, then ARE YOU SURE?, then ARE YOU TRIPLE SURE?. Only the
     * third's DELETE goes on to the wipe, which still asks iOS for its Delete alert and Face ID or the passcode; DISMISS, or a
     * tap off the card, at any of them deletes nothing. */
    ask('DELETE ALL DATA',
        'Every mint balance on this phone is erased and a new seed phrase is '
        + 'generated. Only this wallet’s twelve words can bring it back.'
        + (atRisk > 0 ? ' Your on-chain addresses work only on this phone. Money sent to them after this is lost.' : '')
        + this.sendAllTokensWords()
        + this.lockedTokensWords()
        + this.cidUnsentWords()
        + this.tillPendingWords(),
        () => ask('ARE YOU SURE?',
          'Are you sure you want to delete the keys and all data on this device?',
          () => ask('ARE YOU TRIPLE SURE?',
            'This cannot be undone.',
            () => this.wipeAndRestart(overlay))));
  }

  /* The phone's own screen for the words (verify false) or its quiz (true).
   * Resolves { verified } or null; the wallet marks a passed quiz backed up.
   * `then` hears the answer; a refusal is said as a toast. */
  showSeedOnPhone(verify, then) {
    const W = window.FoxyWallet;
    return Promise.resolve().then(() => W.showSeedNative({ verify: !!verify })).then(r => {
      if (verify && r && r.verified) this.toast('Your seed phrase is checked');
      if (then) then(r);
      return r;
    }).catch(e => {
      this.toast(W.reason(e), true);
      return null;
    });
  }

  /* Wipe, then act as if the app had just been installed. */
  wipeAndRestart(overlay) {
    const W = window.FoxyWallet;
    if (this.deleteAllRefused()) return Promise.resolve();
    // the seed's delete waits on an iOS alert; a Cancel there erases nothing
    return Promise.resolve().then(() => W.wipeDevice()).then(res => this.wipedAndRestarting(overlay, res),
      e => this.toast(W.reason(e), true));
  }

  wipedAndRestarting(overlay, res) {
    const W = window.FoxyWallet;
    if (overlay) overlay.remove();
    clearInterval(this._refreshT);
    /* nor is a trip home owed by the old wallet (NOT BACK HOME YET's `_homeOwed`, a crossing's `_crossCameFrom`) made in the
     * new one: the next route took it to the erased wallet's mint (outside audit #2, review R1) */
    this._homeOwed = null;
    this._crossCameFrom = null;
    this._homeWaiting = false;
    // nothing waits to keep a choice in a wallet that is gone (10-pin.js, `holdSwapWatchStop`)
    if (this.holdSwapWatchStop) this.holdSwapWatchStop();
    // nor watches the invoices of a bill that was in it
    clearTimeout(this._spResumeT);
    if (this.spStopWatch) this.spStopWatch();
    this._spWatching = null;
    this._spWatchedAt = 0;
    this.setState({
      walletLive: false, balSats: null, balUsd: null,
      // (HIDE BALANCE went with every foxy.* key: the new wallet is shown, as at its next launch)
      hidden: false,
      screen: 'home', stack: [], contacts: [], txs: [],
      spPaid: [], spInvoices: [], spShares: null, spBill: '',
    });
    console.log('[foxy] device wiped;', res.removed, 'keys removed, new seed generated');
    this.toast('Everything erased. A new seed phrase was generated.');
    this.retryConnect(W.defaultMint, 0);
  }

  // Swipe in from the left edge to go back, the way iOS does everywhere else.
  //
  // Listens on the document rather than any one screen, so it works wherever
  // you are without touching the markup. Only gestures that START within 24px
  // of the left edge count, so it never fights a horizontal scroll or a drag
  // inside the page.
  watchEdgeSwipe() {
    if (this._edgeOn) return;
    this._edgeOn = true;

    const EDGE = 24;      // how close to the edge it has to start
    const TRAVEL = 64;    // how far right before it counts
    const SLOP = 48;      // vertical wander allowed
    let live = false, x0 = 0, y0 = 0, t0 = 0;

    const start = (e) => {
      const t = e.touches && e.touches[0];
      if (!t) return;
      live = t.clientX <= EDGE;
      x0 = t.clientX; y0 = t.clientY; t0 = Date.now();
    };

    const end = (e) => {
      if (!live) return;
      live = false;
      const t = (e.changedTouches && e.changedTouches[0]);
      if (!t) return;

      const dx = t.clientX - x0;
      const dy = Math.abs(t.clientY - y0);
      const ms = Date.now() - t0;
      if (dx < TRAVEL || dy > SLOP || ms > 800) return;
      // nothing under the lock, nor under a PIN pad, which has its own way out
      if (this._pinLocked || this._pinEl) return;

      // the menu is a layer, not a screen: close that first
      if (this.state.open0) { this.setState({ open0: false }); return; }
      // and never leave a payment mid-flight
      if (this.state.sendPhase === 'in' || this.state.sendPhase === 'onchain') return;
      // nor SEND ALL's report while it runs (26zc-send-all.js `saHoldsScreen`)
      if (this.saHoldsScreen && this.saHoldsScreen()) return;
      if (this.state.screen === 'home') return;
      // nor off the till's SET AMOUNT, whose way out is its X and the lock behind it (26m-till.js)
      if (this.tillIdle && this.tillIdle()) return;

      console.log('[foxy] edge swipe: back');
      this.back();
    };

    document.addEventListener('touchstart', start, { passive: true });
    document.addEventListener('touchend', end, { passive: true });
    this._edgeOff = () => {
      document.removeEventListener('touchstart', start);
      document.removeEventListener('touchend', end);
    };
  }

  // Clear a list, on two taps. A single tap arms it and says so; a second
  // within four seconds does it. Neither touches money — history is a local
  // record the mint does not keep, and contacts are just saved names.
  /* History asks twice, with cards and not a toast (2026-11-03): ARE YOU SURE?, then ARE YOU TRIPLE SURE?, each with YES, DELETE
   * and KEEP IT, and only the second YES deletes (`clearHistoryNow`). It is the only record of these payments there is: the mint
   * keeps none. Contacts keep the two taps. */
  askClear(which) {
    const W = window.FoxyWallet;
    if (!W) return;
    if (which === 'history') {
      this._armed = null;
      this.blockedCard('clearHistoryAsk', {
        tone: 'ask', title: 'ARE YOU SURE?',
        reason: 'This deletes the history on this phone. Your money stays where it is.',
        retry: 'YES, DELETE',
        go: () => this.blockedCard('clearHistoryAgain', {
          tone: 'ask', title: 'ARE YOU TRIPLE SURE?',
          reason: 'The mint keeps no record of your payments, so once this history is gone nothing can bring it back.',
          retry: 'YES, DELETE',
          go: () => this.clearHistoryNow(),
          shut: { label: 'KEEP IT' },
        }),
        shut: { label: 'KEEP IT' },
      });
      return;
    }
    const now = Date.now();
    if (this._armed === which && now - (this._armedAt || 0) < 4000) {
      this._armed = null;
      if (which === 'history') this.clearHistoryNow();
      else {
        W.clearContacts();
        // history would otherwise write every past payee straight back
        this._contactsCleared = true;
        this.setState({ contacts: [] });
        this.toast('Contacts cleared');
      }
      return;
    }
    this._armed = which;
    this._armedAt = now;
    this.toast('Tap again to clear ' + which);
  }

  /* History cleared, once both cards have said yes (`askClear`), at once.
   *
   * It used to ask the mint first whether every sent token had been claimed, one token on its own circuit, and only then show a
   * third card whose button did the clearing. On a phone with 125 kept tokens that took 36 seconds, the holder had left the
   * screen by then, and nothing was ever cleared. The second YES now clears, and what was kept is said afterwards from this
   * phone's own notes, which costs no request: a sent token nobody has claimed is money in a string, and clearing keeps its text
   * (`clearHistory`); so is a load still on a card, kept for taking a lost card back. */
  clearHistoryNow() {
    const W = window.FoxyWallet;
    if (!W) return;
    W.clearHistory({ forgetToken: true });
    this.toast('History cleared');
    // what was kept is said first; the list behind it reloads after
    try { this.sayWhatClearingKept(W); } catch (e) { console.warn('[foxy] what clearing history kept could not be said:', e && e.message); }
    this.loadHistory();
  }

  sayWhatClearingKept(W) {
    let kept = [];
    try { kept = W._sentTokens ? W._sentTokens() : []; } catch (e) { kept = []; }
    if (!kept.length) return;
    /* Each unit summed on its own, never added together: '1,200 sats and $ 3.00'. A dollar token's `sats` is null; its cents
     * are in `amount` under unit 'usd'. Card loads are counted apart: they are not tokens the holder handed to anyone. */
    const by = {};
    let sent = 0, loads = 0;
    kept.forEach((e) => {
      if (e && e.card) { loads += 1; return; }
      let info = null;
      try { info = W.tokenInfo ? W.tokenInfo(e.token) : null; } catch (x) { info = null; }
      if (!info) return;
      sent += 1;
      const u = String(info.unit || 'sat');
      const n = u === 'sat' ? (Number(info.sats != null ? info.sats : info.amount) || 0) : (Number(info.amount) || 0);
      by[u] = (by[u] || 0) + n;
    });
    if (!sent && !loads) return;
    const figures = Object.keys(by).sort((a, b) => (a === 'usd' ? -1 : b === 'usd' ? 1 : 0))
      .map((u) => (u === 'sat' ? this.group(by[u]) + ' sats' : this.unitMoney(by[u], u))).join(' and ');
    const words = [];
    if (sent) {
      words.push((sent === 1 ? 'A token you sent' : sent + ' tokens you sent') + ', ' + figures + ', '
        + (sent === 1 ? 'has' : 'have') + ' not been claimed');
    }
    if (loads) words.push((loads === 1 ? 'a load on one of your cards is' : loads + ' loads on your cards are') + ' kept for taking a lost card back');
    this.blockedCard('unclaimedTokens', {
      tone: 'warn',
      title: 'UNCLAIMED ECASH',
      reason: words.join(', and ') + '. ' + (sent + loads === 1 ? 'It stays' : 'They stay') + ' on this phone, to hand over or take back.',
      chip: 'The rest of history is cleared.',
    });
  }
