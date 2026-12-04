  /* ---- money sent to a Cashu Card 2.3 for pickup -------------------------------------------------------------------------
   *
   * The card's owner (the phone that claimed it and holds its secret c and the refund key's r) sends money to the card while the
   * card is somewhere else: a child's card, owned by a parent's phone. The money waits, locked to the card, until the card's next
   * tap with its PIN at any Foxy, which puts it on. The card program's rules (spec/APDU.md, INBOX, "What waits under the name MUST
   * be locked to the card, dated, with its refund key") are followed to the letter:
   *
   *   - every piece is locked to the card's key for its date D, P + t·G, with the refund key for D, R + u·G, in the exact secret the
   *     card rebuilds (`cardSecret`, format 4: locktime, refund, then SIG_ALL); never to P alone, never to anybody else's key;
   *   - D is the filing time plus the card's hold (fourteen days), never less, and never moved; pickup closes `cardDateMargin()`
   *     (seven days) before D, and a reader refuses a piece with less left;
   *   - the owner files each delivery under the card's inbox name of every week its pickup window touches: the week it is filed in
   *     and the week of D less seven days (two at the most, `cdWeeksFor`);
   *   - only the owner's phone files. A reader never does.
   *
   * Where it waits: Foxy's box 0 of the card's inbox name for the week (Foxy's own docs, docs/CARD-DELIVERY.md):
   *
   *   N_W     = SHA-256("CashuCard/inbox" ‖ c ‖ W)                 the 32 bytes INBOX answers (W = floor(time / 604800), 4 bytes)
   *   b(W,j)  = SHA-256("foxy-card-box-v1"    ‖ N_W ‖ j) mod n      the box's private key (hashed again with 0xFF where 0)
   *   s(W,j)  = SHA-256("foxy-card-sender-v1" ‖ N_W ‖ j) mod n      the key that signs what goes into the box
   *   Q(W,j)  = x(b·G), the Nostr key a delivery is gift-wrapped to; S(W,j) = x(s·G)
   *
   * Box 0 is the owner's own: its deliveries and the pickup proofs a reader leaves go there. Boxes 1 to 8 are the seams for the
   * people the owner gives a Drop Off ID (`cdBox`'s `j`). A reader that read N_W from the card (INBOX, no PIN, `cdInboxRead`) works
   * out every box of that week; a relay sees only box addresses it cannot tie to the card.
   *
   * What goes into a box is one JSON message, its signature by s(W,j) over SHA-256 of its fields in a fixed order (`cdDigest`):
   *   { v: 1, type: 'foxy-card-drop', W, j, id, D, token, pad, sig }
   * A reader keeps a message only where the signature holds under S(W,j) of the card in its field: so nothing posted by a stranger,
   * a relay, or for another card is ever looked at past that check.
   *
   * Before anything is offered for the card, every piece is checked as the card program asks (`cdCheckDrop`): its mint is the card's
   * mint and its keyset one of that mint's in the card's unit, the mint's proof (DLEQ, NUT-12) verifies under that mint's key, at
   * least seven days are left before D, and the mint says UNSPENT (NUT-07). In the tap, before LOAD_PROOF, the card's own keys for
   * D (GROUP_KEYS, under the PIN) rebuild each secret byte for byte (`cardWriteKeys`, `cardPiecesOf`): money locked to any other
   * key, date or text is never written. A piece found under two names, or twice, loads once (the card answers 6A94).
   *
   * Nothing a reader is handed is saved: the rows it writes live for the tap alone (`cardTapRows`), since that money is not the
   * reader's. The owner's own phone needs no box: at the card's next tap with its PIN on the owner's phone, what it sent and is
   * still open goes on in the same write (`cdOwnerTapRows`).
   *
   * What the owner is told: a reader that loads waiting pieces leaves a pickup proof in box 0, 20 seconds to 5 minutes after the
   * tap (spec/APDU.md, "What the owner is told"): m = SHA-256("CashuCard/pickup" ‖ n1 … nk ‖ rand16)[0..15], the card's AUTH of m in
   * that tap, and k ‖ n1 … nk ‖ rand16 ‖ AUTH. The owner rebuilds m and checks AUTH under the card's key P (`cdProofCheck`). It is a
   * hint only (the card answers AUTH to anyone): a send is on the card once the owner's own read lists it (`cdSeenOnCard`).
   *
   * Money that is not picked up comes back to the owner: a day after D (`cardTakeBackAfter`), by r + u (`cdTakeBack`). */
  /* The switch for all of it: money sent to a card for pickup (this file) and Drop Off IDs (08k-card-dropoff.js). On as Foxy ships since
   * 2026-11-27 (after the red team's findings of that day were fixed). Off, no read of any card asks INBOX, no box is looked in, nothing
   * is sent, shared or saved, nothing is written, and the app offers none of it (`cardDeliveryOn`); what a build with it on left on file
   * still comes back after its date (`cdOnConnect` takes it back and does nothing more), and the owner's own read and PIN tap still see
   * such sends. One constant turns it off again, and the suites cover both (tests/card-delivery-off.js). Read everywhere, set only by the
   * suites (`FoxyWallet._cardDelivery`). */
  var CARD_DELIVERY = true;
  function cardDelivery(on) {
    if (on !== undefined) CARD_DELIVERY = !!on;
    return CARD_DELIVERY;
  }
  function cdOffError(words) { return cardError('off', words); }

  var CD_WEEK = 604800;
  var CD_INBOX_LABEL = 'CashuCard/inbox';
  var CD_PICKUP_LABEL = 'CashuCard/pickup';
  var CD_BOX_LABEL = 'foxy-card-box-v1';
  var CD_SENDER_LABEL = 'foxy-card-sender-v1';
  var CD_TYPE = 'foxy-card-drop';
  var CD_PROOF_TYPE = 'foxy-card-pickup';
  var CD_COPY_TYPE = 'foxy-card-drop-copy';
  // the owner's sends
  var CD_OUT = 'foxy.card.deliveries';
  // one tap's worth: a delivery is written whole in one tap (spec: a loader's checks, and Foxy's five seconds)
  var CD_PIECES_MOST = 16;
  // boxes per week: the owner's (0) and eight for Drop Off IDs
  var CD_BOXES = 9;
  // at most this many deliveries a reader looks at in one box of one week, the newest
  var CD_PER_BOX = 10;
  // the places a reader leaves free on the card for its change (spec: "up to 8 left free for its change")
  var CD_CHANGE_FREE = 8;
  // what a message may be at the most
  var CD_BODY_MAX = 64 * 1024;
  // a delivery is posted again once a day while it is open (to the week names its window touches)
  var CD_RESEND_MS = 24 * 3600 * 1000;
  // a reader looks in a card's boxes at most once in ten minutes
  var CD_LOOK_AGAIN_MS = 10 * 60 * 1000;
  /* The owner's look reaches back over this week and the three before it (so a drop-off is found until well after its date plus a
   * day, D being at most fifteen days after it was posted), never further than the phone's look allows (FoxyBridge+CardMail.swift,
   * `cardMailWindow`, 24 days), less an hour for the clocks. */
  var CD_OWNER_WEEKS = 4;
  var CD_LOOK_MOST_SECS = 24 * 86400 - 3600;
  // one look asks at most four REQs of 48 keys (`cardMailMostAsks`, `NostrInbox.askKeys`): more keys are asked in further looks
  var CD_LOOK_KEYS = 4 * 48;
  // the pickup proof waits 20 seconds to 5 minutes (spec)
  var CD_PROOF_MIN_MS = 20000, CD_PROOF_MAX_MS = 300000;
  var CD_HEX32 = /^[0-9a-f]{64}$/;
  var CD_HEX33 = /^0[23][0-9a-f]{64}$/;
  var CD_ID = /^[0-9a-f]{32}$/;
  var CD_SIG = /^[0-9a-f]{128}$/;

  /* (a test's page says so as it loads, as 08e-cashu-id.js `CID_TESTS`: read once, so page code that sets the flag later turns nothing on) */
  var CD_TESTS = !!(typeof window !== 'undefined' && window.__foxyTestHooks === true);
  function cdTests() { return CD_TESTS; }
  function cdNow() { return Math.floor(Date.now() / 1000); }
  function cdWeekOf(secs) { return Math.floor(Number(secs) / CD_WEEK); }
  function cdU32(n) { return ('00000000' + ((Number(n) >>> 0).toString(16))).slice(-8); }
  function cdUtf8(text) { return Array.prototype.slice.call(new TextEncoder().encode(String(text))); }

  /* The card's inbox name for week W, from c: what INBOX answers that week (spec/APDU.md, INBOX). 64 hex. */
  function cdInboxName(cHex, week) {
    if (!CD_HEX32.test(String(cHex))) throw new Error('That is not a card secret.');
    return hexOf(sha256(cardAscii(CD_INBOX_LABEL).concat(cardBytesOf(String(cHex)), cardBytesOf(cdU32(week)))));
  }

  // SHA-256 of a label, the name and a byte, as a number below the curve's order and above 0 (hashed again with 0xFF where 0)
  function cdScalar(label, nameHex, j) {
    var bytes = cardAscii(label).concat(cardBytesOf(nameHex), [Number(j) & 255]);
    for (var i = 0; i < 4; i++) {
      var k = BigInt('0x' + hexOf(sha256(bytes))) % CURVE_N;
      if (k !== BigInt(0)) return k;
      bytes = bytes.concat([0xff]);
    }
    throw new Error('No key could be made.');
  }
  function cdHex64(k) { return ('0'.repeat(64) + k.toString(16)).slice(-64); }
  function cdXOnly(k) { return window.CashuTS.pointFromHex(CURVE_G).multiply(k).toHex(true).slice(2).toLowerCase(); }

  /* Box j of a week's name: { b, s } private (64 hex) and { Q, S } x-only public (64 hex). */
  function cdBox(nameHex, j) {
    var n = String(nameHex || '').toLowerCase();
    if (!CD_HEX32.test(n) || !(j >= 0 && j < CD_BOXES)) throw new Error('That is not a card box.');
    var b = cdScalar(CD_BOX_LABEL, n, j), s = cdScalar(CD_SENDER_LABEL, n, j);
    return { b: cdHex64(b), s: cdHex64(s), Q: cdXOnly(b), S: cdXOnly(s) };
  }

  /* The weeks a delivery filed at `filedAt` with date D is filed under: from the week it is filed in to the week its pickup
   * closes in (D less `cardDateMargin()`), in order. */
  function cdWeeksFor(filedAt, D) {
    var from = cdWeekOf(filedAt), to = cdWeekOf(Number(D) - cardDateMargin());
    var out = [];
    for (var w = from; w <= Math.max(from, to) && out.length < 4; w++) out.push(w);
    return out;
  }

  // the digest a message's signature is over: its fields in this order, as JSON
  /* (a drop-off from a Drop Off ID carries its grant's tag in the person's own box, which the signature covers too: 08k-card-dropoff.js;
   * the owner's post of it to box 0 carries only `drop`, and one made not as the card writes it `misfit`: covered as well) */
  function cdDigest(j) {
    var a = [Number(j.v), String(j.type), Number(j.W), Number(j.j), String(j.id), Number(j.D), String(j.token)];
    if (j.tag !== undefined) a.push(String(j.tag));
    if (j.drop === 1) a.push('drop');
    if (j.misfit === 1) a.push('misfit');
    return sha256(cdUtf8(JSON.stringify(a)));
  }
  function cdSign(j, sHex) {
    return String(window.CashuTS.schnorrSignDigest(new Uint8Array(cdDigest(j)), sHex)).toLowerCase();
  }
  function cdSigOk(j, Shex) {
    try { return window.CashuTS.schnorrVerifyDigest(String(j.sig || ''), new Uint8Array(cdDigest(j)), Shex) === true; } catch (e) { return false; }
  }

  /* The owner's mark on what goes into box 0 (`own`): a second signature over the message, by a key only the card's owner holds and that
   * every reader works out from the card's record: A = R + t·G, t = SHA-256("foxy-card-owner-v1" ‖ R) mod n, R the card's refund key
   * (its record says it to anyone), signed with r + t (r the refund key's secret, on the owner's phone only). Every box's own key comes from
   * the week's name INBOX gives anyone; this one does not. So a reader keeps in box 0 only the owner's sends (and the drop-offs the owner
   * checked and posted there): nothing a stranger posts there is ever looked at past that one signature, or counted, or offered. */
  var CD_OWNER_LABEL = 'foxy-card-owner-v1';
  function cdOwnerTweak(R) {
    var t = BigInt('0x' + hexOf(sha256(cardAscii(CD_OWNER_LABEL).concat(cardBytesOf(String(R).toLowerCase()))))) % CURVE_N;
    if (t === BigInt(0)) throw new Error('No key could be made.');
    return t;
  }
  function cdOwnerPub(R) {
    if (!CD_HEX33.test(String(R || '').toLowerCase())) return '';
    try {
      var CT = window.CashuTS;
      return CT.pointFromHex(String(R).toLowerCase()).add(CT.pointFromHex(CURVE_G).multiply(cdOwnerTweak(R))).toHex(true).slice(2).toLowerCase();
    } catch (e) { return ''; }
  }
  function cdOwnerPriv(rHex, R) { return cdHex64((BigInt('0x' + rHex) + cdOwnerTweak(R)) % CURVE_N); }
  function cdOwnDigest(j) { return sha256(cardAscii(CD_OWNER_LABEL).concat(cdDigest(j))); }
  function cdOwnOk(j, A) {
    if (!CD_SIG.test(String(j.own || ''))) return false;
    try { return window.CashuTS.schnorrVerifyDigest(String(j.own), new Uint8Array(cdOwnDigest(j)), A) === true; } catch (e) { return false; }
  }
  // the owner's key for a card this phone owns: r + t, or '' (the refund key's secret from the phone, held to the card's refund key)
  function cdOwnerKey(cardKey) {
    var file = cardsOnFile()[cardKey];
    if (!file || !CD_HEX33.test(String(file.refundKey || '')) || !(Number(file.refundIndex) >= 0)) return Promise.resolve('');
    return p2pkKeyAt(Number(file.refundIndex), 60000).then(function (k) {
      var r = String((k && k.privkey) || '').toLowerCase();
      if (!CD_HEX32.test(r) || String((k && k.pubkey) || '').toLowerCase() !== String(file.refundKey).toLowerCase()) return '';
      return cdOwnerPriv(r, file.refundKey);
    }, function () { return ''; });
  }

  // a token's own name: SHA-256 of it as posted, 16 bytes as hex (what a drop-off is known by, whatever id it is posted under)
  function cdTh(token) { return hexOf(sha256(cdUtf8(String(token || ''))).slice(0, 16)); }

  // a random id: 16 bytes as hex
  function cdId() {
    var r = new Uint8Array(16);
    window.crypto.getRandomValues(r);
    return hexOf(r);
  }

  /* ---- the owner's outbox ---------------------------------------------------------------------------------------------------
   * A row for each send, written the moment its pieces exist and before anything else is done with them:
   *   { id, card, mint, unit, amount, D, at, weeks, token, nonces, key, refund, state, posted: { W: ms }, tries,
   *     copyAt, copiedAt, copyNever, picked: { nonce: true }, pickedAt, backAt, from }
   * `state`: 'out' (waiting; `picked`/`heardAt` where a pickup proof named its pieces, `seenOn` those this phone's read saw on it),
   * 'oncard' (every piece known on the card: written at this phone, or listed by this phone's own read of the card),
   * 'back' (taken back after its date), 'kept' (made but not as the card writes it: never posted, taken back after its date), 'dust' (its
   * pieces worth no more than the mint charges to take them back: finished, never asked about again). */
  function cdRows() {
    var l = load(CD_OUT, []);
    return Array.isArray(l) ? l.filter(function (r) { return r && typeof r === 'object' && typeof r.id === 'string' && typeof r.card === 'string'; }) : [];
  }
  function cdPut(row) {
    var rows = cdRows().filter(function (r) { return r.id !== row.id; });
    rows.push(row);
    mustSave(CD_OUT, rows);
  }
  // a row written as any other list is, never from the store's reserve; whether it was written
  function cdPutSoft(row) {
    var rows = cdRows().filter(function (r) { return r.id !== row.id; });
    rows.push(row);
    return save(CD_OUT, rows) === true;
  }
  /* The list's size as stored, and the most it may be for drop-offs to be filed (08k-card-dropoff.js `doRoom`): far below the room the
   * wallet keeps free for payments. */
  var CD_STORE_MOST = 2 * 1024 * 1024;
  function cdStoreBytes() {
    try { return String(FoxyStore.getItem(CD_OUT) || '').length; } catch (e) { return 0; }
  }
  /* Finished rows (taken back, refused, spent, worth less than the mint's fee to take back, or seen on the card by this phone) keep no token from then on, and are removed
   * CD_DONE_KEEP_MS after they finished. (A row an earlier build marked on the card on a pickup proof alone keeps its token: the
   * take-back may still need it, `cdBackable`.) Answers how many changed. */
  var CD_DONE_KEEP_MS = 30 * 24 * 3600 * 1000;
  function cdTidy() {
    var rows = cdRows();
    var nowMs = Date.now();
    var changed = 0;
    var out = rows.filter(function (r) {
      var done = r.state === 'back' || r.state === 'refused' || r.state === 'spent' || r.state === 'dust' || (r.state === 'oncard' && !cdBackable(r));
      if (!done) return true;
      if (!(Number(r.doneAt) > 0)) { r.doneAt = nowMs; changed += 1; }
      if (r.token) { r.token = ''; changed += 1; }
      if (nowMs - Number(r.doneAt) > CD_DONE_KEEP_MS) { changed += 1; return false; }
      return true;
    });
    if (changed) save(CD_OUT, out);
    return changed;
  }
  function cdAmend(id, fields) {
    var rows = cdRows();
    var hit = null;
    rows.forEach(function (r) { if (r.id === id) { Object.assign(r, fields); hit = r; } });
    if (hit) save(CD_OUT, rows);
    return hit;
  }
  // open: waiting, and still inside its pickup window by this phone's clock
  function cdOpen(r, now) { return r.state === 'out' && Number(r.D) - cardDateMargin() > (now === undefined ? cdNow() : now); }
  /* Not checked at the mint yet: a drop-off from a Drop Off ID filed while the mint could not be asked (08k-card-dropoff.js `doIncoming`),
   * or any row rebuilt from a recovery copy (`cdCopyOne`, `restored`) until its own check held (`provenAt`), whatever an older build
   * marked on it. Such a row is shown nowhere, posted nowhere and written to no card; it is checked again (`cdRecheck`) and, never
   * checked, taken back after its date like any send (`cdTakeBack`, which checks the mint's proof first). */
  function cdUnproven(r) {
    return (!!r.incoming && r.checked !== true) || (r.restored === true && !(Number(r.provenAt) > 0));
  }

  /* A send's pieces cut: powers of two, none above `most` (0 for no cap), the fewest. Throws `too-many` where more than
   * CD_PIECES_MOST would be needed, saying the most that fits. */
  function cdSplit(amount, most) {
    var want = Math.round(Number(amount));
    if (!(want > 0)) throw cardError('bad-amount', 'Ask for an amount above zero.');
    // a whole number a mint could issue: one with no end doubled `top` for ever (neon CRIT-01)
    if (!Number.isSafeInteger(want)) throw cardError('bad-amount', 'That amount is more than a mint issues.');
    var top = 1;
    var cap = Number(most) > 0 ? Math.round(Number(most)) : 0;
    while (top * 2 <= want && (!cap || top * 2 <= cap)) top *= 2;
    var out = [];
    var left = want;
    while (left >= top && out.length <= CD_PIECES_MOST) { out.push(top); left -= top; }
    for (var p = top / 2; p >= 1 && left > 0; p /= 2) if (left >= p) { out.push(p); left -= p; }
    if (out.length > CD_PIECES_MOST || left > 0) {
      var fit = (cap ? top : Math.pow(2, Math.floor(Math.log2(want)))) * CD_PIECES_MOST;
      throw cardError('too-many', 'That is more than one tap puts on the card.', { most: Math.min(fit, want - 1) });
    }
    return out;
  }

  /* The owner's send: `amount` in the card's unit (cents for dollars), made at the card's mint and filed for pickup. Resolves
   * { id, amount, unit, D, closes, pieces }. Refuses before anything is made: a card not this phone's, handed over, not at this
   * phone's mint, with no route, or whose secret this phone does not trust now, or while another send to the same card is still on
   * its way (`cdSending`). */
  // the cards a send for pickup is on its way to: a second send to one is refused until the first settles (review of the lows-a fixes, L4)
  var cdSending = /** @type {Object<string, boolean>} */ ({});
  function cdSend(cardKey, amount, opts) {
    var o = opts || {};
    if (!CARD_DELIVERY) return Promise.reject(cdOffError('Sending money to a card for pickup is not in this version of Foxy. Nothing was sent.'));
    var row = cardsOnFile()[cardKey];
    if (!row || !CD_HEX33.test(String(row.refundKey || '')) || !(Number(row.refundIndex) >= 0)) {
      return Promise.reject(cardError('not-yours', 'Only the phone that owns a card can send it money for pickup.'));
    }
    var seen = cardSeenAll()[cardKey];
    if (seen && seen.handed) return Promise.reject(cardError('handed', 'This card belongs to another phone now. Nothing was sent.'));
    if (seen && (seen.locked || seen.blocked)) return Promise.reject(cardError('locked', 'This card can’t take money now. Nothing was sent.'));
    var w0;
    try { w0 = need(); } catch (e) { return Promise.reject(e); }
    if (canonicalMint(row.mint) !== mintOf(w0)) {
      return Promise.reject(cardError('other-mint', 'That card’s money is at ' + hostOf(row.mint) + '. Switch to it first.', { mint: canonicalMint(row.mint) }));
    }
    if (!routeOpen()) return Promise.reject(cardError('no-route', 'There is no connection to the mint. Nothing was sent.'));
    var unit = unitOf(o.unit) || unitOf(row.unit) || 'sat';
    if (unit !== 'sat' && unit !== 'usd') return Promise.reject(cardError('wrong-unit', 'This card can’t hold that.'));
    var denominations;
    try { denominations = cdSplit(amount, o.most !== undefined ? o.most : cdMostPiece(cardKey, unit)); } catch (e) { return Promise.reject(e); }
    var want = denominations.reduce(function (a, b) { return a + b; }, 0);
    var R = String(row.refundKey).toLowerCase();
    var D = 0, keys = null;
    /* (a screen that let its button go after two minutes with no answer, 26v-card-delivery.js `fcDropSend`, cannot make a second
     * drop-off for the same card while the first may still make one) */
    if (cdSending[cardKey]) return Promise.reject(cardError('sending', 'Money for this card is still being sent. Nothing more was sent.'));
    cdSending[cardKey] = true;
    var done = function () { delete cdSending[cardKey]; };
    return cardSecretsLoad(cardKey).then(function () {
      if (!cardSecretTrusted(cardKey)) throw cardError('keys-needed', CARD_KEYS_CHECK_WORDS);
      // D: the hold from now, to the second, never a date this phone's own top-ups of the card use
      var used = cardDatesAll()[cardKey] || {};
      D = cdNow() + cardHoldSecs();
      while (Object.prototype.hasOwnProperty.call(used, String(D)) || cdRows().some(function (r) { return r.card === cardKey && Number(r.D) === D; })) D += 1;
      keys = cardKeysToLock(cardKey, D, R);
      if (!keys || !keys.refund || keys.key === String(cardKey).toLowerCase()) throw cardError('keys-needed', CARD_KEYS_CHECK_WORDS);
      return unit === 'sat' ? w0 : cardWalletFor(unit, w0, false);
    }).then(function (w) {
      return FoxyWallet.sendToken(want, { unit: unit, lockTo: keys.key, lockUntil: D, refundTo: keys.refund, sigAll: true,
                                          denominations: denominations, purpose: 'card' }).then(function (made) { return { w: w, made: made }; });
    }).then(function (x) {
      var made = x.made;
      var info = FoxyWallet.tokenInfo(made.token) || { proofs: [] };
      var nonces = (info.proofs || []).map(function (p) { var parts = cardSecretParts(p.secret); return parts ? parts.nonce : ''; });
      var at = cdNow();
      /* Filed first: from here the pieces exist, only the card can spend them before D and only this phone after, and this row is
       * how they reach the card or come back. Nothing that can throw comes before it. */
      var out = { id: cdId(), card: cardKey, mint: canonicalMint(row.mint), unit: unit, amount: cardMade(made), D: D, at: at,
                  weeks: cdWeeksFor(at, D), token: made.token, nonces: nonces, key: keys.key, refund: keys.refund, state: 'out',
                  posted: {}, tries: 0, hash: made.hash || '', from: String(o.from || '') };
      cdPut(out);
      try { amendTx(made.hash, { memo: 'for pickup', card: cardKey }); } catch (e1) {}
      // every piece as the card rebuilds it, with the mint's proof: otherwise it is kept, never posted, and comes back after D
      var bad = cdMadeProblem(x.w, made.token, keys, D);
      if (bad) {
        cdAmend(out.id, { state: 'kept', why: bad });
        throw cardError('misfit-kept', 'That money was made but is not as the card writes it, so it was not sent. It comes back to this phone after ' + 'its date.');
      }
      console.log('[foxy] card: ' + cardSaid(out.amount, unit) + ' sent for pickup, in ' + nonces.length + ' pieces, open until ' + (D - cardDateMargin()));
      setTimeout(function () { cdPostAll().then(null, function () {}); }, 0);
      return { id: out.id, amount: out.amount, unit: unit, D: D, closes: D - cardDateMargin(), pieces: nonces.length };
    }).then(function (r) { done(); return r; }, function (e) { done(); throw e; });
  }

  // the largest piece a send may hold: the card's day's limit as this phone last read it (a larger piece the card refuses, 6A8F)
  function cdMostPiece(cardKey, unit) {
    var rec = cardSeenAll()[cardKey];
    var lim = rec ? Math.max(0, Math.round(Number(rec.limit) || 0)) : 0;
    // (the limit is in the record's unit; a piece of the other unit is not capped by it here)
    return (rec && (rec.unit || 'sat') === unit) ? lim : 0;
  }

  /* What is wrong with a token made for a card, or '': every secret the card's (format 4, the date's keys), and the mint's proof on
   * every piece. */
  function cdMadeProblem(w, token, keys, D) {
    var info = null;
    try { info = FoxyWallet.tokenInfo(token); } catch (e) { info = null; }
    var ps = (info && info.proofs) || [];
    if (!ps.length || ps.length > CD_PIECES_MOST) return 'pieces';
    for (var i = 0; i < ps.length; i++) {
      var parts = cardSecretParts(ps[i].secret);
      var built = '';
      try { built = parts ? cardSecret(parts.nonce, keys.key, D, keys.refund, CARD_FORMAT_ALL) : ''; } catch (e2) { built = ''; }
      if (!built || built !== String(ps[i].secret)) return 'secret';
    }
    if (!mintSigned(w, ps)) return 'proof';
    return '';
  }

  /* ---- posting -------------------------------------------------------------------------------------------------------------- */

  // the c a row was made under: one this phone holds for the card that gives the row's keys for its date
  function cdCFor(row) {
    var held = (cardSecretsHeld[row.card] || []).slice().reverse();
    var files = cardsOnFile()[row.card] || {};
    var R = String(files.refundKey || '').toLowerCase();
    for (var i = 0; i < held.length; i++) {
      try {
        var k = cardKeysFrom(row.card, held[i].c, held[i].refundKey || R, Number(row.D));
        if (k.key === row.key && k.refund === row.refund) return held[i].c;
      } catch (e) {}
    }
    return '';
  }

  function cdPad(n) {
    var r = new Uint8Array(2);
    window.crypto.getRandomValues(r);
    return new Array(((r[0] << 8) | r[1]) % (Math.max(64, Math.floor(n / 2)) + 1) + 1).join('0');
  }

  // a message for box j of week W, signed by s(W,j)
  /* a message for box j of week W, signed by s(W,j) and by the owner's key (`own`, `cdOwnerPub`); a drop-off the owner checked and posts
   * to box 0 carries `drop: 1`, which says to a reader that it is a drop-off (`cdFit`, `cdDropShape`), and nothing of whom it came from:
   * its Drop Off ID's tag, which it carried until 2026-11-27, let anyone who read the card's INBOX count each person's drop-offs and follow
   * them week to week (red team, L2). Whom it came from stays on this phone's own row (`from`). */
  function cdBody(row, W, j, box, ownKey) {
    var m = /** @type {any} */ ({ v: 1, type: CD_TYPE, W: W, j: j, id: row.id, D: Number(row.D), token: row.token });
    if (row.incoming) m.drop = 1;
    m.sig = cdSign(m, box.s);
    m.own = String(window.CashuTS.schnorrSignDigest(new Uint8Array(cdOwnDigest(m)), ownKey)).toLowerCase();
    m.pad = cdPad(String(row.token).length);
    return JSON.stringify(m);
  }

  /* A message posted twice, each wrap at a second of its own (NIP-59's backdating picks one at random for every wrap, FoxyBridge's
   * `nostrSend`): a flood of junk at one wrap's very second, which a look can be asked no finer than, leaves the other. Resolves once the
   * first is taken; the second's failure is nothing. */
  function cdPostTwice(to, body) {
    return deliverOverNostr(to, body()).then(function (x) {
      return deliverOverNostr(to, body()).then(function () { return x; }, function () { return x; });
    });
  }

  /* ---- money a phone made for a card and could not write, dropped off for the card's next tap at ANY Foxy phone (build 3; the keeper's
   * decisions of 2026-11-21: any phone picks up, owned and simple cards alike) ----------------------------------------------------------
   *
   * A phone makes pieces for a card (SEND > FOXY CARD, a top-up, a till's change tail), locked to the card's own keys for a date (dated,
   * with its refund key, on a card with an owner; undated on a simple card), and the final tap is cancelled or breaks before they are
   * on. Neither the card nor the mint tells another phone of them: their secrets are that phone's. So that phone drops them off for the card
   * (`cdHandOffAll`), and any Foxy phone that reads the card later picks them up (`cdHandOffLook`) and puts them on at the card's next tap
   * with its PIN, as any load (`cdRowsForTap`). No card change.
   *
   * Where: a box of the week whose name comes from the card's key alone, which every reader of the card is told with no PIN (GET_KEY):
   *   H_W = SHA-256("foxy-card-handoff-v1" ‖ P ‖ W)   (W the week, 4 bytes), and its box `cdBox(H_W, 0)`: the Nostr key b·G it is
   * gift-wrapped to, and the key s that signs it. What a relay sees is a wrap to a key it cannot tie to the card unless it knows the card's
   * key, at a time; the amount is inside the wrap, padded (`cdPad`). Anybody who knows the card's key can read it, and can post there: so
   * nothing in it is trusted but what is checked. A message: { v: 1, type: 'foxy-card-handoff', W, j: 0, id, D, token, pad, sig }, D the
   * pieces' date (0 for undated), sixteen pieces at the most (one tap's), posted to this week's box and again once a day while owed.
   *
   * A reader, after the card is let go (never while a sheet is up, `cdHandOffSoon`), looks in the boxes of this week and the two before,
   * keeps a message only where every piece is a card piece of one date (dated with a refund key, at least the pickup margin before its
   * date; or undated with none), of the card's mint and unit, its mint's proof (DLEQ) holding and the mint saying UNSPENT. What passes is
   * held for this session, an hour at the most (`cdHandFound`): the money is the card's, never this phone's, in no history and no
   * balance. At the card's next tap here with the PIN it goes on as any load does: the card's keys for each date asked under the PIN and
   * every secret rebuilt byte for byte before anything is written (`cardWriteKeys`), so money locked to any other key is never written;
   * the card answers a piece it holds already 6A94, so it goes on once whoever writes it. The maker keeps its owed row, marked `elsewhere`
   * (may have been picked up elsewhere), out of any balance; it ends when its own tap finds the pieces on the card, or is let go when the
   * mint says they are spent (`cardOwedPrune`, before any write). One switch: CARD_HANDOFF (on in build 3). */
  var CARD_HANDOFF = true;
  function cardHandOff(on) {
    if (on !== undefined) CARD_HANDOFF = !!on;
    return CARD_HANDOFF;
  }
  var CD_HANDOFF_LABEL = 'foxy-card-handoff-v1';
  var CD_HANDOFF_TYPE = 'foxy-card-handoff';
  // the weeks a reader looks back over: this one and the two before (a maker posts again daily while it is owed)
  var CD_HANDOFF_WEEKS = 3;
  var CD_HANDOFF_AGAIN_MS = 24 * 3600 * 1000;
  // a drop-off row of this phone's partly spent or pending at the mint (`cdHandOffFresh`): asked again after this, not at every tap
  var CD_HANDOFF_PART_MS = 6 * 3600 * 1000;
  // what a look found is put on only this long after it (the mint's UNSPENT is that old at the most)
  var CD_HANDOFF_FOUND_MS = 3600 * 1000;
  /* and nothing dropped off (or a maker's own row of it) is written unless the mint said UNSPENT for every piece this recently, with no card
   * held: asked again right before the sheet that writes it opens (`cdHandOffFresh`). Another phone may have put it on and the card spent
   * it since the look; written again, the card would hold pieces the mint has spent.
   * What the mint's UNSPENT cannot say: pieces the card signed away to a till with no route that has not posted yet are still UNSPENT at
   * the mint. There the window rests on the card itself: its paid list (3.0), which is to refuse a piece it has paid with, and 6A94 for a
   * piece it still holds. Not checked here against the card program: a card that would take such a piece again would hold one a till may
   * still post (review of b29, low 2). */
  var CD_HANDOFF_FRESH_MS = 2 * 60 * 1000;
  /* a look of a card's boxes checks this many messages at the most; a till looks at most once in CD_HANDOFF_LOOK_MS a card after a
   * payment the card covered (any other phone looks at every tap: the keeper, 2026-12-02, 08l-dropoff-pickup.js `cdpReadLook`) */
  var CD_HANDOFF_PER_LOOK = 6;
  var CD_HANDOFF_LOOK_MS = 30 * 60 * 1000;
  // how long a foreign mint's wallet may take to load before the asking right before a write gives up (the write goes on without it)
  var CD_HANDOFF_FRESH_WAIT = 8000;
  function cdHandOffName(cardKey, W) {
    if (!CD_HEX33.test(String(cardKey || '').toLowerCase())) throw new Error('That is not a card key.');
    return hexOf(sha256(cardAscii(CD_HANDOFF_LABEL).concat(cardBytesOf(String(cardKey).toLowerCase()), cardBytesOf(cdU32(W)))));
  }
  function cdHandOffBox(cardKey, W) { return cdBox(cdHandOffName(cardKey, W), 0); }
  /* A piece by more than its nonce: its nonce and its C. Two pieces with one nonce and two Cs are twins (the mint signed the same secret
   * twice, for whoever read it), and neither is taken for the other (DEP-C2's shape, as the drop-offs keep a shared piece off the card). */
  function cdPieceId(nonce, C) { return String(nonce || '') + '|' + String(C || '').toLowerCase(); }
  /* A token's pieces as a card's: all of one date D, dated with a refund key or undated with none, each locked to a key. { D, nonces } or null. */
  function cdHandOffParts(ps) {
    var D = -1, nonces = [], ids = [];
    for (var i = 0; i < ps.length; i++) {
      var parts = cardSecretParts(ps[i] && ps[i].secret);
      if (!parts || !parts.all || !CD_HEX33.test(String(parts.key || '')) || !CD_HEX32.test(String(parts.nonce || ''))) return null;
      var d = Number(parts.date) || 0;
      if (d > 0 ? !CD_HEX33.test(String(parts.refundKey || '')) : !!parts.refundKey) return null;
      if (D < 0) D = d;
      if (d !== D) return null;
      nonces.push(parts.nonce);
      ids.push(cdPieceId(parts.nonce, ps[i].C));
    }
    return ps.length ? { D: D, nonces: nonces, ids: ids } : null;
  }

  /* ---- the maker's side ---- */
  // the owed rows of money this phone made for a card and has not seen on it: pieces, not the card's own change
  function cdHandOffDue() {
    var now = Date.now();
    return cardStore(CARD_OWED).filter(function (r) {
      if (!r || r.stuck || Array.isArray(r.blind) || typeof r.token !== 'string' || !CD_HEX33.test(String(r.card || ''))) return false;
      // (a payment's change still asked of its card on this phone: not dropped off until that flow lets it go, `cdHandOffHold`)
      if (cdHandOffHeldNow(r)) return false;
      return now - (Number(r.handedAt) || 0) >= CD_HANDOFF_AGAIN_MS;
    });
  }
  /* The rows of a payment whose flow is still asking for its card here (the change tap, then REST OF THE CHANGE NEEDS THE PIN): not
   * dropped off while it does, so that a PIN tap made straight away writes them with no asking of the mint first (a row dropped off is
   * written only with the mint's fresh UNSPENT, `cardWriteOwed`). In memory alone, by the payment's entry (`forHash`), and never for
   * longer than CD_HANDOFF_HOLD_MOST, the app's own hold of a card payment's confirmation (26f-flashcard.js FC_HOLD_MS): a restart
   * forgets it, and the drop-off goes out as it always did. Let go (`ms` 0) or run out, the drop-off is posted at once (`cdHandOffSoon`).
   * The card-tail fix, 2026-11-26 (F2 of the review of that day). */
  var CD_HANDOFF_HOLD_MOST = 150000;
  var cdHandOffHeld = /** @type {Object<string, number>} */ ({});
  var cdHandOffHeldT = /** @type {Object<string, any>} */ ({});
  function cdHandOffHold(forHash, ms) {
    var h = String(forHash || '');
    if (!h) return false;
    clearTimeout(cdHandOffHeldT[h]);
    delete cdHandOffHeldT[h];
    var n = Math.min(CD_HANDOFF_HOLD_MOST, Math.max(0, Math.round(Number(ms) || 0)));
    if (!(n > 0)) {
      var was = Number(cdHandOffHeld[h]) > 0;
      delete cdHandOffHeld[h];
      if (was) cdHandOffSoon();
      return was;
    }
    cdHandOffHeld[h] = Date.now() + n;
    cdHandOffHeldT[h] = setTimeout(function () {
      delete cdHandOffHeldT[h];
      if (!(Number(cdHandOffHeld[h]) > 0)) return;
      delete cdHandOffHeld[h];
      console.log('[foxy] card: the hold on a payment\u2019s change ran out; what is still owed to the card is dropped off');
      cdHandOffSoon();
    }, n);
    return true;
  }
  function cdHandOffHeldNow(r) {
    var until = r && r.forHash ? Number(cdHandOffHeld[String(r.forHash)]) || 0 : 0;
    return until > Date.now();
  }
  function cdHandOffSoon() {
    if (!CARD_HANDOFF) return;
    setTimeout(function () { cardAfter(function () { cdHandOffAll().then(null, function () {}); }); }, 0);
  }
  var cdHandOffBusy = null;
  // the owed rows whose drop-off is being posted in this session (their `outUnsure`, set before the post, counts once it has ended or after a restart)
  var cdHandOffPosting = /** @type {Object<string, boolean>} */ ({});
  function cdHandOffAll() {
    if (!CARD_HANDOFF || !routeOpen()) return Promise.resolve(0);
    if (cdHandOffBusy) return cdHandOffBusy;
    var sent = 0;
    var run = cdHandOffDue().reduce(function (chain, r) {
      return chain.then(function () {
        // (a sheet up between two rows: the rest after it has gone)
        if (cardSheetUp()) { cdHandOffSoon(); return null; }
        var info = null;
        try { info = FoxyWallet.tokenInfo(r.token); } catch (e) { info = null; }
        var ps = (info && info.proofs) || [];
        var shape = cdHandOffParts(ps);
        if (!shape) { console.log('[foxy] card: money owed to a card here is not dropped off: not card pieces of one date'); return null; }
        if (shape.D > 0 && shape.D - cardDateMargin() <= cdNow()) { console.log('[foxy] card: money owed to a card here is not dropped off: its pickup has closed'); return null; }
        var D = shape.D;
        var W = cdWeekOf(cdNow()), box = cdHandOffBox(r.card, W);
        var at0 = canonicalMint(String((info && info.mint) || '')), u0 = unitOf(info && info.unit) || 'sat';
        // (in tokens of CD_PIECES_MOST pieces at the most: what one tap writes)
        var toks = [];
        for (var q = 0; q < ps.length; q += CD_PIECES_MOST) toks.push(encodeToken(at0, ps.slice(q, q + CD_PIECES_MOST), u0));
        var all = true, anySent = false, unsure = false, bySheet = false;
        var wasMarked = !!r.elsewhere, wasUnsure = !!r.outUnsure;
        /* (the parts posted already by a run a card sheet cut short: not posted again; the rest go once the sheet has gone, not an hour on,
         * external audit 2026-11-23) */
        var sentParts = (wasMarked && Array.isArray(r.sentParts)) ? r.sentParts.filter(function (n) { return Number.isSafeInteger(n) && n >= 0; }) : [];
        /* (marked before anything is posted: once the pieces are out, another phone may put them on, review of b29; and as possibly out,
         * `outUnsure`, so a phone shut right after a relay took a message writes it only with the mint's fresh word, re-review LOW 2) */
        try { mustSave(CARD_OWED, cardStore(CARD_OWED).map(function (x) { return (x && x.id === r.id) ? Object.assign({}, x, { elsewhere: true, outUnsure: true }) : x; })); }
        catch (eM) { console.warn('[foxy] card: money for a card was not marked before its drop-off; not posted now'); return null; }
        cdHandOffPosting[r.id] = true;
        return toks.reduce(function (ch, tok, k) {
          return ch.then(function () {
            if (sentParts.indexOf(k) >= 0) return null;
            if (cardSheetUp()) { all = false; bySheet = true; return null; }
            var m = /** @type {any} */ ({ v: 1, type: CD_HANDOFF_TYPE, W: W, j: 0, id: cdId(), D: D, token: tok });
            m.sig = cdSign(m, box.s);
            m.pad = cdPad(String(tok).length);
            return cdPostTwice(cidNprofile(box.Q), function () { return JSON.stringify(m); }).then(function () { sent += 1; anySent = true; sentParts.push(k); },
              function (e) {
                all = false;
                bySheet = false;
                // (a phone that has no way to post at all sent nothing; anything else may have reached a relay)
                if (!/unknown action|not in this test|not available/i.test(String((e && e.message) || e))) unsure = true;
                console.warn('[foxy] card: money for a card was not dropped off yet:', (e && e.message) || e);
              });
          });
        }, Promise.resolve()).then(function () {
          delete cdHandOffPosting[r.id];
          if (!all) {
            // (nothing of it can have gone out: the mark is taken off again, and the row is this phone's alone as before)
            if (!anySent && !unsure) {
              if (!wasMarked || !wasUnsure) {
                try { mustSave(CARD_OWED, cardStore(CARD_OWED).map(function (x) { if (!(x && x.id === r.id)) return x; var y = Object.assign({}, x); if (!wasMarked) delete y.elsewhere; if (!wasUnsure) delete y.outUnsure; return y; })); } catch (eU) {}
              }
            } else {
              /* (some of it out, or perhaps: from now on written only with the mint's fresh word, `cardWriteOwed`. The parts out are noted; cut
               * short by a card sheet alone, the row stays due and the rest go once the sheet has gone, `cdHandOffSoon`; a post that failed
               * is tried again in an hour) */
              try {
                mustSave(CARD_OWED, cardStore(CARD_OWED).map(function (x) {
                  if (!(x && x.id === r.id)) return x;
                  var y = Object.assign({}, x, { sentParts: sentParts.slice() });
                  if (anySent && !bySheet) y.handedAt = Number(x.handedAt) || Date.now() - CD_HANDOFF_AGAIN_MS + 3600000;
                  if (!anySent) y.outUnsure = true;
                  return y;
                }));
              } catch (eU2) {}
            }
            if (cardSheetUp()) cdHandOffSoon();
            return;
          }
          // (the row stays owed here, marked: another phone may put it on, as with an offline payment's change, decision 8)
          try {
            mustSave(CARD_OWED, cardStore(CARD_OWED).map(function (x) { if (!(x && x.id === r.id)) return x; var y = Object.assign({}, x, { handedAt: Date.now() }); delete y.sentParts; return y; }));
          } catch (eS) { console.warn('[foxy] card: a drop-off was posted and not written down; it is posted again later'); }
          console.log('[foxy] card: ' + cardSaid(sumProofs(ps), u0) + ' made for a card and not on it yet was dropped off for its next tap on any Foxy phone (' + toks.length + ' message(s))');
        });
      });
    }, Promise.resolve()).then(function () { return sent; });
    cdHandOffBusy = run;
    var done = function () { cdHandOffBusy = null; };
    run.then(done, done);
    return run;
  }

  /* ---- a reader's side ---- */
  /* cards read in this session, for a look after the tap: { key: { card, at, onCard, kept } }. `kept`: the pieces known on the card from
   * a read that proved the card's key (AUTH) and from this phone's own writes, all this session; `onCard`: those and the last read's own
   * listing, proved or not, for that read's look alone (review of b30 mailbox-fix L-b: a read with no proof is a payment's, and a pretend
   * card with the real one's key could list a drop-off's nonces in it; kept all session, that hid the drop-off on this phone even after
   * the real card was read) */
  var cdHandSeen = /** @type {Object<string, any>} */ ({});
  // what a look found and checked: { key: { at, drops } }, for this session alone
  var cdHandFound = /** @type {Object<string, {at: number, drops: Array<any>}>} */ ({});
  var cdHandLookedAt = /** @type {Object<string, number>} */ ({});
  // at a read of any card: noted, and its boxes looked in once its sheet is gone (`cdHandOffSoon`)
  function cdHandOffNote(card) {
    if (!CARD_HANDOFF || !card || !card.key || !card.record || !card.record.mint || !card.info) return;
    // (each piece on the card by its nonce, with its C where the read gave it: `cdHandOffCheck` tells a twin from the piece itself)
    /* (and every piece an earlier proved read or write here knew on it, this session (`kept`): a nonce once on a card never waits for it again (spent from
     * it, the mint says SPENT), and a read of a payment lists only the pieces it pays from, so a look after it found again as waiting
     * what the card held already, review of b30 M1) */
    var kept = Object.assign({}, (cdHandSeen[card.key] && cdHandSeen[card.key].kept) || {});
    var onCard = Object.assign({}, kept), sets = {};
    (card.pieces || []).forEach(function (x) {
      if (x && x.nonce) { onCard[x.nonce] = x.C ? String(x.C).toLowerCase() : true; if (card.proved) kept[x.nonce] = onCard[x.nonce]; }
      if (x && x.keyset) sets[String(x.keyset).toLowerCase()] = true;
    });
    (card.keysets || []).forEach(function (x) { if (x && x.keyset) sets[String(x.keyset).toLowerCase()] = true; });
    cdHandSeen[card.key] = { at: Date.now(), onCard: onCard, kept: kept, sets: sets,
      card: { key: card.key, record: { mint: canonicalMint(card.record.mint), unit: card.record.unit || 'sat', refundKey: String(card.record.refundKey || '').toLowerCase() },
              // (whether the card has an owner, for who may pick up what waits for it: 08l-dropoff-pickup.js `cdpOwner`)
              info: { units: !!card.info.units, limit: Number(card.info.limit) || 0, owner: !!card.info.owner } } };
    // (what this read lists on the card no longer waits for it, whoever put it on: review of b30 M1 and L1)
    try { cdFoundPrune(card.key); } catch (eP) {}
    // (one look in both of the card's boxes, once the card is let go and its payment is done: 08l-dropoff-pickup.js `cdpReadLook`)
    cdpReadLook(card.key);
  }
  // (a look stopped by a card sheet, `cdHandOffCheck`'s stop: the one look after the tap again, `cdpReadLook`)
  function cdHandLookSoon(cardKey) { cdpReadLook(cardKey); }
  /* A hand-off box that held more than one look takes (a flood: anybody who knows the card's key can post to it) is not looked in again
   * for that card for CD_LOOK_CAPPED_MS, as a delivery box is (`cdLookUntil`). */
  var cdHandUntil = /** @type {Object<string, number>} */ ({});
  /* The look: the card's boxes of CD_HANDOFF_WEEKS weeks, every message held to its box's key as it arrives (`cdMail`), read and
   * checked (`cdHandOffCheck`). Resolves { amount, unit, drops }. */
  // a look in flight, by card: a second asked for meanwhile is the same one (08l-dropoff-pickup.js `cdpLook`)
  var cdHandLooking = /** @type {Object<string, Promise<any>|undefined>} */ ({});
  function cdHandOffLook(cardKey) {
    if (cdHandLooking[cardKey]) return cdHandLooking[cardKey];
    var run = cdHandOffLookNow(cardKey);
    cdHandLooking[cardKey] = run;
    var done = function () { if (cdHandLooking[cardKey] === run) delete cdHandLooking[cardKey]; };
    run.then(done, done);
    return run;
  }
  /* What a look in the hand-off box asks (its weeks, the keys its messages are signed by, the secrets, since when), or null where none is
   * to be made now: the switch off, no read here, or its box paused after a flood (`cdHandUntil`). */
  function cdHandOffPrep(cardKey) {
    var seen = cdHandSeen[cardKey];
    if (!CARD_HANDOFF || !seen || Date.now() < (cdHandUntil[cardKey] || 0)) return null;
    var W0 = cdWeekOf(cdNow()), weeks = [];
    for (var k = CD_HANDOFF_WEEKS - 1; k >= 0; k--) weeks.push(W0 - k);
    var signers = /** @type {Object<string, Array<string>>} */ ({}), secrets = [];
    weeks.forEach(function (W) { var box = cdHandOffBox(cardKey, W); signers[W + '|0'] = [box.S]; secrets.push(box.b); });
    var since = Math.max(0, weeks[0] * CD_WEEK - 2 * 86400, cdNow() - CD_LOOK_MOST_SECS);
    return { seen: seen, weeks: weeks, signers: signers, secrets: secrets, since: since };
  }
  function cdHandOffLookNow(cardKey) {
    var none = { amount: 0, unit: '', drops: [] };
    if (!routeOpen() || cardSheetUp()) return Promise.resolve(none);
    var p = cdHandOffPrep(cardKey);
    if (!p) return Promise.resolve(none);
    cdHandLookedAt[cardKey] = Date.now();
    return cdLookDeep([{ secrets: p.secrets }], p.since, p.signers, {}, null, { box: 'hand' }).then(function (deep) {
      return cdHandOffFinish(cardKey, p, deep.bodies || [], !!(deep.whole || Object.keys(deep.cut).length || Object.keys(deep.still).length));
    });
  }
  /* What a look heard in the hand-off box (`bodies`), checked, joined to what a look of the last hour found, and kept (`cdHandFound`);
   * `capped`, a look that met a bound: the box paused (`cdHandUntil`). Resolves { amount, unit, drops }. */
  function cdHandOffFinish(cardKey, p, bodies, capped) {
    if (capped) {
      cdHandUntil[cardKey] = Date.now() + CD_LOOK_CAPPED_MS;
      console.log('[foxy] card: its drop-off box held more than one look takes; not looked in again for a while');
    }
    /* (held to the card's read as it is now, never to the one taken when the look began: a tap since, here, may have read the card again
     * or written to it, and a look that ran across it found again what that tap had just written, review of b30 M1) */
    return cdHandOffCheck(cdHandSeen[cardKey] || p.seen, bodies, p.weeks).then(function (drops) {
      /* (what earlier looks found and this one did not find again: kept only within an hour of its own find (`foundAt`, never stamped
       * again by a later look, so the hour runs out with a look at every tap), and only where no piece of it is on the card now nor
       * said SPENT by the mint since (`cdHandStill`), review of b30 M1) */
      /* (kept: held to what a proved read or a write here knew on the card, `cdOnCardKept`; what is offered now, to the last read too,
       * proved or not, `cdHandStill`: a read with no proof hides a find no longer than until the next read, review of b30 mailbox-fix L-b) */
      var keptOn = cdOnCardKept(cardKey);
      var had = ((cdHandFound[cardKey] && cdHandFound[cardKey].drops) || []).filter(function (d) { return cdHandStill(cardKey, d, keptOn); });
      var ids = {};
      var kept = drops.concat(had).filter(function (d) { if (ids[d.id]) return false; ids[d.id] = true; return cdHandStill(cardKey, d, keptOn); });
      // (a twin between what this look found and what an earlier one did, or a piece in both: the larger kept, `cdHandOffPick`)
      kept = cdHandOffPick(kept);
      cdHandFound[cardKey] = { at: Date.now(), drops: kept };
      var all = kept.filter(function (d) { return cdHandStill(cardKey, d); });
      var sums = cdByUnit(all);
      if (all.length) console.log('[foxy] card: ' + cardSaid(sums.amount, sums.unit || 'sat') + ' another phone made for this card is waiting for it; it goes on at its next tap here with the PIN');
      return { amount: sums.amount, unit: sums.unit, drops: all };
    });
  }
  function cdHandOffCheck(seen, bodies, weeks) {
    var card = seen.card, key = card.key, mint = card.record.mint;
    var read = [];
    /* (this phone's own money for the card, its owed rows: never "found" here. The maker writes it from its owed row (`cardWriteOwed`, once
     * the mint said UNSPENT within two minutes); found again in the box as well, a look after every tap (the keeper, 2026-12-02) offered
     * the maker its own owed money as MONEY FOUND and wrote it a second way, its row left open, review of b30 M1) */
    var ownSecs = /** @type {Object<string, boolean>} */ ({});
    try {
      cardStore(CARD_OWED).forEach(function (r) {
        if (!r || r.card !== key || typeof r.token !== 'string') return;
        var ti = null;
        try { ti = FoxyWallet.tokenInfo(r.token); } catch (eT) { ti = null; }
        ((ti && ti.proofs) || []).forEach(function (p) { if (p && p.secret) ownSecs[String(p.secret)] = true; });
      });
    } catch (eO) {}
    bodies.forEach(function (b) {
      var j = null;
      try { j = JSON.parse(b); } catch (e) { j = null; }
      if (!j || j.v !== 1 || j.type !== CD_HANDOFF_TYPE || j.j !== 0 || weeks.indexOf(j.W) < 0 || !CD_ID.test(String(j.id || '')) || typeof j.token !== 'string' || !Number.isSafeInteger(j.D) || j.D < 0) return;
      var info = null;
      try { info = FoxyWallet.tokenInfo(j.token); } catch (e2) { info = null; }
      var ps = (info && info.proofs) || [];
      if (!ps.length || ps.length > CD_PIECES_MOST) return;
      if (ps.some(function (p) { return !!ownSecs[String(p && p.secret)]; })) { console.log('[foxy] card: a drop-off for it is this phone’s own (owed here), not money found'); return; }
      // the same piece twice was counted at each repeat, and the note waiting for the card said more than it held (neon HIGH-12)
      if (repeatedProof(ps)) { console.log('[foxy] card: a drop-off for it was left: it names the same piece twice'); return; }
      var parts = cdHandOffParts(ps);
      if (!parts || parts.D !== j.D) { console.log('[foxy] card: a drop-off for it was left: not card pieces of its date'); return; }
      var shape = parts;
      if (j.D > 0 && j.D - cardDateMargin() <= cdNow()) { console.log('[foxy] card: a drop-off for it was left: its pickup has closed'); return; }
      if (!info || canonicalMint(String(info.mint || '')) !== mint) { console.log('[foxy] card: a drop-off for it was left: another mint'); return; }
      var u = unitOf(info.unit) || 'sat';
      if (!card.info.units && u !== (card.record.unit || 'sat')) { console.log('[foxy] card: a drop-off for it was left: another unit'); return; }
      /* (the card's owner holds its secret c: every secret rebuilt from it for the date, and money locked to anything else is never offered
       * there; any other phone has the card rebuild them at the PIN tap, `cardWriteKeys`, which writes nothing that does not fit) */
      if (!cdHandOffHolderFits(card, j.D, ps)) { console.log('[foxy] card: a drop-off for it was left: not locked to this card'); return; }
      // (a piece the card's own keys refused at a tap here, `cdHandOffMisfit`: never offered again in this session, nor asked of the mint)
      if (ps.some(function (p) { return !!cdHandRefused[String(p.secret)]; })) { console.log('[foxy] card: a drop-off for it was left: the card refused a piece of it here'); return; }
      /* (a piece whose nonce the card holds under another C is a twin of the one on it, not that piece: never put on, DEP-C2's shape) */
      var onC = function (i) { var c = seen.onCard && seen.onCard[shape.nonces[i]]; return typeof c === 'string' ? c : ''; };
      if (shape.ids.some(function (id, i) { return !!onC(i) && id !== cdPieceId(shape.nonces[i], onC(i)); })) {
        console.warn('[foxy] card: a drop-off for it was left: a piece of it has a twin on the card (the same nonce, another C)'); return;
      }
      // (on the card already: never. The same pieces read already in another message, and a piece read with another C, below)
      if (shape.nonces.every(function (n) { return seen.onCard && seen.onCard[n]; })) return;
      read.push({ id: String(j.id), card: key, token: j.token, unit: u, amount: sumProofs(ps), nonces: shape.nonces, ids: shape.ids, D: j.D, ps: ps, handoff: true,
                 amts: ps.map(function (p) { return satsOf(p.amount); }), secs: ps.map(function (p) { return String(p.secret); }) });
    });
    if (!read.length) return Promise.resolve([]);
    var home = !!wallet && mintOf(wallet) === mint;
    var units = {};
    read.forEach(function (d) { (units[d.unit] = units[d.unit] || []).push(d); });
    var wallets = {}, good = [], stopped = false;
    var stop = function () { if (stopped) return; stopped = true; cdHandLookedAt[key] = 0; cardAfter(function () { cdHandLookSoon(key); }); };
    /* (every check that asks the mint nothing first: keyset and unit, then the mint's proof (DLEQ), for every message; only then the cut
     * below, so made-up signatures never take the look's places, re-review of b29 LOW 1) */
    return Object.keys(units).reduce(function (chain, u) {
      return chain.then(function () {
        // (a sheet up between two askings: this look stops, and is made again once the sheet has gone)
        if (cardSheetUp()) { stop(); return null; }
        // the card's mint, whichever it is (decision 2 = B): this phone's own wallet where it is that mint, else one for the asking alone
        var gw = home ? (u === 'sat' ? Promise.resolve(wallet) : cardWalletFor(u, wallet, false)) : (u === 'sat' ? cardPickupWallet(mint) : Promise.reject(new Error('another unit at another mint')));
        return gw.then(function (w) {
          /* (a card's sheet up while the wallet loaded: no mint proof (DLEQ) is worked out over a tap's commands; the look stops and is
           * made again once the sheet has gone) */
          if (cardSheetUp()) { stop(); return; }
          wallets[u] = w;
          var sets = keysetsOf(mint, w);
          units[u].forEach(function (d) {
            if (!d.ps.every(function (p) { return keysetUnit(mint, p.id, w, sets) === u; })) { console.log('[foxy] card: a drop-off for it was left: a keyset not of its mint and unit'); return; }
            if (!d.ps.every(function (p) { return mintSigned(w, [p]); })) { console.log('[foxy] card: a drop-off for it was left: the mint’s proof does not hold'); return; }
            good.push(d);
          });
        }, function () { console.log('[foxy] card: a drop-off for it was left: no wallet for its mint and unit here'); });
      }).then(null, function () { return null; });
    }, Promise.resolve()).then(function () {
      if (stopped) return [];
      /* The mint asked first, by piece, and only then the same pieces in two messages sorted out (`cdHandOffPick`): the box is named and
       * signed from the card's key alone, so whoever read the card can post anything into it. Sorted out before the mint was asked, a
       * twin the attacker had blind-signed at 1 sat left the real piece unoffered with it, a copy holding one spent piece read first hid
       * the real message as seen, and six messages of spent pieces took every place of every look (outside red team 2, RT-JS1).
       * Pieces of keysets the card is known to hold first, then the soonest to close; at most CD_HANDOFF_PER_LOOK messages' new pieces
       * and one tap's worth of pieces twice over asked of the mint in one look. A piece the mint says SPENT is remembered for the
       * session and never asked about again, so spent pieces cannot take the places of the next look. */
      var known = seen.sets || {};
      var ofKnown = function (d) { return d.ps.every(function (p) { return !!known[cardShortId(String(p.id))]; }) ? 0 : 1; };
      good.sort(function (a, b) { return ofKnown(a) - ofKnown(b) || ((a.D || Infinity) - (b.D || Infinity)); });
      var stateOf = /** @type {Object<string, string>} */ ({});
      good.forEach(function (d) { d.ps.forEach(function (p) { if (cdHandSpent[String(p.secret)]) stateOf[String(p.secret)] = 'SPENT'; }); });
      var live = good.filter(function (d) { return !d.ps.some(function (p) { return stateOf[String(p.secret)] === 'SPENT'; }); });
      var byUnit = /** @type {Object<string, Array<any>>} */ ({});
      var asking = /** @type {Object<string, boolean>} */ ({});
      var messages = 0, pieces = 0;
      live.forEach(function (d) {
        var fresh = [];
        d.ps.forEach(function (p) { var sx = String(p.secret); if (!stateOf[sx] && !asking[sx] && !fresh.some(function (q) { return String(q.secret) === sx; })) fresh.push(p); });
        if (!fresh.length) return;
        if (messages >= CD_HANDOFF_PER_LOOK || pieces + fresh.length > 2 * CD_PIECES_MOST) return;
        messages += 1;
        pieces += fresh.length;
        fresh.forEach(function (p) { asking[String(p.secret)] = true; });
        byUnit[d.unit] = (byUnit[d.unit] || []).concat(fresh);
      });
      return Object.keys(byUnit).reduce(function (chain, u) {
        return chain.then(function () {
          if (cardSheetUp()) { stop(); return null; }
          var ps = byUnit[u];
          return cdStates(wallets[u], 'cardhandoff:' + cdId(), ps).then(function (states) {
            if (!Array.isArray(states) || states.length !== ps.length) return;
            ps.forEach(function (p, i) {
              var st = String(states[i] || '');
              stateOf[String(p.secret)] = st;
              if (st === 'SPENT') cdHandSpentAdd(String(p.secret));
            });
          });
        }).then(null, function () { return null; });
      }, Promise.resolve()).then(function () {
        if (stopped) return [];
        var now = Date.now();
        var unspent = live.filter(function (d) {
          var all = d.ps.every(function (p) { return stateOf[String(p.secret)] === 'UNSPENT'; });
          if (!all && d.ps.every(function (p) { return !!stateOf[String(p.secret)]; })) console.log('[foxy] card: a drop-off for it was left: the mint does not say it is unspent');
          return all;
        });
        return cdHandOffPick(unspent).map(function (d) {
          // (`foundAt`: when this look found it, the start of its hour, `cdHandStill`)
          var x = Object.assign({}, d, { freshAt: now, foundAt: now });
          delete x.ps;
          return x;
        });
      });
    });
  }
  /* Of the drop-offs found for a card (each with `ids`, nonce|C by piece, `secs`, its secrets, and `amts`), those to offer, no piece in
   * two: for a secret held under two Cs (a twin: the same secret signed again at another amount; the mint's word on it is the same for
   * both) the piece of the larger amount, the other's message left; then the messages with the most pieces first, so a part of a drop-off
   * posted alone gives way to the whole, and the larger and the soonest after them. A message sharing a piece with one already kept
   * waits for a later look. Twins used to leave both unoffered (outside red team 2, RT-JS1). Twins by the secret, not the nonce: a piece
   * of anybody's own secret, written with the real piece's nonce and signed for more, took the real message's place at every look on a
   * phone that cannot tell the card's keys (review of the RT-JS1 fix, finding 2); the card refuses it at the tap (`cdHandOffMisfit`). */
  function cdHandOffPick(drops) {
    var pieceOf = function (d, i) { var sx = (d.secs || [])[i]; return typeof sx === 'string' && sx ? 's:' + sx : 'n:' + String((d.ids || [])[i] || '').split('|')[0]; };
    var best = /** @type {Object<string, {id: string, amt: number}>} */ ({});
    drops.forEach(function (d) {
      (d.ids || []).forEach(function (id, i) {
        var k = pieceOf(d, i), amt = Number((d.amts || [])[i]) || 0, b = best[k];
        if (!b || amt > b.amt || (amt === b.amt && id < b.id)) best[k] = { id: id, amt: amt };
      });
    });
    var fits = drops.filter(function (d) {
      var good = (d.ids || []).every(function (id, i) { return best[pieceOf(d, i)].id === id; });
      if (!good) console.warn('[foxy] card: a drop-off for it was left: a piece of it has a twin of more value (the same secret, another C)');
      return good;
    });
    fits.sort(function (a, b) {
      return (b.ids || []).length - (a.ids || []).length || satsOf(b.amount) - satsOf(a.amount)
        || ((a.D || Infinity) - (b.D || Infinity)) || (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0);
    });
    var taken = /** @type {Object<string, boolean>} */ ({});
    return fits.filter(function (d) {
      if ((d.ids || []).some(function (id, i) { return taken[pieceOf(d, i)]; })) return false;
      (d.ids || []).forEach(function (id, i) { taken[pieceOf(d, i)] = true; });
      return true;
    });
  }
  /* Pieces of a drop-off the card's own keys refused at a tap here (`cardWrite`'s misfit: not locked to the card, not written as it writes
   * them), by secret, for this session: never offered again, nor asked of the mint, so they cannot hold the look's places or the
   * real message's (review of the RT-JS1 fix, finding 2). Only the pieces that fail the card's keys, where the tap learnt them; where
   * it did not, the message alone is let go. */
  var cdHandRefused = /** @type {Object<string, boolean>} */ (Object.create(null));
  var cdHandRefusedOrder = /** @type {Array<string>} */ ([]);
  function cdHandRefusedAdd(secret) {
    if (cdHandRefused[secret]) return;
    cdHandRefused[secret] = true;
    cdHandRefusedOrder.push(secret);
    while (cdHandRefusedOrder.length > CD_HANDOFF_SPENT_MOST) delete cdHandRefused[String(cdHandRefusedOrder.shift())];
  }
  function cdHandOffMisfit(card, row) {
    if (!card || !card.key || !row) return;
    var info = null;
    try { info = FoxyWallet.tokenInfo(row.token); } catch (e) { info = null; }
    var ps = (info && info.proofs) || [];
    var bad = ps.filter(function (p) {
      var parts = cardSecretParts(p && p.secret);
      if (!parts) return true;
      try { return !cardLockedHere(card, parts) || cardSecretOf(card, parts.nonce, parts.date) !== String(p.secret); } catch (e) { return false; }
    });
    bad.forEach(function (p) { cdHandRefusedAdd(String(p.secret)); });
    var dropId = String(row.drop || (row._drop && row._drop.id) || '');
    var f = cdHandFound[card.key];
    if (f && dropId) f.drops = f.drops.filter(function (d) { return d.id !== dropId; });
    console.warn('[foxy] card: a drop-off for it was refused by the card here (' + bad.length + ' piece(s) not its own); not offered again');
  }
  // pieces the mint said SPENT, by secret, for this session: never asked about again (`cdHandOffCheck`)
  var cdHandSpent = /** @type {Object<string, boolean>} */ (Object.create(null));
  var cdHandSpentOrder = /** @type {Array<string>} */ ([]);
  var CD_HANDOFF_SPENT_MOST = 4096;
  function cdHandSpentAdd(secret) {
    if (cdHandSpent[secret]) return;
    cdHandSpent[secret] = true;
    cdHandSpentOrder.push(secret);
    while (cdHandSpentOrder.length > CD_HANDOFF_SPENT_MOST) delete cdHandSpent[String(cdHandSpentOrder.shift())];
  }
  // true where this phone is not the card's holder (nothing to hold the pieces to here), or where it is and every secret is the card's for D
  function cdHandOffHolderFits(card, D, ps) {
    var R = String((card.record && card.record.refundKey) || '').toLowerCase();
    if (!cardHolderOf(card.key, R)) {
      /* (not the holder: where the card said its keys for D in this session, `cardKeysLearn`, every piece is held to them; else nothing to
       * hold them to here, and the PIN tap's `cardWriteKeys` does) */
      var learnt = null;
      try { learnt = cardKeysLearnt[card.key] && cardKeysLearnt[card.key][(Number(D) || 0) >>> 0]; } catch (eL) { learnt = null; }
      if (!learnt || !learnt.key) return true;
      return ps.every(function (p) {
        var parts = cardSecretParts(p && p.secret);
        return !!parts && String(parts.key || '').toLowerCase() === learnt.key && (!learnt.refund || String(parts.refundKey || '').toLowerCase() === learnt.refund);
      });
    }
    var held = cardSecretsHeld[card.key];
    if (!Array.isArray(held) || !held.length) return true;
    try {
      var keys = cardKeysFrom(card.key, held[held.length - 1].c, R, D);
      return ps.every(function (p) {
        var parts = cardSecretParts(p.secret);
        return !!parts && cardSecret(parts.nonce, keys.key, D, keys.refund, CARD_FORMAT_ALL) === String(p.secret);
      });
    } catch (e) { return false; }
  }
  // what was found for a card and is still fresh, as drops for a tap with the PIN (`cdRowsForTap`)
  function cdHandOffDrops(cardKey, any) {
    var f = cdHandFound[cardKey];
    if (!CARD_HANDOFF || !f) return [];
    // (`any`: what is found, fresh or not, for the screens; a tap is handed only what the mint said UNSPENT for within CD_HANDOFF_FRESH_MS)
    return f.drops.filter(function (d) { return cdHandStill(cardKey, d) && (any || cdHandOffIsFresh(d.freshAt)); });
  }
  /* The pieces this phone knows are on a card now, by nonce: the last read here of either kind (`cdHandSeen`, `cdInboxSeen`), and what
   * every write here put on since (`cdAfterWrite`, owed rows' writes too). */
  function cdOnCardNow(cardKey) {
    return Object.assign({}, (cdInboxSeen[cardKey] && cdInboxSeen[cardKey].onCard) || {}, (cdHandSeen[cardKey] && cdHandSeen[cardKey].onCard) || {});
  }
  // (only what a proved read or this phone's own write knew on the card, `kept`: what a drop-off's find is dropped for, L-b)
  function cdOnCardKept(cardKey) {
    return Object.assign({}, (cdHandSeen[cardKey] && cdHandSeen[cardKey].kept) || {});
  }
  /* Whether money found for a card still waits for it: none of its pieces on the card as this phone knows it now (`cdOnCardNow`; the card
   * would answer 6A94 for them, and a till would ask the PIN for money it does not have), none said SPENT by the mint since
   * (`cdHandSpent`), and, for a drop-off, within an hour of its own find (`foundAt`). Review of b30 M1. */
  function cdHandStill(cardKey, d, on) {
    if (!d) return false;
    var at = Number(d.foundAt) || 0;
    if (d.handoff && !(at > 0 && Date.now() - at < CD_HANDOFF_FOUND_MS)) return false;
    var onCard = on || cdOnCardNow(cardKey);
    // (every piece on the card: nothing of it waits. Some only (a tap pulled away part way): the rest still does, `cdLeftOf`)
    var ns = d.nonces || [];
    if (ns.length && ns.every(function (n) { return !!onCard[n]; })) return false;
    if ((d.secs || []).some(function (x) { return !!cdHandSpent[String(x)]; })) return false;
    return true;
  }
  /* What was found for a card, less what is on it now or spent (`cdHandStill`): run after every write here and every read. A drop-off's
   * find is dropped only for what a proved read or a write here knew on the card (`cdOnCardKept`); a read with no proof hides it from the
   * screens and taps only until the next read (`cdHandStill` at each use, by `cdOnCardNow`), review of b30 mailbox-fix L-b. */
  function cdFoundPrune(cardKey) {
    var on = cdOnCardNow(cardKey);
    var keptOn = cdOnCardKept(cardKey);
    var f = cdHandFound[cardKey];
    if (f) f.drops = f.drops.filter(function (d) { return cdHandStill(cardKey, d, keptOn); });
    var g = cdFound[cardKey];
    if (g && Array.isArray(g.drops)) g.drops = g.drops.filter(function (d) { var ns = d.nonces || []; return !(ns.length && ns.every(function (n) { return !!on[n]; })); });
  }
  /* What of a drop still waits, as the screens and a short payment's sums count it: null where every piece is on the card, the drop itself
   * where none is, and otherwise a copy of it with the pieces on the card taken out of its nonces and its amount (where it says each
   * piece's amount, `amts`), so that a till never asks the PIN for more than is left (review of b30 M1). */
  function cdLeftOf(d, on) {
    var ns = (d && d.nonces) || [];
    var off = ns.filter(function (n) { return !on[n]; });
    if (!ns.length || off.length === ns.length) return d;
    if (!off.length) return null;
    if (!Array.isArray(d.amts) || d.amts.length !== ns.length) return d;
    var amount = 0;
    ns.forEach(function (n, i) { if (!on[n]) amount += satsOf(d.amts[i]) || 0; });
    return Object.assign({}, d, { nonces: off, amount: amount });
  }
  function cdHandOffIsFresh(at) { var a = Number(at) || 0; return a > 0 && a <= Date.now() + 1000 && Date.now() - a < CD_HANDOFF_FRESH_MS; }
  /* The mint asked again, with no card held, for every piece dropped off for a card (`cardKey`, or every card) and every row of this phone's
   * own money for a card marked as one another phone may have put on (`elsewhere`): what it says UNSPENT for is fresh for
   * CD_HANDOFF_FRESH_MS (the sheet that writes it opens now); a drop-off it does not is let go; a row of this phone's whose every piece it
   * says SPENT is ended (on the card already, or spent from it), and one it says partly spent, or does not answer for, is not written.
   * Resolves { fresh, dropped, ended }. Asks nothing while a sheet is up. */
  function cdHandOffFresh(cardKey) {
    var out = { fresh: 0, dropped: 0, ended: 0 };
    // (one card at a time, the one about to be written: never every card's at once, review of b29)
    if (!CD_HEX33.test(String(cardKey || '').toLowerCase())) return Promise.resolve(out);
    if (cardSheetUp() || !routeOpen()) return Promise.resolve(out);
    var keys = [cardKey];
    var jobs = [];
    keys.forEach(function (k) {
      var seen = cdHandSeen[k];
      cdHandOffDrops(k, true).forEach(function (d) { jobs.push({ kind: 'drop', key: k, d: d, mint: (seen && seen.card.record.mint) || '', unit: d.unit, token: d.token }); });
    });
    cardStore(CARD_OWED).forEach(function (r) {
      if (!r || !r.elsewhere || Array.isArray(r.blind) || typeof r.token !== 'string' || (cardKey && r.card !== cardKey)) return;
      // (one the mint said was partly spent or pending a while ago: not asked again at every tap; the refund after its date still has it)
      if (Number(r.partAt) > 0 && Date.now() - Number(r.partAt) < CD_HANDOFF_PART_MS) return;
      var info = null;
      try { info = FoxyWallet.tokenInfo(r.token); } catch (e) { info = null; }
      if (info) jobs.push({ kind: 'row', key: r.card, r: r, mint: canonicalMint(String(info.mint || '')), unit: unitOf(info.unit) || 'sat', token: r.token });
    });
    var groups = {};
    jobs.forEach(function (j) { if (j.mint) (groups[j.mint + '|' + j.unit] = groups[j.mint + '|' + j.unit] || []).push(j); });
    return Object.keys(groups).reduce(function (chain, g) {
      return chain.then(function () {
        var list = groups[g], mint = list[0].mint, u = list[0].unit;
        var home = !!wallet && mintOf(wallet) === mint;
        // (a foreign mint's wallet that is slow to load is not waited for: the write goes on without these, which stay unwritten)
        var gw = home ? (u === 'sat' ? Promise.resolve(wallet) : cardWalletFor(u, wallet, false))
          : (u === 'sat' ? withTimeout(cardPickupWallet(mint), CD_HANDOFF_FRESH_WAIT, hostOf(mint)) : Promise.reject(new Error('another unit at another mint')));
        return gw.then(function (w) {
          var ps = [];
          list.forEach(function (j) { j.ps = ((FoxyWallet.tokenInfo(j.token) || {}).proofs || []); ps = ps.concat(j.ps); });
          return withTimeout(cdStates(w, 'cardhandoff:' + cdId(), ps), CD_HANDOFF_FRESH_WAIT, 'the mint').then(function (states) {
            var at = 0, now = Date.now();
            list.forEach(function (j) {
              var mine = states.slice(at, at + j.ps.length);
              at += j.ps.length;
              var unspent = mine.length === j.ps.length && mine.every(function (y) { return y === 'UNSPENT'; });
              var spent = mine.length === j.ps.length && mine.every(function (y) { return y === 'SPENT'; });
              if (j.kind === 'drop') {
                var f = cdHandFound[j.key];
                if (unspent) { j.d.freshAt = now; out.fresh += 1; }
                else if (f) { f.drops = f.drops.filter(function (x) { return x.id !== j.d.id; }); out.dropped += 1; console.log('[foxy] card: a drop-off found for it is no longer unspent at the mint; let go, never written'); }
                return;
              }
              if (unspent) {
                out.fresh += 1;
                mustSave(CARD_OWED, cardStore(CARD_OWED).map(function (x) { return (x && x.id === j.r.id) ? Object.assign({}, x, { freshAt: now }) : x; }));
              } else if (spent) {
                out.ended += 1;
                mustSave(CARD_OWED, cardStore(CARD_OWED).filter(function (x) { return !(x && x.id === j.r.id); }));
                console.log('[foxy] card: money this phone dropped off for a card is spent at the mint: put on it elsewhere (or spent from it); no longer owed here');
              } else if (mine.length === j.ps.length) {
                /* Part of it spent, or pending: neither written nor ended. Marked, and not asked again at every tap for CD_HANDOFF_PART_MS; the
                 * refund after its date still brings back what is left (external audit 2026-11-23). And no longer fresh: an earlier UNSPENT
                 * let a write within its two minutes send it all the same (outside red team 2, RT-JS5). */
                mustSave(CARD_OWED, cardStore(CARD_OWED).map(function (x) { return (x && x.id === j.r.id) ? Object.assign({}, x, { partAt: now, freshAt: 0 }) : x; }));
                console.log('[foxy] card: money this phone dropped off for a card is partly spent or pending at the mint; not written, asked again later');
              }
            });
          });
        });
      }).then(null, function () { return null; });
    }, Promise.resolve()).then(function () { return out; });
  }
  // after a write: what went on (its row done, or every piece landed) is no longer offered
  function cdHandOffWrote(cardKey, rows, wrote) {
    var f = cdHandFound[cardKey];
    if (!f) return;
    var done = {}, landed = {};
    ((wrote && wrote.done) || []).forEach(function (id) { done[id] = true; });
    // (a piece landed by its nonce and its C: a twin that went on is not this drop-off's piece)
    var bare = {};
    ((wrote && wrote.pieces) || []).forEach(function (p) { if (p && p.nonce) { if (p.C) landed[cdPieceId(p.nonce, p.C)] = true; else bare[p.nonce] = true; } });
    f.drops = f.drops.filter(function (d) {
      if (done['pickup-' + d.id]) return false;
      return !d.nonces.every(function (n, i) { return bare[n] || (d.ids ? !!landed[d.ids[i]] : Object.keys(landed).some(function (k) { return k.split('|')[0] === n; })); });
    });
  }

  var cdPosting = null;
  /* Every open row, posted to box 0 of each week its window touches that is due (never posted, or a day ago); the first time a
   * relay takes one, its copy to this seed's recovery key is set for a while later (`cdCopyAll`). One at a time. */
  var cdPostNext = /** @type {Promise<number>|null} */ (null);
  function cdPostAll() {
    if (!CARD_DELIVERY) return Promise.resolve(0);
    // (asked while a round is out: one more round after it, so a row filed meanwhile is posted too)
    if (cdPosting) {
      if (!cdPostNext) cdPostNext = cdPosting.then(null, function () { return 0; }).then(function () { cdPostNext = null; return cdPostAll(); });
      return cdPostNext;
    }
    var sent = 0;
    var now = Date.now();
    /* (a drop-off from a Drop Off ID is its sender's to post, in its own box; once this phone checked it and it is to go on the card, it
     * is posted to box 0 as well, with the owner's mark: readers look nowhere else) */
    var due = cdRows().filter(function (r) { return cdOpen(r) && !cdUnproven(r); });
    var keys = /** @type {Object<string, string>} */ ({});
    var run = due.reduce(function (chain, r) {
      return chain.then(function () { return cardSecretsLoad(r.card); }).then(function () {
        return keys[r.card] !== undefined ? keys[r.card] : cdOwnerKey(r.card).then(function (k) { keys[r.card] = k; return k; });
      }).then(function (ownKey) {
        if (!routeOpen()) return null;
        var c = cdCFor(r);
        if (!c) { console.warn('[foxy] card: a delivery is not posted: this phone no longer holds the card secret it was made under'); return null; }
        if (!ownKey) { console.warn('[foxy] card: a delivery is not posted: the phone gave no key for the card’s refund key'); return null; }
        var thisWeek = cdWeekOf(now / 1000);
        return (r.weeks || []).filter(function (W) { return W >= thisWeek - 1 && now - (Number((r.posted || {})[W]) || 0) >= CD_RESEND_MS; }).reduce(function (ch, W) {
          return ch.then(function () {
            var box = cdBox(cdInboxName(c, W), 0);
            return cdPostTwice(cidNprofile(box.Q), function () { return cdBody(r, W, 0, box, ownKey); }).then(function () {
              var fresh = cdRows().filter(function (x) { return x.id === r.id; })[0] || r;
              var posted = Object.assign({}, fresh.posted || {});
              posted[W] = Date.now();
              var fields = /** @type {any} */ ({ posted: posted });
              // (not for a row whose copy can never go, `copyNever`: it would come due, be skipped and be said again every cycle)
              if (!fresh.copyAt && !fresh.copiedAt && !fresh.copyNever) fields.copyAt = Date.now() + cidCopyDelay();
              cdAmend(r.id, fields);
              sent += 1;
            }, function (e) {
              cdAmend(r.id, { tries: (Number(r.tries) || 0) + 1 });
              console.warn('[foxy] card: a delivery was not posted yet:', (e && e.message) || e);
            });
          });
        }, Promise.resolve());
      });
    }, Promise.resolve()).then(function () { return cdCopyAll(); }).then(function () { return sent; }, function () { return sent; });
    cdPosting = run;
    var done = function () { if (cdPosting === run) cdPosting = null; };
    run.then(done, done);
    return run;
  }

  /* The copy of each row to this seed's recovery key, once its moment has come: what a phone restored from the words needs to take
   * the money back if the card never picks it up (`cdCopyOne`). Its moment is one to thirty minutes after a relay took the
   * drop-off (`cidCopyDelay`), not the Ecash ID's daily clock (08e-cashu-id.js `cidClockAt`): a relay can tie the drop-off to the
   * recovery key by time (ECASH-ID.md, What the relays see). */
  function cdCopyAll() {
    var now = Date.now();
    /* (a drop-off filed here from a Drop Off ID is copied too, checked or not yet: after a restore it is how the money comes back if the
     * card never picks it up, 08k-card-dropoff.js `doIncoming`; one not checked yet comes back as one, `checked`) */
    var due = cdRows().filter(function (r) {
      return (r.state === 'out' || (r.incoming && r.state === 'kept')) && !r.copiedAt && !r.copyNever && Number(r.copyAt) > 0 && Number(r.copyAt) <= now;
    });
    if (!due.length || !routeOpen()) return Promise.resolve(0);
    var sent = 0;
    return cidMine().then(function () {
      if (!CD_HEX32.test(String(cidRecoveryKey || ''))) throw new Error('the phone gave no recovery key');
      var to = cidNprofile(cidRecoveryKey);
      return due.reduce(function (chain, r) {
        return chain.then(function () {
          var file = cardsOnFile()[r.card] || {};
          /* (no copy without the refund key's index: the reader refuses one, `cdCopyOne`, and so does the phone, DeliveryRules.swift; nor
           * tried again. Never marked copied either: a copy never made is not money held safe, 08k-card-dropoff.js `doAckAll`) */
          if (!(Number.isInteger(file.refundIndex) && file.refundIndex >= 0)) {
            cdAmend(r.id, { copyAt: 0, copyNever: true });
            console.warn('[foxy] card: no copy to the recovery key for a send: the card has no refund index on file');
            return null;
          }
          var body = JSON.stringify({ v: 1, type: CD_COPY_TYPE, id: r.id, card: r.card, refundKey: file.refundKey, index: Number(file.refundIndex),
                                      ownerC: Number(file.ownerC) || 0, mint: r.mint, unit: r.unit, amount: r.amount, D: Number(r.D), at: r.at,
                                      token: r.token, from: r.from || '', incoming: !!r.incoming, kept: r.state === 'kept',
                                      checked: !r.incoming || r.checked === true, sid: String(r.sid || ''), stag: String(r.stag || '') });
          return deliverOverNostr(to, body).then(function () { cdAmend(r.id, { copiedAt: Date.now() }); sent += 1; },
            function () { cdAmend(r.id, { copyAt: Date.now() + cidCopyDelay() }); });
        });
      }, Promise.resolve());
    }).then(function () { return sent; }, function () { return sent; });
  }

  /* A copy read back after a restore (the Ecash ID's recovery inbox, `cidCopyOne`): believed only where this seed's words give the
   * refund key at its index and, worked out again from the words (`cardOwnerCDerive`), the card secret whose keys every piece is
   * locked to. Then the card's row on file is rebuilt where it is missing and the outbox row put back, so that the money is taken
   * back after its date if the card never picks it up. Resolves 'rebuilt', 'seen' or 'refused'.
   *
   * What the words check is the lock, never the money: anybody who knows the card's keys for one date (a Drop Off ID holder, from their
   * batch; a till given GROUP_KEYS under the PIN) can lock made-up pieces so, and post them to the recovery key (its public half is on
   * every wrap a relay holds). So a row rebuilt from a copy is unchecked (`restored`, no `provenAt`: `cdUnproven`), the copy's own word
   * that it was checked counting for nothing: it is shown nowhere, posted nowhere and written to no card until its check at the mint
   * holds (`cdRecheck`: the mint's proof on every piece under the mint's own keys, and its word UNSPENT). Switched off, a copy of this
   * kind is not read at all, and nothing of it is kept. (Red-team round of 2026-11-20, L1.) */
  function cdCopyOne(j) {
    var no = function (why) { console.warn('[foxy] card: a delivery copy was dropped: ' + why); return 'refused'; };
    // (switched off: no send is kept from a copy, so none is put back; as a copy of a card's Drop Off IDs, 08k-card-dropoff.js `doGrantsCopyOne`)
    if (!CARD_DELIVERY) return Promise.resolve('seen');
    if (!j || j.v !== 1 || j.type !== CD_COPY_TYPE || typeof j.token !== 'string' || !CD_HEX33.test(String(j.card || ''))
        || !CD_HEX33.test(String(j.refundKey || '')) || !Number.isInteger(j.index) || j.index < 0 || !Number.isInteger(j.ownerC) || j.ownerC <= 0
        || !Number.isSafeInteger(j.D) || j.D <= 0 || !CD_ID.test(String(j.id || ''))) return Promise.resolve(no('it is not shaped like one'));
    if (cdRows().some(function (r) { return r.id === j.id; })) return Promise.resolve('seen');
    var info = null;
    try { info = FoxyWallet.tokenInfo(j.token); } catch (e) { info = null; }
    var ps = (info && info.proofs) || [];
    if (!ps.length || ps.length > CD_PIECES_MOST) return Promise.resolve(no('its token holds no pieces'));
    return nativeJson('p2pkPubkeys', { start: j.index, count: 1 }, 60000).then(function (k) {
      var pub = String(((k && k.pubkeys) || [])[0] || '').toLowerCase();
      if (pub !== String(j.refundKey).toLowerCase()) return no('its refund key is not this seed’s');
      return cardOwnerCDerive(j.card, j.ownerC).then(function (c) {
        if (!c) return no('the words give no secret for that card');
        var keys = cardKeysFrom(j.card, c, String(j.refundKey).toLowerCase(), j.D);
        var good = ps.every(function (p) {
          var parts = cardSecretParts(p.secret);
          try { return !!parts && cardSecret(parts.nonce, keys.key, j.D, keys.refund, CARD_FORMAT_ALL) === String(p.secret); } catch (e2) { return false; }
        });
        if (!good) return no('its pieces are not locked to that card as this seed locks');
        var files = cardsOnFile();
        if (!files[j.card]) {
          files[j.card] = { refundKey: String(j.refundKey).toLowerCase(), refundIndex: j.index, mint: canonicalMint(String(j.mint || info.mint || '')),
                            unit: unitOf(j.unit) || 'sat', at: Date.now(), ownerC: j.ownerC, format: CARD_FORMAT_ALL };
          mustSave(CARDS, files);
        }
        var nonces = ps.map(function (p) { var parts = cardSecretParts(p.secret); return parts ? parts.nonce : ''; });
        // (a drop-off's copy comes back as one: checked when it was filed, never posted from here, and kept off the card where it was then)
        // (what its pieces come to, never the figure the copy says: P2-H12)
        var row = /** @type {any} */ ({ id: j.id, card: j.card, mint: canonicalMint(String(j.mint || info.mint || '')), unit: unitOf(j.unit) || 'sat', amount: sumProofs(ps),
                D: j.D, at: Number(j.at) || 0, weeks: j.incoming === true ? [] : cdWeeksFor(Number(j.at) || 0, j.D), token: j.token, nonces: nonces, key: keys.key, refund: keys.refund,
                state: j.kept === true ? 'kept' : 'out', posted: {}, tries: 0, copiedAt: Date.now(), restored: true, from: String(j.from || ''),
                checks: 0, nextCheck: 0 });
        if (j.incoming === true) {
          // (unchecked whatever the copy says of it: `cdUnproven`)
          row.incoming = true; row.checked = false;
          // (the id, tag and token it was heard under: what its sender's Foxy is told it by, 08k-card-dropoff.js `doAckAll`)
          row.sid = CD_ID.test(String(j.sid || '')) ? String(j.sid) : String(j.id);
          row.stag = /^[0-9a-f]{32}$/.test(String(j.stag || '')) ? String(j.stag) : String(j.from || '');
          row.th = cdTh(j.token);
        }
        cdPut(row);
        return 'rebuilt';
      });
    });
  }

  /* ---- the card's inbox, read at a tap ----------------------------------------------------------------------------------------
   * At a read of a card with an owner that this phone does not own, with a route: INBOX (no PIN, about one command), before and
   * after the newest block header (`cardClock` gives the header first; the card answers the week of its own clock). The names are
   * kept for this session only, by card: { at, names: { W: N_W } }. Never fails the read but for a card that leaves. */
  var cdInboxSeen = /** @type {Object<string, {at: number, names: Object<string, string>, card: any, onCard?: Object<string, boolean>}>} */ ({});
  function cdInboxWanted(card) {
    // (with the switch off, no read sends the card one command more than it always did)
    if (!CARD_DELIVERY || FoxyWallet._cardInboxOff) return false;
    if (!card || !card.info || !card.info.owner || !card.info.hasRecord || card.info.locked || !card.info.headers || !(Number(card.info.now) > 0)) return false;
    if (!routeOpen()) return false;
    // its owner knows the names from c: nothing to ask
    return !cardHolderOf(card.key, card.record && card.record.refundKey);
  }
  function cdInboxRead(t, card) {
    if (!cdInboxWanted(card)) return Promise.resolve(null);
    return t.ask(cardCommand('1e', 0, '', 0x24)).then(function (r) {
      var h = String((r && r.data) || '').toLowerCase();
      if (!r || r.sw !== '9000' || !cardHexOk(h, 36)) return null;
      var W = cardU32(h, 32);
      var mine = cdInboxSeen[card.key] = cdInboxSeen[card.key] || { at: 0, names: {}, card: null };
      // what the checks need of the card itself: its mint and unit, and whether it takes both units
      mine.card = { key: card.key, record: { mint: card.record.mint, unit: card.record.unit, refundKey: String(card.record.refundKey || '').toLowerCase() },
                    info: { units: !!card.info.units, limit: Number(card.info.limit) || 0 } };
      mine.names[String(W)] = h.substr(0, 64);
      mine.at = Date.now();
      // older weeks than two before this one are of no use (a till reads back two weeks)
      Object.keys(mine.names).forEach(function (k) { if (Number(k) < W - 2) delete mine.names[k]; });
      // (one look in both of the card's boxes once the tap is over, 08l-dropoff-pickup.js `cdpReadLook`)
      cdpReadLook(card.key);
      return null;
    }, function (e) { if (e && e.card === 'gone') throw e; return null; });
  }

  /* The pieces a whole read found on a card: on the card's owner's phone, the sends all of whose pieces the read lists are on the card
   * (`cdSeenOnCard`, the only way a send is marked so besides this phone's own write); at a reader whose inbox read it, a delivery all
   * of whose pieces are on it already is not offered. */
  function cdNoteOnCard(card) {
    try { cdSeenOnCard(card); } catch (e) { console.warn('[foxy] card: its sends for pickup were not held to what it holds: ' + ((e && e.message) || e)); }
    /* (and the drop-off look's record of the card, `cdHandSeen`: the read noted it (`cdHandOffNote`) before its pieces were listed, so a
     * look held what it heard to no pieces at all and offered as waiting what the card held already; review of b30 M1. What a listing
     * names is added; nothing is taken off, as a nonce once on the card never waits for it again. Kept past this read's look only from a
     * read that proved the card's key, review of b30 mailbox-fix L-b) */
    var h = card && card.key && cdHandSeen[card.key];
    if (h) {
      h.onCard = h.onCard || {};
      h.kept = h.kept || {};
      (card.pieces || []).forEach(function (x) {
        if (!x || !x.nonce) return;
        h.onCard[x.nonce] = x.C ? String(x.C).toLowerCase() : true;
        if (card.proved) h.kept[x.nonce] = h.onCard[x.nonce];
      });
    }
    var s = card && cdInboxSeen[card.key];
    if (s && !card.bare) {
      s.onCard = {};
      (card.pieces || []).forEach(function (x) { if (x && x.nonce) s.onCard[x.nonce] = true; });
    }
    if (card && card.key) { try { cdFoundPrune(card.key); } catch (eP) {} }
  }

  /* ---- a reader's look in a card's boxes --------------------------------------------------------------------------------------
   * One look at a time through the phone (`cardMailLook`, FoxyBridge+CardMail.swift): the secrets of every box of the weeks read,
   * since the start of the oldest less two days (NIP-59 moves `created_at` back up to two days). Each message comes back through
   * `FoxyWallet._cardMail(body)` while the look is open. */
  var cdLooking = null;
  var cdHeard = /** @type {Array<string>|null} */ (null);
  var cdLookedAt = /** @type {Object<string, number>} */ ({});
  /* A look that met any of its bounds (bodies, bytes, a box's cap, the cut, the pieces) is not made again for that card for a long while:
   * whoever filled its boxes gets one bounded look of a phone's time a card, not one every ten minutes. */
  var CD_LOOK_CAPPED_MS = 6 * 3600 * 1000;
  var cdLookUntil = /** @type {Object<string, number>} */ ({});
  // what a look found for a card, this session only: { at, drops: [ { id, j, W, D, token, amount, unit, nonces } ] }
  var cdFound = /** @type {Object<string, any>} */ ({});

  /* A message the phone heard while a look was open; anything else is dropped. A look in a card's boxes names the key each box's
   * messages are signed by (`cdHeardBoxes`, "W|j" to S): a body is kept only where its signature holds under its own box's key, checked
   * as it arrives, and at most CD_HEARD_PER_BOX a box, so that junk or another box's flood never pushes out a box's real messages. The
   * work is bounded: at most CD_HEARD_WORK bodies are looked at in one look, and at most CD_HEARD_BYTES of them kept. A look of anything
   * else keeps the first 400. (Each body comes from the phone in a task of its own, FoxyBridge+CardMail.swift: the one signature checked
   * here never holds the page up for more than that.) Where a bound is met, `cdLookCapped` says so. */
  var CD_HEARD_PER_BOX = 100;
  // (a relay answers at most about a thousand events a request, FoxyBridge+CardMail.swift: so much a request a look asks)
  var CD_HEARD_WORK = 1000;
  var cdHeardMost = CD_HEARD_WORK;
  var CD_HEARD_BYTES = 4 * 1024 * 1024;
  var cdHeardBoxes = /** @type {Object<string, Array<string>>|null} */ (null);
  var cdHeardPer = /** @type {Object<string, number>} */ ({});
  var cdHeardWork = 0;
  var cdHeardBytes = 0;
  var cdLookCapped = false;
  var cdHeardIds = /** @type {Object<string, boolean>} */ ({});
  var cdHeardOwners = /** @type {Object<string, string>|null} */ (null);
  /* Bodies whose signature is checked in one look, signed or not, at most CD_HEARD_TRIES times what it keeps (`cdHeardMost`): only those
   * whose signature holds count toward what it keeps, so unsigned junk never crowds out a box's real messages, and the work stays bounded.
   *
   * Lanes: a look that names how many it has (`lanes`) gives each an equal share of what it keeps (never less than one box's cap) and as
   * many signatures checked as a look of one lane: a lane is a box number (every week's and card's box j together, "box|j") or a person's
   * own key a(W) ("again|" and the code's tag). One lane at its share or its signatures, or one key at its cap, cuts that lane alone (`cut`),
   * never the others: one person, or anybody who read a card's INBOX, can crowd out nobody else. Bodies past a cut are passed over before
   * their signature is checked. The look's own bounds (twice the signatures of one lane, what it keeps in all) cut the lane of the body that
   * meets them; only its bytes cut the whole look. */
  var CD_HEARD_TRIES = 2;
  var CD_LANE_LEAST = 100;
  var cdHeardTried = 0;
  var cdHeardLanes = 1;
  var cdHeardLaneKept = /** @type {Object<string, number>} */ ({});
  var cdHeardLaneTried = /** @type {Object<string, number>} */ ({});
  var cdHeardLaneCut = /** @type {Object<string, boolean>} */ ({});
  /* A look's own check for messages that are not a box's (`check(j)`: null where it is not one of them, else { key, ok, most, lane }: `ok()`
   * the key it is signed by, or '' where it does not hold; `most` the cap for its key, CD_HEARD_PER_BOX where none; `lane` its lane, its key
   * where none), and the key each kept body was found signed by, in order (`cdHeardBy`): its caller trusts that and checks no signature
   * again. */
  var cdHeardCheck = /** @type {Function|null} */ (null);
  var cdHeardBy = /** @type {Array<string>} */ ([]);
  function cdMail(body) {
    if (!cdHeard || typeof body !== 'string' || body.length > CD_BODY_MAX) return;
    if (!cdHeardBoxes && !cdHeardCheck) { if (cdHeard.length < 400) cdHeard.push(body); return; }
    if (cdHeardBytes + body.length > CD_HEARD_BYTES) { cdLookCapped = true; return; }
    var j = null;
    try { j = JSON.parse(body); } catch (e) { j = null; }
    if (!j || typeof j !== 'object') return;
    var k = '', ok = null, most = CD_HEARD_PER_BOX, lane = '';
    var own = cdHeardCheck ? cdHeardCheck(j) : null;
    if (own) { k = String(own.key); ok = own.ok; most = Number(own.most) > 0 ? Number(own.most) : most; lane = String(own.lane || own.key); }
    else {
      if (!cdHeardBoxes || !Number.isInteger(j.W) || !Number.isInteger(j.j)) return;
      k = j.W + '|' + j.j;
      var Ss = cdHeardBoxes[k];
      if (!Ss) return;
      lane = 'box|' + j.j;
      // (a reader's look holds box 0 to the owner's mark, `cdOwnOk`: the box's own key is anybody's who read the card's INBOX)
      var A = cdHeardOwners && cdHeardOwners[k];
      ok = function () {
        if (A) return cdOwnOk(j, A) ? A : '';
        for (var i = 0; i < Ss.length; i++) if (cdSigOk(j, Ss[i])) return Ss[i];
        return '';
      };
    }
    var share = cdHeardLanes > 1 ? Math.max(CD_LANE_LEAST, Math.floor(cdHeardMost / cdHeardLanes)) : cdHeardMost;
    var lanes = cdHeardLanes > 1;
    if ((cdHeardPer[k] || 0) >= most || (cdHeardLaneKept[lane] || 0) >= share || (cdHeardLaneTried[lane] || 0) >= cdHeardMost * CD_HEARD_TRIES
        || cdHeardTried >= cdHeardMost * CD_HEARD_TRIES * (lanes ? 2 : 1) || cdHeardWork >= cdHeardMost) {
      cdHeardLaneCut[lane] = true;
      // (a look of one lane: its own bounds are the look's)
      if (!lanes && ((cdHeardPer[k] || 0) < most)) cdLookCapped = true;
      return;
    }
    // (the token's name worked out only for a body within its caps: a flood past them costs no hashing)
    /* (a message posted again, the same id and the same token in the same box, is one message: kept once, counted once; another token under
     * the same id is another message, never taken for the first, `cdTh`) */
    var tok = typeof j.token === 'string' ? j.token : (j.drop && typeof j.drop.token === 'string' ? j.drop.token : '');
    var once = k + '|' + String(j.id || '') + '|' + (tok ? cdTh(tok) : String(j.sig || ''));
    if (cdHeardIds[once]) return;
    cdHeardTried += 1;
    cdHeardLaneTried[lane] = (cdHeardLaneTried[lane] || 0) + 1;
    var by = ok ? ok() : '';
    if (!by) return;
    cdHeardWork += 1;
    cdHeardIds[once] = true;
    cdHeardPer[k] = (cdHeardPer[k] || 0) + 1;
    cdHeardLaneKept[lane] = (cdHeardLaneKept[lane] || 0) + 1;
    cdHeardBytes += body.length;
    cdHeard.push(body);
    cdHeardBy.push(String(by));
  }

  /* One look: the secrets asked for, and every message heard while it was open (`boxes`: "W|j" to the keys its messages are signed by;
   * `check`, a look's own check, `cdHeardCheck`; `o.lanes`, how many lanes it has; `o.relays`, how many relays must answer the whole of it,
   * one where not said; `o.asks`, the REQs as lists of secrets, or { secrets, until }, where the caller groups them itself). Resolves the
   * bodies kept, with `by` (the key each was signed by), `answered` (enough relays answered the whole look, and none cut a REQ short at its
   * last page), `relays` (how many did), `cutAsks` (the REQs a relay cut short: their places, or 'all' where the phone did not say which),
   * `cutOldest` (by place, the oldest second a cut REQ's last page reached, where the phone said it), `cut` (the lanes a bound here cut
   * short), `whole` (a bound of the whole look here was met: a relay's cut never is) and `capped` (any of them). */
  function cdLook(secrets, since, boxes, owners, check, opts) {
    var o = opts || {};
    var chain = cdLooking || Promise.resolve();
    var run = chain.then(null, function () {}).then(function () {
      cdHeard = [];
      cdHeardBoxes = boxes || null;
      cdHeardOwners = owners || null;
      cdHeardCheck = check || null;
      cdHeardBy = [];
      cdHeardPer = {};
      cdHeardIds = {};
      cdHeardWork = 0;
      cdHeardTried = 0;
      cdHeardBytes = 0;
      cdHeardLanes = Math.max(1, Math.round(Number(o.lanes) || 1));
      cdHeardLaneKept = {};
      cdHeardLaneTried = {};
      cdHeardLaneCut = {};
      cdLookCapped = false;
      var asks = [];
      if (Array.isArray(o.asks)) o.asks.forEach(function (some) {
        var one = Array.isArray(some) ? { secrets: some } : some;
        // (a REQ may name its own since: one look in two boxes of different windows, 08l-dropoff-pickup.js `cdpLookBoth`)
        var from = Number(one.since) > 0 ? Math.floor(Number(one.since)) : since;
        var ask = /** @type {any} */ ({ secrets: one.secrets.slice(0, 48), since: from });
        if (Number(one.until) > from) ask.until = Math.floor(Number(one.until));
        asks.push(ask);
      });
      else for (var i = 0; i < secrets.length; i += 48) asks.push({ secrets: secrets.slice(i, i + 48), since: since });
      cdHeardMost = CD_HEARD_WORK * Math.max(1, Math.min(4, asks.length));
      var want = Math.max(1, Math.min(3, Math.round(Number(o.relays) || 1)));
      var relays = 0, cutShort = false, cutAsks = /** @type {any} */ ([]), cutOldest = /** @type {Object<number, number>} */ ({});
      var ask = /** @type {any} */ ({ asks: asks.slice(0, 4) });
      if (want > 1) ask.relays = want;
      // (which of a card's boxes: the phone makes a look in one at a relay the other's looks lately were not made at, L-c)
      if (o.box === 'hand' || o.box === 'zero') ask.box = o.box;
      return bridgeAsk('cardMailLook', ask, 60000 * want).then(function (t) {
        // (the phone answers how many relays answered every REQ to its end, and " cut:" with the REQs a counted relay cut short)
        relays = parseInt(String(t), 10) || 0;
        var said = /cut(?::([0-9@,]+))?/.exec(String(t));
        cutShort = !!said;
        cutAsks = !said ? [] : (said[1] ? said[1].split(',').map(function (x) {
          var at = x.split('@');
          var i = parseInt(at[0], 10);
          if (at[1] && /^[0-9]+$/.test(at[1])) cutOldest[i] = parseInt(at[1], 10);
          return i;
        }).filter(function (x) { return x >= 0; }) : 'all');
        return null;
      }, function (e) {
        console.warn('[foxy] card: its box was not looked in:', (e && e.message) || e);
        return null;
      }).then(function () {
        var got = /** @type {any} */ (cdHeard || []);
        var cut = Object.assign({}, cdHeardLaneCut);
        got.by = cdHeardBy;
        got.relays = relays;
        got.answered = relays >= want && !cutShort;
        got.cut = cut;
        got.cutAsks = cutAsks;
        got.cutOldest = cutOldest;
        got.whole = cdLookCapped;
        got.capped = got.whole || cutShort || Object.keys(cut).length > 0;
        cdHeard = null; cdHeardBoxes = null; cdHeardOwners = null; cdHeardCheck = null; cdHeardBy = [];
        return got;
      });
    });
    cdLooking = run;
    var done = function () { if (cdLooking === run) cdLooking = null; };
    run.then(done, done);
    return run;
  }

  /* REQs a flood of newer wraps cut short (two full pages, newest first, anything posted to a box's address by anybody), asked again past
   * it: each cut REQ again `until` the oldest second its last page reached (a second before it, where that second was the whole answer
   * already), up to CD_DEEPER times, so what is older than the flood is still read. `reqs`: [{ secrets, until? }]. Resolves { bodies, by, still: { REQ index: true } (cut however deep it was read), cut
   * (lanes a bound here cut), whole, relays (the fewest that answered any round) }. Where the phone does not say how far a page reached,
   * a cut REQ stays cut. */
  var CD_DEEPER = 3;
  function cdLookDeep(reqs, since, boxes, owners, check, opts) {
    var out = { bodies: /** @type {Array<string>} */ ([]), by: /** @type {Array<string>} */ ([]), still: /** @type {Object<number, boolean>} */ ({}),
                cut: /** @type {Object<string, boolean>} */ ({}), whole: false, relays: Infinity };
    var round = function (list, depth) {
      return cdLook([], since, boxes, owners, check, Object.assign({}, opts || {}, { asks: list.map(function (x) { return { secrets: x.secrets, until: x.until, since: x.since }; }) })).then(function (got) {
        out.bodies = out.bodies.concat(got || []);
        out.by = out.by.concat((got && got.by) || []);
        Object.keys((got && got.cut) || {}).forEach(function (l) { out.cut[l] = true; });
        if (got && got.whole) out.whole = true;
        out.relays = Math.min(out.relays, (got && got.relays) || 0);
        var next = [];
        list.forEach(function (x, at) {
          var c = got && (got.cutAsks === 'all' || got.cutAsks.indexOf(at) >= 0);
          if (!c) { delete out.still[x.i]; return; }
          var t = got.cutOldest ? Number(got.cutOldest[at]) : 0;
          /* (`until` that very second, so what sits in it beside the flood is read; a second that filled the whole answer again, as the
           * last ask's own `until`, is stepped over, as a relay can be asked no finer than a second) */
          var u = (Number(x.until) === t) ? t - 1 : t;
          if (depth < CD_DEEPER && u > (Number(x.since) > 0 ? Number(x.since) : since)) next.push({ i: x.i, secrets: x.secrets, until: u, since: x.since });
          else out.still[x.i] = true;
        });
        return next.length ? round(next, depth + 1) : null;
      });
    };
    var all = reqs.map(function (r, i) { return { i: i, secrets: r.secrets, until: r.until, since: r.since }; });
    var groups = [];
    for (var g = 0; g < all.length; g += 4) groups.push(all.slice(g, g + 4));
    return groups.reduce(function (chain, some) { return chain.then(function () { return round(some, 0); }); }, Promise.resolve()).then(function () {
      if (out.relays === Infinity) out.relays = 0;
      return out;
    });
  }

  // (the one look after a tap, in both of the card's boxes: 08l-dropoff-pickup.js `cdpReadLook`)
  function cdLookSoon(cardKey) { cdpReadLook(cardKey); }

  /* A breath for the page between two pieces of a look's work: a task of its own (so the page draws, and answers a tap), and none while
   * a card's sheet is up (the tap and its payment never wait on a look; the look waits on them). */
  function cdBreath() {
    return new Promise(function (resolve) { setTimeout(function () { cardAfter(function () { resolve(null); }); }, 0); });
  }

  /* A look in the boxes of a card whose inbox names a tap read (`cdInboxSeen`), and every delivery found checked (`cdCheckAll`).
   * Resolves { amount, unit, drops } of what may go on at the next tap with the PIN, kept for this session (`cdFound`). A look that met
   * a bound (`capped`) is not made again for that card for CD_LOOK_CAPPED_MS. */
  // a look in flight, by card (as `cdHandLooking`)
  var cdPickLooking = /** @type {Object<string, Promise<any>|undefined>} */ ({});
  function cdPickupLook(cardKey) {
    if (cdPickLooking[cardKey]) return cdPickLooking[cardKey];
    var run = cdPickupLookNow(cardKey);
    cdPickLooking[cardKey] = run;
    var done = function () { if (cdPickLooking[cardKey] === run) delete cdPickLooking[cardKey]; };
    run.then(done, done);
    return run;
  }
  /* What a look in a card's box 0 asks (its boxes, the owner's mark each is held to, the secrets, since when), or null where none is to
   * be made now: the switch off, no inbox read here, no owner's key, or its box paused after a flood (`cdLookUntil`). */
  function cdPickupPrep(cardKey) {
    var seen = cdInboxSeen[cardKey];
    if (!CARD_DELIVERY || !seen || !Object.keys(seen.names).length || Date.now() < (cdLookUntil[cardKey] || 0)) return null;
    var card = seen.card;
    // (box 0 alone, held to the owner's mark: what the owner sent, and the drop-offs it checked and posted there)
    var A = cdOwnerPub(card && card.record && card.record.refundKey);
    if (!A) return null;
    var boxes = {};
    var secrets = [];
    var owners = /** @type {Object<string, string>} */ ({});
    Object.keys(seen.names).forEach(function (W) {
      var box = cdBox(seen.names[W], 0);
      boxes[box.Q] = { W: Number(W), j: 0, S: box.S, name: seen.names[W] };
      owners[W + '|0'] = A;
      secrets.push(box.b);
    });
    var oldest = Math.min.apply(null, Object.keys(seen.names).map(Number));
    /* (a send is posted under a week's name from the moment it is made, which is up to eight days before that week starts: its pickup
     * closes up to eight days after it is made, and every week its window touches is posted to at once. So since then, less NIP-59's two
     * days, or a send posted once is never heard in its later week.) */
    var since = Math.max(0, oldest * CD_WEEK - 10 * 86400, cdNow() - CD_LOOK_MOST_SECS);
    var signers = /** @type {Object<string, Array<string>>} */ ({});
    Object.keys(boxes).forEach(function (Q) { var x = boxes[Q]; (signers[x.W + '|' + x.j] = signers[x.W + '|' + x.j] || []).push(x.S); });
    var reqs = [];
    for (var q = 0; q < secrets.length; q += 48) reqs.push({ secrets: secrets.slice(q, q + 48), since: since });
    return { seen: seen, card: card, owners: owners, signers: signers, secrets: secrets, since: since, reqs: reqs };
  }
  function cdPickupLookNow(cardKey) {
    var none = { amount: 0, unit: '', drops: [] };
    // (and never while a card's sheet is up: no look overlaps a paying tap, red team L3)
    if (!routeOpen() || cardSheetUp()) return Promise.resolve(none);
    var p = cdPickupPrep(cardKey);
    if (!p) return Promise.resolve(none);
    cdLookedAt[cardKey] = Date.now();
    var prep = p, boxesAsked = p.secrets.length;
    // (a REQ a flood of newer wraps cut short is read again past the flood, `cdLookDeep`: one box-0 flood hides nothing older)
    return cdLookDeep(p.reqs, p.since, p.signers, p.owners, null, { box: 'zero' }).then(function (deep) {
      var bodies = deep.bodies;
      // (more messages than the cut keeps, however many of them are copies, is a flood too)
      var capped = deep.whole || Object.keys(deep.cut).length > 0 || Object.keys(deep.still).length > 0 || bodies.length > CD_PER_BOX * boxesAsked * (CD_DEEPER + 1);
      return cdPickupFinish(cardKey, prep, bodies, capped);
    });
  }
  /* What a look heard in box 0 (`bodies`), checked (`cdCheckAll`) and kept (`cdFound`); `capped`, a look that met a bound: not made again
   * for that card for CD_LOOK_CAPPED_MS. Resolves { amount, unit, also, drops }. */
  function cdPickupFinish(cardKey, p, bodies, capped) {
    return cdCheckAll(cardKey, p.card, bodies, p.seen.names, p.seen.onCard || {}).then(function (r) {
      if (capped || r.capped) {
        cdLookUntil[cardKey] = Date.now() + CD_LOOK_CAPPED_MS;
        console.log('[foxy] card: its boxes held more than one look takes; not looked in again for a while');
      }
      cdFound[cardKey] = { at: Date.now(), drops: r.drops };
      // (and held to what is on the card now, not to the read taken when the look began: review of b30 M1)
      cdFoundPrune(cardKey);
      if (cdFound[cardKey].drops.length !== r.drops.length) { var left = cdFound[cardKey].drops; var sums = cdByUnit(left); return { amount: sums.amount, unit: sums.unit, also: sums.also, drops: left }; }
      return { amount: r.amount, unit: r.unit, also: r.also, drops: r.drops };
    });
  }

  /* Every body heard (each signed under its own box's key, as it arrived: `cdMail`), read (`cdReadDrop`) and checked, with the work of
   * one look bounded whatever its boxes hold, and given back to the page between its pieces (`cdBreath`):
   *   1. read, a few at a time: shape, date window, pieces dated for the card; a delivery whose pieces were all seen already (by its id, or
   *      by any piece: one token posted under many ids is one) or are all on the card is passed over before anything else is done with it;
   *   2. a drop-off's shape (box 1 to 8, `cdDropShape`), the card's mint and unit, and the keyset (no mint proof yet: these ask nobody and
   *      cost nothing);
   *   3. the cut: at most CD_PER_BOX a box a week, the soonest to close first, and at most CD_LOOK_PIECES pieces in all (more than one tap
   *      puts on: `cdFit`);
   *   4. the mint's proof (DLEQ) of those pieces only, one piece at a time;
   *   5. one asking of the mint, UNSPENT, for every piece left, on a circuit of its own.
   * So one look costs at most CD_HEARD_WORK signatures as bodies arrive, CD_HEARD_WORK readings, CD_LOOK_PIECES mint proofs and one request
   * to the mint, however many messages anyone posts. Resolves { amount, unit, drops, capped }: `capped` where a bound cut anything. */
  var CD_LOOK_PIECES = 3 * CD_PIECES_MOST;
  var CD_LOOK_READ_STEP = 8;
  /* Whether a box-0 drop's pieces are the card's: 'yes' (every piece locked to the card's keys for its date, with the refund key of the
   * card's record), 'other' (keys known here, and some piece not locked to them), or 'unknown' (this phone does not know the date's keys) */
  function cdHeldToCard(card, d) {
    var R = String((card && card.record && card.record.refundKey) || '').toLowerCase();
    var keys = null;
    try { keys = cardKeysOf(card.key, Number(d.D), R); } catch (e) { keys = null; }
    if (!keys || !keys.key) return 'unknown';
    var info = null;
    try { info = FoxyWallet.tokenInfo(d.token); } catch (e2) { info = null; }
    var ps = (info && info.proofs) || [];
    if (!ps.length) return 'other';
    return ps.every(function (p) {
      var parts = cardSecretParts(p && p.secret);
      return !!parts && String(parts.key || '').toLowerCase() === String(keys.key).toLowerCase()
        && (!keys.refund || String(parts.refundKey || '').toLowerCase() === String(keys.refund).toLowerCase());
    }) ? 'yes' : 'other';
  }
  function cdCheckAll(cardKey, card, bodies, names, onCard) {
    var list = bodies || [];
    var read = [];
    var ids = {};
    var nonceSeen = {};
    var capped = false;
    var signers = {};
    var steps = [];
    for (var i = 0; i < list.length; i += CD_LOOK_READ_STEP) steps.push(list.slice(i, i + CD_LOOK_READ_STEP));
    return steps.reduce(function (chain, some) {
      return chain.then(function () {
        some.forEach(function (b) {
          var d = cdReadDrop(b, names, signers);
          if (!d.drop) { if (d.why) console.log('[foxy] card: a message in its box was left: ' + d.why); return; }
          if (d.drop.nonces.every(function (n) { return onCard && onCard[n]; })) return;
          read.push(d.drop);
        });
        return cdBreath();
      });
    }, Promise.resolve()).then(function () {
      // (the soonest to close first; a piece seen in an earlier one, or an id seen already, is that one's: counted once)
      read.sort(function (a, b) { return a.D - b.D; });
      read = read.filter(function (d) {
        if (ids[d.id] || d.nonces.some(function (n) { return nonceSeen[n]; })) return false;
        ids[d.id] = true;
        d.nonces.forEach(function (n) { nonceSeen[n] = true; });
        return true;
      });
      var valid = read.filter(function (d) {
        // (a drop-off from a Drop Off ID, box 1 to 8, in the pieces Foxy makes: no dust, `cdDropShape`)
        var why = (d.j >= 1 || d.dropOff) ? cdDropShape(d.token, card && card.info && card.info.limit) : '';
        if (!why) why = cdCheckNear(card, d);
        if (why) { console.log('[foxy] card: a delivery for it was refused: ' + why); return false; }
        return true;
      });
      var per = {};
      var pieces = 0;
      valid.sort(function (a, b) { return a.D - b.D; });
      valid = valid.filter(function (d) {
        var k = d.W + '|' + d.j;
        if ((per[k] || 0) >= CD_PER_BOX || pieces + d.nonces.length > CD_LOOK_PIECES) { capped = true; return false; }
        per[k] = (per[k] || 0) + 1;
        pieces += d.nonces.length;
        return true;
      });
      var proved = [];
      return valid.reduce(function (chain, d) {
        // (a drop-off worth no more than the mint charges to take it back is refused too: `cdCheckLocal`'s `worth`)
        return chain.then(function () { return cdCheckLocal(card, d, true, d.j >= 1 || d.dropOff); }).then(function (x) {
          if (x.why) { console.log('[foxy] card: a delivery for it was refused: ' + x.why); return; }
          /* (held to the card: every piece locked to the card's own keys for its date, as far as this phone knows them (`cardKeysOf`: its
           * secret, or what the card said in this session, a payment's BEGIN or a PIN's GROUP_KEYS), with the refund key its record names.
           * Other keys: never this card's money, left. Keys not known here: kept, but `unproved`, said with no amount until the PIN tap
           * checks it, `cardWriteKeys`; review of b30 mailbox-owned L1: the owner's mark alone said "Only this card can take it.") */
          var held = cdHeldToCard(card, d);
          if (held === 'other') { console.log('[foxy] card: a delivery for it was refused: its pieces are locked to other keys than the card’s'); return; }
          if (held === 'unknown') d.unproved = true; else delete d.unproved;
          proved.push({ d: d, w: x.w, ps: x.ps });
        });
      }, Promise.resolve()).then(function () { return cdStatesOnce(cardKey, proved); });
    }).then(function (out) {
      return Object.assign(cdByUnit(out), { drops: out, capped: capped });
    });
  }

  /* What deliveries come to, each unit on its own (a card of 1.23 may be sent both): { amount, unit } of the first one's unit, and `also`,
   * [{ amount, unit }] of the other where there is any. Never one figure of two units. */
  function cdByUnit(drops) {
    var sums = {}, order = [];
    (drops || []).forEach(function (d) {
      var u = unitOf(d.unit) || 'sat';
      if (!(u in sums)) { sums[u] = 0; order.push(u); }
      sums[u] += satsOf(d.amount) || 0;
    });
    var unit = order.length ? order[0] : '';
    return { amount: unit ? sums[unit] : 0, unit: unit, also: order.slice(1).map(function (u) { return { amount: sums[u], unit: u }; }) };
  }

  /* The mint's word on every piece of the deliveries left, in one asking a unit (a card of both units may have both): the deliveries
   * every piece of which is UNSPENT. Nothing where the mint does not answer. */
  function cdStatesOnce(cardKey, proved) {
    var byUnit = {};
    proved.forEach(function (x) { (byUnit[x.d.unit] = byUnit[x.d.unit] || { w: x.w, ps: [], of: [] }); byUnit[x.d.unit].ps = byUnit[x.d.unit].ps.concat(x.ps); byUnit[x.d.unit].of.push(x); });
    var out = [];
    return Object.keys(byUnit).reduce(function (chain, u) {
      var g = byUnit[u];
      return chain.then(function () { return cdStates(g.w, 'cardbox:' + cardKey.slice(-16), g.ps); }).then(function (list) {
        if (list.length !== g.ps.length) { console.log('[foxy] card: a delivery for it was refused: the mint did not answer'); return; }
        var at = 0;
        g.of.forEach(function (x) {
          var mine = list.slice(at, at + x.ps.length);
          at += x.ps.length;
          if (mine.some(function (y) { return !y; })) { console.log('[foxy] card: a delivery for it was refused: the mint did not answer'); return; }
          if (mine.some(function (y) { return y !== 'UNSPENT'; })) { console.log('[foxy] card: a delivery for it was refused: the mint says some of it is spent'); return; }
          out.push(x.d);
        });
      }, function () { console.log('[foxy] card: a delivery for it was refused: the mint did not answer'); });
    }, Promise.resolve()).then(function () { return out; });
  }

  /* The checks of a delivery that ask nobody and cost nothing, or why it is refused ('' for none): its pickup still open, the card's mint
   * and unit, and a keyset of that mint in that unit where this phone holds the mint's keys (the mint's proof is `cdCheckLocal`'s). */
  function cdCheckNear(card, d) {
    if (Number(d.D) - cardDateMargin() < cdNow()) return 'its pickup has closed';
    var rec = card && card.record ? card.record : null;
    if (rec && rec.mint && canonicalMint(rec.mint) !== d.mint) return 'another mint';
    if (card && !(card.info && card.info.units) && d.unit !== ((rec && rec.unit) || 'sat')) return 'another unit';
    if (!wallet || mintOf(wallet) !== d.mint) return 'this phone is not at the card’s mint';
    return '';
  }

  /* A body as a delivery for the card whose names are `names`: { drop } or { why }. Its signature under S(W,j) of the card in the field is
   * checked first, with no network: anything else is dropped unread. (`signers`, where given, keeps each box's keys worked out once.) */
  function cdReadDrop(body, names, signers) {
    var j = null;
    if (typeof body !== 'string' || body.length > CD_BODY_MAX) return { why: 'too large' };
    try { j = JSON.parse(body); } catch (e) { j = null; }
    if (!j || typeof j !== 'object' || j.v !== 1 || j.type !== CD_TYPE) return { why: '' };
    if (!Number.isInteger(j.W) || !Number.isInteger(j.j) || j.j < 0 || j.j >= CD_BOXES || !CD_ID.test(String(j.id || ''))
        || !Number.isSafeInteger(j.D) || typeof j.token !== 'string' || !CD_SIG.test(String(j.sig || ''))) return { why: 'not shaped like a delivery' };
    var name = names[String(j.W)];
    if (!name) return { why: 'not of a week this card said' };
    // (a date no Foxy files: its pickup closed, or further off than the hold and two days)
    var nowD = cdNow();
    if (j.D - cardDateMargin() < nowD || j.D > nowD + cardHoldSecs() + 2 * 86400) return { why: 'a date outside the pickup window' };
    var keyOf = j.W + '|' + j.j;
    var S = signers && signers[keyOf];
    if (!S) { S = cdBox(name, j.j).S; if (signers) signers[keyOf] = S; }
    if (!cdSigOk(j, S)) return { why: 'its signature is not its box’s' };
    var info = null;
    try { info = FoxyWallet.tokenInfo(j.token); } catch (e2) { info = null; }
    if (!info || !Array.isArray(info.proofs) || !info.proofs.length) return { why: 'it holds no token' };
    if (info.proofs.length > CD_PIECES_MOST) return { why: 'more pieces than one tap' };
    // (each piece once: a repeat counted twice in the amount it says, neon HIGH-12)
    if (repeatedProof(info.proofs)) return { why: 'it names the same piece twice' };
    var nonces = [];
    for (var i = 0; i < info.proofs.length; i++) {
      var parts = cardSecretParts(info.proofs[i].secret);
      if (!parts || !CD_HEX32.test(parts.nonce) || Number(parts.date) !== j.D || !parts.all || !CD_HEX33.test(parts.key) || !CD_HEX33.test(parts.refundKey)) {
        return { why: 'a piece is not a dated card piece' };
      }
      nonces.push(parts.nonce);
    }
    return { drop: { id: j.id, W: j.W, j: j.j, D: j.D, token: j.token, mint: canonicalMint(String(info.mint || '')), unit: unitOf(info.unit) || 'sat',
                     amount: sumProofs(info.proofs), nonces: nonces, dropOff: j.drop === 1 || j.tag !== undefined } };
  }

  /* The checks a reader makes before a delivery is offered, or why it is refused ('' for none): the card's mint and unit, at least
   * the margin left before D by this phone's clock, a keyset of that mint in that unit with the mint's proof holding under its own
   * key, and the mint's word UNSPENT for every piece. The secret against the card's own keys is checked in the tap. */
  function cdCheckDrop(cardKey, card, d) {
    if (Number(d.D) - cardDateMargin() < cdNow()) return Promise.resolve('its pickup has closed');
    return cdCheckPieces(cardKey, card, d);
  }

  /* The checks of a delivery's pieces that do not hang on its date, or why it is refused ('' for none): the card's mint and unit, a
   * keyset of that mint in that unit, the mint's proof under its own key, and the mint's word UNSPENT. A reader's (`cdCheckDrop`) and
   * the owner's for a drop-off from a Drop Off ID (08k-card-dropoff.js `doIncoming`), which files money whose pickup closed as well, to
   * take it back. CD_UNANSWERED are the answers that say nothing of the pieces: the mint not asked, or not answering. */
  var CD_UNANSWERED = ['this phone is not at the card’s mint', 'the mint did not answer', 'no wallet for that unit'];
  /* The mint's word that every piece is spent (`CD_SPENT_ALL`): the only refusal that says the money is safe whatever becomes of this
   * copy of it (the card or its owner spent it). A piece PENDING is no word at all: it is asked again later, never taken as spent. */
  var CD_SPENT_ALL = 'the mint says all of it is spent';
  function cdCheckPieces(cardKey, card, d, worth) {
    // (a drop-off's pieces one at a time, the page given a turn between them, stopping at the first that fails: `cdCheckLocal`)
    return cdCheckLocal(card, d, !!worth, worth).then(function (x) {
      if (x.why) return x.why;
      return cdStates(x.w, 'cardbox:' + cardKey.slice(-16), x.ps).then(function (list) {
        if (list.length !== x.ps.length || list.some(function (y) { return !y || y === 'PENDING'; })) return 'the mint did not answer';
        if (list.every(function (y) { return y === 'SPENT'; })) return CD_SPENT_ALL;
        return list.some(function (y) { return y !== 'UNSPENT'; }) ? 'the mint says some of it is spent' : '';
      }, function () { return 'the mint did not answer'; });
    });
  }

  /* A mint's keysets read again (`loadMint`, and the keys of those named), where pieces name a keyset this phone does not know: a mint
   * that changed its keys since this phone connected. At most once in CD_KEYSETS_AGAIN_MS a mint: within it, what the mint said stands.
   * Resolves whether the mint answered (or was read lately). */
  var CD_KEYSETS_AGAIN_MS = 10 * 60 * 1000;
  var cdKeysetsAt = /** @type {Object<string, number>} */ ({});
  function cdKeysetsAgain(w, ids) {
    // (never while a card is held, `cardWhenFree`)
    if (cardHolding.length) return cardWhenFree(function () { return cdKeysetsAgain(w, ids); });
    var at = mintOf(w);
    if (Date.now() - (cdKeysetsAt[at] || 0) < CD_KEYSETS_AGAIN_MS) return Promise.resolve(true);
    if (!w || typeof w.loadMint !== 'function' || !routeOpen()) return Promise.resolve(false);
    cdKeysetsAt[at] = Date.now();
    try { forgetMintKeys(at); } catch (x) {}
    return withTimeout(Promise.resolve().then(function () { return w.loadMint(true); }), 20000, 'the mint’s keysets').then(function () {
      try { mintCacheSave(at, w); } catch (x) {}
      if (typeof w.ensureOperableKeysets !== 'function') return true;
      return withTimeout(Promise.resolve().then(function () { return w.ensureOperableKeysets(ids); }), 20000, 'the keys of a keyset').then(function () { return true; }, function () { return true; });
    }, function () { cdKeysetsAt[at] = 0; return false; });
  }

  /* The checks of `cdCheckPieces` that ask nobody: the card's mint and unit, a keyset of that mint in that unit, and the mint's proof on
   * every piece under the mint's own key (the keys this phone holds). Resolves { why, w, ps }: `why` '' where they hold, with the wallet
   * of the unit and the pieces for the mint's word. `worth` (a drop-off from a Drop Off ID): its pieces come to more than the mint charges
   * to take them in (`swapFeeFor`), or it is refused as CD_DUST: it could never come back to the owner after its date, and is no money
   * for the card either. */
  var CD_DUST = 'worth no more than the mint charges to take it in';
  // (`slowly`: one piece at a time with a breath between; either way the mint's proof is checked piece by piece and stops at the first that fails)
  function cdCheckLocal(card, d, slowly, worth) {
    var no = function (why) { return { why: why, w: null, ps: [] }; };
    var rec = card && card.record ? card.record : null;
    if (rec && rec.mint && canonicalMint(rec.mint) !== d.mint) return Promise.resolve(no('another mint'));
    var cu = (rec && rec.unit) || 'sat';
    // (a card of 1.23 takes both units at its mint; one of one unit takes its own)
    if (card && !(card.info && card.info.units) && d.unit !== cu) return Promise.resolve(no('another unit'));
    var w0 = wallet;
    if (!w0 || mintOf(w0) !== d.mint) return Promise.resolve(no('this phone is not at the card’s mint'));
    return (d.unit === 'sat' ? Promise.resolve(w0) : cardWalletFor(d.unit, w0, false)).then(function (w) {
      var info = FoxyWallet.tokenInfo(d.token);
      var ps = (info && info.proofs) || [];
      if (!ps.length) return no('it holds no token');
      // (a keyset this phone does not know: the mint's list read again first, as after the mint changed its keys; no answer is no answer)
      var unknown = {};
      var sets0 = keysetsOf(d.mint, w);
      ps.forEach(function (p) { if (!keysetUnit(d.mint, p.id, w, sets0)) unknown[String(p.id)] = true; });
      var ids = Object.keys(unknown);
      return (ids.length ? cdKeysetsAgain(w, ids) : Promise.resolve(true)).then(function (answered) {
        if (!answered) return no('the mint did not answer');
        var sets = keysetsOf(d.mint, w);
        if (!ps.every(function (p) { var u = keysetUnit(d.mint, p.id, w, sets); return u === d.unit; })) return no('a keyset not of that mint and unit');
        if (worth) {
          var fee = swapFeeFor(w, ps);
          if (!isFinite(fee) || fee < 0) fee = 0;
          if (!(sumProofs(ps) - fee > 0)) return no(CD_DUST);
        }
        if (!slowly) {
          for (var i = 0; i < ps.length; i++) if (!mintSigned(w, [ps[i]])) return no('the mint’s proof does not hold');
          return { why: '', w: w, ps: ps };
        }
        return ps.reduce(function (chain, p) {
          return chain.then(function (good) { return good ? cdBreath().then(function () { return mintSigned(w, [p]); }) : false; });
        }, Promise.resolve(true)).then(function (good) { return good ? { why: '', w: w, ps: ps } : no('the mint’s proof does not hold'); });
      });
    }, function () { return no('no wallet for that unit'); });
  }

  /* A drop-off's pieces as Foxy makes them (08k-card-dropoff.js `doSend`, `cdSplit`), or why not ('' for none): powers of two, the
   * fewest for the amount under its largest piece, and that largest piece no smaller than the card's day's limit or CD_DROP_PIECE_FLOOR
   * allow (whichever is less). So a drop-off of n units is at most about log2(n) + n / 64 pieces: one cannot fill the card's places
   * with dust. (The owner's own sends are this phone's and are not held to it.) */
  var CD_DROP_PIECE_FLOOR = 64;
  function cdDropShape(token, limit) {
    var info = null;
    try { info = FoxyWallet.tokenInfo(token); } catch (e) { info = null; }
    var amounts = ((info && info.proofs) || []).map(function (p) { return Math.round(satsOf(p.amount)); }).sort(function (a, b) { return b - a; });
    /* (by halving, not `a & (a - 1)`: that is 32 bits, and 2^33 or 2^32 + 2^31 passed it as a power of two, neon CRIT-01) */
    var isPow2 = function (a) { if (!(Number.isSafeInteger(a) && a > 0)) return false; while (a % 2 === 0) a /= 2; return a === 1; };
    if (!amounts.length || amounts.some(function (a) { return !isPow2(a); })) return 'pieces that are not powers of two';
    var sum = amounts.reduce(function (n, a) { return n + a; }, 0);
    var top = 1;
    while (top * 2 <= sum) top *= 2;
    var floor = Math.min(top, CD_DROP_PIECE_FLOOR);
    var lim = Math.round(Number(limit) || 0);
    if (lim > 0) { var lp = 1; while (lp * 2 <= lim) lp *= 2; floor = Math.min(floor, lp); }
    if (amounts[0] < floor) return 'pieces smaller than they need be';
    var want = null;
    try { want = cdSplit(sum, amounts[0]); } catch (e2) { want = null; }
    if (!want || want.length !== amounts.length || want.some(function (a, i) { return a !== amounts[i]; })) return 'more pieces than the amount needs';
    return '';
  }

  // the mint's word on pieces (NUT-07), on a circuit of their own: 'UNSPENT', 'SPENT', 'PENDING' or '' each, in order
  /* (never while a card is held, the keeper's rule of 2026-11-21: an asking that would go out while a call holds a card's link waits until it
   * is let go, `cardWhenFree`; one made in spite of that is counted for the suites, `_cardHeldAsks`) */
  function cdStates(w, key, ps) {
    if (cardHolding.length) return cardWhenFree(function () { return cdStatesNow(w, key, ps); });
    return cdStatesNow(w, key, ps);
  }
  function cdStatesNow(w, key, ps) {
    if (cardHolding.length) { cardHeldAsks.push('the mint\u2019s word on a card\u2019s delivery'); console.warn('[foxy] card: the mint was asked of a card\u2019s delivery while a card was held'); }
    var asking = onCircuit(w, key);
    return withTimeout(Promise.resolve().then(function () { return asking.checkProofsStates(ps); }), 30000, 'the mint\u2019s word on a card\u2019s delivery')
      .then(function (states) {
        return ps.map(function (p, i) { var st = (states && states[i]) || {}; return String(st.state || st.State || '').toUpperCase(); });
      });
  }

  /* ---- the rows a tap writes that are not this phone's to keep --------------------------------------------------------------- */
  var cardTapRows = /** @type {Array<any>} */ ([]);
  function cdTapRow(drop) {
    return Object.assign({ id: 'pickup-' + drop.id, card: drop.card, token: drop.token, kind: 'pickup', tapOnly: true, drop: drop.id, at: Date.now() },
                         cardFig(drop.unit, drop.amount));
  }

  /* Of the deliveries offered for a card, those that fit this tap, whole: no more pieces than its free places less CARD-change's
   * eight, than it loads today where it said so, than one tap's time, and no piece above its day's limit. */
  /* (money from a Drop Off ID, box 1 to 8 or `incoming` here, leaves this many more places free than the owner's own: what a person
   * drops off never fills the card past where the owner's own top-ups still go on) */
  var CD_DROP_RESERVE = 24;
  function cdFit(card, drops, owedPieces) {
    var info = card.info || {};
    var free = (Number(info.empty) || 0) + (Number(info.spent) || 0) - CD_CHANGE_FREE - (Number(owedPieces) || 0);
    var loads = Number(info.loadsLeft) > 0 ? Number(info.loadsLeft) : Infinity;
    var tap = Math.max(CD_PIECES_MOST, cardTapCap(card, 'load')) - (Number(owedPieces) || 0);
    var limit = Number(info.limit) || 0;
    var room = Math.min(free, loads, tap);
    var out = [];
    (drops || []).forEach(function (d) {
      var info2 = FoxyWallet.tokenInfo(d.token) || { proofs: [] };
      var n = info2.proofs.length;
      if (limit > 0 && (d.unit || 'sat') === ((card.record && card.record.unit) || 'sat') && info2.proofs.some(function (p) { return satsOf(p.amount) > limit; })) return;
      var dropOff = !!d.incoming || Number(d.j) >= 1 || !!d.dropOff;
      if (dropOff && cdDropShape(d.token, limit)) return;
      // (another phone's drop-off for the card leaves the drop-off reserve free too, with no shape asked of it: a load cut for a drawer)
      if (n > room || ((dropOff || d.handoff) && n > free - CD_DROP_RESERVE)) return;
      room -= n;
      free -= n;
      out.push(d);
    });
    return out;
  }

  // the owner's own open sends to a card, as tap rows, for a tap with the PIN on this phone
  function cdOwnerTapRows(card) {
    if (!card || !cardHolderOf(card.key, card.record && card.record.refundKey)) return [];
    var now = cdNow();
    /* (a drop-off from a Drop Off ID, or a row rebuilt from a recovery copy, only once the mint's checks held for it, as a reader's do:
     * 08k-card-dropoff.js `doIncoming`, `cdCopyOne`; one not checked yet waits for its check, and nothing unchecked is ever written.
     * Read with the switch off too: what a switched-on build sent from this phone, and left here, still goes on at the owner's tap) */
    var drops = cdRows().filter(function (r) { return r.card === card.key && cdOpen(r, now) && !cdUnproven(r); }).map(function (r) {
      return { id: r.id, card: r.card, token: r.token, unit: r.unit, amount: r.amount, nonces: r.nonces, own: true, incoming: !!r.incoming };
    });
    return drops;
  }

  /* The rows this tap writes besides the owed store's (`cardWriteOwed`): with the PIN in the tap, the deliveries a reader was asked
   * to put on (`cardTapRows`), and on the owner's phone its own open sends; cut to what fits. */
  function cdRowsForTap(card, owedRows) {
    // (a load wants the PIN given in its tap: the owner's grant opens none)
    if (!card || !card.pinGiven) return [];
    var owed = 0;
    (owedRows || []).forEach(function (r) {
      try { owed += r.blind ? r.blind.length : ((FoxyWallet.tokenInfo(r.token) || {}).proofs || []).length; } catch (e) {}
    });
    var asked = cardTapRows.filter(function (r) { return r.card === card.key; });
    var own = cdOwnerTapRows(card).filter(function (d) { return !asked.some(function (a) { return a.drop === d.id; }); });
    // (and what another phone dropped off for the card, found after an earlier tap here: `cdHandOffLook`)
    var handed = cdHandOffDrops(card.key).filter(function (d) { return !asked.some(function (a) { return a.drop === d.id; }); });
    var drops = asked.map(function (r) { return r._drop; }).concat(own, handed);
    return cdFit(card, drops, owed).map(function (d) { return Object.assign(cdTapRow(d), { own: !!d.own, handoff: !!d.handoff }); });
  }

  /* After a write, what of the tap rows went on: the owner's rows marked on the card, and the nonces a reader proves. */
  function cdAfterWrite(card, rows, wrote) {
    try { if ((rows || []).some(function (r) { return r && r.handoff; })) cdHandOffWrote(card.key, rows, wrote); } catch (eH) {}
    var on = {};
    ((wrote && wrote.pieces) || []).forEach(function (p) { if (p && p.nonce) on[p.nonce] = true; });
    /* (what went on is on the card for the look after this tap too: that look holds what it hears to the read made before the write, and a
     * phone now looks after every tap (the keeper, 2026-12-02), so without this it found the pieces it had just written, still UNSPENT at
     * the mint, as money waiting again) */
    var hs = card && cdHandSeen[card.key], is = card && cdInboxSeen[card.key];
    ((wrote && wrote.pieces) || []).forEach(function (p) {
      if (!p || !p.nonce) return;
      if (hs) { hs.onCard = hs.onCard || {}; hs.kept = hs.kept || {}; hs.onCard[p.nonce] = hs.kept[p.nonce] = p.C ? String(p.C).toLowerCase() : true; }
      if (is) { is.onCard = is.onCard || {}; is.onCard[p.nonce] = true; }
    });
    // (and none of it is offered as waiting any more, found before or after: an owed row's write too, 08a-flashcard.js, review of b30 M1)
    if (card && card.key) { try { cdFoundPrune(card.key); } catch (eP) {} }
    (rows || []).forEach(function (row) {
      if (!row.own) return;
      var r = cdRows().filter(function (x) { return x.id === row.drop; })[0];
      if (!r) return;
      var done = (wrote && Array.isArray(wrote.done) && wrote.done.indexOf(row.id) >= 0);
      if (done) cdAmend(r.id, { state: 'oncard', pickedAt: Date.now(), at2: 'phone' });
    });
    return on;
  }

  /* ---- a reader's pickup tap ------------------------------------------------------------------------------------------------- */

  /* The tap that puts what was found for a card on it (`cdFound`), with its PIN: the card's own keys for each date asked under the
   * PIN and every secret held to them byte for byte before anything is written (`cardWriteKeys`, `cardPiecesOf`); then AUTH of the
   * pickup proof's m in the same tap, and the proof posted to box 0 a while later. Resolves { amount, unit, wrote, left, card }. */
  function cdPickup(link, opts) {
    var o = opts || {};
    /* The card the money waits for, named by the caller, never the card last read: the write is held to it (`only`), so the PIN goes to
     * no other card held up. Without it the PIN was sealed to whatever card was tapped: a rogue one learnt it and another real one
     * counted a wrong try, before `wrong-card` was said (external audit 2026-11-23, B3-H5). */
    var key = String(o.card || '');
    if (!key) return Promise.reject(cardError('no-card', 'No card was named for this. Nothing was put on a card.'));
    var found = CARD_DELIVERY ? cdFound[key] : null;
    // (and what another phone dropped off for the card, `cdHandOffLook`)
    var handed = cdHandOffDrops(key);
    var drops = ((found && found.drops) || []).concat(handed);
    if (!drops.length) return Promise.reject(cardError('nothing', 'Nothing is waiting for this card.'));
    cardTapRows = drops.map(function (d) { var row = cdTapRow(Object.assign({ card: key }, d)); row._drop = Object.assign({ card: key }, d); return row; });
    var res = null;
    var t = cardTalk(link);
    return FoxyWallet.cardWrite(link, { pin: o.pin, only: key }).then(function (r) {
      res = r;
      if (r.card && r.card.key !== key) throw cardError('wrong-card', 'That is not the card the money is waiting for. Nothing was put on it.');
      /* What this tap finished, whole: its pieces are on the card now (some may have gone on in a tap pulled away before). The
       * proof names them all, so the owner hears of the whole send. */
      var finished = {};
      (r.done || []).forEach(function (id) { finished[id] = true; });
      /* (another phone's drop-off is said to have gone on only for the pieces this tap put on: the card answering that it holds them already,
       * another reader having been first, finishes its row and puts nothing on) */
      var landedN = {};
      (r.landed || []).forEach(function (n) { landedN[n] = true; });
      var went0 = drops.filter(function (d) { return finished['pickup-' + d.id] && (!d.handoff || d.nonces.some(function (n) { return landedN[n]; })); });
      var proved = [];
      went0.forEach(function (d) { if (!d.handoff) proved = proved.concat(d.nonces); });
      if (!proved.length || !(r.landed || []).length) return { went: went0, proof: null, card: r.card };
      return cdProve(t, r.card, proved.slice(0, CD_PIECES_MOST)).then(function (p) { return { went: went0, proof: p }; });
    }).then(function (x) {
      var went = x.went;
      var proof = x.proof;
      // what went on is no longer offered; the rest waits for the next tap
      cdFound[key] = { at: Date.now(), drops: drops.filter(function (d) { return went.indexOf(d) < 0 && !d.handoff; }) };
      if (proof) cdProofLater(proof);
      // (each unit on its own: never one figure of sats and cents together)
      var sums = cdByUnit(went);
      /* (nothing went on: `already` only where every piece offered is on the card, as the whole read in this tap listed them,
       * `cdNoteOnCard`; otherwise the card
       * would not take it, as for money not locked to it, and nobody is told it was there already) */
      // (what a read of the card listed for either kind of money: a delivery's look, `cdInboxSeen`, or a drop-off's, `cdHandSeen`)
      var on = Object.assign({}, (cdInboxSeen[key] && cdInboxSeen[key].onCard) || {}, (cdHandSeen[key] && cdHandSeen[key].onCard) || {});
      (((res && res.card) || {}).pieces || []).forEach(function (p) { if (p && p.nonce) on[p.nonce] = true; });
      var already = !went.length && drops.every(function (d) { return d.nonces.every(function (n) { return on[n]; }); });
      return { amount: sums.amount, unit: sums.unit, also: sums.also, wrote: (res.landed || []).length, left: cdFound[key].drops.length + cdHandOffDrops(key).length, card: res.card, already: already };
    }).then(function (x) { cardTapRows = []; return x; }, function (e) { cardTapRows = []; throw e; });
  }

  /* AUTH of the pickup proof's m (spec/APDU.md, "What the owner is told"): m = SHA-256("CashuCard/pickup" ‖ n1 … nk ‖ rand16)[0..15].
   * Resolves { card, W, hex } or null where the card gave no good answer (the money is on it all the same). */
  function cdProve(t, card, nonces) {
    var rand = new Uint8Array(16);
    window.crypto.getRandomValues(rand);
    var rand16 = hexOf(rand);
    var m = hexOf(sha256(cardAscii(CD_PICKUP_LABEL).concat(cardBytesOf(nonces.join('')), cardBytesOf(rand16))).slice(0, 16));
    return t.want(cardCommand(CARD_INS.auth, 0, m, 80), 'to prove it took the money').then(function (a) {
      if (!cdAuthOk(card.key, m, a)) return null;
      var seen = cdInboxSeen[card.key];
      var weeks = seen ? Object.keys(seen.names).map(Number).sort(function (x, y) { return y - x; }) : [];
      if (!weeks.length) return null;
      var hex = cardByte(nonces.length) + nonces.join('') + rand16 + String(a).toLowerCase();
      return { card: card.key, W: weeks[0], name: seen.names[String(weeks[0])], hex: hex };
    }, function (e) { if (e && e.card === 'gone') return null; return null; });
  }
  function cdAuthOk(cardKey, m, a) {
    if (!cardHexOk(String(a || '').toLowerCase(), 80)) return false;
    var tag = sha256(cardAscii(CARD_AUTH_LABEL));
    var said = tag.concat(tag, cardBytesOf(m), cardBytesOf(String(a).slice(0, 32)), cardBytesOf(cardKey));
    try { return window.CashuTS.schnorrVerifyDigest(String(a).slice(32), new Uint8Array(sha256(said)), cardKey) === true; } catch (e) { return false; }
  }
  function cdProofLater(p) {
    var r = new Uint8Array(2);
    window.crypto.getRandomValues(r);
    var ms = cdTests() && Number(FoxyWallet._cardProofMs) >= 0 && FoxyWallet._cardProofMs !== undefined ? Number(FoxyWallet._cardProofMs)
      : CD_PROOF_MIN_MS + (((r[0] << 8) | r[1]) % (CD_PROOF_MAX_MS - CD_PROOF_MIN_MS + 1));
    setTimeout(function () {
      var box = cdBox(p.name, 0);
      var m = /** @type {any} */ ({ v: 1, type: CD_PROOF_TYPE, W: p.W, j: 0, id: hexOf(sha256(cardBytesOf(p.hex)).slice(0, 16)), D: 0, token: p.hex });
      m.sig = cdSign(m, box.s);
      deliverOverNostr(cidNprofile(box.Q), JSON.stringify(m)).then(null, function (e) {
        console.warn('[foxy] card: a pickup proof was not posted:', (e && e.message) || e);
      });
    }, ms);
  }

  /* ---- the owner's side: proofs heard, and what came back ------------------------------------------------------------------- */

  /* A pickup proof checked: k, the nonces, rand16 and AUTH; m rebuilt and AUTH's signature under the card's key P with its sixteen
   * reader bytes m. Resolves the nonces it proves were on the card, or null. */
  function cdProofCheck(cardKey, hex) {
    var h = String(hex || '').toLowerCase();
    if (!/^[0-9a-f]+$/.test(h) || h.length < 2) return null;
    var k = parseInt(h.substr(0, 2), 16);
    if (!(k >= 1 && k <= CD_PIECES_MOST) || h.length !== 2 + k * 64 + 32 + 160) return null;
    var nonces = [];
    for (var i = 0; i < k; i++) nonces.push(h.substr(2 + i * 64, 64));
    var rand16 = h.substr(2 + k * 64, 32);
    var a = h.substr(2 + k * 64 + 32, 160);
    var m = hexOf(sha256(cardAscii(CD_PICKUP_LABEL).concat(cardBytesOf(nonces.join('')), cardBytesOf(rand16))).slice(0, 16));
    return cdAuthOk(cardKey, m, a) ? nonces : null;
  }

  /* A proof that holds is a hint, never proof that anything was loaded: the card answers AUTH to anyone, over any sixteen bytes
   * (spec/APDU.md, "a pickup proof never shows that anything was loaded… only tells its phone where to look"). So it marks which of
   * an open send's pieces a reader says went on (`picked`, `heardAt`) and nothing more: the send stays 'out', still posted, still put
   * on at the owner's next tap with its PIN (a piece on the card already is passed over there), still taken back a day after its date
   * if the mint says it is unspent, and MY CARDS is not moved. Only this phone's own read of the card marks a send on it
   * (`cdSeenOnCard`). Answers how much the proof named, by unit. */
  function cdProofArrived(cardKey, hex) {
    // (one that names none of this card's open pieces moves nothing: passed over before its signature is checked)
    var open = {};
    cdRows().forEach(function (r) { if (r.card === cardKey && r.state === 'out') (r.nonces || []).forEach(function (n) { open[n] = true; }); });
    var h = String(hex || '').toLowerCase();
    var k = /^[0-9a-f]{2}/.test(h) ? parseInt(h.substr(0, 2), 16) : 0;
    var any = false;
    for (var i = 0; i < k && i < CD_PIECES_MOST && !any; i++) if (open[h.substr(2 + i * 64, 64)]) any = true;
    if (!any) return null;
    var nonces = cdProofCheck(cardKey, hex);
    if (!nonces) return null;
    var on = {};
    nonces.forEach(function (n) { on[n] = true; });
    var heard = { sat: 0, usd: 0 };
    cdRows().forEach(function (r) {
      if (r.card !== cardKey || r.state !== 'out' || !(r.nonces || []).length) return;
      // (a send put on over two taps, its card pulled away part way, is named by two proofs: what each names is kept)
      var picked = Object.assign({}, r.picked || {});
      var named = r.nonces.filter(function (n) { return on[n]; });
      if (!named.length) return;
      named.forEach(function (n) { picked[n] = true; });
      var whole = r.nonces.every(function (n) { return picked[n]; });
      cdAmend(r.id, whole ? { picked: picked, heardAt: Date.now() } : { picked: picked });
      if (whole) heard[r.unit === 'usd' ? 'usd' : 'sat'] += satsOf(r.amount) || 0;
    });
    if ((heard.sat || heard.usd) && typeof FoxyWallet._onCardPicked === 'function') {
      try { FoxyWallet._onCardPicked({ card: cardKey, sat: heard.sat, usd: heard.usd }); } catch (e3) {}
    }
    return heard;
  }

  /* The owner's own whole read of its card (`cdNoteOnCard`): every send still 'out' all of whose pieces the card lists is on the card
   * now. Nothing else marks a send on the card but this phone's own write of it (`cdAfterWrite`). Answers how many it marked. */
  function cdSeenOnCard(card) {
    if (!card || !card.key || card.bare || !card.record || !cardHolderOf(card.key, card.record.refundKey)) return 0;
    var on = {};
    (card.pieces || []).forEach(function (x) { if (x && x.nonce) on[x.nonce] = true; });
    var marked = 0;
    cdRows().forEach(function (r) {
      if (r.card !== card.key || r.state !== 'out' || !(r.nonces || []).length) return;
      // (some of them only, as after a load cut short or a payment since: those are the card's, and never taken back as a send's)
      var seen = Object.assign({}, r.seenOn || {});
      r.nonces.forEach(function (n) { if (on[n]) seen[n] = true; });
      if (!r.nonces.every(function (n) { return seen[n]; })) {
        if (Object.keys(seen).length !== Object.keys(r.seenOn || {}).length) cdAmend(r.id, { seenOn: seen });
        return;
      }
      cdAmend(r.id, { state: 'oncard', seenOn: seen, pickedAt: Date.now(), seenAt: Date.now(), at2: r.heardAt ? 'pickup' : 'read' });
      marked += 1;
    });
    return marked;
  }

  /* The owner's look, for the weeks now and the three before: box 0 of each card with an open send or one picked up (pickup proofs), the
   * boxes of each person with a Drop Off ID (drop-offs), and the key each of those people posts their drop-offs to again once a week after
   * the pickup closes (08k-card-dropoff.js `doAgainKey`), so that one made late in a person's four weeks is found whenever the owner's Foxy
   * opens. A card with no Drop Off ID on the list (a phone restored without it) is sought in all eight boxes and the first DO_SEEK_GENS
   * codes' a(W) of each, once a day. One look for all of them.
   *
   * Each body is trusted as `cdMail` checked it as it arrived, under the key it names (`by`): no signature is checked twice, and the page
   * gets a turn between bodies. Each lane (a box number, or one person's a(W): `cdMail`) has its own share of the look, so nobody crowds
   * out anybody else. Of pickup proofs, only those naming one of this phone's open pieces are looked at (the rest move nothing), and at most
   * CD_OWNER_PROOFS of those a card. On a connect (`onConnect`), a lane a bound cut short is not looked in again for a while (ten minutes,
   * doubling to six hours, until a look of it is not cut short): that lane alone, the others as ever. Then the people whose drop-offs this
   * phone holds safe are told so (`doAckAll`). Resolves how many proofs moved a send on. */
  var CD_OWNER_PROOFS = 32;
  var CD_OWNER_BACKOFF_FIRST_MS = 10 * 60 * 1000;
  var CD_OWNER_BACKOFF_MOST_MS = 6 * 3600 * 1000;
  var cdOwnerBackOff = 0;
  var cdOwnerUntil = 0;
  // the lanes backed off on a connect: { lane: { ms, until } }
  var cdOwnerLanes = /** @type {Object<string, {ms: number, until: number}>} */ ({});
  function cdLaneShut(lane) { var x = cdOwnerLanes[lane]; return !!(x && Date.now() < x.until); }

  /* The owner's looks, a lane at a time: each lane's keys in REQs of their own where they fit (never two lanes split across one REQ, at most
   * 48 keys a REQ, four REQs a look). A REQ a relay cut short (its last page full: a flood at one of its keys, which anybody may post to)
   * cuts its lane alone where it holds one; where it holds several, each is looked in again in a REQ of its own, and only those cut again
   * are cut. A relay's cut never cuts the whole look. `take(bodies)` is given every look's bodies; `cut` gets the lanes cut. */
  function cdOwnerLooks(laneKeys, since, signers, check, laneCount, take, cut) {
    var packs = [];
    Object.keys(laneKeys).forEach(function (lane) {
      var ks = laneKeys[lane];
      for (var i = 0; i < ks.length; i += 48) {
        var part = ks.slice(i, i + 48);
        var last = packs[packs.length - 1];
        if (last && last.keys.length + part.length <= 48 && i === 0) { last.keys = last.keys.concat(part); last.lanes.push(lane); }
        else packs.push({ keys: part, lanes: [lane] });
      }
    });
    var again = /** @type {Object<string, boolean>} */ ({});
    // (each REQ read past a flood where the phone says how far its pages reached, `cdLookDeep`; what is still cut after that is cut)
    var run = function (list, second) {
      return cdLookDeep(list.map(function (p) { return { secrets: p.keys }; }), since, signers, null, check, { lanes: laneCount }).then(function (deep) {
        var bodies = /** @type {any} */ (deep.bodies);
        bodies.by = deep.by;
        bodies.cut = deep.cut;
        bodies.whole = deep.whole;
        take(bodies);
        list.forEach(function (p, at) {
          if (!deep.still[at]) return;
          // (one lane in it, or this is its second look: that lane is cut)
          if (p.lanes.length === 1 || second) p.lanes.forEach(function (l) { cut[l] = true; });
          else p.lanes.forEach(function (l) { again[l] = true; });
        });
      });
    };
    return run(packs, false).then(function () {
      var lanes2 = Object.keys(again);
      if (!lanes2.length) return null;
      // (each lane of a cut REQ in a REQ of its own, so that a cut says which)
      return lanes2.reduce(function (chain, lane) {
        return chain.then(function () {
          var ks = laneKeys[lane];
          var own = [];
          for (var i = 0; i < ks.length; i += 48) own.push({ keys: ks.slice(i, i + 48), lanes: [lane] });
          return run(own, true);
        });
      }, Promise.resolve());
    });
  }

  function cdOwnerLook(onConnect) {
    if (!CARD_DELIVERY) return Promise.resolve(0);
    if (onConnect && Date.now() < cdOwnerUntil) return Promise.resolve(0);
    var shut = function (lane) { return !!onConnect && cdLaneShut(lane); };
    var now = cdNow();
    var cards = {};
    cdRows().forEach(function (r) { if (r.state === 'out' && Number(r.D) + cardTakeBackAfter() > now) cards[r.card] = true; });
    // and every card with a Drop Off ID in use, whose boxes 1 to 8 are looked in for drop-offs (08k-card-dropoff.js)
    var boxesOf = /** @type {Object<string, Object<number, boolean>>} */ ({});
    doGrants().forEach(function (g) { if (doBoxBusy(g, cdWeekOf(now))) { cards[g.card] = true; (boxesOf[g.card] = boxesOf[g.card] || {})[g.j] = true; } });
    // and the people whose drop-offs may still be posted again (08k-card-dropoff.js `doAgainLooked`)
    var againOf = /** @type {Object<string, Array<any>>} */ ({});
    doGrants().forEach(function (g) { if (doAgainLooked(g, cdWeekOf(now))) { cards[g.card] = true; (againOf[g.card] = againOf[g.card] || []).push(g); } });
    /* (a card this phone owns with no Drop Off ID on its list, as after a restore without the list: all eight boxes, and the first codes'
     * a(W) in each, at most once a day, so that each person is found again by their next drop-off or one posted again, `doIncoming`) */
    var seeking = /** @type {Object<string, boolean>} */ ({});
    Object.keys(cardsOnFile()).forEach(function (k) {
      if (boxesOf[k] || doGrants().some(function (g) { return g.card === k; })) return;
      if (!cards[k] && !doSeekDue(k)) return;
      cards[k] = true;
      boxesOf[k] = { 1: true, 2: true, 3: true, 4: true, 5: true, 6: true, 7: true, 8: true };
      seeking[k] = true;
      doSeekMark(k);
    });
    var keys = Object.keys(cards);
    if (!keys.length || !routeOpen()) return Promise.resolve(0);
    // by week and box: the cards whose box 0 that is, with the key its messages must be signed by (a card's own c gives its own)
    var byWeek = /** @type {Object<string, Array<{card: string, S: string}>>} */ ({});
    // by person and week: the key their drop-offs posted again are signed by
    var chans = /** @type {Object<string, {X: string, card: string, grant: any, c: string}>} */ ({});
    var lanes = /** @type {Object<string, boolean>} */ ({});
    // each lane's keys, in order: the REQs are made a lane at a time (`cdOwnerLooks`)
    var laneKeys = /** @type {Object<string, Array<string>>} */ ({});
    var keyIn = function (lane, secret) { lanes[lane] = true; (laneKeys[lane] = laneKeys[lane] || []).push(secret); };
    // by a person's tag: the key of their own mark, without which nothing in their box is kept (08k-card-dropoff.js `doMark`), and their grant
    var markOf = /** @type {Object<string, {P: string, grant: any, c: string}>} */ ({});
    var W0 = cdWeekOf(now);
    var weeks = [];
    for (var wk = W0 - CD_OWNER_WEEKS + 1; wk <= W0; wk++) weeks.push(wk);
    // since the start of the oldest of them less NIP-59's two days of backdating, and never further back than the phone's look reaches
    var since = Math.max(0, weeks[0] * CD_WEEK - 2 * 86400, now - CD_LOOK_MOST_SECS);
    // (the keys worked out a week of a card's boxes, or a person's weeks, at a time, the page given a turn between: `cdBreath`)
    return keys.reduce(function (chain, k) {
      return chain.then(function () { return cardSecretsLoad(k); }).then(function () {
        var held = cardSecretsHeld[k];
        if (!Array.isArray(held) || !held.length) return null;
        var c = held[held.length - 1].c;
        var boxes = [0].concat(Object.keys(boxesOf[k] || {}).map(Number)).filter(function (jx) { return !shut('box|' + jx); });
        var people = (againOf[k] || []).slice();
        if (seeking[k]) {
          for (var jj = 1; jj <= DO_PEOPLE; jj++) {
            for (var gen = 0; gen < DO_SEEK_GENS; gen++) {
              var tg = doTag(doCodeSecret(doGrantKey(c, jj, gen)));
              people.push({ id: tg, card: k, j: jj, gen: gen, seek: true });
            }
          }
        }
        people = people.filter(function (g) { return !shut('again|' + g.id); });
        var jobs = weeks.map(function (W) {
          return function () {
            if (!boxes.length) return;
            var name = cdInboxName(c, W);
            boxes.forEach(function (jx) {
              var box = cdBox(name, jx);
              (byWeek[W + '|' + jx] = byWeek[W + '|' + jx] || []).push({ card: k, S: box.S });
              keyIn('box|' + jx, box.b);
            });
          };
        }).concat(people.map(function (g) {
          return function () {
            var gs = doCodeSecret(doGrantKey(c, g.j, g.gen));
            markOf[g.id] = { P: cdXOnly(BigInt('0x' + doSignKey(gs))), grant: g, c: c };
            weeks.forEach(function (W) {
              var a = doAgainKey(gs, W);
              chans[g.id + '|' + W] = { X: cdXOnly(BigInt('0x' + a)), card: k, grant: g, c: c };
              keyIn('again|' + g.id, a);
            });
          };
        }));
        return jobs.reduce(function (ch, job) { return ch.then(function () { job(); return cdBreath(); }); }, Promise.resolve());
      });
    }, Promise.resolve()).then(function () {
      if (!Object.keys(laneKeys).length) return 0;
      var moved = 0;
      var whole = false;
      var cut = /** @type {Object<string, boolean>} */ ({});
      // (each box's messages held to its own signing key as they arrive, and capped a box at a time: `cdMail`)
      var signers = /** @type {Object<string, Array<string>>} */ ({});
      Object.keys(byWeek).forEach(function (k) { signers[k] = byWeek[k].map(function (x) { return x.S; }); });
      /* (a drop-off in a person's box, held to the box's key and to the person's own mark, `doMark`: the box's key is anybody's who read the
       * card's INBOX, the mark only theirs; and a drop-off posted again, held to its person's key for that week; each in that person's lane) */
      var check = function (j) {
        if (j.type === CD_TYPE && Number.isInteger(j.j) && j.j >= 1 && Number.isInteger(j.W)) {
          var Ss = signers[j.W + '|' + j.j];
          var mk = markOf[String(j.tag)];
          /* (a person's mark only in their own box, at most DO_BOX_TAG_MOST of theirs a box and week; and a deleted person's only on what they
           * could have sent before their "ended" went out, read for its take-back, never on what they send after it, `doMarkStill`) */
          return { key: j.W + '|' + j.j + '|' + String(j.tag), lane: 'box|' + j.j, most: DO_BOX_TAG_MOST, ok: function () {
            if (!Ss || !mk || mk.grant.j !== j.j || !doMarkStill(mk.grant, j.D, mk.c) || !doMarkOk(j, mk.P)) return '';
            for (var q = 0; q < Ss.length; q++) if (cdSigOk(j, Ss[q])) return Ss[q];
            return '';
          } };
        }
        if (j.type !== DO_AGAIN_TYPE) return null;
        var x = chans[String(j.tag) + '|' + String(j.C)];
        return { key: 'again|' + String(j.tag) + '|' + String(j.C), lane: 'again|' + String(j.tag), most: DO_AGAIN_MOST,
                 ok: function () { return x && doAgainOk(j, x.X) ? x.X : ''; } };
      };
      var laneCount = Object.keys(lanes).length;
      var heard = [];
      var by = [];
      var take = function (bodies) {
        heard = heard.concat(bodies || []);
        by = by.concat((bodies && bodies.by) || []);
        Object.keys((bodies && bodies.cut) || {}).forEach(function (l) { cut[l] = true; });
        if (bodies && bodies.whole) whole = true;
      };
      return cdOwnerLooks(laneKeys, since, signers, check, laneCount, take, cut).then(function () {
        var proofs = /** @type {Array<{card: string, hex: string}>} */ ([]);
        var perCard = /** @type {Object<string, number>} */ ({});
        // each card's open pieces, for the proofs: one that names none of them moves nothing, and is not looked at
        var openOf = /** @type {Object<string, Object<string, boolean>>} */ ({});
        var names = function (card, hex) {
          if (!openOf[card]) {
            openOf[card] = {};
            cdRows().forEach(function (r) { if (r.card === card && r.state === 'out') (r.nonces || []).forEach(function (n) { openOf[card][n] = true; }); });
          }
          var h = String(hex || '').toLowerCase();
          var n = /^[0-9a-f]{2}/.test(h) ? parseInt(h.substr(0, 2), 16) : 0;
          for (var x = 0; x < n && x < CD_PIECES_MOST; x++) if (openOf[card][h.substr(2 + x * 64, 64)]) return true;
          return false;
        };
        // what each person's drop-offs came to here, for `doAckAll`: { tag: { card, j, gen, ids: { "id|token name": { id, th, said } } } }
        var drops = /** @type {Object<string, any>} */ ({});
        var noted = function (card, j, gen, tag, d) {
          return function (said) {
            var t = String(tag || '');
            if (!t) return;
            var x = drops[t] = drops[t] || { card: card, j: j, gen: gen, ids: {} };
            var th = cdTh(d.token);
            x.ids[String(d.id) + '|' + th] = { id: String(d.id), th: th, said: said || '' };
          };
        };
        var failed = function (e) { console.warn('[foxy] card: a drop-off was not filed: ' + ((e && e.message) || e)); };
        // (one body at a time, the page given a turn after each: `cdBreath`; drop-offs are checked at the mint as they are filed, `doIncoming`)
        return heard.reduce(function (chain, b, i) {
          return chain.then(function () {
            var j = null;
            try { j = JSON.parse(b); } catch (e) { j = null; }
            if (!j || j.v !== 1) return null;
            if (j.type === DO_AGAIN_TYPE) {
              var x = chans[String(j.tag) + '|' + String(j.C)];
              var d = j.drop;
              if (!x || by[i] !== x.X || !d || typeof d !== 'object' || d.v !== 1 || d.type !== CD_TYPE || d.id !== j.id || d.tag !== j.tag || d.j !== x.grant.j
                  || typeof d.token !== 'string' || d.token.length > CD_BODY_MAX || !doMarkStill(x.grant, d.D, x.c)) return null;
              return doIncoming(x.card, x.grant.j, d).then(noted(x.card, x.grant.j, x.grant.gen, j.tag, d), failed);
            }
            if (j.type !== CD_PROOF_TYPE && j.type !== CD_TYPE) return null;
            var where = (byWeek[String(j.W) + '|' + String(j.j)] || []).filter(function (w) { return w.S === by[i]; })[0];
            if (!where) return null;
            // a drop-off in a person's box: filed as money waiting for the card, from them (08k-card-dropoff.js `doIncoming`)
            if (j.type === CD_TYPE) return j.j >= 1 ? doIncoming(where.card, j.j, j).then(noted(where.card, j.j, -1, j.tag, j), failed) : null;
            if (j.j !== 0 || !names(where.card, j.token)) return null;
            // (only a proof the card's own key signed counts toward the bound: a forged one naming pieces anybody can read moves nothing)
            if (!cdProofCheck(where.card, j.token)) return null;
            perCard[where.card] = (perCard[where.card] || 0) + 1;
            if (perCard[where.card] > CD_OWNER_PROOFS) { cut['box|0'] = true; return null; }
            // (a pickup proof once every drop-off heard with it is filed: it may name theirs)
            proofs.push({ card: where.card, hex: String(j.token || '') });
            return null;
          }).then(function () { return cdBreath(); });
        }, Promise.resolve()).then(function () {
          return proofs.reduce(function (chain, p) {
            return chain.then(function () {
              var m = cdProofArrived(p.card, p.hex);
              if (m && (m.sat || m.usd)) moved += 1;
              return cdBreath();
            });
          }, Promise.resolve());
        }).then(function () { return cdRecheck(); }).then(function () {
          return doAckAll(drops).then(null, function () { return 0; });
        }).then(function () {
          cdTidy();
          // (each lane looked in: one a bound cut short waits, doubling; one that was not starts afresh)
          Object.keys(lanes).forEach(function (l) {
            if (!cut[l]) { delete cdOwnerLanes[l]; return; }
            var was = cdOwnerLanes[l] ? cdOwnerLanes[l].ms : 0;
            var ms = Math.min(Math.max(CD_OWNER_BACKOFF_FIRST_MS, was * 2), CD_OWNER_BACKOFF_MOST_MS);
            cdOwnerLanes[l] = { ms: ms, until: Date.now() + ms };
            console.log('[foxy] card: one of its boxes held more than a look takes; that one is looked in again on a connect in ' + Math.round(ms / 60000) + ' minutes');
          });
          // (a bound of the whole look, its bytes: the whole look waits)
          if (whole) {
            cdOwnerBackOff = Math.min(Math.max(CD_OWNER_BACKOFF_FIRST_MS, cdOwnerBackOff * 2), CD_OWNER_BACKOFF_MOST_MS);
            cdOwnerUntil = Date.now() + cdOwnerBackOff;
            console.log('[foxy] card: its boxes held more than one look takes; looked in again on a connect in ' + Math.round(cdOwnerBackOff / 60000) + ' minutes');
          } else {
            cdOwnerBackOff = 0;
            cdOwnerUntil = 0;
          }
          return moved;
        });
      });
    });
  }

  /* Drop-offs filed while the mint could not be asked (08k-card-dropoff.js `doIncoming`), whether they wait for the card or were kept
   * off it: asked again at a later look, the pause doubling from CD_RECHECK_FIRST_MS up to a day, CD_RECHECK_MOST times at the most.
   * Checked, they wait for the card (or come back after their date); refused, they are no money of the owner's ('refused', `why`);
   * spent, the card has them or had them ('spent'). One never answered for is taken back after its date all the same (`cdBackable`,
   * `cdTakeBack`), and is copied to the recovery key as every drop-off is (`cdCopyAll`): nothing is stranded by a mint's bad minute.
   * Resolves how many were settled. */
  var CD_RECHECK_FIRST_MS = 10 * 60 * 1000;
  /* The refusals of a row rebuilt from a recovery copy that end it: what this phone works out itself, from the copy and the keys it holds
   * (its pieces not signed by the mint under the mint's own keys, no token, not the card's mint or unit). The mint's word on the pieces
   * (spent, some spent) and its list of keysets are answers of the mint's, and a single one never ends what may be the owner's money. */
  var CD_COPY_FINAL = ['the mint’s proof does not hold', 'it holds no token', 'another mint', 'another unit'];
  var CD_RECHECK_MOST = 8;
  function cdRecheckLater(tries) { return Date.now() + Math.min(CD_RECHECK_FIRST_MS * Math.pow(2, Math.max(0, tries)), 24 * 3600 * 1000); }
  function cdRecheck() {
    var nowMs = Date.now();
    var rows = cdRows().filter(function (r) {
      return cdUnproven(r) && (r.state === 'out' || r.state === 'kept') && (Number(r.checks) || 0) < CD_RECHECK_MOST && nowMs >= (Number(r.nextCheck) || 0);
    });
    if (!rows.length || !routeOpen()) return Promise.resolve(0);
    var n = 0;
    return rows.reduce(function (chain, r) {
      return chain.then(function () {
        var file = cardsOnFile()[r.card];
        if (!file) return null;
        return cdCheckPieces(r.card, doCardLike(r.card), { mint: r.mint, unit: r.unit, token: r.token }).then(function (why) {
          if (CD_UNANSWERED.indexOf(why) >= 0) {
            var tries = (Number(r.checks) || 0) + 1;
            cdAmend(r.id, { checks: tries, nextCheck: cdRecheckLater(tries) });
            return;
          }
          /* (a row rebuilt from a recovery copy: the mint's answer only lets it onto a card, never ends it. Checked, it may go on; refused,
           * only for what this phone works out itself (`CD_COPY_FINAL`); any other answer, a piece spent among them, leaves it unchecked,
           * asked again, and taken back after its date as any send, `cdTakeBack`) */
          if (r.restored === true && !r.incoming) {
            if (!why) { n += 1; cdAmend(r.id, { provenAt: Date.now() }); return; }
            if (CD_COPY_FINAL.indexOf(why) >= 0) { n += 1; console.log('[foxy] card: a send rebuilt from a copy was refused: ' + why); cdAmend(r.id, { state: 'refused', why: why }); return; }
            var tries2 = (Number(r.checks) || 0) + 1;
            cdAmend(r.id, { checks: tries2, nextCheck: cdRecheckLater(tries2), why: why });
            return;
          }
          if (r.restored === true && why && CD_COPY_FINAL.indexOf(why) < 0) {
            var tries3 = (Number(r.checks) || 0) + 1;
            cdAmend(r.id, { checks: tries3, nextCheck: cdRecheckLater(tries3), why: why });
            return;
          }
          n += 1;
          // (checked and going on the card: posted to box 0 for readers from here, `cdPostAll`)
          if (!why) { cdAmend(r.id, { checked: true, checkedAt: Date.now(), provenAt: Date.now(), weeks: r.state === 'out' ? cdWeeksFor(cdNow(), Number(r.D)) : [] }); return; }
          // (some of it spent, the rest not: the rest is still the owner's to take back after its date, as any send's, `cdTakeBack`)
          if (why === 'the mint says some of it is spent') { cdAmend(r.id, { checked: true, checkedAt: Date.now(), why: why }); return; }
          console.log('[foxy] card: a drop-off filed unchecked was refused: ' + why);
          cdAmend(r.id, { state: why === CD_SPENT_ALL ? 'spent' : 'refused', why: why });
        });
      });
    }, Promise.resolve()).then(function () { return n; });
  }

  /* ---- what was not picked up, back to the owner ------------------------------------------------------------------------------
   * A day after D (`cardTakeBackAfter`, by the network's newest block where this phone holds one), every row still 'out' or 'kept'
   * is taken back with r + u: the pieces of one date sign together over the swap they come back in, as RESTORE LOST CARD takes a
   * card's (`cardTakeBack`). Pieces the mint says are spent are the card's (picked up and paid with), and are left. Resolves what
   * came back, by unit. */
  function cdTakeBack(onlyCard) {
    var now = cdNow();
    var tip = headerKept();
    if (tip && Number(tip.time) > 0) now = Math.min(now, Number(tip.time));
    // (RESTORE LOST CARD, `onlyCard`, takes back what a reader put on as well: the card is lost, and the pieces are still the mint's to swap)
    var due = cdRows().filter(function (r) { return cdBackable(r) && (onlyCard || !cdAwaitsRead(r)) && Number(r.D) + cardTakeBackAfter() <= now && (!onlyCard || r.card === onlyCard); });
    var back = { sat: 0, usd: 0 };
    if (!due.length || !routeOpen()) return Promise.resolve(back);
    var w0;
    try { w0 = need(); } catch (e) { return Promise.resolve(back); }
    var CT = window.CashuTS;
    return due.reduce(function (chain, r) {
      // (the mint answered for this row's pieces: a swap of them that fails after it is the mint's word on them, `noProof` below)
      var answered = false;
      return chain.then(function () {
        var file = cardsOnFile()[r.card];
        if (!file || canonicalMint(r.mint) !== mintOf(w0)) return null;
        return cardSecretsLoad(r.card).then(function () {
          return p2pkKeyAt(Number(file.refundIndex), 60000);
        }).then(function (j) {
          var key = String((j && j.privkey) || '').toLowerCase();
          if (!CD_HEX32.test(key) || String((j && j.pubkey) || '').toLowerCase() !== String(file.refundKey).toLowerCase()) return null;
          // (a drop-off never checked: the checks that ask nobody first, keyset and the mint's proof; one that fails them is no money)
          return (cdUnproven(r) ? cdCheckLocal(doCardLike(r.card), { mint: r.mint, unit: r.unit, token: r.token }) : Promise.resolve({ why: '' })).then(function (x) {
            if (x.why && CD_UNANSWERED.indexOf(x.why) < 0 && (r.restored !== true || CD_COPY_FINAL.indexOf(x.why) >= 0)) { cdAmend(r.id, { state: 'refused', why: x.why }); return null; }
            if (x.why) return null;
            return r.unit === 'sat' ? w0 : cardWalletFor(r.unit, w0, false);
          }).then(function (uw) {
            if (!uw) return null;
            var ps = ((FoxyWallet.tokenInfo(r.token) || {}).proofs) || [];
            if (!ps.length) return null;
            return cdStates(uw, 'card:' + String(r.card).slice(-16), ps).then(function (states) {
              // (no answer for a piece, or a piece PENDING, which is in a payment being made and is no word either way: nothing of that row
              // is taken back now, nor is it marked as on the card, which would let its token go, P2-H10, DEP-C3)
              if (states.some(function (x) { return !x || x === 'PENDING'; })) return null;
              answered = true;
              /* (pieces this phone's own read saw on the card, under this row or any other of the card's, as a twin of a piece another
               * drop-off put on it, are the card's: taken back, if ever, as the card's, `cardTakeBack`, never here as well) */
              var onIt = cdOnCardNonces(r.card);
              var live = ps.filter(function (p, i) { var parts = cardSecretParts(p.secret); return states[i] === 'UNSPENT' && !(parts && onIt[parts.nonce]); });
              if (!live.length) { cdAmend(r.id, { state: 'oncard', spentSeen: Date.now() }); return null; }
              /* Room in the one budget a lost card's take-back asks BEFORE its swap reserves counters (08a-flashcard.js `cardRunClaim`,
               * card-money-fix3): pieces a stranger dropped off can be refused, and their counters with them, which stay on the ledger of
               * counters reserved until a landing after them. With no room the row waits for a later round. A set worth no more than the
               * fee asks none: its plan is refused before anything is reserved. */
              var feeL = swapFeeFor(uw, live);
              var claim = null;
              if (sumProofs(live) - (isFinite(feeL) && feeL > 0 ? feeL : 0) > 0) {
                claim = cardRunClaim(uw, r.unit, 'take-back', cardGroupOuts(uw, live), CARD_REFUSED_OUTS_MOST);
                if (!claim) { console.warn('[foxy] card: money not picked up waits to be taken back: the run of counters the mint signed nothing for is at its budget'); return null; }
              }
              var planned = cardSwapPlan(uw, live);
              planned.then(function () { runClaimEnd(claim); }, function () { runClaimEnd(claim); });
              return planned.then(function (plan) {
                var gkey = cardRefundPriv(r.card, key, plan.inputs[0].secret, file.refundKey);
                if (!gkey) throw cardError('no-key', 'This phone does not hold the card’s secret that money was locked under.');
                var by = CT.signP2PKProofs([plan.inputs[0]], gkey, undefined, plan.message)[0];
                var one = /** @type {any} */ ({ id: plan.inputs[0].id, amount: plan.inputs[0].amount, secret: plan.inputs[0].secret, C: plan.inputs[0].C,
                                                witness: typeof by.witness === 'string' ? by.witness : JSON.stringify(by.witness) });
                var good = false;
                try { good = CT.isP2PKSpendAuthorised(one, undefined, plan.message) === true; } catch (e2) { good = false; }
                if (!good) throw cardError('too-soon', 'The mint would not take this phone’s key for that money yet.');
                cardSwapWrite(plan, null);
                var pieces = [one].concat(plan.inputs.slice(1));
                var row = Object.assign({ id: 'cardback-' + plan.id, token: encodeToken(mintOf(uw), pieces, r.unit), worth: sumProofs(pieces), over: 0, all: true,
                                          card: r.card, memo: 'not picked up', lost: true, at: Date.now() }, cardFig(r.unit, 0));
                mustSave(CARD_TAKEN, cardStore(CARD_TAKEN).concat([row]));
                return cardSwapTaken(row).then(function (got) {
                  back[r.unit === 'usd' ? 'usd' : 'sat'] += (got && got.amount) || 0;
                  cdAmend(r.id, { state: 'back', backAt: Date.now(), backAmount: (got && got.amount) || 0 });
                });
              }, function (e) {
                /* (pieces worth no more than the mint charges to take them in can never come back: the row is finished, 'dust', and the mint
                 * is not asked about it again. Nothing was signed or sent for it) */
                if (!(e && e.card === 'not-enough')) throw e;
                console.log('[foxy] card: money not picked up is worth no more than the mint charges to take it back: left, and asked about no more');
                cdAmend(r.id, { state: 'dust', why: CD_DUST });
                return null;
              });
            });
          });
        }).then(null, function (e) {
          console.warn('[foxy] card: money not picked up was not taken back yet:', (e && e.message) || e);
          /* (pieces that came without the mint's proof, 08k-card-dropoff.js `doFile`: the mint's refusal of the swap is the only word on them, so
           * after CD_RECHECK_MOST tries the mint answered for (a mint that does not answer counts for nothing) they are taken for no money,
           * and the take-back stops asking) */
          if (!r.noProof || !answered) return;
          var tries = (Number(r.backTries) || 0) + 1;
          cdAmend(r.id, tries >= CD_RECHECK_MOST ? { backTries: tries, state: 'refused', why: 'the mint would not take it back' } : { backTries: tries });
        });
      });
    }, Promise.resolve()).then(function () { cdTidy(); return back; });
  }

  /* RESTORE CARD on a card (21a-flashcard.js `cardTakeBack`): its sends that were never seen on it and are due come back first
   * (`cdTakeBack` for that card), then its own pieces (`pieces`, the card's take-back as it was). Resolves as the card's take-back
   * does, with what the sends brought added in the card's unit (the other unit in `also`); where the card had nothing to take back
   * but its sends did, with theirs alone. */
  function cdCardTakeBack(cardKey, pieces) {
    var file = cardsOnFile()[cardKey];
    var unit = unitOf(file && file.unit) || 'sat';
    var now = cdNow();
    var tip = headerKept();
    if (tip && Number(tip.time) > 0) now = Math.min(now, Number(tip.time));
    if (!file || !cdRows().some(function (r) { return r.card === cardKey && cdBackable(r) && Number(r.D) + cardTakeBackAfter() <= now; })) return pieces();
    return cdTakeBack(cardKey).then(function (sent) {
      var got = unit === 'usd' ? sent.usd : sent.sat;
      var other = unit === 'usd' ? sent.sat : sent.usd;
      var otherUnit = unit === 'usd' ? 'sat' : 'usd';
      return pieces().then(function (r) {
        var out = /** @type {any} */ (Object.assign({}, r, cardGot(unit, (Number(r && r.amount) || 0) + got)));
        if (other > 0) out.also = ((r && r.also) || []).concat([cardGot(otherUnit, other)]);
        return out;
      }, function (e) {
        if (!(got > 0 || other > 0)) throw e;
        var out = /** @type {any} */ (Object.assign(cardGot(unit, got), { hash: '', later: (e && Number(e.sats)) || 0 }));
        if (other > 0) out.also = [cardGot(otherUnit, other)];
        return out;
      });
    });
  }

  // every nonce this phone's own read or write saw on a card, under any of its rows (`seenOn`, and the rows marked on it by a read or a write)
  function cdOnCardNonces(cardKey) {
    var on = /** @type {Object<string, boolean>} */ ({});
    cdRows().forEach(function (x) {
      if (x.card !== cardKey) return;
      Object.keys(x.seenOn || {}).forEach(function (n) { on[n] = true; });
      if (x.state === 'oncard' && (x.seenAt || x.at2 === 'phone' || x.at2 === 'read')) (x.nonces || []).forEach(function (n) { on[n] = true; });
    });
    return on;
  }

  /* A send a reader's pickup proof named whole (`heardAt`, `cdProofArrived`) that this phone has not read the card since: the card lists it
   * as far as anyone here knows, so it is not taken back (the owner's take-back would leave the card listing pieces the mint says are spent,
   * and the books would count it twice, red team 2026-11-27, L1) but by RESTORE LOST CARD (`cdTakeBack`'s `onlyCard`), until the owner's next read of the card (`cardSeenNote`, `at`) says what
   * became of it: on the card (`cdSeenOnCard`), or not, and then taken back as any send. */
  function cdAwaitsRead(r) {
    if (!r || r.state !== 'out' || !(Number(r.heardAt) > 0)) return false;
    var seen = cardSeenAll()[r.card];
    // (a card that is another phone's now: what this phone sent and the card may not hold comes back as any send)
    if (seen && seen.handed) return false;
    return !(seen && Number(seen.at) >= Number(r.heardAt));
  }

  /* A send the take-back is for: waiting or kept, neither seen on the card by this phone nor taken back. (A row an earlier build
   * marked on the card on a pickup proof alone, `at2` 'pickup' with no `seenAt`, is one too: a proof never showed that.) */
  function cdBackable(r) {
    // (a drop-off whose pieces the mint was never asked about is one too: the take-back checks it first, `cdTakeBack`)
    return r.state === 'out' || r.state === 'kept' || (r.state === 'oncard' && r.at2 === 'pickup' && !r.seenAt && !r.spentSeen);
  }

  /* What MY CARDS and a card's screen say of a card's sends: { waiting: { sat, usd }, closes (the soonest pickup close), back:
   * { sat, usd } within the last week, picked: the newest pickup's time, due: { sat, usd } of sends whose pickup has closed with
   * nothing seen on the card, coming back to this phone from `dueAt` (a day after the soonest of their dates) }. */
  function cdSummary(cardKey) {
    var now = cdNow();
    var out = { waiting: { sat: 0, usd: 0 }, closes: 0, back: { sat: 0, usd: 0 }, picked: 0, from: /** @type {Array<string>} */ ([]),
                due: { sat: 0, usd: 0 }, dueAt: 0 };
    var names = {};
    doGrants().forEach(function (g) { if (g.card === cardKey) names[g.id] = g.name || ('Drop Off ID ' + g.j); });
    cdRows().forEach(function (r) {
      if (r.card !== cardKey) return;
      var u = r.unit === 'usd' ? 'usd' : 'sat';
      // (a drop-off or a copy not yet checked says nothing: it may not be money, `cdUnproven`; nor one that came without the mint's proof)
      if (cdUnproven(r) || r.noProof) return;
      if (cdOpen(r, now)) {
        out.waiting[u] += satsOf(r.amount) || 0;
        var c = Number(r.D) - cardDateMargin();
        out.closes = out.closes ? Math.min(out.closes, c) : c;
        // who it came from, by the names the owner gave its Drop Off IDs (a send of this phone's own names nobody)
        if (r.from && names[r.from] && out.from.indexOf(names[r.from]) < 0) out.from.push(names[r.from]);
      } else if (cdAwaitsRead(r)) {
        // (its pickup closed, a reader's pickup proof named all of it, and this phone has not read the card since: on the card as far as is
        // known, so not said to be coming back, `cdAwaitsRead`)
        out.picked = Math.max(out.picked, Number(r.heardAt) || 0);
      } else if (cdBackable(r) && Number(r.D) - cardDateMargin() <= now) {
        // (one kept off the card while its pickup is still open says nothing yet: it was not 'not picked up')
        // (never on the card as far as this phone has seen, and not back yet: it still shows, until the take-back brings it home)
        out.due[u] += satsOf(r.amount) || 0;
        var b = Number(r.D) + cardTakeBackAfter();
        out.dueAt = out.dueAt ? Math.min(out.dueAt, b) : b;
      }
      if (r.state === 'back' && Date.now() - (Number(r.backAt) || 0) < 7 * 86400000) out.back[u] += satsOf(r.backAmount) || satsOf(r.amount) || 0;
      if (r.state === 'oncard' && r.at2 === 'pickup') out.picked = Math.max(out.picked, Number(r.pickedAt) || 0);
    });
    return out;
  }

  // every connect: posted again where due, the owner's box looked in, and what was not picked up taken back
  function cdOnConnect() {
    // (money made for a card and not on it: dropped off for any Foxy phone, whatever the delivery switch, `cdHandOffAll`)
    /* (and then the owner's phone looks in the boxes of the cards it owns, and says what waits: 08l-dropoff-pickup.js `cdpOwnedSoon`,
     * the keeper's rule 1 of 2026-11-27) */
    return cdHandOffAll().then(null, function () { return 0; }).then(cdOnConnectRest).then(function (x) { cdpOwnedSoon(); return x; });
  }
  function cdOnConnectRest() {
    // (switched off: what a build with it on left here still comes back after its date, and nothing else is done or written)
    if (!CARD_DELIVERY) {
      if (!cdRows().length) return Promise.resolve(null);
      return cdTakeBack().then(null, function () { return null; });
    }
    if (!cdRows().length && !doGrants().length && !doIds().length) return Promise.resolve(null);
    cdTidy();
    return cdPostAll().then(function () { return doOnConnect(); }).then(function () { return cdOwnerLook(true); }).then(function () { return cdTakeBack(); }).then(null, function (e) {
      console.warn('[foxy] card: the sends for pickup were not looked after:', (e && e.message) || e);
      return null;
    });
  }

  // the catch-up on a connect and a return, waited for by nobody
  function cdCatchUp() { cdOnConnect().then(null, function () {}); }
