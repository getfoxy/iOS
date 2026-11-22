  /* ---- a card that holds ecash (the Foxy card) ----------------------------
   *
   * A JavaCard that keeps pieces of ecash locked to a key only it holds, and
   * signs for one when it is tapped and its PIN is right. The applet is a fork
   * of cashu-javacard; what it does and why is in the card's own repository,
   * https://github.com/getfoxy/card (docs/FOXY-CARD-SPEC.md). Here are the parts of it that are only reading
   * and writing bytes, with no mint and no phone in them.
   *
   * The card does not hold a piece's secret, which is 150 characters and more.
   * It holds the 32-byte nonce and builds the rest: its own key, and, where
   * the piece has a date, the date and the key that may take the piece back
   * after it. The card signs SHA-256 of that text and nothing else, so the
   * text below IS the wire format: no spaces, this order, lowercase hex, the
   * date in decimal. tests/fixtures/flashcard-vectors.json is the applet's own
   * output, and tests/flashcard-vectors.js holds this to it byte for byte.
   *
   * A card of format 4 signs once for a whole payment, and its pieces' secrets
   * end with one more tag, `["sigflag","SIG_ALL"]` (`cardSignAll`, below);
   * tests/fixtures/flashcard-vectors-4.json is that applet's output.
   *
   * It is also, to the character, what cashu-ts writes for a piece locked to
   * one key (with or without a locktime and one refund key, and with that
   * flag where it is asked for). That is on
   * purpose, and the same test holds it: a card is loaded with an ordinary
   * locked send, and the pieces that send makes are the pieces the card can
   * sign for. An update to the library that wrote the text another way would
   * make pieces no card could spend, and fails that test first. */
  /* The format of a card that signs once for a whole payment (NUT-11 SIG_ALL): every piece's secret ends with that flag as its
   * last tag, and the card's one signature is over all the pieces and all the outputs they are swapped for (`cardSignAll`). Every
   * card read here is of it. A piece of a row this phone kept from before names its own format, and its secret is built the way
   * that format writes it (`cardSecret`), so that it can still be taken back by its refund key. */
  var CARD_FORMAT_ALL = 4;
  /* And the format a card of software 1.23 says while it holds a keyset of the other unit than its record's (dollars and sats at its
   * one mint, the card repository's docs/FOXY-CARD-KEYSETS.md): its pieces' secrets are format 4's, and its table has to be read
   * before a piece can be counted (`cardTableOf`). Every comparison of a format with 4 takes 5 as the same (`cardAllFormat`). */
  var CARD_FORMAT_UNITS = 5;
  function cardAllFormat(format) { var f = Number(format); return f === CARD_FORMAT_ALL || f === CARD_FORMAT_UNITS; }
  var CARD_SLOT_BYTES = 82;
  var CARD_PIECE_BYTES = 81;
  /* A mint's address as the card keeps it: 80 characters at the most, so that
   * the owner's proof and the whole record fit one command (the card's spec,
   * docs/FOXY-CARD-DAILY-LIMIT.md in https://github.com/getfoxy/card, section 4). */
  var CARD_MINT_MAX = 77;   // 80 before the design (card software 1.10): the proof, the record, the mint and it in one APDU
  /* The mint of a record a card is given before it is anybody's: one character, which no mint's address is. A card maker writes
   * it with the design the card is printed in (the shortest record the card takes: it refuses a mint of none), so that the card
   * names its design from the first tap; such a record is no set-up (`cardFactoryRecord`). */
  var CARD_FACTORY_MINT = '-';
  var CARD_DAY = 86400;

  function cardHexOk(s, bytes) {
    return typeof s === 'string' && s.length === bytes * 2 && /^[0-9a-f]*$/.test(s);
  }

  /* A piece's NUT-10 secret, as the card rebuilds it. `date` is its locktime
   * in seconds, 0 for none; with a date the refund key is named too. Throws on
   * anything that is not what a card could hold, since a secret built from a
   * wrong field is a piece nobody can spend. */
  function cardSecret(nonce, cardKey, date, refundKey, format) {
    var when = Number(date) || 0;
    var all = cardAllFormat(format);
    if (!cardHexOk(nonce, 32)) throw new Error('That is not a card piece: its nonce is not 32 bytes.');
    if (!cardHexOk(cardKey, 33) || !/^0[23]/.test(cardKey)) throw new Error('That is not a card’s key.');
    if (!(when >= 0 && when <= 4294967295 && Math.floor(when) === when)) throw new Error('That is not a date a card can hold.');
    var text = '["P2PK",{"nonce":"' + nonce + '","data":"' + cardKey + '","tags":[';
    if (when) {
      if (!cardHexOk(refundKey, 33) || !/^0[23]/.test(refundKey)) throw new Error('A piece with a date needs the key that can take it back.');
      text += '["locktime","' + String(when) + '"],["refund","' + refundKey + '"]' + (all ? ',' : '');
    }
    // the flag is the last tag, which is where the library puts it
    return text + (all ? '["sigflag","SIG_ALL"]' : '') + ']}]';
  }

  function cardIsAll(card) { return !!(card && card.info && cardAllFormat(card.info.format)); }

  function cardU32(hex, at) { return parseInt(hex.substr(at * 2, 8), 16); }

  /* ---- keys per load: every piece locked to the card's keys for its date -------------------------------------------------
   *
   * A Cashu Card 2.3 keeps a secret of its own, c (32 bytes), drawn at install, at every reset and when a new owner replaces the
   * last. For a date D (a piece's locktime, four bytes, 0 for a piece with none) t = SHA-256("CashuCard/key" || c || D) mod n and
   * the card's key for D is P + t·G; u = SHA-256("CashuCard/refund-key" || c || D) mod n and the refund key for D is R + u·G, where
   * R is the refund key the card's record names (this phone's own, on a card it set up). A piece of date D is locked to those two,
   * and the card signs a payment, which is of one date, with d + t. It never signs with d alone: ecash locked to P itself is
   * never spendable by the card, so nothing here locks to P. P is for checking the card (AUTH).
   *
   * Who knows the keys of a date:
   *   the phone that holds R, from c, which the card gives it sealed to R (GET_CARD P1 = 3, `cardSecretTake`). c is kept in the
   *   phone's keychain (`cardSecretKeep`) and never in this page's store, since a take-back after a date needs it with r;
   *   another phone with the PIN, by asking the card (GROUP_KEYS, `cardGroupKeys`);
   *   a till, from the card's answer to SPEND_ALL_BEGIN for the pieces it is paid with (`cardBeginKeys`).
   * What a tap learns is kept for this session only (`cardKeysLearnt`): public keys, and it is the card's own word. It is what pieces
   * are read by, and never what a load is locked to on the card's holder's phone, which locks only with c it holds and has held to
   * the card (`cardKeysToLock`, `cardSecretTrusted`). A phone with no c locks a load only to keys the card said under the PIN
   * (GROUP_KEYS, asked in the load's own tap: `cardKeysAsk`), never to what a payment's SPEND_ALL_BEGIN said.
   *
   * Where c comes from is one place: `cardSecretTake` (read from the card, sealed to this phone's refund key) and the keychain's copy
   * of what it read (`cardSecretsLoad`). */
  var CARD_KEY_LABEL = 'CashuCard/key';
  var CARD_REFUND_KEY_LABEL = 'CashuCard/refund-key';
  // the keys of a date as each tap learnt them, this session only: { <card key>: { <date>: { key, refund } } }
  var cardKeysLearnt = {};
  // the card secrets this phone holds, as the keychain gave them: { <card key>: [{ c, refundKey }] }, the newest last
  var cardSecretsHeld = {};
  // the keys worked out from them, so that a read of many pieces works each date out once: { <card key>: { <c|R|date>: keys } }
  var cardKeysMade = {};
  // cards whose secret this phone found out of date in this session (the card answered other keys): their c is read again first
  var cardSecretsStale = {};
  /* cards whose secret a read with the grant could not hold to the card in this session (the card did not say its keys for the date
   * 0): the secret is not known to be the card's, so no new load is locked with it until the card says keys that match it
   * (`cardKeysToLock`, `cardKeysHeard`) */
  var cardSecretsUnsure = {};
  /* cards whose secrets the keychain did not give in this session (refused, or no answer in time): asked once, and the card is treated
   * as one whose c this phone cannot read until c is read from the card again and kept (`cardSecretKeep`) */
  var cardSecretsRefused = {};

  /* Whether this phone is the holder of a card: the card on its file, set up recoverable with this phone's refund key, which the
   * card's record still names (`refundKey`). Such a card is locked to only with c (`cardKeysToLock`). */
  function cardHolderOf(cardKey, refundKey) {
    var row = cardsOnFile()[cardKey];
    var R = String(refundKey || '').toLowerCase();
    return !!row && /^0[23][0-9a-f]{64}$/.test(R) && String(row.refundKey || '').toLowerCase() === R && Number(row.refundIndex) >= 0;
  }

  /* Whether the c this phone holds for a card may be used for new keys: held, and in this session neither found out of date, nor
   * unconfirmed at a read with the grant, nor unreadable from the keychain. */
  function cardSecretTrusted(cardKey) {
    var held = cardSecretsHeld[cardKey];
    return Array.isArray(held) && held.length > 0 && !cardSecretsStale[cardKey] && !cardSecretsUnsure[cardKey] && !cardSecretsRefused[cardKey];
  }

  /* What the card said of its keys in this session let go: its c was kept, held to the card again, or found not to be held to it. */
  function cardKeysDrop(cardKey) {
    delete cardKeysLearnt[cardKey];
    delete cardKeysMade[cardKey];
  }
  // a card whose c the card's own answer does not match: read again before it is used, and what was learnt of it let go
  function cardSecretStale(cardKey) {
    cardSecretsStale[cardKey] = true;
    delete cardSecretsChecked[cardKey];
    cardKeysDrop(cardKey);
  }
  // a card whose c could not be held to the card: nothing is locked with it until it is (`cardSecretCheck`), and what was learnt is let go
  function cardSecretUnsure(cardKey) {
    cardSecretsUnsure[cardKey] = true;
    delete cardSecretsChecked[cardKey];
    cardKeysDrop(cardKey);
  }

  function cardDateHex(date) { return ('00000000' + ((Number(date) || 0) >>> 0).toString(16)).slice(-8); }

  // SHA-256 of a label, c and the date's four bytes, as a number below the curve's order
  function cardTweak(label, cHex, date) {
    return BigInt('0x' + hexOf(sha256(cardAscii(label).concat(cardBytesOf(cHex), cardBytesOf(cardDateHex(date)))))) % CURVE_N;
  }

  // a point plus a scalar times the generator, compressed, as lowercase hex
  function cardKeyPlus(pointHex, scalar) {
    var CT = window.CashuTS;
    var s = ((BigInt(scalar) % CURVE_N) + CURVE_N) % CURVE_N;
    var p = CT.pointFromHex(String(pointHex).toLowerCase());
    if (s === BigInt(0)) return p.toHex(true).toLowerCase();
    return p.add(CT.pointFromHex(CURVE_G).multiply(s)).toHex(true).toLowerCase();
  }

  /* The keys of a date from c: { key, refund, t }. `refund` is '' for the date 0, and on a card with no refund key. */
  function cardKeysFrom(cardKey, cHex, refundKey, date) {
    var d = (Number(date) || 0) >>> 0;
    var R = String(refundKey || '').toLowerCase();
    var t = cardTweak(CARD_KEY_LABEL, cHex, d);
    var refund = (d && /^0[23][0-9a-f]{64}$/.test(R)) ? cardKeyPlus(R, cardTweak(CARD_REFUND_KEY_LABEL, cHex, d)) : '';
    return { key: cardKeyPlus(cardKey, t), refund: refund, t: t };
  }

  /* The keys of a date for a card: { key, refund } or null where this phone does not know them. What a tap learnt from the card in
   * this session first; then this phone's newest secret for the card, unless the card was found to answer other keys than it gives,
   * with the refund key its record names now (`refundKey`, where given; a record given another refund key keeps its c), else the one
   * the secret was kept with. */
  function cardKeysOf(cardKey, date, refundKey) {
    var d = (Number(date) || 0) >>> 0;
    var seen = cardKeysLearnt[cardKey];
    if (seen && seen[d]) return seen[d];
    if (cardSecretsStale[cardKey]) return null;
    var held = cardSecretsHeld[cardKey];
    if (!Array.isArray(held) || !held.length) return null;
    var one = held[held.length - 1];
    var R = (refundKey === undefined || refundKey === null) ? one.refundKey : String(refundKey).toLowerCase();
    var made = cardKeysMade[cardKey] = cardKeysMade[cardKey] || {};
    var id = one.c + '|' + R + '|' + d;
    if (!made[id]) {
      try { var k = cardKeysFrom(cardKey, one.c, R, d); made[id] = { key: k.key, refund: k.refund }; } catch (e) { return null; }
    }
    return made[id];
  }

  // the card's own word on the keys of a date (GROUP_KEYS, SPEND_ALL_BEGIN), kept for the session
  /* (A card that answers other keys than the secret this phone holds for it gives: the card has a new secret, and the one held is not used
   * for new keys until it is read again, `cardSecretCheck`.) */
  /* `source`: 'group', said under the PIN or the grant (GROUP_KEYS), which a phone with no c may lock a load to; 'begin', said to anyone
   * (SPEND_ALL_BEGIN), which pieces are read by and nothing is locked to. */
  function cardKeysLearn(cardKey, date, key, refund, source) {
    var d = (Number(date) || 0) >>> 0;
    var r = String(refund || '').toLowerCase();
    var said = { key: String(key).toLowerCase(), refund: (/^0[23][0-9a-f]{64}$/.test(r) && d) ? r : '' };
    var had = (cardKeysLearnt[cardKey] || {})[d] ? null : cardKeysOf(cardKey, d);
    if (had && had.key !== said.key && !cardSecretsStale[cardKey]) {
      console.warn('[foxy] card: it answers other keys than the secret this phone holds for it gives; that secret is read again before it is used');
      cardSecretStale(cardKey);
    }
    var mine = cardKeysLearnt[cardKey] = cardKeysLearnt[cardKey] || {};
    mine[d] = { key: said.key, refund: said.refund, source: source === 'group' ? 'group' : 'begin' };
    return { key: said.key, refund: said.refund };
  }

  /* The keys of a date learnt from a card's answer to SPEND_ALL_BEGIN (source 'begin'), let go of, for the card to be asked for them again
   * (`cardProveAgain`): a relay that changed that answer, or a card reset and loaded again under the same date, would otherwise leave
   * keys under which none of its pieces of that date prove for the rest of the session. Returns what was let go of, for the caller to put
   * back where the card does not answer; null where nothing learnt from a BEGIN is held for the date (keys said under the PIN or the
   * grant, and this phone's own secret, are never let go of here). */
  function cardKeysUnlearn(cardKey, date) {
    var d = (Number(date) || 0) >>> 0;
    var mine = cardKeysLearnt[cardKey];
    var had = mine ? mine[d] : null;
    if (!had || had.source !== 'begin') return null;
    delete mine[d];
    return had;
  }

  /* A card whose c is drawn again (its reset, a new owner): what was learnt of its keys is let go, and the secrets this phone holds
   * for it are kept (a take-back after a date needs the c its pieces were made under) but not used for new keys until the card's
   * new c is read (`cardSecretTake`). */
  function cardKeysForget(cardKey) {
    cardSecretStale(cardKey);
    // and the week's date it was loaded under: the new keys start a date of their own
    var all = cardDatesAll();
    if (all[cardKey]) { delete all[cardKey]; try { save(CARD_DATES, all); } catch (e) {} }
  }

  /* The keys a new load of a date is locked to. On the card's holder's phone (`cardHolderOf`), only those its c gives, and only while
   * that c is trusted (`cardSecretTrusted`): a c found out of date, not held to the card at a read with the grant, or not read from the
   * keychain locks nothing, and the card's own word is never taken instead. On any other phone, only keys the card said under its PIN
   * or the grant (GROUP_KEYS), which a load asks for in its own tap (`cardKeysAsk`); never what a payment's BEGIN said. Null where
   * none: nothing is made. */
  function cardKeysToLock(cardKey, date, refundKey) {
    var d = (Number(date) || 0) >>> 0;
    if (cardHolderOf(cardKey, refundKey)) {
      if (!cardSecretTrusted(cardKey)) return null;
      var held = cardSecretsHeld[cardKey];
      try { var k = cardKeysFrom(cardKey, held[held.length - 1].c, String(refundKey).toLowerCase(), d); return { key: k.key, refund: k.refund }; } catch (e) { return null; }
    }
    var seen = (cardKeysLearnt[cardKey] || {})[d];
    return (seen && seen.source === 'group') ? { key: seen.key, refund: seen.refund } : null;
  }

  /* The keys of a date as the secret this phone holds for a card gives them, { key, refund, t }: only where this phone is the card's
   * holder now (the card on its file, with the refund key the card's record names) and holds a secret for it not found out of date.
   * Null otherwise: a till, a loader with the PIN, a phone the card was handed on from, and those take the card's word. */
  function cardHeldKeys(card, date) {
    var R = String((card.record && card.record.refundKey) || '').toLowerCase();
    if (!cardHolderOf(card.key, R) || !cardSecretTrusted(card.key)) return null;
    var held = cardSecretsHeld[card.key];
    try { return cardKeysFrom(card.key, held[held.length - 1].c, R, date); } catch (e) { return null; }
  }

  /* The card's word on the keys of a date (t as hex, and the refund key it says, '' for none), learnt for the session (`cardKeysLearn`)
   * and resolved as { key, refund }. Where this phone holds the card's secret (`cardHeldKeys`), t and the refund key are held to it
   * first: keys that are not the ones it gives end the tap (`keys-changed`), with nothing learnt, signed or written. `free`: the one
   * read that compares them itself and reads the secret again where they differ (`cardSecretCheck`). */
  /* (`cardKeysSaid`: the same check, with nothing learnt: a payment's own BEGIN, whose answer is that payment's alone. A card whose
   * keys are not the ones c gives is no longer trusted with c (`cardSecretUnsure`) until a read with the grant holds c to it again.) */
  function cardKeysSaid(card, date, tHex, refund, free) {
    var d = (Number(date) || 0) >>> 0;
    var t = String(tHex || '').toLowerCase();
    var r = String(refund || '').toLowerCase();
    var mine = free ? null : cardHeldKeys(card, d);
    if (mine) {
      var tMine = ('0'.repeat(64) + mine.t.toString(16)).slice(-64);
      if (t !== tMine || (d ? r !== mine.refund : !/^0*$/.test(r))) {
        console.warn('[foxy] card: the keys it said in this tap are not the ones this phone holds its secret for; the tap is stopped');
        cardSecretUnsure(card.key);
        throw cardError('keys-changed', CARD_KEYS_CHANGED_WORDS, { sw: '' });
      }
    }
    return { key: cardKeyPlus(card.key, BigInt('0x' + t)), refund: /^0*$/.test(r) ? '' : r };
  }
  var CARD_KEYS_CHANGED_WORDS = 'This card\u2019s keys aren\u2019t the ones this phone holds for it, so nothing was put on it or taken off it. Open the card on this phone to check it, then try again.';
  // `source` as `cardKeysLearn` takes it
  function cardKeysHeard(card, date, tHex, refund, free, source) {
    var said = cardKeysSaid(card, date, tHex, refund, free);
    return cardKeysLearn(card.key, (Number(date) || 0) >>> 0, said.key, said.refund, source);
  }
  // the words for a holder's card whose c this phone cannot use now (`cardKeysToLock`)
  var CARD_KEYS_CHECK_WORDS = 'This phone needs to check the card\u2019s keys before it puts money on it. Open the card on this phone and tap it, then try again. Nothing was made for it.';
  // the words for a card this phone is not the holder of, whose keys it has not been given under the PIN in a tap (`cardKeysAsk`)
  var CARD_KEYS_PIN_WORDS = 'This phone needs the card\u2019s PIN in a tap before it can put money on it. Nothing was made for it.';

  /* The keys the next load to `card` is locked to, as `cardPrepare` takes them: { date, keys } where this phone knows them now, and
   * `keys-needed` otherwise (a holder whose c it cannot use now; any other phone not given them under the PIN in a tap, `cardKeysAsk`).
   * Asked before money moves where a load is made only after it has (`cardLoadAcross`): the money would otherwise cross, and then not
   * go on. Nothing is noted, made or asked of the card. */
  function cardLockKeys(card) {
    return cardSecretsLoad(card.key).then(function () {
      var date = card.record.refundKey ? cardDateFor(card) : 0;
      var keys = cardKeysToLock(card.key, date, card.record.refundKey);
      if (!keys || (date && !keys.refund) || keys.key === String(card.key).toLowerCase()) {
        throw cardError('keys-needed', cardHolderOf(card.key, card.record.refundKey) ? CARD_KEYS_CHECK_WORDS : CARD_KEYS_PIN_WORDS);
      }
      return { date: date, keys: keys };
    });
  }

  /* The private key that spends a piece by its refund key after its date: r + u, u of the piece's date from the card secret this phone
   * holds whose refund key for that date is the one the piece names (2.3); r itself for a piece that names R (a card before keys per
   * load). '' where no secret held gives it. `r` is this phone's private key for R, as hex. */
  function cardRefundPriv(cardKey, r, secret, R0) {
    var parts = cardSecretParts(secret);
    if (!parts || !parts.date || !/^0[23][0-9a-f]{64}$/.test(parts.refundKey) || !/^[0-9a-f]{64}$/.test(String(r))) return '';
    if (R0 && parts.refundKey === String(R0).toLowerCase()) return String(r);
    var held = (cardSecretsHeld[cardKey] || []).slice().reverse();
    // each secret held, with the refund key it was kept with and the one this phone's key is (a record may have been given another)
    var bases = [String(R0 || '').toLowerCase()];
    held.forEach(function (x) { if (x.refundKey && bases.indexOf(x.refundKey) < 0) bases.push(x.refundKey); });
    for (var i = 0; i < held.length; i++) {
      var u = cardTweak(CARD_REFUND_KEY_LABEL, held[i].c, parts.date);
      for (var b = 0; b < bases.length; b++) {
        if (!/^0[23][0-9a-f]{64}$/.test(bases[b]) || cardKeyPlus(bases[b], u) !== parts.refundKey) continue;
        // (only for the refund key this phone's own key is: r is its private half)
        if (bases[b] !== String(R0 || '').toLowerCase()) return '';
        return ('0'.repeat(64) + ((BigInt('0x' + r) + u) % CURVE_N).toString(16)).slice(-64);
      }
    }
    return '';
  }

  /* A piece's secret on this card, under the keys of its date. Throws `keys-unknown` where this phone does not know them. */
  function cardSecretOf(card, nonce, date) {
    var k = cardKeysOf(card.key, date, card.record && card.record.refundKey);
    if (!k) throw cardError('keys-unknown', 'This phone does not know the card’s keys for those pieces yet.');
    return cardSecret(nonce, k.key, date, k.refund, card.info && card.info.format);
  }

  /* Whether a piece's secret is locked to this card's keys for its date: `parts` as `cardSecretParts` gives them. */
  function cardLockedHere(card, parts) {
    if (!parts) return false;
    var k = cardKeysOf(card.key, parts.date, card.record && card.record.refundKey);
    return !!k && parts.key === k.key && (parts.date ? parts.refundKey === k.refund : !parts.refundKey);
  }

  /* GET_INFO P1 = 4 of a Cashu Card 2.3: 59 bytes, and nothing else is read (a card that needs an update is refused at its
   * SELECT). Its amounts are in the card's unit (`card.record.unit`: sats, or cents on a dollar card). `limit` is the most the
   * card signs for in a day, 0 for none. `owner`: whether the card has an owner. `now` is the card's own clock, the time in the
   * newest block header it has been shown (0 before any), `windowStart` when its current day began and `spentToday` what it has
   * signed for since. The limit on one payment (`tapLimit`) and the rate are said to the card's holder alone (the owner's grant in
   * this tap) and are zeros to anyone else; the no-PIN allowance and what is counted against it are said to anybody.
   *
   * Every card this phone reads keeps what Foxy needs, so the fields that once told one card's software from another are the
   * same for every card here (`paced`, `quick`, `wide`, `many`, `sealed`, `pinFirst`, `guests`, `resetKnown`,
   * `noPinKnown`, `ownChange`, `shaped`, `costed`, `headers`, `proofs`, `units`); `cents` is false: a card's limits are in its own
   * unit. `loadsLeft` is how many pieces the card will still load today (bytes 57 and 58, of 300; zeros to a reader not told its
   * history). Throws where it is not 59 bytes, or where the card does not keep the profiles Foxy needs (`cardProfilesOk`). */
  /* The card links a call of the wallet is holding (`cardHeldRun`, every API that takes a link: 99-proof-lock-and-export.js), each
   * with how many calls hold it; let go at the call's end, or at once where the card is let go before the call ends (`cardLetGo`). The
   * keeper's rule (2026-11-21): the mint is never asked while a card is held. `cardWhenFree(fn)` runs `fn` once no link is held, and
   * resolves what it resolves; the asks of a card's change go through it. */
  var cardHolding = [], cardFreeQ = [], cardHeldAsks = [];
  function cardHeldAt(link) { for (var i = 0; i < cardHolding.length; i++) if (cardHolding[i].link === link) return i; return -1; }
  function cardHeldOpen(link) {
    if (!link || typeof link !== 'object') return;
    var i = cardHeldAt(link);
    if (i >= 0) cardHolding[i].n += 1; else cardHolding.push({ link: link, n: 1 });
  }
  function cardHeldClose(link, all) {
    var i = cardHeldAt(link);
    if (i >= 0) { cardHolding[i].n = all ? 0 : cardHolding[i].n - 1; if (cardHolding[i].n <= 0) cardHolding.splice(i, 1); }
    cardFreeDrain();
  }
  function cardHeldRun(link, fn) {
    cardHeldOpen(link);
    var p;
    try { p = Promise.resolve(fn()); } catch (e) { p = Promise.reject(e); }
    return p.then(function (v) { cardHeldClose(link); return v; }, function (e) { cardHeldClose(link); throw e; });
  }
  /* (free: no call of the wallet holds a card's link. A sheet of the phone kept up between two calls, the change tap's, is not a call: the
   * app waits on answers inside it, which must not wait on its end) */
  function cardIsFree() { return !cardHolding.length; }
  function cardFreeDrain() {
    if (!cardIsFree() || !cardFreeQ.length) return;
    cardFreeQ.splice(0).forEach(function (go) { try { go(); } catch (e) {} });
  }
  /* (and not for ever: a link held past `ms`, CARD_FREE_WAIT by default, and `fn` is never run, the wait refused as `busy`, which its
   * caller takes as the mint not answered; re-review of ccce61fc, L2) */
  var CARD_FREE_WAIT = 60000;
  function cardWhenFree(fn, ms) {
    return new Promise(function (resolve, reject) {
      var timer = null;
      var go = function () { if (timer) clearTimeout(timer); timer = null; Promise.resolve().then(fn).then(resolve, reject); };
      if (cardIsFree()) { go(); return; }
      cardFreeQ.push(go);
      timer = setTimeout(function () {
        timer = null;
        var i = cardFreeQ.indexOf(go);
        if (i < 0) return;
        cardFreeQ.splice(i, 1);
        reject(cardError('busy', 'A card is still held, so the mint was not asked.'));
      }, Number(ms) > 0 ? Number(ms) : CARD_FREE_WAIT);
    });
  }
  function cardInfoOf(hex) {
    var info = cardInfoRead(hex);
    // 3.1 and on (D228): the per second limit made true, and the held taps of a card with no owner shorter (D229)
    var v = String(info.version).split('.');
    // (a later minor, 3.2 and on: 3.1's waits, the safest known, and VERIFY_PIN sent as before: nothing is taken for granted of it)
    if (Number(v[0]) === 3 && Number(v[1]) >= 1) {
      info.waitOver = CARD_WAIT_STEP_31; info.waitMore = CARD_WAIT_STEP_31; info.waitSecond = CARD_WAIT_SECOND_31; info.waitHalf = true;
      info.holds = CARD_HOLD_ASKINGS_31;
      // (D232: the first PIN, set on a card that had none, stands as given for the selection that set it: no VERIFY_PIN after it)
      info.firstPinGiven = Number(v[1]) === 1;
    }
    return info;
  }
  function cardInfoRead(hex) {
    var h = String(hex || '').toLowerCase();
    if (!cardHexOk(h, CARD_INFO_BYTES)) throw new Error('The card did not say what it is.');
    var b = function (i) { return parseInt(h.substr(i * 2, 2), 16); };
    /* (3.0, D210: byte 55 bit 7 clear on a card whose record is set is a card refused the room for its paid list at its first set-up. It
     * takes no piece (LOAD_PROOF 6A84), so nothing is loaded on it and it pays nobody here; read, and its owner's withdrawal, are safe,
     * and are let through: `noPaidList`.) */
    var noPaidList = b(0) === 3 && b(11) === 1 && (b(55) & 0x80) === 0 && cardProfilesOk(b(55) | 0x80, b(56), b(0));
    if (!noPaidList && !cardProfilesOk(b(55), b(56), b(0))) throw cardError('not-a-card', 'That card is a kind this Foxy does not know.');
    var unitSaid = function (v) { return v === 0x80 ? 'record' : v === 0xa0 ? 'other' : ''; };
    return { version: b(0) + '.' + b(1), slots: b(2), unspent: b(3), spent: b(4), empty: b(5),
             pin: b(7) === 0 ? 'none' : b(7) === 1 ? 'set' : 'blocked', format: b(8), tries: b(9),
             locked: b(10) === 1, hasRecord: b(11) === 1, limit: cardU32(h, 12), owner: b(16) === 1,
             now: cardU32(h, 17), windowStart: cardU32(h, 21), spentToday: cardU32(h, 25),
             /* `changeOwed`: an opening of the card's own change waits for its piece (byte 29). Any reader may write it back
              * (LOAD_CHANGE, `cardLoadChange`); a card that owes change refuses a new mint, a new key and a reset (6A8D). */
             changeOwed: b(29) === 1,
             /* The limit on one payment does not refuse: a payment over it waits (`cardWaitSigns`). */
             paced: true,
             /* The short listing of the pieces, places given whole (`cardSlotsRead`, `cardFill`), several pieces to one load. */
             quick: true,
             // 128 places: a place's number is seven bits of a listing's tag, and its short listing is P2 = 3 (`cardShortOf`)
             wide: true,
             // a payment's pieces are burned outside its transaction, so a payment may be of every place the card has
             many: true,
             // the PIN is sealed to the card's PIN key (`cardSeal`), and sent no other way
             sealed: true,
             tapKnown: true, tapLimit: cardU32(h, 30),
             /* `tapSaid`: the limit on one payment above is the card's own. It is said to the holder alone, so read without the
              * grant it is not said; `cardLook` sets this where the grant's read says it. */
             tapSaid: false, tapStart: 0, tapSpent: 0,
             /* The no-PIN allowance and what has been signed for with no PIN in its window (said to anybody: a till needs it to
              * know whether to ask for the PIN). `pinSet` is whether a PIN exists (a blocked one does). */
             noPinKnown: true, noPin: { limit: cardU32(h, 34), spent: cardU32(h, 38) },
             pinSet: b(7) !== 0,
             /* `setUp`: a record and an owner, or a record and a PIN (a card with no owner is a holder's with no phone, set up by
              * the first phone that sent it money). A record the card maker wrote is no set-up (`cardLook`). */
             setUp: b(11) === 1 && (b(16) === 1 || b(7) !== 0),
             pinFirst: true, guests: true, resetKnown: true,
             /* The askings a payment waits over its limit on one payment (`cardWaitSigns`): the first limit's worth over, each
              * further one, and the floor every payment waits first. */
             waitOver: CARD_WAIT_OVER, waitMore: CARD_WAIT_MORE, waitFloor: CARD_WAIT_FLOOR,
             /* 3.1 (the card program's D228, the keeper's "make the per second limit true"): two askings for every limit's worth past the
              * first, with no larger first step (`waitOver` = `waitMore` = 2, so N limits' worth wait 2 × (N − 1)); a second payment in
              * the tap at least `waitSecond`; and the change's credit one asking for every two outputs (`waitHalf`). 2.3 and 3.0 keep
              * their ten, four, ten and two for every three. */
             waitSecond: CARD_WAIT_OVER, waitHalf: false,
             /* The no-PIN allowance counts in a window of its own, begun at its first no-PIN payment (`noPinStart`, by the card's
              * clock, 0 for none) and ended by any good proof from the owner's phone. */
             noPinOwn: true, noPinStart: cardU32(h, 51),
             ownChange: true, shaped: true, costed: true,
             /* The card's clock is the time in the newest block header it has been shown (`cardClock`); `headerTime` is that
              * clock. `headerBits` and `headerHash`, the hardest difficulty it has taken and the hash of the last header taken,
              * are in its record (GET_CARD), and `cardLook` puts them here. */
             headers: true, headerTime: cardU32(h, 17), headerBits: '', headerHash: '',
             // the mint's proof is kept with each piece loaded with one, and read back with GET_DLEQ (`cardRealCheck`)
             proofs: true,
             /* Dollars and sats at the card's one mint (`units`), its limits in its record's unit (`cents` false). `twoUnits`:
              * format 5, a keyset of the other unit in its table. */
             units: true, cents: false, twoUnits: b(8) === CARD_FORMAT_UNITS,
             /* The rate, sats to the dollar (0 for none), said to the holder as the limit on one payment is: whether this read was
              * the holder's is the reader's to know, which sets `rateSaid` (`cardLook`'s owner's asking, `cardGuestRead`). */
             rate: cardU32(h, 44), rateSaid: false,
             book: { format: b(43), entries: b(48), unmarked: b(49), last: unitSaid(b(50)) },
             profiles: [b(55), b(56)], loadsLeft: b(57) * 256 + b(58), noPaidList: noPaidList };
  }

  /* GET_INFO P1 = 4 is 59 bytes. Bytes 55 and 56 are the profiles a card keeps (spec/APDU.md, "Profiles of 2.3"). Foxy needs
   * a PIN before money (55 bit 0), the card's owner claimed slowly (bit 2), the wait on every payment (bit 3), two units on one card
   * (bit 4), a holder with no phone (bit 5), keyset keys (bit 6), the paid list (bit 7), the certificate (56 bit 0) and keys per
   * load (56 bit 1). The no-PIN window (bit 1) Foxy does not need. Bytes 57 and 58 are the loads left today. */
  var CARD_INFO_BYTES = 59;
  var CARD_PROFILES_NEEDED = [0xfd, 0x03];
  /* 3.0 and on keep no wait on every payment (D211: no floor), and say so: byte 55 bit 3 is clear on them (D228, F7). It is needed
   * of a 2.x card alone. */
  function cardProfilesOk(p55, p56, major) {
    var need55 = major >= 3 ? CARD_PROFILES_NEEDED[0] & ~0x08 : CARD_PROFILES_NEEDED[0];
    return (p55 & need55) === need55 && (p56 & CARD_PROFILES_NEEDED[1]) === CARD_PROFILES_NEEDED[1];
  }

  /* Every card this phone reads holds dollars and sats at its one mint, and takes the PIN before any money (`cardIs123`, `cardIs121`:
   * true for any card read). */
  function cardIs123(card) { return !!(card && card.info); }

  /* GET_INFO's P1: 4, everything the card says, its limits, its book and when its no-PIN window began among them. */
  function cardInfoP1() { return 4; }

  /* GET_CARD with P1 = 2: the table of keysets the card holds, a count and nine bytes an entry (the keyset as a piece holds it,
   * and a state byte: 40 in use, 80 the mark, bit 1 the keyset's keys taught (KEYSET_KEYS), bit 0 the unit code, 00 sats or 01
   * dollars). Answers { list: [{ keyset, unit, marked, keys }], of: { keyset: unit } }. Throws where it is not a table. */
  function cardTableOf(hex) {
    var h = String(hex || '').toLowerCase();
    var bad = function () { return new Error('The card’s table of keysets could not be read.'); };
    if (!/^[0-9a-f]*$/.test(h) || h.length < 2) throw bad();
    var n = parseInt(h.substr(0, 2), 16);
    if (n > 6 || h.length !== 2 + n * 18) throw bad();
    var list = [], of = {};
    for (var k = 0; k < n; k++) {
      var at = 2 + k * 18, state = parseInt(h.substr(at + 16, 2), 16);
      if (!(state & 0x40) || (state & 0x3c)) throw bad();
      var e = { keyset: h.substr(at, 16), unit: (state & 1) ? 'usd' : 'sat', marked: (state & 0x80) !== 0, keys: (state & 2) !== 0 };
      if (of[e.keyset]) throw bad();
      list.push(e);
      of[e.keyset] = e.unit;
    }
    return { list: list, of: of };
  }

  /* A card of 1.23's pieces by unit, on `card.units`: { sat: { pieces, balance }, usd: { pieces, balance } }, each piece with its `unit`.
   * On format 5 a piece's unit is its keyset's in the table (`card.table`), and a piece whose keyset the table does not name is of no
   * unit: counted nowhere and never paid with (`card.unitsForeign`). On format 4 every piece is the record's unit. `card.pieces` stays
   * every piece (the mint's word on them, `cardRealCheck`); a card before 1.23 has no `units`. */
  function cardSortUnits(card) {
    if (!cardIs123(card) || !card.record) return card;
    var ru = card.record.unit === 'usd' ? 'usd' : 'sat';
    var units = { sat: { pieces: [], balance: 0 }, usd: { pieces: [], balance: 0 } };
    var foreign = 0;
    (card.pieces || []).forEach(function (x) {
      var u = card.table ? card.table.of[x.keyset] : ru;
      if (u !== 'sat' && u !== 'usd') { foreign += satsOf(x.amount); x.unit = ''; return; }
      x.unit = u;
      units[u].pieces.push(x);
      units[u].balance += satsOf(x.amount);
    });
    card.units = units;
    card.unitsForeign = foreign;
    if (foreign > 0) console.warn('[foxy] card: ' + foreign + ' on the card is of a keyset its table does not name; it is counted nowhere');
    return card;
  }

  /* GET_BALANCE with P1 = 1 (1.23): how many units the card holds, then for each, sats first, its code (1), its pieces (1) and their sum (4).
   * Answers { sat: { pieces, sum }, usd: { pieces, sum } }; throws where it is not that. */
  function cardBalancesOf(hex) {
    var h = String(hex || '').toLowerCase();
    var bad = function () { return new Error('The card\u2019s balances could not be read.'); };
    if (!/^[0-9a-f]*$/.test(h) || h.length < 2) throw bad();
    var n = parseInt(h.substr(0, 2), 16);
    if (n > 2 || h.length !== 2 + n * 12) throw bad();
    var out = { sat: { pieces: 0, sum: 0 }, usd: { pieces: 0, sum: 0 } };
    for (var k = 0; k < n; k++) {
      var at = 2 + k * 12, code = parseInt(h.substr(at, 2), 16);
      if (code !== 0 && code !== 1) throw bad();
      out[code ? 'usd' : 'sat'] = { pieces: parseInt(h.substr(at + 2, 2), 16), sum: cardU32(h, at / 2 + 2) };
    }
    return out;
  }

  /* Whether a card of 1.23 holds both units, or may (format 5: a keyset of the other unit in its table, its pieces perhaps spent). */
  function cardBoth(card) { return !!(card && card.info && card.info.twoUnits && card.units); }

  /* A card of 1.23 as one of its units: the same card, its record's unit said as `unit`, its pieces and balance that unit's alone. What
   * pays from a card, loads it or takes money off it works on one unit (a payment is of one unit: the card refuses two, 6A9A), and is
   * handed this; the card itself is unchanged (`whole` is it, and `recordUnit` what its record says). A card before 1.23 is itself. */
  function cardInUnit(card, unit) {
    if (!card || !card.units) return card;
    var u = (unitOf(unit) || 'sat') === 'usd' ? 'usd' : 'sat';
    var whole = card.whole || card;
    var v = /** @type {any} */ (Object.assign({}, whole));
    v.record = Object.assign({}, whole.record, { unit: u });
    v.recordUnit = whole.record.unit === 'usd' ? 'usd' : 'sat';
    v.pieces = whole.units[u].pieces.slice();
    v.balance = whole.units[u].balance;
    v.viewUnit = u;
    v.whole = whole;
    return v;
  }

  /* ---- the rate (software 1.23): sats per dollar, written with the ceiling ------------------------------------------
   *
   * Every limit on a card of 1.23 is in cents, whatever its record's unit, and a payment in sats is weighed in cents at a rate the owner's
   * phone writes with the limits: R = floor(100,000,000 / P), P the price in dollars a bitcoin this phone shows (the one SET AMOUNT uses),
   * rounded down so that a sat is never counted for less than it is worth. 0 is none. With no price, nothing is written. */
  function cardRateOf(price) {
    var p = Number(price) || 0;
    if (!(p > 0)) return 0;
    var r = Math.floor(100000000 / p);
    return r >= 1 && r <= 4294967295 ? r : 0;
  }
  /* The price to write a rate at: the one the screen gave (`price`), else the last this phone was told, where it is not too old. 0 for none. */
  function cardPriceFor(price) {
    var p = Number(price) || 0;
    if (p > 0) return p;
    try {
      var lp = FoxyWallet.lastPrice();
      if (lp && Number(lp.rate) > 0 && !(FoxyWallet.priceTooOld && FoxyWallet.priceTooOld(lp.at))) return Number(lp.rate);
    } catch (e) {}
    return 0;
  }
  /* A figure in `unit` as the card's ceiling counts it, in cents: a dollar figure as it is; sats at the rate R, rounded up as the card
   * rounds them (ceil(S x 100 / R)); with no rate, null. */
  function cardCentsOf(n, unit, rate) {
    var v = Math.max(0, Math.round(Number(n) || 0));
    if ((unitOf(unit) || 'sat') === 'usd') return v;
    var r = Math.round(Number(rate) || 0);
    if (!(r > 0)) return null;
    return Math.min(4294967295, Math.ceil(v * 100 / r));
  }
  /* The rate a card's ceiling is weighed at, as this phone best knows it: the card's own where it said it (to its holder), else this phone's
   * from the price (a till is not told the card's rate, and guesses with its own, as the design has it). 0 where neither is known. */
  function cardRateNow(card, price) {
    var said = card && card.info && card.info.rateSaid ? Number(card.info.rate) || 0 : 0;
    return said > 0 ? said : cardRateOf(cardPriceFor(price));
  }

  /* The rate the keeper last agreed to for a card this phone owns (its set-up's, or one a yes named), kept on its row (`rateAgreed`):
   * what every rate written without a yes that named it is held within 10% of, as the phone holds it (CardOwner.rateHeld,
   * `cardVisitLimits`). 0 for none kept. */
  function cardRateAgreed(cardKey) {
    var row = cardsOnFile()[cardKey];
    var r = row ? Number(row.rateAgreed) : 0;
    return r > 0 ? r : 0;
  }
  // (`fresh`: a set-up's, which replaces whatever an earlier set-up of the same card left, none with it)
  /* Whether the price `rate` means (100,000,000 / rate, dollars for one bitcoin) is within 10% of the price `agreed` means, up or down,
   * the keeper's rule (2026-11-19, "10% everywhere"): rate x 11 >= agreed x 10 and rate x 9 <= agreed x 10, exactly, as the phone works
   * it out (CardOwner.rateWithin; each side a whole number under 2^36, which a double holds exactly). None agreed (0) holds nothing. */
  function cardRateWithin(rate, agreed) {
    var r = Number(rate), a = Number(agreed);
    return a > 0 && r >= 0 && r * 11 >= a * 10 && r * 9 <= a * 10;
  }
  function cardRateAgreedNote(cardKey, rate, fresh) {
    var r = Math.round(Number(rate) || 0);
    var files = cardsOnFile();
    if (!files[cardKey] || (!(r > 0) && !fresh) || Number(files[cardKey].rateAgreed || 0) === r) return;
    files[cardKey] = Object.assign({}, files[cardKey], { rateAgreed: r > 0 ? r : 0 });
    try { save(CARDS, files); } catch (e) {}
  }

  /* The number a limit is written to the card with, worked out before the tap, for the keeper's yes (`cardApprove`'s `numbers`), which
   * binds that number: { n, unit }, in the card's own unit (`o.cardUnit`: 'usd' cents, or 'sat'). Throws `bad-limit`. */
  function cardLimitFigure(o) {
    var n = Math.round(Number(o && o.sats));
    if (!(n >= 0 && n <= 4294967295)) throw cardError('bad-limit', 'That is not a limit a card can hold.');
    return { n: n, unit: (o && unitOf(o.cardUnit) === 'usd') ? 'usd' : 'sat' };
  }

  /* The one value SET_LIMIT and SET_LIMIT_PIN carry (Cashu Card 2.3, the same in both forms): the daily limit, the limit on one
   * payment and the no-PIN allowance, each in the card's own unit (sats, or cents on a dollar card), then the rollover budget (1 to
   * 30), then the rate (sats to the dollar, 0 for none): seventeen bytes; and with `fig.window` (0 or 1) the no-PIN window's switch,
   * eighteen. Each figure not given is sent as the card has it (`card.info`), so that nothing begins its window or its count again for
   * being written; the budget is the card's own (its record's byte 77, 7 where it says 00); the rate not given is the card's own where
   * it said it, and a write that would put 0 over a rate the card holds is refused (`no-rate-known`). Answers { hex, day, tap, noPin,
   * budget, rate }, or throws `bad-limit` / `no-rate-known`. */
  function cardLimitValue(card, fig) {
    var f = fig || {};
    var info = (card && card.info) || {};
    var pick = function (v, had) { return (v === undefined || v === null) ? (Number(had) || 0) : Math.round(Number(v)); };
    var day = pick(f.day, info.limit), tap = pick(f.tap, info.tapLimit), np = pick(f.noPin, info.noPin && info.noPin.limit);
    var budget = pick(f.budget, (card && card.record && card.record.budget) || CARD_BUDGET_DEFAULT);
    var rate = (f.rate === undefined || f.rate === null) ? (info.rateSaid ? Number(info.rate) || 0 : -1) : Math.round(Number(f.rate));
    if (rate < 0) throw cardError('no-rate-known', 'The card did not say its rate, so its limit was not written.');
    var ok = function (n) { return n >= 0 && n <= 4294967295; };
    if (!ok(day) || !ok(tap) || !ok(np) || !ok(rate) || !(budget >= 1 && budget <= 30)) throw cardError('bad-limit', 'That is not a limit a card can hold.');
    var win = (f.window === 0 || f.window === 1) ? cardByte(f.window) : '';
    return { hex: cardU32Hex(day) + cardU32Hex(tap) + cardU32Hex(np) + cardByte(budget) + cardU32Hex(rate) + win,
             day: day, tap: tap, noPin: np, budget: budget, rate: rate };
  }
  /* SET_LIMIT, the owner's form (0x34): `cardLimitValue` under the owner's proof. `fig`: { day, tap, noPin, rate }. */
  function cardLimitWrite(t, card, fig) {
    var info = card.info || {};
    var v;
    try { v = cardLimitValue(card, fig); } catch (e) { return Promise.reject(e); }
    var day = v.day, tap = v.tap, np = v.noPin, rate = v.rate;
    var value = v.hex;
    return cardOwned(t, card.key, 'set-limit', value).then(function (data) {
      return t.want(cardCommand(CARD_INS.setLimit, 0, data), 'its limit');
    }).then(function () {
      // as the card has them now: a figure that changed begins its window or its count again, as the card's own rules say
      if (day !== (Number(info.limit) || 0)) { info.limit = day; info.windowStart = info.now; info.spentToday = 0; if (card.record) card.record.limit = day; }
      info.tapLimit = tap;
      info.tapSaid = true;
      if (np !== (Number(info.noPin && info.noPin.limit) || 0)) info.noPin = { limit: np, spent: 0 };
      info.rate = rate;
      info.rateSaid = true;
      card.day = cardDayOf(info);
      card.tap = cardTapOf(info);
      card.noPin = cardNoPinOf(info);
      return card;
    });
  }

  /* GET_CARD P1 = 0: 109 bytes and the mint. Format (0), record set (1), unit (2: 00 sats, 01 dollars), the daily limit (3, in the
   * card's unit), the refund key (7, zeros for none), the hardest block header's `bits` (40, as the header carries them; zeros before
   * any), the hash of the last header taken (44, as Bitcoin shows a block hash), the rolls of the day's window since the owner's last
   * REFRESH (76), the rollover budget (77: 1 to 30, 00 for the default of 7), whether the allowance is armed (78), four zeros where
   * the rate is kept (79), the no-PIN window's start (83), its switch (87: 00 a window of 24 hours, 01 none), seventeen zeros, the
   * mint's length (105), the mint (at most 77 characters; `-` alone is the card maker's record), and the card's design, three
   * characters naming its face (docs/CARD-DESIGNS.md), or three zeros for none. */
  var CARD_BUDGET_DEFAULT = 7;
  function cardRecordOf(hex) {
    var h = String(hex || '').toLowerCase();
    if (!/^[0-9a-f]*$/.test(h) || h.length < 212) throw new Error('The card\u2019s record could not be read.');
    var mintLen = parseInt(h.substr(210, 2), 16);
    if (h.length !== (109 + mintLen) * 2) throw new Error('The card\u2019s record could not be read.');
    var refund = h.substr(14, 66);
    var headerBits = h.substr(80, 8), headerHash = h.substr(88, 64);
    var b = function (i) { return parseInt(h.substr(i * 2, 2), 16); };
    var mint = '';
    for (var i = 0; i < mintLen; i++) mint += String.fromCharCode(b(106 + i));
    var design = '';
    for (var k = 0; k < 3; k++) design += String.fromCharCode(b(106 + mintLen + k));
    if (!/^[A-Z0-9]{3}$/.test(design)) design = '';
    // the unit byte: 00 bitcoin, 01 dollars (`cardUnitByte`); anything else is a card this phone does not use
    var unitByte = b(2);
    return { format: b(0), set: b(1) === 1, unit: unitByte === 0 ? 'sat' : unitByte === 1 ? 'usd' : 'other',
             limit: cardU32(h, 3), refundKey: /^0+$/.test(refund) ? '' : refund, mint: mint,
             design: design, designKnown: true,
             // the hardest difficulty taken and the last header's hash ('' for none)
             headerBits: /^0*$/.test(headerBits) ? '' : headerBits, headerHash: /^0*$/.test(headerHash) ? '' : headerHash,
             // the day's window rolled since the owner's last REFRESH, the most it may (`budget`), and the allowance armed
             rolls: b(76), budget: b(77) || CARD_BUDGET_DEFAULT, armed: b(78) === 1,
             // the no-PIN window's start (0 for none), and whether the card keeps no such window (`windowOff`)
             noPinStart: cardU32(h, 83), windowOff: b(87) === 1 };
  }

  /* A record written before the card is anybody's: the card maker's, with the design the card is printed in, no refund key and the
   * mint `CARD_FACTORY_MINT`. Set-up keeps its design (`cardSetUp`, `cardSetUpFor`) and writes this phone's mint over it. */
  function cardFactoryRecord(record) {
    return !!record && record.mint === CARD_FACTORY_MINT && !record.refundKey;
  }

  /* A card whose record names a refund key and that has no owner: a set-up stopped before its claim (the claim refused the c from the
   * owner's words, `cardClaimSend`'s `no-c`), with a PIN. A holder's card with no phone names no refund key (`cardSetUpFor`). Nothing is
   * loaded onto it, by this phone or any other: what went on would be locked to keys from a c the card drew itself, and the words alone
   * could never bring it back (red team 2026-11-19, main-night F3). It is set up again first. */
  function cardHalfSetUp(card) {
    return !!(card && card.info && !card.info.owner && card.record && card.record.refundKey);
  }

  /* The design this phone chose for a card whose software cannot carry one
   * (before 1.10), by the card's key: { key: code }. Its own small note, apart
   * from the cards this phone can take back (`cardsOnFile`), which a cash
   * card is never on. */
  var CARD_DESIGNS = 'foxy.flashcard.designs';
  function cardDesignNote(key, design) {
    var code = String(design || '').toUpperCase();
    if (!key || !/^[A-Z0-9]{3}$/.test(code)) return;
    var all = load(CARD_DESIGNS, {});
    if (!all || typeof all !== 'object' || Array.isArray(all)) all = {};
    all[key] = code;
    save(CARD_DESIGNS, all);
  }
  /* A card this phone began to set up for its holder (`cardSetUpFor`, software 1.22) and did not finish: a set-up cut off after its
   * PIN, or after its record and before the holder's two numbers. Kept by the card's key until the set-up is finished, so that the
   * next send to it from this phone takes the set-up up again, under the holder's PIN, rather than loading a card whose numbers were
   * never written, and so that this phone never offers to set it up as its own. Nothing else: no PIN, no numbers. */
  var CARD_FOR_HOLDER = 'foxy.flashcard.forholder';
  function cardHolderNote(key, on) {
    if (!key) return;
    var all = load(CARD_FOR_HOLDER, {});
    if (!all || typeof all !== 'object' || Array.isArray(all)) all = {};
    if (on) all[key] = true; else if (Object.prototype.hasOwnProperty.call(all, key)) delete all[key]; else return;
    save(CARD_FOR_HOLDER, all);
  }
  function cardHolderNoted(key) {
    var all = load(CARD_FOR_HOLDER, {});
    return !!(all && typeof all === 'object' && !Array.isArray(all) && all[key] === true);
  }
  function cardDesignNoted(key) {
    var all = load(CARD_DESIGNS, {});
    var code = (all && typeof all === 'object' && !Array.isArray(all)) ? String(all[key] || '') : '';
    return /^[A-Z0-9]{3}$/.test(code) ? code : '';
  }

  /* Every card read here takes the PIN before any money, makes its own change bound to the mint's key and loads it by LOAD_CHANGE,
   * is claimed by a held count of askings (6A98), and carries a design in its record: these say so of any card read. */
  function cardIs121(card) { return !!(card && card.info); }
  function cardCanDesign(card) { return !!(card && card.info); }

  /* What a card has left of its day, worked out from what it says of itself:
   * the same sum it does when it is asked to sign (the window turns 86,400
   * seconds after it began, and nothing is spent in a new one). `left` is null
   * where the card has no limit. `turns` is when this day ends, in seconds, or
   * 0 where there is no day in hand (no limit, or the last one is over and the
   * next begins with the next signature it gives). The card's clock is what it was just
   * told: a card that has never been told the time (`noTime`) will not sign
   * under a limit, until software 1.15, where there is no such card: one with a
   * limit and no block header yet (`onTrust`) has a day with no start, which the
   * first header it is shown gives, and spends what the limit allows in the
   * meantime on trust. */
  function cardDayOf(info) {
    var limit = Number(info && info.limit) || 0;
    var headers = !!(info && info.headers);
    if (!limit) return { limited: false, limit: 0, spent: 0, left: null, turns: 0, now: Number(info && info.now) || 0, noTime: false };
    var now = Number(info.now) || 0;
    var begun = Number(info.windowStart) || 0;
    if (headers && now === 0 && begun === 0) {
      var counted = Number(info.spentToday) || 0;
      return { limited: true, limit: limit, spent: counted, left: Math.max(0, limit - counted), turns: 0, now: 0, noTime: false, onTrust: true };
    }
    var over = now >= begun + CARD_DAY;
    var spent = over ? 0 : (Number(info.spentToday) || 0);
    return { limited: true, limit: limit, spent: spent, left: Math.max(0, limit - spent), turns: over ? 0 : begun + CARD_DAY,
             now: now, noTime: !headers && now === 0 };
  }

  /* The same for the NO-PIN ALLOWANCE (software 1.16 and on): how many sats a day the card signs for without its PIN. It
   * shares the day's window with the daily limit, and only payments made without the PIN count against it. `set` is
   * whether there is one (a card with no PIN has none, and nothing asks for one; a card with a PIN and no allowance asks
   * for the PIN every time); `left` is what remains of it in this day, or all of it where the day is over (the card counts
   * from nothing then) and where the card has no clock yet (no header: the window has no start and does not end, and the
   * count runs from set-up, `onTrust`). `known` is whether the card's software has an allowance at all. */
  function cardNoPinOf(info) {
    var known = !!(info && info.noPinKnown);
    var limit = known ? (Number(info.noPin && info.noPin.limit) || 0) : 0;
    if (!limit) return { known: known, set: false, limit: 0, spent: 0, left: 0, turns: 0, now: Number(info && info.now) || 0 };
    var now = Number(info.now) || 0;
    // (1.25: the allowance's own window, from its first no-PIN payment, `noPinStart`; none begun, nothing counted)
    var begun = info.noPinOwn ? (Number(info.noPinStart) || 0) : (Number(info.windowStart) || 0);
    var counted = Number(info.noPin && info.noPin.spent) || 0;
    // (no start said: no window runs, or one begun before the card had a clock, whose count the card still says)
    if (info.noPinOwn && !begun) return { known: true, set: true, limit: limit, spent: counted, left: Math.max(0, limit - counted), turns: 0, now: now, own: true };
    if (now === 0 && begun === 0) {
      return { known: true, set: true, limit: limit, spent: counted, left: Math.max(0, limit - counted), turns: 0, now: 0, onTrust: true };
    }
    var over = now >= begun + CARD_DAY;
    /* (2.3: the clock alone never brings the allowance back. It comes back at the next payment with no PIN only once the card is armed,
     * which the holder's own phone does, and on a card with the 24-hour window also 24 hours after the window began. A read cannot tell
     * the arming, so what was spent stays counted until the card says otherwise.) */
    var spent = (over && !info.noPinOwn) ? 0 : counted;
    return { known: true, set: true, limit: limit, spent: spent, left: Math.max(0, limit - spent), turns: over ? 0 : begun + CARD_DAY, now: now, own: !!info.noPinOwn };
  }

  /* Whether the card will ask for its PIN to sign for a payment that takes `net` sats off it (the pieces less the change the
   * card makes for itself: for a till, at least the price and the mint's fee). A card with no PIN never does. A card with
   * a PIN does unless an allowance covers the whole payment (it is never split), and a card of software before 1.16 always
   * does. The card's own answer is the truth (`pin-needed`, 6A94); this is what the read can tell before asking it. */
  /* (1.23: the allowance is cents whatever the card's unit, and `net` is in the unit the payment is of, `card.record.unit` of the card as
   * that unit (`cardInUnit`): a payment in sats is weighed in cents first, at the card's rate where it said it and this phone's price where
   * not, rounded as the card rounds (`cardCeil`). With neither, the guess errs toward asking.) */
  function cardNeedsPin(card, net) {
    return cardNeedsPinAllow(card, net) || cardOverNoPinTx(card, net);
  }
  /* Whether a payment that takes `net` off a card with a PIN is over this phone's own NO PIN AMOUNT for it (`cardNoPinTxNote`): the
   * card would sign it under its allowance, and this phone asks for the PIN first. In the payment's unit (the card's record's, as
   * `net` is); a rule kept in the other unit is weighed in cents at the card's rate, and with no rate the PIN is asked. A bitcoin
   * card's rule typed in dollars (`usd`) is those dollars: weighed in sats at the price of the day (this phone's last, while it is
   * fresh), and at the sats it made when typed where there is none. */
  function cardOverNoPinTx(card, net) {
    var info = card && card.info;
    if (!info || !info.pinSet || !card.key) return false;
    var rule = cardNoPinTxOf(card.key);
    if (!rule) return false;
    if (rule.unit === 'sat' && rule.usd > 0) {
      var px = cardPriceFor(0);
      if (px > 0) rule = { n: Math.max(1, Math.round(rule.usd / px * 100000000)), unit: 'sat', usd: rule.usd };
    }
    var pu = (card.record && card.record.unit) === 'usd' ? 'usd' : 'sat';
    var v = Math.max(0, Math.round(Number(net) || 0));
    if (rule.unit === pu) return v > rule.n;
    var rate = cardRateNow(card);
    var a = cardCentsOf(v, pu, rate), b = cardCentsOf(rule.n, rule.unit, rate);
    if (a === null || b === null) return true;
    return a > b;
  }
  // (the card's own side of it: its allowance, as the read can tell it)
  function cardNeedsPinAllow(card, net) {
    var info = card && card.info;
    if (!info || !info.pinSet) return false;
    if (info.pin === 'blocked') return true;
    var np = card.noPin || cardNoPinOf(info);
    if (!np.known || !np.set) return true;
    var c = cardCeil(card, net);
    if (c === null) return true;
    return c > np.left;
  }

  /* A figure of a payment as a card's limits count it, in the card's own unit (its record's: `card.recordUnit` where the card is seen
   * as one of its units, `cardInUnit`). A payment in that unit is the figure itself. One in the other unit is turned at the card's
   * rate R, sats to the dollar, as the card turns it: ceil(S x 100 / R) cents on a dollar card, ceil(C x R / 100) sats on a bitcoin
   * card; R is the card's own where it said it, else this phone's from its price (`cardRateNow`). Null where there is no rate. */
  function cardCeil(card, n, price) {
    var v = Math.max(0, Math.round(Number(n) || 0));
    var pu = (card && card.record && card.record.unit) === 'usd' ? 'usd' : 'sat';
    var ru = card ? ((card.recordUnit || (card.record && card.record.unit)) === 'usd' ? 'usd' : 'sat') : pu;
    if (pu === ru) return v;
    var r = Math.round(Number(cardRateNow(card, price)) || 0);
    if (!(r > 0)) return null;
    var q = ru === 'usd' ? Math.ceil(v * 100 / r) : Math.ceil(v * r / 100);
    return Math.min(4294967295, q);
  }
  /* And back: a figure of the card's limits (in its own unit) as the most of the payment's unit that is within it: the figure itself
   * in the same unit; otherwise floor(C x R / 100) sats under C cents on a dollar card, floor(S x 100 / R) cents under S sats on a
   * bitcoin card. 0 with no rate. */
  function cardCeilBack(card, fig, price) {
    var v = Math.max(0, Math.round(Number(fig) || 0));
    var pu = (card && card.record && card.record.unit) === 'usd' ? 'usd' : 'sat';
    var ru = card ? ((card.recordUnit || (card.record && card.record.unit)) === 'usd' ? 'usd' : 'sat') : pu;
    if (pu === ru) return v;
    var r = Math.round(Number(cardRateNow(card, price)) || 0);
    if (!(r > 0)) return 0;
    return ru === 'usd' ? Math.floor(v * r / 100) : Math.floor(v * 100 / r);
  }

  /* The same for the limit on one tap: what the card has left of the tap it is
   * in. A tap, to the card, is CARD_TAP seconds of its own clock from the first
   * piece it signs: nothing a terminal sends begins a new one (the PIN again, a
   * new SELECT, a reset), only time. `left` is null where there is no such
   * limit; `turns` is when this tap ends, 0 where none is in hand. */
  var CARD_TAP = 10;
  /* Whether this phone's own taking-off lifts the card's limits for its tap (`cardTake`'s `lift`, `cardUnderPin`): the one rule, which
   * the screens ask too (FoxyWallet.cardLiftWanted) before the card is held up, for the keeper's yes. 'yes' where the card said a daily
   * limit or a limit on one payment (a per-second one is that limit: `paced`), on a card of any software; 'no' where it said neither;
   * 'unknown' where it did not say the second (a quick card read without its owner's grant says 0 for it whatever it holds,
   * `tapSaid`), or the card was not read. The no-PIN allowance is no reason: a taking-off is made under the PIN, or on a card that
   * has none, which has no allowance. A screen asks wherever this is not 'no'. */
  function cardLiftWanted(card) {
    var info = card && card.info;
    if (!info) return 'unknown';
    if ((Number(info.limit) || 0) > 0 || (Number(info.tapLimit) || 0) > 0) return 'yes';
    if (info.tapKnown && !info.tapSaid) return 'unknown';
    return 'no';
  }

  function cardTapOf(info) {
    var limit = Number(info && info.tapLimit) || 0;
    var known = !!(info && info.tapKnown);
    if (!limit) return { known: known, paced: !!(info && info.paced), limited: false, limit: 0, spent: 0, left: null, turns: 0, noTime: false };
    /* A card whose limit is on one payment, and is waited for: nothing is
     * counted, nothing is left or used up, and no clock is asked. */
    // (said to its owner's phone only on the quicker card: to anybody else `limit` is 0 here, and the card waits all the same)
    if (info.paced) return { known: known, paced: true, limited: true, limit: limit, spent: 0, left: null, turns: 0, noTime: false };
    var now = Number(info.now) || 0;
    var begun = Number(info.tapStart) || 0;
    var over = now >= begun + CARD_TAP;
    var spent = over ? 0 : (Number(info.tapSpent) || 0);
    return { known: known, paced: false, limited: true, limit: limit, spent: spent, left: Math.max(0, limit - spent),
             turns: over ? 0 : begun + CARD_TAP, noTime: now === 0 };
  }

  /* ---- the limit on one payment, which is waited for ---------------------------
   *
   * A card that says it is `paced` keeps one number, the most it signs for in
   * one payment at once. It refuses nothing over it. Over it, it does signatures
   * of work before it signs, one for each SPEND_ALL_SIGN it is sent, and answers
   * each with "not yet". It counts against no clock and remembers nothing from
   * one payment to the next, so there is nothing a terminal can replay or reset:
   * a payment is judged by its own size, every time.
   *
   * So that whoever holds it can feel that a payment was over the limit
   * (`cardWaitSigns`): nothing within the limit, change or no change; ten
   * signatures for the first limit's worth over it; four for every limit's
   * worth after that; the change the card made counted toward them as work
   * done, two signatures for every three pieces; and one payment a tap at full
   * speed, a second one in the same time in the field waiting as one over the
   * limit does, limit or no limit, unless the owner's grant is in the tap. The
   * charge is what leaves the card for good: the pieces less the change the
   * card makes for itself.
   *
   * The dollars its holder set it in are kept here (CARD_PACE), because the
   * card can hold only sats and has no price: the holder's own phone sets the
   * card's sats to match again when it reads the card and the price has moved
   * (`cardLook`, `price`). */
  // the askings for the first limit's worth over the limit on one payment, and for each further one (`info.waitOver`, `info.waitMore`)
  var CARD_WAIT_OVER = 10;
  var CARD_WAIT_MORE = 4;
  /* The "not yet" answers every payment gave before its signature, within its limit or not (`info.waitFloor`): none now. A payment within its
   * limit, first in its time in the field, is signed at its first SPEND_ALL_SIGN (D205); what is waited for over a limit and for a second
   * payment is as it was, less two for every three outputs of the card's own change. (A card of the build before D205 waited three: it is
   * waited for all the same, the signing asked until it answers, and only the estimate of it is short.) */
  var CARD_WAIT_FLOOR = 0;
  var CARD_WAIT_UNITS = 255;
  /* Software 3.1 (D228): the askings a limit's worth past the first costs (about 0.95 s on a J3R180, 474 ms an asking), with no larger
   * first step, and the least a second payment in the same tap waits (D229, the keeper's "a person must not hold a card longer than the
   * protection needs": two, about a second, which with the payment's own second keeps a reader that has the PIN to one limit's worth in
   * about two seconds, half the holder's rate). */
  var CARD_WAIT_STEP_31 = 2;
  var CARD_WAIT_SECOND_31 = 2;
  // the longest a till asks anybody to hold a card for, in seconds: a payment that would wait longer is not begun
  var CARD_WAIT_MOST = 40;
  /* and the most answers of "not yet" a payment is asked through: the most the planning lets through (CARD_WAIT_MOST at `cardWaitSeconds`'
   * CARD_SIGN_SECONDS, 50 askings), with room, so that an allowed wait is never cut off by the phone; where this phone worked out a longer
   * wait for the payment (`card.waitSigns`), that, and in time CARD_WAIT_MOST or that wait's seconds, whichever is longer, with room
   * (review of 2809f400: 100 let a till that was not told the limit hold a card for a wait the planning would have refused). */
  var CARD_WAIT_POLLS = 54;
  var CARD_PACE = 'foxy.flashcard.pace';
  // how far the price may move before the card's sats are set again
  var CARD_PACE_DRIFT = 0.02;

  /* What a payment waits under a limit of `limit` sats on one payment, in
   * signatures of work, by the rule of software 1.13 and on. `leaves` is what leaves the
   * card for good (the pieces less the change the card makes for itself: the price
   * and the mint's fee on the pieces, and any part of the change not made by the
   * card), `made` the pieces of change the card is asked to make, `second`
   * that a payment has been signed already in this time in the field with no
   * owner's grant in the tap (`cardPaid`), and `costed` that the card is of
   * software 1.14 or later (`info.costed`), whose change counts for what it cost.
   *
   *     leaves <= limit + limit/32        0  (a limit set in dollars at one moment and a price in
   *                                           dollars at another lands a few sats over)
   *     otherwise              7 + 3 * (ceil(leaves / limit) - 2)      (10 + ... on a card of software 1.17 and on: `over`)
   *
   * less what the change made counts for, never below 0: two for every three pieces
   * (floor(2 * made / 3)) on a card that is `costed`, one for each piece on the card of
   * 1.13. A second payment is at least one limit's worth over, 7, with a limit or
   * without one, and takes the same off.
   * `over`: the signatures for the first limit's worth over the limit, which the card says by its software (`info.waitOver`):
   * 7 from 1.13 to 1.16 (and where it is not given), 10 from 1.17. */
  /* `floor` (2.3, `info.waitFloor`, the card program's "Every payment waits"): the floor's askings, which every payment waits, with the
   * wait over the limit on top of it, less two for every three outputs of change:
   *     max(0, floor + W − floor(2 × made / 3)),   W = 0 within the limit, else over + more × (N − 2),
   * N the limits' worth leaving the card, at least 2 for a `second` payment in the tap with no owner's grant. */
  /* `shape` (the ninth, software 3.1, D228/D229): { second, half }, the card's `info.waitSecond` (the least a second payment waits, `over`
   * where not given, as before) and `info.waitHalf` (the change's credit one asking for every two outputs, where it was two for every three):
   *     max(second if a second payment, max(0, W − credit)),   W = 0 within the limit, else over + more × (N − 2) = 2 × (N − 1) on 3.1:
   * on 3.1 a second payment's least is waited after the change's credit (D231 as amended 2026-11-22, CashuApplet.java's
   * `if (second && waits < WAIT_SECOND_SIGNS)` after the credit; red team M2); a card of 3.0 or 2.3 that says its least takes the
   * credit off it, max(0, max(W, second) − credit), as its software does. */
  function cardWaitSigns(limit, leaves, made, second, costed, over, more, floor, shape) {
    var sh = shape || {};
    if (sh.half || Number(sh.second) > 0) {
      var a1 = Number(over) > 0 ? Math.round(Number(over)) : CARD_WAIT_OVER;
      var s1 = Number(more) > 0 ? Math.round(Number(more)) : CARD_WAIT_MORE;
      var least = Number(sh.second) > 0 ? Math.round(Number(sh.second)) : a1;
      var l1 = Math.round(Number(limit) || 0), n1 = Math.round(Number(leaves) || 0);
      var p1 = Math.max(0, Math.round(Number(made) || 0));
      var credit = sh.half ? Math.floor(p1 / 2) : costed ? Math.floor(2 * p1 / 3) : p1;
      var u1 = !(l1 > 0) || n1 <= l1 + Math.floor(l1 / 32) ? 1 : Math.min(CARD_WAIT_UNITS, Math.ceil(n1 / l1));
      var w1 = (l1 > 0 && u1 > 1) ? a1 + s1 * (u1 - 2) : 0;
      // (3.0 and 2.3, which say a second payment's least, take the change's credit off it as before)
      if (!sh.half) return Math.max(0, (second ? Math.max(w1, least) : w1) - credit);
      return Math.max(second ? least : 0, Math.max(0, w1 - credit));
    }
    var first = Number(over) > 0 ? Math.round(Number(over)) : CARD_WAIT_OVER;
    var step = Number(more) > 0 ? Math.round(Number(more)) : CARD_WAIT_MORE;
    var l = Math.round(Number(limit) || 0), n = Math.round(Number(leaves) || 0);
    var pieces = Math.max(0, Math.round(Number(made) || 0));
    if (Number(floor) > 0) {
      var many = !(l > 0) || n <= l + Math.floor(l / 32) ? 1 : Math.min(CARD_WAIT_UNITS, Math.ceil(n / l));
      if (second && many <= 1) many = 2;
      var past = many <= 1 ? 0 : first + step * (many - 2);
      return Math.max(0, Math.round(Number(floor)) + past - Math.floor(2 * pieces / 3));
    }
    var done = costed ? Math.floor(2 * pieces / 3) : pieces;
    if (!(l > 0)) return second ? Math.max(0, first - done) : 0;
    var units = n <= l + Math.floor(l / 32) ? 1 : Math.min(CARD_WAIT_UNITS, Math.ceil(n / l));
    if (second && units <= 1) units = 2;
    if (units <= 1) return 0;
    return Math.max(0, first + step * (units - 2) - done);
  }
  /* The most limits' worth a payment can be of and still be waited for in no more
   * than CARD_WAIT_MOST seconds (software 1.13 and on), to say what can be taken. It
   * takes nothing off for change, so it is the same whatever the card counts that
   * for (`costed`) and a part of that size is waited for no longer than that. */
  function cardWaitUnitsMost(over, more, floor) {
    var first = Number(over) > 0 ? Math.round(Number(over)) : CARD_WAIT_OVER;
    var step = Number(more) > 0 ? Math.round(Number(more)) : CARD_WAIT_MORE;
    // (2.3: the floor, then `over` for the first limit's worth past it and `more` for each after)
    if (Number(floor) > 0) {
      var u = 1;
      while (u < CARD_WAIT_UNITS && cardWaitSeconds(Math.round(Number(floor)) + first + step * (u - 1)) <= CARD_WAIT_MOST) u += 1;
      return u;
    }
    var units = 2;
    while (units < CARD_WAIT_UNITS && cardWaitSeconds(first + step * (units - 1)) <= CARD_WAIT_MOST) units += 1;
    return units;
  }
  function cardWaitSeconds(signs) { return Math.ceil((Number(signs) || 0) * (CARD_SIGN_SECONDS + 0.06)); }

  /* Whether a payment has been signed in this time in the field (`link.one.paid`,
   * which a sheet of the phone has and nothing else does, and which a card that
   * left and came back empties) with no owner's grant in the tap: the card then
   * makes the next one wait as one over the limit (software 1.13). The holder's
   * own phone, reading its card as the owner (`card.mine`), has given the grant
   * before it signs anything and is not slowed. */
  function cardPaid(link, card) {
    return !!(link && link.one && Number(link.one.paid) > 0) && !(card && card.mine);
  }

  function cardPaceAll() {
    var o = load(CARD_PACE, {});
    return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
  }
  /* The dollars a card's limit was set in, or none (`usd` 0: set in sats, or no limit). */
  function cardPaceNote(cardKey, usd) {
    var all = cardPaceAll();
    var row = all[cardKey] || {};
    var noPin = row.noPinUsd > 0 ? { noPinUsd: row.noPinUsd, noPinAt: row.noPinAt } : null;
    var tx = cardPaceTxOf(row);
    if (usd > 0) all[cardKey] = Object.assign({ usd: Math.round(Number(usd) * 100) / 100, at: Date.now() }, noPin || {}, tx || {});
    else if (noPin || tx) all[cardKey] = Object.assign({}, noPin || {}, tx || {});
    else delete all[cardKey];
    save(CARD_PACE, all);
  }
  /* The same for the no-PIN allowance (software 1.16): the dollars it was set in, kept in the same row beside the limit on one
   * tap's, or none (`usd` 0). */
  function cardPaceNoPinNote(cardKey, usd) {
    var all = cardPaceAll();
    var row = all[cardKey] || {};
    var tap = row.usd > 0 ? { usd: row.usd, at: row.at } : null;
    var tx = cardPaceTxOf(row);
    if (usd > 0) all[cardKey] = Object.assign({}, tap || {}, { noPinUsd: Math.round(Number(usd) * 100) / 100, noPinAt: Date.now() }, tx || {});
    else if (tap || tx) all[cardKey] = Object.assign({}, tap || {}, tx || {});
    else delete all[cardKey];
    save(CARD_PACE, all);
  }
  /* The most one payment may take off a card with no PIN, as this phone's own rule (NO PIN AMOUNT): the card has no such figure,
   * only its allowance over 24 hours, so the phone that set it asks for the PIN above it at a tap it reads (`cardNeedsPin`). Kept
   * in the same row as the dollars of the card's limits, as `noPinTx`: { n, unit, usd } with `n` in `unit` ('usd' cents, or
   * 'sat'), and `usd` the dollars it was typed in where it was typed in dollars for a bitcoin card. None (`n` 0) is no rule. */
  function cardPaceTxOf(row) {
    var t = row && row.noPinTx;
    return (t && Number(t.n) > 0) ? { noPinTx: { n: Math.round(Number(t.n)), unit: t.unit === 'usd' ? 'usd' : 'sat', usd: Number(t.usd) > 0 ? Number(t.usd) : 0 } } : null;
  }
  function cardNoPinTxNote(cardKey, n, unit, usd) {
    if (!cardKey) return;
    var all = cardPaceAll();
    var row = Object.assign({}, all[cardKey] || {});
    delete row.noPinTx;
    var tx = cardPaceTxOf({ noPinTx: { n: n, unit: unit, usd: usd } });
    if (tx) row.noPinTx = tx.noPinTx;
    if (Object.keys(row).length) all[cardKey] = row; else delete all[cardKey];
    save(CARD_PACE, all);
  }
  function cardNoPinTxOf(cardKey) {
    var tx = cardKey ? cardPaceTxOf(cardPaceAll()[cardKey]) : null;
    return tx ? tx.noPinTx : null;
  }
  /* What that figure is in sats at `price` (dollars a bitcoin), or 0 where there is no figure or no price. */
  function cardPaceSats(cardKey, price) {
    var row = cardPaceAll()[cardKey];
    var p = Number(price) || 0;
    if (!row || !(row.usd > 0) || !(p > 0)) return 0;
    // (rounded down: a bitcoin card's figure set in dollars is never more sats than its dollars are worth)
    return Math.max(1, Math.floor(row.usd / p * 100000000));
  }
  function cardPaceNoPinSats(cardKey, price) {
    var row = cardPaceAll()[cardKey];
    var p = Number(price) || 0;
    if (!row || !(row.noPinUsd > 0) || !(p > 0)) return 0;
    return Math.max(1, Math.floor(row.noPinUsd / p * 100000000));
  }

  /* GET_LOG: the card's own account of its taps. Only the card writes it: a
   * spend, in the step that burns the piece, and a spend refused for being
   * over a limit, before it is refused. No command clears it, and its counts
   * only go up. Four counts (taps, sats signed for, spends refused for being
   * over a limit, runs of three such refusals inside ten seconds of the card's
   * clock), then the last eight taps, newest first: when (the clock the card
   * had been told), sats signed for, pieces, refusals, and whether the tap is
   * marked (`tamper`: a third refusal of a run, or one after it, was in it).
   * A tap here is one time in a phone's field. */
  /* `wide`: the quicker card's entries, sixteen bytes: after what was signed
   * for, the pieces and the sats that were PUT ON in the tap. And one flag
   * more: the card was told the time twice in that tap, the second more than
   * two minutes on, which no phone's clock does (`clock`).
   * `told`: the entries of software 1.15, twenty bytes: the sixteen, and then the time
   * the terminal told the card at that tap (`told`, seconds; 0 if it told none), a note
   * the card trusts for nothing. `time` is then the card's own clock, the time in the
   * newest block header it had when the tap began, and there is no flag for a clock
   * moved twice: the clock cannot be moved by a time that is told. From software 1.16 a flag of 8 says a payment in
   * that tap was signed for under the no-PIN allowance, a PIN set and none shown (`noPin`). From 1.22 a flag of 16 says an
   * opening of the card's own change was given up in that tap, its piece never loaded (RESET_CARD's let-go, `letGo`). */
  /* `units` (software 1.23, asked with P1 = 2): the head is twenty bytes, the four counts and then what was signed for in the other unit
   * than the record's, ever (`other`); and a flag of 32 says an entry is of that other unit (`otherUnit`): a tap whose payment or load was
   * of both units is two entries, each of one. `recordUnit`, where given ('sat' or 'usd'), names each entry's unit (`unit`). */
  function cardLogOf(hex, wide, told, units, recordUnit) {
    var h = String(hex || '').toLowerCase();
    var each = told ? 40 : wide ? 32 : 24;
    var head = units ? 40 : 32;
    if (!/^[0-9a-f]*$/.test(h) || h.length < head || (h.length - head) % each !== 0 || h.length > head + 8 * each) throw new Error('The card\u2019s log could not be read.');
    var ru = recordUnit === 'usd' ? 'usd' : 'sat', ou = ru === 'usd' ? 'sat' : 'usd';
    var taps = [];
    for (var at = head; at < h.length; at += each) {
      var flags = parseInt(h.substr(at + 20, 2), 16);
      taps.push({ time: cardU32(h, at / 2), sats: cardU32(h, at / 2 + 4), pieces: parseInt(h.substr(at + 16, 2), 16),
                  refused: parseInt(h.substr(at + 18, 2), 16), tamper: (flags & 1) === 1,
                  // a payment in that tap was over the card's limit on one payment, and was waited for
                  waited: (flags & 2) === 2, clock: !told && (flags & 4) === 4,
                  // a payment in that tap was signed for under the no-PIN allowance (software 1.16 and on: a PIN set and none shown; a card with no PIN marks nothing)
                  noPin: !!told && (flags & 8) === 8,
                  // an opening of the card's own change given up in that tap (software 1.22; no card before it sets the bit)
                  letGo: !!told && (flags & 16) === 16,
                  loads: (wide || told) ? parseInt(h.substr(at + 22, 2), 16) : 0, loaded: (wide || told) ? cardU32(h, at / 2 + 12) : 0,
                  told: told ? cardU32(h, at / 2 + 16) : 0,
                  // (1.23: the entry is of the other unit than the record's; its figures are in that unit)
                  otherUnit: !!units && (flags & 32) === 32, unit: (!!units && (flags & 32) === 32) ? ou : ru });
    }
    var out = /** @type {any} */ ({ taps: cardU32(h, 0), sats: cardU32(h, 4), refused: cardU32(h, 8), tampers: cardU32(h, 12), last: taps });
    // (1.23: the record's unit's count is `sats`, the other's `other`, each in its own unit)
    if (units) { out.other = cardU32(h, 16); out.otherUnit = ou; }
    return out;
  }

  /* What this phone saw in a card's log when it last read it: the four counts,
   * by the card's key. The next reading says what has been added since
   * (`since`), which no terminal can have hidden: the ring holds eight taps and
   * could be pushed round, but the counts count them all. */
  var CARD_LOG_SEEN = 'foxy.flashcard.logseen';
  function cardLogSeen() {
    var o = load(CARD_LOG_SEEN, {});
    return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
  }

  /* The log read from a card this phone owns (the owner's grant opens it with
   * no PIN), put on `card.log` with what is new since this phone last looked.
   * A card whose software keeps no log is left without one. Never fails the
   * reading it is part of. */
  function cardLogRead(t, card) {
    if (!card || card.mine !== true || !(card.info && card.info.tapKnown)) return Promise.resolve(card);
    // (1.23: P1 = 2, with the other unit's count and each entry's unit)
    var u23 = cardIs123(card), ru = (card.record && card.record.unit) || 'sat';
    return t.ask(cardCommand(CARD_INS.log, u23 ? 2 : 0, '', 0)).then(function (r) {
      if (r.sw !== '9000') return card;
      var log;
      try { log = /** @type {any} */ (cardLogOf(r.data, !!card.info.quick, !!card.info.headers, u23, ru)); } catch (e) { return card; }
      var all = cardLogSeen();
      var was = all[card.key];
      // counts that are behind what was seen are another card's software (it was put on anew): no "since" from those
      var known = !!(was && log.taps >= was.taps && log.sats >= was.sats && log.refused >= was.refused && log.tampers >= was.tampers);
      log.since = known ? { taps: log.taps - was.taps, sats: log.sats - was.sats, refused: log.refused - was.refused,
                            tampers: log.tampers - was.tampers, at: Number(was.at) || 0 } : null;
      all[card.key] = { taps: log.taps, sats: log.sats, refused: log.refused, tampers: log.tampers, at: Date.now() };
      try { save(CARD_LOG_SEEN, all); } catch (e2) {}
      /* The card's own counts are plain numbers in what it holds (its `sats` are cents on a dollar card: the card keeps no unit
       * of its own beyond its record's byte), so the log says which, for the screen that reads it. */
      log.unit = (card.record && card.record.unit) || 'sat';
      card.log = log;
      return cardReceiptsRead(t, card);
    }, function () { return card; });
  }

  /* ---- receipts ---------------------------------------------------------------
   *
   * For every payment it signs, the quicker card keeps a receipt: when (its
   * clock), what the pieces were worth, SHA-256 of the message it signed, and
   * the first output of the swap the money went into. It gives them to its
   * owner's phone and to nobody else, sixteen back at the most.
   *
   * The message names every output of the one swap the mint took the
   * signature for, and an output is made from its receiver's seed. Nobody can
   * tell whose an output is by looking at it; anybody who is later shown a
   * wallet's seed can make that wallet's outputs again and find this one
   * among them. So a receipt is what a holder has to show for a payment they
   * did not mean to make: it does not name who took it, and it lets a wallet
   * be proved to be the one, or not to be.
   *
   * The card's ring is short, so this phone keeps what it reads (CARD_RECEIPTS,
   * by the card's key and the payment's number), for as long as it is asked to. */
  var CARD_RECEIPTS = 'foxy.flashcard.receipts';
  var CARD_RECEIPTS_KEPT = 200;

  function cardReceiptsAll() {
    var o = load(CARD_RECEIPTS, {});
    return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
  }

  /* GET_LOG, P1 = 1: the count (4), then receipts, newest first. Of 73 bytes: the card's clock,
   * the sats, the hash and the output. From software 1.15 (`told`), 77: the card's clock (the
   * time in its newest block header), then the time the terminal told it at that tap (0 if it
   * told none; a note the card trusts for nothing), then the rest as before. */
  /* `units` (software 1.23, asked with P1 = 3): each receipt is one byte longer, its payment's unit after it, relative to the record's
   * (80 the record's, A0 the other, 00 none: a receipt from before the card's book); `recordUnit` names it (`unit`, '' for none). */
  function cardReceiptsOf(hex, told, units, recordUnit) {
    var h = String(hex || '').toLowerCase();
    var each = (told ? 154 : 146) + (units ? 2 : 0), after = told ? 8 : 0;
    var ru = recordUnit === 'usd' ? 'usd' : 'sat', ou = ru === 'usd' ? 'sat' : 'usd';
    if (!/^[0-9a-f]*$/.test(h) || h.length < 8 || (h.length - 8) % each !== 0 || h.length > 8 + 3 * each) throw new Error('The card\u2019s receipts could not be read.');
    var list = [];
    for (var at = 8; at < h.length; at += each) {
      // `told` is there only for a card that keeps one (1.15 and on), even if it is 0: a receipt of 73 bytes has no such field
      var x = /** @type {any} */ ({ time: cardU32(h, at / 2), told: told ? cardU32(h, at / 2 + 4) : undefined, sats: cardU32(h, at / 2 + 4 + after / 2),
                  hash: h.substr(at + 16 + after, 64), out: h.substr(at + 80 + after, 66) });
      if (units) { var ub = parseInt(h.substr(at + each - 2, 2), 16); x.unit = ub === 0x80 ? ru : ub === 0xa0 ? ou : ''; }
      list.push(x);
    }
    return { count: cardU32(h, 0), list: list };
  }

  /* Read what this phone has not got yet of its own card's receipts. One
   * command where nothing is new. A card that will not give them (an older
   * one, or not this phone's) is left as it is. */
  function cardReceiptsRead(t, card) {
    if (!card || card.mine !== true || !(card.info && card.info.quick)) return Promise.resolve(card);
    var all = cardReceiptsAll();
    var mine = all[card.key];
    // counts that are behind what was kept are another card's software, put on anew: what was kept is of the card before it
    var have = (mine && Array.isArray(mine.list)) ? mine.list.slice() : [];
    var fresh = [];
    // (1.23: P1 = 3, each receipt with its unit)
    var u23 = cardIs123(card), ru = (card.record && card.record.unit) || 'sat';
    var page = function (back, count) {
      return t.ask(cardCommand(CARD_INS.log, u23 ? 3 : 1, '', 0, back)).then(function (r) {
        if (r.sw !== '9000') return null;
        var got = cardReceiptsOf(r.data, !!card.info.headers, u23, ru);
        if (mine && got.count < Number(mine.count)) have = [];
        var known = (mine && got.count >= Number(mine.count)) ? Number(mine.count) : 0;
        got.list.forEach(function (x, k) {
          var n = got.count - back - k;
          if (n > known) fresh.push(Object.assign({ n: n, time: x.time, told: x.told, sats: x.sats, hash: x.hash, out: x.out }, x.unit !== undefined ? { unit: x.unit } : {}));
        });
        // more that are new and still on the card (it holds sixteen)
        var wanted = Math.min(16, got.count - known);
        if (got.list.length === 3 && back + 3 < wanted) return page(back + 3, got.count);
        return got.count;
      });
    };
    return page(0, 0).then(function (count) {
      if (count === null) return card;
      var list = have.concat(fresh.sort(function (a, b) { return a.n - b.n; })).slice(-CARD_RECEIPTS_KEPT);
      if (fresh.length || !mine || Number(mine.count) !== count) {
        all[card.key] = { count: count, list: list, at: Date.now() };
        try { save(CARD_RECEIPTS, all); } catch (e) {}
      }
      // what each receipt was worth is in the card's unit (`sats` is cents on a dollar card), which this says
      card.receipts = { count: count, list: list, fresh: fresh.length, unit: (card.record && card.record.unit) || 'sat' };
      return card;
    }, function () { return card; });
  }

  /* One slot, as GET_PROOF gives it: status, keyset, amount, nonce, C, date. */
  function cardSlotOf(hex) {
    var h = String(hex || '').toLowerCase();
    if (!cardHexOk(h, CARD_SLOT_BYTES)) throw new Error('A place on the card could not be read.');
    var status = parseInt(h.substr(0, 2), 16);
    return { state: status === 1 ? 'unspent' : status === 2 ? 'spent' : 'empty',
             keyset: h.substr(2, 16), amount: cardU32(h, 9), nonce: h.substr(26, 64), C: h.substr(90, 66), date: cardU32(h, 78) };
  }

  /* How many places a card has: what it says, on a card that has more than
   * sixty-four (`wide`), and sixty-four on every card before it. */
  function cardPlaces(info) {
    var n = Number(info && info.slots) || 0;
    return (info && info.wide && n > 0 && n <= 128) ? n : 64;
  }

  /* One page of GET_PIECES: the first place it does not cover (the number of
   * places when there is nothing more to ask for), then an entry for each place
   * that is not empty, in order. An entry is a tag, and for an unspent place the
   * 81 bytes of its piece (what GET_PROOF gives after its status byte). The tag
   * of a card of sixty-four places is (state << 6) | place, with state 1 for
   * unspent and 2 for spent; of a card with more (`info.wide`), the place, and
   * 0x80 where it is spent. A place in the range with no entry is
   * empty. Answers { next, slots: [slot as cardSlotOf gives it, with `i`] }; a spent place is
   * { state: 'spent', i } and nothing else, because the card sends nothing more of
   * it and nothing here reads it. Throws where the page is not a whole page that
   * moves on from `from`. */
  function cardPageOf(hex, from, info) {
    var h = String(hex || '').toLowerCase();
    var bad = function () { return new Error('A place on the card could not be read.'); };
    if (!/^[0-9a-f]+$/.test(h) || h.length % 2 || h.length < 2 || h.length > 510) throw bad();
    var wide = !!(info && info.wide), end = cardPlaces(info);
    var next = parseInt(h.substr(0, 2), 16);
    if (!(next > from && next <= end)) throw bad();
    var at = 2, last = from - 1, slots = [];
    while (at < h.length) {
      var tag = parseInt(h.substr(at, 2), 16);
      var state = wide ? ((tag & 128) ? 2 : 1) : tag >> 6, place = wide ? (tag & 127) : (tag & 63);
      at += 2;
      if ((state !== 1 && state !== 2) || place <= last || place < from || place >= next) throw bad();
      last = place;
      if (state === 2) { slots.push({ state: 'spent', i: place }); continue; }
      if (at + CARD_PIECE_BYTES * 2 > h.length) throw bad();
      var slot = /** @type {any} */ (cardSlotOf('01' + h.substr(at, CARD_PIECE_BYTES * 2)));
      slot.i = place;
      slots.push(slot);
      at += CARD_PIECE_BYTES * 2;
    }
    return { next: next, slots: slots };
  }

  /* One page of the brief listing (GET_PIECES, P2 = 1): as `cardPageOf`, but an
   * unspent place is sixteen bytes: keyset, amount, date. */
  function cardBriefOf(hex, from) {
    var h = String(hex || '').toLowerCase();
    var bad = function () { return new Error('A place on the card could not be read.'); };
    if (!/^[0-9a-f]+$/.test(h) || h.length % 2 || h.length < 2 || h.length > 510) throw bad();
    var next = parseInt(h.substr(0, 2), 16);
    if (!(next > from && next <= 64)) throw bad();
    var at = 2, last = from - 1, slots = [];
    while (at < h.length) {
      var tag = parseInt(h.substr(at, 2), 16);
      var state = tag >> 6, place = tag & 63;
      at += 2;
      if ((state !== 1 && state !== 2) || place <= last || place < from || place >= next) throw bad();
      last = place;
      if (state === 2) { slots.push({ state: 'spent', i: place }); continue; }
      if (at + 32 > h.length) throw bad();
      slots.push({ state: 'unspent', i: place, bare: true, keyset: h.substr(at, 16), amount: cardU32(h, (at + 16) / 2),
                   nonce: '', C: '', date: cardU32(h, (at + 24) / 2) });
      at += 32;
    }
    return { next: next, slots: slots };
  }

  /* One page of a wide card's short listing (GET_PIECES, P2 = 3): the first
   * place it does not cover, then an entry for each UNSPENT place, in order:
   * the place, with 0x80 where its keyset (8) and date (4) follow (they do in
   * the first entry of every page, and wherever they are not the last entry's);
   * then the power of two it is worth, or 0xFF and the amount (4). A card of
   * a hundred pieces is one page, where the brief listing was eight. Spent
   * places are not in it: GET_INFO counts them. Answers as `cardBriefOf`. */
  function cardShortOf(hex, from, end) {
    var h = String(hex || '').toLowerCase();
    var bad = function () { return new Error('A place on the card could not be read.'); };
    if (!/^[0-9a-f]+$/.test(h) || h.length % 2 || h.length < 2 || h.length > 510) throw bad();
    var next = parseInt(h.substr(0, 2), 16);
    if (!(next > from && next <= end)) throw bad();
    var at = 2, last = from - 1, slots = [], keyset = '', date = 0, named = false;
    while (at < h.length) {
      var tag = parseInt(h.substr(at, 2), 16);
      var place = tag & 127;
      at += 2;
      if (place <= last || place < from || place >= next) throw bad();
      last = place;
      if (tag & 128) {
        if (at + 24 > h.length) throw bad();
        keyset = h.substr(at, 16);
        date = cardU32(h, (at + 16) / 2);
        named = true;
        at += 24;
      } else if (!named) {
        throw bad();
      }
      if (at + 2 > h.length) throw bad();
      var size = parseInt(h.substr(at, 2), 16), amount = 0;
      at += 2;
      if (size === 255) {
        if (at + 8 > h.length) throw bad();
        amount = cardU32(h, at / 2);
        at += 8;
      } else if (size <= 31) {
        amount = Math.pow(2, size);
      }
      if (!(amount > 0)) throw bad();
      slots.push({ state: 'unspent', i: place, bare: true, keyset: keyset, amount: amount, nonce: '', C: '', date: date });
    }
    return { next: next, slots: slots };
  }

  /* The places a till has chosen from the brief listing, made whole: asked
   * for by name, three to a command, and each held to what the listing said
   * of it (unspent still, and the same keyset, amount and date) before its
   * nonce and its C are believed. `picked` are the pieces as `cardUsable`
   * made them, and are filled in where they stand. */
  /* (2.3: and the keys of each date among them learnt from the card first where this phone does not know them, `cardKeysFor`; a piece
   * chosen with no secret for want of them, `keyless`, is given its secret then. A date the card would not give the keys of is refused
   * here, before the PIN and before anything is spent.) */
  function cardFill(t, card, picked, w) {
    var list = (picked || []).filter(function (p) { return !!p; });
    var bare = list.filter(function (p) { return p.bare; });
    var keyless = list.filter(function (p) { return p.keyless; });
    // (the secret this phone holds for the card is loaded either way, so that the payment's BEGIN is held to it, `cardKeysHeard`)
    if (!bare.length && !keyless.length) return cardSecretsLoad(card.key).then(function () {});
    var walk = cardKeysFor(t, card, list.map(function (p) { return { i: p.slot, date: p.date }; })).then(function () {
      keyless.forEach(function (p) {
        try { p.secret = cardSecretOf(card, p.nonce, p.date); } catch (e) {
          throw cardError('refused', 'The card did not give the keys of its pieces, so nothing was asked of it.', { sw: '' });
        }
        delete p.keyless;
      });
    });
    for (var at = 0; at < bare.length; at += 3) {
      (function (some) {
        walk = walk.then(function () {
          return t.want(cardCommand(CARD_INS.pieces, 0, some.map(function (p) { return cardByte(p.slot); }).join(''), 0, 2), 'to show the pieces chosen');
        }).then(function (d) {
          if (!cardHexOk(d, some.length * CARD_SLOT_BYTES)) throw cardError('refused', 'The card did not show the pieces chosen.', { sw: '' });
          some.forEach(function (p, k) {
            var slot = cardSlotOf(d.substr(k * CARD_SLOT_BYTES * 2, CARD_SLOT_BYTES * 2));
            // (a card of 1.23 that holds both units: the keyset among the mint's of the unit its table names)
            var tu = (card.table && cardBoth(card.whole || card)) ? (card.table.of[slot.keyset] || 'none') : undefined;
            if (slot.state !== 'unspent' || slot.amount !== satsOf(p.amount) || (Number(slot.date) || 0) !== (Number(p.date) || 0)
                || cardFullId(w, slot.keyset, tu) !== String(p.id).toLowerCase()) {
              throw cardError('refused', 'The card\u2019s pieces are not what it said they were.', { sw: '' });
            }
            var whole;
            try { whole = cardProofOf(slot, card, p.id); } catch (e) {
              throw cardError('refused', 'The card did not give the keys of its pieces, so nothing was asked of it.', { sw: '' });
            }
            p.secret = whole.secret;
            p.C = whole.C;
            delete p.bare;
            cardPlacesNote(t, card.key, [Object.assign({}, slot, { i: p.slot })]);
          });
        });
      })(bare.slice(at, at + 3));
    }
    return walk;
  }

  /* Before pieces are written (2.3, keys per load): the card's keys for each date among the rows to write (GROUP_KEYS, under the PIN given
   * in this tap or the owner's grant), held to the keys the rows' pieces are locked to. Each row is answered (by id) unless every one of
   * its pieces is of a date whose keys the card said in this tap, checked against its own key (P + t·G), and that are the piece's:
   *   'changed': the card said other keys (a card reset, or given a new owner, since the row was made has a new secret, and could never
   *   sign for its pieces);
   *   'unsaid': the card did not say them in this tap (refused, cut short, an answer that is not its keys). Never taken for keys that
   *   match: the row is not written, and waits for a tap in which the card says them.
   * Keys that are not the ones this phone's secret for the card gives end the tap (`cardKeysHeard`, `keys-changed`), as a card that
   * leaves does: nothing is written. What the card answers is learnt for the session (`cardKeysLearn`). The card's own change (`blind`)
   * is of its own making and is not asked about. A tap with neither the PIN nor the grant asks nothing (the card loads nothing in it). */
  function cardWriteKeys(t, card, rows) {
    var out = /** @type {Object<string, string>} */ ({});
    if (!(card.pinGiven || card.granted)) return Promise.resolve(out);
    var dates = {}, partsOf = {}, said = /** @type {Object<string, {key: string, refund: string}>} */ ({});
    rows.forEach(function (row) {
      if (!row || row.blind) return;
      var list = [];
      try { list = ((FoxyWallet.tokenInfo(row.token) || {}).proofs || []).map(function (pr) { return cardSecretParts(pr.secret); }); } catch (e) { list = []; }
      partsOf[row.id] = list;
      list.forEach(function (parts) { if (parts) dates[(Number(parts.date) || 0) >>> 0] = true; });
    });
    var R0 = String((card.record && card.record.refundKey) || '').toLowerCase();
    var holder = cardHolderOf(card.key, R0);
    return cardSecretsLoad(card.key).then(function () {
      /* The holder's phone writes only with c it trusts: one found out of date, not held to the card, or not read from the keychain is
       * held to the card in this tap where the grant is given (a read of c, `cardSecretCheck`), and otherwise nothing is written. */
      if (!holder || cardSecretTrusted(card.key) || !card.granted) return null;
      delete cardSecretsChecked[card.key];
      return cardSecretCheck(t, card);
    }).then(function () {
      if (holder && !cardSecretTrusted(card.key)) {
        Object.keys(partsOf).forEach(function (id) { out[id] = 'unchecked'; });
        if (Object.keys(out).length) console.warn('[foxy] card: this phone does not trust the secret it holds for the card now; nothing owed to it is written');
        return null;
      }
      return Object.keys(dates).reduce(function (chain, d) {
        return chain.then(function () {
          return cardGroupKeys(t, card, Number(d)).then(function (k) { said[d] = k; }, function (e) {
            if (e && (e.card === 'gone' || e.card === 'keys-changed')) throw e;
            console.log('[foxy] card: it did not give its keys for a date before a write (' + ((e && e.sw) || (e && e.card) || 'no answer') + '); its rows are not written');
          });
        });
      }, Promise.resolve());
    }).then(function () {
      if (holder && !cardSecretTrusted(card.key)) return out;
      Object.keys(partsOf).forEach(function (id) {
        var why = '';
        partsOf[id].forEach(function (parts) {
          // (a piece that is not a card's at all is refused with its row by `cardPiecesOf`, below)
          if (why === 'unsaid' || !parts) return;
          var seen = said[String((Number(parts.date) || 0) >>> 0)];
          if (!seen) { why = 'unsaid'; return; }
          if (!(parts.key === seen.key && (parts.date ? parts.refundKey === seen.refund : !parts.refundKey))) why = 'changed';
        });
        if (why) out[id] = why;
      });
      var n = Object.keys(out).length;
      if (n) console.warn('[foxy] card: ' + n + ' row(s) owed to it are not written: the card did not say keys in this tap that are theirs');
      return out;
    });
  }

  /* The 81 bytes LOAD_PROOF takes for a piece. */
  function cardPieceBytes(piece) {
    var u32 = function (n) { return ('00000000' + (Number(n) >>> 0).toString(16)).slice(-8); };
    var hex = String(piece.keyset) + u32(piece.amount) + String(piece.nonce) + String(piece.C) + u32(piece.date || 0);
    if (!cardHexOk(hex, CARD_PIECE_BYTES)) throw new Error('That piece does not fit a card.');
    return hex;
  }

  /* The mint's proof for a piece (NUT-12) as a card of software 1.20 keeps it: e, s and the blinding factor r, 32 bytes each, as hex.
   * Null unless all three are there and well formed: a piece with a part of a proof is a piece with none, and is written plain. Not
   * all zeros either: a card refuses 96 zero bytes (6A80), which are what "no proof" is kept as. A part a few characters short (a
   * number written without its leading zeros) is padded back to 32 bytes. */
  function cardDleqOf(d) {
    if (!d || typeof d !== 'object') return null;
    var whole = function (v) {
      var h = String(v === undefined || v === null ? '' : v).toLowerCase();
      return /^[0-9a-f]{1,64}$/.test(h) ? ('0000000000000000000000000000000000000000000000000000000000000000' + h).slice(-64) : '';
    };
    var e = whole(d.e), s = whole(d.s), r = whole(d.r);
    if (!e || !s || !r || /^0+$/.test(e + s + r)) return null;
    return { e: e, s: s, r: r };
  }

  /* ---- which of the mint's keysets a piece is of ------------------------------
   *
   * A place on the card has eight bytes for it. A mint's older keysets are
   * named by exactly eight (sixteen hex, starting 00). Its newer ones are
   * named by thirty-three (starting 01), and NUT-02 gives those a short form
   * for exactly this: the first eight bytes, which mean something only beside
   * that mint's own list of keysets. So the card holds the short form, and the
   * phone, which has the list, turns it back into the whole name before a
   * mint is shown the piece.
   *
   * It turns back only when exactly one of the mint's keysets begins that
   * way. None, and the piece is of some other mint's keys; two, and the mint
   * has made the short form mean two things, and a piece that could be of
   * either is not guessed at. */
  function cardShortId(id) {
    var h = String(id || '').toLowerCase();
    if (/^[0-9a-f]{16}$/.test(h)) return h;
    if (/^01[0-9a-f]{64}$/.test(h)) return h.slice(0, 16);
    return '';
  }

  /* `unit` (a card of 1.23 that holds both units, whose table names each keyset's): only among the mint's keysets of that unit, so that a
   * piece the table says is cents is never taken for one of the mint's sats keysets, and the other way round. */
  function cardFullId(w, short, unit) {
    var want = String(short || '').toLowerCase();
    if (!/^[0-9a-f]{16}$/.test(want)) return '';
    var u = unit ? (unitOf(unit) || String(unit)) : '';
    var at = u ? mintOf(w) : '', sets = u ? keysetsOf(at, w) : null;
    var found = keysetIdsFor(w).map(function (id) { return String(id).toLowerCase(); })
      .filter(function (id) { return cardShortId(id) === want && (!u || keysetUnit(at, id, w, sets) === u); });
    return found.length === 1 ? found[0] : '';
  }

  /* The ecash a slot is: the proof a mint would be shown, without its witness.
   * `id` is the keyset's whole name where the caller has a mint to ask
   * (`cardFullId`); without it, the eight bytes as the card holds them. */
  /* (its secret under the card's keys for the piece's date, `cardSecretOf`: throws `keys-unknown` where this phone does not know them) */
  function cardProofOf(slot, card, id) {
    return { id: id || slot.keyset, amount: slot.amount, C: slot.C, secret: cardSecretOf(card, slot.nonce, slot.date) };
  }

  /* ---- talking to a card ----------------------------------------------------
   *
   * A card is spoken to in commands (APDUs), each answered with data and a
   * two-byte status word. The page builds the commands and reads the answers;
   * what carries them is a `link`, an object with `send(hex)` that resolves
   * with the answer as hex and rejects when the card has gone. On a phone the
   * link is the bridge to iOS's NFC session (Foxy/Flashcard). In the tests it
   * is a model of the card (tests/flashcard-card.js), which is held to the
   * applet's own answers. So the same code that pays on a phone is what the
   * tests run. */
  /* The applet's own name, whole: F0, "CASHUCARD" and 01 (NUT-CCP "Selecting the card"). Chosen by the whole name and not by
   * its package's ten bytes, which also begin the names of the card's opener and its tag, and which is what the phone will carry
   * (Foxy/Flashcard/CardGate.swift). */
  var CARD_AID = 'f043415348554341524401';
  var CARD_INS = { info: '01', key: '10', balance: '11', proof: '13', slots: '14', auth: '15', card: '16', pieces: '17', log: '18', getChange: '19',
                   /* 1a is GET_DLEQ (1.20 and on): the mint's proof kept with an unspent piece, for one place or two. */
                   dleq: '1a',
                   /* 1d is GROUP_KEYS (2.3): the keys of one date's pieces, under the PIN or the owner's grant (`cardGroupKeys`) */
                   groupKeys: '1d',
                   /* 1c is CERT_READ (2.3): the certificate an issuer sealed on the card, read where the check is on (`cardCertCheck`) */
                   certRead: '1c',
                   begin: '22', outputs: '23', signAll: '24', again: '25', change: '26', loadChange: '27', load: '30', clear: '31', setCard: '32', setLimit: '34',
                   /* 38 is KEYSET_KEYS (2.3): a keyset's keys taught under the PIN (`cardTeachKeys`), and the key an opening of the card's own
                    * change is bound to shown to be one of them before it goes on (`cardLoadChange`) */
                   keysetKeys: '38',
                   /* 33 is SET_LIMIT's PIN form: from 1.21 the holder's numbers on a card with no owner (`cardPinLimits`) */
                   setLimitPin: '33',
                   /* 35 was SET_TIME, a time under a signature, for cards of software 1.14 and before, and is gone (a card answers 6d00).
                    * The card's clock is the newest Bitcoin block header it has been shown (36), and the phone's own time is a note it is told (37). */
                   header: '36', tell: '37',
                   verify: '40', setPin: '41', changePin: '42', setOwner: '43', nonce: '44', allowLoad: '45',
                   /* 50 is LOCK_CARD, which this phone never sends (a lock is for ever, and the owner's key cannot be asked to sign for it).
                    * 51 is RESET (1.17 and on): the owner's proof over "CashuCard/reset" and P2 = CARD_RESET_CONFIRM. */
                   reset: '51',
                   /* 53 is REFRESH (2.3): the owner's word that a block header is the time, at each owner's visit (`cardRefresh`) */
                   refresh: '53' };
  var CARD_RESET_CONFIRM = 0xad;

  function cardByte(n) { return ('0' + (Number(n) & 255).toString(16)).slice(-2); }

  /* One command, as hex: class B0, the instruction, two parameters, the data
   * (with its length before it) and the length expected back. */
  function cardCommand(ins, p1, data, le, p2) {
    var body = String(data || '');
    return 'b0' + ins + cardByte(p1 || 0) + cardByte(p2 || 0) + (body ? cardByte(body.length / 2) + body : '') + (le === undefined ? '' : cardByte(le));
  }

  /* What went wrong, in a shape the screens can tell apart: `card` names it. */
  function cardError(kind, message, extra) {
    var e = /** @type {any} */ (new Error(message));
    e.card = kind;
    if (extra) Object.keys(extra).forEach(function (k) { e[k] = extra[k]; });
    return e;
  }

  /* Room for everything a tap that can make a card sign writes, and for the
   * swap after it, asked before the card is asked for anything: null, or the
   * refusal (`storage-full`, `unsent`: the card was asked nothing). A card that
   * has signed marks its pieces spent and will not sign for them again, so a
   * refused write after its signature (foxy.flashcard.taken, which holds the
   * signed pieces until the swap) leaves the money waiting for the refund date:
   * seen on a phone whose store had filled, a withdrawal of 57 pieces. The
   * room is `STORE_ROOM.card`, the tap's own writes and a swap's on top. */
  function cardRoom() {
    try { roomFor('card'); return null; }
    catch (e) { return cardFull(e); }
  }
  function cardFull(e) {
    return cardError('storage-full', String((e && e.message) || storeFullUnsent()).replace('your money has not moved', 'the card was asked for nothing'),
      { unsent: true, storageFull: true });
  }


  /* What the sheet ends saying when the card wants its PIN for a payment (`pin-needed` with no PIN given): it is not an error, and the
   * sheet is not red. The person is asked for the PIN and the card is tapped again. */
  var CARD_PIN_SHEET = 'Enter the card\u2019s PIN';

  /* A status word that is not 9000, as the person should hear it. */
  function cardRefused(sw, doing) {
    var w = String(sw || '').toLowerCase();
    if (/^63c[0-9a-f]$/.test(w)) {
      var left = parseInt(w.slice(3), 16);
      return cardError('wrong-pin', 'Wrong PIN. ' + left + (left === 1 ? ' try' : ' tries') + ' left.', { tries: left });
    }
    if (w === '6983') return cardError('blocked', 'This card is blocked: its PIN was typed wrong too many times.', { tries: 0 });
    if (w === '6984') return cardError('no-pin', 'This card has no PIN yet.');
    if (w === '6982') return cardError('pin-needed', 'Card needs PIN entered.');
    // (1.25: the no-PIN total for this window is used up; with the PIN the same payment goes)
    if (w === '6a9e') return cardError('pin-needed', 'Limit reached, enter PIN.', { sw: w, limitReached: true });
    if (w === '6a8f') return cardError('limit', 'This payment is over what the card can spend in a day.');
    if (w === '6a95') return cardError('tap-limit', 'This payment is over what the card can spend in one tap.');
    if (w === '6a90') return cardError('no-owner', 'This card has no owner, so it cannot be loaded, and its PIN and its limit cannot be changed.');
    if (w === '6a91') return cardError('not-owner', 'This phone does not hold the seed phrase this card was set up with, so it cannot change the card’s PIN or limit.');
    if (w === '6a92') return cardError('no-time', 'The card has not been told the time.');
    if (w === '6a93') return cardError('wrong-signer', 'That card keeps its time by another signer than this Foxy.');
    if (w === '6a84') return cardError('full', 'The card has no room for more.');
    if (w === '6986') return cardError('locked', 'This card is locked: nothing more can be written to it.');
    if (w === '6a8c') return cardError('no-record', 'This card has not been set up.');
    if (w === '6a8d') return cardError('in-use', 'That cannot change while the card still holds money.');
    if (w === '6a8e') return cardError('no-refund-key', 'This card was set up as cash and cannot hold a piece that can be taken back.');
    if (w === '6a94') return cardError('on-card', 'That piece is on the card already.');
    if (w === '6a96') return cardError('too-many', 'That is more pieces than the card signs for at once.');
    // 1.21: a card with no PIN takes nothing and pays nothing; and a held tap let go before it was through
    if (w === '6a97') return cardError('pin-first', 'This card has no PIN yet. It is given one when it is set up.');
    if (w === '6a98') return cardError('keep-holding', 'The card was not held long enough. Hold it to the phone and try again.');
    /* 1.23, a card of dollars and sats: a payment in sats where the card has a limit and no rate to weigh it at; a payment of both
     * currencies at once; money of the currency the card holds that keyset as the other of; a table with no room; and a new currency
     * that only the card's owner may start. Nothing is taken or written for any of them. */
    // (2.3: a payment in the card's other unit, weighed at a rate the card does not have; either unit can be the other)
    if (w === '6a99') return cardError('no-rate', 'This card can’t pay in that currency until its owner’s phone sets its price again.');
    if (w === '6a9a') return cardError('two-units', 'The card was asked to pay from both currencies at once. Nothing was taken.');
    if (w === '6a9b') return cardError('unit-taken', 'That money is the other currency on this card. Nothing was put on it.');
    if (w === '6a9c') return cardError('table-full', 'This card has no room for another kind of money until its owner’s phone clears it.');
    if (w === '6a9d') return cardError('owner-unit', 'Only the card’s owner can add a new currency to it.');
    return cardError('refused', 'The card refused ' + (doing || 'that') + ' (' + w + ').', { sw: w });
  }

  /* Ask the card one thing. `ask` answers { data, sw } whatever the status;
   * `want` answers the data and throws anything but 9000 as what it means. */
  function cardTalk(link) {
    /* When the card first answered in this sheet and when it last did, on the link: a write's log line says the time the card was
     * held for, from the one to the other (`cardWrite`). */
    var heard = function () {
      try { var now = Date.now(); if (!link.firstAnswerAt) link.firstAnswerAt = now; link.lastAnswerAt = now; } catch (e) {}
    };
    function ask(apdu) {
      return Promise.resolve().then(function () { return link.send(apdu); }).then(function (hex) {
        heard();
        var h = String(hex || '').toLowerCase();
        if (h.length < 4 || h.length % 2 || /[^0-9a-f]/.test(h)) throw cardError('gone', 'Card taken away too soon.');
        return { data: h.slice(0, -4), sw: h.slice(-4) };
      }, function (e) {
        throw (e && e.card) ? e : cardError('gone', 'Card taken away too soon.');
      });
    }
    /* Several commands at once, where the link can (`link.sendMany`): resolves [{ data, sw }] in order, the last the first that
     * was not 9000, with `lost` on the list where the card left part way; null where the link cannot, and the caller sends them
     * one at a time. Rejects as `ask` does when the card is gone before any answer. */
    function many(apdus) {
      if (!link || typeof link.sendMany !== 'function') return Promise.resolve(null);
      return Promise.resolve().then(function () { return link.sendMany(apdus); }).then(function (got) {
        heard();
        var out = /** @type {any} */ ((got && got.answers || []).map(function (hex) {
          var h = String(hex || '').toLowerCase();
          if (h.length < 4 || h.length % 2 || /[^0-9a-f]/.test(h)) throw cardError('gone', 'Card taken away too soon.');
          return { data: h.slice(0, -4), sw: h.slice(-4) };
        }));
        out.lost = !!(got && got.lost);
        return out;
      }, function (e) {
        if (e && e.unsupported) return null;
        throw (e && e.card) ? e : cardError('gone', 'Card taken away too soon.');
      });
    }
    return {
      link: link,
      ask: ask,
      many: many,
      // the PIN given in this tap (`cardVerify`): what wants it, teaching the card its keysets, may be asked
      pinShown: false,
      // whether the link can be handed several commands at once (a phone that answered it cannot is not asked again)
      canMany: function () { return !!(link && typeof link.sendMany === 'function' && !link.noMany); },
      want: function (apdu, doing) {
        return ask(apdu).then(function (r) {
          if (r.sw !== '9000') throw cardRefused(r.sw, doing);
          return r.data;
        });
      },
    };
  }

  /* ---- a test build's time for each command of a sheet (2026-11-19) ----------------------------------------------------------
   *
   * Where the seconds of a tap went, on a phone: the speed study timed the card on a reader, and could only guess what the phone's own
   * field does to it. Each command the sheet carries is timed here, from the page's asking to its answer (`cardTimesTrip`, a count and a
   * sum, nothing of the command), and by the phone at the tag (Foxy/Flashcard/CardTimes.swift: the instruction, P1, the status word, the
   * tag's time and whether the answer was work, a "not yet" or a "keep holding"; never any data). When the sheet ends the phone is asked
   * for its list once (`cardTimes`), and one line is written: the card's time split into its work and the wait its holder chose, and the
   * time spent crossing between the page and the phone. A shipped build answers `off` and nothing is written. */
  var CARD_INS_NAMES = { a4: 'SELECT', '01': 'GET_INFO', '10': 'GET_PUBKEY', '11': 'GET_BALANCE', '13': 'GET_PROOF', '14': 'GET_SLOTS', '15': 'AUTH',
    '16': 'GET_CARD', '17': 'GET_PIECES', '18': 'GET_LOG', '19': 'GET_CHANGE', '1a': 'GET_DLEQ', '1c': 'CERT_READ', '1d': 'GROUP_KEYS', '1e': 'INBOX',
    '22': 'BEGIN', '23': 'OUTPUTS', '24': 'SIGN', '25': 'SIGN_AGAIN', '26': 'CHANGE', '27': 'LOAD_CHANGE', '30': 'LOAD_PROOF', '31': 'CLEAR',
    '32': 'SET_CARD', '33': 'SET_LIMIT', '34': 'SET_LIMIT_OWNER', '36': 'SET_HEADER', '37': 'TELL_TIME', '38': 'KEYSET_KEYS', '40': 'VERIFY_PIN',
    '41': 'SET_PIN', '42': 'CHANGE_PIN', '43': 'SET_OWNER', '44': 'GET_NONCE', '45': 'ALLOW_LOAD', '51': 'RESET_CARD', '53': 'REFRESH' };
  function cardNowMs() {
    try { if (typeof performance !== 'undefined' && performance && typeof performance.now === 'function') return performance.now(); } catch (e) {}
    return Date.now();
  }
  // one trip to the phone carrying `n` commands: its time added to the sheet's, answered or not
  function cardTimesTrip(timed, n, trip) {
    var at = cardNowMs();
    var add = function () { if (timed) { timed.n += n; timed.trips += 1; timed.ms += cardNowMs() - at; } };
    return trip.then(function (r) { add(); return r; }, function (e) { add(); throw e; });
  }
  /* The line, from the page's sum (`timed`) and the phone's list (CardTimes.json: { looks, c: [[ins, p1, sw, ms, kind]] }). Answers '' for
   * a list that is not one. Exported for its test. */
  function cardTimesLine(timed, j) {
    var rows = (j && Array.isArray(j.c)) ? j.c.filter(function (r) { return Array.isArray(r) && r.length >= 5 && Number(r[3]) >= 0; }) : null;
    if (!rows || !rows.length) return '';
    var r0 = function (x) { return Math.round(Number(x) || 0); };
    var name = function (r) { var ins = ('0' + (Number(r[0]) & 255).toString(16)).slice(-2); return (CARD_INS_NAMES[ins] || ins) + '/' + (Number(r[1]) & 255); };
    var card = 0, work = 0, workN = 0, wait = 0, notYet = 0, hold = 0, gone = 0, by = {}, order = [], waits = {}, wOrder = [];
    rows.forEach(function (r) {
      var ms = Number(r[3]) || 0, k = String(r[4]), n = name(r);
      card += ms;
      if (!r[2]) gone += 1;
      if (k === 'not-yet' || k === 'hold') {
        wait += ms;
        if (k === 'not-yet') notYet += 1; else hold += 1;
        if (!waits[n]) { waits[n] = { c: 0, ms: 0 }; wOrder.push(n); }
        waits[n].c += 1; waits[n].ms += ms;
        return;
      }
      work += ms; workN += 1;
      if (!by[n]) { by[n] = { c: 0, ms: 0 }; order.push(n); }
      by[n].c += 1; by[n].ms += ms;
    });
    var page = Number(timed && timed.ms) || 0, pageN = Number(timed && timed.n) || 0, trips = Number(timed && timed.trips) || 0;
    var cross = Math.max(0, page - card);
    return '[foxy] card: commands this sheet: ' + rows.length + (pageN !== rows.length ? ' (' + pageN + ' asked by the page)' : '') + ', ' + r0(page) + ' ms at the page, '
      + r0(card) + ' ms at the card (work ' + r0(work) + ' ms in ' + workN + ', chosen wait ' + r0(wait) + ' ms in ' + notYet + ' not yet and ' + hold + ' keep holding'
      + (gone ? ', ' + gone + ' unanswered' : '') + '), ' + r0(cross) + ' ms crossing (' + (trips ? r0(cross / trips) : 0) + ' ms a trip, ' + trips + ' trips)'
      + (Number(j.looks) > 0 ? '; looked again ' + r0(j.looks) : '')
      + '; work by command: ' + order.map(function (n) { return n + ' ' + by[n].c + 'x ' + r0(by[n].ms); }).join(', ')
      + (wOrder.length ? '; waits: ' + wOrder.map(function (n) { return n + ' ' + waits[n].c + 'x ' + r0(waits[n].ms); }).join(', ') : '');
  }
  // once a sheet: the phone's list asked for, and the line written where it gives one (a test build); never waited for, never fails anything
  function cardTimesSay(timed) {
    if (!timed || timed.said || !(timed.n > 0)) return;
    timed.said = true;
    try {
      bridgeAsk('cardTimes', {}, 3000).then(function (text) {
        var line = '';
        try { line = cardTimesLine(timed, JSON.parse(String(text || ''))); } catch (e) { line = ''; }
        if (line) console.log(line);
      }, function () {});
    } catch (e) { /* a log line is never worth a tap */ }
  }

  /* A PIN as the card takes it: its digits, as text. Four to eight. */
  function cardPinHex(pin) {
    var text = String(pin === undefined || pin === null ? '' : pin);
    if (!/^[0-9]{4,8}$/.test(text)) throw cardError('bad-pin', 'A card PIN is 4 to 8 digits.');
    var out = '';
    for (var i = 0; i < text.length; i++) out += cardByte(text.charCodeAt(i));
    return out;
  }

  /* ---- the card's owner ---------------------------------------------------
   *
   * A card has an owner: a P-256 public key it was given at set-up. On a card
   * with an owner, changing the PIN, setting the limit, the record or the
   * owner, and adding funds with no PIN all need the owner's proof, and the PIN
   * alone changes none of them: a terminal that has been handed the PIN could
   * otherwise take the card over, or change the PIN and lock the holder out.
   *
   * The key is this phone's to make again from its twelve words, and it is made
   * and kept in the phone's native side. This page never holds it and never sees
   * a secret from the seed: native gives it the owner's PUBLIC key for a card
   * (`cardOwnerKey`, for the one command that gives it to the card), and signs,
   * on request, for one of five fixed labels over a nonce the card has just
   * given and the value the command carries (`cardOwnerSign`). The proof is an
   * ECDSA signature the card checks with its own verifier, so a new phone
   * restored from the same words is the owner of the same cards, and one that
   * does not hold them is refused (`not-owner`, which costs no PIN tries and
   * changes nothing). */
  function cardU32Hex(n) { return ('00000000' + (Number(n) >>> 0).toString(16)).slice(-8); }

  /* The owner's public key for a card, as the card takes it: 130 hex, from 04. */
  function cardOwnerPub(cardKey) {
    return nativeJson('cardOwnerKey', { key: cardKey }, 60000).then(function (j) {
      var pub = String((j && j.pub) || '').toLowerCase();
      if (!/^04[0-9a-f]{128}$/.test(pub)) throw new Error('not a key');
      return pub;
    }).then(null, function () {
      throw cardError('no-owner-key', 'This phone could not make the key that shows it owns this card. Its seed phrase may be missing.');
    });
  }

  /* The owner's proof for one command, answered to a nonce the card gives now:
   * `name` is one of the five (change-pin, set-limit, set-owner, set-card,
   * load), `value` what the command carries, as hex. Resolves the command's
   * data: the proof's length, the proof, and the value. */
  function cardOwned(t, cardKey, name, value) {
    var tail = String(value || '');
    return t.want(cardCommand(CARD_INS.nonce, 0, '', 16), 'a nonce for its owner').then(function (nonce) {
      if (!cardHexOk(nonce, 16)) throw cardError('refused', 'The card did not give a nonce.');
      return cardProof(cardKey, name, nonce, tail).then(function (sig) { return cardByte(sig.length / 2) + sig + tail; });
    });
  }

  /* The owner's signature over `name`, a nonce the card gave and `value`, made
   * by the phone (which holds the owner's key and never shows it). Every label
   * but load is asked about first, in the phone's own alert, and most of them
   * with Face ID or the passcode too: a No there is the person's answer, said
   * as theirs (`declined`), and not a missing seed. */
  function cardProof(cardKey, name, nonce, value) {
    var asked = /** @type {any} */ ({ key: cardKey, label: name, nonce: nonce, value: String(value || '') });
    /* A record's refund key is signed only when it is this phone's own, which the phone checks by deriving it again: the
     * lock-key index it was taken at goes with it (`cardRefundIndex`). Without one the phone says no. */
    if (name === 'set-card') {
      var at = cardRefundIndex(String(value || '').substr(2, 66));
      if (at >= 0) asked.refundIndex = at;
    }
    return nativeJson('cardOwnerSign', asked, 60000).then(function (j) {
      var sig = String((j && j.sig) || '').toLowerCase();
      if (!/^(?:[0-9a-f]{2}){8,72}$/.test(sig)) throw new Error('not a signature');
      return sig;
    }, function (e) {
      if (e && /^Nothing was changed on the card\.$/.test(String(e.message))) throw cardError('declined', 'Nothing was changed on the card.');
      if (e && /^Another change to a card is still waiting/.test(String(e.message))) throw cardError('declined', String(e.message));
      throw cardError('no-owner-key', 'This phone could not make the key that shows it owns this card. Its seed phrase may be missing.');
    });
  }

  /* The lock-key index this phone took a refund key at, or -1: the card's row (`cardRefundKey` keeps it), else the lock key
   * rows (`lockKeys`), which hold every key taken from the pool with its index. */
  function cardRefundIndex(refundKey) {
    var key = String(refundKey || '').toLowerCase();
    if (!/^0[23][0-9a-f]{64}$/.test(key)) return -1;
    var files = cardsOnFile();
    var found = -1;
    Object.keys(files).forEach(function (k) {
      var row = files[k];
      if (found < 0 && row && String(row.refundKey || '').toLowerCase() === key && Number.isInteger(row.refundIndex) && row.refundIndex >= 0) found = row.refundIndex;
    });
    if (found >= 0) return found;
    var rows = lockKeys();
    Object.keys(rows).forEach(function (id) {
      var row = rows[id];
      if (found < 0 && row && Number.isInteger(row.i) && row.i >= 0 && lockPubOf(row) === key) found = row.i;
    });
    return found;
  }

  /* The keeper's yes to an owner's command, asked by the phone itself before the card is held up (`cardOwnerApprove`): the phone's
   * own alert, and Face ID or the passcode for all but a limit. The owner key then signs that command, in the next tap or within
   * ninety seconds, and nothing like it that was not said yes to (NativeSeedBridge.swift). `op`:
   *   { label: 'change-pin', pin }              the PIN just typed
   *   { label: 'reset', number? }               a reset, or the let-go of one opening of change, 0 to 7
   *   { label: 'set-card', mint?, units?, keep? } a move to `mint` (the mint this phone is at, where none is named), holding
   *                                             `units` ('sat', 'usd'; either where none are named); `keep`: written at a later
   *                                             tap, and kept on the phone for the card until then
   *   { label: 'set-limit', figures, numbers, unit, off? }
   *                                             which of 'day', 'tap' and 'noPin' the keeper set, `numbers` the number each is
   *                                             written with ({ tap: 1000 }, as `cardLimitFigure` works it out), `unit` 'usd' where
   *                                             those are cents and 'sat' where they are sats, and `off`, those of them set to no
   *                                             limit (0): the phone signs each figure at its number and no other, and says it
   *   and with set-limit `rate`, sats per dollar: a rate the phone's alert says as dollars for one bitcoin, which the limit may carry
   *   however far from the card's own. A rate within half and twice of the card's own, with the card's own figures, needs no yes
   *   (`cardVisitLimits`); one further off, or a card's first, signs only against a yes that named it;
   *   and `card`, the card's key, where the screen is the card's.
   * `lift: true` (with reset, set-card or set-limit): the same tap takes money off the card, under its limits lifted and put back
   * (`cardUnderPin`), and the one yes covers that too; `{ label: 'set-limit', lift: true }` with no figures is the lift alone, for a
   * withdrawal. The phone then signs set-limit to nothing from what the card said in the tap, and back to exactly that, and no other.
   * Resolves true at a yes; a no, or no answer, rejects `declined`. */
  /* A rate as the phone's yes names it: a whole number of sats per dollar a card holds, else `bad-limit`. */
  function cardRateWhole(r) {
    var n = Number(r);
    if (!(Number.isInteger(n) && n >= 1 && n <= 4294967295)) throw cardError('bad-limit', 'A card can\u2019t hold that price.');
    return n;
  }
  function cardApprove(op) {
    var o = op || {};
    var body = /** @type {any} */ ({ label: String(o.label || '') });
    if (/^0[23][0-9a-f]{64}$/.test(String(o.card || '').toLowerCase())) body.card = String(o.card).toLowerCase();
    try {
      if (o.label === 'change-pin') body.value = cardPinHex(o.pin);
      else if (o.label === 'reset') body.value = (o.number === undefined || o.number === null) ? '' : cardByte(Number(o.number));
      else if (o.label === 'set-card') {
        body.mint = canonicalMint(o.mint || mintOf(wallet));
        if (Array.isArray(o.units) && o.units.length) body.units = o.units.map(function (u) { return unitOf(u) || u; });
        if (o.keep) body.keep = true;
      } else if (o.label === 'set-limit' && !o.lift && !(o.figures || []).length && Number(o.rate) > 0) {
        // the rate alone, every figure the card's own
        body.rate = cardRateWhole(o.rate);
      } else if (o.label === 'set-limit' && !(o.lift && !(o.figures || []).length)) {
        if (o.rate !== undefined && o.rate !== null && Number(o.rate) > 0) body.rate = cardRateWhole(o.rate);
        body.figures = (o.figures || []).slice();
        var nums = /** @type {any} */ (o.numbers || {});
        body.numbers = {};
        body.figures.forEach(function (f) {
          var n = Number(nums[f]);
          if (!(Number.isInteger(n) && n >= 0 && n <= 4294967295)) throw cardError('bad-limit', 'That is not a limit a card can hold.');
          body.numbers[f] = n;
        });
        if (o.unit !== 'usd' && o.unit !== 'sat') throw cardError('bad-limit', 'That is not a limit a card can hold.');
        body.unit = o.unit;
        // no limit (0) for exactly the figures set to none
        var off = body.figures.filter(function (f) { return body.numbers[f] === 0; });
        if (off.length) body.off = off;
      }
      if (o.lift && (o.label === 'reset' || o.label === 'set-card' || o.label === 'set-limit')) body.lift = true;
    } catch (e) { return Promise.reject(e); }
    return nativeJson('cardOwnerApprove', body, 60000).then(function (j) {
      if (!j || j.approved !== true) throw new Error('not approved');
      return true;
    }, function (e) {
      var said = String((e && e.message) || '');
      if (/^Another change to a card is still waiting/.test(said) || /^A change to a card was just turned down/.test(said)) throw cardError('declined', said);
      throw cardError('declined', 'Nothing was changed on the card.');
    });
  }

  /* ---- the PIN, sealed to the card ----------------------------------------------
   *
   * A PIN typed at a till crossed the air to the card as it was typed, and
   * anybody listening to the tap had it: the PIN, and later the card, is all a
   * thief needs. A bank card's PIN is enciphered to a key of the card's, and
   * so is this one, on a card that says it can (`info.sealed`).
   *
   * The card has a key of its own for this and nothing else (not the key it
   * signs payments with). In one answer it gives sixteen fresh bytes, that
   * key, and its signing key's signature over that key (`cardSealKey`). The
   * phone makes a key pair for the one message, agrees a secret with the
   * card's key (the x of the shared point), and from it, the two keys' public
   * halves, the card's sixteen bytes and the command, hashes a keystream and
   * a tag. What is sent is the phone's public key, the PIN block under the
   * keystream, and the tag. The card does the same sum and opens it.
   *
   * The sixteen bytes are the card's, fresh each time and good once, so what
   * was heard at one tap opens nothing at another. An envelope the card
   * cannot open costs a try of the PIN, as a wrong PIN does. The PIN block is
   * always nine bytes, so its length says nothing of the PIN's.
   *
   * What it does not do: a till still has the PIN (it was typed on it), and a
   * false card can still ask for one. It is the listener it stops. */
  var CARD_SEAL_LABEL = 'CashuCard/seal';
  var CARD_PINKEY_LABEL = 'CashuCard/pinkey';
  // what the card's proof that it holds its key is over (AUTH): SHA-256 of this, twice, the two nonces and the card's key
  var CARD_AUTH_LABEL = 'CashuCard/auth';
  var cardAscii = function (text) { return Array.prototype.map.call(String(text), function (c) { return c.charCodeAt(0); }); };
  var cardBytesOf = function (hex) { return Array.prototype.slice.call(bytesOfHex(hex)); };

  /* A PIN as the block that is sealed: its length, the PIN, and zeros to eight. */
  function cardPinBlock(pinHex) {
    var n = String(pinHex).length / 2;
    return cardByte(n) + String(pinHex) + '00'.repeat(Math.max(0, 8 - n));
  }

  /* Sixteen fresh bytes from the card and its PIN key, held to the card's own
   * key: { nonce, pub } (hex). The nonce is good for one sealed command, or
   * for one owner's proof and the sealing of the command that carries it. */
  function cardSealKey(t, card) {
    return t.want(cardCommand(CARD_INS.nonce, 1, '', 113), 'its PIN key').then(function (d) {
      if (!cardHexOk(d, 113)) throw cardError('refused', 'The card did not give its PIN key.');
      var nonce = d.substr(0, 32), pub = d.substr(32, 66), sig = d.substr(98, 128);
      var good = false;
      try {
        var digest = sha256(cardAscii(CARD_PINKEY_LABEL).concat(cardBytesOf(pub)));
        good = /^0[23]/.test(pub) && window.CashuTS.schnorrVerifyDigest(sig, new Uint8Array(digest), card.key) === true;
      } catch (e) { good = false; }
      if (!good) throw cardError('not-a-card', 'That card\u2019s PIN key is not signed by the card. The PIN was not sent.');
      // (the PIN key as this tap heard it, held to the card's key just above: a set-up begins the owner's c with it, `cardOwnerCAhead`)
      t.pinKey = { card: String(card.key), pub: pub, sig: sig };
      return { nonce: nonce, pub: pub };
    });
  }

  /* `clear` (hex) sealed for the command `ins` under what `cardSealKey` gave:
   * this message's public key (65), the bytes under the keystream, the tag
   * (16). `eph`, where given, is the message's secret key (32 bytes, for a
   * test that needs the same envelope twice). */
  function cardSeal(key, ins, clear, eph) {
    var CT = window.CashuTS;
    var secret = eph || CT.createRandomSecretKey();
    var mine = hexOf(CT.pointFromHex(hexOf(CT.getPubKeyFromPrivKey(secret))).toBytes(false));
    var shared = hexOf(CT.pointFromHex(key.pub).multiply(BigInt('0x' + hexOf(secret))).toBytes(false)).substr(2, 64);
    var head = cardBytesOf(shared).concat(cardBytesOf(mine), cardBytesOf(key.nonce), [parseInt(ins, 16)]);
    var block = function (i, more) { return sha256(cardAscii(CARD_SEAL_LABEL).concat([i], head, more || [])); };
    var plain = cardBytesOf(clear), out = [];
    for (var at = 0; at < plain.length; at += 32) {
      var ks = block(1 + at / 32);
      for (var k = 0; k < 32 && at + k < plain.length; k++) out.push(plain[at + k] ^ ks[k]);
    }
    var tag = block(0, out).slice(0, 16);
    return mine + hexOf(out) + hexOf(tag);
  }

  /* The PIN shown to the card: sealed where the card takes it so, and as it
   * is where the card knows no other way. With no PIN (`pinHex` empty) nothing is shown.
   * (2.3: a card with no owner never blocks its PIN; after a wrong one its next try waits, each asking of the wait answered 6A98, keep
   * holding. The same VERIFY_PIN is sent again while the card answers so, up to CARD_PIN_WAIT_MOST askings in a tap; a longer wait goes on
   * at the next tap.) */
  var CARD_PIN_WAIT_MOST = 80;
  function cardVerify(t, card, pinHex) {
    // no PIN given: none is shown (a card with no PIN asks for none, and one with a PIN that has an allowance may sign without it; the card says if it will not)
    if (!pinHex) return Promise.resolve();
    // (said on the tap's talk once the card takes it: what wants the PIN given in the tap, teaching its keysets, can then be asked)
    var shown = function (d) { t.pinShown = true; return d; };
    var send = function (apdu) {
      if (card && card.info && card.info.owner) return t.want(apdu, 'its PIN');
      /* on a card with no owner 63CX counts the wrong tries in a row, not the tries left: it never blocks, its next try waits longer */
      return cardHoldOn(t, apdu, null, 'its PIN', CARD_PIN_WAIT_MOST).then(null, function (e) {
        // (`wrong`: the wrong tries in a row the card counted, 63CX: three forget a factory card's PIN, `cardFactoryPin`)
        if (e && e.card === 'wrong-pin') throw cardError('wrong-pin', 'Wrong PIN. The next try waits a little longer.', { waits: true, wrong: Number(e.tries) || 0 });
        throw e;
      });
    };
    if (!(card && card.info && card.info.sealed)) return send(cardCommand(CARD_INS.verify, 0, pinHex)).then(shown);
    return cardSealKey(t, card).then(function (key) {
      return send(cardCommand(CARD_INS.verify, 1, cardSeal(key, CARD_INS.verify, cardPinBlock(pinHex))));
    }).then(shown);
  }

  /* A new card's first PIN, the same way. */
  /* After a card's first PIN: VERIFY_PIN, but on a card of 3.1 and on (the card program's D232), where the SET_PIN that gave a card with
   * none its first PIN stands as that PIN given for the selection, nothing (about 0.3 s less of the set-up's tap). */
  function cardFirstPinGiven(t, card, pinHex) {
    if (card && card.info && card.info.firstPinGiven && pinHex) { t.pinShown = true; return Promise.resolve(); }
    return cardVerify(t, card, pinHex);
  }
  function cardFirstPin(t, card, pinHex) {
    if (!(card && card.info && card.info.sealed)) return t.want(cardCommand(CARD_INS.setPin, 0, pinHex), 'its new PIN');
    return cardSealKey(t, card).then(function (key) {
      return t.want(cardCommand(CARD_INS.setPin, 1, cardSeal(key, CARD_INS.setPin, cardPinBlock(pinHex))), 'its new PIN');
    });
  }

  /* And a PIN changed by the card's owner: the owner's proof is over the new
   * PIN and the card's sixteen bytes, and the same sixteen bytes seal the
   * command that carries both. */
  function cardNewPin(t, card, pinHex) {
    if (!(card && card.info && card.info.sealed)) {
      return cardOwned(t, card.key, 'change-pin', pinHex).then(function (data) {
        return t.want(cardCommand(CARD_INS.changePin, 0, data), 'its new PIN');
      });
    }
    return cardSealKey(t, card).then(function (key) {
      return cardProof(card.key, 'change-pin', key.nonce, pinHex).then(function (sig) {
        var clear = cardByte(sig.length / 2) + sig + cardPinBlock(pinHex);
        return t.want(cardCommand(CARD_INS.changePin, 1, cardSeal(key, CARD_INS.changePin, clear)), 'its new PIN');
      });
    });
  }

  /* A card whose clock is block headers (software 1.15 and on) is told two things at a tap, and neither is a signature.
   *
   * The phone's own time (TELL_TIME), once in each time in the field (`link.one.told`; a card that left and came
   * back has forgotten it): a note the card keeps in its RAM and writes into the receipts and log entries made in
   * that time, so that its owner's screen can say when a payment was to the second. The card trusts it for nothing, so
   * nothing it is told can move its clock or its day.
   *
   * And, if the newest block header this phone has kept (08b-block-headers.js) is later than the clock the card
   * reads out (GET_INFO's `now`, read already), that header (SET_HEADER). The card moves its clock to the time in it if
   * the work in it is real and enough, and refuses it otherwise; an older header changes nothing and is no fault. When
   * the clock moved, the card's day may have too (a limit set before any header begins its window with the first), so
   * GET_INFO is read again. The log says the clock before and after.
   *
   * Neither fails the tap. A card that refuses the header keeps the clock it had, and the day it counts is the day it was
   * counting; a refusal is a line in the log. Only a card that is gone throws. `card.clock` says what was done:
   * { was, now, sent, told, refused }. A tap uses the header that is kept and never waits for one to be fetched. */
  function cardClock(t, card, one, o) {
    var info = card.info;
    card.clock = { was: info.now, now: info.now, sent: false, told: false, refused: '' };
    if (!info.headers || (o && o.noTime)) return Promise.resolve(card);
    var tell = (one && one.told) ? Promise.resolve() : t.ask(cardCommand(CARD_INS.tell, 0, cardU32Hex(Math.floor(Date.now() / 1000)))).then(function (r) {
      if (r.sw !== '9000') { console.warn('[foxy] card: it took no note of this phone\u2019s time (' + r.sw + ')'); return; }
      card.clock.told = true;
      if (one) one.told = true;
    });
    return tell.then(function () {
      var kept = headerKept();
      // the log says why nothing was shown: the owner's screen shows the card's clock, and a clock that does not move is a question
      if (!kept) { console.log('[foxy] card: its clock is at ' + info.now + '; this phone has no block header to show it'); return card; }
      if (!(Number(kept.time) > info.now)) {
        console.log('[foxy] card: its clock is at ' + info.now + ', not behind this phone’s newest block ' + headerShort(kept.hash) + ' (time ' + kept.time + '): nothing to show it');
        return card;
      }
      var block = headerShort(kept.hash), blockTime = kept.time, blockHash = kept.hash;
      card.clock.sent = true;
      return t.ask(cardCommand(CARD_INS.header, 0, kept.hex, 4)).then(function (r) {
        if (r.sw !== '9000' || r.data.length !== 8) {
          card.clock.refused = r.sw;
          console.warn('[foxy] card: it would not take block ' + block + ' (' + r.sw + '); its clock stays at ' + info.now);
          // (a header the card finds too weak, or not one at all: let go, so the next fetch is not held back by it)
          if (cardHeaderBad(r.sw)) headerDrop(blockHash, 'the card refused it (' + r.sw + ')');
          return card;
        }
        var now = cardU32(r.data, 0);
        card.clock.now = now;
        console.log('[foxy] card: its clock was ' + info.now + ', block ' + block + ' (time ' + blockTime + ') moved it to ' + now);
        if (now === info.now) return card;
        return t.want(cardCommand(CARD_INS.info, cardInfoP1(), '', 0), 'to say what it is').then(function (d) {
          card.info = cardInfoOf(d);
          return card;
        });
      });
    });
  }

  /* The card's limit set to `sats` with the owner's proof, in this tap (zero is
   * no limit). No PIN: the owner's phone does not know it. A card that has
   * never been shown a block header takes none but zero. Rejects
   * `not-owner` where this phone's words are not the ones the card was set up
   * with, and `no-owner` where it has none. */
  /* `tapSats`, where given, sets the limit on one tap in the same command (the
   * day's, then the tap's: eight bytes). There a limit whose number does not
   * change keeps its window and its count, so setting one of the two does not
   * begin the other again. Without it the command is the four bytes it always
   * was, and the tap's limit is left as it is.
   * `noPinSats`, where given (software 1.16 and on, and with `tapSats`), makes it twelve bytes: the day's, the tap's and the
   * no-PIN allowance, which is set to it (zero is none). A limit whose number does not change keeps its window and count in
   * all three forms, and the forms of four and eight bytes leave the allowance as it is. A card with no PIN refuses an
   * allowance above zero (6985): there is no PIN for it to be an allowance against. */
  function cardLimitTo(t, cardKey, sats, tapSats, noPinSats) {
    var n = Math.round(Number(sats));
    if (!(n >= 0 && n <= 4294967295)) return Promise.reject(cardError('bad-limit', 'That is not a limit a card can hold.'));
    var value = cardU32Hex(n);
    if (tapSats !== undefined && tapSats !== null) {
      var m = Math.round(Number(tapSats));
      if (!(m >= 0 && m <= 4294967295)) return Promise.reject(cardError('bad-limit', 'That is not a limit a card can hold.'));
      value += cardU32Hex(m);
      if (noPinSats !== undefined && noPinSats !== null) {
        var q = Math.round(Number(noPinSats));
        if (!(q >= 0 && q <= 4294967295)) return Promise.reject(cardError('bad-limit', 'That is not a limit a card can hold.'));
        value += cardU32Hex(q);
      }
    }
    return cardOwned(t, cardKey, 'set-limit', value).then(function (data) {
      return t.want(cardCommand(CARD_INS.setLimit, 0, data), 'its limit');
    });
  }

  /* SET_LIMIT's PIN form (0x33), on a card with no owner: the holder's numbers, under the PIN given in this tap. Its value means what
   * SET_LIMIT's means, field for field: here twelve bytes, no daily limit (the PIN does not set one, and this phone sets none), the
   * limit on one payment and the no-PIN allowance, in the card's unit (zero is none for either). The card takes it while nothing is
   * on it and nothing is owed to it (6A8D), and not once it has an owner (6A91). */
  /* (Cashu Card 2.3: the value is `cardLimitValue`'s eighteen bytes, written once, at the first set-up: no daily limit, the two numbers,
   * the default rollover budget, the rate at this phone's price (0 where it has none), and the no-PIN window off (01), so that the
   * allowance comes back only when the holder's own phone or PIN arms it, never by the clock alone: the keeper's rule. Sent at every
   * set-up, numbers or none, since the card takes it only then.) */
  function cardPinLimits(t, tapSats, noPinSats, price) {
    var v;
    try {
      v = cardLimitValue(null, { day: 0, tap: Math.round(Number(tapSats) || 0), noPin: Math.round(Number(noPinSats) || 0), budget: CARD_BUDGET_DEFAULT,
                                 rate: cardRateOf(cardPriceFor(price)), window: CARD_WINDOW_OFF });
    } catch (e) { return Promise.reject(e); }
    return t.want(cardCommand(CARD_INS.setLimitPin, 0, v.hex), 'its limits');
  }
  // the no-PIN window's switch at set-up: 01, none (the allowance comes back at an arming alone)
  var CARD_WINDOW_OFF = 1;

  /* A held tap (software 1.21 and on): the same command asked again for as long as the card answers 6A98, keep holding, each
   * answer after a signature's work of the card's own, until it answers. `most` is how many askings in all this phone will make
   * (the card wants six for a claim and ten for a history); `onHold(n)`, where given, is told each asking before it is made, so
   * that the screen says KEEP HOLDING and counts. Resolves the answer's data. 6A98 is not 9000: a phone that stops at the first
   * has done nothing. */
  var CARD_HOLD_MOST = 40;
  function cardHoldOn(t, apdu, onHold, doing, most) {
    var top = Number(most) > 0 ? Number(most) : CARD_HOLD_MOST;
    var ask = function (n) {
      try { if (typeof onHold === 'function') onHold(n); } catch (e) {}
      return t.ask(apdu).then(function (r) {
        if (r.sw === '9000') return r.data;
        if (r.sw === '6a98' && n < top) return ask(n + 1);
        throw cardRefused(r.sw, doing);
      });
    };
    return ask(1);
  }

  /* The history of a card with no owner (software 1.22), read by its holder as a guest on any Foxy: the PIN has been given in this
   * tap, the log is asked for and held for (`cardHoldOn`), then the receipts, which the same held tap opens, and the limit on one
   * payment, which the card says to the PIN in a tap that read its history. Put on `card.log`, `card.receipts`, `card.info.tapLimit`
   * and `card.tap`. Nothing of it is written down on this phone: the history is the holder's, and this phone is a friend's.
   * 6985 is a tap that paid already: `paid-here`. */
  function cardGuestRead(t, card, onHold) {
    var told = !!card.info.headers;
    // (1.23: P1 = 2 and 3, the other unit's count, each entry's unit and each receipt's)
    var u23 = cardIs123(card), ru = (card.record && card.record.unit) || 'sat';
    return cardHoldOn(t, cardCommand(CARD_INS.log, u23 ? 2 : 0, '', 0), onHold, 'its history').then(function (data) {
      var log = /** @type {any} */ (cardLogOf(data, !!card.info.quick, told, u23, ru));
      log.since = null;
      log.unit = (card.record && card.record.unit) || 'sat';
      card.log = log;
      var list = [];
      var page = function (back) {
        return t.want(cardCommand(CARD_INS.log, u23 ? 3 : 1, '', 0, back), 'its receipts').then(function (d) {
          var got = cardReceiptsOf(d, told, u23, ru);
          got.list.forEach(function (x, k) { list.push(Object.assign({ n: got.count - back - k, time: x.time, told: x.told, sats: x.sats, hash: x.hash, out: x.out }, x.unit !== undefined ? { unit: x.unit } : {})); });
          if (got.list.length === 3 && back + 3 < Math.min(16, got.count)) return page(back + 3);
          return got.count;
        });
      };
      return page(0).then(function (count) {
        card.receipts = { count: count, list: list.sort(function (a, b) { return a.n - b.n; }), fresh: 0, unit: log.unit, guest: true };
      });
    }).then(function () {
      return t.want(cardCommand(CARD_INS.info, cardInfoP1(), '', 0), 'to say its limit');
    }).then(function (d) {
      var again = cardInfoOf(d);
      card.info.tapLimit = again.tapLimit;
      card.info.tapSaid = true;
      // (1.23: and the rate, said to the PIN in a tap that read the history)
      if (again.units && again.book) { card.info.rate = again.rate; card.info.rateSaid = true; }
      card.tap = cardTapOf(card.info);
      card.guest = true;
      return card;
    }, function (e) {
      if (e && e.sw === '6985') throw cardError('paid-here', 'This card has just paid, so it does not show its history in the same tap. Take it away from the phone and tap it again.');
      throw e;
    });
  }

  /* Whether this phone is the card's owner, found out by asking for the grant to
   * load (`ALLOW_LOAD`) and being answered or refused. Resolves true or false;
   * costs no PIN tries and changes nothing but that this tap may load with no PIN.
   * Anything but the card saying no (the card leaving, say) is thrown. */
  function cardGrant(t, cardKey) {
    return cardOwned(t, cardKey, 'load', '').then(function (data) {
      return t.ask(cardCommand(CARD_INS.allowLoad, 0, data)).then(function (r) {
        // a card of 2.3 answers the grant given with 6200: nothing written, the grant lasts for the tap
        if (r.sw === '6200') return true;
        if (r.sw === '6a91' || r.sw === '6a90') return false;
        throw cardRefused(r.sw, 'to be loaded');
      });
    }, function (e) {
      if (e && (e.card === 'no-owner-key')) return false;
      throw e;
    });
  }

  /* ---- the keys of a date, from the card ------------------------------------------------------------------------------------- */

  /* GROUP_KEYS for one date, under the PIN given in this tap or the owner's grant: t, the card's key for the date and its refund key
   * for it (zeros for the date 0 and on a card with no refund key), 98 bytes. The key is held to the card's own (P + t·G, from the key
   * it proved) before it is learnt, and to this phone's secret for the card where it holds one (`cardKeysHeard`; `free`: not, for the
   * read that compares them itself). Resolves { key, refund }. */
  function cardGroupKeys(t, card, date, free) {
    return t.want(cardCommand(CARD_INS.groupKeys, 0, cardDateHex(date), 98), 'to give its keys for a date').then(function (d) {
      var h = String(d || '').toLowerCase();
      if (!cardHexOk(h, 98)) throw cardError('refused', 'The card did not give its keys as it should.', { sw: '' });
      var key = h.substr(64, 66), refund = h.substr(130, 66);
      var good = false;
      try { good = cardKeyPlus(card.key, BigInt('0x' + h.substr(0, 64))) === key; } catch (e) { good = false; }
      if (!good) throw cardError('refused', 'The card’s keys for a date are not its own.', { sw: '' });
      // (and held to this phone's secret for the card, where it holds one: `cardKeysHeard`)
      return cardKeysHeard(card, date, h.substr(0, 64), refund, free, 'group');
    });
  }

  /* SPEND_ALL_BEGIN for the pieces in `slots` (one date), only to learn that date's keys: t and the refund key, 69 bytes, which the card
   * answers before any PIN. Nothing is spent: the payment begun is given up by the next command. P1 says both of the reader's words
   * (keys per load, and units, so a piece of either unit answers). Resolves { key, refund }. */
  function cardBeginKeys(t, card, slots, date) {
    return t.want(cardCommand(CARD_INS.begin, 3, slots.map(cardByte).join(''), 0x45), 'to give its keys for a payment').then(function (d) {
      var h = String(d || '').toLowerCase();
      if (!cardHexOk(h, 69)) throw cardError('refused', 'The card did not give its keys as it should.', { sw: '' });
      return cardKeysHeard(card, date, h.substr(8, 64), h.substr(72, 66), false, 'begin');
    });
  }

  /* The keys of every date among `pieces` (slots as a read gives them, with `i`, `date`) that this phone does not know yet, learnt from
   * the card in this tap (`cardBeginKeys`), a date at a time. A date the card will not answer for (no PIN set, a tap that claimed an
   * owner or read a history) stays unknown, and its pieces have no secret here. Never rejects but for a card that leaves. */
  function cardKeysFor(t, card, pieces) {
    // (the secret this phone holds for the card first, where it is the holder: what the card says is held to it, `cardKeysHeard`)
    return cardSecretsLoad(card.key).then(function () {
      var by = {};
      (pieces || []).forEach(function (x) {
        if (!x || !Number.isInteger(x.i) || x.i < 0) return;
        var d = (Number(x.date) || 0) >>> 0;
        if (by[d] || cardKeysOf(card.key, d, card.record && card.record.refundKey)) return;
        by[d] = [x.i];
      });
      return Object.keys(by).reduce(function (chain, d) {
        return chain.then(function () {
          return cardBeginKeys(t, card, by[d], Number(d)).then(null, function (e) {
            if (e && (e.card === 'gone' || e.card === 'keys-changed')) throw e;
            console.log('[foxy] card: it did not give the keys of one of its dates in this tap (' + ((e && e.sw) || (e && e.card) || 'no answer') + ')');
          });
        });
      }, Promise.resolve());
    });
  }

  /* The card secrets this phone holds for a card, read once a session from the keychain (`cardSecretRead`): only for a card on this
   * phone's file (one it set up, whose refund key is this phone's). Never rejects: a keychain that does not answer leaves the card's
   * keys to be learnt from the card. */
  function cardSecretsLoad(cardKey) {
    if (Array.isArray(cardSecretsHeld[cardKey]) || cardSecretsRefused[cardKey] || !cardsOnFile()[cardKey]) return Promise.resolve(cardSecretsHeld[cardKey] || []);
    // (short: it is asked in a tap, and a keychain or a store that does not answer at once leaves the keys to be learnt from the card)
    return nativeJson('cardSecretRead', { key: cardKey }, 5000).then(function (j) {
      var list = (j && Array.isArray(j.secrets)) ? j.secrets : [];
      cardSecretsHeld[cardKey] = list.filter(function (x) {
        return x && cardHexOk(String(x.c || '').toLowerCase(), 32) && (x.refundKey === '' || /^0[23][0-9a-f]{64}$/.test(String(x.refundKey || '').toLowerCase()));
      }).map(function (x) { return { c: String(x.c).toLowerCase(), refundKey: String(x.refundKey || '').toLowerCase() }; });
      /* None kept, for a card on file whose c came from these words at n (`ownerC`): worked out again from them (a keychain that lost it,
       * a phone restored), and kept again as the cache. */
      var row = cardsOnFile()[cardKey];
      var n = row ? Number(row.ownerC) : 0;
      if (cardSecretsHeld[cardKey].length || !(Number.isInteger(n) && n > 0) || !/^0[23][0-9a-f]{64}$/.test(String(row.refundKey || ''))) return cardSecretsHeld[cardKey];
      return cardOwnerCDerive(cardKey, n).then(function (c) {
        if (!c) return cardSecretsHeld[cardKey];
        console.log('[foxy] card: its secret is worked out again from this phone\u2019s words');
        return cardSecretKeep(cardKey, String(row.refundKey).toLowerCase(), c).then(function () { return cardSecretsHeld[cardKey]; }, function () {
          cardSecretsHeld[cardKey] = [{ c: c, refundKey: String(row.refundKey).toLowerCase() }];
          return cardSecretsHeld[cardKey];
        });
      });
    }, function (e) {
      /* Remembered for the session, and asked no more: a keychain that does not answer would hold every tap five seconds. The card is one
       * whose c this phone cannot read, and its holder's loads lock nothing until c is read from the card again (`cardKeysToLock`). */
      cardSecretsRefused[cardKey] = true;
      console.warn('[foxy] card: the phone did not give the card’s secret: ' + ((e && e.message) || e) + '; nothing is locked for it until it is read from the card again');
      return [];
    });
  }

  /* c into the keychain (`cardSecretKeep`), and into this session's list. Rejects where the phone did not keep it. */
  function cardSecretKeep(cardKey, refundKey, cHex) {
    var R = String(refundKey || '').toLowerCase(), c = String(cHex).toLowerCase();
    return nativeJson('cardSecretKeep', { key: cardKey, refundKey: R, c: c }, 8000).then(function (j) {
      if (!(j && j.kept === true)) throw new Error('the phone did not keep the card’s secret');
      var held = (cardSecretsHeld[cardKey] || []).filter(function (x) { return x.c !== c; });
      cardSecretsHeld[cardKey] = held.concat([{ c: c, refundKey: R }]);
      cardKeysDrop(cardKey);
      delete cardSecretsStale[cardKey];
      delete cardSecretsUnsure[cardKey];
      delete cardSecretsRefused[cardKey];
      return c;
    });
  }

  /* The card's secret c, read in a tap with the holder's say (the owner's grant, or on a card with no owner the PIN given in it), on a
   * card whose record names this phone's refund key: sealed to that key (GET_NONCE P1 = 1, then GET_CARD P1 = 3, 97 bytes: K and c
   * under a block of SHA-256("CashuCard/seal" || 01 || the x of r·K || K || the sixteen bytes || 16)). Opened with r, held to the card's
   * own keys for the date 0 (GROUP_KEYS) and kept in the keychain before anything is made with it. Resolves c, or '' where this card
   * is not one this phone holds the refund key of. */
  function cardSecretTake(t, card, known0) {
    var CT = window.CashuTS;
    var row = cardsOnFile()[card.key];
    var R = String((card.record && card.record.refundKey) || '').toLowerCase();
    if (!row || !/^0[23][0-9a-f]{64}$/.test(R) || String(row.refundKey || '').toLowerCase() !== R || !(Number(row.refundIndex) >= 0)) return Promise.resolve('');
    var sealed = null, zero = null;
    return cardSealKey(t, card).then(function (key) {
      return t.want(cardCommand(CARD_INS.card, 3, '', 97), 'to give its secret').then(function (d) {
        var h = String(d || '').toLowerCase();
        if (!cardHexOk(h, 97) || h.substr(0, 2) !== '04') throw cardError('refused', 'The card did not give its secret as it should.', { sw: '' });
        sealed = { K: h.substr(0, 130), c: h.substr(130, 64), nonce: key.nonce };
      });
    }).then(function () {
      // (the keys for the date 0 as the card gave them in this tap already, where a check asked first)
      return known0 || cardGroupKeys(t, card, 0, true);
    }).then(function (keys0) {
      zero = keys0;
      return nativeJson('p2pkKey', { index: Number(row.refundIndex) }, 60000);
    }).then(function (j) {
      var r = String((j && j.privkey) || '').toLowerCase();
      if (!/^[0-9a-f]{64}$/.test(r) || String((j && j.pubkey) || '').toLowerCase() !== R) {
        throw cardError('no-key', 'This phone’s words do not give the key that card was set up with.');
      }
      var shared = hexOf(CT.pointFromHex(sealed.K).multiply(BigInt('0x' + r)).toBytes(false)).substr(2, 64);
      var block = sha256(cardAscii(CARD_SEAL_LABEL).concat([1], cardBytesOf(shared), cardBytesOf(sealed.K), cardBytesOf(sealed.nonce), [0x16]));
      var c = hexOf(cardBytesOf(sealed.c).map(function (v, i) { return v ^ block[i]; }));
      var mine = null;
      try { mine = cardKeysFrom(card.key, c, R, 0); } catch (e) { mine = null; }
      if (!mine || mine.key !== zero.key) throw cardError('refused', 'The card’s secret did not open to its own keys.', { sw: '' });
      /* (2.3: held to these words, `cardOwnerCFind`. A card claimed here with its c whose c no n gives is not kept, and nothing is locked
       * to its keys: `cardSecretCheck` marks it unsure. A c some n gives is noted on the card's row, which a restored phone's c comes from.) */
      return cardOwnerCFind(card.key, c).then(function (n) {
        if (n && n > 0) { cardOwnerCNote(card.key, n); return cardSecretKeep(card.key, R, c); }
        if (cardOwnerCClaimed(card.key)) {
          console.warn('[foxy] card: its secret is not the one this phone\u2019s words give it; nothing is locked to its keys. Reset it and set it up again.');
          throw cardError('refused', 'This card’s keys aren’t the ones this phone gave it. Nothing was put on it.', { sw: '', notOurC: true });
        }
        // (a card set up before its c came from the words, or with a seal that was left out: marked, so its owner is told, `cardNoWordsCMark`)
        if (n === 0) cardNoWordsCMark(card.key);
        return cardSecretKeep(card.key, R, c);
      });
    }).then(function (c) {
      console.log('[foxy] card: its secret for the keys of each date is read and kept on this phone');
      return c;
    });
  }

  /* ---- the card's c from the owner's words (2.3: SET_OWNER P1 = 1, the card program's D202) ------------------------------------------
   *
   * At a claim, this phone gives the card its c from its own words: s = HMAC-SHA256(the seed, "CashuCard/c" || 00 || P), which only the
   * phone's native side makes and never shows this page, sealed to the card's PIN key (whose signature by the card's own key, P from
   * GET_PUBKEY in this tap, native checks), sent as SET_OWNER P1 = 1 just before the claim, and the claim ending with the sixteen bytes
   * that check it (`cardOwnerCSeal`, `cardClaimSend`). The card takes c = SHA-256("CashuCard/c" || s || n), n its own count of the owners'
   * c it has taken. A phone restored from the same words works the same c out with no card (`cardOwnerCDerive`); the keychain's copy
   * (`cardSecretKeep`) is a cache of it. After the claim the c the card gives back is held to the words (`cardSecretTake`: native says
   * which n it is): a c no n gives was not made from these words (a reader in the claim's tap gave the card one of its own), and nothing
   * is locked to that card's keys. */
  var CARD_OWNER_C_MS = 60000;
  // cards this phone claimed with its c in this session, before its row on file says so
  var cardClaimedWithC = /** @type {Object<string, boolean>} */ ({});
  /* GET_NONCE P1 = 1 (the PIN key and the card key's signature over it), native's envelope of s for it, and SET_OWNER P1 = 1. Resolves the
   * check (32 hex) the claim ends with. */
  /* The owner's c made by native as soon as the set-up's tap has the card's PIN key (`cardSealKey`, at the first PIN), and not while the
   * card waits for it just before the claim: native's envelope is made from the words, the card's key and the PIN key with its signature,
   * and from nothing the card says after (2026-11-19, the speed study's item 8: about 190 ms of the card held). Used once, by
   * `cardOwnerCSeal`, and only where the PIN key the card gives there is this one, signed the same; otherwise made again as before. A
   * native refusal here is the seal's own refusal, asked once more as ever (`cardClaimSend`). Nothing is sent to the card for it. */
  function cardOwnerCAhead(t, card) {
    var k = t.pinKey;
    if (!k || k.card !== String(card.key)) return;
    var made = nativeJson('cardOwnerC', { key: card.key, pinKey: k.pub, pinSig: k.sig }, CARD_OWNER_C_MS);
    // (a refusal is the seal's to hear, when it asks for this; until then it is not left unheard)
    made.then(null, function () {});
    t.ownerCAhead = { card: k.card, pub: k.pub, sig: k.sig, made: made };
  }
  function cardOwnerCSeal(t, card, mark) {
    var lapOf = function (name) { try { if (typeof mark === 'function') mark(name); } catch (e) {} };
    return t.want(cardCommand(CARD_INS.nonce, 1, '', 113), 'its PIN key').then(function (d) {
      if (!cardHexOk(d, 113)) throw cardError('refused', 'The card did not give its PIN key.', { sw: '' });
      lapOf('its PIN key');
      var pinKey = d.substr(32, 66), pinSig = d.substr(98, 128);
      var ahead = t.ownerCAhead;
      t.ownerCAhead = null;
      if (ahead && ahead.card === String(card.key) && ahead.pub === pinKey && ahead.sig === pinSig) return ahead.made;
      return nativeJson('cardOwnerC', { key: card.key, pinKey: pinKey, pinSig: pinSig }, CARD_OWNER_C_MS);
    }).then(function (j) {
      lapOf('c made on the phone');
      var envelope = String((j && j.envelope) || '').toLowerCase(), check = String((j && j.check) || '').toLowerCase();
      if (!cardHexOk(envelope, 113) || !cardHexOk(check, 16)) throw new Error('the phone gave no envelope for the card');
      return t.ask(cardCommand(CARD_INS.setOwner, 1, envelope)).then(function (r) {
        if (r.sw !== '9000') throw cardRefused(r.sw, 'its owner\u2019s c');
        return check;
      });
    });
  }
  // a card's answer to a block header it will not take: too little work for it (6A93), or a difficulty no block carries (6A80)
  function cardHeaderBad(sw) { var w = String(sw || '').toLowerCase(); return w === '6a93' || w === '6a80'; }
  // the newest block header this phone holds, where it is within CARD_REFRESH_FRESH of this phone's clock; else null
  function cardFreshHeader() {
    var kept = headerKept();
    if (!kept || Math.abs(Math.floor(Date.now() / 1000) - Number(kept.time)) > CARD_REFRESH_FRESH) return null;
    return kept;
  }
  /* The claim (SET_OWNER on a card with no owner), held for its askings: the owner's key, the newest block header as its clock's anchor
   * where this phone holds a fresh one (145 bytes: the card's clock is never 0 after it), and the check of the owner's c (`cardOwnerCSeal`)
   * where native gave one. The c is never left out: a seal the card or the phone refused is asked once more in the same tap, and a
   * second refusal fails the set-up before the claim, so the card is left with its PIN and no owner and the next try is the set-up cut
   * short (`cardResetForSetUp`). A card claimed with a c it drew itself would hold money no phone restored from the words could take
   * back once the card is lost too, and nothing would say so. (A hand-over to another wallet is that wallet's SET_OWNER, not this.)
   * An anchor the card will not take (6A93, 6A80) is left out and the claim asked again. Resolves { check, anchored }. */
  function cardClaimSend(t, card, ownerPub, onHold, lap) {
    var kept = cardFreshHeader();
    // the set-up's timer (`cardFirstSetUp`), where there is one: the seal of c, then the claim and its askings
    var mark = function (name) { try { if (lap && typeof lap.mark === 'function') lap.mark(name); } catch (e) {} };
    var asked = 0;
    return cardOwnerCSeal(t, card, mark).then(null, function (e) {
      if (e && e.card === 'gone') throw e;
      console.warn('[foxy] card: its c from this phone\u2019s words was not taken (' + ((e && e.message) || e) + '); asked once more');
      return cardOwnerCSeal(t, card, mark);
    }).then(function (check) {
      if (!cardHexOk(String(check || ''), 16)) throw new Error('the phone gave no check for the card');
      return check;
    }).then(null, function (e) {
      if (e && e.card === 'gone') throw e;
      console.warn('[foxy] card: its c from this phone\u2019s words was not taken again (' + ((e && e.message) || e) + '); the set-up stops before the claim');
      throw cardError('no-c', 'The card didn\u2019t finish setting up. Nothing was put on it. Try again.', { sw: (e && e.sw) || '' });
    }).then(function (check) {
      var ask = function (anchor) {
        var apdu = cardCommand(CARD_INS.setOwner, 0, ownerPub + (anchor ? anchor.hex : '') + check);
        try { if (typeof onHold === 'function') onHold(1); } catch (e0) {}
        // the first asking alone, to hear an anchor the card will not take (6A93, 6A80: neither counted), then held for the rest
        mark('seal');
        return t.ask(apdu).then(function (r) {
          asked = 1;
          if (anchor && cardHeaderBad(r.sw)) {
            console.warn('[foxy] card: it took no anchor for its clock (' + r.sw + '); claimed without one');
            headerDrop(anchor.hash, 'the card refused it as its anchor (' + r.sw + ')');
            return ask(null);
          }
          var held = r.sw === '9000' ? Promise.resolve() : r.sw === '6a98'
            ? cardHoldOn(t, apdu, function (n) { asked = n + 1; try { if (typeof onHold === 'function') onHold(n + 1); } catch (e1) {} }, 'its owner')
            : Promise.reject(cardRefused(r.sw, 'its owner'));
          return held.then(function () {
            mark('claim ' + asked + ' asking' + (asked === 1 ? '' : 's'));
            if (check) cardClaimedWithC[card.key] = true;
            console.log('[foxy] card: claimed' + (anchor ? ', its clock anchored at block ' + headerShort(anchor.hash) : '') + (check ? ', with its c from this phone\u2019s words' : ''));
            return { check: check, anchored: !!anchor };
          });
        });
      };
      return ask(kept);
    });
  }
  /* The first set-up's header (2.3, the card program's D204): the newest block this phone holds (`cardFreshHeader`), given with SET_HEADER
   * right after the SET_PIN that gives a card with no PIN its PIN. In that first set-up, while the card holds nothing, it takes the header
   * as an anchor: its clock even where the clock was later, so a header far ahead that a stranger gave it is let go, and its hardest where
   * it is harder. The claim gives the same block as its anchor (`cardClaimSend`). A card that will not take it keeps its clock, and the
   * set-up goes on. Only a card gone fails it. */
  function cardFirstHeader(t, tip) {
    if (!tip) return Promise.resolve(null);
    return t.ask(cardCommand(CARD_INS.header, 0, tip.hex, 4)).then(function (r) {
      if (r.sw !== '9000' || r.data.length !== 8) {
        console.warn('[foxy] card: it took no first set-up\u2019s header (' + r.sw + '); its clock stays as it was');
        if (cardHeaderBad(r.sw)) headerDrop(tip.hash, 'the card refused it at its first set-up (' + r.sw + ')');
        return null;
      }
      var now = cardU32(r.data, 0);
      console.log('[foxy] card: its first set-up\u2019s clock is block ' + headerShort(tip.hash) + ' (' + now + ')');
      return now;
    });
  }
  /* A set-up cut short, finished after a reset (2.3, the card program's "first set-up"): a card with a PIN and no owner is claimed by no
   * one and takes no new record or numbers until it is reset, so it is reset by its PIN first and then set up as out of its packet. The PIN
   * typed is the one it has (a wrong one is a wrong PIN and changes nothing), its history is held for (GET_LOG, seven askings) and the reset
   * asked until the card answers (in all twenty-four askings with the history's, about fifteen seconds held; seven, about 3.5 s, on a card of 3.1, the card program's D229; at most sixty, as an earlier file of the card wanted; each told to `onHold`), with the newest block this phone
   * holds as its anchor where it holds one, which becomes its clock even where the clock was later. This is the one set-up the first
   * set-up's anchor does not reach (`cardFirstHeader`): a card with no PIN needs no reset. The card is then new (a card with no
   * certificate has a new key, and every card a new PIN key): what this tap knew of it is let go, and the set-up reads it again. Refused
   * (`has-money`) where anything is on it or owed to it. With `numbers`, the holder's numbers are read before the reset, once the
   * history has been held for (the card says its limit on one payment to that alone), and it resolves { tapLimit, noPin }. */
  var CARD_RESET_ASKINGS = 60;
  /* A card with no owner, nothing on it and the maker's record (`cardFactoryRecord`, as bulk encoding writes it) whose PIN is not the one typed:
   * a PIN somebody gave it on the shelf, before its buyer set it up. Such a card forgets its PIN after three wrong tries in a row (or when
   * it is blocked), and a forgotten PIN on a card with no owner is replaced with no PIN asked (SET_PIN, the card program's D195). So the
   * PIN typed is tried until the card says it is forgotten, three times at the most in the tap, and is then given to it as its PIN, and
   * the set-up goes on under it (the keeper's choice A of 2026-11-13: the app finishes the set-up of a blocked, ownerless factory card).
   * A card with a holder's record is that holder's, set up with no phone, and its PIN is never replaced here; nor is that of a card with
   * no record at all, whose PIN is a set-up cut short (`cardSetUp`'s own). Resolves whether it was. */
  var CARD_FORGOTTEN_TRIES = 3;
  function cardFactoryPin(t, card, pinHex) {
    if (card.info.owner || card.info.hasRecord || !(card.record && card.record.factory) || card.info.unspent > 0 || card.info.changeOwed) return Promise.resolve(false);
    var replace = function () {
      console.warn('[foxy] card: a card with no owner and no holder\u2019s record had a PIN that is not the one typed; it is forgotten now, and the PIN typed is its PIN');
      return cardFirstPin(t, card, pinHex).then(function () { return true; });
    };
    if (card.info.pin === 'blocked') return replace();
    var tryOnce = function (n) {
      return cardVerify(t, card, pinHex).then(function () { return false; }, function (e) {
        if (e && e.card === 'blocked') return replace();
        if (!(e && e.card === 'wrong-pin')) throw e;
        if (Number(e.wrong) >= CARD_FORGOTTEN_TRIES) return replace();
        if (n >= CARD_FORGOTTEN_TRIES) throw e;
        return tryOnce(n + 1);
      });
    };
    return tryOnce(1);
  }
  function cardResetForSetUp(t, link, card, pinHex, tip, onHold, numbers) {
    if (card.info.unspent > 0 || card.info.changeOwed) {
      return Promise.reject(cardError('has-money', 'This card has money on it. Spend it or move it first, then set the card up.'));
    }
    var far = !!tip && Number(card.info.now) > Number(tip.time) + CARD_FAR_AHEAD;
    var kept = null;
    console.log('[foxy] card: a set-up cut short is finished after a reset' + (tip ? ', with block ' + headerShort(tip.hash) + ' as its clock' : '')
      + (far ? ' (its clock, ' + card.info.now + ', was more than two hours past it)' : ''));
    // (a factory card with a stranger's PIN: forgotten and replaced by the one typed first, `cardFactoryPin`)
    return cardFactoryPin(t, card, pinHex).then(function () {
      return cardVerify(t, card, pinHex);
    }).then(function () {
      return cardHoldOn(t, cardCommand(CARD_INS.log, 2, '', 0), onHold, 'its history');
    }).then(function () {
      if (!numbers) return null;
      return t.want(cardCommand(CARD_INS.info, cardInfoP1(), '', 0), 'to say its limit').then(function (d) {
        var said = cardInfoOf(d);
        kept = { tapLimit: Number(said.tapLimit) || 0, noPin: Number(said.noPin && said.noPin.limit) || 0 };
      });
    }).then(function () {
      var reset = function (anchor) { return cardHoldOn(t, cardCommand(CARD_INS.reset, 0, anchor ? anchor.hex : '', undefined, CARD_RESET_CONFIRM), onHold, 'its reset', CARD_RESET_ASKINGS + 2); };
      /* An anchor the card will not take (6A93, 6A80) is refused before anything is written: the header is let go and the reset asked
       * again without one, as the claim is (`cardClaimSend`), so a bad header kept here never stops a set-up being finished. */
      return reset(tip).then(null, function (e) {
        if (!tip || !e || !(e.card === 'wrong-signer' || (e.card === 'refused' && cardHeaderBad(e.sw)))) throw e;
        console.warn('[foxy] card: it took no anchor for its reset (' + (e.sw || '6a93') + '); reset without one');
        headerDrop(tip.hash, 'the card refused it as its reset\u2019s anchor');
        tip = null;
        return reset(null);
      });
    }).then(function () {
      // a new card key (where it has no certificate) and a new PIN key: nothing this tap learnt of it stands
      if (link && link.one) { link.one.key = null; link.one.proved = null; }
      cardKeysForget(card.key);
      console.log('[foxy] card: reset for its set-up' + (tip ? ', its clock at block ' + headerShort(tip.hash) : ''));
      return kept;
    });
  }

  /* A card's first set-up made this phone's, in the tap: the PIN given it (sealed where it takes it so), the first set-up's clock
   * (`cardFirstHeader`), the PIN shown, the record (`s.mint`, `s.unit`, `s.design`, and this phone's refund key where `s.recoverable`),
   * the holder's numbers in SET_LIMIT's PIN form (`s.tapLimit`, `s.noPin`, in the card's unit, with the rate at `s.price`), and then
   * the claim, held for (`cardClaimSend`). The card is one with no PIN, as out of its packet or just reset (`cardResetForSetUp`). Used by
   * set-up (`cardSetUp`) and by CONNECT TO PHONE (`cardClaim`). Resolves nothing; rejects as its steps do. */
  function cardFirstSetUp(t, card, s) {
    var ownerPub;
    /* How long each step of the set-up took, for one line the log gets of it (times only): the set-up is the longest tap there is,
     * and a slow one says where. `lap` is handed to the claim, which adds its own steps. */
    var began = Date.now(), last = began, took = /** @type {Array<string>} */ ([]);
    var mark = function (name) { var now = Date.now(); took.push(name + ' ' + (now - last)); last = now; };
    var lap = { mark: mark };
    var said = function () {
      try { console.log('[foxy] card: set up in ' + (Date.now() - began) + ' ms (' + took.join(', ') + ')'); } catch (e) {}
    };
    return cardOwnerPub(card.key).then(function (pub) {
      ownerPub = pub;
      mark('owner key');
      return s.recoverable ? cardRefundKey(card.key, s.unit) : '';
    }).then(function (refund) {
      if (s.recoverable) mark('refund key');
      if (s.recoverable && !refund) throw cardError('no-key', 'This phone could not make the key that would bring a lost card\u2019s money back. Try again in a moment.');
      // (what this tap writes, for the read after it, `cardSetUpAfter`: the refund key and, below, the keysets taught)
      if (s.out) s.out.refund = String(refund || '').toLowerCase();
      var record = cardRecordHex(refund, s.mint, s.design, s.unit);
      // sealed to the card's own PIN key: a PIN is never sent in the clear; then the first set-up's clock (`cardFirstHeader`)
      return cardFirstPin(t, card, s.pin).then(function () {
        mark('pin');
        // the owner's c begun on the phone now, with the PIN key just read, while the card goes on with the set-up (`cardOwnerCAhead`)
        cardOwnerCAhead(t, card);
        return cardFirstHeader(t, s.tip);
      }).then(function () {
        mark('clock');
        return cardFirstPinGiven(t, card, s.pin);
      }).then(function () {
        mark('verify');
        return t.want(cardCommand(CARD_INS.setCard, 0, record), 'its record');
      }).then(function () {
        mark('record');
        /* the holder's numbers, in the card's unit, under the PIN, while the card has no owner; written at every set-up, numbers or
         * none, with the rate at this phone's price and the no-PIN window off (`cardPinLimits`) */
        return cardPinLimits(t, s.tapLimit, s.noPin, s.price);
      }).then(function () {
        mark('limits');
        // the rate written with them, the one the keeper agreed to at the set-up (`cardRateAgreed`; the phone keeps it too)
        cardRateAgreedNote(card.key, cardRateOf(cardPriceFor(s.price)), true);
        /* The card takes an owner only after a held count of askings, each answered 6A98 ("keep holding") after real work: a till
         * that sees the PIN cannot make itself the card's owner in a moment. Each asking is told to the screen (`s.onHold`, the number
         * asked so far), which says KEEP HOLDING. (2.3: with the card's c from this phone's words, and its clock anchored at the
         * newest block where this phone holds one, `cardClaimSend`.) */
        return cardClaimSend(t, card, ownerPub, s.onHold, lap).then(function (got) {
          if (got.check) {
            var files = cardsOnFile();
            if (files[card.key]) { files[card.key] = Object.assign({}, files[card.key], { ownerC: 'claimed' }); mustSave(CARDS, files); }
          }
          /* Then, in the same tap and under the PIN given in it, the mint's keysets of the card's own currency (its record's) are taught
           * (`cardTeachAtSetUp`), about 1.06 s that the first load no longer spends. The other currency of a card of both is taught at its
           * first deposit, where its first piece enters it in its own unit (a version 00 ID names no unit, and KEYSET_KEYS files a keyset
           * it does not hold under the record's). A card set up before this, with nothing taught, is taught at its first deposit too. */
          return cardTeachAtSetUp(t, s.mint, s.unit, s.out).then(function (n) { mark('keys'); return n; });
        }).then(function (n) {
          said();
          // for the beta reports: the time and the outcome, nothing of the card (08j-beta.js)
          betaStep('card.setup', began, 'ok', { mint: s.mint });
          return n;
        }, function (e) {
          mark('stopped');
          said();
          betaStep('card.setup', began, betaCardOutcome(e), { mint: s.mint });
          throw e;
        });
      });
    });
  }

  /* A card just claimed is taught its mint's keysets in use of its own currency (`unit`, its record's), in the set-up's tap in which its
   * PIN was given (`t.pinShown`): a 2.3 card takes the teaching of a keyset it holds no piece of yet, and files it under its record's
   * currency, which is this keyset's. The other currency of a card of both is left to its first deposit. A card whose file is older answers
   * 6A88 (no entry for a keyset until a piece is on it): nothing is counted taught, and its first load teaches as it always did. Never
   * fails a set-up, not even for a card that leaves as it is taught: the claim is done by then, the card only marks a keyset taught at the
   * end of its teaching, and what was not taught is taught at its first deposit (`cardTeachKeys`). Resolves how many were taught. */
  /* (`into`, where given: its `keysets` are the card's table as this teaching leaves it, the keysets taught with their keys, for a read
   * after the set-up that does not ask the card for its table again, `cardSetUpAfter`; none where nothing could be taught here) */
  function cardTeachAtSetUp(t, mint, unit, into) {
    var w = wallet;
    if (into) into.keysets = [];
    if (!w || !t.pinShown || canonicalMint(mintOf(w)) !== canonicalMint(mint || '')) return Promise.resolve(0);
    var u = unit === 'usd' ? 'usd' : 'sat';
    var at = mintOf(w), sets = keysetsOf(at, w);
    var list = keysetIdsFor(w).filter(function (id) {
      var ks = keysetFor(w, id);
      return !!ks && ks.isActive !== false && keysetUnit(at, id, w, sets) === u && !!cardShortId(id);
    }).map(function (id) { return { keyset: cardShortId(id), unit: u, marked: false, keys: false }; });
    if (!list.length) return Promise.resolve(0);
    // a card just set up holds no keyset yet: its table, as this tap knows it, has none taught
    var fresh = { record: { mint: mint, unit: u }, keysets: list, pinGiven: true };
    var kept = function () { if (into) into.keysets = fresh.keysets.filter(function (x) { return x && x.keys; }).map(function (x) { return Object.assign({}, x); }); };
    return cardTeachKeys(t, fresh, []).then(function (n) {
      kept();
      if (n < list.length) console.log('[foxy] card: its mint’s keys were not all taught at its set-up (' + n + ' of ' + list.length + '); its first deposit teaches the rest');
      return n;
    }, function (e) {
      console.warn('[foxy] card: it left as its set-up taught its mint’s keys; it is set up, and its first deposit teaches them (' + ((e && (e.card || e.message)) || e) + ')');
      // (what the card's table holds is not known now: the read after asks it)
      if (into) into.keysets = null;
      return 0;
    });
  }

  /* The owner's set-up's read after it, in the same tap (the keeper's rule of 2026-11-21: a card is held only as long as its own work
   * needs). The whole read (`cardLook`'s `mine`) asked the card again for what this tap had just written or just read: chosen again, what
   * it is, its record, its table of keysets, its pieces, its grant, its keys, its secret, what it is once more, and its log, about 680 ms
   * on an iPhone 17 against a J3R180. What this tap knows already is taken from it, and the card is asked only for what it alone can say:
   *   the grant (ALLOW_LOAD)           whether it takes this phone as its owner, which the claim's answer said: asked, since what follows
   *                                    is said to the owner alone;
   *   what it is (GET_INFO, once)      under the grant: its state, its balance (none), its limits and its rate as it took them, its clock;
   *   its record (GET_CARD)            the one proof read back that SET_CARD landed as written (mint, currency, refund key, design), with
   *                                    what only the card knows of it (its hardest header, the no-PIN window's switch);
   *   its secret (cardSecretCheck)     its keys for the date 0 and its c, sealed, held to this phone's words and kept: what every load of
   *                                    the card is locked with and what brings a lost card's money back. Never left out.
   * Not asked again: SELECT, its key and its proof (this tap's), its table (just taught, `out.keysets`), its pieces (none: GET_INFO says
   * so), and its log (a new card's; the owner's next read takes its counts as it always does). The limits re-pegged at an owner's visit
   * are worked out here as at any visit (nothing moves: they were written at this price), and REFRESH only where the card says it has
   * rolled its day. Anything the card says that is not what was written (another owner, something on it, another record) is the whole
   * read instead, as before. Resolves the card as `cardLook` gives it. */
  function cardSetUpAfter(link, t, before, s) {
    var key = before.key;
    var began = Date.now(), last = began, took = /** @type {Array<string>} */ ([]);
    var mark = function (name) { var now = Date.now(); took.push(name + ' ' + (now - last)); last = now; };
    var card = /** @type {any} */ ({ proved: !!before.proved, key: key });
    var whole = function (why) {
      console.log('[foxy] card: the read after its set-up is the whole read (' + why + ')');
      return cardLook(link, { mine: true });
    };
    return cardGrant(t, key).then(function (yes) {
      if (!yes) return whole('it did not take this phone as its owner');
      mark('grant');
      return t.want(cardCommand(CARD_INS.info, cardInfoP1(), '', 0), 'to say what it is').then(function (d) {
        card.info = cardInfoOf(d);
        mark('what it is');
        return t.want(cardCommand(CARD_INS.card, 0, '', 0), 'to give its record');
      }).then(function (d) {
        card.record = cardRecordOf(d);
        mark('record');
        var i = card.info, r = card.record;
        // what this tap wrote, as the card says it now: this phone's owner, a PIN, the record as written, nothing on it or owed to it
        var asWritten = !!i.owner && !!i.pinSet && !!i.hasRecord && !i.locked && !(i.unspent > 0) && !i.changeOwed && !!r.set
          && canonicalMint(r.mint || '') === canonicalMint(s.mint || '') && r.unit === (s.unit === 'usd' ? 'usd' : 'sat')
          && r.refundKey === String((s.out && s.out.refund) || '') && cardMajor(card) === cardMajor(before)
          && (i.format === CARD_FORMAT_ALL || i.format === CARD_FORMAT_UNITS) && i.format === before.info.format;
        if (!asWritten) return whole('it does not say what was written');
        return cardSetUpAfterOf(t, card, before, s, mark).then(function (c) {
          try { console.log('[foxy] card: read after its set-up in ' + (Date.now() - began) + ' ms (' + took.join(', ') + ')'); } catch (e) {}
          return c;
        });
      });
    });
  }
  // the card as `cardLook` gives it, from what this tap wrote and what the card said after it (`cardSetUpAfter`)
  function cardSetUpAfterOf(t, card, before, s, mark) {
    var i = card.info;
    i.recordSet = !!i.hasRecord;
    i.headerBits = card.record.headerBits; i.headerHash = card.record.headerHash;
    card.design = card.record.design || '';
    // (what its table holds: as the teaching in this tap left it, `cardTeachAtSetUp`; asked where that is not known)
    var table = (s.out && Array.isArray(s.out.keysets) && i.format !== CARD_FORMAT_UNITS) ? Promise.resolve(s.out.keysets)
      : t.want(cardCommand(CARD_INS.card, 2, '', 0), 'to give its table of keysets').then(function (d2) {
        var tb = cardTableOf(d2);
        if (i.format === CARD_FORMAT_UNITS) card.table = tb;
        return tb.list;
      });
    return table.then(function (list) {
      card.keysets = list;
      return cardSecretsLoad(card.key);
    }).then(function () {
      // nothing on it (GET_INFO said so): its places list nothing, and nothing is asked for that (`cardSlotsRead`)
      card.bare = false;
      return cardSlotsRead(t, card.info, false);
    }).then(function (slots) {
      card.slots = slots;
      cardPlacesNote(t, card.key, slots);
      card.pieces = slots.filter(function (x) { return x.state === 'unspent'; });
      cdNoteOnCard(card);
      cardSortUnits(card);
      card.balance = card.pieces.reduce(function (n, x) { return n + x.amount; }, 0);
      if (card.units) card.balance = card.units[card.record.unit === 'usd' ? 'usd' : 'sat'].balance;
      // said under the grant: the limit on one payment, and the rate (as `cardLook`'s owner's asking marks them)
      i.tapSaid = true;
      if (i.units && i.book) i.rateSaid = true;
      card.day = cardDayOf(i);
      card.tap = cardTapOf(i);
      card.noPin = cardNoPinOf(i);
      var newest = headerKept();
      card.clockAhead = (i.headers && newest && i.now > Number(newest.time) + HEADER_SKEW) ? i.now - Number(newest.time) : 0;
      card.mine = true;
      if (load(CARD_TIED, 0) !== 1) save(CARD_TIED, 1);
      lastCardRead = { key: card.key, info: card.info, at: Date.now() };
      // its keys and its secret, held to this phone's words and kept (`cardSecretCheck`): never left out
      return cardSecretCheck(t, card);
    }).then(function () {
      if (mark) mark('secret');
      // the owner's visit, as at every read of its own (`cardVisitLimits`: nothing moves at the price it was set up at)
      return cardVisitLimits(t, card, s.price).then(function () {
        return (Number(card.record.rolls) > 0) ? cardRefresh(t, card) : card;
      }, function (e) {
        if (e && e.card === 'gone') throw e;
        return card;
      });
    }).then(function () { return card; });
  }

  /* A holder's card just set up in this tap (`cardSetUpFor`), as `cardLook`'s short read would give it, with no second read from SELECT:
   * what the tap read before it wrote (its key, proved or taken from the first tap's proof, and its software), what it wrote (the record:
   * this phone's mint, the currency, the design, no refund key, no daily limit, the no-PIN window off; the keysets taught, `out.keysets`),
   * and one GET_INFO for the card's own word on its state: no owner, a PIN, a record, nothing on it or owed to it, its places, its
   * clock. A card that says anything else is read again whole, as before. Resolves the card. */
  /* (A card that leaves before it answers that GET_INFO had answered every write of the set-up: it is set up, and is taken as the tap
   * wrote it, its state as it was read with the PIN, the record and the set-up added. The deposit's own tap reads it again before
   * anything is written.) */
  function cardHolderAfter(link, t, before, s) {
    var asked = t.want(cardCommand(CARD_INS.info, cardInfoP1(), '', 0), 'to say what it is').then(null, function (e) {
      if (!(e && e.card === 'gone')) throw e;
      console.log('[foxy] card: it left before it said its state after its set-up for its holder; it is taken as the set-up wrote it');
      return null;
    });
    return asked.then(function (d) {
      var info = d ? cardInfoOf(d) : Object.assign({}, before.info, { pinSet: true, hasRecord: true, setUp: true, pin: 'set' });
      var asWritten = !info.owner && !!info.pinSet && !!info.hasRecord && !!info.setUp && !info.locked && !(info.unspent > 0) && !info.changeOwed
        && info.format === before.info.format && cardMajor({ info: info }) === cardMajor(before);
      if (!asWritten) {
        console.log('[foxy] card: the read after its set-up for its holder is the whole read (it does not say what was written)');
        return cardLook(link, { short: true });
      }
      var card = /** @type {any} */ (Object.assign({}, before));
      info.recordSet = true;
      info.headerBits = before.info.headerBits || ''; info.headerHash = before.info.headerHash || '';
      card.info = info;
      var rec = Object.assign({}, before.record || {}, { set: true, unit: s.unit === 'usd' ? 'usd' : 'sat', limit: 0, refundKey: '', mint: s.mint,
                                                         design: /^[A-Z0-9]{3}$/.test(String(s.design || '')) ? String(s.design) : '', designKnown: true,
                                                         budget: CARD_BUDGET_DEFAULT, windowOff: CARD_WINDOW_OFF === 1, noPinStart: 0 });
      delete rec.factory;
      card.record = rec;
      card.design = rec.design;
      if (s.out && Array.isArray(s.out.keysets)) card.keysets = s.out.keysets;
      card.slots = (before.slots || []).slice();
      card.pieces = card.slots.filter(function (x) { return x.state === 'unspent'; });
      delete card.units;
      cardSortUnits(card);
      card.balance = 0;
      card.day = cardDayOf(info);
      card.tap = cardTapOf(info);
      card.noPin = cardNoPinOf(info);
      var newest = headerKept();
      card.clockAhead = (info.headers && newest && info.now > Number(newest.time) + HEADER_SKEW) ? info.now - Number(newest.time) : 0;
      lastCardRead = { key: card.key, info: card.info, at: Date.now() };
      return card;
    });
  }

  /* ---- the card's certificate (2.3, CERT_READ; the certificate profile of the card program) --------------------------------------
   *
   * Who made a card, read off it and checked here: the container (CCP-CERT, version 01, form 01 for one card or 02 for a batch, at most
   * 1,024 bytes), its one line of statement in exact grammar, the batch's leaf folded up its path to the top, the issuer's signature,
   * and the applet the card answers in this tap. The verdict is one of
   *   'certified'    an issuer this phone trusts (`CARD_CERT_ISSUERS`) signed it, for this card's key, applet and build;
   *   'diy'          no certificate at all, or one from an issuer this phone does not trust (`maker` is its key's short print):
   *                  a card anyone could have made, which its holder may take on after a warning;
   *   'unsupported'  a certificate naming a trusted issuer that does not check out: not a card we stand behind.
   * The check runs only where CARD_CERT_CHECK is on (`cardCertCheck`). With it off, as in this build, no card is read for it and none
   * is refused. Nothing here ever stops money coming off a card. */
  var CARD_CERT_CHECK = false;
  /* The issuers this phone trusts, by issuer ID: { keys: [x-only keys, 64 hex], builds: { applet (4 hex): [load file hashes] } }. */
  var CARD_CERT_ISSUERS = /** @type {Object<string, {keys: Array<string>, builds: Object<string, Array<string>>}>} */ ({});
  var CARD_CERT_MOST = 1024;
  var CARD_CERT_TAG = 'CashuCard/cert/1', CARD_CERT_LEAF = 'CashuCard/cert-leaf/1';
  var CARD_CERT_LINE = /^cashu-card-cert\/1 issuer=([a-z0-9.-]{1,32}) form=(card key=(0[23][0-9a-f]{64})|batch top=([0-9a-f]{64})(?: count=([1-9][0-9]{0,4}))?) applet=([0-9a-f]{4}) build=([0-9a-f]{64}) date=([0-9]{4}-[0-9]{2}-[0-9]{2}) scheme=([a-z0-9]+)$/;

  /* The container, parsed exactly (null for anything else): { form, key | (index, path, top), line, sig, chain }, all hex but `line`. */
  function cardCertParse(hex) {
    var h = String(hex || '').toLowerCase();
    if (!/^([0-9a-f]{2})+$/.test(h) || h.length / 2 > CARD_CERT_MOST) return null;
    var at = 0;
    var take = function (n) { if (at + n * 2 > h.length) throw new Error('short'); var v = h.substr(at, n * 2); at += n * 2; return v; };
    var num = function (n) { return parseInt(take(n), 16); };
    try {
      if (take(8) !== hexOf(cardAscii('CCP-CERT')) || take(1) !== '01') return null;
      var form = num(1), got = { form: form };
      if (form === 1) {
        got.key = take(33);
        if (!/^0[23]/.test(got.key)) return null;
      } else if (form === 2) {
        got.index = num(2);
        var depth = num(1);
        if (depth > 16 || got.index >= Math.pow(2, depth)) return null;
        got.path = [];
        for (var i = 0; i < depth; i++) got.path.push(take(32));
        got.top = take(32);
      } else return null;
      var n = num(2), line = take(n);
      got.line = String.fromCharCode.apply(null, cardBytesOf(line));
      got.sig = take(num(2));
      got.chain = take(num(2));
      if (at !== h.length) return null;
      return got;
    } catch (e) { return null; }
  }
  /* The statement's fields, or null where the line is not exactly one. */
  function cardCertLine(line) {
    var m = CARD_CERT_LINE.exec(String(line || ''));
    if (!m) return null;
    return { issuer: m[1], form: m[3] ? 'card' : 'batch', key: m[3] || '', top: m[4] || '', count: m[5] ? Number(m[5]) : 0,
             applet: m[6], build: m[7], date: m[8], scheme: m[9] };
  }
  /* A batch's top from a card's key, its leaf's index and the path up from its sibling. */
  function cardCertFold(keyHex, index, path) {
    var node = sha256([0].concat(cardAscii(CARD_CERT_LEAF), cardBytesOf(keyHex)));
    for (var i = 0; i < path.length; i++) {
      var other = cardBytesOf(path[i]);
      node = ((index >> i) & 1) ? sha256([1].concat(other, node)) : sha256([1].concat(node, other));
    }
    return hexOf(node);
  }
  /* The issuer's signature over the line, by one of `keys` (x-only). Only bip340 is known here: any other scheme does not check out. */
  function cardCertSigned(line, sigHex, scheme, keys) {
    if (scheme !== 'bip340' || !cardHexOk(sigHex, 64)) return false;
    var tag = sha256(cardAscii(CARD_CERT_TAG));
    var digest = new Uint8Array(sha256(tag.concat(tag, cardAscii(line))));
    return (keys || []).some(function (k) {
      try { return /^[0-9a-f]{64}$/.test(k) && window.CashuTS.schnorrVerifyDigest(sigHex, digest, '02' + k) === true; } catch (e) { return false; }
    });
  }
  /* The verdict on a card from its container (hex, '' where none is sealed), the key it gave in this tap and the applet it answers (4
   * hex), against the trusted issuers (`issuers`, CARD_CERT_ISSUERS where not given). Resolves { kind, issuer, maker, why }. */
  function cardCertVerdict(containerHex, cardKey, applet, issuers) {
    var trusted = issuers || CARD_CERT_ISSUERS;
    if (!containerHex) return { kind: 'diy', issuer: '', maker: '', why: 'none' };
    var c = cardCertParse(containerHex);
    var st = c && cardCertLine(c.line);
    // a container or a line that is not one: nobody can say who made it, and no trusted issuer stands behind it
    if (!c || !st) return { kind: 'diy', issuer: '', maker: '', why: 'unread' };
    var mine = Object.prototype.hasOwnProperty.call(trusted, st.issuer) ? trusted[st.issuer] : null;
    var maker = c.chain ? hexOf(sha256(cardBytesOf(c.chain))).slice(0, 16) : '';
    if (!mine) return { kind: 'diy', issuer: st.issuer, maker: maker, why: 'issuer' };
    var who = st.issuer;
    var bad = function (why) { return { kind: 'unsupported', issuer: who, maker: maker, why: why }; };
    if ((c.form === 1) !== (st.form === 'card')) return bad('form');
    if (c.form === 1 && (c.key !== st.key || c.key !== String(cardKey || '').toLowerCase())) return bad('key');
    if (c.form === 2 && (c.top !== st.top || cardCertFold(String(cardKey || '').toLowerCase(), c.index, c.path) !== c.top)) return bad('leaf');
    if (st.applet !== String(applet || '').toLowerCase()) return bad('applet');
    if (((mine.builds || {})[st.applet] || []).indexOf(st.build) < 0) return bad('build');
    if (!cardCertSigned(c.line, c.sig, st.scheme, mine.keys)) return bad('signature');
    return { kind: 'certified', issuer: st.issuer, maker: maker, why: '' };
  }
  /* CERT_READ in this tap: P1 = FF, then the pages. Resolves the container's hex, '' where none is sealed. */
  function cardCertRead(t) {
    return t.ask(cardCommand(CARD_INS.certRead, 0xff, '', 4)).then(function (r) {
      if (r.sw === '6a88' || (r.sw === '9000' && r.data.substr(0, 2) === '00')) return '';
      if (r.sw !== '9000' || r.data.length !== 8) throw cardRefused(r.sw, 'its certificate');
      var length = parseInt(r.data.substr(4, 4), 16);
      if (!(length > 0 && length <= CARD_CERT_MOST)) return '';
      var pages = [];
      for (var p = 0; p * 256 < length; p++) pages.push(p);
      return pages.reduce(function (got, p) {
        return got.then(function (so) {
          return t.want(cardCommand(CARD_INS.certRead, p, '', 0), 'its certificate').then(function (d) { return so + d; });
        });
      }, Promise.resolve('')).then(function (all) { return all.slice(0, length * 2); });
    });
  }
  /* The check at set-up and before money is locked to a card (where CARD_CERT_CHECK is on): the verdict for the card in this tap, whose
   * key was proved in it (`card.proved`). Resolves { kind: 'off' } with the switch off and reads nothing. With it on, a card a trusted
   * issuer's certificate does not stand behind is refused (`unsupported`); a DIY card goes on only where `diyOk` (its holder said yes
   * to the warning). */
  function cardCertCheck(t, card, diyOk) {
    if (!CARD_CERT_CHECK) return Promise.resolve({ kind: 'off' });
    if (!card || !card.proved) return Promise.reject(cardError('unsupported', 'This card didn’t pass our check, so we won’t set it up or add money to it. You can still take any money off it.'));
    var applet = cardByte(String(card.info.version || '').split('.')[0]) + cardByte(String(card.info.version || '').split('.')[1]);
    return cardCertRead(t).then(function (hex) {
      var v = cardCertVerdict(hex, card.key, applet);
      card.cert = v;
      if (v.kind === 'unsupported') {
        console.warn('[foxy] card: its certificate from ' + v.issuer + ' did not check out (' + v.why + ')');
        throw cardError('unsupported', 'This card didn’t pass our check, so we won’t set it up or add money to it. You can still take any money off it.');
      }
      if (v.kind === 'diy' && !diyOk) throw cardError('diy', 'This is a DIY card. We can’t check who made it.', { maker: v.maker });
      return v;
    });
  }

  /* The n a c is, by these words (native, the card held), 0 for none; null where native could not say. */
  function cardOwnerCFind(cardKey, cHex) {
    return nativeJson('cardOwnerC', { key: cardKey, c: cHex }, CARD_OWNER_C_MS).then(function (j) {
      var n = Number(j && j.n);
      return Number.isInteger(n) && n >= 0 ? n : null;
    }, function () { return null; });
  }
  /* The c of an n by these words, with no card: what a phone restored from them works a card's c out from. Resolves 64 hex, or ''. */
  function cardOwnerCDerive(cardKey, n) {
    return nativeJson('cardOwnerC', { key: cardKey, n: n }, CARD_OWNER_C_MS).then(function (j) {
      var c = String((j && j.c) || '').toLowerCase();
      return cardHexOk(c, 32) ? c : '';
    }, function () { return ''; });
  }
  // a card on file claimed with its c from these words (or claimed so in this session): its c must be one of theirs
  function cardOwnerCClaimed(cardKey) {
    var row = cardsOnFile()[cardKey];
    return !!cardClaimedWithC[cardKey] || !!(row && row.ownerC);
  }
  // the n the card's c is at, on its row on file
  function cardOwnerCNote(cardKey, n) {
    var files = cardsOnFile();
    if (!files[cardKey]) return;
    files[cardKey] = Object.assign({}, files[cardKey], { ownerC: n });
    delete files[cardKey].noWordsC;
    try { save(CARDS, files); } catch (e) {}
  }
  /* A card this phone owns, with this phone's refund key, whose c no n of these words gives: one claimed with a c it drew itself (set up
   * before its c came from the words, or a seal left out at its set-up). Its dated money comes back to a phone restored from the words
   * only while the card is still there to read its c from. The card takes an owner's c only at a claim or a hand-over, never at a visit,
   * and a hand-over wants it empty and asks its PIN again, so it cannot be sealed in place: it is marked (`noWordsC` on its row), and its
   * screen and its tile on MY CARDS say so (`fcNoWordsC`, `myCardWarn`) until it is reset and set up again. */
  function cardNoWordsCMark(cardKey) {
    var files = cardsOnFile();
    var row = files[cardKey];
    if (!row || row.noWordsC || (row.ownerC && row.ownerC !== 'claimed')) return;
    files[cardKey] = Object.assign({}, row, { noWordsC: Date.now() });
    try { save(CARDS, files); } catch (e) {}
    console.warn('[foxy] card: its secret was not made from this phone\u2019s words; its owner is told');
  }
  /* At the owner's read (`cardSecretCheck`), once a session: a card on file with this phone's refund key and no n noted for its c is
   * held to the words now, from the c held for it. An n found is noted (a restored phone works c out from it); none is marked. Native that
   * cannot say leaves it for the next read. Never fails the read. */
  function cardOwnerCSettle(cardKey, cHex) {
    var row = cardsOnFile()[cardKey];
    if (!row || !/^0[23][0-9a-f]{64}$/.test(String(row.refundKey || '')) || row.noWordsC) return Promise.resolve();
    var n0 = Number(row.ownerC);
    if (Number.isInteger(n0) && n0 > 0) return Promise.resolve();
    return cardOwnerCFind(cardKey, cHex).then(function (n) {
      if (n && n > 0) cardOwnerCNote(cardKey, n);
      else if (n === 0) cardNoWordsCMark(cardKey);
    });
  }

  /* On the holder's own read (the owner's grant in this tap), the secret this phone holds for the card held to the card's keys for the
   * date 0 once a session, and read again where it holds none or the card answers other keys (a reset, a new owner since). Never fails
   * the read but for a card that leaves: what is not read here is learnt from the card when it is needed. */
  var cardSecretsChecked = {};
  /* (A card with no refund key, cash, takes undated pieces alone, which nothing takes back: its keys for the date 0 are learnt from the
   * card in this read, GROUP_KEYS, for this session's loads, and no secret is kept for it.) */
  function cardSecretCheck(t, card) {
    var row = cardsOnFile()[card.key];
    var R = String((card.record && card.record.refundKey) || '').toLowerCase();
    if (cardSecretsChecked[card.key]) return Promise.resolve();
    if (!R && card.record && card.record.mint && !card.record.factory) {
      return cardGroupKeys(t, card, 0).then(function () { cardSecretsChecked[card.key] = true; }, function (e) {
        if (e && e.card === 'gone') throw e;
      });
    }
    if (!row || !R || String(row.refundKey || '').toLowerCase() !== R) return Promise.resolve();
    return cardSecretsLoad(card.key).then(function () {
      // (from the secret held itself, never from what a tap learnt: that is the card's word, and is what this is held to)
      var held = cardSecretsHeld[card.key] || [];
      var top = held.length ? held[held.length - 1] : null;
      var mine = null;
      if (top && !cardSecretsStale[card.key]) { try { mine = cardKeysFrom(card.key, top.c, R, 0); } catch (e0) { mine = null; } }
      return cardGroupKeys(t, card, 0, true).then(function (zero) {
        // held to the card in this tap: trusted again, and what was learnt before is let go
        if (mine && mine.key === zero.key) {
          delete cardSecretsUnsure[card.key]; delete cardSecretsStale[card.key]; cardKeysDrop(card.key);
          return cardOwnerCSettle(card.key, top.c).then(function () { return ''; });
        }
        if (mine) {
          console.log('[foxy] card: its keys are not the ones this phone holds its secret for; its secret is read again');
          cardSecretStale(card.key);
        }
        /* c read again, and held to the keys the card said for the date 0 in this tap. Where it does not open to them (the card's answer
         * was changed in the tap, say) the card is not trusted with any c until a later read holds one to it: nothing is locked for it. */
        return cardSecretTake(t, card, zero).then(null, function (e2) {
          if (!(e2 && e2.card === 'gone')) cardSecretUnsure(card.key);
          throw e2;
        });
      }, function (e) {
        /* Not said (refused, cut short, a length that is not its keys', not P + t·G): the secret held is not known to be the card's, and is
         * never taken for it. No new load is locked with it in this session until the card says keys that match it. */
        cardSecretUnsure(card.key);
        throw e;
      });
    }).then(function () {
      cardSecretsChecked[card.key] = true;
    }, function (e) {
      if (e && e.card === 'gone') throw e;
      console.warn('[foxy] card: its secret could not be read in this tap: ' + ((e && e.message) || e));
    });
  }

  /* ---- a limit lifted for a withdrawal, and put back -----------------------------
   *
   * Taking money off a card the holder owns is not stopped by the day's limit: in
   * the same tap the phone lifts the limit with its proof, spends, and puts the
   * old limit back, even when the spending fails part way. The old limit is
   * written down before it is lifted, so that a tap that ends between the two
   * leaves a note, and the next tap of this phone puts it back
   * (`cardLookHere`'s restore). */
  var CARD_LIFTED = 'foxy.flashcard.lifted';
  function cardLiftedAll() {
    var o = load(CARD_LIFTED, {});
    return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
  }
  function cardLiftNote(cardKey, limit, tap) {
    var all = cardLiftedAll();
    var day = Number(limit) || 0, one = Number(tap) || 0;
    if (day > 0 || one > 0) all[cardKey] = { limit: day, tap: one, at: Date.now() }; else delete all[cardKey];
    mustSave(CARD_LIFTED, all);
  }

  /* Every place on the card that is not empty, as `cardSlotOf` gives them (a
   * spent place is `{ state: 'spent', i }` only). GET_PIECES says it all in a
   * page for each three pieces; a card that does not know that command (an
   * older applet), or whose answer to it is anything but a page, is read the old
   * way, the states and then each place in turn. Nothing is asked when `info`
   * says the card holds nothing. */
  /* `brief`: the card's short listing, for a till that is about to choose a
   * few pieces: for each unspent place its keyset, amount and date and no
   * more (sixteen bytes where the whole piece is eighty-one, so fourteen
   * places to a command where the whole form has three). A place read that
   * way has no nonce and no C (`bare`), and the ones chosen are asked for
   * whole before anything is signed (`cardFill`). */
  function cardSlotsRead(t, info, brief) {
    var slots = [];
    var expect = info.unspent + info.spent;
    if (!expect) return Promise.resolve(slots);
    var end = cardPlaces(info);
    if (brief) {
      var turns = 0;
      var page = function (from) {
        // a card of more than sixty-four places has a shorter listing still (`cardShortOf`)
        return t.want(cardCommand(CARD_INS.pieces, from, '', 0, info.wide ? 3 : 1), 'to list what it holds').then(function (d) {
          var got = info.wide ? cardShortOf(d, from, end) : cardBriefOf(d, from);
          got.slots.forEach(function (x) { slots.push(x); });
          turns += 1;
          if (got.next >= end || turns >= end) return slots;
          return page(got.next);
        });
      };
      return page(0);
    }
    var oldWay = function () {
      return t.want(cardCommand(CARD_INS.slots, 0, '', 0), 'to list what it holds').then(function (d) {
        var walk = Promise.resolve();
        for (var i = 0; i * 2 < d.length; i++) {
          if (d.substr(i * 2, 2) === '00') continue;
          (function (at) {
            walk = walk.then(function () { return t.want(cardCommand(CARD_INS.proof, at, '', 0), 'to show a piece'); }).then(function (hex) {
              var slot = /** @type {any} */ (cardSlotOf(hex));
              slot.i = at;
              slots.push(slot);
            });
          })(i);
        }
        return walk;
      });
    };
    var pages = 0;
    var more = function (from) {
      return t.ask(cardCommand(CARD_INS.pieces, from, '', 0)).then(function (r) {
        if (r.sw !== '9000') {
          // the first page refused: an applet without it, read the old way. A page after the first has no old way to go back to
          if (from === 0 && !slots.length) return oldWay();
          throw cardRefused(r.sw, 'to show what it holds');
        }
        var page = cardPageOf(r.data, from, info);
        page.slots.forEach(function (x) { slots.push(x); });
        pages += 1;
        if (page.next >= end || pages >= end) return null;
        return more(page.next);
      });
    };
    return more(0).then(function () { return slots; });
  }

  /* Read everything a card says with no PIN: what it is, its key (and that it
   * holds that key), its record, and every piece on it. The card is told the
   * time first (every tap does), so what it says of its day is what it will act
   * on: in the newest block header this phone
   * has, if the card's clock is behind it, and in the phone's own time as a note
   * (`cardClock`), after it has said what its clock reads.
   *
   * The key is proved, not taken on the card's word: the card signs this
   * phone's sixteen random bytes with sixteen of its own (AUTH). A reader's
   * copy of what GET_PROOF gives is everything about a card but its key, so
   * without this a pretend card could show another card's balance. It is the
   * card's slowest answer (the card's own Schnorr signature, most of a second),
   * so a read that only goes on to be paid by the card leaves it out
   * (`opts.noAuth`): there the card's signatures are proof enough of its key,
   * because every piece it signs is checked against that key before anything is
   * kept, and the mint's swap is what says paid. `card.proved` says whether
   * the key was proved here.
   *
   * `opts.real`: the card's own screen is reading it (and nothing a payment does): on a card of
   * software 1.20, read whole, the mint's proof is asked for each piece this phone does not
   * know to be real (`cardProofsRead`), to be checked afterwards (`cardRealCheck`).
   *
   * `opts.mine`: this phone's own reading of a card, for its holder's screen and
   * for what only an owner does. The card is asked whether this phone is its
   * owner (`card.mine`, by the grant to load, which also lets this tap load with
   * no PIN); and a limit that an earlier tap lifted and did not put back is put
   * back now. */
  /* The last card any flow read here: its key and what it is (`info`), for the app to know the card in hand off its own screen. */
  var lastCardRead = null;

  /* While a card's sheet is up (`cardSession`, from the sheet asked for until the card is let go or the tap has settled), the
   * page's own background work waits (`cardAfter`): the held quote sweep, the inboxes opened again on a return, the small-change
   * top-up. Every command to the card and every answer from it rides the one thread that work also runs on, and a tap made
   * just after Foxy came back took 2 to 4 times as long a command as one made with the phone settled (2026-11-06). The work
   * waiting runs once the last sheet is down, each in a turn of its own. */
  var cardSheets = 0;
  var cardAfterQ = [];
  function cardSheetUp() { return cardSheets > 0; }
  function cardAfter(fn) {
    if (typeof fn !== 'function') return;
    if (!cardSheets) { fn(); return; }
    cardAfterQ.push(fn);
  }
  function cardSheetDown() {
    cardSheets = Math.max(0, cardSheets - 1);
    if (cardSheets) return;
    cardFreeDrain();
    cardAfterQ.splice(0).forEach(function (fn) { setTimeout(function () { try { fn(); } catch (e) {} }, 0); });
  }

  /* What the card says on being chosen, two bytes: its major and its minor. The phone reads a card that says 02 03 or later of
   * major 02 (a later minor adds to the commands and fields and takes none away), and any minor of major 03 (software 3.0, the
   * card program's D205: a reader takes every minor of a major it was built for): 'known'. 02 00 to 02 02 are cards that finish
   * no change of their own as this phone does, and are 'old': this card needs an update. Any other answer is no card ('').
   * A card that does not know the name at all (6A82) is 'old' as well, and the caller says so. */
  var CARD_MINOR_LEAST = 0x03;
  function cardSoftwareKnown(answer) {
    var a = String(answer || '');
    if (/^03[0-9a-f]{2}$/.test(a)) return 'known';
    if (!/^02[0-9a-f]{2}$/.test(a)) return '';
    return parseInt(a.substr(2, 2), 16) >= CARD_MINOR_LEAST ? 'known' : 'old';
  }
  /* The major a card read here answers as (its GET_INFO's first byte, `info.version` "3.0" or "2.3"): 3 for software 3.0, whose
   * payments are held to the rules a payment the card may have signed is kept by (`cardKeepsClaims`); 2 for 2.3. */
  function cardMajor(card) {
    var v = String((card && card.info && card.info.version) || '').split('.')[0];
    return Number(v) || 0;
  }
  function cardIs30(card) { return cardMajor(card) === 3; }
  var CARD_OLD_WORDS = 'This card runs older software that Foxy doesn\u2019t work with anymore. Nothing on it was touched.';

  function cardLook(link, opts) {
    var o = opts || {};
    var t = cardTalk(link);
    var card = /** @type {any} */ ({ proved: false });
    /* How long each part of the read took, for the one line the log gets of
     * it: times and nothing else. A read that has grown slow says where. */
    var began = Date.now(), last = began, took = [];
    var mark = function (name) { var now = Date.now(); took.push(name + ' ' + (now - last)); last = now; };
    var said = function (c) {
      /* The card's software, and its design where the read has it, close the line: so a log can say which card was read. */
      var kind = (c && c.info && c.info.version ? ', software ' + c.info.version : '') + (c && c.design ? ', design ' + c.design : '');
      try { console.log('[foxy] card: read in ' + (Date.now() - began) + ' ms (' + took.join(', ') + kind + ')'); } catch (e) {}
      betaStep('card.read', began, 'ok', { card: betaCardSoftware(c && c.info && c.info.version) });
      return c;
    };
    /* Within one tap the card is told the time once, and its key is asked for
     * once: a second read in the same tap (a write's look after it, say) has
     * both from the first (`link.one`, which a sheet of the phone has and
     * nothing else does, and which a re-tap empties: a card that has left the
     * field has not been told this time it is powered up). */
    var one = (link && link.one) || null;
    var chosenMajor = 0;
    return t.ask('00a40400' + cardByte(CARD_AID.length / 2) + CARD_AID + '00').then(function (r) {
      /* only the software this phone knows (`cardSoftwareKnown`): a card that needs an update, and anything that is no card, are asked
       * nothing more */
      if (r.sw === '6a82') throw cardError('needs-update', CARD_OLD_WORDS);
      var kind = r.sw === '9000' ? cardSoftwareKnown(r.data) : '';
      if (kind === 'old') throw cardError('needs-update', CARD_OLD_WORDS);
      if (kind !== 'known') throw cardError('not-a-card', 'That is not a Foxy card.');
      chosenMajor = parseInt(String(r.data).substr(0, 2), 16);
      mark('chosen');
      return 0;
    }).then(function () {
      mark('time');
      // P1 = 4: everything it says, its limits, its book and when its no-PIN window began among them
      return t.want(cardCommand(CARD_INS.info, 4, '', 0), 'to say what it is');
    }).then(function (d) {
      card.info = cardInfoOf(d);
      // (what it said on being chosen and what it says it is are the one software: a card that says two is no card this phone reads)
      if (cardMajor(card) !== chosenMajor) throw cardError('not-a-card', 'That is not a Foxy card.');
      /* Format 4, and 5 from a card that holds a keyset of both units, whose secrets are format 4's; any other format is a kind this
       * phone does not know. */
      if (card.info.format !== CARD_FORMAT_ALL && card.info.format !== CARD_FORMAT_UNITS) {
        throw cardError('not-a-card', 'That card is a kind this Foxy does not know.');
      }
      mark('what it is');
      // the phone's time as a note, and the newest block header if the card's clock is behind it
      return cardClock(t, card, one, o);
    }).then(function (clock) {
      if (clock) mark('clock');
      if (one && one.key) return one.key;
      return t.want(cardCommand(CARD_INS.key, 0, '', 0), 'to give its key');
    }).then(function (d) {
      if (!cardHexOk(d, 33) || !/^0[23]/.test(d)) throw cardError('not-a-card', 'That card\u2019s key is not a key.');
      card.key = d;
      // the last card read, whatever the flow: the app's PIN-first rule for a change or a load asks it (`cardLastRead`)
      lastCardRead = { key: card.key, info: card.info, at: Date.now() };
      if (one) one.key = d;
      mark('key');
      if (link && link.one && link.one.proved === card.key) { card.proved = true; return null; }
      if (o.noAuth) return null;
      /* Proved once in this sheet, a key is not proved again in it (`link.one`,
       * which a session of the phone's sheet has and nothing else does). The
       * proof is the card's slowest answer, most of a second and often two,
       * and a tap that writes used to ask for it before the write and again
       * after: the same card, in the same session, with the same key. A card
       * that has signed a payment here has proved it too (`cardProvedHere`).
       * (Looked at above, before this read's own leave to skip the proof.) */
      var mine = new Uint8Array(16);
      window.crypto.getRandomValues(mine);
      card._nonce = hexOf(mine);
      return t.want(cardCommand(CARD_INS.auth, 0, card._nonce, 80), 'to prove it is the card').then(function (a) {
        if (!cardHexOk(a, 80)) throw cardError('not-a-card', 'That card could not prove it is the card it says it is.');
        var tag = sha256(cardAscii(CARD_AUTH_LABEL));
        var said = tag.concat(tag, Array.prototype.slice.call(bytesOfHex(card._nonce)),
                              Array.prototype.slice.call(bytesOfHex(a.slice(0, 32))), Array.prototype.slice.call(bytesOfHex(card.key)));
        var good = false;
        try { good = window.CashuTS.schnorrVerifyDigest(a.slice(32), new Uint8Array(sha256(said)), card.key) === true; } catch (e) { good = false; }
        delete card._nonce;
        if (!good) throw cardError('not-a-card', 'That card could not prove it is the card it says it is.');
        card.proved = true;
        cardProvedHere(link, card.key);
        cardProvedAt[card.key] = Date.now();
      });
    }).then(function () {
      if (!o.noAuth) mark('proof');
      return t.want(cardCommand(CARD_INS.card, 0, '', 0), 'to give its record');
    }).then(function (d) {
      card.record = cardRecordOf(d);
      /* `recordSet`: the card's own word that it has a record, which its rules go by (from 1.22 a PIN put on a card with a record
       * is kept, and a new one wants it given). A record the card maker wrote (`cardFactoryRecord`: its design and no mint) is no
       * set-up and names no mint: the card reads as new, in the design it was printed in, and set-up writes its record over it. */
      card.info.recordSet = !!card.info.hasRecord;
      if (card.info.hasRecord && !card.info.owner && cardFactoryRecord(card.record)) {
        card.info.hasRecord = false;
        card.info.setUp = false;
        card.record.mint = '';
        card.record.factory = true;
      }
      // the screen behind the sheet draws the card as itself from here on
      try { if (FoxyWallet._card) FoxyWallet._card({ stage: 'seen', text: '', design: card.record.design || '' }); } catch (e) {}
      // the card says its clock's proof in its record: the hardest difficulty it has taken, and the hash of the last header
      card.info.headerBits = card.record.headerBits; card.info.headerHash = card.record.headerHash;
      // the design the card names for its face
      card.design = card.record.design || '';
      mark('record');
      /* Its table of keysets (GET_CARD P1 = 2): on format 5, a keyset of the other unit in it, before a piece can be counted; and on
       * its holder's own reading (`o.mine`), whatever its format, for which keysets it knows the keys of (`keys`); and before a write under
       * the PIN (`o.table`), which teaches the card the keysets it was not taught (`cardTeachKeys`). */
      /* (not for all of a card taken off by its holder, `o.noTable`: no change is made in that tap, so no keyset is chosen for it, and a
       * write after it in the same tap reads the table itself, `cardTeachKeys`) */
      if (card.info.format !== CARD_FORMAT_UNITS && !(o.mine && !o.noTable) && !o.table) return null;
      return t.want(cardCommand(CARD_INS.card, 2, '', 0), 'to give its table of keysets').then(function (d2) {
        var table = cardTableOf(d2);
        // every entry, with whether the card knows its keyset's keys (`keys`); the pieces are sorted by it only on format 5
        card.keysets = table.list;
        if (card.info.format === CARD_FORMAT_UNITS) card.table = table;
        mark('table');
      });
    }).then(function () {
      /* (2.3: the card's inbox name for this week, where it has an owner and this phone is not it, for money sent to it for pickup:
       * INBOX, no PIN, 08j-card-delivery.js `cdInboxRead`) */
      return cdInboxRead(t, card);
    }).then(function () {
      // the card's secret this phone holds for it, from the keychain once a session: the keys of its pieces' dates (`cardSecretsLoad`)
      return cardSecretsLoad(card.key);
    }).then(function () {
      /* The brief listing, where the caller is a till about to choose pieces
       * (`o.brief`) and the card has it. Not where this phone holds anything
       * of this card's that is told by a piece's nonce: a signature it asked
       * for and never saw (`cardAskedBack`), or a payment held from a tap cut
       * short. Those are settled by which pieces are still on the card. */
      /* `o.short`: a read that is about to write and has no use for what is
       * on the card but what it comes to (a till putting change back), on a
       * card of 128 places, where the whole listing of a deep drawer is
       * thirty commands and the short one is one. */
      card.bare = !!(((o.brief && card.info.quick) || (o.short && card.info.wide)) && !cardNoncesWanted(card.key));
      // a read that would have been short and is whole instead says why: the log is what shows a tap that reads more than it needs
      if (!card.bare && ((o.brief && card.info.quick) || (o.short && card.info.wide))) {
        var askedRows = cardStore(CARD_SWAPS).filter(function (r) { return r && r.asked && r.asked.card === card.key; }).length;
        var heldRows = cardStore(CARD_TAKEN).filter(function (r) { return r && r.resume && r.card === card.key; }).length;
        console.log('[foxy] card: read whole where a short read would do: ' + askedRows + ' signature(s) asked of this card and not settled, ' + heldRows + ' payment(s) held from a tap cut short');
      }
      return cardSlotsRead(t, card.info, card.bare);
    }).then(function (slots) {
      mark('pieces');
      card.slots = slots;
      // what each place held, read whole in this time in the field: a used place's piece later in it is known from this (`cardFreeSpent`)
      cardPlacesNote(t, card.key, slots);
      card.pieces = card.slots.filter(function (x) { return x.state === 'unspent'; });
      // (what is on it already is not offered again as money waiting for it: 08j-card-delivery.js `cdNoteOnCard`)
      cdNoteOnCard(card);
      // a card of 1.23: its pieces by unit (`card.units`)
      cardSortUnits(card);
      /* And on its holder's own reading of a card of both (`o.mine`, `o.real`), the card's own sums of each (GET_BALANCE P1 = 1), held to
       * what the table sorted: a difference is said in the log, and the pieces as sorted are what is shown. Never fails the read. */
      if (!(card.units && card.info.twoUnits && (o.mine || o.real))) return null;
      return t.ask(cardCommand(CARD_INS.balance, 1, '', 0)).then(function (r) {
        if (r.sw !== '9000') return;
        var sums;
        try { sums = cardBalancesOf(r.data); } catch (e) { return; }
        card.unitSums = sums;
        ['sat', 'usd'].forEach(function (u) {
          if (sums[u].sum !== card.units[u].balance % 4294967296 && !card.bare) {
            console.warn('[foxy] card: its own sum of ' + balanceWord(u) + ' is ' + sums[u].sum + ', and its pieces come to ' + card.units[u].balance);
          }
        });
      }, function (e) { if (e && e.card === 'gone') throw e; });
    }).then(function () {
      /* The mint's proof for each piece this phone does not know to be real, for the card's own screen (`o.real`) and nothing a payment
       * does: a read that lists the pieces whole, of a card that keeps proofs. It is kept on the piece for `cardRealCheck`, which the
       * screen calls once the card is let go; nothing is checked while the card is held. */
      /* And on that same read, the pieces in its used places (`cardSpentPlaces`), for the mint to be asked about with the rest once the
       * card is let go (`cardCheck`): what it says spent, the next write frees with nothing more asked. */
      var used = (o.real && !card.bare && card.info.spent > 0) ? cardSpentPlaces(t, card).then(function (list) {
        if (list) card.used = list;
        mark('used');
      }, function (e) { if (e && e.card === 'gone') throw e; }) : Promise.resolve();
      if (!(o.real && card.info.proofs && !card.bare)) return used.then(function () { return null; });
      /* (2.3: and the keys of each date among its pieces that this phone does not know, from the card, for the check after the tap to
       * build their secrets with: `cardKeysFor`, nothing for a card this phone holds the secret of) */
      return used.then(function () { return cardKeysFor(t, card, card.pieces); }).then(function () { return cardProofsRead(t, card); }).then(function () { mark('proofs'); }, function (e) {
        // a card that leaves is a read that failed, as ever; nothing else about the proofs is allowed to fail it
        if (e && e.card) throw e;
        console.warn('[foxy] card: its proofs could not be read:', (e && e.message) || e);
        mark('proofs');
      });
    }).then(function () {
      card.balance = card.pieces.reduce(function (n, x) { return n + x.amount; }, 0);
      /* (a card of 1.23 that holds both units: its balance is the record's unit's, as the card's own GET_BALANCE says it, and never a sum
       * across units; each unit's is in `card.units`) */
      if (card.units) card.balance = card.units[card.record.unit === 'usd' ? 'usd' : 'sat'].balance;
      card.day = cardDayOf(card.info);
      card.tap = cardTapOf(card.info);
      // software 1.16 and on: what the card signs for without its PIN, and what is left of it today
      card.noPin = cardNoPinOf(card.info);
      if (card.info.headers) {
        /* A card of 1.15 and on has been shown a block header, which no one can have made for a time that has not come, so
         * its clock cannot be ahead of the network's. This phone's newest header can be behind the card's, though (another
         * phone or a till showed the card a later block than this phone has fetched), and the card's clock is compared with
         * it instead of with this phone's own: ahead of it by more than three hours is a header too old to be this phone's
         * idea of the time. That is a line in the log and a number here, and nothing on any screen (`fcShow` leaves it out). */
        var newest = headerKept();
        card.clockAhead = (newest && card.info.now > Number(newest.time) + HEADER_SKEW) ? card.info.now - Number(newest.time) : 0;
        if (card.clockAhead) console.warn('[foxy] card: its clock is ' + card.clockAhead + ' seconds ahead of the newest block header this phone has');
      } else {
        // a card of 1.14 or before took its time from whoever signed it; this app tells none, and has nothing to compare
        card.clockAhead = 0;
      }
      if (!o.mine || !card.info.owner || card.info.locked) return said(card);
      /* Whether this phone is the owner, and a limit it lifted and did not put back */
      return cardOwnerPart(t, card, cardGrant(t, card.key), o, mark).then(function (c) { mark('log'); return said(c); });
    });
  }

  /* What an owner's read adds, its grant asked (`granted`, a promise of the card's yes): the secret held to the card's keys, the limits,
   * rate, day and no-PIN window the card says to its holder alone, a limit lifted and not put back put back, the visit's rate and limits
   * (`cardVisitLimits`), REFRESH where due, and the card's own log. `cardLook`'s `mine`, and an owner's write in a tap whose grant is
   * given already (`cardOwnerAfter`). Resolves the card. */
  function cardOwnerPart(t, card, granted, o, mark) {
    return granted.then(function (yes) {
        // (2.3: with the grant, the card's secret this phone holds held to the card's keys, and read where it holds none, `cardSecretCheck`)
        return yes ? cardSecretCheck(t, card).then(function () { return yes; }) : yes;
      }).then(function (yes) {
        card.mine = yes;
        if (yes && load(CARD_TIED, 0) !== 1) save(CARD_TIED, 1);
        /* The quicker card says its limit on one payment to its owner only,
         * with the grant just given: asked again, now that it knows this
         * phone is that. To anybody else it says none (`cardTapOf`, `hidden`). */
        if (!yes || !card.info.quick) return yes;
        return t.want(cardCommand(CARD_INS.info, cardInfoP1(), '', 0), 'to say its limit').then(function (d) {
          var again = cardInfoOf(d);
          card.info.tapLimit = again.tapLimit;
          card.info.tapSaid = true;
          // (1.23: and the rate, which the grant opens as it opens the limit)
          if (again.units && again.book) { card.info.rate = again.rate; card.info.rateSaid = true; card.info.book = again.book; }
          /* (2.3: and the day, its count and the no-PIN window's start and the loads left, which the card says to its holder alone: the read
           * before the grant was a stranger's, and said zeros) */
          ['windowStart', 'spentToday', 'noPin', 'noPinStart', 'loadsLeft', 'now'].forEach(function (k) { card.info[k] = again[k]; });
          card.day = cardDayOf(card.info);
          card.noPin = cardNoPinOf(card.info);
          card.tap = cardTapOf(card.info);
          return yes;
        });
      }).then(function (yes) {
        var note = cardLiftedAll()[card.key];
        if (!yes || !note || card.info.limit !== 0 || card.info.tapLimit !== 0) return card;
        var tapBack = card.info.tapKnown ? (Number(note.tap) || 0) : undefined;
        return cardLimitTo(t, card.key, note.limit, tapBack).then(function () {
          cardLiftNote(card.key, 0);
          // as the card has it now: the limits back, and a day and a tap begun at its clock with nothing spent
          card.info.limit = note.limit; card.record.limit = note.limit;
          card.info.windowStart = card.info.now; card.info.spentToday = 0;
          // the day's window began again, and the no-PIN allowance counts in the same window
          if (card.info.noPinKnown) card.info.noPin = { limit: card.info.noPin.limit, spent: 0 };
          if (tapBack) { card.info.tapLimit = tapBack; card.info.tapStart = card.info.now; card.info.tapSpent = 0; }
          card.day = cardDayOf(card.info);
          card.tap = cardTapOf(card.info);
          card.noPin = cardNoPinOf(card.info);
          card.restored = note.limit || tapBack || 0;
          console.log('[foxy] card: a limit lifted for a withdrawal and not put back is put back now');
          return card;
        }, function () { return card; });
      }).then(function (c) {
        mark('owner');
        /* At every visit of its owner's phone: the rate at today's price, and a bitcoin card's figures set in dollars re-pegged to the
         * sats those dollars are worth now, in one write with nobody asked (`cardVisitLimits`); then REFRESH, where the card has rolled
         * its day since the last or its clock is far past the network's (`cardRefresh`). Neither ever fails the read. */
        if (!c.mine) return c;
        return cardVisitLimits(t, c, o.price, o.rate).then(function () { mark('limits'); return cardRefresh(t, c); }).then(function () { return c; }, function (e) {
          if (e && e.card === 'gone') throw e;
          return c;
        });
      }).then(function (c) {
        /* and the card's own log, which the owner's grant opens: in every read that gives it, a holder's own taking-off too (its deferral to
         * the owner's next look was not worth its tenth of a second, the keeper's rule of 2026-11-21) */
        return cardLogRead(t, c);
      });
  }

  /* An owner's write, after it (`FoxyWallet.cardWrite`): the card as `cardAfterWrite` made it from the read before the write (`after`),
   * and what only its owner is told asked in this same selection under the grant the write gave (`cardOwnerPart`), as the owner's read
   * again would have it, with no SELECT, record, table, listing or grant asked again. Where the grant was not given in this tap, or the
   * write taught the card keysets or put a piece of a keyset its table did not list, the card is read again as its owner, as before.
   * The log says which, and how long. Resolves the card. */
  function cardOwnerAfter(t, before, after, wrote) {
    var began = Date.now();
    var listed = {};
    (before.keysets || []).forEach(function (e) { if (e && e.keyset) listed[e.keyset] = true; });
    var newSet = !!before.keysets && (wrote.pieces || []).some(function (p) { return p && !listed[p.keyset]; });
    if (!before.granted || !before.info.owner || before.info.locked || (Number(wrote.taught) || 0) > 0 || newSet || !before.keysets) {
      console.log('[foxy] card: after the write, read again as its owner (' + (!before.granted ? 'no grant in this tap' : (Number(wrote.taught) || 0) > 0 ? 'keysets taught' : 'its table changed') + ')');
      return cardLook(t.link, { mine: true, short: true });
    }
    return cardOwnerPart(t, after, Promise.resolve(true), { mine: true, short: true }, function () {}).then(function (c) {
      console.log('[foxy] card: after the write, as its owner, with no second read: ' + (Date.now() - began) + ' ms');
      return c;
    });
  }

  /* What every read the app is given ends with (`FoxyWallet.cardLook`, and the set-up's read after it, `cardSetUpAfter`): change kept for
   * the card's holder let go, what is on a card this phone can take back written down, its design, a set-up begun for its holder, and
   * ecash made for it and lost track of found again. Resolves the card. */
  function cardLookTail(link, card) {
    // change this phone kept for the card's holder, on the card now: let go (`cardStuckSettle`)
    return cardStuckSettle(link, card).then(function () {
      // a card this phone can take back: what is on it now is written down for the day it is lost
      var mine = cardsOnFile()[card.key];
      if (mine && mine.refundKey && mine.refundKey === card.record.refundKey) cardRemember(card, card.pieces, true);
      // the design it is drawn in: the card's own word where it has one, else what this phone wrote down for it at set-up
      if (!card.design) card.design = cardDesignNoted(card.key);
      // a set-up this phone began for the card's holder and did not finish (`cardSetUpFor`): the next send takes it up again
      card.forHolder = !card.info.owner && cardHolderNoted(card.key);
      // anything this phone made for this card and lost track of is found again here (`cardAdopt`)
      try { cardAdopt(card); } catch (e) { console.warn('[foxy] card: looking for ecash made for this card failed:', (e && e.message) || e); }
      return card;
    });
  }

  /* Whether this phone holds anything of this card's that only the pieces'
   * nonces can settle. */
  function cardNoncesWanted(key) {
    return cardStore(CARD_SWAPS).some(function (r) { return r && r.asked && r.asked.card === key; })
      || cardStore(CARD_TAKEN).some(function (r) { return r && r.resume && r.card === key; })
      // (3.0: change the card answered as written at a tap cut short, ended only by a read that lists it, `cardLoadChange`)
      || cardStore(CARD_OWED).some(function (r) { return r && r.card === key && Array.isArray(r.blind) && r.blind.some(function (x) { return x && x.written; }); });
  }

  /* This card has shown, in this session, that it holds its key: by AUTH, or by a
   * signature for a payment that was good for that key. */
  function cardProvedHere(link, key) {
    if (link && link.one && key) link.one.proved = key;
  }

  /* The cards whose key was proved by AUTH in this run of the app, by key, with when (kept in memory only). A set-up is begun from a
   * scan that proved the card (the first scan, before SET UP YOUR CARD), and its tap takes that proof for the same key, within
   * CARD_PROVED_KEEP, instead of asking the card again (`cardProvedLately`). */
  var cardProvedAt = /** @type {Object<string, number>} */ ({});
  var CARD_PROVED_KEEP = 30 * 60 * 1000;
  function cardProvedLately(key) {
    var at = key ? Number(cardProvedAt[key]) || 0 : 0;
    return at > 0 && Date.now() - at < CARD_PROVED_KEEP;
  }

  /* The mint's proof for each unspent piece of a card that this phone does not know to be real (`cardRealSet`), read from the card
   * with GET_DLEQ, two places to a command, and kept on the piece: `dleq: { e, s, r }` as hex, or null where the card gave none (`00`:
   * a piece loaded with no proof, a card with no room for proofs, or an answer that is not the shape of one). Checked by nobody here:
   * the card has not checked it and this does not either (`cardRealCheck`). Resolves how many proofs there were. A card that leaves
   * rejects, as it does in any read. */
  function cardProofsRead(t, card) {
    var had = cardRealSet(card.key);
    var want = (card.pieces || []).filter(function (x) { return x && !had[String(x.nonce)] && Number.isInteger(x.i); });
    var got = 0;
    var walk = Promise.resolve();
    for (var from = 0; from < want.length; from += 2) {
      (function (two) {
        walk = walk.then(function () {
          return t.ask(cardCommand(CARD_INS.dleq, two[0].i, '', 0, two.length > 1 ? two[1].i : 255));
        }).then(function (r) {
          var list = cardDleqParse(r.sw === '9000' ? r.data : '', two.length);
          two.forEach(function (x, k) { x.dleq = list[k]; if (list[k]) got += 1; });
        });
      })(want.slice(from, from + 2));
    }
    return walk.then(function () { return got; });
  }

  /* One answer to GET_DLEQ, for `n` places (one or two): for each, in order, `{ e, s, r }` as hex, or null where the card gave
   * none (`00`). An answer that is not whole, or has anything after the last proof, is no proof for any of them.
   * @return {Array<{e: string, s: string, r: string}|null> & {whole: boolean}} */
  function cardDleqParse(hex, n) {
    var h = String(hex || ''), at = 0, whole = true;
    var list = /** @type {Array<{e: string, s: string, r: string}|null> & {whole: boolean}} */ (/** @type {any} */ ([]));
    for (var k = 0; k < n; k++) {
      var tag = h.substr(at, 2);
      if (tag === '00') { list.push(null); at += 2; continue; }
      if (tag === '01' && h.length >= at + 194) {
        list.push({ e: h.substr(at + 2, 64), s: h.substr(at + 66, 64), r: h.substr(at + 130, 64) });
        at += 194;
        continue;
      }
      whole = false;
      break;
    }
    /* (`whole` on the list: whether the card's answer read through, so that a piece it said `00` for, no proof kept, is told from one whose
     * answer could not be read at all, `cardPayProve`) */
    if (!whole || at !== h.length) { var none = /** @type {Array<{e: string, s: string, r: string}|null> & {whole: boolean}} */ (/** @type {any} */ (Array.from({ length: n }, function () { return null; }))); none.whole = false; return none; }
    list.whole = true;
    return list;
  }

  /* What the mint's proofs on a card show of its pieces, once they have been read (`cardProofsRead`): for each unspent piece the secret is
   * built again as the card builds it (`cardSecret`), the piece's whole keyset name (`cardFullId`) and the mint's key for its amount are
   * had from this wallet, and `hasValidDleq` is asked whether that key signed it (NUT-12, with the blinding factor the card kept). A piece
   * whose nonce is in the real store already is not asked again. It answers, as a promise:
   *   'ok'        every unspent piece on the card is real, here and now (the store has them all);
   *   'fake'      a proof was read and does not verify: the card holds a piece the mint did not sign;
   *   'unproven'  none was shown fake, but not every piece is known real: one has no proof, or the mint's keys for it are not at hand
   *               (keys that are not at hand never make 'fake'), or the card was not read for them.
   * The store is cut down to the pieces on the card, and the pieces that verify are written down as real. Null for a read that lists
   * no nonces (`bare`) and for a card that keeps no proofs, which say nothing. A few pieces at a time, with the page let breathe between, since each takes a little time
   * of its own and a card holds a hundred and twenty-eight. One line in the log: how many were proven, had no proof, and failed (never
   * a secret, a nonce or a point). Never rejects. */
  function cardRealCheck(w, card) {
    var CT = window.CashuTS;
    // a card that keeps no proofs, or a read that lists no nonces, has nothing to say
    if (!card || !card.key || card.bare || !Array.isArray(card.pieces) || !(card.info && card.info.proofs)) return Promise.resolve(null);
    var began = Date.now();
    var pieces = card.pieces;
    // the list is cut down to the pieces on the card now, before the work, so that a piece a write notes while it goes on is not cut with it
    try { cardRealNote(card.key, [], pieces.map(function (x) { return String(x.nonce); })); } catch (e0) {}
    var had = cardRealSet(card.key);
    var found = [], proven = 0, none = 0, away = 0, fake = 0, checked = 0;
    var one = function (x) {
      if (had[String(x.nonce)]) { proven += 1; return; }
      var d = cardDleqOf(x.dleq);
      // none read, or an answer that is not a whole proof: a piece with no proof is not shown real, and is not shown fake either
      if (!d) { if (x.dleq) fake += 1; else none += 1; return; }
      var id = '', ks = null, key = '', secret = '';
      try {
        id = cardFullId(w, x.keyset);
        ks = id ? keysetFor(w, id) : null;
        key = (ks && ks.keys) ? String(ks.keys[String(satsOf(x.amount))] || '') : '';
        secret = cardSecretOf(card, x.nonce, x.date);
      } catch (e) { key = ''; }
      if (!key) { away += 1; return; }
      var good = false;
      checked += 1;
      try { good = !!CT && CT.hasValidDleq({ id: id, amount: satsOf(x.amount), C: String(x.C), secret: secret, dleq: d }, ks, { require: true }) === true; } catch (e2) { good = false; }
      if (good) { found.push(String(x.nonce)); proven += 1; } else fake += 1;
    };
    var at = 0;
    var step = function () {
      for (var end = at + 4; at < pieces.length && at < end; at++) one(pieces[at]);
      if (at >= pieces.length) return Promise.resolve();
      return new Promise(function (go) { setTimeout(go, 0); }).then(step);
    };
    /* The keys of a keyset this wallet has not loaded (an older one of the mint's, after it has changed its keys) are asked for first,
     * where a piece that waits to be checked is of one, as the card's own change does it (`cardAskChange`): once, and not for long.
     * Keys that do not come leave those pieces unproven, and never fake. A keyset that is not this mint's has no name here (`cardFullId`)
     * and is not asked for. */
    var need = {};
    pieces.forEach(function (x) {
      if (had[String(x.nonce)] || !cardDleqOf(x.dleq)) return;
      var id = '';
      try { id = cardFullId(w, x.keyset); } catch (e) { id = ''; }
      if (id && !keysetFor(w, id)) need[id] = true;
    });
    var missing = Object.keys(need);
    var loaded = (missing.length && w && typeof w.ensureOperableKeysets === 'function')
      ? withTimeout(Promise.resolve().then(function () { return w.ensureOperableKeysets(missing); }), CARD_REAL_KEYS_MS, 'the keys of a card\u2019s keyset').then(function () {}, function () {})
      : Promise.resolve();
    return loaded.then(step).then(function () {
      try { cardRealNote(card.key, found); } catch (e) {}
      console.log('[foxy] card: its proofs: ' + proven + ' piece(s) proven (' + checked + ' checked now), ' + none + ' with no proof, ' + away
        + ' that cannot be checked here, ' + fake + ' that fail, in ' + (Date.now() - began) + ' ms');
      return fake ? 'fake' : (proven === pieces.length ? 'ok' : 'unproven');
    }).then(null, function () { return 'unproven'; });
  }

  /* The pieces a card is about to pay a phone with no route, proved before anything is asked of it: the mint's proof for each
   * (NUT-12) read from the card with GET_DLEQ, two places to a command, for the places picked and no others, and checked here
   * against the mint's keys this phone has kept. With no route the mint cannot be asked whether the pieces are its own, and
   * this is the one thing that says so. It says nothing of whether they are spent: a copy of the card could spend them
   * first, and the swap at the first connection is what finds that out (`cardKeptFailed`).
   *
   * Every piece is proved afresh, every time: the store of pieces known real (`cardRealSet`) is by nonce alone, and is not
   * trusted for money taken with no route. Each piece's secret is the card's, locked to its key with the one-signature flag,
   * and its date (which the mint's signature covers, being in the secret) is far enough off to be swapped before it.
   *
   * Resolves how many were proved. Rejects, before any PIN and before the card is asked to sign:
   *   'fake'              a proof was read and does not verify: the card holds money the mint did not sign;
   *   'offline-unproven'  a piece with no proof, keys not at hand for it, or an answer that was not whole;
   *   'renew'             a piece nearer its date than a week, by the clock with the most evidence behind it (`cardOfflineNow`).
   * A card that leaves rejects as it does in any read. One line in the log: counts and time, never a nonce or a point. */
  function cardOfflineProve(t, card, picked, w) {
    var CT = window.CashuTS;
    var began = Date.now();
    var list = (picked || []).filter(function (p) { return !!p; });
    var read = [];
    var walk = Promise.resolve();
    for (var from = 0; from < list.length; from += 2) {
      (function (two) {
        walk = walk.then(function () {
          if (!two.every(function (p) { return Number.isInteger(p.slot); })) return two.map(function () { return null; });
          return t.ask(cardCommand(CARD_INS.dleq, two[0].slot, '', 0, two.length > 1 ? two[1].slot : 255)).then(function (r) {
            return cardDleqParse(r.sw === '9000' ? r.data : '', two.length);
          });
        }).then(function (got) {
          two.forEach(function (p, k) { read.push({ p: p, d: got[k] }); });
        });
      })(list.slice(from, from + 2));
    }
    return walk.then(function () {
      var proven = 0, none = 0, away = 0, fake = 0, odd = 0, near = 0;
      // (the card's own phone, being paid by it, holds it to its own margin, as `cardUsable` did)
      var floor = cardOfflineNow(card, true) + (cardMine(card) ? cardOwnMargin() : cardDateMargin());
      read.forEach(function (x) {
        var p = x.p, d = cardDleqOf(x.d);
        // none given, or an answer that was not whole: nothing says this piece is the mint's, and nothing says it is not
        if (!d) { none += 1; return; }
        var id = String(p.id), ks = null, key = '';
        try {
          ks = keysetFor(w, id);
          key = (ks && ks.keys) ? String(ks.keys[String(satsOf(p.amount))] || '') : '';
        } catch (e) { key = ''; }
        if (!key) { away += 1; return; }
        /* Of the card's own unit: a piece of sats on a dollar card (or of dollars on a bitcoin card) is a card that was written
         * wrong, and its money is not what it says. Refused as money the mint did not sign for it. */
        if (String((ks && ks.unit) || 'sat') !== String((card.record && card.record.unit) || 'sat')) { fake += 1; return; }
        /* The lock is the card's own and the one signature's: that is what makes the signature to come this phone's alone.
         * It and the date below cannot fail as the pieces are read today (the secret is made from the card's key, and
         * `cardFill` held each place's date to the margin already); they are here so that a change to either of those
         * cannot let a piece through unasked. */
        var parts = cardSecretParts(p.secret);
        if (!parts || !cardLockedHere(card, parts) || parts.all !== true) { odd += 1; return; }
        // the date the mint signed (it is in the secret), held to the margin again
        if (parts.date && parts.date < floor) { near += 1; return; }
        var good = false;
        try { good = !!CT && CT.hasValidDleq({ id: id, amount: satsOf(p.amount), C: String(p.C), secret: String(p.secret), dleq: d }, ks, { require: true }) === true; }
        catch (e2) { good = false; }
        if (good) proven += 1; else fake += 1;
      });
      console.log('[foxy] card: offline, its pieces proved: ' + proven + ' of ' + read.length + ' proven, ' + none + ' with no proof, ' + away
        + ' with no keys here, ' + odd + ' not locked as a card locks, ' + near + ' too near their date, ' + fake + ' that fail, in '
        + (Date.now() - began) + ' ms (' + Math.ceil(read.length / 2) + ' more command(s) to the card)');
      if (fake) throw cardError('fake', 'This card holds money the mint did not sign. Nothing was taken.');
      if (near) throw cardError('renew', CARD_OFFLINE_NEAR, { stale: near });
      if (proven !== list.length || !list.length) {
        throw cardError('offline-unproven', 'This card cannot prove its money to a phone that is offline. Take this payment when this phone is online.',
                        { proven: proven, none: none + away + odd });
      }
      return proven;
    });
  }

  /* The pieces proved against the mint's keys at this page's earlier taps (`cardPayProve`), each held by everything its proof is of: the
   * keyset, the amount, the point and the secret. At most CARD_PROVED_KEPT of them, the oldest let go first; none is written anywhere. */
  var CARD_PROVED_KEPT = 512;
  var cardProvedSet = {};
  var cardProvedOrder = [];
  function cardProvedKey(p) { return [String(p.id), satsOf(p.amount), String(p.C), String(p.secret)].join('|'); }
  function cardProvedBefore(p) { return cardProvedSet[cardProvedKey(p)] === true; }
  function cardProvedNote(p) {
    var k = cardProvedKey(p);
    if (cardProvedSet[k] === true) return;
    cardProvedSet[k] = true;
    cardProvedOrder.push(k);
    while (cardProvedOrder.length > CARD_PROVED_KEPT) delete cardProvedSet[cardProvedOrder.shift()];
  }

  /* The pieces a card is about to be asked to sign for, with a route to the mint, held to the mint's keys first: the mint's proof for
   * each (NUT-12) read from the card with GET_DLEQ, two places to a command, for the places picked and no others, and checked here as
   * `cardRealCheck` checks a read. The mint takes a swap whole or not at all, so one piece it never signed, named beside real ones,
   * has the whole swap refused after the card has signed for all of them. A piece whose proof does not verify is answered here, to
   * be put aside before anything is signed (`cardTake`).
   *
   * A piece is proved again at every tap unless it was proved at an earlier one as the very piece it is now (its keyset, amount, point and
   * secret all the same: `cardProvedBefore`); the store of pieces known real (`cardRealSet`) is by nonce alone, and a nonce is no proof of the
   * piece that carries it. A card that keeps no proofs is asked nothing. A piece with no proof (`00`: loaded with none, or by a
   * build that sends none) is never named either (the keeper's rule of 2026-11-13: a piece this phone could not check is not named,
   * and the tap is refused with "try again" where it is needed): a made-up piece loaded with no proof, named beside real ones, has
   * the whole swap refused after the card has signed for all of them, and the real ones burn. It is answered in `none` where the card
   * said it keeps no proof for it (`00`), which no second try changes, and in `unread` where its answer could not be read (a refusal, or
   * one cut short), which a second try may. A piece with a
   * proof whose keyset's keys are not had here is never named: its keys are asked for, twice at the most
   * within CARD_PAY_KEYS_MS (`cardPayKeys`), and where they do not come it is answered in `away`. `done` is the places proved in
   * this tap already, by place, which are not asked for again; each place read is noted in it.
   *
   * Resolves { bad, away, none, unread }: the pieces that fail, the pieces that could not be checked for want of keys, the pieces with no
   * proof, and those whose proof could not be read, as they were given. A card that leaves rejects, as it does in any read. One line in the log: counts, commands and time,
   * never a nonce or a point. */
  function cardPayProve(t, card, picked, w, done, good) {
    var CT = window.CashuTS;
    var seen = done || {};
    // (`good`: each place proved, in this tap or before, for the caller to know what checked money the card holds)
    var proved = good || {};
    var all = (picked || []).filter(function (p) { return !!p && Number.isInteger(p.slot) && !seen[String(p.slot)]; });
    if (!all.length || !(card && card.info && card.info.proofs)) return Promise.resolve({ bad: [], away: [], none: [], unread: [] });
    var began = Date.now();
    /* A piece proved at an earlier tap is not read again: what is proved is that the mint signed this point for this secret, the amount
     * and the keyset's key, and that does not change with the tap. It is held by all of those, as they are read now, so a piece the card
     * answers differently for is a different piece and is read and proved. In memory only, and let go with the page. */
    /* Nor is a piece exactly as this phone itself put it on this card (`cardLoadedHas`: the same card, keyset, amount, point, nonce and
     * date): this phone made it from the mint's answer to its own swap, whose proof the library checked before the piece was kept (a
     * signature whose DLEQ fails never becomes a piece, 02-dleq-lock-holds-imports.js), and the keeper's rule of 2026-11-19 names such a
     * piece with no proof on the card already. Its proof on the card says nothing this phone does not know, so it is not read: a
     * withdrawal of what this phone loaded a minute before asked the card for every proof, eighteen commands and most of a second of
     * the card held (2026-11-21). Any piece not on that record, or that differs from it in anything, is read and proved as ever; and
     * only the mint's swap says whether a piece is spent. */
    // the keyset's keys where this wallet has them: null where it has none of them, and they say whether the mint has a key for the size
    var keysOf = function (p) {
      var ks = null;
      try { ks = keysetFor(w, String(p.id)); } catch (e) { ks = null; }
      return (ks && ks.keys) ? ks : null;
    };
    var list = [], before = 0, ownBefore = 0;
    var loadedRow = (card && card.key) ? cardLoadedAll()[card.key] : null;
    all.forEach(function (p) {
      if (cardProvedBefore(p)) { before += 1; seen[String(p.slot)] = true; proved[String(p.slot)] = true; }
      /* (and only where this wallet holds the keys of the piece's keyset: one whose keys are not had is read and its keys asked for as
       * ever, so a tap that could not set out its swap is still refused before anything is signed) */
      else if (loadedRow && cardLoadedIn(loadedRow, p) && keysOf(p)) { ownBefore += 1; seen[String(p.slot)] = true; proved[String(p.slot)] = true; }
      else list.push(p);
    });
    var read = [];
    var cmds = [];
    for (var from = 0; from < list.length; from += 2) {
      (function (two) {
        cmds.push({ two: two, cmd: cardCommand(CARD_INS.dleq, two[0].slot, '', 0, two.length > 1 ? two[1].slot : 255) });
      })(list.slice(from, from + 2));
    }
    var take = function (c, r) {
      var got = r.sw === '9000' ? cardDleqParse(r.data, c.two.length) : c.two.map(function () { return null; });
      var said = r.sw === '9000' && got.whole === true;
      c.two.forEach(function (p, k) { read.push({ p: p, raw: got[k], said: said }); });
    };
    var walk = cmds.reduce(function (chain, c) {
      return chain.then(function () { return t.ask(c.cmd).then(function (r) { take(c, r); }); });
    }, Promise.resolve());
    var asks = cmds.length;
    return walk.then(function () {
      // the keys of a keyset this wallet has not loaded (an older one of the mint's), asked for and not for long (`cardPayKeys`)
      var need = {};
      read.forEach(function (x) { if (cardDleqOf(x.raw) && !keysOf(x.p)) need[String(x.p.id)] = true; });
      return cardPayKeys(w, Object.keys(need));
    }).then(function () {
      var bad = [], away = [], unproved = [], unread = [], proven = 0, none = 0, own = 0;
      read.forEach(function (x) {
        var p = x.p, d = cardDleqOf(x.raw);
        seen[String(p.slot)] = true;
        /* none given: a piece exactly as this phone itself put it on this card is checked by that (`cardLoadedHas`); any other is not named
         * in this tap */
        if (!x.raw) {
          if (cardLoadedHas(card.key, p)) { proven += 1; own += 1; proved[String(p.slot)] = true; return; }
          none += 1; (x.said ? unproved : unread).push(p); return;
        }
        // an answer in the shape of a proof that is no proof (all zeros) is a proof that fails, as a read says it
        if (!d) { p.dleqRead = x.raw; bad.push(p); return; }
        var ks = keysOf(p);
        // a proof that cannot be checked here is no proof of anything: the piece is not named in this tap
        if (!ks) { away.push(p); return; }
        // (a size the keyset has no key for is one the mint never signed: `hasValidDleq` answers false for it)
        var good = false;
        try { good = !!CT && CT.hasValidDleq({ id: String(p.id), amount: satsOf(p.amount), C: String(p.C), secret: String(p.secret), dleq: d }, ks, { require: true }) === true; }
        catch (e) { good = false; }
        if (good) { proven += 1; cardProvedNote(p); proved[String(p.slot)] = true; } else { p.dleqRead = x.raw; bad.push(p); }
      });
      console.log('[foxy] card: its pieces proved before they are named: ' + (proven + before + ownBefore) + ' of ' + (read.length + before + ownBefore) + ' proven' + (before ? ' (' + before + ' at an earlier tap)' : '') + (own || ownBefore ? ' (' + (own + ownBefore) + ' by this phone\u2019s own record of loading them' + (ownBefore ? ', ' + ownBefore + ' not read' : '') + ')' : '') + ', ' + none + ' with no proof, ' + away.length
        + ' with no keys here, ' + bad.length + ' that fail, in ' + (Date.now() - began) + ' ms (' + asks + ' more command(s) to the card)');
      return { bad: bad, away: away, none: unproved, unread: unread };
    });
  }

  /* After `cardPayProve` (its answer `r`): the pieces of a date that all failed their proofs, under keys of that date learnt from a card's
   * BEGIN (`cardKeysUnlearn`), with no piece of the date proved in this tap or before (`proved`), have the card asked for that date's
   * keys again, once a date in a tap (`asked`, the tap's own), one SPEND_ALL_BEGIN P1 = 3 (`cardBeginKeys`). Each piece is then held to
   * the proof already read for it under the secret the keys said now give; one that proves is taken out of `r.bad` and noted as proved
   * (`cardProvedNote`), and one that does not stays in it, as before. Nothing is ever taken without its proof holding. A card that does
   * not answer has the keys it said before put back. Resolves `r`; rejects only for a card that leaves or keys that are not this
   * phone's secret's (`keys-changed`), as `cardKeysFor` does. */
  function cardProveAgain(t, card, w, r, proved, asked) {
    var CT = window.CashuTS;
    if (!r || !r.bad || !r.bad.length || !card || !card.key) return Promise.resolve(r);
    var good = {};
    (card.pieces || []).forEach(function (x) { if (x && proved[String(x.i)]) good[(Number(x.date) || 0) >>> 0] = true; });
    var by = /** @type {Object<string, any[]>} */ ({});
    r.bad.forEach(function (p) {
      var d = (Number(p.date) || 0) >>> 0;
      if (good[d] || asked[d] || !p.dleqRead || !cardDleqOf(p.dleqRead)) return;
      var seen = (cardKeysLearnt[card.key] || {})[d];
      if (!seen || seen.source !== 'begin') return;
      (by[d] = by[d] || []).push(p);
    });
    return Object.keys(by).reduce(function (chain, ds) {
      return chain.then(function () {
        var d = Number(ds);
        asked[d] = true;
        var was = cardKeysUnlearn(card.key, d);
        return cardBeginKeys(t, card, [by[ds][0].slot], d).then(function () {
          var fixed = [];
          by[ds].forEach(function (p) {
            var parts = cardSecretParts(p.secret);
            var secret = '';
            try { secret = parts ? cardSecretOf(card, parts.nonce, d) : ''; } catch (e) { secret = ''; }
            if (!secret || secret === p.secret) return;
            var ks = keysetFor(w, String(p.id));
            var yes = false;
            try { yes = !!ks && !!CT && CT.hasValidDleq({ id: String(p.id), amount: satsOf(p.amount), C: String(p.C), secret: secret, dleq: cardDleqOf(p.dleqRead) }, ks, { require: true }) === true; }
            catch (e) { yes = false; }
            if (!yes) return;
            p.secret = secret;
            delete p.dleqRead;
            cardProvedNote(p);
            proved[String(p.slot)] = true;
            fixed.push(p);
          });
          r.bad = r.bad.filter(function (p) { return fixed.indexOf(p) < 0; });
          console.log('[foxy] card: every piece of one date failed under the keys it said for that date earlier; asked for them again: '
            + fixed.length + ' of ' + by[ds].length + ' proven now');
        }, function (e) {
          if (e && (e.card === 'gone' || e.card === 'keys-changed')) throw e;
          if (was) (cardKeysLearnt[card.key] = cardKeysLearnt[card.key] || {})[d] = was;
          console.log('[foxy] card: it did not give the keys of one of its dates again in this tap (' + ((e && e.sw) || (e && e.card) || 'no answer') + ')');
        });
      });
    }, Promise.resolve()).then(function () { return r; });
  }

  /* The keys of keysets this wallet has not loaded, asked for before a card's pieces are named (`cardPayProve`): within
   * CARD_PAY_KEYS_MS in all, and once more where the first ask fails with time left for another. Never rejects: whether the
   * keys came is for the caller to look at. */
  function cardPayKeys(w, ids) {
    if (!ids.length || !(w && typeof w.ensureOperableKeysets === 'function')) return Promise.resolve();
    var until = Date.now() + CARD_PAY_KEYS_MS;
    var ask = function (tries) {
      var left = until - Date.now();
      return withTimeout(Promise.resolve().then(function () { return w.ensureOperableKeysets(ids); }), left, 'the keys of a card’s keyset')
        .then(function () {}, function () {
          if (tries >= 2 || until - Date.now() < CARD_PAY_KEYS_AGAIN_MS) return undefined;
          return ask(tries + 1);
        });
    };
    return ask(1);
  }

  /* ---- the cards this phone knows ---------------------------------------------
   *
   * A card this phone set up as recoverable has a key of this phone's on it:
   * the refund key every piece loaded onto it names. The row here is how that
   * key is found again: the index the phone derived it at, kept for as long as
   * the card might hold money, which is for ever. It is not in the lock-key
   * rows, which are capped and swept (07-request-delivery.js). */
  var CARDS = 'foxy.flashcard.cards';
  // set once a card has answered that it belongs to this phone (`cardsTied`); it is only ever set
  var CARD_TIED = 'foxy.flashcard.tied';

  /* A card top-up's token whose every piece is in its card's file (`cardRemember`), by the nonce in the piece's secret under the
   * card's key there: it has been on the card, which holds it, and the take-back reads the file, so the note's copy of the token
   * is only for showing (`trimStore`). A piece not on file, or a token that will not read, answers false. */
  function cardLoadOnFile(token) {
    var info = null;
    try { info = FoxyWallet.tokenInfo(token); } catch (e) { info = null; }
    var list = (info && Array.isArray(info.proofs)) ? info.proofs : [];
    if (!list.length) return false;
    var files = cardsOnFile();
    return list.every(function (p) {
      var parts = cardSecretParts(p && p.secret);
      /* (2.3: a piece is locked to its card's key for its date, which names no card: found by its nonce among the cards on file) */
      var nonce = parts ? parts.nonce : '';
      if (!nonce) return false;
      return Object.keys(files).some(function (k) { var row = files[k]; return !!(row && row.pieces && row.pieces[nonce]); });
    });
  }

  function cardsOnFile() {
    var all = load(CARDS, {});
    return (all && typeof all === 'object' && !Array.isArray(all)) ? all : {};
  }

  /* ---- card loads whose pieces the mint says are spent --------------------------------------------------------------
   *
   * A card top-up's note keeps its token (`token`) until every piece is in its card's file (`cardLoadOnFile`), because
   * until then the text may be all a lost card's take-back has. A load for a card that has no row on this phone (made
   * before the file existed, or for a card since set up again with new keys) can never meet that rule, and on a phone
   * whose store filled, 90 such loads held 2 MB, 88 of them for pieces long since spent at their mints.
   *
   * So, after a connect has settled (`connect`'s sweeps, never in front of them), the loads still kept at the mint just
   * connected to are asked about (NUT-07: reads and changes nothing), at most CARD_LOADS_BATCH Ys a request, on a
   * circuit of this sweep's own, at most once an hour a mint (a note in memory, not in storage). A load the mint says is
   * spent in every piece keeps only its showing copy (`kept`, as a claimed token's: `forgetClaimedToken`), which the
   * kept tokens' budget bounds (`trimKeptTokens`). Anything unspent, pending, missing or unasked keeps its text and is
   * asked again another time; an answer that is not one state for each Y asked, by its Y, is refused whole; a load
   * whose change is still owed stays; a load at another mint is not asked about here; a load on file is let go by
   * the trim without asking.
   *
   * Asking about sent tokens at every connect was taken out because it told a mint who paid whom: the sender asks about
   * pieces the receiver then redeems. A card load has no other party. The payer and the receiver are this phone, and
   * the mint saw these very pieces made by this phone's swap to the card's key; asking now tells it only that this
   * phone still has a note of them. A mint that wrongly said SPENT would cost only the showing copy's place in a
   * lost card's take-back, and a take-back of pieces is the mint's to honour or refuse in any case.
   * Resolves how many loads were let go. */
  var CARD_LOADS_BATCH = 400;
  var CARD_LOADS_AGAIN_MS = 60 * 60 * 1000;
  var cardLoadsAskedAt = /** @type {Object<string, number>} */ ({});
  var cardLoadsGoing = /** @type {Object<string, Promise<number>|undefined>} */ ({});
  /** @returns {Promise<number>} */
  function cardLoadsSpent(w, at) {
    var here = canonicalMint(at || '');
    if (!w || !here || !routeOpen()) return Promise.resolve(0);
    if (cardLoadsGoing[here]) return /** @type {Promise<number>} */ (cardLoadsGoing[here]);
    if (Date.now() - (cardLoadsAskedAt[here] || 0) < CARD_LOADS_AGAIN_MS) return Promise.resolve(0);
    var meta = load('foxy.txmeta', {});
    var asks = /** @type {Array<{hash: string, token: string, ys: Array<string>}>} */ ([]);
    Object.keys(meta || {}).forEach(function (h) {
      var m = meta[h];
      if (!m || m.to !== 'card' || m.owedChange || typeof m.token !== 'string' || !m.token) return;
      var info = null;
      try { info = FoxyWallet.tokenInfo(m.token); } catch (e) { info = null; }
      if (!info || !Array.isArray(info.proofs) || !info.proofs.length || canonicalMint(info.mint || '') !== here) return;
      // on file: the trim lets it go without asking (`trimPlan`)
      if (cardLoadOnFile(m.token)) return;
      var ys = info.proofs.map(function (p) { return lookupOf(p); });
      if (ys.some(function (y) { return !y; })) return;
      asks.push({ hash: h, token: m.token, ys: ys });
    });
    // nothing to ask is no question asked, and no hour's wait
    if (!asks.length) return Promise.resolve(0);
    cardLoadsAskedAt[here] = Date.now();
    var all = /** @type {Array<string>} */ ([]);
    asks.forEach(function (a) { all = all.concat(a.ys); });
    var size = Math.max(1, Math.min(CARD_LOADS_BATCH, mintArrayCap(w)));
    var parts = /** @type {Array<Array<string>>} */ ([]);
    for (var i = 0; i < all.length; i += size) parts.push(all.slice(i, i + size));
    var circuit = circuitFor('cardload:' + here + ':' + Date.now());
    var said = /** @type {Object<string, string>} */ ({});
    var answered = 0;
    var going = parts.reduce(function (chain, part) {
      return chain.then(function () {
        if (!routeOpen()) return null;
        return withTimeout(FoxyWallet.nativeRequest({
          endpoint: here + '/v1/checkstate', method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          requestBody: { Ys: part }, foxyCircuit: circuit,
        }), 30000, 'the mint’s word on card loads').then(function (j) {
          var states = j && Array.isArray(j.states) ? j.states : null;
          // one state for each Y asked, by its Y, or none of the answer is taken
          if (!states || states.length !== part.length) return null;
          var got = /** @type {Object<string, string>} */ ({});
          states.forEach(function (st) { if (st && typeof st.Y === 'string') got[st.Y] = String(st.state || '').toUpperCase(); });
          if (!part.every(function (y) { return Object.prototype.hasOwnProperty.call(got, y); })) return null;
          part.forEach(function (y) { said[y] = got[y]; });
          answered += 1;
          return null;
        }, function () { /* not answered: kept, and asked another time */ return null; });
      });
    }, Promise.resolve(/** @type {any} */ (null))).then(function () {
      // nothing answered (no route, no word): the next connect asks again
      if (!answered) delete cardLoadsAskedAt[here];
      var spent = asks.filter(function (a) { return a.ys.every(function (y) { return said[y] === 'SPENT'; }); });
      var now = load('foxy.txmeta', {});
      var gone = 0, bytes = 0;
      spent.forEach(function (a) {
        var m = now[a.hash];
        // only as it was asked about: a note changed meanwhile is left for the next time
        if (!m || m.to !== 'card' || m.owedChange || m.token !== a.token) return;
        m.kept = m.token;
        delete m.token;
        gone += 1;
        bytes += a.token.length;
      });
      if (gone) {
        trimKeptTokens(now);
        try { save('foxy.txmeta', now); } catch (e) { console.warn('[foxy] card: the loads the mint says are spent could not be let go:', e && e.message); return 0; }
      }
      console.log('[foxy] card: ' + gone + ' loads whose pieces the mint says are spent let go, ' + Math.round(bytes / 1024) + ' KB; '
        + (asks.length - gone) + ' kept');
      return gone;
    }).then(function (n) { delete cardLoadsGoing[here]; return n; }, function () { delete cardLoadsGoing[here]; return 0; });
    cardLoadsGoing[here] = going;
    return going;
  }

  /* A refund key for this card, from the phone's words: the one already on
   * file for it, or a fresh one, written down before it is answered. '' when
   * the phone has none to give. `unit`: what the card is being set up to hold,
   * which its row says (a row that says none is bitcoin), so that what is
   * taken back from it later is taken in that unit. */
  function cardRefundKey(cardKey, unit) {
    var u = unitOf(unit) || 'sat';
    var known = cardsOnFile()[cardKey];
    if (known && /^0[23][0-9a-f]{64}$/.test(String(known.refundKey || ''))) {
      // a set-up cut short and done again may be in the other unit: the record the card is given says, and so does its row
      if ((unitOf(known.unit) || 'sat') !== u) {
        var mine = cardsOnFile();
        mine[cardKey] = Object.assign({}, known, { unit: u });
        mustSave(CARDS, mine);
      }
      return Promise.resolve(known.refundKey);
    }
    return primeLockPool().then(function () {
      var id = 'flashcard-' + cardKey;
      var pub = lockPubFor(id) || takeLockKey(id);
      if (!pub) return '';
      var row = lockKeys()[id] || {};
      var all = cardsOnFile();
      all[cardKey] = { refundKey: pub, refundIndex: Number.isInteger(row.i) ? row.i : -1,
                       mint: canonicalMint(mintUrl || ''), unit: u, at: Date.now() };
      mustSave(CARDS, all);
      return pub;
    });
  }

  /* What its owner chose a card of software 1.23 to hold when this phone set it up: 'usd' or 'sat' for one currency, 'both' for
   * either, kept as `hold` on the card's row here (`CARDS`). It is this phone's promise and not the card's, which takes either
   * currency whatever was chosen: a one-currency card is offered only that one when this phone adds to it. `hold` '' or absent
   * takes the note off (a set-up with nothing chosen, or a card before 1.23). Nothing is written where the card has no row. */
  function cardHoldNote(cardKey, hold) {
    var h = hold === 'usd' || hold === 'sat' || hold === 'both' ? hold : '';
    var all = cardsOnFile();
    var row = all[cardKey];
    if (!row || (row.hold || '') === h) return;
    if (h) row.hold = h; else delete row.hold;
    all[cardKey] = row;
    mustSave(CARDS, all);
  }

  /* A card's name, given on this phone (NAME CARD in the set-up, RENAME CARD in the card's menu; 26j-card-wheel.js `fcNameOpen`). The card is
   * told nothing of it: it is this phone's word for the card, kept as `name` on the card's row here (`CARDS`), and, for a card this phone
   * has no row for (one set up for somebody else, which is never on that list, and must not be put on it), in a note of its own by the
   * card's key (`CARD_NAMES`). Trimmed, cut at CARD_NAME_MAX characters and put in capitals, as a card's name is shown everywhere;
   * '' takes the name off. */
  var CARD_NAMES = 'foxy.flashcard.names';
  var CARD_NAME_MAX = 24;
  function cardNameClean(name) {
    var t = String(name === undefined || name === null ? '' : name).replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
    // (in capitals before the cut: a letter's capital can be two, ß as SS, and the cut is of what is kept)
    return Array.from(t.toUpperCase()).slice(0, CARD_NAME_MAX).join('').trim();
  }
  function cardNameNotes() {
    var all = load(CARD_NAMES, {});
    return (all && typeof all === 'object' && !Array.isArray(all)) ? all : {};
  }
  function cardNameOf(cardKey) {
    if (typeof cardKey !== 'string' || !cardKey) return '';
    var row = cardsOnFile()[cardKey];
    var own = row && typeof row.name === 'string' ? cardNameClean(row.name) : '';
    if (own) return own;
    var noted = cardNameNotes()[cardKey];
    return typeof noted === 'string' ? cardNameClean(noted) : '';
  }
  function cardNameKeep(cardKey, name) {
    if (typeof cardKey !== 'string' || !cardKey) return '';
    var n = cardNameClean(name);
    var all = cardsOnFile();
    var notes = cardNameNotes();
    if (all[cardKey]) {
      var row = all[cardKey];
      if (n) row.name = n; else delete row.name;
      all[cardKey] = row;
      mustSave(CARDS, all);
      // (one place for it: a note from before the card had a row here goes)
      if (Object.prototype.hasOwnProperty.call(notes, cardKey)) { delete notes[cardKey]; save(CARD_NAMES, notes); }
      return n;
    }
    if (n) notes[cardKey] = n; else if (Object.prototype.hasOwnProperty.call(notes, cardKey)) delete notes[cardKey]; else return n;
    mustSave(CARD_NAMES, notes);
    return n;
  }

  /* The same for a card as `cardLook` gave it: 'usd' or 'sat' where it was set up here to hold that one and holds nothing of the
   * other; 'both' where it was set up for both, or holds the other or may (format 5: it was given some, here or on another phone);
   * '' where this phone made it no promise (not its row, a row whose key is not on the card, a card before 1.23, nothing chosen). */
  function cardHoldOf(card) {
    if (!cardIs123(card) || !card.record || !card.key) return '';
    var row = cardsOnFile()[card.key];
    if (!row || !row.refundKey || row.refundKey !== card.record.refundKey) return '';
    var h = row.hold === 'usd' || row.hold === 'sat' || row.hold === 'both' ? row.hold : '';
    if (h !== 'usd' && h !== 'sat') return h;
    var other = h === 'usd' ? 'sat' : 'usd';
    var whole = card.whole || card;
    if (cardBoth(whole) || (whole.units && whole.units[other] && whole.units[other].balance > 0)) return 'both';
    return h;
  }

  /* ---- what MY CARDS shows ---------------------------------------------------------------------------------------------
   *
   * One record for each card this phone owns, written at every full read of it with this phone (`cardSeenNote`): when, what it held
   * in each currency, its design, whether it was blocked or locked, the soonest date of its money, and its software. MY CARDS and a
   * card's screen "as last seen" are drawn from it, with no tap and no network. It is a store of its own: the older stores of a card's
   * reads (`foxy.flashcard.reads`, `.last`) are dropped once at launch and are not these.
   *
   *   at       when the card was read, in milliseconds
   *   src      where the figure came from: 'phone', a read at this phone
   *            (REMOTE DELIVERY, not built: 'pickup' goes here, a pickup proof that moved the figure and the time on)
   *   usd, sat what it held then, in cents and in sats
   *   unit     the unit its record names, 'usd' or 'sat'; `units` the currencies it holds or may
   *   design   the design code it names ('' for none)
   *   blocked, locked
   *   date     the soonest date among its pieces, in seconds (0 for none)
   *   v        its software
   *   handed   when this phone first found it was another phone's now (milliseconds), absent while it is this phone's
   *
   * A card that is on file here (`cardsOnFile`) and nothing else: a card only read, or read as a guest, leaves nothing. */
  var CARD_SEEN = 'foxy.flashcard.seen';
  function cardSeenAll() {
    var o = load(CARD_SEEN, {});
    return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
  }

  /* A card as this phone has just read it, or as it is after a write of this phone's that went whole (`cardAfterWrite`: what was read in
   * that tap and what the card took). A short read (`card.bare`) lists every place with what it holds but no nonce, so its figures are
   * the card's own and are kept; a card with no list of its places at all says nothing of what it holds, and is not. (A card of 128
   * places, every 2.3 card, is read short by every write: MY CARDS said $0.00 after a set-up and its first $21 until the card was read
   * again, the keeper's report of 2026-11-21.) Kept where the read says it is this phone's (the owner's grant, or its own refund key on
   * the card's record); where the card says it is another phone's now (the grant refused, or a record under another refund key) only
   * `handed` is set and the figures stand as they were. Never fails the read it is part of. */
  function cardSeenNote(card) {
    try {
      if (!card || !card.key || !card.info || !card.record) return false;
      if (card.bare && !(Array.isArray(card.pieces) && Array.isArray(card.slots))) return false;
      var files = cardsOnFile();
      var row = files[card.key];
      if (!row) return false;
      var ours = card.mine === true;
      var other = card.mine === false;
      if (!ours && !other) {
        var rk = String(card.record.refundKey || '');
        if (row.refundKey && rk && rk === row.refundKey) ours = true;
        else if (row.refundKey && rk && rk !== row.refundKey) other = true;
      }
      if (!ours && !other) return false;
      var all = cardSeenAll();
      var was = all[card.key] && typeof all[card.key] === 'object' ? all[card.key] : null;
      if (other) {
        var kept = Object.assign({}, was || { at: Date.now(), src: 'phone', usd: 0, sat: 0, unit: unitOf(row.unit) || 'sat', units: [unitOf(row.unit) || 'sat'],
                                               design: '', blocked: false, locked: false, date: 0, v: '' });
        if (!kept.handed) kept.handed = Date.now();
        all[card.key] = kept;
        save(CARD_SEEN, all);
        return true;
      }
      var ru = card.record.unit === 'usd' ? 'usd' : 'sat';
      var usd = 0, sat = 0;
      if (card.units && card.units.usd && card.units.sat) { usd = Math.max(0, Math.round(Number(card.units.usd.balance) || 0)); sat = Math.max(0, Math.round(Number(card.units.sat.balance) || 0)); }
      else if (ru === 'usd') usd = Math.max(0, Math.round(Number(card.balance) || 0));
      else sat = Math.max(0, Math.round(Number(card.balance) || 0));
      var both = !!(card.units && (cardBoth(card) || cardHoldOf(card) === 'both'));
      var units = both ? ['usd', 'sat'] : (ru === 'usd' ? (sat > 0 ? ['usd', 'sat'] : ['usd']) : (usd > 0 ? ['usd', 'sat'] : ['sat']));
      var dates = (card.pieces || []).map(function (x) { return Number(x && x.date) || 0; }).filter(function (d) { return d > 0; });
      all[card.key] = { at: Date.now(), src: 'phone', usd: usd, sat: sat, unit: ru, units: units, design: String(card.design || cardDesignNoted(card.key) || ''),
                        blocked: !!(card.info && card.info.pin === 'blocked'), locked: !!(card.info && card.info.locked),
                        date: dates.length ? Math.min.apply(null, dates) : 0, v: String((card.info && card.info.version) || ''),
                        // its day's limit as read, in its record's unit: no piece sent for pickup is larger (08j-card-delivery.js `cdMostPiece`)
                        limit: Math.max(0, Math.round(Number(card.info && card.info.limit) || 0)) };
      save(CARD_SEEN, all);
      // a card taken off the list that this phone now owns again is on it again
      if (row.removed) { delete row.removed; files[card.key] = row; save(CARDS, files); }
      return true;
    } catch (e) {
      console.warn('[foxy] card: what it held could not be kept for MY CARDS: ' + ((e && e.message) || e));
      return false;
    }
  }

  /* Whether anything of this phone's money is tied to a card: ecash made for it and not yet written on, a signature asked of it, a
   * payment held, or money to take back (`cardsList`). REMOTE DELIVERY (not built): a delivery still open for the card is tied money
   * too, and is looked for here. A card with any of it is not taken off MY CARDS. */
  function cardTiedMoney(key) {
    var inStore = function (name, own) { return cardStore(name).some(function (r) { return !!r && own(r); }); };
    if (inStore(CARD_OWED, function (r) { return r.card === key; })) return true;
    if (inStore(CARD_DUE, function (r) { return r.card === key; })) return true;
    if (inStore(CARD_SWAPS, function (r) { return !!r.asked && r.asked.card === key; })) return true;
    if (inStore(CARD_TAKEN, function (r) { return r.card === key; })) return true;
    // money sent to it for pickup that has not come back or gone on (08j-card-delivery.js)
    if (cdRows().some(function (r) { return r.card === key && (r.state === 'out' || r.state === 'kept'); })) return true;
    var row = cardsOnFile()[key];
    if (!row || row.takenBack) return false;
    var pieces = row.pieces && typeof row.pieces === 'object' ? row.pieces : {};
    return Object.keys(pieces).some(function (n) { var x = pieces[n]; return !!x && !x.gone && !x.spent && satsOf(x.amount) > 0; });
  }

  /* The rows of MY CARDS: each card on file that has not been taken off the list, with its name, its last-seen record (null where
   * there is none, as after a restore from the words) and whether it can be taken off (`removable`: this phone no longer owns it and
   * nothing is tied to it). Nothing is asked of a mint or a card. Throws where the file cannot be read. */
  function cardsMine() {
    var files = load(CARDS, {});
    if (!files || typeof files !== 'object' || Array.isArray(files)) throw new Error('the cards on file could not be read');
    var seen = cardSeenAll();
    return Object.keys(files).filter(function (key) { return !!files[key] && typeof files[key] === 'object' && !files[key].removed; }).map(function (key) {
      var row = files[key];
      var rec = seen[key] && typeof seen[key] === 'object' ? seen[key] : null;
      var handed = !!(rec && rec.handed);
      return { key: key, name: cardNameOf(key), mint: row.mint || '', unit: unitOf(row.unit) || 'sat', seen: rec ? Object.assign({}, rec) : null,
               design: (rec && rec.design) || cardDesignNoted(key) || '', handed: handed, removable: handed && !cardTiedMoney(key),
               // its c not from these words (`cardNoWordsCMark`)
               noWordsC: !!row.noWordsC };
    });
  }

  /* Off the list: a card this phone no longer owns, with nothing tied to it. Marked on its row and its last-seen record let go; its
   * history rows and what could be taken back stay (RESTORE CARD still reads the row). Answers whether it was taken off. */
  function cardTakeOff(key) {
    var files = cardsOnFile();
    var row = files[key];
    var rec = cardSeenAll()[key];
    if (!row || !rec || !rec.handed || cardTiedMoney(key)) return false;
    row.removed = Date.now();
    files[key] = row;
    mustSave(CARDS, files);
    var all = cardSeenAll();
    delete all[key];
    save(CARD_SEEN, all);
    return true;
  }

  /* Off MY CARDS: a card this phone has just reset (the keeper's rule of 2026-11-19). The card is nobody's now, and a card that keeps its key
   * through a reset is set up again under it, which puts it back on the list (`cardSeenNote`). Its row stays, marked, for what may still be
   * taken back from it (RESTORE CARD reads the row). */
  function cardResetOff(key) {
    var files = cardsOnFile();
    var row = files[key];
    if (!row || row.removed) return;
    row.removed = Date.now();
    files[key] = row;
    try { mustSave(CARDS, files); } catch (e) { console.warn('[foxy] card: a card reset could not be taken off MY CARDS: ' + ((e && e.message) || e)); }
  }

  /* ---- money on its way to a card, and from one ------------------------------
   *
   * Two stores, both written before the thing they describe is tried.
   *
   * OWED: pieces locked to a card and not yet written onto it. A holder's
   * top-up between the swap that made it and the tap that writes it; a
   * receiver's change for a payment, or a payment's pieces going back, when
   * the card left before they were written. They are locked to the card's
   * key, so they are nobody's to spend but the card's, and this phone's only
   * job is to hand them over. Outside every balance.
   *
   * TAKEN: a card's pieces with the card's signatures on them, between the
   * tap that signed them and the mint's answer. The card has marked them
   * spent and will not sign again, so this is the only copy of the right to
   * spend them. Not this phone's money until the mint has swapped them. */
  var CARD_OWED = 'foxy.flashcard.owed';
  var CARD_TAKEN = 'foxy.flashcard.taken';
  /* DUE: change a card is owed for a payment, which the swap that makes it
   * failed to make. The payment stands, and this phone holds the change (its
   * entry says the gross, 'never sent') until `cardDueRetry`, on every
   * connection, makes it and owes it to the card like any other change. It
   * was kept for good, before, and the card's holder never told. Given up
   * after CARD_DUE_DAYS, when the receiver keeps it as before. */
  var CARD_DUE = 'foxy.flashcard.due';
  var CARD_DUE_DAYS = 30;
  /* Fourteen days, for a piece on a recoverable card: after it, the key that
   * loaded the card may take the piece back. A piece this close to its date is
   * not taken in payment (some mints stop honouring the card's own key then). */
  /* The hold: how far ahead a piece's date is set, fourteen days (it was thirty; a piece keeps the date it was made with, so a
   * card loaded before still holds pieces dated thirty days from their load until they are renewed or spent). A test build may
   * shorten it (the native side sets `window.__foxyCardHoldSecs`, a Debug-only key of a local build; never in the app as
   * shipped): every margin below scales with it, so a ten-minute hold behaves as the fourteen-day one does, only faster. Read at
   * use, never kept. */
  var CARD_HOLD_DEFAULT = 14 * 24 * 3600;
  function cardHoldSecs() {
    var h = 0;
    try { h = Math.round(Number(typeof window !== 'undefined' && window.__foxyCardHoldSecs) || 0); } catch (e) { h = 0; }
    return h > 0 ? h : CARD_HOLD_DEFAULT;
  }
  function cardDateAhead() { return cardHoldSecs(); }
  /* The receiver's margin offline: a week. It stayed a week when the hold went from thirty days to fourteen, so it is half the
   * hold now, and of a shortened hold half of that, the same seven of the fourteen days. */
  var CARD_OFFLINE_MARGIN = 7 * 24 * 3600;
  function cardDateMargin() { var h = cardHoldSecs(); return h === CARD_HOLD_DEFAULT ? CARD_OFFLINE_MARGIN : Math.round(h * 7 / 14); }
  /* the owner's own margin: a day of the fourteen days, as any reader's online (2.3: every reader leaves out a dated piece whose date is
   * less than a day after its own time, and the owner takes back only a day after the date, so a payment begun at the margin is a day
   * clear of the take-back); of a shorter hold, a fourteenth, ten seconds at least */
  function cardOwnMargin() { var h = cardHoldSecs(); return h === CARD_HOLD_DEFAULT ? CARD_ONLINE_MARGIN : Math.max(10, Math.round(h / 14)); }
  /* How long after a piece's date its owner waits to take it back (2.3): a day by the network's newest block, scaled with the hold. */
  function cardTakeBackAfter() { return cardOnlineMargin(); }
  /* A one-signature card keeps a date that is still ten of the fourteen days off, scaled: the renewal's own threshold
   * (CARD_REFRESH_LEFT), so a top-up never joins money that is about to be renewed. */
  function cardDateReuse() { var h = cardHoldSecs(); return h === CARD_HOLD_DEFAULT ? CARD_REFRESH_LEFT : Math.round(h * 10 / 14); }
  /* A week: what a phone with no route needs left on a piece. It keeps what the
   * card signed until it is online again, and has to reach the mint before the
   * piece's date, when its loader may take it back. */
  // (CARD_DATE_MARGIN became cardDateMargin(), which scales with a shortened hold)
  /* A day: what a phone with a route needs. It swaps the pieces in at once, so
   * the date only has to be far enough off that the swap is not answered after
   * it. A week here would stop a card that only meets strangers from paying
   * a week after its money went on, a week before its date. */
  var CARD_ONLINE_MARGIN = 24 * 3600;
  // a day of the fourteen days when the receiver is online; of a shortened hold, a fourteenth, ten seconds at least
  function cardOnlineMargin() { var h = cardHoldSecs(); return h === CARD_HOLD_DEFAULT ? CARD_ONLINE_MARGIN : Math.max(10, Math.round(h / 14)); }
  /* Those margins are a stranger's: they keep a receiver from taking a piece
   * its loader could take back before the receiver's swap is made. The phone
   * that holds the card's refund key is that loader, and has nobody to guard
   * against but the clock: ten minutes, so a swap begun before the date is not
   * answered after it. Without this a holder could not empty or renew their
   * own card in its last days. */
  // (CARD_OWN_MARGIN became cardOwnMargin())
  /* Ten days: a card its owner reads online with less than this left on its
   * money is renewed for fourteen days more (the owner's refresh, on the card's
   * screen). Above the week an offline receiver needs left (CARD_OFFLINE_MARGIN),
   * so a card is renewed before a phone with no route starts refusing it. A
   * top-up keeps a date only while it has this much left too (`cardDateReuse`),
   * so it never joins money that is about to be renewed. */
  var CARD_REFRESH_LEFT = 10 * 24 * 3600;

  /* KEPT: a card's payment to this phone while it had no route, signed over to
   * this phone and proved by the mint's own proofs, between the tap and the
   * mint's swap (`cardKeepSigned`). One record a payment:
   *   { id, at, state, card, format, software, mint, unit, sats, asked, fee, sum,
   *     request: { inputs, outputs }, swap: { keyset, counter, amounts, digest },
   *     dates: { first, last }, refundKey, proven, clock: { phone, used }, cacheAt,
   *     tries, triedAt, why, endedAt, terms }
   * `state` is kept, posting (the mint is being asked), or one that is over:
   * settled, spent (the card's pieces were spent first, by a copy of it), retired
   * (the mint will not take the swap now: its keys or its fee changed) or unwound
   * (its date passed, and the money went back to the card's owner). The row in
   * the unclaimed store is what counts it in the balance and what the walk on
   * every connection swaps in (`claimUnclaimed`); this is what that walk is told
   * about it, and the whole request again, should the row or the swap's own row
   * (CARD_SWAPS) be lost. Records that are over are kept for CARD_KEPT_KEEP_MS,
   * and the others for ever. */
  var CARD_KEPT = 'foxy.flashcard.kept';
  var CARD_KEPT_KEEP_MS = 60 * 24 * 3600 * 1000;
  // how near its date a payment that has not settled is said to be late (once a session)
  var CARD_KEPT_WARN = 2 * 24 * 3600;

  function cardStore(key) {
    var l = load(key, []);
    return Array.isArray(l) ? l : [];
  }

  /* When this phone last had the mint's word that a card's pieces were good,
   * and which pieces that word was about: { <card key>: { at, nonces } }.
   *
   * Kept so a phone with no connection can say how old its last word on a
   * card is ("verified 2 hours ago"), and only for the pieces it was about: a
   * card that holds anything newer has not been verified, however lately the
   * rest was. Twenty cards, the oldest dropped. Nothing but that line reads
   * it, so a write that does not land costs the line and nothing else. */
  var CARD_CHECKED = 'foxy.flashcard.checked';
  function cardCheckedAll() {
    var o = load(CARD_CHECKED, {});
    return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
  }
  function cardCheckedNote(card) {
    if (!card || !card.key || !card.pieces || !card.pieces.length) return 0;
    var all = cardCheckedAll();
    var at = Date.now();
    all[card.key] = { at: at, nonces: card.pieces.map(function (x) { return String(x.nonce); }) };
    var keys = Object.keys(all).sort(function (a, b) { return (Number(all[a].at) || 0) - (Number(all[b].at) || 0); });
    while (keys.length > 20) { var oldest = keys.shift(); if (oldest !== undefined) delete all[oldest]; }
    save(CARD_CHECKED, all);
    return at;
  }
  /* When, for the card as it is now: every piece on it was among those the
   * mint vouched for. Nought when any was not, or the card was never asked
   * about here. A card of software 1.20 (`info.proofs`) is also held to what this phone has found real
   * (`cardRealSet`): the mint's word that its pieces are unspent is not its word that they are real, so
   * with a piece on it that is not known real the mint's word of an hour ago is worth nothing here. */
  function cardCheckedAt(card) {
    if (!card || !card.key || !card.pieces || !card.pieces.length) return 0;
    var note = cardCheckedAll()[card.key];
    if (!note || !Array.isArray(note.nonces) || !(Number(note.at) > 0)) return 0;
    var had = {};
    note.nonces.forEach(function (n) { had[String(n)] = true; });
    if (!card.pieces.every(function (x) { return had[String(x.nonce)]; })) return 0;
    if (card.info && card.info.proofs) {
      var real = cardRealSet(card.key);
      if (!card.pieces.every(function (x) { return real[String(x.nonce)]; })) return 0;
    }
    return Number(note.at);
  }

  /* ---- which of a card's pieces this phone knows are real ---------------------------------------
   *
   * The mint's word that a card's pieces are unspent (above) is not its word that they are real: a made-up C reads unspent until
   * somebody tries to spend it. From software 1.20 a card keeps the mint's NUT-12 proof with a piece it is loaded with one for, and
   * this phone checks it with the mint's keys (`cardRealCheck`). What it has found real is kept by the piece's nonce, as the store above
   * is: { <card key>: { at, nonces } }, twenty cards and the oldest dropped, and at most CARD_REAL_NONCES nonces a card, cut down to the
   * pieces on the card at each read of it that checks it. A nonce goes in when this phone wrote that piece onto the card and the card
   * said it stored it, the piece being one this phone had from the mint itself (`cardWriteOwed`), or when a proof read from the card
   * verified. A piece that came off a card and is written back as it was is real only if its nonce was here already. A nonce says
   * nothing of what is spent; the store is read by the line under the card's title and by nothing else, so a write that does not land
   * costs a proof read from the card again and nothing more. */
  var CARD_REAL = 'foxy.flashcard.real';
  var CARD_REAL_CARDS = 20;
  var CARD_REAL_NONCES = 128;
  // how long the keys of a keyset this wallet has not loaded are waited for before the pieces of it are left unproven (`cardRealCheck`)
  var CARD_REAL_KEYS_MS = 10000;
  // and before the pieces of a payment are named, with the card held: less, since nothing is named until they come or do not (`cardPayProve`)
  var CARD_PAY_KEYS_MS = 4000;
  // the least time left of that for the keys to be asked for a second time
  var CARD_PAY_KEYS_AGAIN_MS = 500;
  function cardRealAll() {
    var o = load(CARD_REAL, {});
    return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
  }
  // the nonces this phone knows to be real on a card, as a set
  function cardRealSet(cardKey) {
    var row = cardRealAll()[cardKey];
    var had = {};
    if (row && Array.isArray(row.nonces)) row.nonces.forEach(function (n) { had[String(n)] = true; });
    return had;
  }
  /* `add`: nonces found real; `only`, where given, the nonces of the pieces on the card now, which the card's list is cut down to first.
   * Written only when the list changes. */
  function cardRealNote(cardKey, add, only) {
    if (!cardKey) return;
    var all = cardRealAll();
    var row = all[cardKey];
    var was = (row && Array.isArray(row.nonces)) ? row.nonces.map(String) : [];
    var list = was.slice();
    if (Array.isArray(only)) {
      var on = {};
      only.forEach(function (n) { on[String(n)] = true; });
      list = list.filter(function (n) { return on[n]; });
    }
    var has = {};
    list.forEach(function (n) { has[n] = true; });
    (add || []).forEach(function (n) {
      var nonce = String(n || '');
      if (nonce && !has[nonce]) { has[nonce] = true; list.push(nonce); }
    });
    if (list.length > CARD_REAL_NONCES) list = list.slice(-CARD_REAL_NONCES);
    if (list.length === was.length && list.every(function (n, i) { return n === was[i]; })) return;
    if (list.length) all[cardKey] = { at: Date.now(), nonces: list }; else delete all[cardKey];
    var keys = Object.keys(all).sort(function (a, b) { return (Number(all[a].at) || 0) - (Number(all[b].at) || 0); });
    while (keys.length > CARD_REAL_CARDS) { var oldest = keys.shift(); if (oldest !== undefined) delete all[oldest]; }
    save(CARD_REAL, all);
  }

  /* ---- what this phone itself put on a card -------------------------------------------------------------------------------------
   *
   * Every piece this phone writes onto a card from its own swap (a top-up, change, a refund, the card's own change: a row's pieces
   * `fromMint`, never a put-back of the card's own pieces, and the card's own change, LOAD_CHANGE), by card and by nonce: its keyset
   * (eight bytes), amount, point C and date, as they went on. The date is part of the secret the mint signed: a piece whose date was
   * moved (a relay in one of the owner's own top-up taps) is another piece, and the mint refuses the whole swap it is named in. In the wallet's own store (`save`, the same as every card store here), so it is kept across a relaunch. A piece with no
   * mint's proof on the card (a card with no room for proofs, or a load made before this record was kept with none) that is exactly one
   * of these (`cardLoadedHas`: the same card, keyset, amount, C, nonce and date) is checked by this record, and is named as a proved one is
   * (`cardPayProve`): the keeper's choice of 2026-11-19, "trust own loads, refuse proofless". A piece with no proof and no record here
   * is never named. Loads written before this record existed have no row: such a card's proofless pieces stay unchecked.
   * At most CARD_LOADED_MOST pieces a card, the newest kept, and CARD_LOADED_CARDS cards, the oldest let go first, but never a card this
   * phone owns (its row with a refund key, `cardsOnFile`): other phones' cards (a till's customers, a friend's) go first, and a phone's
   * own cards are kept however many there are. */
  var CARD_LOADED = 'foxy.flashcard.loaded';
  var CARD_LOADED_MOST = 512;
  var CARD_LOADED_CARDS = 64;
  function cardLoadedAll() {
    var o = load(CARD_LOADED, {});
    return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
  }
  // `pieces`: { keyset, amount, nonce, C, date } as written
  function cardLoadedNote(cardKey, pieces) {
    if (!cardKey || !Array.isArray(pieces) || !pieces.length) return;
    var all = cardLoadedAll();
    var row = all[cardKey] && typeof all[cardKey] === 'object' ? all[cardKey] : { at: 0, order: [], pieces: {} };
    var order = Array.isArray(row.order) ? row.order.map(String) : [];
    var map = row.pieces && typeof row.pieces === 'object' ? row.pieces : {};
    var added = 0;
    pieces.forEach(function (x) {
      var nonce = String((x && x.nonce) || '').toLowerCase();
      var ks = cardShortId(x && x.keyset);
      if (!/^[0-9a-f]{64}$/.test(nonce) || !ks || !(satsOf(x.amount) > 0) || !x.C) return;
      if (!map[nonce]) order.push(nonce);
      map[nonce] = { keyset: ks, amount: satsOf(x.amount), C: String(x.C).toLowerCase(), date: Number(x.date) || 0 };
      added += 1;
    });
    if (!added) return;
    while (order.length > CARD_LOADED_MOST) delete map[order.shift()];
    all[cardKey] = { at: Date.now(), order: order, pieces: map };
    var files = cardsOnFile();
    var owned = function (k) { return !!(files[k] && files[k].refundKey); };
    var count = Object.keys(all).length;
    var others = Object.keys(all).filter(function (k) { return !owned(k); })
      .sort(function (a, b) { return (Number(all[a].at) || 0) - (Number(all[b].at) || 0); });
    while (count > CARD_LOADED_CARDS && others.length) { var oldest = others.shift(); if (oldest !== undefined && oldest !== cardKey) { delete all[oldest]; count -= 1; } }
    try { save(CARD_LOADED, all); } catch (e) { console.warn('[foxy] card: what this phone put on a card could not be written down: ' + ((e && e.message) || e)); }
  }
  /* The set of pieces a removal question named (`unchecked-drop`), as one hash: each piece's secret, point and amount, sorted. The owner's
   * yes carries it back, and holds only for that very set. */
  function cardDropSet(list) {
    var parts = (list || []).map(function (p) { return String(p.secret) + '|' + String(p.C || '').toLowerCase() + '|' + satsOf(p.amount); }).sort().join('\n');
    return hexOf(sha256(cardAscii(parts)));
  }

  // whether `p` (a piece as it is named: id, amount, C, secret) is exactly one this phone put on the card `cardKey`
  function cardLoadedHas(cardKey, p) {
    return cardLoadedIn(cardLoadedAll()[cardKey], p);
  }
  // the same, held to the card's row of that record as it is read once (`cardPayProve`, for every piece of a tap)
  function cardLoadedIn(row, p) {
    var parts = cardSecretParts(p && p.secret);
    if (!row || !row.pieces || !parts || !parts.nonce) return false;
    var rec = row.pieces[String(parts.nonce).toLowerCase()];
    // (a record with no date is one written before the date was kept, and matches nothing)
    return !!rec && rec.keyset === cardShortId(p.id) && satsOf(rec.amount) === satsOf(p.amount) && rec.C === String(p.C || '').toLowerCase()
      && typeof rec.date === 'number' && rec.date === (Number(parts.date) || 0);
  }

  /* A card that answered a load with "no room for proofs" (LOAD_PROOF's second byte 00): no more money is put on it (the keeper's choice of
   * 2026-11-19); what went on in that write is on this phone's record (`cardLoadedNote`), and pays. By card, the time it was seen. */
  var CARD_NO_ROOM = 'foxy.flashcard.noroom';
  function cardNoRoomOf(cardKey) {
    var o = load(CARD_NO_ROOM, {});
    return !!(o && typeof o === 'object' && cardKey && o[cardKey]);
  }
  function cardNoRoomNote(cardKey) {
    if (!cardKey || cardNoRoomOf(cardKey)) return;
    var o = load(CARD_NO_ROOM, {});
    var all = (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
    all[cardKey] = Date.now();
    try { save(CARD_NO_ROOM, all); } catch (e) {}
  }
  var CARD_NO_ROOM_WORDS = 'This card has no room left to keep the mint\u2019s proofs, so it can\u2019t take more money.';
  // (3.0, D210: a card with no room for its paid list, `info.noPaidList`: read and its owner's withdrawal only)
  var CARD_NO_PAID_LIST_WORDS = 'This card has no room to keep its list of paid pieces, so it can\u2019t pay or take money. Its owner can still read it and take money off it.';
  function cardNoPaidList(card) { return !!(card && card.info && card.info.noPaidList); }
  // a mint whose signatures carry no proof (NUT-12, `cardMintProves`): no card is loaded there
  function cardNoProofMint(mint) {
    return cardError('mint-no-proofs', hostOf(mint) + ' doesn\u2019t send the proof a card needs to check its money, so this card can\u2019t be loaded there.', { mint: canonicalMint(mint || '') });
  }

  /* The fields of a locked piece's secret: its nonce, the key it is locked
   * to, its date and its refund key ('' and 0 where it has none). Null for
   * anything that is not such a secret. */
  function cardSecretParts(secret) {
    var j = null;
    try { j = JSON.parse(String(secret)); } catch (e) { return null; }
    if (!Array.isArray(j) || j[0] !== 'P2PK' || !j[1] || typeof j[1] !== 'object') return null;
    // `all`: the piece is of a card that signs once for a payment (its secret carries SIG_ALL)
    var out = { nonce: String(j[1].nonce || ''), key: String(j[1].data || ''), date: 0, refundKey: '', all: false };
    (Array.isArray(j[1].tags) ? j[1].tags : []).forEach(function (tag) {
      if (!Array.isArray(tag)) return;
      if (tag[0] === 'sigflag') out.all = tag[1] === 'SIG_ALL';
      if (tag[0] === 'locktime') out.date = Number(tag[1]) || 0;
      if (tag[0] === 'refund') out.refundKey = String(tag[1] || '');
    });
    return out;
  }

  /* ---- what is cut for a card ------------------------------------------------
   *
   * A card signs one piece at a time, and the signing is the card's own work: most
   * of a second for each. A card is paid from by the piece, and a price that no set
   * of its pieces makes exactly has to be paid with a piece that is too big and
   * made up for in change, which is a second swap and a second tap. So money for a
   * card is cut like the float in a cash drawer: every power of two from 1 up to the
   * largest that fits is there at least once, and the rest of the amount comes after
   * them in powers of two. Pieces like that make every price up to the whole
   * of what is on the card exactly, and a payment signs only the few it needs.
   *
   * The largest that fits is the largest whose drawer, 1 + 2 + 4 + … up to it, is no
   * more than what the card will hold, and the rest of the amount comes after it
   * in powers of two: with that, every price up to the whole of what is on the
   * card is exact. Nothing is made that is not a power of two, and none above
   * the mint's own largest key.
   *
   * One of each rung makes one exact payment: the payment takes the rungs its
   * price is made of, and the next price needs some of the same. A till's
   * drawer has several of each coin for that, and so does a card's: with the
   * places a load has left, the smallest rungs are deepened, to
   * CARD_DRAWER_DEEP of each (two where three do not fit), the rest of the
   * amount cut again after them. 2,000 sats is 1 to 512 once, two more of each
   * of 1 to 128, and 256, 128, 64, 16, 2 and 1: thirty-two pieces. 50,000 is 1
   * to 16384 once, two more of each of 1 to 4096, and 512, 256, 64, 16, 2 and
   * 1: forty-seven. A load is at most CARD_LOAD_PIECES pieces — about half the
   * card's 64 places — so that a drawer deep enough to pay small amounts
   * offline with exact change still leaves room for the larger proofs a load's
   * big value is carried in, and for the change an online payment writes back.
   * Deeper than CARD_DRAWER_DEEP was tried and is worse: the card fills with
   * small pieces, and what is left over from one day is still on it the next.
   *
   * A card that holds pieces already is cut for: the gaps in its drawer, the
   * powers of two it has none of, are filled first, smallest first, then the
   * rest of the amount, and then the smallest rungs are deepened with what is
   * left of the places, as above. A card with 512 and 64 on it, given 300 more,
   * gets 1, 2, 4, 8, 16, 32, 128, what is left of the 300, and more of its
   * smallest rungs where the places allow. Change written back is cut the same
   * way, so a card keeps its drawer as it is spent from.
   *
   * A load is at most CARD_LOAD_PIECES pieces, and no more than the card has
   * places for. Where the drawer and the rest are more than that, the drawer has
   * fewer rungs, the biggest taken off first: their worth is carried by bigger
   * pieces, and the small rungs, which make the small prices, stay. An amount
   * that is more than that even with no drawer at all is rounded up, its
   * smallest pieces first, until it fits: the card is given a few sats more than
   * were asked for, and the screen says so. (The sats are the holder's own, on a
   * card instead of in the phone.)
   *
   * The cost of a deep drawer is pieces: a card holds more of them, and taking
   * everything off it signs every one (most of a second each): the holder's
   * choice, for change at every payment. */
  var CARD_LOAD_PIECES = 32;
  var CARD_DRAWER_DEEP = 3;

  /* The largest piece this mint's current keys can make: the biggest amount in
   * the keyset. 0 where it is not known, and the ladder is then not limited by it. */
  function cardMaxPiece(w) {
    try {
      var ks = keysetFor(w, String((w && w.keysetId) || ''));
      var amounts = Object.keys((ks && ks.keys) || {}).map(Number).filter(function (n) { return n > 0 && isFinite(n); });
      return amounts.length ? Math.max.apply(null, amounts) : 0;
    } catch (e) { return 0; }
  }

  /* The pieces for `sats` to go onto a card that holds `have` (their amounts, none
   * for an empty card): the drawer's gaps, then the rest in powers of two, no piece
   * larger than `biggest` (the mint's own largest, where it is known: more of that
   * one then), and no more than `most` pieces. `extra` is what rounding up added.
   * `plain`: no drawer and no limit on how many, only the powers of two the amount
   * is made of, for money that is exactly what is owed and cannot be rounded
   * (change). Largest first. */
  function cardLadder(sats, most, biggest, have, plain) {
    var n = Math.max(0, Math.floor(Number(sats) || 0));
    var cap = Math.max(1, Math.floor(Number(most) || CARD_LOAD_PIECES));
    var top = Math.max(0, Math.floor(Number(biggest) || 0));
    // what the card has: how many of each size, and in all
    var held = {}, heldSum = 0;
    (Array.isArray(have) ? have : []).forEach(function (a) {
      var v = Math.floor(Number(a) || 0);
      if (v > 0) { held[v] = (held[v] || 0) + 1; heldSum += v; }
    });
    var cut = function (amount) {
      var out = [];
      var d = 1;
      while (d * 2 <= amount && (!top || d * 2 <= top)) d *= 2;
      for (var rest = amount; d >= 1; d /= 2) {
        while (rest >= d) { out.push(d); rest -= d; }
      }
      return out;
    };
    /* The pieces for `amount` with `r` rungs, `deep` of each rung below the
     * `m`th and one of the others, what the card holds counting towards each;
     * null where that is more than the amount or more than `cap` pieces. */
    var build = function (amount, r, deep, m) {
      var gaps = [], spend = 0;
      for (var j = 0; j < r; j++) {
        var d = Math.pow(2, j);
        for (var k = held[d] || 0; k < (j < m ? deep : 1); k++) { gaps.push(d); spend += d; }
      }
      if (spend > amount) return null;
      var all = gaps.concat(cut(amount - spend));
      return all.length <= cap ? all : null;
    };
    /* The drawer for `amount`: the most rungs, one of each, that come to no more
     * than `cap` pieces in all (every price up to the whole is exact then); and
     * then, with the pieces left under the cap, the smallest rungs deepened, to
     * CARD_DRAWER_DEEP of each where there is room and to two where not. Null
     * when not even the rest alone fits. */
    var drawer = function (amount) {
      var total = heldSum + amount;
      var rungs = 0;
      while (Math.pow(2, rungs + 1) - 1 <= total && (!top || Math.pow(2, rungs) <= top)) rungs += 1;
      var base = null, r;
      for (r = rungs; r >= 0 && !base; r--) base = build(amount, r, 1, 0);
      if (!base) return null;
      r += 1;
      for (var deep = CARD_DRAWER_DEEP; deep >= 2; deep--) {
        for (var m = r; m >= 1; m--) {
          var deeper = build(amount, r, deep, m);
          if (deeper) return deeper;
        }
      }
      return base;
    };
    var asked = n;
    var pieces = plain ? cut(n) : drawer(n);
    for (var guard = 0; !plain && !pieces && n > 0 && guard < 64; guard++) {
      var low = 1;
      while (Math.floor(n / low) % 2 === 0) low *= 2;
      // already all of the mint's largest piece: rounding up cannot make fewer
      if (top && low >= top) break;
      n += low;
      pieces = drawer(n);
    }
    if (!pieces) pieces = cut(n);
    pieces.sort(function (a, b) { return b - a; });
    return { sats: n, extra: n - asked, denominations: pieces };
  }

  /* ---- a deep drawer, for a card with the places for one ---------------------
   *
   * A card of sixty-four places has three of each of its smallest sizes, and
   * that is not many: a price typed in dollars is an odd number of sats, so
   * every payment needs a 1 or a 2 or a 4 of its own, and nothing larger can
   * stand in for one (two 256s make a 512; nothing but 1s makes a 1). Three
   * deep, the third payment in a row was already being paid with a piece too
   * big and made up for in change.
   *
   * A card of 128 places (`info.wide`) is cut deep instead: CARD_DEEP of each
   * size from 1 up to CARD_DEEP_TOP, smallest first as far as the money goes,
   * and what is left of the amount in powers of two. Where that is more pieces
   * than a tap writes (five seconds, since 2026-11-06), a whole set at a time
   * instead, as far as the tap's pieces go, and the next taps carry on. Smallest first, because
   * the small sizes are the ones a payment cannot do without; and the money
   * that does not reach a size is no loss to it, since a payment is one
   * signature however many pieces it is made of, and smaller pieces make a
   * larger one. Eight of each size from 1 to 1,024 are eighty-eight pieces and
   * 16,376 sats, and pay eight prices in a row exactly, whatever they are, up
   * to 2,047 each.
   *
   * What the card holds counts towards each size, so a top-up and the change
   * of a payment fill what has been spent from. Where the places do not allow
   * eight of each (change is CARD_WIDE_CHANGE pieces at the most, so that the
   * tap that writes it stays short), it is seven of each, or six, down to one,
   * and below that the plain powers of two. Nothing is rounded: the pieces
   * come to exactly the amount. */
  var CARD_DEEP = 8;
  var CARD_DEEP_TOP = 1024;
  /* And a card of software 1.23 that holds dollars and sats (or is about to: a load of its other unit): four of each size in each unit,
   * 1 to 1,024 sats and 1 to 1,024 cents, 44 pieces a unit and 88 in all, as one unit eight deep is. Four of each pays four prices in a
   * row exactly in each unit. The first unit's eight-deep drawer is not cut down when the second goes on: it drains to four as it is
   * paid from, and its refills go to four. */
  var CARD_DEEP_BOTH = 4;
  /* How deep a card's drawer is cut, for the unit it is being cut in (`card` as that unit, `cardInUnit`). */
  function cardDepthFor(card) {
    if (!cardIs123(card)) return CARD_DEEP;
    var whole = (card && card.whole) || card;
    if (cardBoth(whole)) return CARD_DEEP_BOTH;
    var ru = whole && whole.record && whole.record.unit === 'usd' ? 'usd' : 'sat';
    return (card.viewUnit && card.viewUnit !== ru) ? CARD_DEEP_BOTH : CARD_DEEP;
  }
  // the most pieces one load onto a wide card is, and the most its change is cut into
  var CARD_WIDE_LOAD = 112;
  var CARD_WIDE_CHANGE = 32;

  /* ---- five seconds a tap ------------------------------------------------------
   * Decided 2026-11-06: a load should not hold the card for more than five seconds of signing and loading. A tap is
   * budgeted at CARD_PIECE_MS for each piece written (89 ms was measured on a phone held well, 2026-11-06 08:01; the margin
   * is for a phone less settled) and, besides the pieces, what the tap itself does: for a load, the read with the card's
   * proof of its key, the PIN or the owner's grant and the card's keys for the load's date (CARD_LOAD_OWN_MS); for a payment whose change goes back on in the
   * same sheet, the read, the signing and the wait the card's software makes (CARD_PAY_OWN_MS). The mint's own time between
   * the signing and the change is not the card's and is not counted. What is left is how many pieces one tap writes: a load
   * (CARD_TAP_LOAD), and change (CARD_TAP_CHANGE).
   *
   * So a card's drawer is not written in one go. Its first load is whole sets (since 2026-11-21, `cardFirstSets`: a dollar card
   * three or four of 1 to 256 cents, a bitcoin card three of 1 to 2,048 sats, and the rest in as few powers of two as it can be:
   * $25.00 is forty pieces), each set one more price paid exactly offline, whatever it is, and any number online. Every later
   * tap that writes (a top-up, or a payment whose change comes back) fills the sets back first (`cardSetFill`) and then deepens
   * the drawer with what it writes, at most what fits the five seconds, the smallest sizes still short first, a whole set
   * at a time (`cardDeepLadder`), toward the drawer's whole plan (CARD_DEEP of each). */
  var CARD_TAP_MS = 5000;
  /* The keeper's rule (2026-11-21): a change tap (a tap that writes change, LOAD_CHANGE, and the refills cut into it) holds the card four
   * seconds at the most, not five. Loads keep the five; the first load keeps its own long tap (CARD_FIRST_LOAD_PIECES). What does not fit
   * goes on at the next tap. */
  var CARD_CHANGE_TAP_MS = 4000;
  /* Measured on a card (the timing study: 203 to 233 ms a piece without the mint's proof kept, 231 to 257 with it, an empty drawer to a full one),
   * and on a phone's own 21-piece load, 205 to 215 ms a piece with its proof once the teaching was taken out: the NFC's own time is in them. */
  var CARD_PIECE_MS = 205;
  /* A piece of a load goes on with the mint's proof kept (the piece, then 96 bytes of proof): 270 ms each on a phone, measured at a first
   * load (21 pieces written in 5,635 ms; 20 in 4,502 ms). Every load's piece is budgeted at this; change keeps CARD_PIECE_MS. */
  /* (2026-11-21: 230 still where this phone has not timed this card: the timing study's 231 to 257 ms a piece as a drawer fills, and 205 to
   * 270 ms on phones, leave no room to go lower blind. A card this phone has written to before is budgeted at what its own loads took,
   * `cardProvedMs(card)`.) */
  var CARD_PROVED_PIECE_MS = 230;
  /* A card's own time a piece of a load, from this phone's earlier writes to it (`cardPieceNote`: the milliseconds from a write's first load
   * command to its last answer over the pieces it wrote, a write of CARD_PIECE_TIMED pieces or more with nothing taught in it, the last
   * CARD_PIECE_KEPT of them, by the card's key): the slowest of them with a tenth more, never under CARD_PIECE_LEAST nor over
   * CARD_PIECE_MOST. The slowest, since a drawer that fills writes slower (the study's 231 to 257 ms): the five seconds hold on a full one. */
  var CARD_PIECE_TIMES = 'foxy.flashcard.piecetimes', CARD_PIECE_TIMED = 4, CARD_PIECE_KEPT = 5, CARD_PIECE_LEAST = 170, CARD_PIECE_MOST = 320;
  function cardPieceNote(key, ms) {
    var each = Math.round(Number(ms) || 0);
    if (!key || !(each > 0)) return;
    try {
      var all = load(CARD_PIECE_TIMES, {});
      if (!all || typeof all !== 'object' || Array.isArray(all)) all = {};
      all[key] = (Array.isArray(all[key]) ? all[key] : []).concat([each]).slice(-CARD_PIECE_KEPT);
      save(CARD_PIECE_TIMES, all);
    } catch (e) {}
  }
  function cardPieceMeasured(key) {
    try {
      var all = load(CARD_PIECE_TIMES, {});
      var list = (all && Array.isArray(all[key])) ? all[key].map(Number).filter(function (n) { return n > 0; }) : [];
      if (!list.length) return 0;
      return Math.min(CARD_PIECE_MOST, Math.max(CARD_PIECE_LEAST, Math.ceil(Math.max.apply(null, list) * 1.1)));
    } catch (e) { return 0; }
  }
  // (2.3: and the card's keys for the load's date, GROUP_KEYS, asked before the write, `cardWriteKeys`: about 0.16 s on a card)
  // the read and the PIN (about 0.8 s on a phone) and those keys, with a margin
  var CARD_LOAD_OWN_MS = 1000;
  /* A payment's tap besides its change pieces: the read, the pieces' proofs, the outputs and the signing, with the card's first SIGN the signing
   * (a payment within its limit, first in its time in the field, is signed at its first SPEND_ALL_SIGN: the card has no floor to wait out, D205).
   * The waits over a limit and of a second payment are the card's, and are counted as the card says them (`info.wait*`), not here. */
  var CARD_PAY_OWN_MS = 1500;
  /* (`FoxyWallet._tapCosts`, { loadOwn, provedPiece }: the two costs of a load's tap another way, for the suites whose subject is not the time a tap
   * takes and which cut drawers as they were cut at 110 ms a piece; the page itself never sets it) */
  function cardLoadOwnMs() { var t = /** @type {any} */ (FoxyWallet)._tapCosts; return (t && Number(t.loadOwn) > 0) ? Number(t.loadOwn) : CARD_LOAD_OWN_MS; }
  /** @param {any=} card */
  function cardProvedMs(card) {
    var t = /** @type {any} */ (FoxyWallet)._tapCosts;
    if (t && Number(t.provedPiece) > 0) return Number(t.provedPiece);
    var mine = (card && card.key) ? cardPieceMeasured(card.whole ? card.whole.key : card.key) : 0;
    return mine > 0 ? mine : CARD_PROVED_PIECE_MS;
  }
  /* The held taps (software 1.21 and on), by the card's own count of askings answered 6A98 "keep holding", at about 0.75 s an asking measured: the
   * owner's claim 4 askings (about 3 s), a card with no owner's history 7 (about 4 s), a reset by the PIN 24 in all
   * (about 15 s). A slower card holds longer for the same counts, so these are said as "about". `CARD_RESET_ASKINGS` is the most the phone asks a
   * reset for (an earlier file of the card wanted sixty). */
  var CARD_HOLD_ASKING_MS = 650;
  var CARD_HOLD_ASKINGS = { claim: 4, history: 7, reset: 24 };
  /* Software 3.1 (D229, the keeper's "a person must not hold a card longer than the protection needs"): a card with no owner's history held
   * for 3 askings (about 1.5 s), its reset by the PIN 4 more (7 in all, about 3.5 s); the claim as it was (`info.holds`). */
  var CARD_HOLD_ASKINGS_31 = { claim: 4, history: 3, reset: 7 };
  function cardTapLoad() { return Math.floor((CARD_TAP_MS - cardLoadOwnMs()) / cardProvedMs()); }
  var CARD_TAP_CHANGE = Math.floor((CARD_CHANGE_TAP_MS - CARD_PAY_OWN_MS) / CARD_PIECE_MS);
  /* and a write with the PIN that also teaches the card its mint's keys (`cardTeachKeys`): CARD_TEACH_MS for each keyset taught, one of
   * 64 keys, thirteen commands and the card's own hashing of them. 800 ms is an estimate: it has not been measured on a card yet. A load
   * or a change tap that will teach keeps that much of its five seconds for each keyset it will teach (`cardTapCap`), a card of both
   * units two of them. CARD_TAP_LOAD_TEACHING is a load that teaches one. */
  var CARD_TEACH_MS = 800;
  function cardTapLoadTeaching() { return Math.floor((CARD_TAP_MS - cardLoadOwnMs() - CARD_TEACH_MS) / cardProvedMs()); }
  /* A card's first load is one long tap, whatever the five seconds say: up to this many pieces in it (`cardRoomFor`), measured on a card at
   * about 7.8 seconds for 45 with the keys already taught, which they are again: the set-up teaches the card's own currency's keys (a card set
   * up before that, or the other currency of a card of both, is taught at its first deposit, about 1.06 s more then). The rest is cut in whole sets (`cardFirstSets`), and what
   * a stocked drawer would add stays for the top-ups after it, which keep the five seconds. If the card is lifted part way, what went on
   * stays on and the rest stays owed to the next tap. */
  var CARD_FIRST_LOAD_PIECES = 45;
  /* What the progress bar of a long tap is paced by (the screen's bar only; nothing planned or cut goes by these): measured on an iPhone 17
   * against a J3R180 on 2026-11-15. A piece written with its proof, 157 ms (45 in 7,060 ms); a keyset taught, 1,160 ms; a read before a write
   * with the card's proof of its key, 780 ms, and the read after it, 190 ms. A set-up tap from the card found to its last read: 150 ms read,
   * PIN 1,520, clock 120, verify 300, record 3,260, limits 50, the owner's c 230, the claim's askings 3,270 (4 of them, 820 ms each) and the
   * read after it 680 (its proof no longer asked there): about 9,600 ms. A card of the D215 file (2026-11-15) claims at its first asking
   * after the set-up's record, about 2,460 ms less: about 7,100 ms. The set-up teaches the card's own currency's keys after the claim
   * again (`cardTeachAtSetUp`), the 1,060 ms the first load spent on it measured on a phone (2026-11-18): about 8,160 ms, which the bar is
   * paced by (a card of an older file runs past it and the bar waits near its end). */
  var CARD_BAR_PIECE_MS = 157, CARD_BAR_TEACH_MS = 1160, CARD_BAR_READ_MS = 780, CARD_BAR_AFTER_MS = 190;
  var CARD_BAR_SETUP_MS = 8160;
  /* how many of each size a card's first load is where it is not cut in whole sets (a mint that charges for each piece, a load too small
   * for one whole set): one binary set */
  var CARD_FIRST_DEPTH = 1;
  /* For a phone test, a debug build launched with `-FoxyFirstDepth N` (Foxy/FoxyWebView.swift) cuts first loads N deep for that
   * run: read once, and only where the page is a debug build's. 0: not given, and CARD_FIRST_DEPTH stands. */
  var cardFirstDepthRun = null;
  function cardFirstDepthNow() {
    if (cardFirstDepthRun === null) {
      var n = 0;
      try { var win = /** @type {any} */ (window); n = (win.FOXY_DEBUG === true) ? Math.floor(Number(win.__foxyFirstDepth) || 0) : 0; } catch (e) { n = 0; }
      cardFirstDepthRun = (n >= 1 && n <= CARD_DEEP) ? n : 0;
      if (cardFirstDepthRun) console.log('[foxy] card: a first load is cut ' + cardFirstDepthRun + ' deep for this run (a debug build\u2019s launch argument)');
    }
    return cardFirstDepthRun || CARD_FIRST_DEPTH;
  }
  // the time a tap holds the card for, by the budget above: `kind` 'load' or 'change', `pieces` written in it
  function cardTapEstimate(kind, pieces) {
    return (kind === 'change' ? CARD_PAY_OWN_MS : cardLoadOwnMs()) + Math.max(0, Math.floor(Number(pieces) || 0)) * (kind === 'change' ? CARD_PIECE_MS : cardProvedMs());
  }

  /* ---- a first load in whole sets (the keeper's decision, 2026-11-21) ------------------------------------------------------------
   * Exact payments only, never any give-or-take. A set is one piece of each size from 1 up to CARD_SET_TOP: on a dollar card 1, 2, 4 … 256
   * cents (nine pieces, $5.11), which pays any price up to $5.11 exactly; on a bitcoin card 1, 2, 4 … 2,048 sats (twelve pieces, 4,095
   * sats). Each whole set on the card is one more such price paid exactly offline, one after another, whatever the prices are (a payment
   * takes the fewest pieces that make its price, `cardExactPick`, which from whole sets is at most one of each size).
   *
   * A card's first load is CARD_FIRST_SETS whole sets (a dollar card three below $20.44 and four from $20.44, a bitcoin card three), as
   * many as the money makes where it makes fewer, and the rest of the money in as few powers of two as it can be (`cardSizesCut`). Never
   * more than the first load's pieces (CARD_FIRST_LOAD_PIECES, and the card's free places, `cardRoomFor`): where the sets and the rest are
   * more, the last whole set goes back into the rest, and so on. A load too small for one whole set, or one the mint's keys cannot cut
   * this way, is cut as before (`cardStockCut`). The top-ups and change after it fill the sets first (`cardSetFill`), back to the same
   * counts, and then the drawer's deeper plan (CARD_DEEP). */
  var CARD_SET_TOP = { usd: 256, sat: 2048 };
  var CARD_FIRST_SETS = { usd: 4, sat: 3 };
  // a dollar card's first load below this many cents (four whole sets, $20.44) is three sets
  var CARD_FIRST_SETS_USD_FROM = 2044, CARD_FIRST_SETS_USD_LOW = 3;
  function cardSetUnit(unit) { return unit === 'usd' ? 'usd' : 'sat'; }
  // what one whole set comes to: 511 cents, 4,095 sats
  function cardSetSum(unit) { return CARD_SET_TOP[cardSetUnit(unit)] * 2 - 1; }
  // how many whole sets a first load of `amount` aims for, before the money and the pieces are counted
  function cardFirstSetsFor(unit, amount) {
    var u = cardSetUnit(unit);
    if (u === 'usd' && Math.floor(Number(amount) || 0) < CARD_FIRST_SETS_USD_FROM) return CARD_FIRST_SETS_USD_LOW;
    return CARD_FIRST_SETS[u];
  }
  /* The sizes a keyset makes (its keys' amounts), for a plan that must not need a size the mint does not have. Null where not known:
   * then every power of two up to the mint's largest. */
  function cardSizesOf(w) {
    try {
      var ks = keysetFor(w, String((w && w.keysetId) || ''));
      var amounts = Object.keys((ks && ks.keys) || {}).map(Number).filter(function (n) { return n > 0 && isFinite(n); });
      return amounts.length ? amounts : null;
    } catch (e) { return null; }
  }
  /* `amount` in as few pieces as it can be, each a power of two no larger than `top` (0: no limit) and one the mint makes (`sizes`, null:
   * all of them), the largest first. Null where those sizes cannot make it (a mint with no 1). */
  function cardSizesCut(amount, top, sizes) {
    var n = Math.max(0, Math.floor(Number(amount) || 0));
    var have = null;
    if (Array.isArray(sizes)) { have = {}; sizes.forEach(function (s) { have[Math.floor(Number(s) || 0)] = true; }); }
    var d = 1;
    while (d * 2 <= n && (!top || d * 2 <= top)) d *= 2;
    var out = [];
    for (var rest = n; d >= 1 && rest > 0; d /= 2) {
      if (have && !have[d]) continue;
      while (rest >= d) { out.push(d); rest -= d; }
    }
    return rest === 0 || n === 0 ? out : null;
  }
  /* One whole set in `unit`: each size from 1 to CARD_SET_TOP, a size the mint does not make (or above `top`) made of the smaller ones it
   * does, so that the set still pays every price up to its sum exactly. Null where it cannot be. */
  function cardOneSet(unit, top, sizes) {
    var out = [];
    for (var d = 1; d <= CARD_SET_TOP[cardSetUnit(unit)]; d *= 2) {
      var part = cardSizesCut(d, top, sizes);
      if (!part) return null;
      out = out.concat(part);
    }
    return cardReach(out) === cardSetSum(unit) ? out : null;
  }
  /* A card's first load of `sats` (in `unit`) in whole sets, in no more than `most` pieces, no piece above `top`: { sats, extra: 0,
   * denominations, sets }, or null where not one whole set goes on (the caller cuts it as before). */
  function cardFirstSets(unit, sats, most, top, sizes) {
    var n = Math.max(0, Math.floor(Number(sats) || 0));
    var cap = Math.max(1, Math.floor(Number(most) || CARD_FIRST_LOAD_PIECES));
    var t = Math.max(0, Math.floor(Number(top) || 0));
    var one = cardOneSet(unit, t, sizes);
    if (!one) return null;
    var sum = cardSetSum(unit);
    for (var k = Math.min(cardFirstSetsFor(unit, n), Math.floor(n / sum)); k >= 1; k--) {
      var rest = cardSizesCut(n - k * sum, t, sizes);
      if (!rest || k * one.length + rest.length > cap) continue;
      var all = [];
      for (var i = 0; i < k; i++) all = all.concat(one);
      all = all.concat(rest).sort(function (a, b) { return b - a; });
      return { sats: n, extra: 0, denominations: all, sets: k };
    }
    return null;
  }
  /* What a card's whole sets are, for filling them back and for keeping them when it pays: `unit`, how many sets (`count`, the
   * first load's rule on what the card holds, `cardFirstSetsFor`: a dollar card four from $20.44 and three below, a bitcoin card
   * three) and how many pieces of each size one set is (`per`), made in the mint's own sizes (`sizes`, null: every power of two) and
   * no larger than `top`, as `cardOneSet` makes it (a size the mint lacks made of the smaller ones it has). Null where no set can be
   * made. */
  function cardSetPlanOf(unit, worth, top, sizes) {
    var u = cardSetUnit(unit);
    var one = cardOneSet(u, Math.max(0, Math.floor(Number(top) || 0)), sizes || null);
    if (!one) return null;
    var per = {};
    one.forEach(function (d) { per[d] = (per[d] || 0) + 1; });
    var order = Object.keys(per).map(Number).sort(function (a, b) { return a - b; });
    return { unit: u, count: cardFirstSetsFor(u, worth), per: per, order: order, sizes: sizes || null };
  }
  // what a card holding `have` (amounts) comes to with `sats` more on it
  function cardWorthAfter(have, sats) {
    return (Array.isArray(have) ? have : []).reduce(function (a, b) { return a + (Math.floor(Number(b) || 0) || 0); }, 0) + Math.max(0, Math.floor(Number(sats) || 0));
  }
  /* Whether a mint charges for each piece (NUT-02's input fee): a mint that does keeps the lean cut everywhere, a first load, a top-up
   * and change, and is never cut in whole sets (the library cannot always split a long cut of money and the fee on its pieces). */
  function cardMintCharges(w) {
    try {
      var probe = [];
      for (var q = 0; q < CARD_FIRST_LOAD_PIECES; q++) probe.push({ id: w.keysetId, amount: 1 });
      return swapFeeFor(w, probe) > 0;
    } catch (e) { return false; }
  }
  /* The plan a top-up's or a change's whole sets are filled back by (`cardSetFill`) for `card` at the mint of `w`, the card to hold
   * `worth` (its unit) after the write: null at a mint that charges for each piece, or for a card not cut deep. */
  function cardFillPlan(w, card, worth) {
    if (!w || !card || !cardIsDeep(card) || cardMintCharges(w)) return null;
    return cardSetPlanOf(cardUnitOfCut(card), worth, cardMaxPiece(w), cardSizesOf(w));
  }
  /* The pieces of `sats` that bring a card holding `have` (amounts) back to its whole sets (`plan`, `cardSetPlanOf`, never deeper than
   * `depth`, the drawer's plan): every size of the set one set deeper, the smallest first, before any is two sets deeper, as far as the
   * money goes and leaves room in `most` pieces for the rest in the mint's sizes. Only sizes the mint makes and no larger than `top`. The
   * pieces only; what is left of the money is the caller's. */
  function cardSetFill(plan, sats, most, top, have, depth) {
    if (!plan) return [];
    var count = Math.min(plan.count, Math.max(0, Math.floor(Number(depth) || plan.count)));
    var t = Math.max(0, Math.floor(Number(top) || 0));
    var cap = Math.max(1, Math.floor(Number(most) || 1));
    var held = {};
    (Array.isArray(have) ? have : []).forEach(function (a) { var v = Math.floor(Number(a) || 0); if (v > 0) held[v] = (held[v] || 0) + 1; });
    var out = [], rest = Math.max(0, Math.floor(Number(sats) || 0)), added = {};
    level: for (var L = 1; L <= count; L++) {
      for (var i = 0; i < plan.order.length; i++) {
        var d = plan.order[i];
        if (t && d > t) break level;
        while ((held[d] || 0) + (added[d] || 0) < L * plan.per[d]) {
          var after = rest - d;
          if (after < 0 || out.length + 1 + (after > 0 ? ((cardSizesCut(after, t, plan.sizes) || { length: Infinity }).length) : 0) > cap) break level;
          out.push(d);
          added[d] = (added[d] || 0) + 1;
          rest = after;
        }
      }
    }
    return out;
  }
  // the sizes a first load is cut in, set by `cardLoadCut` for the length of its cut (null: not a first load cut in sets)
  var cardFirstPlan = null;
  // and the whole sets a top-up fills back first, set by `cardLoadCut` for the length of its cut (null: none, `cardFillPlan`)
  var cardFillNow = null;

  /* ---- the small pieces kept stocked -------------------------------------------------------------------------------------------
   * A payment is exact where any set of the card's pieces makes its price, and that needs a few of each small size on the card. So
   * every top-up (a load) first brings each small size that the card holds fewer than CARD_SMALL_STOCK of up to that many, the smallest
   * first and level by level, as far as the money, the tap's pieces and the places go; the rest is cut as it always was. A payment's
   * change is never cut to stock the drawer: it is made in as few pieces as it can be.
   *
   * "Small" is a size worth up to about a dollar in the card's own money: 1 to 64 on a dollar card (cents), and on a bitcoin card the
   * largest power of two a dollar is worth at the card's rate, or at most CARD_SMALL_TOP_SATS where no rate is known. A card's first
   * load is whole sets and is not cut this way (`cardFirstSets`); the top-ups after it are, after the whole sets are filled back. */
  var CARD_SMALL_STOCK = 8;
  // a first load is stocked less deep: it is one long tap already, and the top-ups after it deepen the stock to CARD_SMALL_STOCK
  var CARD_SMALL_STOCK_FIRST = 5;
  var CARD_SMALL_TOP_SATS = 1024;
  var CARD_SMALL_TOP_CENTS = 64;
  /* The largest small size of a card's unit ('usd' or 'sat'). */
  function cardSmallTop(card, unit) {
    if (unit === 'usd') return CARD_SMALL_TOP_CENTS;
    var rate = 0;
    try { rate = Math.round(Number(cardRateNow(card)) || 0); } catch (e) { rate = 0; }
    if (!(rate > 0)) return CARD_SMALL_TOP_SATS;
    var p = 1;
    while (p * 2 <= rate) p *= 2;
    return Math.max(1, Math.min(p, CARD_SMALL_TOP_SATS));
  }
  /* The small pieces a load of `sats` brings the card up to CARD_SMALL_STOCK with, smallest first, a level at a time (every size one,
   * then every size two, and so on), where the money allows and the rest still fits `most` pieces. `have`: the amounts the card holds. */
  function cardStockFirst(small, sats, most, biggest, have, depth) {
    var deep = Math.max(1, Math.floor(Number(depth) || CARD_SMALL_STOCK));
    var top = Math.max(0, Math.floor(Number(biggest) || 0));
    var cap = Math.max(1, Math.floor(Number(most) || 1));
    var held = {};
    (Array.isArray(have) ? have : []).forEach(function (a) {
      var v = Math.floor(Number(a) || 0);
      if (v > 0) held[v] = (held[v] || 0) + 1;
    });
    var out = [], rest = Math.max(0, Math.floor(Number(sats) || 0)), added = {};
    for (var level = 1; level <= deep; level++) {
      for (var d = 1; d <= small && (!top || d <= top); d *= 2) {
        if ((held[d] || 0) + (added[d] || 0) >= level) continue;
        if (rest < d || out.length + 1 + (rest - d > 0 ? cardBinary(rest - d, top).length : 0) > cap) continue;
        out.push(d);
        added[d] = (added[d] || 0) + 1;
        rest -= d;
      }
    }
    return out;
  }
  /* A deep card's load cut: its small sizes stocked first (`cardStockFirst`), then the rest as `cardDeepLadder` cuts it. `exact`
   * (a first load) is stocked too, within the pieces it has (the first load's 45), and its rest is cut so that every price up to
   * the whole stays exact, counting the stock. */
  var cardFirstUnstocked = false;
  /* `plan` (`cardFillPlan`, where given: a mint that charges for each piece gives none): a top-up fills the whole sets back first
   * (`cardSetFill`), then the small stock and the deep drawer. A first load cut in `cardLoadCut` is in whole sets (`cardFirstSets`). */
  function cardStockCut(small, sats, most, biggest, have, depth, exact, plan) {
    if (exact && cardFirstPlan && !cardFirstUnstocked) {
      var sets = cardFirstSets(cardFirstPlan.unit, sats, most, biggest, cardFirstPlan.sizes);
      if (sets) return sets;
    }
    var fill = (!exact && plan) ? cardSetFill(plan, sats, most, biggest, have, depth) : [];
    if (fill.length) {
      var fsum = fill.reduce(function (a, b) { return a + b; }, 0);
      var fleft = Math.max(0, Math.floor(Number(sats) || 0)) - fsum;
      var fmore = fleft > 0 ? cardStockCut(small, fleft, Math.max(1, Math.floor(Number(most) || 1) - fill.length), biggest, (Array.isArray(have) ? have : []).concat(fill), depth, false)
                            : { sats: 0, extra: 0, denominations: [] };
      return { sats: fsum + fmore.sats, extra: fmore.extra, denominations: fill.concat(fmore.denominations).sort(function (a, b) { return b - a; }) };
    }
    var first = (exact && cardFirstUnstocked) ? [] : cardStockFirst(small, sats, most, biggest, have, exact ? CARD_SMALL_STOCK_FIRST : CARD_SMALL_STOCK);
    if (!first.length) return cardDeepLadder(sats, most, biggest, have, depth, true, exact);
    var sum = first.reduce(function (a, b) { return a + b; }, 0);
    var left = Math.max(0, Math.floor(Number(sats) || 0)) - sum;
    var more = left > 0 ? cardDeepLadder(left, Math.max(1, Math.floor(Number(most) || 1) - first.length), biggest, (Array.isArray(have) ? have : []).concat(first), depth, true, !!exact)
                        : { sats: 0, extra: 0, denominations: [] };
    return { sats: sum + more.sats, extra: more.extra, denominations: first.concat(more.denominations).sort(function (a, b) { return b - a; }) };
  }

  /* As `cardLadder`, for a card with a deep drawer. `extra` is always 0, but
   * where not even the plain powers of two fit `most` pieces: then the amount
   * is cut as a card of fewer places would have it (`cardLadder`), which may
   * round it up. */
  /* `depth`: how many of each size the drawer is cut to (CARD_DEEP where not given). A card of 1.23 that holds both units, or is about to,
   * is cut to CARD_DEEP_BOTH of each in each unit (`cardDepthFor`, design 9.2): both units deep are the 88 pieces one unit eight deep was. */
  /* `sets`: where the plan is more pieces than `most`, deepen it a whole set at a time (pieces this phone writes, at a load's speed);
   * without it, the plan one shallower until it fits, as the card's own change is cut (each of those is the card's work to make). */
  /* `exact` (a card's first load): what is left after the drawer is cut so that every price up to the whole stays exact (`cardExactRest`),
   * where those pieces fit `most`. */
  function cardDeepLadder(sats, most, biggest, have, depth, sets, exact) {
    var n = Math.max(0, Math.floor(Number(sats) || 0));
    var deepest = Math.max(0, Math.min(CARD_DEEP, Math.floor(Number(depth) || CARD_DEEP)));
    var cap = Math.max(1, Math.floor(Number(most) || CARD_WIDE_LOAD));
    var top = Math.max(0, Math.floor(Number(biggest) || 0));
    var held = {};
    (Array.isArray(have) ? have : []).forEach(function (a) {
      var v = Math.floor(Number(a) || 0);
      if (v > 0) held[v] = (held[v] || 0) + 1;
    });
    var cut = function (amount) {
      var out = [];
      var d = 1;
      while (d * 2 <= amount && (!top || d * 2 <= top)) d *= 2;
      for (var rest = amount; d >= 1; d /= 2) {
        while (rest >= d) { out.push(d); rest -= d; }
      }
      return out;
    };
    // the drawer as it has always been cut: `deep` of each size, the smallest first, as far as the money goes
    var build = function (deep) {
      var out = [], rest = n;
      for (var d = 1; d <= CARD_DEEP_TOP && (!top || d <= top); d *= 2) {
        var short = Math.max(0, deep - (held[d] || 0));
        var take = Math.min(short, Math.floor(rest / d));
        for (var k = 0; k < take; k++) out.push(d);
        rest -= take * d;
        // the money has run out at this size: what is left is less than one more of it
        if (take < short) break;
      }
      var res = /** @type {any} */ (out.concat(cut(rest)));
      res.drawn = out;
      res.rest = rest;
      return res;
    };
    // how many pieces the whole plan is: `deep` of every size this mint makes up to CARD_DEEP_TOP, less what the card holds
    var sizesUpTo = function (deep) {
      var k = 0;
      for (var d = 1; d <= CARD_DEEP_TOP && (!top || d <= top); d *= 2) k += Math.max(0, deep - (held[d] || 0));
      return k;
    };
    var whole = build(deepest);
    if (exact) {
      // the drawer's own pieces, and the rest cut so that no price up to the whole falls in a gap
      var exactly = cardExactRest(whole.drawn, whole.rest, top, have);
      if (exactly && whole.drawn.length + exactly.length <= cap) {
        var all = whole.drawn.concat(exactly).sort(function (a, b) { return b - a; });
        return { sats: n, extra: 0, denominations: all };
      }
      /* More pieces than the tap writes (an amount in the millions): as many of those as leave room for the rest in powers of two,
       * so that the prices that are exact reach as far as the pieces allow. */
      if (exactly) {
        var taken = [], left = whole.rest;
        for (var e = 0; e < exactly.length; e++) {
          if (whole.drawn.length + taken.length + 1 + cut(left - exactly[e]).length > cap) break;
          taken.push(exactly[e]);
          left -= exactly[e];
        }
        var most2 = whole.drawn.concat(taken, cut(left));
        if (most2.length <= cap) {
          most2.sort(function (a, b) { return b - a; });
          return { sats: n, extra: 0, denominations: most2 };
        }
      }
    }
    var setwise = !!sets && !FoxyWallet._cardTapUncapped;
    // (the whole plan, or the plan as far as the money goes the old way, where pieces are not cut a set at a time)
    if (whole.length <= cap && (!setwise || whole.rest === 0 || whole.drawn.length >= sizesUpTo(deepest))) {
      whole.sort(function (a, b) { return b - a; });
      return { sats: n, extra: 0, denominations: whole };
    }
    if (!setwise) {
      for (var shallower = deepest - 1; shallower >= 0; shallower--) {
        var fewer = build(shallower);
        if (fewer.length <= cap) {
          fewer.sort(function (a, b) { return b - a; });
          return { sats: n, extra: 0, denominations: fewer };
        }
      }
      return cardLadder(sats, most, biggest, have);
    }
    /* Cut a set at a time (pieces this phone writes): the drawer deepens a whole set at a time, every
     * size from 1 up one deeper, the smallest first, before any is two deeper, so that the next exact payment is there as early
     * as can be; as far as the money and the tap's pieces go, and what is left in powers of two. The taps after carry on. */
    var sizes = [];
    for (var z = 1; z <= CARD_DEEP_TOP && (!top || z <= top); z *= 2) sizes.push(z);
    var out = [], rest = n, added = {};
    level: for (var L = 1; L <= deepest; L++) {
      for (var i = 0; i < sizes.length; i++) {
        var d = sizes[i];
        if ((held[d] || 0) + (added[d] || 0) >= L) continue;
        // the money has run out at this size, or the tap's pieces have: what is left goes in powers of two
        if (rest < d || out.length + 1 + cut(rest - d).length > cap) break level;
        out.push(d);
        added[d] = (added[d] || 0) + 1;
        rest -= d;
      }
    }
    var pieces = out.concat(cut(rest));
    if (pieces.length <= cap) {
      pieces.sort(function (a, b) { return b - a; });
      return { sats: n, extra: 0, denominations: pieces };
    }
    return cardLadder(sats, most, biggest, have);
  }

  /* What is left of a first load after its drawer (`drawn`), cut so that every price up to the whole is exact: each piece the largest
   * power of two no more than one past what the pieces so far reach (`cardReach`), and no more than what is left or the mint's largest
   * (`top`). A plain cut of the rest left gaps: 12,345 cut 2,047 of drawer and then 8,192 and 2,048 and so on reached 4,153 and no
   * further. Null where the mint's largest stops the reach short of the whole. */
  function cardExactRest(drawn, rest, top, have) {
    var reach = cardReach((Array.isArray(have) ? have : []).concat(drawn));
    var out = [], left = Math.max(0, Math.floor(Number(rest) || 0));
    for (var guard = 0; left > 0 && guard < 64; guard++) {
      var limit = Math.min(left, reach + 1);
      var p = 1;
      while (p * 2 <= limit && (!top || p * 2 <= top)) p *= 2;
      if (p > reach + 1) return null;
      out.push(p);
      reach += p;
      left -= p;
    }
    return left > 0 ? null : out;
  }

  /* The pieces for `sats` to go onto `card`: a deep drawer where the card has
   * the places for one, and the drawer of a card of sixty-four where not. */
  /* `depth`, where given: how deep the drawer is cut on this card (a deep card's first load, CARD_FIRST_DEPTH). */
  function cardCutFor(card, sats, most, biggest, have, depth, exact) {
    if (!cardIsDeep(card)) return cardLadder(sats, most, biggest, have);
    var unit = (card && (card.viewUnit || (card.record && card.record.unit))) === 'usd' ? 'usd' : 'sat';
    return cardStockCut(cardSmallTop(card, unit), sats, most, biggest, have, depth || cardDepthFor(card), exact, cardFillNow);
  }

  /* Whether a card is cut deep: it has the places for it (`wide`), and it
   * signs for as many pieces at once as a payment may need (`many`). A deep
   * drawer holds a card's money in small pieces; on a card that signs for
   * eight at a time, most of that money could not be paid in one go. */
  function cardIsDeep(card) {
    return !!(card && card.info && card.info.wide && card.info.many);
  }

  /* The largest piece a top-up cuts for a card with a limit on one tap: the
   * largest power of two at or under the limit. A payment up to the limit is
   * then made from pieces that never need the holding a larger piece does
   * (a piece above the limit is paid from only with the card's wait). Only
   * where the card is cut deep and its reader knows the limit, which the
   * card says to its owner's phone and to no till; and never above the mint's
   * own largest (`biggest`), which bounds every cut. 0: no such cap. */
  function cardLimitCap(card, biggest) {
    var most = Math.max(0, Math.floor(Number(biggest) || 0));
    // (1.23: the limit is cents; the pieces are of the unit loaded, which a sats limit is turned into at the card's rate)
    var limit = Math.floor(cardCeilBack(card, card && card.info && card.info.tapLimit));
    /* (2.3: and never a piece above the day's limit, which the card refuses at LOAD_PROOF, 6A8F: no payment could take it off) */
    var day = Math.floor(cardCeilBack(card, card && card.info && card.info.limit));
    var pow = function (n) { var c = 1; while (c * 2 <= n) c *= 2; return c; };
    var dayCap = day > 0 ? pow(day) : 0;
    if (!(limit > 0) || !cardIsDeep(card)) return dayCap > 0 ? (most > 0 ? Math.min(dayCap, most) : dayCap) : most;
    var cap = pow(limit);
    if (dayCap > 0) cap = Math.min(cap, dayCap);
    return most > 0 ? Math.min(cap, most) : cap;
  }

  /* What a card holds in pieces larger than its limit on one tap: the money a
   * till holds longer for. 0 where there is no limit, or none are. */
  function cardAboveLimit(card) {
    var limit = Math.floor(cardCeilBack(card, card && card.info && card.info.tapLimit));
    if (!(limit > 0) || !cardIsDeep(card)) return 0;
    return ((card && card.pieces) || []).reduce(function (n, x) { var a = satsOf(x.amount); return a > limit ? n + a : n; }, 0);
  }

  /* The pieces for `sats` to go onto `card`, no piece above `cap`
   * (`cardLimitCap`) where they fit the room. Where the money is too much for
   * the places at that size, as much of it as fits is cut under the cap and
   * the rest goes in the plain powers of two, no larger than the mint's own
   * (`biggest`): `above` says how much is in such pieces, for the screen. */
  function cardCutUnder(card, sats, room, cap, biggest, have, depth, exact) {
    var n = Math.max(0, Math.floor(Number(sats) || 0));
    var most = Math.max(1, Math.floor(Number(room) || 1));
    var top = Math.max(0, Math.floor(Number(biggest) || 0));
    var fits = function (cut, places) { return !!cut && !(cut.extra > 0) && cut.denominations.length <= places; };
    if (!(cap > 0) || (top > 0 && cap >= top)) return Object.assign({ above: 0 }, cardCutFor(card, n, most, top, have, depth, exact));
    var whole = cardCutFor(card, n, most, cap, have, depth, exact);
    if (fits(whole, most)) return Object.assign({ above: 0 }, whole);
    for (var under = n - cap; under >= 0; under -= cap) {
      var over = cardLadder(n - under, most, top, null, true);
      var left = most - over.denominations.length;
      if (over.extra > 0 || left < 1) continue;
      var small = under > 0 ? cardCutFor(card, under, left, cap, have, depth, exact) : { sats: 0, extra: 0, denominations: [] };
      if (!fits(small, left)) continue;
      return { sats: n, extra: 0, above: n - under,
               denominations: over.denominations.concat(small.denominations).sort(function (a, b) { return b - a; }) };
    }
    return Object.assign({ above: 0 }, whole);
  }

  /* What a card holds, as the amounts of its pieces, for cutting more for it
   * (`cardLadder`'s `have`): the pieces it was read with, less the ones named in
   * `except` (nonces; they have been signed and are leaving), and the pieces
   * this phone has made for it and not yet written. */
  function cardHeldAmounts(card, except) {
    // (a card of 1.23: one unit's pieces and rows, the card as that unit, its record's where it is not one already: a top-up of dollars fills the dollar rungs only)
    if (card && card.units && !card.viewUnit) card = cardInUnit(card, card.record.unit);
    var unitNow = (card && card.units && card.record) ? card.record.unit : '';
    var gone = {}, onCard = {}, out = [];
    (except || []).forEach(function (nonce) { gone[nonce] = true; });
    ((card && card.pieces) || []).forEach(function (x) {
      onCard[x.nonce] = true;
      if (!gone[x.nonce]) out.push(satsOf(x.amount));
    });
    cardStore(CARD_OWED).forEach(function (r) {
      if (!r || !card || r.card !== card.key || r.stuck) return;
      if (unitNow && cardRowUnit(r) !== unitNow) return;
      // the card's own change (1.12) is owed by the outputs the mint signed for it: their sizes are what will be on the card
      if (Array.isArray(r.blind)) { r.blind.forEach(function (b) { if (b && satsOf(b.amount) > 0) out.push(satsOf(b.amount)); }); return; }
      try {
        ((FoxyWallet.tokenInfo(r.token) || {}).proofs || []).forEach(function (pr) {
          var parts = cardSecretParts(pr.secret);
          if (parts && onCard[parts.nonce]) return;
          out.push(satsOf(pr.amount));
        });
      } catch (e) {}
    });
    return out;
  }

  /* How many pieces a load onto this card may be: the places it has free and
   * the ones a write frees first (spent, and `signed` pieces that have just
   * been), less `keep` places, and never more than a load is. A few are kept
   * for what the mint's fee may add; a load keeps CARD_CHANGE_ROOM, so an
   * online payment's change (a large piece's worth, cut in halves, is at
   * most a dozen pieces) always has somewhere to go. */
  var CARD_CHANGE_ROOM = 12;
  function cardRoomFor(card, signed, keep, first) {
    var info = (card && card.info) || {};
    var hold = Math.max(4, Number(keep) || 0);
    var room = (Number(info.empty) || 0) + (Number(info.spent) || 0) + ((signed && signed.length) || 0) - hold;
    // a card cut deep: a load (it is a load that keeps places back) may be most of the card; change is kept short
    /* (and no more than five seconds of the card's time a load's tap and four a change tap, CARD_TAP_LOAD and CARD_TAP_CHANGE: what is more waits for the next) */
    // (`_cardTapUncapped`: for the suites whose subject is a drawer written in one tap, as before 2026-11-06)
    var timed = !FoxyWallet._cardTapUncapped && !(card && card.uncapped);
    // (a write into keysets the card has not been taught: its tap teaches them too, `cardTeachKeys`, and writes that much less, `cardTapCap`)
    // (a first load of a deep card is one long tap, CARD_FIRST_LOAD_PIECES, its keys taught at its set-up, or in it where they were not: `first`)
    var most = !cardIsDeep(card) ? CARD_LOAD_PIECES : (first === true ? (timed ? Math.min(CARD_WIDE_LOAD, CARD_FIRST_LOAD_PIECES) : CARD_WIDE_LOAD)
                                                                     : Number(keep) > 0 ? (timed ? Math.min(CARD_WIDE_LOAD, cardTapCap(card, 'load')) : CARD_WIDE_LOAD)
                                                                      : (timed ? Math.min(CARD_WIDE_CHANGE, cardTapCap(card, 'change')) : CARD_WIDE_CHANGE));
    return Math.max(1, Math.min(most, room));
  }

  /* What a load of `want` sats onto `card` is cut into, and whether the card
   * has the room for it: the one cut `cardPrepare` makes and refuses on, and
   * `cardLoadFits` asks ahead of it, so the keypad that says no and the load
   * that says no are never at different amounts.
   *
   * The pieces are cut to the places a load may fill (`cardRoomFor`) and to the
   * mint's largest key; a card whose free places (`empty` and `spent`) cannot
   * hold those pieces and the four a write keeps back is full for it. */
  var CARD_FULL_WORDS = 'The card has no room for that. Take some money off it first.';
  function cardLoadCut(w, card, want) {
    var biggest = cardMaxPiece(w);
    var have = cardHeldAmounts(card);
    /* A card's first load (nothing on it in either unit, nothing owed to it): one binary set, CARD_FIRST_DEPTH of each size, and
     * never deeper than the card is cut (`cardDepthFor`). (`_cardFirstDepth`: for the suites whose subject is a drawer as a first
     * load cut it before 2026-11-06.) */
    var empty = !have.length && !(((card.whole || card).pieces) || []).length
      && !cardStore(CARD_OWED).some(function (r) { return r && r.card === card.key && !r.stuck; });
    var first = empty && cardIsDeep(card);
    var firstDepth = Number(FoxyWallet._cardFirstDepth) > 0 ? Math.floor(Number(FoxyWallet._cardFirstDepth)) : cardFirstDepthNow();
    /* A first load is stocked with the small sizes (`cardStockCut`) unless the mint charges for each piece: the library cannot always split
     * a long cut of money and the fee on its pieces, so a mint that charges gets the lean binary set. */
    var charges = first ? cardMintCharges(w) : false;
    // (`_cardFirstDepth`: for the suites whose subject is a drawer cut deep as a first load, which is not stocked)
    cardFirstUnstocked = charges || Number(FoxyWallet._cardFirstDepth) > 0;
    /* (2026-11-21: a first load is cut in whole sets, `cardFirstSets`, in the keyset's own sizes; not where a debug build's launch argument
     * asks for a first load N deep, nor at a mint that charges, which keeps the lean cut above) */
    cardFirstDepthNow();
    cardFirstPlan = (first && !cardFirstUnstocked && !cardFirstDepthRun)
      ? { unit: (card.viewUnit || (card.record && card.record.unit)) === 'usd' ? 'usd' : 'sat', sizes: cardSizesOf(w) } : null;
    // (a top-up: the whole sets it fills back, by what the card will hold after it)
    cardFillNow = first ? null : cardFillPlan(w, card, have.reduce(function (a, b) { return a + b; }, 0) + Math.max(0, Math.floor(Number(want) || 0)));
    var ladder;
    try {
      ladder = cardCutUnder(card, want, cardRoomFor(card, null, CARD_CHANGE_ROOM, first), cardLimitCap(card, biggest), biggest, have,
                            first ? Math.min(firstDepth, cardDepthFor(card)) : 0, first);
    } finally { cardFirstUnstocked = false; cardFirstPlan = null; cardFillNow = null; }
    var room = card.info.empty + card.info.spent;
    return { ladder: ladder, room: room, full: ladder.denominations.length + 4 > room };
  }

  /* The pieces change is made in: exactly `sats`, never rounded, cut for the
   * card it goes back on as a load is — filling the gaps in its drawer (the
   * card as it will be, without the pieces that have just been signed), in the
   * room it has — so the small denominations an offline exact payment needs are
   * kept stocked as the card is spent from. Too many for a drawer, it is the
   * plain powers of two. */
  function cardChangeCut(w, sats, card, except) {
    var top = cardMaxPiece(w);
    // no card read (a lost answer found later): its drawer is not known, so the plain powers of two
    if (!card) return cardLadder(sats, 64, top, null, true).denominations;
    var held = cardHeldAmounts(card, except);
    return cardChangeFor(sats, cardRoomFor(card, except), top, held, cardIsDeep(card), cardDepthFor(card), true,
                         cardFillPlan(w, card, held.reduce(function (a, b) { return a + b; }, 0) + Math.max(0, Math.floor(Number(sats) || 0))));
  }
  // a card's unit as its drawer is cut ('usd' or 'sat'), for the whole sets its change fills first
  function cardUnitOfCut(card) {
    return (card && (card.viewUnit || (card.record && card.record.unit))) === 'usd' ? 'usd' : 'sat';
  }

  /* The same cut from its parts: `sats` of change in no more than `room` pieces
   * for a card that holds `held` (amounts). A payment is chosen by what this
   * would give back (`cardPick`), so the choosing and the making are one rule. */
  /* `sets`: change this phone makes and writes (`cardChangeCut`), deepened a whole set at a time where the plan is more than the
   * tap writes; the card's own change (`cardOwnChangeCut`) is cut as it was. */
  /* `plan` (with `sets`, a deep card, `cardFillPlan`): the whole sets are filled back first (`cardSetFill`), then the deep drawer as before. */
  function cardChangeFor(sats, room, top, held, wide, depth, sets, plan) {
    var fill = (wide && sets && plan) ? cardSetFill(plan, sats, room, top, held, depth) : [];
    if (fill.length) {
      var fsum = fill.reduce(function (a, b) { return a + b; }, 0);
      var more = sats - fsum > 0 ? cardDeepLadder(sats - fsum, Math.max(1, Math.floor(Number(room) || 1) - fill.length), top, (held || []).concat(fill), depth, sets)
                                 : { sats: 0, extra: 0, denominations: [] };
      if (!(more.extra > 0) && fill.length + more.denominations.length <= Math.max(1, Math.floor(Number(room) || 1))) {
        return fill.concat(more.denominations).sort(function (a, b) { return b - a; });
      }
    }
    var cut = wide ? cardDeepLadder(sats, room, top, held, depth, sets) : cardLadder(sats, room, top, held);
    return (cut.extra > 0 ? cardLadder(sats, 64, top, null, true) : cut).denominations;
  }

  /* How far a card's pieces reach: the most N for which every amount from 1 to
   * N is made exactly by some of them. Taken smallest first, a piece adds to
   * the reach when it is no more than one above the sum of those before it;
   * the first that is more is a gap, and nothing above it is exact for every
   * amount. A drawer with no gap reaches its whole sum. */
  function cardReach(amounts) {
    var up = (amounts || []).map(function (a) { return Math.floor(Number(a) || 0); })
      .filter(function (a) { return a > 0; }).sort(function (a, b) { return a - b; });
    var sum = 0;
    for (var i = 0; i < up.length; i++) {
      if (up[i] > sum + 1) break;
      sum += up[i];
    }
    return sum;
  }

  /* A token's proofs as pieces this card can hold, or a throw saying why not.
   * Each must be locked to this card and, built again from what the card will
   * keep of it, be the same secret to the character: a piece that is not is
   * one the card could never sign for, and must not be written onto it. */
  function cardPiecesOf(token, card) {
    var tok = FoxyWallet.tokenInfo(token);
    if (!tok || !Array.isArray(tok.proofs) || !tok.proofs.length) throw cardError('misfit', 'That is not ecash for a card.');
    var cu = (card.record && card.record.unit) || 'sat';
    var home = wallet ? mintOf(wallet) : '', sets = home ? keysetsOf(home, wallet) : null;
    return tok.proofs.map(function (pr) {
      var parts = cardSecretParts(pr.secret);
      // the eight bytes the card will hold, which must lead back to this keyset and no other
      var id = cardShortId(pr.id);
      // (2.3: to the card's keys for the piece's date, `cardLockedHere`; never to the card's own key)
      if (!parts || !cardLockedHere(card, parts)) throw cardError('misfit', 'That ecash is not locked to this card.');
      /* And of the card's own money: a keyset's short name says nothing of its unit, and a piece of sats written onto a dollar
       * card would be read back as cents (or the other way round). Every unit's keysets are in the wallet's key chain, so the
       * short name alone would let one through. */
      var ku = sets ? keysetUnit(home, pr.id, wallet, sets) : '';
      if (cu === 'sat' ? (ku && ku !== 'sat') : ku !== cu) throw cardError('misfit', 'That ecash is not in this card\u2019s money.');
      if (!id) throw cardError('misfit', 'This mint\u2019s keys are a kind the card cannot hold yet.');
      // (a card of 1.23: among the mint's keysets of the unit it is being loaded in, as the card's table will hold it)
      if (String(pr.id).length > 16 && cardFullId(wallet, id, cardIs123(card) ? cu : undefined) !== String(pr.id).toLowerCase()) {
        throw cardError('misfit', keysetIdsFor(wallet).map(function (k) { return String(k).toLowerCase(); }).indexOf(String(pr.id).toLowerCase()) < 0
          ? 'That ecash is of another mint than the one this phone is at.'
          : 'Two of this mint\u2019s sets of keys would read the same on a card, so none of their ecash is put on one.');
      }
      var built = '';
      try { built = cardSecretOf(card, parts.nonce, parts.date); } catch (e) { built = ''; }
      if (built !== String(pr.secret)) throw cardError('misfit', 'That ecash is not written the way this card writes it.');
      /* The mint's proof that goes with it (`proof`: e, s, r), where the token has the whole of one: this phone made the blinding factor and
       * the mint's signature came with the rest, and a token this phone made keeps all three. Rows filed by builds that kept less have none. */
      return { keyset: id, amount: satsOf(pr.amount), nonce: parts.nonce, C: String(pr.C).toLowerCase(), date: parts.date, proof: cardDleqOf(pr.dleq) };
    });
  }

  /* ---- the change a card makes for itself (software 1.12) -----------------------
   *
   * A payment's pieces are rarely worth its price. The difference used to come
   * back as pieces this phone made after the swap and locked to the card, which
   * the card cannot check, so its limits and its wait had to count the pieces
   * whole. From 1.12 the card makes that change itself: for each output of it
   * the terminal names an amount (SPEND_ALL_CHANGE), and the card draws the
   * nonce and the blinding factor, writes the secret as it writes its own
   * pieces' (locked to its own key), hashes it to the curve, blinds it, and
   * answers the blinded message. That goes in the swap beside this phone's own
   * outputs, the card signs for all of them at once, and it keeps what its
   * output is made of (its nonce and factor, an "opening", `GET_CHANGE`) until
   * the piece is written back.
   *
   * So this phone never holds what the card's piece is made of, and nothing it
   * chooses can take the change. It keeps what the mint signed for each output
   * (`blind`, in the row the card is owed: the blinded message, the signature,
   * its DLEQ and the mint's key for that size) and finishes the pieces at the
   * change tap from the card's openings: the nonce gives the secret, the factor
   * takes the blinding off the signature as any wallet takes it off an output of
   * its own, and the piece is written with the others.
   *
   * At most eight outputs, as many as the card keeps openings for (those of
   * payments whose pieces are not back yet count). A change that would be more,
   * or a card with no opening free, is made the way it was before 1.12 (below,
   * `cardOweBack`).
   *
   * From software 1.13 it is at most four, cut plainly. See CARD_CHANGE_PIECES. */
  var CARD_CHANGE_MOST = 8;
  var CARD_CHANGE_PAGE = 3;
  /* And the pieces one payment asks the card to make. Each costs the card about
   * half a second of its own work over NFC (the hash to the curve) while it is
   * held to the phone, in the first tap, and change may add no more than two
   * seconds to that tap. So a card of software 1.13 is asked for FOUR at the most,
   * the four largest of the powers of two the change is made of (`cardLadder`'s
   * `plain`: 2,357 sats is 2048 + 256 + 32 + 16, and the 5 that are left are made
   * here after the swap, `cardOweBack`, and written at the change tap as before
   * 1.12). Restocking a drawer's small sizes is the owner's phone's job at a top-up
   * (`cardAdd`), and not a till's, which is why the change is not cut to the
   * drawer. The card's capacity (CARD_CHANGE_MOST) is the most there can be. */
  var CARD_CHANGE_PIECES = 4;
  // and the card of 1.12, which was asked for eight, cut to fill the gaps in its drawer
  var CARD_CHANGE_PIECES_BEFORE = 8;

  function cardOwnChange(card) { return !!(card && card.info && card.info.ownChange); }
  // a card of software 1.13 or later: its wait is shaped (`cardWaitSigns`) and its change is cut plainly (`cardOwnChangeCut`)
  function cardIsShaped(card) { return !!(card && card.info && card.info.shaped); }
  // a card of software 1.14 or later: the change it made counts toward its wait for what it cost, two for every three pieces (`cardWaitSigns`)
  function cardIsCosted(card) { return !!(card && card.info && card.info.costed); }

  /* GET_CHANGE, the pages of it: the openings of the change the card has made for itself and not yet been handed. Three to a page,
   * 83 bytes each: its number, amount, keyset, date, the blinded message it answered and the mint's key it was bound to. The card
   * never gives the nonce or the blinding factor: only it can finish its change (LOAD_CHANGE, `cardLoadChange`). No PIN. */
  function cardOpenings(t) {
    var out = [];
    var page = function (n) {
      return t.want(cardCommand(CARD_INS.getChange, n, '', 0), 'to say what its change is made of').then(function (d) {
        var h = String(d || '').toLowerCase();
        var count = parseInt(h.substr(0, 2), 16);
        if (!/^[0-9a-f]+$/.test(h) || !(count >= 0 && count <= CARD_CHANGE_PAGE) || h.length !== 2 + count * 166) {
          throw cardError('refused', 'The card did not say what its change is made of.', { sw: '' });
        }
        for (var k = 0; k < count; k++) {
          var q = h.substr(2 + k * 166, 166);
          out.push({ number: parseInt(q.substr(0, 2), 16), amount: cardU32(q, 1), keyset: q.substr(10, 16), date: cardU32(q, 13), B_: q.substr(34, 66), K: q.substr(100, 66) });
        }
        return (count === CARD_CHANGE_PAGE && out.length < CARD_CHANGE_MOST) ? page(n + 1) : out;
      });
    };
    return page(0);
  }

  /* The blinded message an opening is, as the card said it (GET_CHANGE): what says which of its openings an output of ours is. '' for
   * none. */
  function cardOpeningB(card, op) {
    return (op && op.B_) ? String(op.B_).toLowerCase() : '';
  }

  /* The mint's key for an opening's amount in its keyset, compressed, as this phone has the keyset: '' where the keyset or the size
   * is not known here. */
  function cardMintKeyFor(w, op) {
    try {
      var id = op && op.keyset ? cardFullId(w, op.keyset) : '';
      var ks = id ? keysetFor(w, id) : null;
      var K = ks && ks.keys ? String(ks.keys[String(op.amount)] || '').toLowerCase() : '';
      return /^0[23][0-9a-f]{64}$/.test(K) ? K : '';
    } catch (e) { return ''; }
  }

  /* An opening (software 1.21 and on) bound to a key that is not the mint's for its amount: the till named another at
   * SPEND_ALL_CHANGE, and the mint's answer, which is under its real key, can never be loaded under the bound one. Only the
   * holder's own say mends it (`cardMend`: LOAD_CHANGE under the real key, with the PIN and the owner's grant or the held tap,
   * software 1.22); else it can only be given up (`cardGiveUp`). False where the mint's key is not known here. */
  function cardPoisoned(w, op) {
    if (!op || !op.K) return false;
    var real = cardMintKeyFor(w, op);
    return !!real && real !== String(op.K).toLowerCase();
  }

  /* ---- the keys of a keyset, taught to the card (2.3, KEYSET_KEYS) ------------------------------------------------------------
   *
   * A card makes change for itself only in a keyset whose keys it was taught (SPEND_ALL_CHANGE answers 6A9F otherwise), and puts a
   * piece of that change on only under a key shown to be one of them (LOAD_CHANGE answers 6A9F otherwise). Teaching wants the PIN
   * given in the tap (the owner's grant alone does not teach): P1 = 0 the keyset and the text NUT-02 hashes after its keys (none for
   * an ID of version 00; for 01 "|unit:…", then the fee and the expiry where the mint names them), P1 = 1 six keys a command, every key
   * of the keyset in increasing amount (64 at most), and P1 = 2, which the card answers with the ID it worked out from them; nothing
   * else may come between. The card keeps the top of a tree of the keys: a leaf SHA-256(00 || amount (8) || K), a missing leaf
   * SHA-256(02), a node SHA-256(01 || left || right). Showing a key (P1 = 3) is its leaf's path up that tree.
   *
   * This phone teaches the mint's keysets the card holds and has not been taught, after every write with the PIN (`cardTeachKeys`),
   * and checks the ID the card answers against the keyset's whole name before it counts it taught. A keyset whose keys do not hash to
   * its name here, of more than 64 keys, or of version 00 whose amounts are not 1, 2, 4 and on, is not taught: no change is made in it,
   * and a till pays it exactly. */
  var CARD_KEYS_MOST = 64;
  var CARD_KEYS_TAIL_MOST = 64;
  var CARD_KEYS_A_COMMAND = 6;
  function cardKeyAmountHex(a) {
    var n = BigInt(String(a));
    return ('0000000000000000' + n.toString(16)).slice(-16);
  }
  function cardKeysNode(l, r) { return sha256([1].concat(l, r)); }
  function cardKeysLevels(leaves) {
    var level = leaves.slice(), size = 1;
    while (size < level.length) size *= 2;
    while (level.length < size) level.push(sha256([2]));
    var levels = [level];
    while (level.length > 1) {
      var up = [];
      for (var i = 0; i < level.length; i += 2) up.push(cardKeysNode(level[i], level[i + 1]));
      level = up;
      levels.push(level);
    }
    return levels;
  }

  /* A keyset of this phone's mint as the card is taught it, by its short name and unit: { id, keyset (8 bytes), version, tail (hex),
   * keys: [{ amount, K }] in increasing amount, wire: the keys as P1 = 1 sends them (41 bytes each, hex), leaves }. Null where it cannot
   * be taught (`cardKeysetTaught`'s rules above), or this phone does not have its keys. */
  function cardKeysetTeach(w, short, unit) {
    try {
      var id = cardFullId(w, short, unit);
      var ks = id ? keysetFor(w, id) : null;
      if (!ks || !ks.keys) return null;
      var u = String(ks.unit || unit || '').toLowerCase();
      if (u !== 'sat' && u !== 'usd') return null;
      var keys = Object.keys(ks.keys).map(function (a) { return { amount: String(a), K: String(ks.keys[a]).toLowerCase() }; });
      if (!keys.length || keys.length > CARD_KEYS_MOST) return null;
      if (!keys.every(function (k) { return /^[0-9]+$/.test(k.amount) && BigInt(k.amount) > BigInt(0) && /^0[23][0-9a-f]{64}$/.test(k.K); })) return null;
      keys.sort(function (a, b) { var x = BigInt(a.amount), y = BigInt(b.amount); return x < y ? -1 : x > y ? 1 : 0; });
      var version = parseInt(String(id).substr(0, 2), 16);
      var tail = '', want = '';
      if (version === 0) {
        // the n-th key's amount is 2^n
        if (!keys.every(function (k, n) { return BigInt(k.amount) === (BigInt(1) << BigInt(n)); })) return null;
        want = '00' + hexOf(sha256(keys.reduce(function (all, k) { return all.concat(cardBytesOf(k.K)); }, []))).slice(0, 14);
      } else if (version === 1) {
        var meta = (typeof ks.toMintKeys === 'function' ? ks.toMintKeys() : null) || {};
        // (the fee as the mint lists it, a whole number of parts per thousand: written as text, as NUT-02 hashes it)
        var feeText = String(meta.input_fee_ppk === undefined || meta.input_fee_ppk === null ? (ks.fee || 0) : meta.input_fee_ppk);
        var fee = /^[0-9]+$/.test(feeText) && feeText !== '0' ? feeText : '', expiry = meta.final_expiry;
        tail = '|unit:' + u + (fee ? '|input_fee_ppk:' + fee : '') + (expiry ? '|final_expiry:' + expiry : '');
        if (tail.length > CARD_KEYS_TAIL_MOST) return null;
        var text = keys.map(function (k) { return k.amount + ':' + k.K; }).join(',') + tail;
        want = '01' + hexOf(sha256(cardAscii(text)));
      } else return null;
      if (want !== String(id).toLowerCase()) return null;
      var wire = keys.map(function (k) { return cardKeyAmountHex(k.amount) + k.K; });
      return { id: String(id).toLowerCase(), keyset: cardShortId(id), version: version, tail: hexOf(cardAscii(tail)), unit: u, keys: keys, wire: wire,
               leaves: wire.map(function (x) { return sha256([0].concat(cardBytesOf(x))); }) };
    } catch (e) { return null; }
  }

  /* The path that shows `K` for `amount` to be one of a keyset's keys (KEYSET_KEYS P1 = 3's leaf index, depth and path), as hex: index
   * (1) || depth (1) || the siblings from the leaf up. '' where the key is not one of them. */
  function cardKeyPath(set, amount, K) {
    var leaf = cardKeyAmountHex(amount) + String(K || '').toLowerCase();
    var at = set ? set.wire.indexOf(leaf) : -1;
    if (at < 0) return '';
    var levels = cardKeysLevels(set.leaves);
    var path = '', i = at;
    for (var h = 0; h < levels.length - 1; h++) { path += hexOf(levels[h][i ^ 1]); i >>= 1; }
    return cardByte(at) + cardByte(levels.length - 1) + path;
  }

  /* One keyset taught (P1 = 0, the keys six a command, P1 = 2), the ID the card answers held to the keyset's name. Resolves true where
   * the card took it, false where it refused it (6A80: keys that do not hash to the keyset it names; 6A88: no entry). Rejects for a card
   * that leaves, and with `pin-needed` where the PIN is not given in this tap (6982). */
  function cardTeachOne(t, set) {
    var commands = [];
    for (var at = 0; at < set.wire.length; at += CARD_KEYS_A_COMMAND) commands.push(cardCommand(CARD_INS.keysetKeys, 1, set.wire.slice(at, at + CARD_KEYS_A_COMMAND).join('')));
    var refused = function (sw) {
      if (sw === '6982') throw cardError('pin-needed', 'Card needs PIN entered.', { sw: sw });
      return false;
    };
    return t.ask(cardCommand(CARD_INS.keysetKeys, 0, set.keyset + set.tail)).then(function (r) {
      if (r.sw !== '9000') return refused(r.sw);
      var many = (commands.length > 1 && t.canMany()) ? t.many(commands) : Promise.resolve(null);
      return many.then(function (got) {
        if (got) {
          if (got.lost && got.length < commands.length) throw cardError('gone', 'Card taken away too soon.');
          var bad = got.filter(function (x) { return x.sw !== '9000'; })[0];
          return bad ? refused(bad.sw) : true;
        }
        return commands.reduce(function (chain, c) {
          return chain.then(function (good) { return good ? t.ask(c).then(function (r2) { return r2.sw === '9000' ? true : refused(r2.sw); }) : false; });
        }, Promise.resolve(true));
      }).then(function (good) {
        if (!good) return false;
        return t.ask(cardCommand(CARD_INS.keysetKeys, 2, '', 0)).then(function (r3) {
          if (r3.sw !== '9000') return refused(r3.sw);
          var said = String(r3.data || '').toLowerCase();
          // the ID the card worked out: eight bytes for version 00, the whole 33 for 01
          if (said !== (set.version === 0 ? set.id.slice(0, 16) : set.id)) {
            console.warn('[foxy] card: it worked out another ID for a keyset than the mint names; that keyset is not counted taught');
            return false;
          }
          return true;
        });
      });
    });
  }

  /* The keysets of this phone's mint a card holds and has not been taught (`card.keysets`, its table), and those of `more` (short
   * names: pieces just written) it did not hold before, which a load has just entered: each { keyset, unit }. Only the mint's keysets
   * still in use: no change is made in another. */
  function cardTeachDue(w, card, more) {
    var out = [], seen = {};
    var list = Array.isArray(card.keysets) ? card.keysets : [];
    list.forEach(function (e) { seen[e.keyset] = true; if (!e.keys) out.push({ keyset: e.keyset, unit: e.unit }); });
    (more || []).forEach(function (m) { if (m && m.keyset && !seen[m.keyset]) { seen[m.keyset] = true; out.push({ keyset: m.keyset, unit: m.unit || '' }); } });
    return out.filter(function (e) {
      var id = cardFullId(w, e.keyset, e.unit || undefined);
      var ks = id ? keysetFor(w, id) : null;
      return !!ks && ks.isActive !== false;
    });
  }

  /* Teach a card the keys of every keyset of its mint it holds untaught (`cardTeachDue`), in a tap in which its PIN is given
   * (`t.pinShown`, `card.pinGiven`), at this phone's mint, which is the card's. The table is read first where this tap has not read it.
   * `more`: the keysets of pieces just written. Resolves how many were taught. Never rejects but for a card that leaves: a teaching that
   * did not end is simply taught again at the next write with the PIN, and the card only marks a keyset taught at the end of one. */
  function cardTeachKeys(t, card, more) {
    if (!(t.pinShown || card.pinGiven) || !card.record) return Promise.resolve(0);
    var w = wallet;
    if (!w || canonicalMint(mintOf(w)) !== canonicalMint(card.record.mint || '')) return Promise.resolve(0);
    var table = Array.isArray(card.keysets) ? Promise.resolve() : t.want(cardCommand(CARD_INS.card, 2, '', 0), 'to give its table of keysets').then(function (d) {
      card.keysets = cardTableOf(d).list;
    });
    var taught = 0;
    return table.then(function () {
      return cardTeachDue(w, card, more).reduce(function (chain, e) {
        return chain.then(function (go) {
          if (!go) return false;
          var set = /** @type {any} */ (cardKeysetTeach(w, e.keyset, e.unit || undefined));
          if (!set) { console.log('[foxy] card: a keyset of its mint cannot be taught to it (its keys and its name do not agree here); no change is made in it'); return true; }
          return cardTeachOne(t, set).then(function (good) {
            if (!good) return true;
            taught += 1;
            var have = (card.keysets || []).filter(function (x) { return x.keyset === set.keyset; })[0];
            if (have) have.keys = true;
            else card.keysets = (card.keysets || []).concat([{ keyset: set.keyset, unit: set.unit, marked: false, keys: true }]);
            return true;
          }, function (e2) {
            if (e2 && e2.card === 'pin-needed') return false;
            throw e2;
          });
        });
      }, Promise.resolve(true));
    }).then(function () {
      if (taught) console.log('[foxy] card: taught the keys of ' + taught + ' keyset' + (taught === 1 ? '' : 's') + ' of its mint');
      return taught;
    }, function (e) {
      if (e && e.card === 'gone') throw e;
      console.warn('[foxy] card: its keysets could not be taught in this tap: ' + ((e && e.message) || e));
      return taught;
    });
  }

  /* How many keysets a write with the PIN onto a card now would teach it as well (`cardTeachKeys`): this phone's mint's keysets in use, of
   * each unit the card holds (its record's, and the other on a card of both), that its table does not say were taught, or all of them
   * where its table was not read. None at another mint than the card's. */
  function cardTeachCount(card) {
    try {
      var w = wallet;
      var whole = card && (card.whole || card);
      if (!w || !whole || !whole.record) return 0;
      if (whole.record.mint && canonicalMint(whole.record.mint) !== canonicalMint(mintOf(w))) return 0;
      var units = cardBoth(whole) ? ['sat', 'usd'] : [whole.record.unit === 'usd' ? 'usd' : 'sat'];
      var at = mintOf(w), sets = keysetsOf(at, w);
      var table = Array.isArray(whole.keysets) ? whole : card;
      return keysetIdsFor(w).filter(function (id) {
        var ks = keysetFor(w, id);
        return !!ks && ks.isActive !== false && units.indexOf(keysetUnit(at, id, w, sets)) >= 0 && cardKeysetTaught(table, cardShortId(id)) !== true;
      }).length;
    } catch (e) { return 0; }
  }
  /* The most pieces one tap writes onto `card` within its five seconds: a load (`kind` 'load') or a payment's change ('change'), each less
   * CARD_TEACH_MS for every keyset the tap would teach (`cardTeachCount`). One at the least. */
  function cardTapCap(card, kind) {
    var own = kind === 'change' ? CARD_PAY_OWN_MS : cardLoadOwnMs();
    return Math.max(1, Math.floor(((kind === 'change' ? CARD_CHANGE_TAP_MS : CARD_TAP_MS) - own - cardTeachCount(card) * CARD_TEACH_MS) / (kind === 'change' ? CARD_PIECE_MS : cardProvedMs(card))));
  }

  /* Whether a card was taught a keyset's keys, by its table as last read in this time in the field: true, false, or null where its
   * table was not read. */
  function cardKeysetTaught(card, short) {
    if (!card || !Array.isArray(card.keysets)) return null;
    var e = card.keysets.filter(function (x) { return x.keyset === short; })[0];
    return !!(e && e.keys);
  }

  /* The card's own change of one row written by LOAD_CHANGE (1.21): for each output, the card's opening with the same blinded
   * message, and the mint's signature, its key (uncompressed, as the card takes points) and its proof sent to it. The card checks
   * the key against the one it kept, checks the proof, takes its factor off and answers the place and the piece. Answers
   * { pieces, stuck }, the pieces already on the card (`landed` is told each). An output with no opening listed is not lost: the card
   * lets an opening go when its piece is on it. One whose opening is gone was written already, or is beyond reach; one with no proof
   * from the mint cannot be loaded at all.
   *
   * An opening bound to a key that is not the mint's (a till named another at the payment: GET_CHANGE says the key it kept) is bound
   * to the mint's own key only with the holder's say in this tap (`mend`: the PIN given and the owner's grant, or with no owner the
   * history held for, and no payment in it). Without it nothing is sent for it and it is `stuck` as `key`, to be mended (`cardMend`).
   * With it, a refusal of the key or the proof is `signature` and counted in `refused`; 6982 (no say) leaves it `key`, and 6985 (a tap
   * that paid) stops the write.
   *
   * (2.3) Before each LOAD_CHANGE the key its opening is bound to is shown to be one of its keyset's keys (KEYSET_KEYS P1 = 3: the
   * leaf's path up the tree of the keys the card was taught, `cardKeyPath`), from anyone and with no PIN. A mended opening is shown
   * with the mint's own key instead (P1 = 3 with another key), which binds it to that key, under the PIN and the holder's say in a tap
   * that paid nothing. A card that was not taught the keyset (6A9F), or whose keys are not the ones this phone has for it, keeps the
   * opening, and its output is `stuck` as `keys`: it goes on at the holder's phone, which teaches the card at a write with the PIN
   * (`cardTeachKeys`), where this tap had the PIN it is taught here and shown again. What each refusal means is in one place
   * (`cardShowRefusal`, `cardLoadChangeRefusal`).
   *
   * An output is the card's opening with the same blinded message, whatever keyset the opening names: a till names one keyset to the
   * card and may post the swap in another of the same unit, and the mint signs it there. The opening is then moved to the keyset the
   * mint signed in as it is bound to the mint's key (KEYSET_KEYS P1 = 3 with that key and that keyset), which is the holder's say as a
   * mended key is: without it the output is `key`, to be mended (`cardMend`). An opening of the blinded message whose amount is not the
   * one the mint signed for can never take that answer (`signature`), nor one of the other unit (`unit`). */
  function cardShowRefusal(sw, other) {
    if (sw === '6a88') return 'gone';
    if (sw === '6a9f') return 'keys';
    if (sw === '6a9b') return 'unit';
    if (sw === '6a80') return other ? 'signature' : 'keys';
    if (other && sw === '6982') return 'key';
    if (other && sw === '6985') throw cardError('paid-here', 'This card has just paid, so it does not take this change in the same tap. Take it away from the phone and tap it again.');
    throw cardRefused(sw, 'to show the key of its change');
  }
  /* LOAD_CHANGE's refusals: 'gone' (6A88, the opening is not owed: its piece went on already), 'signature' (6A80, the mint's answer does not
   * fit it), 'keys' (6A9F, its key not shown), 'on-card' (6A94, its piece is on the card already, and the opening is let go). A card of 2.3
   * never refuses its own change for the day's pieces (the payment counted it when it was signed); one that says 6A8F all the same stops the
   * write with the change still owed, and it goes on at a later tap. Anything else is thrown as refused. */
  function cardLoadChangeRefusal(sw) {
    if (sw === '6a88') return 'gone';
    if (sw === '6a80') return 'signature';
    if (sw === '6a9f') return 'keys';
    if (sw === '6a94') return 'on-card';
    if (sw === '6a8f') throw cardError('loads-today', 'The card has taken all the pieces it takes in a day. Its change is still owed to it, and goes on at a later tap.', { sw: sw });
    throw cardRefused(sw, 'to take its change');
  }
  /* An output of the card's own change ends only on the card's own proof that its piece is on it: LOAD_CHANGE's 9000 (or a listing of
   * its nonce) is a word anything between the phone and the card can say, with a piece made up. GET_DLEQ for the piece's place gives
   * the r the card kept with it, its blinding factor, and hash_to_curve(the piece's secret) + r·G rebuilds the blinded message owed
   * only where the card that made the opening wrote this piece (r is known to nobody else). `writ`: [{ b, nonce, date, place }], each
   * output a 9000 or an earlier tap wrote; resolves [{ b, piece, ok }], `ok` true where the card proved it, false where its place holds
   * no proof (empty, spent, or never written), and null where what it gave rebuilds another blinded message (a piece made up). Two
   * places to a command. Rejects where the card leaves. */
  function cardChangeProve(t, card, writ) {
    var CT = window.CashuTS, out = [], walk = Promise.resolve();
    var rebuilds = function (x, d) {
      try {
        var secret = cardSecretOf(card, x.nonce, x.date);
        var b = CT.blindMessage(new TextEncoder().encode(secret), BigInt('0x' + d.r));
        return String(b.B_.toHex(true)).toLowerCase() === String(x.b.B_).toLowerCase();
      } catch (e) { return false; }
    };
    /* the card's keys for the pieces' date, which build their secret: asked of the card where this phone does not know them (a phone that
     * did not take the payment: the holder's, mending), as a read asks (`cardKeysFor`) */
    walk = cardKeysFor(t, card, writ.map(function (x) { return { i: x.place, date: x.date }; })).then(function () {
      // (a tap whose PIN is given, where the card would not answer BEGIN for them (it read its history): GROUP_KEYS, under that PIN)
      if (!(t.pinShown || card.pinGiven)) return null;
      var dates = {};
      writ.forEach(function (x) { var d = (Number(x.date) || 0) >>> 0; if (!cardKeysOf(card.key, d, card.record && card.record.refundKey)) dates[d] = true; });
      return Object.keys(dates).reduce(function (chain, d) {
        return chain.then(function () {
          return cardGroupKeys(t, card, Number(d), false).then(null, function (e) { if (e && (e.card === 'gone' || e.card === 'keys-changed')) throw e; });
        });
      }, Promise.resolve());
    });
    for (var at = 0; at < writ.length; at += 2) {
      (function (two) {
        walk = walk.then(function () {
          if (!two.every(function (x) { return x.place >= 0 && x.place < 128; })) return { sw: '6a83', data: '' };
          return t.ask(cardCommand(CARD_INS.dleq, two[0].place, '', 0, two.length > 1 ? two[1].place : 255));
        }).then(function (r) {
          var list = cardDleqParse(r.sw === '9000' ? r.data : '', two.length);
          two.forEach(function (x, k) {
            var d = list[k] ? cardDleqOf(list[k]) : null;
            if (d) lastDleq[x.place] = d; else delete lastDleq[x.place];
            out.push({ b: x.b, piece: x.piece || null, ok: !d ? false : (rebuilds(x, d) ? true : null) });
          });
        });
      })(writ.slice(at, at + 2));
    }
    return walk.then(function () { return out; });
  }

  /* `cardChangeProve` for places each of which may be any of several outputs (`fits`): the place's r is asked once, and is held against each
   * output's blinded message in turn. Resolves [{ b, ok }], one for every output a place proved (ok true), and none for the rest. */
  function cardChangeProveAll(t, card, one) {
    var CT = window.CashuTS;
    return cardChangeProve(t, card, one.map(function (x) { return { b: x.b, nonce: x.nonce, date: x.date, place: x.place, piece: null }; })).then(function () {
      // (each place's r as that asking read it, `lastDleq`: one command a place, never asked twice)
      var out = [];
      one.forEach(function (x) {
        var d = lastDleq[x.place];
        if (!d) return;
        var secret = '';
        try { secret = cardSecretOf(card, x.nonce, x.date); } catch (e) { return; }
        var B = '';
        try { B = String(CT.blindMessage(new TextEncoder().encode(secret), BigInt('0x' + d.r)).B_.toHex(true)).toLowerCase(); } catch (e2) { return; }
        x.fits.forEach(function (b) { if (B === String(b.B_).toLowerCase()) out.push({ b: b, ok: true }); });
      });
      return out;
    });
  }
  // the r each place gave at the last proving (`cardChangeProve`), by place, for `cardChangeProveAll`
  var lastDleq = /** @type {Object<number, {e: string, s: string, r: string}>} */ ({});

  /* The mark on an owed output that the card answered it written (`written`: the nonce, its date and its place), set or let go. */
  function cardChangeMark(rowId, B_, mark) {
    try {
      mustSave(CARD_OWED, cardStore(CARD_OWED).map(function (r) {
        if (!r || r.id !== rowId || !Array.isArray(r.blind)) return r;
        return Object.assign({}, r, { blind: r.blind.map(function (x) {
          if (String(x.B_).toLowerCase() !== String(B_).toLowerCase()) return x;
          var y = Object.assign({}, x);
          delete y.written; delete y.writtenDate; delete y.writtenC; delete y.place; delete y.spentSeen;
          return mark ? Object.assign(y, mark) : y;
        }) });
      }));
    } catch (e) { /* the mark is for the next tap; the change stays owed either way */ }
  }

  /* Change the card says is not owed (its opening gone, 6A88, or the piece on it already, 6A94), or whose opening the openings it lists do not
   * name, stays owed, on a card of 2.3 as of 3.0 (the owner's decision 12 = A, 2026-11-20): a card's word ends nothing. A GET_CHANGE read in
   * this tap that no longer lists the opening is used as a lead: the card's pieces of that size and date are proved one by one by their r
   * (`cardChangeProve`), and one that rebuilds the blinded message owed is that change, on the card, which ends it. Otherwise it stays owed,
   * asked again at the next tap, until a read shows it on the card or the mint shows it spent; its owner may give it up by hand
   * (`cardGiveUp`). */

  // the most places a tap looks through for change whose opening the card no longer lists, and how many taps of a row look at all
  var CARD_CHANGE_LOOK = 12, CARD_CHANGE_LOOK_TAPS = 3;
  function cardLoadChange(t, card, row, openings, landed, mend, writing) {
    var CT = window.CashuTS;
    var date = Number(row.date) || 0, pieces = [], stuck = [], refused = 0, mended = 0;
    /* outputs answered written (9000, or at an earlier tap), proved by the card's r below (`cardChangeProve`); outputs the card said are not
     * owed (asked of a fresh GET_CHANGE below), and outputs whose opening is not listed (looked for among its pieces below) */
    var writ = [], doubted = [], unlisted = [];
    var placeOfNonce = {};
    (card.pieces || []).forEach(function (x) { if (x && x.nonce && Number.isInteger(x.i)) placeOfNonce[x.nonce] = x.i; });
    var wide = function (hex) { return CT.pointFromHex(String(hex)).toHex(false); };
    var w = wallet;
    var atMint = !!w && !!card.record && canonicalMint(mintOf(w)) === canonicalMint(card.record.mint || '');
    var unit = cardRowUnit(row);
    /* the card shown the key of an opening, and where it was not taught the keyset and the PIN is in this tap, taught it and shown again;
     * `to`, another keyset the opening is moved to with the key (the one the mint signed in), whose tree the path is of */
    var show = function (hit, key, other, to) {
      var set = /** @type {any} */ (atMint ? cardKeysetTeach(w, to || hit.keyset, unit) : null);
      var path = set ? cardKeyPath(set, hit.amount, key) : '';
      if (!path) return Promise.resolve(other ? 'signature' : 'keys');
      var apdu = cardCommand(CARD_INS.keysetKeys, 3, cardByte(hit.number) + path + (other ? key : '') + (to ? to : ''));
      var once = function (again) {
        return t.ask(apdu).then(function (r) {
          if (r.sw === '9000') return '';
          var why = cardShowRefusal(r.sw, other);
          if (why !== 'keys' || again || !(t.pinShown || card.pinGiven)) return why;
          return cardTeachOne(t, set).then(function (good) {
            if (!good) return why;
            (card.keysets || []).forEach(function (x) { if (x.keyset === set.keyset) x.keys = true; });
            return once(true);
          }, function (e) { if (e && e.card === 'pin-needed') return why; throw e; });
        });
      };
      return once(false);
    };
    return (row.blind || []).reduce(function (chain, b) {
      return chain.then(function () {
        var amount = satsOf(b.amount), short = cardShortId(b.id), hit = /** @type {any} */ (null);
        // the card's opening of this blinded message, by the blinded message alone (whatever keyset the card was told)
        (openings || []).forEach(function (op) {
          if (!hit && op.B_ === String(b.B_).toLowerCase()) hit = op;
        });
        /* (3.0: the card's word that no opening waits for this change, or that it is gone or on the card already, ends nothing: anything
         * between the phone and the card can say it. The change stays owed, and the owner may give it up by hand, `cardGiveUp`.) */
        /* A piece the card answered as written at an earlier tap (`written`): done once the card proves it by its r (`cardChangeProve`),
         * at its place as it was answered, or as a read of the card lists its nonce. Never by the listing alone, which can be made up. */
        if (b.written) {
          var wPlace = Number.isInteger(b.place) ? b.place : (placeOfNonce[b.written] !== undefined ? placeOfNonce[b.written] : -1);
          writ.push({ b: b, nonce: String(b.written), date: Number(b.writtenDate != null ? b.writtenDate : date) || 0, place: wPlace, piece: null });
          return null;
        }
        // not listed by this tap's GET_CHANGE: looked for on the card, below; owed until it is found there
        if (!hit) { unlisted.push(b); return null; }
        // listed: whatever looks for it found before (a reader that hid it), it is written as any opening is
        if (Number(row.looks) > 0) { row = Object.assign({}, row, { looks: 0 }); try { mustSave(CARD_OWED, cardStore(CARD_OWED).map(function (r) { return (r && r.id === row.id) ? Object.assign({}, r, { looks: 0 }) : r; })); } catch (eL0) {} }
        // made for another amount, or in the other unit than the keyset the mint signed in: no answer of the mint's will ever fit it
        if (hit.amount !== amount) { stuck.push({ blind: b, why: 'signature' }); return null; }
        var to = (short && hit.keyset !== short) ? short : '';
        if (to && w) {
          var opUnit = keysetUnit(mintOf(w), cardFullId(w, hit.keyset) || hit.keyset, w);
          if (opUnit && opUnit !== unit) { stuck.push({ blind: b, why: 'unit' }); return null; }
        }
        if (!(b.dleq && b.dleq.e && b.dleq.s)) { stuck.push({ blind: b, why: 'no-proof' }); return null; }
        /* the key the card kept with the opening, against the mint's for the size: another is a till's, and wants the holder's say; and an
         * opening of another keyset than the one the mint signed in is moved there with the mint's key, which wants it too */
        var other = false, real = '';
        try { real = CT.pointFromHex(String(b.K)).toHex(true).toLowerCase(); other = (!!hit.K && real !== String(hit.K).toLowerCase()) || !!to; } catch (eK) { other = true; }
        if (other && !mend) { stuck.push({ blind: b, why: 'key' }); return null; }
        var data;
        try { data = wide(b.C_) + wide(b.K) + String(b.dleq.e).toLowerCase() + String(b.dleq.s).toLowerCase(); }
        catch (e) { stuck.push({ blind: b, why: 'signature' }); return null; }
        if (to) console.log('[foxy] card: an opening of ' + amount + ' named another keyset than the one the mint signed it in; it is moved there under the mint’s key, and its answer sent');
        else if (other) console.log('[foxy] card: an opening of ' + amount + ' was bound to a key that is not the mint’s; it is bound to the mint’s own key, and its answer sent');
        return show(hit, other ? real : String(hit.K).toLowerCase(), other, to).then(function (why0) {
          // a word that it is not owed: asked again of a fresh GET_CHANGE, below, and owed until it is found on the card
          if (why0 === 'gone') { doubted.push(b); return null; }
          if (why0) { stuck.push({ blind: b, why: why0 }); if (other && why0 === 'signature') refused += 1; return null; }
          // (P2 bit 1: the reader's word on keys per load, as LOAD_PROOF takes it; the card made this piece's secret itself)
          return t.ask(cardCommand(CARD_INS.loadChange, hit.number, data, 83, CARD_LOAD_KEYED)).then(function (r) {
            if (r.sw !== '9000') {
              var why = cardLoadChangeRefusal(r.sw);
              if (why === 'gone' || why === 'on-card') { doubted.push(b); return null; }
              stuck.push({ blind: b, why: why });
              if (other && why === 'signature') refused += 1;
              return null;
            }
            if (!cardHexOk(r.data, 83)) throw cardRefused('', 'to take its change');
            var h = String(r.data).toLowerCase();
            var piece = { keyset: h.substr(4, 16), amount: cardU32(h, 10), nonce: h.substr(28, 64), C: h.substr(92, 66), date: cardU32(h, 79) };
            var place = parseInt(h.substr(0, 2), 16) & 0x7f;
            /* (a card this phone knows to have no room for proofs, `cardNoRoomOf`, keeps no r with the piece (its second byte 00), and has nothing
             * to prove it by: taken on its word, as before, for that card alone) */
            if (h.substr(2, 2) === '00' && cardNoRoomOf(card.key)) {
              pieces.push(piece);
              if (other) mended += amount;
              try { landed(piece); } catch (eN) {}
              return null;
            }
            /* The card's 9000 is written down against its output at once (`written`, with the piece's date and place): a tap cut short after
             * it leaves the row owed, and the output ends only once the card proves the piece by its r (`cardChangeProve`, below, or at
             * the next tap). */
            cardChangeMark(row.id, b.B_, { written: piece.nonce, writtenDate: piece.date, writtenC: piece.C, place: place });
            // (said as written on the screen at once; counted as on the card only once proved, below)
            try { if (typeof writing === 'function') writing(piece); } catch (eWr) {}
            if (other) mended += amount;
            writ.push({ b: b, nonce: piece.nonce, date: piece.date, place: place, piece: piece });
            return null;
          });
        });
      });
    }, Promise.resolve()).then(function () {
      // a word that the change is not owed: a fresh GET_CHANGE says whether its opening is still listed (owed, and tried again) or not (looked for)
      if (!doubted.length) return null;
      return cardOpenings(t).then(function (fresh) {
        var listed = {};
        (fresh || []).forEach(function (op) { if (op && op.B_) listed[String(op.B_).toLowerCase()] = true; });
        doubted.forEach(function (b) { if (listed[String(b.B_).toLowerCase()]) stuck.push({ blind: b, why: 'unlisted' }); else unlisted.push(b); });
      });
    }).then(function () {
      if (!writ.length) return null;
      return cardChangeProve(t, card, writ).then(function (proved) {
        proved.forEach(function (x) {
          if (x.ok === true) {
            var piece = x.piece || { keyset: cardShortId(x.b.id), amount: satsOf(x.b.amount), nonce: String(x.b.written), date: Number(x.b.writtenDate) || 0, C: String(x.b.writtenC || '') };
            pieces.push(piece);
            // proved: off the row at once, so a row left owed for another of its outputs does not ask for this one again
            try {
              mustSave(CARD_OWED, cardStore(CARD_OWED).map(function (r) {
                if (!r || r.id !== row.id || !Array.isArray(r.blind)) return r;
                var keep = r.blind.filter(function (y) { return String(y.B_).toLowerCase() !== String(x.b.B_).toLowerCase(); });
                return keep.length === r.blind.length ? r : Object.assign({}, r, { blind: keep }, cardFig(cardRowUnit(r), keep.reduce(function (m, y) { return m + satsOf(y.amount); }, 0)));
              }).filter(function (r) { return !(r && r.id === row.id && Array.isArray(r.blind) && !r.blind.length); }));
            } catch (eP) {}
            try { landed(piece); } catch (e) {}
            return;
          }
          // a piece made up: the mark goes, and the change is written again at the next tap (its opening is still on the card)
          if (x.ok === null) {
            cardChangeMark(row.id, x.b.B_, null);
            console.warn('[foxy] card: a piece said to be its change is not the one the card made (its r does not fit); the change is still owed');
          }
          // no proof at that place (spent, or never written): kept owed, marked for the mint to be asked after the tap (`cardChangeWrittenPrune`)
          if (x.ok === false) {
            var xs = writ.filter(function (y) { return y.b === x.b; })[0];
            if (xs) cardChangeMark(row.id, x.b.B_, { written: xs.nonce, writtenDate: xs.date, writtenC: x.b.writtenC || (xs.piece && xs.piece.C) || undefined, place: xs.place, noProof: Date.now() });
          }
          stuck.push({ blind: x.b, why: 'unlisted' });
        });
      });
    }).then(function () {
      /* An opening not listed: its piece looked for among the card's pieces of its size and date that this read lists by nonce, each proved
       * by its r. One that rebuilds the blinded message owed is that change, on the card (another phone wrote it): it is no longer owed. */
      if (!unlisted.length) return null;
      var missed = false;
      // looked for on CARD_CHANGE_LOOK_TAPS taps already: owed, and looked for no more (the 3 taps of 12 places, 36, cover a drawer of 128 only in part: past that it is its owner's to give up)
      if ((Number(row.looks) || 0) >= CARD_CHANGE_LOOK_TAPS) { unlisted.forEach(function (b) { stuck.push({ blind: b, why: 'unlisted' }); }); return null; }
      /* (the places of its size and date, by this tap's listing; where the listing was short, their nonces read whole, three to a command,
       * CARD_CHANGE_LOOK of them at the most in a tap) */
      /* (each place once for all the outputs looked for, and of its size and either date the output may carry: the row's, and the one a
       * card's answer gave it; CARD_CHANGE_LOOK places in a tap, the next ones at the next tap, so a deep drawer is looked through in turn) */
      var dateOk = function (b, x) { var d = Number(x.date) || 0; return d === date || (b.writtenDate != null && d === Number(b.writtenDate)); };
      var pool = (card.pieces || []).filter(function (x) {
        return x && Number.isInteger(x.i) && unlisted.some(function (b) { return satsOf(x.amount) === satsOf(b.amount) && dateOk(b, x); });
      });
      var turn = Math.max(0, Number(row.looks) || 0) * CARD_CHANGE_LOOK;
      var at0 = [], places = {};
      for (var q = 0; q < pool.length && at0.length < CARD_CHANGE_LOOK; q++) {
        var x0 = pool[(turn + q) % pool.length];
        if (!places[x0.i]) { places[x0.i] = x0; at0.push(x0); }
      }
      var nonceAt = {}, read = Promise.resolve();
      at0.forEach(function (x) { if (x.nonce) nonceAt[x.i] = String(x.nonce); });
      var bare = at0.filter(function (x) { return !x.nonce; });
      for (var k = 0; k < bare.length; k += 3) {
        (function (some) {
          read = read.then(function () {
            return t.want(cardCommand(CARD_INS.pieces, 0, some.map(function (x) { return cardByte(x.i); }).join(''), 0, 2), 'to show the pieces its change may be');
          }).then(function (d) {
            if (!cardHexOk(d, some.length * CARD_SLOT_BYTES)) return;
            some.forEach(function (x, j) {
              var slot = cardSlotOf(d.substr(j * CARD_SLOT_BYTES * 2, CARD_SLOT_BYTES * 2));
              if (slot.state === 'unspent' && slot.nonce) nonceAt[x.i] = slot.nonce;
            });
          });
        })(bare.slice(k, k + 3));
      }
      return read.then(function () {
        /* (each place proved once: its r, asked once, is held against every output of its size and date) */
        var one = [], forPlace = {};
        at0.forEach(function (x) {
          if (!nonceAt[x.i]) return;
          var fits = unlisted.filter(function (b) { return satsOf(x.amount) === satsOf(b.amount) && dateOk(b, x); });
          if (!fits.length) return;
          forPlace[x.i] = fits;
          one.push({ b: fits[0], nonce: nonceAt[x.i], date: Number(x.date) || 0, place: x.i, piece: null, fits: fits });
        });
        if (!one.length) return [];
        return cardChangeProveAll(t, card, one);
      }).then(function (res) {
        unlisted.forEach(function (b) {
          if (!res.some(function (r) { return r.b === b && r.ok === true; })) { stuck.push({ blind: b, why: 'unlisted' }); missed = true; return; }
          try {
            mustSave(CARD_OWED, cardStore(CARD_OWED).map(function (r) {
              if (!r || r.id !== row.id || !Array.isArray(r.blind)) return r;
              var keep = r.blind.filter(function (y) { return String(y.B_).toLowerCase() !== String(b.B_).toLowerCase(); });
              return Object.assign({}, r, { blind: keep }, cardFig(cardRowUnit(r), keep.reduce(function (m, y) { return m + satsOf(y.amount); }, 0)));
            }));
          } catch (eU) {}
          console.log('[foxy] card: change owed to it is on it already, proved by its r; no longer owed here');
        });
        /* a look that did not find all of it is counted on the row (`looks`): the next tap looks at the next places, and after
         * CARD_CHANGE_LOOK_TAPS such taps it is looked for no more, and stays owed, shown, for its owner to give up by hand */
        if (missed) {
          try { mustSave(CARD_OWED, cardStore(CARD_OWED).map(function (r) { return (r && r.id === row.id) ? Object.assign({}, r, { looks: (Number(r.looks) || 0) + 1 }) : r; })); } catch (eL) {}
        }
      });
    }).then(function () { return { pieces: pieces, stuck: stuck, refused: refused, mended: mended }; });
  }

  /* The change a payment's card has made for itself and is owed, by the payment's entry (`forHash`): the rows, and what they come to. */
  function cardBlindOwed(forHash) {
    var rows = cardStore(CARD_OWED).filter(function (r) { return r && Array.isArray(r.blind) && r.forHash === forHash; });
    // in the rows' own unit, which is the card's
    return { rows: rows, amount: rows.reduce(function (n, r) { return n + (r.stuck ? 0 : cardRowAmt(r)); }, 0) };
  }

  /* The row the card is owed for its own change, from the swap it was set out in
   * (`spec`, as `cardSwapWrite` wrote it) and what the mint signed for each output
   * of it (`sigs`, by blinded message: { id, amount, C_, dleq }). Null where the
   * mint has not signed every one, or its key for a size is not known: the row is
   * the only thing that can finish those pieces. `ownSwap`: `sigs` are the mint's
   * answer for this phone's own swap (`cardSwapFixed`, or asked again by its outputs
   * when that answer was lost, `cardChangeOwe`), the one answer whose missing proof is
   * noted (`cardNoProofNote`). Openings a card lists are not this phone's swap: what
   * the mint says of them notes nothing. */
  function cardBlindRow(spec, sigs, w, ownSwap) {
    var ch = spec && spec.change;
    if (!ch || !Array.isArray(ch.outs) || !ch.outs.length) return null;
    var ks = keysetFor(w, spec.keyset);
    var blind = [];
    for (var i = 0; i < ch.outs.length; i++) {
      var o = ch.outs[i], s = sigs[String(o.B_).toLowerCase()];
      /* in the keyset the mint signed in, which is not the one the card was told where the mint retired that one since (`cardSwapFixed`):
       * the card's opening is moved there as it is bound to that keyset's key (`cardLoadChange`) */
      var ksS = (s && s.id && String(s.id) !== String(spec.keyset)) ? (keysetFor(w, s.id) || null) : ks;
      var K = ksS && ksS.keys ? String(ksS.keys[String(o.amount)] || '') : '';
      if (!s || !K || satsOf(s.amount) !== satsOf(o.amount)) return null;
      // (a mint that signs a card's change with no proof: the card can never put it on, and no card is asked to make change there again)
      if (ownSwap && !(s.dleq && s.dleq.e && s.dleq.s)) cardNoProofNote(ch.mint || mintOf(w));
      blind.push({ amount: satsOf(o.amount), id: String((s && s.id) || spec.keyset), B_: String(o.B_).toLowerCase(), C_: String(s.C_).toLowerCase(), dleq: s.dleq || undefined, K: K });
    }
    /* Its figure in the unit of the keyset the card made it in: cents for a dollar card's change. Asked of the mint's list,
     * then of the keyset itself, the swap's row (CARD_SWAPS rows say their unit) and the wallet that has the keyset; never
     * guessed as sats, which would put a dollar card's cents under a sats name. None of them knowing makes no row. */
    // (`unitOf` of nothing is sats, so each is asked only where it names something)
    var said = function (u) { return u ? unitOf(u) : ''; };
    var unit = keysetUnit(ch.mint || mintOf(w), spec.keyset, w) || said(ks && ks.unit) || said(spec.unit) || said(w && w.unit);
    if (!unit) { console.warn('[foxy] card: change in a keyset of no unit known here; no row is made of it'); return null; }
    var row = { id: 'change-' + spec.id, card: ch.card, kind: 'change', mint: ch.mint, blind: blind,
                date: Number(ch.date) || 0, forHash: ch.forHash, at: Date.now() };
    return Object.assign(row, cardFig(unit, blind.reduce(function (n, b) { return n + b.amount; }, 0)));
  }

  /* A signature as the mint gave it, in the plain form a row keeps. */
  function cardSigOf(s) {
    var d = s && s.dleq && s.dleq.e && s.dleq.s ? { e: String(s.dleq.e), s: String(s.dleq.s) } : undefined;
    return { id: String(s.id), amount: Number(String(s.amount)), C_: String(s.C_).toLowerCase(), dleq: d };
  }

  /* The signatures the mint has already given for some blinded messages, asked for by them (NUT-09 restore): by blinded
   * message, in the form `cardSigOf` keeps. `outs`: [{ amount, B_, id }], `id` the keyset's whole name. The mint answers
   * the outputs it knows and no others (an output it never signed is not in the answer), and an answer is paired to its
   * blinded message by what the mint says it is for. Rejects where the mint does not answer in half a minute. */
  /* Never while a card is held (the keeper's rule, 2026-11-21): an asking that would go out while a call holds a card's link waits until it is
   * let go (`cardWhenFree`); one made in spite of that is counted for the suites (`_cardHeldAsks`). */
  function cardRestoreSigs(w, outs, label) {
    if (cardHolding.length) { var selfcardRestoreSigs = this, argscardRestoreSigs = arguments; return cardWhenFree(function () { return cardRestoreSigsNow.apply(selfcardRestoreSigs, argscardRestoreSigs); }); }
    return cardRestoreSigsNow.apply(this, arguments);
  }
  function cardRestoreSigsNow(w, outs, label) {
    if (cardHolding.length) { cardHeldAsks.push(String(label || '')); console.warn('[foxy] card: the mint was asked of a card\u2019s change while a card was held: ' + String(label || '')); }
    var CT = window.CashuTS;
    var asked = outs.map(function (o) { return { amount: CT.Amount.from(o.amount), B_: o.B_, id: o.id }; });
    return withTimeout(Promise.resolve(w.mint.restore({ outputs: asked })), 30000, label).then(function (res) {
      var back = (res && res.outputs) || [], list = (res && res.signatures) || [], sigs = {};
      back.forEach(function (o, i) { if (o && o.B_ && list[i]) sigs[String(o.B_).toLowerCase()] = cardSigOf(list[i]); });
      return sigs;
    });
  }

  /* The card's own change of a payment the mint has swapped, owed to it. Where the
   * swap's answer was there it is done already (`cardSwapFixed`). Where the answer
   * was lost and found after, the mint is asked for the signatures by the blinded
   * messages, as a lost locked send's outputs are (NUT-09): the card's change is
   * not made of anything this phone holds, but the mint remembers whom it signed
   * for. Resolves the row, or null when the payment made none. Rejects where the
   * mint cannot say yet; the caller notes it as due (`cardDueNote`). */
  function cardChangeOwe(row) {
    var spec = null;
    try { spec = cardSwapFor((FoxyWallet.tokenInfo(row.token) || {}).proofs || []); } catch (e) { spec = null; }
    if (!spec || !spec.change || !Array.isArray(spec.change.outs) || !spec.change.outs.length) return Promise.resolve(null);
    var have = cardStore(CARD_OWED).filter(function (r) { return r && r.id === 'change-' + spec.id; })[0];
    if (have) { cardSwapDrop(spec.id); return Promise.resolve(have); }
    var w;
    try { w = need(); } catch (e0) { return Promise.reject(e0); }
    if (!routeOpen()) return Promise.reject(cardError('no-route', 'There is no connection to the mint.'));
    var outs = spec.change.outs.map(function (o) { return { amount: o.amount, B_: o.B_, id: spec.keyset }; });
    return cardRestoreSigs(w, outs, 'the mint’s word on the card’s change').then(function (sigs) {
      var made = cardBlindRow(spec, sigs, w, true);
      if (!made) throw cardError('waiting', 'The mint has not said what it signed for the card’s change yet.', { id: row.id });
      var ours = made.id;
      /* One row for each output owed to the card (`cardOwedWithout`): a pickup that filed the same outputs under its own name first
       * (`fetch-`, the card tapped again while this answer was lost) leaves them to this row, not to a second (re-review of ccce61fc, M1). */
      mustSave(CARD_OWED, cardOwedWithout(cardStore(CARD_OWED).filter(function (r) { return !(r && r.id === ours); }), made).concat([made]));
      cardSwapDrop(spec.id);
      console.log('[foxy] card: the card’s own change of a payment whose answer was lost is had from the mint, ' + cardSaid(cardRowAmt(made), cardRowUnit(made)));
      return made;
    });
  }

  /* The swap of a card's payment is made, however it came to be known (the answer
   * in hand, or found again after it was lost): its change that the card made for
   * itself is owed to it, from the answer or, failing that, from the mint
   * (`cardChangeOwe`). Never fails the payment, which is made: where the mint
   * cannot say yet it is written down as due and asked again whenever this
   * phone connects (`cardDueRetry`). */
  function cardChangeKept(row) {
    return cardChangeOwe(row).then(null, function (e) {
      console.warn('[foxy] card: the card\u2019s own change of a payment that is made could not be had yet:', (e && e.message) || e);
      try { cardDueNote(row, 0, true); } catch (x) {}
      return null;
    });
  }

  /* Write owed pieces onto the card they are for. The PIN has been verified in
   * this tap already. Spent places are freed first. A piece already on the
   * card (by its nonce) is not written twice, so a tap that was cut short is
   * finished by the next. Answers { sats, done: [ids], left: [ids] }; rejects
   * only when nothing at all could be written for a reason worth saying.
   *
   * A row of the card's own change (`blind`) is finished here from the card's
   * openings, read once for all of them (`cardLoadChange`). One that cannot be
   * finished (`stuck`) is kept, marked, and left out of what is owed.
   *
   * `only`, where given, is the ids of the rows to write and no others (the owner's
   * phone, writing the change it fetched: `cardOwnerChange`), and `known` the
   * card's openings where they have been read in this tap already.
   *
   * `mend`: the PIN and the holder's say are in this tap (`cardMend`), and an opening of the card's own change that a till bound to
   * a key that is not the mint's is sent the mint's answer under the mint's key (`cardLoadChange`). Without it such an opening is kept
   * as stuck, `key`, and is what the holder's phone mends. The answer says how much was mended (`mended`) and how many the card
   * refused (`refused`). */
  /* LOAD_PROOF, as the card's software takes it: on a card of 1.23 labelled (P2 = 1) with the pieces' unit first, the record's unit too, so
   * that the card checks every piece against its table; on a card before it plain, as ever (a labelled load is a length it refuses, 6700).
   * `p1` 1 for one piece and the mint's proof. Two refusals of 1.23 are met here where they can be:
   *   6A99, sats onto a card with a limit and no rate: where this phone gave the owner's grant in the tap (`card.granted`), the rate is
   *         written first, at this phone's price, with the figures as the card says them, and the load sent again; otherwise said plainly;
   *   6A9D, a new currency on a card with no owner under the PIN alone: the holder's say is the history held for in the tap
   *         (`cardHoldOn`), and the load is sent again. */
  /* The card as it is after a write that went whole, from what was read of it in this tap and what the write put on it
   * (`cardWriteOwed`'s `pieces`): no read after the write, which was a fifth to a third of a second of every load. Null, and the
   * card is read again, wherever what it is now is not known for certain from that: a row not written or refused, the card's own
   * change (finished from its openings), a rate or a mint written to it in the tap, a piece of a keyset its table does not
   * name yet, or a count that does not add up. */
  function cardAfterWrite(card, wrote) {
    if (!card || !card.info || !card.slots || !wrote || !Array.isArray(wrote.pieces)) return null;
    if (wrote.blind || (wrote.left && wrote.left.length) || wrote.why || card.repointed || card.rated) return null;
    if (card.table && wrote.pieces.some(function (p) { return !card.table.of[p.keyset]; })) return null;
    // a card with no table yet given a piece of the other unit has one now (and another format), which only a read says
    var ru0 = (card.record && card.record.unit) || 'sat';
    if (!card.table && wrote.pieces.some(function (p) { return p.unit && p.unit !== ru0; })) return null;
    var info = Object.assign({}, card.info);
    var slots = card.slots.filter(function (x) { return !(wrote.cleared && x.state !== 'unspent'); });
    if (wrote.cleared) { info.empty = (Number(info.empty) || 0) + (Number(info.spent) || 0); info.spent = 0; }
    var n = wrote.pieces.length;
    if (!(Number(info.empty) >= n)) return null;
    // a PIN typed right in this tap gives the card its tries back, which only a read says: a card that had lost some is read again
    if (card.pinGiven && !(Number(info.tries) >= 3)) return null;
    // and the owner's grant ends the no-PIN window: its count and its start are nothing now, as the card's own rule says
    if (card.granted) { info.noPin = { limit: Number(info.noPin && info.noPin.limit) || 0, spent: 0 }; info.noPinStart = 0; }
    info.empty -= n;
    info.unspent = (Number(info.unspent) || 0) + n;
    wrote.pieces.forEach(function (p) {
      // (where it stands on the card is not known without a read: a till's payment reads the card afresh, and chooses by what it reads)
      slots.push(card.bare ? { state: 'unspent', i: -1, bare: true, keyset: p.keyset, amount: p.amount, nonce: '', C: '', date: p.date }
                           : { state: 'unspent', i: -1, keyset: p.keyset, amount: p.amount, nonce: p.nonce, C: p.C, date: p.date });
    });
    var out = /** @type {any} */ (Object.assign({}, card, { info: info, slots: slots, written: true }));
    out.noPin = cardNoPinOf(info);
    out.pieces = slots.filter(function (x) { return x.state === 'unspent'; });
    cardSortUnits(out);
    out.balance = out.pieces.reduce(function (sum, x) { return sum + x.amount; }, 0);
    if (out.units) out.balance = out.units[out.record.unit === 'usd' ? 'usd' : 'sat'].balance;
    return out;
  }

  /* LOAD_PROOF as `cardLoadSend` sends it, and as a batch of them is (`cardWriteOwed`): the same bytes either way. P2 bit 1 is this
   * phone's word that every piece is locked to the card's keys for its date (2.3, keys per load: `cardPrepare`, `cardOweBack`, and
   * held to the card's own answer before the write, `cardWriteKeys`); bit 0, the unit first. */
  var CARD_LOAD_KEYED = 2;
  /* and SPEND_ALL_BEGIN's P1 bit 1, the same word for a payment (`cardSignGroup`); and bit 0, this phone's word that it reads units, said
   * for a payment of the card's other unit, which a card begins only for a reader that says so (6A9B) */
  var CARD_BEGIN_KEYED = 2, CARD_BEGIN_UNITS = 1;
  function cardLoadApdu(card, p1, body, le, unit, whole) {
    var labelled = cardIs123(card);
    return cardCommand(CARD_INS.load, p1, (labelled ? cardUnitByte(unit) : '') + body, le, CARD_LOAD_KEYED | (labelled ? 1 : 0) | (whole ? CARD_LOAD_WHOLE_C : 0));
  }
  /* LOAD_PROOF's 04 form (3.0, D212): P2 bit 3, one piece a command, its C whole (04 || x || y, 113 bytes, 209 with the mint's proof),
   * which the chip holds to the curve by one key agreement (19 ms) in place of the 33-byte form's test of x (116 ms); stored exactly as
   * the same piece sent compressed. Used for a piece sent with the mint's proof (P1 = 1), one piece a command in either form, where it
   * is faster on the chip (146 to 160 ms a piece against 226 to 240 ms, D212's figures on a J3R180). Pieces sent plain stay in the
   * 33-byte form, up to three to a command: there the 04 form would be a command for each, and D212 measured no such case.
   * A chip whose key agreement did not hold to the curve at its set-up (`curveByAgreement` false) answers 6B00 before reading the
   * data; that card is then sent the 33-byte form for as long as this page runs (`cardWholeCOff`, by its key), the next taps too. */
  var CARD_LOAD_WHOLE_C = 8;
  var cardWholeCOff = /** @type {Object<string, boolean>} */ ({});
  function cardWholeC(card) { return cardIs30(card) && !cardWholeCOff[String((card && card.key) || '')]; }
  function cardWholeCRefused(card) {
    cardWholeCOff[String((card && card.key) || '')] = true;
    console.log('[foxy] card: this card takes only the 33-byte form of a piece (6B00 to the 04 form): sent that from here on');
  }
  // the piece's 81 bytes with its C whole (113): null where C is no point (it goes in the 33-byte form, and the card says what it says)
  function cardPieceWhole(piece) {
    var hex = cardPieceBytes(piece);
    try {
      var wide = String(window.CashuTS.pointFromHex(String(piece.C).toLowerCase()).toHex(false)).toLowerCase();
      if (!/^04[0-9a-f]{128}$/.test(wide)) return null;
      return hex.substr(0, 88) + wide + hex.substr(154);
    } catch (e) { return null; }
  }
  /* One piece with the mint's proof as LOAD_PROOF P1 = 1 sends it: { apdu, whole }, in the 04 form where the card takes it. */
  function cardProvedApdu(card, piece, unit) {
    var proof = piece.proof.e + piece.proof.s + piece.proof.r;
    var wide = cardWholeC(card) ? cardPieceWhole(piece) : null;
    if (wide) return { apdu: cardLoadApdu(card, 1, wide + proof, 2, unit, true), whole: true };
    return { apdu: cardLoadApdu(card, 1, cardPieceBytes(piece) + proof, 2, unit, false), whole: false };
  }
  // how many proved pieces go to the phone in one list (`t.many`): about three-quarters of a second of a card held well
  var CARD_BATCH = 8;
  function cardLoadSend(t, card, p1, body, le, doing, unit, ready) {
    var apdu = ready || cardLoadApdu(card, p1, body, le, unit);
    var tried = { rate: false, hold: false };
    var go = function () {
      return t.want(apdu, doing).then(null, function (e) {
        if (e && e.card === 'no-rate' && card.granted && !tried.rate) { tried.rate = true; return cardRateFirst(t, card).then(go); }
        if (e && e.card === 'owner-unit' && !(card.info && card.info.owner) && card.pinGiven && !tried.hold) {
          tried.hold = true;
          console.log('[foxy] card: a new currency on a card with no owner: its history is held for, the holder’s say');
          return cardHoldOn(t, cardCommand(CARD_INS.log, 0, '', 0), card.onHold, 'its history').then(go);
        }
        if (e && e.card === 'no-rate') throw cardError('no-rate', 'This card can’t take that currency until its owner’s phone sets its price again. Nothing was put on it.');
        /* (2.3: a load refused 6A8F is the card's pieces of the day used up, its own change counted in them: not a payment over its limit,
         * as the word reads elsewhere. What did not go on stays owed to it.) */
        if (e && e.card === 'limit') throw cardError('loads-today', 'The card has taken all the pieces it takes in a day. What did not go on is still owed to it, and goes on at a later tap.', { sw: '6a8f' });
        throw e;
      });
    };
    return go();
  }
  /* At an owner's visit (its grant given in this tap, `cardLook`'s `mine`): the card's limits as the keeper set them, at today's price,
   * with nobody asked (the keeper's rule: limits set in dollars, the rate updated at each visit, no question about the price):
   *   - the rate: floor(100,000,000 / price), at a price this phone holds fresh (`cardPriceFor`: none, or one too old, writes nothing,
   *     so a figure is never moved on an old price), and only where the card said its own rate (not 0) and the new one's price is
   *     within 10% of the price the keeper last agreed to (`cardRateWithin`, `cardRateAgreed`; the phone's CardOwner.rateHeld: it signs
   *     no other unasked). So a price that drifts one way at each visit moves the card's price at most 10% from the agreed one. Further
   *     off, the card
   *     keeps its rate and the read says so (`c.rateAsk`, the rate wanted): its screen asks the keeper, with the phone's own question
   *     for the rate alone, and the read after that yes writes that rate (`rate`), every figure the card's own, and makes it the one
   *     agreed. The same for a card that holds no rate at all (0: set up with no price) once this phone has a fresh one, for a card
   *     whose own price is more than 10% from the agreed one (the phone signs no rate of it, its own included, without that yes), and
   *     for a rate the phone declined to sign with nobody asked (its own agreed rate is the one that counts, and may differ from this
   *     row's);
   *   - on a bitcoin card, the limit on one payment and the no-PIN allowance set in dollars (`cardPaceNote`, `cardPaceNoPinNote`): the
   *     sats those dollars are worth now, rounded down, where they have drifted more than CARD_PACE_DRIFT (the phone signs these
   *     within half and twice of the sats the keeper set, CardOwner.repegged). A dollar card's figures are cents and never move.
   * One SET_LIMIT of seventeen bytes, the day's figure and the budget as the card has them. Resolves the card; writes nothing where
   * nothing moved. A refusal is said in the log and leaves the card as it was. */
  function cardVisitLimits(t, c, price, asked) {
    var info = c.info || {};
    if (!info.rateSaid) return Promise.resolve(c);
    var had = Number(info.rate) || 0;
    // a card kept before an agreed rate was: the rate it holds now, at this first owner's read (as the phone takes it, `cardSaw`)
    var agreed = cardRateAgreed(c.key);
    if (!(agreed > 0) && had > 0) { cardRateAgreedNote(c.key, had); agreed = had; }
    /* the rate the keeper just said yes to (the phone's question for the rate alone, `cardApprove`): that rate, and nothing else moved,
     * written even where the card holds it already, so that the phone uses the yes and keeps the rate as the one agreed (CardOwner.way) */
    var yes = Math.round(Number(asked) || 0);
    if (yes > 0) {
      return cardLimitWrite(t, c, { rate: yes }).then(function () {
        cardRateAgreedNote(c.key, yes);
        console.log('[foxy] card: its rate is set to ' + yes + ' sats a dollar, as its owner said yes to');
        return c;
      }, function (e) {
        if (e && e.card === 'gone') throw e;
        console.warn('[foxy] card: the rate its owner said yes to was not written:', (e && e.message) || e);
        c.rateAsk = yes;
        return c;
      });
    }
    var px = cardPriceFor(price);
    if (!(px > 0)) return Promise.resolve(c);
    var want = cardRateOf(px);
    var rate = (had > 0 && want > 0 && cardRateWithin(want, agreed)) ? want : had;
    /* (a card that holds a rate more than 10% from the agreed one, walked before this rule, is asked about even at that price: the phone
     * signs no rate of it, not even its own, until the owner says yes to one) */
    if (want > 0 && rate === had && (want !== had || !cardRateWithin(had, agreed))) {
      c.rateAsk = want;
      if (had > 0) console.log('[foxy] card: today\u2019s price is more than 10% from the one its owner agreed to; its rate is kept and its owner is asked');
      else console.log('[foxy] card: it holds no rate, and this phone has a price now; its owner is asked');
    }
    var fig = { rate: rate };
    if (c.record && c.record.unit === 'sat') {
      var tapNow = Number(info.tapLimit) || 0, npNow = Number(info.noPin && info.noPin.limit) || 0;
      var tapWant = cardPaceSats(c.key, px), npWant = cardPaceNoPinSats(c.key, px);
      if (tapWant > 0 && tapNow > 0 && Math.abs(tapWant - tapNow) > tapNow * CARD_PACE_DRIFT) fig.tap = tapWant;
      if (npWant > 0 && npNow > 0 && info.pinSet && Math.abs(npWant - npNow) > npNow * CARD_PACE_DRIFT) fig.noPin = npWant;
    }
    if (rate === had && fig.tap === undefined && fig.noPin === undefined) return Promise.resolve(c);
    return cardLimitWrite(t, c, fig).then(function () {
      if (rate !== had) console.log('[foxy] card: its rate is set to ' + rate + ' sats a dollar at today\u2019s price');
      if (fig.tap !== undefined) { c.repaced = fig.tap; console.log('[foxy] card: its limit on one payment is set to the sats its dollars are worth now'); }
      if (fig.noPin !== undefined) { c.repacedNoPin = fig.noPin; console.log('[foxy] card: its no-PIN allowance is set to the sats its dollars are worth now'); }
      return c;
    }, function (e) {
      if (e && e.card === 'gone') throw e;
      console.warn('[foxy] card: its limits were left as they are at this visit:', (e && e.message) || e);
      /* the phone would not sign a new rate with nobody asked (its own agreed rate, the one that counts, is not this row's): the owner is
       * asked from the card's screen rather than nothing happening */
      if (e && e.card === 'declined' && rate !== had) c.rateAsk = rate;
      return c;
    });
  }

  /* REFRESH (Cashu Card 2.3) at an owner's visit, under the owner's proof over the newest block header this phone holds:
   *   - where the card's clock is more than two hours past that header (a header far ahead moved it: the network takes none more than two
   *     hours ahead of its own clock), the owner's back form (the header and 01): the clock goes back to it, and the day's window and the
   *     day of loads that began after it begin again at it, keeping what they counted;
   *   - else, where the card has rolled its day since the last REFRESH (`record.rolls`, GET_CARD byte 76), the header alone: the rolls
   *     go back to 0.
   * Only with a header this phone fetched within CARD_REFRESH_FRESH of its own clock. The card answers its clock, and the result is said
   * as it is (`card.refreshed`: `back`, `moved`, `now`): a card that kept its clock (the header weak to it, or older and not the back
   * form) is not said to have moved. Never fails the read. */
  var CARD_REFRESH_FRESH = 3 * 3600;
  var CARD_FAR_AHEAD = 2 * 3600;
  function cardRefresh(t, c) {
    var kept = headerKept();
    var nowSec = Math.floor(Date.now() / 1000);
    if (!kept || Math.abs(nowSec - Number(kept.time)) > CARD_REFRESH_FRESH) return Promise.resolve(c);
    var clock = Number(c.info.now) || 0;
    var tipTime = Number(kept.time), tipHash = kept.hash;
    var back = clock > tipTime + CARD_FAR_AHEAD;
    var value = kept.hex + (back ? '01' : '');
    /* the rolls, which the card says only to its holder: its record read again under the grant given in this tap (the read before it
     * was a stranger's, and said zeros) */
    var rolls = back ? Promise.resolve(1) : t.want(cardCommand(CARD_INS.card, 0, '', 0), 'to give its record').then(function (d) {
      var rec = cardRecordOf(d);
      if (c.record) c.record.rolls = rec.rolls;
      return rec.rolls;
    });
    return rolls.then(function (n) {
      if (!(n > 0)) return null;
      return cardOwned(t, c.key, 'refresh', value).then(function (data) {
      return t.ask(cardCommand(CARD_INS.refresh, 0, data, 4));
    }).then(function (r) {
      if (r.sw !== '9000' || !cardHexOk(r.data, 4)) {
        console.warn('[foxy] card: it took no REFRESH (' + r.sw + '); its clock stays at ' + clock);
        if (String(r.sw).toLowerCase() === '6a93') headerDrop(tipHash, 'the card refused it at REFRESH (6a93)');
        c.refreshed = { back: back, moved: false, refused: r.sw, now: clock };
        return c;
      }
      var now = cardU32(r.data, 0);
      var moved = now === tipTime && now !== clock;
      c.refreshed = { back: back, moved: moved, now: now };
      c.info.now = now; c.info.headerTime = now;
      if (c.record) c.record.rolls = 0;
      console.log('[foxy] card: REFRESH with block ' + headerShort(tipHash) + (back ? ' in the back form' : '') + ': its rolls are 0, '
        + (moved ? 'its clock is now ' + now : back ? 'and it kept its clock at ' + now + ' (the header did not move it)' : 'its clock is ' + now));
      return c;
      });
    }).then(function () { return c; }, function (e) {
      if (e && (e.card === 'gone' || e.card === 'declined')) { if (e.card === 'gone') throw e; }
      console.warn('[foxy] card: no REFRESH at this visit:', (e && e.message) || e);
      return c;
    });
  }

  /* REFRESH P1 = 1 (2.3), a card with no owner read as a guest: under the PIN given in this held tap, the header alone, where the card's
   * record (read again: the rolls are said to the PIN alone) says it has rolled its day since the last. Resolves the card. */
  function cardGuestRefresh(t, c) {
    var kept = cardFreshHeader();
    if (!kept || !c.info || c.info.owner) return Promise.resolve(c);
    var hex = kept.hex;
    return t.want(cardCommand(CARD_INS.card, 0, '', 0), 'to give its record').then(function (d) {
      var rec = cardRecordOf(d);
      if (!(rec.rolls > 0)) return c;
      return t.ask(cardCommand(CARD_INS.refresh, 1, hex, 4)).then(function (r) {
        var now = (r.sw === '9000' && cardHexOk(r.data, 4)) ? cardU32(r.data, 0) : 0;
        c.refreshed = { back: false, moved: now > 0 && now !== Number(c.info.now), now: now || Number(c.info.now) || 0, refused: r.sw === '9000' ? '' : r.sw };
        if (r.sw === '9000') { if (c.record) c.record.rolls = 0; console.log('[foxy] card: REFRESH by its holder\u2019s PIN: its rolls are 0, its clock ' + now); }
        else console.warn('[foxy] card: it took no REFRESH from its holder (' + r.sw + ')');
        return c;
      });
    }).then(null, function (e) {
      if (e && e.card === 'gone') throw e;
      console.warn('[foxy] card: no REFRESH in the guest\u2019s tap:', (e && e.message) || e);
      return c;
    });
  }

  /* The rate written before a load of sats that the card refused for want of one (6A99), in a tap with the owner's grant: the card's figures
   * read again (GET_INFO P1 = 4, which says the rate to the grant) and written back as they are with the rate (`cardLimitWrite`). */
  function cardRateFirst(t, card) {
    return t.want(cardCommand(CARD_INS.info, cardInfoP1(), '', 0), 'to say its limits').then(function (d) {
      var now = cardInfoOf(d);
      // (asked with the owner's grant in the tap: the holder's read, the rate said)
      now.rateSaid = true;
      var rate = cardRateOf(cardPriceFor(card.price));
      if (!(rate > 0)) throw cardError('no-rate', 'This card has a limit and no rate, and this phone has no Bitcoin price to give it one. Get online once and try again.');
      ['limit', 'windowStart', 'spentToday', 'tapLimit', 'noPin', 'rate', 'rateSaid', 'book'].forEach(function (k) { card.info[k] = now[k]; });
      console.log('[foxy] card: it has a limit and no rate; its rate is written first, ' + rate + ' sats a dollar');
      card.rated = true;
      return cardLimitWrite(t, card, { day: now.limit, tap: now.tapLimit, noPin: now.noPin.limit, rate: rate }).then(null, function (e) {
        // (a card's first rate is the keeper's to give: the phone signs it only against a yes before the tap that named it)
        if (e && e.card === 'declined') throw cardError('no-rate', 'This card has no Bitcoin price, so nothing went on it. The money\u2019s kept for it. Read it on this phone to set one.');
        throw e;
      });
    });
  }

  /* ---- used places freed only once the mint says their pieces are spent ----------------------------------------------------------
   *
   * CLEAR_SPENT frees every used place on a card at once: the place, and the only copy of its piece's bytes that anybody may have. A
   * place is used once the card has signed for its piece, which says nothing of whether the mint ever took that piece: a payment the
   * mint refused leaves real money there. So the card is told to free its places only when, for the piece in every one of them, the
   * mint has said SPENT (NUT-07, by each secret's Y), or this phone holds that piece whole itself (`cardHeldWhole`: a payment of its
   * own not swapped yet, or a payment the mint refused, owed back to the card), or has it on its file of the card with the key that
   * takes it back after its date (`cardFiledWhole`); otherwise none is freed, and nothing is lost by that but room.
   *
   * What the mint has said is kept here by card (`CARD_SPENT_SAID`): the pieces this phone's own swaps of a card's signed pieces spent
   * (`cardSwapTaken`, the mint's own answer), and those it was asked about after a tap (`cardSpentAsk`). Nothing is asked of the mint
   * while the card is held: a write reads which pieces its used places hold, frees them where every one is known spent, and asks the
   * mint about the rest once the card is let go, for the next write. A place's piece is read from the card (GET_PIECES with P2 = 2,
   * three to a command, on a card that has it; GET_PROOF one at a time on one that does not), or from what was read of that place
   * whole in the same time in the field (`cardPlacesNote`): the card's only way to empty a place is CLEAR_SPENT or RESET, and nothing
   * else fills one that holds a piece.
   *
   * A piece the mint calls unspent is money still: it stays in its used place on the card, which never signs for it again, and on
   * this phone's file of the card (`cardRemember`'s row, marked gone from the card), where this phone can take the card back, so
   * that RESTORE CARD brings it back by this phone's key after its date (`cardTakeBack`). Once that is done the mint says SPENT, and
   * the next write frees the place. */
  var CARD_SPENT_SAID = 'foxy.flashcard.spentsaid';
  // a piece's Y as kept: its first 32 hex characters after the prefix byte, 128 bits of a point no one can choose
  function cardSpentMark(y) { return /^0[23][0-9a-f]{64}$/.test(String(y || '')) ? String(y).slice(2, 34) : ''; }
  function cardSpentSaidAll() {
    var o = load(CARD_SPENT_SAID, {});
    return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
  }
  function cardSpentSaidHas(key, y) {
    var list = cardSpentSaidAll()[key];
    var m = cardSpentMark(y);
    return !!m && Array.isArray(list) && list.indexOf(m) >= 0;
  }
  // (256 a card, the newest kept, and 32 cards: a card has 128 places at the most, and its list is let go each time its places are freed)
  function cardSpentSaidNote(key, ys) {
    if (!key || !ys || !ys.length) return;
    var all = cardSpentSaidAll();
    var list = Array.isArray(all[key]) ? all[key] : [];
    ys.forEach(function (y) { var m = cardSpentMark(y); if (m && list.indexOf(m) < 0) list.push(m); });
    delete all[key];
    all[key] = list.slice(-256);
    var keys = Object.keys(all);
    keys.slice(0, Math.max(0, keys.length - 32)).forEach(function (k) { delete all[k]; });
    try { save(CARD_SPENT_SAID, all); } catch (e) { console.warn('[foxy] card: what the mint said is spent could not be written down; it is asked again'); }
  }
  function cardSpentSaidDrop(key) {
    var all = cardSpentSaidAll();
    if (!Object.prototype.hasOwnProperty.call(all, key)) return;
    delete all[key];
    try { save(CARD_SPENT_SAID, all); } catch (e) {}
  }
  // the pieces a token holds, by Y: what a swap of them that the mint answered has spent
  function cardSpentSaidToken(key, token) {
    var tok = null;
    try { tok = FoxyWallet.tokenInfo(token); } catch (e) { tok = null; }
    if (!tok || !Array.isArray(tok.proofs)) return;
    cardSpentSaidNote(key, tok.proofs.map(function (p) { return lookupOf(p); }).filter(Boolean));
  }

  /* What was read of a card's places whole in this time in the field, by place: its piece (`link.one.places`, which a
   * sheet of the phone has, for the card whose key it names, and which a card that leaves the field takes with it). */
  function cardPlacesNote(t, key, slots) {
    var one = t && t.link && t.link.one;
    if (!one || !key) return;
    if (!one.places || one.places.key !== key) one.places = { key: key, at: {} };
    (slots || []).forEach(function (x) {
      if (x && x.state === 'unspent' && !x.bare && x.i >= 0 && cardHexOk(String(x.nonce || ''), 32)) {
        one.places.at[x.i] = { keyset: x.keyset, amount: x.amount, nonce: x.nonce, C: x.C, date: Number(x.date) || 0 };
      }
    });
  }
  function cardPlacesKnown(t, key) {
    var one = t && t.link && t.link.one;
    return (one && one.places && one.places.key === key) ? one.places.at : null;
  }

  /* The pieces in a card's used places: [{ i, nonce, date, keyset, amount, C }], from what was read whole in this time in the field and,
   * for the rest, from the card. Null where they cannot all be known (a count that does not add up, a place that is not used). */
  function cardSpentPlaces(t, card) {
    var want = Number(card.info.spent) || 0;
    var listed = (card.slots || []).filter(function (x) { return x && x.state === 'spent' && x.i >= 0; }).map(function (x) { return x.i; });
    // a short or brief listing names no used place: the card's state of every place, one byte each (GET_SLOT_STATUS), says which
    var which = listed.length === want ? Promise.resolve(listed) : t.want(cardCommand(CARD_INS.slots, 0, '', 0), 'to say which places are used').then(function (d) {
      var out = [];
      for (var i = 0; i * 2 < d.length; i++) if (d.substr(i * 2, 2) === '02') out.push(i);
      return out;
    });
    return which.then(function (places) {
      if (places.length !== want) return null;
      return cardSpentPieces(t, card, places);
    });
  }
  function cardSpentPieces(t, card, places) {
    var known = cardPlacesKnown(t, card.key) || {};
    var out = [], ask = [];
    places.forEach(function (i) { if (known[i]) out.push(Object.assign({ i: i, state: 'spent' }, known[i])); else ask.push(i); });
    var bad = false;
    var take = function (i, hex) {
      var x = /** @type {any} */ (cardSlotOf(hex));
      if (x.state !== 'spent') { bad = true; return; }
      x.i = i;
      out.push(x);
    };
    var walk = Promise.resolve();
    var batch = !!(card.info.quick || card.info.wide);
    for (var at = 0; at < ask.length; at += batch ? 3 : 1) {
      (function (some) {
        walk = walk.then(function () {
          if (batch) {
            return t.want(cardCommand(CARD_INS.pieces, 0, some.map(function (i) { return cardByte(i); }).join(''), 0, 2), 'to show its used places').then(function (d) {
              if (!cardHexOk(d, some.length * CARD_SLOT_BYTES)) { bad = true; return; }
              some.forEach(function (i, k) { take(i, d.substr(k * CARD_SLOT_BYTES * 2, CARD_SLOT_BYTES * 2)); });
            });
          }
          return t.want(cardCommand(CARD_INS.proof, some[0], '', 0), 'to show a used place').then(function (d) { take(some[0], d); });
        });
      })(ask.slice(at, at + (batch ? 3 : 1)));
    }
    return walk.then(function () { return bad ? null : out; });
  }

  /* Free the card's used places (CLEAR_SPENT) where the mint has said SPENT for every one of their pieces: resolves whether it did. Asked
   * once a tap (`card.spentFreed`). The pieces not known spent are kept on `card.spentAsk` and asked about once the card is let go
   * (`cardSpentAsk`). A card that leaves is thrown as ever; any other trouble frees nothing and the write goes on. */
  function cardFreeSpent(t, card) {
    if (card.spentFreed) return card.spentFreed;
    // CLEAR_SPENT wants the PIN given in this tap: a tap with none (a till putting the card's own change back) frees nothing
    if (!(card.info && card.info.spent > 0) || !card.pinGiven) { card.spentFreed = Promise.resolve(false); return card.spentFreed; }
    var mint = canonicalMint((card.record && card.record.mint) || '');
    card.spentFreed = cardSpentPlaces(t, card).then(function (list) {
      if (!list) { console.log('[foxy] card: its used places are not all known: none is freed'); return list; }
      /* (2.3: the keys of each date among them that this phone does not know, asked of the card under the PIN given in this tap, GROUP_KEYS:
       * a phone that loads with the PIN under a date of its own knows no other, and a piece is known to the mint by its secret) */
      var dates = [];
      list.forEach(function (x) { if (!cardKeysOf(card.key, x.date, card.record && card.record.refundKey) && dates.indexOf(x.date) < 0) dates.push(x.date); });
      return dates.reduce(function (chain, d) {
        return chain.then(function () { return cardGroupKeys(t, card, d).then(null, function (e) { if (e && e.card === 'gone') throw e; }); });
      }, Promise.resolve()).then(function () { return list; });
    }).then(function (list) {
      if (!list) return false;
      var ys = list.map(function (x) {
        try { return lookupOf({ secret: cardSecretOf(card, x.nonce, x.date) }); } catch (e) { return ''; }
      });
      var mine = cardHeldWhole(card.key);
      var filed = cardFiledWhole(card);
      var unknown = list.filter(function (x, k) { return !cardSpentSaidHas(card.key, ys[k]) && !mine[ys[k]] && !(filed[ys[k]] && filed[ys[k]].C === x.C); });
      if (unknown.length) {
        console.log('[foxy] card: ' + unknown.length + ' of its ' + list.length + ' used place(s) hold pieces the mint has not said are spent: none is freed, and the mint is asked once the card is let go');
        var asked = unknown.map(function (x) { return { x: x, y: ys[list.indexOf(x)] }; });
        cardAfter(function () { cardSpentAsk(card, mint, asked); });
        return false;
      }
      // what of them is on this phone's file of the card is gone from it now, for any screen; it stays on file for the take-back
      var onFile = list.filter(function (x, k) { return !!filed[ys[k]]; });
      if (onFile.length) cardFileUsed(card, onFile);
      return t.want(cardCommand(CARD_INS.clear, 0, '', 1), 'to free its used places').then(function () {
        card.spentCleared = true;
        // the places are empty: what was read of them in this time in the field is no longer so, and what the mint said of them is done with
        var one = t.link && t.link.one;
        if (one && one.places && one.places.key === card.key) delete one.places;
        cardSpentSaidDrop(card.key);
        return true;
      }, function (e) {
        // a locked card frees nothing, and may still have room; nor does a 1.21 card with no PIN given in this tap
        if (!(e && (e.card === 'locked' || e.card === 'pin-needed'))) throw e;
        return false;
      });
    }, function (e) {
      if (e && e.card === 'gone') throw e;
      console.warn('[foxy] card: its used places could not be read: none is freed');
      return false;
    });
    return card.spentFreed;
  }

  /* A card read on its own screen (`cardLook`'s `o.real`), with the pieces in its used places (`card.used`): the mint asked about those it
   * has not said are spent and this phone does not hold, once the card is let go (`cardSpentAsk`). */
  function cardUsedAsk(card) {
    if (!card || !Array.isArray(card.used) || !card.used.length || !card.record) return Promise.resolve();
    var mine = cardHeldWhole(card.key);
    var asked = [];
    card.used.forEach(function (x) {
      var y = '';
      try { y = lookupOf({ secret: cardSecretOf(card, x.nonce, x.date) }); } catch (e) { y = ''; }
      if (y && !cardSpentSaidHas(card.key, y) && !mine[y]) asked.push({ x: x, y: y });
    });
    return cardSpentAsk(card, canonicalMint(card.record.mint || ''), asked);
  }

  /* The pieces of a card this phone holds whole, by Y: those the card signed for a payment of this phone's that is not swapped yet
   * (`CARD_TAKEN`, swapped by `cardSettle`), and those owed to the card to be written onto it again (`CARD_OWED`, a payment the mint
   * refused put back). The card's copy of these is not the only one, so its place may be freed with nothing lost. */
  function cardHeldWhole(key) {
    var out = /** @type {Object<string, boolean>} */ ({});
    cardStore(CARD_TAKEN).concat(cardStore(CARD_OWED)).forEach(function (r) {
      if (!r || r.card !== key || !r.token) return;
      var tok = null;
      try { tok = FoxyWallet.tokenInfo(r.token); } catch (e) { tok = null; }
      ((tok && tok.proofs) || []).forEach(function (p) { var y = lookupOf(p); if (y) out[y] = true; });
    });
    return out;
  }

  /* The pieces of a card on this phone's file of it (`cardRemember`'s row) that this phone can take back by its own key after their
   * date (`cardTakeBack`), by Y: dated, made under the refund key the row names, which is the card's record's now, and kept whole (its
   * C). The card's copy of one of these in a used place is not the only road back for it. Each as { C, nonce }. */
  function cardFiledWhole(card) {
    var out = /** @type {Object<string, { C: string, nonce: string }>} */ ({});
    var row = cardsOnFile()[card.key];
    if (!row || !row.refundKey || !card.record || row.refundKey !== card.record.refundKey || !(Number(row.refundIndex) >= 0)) return out;
    var pieces = row.pieces && typeof row.pieces === 'object' ? row.pieces : {};
    Object.keys(pieces).forEach(function (nonce) {
      var x = pieces[nonce];
      if (!x || x.spent || !(Number(x.date) > 0) || !x.C) return;
      var y = '';
      try { y = lookupOf({ secret: cardFiledProof(null, card.key, row, nonce, x).secret }); } catch (e) { y = ''; }
      if (y) out[y] = { C: String(x.C), nonce: nonce };
    });
    return out;
  }

  /* The mint at the card's own mint asked, with no card held, about the pieces in used places it has not said are spent (`cardFreeSpent`):
   * those it says SPENT are kept as said, for the next write to free; those it says UNSPENT are money, and are put on this phone's file of
   * the card, marked gone from it, where this phone can take the card back (`cardTakeBack`). PENDING, or no answer: asked again after
   * the next write. Never rejects. */
  function cardSpentAsk(card, mint, asked) {
    if (!asked.length || !mint || !routeOpen()) return Promise.resolve();
    var w = wallet;
    var proofs = asked.map(function (a) {
      return { id: (w && cardFullId(w, a.x.keyset)) || a.x.keyset, amount: a.x.amount, C: a.x.C,
               secret: (function () { try { return cardSecretOf(card, a.x.nonce, a.x.date); } catch (e) { return ''; } })() };
    }).filter(function (pr) { return !!pr.secret; });
    return cardStatesAt(mint, proofs, 'card:' + card.key.slice(-16), 30000, 'the mint\u2019s word on a card\u2019s used places').then(function (states) {
      var spent = [], live = [];
      states.forEach(function (st, k) { if (st === 'SPENT') spent.push(asked[k].y); else if (st === 'UNSPENT') live.push(asked[k].x); });
      cardSpentSaidNote(card.key, spent);
      if (live.length) {
        var row = cardsOnFile()[card.key];
        if (row && row.refundKey && row.refundKey === card.record.refundKey) cardFileUsed(card, live);
        console.warn('[foxy] card: ' + live.length + ' used place(s) on a card hold pieces the mint has not spent: they stay on the card'
          + (row && row.refundKey ? ', and on this phone\u2019s file of it for RESTORE CARD after their date' : ''));
      }
      if (spent.length) console.log('[foxy] card: the mint says ' + spent.length + ' piece(s) in its used places are spent: the next write frees them');
    }, function (e) {
      console.warn('[foxy] card: the mint did not say what became of the pieces in its used places: ' + ((e && e.message) || e));
    });
  }

  /* Pieces in a card's used places that the mint holds unspent, put on this phone's file of the card (`cardRemember`'s row) marked gone
   * from it: never counted as on the card, and taken back by this phone's key after their date (`cardTakeBack`). One already on file
   * keeps what it has, and is marked gone. */
  function cardFileUsed(card, pieces) {
    var all = cardsOnFile();
    var row = all[card.key];
    if (!row) return;
    var seen = row.pieces && typeof row.pieces === 'object' ? row.pieces : {};
    var at = Date.now(), added = 0;
    pieces.forEach(function (x) {
      if (!x || !x.nonce) return;
      // (one on file already: marked gone from the card, which never signs for it again; spent only by the mint's word, as ever)
      if (seen[x.nonce]) { if (!seen[x.nonce].gone) { seen[x.nonce].gone = at; added += 1; } return; }
      seen[x.nonce] = { keyset: x.keyset, amount: x.amount, C: x.C, date: Number(x.date) || 0, gone: at };
      added += 1;
    });
    if (!added) return;
    row.pieces = seen;
    try { mustSave(CARDS, all); } catch (e) { console.warn('[foxy] card: pieces in its used places could not be written down'); }
  }

  function cardWriteOwed(t, card, progress, only, known, mend) {
    // (the PIN in this tap: change kept for a keyset the card had not been taught goes on again, the card taught first, `cardTeachKeys`)
    var pinHere = !!(t.pinShown || card.pinGiven);
    if (pinHere) cardUnstickKeys(card.key);
    cardGoneBack(card.key);
    /* (a row of the card's own change whose opening was not listed, looked for on CARD_CHANGE_LOOK_TAPS taps and not found: owed and shown,
     * and looked for no more, its owner's to give up by hand, `cardGiveUp`. It is still written where the card lists its opening again (a
     * reader that hid it on those taps): left out only of a tap whose card says it owes no change, which costs that tap nothing) */
    var mine = cardStore(CARD_OWED).filter(function (r) { return r && r.card === card.key && !r.stuck && !(Array.isArray(r.blind) && (Number(r.looks) || 0) >= CARD_CHANGE_LOOK_TAPS && card.info && card.info.changeOwed === false) && (!Array.isArray(only) || only.indexOf(r.id) >= 0); });
    /* The card's own change goes on with no PIN and anything else wants it: the change first, so that a refusal of a later row for
     * want of the PIN never stops the change from going on. */
    mine = mine.filter(function (r) { return !!r.blind; }).concat(mine.filter(function (r) { return !r.blind; }));
    /* With no PIN in this tap, on a card that has one (every card of 2.3): its own change alone goes on. Any other row is pieces
     * (LOAD_PROOF), which such a card takes only with its PIN given in the tap, and its answer to a load (the places, a byte each) proves
     * nothing of the card: a device that repeats a card's public answers in a tap that asks it no proof (the change tap after a payment)
     * would be handed them, and the rows struck off as written. So they are not sent: left owed and untouched (not marked tried) for a tap
     * with the PIN, said as the card's own refusal would say it (`pin-needed`).
     * Whether the card has a PIN is never taken from this tap's own answer (GET_INFO byte 7, which nothing proves): a device that says
     * "no PIN" there would be handed every row. It is what this phone knows: every card it reads is a 2.3 card, which takes no piece
     * at all without its PIN given in the tap (6A97 with none set, 6982 with one not given), every card it sets up is given one,
     * and a payment's change tap follows a payment the card signed under its PIN or its allowance. So with no PIN shown in this
     * tap, nothing but the card's own change is ever sent. */
    var heldForPin = [];
    if (!pinHere) {
      heldForPin = mine.filter(function (r) { return !r.blind; }).map(function (r) { return r.id; });
      mine = mine.filter(function (r) { return !!r.blind; });
      if (heldForPin.length) console.log('[foxy] card: ' + heldForPin.length + ' row(s) owed to it wait for a tap with its PIN; only its own change goes on in this one');
    }
    var pinWanted = heldForPin.length ? cardError('pin-needed', 'Card needs PIN entered.', { sw: '6982' }) : null;
    /* And, with the PIN in this tap, money sent to the card for pickup: what a reader was asked to put on, and on its owner's phone
     * what it sent and is still open (08j-card-delivery.js `cdRowsForTap`). Rows for this tap alone, never filed here. */
    var tapRows = cdRowsForTap(card, mine);
    if (Array.isArray(only)) tapRows = tapRows.filter(function (r) { return only.indexOf(r.id) >= 0; });
    mine = mine.concat(tapRows);
    if (!mine.length) {
      var none = { unit: (card.record && card.record.unit) || 'sat', amount: 0, sats: 0, back: 0, change: 0, refund: 0, done: [], left: [], mended: 0, refused: 0,
                   pieces: [], blind: false, cleared: false, taught: 0 };
      // (nothing else to write: refused as the card itself would have refused the first of them, and nothing was sent)
      if (pinWanted) return Promise.reject(pinWanted);
      if (!pinHere) return Promise.resolve(none);
      // nothing to write, and the PIN in the tap: the card is taught what it holds untaught all the same (a teaching cut short before)
      return cardTeachKeys(t, card, []).then(function (n) { none.taught = n; return none; });
    }
    /* What is on the card already, by nonce, where the read gave nonces. A
     * short read gives none: then the card itself says which pieces it
     * holds, by refusing them (`on-card`, below). */
    var onCard = {};
    card.slots.forEach(function (x) { if (x.state === 'unspent' && x.nonce) onCard[x.nonce] = true; });
    /* How many pieces there are to write, for the line that says "writing 2 of
     * 4": those in the rows that fit this card, that are not on it yet. */
    var toWrite = 0, written = 0;
    mine.forEach(function (row) {
      if (row.blind) { toWrite += row.blind.length; return; }
      try { cardPiecesOf(row.token, card).forEach(function (piece) { if (!onCard[piece.nonce]) toWrite += 1; }); } catch (e) {}
    });
    var openings = Array.isArray(known) ? known : null;
    var openingsOf = function () {
      if (openings) return Promise.resolve(openings);
      return cardOpenings(t).then(function (list) { openings = list; return list; });
    };
    var tell = function (info) { try { if (typeof progress === 'function') progress(info); } catch (e) {} };
    /* the plan, said once before anything is written: how many pieces, and how many keysets the card will be taught after them
     * (`cardTeachCount`), so the screen's bar can be paced over the time the whole write will take (CARD_BAR_*) */
    var teachDue = 0;
    try { teachDue = (pinHere && toWrite > 0) ? cardTeachCount(card) : 0; } catch (eT) { teachDue = 0; }
    tell({ step: 'plan', n: toWrite, teach: teachDue });
    var done = [], left = heldForPin.slice(), sats = 0, back = 0, change = 0, refund = 0, stopped = null, misfit = null, mended = 0, refusedMend = 0;
    // (a card of 1.23 written in both units in one tap: what went on in each, never added across them)
    var byUnit = /** @type {Object<string, number>} */ ({});
    /* For the one line this write leaves in the log (how many pieces went on, how many with the mint's proof, how many of those the card kept,
     * and how long the loading took), and for the real store: the nonces of the pieces that went on and are from the mint itself. A card that
     * says it has no room for proofs (`noRoom`, once, as the answer to a load with one) is sent the rest plain, three to a command. */
    var sentWith = 0, kept = 0, noRoom = false, loadBegan = 0, fresh = [], batches = 0, changeWrote = /** @type {any[]} */ ([]);
    // of the pieces sent with the mint's proof, how many went in the 04 form (D212), and whether the card refused that form in this write
    var wholeSent = 0, wholeFellBack = false;
    // the place of the first piece the card said it kept no proof for (`noRoom`), asked again before the card is noted as having no room
    var noRoomAt = -1;
    // the card's unspent pieces read whole once in this write, where a 6A94 after a short read asks which piece it is (`onCardNow`)
    var wholeSeen = /** @type {Promise<Object<string, boolean>>|null} */ (null);
    /* What this write put on the card that was not on it, piece by piece; whether any was the card's own change (finished from its
     * openings); and whether its used places were freed: what the card is after the write, with no read of it (`cardAfterWrite`). */
    var newly = [], blindWrote = false, cleared = false, keysStuck = false, keyStuck = false;
    // its used places freed first, where it has any and the mint has said every one of their pieces is spent (`cardFreeSpent`)
    var walk = cardFreeSpent(t, card).then(function (freed) { cleared = freed; });
    /* And the card's own keys for each date about to be written, held to the keys the pieces are locked to (2.3, `cardWriteKeys`): a row
     * made under other keys (the card was reset, or has a new owner, since), or of a date whose keys the card did not say in this tap, is
     * not written, and stays owed. Keys that are not the ones this phone's secret gives end the tap before any piece is written. */
    var otherKeys = /** @type {Object<string, string>} */ ({});
    walk = walk.then(function () { return cardWriteKeys(t, card, mine); }).then(function (ids) { otherKeys = ids; });
    mine.forEach(function (row) {
      walk = walk.then(function () {
        if (stopped) { left.push(row.id); return null; }
        if (otherKeys[row.id]) {
          left.push(row.id);
          misfit = misfit || (otherKeys[row.id] === 'changed'
            ? cardError('keys-changed', cardHolderOf(card.key, card.record && card.record.refundKey)
                ? 'This card\u2019s keys have changed since that money was made for it, so it wasn\u2019t put on it. It comes back to this phone after its date.'
                : 'This card\u2019s keys have changed since that money was made for it, so it wasn\u2019t put on it. It\u2019s locked to the card\u2019s old keys, and this phone can\u2019t use it.')
            : otherKeys[row.id] === 'unchecked'
              ? cardError('keys-needed', 'This phone needs to check the card\u2019s keys before it puts money on it, so that money wasn\u2019t put on it. It\u2019s still owed to the card. Open the card on this phone and tap it, then try again.')
              : cardError('keys-unsaid', 'The card didn\u2019t say its keys in this tap, so that money wasn\u2019t put on it. It\u2019s still owed to the card. Try again.'));
          return null;
        }
        /* A row a write began on before, or one found and filed (`cardOwedDoubted`), goes on only once the mint has been asked about its
         * pieces (`cardOwedPrune`): the card may have paid with some of them since, and the places it paid from were just cleared, so
         * they would go on again, spent. Not asked lately (no route, or a write in a tap that did not ask), it waits, owed as it was. */
        if (cardOwedDoubted(row) && !cardDoubtAnswered(row, card)) {
          left.push(row.id);
          misfit = misfit || cardError('unchecked', 'The mint has not been asked about that money yet.');
          return null;
        }
        var got;
        // a row that does not fit this card here (another mint's, say) is passed over, and the rows after it still go on
        try {
          /* Of the card's own mint, by the token's own word (a row of the
           * card's own change says its mint itself). A keyset's short name says
           * nothing of whose it is, and a card moved to another mint must not
           * be handed what was made for it at the first. */
          var at = row.blind ? (row.mint || '') : ((FoxyWallet.tokenInfo(row.token) || {}).mint || '');
          if (at && card.record && card.record.mint && canonicalMint(at) !== canonicalMint(card.record.mint)) {
            throw cardError('other-mint', 'That ecash is at ' + hostOf(at) + ', and this card is at ' + hostOf(card.record.mint) + '.',
                            { mint: canonicalMint(at) });
          }
          // and of the card's own unit: a row in the other unit is passed over the same way, and stays owed
          var ru = cardRowUnit(row), cu = (card.record && card.record.unit) || 'sat';
          /* (a card of 1.23 holds both: a row of either goes on, labelled with its unit, and the card itself says whether it may take it,
           * 6A9B, 6A9C, 6A9D; checked against the card as that unit, `cardInUnit`) */
          var as = card;
          if (cardIs123(card) && (ru === 'sat' || ru === 'usd')) as = cardInUnit(card, ru);
          else if (ru !== cu) {
            throw cardError('wrong-unit', 'That money is in ' + balanceWord(ru) + ', and this card holds ' + balanceWord(cu) + '.', { cardUnit: cu, unit: ru });
          }
          // the card's own change is finished from its openings; any other row is the pieces its token holds
          if (row.blind) blindWrote = true;
          var toldAt = /** @type {Object<string, boolean>} */ ({}), told = 0;
          got = row.blind ? openingsOf().then(function (list) {
                              return cardLoadChange(t, card, row, list, function (piece) {
                                onCard[piece.nonce] = true; written += 1; sentWith += 1; kept += 1; fresh.push(piece.nonce);
                                // (its own change, from this phone's own swap: on this phone's record of what it put on the card, `cardLoadedNote`)
                                changeWrote.push(piece);
                                /* (and this phone's own card: written down as each piece is proved, so a write that ends early on another output
                                 * of the row, `unlisted` below, leaves none of it off the list RESTORE LOST CARD is built from; red team M4) */
                                try { if (card.record && card.record.refundKey && cardsOnFile()[card.key]) cardRemember(card, [piece]); } catch (xL) {}
                                // (said once a piece: at the card's word where it was said then, `toldAt`)
                                if (!toldAt[piece.nonce]) tell({ step: 'writing', i: written, n: Math.max(toWrite, written) });
                              }, mend, function (piece) { toldAt[piece.nonce] = true; told += 1; tell({ step: 'writing', i: written + told, n: Math.max(toWrite, written + told) }); }).then(function (got) { mended += got.mended || 0; refusedMend += got.refused || 0; return got; });
                            })
                          : Promise.resolve({ pieces: cardPiecesOf(row.token, as), stuck: [] });
          /* Begun, once the row fits this card (its mint, its unit, its pieces): from here a tap cut short leaves it owed with some of it
           * on the card, and the next write asks the mint first. A row passed over above is not marked. */
          if (!row.blind && !row.tried) {
            row = Object.assign({}, row, { tried: Date.now() });
            var stamped = row;
            save(CARD_OWED, cardStore(CARD_OWED).map(function (r) { return (r && r.id === stamped.id) ? Object.assign({}, r, { tried: stamped.tried }) : r; }));
          }
        } catch (e) { misfit = misfit || e; left.push(row.id); return null; }
        return got.then(function (prep) {
          var pieces = prep.pieces;
          /* Where the pieces came from: the mint's own answer to a swap of this phone's (a top-up, change, a refund, the card's own change,
           * what the mint signed again on a restore), or a card's own pieces written back as they came off it (a payment the mint refused:
           * `putback`). Only the first are known real by being written (`cardRealNote`): the second are real if they were known to be already. */
          var fromMint = row.kind !== 'putback';
          /* Three pieces to a command on a card that takes them (`quick`), one
           * on a card that does not: a command each was most of what loading
           * took. The card answers the place of each piece it stored; fewer
           * than were sent, and the next one was refused, so it is sent alone
           * to hear why, and the ones after it follow one at a time.
           * A piece that has the whole of the mint's proof goes onto a card of software 1.20 alone, with P1 = 1, which takes the piece
           * and the proof together (177 bytes) and answers its place and whether the proof was kept (`sendProved`). */
          var todo = pieces.filter(function (piece) { return !onCard[piece.nonce]; });
          var size = (card.info && card.info.quick) ? 3 : 1;
          /* 6A94 at LOAD_PROOF (2.3) is either "this piece is on the card already" (a tap cut short wrote it) or "the card has signed for
           * this piece before" (its paid list: spent by an earlier payment). Only a whole listing tells them apart: a piece it shows is on
           * the card; one it does not was paid with, and the row stays owed until the mint says its pieces are spent (`cardOwedPrune`,
           * which strikes it off then), never closed on the card's 6A94 alone. After a short read the card is listed whole once. */
          var doubted = [];
          var onCardNow = function (piece) {
            if (!card.bare) return Promise.resolve(!!onCard[piece.nonce]);
            var listed = wholeSeen || (wholeSeen = cardSlotsRead(t, card.info, false).then(function (slots) {
              var seen = /** @type {Object<string, boolean>} */ ({});
              slots.forEach(function (x) { if (x.state === 'unspent' && x.nonce) seen[x.nonce] = true; });
              return seen;
            }));
            return listed.then(function (seen) { return !!seen[piece.nonce]; });
          };
          var refusedAt = function (piece) {
            return onCardNow(piece).then(function (yes) {
              if (yes) { onCard[piece.nonce] = true; return null; }
              doubted.push(piece.nonce);
              console.warn('[foxy] card: it would not take a piece it does not hold (its paid list): the money it was owed is kept until the mint says that piece is spent');
              return null;
            });
          };
          var proved = function (piece) { return !noRoom && !!(card.info && card.info.proofs) && !!piece.proof; };
          var send = function (some) {
            tell({ step: 'writing', i: written + 1, n: Math.max(toWrite, written + 1) });
            if (!loadBegan) loadBegan = Date.now();
            return cardLoadSend(t, card, 0, some.map(cardPieceBytes).join(''), some.length, some.length > 1 ? 'some pieces' : 'a piece', ru).then(function (d) {
              var stored = some.length === 1 ? 1 : Math.min(some.length, Math.floor(String(d || '').length / 2));
              for (var k = 0; k < stored; k++) { onCard[some[k].nonce] = true; written += 1; newly.push(Object.assign({ unit: ru }, some[k])); if (fromMint) fresh.push(some[k].nonce); }
              return some.slice(stored).reduce(function (chain, piece) {
                return chain.then(function () { return send([piece]); });
              }, Promise.resolve());
            }, function (e) {
              /* After a short read (`card.bare`), which lists no nonces: the card
               * holds this piece already, and says so: a tap that was cut short
               * wrote it. It is on the card, which is all that was wanted.
               * (Of several sent together it is the first that was refused:
               * each is sent by itself, to hear which.) */
              if (!(e && e.card === 'on-card')) throw e;
              if (some.length === 1) return refusedAt(some[0]);
              return some.reduce(function (chain, piece) {
                return chain.then(function () { return send([piece]); });
              }, Promise.resolve());
            });
          };
          var sendProved = function (piece) {
            tell({ step: 'writing', i: written + 1, n: Math.max(toWrite, written + 1) });
            if (!loadBegan) loadBegan = Date.now();
            var form = cardProvedApdu(card, piece, ru);
            return cardLoadSend(t, card, 1, '', 2, 'a piece', ru, form.apdu).then(function (d) {
              if (form.whole) wholeSent += 1;
              // the place, and 01 where the proof was kept or 00 where the card has no room for proofs: the piece is on it either way
              var h = String(d || '').toLowerCase();
              onCard[piece.nonce] = true;
              written += 1;
              newly.push(Object.assign({ unit: ru }, piece));
              sentWith += 1;
              if (fromMint) fresh.push(piece.nonce);
              if (h.length === 4 && h.substr(2, 2) === '01') kept += 1;
              else if (h.length === 4 && h.substr(2, 2) === '00' && !noRoom) {
                noRoom = true;
                noRoomAt = parseInt(h.substr(0, 2), 16) & 0x7f;
                console.log('[foxy] card: this card has no room for the mint\u2019s proofs; this write finishes without them, and no more money is put on it');
              }
            }, function (e) {
              // a chip that takes only the 33-byte form (D212's 6B00, before the data is read): this piece again in that form, and every one after it
              if (form.whole && e && e.sw === '6b00') { cardWholeCRefused(card); wholeFellBack = true; return sendProved(piece); }
              // a piece the card holds already (a tap cut short wrote it, with its proof), or one its paid list holds (`refusedAt`)
              if (!(e && e.card === 'on-card')) throw e;
              return refusedAt(piece);
            });
          };
          /* Pieces with the mint's proof one after another go to the phone as one list (`t.many`), CARD_BATCH at a time, each
           * command as `sendProved` sends it: the phone sends them back to back and stops at the first the card refuses. What
           * went on is counted as `sendProved` counts it; the one refused is sent again by itself, to be met as one always is,
           * and the rest carry on from it. A link that cannot send several is sent them one at a time. */
          var batched = function (from) {
            var some = [];
            while (some.length < CARD_BATCH && from + some.length < todo.length && proved(todo[from + some.length])) some.push(todo[from + some.length]);
            if (some.length < 2 || !t.canMany()) return null;
            tell({ step: 'writing', i: written + 1, n: Math.max(toWrite, written + 1) });
            if (!loadBegan) loadBegan = Date.now();
            var forms = some.map(function (piece) { return cardProvedApdu(card, piece, ru); });
            var apdus = forms.map(function (f) { return f.apdu; });
            return t.many(apdus).then(function (got) {
              if (!got) return null;
              var k = 0;
              for (; k < got.length && got[k].sw === '9000'; k++) {
                if (forms[k].whole) wholeSent += 1;
                var h = String(got[k].data || '').toLowerCase();
                onCard[some[k].nonce] = true;
                written += 1;
                newly.push(Object.assign({ unit: ru }, some[k]));
                sentWith += 1;
                if (fromMint) fresh.push(some[k].nonce);
                if (h.length === 4 && h.substr(2, 2) === '01') kept += 1;
                else if (h.length === 4 && h.substr(2, 2) === '00' && !noRoom) {
                  noRoom = true;
                  noRoomAt = parseInt(h.substr(0, 2), 16) & 0x7f;
                  console.log('[foxy] card: this card has no room for the mint\u2019s proofs; this write finishes without them, and no more money is put on it');
                }
              }
              batches += 1;
              // the card left part way: what went on stays on, and the write ends as a card gone does
              if (got.lost && k >= got.length) throw cardError('gone', 'Card taken away too soon.');
              // all of them on: on from the next
              if (k >= some.length) return next(from + k);
              // (the 04 form refused as a form, 6B00: this card is sent the 33-byte form from here, the one refused too)
              if (k < got.length && got[k].sw === '6b00' && forms[k].whole) { cardWholeCRefused(card); wholeFellBack = true; }
              // one refused (or a proof the card has no room for: the rest go plain): that one alone, as ever, then on
              return (proved(some[k]) ? sendProved(some[k]) : send([some[k]])).then(function () { return next(from + k + 1); });
            });
          };
          var next = function (from) {
            if (from >= todo.length) return Promise.resolve();
            var many = proved(todo[from]) ? batched(from) : null;
            if (many) return many.then(function (r) { return r === null ? sendProved(todo[from]).then(function () { return next(from + 1); }) : r; });
            if (proved(todo[from])) return sendProved(todo[from]).then(function () { return next(from + 1); });
            var some = [todo[from]];
            while (some.length < size && from + some.length < todo.length && !proved(todo[from + some.length])) some.push(todo[from + some.length]);
            return send(some).then(function () { return next(from + some.length); });
          };
          var each = next(0);
          return each.then(function () {
            // a piece the card refused as paid before: the row stays owed, and is struck off only on the mint's word that it is spent
            if (doubted.length) { left.push(row.id); return; }
            /* (3.0: change the card said it has no opening for, or has already: still owed, as it was, and tried again at its next tap;
             * the card's word ends nothing, `cardKeepsClaims`) */
            if (prep.stuck.some(function (x) { return x.why === 'unlisted'; })) {
              left.push(row.id);
              /* (what of it did go on, each piece proved and off the row as it was, is on the card: counted in what this tap wrote, as
               * the rest will be at the tap that puts it on, and on file as it was proved, `landed` above; red team M4) */
              var on = pieces.reduce(function (n, p) { return n + satsOf(p.amount); }, 0);
              if (on > 0) {
                sats += on;
                byUnit[cardRowUnit(row)] = (byUnit[cardRowUnit(row)] || 0) + on;
                if (row.kind === 'putback') back += on;
                if (row.kind === 'change') change += on;
                if (row.kind === 'refund') refund += on;
              }
              return;
            }
            // what could not be finished stays on file, marked, and is no longer owed: what is promised is what can be done
            var lost = prep.stuck.reduce(function (n, x) { return n + satsOf(x.blind.amount); }, 0);
            var worth = Math.max(0, cardRowAmt(row) - lost);
            if (prep.stuck.length) {
              if (prep.stuck.some(function (x) { return x.why === 'keys'; })) keysStuck = true;
              if (prep.stuck.some(function (x) { return x.why === 'key'; })) keyStuck = true;
              // each output with why it is stuck: `key` (a till's key, to be mended) apart from those that cannot be finished at all
              var kept = Object.assign({}, row, { blind: prep.stuck.map(function (x) { return Object.assign({}, x.blind, { why: x.why }); }), stuck: true,
                                                  why: prep.stuck[0].why, stuckAt: Date.now() }, cardFig(cardRowUnit(row), lost));
              mustSave(CARD_OWED, cardStore(CARD_OWED).map(function (r) { return (r && r.id === row.id) ? kept : r; }));
              console.warn('[foxy] card: ' + cardSaid(lost, cardRowUnit(row)) + ' of the card’s own change cannot be finished (' + kept.why + '); kept, and not promised');
            } else {
              done.push(row.id);
              // off the list as each lands, so a card that leaves now owes only what is left
              mustSave(CARD_OWED, cardStore(CARD_OWED).filter(function (r) { return !(r && r.id === row.id); }));
            }
            sats += worth;
            byUnit[cardRowUnit(row)] = (byUnit[cardRowUnit(row)] || 0) + worth;
            // this phone's own card: what has just gone onto it is written down here, since a short read after it lists no nonces
            try { if (card.record && card.record.refundKey && cardsOnFile()[card.key]) cardRemember(card, pieces); } catch (xR) {}
            // a payment the mint refused, put back: said apart from a load or change, and each of those by what it was for
            if (row.kind === 'putback') back += worth;
            if (row.kind === 'change') change += worth;
            if (row.kind === 'refund') refund += worth;
            if (prep.stuck.length) return;
            // written: marked on the token's own note, so it is never taken for one that was not (`cardAdopt`). A payment put back has no note, nor has the card's own change
            if (row.kind !== 'putback' && !row.blind && !row.tapOnly) { try { FoxyWallet.tag(row.id, { carded: Date.now() }); } catch (x0) {} }
            // a payment's change out of this phone: its own entry says it is back on the card as well
            if (row.kind === 'change' && row.payment) { try { amendTx(row.payment, { changeState: 'given back' }); } catch (xP) {} }
            if (row.kind === 'change' && row.forHash) { try { amendTx(row.forHash, { changeState: 'given back', changeKept: true }); } catch (x) {} }
            // change this phone fetched for a payment it does not know the entry of (`cardOwnerChange`)
            else if (row.fetched) { try { cardFetchedNote(row); } catch (x2) {} }
          }, function (e) { stopped = e; left.push(row.id); });
        }, function (e) { stopped = e; left.push(row.id); });
      });
    });
    /* Then, with the PIN in this tap, the card taught the keys of its mint's keysets it holds untaught, those of the pieces just written
     * among them (`cardTeachKeys`): a keyset is taught before the card is asked to make change in it. Not when the write stopped. */
    var taught = 0;
    walk = walk.then(function () {
      if (!pinHere || stopped) return null;
      var more = newly.map(function (p) { return { keyset: p.keyset, unit: p.unit }; });
      return cardTeachKeys(t, card, more).then(function (n) { taught = n; }, function (e) {
        // the card left as it was taught: what was written is on it, and the teaching is done again at the next write with the PIN
        console.warn('[foxy] card: it left as it was taught its keysets: ' + ((e && e.message) || e));
      });
    });
    var loadMs = 0;
    return walk.then(function () {
      loadMs = loadBegan ? Date.now() - loadBegan : 0;
      /* What went on, from the mint itself, is real (`cardRealNote`); and the one line of it, so that the time it took can be read off a phone:
       * how many pieces, how many of them were sent with the mint's proof (and how many of those the card kept), and the milliseconds from
       * the first load command to the last answer. No secret, nonce or point in it. */
      if (fresh.length && card.info && card.info.proofs) { try { cardRealNote(card.key, fresh); } catch (xr) {} }
      // and what this phone itself put on it, piece by piece, for a later payment to know it by (`cardLoadedNote`)
      if (fresh.length) {
        var mine = {};
        fresh.forEach(function (n) { mine[String(n)] = true; });
        cardLoadedNote(card.key, newly.filter(function (x) { return !!x && mine[String(x.nonce)]; }).concat(changeWrote));
      }
      /* A card with no room for proofs takes no more money (`cardNoRoomNote`); what went on in this write is on the record above. The card's
       * answer to one load is a byte a relay can flip, so the place it named is asked for its proof (GET_DLEQ) first: noted only where the
       * card says there too that it keeps none. Not asked once the card has gone; the next write that hears it asks again. */
      if (noRoom && noRoomAt >= 0 && !stopped) {
        return t.ask(cardCommand(CARD_INS.dleq, noRoomAt, '', 0, 255)).then(function (r) {
          var got = r.sw === '9000' ? cardDleqParse(r.data, 1) : null;
          if (got && got.whole === true && got[0] === null) cardNoRoomNote(card.key);
          else console.warn('[foxy] card: it said it kept no proof for a piece, and then ' + (got && got[0] ? 'gave one for it' : 'did not say') + '; not taken as a card with no room');
        }, function () { /* gone: the next write asks */ }).then(function () { return walkEnd(); });
      }
      return walkEnd();
    });
    function walkEnd() {
      if (written > 0) {
        console.log('[foxy] card: wrote ' + written + ' piece(s), ' + sentWith + ' with the mint\u2019s proof' + (sentWith ? ' (' + kept + ' kept by the card)' : '')
          + ', in ' + (Date.now() - (loadBegan || Date.now())) + ' ms' + (batches ? ', ' + batches + ' list(s) to the phone' : '')
          + (sentWith ? ', C ' + (wholeSent ? (wholeSent === sentWith ? 'whole (04 form)' : 'whole (04 form) for ' + wholeSent) : 'compressed (33-byte form)') + (wholeFellBack ? ', the card refused the 04 form' : '') : ''));
        if (loadBegan) {
          betaStep('card.load.write', loadBegan, stopped ? 'cut' : 'ok',
                   { counts: { pieces: written }, card: betaCardSoftware(card.info && card.info.version) });
        }
      }
      /* Nothing finished, but some pieces went on before the card left: said on
       * the error (`wrote`), so the screen can ask for the tap that finishes it
       * at once, as for any write cut short part way. */
      if (stopped && !done.length) {
        if (written > 0 && stopped && typeof stopped === 'object') { try { stopped.wrote = written; } catch (x) {} }
        throw stopped;
      }
      var why = stopped || misfit;
      // in the card's own unit: `amount`, and `sats` only for a bitcoin card
      var cu2 = (card.record && card.record.unit) || 'sat';
      /* (a card of 1.23: in the unit that went on, and where both did, the other in `also`, never added in; `back`, `change` and `refund`
       * are in the first's) */
      var wroteIn = Object.keys(byUnit);
      var also = null;
      if (cardIs123(card) && wroteIn.length) {
        cu2 = wroteIn.indexOf(cu2) >= 0 ? cu2 : wroteIn[0];
        sats = byUnit[cu2];
        if (wroteIn.length > 1) also = wroteIn.filter(function (u) { return u !== cu2; }).map(function (u) { return cardGot(u, byUnit[u]); });
      }
      /* `keys`: some of the card's own change was kept because the card was not taught its keyset here (no PIN in this tap): it goes on at
       * the holder's phone */
      /* `keys` as above; `key`: some was kept for the holder's say instead (a key that is not the mint's, or another keyset than the one the
       * mint signed in), and it goes on at the holder's phone with the PIN (`cardMend`). `words`: what stopped a row, said as the screen says it. */
      var out = /** @type {any} */ ({ unit: cu2, amount: sats, sats: cu2 === 'sat' ? sats : 0, back: back, change: change, refund: refund, done: done, left: left,
               why: why ? (why.card || 'refused') : keysStuck ? 'keys' : keyStuck ? 'key' : pinWanted ? 'pin-needed' : '', mended: mended, refused: refusedMend, taught: taught,
               // (rows held for a tap with the PIN, `heldForPin`, said last: any other reason a row stopped is said first)
               words: why ? String(why.message || '') : (pinWanted && !keysStuck && !keyStuck) ? String(pinWanted.message) : '' });
      if (also) out.also = also;
      out.pieces = newly;
      out.written = written;
      // (what of the money sent for pickup went on: the owner's own sends marked on the card, 08j-card-delivery.js)
      if (tapRows.length) { try { cdAfterWrite(card, tapRows, out); } catch (xD) {} }
      out.loadMs = loadMs;
      // (this card's own time a piece, for its next loads' budget, `cardProvedMs`: a write of enough pieces with nothing taught in it)
      if (written >= CARD_PIECE_TIMED && !taught && loadMs > 0) cardPieceNote(card.key, loadMs / written);
      out.blind = blindWrote;
      out.cleared = cleared;
      return out;
    }
  }

  /* ---- change a till never handed over (software 1.12; the card's owner finishes it) -----
   *
   * A till that owes a card's change finishes the pieces at the second tap, from the
   * card's openings and the signatures it kept (`cardWriteOwed`). One that never taps
   * the card again (its phone died, or it was simply never held to the card a second
   * time) leaves them. The change is at the mint all the same, locked to the card's key,
   * so that nobody but the card can spend it, and the card still has what each piece is
   * made of until the piece is written back. So the card's owner finishes it, with no
   * help from the till:
   *
   *   1. the openings are read from the card (`GET_CHANGE`, no PIN);
   *   2. each makes the blinded message it was (`cardOpeningB`);
   *   3. the mint is asked for the signatures it already gave for them (NUT-09 restore,
   *      `cardRestoreSigs`), which it keeps for every output it has signed;
   *   4. what comes back is kept as the row the till would have kept (`cardBlindRow`,
   *      marked `fetched`), before anything else is done with it;
   *   5. and written onto the card in the same tap, with the owner's grant and no PIN, if
   *      the tap allows (`cardWriteOwed`: the blinding taken off, the DLEQ checked, three
   *      pieces to a command), the card letting each opening go as its piece lands.
   *
   * What the mint has not signed, in any keyset, is still an opening, and nothing can be
   * done for it from here: the till has not posted its swap. Until it does, the payment's
   * pieces are not spent at the mint, and if it never does, the take-back by the refund
   * key brings them home after their date. It is said as that (`unmade`). What the mint
   * signed in another keyset of the opening's unit is the opening's all the same, and
   * goes on moved there (`cardAskChange`, `cardLoadChange`). What this phone owes
   * already, as the till (a row of `blind` for the same outputs), is the till's to
   * finish, as before.
   *
   * The card is never held waiting on the network (the keeper, 2026-11-21: "a person must
   * not hold a card longer than the protection needs"): the mint is asked in the tap, and an
   * answer this phone has in hand is written in it, but none is waited for. The tap's tick is
   * given at once; the answer is kept when it comes (the row is filed whenever the mint says,
   * and a guest's is kept in memory, `cardGuestKept`), and the next tap writes it. Where this
   * phone knows a card's openings from an earlier read, the mint is asked before the tap
   * (`cardChangeAhead`), so that the next tap has its answer in hand. Until it is written the
   * change stays owed exactly as before. 15 s until 2026-11-21. */
  var CARD_FETCH_WAIT = 0;
  /* The openings this phone has seen on a card and has no answer from the mint for yet, by card: { card, items, guest }, from the
   * read that saw them (in memory only: what is filed is filed by `cardFetching`). `cardChangeAhead` asks the mint for them before
   * the next tap. And a guest's answer that came after its tap, by card, for the next tap (never filed: the card is its holder's). */
  var cardAhead = {};
  // what the mint last said of an opening, by its blinded message, and for how long that is said while it is asked again
  var cardAskSaid = {};
  var CARD_ASK_SAID_MS = 10 * 60 * 1000;
  var cardGuestAnswers = {};
  function cardAheadNote(card, items, guest) {
    if (!card || !card.key) return;
    var left = (items || []).filter(function (it) { return it && it.B_ && it.op && (it.state === 'fetching' || it.state === 'unmade' || it.state === 'silent'); });
    if (!left.length) { delete cardAhead[card.key]; return; }
    cardAhead[card.key] = { card: { key: card.key, info: card.info, record: card.record }, items: left.map(function (it) { return { op: it.op, B_: it.B_ }; }), guest: !!guest };
  }
  // a guest's kept answer, where it covers every one of `items`' blinded messages, else null
  function cardGuestKept(key, items) {
    var r = cardGuestAnswers[key];
    if (!r) return null;
    var have = {};
    r.rows.forEach(function (row) { row.blind.forEach(function (b) { have[String(b.B_).toLowerCase()] = true; }); });
    (r.unmade || []).forEach(function (it) { have[String(it.B_).toLowerCase()] = true; });
    (r.blocked || []).forEach(function (x) { have[String(x.item.B_).toLowerCase()] = true; });
    return items.every(function (it) { return have[String(it.B_).toLowerCase()]; }) ? r : null;
  }
  /* The mint asked, before a tap, for the openings an earlier read saw and had no answer for (`cardAhead`): an owner's answer is filed as
   * owed to the card (`cardFetching`), a guest's kept for its next tap. Resolves how many cards were asked about; never rejects, and
   * never touches a card. */
  /* The pickup order (the keeper, 2026-11-21): the mint is asked about a card's waiting change only with the card gone, and what it signed
   * is filed as owed to the card (`cardFetching`, `fetched`), for the next tap to write. `w` the wallet of the card's unit (this phone's
   * own where not given). Resolves { unit, amount, count, unmade, unmadeAmount }: what is now in hand for the card, and what the mint has
   * not signed yet (the till that owes it has not posted its swap). Never rejects. */
  function cardPickupFetch(waiting, wallet0) {
    return cardWhenFree(function () { return cardPickupFetchNow(waiting, wallet0); });
  }
  function cardPickupFetchNow(waiting, wallet0) {
    var w = wallet0;
    if (!w) { try { w = need(); } catch (e) { w = null; } }
    var unit = (waiting && waiting.card && waiting.card.record && waiting.card.record.unit) || 'sat';
    var none = { unit: unit, amount: 0, count: 0, unmade: 0, unmadeAmount: 0 };
    if (!w || !waiting || !waiting.ask || !waiting.ask.length || cardFetchBar(waiting.card)) {
      if (waiting && waiting.card && waiting.ask) cardAheadNote(waiting.card, waiting.ask.map(function (it) { return Object.assign({}, it, { state: 'silent' }); }), false);
      return Promise.resolve(Object.assign({}, none, { unmade: (waiting && waiting.ask && waiting.ask.length) || 0,
        unmadeAmount: ((waiting && waiting.ask) || []).reduce(function (n, it) { return n + it.op.amount; }, 0) }));
    }
    return cardFetching(w, waiting.card, waiting.ask).then(function (r) {
      var got = r.rows.reduce(function (n, row) { return n + cardRowAmt(row); }, 0);
      var count = r.rows.reduce(function (n, row) { return n + row.blind.length; }, 0);
      var later = r.unmade.concat(r.blocked.map(function (x) { return x.item; }));
      if (later.length) cardAheadNote(waiting.card, later.map(function (it) { return Object.assign({}, it, { state: 'unmade' }); }), false);
      else delete cardAhead[waiting.card.key];
      return { unit: unit, amount: got, count: count, unmade: later.length, unmadeAmount: later.reduce(function (n, it) { return n + it.op.amount; }, 0) };
    }, function () {
      return Object.assign({}, none, { unmade: waiting.ask.length, unmadeAmount: waiting.ask.reduce(function (n, it) { return n + it.op.amount; }, 0) });
    });
  }
  // what this phone holds in hand for a card, to be written at its next tap: the rows owed to it (its own change and what was fetched)
  /* (only what the next tap can put on with no PIN: the card's own change, not stuck, its piece not answered written already, and with no
   * reason against it, a till's key or an untaught keyset among them, `cardStuckWhy`) */
  function cardInHand(key) {
    return cardStore(CARD_OWED).filter(function (r) { return r && r.card === key && !r.stuck && Array.isArray(r.blind); })
      .reduce(function (n, r) {
        return n + r.blind.filter(function (b) { return b && b.B_ && !b.written && !cardStuckWhy(r, b.B_); })
          .reduce(function (m, b) { return m + satsOf(b.amount); }, 0);
      }, 0);
  }
  /* A payment refused for want of money on the card (`not-enough`) where change an earlier payment left is owed to it: its openings, read in
   * the same tap before it ends (GET_CHANGE, cheap), on the error as `waiting` ({ card, ask, amount, here }), for the phone to fetch with the
   * card gone (`cardPickupFetch`) and pay at a second tap that writes it first (`cardPickupPay`). */
  function cardTakeShort(link, e) {
    var got = cardTakeSeen && link && typeof link === 'object' ? cardTakeSeen.get(link) : null;
    var seen = got && got.card;
    if (!(e && e.card === 'not-enough') || !seen || !seen.info || !seen.info.changeOwed || !seen.info.ownChange) return Promise.reject(e);
    // (read before the payment was asked of it, `waitingList`; nothing was signed, so it is the card's whole list)
    var listed = Array.isArray(got.list) ? Promise.resolve(got.list) : cardOpenings(cardTalk(link));
    return listed.then(function (list) {
      if (list.length) {
        var plan = cardOwesPlan(seen, list);
        e.waiting = { card: { key: seen.key, info: seen.info, record: seen.record }, ask: plan.ask,
                      amount: list.reduce(function (n, x) { return n + x.amount; }, 0), here: cardInHand(seen.key) };
      }
      throw e;
    }, function () { throw e; });
  }
  /* (privacy: one card at a time, CARD_AHEAD_GAP_MS apart, and a card asked about again only after CARD_AHEAD_EVERY_MS: the relays and
   * the mint see no burst of every card's openings at once, nor an asking at every screen) */
  var CARD_AHEAD_GAP_MS = 4000, CARD_AHEAD_EVERY_MS = 10 * 60 * 1000;
  var cardAheadRun = null;
  function cardChangeAhead(key) {
    var w;
    try { w = need(); } catch (e) { w = null; }
    if (!w) return Promise.resolve(0);
    if (cardAheadRun && !key) return cardAheadRun;
    var now = Date.now();
    var keys = (key ? [key] : Object.keys(cardAhead)).filter(function (k) {
      var a = cardAhead[k];
      return !!a && !cardFetchBar(a.card) && !(Number(a.askedAt) > 0 && now - Number(a.askedAt) < CARD_AHEAD_EVERY_MS);
    });
    var gap = Number(FoxyWallet._cardAheadGap) >= 0 ? Number(FoxyWallet._cardAheadGap) : CARD_AHEAD_GAP_MS;
    var asked = 0;
    var one = function (k) {
      var a = cardAhead[k];
      if (!a) return Promise.resolve();
      a.askedAt = Date.now();
      asked += 1;
      return cardWhenFree(function () {
        return a.guest ? cardAskChange(w, a.card, a.items).then(function (r) { if (r && r.rows.length) cardGuestAnswers[k] = r; return r; })
                       : cardFetching(w, a.card, a.items);
      }).then(function (r) { if (r && r.rows && r.rows.length) delete cardAhead[k]; }, function () {});
    };
    var run = keys.reduce(function (chain, k, i) {
      return chain.then(function () { return i && gap ? new Promise(function (res) { setTimeout(res, gap + Math.floor(Math.random() * gap)); }) : null; })
        .then(function () { return one(k); });
    }, Promise.resolve()).then(function () { if (!key) cardAheadRun = null; return asked; });
    if (!key) cardAheadRun = run;
    return run;
  }
  // the mint's word on a card's openings while it is being asked, by card and the blinded messages: a second asking joins the first
  var cardFetches = {};
  var CARD_OWES_ORDER = ['put', 'fetched', 'mend', 'keys', 'fetching', 'unmade', 'offline', 'away', 'silent', 'stuck'];

  /* Which of a card's openings this phone has an answer for already, and which not: each as { op, B_ }, by
   *   `stuck`  a row of the change kept as one that cannot be finished (`cardWriteOwed`);
   *   `here`   a row of it, owed to the card, to be written (the till's own, or fetched earlier);
   *   `ask`    nothing: the mint is asked;
   *   `bad`    an opening that is not a blinded message at all. */
  function cardOwesPlan(card, openings) {
    var by = {};
    cardStore(CARD_OWED).forEach(function (r) {
      if (!r || r.card !== card.key || !Array.isArray(r.blind)) return;
      r.blind.forEach(function (b) { if (b && b.B_) by[String(b.B_).toLowerCase()] = r; });
    });
    var plan = /** @type {{ stuck: any[], here: any[], ask: any[], bad: any[] }} */ ({ stuck: [], here: [], ask: [], bad: [] });
    openings.forEach(function (op) {
      var item = /** @type {any} */ ({ op: op, B_: cardOpeningB(card, op), state: '', row: null });
      if (!item.B_) { plan.bad.push(item); return; }
      var row = by[item.B_.toLowerCase()];
      if (!row) { plan.ask.push(item); return; }
      item.row = row;
      (row.stuck ? plan.stuck : plan.here).push(item);
    });
    return plan;
  }

  /* Why the mint cannot be asked from here, or '': there is no road to it, or the card is at another one. */
  function cardFetchBar(card) {
    var w = wallet;
    if (!w || !routeOpen()) return 'offline';
    if (!card.record || canonicalMint(card.record.mint) !== mintOf(w)) return 'away';
    return '';
  }

  /* The mint asked for its signatures on openings: Resolves { rows, unmade, blocked }, `rows` being the rows of change to be
   * written (not filed: `cardFetching` does that), `unmade` the openings the mint has not signed, and `blocked` those that
   * cannot be finished from here ({ item, why }: the card's keyset is none of this mint's, or its keys for the size are not
   * to be had). A keyset this mint no longer signs with is loaded first, as its keys are needed to take the blinding off.
   *
   * The mint's answer is the one for the opening's blinded message, in whatever keyset of the opening's unit the mint signed it:
   * a till may have posted the swap under another keyset than the one it named to the card. Its row is in the keyset the mint
   * signed in, and the opening is moved there as it goes on (`cardLoadChange`). An answer for another amount, or in another unit,
   * never fits the opening (`signature`, `unit`); an opening the mint signed is never `unmade`. */
  function cardAskChange(w, card, items) {
    var blocked = [], sendable = [], ids = {};
    items.forEach(function (it) {
      var id = cardFullId(w, it.op.keyset);
      if (!id) { blocked.push({ item: it, why: 'keyset' }); return; }
      it.id = id;
      sendable.push(it);
      ids[id] = true;
    });
    var missing = Object.keys(ids).filter(function (id) { return !keysetFor(w, id); });
    var loaded = (missing.length && typeof w.ensureOperableKeysets === 'function')
      ? withTimeout(Promise.resolve(w.ensureOperableKeysets(missing)), 20000, 'the keys of a card’s keyset').then(function () {}, function () {})
      : Promise.resolve();
    return loaded.then(function () {
      sendable = sendable.filter(function (it) {
        var ks = keysetFor(w, it.id);
        if (ks && ks.keys && ks.keys[String(it.op.amount)]) return true;
        blocked.push({ item: it, why: 'keys' });
        return false;
      });
      if (!sendable.length) return { rows: [], unmade: [], blocked: blocked };
      var sigs = /** @type {any} */ ({});
      return cardRestoreSigs(w, sendable.map(function (it) { return { amount: it.op.amount, B_: it.B_, id: it.id }; }), 'the mint’s word on the change a card is owed').then(function (got) {
        sigs = got;
        // the keys of a keyset the mint signed in that this phone has not loaded, to take the blinding off
        var others = {};
        sendable.forEach(function (it) {
          var s = sigs[it.B_.toLowerCase()];
          var sid = s ? String(s.id).toLowerCase() : '';
          if (sid && sid !== it.id.toLowerCase() && !keysetFor(w, sid)) others[sid] = true;
        });
        var more = Object.keys(others);
        if (!more.length || typeof w.ensureOperableKeysets !== 'function') return null;
        var ensure = function () {
          return withTimeout(Promise.resolve(w.ensureOperableKeysets(more)), 20000, 'the keys of a keyset the mint signed a card’s change in').then(function () {}, function () {});
        };
        /* (a keyset newer than this phone's list of the mint's: the list read again from the mint itself, as for a keyset the mint refused,
         * `onceMoreIfSigned`, and its keys loaded) */
        return ensure().then(function () {
          if (more.every(function (id) { return !!keysetFor(w, id); }) || typeof w.loadMint !== 'function') return null;
          var at0 = mintOf(w);
          try { forgetMintKeys(at0); } catch (x) {}
          return withTimeout(Promise.resolve().then(function () { return w.loadMint(true); }), 20000, 'the mint’s keysets').then(function () {
            try { mintCacheSave(at0, w); } catch (x) {}
            return ensure();
          }, function () {});
        });
      }).then(function () {
        var groups = {}, unmade = [], rows = [];
        var at = mintOf(w), sets = keysetsOf(at, w);
        sendable.forEach(function (it) {
          var s = sigs[it.B_.toLowerCase()];
          // nothing signed for this blinded message: the till has not posted its swap
          if (!s) { unmade.push(it); return; }
          var sid = String(s.id).toLowerCase();
          // the mint's answer for this blinded message: of this size, in a keyset of the opening's unit whose key for the size is known
          if (satsOf(s.amount) !== it.op.amount) { blocked.push({ item: it, why: 'signature' }); return; }
          if (sid !== it.id.toLowerCase()) {
            // (the unit by the mint's list, or by the keyset itself where the list this phone has is older than the keyset)
            var ks0 = keysetFor(w, it.id), ks1 = keysetFor(w, sid);
            var u0 = keysetUnit(at, it.id, w, sets) || String((ks0 && ks0.unit) || '').toLowerCase();
            var u1 = keysetUnit(at, sid, w, sets) || String((ks1 && ks1.unit) || '').toLowerCase();
            if (!(ks1 && ks1.keys && ks1.keys[String(it.op.amount)])) { blocked.push({ item: it, why: 'keys' }); return; }
            if (!u1 || u1 !== u0) { blocked.push({ item: it, why: 'unit' }); return; }
          }
          var k = sid + '|' + it.op.date;
          (groups[k] = groups[k] || []).push(it);
        });
        Object.keys(groups).forEach(function (k) {
          var g = groups[k];
          // as the till would have kept it: the outputs of one keyset and one date, with the mint's signature for each and its key for the size
          var spec = { id: '', keyset: k.split('|')[0], change: { card: card.key, mint: canonicalMint(mintOf(w)), date: g[0].op.date, forHash: '',
                       outs: g.map(function (it) { return { amount: it.op.amount, B_: it.B_ }; }) } };
          var row = cardBlindRow(spec, sigs, w);
          if (!row) { g.forEach(function (it) { blocked.push({ item: it, why: 'keys' }); }); return; }
          row.id = 'fetch-' + piecesFingerprint(row.blind.map(function (b) { return { secret: b.B_ }; }));
          row.fetched = true;
          rows.push(row);
        });
        return { rows: rows, unmade: unmade, blocked: blocked };
      });
    });
  }

  /* The rows fetched, filed as owed to the card before anyone is told of them. No output that is owed already is filed again
   * (a second asking that landed first, or a set of openings that overlaps one asked after earlier): the signatures are the
   * same, and a piece is written once. */
  /* The rows of `all` less every output `row` holds, by blinded message: a row left with none goes (one row for each output owed to a card,
   * whichever filed it first; review of 2809f400, M1). */
  function cardOwedWithout(all, row) {
    var mine = {};
    (row && Array.isArray(row.blind) ? row.blind : []).forEach(function (b) { if (b && b.B_) mine[String(b.B_).toLowerCase()] = true; });
    if (!Object.keys(mine).length) return all;
    var out = [];
    all.forEach(function (r) {
      if (!r || !Array.isArray(r.blind) || r.card !== row.card) { out.push(r); return; }
      var keep = r.blind.filter(function (b) { return !(b && b.B_ && mine[String(b.B_).toLowerCase()]); });
      if (keep.length === r.blind.length) { out.push(r); return; }
      if (!keep.length) return;
      out.push(Object.assign({}, r, { blind: keep, id: r.id }, cardFig(cardRowUnit(r), keep.reduce(function (n, b) { return n + satsOf(b.amount); }, 0))));
    });
    return out;
  }
  function cardFileFetched(rows) {
    if (!rows.length) return;
    var have = {};
    cardStore(CARD_OWED).forEach(function (r) {
      if (!r || !Array.isArray(r.blind)) return;
      r.blind.forEach(function (b) { if (b && b.B_) have[String(b.B_).toLowerCase()] = true; });
    });
    var fresh = [];
    rows.forEach(function (row) {
      var keep = row.blind.filter(function (b) { return !have[String(b.B_).toLowerCase()]; });
      if (!keep.length) return;
      if (keep.length === row.blind.length) { fresh.push(row); return; }
      fresh.push(Object.assign({}, row, { blind: keep, id: 'fetch-' + piecesFingerprint(keep.map(function (b) { return { secret: b.B_ }; })) },
                               cardFig(cardRowUnit(row), keep.reduce(function (n, b) { return n + b.amount; }, 0))));
    });
    if (!fresh.length) return;
    mustSave(CARD_OWED, cardStore(CARD_OWED).concat(fresh));
  }

  /* The asking, once for each set of openings at a time, and its rows filed whenever the mint's word comes, in the tap that
   * asked or after it. */
  function cardFetching(w, card, items) {
    var key = card.key + '|' + items.map(function (it) { return it.B_.toLowerCase(); }).sort().join(',');
    if (cardFetches[key]) return cardFetches[key];
    var asking = Promise.resolve().then(function () { return cardAskChange(w, card, items); }).then(function (r) {
      delete cardFetches[key];
      cardFileFetched(r.rows);
      return r;
    }, function (e) { delete cardFetches[key]; throw e; });
    cardFetches[key] = asking;
    return asking;
  }

  /* A promise's outcome within `ms`: { value }, { error } or { late } (still going), and never a rejection. The clock is
   * stopped as soon as there is an outcome. */
  function cardWithin(promise, ms) {
    return new Promise(function (resolve) {
      var timer = setTimeout(function () { resolve({ late: true }); }, ms);
      promise.then(function (v) { clearTimeout(timer); resolve({ value: v }); }, function (e) { clearTimeout(timer); resolve({ error: e }); });
    });
  }

  /* Where a card's openings stand, as the screen says it. `items` are { op, state }; the states, in the order they are
   * said, are in CARD_OWES_ORDER: `put` (fetched and written in this tap), `fetched` (the signatures are here and the
   * pieces are to go on), `fetching` (the mint has not answered yet), `unmade` (it has signed nothing for them, in any keyset:
   * the till has not posted its swap), `offline` (no road to the mint), `away` (the card is at another mint), `silent` (the mint did not
   * answer), `stuck` (cannot be finished). And `mend` (software 1.22): a till bound it to a key that is not the mint's, and the
   * mint's answer, which this phone has, goes on under the card's PIN (`cardMend`). Answers { unit, amount, sats, count, parts:
   * [{ state, amount, sats, count }], wrote, openings }: in the card's `unit`, `amount` the figure and `sats` the same for a bitcoin
   * card, and 0 for a dollar one; `openings` each opening by its number on the card (1.21 and on), its amount, its state and whether
   * it may be given up (`giveUp`, `cardGiveUp`): one a till bound to a key of its own that the mint has no answer for (or, before 1.22,
   * that cannot be mended), one whose opening cannot be read, and one whose piece the card would not take under the mint's own key
   * (`why`). Never one that waits on something that may yet come: the mint's keys not fetched in this tap (`keys`), a keyset this phone
   * does not know of now (`keyset`), or an answer from the mint without its proof (`no-proof`), which the till that made the change may
   * still put on with its own: money given up is gone for good. */
  var CARD_GIVE_UP_WHY = { opening: true, signature: true };
  function cardGiveUpFits(it) {
    if (typeof it.op.number !== 'number') return false;
    if (it.state === 'unmade') return !!it.poisoned;
    return it.state === 'stuck' && (!!it.poisoned || CARD_GIVE_UP_WHY[String(it.why || '')] === true);
  }
  function cardOwesFrom(items, wrote, unit) {
    var u = unitOf(unit) || 'sat';
    var by = {};
    items.forEach(function (it) {
      var x = by[it.state] = by[it.state] || { state: it.state, amount: 0, sats: 0, count: 0 };
      x.amount += it.op.amount;
      if (u === 'sat') x.sats += it.op.amount;
      x.count += 1;
    });
    var parts = [];
    CARD_OWES_ORDER.forEach(function (s) { if (by[s]) parts.push(by[s]); });
    var all = items.reduce(function (n, it) { return n + it.op.amount; }, 0);
    // the opening's blinded message with it, so that what is given up is the opening the screen showed and no other (`cardGiveUp`)
    var openings = items.map(function (it) { return { number: it.op.number, amount: it.op.amount, B_: it.B_ || '', state: it.state, giveUp: cardGiveUpFits(it) }; });
    return { unit: u, amount: all, sats: u === 'sat' ? all : 0, count: items.length, parts: parts, wrote: wrote || 0, openings: openings };
  }

  /* A card that lists no openings has had every piece written, by whoever got there first (the till, late, or another phone of
   * its owner's), or has lost them. The rows this phone fetched for it that are still on file are settled as a write would settle
   * them, with nothing put on the card, so that a line saying change is waiting to go on is not left standing for money that is
   * on it. Resolves null: the card owes nothing. */
  function cardFetchedStale(t, card, o) {
    var ids = cardStore(CARD_OWED).filter(function (r) {
      return r && r.card === card.key && r.fetched && !r.stuck && Array.isArray(r.blind);
    }).map(function (r) { return r.id; });
    if (!ids.length) return Promise.resolve(null);
    return cardWriteOwed(t, card, o.progress, ids, []).then(function () { return null; }, function () { return null; });
  }

  /* Why an output of a row of the card's own change is stuck: its own word, or the row's. */
  function cardStuckWhy(row, B_) {
    var b = (row && Array.isArray(row.blind) ? row.blind : []).filter(function (x) { return x && String(x.B_).toLowerCase() === String(B_).toLowerCase(); })[0];
    return String((b && b.why) || (row && row.why) || '');
  }

  /* The rows of a card's own change this phone kept for the card's holder (`keys`, `key`: they go on at the holder's phone), let go once the
   * card shows they went on: a read of the card that says it owes no change, or whose openings (GET_CHANGE, no PIN) no longer list an
   * output's blinded message. An opening is listed until its piece is on the card (or the card gives it up), so an output it no longer lists
   * can never go on from here. Any other stuck row is kept as it is. Never rejects; a card that leaves is read again at its next tap. */
  var CARD_FOR_HOLDER_WHY = { keys: true, key: true };
  function cardStuckSettle(link, card) {
    if (!card || !card.key || !card.info || !card.info.ownChange) return Promise.resolve(0);
    return cardHolderSettle(link, card);
  }

  /* Rows kept out of sight as `gone` by the builds of this branch before the owner's decision 12 (59337cfe to 93d3c6b3): owed again, as
   * all such change is now. */
  function cardGoneBack(cardKey) {
    var n = 0;
    var all = cardStore(CARD_OWED).map(function (r) {
      if (!(r && r.card === cardKey && r.stuck && Array.isArray(r.blind) && (r.why === 'gone' || r.blind.some(function (b) { return b && b.why === 'gone'; })))) return r;
      n += 1;
      var blind = r.blind.map(function (b) { var c = Object.assign({}, b); if (c.why === 'gone') delete c.why; return c; });
      var back = Object.assign({}, r, { stuck: false, blind: blind }, cardFig(cardRowUnit(r), blind.reduce(function (m, b) { return m + satsOf(b.amount); }, 0)));
      delete back.why; delete back.stuckAt;
      return back;
    });
    if (n) { mustSave(CARD_OWED, all); console.log('[foxy] card: change let go on its word by an earlier build is owed again'); }
    return n;
  }

  function cardHolderSettle(link, card) {
    var held = function (r) {
      return !!(r && r.card === card.key && r.stuck && Array.isArray(r.blind) && r.blind.length
        && r.blind.every(function (b) { return CARD_FOR_HOLDER_WHY[cardStuckWhy(r, b && b.B_)] === true; }));
    };
    if (!cardStore(CARD_OWED).some(held)) return Promise.resolve(0);
    var listed = card.info.changeOwed === false ? Promise.resolve([]) : cardOpenings(cardTalk(link));
    return listed.then(function (list) {
      var still = {};
      list.forEach(function (op) { if (op && op.B_) still[String(op.B_).toLowerCase()] = true; });
      /* (decision 12 = A: the card's word that it no longer waits ends nothing. An output whose opening it no longer lists is owed again,
       * and the next write looks for its piece on the card by its r, `cardLoadChange`; never let go here) */
      var gone = 0, n = 0;
      var all = cardStore(CARD_OWED).map(function (r) {
        if (!held(r)) return r;
        if (r.blind.every(function (b) { return still[String(b.B_).toLowerCase()]; })) return r;
        n += 1;
        gone += r.blind.filter(function (b) { return !still[String(b.B_).toLowerCase()]; }).reduce(function (m, b) { return m + satsOf(b.amount); }, 0);
        var blind = r.blind.map(function (b) { var c = Object.assign({}, b); delete c.why; return c; });
        var back = Object.assign({}, r, { stuck: false, blind: blind }, cardFig(cardRowUnit(r), blind.reduce(function (m, b) { return m + satsOf(b.amount); }, 0)));
        delete back.why; delete back.stuckAt;
        return back;
      });
      if (!n) return 0;
      mustSave(CARD_OWED, all);
      console.log('[foxy] card: ' + cardSaid(gone, (card.record && card.record.unit) || 'sat') + ' of its own change this phone kept for its holder is not listed on the card now; owed, and looked for on it at the next write');
      return 0;
    }).then(null, function (e) {
      if (!(e && e.card === 'gone')) console.warn('[foxy] card: what this phone kept of its change could not be checked against it: ' + ((e && e.message) || e));
      return 0;
    });
  }

  /* The rows of a card's own change kept as stuck for a keyset the card had not been taught (`keys`), made owed again: the PIN is in this
   * tap, and the card is taught before the change goes on (`cardWriteOwed`). Answers how many. */
  function cardUnstickKeys(cardKey) {
    var n = 0;
    var all = cardStore(CARD_OWED).map(function (r) {
      if (!(r && r.card === cardKey && r.stuck && Array.isArray(r.blind) && r.blind.length && r.blind.every(function (b) { return cardStuckWhy(r, b && b.B_) === 'keys'; }))) return r;
      n += 1;
      var blind = r.blind.map(function (b) { var c = Object.assign({}, b); delete c.why; return c; });
      var back = Object.assign({}, r, { stuck: false, blind: blind }, cardFig(cardRowUnit(r), blind.reduce(function (m, b) { return m + satsOf(b.amount); }, 0)));
      delete back.why;
      delete back.stuckAt;
      return back;
    });
    if (n) mustSave(CARD_OWED, all);
    return n;
  }

  /* The rows of a card's own change kept as stuck for a till's key (`key`), made owed again: the holder's say is in this tap
   * (`cardMend`), and they are what it mends. Answers how many. */
  function cardUnstickKeyed(cardKey) {
    var n = 0;
    var all = cardStore(CARD_OWED).map(function (r) {
      if (!(r && r.card === cardKey && r.stuck && Array.isArray(r.blind) && r.blind.some(function (b) { return cardStuckWhy(r, b && b.B_) === 'key'; }))) return r;
      n += 1;
      var blind = r.blind.map(function (b) { var c = Object.assign({}, b); delete c.why; return c; });
      var back = Object.assign({}, r, { stuck: false, blind: blind }, cardFig(cardRowUnit(r), blind.reduce(function (m, b) { return m + satsOf(b.amount); }, 0)));
      delete back.why;
      delete back.stuckAt;
      return back;
    });
    if (n) mustSave(CARD_OWED, all);
    return n;
  }

  /* The owner's phone, reading its card (`opts.mine`, the grant given): the openings are read, and the change a till has not
   * handed over is fetched and, in this tap, put on. Resolves what `cardOwesFrom` says, with `wrote` (sats put on the card now)
   * and, where the mint was still being asked as the tap went on, `later`: a promise of the same as it stands once it has
   * answered. Null when the card has no openings. `opts.on` is told 'mint' while the mint is asked, and `opts.progress` of
   * each piece written. Never rejects for the mint, nor for a card that leaves: those are what it says.
   *
   * `opts.mend` (`cardMend`, software 1.22): the PIN and the owner's grant are in this tap and it has paid nothing, so an opening a till
   * bound to a key that is not the mint's is put on too, with the mint's answer under the mint's key, and every row of the card's own
   * change this phone holds goes on (a till's own as well as what was fetched). Then `refused` says how many of those the card
   * would not take, and `why` what stopped the write, if anything did. */
  function cardOwnerChange(t, card, opts) {
    var o = opts || {};
    var items = /** @type {any[]} */ ([]), openings = /** @type {any[]} */ ([]);
    var later = /** @type {any} */ (null);
    var wrote = /** @type {any} */ (null), stopped = /** @type {any} */ (null);
    // 1.22: an output kept for a till's key is the holder's to mend; on a card before it nothing can be, and it cannot be finished
    var keyed = function (row, B_) { return cardStuckWhy(row, B_) === 'key' && !!(card.info && card.info.guests); };
    if (o.mend) cardUnstickKeyed(card.key);
    return cardOpenings(t).then(function (list) {
      openings = list;
      if (!list.length) return cardFetchedStale(t, card, o);
      var plan = cardOwesPlan(card, list);
      plan.stuck.concat(plan.bad).forEach(function (it) {
        // (`keys`: kept for a keyset the card was not taught, which goes on at a write with the PIN, `cardUnstickKeys`)
        it.state = (it.row && keyed(it.row, it.B_)) ? 'mend' : (it.row && cardStuckWhy(it.row, it.B_) === 'keys') ? 'keys' : 'stuck';
        it.why = it.row ? cardStuckWhy(it.row, it.B_) : 'opening';
        items.push(it);
      });
      plan.here.forEach(function (it) { it.state = 'fetched'; items.push(it); });
      var ask = plan.ask;
      items = items.concat(ask);
      var bar = ask.length ? cardFetchBar(card) : '';
      if (bar) ask.forEach(function (it) { it.state = bar; });
      var answered = Promise.resolve();
      if (ask.length && !bar) {
        try { if (typeof o.on === 'function') o.on('mint'); } catch (e) {}
        // said on the sheet and the screen: what the card is being held for
        // in the card's unit: `amount`, and `sats` for a bitcoin card only
        var wait = Number(FoxyWallet._cardFetchWait);
        wait = wait >= 0 ? wait : CARD_FETCH_WAIT;
        // (said only where the card is held for the mint at all: from 2026-11-21 it is not, `CARD_FETCH_WAIT`)
        if (wait > 0) { try { if (typeof o.progress === 'function') o.progress(Object.assign({ step: 'fetching' }, cardGot((card.record && card.record.unit) || 'sat', ask.reduce(function (n, it) { return n + it.op.amount; }, 0)))); } catch (e3) {} }
        console.log('[foxy] card: ' + ask.length + ' piece(s) of its change, ' + ask.reduce(function (n, it) { return n + it.op.amount; }, 0)
          + ' sats, are not owed by this phone; the mint is asked what it signed for them');
        var w;
        try { w = need(); } catch (e0) { w = null; }
        if (!w) {
          ask.forEach(function (it) { it.state = 'offline'; });
        } else {
          // (asked of the mint only once the card is let go, `cardWhenFree`: never while it is held)
          var asking = cardWhenFree(function () { return cardFetching(w, card, ask); });
          // what the mint said, on the openings: a row (fetched), nothing (not made yet), or something that cannot be done from here
          var apply = function (r) {
            var rowOf = {}, why = {};
            r.rows.forEach(function (row) { row.blind.forEach(function (b) { rowOf[String(b.B_).toLowerCase()] = row; }); });
            r.blocked.forEach(function (x) { why[x.item.B_.toLowerCase()] = x.why; });
            ask.forEach(function (it) {
              var k = it.B_.toLowerCase();
              if (rowOf[k]) { it.state = 'fetched'; it.row = rowOf[k]; }
              else if (why[k]) { it.state = 'stuck'; it.why = why[k]; }
              else it.state = 'unmade';
              // (what the mint last said of it, for the next tap's screen while it is asked again with the card gone)
              cardAskSaid[k] = { state: it.state, why: it.why || '', at: Date.now() };
            });
            var made = r.rows.reduce(function (n, row) { return n + cardRowAmt(row); }, 0), none = r.unmade.reduce(function (n, it) { return n + it.op.amount; }, 0);
            console.log('[foxy] card: the mint signed ' + made + ' sats of the change the card is owed' + (none > 0 ? '; ' + none + ' sats it has not signed (the till has not made its swap)' : ''));
          };
          answered = cardWithin(asking, wait).then(function (res) {
            if (res.late) {
              /* (said as the mint last answered it where it answered lately, `cardAskSaid`: not made by the till, say; else being fetched) */
              ask.forEach(function (it) {
                var said = cardAskSaid[it.B_.toLowerCase()];
                var fresh = said && Date.now() - said.at < CARD_ASK_SAID_MS && said.state !== 'fetched';
                it.state = fresh ? said.state : 'fetching';
                if (fresh && said.why) it.why = said.why;
              });
              // the openings, for the mint to be asked again before the next tap where this asking comes to nothing (`cardChangeAhead`)
              cardAheadNote(card, ask, false);
              asking.then(function (r) { if (r && r.rows && r.rows.length) delete cardAhead[card.key]; }, function () {});
              // the answer is filed when it comes (`cardFetching`); what the screen says of it then is told after
              later = asking.then(apply, function () { ask.forEach(function (it) { it.state = 'silent'; }); }).then(function () { return cardOwesFrom(items, 0, card.record && card.record.unit); });
              console.log('[foxy] card: the mint has not answered yet; its word on the card’s change is kept when it does, and the next tap puts it on');
              return;
            }
            if (res.error) {
              console.warn('[foxy] card: the mint would not say what it signed for the card’s change:', (res.error && res.error.message) || res.error);
              ask.forEach(function (it) { it.state = 'silent'; });
              return;
            }
            apply(res.value);
            cardAheadNote(card, ask, false);
          });
        }
      }
      return answered.then(function () {
        /* What this phone fetched is put on the card in this tap: the owner's grant lets it, and the card is there. Under the holder's say
         * (`o.mend`), every row of the card's own change this phone holds for it. */
        var ids = cardStore(CARD_OWED).filter(function (r) {
          return r && r.card === card.key && (r.fetched || o.mend) && !r.stuck && Array.isArray(r.blind);
        }).map(function (r) { return r.id; });
        var mine = items.filter(function (it) { return it.row && (it.row.fetched || o.mend) && it.state === 'fetched'; });
        if (!ids.length || !mine.length) return null;
        try { if (typeof o.on === 'function') o.on('writing'); } catch (e2) {}
        return cardWriteOwed(t, card, o.progress, ids, openings, !!o.mend).then(function (r) { wrote = r; }, function (e) {
          stopped = e;
          // the card left, or would not take it: the rows are still owed, and the next tap writes them
          console.warn('[foxy] card: the change fetched for it could not be put on in this tap:', (e && e.message) || e);
        });
      }).then(function () {
        /* Each opening by where its output stands now, in whatever row holds it: gone from the store is written; kept apart
         * because it cannot be finished is stuck (or, kept for a till's key, to be mended); otherwise it is still to go on. One that
         * never had a row is as the mint left it. */
        var byB = {};
        cardStore(CARD_OWED).forEach(function (r) {
          if (r && Array.isArray(r.blind)) r.blind.forEach(function (b) { if (b && b.B_) byB[String(b.B_).toLowerCase()] = r; });
        });
        var w1 = wallet;
        items.forEach(function (it) {
          // bound to a key that is not the mint's: what decides whether an opening the mint never answered may be given up
          it.poisoned = !!w1 && cardPoisoned(w1, it.op);
          if (!it.row) return;
          var cur = byB[it.B_.toLowerCase()];
          if (!cur) { if (it.row.fetched || o.mend) it.state = 'put'; return; }
          if (cur.stuck) { it.state = keyed(cur, it.B_) ? 'mend' : cardStuckWhy(cur, it.B_) === 'keys' ? 'keys' : 'stuck'; it.why = cardStuckWhy(cur, it.B_); }
        });
        // what went on in this tap is what its openings were worth: the card listed each only while its piece was not on it
        var put = items.reduce(function (n, it) { return it.state === 'put' ? n + it.op.amount : n; }, 0);
        var owes = /** @type {any} */ (cardOwesFrom(items, put, card.record && card.record.unit));
        if (later) owes.later = later;
        if (o.mend) { owes.refused = (wrote && wrote.refused) || 0; owes.why = stopped ? (stopped.card || 'refused') : ''; owes.error = stopped || null; }
        return owes;
      });
    });
  }

  /* The change of a card with no owner, looked into in a tap its holder holds for (software 1.22: the PIN given and the history held
   * for, `cardGuestLook` and `cardMend`): the openings are read, the mint is asked what it signed for them, and what it signed goes on
   * in the same tap, an opening a till bound to a key of its own included, under the mint's own key (`cardLoadChange` with `mend`).
   * Nothing is filed on this phone: the card is its holder's, and what is not put on now stays on the card as an opening, for the next
   * tap. Resolves what `cardOwesFrom` says, with `refused` (outputs the card would not take) and `error` (what stopped the write, if
   * anything did), or null for a card owed nothing. Never rejects for the mint. */
  function cardGuestChange(t, card, opts) {
    var o = opts || {};
    var unit = (card.record && card.record.unit) || 'sat';
    if (!(card.info && card.info.ownChange)) return Promise.resolve(null);
    var refused = 0, put = 0, stopped = /** @type {any} */ (null);
    return cardOpenings(t).then(function (list) {
      if (!list.length) return null;
      var items = list.map(function (op) { return /** @type {any} */ ({ op: op, B_: cardOpeningB(card, op), state: '', row: null }); });
      var good = items.filter(function (it) { if (!it.B_) { it.state = 'stuck'; it.why = 'opening'; } return !!it.B_; });
      var bar = cardFetchBar(card);
      var w = wallet;
      var done = function () {
        items.forEach(function (it) { it.poisoned = !!w && cardPoisoned(w, it.op); });
        var owes = /** @type {any} */ (cardOwesFrom(items, put, unit));
        owes.refused = refused;
        owes.error = stopped;
        return owes;
      };
      if (bar || !w) { good.forEach(function (it) { it.state = bar || 'offline'; }); return done(); }
      try { if (typeof o.on === 'function') o.on('mint'); } catch (e) {}
      var wait = Number(FoxyWallet._cardFetchWait);
      // an answer kept from an asking after an earlier tap, or before this one (`cardChangeAhead`), is in hand: written now
      var kept = cardGuestKept(card.key, good);
      if (kept) delete cardGuestAnswers[card.key];
      var asking = kept ? Promise.resolve(kept) : cardWhenFree(function () { return cardAskChange(w, card, good); });
      return (kept ? Promise.resolve({ value: kept }) : cardWithin(asking, wait >= 0 ? wait : CARD_FETCH_WAIT)).then(function (res) {
        /* The card is not held for the mint: an answer that comes after the tap is kept in memory, never filed, for the holder's next tap,
         * and the openings stay on the card until then (`cardGuestAnswers`, `cardChangeAhead`). */
        if (res.late) {
          asking.then(function (r) { if (r && r.rows && r.rows.length) { cardGuestAnswers[card.key] = r; delete cardAhead[card.key]; } }, function () {});
          good.forEach(function (it) { it.state = 'fetching'; });
          cardAheadNote(card, good, true);
          return null;
        }
        if (res.error) { good.forEach(function (it) { it.state = 'silent'; }); cardAheadNote(card, good, true); return null; }
        var r = res.value, rowOf = {}, why = {};
        r.rows.forEach(function (row) { row.blind.forEach(function (b) { rowOf[String(b.B_).toLowerCase()] = row; }); });
        r.blocked.forEach(function (x) { why[x.item.B_.toLowerCase()] = x.why; });
        good.forEach(function (it) {
          var k = it.B_.toLowerCase();
          it.state = rowOf[k] ? 'fetched' : why[k] ? 'stuck' : 'unmade';
          it.why = rowOf[k] ? '' : (why[k] || '');
          it.row = rowOf[k] || null;
        });
        cardAheadNote(card, good, true);
        if (!r.rows.length) return null;
        try { if (typeof o.on === 'function') o.on('writing'); } catch (e2) {}
        return r.rows.reduce(function (chain, row) {
          return chain.then(function () {
            return cardLoadChange(t, card, row, list, function () {}, true).then(function (got) {
              refused += got.refused || 0;
              var no = {};
              got.stuck.forEach(function (x) { no[String(x.blind.B_).toLowerCase()] = x.why || 'signature'; });
              good.forEach(function (it) {
                if (it.row !== row) return;
                it.state = no[it.B_.toLowerCase()] ? 'stuck' : 'put';
                it.why = no[it.B_.toLowerCase()] || '';
                if (it.state === 'put') put += it.op.amount;
              });
            });
          });
        }, Promise.resolve()).then(null, function (e) {
          stopped = e;
          console.warn('[foxy] card: the change of a card with no owner could not be put on in this tap:', (e && e.message) || e);
        });
      }).then(done);
    });
  }

  /* The owner's read of a card, with its change finished (`opts.change` of `FoxyWallet.cardLook`): the card as read, with
   * `owes` on it where it has openings, and, if change was put on it in this tap, the card as it now is. Never fails the read. */
  function cardOwnerFinish(link, opts, card) {
    var o = opts || {};
    if (!(card && card.mine === true && card.info && card.info.ownChange && !card.info.locked && card.info.pin !== 'blocked')) return Promise.resolve(card);
    var t = cardTalk(link);
    return cardOwnerChange(t, card, o).then(function (owes) {
      if (!owes) return card;
      if (!(owes.wrote > 0)) { card.owes = owes; return card; }
      // what is on the card now, for the screen: read again as it was, without the change
      var again = Object.assign({}, o);
      delete again.change;
      return cardLook(link, again).then(function (fresh) {
        fresh.owes = owes;
        return fresh;
      }, function () {
        // gone as it was put on: the card as it was read, with what went on added to its balance
        card.balance = (Number(card.balance) || 0) + owes.wrote;
        card.owes = owes;
        return card;
      });
    }, function (e) {
      console.warn('[foxy] card: the change a till never handed over could not be looked into:', (e && e.message) || e);
      return card;
    });
  }

  /* The entries of this phone's own that were waiting for change, now that it has been fetched and put on the card. A payment
   * this phone took as a till and lost the row of change for is the only one with an entry here; nothing says which payment a
   * card's openings were for, so an entry is taken where the sums say so and not otherwise: the one whose change is what was
   * written, or all of the card's that are waiting if together they are. Those with a row of their own still owed are left to it. */
  function cardFetchedNote(row) {
    // in the row's own unit, against entries of that unit only (a dollar card's change is in cents, on dollar entries)
    var sats = cardRowAmt(row), ru = cardRowUnit(row);
    var list = load(K.log, []);
    var owedFor = {};
    cardStore(CARD_OWED).forEach(function (r) { if (r && r.forHash) owedFor[r.forHash] = true; });
    cardStore(CARD_DUE).forEach(function (d) { if (d && d.forHash) owedFor[d.forHash] = true; });
    var waiting = (Array.isArray(list) ? list : []).filter(function (e) {
      return e && e.dir === 'in' && e.card === row.card && recordUnit(e) === ru && e.changeState === 'not handed'
        && cardEntryFig(e, 'changeSats') > 0 && !owedFor[e.hash];
    });
    // the list is newest first: the oldest entry that fits is the payment longest waiting
    var exact = waiting.filter(function (e) { return Math.round(cardEntryFig(e, 'changeSats')) === sats; });
    var pick = exact.length ? exact.slice(-1)
      : (waiting.length && waiting.reduce(function (n, e) { return n + Math.round(cardEntryFig(e, 'changeSats')); }, 0) === sats ? waiting : []);
    pick.forEach(function (e) { amendTx(e.hash, { changeState: 'given back', changeKept: true }); });
  }

  /* Ecash this phone made for this card that is not on file as owed to it.
   *
   * It should never happen and it did: the pieces were made at the mint,
   * locked to the card, and the step after that threw before they were filed
   * (a mint whose keysets the card could not then hold). The token was still
   * written down, as every token this phone makes is, on its own note. But
   * nothing knew it was the card's, and only the card can spend it.
   *
   * So when a card is read, the tokens this phone still holds the text of are
   * looked through for any locked to exactly this card's key, in the card's
   * own words, that have never been written onto a card; and each is filed
   * as owed to it, to go on at the next tap with its PIN. Answers how many. */
  function cardAdopt(card) {
    if (!card || !card.key) return 0;
    var meta = load('foxy.txmeta', {});
    if (!meta || typeof meta !== 'object') return 0;
    /* Of the card's own mint, and no other. A card's key alone does not say
     * whose ecash a token is: a card set up again at another mint keeps its
     * key, and what was made for it at the first is not money it can hold at
     * the second. The card's record names its mint; a card with no record
     * yet is owed nothing. */
    var home = (card.record && card.record.mint) ? canonicalMint(card.record.mint) : '';
    if (!home) return 0;
    var before = cardStore(CARD_OWED);
    // a row adopted for this card from some other mint (an older rule filed them) is taken off the list again
    var owed = before.filter(function (r) {
      if (!r || !r.adopted || r.card !== card.key) return true;
      var at = r.mint || '';
      // a row filed before rows said their mint: the token says it
      if (!at) { try { at = (FoxyWallet.tokenInfo(r.token) || {}).mint || ''; } catch (e) { at = ''; } }
      return !at || canonicalMint(at) === home;
    });
    var filed = {};
    owed.forEach(function (r) { if (r) { filed[r.id] = true; if (r.token) filed[r.token] = true; } });
    var found = 0, sats = 0;
    Object.keys(meta).forEach(function (hash) {
      var note = meta[hash];
      if (!note || typeof note.token !== 'string' || !note.token || note.carded) return;
      if (filed[hash] || filed[note.token]) return;
      var tok = null;
      try { tok = FoxyWallet.tokenInfo(note.token); } catch (e) { tok = null; }
      if (!tok || !Array.isArray(tok.proofs) || !tok.proofs.length) return;
      if (!tok.mint || canonicalMint(tok.mint) !== home) return;
      var mine = tok.proofs.every(function (pr) {
        // (2.3: locked to the card's keys for the piece's date)
        return cardLockedHere(card, cardSecretParts(pr.secret));
      });
      if (!mine) return;
      // in the token's own unit (a dollar card's load is cents)
      owed.push(Object.assign({ id: hash, card: card.key, token: note.token, kind: 'load', forHash: hash, at: Date.now(),
                                adopted: true, mint: home }, cardFig(unitOf(tok.unit) || 'sat', sumProofs(tok.proofs))));
      filed[hash] = true;
      found += 1;
      sats += sumProofs(tok.proofs);
      try { amendTx(hash, { memo: 'to card', card: card.key }); } catch (x) {}
      try { FoxyWallet.tag(hash, { to: 'card' }); } catch (x2) {}
    });
    if (found || owed.length !== before.length) mustSave(CARD_OWED, owed);
    if (found) console.warn('[foxy] card: ' + sats + ' sats made for this card were not on file as owed to it; filed now, to be written at the next tap');
    return found;
  }

  /* Rows that were found and filed (`cardAdopt`), asked of the mint before
   * they are trusted. Finding goes by what this phone wrote down, and a token
   * written onto a card before such things were marked looks the same as one
   * that never was. The mint knows: pieces it has seen spent were on a card
   * once and are nobody's now, and their row is struck off and marked so it
   * is not found again. With no route nothing is asked and nothing changes.
   * Resolves how many rows went. */
  /* And rows a write has begun on before (`tried`, `cardWriteOwed`). A tap cut short leaves the row owed with some of its pieces on the
   * card already; the card may then pay with those, and every write clears the places a payment used (CLEAR_SPENT) before it loads, so
   * the same pieces went on again, spent, and the card counted them as money it could never spend. So the mint is asked about each such
   * row's pieces first: a row all of whose pieces it has spent is struck off, and one with some is kept with the rest only. Every row
   * asked is noted (`cardOwedAsked`), and `cardWriteOwed` writes such a row only where it was asked in this tap or just before. */
  /* The mint at `at` asked about `proofs` (NUT-07, by each secret's Y, which reads and changes nothing), whichever mint this phone is on:
   * the states in the order asked, 'UNSPENT', 'SPENT' or 'PENDING'. Rejects where it does not answer within `ms`, or answers for fewer
   * pieces than were asked about. On the circuit named by `tag`, in parts a mint takes (`mintArrayCap`). */
  /* Never while a card is held (the keeper's rule, 2026-11-21): an asking that would go out while a call holds a card's link waits until it is
   * let go (`cardWhenFree`); one made in spite of that is counted for the suites (`_cardHeldAsks`). */
  function cardStatesAt(at, proofs, tag, ms, what) {
    if (cardHolding.length) { var selfcardStatesAt = this, argscardStatesAt = arguments; return cardWhenFree(function () { return cardStatesAtNow.apply(selfcardStatesAt, argscardStatesAt); }); }
    return cardStatesAtNow.apply(this, arguments);
  }
  function cardStatesAtNow(at, proofs, tag, ms, what) {
    if (cardHolding.length) { cardHeldAsks.push(String(what || '')); console.warn('[foxy] card: the mint was asked of a card\u2019s change while a card was held: ' + String(what || '')); }
    var ys = proofs.map(function (p) { return lookupOf(p); });
    if (ys.some(function (y) { return !y; })) return Promise.reject(new Error('a piece with no Y'));
    var circuit = circuitFor(tag);
    var cap = Math.max(1, Math.min(100, (wallet && mintArrayCap(wallet)) || 100));
    return withTimeout(inChunks(ys, cap, function (part) {
      return FoxyWallet.nativeRequest({ endpoint: at + '/v1/checkstate', method: 'POST', headers: { 'Content-Type': 'application/json' },
                                        requestBody: { Ys: part }, foxyCircuit: circuit }).then(function (j) { return (j && j.states) || []; });
    }), ms, what).then(function (states) {
      var by = /** @type {Object<string, string>} */ ({});
      states.forEach(function (st) { if (st && typeof st.Y === 'string') by[st.Y] = String(st.state || '').toUpperCase(); });
      if (!ys.every(function (y) { return Object.prototype.hasOwnProperty.call(by, y); })) throw new Error('the mint did not answer for every piece');
      return ys.map(function (y) { return by[y]; });
    });
  }
  var cardOwedAsked = /** @type {Object<string, number>} */ ({});
  /* What the card said of its day's spending (the day's count and its window) when the mint was last asked of a row in doubt
   * (`cardOwedPruneTokens`): the row goes on only in a tap whose card says the same, so that a payment made from the card since, at any
   * till, sends it back to the mint first (review of 2809f400, M2: the mint is asked after the tap, never in it). A write adds to neither. */
  var cardOwedAskedAs = {};
  /* (and how many of its places hold a piece and how many a spent one, re-review of ccce61fc L3: a payment since, by any till, leaves fewer
   * pieces on the card and more places spent, where the day's count need not move, a card with no day's count or a payment under its
   * owner's grant. A write adds pieces and frees spent places, so a card read since with as many pieces or more and no more places spent
   * is the same card as far as payments go; one with fewer pieces or more spent has paid. Not seen: a payment and then another phone's
   * write that put on as many pieces and freed as many places, between two of this phone's taps.) */
  function cardPrintOf(card) {
    var i = (card && card.info) || {};
    return [Number(i.spentToday) || 0, Number(i.windowStart) || 0, Number(i.unspent) || 0, Number(i.spent) || 0].join('/');
  }
  function cardPrintSame(then, card) {
    var a = String(then || '').split('/').map(Number), b = cardPrintOf(card).split('/').map(Number);
    if (a.length !== 4) return false;
    return a[0] === b[0] && a[1] === b[1] && b[2] >= a[2] && b[3] <= a[3];
  }
  var CARD_OWED_ASKED_FRESH = 10 * 60 * 1000;
  function cardOwedDoubted(row) { return !!(row && !row.blind && (row.adopted || row.tried)); }
  /* Whether a row in doubt may go on in this tap (review of 2809f400, M2: the mint is asked after a tap, never in it): asked lately, and the
   * card says the same of its day's spending now as when it was asked (a payment made from it since, at any till, sends the row back to the
   * mint first). A row in doubt the mint has not been asked about since waits, owed, for the tap after it is. */
  function cardDoubtAnswered(row, card) {
    return Date.now() - (cardOwedAsked[row.id] || 0) < CARD_OWED_ASKED_FRESH && cardPrintSame(cardOwedAskedAs[row.id], card);
  }
  /* (Each row is asked of its own mint, by the row's word, else its token's, else the card's: a top-up made at another mint than the one
   * this phone is on, cut short, is asked where its pieces are, and is not left waiting for a mint that knows nothing of them.) */
  function cardOwedPrune(card) {
    if (!card || !card.key || !routeOpen()) return Promise.resolve(0);
    return cardChangeWrittenPrune(card).then(null, function () { return 0; }).then(function () { return cardOwedPruneTokens(card); });
  }

  /* The card's own change it answered written (`written`) where its place then held no proof (`noProof`, `cardLoadChange`): spent since, or
   * a piece made up. The piece's secret is built from the nonce it was answered with and asked of the mint. UNSPENT is a piece that was
   * never on the card (an honest one with no proof at its place is spent): the mark goes, and its change is written again at the next tap.
   * SPENT ends nothing: the nonce is the card's answer's, and a reader can answer with the nonce of any piece the card has spent (its
   * listings show them). Only the card's r ends an output (`cardChangeProve`); one that cannot be proved is its owner's to give up by hand
   * (`cardGiveUp`). Anything else, or no answer, ends nothing. */
  function cardChangeWrittenPrune(card) {
    var marked = [];
    cardStore(CARD_OWED).forEach(function (r) {
      if (!r || r.card !== card.key || !Array.isArray(r.blind)) return;
      r.blind.forEach(function (b) { if (b && b.written && b.noProof) marked.push({ row: r, b: b }); });
    });
    if (!marked.length) return Promise.resolve(0);
    var at = canonicalMint((marked[0].row.mint) || (card.record && card.record.mint) || '');
    if (!at) return Promise.resolve(0);
    var asked = [];
    marked.forEach(function (m) {
      try { asked.push({ m: m, p: { id: m.b.id, amount: satsOf(m.b.amount), secret: cardSecretOf(card, String(m.b.written), Number(m.b.writtenDate) || 0) } }); } catch (e) {}
    });
    if (!asked.length) return Promise.resolve(0);
    return cardStatesAt(at, asked.map(function (x) { return x.p; }), 'card:' + card.key.slice(-16), 30000, 'the mint\u2019s word on change written to a card').then(function (states) {
      var ended = 0;
      asked.forEach(function (x, i) {
        var st = states[i];
        if (st === 'UNSPENT') { cardChangeMark(x.m.row.id, x.m.b.B_, null); ended += 1; }
      });
      if (ended) console.log('[foxy] card: change it was said to have taken was never on it; it is written again at its next tap');
      return 0;
    });
  }

  function cardOwedPruneTokens(card) {
    var rows = cardStore(CARD_OWED).filter(function (r) { return cardOwedDoubted(r) && r.card === card.key; });
    if (!rows.length) return Promise.resolve(0);
    var home = (card.record && card.record.mint) ? canonicalMint(card.record.mint) : '';
    var gone = 0;
    return rows.reduce(function (chain, row) {
      return chain.then(function () {
        var tok = null;
        try { tok = FoxyWallet.tokenInfo(row.token); } catch (e) { tok = null; }
        if (!tok || !Array.isArray(tok.proofs) || !tok.proofs.length) return null;
        var at = canonicalMint(row.mint || tok.mint || home || '');
        if (!at) return null;
        return cardStatesAt(at, tok.proofs, 'card:' + card.key.slice(-16), 30000, 'the mint\u2019s word on ecash owed to a card')
          .then(function (states) {
            var isSpent = states.map(function (st) { return st === 'SPENT'; });
            cardOwedAsked[row.id] = Date.now();
            cardOwedAskedAs[row.id] = cardPrintOf(card);
            var spent = isSpent.every(Boolean);
            if (!spent) {
              // some of it spent (a write cut short, the card paid with what went on): the row keeps the rest, and the rest alone goes on
              var keep = tok.proofs.filter(function (pr, i) { return !isSpent[i]; });
              if (keep.length === tok.proofs.length) return;
              var u = unitOf(tok.unit) || cardRowUnit(row);
              var less = Object.assign({}, row, { token: encodeToken(tok.mint || at, keep, u) }, cardFig(u, sumProofs(keep)));
              mustSave(CARD_OWED, cardStore(CARD_OWED).map(function (r) { return (r && r.id === row.id) ? less : r; }));
              console.log('[foxy] card: ' + cardSaid(sumProofs(tok.proofs) - sumProofs(keep), u) + ' of what was owed to a card had been on it and spent already; the rest is still owed');
              return;
            }
            mustSave(CARD_OWED, cardStore(CARD_OWED).filter(function (r) { return !(r && r.id === row.id); }));
            try { FoxyWallet.tag(row.id, { carded: Date.now() }); } catch (x) {}
            gone += 1;
            console.log('[foxy] card: ecash found for a card had been on it and spent already; struck off');
          }, function () {});
      });
    }, Promise.resolve()).then(function () { return gone; });
  }

  /* The record a card is given (SET_CARD): its unit, the key that may take
   * its pieces back or none, the key its time is signed by, and its mint's
   * address as text. Throws where the address is one a card cannot hold.
   * The 65 bytes where a card of 1.14 and before kept its time key are zeros: a card reads none.
   * `unit`: 'sat' (or none) or 'usd', the one byte the record starts with (`cardUnitByte`);
   * a card moved keeps the one it has. */
  function cardRecordHex(refundKey, mint, design, unit) {
    var at = String(mint || '');
    if (!at || at.length > CARD_MINT_MAX || /[^\x20-\x7e]/.test(at)) throw cardError('bad-mint', 'This mint\u2019s address is too long for a card.');
    var key = new Array(131).join('0');
    var hex = '';
    for (var i = 0; i < at.length; i++) hex += cardByte(at.charCodeAt(i));
    // the design after the mint, only for a card whose software takes it (`cardCanDesign`): a code of three characters
    var code = String(design || '').toUpperCase();
    var tail = '';
    if (/^[A-Z0-9]{3}$/.test(code)) for (var k = 0; k < 3; k++) tail += cardByte(code.charCodeAt(k));
    return cardUnitByte(unit) + (refundKey || new Array(67).join('0')) + key + cardByte(at.length) + hex + tail;
  }

  /* A card on its way to another mint, told so.
   *
   * Money moved for a card is filed as owed to it at the mint it was moved
   * to (`cardPrepare`, `moving`). When that card is next written, at that
   * mint, its record is changed first. Only an empty card: the card itself
   * refuses to change mints under unspent pieces, and it is not asked to. So
   * a card never holds ecash of a mint it does not name, and a move cut short
   * before its second tap is finished by any later one. The record is the
   * owner's to change, with the owner's proof and no PIN, and  Answers whether it changed.
   *
   * A row owed to the card can ask one more thing of its record, written in the same SET_CARD: `toUnit`, a TRANSFER to a mint that
   * issues no dollars, of a dollar card (`cardTransfer`): the money became bitcoin on its way, and the card holds bitcoin at its new
   * mint. A row with none keeps the unit the card has, and a dollar card is moved only to a mint that issues dollars, as before. */
  function cardRepointFor(t, card) {
    var w = wallet;
    if (!w || !card || !card.record) return Promise.resolve(false);
    var here = mintOf(w);
    var mine = cardStore(CARD_OWED).filter(function (r) {
      if (!r || r.card !== card.key || r.stuck) return false;
      return !!(r.repoint && r.mint && canonicalMint(r.mint) === here);
    });
    if (!mine.length) return Promise.resolve(false);
    var moving = canonicalMint(card.record.mint) !== here;
    var unit = (card.record.unit === 'usd') ? 'usd' : 'sat';
    var toUnit = unit;
    mine.forEach(function (r) { if (r.repoint && (r.toUnit === 'sat' || r.toUnit === 'usd')) toUnit = r.toUnit; });
    var refund = card.record.refundKey || '';
    // (a row that moves nothing: nothing to change)
    if (!moving && toUnit === unit) return Promise.resolve(false);
    if (card.pieces.length) {
      return Promise.reject(cardError('in-use', 'This card still holds money at ' + hostOf(card.record.mint) + '. Take that off it first.'));
    }
    /* Used places not freed in this tap (the mint has not said all their pieces are spent, `cardFreeSpent`): their pieces were made
     * under the record the card has, and at its mint, which is where they are asked about. The record waits for them, and what is owed
     * under the new one stays owed until a later tap. */
    if ((Number(card.info && card.info.spent) || 0) > 0 && !card.spentCleared) {
      console.log('[foxy] card: its record is not changed while its used places are not freed');
      return Promise.resolve(false);
    }
    // a dollar card goes only to a mint that issues dollars, and keeps its unit, unless its money became bitcoin on the way
    if (toUnit === 'usd' && unitsOf(here, w).indexOf('usd') < 0) {
      return Promise.reject(cardError('no-dollars-here', hostOf(here) + ' does not issue dollars. RESET this card and set it up again to hold bitcoin there.'));
    }
    var record;
    try { record = cardRecordHex(refund, here, cardCanDesign(card) ? card.record.design : '', toUnit); } catch (e) { return Promise.reject(e); }
    return cardOwned(t, card.key, 'set-card', record).then(function (data) {
      return t.want(cardCommand(CARD_INS.setCard, 0, data), moving ? 'its new mint' : 'its currency');
    }).then(function () {
      if (moving) console.log('[foxy] card: moved from ' + hostOf(card.record.mint) + ' to ' + hostOf(here) + (toUnit !== unit ? ', now in ' + balanceWord(toUnit) : ''));
      // as the card now has it: what is written next is checked against this
      card.record.mint = here;
      card.record.unit = toUnit;
      card.record.refundKey = refund;
      var files = cardsOnFile();
      if (files[card.key] && (files[card.key].unit !== toUnit || files[card.key].mint !== here)) {
        files[card.key] = Object.assign({}, files[card.key], { mint: here, unit: toUnit });
        try { mustSave(CARDS, files); } catch (e2) { console.warn('[foxy] card: its row here could not be brought up to date with its record'); }
      }
      return true;
    });
  }

  /* A card as it will be once it is empty, with `record` laid over its record: for the pieces made for it before the write that
   * puts them on (a TRANSFER's at its new mint). Nothing of what it holds is kept: the cut and the date are a
   * fresh card's. */
  function cardEmptyCopy(card, record) {
    var whole = card.whole || card;
    var copy = Object.assign({}, whole, {
      record: Object.assign({}, whole.record, record || {}),
      pieces: [], slots: (whole.slots || []).map(function (x) { return Object.assign({}, x, { state: x.state === 'unspent' ? 'empty' : x.state }); }),
      balance: 0, above: 0,
    });
    delete copy.units;
    delete copy.whole;
    delete copy.viewUnit;
    if (copy.info) copy.info = Object.assign({}, copy.info, { unspent: 0 });
    return copy;
  }

  /* Whether this mint's ecash can go on a card at all, asked before any is
   * made: the keyset new pieces will be of must have a short form that leads
   * back to it and to no other. An error, or null. */
  function cardMintMisfit(w) {
    var id = String((w && w.keysetId) || '').toLowerCase();
    if (!id) return null;                     // not known yet: the pieces themselves are checked
    var short = cardShortId(id);
    if (!short) return cardError('misfit', 'This mint\u2019s keys are a kind the card cannot hold yet.');
    if (cardFullId(w, short) !== id) {
      return cardError('misfit', 'Two of this mint\u2019s sets of keys would read the same on a card, so none of their ecash is put on one.');
    }
    return null;
  }

  /* Which of a card's pieces can pay, at this mint, now: of a keyset this
   * mint has, and not too near its date. Near is ten minutes for the card's
   * owner, a day for a phone with a route, and a week for one with none
   * (`offline`), which keeps what the card signs until it can reach the mint.
   * `now` is in seconds, this phone's clock where it is not given; with no
   * route it is `cardOfflineNow`. */
  function cardUsable(card, w, own, now, offline) {
    if (!(Number(now) > 0)) now = Math.floor(Date.now() / 1000);
    var margin = own ? cardOwnMargin() : (offline ? cardDateMargin() : cardOnlineMargin());
    var out = /** @type {{ pieces: any[], stale: number, foreign: number }} */ ({ pieces: [], stale: 0, foreign: 0 });
    var cu = (card.record && card.record.unit) || 'sat';
    var at = mintOf(w), sets = keysetsOf(at, w);
    // (a card of 1.23 that holds both units: a piece's keyset is looked for among the mint's keysets of the unit its table names, `x.unit`)
    var both = cardBoth(card.whole || card);
    card.pieces.forEach(function (x) {
      var id = cardFullId(w, x.keyset, both ? (x.unit || 'none') : undefined);
      if (!id) { out.foreign += x.amount; return; }
      /* Of the card's own unit only, as an unknown keyset is not: a piece of the other unit on a card is a card that was
       * written wrong, and it never pays (a dollar card's pieces are dollars, and a bitcoin card's are not). */
      var ku = keysetUnit(at, id, w, sets);
      if (cu === 'sat' ? (ku && ku !== 'sat') : ku !== cu) { out.foreign += x.amount; return; }
      if (x.date && x.date < now + margin) { out.stale += x.amount; return; }
      /* Read briefly, it has no nonce and no C yet: it is chosen by what it is
       * worth, under a name that is its place and nothing else, and made
       * whole before it is signed for (`cardFill`). */
      /* And one whose date's keys this phone does not know yet (2.3, a card that is not this phone's) the same way, by its place, and
       * given its secret once the card has said them (`cardFill`, `cardKeysFor`). */
      var proof = /** @type {any} */ (null);
      if (x.bare) proof = { id: id, amount: x.amount, C: '', secret: 'place ' + x.i, bare: true };
      else {
        try { proof = cardProofOf(x, card, id); } catch (e) {
          if (!(e && e.card === 'keys-unknown')) throw e;
          proof = { id: id, amount: x.amount, C: x.C, secret: 'place ' + x.i, keyless: true, nonce: x.nonce };
        }
      }
      proof.slot = x.i;
      proof.date = x.date;
      out.pieces.push(proof);
    });
    return out;
  }

  /* The time a phone with no route holds a card's dates to, in seconds: the
   * latest it has evidence for. Its own clock; the newest block header it has
   * kept (whose time may run up to two hours ahead, which only makes this
   * stricter); the card's own clock, from the headers it has been shown (a card
   * that says a later time only gets itself refused); when this phone last had
   * the mint's keys; and the newest card payment it has kept. A clock set back
   * cannot pass a piece this phone has seen evidence is near its date; one set
   * forward only refuses more. Which source was used is said in the log when it
   * is not the phone's own clock (`quiet`: not again, for a tap that has said). */
  function cardOfflineNow(card, quiet) {
    var best = Math.floor(Date.now() / 1000), from = 'phone';
    var seen = function (t, name) { t = Math.floor(Number(t) || 0); if (t > best) { best = t; from = name; } };
    try { var h = headerKept(); if (h) seen(h.time, 'header'); } catch (e) {}
    try { if (card && card.info && card.info.headers) seen(card.info.now, 'card'); } catch (e1) {}
    try { seen((mintCacheFor(mintUrl) || {}).at, 'mint keys'); } catch (e2) {}
    try { cardKeptAll().forEach(function (r) { if (r) seen((Number(r.at) || 0) / 1000, 'a kept payment'); }); } catch (e3) {}
    if (from !== 'phone' && !quiet) console.log('[foxy] card: offline, its dates are held to the time from ' + from + ', ' + (best - Math.floor(Date.now() / 1000)) + ' s past this phone’s clock');
    return best;
  }

  /* Whether this phone is the one that may take this card back: the refund
   * key the card names is the one on file here for it. */
  function cardMine(card) {
    var row = cardsOnFile()[card.key];
    return !!(row && row.refundKey && card.record && row.refundKey === card.record.refundKey);
  }

  /* ---- a card of one unit: bitcoin, or dollars ----------------------------------
   *
   * A card holds one kind of money, chosen when it is set up: bitcoin (sats) or the
   * mint's dollars (usd ecash, in cents). The card itself keeps the unit in its record
   * and never reads it: its limits and its waits are plain numbers, in whatever the
   * card holds. Everything that moves a dollar card's money does it with the dollar
   * wallet, so the dollar keyset, its fee and its counters, and every figure written
   * down for it is in cents under the names a row of another unit uses (08c-units.js:
   * `amount`, never `sats`). A bitcoin card is moved with the sat wallet itself, the
   * same object as ever, so nothing about it changes. */

  /* The unit byte of a card's record: 00 for bitcoin (and for none said), 01 for dollars. Any other is refused. */
  function cardUnitByte(unit) {
    var u = (unit === undefined || unit === null || unit === '') ? 'sat' : unitOf(unit);
    if (u === 'sat') return '00';
    if (u === 'usd') return '01';
    throw cardError('bad-unit', 'A card holds bitcoin or dollars.');
  }

  /* The unit a card row, an owed row or a kept record is in: its own word, else its token's, else (the card's own change, which
   * has no token) its keyset's; sats for a row from before rows said. */
  /* A unit a row names that this phone does not know is answered as it is named, not as sats: a row of it then matches no
   * card and no pile (it stays where it is), and its figure is read from `amount`, never from a `sats` it does not have. */
  function cardRowUnit(row) {
    if (!row) return 'sat';
    var named = function (u) { return unitOf(u) || String(u).trim().toLowerCase() || 'sat'; };
    if (row.unit) return named(row.unit);
    if (row.token) {
      try { var info = FoxyWallet.tokenInfo(row.token); if (info && info.unit) return named(info.unit); } catch (e) {}
    }
    if (Array.isArray(row.blind) && row.blind[0] && row.blind[0].id) {
      var ku = keysetUnit(row.mint || mintUrl, row.blind[0].id);
      if (ku) return ku;
    }
    return 'sat';
  }

  /* The figure of a card row in its own unit: `sats` on a sat row, `amount` on any other. */
  function cardRowAmt(row) {
    if (!row) return 0;
    var n = cardRowUnit(row) === 'sat' ? satsOf(row.sats) : satsOf(row.amount);
    return isFinite(n) && n > 0 ? Math.round(n) : 0;
  }

  /* A row's figure, written in its unit's names: { unit: 'sat', sats } for bitcoin, { unit, amount, sats: 0 } for any other.
   * No cents ever sit under a field named sats. */
  /* The unit a figure is given in: sats where none is named, as every caller before units; a unit named that this phone cannot
   * read is kept as it is named, never taken for sats (its figure is then `amount`, with no sats). */
  function cardFigUnit(unit) {
    if (unit === undefined || unit === null || unit === '') return 'sat';
    return unitOf(unit) || String(unit).trim().toLowerCase() || 'sat';
  }

  function cardFig(unit, n) {
    var u = cardFigUnit(unit);
    var v = Math.max(0, Math.round(Number(n) || 0));
    return u === 'sat' ? { unit: 'sat', sats: v } : { unit: u, amount: v, sats: 0 };
  }

  /* A figure as a result says it: `amount` in `unit`, and `sats` the same for bitcoin and 0 for any other. */
  function cardGot(unit, n) {
    var u = cardFigUnit(unit);
    var v = Math.max(0, Math.round(Number(n) || 0));
    return { unit: u, amount: v, sats: u === 'sat' ? v : 0 };
  }

  /* What a send made (`sendToken`), in its own unit: a dollar send says `amount` and 0 sats. */
  function cardMade(made) {
    if (!made) return 0;
    return Math.round(Number(made.unit && made.unit !== 'sat' ? made.amount : made.sats) || 0);
  }

  /* A figure said in a card's words: as the sat words always were ("2000 sats"), and dollars as dollars. */
  function cardSaid(n, unit) {
    var u = unitOf(unit) || 'sat';
    return u === 'sat' ? Math.round(Number(n) || 0) + ' sats' : moneyWords(n, u);
  }

  /* The names of an entry's figures in a unit other than sats (08c-units.js, `unitRow`). */
  var CARD_FIG_NAMES = /** @type {Object<string, string>} */ ({ sats: 'amount', feeSats: 'feeAmount', grossSats: 'grossAmount', changeSats: 'changeAmount', dustSats: 'dustAmount' });

  /* An entry amended from card code, its figures in the entry's own unit: as written for a sat entry, and under the names of a
   * row of another unit for a dollar one (`sats` is `amount`, `grossSats` is `grossAmount`, and so on, with `sats` 0). The unit
   * is the entry's own where it is written down already, and `unit` (the row's) where it is not. */
  function cardAmend(hash, fields, unit) {
    var u = unitOf(unit) || 'sat';
    try {
      var e = (load(K.log, []) || []).filter(function (x) { return x && x.hash === hash; })[0];
      if (e) u = recordUnit(e);
    } catch (x0) {}
    if (u === 'sat') return amendTx(hash, fields);
    var out = /** @type {any} */ ({});
    Object.keys(fields || {}).forEach(function (k) {
      if (CARD_FIG_NAMES[k]) out[CARD_FIG_NAMES[k]] = fields[k]; else out[k] = fields[k];
    });
    out.unit = u;
    out.sats = 0;
    if ('feeAmount' in out) out.feeSats = 0;
    return amendTx(hash, out);
  }

  /* One of an entry's figures by its sat name, read in the entry's own unit (`changeSats` is `changeAmount` on a dollar entry). */
  function cardEntryFig(e, name) {
    if (!e) return 0;
    var n = recordUnit(e) === 'sat' ? Number(e[name]) : Number(e[CARD_FIG_NAMES[name] || name]);
    return isFinite(n) ? n : 0;
  }

  /* The wallet a card's money is moved with: the sat wallet as it is today for a bitcoin card (the same object, so nothing
   * about a bitcoin card changes), and for a dollar card the dollar wallet on the same circuit (`unitWalletOn`), or, with no
   * route (`offline`), built from what this phone already knows of the mint and asking it nothing (`unitWalletLocal`). */
  function cardWalletFor(unit, w0, offline) {
    var u = unitOf(unit) || 'sat';
    if (u === 'sat') return Promise.resolve(w0);
    return offline ? unitWalletLocal(u) : unitWalletOn(w0, u);
  }

  /* The same, at once, for sums only (no swap): the cut, the fee, the biggest piece. The dollar wallet where it is built, and
   * otherwise one that answers for the dollar keyset by its id (`feeWalletFor`). Null where the unit's keyset is not known. */
  function cardWalletNow(unit) {
    var u = unitOf(unit) || 'sat';
    if (u === 'sat') { try { return needLocal(); } catch (e) { return null; } }
    try { return unitWalletNow(u) || feeWalletFor(u, needLocal()); } catch (e2) { return null; }
  }

  /* A card asked for a payment in a unit it does not hold. A dollar card asked for sats at a mint that issues both is not
   * refused outright: the phone being paid can work out the cents at its own price, or ask the mint, and the holder agrees by
   * tapping again (`other-unit`, with what the screen needs to say the figure). A bitcoin card asked for dollars is refused:
   * the phone being paid has its own way to take bitcoin for a dollar receive (a sats ask). Said before any PIN, BEGIN or
   * signature. */
  function cardWrongUnit(cardUnit, askUnit, card) {
    if (cardUnit === 'usd' && askUnit === 'sat') {
      return cardError('other-unit', 'This card holds dollars here, not bitcoin.',
        { unit: 'usd', asked: 'sat', cardUnit: 'usd', askUnit: 'sat', balance: card ? card.balance : 0,
          mint: card && card.record ? canonicalMint(card.record.mint) : '', pinSet: !!(card && card.info && card.info.pinSet),
          noPinLeft: (card && card.noPin) ? card.noPin.left : 0, key: card ? card.key : '',
          // (a card of 1.23 that holds bitcoin too, too little of it for this: what it holds, for the till to say why the dollars are asked)
          satsToo: (card && (card.whole || card).units) ? ((card.whole || card).units.sat.balance || 0) : 0 });
    }
    if (cardUnit === 'sat' && askUnit === 'usd') {
      return cardError('wrong-unit', 'This card holds bitcoin here, not dollars.', { cardUnit: 'sat', askUnit: 'usd' });
    }
    return cardError('wrong-unit', 'This card holds ' + balanceWord(cardUnit) + ', not ' + balanceWord(askUnit) + '.',
                     { cardUnit: cardUnit, askUnit: askUnit });
  }

  /* Why this card cannot be used here at all, as an error, or null.
   *
   * `ask`: the unit a payment is asked in, where there is one. `w` is the wallet the card's money is to be moved with; `before`
   * says it is not that wallet yet (the sat wallet, asked before the card's unit is known), and the last check is left out: a
   * wallet of another unit than the card's is never handed its pieces. The card's mint is said before its unit, so a dollar
   * card at another mint is told it is at another mint. */
  function cardUnusable(card, w, ask, before) {
    if (card.info.pin === 'blocked') return cardRefused('6983');
    // a card of software 1.16 may have no PIN and still be set up (`info.setUp`); before it, no PIN is a card with nothing on it
    if (!card.info.setUp) return cardError('empty', 'There is no money on this card.');
    var cu = card.record.unit;
    if (cu !== 'sat' && cu !== 'usd') return cardError('not-a-card', 'That card holds something other than bitcoin or dollars.');
    var here = mintOf(w);
    if (canonicalMint(card.record.mint) !== here) {
      /* With what a till needs to have the card pay it from there (26f-flashcard.js, `fcXmBegin`): the card's unit, its key, what it
       * holds, and whether it will want its PIN. Said before any PIN, BEGIN or signature, as ever. */
      var otherMint = cardError('other-mint', 'This card\u2019s money is at ' + hostOf(card.record.mint) + '. This phone is at ' + hostOf(here) + '.',
                       { mint: canonicalMint(card.record.mint), cardUnit: cu === 'usd' ? 'usd' : 'sat', key: card.key || '', balance: card.balance || 0,
                         pinSet: !!(card.info && card.info.pinSet), noPinLeft: (card.noPin && card.noPin.left) || 0 });
      /* (a card of 1.23: what it holds in each currency, for its holder to be asked which pays from there, as at its own mint) */
      if (card.units && !card.viewUnit) otherMint.units = { usd: card.units.usd.balance, sat: card.units.sat.balance };
      // and the card as read, in memory only, for what its mint will charge on the pieces it would pay with (`cardCrossQuote`)
      try { Object.defineProperty(otherMint, 'cardRead', { value: card, enumerable: false }); } catch (eR) {}
      return otherMint;
    }
    if (cu === 'usd' && unitsOf(here, w).indexOf('usd') < 0) {
      return cardError('no-dollars-here', hostOf(here) + ' does not issue dollars now, so this card cannot be used here.', { cardUnit: 'usd' });
    }
    if (ask && unitOf(ask) !== cu) return cardWrongUnit(cu, unitOf(ask), card);
    // a bug guard: never a card's pieces to a wallet of another unit, which would set out a swap the mint refuses after the card has signed
    if (!before && recordUnit(w) !== cu) {
      return cardError('wrong-unit', 'This card holds ' + balanceWord(cu) + ', so it is paid with the ' + balanceWord(cu) + ' wallet.', { cardUnit: cu });
    }
    return null;
  }

  /* The pieces to take from a card for `want`: the fewest that cover it, over-
   * paying, so a tap signs one or two pieces and stays under three seconds. The
   * card signs most of a second a piece, so the lever that keeps a payment fast
   * is signing few: one piece larger than the price where the card holds one, or
   * the fewest that together cover it (`coverPieces`). The difference comes back
   * as change, made by the receiver and written onto the card at a second tap
   * (the SEND then RECEIVE of a card payment); where the fewest-covering set is
   * itself exact, no change is owed. Exactness is not chased at the cost of more
   * signatures: a six-piece exact set is slower than one piece and its change.
   *
   * Of the sets that small, the one taken is the least-overpaying that leaves
   * the card's drawer with no gap, counting the change as it will be cut
   * (`cardFewPick`, `cardWholeAfter`): a card that paid online with its middle
   * pieces was left unable to pay most prices exactly, and exactly is the only
   * way a till with no route can be paid.
   *
   * A card's day is charged the whole worth of each piece it signs, and not
   * the price, and change written back gives it nothing back. So the pieces
   * never come to more than `cap`, what is left of today's limit (null where
   * there is none to keep to: no limit, or the holder's own phone, which lifts
   * it to take money off). Where the fewest-covering set is over the cap, the
   * pieces that fit under it are searched for. Null when nothing fits. */
  /* The budget a tap has: a card signs about CARD_SIGN_SECONDS a piece, a read
   * is about CARD_READ_SECONDS, and a tap should stay under three seconds, so a
   * payment signs at most this many pieces. Two, on these timings. */
  var CARD_SIGN_SECONDS = 0.74;
  var CARD_READ_SECONDS = 1.2;
  function cardSignBudget() {
    return Math.max(1, Math.floor((3 - CARD_READ_SECONDS) / CARD_SIGN_SECONDS));
  }

  /* The least-overpaying set of no more than `most` pieces that covers `want`
   * and the receiver's fee on it, or null when no set that small does. Within
   * the time budget (`most` keeps the tap under three seconds) it over-pays as
   * little as it can, so that a 743 from 512 and 256 is two pieces and twenty-
   * five over, not one piece of 2048 and thirteen hundred over. Fewer pieces
   * breaks a tie. The card holds few pieces, so one- and two-piece sets are
   * searched in full. */
  /* `whole(picked, total, fee)`, where given, says whether the card would be
   * left with no gap in its drawer (`cardWholeAfter`): the least-overpaying set
   * that leaves none is taken before one that over-pays less and leaves one.
   * A 3,000 paid with the last 2048 and 1024 leaves a card of large pieces and
   * small change that can pay nothing in between exactly, which is every price
   * a till with no route can take; paid with a 4096, the change is cut to fill
   * the drawer and it can still pay anything. Where no set leaves it whole,
   * the least-overpaying set stands. */
  function cardFewPick(w, pool, want, most, whole, upper) {
    var list = (pool || []).filter(function (p) { return p && p.secret && satsOf(p.amount) > 0; });
    if (!list.length || !(want > 0)) return null;
    var up = list.slice().sort(function (a, b) { return satsOf(a.amount) - satsOf(b.amount); });
    /** @type {{ picked: any[], total: number, fee: number }[]} */
    var covering = [];
    var consider = function (picked) {
      var total = 0;
      picked.forEach(function (p) { total += satsOf(p.amount); });
      var fee = swapFeeFor(w, picked);
      if (!isFinite(fee) || total < want + fee) return;
      // `upper`: the most a set may come to (what the day and the tap leave), where there is one
      if (upper !== null && upper !== undefined && total > upper) return;
      covering.push({ picked: picked, total: total, fee: fee });
    };
    for (var i = 0; i < up.length; i++) consider([up[i]]);
    if (most >= 2) {
      for (var a = 0; a < up.length; a++) {
        for (var b = a + 1; b < up.length; b++) consider([up[a], up[b]]);
      }
    }
    if (!covering.length) return null;
    // least over-paid first, fewer pieces breaking a tie
    covering.sort(function (x, y) { return (x.total - y.total) || (x.picked.length - y.picked.length); });
    var found = covering[0];
    if (typeof whole === 'function') {
      // sets of the same worth and size leave the same card: one of each is asked about
      var asked = {};
      for (var k = 0; k < covering.length; k++) {
        var c = covering[k];
        var name = c.picked.map(function (p) { return satsOf(p.amount); }).sort().join('+');
        if (asked[name]) continue;
        asked[name] = true;
        if (whole(c.picked, c.total, c.fee)) { found = c; break; }
      }
    }
    // signed largest first, as every other pick here is
    return found.picked.slice().sort(function (x, y) { return satsOf(y.amount) - satsOf(x.amount); });
  }

  /* A question for `cardFewPick`: would this card have no gap in its drawer
   * after paying `want` with a set of its pieces? What it would hold is what
   * it holds now (`card` as read, and what this phone owes it; or `pool`, where
   * there is no card to ask), less the set, and the change the till would make
   * (`changeFor`), cut as the till cuts it (`cardChangeFor`). */
  function cardWholeAfter(w, card, pool, want) {
    var top = cardMaxPiece(w);
    var base = card ? cardHeldAmounts(card, null)
      : (pool || []).map(function (p) { return satsOf(p && p.amount); }).filter(function (a) { return a > 0; });
    return function (picked, total, fee) {
      var rest = base.slice();
      picked.forEach(function (p) {
        var at = rest.indexOf(satsOf(p.amount));
        if (at >= 0) rest.splice(at, 1);
      });
      var back = changeFor(w, total - fee - want);
      var room = card ? cardRoomFor(card, picked) : CARD_LOAD_PIECES;
      // (as `cardChangeCut` will cut it: one rule)
      var after = back > 0 ? rest.concat(cardChangeFor(back, room, top, rest, cardIsDeep(card), cardDepthFor(card), true,
                                                       card ? cardFillPlan(w, card, rest.reduce(function (a, b) { return a + b; }, 0) + back) : null)) : rest;
      var sum = 0;
      after.forEach(function (a) { sum += a; });
      return cardReach(after) === sum;
    };
  }

  /* The fewest pieces that cover `want` and the fee on them, and of those
   * the set that over-pays least, within `bound`. How few is found the way a
   * cashier would, largest first; which of that many is searched, by size,
   * largest first, with a budget of steps (a card's pieces are powers of two,
   * a few of each, so the search is small), and where the budget runs out
   * the cashier's set stands. Null when nothing covers it. `whole`, where
   * given, is asked of a set as `cardFewPick` asks it: of that many pieces,
   * the least-overpaying set that leaves the card's drawer with no gap. */
  function cardFewestCover(w, pool, want, bound, whole) {
    var list = (pool || []).filter(function (p) { return p && p.secret && satsOf(p.amount) > 0; })
      .sort(function (a, b) { return satsOf(b.amount) - satsOf(a.amount); });
    if (!list.length || !(want > 0)) return null;
    var feeOf = function (set) { var f = swapFeeFor(w, set); return (isFinite(f) && f > 0) ? f : 0; };
    var covers = function (set, total) { return total >= want + feeOf(set) && (bound === null || total <= bound); };
    // how few: the largest first, until they cover it
    var k = 0, run = 0;
    while (k < list.length) {
      run += satsOf(list[k].amount);
      k += 1;
      if (run >= want + feeOf(list.slice(0, k))) break;
    }
    if (run < want + feeOf(list.slice(0, k))) return null;
    // which k: by size, largest first, least total kept
    var bySize = {};
    list.forEach(function (p) { var a = satsOf(p.amount); (bySize[a] = bySize[a] || []).push(p); });
    var sizes = Object.keys(bySize).map(Number).sort(function (a, b) { return b - a; });
    var best = covers(list.slice(0, k), run) ? { set: list.slice(0, k), total: run } : null;
    var steps = 0;
    var walk = function (i, left, total, chosen) {
      if (++steps > 50000) return;
      if (best && total >= best.total) return;
      if (left === 0) {
        if (covers(chosen, total)) best = { set: chosen.slice(), total: total };
        return;
      }
      if (i >= sizes.length) return;
      // the most the rest can come to with `left` more pieces: short of the price, nothing below covers it
      var most = total, room = left;
      for (var j = i; j < sizes.length && room > 0; j++) {
        var take = Math.min(room, bySize[sizes[j]].length);
        most += take * sizes[j];
        room -= take;
      }
      if (room > 0 || most < want) return;
      var size = sizes[i], have = bySize[size];
      for (var n = Math.min(left, have.length); n >= 0; n--) {
        walk(i + 1, left - n, total + n * size, chosen.concat(have.slice(0, n)));
      }
    };
    walk(0, k, 0, []);
    if (!best || typeof whole !== 'function') return best ? best.set : null;
    /* That many pieces, and the card left with no gap (`cardWholeAfter`): the
     * least-overpaying set of them that leaves none, looked for the same way,
     * with a budget of sets asked about. The least-overpaying of all stands
     * where it leaves none itself, or nothing that few does. */
    var least = /** @type {{ set: any[], total: number }} */ (best);
    if (whole(least.set, least.total, feeOf(least.set))) return least.set;
    /** @type {{ set: any[], total: number } | null} */
    var kept = null;
    var asked = 0;
    steps = 0;
    var look = function (i, left, total, chosen) {
      if (++steps > 50000 || asked > 300) return;
      if (kept && total >= kept.total) return;
      if (left === 0) {
        if (!covers(chosen, total)) return;
        asked += 1;
        if (whole(chosen, total, feeOf(chosen))) kept = { set: chosen.slice(), total: total };
        return;
      }
      if (i >= sizes.length) return;
      var most = total, room = left;
      for (var j = i; j < sizes.length && room > 0; j++) {
        var take = Math.min(room, bySize[sizes[j]].length);
        most += take * sizes[j];
        room -= take;
      }
      if (room > 0 || most < want) return;
      var size = sizes[i], have = bySize[size];
      // fewer of the largest first here: the sets that over-pay least are asked about first
      for (var n = 0; n <= Math.min(left, have.length); n++) {
        look(i + 1, left - n, total + n * size, chosen.concat(have.slice(0, n)));
      }
    };
    look(0, k, 0, []);
    var keeps = /** @type {{ set: any[], total: number } | null} */ (kept);
    return keeps ? keeps.set : least.set;
  }

  /* `card`: the card as read, where there is one, for what a set would leave
   * it holding. Under a day's limit (`cap`) the least-overpaying set stands:
   * the day is charged the whole worth of what is signed, and a larger piece
   * taken to keep the drawer whole would use up the day. */
  /* `tapCap`: what is left of this tap, on a card with a limit on one. No set
   * comes to more than it, or than `cap`; but unlike the day it is not used up
   * for later by a larger piece, so the drawer is still kept whole under it. */
  function cardPick(w, have, want, cap, card, tapCap) {
    var bound = (cap === null || cap === undefined) ? null : Math.max(0, Number(cap) || 0);
    var one = (tapCap === null || tapCap === undefined) ? null : Math.max(0, Number(tapCap) || 0);
    var upper = bound === null ? one : (one === null ? bound : Math.min(bound, one));
    var within = upper === null ? have : (have || []).filter(function (p) { return satsOf(p.amount) <= /** @type {number} */ (upper); });
    // the fewest signatures that cover the price (one or two pieces), over-paying; change comes back
    var whole = bound === null ? cardWholeAfter(w, card || null, have, want) : null;
    var few = cardFewPick(w, within, want, cardSignBudget(), whole, upper);
    if (few) return few;
    /* No two pieces cover it: still the fewest that do, since every piece is
     * most of a second of holding the card; then the least-overpay set of any
     * size, an exact set, and what fits under the cap. */
    var fewest = cardFewestCover(w, within, want, upper, whole);
    var cover = coverPieces(w, within, want);
    var covered = (cover && (upper === null || cover.total <= upper)) ? cover.picked : null;
    if (fewest && (!covered || fewest.length < covered.length)) return fewest;
    if (covered) return covered;
    var exact = cardExactPick(w, within, want, upper);
    if (exact) return exact;
    return upper === null ? null : cardPickUnder(w, within, want, upper);
  }

  /* The fewest pieces that come to exactly `want` and the receiver's fee on
   * them, or null when no set does.
   *
   * The fee depends on how many pieces there are, so each fee it could be is
   * tried in turn: a set is the answer for a fee of F when it sums to want + F
   * and the mint would charge exactly F for it. The search takes pieces of one
   * size together, largest first, and gives up after a fixed number of steps
   * for each fee (a card holds 128 pieces at most, in a few sizes, and the
   * first set it comes to is the one a cashier would make, which is the
   * fewest). A fee less than the mint charges for one piece is no set's, and
   * is not searched: with a deep drawer that search found nothing, slowly, and
   * left no steps for the fee that was right. No more than `bound` in all,
   * when there is one. */
  /* `budget` (optional, `{ left }`): steps shared with other searches of one payment, so that many asked in a row stay bounded. */
  function cardExactPick(w, pool, want, bound, budget) {
    var list = (pool || []).filter(function (p) { return p && p.secret && satsOf(p.amount) > 0; });
    if (!list.length || !(want > 0)) return null;
    // pieces of one size together, largest size first
    var bySize = {};
    list.forEach(function (p) { var a = satsOf(p.amount); (bySize[a] = bySize[a] || []).push(p); });
    var sizes = Object.keys(bySize).map(Number).sort(function (a, b) { return b - a; });
    var total = sumProofs(list);
    var feeMost = swapFeeFor(w, list);
    if (!isFinite(feeMost) || feeMost < 0) feeMost = 0;
    // what is left in the sizes from i on, to stop where the rest cannot make up the sum
    var left = sizes.map(function (a, i) {
      var n = 0;
      for (var j = i; j < sizes.length; j++) n += sizes[j] * bySize[sizes[j]].length;
      return n;
    });
    // the least a set can be charged: one piece, of whichever keyset charges least
    var feeLeast = Infinity, asked = {};
    list.forEach(function (p) {
      if (asked[p.id]) return;
      asked[p.id] = true;
      var f = swapFeeFor(w, [p]);
      if (isFinite(f) && f >= 0 && f < feeLeast) feeLeast = f;
    });
    if (!isFinite(feeLeast)) feeLeast = 0;
    /* Pieces of one keyset are charged by how many they are and nothing else: then the fee of n pieces is known before any set is
     * (`feeOf[n]`), a fee no count is charged is not searched, a set for a fee is searched only up to the most pieces that are charged
     * it, and once a set is found no larger fee (more pieces) can beat it. A deep drawer at a mint that charges a sat a piece took a
     * quarter of a second without this. */
    var feeOf = list.every(function (p) { return p.id === list[0].id; }) ? [0] : null;
    for (var n = 1; feeOf && n <= list.length; n++) {
      var fn = swapFeeFor(w, list.slice(0, n));
      if (!isFinite(fn) || fn < 0) feeOf = null; else feeOf.push(fn);
    }
    /** @type {?any[]} */
    var best = null;
    var steps = 0;
    for (var fee = Math.min(feeLeast, feeMost); fee <= feeMost; fee++) {
      var target = want + fee;
      if (target > total || (bound !== null && bound !== undefined && target > bound)) break;
      if (budget && budget.left <= 0) break;
      var most = Infinity;
      if (feeOf) {
        var bestSoFar = /** @type {?any[]} */ (best);
        if (bestSoFar && fee > feeOf[bestSoFar.length]) break;
        most = feeOf.lastIndexOf(fee);
        if (most < 1) continue;
      }
      var picked = [];
      steps = 0;
      var walk = function (i, rem) {
        if (steps++ > 30000) return;
        if (budget && budget.left-- <= 0) return;
        if (rem === 0) {
          if (picked.length && (!best || picked.length < best.length) && swapFeeFor(w, picked) === fee) best = picked.slice();
          return;
        }
        if (i >= sizes.length || left[i] < rem) return;
        // more pieces cannot beat a set already found with this many, nor be charged this fee
        if (best && picked.length + 1 >= best.length) return;
        if (picked.length + Math.ceil(rem / sizes[i]) > most) return;
        var a = sizes[i], group = bySize[a];
        for (var c = Math.min(group.length, Math.floor(rem / a)); c >= 0; c--) {
          for (var k = 0; k < c; k++) picked.push(group[k]);
          walk(i + 1, rem - c * a);
          for (var k2 = 0; k2 < c; k2++) picked.pop();
        }
      };
      walk(0, target);
    }
    return best;
  }

  /* The cheapest set of pieces that pays `want` and the receiver's fee and is
   * worth no more than `cap`: a search by size, largest first, that gives up
   * after a fixed number of steps. Of each size it first takes as many as go
   * into what is still to pay (what a cashier would), then one more (which
   * covers it), and only then fewer: with pieces that are powers of two the
   * least there is to pay is among the first two, so a card of 128 pieces in
   * a dozen sizes is answered at once. Fewer pieces breaks a tie. */
  /* `many` (optional): no set of more pieces than that. */
  function cardPickUnder(w, pool, want, cap, many) {
    var piecesMost = Number(many) > 0 ? Math.floor(Number(many)) : Infinity;
    var list = (pool || []).filter(function (p) { return p && p.secret && satsOf(p.amount) > 0; });
    if (!list.length || !(want > 0)) return null;
    var bySize = {};
    list.forEach(function (p) { var a = satsOf(p.amount); (bySize[a] = bySize[a] || []).push(p); });
    var sizes = Object.keys(bySize).map(Number).sort(function (a, b) { return b - a; });
    // what the sizes from i on come to, to stop where the rest cannot reach the price
    var left = sizes.map(function (a, i) {
      var n = 0;
      for (var j = i; j < sizes.length; j++) n += sizes[j] * bySize[sizes[j]].length;
      return n;
    });
    /** @type {?{ picked: any[], sum: number }} */
    var best = null;
    var steps = 0;
    var picked = [];
    var walk = function (i, sum) {
      if (steps++ > 40000 || sum > cap || picked.length > piecesMost) return;
      if (picked.length) {
        var fee = swapFeeFor(w, picked);
        if (isFinite(fee) && sum >= want + fee) {
          // more pieces only add to it
          if (!best || sum < best.sum || (sum === best.sum && picked.length < best.picked.length)) best = { picked: picked.slice(), sum: sum };
          return;
        }
      }
      if (i >= sizes.length || (best && sum >= best.sum) || sum + left[i] < want) return;
      var a = sizes[i], group = bySize[a];
      var fit = Math.min(group.length, Math.max(0, Math.floor((want - sum) / a)));
      var order = [fit];
      for (var more = fit + 1; more <= Math.min(group.length, fit + 2); more++) order.push(more);
      for (var fewer = fit - 1; fewer >= 0; fewer--) order.push(fewer);
      order.forEach(function (c) {
        for (var k = 0; k < c; k++) picked.push(group[k]);
        walk(i + 1, sum + c * a);
        for (var k2 = 0; k2 < c; k2++) picked.pop();
      });
    };
    walk(0, 0);
    var found = /** @type {any} */ (best);
    return found ? found.picked : null;
  }

  /* What every signing is done under: the card's PIN, verified first, and for
   * the holder's own phone the limits lifted (`lift`), with `work` done between
   * and the limits put back after, whether it went well or not.
   *
   * A card that signs for each piece (`cardSign`) answers the pieces with
   * their witnesses; if it leaves part-way, the ones it did sign are on the
   * error as `signed`: the card has marked them spent, so they are not to be
   * dropped. A card that signs once for a payment is `cardSignAll`.
   *
   * `lift`: the holder's own phone is taking money off a card that has a daily
   * limit. After the PIN, and before the first piece is asked for, the limit is
   * lifted with the owner's proof; and it is put back at the end, whether the
   * signing went well or not. The old limit is written down first, so a tap that
   * ends between the two is finished by the next one (`cardLook`, `mine`). */
  function cardUnderPin(t, card, pinHex, lift, work) {
    var lifted = false;
    // a card that has the limit on one tap is given both numbers in the one command
    var tapWas = card.info && card.info.tapKnown ? (Number(card.info.tapLimit) || 0) : undefined;
    var dayWas = Number(card.info && card.info.limit) || 0;
    var back = function () {
      if (!lifted) return Promise.resolve();
      return cardLimitTo(t, card.key, card.record.limit, tapWas).then(function () {
        lifted = false;
        cardLiftNote(card.key, 0);
      }, function () { /* the note stays, and the next tap of this phone puts it back */ });
    };
    return cardVerify(t, card, pinHex).then(function () {
      if (!lift) return null;
      cardLiftNote(card.key, card.record.limit, tapWas);
      return cardLimitTo(t, card.key, 0, tapWas === undefined ? undefined : 0).then(function () { lifted = true; }, function (e) {
        if (e && e.card === 'not-owner') cardLiftNote(card.key, 0);
        throw e;
      });
    }).then(work).then(function (r) { return back().then(function () { return r; }); },
                       function (e) { return back().then(function () { throw e; }); });
  }

  /* ---- one signature for a payment (a card of format 4, NUT-11 SIG_ALL) --------
   *
   * A card signs ONCE, over every piece of the payment
   * and every output those pieces are swapped for:
   *
   *     secret_0 C_0 ... secret_n C_n   amount_0 B_0 ... amount_m B_m
   *
   * as text, each C and B_ in hex and each amount in decimal, hashed with
   * SHA-256 (NUT-11 as CDK and Nutshell both check it; the card's spec, section
   * "SPEND_ALL"). So the swap has to exist before the card is asked: its
   * outputs are made first (`cardSwapPlan`), the card is told the places and
   * the outputs and signs (`cardSignGroup`), and the mint is then sent exactly
   * that swap and no other (`cardSwapFixed`). The signature is the first
   * piece's witness; the others carry none.
   *
   * What it changes for the rest of this file:
   *
   *   one date   a mint takes one signature only for pieces whose secrets
   *              agree in everything but the nonce, so a signature is for
   *              pieces of one date (`cardDateGroups`). A card is topped up
   *              with the date it already has while that is far enough off
   *              (`cardDateFor`), so it is mostly of one date;
   *   exactly    signing costs the same for one piece as for thirty-two, so a
   *              payment is made of pieces that come to exactly the price
   *              where the card holds them, up to CARD_EXACT_MOST pieces
   *              (`cardPickAll`): no change, and no second tap to take it back;
   *   all or nothing   the card burns every piece as it signs, in one
   *              transaction. A card that leaves before its answer arrives has
   *              signed or it has not, and its next tap here says which: the
   *              pieces are still on it, or it is asked for the signature
   *              again (`cardAskedBack`), which it keeps until it gives another.
   *
   * CARD_SWAPS is what makes the second and third of those safe: for every
   * signature asked for, the outputs it is over, by the counter they were made
   * at. A row is written before the card is asked and is the only thing that
   * can make the same outputs again; without it the signed pieces could not be
   * swapped by anybody. `asked` is on a row from then until the signature is
   * in hand: the pieces, and what the payment was for. */
  /* The most outputs a card payment's swap is set out with. Every output is
   * 37 bytes sent to the card and hashed by it, six to a command, while the
   * card is held: shaped to fill this phone's whole pool, a swap had fifty of
   * them and nine commands. Twelve is two commands, and what the pool still
   * lacks is made up by the next swap it does anyway. */
  var CARD_OUTPUTS_MOST = 12;
  /* A holder's own taking-off (`note.lift`: WITHDRAW, all of a card or some of it, held to the card's limits lifted) is set out with six at
   * the most, one command: the money is all this phone's either way, the pool's missing pieces are only what the next swap makes up, and
   * the second command and the card's hashing of six more outputs were about a sixth of a second of the card held (2026-11-21). Amounts
   * and fees are the same (a swap's fee is its inputs'); where the money itself takes more than six powers of two it takes them. */
  var CARD_OUTPUTS_FEW = 6;
  var CARD_SWAPS = 'foxy.flashcard.swaps';
  /* The pieces one signature may be for. The card burns every piece of a
   * payment in one transaction, and the chip's transaction holds few: on the
   * card itself eleven pieces were signed for and thirty-two were refused
   * (`6A96`, nothing burned), which no simulator shows, since a simulator's
   * transaction has no size. Eight leaves room for what else the transaction
   * writes (a day's limit, the log). A card that says it burns any number
   * (`info.many`) is asked for as many as it has. */
  var CARD_ALL_MOST = 8;
  var CARD_ALL_WIDE = 128;
  // and what such a card is asked for where a set that few pays
  var CARD_ALL_EASY = 32;
  // a swap signed with this phone's own key (a card taken back): no card's bound, only how many pieces a swap is asked to take
  var CARD_SWAP_MOST = 32;
  // a top-up keeps the card's date while it is this far off, and takes a new one after: the line the owner's refresh renews at
  // (CARD_DATE_REUSE became cardDateReuse())

  function cardSwapRow(id) {
    return cardStore(CARD_SWAPS).filter(function (r) { return r && r.id === id; })[0] || null;
  }
  function cardSwapDrop(id) {
    var all = cardStore(CARD_SWAPS);
    var left = all.filter(function (r) { return !(r && r.id === id); });
    if (left.length !== all.length) save(CARD_SWAPS, left);
  }
  /* ---- claims: a payment the card may have signed is never forgotten ---------------------------------------------------------
   *
   * Once SIGN has gone out, the card may have signed and burned the pieces, whatever its answer says: a reader between the phone and
   * the card (a relay) can pass SIGN on and answer anything, and a field that drops an answer looks the same. So a payment is let go
   * only on one of the card program's nine words that burn nothing (CARD_NOTHING_BURNED) AND a read of its own places in the same tap
   * that shows every piece unspent (`cardPiecesUnspent`); and even then its claim (the row: digest, outputs, the pieces) is kept, under
   * an id of its own (`cardClaimKeep`), and the card is asked for that signature by its digest (SPEND_ALL_AGAIN P1 = 1) at its later
   * taps (`cardAskedBack`). Nothing the card side says ends a claim (a relay, or a device replaying the card's reads, can say anything):
   * only this phone's own record and the mint do. A claim ends when its signature is had and swapped, or when a swap of this phone's
   * that the mint took spent any of its pieces (`cardClaimsSpentBy`). Until then it stays, asked by its digest at the card's taps, the
   * older ones seldom (CARD_CLAIMS_PER_TAP, aging); one whose pieces are gone is "lost for now" and blocks no new payment.
   * Cards held to this: software 3.0 (`cardKeepsClaims`). */
  var CARD_NOTHING_BURNED = { '6a97': 1, '6985': 1, '6a99': 1, '6aa0': 1, '6a94': 1, '6a9e': 1, '6a8f': 1, '6f00': 1, '6a96': 1 };
  var CARD_CLAIMS_PER_TAP = 4;
  /* Which rules hold for a card of 2.3 too (software 3.0 is held to all three): a lost signature asked for by its digest with "lost" never
   * final (`cardAsksByDigest`), a payment let go after SIGN only on the card's nothing-burned word with its pieces read unspent and its
   * claim kept (`cardKeepsClaims`), and the card's own change kept owed whatever the card says of its opening (`cardKeepsChange`). */
  /* (`cardKeepsChange` on for 2.3 too: the owner's decision 12 = A, 2026-11-20. Change written by another phone is found on the card by its r
   * where this phone's read lists it, `cardLoadChange`; otherwise it stays owed here until its owner gives it up. `cardLoadChange` holds every
   * card to this rule, and the switch says so here.) */
  var CARD_DIGEST_23 = true, CARD_CLAIMS_23 = true, CARD_CHANGE_23 = true;
  function cardAsksByDigest(card) { return cardIs30(card) || CARD_DIGEST_23; }
  function cardKeepsClaims(card) { return cardIs30(card) || CARD_CLAIMS_23; }
  function cardKeepsChange(card) { return cardIs30(card) || CARD_CHANGE_23; }
  // (3.0, D224: the most pieces and outputs a payment that makes the card's own change may name)
  var CARD_RECORD_IN_MOST = 32, CARD_RECORD_OUT_MOST = 16;

  /* Whether every piece of a payment reads unspent on the card now, by its own places (GET_PIECES P2 = 2, three to a command), each
   * place holding that piece's nonce. Rejects where the card does not answer. */
  function cardPiecesUnspent(t, inputs, slotOf) {
    var want = (inputs || []).map(function (p) { var parts = cardSecretParts(p.secret); return { slot: slotOf[p.secret], nonce: parts ? parts.nonce : '' }; });
    if (!want.length || want.some(function (x) { return !(x.slot >= 0) || !x.nonce; })) return Promise.resolve(false);
    var all = true, walk = Promise.resolve();
    for (var at = 0; at < want.length; at += 3) {
      (function (some) {
        walk = walk.then(function () {
          return t.want(cardCommand(CARD_INS.pieces, 0, some.map(function (x) { return cardByte(x.slot); }).join(''), 0, 2), 'to show the pieces of a payment');
        }).then(function (d) {
          if (!cardHexOk(d, some.length * CARD_SLOT_BYTES)) { all = false; return; }
          some.forEach(function (x, k) {
            var slot = cardSlotOf(d.substr(k * CARD_SLOT_BYTES * 2, CARD_SLOT_BYTES * 2));
            if (slot.state !== 'unspent' || slot.nonce !== x.nonce) all = false;
          });
        });
      })(want.slice(at, at + 3));
    }
    return walk.then(function () { return all; });
  }

  /* The row of a payment let go, kept as its claim under an id of its own: a payment begun again with the same pieces writes a row of
   * their fingerprint, and must not write over this one. */
  function cardClaimKeep(id) {
    var all = cardStore(CARD_SWAPS);
    var row = all.filter(function (r) { return r && r.id === id && r.asked; })[0];
    if (!row) return;
    var kept = Object.assign({}, row, { id: 'claim-' + String(row.digest || id), fp: id, letGo: Date.now() });
    mustSave(CARD_SWAPS, all.filter(function (r) { return !(r && (r.id === id || r.id === kept.id)); }).concat([kept]), true);
  }

  /* A swap of this phone's that the mint took (`cardSwapFixed`, answered) spent `inputs`: every claim kept that names any of them ends,
   * the mint having said those pieces are this phone's payment's. */
  function cardClaimsSpentBy(inputs) {
    var nonces = {};
    (inputs || []).forEach(function (p) { var parts = cardSecretParts(p && p.secret); if (parts) nonces[parts.nonce] = true; });
    var all = cardStore(CARD_SWAPS);
    var left = all.filter(function (r) {
      if (!r || !r.asked) return true;
      return !(r.asked.proofs || []).some(function (p) { var parts = cardSecretParts(p.secret); return !!(parts && nonces[parts.nonce]); });
    });
    if (left.length !== all.length) mustSave(CARD_SWAPS, left, true);
  }

  /* The signature of the payment whose SIG_ALL message hashes to `digest`, asked of the card again (SPEND_ALL_AGAIN P1 = 1): '' where
   * the card answers anything but a signature. */
  function cardAgainByDigest(t, digest) {
    if (!/^[0-9a-f]{64}$/.test(String(digest || ''))) return Promise.resolve('');
    return t.ask(cardCommand(CARD_INS.again, 1, String(digest), 64)).then(function (r) { return r.sw === '9000' ? r.data : ''; });
  }

  /* The signature is in hand (or was never given): the row is the outputs and nothing else. */
  function cardSwapSettled(id) {
    mustSave(CARD_SWAPS, cardStore(CARD_SWAPS).map(function (r) {
      if (!r || r.id !== id || !r.asked) return r;
      var plain = {};
      Object.keys(r).forEach(function (k) { if (k !== 'asked') plain[k] = r[k]; });
      return plain;
    }));
  }

  /* The outputs these pieces were signed for, or null where they are not a
   * one-signature card's (asked by every swap of a token: `receiveToken`). */
  function cardSwapFor(list) {
    var first = Array.isArray(list) && list.length ? cardSecretParts(list[0].secret) : null;
    if (!first || !first.all) return null;
    return cardSwapRow(piecesFingerprint(list));
  }

  function cardAllMessage(inputs, outputs) {
    return inputs.map(function (p) { return String(p.secret) + String(p.C).toLowerCase(); }).join('')
      + outputs.map(function (o) { return String(o.amount) + String(o.B_).toLowerCase(); }).join('');
  }
  function cardAllDigest(inputs, outputs) {
    var text = cardAllMessage(inputs, outputs);
    var bytes = [];
    // a secret is JSON of hex and digits and a C is hex: one byte a character
    for (var i = 0; i < text.length; i++) bytes.push(text.charCodeAt(i) & 255);
    return hexOf(sha256(bytes));
  }
  function cardOutsOf(outputData) {
    return (outputData || []).map(function (o) {
      return { amount: satsOf(o.blindedMessage.amount), B_: String(o.blindedMessage.B_).toLowerCase() };
    });
  }
  function cardNotSent(message) {
    var e = /** @type {any} */ (new Error(message));
    e.noCounters = true;       // the mint was asked nothing (`neverSent`)
    return e;
  }

  /* The powers of two an amount is, largest first, none above `top` (the mint's
   * largest key, where it is known). */
  function cardBinary(n, top) {
    var out = [], d = 1, cap = top > 0 ? top : 1e15;
    while (d * 2 <= n && d * 2 <= cap) d *= 2;
    for (var rest = Math.max(0, Math.floor(Number(n) || 0)); d >= 1; d /= 2) {
      while (rest >= d) { out.push(d); rest -= d; }
    }
    return out;
  }

  /* The swap a set of a card's pieces will be spent in, made before the card
   * is asked to sign: the outputs (from this wallet's seed, at counters taken
   * now and never handed out again), in the order the mint will be sent them,
   * and the pieces in the order a token keeps them. Nothing is asked of the
   * mint, so this is made with no route too.
   *
   * `opts.want` and `opts.split`: the card makes its own change (software
   * 1.12, `cardOwnChangeCut`). The outputs of this phone's are then for the
   * price alone (and what the card cannot make change of), and the card's are
   * named after them: `opts.split(back, net)` answers the amounts of the
   * outputs the card is to make, for the `back` the pieces come to over the
   * price. They are in the plan as `change`, with no blinded message until the
   * card has made them. Counters are taken for them too, with the rest (the
   * library makes the outputs of one amount together), and the card's are left
   * unused: the plan's counters are the first of them, and this phone's own. */
  function cardSwapPlan(w, pieces, opts) {
    var CT = window.CashuTS;
    var o = opts || {};
    var bare = pieces.map(function (p) { return { id: p.id, amount: p.amount, secret: p.secret, C: p.C }; });
    var fee = swapFeeFor(w, bare);
    if (!isFinite(fee) || fee < 0) fee = 0;
    var net = sumProofs(bare) - fee;
    if (!(net > 0)) return Promise.reject(cardError('not-enough', 'Those pieces are worth less than the mint charges to take them.'));
    // the card's own change: named by the amounts of its outputs, which the pieces come to over the price
    var change = [];
    if (typeof o.split === 'function' && o.want > 0 && net > o.want) {
      change = (o.split(net - o.want, net) || []).map(function (a) { return Math.round(Number(a)); }).filter(function (a) { return a > 0; });
    }
    var cc = change.reduce(function (n, a) { return n + a; }, 0);
    // what this phone's own outputs come to: the rest, with the part of the change the card is not asked to make
    var own = net - cc;
    if (change.length && !(own > 0)) return Promise.reject(cardNotSent('Foxy could not set out the swap for this payment, so the card was not asked to sign.'));
    var ranges = [];
    var saw = function (r) {
      if (!r || !r.keysetId || !(Number(r.count) > 0)) return;
      var same = ranges.some(function (x) { return x.keysetId === String(r.keysetId) && x.start === (Number(r.start) || 0); });
      if (!same) ranges.push({ keysetId: String(r.keysetId), start: Number(r.start) || 0, count: Number(r.count) });
    };
    var off = watchReserved(w, saw);
    // in the wallet's own unit, which is the card's (`cardWalletFor`): a dollar card's swap is set out on the dollar wallet
    var unit = recordUnit(w);
    return Promise.resolve().then(function () {
      // a token gathers the pieces of one keyset together: read back from one, they are in the order the swap will have them
      var token = encodeToken(mintOf(w), bare, unit);
      // shaped as any receipt is, to fill this phone's own pile (`receiveToken`)
      /* As many of the pool's missing pieces as leave the whole swap at
       * CARD_OUTPUTS_MOST outputs or fewer, counting the powers of two the
       * library adds for the rest; none, where even a few are too many. */
      var pile = proofs(mintOf(w), unit), shape = [];
      var ones = function (n) { var c = 0; while (n > 0) { c += n % 2; n = Math.floor(n / 2); } return c; };
      /* A card paying out of this phone (SEND from the card's screen, `o.exact`): the pieces that come in are about to be
       * melted, every one of the price and none more, so they are cut as the price in powers of two and the rest after it.
       * Then the price is always an exact set of them, and what is over stays in this phone for the card's change. */
      /* Only where the mint takes that many outputs in one request: a swap it refuses after the card has signed for it can
       * be made with no other outputs, and the pieces would be lost. Otherwise cut as ever, and the payment holds all of
       * what comes in (`cardOutHold`), the melt giving back what it does not use. */
      var top = cardMaxPiece(w);
      var exact = (o.exact && o.want > 0 && own >= o.want) ? cardBinary(o.want, top).concat(cardBinary(own - o.want, top)) : [];
      if (exact.length && exact.length + change.length <= mintArrayCap(w)) {
        return w.prepareSwapToReceive(token, { onCountersReserved: saw }, { type: 'deterministic', counter: 0, denominations: exact.concat(change) });
      }
      var outsMost = o.few ? CARD_OUTPUTS_FEW : CARD_OUTPUTS_MOST;
      [outsMost, 8, 4, 0].filter(function (most) { return most <= outsMost; }).some(function (most) {
        shape = most ? shapeOutputs(pile, own, Math.min(mintArrayCap(w) - 16, most)) : [];
        var sum = shape.reduce(function (a, b) { return a + (Number(b) || 0); }, 0);
        return shape.length + ones(Math.max(0, own - sum)) <= outsMost;
      });
      if (!change.length) {
        return w.prepareSwapToReceive(token, { onCountersReserved: saw }, shape.length ? { type: 'deterministic', counter: 0, denominations: shape } : { type: 'deterministic', counter: 0 });
      }
      // said whole, for the library to keep in this order: the shape, the rest of this phone's own as powers of two, and the card's after them
      var sum2 = shape.reduce(function (a, b) { return a + (Number(b) || 0); }, 0);
      var every = shape.concat(cardBinary(own - sum2, cardMaxPiece(w))).concat(change);
      return w.prepareSwapToReceive(token, { onCountersReserved: saw }, { type: 'deterministic', counter: 0, denominations: every });
    }).then(function (pre) {
      off();
      var all = cardOutsOf(pre.keepOutputs);
      var outs = all.slice(0, all.length - change.length);
      var inputs = pre.inputs.map(function (p) { return { id: String(p.id), amount: satsOf(p.amount), secret: String(p.secret), C: String(p.C) }; });
      var range = ranges[0];
      if (ranges.length !== 1 || range.count !== all.length || range.keysetId !== String(pre.keysetId) || inputs.length !== bare.length) {
        throw cardNotSent('Foxy could not set out the swap for this payment, so the card was not asked to sign.');
      }
      // the card's outputs are the last of them, of the sizes asked for, and this phone's own come to the rest
      if (change.length && (all.slice(outs.length).map(function (x) { return x.amount; }).join(',') !== change.join(',')
          || outs.reduce(function (n, x) { return n + x.amount; }, 0) !== own || !outs.length)) {
        throw cardNotSent('Foxy could not set out the swap for this payment, so the card was not asked to sign.');
      }
      var plan = { id: piecesFingerprint(inputs), keyset: range.keysetId, counter: range.start, unit: unit,
                   amounts: outs.map(function (x) { return x.amount; }), outputs: outs, inputs: inputs,
                   sum: sumProofs(inputs), net: net, own: own, cardChange: cc, change: change.map(function (a) { return { amount: a, B_: '' }; }),
                   // what leaves the card for good: the pieces less the change it makes for itself (the price, what is made up here, and the mint's fee)
                   leaves: sumProofs(inputs) - cc };
      cardSealPlan(plan);
      return plan;
    }, function (e) { off(); throw e; });
  }

  /* The message the card signs and its digest, over the pieces and then every
   * output of the swap in the order the mint will be sent them: this phone's own,
   * and the card's after them, once the card has made them. */
  function cardSealPlan(plan) {
    var every = plan.outputs.concat((plan.change || []).filter(function (c) { return c.B_; }));
    plan.message = cardAllMessage(plan.inputs, every);
    plan.digest = cardAllDigest(plan.inputs, every);
  }

  /* The row of a swap, which is what the pieces are swapped by: written down before the card is asked to sign
   * (`cardSwapWrite`), and made whole as the card answers for its change (`cardSwapAmend`). */
  function cardSwapRowOf(plan, asked) {
    var row = /** @type {any} */ ({ id: plan.id, keyset: plan.keyset, counter: plan.counter, amounts: plan.amounts, digest: plan.digest, at: Date.now() });
    // for reading only: the keyset names the unit, and a swap is set out from that alone
    if (plan.unit) row.unit = plan.unit;
    if (asked) row.asked = asked;
    /* The card's own change, which the mint will sign blind: its sizes at first, and then
     * the blinded message the card made for each. `card`, `forHash` and `date` are what the row the card
     * is owed will need once the mint has signed (`cardBlindRow`). */
    if (plan.change && plan.change.length) {
      var info = plan.changeInfo || {};
      row.change = { card: info.card || '', forHash: info.forHash || '', date: Number(info.date) || 0, mint: info.mint || '',
                     outs: plan.change.map(function (c) { return { amount: c.amount, B_: c.B_ }; }) };
    }
    return row;
  }

  function cardSwapWrite(plan, asked) {
    var row = cardSwapRowOf(plan, asked);
    /* rows nothing has come back for in longer than any card's date is off are let fall; never a claim (`asked`: a payment the card may
     * have signed), however old: only its signature had and swapped, or the mint, ends it */
    var old = Date.now() - (cardDateAhead() + 35 * 24 * 3600) * 1000;
    // never sent on a write that did not land: the card is not asked for a signature nothing could use
    mustSave(CARD_SWAPS, cardStore(CARD_SWAPS).filter(function (r) { return r && r.id !== plan.id && (!!r.asked || !(Number(r.at) < old)); }).concat([row]), true);
  }

  /* The card's change, answered, goes into its swap's row before the card is
   * asked for anything else (`cardSignGroup`): a signature must never exist
   * without the row having every output it is over. */
  function cardSwapAmend(plan) {
    var now = cardSwapRowOf(plan, null);
    mustSave(CARD_SWAPS, cardStore(CARD_SWAPS).map(function (r) {
      if (!r || r.id !== plan.id) return r;
      var amended = Object.assign({}, r, { digest: now.digest });
      if (now.change) amended.change = now.change;
      return amended;
    }), true);
  }

  /* The same outputs again, from the counter they were made at. The phone
   * gives a counter's secret once to be used and any number of times to be
   * restored, and this is a restore: the counters do not move. */
  function cardOutputsAt(w, spec) {
    var amounts = (spec.amounts || []).map(function (a) { return Math.round(Number(a)); });
    var total = amounts.reduce(function (n, a) { return n + a; }, 0);
    var ready = (w && w.foxyNativeSecrets)
      ? fetchSecrets(spec.keyset, Number(spec.counter), amounts.length, w.foxyCandidate || null)
      : Promise.resolve();
    return ready.then(function () {
      /* (a keyset the mint has retired since: the library gives no output keyset for it, and its outputs are made from the keyset as it is
       * held, the same secrets and blinding factors, to be posted again on the keyset active now, `cardSwapFixed`) */
      var ks = null;
      try { ks = w.getOutputKeyset(spec.keyset); } catch (e) { ks = keysetFor(w, spec.keyset); if (!ks) throw e; }
      return w.createOutputData(total, ks, { type: 'deterministic', counter: Number(spec.counter), denominations: amounts });
    });
  }

  /* The card's outputs in a swap, as the library wants them: output data. It
   * has the blinded message; it does not have, and this phone never will, the
   * secret and the blinding factor (they are the card's), so it is given ones that
   * stand in: enough for the library to put the blinded message in the request and
   * to check the mint's signature on it, which is a DLEQ over that blinded message
   * and the signature and needs neither. What it makes of the signature from the
   * stand-ins is nothing anybody keeps. The signature as the mint gave it is
   * kept (`caught`, by blinded message): it is what the card's piece is made of. */
  function cardStandIns(spec, caught, marks) {
    var CT = window.CashuTS;
    return (spec.change.outs || []).map(function (o) {
      var out = new CT.OutputData({ amount: CT.Amount.from(o.amount), B_: o.B_, id: spec.keyset }, BigInt(1), new window.Uint8Array(1));
      var real = out.toProof;
      out.toProof = function (sig, keyset) {
        // the library's own checks first: the signature's keyset, and its DLEQ
        var made = real.call(out, sig, keyset);
        caught[String(o.B_).toLowerCase()] = cardSigOf(sig);
        marks.push(made);
        return made;
      };
      return out;
    });
  }

  /* The swap of pieces a card has signed for, with the outputs it signed for
   * and no others. What is about to be sent is hashed again and held to the
   * row first: a swap the signature is not over would only be refused, and
   * one that cannot be set out as it was is not sent at all.
   *
   * The card's own change (software 1.12) is in it, as outputs this phone can
   * name and not make (`cardStandIns`). What comes back is this phone's own
   * proofs, as ever; the mint's signatures on the card's outputs are written down
   * as the row the card is owed, before this returns (`cardBlindRow`).
   *
   * `superseded()`: the swap was found at the mint while this request was still out, and finished from there (`swapGuard`).
   * An answer that comes after that writes nothing: the card's change is had from the mint by the payment's entry
   * (`cardChangeOwe`), and a row written now could be owed to the card a second time, long after the first was written back. */
  /* The keyset the mint has retired since the card signed (NUT error 12001 or 12002, or this phone's own library refusing to set the swap out on a
   * keyset no longer active): the card's SIG_ALL signature is over the outputs' amounts and blinded messages and not their keyset (NUT-11),
   * so the same signed swap is posted again with the same amounts and blinded messages under the unit's active keyset, read from the mint
   * now; the mint signs them there, and they are unblinded and their proofs checked with that keyset's keys. Only where no keyset of the
   * unit is active, or the active one has no key for an amount, is it not to be had: `no-keyset`, said, the row kept and tried again
   * at the next settling. */
  var CARD_NO_KEYSET_WORDS = 'The mint has stopped signing with the keys this card payment was signed for, and has no others for it now. It is kept, and Foxy tries it again later.';
  function cardSwapFixed(w, text, spec, superseded) {
    return cardSwapFixedOn(w, text, spec, superseded, String(spec.keyset)).then(null, function (e) {
      if (!keysetRefused(e) && !/keyset/i.test(String((e && e.message) || ''))) throw e;
      if (e && e.cardNoKeyset) throw e;
      return cardActiveKeyset(w, spec).then(function (id) {
        if (!id) throw cardError('no-keyset', CARD_NO_KEYSET_WORDS, { id: 'card-' + spec.id });
        console.warn('[foxy] card: the mint retired the keyset its payment was set out on; the same signed swap is posted on the keyset active now');
        return cardSwapFixedOn(w, text, spec, superseded, id);
      });
    });
  }

  /* The unit's keyset active at the mint now, read from it (what this session remembers of its keys dropped first), with a key for every
   * amount the swap names; '' where there is none. */
  function cardActiveKeyset(w, spec) {
    var at = '';
    try { at = mintOf(w); forgetMintKeys(at); } catch (x) { at = ''; }
    return Promise.resolve().then(function () { return typeof w.loadMint === 'function' ? w.loadMint(true) : null; }).then(function () {
      try { if (at) mintCacheSave(at, w); } catch (x0) {}
      var unit = keysetUnit(at, String(spec.keyset), w) || (w && w.unit) || 'sat';
      var sets = [];
      try { sets = (w.keyChain && w.keyChain.getKeysets) ? w.keyChain.getKeysets() : []; } catch (x1) { sets = []; }
      var amounts = (spec.amounts || []).map(function (a) { return String(Math.round(Number(a))); })
        .concat(((spec.change && spec.change.outs) || []).map(function (o) { return String(satsOf(o.amount)); }));
      var good = sets.filter(function (k) {
        var active = k && (k.isActive !== undefined ? !!k.isActive : k.active !== false);
        if (!active || String(k.id) === String(spec.keyset) || String(k.unit || '').toLowerCase() !== unit) return false;
        var ks = keysetFor(w, k.id);
        return !!(ks && ks.keys) && amounts.every(function (a) { return !!ks.keys[a]; });
      })[0];
      return good ? String(good.id) : '';
    }, function () { return ''; });
  }

  function cardSwapFixedOn(w, text, spec, superseded, ksId) {
    var caught = {}, marks = [];
    var moved = ksId !== String(spec.keyset);
    return cardOutputsAt(w, spec).then(function (outputs) {
      var CT = window.CashuTS;
      // the same amounts and blinded messages, named on the keyset the mint signs in now (its secret and blinding factor are the same)
      if (moved) outputs = outputs.map(function (o) { return new CT.OutputData({ amount: o.blindedMessage.amount, B_: o.blindedMessage.B_, id: ksId }, o.blindingFactor, o.secret); });
      var stands = spec.change && Array.isArray(spec.change.outs) && spec.change.outs.length ? cardStandIns(moved ? Object.assign({}, spec, { keyset: ksId }) : spec, caught, marks) : [];
      /* (an answer lost is found by the swap's record as any is, by its counters: the mint answers a restore by the blinded messages, with
       * the keyset it signed in, and the library unblinds each in that keyset, `recoverSwaps`) */
      return w.prepareSwapToReceive(text, { keysetId: ksId }, { type: 'custom', data: outputs.concat(stands) });
    }).then(function (pre) {
      if (cardAllDigest(pre.inputs, cardOutsOf(pre.keepOutputs)) !== spec.digest) {
        throw cardNotSent('This payment’s swap could not be set out as the card signed for it, so it was not sent.');
      }
      return pre;
    }, function (e) {
      // not set out at all (the mint's fee or its keys have changed since): nothing was asked of it
      try { e.noCounters = true; } catch (x) {}
      throw e;
    }).then(function (pre) {
      return w.completeSwap(pre).then(function (done) {
        // (the mint took it: the claims kept for any of these pieces end, `cardClaimsSpentBy`)
        try { cardClaimsSpentBy(pre.inputs); } catch (eC) {}
        return done;
      });
    }).then(function (done) {
      var mine = ((done && done.keep) || []).filter(function (p) { return marks.indexOf(p) < 0; });
      if (!marks.length || (superseded && superseded())) return mine;
      // owed to the card before anything else is done with the answer
      var row = cardBlindRow(spec, caught, w, true);
      if (!row) throw cardError('refused', 'The mint did not sign all of the card’s change.', { id: spec.id });
      var rid = row.id;
      mustSave(CARD_OWED, cardOwedWithout(cardStore(CARD_OWED).filter(function (r) { return !(r && r.id === rid); }), row).concat([row]));
      return mine;
    });
  }

  /* A card's pieces by their date, earliest first (the undated together). */
  function cardDateGroups(pieces) {
    var by = {}, dates = [];
    (pieces || []).forEach(function (p) {
      var d = Number(p && p.date) || 0;
      if (!by[d]) { by[d] = []; dates.push(d); }
      by[d].push(p);
    });
    return dates.sort(function (a, b) { return a - b; }).map(function (d) { return by[d]; });
  }

  /* What a set of pieces is signed for in: one signature for the pieces of one
   * date, CARD_ALL_MOST at the most (taking a whole card off is the only thing
   * that needs more than one). */
  function cardAllGroups(pieces, many) {
    var out = [], size = Math.max(1, Number(many) || CARD_ALL_MOST);
    cardDateGroups(pieces).forEach(function (g) {
      if (g.length <= size) { out.push(g); return; }
      /* More than one signature takes: dealt out by size, largest first, a
       * piece to each signature in turn, so that each has its share of the
       * money. Cut in the order they lay, a deep drawer's small pieces made
       * a signature's worth that came to no more than the mint's fee on
       * them, and the taking stopped there with the rest still on the card. */
      var n = Math.ceil(g.length / size), parts = [];
      for (var k = 0; k < n; k++) parts.push([]);
      g.slice().sort(function (a, b) { return satsOf(b.amount) - satsOf(a.amount); }).forEach(function (p, i) { parts[i % n].push(p); });
      parts.forEach(function (part) { out.push(part); });
    });
    return out;
  }

  /* The pieces a one-signature card pays `want` with: of one date, and
   * exactly the price (and the fee on them) where a date's pieces make it;
   * otherwise the set `cardPick` would take from one date, over-paying, with
   * change to come back. The earliest date that can pay is the one that does,
   * so the oldest money goes first. With no route (`exactOnly`) only exactly. */
  function cardPickAll(w, have, want, cap, card, tapCap, exactOnly, least) {
    var bound = (cap === null || cap === undefined) ? null : Math.max(0, Number(cap) || 0);
    var one = (tapCap === null || tapCap === undefined) ? null : Math.max(0, Number(tapCap) || 0);
    var upper = bound === null ? one : (one === null ? bound : Math.min(bound, one));
    var groups = cardDateGroups(have);
    // a card that signs any number of pieces once and makes its own change (every card this phone reads): `cardPickShaped`
    if (card && card.info && card.info.many && cardIsShaped(card)) return cardPickShaped(w, groups, want, upper, card, exactOnly);
    var pass = function (many, only) {
      var i;
      for (i = 0; i < groups.length; i++) {
        var exact = /** @type {any} */ (cardExactPick(w, groups[i], want, upper));
        if (exact && exact.length && exact.length <= many) return exact;
      }
      if (exactOnly || only) return null;
      /* `least`: a card that waits. Before 1.12 it waits by what its pieces come
       * to (`cardWaitSignsBefore`), so the set that overpays the least is the
       * quickest, whatever its size. From 1.12 by what leaves it (`cardWaitSigns`),
       * which the pieces do not change, and a payment with no change is the
       * quickest of all: an exact set was taken above, and where there is none the
       * same sets are taken, for the change they bring back. A card of 1.13 makes
       * that change in four pieces at the most, cut plainly, so among the sets that
       * overpay least one whose change is that few is taken (`cardPlainPick`). */
      if (least) {
        var most = upper === null ? 281474976710655 : upper;
        var tidy = cardIsShaped(card);
        for (i = 0; i < groups.length; i++) {
          var cheap = cardPickUnder(w, groups[i], want, most);
          if (cheap && cheap.length && cheap.length <= many) {
            return tidy ? cardPlainPick(w, groups[i], want, most, card, cheap, many) : cardRefillPick(w, groups[i], want, most, card, cheap, many);
          }
        }
        /* The cheapest set is more pieces than one signature takes (a deep
         * drawer's small pieces, by the dozen): then the fewest pieces that
         * cover the price, and of those the cheapest. Not the set that keeps
         * the drawer whole, below: on a card that waits by what its pieces
         * come to, that one may be its largest piece, and a wait longer than
         * anybody holds a card. */
        for (i = 0; i < groups.length; i++) {
          var few = cardFewestCover(w, groups[i], want, upper, null);
          if (few && few.length && few.length <= many) {
            return tidy ? cardPlainPick(w, groups[i], want, most, card, few, many) : cardRefillPick(w, groups[i], want, most, card, few, many);
          }
        }
      }
      for (i = 0; i < groups.length; i++) {
        var cover = cardPick(w, groups[i], want, cap, card, tapCap);
        if (cover && cover.length && cover.length <= many) return cover;
      }
      return null;
    };
    /* A card that burns a dozen pieces at once and no more is asked for
     * CARD_ALL_MOST or fewer: with a larger piece and change, if need be. A
     * card that burns any number (`info.many`) is asked for thirty-two or
     * fewer wherever such a set pays (every piece is a little time in the
     * card's hands), and for more only where nothing that few does: a deep
     * drawer holds its money in small pieces, and a payment of most of it
     * is many. */
    var any = !!(card && card.info && card.info.many);
    /* (A card that makes its own change, every card this phone reads, was answered above by `cardPickShaped`; what follows is for the
     * others.) An exact set is taken wherever one is, however many pieces it is (up to what one signature takes): a payment that makes no change
     * is better than any that does, so no set with change is taken before the wide search for an exact one has been made. */
    var picked = any ? pass(CARD_ALL_WIDE, true) : null;
    if (!picked) picked = pass(any ? CARD_ALL_EASY : CARD_ALL_MOST);
    if (!picked && any) picked = pass(CARD_ALL_WIDE);
    return picked;
  }

  /* The change a set of pieces brings back for `want`: what they come to, less the mint's fee on them and the price. */
  function cardOverOf(w, set, want) {
    var fee = swapFeeFor(w, set);
    return sumProofs(set) - ((isFinite(fee) && fee > 0) ? fee : 0) - want;
  }

  /* An exact set of up to this many pieces is always taken over any set that makes change. Each piece more adds about 30 ms to the
   * card's one signature, and change costs a second tap or a slow pick-up at the next one. A Cashu Card 2.3 signs up to 128 places in
   * one payment (its pieces are burned outside the chip's transaction), and its settlement record holds 32 inputs: twenty is under both. */
  var CARD_EXACT_MOST = 20;
  // the steps the search for one payment's exact set may take, and as many again its search for change (`cardLeastChange`) and for the set that keeps the whole sets (`cardExactKeep`), so that a deep drawer is answered at once
  var CARD_PICK_STEPS = 200000;

  /* The pieces a card that signs once for any number and makes its own change pays `want` with (`groups`: its pieces by date, the
   * earliest first, one date to a payment). The keeper's rule (2026-11-21), on every road (a till, a SEND from the card, the owner's
   * own phone, the fee a confirmation shows):
   *   1  an exact set (the price and the mint's fee on those very pieces) wherever there is one: one tap, no change;
   *   2  otherwise the set that leaves the least change (`cardLeastChange`); with no route (`exactOnly`), an exact set or nothing;
   *   3  of the sets with that same change (none for an exact one), the one that keeps the most of the card's whole sets
   *      (`cardExactKeep`: CARD_FIRST_SETS of 1 to CARD_SET_TOP in its unit), then the fewest pieces, then the most of the sets' pieces.
   * A set of CARD_ALL_EASY pieces or fewer first (a settlement record holds 32 inputs), exact and then with change; only where none that
   * few pays, up to CARD_ALL_WIDE. Each search is bounded by CARD_PICK_STEPS. */
  function cardPickShaped(w, groups, want, upper, card, exactOnly) {
    var i, looked = { left: CARD_PICK_STEPS };
    var plan = cardKeepPlan(w, card, groups);
    /* Each date's exact set is searched for once (the fewest pieces that make it, whatever their count) and kept for both rounds, so that
     * an exact set found is never lost to a later round's search running out of steps; each round has its own steps for the rest. */
    var exacts = {};
    var exactOf = function (j) {
      if (!(j in exacts)) { var e0 = /** @type {any} */ (cardExactPick(w, groups[j], want, upper, looked)); exacts[j] = e0 && e0.length ? e0 : null; }
      return exacts[j];
    };
    var tiers = [CARD_ALL_EASY, CARD_ALL_WIDE];
    for (var t = 0; t < tiers.length; t++) {
      var many = tiers[t], kept = { left: CARD_PICK_STEPS }, budget = { left: CARD_PICK_STEPS };
      for (i = 0; i < groups.length; i++) {
        var e = exactOf(i);
        if (e && e.length <= many) return cardExactKeep(w, groups[i], want, 0, upper, many, plan, kept) || e;
      }
      if (exactOnly) continue;
      // the least change of all the dates; of dates with the same change, the earliest (the oldest money first)
      var best = null, at = -1;
      for (i = 0; i < groups.length; i++) {
        var c = cardLeastChange(w, groups[i], want, upper, many, budget);
        if (c && (!best || c.change < best.change)) { best = c; at = i; }
      }
      if (best) return cardExactKeep(w, groups[at], want, best.change, upper, many, plan, kept) || best.set;
    }
    return null;
  }

  /* The whole sets a payment is weighed by keeping: the card's unit's set (1 to CARD_SET_TOP, no size above the mint's largest) and how
   * many of each the plan keeps (CARD_FIRST_SETS), with how many of each size the card holds now (all its dates' pieces). */
  function cardKeepPlan(w, card, groups) {
    var held = {}, worth = 0;
    (groups || []).forEach(function (g) { (g || []).forEach(function (p) { var a = satsOf(p && p.amount); if (a > 0) { held[a] = (held[a] || 0) + 1; worth += a; } }); });
    // (the sets as the card's rule makes them for what it holds, in the mint's own sizes: `cardSetPlanOf`)
    var plan = cardSetPlanOf(cardUnitOfCut(card), worth, cardMaxPiece(w), cardSizesOf(w));
    if (!plan) return null;
    return { sizes: plan.order, per: plan.per, count: plan.count, held: held };
  }

  /* The least change any set of `pool` of `many` pieces or fewer leaves for `want` (none of it exact): { set, change }, or null where no
   * such set pays. The cheapest set of that few pieces (`cardPickUnder`, whose search finds the least with powers of two); where its
   * search finds none, each change above the cheapest of any size in turn (CARD_CHANGE_TRIES at the most), the fewest pieces that make the price that much higher. */
  function cardLeastChange(w, pool, want, bound, many, budget) {
    var most = bound === null || bound === undefined ? 281474976710655 : bound;
    var cheap = /** @type {any} */ (cardPickUnder(w, pool, want + 1, most, many));
    if (!cheap || !cheap.length) cheap = /** @type {any} */ (cardPickUnder(w, pool, want + 1, most));
    if (!cheap || !cheap.length) return null;
    var least = cardOverOf(w, cheap, want);
    /* (the cheapest set is the least the pieces come to; at a mint that charges for each piece, a set of more pieces may come to more and
     * leave less change, by no more than the fee on all of them: those changes are asked first, the least first) */
    var feeAll = swapFeeFor(w, pool);
    if (isFinite(feeAll) && feeAll > 0) {
      for (var lo = Math.max(1, least - feeAll); lo < least; lo++) {
        var under = /** @type {any} */ (cardExactPick(w, pool, want + lo, bound, budget));
        if (under && under.length && under.length <= many && cardOverOf(w, under, want) === lo) return { set: under, change: lo };
        if (budget && budget.left <= 0) break;
      }
    }
    if (cheap.length <= many && least > 0) return { set: cheap, change: least };
    for (var c = Math.max(1, least), tried = 0; tried < CARD_CHANGE_TRIES; c++, tried++) {
      if (bound !== null && bound !== undefined && want + c > bound) break;
      var set = /** @type {any} */ (cardExactPick(w, pool, want + c, bound, budget));
      if (set && set.length && set.length <= many && cardOverOf(w, set, want) === c) return { set: set, change: c };
      if (budget && budget.left <= 0) break;
    }
    var few = /** @type {any} */ (cardFewestCover(w, pool, want + 1, bound === undefined ? null : bound, null));
    return (few && few.length && few.length <= many && cardOverOf(w, few, want) > 0) ? { set: few, change: cardOverOf(w, few, want) } : null;
  }

  /* Of the sets of `pool` that pay `want` with exactly `change` left over (0: exact), the mint's fee on each set counted, in `many` pieces
   * or fewer: the one that leaves the most whole sets on the card (`plan`, `cardKeepPlan`), then the fewest pieces (each is a little of the
   * card's signing), then the most of the sets' pieces left (each size counted up to the plan's count). A search by size, largest first, under `budget`; null where it finds none. */
  function cardExactKeep(w, pool, want, change, bound, many, plan, budget) {
    var list = (pool || []).filter(function (p) { return p && p.secret && satsOf(p.amount) > 0; });
    var price = want + Math.max(0, Math.floor(Number(change) || 0));
    if (!list.length || !(want > 0)) return null;
    var bySize = {};
    list.forEach(function (p) { var a = satsOf(p.amount); (bySize[a] = bySize[a] || []).push(p); });
    var sizes = Object.keys(bySize).map(Number).sort(function (a, b) { return b - a; });
    var left = sizes.map(function (a, i) { var n = 0; for (var j = i; j < sizes.length; j++) n += sizes[j] * bySize[sizes[j]].length; return n; });
    var count = plan ? plan.count : 0, held = plan ? plan.held : {};
    var inSet = {};
    (plan ? plan.sizes : []).forEach(function (d) { inSet[d] = true; });
    // (a set may hold more than one piece of a size, `per`, where the mint lacks a larger one: whole sets of that size, and its pieces kept up to the plan)
    var per = (plan && plan.per) || {};
    var keepOf = function (d, used) { return Math.min(count, Math.floor(((held[d] || 0) - used) / (per[d] || 1))); };
    var piecesOf = function (d, used) { return Math.min(count * (per[d] || 1), (held[d] || 0) - used); };
    // what the sizes not yet walked keep if none of them is used: the fewest whole sets of them, and their sets' pieces
    var restWhole = [], restPieces = [];
    for (var r = sizes.length; r >= 0; r--) {
      var wv = Infinity, pv = 0;
      if (r < sizes.length) { wv = restWhole[r + 1]; pv = restPieces[r + 1]; if (inSet[sizes[r]]) { wv = Math.min(wv, keepOf(sizes[r], 0)); pv += piecesOf(sizes[r], 0); } }
      restWhole[r] = wv; restPieces[r] = pv;
    }
    // a size of the set that the pool has none of (the card holds none, or another date's): it keeps what it keeps whatever is picked
    var absent = Infinity;
    (plan ? plan.sizes : []).forEach(function (d) { if (!bySize[d]) absent = Math.min(absent, keepOf(d, 0)); });
    var absentPieces = 0;
    (plan ? plan.sizes : []).forEach(function (d) { if (!bySize[d]) absentPieces += piecesOf(d, 0); });
    var feeMost = swapFeeFor(w, list);
    if (!isFinite(feeMost) || feeMost < 0) feeMost = 0;
    var best = null, bestKey = null;
    var better = function (key) {
      if (!bestKey) return true;
      for (var k = 0; k < key.length; k++) if (key[k] !== bestKey[k]) return key[k] > bestKey[k];
      return false;
    };
    for (var fee = 0; fee <= feeMost; fee++) {
      var target = price + fee;
      if (bound !== null && bound !== undefined && target > bound) break;
      if (target > left[0] || (budget && budget.left <= 0)) break;
      var picked = [];
      var walk = function (i, rem, whole, pieces) {
        if (budget && budget.left-- <= 0) return;
        if (rem === 0) {
          var wh = Math.min(whole, restWhole[i], absent), pc = pieces + restPieces[i] + absentPieces;
          var key = [wh === Infinity ? 0 : wh, -picked.length, pc];
          if (picked.length && better(key) && swapFeeFor(w, picked) === fee) { best = picked.slice(); bestKey = key; }
          return;
        }
        if (i >= sizes.length || left[i] < rem) return;
        // no better than the best found, whatever is picked from here on
        if (bestKey) {
          var upW = Math.min(whole, restWhole[i], absent), upP = pieces + restPieces[i] + absentPieces;
          if (upW === Infinity) upW = 0;
          if (upW < bestKey[0] || (upW === bestKey[0] && (picked.length + 1 > -bestKey[1] || (picked.length + 1 === -bestKey[1] && upP <= bestKey[2])))) return;
        }
        var a = sizes[i], group = bySize[a];
        for (var c = Math.min(group.length, Math.floor(rem / a)); c >= 0; c--) {
          if (picked.length + c > many) continue;
          for (var k = 0; k < c; k++) picked.push(group[k]);
          walk(i + 1, rem - c * a, inSet[a] ? Math.min(whole, keepOf(a, c)) : whole, pieces + (inSet[a] ? piecesOf(a, c) : 0));
          for (var k2 = 0; k2 < c; k2++) picked.pop();
        }
      };
      walk(0, target, Infinity, 0);
    }
    return best;
  }

  // how many changes `cardLeastChange` asks about at the most, each as a price that much higher
  var CARD_CHANGE_TRIES = 160;


  /* The set of this `pool` that brings back the least change from `from` to `to`
   * (sats) that the card makes whole in `room` pieces at the most, cut plainly
   * (`cardPlainPieces`), or null where none does. Each change is asked of
   * `cardExactPick` as a price that much higher, which finds the fewest pieces that
   * come to it and the fee on them exactly. Not more than CARD_TIDY_TRIES changes
   * are asked about. */
  var CARD_TIDY_TRIES = 48;
  // and how much more than the least a set may overpay for it to bring back change that few pieces make (an eighth of the price, and this much at the least)
  var CARD_TIDY_MIN = 64;
  /* `below`: the change must be fewer pieces than this; of the changes that are, the fewest pieces wins, the least change among those. */
  function cardTidySet(w, pool, want, from, to, bound, many, room, top, below) {
    var tried = 0, best = null, bestN = Math.min(Math.floor(Number(below) || 0) || Infinity, room + 1);
    for (var c = Math.max(1, Math.floor(from)); c <= to && tried < CARD_TIDY_TRIES; c++) {
      var n = cardPlainPieces(c, top);
      if (n >= bestN) continue;
      tried += 1;
      var set = /** @type {any} */ (cardExactPick(w, pool, want + c, bound));
      if (set && set.length && set.length <= many) {
        best = set;
        bestN = n;
        if (n <= 1) break;
      }
    }
    return best;
  }

  /* The set a card of software 1.13 is paid with when no set comes to the price
   * exactly. Its change is made by the card, in four pieces at the most, cut
   * plainly (`cardOwnChangeCut`); what is more than that is made here, after the
   * swap, and written at the change tap: a second swap at the mint, and a part of
   * the change that leaves the card with the price as far as its day and its wait
   * are concerned. So among the sets that overpay least the one is taken whose
   * change is that few pieces, and only where no set that overpays a little more
   * is (an eighth of the price, at the least CARD_TIDY_MIN sats, and not past
   * CARD_REFILL_MOST) does the least of all stand, and the tail of its change take
   * the road after the swap.
   *
   * A deep drawer's refill (`cardRefillPick`) is not done for such a card: it
   * overpaid by CARD_REFILL or more so that the change, cut to the gaps in the
   * drawer, stocked its small sizes again. A plain cut stocks whatever sizes the
   * change happens to be made of, so the refill only made every payment's change
   * a few hundred sats; stocking the drawer is a top-up's job (`cardAdd`). */
  function cardPlainPick(w, pool, want, most, card, cheap, many) {
    var top = cardMaxPiece(w);
    var room = cardChangeRoom(w, card, cheap);
    var least = cardOverOf(w, cheap, want);
    var have = cardPlainPieces(least, top);
    // a change of one piece cannot be beaten; more than one is looked at again for a set that brings back fewer
    if (have <= 1) return cheap;
    var slack = Math.min(CARD_REFILL_MOST, Math.max(CARD_TIDY_MIN, Math.floor(want / 8)));
    return cardTidySet(w, pool, want, least + 1, least + slack, most, many, room, top, have) || cheap;
  }

  /* Change worth going back for, on a card with a deep drawer.
   *
   * A payment that no set of pieces makes exactly is one the drawer has run
   * short for: some small size is used up. Paid with the set that overpays
   * least, it brings back a sat or two, which is one piece; and the payment
   * after it is short again. Every one of those is a second tap, and the
   * wait for the mint before it.
   *
   * So where the least there is to overpay is less than CARD_REFILL, the set
   * taken is one that overpays by that much (and by no more than
   * CARD_REFILL_MOST), in as few pieces as do it: its change is cut to fill
   * the drawer's small sizes (`cardChangeCut`), and the next several payments
   * are exact again. A second tap every several payments, where it was every
   * other one.
   *
   * It does not make money: what comes back is what the larger piece was
   * worth over the price, and a card whose small pieces are spent pays from
   * its large ones, with change, about as often as it did before. A top-up
   * is what fills a drawer.
   *
   * The larger set may be one a card before 1.12 would make the payer wait for,
   * over a limit a till is not told. The card says so before it has signed
   * anything (`cardSignGroup`), and the payment is then made with the cheapest set
   * after all: that one is kept on the set as its `fallback`. A card of 1.12
   * waits by what leaves it, which is the same for both sets, and the cheapest
   * makes change too: it has no fallback (`cardTake`). */
  var CARD_REFILL = 256;
  var CARD_REFILL_MOST = 1024;
  function cardRefillPick(w, pool, want, most, card, cheap, many) {
    if (!cardIsDeep(card)) return cheap;
    var fee = swapFeeFor(w, cheap);
    if (!isFinite(fee) || fee < 0) fee = 0;
    var over = sumProofs(cheap) - fee - want;
    // nothing to bring back, or enough already
    if (!(over > 0) || over >= CARD_REFILL) return cheap;
    /* The fewest pieces that do it, and of those the cheapest: one larger
     * piece where the card has one. The cheapest set of any size got to the
     * amount with whatever small pieces were left, which are the ones the
     * change is wanted for. Where no set that few is within the bound, the
     * cheapest of any size. */
    var top = Math.min(most, want + CARD_REFILL_MOST);
    var full = /** @type {any} */ (cardFewestCover(w, pool, want + CARD_REFILL, top, null) || cardPickUnder(w, pool, want + CARD_REFILL, top));
    if (!full || !full.length || full.length > (many || CARD_ALL_MOST) || !(sumProofs(full) > sumProofs(cheap))) return cheap;
    full.fallback = cheap;
    return full;
  }

  /* The date a load is locked to (2.3, keys per load: each date is a key of the card's, and every load of one date is tied to the
   * others of it by the mint). A load takes again the date this phone took for this card's first load of the week, while that load
   * was less than a week ago (`cardWeekSecs`) and the date is still as far off as a load needs (`cardDateReuse`): top-ups share one
   * date for a week, and never longer. Otherwise a new date, a hold from now (`cardDateAhead`), well past the week. Only a date this
   * phone chose itself is taken again (`CARD_DATES`): another phone's was chosen in a week this phone cannot see. Undated pieces
   * (a card with no refund key) are all of the date 0 and need none of this.
   *
   * The card's clock and the load day are the card's own (`cardInfoOf`: `now`, `windowStart`, `loadsLeft`); this is the phone's clock
   * alone, which only chooses how far off a date is. */
  var CARD_DATES = 'foxy.flashcard.dates';
  function cardWeekSecs() { var h = cardHoldSecs(); return h === CARD_HOLD_DEFAULT ? 7 * 24 * 3600 : Math.max(1, Math.round(h * 7 / 14)); }
  function cardDatesAll() {
    var o = load(CARD_DATES, {});
    return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
  }
  function cardDateFor(card) {
    var now = Math.floor(Date.now() / 1000);
    var fresh = now + cardDateAhead();
    if (!cardIsAll(card)) return fresh;
    var mine = cardDatesAll()[card.key] || {};
    var best = 0;
    Object.keys(mine).forEach(function (d) {
      var D = Number(d), first = Number(mine[d]) || 0;
      // first used less than a week ago (and not in this phone's future), and still as far off as a load needs
      if (D >= now + cardDateReuse() && first <= now + 60 && now - first < cardWeekSecs() && D > best) best = D;
    });
    return best || fresh;
  }
  /* A date this phone has locked a load for this card to, with when it first did: kept until it has passed. Best kept: a note that
   * is lost costs a new date, and nothing else. */
  function cardDateTaken(cardKey, date) {
    var D = Number(date) || 0;
    if (!D) return;
    var now = Math.floor(Date.now() / 1000);
    var all = cardDatesAll();
    var mine = all[cardKey] && typeof all[cardKey] === 'object' ? all[cardKey] : {};
    Object.keys(mine).forEach(function (d) { if (Number(d) < now) delete mine[d]; });
    if (!mine[D]) mine[D] = now;
    all[cardKey] = mine;
    try { save(CARD_DATES, all); } catch (e) {}
  }

  /* The sizes of the outputs the card is asked to make for itself (software
   * 1.12) of a payment's `back`, the pieces' worth over the price and the mint's
   * fee, in no more pieces than the card keeps openings for (CARD_CHANGE_MOST),
   * the places it will have, and the outputs a request to the mint takes beside
   * this phone's own. A change that is more pieces than that gives the largest of
   * them; what is left is made here, after the swap, the way change was made
   * before 1.12 (`cardOweBack`). None where the card's outputs would not be of a
   * keyset the mint signs for: the card makes them in the keyset of its first
   * piece, which has to be the one in use. Largest first.
   *
   * A card of 1.12 is asked for up to eight, cut as its change always was, to fill
   * the gaps in the drawer it will then have (`cardChangeFor`). A card of 1.13 is
   * asked for FOUR at the most (CARD_CHANGE_PIECES), the four largest of the powers
   * of two the amount is made of (`cardLadder`, `plain`): each piece is about half
   * a second of the first tap, which change may add two seconds to and no more. */
  /* (2.3) The keyset the card makes it in is named to it (SPEND_ALL_CHANGE, `cardChangeKeyset`): the mint's in use, which need not be the
   * pieces' own (a mint that has moved on since they were loaded). None at all where that keyset is not one the card was taught, or the
   * mint does not prove its signatures (`cardMintProves`): change the card can never put on is never made. */
  function cardOwnChangeCut(w, card, group, back) {
    var inUse = cardChangeKeyset(w, card, group);
    if (!inUse) return [];
    var room = cardChangeRoom(w, card, group);
    if (!(room >= 1)) return [];
    var except = group.map(function (p) { var parts = cardSecretParts(p.secret); return parts ? parts.nonce : ''; });
    if (cardIsShaped(card)) return cardLadder(back, 64, cardMaxPiece(w), null, true).denominations.slice(0, room);
    return cardChangeFor(back, room, cardMaxPiece(w), cardHeldAmounts(card, except), cardIsDeep(card), cardDepthFor(card)).slice(0, room);
  }

  /* The keyset a payment's change is made in by the card: the mint's in use (this phone's outputs are in it), of the pieces' unit, and one
   * the card holds and was taught (its table, `cardKeysetTaught`; where the table was not read, one the pieces are in, which the card holds,
   * and SPEND_ALL_CHANGE says the rest, `cardChangeRefusal`). '' where none: the change is made here after the swap (`cardOweBack`). */
  function cardChangeKeyset(w, card, group) {
    var inUse = '';
    try { inUse = String(w.getOutputKeyset().id).toLowerCase(); } catch (e) { inUse = ''; }
    if (!inUse || !group.length || !cardMintProves(w)) return '';
    /* (3.0, the card program's D206: a reader asks the card for change only at a mint it knows to list NUT-12 and NUT-09, so that a
     * change signature with no proof can be asked for again by its B_; at any other the change is made here) */
    if (cardIs30(card) && !cardMintRestores(w)) return '';
    var at = mintOf(w), sets = keysetsOf(at, w);
    var u = keysetUnit(at, inUse, w, sets);
    if (!u || !group.every(function (p) { return keysetUnit(at, String(p.id), w, sets) === u; })) return '';
    var taught = cardKeysetTaught(card, cardShortId(inUse));
    if (taught === false) return '';
    if (taught === null && !group.every(function (p) { return String(p.id).toLowerCase() === inUse; })) return '';
    return inUse;
  }

  /* ---- change only where the mint proves its signatures (NUT-12) ----------------------------------------------------------------
   *
   * The card puts a piece of its own change on only with the mint's proof of the signature (LOAD_CHANGE checks it), so change made at a
   * mint that gives none could never go on. The card is asked to make change only at a mint whose info says it proves them (NUT-12) and
   * that this phone has not seen answer without a proof: in this session, for pieces of its own (`dleqQuiet`, by the mint the pieces
   * are of), or in the last week, for a card's change in this phone's own swap (`cardNoProofNote`, kept). Elsewhere a till pays with
   * exact pieces, or makes the change itself. */
  var CARD_NO_PROOF = 'foxy.flashcard.noproof';
  // how long the note holds: a mint that answered one swap with no proof is asked for no card change for a week, then asked again
  var CARD_NO_PROOF_MS = 7 * 24 * 3600 * 1000;
  // the notes still in force, each the time it was made (one older than a week, or from a clock ahead, is let go)
  function cardNoProofAll() {
    var o = load(CARD_NO_PROOF, {});
    var all = (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
    var now = Date.now(), out = /** @type {Object<string, number>} */ ({});
    Object.keys(all).forEach(function (m) {
      var at = Number(all[m]) || 0;
      if (at > 0 && at <= now && now - at < CARD_NO_PROOF_MS) out[m] = at;
    });
    return out;
  }
  function cardNoProofNote(mint) {
    var m = canonicalMint(mint || '');
    if (!m) return;
    var all = cardNoProofAll();
    if (all[m]) return;
    all[m] = Date.now();
    console.warn('[foxy] card: ' + hostOf(m) + ' signed a card\u2019s change with no proof; no card is asked to make change there again');
    try { save(CARD_NO_PROOF, all); } catch (e) {}
  }
  /* Whether the mint lists NUT-09 (the signatures it gave, asked for again by their blinded messages) in its info. */
  function cardMintRestores(w) {
    var info = null;
    try { info = (w && typeof w.getMintInfo === 'function') ? w.getMintInfo() : null; } catch (e) { info = null; }
    var nuts = (info && info.nuts) || {};
    var n9 = nuts['9'] || nuts[9];
    return !!(n9 && n9.supported === true);
  }
  function cardMintProves(w) {
    var info = null;
    try { info = (w && typeof w.getMintInfo === 'function') ? w.getMintInfo() : null; } catch (e) { info = null; }
    var nuts = (info && info.nuts) || {};
    var n12 = nuts['12'] || nuts[12];
    if (!n12 || n12.supported !== true) return false;
    var at = mintOf(w);
    if (dleqQuiet[hostOf(at)]) return false;
    return !cardNoProofAll()[canonicalMint(at)];
  }

  /* What a refusal of the card's own change means, in one place: 'plain' where the payment is begun again with no change made by the card.
   * At SPEND_ALL_CHANGE: no opening free, 6A84; a keyset it was not taught, 6A9F, or of another unit, 6A9B; no room in the card's day of
   * loads for this change and the change before it, 6A8F. Anything else there is thrown. At SPEND_ALL_SIGN (`atSign`, a payment with the
   * card's change in it): 6A8F, the day of loads asked again before the card signs, is 'plain' too, and '' is anything else (SIGN's own
   * refusals, said where SIGN is asked). The card has signed nothing, and gave the payment up. Begun again with no card change, a 6A8F
   * at SIGN is the day's limit and nothing else. */
  function cardChangeRefusal(sw, atSign, card) {
    // (3.0, D224: 6AA0 at SIGN is a payment that makes the card's change in a shape that leaves no record; begun again with none)
    if (atSign) return (sw === '6a8f' || (sw === '6aa0' && cardIs30(card))) ? 'plain' : '';
    if (sw === '6a84' || sw === '6a9f' || sw === '6a9b' || sw === '6a8f') return 'plain';
    throw cardRefused(sw, 'to make its change');
  }

  /* How many pieces of change the card is asked to make for a payment of `signed`
   * pieces: what it is asked for at most (CARD_CHANGE_PIECES, by its software), and
   * the openings it keeps, the places it will have and the outputs a request to the
   * mint takes beside this phone's own bound that. */
  function cardChangeRoom(w, card, signed) {
    var except = (signed || []).map(function (p) { var parts = cardSecretParts(p.secret); return parts ? parts.nonce : ''; });
    return Math.min(cardIsShaped(card) ? CARD_CHANGE_PIECES : CARD_CHANGE_PIECES_BEFORE, CARD_CHANGE_MOST, cardRoomFor(card, except),
                    Math.max(0, mintArrayCap(w) - CARD_OUTPUTS_MOST));
  }

  /* The pieces a change of `sats` is cut into plainly (`cardLadder`'s `plain`): one for each
   * power of two it is made of, none above the mint's largest (`top`). */
  function cardPlainPieces(sats, top) {
    return cardLadder(sats, 64, top, null, true).denominations.length;
  }

  /* Have the card sign once for `group`. Resolves { plan, signed }: the pieces
   * in the swap's order, the first with the signature. `note` is what the
   * payment is for ({ want, all, memo, own }), kept with the asking; `own`: the
   * card is asked to make its own change (`cardOwnChangeCut`), and `plain`
   * says it is not this time (it had no opening free for it).
   *
   * The conversation is the pieces (BEGIN), this phone's outputs, the card's
   * own change one output a command, and then the signature. The row of the
   * swap holds the sizes of the card's change before the card is asked for
   * anything, and each blinded message as the card answers it: the signature is
   * over every one, and must never exist without the row having them. */
  function cardSignGroup(t, card, w, group, progress, note, other, plain) {
    var slotOf = {};
    group.forEach(function (p) { slotOf[p.secret] = p.slot; });
    // how long each part took, for one line of the log: times and counts and nothing else
    var began = Date.now(), last = began, took = [], waited = false;
    var mark = function (name) { var now = Date.now(); took.push(name + ' ' + (now - last)); last = now; };
    var wantN = Math.round(Number(note && note.want) || 0);
    var split = (note && note.own && !plain && !note.all && wantN > 0)
      ? function (back) { return cardOwnChangeCut(w, card, group, back); } : null;
    var exact = !!(note && note.exact && !note.all && wantN > 0);
    /* A card whose payments are held to the claim rules (`cardKeepsClaims`): from SIGN on, the payment is let go only on a nothing-burned
     * word with its pieces read unspent in this tap, and even then its claim is kept (`cardClaimAfterSign`). `lastSign`: what the last
     * SIGN was answered, its status word, or 'wait' for a "not yet". */
    var claims = cardKeepsClaims(card), lastSign = '';
    /* (`note.burn`: pieces the mint has spent, signed for over an output nobody holds and never sent, `cardBurnPlan`; nothing about it is
     * written down, since there is nothing to swap and nothing to ask the card for again) */
    var burn = !!(note && note.burn);
    /* Every piece's secret under the card's keys for its date (2.3), and all of one date: a piece chosen with none yet is made whole first
     * (`cardFill`), and a set that is not so is never put to the card. */
    var date0 = -1;
    var keyedOk = group.every(function (p) {
      var parts = cardSecretParts(p && p.secret);
      if (!parts || !cardLockedHere(card, parts)) return false;
      if (date0 < 0) date0 = parts.date || 0;
      return (parts.date || 0) === date0;
    });
    if (!keyedOk) return Promise.reject(cardError('refused', 'The card\u2019s keys for those pieces are not known here, so nothing was asked of it.', { sw: '' }));
    /* (where the card is to make change, its pieces being worth more than the price, and its table was not read in this tap: read first,
     * for the keysets it was taught, before anything is begun, `cardChangeKeyset`) */
    var tableFirst = (split && !Array.isArray(card.keysets) && sumProofs(group) > wantN) ? t.want(cardCommand(CARD_INS.card, 2, '', 0), 'to give its table of keysets').then(function (d) {
      card.keysets = cardTableOf(d).list;
    }, function (e) { if (e && e.card === 'gone') throw e; }) : Promise.resolve();
    return tableFirst.then(function () {
      return burn ? cardBurnPlan(group)
                  : cardSwapPlan(w, group, Object.assign(split ? { want: wantN, split: split, exact: exact } : (exact ? { want: wantN, exact: true } : {}),
                                                         // (a holder's own taking-off: six outputs at the most, `CARD_OUTPUTS_FEW`)
                                                         (note && note.lift) ? { few: true } : {}));
    }).then(function (plan) {
      mark('set out');
      var slots = plan.inputs.map(function (p) { return slotOf[p.secret]; });
      var first0 = cardSecretParts(plan.inputs[0].secret);
      plan.changeInfo = { card: card.key, forHash: 'card-' + plan.id, date: first0 ? first0.date : 0, mint: canonicalMint(mintOf(w)) };
      // said in the log: how the change is made and split, and what is left of it for the second swap
      if (note && note.own && !note.all && plan.net > wantN) {
        var tail = plan.net - wantN - plan.cardChange;
        console.log('[foxy] card: ' + (plan.change.length
          ? 'the card makes ' + plan.cardChange + ' sats of the change itself, in ' + plan.change.length + ' piece' + (plan.change.length === 1 ? '' : 's')
            + ' (' + plan.change.map(function (c) { return c.amount; }).join(' + ') + ')'
          : 'no change is asked of the card')
          + (tail > 0 ? '; ' + tail + ' sat' + (tail === 1 ? '' : 's') + ' more ' + (tail === 1 ? 'is' : 'are') + ' made here after the swap, at the change tap' : ''));
      }
      /* (3.0, the card program's D224: a payment that makes the card's own change is refused 6AA0 at SIGN where it names more than 32
       * pieces or more than 16 outputs, the card's change among them. Such a shape is not asked for: the payment is begun again with
       * the change made here, as for a card with no opening free, before anything is written or sent. Refused on the road the card's own
       * refusals take (`failed`, below), which begins it again; thrown here, ahead of that road, it ended the payment.) */
      if (cardIs30(card) && plan.change && plan.change.length
          && (plan.inputs.length > CARD_RECORD_IN_MOST || plan.outputs.length + plan.change.length > CARD_RECORD_OUT_MOST)) {
        var shapeNo = /** @type {any} */ (new Error('the card makes no change in a payment of this shape (6aa0)')); shapeNo.cardNoOpening = true; shapeNo.sw = '6aa0';
        return Promise.reject(shapeNo).then(null, function (e) { return failed(e); });
      }
      /* Written down before the card is asked. From SIGN on, what the card did
       * is not known until it answers, and this row is what its next tap is
       * read against. */
      if (!burn) cardSwapWrite(plan, { card: card.key, proofs: plan.inputs, want: wantN,
                            all: !!(note && note.all), memo: String((note && note.memo) || ''), at: Date.now(),
                            // its pieces proved with the mint's proofs before it was asked, with no route (`cardOfflineProve`)
                            proved: !!(note && note.proved) });
      try { if (typeof progress === 'function') progress({ step: 'signing', i: 1, n: 1, all: true }); } catch (e) {}
      var asked = false;
      /* From here the card's signature cannot be had again: what follows it is what the store's reserve is for (`storeStep`). The row
       * above is written before it, and a row that does not land asks the card for nothing. */
      storeStep('card');
      /* P1 bit 1: this phone builds every piece's secret with the card's keys for its date (2.3). The answer is what the pieces come to,
       * t of their date and the refund key for it, 69 bytes, and both keys are held to the secrets the swap was set out with: a card
       * whose keys are not those is asked nothing more, and nothing is spent (the payment begun is given up). */
      // (the pieces' unit, by the card's table: the other unit than its record's, a view in that unit's included (`cardInUnit`'s
      // `recordUnit`), is begun with bit 0, this phone reading units)
      var ru0 = card.recordUnit || ((card.record && card.record.unit === 'usd') ? 'usd' : 'sat');
      var ks0 = String((plan.inputs[0] && plan.inputs[0].id) || '').toLowerCase().slice(0, 16);
      var pu0 = (card.table && card.table.of && card.table.of[ks0]) || ru0;
      var beginP1 = CARD_BEGIN_KEYED | (pu0 !== ru0 ? CARD_BEGIN_UNITS : 0);
      return t.want(cardCommand(CARD_INS.begin, beginP1, slots.map(cardByte).join(''), 0x45), 'to take the pieces of a payment').then(function (d) {
        if (!cardHexOk(d, 69) || cardU32(d, 0) !== plan.sum) throw cardError('refused', 'The card does not hold what it said it holds.', { sw: '' });
        /* (held first to this phone's secret for the card, where it holds one: keys that are not its own end the tap, `cardKeysSaid`; and
         * learnt by nothing: what one payment's BEGIN says is that payment's, and a load is never locked to it) */
        var said = cardKeysSaid(card, date0, d.substr(8, 64), d.substr(72, 66));
        if (!plan.inputs.every(function (p) { var parts = cardSecretParts(p.secret); return !!parts && parts.key === said.key && (parts.date ? parts.refundKey === said.refund : !parts.refundKey); })) {
          throw cardError('refused', 'The card\u2019s keys for those pieces are not the ones this phone has, so nothing was asked of it.', { sw: '' });
        }
        mark(slots.length + ' pieces');
        var walk = Promise.resolve();
        // six to a command: 37 bytes each
        for (var at = 0; at < plan.outputs.length; at += 6) {
          (function (some) {
            walk = walk.then(function () {
              return t.want(cardCommand(CARD_INS.outputs, 0, some.map(function (o) { return cardU32Hex(o.amount) + o.B_; }).join('')), 'to take where a payment goes');
            });
          })(plan.outputs.slice(at, at + 6));
        }
        return walk;
      }).then(function () {
        mark(plan.outputs.length + ' outputs');
        /* The card's own change, one command for each output, after all of
         * this phone's (it takes none after its own). It is told the amount and
         * answers the blinded message it made; that is what goes in the swap
         * and in the message it signs. A blinded message that is no point at
         * all would only be refused by the mint after the card had signed, so
         * it is looked at here. */
        return plan.change.reduce(function (chain, c, k) {
          return chain.then(function () {
            /* Said before the card is asked, so the line is up for the whole of its work on this piece (about half a
             * second of it over NFC): with several pieces that was seconds of a sheet that said nothing, and the holder
             * took the card away. */
            try { if (typeof progress === 'function') progress({ step: 'change', i: k + 1, n: plan.change.length }); } catch (e) {}
            /* The card is told the mint's key for the amount too, and keeps it: its change can then be loaded only as the mint's
             * real signature under that key (LOAD_CHANGE). The key is the keyset's own, compressed. */
            var ks = keysetFor(w, plan.keyset);
            var K = ks && ks.keys ? String(ks.keys[String(c.amount)] || '').toLowerCase() : '';
            if (!/^0[23][0-9a-f]{64}$/.test(K)) throw cardError('refused', 'The mint\u2019s key for this change is not known here.', { sw: '' });
            // (and the keyset the mint signs it in, which the card was taught: 45 bytes, `cardChangeKeyset`)
            var data = cardU32Hex(c.amount) + K + cardShortId(plan.keyset);
            return t.ask(cardCommand(CARD_INS.change, 0, data, 33));
          }).then(function (r) {
            if (r.sw !== '9000' && cardChangeRefusal(r.sw) === 'plain') {
              var full = /** @type {any} */ (new Error('the card makes no change in this payment (' + r.sw + ')')); full.cardNoOpening = true; full.sw = r.sw; throw full;
            }
            var good = cardHexOk(r.data, 33) && /^0[23]/.test(r.data);
            if (good) { try { window.CashuTS.pointFromHex(r.data); } catch (eP) { good = false; } }
            if (!good) throw cardError('refused', 'The card did not make its change as it should.', { sw: '' });
            c.B_ = r.data;
            // in the row before the card is asked for anything else
            cardSwapAmend(plan);
          });
        }, Promise.resolve());
      }).then(function () {
        if (plan.change.length) { cardSealPlan(plan); cardSwapAmend(plan); mark(plan.change.length + ' change'); }
        /* SIGN, and SIGN again while the card says it is waiting (two bytes:
         * "not yet"). Nothing is burned until the last of them, so a card that
         * leaves in the wait has signed nothing, and is known to have signed
         * nothing because the card itself said more were to come. Only the
         * SIGN that may be the signing one is not known about if its answer
         * is lost. */
        /* The card does not say how many are to come (that would say what its
         * limit is), so every SIGN may be the one that signs, and a card that
         * leaves in the wait is asked about at its next tap like any other
         * (`cardAskedBack`: its pieces are still on it, and it never signed).
         * A wait longer than anybody holds a card is given up here, with
         * nothing signed: the last answer was "not yet", and nothing more is
         * asked. The day's limit is held at the first SIGN from 1.12 (it was
         * at BEGIN): a refusal there gives the payment up, and its row with it. */
        var polls = 0, since = Date.now();
        var again = function () {
          asked = true;
          return t.ask(cardCommand(CARD_INS.signAll, 0, '', 64)).then(function (r) {
            lastSign = (r.sw === '9000' && cardHexOk(r.data, 2)) ? 'wait' : r.sw;
            /* 6A94: the card has a PIN, was shown none, and the no-PIN allowance does not cover this payment (or there is none).
             * It signed nothing and gave the payment up, as it does for a limit: this one's row goes with it (below), and the
             * person is asked for the PIN and taps again. */
            if (r.sw === '6a94') throw cardError('pin-needed', 'Card needs PIN entered.', { sw: r.sw, need: plan.leaves, sheetText: CARD_PIN_SHEET });
            /* 6A9E (1.25): the no-PIN total for this window is used up. The same payment goes with the PIN: it is a PIN ask like 6A94's,
             * said for what it is (`limitReached`: LIMIT REACHED. ENTER PIN.). */
            if (r.sw === '6a9e') throw cardError('pin-needed', 'Limit reached, enter PIN.', { sw: r.sw, need: plan.leaves, limitReached: true, sheetText: CARD_PIN_SHEET });
            // (the day of loads with no room for the card's change, asked again before it signs: begun again with none, `cardChangeRefusal`)
            if (r.sw !== '9000' && (plan.change || []).length && cardChangeRefusal(r.sw, true, card) === 'plain') {
              var noRoom = /** @type {any} */ (new Error('the card makes no change in this payment (' + r.sw + ')')); noRoom.cardNoOpening = true; noRoom.sw = r.sw; throw noRoom;
            }
            if (r.sw !== '9000') throw cardRefused(r.sw, 'to sign for a payment');
            return r.data;
          }).then(function (d) {
            if (!cardHexOk(d, 2)) return d;
            /* Not yet, at the first asking, and there is a cheaper set that
             * pays (`other`: this one was chosen for the change it brings
             * back, `cardRefillPick`). The card has signed nothing and said
             * so; the payer is not made to wait for change. */
            /* (1.25: every payment answers "not yet" for its floor first, `waitFloor`, less two for every three outputs of change; only a
             * wait past the floor says the limit was passed, so that is the asking a cheaper set is turned to at) */
            var floorWaits = (card && card.info && Number(card.info.waitFloor) > 0)
              ? Math.max(0, Math.round(Number(card.info.waitFloor)) - Math.floor(2 * ((plan.change || []).length) / 3)) : 0;
            if (polls === floorWaits && other && other.group && other.group.length) {
              if (!claims) { asked = false; cardSwapDrop(plan.id); }
              var turn = /** @type {any} */ (new Error('a cheaper set'));
              turn.cardOther = true;
              throw turn;
            }
            if (polls === 0) mark('first wait');
            waited = true;
            polls += 1;
            // (and in time: CARD_WAIT_MOST, or the wait this phone worked out for the payment where that is longer, with room)
            var waitSecs = Math.max(CARD_WAIT_MOST, cardWaitSeconds(Number(card && card.waitSigns) || 0)) + 5;
            var pollsMost = Math.max(CARD_WAIT_POLLS, (Number(card && card.waitSigns) || 0) + 4);
            if (polls > pollsMost || (Date.now() - since) / 1000 > waitSecs) {
              if (!claims) { asked = false; cardSwapDrop(plan.id); }
              throw cardError('tap-limit', 'This card would have to be held longer than a tap lasts to pay this. Take it in smaller parts.',
                              { paced: true, hidden: true, wait: Math.round((Date.now() - since) / 1000), need: plan.leaves });
            }
            /* `sum` and `want`: what leaves the card (the pieces, less the change it made for itself) and what is being paid, so the screen can
             * say which of the two the wait is for. `making`: the first limit's worth of waiting, of a payment in which the card made change,
             * which is what a payment within the limit waits for, and a payment over it too: the card does not say which, and it is said for
             * what it may be until it goes on past that. A card of 1.13 does not wait for change, only for the limit, and says so: the work of
             * making it is said as it is done (`progress`, `change`, above). */
            try { if (typeof progress === 'function') progress({ step: 'waiting', over: (typeof card !== 'undefined' && card && card.info && card.info.waitOver) || 7, more: (typeof card !== 'undefined' && card && card.info && card.info.waitMore) || 3, floor: (typeof card !== 'undefined' && card && card.info && card.info.waitFloor) || 0, polls: polls, seconds: Math.max(1, Math.round((Date.now() - since) / 1000)),
                                                                sum: plan.leaves, want: wantN, making: false }); } catch (e) {}
            return again();
          });
        };
        return again();
      }).then(function (sig) {
        var holds = function (s) {
          var f = /** @type {any} */ ({ id: plan.inputs[0].id, amount: plan.inputs[0].amount, secret: plan.inputs[0].secret, C: plan.inputs[0].C,
                                        witness: JSON.stringify({ signatures: [s] }) });
          try { return cardHexOk(s, 64) && window.CashuTS.isP2PKSpendAuthorised(f, undefined, plan.message) === true; } catch (e) { return false; }
        };
        if (!holds(sig) && claims) {
          /* (claims: a signature that does not hold may still be the card's, damaged on the way; the card is asked for this payment's
           * own by its digest at once, and where that does not hold either, the payment is kept as asked: never let go) */
          return cardAgainByDigest(t, plan.digest).then(function (again2) {
            if (!holds(again2)) { var keep = /** @type {any} */ (new Error('a signature that does not hold')); keep.cardKeep = true; throw keep; }
            return again2;
          }, function (eA) { if (eA && eA.card === 'gone') throw eA; var keep2 = /** @type {any} */ (new Error('asked again, not had')); keep2.cardKeep = true; throw keep2; });
        }
        return sig;
      }).then(function (sig) {
        var first = /** @type {any} */ ({ id: plan.inputs[0].id, amount: plan.inputs[0].amount, secret: plan.inputs[0].secret, C: plan.inputs[0].C,
                                          witness: JSON.stringify({ signatures: [sig] }) });
        var good = false;
        try { good = cardHexOk(sig, 64) && window.CashuTS.isP2PKSpendAuthorised(first, undefined, plan.message) === true; } catch (e) { good = false; }
        if (!good) {
          cardSwapDrop(plan.id);
          throw cardError('bad-signature', 'The card’s signature for this payment was not good. Nothing more was asked of it.');
        }
        // a signature good for its key is the card proving it holds that key: nothing in this session asks it to again
        cardProvedHere(t.link, card.key);
        // and a payment signed in this time in the field: the card makes the next one wait (software 1.13, `cardPaid`)
        if (t.link && t.link.one) t.link.one.paid = (Number(t.link.one.paid) || 0) + 1;
        mark(waited ? 'waits and signature' : 'signature');
        try { console.log('[foxy] card: signed in ' + (Date.now() - began) + ' ms (' + took.join(', ') + ')'); } catch (eL) {}
        betaStep('card.pay.sign', began, 'ok', { counts: { inputs: plan.inputs.length }, card: betaCardSoftware(card.info && card.info.version) });
        return { plan: plan, signed: [first].concat(plan.inputs.slice(1)) };
      }, function (e) {
        if (!(claims && asked)) return failed(e);
        /* Claims (`cardKeepsClaims`): SIGN has gone out, and the card may have signed. Gone, or a signature not had: kept as asked. A
         * nothing-burned word (or a "not yet" given up here): let go only where this tap's read of the payment's own places shows every
         * piece unspent, and then its claim is kept (`cardClaimKeep`) and asked for by its digest at the card's later taps; otherwise
         * kept as asked. Anything else: kept as asked. */
        var kept = function () {
          throw cardError('interrupted', 'The card was taken away as it was signing. Nothing is paid yet: tap it again to finish.',
                          { owed: plan.sum, held: plan.sum, want: wantN, resumable: true, made: false });
        };
        if (!e || e.card === 'gone' || e.cardKeep) return kept();
        var word = (e.cardOther || e.card === 'tap-limit') ? 'wait' : lastSign;
        if (word !== 'wait' && !CARD_NOTHING_BURNED[word]) return kept();
        return cardPiecesUnspent(t, plan.inputs, slotOf).then(function (unspent) {
          if (!unspent) return kept();
          cardClaimKeep(plan.id);
          try { console.log('[foxy] card: a payment it may have signed was given up (' + word + ') with its pieces read unspent; its claim is kept'); } catch (eL) {}
          return failed(e);
        }, function () { return kept(); });
      });
      function failed(e) {
        // the card would have waited, and there is a cheaper set: that one, with nothing asked of this one
        if (e && e.cardOther && other) {
          try { console.log('[foxy] card: it would wait for ' + plan.leaves + ' sats; paid with ' + sumProofs(other.group) + ' instead'); } catch (eL) {}
          return Promise.resolve(typeof other.fill === 'function' ? other.fill() : null).then(function () {
            return cardSignGroup(t, card, w, other.group, progress, note);
          });
        }
        /* The card has no opening free for its change (the openings of change
         * not yet written back count, and eight is all it keeps), and gave the
         * payment up. It is made again, with the change made here after the
         * swap as it was before 1.12; the plan's counters are left unused. */
        if (e && e.cardNoOpening) {
          cardSwapDrop(plan.id);
          try { console.log('[foxy] card: it makes no change in this payment (' + (e.sw || '6a84') + (e.sw === '6a8f' ? ': no room for it in the card’s loads today' : ': no opening free, or a keyset it was not taught') + '); the payment is begun again, with the change made here'); } catch (eL) {}
          // (a keyset it says it was not taught is not named to it again in this time in the field)
          if (e.sw === '6a9f') { var ks0 = cardShortId(w.getOutputKeyset && w.getOutputKeyset().id); (card.keysets || (card.keysets = [])).forEach(function (x) { if (x.keyset === ks0) x.keys = false; }); }
          return cardSignGroup(t, card, w, group, progress, note, other, true);
        }
        // given up in the wait (above): the asking is forgotten already, and the refusal is said as it is
        if (e && e.card === 'tap-limit') throw e;
        /* Gone with SIGN asked and no answer: it may have signed, and burned
         * the pieces as it did. The asking is kept, and its next tap here is
         * asked for that signature again (`cardAskedBack`). Anything else is a
         * card that signed nothing. */
        if (asked && e && e.card === 'gone') {
          throw cardError('interrupted', 'The card was taken away as it was signing. Nothing is paid yet: tap it again to finish.',
                          { owed: plan.sum, held: plan.sum, want: wantN, resumable: true, made: false });
        }
        cardSwapDrop(plan.id);
        throw e;
      }
    });
  }

  /* The PIN, then a signature for each group in turn (one, but for a whole
   * card taken off). `keep(signed, plan)` writes a group's row down as soon as
   * its signature is in hand, and answers it. Resolves { rows, signed }; if
   * the card leaves between two groups, the rows it did sign for are on the
   * error as `rows`, with their pieces as `signedAll`. */
  /* `burn`: groups of pieces the mint has spent, signed for after the others only so that the card lets them go (`cardBurnPlan`): no row
   * is kept for them and nothing is swapped. They are answered apart, as `burned`, and are never among `signed`. */
  function cardSignAll(t, card, w, groups, pinHex, lift, progress, keep, note, other, burn) {
    var rows = [], signedAll = [], burned = [];
    var spentGroups = Array.isArray(burn) ? burn : [];
    return cardUnderPin(t, card, pinHex, lift, function () {
      var walk = Promise.resolve();
      groups.forEach(function (group) {
        walk = walk.then(function () {
          // `other`: a cheaper set for a payment of one signature, should the card make this one wait
          return cardSignGroup(t, card, w, group, progress, note, groups.length === 1 && !spentGroups.length ? other : null).then(function (got) {
            rows.push(keep(got.signed, got.plan));
            signedAll = signedAll.concat(got.signed);
            cardSwapSettled(got.plan.id);
          });
        });
      });
      spentGroups.forEach(function (group) {
        walk = walk.then(function () {
          return cardSignGroup(t, card, w, group, progress, { all: true, burn: true }, null).then(function (got) {
            burned = burned.concat(got.signed);
            cardLetGoNote(card.key, got.plan.digest);
          });
        });
      });
      return walk.then(function () { return { rows: rows, signed: signedAll, burned: burned }; });
    }).then(null, function (e) {
      try { e.rows = rows; e.signedAll = signedAll; e.burned = burned; } catch (x) {}
      throw e;
    });
  }

  /* What became of signatures this phone asked this card for and never saw
   * (the card left as it signed). Pieces still on the card were never signed
   * for, and the asking is forgotten. Pieces gone from it were: the card is
   * asked for its last signature again, under its PIN, and where that is good
   * for what was asked the payment is in hand after all. Resolves those, as
   * [{ spec, signed }]. A signature that is not to be had (the card has signed
   * for something else since) leaves pieces nobody can spend until their date,
   * as a piece lost in the air always has. */
  function cardAskedBack(t, card, pinHex) {
    if (!cardIsAll(card)) return Promise.resolve([]);
    var mine = cardStore(CARD_SWAPS).filter(function (r) { return r && r.asked && r.asked.card === card.key; });
    if (!mine.length) return Promise.resolve([]);
    if (cardAsksByDigest(card)) return cardClaimsAsked(t, card, pinHex, mine);
    var onCard = {};
    (card.pieces || []).forEach(function (x) { if (x && x.nonce) onCard[x.nonce] = true; });
    var open = mine.filter(function (r) {
      var still = (r.asked.proofs || []).some(function (p) { var parts = cardSecretParts(p.secret); return !!(parts && onCard[parts.nonce]); });
      if (still) cardSwapDrop(r.id);
      return !still && (r.asked.proofs || []).length > 0;
    });
    if (!open.length) return Promise.resolve([]);
    return cardVerify(t, card, pinHex).then(function () {
      return t.ask(cardCommand(CARD_INS.again, 0, '', 64));
    }).then(function (r) {
      // asked with no PIN of a card that has one, and it wants it for this: the signature stays asked for, and the PIN is asked of the person
      if (r.sw === '6982' && !pinHex) throw cardError('pin-needed', 'Card needs PIN entered.', { sw: r.sw, again: true, sheetText: CARD_PIN_SHEET });
      var sig = r.sw === '9000' ? r.data : '';
      var found = [];
      open.forEach(function (row) {
        var good = false;
        /* (2.3, keys per load: the card signs a payment with d + t, under its key for the pieces' date, P + t·G, which the pieces' own
         * secret names; never with its key alone) */
        var signer = '';
        try { var p0parts = cardSecretParts(row.asked.proofs[0].secret); signer = (p0parts && p0parts.key) || ''; } catch (eS) { signer = ''; }
        try { good = cardHexOk(sig, 64) && /^0[23][0-9a-f]{64}$/.test(signer) && window.CashuTS.schnorrVerifyDigest(sig, bytesOfHex(row.digest), signer) === true; } catch (e) { good = false; }
        if (!good) {
          console.warn('[foxy] card: ' + sumProofs(row.asked.proofs) + ' sats it was asked to sign for are gone from it, and its signature for them is not to be had');
          cardSwapDrop(row.id);
          return;
        }
        var p0 = row.asked.proofs[0];
        var first = { id: p0.id, amount: p0.amount, secret: p0.secret, C: p0.C, witness: JSON.stringify({ signatures: [sig] }) };
        found.push({ spec: row, signed: [first].concat(row.asked.proofs.slice(1)) });
      });
      if (found.length) console.log('[foxy] card: a signature it gave as it was taken away is had again; that payment is in hand');
      return found;
    });
  }

  /* `cardAskedBack` for a card held to the claim rules (`cardKeepsClaims`): every payment asked of this card and not settled, kept as
   * asked or let go with its claim kept, is asked for by its own digest (SPEND_ALL_AGAIN P1 = 1), never by the card's last signature,
   * which may be another till's. A signature that holds is the payment in hand. "No such signature" (6A88) asked with the PIN given, or
   * of a card with no PIN, counts once for that tap.
   *
   * A claim whose pieces read gone from the card at this tap (the card burned them: it may have signed) is asked at every tap, never
   * aged: the card keeps the signatures of its last sixteen payments, and a claim asked only now and then can see its signature roll
   * out of that ring between two askings. Where P1 = 1 gives no signature for it (a card that could not store that payment's receipt
   * answers 6A88 to its digest and still gives the signature as its last, `SPEND_ALL_AGAIN` P1 = 0), P1 = 0 is asked once in the tap,
   * and its answer is taken only for a claim whose digest it verifies against, under that claim's own key. Asked with no PIN of a card
   * that has one, a 6A88 or 6982 says nothing, and the PIN is asked for (the sale is not paid a second time while its first may be
   * signed), for a claim let go as for any other: the holder may decline it, and nothing is paid.
   *
   * A claim whose pieces are all still on the card is aged (asked at every 2^min(N, 6)th tap after N "no such signature" answers), and
   * after CARD_CLAIM_ASKS of them it is asked no more and its taps are not counted: pieces still on the card were never signed for,
   * and a reader that plants claims (a SIGN it answered itself) costs a tap nothing for long. It is kept all the same; were its pieces
   * to go, it is asked again. At most CARD_CLAIMS_PER_TAP are asked in one tap, those whose pieces are gone first. Resolves
   * [{ spec, signed }] as `cardAskedBack`. */
  var CARD_CLAIM_ASKS = 6;
  function cardClaimsAsked(t, card, pinHex, mine) {
    var onCard = {};
    (card.pieces || []).forEach(function (x) { if (x && x.nonce) onCard[x.nonce] = true; });
    var unspentAll = function (r) {
      return (r.asked.proofs || []).length > 0 && (r.asked.proofs || []).every(function (p) { var parts = cardSecretParts(p.secret); return !!(parts && onCard[parts.nonce]); });
    };
    var conclusive = !!pinHex || !(card.info && card.info.pinSet);
    var found = [], needPin = false, missed = [], walk = cardVerify(t, card, pinHex);
    var signerOf = function (row) {
      try { var p0parts = cardSecretParts(row.asked.proofs[0].secret); return (p0parts && p0parts.key) || ''; } catch (eS) { return ''; }
    };
    var holds = function (row, sig) {
      var signer = signerOf(row);
      try { return cardHexOk(sig, 64) && /^0[23][0-9a-f]{64}$/.test(signer) && /^[0-9a-f]{64}$/.test(String(row.digest || '')) && window.CashuTS.schnorrVerifyDigest(sig, bytesOfHex(row.digest), signer) === true; } catch (e) { return false; }
    };
    var take = function (row, sig) {
      var p0 = row.asked.proofs[0];
      var first = { id: p0.id, amount: p0.amount, secret: p0.secret, C: p0.C, witness: JSON.stringify({ signatures: [sig] }) };
      // a claim kept under an id of its own goes back to its pieces' fingerprint, which the swap is found by (`cardSwapFor`)
      var spec = row;
      if (row.fp && row.id !== row.fp) {
        spec = Object.assign({}, row, { id: row.fp });
        delete spec.fp; delete spec.letGo;
        mustSave(CARD_SWAPS, cardStore(CARD_SWAPS).filter(function (x) { return !(x && (x.id === row.id || x.id === row.fp)); }).concat([spec]), true);
      }
      found.push({ spec: spec, signed: [first].concat(row.asked.proofs.slice(1)) });
    };
    /* Those whose pieces are gone first, then payments kept as asked before those let go, oldest first. Every claim still asked has its
     * tap counted, in one write. */
    var order = mine.slice().sort(function (a, b) {
      return (unspentAll(a) ? 1 : 0) - (unspentAll(b) ? 1 : 0) || (a.letGo ? 1 : 0) - (b.letGo ? 1 : 0) || (Number(a.at) || 0) - (Number(b.at) || 0);
    });
    var asked = [], counted = /** @type {Object<string, number>} */ ({}), anyCounted = false;
    order.forEach(function (row) {
      var still = unspentAll(row);
      if (still && (Number(row.noSig) || 0) >= CARD_CLAIM_ASKS) return;
      var taps = (Number(row.taps) || 0) + 1, every = still ? Math.pow(2, Math.min(Number(row.noSig) || 0, 6)) : 1;
      if (asked.length < CARD_CLAIMS_PER_TAP && taps % every === 0) asked.push(row);
      counted[row.id] = taps;
      anyCounted = true;
    });
    if (anyCounted) mustSave(CARD_SWAPS, cardStore(CARD_SWAPS).map(function (x) { return x && counted[x.id] ? Object.assign({}, x, { taps: counted[x.id] }) : x; }), true);
    asked.forEach(function (row) {
      walk = walk.then(function () {
        if (!/^[0-9a-f]{64}$/.test(String(row.digest || ''))) return null;
        return t.ask(cardCommand(CARD_INS.again, 1, String(row.digest), 64));
      }).then(function (r) {
        if (!r) return;
        if (r.sw === '9000' && holds(row, r.data)) { take(row, r.data); return; }
        var still = unspentAll(row);
        // no signature by its digest for a payment whose pieces are gone: P1 = 0 is asked once, below
        if (!still) missed.push(row);
        if ((r.sw === '6a88' && conclusive) || (r.sw === '6982' && conclusive)) {
          // (counted for the aging alone: a count of "no such signature" ends nothing, since any device can answer it)
          var asks = (Number(row.noSig) || 0) + 1;
          mustSave(CARD_SWAPS, cardStore(CARD_SWAPS).map(function (x) { return x && x.id === row.id ? Object.assign({}, x, { noSig: asks, lost: !still }) : x; }), true);
          if (!still) console.warn('[foxy] card: ' + sumProofs(row.asked.proofs) + ' it was asked to sign for are gone from it and its signature for them is not to be had yet; kept, and asked again at its next tap');
          return;
        }
        if (!still && (r.sw === '6a88' || r.sw === '6982')) needPin = true;
      });
    });
    walk = walk.then(function () {
      if (!missed.length) return null;
      // the card's last signature (P1 = 0), taken only where it verifies against a claim's own digest and key
      return t.ask(cardCommand(CARD_INS.again, 0, '', 64)).then(function (r) {
        if (r.sw !== '9000') return;
        missed.forEach(function (row) {
          if (!holds(row, r.data)) return;
          take(row, r.data);
          console.log('[foxy] card: a payment it did not keep the receipt of gave its signature as its last; that payment is in hand');
        });
      });
    });
    return walk.then(function () {
      if (found.length) console.log('[foxy] card: a signature it gave as it was taken away is had again; that payment is in hand');
      if (needPin && !found.length) throw cardError('pin-needed', 'Card needs PIN entered.', { sw: '6a88', again: true, sheetText: CARD_PIN_SHEET });
      return found;
    });
  }

  /* ---- a card reset (software 1.17): what is checked first, and what is forgotten after ----------------------------------------
   *
   * The card wipes everything it keeps, and some of that is the only record of money: the openings of the change it made for itself
   * (the nonce and blinding factor the mint's signatures are unblinded with) and the signature it would give again. This phone keeps
   * rows of money made for the old key, which nothing can write to the card again. So before it resets a card this phone looks at
   * what is open, and says so (`unsettled`) rather than lose it; the owner's `abandon` is the way to give that money up. */

  /* What is open for this card, from this phone's own rows: { owed, due, asked, held, unit, amount, sats }, counts of each and what
   * the owed and due rows come to, in the card's unit (`sats` the same for a bitcoin card's, 0 for a dollar card's). */
  function cardOpenRows(key, cardUnit) {
    var owed = cardStore(CARD_OWED).filter(function (r) { return r && r.card === key; });
    var due = cardStore(CARD_DUE).filter(function (d) { return d && d.card === key; });
    var asked = cardStore(CARD_SWAPS).filter(function (r) { return r && r.asked && r.asked.card === key; });
    var held = cardStore(CARD_TAKEN).filter(function (r) { return r && r.resume && r.card === key; });
    var all = owed.concat(due);
    var unit = cardUnit ? (unitOf(cardUnit) || 'sat') : (all.length ? cardRowUnit(all[0]) : 'sat');
    var n = 0;
    all.forEach(function (r) { n += cardRowAmt(r); });
    return Object.assign({ owed: owed.length, due: due.length, asked: asked.length, held: held.length }, cardGot(unit, n));
  }

  /* The card as its owner reads it for a reset, with everything refused that can be known before anything is asked of it:
   * `no-owner`, `not-owner`, `locked` (no PIN given), `change-owed` and `unsettled`. The money on it is the caller's to judge
   * (`o.money`: it is not refused here). The change the card made for itself is looked into first (`opts.change` of `cardLook`),
   * so that what the mint has signed is fetched and put on the card, which the caller then finds there. */
  function cardResetLook(link, t, o, pin) {
    var card;
    return FoxyWallet.cardLook(link, { short: true, mine: true, change: true }).then(function (c) {
      card = c;
      // `o.only`: the card on the screen, by its key; another card is refused before its PIN or a reset is sent (red team 2026-11-22 CRD-C3)
      if (o.only && card.key !== o.only) throw cardError('wrong-card', 'That is not the card on the screen. Nothing was done to it.');
      var info = card.info;
      if (!info.owner) throw cardRefused('6a90');
      // an unlocked card is asked to accept this phone's grant in the read; a locked one is not, and the reset command is the proof
      if (card.mine === false) throw cardRefused('6a91');
      if (!o.money && info.unspent > 0) throw cardError('has-money', 'Take the money off the card first.', Object.assign(cardGot(card.record.unit, card.balance), { cardUnit: card.record.unit }));
      if (info.locked && !pin) throw cardError('locked', 'This card is locked. It can be reset only with its PIN.');
      if (o.abandon) return card;
      var open = cardOpenRows(card.key, card.record.unit);
      var count = function () { return open.owed + open.due + open.asked + open.held; };
      var openings = info.ownChange ? cardOpenings(t) : Promise.resolve([]);
      return openings.then(function (list) {
        open.openings = list.length;
        // in the card's unit, with `sats` the same only for a bitcoin card
        open.amount += list.reduce(function (n, x) { return n + x.amount; }, 0);
        open.sats = open.unit === 'sat' ? open.amount : 0;
        if (open.openings > 0) {
          /* The card wipes the openings of the change it made for itself, and that change is locked to the key it destroys: it would be lost.
           * The owner's read above has already tried to fetch it and put it on (the card then holds it, and the caller takes it off);
           * what is left is change the mint has not signed or cannot be asked for now. */
          console.log('[foxy] card: not reset: it is owed ' + open.openings + ' piece(s) of change');
          throw cardError('change-owed', 'The card is owed change from its last payment. Tap it once more first.', { owes: open, unit: open.unit, amount: open.amount, sats: open.sats });
        }
        if (count() > 0) {
          console.log('[foxy] card: not reset: ' + open.owed + ' row(s) owed to it, ' + open.due + ' due, ' + open.asked + ' signature(s) asked of it, ' + open.held + ' payment(s) held');
          throw cardError('unsettled', 'This card still has money on its way. Let that finish first, then reset it.', { owes: open, unit: open.unit, amount: open.amount, sats: open.sats });
        }
        return card;
      });
    });
  }

  /* Everything this phone kept under a card's key that is not money, dropped; and, if the owner gives up what is open
   * (`abandon`), the rows of money owed to that key and the signatures asked of it too. The card's row in the cards this phone can
   * take back (`CARDS`) is kept: a piece the card signed away that its receiver never swapped is this phone's to take back after
   * its date, whatever the card has become. */
  function cardForget(key, abandon) {
    var drop = function (store) {
      var all = load(store, {});
      if (all && typeof all === 'object' && !Array.isArray(all) && Object.prototype.hasOwnProperty.call(all, key)) { delete all[key]; save(store, all); }
    };
    [CARD_PACE, CARD_RECEIPTS, CARD_LIFTED, CARD_CHECKED, CARD_REAL, CARD_DESIGNS, CARD_LOG_SEEN, CARD_SEEN, CARD_FOR_HOLDER, CARD_NAMES, CARD_LET_GO, CARD_SPENT_SAID,
     CARD_LOADED, CARD_NO_ROOM].forEach(drop);
    /* (2.3: a reset draws a new secret: the keys learnt and the week's date go, and the new secret is read at the next read with the
     * grant; the old one stays in the keychain for what was locked under it, `cardKeysForget`) */
    cardKeysForget(key);
    // (and its name: a card reset is set up again, and named again there)
    var rows = cardsOnFile();
    if (rows[key] && Object.prototype.hasOwnProperty.call(rows[key], 'name')) { delete rows[key].name; save(CARDS, rows); }
    // (and its Drop Off IDs end with its old key, for good: nothing more is sent to a key no card holds, 08k-card-dropoff.js `doCardReset`)
    try { doCardReset(key); } catch (e) { console.warn('[foxy] card: its Drop Off IDs were not ended:', (e && e.message) || e); }
    if (!abandon) return;
    var keep = function (r) { return !(r && r.card === key); };
    var owed = cardStore(CARD_OWED);
    if (owed.filter(keep).length !== owed.length) mustSave(CARD_OWED, owed.filter(keep));
    var due = cardStore(CARD_DUE);
    if (due.filter(keep).length !== due.length) mustSave(CARD_DUE, due.filter(keep));
    cardStore(CARD_SWAPS).filter(function (r) { return r && r.asked && r.asked.card === key; }).forEach(function (r) { cardSwapSettled(r.id); });
  }

  /* What this phone last knew to be on a card it can take back: the pieces'
   * own fields, by nonce. A card that is lost is taken back from this, so it
   * is added to whenever the card is loaded or read here, and never trimmed
   * by a read that shows less: a piece that is gone from the card has been
   * spent, and the mint will say so. */
  function cardRemember(card, pieces, whole) {
    // (a card of 1.23 as one unit, `cardInUnit`: written down as the whole card, and "all it holds" is both units' pieces)
    if (card && card.whole) { if (whole) pieces = card.whole.pieces; card = card.whole; }
    var all = cardsOnFile();
    var row = all[card.key];
    if (!row) return;
    var seen = row.pieces && typeof row.pieces === 'object' ? row.pieces : {};
    var here = {};
    /* A piece this phone itself put on the card (`cardLoadedNote`, written with the values it was made with) is filed as it was made,
     * whatever a read of the card says of it: a read that disagrees (a relay moved its date, or its point, on its way onto the card) is
     * tampering, and is logged; the take-back after its date (RESTORE LOST CARD) is built from what the mint signed. */
    var own = (cardLoadedAll()[card.key] || {}).pieces || {};
    var moved = 0;
    (pieces || []).forEach(function (piece) {
      var x = piece;
      if (!x || !x.nonce) return;
      here[x.nonce] = true;
      var mine = own[String(x.nonce).toLowerCase()];
      if (mine && typeof mine.date === 'number') {
        if (mine.keyset !== cardShortId(x.keyset) || satsOf(mine.amount) !== satsOf(x.amount) || mine.C !== String(x.C || '').toLowerCase()
            || mine.date !== (Number(x.date) || 0)) moved += 1;
        x = Object.assign({}, x, { keyset: mine.keyset, amount: mine.amount, C: mine.C, date: mine.date });
      }
      // (a read or a finish that does not carry the piece's C never blanks the one on file)
      var hadC = (seen[x.nonce] && seen[x.nonce].C) || '';
      seen[x.nonce] = { keyset: x.keyset, amount: x.amount, C: x.C || hadC || x.C, date: x.date || 0 };
      /* (2.3: the keys its secret names, the card's for its date and its refund key for it, as this phone knew them, so that it can be
       * taken back with no card to ask: `cardFiledProof`, and r + u in `cardTakeBack`. Public keys, kept where a read did not know them.) */
      var had = (row.pieces && row.pieces[x.nonce]) || null;
      var k = cardKeysOf(card.key, x.date || 0, card.record && card.record.refundKey);
      if (k) { seen[x.nonce].k = k.key; if (k.refund) seen[x.nonce].rk = k.refund; }
      else if (had && had.k) { seen[x.nonce].k = had.k; if (had.rk) seen[x.nonce].rk = had.rk; }
      // (a card of 1.23 that holds both units: the piece's unit, as the card's table says it, for taking it back by its own keysets)
      if (x.unit === 'sat' || x.unit === 'usd') seen[x.nonce].unit = x.unit;
    });
    /* `whole`: these are all the card holds, so anything else on file has
     * left it. Marked, not forgotten: a piece the card signed for and nobody
     * swapped is still unspent at the mint, the card will never sign for it
     * again, and this row is the only road by which it comes back. What a
     * screen says the card holds leaves the marked ones out (`cardsList`). */
    if (moved) console.warn('[foxy] card: ' + moved + ' piece(s) this phone put on it read back different from how they were made; filed as they were made');
    if (whole) cardLeft(seen, Object.keys(seen).filter(function (n) { return !here[n]; }));
    row.pieces = seen;
    row.seen = Date.now();
    /* A card taken back and then found and given money again: it holds pieces dated after now, which were never taken back, so it
     * is not a card whose money came back any more, and RESTORE CARD offers it again on their date (`cardsList`, `cardTakeBack`). */
    var nowSecs = Math.floor(Date.now() / 1000);
    if (row.takenBack && (pieces || []).some(function (x) { return x && Number(x.date) > nowSecs; })) delete row.takenBack;
    // how this card writes a piece's secret, for taking it back with no card to ask
    // (format 5, a card of 1.23 that holds both units, writes its secrets as format 4 does, and is filed as 4)
    if (card.info && card.info.format) row.format = cardAllFormat(card.info.format) ? CARD_FORMAT_ALL : card.info.format;
    /* Its software as last read, and whether that wants its PIN before any load (1.21 and on, `pinFirst`): SEND > FOXY CARD asks
     * the PIN ahead only of cards known to want it (26f-flashcard.js `fcSendPinFirst`). A row from before this was kept has neither. */
    if (card.info) {
      row.pinFirst = !!card.info.pinFirst;
      row.software = String(card.info.version || '');
    }
    all[card.key] = row;
    /* A must-write, answered from the store's reserve (`mustSave`): this file is what a lost card's money is taken back
     * from, once the load's token is let go from its note (`trimStore` lets it go only when every piece is here). Refused
     * even so, the load's token keeps its text, and the card can still be taken back from that. */
    try { mustSave(CARDS, all); }
    catch (e) { console.warn('[foxy] card: what is on a card could not be written down; the loads\u2019 tokens are kept for its take-back'); }
  }

  function cardLeft(seen, nonces) {
    nonces.forEach(function (n) { if (seen[n] && !seen[n].gone) seen[n].gone = Date.now(); });
  }

  /* Pieces this phone has just had its own card sign for: off the card, as
   * far as any screen is concerned, from this moment. */
  function cardSpentHere(cardKey, nonces) {
    var all = cardsOnFile();
    var row = all[cardKey];
    if (!row || !row.pieces || typeof row.pieces !== 'object') return;
    cardLeft(row.pieces, nonces);
    row.seen = Date.now();
    save(CARDS, all);
  }

  /* A piece on file (`cardRemember`, by its nonce) as the mint is shown it: its keyset's whole name where this mint lists it (of a
   * keyset it no longer lists, the eight bytes there are; a piece of a card of 1.23 that held both units among its unit's keysets, as
   * the card's table had it), and the secret the card wrote for it. Throws where that secret cannot be built (`cardSecret`). */
  /* (2.3: under the keys the file kept for it, `k` and `rk`, or where it kept none the keys this phone's secret for the card gives) */
  function cardFiledProof(w, cardKey, row, nonce, x) {
    var k = (x && x.k) ? { key: String(x.k), refund: String(x.rk || '') } : cardKeysOf(cardKey, x.date || 0, row.refundKey);
    if (!k) throw cardError('keys-unknown', 'This phone does not know the card’s keys for those pieces.');
    return { id: (w && cardFullId(w, x.keyset, x.unit || undefined)) || x.keyset, amount: x.amount, C: x.C, date: x.date,
             secret: cardSecret(nonce, k.key, x.date, k.refund, row.format) };
  }

  /* The mint's word on pieces of a card on file (`cardFiledProof`): one request (NUT-07, by each secret's Y) on the card's own
   * circuit, answered as the states in the order asked, 'UNSPENT', 'SPENT' or 'PENDING' ('' where the mint said nothing of one).
   * Nothing is spent by it. The take-back (`cardTakeBack`) asks by it before it swaps, and RESTORE CARD's look
   * (`cardsStillAtMint`) asks by it and swaps nothing. */
  /* (asked once no card is held, `cardWhenFree`: RESTORE CARD's look and the take-back hold none. `inTap`: the holder's own taking-off,
   * which asks before the card is asked to sign, with that card held: run at once, or it would wait on its own tap; re-review of
   * ccce61fc, L1) */
  function cardFiledStates(w, cardKey, proofs, ms, inTap) {
    var asking = onCircuit(w, 'card:' + cardKey.slice(-16));
    return withTimeout((inTap ? Promise.resolve() : cardWhenFree(function () { return null; })).then(function () { return asking.checkProofsStates(proofs); }), Number(ms) > 0 ? Number(ms) : 30000, 'the mint\u2019s word on a card\u2019s pieces')
      .then(function (states) {
        return proofs.map(function (pr, i) {
          var st = (states && states[i]) || {};
          return String(st.state || st.State || '').toUpperCase();
        });
      });
  }

  /* Pieces on file this phone's take-back has swapped in, or that the mint has refused a take-back of twice: kept, stamped `spent`,
   * and left out of what a screen says the card holds (`cardsList`). Spent is for good. A read of the card that still shows one
   * writes it down afresh (`cardRemember`), and it is asked about again.
   *
   * A lost card's money is never given up on what the mint SAYS of its pieces (NUT-07: a flaky proxy, a mint's bad hour, a lie). Its
   * word is noted (`saidSpent`, with when) and shown, never acted on: the piece stays in the row's figure, the row keeps its press,
   * and a RESTORE still sends it to be swapped. Only `ours` (this phone's own take-back swapped it in) stamps it spent here; the
   * other road is a refused take-back (`cardFiledGivenUp`). Answers { spent, once }: the nonces spent on file, and those the mint has said are spent. */
  function cardFiledSpent(cardKey, nonces, ours) {
    var out = { spent: /** @type {string[]} */ ([]), once: /** @type {string[]} */ ([]) };
    if (!nonces.length) return out;
    var all = cardsOnFile();
    var row = all[cardKey];
    if (!row || !row.pieces || typeof row.pieces !== 'object') return out;
    var at = Date.now();
    nonces.forEach(function (n) {
      var x = row.pieces[n];
      if (!x) return;
      if (x.spent) { out.spent.push(n); return; }
      if (ours) { x.spent = at; delete x.saidSpent; delete x.refused; delete x.givenUp; out.spent.push(n); return; }
      if (!(Number(x.saidSpent) > 0) || Number(x.saidSpent) > at) x.saidSpent = at;
      out.once.push(n);
    });
    save(CARDS, all);
    return out;
  }
  /* A lost card's take-back refused as "already spent" (11001) and whose own outputs NUT-09 then has nothing at is the one road by
   * which its pieces are given up, and even that is not for good. The times are kept on the take-back's row (`refusedAt`, never on
   * the card's file, which a drop-off's pieces are not on): the refusal itself, where NUT-09 answered (not where it could not be
   * asked), and each later RESTORE at which NUT-09 answered nothing at the same outputs again. Two of them CARD_REFUSED_APART or more
   * apart give the pieces up (`cardFiledGivenUp`): out of the row's figure, said as spent and not by this phone. The row and its
   * swap's record stay: every later RESTORE asks NUT-09 for those outputs again, and the mint for the pieces themselves, and the money
   * comes back if either now answers (21a-flashcard.js `_cardTakeBackPieces`). */
  var CARD_REFUSED_APART = 24 * 3600 * 1000;
  function cardFiledGivenUp(cardKey, nonces) {
    if (!nonces.length) return;
    var all = cardsOnFile();
    var row = all[cardKey];
    if (!row || !row.pieces || typeof row.pieces !== 'object') return;
    var at = Date.now();
    nonces.forEach(function (n) { var x = row.pieces[n]; if (x && !x.spent && !x.givenUp) x.givenUp = at; });
    save(CARDS, all);
  }
  // a take-back row's refusal times (`refusedAt`) written, in place
  function cardTakenNote(id, fields) {
    mustSave(CARD_TAKEN, cardStore(CARD_TAKEN).map(function (x) { return (x && x.id === id) ? Object.assign({}, x, fields) : x; }));
  }

  /* Pieces on file the mint has just said are unspent: a "spent" it said of one before was not so, and is forgotten, with any
   * refusal of a take-back of it (that was not a spend either). */
  function cardFiledUnspent(cardKey, nonces) {
    if (!nonces.length) return;
    var all = cardsOnFile();
    var row = all[cardKey];
    if (!row || !row.pieces || typeof row.pieces !== 'object') return;
    var changed = false;
    nonces.forEach(function (n) {
      var x = row.pieces[n];
      if (x && !x.spent && (x.saidSpent || x.refused || x.givenUp)) { delete x.saidSpent; delete x.refused; delete x.givenUp; changed = true; }
    });
    if (changed) save(CARDS, all);
  }
  // the nonces of a card's pieces in a taken row's token
  function cardRowNonces(row) {
    var tok = null;
    try { tok = FoxyWallet.tokenInfo(row.token); } catch (e) { tok = null; }
    return ((tok && tok.proofs) || []).map(function (p) { var q = cardSecretParts(p.secret); return q ? String(q.nonce) : ''; }).filter(Boolean);
  }

  /* ---- pieces on a card the mint has seen spent -------------------------------------------------------------------------------
   *
   * A card lists what it has not signed for. The mint may have seen some of that spent all the same: a copy of the card paid with
   * it, this phone took it back by its own key after its date (`cardTakeBack`), or a write put back a piece the card had already
   * signed away (`cardOwedPrune`). The card cannot tell, and goes on counting it: its balance is too high, and RESET is refused
   * (`has-money`) for money nobody can spend. The card has no command that takes off a piece it has not signed for, and signing is
   * how it lets one go: so its holder's WITHDRAW ALL and RESET have the card sign once more for those pieces (`cardBurnPlan`), over a
   * swap that is never sent, and the card marks them spent as it always does. Only pieces the mint has said are SPENT, which is
   * for good; a piece it calls pending, or says nothing of, is left as it is. */

  /* The mint's last word on a card's pieces, by card, kept in memory: when (`at`), the secrets it was asked about and those it said
   * are spent. A card's screen asks as it opens (`cardCheck`), and its holder's WITHDRAW ALL or RESET a moment later uses that
   * answer where it is fresh and covers every piece now on the card, rather than asking again with the card held. */
  var cardMintWords = /** @type {Object<string, { at: number, asked: Object<string, boolean>, spent: Object<string, boolean> }>} */ ({});
  var CARD_WORD_FRESH = 10 * 60 * 1000;
  /* (by each piece's secret, which names its nonce and its date both: a piece put on again with another date is another piece) */
  function cardMintWordNote(key, secrets, spentSecrets) {
    var asked = /** @type {Object<string, boolean>} */ ({}), spent = /** @type {Object<string, boolean>} */ ({});
    secrets.forEach(function (x) { asked[x] = true; });
    spentSecrets.forEach(function (x) { spent[x] = true; });
    cardMintWords[key] = { at: Date.now(), asked: asked, spent: spent };
  }

  /* The card's pieces as the mint is shown them, and their nonces, in the same order: each in its own unit's keyset where the card
   * holds both (as `cardUsable` finds them), else the eight bytes the card holds. Pieces read with no nonce (`bare`) are left out. */
  function cardMintProofs(w, card) {
    var both = cardBoth(card.whole || card);
    var out = { proofs: /** @type {any[]} */ ([]), nonces: /** @type {string[]} */ ([]) };
    (card.pieces || []).forEach(function (x) {
      if (!x || !x.nonce || x.bare) return;
      var id = cardFullId(w, x.keyset, both ? (x.unit || 'none') : undefined) || cardFullId(w, x.keyset) || x.keyset;
      try { out.proofs.push(cardProofOf(x, card, id)); out.nonces.push(String(x.nonce)); } catch (e) {}
    });
    return out;
  }

  /* Which of the pieces on a card the mint says are spent, as { nonce: true }: from the mint's last word where it is fresh and was
   * about every piece now on the card, else asked now (one request, on the card's own circuit). Rejects where the mint does not
   * answer. Spent pieces of a card this phone can take back are stamped on its row (`cardFiledSpent`). */
  function cardSpentOnCard(w, card) {
    var got = cardMintProofs(w, card);
    if (!got.proofs.length) return Promise.resolve({});
    // (a mint that does not say it answers NUT-07 is not asked: null, and the taking-off goes on with the card's own figure)
    if (!cardMintSaysStates(w)) return Promise.resolve(null);
    var secrets = got.proofs.map(function (p) { return String(p.secret); });
    var word = cardMintWords[card.key];
    if (word && Date.now() - word.at < CARD_WORD_FRESH && secrets.every(function (x) { return word.asked[x]; })) {
      var known = /** @type {Object<string, boolean>} */ ({});
      got.nonces.forEach(function (n, i) { if (word.spent[secrets[i]]) known[n] = true; });
      return Promise.resolve(known);
    }
    return cardFiledStates(w, card.key, got.proofs, CARD_SPENT_ASK_MOST, true).then(function (states) {
      var spent = /** @type {Object<string, boolean>} */ ({}), list = [];
      got.nonces.forEach(function (n, i) { if (states[i] === 'SPENT') { spent[n] = true; list.push(n); } });
      /* (not kept as the card's last word: that is the screen's, asked of the card as it was read. This one was asked of whatever was held
       * to the phone, which a copy of the card answers to as well) */
      if (list.length && cardMine(card)) cardFiledSpent(card.key, list);
      return spent;
    });
  }
  /* The longest the card is held while the mint is asked (`cardSpentOnCard`), and whether this phone's mint says it answers NUT-07 at all
   * (its info lists 7, not marked unsupported). Not listed: the card's own figure, as before this was asked. */
  var CARD_SPENT_ASK_MOST = 12000;
  function cardMintSaysStates(w) {
    var info = null;
    try { info = (w && typeof w.getMintInfo === 'function') ? w.getMintInfo() : null; } catch (e) { info = null; }
    var nuts = (info && info.nuts) || null;
    if (!nuts) return true;
    var n7 = nuts['7'] || nuts[7];
    return !!n7 && n7.supported !== false;
  }

  /* The card writes every signature in its own log and its receipts as a payment, the one that lets spent pieces go as well: the hash of
   * what it signed (`plan.digest`, a receipt's `hash`) is kept here by card, the last 32, so the card's own log can say which of its
   * payments moved no money (26f-flashcard.js `fcLog`). Nothing else reads it, and a write that does not land costs those words only. */
  var CARD_LET_GO = 'foxy.flashcard.letgo';
  function cardLetGoAll() {
    var o = load(CARD_LET_GO, {});
    return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
  }
  function cardLetGoNote(key, digest) {
    if (!key || !/^[0-9a-f]{64}$/.test(String(digest || ''))) return;
    var all = cardLetGoAll();
    var list = Array.isArray(all[key]) ? all[key] : [];
    all[key] = list.concat([String(digest)]).slice(-32);
    try { save(CARD_LET_GO, all); } catch (e) {}
  }
  function cardLetGoOf(key) {
    var list = cardLetGoAll()[key];
    return Array.isArray(list) ? list.slice() : [];
  }

  /* What a card signs to let go of pieces the mint has spent: the pieces, and one output nobody holds the key to (a point hashed from
   * random bytes), never sent to the mint. The card signs for it as for any payment and marks the pieces spent; the signature is
   * checked, which is the card's word that it did, and then thrown away. Its id is never a swap's (`cardSwapWrite` is not asked). */
  function cardBurnPlan(group) {
    var CT = window.CashuTS;
    var inputs = group.map(function (p) { return { id: String(p.id), amount: satsOf(p.amount), secret: String(p.secret), C: String(p.C) }; });
    var sum = sumProofs(inputs);
    var seed = new Uint8Array(32);
    (window.crypto || window.msCrypto).getRandomValues(seed);
    var B_ = String(CT.hashToCurve(new TextEncoder().encode('Foxy/spent/' + hexOf(seed))).toHex(true)).toLowerCase();
    var plan = /** @type {any} */ ({ id: 'spent-' + piecesFingerprint(inputs), keyset: '', counter: 0, unit: '', amounts: [sum], outputs: [{ amount: sum, B_: B_ }],
                 inputs: inputs, sum: sum, net: sum, own: sum, cardChange: 0, change: [], leaves: sum, burn: true });
    cardSealPlan(plan);
    return plan;
  }

  /* What moving `have` sats off a card and out of its mint will take in all
   * at the most, for a plan asked before the card is touched
   * (`transferQuote`'s `quoteOnly`): the money is not in this phone yet, so
   * that plan counts the invoice and the route's reserve and nothing this
   * mint charges for the card's own pieces.
   *
   * Three things it charges: its fee to swap the card's `pieces` pieces into
   * this phone, its fee on the pieces cut for the payment, and its fee on the
   * pieces that are spent to cut them. The last depends on which pieces are
   * picked, and the picking is not the same twice (cashu-ts tries at random),
   * so it is counted at its most: the whole pile as it will be, this phone's
   * own pieces and the ones that swap will make, shaped as any receipt's are.
   *
   * Over is the side to be wrong on. A figure that is over costs nobody
   * anything: what the payment does not use stays in this phone. A figure
   * that is under is found out after the card's first tap has emptied it.
   * It was the plan's own figure, which counts the fee for swapping this
   * phone's pile as it is now: the screen showed "FEE: UP TO 20", the card
   * was emptied, and the move stopped for a fee of 23, "more than was shown"
   * (tools/live/flashcard-switch.js, from Nutshell 0.21.0 at 100 ppk).
   *
   * Asked from a mint this phone is not connected to, the allowance a
   * cross-mint tap makes for money that has not arrived (`inPadSats`). */
  function cardMoveAhead(from, have, pieces, plan) {
    var off = 0;
    try {
      var w = need();
      if (String(mintOf(w)).replace(/\/+$/, '') !== from) throw new Error('not at that mint');
      off = feeForInputs(w, Math.max(1, Math.round(Number(pieces) || 1)));
      var mine = proofs(from);
      var made = shapeOutputs(mine, Math.max(0, have - off), mintArrayCap(w) - 16);
      var base = satsOf(plan.meltQuote.amount) + plan.reserve;
      // the payment's own pieces: one for each binary place the amount has, and four to spare (`meltNeed`)
      var cut = feeForInputs(w, base.toString(2).length + 4);
      return off + base + cut + feeForInputs(w, mine.length + made.length);
    } catch (e) {
      return plan.gross + off + (plan.inPadSats || 0);
    }
  }

  /* Swap a row of TAKEN at the mint, by the ordinary receive. The entry is
   * the row's own id, so an answer that was lost and found again finishes
   * that entry and no other.
   *
   * The first asking is a person waiting, and is made with nothing asked of the
   * mint before it: the swap refuses spent pieces itself, and a question
   * first is another round trip over Tor in front of a till (the pieces' state
   * was 9 to 24 seconds of a payment). It leaves on the circuit kept ready. A
   * later asking (`again`, the wallet's own on a connect) is nobody's wait, and
   * keeps its question so that a swap that would be refused reserves nothing.
   *
   * Four ways out besides paid:
   *   `putback`  the mint refused, and some of the pieces are still good: they
   *              are filed to go back onto the card at its next tap;
   *   `spent`    the mint says the pieces are gone (or this phone swapped
   *              them already, and this is a copy of a card that has paid);
   *   `bad-pieces` the mint never signed them: nothing to put back;
   *   `waiting`  no answer, or one that settles nothing: the swap record and the
   *              row stay, and the wallet's own recovery settles it. */
  /* A card paying out of this phone (`row.send`): on the first asking the pieces this phone is given for the price are not put
   * in its pile but held to one side for the payment (`holdAs`, 19-bill-split.js), and the entry is the holder's own move
   * (`to: 'card'`), never announced as money received. A later asking (`again`: the answer was lost, and the payment never
   * made) puts them in the pile as any swap does, and the settling owes them all back to the card (`cardSettle`). */
  /* A bitcoin card's sats taken online for a dollar price (the app's `payUsdByCard`: the dollars shown, at this phone's price,
   * `terms.convert`): what was agreed is written on the entry, and the sats are owed into dollars as soon as they are in the
   * pile, as a tap's sats for a dollar request are (20-helpers.js `_requestPaid`, `convertClaimed`) and an offline card's are
   * once settled (`cardKeepSigned`). Only for a wallet that holds dollars (`convertDue`); a wallet holding both keeps the sats.
   * Nothing here can fail the payment: a record not written leaves the sats as bitcoin, the safe way to be wrong. */
  function cardConvertOnline(row, unit, opts, got, w) {
    var t = opts && opts.terms;
    if (!t || unit !== 'sat' || !row || !row.id) return;
    try {
      var n = Math.max(0, Math.round(Number(got && (got.amount != null ? got.amount : got.sats)) || 0));
      var at = mintOf(w);
      var p = { id: row.id, unit: 'sat', mint: at, purpose: 'card-online', terms: t, kept: opts.kept === true };
      try { amendTx(row.id, termsFields(t, 'sat')); } catch (eT) { /* the figures are words on the entry; the payment stands */ }
      // in the pile already: claimed from the start, as a payment swapped in as it arrived is (`convertClaimed` with `p`)
      if (n > 0 && convertDue(p) && convertClaimed(row.id, n, at, p, 'sat')) {
        // (the card's entry is under its own id, not a request's 'req-' one: the record names the entry it is for)
        var rec = convertRec(row.id);
        if (rec && rec.hash !== row.id) { rec.hash = row.id; putConvert(rec); }
        amendTx(row.id, { convert: 'claimed' });
        convertTell(row.id);
        console.log('[foxy] card: ' + n + ' sats taken for a dollar price, to be swapped into dollars');
      }
    } catch (e) {
      console.warn('[foxy] card: sats taken for a dollar price were not set to be swapped into dollars:', (e && e.message) || e);
    }
  }

  /* Asked again (`again`), a row whose swap this phone made already: its record still open is asked about first (`cardSwapAsk`, which
   * writes the entry from it), and then an entry under the row's own name with every piece of the row SPENT at the mint is the payment,
   * made by this phone's own swap. That is the only thing that writes an entry under that name (`receiveToken`, `recoverSwaps`). A
   * relaunch after the swap was filed, or after the card's swap row was let go, found the row's pieces locked to a key this phone had
   * no swap row for, and the row said `waiting` for good while the money was in the pile. Resolves what `cardSwapTaken` would, or null
   * to go on as before (no entry, a piece not spent, or a mint that does not answer). */
  function cardSwapMadeHere(row) {
    return (cardSwapOpen(row.id) ? cardSwapAsk(row.id) : Promise.resolve()).then(function () {
      if (cardSwapOpen(row.id) || !FoxyWallet.txSeen(row.id)) return null;
      var w = null;
      try { w = need(); } catch (x) { return null; }
      var all = [];
      try { all = ((FoxyWallet.tokenInfo(row.token) || {}).proofs) || []; } catch (x1) { all = []; }
      if (!all.length) return null;
      // (once no card is held, `cardWhenFree`)
      return cardWhenFree(function () { return statesOf(onCircuit(w, 'card:' + String(row.card).slice(-16)), all); }).then(function (states) {
        if (!states || states.length !== all.length || !states.every(function (st) { return st === 'SPENT'; })) return null;
        try { amendTx(row.id, cardRowMarks(row, Object.assign({ memo: row.memo || 'card' }, cardUntoldMark(row, true)))); } catch (x3) {}
        mustSave(CARD_TAKEN, cardStore(CARD_TAKEN).filter(function (x) { return !(x && x.id === row.id); }));
        if (row.card) cardSpentSaidToken(row.card, row.token);
        try { FoxyWallet.tag(row.id, { to: (row.memo === 'from card' || row.refund || (row.send && !row.tillKeeps)) ? 'card' : 'card payment' }); } catch (x2) {}
        console.log('[foxy] card: a payment whose swap this phone made before Foxy closed is settled as made');
        var u = cardRowUnit(row);
        var n = Math.max(0, Math.round((Number(row.worth) || 0) - (Number(row.cardChange) || 0)));
        return cardChangeKept(row).then(function () { return { unit: u, amount: n, sats: u === 'sat' ? n : 0 }; });
      }, function () { return null; });
    });
  }

  /* A till's payment by card is `untold` on its entry, with when the card signed, from the moment the entry names the card until the
   * till is told it is paid (the tap's answer, `cardTake`, which clears the mark as its last write). Foxy closed in between (the card has
   * paid, and the till never said PAID), the same card asked for the same amount here soon after is answered with this payment and not
   * charged again (`cardPaidBefore`). Found made by a later asking (`again`), it is marked only where the page asking is not the one that
   * made the tap (`pg`): that one's screen was told `waiting`, and hears of the payment from the settling. */
  var CARD_UNTOLD_MS = 30 * 60 * 1000;
  var CARD_PAGE = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  function cardUntoldMark(row, again) {
    if (!row || row.refund || row.send || row.all || row.lost || row.partial || (again && row.pg === CARD_PAGE)) return {};
    return { untold: true, untoldAt: Number(row.at) || Date.now() };
  }
  function cardUntold(row) {
    var m = cardUntoldMark(row, true);
    if (!m.untold) return;
    try { amendTx(row.id, m); } catch (x) { /* a mark for the next tap; the payment stands */ }
  }

  /* Before a till's card is charged: a payment of this card for the same amount that is already made here and was never answered at
   * the till is that answer, and the card is not charged again. First its rows still open at this mint for that amount are asked about
   * (`cardSwapTaken` again): one found made is the answer; one the mint has not said of yet is `waiting`, and nothing is charged while it
   * may be this sale paid. Then an entry marked `untold` (`cardUntold`) for this card and amount, not older than CARD_UNTOLD_MS, is the
   * answer, once. Asks nothing of the card; an honest card with nothing open asks nothing of the mint either. */
  function cardPaidBefore(card, want, cu, o, memo, offline) {
    if (offline || memo !== 'card' || o.lift || o.all || o.holdFor || !(want > 0) || !card || !card.key) return Promise.resolve(null);
    var here = '';
    try { here = canonicalMint(mintOf(need())); } catch (x) { here = ''; }
    var open = cardStore(CARD_TAKEN).filter(function (r) {
      if (!r || r.card !== card.key || r.resume || r.refund || r.send || r.all || r.lost) return false;
      if (cardRowUnit(r) !== cu || cardRowAmt(r) !== want) return false;
      /* (a payment the mint called spent and has not given back, its swap's record kept, `unrestored`: that record is asked in its own
       * turn and finishes it (`recoverSwaps`, `cardSettle`), and its swap is never posted again while it is kept. It is not this sale's
       * answer and does not hold this sale up, as one spent and not found does not: review of b84eb130, M1) */
      if (r.unrestored && cardSwapOpen(r.id)) return false;
      var at = cardRowMint(r);
      return !(here && at && at !== here);
    });
    var answer = function (hash) {
      var r = /** @type {any} */ ({ unit: cu, amount: want, sats: cu === 'sat' ? want : 0, hash: hash, change: null, torn: 0, already: true });
      console.log('[foxy] card: this payment was made already, before Foxy closed; it is not charged again');
      return r;
    };
    return open.reduce(function (chain, r) {
      return chain.then(function (done) {
        if (done) return done;
        return cardSwapTaken(r, true).then(function () {
          try { amendTx(r.id, { untold: false }); } catch (x) {}
          return answer(r.id);
        }, function (e) {
          // not settled either way (the mint silent, or with no keyset to sign it on now): that sale may be this one, paid
          if (e && (e.card === 'waiting' || e.card === 'no-keyset')) throw cardError('waiting', 'The card has signed and the mint has not answered yet.', { id: r.id });
          return null;
        });
      });
    }, Promise.resolve(null)).then(function (done) {
      if (done) return done;
      var now = Date.now();
      var e0 = load(K.log, []).filter(function (e) {
        if (!e || e.untold !== true || e.card !== card.key || e.dir !== 'in') return false;
        if (!(now - (Number(e.untoldAt) || 0) < CARD_UNTOLD_MS)) return false;
        var n = (unitOf(e.unit) || 'sat') === 'sat' ? satsOf(e.sats) : satsOf(e.amount);
        return (unitOf(e.unit) || 'sat') === cu && n === want;
      })[0];
      if (!e0) return null;
      try { amendTx(e0.hash, { untold: false }); } catch (x2) {}
      return answer(e0.hash);
    });
  }

  function cardSwapTaken(row, again) {
    if (again) return cardSwapMadeHere(row).then(function (made) { return made || cardSwapTakenOnce(row, again); });
    return cardSwapTakenOnce(row, again);
  }
  function cardSwapTakenOnce(row, again) {
    var holdAs = (row.send && !again) ? { id: 'cardout-' + row.id, card: row.card, forHash: row.id, token: row.token, tillKeeps: !!row.tillKeeps } : undefined;
    /* What stays, what goes back and what came, under the names of the row's own unit (`receiveToken`): a dollar card's are
     * `keptAmount`, `changeAmount` and `grossAmount`, in cents. */
    var u = cardRowUnit(row);
    var kept = row.all ? undefined : cardRowAmt(row);
    var over = row.all ? undefined : (row.over > 0 ? row.over : undefined);
    var gross = row.all ? undefined : row.worth;
    var told = { hash: row.id, memo: row.memo || 'card', holdAs: holdAs,
                 // what of the token went to outputs the card made for itself: not this phone's, and no fee
                 toCard: row.all ? undefined : (row.cardChange > 0 ? row.cardChange : undefined),
                 noPrecheck: !again, now: !again,
                 /* pieces the card has signed already: its step is behind it, so the swap is asked only for room for itself, never
                  * for a reserve this tap's own writes may have used (`roomFor`'s `inner`) */
                 signed: true,
                 // made on a card's visit to its mint, as part of it (`cardVisit`)
                 cardVisit: !!cardAway || undefined };
    if (u === 'sat') { told.keptSats = kept; told.changeSats = over; told.grossSats = gross; }
    else { told.keptAmount = kept; told.changeAmount = over; told.grossAmount = gross; }
    // what this phone has of it, in the row's unit: `amount`, and `sats` for a bitcoin card only
    var got = function (n) { var v = Math.max(0, Math.round(Number(n) || 0)); return { unit: u, amount: v, sats: u === 'sat' ? v : 0 }; };
    return FoxyWallet.receiveToken(row.token, told)
      .then(function (r) {
        /* The entry is marked first (the card it names, and for a till's payment `untold` until the till is told, `cardUntold`), and
         * the row let go after it: a kill between the two leaves the row, which the next settling finds made (`cardSwapMadeHere`). */
        // and names the card, as a load's entry does: the card's own history is read from that (26f-flashcard.js)
        try { amendTx(row.id, cardRowMarks(row, cardUntoldMark(row, again))); } catch (x1) {}
        mustSave(CARD_TAKEN, cardStore(CARD_TAKEN).filter(function (x) { return !(x && x.id === row.id); }));
        // the mint took the card's pieces: they are spent, and the places they were in may be freed (`cardFreeSpent`)
        if (row.card) cardSpentSaidToken(row.card, row.token);
        // 'card' is a move the screens say themselves; 'card payment' is announced like any other (16-history-lists.js)
        /* (a payment held for this phone's own invoice, `row.tillKeeps`, is a payment to this phone like any other: the screen
         * that asked for it keeps it quiet, and announces the sats it buys) */
        try { FoxyWallet.tag(row.id, { to: (row.memo === 'from card' || row.refund || (row.send && !row.tillKeeps)) ? 'card' : 'card payment' }); } catch (x) {}
        return cardChangeKept(row).then(function () { return got(r && (r.amount != null ? r.amount : r.sats)); });
      }, function (e) {
        var text = String((e && e.message) || '');
        // no keyset of the unit active at the mint now (`cardSwapFixed`): said, and the row kept for the next settling
        if (e && e.card === 'no-keyset') throw e;
        /* A take-back (`row.lost`, this phone's own key) the mint says is spent, whose outputs it has not given back (swapGuard's
         * `lost`, `foxyUnrestored`): this phone's swap may well be what spent it, so it is not "spent". The row is kept, marked, and
         * said; the swap's record is asked again at later settles (`recoverSwaps`), which finishes the row when the outputs come
         * back (`cardTakenFound`). */
        /* And a card's payment to this phone (a till's) the same: the till is told the mint has not said what became of it yet, as
         * a payment whose answer was lost is (`waiting`), never "already spent" while this phone's own swap may be what spent it.
         * The row stays, marked; `cardSettle` finishes it as paid once the recovery has filed the money, and a record that finds
         * nothing for CARD_UNRESTORED_DAYS lets it go as not paid (15-receiving.js). */
        // (pieces this phone took before, a copy of the card that paid here first: the swap kept for them is nobody's, and goes)
        if (e && e.foxyUnrestored && e.foxyMine) dropSwapsInto(row.id);
        if (e && e.foxyUnrestored && !e.foxyMine) {
          var amt = Math.max(0, (Number(row.worth) || 0) - (Number(row.cardChange) || 0));
          /* (a take-back's refusal counts toward giving its pieces up only where NUT-09 answered: `foxyNotAsked` where it could not be
           * asked, 04-lost-answers.js `lost`) */
          try {
            mustSave(CARD_TAKEN, cardStore(CARD_TAKEN).map(function (x) {
              if (!(x && x.id === row.id)) return x;
              var times = Array.isArray(x.refusedAt) ? x.refusedAt.slice() : [];
              if (row.lost && !e.foxyNotAsked) times.push(Date.now());
              return Object.assign({}, x, { unrestored: x.unrestored || Date.now(), refusedAt: times.slice(-4) });
            }));
          } catch (xU) { console.warn('[foxy] card: a swap spent and not restored could not be marked so:', (xU && xU.message) || xU); }
          console.warn('[foxy] card: the mint says ' + cardSaid(amt, u) + ' of a card\u2019s swap is spent, and has not given it back yet; kept, and asked again later');
          if (row.lost) return Promise.reject(cardError('unrestored', CARD_UNRESTORED, { owed: amt, id: row.id, unit: u }));
          /* A card payment: a swap spends all its pieces or none, so one the mint calls UNSPENT says this swap was not made, and the
           * refusal is the payment's (a copy of the card spent some of them first): its record goes and the refusal is read as ever
           * (`cardRefusal`, which puts what is good where it belongs). All spent, or no answer: not confirmed, still being checked. */
          var tok0 = null;
          try { tok0 = FoxyWallet.tokenInfo(row.token); } catch (xT0) { tok0 = null; }
          var ins = (tok0 && tok0.proofs) || [];
          var wS = null;
          try { wS = need(); } catch (xW) { wS = null; }
          var asking = (wS && ins.length) ? statesOf(onCircuit(wS, 'card:' + String(row.card).slice(-16)), ins).then(null, function () { return null; }) : Promise.resolve(null);
          return asking.then(function (states) {
            if (states && states.length === ins.length && states.some(function (st) { return st === 'UNSPENT'; })) {
              dropSwapsInto(row.id);
              try { mustSave(CARD_TAKEN, cardStore(CARD_TAKEN).map(function (x) { if (!x || x.id !== row.id) return x; var y = Object.assign({}, x); delete y.unrestored; return y; })); } catch (xS) {}
              return cardRefusal(row, e, false, states, again);
            }
            throw cardError('waiting', 'The card has signed and the mint has not said what became of its swap yet.', { id: row.id, unrestored: true });
          });
        }
        /* "Spent, and by this phone" means two different things. Asked
         * again about a row that was already written down, it is the answer
         * that was lost, found: the payment was made. On the first asking,
         * moments after the card signed, it is the same pieces arriving a
         * second time, which is a copy of a card that has already paid here.
         * Told apart by which asking this is, and never by the mint's words:
         * taken as a found answer both times, a copied card tapped after the
         * real one was shown as paid (tests/flashcard-money.js). */
        if (e && e.foxyMine && again) {
          cardUntold(row);
          mustSave(CARD_TAKEN, cardStore(CARD_TAKEN).filter(function (x) { return !(x && x.id === row.id); }));
          if (row.card) cardSpentSaidToken(row.card, row.token);
          // (the note of what was taken keeps its figure in the token's own unit)
          return cardChangeKept(row).then(function () { return got(e.foxyTakenSats); });
        }
        /* Spent as the mint's code says it (11001, unless its words say pending: gonuts), or in this phone's own words */
        var spent = !!(e && e.foxyMine) || takenAlready(e, /already spent|token already|already claimed|nothing to take/i);
        /* An answer that was lost and then found by the wallet's own recovery
         * (`recoverSwaps`) has put the ecash in the pile and written the entry,
         * and the mint now calls the pieces spent, because they were: this
         * phone's own swap spent them. That is the payment, made. */
        if (again && spent && !(e && e.foxyMine) && FoxyWallet.txSeen(row.id)) {
          try { amendTx(row.id, cardRowMarks(row, Object.assign({ memo: row.memo || 'card' }, cardUntoldMark(row, true)))); } catch (x3) {}
          mustSave(CARD_TAKEN, cardStore(CARD_TAKEN).filter(function (x) { return !(x && x.id === row.id); }));
          if (row.card) cardSpentSaidToken(row.card, row.token);
          try { FoxyWallet.tag(row.id, { to: (row.memo === 'from card' || row.refund || (row.send && !row.tillKeeps)) ? 'card' : 'card payment' }); } catch (x2) {}
          // what this phone has of it: the card's own change (1.12) was never in its pile
          return cardChangeKept(row).then(function () { return got((Number(row.worth) || 0) - (Number(row.cardChange) || 0)); });
        }
        /* Spent, asked again, with this phone's own record of the swap still waiting for its answer (`swapGuard`, `into` the
         * row): the mint did this swap, and the answer is what was lost (it said nothing, then the pieces were spent). Not a
         * refusal: the record is asked about now (`recoverSwaps`), which restores what the swap made onto this row's entry, and
         * then it is the payment, made. A record that finds nothing yet is `waiting`, as an answer not had is; never "already
         * spent", which left the money in this phone's pile as plain ecash and the card told it had paid nothing. */
        if (again && spent && !(e && e.foxyMine) && cardSwapOpen(row.id)) {
          return cardSwapAsk(row.id).then(function () {
            if (!FoxyWallet.txSeen(row.id)) throw cardError('waiting', 'The card has signed and the mint has not said what became of its swap yet.', { id: row.id });
            try { amendTx(row.id, cardRowMarks(row, Object.assign({ memo: row.memo || 'card' }, cardUntoldMark(row, true)))); } catch (x5) {}
            mustSave(CARD_TAKEN, cardStore(CARD_TAKEN).filter(function (x) { return !(x && x.id === row.id); }));
            try { FoxyWallet.tag(row.id, { to: (row.memo === 'from card' || row.refund || (row.send && !row.tillKeeps)) ? 'card' : 'card payment' }); } catch (x4) {}
            return cardChangeKept(row).then(function () { return got((Number(row.worth) || 0) - (Number(row.cardChange) || 0)); });
          });
        }
        // a restored answer is not a refusal: the mint did the swap, and the ecash is back in the pile
        var status = Number((e && (e.status || (e.response && e.response.status))) || 0);
        var busy = status === 408 || status === 425 || status === 429;      // asked too often, or too soon: not a "no" to the pieces
        if (spent || (mintRefused(e) && !(e && e.recovered) && !busy)) return cardRefusal(row, e, !!(e && e.foxyMine), undefined, again);
        // (the mint's or the transport's own words go to the log, never to what a screen says)
        console.warn('[foxy] card: no answer from the mint for a signed row yet: ' + text.slice(0, 120));
        throw cardError('waiting', 'The card has signed and the mint has not answered yet.', { id: row.id });
      });
  }

  /* A card's swap found by the wallet's recovery (`_recoverSwapsOnce`, which has written the money into the pile and its entry), whether
   * its answer was lost or the mint said it was spent before it gave its outputs back (`unrestored`, `cardSwapTaken`). The entry is named
   * first (the card's, a take-back's or a card payment's), so a kill after it leaves a named entry. A take-back (`lost`: this phone's own
   * key) is then finished here: its pieces stamped off the card's row as taken back by this phone, and the row struck. A card payment
   * owes the card its change and is finished by `cardSettle`, which finds it paid. */
  function cardTakenFound(id) {
    var row = cardStore(CARD_TAKEN).filter(function (x) { return x && x.id === id; })[0];
    if (!row || !(row.unrestored || row.lost)) return;
    try { FoxyWallet.tag(row.id, { to: (row.memo === 'from card' || row.refund || (row.send && !row.tillKeeps)) ? 'card' : 'card payment' }); } catch (x1) {}
    try { amendTx(row.id, cardRowMarks(row, { memo: row.memo || 'card' })); } catch (x2) {}
    if (!row.lost) return;
    var mine = cardRowNonces(row);
    if (row.card) cardFiledSpent(row.card, mine, true);
    if (row.card) cardSpentSaidToken(row.card, row.token);
    mustSave(CARD_TAKEN, cardStore(CARD_TAKEN).filter(function (x) { return !(x && x.id === id); }));
    /* (and any other take-back of the same pieces still kept: an older one the mint called unspent, `superseded`, never made; or a
     * newer one the mint refused because this one had spent them. Either way these pieces came back by this one) */
    cardStore(CARD_TAKEN).filter(function (t) {
      return t && t.lost && t.id !== id && t.card === row.card && cardRowNonces(t).some(function (n) { return mine.indexOf(n) >= 0; });
    }).forEach(function (t) {
      dropSwapsInto(t.id);
      mustSave(CARD_TAKEN, cardStore(CARD_TAKEN).filter(function (x) { return !(x && x.id === t.id); }));
    });
    console.log('[foxy] card: a take-back whose answer was lost, or that the mint said was spent, is back');
  }

  /* A card payment's swap the mint said was spent, with nothing at its counters for CARD_UNRESTORED_DAYS and its pieces spent
   * (15-receiving.js): not this phone's. Its row is let go, not paid. */
  var CARD_UNRESTORED_DAYS = 14;
  function cardUnrestoredEnded(id) {
    var row = cardStore(CARD_TAKEN).filter(function (x) { return x && x.id === id; })[0];
    if (!row || row.lost) return;
    mustSave(CARD_TAKEN, cardStore(CARD_TAKEN).filter(function (x) { return !(x && x.id === id); }));
    console.warn('[foxy] card: a card payment the mint said was spent never came to this phone in ' + CARD_UNRESTORED_DAYS + ' days; not paid, let go');
  }

  /* What a taken row's entry is marked with: the card it names, and `lost` for the take-back of a lost card (RESTORE LOST CARD,
   * 21a-flashcard.js `cardTakeBack`), which home's history keeps since that card's own list cannot be opened. */
  function cardRowMarks(row, more) {
    var f = /** @type {any} */ (Object.assign({ card: row.card }, more || {}));
    if (row.lost) f.lost = true;
    return f;
  }

  // whether this phone's record of a swap for a card's row is still open (its answer not had: `swapGuard`, `into`)
  function cardSwapOpen(id) {
    try { return loadSwaps().some(function (r) { return r && r.into === id; }); } catch (e) { return false; }
  }
  /* That record asked about now, whatever its turn (`_recoverSwapsOnce` asks a record tried twice only every ten minutes): it is a
   * person's payment waiting on it. */
  function cardSwapAsk(id) {
    try {
      loadSwaps().forEach(function (r) {
        if (r && r.into === id && (Number(r.tried) || 0) >= 2) { r.tried = 1; r.lastTry = 0; writeSwap(r); }
      });
    } catch (e) { /* asked in its turn, then */ }
    return FoxyWallet.recoverSwaps().then(null, function () { return null; });
  }

  /* The mint's "no" to pieces a card has signed for. The card marked them spent
   * when it signed, so what the mint has not spent of them is the holder's money
   * that only this card can hold, and it has to go back on it.
   *
   * Which of them are still good is the mint's to say, and is asked here, after
   * the card has been let go and not while it is held. Those that are go to the
   * owed store as they stand (the card's own pieces, without the signatures), and
   * the next tap on the card clears the places the signing burned and loads them
   * again. The card's day stays charged: loading gives the day nothing back, and
   * only the owner's phone can set it right. Said as `putback`, with how much.
   *
   * A mint that cannot be asked, or says some are pending, has not said: the row
   * is kept and this is `waiting`, as a lost answer is. */
  var CARD_BACK_LATER = 'The mint didn’t let you take this money back just now. Nothing is lost. Foxy will try again, or you can tap RESTORE LOST CARD.';
  // a take-back the mint says is spent and whose money it has not given back yet (`cardSwapTaken`, `unrestored`)
  var CARD_UNRESTORED = 'The mint says this money was already spent. If this phone spent it, it comes back here.';
  /* At a settling (`again`), a card-signed swap's pieces every one SPENT at the mint: the card's one signature is over this payment's own
   * outputs, so a swap that spent them is this payment's, made somewhere. Its outputs are asked for by their blinded messages first; signed,
   * the swap is filed here as a lost answer is (a record of it written for `recoverSwaps`, `cardSwapMadeHere`), and the payment is made.
   * Not signed, it is not closed on that answer: kept, said as spent and not found (`spent-unrestored`), and asked again only every
   * CARD_SPENT_EVERY; closed as spent after CARD_SPENT_ASKS such answers over CARD_SPENT_SPAN at least. */
  var CARD_SPENT_EVERY = 60 * 60 * 1000, CARD_SPENT_ASKS = 5, CARD_SPENT_SPAN = 3 * 24 * 3600 * 1000;
  var CARD_SPENT_UNFOUND_WORDS = 'The mint says this card’s money was spent, and the payment it signed is not found at the mint. It is kept, and Foxy asks again later.';
  function cardSpentOurs(row, all, w) {
    var spec = cardSwapFor(all);
    if (!spec || !Array.isArray(spec.amounts) || !spec.amounts.length) return Promise.resolve(null);
    return cardOutputsAt(w, spec).then(function (outs) {
      var list = outs.map(function (o) { return { amount: satsOf(o.blindedMessage.amount), B_: String(o.blindedMessage.B_).toLowerCase(), id: String(spec.keyset) }; });
      return cardRestoreSigs(w, list, 'the mint’s word on a card payment’s outputs').then(function (sigs) {
        if (!list.every(function (o) { return !!sigs[o.B_]; })) return null;
        // signed: this payment's swap, made with its answer lost here; filed by the recovery as any lost answer is
        writeSwap({ id: 'receive-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8), kind: 'receive', mint: mintOf(w), unit: cardRowUnit(row),
                    at: Math.floor(Date.now() / 1000), amount: spec.amounts.reduce(function (n, a) { return n + Math.round(Number(a)); }, 0),
                    expect: spec.amounts.reduce(function (n, a) { return n + Math.round(Number(a)); }, 0),
                    outputs: [{ keysetId: String(spec.keyset), start: Number(spec.counter), count: spec.amounts.length }], into: row.id });
        return cardSwapMadeHere(row);
      });
    }).then(null, function () { return null; });
  }

  /* `known`: the mint's states of the row's pieces, asked a moment ago (`cardSwapTaken`), not asked again; `again`: asked at a settling,
   * the row written down before (a card-signed swap's pieces all SPENT then are asked for by their outputs, `cardSpentOurs`) */
  function cardRefusal(row, e, mine, known, again) {
    var w;
    try { w = need(); } catch (x) { return Promise.reject(cardError('waiting', 'The card has signed and the mint has not answered yet.', { id: row.id })); }
    var tok = null;
    try { tok = FoxyWallet.tokenInfo(row.token); } catch (x1) { tok = null; }
    var all = (tok && tok.proofs) || [];
    var strike = function () { mustSave(CARD_TAKEN, cardStore(CARD_TAKEN).filter(function (r) { return !(r && r.id === row.id); })); };
    /* "Could not be verified" (10001, 10003 before): one answer, never the end of a payment the card has signed for
     * (review 2026-11-20, H1). The row stays, marked (`refusedNote`), and is asked again at the next settle with the
     * mint's keysets read again; it is `waiting`, as an answer not had is. Only a row the mint has refused so over days
     * (`refusedLongEnough`) is let go as pieces the mint did not sign, and on its holder's phone they stay on the card's
     * file first (`cardFileUsed`), for RESTORE LOST CARD: set aside, never thrown away. */
    if (notIssued(e)) {
      var due = false, nv = { n: 0, first: 0 };
      try {
        var rows = cardStore(CARD_TAKEN);
        var mark = rows.filter(function (r) { return r && r.id === row.id; })[0];
        if (mark) { due = refusedNote(mark, e); nv = mark.nv; mustSave(CARD_TAKEN, rows); }
      } catch (xN) { due = false; }
      if (!due) {
        console.warn('[foxy] card: the mint could not verify the pieces of a payment the card signed for (' + String((e && (e.message || e.detail)) || e).slice(0, 80)
          + '); kept, and asked again with its keysets read again');
        return keysReadAgain((tok && tok.mint) || mintOf(w)).then(function () {
          throw cardError('waiting', 'The card has signed and the mint has not said what became of its pieces yet.', { id: row.id });
        });
      }
      var heldBy = !!(row.card && cardsOnFile()[row.card] && cardsOnFile()[row.card].refundKey);
      if (heldBy) {
        try {
          var filedBad = { key: row.card, record: { refundKey: cardsOnFile()[row.card].refundKey } };
          var partsBad = all.map(function (p) { var q = cardSecretParts(p.secret); return q ? { nonce: q.nonce, date: q.date, amount: satsOf(p.amount), keyset: cardShortId(p.id), C: p.C } : null; }).filter(Boolean);
          if (partsBad.length) cardFileUsed(filedBad, partsBad);
        } catch (xB) {
          // not on the file: the row stays, and is asked again
          console.warn('[foxy] card: pieces the mint will not verify could not be put on the card’s file:', (xB && xB.message) || xB);
          return Promise.reject(cardError('waiting', 'The card has signed and the mint has not said what became of its pieces yet.', { id: row.id }));
        }
      }
      strike();
      console.warn('[foxy] card: the mint has refused the pieces of a payment the card signed for as not verified ' + nv.n
        + ' times since ' + new Date(nv.first || Date.now()).toISOString() + '; let go' + (heldBy ? ', and kept on the card’s file' : ''));
      return Promise.reject(cardError('bad-pieces', 'The card gave pieces the mint did not sign. Nothing was paid.', { id: row.id }));
    }
    var asked = (mine || !all.length) ? Promise.resolve(all.map(function () { return 'SPENT'; }))
      : (Array.isArray(known) && known.length === all.length) ? Promise.resolve(known)
      // (once no card is held, `cardWhenFree`: a refusal is read after the tap's card is let go; re-review of ccce61fc, L1)
      : cardWhenFree(function () { return statesOf(onCircuit(w, 'card:' + String(row.card).slice(-16)), all); }).then(null, function () { return null; });
    return asked.then(function (states) {
      var known = !!states && states.length === all.length && states.every(function (st) { return st === 'UNSPENT' || st === 'SPENT'; });
      if (!known) throw cardError('waiting', 'The card has signed and the mint has not said what became of its pieces yet.', { id: row.id });
      // what the mint said is spent, kept for the write that frees the places those pieces were in (`cardFreeSpent`)
      if (row.card) cardSpentSaidNote(row.card, all.filter(function (p, i) { return states[i] === 'SPENT'; }).map(function (p) { return lookupOf(p); }).filter(Boolean));
      var good = all.filter(function (p, i) { return states[i] === 'UNSPENT'; });
      var sigAll = !mine && !!again && all.length > 0 && !!(cardSecretParts(all[0].secret) || {}).all;
      if (!good.length && sigAll) {
        return cardSpentOurs(row, all, w).then(function (made) {
          if (made) return made;
          var now = Date.now(), n = (Number(row.spentAsks) || 0) + 1, first = Number(row.spentFirst) || now;
          if (n >= CARD_SPENT_ASKS && now - first >= CARD_SPENT_SPAN) {
            strike();
            throw cardError('spent', 'The mint says this card’s money was already spent.');
          }
          mustSave(CARD_TAKEN, cardStore(CARD_TAKEN).map(function (r) { return (r && r.id === row.id) ? Object.assign({}, r, { spentAsks: n, spentFirst: first, spentLast: now }) : r; }));
          console.warn('[foxy] card: the mint says a card payment’s pieces are spent and its outputs are not signed; kept (' + n + ' such answer(s))');
          throw cardError('spent-unrestored', CARD_SPENT_UNFOUND_WORDS, { id: row.id });
        });
      }
      if (!good.length) {
        strike();
        throw cardError('spent', 'The mint says this card’s money was already spent.');
      }
      var sats = sumProofs(good);
      // in the row's own unit: a dollar card's pieces go back as dollars
      var u = cardRowUnit(row);
      /* (a take-back, `lost`: this phone's own key signed it, never a card, and nothing of it goes on one. What the mint says is unspent is
       * still this phone's to take back, and is tried again: 08j-card-delivery.js `cdTakeBack`, or RESTORE CARD again) */
      if (row.lost) {
        strike();
        console.warn('[foxy] card: the mint refused a take-back of money not picked up (' + String((e && (e.message || e.detail)) || e).slice(0, 80)
          + '); ' + cardSaid(sats, u) + ' of it is still this phone’s to take back, and is tried again');
        throw cardError('back-later', CARD_BACK_LATER, { owed: sats, id: row.id, unit: u });
      }
      /* (Cashu Card 2.3: the card never signs for a piece twice, and keeps every nonce it signed for on its paid list, so these pieces cannot
       * go back on it: LOAD_PROOF would answer 6A94 for each. Nothing is owed to the card for them. They are the card's holder's to take
       * back after their date, by the key they were loaded with: on the holder's own phone they are on its file of the card, marked gone
       * from it (`cardFileUsed`), for RESTORE CARD. A till keeps nothing of them: it can do nothing with them.) */
      var holder = !!(row.card && cardsOnFile()[row.card] && cardsOnFile()[row.card].refundKey);
      if (holder) {
        try {
          var filedCard = { key: row.card, record: { refundKey: cardsOnFile()[row.card].refundKey } };
          var parts = good.map(function (p) { var q = cardSecretParts(p.secret); return q ? { nonce: q.nonce, date: q.date, amount: satsOf(p.amount), keyset: cardShortId(p.id), C: p.C } : null; }).filter(Boolean);
          if (parts.length) cardFileUsed(filedCard, parts);
        } catch (xF) { console.warn('[foxy] card: what the card signed could not be put on its file here:', (xF && xF.message) || xF); }
      }
      strike();
      console.warn('[foxy] card: the mint refused a payment the card had signed for (' + String((e && (e.message || e.detail)) || e).slice(0, 80)
        + '); ' + cardSaid(sats, u) + ' of it cannot go back on the card, and come' + (holder ? 's back to this phone after its date' : 's back to its holder after its date')
        + ', ' + cardSaid(sumProofs(all) - sats, u) + ' are spent');
      throw cardError('putback', 'The mint refused this payment, and the card had already signed for it, so ' + (u === 'sat' ? sats + ' sats' : moneyWords(sats, u))
        + ' can\u2019t go back onto the card. It comes back to the card\u2019s owner after its date.',
        { owed: sats, lost: sumProofs(all) - sats, limited: !!row.limited, id: row.id, unit: u, cardUnit: u, noPutBack: true, holder: holder, forCard: row.card || '' });
    });
  }

  /* ---- a till with no route -------------------------------------------------
   *
   * Paid needs the mint's swap, and a phone with no route cannot ask. A card of
   * one signature (format 4) can still pay it: the swap is set out here from
   * this phone's own seed (no mint is asked for that), the card signs it over,
   * and the signature is good for those outputs and no others. Nobody but this
   * phone can use it, and the phone keeps it whole and posts it the first time
   * it is online.
   *
   * What it takes, and when it refuses, all before the PIN and before the card
   * is asked to sign:
   *   - a card that keeps the mint's proofs (software 1.20), whose pieces prove
   *     here, against the mint's keys this phone kept, that the mint signed them
   *     (`cardOfflineProve`). An older card, or one that cannot prove its money,
   *     is refused offline and can pay as ever once this phone is online;
   *   - pieces with a week or more to their date by the latest clock this phone
   *     has evidence for (`cardOfflineNow`): after the date the card's owner may
   *     take them back, and this phone must reach the mint before that. Pieces
   *     with no date (a card that is like cash) have nothing to race;
   *   - an exact set (a till with no route cannot make change), and a payment,
   *     never a withdrawal.
   * No question is put to the person: the card proves its money, signs it to
   * this phone, and burns its pieces as it signs. What is kept is a record of
   * the whole swap (CARD_KEPT, `cardKeepSigned`) and a row of the unclaimed
   * store, with an entry that says received at once, waiting for the mint, and
   * counts in the balance. `claimUnclaimed` posts it on every connection until
   * the mint answers (`cardKeptPost`, `cardKeptSettled`, `cardKeptFailed`).
   *
   * The risk left is a copy of the card: its pieces are the mint's, and a copy
   * could spend them first. The mint says so at the first connection, the
   * payment is marked failed, and the person is told (`onCardKeptLost`).
   *
   * One switch: CARD_OFFLINE. Off, a till with no route refuses a card as it
   * always did and does not speak to it. It does not touch what is already
   * kept, which is settled whatever it says, nor the cards' dates, nor a till
   * with a route. Plain ecash between two offline phones stays as
   * `OFFLINE_TO_OFFLINE` has it. */
  var CARD_OFFLINE = true;
  // the refusal of a piece too near its date, said where this phone has no route
  var CARD_OFFLINE_NEAR = 'This card’s money runs out in less than 7 days, so this phone cannot take it while offline. Its owner renews it by tapping it on their phone.';

  function cardOffline(on) {
    if (on !== undefined) CARD_OFFLINE = !!on;
    return CARD_OFFLINE;
  }

  /* The question a card taken on trust was once asked under (the HIGH RISK
   * card). No screen asks it now, since a card proves its money and signs it to
   * this phone; it stays for a screen that still calls it. No screen means no.
   * Resolves true only for a yes. */
  function cardOfflineAsk(sats) {
    var ask = FoxyWallet._onOfflineOffer;
    if (!CARD_OFFLINE || typeof ask !== 'function') return Promise.resolve(false);
    var asked;
    try { asked = ask({ sats: Math.round(Number(sats) || 0), id: 'card', purpose: 'card', scanned: true }); }
    catch (e) { return Promise.resolve(false); }
    return Promise.resolve(asked).then(function (yes) { return yes === true; }, function () { return false; });
  }

  /* The kept card payments, as stored (`CARD_KEPT`). */
  function cardKeptAll() {
    var l = load(CARD_KEPT, []);
    return Array.isArray(l) ? l.filter(function (r) { return r && typeof r.id === 'string'; }) : [];
  }
  function cardKeptRow(id) {
    return cardKeptAll().filter(function (r) { return r.id === id; })[0] || null;
  }
  // a record whose payment is over, one way or the other
  function cardKeptOver(r) { return !!r && r.state !== 'kept' && r.state !== 'posting'; }
  /* One record written, in place of the one with its id. Records that are over
   * and older than CARD_KEPT_KEEP_MS fall out as it is; one that is waiting
   * never does. Throws where the write does not land. */
  function cardKeptPut(rec) {
    var old = Date.now() - CARD_KEPT_KEEP_MS;
    var rest = cardKeptAll().filter(function (r) {
      return r.id !== rec.id && !(cardKeptOver(r) && (Number(r.endedAt) || Number(r.at) || 0) < old);
    });
    mustSave(CARD_KEPT, rest.concat([rec]));
  }
  // the same, where a write that does not land is said and not thrown: the record is a note on the row, which carries on
  function cardKeptNote(rec) {
    try { cardKeptPut(rec); } catch (e) { console.warn('[foxy] card: a kept payment’s record could not be written:', (e && e.message) || e); }
  }
  /* One record, as a copy: what the screens may read and not change. */
  function cardKept(id) {
    var r = cardKeptRow(String(id || ''));
    return r ? JSON.parse(JSON.stringify(r)) : null;
  }
  /* What a kept record is worth, in its own unit: `amount` where it says (every record from dollar cards on), `sats` on one
   * written before. */
  function cardKeptAmt(r) {
    if (!r) return 0;
    var n = r.amount != null ? satsOf(r.amount) : satsOf(r.sats);
    return isFinite(n) && n > 0 ? Math.round(n) : 0;
  }

  /* The card payments waiting for the mint: kept, or being posted. Each in its own unit: `amount`, and `sats` for a bitcoin
   * card's (0 for a dollar card's). */
  function cardKeptWaiting() {
    return cardKeptAll().filter(function (r) { return !cardKeptOver(r); }).map(function (r) {
      var u = recordUnit(r), n = cardKeptAmt(r);
      return { id: r.id, unit: u, amount: n, sats: u === 'sat' ? n : 0, date: Number(r.dates && r.dates.first) || 0, state: r.state, at: Number(r.at) || 0 };
    });
  }

  /* The signed pieces, kept for the mint. They were written down as TAKEN
   * first, as for any payment (the card has burned them, and this is the only
   * copy), and each step after that is written before the next:
   *   1. the pieces are held to the mint's keys, as any ecash is (`dleqAudit`);
   *   2. the record of the whole swap (CARD_KEPT);
   *   3. the row of the unclaimed store, which counts it in the balance;
   *   4. the entry, received and settled, as a held payment's is: the money is
   *      this phone's alone now, and the swap at the next connection is
   *      bookkeeping unless a copy of the card got there first;
   *   5. what a wallet that holds dollars owes itself in dollars, where it does;
   *   6. the TAKEN row struck off.
   * Something that fails before 3 leaves the TAKEN row, which `cardSettle` posts
   * as an ordinary card payment once there is a route: money is never lost. A
   * record written at 2 whose row at 3 did not land is struck again before the
   * error goes on, so that it does not wait for a row that will never come (and
   * where even that does not land, `cardKeptTidy` finds it). Nothing after 3
   * throws. The swap's own row (CARD_SWAPS) stays: it is what
   * makes the signed pieces this phone's to post (`cardSwapFor`). */
  function cardKeepSigned(row, signed, card, w, o) {
    var opts = o || {};
    if (dleqAudit(w, signed).invalid) {
      throw cardError('bad-pieces', 'The card gave pieces the mint did not sign. Nothing was taken.', { id: row.id });
    }
    var planId = String(row.id).slice(5);
    var copy = row.swapCopy || null;
    var spec = (copy && copy.spec) || cardSwapRow(planId);
    var outs = (copy && Array.isArray(copy.outputs)) ? copy.outputs : null;
    if (!spec) console.error('[foxy] card: a payment kept offline has no swap on file; it is kept, and its swap is the TAKEN row’s to find');
    else if (!outs) console.warn('[foxy] card: a payment kept offline was kept without its outputs; the swap is set out again from its counter');
    var first = 0, last = 0;
    (signed || []).forEach(function (p) {
      var parts = cardSecretParts(p && p.secret);
      var d = parts ? Number(parts.date) || 0 : 0;
      if (d && (!first || d < first)) first = d;
      if (d > last) last = d;
    });
    // in the card's own unit (the wallet's: `cardWalletFor`), cents for a dollar card
    var unit = recordUnit(w);
    var worth = Math.round(Number(row.worth) || 0);
    var asked = cardRowAmt(row);
    if (worth !== asked) {
      console.warn('[foxy] card: a payment kept offline comes to ' + cardSaid(worth, unit) + ' for ' + cardSaid(asked, unit) + ' asked; ' + cardSaid(worth, unit) + ' is what this phone will hold');
    }
    var fee = swapFeeFor(w, signed);
    var rec = {
      id: row.id, at: Date.now(), state: 'kept',
      card: card.key, format: card.info.format, software: String(card.info.version || ''),
      // the figure is `amount` in the record's unit; `sats` is the same for a bitcoin card, and 0 for a dollar one
      mint: mintOf(w), unit: unit, amount: worth,
      sats: unit === 'sat' ? worth : 0, asked: asked, fee: (isFinite(fee) && fee > 0) ? fee : 0, sum: sumProofs(signed),
      request: { inputs: signed, outputs: (outs || []).map(function (x) { return { amount: satsOf(x.amount), id: spec ? spec.keyset : '', B_: String(x.B_) }; }) },
      swap: spec ? { keyset: spec.keyset, counter: Number(spec.counter), amounts: (spec.amounts || []).slice(), digest: spec.digest } : null,
      dates: { first: first, last: last },
      refundKey: (card.record && card.record.refundKey) || '',
      proven: Math.round(Number(card.offlineProven) || 0),
      clock: { phone: Math.floor(Date.now() / 1000), used: cardOfflineNow(card, true) },
      cacheAt: (mintCacheFor(mintUrl) || {}).at || 0,
      tries: 0, triedAt: 0, why: '', endedAt: 0,
      terms: opts.terms || null,
    };
    cardKeptPut(rec);
    try {
      if (!unclaimed()[row.id]) keepUnclaimed(row.id, row.token, worth, false, false, unit, { card: card.key, cardKept: true, date: first });
    } catch (eRow) {
      try { mustSave(CARD_KEPT, cardKeptAll().filter(function (r) { return r.id !== row.id; })); }
      catch (eStrike) { console.warn('[foxy] card: a kept payment’s record outlived its row; the next settling sets it right'); }
      throw eRow;
    }
    /* Whether a wallet that holds just the other unit takes this in that unit once it has settled (08c-units.js): sats paid to
     * one that holds dollars, or dollars paid to one that holds bitcoin. Decided before the entry is written, so that the entry
     * says so from the first, as a request's does. `opts.kept`: the till's person picked this receive's unit for it (the app's
     * `recvPicked`), so what is paid in it stays in it, as a request's `kept` does. */
    var owes = false;
    try {
      var p = { id: row.id, unit: unit, mint: mintOf(w), purpose: 'card-offline', terms: opts.terms || null, kept: opts.kept === true };
      owes = convertDue(p) && convertOwe(p, worth);
    } catch (eConv) { console.warn('[foxy] card: a payment kept offline was not set to be swapped into the unit held:', (eConv && eConv.message) || eConv); }
    try {
      // the figures in the record's unit (`unitRow` puts a dollar card's under `amount`, with sats 0)
      var entry = /** @type {any} */ (unitRow(unit, { dir: 'in', sats: worth, feeSats: 0, settled: true, state: 'success', memo: 'card, offline', card: card.key,
                                                      cardKept: 'waiting', cardDate: first, hash: 'req-' + row.id }));
      // what was asked in the other unit, and at whose price (08c-units.js)
      if (opts.terms) Object.assign(entry, termsFields(opts.terms, unit));
      if (owes) entry.convert = 'owed';
      logTx(entry, 'req-' + row.id);
    } catch (eLog) { console.warn('[foxy] card: a payment kept offline was not written into history:', (eLog && eLog.message) || eLog); }
    try { mustSave(CARD_TAKEN, cardStore(CARD_TAKEN).filter(function (x) { return !(x && x.id === row.id); })); }
    catch (eT) { console.warn('[foxy] card: a payment kept offline is still in the TAKEN store; the first to post it settles it'); }
    console.log('[foxy] card: offline, ' + cardSaid(worth, unit) + ' signed over to this phone and kept, ' + rec.proven + ' piece(s) proved; to be swapped in at the first connection');
    return { unit: unit, amount: worth, sats: unit === 'sat' ? worth : 0, hash: 'req-' + row.id, date: first };
  }

  /* ---- settling a kept card payment (from `claimUnclaimed`) -------------------
   *
   * The unclaimed row is walked as any other, and three calls tell this store
   * what became of it. `cardKeptPost(id)`, before the swap is asked for:
   * 'post' (the record now says `posting`, with one more try), or 'drop' for a
   * row whose payment is over already, which the walk lets go of unposted. The
   * swap's own row is put back first where it has gone, since `receiveToken`
   * posts the pieces only for the outputs on it. Posting a record found in
   * `posting` (a crash while the mint was asked) again is safe: the request is
   * the same, and the mint either makes it or says the pieces are spent, which
   * is then found to be this phone's own doing (`cardKeptFailed`). */
  /* The order the walk takes unclaimed rows in, after those taken on trust: a
   * card's kept payments first, the nearest date first (its owner may take it
   * back after it), the undated after them, and every other row after those,
   * which are locked to this phone and have no date to race. */
  function cardKeptOrder(a, b) {
    var ka = !!(a && a.cardKept), kb = !!(b && b.cardKept);
    if (ka !== kb) return ka ? -1 : 1;
    if (!ka) return 0;
    var da = Number(a.date) || Infinity, db = Number(b.date) || Infinity;
    return da === db ? 0 : (da < db ? -1 : 1);
  }

  function cardKeptPost(id) {
    var rec = cardKeptRow(id);
    if (!rec) return 'post';
    if (cardKeptOver(rec)) return 'drop';
    var planId = String(id).slice(5);
    try {
      if (rec.swap && !cardSwapRow(planId)) {
        mustSave(CARD_SWAPS, cardStore(CARD_SWAPS).concat([{ id: planId, keyset: rec.swap.keyset, counter: rec.swap.counter,
                                                              amounts: rec.swap.amounts, digest: rec.swap.digest, at: rec.at, unit: recordUnit(rec) }]), true);
        console.warn('[foxy] card: a payment kept offline had lost its swap’s row; put back from its record');
      }
    } catch (eS) { console.warn('[foxy] card: a kept payment’s swap could not be put back:', (eS && eS.message) || eS); }
    rec.state = 'posting';
    rec.tries = (Number(rec.tries) || 0) + 1;
    rec.triedAt = Date.now();
    cardKeptNote(rec);
    return 'post';
  }

  /* The mint swapped it: this phone's money, and the entry that said waiting
   * says settled. Its swap's row goes, if `receiveToken` has not let it go, and
   * so does a TAKEN row of the same pieces left by a tap cut off before it was
   * struck: posted, that would be the same money in a second entry.
   *
   * `claim`: found settled anywhere but the walk's own success block (an answer
   * found again, a restore, a tidy), which is where a wallet that holds dollars
   * otherwise claims what landed for the swap into dollars (20-helpers.js). */
  function cardKeptSettled(id, got, claim) {
    var rec = cardKeptRow(id);
    if (rec) {
      rec.state = 'settled';
      rec.why = '';
      rec.endedAt = Date.now();
      cardKeptNote(rec);
    }
    try { amendTx('req-' + id, { cardKept: 'settled' }); } catch (e) {}
    cardSwapDrop(String(id).slice(5));
    cardKeptStrikeTaken(id);
    // `got`: what landed, in the record's own unit (cents for a dollar card's: `receiveToken` answers `amount` for either)
    var u = recordUnit(rec);
    var n = Math.round(Number(got) || 0) || cardKeptAmt(rec);
    if (claim) {
      try {
        if (convertClaimed(id, n, (rec && rec.mint) || mintUrl, null, u)) {
          amendTx('req-' + id, Object.assign({}, (convertRec(id) || {}).ask || {}, { convert: 'claimed' }));
          convertTell(id);
        }
      } catch (eC) { console.warn('[foxy] card: a kept payment settled, and its swap into the unit held could not be set:', (eC && eC.message) || eC); }
    }
    console.log('[foxy] card: a payment kept offline is settled: ' + cardSaid(Math.round(Number(got) || 0), u));
  }

  /* A TAKEN row with a kept payment's id: the tap's own copy, which `cardKeepSigned` strikes as its last step. Found
   * still there, the kept record is the payment's, and that copy is struck. */
  function cardKeptStrikeTaken(id) {
    try {
      var all = cardStore(CARD_TAKEN);
      if (all.some(function (x) { return x && x.id === id; })) {
        mustSave(CARD_TAKEN, all.filter(function (x) { return !(x && x.id === id); }));
        console.warn('[foxy] card: a kept payment’s TAKEN copy was still there; struck, the kept payment is the one');
      }
    } catch (e) { console.warn('[foxy] card: a kept payment’s TAKEN copy could not be struck:', (e && e.message) || e); }
  }

  /* Kept payments put right by what else is on file, where a step that should have moved them did not land (a page
   * gone between two writes, a write refused): run before the walk that settles them and before TAKEN rows are posted.
   *
   *   A TAKEN row of the same id next to a kept payment that has its row, or that is over: the kept payment is the
   *   one, and the TAKEN copy goes (posted, the same money would be in two entries).
   *   Waiting with no row in the unclaimed store:
   *     with its TAKEN row: it never got as far as its row, the TAKEN row is the payment, and the record goes;
   *     its entry saying how it ended: the record follows the entry;
   *     its pieces swapped by this phone (`takenBefore`): settled;
   *     anything else: its row is put back from the record, which holds the whole request, and the walk settles it. */
  function cardKeptTidy() {
    var rows = unclaimed();
    var taken = cardStore(CARD_TAKEN);
    var log = load(K.log, []);
    cardKeptAll().forEach(function (rec) {
      var id = rec.id;
      var hasTaken = taken.some(function (x) { return x && x.id === id; });
      try {
        if (cardKeptOver(rec) || rows[id]) { if (hasTaken) cardKeptStrikeTaken(id); return; }
        if (hasTaken) {
          mustSave(CARD_KEPT, cardKeptAll().filter(function (r) { return r.id !== id; }));
          console.warn('[foxy] card: a kept payment never got its row; its TAKEN row is the payment, and settles as one');
          return;
        }
        var entry = (Array.isArray(log) ? log : []).filter(function (x) { return x && x.hash === 'req-' + id; })[0] || null;
        var said = entry ? String(entry.cardKept || '') : '';
        if (said === 'settled' || ((said === 'spent' || said === 'retired' || said === 'unwound') && entry.state === 'failed')) {
          rec.state = said;
          rec.endedAt = rec.endedAt || Date.now();
          cardKeptNote(rec);
          console.warn('[foxy] card: a kept payment’s record had not been told it was ' + said + '; it is now');
          return;
        }
        var inputs = (rec.request && rec.request.inputs) || [];
        var mine = takenBefore(inputs);
        // (the note of what was taken keeps its figure in the token's own unit, which is the record's)
        if (mine) { cardKeptSettled(id, mine.sats || cardKeptAmt(rec), true); return; }
        if (!inputs.length) return;
        var ru = recordUnit(rec);
        keepUnclaimed(id, encodeToken(rec.mint || mintUrl, inputs, ru), cardKeptAmt(rec), false, false, ru,
                      { card: rec.card, cardKept: true, date: Number(rec.dates && rec.dates.first) || 0 });
        console.warn('[foxy] card: a kept payment had lost its row; put back from its record, to be settled');
      } catch (e) { console.warn('[foxy] card: a kept payment could not be put right:', (e && e.message) || e); }
    });
  }

  // which kept payments have been said to be late in this session
  var cardKeptLate = /** @type {Object<string, boolean>} */ ({});

  /* Whether the mint has changed since the tap in a way the signed swap cannot
   * follow: the keyset of its outputs gone, or a fee on its pieces other than
   * the one it was set out with. Asked of a wallet that has the mint's own word
   * (not one built from storage). */
  /* `feeOnly`: the outputs' keyset gone from the mint's keys is not counted (a refusal for the keyset, whose swap is posted again on the
   * keyset active now, `cardSwapFixed`) */
  function cardKeptChanged(rec, w, feeOnly) {
    if (!w || !rec || !rec.request) return false;
    try {
      if (!feeOnly && rec.swap && !keysetFor(w, rec.swap.keyset)) return true;
      var fee = swapFeeFor(w, rec.request.inputs || []);
      return isFinite(fee) && fee !== (Number(rec.fee) || 0);
    } catch (e) { return false; }
  }

  /* Whether the swap of a kept payment was made at the mint after all, by
   * this phone (an answer lost) or by anybody holding a copy of the request:
   * the outputs it was signed for are this phone's, from its seed, and are
   * asked for by their counters (NUT-09). Where the mint has signed every one
   * of them it was made; those of them that are unspent and held nowhere here
   * are put in the pile (none, where a restore has already done it). Resolves
   * { made, unit, amount, sats, added } in the record's unit (`sats` for a bitcoin record only), and rejects where the
   * mint could not be asked. */
  function cardKeptFind(rec) {
    var s = rec && rec.swap;
    var u = recordUnit(rec);
    var none = function () { return Object.assign(cardGot(u, 0), { made: false, added: 0 }); };
    if (!s || !Array.isArray(s.amounts) || !s.amounts.length) return Promise.resolve(none());
    // asked of the wallet of the record's unit, which is the one its outputs were made on (a dollar card's: the dollar wallet)
    return cardWalletFor(u, need(), false).then(function (w) {
      return restoreRanges(w, [{ keysetId: s.keyset, start: Number(s.counter), count: s.amounts.length }], 'a card payment kept offline', 1000)
        .then(function (rows) {
          var found = [];
          rows.forEach(function (r) { found = found.concat(r.proofs || []); });
          if (found.length < s.amounts.length) return Promise.resolve(none());
          return liveUnheld(w, found).then(function (live) {
            if (live.length) addProofs(live, mintOf(w), w, u);
            // in the record's unit, under its names: what is known of the swap, read by `cardKeptFailed` alone
            return Object.assign(cardGot(u, sumProofs(found)), { made: true, added: sumProofs(live) });
          });
        });
    });
  }

  /* The mint did not swap a kept payment. Resolves null; the walk goes on.
   *
   *   Not an answer about the pieces (no route, the mint silent or busy, a
   *   request never sent): back to `kept`, tried again at the next connection,
   *   and said once a session to be late when its date is near.
   *   The swap cannot be set out as signed, on a wallet built from storage: the
   *   same, until the mint has been asked for its keys.
   *   The swap cannot be set out, or is refused, by a mint whose keys or fee
   *   have changed since: `retired`. The mint will never take that signature.
   *   The mint says the outputs' keyset is inactive or unknown: `retired`.
   *   (Those words from this phone's own library, setting the swap out, are not
   *   the mint's: they go with the two rules above.)
   *   The pieces spent: first, whether that was this phone (a lost answer, or
   *   a copy of the request posted elsewhere, which makes this phone's own
   *   outputs): `settled`. Otherwise `spent`, or `unwound` from just before its
   *   date, when the card's owner may take them back.
   *   The mint refuses the card's signature: over (`unwound` from just before
   *   its date, when some mints stop honouring the card's key, else `retired`),
   *   said as the signature and not as the mint's keys or the owner.
   * A payment that is over is written down (`cardKeptEnd`).
   *
   * A row with no record (the store lost) is held to the same rules with a
   * record made from the row, so that it ends as any other does and is not
   * counted in the balance for good. */
  function cardKeptFailed(id, one, e, text) {
    var rec = cardKeptRow(id);
    var why = String((e && (e.message || e.detail)) || e || '');
    if (!rec) {
      var info = null;
      try { info = FoxyWallet.tokenInfo(text); } catch (eT) { info = null; }
      console.warn('[foxy] card: a payment kept offline has no record; one is made from its row (' + why.slice(0, 60) + ')');
      // in the row's unit (its token's): a dollar card's is cents, under `amount`
      var lostUnit = unitOf((one && one.unit) || (info && info.unit)) || 'sat';
      var lostAmt = Math.round(Number(one && (one.amount || one.sats)) || 0);
      rec = { id: id, at: Date.now(), state: 'kept', card: String((one && one.card) || ''), mint: (info && info.mint) || mintUrl, unit: lostUnit,
              amount: lostAmt, sats: lostUnit === 'sat' ? lostAmt : 0, request: { inputs: (info && info.proofs) || [], outputs: [] },
              swap: null, dates: { first: Number(one && one.date) || 0, last: Number(one && one.date) || 0 },
              tries: 1, triedAt: Date.now(), why: '', endedAt: 0, terms: null };
    }
    var now = Math.floor(Date.now() / 1000);
    var first = Number(rec.dates && rec.dates.first) || 0;
    var code = Number(e && (e.code || (e.response && e.response.code))) || 0;
    var late = function () {
      rec.state = 'kept';
      rec.why = why.slice(0, 120);
      cardKeptNote(rec);
      console.warn('[foxy] card: a payment kept offline is not settled yet (' + why.slice(0, 80) + '); tried ' + rec.tries + ' time(s)');
      if (first && now >= first - CARD_KEPT_WARN && !cardKeptLate[id]) {
        cardKeptLate[id] = true;
        cardKeptTell(cardKeptSays(rec, { id: id, cause: 'late', date: first }));
      }
      return null;
    };
    var ours = function (sats) {
      cardKeptSettled(id, sats, true);
      dropUnclaimed(id);
      return null;
    };
    /* The swap was found at the mint as this request went unanswered, and restored: made, and this phone's. (Belt and
     * braces: posted again, the same request is spent and found to be this phone's by `takenBefore` below; this only
     * spares that round trip.) */
    if (e && e.recovered) return Promise.resolve(ours(cardKeptAmt(rec)));
    /* Spent as the mint's code says it (11001, unless its words say pending: gonuts), or in this phone's own words. Never
     * "could not be verified": that is one answer, and the payment is kept, marked, and asked again with the mint's
     * keysets read again; it ends only once refused so over days (`refusedLongEnough`) and its date is near, as one
     * the card's owner may take back (review 2026-11-20, H1). */
    var spent = !!(e && e.foxyMine) || takenAlready(e, /already spent|nothing to take|token already|already claimed/i);
    if (!spent && notIssued(e)) {
      var due = refusedNote(rec, e);
      if (due && first > 0 && now >= first - cardOwnMargin()) return Promise.resolve(cardKeptEnd(id, rec, 'unwound', 'not verified: ' + why));
      return keysReadAgain(rec.mint).then(function () { return late(); });
    }
    /* Spent at the mint: whether this phone made it first (a lost answer, its outputs restored), else `spent`, or `unwound` from just
     * before its date, when the card's owner may take the pieces back. */
    var spentEnd = function () {
      var mine = takenBefore((rec.request && rec.request.inputs) || []);
      if (mine) return Promise.resolve(ours(mine.sats || cardKeptAmt(rec)));
      return Promise.resolve().then(function () { return FoxyWallet.recoverSwaps(); }).then(null, function () { return null; })
        .then(/** @returns {Promise<any>} */ function () {
          var again = takenBefore((rec.request && rec.request.inputs) || []);
          if (again) return Promise.resolve({ made: true, sats: again.sats || cardKeptAmt(rec) });
          return cardKeptFind(rec);
        }).then(function (found) {
          if (found && found.made) {
            console.log('[foxy] card: the mint had made a kept payment’s swap already; it is this phone’s');
            return ours(cardKeptAmt(rec));
          }
          var back = first > 0 && now >= first - cardOwnMargin();
          return cardKeptEnd(id, rec, back ? 'unwound' : 'spent', why);
        }, function (eFind) {
          // the mint could not say whose the swap was: nothing is decided on that
          why = why + ' (and its outputs could not be asked about: ' + String((eFind && eFind.message) || eFind).slice(0, 60) + ')';
          return late();
        });
    };
    if (spent) return spentEnd();
    /* The mint's own answer, and not this phone's library failing to set the swap out (`noCounters`), whose words can
     * name a keyset too ("Could not resolve unknown keyset"): only the mint's answer is read by its words. The library
     * says a mint's 12001 and 12002 as a stale keyset.
     *
     * ONE ANSWER NEVER ENDS IT (review 2026-11-20, after H1). What the mint says is marked on the record (`refusedNote`),
     * its keysets are read again (`keysReadAgain`), and the payment stays `kept`, asked again at the next walk:
     *   - the mint refusing the outputs' keyset (12001, 12002, 12003, a stale keyset, or Nutshell's words for them);
     *   - the mint refusing the card's signature (words of signature, witness or locktime);
     *   - the mint saying the swap does not add up (`unbalanced`);
     * each ends it (as `retired`, or `unwound` for the signature, as before) only once refused so over days
     * (`refusedLongEnough`) AND its date is near, when the card's owner may take the pieces back anyway. Any other
     * refusal never ends it.
     * What this phone works out itself stays final at once: with the mint's keys just read from the mint (never a wallet
     * built from storage, `fromCache`), the outputs' keyset is gone from them or the fee on the pieces is not the one the
     * swap was set out with (`cardKeptChanged`). A request whose pieces and outputs are both fixed by the card's
     * signature can then never be taken, by any mint answer; that is arithmetic on the mint's published keys, not a
     * word of its refusal. */
    var mintSaid = !(e && e.noCounters) && (code >= 10000 || mintRefused(e) || !!(e && e.name === 'StaleKeysetError'));
    /* The keyset its outputs were set out on refused (12001, 12002, a stale keyset, or a mint's words for them), or no keyset of its
     * unit active to post it on again (`no-keyset`, `cardSwapFixed`): the card's signature is over the outputs' amounts and blinded
     * messages, not their keyset (NUT-11), and the swap is posted again on the keyset active then. Never over on that, however often it
     * is said (card 3.0, review 2026-11-20 T2): kept, marked (`refusedNote`), the mint's keysets read again, said as late, and tried
     * again at the next connection; and the outputs' keyset gone from the mint's keys is no ending of it either (the same swap is posted
     * on the one active), only a fee changed is (`cardKeptChanged`, `feeOnly`). */
    var keysetSaid = !!(e && e.card === 'no-keyset') || code === 12001 || code === 12002 || (!!mintCodeOf(e) && /^keyset-/.test(mintKind(e)))
      || (mintSaid && (/stale keyset/i.test(why) || (/keyset/i.test(why) && /inactive|unknown|not found/i.test(why))));
    var sigSaid = !keysetSaid && mintSaid && /signature|witness|locktime/i.test(why);
    var unbalanced = !keysetSaid && !sigSaid && (mintCodeOf(e) ? mintKind(e) === 'unbalanced' : /do not balance|not balanced|unbalanced/i.test(why));
    var refusedHere = keysetSaid || sigSaid || unbalanced || (!!(e && e.noCounters)) || mintRefused(e);
    if (!refusedHere) return Promise.resolve(late());
    var due = (keysetSaid || sigSaid || unbalanced) ? refusedNote(rec, e) : false;
    var near = first > 0 && now >= first - cardOwnMargin();
    // (keys read again only for the mint's own answer: a library that could not set the swap out is decided on the keys it has)
    var reread = (e && e.noCounters) ? Promise.resolve(false) : keysReadAgain(rec.mint);
    return reread.then(function () {
      var cached = false;
      try { cached = FoxyWallet.fromCache(); } catch (eC) { cached = false; }
      if (!cached && cardKeptChanged(rec, wallet, keysetSaid)) return cardKeptEnd(id, rec, 'retired', 'the mint\u2019s keys or fee changed: ' + why);
      /* (a refusal for the keyset is never an ending, however long or near its date: the same signed swap is posted on the keyset
       * active at the next connection, and a card's owner taking the pieces back after their date ends it as spent, `unwound`) */
      if (due && near && !keysetSaid) {
        if (sigSaid) return cardKeptEnd(id, rec, 'unwound', 'signature: ' + why, 'signature');
        return cardKeptEnd(id, rec, 'retired', 'the mint\u2019s keys or fee changed: ' + why);
      }
      /* Refused for its keyset with its date past (the mint retired the keyset of its unit, say, and has none active to post it on):
       * the card's owner may have taken the pieces back since, which no refusal of the keyset will ever say. So the mint is asked for
       * the states of the payment's own pieces (NUT-07), at most every CARD_SPENT_EVERY: every one SPENT is the spent road above
       * (this phone's own swap first, else `unwound`); any UNSPENT, PENDING, or no answer, and it stays kept (review of b84eb130, M2). */
      if (keysetSaid && near) {
        var ins = (rec.request && rec.request.inputs) || [];
        var askedAt = Number(rec.keysetStatesAt) || 0;
        if (ins.length && !(Date.now() - askedAt < CARD_SPENT_EVERY)) {
          rec.keysetStatesAt = Date.now();
          var wK = null;
          try { wK = need(); } catch (xK) { wK = null; }
          if (wK) {
            return statesOf(onCircuit(wK, 'card:' + String(rec.card || id).slice(-16)), ins).then(null, function () { return null; }).then(function (states) {
              if (states && states.length === ins.length && states.every(function (st) { return st === 'SPENT'; })) {
                console.warn('[foxy] card: a payment kept offline whose keyset the mint refuses, its date past, has every piece spent at the mint');
                return spentEnd();
              }
              return late();
            });
          }
        }
      }
      return late();
    });
  }

  /* A kept payment that is over without being settled: the record says how,
   * the entry turns failed (it was received; it is not), the row, the swap's row
   * and any TAKEN copy go, and the person is told.
   *
   * What the payment was counted for is undone with it. A wallet that holds
   * dollars owed itself its swap into dollars: kept as it is, with why, since
   * nothing came to swap. A share of a split bill it paid was ticked at the tap
   * (its entry was received): open again, with nothing paid on it, and its
   * invoice can be paid as before. `kind`: 'signature' where the mint refused
   * the card's signature, which is said as that. */
  function cardKeptEnd(id, rec, state, why, kind) {
    var first = Number(rec.dates && rec.dates.first) || 0;
    rec.state = state;
    rec.why = String(why || '').slice(0, 160);
    rec.endedAt = Date.now();
    cardKeptNote(rec);
    try {
      // in the record's unit (`unitRow`: a dollar card's under `amount`, with sats 0)
      var failed = /** @type {any} */ (unitRow(recordUnit(rec), { dir: 'in', sats: cardKeptAmt(rec), feeSats: 0, settled: false, state: 'failed', memo: 'card, offline — not settled', card: rec.card,
                                                                cardKept: state, cardDate: first, hash: 'req-' + id }));
      if (kind) failed.cardWhy = kind;
      logTx(failed, 'req-' + id);
    } catch (e) {}
    dropUnclaimed(id);
    cardSwapDrop(String(id).slice(5));
    cardKeptStrikeTaken(id);
    try {
      var cv = convertRec(id);
      if (cv && cv.state === 'owed') {
        cv.state = 'kept';
        cv.why = state;
        putConvert(cv);
        amendTx('req-' + id, { convert: 'kept', convertWhy: state });
      }
    } catch (eC) { console.warn('[foxy] card: a kept payment that did not settle; its swap into dollars could not be let go:', (eC && eC.message) || eC); }
    var shares = [];
    try {
      var bill = load(K.split, null);
      if (bill && Array.isArray(bill.rows)) {
        bill.rows.forEach(function (r, i) { if (r && r.card === 'req-' + id) { r.paid = false; delete r.card; shares.push(i); } });
        if (shares.length) { delete bill.done; mustSave(K.split, bill); }
      }
    } catch (eS) { console.warn('[foxy] card: a kept payment that did not settle; the share of the bill it paid could not be opened again:', (eS && eS.message) || eS); }
    console.warn('[foxy] card: a payment kept offline did not settle (' + state + (kind ? ', ' + kind : '') + '): ' + cardSaid(cardKeptAmt(rec), recordUnit(rec))
      + (shares.length ? '; ' + shares.length + ' share(s) of the bill open again' : ''));
    var told = /** @type {any} */ (cardKeptSays(rec, { id: id, cause: state, date: first }));
    if (kind) told.why = kind;
    if (shares.length) told.shares = shares;
    cardKeptTell(told);
    return null;
  }

  /* What the screen is told of a kept payment that did not settle, or is late: its figure in its own unit (`amount`, `unit`),
   * and `sats` as it always was for a bitcoin card's (0 for a dollar card's). */
  function cardKeptSays(rec, info) {
    var u = recordUnit(rec), n = cardKeptAmt(rec);
    return Object.assign({ unit: u, amount: n, sats: u === 'sat' ? n : 0 }, info);
  }

  function cardKeptTell(info) {
    if (typeof FoxyWallet._onCardKeptLost !== 'function') return;
    try { FoxyWallet._onCardKeptLost(info); } catch (x) { console.warn('[foxy] card-kept-lost watcher:', x && x.message); }
  }

  /* A payment the card left part way through is HELD, not given back at once.
   *
   * The pieces it signed before it left are the start of that same payment:
   * they stay in CARD_TAKEN as a refund row with `resume` ({ want }), and the
   * card's next tap here for the same amount signs only the rest (`cardTake`),
   * and the two are swapped as one payment. They used to be given back at once,
   * which took a second tap to write them back and left the card short until
   * then, even when the person tapped again straight away to pay the same thing.
   *
   * A held payment is let go (`cardHeldRelease`: it becomes the refund row it
   * always was, given back by `cardReturn` now, or by the next settling where
   * there is no route) when the person cancels it, when the card pays another
   * amount here, or when CARD_RESUME_MS have passed (`cardSettle` leaves a
   * fresh one alone, and lets an old one go). */
  var CARD_RESUME_MS = 3 * 60 * 1000;
  function cardHeld(key) {
    return cardStore(CARD_TAKEN).filter(function (r) { return r && r.resume && r.card === key; })[0] || null;
  }
  function cardHeldFresh(r) {
    return !!(r && r.resume && Date.now() - (Number(r.at) || 0) < CARD_RESUME_MS);
  }
  function cardHeldProofs(r) {
    try { return ((FoxyWallet.tokenInfo(r.token) || {}).proofs) || []; } catch (e) { return []; }
  }
  function cardHeldRelease(r, w) {
    var plain = {};
    Object.keys(r).forEach(function (k) { if (k !== 'resume') plain[k] = r[k]; });
    mustSave(CARD_TAKEN, cardStore(CARD_TAKEN).map(function (x) { return (x && x.id === r.id) ? plain : x; }));
    console.log('[foxy] card: a payment it left part way through is let go; what it signed goes back to it');
    // in the row's unit: `amount`, and `sats` for a bitcoin card's only
    var u = cardRowUnit(r);
    if (!w || !routeOpen()) return Promise.resolve(Object.assign(cardGot(u, Number(r.worth) || 0), { made: false }));
    return cardReturn(plain, null, w, null).then(function (made) {
      return Object.assign(cardGot(u, cardMade(made)), { made: !!made });
    }, function () { return Object.assign(cardGot(u, 0), { made: false }); });
  }

  /* The card as a holder's own taking-off leaves it, for the screen that has to show it. The card is let go as soon as it has signed and
   * is not read again, so this is what was read at the start of the tap, less the pieces it signed for (their places are spent now).
   * A limit that was lifted and put back begins the day again (`cardUnderPin`): nothing of it is spent, the no-PIN allowance's count goes
   * with it, and the day turns 24 hours on from the card's own clock. Change made for the card and anything else that goes on it later
   * is not in it: the card's next tap shows that. Null for a read that does not list the pieces whole (`bare`), unless the places that
   * went are named (`places`, by their place on the card: a short read lists every place and what it holds, with no nonce), which is
   * how a payment from this phone's own card tells MY CARDS what is left on it (`cardSeenNote`). */
  function cardAfterTake(card, nonces, lifted, places) {
    if (!card || (card.bare && !places) || !Array.isArray(card.pieces) || !card.info) return null;
    // (a card of 1.23 paid from as one unit, `cardInUnit`: the whole card after it, both units)
    if (card.whole) card = card.whole;
    var gone = {};
    (nonces || []).forEach(function (n) { if (n) gone[n] = true; });
    var at = places || {};
    var went = function (x) { return !!x && ((!!x.nonce && !!gone[x.nonce]) || (x.i >= 0 && !!at[String(x.i)])); };
    var left = card.pieces.filter(function (x) { return !went(x); });
    var info = Object.assign({}, card.info, { unspent: left.length, spent: card.info.spent + (card.pieces.length - left.length) });
    if (lifted && Number(info.limit) > 0) {
      info.windowStart = info.now;
      info.spentToday = 0;
      info.noPin = Object.assign({}, info.noPin, { spent: 0 });
    }
    var after = Object.assign({}, card, {
      info: info, pieces: left, balance: left.reduce(function (n, x) { return n + x.amount; }, 0),
      slots: (card.slots || []).map(function (x) { return (x && x.state === 'unspent' && went(x)) ? { state: 'spent', i: x.i } : x; }),
      day: cardDayOf(info), noPin: cardNoPinOf(info),
    });
    if (after.units) { cardSortUnits(after); after.balance = after.units[after.record.unit === 'usd' ? 'usd' : 'sat'].balance; }
    return after;
  }

  /* Which unit a payment from a card of 1.23 is of (one unit a payment: the card refuses two, 6A9A). The card never chooses, and nor does
   * this phone where both could pay: the holder is asked every time (the owner's answer: always ask), on the app's own currency question,
   * and the payment is asked again with the unit chosen (`o.from`). Answers { unit } or { choose: [...] }:
   *   - `o.all` or a holder's own taking-off (`o.lift`): the unit named (`o.from`, `o.unit`), else the record's;
   *   - a payment: the units the till asks in that the card holds money of; where both cover what is asked, the holder chooses (a unit that
   *     cannot cover it is said short and not offered); where one covers, that one; where neither does, the one asked that the card holds,
   *     to say what it holds; and where the card holds none of what is asked, the unit it holds money of, which the till's own words for
   *     the other currency then take (`cardWrongUnit`: a dollar card asked for sats is offered the cents). */
  function cardPayUnit(card, asks, o) {
    var ru = card.record.unit === 'usd' ? 'usd' : 'sat';
    // (a unit named only where one is: `unitOf` takes none for sats)
    var says = function (u) { return (u === undefined || u === null || u === '') ? '' : ((unitOf(u) === 'usd' || unitOf(u) === 'sat') ? unitOf(u) : ''); };
    var named = (o.fromKey && o.fromKey !== card.key) ? '' : says(o.from);
    var held = ['usd', 'sat'].filter(function (u) { return card.units[u].balance > 0; });
    /* (all of a card with no unit named: the record's where it holds any, else the other's, so a card whose record's unit is empty and that
     * holds the other is emptied, renewed and reset all the same) */
    if (o.all && !named && !says(o.unit)) return { unit: (card.units[ru].balance > 0 || !held.length) ? ru : held[0] };
    if (o.all || (o.lift && !(asks[0] && asks[0].unit))) return { unit: named || says(o.unit) || ru };
    var asked = function (u) { return asks.filter(function (a) { return a.unit === u || a.unit === ''; })[0] || null; };
    var candidates = held.filter(function (u) { return !!asked(u); });
    if (named) return { unit: named };
    var covering = candidates.filter(function (u) { return card.units[u].balance >= asked(u).amount; });
    if (covering.length > 1) {
      return { choose: ['usd', 'sat'].map(function (u) { var a = asked(u); return { unit: u, balance: card.units[u].balance, amount: a ? a.amount : 0, short: !a || card.units[u].balance < a.amount }; }) };
    }
    if (covering.length === 1) return { unit: covering[0] };
    /* (none of what is asked covers it, and the card holds money of a unit the till did not ask in: that unit, which the till's own words for
     * the other currency then take, as for a card of that unit alone: a dollar card asked for sats is offered the cents, `cardWrongUnit`) */
    var unasked = held.filter(function (u) { return !asked(u); });
    if (unasked.length) return { unit: unasked[0] };
    if (candidates.length) return { unit: candidates.indexOf(ru) >= 0 ? ru : candidates[0] };
    return { unit: held.length ? held[0] : ru };
  }

  /* What a till asks a card for: one figure in each unit it will take, as [{ unit, amount, terms }]. `o.asks` where the screen
   * gives the list (a dollar receive that would take bitcoin as well, say, and the card's unit says which); otherwise the one
   * figure `o.sats` (or `o.amount`) in `o.unit` (sats when not named), which is every caller from before cards held dollars.
   * A taking-off of all of a card (`o.all`) asks for nothing: it is the card's own unit. So is a holder's own taking-off of
   * some of it (`o.lift`) that names no unit: its figure is in the card's unit, whatever that is (unit '', taken as the
   * card's). Throws `bad-amount` for a figure that is not above zero, or a unit asked twice. */
  function cardAsks(o) {
    if (o.all) return [];
    var given = (Array.isArray(o.asks) && o.asks.length) ? o.asks
      : [{ unit: (o.lift && !o.unit) ? '' : o.unit, amount: o.amount !== undefined && o.amount !== null ? o.amount : o.sats, terms: o.terms }];
    var seen = {};
    return given.map(function (a) {
      var u = (a && a.unit === '') ? '' : (unitOf(a && a.unit) || 'sat');
      var n = Math.round(Number(a && a.amount));
      if (!(n > 0) || seen[u]) throw cardError('bad-amount', 'Ask for an amount above zero.');
      seen[u] = true;
      return { unit: u, amount: n, terms: (a && a.terms) || null };
    });
  }

  /* The one flow behind being paid by a card and emptying one (21a-flashcard.js). */
  /* The card a payment's tap read, by the link it was read on (`cardPickupAfter`): its openings are read in the same tap where it is owed
   * change, and the mint is asked for them once it is let go. */
  var cardTakeSeen = typeof WeakMap === 'function' ? new WeakMap() : null;
  function cardTake(link, o, memo) {
    // `info`: what a step is about, where the screen needs it (the payment's entry, for a step after the card has signed)
    var on = function (step, info) { try { if (typeof o.on === 'function') o.on(step, info); } catch (e) {} };
    /* The PIN is optional: a card of software 1.16 has none, or pays without it within its no-PIN allowance. A payment made with
     * no PIN (`o.pin` absent) shows the card none; where the card will not sign without it, the read says so before anything is
     * asked of the card, or the card says so at its signature (6A94), and both are `pin-needed` with nothing pending (see
     * `cardNeedsPin`): the PIN is asked of the person, and the card is tapped again. */
    var pin;
    try { pin = (o.pin === undefined || o.pin === null || o.pin === '') ? '' : cardPinHex(o.pin); } catch (e) { return Promise.reject(e); }
    /* What is asked, in each unit the till takes (`cardAsks`). Which of them is paid is the card's to say: its unit is known only
     * once it is read, and the figure in that unit is `want`, in the card's own unit from then on (cents for a dollar card). */
    var asks;
    try { asks = cardAsks(o); } catch (eAsk) { return Promise.reject(eAsk); }
    var want = 0, ask = null, cu = 'sat';
    /* `o.holdFor`: the card is paying out of this phone (SEND from the card's own screen, 26f-flashcard.js), and what it pays
     * is not this phone's to keep. It is read as a till reads it, and the pieces the swap gives this phone are kept to one side
     * (`cardOutHold`) for the payment they are about to make, and for nothing else. Only a payment, with a route to the mint:
     * never all of a card, its owner's lifting of the limit, a tap held for a write after, or a payment kept with no route. */
    if (o.holdFor && (o.all || o.lift || o.hold || o.offline || o.trusted)) return Promise.reject(cardError('bad-amount', 'A card pays out of this phone only as a payment.'));
    var w;
    /* No route: refused, as it always was, unless this is a payment the screen
     * asked for with no route (`o.offline`; `o.trusted`, its old name, is the
     * same), which a card of one signature proves and signs over to this phone
     * (`cardOfflineProve`, `cardKeepSigned`). Never all of a card, its owner's
     * taking-off, a tap held for a write after, or a payment out of this phone. */
    var offline = !routeOpen();
    var offlineOk = CARD_OFFLINE && (o.offline === true || o.trusted === true) && !o.lift && !o.all && !o.holdFor && !o.hold;
    if (offline && !offlineOk) {
      try { need(); } catch (e2) { return Promise.reject(e2); }
      return Promise.reject(cardError('no-route', 'There is no connection to the mint, so the card was not asked for anything.'));
    }
    try { w = offline ? needLocal() : need(); } catch (e3) { return Promise.reject(e3); }
    // what the payment's kept record is told (`cardKeepSigned`): the terms of the ask the card pays, where it has its own
    var keepOpts = o;
    /* Room first, with the store's reserve whole (`roomFor`), before the card is read: what this tap writes once the card has
     * signed has to land, and a must-write refused after the signature is answered from the reserve (`mustSave`). BEGIN and
     * the signatures come after this. (A payment kept with no route writes its record too, so it is asked as well.) */
    var noRoom = cardRoom();
    if (noRoom) return Promise.reject(noRoom);
    var t = cardTalk(link);
    var card, picked, worth, fee, row, result, own, cap, tapCap = null, lift = false, released = false, signedNonces = [];
    // the change an earlier payment left owed to the card, read in this tap, and the mint's word on it once the card is gone (`cardPickupFetch`)
    var result0Pickup = /** @type {any} */ (null), pickupNow = /** @type {any} */ (null), waitingList = /** @type {any} */ (null);
    // the card as a holder's own taking-off leaves it (`cardAfterTake`), for the result and for a mint that has not answered
    var afterCard = null;
    /* The holder's own taking-off, online, from a card that signs once for a payment: the places of its pieces the mint says are spent
     * (`cardSpentOnCard`), which are never chosen, and, where all of it is taken off, those pieces themselves, signed for apart so that
     * the card lets them go (`burnGroups`, `cardBurnPlan`). */
    var spentSlots = /** @type {Object<string, boolean>|null} */ (null), burnPieces = /** @type {any[]} */ ([]), burnGroups = /** @type {any[][]} */ ([]), spentOff = 0;
    // (a card of 1.23 that holds both units, all of it taken off: the unit still to take, `result.more`)
    var allOther = '';
    // a one-signature card (format 4): the signatures it is asked for, and rows beside this payment's own to swap with it
    var all4 = false, groups = [], moreRows = [], cheaper = null;
    // a card that makes a payment's change itself (software 1.12): it is asked to, for a payment made online (`cardOwnChangeCut`)
    var ownChange = false;
    // a payment of this card's held from a tap cut short (`cardHeld`), and one held for another amount, let go after this one
    var held = null, heldProofs = [], heldWorth = 0, letGoAfter = /** @type {any[]} */ ([]), tornSats = 0;
    /* Online, the pieces about to be named held to the mint's keys first (`cardPayProve`): the places proved in this tap, and those that
     * failed, which are put aside (`asideNow`): never named, and not counted in what the card can pay. */
    var provedSlots = /** @type {Object<string, boolean>} */ ({}), asideN = 0, asideSum = 0, asideKept = /** @type {any[]} */ ([]);
    /* And those that could not be checked, the keys of their keyset not had in time (`awayNow`): not named in this tap, with the
     * pieces of the same keyset not read yet, and not counted in what the card can pay in it. Nothing says they are not the mint's. */
    var awayN = 0, awaySum = 0, awayKept = /** @type {any[]} */ ([]);
    /* And those with no proof at all, or whose proof could not be read (`cardPayProve`'s `none` and `unread`): never named, and not counted
     * in what the card can pay. Nothing says they are not the mint's either; a payment they would have made up is refused
     * (`unprovedRefusal`). `unprovedLate`: some proof could not be read in this tap, which another tap may read. */
    var unprovedN = 0, unprovedSum = 0, unprovedKept = /** @type {any[]} */ ([]), unprovedLate = false;
    var provedGood = /** @type {Object<string, boolean>} */ ({});
    // the dates whose keys the card was asked for again in this tap, after all their pieces failed (`cardProveAgain`): once a date
    var keysAgain = /** @type {Object<string, boolean>} */ ({});
    var unprovedNow = function (list) {
      var named = /** @type {Object<string, boolean>} */ ({});
      list.forEach(function (p) { named[String(p.slot)] = true; });
      var off = 0, n = 0;
      card.pieces = (card.pieces || []).filter(function (x) {
        if (!(x && named[String(x.i)])) return true;
        off += satsOf(x.amount) || 0;
        n += 1;
        unprovedKept.push(x);
        return false;
      });
      unprovedN += n;
      unprovedSum += off;
      card.balance = Math.max(0, (Number(card.balance) || 0) - off);
      console.warn('[foxy] card: ' + n + ' piece(s) of ' + cardSaid(off, card.record.unit) + ' carry no proof from the mint; not named in this tap');
    };
    /* Said by what a second try could change: a proof that could not be read may be read at the next tap ("Try again", `retry`); a piece
     * the card keeps no proof for never will, so a smaller payment is suggested where the card holds checked money, and nothing where it
     * holds none. */
    var unprovedRefusal = function () {
      if (unprovedLate) {
        return cardError('unproved', 'This phone couldn\u2019t check some of the money on this card, so the card wasn\u2019t asked for anything. Try again.',
                         { unproved: unprovedN, retry: true, cardUnit: cu });
      }
      /* (checked money left on the card: a piece proved in this tap or an earlier one, still among those it can pay with; never for all of a
       * card, which a smaller amount is not) */
      if ((card.pieces || []).some(function (x) { return !!x && provedGood[String(x.i)]; })) {
        if (o.all) return cardError('unproved', 'Some of the money on this card can\u2019t be checked, so nothing was taken.', { unproved: unprovedN, cardUnit: cu });
        return cardError('unproved', 'Some of the money on this card can\u2019t be checked, so nothing was taken. Try a smaller amount.',
                         { unproved: unprovedN, smaller: true, cardUnit: cu });
      }
      return cardError('unproved', 'This card\u2019s money can\u2019t be checked, so nothing was taken.', { unproved: unprovedN, cardUnit: cu });
    };
    var asideNow = function (bad) {
      var gone = /** @type {Object<string, any>} */ ({});
      bad.forEach(function (p) { gone[String(p.slot)] = p; });
      var off = 0;
      card.pieces = (card.pieces || []).filter(function (x) {
        if (!(x && gone[String(x.i)])) return true;
        off += satsOf(x.amount) || 0;
        asideN += 1;
        // the proof read for it stays with it, so that the card as this tap leaves it is checked as a read of it is (`cardRealCheck`)
        if (gone[String(x.i)].dleqRead) x.dleq = gone[String(x.i)].dleqRead;
        asideKept.push(x);
        return false;
      });
      asideSum += off;
      card.balance = Math.max(0, (Number(card.balance) || 0) - off);
      console.warn('[foxy] card: ' + bad.length + ' piece(s) of ' + cardSaid(off, card.record.unit) + ' do not prove to be the mint\u2019s; put aside, never named');
    };
    var awayNow = function (away) {
      var named = /** @type {Object<string, boolean>} */ ({}), labels = /** @type {Object<string, boolean>} */ ({});
      away.forEach(function (p) { named[String(p.slot)] = true; });
      (card.pieces || []).forEach(function (x) { if (x && named[String(x.i)]) labels[String(x.keyset)] = true; });
      var off = 0, n = 0;
      card.pieces = (card.pieces || []).filter(function (x) {
        if (!x) return true;
        // the pieces that could not be checked, and the others of their keyset whose proofs have not been read in this tap
        if (!named[String(x.i)] && !(labels[String(x.keyset)] && !provedSlots[String(x.i)])) return true;
        off += satsOf(x.amount) || 0;
        n += 1;
        awayKept.push(x);
        return false;
      });
      awayN += n;
      awaySum += off;
      card.balance = Math.max(0, (Number(card.balance) || 0) - off);
      console.warn('[foxy] card: ' + n + ' piece(s) of ' + cardSaid(off, card.record.unit) + ' cannot be checked here, the mint\u2019s keys for them not had in time; not named in this tap');
    };
    // refused before the card is asked for anything, as a mint that does not answer is: the payment can be tried again
    var awayRefusal = function () {
      return cardError('no-route', 'The mint didn\u2019t send the keys to check this card\u2019s money in time, so the card wasn\u2019t asked for anything. Try again.',
                       { keys: awayN, cardUnit: cu });
    };
    on('reading');
    /* A till does not ask the card to prove its key (AUTH: the card's slowest
     * answer): it is about to be paid in pieces the card signs, and a signature
     * that is not good for the key in a piece's secret is refused below, before
     * anything is kept. A pretend card gets nothing from that, and the mint's
     * swap is what says paid. The holder's own phone reads it the full way: it
     * signs for the owner there. */
    /* Nor does the holder's own phone, taking money off: the signature it is
     * about to ask for is checked against the card's key before anything is
     * kept, which is the same proof and costs nothing more. (AUTH was most of
     * a second, and often two or three, at the start of every withdrawal.)
     * What is on the card is then not written down from this read
     * (`card.proved`); what it signs for is, as it always was. */
    return cardLook(link, { mine: !!o.lift, noAuth: true, brief: !o.lift && !o.all, noTable: !!(o.lift && o.all) }).then(function (c0) {
      /* The change an earlier payment left owed to the card, read before this one signs (GET_CHANGE, cheap): this payment's own openings
       * are made after it and are never among them, so they are never asked of the mint as another's (`waitingList`). */
      // (another card than the one on the screen, `o.only`: refused below before anything more is asked of it, GET_CHANGE included; L4)
      if (!(c0 && c0.info && c0.info.changeOwed && c0.info.ownChange) || o.hold || o.offline || o.trusted || (o.only && c0.key !== o.only)) return c0;
      return cardOpenings(t).then(function (list) { waitingList = list; return c0; }, function () { return c0; });
    }).then(function (c) {
      card = c;
      try { if (cardTakeSeen && link && typeof link === 'object') cardTakeSeen.set(link, { card: c, list: waitingList }); } catch (eS) {}
      /* `o.only`: the card the screen is for, by its key. Another card held to the phone is said to be another card here, before
       * any PIN or signature is asked of it (paying out of this phone from a card's screen pays from that card and no other). */
      if (o.only && card.key !== o.only) throw cardError('wrong-card', 'That is not the card on the screen. Nothing was taken from it.');
      // what is true of any card at this phone's mint, said before its unit is looked at: another mint, no dollars here
      var no0 = cardUnusable(card, w, null, true);
      if (no0) throw no0;
      // a 3.0 card with no room for its paid list pays nobody: its owner's own taking-off only (`cardNoPaidList`)
      if (cardNoPaidList(card) && !o.lift) throw cardError('no-paid-list', CARD_NO_PAID_LIST_WORDS);
      /* A card of 1.23 pays from one unit (`cardPayUnit`): the holder chooses where both could pay, before any PIN, BEGIN or signature
       * (`choose-unit`, with the two balances and what is asked in each, for the screen's currency question). From here the card is that
       * unit (`cardInUnit`): its pieces and its balance are that unit's, and everything below is as for a card of one unit. */
      if (card.units) {
        var pu = cardPayUnit(card, asks, o);
        if (pu.choose) {
          throw cardError('choose-unit', 'This card holds dollars and bitcoin. Choose which pays.',
                          { units: pu.choose, key: card.key, pinSet: !!card.info.pinSet, noPinLeft: (card.noPin && card.noPin.left) || 0,
                            mint: canonicalMint(card.record.mint), cardUnit: card.record.unit === 'usd' ? 'usd' : 'sat' });
        }
        // all of a card that holds both, its other unit named for the next taking-off (`cardWithdraw` takes it in the same tap)
        var otherU = pu.unit === 'usd' ? 'sat' : 'usd';
        if (o.all && !o.from && !o.unit && card.units[otherU].balance > 0) {
          allOther = otherU;
          // the card is kept for that, in the same tap
          o = Object.assign({}, o, { hold: true });
        }
        card = cardInUnit(card, pu.unit);
      }
      /* The ask in the card's own unit: what it pays. With none, the card is told so before any PIN, BEGIN or signature (a
       * dollar card asked for sats only: `other-unit`, which the screen can turn into a figure in dollars for the holder to
       * agree to; a bitcoin card asked for dollars only: `wrong-unit`). */
      cu = card.record.unit;
      if (!o.all) {
        ask = asks.filter(function (a) { return a.unit === cu || a.unit === ''; })[0] || null;
        if (!ask) throw cardWrongUnit(cu, asks[0].unit, card);
        if (!ask.unit) ask = Object.assign({}, ask, { unit: cu });
        want = ask.amount;
        if (ask.terms) keepOpts = Object.assign({}, o, { terms: ask.terms });
      }
      /* A bitcoin card is paid with the sat wallet itself, at once, as ever; a dollar card with the dollar wallet, and with no
       * route only where this phone holds the mint's dollar keys already (nothing is asked of the mint for them, which with no
       * route is half a minute of nothing at a till). */
      if (cu === 'sat') return cardTook();
      if (offline && !unitKeysOffline(cu)) {
        throw cardError('offline-no-keys', 'This phone has not seen the mint\u2019s dollar keys yet, so it cannot check a dollar card while offline.', { cardUnit: cu });
      }
      return cardWalletFor(cu, w, offline).then(function (uw) { w = uw; return cardTook(); }, function (eW) {
        if (!offline) throw eW;
        // the wallet's own words: the seed not ready yet, or a mint that does not issue dollars (never "no route" for those)
        throw cardError('no-route', String((eW && eW.message) || 'This phone cannot take a dollar card while offline just now.'), { cardUnit: cu });
      });
      // the rest of the read, once `w` is the wallet of the card's unit (written at the depth it always was)
      function cardTook() {
      var no = cardUnusable(card, w, ask ? ask.unit : null);
      if (no) throw no;
      /* With no route, only a card that signs once for a payment and keeps the mint's proofs (software 1.20): the one
       * signature is what makes the payment this phone's alone, and the proofs are what say the money is the mint's. */
      /* And within what this phone holds before it settles (`tillRefusal`), said before any PIN, BEGIN or signature. A
       * card's payment counts toward what is held in all and toward no payer's own cap: the design's rule is "when card
       * pays, it's safe" (the card proves its money and signs it to this phone), so it is held to the total alone. */
      if (offline && want > 0) {
        var capNo = tillRefusal(want, cu, '', true);
        if (capNo) throw cardError('till-full', capNo, { cardUnit: cu });
      }
      all4 = cardIsAll(card);
      ownChange = all4 && cardOwnChange(card) && !o.all && !offline;
      /* A signature this phone asked this card for and never saw, had again
       * (`cardAskedBack`). A payment's is held as a payment the card left part
       * way through always was: this tap finishes it if it is for the same
       * amount, and it goes back to the card if it is not (`cardHeld`). The
       * holder's own taking-off is theirs already, and is swapped with this one. */
      /* This sale paid already, before Foxy closed, and never answered here: answered now, and the card not charged again
       * (`cardPaidBefore`). Before anything is asked of the card. */
      return cardPaidBefore(card, want, cu, o, memo, offline).then(function (before) {
        if (before) { var paid = /** @type {any} */ (new Error('paid already')); paid.cardAlready = before; throw paid; }
        return cardAskedBack(t, card, pin);
      }).then(function (found) {
        found.forEach(function (f) {
          var a = f.spec.asked, id = 'card-' + f.spec.id;
          var sum = sumProofs(f.signed);
          var cost = swapFeeFor(w, f.signed);
          if (!isFinite(cost) || cost < 0) cost = 0;
          if (!cardStore(CARD_TAKEN).some(function (r) { return r && r.id === id; })) {
            var token = encodeToken(mintOf(w), f.signed, cu);
            // the change the card made for itself in that swap (software 1.12), which is not this phone's to give back and not a fee
            var madeBy = f.spec.change && Array.isArray(f.spec.change.outs) ? f.spec.change.outs.reduce(function (n, x) { return n + satsOf(x.amount); }, 0) : 0;
            // every figure in the card's unit, and the row's own under its unit's names (`cardFig`)
            var kept = a.all
              ? Object.assign({ id: id, token: token, worth: Math.max(0, sum - cost), over: 0, all: true, card: card.key,
                                memo: a.memo || memo, at: Date.now(), partial: true }, cardFig(cu, Math.max(0, sum - cost)))
              : Object.assign({ id: id, token: token, worth: sum, over: sum, all: false, card: card.key, memo: 'card, not completed',
                                at: Number(a.at) || Date.now(), refund: true, resume: { want: a.want, proved: !!a.proved }, cardChange: madeBy }, cardFig(cu, 0));
            mustSave(CARD_TAKEN, cardStore(CARD_TAKEN).concat([kept]));
            if (a.all && (o.all || o.lift) && !offline) moreRows.push(kept);
          }
          cardSwapSettled(f.spec.id);
        });
      });
      }
    }).then(function () {
      /* The mint's word first, for the holder's own taking-off from a card read whole: a piece it has seen spent would only have the swap
       * refused after the card had signed (and the rest put back on it at a later tap), so it is not chosen. Nothing has been asked of
       * the card yet: a mint that does not answer refuses the taking-off here, as having no route does. */
      if (!(o.lift && cardIsAll(card) && !offline && !card.bare)) return null;
      return cardSpentOnCard(w, card).then(function (spent) {
        if (spent === null) {
          console.log('[foxy] card: this mint does not say which pieces are spent (NUT-07); what the card holds is taken as the card says it');
          return;
        }
        var slots = /** @type {Object<string, boolean>} */ ({}), any = false;
        (card.pieces || []).forEach(function (x) {
          if (!x || !spent[String(x.nonce)]) return;
          slots[String(x.i)] = true;
          any = true;
          // all of it taken off: the spent ones are signed for apart and let go (stale or not: the mint's word is all that counts)
          if (!o.all) return;
          var id = cardFullId(w, x.keyset, cardBoth(card.whole || card) ? (x.unit || 'none') : undefined) || cardFullId(w, x.keyset) || x.keyset;
          var proof = /** @type {any} */ (cardProofOf(x, card, id));
          proof.slot = x.i;
          proof.date = x.date;
          burnPieces.push(proof);
        });
        if (any) {
          spentSlots = slots;
          console.log('[foxy] card: the mint says ' + cardSaid(sumProofs(burnPieces.length ? burnPieces : (card.pieces || []).filter(function (x) { return x && slots[String(x.i)]; })), cu)
            + ' of what is on it is spent; that is not taken' + (burnPieces.length ? ', and the card is asked to let it go' : ''));
        }
      }, function () {
        throw cardError('no-route', 'The mint did not answer, so the card was not asked for anything.');
      });
    }).then(function pickNow() {
      own = cardMine(card);
      // this phone's own card, read and proved: what is on it now is written down, as at any other read
      if (own && card.proved) cardRemember(card, card.pieces, true);
      var usable = offline ? cardUsable(card, w, own, cardOfflineNow(card), true) : cardUsable(card, w, own);
      var have = spentSlots ? usable.pieces.filter(function (p) { return !(spentSlots && spentSlots[String(p.slot)]); }) : usable.pieces;
      /* What a till may take is what is left of the card's day, read here and
       * not found out half-way: the PIN is not sent to a card that cannot cover
       * the payment. The holder's own phone (`o.lift`) lifts the limit, with
       * its proof, to take money off the card, and puts it back; a phone that is
       * not the card's owner is a till like any other. */
      var day = card.day;
      var tap = card.tap || cardTapOf(card.info);
      var turns = day.turns;
      lift = !!(o.lift && card.mine && cardLiftWanted(card) === 'yes');
      /* (1.23: the day and the tap are counted in cents; the pieces are chosen, and a payment refused, in the card's unit as it pays, so
       * what is left of each is turned back into it at the rate, rounded down, which is exactly what fits (`cardCeilBack`). A sats card
       * with no rate known here has no figure to be held to by this phone: the card's own word decides.) */
      var capBack = function (c) {
        if (c === null || c === undefined || !(card.info && card.info.cents)) return c;
        if (card.record.unit !== 'usd' && !(cardRateNow(card) > 0)) return null;
        return cardCeilBack(card, c);
      };
      cap = (day.limited && !lift) ? capBack(day.left) : null;
      /* From 1.12 the day is charged what leaves the card for good, the price and the mint's fee on the pieces, and not the pieces
       * whole: so no set is turned away for being worth more than the day has left, and the day is held to the price below. */
      var capSets = ownChange ? null : cap;
      /* And what is left of this tap, where the card has a limit on one: no
       * set of pieces may come to more, and one that would is not asked for.
       * It is not something a larger piece uses up for later, as the day is,
       * so a set chosen to keep the drawer whole is still chosen under it. */
      // a limit on one payment that is waited for caps nothing (`paced`): it is paid for in time, below
      tapCap = (tap.limited && !tap.paced && !lift) ? capBack(tap.left) : null;
      if (((day.limited && day.noTime) || (tap.limited && !tap.paced && tap.noTime)) && !lift) throw cardError('no-time', 'The card has not been told the time, and cannot spend under a limit until it has.');
      /* The same payment, taken up again: what the card signed for it before
       * it left counts, and only the rest is signed now. Held for another
       * amount, or too long ago, it is let go once this payment is done. */
      /* Every payment of this card held here is looked at, not the first alone: two signatures had again in one tap are two held
       * rows, and one let go a tap leaves the other held for good. The one for this amount, fresh, is taken up; all the others are
       * let go once this payment is done. */
      if (!o.lift && !o.all) {
        var heldAll = cardStore(CARD_TAKEN).filter(function (r) { return r && r.resume && r.card === card.key; });
        held = heldAll.filter(function (r) { return cardHeldFresh(r) && Number(r.resume.want) === want; })[0] || null;
        letGoAfter = heldAll.filter(function (r) { return r !== held; });
        heldProofs = held ? cardHeldProofs(held) : [];
        if (held && !heldProofs.length) { letGoAfter.push(held); held = null; }
        heldWorth = sumProofs(heldProofs);
      }
      var heldFee = heldProofs.length ? swapFeeFor(w, heldProofs) : 0;
      if (!isFinite(heldFee) || heldFee < 0) heldFee = 0;
      var rest = held ? want + heldFee - heldWorth : want;
      /* One signature is for the pieces it was given and no others: a payment
       * held from such a card is whole, or it is not this payment. */
      if (held && all4 && rest > 0) { letGoAfter.push(held); held = null; heldProofs = []; heldWorth = 0; heldFee = 0; rest = want; }
      if (held) console.log('[foxy] card: taking up a payment it left part way through: ' + heldWorth + ' of ' + want + ' sats signed, the rest now');
      /* With no route, a payment the card left part way through is taken up only where what it signed was proved here
       * before it was asked to (`proved`, on the row it was asked by). One begun while this phone was online was never
       * proved; what it signed stays held, and goes back to the card if it is not finished online. */
      if (offline && held && !(held.resume && held.resume.proved)) {
        throw cardError('offline-unproven', 'This card cannot prove to a phone that is offline what it signed before it was taken away. That goes back on it once this phone is online.',
                        { proven: 0, none: heldProofs.length, held: true });
      }
      /* A piece the card was signing as it left: it may have signed it and
       * marked it spent with the answer lost in the air. Then the piece is gone
       * from the card and its signature from everywhere: it can never be spent
       * (a card with a refund key: its owner's phone takes it back after its
       * date). Found here, by the piece not being on the card any more. */
      tornSats = 0;
      if (held && held.resume && Array.isArray(held.resume.torn)) {
        var stillOn = {};
        (card.pieces || []).forEach(function (x) { if (x && x.nonce) stillOn[x.nonce] = true; });
        held.resume.torn.forEach(function (tp) { if (tp && tp.nonce && !stillOn[tp.nonce]) tornSats += satsOf(tp.amount) || 0; });
        if (tornSats > 0) console.warn('[foxy] card: ' + cardSaid(tornSats, cu) + ' the card signed as it was taken away never reached this phone; that piece cannot be spent');
      }
      /* Offline, only an exact set: change cannot be made without a route, and
       * a till that paid it out of its own pile would lose the payment and the
       * change both to a payer who spent their copy. */
      var least = function (a, b) { return a === null ? b : b === null ? a : Math.min(a, b); };
      var choose = function (limit, one) {
        /* Overpaying the least, on a card that waits by what its pieces come
         * to: whether it has a limit to wait for is its owner's to know, so a
         * till chooses as if it had. */
        if (all4) return cardPickAll(w, have, rest, limit, card, one, offline, !!(tap.paced && !lift));
        return offline ? cardExactPick(w, have, rest, least(limit, one)) : cardPick(w, have, rest, limit, card, one);
      };
      if (o.all) {
        picked = have;
        // what the card is to let go of, a signature for each date's pieces as a taking-off has (`cardAllGroups`)
        if (burnPieces.length) burnGroups = cardAllGroups(burnPieces, (card.info && card.info.many) ? CARD_ALL_WIDE : CARD_ALL_MOST);
        // every piece on it spent: nothing to swap, only the pieces to let go, under the PIN and the lifted limit as any taking-off
        if (!have.length && burnGroups.length) return cardBurnOnly();
      } else if (held && rest <= 0) {
        // signed in full before it left after all: nothing more to sign, only the PIN to give again
        picked = [];
      } else {
        picked = choose(capSets, tapCap);
        /* A set chosen for the change it brings back has the cheapest set with it, for a card that would wait (`cardRefillPick`).
         * Not from 1.12: the wait is by what leaves the card, which is the same for both sets, and the cheapest makes change too. */
        // (never with no route: only the set that was proved may be signed)
        cheaper = (ownChange || offline) ? null : ((picked && /** @type {any} */ (picked).fallback) || null);
      }
      /* Taken up, and the card cannot make the rest (often because of a piece
       * lost as it left): the payment cannot be finished with this card, and
       * what it signed for it goes back to it now. */
      if (held && rest > 0 && (!picked || !picked.length)) {
        var heldNow = held;
        return cardHeldRelease(heldNow, offline ? null : w).then(function (back) {
          throw cardError('not-enough', 'The card holds ' + cardSaid(card.balance, cu) + ', and ' + (cu === 'sat' ? rest + ' of this payment were' : moneyWords(rest, cu) + ' of this payment was') + ' still to pay.'
            + (tornSats > 0 ? ' ' + cardSaid(tornSats, cu) + ' it signed as it was taken away never reached this phone.' : ''),
            { balance: card.balance, still: rest, held: heldWorth, torn: tornSats, letGo: back, cardUnit: cu });
        });
      }
      if (!(held && rest <= 0)) {
      if ((!picked || !picked.length) && (capSets !== null || tapCap !== null) && !o.all) {
        /* The least any set that pays this comes to, to say which limit it is
         * over: asked with a bound no card reaches, since with no bound at all
         * the set is the one that keeps the drawer whole, which may be larger
         * than the payment needs (and was then said to be over the day when
         * it was the tap it was over). */
        var free = all4 ? cardPickAll(w, have, rest, 281474976710655, card, null, offline)
          : (offline ? cardExactPick(w, have, rest, null) : cardPick(w, have, rest, 281474976710655, card, null));
        var need = (free && free.length) ? sumProofs(free) : 0;
        if (need > 0 && capSets !== null && need > capSets) {
          throw cardError('limit', 'This card can spend ' + cardSaid(cap, cu) + ' more today, and this payment needs more than that.',
                          { left: cap, need: need, turns: turns, limit: capBack(day.limit), cardUnit: cu });
        }
        if (need > 0 && tapCap !== null && need > tapCap) {
          throw cardError('tap-limit', 'This card can spend ' + cardSaid(tapCap, cu) + ' in this tap, and this payment needs more than that.',
                          { left: tapCap, need: need, turns: tap.turns, limit: capBack(tap.limit), cardUnit: cu });
        }
      }
      if (offline && (!picked || !picked.length) && card.balance >= rest && !(usable.stale > 0 && usable.pieces.length === 0)) {
        throw cardError('inexact', 'This phone is offline, so it cannot give change, and this card does not hold pieces that make exactly '
          + cardSaid(want, cu) + '. Pay an amount it can make, or pay when this phone is online.', { balance: card.balance, cardUnit: cu });
      }
      /* A one-signature card that holds enough, in pieces of more than one
       * date (it was topped up near the end of its hold): one payment is of one
       * date's pieces, and no date's alone will do. Said as what it can pay. */
      if (all4 && (!picked || !picked.length) && !offline && sumProofs(have) >= rest) {
        var most = cardDateGroups(have).reduce(function (n, g) { return Math.max(n, sumProofs(g)); }, 0);
        if (most < sumProofs(have)) {
          throw cardError('two-dates', 'This card’s money was put on it at two different times, and one payment can use only one of them. '
            + 'The most it can pay at once is ' + cardSaid(most, cu) + ': take the payment in two parts.', { balance: card.balance, most: most, cardUnit: cu });
        }
      }
      /* A one-signature card that holds enough, in more pieces than it signs
       * for at once: said as that, with the most it can pay in one go (its
       * largest pieces, as many as a signature takes). */
      if (all4 && (!picked || !picked.length) && !offline && sumProofs(have) >= rest) {
        var cap4 = (card.info && card.info.many) ? CARD_ALL_WIDE : CARD_ALL_MOST;
        var atOnce = cardDateGroups(have).reduce(function (n, g) {
          var top = g.slice().sort(function (a, b) { return satsOf(b.amount) - satsOf(a.amount); }).slice(0, cap4);
          return Math.max(n, sumProofs(top));
        }, 0);
        if (atOnce < rest) {
          throw cardError('too-many', 'This card can pay ' + cardSaid(atOnce, cu) + ' at once, and no more: its money is in more pieces than it signs for in one go. Take it in parts.',
                          { balance: card.balance, most: atOnce, cardUnit: cu });
        }
      }
      if (!picked || !picked.length) {
        if (usable.stale > 0 && card.balance >= rest) {
          throw own
            /* (2.3: within a day of its date no reader pays with a piece, its owner's phone included, and the owner takes it back only a day
             * after the date: said as it is) */
            ? cardError('past-date', 'This card\u2019s money is within a day of its date, so it can\u2019t pay. It comes back to this phone with TAKE IT BACK a day after that date, and needs no card.', { stale: usable.stale })
            : cardError('renew', offline ? CARD_OFFLINE_NEAR : 'This card must be renewed by its owner before it can pay.', { stale: usable.stale });
        }
        throw cardError('not-enough', 'The card holds ' + cardSaid(card.balance, cu) + '.', { balance: card.balance, cardUnit: cu });
      }
      }
      worth = sumProofs(picked) + heldWorth;
      fee = swapFeeFor(w, picked.concat(heldProofs));
      if (!isFinite(fee) || fee < 0) fee = 0;
      /* A one-signature card: a signature for each date's pieces, thirty-two
       * at the most. A payment is one; a whole card taken off may be several,
       * each swapped by itself and each paying the mint's fee on its own. */
      // a card that burns any number signs once for a date's pieces; one that does not, for CARD_ALL_MOST at a time
      groups = all4 ? cardAllGroups(picked, (card.info && card.info.many) ? CARD_ALL_WIDE : CARD_ALL_MOST) : [];
      if (groups.length > 1 && !o.all) throw cardError('not-enough', 'The card holds ' + cardSaid(card.balance, cu) + '.', { balance: card.balance, cardUnit: cu });
      if (groups.length > 1) {
        fee = groups.reduce(function (n, g) { var f = swapFeeFor(w, g); return n + ((isFinite(f) && f > 0) ? f : 0); }, 0);
      }
      /* The most the mint's fee on the card's own pieces may be (`o.feeMost`): what a confirmation showed before the PIN (a card
       * at another mint paying this phone from there, `cardCrossQuote`). More, and the card is not asked for anything. */
      if (o.feeMost !== undefined && o.feeMost !== null && fee > Math.max(0, Number(o.feeMost) || 0)) {
        throw cardError('fee-more', 'The card\u2019s mint charges ' + cardSaid(fee, cu) + ' on the pieces this card would pay with, more than was shown. Nothing was taken.',
                        { fee: fee, shown: Math.max(0, Number(o.feeMost) || 0), cardUnit: cu });
      }
      /* What the card will make this payment wait, known before its PIN is
       * sent: said to the screen, and where it is longer than anybody holds a
       * card, the payment is not begun and the most that can be taken is said.
       * From 1.13 a payment is counted by what leaves the card, the pieces less the
       * change it is asked to make (`cardOwnChangeCut`: the part of the change it
       * does not make leaves it as the price does), with that change counted toward
       * it (two for every three pieces from 1.14, one for each before: `costed`),
       * and a second payment in this time in the field waits whether or not the
       * limit is known (`cardPaid`): a till is not told the limit, and says what it
       * can. */
      var second = !lift && cardPaid(link, card);
      if ((tap.paced && tap.limited && !lift) || second) {
        var signs, secs, unitsMost = 0;
        // the change the card makes for itself (none where the payment makes none here: all of it, or offline)
        var back = worth - fee - want;
        var cut = (ownChange && back > 0) ? cardOwnChangeCut(w, card, groups[0] || [], back) : [];
        var madeBy = cut.reduce(function (n, a) { return n + a; }, 0);
        // what leaves the card, in its own unit, as the card weighs it; with no rate to turn the other unit at, the limit's part of the guess is left out
        var leavesC = cardCeil(card, worth - madeBy);
        signs = cardWaitSigns((tap.limited && leavesC !== null) ? tap.limit : 0, leavesC === null ? 0 : leavesC, cut.length, second, true, card.info.waitOver, card.info.waitMore, card.info.waitFloor,
                              { second: card.info.waitSecond, half: card.info.waitHalf });
        unitsMost = cardWaitUnitsMost(card.info.waitOver, card.info.waitMore, card.info.waitFloor);
        secs = cardWaitSeconds(signs);
        // (the wait this phone worked out, for the signing's own time cap, `CARD_WAIT_POLLS`)
        card.waitSigns = signs;
        if (secs > CARD_WAIT_MOST) {
          var mostNow = unitsMost * tap.limit;
          // said in the unit paid in: the card's figure turned back at the rate
          mostNow = cardCeilBack(card, mostNow);
          throw cardError('tap-limit', 'This card would have to be held for ' + secs + ' seconds to pay this. Take it in parts of '
            + cardSaid(mostNow, cu) + ' or less.', { left: mostNow, need: sumProofs(picked), limit: cardCeilBack(card, tap.limit), wait: secs, paced: true, cardUnit: cu });
        }
        if (signs > 0) { try { if (typeof o.progress === 'function') o.progress({ step: 'waiting', over: (typeof card !== 'undefined' && card && card.info && card.info.waitOver) || 7, more: (typeof card !== 'undefined' && card && card.info && card.info.waitMore) || 3, floor: (typeof card !== 'undefined' && card && card.info && card.info.waitFloor) || 0, left: signs, seconds: secs, ahead: true, second: second }); } catch (eW) {} }
      }
      if (o.all) want = worth - fee;
      if (!(want > 0) || worth - fee < want) throw cardError('not-enough', 'The card holds ' + cardSaid(card.balance, cu) + '.', { balance: card.balance, cardUnit: cu });
      /* The plan, said to the screen before the card is asked to sign: whether this payment leaves change to come back to the card (the
       * pieces chosen are worth more than the price and the fee), and the wait the card will make, in ms. The screen behind the sheet
       * chooses its animation by it (26h-tap-anim.js): one tap, or PAYING, MAKING CHANGE and a second tap for ADDING CHANGE. Said only:
       * nothing here is decided by it. */
      try {
        if (typeof o.progress === 'function') {
          o.progress({ step: 'payplan', change: !o.all && !lift && worth - fee - want > 0,
                       waitMs: (typeof secs === 'number' && secs > 0) ? secs * 1000 : 0 });
        }
      } catch (ePlan) {}
      /* A card that signs for three pieces and refuses the fourth has spent
       * three for a payment that was not made, so the limit is checked for the
       * whole set before the first is asked for. */
      // what was held is already in the card's day: only what is signed now is charged to it
      // (1.23: the day is cents, and the payment weighed in them)
      // (`cap` in the card's unit as it pays: on a card of 1.23 the cents left turned back at the rate, which is exactly what fits)
      // (2.3: the card counts a payment's pieces whole in its day, its own change with them, until that change is back on it)
      var capNeed = sumProofs(picked);
      if (cap !== null && capNeed > cap) {
        throw cardError('limit', 'This card can spend ' + cardSaid(cap, cu) + ' more today, and this payment needs more than that.',
                        { left: cap, need: capNeed, turns: turns, limit: capBack(day.limit), cardUnit: cu });
      }
      if (tapCap !== null && sumProofs(picked) > tapCap) {
        throw cardError('tap-limit', 'This card can spend ' + cardSaid(tapCap, cu) + ' in this tap, and this payment needs more than that.',
                        { left: tapCap, need: sumProofs(picked), turns: tap.turns, limit: capBack(tap.limit), cardUnit: cu });
      }
      /* A card that has a PIN and will not sign this payment without it (no allowance, or less left of it than the payment takes
       * off the card, never less than the price and the mint's fee): said now, before the card is asked for anything, so the
       * sheet can end and the PIN be asked of the person. The card's own word at its signature is the truth; this only spares
       * a tap that would be refused. */
      var pinFirst = null;
      if (!pin && card.info.pinSet && picked && picked.length) {
        var leastNet = o.all ? sumProofs(picked) : want + fee;
        /* (2.3: the card's allowance counts the pieces whole, its own change with them, so its side is asked with their sum; this phone's
         * own NO PIN AMOUNT is about what the payment takes, `leastNet`) */
        var wholeSum = sumProofs(picked);
        if (cardNeedsPinAllow(card, wholeSum) || cardOverNoPinTx(card, leastNet)) {
          // (an allowance set and this payment over what is left of it: the card would answer 6A9E, LIMIT REACHED; not where only this
          // phone's NO PIN AMOUNT asks for the PIN, `cardOverNoPinTx`)
          var reached = !!(card.info.noPinOwn && card.noPin && card.noPin.set && card.info.pin !== 'blocked' && cardNeedsPinAllow(card, wholeSum));
          pinFirst = cardError('pin-needed', reached ? 'Limit reached, enter PIN.' : 'Card needs PIN entered.',
                          { early: true, need: wholeSum, set: !!(card.noPin && card.noPin.set), left: card.noPin ? card.noPin.left : 0, blocked: card.info.pin === 'blocked', limitReached: reached,
                            sheetText: CARD_PIN_SHEET, cardUnit: cu });
          /* The PIN's own tap is the shorter one (2026-11-19, the speed study's item 4): a payment online, from a till or out of this phone,
           * does in this tap, before it says the PIN is wanted, the work that needs no PIN: the pieces chosen made whole (`cardFill`, with
           * the keys of their date learnt where this phone does not know them, SPEND_ALL_BEGIN P1 = 3) and held to the mint's keys
           * (`cardPayProve`), exactly as the PIN's tap would. Nothing of it is kept but what any tap keeps: the keys of a date, for this
           * session, by the card's key (`cardKeysLearn`), which the PIN tap's own BEGIN holds the secrets to before anything is signed; and
           * each piece proved, by everything its proof is of, its point and secret as read (`cardProvedNote`). The PIN's tap reads the card
           * and the pieces chosen whole again, so a piece that is not the one proved here is read and proved again there. With no route, a
           * card's every piece is proved afresh at the tap that pays (`cardOfflineProve`), and its owner's own taking-off asks its own
           * questions of the PIN: those say the PIN is wanted at once, as before. */
          /* And where this wallet does not have the mint's keys for a keyset among the pieces chosen: said at once too, before the card or
           * the mint is waited on, and the keys asked for while the PIN is typed (`cardPayKeys`, not waited for), for the PIN's tap. */
          var keysAway = (!offline && card.info && card.info.proofs) ? (picked || []).map(function (p) { return String(p.id); })
            .filter(function (id, k, all) { return all.indexOf(id) === k && !keysetFor(w, id); }) : [];
          if (keysAway.length) {
            console.log('[foxy] card: the mint\u2019s keys for ' + keysAway.length + ' keyset(s) of its pieces are not here; the PIN is asked for now, and the keys while it is typed');
            cardPayKeys(w, keysAway);
          }
          if (offline || o.all || o.lift || keysAway.length) throw pinFirst;
        }
      }
      // chosen from the brief listing: the pieces themselves are asked for now, before the PIN; with no route, proved after
      /* A payment held from an earlier tap and whole already (`picked` empty) signs nothing new, so there is nothing new to
       * prove: what it holds was proved before the card was asked for it (`proved` on its row, held to above). */
      return cardFill(t, card, picked, w).then(function () {
        if (offline) return (picked && picked.length) ? cardOfflineProve(t, card, picked, w).then(function (n) { card.offlineProven = n; }) : undefined;
        /* Online: the pieces chosen held to the mint's keys before the PIN. One that fails is put aside and the set chosen again
         * from what is left, which pays if it covers the payment and is refused as any card that holds too little is if not. */
        return cardPayProve(t, card, picked, w, provedSlots, provedGood).then(function (r) {
          // (a date whose pieces all failed under keys learnt from a BEGIN: asked again once in this tap, `cardProveAgain`)
          return cardProveAgain(t, card, w, r, provedGood, keysAgain);
        }).then(function (r) {
          var none = (r.none || []).concat(r.unread || []);
          if ((r.unread || []).length) unprovedLate = true;
          // every piece chosen proved: the PIN, where it is wanted and was not given, is asked for now (`pinFirst`, above)
          if (!r.bad.length && !r.away.length && !none.length) {
            if (pinFirst) throw pinFirst;
            return undefined;
          }
          if (r.bad.length) asideNow(r.bad);
          if (r.away.length) {
            awayNow(r.away);
            // all of a card is all of it: what cannot be checked is not left behind unsaid
            if (o.all) throw awayRefusal();
          }
          if (none.length) {
            unprovedNow(none);
            if (o.all) {
              /* All of a card, on its owner's own phone with its PIN given: pieces with no proof that this phone did not put on it can be
               * let go of, signed for apart as pieces the mint has spent are (`burnPieces`, `cardBurnPlan`), so that the card can be emptied
               * and reset. Only once its owner has said yes to that very set, with the amount shown (`opts.dropUnchecked`: { key, set },
               * the card's key and `set`, the hash of the pieces the question named, `cardDropSet`): until then, or where the pieces now are
               * not the ones it was asked about, the taking-off is refused, saying how much (`unchecked-drop`). Not for a proof that could
               * not be read in this tap, which another tap may read. */
              if (unprovedLate || !own || !pin || !o.lift || !cardIsAll(card)) throw unprovedRefusal();
              var dropSet = cardDropSet(none);
              var yes = o.dropUnchecked;
              if (!(yes && typeof yes === 'object' && yes.key === card.key && yes.set === dropSet)) {
                var amt = (cu === 'sat' && sumProofs(none) === 1) ? '1 sat' : cardSaid(sumProofs(none), cu);
                // (an owner's own recoverable card: what is let go of comes back by RESTORE CARD after its date, if it is real money)
                var rowF = cardsOnFile()[card.key];
                var back = !!(rowF && rowF.refundKey && card.record && card.record.refundKey === rowF.refundKey);
                throw cardError('unchecked-drop', 'This card holds ' + amt + ' this phone can\u2019t check. It may be from an older load or another phone. Remove it so the card can be emptied? '
                  + (back ? 'If it\u2019s real, RESTORE LOST CARD in the menu brings it back after its date.' : 'If it\u2019s real, it\u2019s lost.'),
                  { amount: sumProofs(none), key: card.key, set: dropSet, back: back, cardUnit: cu });
              }
              none.forEach(function (p) { burnPieces.push(p); });
              console.warn('[foxy] card: its owner said yes: ' + cardSaid(sumProofs(none), cu) + ' with no proof, not put on by this phone, is let go of with the rest');
            }
          }
          /* The set chosen again without them, and what is left holds too little where they would have made it up: said as the mint
           * not answering (or, for pieces with no proof, as money this phone could not check). Where the card holds too little with them
           * too, that is said as it is, with them in what it holds. */
          return Promise.resolve().then(pickNow).then(null, function (e) {
            if (!((awayN > 0 || unprovedN > 0) && e && e.card === 'not-enough')) throw e;
            var holds = (Number(card.balance) || 0) + awaySum + unprovedSum;
            if (holds >= want) throw (awayN > 0 ? awayRefusal() : unprovedRefusal());
            throw cardError('not-enough', 'The card holds ' + cardSaid(holds, cu) + '.', { balance: holds, cardUnit: cu });
          });
        });
      });
    }).then(function (early) {
      // a payment that ended above (a held one let go) has its answer already
      if (early !== undefined) return early;
      on('signing');
      /* Each signature's row is written down as it arrives, before the card is
       * asked for the next: the row, with the outputs it was signed for
       * (CARD_SWAPS), is the only copy of the right to spend those pieces. */
      return cardSignAll(t, card, w, groups, pin, lift, o.progress, function (signedNow, plan) {
        var kept = Object.assign({ id: 'card-' + plan.id, token: encodeToken(mintOf(w), signedNow, cu),
                     // what was signed for, which is the cheaper set where the card would have waited for the other
                     // `over`: what this phone makes of the change after the swap; `cardChange`: what the card made of it itself (1.12)
                     worth: plan.net, over: o.all ? 0 : plan.net - want - plan.cardChange, cardChange: o.all ? 0 : plan.cardChange,
                     all: !!o.all, card: card.key, memo: memo, at: Date.now(), limited: !!(card.day && card.day.limited), pg: CARD_PAGE },
                     // what is kept, in the card's unit, under that unit's names
                     cardFig(cu, o.all ? plan.net : want));
        // paying out of this phone: what the swap gives is held for the payment (`cardSwapTaken`), and a late answer goes back to the card (`cardSettle`)
        if (o.holdFor) kept.send = true;
        // (held for this phone's own payment of its invoice: kept by it if that payment is not made, `cardOutKeep`)
        if (o.holdFor && o.holdKeep) kept.tillKeeps = true;
        /* With no route: the outputs as they were signed for and the swap's row, for the kept payment's record (`cardKeepSigned`),
         * which keeps the whole request. Not written with the TAKEN row: the record is made from this in memory. */
        var swapCopy = offline ? { outputs: plan.outputs.map(function (x) { return { amount: x.amount, B_: x.B_ }; }),
                                   spec: { id: plan.id, keyset: plan.keyset, counter: plan.counter, amounts: plan.amounts.slice(), digest: plan.digest } } : null;
        mustSave(CARD_TAKEN, cardStore(CARD_TAKEN).filter(function (x) { return !(x && held && x.id === held.id); }).concat([kept]));
        if (swapCopy) Object.defineProperty(kept, 'swapCopy', { value: swapCopy, enumerable: false });
        return kept;
      }, { want: want, all: !!o.all, memo: memo, own: ownChange, exact: !!o.holdFor, proved: offline, lift: !!o.lift },
      /* (a cheaper set is had only by a card before 1.12, `cardRefillPick`, and a card keeps the mint's proofs from 1.20: there is
       * nothing to hold its pieces to) */
      (cheaper && !o.all) ? { group: cheaper, fill: function () { return cardFill(t, card, cheaper, w); } } : null, burnGroups);
    }).then(function (answer) {
      // a card whose every piece the mint has spent: let go of, and nothing to swap (`cardBurnOnly`)
      if (answer && answer.burnOnly) return answer;
      // when the card had signed, to say in the log how long after it its sheet was told to go
      var signedAt = Date.now();
      // a card that signs for each piece answers the pieces; a one-signature card, its rows and the pieces
      var made = (answer && !Array.isArray(answer) && answer.rows) || [];
      var fresh = Array.isArray(answer) ? answer : ((answer && answer.signed) || []);
      /* This phone's own card has now proved its key, by signing: what was
       * read from it at the start of this tap is written down, as a proved
       * read's always was, and then what it has just signed for is marked.
       * Not from a brief read, which has no nonces to write down. */
      if (own && fresh.length && !card.proved && !card.bare) cardRemember(card, card.pieces.concat(awayKept, unprovedKept), true);
      if (own) cardSpentHere(card.key, fresh.map(function (pr) { var parts = cardSecretParts(pr.secret); return parts ? parts.nonce : ''; }));
      // the pieces the mint had spent, let go of after the money came off (`burnGroups`): off the card as far as anything here is concerned
      var burnedNow = (answer && !Array.isArray(answer) && answer.burned) || [];
      var burnedNonces = burnedNow.map(function (pr) { var parts = cardSecretParts(pr.secret); return parts ? parts.nonce : ''; });
      spentOff = sumProofs(burnedNow);
      if (own && burnedNonces.length) cardSpentHere(card.key, burnedNonces);
      // with what was signed for this payment before the card left, where it was taken up again
      var signed = heldProofs.concat(fresh);
      signedNonces = signed.map(function (pr) { var parts = cardSecretParts(pr.secret); return parts ? parts.nonce : ''; });
      // a holder's own taking-off lets the card go and does not read it again (`opts.hold` does): what is on it is worked out from the read
      if (o.lift && !o.hold) afterCard = cardAfterTake(cardAsLeft(), signedNonces.concat(burnedNonces), lift);
      seenAfter(signedNonces.concat(burnedNonces));
      if (made.length) {
        row = made[0];
        moreRows = moreRows.concat(made.slice(1));
      } else {
        var token = encodeToken(mintOf(w), signed, cu);
        // a payment taken up that was signed with the card's own change in it: that part of the change is not this phone's to make
        var spec0 = cardSwapFor(signed);
        var cc0 = (spec0 && spec0.change && Array.isArray(spec0.change.outs)) ? spec0.change.outs.reduce(function (n, x) { return n + satsOf(x.amount); }, 0) : 0;
        row = Object.assign({ id: 'card-' + piecesFingerprint(signed), token: token, worth: worth - fee, over: Math.max(0, worth - fee - want - cc0), cardChange: cc0,
                all: !!o.all, card: card.key, memo: memo, at: Date.now(), limited: !!(card.day && card.day.limited), pg: CARD_PAGE,
                // paying out of this phone (`o.holdFor`): what the swap gives is held for the payment (`cardSwapTaken`)
                send: !!o.holdFor }, (o.holdFor && o.holdKeep) ? { tillKeeps: true } : {}, cardFig(cu, want));
        // written down before the card is let go: from here this row is the only copy of the right to spend the pieces (and the held one is part of it)
        mustSave(CARD_TAKEN, cardStore(CARD_TAKEN).filter(function (x) { return !(x && held && x.id === held.id); }).concat([row]));
      }
      if (offline) {
        var kept = cardKeepSigned(row, signed, card, w, keepOpts);
        on('done');
        return { unit: kept.unit, amount: kept.amount, sats: kept.sats, hash: kept.hash, kept: true, date: kept.date, change: null };
      }
      /* The card has done its part, and the mint's work takes as long as Tor
       * does: it is let go now, and the person is told so, and the rest is
       * done with Foxy's own screen saying so (`cardLetGo`). */
      // whether anything is coming back to the card in this sheet: its change, or a payment held for another amount
      var changeComing = row.over > 0 || row.cardChange > 0 || letGoAfter.length > 0;
      try { console.log('[foxy] card: ' + cardPaidLine(card, cu, want, signed, (Number(row.over) || 0) + (Number(row.cardChange) || 0), !!o.all)); } catch (eL) {}
      // (the pickup order, the keeper 2026-11-21: change an earlier payment left owed to the card is read here, in the tap, and fetched once it is gone)
      var waitingRead = Promise.resolve(Array.isArray(waitingList) ? waitingList : []);
      return waitingRead.then(function (list) {
        var plan = list.length ? cardOwesPlan(card, list) : { ask: [] };
        // this payment's own change is the till's (`here`); what is asked of the mint is what an earlier payment left
        if (plan.ask.length) result0Pickup = { card: { key: card.key, info: card.info, record: card.record }, ask: plan.ask };
        return cardLetGo(link, o, changeComing);
      }).then(function () {
        released = !o.hold;
        if (result0Pickup) pickupNow = cardPickupFetch(result0Pickup, w);
        if (!o.hold) console.log('[foxy] card: let go ' + (Date.now() - signedAt) + ' ms after it signed' + (changeComing ? ' (its change is asked for when the mint has answered)' : ''));
        /* `change`: something is coming back to the card in this sheet, so its holder is told the second tap is on its way
         * (26f-flashcard.js: three buzzes), as the sheet is kept open for it. */
        on(released ? 'checking' : 'mint', { hash: row.id, change: changeComing });
        return cardSwapTaken(row, false).then(function (got) { cardConvertOnline(row, cu, keepOpts, got, w); return got; });
      }).then(function (got) {
        // the other signatures of a whole card taken off, each its own swap
        return moreRows.reduce(function (chain, r) {
          return chain.then(function (sum) {
            return cardSwapTaken(r, false).then(function (g) { return cardGot(cu, (sum.amount || 0) + ((g && g.amount) || 0)); });
          });
        }, Promise.resolve(got));
      });
    }, function (e) {
      /* A one-signature card taken away between two signatures of a whole
       * card being taken off: what it signed for is off it and is the
       * holder's, written down already (`cardSignAll`). It is swapped in, and
       * the next tap takes the rest. */
      var doneRows = (e && Array.isArray(e.rows)) ? e.rows : [];
      if (doneRows.length) {
        var donePieces = (e && e.signedAll) || [];
        if (own) cardSpentHere(card.key, donePieces.map(function (pr) { var parts = cardSecretParts(pr.secret); return parts ? parts.nonce : ''; }));
        console.warn('[foxy] card: the card signed for ' + doneRows.length + ' of ' + groups.length + ' parts and left; what it signed is kept as part of the withdrawal');
        return moreRows.concat(doneRows).reduce(function (chain, r) {
          return chain.then(function (sum) {
            return cardSwapTaken(r, false).then(function (g) { return cardGot(cu, sum.amount + ((g && g.amount) || 0)); });
          });
        }, Promise.resolve(cardGot(cu, 0))).then(function (sum) {
          /* Every part with money in it was signed for, and the card left (or refused) while letting go of the pieces the mint had spent
           * (`burnGroups`): all the money is in this phone, and nothing of it is left on the card. What is still on it is spent, and the
           * next WITHDRAW ALL or RESET lets it go (`spentLeft`). */
          if (burnGroups.length && doneRows.length === groups.length) {
            var letGo = sumProofs((e && e.burned) || []);
            var spentLeft = Math.max(0, sumProofs(burnPieces) - letGo);
            throw cardError('partial', cardSaid(sum.amount, cu) + ' came off the card into this phone. ' + cardSaid(spentLeft, cu)
              + ' the mint says is already spent is still on the card: WITHDRAW ALL or RESET clears it.',
              { unit: cu, cardUnit: cu, amount: sum.amount, sats: sum.sats, left: 0, spentLeft: spentLeft, hash: doneRows[0].id });
          }
          throw cardError('partial', 'The card was taken away before it had signed for all of it. ' + cardSaid(sum.amount, cu)
            + ' came off it into this phone; tap it again for the rest.',
            { unit: cu, cardUnit: cu, amount: sum.amount, sats: sum.sats, left: Math.max(0, card.balance - sumProofs(donePieces) - sumProofs(burnPieces)), hash: doneRows[0].id });
        });
      }
      /* The card left, or refused, part-way through signing. What it did
       * sign for it has marked spent, and those pieces are the holder's
       * money with only this phone able to move them: they go back to the
       * card, by the same road as change. */
      var some = (e && e.signed) || [];
      if (!some.length) throw e;
      /* A payment the card left part way through: what it signed is held for
       * its next tap here, which signs only the rest (`cardHeld`), with what was
       * held from an earlier tap of the same payment. Nothing is paid yet, and
       * nothing has to be written back to the card. */
      if (!o.lift && e && e.card === 'gone') {
        var holding = heldProofs.concat(some);
        // the piece it was signing when it left, which it may have signed with the answer lost (`tornSats`)
        var inFlight = picked && picked[(e.signed || []).length];
        var flightParts = inFlight ? cardSecretParts(inFlight.secret) : null;
        var torn = ((held && held.resume && held.resume.torn) || []).slice();
        if (flightParts && flightParts.nonce) torn.push({ nonce: flightParts.nonce, amount: satsOf(inFlight.amount) });
        var keep = { id: 'card-' + piecesFingerprint(holding),
                     token: encodeToken(mintOf(w), holding, cu), unit: cu,
                     sats: 0, worth: sumProofs(holding), over: sumProofs(holding), all: false, card: card.key,
                     memo: 'card, not completed', at: Date.now(), refund: true,
                     // proved here with no route, all of it: this tap's pieces, and those held from before
                     resume: { want: want, torn: torn, proved: !!(offline && (!heldProofs.length || (held && held.resume && held.resume.proved))) } };
        mustSave(CARD_TAKEN, cardStore(CARD_TAKEN).filter(function (x) { return !(x && held && x.id === held.id); }).concat([keep]));
        console.warn('[foxy] card: the card signed for ' + some.length + ' of ' + picked.length + ' pieces and left; '
          + sumProofs(holding) + ' of ' + cardSaid(want, cu) + ' are held for its next tap, which signs the rest');
        throw cardError('interrupted', 'The card was taken away before it had signed for all of it. Nothing is paid yet: tap it again to finish.',
                        { owed: sumProofs(holding), held: sumProofs(holding), want: want, resumable: true, made: false, cardUnit: cu, key: card.key });
      }
      // a refusal or a bad signature is not taken up again: what was held from before goes back with what was signed now
      if (!o.lift && heldProofs.length) some = heldProofs.concat(some);
      /* A holder taking money off their own card, and not holding it for a
       * write after (`o.lift`, not `o.hold`): what the card signed before it
       * left is already off the card, and is theirs. It is kept, in this
       * phone, as a withdrawal of that much, and the next tap takes the rest.
       * It used to go back onto the card, so a withdrawal cut short came to
       * nothing, and one of many pieces, held for longer than a person holds
       * a card, could never finish. */
      if (o.lift && !o.hold) {
        var partNet = sumProofs(some) - (function () { var f = swapFeeFor(w, some); return (isFinite(f) && f > 0) ? f : 0; })();
        partNet = Math.max(0, partNet);
        var partKeep = o.all ? partNet : Math.min(want, partNet);
        var part = Object.assign({ id: 'card-' + piecesFingerprint(some), token: encodeToken(mintOf(w), some, cu),
                     worth: partNet, over: partNet - partKeep, all: !!o.all, card: card.key, memo: memo, at: Date.now(),
                     limited: !!(card.day && card.day.limited), partial: true }, cardFig(cu, partKeep));
        var partNonces = some.map(function (pr) { var parts = cardSecretParts(pr.secret); return parts ? parts.nonce : ''; });
        if (own) cardSpentHere(card.key, partNonces);
        mustSave(CARD_TAKEN, cardStore(CARD_TAKEN).concat([part]));
        console.warn('[foxy] card: the card signed for ' + some.length + ' of ' + picked.length + ' pieces and left; what it signed is kept as part of the withdrawal');
        var rest = o.all ? Math.max(0, card.balance - sumProofs(some)) : Math.max(0, want - partKeep);
        return cardSwapTaken(part, false).then(function (got) {
          return cardOweBack(part, w, card, partNonces, got);
        }).then(function () {
          throw cardError('partial', 'The card was taken away before it had signed for all of it. ' + cardSaid(partKeep, cu)
            + ' came off it into this phone; tap it again for the rest.', { unit: cu, cardUnit: cu, amount: partKeep, sats: cu === 'sat' ? partKeep : 0, left: rest, hash: part.id });
        });
      }
      var back = { id: 'card-' + piecesFingerprint(some), token: encodeToken(mintOf(w), some, cu), unit: cu,
                   sats: 0, worth: sumProofs(some), over: sumProofs(some), all: false, card: card.key, memo: 'card, not completed', at: Date.now(),
                   refund: true };
      mustSave(CARD_TAKEN, cardStore(CARD_TAKEN).filter(function (x) { return !(x && held && x.id === held.id); }).concat([back]));
      console.warn('[foxy] card: the card signed for ' + some.length + ' of ' + picked.length + ' pieces and left; what it signed goes back to it');
      var signedHere = some.map(function (pr) { var parts = cardSecretParts(pr.secret); return parts ? parts.nonce : ''; });
      return cardReturn(back, card, w, signedHere).then(function (made) {
        if (made) throw cardError('interrupted', 'The card was taken away too soon. Nothing was paid, and ' + (cu === 'sat' ? sumProofs(some) + ' sats are' : moneyWords(sumProofs(some), cu) + ' is') + ' waiting to go back on it.', { owed: sumProofs(some), made: true, cardUnit: cu });
        throw cardError('interrupted', 'The card was taken away too soon. Nothing was paid; what it signed for will go back to it when the mint answers.', { owed: sumProofs(some), made: false, cardUnit: cu });
      }, function () {
        throw cardError('interrupted', 'The card was taken away too soon. Nothing was paid; what it signed for will go back to it when the mint answers.', { owed: sumProofs(some), made: false, cardUnit: cu });
      });
    }).then(function (got) {
      if (got && got.burnOnly) return got.burnOnly;
      // held for another amount: let go now this payment is done (offline, at the next settling)
      if (offline) { letGoAfter.forEach(function (r) { cardHeldRelease(r, null); }); return got; }
      // in the card's unit: `amount`, and `sats` for a bitcoin card only (0 for a dollar card: no cents under that name)
      result = /** @type {any} */ ({ unit: cu, amount: want, sats: cu === 'sat' ? want : 0, hash: row.id, change: null, torn: tornSats });
      // (the change an earlier payment left, asked of the mint with the card gone: resolves what of it is now in hand, for the change tap)
      if (pickupNow) result.pickup = pickupNow;
      // (pieces put aside, in the card's unit: never named, never money here; the card's screen says it as a read that found them does)
      if (asideN > 0) { result.fake = asideN; result.fakeAmount = asideSum; result.key = card.key; }
      // (what the mint had spent and the card has let go of, in the card's unit: never money, and never in `amount`)
      if (spentOff > 0) result.spentOff = spentOff;
      if (afterCard) result.card = afterCard;
      if (allOther) result.more = allOther;
      /* Paying out of this phone: the pieces the swap gave for the payment, held to one side (`cardOutHold`), by the name the
       * payment asks for them by (`pay`, `opts.held`). Marked as being in hand, so the sweep for ones left behind leaves them. */
      if (row.send) {
        var heldId = 'cardout-' + row.id;
        var heldNow = load(K.held, {})[heldId];
        // in the card's unit: `heldAmount`, and `heldSats` the same for a bitcoin card (0 for a dollar card's)
        if (heldNow) {
          result.held = heldId; result.heldAmount = sumProofs(heldNow.proofs || []); result.heldSats = cu === 'sat' ? result.heldAmount : 0;
          cardOutBusy[heldId] = Date.now();
        }
      }
      /* Change: what the card paid over, less what it costs to make and for the
       * card to spend again (`changeFromPile`), locked to the card again with
       * the date of what it paid with, cut to fill the gaps in its drawer, and
       * owed to it (`cardOweBack`). The receiver keeps exactly what it asked for;
       * where the change is too small to make, the sat or two over stay with the
       * payment and its entry says so. */
      return cardOweBack(row, w, card, signedNonces, got, { making: function () { on(released ? 'making' : 'change', { hash: row.id }); } })
        .then(function (owe) {
          /* The change the card made for itself (software 1.12) is owed to it already, from the swap's answer; it goes back
           * with whatever was made here. One whose signatures this phone has not heard yet (the answer was lost) is written
           * down as due, and said as change not made yet. */
          var promised = row.all ? 0 : Math.round(Number(row.cardChange) || 0);
          var viaCard = promised > 0 ? cardBlindOwed(row.id).amount : 0;
          var madeHere = (!owe.unmade && owe.amount > 0) ? owe.amount : 0;
          var total = viaCard + madeHere;
          // the change in the card's unit, as the result says it: `amount`, and `sats` for a bitcoin card only
          // (and the card it is owed to, by its key: the change tap is held to that card, and the payment's PIN goes to no other, 26f `fcWriteRun`)
          var said = function (n, more) { return Object.assign(cardGot(cu, n), { card: card.key }, more); };
          if (!(total > 0) && (owe.unmade || promised > 0)) { result.change = said(owe.unmade ? owe.owed : promised, { written: false, unmade: true }); return null; }
          if (!(total > 0)) return null;
          /* The card has gone: its change waits for the next tap (RECEIVE). */
          if (released) { result.change = said(total, { written: false }); return null; }
          /* Back onto the card now: the tap is still open and its PIN still
           * stands. Not read again first: choosing the applet again ends the
           * session the PIN was verified in, and what was read at the start
           * of the tap is still what is on the card but for what it spent. */
          return cardWriteOwed(t, card, o.progress).then(function (wrote) {
            result.change = said(total, { written: wrote.left.length === 0 });
          }, function () {
            result.change = said(total, { written: false });
          });
        }).then(function () {
          if (!letGoAfter.length) return null;
          // made into pieces for the card and owed to it, so the same second tap that takes the change puts it back
          // each in turn, and said as one: what all of them come to, made only where every one was
          return letGoAfter.reduce(function (chain, r) {
            return chain.then(function (sum) {
              return cardHeldRelease(r, w).then(function (back) {
                if (!sum) return back;
                return Object.assign({}, sum, { amount: satsOf(sum.amount) + satsOf(back.amount), sats: satsOf(sum.sats) + satsOf(back.sats), made: !!(sum.made && back.made) });
              });
            });
          }, Promise.resolve(/** @type {any} */ (null))).then(function (back) { result.letGo = back; });
        }).then(function () {
          // a sheet kept for the change says nothing of being done: what comes next (the change, or the end) says it
          if (!o.keepSheet) on('done');
          // told: the last write of the tap (`cardUntoldMark`)
          if (memo === 'card' && !o.all && !o.lift) { try { if (load(K.log, []).some(function (e) { return e && e.hash === row.id && e.untold === true; })) amendTx(row.id, { untold: false }); } catch (eU) {} }
          return result;
        });
    }).then(null, function (e) {
      // this sale, paid before Foxy closed (`cardPaidBefore`): its answer, and nothing was asked of the card
      if (e && e.cardAlready) { if (!o.keepSheet) on('done'); return e.cardAlready; }
      // the pieces let go of before the card left, where it left among them: they are off it, and the money that came off is said as ever
      if (e && typeof e === 'object' && Array.isArray(e.burned) && e.burned.length && own) {
        cardSpentHere(card.key, e.burned.map(function (pr) { var parts = cardSecretParts(pr.secret); return parts ? parts.nonce : ''; }));
      }
      // the mint has not answered: the card is as the tap left it all the same, and the screen that waits for the answer shows that
      if (e && e.card === 'waiting' && afterCard) e.after = afterCard;
      // every refusal once the card is read says its unit, so a figure on it is said in that unit (`pin-needed` from the card's own word too)
      if (e && typeof e === 'object' && e.card && card && card.record && e.cardUnit === undefined) { try { e.cardUnit = card.record.unit; } catch (x) {} }
      // and the pieces put aside before it, as a payment made says them
      if (e && typeof e === 'object' && asideN > 0 && card) { try { e.fake = asideN; e.fakeAmount = asideSum; if (!e.key) e.key = card.key; } catch (x2) {} }
      throw e;
    });

    /* This phone's own card, once it has signed: what MY CARDS and its screen as last seen say it holds is the read at the start of this tap
     * less what it signed for (`cardAfterTake`, by place where the read was short), with no new read: the payment, a withdrawal or a
     * card's SWAP is known here exactly, and the card's next tap shows anything else (the keeper's report of 2026-11-21: a card showed
     * what it held before). The change written back later is a write of this phone's, and notes itself (`cardWrite`). Never fails. */
    function seenAfter(nonces) {
      if (!own) return;
      try {
        var nonceOf = function (p) { var parts = p && cardSecretParts(p.secret); return parts ? parts.nonce : ''; };
        var off = /** @type {Object<string, boolean>} */ ({});
        (nonces || []).forEach(function (n) { if (n) off[n] = true; });
        var places = /** @type {Object<string, boolean>} */ ({});
        (picked || []).concat(burnPieces || []).forEach(function (p) { if (p && p.slot >= 0 && off[nonceOf(p)]) places[String(p.slot)] = true; });
        var after = afterCard || cardAfterTake(cardAsLeft(), nonces, lift, places);
        if (after) cardSeenNote(after);
      } catch (eSeen) { console.warn('[foxy] card: what it holds now could not be kept for MY CARDS'); }
    }

    /* The card as the tap read it, the pieces put aside with it (`asideNow`): they are on it still, and what it is shown holding after a
     * taking-off is what is on it, with the proof that failed kept on the piece for the screen's own check. */
    function cardAsLeft() {
      if ((!asideKept.length && !awayKept.length && !unprovedKept.length) || card.whole) return card;
      return Object.assign({}, card, { pieces: card.pieces.concat(asideKept, awayKept, unprovedKept), balance: (Number(card.balance) || 0) + asideSum + awaySum + unprovedSum });
    }

    /* Every piece the holder is taking off is one the mint has spent: nothing to swap, and nothing comes into this phone. The card signs
     * for them under the PIN and the lifted limit, as for any taking-off (`cardSignAll` with its `burn` groups alone), and lets them go:
     * its balance is then what it can spend, and an empty card can be reset. Resolves { burnOnly: result }, the result as a taking-off's
     * with nothing taken (`amount` 0, no entry) and `spentOff`, what the card let go of, in its unit. */
    function cardBurnOnly() {
      on('signing');
      return cardSignAll(t, card, w, [], pin, lift, o.progress, function () { return null; }, null, null, burnGroups).then(function (r) {
        var gone = (r.burned || []).map(function (pr) { var parts = cardSecretParts(pr.secret); return parts ? parts.nonce : ''; });
        if (own) cardSpentHere(card.key, gone);
        spentOff = sumProofs(r.burned || []);
        if (o.lift && !o.hold) afterCard = cardAfterTake(cardAsLeft(), gone, lift);
        seenAfter(gone);
        console.log('[foxy] card: ' + cardSaid(spentOff, cu) + ' the mint had spent is off the card; nothing else was on it to take');
        return cardLetGo(link, o, false).then(function () {
          released = !o.hold;
          /* Signatures had back from an earlier taking-off cut short (`cardAskedBack`, `moreRows`): that money is the holder's, and is
           * swapped in now as in any taking-off, though nothing was left on the card to take. */
          return moreRows.reduce(function (chain, r) {
            return chain.then(function (sum) {
              return cardSwapTaken(r, false).then(function (g) { return cardGot(cu, (sum.amount || 0) + ((g && g.amount) || 0)); });
            });
          }, Promise.resolve(cardGot(cu, 0)));
        }).then(function (got) {
          if (!o.keepSheet) on('done');
          var out = /** @type {any} */ (Object.assign({ unit: cu, hash: moreRows.length ? moreRows[0].id : '', change: null, torn: 0, spentOff: spentOff }, got));
          if (afterCard) out.card = afterCard;
          if (allOther) out.more = allOther;
          if (asideN > 0) { out.fake = asideN; out.fakeAmount = asideSum; out.key = card.key; }
          return { burnOnly: out };
        });
      });
    }
  }

  /* The card's part is over: it has signed, and nothing more is asked of it.
   * Its sheet is ended ("Done. See the screen.") and the mint, which takes
   * as long as it takes, is asked with the card gone. Not for a flow that
   * goes on to speak to the card again (`o.hold`: a renewal writes to it, a move
   * reads it last), and nothing is sent to a link that has no way to let go
   * (a test's bare model: it is simply not spoken to again). Resolves
   * when the sheet has been told. */
  function cardLetGo(link, o, more) {
    if (o.hold || !link) return Promise.resolve();
    // (the card is let go: from here the mint may be asked, `cardWhenFree`)
    cardHeldClose(link, true);
    /* The card has signed: it is let go at once, whether or not change is coming back to it, with the phone's own tick as the sheet closes
     * (CARD_TICK_LINE, "Done. See the screen."), and Foxy's own screen says the rest (REMOVE, then CHECKING). The holder is not
     * asked to hold the card while the mint answers: that wait is the mint's, and a card held through it reads as a wait for a limit.
     * Change that is owed is asked for with the change tap when the mint has answered (26f-flashcard.js, `fcReceiveNow`), or goes on at
     * the card's next tap anywhere. (`o.keepSheet`: the one flow that has asked for a sheet kept open no longer has one; it is let go the
     * same way.) */
    if (o.keepSheet && typeof link.release === 'function') {
      return Promise.resolve().then(function () { return link.release(); }).then(function () {}, function () {});
    }
    if (typeof link.release !== 'function') return Promise.resolve();
    return Promise.resolve().then(function () { return link.release(); }).then(function () {}, function () {});
  }

  /* How a tap's sheet ends, named for the phone (`cardEnd`'s `outcome`; Foxy/Flashcard/CardGate.swift holds the one table that turns an
   * outcome into the tick or the "!", and tests/card-end-marks.js holds this file's outcomes to it). The tick is for a tap that finished
   * what it was for (`done`, `released`). A failure is named by its kind (`e.card`), and anything that leaves the person something to do
   * or went wrong ends with the "!" and a line that says what to do next: the app's own words where it has them (`CARD_END_WORDS`), and
   * otherwise the failure's own message. A payment's PIN or limit is `pin-needed` or `limit-reached`; the pieces of a payment the mint
   * refused put back on the card are `payment-failed`. */
  /* The line the sheet's tick ends with, for every tap that finished what it was for (the keeper's words of 2026-11-19): Foxy's own screen
   * says the rest. */
  var CARD_TICK_LINE = 'Done. See the screen.';
  var CARD_END_WORDS = {
    'pin-needed': 'Enter the card\u2019s PIN on the screen.',
    'limit-reached': 'Limit reached. Enter the PIN on the screen.',
    'wrong-pin': 'Wrong PIN. Try again on the screen.',
    'tap-again': 'Tap the card again.',
    'payment-failed': 'Payment did not go through.',
    'other-mint': 'See the screen.',
    'not-enough': 'See the screen.',
  };
  function cardEndLine(outcome) { return CARD_END_WORDS[outcome] || ''; }
  function cardEndOf(e) {
    var kind = (e && e.card) ? String(e.card) : 'error';
    var outcome = kind;
    if (kind === 'pin-needed' && e.limitReached) outcome = 'limit-reached';
    if (e && e.putBackDone) outcome = 'payment-failed';
    var line = cardEndLine(outcome);
    // what the flow put right in the sheet before it failed (`e.sheetText`: set up the card first), where the table has no words of its own
    if (!line && e && e.sheetText) line = String(e.sheetText).slice(0, 110);
    if (!line) {
      // a failure the screen explains (the card holds the other currency, is somebody else's, has a limit) is "See the screen."; the card going wrong says so
      var physical = { gone: 1, cancelled: 1, interrupted: 1, partial: 1, 'keep-holding': 1, 'tap-limit': 1, lost: 1, timeout: 1, unknown: 1, chip: 1, fake: 1, 'bad-signature': 1, 'wrong-signer': 1, spent: 1, error: 1 };
      line = physical[kind] ? ((kind === 'gone') ? 'Card taken away too soon.' : String((e && e.message) || 'That did not work').slice(0, 90)) : 'See the screen.';
    }
    return { outcome: outcome, text: line };
  }

  /* Pieces a card signed for a payment that was not made, on their way back
   * to it: swapped into this phone and straight out again as pieces locked to
   * the card, owed to it (`cardOweBack`). */
  function cardReturn(row, card, w, signedNonces) {
    return cardSwapTaken(row).then(function (got) {
      return cardOweBack(row, w, card, signedNonces, got).then(function (r) { return r.made || null; });
    });
  }

  /* What a card's row owes the card back once its swap has landed: a payment's
   * over-payment (`row.over`), or the whole of a refund row (pieces the card
   * signed for a payment that was not made, `row.refund`). Made from this
   * phone's pile, locked to the card with the latest date its pieces had (and
   * the refund key their secrets name), and filed as owed to the card, so its
   * next tap writes it back.
   *
   * One road for both times it happens: in the tap, after the swap, and later,
   * when an answer that was lost is found (`cardSettle`). The second was missing,
   * and a receiver whose answer was lost kept the card's over-payment. Never
   * twice for one row: change already filed for it, or an entry that already
   * says where its change went, is left alone.
   *
   * `card` is the card as read in this tap (the change is cut to fill its
   * drawer), or null on a later settle (the change is its plain powers of two).
   * `got` is what the swap gave, for a refund row. `opts.making` is told just
   * before the change is made. Resolves { sats, owed, kept, made }: `kept` where
   * the change was too small to make (or could not be made), and the payment
   * keeps it, its entry then the gross. */
  function cardOweBack(row, w, card, signedNonces, got, opts) {
    var o = opts || {};
    /* In the row's own unit, made with that unit's wallet: a dollar card's change is cents from this phone's dollar pile. A
     * caller that has the sat wallet in hand (a settling, a retry) is given the dollar wallet here, on its circuit. */
    var u = cardRowUnit(row);
    if (u !== 'sat' && w && recordUnit(w) !== u) {
      return cardWalletFor(u, w, false).then(function (uw) { return cardOweBack(row, uw, card, signedNonces, got, opts); });
    }
    var refundRow = !!row.refund;
    // (what a swap gave, as `cardSwapTaken` says it: `amount` in the row's unit, or `sats` from a caller that says only that)
    var gotN = got ? (got.amount != null ? got.amount : got.sats) : 0;
    var owed = refundRow
      ? Math.max(0, Math.round(Number(gotN || row.worth) || 0))
      : (row.all ? 0 : Math.max(0, Math.round(Number(row.over) || 0)));
    /* What the card made of the change itself (software 1.12) is not made here and is owed
     * already (`cardSwapFixed`); the entry says so, with what is made here if any is. `owed` is
     * the part this phone makes, after the swap, from its own pile: all of the change before 1.12, and after it the
     * part the card was not asked for (more pieces than it keeps openings for, say). */
    var viaCard = row.all ? 0 : Math.max(0, Math.round(Number(row.cardChange) || 0));
    /* The change this phone was to make is kept here after all (`changeSettled` with nothing sent): the entry says what this phone
     * holds of the payment, which is the pieces less what the card made of the change for itself. This phone never held that part,
     * and an entry of the whole said more had come in than had. */
    var keptHere = function () {
      try { FoxyWallet.changeSettled(row.id, 0); } catch (x) {}
      if (viaCard > 0) { try { cardAmend(row.id, { sats: Math.max(0, Math.round(Number(row.worth) || 0) - viaCard) }, u); } catch (x8) {} }
    };
    // what this answers is in the row's unit: `amount`, with `sats` the same for a bitcoin card's and 0 for a dollar card's
    var answer = function (n, more) { return Object.assign(cardGot(u, n), more); };
    if (!(owed > 0)) {
      if (viaCard > 0) cardChangeNote(row, viaCard);
      return Promise.resolve(answer(0, { owed: 0, kept: false }));
    }
    /* `row.outBack`: the price of a payment a card was to make out of this phone, which was not made, going back to the card
     * whole (`cardOutBack`). Its entry has said what the card made of its own change already, which is no reason to keep this:
     * only a put-back already filed for it is. */
    var outBack = !!row.outBack;
    /* `row.outChange`: the change of a payment a card made out of this phone (the reserve an on-chain payment did not use), owed
     * to the card the same way. The payment was made, so its entries say change and not "not completed"; and its own is
     * filed apart from the card's own change for the same tap, which this neither stands for nor is stood for by. */
    var outChange = !!row.outChange;
    var already = cardOwedFor(row.id, outChange, outBack);
    var entry = null;
    try { entry = (load(K.log, []) || []).filter(function (e) { return e && e.hash === row.id; })[0] || null; } catch (x0) { entry = null; }
    var settledState = !outBack && !outChange && entry && /^(not handed|given back|never came|never sent|came back)$/.test(String(entry.changeState || ''));
    // a retry (`opts.retry`) is of change that was never sent, and is made now (the card's own change, owed beside it, has said 'not handed' already)
    if (settledState && o.retry && (entry.changeState === 'never sent' || viaCard > 0)) settledState = false;
    if (already || settledState) return Promise.resolve(answer(0, { owed: owed, kept: false }));
    var back = changeFromPile(w, owed, u);
    if (!(back > 0)) {
      keptHere();
      return Promise.resolve(answer(0, { owed: owed, kept: true }));
    }
    var key = (card && card.key) || row.card;
    /* Locked as the pieces it paid with were (2.3, keys per load): to the card's key for their date and its refund key for that date, as
     * their secrets name them, which the card's own answer to the payment said (`cardSignGroup`). A payment is of one date, so they name
     * one pair; pieces that name more than one, or none, are not locked to here and the change is kept (below, `unmade`). Never the
     * card's own key, which it never signs with. */
    var date = 0, refundKey = '', lockKey = '', pairs = {}, sigAll = cardIsAll(card);
    try {
      ((FoxyWallet.tokenInfo(row.token) || {}).proofs || []).forEach(function (pr) {
        var parts = cardSecretParts(pr.secret);
        if (!parts) return;
        // written as the pieces it paid with were: a one-signature card's carry its flag
        if (parts.all) sigAll = true;
        pairs[parts.key + '|' + (parts.date || 0) + '|' + parts.refundKey] = true;
        date = parts.date || 0;
        lockKey = parts.key;
        refundKey = parts.refundKey || '';
      });
    } catch (e) {}
    var dated = !!(refundKey && date);
    if (Object.keys(pairs).length !== 1 || !/^0[23][0-9a-f]{64}$/.test(lockKey) || lockKey === String(key).toLowerCase()) {
      console.warn('[foxy] card: the pieces of a card payment do not name one date’s keys; its change is kept here');
      keptHere();
      cardDueNote(row, owed);
      return Promise.resolve(answer(0, { owed: owed, kept: true, unmade: true, due: true }));
    }
    /* The entry says what was kept, what came in and what goes back, whoever
     * wrote it first: the tap's own receive does, but the wallet's own recovery
     * of a lost answer writes a plain receive of the gross. */
    try {
      /* Paying out of this phone, put back: the entry had the price come off the card into this phone, and the price goes
       * back now, so it is taken off what the entry says stayed (and the card's own list says it is going back on). */
      // (each figure in the entry's own unit: `cardAmend`, `cardEntryFig`)
      if (outBack) cardAmend(row.id, { memo: 'card, not completed', changeState: 'making', changeSats: owed, grossSats: owed,
                                       sats: Math.max(0, Math.round(cardEntryFig(entry, 'sats')) - owed) }, u);
      /* Its change, going back: what came off the card stays what it was (`grossSats`), and what this phone kept of it is less
       * the change, which is added to any the card already had back from the same tap. */
      else if (outChange) {
        var was = Math.round(cardEntryFig(entry, 'sats'));
        cardAmend(row.id, { changeState: 'making', changeSats: Math.round((entry && entry.changeState ? cardEntryFig(entry, 'changeSats') : 0) || 0) + owed,
                            grossSats: Math.round(cardEntryFig(entry, 'grossSats')) || was, sats: Math.max(0, was - owed) }, u);
      }
      else cardAmend(row.id, refundRow ? { memo: 'card, not completed', changeState: 'making', changeSats: owed + viaCard, grossSats: owed + viaCard, sats: 0 }
                                  : { changeState: 'making', sats: cardRowAmt(row),
                                      grossSats: Math.max(0, Math.round(Number(row.worth) || 0)), changeSats: owed + viaCard }, u);
    } catch (x1) {}
    try { if (typeof o.making === 'function') o.making(); } catch (x2) {}
    return FoxyWallet.sendToken(back, { unit: u, lockTo: lockKey, lockUntil: dated ? date : undefined,
                                        // (made on a card's visit to its mint, as part of it: `cardVisit`)
                                        cardVisit: !!cardAway || undefined,
                                        refundTo: dated ? refundKey : undefined, sigAll: sigAll,
                                        denominations: cardChangeCut(w, back, card, signedNonces),
                                        purpose: 'change', forHash: row.id, owed: owed })
      .then(function (made) {
        // what the send made, in its unit (`cardMade`): `settleChangeMade` reads the entry's own names
        var madeN = cardMade(made);
        settleChangeMade(row.id, owed, { sats: madeN, fee: made.fee, back: back });
        if (card) cardPiecesOf(made.token, card);
        mustSave(CARD_OWED, cardStore(CARD_OWED).concat([Object.assign({ id: made.hash, card: key, token: made.token,
                                                           kind: refundRow ? 'refund' : 'change', forHash: row.id, at: Date.now(),
                                                           outBack: outBack || undefined, outChange: outChange || undefined,
                                                           payment: (outChange && row.payment) || undefined }, cardFig(u, madeN))]));
        try { amendTx(row.id, { changeState: 'not handed' }); } catch (x3) {}
        // and the payment's own entry says what of it is going back to the card, until it is on it (`cardWrite`)
        if (outChange && row.payment) {
          try {
            var paid = (load(K.log, []) || []).filter(function (e) { return e && e.hash === row.payment; })[0];
            if (paid) cardAmend(row.payment, { changeSats: owed, changeState: 'not handed',
                                               grossSats: Math.round(cardEntryFig(paid, 'sats')) + Math.max(0, Math.round(cardEntryFig(paid, 'feeSats'))) + owed }, u);
          } catch (x6) {}
        }
        return answer(madeN, { owed: owed, kept: false, made: made });
      }, function (e) {
        /* The payment is made; its change could not be. This phone holds it, its
         * entry says the gross, and it is written down as due to the card, to be
         * made at the next connection (`cardDueRetry`). Where the swap is still
         * being asked about (its answer lost), the entry is left as it is: the
         * wallet's own recovery finishes it, and the retry hands the change on. */
        console.warn('[foxy] card: the change for a card payment could not be made yet:', (e && e.message) || e);
        var asking = false;
        try { asking = loadSwaps().some(function (r) { return r && r.pay && r.pay.forHash === row.id; }); } catch (x5) { asking = false; }
        if (!asking) keptHere();
        cardDueNote(row, owed);
        return answer(0, { owed: owed, kept: true, unmade: true, due: true });
      });
  }

  /* Is what a card's row owes it filed already? Asked before anything is made for it, by the tap and its later settle
   * (`cardOweBack`) and by the retry of what could not be made (`cardDueRetry`), in one place so the two cannot disagree.
   * Three kinds are filed apart for one payment: the price of one out of this phone that was not made (`outBack`), the
   * change of one that was (`outChange`), and the change of a tap (neither), which the first stands for and the second
   * does not. */
  function cardOwedFor(forHash, outChange, outBack) {
    return cardStore(CARD_OWED).some(function (r) {
      return r && !r.blind && r.forHash === forHash && (outChange ? !!r.outChange : outBack ? !!r.outBack : !r.outChange);
    });
  }

  /* The entry of a payment whose change the card made for itself says it is owed to the card and not yet back on it
   * (as change made here does, `cardOweBack`): what was kept, what came in, and what goes back. Not over what has been written already. */
  function cardChangeNote(row, sats) {
    try {
      var entry = (load(K.log, []) || []).filter(function (e) { return e && e.hash === row.id; })[0];
      if (entry && entry.changeState === 'given back') return;
      // the figures in the entry's own unit (a dollar card's: `amount`, `grossAmount`, `changeAmount`, in cents)
      cardAmend(row.id, { changeState: 'not handed', sats: cardRowAmt(row),
                          grossSats: Math.max(0, Math.round(Number(row.worth) || 0)), changeSats: sats }, cardRowUnit(row));
    } catch (e) {}
  }

  /* Change that could not be had yet, written down to be had again whenever this phone connects. `blind`: the card's
   * own change (software 1.12), whose signatures the mint has made and this phone has not heard, rather than change this
   * phone could not make; it is asked for (`cardChangeOwe`), and the two are noted apart, for a payment may owe both. */
  function cardDueNote(row, owed, blind) {
    var due = cardStore(CARD_DUE);
    if (due.some(function (d) { return d && d.forHash === row.id && !!d.blind === !!blind && !!d.outBack === !!(!blind && row.outBack)
                                       && !!d.outChange === !!(!blind && row.outChange); })) return;
    // in the row's unit, under that unit's names; `worth`, `owed` and `cardChange` are in it too
    mustSave(CARD_DUE, due.concat([Object.assign({ forHash: row.id, card: row.card, token: row.token, worth: row.worth,
                                     owed: blind ? Math.round(Number(row.cardChange) || 0) : owed, refund: !!row.refund,
                                     outBack: (!blind && row.outBack) || undefined,
                                     outChange: (!blind && row.outChange) || undefined, payment: (!blind && row.outChange && row.payment) || undefined,
                                     blind: !!blind, cardChange: Math.round(Number(row.cardChange) || 0), at: Date.now() },
                                   cardFig(cardRowUnit(row), cardRowAmt(row)))]));
  }

  /* Change due to cards, made now where it can be (`CARD_DUE`). One at a time,
   * and each settled by whichever of these is true first: it is owed to the
   * card already; the wallet's own recovery of a lost answer made it (its
   * token is on the payment's entry), and it is owed to the card from there;
   * its swap is still being asked about, and it waits; it is older than
   * CARD_DUE_DAYS, and the receiver keeps it; or it is made now, from this
   * phone's pile, as the tap would have made it. Resolves
   * [{ forHash, state: 'made' | 'kept' | 'waiting', sats }]. */
  function cardDueRetry() {
    var due = cardStore(CARD_DUE);
    if (!due.length) return Promise.resolve([]);
    var w;
    try { w = need(); } catch (e) { return Promise.resolve([]); }
    if (!routeOpen()) return Promise.resolve([]);
    var out = [];
    var hereDue = canonicalMint(mintOf(w));
    return due.reduce(function (chain, d) {
      return chain.then(function () {
        if (!d || !d.forHash) return null;
        /* Due at another mint than this phone's (a card that paid this phone from its own mint, `cardAwayLeft`): made there, on a
         * visit. Made here, it was made from this mint's pile, as ecash of a mint the card is not at. */
        var dAt = cardRowMint(d);
        if (dAt && dAt !== hereDue) { out.push(Object.assign({ forHash: d.forHash, state: 'waiting', away: dAt }, cardGot(cardRowUnit(d), 0))); return null; }
        var drop = function () { mustSave(CARD_DUE, cardStore(CARD_DUE).filter(function (x) { return !(x && x.forHash === d.forHash && !!x.blind === !!d.blind && !!x.outBack === !!d.outBack && !!x.outChange === !!d.outChange); })); };
        // the card's own change, which the mint signed and this phone did not hear: asked of the mint by the blinded messages
        if (d.blind) {
          if (cardStore(CARD_OWED).some(function (r) { return r && r.blind && r.forHash === d.forHash; })) { drop(); return null; }
          if (Date.now() - (Number(d.at) || 0) > CARD_DUE_DAYS * 86400000) {
            console.warn('[foxy] card: the card\u2019s own change was not had from the mint in ' + CARD_DUE_DAYS + ' days; the card still has what it is made of');
            drop();
            out.push({ forHash: d.forHash, state: 'kept', sats: 0 });
            return null;
          }
          return cardChangeOwe({ id: d.forHash, token: d.token, card: d.card }).then(function (made) {
            drop();
            out.push(Object.assign({ forHash: d.forHash, state: made ? 'made' : 'kept' }, cardGot(cardRowUnit(d), made ? cardRowAmt(made) : 0)));
          }, function () { out.push(Object.assign({ forHash: d.forHash, state: 'waiting' }, cardGot(cardRowUnit(d), 0))); });
        }
        if (cardOwedFor(d.forHash, !!d.outChange, !!d.outBack)) { drop(); return null; }
        var tags = {};
        try { tags = FoxyWallet.tagsFor(d.forHash) || {}; } catch (x) { tags = {}; }
        // the recovery puts the change it found on the payment's entry, as a code to hand over (`owedChangeOnEntry`)
        // (not a payment's change out of this phone: that was never a code of a till's, and is made below)
        var found = d.outChange ? '' : String(tags.changeToken || (tags.owedChange ? tags.token : '') || '');
        // every figure here in the row's own unit (a dollar card's: cents)
        var du = cardRowUnit(d);
        if (found) {
          var made = 0, fu = du;
          try { var fi = /** @type {any} */ (FoxyWallet.tokenInfo(found) || {}); made = sumProofs(fi.proofs || []); fu = unitOf(fi.unit) || du; } catch (x1) { made = 0; }
          if (made > 0) {
            mustSave(CARD_OWED, cardStore(CARD_OWED).concat([Object.assign({ id: 'due-' + d.forHash, card: d.card, token: found,
                                                               kind: d.refund ? 'refund' : 'change', forHash: d.forHash, at: Date.now() }, cardFig(fu, made))]));
            // the card's, now, and not a code for this phone to hand over
            try { FoxyWallet.tag(d.forHash, { changeToken: '', token: '', owedChange: false, handed: '' }); } catch (x2) {}
            try { amendTx(d.forHash, { changeState: 'not handed' }); } catch (x3) {}
            drop();
            out.push(Object.assign({ forHash: d.forHash, state: 'made' }, cardGot(fu, made)));
            return null;
          }
        }
        if (loadSwaps().some(function (r) { return r && r.pay && r.pay.forHash === d.forHash; })) {
          out.push(Object.assign({ forHash: d.forHash, state: 'waiting' }, cardGot(du, 0)));
          return null;
        }
        if (Date.now() - (Number(d.at) || 0) > CARD_DUE_DAYS * 86400000) {
          console.warn('[foxy] card: change due to a card for ' + CARD_DUE_DAYS + ' days was never made; the payment keeps it');
          drop();
          out.push(Object.assign({ forHash: d.forHash, state: 'kept' }, cardGot(du, 0)));
          return null;
        }
        var row = Object.assign({ id: d.forHash, token: d.token, worth: d.worth, over: d.owed, all: false, card: d.card, refund: !!d.refund,
                    cardChange: Math.round(Number(d.cardChange) || 0), outBack: !!d.outBack, outChange: !!d.outChange, payment: d.payment || '' },
                    cardFig(du, cardRowAmt(d)));
        // made with the wallet of the row's unit (`cardOweBack` takes it from the sat wallet given)
        return cardOweBack(row, w, null, null, d.refund ? cardGot(du, d.owed) : null, { retry: true }).then(function (r) {
          if (r && r.made) { drop(); out.push(Object.assign({ forHash: d.forHash, state: 'made' }, cardGot(du, r.amount))); return; }
          // too small to make after all: the payment keeps it, as a tap's would
          if (r && r.kept && !r.unmade) { drop(); out.push(Object.assign({ forHash: d.forHash, state: 'kept' }, cardGot(du, 0))); return; }
          out.push(Object.assign({ forHash: d.forHash, state: 'waiting' }, cardGot(du, 0)));
        });
      });
    }, Promise.resolve()).then(function () { return out; });
  }

  /* ---- a card paying out of this phone (SEND from the card's screen) ------------------------------------------------------
   *
   * The card pays this phone exactly as it pays a till (`cardTake`, `o.holdFor`), and what the swap gives this phone for the
   * price is held to one side, out of the pile, under the name 'cardout-' and the payment's row (K.held, the store a lost
   * swap's inputs wait in: written with mustSave, counted by the books and by `heldSats`, and touched by nothing else that
   * does not ask for it by name). The payment then melts those pieces and no others (`pay`, `opts.held`). Every way it can
   * end leaves them somewhere:
   *
   *   paid                    spent at the mint; over Lightning, what the fee reserve did not use comes back to this phone
   *                           as melt change; on chain it is the card's (held as '<id>-change' and owed to it, `outChange`);
   *   refused, or never tried the payment puts them back in the hold, and `cardOutBack` makes them into pieces for the card,
   *                           owed to it, and its next tap puts them back on (no PIN, as after any payment);
   *   left behind             Foxy closed between the swap and the melt, or the melt's answer lost and then UNPAID: the
   *                           connect's sweep (`cardOutsLeft`) does the same once nothing is using them. */
  var CARD_OUT_STALE_MS = 120000;
  // the holds a payment is using now, by name, and since when: the sweep leaves them alone for ten minutes
  var cardOutBusy = {};
  function cardOutInUse(id) {
    var at = Number(cardOutBusy[id]) || 0;
    return at > 0 && Date.now() - at < 600000;
  }
  // a payment has finished with its hold, however it went
  function cardOutDone(id) { delete cardOutBusy[id]; }

  /* What a card pays out of this phone for an invoice of `amount` the mint quoted `reserve` of fee for: the two, and the
   * mint's own fee for spending the pieces they are cut into (one piece to a binary place of the total, which is how
   * `cardSwapPlan` cuts them). Nothing more at a mint that charges no fee. `unit`: the card's (sats when not named), whose
   * keyset's fee it is: a dollar card pays an invoice by a melt in dollars, all of it in cents. */
  function cardOutTotal(amount, reserve, unit) {
    var base = Math.max(0, Math.round(Number(amount) || 0)) + Math.max(0, Math.round(Number(reserve) || 0));
    var w;
    var u = unitOf(unit) || 'sat';
    if (u === 'sat') { try { w = need(); } catch (e) { return base; } }
    else { w = cardWalletNow(u); if (!w) return base; }
    var total = base;
    for (var i = 0; i < 6; i++) {
      var next = base + feeForInputs(w, piecesFor(total));
      if (next === total) break;
      total = Math.max(total, next);
    }
    return total;
  }

  /* A till at one mint paid by a card at another (26f-flashcard.js, `fcXmBegin`): what the card's mint asks to pay the till's own
   * invoice, in the card's unit, asked before the card is touched and with this phone still at its own mint. A melt quote commits to
   * nothing, so a wallet is made for that mint for the asking alone, with no seed in it. `total` is what the card pays: the amount,
   * the reserve, and that mint's fee for spending the pieces they are cut into (as `cardOutTotal`, at that mint's keyset). The till
   * receives the invoice's amount at its own mint, exactly. The quote is kept whole (`quote`), for `pay` to melt with once the
   * phone is at that mint. Rejects with the mint's own words where it will not quote. */
  /* `card`: the card as it was read at the tap that found it at another mint (`cardUnusable`'s `other-mint`, which carries it). With
   * it, the fee that mint charges to swap the card's own pieces for this payment is counted in too (`cardFee`), worked out from the
   * pieces the tap will pick, as `cardTake` picks them: shown before the PIN, and held to at the tap (`opts.feeMost`), so the card is
   * never charged more than was shown. `want` is what the tap asks of the card for its hold (the amount, the reserve and the fee
   * on the hold's own pieces); `total` is that and the card's own fee, the most that comes off it. */
  function cardCrossQuote(at, bolt11, unit, card) {
    try { assertRoute(); } catch (e) { return Promise.reject(e); }
    var from = canonicalMint(at);
    var u = unitOf(unit) || 'sat';
    var inv = String(bolt11 || '').trim().replace(/^lightning:/i, '');
    if (!from) return Promise.reject(new Error('No mint to pay from.'));
    if (from === canonicalMint(mintUrl || '')) return Promise.reject(new Error('That card is at this phone\u2019s own mint.'));
    if (!/^ln(bc|tb|bcrt)/i.test(inv)) return Promise.reject(new Error('There is no invoice to pay.'));
    var w;
    try { w = newWallet(from, u === 'sat' ? undefined : { unit: u }); } catch (e1) { return Promise.reject(e1); }
    // the quote's circuit, opened while that mint loads (`quoteRoad`); the wallet kept with the quote stays as it was made
    var road = quoteRoad(from);
    return withTimeout(w.loadMint(), 25000, hostOf(from)).then(function () {
      if (u !== 'sat') {
        var sets = [];
        try { sets = (w.keyChain && w.keyChain.getKeysets) ? w.keyChain.getKeysets() : []; } catch (e2) { sets = []; }
        if (!sets || !sets.length) throw new Error(hostOf(from) + ' does not issue ' + unitName(u) + ' ecash.');
      }
      return withTimeout(onRoad(w, road).createMeltQuoteBolt11(inv), 25000, hostOf(from) + ' melt quote');
    }).then(function (q) {
      var amount = satsOf(q.amount) || 0;
      var reserve = satsOf(q.fee_reserve) || 0;
      if (!(amount > 0)) throw new Error(hostOf(from) + ' could not say what this invoice costs.');
      var base = amount + reserve, total = base;
      for (var i = 0; i < 6; i++) {
        var next = base + feeForInputs(w, piecesFor(total));
        if (next === total) break;
        total = Math.max(total, next);
      }
      var want = total, cardFee = cardCrossFee(w, card, want, u);
      total = want + cardFee;
      console.log('[foxy] card: ' + hostOf(from) + ' quotes ' + cardSaid(amount, u) + ' and ' + cardSaid(reserve, u) + ' of reserve; the card pays at most ' + cardSaid(total, u)
                  + (cardFee > 0 ? ', ' + cardSaid(cardFee, u) + ' of it the mint\u2019s fee on the card\u2019s own pieces' : ''));
      // `quote` in the shape `pay` takes (`opts.quote`, as `quoteFee` gives it), with the wallet it was asked by
      return { mint: from, unit: u, amount: amount, feeReserve: reserve, want: want, cardFee: cardFee, total: total, fee: total - amount,
               quote: { unit: u, amount: amount, feeReserve: reserve, quote: q, w: w, bolt11: inv, at: Date.now() } };
    });
  }

  /* What the card's mint charges to swap the pieces a tap would pick from `card` for `want` (`cardTake`'s own choice, with no limit
   * to pick under: a limit only narrows the choice, and a set that costs more than this is refused at the tap, `opts.feeMost`).
   * 0 with no card, or no set. A card of 1.23 is weighed in the unit it pays in (`unit`), its pieces of that unit alone (`cardInUnit`). */
  function cardCrossFee(w, card, want, unit) {
    if (card && card.units && unit) card = cardInUnit(card, unit);
    if (!card || !Array.isArray(card.pieces) || !card.record || !(want > 0)) return 0;
    try {
      var have = cardUsable(card, w, false).pieces;
      var pick = cardIsAll(card) ? cardPickAll(w, have, want, null, card, null, false, false) : cardPick(w, have, want, null, card, null);
      if (!pick || !pick.length) return 0;
      var f = swapFeeFor(w, pick);
      return (isFinite(f) && f > 0) ? f : 0;
    } catch (e) {
      console.warn('[foxy] card: what its mint charges on its own pieces could not be worked out:', (e && e.message) || e);
      return 0;
    }
  }

  /* ---- a card at another mint, loaded from this phone -----------------------------------------------------------------
   *
   * SEND > FOXY CARD and ADD FUNDS for a card whose money is at another mint than this phone's (26f-flashcard.js, `fcXlBegin`).
   * The money crosses by Lightning, as a move between this phone's own mints does (14-moving-between-mints.js): the card's mint
   * makes an invoice for the amount in the card's unit, and this phone's mint pays it from this phone's balance. Then, on a visit
   * to the card's mint (`cardVisit`), the invoice is claimed there and the pieces for the card are made of it (`cardPrepare`),
   * owed to the card and written at the next tap. This phone pays every fee: the Lightning reserve, its own mint's fee on the
   * pieces it melts, and the card's mint's fee on the pieces it makes for the card, which the invoice is padded by so that the
   * amount asked is what goes on the card.
   *
   * `cardLoadCrossQuote` asks both mints and commits to nothing (the invoice is a mint quote nobody has paid). It resolves what goes
   * on the card (`amount`, in the card's unit), the most that leaves this phone (`total`, in the unit that pays: the very sum `pay`
   * refuses on, `payNeed`), and the fee (`fee`: that total less what the amount is worth in the unit that pays, at the card's
   * mint's own price for it, `worth`). `short`, with `why`, where this phone cannot cover the total. `opts`: `cardUnit`, the unit
   * the card is loaded in; `payUnit`, the balance of this phone's that pays; `card`, the card as read, so that the pieces are cut
   * as `cardPrepare` will cut them there. */
  function cardLoadCrossQuote(at, amount, opts) {
    var o = opts || {};
    try { assertRoute(); } catch (e) { return Promise.reject(e); }
    var to = canonicalMint(at);
    var home = canonicalMint(mintUrl || '');
    var cu = unitOf(o.cardUnit) || 'sat';
    var pu = unitOf(o.payUnit) || 'sat';
    var want = Math.round(Number(amount) || 0);
    if (!to) return Promise.reject(new Error('No mint to load the card at.'));
    if (!home) return Promise.reject(new Error('No mint is connected.'));
    if (to === home) return Promise.reject(new Error('That card is at this phone’s own mint.'));
    if (!(want > 0)) return Promise.reject(cardError('bad-amount', 'Ask for an amount above zero.'));
    /* What `cardPrepare` would refuse at the card's mint, refused here, before anything has moved: the money would otherwise cross
     * and then not go on, and be this phone's at a mint it is not at. */
    var c0 = o.card || null;
    if (c0 && c0.info) {
      if (c0.info.pin === 'blocked') return Promise.reject(cardRefused('6983'));
      if (!c0.info.setUp) return Promise.reject(cardError('no-record', 'Set this card up first.'));
      if (c0.info.locked) return Promise.reject(cardRefused('6986'));
      if (!c0.info.owner && !(c0.info.guests && c0.info.pinSet)) return Promise.reject(cardError('no-owner', 'This card has no owner, so it cannot be loaded.'));
      if (cardHalfSetUp(c0)) return Promise.reject(cardError('no-record', 'Set this card up first.'));
      if (cardNoRoomOf(c0.key)) return Promise.reject(cardError('no-proof-room', CARD_NO_ROOM_WORDS));
      if (cardNoPaidList(c0)) return Promise.reject(cardError('no-paid-list', CARD_NO_PAID_LIST_WORDS));
    }
    var dest;
    try { dest = newWallet(to, cu === 'sat' ? undefined : { unit: cu }); } catch (e1) { return Promise.reject(e1); }
    /* This phone's fee quote for the card's mint's invoice (`cardLoadCrossPay`, `quoteFee`) takes the circuit kept ready:
     * it is opened now, while the card's mint loads and makes the invoice, so the quote finds it built (`warmSpare`). */
    if (!FoxyWallet._quoteWarmOff) warmSpare();
    return withTimeout(dest.loadMint(), 25000, hostOf(to)).then(function () {
      if (cu !== 'sat') {
        var sets = [];
        try { sets = (dest.keyChain && dest.keyChain.getKeysets) ? dest.keyChain.getKeysets() : []; } catch (e2) { sets = []; }
        if (!sets || !sets.length) {
          throw cardError('no-dollars-here', hostOf(to) + ' does not issue ' + unitName(cu) + ' ecash now, so this card cannot be loaded there.', { cardUnit: cu });
        }
      }
      var misfit = cardMintMisfit(dest);
      if (misfit) throw misfit;
      // a mint that gives no proof of its signatures loads no card (`cardMintProves`): said before anything has moved
      if (!cardMintProves(dest)) throw cardNoProofMint(to);
      // the pieces, cut for the card as `cardPrepare` will cut them at its mint: what lands is what they come to
      var card = o.card || null;
      if (card && cardIs123(card) && card.record && !card.units) cardSortUnits(card);
      if (card && card.units) card = cardInUnit(card, cu);
      var land = want;
      if (card && card.info && card.record) {
        var cut = cardLoadCut(dest, card, want);
        if (cut.full) throw cardError('full', CARD_FULL_WORDS);
        land = cut.ladder.sats;
      }
      // and the card's mint's fee for making them, from what is claimed there: the pieces a claim of that much comes in
      var issue = land;
      for (var i = 0; i < 6; i++) {
        var next = land + feeForInputs(dest, piecesFor(issue));
        if (next <= issue) break;
        issue = next;
      }
      var lock = quoteLock(dest);
      return withTimeout(createQuote(dest, issue, undefined, lock), 25000, hostOf(to) + ' invoice').then(function (mq) {
        if (lock) mq.foxyLock = lock;
        return cardLoadCrossPay({ mint: to, home: home, cardUnit: cu, amount: want, land: land, issue: issue, invoice: mq.request, mintQuote: mq }, pu);
      });
    });
  }

  /* The plan's invoice at the card's mint, paid from this phone's balance in `pu`: this phone's mint's melt quote for it, the most that
   * leaves this phone (`total`), and the fee over what goes on the card (`land`, the pieces as cut, which can differ from the amount
   * asked: `worth` is what that is worth in `pu`). Also for a plan already made, quoted again in this phone's other balance
   * (`cardLoadRepay`, 21a-flashcard.js): the same invoice, nothing asked of the card's mint again. */
  function cardLoadCrossPay(base, pu) {
    var to = base.mint, home = base.home, cu = unitOf(base.cardUnit) || 'sat';
    try { assertRoute(); } catch (e) { return Promise.reject(e); }
    if (canonicalMint(mintUrl || '') !== home) return Promise.reject(new Error('This phone is not at ' + hostOf(home) + ' now.'));
    return FoxyWallet.quoteFee(base.invoice, { unit: pu }).then(function (kq) {
      if (!kq) throw new Error(hostOf(home) + ' could not say what paying ' + hostOf(to) + ' costs.');
      var mn = FoxyWallet.payNeed(kq.amount, kq.feeReserve, { unit: pu });
      var total = mn ? mn.need : kq.amount + kq.feeReserve;
      var worth = Math.round(kq.amount * base.land / base.issue);
      console.log('[foxy] card: ' + cardSaid(base.land, cu) + ' to go on a card at ' + hostOf(to) + ' (' + cardSaid(base.issue, cu) + ' asked there); '
                  + hostOf(home) + ' pays it with at most ' + cardSaid(total, pu));
      return { mint: to, home: home, cardUnit: cu, payUnit: pu, amount: base.amount, land: base.land, issue: base.issue, invoice: base.invoice,
               mintQuote: base.mintQuote, melt: kq, total: total, worth: worth, fee: Math.max(0, total - worth),
               short: !!(mn && !mn.ok), why: (mn && !mn.ok) ? mn.why : '', at: Date.now() };
    });
  }

  /* The load carried out, the card's PIN typed already where it wants one: `plan` from `cardLoadCrossQuote`, `card` as read. The
   * crossing is written down before the melt, as every crossing's is (`putMoveNote`): between the payment and the claim the money is
   * at the card's mint and nowhere else, and the note is how it is claimed from wherever this phone is (`finishMove`). Then the melt
   * here, held as any melt is; then a visit to the card's mint (`cardVisit`), the claim there, and the pieces made for the card
   * there (`cardPrepare`: owed to it, and written at the next tap). Resolves { made, visit, paid }, the visit still open for that
   * tap: whoever called ends it (`visit.end()`). Rejects with what happened, the visit over: `pending`, the melt not answered (held,
   * and the sweeps settle it: paid, what it pays is this phone's at the card's mint; not, it is back here); `movePaid`, paid and not
   * yet made into pieces for the card (the money is this phone's at the card's mint, claimed by `finishMove` where it was not); or
   * neither, and nothing left this phone. */
  /* `opts` (a TRANSFER's, `cardTransfer`): `moving` and `toUnit` for the pieces made at the far mint (`cardPrepare`), the card being
   * on its way there. */
  function cardLoadAcross(plan, card, onStage, opts) {
    var stage = typeof onStage === 'function' ? onStage : function () {};
    var also = opts || {};
    if (!plan || !plan.mintQuote || !plan.invoice || !card) return Promise.reject(new Error('No load to make.'));
    try { assertRoute(); } catch (e) { return Promise.reject(e); }
    if (canonicalMint(mintUrl || '') !== plan.home) return Promise.reject(new Error('This phone is not at ' + hostOf(plan.home) + ' now. Nothing was taken.'));
    /* The keys the pieces will be locked to, known before anything moves (`cardLockKeys`): a phone that is not the card's holder asks
     * the card for them under its PIN in a tap first (`cardKeysAsk`). Not known, it is refused here, with nothing taken: it was refused
     * at the card's mint, after the money had crossed and its fee was paid. */
    if (!card.key || !card.record) return Promise.reject(cardError('no-record', 'Set this card up first.'));
    return cardLockKeys(card).then(function () { return cardLoadAcrossNow(plan, card, stage, also); });
  }
  function cardLoadAcrossNow(plan, card, stage, also) {
    var quoteId = plan.mintQuote.quote;
    var cu = unitOf(plan.cardUnit) || 'sat';
    liveMove[quoteId] = true;
    var notLive = function () { delete liveMove[quoteId]; };
    try {
      putMoveNote({ to: plan.mint, from: plan.home, quote: quoteId, request: plan.invoice, amount: plan.issue,
                    unit: cu === 'sat' ? undefined : cu, lock: plan.mintQuote.foxyLock || null, card: card.key || undefined, at: Date.now() }, true);
    } catch (eNote) { notLive(); return Promise.reject(eNote); }
    // the card's mint hears of the payment a moment after this one says paid (`moveRun`): asked again for a few seconds
    var claimPatiently = function (left) {
      return Promise.resolve().then(function () { return unitWalletOn(need(), cu); }).then(function (uw) {
        return FoxyWallet.claimQuote(quoteId, plan.issue, plan.mintQuote.foxyLock, cu === 'sat' ? undefined : { w: uw });
      }).catch(function (e) {
        var notYet = quoteNotPaidYet(e);
        if (!notYet || left <= 0) throw e;
        return new Promise(function (r) { setTimeout(r, 2000); }).then(function () { return claimPatiently(left - 1); });
      });
    };
    // (one leg of this phone's own money moving: its entry keeps its own word, never a QUICK CODE, `payLeg`)
    var run = FoxyWallet.pay(plan.invoice, stage, { unit: plan.payUnit, quote: plan.melt, leg: true }).then(null, function (e) {
      // not paid, and nothing held that could still pay it: the note would be a note of nothing
      var held = load(K.melting, []).some(function (h) { return h && h.bolt11 === plan.invoice; });
      if (!held) dropMoveNote(quoteId);
      throw e;
    }).then(function (paid) {
      if (paid && paid.pending) {
        var later = /** @type {any} */ (new Error('That payment may still be going through. Foxy is holding the ecash until the mint says either way.'));
        later.pending = true;
        later.moveQuote = quoteId;
        throw later;
      }
      stage('switching');
      return cardVisit(plan.mint).then(function (v) {
        stage('claiming');
        return claimPatiently(8).then(function () {
          dropMoveNote(quoteId);
          return FoxyWallet.cardPrepare(card, plan.amount, { unit: cu, visit: true, moving: !!also.moving, toUnit: also.toUnit });
        }).then(function (made) { return { made: made, visit: v, paid: paid }; }, function (e) {
          v.end();
          throw e;
        });
      }).then(null, function (e) {
        try { e.movePaid = true; e.moveTo = plan.mint; e.moveAmount = plan.issue; e.moveUnit = cu; } catch (x) {}
        throw e;
      });
    });
    run.then(notLive, notLive);
    return run;
  }

  /* ---- TRANSFER: a whole card moved to another mint, in one tap ---------------------------------------------------------
   *
   * The card's MENU's TRANSFER (26f-flashcard.js, `fcSwitchMint`). The money comes off the card into this phone at the card's mint,
   * as a holder's withdrawal does (`cardWithdraw`, the card held); crosses by Lightning to the new mint as a card loaded from another
   * mint is (`cardLoadAcross`: the new mint's invoice, paid from what came off, claimed there on a visit and made into pieces for the
   * card, owed to it, with `repoint`); and in the same tap the card, empty now, is told its new mint with the owner's proof (SET_CARD,
   * `cardRepointFor`) and the pieces are written (`cardWrite`). The money pays its own way: what leaves this phone is no more than
   * what came off the card, and what lands is that less three fees, the card's mint's (its fee on the pieces swapped off the card and
   * on those melted), the Lightning route's (a reserve, whatever it does not use coming back at the card's old mint) and the new mint's
   * (its fee on the pieces made there). A dollar card goes to a mint that issues dollars as dollars, and to one that issues none as
   * bitcoin: the new mint's invoice is in sats, paid from the dollars, and the card's record is given its new unit at the write.
   *
   * Nothing is only in memory at any point. Until the crossing is paid the money is this phone's at the card's old mint; once it is,
   * the crossing's note claims it from wherever this phone is (`finishMove`); once it is made into pieces for the card they are
   * owed to it, and any later tap at its new mint writes them, the record first. Between the first and the last, this TRANSFER's
   * own note says what is left to do (TRANSFER, below), for the card's screen to finish it: `stage` 'off' (the money is this
   * phone's at `from`, `amount` of it in `unit`) or 'paid' (it is at `to`, `land` of it in `toUnit`). */
  var CARD_TRANSFER = 'foxy.flashcard.transfer';
  function cardTransfers() {
    var all = load(CARD_TRANSFER, {});
    return (all && typeof all === 'object' && !Array.isArray(all)) ? all : {};
  }
  function cardTransferPut(key, note) {
    var all = cardTransfers();
    if (note) all[key] = note; else delete all[key];
    // after a step that cannot be undone (the money came off the card): from the store's reserve if need be
    try { mustSave(CARD_TRANSFER, all, false, true); }
    catch (e) { console.warn('[foxy] card: what is left of a TRANSFER could not be written down; the money is in this phone and the card’s screen cannot say so'); }
  }

  /* The plan for a TRANSFER of `have` (in `pu`, the card's unit, at the mint this phone is at) to `to`, for the card in `cu` there:
   * `cardLoadCrossQuote`'s, its amount stepped down until what leaves this phone is no more than `have`. `ahead`: asked before the
   * card is touched, when the money is not in this phone yet, so the card's mint's fees are worked out as they will be: its fee on
   * the card's `pieces` swapped off, and on the pieces the melt will spend. In hand, they are the very sum the payment refuses on
   * (`payNeed`). Resolves the plan with `cost` (what leaves, in `pu`), `fees` { from, lightning, to } and `lands` (in `cu`). */
  function cardTransferPlan(to, have, cu, pu, card, ahead, pieces) {
    var w;
    try { w = need(); } catch (e) { return Promise.reject(e); }
    var tries = 0;
    var feesAt = function (uw, p) {
      var owed = p.melt.amount + p.melt.feeReserve;
      if (!ahead) return { cost: p.total, from: Math.max(0, p.total - owed) };
      var off = feeForInputs(uw, Math.max(1, Math.round(Number(pieces) || 1)));
      var bits = function (v) { return String(Math.max(0, v).toString(2)).split('1').length - 1; };
      var melt = feeForInputs(uw, bits(owed) + 4) + feeForInputs(uw, bits(have) + 4);
      return { cost: owed + off + melt, from: off + melt };
    };
    var copy = cardEmptyCopy(card, { unit: cu });
    return cardWalletFor(pu, w, false).then(function (uw) {
      var ask = function (n) {
        if (!(n > 0)) return Promise.reject(cardError('too-little', 'That is too little to move by Lightning: the fees would take it all.'));
        return cardLoadCrossQuote(to, n, { cardUnit: cu, payUnit: pu, card: copy }).then(function (p) {
          var f = feesAt(uw, p);
          if (f.cost <= have) {
            p.cost = f.cost;
            p.fees = { from: f.from, lightning: p.melt.feeReserve, to: Math.max(0, p.issue - p.land) };
            p.lands = p.land;
            return p;
          }
          if (tries >= 8) throw cardError('too-little', 'That is too little to move by Lightning: the fees would take it all.');
          tries += 1;
          // the same unit, less what it is over by; another, scaled by what each unit is worth in the other, and a little under
          var next = cu === pu ? n - (f.cost - have) : Math.floor(n * have / f.cost) - 1;
          return ask(Math.min(n - 1, next));
        });
      };
      // a first figure in the card's new unit: the same, or what `have` is worth there at the new mint's own quote for it
      if (cu === pu) return ask(have);
      return cardLoadCrossQuote(to, Math.max(1, have), { cardUnit: cu, payUnit: pu, card: copy }).then(function (p) {
        var each = p.melt.amount / Math.max(1, have);
        return ask(Math.max(1, Math.floor(have / Math.max(each, 1e-9) * 0.97)));
      });
    });
  }

  /* What a card's TRANSFER to `to` would be, asked before the card is touched (this phone at the card's mint): the unit it lands in
   * (`toUnit`: the card's, or 'sat' for a dollar card going to a mint that issues none, `converts`), what lands and the three fees.
   * Resolves { from, to, unit, toUnit, converts, have, lands, cost, fees: { from, lightning, to }, worth }. Rejects `too-little`, and
   * what the new mint's quote rejects with. */
  function cardTransferQuote(card, toUrl) {
    var w;
    try { w = need(); assertRoute(); } catch (e) { return Promise.reject(e); }
    var to = canonicalMint(toUrl), from = mintOf(w);
    if (!card || !card.record) return Promise.reject(cardError('no-record', 'Set this card up first.'));
    if (!to || to === from) return Promise.reject(new Error('That is the mint the card is at already.'));
    var whole = card.whole || card;
    var unit = (whole.record.unit === 'usd') ? 'usd' : 'sat';
    if (whole.units) {
      var other = unit === 'usd' ? 'sat' : 'usd';
      if (whole.units[other] && whole.units[other].balance > 0) {
        // a card of 1.23 holding both currencies: one at a time, which is the card's own swap's to make first
        if (!(whole.units[unit] && whole.units[unit].balance > 0)) unit = other;
        else return Promise.reject(cardError('both-units', 'This card holds dollars and bitcoin. Swap it to one of them first, then transfer it.'));
      }
    }
    var have = whole.units ? whole.units[unit].balance : whole.balance;
    var pieces = whole.units ? whole.units[unit].pieces.length : (whole.pieces || []).length;
    if (!(have > 0)) return Promise.reject(cardError('empty', 'There is no money on this card.'));
    var go = function (cu) {
      return cardTransferPlan(to, have, cu, unit, whole, true, pieces).then(function (p) {
        return { from: from, to: to, unit: unit, toUnit: cu, converts: cu !== unit, have: have, lands: p.lands, cost: p.cost, fees: p.fees,
                 worth: p.worth, fee: Math.max(0, have - (cu === unit ? p.lands : p.worth)) };
      });
    };
    return go(unit).then(null, function (e) {
      if (unit === 'usd' && e && e.card === 'no-dollars-here') return go('sat');
      throw e;
    });
  }

  /* ---- a visit to a card's mint ---------------------------------------------------------------------------------------
   *
   * A card at another mint pays this phone from there (26f-flashcard.js, `fcXmGo`), and what that leaves at its mint is settled
   * there (`cardAwayLeft`): both with this phone at the card's mint for as long as that takes, and home after. A visit, as a late
   * claim's is (`claimAway`): never saved as this phone's mint, and what a person starts meanwhile (an invoice, a payment, a
   * switch, the late-claim walk) waits for it to be home, where it used to be done at the card's mint. The visit's own calls say
   * so (`cardVisit: true` in their options, 99-proof-lock-and-export.js). The way home is tried until it is made: a mint at home
   * that does not answer once leaves this phone at the card's mint only until it does (`cardVisitHome`).
   *
   * One visit at a time; a second to the same mint joins it, and home is after the last of them ends. Resolves { end }, `end()`
   * resolving when this phone is home. */
  var cardAway = /** @type {any} */ (null);
  var CARD_HOME_RETRY_MS = [1000, 2000, 4000, 8000, 15000];
  function cardVisit(at) {
    var to = canonicalMint(at);
    if (!to) return Promise.reject(new Error('No mint to go to.'));
    try { assertRoute(); } catch (e) { return Promise.reject(e); }
    var handle = function (v) {
      var ended = false;
      return { mint: to, end: function () {
        if (ended) return v ? v.finished : Promise.resolve();
        ended = true;
        return v ? cardVisitEnd(v) : Promise.resolve();
      } };
    };
    // a visit on its way home, or to another mint, is waited for; and so is a late claim's walk, which goes where it likes
    if (cardAway && (cardAway.homing || cardAway.mint !== to)) return cardAway.finished.then(function () { return cardVisit(at); });
    if (cardAway) {
      cardAway.uses += 1;
      var joined = cardAway;
      return joined.ready.then(function () { return handle(joined); }, function (e) { return cardVisitEnd(joined).then(function () { throw e; }); });
    }
    // and any other visit (`visitBusy`: a payment being brought home, a tap at a payer's mint)
    var busy = visitBusy();
    if (busy) {
      return Promise.resolve(busy).then(null, function () { return null; }).then(function () { return cardVisit(at); });
    }
    var home = canonicalMint(mintUrl || '');
    if (!home || home === to) return Promise.resolve(handle(null));
    var done = /** @type {any} */ (null);
    var finished = new Promise(function (res) { done = res; });
    // (`gen`: the switches made so far, `mintPendingGen`; one made since is where the phone is to be, and the visit does not go home over it)
    var v = /** @type {any} */ ({ mint: to, home: home, uses: 1, homing: false, finished: finished, done: done, ready: null, gen: mintPendingGen });
    cardAway = v;
    claimAway = finished;
    console.log('[foxy] card: this phone visits ' + hostOf(to) + ', where a card\u2019s money is; what is started meanwhile waits until it is back on ' + hostOf(home));
    v.ready = FoxyWallet.connect(to, null, null, { remember: false, noSweep: true });
    return v.ready.then(function () { return handle(v); }, function (e) {
      // not there: still home (a failed connect leaves the wallet where it was), and the visit over
      return cardVisitEnd(v).then(function () { throw e; });
    });
  }

  function cardVisitEnd(v) {
    v.uses -= 1;
    if (v.uses > 0 || v.homing) return v.finished;
    v.homing = true;
    cardVisitHome(v, 0);
    return v.finished;
  }

  function cardVisitHome(v, tries) {
    var over = function () {
      if (cardAway === v) cardAway = null;
      if (claimAway === v.finished) claimAway = null;
      v.done();
    };
    if (canonicalMint(mintUrl || '') === v.home) { over(); return; }
    /* A switch made since the visit began (a till opened at its default, a person's): the phone is where that put it, and
     * the visit does not come home over it, now or on a retry (review, till-at-default). */
    if (mintPendingGen !== v.gen) {
      console.log('[foxy] card: the visit to ' + hostOf(v.mint) + ' ends where the phone was switched to, ' + hostOf(mintUrl) + ', not at ' + hostOf(v.home));
      over();
      return;
    }
    FoxyWallet.connect(v.home, null, null, { remember: false }).then(function () {
      console.log('[foxy] card: back on ' + hostOf(v.home) + ' after a visit to ' + hostOf(v.mint));
      over();
    }, function (e) {
      // (a test sets its own waits, `_cardHomeRetryMs`)
      var waits = (Array.isArray(FoxyWallet._cardHomeRetryMs) && FoxyWallet._cardHomeRetryMs.length) ? FoxyWallet._cardHomeRetryMs : CARD_HOME_RETRY_MS;
      var wait = Number(waits[Math.min(tries, waits.length - 1)]) || 2000;
      console.warn('[foxy] card: could not get back to ' + hostOf(v.home) + ' yet (' + ((e && e.message) || e) + '); trying again in ' + Math.round(wait / 1000) + 's');
      setTimeout(function () { cardVisitHome(v, tries + 1); }, wait);
    });
  }

  /* The mints other than this phone's where a card's payment left something to settle: a hold out of a card that never went
   * (`cardOutsLeft`), a signature whose answer was lost (`cardSettle`), or change due to a card that could not be made then
   * (`cardDueRetry`). Each is visited, settled there, and this phone comes
   * home (`cardVisit`). Asked at the end of a connect's sweep (11-routing.js), and by the screens when a payment from another
   * mint ends unsettled. Not more than once a minute for one mint. Resolves the mints settled at. */
  var cardAwayAsked = {};
  function cardAwayMints() {
    var here = canonicalMint(mintUrl || '');
    var at = {};
    var melting = load(K.melting, []) || [];
    var held = load(K.held, {});
    Object.keys(held).forEach(function (id) {
      var h = held[id];
      if (!h || h.kind !== 'card out' || cardOutInUse(id)) return;
      if (melting.some(function (m) { return m && m.cardOut === id; })) return;
      var m = canonicalMint(h.mint || '');
      if (m && m !== here) at[m] = true;
    });
    cardStore(CARD_TAKEN).forEach(function (row) {
      var m = cardRowMint(row);
      if (m && m !== here) at[m] = true;
    });
    /* Change due to a card that could not be made then (too little to make at a mint that charges for it, often): asked again there,
     * but not on every connect, which would be a visit to another mint at every launch for days. Marked 'due' for that. */
    cardStore(CARD_DUE).forEach(function (row) {
      var m = cardRowMint(row);
      if (m && m !== here && !at[m]) at[m] = 'due';
    });
    return Object.keys(at).map(function (m) { return { mint: m, due: at[m] === 'due' }; });
  }
  /* `opts.skipDue`: not for change due alone (the screens' asking, just home from that mint, where it was tried a moment ago). */
  function cardAwayLeft(opts) {
    if (cardAway || !routeOpen()) return Promise.resolve([]);
    var skipDue = !!(opts && opts.skipDue);
    var mints = cardAwayMints().filter(function (x) { return !(skipDue && x.due) && !(Date.now() - (cardAwayAsked[x.mint] || 0) < (x.due ? 1800000 : 60000)); })
      .map(function (x) { return x.mint; });
    var out = /** @type {string[]} */ ([]);
    return mints.reduce(function (chain, m) {
      return chain.then(function () {
        cardAwayAsked[m] = Date.now();
        /* (counted from the asking, made or not: a card's mint that does not answer would otherwise hold what a person starts at
         * every connect for as long as the visit takes to fail) */
        return cardVisit(m).then(function (v) {
          var settle = function () {
            return FoxyWallet.recoverSwaps().then(null, function () { return null; })
              .then(function () { return cardStore(CARD_TAKEN).length ? FoxyWallet.cardSettle() : null; }).then(null, function () { return null; })
              .then(function () { return FoxyWallet.cardOutHeld().length ? cardOutsLeft() : null; }).then(null, function () { return null; })
              .then(function () { return cardStore(CARD_DUE).length ? cardDueRetry() : null; }).then(null, function () { return null; });
          };
          return settle().then(function () { out.push(m); return v.end(); }, function () { return v.end(); });
        }, function (e) {
          console.warn('[foxy] card: could not visit ' + hostOf(m) + ' to settle what a card left there:', (e && e.message) || e);
        });
      });
    }, Promise.resolve()).then(function () { return out; });
  }

  // the mint a card's TAKEN row's pieces are of
  function cardRowMint(row) {
    try { return canonicalMint(String(((FoxyWallet.tokenInfo(row && row.token)) || {}).mint || '')); } catch (e) { return ''; }
  }

  /* The hold of a payment that was not made, back to the card: into the pile (under the proof lock, as anything that writes
   * the pile is), then made into pieces locked to the card with the dates of what it paid with and owed to it, the way a
   * refund of a till's is (`cardOweBack`, `outBack`). Resolves { sats, made }: `made` false where there is no route to make
   * them (the hold stays, and the connect's sweep does it), or the making failed (owed later, `cardDueRetry`). */
  function cardOutBack(id) {
    var h = load(K.held, {})[id];
    if (!h || h.kind !== 'card out') return Promise.resolve({ unit: 'sat', amount: 0, sats: 0, made: false });
    // a hold for this phone's own invoice is this phone's money, paid to it: never the card's again (`cardOutKeep`)
    if (h.tillKeeps) return cardOutKeep(id).then(function (r) { return Object.assign(r, { made: false }); });
    var sats = sumProofs(h.proofs || []);
    // (in the hold's own unit: a dollar card's are cents, never under a sats name)
    var hu0 = recordUnit(h);
    var w;
    /* Not made now (no wallet, no route, or this phone on another mint): the payment is over with its hold all the same, so
     * it is no longer in use, and is aged as one left behind, for the next sweep (`cardOutsLeft`) to give back at once rather
     * than in ten minutes. */
    var later = function () {
      cardOutDone(id);
      try {
        var all = load(K.held, {});
        if (all[id]) { all[id].at = 0; save(K.held, all); }
      } catch (e) { /* the sweep still takes it once it is old enough */ }
      return Promise.resolve(Object.assign(cardGot(hu0, sats), { made: false }));
    };
    try { w = need(); } catch (e) { return later(); }
    if (!routeOpen() || canonicalMint(mintOf(w)) !== canonicalMint(h.mint)) return later();
    cardOutBusy[id] = Date.now();
    var released = false;
    return withProofs('cardOutBack', function () {
      if (!load(K.held, {})[id]) return;
      releaseHeld(id, true);
      released = true;
    }).then(function () {
      if (!released) return Object.assign(cardGot(hu0, 0), { made: false });
      /* A hold of a payment's change (`h.change`: the reserve an on-chain payment did not use, 16a-onchain.js) is the card's
       * as well, and goes the same road; only what its entries say differs: the payment was made (`outChange`). */
      // in the hold's own unit (a dollar card's: cents, made with the dollar wallet by `cardOweBack`)
      var hu = recordUnit(h);
      console.log('[foxy] card: ' + (h.change ? 'the change of a payment out of this phone; ' : 'a payment out of this phone was not made; ') + cardSaid(sats, hu) + ' go back to the card');
      var row = h.change
        ? { id: h.forHash, token: h.token, card: h.card, refund: false, outChange: true, payment: h.payment || '', worth: sats, unit: hu, sats: 0, over: sats, all: false, cardChange: 0 }
        : { id: h.forHash, token: h.token, card: h.card, refund: true, outBack: true, worth: sats, unit: hu, sats: 0, over: sats, all: false, cardChange: 0 };
      return cardOweBack(row, w, null, null, cardGot(hu, sats)).then(function (r) {
        return Object.assign(cardGot(hu, (r && r.made) ? r.amount : sats), { made: !!(r && r.made) });
      });
    }).then(function (r) { cardOutDone(id); return r; }, function (e) { cardOutDone(id); throw e; });
  }

  /* A hold made for this phone's own invoice (`tillKeeps`: a dollar card paying a bitcoin receive, 26f-flashcard.js `fcBtcPay`)
   * whose payment was not made: the card paid this phone, and the pieces are this phone's, into its pile of their unit (under
   * the proof lock). The melt then spent exactly the card's pieces and nothing of this phone's, and where it does not go, the
   * money is where a payment to this phone always is. Resolves { unit, amount, sats, kept }. */
  function cardOutKeep(id) {
    var h0 = load(K.held, {})[id];
    if (!h0 || h0.kind !== 'card out') return Promise.resolve({ unit: 'sat', amount: 0, sats: 0, kept: false });
    var hu = recordUnit(h0);
    var n = 0;
    return withProofs('cardOutKeep', function () {
      var h = load(K.held, {})[id];
      if (!h) return;
      n = sumProofs(h.proofs || []);
      releaseHeld(id, true);
    }).then(function () {
      cardOutDone(id);
      if (n > 0) console.log('[foxy] card: ' + cardSaid(n, hu) + ' a card paid this phone are in its pile; the payment they were held for was not made');
      return Object.assign(cardGot(hu, n), { kept: n > 0 });
    }, function (e) { cardOutDone(id); throw e; });
  }

  /* Holds left behind: older than CARD_OUT_STALE_MS, not in a payment now, and not the pieces of a melt that is still being
   * asked about (K.melting names its hold). Each goes back to its card. Asked when the wallet connects. */
  function cardOutsLeft() {
    var all = load(K.held, {});
    var melting = load(K.melting, []) || [];
    var ids = Object.keys(all).filter(function (id) {
      var h = all[id];
      if (!h || h.kind !== 'card out' || cardOutInUse(id)) return false;
      if (Date.now() - (Number(h.at) || 0) < CARD_OUT_STALE_MS) return false;
      return !melting.some(function (m) { return m && m.cardOut === id; });
    });
    var out = [];
    return ids.reduce(function (chain, id) {
      return chain.then(function () {
        return cardOutBack(id).then(function (r) { out.push(Object.assign({ id: id }, cardGot(r.unit, r.amount), { made: r.made, kept: !!r.kept })); },
                                    function () { out.push({ id: id, unit: 'sat', amount: 0, sats: 0, made: false }); });
      });
    }, Promise.resolve()).then(function () { return out; });
  }

  /* What a card's swap gave this phone, as it lands (`receiveToken`, `opts.holdAs`): the pieces that make `keep` (the price, an
   * exact set, which the swap was cut to have) are held for the payment under `holdAs.id`, and the rest is answered, for the
   * pile. With no exact set (a card that does not sign once for a payment, cut otherwise) all of it is held, and the melt gives
   * back what it did not use. Written with mustSave: a hold that cannot be written fails the swap's landing, and its record
   * puts the pieces back by the ordinary recovery. `unit`: the swap's, which is the card's (sats when not named). */
  function cardOutHold(holdAs, fresh, mint, keep, unit) {
    var sorted = (fresh || []).slice().sort(function (a, b) { return satsOf(b.amount) - satsOf(a.amount); });
    var left = Math.max(0, Math.round(Number(keep) || 0)), pick = [], rest = [];
    sorted.forEach(function (p) {
      var a = satsOf(p.amount);
      if (left > 0 && a <= left) { pick.push(p); left -= a; } else rest.push(p);
    });
    if (left !== 0 || !pick.length) { pick = (fresh || []).slice(); rest = []; }
    var all = load(K.held, {});
    var u = unitOf(unit) || 'sat';
    all[holdAs.id] = Object.assign({ mint: mint, unit: u, proofs: pick, kind: 'card out', card: holdAs.card || '', forHash: holdAs.forHash || '',
                       token: holdAs.token || '', at: Date.now() }, holdAs.tillKeeps ? { tillKeeps: true } : {});
    mustSave(K.held, all);
    cardOutBusy[holdAs.id] = Date.now();
    console.log('[foxy] card: ' + cardSaid(sumProofs(pick), u) + ' it paid are held for its payment out of this phone' + (rest.length ? '; ' + cardSaid(sumProofs(rest), u) + ' to this phone\u2019s pile' : ''));
    return rest;
  }

  /* Pieces of a payment's melt that did not go, back into the hold they came from rather than the pile (`pay`, `sweepMelts`):
   * the card is owed them, and only `cardOutBack` gives them to it. Each piece once. */
  /* `when`: the time the hold is to have, and so how soon the sweep takes it (the sweep's own gives 0: it goes back at once). */
  function cardOutReturn(id, list, mint, extra, when) {
    var all = load(K.held, {});
    // a hold made again keeps the unit it is given (`extra.unit`, the pieces' own), sats when none is
    var h = all[id] || Object.assign({ mint: mint, unit: 'sat', proofs: [], kind: 'card out', at: Date.now() }, extra || {});
    var have = {};
    (h.proofs || []).forEach(function (p) { if (p && p.secret) have[p.secret] = true; });
    (list || []).forEach(function (p) { if (p && p.secret && !have[p.secret]) { have[p.secret] = true; h.proofs.push(p); } });
    // a hold given back by a payment is a fresh one: the sweep leaves it for CARD_OUT_STALE_MS, for the screen that is putting it back now
    h.at = when === undefined ? Date.now() : when;
    all[id] = h;
    mustSave(K.held, all);
    // given back by the sweep, it is nobody's payment any more: the next sweep for ones left behind takes it
    if (when !== undefined) cardOutDone(id);
  }

