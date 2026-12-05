
  /* ---- money sent to a card's printed code (Cashu Card 3.3: the wallet's 08m-qr-claim.js, 08n-qr-taps.js) ---------------------------
   *
   * What a look in a 3.3 card's mailbox found is said on the one MONEY FOUND screen (`fcDpFound`, as the card's other waiting money):
   *   - verified money (checked at the mint, at least 10 days before it goes back to its sender) with its amount, "Waiting to go onto
   *     this card."; with pending money, late money or a payment the card must check beside it, "More may be waiting.";
   *   - nothing verified: "Money may be waiting.", no amount (pending money is never added to a figure);
   *   - money in a currency the card has never held says so on the chip, and ADD NOW is then the holder's yes to it (KEEPER-DECISIONS 3).
   * ADD NOW: the card's PIN and one held tap (`cardQrTap`), which picks the first deposit up; the swap goes by itself after it, and FINISH,
   * a tap with the same PIN (`cardQrLoadFast`: card 3.3 reads its pickup to the PIN alone), puts the pieces on: a card of 3.3 takes no
   * load with no PIN (6982, outside review of Build 31, C4.3). Where all that waits is already owed to the card (a till's leftovers from
   * its mailbox, H11), ADD NOW is FINISH's tap at once, with no claim. Right after a card's set-up the look is made at once (KEEPER-DECISIONS 7,
   * `fcQrAfterSetUp`). RESET CARD warns where a deposit may still be on its way (decision 5, `fcQrResetWarn`). */
  FC_QR_SWAP_WAIT_MS = 6 * 60000;
  FC_QR_POLL_MS = 1000;

  // the wallet's hook: what a look found for a card (`_onCardQrWaiting`)
  fcQrOffer(ev) {
    const W = this.fcW ? this.fcW() : null;
    if (!W || !ev || !ev.card || !ev.any) return;
    if (this.state && this.state.till && this.tillLater) { this.tillLater('qr:' + ev.card, () => this.fcQrOffer(ev)); return; }
    if ((this.cardFlowBusy && this.cardFlowBusy()) || this._pinLocked) { if (!this._pinLocked && this.fcDpWhenFree) this.fcDpWhenFree(() => this.fcQrOffer(ev)); return; }
    const sums = this.fcQrSums(ev);
    const proved = sums.length > 0;
    const more = ['pending', 'late'].some((c) => ev[c] && (ev[c].usd > 0 || ev[c].sat > 0)) || !!ev.may;
    const fresh = this.fcQrNewUnit(ev);
    this.fcDpFound({
      proved, more: proved && more,
      amount: proved ? this.fcPriceAll(sums[0].amount, sums[0].unit, sums.slice(1)) : '',
      chip: fresh ? 'In a currency this card has never held.' : undefined,
      add: () => this.fcQrRun(ev.card, { unitOk: fresh }),
      later: () => {},
    });
  }
  // the verified money by unit, each on its own (never added): [{ amount, unit }]
  fcQrSums(ev) {
    const out = [];
    ['usd', 'sat'].forEach((u) => { const a = ((ev.verified && ev.verified[u]) || 0) + ((ev.late && ev.late[u]) || 0); if (a > 0) out.push({ amount: a, unit: u }); });
    return out;
  }
  // whether what waits is in a currency the card has never held, as this phone last read the card
  fcQrNewUnit(ev) {
    const W = this.fcW ? this.fcW() : null;
    const units = (ev && ev.units) || [];
    if (!units.length) return false;
    let held = [];
    try {
      const row = (W && W.cardsMine ? W.cardsMine() : []).filter((x) => x.key === ev.card)[0];
      const fc = (this.state.fc && this.state.fc.key === ev.card) ? this.state.fc : row;
      if (fc && fc.unit) held.push(fc.unit === 'usd' ? 'usd' : 'sat');
      if (fc && fc.bal) ['usd', 'sat'].forEach((u) => { if (fc.bal[u] > 0 && held.indexOf(u) < 0) held.push(u); });
    } catch (e) { held = []; }
    return held.length > 0 && units.some((u) => held.indexOf(u) < 0);
  }

  /* ADD NOW: the PIN, the claim tap, the swap (by itself, within minutes), then FINISH, one tap with the same PIN, bound to this card, that
   * puts the pieces on (card 3.3 candidate 13 gives a pickup's rows to the PIN alone, so FINISH is "Tap to load", never a tap with no PIN). A
   * refusal or a failure leaves the money waiting. `o.unitOk`: the holder was told it is a currency the card has never held. */
  fcQrRun(key, o) {
    const W = this.fcW ? this.fcW() : null;
    if (!W || !W.cardQrTap) return;
    const opts = o || {};
    this.fcAskPin({ subtitle: 'To check it and put it on the card.', cta: 'NEXT' }, (pin) => {
      const flow = this.fcFlowStart(pin, key);
      // (all that waits is owed to the card already, H11: FINISH's tap with this PIN at once, no claim tap before it)
      const owedNow = this.fcQrOwedOnly(key);
      if (owedNow) { this.fcQrFinish(key, owedNow, flow); return; }
      this.fcTap({ flow: 'load', warm: true }, (link) => W.cardQrTap(link, { pin: flow.pin, only: key, unitOk: !!opts.unitOk, till: !!(this.state && this.state.till) }))
        .then((r) => {
          if (!r || !r.claimed) {
            // (owed to the card already, or the till's leftovers opened in this tap: FINISH with this PIN, once they are filed, H11)
            const owed = this.fcQrOwedSum(this.fcQrOwed(key));
            if (owed) { this.fcQrFinish(key, owed, flow); return; }
            if (r && r.loadsFound && r.loadsFound.amount > 0) { this.fcQrFinishWhenSwapped(key, r.loadsFound, flow); return; }
            flow.pin = '';
            // (nothing to pick up in this tap: a till's notes opened, a pickup finished or given up; what is left is offered again by the look)
            if (!(r && (r.opened || r.loaded || r.dropped || r.forgotten || r.reopened))) this.toast('That money can’t go on this card. Nothing was put on it.', true);
            return;
          }
          // (the PIN kept for FINISH, bound to this card and let go with the lock, as the till's pickup keeps it: no load with no PIN, C4.3)
          this.fcQrFinishWhenSwapped(key, r.claimed, flow);
        }, (e) => {
          flow.pin = '';
          // (a currency the card has never held: said, and ADD NOW is then the holder's yes to it, review LOW)
          if (e && e.card === 'qr-unit') { this.fcQrNewUnitAsk(key); return; }
          this.fcFailed(e, { again: () => this.fcQrRun(key, opts) });
        });
    });
  }
  /* What is owed to the card here, in each unit ({ sat, usd }), and that as FINISH shows it: { amount, unit, also } with dollars first, as
   * MONEY FOUND says them (`fcQrSums`), or null where nothing is. Cents and sats were added into one figure and shown as sats: $10.00 and
   * 500 sat read "$1.20" (outside review of Build 32, M5). */
  fcQrOwed(key) {
    const W = this.fcW ? this.fcW() : null;
    if (W && W.cardQrOwedBy) return W.cardQrOwedBy(key) || { sat: 0, usd: 0 };
    return { sat: (W && W.cardQrOwed ? Number(W.cardQrOwed(key)) : 0) || 0, usd: 0 };
  }
  fcQrOwedSum(o) {
    const usd = Math.max(0, Math.round(Number(o && o.usd) || 0)), sat = Math.max(0, Math.round(Number(o && o.sat) || 0));
    if (usd > 0) return { amount: usd, unit: 'usd', also: sat > 0 ? [{ amount: sat, unit: 'sat' }] : [] };
    return sat > 0 ? { amount: sat, unit: 'sat', also: [] } : null;
  }
  /* What waits for a card when all of it is owed to it already (a till's leftovers from its mailbox, filed here): { amount, unit } for
   * FINISH, else null (a deposit, a quote or a note that may still wait wants the claim tap first). */
  fcQrOwedOnly(key) {
    const W = this.fcW ? this.fcW() : null;
    if (!W || !W.cardQrWaiting || !W.cardQrOwed) return null;
    const w = W.cardQrWaiting(key);
    const owed = this.fcQrOwedSum(this.fcQrOwed(key));
    if (!w || !w.owed || !owed || w.may) return null;
    const more = ['usd', 'sat'].some((u) => ((w.verified && w.verified[u]) || 0) + ((w.pending && w.pending[u]) || 0) + ((w.late && w.late[u]) || 0) > ((w.owed && w.owed[u]) || 0));
    if (more) return null;
    return owed;
  }
  // MONEY FOUND for money in a currency the card has never held: said on the chip, and ADD NOW is the holder's yes to it
  // (`later`: what NOT NOW does, the held PIN and the warm road let go where a pickup held them, review M9)
  fcQrNewUnitAsk(key, add, later) {
    const W = this.fcW ? this.fcW() : null;
    const w = W && W.cardQrWaiting ? W.cardQrWaiting(key) : null;
    const sums = w ? this.fcQrSums(w) : [];
    this.fcDpFound({
      proved: sums.length > 0, amount: sums.length ? this.fcPriceAll(sums[0].amount, sums[0].unit, sums.slice(1)) : '',
      chip: 'In a currency this card has never held.',
      add: () => (typeof add === 'function' ? add() : this.fcQrRun(key, { unitOk: true })), later: () => { if (typeof later === 'function') later(); },
    });
  }
  // once the claim's swap is answered, FINISH puts its pieces on (one tap with the PIN, `flow`)
  fcQrFinishWhenSwapped(key, claimed, flow) {
    const W = this.fcW ? this.fcW() : null;
    const until = Date.now() + this.FC_QR_SWAP_WAIT_MS;
    const tick = () => {
      const owed = W && W.cardQrOwed ? W.cardQrOwed(key) : 0;
      /* (outside review of Build 32, L5: not drawn while the app is locked or another card flow is under way, MONEY FOUND came up over
       * FOXY IS LOCKED or another tap's sheet; the poll goes on, a little sooner, and draws once they are over, within the wait) */
      const held = owed > 0 && (this._pinLocked || (this.cardFlowBusy && this.cardFlowBusy()));
      if (owed > 0 && !held) { this.fcQrFinish(key, claimed, flow); return; }
      if (Date.now() < until) { this.fcQrTimer(key, setTimeout(tick, held ? Math.min(250, this.FC_QR_POLL_MS) : this.FC_QR_POLL_MS)); return; }
      /* (the wait over with nothing to put on: the PIN let go, the warm road let go, and what this till made for the card posted to its
       * mailbox as when the screen is left, review 2 LOW 1) */
      if (flow) flow.pin = '';
      if (W && W.cardQrLetGo) W.cardQrLetGo(key);
      if (W && W.cardQrLeftovers) W.cardQrLeftovers(key, [], { now: true }).then(null, () => null);
    };
    this.fcQrTimer(key, null);
    tick();
  }
  /* Each card's wait its own (review M9): a second card's pickup no longer ends the first's poll, which would leave its PIN held and its
   * leftovers unposted. `t` the new timer, or null to clear the card's. */
  fcQrTimer(key, t) {
    if (!this._fcQrTs) this._fcQrTs = {};
    const k = String(key || '');
    if (this._fcQrTs[k]) clearTimeout(this._fcQrTs[k]);
    if (t) this._fcQrTs[k] = t; else delete this._fcQrTs[k];
  }
  /* whether a flow's PIN may still be used: its flow the newest, no lock since it was typed (review 2 LOW 1), and the PIN still held by the
   * page: a put-away with no screen lock (`fcPinsForget`) lets it go too, `fcPinLive`, and so does a lock by the PIN number (review M9) */
  fcQrPinLive(flow) {
    return !!(flow && flow.pin && this.fcFlowLive && this.fcFlowLive(flow) && !this._pinLocked && (flow.appLock === undefined || flow.appLock === this._lockGen)
      && (!this.fcPinLive || this.fcPinLive(flow.pin)) && !(this.fcPinStale && flow.lock !== undefined && this.fcPinStale(flow.lock)));
  }
  fcQrFinish(key, claimed, flow) {
    const W = this.fcW ? this.fcW() : null;
    if (!W) return;
    /* ("Tap to load" at the till, the keeper 2026-12-03: the PIN the holder gave for PICKUP MONEY, still bound to this card, gives the
     * card's nonce and r for each row and the pieces go on by the fast load; with no such PIN, as "Finish adding" always did) */
    const end = () => { if (flow) flow.pin = ''; if (W.cardQrLetGo) W.cardQrLetGo(key); };
    const unit = claimed.unit === 'usd' ? 'usd' : 'sat';
    const amount = this.fcPriceAll(claimed.amount, unit, claimed.also || []);
    this.fcFamilyScreen('cardDrop', {
      screen: '1e', title: 'MONEY FOUND', amount, words: 'Tap the card again.',
      chip: { icon: 'lock', text: 'Only this card can take it.' },
      solid: { label: 'FINISH', go: () => {
        /* (the PIN checked when FINISH is pressed, not when it was drawn: after a lock it is let go and asked again, bound to this card,
         * review 2 LOW 1) */
        /* (card 3.3 candidate 13: the pickup's rows are read under the PIN alone, so FINISH is "Tap to load" with the PIN, never a tap with
         * none, review C4.3; with no PIN held, or one let go by a lock, it is asked for, bound to this card) */
        if (!this.fcQrPinLive(flow)) {
          if (flow) flow.pin = '';
          if (this.fcAskPin) this.fcAskPin({ title: 'CARD PIN', subtitle: 'To check it and put it on the card.', cta: 'NEXT' }, (p2) => this.fcQrFinish(key, claimed, this.fcFlowStart(p2, key)));
          return;
        }
        const pin = flow.pin;
        this.fcTap({ flow: 'load', warm: true, pinGen: flow.lock }, (link) => W.cardQrLoadFast(link, { pin, only: key })).then((r) => {
          // (what is still owed, in each unit, M5)
          if (r && r.left > 0) { this.fcQrFinish(key, this.fcQrOwedSum(r.leftBy) || { amount: r.left, unit }, flow); return; }
          end();
          // (the amount the card took, verified by its own answer to each piece: what was added, not what was hoped for; both units, M5)
          const took = [unit, unit === 'usd' ? 'sat' : 'usd'].map((u) => ({ amount: r && r.added ? Number(r.added[u]) || 0 : 0, unit: u })).filter((x) => x.amount > 0);
          const went = took.length ? { amount: took[0].amount, unit: took[0].unit, also: took.slice(1) } : { amount: claimed.amount, unit, also: claimed.also || [] };
          if (r && r.loaded > 0) { this.fcDpLand(key, r, went); if (this.haptic) this.haptic('success'); }
        }, (e) => this.fcFailed(e, { again: () => this.fcQrFinish(key, claimed, flow),
          // (a wrong PIN, or one let go: the pad again, bound to this card, never the same PIN sent again, review M9 and b32/ext-qrnotes H1)
          pinAgain: () => { if (flow) flow.pin = ''; if (this.fcAskPin) this.fcAskPin({ title: 'CARD PIN', subtitle: 'To check it and put it on the card.', cta: 'NEXT' }, (p2) => this.fcQrFinish(key, claimed, this.fcFlowStart(p2, key))); } }));
      } },
      plain: { label: 'ADD LATER', go: () => { end(); if (W.cardQrLeftovers) W.cardQrLeftovers(key, [], { now: true }).then(null, () => null); } },
      // (the screen left with neither FINISH nor ADD LATER: the PIN held for FINISH let go at once, not at a lock or a newer flow, b32 review LOW-3)
      left: () => end(),
    });
  }

  /* The simple card's first visit (the keeper, 2026-12-03): the set-up tap signs in the same hold (`cardSetUpSign`) where the search
   * the first tap started is over and found money; the waking film plays behind the sheet then. null: a set-up alone, as ever. */
  // (`how`: the wallet's call that signs, `cardSetUpSign` for the owner's set-up, `cardSetUpForSign` for one set up for its holder)
  fcQrSignTap(key, how) {
    const W = this.fcW ? this.fcW() : null;
    if (!W || !W[how || 'cardSetUpSign'] || !key || !W.cardQrWaiting) return null;
    const w = W.cardQrWaiting(key);
    return w && w.any ? { film: true } : { film: false };
  }
  /* After the set-up + sign tap: signed, FINISH ("Tap to load") once the swap is answered, the PIN just given bound to this card for it;
   * not signed (the search not over, or a deposit over the card's limit), MONEY FOUND and its ADD NOW, a normal "Tap to sign". */
  fcQrAfterSetUpTap(card, pin) {
    const s = card && card.qrSign;
    const got = s && s.signed ? (s.claimed || s.loadsFound) : null;
    if (got && card.key) { this.fcQrFinishWhenSwapped(card.key, got, this.fcFlowStart(pin, card.key)); return; }
    this.fcQrAfterSetUp(card);
  }

  /* After a set-up for its holder that signed in the same tap, once the first deposit is on (SEND's `fcSendLoad`): what the claim made is
   * put on at FINISH ("Tap to load", the PIN the holder gave bound to this card), where the send's own load did not put it on already. */
  fcQrAfterSendLoad(key, got, pin) {
    const W = this.fcW ? this.fcW() : null;
    if (!W || !key || !got) return;
    const owed = this.fcQrOwedSum(this.fcQrOwed(key));
    if (!owed && !(W.cardQrBusy && W.cardQrBusy(key))) return;
    this.fcQrFinishWhenSwapped(key, owed || got, this.fcFlowStart(pin, key));
  }

  // decision 7: right after SET_CARD succeeds, the card's mailbox looked in at once (the look tells the app, `fcQrOffer`)
  fcQrAfterSetUp(card) {
    const W = this.fcW ? this.fcW() : null;
    if (!W || !card || !W.cardQrHas || !W.cardQrHas(card) || !W.cardQrAfterSetUp) return;
    W.cardQrAfterSetUp(card.key, (card.record && card.record.mint) || '').then(null, () => null);
  }

  /* Before RESET CARD (decision 5): where a deposit may still be on its way to a card with a printed code, the holder is asked first.
   * `go` goes on. A card with no printed code goes on at once. */
  fcQrResetWarn(key, go) {
    const W = this.fcW ? this.fcW() : null;
    if (!W || !W.cardQrOnWay || !key || !W.cardQrOnWay(key)) { go(); return; }
    this.blockedCard('fc-qr-onway', {
      tone: 'warn', title: 'RESET CARD',
      reason: 'A deposit may still be on its way to this card. Give it away anyway?\n\nMoney sent to this card’s printed code from now on goes to its next holder.',
      retry: 'CONTINUE', go,
      shut: { label: 'CANCEL' },
    });
  }
  // after a reset: the card's viewing key and what was filed for it let go here
  fcQrGivenAway(key) {
    const W = this.fcW ? this.fcW() : null;
    if (W && W.cardQrGivenAway && key) W.cardQrGivenAway(key).then(null, () => null);
  }
