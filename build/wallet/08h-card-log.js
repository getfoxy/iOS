  /* ---- what a card payment was made of, for the log ------------------------------------------------------------------
   *
   * One line as the card lets go of a payment it signed online: what was asked, which pieces paid it, whether it was paid
   * exactly or needed change, and, where it needed change, whether the card could have paid it exactly at all with what it
   * held, and what it was short of. The question it answers is the one a person asks after a payment that took a second tap:
   * did the card have the pieces, or did the phone not use them.
   *
   * Amounts only, in the card's unit (cents or sats): no key, no nonce, no secret. Kept across a restart with the other card
   * lines (Foxy/Debug/FieldLog.swift). */
  function cardSizesSaid(amounts) {
    var n = {};
    amounts.forEach(function (a) { if (a > 0) n[a] = (n[a] || 0) + 1; });
    var sizes = Object.keys(n).map(Number).sort(function (a, b) { return b - a; });
    return sizes.length ? sizes.map(function (s) { return s + '×' + n[s]; }).join(' ') : 'none';
  }

  // powers of two, largest first, whose sum is `n`
  function cardRungsOf(n) {
    var out = [];
    for (var p = 1; p <= n && out.length < 64; p *= 2) if (Math.floor(n / p) % 2 === 1) out.push(p);
    return out.reverse();
  }

  /* Whether `held` (powers of two, any counts) holds a set summing to exactly `want`: largest first is enough when every
   * size divides the next. Answers what was left over, 0 for exact. */
  function cardExactShort(held, want) {
    var left = want;
    held.slice().sort(function (a, b) { return b - a; }).forEach(function (a) { if (a > 0 && a <= left) left -= a; });
    return left;
  }

  function cardPaidLine(card, unit, want, signed, change, all) {
    var u = (unitOf(unit) || 'sat') === 'usd' ? 'usd' : 'sat';
    var view = (card && card.units) ? cardInUnit(card, u) : card;
    var held = ((view && view.pieces) || []).map(function (x) { return satsOf(x.amount); });
    var used = (signed || []).map(function (pr) { return satsOf(pr.amount); });
    var w = Number(want) || 0;
    var line = (all ? 'took all of it, ' : 'paid ' + w + ' ' + u + ' ') + 'from ' + used.length + ' piece' + (used.length === 1 ? '' : 's') +
      ' (' + cardSizesSaid(used) + ')';
    if (all) return line;
    if (!(change > 0)) return line + '; exact';
    line += '; change ' + change + ' ' + u + ' back';
    var short = cardExactShort(held, w);
    if (short > 0) return line + '; the card could not pay ' + w + ' exactly: short of ' + cardRungsOf(short).join('+') + ' (held ' + held.length + ': ' + cardSizesSaid(held) + ')';
    return line + '; the card held an exact set and it was not used (held ' + held.length + ': ' + cardSizesSaid(held) + ')';
  }
