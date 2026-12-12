  /* ---- the Ecash ID: MY ECASH ID, a contact added by paste, a contact paid ---------------------------------------------
   *
   * The wallet's half is 08e-cashu-id.js and docs/ECASH-ID.md. Here:
   *
   *   MY ECASH ID (the menu's ECASH ID button, and home's round button at the top left)
   *                                the stage screen that shows a code to be scanned (`stageScreen`), the ID string as the
   *                                code. A visit shows the last ID again until a payment has come to it, then the next
   *                                fresh one from the same words (`cashuIdNext`): X, the title and HISTORY (MY IDS) at the
   *                                top, the keeper's words, the code, its name with a pencil that renames it, and SHARE.
   *   MY IDS ..................... every ID made on this phone, newest first, four to a card with MORE: its name, when it
   *                                was made and what it received (`cidListOpen`). Tapped, HISTORY with only that ID's
   *                                receives (`cidIdHistory`), its name at the top, ALL PAYMENTS back to the whole list, and
   *                                a row that shows its code again to share or rename (`cidShowKept`).
   *   a pasted or scanned ID ..... paid (the keeper, 2026-12-11, `cidPayAsk`): a contact already → SET AMOUNT for them; a new
   *                                one → NAME THIS CONTACT? (the name may be left empty: "Ecash ID"), kept, then SET AMOUNT.
   *                                Your own is said to be yours, a mistyped one is refused ("That is not an Ecash ID.").
   *   added only ................. the empty CONTACTS' PASTE and SCAN (`ctAddAsk`): an Ecash ID or a Lightning address /
   *                                LNURL, named and kept, and nothing paid.
   *   paying one ................. CONTACTS (from SEND or the menu) → SET AMOUNT → CURRENCY where both balances can pay
   *                                (`cidNext`) → the confirmation, which says once that the money comes back after thirty
   *                                days if it is not collected → sent over Nostr.
   *   money at another mint ...... PAID AT ANOTHER MINT, a card with three answers (`cidOfferCard`): BRING IT HOME (its fee
   *                                under it, or why it cannot be done), KEEP IT THERE, and SEND IT BACK where the payer proved
   *                                who it is; a tick remembers the answer for that mint. Not answered, it is a row in HISTORY
   *                                (`cidWaitingRows`) that opens the card again; SETTINGS > OTHER MINTS lists and forgets the
   *                                remembered answers (`cidChoicesCard`).
   *   paid to the ID key itself .. PAID TO YOUR ID KEY (`cidBareCard`): LEAVE IT, the default, or TAKE IT ANYWAY, which has
   *                                the ID key itself sign for that one delivery.
   *
   * The payment is made at the mint this phone is on, from the balance chosen after the amount (`cidNext`). */

  /* MY ECASH ID: the code, once the phone has given its two keys. Opening it is what makes this phone listen for payments
   * to it (`cashuIdShown`): an ID nobody was shown has nothing to listen for. The screen is up at once with the loading
   * code in the QR's place (`qrLoadingSrc`), and its X while it reads is CANCEL. */
  cidShow() {
    const W = window.FoxyWallet;
    if (!W || !W.cashuIdMine) { this.toast('This Foxy has no Ecash ID.', true); return; }
    const run = (this._cidShowRun = (this._cidShowRun || 0) + 1);
    this.cidScreen({ loading: true, close: () => { if (this._cidShowRun === run) this._cidShowRun = 0; } });
    // a visit: the unpaid ID again, or the next fresh one, its index written down before it is drawn (08e-cashu-id.js `cidVisit`)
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
   * shown. The keeper's layout (2026-11-27), in the look of RECEIVE INVOICE: X at the top left (closes), the title, HISTORY
   * at the top right (MY IDS behind the phone's lock, `cidListGate`), the line under them, the keeper's words, the code as
   * RECEIVE INVOICE draws its own, the ID's name under it ("Ecash ID 14" with none given) with the pencil that renames it
   * (`cidKeepAsk`), and SHARE at the bottom. Without `v`, no name row. */
  cidShowCode(text, v) {
    const W = window.FoxyWallet;
    const share = () => { if (!W || !W.share || !W.share(String(text))) this.toast('Sharing is not available here.', true); };
    this.cidScreen({
      text: String(text),
      name: v ? (String(v.name || '') || 'Ecash ID ' + v.index) : '',
      rename: v ? () => this.cidKeepAsk(text, v) : null,
      share: share,
    });
  }

  /* MY ECASH ID drawn: a stage (`#foxy-stage`, kind 'cashuId', so `hideStage`, `stageUp` and the menu's return work as
   * for any stage) built from RECEIVE INVOICE's own parts, as the confirm template draws them (build/markup.html): its
   * round header buttons, title and line, SET AMOUNT's question for the words under them, its QR frame, the NOTE button's
   * pencil, and its big SHARE. The stage sits over the app, outside its themed box, so it takes the app's theme and
   * accent from that box (`data-foxy-theme`, the `--*-set` colours). `o`: { text, name, rename, share } or { loading,
   * close }. */
  cidScreen(o) {
    const _tx = (s) => (typeof s === 'string' && typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(s) : s);
    const W = window.FoxyWallet;
    this.hideStage();
    const kind = 'cashuId';
    const el = (tag, style, attrs) => {
      const d = document.createElement(tag);
      if (style) d.style.cssText = style;
      Object.keys(attrs || {}).forEach((k) => d.setAttribute(k, attrs[k]));
      return d;
    };
    const svg = (size, stroke, width, paths) => '<svg width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="'
      + stroke + '" stroke-width="' + width + '" stroke-linecap="round" stroke-linejoin="round">'
      + paths.map((d) => '<path d="' + d + '"></path>').join('') + '</svg>';
    const press = (node, go) => {
      node.addEventListener('click', go);
      node.addEventListener('pointerdown', () => { node.style.opacity = '0.55'; });
      ['pointerup', 'pointerleave', 'pointercancel'].forEach((e) => node.addEventListener(e, () => { node.style.opacity = ''; }));
    };
    const themed = document.querySelector('[data-foxy-theme="dark"],[data-foxy-theme="light"]');
    const root = el('div', 'position:fixed;inset:0;z-index:2147483300;display:flex;flex-direction:column;overflow:hidden;'
      + 'background:var(--bg);font-family:SatSymbol,Figtree,system-ui,sans-serif;animation:foxyIn .22s ease;'
      + String((themed && themed.getAttribute('style')) || '').split(';').filter((d) => /^\s*--[a-z-]+-set\s*:/.test(d)).join(';'),
    { id: 'foxy-stage', 'data-stage': kind, 'data-foxy-theme': (themed && themed.getAttribute('data-foxy-theme')) || 'dark' });
    const close = () => { this.hideStage(kind); if (typeof o.close === 'function') o.close(); };

    // the header: X, the title, HISTORY (RECEIVE INVOICE's round buttons; HISTORY's clock is the till's, `amtHistPath`)
    const CHIP = 'flex:none;width:52px;height:52px;border-radius:50%;background:linear-gradient(180deg,var(--lift),var(--sink)),var(--chip);'
      + 'border-top:1px solid var(--lift-edge);display:flex;align-items:center;justify-content:center;cursor:pointer;box-sizing:border-box;'
      + 'box-shadow:inset 0 2px 0 var(--lift-edge),inset 0 -3px 0 var(--sink-edge),0 8px 16px rgba(0,0,0,.34)';
    const head = el('div', 'background:var(--bg);padding:56px 22px 0;box-sizing:border-box;flex:none;display:flex;flex-direction:column');
    const row = el('div', 'display:flex;flex-direction:row;align-items:center;justify-content:space-around;gap:12px');
    const x = el('div', CHIP, { role: 'button', 'aria-label': _tx('Close'), 'data-cid-close': '1' });
    x.innerHTML = svg(22, 'var(--ink)', '2.2', ['M6 6l12 12M18 6L6 18']);
    press(x, close);
    const title = el('div', 'flex:1;min-width:0;font-size:22px;font-weight:800;letter-spacing:-0.022em;color:var(--ink);text-align:center;'
      + 'white-space:nowrap;line-height:1.25');
    title.textContent = _tx('MY ECASH ID');
    const hist = el('div', CHIP + (o.loading ? ';visibility:hidden' : ''), { role: 'button', 'aria-label': _tx('History'), 'data-cid-history': '1' });
    hist.innerHTML = svg(22, 'var(--ink)', '2', ['M12 7v5l3.5 2M12 3.5a8.5 8.5 0 1 0 8.5 8.5A8.5 8.5 0 0 0 12 3.5Z']);
    // over this screen, as VIEW ALL IDS was under it: closed, the code is still here; an ID tapped, its HISTORY (`cidIdHistory`)
    if (!o.loading) press(hist, () => this.cidListGate());
    row.appendChild(x); row.appendChild(title); row.appendChild(hist);
    head.appendChild(row);
    root.appendChild(head);

    // the line, the keeper's words, the code, the name and its pencil
    const body = el('div', 'flex:1;min-height:0;display:flex;flex-direction:column;padding:0 26px');
    body.appendChild(el('div', 'flex:none;height:1px;background:rgba(var(--ink-rgb),.1);margin:16px 0 0'));
    const words = el('div', 'flex:none;padding:14px 0 8px;font-size:22px;font-weight:600;letter-spacing:-0.005em;color:var(--ink);text-align:center');
    words.textContent = _tx('Share this with someone, and they can pay you at any time.');
    body.appendChild(words);
    const frame = el('div', 'align-self:center;width:min(330px,100%,42vh);height:min(330px,100%,42vh);flex:none;border-radius:22px;'
      + 'background:var(--bg);padding:6px;box-sizing:border-box;margin-top:auto;position:relative;box-shadow:0 8px 22px rgba(var(--bg-rgb),.36)');
    const img = el('img', 'width:100%;height:100%;object-fit:contain;display:block;border-radius:6px',
      { 'data-stage-qr': '1', alt: _tx('MY ECASH ID') });
    frame.appendChild(img);
    body.appendChild(frame);
    const nameRow = el('div', 'align-self:center;max-width:100%;display:flex;align-items:center;justify-content:center;gap:14px;'
      + 'margin-top:18px;margin-bottom:auto;min-height:44px;padding-bottom:6px');
    if (o.name) {
      const name = el('div', 'min-width:0;font-size:22px;font-weight:800;letter-spacing:-0.02em;color:var(--ink);white-space:nowrap;'
        + 'overflow:hidden;text-overflow:ellipsis', { 'data-cid-name': '1' });
      name.textContent = o.name;   // the keeper's own words, or "Ecash ID 14": never translated, as MY IDS shows it
      nameRow.appendChild(name);
      if (typeof o.rename === 'function') {
        // RECEIVE INVOICE's NOTE button, the pencil on the ink circle, at the name's height
        const pen = el('div', 'flex:none;width:44px;height:44px;border-radius:50%;background:var(--ink);display:flex;align-items:center;'
          + 'justify-content:center;box-sizing:border-box;cursor:pointer', { role: 'button', 'aria-label': _tx('RENAME'), 'data-cid-rename': '1' });
        pen.innerHTML = svg(20, 'var(--bg)', '1.9', ['M16.4 3.9a2.2 2.2 0 0 1 3.1 3.1L9 17.5l-4.2 1.1 1.1-4.2z']);
        press(pen, () => o.rename());
        nameRow.appendChild(pen);
      }
    }
    body.appendChild(nameRow);
    root.appendChild(body);

    // SHARE, RECEIVE INVOICE's own (the fur, the shine)
    // (the bottom inset said apart: a reader with no env() keeps the 26px)
    const foot = el('div', 'flex:none;align-self:stretch;padding:7px 28px 26px;padding-bottom:calc(26px + env(safe-area-inset-bottom));box-sizing:border-box');
    const big = el('div', 'height:60px;border-radius:30px;background-color:var(--acc);background-image:radial-gradient(120% 84% at 26% 0%,'
      + 'rgba(255,240,220,.26),rgba(255,240,220,0) 62%),linear-gradient(168deg,rgba(247,154,60,.62),rgba(232,98,42,.72) 48%,'
      + "rgba(194,74,27,.78)),url('foxy-fur.webp');background-repeat:no-repeat,no-repeat,no-repeat;background-size:auto,auto,150% auto;"
      + 'background-position:center,center,50% 34%;position:relative;overflow:hidden;isolation:isolate;display:flex;align-items:center;'
      + 'justify-content:center;font-family:SatSymbol,Sora,sans-serif;font-size:22px;font-weight:800;letter-spacing:0.02em;color:#fff;'
      + 'cursor:pointer;box-shadow:inset 0 2px 0 rgba(255,255,255,.4),inset 0 -4px 0 rgba(0,0,0,.16),0 12px 24px rgba(var(--acc-rgb),.34)'
      + (o.loading ? ';opacity:.4' : ''), { class: 'fxShine fxShine1', role: 'button' });
    big.textContent = _tx('SHARE');
    if (!o.loading) press(big, () => o.share());
    foot.appendChild(big);
    root.appendChild(foot);

    document.body.appendChild(root);
    if (this.syncPreview) this.syncPreview();
    console.log('[foxy] screen: ' + kind + (o.text ? ', with a code of ' + o.text.length + ' chars' : ', reading it'));
    const src = o.loading ? (this.qrLoadingSrc ? this.qrLoadingSrc() : '') : (W && W.qr ? W.qr(o.text) : '');
    if (src) img.setAttribute('src', src);
  }

  /* NAME THIS ID? (the pencil): a field, SAVE and CANCEL, as NAME THIS CONTACT? is. Saved, the screen under the card says
   * its name, and so does MY IDS. A payment to the contact of that name names this ID; a payment to a contact with no ID
   * named for them names none (08e-cashu-id.js, `cidPayAs`), so the card says how to link the two. */
  cidKeepAsk(text, v) {
    const W = window.FoxyWallet;
    if (!W || !W.cashuIdName) return;
    const had = String(v.name || '');
    const link = ' Name it as you named them in your contacts, and what you send them comes from this ID.';
    this.blockedCard('cidKeep', {
      tone: 'ask', title: 'NAME THIS ID?',
      // (a visit shows this ID again until it is paid, so it is no longer said that each visit shows a new one)
      reason: (had ? 'A new name replaces ' + had + '.'
        : 'Name this one for who has it, or what it is for (a tip jar, a friend).') + link,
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

  /* HISTORY on MY ECASH ID (VIEW ALL IDS before 2026-11-27): the names of this phone's IDs and what each received are behind the lock it has (the keeper, 2026-11-13: a
   * phone taken from its owner should not read like a ledger of who paid which ID). Face ID where FACE ID LOCK is on, else
   * the PIN pad where SET PIN is on, as adding a mint asks (09-melt-paste-switch.js `mintGate`, 26m-till.js `lockAsk`). With
   * no lock nothing is asked. Asked at every tap of it; MORE and an ID's own HISTORY, opened from the list, ask nothing
   * more. Given up, the person stays on MY ECASH ID. */
  cidListGate() {
    const W = window.FoxyWallet;
    const go = () => this.cidListOpen();
    const pinSet = !!(W && W.pinIsSet && W.pinIsSet());
    const face = !!(W && W.faceLock && W.faceLock() && W.biometric);
    if (!W || !W.screenLocked || !W.screenLocked() || (!pinSet && !face) || !this.lockAsk) { go(); return; }
    return this.lockAsk(go, 'To see your Ecash IDs.', () => {});
  }

  /* MY IDS: every ID made on this phone, newest first, as a full screen that scrolls (SWITCH MINT's screen of tiles in its
   * own mode, `cidList`, as MY CARDS is: 27-render-mints-restore-backup.js, `cidListVals`). It was four to a popup card with
   * MORE for the rest. A tile: its name, or "Ecash ID 7"; when it was made; what it received, from the same rows its own
   * HISTORY shows (`cashuIdReceived`). Tapped, that HISTORY (`cidIdHistory`), and back from there is this list again, with
   * no lock asked a second time.
   *
   * The screen is set first and MY ECASH ID's stage taken down after: taken down while home was still the screen, the
   * menu it was opened from (`menuReturnSoon`) would open over MY IDS. */
  cidListOpen() {
    const W = window.FoxyWallet;
    let list = [];
    try { list = (W && W.cashuIdList) ? W.cashuIdList() : []; } catch (e) { list = []; }
    if (!list.length) { this.toast('No Ecash ID is shown on this phone yet.'); return; }
    this.goSwitchMint({ cidList: true, open0: false });
    if (this.hideStage) this.hideStage('cashuId');
  }

  // MY IDS' values for the mint list's screen (`renderMints`): { rows, line }
  cidListVals() {
    const W = window.FoxyWallet;
    let list = [], got = {};
    try { list = (W && W.cashuIdList) ? W.cashuIdList() : []; } catch (e) { list = []; }
    try { got = (W && W.cashuIdReceived) ? W.cashuIdReceived() || {} : {}; } catch (e) { got = {}; }
    const tx = (t) => (typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(t) : t);
    return {
      line: 'Every Ecash ID shown on this phone, newest first. Tap one for the payments it received.',
      rows: list.map((x) => {
        const name = String(x.name);
        return {
          name: name, host: tx(this.cidMadeText(x)), big: name.toUpperCase(),
          lineBal: true, lineWait: false, lineFee: false,
          balSym: false, balMain: tx(this.cidGotText(got[x.index] || [])), balAbout: '', balAboutShown: false,
          wait: '', fee: '', feeNote: '', feeNoteShown: false,
          linePad: '12px', nameSize: '32px', hostSize: '16px', pad: '20px 22px', radius: '26px', gap: '14px',
          edge: '1px', dim: '1', down: false, downText: '', warn: false, warnText: '', warnInk: '',
          initial: name.slice(0, 1).toUpperCase(), tint: 'var(--chip)', logo: 'none',
          here: false, notHere: true, picShown: false, picDesign: '', picBg: 'transparent',
          trash: false, trashTap: () => {}, text: '', ink: 'var(--ink)', busy: false,
          bg: 'var(--surface)', border: 'rgba(var(--ink-rgb),.12)',
          tap: () => this.cidIdHistory(x.index),
        };
      }),
    };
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

  /* The row above an ID's payments in its own HISTORY: its code again, to share or rename (`cidShowKept`), in the
   * shape of the rows above a card's payments (26f-flashcard.js `fcHistNotes`). */
  cidHistNotes(k) {
    return [{ kind: 'cid', name: 'Show this Ecash ID', initial: '#', amtText: '', amtColor: 'var(--ink)', amtSub: '', line3: '',
      balText: '', line2: 'Share it, rename it', line2Color: 'rgba(var(--ink-rgb),.5)', line2Weight: '500',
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

  /* An ID shown again (from its HISTORY): the same screen with its name and the pencil. It counts as shown; no counter
   * moves. */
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

  /* The paste card's NEXT, on the empty CONTACTS when the phone has no clipboard to read: added as PASTE adds it (`ctAddAsk`). */
  cidPasteAsk() { this.cidPasteCard('cidPaste', (text) => this.ctAddAsk(text)); }

  /* PASTE, on the empty CONTACTS: the clipboard read through the bridge, as home's PASTE reads it (iOS asks its paste
   * question there), and what is on it added as a contact (`ctAddAsk`). A clipboard with nothing to add is THAT WON'T
   * WORK; a page with no clipboard to read gets the card with a field. */
  cidClipboardAdd() {
    const W = window.FoxyWallet;
    if (!W || !W.clipboard) { this.cidPasteAsk(); return; }
    // one read at a time, its answer only on this screen and visit (09-melt-paste-switch.js `pasteTicket`)
    const ticket = this.pasteTicket();
    if (!ticket) return;
    Promise.resolve(W.clipboard()).then((text) => {
      if (!this.pasteDone(ticket)) return;
      this.ctAddAsk(text);
    }, () => { if (this.pasteDone(ticket)) this.toast('Could not read the clipboard.', true); });
  }

  /* SCAN, on the empty CONTACTS: the camera, and what it read added as a contact (`ctAddAsk`). */
  cidScanAsk() {
    const W = window.FoxyWallet;
    if (!W || !W.scan) return;
    Promise.resolve(W.scan('Scan an Ecash ID')).then((text) => { if (String(text || '').trim()) this.ctAddAsk(text); }).catch(() => {});
  }

  /* A contact added from the empty CONTACTS (the keeper, 2026-12-11), and nothing paid: the first ecashid1 (or old foxyid1)
   * string in the text to NAME THIS CONTACT? (`cidAddAsk`); else a Lightning address or LNURL, named (its name before the @
   * to start from) and kept in the book as paying one keeps it (`remember`); anything else THAT WON'T WORK, in the words
   * the paste of an ID has always had. */
  ctAddAsk(text) {
    const W = window.FoxyWallet;
    const raw = String(text || '').trim();
    const m = /(?:ecash|foxy)id1[A-Za-z0-9_-]+/.exec(raw);
    if (m) return this.cidAddAsk(m[0]);
    const t = raw.replace(/^lightning:/i, '');
    let kind = '';
    try { kind = (W && W.classify && t) ? W.classify(t) : ''; } catch (e) { kind = ''; }
    if (kind === 'lnurl' && W.remember) {
      const known = ((W.book && W.book()) || []).filter((c) => c && !c.cid && String(c.handle).toLowerCase() === t.toLowerCase())[0];
      this.blockedCard('ctName', {
        tone: 'ask', title: 'NAME THIS CONTACT?',
        reason: known ? 'A new name replaces ' + this.legacyName(known.name) + '.' : 'A Lightning address. Give it a name to find it in your contacts.',
        field: { value: known ? String(known.name || '') : (t.indexOf('@') > 0 ? t.split('@')[0] : ''), placeholder: 'Name', max: 40 },
        retry: 'SAVE',
        go: (name) => {
          const clean = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 40);
          let list = null;
          try { list = W.remember(t, clean || undefined); } catch (e) { list = null; }
          if (!list) { this.toast('That contact could not be changed.', true); return; }
          const kept = (list || []).filter((c) => c && String(c.handle).toLowerCase() === t.toLowerCase())[0];
          this.setState({ contacts: (W.book && W.book()) || list, book: (W.book && W.book()) || list });
          this.toast(((kept && kept.name) || clean || t) + ' is in your contacts');
        },
        shut: { label: 'CANCEL' },
      });
      return true;
    }
    this.blockedCard('cidBad', {
      tone: 'warn', title: 'THAT WON\u2019T WORK',
      reason: raw ? 'That is not an Ecash ID.' : 'Nothing on the clipboard.',
      chip: 'Ask them to share it again.',
    });
    return false;
  }

  /* An Ecash ID pasted or scanned to SEND or home's SCAN (`acceptTarget`): paying that person (the keeper, 2026-12-11).
   * A contact already: SET AMOUNT for them, under the name they have. A new one: NAME THIS CONTACT? first, kept under the
   * name typed (or "Ecash ID", left empty), then SET AMOUNT. CANCEL keeps nothing and pays nothing. Your own, and one that
   * is not an ID, are said as an add says them (`cidAddAsk`). */
  cidPayAsk(text) {
    const W = window.FoxyWallet;
    if (!W || !W.cashuIdCheck) return false;
    const t = String(text || '').trim();
    const from = this.state.screen;
    Promise.resolve(W.cashuIdCheck(t)).then((r) => {
      /* (outside audit 2, low) The check is a wait: the phone may have locked, or the person moved on, while it ran. Then
       * nothing opens. */
      if (this._pinLocked || this.state.screen !== from) { console.log('[foxy] ecash id: read after the screen changed; nothing opened'); return; }
      if (r.own) { this.cidOwnCard(); return; }
      const known = ((W.book && W.book()) || []).filter((c) => c && c.cid && c.cid.id === r.id)[0];
      /* (outside audit 2, low) A contact already, its ID now carrying another delivery key (signed by its own ID key, or
       * `cashuIdCheck` would have refused it): kept first, so the payment goes to the key they use now. */
      if (known && r.nostr && known.cid.nostr && known.cid.nostr !== r.nostr && W.cashuIdAdd) {
        // (outside audit #3, iOS LOW) the keeping is a wait too: locked or moved on meanwhile, the contact is kept and nothing opens
        const moved = () => this._pinLocked || this.state.screen !== from;
        Promise.resolve(W.cashuIdAdd(t, known.name || 'Ecash ID')).then((c) => {
          this.setState({ contacts: (W.book && W.book()) || this.state.contacts });
          if (moved()) return;
          this.cidPayStart(Object.assign({}, known, c || {}, { handle: (c && c.handle) || t }));
        }).catch((e) => { if (!moved()) this.cidBadCard(e); });
        return;
      }
      if (known) { this.cidPayStart(known); return; }
      this.blockedCard('cidName', {
        tone: 'ask', title: 'NAME THIS CONTACT?',
        reason: 'An Ecash ID from another Foxy. Give it a name to find it in your contacts.',
        detail: this.cidPrintLine(r.text || t),
        field: { value: '', placeholder: 'Name', max: 40 },
        retry: 'NEXT',
        go: (name) => this.cidAddGo(t, String(name || '').trim() || 'Ecash ID', (c) => this.cidPayStart(c)),
        shut: { label: 'CANCEL' },
      });
    }).catch((e) => { if (!(this._pinLocked || this.state.screen !== from)) this.cidBadCard(e); });
    return true;
  }

  cidOwnCard() {
    this.blockedCard('cidOwn', {
      tone: 'warn', title: 'THIS IS YOUR ECASH ID',
      reason: 'Share it with someone else so they can add you and pay you.',
    });
  }

  cidBadCard(e) {
    const W = window.FoxyWallet;
    this.blockedCard('cidBad', {
      tone: 'warn', title: 'THAT WON’T WORK',
      reason: ((W && W.reason) ? W.reason(e) : String((e && e.message) || e)) || 'That is not an Ecash ID.',
      chip: 'Ask them to share it again.',
    });
  }

  /* An Ecash ID to add only (the empty CONTACTS' PASTE and SCAN, `ctAddAsk`; a card's SEND): NAME THIS CONTACT?, or why not. */
  cidAddAsk(text) {
    const W = window.FoxyWallet;
    if (!W || !W.cashuIdCheck) return false;
    const t = String(text || '').trim();
    Promise.resolve(W.cashuIdCheck(t)).then((r) => {
      if (r.own) { this.cidOwnCard(); return; }
      this.cidNameAsk(t, r.name || '', r.text || t);
    }).catch((e) => this.cidBadCard(e));
    return true;
  }

  /* The name card: a field, SAVE and CANCEL. An ID already a contact starts from its name, and saving renames it. */
  cidNameAsk(text, known, shown) {
    this.blockedCard('cidName', {
      tone: 'ask', title: 'NAME THIS CONTACT?',
      reason: known ? 'You have this Ecash ID as ' + known + '. A new name replaces it.'
        : 'An Ecash ID from another Foxy. Give it a name to find it in your contacts.',
      detail: this.cidPrintLine(shown || text),
      field: { value: known || '', placeholder: 'Name', max: 40 },
      retry: 'SAVE',
      go: (name) => this.cidAddGo(text, name),
      shut: { label: 'CANCEL' },
    });
  }

  /* Kept under `name`; `then(contact)` after, where the add goes on to pay them (`cidPayAsk`). */
  cidAddGo(text, name, then, sure) {
    const W = window.FoxyWallet;
    const clean = String(name || '').trim();
    if (!clean) { this.toast('Give it a name first.', true); this.cidNameAsk(text, ''); return; }
    // (outside audit 2, M1) another Ecash ID already has this name: both fingerprints, and the person decides
    const same = sure ? null : this.cidSameName(text, clean);
    if (same) { this.cidSameNameCard(text, clean, same, then); return; }
    Promise.resolve(W.cashuIdAdd(text, clean)).then((c) => {
      this.setState({ contacts: (W.book && W.book()) || this.state.contacts });
      this.toast((c && c.name ? c.name : clean) + ' is in your contacts');
      if (typeof then === 'function') then(Object.assign({ handle: text, name: clean }, c || {}));
    }).catch((e) => this.toast(W.reason ? W.reason(e) : String((e && e.message) || e), true));
  }

  /* (outside audit 2, M1) The contact that is another Ecash ID under the same name as `name` (as the contacts keep names,
   * any case), or null. "Ecash ID", the name left empty, is told apart by its fingerprint in CONTACTS already. */
  cidSameName(text, name) {
    const W = window.FoxyWallet;
    const clean = (n) => String(W && W.cashuIdCleanName ? W.cashuIdCleanName(n) : String(n || '').trim()).toLowerCase();
    const want = clean(name);
    if (!want || want === 'ecash id') return null;
    const r = W && W.cashuIdDecode ? W.cashuIdDecode(text) : null;
    if (!r || !r.id) return null;
    return ((W.book && W.book()) || []).filter((c) => c && c.cid && c.cid.id && c.cid.id !== r.id && clean(this.legacyName(c.name)) === want)[0] || null;
  }

  /* SAME NAME: the new ID's fingerprint and the saved one's, in the grey line under the words; KEEP BOTH saves it (and goes
   * on to pay where the add was to pay), CANCEL keeps nothing. */
  cidSameNameCard(text, name, other, then) {
    const mine = this.cidPrint(text), theirs = this.cidPrint((other.cid && other.cid.id) || other.handle);
    this.blockedCard('cidSameName', {
      tone: 'warn', title: 'SAME NAME',
      reason: 'You already have a contact called ' + name + ', with a different Ecash ID. Check the two before you pay. The new one is first.',
      detail: (mine ? 'Ecash ID ' + mine : '') + '\n' + name + ': Ecash ID ' + theirs,
      retry: 'KEEP BOTH',
      go: () => this.cidAddGo(text, name, then, true),
      shut: { label: 'CANCEL' },
    });
  }

  /* A contact that is an Ecash ID, tapped: SET AMOUNT for it, typed in dollars first; which balance pays is asked after it (`cidNext`). */
  cidPayStart(c) {
    if (this.offlineNow && this.offlineNow()) { this.offlineNo('Paying a contact'); return; }
    this.setState(p => ({
      screen: 'amount', stack: p.stack.concat([p.screen]), flow: 'send',
      recipient: String(c.handle || ''), recipientKind: 'cashuid', recipientName: this.legacyName(c.name || 'Ecash ID'),
      asset: '', network: '', amount: '', unit: 'USD', ctSearch: false,
      wallet: '', walletAuto: false, walletTapped: false, feeQ: null, cidBusy: false, cidErr: '',
    }));
  }

  /* An Ecash ID's fingerprint (the review of 2026-12-11, LOW-1 and LOW-2; outside audit 2, M1): 12 characters from SHA-256 of
   * its ID key, "k3Xq 9aB2 Lm0p" (the wallet's `cashuIdPrint`), from the ID string or the ID key a contact keeps, so nothing
   * more is stored. It was the string's last six characters, which a forger could match. Said on NAME THIS CONTACT?, under
   * RECEIVER on the confirmation, beside a contact still called "Ecash ID" in CONTACTS, and on SAME NAME, so a pasted ID that
   * is not the one expected, or two left unnamed, can be told apart. */
  cidPrint(text) {
    const W = window.FoxyWallet;
    try { return W && W.cashuIdPrint ? String(W.cashuIdPrint(text) || '') : ''; } catch (e) { return ''; }
  }

  // the line on NAME THIS CONTACT?: "Ecash ID k3Xq 9aB2 Lm0p" (the brand words, as every language keeps them)
  cidPrintLine(text) { const p = this.cidPrint(text); return p ? 'Ecash ID ' + p : ''; }

  /* A contact's name in CONTACTS: its own, or "Ecash ID k3Xq 9aB2 Lm0p" for one still called by the default name (compared as
   * the contacts clean names, so one with an invisible character after it is the default name too: outside audit 2, M2); and
   * where two Ecash IDs share a name (kept after SAME NAME), each with its fingerprint after it. */
  cidRowName(c) {
    const W = window.FoxyWallet;
    const n = this.legacyName(c && (c.name || c.handle));
    if (!(c && c.cid)) return n;
    const clean = (v) => String(W && W.cashuIdCleanName ? W.cashuIdCleanName(v) : String(v || '').trim());
    const plain = clean(n);
    const key = (c.cid && c.cid.id) || c.handle;
    if (plain === 'Ecash ID') return this.cidPrintLine(key) || n;
    const book = (W && W.book && W.book()) || this.state.contacts || [];
    const twin = book.some((o) => o && o.cid && o.cid.id && o.cid.id !== c.cid.id && clean(this.legacyName(o.name)).toLowerCase() === plain.toLowerCase());
    const p = twin ? this.cidPrint(key) : '';
    return p ? plain + ' \u00b7 ' + p : plain;
  }

  // what the keypad says above the amount for a contact being paid
  cidAmountQuestion() { return 'How much to send to ' + (this.state.recipientName || 'them') + '?'; }

  /* NEXT on SET AMOUNT (the keeper, 2026-12-11: the amount first, then the currency): the figure typed, in each balance
   * (`fcAddWhich` works it out the same way: dollars typed are exact cents, sats typed exact sats, and the other at this
   * phone's price). At a mint with two balances, CURRENCY asks which pays where both can (the card's question screen,
   * `fcPickUnit`, back to SET AMOUNT); one that alone can pays with nothing asked; neither, the confirmation says NOT ENOUGH.
   * A balance picked by hand on SET AMOUNT is kept. */
  cidNext() {
    const s = this.state;
    const fig = { usd: this.centsTyped ? this.centsTyped() : 0, sat: this.wantedSats() };
    if (!(fig.usd > 0) && !(fig.sat > 0)) { this.toast('Type an amount first.', true); return; }
    /* (outside audit 2, M3a; review F1) Typed in one unit and paid from the other balance (dollars typed and sats paying, or
     * sats typed and dollars paying): what leaves comes from the price a Lightning payment typed in dollars is held to
     * (`agreedRate`, as `checkSendPrice`), never the price shown, and PAY waits for it (`cidCheckPrice`). Typed in the unit
     * that pays, it is exact and needs no price. What was typed is kept (`cidTyped`) for the confirmation's headline. */
    const typedUsd = s.unit !== 'SATS';
    const typed = typedUsd ? { unit: 'usd', amount: Math.round((parseFloat(s.amount) || 0) * 100) } : { unit: 'sat', amount: fig.sat };
    const confirmIn = (u) => {
      const check = (u === 'sat') === typedUsd;
      this.setState(p => ({ screen: 'cidConfirm', stack: p.stack.concat([p.screen]), cidAmount: check ? 0 : fig[u], cidUnit: u,
        cidPrice: check ? 'checking' : null, cidTyped: check ? typed : null, cidPx: 0, cidBusy: false, cidErr: '' }));
      if (check) this.cidCheckPrice();
    };
    const two = !!(this.twoUnitsOn && this.twoUnitsOn());
    if (!two) { confirmIn('sat'); return; }
    if (s.walletTapped && (s.wallet === 'usd' || s.wallet === 'sat')) { confirmIn(s.wallet); return; }
    const pills = this.homePills ? this.homePills() : ['usd', 'sat'];
    const can = ['usd', 'sat'].filter((u) => pills.indexOf(u) >= 0 && this.cidCovers(u, fig[u]));
    if (can.length === 1) { confirmIn(can[0]); return; }
    if (!can.length || !this.fcPickUnit) {
      // neither: the one the figure was typed in where it is held, so NOT ENOUGH speaks of it
      confirmIn(s.unit === 'SATS' || !(this.unitBalance('usd') > 0) ? 'sat' : 'usd');
      return;
    }
    this.fcPickUnit({ question: 'What do you want to send?', foot: '' }, (u) => setTimeout(() => confirmIn(u === 'usd' ? 'usd' : 'sat'), 0));
  }

  /* (outside audit 2, M3a) The sats for a dollar amount paid from the bitcoin balance: the price two sources agree on
   * (`agreedRate`; at a mint taking Flash's, Flash's and one market source within 2%), asked as the confirmation opens, as
   * `checkSendPrice` asks it for Lightning. Until it lands PAY is grey; if it cannot be agreed, the confirmation says so and
   * offers TRY AGAIN. */
  cidCheckPrice() {
    const W = window.FoxyWallet;
    const t = this.state.cidTyped || { unit: 'usd', amount: Math.round((parseFloat(this.state.amount) || 0) * 100) };
    const toUsd = this.state.cidUnit === 'usd';
    const run = this._cidPriceRun = (this._cidPriceRun || 0) + 1;
    this.setState({ cidAmount: 0, cidPrice: 'checking' });
    if (!W || !W.agreedRate) { this.setState({ cidPrice: 'failed' }); return; }
    Promise.resolve(W.agreedRate()).then(px => {
      if (run !== this._cidPriceRun || this.state.screen !== 'cidConfirm') return;
      // sats typed, dollars paying: cents at the agreed price (review F1); dollars typed, sats paying: sats at it
      const out = !(px > 0) ? 0 : toUsd ? Math.round(t.amount / 1e8 * px * 100) : Math.round(t.amount / 100 / px * 1e8);
      this.setState(out > 0 ? { cidAmount: out, cidPrice: 'agreed', cidPx: px } : { cidPrice: 'failed' });
    }, e => {
      if (run !== this._cidPriceRun || this.state.screen !== 'cidConfirm') return;
      console.warn('[foxy] ecash id price:', e && e.message);
      this.setState({ cidPrice: 'failed' });
    });
  }

  // what leaves is not settled yet: typed in the other unit, and the agreed price not in (`cidCheckPrice`)
  cidPriceWaits() {
    const s = this.state;
    return !!s.cidPrice && s.cidPrice !== 'agreed';
  }

  // (review F2) an amount in the unit it was typed in: "$ 20.00", or "₿ 25,000"
  cidTypedText(t) {
    const n = Math.round(Number(t && t.amount) || 0);
    return t && t.unit === 'usd' ? '$ ' + this.usd(n / 100) : '\u20bf ' + this.group(n);
  }

  /* Does this phone's `unit` balance cover `amount` (cents or sats) to an Ecash ID, with this mint's fee, as the
   * confirmation counts it (`sendShortfall`, locked)? */
  cidCovers(unit, amount) {
    if (!(amount > 0) || !(this.unitBalance(unit) > 0)) return false;
    const W = window.FoxyWallet;
    if (!W || !W.sendShortfall) return amount <= this.unitBalance(unit);
    try { const lack = W.sendShortfall(amount, { unit: unit, locked: true }); return !(lack && lack.short); }
    catch (e) { return amount <= this.unitBalance(unit); }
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
    /* (review F2) Typed in the other unit: the headline is what was typed, what leaves under it, so $20 typed reads "$ 20.00"
     * with the sats of the agreed price under it, not those sats at the price shown. */
    const typed = s.cidTyped && s.cidPrice ? s.cidTyped : null;
    const paidText = unit === 'usd' ? this.unitFigure(amount, 'usd') : '\u20bf ' + this.group(amount);
    const figure = typed ? { main: this.cidTypedText(typed), sub: s.cidPrice === 'agreed' ? paidText : '' }
      : unit === 'usd' ? { main: this.unitFigure(amount, 'usd'), sub: '' } : this.money(amount);
    const name = String(s.recipientName || 'them');
    const W = window.FoxyWallet;
    const at = (this.mintNameOf && W ? this.mintNameOf(W.mintUrl) : '') || 'THIS MINT';
    const days = this.cidDays();
    const _tx = (v) => (typeof v === 'string' && typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(v) : v);
    const print = this.cidPrint(s.recipient);
    const rows = [
      this.cfRow('TO', name.toUpperCase(), print ? { sub: print } : undefined),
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
    /* PAY in the unit typed (review F2): what was typed, and the fee put into that unit at the agreed price */
    const px = Number(s.cidPx) || 0;
    const agreedTyped = !!(typed && s.cidPrice === 'agreed' && px > 0);
    // the fee in the unit typed, at the agreed price (what leaves is in the paying unit, under the headline)
    const feeTyped = !agreedTyped || !fee ? 0 : typed.unit === 'usd' ? Math.round(fee / 1e8 * px * 100) : Math.round(fee / 100 / px * 1e8);
    const payText = agreedTyped ? this.cidTypedText({ unit: typed.unit, amount: typed.amount + feeTyped }) : fig(amount + fee);
    const feeText = agreedTyped ? this.cidTypedText({ unit: typed.unit, amount: feeTyped }) : fig(fee);
    const look = (sp) => (!this.cfPayLook ? sp : this.cfPayLook(Object.assign(sp, { close: back.go }), {
      // (review re-check) FEE, PAYING and PAY in one unit: the one typed, at the agreed price, once it is in
      gets: figure.main, fee: feeText, paying: payText, receiver: name.toUpperCase(), receiverSub: print,
      word: String(at).toUpperCase() + ' · ' + this.unitWord(unit), go: null,
    }));
    // (outside audit 2, M3a; review F1) typed in the other unit: nothing until the agreed price is in, the button grey
    if (this.cidPriceWaits()) {
      const failed = s.cidPrice === 'failed';
      const typedText = typed ? this.cidTypedText(typed) : '$ ' + this.usd(parseFloat(s.amount) || 0);
      const sp = {
        title: 'CONFIRMATION', amountLabel: 'SENDING', amount: typedText,
        amountSub: failed ? '' : 'Checking the price with two sources…', rows: rows, secondary: back,
        warn: failed ? 'Two price sources did not agree on the price of bitcoin, so Foxy cannot work out the sats. Nothing was sent.' : '',
        cta: failed ? 'TRY AGAIN' : 'CHECKING THE PRICE…', ctaTone: failed ? 'warn' : 'go', ctaBusy: !failed,
        go: failed ? () => this.cidCheckPrice() : () => {},
      };
      return !this.cfPayLook ? sp : this.cfPayLook(Object.assign(sp, { close: back.go }), {
        gets: typedText, fee: 'CHECKING…', paying: 'CHECKING…', receiver: name.toUpperCase(), receiverSub: print,
        word: String(at).toUpperCase() + ' \u00b7 ' + this.unitWord(unit), go: null,
      });
    }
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
      cta: s.cidBusy ? 'SENDING…' : 'PAY ' + payText, ctaTone: 'go', ctaBusy: !!s.cidBusy,
      go: () => { if (!this.state.cidBusy) this.cidSend(); },
    });
  }

  /* SEND: locked to their one-time key and handed to the relays. A payment no relay took yet is in the outbox, and goes
   * as soon as one does; it is said so, and it is still this phone's money until they collect it or it comes back. */
  cidSend() {
    const W = window.FoxyWallet;
    const s = this.state;
    if (!W || !W.cashuIdPay || s.cidBusy) return;
    // (outside audit 2, M3a) never at a price not agreed: the sats of a dollar amount wait for `cidCheckPrice`
    if (this.cidPriceWaits()) { console.warn('[foxy] ecash id: not paid, the price is not agreed yet'); return; }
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
    // its swap did not land (08e-cashu-id.js): home's MONEY FOUND lets it go, and nothing is said
    if (v && v.notLanded) { if (this.hcCidLanded) this.hcCidLanded(false, v.key); return; }
    if (this.state && this.state.till) { console.log('[foxy] ecash id: a payment arriving, not said over the till'); return; }
    const unit = v && v.unit === 'usd' ? 'usd' : 'sat';
    const amount = Math.max(0, Math.round(Number(v && v.amount) || 0));
    if (!amount) return;
    // and home's MONEY FOUND says it until it is paid (26zd-home-connecting.js)
    if (this.hcCidSaid) this.hcCidSaid(unit, amount, v && v.key);
    const who = String((v && v.name) || '').trim();
    this.toast(this.stageMoney(amount, unit) + (who ? ' from ' + who : '') + ' is arriving');
  }

  /* On every return to the foreground (`inboxWake`): the phone closed the Ecash ID's inbox as Foxy went away. */
  cidWake() {
    const W = window.FoxyWallet;
    if (!W) return;
    // a payment taken in: the balance and the history read again, which raise PAYMENT RECEIVED as for any payment
    W._onCashuIdPaid = (v) => { if (this.hcCidLanded) this.hcCidLanded(true, v && v.key); this.refreshBalance(); this.loadHistory(); };
    // one checked on this phone and being swapped at the mint: said at once, as arriving (`cidArrivingSaid`)
    W._onCashuIdArriving = (v) => this.cidArrivingSaid(v);
    // a payment at a mint this phone does not use, waiting for an answer: the card, and its row in HISTORY
    W._onCashuIdOffer = (v) => { this.loadHistory(); this.cidOfferCard(v); };
    // a payment locked to the ID key itself, unblinded: asked, never signed for by itself
    W._onCashuIdUnblinded = (v) => this.cidBareCard(v);
    // (the listening opened again waits while a card's sheet is up: `cardAfter`)
    const listen = () => {
      /* Only unlocked and with the route open (Build 30): with no route yet, the route's return listens the moment it opens
       * (08e-cashu-id.js `cidOnRoute`), and with the lock up, the unlock's wake does. A listen with no route was refused by
       * the phone, and nothing asked again until the sweeps' catch-up. */
      const open = !this._pinLocked && (!W.routeOpen || W.routeOpen());
      try { if (open && W.cashuIdListen) Promise.resolve(W.cashuIdListen()).catch(() => {}); } catch (e) {}
      try { if (W.cashuIdDeliver) Promise.resolve(W.cashuIdDeliver()).catch(() => {}); } catch (e) {}
    };
    if (W.cardAfter) W.cardAfter(listen); else listen();
  }
