  /* ---- the till: point of sale -----------------------------------------------
   *
   * A phone put into the till can only RECEIVE and look at the HISTORY of this session. Everything else (send, cards, the
   * menu, the balance, scan and paste on the amount screen, the home screen) is out of reach until the till is closed.
   *
   * Two roles, in `state.till` ({ role, since, pass } for a cashier, { role, since, unit, main, mint, mints } for a keeper: `mint`
   * the default of the mints the till takes, `unit` what it takes: 'sat', 'usd' or 'both', and `main` the one its QR invoice is
   * made in and a payment from a mint it does not take lands in), which the app does not save:
   *
   *   keeper   the phone whose money it is. It opens the till from MENU > POINT OF SALE behind the lock it already has
   *            (Face ID or the PIN), and closes it behind the same lock, so a phone handed across a counter cannot be
   *            walked out of the till. It receives into its own wallet as ever. A relaunch ends it: the lock, then home.
   *   cashier  another Foxy, which scanned the keeper's CASHIER CODE. Every payment it takes is locked to the keeper's key
   *            and sent to the keeper over Nostr (the wallet's `tillJoin`, `tillOutboxAdd`, `tillDeliver`); this phone
   *            never holds it. Its own money is hidden and untouched. It leaves with no PIN, and by itself when the code
   *            runs out. Its till survives a relaunch, after the ordinary lock (`tillResume`).
   *
   * Every screen is one the app already has: SET AMOUNT, the receive screen, PAID, HISTORY, the cards, the PIN pad, the
   * stage screen that shows a code, and CURRENCY once, as the till opens, for the main currency of a till that takes both
   * (`tillAskMain`). The one rule that holds it together is that every road home ends at the till's SET AMOUNT instead
   * (`homeState`), and a home reached some other way is turned into it (`syncTill`). */

  // the screens a till has: its SET AMOUNT, the receive screen, PAID and HISTORY (`syncTill`)
  TILL_SCREENS = ['amount', 'confirm', 'paid', 'history'];

  /** 'keeper', 'cashier', or '' outside the till. */
  tillRole() {
    const t = this.state && this.state.till;
    return t && (t.role === 'keeper' || t.role === 'cashier') ? t.role : '';
  }

  /** The cashier's pass ({ id, mint, mints, unit, lock, to, exp }), or null for a keeper and outside the till. */
  tillPassNow() {
    const t = this.state && this.state.till;
    return (t && t.role === 'cashier' && t.pass) ? t.pass : null;
  }

  /* What a till takes: 'sat', 'usd' or 'both'. The keeper's is what it holds at the default mint, as it chose when it set
   * the wallet up (`tillUnitAt`); a cashier's is the code's, which carries the keeper's. '' outside the till. */
  tillTakes(till) {
    const t = till === undefined ? (this.state && this.state.till) : till;
    if (!t) return '';
    const u = t.role === 'cashier' ? (t.pass ? t.pass.unit : '') : t.unit;
    return u === 'usd' || u === 'sat' || u === 'both' ? u : '';
  }

  /* The till's one currency, where it takes one, which every receive is in and nothing asks about. '' outside the till, and
   * in a till that takes both, whose receives are in its main (`tillMain`) and take either. */
  tillUnit() {
    const u = this.tillTakes();
    return u === 'usd' || u === 'sat' ? u : '';
  }

  /* A till that takes dollars and bitcoin both. Nothing asks at a receive: the receive is in the till's main, and a tap is
   * offered a request in each, of which the payer pays the one it holds (12-receive.js, `tillTwinRequest`). */
  tillBoth() {
    return this.tillTakes() === 'both';
  }

  /* The currency a till's receives are in: its one, or in a till that takes both the main the keeper chose as it opened
   * (`tillAskMain`), which a cashier's code carries (a code from before it did is in sats). Its QR invoice is made in it, and
   * a payment from a mint the till does not take crosses into it. '' outside the till. */
  tillMain(till) {
    const t = till === undefined ? (this.state && this.state.till) : till;
    const takes = this.tillTakes(t);
    if (takes !== 'both') return takes;
    const m = t.role === 'cashier' ? (t.pass && t.pass.main) : t.main;
    return m === 'usd' ? 'usd' : 'sat';
  }

  /* The lock every cashier payment goes to: the keeper's key, from the code. '' for a keeper and outside the till, where
   * a request takes its lock from this phone's own pool as ever. */
  tillLockFor() {
    const p = this.tillPassNow();
    return (p && /^0[23][0-9a-f]{64}$/.test(String(p.lock || ''))) ? String(p.lock) : '';
  }

  /* The till's SET AMOUNT with nothing above it: the till's home. What reads `screen === 'home'` as "idle" reads this too
   * (the tap's release, the edge swipe, the end of a receive, 19-update-keypad-balance.js). */
  tillIdle() {
    const s = this.state || {};
    return !!s.till && s.screen === 'amount' && s.flow === 'receive' && !((s.stack || []).length);
  }

  /* Where a road home ends: home, or in the till its SET AMOUNT, set up as home's RECEIVE sets it up (23-render-home-and-amount.js,
   * `goReceive`). `till` is the till about to be, for the step that opens one; the one in state otherwise. Every receive is in
   * the till's main (`tillMain`), picked for it, so no question about this phone's own balances is put. The keypad starts in
   * dollars whatever the main is, with its swap to sats as ever: the price is what was typed. */
  homeState(till) {
    const t = till === undefined ? (this.state && this.state.till) : till;
    if (!t) return { screen: 'home', stack: [] };
    return {
      screen: 'amount', stack: [], flow: 'receive', amount: '', unit: 'USD',
      asset: '', network: '', note: '', noteDraft: '', recipient: '', recipientKind: '',
      wallet: this.tillMain(t), walletAuto: false, walletTapped: false,
      // and no tip: each sale starts without one (26p-till-tips.js)
      tillTip: null, tillTipOpen: false,
    };
  }

  /* The lock in front of opening the till, closing it and showing a cashier code: Face ID where FACE ID LOCK is on,
   * else the PIN pad, as the launch's lock asks (10-pin.js, `pinLock`). A phone with no lock is told to set one first: a till
   * anybody can close is a phone anybody can walk off into SEND with. `why` is the pad's line under its title. The card
   * sets one there: CREATE PIN is SET PIN's set-up and USE FACE ID is FACE ID LOCK's (10-pin.js, `pinSetup`,
   * `chooseProtection`), and a lock set through either goes straight on to what it stood in front of (POS mode, from the
   * menu's POINT OF SALE), the lock just set being the person's own proof. Given up, nothing opens.
   *
   * A lock is set here only in front of OPENING the till, when no till is up. With a till up (closing it, the cashier codes)
   * whoever holds the phone may be the cashier, and a lock made on the spot would be theirs: a till that has lost its lock
   * asks the phone's own passcode or face instead (`W.biometric`, the passcode allowed), and goes on only on 'yes'. A lock
   * set here also answers SECURE FOXY (10-pin.js, `offerSecureFoxy`), so that card never comes up later over the till. */
  tillGate(then, why) {
    const W = window.FoxyWallet;
    const go = typeof then === 'function' ? then : () => {};
    const pinSet = !!(W && W.pinIsSet && W.pinIsSet());
    const face = !!(W && W.faceLock && W.faceLock() && W.biometric);
    if (!W || !W.screenLocked || !W.screenLocked() || (!pinSet && !face)) {
      if (this.state && this.state.till) {
        if (!W || !W.biometric) { this.toast('This phone cannot check who is holding it.', true); return; }
        return Promise.resolve(W.biometric(String(why || 'Foxy').replace(/\.$/, ''), true)).then((answer) => {
          if (answer === 'yes') { go(); return; }
          if (answer === 'unavailable') this.toast('Set a passcode on this phone to do this.', true);
        }, () => {});
      }
      // a lock being set here ends at the till, or at home where it is given up: not the menu again
      const setting = () => { if (this.menuReturnDrop) this.menuReturnDrop(); };
      // the lock set here is the phone's answer to SECURE FOXY too
      const kept = () => {
        if (this.secureCardShown) this.secureCardShown();
        // (and a SECURE FOXY already waiting behind this card is dropped, never shown on the till's opening: 11-cards.js `dismissCard`)
        if (this.dismissCard) this.dismissCard('secureFoxy');
      };
      /* A SECURE FOXY waiting behind this card is held back while the lock is set, and put back where it is given up. Drawn as this card
       * closed, it came up in place of IF YOU FORGET THIS PIN (its SET THE PIN queued behind it), on a phone slow to take the card down:
       * the PIN was never set, and SECURE FOXY was over the screen the till should have opened on (till-ui's flake, Build 30). */
      const holdBack = () => {
        const waiting = (this._cardQueue || []).filter((c) => c.kind === 'secureFoxy');
        this._cardQueue = (this._cardQueue || []).filter((c) => c.kind !== 'secureFoxy');
        return () => waiting.forEach((c) => this.blockedCard(c.kind, c.over));
      };
      const pills = [];
      if (W && W.setSeedProtection) {
        pills.push({ label: 'USE FACE ID', tap: () => {
          setting();
          const back = holdBack();
          this.chooseProtection('device', (done) => { if (done) { kept(); go(); } else back(); });
        } });
      }
      this.blockedCard('tillNoLock', Object.assign({
        tone: 'warn', title: 'SET A LOCK FIRST',
        reason: 'The till opens and closes behind Face ID or a PIN, so a phone handed to someone else cannot leave it.',
        pills: pills, pillsFirst: true,
        shut: { label: 'CANCEL' },
      }, W && W.pinSet ? {
        retry: 'CREATE PIN',
        go: () => {
          setting();
          const back = holdBack();
          this.pinSetup((done) => { if (done && W.pinIsSet && W.pinIsSet()) { kept(); go(); } else back(); });
        },
      } : {}));
      return;
    }
    // given up from the menu's POINT OF SALE: the menu again (01-ui-basics.js `menuReturnSettle`)
    return this.lockAsk(go, why, () => { if (this.menuReturnSettle) this.menuReturnSettle(); });
  }

  /* The lock asked in front of one step (`tillGate`, and adding a mint, 09-melt-paste-switch.js `mintGate`): Face ID where FACE
   * ID LOCK is on, else the PIN pad, as the launch's lock asks (10-pin.js, `pinLock`). `go` runs once it is passed; `cancelled`
   * when the pad is given up. The caller has checked there is a lock. */
  lockAsk(go, why, cancelled) {
    const W = window.FoxyWallet;
    const pinSet = !!(W && W.pinIsSet && W.pinIsSet());
    const face = !!(W && W.faceLock && W.faceLock() && W.biometric);
    const pad = () => {
      if (!pinSet) return;
      this.pinOverlay({
        title: 'ENTER YOUR PIN',
        subtitle: why || 'To go on.',
        cta: 'CONTINUE',
        onCancel: () => { if (cancelled) cancelled(); },
        onSubmit: (pin, warn) => {
          // the lock's own count of tries and its wait, as every PIN this app asks
          const r = this.pinTry(pin);
          if (!r.ok) { warn(r.message); return; }
          this.pinDismiss();
          go();
        },
      });
    };
    if (!face) { pad(); return; }
    /* With no PIN the phone's own passcode may stand in for the face, as at launch; and a phone that cannot check either is
     * let through, which is no worse than the phone itself (`pinLock`). With a PIN, a face that will not scan falls to it.
     * The answer's promise is handed back: the menu's POINT OF SALE waits on it (21-render-values.js, `shut`). */
    /* An answer that comes while the lock is up (the face was asked before Foxy locked) waits for it to be unlocked, as a card's PIN
     * does (`fcAskPin`): nothing it opens, and no pad of its own, comes over the lock. */
    const unlocked = () => (this.pinUnlocked ? this.pinUnlocked() : Promise.resolve());
    return Promise.resolve(W.biometric(String(why || 'Foxy').replace(/\.$/, ''), !pinSet)).then((answer) => unlocked().then(() => {
      if (answer === 'yes' || (answer === 'unavailable' && !pinSet)) {
        if (answer === 'yes' && W.pinTriesClear) W.pinTriesClear();
        go();
        return;
      }
      pad();
    }), () => unlocked().then(() => pad()));
  }

  /* POINT OF SALE, past the lock: which mints the till takes, where this phone uses more than one (the SWITCH MINT list, asked
   * as `tillPick` 'set': tick every mint, NEXT), then the default among them (`tillPick` 'default'), then the till. The till
   * takes what the keeper said it holds when it set the wallet up, at the default (`tillUnitAt`); where that is both, one
   * question more, DEFAULT CURRENCY (`tillAskMain`): the one the QR invoice is made in and a payment from a mint the till does
   * not take lands in. A payment at a mint of the set stays at that mint; one from any other crosses into the default, the
   * payer paying the crossing, which is the payer's own screen's to show. One set, one default, one currency or both, and
   * one main, for the whole session: the cashier code carries them all. */
  tillOpen() {
    const W = window.FoxyWallet;
    const mints = this.tillMints();
    if (mints.length > 1) {
      // the mint this phone is on ticked at first: a till at one mint is still one tap away
      this.goSwitchMint({ tillPick: 'set', tillSet: mints.filter((m) => this.onMint(m.url)).map((m) => m.url) });
      return;
    }
    const one = mints.length ? mints[0].url : ((W && W.mintUrl) || this.mintHost() || '');
    this.tillAtMints([one], one);
  }

  /* The mints a till could take: the ones this phone uses (the wallet's list, the shipped list left out unless money is at one)
   * and the one it is on, as SWITCH MINT shows them (06-wallet-boot-and-restore.js `allMints`). */
  tillMints() {
    const W = window.FoxyWallet;
    let used = [];
    try { used = (W && W.mints) ? W.mints() : []; } catch (e) { used = []; }
    const strip = (u) => String(u || '').replace(/^https?:\/\//, '').replace(/\/+$/, '');
    const usedSet = {};
    (Array.isArray(used) ? used : []).forEach((u) => { usedSet[strip(u)] = true; });
    const all = this.allMints ? this.allMints() : [];
    return all.filter((m) => this.onMint(m.url) || usedSet[strip(m.url)] || this.mintPile(m.url).sats > 0 || (this.mintPile(m.url).units || []).length > 0);
  }

  // whether `url` is ticked on the set list (compared without the scheme or a trailing slash, as `onMint` compares)
  tillTicked(url) {
    const strip = (u) => String(u || '').replace(/^https?:\/\//, '').replace(/\/+$/, '');
    return ((this.state && this.state.tillSet) || []).some((u) => strip(u) === strip(url));
  }

  // the ticked mints, in the list's own order (the one this phone is on first)
  tillSetNow() {
    return this.tillMints().filter((m) => this.tillTicked(m.url)).map((m) => m.url);
  }

  // a row of the set list tapped: ticked, or not
  tillSetToggle(url) {
    const strip = (u) => String(u || '').replace(/^https?:\/\//, '').replace(/\/+$/, '');
    this.setState((p) => {
      const set = p.tillSet || [];
      const had = set.some((u) => strip(u) === strip(url));
      return { tillSet: had ? set.filter((u) => strip(u) !== strip(url)) : set.concat([url]) };
    });
  }

  /* NEXT under the set list: grey, and nothing, with none ticked; with one, that one is the default and nothing is asked;
   * with more, DEFAULT MINT asks which, on the same list. */
  tillSetNext() {
    const set = this.tillSetNow();
    if (!set.length) return;
    if (set.length === 1) { this.tillMintPick(set[0]); return; }
    this.setState({ tillPick: 'default' });
  }

  // the default picked (or the one mint ticked): off the list, and on to the till at the ticked set
  tillMintPick(url) {
    const set = this.tillSetNow();
    this.setState((p) => ({ screen: (p.stack || []).length ? p.stack[p.stack.length - 1] : 'home', stack: (p.stack || []).slice(0, -1), tillPick: false, tillSet: [] }));
    this.tillAtMints(set.length ? set : [url], url);
  }

  /* The till at the mints in `set`, `def` the default among them: the wallet told of the set (`tillKeeperOpen`, which checks
   * every mint takes a lock and visits the default where it is not the mint this phone is on, keeping the way home), then
   * the till, in what the keeper holds at the default (`tillUnitAt`). An opening that fails opens no till. A till at the one mint this phone is on is told to the
   * wallet too, with nothing on screen while it is: the wallet's record of the till is what a cashier code reads its mints
   * from, and one left by an earlier till (an app killed in it) handed this till's cashiers that till's mints
   * (review, stale-keeper). */
  tillAtMints(set, def) {
    const W = window.FoxyWallet;
    const strip = (u) => String(u || '').replace(/^https?:\/\//, '').replace(/\/+$/, '');
    const list = (set || []).filter((u, i, a) => !!u && a.findIndex((x) => strip(x) === strip(u)) === i);
    if (!list.some((u) => strip(u) === strip(def))) list.unshift(def);
    // the default first, which is the order every request names them in (`tillMintsNow`)
    const ordered = [def].concat(list.filter((u) => strip(u) !== strip(def)));
    const away = !this.onMint(def);
    if (!W || !W.tillKeeperOpen) {
      const unit = this.tillUnitAt(def);
      if (unit === 'both') { this.tillAskMain(def, ordered, false); return; }
      // and last, ACCEPT TIPS? (26p-till-tips.js)
      this.tillTipsThen({ unit: unit, mint: def, mints: ordered }, false);
      return;
    }
    // a payment or a claim under way finishes at the mint it started on (`refuseSwitchWhileBusy`)
    if (away && this.refuseSwitchWhileBusy && this.refuseSwitchWhileBusy()) return;
    let cancelled = false;
    // nothing to wait on worth a screen at the one mint the phone is on
    const staged = away || list.length > 1;
    if (staged) {
      this.stageScreen('tillOpen', {
        art: '', title: 'POINT OF SALE', body: 'Opening the till at ' + this.mintNameOf(def), dots: true, button: 'CANCEL',
        go: () => { cancelled = true; },
      });
    }
    Promise.resolve(W.tillKeeperOpen(list, def)).then((r) => {
      if (staged) this.hideStage('tillOpen');
      const moved = away || !!(r && r.moved);
      if (cancelled) {
        Promise.resolve(W.tillKeeperClose ? W.tillKeeperClose() : null).then((b) => { if (moved || (b && b.moved)) this.walletReady({ name: this.mintHost() }); }, () => {});
        return;
      }
      if (moved) this.walletReady({ name: this.mintHost() });
      const unit = this.tillUnitAt(def);
      if (unit === 'both') { this.tillAskMain(def, ordered, moved); return; }
      this.tillTipsThen({ unit: unit, mint: def, mints: ordered }, moved);
    }, (e) => {
      if (staged) this.hideStage('tillOpen');
      if (cancelled) return;
      this.blockedCard('tillOpenFailed', { title: 'NO TILL', reason: (W.reason ? W.reason(e) : String((e && e.message) || e)), chip: 'This phone is where it was.' });
    });
  }

  /* What the till takes at its default mint, `def`: what the keeper chose to hold when it set the wallet up (`walletChoiceNow`),
   * of what that mint issues. Dollars for 'dollars', sats for 'bitcoin', and both for 'both' at a mint that issues both;
   * sats where nothing was chosen, or the mint issues one (dollars only at a mint that issued no sats). A choice the mint
   * cannot meet falls to what it does issue. The mint's own keys on file say what it issues, and the connected mint's flag
   * as well where the phone is on it: the keys were read a moment after a visit and said one unit, at a mint that issues
   * both. Never asked: the keeper said it once, at set-up. */
  tillUnitAt(def) {
    const W = window.FoxyWallet;
    let have = [];
    try { have = (W && W.mintUnits) ? W.mintUnits(def) : []; } catch (e) { have = []; }
    if (!Array.isArray(have)) have = [];
    const here = !!(this.onMint && this.onMint(def)) && !!(this.twoUnitsOn && this.twoUnitsOn());
    const usd = have.indexOf('usd') >= 0 || here;
    const sat = have.indexOf('sat') >= 0 || here || !have.length;
    if (!usd) return 'sat';
    if (!sat) return 'usd';
    const hold = this.walletChoiceNow ? this.walletChoiceNow().hold : '';
    return hold === 'dollars' ? 'usd' : hold === 'both' ? 'both' : 'sat';
  }

  /* DEFAULT CURRENCY, for a till that takes both (`tillUnitAt`): asked once, as it opens, after DEFAULT MINT, on the CURRENCY
   * screen the cards ask on (26f-flashcard.js, `fcPickUnit`), with what this phone holds of each at the default and nothing
   * greyed: either can be the main. The answer is the till's `main`; it takes both all the same. The wallet's visit to the
   * default is already made (`moved`), and stands while it is asked. */
  tillAskMain(def, mints, moved) {
    this._tillMainAsk = { def: def, moved: !!moved };
    this.fcPickUnit({
      question: 'WHICH DO YOU PREFER TO RECEIVE?',
      foot: 'The QR invoice is made in it, and a payment from a mint you did not pick lands in it. A tap pays in either.',
      bal: null, short: { usd: '', sat: '' }, why: '',
    }, (u) => {
      this._tillMainAsk = null;
      this.tillTipsThen({ unit: 'both', main: u === 'usd' ? 'usd' : 'sat', mint: def, mints: mints }, !!moved);
    });
  }

  /* The round back button while the till is being opened (01-ui-basics.js, `back`): off DEFAULT MINT, the set list again with
   * its ticks; off the set list, the list is left as any screen is; off DEFAULT CURRENCY, the opening stops: no till, the
   * wallet's record of it let go and the phone home from a visit to the default (`tillKeeperClose`), and the screen it was
   * opened from, as back off any question. True where it was handled here. */
  tillOpenBack() {
    const s = this.state || {};
    // the tips' lists and CASHIER CODES (26p-till-tips.js, `tillListBack`)
    if (this.tillListBack && this.tillListBack()) return true;
    // off ACCEPT TIPS?: the question walked away from (26p-till-tips.js, `tillTipsCancel`)
    if (s.screen === 'tillTips') { if (!(this.tillTipsCancel && this.tillTipsCancel())) this.setState((p) => ({ screen: (p.stack || []).length ? p.stack[p.stack.length - 1] : 'home', stack: (p.stack || []).slice(0, -1) })); return true; }
    // the tip's own SET AMOUNT: back to the receive screen, the tip as it was
    if (s.screen === 'amount' && s.flow === 'tillTip' && this.tillTipOtherSet) { this.tillTipOtherSet(null); return true; }
    if (s.screen === 'switchMint' && s.tillPick === 'default') { this.setState({ tillPick: 'set' }); return true; }
    if (s.screen === 'switchMint' && s.tillPick) { this.setState({ tillPick: false, tillSet: [] }); return false; }
    if (s.screen === 'currency' && s.currencyFlow === 'card' && this._tillMainAsk && !s.till) {
      const W = window.FoxyWallet;
      const was = this._tillMainAsk;
      this._tillMainAsk = null;
      this._fcUnitThen = null;
      this.setState({ currencyFlow: '', curCard: null });
      console.log('[foxy] till: back off DEFAULT CURRENCY; no till');
      Promise.resolve(W && W.tillKeeperClose ? W.tillKeeperClose() : null)
        .then((b) => { if (was.moved || (b && b.moved)) this.walletReady({ name: this.mintHost() }); }, () => {});
      return false;
    }
    return false;
  }

  /* The till itself, on SET AMOUNT as home's RECEIVE opens it, in what it takes (`o.unit`: 'sat', 'usd' or 'both'), with its
   * main (`o.main`, for both: sats where none is named), at the mints chosen (`o.mints`, `o.mint` the default, where the phone
   * now is). A till opened with none named is at the mint the phone is on. */
  tillStart(o) {
    const W = window.FoxyWallet;
    const unit = o && (o.unit === 'usd' || o.unit === 'both') ? o.unit : 'sat';
    const main = unit === 'both' ? (o && o.main === 'usd' ? 'usd' : 'sat') : unit;
    const strip = (u) => String(u || '').replace(/^https?:\/\//, '').replace(/\/+$/, '');
    const def = String((o && o.mint) || (W && W.mintUrl) || this.mintHost() || '');
    const named = (o && Array.isArray(o.mints)) ? o.mints.filter((u) => !!u) : [];
    const mints = [def].concat(named.filter((u, i) => strip(u) !== strip(def) && named.findIndex((x) => strip(x) === strip(u)) === i));
    // and its tips, as ACCEPT TIPS? was answered (26p-till-tips.js): { on, to, ids }, off where nothing was asked
    const tips = o && o.tips && o.tips.on ? o.tips : { on: false, to: 'self', ids: [] };
    const till = { role: 'keeper', since: Date.now(), unit: unit, main: main, mint: def, mints: mints, tips: tips };
    console.log('[foxy] till: opened on this phone, in ' + unit + (unit === 'both' ? ' (' + main + ' first)' : '') + ' at ' + strip(def)
      + (mints.length > 1 ? ' and ' + (mints.length - 1) + ' more mint' + (mints.length > 2 ? 's' : '') : ''));
    // the requests made before it are let go, so none from before is shown in the till (`forgetRequests`)
    if (this.forgetRequests) this.forgetRequests();
    // no SECURE FOXY over the till, up or waiting, from before it opened (10-pin.js `offerSecureFoxy`)
    if (this.dismissCard) this.dismissCard('secureFoxy');
    this.setState(Object.assign({ till: till, open0: false }, this.homeState(till)));
    /* The rows at the till's mints are read once now and marked seen, not raised: a mint the phone had not been on this session
     * has a whole past that is not this session's (16-history-lists.js). */
    this._seenSeeded = false;
    this._seededFor = this.mintHost();
    this.loadHistory();
  }

  /* The mints a till's requests name, the default first: the keeper's set, or the one a cashier's code carries (a code from
   * before codes carried a set names its one mint). [] outside the till. */
  tillMintsNow() {
    const t = this.state && this.state.till;
    if (!t) return [];
    const strip = (u) => String(u || '').replace(/^https?:\/\//, '').replace(/\/+$/, '');
    const src = t.role === 'cashier' ? (t.pass || null) : t.role === 'keeper' ? t : null;
    if (!src || !src.mint) return [];
    const list = (Array.isArray(src.mints) && src.mints.length ? src.mints : [src.mint]).filter((u) => !!u);
    return [String(src.mint)].concat(list.filter((u, i) => strip(u) !== strip(src.mint) && list.findIndex((x) => strip(x) === strip(u)) === i).map(String));
  }

  /* A line on the till's SET AMOUNT for a till at more than one mint: the default, which is where it is, and how many more it
   * takes. '' for a till at one mint, which says nothing as it never did. */
  tillWhereLine() {
    const m = this.tillMintsNow();
    if (m.length < 2) return '';
    const more = m.length - 1;
    return 'At ' + this.mintNameOf(m[0]) + ' and ' + more + ' more mint' + (more > 1 ? 's' : '');
  }

  /* The X on the till's SET AMOUNT. The keeper's is behind the lock; the cashier's asks only whether, since the money it
   * took is the keeper's and goes to them whether this phone stays or not. */
  tillClose() {
    const W = window.FoxyWallet;
    if (this.tillRole() === 'keeper') { this.tillGate(() => this.tillEnd(), 'To close the till.'); return; }
    if (this.tillRole() !== 'cashier') { this.tillEnd(); return; }
    this.blockedCard('tillLeave', {
      tone: 'ask', title: 'LEAVE THE TILL?',
      reason: 'Money already taken is still sent to the keeper.',
      retry: 'LEAVE',
      go: () => this.tillLeaveNow(''),
      shut: { label: 'BACK' },
    });
  }

  /* A cashier out of the till: the wallet lets the code go and goes back to this phone's own mint (`tillLeave`), keeping
   * what is still to be sent to the keeper, which goes out by itself. `said` is a word for the toast, or ''. */
  tillLeaveNow(said) {
    const W = window.FoxyWallet;
    // one leave at a time: the minute's clock and the end of a payment can both come to it (`tillRunOutGo`)
    if (this._tillLeaving) return this._tillLeaving;
    /* The mint the till was worked at, from the code, and not the one the wallet is on now: a code run out is noticed by the
     * wallet on its own clock too (`tillCashier`), which goes home before this runs, and a comparison with where it is now
     * said nothing had changed, so the cashier's home came back with no balance asked of its own mint (review, expiry). */
    const pass = this.tillPassNow();
    const was = String((pass && pass.mint) || (W && W.mintUrl) || '');
    const run = Promise.resolve(W && W.tillLeave ? W.tillLeave() : null).then(() => {
      this.tillEnd();
      if (said) this.toast(said);
      // back at this phone's own mint: what a switch says, as SWITCH says it (09-melt-paste-switch.js, `justSwitch`)
      if (W && was && !this.onMint(was)) this.walletReady({ name: this.mintHost() });
    }, (e) => {
      // out of the till all the same: the outbox stays with the wallet and goes out by itself
      console.warn('[foxy] till: leaving, the way back to this phone\u2019s mint failed:', (e && e.message) || e);
      this.tillEnd();
      // why it left comes first; the banner says the mint could not be reached
      this.toast(said || ((W && W.reason) ? W.reason(e) : 'Could not reach your mint.'), !said);
    });
    this._tillLeaving = run;
    const done = () => { if (this._tillLeaving === run) this._tillLeaving = null; };
    run.then(done, done);
    return run;
  }

  // out of the till, either role: home, with this phone's own balance and history again
  tillEnd() {
    clearInterval(this._tillTickT);
    this._tillTickT = null;
    clearTimeout(this._tillRunOutT);
    this._tillRunOutT = null;
    this._tillRunOut = false;
    this._tillRunOutSaid = false;
    const wasKeeper = !!(this.state.till && this.state.till.role === 'keeper');
    if (this.state.till) console.log('[foxy] till: closed');
    // and a request locked to a keeper is never shown again once the till is closed (12-receive.js, `forgetRequests`)
    if (this.forgetRequests) this.forgetRequests();
    this.setState({ till: null, screen: 'home', stack: [], amount: '', flow: '', wallet: '', walletAuto: false, walletTapped: false });
    this.loadHistory();
    this.refreshBalance();
    // the cashier's own payments that arrived in the shift, said now (`tillHoldsPaid`)
    if (this.tillHeldLetGo) this.tillHeldLetGo();
    // a keeper's till run at another of its mints: home to its own, said as a switch is said
    const W = window.FoxyWallet;
    if (wasKeeper && W && W.tillKeeperClose) {
      Promise.resolve(W.tillKeeperClose()).then((r) => { if (r && r.moved) this.walletReady({ name: this.mintHost() }); }, () => {});
    }
  }

  // when a cashier code runs out, in the words the clock on the phone would use: "Mon, 2:45 PM"
  tillExpiresText(exp) {
    const n = Number(exp) || 0;
    if (!n) return '';
    const d = new Date(n * (n > 1e11 ? 1 : 1000));
    let day = '';
    // (the day's name in the person's language; English as it always was)
    const I = typeof window !== 'undefined' && window.FoxyI18n;
    const loc = I && I.lang && I.lang() !== 'en' ? I.lang() : 'en-US';
    try { day = d.toLocaleDateString(loc, { weekday: 'short' }); } catch (e) { day = ''; }
    return (day ? day + ', ' : '') + this.txClock(d);
  }

  /* CASHIER CODE, past the lock: a code for another Foxy to scan, made by the wallet (`tillPassMake`: a lock key from the seed,
   * a Nostr key the phone keeps in the Keychain, 72 hours). Shown on the stage screen that shows a code to be scanned, with
   * DONE, as the change card's code is (26e-loaders.js, `stageScreen`). */
  /* `extra`: what the codes' list's ADD A CASHIER asks for (26p-till-tips.js `tillCodeAdd`): { fresh, tips, label }, so a code
   * is made beside those live, with tips of its own. */
  tillPassShow(extra) {
    const W = window.FoxyWallet;
    if (!W || !W.tillPassMake) { this.toast('This Foxy cannot make a cashier code.', true); return; }
    const run = (this._tillPassRun = (this._tillPassRun || 0) + 1);
    this.stageScreen('tillPass', {
      art: '', title: 'CASHIER CODE', body: 'Making the code', dots: true, button: 'CANCEL',
      go: () => { if (this._tillPassRun === run) this._tillPassRun = 0; },
    });
    /* In what the till takes where one is open ('sat', 'usd' or 'both': `s.till.unit`), at the till's mints, the default
     * first: the screen's own till, not whatever the wallet has on record. The wallet's own default otherwise. */
    const keeper = this.tillRole() === 'keeper';
    const unit = keeper ? this.tillTakes() : '';
    const mints = keeper ? this.tillMintsNow() : [];
    // (and a till in both, its main: the code carries it, so a cashier's QR invoice is in it too)
    const main = keeper && unit === 'both' ? this.tillMain() : '';
    const more = extra && typeof extra === 'object' ? extra : null;
    const ask = unit || mints.length || more ? Object.assign(unit ? { unit } : {}, main ? { main } : {}, mints.length ? { mints } : {}, more || {}) : undefined;
    Promise.resolve(W.tillPassMake(ask)).then((p) => {
      if (this._tillPassRun !== run) return;
      if (!p || !p.text) throw new Error('No code was made.');
      this.stageScreen('tillPass', {
        art: '', title: 'CASHIER CODE', qr: String(p.text),
        body: 'Scan with Foxy. Money they take is locked to this phone and sent here.'
          + (more && this.tillTipsWords ? '<br>' + this.tillTipsWords(more.tips) : '')
          + (p.exp ? '<br>Expires ' + this.tillExpiresText(p.exp) : ''),
        button: 'DONE',
      });
      // the codes' list, under it, has one more row (26p-till-tips.js)
      if (more) this.setState({ menuTick: (this.state.menuTick || 0) + 1 });
    }).catch((e) => {
      if (this._tillPassRun !== run) return;
      this._tillPassRun = 0;
      this.hideStage('tillPass');
      this.blockedCard('tillPassFailed', {
        title: 'NO CASHIER CODE',
        reason: (W.reason ? W.reason(e) : String((e && e.message) || e)),
        chip: 'Nothing was made.',
      });
    });
  }

  /* A cashier code, scanned or pasted (`acceptTarget`): what it is, before anything changes. A code that has run out, or that
   * is not one, is said no to; so is this phone's own, which it cannot work for itself. */
  tillJoinAsk(text) {
    const W = window.FoxyWallet;
    const pass = (W && W.tillDecode) ? W.tillDecode(String(text || '')) : null;
    if (!pass) {
      this.blockedCard('tillBadCode', {
        tone: 'warn', title: 'THAT CODE WON’T WORK',
        // the wallet's own sentence for what is wrong with it (run out, or not one), where it has one (`tillProblem`)
        reason: (W && W.tillProblem && W.tillProblem(String(text || ''))) || 'This cashier code has run out, or it is not one Foxy can read.',
        chip: 'Ask for a new CASHIER CODE.',
      });
      return false;
    }
    let own = false;
    try { own = !!(W.tillPasses && (W.tillPasses() || []).some((p) => p && p.id === pass.id)); } catch (e) { own = false; }
    if (own) {
      this.blockedCard('tillOwnCode', {
        tone: 'warn', title: 'THIS PHONE’S OWN CODE',
        reason: 'A cashier code is for another phone to scan. To take payments on this one, open MENU > POINT OF SALE.',
      });
      return false;
    }
    /* One till at a time: while the wallet still works a code that has not ended (a relaunch that could not get back to it),
     * a new code is said no to, and the way back into that till offered. Leaving it is the till's own LEAVE. */
    let held = null;
    try { held = W.tillCashier ? W.tillCashier() : null; } catch (e) { held = null; }
    if (held && held.pass && held.pass.id !== pass.id) {
      const was = String(held.pass.mint || '').replace(/^https?:\/\//, '').replace(/\/+$/, '');
      this.blockedCard('tillJoinOther', {
        tone: 'warn', title: 'ANOTHER TILL IS OPEN',
        reason: 'This phone is still a cashier at ' + was + '.\nLeave that till before working this one.',
        chip: 'Expires ' + this.tillExpiresText(held.pass.exp),
        retry: 'BACK TO THAT TILL',
        go: () => Promise.resolve(this.tillResume()).then((back) => {
          if (!back && !this.state.till) this.toast('Could not reach ' + was + '.', true);
        }),
        shut: { label: 'BACK' },
      });
      return false;
    }
    /* Every mint the code takes, the default first: the cashier works at each of them, and named only the first the others were
     * news to them (red team 2026-11-22, POS-H14). */
    const hostOf = (u) => String(u || '').replace(/^https?:\/\//, '').replace(/\/+$/, '');
    const host = (Array.isArray(pass.mints) && pass.mints.length ? pass.mints : [pass.mint]).map(hostOf).filter(Boolean).join(', ');
    this.blockedCard('tillJoin', {
      tone: 'ask', title: 'WORK THE TILL?',
      reason: host + '\nMoney you take is locked to the keeper and sent to them. This phone never holds it.'
        + '\nYour own money is hidden until you leave.',
      chip: 'Expires ' + this.tillExpiresText(pass.exp),
      retry: 'START',
      go: () => this.tillJoinGo(pass),
      shut: { label: 'BACK' },
    });
    return true;
  }

  /* START: onto the keeper's mint (the wallet remembers this phone's own to come back to), then the till. The connecting
   * screen is the one a payment's connection shows; a cancel there leaves the till again once the mint has answered. */
  tillJoinGo(pass, passed) {
    const W = window.FoxyWallet;
    if (!W || !W.tillJoin) { this.toast('This Foxy cannot work a till.', true); return; }
    // a payment or a claim under way finishes at the mint it started on (`refuseSwitchWhileBusy`)
    if (!this.onMint(pass.mint) && this.refuseSwitchWhileBusy && this.refuseSwitchWhileBusy()) return;
    /* Working the till takes the phone to the keeper's mint: where it is new here, past this phone's own lock first
     * (09-melt-paste-switch.js `mintGate`). Given up, nothing is joined. Not chosen as one of this phone's own mints
     * (`choose: false`): the till's connect is a visit, and the cashier's own upkeep never runs at the keeper's mint
     * (red team 2026-11-22, POS-H15). */
    if (!passed && this.mintGate) { this.mintGate(pass.mint, () => this.tillJoinGo(pass, true), 'To work a till at a new mint.', { choose: false }); return; }
    let cancelled = false;
    this.stageScreen('tillJoin', {
      art: '', title: 'CONNECTING', body: String(pass.mint || '').replace(/^https?:\/\//, '').replace(/\/+$/, ''),
      dots: true, button: 'CANCEL', go: () => { cancelled = true; },
    });
    Promise.resolve(W.tillJoin(pass)).then((joined) => {
      this.hideStage('tillJoin');
      if (cancelled) {
        console.log('[foxy] till: cancelled while connecting; leaving again');
        return Promise.resolve(W.tillLeave ? W.tillLeave() : null).then(() => this.refreshBalance(), () => {});
      }
      // the wallet's answer, { pass, since }: the session is from when it was joined
      const till = { role: 'cashier', since: Number(joined && joined.since) || Date.now(), pass: (joined && joined.pass) || pass };
      console.log('[foxy] till: working the till for a keeper at ' + String(pass.mint).replace(/^https?:\/\//, ''));
      // a request this phone made for itself is never shown in the till (12-receive.js, `forgetRequests`)
      if (this.forgetRequests) this.forgetRequests();
      // (its outbox and inbox are the wallet's to ask at the connect: 08d-till.js)
      this.setState(Object.assign({ till: till, open0: false }, this.homeState(till)));
      this.loadHistory();
      return null;
    }).catch((e) => {
      this.hideStage('tillJoin');
      console.warn('[foxy] till: could not join:', (e && e.message) || e);
      /* nothing half done: the wallet's row goes, and this phone is where it was. Not where the wallet said no for another
       * till it still works (`tillOther`): it wrote nothing, and that till stays. */
      if (W.tillLeave && !(e && e.tillOther)) Promise.resolve(W.tillLeave()).catch(() => {});
      if (!cancelled) this.toast(W.reason ? W.reason(e) : 'Could not reach that mint.', true);
    });
  }

  /* Once a minute while this phone is a cashier: a code that has run out takes it out of the till, with a word. The wallet
   * answers null once `exp` has passed, and leaves for this phone's own mint itself (`tillCashier`). One timer, which
   * `syncTill` starts and stops with the role, so none outlives the till.
   *
   * Not in the middle of a payment (`tillMidPayment`): the receive screen up, PAID, a token being taken. Then the code's own
   * date decides, and the wallet is not asked, since its asking is itself what takes the phone home, and a payer half way
   * through paying would find the till gone under them. The leave waits for the screen to be left (`syncTill`). */
  tillTick() {
    const W = window.FoxyWallet;
    if (this.tillRole() !== 'cashier') { clearInterval(this._tillTickT); this._tillTickT = null; return Promise.resolve(false); }
    const pass = this.tillPassNow();
    const ran = !!pass && Number(pass.exp) > 0 && Date.now() / 1000 >= Number(pass.exp);
    if (this._tillRunOut || (ran && this.tillMidPayment())) {
      this._tillRunOut = true;
      return this.tillRunOutGo();
    }
    let asked = null;
    try { asked = (W && W.tillCashier) ? W.tillCashier() : null; } catch (e) { asked = null; }
    return Promise.resolve(asked).then((row) => {
      if (row && !ran) return false;
      if (this.tillRole() !== 'cashier') return false;
      this._tillRunOut = true;
      return this.tillRunOutGo();
    }, () => false);
  }

  /* A payment under way on a cashier's phone: anything but the till's SET AMOUNT or its HISTORY with nothing up over it (a
   * stage screen such as PAYMENT RECEIVED, the wait over a token being taken), or the second between a pending receive's
   * DISMISS and its PAID (04-receive-dismissals.js, `dismissPending`, which says when that PAID is due). */
  tillMidPayment() {
    const s = this.state || {};
    const still = (this.tillIdle() || (s.screen === 'history' && !!s.till)) && !s.sendExit;
    if (!still) return true;
    if (Date.now() < (Number(this._paidDueAt) || 0)) return true;
    if (this.stageUp && this.stageUp()) return true;
    return !!document.getElementById('foxy-melt');
  }

  /* The code has run out: out of the till now, or, in the middle of a payment, as soon as it is over. Answers whether it left. */
  tillRunOutGo() {
    clearTimeout(this._tillRunOutT);
    this._tillRunOutT = null;
    if (this.tillRole() !== 'cashier') { this._tillRunOut = false; return Promise.resolve(false); }
    if (this.tillMidPayment()) {
      if (!this._tillRunOutSaid) {
        this._tillRunOutSaid = true;
        console.log('[foxy] till: the cashier code has run out; leaving once the payment on screen is over');
      }
      /* Looked at again a moment from now as well as at every render (`syncTill`): a PAID that is still to land, and a stage
       * screen going down, render nothing of their own to say they are over. */
      this._tillRunOutT = setTimeout(() => this.tillRunOutGo(), Math.max(1000, (Number(this._paidDueAt) || 0) - Date.now() + 50));
      return Promise.resolve(false);
    }
    this._tillRunOutSaid = false;
    console.log('[foxy] till: the cashier code has run out');
    return this.tillLeaveNow('The cashier code has expired').then(() => true);
  }

  /* At launch, past the lock: a cashier's till comes back, on the keeper's mint, until it runs out or is left. A keeper's
   * never does (it is not saved). */
  tillResume() {
    const W = window.FoxyWallet;
    if (!W || !W.tillCashier || this.state.till) return Promise.resolve(false);
    let asked = null;
    try { asked = W.tillCashier(); } catch (e) { asked = null; }
    return Promise.resolve(asked).then((row) => {
      const pass = row && row.pass;
      if (!pass || !pass.mint || this.state.till) return false;
      const enter = () => {
        const till = { role: 'cashier', since: Number(row.since) || Date.now(), pass: pass };
        console.log('[foxy] till: back in the till after a relaunch');
        if (this.forgetRequests) this.forgetRequests();
        if (this.hushSweepEntries) this.hushSweepEntries();
        this.setState(Object.assign({ till: till, open0: false }, this.homeState(till)));
        this.loadHistory();
        return true;
      };
      if (this.onMint(pass.mint)) return enter();
      return Promise.resolve(W.tillJoin ? W.tillJoin(pass) : null).then(enter, (e) => {
        /* Asked again on the next return to the foreground (`tillWake`): the wallet still works the code, and until the
         * phone is back in its till its money coming home went to the keeper's mint (red team 2026-11-22, POS-H15). */
        this._tillResumed = false;
        console.warn('[foxy] till: could not get back to the keeper\u2019s mint:', (e && e.message) || e);
        return false;
      });
    }, () => false);
  }

  /* The till's two jobs with the network on every return to the foreground (12-receive.js, `inboxWake`): the keeper's inbox
   * for the codes it has out (`tillListen`), which the phone closed as Foxy went away, and whatever a cashier took that has
   * not reached its keeper yet (`tillDeliver`). The wallet asks both itself at every connect, and making a code opens its
   * inbox, so the return is the one moment left to this. */
  /* `listenAfter`: milliseconds the till's inbox waits before it listens again (12-receive.js `inboxWake`: the Ecash ID's
   * goes first where no till's screen is open, DEP-T5); 0 at once; below 0, the return's armed wait listens (`inboxWakeArm`). What the till has to send goes at once either way. */
  tillWake(listenAfter) {
    const W = window.FoxyWallet;
    if (!W) return;
    /* A cashier's till a relaunch could not get back to (`tillResume`): tried again, from home only, so nothing under way
     * is taken off the screen. */
    if (!this.state.till && this._tillResumed === false && this.state.screen === 'home' && this.tillResume) {
      this._tillResumed = true;
      Promise.resolve(this.tillResume()).catch(() => {});
    }
    const listen = () => { try { if (W.tillListen) Promise.resolve(W.tillListen()).catch(() => {}); } catch (e) {} };
    const after = Number(listenAfter) || 0;
    // (below 0: the return's wait armed already listens when it ends, 12-receive.js `inboxWakeArm`; left as it is)
    if (after >= 0) {
      clearTimeout(this._tillListenT);
      this._tillListenT = null;
      if (after > 0) this._tillListenT = setTimeout(() => { this._tillListenT = null; listen(); }, after);
      else listen();
    }
    try { if (W.tillDeliver) Promise.resolve(W.tillDeliver()).catch(() => {}); } catch (e) {}
  }

  /* What a scan or a paste is, in the till (`acceptTarget`): a token is taken (a cashier's to its keeper, `tillTokenIn`); a
   * cashier code is for outside the till; everything else is a way to pay, and the till does not pay. */
  tillAccept(text, kind) {
    if (kind === 'token') {
      if (this.tillRole() === 'cashier') this.tillTokenIn(text);
      else if (this.tillAwayToken(text)) this.tillTakeAway(text);
      // at a mint the till does not take: refused, the payer keeps it (red team 2026-11-22, POS-H3)
      else if (!this.tillTakesTokenMint(text)) { this.toast('This till does not take ecash from that mint.', true); return false; }
      else this.takeTokenFromPaste(text);
      return true;
    }
    if (kind === 'till') { this.toast('Leave the till first.', true); return false; }
    this.toast('The till only receives. Ask them to pay this till’s code.', true);
    return false;
  }

  /* Whether a token scanned at a keeper's till is at another of the till's mints than the one the phone is on: taken
   * there, where it stays (`tillTakeAway`). It went to the paste's way in, which offered to switch the phone to that mint
   * or move the money to this one, when the till takes that mint as it stands (review). */
  tillAwayToken(text) {
    const W = window.FoxyWallet;
    if (this.tillRole() !== 'keeper' || !W || !W.tokenInfo) return false;
    let info = null;
    try { info = W.tokenInfo(text); } catch (e) { info = null; }
    if (!info || !info.mint) return false;
    const canon = (u) => (W.canonicalMint ? W.canonicalMint(u) : String(u || '').replace(/\/+$/, ''));
    const at = canon(info.mint);
    return at !== canon(W.mintUrl) && this.tillMintsNow().some((m) => canon(m) === at);
  }

  /* Whether a token is at one of the keeper's till's mints (or the one the phone is on): a scan at a mint the till does not
   * take went the paste's way, which offered a new mint the till closed at once (POS-H3). True outside a keeper's till. */
  tillTakesTokenMint(text) {
    const W = window.FoxyWallet;
    if (this.tillRole() !== 'keeper' || !W || !W.tokenInfo) return true;
    let info = null;
    try { info = W.tokenInfo(text); } catch (e) { info = null; }
    if (!info || !info.mint) return true;
    const canon = (u) => (W.canonicalMint ? W.canonicalMint(u) : String(u || '').replace(/\/+$/, ''));
    const at = canon(info.mint);
    return at === canon(W.mintUrl) || this.tillMintsNow().some((m) => canon(m) === at);
  }

  /* A token at another of the till's mints, taken there by the wallet without the phone moving (`receiveToken` with
   * `opts.away`), the money staying at that mint; the confirmation as a paste's. */
  tillTakeAway(text) {
    const W = window.FoxyWallet;
    this.takingToken(() => {
      this._preSettle = this.balNow();
      this.receivingUp('VERIFYING ECASH');
      return W.receiveToken(text, { away: true }).then((r) => {
        this.receivingDown();
        this.tookToken(r);
        this.announceTaken(r);
        this.keptOfflineSaid(r);
        this.settleAnimate('btc');
        this.noteReceived();
      }).catch((e) => {
        this.receivingDown();
        this.claimFailed(e, () => this.tillTakeAway(text));
      });
    });
  }

  /* A token taken at a cashier's till: never into this phone's pile. The wallet takes it only locked to the keeper's key,
   * signed by the mint and unspent, and sends it on (`tillTakeToken`); the confirmation is the history's, as a scanned
   * token's is (`announceTaken`). */
  /* `short`: the cashier's answer about a payment more than 2% under a sale asked with no route, 'paid' or 'not', where
   * the first scan answered { ask } and nothing was taken (`tillShortCard`). */
  tillTokenIn(text, short) {
    const W = window.FoxyWallet;
    if (!W || !W.tillTakeToken) { this.toast('This till cannot take a token.', true); return; }
    if (this.state.screen === 'confirm') this.closeReceive();
    this.showMelt('Receiving ecash…');
    Promise.resolve(W.tillTakeToken(String(text || '').trim(), short ? { short: short } : undefined)).then((r) => {
      this.hideMelt();
      if (r && r.ask) {
        this.tillShortCard(r, (yes) => this.tillTokenIn(text, yes ? 'paid' : 'not'));
        return;
      }
      this.loadHistory();
      /* For a sale of a till this phone worked before (left, ended, or another code): it went to that till's keeper, and
       * is nothing of this phone's, so no PAID here. */
      if (r && r.late) {
        this.toast('That paid a sale at a till you worked before. It went to that till’s keeper.');
        return;
      }
      /* Short of its sale, at a mint the sale did not name, or in the other unit with no fresh price to count it by: taken
       * for the keeper, since nobody else could ever spend it, but it pays nothing toward the sale, and payments are never
       * added up. Said as not paid, never as PAID: the sale still asks its whole price, in one payment. */
      if (r && r.notFor) {
        this.blockedCard('tillTokenRefused', {
          title: 'NOT PAID',
          reason: r.notFor + ' Only the keeper can spend it, so it went to the keeper. It doesn\u2019t pay this sale.',
          chip: 'Ask for the whole price in one payment.',
        });
        return;
      }
      this.announceTaken(r);
      // paid in the other unit: what it was counted as, in the sale's
      if (r && !r.extra && Number(r.rate) > 0 && (r.forUnit === 'usd' || r.forUnit === 'sat') && r.forUnit !== r.unit) {
        this.toast(this.unitFigure(Number(r.amount) || 0, r.unit === 'usd' ? 'usd' : 'sat') + ' is worth '
          + this.unitFigure(Number(r.value) || 0, r.forUnit) + '. This sale is paid.');
      }
    }).catch((e) => {
      this.hideMelt();
      this.blockedCard('tillTokenRefused', {
        title: 'NOT TAKEN',
        reason: W.reason ? W.reason(e) : String((e && e.message) || e),
        chip: 'Nothing was taken.',
      });
    });
  }

  /* A payment short of a sale the till asked for with no route, in sats at its last bitcoin price (the keeper,
   * 2026-11-19): the cashier says whether it pays the sale. `ev` is the wallet's { id, words, ... } (`tillShortWords`);
   * `then(yes)` hears the answer. TAKE AS PAID closes the sale; NOT PAID leaves it asking its whole price, and the money
   * still goes to the keeper, who can give it back. Closed with neither, it is NOT PAID.
   *
   * One card for each payment asked about (`id`), never one put over another: two at once wait in turn. Ahead of any
   * other card, which goes back in the queue, since the payer's post is waiting on the answer. And taken down when the
   * wallet's answer is final (`tillShortEnd`): its clock ran out, and a card left up offered TAKE AS PAID for a payment
   * already taken as no sale (review of 9a4478a1, M1). */
  tillShortCard(ev, then) {
    const id = String((ev && ev.id) || 'short');
    const kind = 'tillShort:' + id;
    this._tillAsks = this._tillAsks || {};
    const ask = { said: false, kind: kind };
    this._tillAsks[id] = ask;
    const answer = (yes) => {
      if (ask.said) return;
      ask.said = true;
      if (this._tillAsks[id] === ask) delete this._tillAsks[id];
      then(yes === true);
    };
    ask.answer = answer;
    // ahead of any other card: the one up goes back to the head of the queue, and comes back once this is answered
    if (this._blockedEl && !/^tillShort:/.test(String(this._blockedKind || ''))) {
      const back = { kind: this._blockedKind, over: this._blockedOver };
      this._blockedEl.remove();
      this._blockedEl = null; this._blockedKind = null;
      this._cardQueue = [back].concat((this._cardQueue || []).filter((c) => c.kind !== back.kind));
    }
    this.blockedCard(kind, {
      tone: 'ask', title: 'SHORT PAYMENT',
      reason: String((ev && ev.words) || 'That payment is less than this sale asks.'),
      chip: 'Closing counts as NOT PAID.',
      retry: 'TAKE AS PAID',
      go: () => answer(true),
      shut: { label: 'NOT PAID', pill: true, tap: () => answer(false) },
      // a tap outside is NOT PAID; a tick later, so a button pressed has spoken first (`close` runs this before it)
      onClose: () => setTimeout(() => answer(false), 0),
    });
  }

  /* The wallet's answer to a payment put to the cashier is final (`requestPaidHere`: 'paid' or 'failed' for that id):
   * its card comes down, or leaves the queue, unanswered. Ended by the wallet's clock before the cashier spoke, it says
   * so: it was not taken as paid. */
  // (answers whether it said so, so the screen does not say NOT PAID's own words as well)
  tillShortEnd(ev) {
    const id = String((ev && ev.id) || '');
    const ask = id && this._tillAsks && this._tillAsks[id];
    if (!ask || ask.said) return false;
    ask.said = true;
    delete this._tillAsks[id];
    this._cardQueue = (this._cardQueue || []).filter((c) => c.kind !== ask.kind);
    if (this._blockedEl && this._blockedKind === ask.kind) {
      this._blockedEl.remove();
      this._blockedEl = null; this._blockedKind = null;
      // the next card waiting, as a close would
      setTimeout(() => {
        while (!this._blockedEl && (this._cardQueue || []).length) { const n = this._cardQueue.shift(); this.blockedCard(n.kind, n.over); }
      }, 0);
    }
    if (ev.stage === 'paid') return false;
    this.toast('No answer in time, so that payment counts as NOT PAID. The sale still asks its whole price.', true);
    return true;
  }

  // SCAN on a cashier's receive screen: the camera, then the till's own way in for a token (`tillTokenIn`)
  tillScanToken() {
    const W = window.FoxyWallet;
    if (!W || !W.scan) return;
    Promise.resolve(W.scan('Scan an ecash token')).then((text) => {
      const t = String(text || '').trim();
      if (W.classify(t) !== 'token') { this.toast('That QR is not a Cashu token.', true); return; }
      this.tillTokenIn(t);
    }).catch(() => {});
  }

  /* After every render, while the till is open (19-update-keypad-balance.js, `componentDidUpdate`):
   *
   *   - home is never shown: a road home this file did not reach still says `screen: 'home'` (a card's CLOSE, a flow's own
   *     ending), and it is turned into the till's SET AMOUNT here, before the next frame;
   *   - the cashier's expiry clock runs, and only while it is a cashier (`tillTick`);
   *   - PAID on a cashier's phone says where the money went, which is to the keeper, not into a balance here. */
  syncTill(prevState) {
    const s = this.state || {};
    const cashier = !!s.till && s.till.role === 'cashier';
    /* (the wallet told whether this phone is a till: a till looks in a card's boxes after a covered payment by its waits, any other phone
     * at every tap; 08l-dropoff-pickup.js `cdpReadLook`, the keeper 2026-12-02) */
    const Wt = this.fcW ? this.fcW() : null;
    if (Wt && typeof Wt.cardDropTill === 'function' && Wt.cardDropTill() !== !!s.till) Wt.cardDropTill(!!s.till);
    if (cashier && !this._tillTickT) this._tillTickT = setInterval(() => this.tillTick(), 60000);
    if (!cashier && this._tillTickT) { clearInterval(this._tillTickT); this._tillTickT = null; }
    // the till ended: what was kept for after it is shown now (11-cards.js `tillLater`)
    if (!s.till && (this._tillLater || []).length) {
      const later = this._tillLater;
      this._tillLater = [];
      setTimeout(() => later.forEach((x) => { try { x.fn(); } catch (e) { console.warn('[foxy] till: kept for after it:', (e && e.message) || e); } }), 0);
    }
    /* The sale: from its code going up to its end (paid, left, a new amount), a card's crossing confirmation and the price a tap asks
     * included. At its end its requests are let go, every one (`forgetRequests`), and the next sale's are new: a request of an earlier
     * sale, the same amount or not, is never this sale's (VERIFY-E H12, B4-H11's stale `_creqs`). */
    const saleLive = !!s.till && (this.tillQrUp() || ['fcXmConfirm', 'fcOuConfirm', 'priceConfirm'].indexOf(s.screen) >= 0);
    if (this._tillSaleLive && !saleLive) {
      this._tillSaleN = (Number(this._tillSaleN) || 0) + 1;
      if (this.forgetRequests) this.forgetRequests();
    }
    this._tillSaleLive = saleLive;
    // the requests of the sale whose code is up, kept until it ends, a trip to the background included (`tillSaleNote`)
    if (!saleLive) this._tillSale = null; else if (this.tillQrUp()) this.tillSaleNote();
    if (!s.till) return;
    // the sale's code down: an arrival held while it was up is said (B4-H11)
    if ((this._tillHeldQr || []).length && !this.tillQrUp()) this.tillQrHeldLetGo();
    if (s.screen === 'home') {
      console.log('[foxy] till: a way home ended at the till instead');
      this.setState(Object.assign({ open0: false }, this.homeState()));
      return;
    }
    // nor the menu, which is home's and has SEND, the cards and SETTINGS in it, whatever opened it
    if (s.open0) { this.setState({ open0: false }); return; }
    /* Nor any screen the till has none of: a card's (LOAD and SEND are on it), SEND's, the menu's. Whatever reached one, a road
     * this file has not heard of, it is the till's SET AMOUNT before the next frame (and SET AMOUNT only for a receive: a
     * card's amounts are typed on it too, 26f-flashcard.js `fcAmount`). A keeper's receive paid by a card at
     * another mint shows the charge first (26f-flashcard.js, `fcXmBegin`), and that is the one more a keeper's till has.
     * And in either role a card paying in its other currency (dollars for a bitcoin invoice) shows the total the holder
     * agrees to first (`fcOtherAgree`, `fcOuConfirm`): the payer pays the fee and sees it. Thrown out, no card could pay a
     * till across currencies (review, card-in-till); its TAP CARD and its back return to the till's receive screen. */
    // (and the till's own lists, CASHIER CODES among them, the tip's SET AMOUNT, and ACCEPT TIPS? while it asks: 26p-till-tips.js)
    /* (and the no-PIN limit of a card its holder sets up at a till, keeper's or cashier's, the phone set-up's own NO PIN MAXIMUM, while that
     * set-up asks it: 26zz-till-card.js `fcTillSetUpPin`, the keeper 2026-12-03) */
    const suLimit = s.screen === 'amount' && s.flow === 'cardSuNoPin' && !!(this._fcSu && this._fcSu.tillSetUp);
    const kept = (this.TILL_SCREENS.indexOf(s.screen) >= 0 && (s.screen !== 'amount' || s.flow === 'receive' || s.flow === 'tillTip' || suLimit))
      || (s.screen === 'switchMint' && !!s.tillList) || (s.screen === 'tillTips' && !!this._tillTipsFlow);
    /* And the price a payer's tap asks the till to agree to (26d-tap.js `tapPriceOffered`, PRICE CONFIRM): thrown out, an
     * offline payment in dollars to a till in sats never went (red team 2026-11-22, POS-H12). */
    // (a cashier's as well, for a card from another of its code's mints, the keeper 2026-12-04; and CURRENCY when a dual-currency card asks PAY FROM WHICH?)
    if (!kept && s.screen !== 'fcXmConfirm' && s.screen !== 'fcOuConfirm' && s.screen !== 'priceConfirm' && !(s.screen === 'currency' && s.currencyFlow === 'card')) {
      console.log('[foxy] till: ' + s.screen + ' is not a screen the till has; back to its SET AMOUNT');
      this.setState(this.homeState());
      return;
    }
    // a tip on the receive screen, and the keeper's PAID passing it on (26p-till-tips.js)
    if (this.tillTipSync) this.tillTipSync(prevState);
    // a code that ran out in the middle of a payment: out of the till once it is over (`tillTick`)
    if (cashier && this._tillRunOut && !this._tillLeaving && !this.tillMidPayment()) this.tillRunOutGo();
    // (only on the till's own money: a row of this phone's own is never said to have gone to the keeper, POS-C4)
    if (cashier && s.screen === 'paid' && !s.paidPlace && !s.payOut && !this.tillPaidNotTill(s.paidHash)) {
      this.setState({ paidPlace: { label: 'SENT TO', to: 'THE KEEPER' } });
    }
  }

  /* Whether the history row `hash` is there and is this phone's own, not the till's (the wallet's `tillRowOf`). */
  tillPaidNotTill(hash) {
    const W = window.FoxyWallet;
    const row = hash && W && W.tillRowOf ? W.tillRowOf(String(hash)) : null;
    return !!row && !row.till && !row.forKeeper;
  }

  /* A cashier's till raises PAID for the till's money alone. The cashier's own money arriving in the shift (a friend's
   * payment, an invoice of theirs swept in) raised PAYMENT RECEIVED, SENT TO: THE KEEPER over the till, and the customer
   * was handed the goods for it (red team 2026-11-22, POS-C4). Such an arrival waits for the end of the shift
   * (`tillHeldLetGo`). `ev` is a payment as `announcePayment` is asked it, or a history row. */
  /* And a keeper's till, whose sales are this phone's own money too: with a sale's QR up (`tillQrUp`), a payment by a way no till takes
   * (`tillOwnWay`: its Ecash ID, on chain, a lost card's take-back, its own money moving between mints) raised PAYMENT RECEIVED over the
   * QR, and was read as the sale (neon audit FOXY-HIGH-15). Held the same way, for the end of the till. */
  tillHoldsPaid(ev) {
    if (!ev || (ev.dir || 'in') !== 'in') return false;
    const role = this.tillRole();
    const W = window.FoxyWallet;
    const hash = String(ev.hash || ev.tokenHash || '');
    const row = hash && W && W.tillRowOf ? W.tillRowOf(hash) : null;
    if (role === 'keeper') {
      if (!this.tillQrUp()) return false;
      if (!ev.till && !(row && row.till) && this.tillOwnWay(ev, row)) return true;
      /* And any other arrival that is not the sale's own (B4-H11): an earlier request or invoice of this keeper paid now, or a
       * cashier's delivery, raised PAYMENT RECEIVED over the sale's code, and a keeper who read only the green screen took it for
       * the sale. Held while the code is up (`tillSaleOwn`), and said once it is down (`tillQrHeldLetGo`). */
      return !this.tillSaleOwn(ev, hash);
    }
    if (role !== 'cashier') return false;
    // the cashier's own money, arriving in the shift: held for its end (POS-C4)
    if (!(ev.till || ev.forKeeper || (row && (row.till || row.forKeeper)))) return true;
    /* The till's money, the keeper's: with the sale's code up, only the sale's own is said over it (B4-H11 at a cashier's till,
     * VERIFY-E H12): a payment to an earlier sale's request raised PAYMENT RECEIVED over this sale's code. Held while it is up. */
    if (!this.tillQrUp()) return false;
    return !this.tillSaleOwn(ev, hash);
  }

  // a sale's QR on the till's receive screen
  tillQrUp() {
    const s = this.state || {};
    return !!s.till && s.screen === 'confirm';
  }

  /* An arrival by a way no till takes (16-history-lists.js `ownWay`), from the payment, or the history row of it (`row`, the wallet's
   * `tillRowOf`, which has the Ecash ID's mark once the wallet has written it). */
  tillOwnWay(ev, row) {
    const hash = String(ev.hash || ev.tokenHash || '');
    return !!ev.cid || !!(row && row.cid) || ev.network === 'ON-CHAIN' || /^onchain-/.test(hash) || !!ev.lost || !!ev.leg;
  }

  /* Whether an arrival is the sale's own, on a keeper's till with the sale's code up (B4-H11): the Lightning invoice on screen
   * (`invoiceHash`), a payment to a Cashu request on screen (its row `req-<id>`, `tillSaleReqIds`), or what the keeper did on
   * this screen (`force`: a token they scanned, their tap's payment carried home), never one said again (`again`). */
  tillSaleOwn(ev, hash) {
    const s = this.state || {};
    const h = String(hash || '');
    if (ev && ev.force && !ev.again) return true;
    if (h && s.invoiceHash && h === String(s.invoiceHash)) return true;
    // a card's payment of this sale, named as the card signed (`tillSaleCard`): of this sale only, never one signed for an earlier one (re-review N3)
    const sale = this.tillSaleKey();
    if (h && (this._tillCardPaid || []).some((x) => x && x.hash === h && x.sale === sale)) return true;
    // (a keeper's rows are `req-<id>`, a cashier's `till-<id>`, 08d-till.js `tillTake`)
    const req = /^(?:req|till)-(.+)$/.exec(h);
    return !!req && this.tillSaleReqIds().indexOf(req[1]) >= 0;
  }

  /* A card's payment at this till, named as the card signed for the request on screen (26f-flashcard.js `fcPayRun`): the sale's own, so
   * its PAYMENT RECEIVED is never held as another's (review of b32/cashier-card); one held already is said now. */
  tillSaleCard(hash) {
    const h = String(hash || '');
    if (!h || !this.state || !this.state.till) return;
    /* with the sale it was signed for, as each request is (`tillReqStamp`): sale 1's payment found late, while sale 2's code is up, is never
     * sale 2's own, and its PAYMENT RECEIVED waits (re-review of b32/cashier-card, N3) */
    this._tillCardPaid = (this._tillCardPaid || []).filter((x) => x && x.hash !== h).concat([{ hash: h, sale: this.tillSaleKey() }]).slice(-8);
    const held = this._tillHeldQr || [];
    const mine = held.filter((q) => q && String(q.hash || '') === h);
    if (!mine.length) return;
    this._tillHeldQr = held.filter((q) => !(q && String(q.hash || '') === h));
    this._paidQueue = (this._paidQueue || []).concat(mine);
    if (this.nextPaidScreen) this.nextPaidScreen();
  }

  /* The ids of every Cashu request made for the sale whose code is up: those on the receive screen now (12-receive.js `railRequest`,
   * `_creqs`), and those made for it before (`_tillSale`). `_creqs` is emptied and made again as the app comes back from the background
   * (`inboxWake`), and a payer who scanned before the trip was taken for someone else's, and the sale left looking unpaid (review of
   * b30/card-pin-till, L3). */
  tillSaleReqIds() {
    const W = window.FoxyWallet;
    const all = this._creqs || {};
    const ids = [];
    // (only this sale's, as each was made: `tillReqStamp`)
    const key = this.tillSaleKey();
    Object.keys(all).forEach((k) => {
      const text = all[k] && all[k].sale === key && all[k].text;
      if (!text || !W || !W.decodeRequest) return;
      let r = null;
      try { r = W.decodeRequest(String(text)); } catch (e) { r = null; }
      if (r && r.id) ids.push(String(r.id));
    });
    const kept = (this._tillSale && this._tillSale.key === this.tillSaleKey()) ? this._tillSale.ids : [];
    return ids.concat(kept.filter((id) => ids.indexOf(id) < 0));
  }

  // which sale the code up is for: its count (a new one at each sale's end, `syncTill`), and its amount and unit as typed (a new amount, or a tip on it, is a new sale)
  tillSaleKey() {
    const s = this.state || {};
    return String(Number(this._tillSaleN) || 0) + '|' + String(s.amount || '') + '|' + String(s.unit || '');
  }

  /* The sale a request is made for, kept with it in `_creqs` (12-receive.js `railRequest`, `tapOnlyRequest`, `tillTwinRequest`): '' outside
   * the till. One kept for another sale is not handed out again (`tillReqStale`), and is never this sale's (`tillSaleReqIds`). */
  tillReqStamp() {
    return this.state && this.state.till ? this.tillSaleKey() : '';
  }
  tillReqStale(have) {
    return !!(this.state && this.state.till && have && have.text && have.sale !== this.tillSaleKey());
  }

  /* The requests made for the sale whose code is up, noted as they are on screen and as `_creqs` is emptied (12-receive.js `inboxWake`),
   * and forgotten as the code goes down or another sale's comes up (`syncTill`). */
  tillSaleNote() {
    if (!this.tillQrUp() || !this.tillRole()) return;
    const key = this.tillSaleKey();
    if (!this._tillSale || this._tillSale.key !== key) this._tillSale = { key, ids: [] };
    const t = this._tillSale;
    this.tillSaleReqIds().forEach((id) => { if (t.ids.indexOf(id) < 0) t.ids.push(id); });
  }

  /* A payment to a request of this keeper's that is not on the sale's screen, with the sale's code up (12-receive.js
   * `requestPaidHere`, B4-H11): it is taken, and the sale's code stays up; its PAYMENT RECEIVED waits (`tillHoldsPaid`). */
  tillForeignRequest(ev) {
    if (!this.tillRole() || !this.tillQrUp() || !ev || !ev.id) return false;
    return this.tillSaleReqIds().indexOf(String(ev.id)) < 0;
  }

  tillHoldPaid(ev) {
    // (not the sale's own, by no way of the phone's own: held only while the sale's code is up, B4-H11)
    const row0 = window.FoxyWallet && window.FoxyWallet.tillRowOf ? window.FoxyWallet.tillRowOf(String(ev.hash || ev.tokenHash || '')) : null;
    // (and at a cashier's till the till's own money, not the sale's: B4-H11 there too)
    const qrOnly = this.tillRole() === 'keeper' ? !(!ev.till && !(row0 && row0.till) && this.tillOwnWay(ev, row0))
      : !!(ev.till || ev.forKeeper || (row0 && (row0.till || row0.forKeeper)));
    const held = qrOnly ? (this._tillHeldQr = this._tillHeldQr || []) : (this._tillHeldPaid = this._tillHeldPaid || []);
    const hash = String(ev.hash || ev.tokenHash || '');
    if (hash) {
      this._seenTx = this._seenTx || {};
      this._seenTx[hash] = true;
      this._paidQueue = (this._paidQueue || []).filter((q) => !q || String(q.hash || '') !== hash);
      if (held.some((q) => String(q.hash || '') === hash)) return;
    }
    console.log(qrOnly ? '[foxy] till: a payment that is not the sale’s arrived with its code up; its confirmation waits for the code to go'
      : '[foxy] till: a payment of this phone’s own arrived in the shift; its confirmation waits for the end of it');
    held.push(Object.assign({}, ev, { dir: 'in', hash: hash, party: ev.to || ev.party || '', ev: Object.assign({}, ev.ev || ev) }));
  }

  // out of the till: what was held is said, oldest first, as the history pass says what arrived (`nextPaidScreen`)
  tillHeldLetGo() {
    const held = (this._tillHeldQr || []).concat(this._tillHeldPaid || []);
    this._tillHeldPaid = [];
    this._tillHeldQr = [];
    if (!held.length) return;
    this._paidQueue = (this._paidQueue || []).concat(held);
    if (this.nextPaidScreen) this.nextPaidScreen();
  }

  // the sale's code down (paid, or left): what was held only while it was up is said now, in turn (`nextPaidScreen`, B4-H11)
  tillQrHeldLetGo() {
    const held = this._tillHeldQr || [];
    if (!held.length || this.tillQrUp()) return;
    this._tillHeldQr = [];
    this._paidQueue = (this._paidQueue || []).concat(held);
    if (this.nextPaidScreen) this.nextPaidScreen();
  }

  /* A till row's word of its sale (08d-till.js `tillSaleMarks`): a payment that is no sale, which the keeper gives back;
   * or one in the other unit, what it was counted as in the sale's. '' for an ordinary sale. */
  tillSaleRowText(t) {
    if (!t) return '';
    if (t.tillNotSale) return this.tillRole && this.tillRole() === 'keeper' ? 'not a sale, give it back' : 'not a sale';
    if ((t.tillFor === 'usd' || t.tillFor === 'sat') && Number(t.tillRate) > 0) {
      return 'counted as ' + this.unitFigure(Number(t.tillValue) || 0, t.tillFor);
    }
    return '';
  }

  /* The same words on the keeper's own HISTORY, out of the till (26-render-history-and-contacts.js): a sale's tip beside it,
   * and a payment that is no sale, to give back. They were said only in the till's own HISTORY, so a keeper looking back after
   * it closed saw neither (red team 2026-11-22, POS-H11). Its own rows only, never a cashier's held for the keeper. */
  tillRowWords(t) {
    if (!t || !t.till || t.forKeeper) return '';
    const sale = t.tillNotSale ? 'not a sale, give it back' : this.tillSaleRowText(t);
    return [sale, this.tillTipRowText ? this.tillTipRowText(t) : ''].filter(Boolean).join(' \u00b7 ');
  }

  /* HISTORY in the till: this session's money in, and nothing else. Rows from `since` on, received only; a cashier's only
   * the till's own (`till`), each saying whether it has reached the keeper yet. No running balance, no books, no tabs and
   * no filters, and a row opens nothing: its detail screen has COPY TOKEN, SHOW QR and REDEEM on it. Returns every key
   * `renderHistory` does, so the screen is the same screen. */
  /** @param {RenderContext} c */
  tillHistory(c) {
    const { s, sc } = c;
    const t0 = Number(s.till && s.till.since) || 0;
    const cashier = this.tillRole() === 'cashier';
    const ok = 'var(--ok)', amber = 'var(--btc-ink)';
    /* A till at more than one mint: a row taken at a mint other than the default says which, after its time, since that
     * money stays at the mint it was taken at. */
    const strip = (u) => String(u || '').replace(/^https?:\/\//, '').replace(/\/+$/, '');
    const tillMints = this.tillMintsNow ? this.tillMintsNow() : [];
    const where = (t) => (tillMints.length > 1 && t.mint && strip(t.mint) !== strip(tillMints[0]) ? ' \u00b7 ' + this.mintNameOf(t.mint) : '');
    /* A share of a bill this phone is splitting, paid while the till is open: the phone owner's, not the shop's (red team
     * 2026-11-22, SPL-H10). By the split's own rows, and by the words its invoices are made with. */
    let spHashes = new Set();
    try {
      const sp = window.FoxyWallet && window.FoxyWallet.splitPending ? window.FoxyWallet.splitPending() : null;
      spHashes = new Set(((sp && sp.rows) || []).map((r) => String((r && r.hash) || '')).filter(Boolean));
    } catch (e) { spHashes = new Set(); }
    const splitShare = (t) => spHashes.has(String(t.hash || '')) || /^Split \d+ of \d+$/.test(String(t.memo || ''));
    const W = window.FoxyWallet;
    const now = new Date();
    const cashierGroups = (cashier && W && typeof W.tillSession === 'function')
      ? (() => {
          const sess = W.tillSession() || [];
          if (!sess.length) return [];
          const mapped = sess.map((e) => {
            const d = this.txWhen ? this.txWhen(e) : new Date(Number(e.atMs) || (Number(e.at) || 0) * 1000 || Date.now());
            return Object.assign({}, e, {
              name: (this.txWho ? this.txWho(e) : 'Received'),
              quick: (W.paymentWords && W.paymentWords(e, {})) || '',
              whoPlain: this.txWhoPlain ? this.txWhoPlain(e, {}) : true,
              atMs: Number(e.atMs) || d.getTime(),
              time: this.txLabel ? this.txLabel(d, now) : '',
              unit: e.unit && e.unit !== 'sat' ? e.unit : '',
            });
          });
          return [{ label: 'TODAY', items: mapped }];
        })()
      : null;
    const srcGroups = s.fresh ? [] : (cashierGroups !== null ? cashierGroups : (s.history || []));
    const groups = srcGroups.map((g) => ({
      label: g.label,
      /* (and on the keeper's, a tip passed on, "Tip to <name>", out: 26p-till-tips.js) */
      items: (g.items || []).filter((t) => t && (t.dir === 'in' || (!cashier && t.dir === 'out' && !!t.tillTipTo)) && !t.split && !t.changeRow
        && t.invoice !== 'waiting' && t.invoice !== 'expired'
        /* (and on the keeper's, not its own money that came by other ways while the till was open: a payment to its Ecash ID,
         * on chain, a lost card's take-back, its own money moving between mints. They showed at the counter, red team
         * 2026-11-22, POS-M5) */
        && (Number(t.atMs) || 0) >= t0 && (cashier ? t.till : !t.ownWay && !splitShare(t) && t.memo !== 'from card')).map((t) => {
        const tipOut = t.dir === 'out';
        // (a cashier's row not sent within the week after its code ended stays here, locked to the keeper: `tillStranded`)
        const waiting = cashier ? !t.tillConfirmed && !t.tillSent && !t.tillStranded : !!t.pending && !tipOut;
        // and, not sent and held here for the keeper, amber as a row still waiting is, not green as one done (POS-M5)
        const held = cashier && !t.tillConfirmed && !t.tillSent && !!t.tillStranded;
        // a sale's tip, said beside where it stands (`tillTipRowText`); and a payment that is no sale, or paid in the other unit
        const tipWords = [this.tillSaleRowText(t), this.tillTipRowText ? this.tillTipRowText(t) : ''].filter(Boolean).join(' · ');
        const rail = cashier ? (t.tillConfirmed ? 'RECEIVED' : t.tillSent ? 'SENT TO KEEPER' : t.tillStranded ? 'NOT SENT · KEPT FOR THE KEEPER' : 'SENDING…') : (t.pending && !tipOut ? 'Pending' : '');
        const mintText = tillMints.length > 1 && t.mint ? this.mintNameOf(t.mint) : '';
        if (tipOut) {
          return {
            name: 'Tip to ' + t.tillTipTo, initial: String(t.tillTipTo || 'T').slice(0, 1).toUpperCase(),
            cardBg: 'var(--surface)', cardEdge: '1.5px', cardSpin: 'none', tileBg: 'rgba(var(--ink-rgb),.35)', stroke: 'rgba(var(--ink-rgb),.35)',
            amtColor: 'rgba(var(--ink-rgb),.7)',
            amtText: '−' + (t.unit ? this.unitMoney(t.amount, t.unit) : this.money(this.txTotalOut(t), this.txFiat(t, this.txTotalOut(t))).main),
            amtSub: t.unit ? this.unitLabel(t.unit) + ' ecash' : this.money(this.txTotalOut(t), this.txFiat(t, this.txTotalOut(t))).sub,
            balText: '', mintText: mintText, line2: t.time, line3: '', line2Color: 'rgba(var(--ink-rgb),.45)', line2Weight: '500',
            line3Color: 'rgba(var(--ink-rgb),.45)', line3Weight: '500', open: () => {},
          };
        }
        return {
          // the name its HISTORY card gives it (`rowTitle`): the note, else its QUICK CODE, else the name
          /* (a till's own row, which says only "till" by its memo, is one of those: `txWhoPlain`, red team 2026-11-22, POS-M10) */
          name: this.rowTitle(t) || 'Received',
          initial: String(this.rowTitle(t) || 'R').slice(0, 1).toUpperCase(),
          cardBg: 'var(--surface)', cardEdge: '1.5px', cardSpin: 'none',
          tileBg: waiting || held ? amber : ok,
          stroke: waiting || held ? amber : 'rgba(var(--ok-rgb),.7)',
          amtColor: 'var(--ok-ink)',
          amtText: '+' + (t.unit ? this.unitMoney(t.amount, t.unit)
            : this.money(this.txTotalOut(t), this.txFiat(t, this.txTotalOut(t))).main),
          amtSub: t.unit ? this.unitLabel(t.unit) + ' ecash' : this.money(this.txTotalOut(t), this.txFiat(t, this.txTotalOut(t))).sub,
          balText: '', mintText: mintText,
          line2: rail || (t.time + where(t) + (tipWords ? ' · ' + tipWords : '')),
          line3: rail ? t.time + where(t) + (tipWords ? ' · ' + tipWords : '') : '',
          line2Color: rail ? (waiting || held ? amber : 'rgba(var(--ink-rgb),.5)') : 'rgba(var(--ink-rgb),.45)',
          line2Weight: rail ? '600' : '500',
          // (HISTORY's third line, which a till's list words as it always did)
          line3Color: 'rgba(var(--ink-rgb),.45)', line3Weight: '500',
          open: () => {},
        };
      }),
    })).filter((g) => g.items.length);
    const none = () => {};
    return {
      historyEmptySub: 'Payments taken in this session show up here.',
      isHistory: sc === 'history',
      histTitle: 'THIS SESSION',
      // a session is the till's own, at every mint it takes: no chevron to another mint's (26-render-history-and-contacts.js)
      histMintPick: false,
      histTitlePlain: true,
      histMintGo: none,
      histClearVis: 'hidden',
      historyMint: (window.FoxyWallet && window.FoxyWallet.mintHost && window.FoxyWallet.mintHost()) || 'MINT',
      goSwitchFromHistory: none,
      histScrollRef: this._refHist || (this._refHist = (el) => this.histRef(el)),
      goHistory: () => this.go('history'),
      historyGroups: groups,
      histPendingShown: false,
      histPendingSub: '',
      histPendingGo: none,
      histGuestBannerShown: false,
      histGuestBanner: '',
      historyEmpty: groups.length === 0,
      histAuditShown: false,
      histAuditTop: false,
      histAuditEnd: false,
      histAuditTitle: '',
      histAuditBody: '',
      histAuditAction: false,
      histAuditCta: '',
      histAuditGo: none,
      histAuditInk: 'var(--btc-ink)',
      histAuditEdge: 'rgba(var(--ink-rgb),.12)',
    };
  }
