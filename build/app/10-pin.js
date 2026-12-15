
  // Retry banner, built in plain DOM so it does not depend on the design
  // runtime re-rendering.
  /* A failure, over the screen it happened on.
   *
   * The BLOCKED entries were designed as full screens. As screens they render
   * black here, and they take the whole view for something that should not
   * cost you the amount you just typed. Same words, same tone, same retry
   * target — as a card.
   *
   * Plain DOM on document.body, so it does not depend on the design runtime,
   * and therefore outside the theme scope: every colour here is literal.
   */
  /* The lock, and the flow that sets it up.
   *
   * These are DOM overlays rather than template screens: the lock has to be
   * up before the app is usable, including before the gate, and an overlay
   * does not wait on a render. It is the same approach blockedCard uses.
   */
  /* ---- SECURE FOXY: what stands in front of the wallet ---------------------
   *
   * Shown once, when the first money has landed and its confirmation has been
   * dismissed (paidDismissed). Before that there is nothing to protect and the
   * ask is friction in front of somebody who has not started; after it, Face ID starts being asked on every return to the
   * foreground, and this is where that is explained rather than sprung.
   *
   * Three answers, and none of them is a trap:
   *
   *   FACE ID        the seed stays behind .userPresence, which is what every
   *                  Foxy did before there was a choice
   *   FOXY PIN       a code for Foxy itself — the only one of the three that
   *                  helps when somebody is holding the phone already unlocked
   *   NO PROTECTION  the seed moves to the older keychain item, which the
   *                  phone's own lock screen protects and nothing else
   *
   * The last one is a deliberate choice, and it really is none: it would be
   * worse to offer it and still ask for Face ID on every return. The card says
   * what it costs, it is never the default, and MENU > SECURITY changes it
   * later.
   */
  SECURE_ASKED = 'foxy.secure.asked';

  /* Due once: money has arrived, and this has never been shown. */
  secureCardDue() {
    const W = window.FoxyWallet;
    if (!W || !W.bridged || !W.bridged()) return false;
    try { if (FoxyStore.getItem(this.SECURE_ASKED)) return false; } catch (e) { return false; }
    /* A protection chosen already (Face ID or none, in the menu or at a till's SET A LOCK FIRST; or a Foxy PIN set): the question has
     * been answered, so it is never put, and it is written down as asked. */
    let chosen = false;
    try { chosen = (W.secureChoice && W.secureChoice() !== '') || !!(W.pinIsSet && W.pinIsSet()); } catch (e) { chosen = false; }
    if (chosen) { this.secureCardShown(); return false; }
    const held = this.secureHeld();
    return held.sats || held.cents;
  }

  /* What the wallet holds, by kind: bitcoin (`sats`) and, at a mint with dollars, dollars (`cents`). Any money counts, so a
   * person whose first payment is in dollars is asked too. The figure the screen is showing (`balNow`, which may be part way
   * through its count-up) or the balance it is counting to, whichever is more. */
  secureHeld() {
    const b = /** @type {any} */ (this.balNow() || {});
    const s = this.state || {};
    return {
      sats: Math.max(Number(b.sats) || 0, Number(s.balSats) || 0) > 0,
      cents: Math.max(Number(b.cents) || 0, Number(s.balUsdCents) || 0) > 0,
    };
  }

  secureCardShown() {
    try { FoxyStore.setItem(this.SECURE_ASKED, String(Date.now())); } catch (e) {}
  }

  // SECURE FOXY's first line, naming what arrived
  secureReason() {
    const held = this.secureHeld();
    if (held.cents && !held.sats) return 'You have dollars in Foxy now. What should stand in front of them?';
    if (held.cents && held.sats) return 'You have money in Foxy now. What should stand in front of it?';
    return 'You have bitcoin in Foxy now. What should stand in front of it?';
  }

  /* Never over a till: whoever holds the phone there may be the cashier, and SET A FOXY PIN would make the lock theirs. Not
   * marked shown, so it comes once the till is closed. A PIN already set is asked for before a new one replaces it
   * (`pinSetup`). */
  offerSecureFoxy() {
    if (this.state && this.state.till) return;
    if (!this.secureCardDue()) return;
    this.secureCardShown();
    const W = window.FoxyWallet;
    this.blockedCard('secureFoxy', {
      tone: 'ask',
      title: 'SECURE FOXY',
      reason: this.secureReason(),
      chip: 'Face ID also guards your twelve words. With no protection, nothing does.',
      retry: 'USE FACE ID',
      go: () => this.chooseProtection('device'),
      shut: { label: 'SET A FOXY PIN', tap: () => this.pinSetup(() => {}) },
      also: { label: 'NO PROTECTION', tap: () => this.confirmNoProtection() },
    });
  }

  /* ---- CURRENCIES ------------------------------------------------------------
   *
   * The last first step, at a mint that issues dollars and bitcoin: after the
   * Tor gate, after the custody and passcode cards, after SECURE FOXY, and
   * before the home is used. Dollars or Bitcoin gives a home with one pill, and
   * its flows use that balance with no question; Both gives two pills and every
   * receive and send asks (the CURRENCY screen). A mint with one balance never
   * asks. Asked once at each mint: the answer is that mint's, kept by the
   * wallet (`setWalletChoice`), and MENU › CURRENCIES asks it again, at the
   * mint this phone is on, and says which.
   *
   * A tile is the answer: its tap goes on at once (`holdTap`). A choice of one currency changes what home shows:
   *   the other at nought     kept, and home shows the one balance
   *   the other holding some  the swap's own confirmation for the whole of
   *                           it into the one chosen, with its fee (26i-swap.js,
   *                           `swapSpec`); the choice is kept only once the swap
   *                           has landed (`holdSwapLanded`), and CANCEL, back, or
   *                           a swap that fails leaves the choice as it was
   *   what a swap leaves      (too little for the mint after its fee) a line
   *                           under the chosen balance, not a balance of its own,
   *                           and no question on a receive (`holdLeftover`)
   *   no route, never asked   the first time only: kept, the other's money left
   *                           where it is, a balance of its own until swapped
   * Money that arrives later in the other currency (a request already shown, a
   * card) is never hidden: past what was left, home shows its pill again, and
   * the choice stays as it was set. */
  holdDue() {
    const W = window.FoxyWallet;
    if (!this.twoUnitsOn() || !W || !W.setWalletChoice) return false;
    return !this.walletChoiceNow().hold && !this._holdLater;
  }

  /* Up when it is due and nothing else is: a card, the PIN pad, or a flow the
   * person is in. Tried again a moment later while something is up, a few
   * times, and then left for the next launch. */
  offerHoldChoice(tries) {
    const n = Number(tries) || 0;
    if (!this.holdDue()) return;
    const busy = !!(this._blockedEl && this._blockedEl.parentNode) || !!(this._pinEl && this._pinEl.parentNode)
      || this.state.screen !== 'home' || !!this.state.open0 || !!(this.state.hc && this.state.hc.open);
    if (busy) {
      clearTimeout(this._holdT);
      if (n < 40) this._holdT = setTimeout(() => this.offerHoldChoice(n + 1), 1500);
      // (left for the next launch: an arrival waiting for home does not wait for it, 26f-flashcard.js `arrivalHomeNow`)
      else this._holdGaveUp = true;
      return;
    }
    console.log('[foxy] two balances: asking what to hold');
    this.setState(p => ({ screen: 'holdChoice', stack: p.stack.concat([p.screen]), holdPick: '', holdReturn: '' }));
  }

  /* ---- the first run's last step: CURRENCIES --------------------------------
   *
   * After the words are made (the phone made the seed in this launch, the
   * wallet's `seedMade`) or restored (`adoptRestoreMint`), and before home:
   * the CURRENCIES screen, asked as a set-up step whatever the mint has said
   * so far, its answer written as MENU › CURRENCIES writes it (`holdKeep`).
   * Once answered, never again on the install (`FIRST_CURRENCIES`); backed
   * out of, a restore asks it, and a later launch at a mint of two balances
   * asks as ever (`offerHoldChoice`). Never where a choice is already kept or
   * the mint is known to issue one currency. A restore that
   * found money in dollars and in bitcoin asks nothing: both are kept, as a
   * choice of one would leave the other's money to swap. */
  FIRST_CURRENCIES = 'foxy.currencies.firstRun';

  // after the boot's seed read, and as the mint answers: a seed the phone made in this launch is a first run
  firstRunAfterSeed() {
    const W = window.FoxyWallet;
    let made = false;
    try { made = !!(W && W.seedMade && W.seedMade()); } catch (e) { made = false; }
    return made ? this.firstRunCurrencies('made') : false;
  }

  /* `why`: 'made' or 'restored'; `found`, for a restore: { sat, usd }, whether money was found in each. True where the
   * question went up. */
  firstRunCurrencies(why, found) {
    const W = window.FoxyWallet;
    if (!W || !W.setWalletChoice || this.state.till) return false;
    try { if (FoxyStore.getItem(this.FIRST_CURRENCIES)) return false; } catch (e) { return false; }
    if (this.walletChoiceNow().hold) return false;
    let units = [];
    try { units = (W.mintUnits && W.mintUnits()) || []; } catch (e) { units = []; }
    if (Array.isArray(units) && units.length === 1) return false;
    if (why === 'restored' && found && found.sat && found.usd) {
      if (this.holdSave('both', '', true)) {
        this.firstRunAnswered();
        console.log('[foxy] first run: a restore found dollars and bitcoin; both kept, nothing asked');
      }
      return false;
    }
    console.log('[foxy] first run (' + (why === 'restored' ? 'words restored' : 'words made') + '): asking which currencies to use');
    this.setState({ screen: 'holdChoice', stack: [], holdPick: '', holdFirst: true, holdReturn: '' });
    return true;
  }

  // the first run's question answered, here or by a restore: never asked as a set-up step again
  firstRunAnswered() {
    try { FoxyStore.setItem(this.FIRST_CURRENCIES, String(Date.now())); } catch (e) {}
  }

  /* Back from the question: not answered, so it is asked again next launch. */
  holdLater() {
    /* Opened from a receive's pencil (`holdEditFromReceive`): back is back into the receive, as it was, and nothing is
     * left to be asked again: a choice is already kept. */
    if (this.state.holdReturn === 'receive') {
      this.setState({ holdReturn: '', holdPick: '', holdSwap: '', holdFirst: false });
      this.back();
      return;
    }
    this._holdLater = true;
    this.setState({ screen: 'home', stack: [], holdPick: '', holdFirst: false });
  }

  /* A tap on a tile (the keeper, 2026-12-03): that choice, and on at once, as DONE or NEXT did for it. Only a tap on the
   * question as it stands goes on: one landing as the screen leaves (a double tap) does nothing, so a choice is never
   * kept twice and no second swap is started. A tap that does not go on (offline from the menu, a choice the wallet
   * refused) leaves the question up, to be tapped again. */
  holdTap(hold) {
    if (this._holdTapping || this.state.screen !== 'holdChoice') return;
    this._holdTapping = true;
    try {
      this.setState({ holdPick: hold });
      this.holdDone();
    } finally {
      this._holdTapping = false;
    }
  }

  /* The pencil on a receive's CURRENCY (and on its SET AMOUNT, where one balance was chosen for it): CURRENCIES, and Save or
   * back returns into the receive (`holdReturnState`). */
  holdEditFromReceive() {
    this.setState(p => ({
      screen: 'holdChoice', stack: p.stack.concat([p.screen]),
      holdPick: this.walletChoiceNow().hold, holdFirst: false, holdSwap: '', holdReturn: 'receive',
    }));
  }

  /* Where a kept choice goes: home, or, from a receive's pencil, the receive's start again, so its question is asked afresh
   * of the currencies that now stand (CURRENCY where both remain, SET AMOUNT in the one chosen: `syncWalletAsk`). */
  holdReturnState() {
    if (this.state.holdReturn === 'receive') {
      return {
        screen: 'amount', stack: ['home'], flow: 'receive',
        asset: '', network: '', amount: '', unit: 'USD', note: '', noteDraft: '', recipient: '', recipientKind: '',
        wallet: '', walletAuto: false, walletTapped: false,
        holdPick: '', holdSwap: '', holdFirst: false, holdReturn: '',
      };
    }
    return { screen: 'home', stack: [], holdPick: '', holdSwap: '', holdFirst: false, holdReturn: '' };
  }

  holdDone() {
    const hold = this.state.holdPick;
    if (!hold) { this.toast('Pick one first.', true); return; }
    /* Money in the other currency: NEXT, its swap first. The first time, with no route to swap by, the choice is
     * kept and the money left where it is, so setting up is never stuck on a connection. */
    if (this.holdNext()) { this.holdSwapStart(hold); return; }
    /* Money left in the other currency with no swap (the first time, with no route) is not a leftover: it stays a
     * balance of its own, a pill, until it is swapped. Only what a swap of all left is drawn as the line. */
    this.holdKeep(hold, !!this.holdSwapFrom(hold));
  }

  /* Whether the pick on screen is NEXT (a swap first) rather than DONE: one currency with money in the other, except
   * the first time with no route. */
  holdNext() {
    if (!this.holdSwapFrom()) return false;
    return !(!this.walletChoiceNow().hold && this.offlineNow());
  }

  /* The choice written, and home. False where the wallet would not keep it (said in a toast). */
  holdKeep(hold, noKept) {
    if (!this.holdSave(hold, '', noKept)) return false;
    if (this.state.holdFirst) this.firstRunAnswered();
    // chosen: home, not the menu again (01-ui-basics.js `menuReturnWatch`)
    if (this.menuReturnDrop) this.menuReturnDrop();
    this.setState(this.holdReturnState());
    this.refreshBalance();
    return true;
  }

  /* The choice written at `mint` (this mint when none is named), and nothing else. `noKept`: nothing of the other
   * currency is recorded as left beside it (`holdKept`). False where the wallet would not keep it (said in a toast). */
  holdSave(hold, mint, noKept) {
    const W = window.FoxyWallet;
    /* Both again, from MENU › CURRENCIES, is not written again: nothing changes. */
    const again = !mint && hold === 'both' && this.walletChoiceNow().hold === 'both';
    const patch = noKept ? { hold: hold, kept: 0 } : { hold: hold };
    try { if (!again) { if (mint) W.setWalletChoice(patch, mint); else W.setWalletChoice(patch); } } catch (e) {
      this.toast((W && W.reason) ? W.reason(e) : 'That could not be kept.', true);
      return false;
    }
    console.log('[foxy] two balances: holding ' + hold);
    return true;
  }

  /* The currency a choice of one would leave money in at this mint: 'usd' or 'sat' where it holds something, else ''.
   * Both, or nothing picked, leaves nothing behind. */
  holdSwapFrom(given) {
    const hold = given != null ? given : this.state.holdPick;
    const other = hold === 'dollars' ? 'sat' : hold === 'bitcoin' ? 'usd' : '';
    return other && this.unitBalance(other) > 0 ? other : '';
  }

  /* NEXT: the swap's confirmation (26i-swap.js), for all of the other balance into the one chosen, its rate asked at
   * once. SWAP there runs it and keeps the choice (`swapGo`, `holdSwapDone`). Nothing is written before. */
  holdSwapStart(hold) {
    if (this.offlineNow()) { this.toast('Swapping needs the mint.', true); return; }
    const from = this.holdSwapFrom(hold);
    if (!from) return;
    const to = from === 'usd' ? 'sat' : 'usd';
    const have = this.unitBalance(from);
    console.log('[foxy] two balances: ' + hold + ' chosen with ' + this.unitWord(from).toLowerCase() + ' held, so all of it is swapped first');
    // this phone's own swap, nothing asked ahead for another
    this._swapCard = null;
    this._swapAhead = null;
    this._swapProbed = {};
    this._swapProbeWanted = null;
    clearTimeout(this._swapTypedT);
    this._swapTypedT = null;
    this.setState(p => ({
      screen: 'swapConfirm', stack: p.stack.concat([p.screen]),
      swapFrom: from, swapTo: to, swapAmount: have, swapAll: true,
      swapQuote: null, swapNewRate: false, swapErr: '', swapErrAmount: false, swapQuoting: false, swapBusy: false,
      swapResult: null, swapRequotes: 0, swapLapsed: false, swapProbing: false, holdSwap: hold,
    }));
    this.swapAsk(false, have, true);
  }

  /* The choice this swap confirmation was opened for (`holdSwapStart`), or '': only while it stands right over
   * CURRENCIES, so no other swap is ever taken for it. */
  holdSwapFor() {
    const s = this.state;
    const stk = s.stack || [];
    return (!this._swapCard && s.holdSwap && s.screen === 'swapConfirm' && stk[stk.length - 1] === 'holdChoice') ? String(s.holdSwap) : '';
  }

  /* The swap moved it (done, or landed while the screen waited): the choice kept, and home with one balance. */
  holdSwapDone(hold) {
    if (!this.holdKeep(hold)) {
      // the swap landed but the choice was not kept: still home, not the menu
      if (this.menuReturnDrop) this.menuReturnDrop();
      this.setState(this.holdReturnState());
    }
    if (this.settleAnimate) this.settleAnimate('both');
  }

  /* Whether a CURRENCIES swap that is no longer with the mint landed: the wallet's word where it has one (`swapOutcome`:
   * 'paid' or 'done'), else the balance it left from, down by at least half of what it was to spend. `w` is what
   * `holdSwapWatch` noted as it ran: { id, from, before, total }. */
  holdSwapLanded(w) {
    const W = window.FoxyWallet;
    let said = '';
    try { said = (W && W.swapOutcome) ? String(W.swapOutcome(w.id) || '') : ''; } catch (e) { said = ''; }
    if (said) return said === 'paid' || said === 'done';
    let now = 0;
    try { now = (W && W.balanceOf) ? Number(w.mint ? W.balanceOf(w.from, w.mint) : W.balanceOf(w.from)) || 0 : this.unitBalance(w.from); } catch (e) { now = this.unitBalance(w.from); }
    return w.before - now >= Math.max(1, Math.floor(w.total / 2));
  }

  /* A CURRENCIES swap the mint has not finished (SWAP STILL GOING THROUGH): the choice is kept when it lands, and not
   * if its payment comes back. Looked at every HOLD_WATCH_MS while the wallet lists it as pending, HOLD_WATCH_TRIES times
   * at most; the look stops as soon as the swap is no longer pending, and is not carried past a relaunch (the screen is
   * asked again then, the money where the wallet finished it). One at a time: a new one replaces the last. The choice
   * is written at the mint the swap was made at (`w.mint`), whatever mint is connected by then; a switch of mint, a
   * wipe or a restore stops the look (`holdSwapWatchStop`), and the choice there stays as it was. */
  HOLD_WATCH_MS = 5000;
  HOLD_WATCH_TRIES = 120;

  holdSwapWatch(w) {
    this.holdSwapWatchStop();
    const W = window.FoxyWallet;
    let n = 0;
    const look = () => {
      this._holdWatchT = null;
      let pending = true;
      try { pending = (W.unitSwapsPending() || []).some(x => x && x.id === w.id); } catch (e) { pending = true; }
      if (!pending) {
        if (this.holdSwapLanded(w)) {
          console.log('[foxy] two balances: the swap for ' + w.hold + ' landed, so the choice is kept');
          if (this.holdSave(w.hold, w.mint || '')) this.refreshBalance();
        } else {
          console.log('[foxy] two balances: the swap for ' + w.hold + ' did not go, so the choice stays as it was');
        }
        return;
      }
      n += 1;
      if (n >= this.HOLD_WATCH_TRIES) { console.log('[foxy] two balances: the swap for ' + w.hold + ' is still with the mint; the choice is left as it was'); return; }
      this._holdWatchT = setTimeout(look, this.HOLD_WATCH_MS);
    };
    this._holdWatchT = setTimeout(look, this.HOLD_WATCH_MS);
  }

  /* The look stopped, where there is one: a switch of mint, a wipe, a restore. */
  holdSwapWatchStop() {
    if (this._holdWatchT) console.log('[foxy] two balances: no longer waiting on a swap to keep a choice');
    clearTimeout(this._holdWatchT);
    this._holdWatchT = null;
  }

  /* Never on one tap: this is the one choice that takes a guard off. */
  /* Reached from the SECURE FOXY card and from MENU > SECURITY > FACE ID LOCK, so it says
   * what it costs rather than what to pick. */
  confirmNoProtection() {
    this.blockedCard('noProtection', {
      tone: 'warn',
      title: 'NO PROTECTION?',
      reason: 'Anyone holding your phone unlocked will be able to spend what is in '
        + 'Foxy and read your twelve words.',
      chip: 'MENU \u203a SECURITY \u203a FACE ID LOCK turns it back on.',
      retry: 'KEEP FACE ID',
      go: () => this.chooseProtection('device'),
      shut: { label: 'TURN IT OFF', tap: () => this.chooseProtection('none') },
    });
  }

  /* `then`, where given (SET A LOCK FIRST's USE FACE ID, 26m-till.js `tillGate`): told true once the answer is kept, false where
   * it was not, and it decides what comes next in place of the menu and the hold question. */
  chooseProtection(mode, then) {
    const W = window.FoxyWallet;
    const after = typeof then === 'function' ? then : null;
    if (!W || !W.setSeedProtection) { if (after) after(false); return; }
    W.setSeedProtection(mode).then(() => {
      // what they answered, which openSeedForVisit reads on every wake
      if (W.secureChoice) W.secureChoice(mode);
      /* Says what it now does, which is more than it used to: this answer
       * locks the screen as well as the seed. */
      this.toast(mode === 'none' ? 'Foxy is not protected.' : 'Face ID now locks Foxy.');
      this.forceUpdate();
      if (after) { after(true); return; }
      // and then, at a mint with two balances, what to hold, if it has not been asked
      if (this.offerHoldChoice) this.offerHoldChoice();
      // answered from the menu's FACE ID LOCK: the menu again, unless the hold question went up (01-ui-basics.js)
      if (this.menuReturnSettle) this.menuReturnSettle();
    }, e => {
      this.toast(W.reason ? W.reason(e) : 'That could not be changed.', true);
      if (after) { after(false); return; }
      if (this.menuReturnSettle) this.menuReturnSettle();
    });
  }

  /* Three things a card's PIN pad asks of this one (26f-flashcard.js), none
   * of which the lock uses:
   *   `o.warn`  a line already in red when the pad comes up: a wrong PIN, said
   *             on the pad that asks for it again;
   *   `o.back`  a back button at the top left, where every screen's is, in
   *             place of CANCEL at the bottom;
   *   `o.gate`  the button is grey and does nothing until four digits are in,
   *             because it says what the PIN will do ("PAY $0.43") and must
   *             not look ready before it is. */
  pinOverlay(opts) {
    const _tx = (s) => (typeof s === 'string' && typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(s) : s);
    const o = opts || {};
    /* While Foxy is locked the lock's own pad is the one pad (`o.lock`): another, raised by an answer that came late (a face
     * asked before the lock, a retry's timer), would take its place, and its CANCEL would open the wallet. */
    if (this._pinLocked && !o.lock) return null;
    if (this._pinEl) this._pinEl.remove();

    const el = (style, text) => {
      const d = document.createElement('div');
      d.style.cssText = style;
      if (text != null) d.textContent = text;
      return d;
    };

    // Above everything the page draws: the seed screens (2147483550), the
    // delete prompts (2147483600) and the Tor gate (2147483602) included.
    const root = el('position:fixed;inset:0;z-index:2147483647;background:var(--bg,#050505);'
      + 'display:flex;flex-direction:column;align-items:center;justify-content:flex-start;'
      // the back button's row at the top, where there is one, with the title in it
      + 'padding:' + (o.back ? '56px' : '76px') + ' 26px 26px;box-sizing:border-box;'
      /* No fade for the lock. It is a cover, drawn under the phone's own
       * cover before that comes off, and its fade-in showed the home screen
       * through it for a moment: the connection screen used to sit underneath
       * and hide that, and opens on the home screen now. A card's pad that takes
       * another's place (a PIN asked twice) is drawn the same way, for the same
       * reason (`fcAskPin`, 26f-flashcard.js). */
      + 'font-family:SatSymbol,Sora,system-ui,sans-serif'
      + (o.cover ? '' : ';animation:foxyIn .16s ease'));

    /* A card's pad (`o.back`) has the header every screen with a back button has, SET AMOUNT's: the title in the top row, in line
     * with the round button, then the divider, then the subtitle under it. The lock's keeps its own, with no button. */
    let title, sub;
    if (o.back) {
      // (52 high, in line with the button, and taller for a title that wraps to two lines)
      const row = el('flex:none;align-self:stretch;min-height:52px;display:flex;align-items:center;justify-content:center;'
        + 'padding:0 60px;box-sizing:border-box');
      title = el('min-width:0;font-size:22px;font-weight:800;letter-spacing:-0.022em;line-height:1.25;'
        + 'color:var(--ink,#F5F1EC);text-align:center;text-wrap:balance', _tx(o.title || ''));
      row.appendChild(title);
      root.appendChild(row);
      const rule = el('flex:none;align-self:stretch;height:1px;margin:16px -2px 0;background:rgba(var(--ink-rgb,245,241,236),.1)');
      rule.setAttribute('data-pin-rule', '1');
      root.appendChild(rule);
      sub = el('flex:none;align-self:stretch;padding:14px 0 8px;font-size:22px;font-weight:600;letter-spacing:-0.005em;'
        + 'line-height:1.3;color:var(--ink,#F5F1EC);text-align:center;text-wrap:pretty', _tx(o.subtitle || ''));
      root.appendChild(sub);
      /* (`o.hint`: a line under the subtitle, in the lock's own subtitle style, where a pad has something to say beside it: CREATE A PIN
       * for a simple card 3.3, whose PIN can never be replaced. None where it is not given.) */
      if (o.hint) {
        const hint = el('flex:none;align-self:stretch;margin-top:2px;font-size:17px;font-weight:500;line-height:1.4;'
          + 'color:rgba(var(--ink-rgb,245,241,236),.6);text-align:center;text-wrap:pretty', _tx(o.hint));
        hint.setAttribute('data-pin-hint', '1');
        root.appendChild(hint);
      }
    } else {
      title = el('font-size:26px;font-weight:800;letter-spacing:-0.02em;'
        + 'color:var(--ink,#F5F1EC);text-align:center', _tx(o.title || ''));
      sub = el('margin-top:10px;font-size:17px;font-weight:500;line-height:1.4;'
        + 'color:rgba(245,241,236,.6);text-align:center;text-wrap:pretty', _tx(o.subtitle || ''));
      root.appendChild(title);
      root.appendChild(sub);
    }
    title.setAttribute('data-pin-title', '1');
    sub.setAttribute('data-pin-sub', '1');

    // the dots
    const dots = el('display:flex;gap:14px;margin-top:' + (o.back ? '30px' : '38px') + ';height:18px;align-items:center');
    dots.setAttribute('data-pin-dots', '1');
    root.appendChild(dots);

    const note = el('margin-top:18px;min-height:22px;font-size:16px;font-weight:700;'
      + 'color:#FF5C5C;text-align:center', _tx(o.warn || ''));
    note.setAttribute('data-pin-note', '1');
    root.appendChild(note);

    let entry = '';
    const MAXLEN = 8;

    const paint = () => {
      dots.textContent = '';
      const n = Math.max(entry.length, 4);
      for (let i = 0; i < n; i++) {
        const filled = i < entry.length;
        dots.appendChild(el('width:14px;height:14px;border-radius:50%;'
          + (filled ? 'background:var(--acc,#F2802E)'
                    : 'background:transparent;border:2px solid rgba(245,241,236,.28)')));
      }
    };
    if (!o.noKeypad) paint();
    /* Whether the button may be pressed (`o.gate`), drawn with every key. Set
     * once the button exists, further down. */
    let ready = () => {};

    // the keypad
    /* The whole cell takes the touch, not only the round key drawn in it.
     *
     * The keys were 66 high with 14 between them, and the 14 was dead: a thumb
     * landing between two keys pressed neither. And they waited for a click,
     * which iOS gives only for a touch that barely moves and ends alone, so a
     * quick second key, or a thumb that slid a little, was a tap that did
     * nothing. Now the cells meet edge to edge, a key takes the touch the
     * moment it lands, and it turns orange while it is down so there is no
     * doubt it was felt. */
    const rtlPin = !!(typeof window !== 'undefined' && window.FoxyI18n && window.FoxyI18n.isRtl && window.FoxyI18n.isRtl());
    const pad = el('margin-top:auto;display:grid;grid-template-columns:repeat(3,1fr);'
      + (rtlPin ? 'direction:ltr;' : '')
      + 'width:100%;max-width:336px;touch-action:manipulation;'
      + '-webkit-user-select:none;user-select:none;-webkit-touch-callout:none');
    if (rtlPin) { pad.setAttribute('dir', 'ltr'); pad.setAttribute('data-ltr', '1'); }
    const key = (label, onTap, quiet) => {
      const k = el('height:80px;display:flex;align-items:center;justify-content:center;'
        + 'cursor:pointer;-webkit-tap-highlight-color:transparent');
      const rest = quiet ? 'transparent' : 'rgba(245,241,236,.08)';
      const ink = quiet ? 'rgba(245,241,236,.55)' : 'var(--ink,#F5F1EC)';
      const face = el('flex:1;margin:0 7px;height:66px;border-radius:33px;display:flex;align-items:center;'
        + 'justify-content:center;font-size:26px;font-weight:700;pointer-events:none;'
        + 'transition:background .1s ease;color:' + ink + ';background:' + rest, label);
      k.appendChild(face);
      // the empty corner is not a key
      if (!label) return k;
      let litAt = 0, dim = null, touched = false;
      const lit = () => {
        clearTimeout(dim);
        litAt = Date.now();
        face.style.background = 'var(--acc,#F2802E)';
        face.style.color = '#fff';
      };
      // long enough to be seen, however quick the tap
      const unlit = () => {
        clearTimeout(dim);
        dim = setTimeout(() => { face.style.background = rest; face.style.color = ink; },
                         Math.max(0, 140 - (Date.now() - litAt)));
      };
      k.addEventListener('pointerdown', () => { touched = true; lit(); onTap(); });
      ['pointerup', 'pointercancel', 'pointerleave'].forEach((kind) => k.addEventListener(kind, unlit));
      // a click with no touch before it (a pointer-less browser, a test): the same key press
      k.addEventListener('click', () => {
        if (touched) { touched = false; return; }
        lit(); onTap(); unlit();
      });
      return k;
    };
    for (let d = 1; d <= 9; d++) {
      pad.appendChild(key(String(d), () => {
        if (entry.length >= MAXLEN) return;
        entry += String(d);
        note.textContent = '';
        paint(); ready();
        this.haptic && this.haptic('light');
      }));
    }
    pad.appendChild(key('', () => {}, true));
    pad.appendChild(key('0', () => {
      if (entry.length >= MAXLEN) return;
      entry += '0';
      note.textContent = '';
      paint(); ready();
      this.haptic && this.haptic('light');
    }));
    pad.appendChild(key('\u232B', () => {
      entry = entry.slice(0, -1);
      note.textContent = '';
      paint(); ready();
    }, true));
    /* No keypad when a face is the only way in: there is no PIN to type, and
     * a dead keypad on a lock screen reads as a wallet that will not open. */
    if (!o.noKeypad) root.appendChild(pad);

    const cta = el((o.noKeypad ? 'margin-top:auto;' : 'margin-top:16px;')
      + 'width:100%;max-width:300px;height:60px;border-radius:30px;'
      + 'background:var(--acc,#F2802E);color:#fff;display:flex;align-items:center;'
      + 'justify-content:center;font-size:19px;font-weight:800;letter-spacing:0.02em;'
      + 'cursor:pointer', _tx(o.cta || 'CONTINUE'));
    if (o.gate) {
      cta.setAttribute('data-pin-cta', '1');
      /* The SET AMOUNT screen's NEXT, to the pixel: the same width, height,
       * type and fur when it can be pressed, and the same grey when it
       * cannot (build/markup.html, `next`). */
      cta.style.cssText = 'margin-top:16px;align-self:stretch;margin-left:2px;margin-right:2px;height:60px;'
        + 'border-radius:30px;display:flex;align-items:center;justify-content:center;'
        + 'font-family:SatSymbol,Sora,sans-serif;font-size:22px;font-weight:800;letter-spacing:0.02em;'
        + 'background-repeat:no-repeat,no-repeat,no-repeat;background-size:auto,auto,150% auto;'
        + 'background-position:center,center,50% 34%;white-space:nowrap';
      const FUR = 'radial-gradient(120% 84% at 26% 0%,rgba(255,240,220,.26),rgba(255,240,220,0) 62%),'
        + 'linear-gradient(168deg,rgba(247,154,60,.62),rgba(232,98,42,.72) 48%,rgba(194,74,27,.78)),'
        + "url('foxy-fur.webp')";
      ready = () => {
        const on = entry.length >= 4;
        cta.style.backgroundColor = on ? 'var(--acc,#E8622A)' : 'rgba(245,241,236,.14)';
        cta.style.backgroundImage = on ? FUR : 'none';
        cta.style.boxShadow = on
          ? 'inset 0 2px 0 rgba(255,255,255,.4),inset 0 -4px 0 rgba(0,0,0,.16),0 12px 24px rgba(232,98,42,.34)' : 'none';
        cta.style.color = on ? '#fff' : 'rgba(245,241,236,.4)';
        cta.style.cursor = on ? 'pointer' : 'default';
        cta.setAttribute('data-pin-ready', on ? '1' : '0');
      };
      ready();
    }
    cta.addEventListener('click', () => {
      // with no keypad the button IS the face: it asks again
      if (o.noKeypad) { if (o.face) o.face(); return; }
      if (entry.length < 4) {
        // a gated button says nothing: it is grey, and that is the saying
        if (!o.gate) note.textContent = _tx('At least four digits.');
        return;
      }
      const value = entry;
      entry = '';
      paint(); ready();
      o.onSubmit(value, (message) => { note.textContent = _tx(message); });
    });
    root.appendChild(cta);

    if (o.face) {
      const W = window.FoxyWallet;
      const face = el('margin-top:10px;width:100%;max-width:300px;height:52px;'
        + 'border-radius:26px;border:1.5px solid rgba(245,241,236,.2);'
        + 'display:flex;align-items:center;justify-content:center;font-size:17px;'
        + 'font-weight:800;letter-spacing:0.02em;color:var(--ink,#F5F1EC);'
        + 'cursor:pointer;display:none', _tx('USE FACE ID'));
      face.addEventListener('click', o.face);
      root.appendChild(face);
      /* Shown only where the menu's FACE ID LOCK is on and there is a PIN to
       * type beside it — and never beside a CTA that is already the same
       * button (noKeypad, the face-alone lock, where the face IS the way in). */
      if (W && W.biometric && !o.noKeypad
          && W.faceLock && W.faceLock()) {
        face.style.display = 'flex';
      }
    }

    if (o.onCancel) {
      const back = el('margin-top:8px;height:46px;display:flex;align-items:center;'
        + 'justify-content:center;font-size:17px;font-weight:700;'
        + 'color:rgba(245,241,236,.5);cursor:pointer', _tx('CANCEL'));
      back.addEventListener('click', () => { root.remove(); this._pinEl = null; o.onCancel(); });
      root.appendChild(back);
    }

    /* Back, at the top left, as on every screen: the same round button, in
     * the same place. Added last so the pad's own parts keep their order. */
    if (o.back) {
      const b = el('position:absolute;' + (rtlPin ? 'right:22px;' : 'left:22px;') + 'top:56px;width:52px;height:52px;border-radius:50%;'
        + 'background:linear-gradient(180deg,var(--lift,#2A2B2E),var(--sink,#151618)),var(--chip,#1C1D20);'
        + 'border-top:1px solid var(--lift-edge,rgba(255,255,255,.14));'
        + 'box-shadow:inset 0 2px 0 var(--lift-edge,rgba(255,255,255,.14)),inset 0 -3px 0 var(--sink-edge,rgba(0,0,0,.5)),0 8px 16px rgba(0,0,0,.34);'
        + 'box-sizing:border-box;display:flex;align-items:center;justify-content:center;cursor:pointer');
      b.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--ink,#F5F1EC)" '
        + 'stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19.5 12H5m0 0 6-6m-6 6 6 6"></path></svg>';
      b.setAttribute('data-pin-back', '1');
      b.setAttribute('role', 'button');
      b.setAttribute('aria-label', _tx('Back'));
      b.addEventListener('click', () => { root.remove(); this._pinEl = null; o.back(); });
      root.appendChild(b);
    }

    // the lock is a dialog of its own, and the only thing VoiceOver and a keyboard reach while it is up (`lockInert`)
    if (o.lock) { root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); }
    document.body.appendChild(root);
    this._pinEl = root;
    return root;
  }

  /* Everything under the lock out of reach while it is up (LOCK-C2).
   *
   * The lock is drawn over the home screen, which stays drawn under it. Opaque was enough for the eye and nothing for
   * VoiceOver or a keyboard: they read what is in the page, not what is on top, so swiping on from FOXY IS LOCKED read the
   * balance and pressed SEND and COPY behind it. So every other child of the body is made inert and hidden from
   * assistive technology while locked, and so is anything put in the body while it is up; the field that had the focus
   * gives it up. Undone on unlock, for what this put there only. */
  lockInert(on) {
    const doc = document, body = doc.body;
    if (!body) return;
    const MARK = 'data-lock-inert';
    const shut = (n) => {
      if (!n || n.nodeType !== 1 || n === this._pinEl || n.hasAttribute(MARK)) return;
      if (n.tagName === 'SCRIPT' || n.tagName === 'STYLE') return;
      // what was hidden or inert already is left as it was, and as it was on unlock
      if (n.hasAttribute('inert') && n.getAttribute('aria-hidden') === 'true') return;
      n.setAttribute(MARK, (n.hasAttribute('inert') ? 'i' : '') + (n.getAttribute('aria-hidden') === 'true' ? 'h' : ''));
      n.setAttribute('inert', '');
      n.setAttribute('aria-hidden', 'true');
    };
    if (this._lockWatch) { this._lockWatch.disconnect(); this._lockWatch = null; }
    if (on) {
      Array.from(body.children).forEach(shut);
      const was = /** @type {HTMLElement | null} */ (doc.activeElement);
      if (was && was !== body && typeof was.blur === 'function' && !(this._pinEl && this._pinEl.contains(was))) was.blur();
      const Watch = (doc.defaultView && doc.defaultView.MutationObserver) || null;
      if (Watch) {
        this._lockWatch = new Watch((changes) => {
          if (!this._pinLocked) return;
          changes.forEach((c) => Array.from(c.addedNodes || []).forEach(shut));
        });
        this._lockWatch.observe(body, { childList: true });
      }
      return;
    }
    Array.from(body.querySelectorAll('[' + MARK + ']')).forEach((n) => {
      const had = n.getAttribute(MARK) || '';
      if (had.indexOf('i') < 0) n.removeAttribute('inert');
      if (had.indexOf('h') < 0) n.removeAttribute('aria-hidden');
      n.removeAttribute(MARK);
    });
  }

  pinDismiss() {
    // (never the lock: it comes down only by being unlocked, `pinLock`'s `unlocked`)
    if (this._pinLocked) return;
    if (this._pinEl) { this._pinEl.remove(); this._pinEl = null; }
    // a pad a menu row raised: the menu again, once nothing else is over home (01-ui-basics.js `menuReturnSoon`)
    if (this.menuReturnSoon) this.menuReturnSoon();
  }

  /* Setup: enter, repeat, then read what forgetting it costs. Where a lock is on, it is asked first (the PIN, or a face where
   * FACE ID LOCK is on), so a PIN is never made or replaced unasked; given up, `onDone(false)`. */
  pinSetup(onDone) {
    const W = window.FoxyWallet;
    /* (any lock at all: a Face-ID-only phone asks the face before a first PIN is made, or whoever held it could make one) */
    if (W && W.pinIsSet && W.pinIsSet()) {
      this.lockAsk(() => this.pinSetupPads(onDone), 'To change your PIN.', () => { if (onDone) onDone(false); });
      return;
    }
    if (W && W.screenLocked && W.screenLocked() && W.biometric) {
      // FACE ID LOCK with no PIN: the face (or the phone's passcode) first, as the lock asks it (`lockAsk`); refused, nothing is set
      // (an answer that comes while the lock is up waits for it to be unlocked, as a card's PIN does: `fcAskPin`)
      Promise.resolve(W.biometric('To set a PIN', true)).then((answer) => this.pinUnlocked().then(() => {
        if (answer === 'yes' || answer === 'unavailable') { if (answer === 'yes' && W.pinTriesClear) W.pinTriesClear(); this.pinSetupPads(onDone); return; }
        if (onDone) onDone(false);
      }), () => { if (onDone) onDone(false); });
      return;
    }
    this.pinSetupPads(onDone);
  }

  /* The two pads of `pinSetup`. "Those did not match" starts them again after 700 ms: CANCEL inside that wait stops it, and
   * an answer is given once, so a set-up given up never ends in `onDone(true)`. */
  pinSetupPads(onDone) {
    const W = window.FoxyWallet;
    let answered = false;
    const answer = (v) => { if (answered) return; answered = true; if (onDone) onDone(v); };
    const cancel = () => {
      if (this._pinAgainT) { clearTimeout(this._pinAgainT); this._pinAgainT = null; }
      this._pinAgainStop = null;
      answer(false);
    };
    if (this._pinAgainT) { clearTimeout(this._pinAgainT); this._pinAgainT = null; }
    this.pinOverlay({
      title: 'CHOOSE A PIN',
      // true to the menu's switch: with FACE ID LOCK on, a face opens Foxy first
      subtitle: W && W.faceLock && W.faceLock()
        ? 'Four digits or more. It opens Foxy when Face ID does not.'
        : 'Four digits or more. You will enter this every time you open Foxy.',
      cta: 'NEXT',
      onCancel: cancel,
      onSubmit: (first) => {
        this.pinOverlay({
          title: 'ENTER IT AGAIN',
          subtitle: 'So a mistyped digit does not become your PIN.',
          cta: 'NEXT',
          onCancel: cancel,
          onSubmit: (second, warn) => {
            if (second !== first) {
              warn('Those did not match. Start again.');
              this._pinAgainT = setTimeout(() => { this._pinAgainT = null; this._pinAgainStop = null; answered = true; this.pinSetupPads(onDone); }, 700);
              // (the lock coming up in that wait stops it, and the set-up is given up: `pinLock`)
              this._pinAgainStop = () => answer(false);
              return;
            }
            answered = true;
            this.pinConfirmWarning(first, onDone);
          },
        });
      },
    });
  }

  /* The honest screen.
   *
   * A PIN that gates this app does not destroy the seed, so "you can never
   * get back in" would be false — and a user who believed it might do
   * something worse than reinstall. What is true is the route back, and what
   * it depends on. */
  pinConfirmWarning(pin, onDone) {
    const W = window.FoxyWallet;
    // onDone answered once, whichever way the card goes
    let told = false;
    const done = (yes) => { if (told) return; told = true; if (onDone) onDone(yes); };
    this.pinDismiss();
    this.blockedCard('pinWarn', {
      tone: 'warn',
      title: 'IF YOU FORGET THIS PIN',
      reason: 'There is no way to reset it and no one to ask. You would have to '
        + 'delete Foxy, reinstall it, and restore from your twelve words. '
        + 'If those words are not written down somewhere safe, the money is '
        + 'gone. Write them down before you set a PIN.',
      retry: 'SET THE PIN',
      /* CLOSE on this card abandons setup, and said nothing about it — the
       * likeliest reason a PIN "was set" and then never appeared. It says so
       * now, because a lock the user believes is on and is not is worse than
       * no lock at all. */
      /* And whoever waits on the set-up is told it was given up (outside review of Build 31, L12): the till's SECURE FOXY card,
       * held back while the PIN was set, never came back. */
      /* (a tick later: `close()` runs onClose before SET THE PIN's own handler, as 11-cards.js says, so the answer waits for it) */
      /* (and a PIN being changed, closed with the old one kept: told too, with no toast, since a PIN is still set; outside review of
       * Build 32, L7b) */
      onClose: () => setTimeout(() => { if (told) return; if (!W.pinIsSet()) this.toast('No PIN was set.', true); done(false); }, 0),
      go: () => {
        try {
          W.pinSet(pin);
          this.toast('PIN set');
          /* Nothing is asked about a face here. It was, once, and the answer
           * was kept where no switch showed it: a face then opened Foxy with
           * the PIN screen never appearing, under a menu that said Face ID
           * was off. MENU > SECURITY > FACE ID LOCK is the one place a face is turned on
           * or off (faceLock, 22-screen-lock.js). */
          done(true);
        } catch (e) {
          this.toast(W.reason(e), true);
          done(false);
        }
      },
    });
  }

  /* (Build 33) The beta reports' `pin.wrong`: how many wrong PINs came before the PIN opened (`ok`) or the wait for too many began
   * (`refused`), and the time from the first. Counts only: never a digit. Said once a run of wrong PINs ends; a right PIN first time says
   * nothing, and the presses while a wait runs are one run. */
  betaPinWrong(ok, locked) {
    if (!ok && !locked) {
      if (!this._pinWrong) this._pinWrong = { n: 0, began: Date.now(), shut: false };
      this._pinWrong.n += 1;
      return;
    }
    const w = this._pinWrong;
    if (ok) this._pinWrong = null;
    if (!w || w.shut) return;
    if (locked) { w.n += 1; w.shut = true; }
    const W = window.FoxyWallet;
    const wrongBegan = w.began;
    try {
      if (W && W.betaStep) {
        if (ok) W.betaStep('pin.wrong', wrongBegan, 'ok', { counts: { tries: w.n } });
        else W.betaStep('pin.wrong', wrongBegan, 'refused', { counts: { tries: w.n } });
      }
    } catch (e) { /* a report is never worth an error */ }
  }

  /* One PIN attempt, through the wallet's stored count of wrong ones.
   *
   * Used by the app lock and by leaving POS mode. The count outlives the app,
   * and while a wait runs the PIN is not checked at all — typing quickly, or
   * closing Foxy and opening it again, does not get more guesses. */
  pinTry(pin) {
    const W = window.FoxyWallet;
    const r = W.pinAttempt ? W.pinAttempt(pin) : { ok: W.pinCheck(pin), waitMs: 0 };
    // (Build 33) the beta reports' wrong PINs, counted (`betaPinWrong`)
    if (this.betaPinWrong) this.betaPinWrong(!!r.ok, !!r.locked);
    if (r.ok) return { ok: true };
    const secs = Math.ceil((r.waitMs || 0) / 1000);
    const span = secs >= 120 ? Math.ceil(secs / 60) + ' minutes'
      : secs + (secs === 1 ? ' second' : ' seconds');
    if (r.locked) return { ok: false, message: 'Too many wrong PINs. Try again in ' + span + '.' };
    return { ok: false, message: secs > 0 ? 'Wrong PIN. Try again in ' + span + '.' : 'Wrong PIN.' };
  }

  /* Resolves once the lock is dismissed; at once when there is no lock up. */
  pinUnlocked() {
    return this._pinLocked && this._unlockWait ? this._unlockWait : Promise.resolve();
  }

  /* The lock itself, at launch and on resume.
   *
   * A PIN, or a face, or both — `screenLocked()`. It used to be a PIN alone:
   * `pinIsSet()` and nothing else, so somebody who had turned Face ID on and
   * set no PIN had no lock at all — kill Foxy, open it, and the balance, the
   * history and the mint were on screen with nothing asked. The menu's Face
   * ID row sets `secureChoice`, which guards the
   * SEED, so a face was asked when money was spent and never for looking.
   *
   * One setting decides whether a face is offered, the menu's FACE ID LOCK
   * (`faceLock()`, 22-screen-lock.js), and whether a PIN is set decides what
   * the face is:
   *
   *   no PIN     the face is the lock, and the phone's own passcode may
   *              stand in for it
   *   a PIN      the face is the quick way in and the PIN is the way in when
   *              it will not scan; with FACE ID LOCK off, only the PIN opens */
  pinLock() {
    const W = window.FoxyWallet;
    if (!W || !W.screenLocked || !W.screenLocked()) return;
    const byFaceAlone = !W.pinIsSet();
    /* Nothing the lock guards stays open, above it or under it.
     *
     * The seed and verify screens and the delete prompts sat above the lock
     * and were not closed: a phone handed over after a trip to the background
     * showed TAP TO REVEAL, the words to verify, or DELETE over FOXY IS
     * LOCKED, and no PIN was asked. They close now, and opening them again
     * goes through the unlocked app. The words themselves are on the phone's
     * screens, which close as Foxy goes to the background; the BACKUP sheet
     * around them, with its DELETE, is marked like the prompts. */
    document.querySelectorAll('[data-foxy-close-on-lock]')
      .forEach(n => n.remove());
    // and a card set-up's kept entries, its PIN among them (26j-card-wheel.js `fcSuForget`)
    if (this.fcSuForget) this.fcSuForget();
    // and a card flow's sheet that would come back by itself with its PIN: not over the lock, nor after it (`fcFlowLive`, CRD-C3 3c)
    this._fcFlowGen = (this._fcFlowGen || 0) + 1;
    /* and the card PINs kept for a screen's TRY AGAIN: asked again once the app is unlocked (26f-flashcard.js `fcPinsForget`, red team CRD-H5);
     * it raises the one PIN number too, so every held PIN the page keeps reads '' from here (`fcPinRead`) */
    if (this.fcPinsForget) this.fcPinsForget();
    // and a return's inbox waits, which a return decides again after the lock is up (12-receive.js `inboxWakeArm`, M1)
    if (this.inboxWakeStop) this.inboxWakeStop();
    /* and a screen's quick reply lookups: the watch ends with the lock, its lookup in flight stopped and its circuit closed at
     * once, not at its next step (26x-report-replies.js `rpWatchStop`; outside audit #2, NEW-H3). Unlocked, the screen starts a
     * new one. */
    if (this.rpWatchStop) this.rpWatchStop();
    // drop any early Lightning address lookup so a host-approval alert never appears over FOXY IS LOCKED
    if (this.lnurlEarlyDrop) this.lnurlEarlyDrop();
    if (this._pinLocked) return;
    this._pinLocked = true;
    this._lockedOnce = true;
    // the Ecash ID's wraps remembered as taken, in memory only, are forgotten with the lock (08e-cashu-id.js `cidWraps`)
    if (W.cashuIdForgetSeen) W.cashuIdForgetSeen();
    /* A listen for a tap stops now (26d-tap.js `syncTap`, whose `wouldListen` asks `_pinLocked`): it was asked only on a
     * render, and coming back from the background the lock went up before anything rendered, so a nearby phone could link
     * and put an offer under the lock. A payment or change already crossing is left alone there (external audit
     * 2026-11-23, TAP-H2). */
    if (this.syncTap) this.syncTap();
    // a PIN set-up's "start again" waiting to raise its pad: stopped, and the set-up given up (`pinSetupPads`)
    if (this._pinAgainT) {
      clearTimeout(this._pinAgainT); this._pinAgainT = null;
      const stop = this._pinAgainStop; this._pinAgainStop = null;
      if (stop) { try { stop(); } catch (eS) {} }
    }
    /* A card's PIN pad the lock comes over (26f-flashcard.js `fcAskPin`) is asked again once the app is unlocked: its flow has its
     * pieces made and waiting, and without it would be left with no pad and no word. */
    const cardAsk = (this._pinEl && this._pinEl.parentNode && /** @type {any} */ (this._pinEl).__fcAsk) || null;
    // said, so a diary shows the lock: it drew and asked in silence, and a report about it had nothing to go on
    console.log('[foxy] lock: up, ' + (byFaceAlone ? 'a face is the way in' : 'the PIN pad') + (W.faceLock && W.faceLock() ? ', a face is asked' : ''));
    this._unlockWait = new Promise(resolve => { this._unlockDone = resolve; });
    /* This lock's number: a late yes to an earlier lock (a Face ID answer that lands after the app went away and was locked
     * again) opens nothing (red team 2026-11-23). */
    const gen = this._lockGen = (this._lockGen || 0) + 1;
    const unlocked = () => {
      if (gen !== this._lockGen || !this._pinLocked) return;
      this._pinLocked = false;
      this.pinDismiss();
      // a listen of the Ecash ID's inbox the lock held back goes now, if the route is open (08e-cashu-id.js `cidGateOpened`)
      if (W.cashuIdGateOpened) W.cashuIdGateOpened();
      // what was under the lock is in reach again, the scan screen's camera with it
      this.lockInert(false);
      if (this.syncPreview) this.syncPreview();
      if (this._unlockDone) { this._unlockDone(); this._unlockDone = null; }
      if (cardAsk && this.fcAskPin) this.fcAskPin(cardAsk.o, cardAsk.then);
      // a Bluetooth question held while the lock was up (26d-tap.js `syncTap`) is asked now, where the person is
      if (this.syncTap) this.syncTap();
      // a card's tap kept while the lock was up is looked at now, not at its next quarter second (PERF-CARD-13)
      if (this._cardTapAt && this.cardTapSettle) this.cardTapSettle();
    };

    /* Face ID first, when it is there and wanted.
     *
     * The keypad is built either way, so a refusal or a cancel lands on
     * something usable rather than on nothing.
     *
     * With a face and no PIN there is nothing behind it, so the phone's own
     * passcode is allowed to stand in: a face that will not scan must not mean
     * the money cannot be reached. It gives nothing away — anybody who can
     * unlock the phone can open Foxy anyway. With a PIN set, that PIN is the
     * way in and Face ID stays biometrics-only. */
    const tryFace = (auto) => {
      // the menu's switch, whether or not a PIN stands behind the face
      const wanted = W.faceLock && W.faceLock();
      if (!W.biometric || !wanted) return;
      W.biometric('Unlock Foxy', byFaceAlone).then(answer => {
        if (answer === 'unavailable' && byFaceAlone) {
          /* A face was the only lock and this phone cannot check one — Face ID
           * turned off in Settings, or no passcode at all. Refusing to open
           * would strand the money behind a door with no key, so Foxy says so
           * and lets them in, which is no worse than the phone itself. */
          console.warn('[foxy] lock: this phone cannot check a face or a passcode; opening');
          unlocked();
          return;
        }
        if (answer !== 'yes') return;
        if (W.pinTriesClear) W.pinTriesClear();
        unlocked();
      }).catch(() => {});
    };

    const ask = (message) => {
      this.pinOverlay({
        lock: true,
        title: 'FOXY IS LOCKED',
        // no keypad to point at when a face is the only way in
        subtitle: message || (byFaceAlone ? 'Look at your phone to unlock.' : 'Enter your PIN.'),
        cta: byFaceAlone ? 'UNLOCK WITH FACE ID' : 'UNLOCK',
        noKeypad: byFaceAlone,
        cover: true,
        face: () => tryFace(false),
        onSubmit: (pin, warn) => {
          /* Slow down guessing on a phone in someone's hand. This does
           * nothing against reading the stored hash offline — that is in the
           * threat model, not hidden behind a delay. */
          const r = this.pinTry(pin);
          if (r.ok) {
            unlocked();
            return;
          }
          warn(r.message);
        },
      });
    };
    ask();
    // and nothing under it is in reach while it is up: no live camera over it (`syncPreview`)
    this.lockInert(true);
    if (this.syncPreview) this.syncPreview();
    tryFace(true);
    /* And the phone is told the page has the screen: the lock is drawn, opaque
     * and without a fade, so the launch image over it, or the cover put up as
     * Foxy went away, can come off now. Said from here, whoever raised the lock.
     * At launch it is raised from the wallet's boot, a moment after the page
     * mounted, and nothing there said it: the splash sat over the PIN pad for
     * the phone's eight seconds. */
    if (window.FoxyGate && window.FoxyGate.uncover) window.FoxyGate.uncover();
  }
