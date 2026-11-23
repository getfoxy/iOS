  /* ---- one line for each card tap, for the log ---------------------------------------------------------------------------
   *
   * The card's own lines say what each step did; none of them says how the tap went as a whole, and a person's question is
   * about the whole: how long was the card held, how long was spent at the mint, did it need a second tap. `fcTap`
   * (26f-flashcard.js) tells this what it sees as it sees it, and at the end one line is written:
   *
   *   [foxy] card: tap cardAdd done in 11.65 s: card found 2.10 s after the sheet, in the field 7.31 s, let go at 9.41 s;
   *   steps reading 2.10, signing 3.02, mint 9.41; wrote 45 of 45; lost 0
   *
   * Every time is from the moment the sheet was asked for. Nothing of the card's keys or pieces is in it: the flow's name,
   * times, counts and, for a tap that failed, the words it failed with. Kept across a restart with the other card lines
   * (Foxy/Debug/FieldLog.swift). */

  fcTapLogBegin(o) {
    const st = this.state || {};
    this._fcLog = {
      t0: Date.now(), flow: String(st.flow || st.screen || 'card'), paying: !!(o && o.paying),
      found: 0, released: 0, steps: {}, order: [], plan: 0, wrote: 0, lost: 0, waits: 0, change: false
    };
  }

  fcTapLogEvent(ev) {
    const g = this._fcLog;
    if (!g || !ev) return;
    const at = Date.now() - g.t0;
    if (ev.stage === 'connected' && !g.found) g.found = at;
    else if (ev.stage === 'lost' && g.found) g.lost += 1;
  }

  fcTapLogStep(step, info, link) {
    const g = this._fcLog;
    if (!g || !step) return;
    const at = Date.now() - g.t0;
    if (!Object.prototype.hasOwnProperty.call(g.steps, step)) { g.steps[step] = at; g.order.push(step); }
    // a step of the card's own work: it is in the field, whether or not the phone said "connected"
    if (!g.found && step !== 'reading' && step !== 'checking' && step !== 'done') g.found = at;
    if (link && link.released && !g.released) g.released = at;
    if (info && info.change) g.change = true;
  }

  fcTapLogProgress(p) {
    const g = this._fcLog;
    if (!g || !p) return;
    if (!g.found) g.found = Date.now() - g.t0;
    if (p.step === 'plan') g.plan = Math.max(g.plan, Math.round(Number(p.n) || 0));
    else if (p.step === 'writing') {
      g.wrote = Math.max(g.wrote, Math.round(Number(p.i) || 0));
      g.plan = Math.max(g.plan, Math.round(Number(p.n) || 0));
    } else if (p.step === 'waiting') g.waits += 1;
  }

  fcTapLogEnd(r, e) {
    const g = this._fcLog;
    this._fcLog = null;
    if (!g) return;
    try {
      const end = Date.now() - g.t0;
      const s = (ms) => (ms / 1000).toFixed(2);
      /* one line, and no long hex in it: a line break or a key cut short by the slice got past the log's redaction
       * (red team 2026-11-22 NFC-L1) */
      const why = String((e && (e.card || e.message)) || e).replace(/[\r\n]+/g, ' ').replace(/[0-9a-fA-F]{32,}/g, '…');
      const how = e ? 'stopped (' + why.slice(0, 80) + ')' : 'done';
      const fieldEnd = g.released || end;
      let line = '[foxy] card: tap ' + g.flow + (g.paying ? ' (paying)' : '') + ' ' + how + ' in ' + s(end) + ' s';
      if (g.found) line += ': card found ' + s(g.found) + ' s after the sheet, in the field ' + s(Math.max(0, fieldEnd - g.found)) + ' s';
      else line += ': no card came';
      if (g.released) line += ', let go at ' + s(g.released) + ' s, ' + s(end - g.released) + ' s after it';
      if (g.order.length) line += '; steps ' + g.order.map((k) => k + ' ' + s(g.steps[k])).join(', ');
      if (g.plan || g.wrote) line += '; wrote ' + g.wrote + ' of ' + g.plan;
      if (g.waits) line += '; waited ' + g.waits + ' asking' + (g.waits === 1 ? '' : 's');
      if (g.change) line += '; change to come';
      line += '; lost ' + g.lost;
      console.log(line);
    } catch (x) { /* a log line is never worth a tap */ }
  }
