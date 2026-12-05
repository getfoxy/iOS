
  /* ---- MY CARDS -------------------------------------------------------------------------------------------------------------
   *
   * CARD on home opens it once this phone owns at least one card (`cardButton`); with none, CARD is what it always was
   * (`goFlashcard`). It is SWITCH MINT's screen of tiles in its own mode, `myCards` (27-render-mints-restore-backup.js, the way the
   * till's lists use it): one tile for each card this phone owns, SCAN A CARD at the foot, and the pencil (edit mode). A tile shows the card's name and picture, a grey line saying when it was last read at this phone, what it held
   * then, and one warning where the card needs the person.
   *
   * Everything on it is read from this phone (the wallet's `cardsMine`, `cardSeen`): no tap, no mint. A tile opens that card's own
   * screen as it was last seen (`myCardOpen`), the same screen as after a tap with the "as of" line under the balance; whatever needs
   * the card asks for it first (`fcLiveFirst`). SCAN A CARD is CARD as it is with none (`goFlashcard`).
   *
   * A card another phone owns now (`handed`) stays at the end of the list, greyed. The pencil is there whenever the list has a card
   * (the keeper, 2026-11-27): in edit mode a bin on each card that can be taken off (the wallet's `cardRemovable`: nothing of this
   * phone's money tied to it and no change waiting), and the others greyed, their own lines saying what holds them (`myCardsRemove`).
   *
   * Money sent to a card for pickup (26v-card-delivery.js): a tile's accent line for what waits (`myCardTile`), the "from a pickup"
   * source of the "as of" line (`myCardWhen`), and the note on the card's screen (`renderFlashcard`). */

  // how near its date a tile says RENEW BY: the last three of a fourteen day hold, scaled with a shortened one (as `fcRenewSecs`)
  FC_TILE_RENEW_DAYS = 3;
  fcTileRenewSecs() {
    const W = this.fcW ? this.fcW() : null;
    const hold = (W && W.cardHoldSecs) ? Number(W.cardHoldSecs()) || 0 : 0;
    return hold > 0 ? Math.round(hold * this.FC_TILE_RENEW_DAYS / this.FC_HOLD_DAYS) : this.FC_TILE_RENEW_DAYS * 86400;
  }

  // a day as a tile says it, with no year: "17 Nov"
  fcDayShort(secs) {
    const d = new Date((Number(secs) || 0) * 1000);
    return d.getDate() + ' ' + this.FC_MONTHS[d.getMonth()];
  }

  /* CARD, on home and as a swipe to the left: MY CARDS where this phone owns a card, today's CARD where it owns none. A list that
   * cannot be read says so and goes nowhere. `how` as `goFlashcard` takes it. */
  cardButton(how) {
    const W = this.fcW ? this.fcW() : null;
    // (as `goFlashcard` is called from home: with no argument for the press itself)
    const card = () => (how === undefined ? this.goFlashcard() : this.goFlashcard(how));
    if (this.state.till || !W || typeof W.cardsMine !== 'function') { card(); return; }
    let rows = null;
    try { rows = W.cardsMine(); } catch (e) { rows = null; }
    if (rows === null) { this.myCardsUnreadable(); return; }
    if (!rows.length) { card(); return; }
    this.goMyCards();
  }

  myCardsUnreadable() {
    this.blockedCard('fc-my-cards', { tone: 'warn', title: 'MY CARDS',
      reason: 'Foxy could not read the cards on this phone. Close Foxy and open it again.' });
  }

  goMyCards() {
    if (this.state.till) return;
    this._fcCard = null;
    clearInterval(this._fcRollT);
    this.goSwitchMint({ myCards: true, fc: null, fcFrom: '', fcRoll: null, open0: false });
    // the mint asked now about change an earlier read saw on a card, so that the card's next tap writes it with nothing held for the mint
    const W = this.fcW && this.fcW();
    if (W && W.cardChangeAhead) W.cardChangeAhead();
  }

  /* When a card was last read, in the tile's grey line and under the card's balance; a record a pickup proof moved on says so. */
  myCardWhen(rec) {
    const ago = this.agoWords(Math.max(0, Date.now() - (Number(rec && rec.at) || 0)));
    return 'As of ' + ago + (rec && rec.src === 'pickup' ? ', from a pickup' : ', at this phone');
  }

  /* What needs the person on a card, by the first that is true: { rank, text, ink }, `ink` red, amber or grey; null for none. A card
   * with no record, or with no money on it, has no date to warn of. */
  FC_CHANGE_WAITING_TILE = 'Change waiting for your card. Tap it to add.';
  myCardWarn(row, now) {
    const rec = row.seen;
    if (!rec) return null;
    if (rec.handed) return { rank: 6, text: 'Handed over on ' + this.fcDayShort(Math.round(rec.handed / 1000)), ink: 'rgba(var(--ink-rgb),.55)' };
    const money = (Number(rec.usd) || 0) > 0 || (Number(rec.sat) || 0) > 0;
    const date = Number(rec.date) || 0;
    if (rec.blocked) return { rank: 1, text: 'Blocked', ink: '#FF5C5C' };
    if (money && date > 0 && date <= now) return { rank: 2, text: 'Its date has passed', ink: '#F7931A' };
    if (money && date > 0 && date - now < this.fcTileRenewSecs()) return { rank: 3, text: 'Renew by ' + this.fcDayShort(date), ink: '#F7931A', date };
    if (rec.locked) return { rank: 4, text: 'Locked', ink: '#F7931A' };
    // its c was not made from the seed phrase (the wallet's `cardNoWordsCMark`): said on its screen too (`fcNoWordsC`)
    if (row.noWordsC) return { rank: 4, text: this.FC_NO_WORDS_C_TILE, ink: '#F7931A' };
    // change the mint has signed for the card and this phone holds: written at the card's next tap (the pickup order, 2026-11-21)
    const W = this.fcW && this.fcW();
    if (W && W.cardInHand && W.cardInHand(row.key) > 0) return { rank: 4, text: this.FC_CHANGE_WAITING_TILE, ink: '#F7931A' };
    // money dropped off or sent for it, waiting for its PIN (26y-dropoff-pickup.js `fcDpTileWarn`)
    const dw = this.fcDpTileWarn ? this.fcDpTileWarn(row.key) : null;
    if (dw) return dw;
    return null;
  }

  /* The order: the cards that need the person first (blocked, date passed, renew by with the soonest date first, locked), then every
   * other card with the newest "as of" first, and the handed over last. */
  myCardsOrder(rows) {
    const now = Math.floor(Date.now() / 1000);
    const keyed = rows.map((r) => {
      const w = this.myCardWarn(r, now);
      const rank = w ? w.rank : 5;
      return { r, w, rank, date: w && w.date ? w.date : 0, at: Number(r.seen && r.seen.at) || 0 };
    });
    keyed.sort((a, b) => a.rank - b.rank
      || (a.rank === 3 ? a.date - b.date : 0)
      || (a.rank === 5 ? b.at - a.at : 0)
      || (a.rank === 6 ? b.at - a.at : 0)
      || (a.r.key < b.r.key ? -1 : a.r.key > b.r.key ? 1 : 0));
    return keyed;
  }

  // what a tile says a card held: dollars first, then bitcoin, with what the bitcoin comes to in dollars where there is a price
  myCardBalance(rec) {
    const usd = Math.max(0, Math.round(Number(rec.usd) || 0));
    const sat = Math.max(0, Math.round(Number(rec.sat) || 0));
    const dol = (c) => '$' + this.usd(c / 100);
    const rate = (this.satUsd && this.satUsd()) || 0;
    if (usd > 0 && sat > 0) return { sym: false, main: dol(usd) + ' + ₿ ' + this.group(sat), about: '' };
    if (usd > 0 || (rec.unit === 'usd' && !(sat > 0))) return { sym: false, main: dol(usd), about: '' };
    return { sym: true, main: this.group(sat), about: rate > 0 && sat > 0 ? '≈ ' + dol(Math.round(sat * rate * 100)) : '' };
  }

  // a tile, in the fields the mint list's tiles have (27-render-mints-restore-backup.js, `row`), at the size a card's lists use
  myCardTile(item, editing) {
    const r = item.r, rec = r.seen, w = item.w;
    const bal = rec ? this.myCardBalance(rec) : null;
    const name = String(this.fcName(r.key));
    const design = this.fcDesignOf({ design: r.design });
    const drop0 = (this.fcDropLine && !(rec && rec.handed)) ? this.fcDropLine(r.key) : { amount: '', by: '' };
    /* (none waiting, but money whose pickup closed with nothing seen on the card: "₿ 1,500 NOT PICKED UP", "BACK AFTER 2 DEC", or with no
     * date once it can be taken back) */
    const drop = drop0.amount ? drop0 : drop0.dueAmount ? { amount: drop0.dueAmount, by: drop0.dueBy, notPicked: true } : drop0;
    return {
      name, host: rec ? this.myCardWhen(rec) : 'Not seen since this phone was restored',
      big: name.toUpperCase(),
      lineBal: !!bal, lineWait: false,
      // money sent for pickup and waiting: the accent line "$20.00 TO PICK UP" with "BY 20 NOV" (26v-card-delivery.js)
      lineFee: !!drop.amount,
      // (under HIDE BALANCE, dots for every figure: outside review of Build 32, L11)
      balSym: !!bal && bal.sym && !this.state.hidden, balMain: bal ? (this.state.hidden ? '\u2022\u2022\u2022\u2022\u2022\u2022' : bal.main) : '',
      balAbout: bal && !this.state.hidden ? bal.about : '', balAboutShown: !!(bal && bal.about) && !this.state.hidden,
      wait: '', fee: drop.amount ? (this.state.hidden ? '\u2022\u2022\u2022\u2022\u2022\u2022' : drop.amount) + (drop.notPicked ? ' NOT PICKED UP' : ' TO PICK UP') : '',
      feeNote: drop.by ? (drop.notPicked ? 'BACK AFTER ' : 'BY ') + drop.by.toUpperCase() : '', feeNoteShown: !!drop.by,
      linePad: '12px', nameSize: '32px', hostSize: '16px', pad: '20px 22px', radius: '26px', gap: '14px',
      edge: '1px', dim: (rec && rec.handed) ? '0.4' : '1',
      // change the card was owed when last read here (an offline payment's, say): it goes on at its next tap on any Foxy phone (the keeper's words)
      // ('ready': the till posted and the mint signed it; anything else owed is on its way: a record from before said only true)
      down: !!(rec && rec.change && !rec.handed),
      downText: rec && rec.change === 'ready' ? 'Change waiting for your card. Tap it to add.' : 'Change on its way: it can be added once the till that owes it is back online.',
      warn: !!w, warnText: w ? w.text : '', warnInk: w ? w.ink : '',
      initial: name.slice(0, 1).toUpperCase(), tint: 'var(--chip)', logo: 'none',
      here: false, notHere: true,
      // the card's picture, in its design (build/markup.html, `data-card-portrait`)
      picShown: true, picDesign: design,
      picBg: (design === '001' || design === 'OBP') ? 'transparent' : design === '002' ? '#0B0C0D'
        : 'linear-gradient(146deg,#3A3B3D 0%,#1B1C1E 38%,#101113 72%,#26272A 100%)',
      trash: editing && r.removable, trashTap: () => this.myCardsRemove(r.key),
      // (in edit mode a card that cannot go is greyed, as a handed over one is)
      ...(editing && !r.removable ? { dim: '0.4' } : {}),
      text: '', ink: 'var(--ink)', busy: false,
      bg: 'var(--surface)', border: 'rgba(var(--ink-rgb),.12)',
      tap: editing ? (() => {}) : (() => this.myCardOpen(r.key)),
    };
  }

  // MY CARDS' values for the mint list's screen (`renderMints`): { rows, canEdit }, or null outside it
  myCardsVals() {
    const W = this.fcW ? this.fcW() : null;
    let rows = [];
    try { rows = (W && W.cardsMine) ? W.cardsMine() : []; } catch (e) { rows = []; }
    const editing = rows.length > 0 && !!this.state.mrEdit;
    return { rows: this.myCardsOrder(rows).map((it) => this.myCardTile(it, editing)), canEdit: rows.length > 0 };
  }

  /* For a rotating tag's check on the phone (Foxy/Flashcard/CardTag.swift, CardTapDelivery `keysCall`): the keys of the cards MY
   * CARDS lists as this phone's now (not those another phone owns now, nor those taken off the list), newest seen first, as JSON
   * text; '' where the list cannot be read. The phone reads each one's c by its key and tries those, so a card reset with a new
   * key, or handed on, never takes a place. Nothing else of a card is said. */
  cardTagKeys() {
    const W = this.fcW ? this.fcW() : null;
    let rows;
    try { rows = (W && W.cardsMine) ? W.cardsMine() : []; } catch (e) { return ''; }
    if (!Array.isArray(rows)) return '';
    const at = (r) => Number(r.seen && r.seen.at) || 0;
    const keys = rows.filter((r) => !!r && !r.handed && typeof r.key === 'string' && /^0[23][0-9a-f]{64}$/.test(r.key))
      .sort((a, b) => at(b) - at(a) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
      .map((r) => r.key);
    return JSON.stringify(keys);
  }

  // SCAN A CARD: the phone's sheet, as CARD does with no card of its own; a card read comes to its screen, and the back button returns here
  myCardsAdd() {
    this.goFlashcard();
  }

  /* A tile: that card's screen as it was last seen, and the phone's sheet up over it at once, so the card can be tapped to bring the
   * screen up to date (`fcRead`). CANCEL on the sheet leaves the screen as last seen; another card tapped shows that card. A card that
   * is another phone's now (`handed`) gets no sheet. A card with no record (after a restore from the words) has nothing to show, and
   * asks for the card instead. */
  myCardOpen(key, noNotice) {
    // (money waiting for it: offered first, ADD IT NOW or LATER, and LATER comes on here, 26y-dropoff-pickup.js `fcDpTileTap`)
    if (!noNotice && this.fcDpTileTap && this.fcDpTileTap(key)) return;
    const W = this.fcW ? this.fcW() : null;
    let row = null;
    try { row = (W && W.cardsMine ? W.cardsMine() : []).filter((r) => r.key === key)[0] || null; } catch (e) { row = null; }
    if (!row || !row.seen) { this.myCardsAdd(); return; }
    this._fcCard = null;
    clearInterval(this._fcRollT);
    const fc = this.myCardFc(row);
    // (what the log says of this: times and words only, never which card, its figures or its mint)
    const began = Date.now();
    console.log('[foxy] my cards: a card opened as last seen' + (fc.handed ? ', another phone’s now, so no sheet' : ''));
    /* (a tile pressed twice: the second finds the card's screen up for it already, and opens nothing more, no second screen on the stack
     * and no second sheet, red team CRD-L5) */
    let opened = false;
    this.setState((p) => {
      if (p.screen === 'flashcard' && p.fc && p.fc.key === key) return null;
      opened = true;
      return { screen: 'flashcard', stack: p.stack.concat([p.screen]), fc, fcRoll: null, fcFrom: 'myCards', open0: false };
    }, () => {
      if (opened && !fc.handed && this.state.screen === 'flashcard' && this.state.fc && this.state.fc.key === key) {
        console.log('[foxy] my cards: sheet up after ' + (Date.now() - began) + ' ms');
        this.fcRead(false, null,
          () => console.log('[foxy] my cards: card read after ' + (Date.now() - began) + ' ms, screen brought up to date'),
          (e) => console.log('[foxy] my cards: sheet ended with no read (' + (String((e && e.card) || '').replace(/[^a-z-]/g, '') || 'failed') + ') after ' + (Date.now() - began) + ' ms, screen left as last seen'));
      }
    });
  }

  /* A card's screen as last seen: the fields a read gives (`fcShow`), from the record, with `asOf` saying so. Nothing it cannot know is
   * made up: no limit, no log, no receipts, no change owed. A card that is another phone's now says so (`handed`) and is offered
   * nothing that moves money. */
  myCardFc(row) {
    const rec = row.seen;
    const unit = rec.unit === 'usd' ? 'usd' : 'sat';
    const usd = Math.max(0, Math.round(Number(rec.usd) || 0));
    const sat = Math.max(0, Math.round(Number(rec.sat) || 0));
    const units = (Array.isArray(rec.units) && rec.units.length) ? rec.units.slice() : [unit];
    const handed = !!rec.handed;
    return {
      asOf: { at: Number(rec.at) || 0, src: rec.src === 'pickup' ? 'pickup' : 'phone' },
      handed: handed ? Number(rec.handed) : 0,
      unit, key: row.key, balance: unit === 'usd' ? usd : sat, count: 0, room: 0,
      pin: rec.blocked ? 'blocked' : 'set', locked: !!rec.locked, hasRecord: true,
      setUp: true, pinSet: true, noPinKnown: false, noPin: null, noPinDay: false, pinFirst: true,
      guests: true, guestRead: false, forHolder: false,
      limit: 0, day: null, tap: null, tapHeard: false, log: null, receipts: null, clockAhead: 0, headers: true, clock: null,
      owner: true, resetKnown: !handed, ownedHere: !handed,
      mint: row.mint || '', v123: true, cents: true, units, bal: { usd, sat }, only: '', both: units.length > 1, rate: 0,
      recoverable: true, mine: !handed,
      first: Number(rec.date) || 0, last: Number(rec.date) || 0,
      check: 'none', checkedAt: undefined, proofs: false, real: undefined,
      design: String(rec.design || ''), above: 0, owes: null,
    };
  }

  /* What needs the card asks for it first. On a card's screen as last seen (`fc.asOf`) the sheet comes up, the card is read, and what
   * was pressed goes on if it is the same card; on a live screen it goes on at once. A sheet closed, or another card, goes on with
   * nothing: the screen is that card's, as a read shows it. */
  fcLiveFirst(go) {
    const fc = this.state.fc;
    if (!fc || !fc.asOf) { go(); return; }
    const key = fc.key;
    this.fcRead(false, null, (card) => {
      const now = this.state.fc;
      if (card && card.key === key && now && now.key === key && !now.asOf) go();
    });
  }

  // whether the card's screen was opened from MY CARDS, with MY CARDS under it
  fcFromList() {
    const s = this.state;
    const stk = s.stack || [];
    return s.screen === 'flashcard' && s.fcFrom === 'myCards' && stk[stk.length - 1] === 'switchMint';
  }

  // the card's round button at the top left, from MY CARDS: back to the list, with the card let go as HOME lets it go
  fcBackToList() {
    if (this._pinLocked || this.cardTapOver() || this.cardFlowBusy()) return false;
    this._fcCard = null;
    // (the screen under the card's is MY CARDS: `fcFromList`; it is gone back to, not opened, so it is named by the stack)
    this.setState((p) => ({ screen: (p.stack || []).length ? p.stack[p.stack.length - 1] : 'home', stack: (p.stack || []).slice(0, -1), fc: null, fcFrom: '', open0: false }));
    return true;
  }

  // whether a card can be taken off the list now (the wallet's `cardsMine`)
  myCardsRemovable(key) {
    const W = this.fcW ? this.fcW() : null;
    try { return !!(W && W.cardsMine && W.cardsMine().some((r) => r.key === key && r.removable)); } catch (e) { return false; }
  }

  /* The bin on a tile in edit mode, and REMOVE FROM MY CARDS on the screen of a card that is another phone's now: only a card with
   * nothing of this phone's money tied to it and no change waiting (the wallet's `cardTakeOff`). No question first. The last card
   * gone, CARD is today's CARD again. */
  myCardsRemove(key) {
    const W = this.fcW ? this.fcW() : null;
    if (!W || !W.cardTakeOff) return false;
    let done = false;
    try { done = !!W.cardTakeOff(key); } catch (e) { done = false; }
    if (!done) return false;
    // (a 3.3 card's viewing key goes with it)
    if (W.cardQrGivenAway) W.cardQrGivenAway(key).then(null, () => null);
    let left = [];
    try { left = W.cardsMine(); } catch (e) { left = []; }
    this._fcCard = null;
    if (!left.length) { this.setState({ screen: 'home', stack: [], fc: null, fcFrom: '', myCards: false, mrEdit: false, open0: false }); return true; }
    this.setState((p) => (p.screen === 'flashcard'
      ? { screen: (p.stack || []).length ? p.stack[p.stack.length - 1] : 'home', stack: (p.stack || []).slice(0, -1), fc: null, fcFrom: '', mrEdit: !!p.mrEdit }
      : { mrEdit: !!p.mrEdit }));
    return true;
  }
