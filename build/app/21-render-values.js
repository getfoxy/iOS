
  /* ---- the render ------------------------------------------------------------
   *
   * The renderer (build/foxy-render.js) calls renderVals() on every render and
   * hands what it returns to the template: every {{ binding }} in
   * build/markup.html is a key of it. renderValsBase() gathers them from one
   * function per screen, in parts 22 to 28, and splitVals() in part 20;
   * renderVals() adds the home menu on top. renderContext() is what more than
   * one of those functions reads.
   *
   * tests/render-snapshots.js renders every screen, card and dialog and compares
   * the markup with what it was. */

  /** @typedef {ReturnType<Component["renderContext"]>} RenderContext */

  renderVals() {
    /* One render: what it works out once is kept for the rest of it and for nothing after (`histAudit`, PERF-APP-08):
     * let go when the render ends, so a call from outside one (a handler, a timer) walks the books afresh. */
    this._renderPass = {};
    const v = /** @type {ReturnType<Component["renderValsBase"]> & {
      clearHistory: () => void, clearContacts: () => void, open0: boolean, rot0: string,
      toggleMenu: () => void, cidHomeGo: () => void, homeCardGo: () => void, homeCardLabel: string, homeButtons: object[], menuItems: object[], menuTiles: object[], menuAlert: string,
      mintHostLabel: string, qrSrc: string, tapDiscW: string, tapDiscBoxW: string, pageHash: string, storeLine: string, homeButtonsTwo: object[],
      menuRingInk: string, menuRingInk2: string, menuRing: string,
      histRingInk: string, histRingInk2: string, histRing: string,
    }} */ (this.renderValsBase());
    /* Home's four buttons, icons only: SPLIT, CONTACTS, HISTORY, SETTINGS. SETTINGS
     * lays its own four, labelled, over the same places: RESTORE, BACKUP, the
     * PIN and CLOSE. Switching mints is the balance pill's,
     * and history's. */
    const MENU_ICON = {
      dollars: 'M12 3v18M16.6 7.6c-.8-1.4-2.5-2.1-4.6-2.1-2.5 0-4.2 1.2-4.2 3.1 0 4.6 9.2 2.1 9.2 6.7 0 2-1.9 3.2-4.7 3.2-2.3 0-4.1-.8-4.9-2.3',
      history: 'M12 7v5l3.5 2M12 3.5a8.5 8.5 0 1 0 8.5 8.5A8.5 8.5 0 0 0 12 3.5Z',
      hide: 'm3.5 3.5 17 17M10.6 6.2A9.4 9.4 0 0 1 12 6c5 0 8.5 6 8.5 6a15 15 0 0 1-2.2 3M6.3 8A15.4 15.4 0 0 0 3.5 12s3.5 6 8.5 6a9 9 0 0 0 3.2-.6',
      contacts: 'M15.5 20v-1.6a3.4 3.4 0 0 0-3.4-3.4H7.4A3.4 3.4 0 0 0 4 18.4V20M9.75 11.5a3.75 3.75 0 1 0 0-7.5 3.75 3.75 0 0 0 0 7.5M20 20v-1.6a3.4 3.4 0 0 0-2.6-3.3M15.4 4.2a3.4 3.4 0 0 1 0 6.6',
      split: 'M10.4 3.2H5.6v17.6l2-1.3 2 1.3 .8-.5M13.6 3.2h4.8v17.6l-2-1.3-2 1.3-.8-.5M12 2.2v3.2m0 2.4v3.2m0 2.4v3.2m0 2.4v1.4',
      support: 'M12 20.4S3.6 15.3 3.6 9.5A4.2 4.2 0 0 1 12 7.4a4.2 4.2 0 0 1 8.4 2.1c0 5.8-8.4 10.9-8.4 10.9z',
      backup: 'M12 3.5 4.8 6.6v5.1c0 4.4 3.1 7.8 7.2 8.8 4.1-1 7.2-4.4 7.2-8.8V6.6zM9 12l2.2 2.2L15.4 10',
      transfer: 'M4 8.5h13m0 0-3.4-3.4M17 8.5l-3.4 3.4M20 15.5H7m0 0 3.4-3.4M7 15.5l3.4 3.4',
      restore: 'M3.5 12a8.5 8.5 0 1 0 2.6-6.1M3.4 4.6v4.2h4.2M12 7.6V12l3 1.8',
      lock: 'M6.4 10.4V7.6a5.6 5.6 0 0 1 11.2 0v2.8M5.2 10.4h13.6a1.4 1.4 0 0 1 1.4 1.4v7.4a1.4 1.4 0 0 1-1.4 1.4H5.2a1.4 1.4 0 0 1-1.4-1.4v-7.4a1.4 1.4 0 0 1 1.4-1.4Z',
      settings: 'M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4ZM19.2 13.4l1.8 1.4-1.9 3.3-2.1-.8a7.3 7.3 0 0 1-2 1.2l-.3 2.2h-3.8l-.3-2.2a7.3 7.3 0 0 1-2-1.2l-2.1.8-1.9-3.3 1.8-1.4a7.3 7.3 0 0 1 0-2.8L3.6 9.2l1.9-3.3 2.1.8a7.3 7.3 0 0 1 2-1.2l.3-2.2h3.8l.3 2.2a7.3 7.3 0 0 1 2 1.2l2.1-.8 1.9 3.3-1.8 1.4a7.3 7.3 0 0 1 0 2.8Z',
      close: 'M6 6l12 12M18 6L6 18',
      // a bin, as on a mint's or a card's tile in edit mode (DELETE ALL DATA)
      bin: 'M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3',
      bars: 'M4 7h16M4 12h16M4 17h16',
      // a QR code: three finder squares and a few dots (MY ECASH ID)
      qr: 'M3.5 3.5h7v7h-7zM13.5 3.5h7v7h-7zM3.5 13.5h7v7h-7zM13.5 13.5h3v3h-3zM20.5 13.5v3M17.5 20.5h3M13.5 20.5h1',
      // a face in a frame: the corners of a viewfinder, two eyes and a smile
      faceid: 'M4 8.5v-3a1.5 1.5 0 0 1 1.5-1.5h3M15.5 4h3A1.5 1.5 0 0 1 20 5.5v3'
        + 'M20 15.5v3a1.5 1.5 0 0 1-1.5 1.5h-3M8.5 20h-3A1.5 1.5 0 0 1 4 18.5v-3'
        + 'M9 9.8v1.6M15 9.8v1.6M9.2 14.8a3.6 3.6 0 0 0 5.6 0',
      switch: 'M7.5 4.5 4 8l3.5 3.5M4 8h12.5a3.5 3.5 0 0 1 0 7H15M16.5 19.5 20 16l-3.5-3.5',
      scan: 'M3.5 8.5v-3a2 2 0 0 1 2-2h3M15.5 3.5h3a2 2 0 0 1 2 2v3M20.5 15.5v3a2 2 0 0 1-2 2h-3M8.5 20.5h-3a2 2 0 0 1-2-2v-3M3.5 12h17',
      paste: 'M9 4.5h6M8.2 6.5H6.4A1.9 1.9 0 0 0 4.5 8.4v10.2a1.9 1.9 0 0 0 1.9 1.9h11.2a1.9 1.9 0 0 0 1.9-1.9V8.4a1.9 1.9 0 0 0-1.9-1.9h-1.8M8.6 3.5h6.8v3H8.6z',
      // the contactless mark: three arcs from a point off the left edge
      tap: 'M7.75 9A3.5 3.5 0 0 1 7.75 15M9.25 6.4A6.5 6.5 0 0 1 9.25 17.6M10.75 3.8A9.5 9.5 0 0 1 10.75 20.2',
      // a warning triangle with a bar and a dot
      errors: 'M12 4.2 3.2 19.2h17.6L12 4.2zM12 10v4M12 16.6v.6',
      // lines on a page, the last one short
      logs: 'M6 3.5h9l3.5 3.5v13.5H6zM15 3.5V7h3.5M9 11.5h6M9 14.5h6M9 17.5h3',
      // a payment card: its outline, the stripe across it, a short line of print
      card: 'M4.6 5.5h14.8a2.1 2.1 0 0 1 2.1 2.1v8.8a2.1 2.1 0 0 1-2.1 2.1H4.6a2.1 2.1 0 0 1-2.1-2.1V7.6a2.1 2.1 0 0 1 2.1-2.1ZM2.5 10h19M6 15h4',
      // the card, its lower right corner given to an arrow coming round: a lost card's money brought back
      cardBack: 'M11 18.5H4.6a2.1 2.1 0 0 1-2.1-2.1V7.6a2.1 2.1 0 0 1 2.1-2.1h14.8a2.1 2.1 0 0 1 2.1 2.1V11M2.5 10h19M6 15h3'
        + 'M14 17a3.5 3.5 0 1 0 1-2.5M14.6 12.6v1.9h1.9',
      // two arrows, one each way: one balance into the other
      swap: 'M4 8h13m0 0-3.5-3.5M17 8l-3.5 3.5M20 16H7m0 0 3.5-3.5M7 16l3.5 3.5',
      // home's RECEIVE and SEND arrows, so the rows that set them read as theirs
      receive: 'M12 3.5v11m0 0-4.2-4.2M12 14.5l4.2-4.2M4.5 19.5h15',
      send: 'M12 20.5v-11m0 0-4.2 4.2M12 9.5l4.2 4.2M4.5 4.5h15',
      // three coins of different sizes: the pieces themselves, not a wallet (BLUETOOTH TAP)
      /* a till: the receipt stub on top, the register's sloped body, and its cash drawer pulled a little out under it, with
       * its handle (POINT OF SALE; the keeper, 2026-12-04) */
      till: 'M9.5 7V3.5h5V7M5.5 7h13l1.5 5H4ZM3 15.5h18v3.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 19ZM10.5 18h3',
      change: 'M8.5 7.5a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM15.5 4.5a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6zM16.5 14a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
      // a building with columns under a roof: a mint (the menu's MINTS)
      mint: 'M3.5 9 12 4l8.5 5M5.5 9.5v7.5M9.8 9.5v7.5M14.2 9.5v7.5M18.5 9.5v7.5M3.5 20h17',
      // a speech bubble with a question mark in it: ASK FOXY, the help chat (26x-help-chat.js)
      // a bell: SOMETHING NEW (26x-something-new.js)
      bell: 'M6 16.5V11a6 6 0 0 1 12 0v5.5l1.6 2H4.4zM10 20.5a2 2 0 0 0 4 0',
      chat: 'M5 4.5h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-8.5L6 21v-3.5H5a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2ZM9.8 9.3a2.2 2.2 0 1 1 3 2c-.5.2-.8.6-.8 1.1v.4M12 15.2h.01',
      // a head over a pair of shoulders: a person's own profile (MY ECASH ID, and home's round button at the top left)
      profile: 'M12 12.2a4.1 4.1 0 1 0 0-8.2 4.1 4.1 0 0 0 0 8.2ZM4.5 20.5c0-3.9 3.4-6.4 7.5-6.4s7.5 2.5 7.5 6.4',
      globe: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20ZM2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10Z',
    };
    /* A row that opens something: the drawer shuts, and the screen it opens goes back to the menu when it is left
     * (01-ui-basics.js, `menuReturnArm`). What the row starts may be an answer and not a screen (a PIN pad, the phone's own
     * words): `fn` hands back its promise, and the menu opens again when that is over. */
    const shut = (fn) => () => {
      this.menuReturnArm();
      const r = fn ? fn() : null;
      if (r && typeof r.then === 'function') {
        this.menuReturnWaits();
        r.then(() => this.menuReturnSettle(), () => this.menuReturnSettle());
        return;
      }
      // a toast, or nothing at all: nothing to come back from
      setTimeout(() => this.menuReturnCheck(), 0);
    };
    // a row that only changes something on home: the drawer shuts, and there is nothing to come back from
    const shutOnly = (fn) => () => { this.setState({ open0: false, menuReturn: null }); if (fn) fn(); };
    v.clearHistory = () => this.askClear('history');
    v.clearContacts = () => this.askClear('contacts');
    v.open0 = !!this.state.open0;
    v.rot0 = this.state.open0 ? 'rotate(90deg)' : 'rotate(0deg)';
    // opened or shut by hand: nothing is waiting to open it again
    v.toggleMenu = () => this.setState(p => ({ open0: !p.open0, menuReturn: null }));
    /* Home's round button at the top left, the menu button's twin: MY ECASH ID (26o-cashu-id.js, `cidShow`), the same
     * screen as the menu's row. Opened from home, not the menu, so nothing is armed: DONE goes back to home. */
    v.cidHomeGo = () => this.cidShow();
    /* The round card button on the money card's right, across from the ? on its left (the keeper, 2026-12-11): what the menu's CARD opens
     * (`cardButton`: MY CARDS where this phone owns a card, else the card's screen). From home, so nothing is armed. */
    v.homeCardGo = () => this.cardButton();
    v.homeCardLabel = 'Card';
    /* SCAN and PASTE are the two ways money arrives at a phone, so they are on
     * home rather than a screen in. PASTE reads the clipboard through the
     * phone, which asks iOS's "Allow Paste" each time (`pickPaste`).
     *
     * There is no TAP here. There was, for a day, when the
     * payer was the phone on the air and a button was the only honest way to
     * say so — pressing it was the arming.
     *
     * The roles are the other way round now (TapLink.swift): the merchant's
     * phone advertises when they press TAP, and this one simply listens from
     * home and from SEND. Listening emits nothing, needs no permission from
     * the person holding the phone and has nothing to arm, so a button here
     * would do nothing but take up a third of the row. Holding this phone
     * against a merchant's still works; it just never needed asking for. */
    /* And CONTACT, third (the keeper, 2026-12-11): CONTACTS, as the menu's button opened it. It was CARD's place, and CARD is the
     * menu's now, where CONTACTS was (`menuTiles`). Before that it was SWAP's place at a mint with two balances; SWAP is the
     * menu's, under MINTS. */
    v.homeButtons = [
      // the fur turned around on SCAN; its icon and label are turned back
      { label: 'SCAN', path: MENU_ICON.scan, tap: v.goScan, spin: 'rotate(180deg)' },
      { label: 'PASTE', path: MENU_ICON.paste, tap: v.pickPaste },
      { label: 'CONTACT', path: MENU_ICON.contacts, tap: () => v.goContacts() },
    ].map(b => Object.assign({ spin: 'none', labelPx: this.homeButtonPx(b.label) }, b));
    // the same row at a mint with two balances, one pill or two
    const twoHere = this.twoUnitsOn();
    v.homeButtonsTwo = !twoHere ? [] : v.homeButtons.map(b => Object.assign({ dim: '1' }, b));
    /* The menu drawer, from the right: everything that is not RECEIVE, SEND,
     * SCAN, PASTE or MY ECASH ID's round button, in its sections (below). */
    /* A balance with no verified backup: the menu button and BACKUP glow red,
     * so the way to fix it is visible from home. */
    // a balance in either unit: dollars are lost with the words as surely as sats
    const unbacked = !!(window.FoxyWallet && window.FoxyWallet.backedUp
      && !window.FoxyWallet.backedUp() && ((this.state.balSats || 0) > 0 || (this.state.balUsdCents || 0) > 0));
    v.menuAlert = unbacked ? 'alertGlow 10.4s ease-in-out infinite' : 'none';
    /* A red ring turning on the menu button, and on BACKUP inside it: words
     * that hold money and have never been written down and checked. The glow
     * above says something; a ring that is going says it is not finished. */
    const RED = '#FF5C5C';
    const backupRing = {
      ringInk: unbacked ? RED : 'transparent',
      ringInk2: unbacked ? 'rgba(255,92,92,.28)' : 'transparent',
      ring: unbacked ? 'foxyRing 1.15s linear infinite' : 'none',
    };
    v.menuRingInk = backupRing.ringInk;
    v.menuRingInk2 = backupRing.ringInk2;
    v.menuRing = backupRing.ring;

    /* And an amber one on the history button for money that is out there and
     * not yet finished: a payment the mint is still broadcasting, ecash handed
     * over that nobody has redeemed, or a bill still being collected. Every one
     * of them is a row in history, which is where the ring points. */
    const W21 = window.FoxyWallet;
    /* Every one of these is asked of the wallet on every render, and a render
     * that throws takes the whole screen with it — so each is read as "a list
     * if it gave me one, otherwise none". A stand-in wallet in the tests
     * answers undefined, and so does a real one before it has connected. */
    const someOf = (fn) => { try { const r = fn && fn(); return (r && r.length) || 0; } catch (e) { return 0; } };
    const splitOpen = () => {
      try { const sp = W21 && W21.splitPending && W21.splitPending(); return !!(sp && !sp.done); }
      catch (e) { return false; }
    };
    /* And a card's payment taken while this phone was offline, until the mint has swapped it: received, and in the
     * balance, and nobody else can take it (the card signed it over to this phone), so amber and not red. */
    /* Tokens watched at THIS mint only: history lists one mint's rows (16-history-lists.js, `loadHistory`), and a ring that
     * turns for a token at another mint points at a list with nothing amber in it. A watch with no mint counts everywhere,
     * as a history row with none does. */
    const watchedHere = () => {
      const here = String((W21 && W21.mintUrl) || '').replace(/\/+$/, '');
      const list = (W21 && W21.watchedTokens && W21.watchedTokens()) || [];
      return list.filter(r => !r.mint || String(r.mint).replace(/\/+$/, '') === here);
    };
    const waiting = !!(W21 && (
      someOf(W21.onchainSending) || someOf(watchedHere) || splitOpen() || someOf(W21.cardKeptWaiting)
    ));
    /* Red, not amber, and it wins.
     *
     * Every other thing this ring turns for is money in Foxy's own hands that
     * needs time: a broadcast, a redeem, a bill being collected. Nobody can take
     * those away. A payment taken on trust while both phones were offline is the
     * one kind that somebody else can still make disappear, and it is counted in
     * the balance while they can. A person glancing at the home screen should be
     * able to tell those two apart without opening anything.
     *
     * It stops turning the moment the payment is swapped in, because that is the
     * moment the risk ends — the claim drops the row. */
    /* And ecash another phone has seen and refused without sending it back
     * (`atRisk`): in the balance, spendable, and somebody else's to redeem
     * until this phone has swapped it. The same ring, for the same reason. */
    const atRisk = someOf(W21 && W21.trustedWaiting) || someOf(W21 && W21.atRisk);
    const AMBER = '#F7931A';
    const RISK_RED = '#FF5C5C';
    /* And for the audit: red while the balance and the payments disagree,
     * and red too while change is waiting to be scanned or shown. The card is on
     * the history screen; this is what says to go and look. */
    /* (while a card's sheet is up, the books as they were last added up: the walk through every entry waits for the sheet to go,
     * every command to the card riding the thread it runs on) */
    const W0 = window.FoxyWallet;
    const sheet = !!(W0 && W0.cardSheetUp && W0.cardSheetUp()) && !!this._auditKept;
    const AU = sheet ? this._auditKept : (this.histAudit ? (this._auditKept = this.histAudit()) : { whole: false, off: 0, dueChange: 0, toShowCount: 0 });
    // and the dollars' own books, at a mint with two balances: each adds up in its own unit
    const AUusd = (twoHere && this.histAuditUsd) ? this.histAuditUsd() : { whole: false, off: 0 };
    /* Not at the first sign of it. The balance is read a moment before the
     * payment's row is — twelve seconds apart on an older phone after a tap
     * that fell back to a code — and for that long the two disagree about a payment
     * both are about to agree on. History is read again at once, and the ring
     * turns red only if they still disagree four seconds on. */
    if ((AU.whole && AU.off !== 0) || (AUusd.whole && AUusd.off !== 0)) {
      if (!this._offSince) {
        this._offSince = Date.now();
        clearTimeout(this._offT);
        this._offT = setTimeout(() => {
          if (this.loadHistory) this.loadHistory();
          this._offT = setTimeout(() => this.setState({ menuTick: (this.state.menuTick || 0) + 1 }), 2800);
        }, 1400);
      }
    } else {
      this._offSince = 0;
      clearTimeout(this._offT);
    }
    const short = !!this._offSince && Date.now() - this._offSince >= 4000;
    const changeTodo = AU.dueChange > 0 || AU.toShowCount > 0;
    v.histRingInk = (atRisk || short || changeTodo) ? RISK_RED : waiting ? AMBER : 'transparent';
    v.histRingInk2 = (atRisk || short || changeTodo) ? 'rgba(255,92,92,.28)'
      : waiting ? 'rgba(247,147,26,.28)' : 'transparent';
    v.histRing = (atRisk || waiting || short || changeTodo) ? 'foxyRing 1.5s linear infinite' : 'none';
    /* HISTORY, the first of the six buttons at the top of the menu, carries that ring; the menu button carries it too, where the backup's red ring is not
     * already turning on it, so it is seen from home. */
    if (!unbacked) {
      v.menuRingInk = v.histRingInk;
      v.menuRingInk2 = v.histRingInk2;
      v.menuRing = v.histRing;
    }
    /* The drawer, in this order (docs/ECASH-ID.md "The screens" has it too):
     *
     *   BACKUP ACCOUNT, at the very top and only while the wallet holds a balance and its words have not been checked
     *     (`unbacked`), with the backup's red ring
     *   six buttons, two by three (the keeper, 2026-12-04; `menuTiles`, drawn before the first row after BACKUP ACCOUNT,
     *     `tilesBefore`):  HISTORY | ASK FOXY,  CARD | ECASH ID,  POINT OF SALE | SPLIT BILL (CARD where CONTACTS was, the keeper
     *     2026-12-11: CONTACTS is home's CONTACT button now)
     *   MINTS:    SWITCH/ADD MINTS · TRANSFER MONEY (money at two mints or more) · and, at a mint with two balances, SWAP
     *             and CURRENCIES · OTHER MINTS (only while an answer is remembered)
     *   SECURITY: FACE ID LOCK · SET PIN (REMOVE PIN while a PIN is set) · HIDE BALANCE · BACKUP · RESTORE · RESTORE LOST CARD
     *             (keeper, 2026-11-22; HIDE BALANCE moved here from WALLET 2026-12-04)
     *   HELP:     FIND LOST MONEY (26zb-find-lost.js) · MY SUPPORT REPORTS (Build 33, 26x-report-problem.js, where a report can
     *             be built), with the count of Foxy's replies not yet opened
     *   SETTINGS: BLUETOOTH TAP · TEST LOGS · the beta rows (a beta build only; with reports on, TESTER CODE and PAIR CODE too, each
     *             with its code and when it is forgotten) · TERMS · PRIVACY POLICY · DELETE ALL DATA
     *   OFFLINE LIMITS: PER PERSON · TOTAL (only while the wallet has limits to show, `tillCapRows`)
     *
     * (TOOLS, which held POINT OF SALE and SPLIT A BILL, and the ASK FOXY row at the foot went when the buttons came; WALLET,
     * left with HIDE BALANCE alone, went next, HIDE BALANCE joining SECURITY after the two locks: like them it is about who
     * sees what on this screen.)
     *
     * Every section is shut until it is tapped open (keeper, 2026-11-15; `menuShut` remembers each one's state while Foxy is open,
     * `false` for one tapped open, and a section it does not name is shut). Each
     * heading after the first has the gap over it that the eye sees under MENU (`headTop`). CONTACTS is home's CONTACT button
     * (`homeButtons`), the full list, a contact opening its payment; SWAP is a row here, not home's. ECASH ID opens what home's
     * round button at the top left (`cidHomeGo`) opens, and CARD what home's CARD button opened: MY CARDS where this phone owns
     * a card (26u-my-cards.js, `cardButton`), else the card's screen, which asks for the card to be tapped (26f-flashcard.js,
     * `goFlashcard`); with no card yet, the same tap shows a new card's set-up. YOUR CHANGE is not a row any
     * more: the change screen (`goChange`) stays. BLUETOOTH TAP is a switch in SETTINGS (26d-tap.js, `tapAutoArms`).
     * A screen opened from a row goes back to the menu when it is left (01-ui-basics.js, `menuReturnArm`).
     * Rows inside a section are indented; a switch shows its state, so its label never has to. No balance is kept for a
     * receive or a send to start in: with two, each one asks (01-ui-basics.js, `walletNow`). */
    const W22 = window.FoxyWallet;
    const mintsWithMoney = (() => {
      try {
        const list = (W22 && W22.mints ? W22.mints() : []) || [];
        return list.filter(m => W22.balanceAt && W22.balanceAt(String((m && m.id) || m)) > 0).length;
      } catch (e) { return 0; }
    })();
    /* SEND ALL's row counts dollars too (outside audit #2, low): a phone holding only dollars had no SEND ALL, while SEND ALL
     * itself lists the dollar balance. TRANSFER MONEY still counts the sats it moves. */
    const anyMoney = mintsWithMoney > 0 || (() => {
      try {
        const list = (W22 && W22.mints ? W22.mints() : []) || [];
        return list.some(m => W22.balanceIn && W22.balanceIn(String((m && m.id) || m), 'usd') > 0);
      } catch (e) { return false; }
    })();
    // (a section is shut unless tapped open: `menuShut[key] === false`)
    const shutMap = this.state.menuShut || {};
    const shutNow = new Proxy(shutMap, { get: (o, k) => o[k] !== false });
    /* BLUETOOTH TAP reads OFF while a REJECT on Foxy's Bluetooth question stands, whatever `foxy.tap.auto` says: nothing
     * goes on the air by itself then (26d-tap.js `bluetoothRejected`). Switching it on is the person's yes, as TAP is
     * (`bluetoothYes`), and is the one way a payer, who has no TAP, can give it (red team 2026-11-20, M1). */
    const btHeld = !!(this.bluetoothRejected && this.bluetoothRejected());
    const tapAuto = this.tapAutoArms() && !btHeld;
    const faceOn = !!(W22 && W22.secureChoice && W22.secureChoice() === 'device');
    const inSection = (m) => Object.assign({ indent: '10px' }, m);
    const sw = (on) => ({ hasSwitch: true, swBg: on ? 'var(--acc)' : 'rgba(var(--ink-rgb),.22)', swX: on ? '18px' : '0px' });
    /* A section: its heading, which opens and closes it in place (the drawer stays), and its rows while it is open. A
     * heading's label and chevron are orange (the toast's amber), so what opens stands out from what acts. */
    const SECTION_INK = '#FFA24D';
    /* The gap over a heading is the gap the eye sees under MENU: the word sits about 8px up in its 44px row, then the
     * header's 6px and the list's 10px, so about 24px from the word to the first row, and 14px more than the list's 10px over
     * every later heading. The first heading (MINTS) has none: the six buttons are above it, BACKUP ACCOUNT or not. */
    /* A shut section's heading carries the ring of a row inside it (any row's that rings: HISTORY's is on its button now), red before amber,
     * so a ringing MENU button leads to the heading and the heading to the row: the section stays shut until it is tapped open,
     * and once open the ring is on the row again and not on the heading. */
    const ringOf = (rows) => {
      const ringing = rows.filter(r => r && r.ring && r.ring !== 'none');
      return ringing.filter(r => String(r.ringInk).toUpperCase() === RISK_RED)[0] || ringing[0] || null;
    };
    const section = (key, label, path, rows) => /** @type {any[]} */ ([Object.assign({ label, path, hasChev: true, section: key,
      labelInk: SECTION_INK, chevInk: SECTION_INK, headTop: '14px',
      chevRot: shutNow[key] ? 'rotate(0deg)' : 'rotate(90deg)',
      tap: () => this.setState(p => ({ menuShut: Object.assign({}, p.menuShut || {}, { [key]: (p.menuShut || {})[key] === false }) })) },
      (() => { const lit = shutNow[key] ? ringOf(rows) : null; return lit ? { ringInk: lit.ringInk, ringInk2: lit.ringInk2, ring: lit.ring } : {}; })(),
      // and a row's count (MY SUPPORT REPORTS' replies waiting), so the menu button's dot leads to the heading and on to the row
      (() => { const n = shutNow[key] ? rows.reduce((t, r) => t + (Number(r && r.badge) || 0), 0) : 0; return n > 0 ? { badge: String(n) } : {}; })())])
      .concat(shutNow[key] ? [] : rows.map(inSection));
    const backupTop = { label: 'BACKUP ACCOUNT', path: MENU_ICON.backup, tap: shut(() => this.showSeedOnPhone(false)),
      glow: 'alertGlow 10.4s ease-in-out infinite',
      ringInk: backupRing.ringInk, ringInk2: backupRing.ringInk2, ring: backupRing.ring };
    /* The six buttons at the top of the drawer (the keeper, 2026-12-04), two by three, in home's RECEIVE and SEND white fur
     * (build/markup.html `[data-menu-tile]`): the left column with RECEIVE's light spot, the right with SEND's (`side`). Each
     * does what its row did. HISTORY carries history's ring (above), always in sight now that it is not in a shut section.
     *   ECASH ID (26o-cashu-id.js): the screen MY ECASH ID, the code another Foxy adds this one by, with SHARE, and HISTORY for MY IDS.
     *   ASK FOXY opens the help chat over home (26x-help-chat.js), so the drawer shuts and there is nothing to come back to.
     *   POINT OF SALE: the till (26m-till.js: this phone as a point of sale, receive and this session's history only, behind
     *     the lock this phone already has, `tillGate`; the cashier code is on the till's own screen, 23-render-home-and-amount.js
     *     `amtCodeTap`). Its drawing is the till, a cash register with its drawer open (`MENU_ICON.till`). */
    /* A label wraps to two lines where its language needs more room than one (and the row grows with it); a word of twelve
     * letters or more in it (Zulu's INDAWO YOKUTHENGISA, Xhosa's ABAFOWUNELWA) marks the label `long`, which build/markup.html
     * draws smaller (15px, and 12px under 360 wide, where every label is 14px), so no word is broken in the middle. */
    const tileWords = (en) => {
      const said = (typeof window !== 'undefined' && window.FoxyI18n) ? String(window.FoxyI18n.tx(en) || en) : en;
      return Math.max(0, ...said.split(/\s+/).map(w => Array.from(w).length));
    };
    const tile = (side, m) => Object.assign({ side, ringInk: 'transparent', ringInk2: 'transparent', ring: 'none', badge: '',
      labelSize: tileWords(m.label) >= 12 ? 'long' : 'normal' }, m);
    v.menuTiles = [
      tile('L', { label: 'HISTORY', path: MENU_ICON.history, tap: shut(() => this.go('history')),
        ringInk: v.histRingInk, ringInk2: v.histRingInk2, ring: v.histRing }),
      // (Build 34) with the count of the team's messages not yet seen, which the chat shows (26x-help-flows.js)
      tile('R', { label: 'ASK FOXY', path: MENU_ICON.chat, tap: shutOnly(() => this.hcOpen()),
        badge: (() => { const n = this.rpUnseenCount ? this.rpUnseenCount() : 0; return n > 0 ? String(n) : ''; })() }),
      tile('L', { label: 'CARD', path: MENU_ICON.card, tap: shut(() => this.cardButton()) }),
      tile('R', { label: 'ECASH ID', path: MENU_ICON.profile, tap: shut(() => this.cidShow()) }),
      tile('L', { label: 'POINT OF SALE', path: MENU_ICON.till,
        tap: shut(() => this.tillGate(() => this.tillOpen(), 'To open the till.')) }),
      tile('R', { label: 'SPLIT BILL', path: MENU_ICON.split, tap: shut(v.goSplit) }),
    ];
    /* HIDE BALANCE, in SECURITY (the keeper, 2026-12-04; it was WALLET's last row). The label says what the tap will do, so it
     * reads the same whichever way round it is. */
    const hideRow = { label: this.state.hidden ? 'SHOW BALANCE' : 'HIDE BALANCE', path: MENU_ICON.hide, tap: shutOnly(v.toggleHide) };
    const mintRows = [
      { label: 'SWITCH/ADD MINTS', path: MENU_ICON.switch, tap: shut(() => this.goSwitchMint()) },
    ].concat(mintsWithMoney > 1 ? [
      { label: 'TRANSFER MONEY', path: MENU_ICON.transfer, tap: shut(() => this.goTransfer()) },
    ] : []).concat(twoHere ? [
      /* SWAP, at a mint with two balances, one pill or two: dollars into bitcoin or back (23-render-home-and-amount.js,
       * `swapStart`, which says offline that it needs the mint). */
      { label: 'SWAP', path: MENU_ICON.swap, tap: shut(() => this.swapStart()) },
    ] : []).concat(!twoHere ? [] : [
      /* What to hold, asked again: the onboarding's last question, from here. */
      { label: 'CURRENCIES', path: MENU_ICON.dollars,
        tap: shut(() => this.setState(p => ({ screen: 'holdChoice', stack: p.stack.concat([p.screen]),
          holdPick: this.walletChoiceNow().hold, holdReturn: '' }))) },
    ]).concat(this.saOpen && anyMoney ? [
      // SEND ALL: every mint and currency ticked, emptied to one place (26zc-send-all.js); after SWAP and CURRENCIES, which stay
      // under TRANSFER MONEY
      { label: 'SEND ALL', path: MENU_ICON.transfer, tap: shut(() => this.saOpen()) },
    ] : []).concat(this.cidChoiceRows ? this.cidChoiceRows(MENU_ICON.switch, shut) : []);
    /* What stands in front of the wallet (10-pin.js). Pressing it answers `device`, which locks the screen and keeps the seed
     * where it already was; turning it off is never one tap (confirmNoProtection). One row, two things, and that is
     * deliberate: this answer guards the seed AND locks the screen. Nobody having answered reads as off. */
    const faceRow = Object.assign({
      label: 'FACE ID LOCK',
      path: MENU_ICON.faceid,
      tap: shut(() => {
        const W = window.FoxyWallet;
        if (!W || !W.secureChoice) return;
        if (W.secureChoice() !== 'device') { this.chooseProtection('device'); return; }
        // taking a guard off is never one tap
        this.confirmNoProtection();
      }),
    }, sw(faceOn));
    const pinRow = {
      label: (window.FoxyWallet && window.FoxyWallet.pinIsSet
        && window.FoxyWallet.pinIsSet()) ? 'REMOVE PIN' : 'SET PIN',
      path: MENU_ICON.lock,
      tap: shut(() => {
        const W = window.FoxyWallet;
        if (W.pinIsSet()) {
          // turning it off asks for it first, or it is not a lock
          this.pinOverlay({
            title: 'ENTER YOUR PIN',
            subtitle: 'To turn the lock off.',
            cta: 'TURN OFF',
            // the pad gone, either way: the menu again (01-ui-basics.js `menuReturnSettle`)
            onCancel: () => this.menuReturnSettle(),
            onSubmit: (pin, warn) => {
              // the lock's own attempt count and wait
              const r = this.pinTry(pin);
              if (!r.ok) { warn(r.message); return; }
              W.pinClear();
              this.pinDismiss();
              this.toast('PIN removed');
              this.menuReturnSettle();
            },
          });
          return;
        }
        this.pinSetup(() => this.menuReturnSettle());
      }),
    };
    /* OFFLINE LIMITS, its own section after SETTINGS: what this phone takes with no route (26j-till-caps.js), PER PERSON
     * and TOTAL, each with its figure. Only while the wallet has limits to show. */
    const capRows = this.tillCapRows ? this.tillCapRows(MENU_ICON.receive, shut) : [];
    /* SECURITY, its own section before SETTINGS (the keeper, 2026-11-22): what guards the wallet and how it comes back. */
    const securityRows = /** @type {any[]} */ ([
      faceRow,
      pinRow,
      hideRow,
      { label: 'BACKUP', path: MENU_ICON.backup, tap: shut(() => this.showSeedOnPhone(false)) },
      /* The phone's own screens, straight over home: no Foxy screen before RESTORE A WALLET or after YOUR SEED PHRASE. */
      { label: 'RESTORE', path: MENU_ICON.restore, tap: shut(() => this.restoreFromMenu()) },
      /* RESTORE LOST CARD: the money of a card this phone loaded, taken back if the card is lost (26f-flashcard.js
       * `fcRestoreLost`). Here, not on a card's screens: a lost card cannot be tapped. */
      { label: 'RESTORE LOST CARD', path: MENU_ICON.cardBack, tap: shut(() => this.fcRestoreLost()) },
    ]);
    const settingRows = /** @type {any[]} */ ([]).concat(
      // BLUETOOTH TAP first (the keeper, 2026-11-08; FACE ID and SET PIN moved to SECURITY 2026-11-22). The reminder after 15 days
      // away has no row: it stays as it was by default, asked once when an Ecash ID is in use (26o-remind.js, `remindMaybeAsk`).
      /* Whether tap to pay is on: off, nothing goes on the air or listens by itself (26d-tap.js `tapAutoArms`), and only
       * TAP pressed on an invoice or split screen puts that screen on the air. A switch, and the drawer stays open so it
       * can be seen to move. */
      [Object.assign({ label: 'BLUETOOTH TAP', path: MENU_ICON.change,
        tap: () => {
          if (btHeld && !this.bluetoothYes()) return;
          // switched on is the person's yes: iOS refusing it brings BLUETOOTH NOT ALLOWED (26d-tap.js `tapHeard`)
          if (btHeld || !tapAuto) this._btYesAt = Date.now();
          this.tapAutoSet(btHeld ? true : !tapAuto);
          this.setState({ menuTick: (this.state.menuTick || 0) + 1 });
        } }, sw(tapAuto))],
      /* (Build 34) SOMETHING NEW: a switch, with what it costs on the line under it (26x-something-new.js). On a phone only. */
      this.newRow ? this.newRow(MENU_ICON.bell, sw) : [],
      [
        { label: 'LANGUAGE', path: MENU_ICON.globe, value: this.langValue(), tap: shut(() => this.langOpen()) },
        /* Everything that happened, errors among them. Kept on the phone and copied out by hand: there is no reporting of
         * any kind behind it. */
        { label: 'TEST LOGS', path: MENU_ICON.logs, tap: shut(() => this.goFieldLog(false)) },
      ],
      /* Beta reports, in a beta build only (26v-beta.js): the switch, which stays open to be seen to move, and what is
       * waiting while it is on. A build from the App Store has neither row. */
      /* On only once the phone holds the notice as seen: before that it keeps and sends nothing, whatever its switch
       * says, so the row reads off (pressing it is agreeing, and turns them on). */
      (this._beta && this._beta.beta) ? [Object.assign({ label: 'SHARE BETA REPORTS', path: MENU_ICON.logs,
        tap: () => this.betaToggle() }, sw(this.betaSharing()))] : [],
      (this._beta && this._beta.beta && this.betaSharing())
        ? [{ label: 'BETA REPORTS', path: MENU_ICON.logs, tap: shut(() => this.goBetaReports()) }] : [],
      /* (Build 33) A tester's session code and a two-phone test's pairing code, while beta reports are on: each a switch, on while a
       * code is set, the code and when the phone forgets it beside it; on opens the code's own screen (a text field, never the PIN
       * pad), off forgets it at once (26v-beta.js `betaCodeToggle`). */
      (this._beta && this._beta.beta && this.betaSharing()) ? ['tester', 'pair'].map((which) => {
        const code = this.betaCode(which);
        return Object.assign({ label: which === 'tester' ? 'TESTER CODE' : 'PAIR CODE', path: MENU_ICON.logs,
          value: code, valueSub: this.betaCodeLeft(which),
          tap: code ? () => this.betaCodeToggle(which) : shut(() => this.betaCodeOpen(which)) }, sw(!!code));
      }) : [],
      /* The texts the opening screen asks the person to agree to, kept in the app (26v-legal.js, Web/foxy-legal.js). */
      [
        { label: 'TERMS', path: MENU_ICON.logs, tap: shut(() => this.legalShow('terms')) },
        { label: 'PRIVACY POLICY', path: MENU_ICON.logs, tap: shut(() => this.legalShow('privacy')) },
        /* DELETE ALL DATA, last, in the red of the delete prompts (the keeper, 2026-11-27: moved here from the bottom of BACKUP).
         * Three prompts, then the wipe's own iOS alert and Face ID (14-reconcile-seed-restore.js `askDeleteAll`). */
        { label: 'DELETE ALL DATA', path: MENU_ICON.bin, labelInk: '#FF5C5C', tap: shutOnly(() => this.askDeleteAll(null)) },
      ]);
    v.menuItems = /** @type {any[]} */ ([]).concat(
      unbacked ? [backupTop] : [],
      section('mints', 'MINTS', MENU_ICON.mint, mintRows),
      section('security', 'SECURITY', MENU_ICON.lock, securityRows),
      /* HELP, after SECURITY (the help design of 2026-12-07): FIND LOST MONEY (26zb-find-lost.js), fixed rules on this phone
       * and the payment's own mint, cards not in it until Build 34; and REPORT A PROBLEM (26x-report-problem.js), where the
       * page can build a report. One section, both rows. */
      /* (Build 34) both open ASK FOXY, where the flow runs (26x-help-flows.js); MY SUPPORT REPORTS left the menu: the chat
       * keeps the reports and the team's answers. */
      section('help', 'HELP', MENU_ICON.support, [
        { label: 'FIND LOST MONEY', path: MENU_ICON.restore, tap: shutOnly(() => this.hxFindStart()) },
      ].concat(this.rpMenuRows ? this.rpMenuRows(MENU_ICON.chat, shutOnly) : [])),
      section('settings', 'SETTINGS', MENU_ICON.settings, settingRows),
      capRows.length ? section('limits', 'OFFLINE LIMITS', MENU_ICON.receive, capRows) : [],
    ).map((m, i) => Object.assign({ tilesBefore: false, headTop: '0px', glow: 'none', ringInk: 'transparent',
      ringInk2: 'transparent', ring: 'none', indent: '0px', hasSwitch: false, swBg: 'transparent',
      swX: '0px', value: '', valueSub: '', badge: '', hasChev: false, chevRot: 'rotate(0deg)', chevInk: 'rgba(var(--ink-rgb),.5)',
      labelInk: 'var(--ink)', section: '' }, m,
      // the first heading, under the six buttons (MINTS, or BACKUP ACCOUNT's row's next): the buttons drawn before it, no gap over it
      i === (unbacked ? 1 : 0) ? { tilesBefore: true, headTop: '0px' } : {}));
    /* The page's own hash, quiet at the foot of the drawer.
     *
     * The native side hashes the files it staged at launch and sets
     * window.__foxyPageHash before any of this script runs
     * (FoxyWebView.manifestHash). `python3 tools/page-hash.py` prints the same
     * string from the repository, so someone holding the phone can tell whether
     * it is running the page that was reviewed — which nothing here could show
     * before. Twelve characters is enough to compare by eye and short enough to
     * stay one line.
     *
     * Empty when the page is not in the app — the test harness, a browser — and
     * an empty div takes no height, so the drawer is unchanged there. */
    const pageHash = String(window.__foxyPageHash || '').replace(/[^0-9a-f]/g, '');
    v.pageHash = pageHash ? 'page ' + pageHash.slice(0, 12) : '';
    v.storeLine = this.storeLine ? this.storeLine() : '';
    // ASK FOXY's sheet, and the ? on the money card that opens it (26x-help-chat.js)
    Object.assign(v, this.helpChatVals(v));
    // and the connection's state in the price pill, where the shield showed it (26x-help-chat.js)
    Object.assign(v, this.routePillVals(v));
    v.mintHostLabel = this.mintName() || 'the mint';
    // CASHU: the payment request for the same amount (railRequest), else the invoice
    /* Only while the receive screen is up. CASHU is remembered, so without the
     * screen test this made a request — and an onion address — on every render
     * of every screen, which syncInbox then closed: dozens of addresses a
     * minute, and the one in the QR already dead (seen in a phone log). */
    const onchainRail = this.state.screen === 'confirm' && this.state.recvRail === 'ON-CHAIN' && !!window.FoxyWallet;
    const onchainCode = onchainRail
      ? (this.ocReceiveAddress() ? window.FoxyWallet.bip21(this.ocReceiveAddress(),
        this.state.invoiceIsAddress ? 0 : window.FoxyWallet.amountOf(this.state.invoice)) : '') : '';
    const cashuRail = this.state.screen === 'confirm' && this.state.recvRail === 'CASHU' && !!window.FoxyWallet;
    /* The amount the person asked for, not the one read back out of the
     * Lightning invoice: a CASHU request made before the invoice had landed
     * was built for nothing and shown to the payer as "pay any amount". cashuRequest decides what there is to show, and
     * returns '' whenever the answer is "not yet" — which is what puts the
     * loading animation on the QR below. */
    const creq = cashuRail ? this.cashuRequest() : '';
    // CASHU while its request is being made: the loading code, not the invoice's
    /* A request being animated is drawn by `syncReqQr`, frame by frame, and
     * this must not draw over it.
     *
     * Both write to the same image: the animator sets `src` directly every
     * 200 ms, and a render would put the one dense static code back. They
     * fought, and the code on screen was a frame or the unreadable static one
     * depending on which wrote last — which is a code that scans once and then
     * never again. So while it animates, this shows
     * the animator's current frame, which is the same thing the token screen
     * does with `_tokQr`. */
    /* Too dense as creqA, and one still code as creqB (S3, `reqStill`): that code, with a smaller TAP disc over it. */
    const still = (creq && this.qrDense(creq)) ? this.reqStill(creq) : null;
    const dense = !!(creq && this.qrDense(creq)) && !still;
    v.tapDiscW = (this.REQ_TAP_DISC - 8) + 'px';
    v.tapDiscBoxW = this.REQ_TAP_DISC + 'px';
    /* THIS request's frame, not whichever one the animator happens to hold.
     *
     * The token screen has always checked that (`_tokQr.token === tk`). This
     * did not — so a second request drew the PREVIOUS request's frames into its
     * image, for at least as long as it took the animator to notice, and a code
     * assembled from two different requests is a code that never assembles.
     * That is "it works once and then the QRs do not work again". */
    const frame = (this._reqQr && this._reqQr.text === creq && this._reqQr.src)
      ? this._reqQr.src : '';
    v.qrSrc = onchainCode ? window.FoxyWallet.qr(onchainCode)
      : onchainRail ? this.qrLoadingSrc()
      : (creq && dense) ? (frame || this.qrLoadingSrc())
      : still ? still.src
      : creq ? window.FoxyWallet.qr(creq) : cashuRail ? this.qrLoadingSrc()
      : (this.state.invoice && window.FoxyWallet)
      ? window.FoxyWallet.qr(this.state.invoice)
      : this.qrLoadingSrc();
    this.noteQr(v.qrSrc, {
      rail: onchainCode ? 'on-chain' : cashuRail ? 'cashu' : 'lightning',
      from: onchainCode ? 'address' : still ? 'request as creqB' : creq ? 'request' : this.state.invoice ? 'invoice' : 'nothing',
      chars: String(onchainCode || (still && still.text) || creq || this.state.invoice || '').length,
      dense: dense, animating: !!(creq && dense && frame),
    });
    this._renderPass = null;
    return v;
  }

  /* The size of a home button's word (SCAN, PASTE, CONTACT): 20px, as they always were, unless the word as this language says it
   * is too long for a third of the row on this phone (CONTACT, the keeper 2026-12-11, and longer words in other languages): then
   * smaller with the screen's width (read at each render), so it is never cut. A button is a third of the width less 64px of margins and gaps, with 8px
   * kept clear; a capital of Sora at 700 is about 0.78 of its size wide, with room (a CJK character about one and a half capitals). */
  homeButtonPx(label) {
    const said = String((typeof window !== 'undefined' && window.FoxyI18n) ? (window.FoxyI18n.tx(label) || label) : label);
    // (marks that sit on a letter, as Thai, Hindi and Yoruba write them, take no room of their own)
    const n = Array.from(said.replace(/\p{M}/gu, '')).reduce((t, ch) => t + (/[\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF]/.test(ch) ? 1.5 : 1), 0);
    if (n <= 5) return '20px';
    const wide = (typeof window !== 'undefined' && window.innerWidth > 0) ? window.innerWidth : 390;
    return Math.max(10, Math.min(20, Math.floor(((wide - 64) / 3 - 8) / (0.78 * n)))) + 'px';
  }

  /* Every binding the markup reads, one screen at a time. A key belongs to the
   * screen whose markup binds it (build/app/README.md lists the functions); none
   * is defined twice, so the order below decides nothing. */
  renderValsBase() {
    const c = this.renderContext();
    return {
      ...this.renderShell(c),
      ...(this.renderSendAll ? this.renderSendAll(c) : {}),
      ...this.renderNote(c),
      ...this.renderHome(c),
      ...this.renderAmount(c),
      ...this.renderReceive(c),
      ...this.renderPaid(c),
      ...this.renderSend(c),
      ...this.renderSent(c),
      ...this.renderToken(c),
      ...this.renderConfirmShell(c),
      ...this.renderCurrency(c),
      ...this.renderSwap(c),
      ...this.renderBlocked(c),
      ...this.renderHistory(c),
      ...this.renderTxDetail(c),
      ...this.renderContacts(c),
      ...this.renderMints(c),
      ...this.renderFlashcard(c),
      ...this.renderCardScreens(c),
      ...this.renderCardName(c),
      ...this.renderTillTips(c),
      ...this.renderBank(c),
      ...this.renderBetaCode(c),
      ...this.renderNewMint(c),
      ...this.renderRestore(c),
      ...this.renderBackup(c),
      ...this.splitVals(c.s, c.sc),
      ...this.renderFieldLog(c),
      ...this.renderReportProblem(c),
      ...this.renderReportReplies(c),
    };
  }

  /* fieldLog: the LOGS screen, with its CONNECTION and ERRORS views (26c-field-log.js). */
  /** @param {RenderContext} c */
  renderFieldLog(c) {
    const { s, sc } = c;
    const lines = s.flLines;
    // everything, the connection diary, or the errors (26c-field-log.js)
    const flView = s.flView === 'bad' || s.flView === 'net' || s.flView === 'beta' ? s.flView : 'all';
    const beta = flView === 'beta';
    /* Drawn: the newest 1,500. The log holds 10,000 while Foxy is in testing,
     * and that many rows on one screen is a screen that will not scroll. COPY
     * ALL and SHARE still hand over every line. */
    const FL_SHOWN = 1500;
    const count = Math.min((lines || []).length, FL_SHOWN);
    // the rows are made only while the screen is up: every render of every screen made 1,500 of them (PERF-APP-08)
    const rows = sc !== 'fieldLog' ? [] : (lines || []).slice(0, FL_SHOWN).map((l, i) => ({
      key: 'fl' + i,
      // BETA REPORTS: the hour a step is filed under, never a time of day (26v-beta.js)
      time: beta ? (l.hour === 'batch' ? 'batch' : String(l.hour || '').slice(11, 16)) : this.flStamp(l.at),
      text: String(l.text || ''),
      ink: l.bad ? '#FF5C5C' : 'var(--ink)',
    }));
    const pieces = (sc === 'change' && window.FoxyWallet && window.FoxyWallet.pieces)
      ? window.FoxyWallet.pieces() : [];
    const held = pieces.reduce((a, r) => a + r.count, 0);
    const worth = pieces.reduce((a, r) => a + (r.amount * r.count), 0);
    /* Short counts only denominations the pool is aiming for: a pile holding three
     * 4096s, which nothing targets, is not short of anything. `pieces` lists the
     * small tier even at none held, so a missing denomination is counted here
     * rather than silently absent. */
    const short = pieces.filter(r => r.want && r.count < r.want).length;
    return {
      isChange: sc === 'change',
      chRows: pieces.map(r => ({
        amount: this.group(r.amount),
        count: String(r.count),
        /* The target beside the count, or nothing where there is none: a bare
         * "of 12" against a denomination the pool does not keep would read as a
         * shortfall that is not one. */
        want: r.want ? 'of ' + r.want : '',
        /* Amber where the pool is short of its target, plain where it is met.
         * Never red: being short of small change is not a fault, it is a thing
         * that fixes itself the next time there is a route. */
        ink: (r.want && r.count < r.want) ? '#E6D8A8' : 'var(--ink)',
      })),
      chHasRows: pieces.length > 0,
      chTitle: 'YOUR CHANGE',
      chSub: !pieces.length ? 'No ecash on this phone yet.'
        : held + ' piece' + (held === 1 ? '' : 's') + ', worth \u20bf' + this.group(worth),
      /* Said plainly, because the number of pieces is the whole reason this
       * screen exists: it is what decides whether an exact amount can be paid
       * with no mint, and offline that is the only way to pay at all. */
      chNote: 'Foxy keeps small pieces on hand so it can pay an exact amount without'
        + ' asking the mint — which is the only way to pay with no connection. It tops'
        + ' them up by itself when it has one.',
      chShort: short > 0,
      isFieldLog: sc === 'fieldLog',
      flTitle: beta ? 'BETA REPORTS' : flView === 'bad' ? 'ERRORS' : flView === 'net' ? 'CONNECTION' : 'LOGS',
      flSub: lines === null ? 'Reading…'
        : beta ? (count > 1 ? (count - 1) + ' waiting, newest first' : 'Nothing waiting.')
        : !count ? (flView === 'bad' ? 'Nothing has gone wrong.'
          : flView === 'net' ? 'No connection lines yet.' : 'Nothing recorded yet.')
        : (lines.length > FL_SHOWN
          ? lines.length + ' lines; the newest ' + FL_SHOWN + ' shown, SHARE sends them all'
          : count + ' line' + (count === 1 ? '' : 's') + ', newest first'),
      flRows: rows,
      flHasRows: count > 0,
      /* The three ways to look, in history's ALL / RECEIVED / SENT row: the
       * same pills, the chosen one in the accent. */
      flAllBg: flView === 'all' ? 'var(--acc)' : 'transparent',
      flAllFg: flView === 'all' ? CTA_INK(s) : 'rgba(var(--ink-rgb),.5)',
      flNetBg: flView === 'net' ? 'var(--acc)' : 'transparent',
      flNetFg: flView === 'net' ? CTA_INK(s) : 'rgba(var(--ink-rgb),.5)',
      flBadBg: flView === 'bad' ? 'var(--acc)' : 'transparent',
      flBadFg: flView === 'bad' ? CTA_INK(s) : 'rgba(var(--ink-rgb),.5)',
      // the three views are the log's; BETA REPORTS has none
      flPills: !beta,
      flShowAll: () => this.flShow('all'),
      flShowNet: () => this.flShow('net'),
      flShowBad: () => this.flShow('bad'),
      /* Said before anything is copied, not after. Tokens and invoices are
       * already gone; what is left still says who you bank with. */
      flNote: beta ? this.betaNote() : 'Kept on this phone only — Foxy sends none of this anywhere. '
        + 'Tokens, invoices, payment requests, Lightning addresses and keys are already removed. '
        + 'Mint names and amounts are not, so paste it somewhere you trust.',
      // what is shown is what is copied: the whole log, or only this view's lines
      flCopyLabel: s.flCopied ? 'COPIED' : flView === 'all' ? 'COPY ALL' : 'COPY',
      flClearLabel: beta ? 'DELETE' : 'CLEAR',
      flCopy: () => this.copyFieldLog(),
      // the share sheet, because a session's worth of log is an attachment
      // rather than a paste — and on a Release build this screen is the only
      // record there is (26c-field-log.js)
      flShare: () => this.shareFieldLog(),
      flClear: () => this.clearFieldLog(),
      flBack: () => this.back(),
    };
  }

  /* What more than one screen's function reads, worked out once a render. */
  renderContext() {
    const s = this.state;
    // home is never drawn in the till: its SET AMOUNT is, until `syncTill` has put the state right (26m-till.js)
    const sc = (s.till && s.screen === 'home') ? 'amount' : s.screen;
    // the wallet you're paying from caps a send
    const balLive = this.balNow();
    // the fork could hide the bitcoin wallet; this one is the bitcoin wallet
    const btcAvailUsd = balLive.sats * this.satUsd();
    // on chain as well: its keypad took any figure and left the refusal to
    // the confirmation, a screen and a fee quote later
    /* A card's amounts are typed on the same keypad (26f-flashcard.js), and
     * two of them have a ceiling it can say under the figure: adding to a
     * card is out of this phone's balance, and withdrawing is out of what the
     * card holds. FOXY CARD on the send screen is out of this phone's balance
     * as adding to a card is. */
    /* (a DEPOSIT over this phone's balance asks for the rest by invoice where it can, 26f-flashcard.js `fcDepOpen`: capped only
     * by what the card can take) */
    const depAsk = s.flow === 'cardAdd' && !!(this.fcDepCan && this.fcDepCan());
    const capped = s.flow === 'send' || s.flow === 'onchain' || (s.flow === 'cardAdd' && !depAsk) || s.flow === 'cardSend' || s.flow === 'cardWd';
    // paying from a card (SEND on its screen, `fcOutMode`): out of what the card holds, and not this phone's balance
    const cardOut = (s.flow === 'send' || s.flow === 'onchain') && !!(this.fcOutMode && this.fcOutMode());
    /* At a mint with two balances a send is capped by the balance that pays,
     * when one was picked by hand, and otherwise by the larger: a payment the
     * balance picked cannot cover goes from the other (`keypadWallet`), so
     * MORE THAN YOUR BALANCE means neither covers it. Dollars are their own
     * figure, in cents, and need no price. A card holds bitcoin only, so a
     * payment from one is capped by the card alone. */
    const twoSend = s.flow === 'send' && !cardOut && !!(this.twoUnitsOn && this.twoUnitsOn());
    const usdCapUsd = (Number(s.balUsdCents) || 0) / 100;
    /* A dollar card's figures are its cents: what it holds caps a withdrawal or a payment from it, and this phone's dollars
     * cap money put on one, all in dollars, with no price in any of it (26f-flashcard.js, `fcTypedUnit`). */
    // (a card of software 1.23: the currency of this ADD FUNDS, WITHDRAW or payment, `fcUnit`, and what it holds of it, `fcHeld`)
    const fcU = this.fcUnit ? this.fcUnit() : ((s.fc && s.fc.unit === 'usd') ? 'usd' : 'sat');
    const usdCard = !!(s.fc && fcU === 'usd');
    const cardHeld = s.fc ? (this.fcHeld ? this.fcHeld(s.fc, fcU) : Math.max(0, Math.round(Number(s.fc.balance) || 0))) : 0;
    const usdLoad = (s.flow === 'cardAdd' || s.flow === 'cardSend') && !!(this.fcTypedUnit && this.fcTypedUnit() === 'usd');
    /* DEPOSIT on a card of both currencies, the amount typed before the currency (26f-flashcard.js `fcAddWhich`): capped by the larger
     * of this phone's two balances, as a send at a mint with two is, and the card's room asked only once the currency is chosen. */
    const addFirst = s.flow === 'cardAdd' && !!this._fcAddFirst;
    const sendCapUsd = !capped ? 0
      : addFirst ? Math.max(usdCapUsd, btcAvailUsd || 0)
      : ((s.flow === 'cardWd' || cardOut) && usdCard) ? cardHeld / 100
      : usdLoad ? usdCapUsd
      : (s.flow === 'cardWd' || cardOut) ? cardHeld * this.satUsd()
      : twoSend ? (s.walletTapped ? (this.walletNow('send') === 'usd' ? usdCapUsd : btcAvailUsd)
        : Math.max(usdCapUsd, btcAvailUsd || 0))
      : btcAvailUsd;
    const sendEnteredUsd = s.unit === 'SATS' ? (parseFloat(s.amount) || 0) * this.satUsd() : (parseFloat(s.amount) || 0);
    const SEND_DAY_LIMIT = Infinity; // this fork has no daily limit
    const overLimit = s.flow === 'send' && sendEnteredUsd > SEND_DAY_LIMIT + 0.005;
    /* And adding to a card is out of what the card can take, as well as out
     * of this phone's balance. The card on show was read a moment ago, and
     * the wallet says whether its free places hold what the amount typed is
     * cut into (`fcLoadFits`), the very cut the load refuses on, so THE CARD
     * IS FULL is said here and not after the tap. Asked of no more than this
     * phone holds: a figure over the balance is over whatever the card can
     * take, and an enormous one is not cut into pieces on every key. FOXY CARD
     * on the send screen has no card on show and is capped by the balance
     * alone. */
    const room = (s.flow === 'cardAdd' && !addFirst && sendEnteredUsd > 0)
      ? this.fcLoadFits(usdLoad ? Math.min(Math.round(sendEnteredUsd * 100), depAsk ? Infinity : Math.max(0, Math.round(Number(s.balUsdCents) || 0)))
        : Math.min(this.wantedSats(), depAsk ? Infinity : Math.floor(balLive.sats || 0))) : null;
    const roomOver = !!(room && !room.ok);
    /* A swap's amount is what arrives, and the mint's fee goes on top: the
     * balance it leaves has to cover both (`swapShort`, the mint's answer for
     * these keys or the wallet's guess from its last pairs). */
    const swapOver = !!(s.flow === 'swap' && sc === 'amount' && this.swapShort && this.swapShort());
    const sendOver = (capped && (sendEnteredUsd > sendCapUsd + 0.005 || overLimit || roomOver)) || (depAsk && roomOver) || swapOver;
    // handed to syncHaptics, which cannot repeat this balance/limit maths
    this._amtOver = false;
    // live series or nothing: a canned curve next to a real price is a lie
    const chart = (s.series || {})[s.range] || null;
    this._pts = chart ? chart.pts : null;
    const val = parseFloat(s.amount) || 0;
    const landed = val;
    // An invoice's own amount overrides the typed one — but only when paying
    // it. On a receive screen the typed amount IS the amount.
    const invSats = (s.flow === 'send' && s.recipientKind === 'invoice' && s.recipient && window.FoxyWallet)
      ? window.FoxyWallet.amountOf(s.recipient) : null;
    const sats = invSats || (s.unit === 'SATS' ? Math.round(landed) : Math.round(landed / this.px() * 1e8));
    const tx = s.tx || {};
    const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test((s.emailDraft || '').trim());
    /* Over the balance only because part of it is with the mint: the same
     * block, with its own words. */
    const overBySats = (sendOver && this.satUsd() > 0)
      ? Math.ceil((sendEnteredUsd - sendCapUsd) / this.satUsd()) : 0;
    // what is held with the mint is this phone's balance; a card's is its own
    const sendHeld = (sendOver && !overLimit && !roomOver && this.heldBlocks && s.flow !== 'cardWd' && !cardOut && s.flow !== 'swap') ? this.heldBlocks(overBySats) : '';
    return { s, sc, balLive, btcAvailUsd, sendCapUsd, sendEnteredUsd, SEND_DAY_LIMIT, overLimit, sendOver, roomOver, sendHeld, chart, val, landed, invSats, sats, tx, emailOk };
  }
