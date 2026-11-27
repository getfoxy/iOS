  /* ---- the Ecash ID: MY ECASH ID, a contact added by paste, a contact paid ---------------------------------------------
   *
   * The wallet's half is 08e-cashu-id.js and docs/ECASH-ID.md. Here:
   *
   *   MY ECASH ID (the menu's MY ECASH IDS, and home's round button at the top left)
   *                                the stage screen that shows a code to be scanned (`stageScreen`), the ID string as the
   *                                code. Every visit shows the next fresh ID from the same words (`cashuIdNext`): a row
   *                                naming it, NAME THIS ID (RENAME once named) with a round ? beside it, SHARE and CHECK
   *                                NOW beside each other, DONE, and VIEW ALL IDS under it.
   *   MY IDS ..................... every ID made on this phone, newest first, four to a card with MORE: its name, when it
   *                                was made and what it received (`cidListCard`). Tapped, HISTORY with only that ID's
   *                                receives (`cidIdHistory`), its name at the top, ALL PAYMENTS back to the whole list, and
   *                                a row that shows its code again to share, rename or check (`cidShowKept`).
   *   a pasted or scanned ID ..... NAME THIS CONTACT?, a card with a field (`blockedCard` `field`); your own is said to be
   *                                yours, a mistyped one is refused ("That is not an Ecash ID.").
   *   paying one ................. CONTACTS (from SEND or the menu) → SET AMOUNT → the confirmation, which says once that the money
   *                                comes back after thirty days if it is not collected → sent over Nostr.
   *   money at another mint ...... PAID AT ANOTHER MINT, a card with three answers (`cidOfferCard`): BRING IT HOME (its fee
   *                                under it, or why it cannot be done), KEEP IT THERE, and SEND IT BACK where the payer proved
   *                                who it is; a tick remembers the answer for that mint. Not answered, it is a row in HISTORY
   *                                (`cidWaitingRows`) that opens the card again; SETTINGS > OTHER MINTS lists and forgets the
   *                                remembered answers (`cidChoicesCard`).
   *   paid to the ID key itself .. PAID TO YOUR ID KEY (`cidBareCard`): LEAVE IT, the default, or TAKE IT ANYWAY, which has
   *                                the ID key itself sign for that one delivery.
   *
   * The payment is made at the mint this phone is on, from the balance the keypad is in (dollars first, as a send is). */

  /* MY ECASH ID: the code, once the phone has given its two keys. Opening it is what makes this phone listen for payments
   * to it (`cashuIdShown`): an ID nobody was shown has nothing to listen for. */
  cidShow() {
    const W = window.FoxyWallet;
    if (!W || !W.cashuIdMine) { this.toast('This Foxy has no Ecash ID.', true); return; }
    const run = (this._cidShowRun = (this._cidShowRun || 0) + 1);
    this.stageScreen('cashuId', { art: '', title: 'MY ECASH ID', body: 'Reading it from your seed', dots: true, button: 'CANCEL',
      go: () => { if (this._cidShowRun === run) this._cidShowRun = 0; } });
    // a visit: the next fresh ID, its index written down before it is drawn (08e-cashu-id.js `cidVisit`)
    let next;
    try { next = W.cashuIdNext ? W.cashuIdNext() : W.cashuIdMine(); } catch (e) { next = Promise.reject(e); }
    Promise.resolve(next).then((mine) => {
      if (this._cidShowRun !== run) return;
      if (!mine || !mine.text) throw new Error('No Ecash ID was read.');
      this.cidShowCode(mine.text, Number.isInteger(mine.index)
        ? { index: mine.index, name: String(mine.name || ''), fresh: mine.fresh !== false } : null);
      if (mine.fresh === false) this.toast('This phone could not note a new Ecash ID, so it shows the last one again.', true);
      if (W.cashuIdShown) Promise.resolve(W.cashuIdShown()).catch(() => {});
    }).catch((e) => {
      if (this._cidShowRun !== run) return;
      this._cidShowRun = 0;
      this.hideStage('cashuId');
      this.blockedCard('cidNone', { title: 'NO ECASH ID', reason: (W.reason ? W.reason(e) : String((e && e.message) || e)) });
    });
  }

  /* The screen itself, for an ID string in hand (and for tests/render-snapshots.js). `v`: { index, name, fresh } of the ID
   * shown: a row names it (A NEW ONE · ECASH ID 7, NAMED · TIP JAR, or NOT NAMED · ECASH ID 7 for one shown again), NAME THIS
   * ID (RENAME for a named one) with the round ? beside it, SHARE and CHECK NOW beside each other, DONE, and VIEW ALL IDS under
   * it. The name can be given before SHARE, and SHARE needs none. Without `v`, the code alone with SHARE and DONE. */
  cidShowCode(text, v) {
    const W = window.FoxyWallet;
    const share = () => { if (!W || !W.share || !W.share(String(text))) this.toast('Sharing is not available here.', true); };
    if (!v) {
      this.stageScreen('cashuId', {
        art: '', title: 'MY ECASH ID', qr: String(text),
        body: 'Another Foxy scans or pastes this to add you to their contacts and pay you. Each payment is locked to a new key only you can open.',
        above: 'SHARE', aboveGo: share, button: 'DONE',
      });
      return;
    }
    const named = String(v.name || '');
    this.stageScreen('cashuId', {
      art: '', title: 'MY ECASH ID', qr: String(text),
      // no words under it: the buttons fill the screen, and the ? says what a name is for
      rows: [{ label: named ? 'NAMED' : v.fresh ? 'A NEW ONE' : 'NOT NAMED', value: named ? named.toUpperCase() : 'ECASH ID ' + v.index }],
      pairs: [
        [{ label: named ? 'RENAME' : 'NAME THIS ID', go: () => this.cidKeepAsk(text, v) },
          { label: '?', round: true, aria: 'What a name is for', go: () => this.cidNameHelp() }],
        [{ label: 'SHARE', go: share }, { label: 'CHECK NOW', go: () => this.cidCheckNow() }],
      ],
      button: 'DONE',
      alt: 'VIEW ALL IDS', altGo: () => this.cidListGate(),
    });
  }

  /* The round ?: what naming an ID does, in the app's usual card. */
  cidNameHelp() {
    this.blockedCard('cidNameHelp', {
      tone: 'ask', title: 'NAME THIS ID',
      reason: 'By naming this ID, you can keep track of all the payments that come from the person or group you are sharing it with.'
        + '\n\nIf you don\u2019t give it a name, we will just add a number to it.'
        + '\n\nYou can edit the name of your Ecash IDs at any time.',
    });
  }

  /* NAME THIS ID, or RENAME: NAME THIS ID?, a field, SAVE and CANCEL, as NAME THIS CONTACT? is. Saved, the screen under the
   * card says its name, and so does MY IDS. A payment to the contact of that name names this ID; a payment to a contact
   * with no ID named for them names none (08e-cashu-id.js, `cidPayAs`), so the card says how to link the two. */
  cidKeepAsk(text, v) {
    const W = window.FoxyWallet;
    if (!W || !W.cashuIdName) return;
    const had = String(v.name || '');
    const link = ' Name it as you named them in your contacts, and what you send them comes from this ID.';
    this.blockedCard('cidKeep', {
      tone: 'ask', title: 'NAME THIS ID?',
      reason: (had ? 'A new name replaces ' + had + '.'
        : 'Each visit shows a new ID, so each person you give one to holds their own. Name this one for who has it, or what it is for (a tip jar, a friend).') + link,
      field: { value: had, placeholder: 'Name', max: 40 },
      retry: 'SAVE',
      go: (name) => {
        let keptName = '';
        try { keptName = W.cashuIdName(v.index, name); } catch (e) {
          this.toast(W.reason ? W.reason(e) : String((e && e.message) || e), true);
          return;
        }
        this.toast('Named ' + keptName);
        const up = document.getElementById('foxy-stage');
        if (up && up.getAttribute('data-stage') === 'cashuId') this.cidShowCode(text, { index: v.index, name: keptName, fresh: v.fresh });
        // an ID's own HISTORY under it says the new name at the top
        if (this.state.histCid === v.index) this.setState({ menuTick: (this.state.menuTick || 0) + 1 });
      },
      shut: { label: 'CANCEL' },
    });
  }

  /* CHECK NOW: every known ID's boxes asked at once (08e-cashu-id.js, `cashuIdCheckNow`). */
  cidCheckNow() {
    const W = window.FoxyWallet;
    if (!W || !W.cashuIdCheckNow) return;
    this.toast('Checking every Ecash ID\u2026');
    Promise.resolve(W.cashuIdCheckNow()).then((r) => {
      const n = Math.max(0, Number(r && r.ids) || 0);
      if (r && r.got) this.toast('Checked ' + n + ' Ecash ID' + (n === 1 ? '' : 's') + '.');
      else this.toast('No relay answered. Try again in a minute.', true);
    }).catch(() => this.toast('No relay answered. Try again in a minute.', true));
  }

  // when an ID was made, as MY IDS says it: "3 Nov 2026, 14:05"; "Your first ID" for ID 0 from before; "Date not known"
  cidMadeText(x) {
    const at = Number(x && x.created) || 0;
    if (!(at > 0)) return Number(x && x.index) === 0 ? 'Your first ID' : 'Date not known';
    const d = new Date(at);
    const pad = (n) => String(n).padStart(2, '0');
    return d.getDate() + ' ' + ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()]
      + ' ' + d.getFullYear() + ', ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  /* What a list of receives comes to, as HISTORY writes each: dollars first, a bitcoin row at the dollars of the day it
   * settled (`txFiat`), today's where it carries no price, the sats where there is no price at all, a dollar row as
   * dollars. "$ 1.20", "₿ 2,100", "$ 1.20 + ₿ 300". */
  cidTotalText(entries) {
    let cents = 0, bare = 0, priced = 0;
    (entries || []).forEach((e) => {
      if (e && e.unit === 'usd') { cents += Math.round(Number(e.amount) || 0); priced += 1; return; }
      const n = Math.round(Number(e && e.sats) || 0);
      const m = this.money(n, this.txFiat(e, n));
      if (m.usd != null) { cents += Math.round(m.usd * 100); priced += 1; } else bare += n;
    });
    const parts = [];
    if (priced || !bare) parts.push('$ ' + this.usd(cents / 100));
    if (bare) parts.push('\u20bf ' + this.group(bare));
    return parts.join(' + ');
  }

  // what an ID received, as MY IDS says it: "2 payments · $ 1.20", "Nothing received yet"
  cidGotText(entries) {
    const n = (entries || []).length;
    if (!n) return 'Nothing received yet';
    return n + (n === 1 ? ' payment' : ' payments') + ' \u00b7 ' + this.cidTotalText(entries);
  }

  /* VIEW ALL IDS: the names of this phone's IDs and what each received are behind the lock it has (the keeper, 2026-11-13: a
   * phone taken from its owner should not read like a ledger of who paid which ID). Face ID where FACE ID LOCK is on, else
   * the PIN pad where SET PIN is on, as adding a mint asks (09-melt-paste-switch.js `mintGate`, 26m-till.js `lockAsk`). With
   * no lock nothing is asked. Asked at every VIEW ALL IDS; MORE and an ID's own HISTORY, opened from the list, ask nothing
   * more. Given up, the person stays on MY ECASH ID. */
  cidListGate() {
    const W = window.FoxyWallet;
    const go = () => this.cidListCard(0);
    const pinSet = !!(W && W.pinIsSet && W.pinIsSet());
    const face = !!(W && W.faceLock && W.faceLock() && W.biometric);
    if (!W || !W.screenLocked || !W.screenLocked() || (!pinSet && !face) || !this.lockAsk) { go(); return; }
    return this.lockAsk(go, 'To see your Ecash IDs.', () => {});
  }

  /* MY IDS: every ID made on this phone, newest first, four to a card with MORE for the rest (each has a line under it):
   * its name, or "Ecash ID 7"; when it was made; what it received, from the same rows its own HISTORY shows
   * (`cashuIdReceived`). Tapped, that HISTORY (`cidIdHistory`). */
  cidListCard(page) {
    const W = window.FoxyWallet;
    let list = [], got = {};
    try { list = (W && W.cashuIdList) ? W.cashuIdList() : []; } catch (e) { list = []; }
    try { got = (W && W.cashuIdReceived) ? W.cashuIdReceived() || {} : {}; } catch (e) { got = {}; }
    if (!list.length) { this.toast('No Ecash ID is shown on this phone yet.'); return; }
    const per = 4;
    const at = Math.max(0, Math.min(Number(page) || 0, Math.ceil(list.length / per) - 1));
    const shown = list.slice(at * per, at * per + per);
    const more = list.length > (at + 1) * per;
    this.blockedCard('cidList', {
      tone: 'ask', title: 'MY IDS',
      reason: 'Every Ecash ID shown on this phone, newest first. Tap one for the payments it received.',
      pills: shown.map((x) => ({
        label: x.name,
        note: ((t) => (typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(t) : t))(this.cidMadeText(x)) + ' \u00b7 ' + ((t) => (typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(t) : t))(this.cidGotText(got[x.index] || [])),
        tap: () => this.cidIdHistory(x.index),
      })),
      pillsFirst: true,
      also: more ? { label: 'MORE', tap: () => this.cidListCard(at + 1) } : null,
    });
  }

  /* One ID's HISTORY: only the receives that came to it, from every mint (`histCid`, read by `renderHistory` and filled by
   * `loadHistory` from the rows `cashuIdRowIndex` gives that index). Its name at the top, ALL PAYMENTS back to the whole
   * list, and a row above the payments that shows its code again (`cidShowKept`). The whole list's SEARCH and open FILTER
   * are closed on the way in and out, as `go('history')` closes them; its saved kind filter is kept (the ID's list sets its
   * own, `cidHistoryVals`). */
  cidIdHistory(index) {
    const k = Number(index);
    if (!(Number.isInteger(k) && k >= 0)) return;
    if (this.hideStage) this.hideStage('cashuId');
    this.setState((p) => (p.screen === 'history'
      ? { histCid: k, histCidRows: null, histSearch: false, histFindText: '', histFind: null, histFilterOpen: false }
      : { screen: 'history', stack: p.stack.concat([p.screen]), histMint: '', histCard: '', histCid: k, histCidRows: null, histSearch: false, histFindText: '', histFind: null, histFilterOpen: false }));
    this.loadHistory();
  }

  // the name of ID k as MY IDS has it: the keeper's, or "Ecash ID 7"
  cidNameOf(k) {
    const W = window.FoxyWallet;
    let list = [];
    try { list = (W && W.cashuIdList) ? W.cashuIdList() : []; } catch (e) { list = []; }
    const x = list.find((r) => r.index === k);
    return x ? String(x.name) : 'Ecash ID ' + k;
  }

  /* The row above an ID's payments in its own HISTORY: its code again, to share, rename or check (`cidShowKept`), in the
   * shape of the rows above a card's payments (26f-flashcard.js `fcHistNotes`). */
  cidHistNotes(k) {
    return [{ kind: 'cid', name: 'Show this Ecash ID', initial: '#', amtText: '', amtColor: 'var(--ink)', amtSub: '', line3: '',
      balText: '', line2: 'Share it, rename it, check now', line2Color: 'rgba(var(--ink-rgb),.5)', line2Weight: '500',
      tileBg: 'rgba(var(--ink-rgb),.18)', stroke: 'rgba(var(--ink-rgb),.12)', cardEdge: '1.5px', cardSpin: 'none',
      cardBg: 'var(--surface)', open: () => this.cidShowKept(k) }];
  }

  /* HISTORY's values for one ID's receives (`renderHistory`, `ofCid`): the screen as HISTORY draws it over the rows read
   * for that ID, with its name at the top in the title's place, no tabs, filters, books or running balance, a card above
   * the rows that says how many came and what they come to, with ALL PAYMENTS, and the row that shows its code again. */
  cidHistoryVals(c, k) {
    const s = c.s;
    const W = window.FoxyWallet;
    const rows = Array.isArray(s.histCidRows) ? s.histCidRows : [];
    const base = this.renderHistory(Object.assign({}, c, {
      s: Object.assign({}, s, { histCid: null, history: rows, histFilter: 'all', histMint: '', histCard: '', cidAll: true }),
    }));
    let got = [];
    try { got = ((W && W.cashuIdReceived) ? W.cashuIdReceived() || {} : {})[k] || []; } catch (e) { got = []; }
    const groups = (base.historyGroups || []).map((g) => Object.assign({}, g, { items: g.items.map((t) => Object.assign({}, t, { balText: '' })) }));
    const n = got.length;
    return Object.assign({}, base, {
      histTitle: this.cidNameOf(k).toUpperCase(),
      histMintPick: false,
      histTitlePlain: true,
      histClearVis: 'hidden',
      historyGroups: groups,
      histNotes: this.cidHistNotes(k),
      historyEmpty: false,
      historyEmptySub: 'Nothing has come to this Ecash ID yet.',
      histAuditShown: true,
      histAuditTop: true,
      histAuditEnd: false,
      histAuditTitle: n ? (n === 1 ? '1 PAYMENT RECEIVED' : n + ' PAYMENTS RECEIVED') : 'NOTHING RECEIVED YET',
      histAuditBody: (n ? this.cidTotalText(got) + ' in all, at every mint. ' : '') + 'Only what came to this Ecash ID is listed here.',
      histAuditAction: true,
      histAuditCta: 'ALL PAYMENTS',
      histAuditGo: () => { this.setState({ histCid: null, histCidRows: null, histSearch: false, histFindText: '', histFind: null, histFilterOpen: false }); this.loadHistory(); },
      histAuditInk: 'var(--ok-ink)',
      histAuditEdge: 'rgba(var(--ink-rgb),.12)',
    });
  }

  /* An ID shown again (from its HISTORY): the same screen with its name, RENAME (or NAME THIS ID) and CHECK NOW. It counts as
   * shown; no counter moves. */
  cidShowKept(index) {
    const W = window.FoxyWallet;
    if (!W || !W.cashuIdAt) return;
    Promise.resolve(W.cashuIdAt(index)).then((m) => {
      if (!m || !m.text) throw new Error('No Ecash ID was read.');
      this.cidShowCode(m.text, { index: m.index, name: String(m.name || ''), fresh: false });
      if (W.cashuIdShown) Promise.resolve(W.cashuIdShown()).catch(() => {});
    }).catch((e) => this.toast(W.reason ? W.reason(e) : String((e && e.message) || e), true));
  }

  /* PAID TO YOUR ID KEY: a delivery locked to the ID key itself, unblinded, which the phone does not sign for by itself
   * (08e-cashu-id.js `cidBare`). LEAVE IT, the default, drops it with nothing said; TAKE IT ANYWAY has the ID key sign for
   * this delivery alone and takes it. Closed with neither, it is asked again the next time Foxy reads it. */
  cidBareCard(v) {
    if (!v || !v.key) return;
    const W = window.FoxyWallet;
    const who = v.name || ((t) => (typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(t) : t))('Someone');
    let said = false;
    const leave = () => { said = true; if (W && W.cashuIdUnblinded) Promise.resolve(W.cashuIdUnblinded(v.key, false)).catch(() => {}); };
    const take = () => {
      said = true;
      if (!W || !W.cashuIdUnblinded) return;
      this.showMelt('Taking it\u2026');
      Promise.resolve(W.cashuIdUnblinded(v.key, true)).then((r) => {
        this.hideMelt();
        if (this.refreshBalance) this.refreshBalance();
        this.loadHistory();
        const st = String((r && r.state) || '');
        if (st === 'taken') this.toast('Taken. The mint can link this payment to your Ecash ID.');
        else if (st === 'gone' || st === 'seen') this.toast('That payment is no longer waiting.', true);
        else this.toast(String((r && r.why) || '') || 'That did not work.', true);
      }).catch((e) => {
        this.hideMelt();
        this.toast(W.reason ? W.reason(e) : String((e && e.message) || e), true);
      });
    };
    this.blockedCard('cidBare-' + v.key, {
      tone: 'warn', title: 'PAID TO YOUR ID KEY',
      reason: who + ' paid you without blinding the key. Taking it would let the mint link your payments together.',
      retry: 'LEAVE IT', go: leave,
      shut: { label: 'TAKE IT ANYWAY', pill: true, tap: take },
      // a tap outside: asked again at a later listen, neither left nor taken; a tick later, so a button pressed has spoken first
      onClose: () => setTimeout(() => { if (!said && W && W.cashuIdUnblinded) Promise.resolve(W.cashuIdUnblinded(v.key, null)).catch(() => {}); }, 0),
    });
  }

  /* A card with a field to paste an Ecash ID into, NEXT handing the text to `read`; CANCEL shuts it. Shared with the till's
   * (26p-till-tips.js, `tillIdPaste`) so the two stay the same card. */
  cidPasteCard(kind, read) {
    this.blockedCard(kind, {
      tone: 'ask', title: 'PASTE AN ECASH ID',
      reason: 'The Ecash ID they shared from MY ECASH ID. It starts ecashid1.',
      field: { value: '', placeholder: 'ecashid1…', max: 400 },
      retry: 'NEXT', go: (text) => read(text),
      shut: { label: 'CANCEL' },
    });
  }

  /* PASTE AN ECASH ID and SCAN AN ECASH ID, on the empty CONTACTS: the ID is read as a pasted or scanned one
   * is (`cidAddAsk`), which goes on to NAME THIS CONTACT?. */
  cidPasteAsk() { this.cidPasteCard('cidPaste', (text) => this.cidAddAsk(text)); }

  /* PASTE AN ECASH ID, tapped: the clipboard read through the bridge, as home's PASTE reads it (iOS asks its paste
   * question there), and the first ecashid1 (or old foxyid1) string on it straight to NAME THIS CONTACT?. A clipboard with none is
   * THAT WON'T WORK; a page with no clipboard to read gets the card with a field. */
  cidClipboardAdd() {
    const W = window.FoxyWallet;
    if (!W || !W.clipboard) { this.cidPasteAsk(); return; }
    // one read at a time, its answer only on this screen and visit (09-melt-paste-switch.js `pasteTicket`)
    const ticket = this.pasteTicket();
    if (!ticket) return;
    Promise.resolve(W.clipboard()).then((text) => {
      if (!this.pasteDone(ticket)) return;
      const m = /(?:ecash|foxy)id1[A-Za-z0-9_-]+/.exec(String(text || ''));
      if (!m) {
        this.blockedCard('cidBad', {
          tone: 'warn', title: 'THAT WON\u2019T WORK',
          reason: String(text || '').trim() ? 'That is not an Ecash ID.' : 'Nothing on the clipboard.',
          chip: 'Ask them to share it again.',
        });
        return;
      }
      this.cidAddAsk(m[0]);
    }, () => { if (this.pasteDone(ticket)) this.toast('Could not read the clipboard.', true); });
  }

  cidScanAsk() {
    const W = window.FoxyWallet;
    if (!W || !W.scan) return;
    Promise.resolve(W.scan('Scan an Ecash ID')).then((text) => { if (String(text || '').trim()) this.cidAddAsk(text); }).catch(() => {});
  }

  /* An Ecash ID scanned or pasted (`acceptTarget`): NAME THIS CONTACT?, or why not. */
  cidAddAsk(text) {
    const W = window.FoxyWallet;
    if (!W || !W.cashuIdCheck) return false;
    const t = String(text || '').trim();
    Promise.resolve(W.cashuIdCheck(t)).then((r) => {
      if (r.own) {
        this.blockedCard('cidOwn', {
          tone: 'warn', title: 'THIS IS YOUR ECASH ID',
          reason: 'Share it with someone else so they can add you and pay you.',
        });
        return;
      }
      this.cidNameAsk(t, r.name || '');
    }).catch((e) => {
      this.blockedCard('cidBad', {
        tone: 'warn', title: 'THAT WON’T WORK',
        reason: (W.reason ? W.reason(e) : String((e && e.message) || e)) || 'That is not an Ecash ID.',
        chip: 'Ask them to share it again.',
      });
    });
    return true;
  }

  /* The name card: a field, SAVE and CANCEL. An ID already a contact starts from its name, and saving renames it. */
  cidNameAsk(text, known) {
    this.blockedCard('cidName', {
      tone: 'ask', title: 'NAME THIS CONTACT?',
      reason: known ? 'You have this Ecash ID as ' + known + '. A new name replaces it.'
        : 'An Ecash ID from another Foxy. Give it a name to find it in your contacts.',
      field: { value: known || '', placeholder: 'Name', max: 40 },
      retry: 'SAVE',
      go: (name) => this.cidAddGo(text, name),
      shut: { label: 'CANCEL' },
    });
  }

  cidAddGo(text, name) {
    const W = window.FoxyWallet;
    const clean = String(name || '').trim();
    if (!clean) { this.toast('Give it a name first.', true); this.cidNameAsk(text, ''); return; }
    Promise.resolve(W.cashuIdAdd(text, clean)).then((c) => {
      this.setState({ contacts: (W.book && W.book()) || this.state.contacts });
      this.toast((c && c.name ? c.name : clean) + ' is in your contacts');
    }).catch((e) => this.toast(W.reason ? W.reason(e) : String((e && e.message) || e), true));
  }

  /* A contact that is an Ecash ID, tapped: SET AMOUNT for it, dollars first. */
  cidPayStart(c) {
    if (this.offlineNow && this.offlineNow()) { this.offlineNo('Paying a contact'); return; }
    this.setState(p => ({
      screen: 'amount', stack: p.stack.concat([p.screen]), flow: 'send',
      recipient: String(c.handle || ''), recipientKind: 'cashuid', recipientName: this.legacyName(c.name || 'Ecash ID'),
      asset: '', network: '', amount: '', unit: 'USD', ctSearch: false,
      wallet: '', walletAuto: false, walletTapped: false, feeQ: null, cidBusy: false, cidErr: '',
    }));
  }

  // what the keypad says above the amount for a contact being paid
  cidAmountQuestion() { return 'How much to send to ' + (this.state.recipientName || 'them') + '?'; }

  /* NEXT on SET AMOUNT: in the balance the keypad is in (cents for dollars), and on to the confirmation. */
  cidNext() {
    const usd = !!(this.usdKeypad && this.usdKeypad());
    const amount = usd ? this.centsTyped() : this.wantedSats();
    if (!(amount > 0)) { this.toast('Type an amount first.', true); return; }
    this.setState(p => ({ screen: 'cidConfirm', stack: p.stack.concat([p.screen]), cidAmount: amount, cidUnit: usd ? 'usd' : 'sat', cidBusy: false, cidErr: '' }));
  }

  // the days a payment waits for its contact, from the wallet
  cidDays() {
    const W = window.FoxyWallet;
    const s = W && W.cashuIdLockSeconds ? Number(W.cashuIdLockSeconds()) : 30 * 86400;
    return Math.max(1, Math.round(s / 86400));
  }

  /* The confirmation (confirmSpec): to whom, from where, how it goes, and once, what happens if it is not collected. */
  cidSpec() {
    const s = this.state;
    const unit = s.cidUnit === 'usd' ? 'usd' : 'sat';
    const amount = Math.round(Number(s.cidAmount) || 0);
    const figure = unit === 'usd' ? { main: this.unitFigure(amount, 'usd'), sub: '' } : this.money(amount);
    const name = String(s.recipientName || 'them');
    const W = window.FoxyWallet;
    const at = (this.mintNameOf && W ? this.mintNameOf(W.mintUrl) : '') || 'THIS MINT';
    const days = this.cidDays();
    const _tx = (v) => (typeof v === 'string' && typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(v) : v);
    const rows = [
      this.cfRow('TO', name.toUpperCase()),
      this.cfRow('PAYING FROM', String(at).toUpperCase() + (unit === 'usd' ? ' · ' + _tx('DOLLARS') : ''), { half: true }),
      this.cfRow('NETWORK', _tx('ECASH ID'), { half: true }),
      // not a promise of when: their phone has to be listening, and the relays have to keep it (ECASH-ID.md)
      this.cfRow('GOES BY', _tx('NOSTR, SENT DAILY'), { ink: 'var(--acc)', half: true }),
    ];
    if ((s.note || '').trim()) rows.push(this.cfRow('NOTE', (s.note || '').trim()));
    const back = { label: 'CANCEL', go: () => this.setState({ screen: 'home', stack: [], cidBusy: false, cidErr: '' }) };
    /* The keeper's 1m (2026-11-06), with the contact's name where a Lightning payment names its invoice: RECEIVER GETS, FEE
     * (this mint's for making the locked pieces, as the wallet counts it), PAYING, RECEIVER, and PAYING FROM's pill, which
     * opens nothing: a contact is paid from this mint. CANCEL is the X. */
    let fee = 0, lack = null;
    try {
      lack = (W && W.sendShortfall && amount > 0) ? W.sendShortfall(amount, { unit: unit, locked: true }) : null;
      fee = lack ? Math.max(0, Math.round(Number(lack.fee) || 0)) : 0;
    } catch (e) { fee = 0; lack = null; }
    const fig = (n) => (unit === 'usd' ? this.unitFigure(n, 'usd') : this.money(n).main);
    const look = (sp) => (!this.cfPayLook ? sp : this.cfPayLook(Object.assign(sp, { close: back.go }), {
      gets: figure.main, fee: fig(fee), paying: fig(amount + fee), receiver: name.toUpperCase(),
      word: String(at).toUpperCase() + ' · ' + this.unitWord(unit), go: null,
    }));
    if (s.cidErr) {
      return look({
        title: 'CONFIRMATION', amountLabel: 'SENDING', amount: figure.main, amountSub: figure.sub, amountInk: '#FF5C5C', rows: rows,
        warn: s.cidErr, cta: 'TRY AGAIN', ctaTone: 'warn', go: () => this.cidSend(), secondary: back,
      });
    }
    // short with this mint's fee, as the send itself counts it (`sendShortfall`): said here, and nothing is made
    if (lack && lack.short) {
      return look({
        title: 'CONFIRMATION', amountLabel: 'SENDING', amount: figure.main, amountSub: figure.sub, amountInk: '#FF5C5C', rows: rows,
        warn: lack.why, cta: 'NOT ENOUGH', ctaTone: 'warn', go: () => {}, secondary: back,
      });
    }
    return look({
      title: 'CONFIRMATION', amountLabel: 'SENDING', amount: figure.main, amountSub: figure.sub,
      // a copy goes to the seed's own recovery key once a relay has it (08e-cashu-id.js), so the words find it too
      subtitle: 'If ' + name + ' has not collected it in ' + days + ' days it comes back to you, here or wherever your words are restored.',
      rows: rows, secondary: back,
      // PAY, as every confirmation's button says (the keeper, 2026-11-06)
      cta: s.cidBusy ? 'SENDING…' : 'PAY ' + fig(amount + fee), ctaTone: 'go', ctaBusy: !!s.cidBusy,
      go: () => { if (!this.state.cidBusy) this.cidSend(); },
    });
  }

  /* SEND: locked to their one-time key and handed to the relays. A payment no relay took yet is in the outbox, and goes
   * as soon as one does; it is said so, and it is still this phone's money until they collect it or it comes back. */
  cidSend() {
    const W = window.FoxyWallet;
    const s = this.state;
    if (!W || !W.cashuIdPay || s.cidBusy) return;
    const name = String(s.recipientName || 'them');
    const unit = s.cidUnit === 'usd' ? 'usd' : 'sat';
    const amount = Math.round(Number(s.cidAmount) || 0);
    // not when the balance cannot cover it with the fee: the confirmation says NOT ENOUGH, and nothing is started
    let lack = null;
    try { lack = (W.sendShortfall && amount > 0) ? W.sendShortfall(amount, { unit: unit, locked: true }) : null; } catch (e) { lack = null; }
    if (lack && lack.short) { console.warn('[foxy] ecash id: not paid, short: ' + lack.why); return; }
    this.setState({ cidBusy: true, cidErr: '' });
    this.showMelt('Sending to ' + name + '…');
    Promise.resolve(W.cashuIdPay(String(s.recipient || ''), amount, { unit: unit, name: name, note: (s.note || '').trim() })).then((r) => {
      this.hideMelt();
      this.setState({ cidBusy: false, cidErr: '', note: '', noteDraft: '' });
      this._seenTx = this._seenTx || {};
      if (r && r.hash) this._seenTx[r.hash] = true;
      this.loadHistory();
      this.announcePayment({ dir: 'out', sats: unit === 'sat' ? amount : 0, unit: unit, amount: amount, hash: (r && r.hash) || 'cid-' + Date.now(), to: name, force: true });
      if (r && !r.sent) this.toast('It goes to ' + name + ' as soon as a relay will take it.', true);
    }).catch((e) => {
      this.hideMelt();
      this.setState({ cidBusy: false, cidErr: W.reason ? W.reason(e) : String((e && e.message) || e) });
    });
  }

  // an amount as the card says it: "3 sats", "1 sat", "$0.04"
  cidMoney(n, unit) {
    const v = Math.round(Number(n) || 0);
    if (unit === 'usd') return '$' + this.usd(v / 100);
    return this.group(v) + (v === 1 ? ' sat' : ' sats');
  }

  /* Payments to this ID at a mint this phone does not use, waiting for their receiver (08e-cashu-id.js, `cidForeign`): rows
   * for HISTORY, pending and in no balance, "From <name>", "At <mint> · tap to decide". Tapped, the card again. One not
   * answered goes back to its payer a day before its locktime. */
  /* A stored name or memo as shown: the words of before the rename ('a Cashu ID', 'Foxy ID') in today's (08e-cashu-id.js `legacyName`). */
  legacyName(text) {
    const W = window.FoxyWallet;
    return W && W.legacyName ? W.legacyName(text) : String(text == null ? '' : text);
  }

  cidWaitingRows() {
    const W = window.FoxyWallet;
    let list = [];
    try { list = (W && W.cashuIdWaiting) ? W.cashuIdWaiting() : []; } catch (e) { list = []; }
    const now = new Date();
    return list.map((o) => {
      const at = (this.mintNameOf && this.mintNameOf(o.mint)) || o.host || 'another mint';
      const usd = o.unit === 'usd';
      const row = {
        name: 'From ' + this.legacyName(o.name || ((t) => (typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(t) : t))('an Ecash ID')), party: 'From ' + this.legacyName(o.name || ((t) => (typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(t) : t))('an Ecash ID')), note: '',
        hash: 'cid-waiting-' + o.key, dir: 'in', sats: usd ? 0 : Math.round(Number(o.amount) || 0), fee: 0, rail: 'Ecash ID',
        time: this.txLabel ? this.txLabel(new Date(Number(o.at) || Date.now()), now) : '', atMs: Number(o.at) || 0,
        pending: true, cidWait: true, cidKey: o.key, cidLine: 'At ' + at + ' \u00b7 tap to decide', mint: o.mint, token: '',
      };
      if (usd) Object.assign(row, { unit: 'usd', amount: Math.round(Number(o.amount) || 0) });
      return row;
    });
  }

  /* A waiting row in HISTORY, tapped: its card again, as it was quoted. */
  cidOfferOpen(t) {
    const W = window.FoxyWallet;
    let list = [];
    try { list = (W && W.cashuIdWaiting) ? W.cashuIdWaiting() : []; } catch (e) { list = []; }
    const v = list.find((o) => o.key === (t && t.cidKey));
    if (!v) { this.toast('That payment is no longer waiting.', true); this.loadHistory(); return; }
    this.cidOfferCard(v);
  }

  /* PAID AT ANOTHER MINT: what came, where, and the three answers (08e-cashu-id.js `cidForeign`). BRING IT HOME carries the
   * fee it was quoted at under it, and what it lands as where that is another unit; too small, or a way home that could
   * not be quoted, it is grey with the reason. SEND IT BACK only where the payer proved who it is and this phone knows where
   * to send it. The tick remembers the answer for that mint. Closed with no answer, it waits in HISTORY. */
  cidOfferCard(v) {
    if (!v || !v.key) return;
    const unit = v.unit === 'usd' ? 'usd' : 'sat';
    const at = (this.mintNameOf && this.mintNameOf(v.mint)) || v.host || 'another mint';
    const who = v.name ? this.legacyName(v.name) : ((t) => (typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(t) : t))(this.legacyName('An Ecash ID'));
    let reason = who + ' sent you ' + this.cidMoney(v.amount, unit) + ' at ' + at + ', a mint you don\u2019t use.';
    if (v.others > 0) {
      reason += '\n' + (v.others === 1 ? 'One more payment waits there' : v.others + ' more payments wait there')
        + ', ' + this.cidMoney(v.total, unit) + ' in all: BRING IT HOME brings them together.';
    }
    /* Not quoted yet (`unquoted`): nothing has been asked of that mint, and BRING IT HOME asks it the fee first, then
     * shows this card again with it (`cidDecideGo`). */
    const off = !(v.lands > 0) && !v.unquoted;
    const lands = v.toUnit && v.toUnit !== unit ? ' \u00b7 lands as ' + this.cidMoney(v.lands, v.toUnit) : '';
    const answer = (choice) => (always) => this.cidDecideGo(v, choice, !!always);
    this.blockedCard('cidOffer-' + v.key, {
      tone: 'ask', title: 'PAID AT ANOTHER MINT', reason: reason,
      tick: { label: 'Always do this for ' + at },
      retry: 'BRING IT HOME', go: (words, always) => this.cidDecideGo(v, 'home', !!always),
      retryOff: off, retryNote: v.unquoted ? 'Foxy asks ' + at + ' for the fee first.'
        : off ? (v.why || 'It cannot be brought home now.') : 'fee about ' + this.cidMoney(v.fee, unit) + lands,
      /* KEEP IT THERE makes that mint one of this phone's: past the lock first, as a token's KEEP IT THERE is
       * (09-melt-paste-switch.js `mintGate`). Given up, the payment still waits in HISTORY. */
      shut: { label: 'KEEP IT THERE', pill: true, tap: (always) => (this.mintGate
        ? this.mintGate(v.mint, () => this.cidDecideGo(v, 'keep', !!always), 'To keep it at a new mint.')
        : this.cidDecideGo(v, 'keep', !!always)) },
      pills: v.back ? [{ label: 'SEND IT BACK', tap: answer('back') }] : [],
      also: { label: 'DECIDE LATER' },
    });
  }

  /* The answer, given to the wallet (`cashuIdDecide`), and what became of it said. */
  cidDecideGo(v, choice, always) {
    const W = window.FoxyWallet;
    if (!W || !W.cashuIdDecide) return;
    const at = (this.mintNameOf && this.mintNameOf(v.mint)) || v.host || 'that mint';
    const who = v.name || ((t) => (typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(t) : t))('them');
    this.showMelt(choice === 'home' && v.unquoted ? 'Asking ' + at + ' for the fee\u2026'
      : choice === 'home' ? 'Bringing it home\u2026' : choice === 'back' ? 'Sending it back to ' + who + '\u2026' : 'Taking it at ' + at + '\u2026');
    // a card that showed no fee says so, and BRING IT HOME asks the fee first whatever another payment's quote wrote
    Promise.resolve(W.cashuIdDecide(v.key, choice, always, { unquoted: choice === 'home' && !!v.unquoted })).then((r) => {
      this.hideMelt();
      if (this.refreshBalance) this.refreshBalance();
      this.loadHistory();
      const st = String((r && r.state) || '');
      const why = String((r && r.why) || '');
      // BRING IT HOME on one not quoted yet: the fee was asked, and the same card shows it before anything is taken
      if (st === 'waiting' && choice === 'home' && v.unquoted && r && r.view && !r.view.unquoted) { this.cidOfferCard(r.view); return; }
      if (st === 'taken' && choice === 'home') this.toast('It came home from ' + at + '.');
      else if (st === 'away') this.toast('It is yours at ' + at + ' and on its way home. Foxy finishes it when it can.', true);
      else if (st === 'there' && choice === 'back') this.toast('It could not be sent back' + (why ? ' (' + why + ')' : '') + '. It is yours at ' + at + '.', true);
      else if (st === 'there' || st === 'taken') this.toast('Kept at ' + at + '. It is one of your mints now.');
      else if (st === 'back') this.toast('Sent back to ' + who + '.');
      else if (st === 'gone' || st === 'seen') this.toast('That payment is no longer waiting.', true);
      else this.toast(why || 'That did not work. It is still waiting.', true);
    }).catch((e) => {
      this.hideMelt();
      this.toast(W.reason ? W.reason(e) : String((e && e.message) || e), true);
    });
  }

  /* SETTINGS > OTHER MINTS, only while an answer is remembered: the row (21-render-values.js). */
  cidChoiceRows(icon, shut) {
    const W = window.FoxyWallet;
    let list = [];
    try { list = (W && W.cashuIdChoices) ? W.cashuIdChoices() : []; } catch (e) { list = []; }
    if (!list.length) return [];
    return [{ label: 'OTHER MINTS', path: icon, tap: shut(() => this.cidChoicesCard()) }];
  }

  /* The remembered answers, one button each, tapped to forget: the next payment at that mint asks again. */
  cidChoicesCard() {
    const W = window.FoxyWallet;
    let list = [];
    try { list = (W && W.cashuIdChoices) ? W.cashuIdChoices() : []; } catch (e) { list = []; }
    if (!list.length) { this.toast('Nothing is remembered for other mints.'); return; }
    const said = { home: 'BRING IT HOME', keep: 'KEEP IT THERE', back: 'SEND IT BACK' };
    const forget = (host) => {
      W.cashuIdChoiceClear(host);
      this.toast(host ? host + ' asks again next time' : 'Every mint asks again next time');
      this.setState({ menuTick: (this.state.menuTick || 0) + 1 });
    };
    this.blockedCard('cidChoices', {
      tone: 'ask', title: 'OTHER MINTS',
      reason: 'What Foxy does by itself with a payment to your Ecash ID at a mint you don\u2019t use. Tap one to forget it: the next payment there asks again.',
      pills: list.map((c) => ({ label: c.host + ' \u00b7 ' + (said[c.choice] || c.choice), tap: () => forget(c.host) })),
      pillsFirst: true,
      also: list.length > 1 ? { label: 'FORGET ALL', tap: () => forget('') } : null,
    });
  }

  /* A payment to this phone's Ecash ID that every check on the phone has passed, while the mint swaps it: said at once,
   * as arriving and never as received. The money is not counted until the swap lands, and PAYMENT RECEIVED follows
   * then (`_onCashuIdPaid`). Three to six seconds sooner than that, which is the mint's check and swap over Tor. */
  cidArrivingSaid(v) {
    /* Never in the till, the keeper's or a cashier's: "21 sats is arriving" over its QR reads as the sale coming in, and it is
     * this phone's own money by a way no till takes. Its PAYMENT RECEIVED waits there too (26m-till.js `tillHoldsPaid`, neon audit FOXY-HIGH-15). */
    if (this.state && this.state.till) { console.log('[foxy] ecash id: a payment arriving, not said over the till'); return; }
    const unit = v && v.unit === 'usd' ? 'usd' : 'sat';
    const amount = Math.max(0, Math.round(Number(v && v.amount) || 0));
    if (!amount) return;
    const who = String((v && v.name) || '').trim();
    this.toast(this.stageMoney(amount, unit) + (who ? ' from ' + who : '') + ' is arriving');
  }

  /* On every return to the foreground (`inboxWake`): the phone closed the Ecash ID's inbox as Foxy went away. */
  cidWake() {
    const W = window.FoxyWallet;
    if (!W) return;
    // a payment taken in: the balance and the history read again, which raise PAYMENT RECEIVED as for any payment
    W._onCashuIdPaid = () => { this.refreshBalance(); this.loadHistory(); };
    // one checked on this phone and being swapped at the mint: said at once, as arriving (`cidArrivingSaid`)
    W._onCashuIdArriving = (v) => this.cidArrivingSaid(v);
    // a payment at a mint this phone does not use, waiting for an answer: the card, and its row in HISTORY
    W._onCashuIdOffer = (v) => { this.loadHistory(); this.cidOfferCard(v); };
    // a payment locked to the ID key itself, unblinded: asked, never signed for by itself
    W._onCashuIdUnblinded = (v) => this.cidBareCard(v);
    // (the listening opened again waits while a card's sheet is up: `cardAfter`)
    const listen = () => {
      try { if (W.cashuIdListen) Promise.resolve(W.cashuIdListen()).catch(() => {}); } catch (e) {}
      try { if (W.cashuIdDeliver) Promise.resolve(W.cashuIdDeliver()).catch(() => {}); } catch (e) {}
    };
    if (W.cardAfter) W.cardAfter(listen); else listen();
  }
