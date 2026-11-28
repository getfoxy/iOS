
  /* ---- Drop Off IDs (the wallet's 08k-card-dropoff.js) ------------------------------------------------------------------------
   *
   * The card's owner: SHARE DROP OFF ID in the card's menu says what it is for, asks the person's name on the app's own card with a
   * field (as NAME THIS CONTACT? does), and shows the code on MY ECASH ID's screen with SHARE (`stageScreen`; no QR: the code holds four
   * weeks of keys and is too long for one). Each person with a code is a row of the menu under it, which deletes it after a yes.
   *
   * The person: home's PASTE (or a scan) recognises a code (`acceptTarget`), saves it under a name, and offers SEND TO <name>, which
   * is SET AMOUNT and then the drop-off. They see only that it was sent. The send screens are still to be designed: these are built
   * from the app's existing cards and screens only. */

  // whether this phone can share a Drop Off ID for the card on show: its owner, a card not handed on, with a record
  fcDropShareCan(fc) {
    const W = this.fcW ? this.fcW() : null;
    // (only where the wallet's switch for it is on, `cardDeliveryOn`: off as Foxy ships, so the menu has no such rows)
    return !!(fc && fc.key && fc.hasRecord && fc.ownedHere === true && !fc.handed && W && typeof W.dropOffShare === 'function'
      && typeof W.cardDeliveryOn === 'function' && W.cardDeliveryOn() === true);
  }

  // the card menu's rows: SHARE DROP OFF ID, then one row for each person with a code
  fcDropMenuRows(fc, shut) {
    const W = this.fcW ? this.fcW() : null;
    let people = [];
    try { people = (W && W.dropOffList) ? W.dropOffList(fc.key) : []; } catch (e) { people = []; }
    const path = 'M12 3.5v11m0 0-4-4m4 4 4-4M5 19.5h14';
    return [{ label: 'SHARE DROP OFF ID', sub: people.length ? people.length + ' of 8 shared' : '', tap: shut(() => this.fcDropShareAsk()), path }]
      .concat(people.map((p) => ({
        label: String(p.name).toUpperCase(), indent: '18px',
        sub: p.state === 'deleted' ? 'Deleted · its box is free on ' + this.fcDayShort(p.freesAt) : 'Can drop off money · press to delete',
        tap: shut(() => (p.state === 'deleted' ? null : this.fcDropDeleteAsk(fc.key, p))), path: 'M6 7h12M9 7V5h6v2M8 7l1 12h6l1-12',
      })));
  }

  fcDropShareAsk() {
    const fc = this.state.fc;
    if (!this.fcDropShareCan(fc)) return;
    this.blockedCard('fc-dropoff', {
      tone: 'ask', title: 'SHARE DROP OFF ID',
      reason: 'Lets one person send money to this card from their own Foxy, and nothing more. It goes on at the card’s next tap with its PIN. If it isn’t picked up, it comes back to you.\nWho is it for?',
      field: { value: '', placeholder: 'Their name', max: 40 },
      retry: 'NEXT', go: (name) => this.fcDropShareGo(fc.key, name),
      shut: { label: 'CANCEL' },
    });
  }

  fcDropShareGo(key, name) {
    const W = this.fcW ? this.fcW() : null;
    const who = String(name || '').trim();
    if (!who) { this.toast('Type their name first.', true); this.fcDropShareAsk(); return; }
    W.dropOffShare(key, who, this.fcNameKept(key)).then((r) => {
      this.stageScreen('dropOff', {
        art: '', title: 'DROP OFF ID', qr: '',
        body: 'For ' + r.name + '. Share it with them: they paste it into Foxy to send money to this card. Keep it between the two of you: whoever has it can send money to the card.',
        above: 'SHARE',
        aboveGo: () => { if (!W.share || !W.share(String(r.code))) this.toast('Sharing is not available here.', true); },
        button: 'DONE',
      });
    }, (e) => {
      this.blockedCard('fc-dropoff', { tone: 'warn', title: 'NOT SHARED', reason: String((e && e.message) || 'That did not work.'), shut: { label: 'OK' } });
    });
  }

  fcDropDeleteAsk(key, p) {
    const W = this.fcW ? this.fcW() : null;
    this.blockedCard('fc-dropoff', {
      tone: 'warn', title: 'DELETE ' + String(p.name).toUpperCase() + '?',
      reason: 'They can’t send money to this card after their Foxy hears of it, and in four weeks at the most. Money already waiting still goes on the card or comes back to you.',
      retry: 'DELETE', go: () => { W.dropOffDelete(key, p.id).then(() => { this.toast(p.name + '’s Drop Off ID is deleted.'); this.setState({}); }); },
      shut: { label: 'CANCEL' },
    });
  }

  /* ---- the person who was given one ---- */

  // a pasted or scanned code (`acceptTarget`): saved under a name, then SEND TO <name>
  dropIdPasted(text) {
    const W = window.FoxyWallet;
    // (switched off, `cardDeliveryOn`: a pasted code is not recognised, as before Drop Off IDs)
    if (!W || !W.dropIdRead || !(W.cardDeliveryOn && W.cardDeliveryOn() === true)) return false;
    let r = null;
    try { r = W.dropIdRead(text); } catch (e) {
      this.blockedCard('dropBad', { tone: 'warn', title: 'THAT WON’T WORK', reason: String((e && e.message) || 'That is not a Drop Off ID.'), chip: 'Ask them to share it again.' });
      return true;
    }
    const saved = (W.dropIds ? W.dropIds() : []).filter((x) => x.tag === r.tag)[0];
    if (saved) { try { W.dropIdKeep(text, saved.name); } catch (e) {} this.dropIdOffer(saved.tag, saved.name); return true; }
    this.blockedCard('dropName', {
      tone: 'ask', title: 'DROP OFF ID',
      reason: 'Lets you send money to ' + (r.label ? r.label + '’s' : 'their') + ' card. Give it a name to find it again.',
      field: { value: r.label || '', placeholder: 'Name', max: 40 },
      retry: 'SAVE', go: (name) => {
        let k = null;
        try { k = W.dropIdKeep(text, String(name || '').trim() || r.label); } catch (e) { this.toast(String((e && e.message) || 'That did not work.'), true); return; }
        this.dropIdOffer(k.tag, k.name);
      },
      shut: { label: 'CANCEL' },
    });
    return true;
  }

  dropIdOffer(tag, name) {
    this.blockedCard('dropSend', {
      tone: 'ask', title: 'SEND TO ' + String(name || '').toUpperCase(),
      reason: 'It waits for the card’s next tap with its PIN. If it isn’t picked up within about a week, it goes to the card’s owner, not back to you.',
      retry: 'SEND MONEY', go: () => { this._dropTo = { tag, name }; this.fcAmount('cardDropTo'); },
      shut: { label: 'LATER' },
    });
  }

  // NEXT on SET AMOUNT for a drop-off: the newest renewal read first, then the drop-off; "Sent" is all that is said
  dropToNext() {
    const W = window.FoxyWallet;
    const to = this._dropTo;
    const sats = this.fcTyped();
    if (!to || !W || !W.dropIdSend) { this.back(); return; }
    if (!(sats > 0)) { this.toast('Type an amount first.', true); return; }
    // (one send at a time: NEXT pressed again while this one is on its way sends nothing more, red team P2-M14)
    if (this._dropBusy) return;
    /* (this send's own mark, let go when it settles or after FC_DROP_BUSY_MS with no answer, as SEND FOR PICKUP's is: a look or a send that
     * never answers cannot leave NEXT doing nothing for good, red team 2026-11-27, L4) */
    const mine = {};
    this._dropBusy = mine;
    const free = () => { clearTimeout(t); if (this._dropBusy === mine) this._dropBusy = null; };
    const t = setTimeout(free, this.FC_DROP_BUSY_MS || 120000);
    Promise.resolve(W.dropIdRefresh ? W.dropIdRefresh(to.tag).catch(() => null) : null).then(() => W.dropIdSend(to.tag, sats)).then((r) => {
      free();
      this._dropTo = null;
      this.fcLeaveAmount();
      this.toast(this.fcBoth(r.amount, r.unit) + ' sent to ' + to.name + '.');
      if (this.haptic) this.haptic('success');
      if (this.refreshBalance) this.refreshBalance();
    }, (e) => {
      free();
      /* (money made but not the way the card takes it: sent to the card's owner all the same, so not "Nothing was sent", L4) */
      if (e && e.card === 'misfit-kept') {
        this._dropTo = null;
        this.fcLeaveAmount();
        if (this.refreshBalance) this.refreshBalance();
        this.blockedCard('dropSend', { tone: 'warn', title: 'NOT FOR THE CARD', reason: String(e.message || ''), shut: { label: 'OK' } });
        return;
      }
      this.blockedCard('dropSend', { tone: 'warn', title: 'NOT SENT', reason: String((e && e.message) || 'That did not work. Nothing was sent.'), shut: { label: 'OK' } });
    });
  }
