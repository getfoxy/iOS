  /* ---- the card tap animations ------------------------------------------------------------------------------------
   *
   * The keeper's three animations (2026-11-21: SETUP, ADD CASH, PAY WITH CHANGE), drawn on the screen behind the phone's NFC sheet
   * (26h-tap-screen.js) in the top half of the screen, where the sheet does not reach:
   *
   *   SETUP      TAP BEHIND PHONE, PREPARING CARD, WRITING PIN, WRITING LIMITS, CLAIMING OWNERSHIP, DONE      (flow 'setup')
   *   ADD CASH   TAP BEHIND PHONE, PREPARING CARD, ADDING CASH, VERIFYING, DONE                              (flow 'load')
   *   PAY        TAP BEHIND PHONE, PAYING, DONE: one bar the whole width                                       (flow 'pay')
   *              with change, two taps: PAYING (the card signs and is let go), MAKING CHANGE (the mint makes it, no card held,
   *              on Foxy's own screen), TAP BEHIND PHONE again, ADDING CHANGE (the change written at the second tap), DONE
   *   CHANGE     TAP BEHIND PHONE, ADDING CHANGE, DONE: a change tap that does not follow a payment here      (flow 'change')
   *
   * The keeper's rules: TAP BEHIND PHONE whenever the sheet is up and no card has been felt; the stages paced evenly over the time
   * the work is expected to take, and never in the way of the work: work done early is DONE at once, work that runs long holds on
   * its last stage (never back, never a bar whole before the work is). A payment knows it leaves change from its plan, before the card
   * signs (the wallet's `payplan` report, 08a-flashcard.js), and from the card's release (`info.change`), which is the truth.
   *
   * The motion is CSS alone (build/markup.html, `[data-fa]`): keyframes of transform and opacity, which the compositor runs. Script
   * changes attributes only where a stage begins or ends (a timer set for each boundary, never a frame loop), and under Reduce
   * Motion nothing moves: the words, the card and the bars change at the boundaries. The screens of the family that are not these
   * (ENTER PIN, CARD LOST, CHECKING, STILL CHECKING, every other flow) are drawn as they always were. */

  /* ---- the waking film (the keeper, 2026-12-03): Foxy waking up (foxy-intro.mp4, 9.6 s, the Tor gate's film) behind the sheet during
   * the simple card's set-up + sign tap, in the top half of the screen, muted and inline. Screen only: the card's work never waits on it,
   * and the card is let go the moment its work ends. A tap over before the film: the film fades out and the tap's own DONE, under it,
   * shows (FC_FILM_FADE_MS); a tap that runs long holds the film on its last frame, then the same fade. Under Reduce Motion, the last
   * frame alone. */
  FC_FILM_FADE_MS = 350;
  fcWakeFilmOn() {
    this.fcWakeFilmOff(false, true);
    const box = document.createElement('div');
    box.setAttribute('data-wake-film', '1');
    box.style.cssText = 'position:fixed;left:0;right:0;top:0;height:50%;z-index:2147483000;pointer-events:none;background:#000;overflow:hidden;opacity:1;'
      + 'transition:opacity ' + this.FC_FILM_FADE_MS + 'ms ease-out';
    const still = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const last = document.createElement('img');
    last.src = 'foxy-intro-last.png';
    last.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover';
    box.appendChild(last);
    if (!still) {
      const film = document.createElement('video');
      film.src = 'foxy-intro.mp4';
      film.muted = true; film.defaultMuted = true;
      film.setAttribute('playsinline', ''); film.setAttribute('webkit-playsinline', ''); film.setAttribute('disablepictureinpicture', '');
      film.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover';
      // (ended: it stays on its last frame, the still under it the same picture)
      box.appendChild(film);
      try { const p = film.play(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* no film here: the still stands */ }
    }
    document.body.appendChild(box);
    this._wakeFilm = box;
    return box;
  }
  // the film faded out over the tap's own end (`ok`) or its failure; `now`: gone at once
  fcWakeFilmOff(ok, now) {
    const box = this._wakeFilm;
    if (!box) return;
    this._wakeFilm = null;
    const gone = () => { const v = box.querySelector('video'); if (v) { try { v.pause(); } catch (e) {} } if (box.parentNode) box.parentNode.removeChild(box); };
    if (now) { gone(); return; }
    box.style.opacity = '0';
    setTimeout(gone, this.FC_FILM_FADE_MS + 50);
  }

  /* The pacing, in one place: what each tap is expected to take, measured on a chip (the hold-time log, 26v-card-tap-log.js, says
   * what a phone took: tune these from it). A set-up is paced by the wallet's own figure (`cardTapBudget().bar.setupMs`) where it
   * gives one, and by `setupMs` otherwise. */
  FC_ANIM_PACE = {
    // a set-up, from the card found to its last read
    setupMs: 8160,
    /* a load, from the card found to done: 1.6 s (the read before the write, about 1 s, and the read after it), and 0.16 s a piece written
     * with the mint's proof (every load is written with it: a mint that gives none is refused, 21a `cardPrepare`); a keyset taught, 1.16 s
     * more. Measured on the iPhone 17 with a 3.1 card on 2026-11-22: two loads of 42 pieces, written in 7,481 and 5,853 ms (139 to 178 ms
     * a piece), the card held 8.0 to 9.4 s, so about 8.3 s is expected (it was 0.92 s and 0.113 s a piece, 5.7 s, which ran ahead and
     * stalled on VERIFYING). The pieces are those the page made for the tap before it began (`pieces`, `fcAnimFor`), then the write's own
     * plan once the card is read; `loadPieces` only where neither is known yet. */
    loadMs: 1600, loadPieceMs: 160, loadTeachMs: 1160, loadPieces: 12,
    // a payment within the card's limit; over it, the waits the card asks for (the plan's `waitMs`, the wallet's `cardWaitSeconds`)
    payMs: 1100,
    // the mint making the change, with no card held: paced over this, and held at its end until the mint has answered
    makingMs: 2500,
    // change written by LOAD_CHANGE: 0.52 s a command, three pieces to a command, after the read; before the plan, `changePieces`
    changeReadMs: 900, changeCmdMs: 520, changePerCmd: 3, changePieces: 3,
    // how far the bar of a stage goes while it runs (it is whole only once the stage is over)
    barMost: 0.92,
    // how long DONE stays up once the tap is over, over whatever screen comes next (it never holds that screen back)
    doneMs: 1100,
  };

  // the keeper's words for each stage, and the stages of each animation, in order (DONE after the last)
  FC_ANIM_WORDS = {
    prep: 'PREPARING CARD', pin: 'WRITING PIN', limits: 'WRITING LIMITS', claim: 'CLAIMING OWNERSHIP',
    add: 'ADDING CASH', verify: 'VERIFYING', pay: 'PAYING', making: 'MAKING CHANGE', adding: 'ADDING CHANGE', done: 'DONE',
  };
  FC_ANIM_STAGES = {
    setup: ['prep', 'pin', 'limits', 'claim'],
    load: ['prep', 'add', 'verify'],
    pay: ['pay'],
    payChange: ['pay', 'making', 'adding'],
    change: ['adding'],
  };

  /* The card's picture by its design code: the app's own portraits (001, OBP, 002's face drawn in CSS) and the three the shop sells
   * (011 FOREST, which is OBP's picture, 008 OCEAN, 009 RETRO: the shop's own fronts, made smaller). A card whose design is not known
   * yet (before its first read), or is one with no picture here (FL1), is drawn as FOREST. */
  FC_ANIM_ART = {
    '011': 'img/card-obp-portrait.jpg', '008': 'img/card-ocean.jpg', '009': 'img/card-retro.jpg',
    '001': 'img/card-fx1-portrait.jpg', OBP: 'img/card-obp-portrait.jpg', '002': 'el1',
  };
  FC_ANIM_DEFAULT_ART = '011';

  /* ---- the pacing, as sums (no clock is read here: `now` is given) ------------------------------------------------- */

  /* Which stage a run is on at `now`: its stages paced evenly over `ms` from `from`, held on its last, and never one before `at`. */
  fcAnimAt(run, now, at) {
    if (!run) return at;
    const n = Math.max(1, run.last - run.first + 1);
    const per = Math.max(1, (Number(run.ms) || 0) / n);
    const i = run.first + Math.min(n - 1, Math.floor(Math.max(0, now - run.from) / per));
    return Math.max(Number(at) || 0, i);
  }

  /* Milliseconds from `now` to the run's next boundary: nought on its last stage, which holds until the work is done. */
  fcAnimDue(run, now) {
    if (!run) return 0;
    const n = Math.max(1, run.last - run.first + 1);
    const per = Math.max(1, (Number(run.ms) || 0) / n);
    const k = Math.floor(Math.max(0, now - run.from) / per);
    if (k >= n - 1) return 0;
    return Math.max(1, Math.ceil(run.from + (k + 1) * per - now));
  }

  /* What a tap of each kind is expected to take, in ms, from what is known of it: a load's or a change's pieces (`n`) and keysets
   * taught (`teach`), a payment's wait (`waitMs`). */
  fcAnimMs(kind, facts) {
    const P = this.FC_ANIM_PACE;
    const f = facts || {};
    const n = Math.max(0, Math.round(Number(f.n) || 0));
    if (kind === 'setup') {
      const W = this.fcW && this.fcW();
      const b = (W && W.cardTapBudget && W.cardTapBudget().bar) || null;
      return Math.max(1000, Number(b && b.setupMs) || P.setupMs);
    }
    // (`f.pieceMs`: the card's own time a piece where this phone has timed it)
    if (kind === 'load') return P.loadMs + (n || P.loadPieces) * (Number(f.pieceMs) > 0 ? Number(f.pieceMs) : P.loadPieceMs) + Math.max(0, Math.round(Number(f.teach) || 0)) * P.loadTeachMs;
    if (kind === 'pay') return P.payMs + Math.max(0, Number(f.waitMs) || 0);
    if (kind === 'making') return P.makingMs;
    // a change: the read, then a command for every three pieces
    return P.changeReadMs + Math.ceil((n || P.changePieces) / Math.max(1, P.changePerCmd)) * P.changeCmdMs;
  }

  /* ---- one animation, from the first tap to DONE ------------------------------------------------------------------- */

  /* Which animation a tap's options are: null for a flow that has none (a read, a withdrawal, a reset, and the rest). A payment's
   * second tap, and the pause before it, are a change's. */
  fcAnimKind(o) {
    const x = o || {};
    const flow = String(x.flow || '');
    if (x.putBack) return null;
    if (flow === 'setup') return 'setup';
    if (flow === 'load') return 'load';
    if (flow === 'pay' || (!flow && x.paying)) return 'pay';
    if ((flow === 'change' || !flow) && x.look === 'receive') return 'change';
    return null;
  }

  /* The animation for the tap now on the screen (`_fcTapO`): the one already going on where this tap carries it on (a payment's
   * change tap after it), a new one otherwise, or none. */
  fcAnimFor() {
    const o = this._fcTapO;
    const A = this._fcAnim;
    if (A && A.o === o) return A;
    /* (a tap whose animation is over is never begun again by a later look of its screen: a timer that never stops otherwise, the screen
     * drawn after the tap's end starting the clock of a tap that has ended, flashcard-onchain's timer check) */
    if (o && o === this._fcAnimOver) return null;
    const kind = this.fcAnimKind(o);
    // (any animation it replaces stops its clock first: one timer at the most, the one of the tap on the screen)
    if (!kind) { this.fcAnimEnd(); return null; }
    // a payment that leaves change, its card let go: its change tap (and the pause before it) is the same animation
    if (A && A.kind === 'pay' && A.change && !A.done && kind === 'change' && Date.now() - A.at < 600000) { A.o = o; return A; }
    if (A) { clearTimeout(A.t); A.t = null; }
    const fc = this.state && this.state.fc;
    // (the design of the card on its own screen, where the tap began there; FOREST for any other until the card has been read)
    const onCard = !!(fc && this.state.screen === 'flashcard' && fc.design);
    this._fcAnim = {
      o, kind, at: Date.now(), change: false, done: false, phase: 'intro', seg: -1, run: null, t: null,
      design: onCard ? String(fc.design) : '', sig: '',
    };
    /* A load whose pieces the page made before the tap (a first load's whole sets, ADD FUNDS, SEND > FOXY CARD: the tap's `pieces`) is
     * paced on them from the start, never on the guess; the write's own plan, once the card is read, paces it again (`fcAnimProgress`). */
    const made = Math.round(Number(o && o.pieces) || 0);
    if (kind === 'load' && made > 0) this._fcAnim.plan = { n: made, teach: 0 };
    return this._fcAnim;
  }

  // the stages it shows, with what it now knows of the change
  fcAnimStages(A) {
    const S = this.FC_ANIM_STAGES;
    if (A.kind === 'pay') return A.change ? S.payChange : S.pay;
    return S[A.kind] || [];
  }

  /* A run begins: the stages `first` to `last` paced over `ms` from now. A run begun already is only paced again (`fcAnimRepace`). */
  fcAnimRun(A, phase, first, last, ms) {
    if (A.done) return;
    // (the same run, its clock stopped while its screen was down, `fcAnimPause`: going on again)
    if (A.phase === phase && A.run) { if (!A.t) this.fcAnimClock(A); return; }
    A.phase = phase;
    A.run = { first, last, ms: Math.max(1, ms), from: Date.now(), n: (A.run ? A.run.n : 0) + 1 };
    A.seg = Math.max(A.seg, first);
    this.fcAnimClock(A);
  }

  /* What the tap has said of itself (a load's plan, a payment's wait) paces its run again: from where it began, and never back. */
  fcAnimRepace(A, ms) {
    if (!A || !A.run || A.done) return;
    A.run.ms = Math.max(1, ms);
    A.run.n += 1;
    this.fcAnimClock(A);
  }

  /* The next boundary, on a timer: the stage moves on there and the screen is changed once. Nothing runs between boundaries. */
  fcAnimClock(A) {
    clearTimeout(A.t);
    A.t = null;
    if (!A.run || A.done) { this.fcAnimShow(); return; }
    const now = Date.now();
    A.seg = this.fcAnimAt(A.run, now, A.seg);
    this.fcAnimShow();
    const due = this.fcAnimDue(A.run, now);
    // (only for the animation of the tap on the screen, and only while the card's screen is up: nothing ticks behind another screen)
    if (due > 0 && this._fcAnim === A && (typeof this.stageUp !== 'function' || this.stageUp('card'))) {
      A.t = setTimeout(() => { A.t = null; if (this._fcAnim === A) this.fcAnimClock(A); }, due);
    }
  }

  /* DONE: the work is over, whatever stage the pacing had reached. */
  fcAnimDone(A) {
    if (!A || A.done) return;
    clearTimeout(A.t);
    A.t = null;
    A.done = true;
    A.phase = 'done';
    A.seg = this.fcAnimStages(A).length;
  }

  /* ---- what the tap says, as it says it ---------------------------------------------------------------------------- */

  // a report of the wallet's work (`progress` in `fcTap`): a payment's plan and waits, a write's plan
  fcAnimProgress(p) {
    const A = this._fcAnim;
    if (!A || !p || A.o !== this._fcTapO || A.done) return;
    if (p.step === 'payplan' && A.kind === 'pay') {
      const ch = !!p.change;
      if (ch !== A.change && A.seg <= 0) { A.change = ch; A.sig = ''; }
      A.waitMs = Math.max(0, Number(p.waitMs) || 0);
      if (A.phase === 'tap') this.fcAnimRepace(A, this.fcAnimMs('pay', { waitMs: A.waitMs }));
      else this.fcAnimShow();
    } else if (p.step === 'waiting' && p.ahead && A.kind === 'pay') {
      A.waitMs = Math.max(A.waitMs || 0, (Number(p.seconds) || 0) * 1000);
      if (A.phase === 'tap') this.fcAnimRepace(A, this.fcAnimMs('pay', { waitMs: A.waitMs }));
    } else if (p.step === 'plan' && Number(p.n) > 0) {
      // a load's pieces, or a change's
      A.plan = { n: Number(p.n), teach: Number(p.teach) || 0, pieceMs: Number(p.pieceMs) || 0 };
      if (A.phase === 'tap' && A.kind === 'load') this.fcAnimRepace(A, this.fcAnimMs('load', A.plan));
      else if (A.phase === 'tap' && A.kind === 'change') this.fcAnimRepace(A, this.fcAnimMs('change', A.plan));
      else if (A.phase === 'tap2') this.fcAnimRepace(A, this.fcAnimMs('change', A.plan));
    }
  }

  /* The card has signed and been let go (`checking`): whether change is coming back to it is known now, and is the truth. */
  fcAnimReleased(change) {
    const A = this._fcAnim;
    if (!A || A.o !== this._fcTapO || A.kind !== 'pay' || A.done || A.phase === 'tap2') return;
    if (!!change !== A.change) { A.change = !!change; A.sig = ''; }
  }

  /* A tap is over (`fcTap`, before its screen comes down): DONE, and DONE kept up a moment over what comes next, for a tap that has
   * finished what its animation is for. A payment that leaves change is finished by its second tap: its first leaves the animation
   * waiting for what the payment's own screen does next (`fcAnimPaid`). */
  fcAnimTapEnd(tapO, ok) {
    const A = this._fcAnim;
    if (!A || A.o !== tapO) return;
    const t = (tapO && tapO.t) || {};
    // (a tap that never felt a card has nothing to be DONE with: none ends so in use, and a stand-in's might)
    if (!ok || t.closed || A.phase === 'intro' || A.phase === 'prompt') { this.fcAnimEnd(); return; }
    if (A.kind === 'pay' && A.change && A.phase !== 'tap2') { A.phase = 'paid'; clearTimeout(A.t); A.t = null; return; }
    // a payment with no change was DONE when the card was let go; the mint was asked on the family's own screen if that took long
    const shown = this.fcAnimShown();
    if (A.kind === 'pay' && !A.change && !(shown && A.done)) { this.fcAnimEnd(); return; }
    this.fcAnimDone(A);
    this.fcAnimGhost(A);
    this.fcAnimEnd();
  }

  /* A payment's first tap has settled (`fcPayRun`): its change is asked for at a second tap (`again`), which carries this on; or none
   * came after all, DONE; or the mint did not make it (`unmade`), which its own card says, and the animation ends with no DONE. */
  fcAnimPaid(again, unmade) {
    const A = this._fcAnim;
    if (!A || A.kind !== 'pay' || A.phase !== 'paid') return;
    if (again) return;
    if (unmade) { this.fcAnimEnd(); return; }
    this.fcAnimDone(A);
    this.fcAnimGhost(A);
    this.fcAnimEnd();
  }

  fcAnimEnd() {
    const A = this._fcAnim;
    if (A) { clearTimeout(A.t); A.t = null; this._fcAnimOver = A.o; }
    this._fcAnim = null;
  }

  /* The card's screen taken down (26e-loaders.js `hideStage`, a screen change, a flow's end): the clock stops, and nothing ticks behind
   * another screen. The animation itself is kept for a payment's change tap, which carries it on; its next look runs the clock again. */
  fcAnimPause() {
    const A = this._fcAnim;
    if (A) { clearTimeout(A.t); A.t = null; }
  }

  /* ---- what the screen behind the sheet shows ---------------------------------------------------------------------- */

  /* For the look the tap screen has come to (`fcTapLook`): whether the animation is drawn, and at which stage. Off for ENTER PIN,
   * CARD LOST and STILL ..., for a payment with no change once the mint is being asked (CHECKING), and for every flow it is not. */
  fcAnimLook(k) {
    const A = this.fcAnimFor();
    if (!A || !k) return null;
    const key = k.key;
    if (key === 'pin' || key === 'still' || k.scheme === '1g') return null;
    const stages = this.fcAnimStages(A);
    if (key === 'hold' || key === 'again' || key === 'change') {
      // the change of a payment, made by the mint: its second tap is asked for
      if (A.kind === 'pay' && A.change && key === 'change' && !A.done) {
        clearTimeout(A.t); A.t = null;
        A.phase = 'prompt'; A.run = null; A.seg = Math.max(A.seg, 2);
      }
      return { A, intro: true };
    }
    if (key === 'keep' || key === 'verify') {
      // (a card held for its change in the pay tap, signed: ADDING CHANGE in the same tap, 26f-flashcard.js `fcHoldStep`)
      const heldNow = !!(key === 'verify' && this._fcTapO && this._fcTapO.held && !this._fcTapO.heldLetGo);
      if (A.kind === 'pay' && A.change && (A.phase === 'prompt' || A.seg >= 2 || heldNow)) {
        this.fcAnimRun(A, 'tap2', 2, 2, this.fcAnimMs('change', A.plan));
      } else if (A.phase === 'intro' || A.phase === 'tap') {
        // (a payment's first tap is PAYING alone, whatever comes after it)
        const ms = A.kind === 'pay' ? this.fcAnimMs('pay', { waitMs: A.waitMs }) : this.fcAnimMs(A.kind, A.plan);
        this.fcAnimRun(A, 'tap', 0, A.kind === 'pay' ? 0 : stages.length - 1, ms);
      }
      return { A, intro: false };
    }
    if (key === 'remove' || key === 'checking') {
      if (A.kind === 'pay') {
        if (A.change) {
          if (A.phase !== 'making' && A.phase !== 'paid') this.fcAnimRun(A, 'making', 1, 1, this.fcAnimMs('making'));
          return { A, intro: false };
        }
        this.fcAnimDone(A);
        // the card's part is done; the mint not heard from a moment on is CHECKING, the family's own screen (1d)
        return key === 'remove' ? { A, intro: false } : null;
      }
      return { A, intro: false };
    }
    return null;
  }

  // the animation is what the screen behind the sheet shows now
  fcAnimShown() {
    const root = document.getElementById('foxy-stage');
    return !!(root && root.getAttribute('data-stage') === 'card' && root.getAttribute('data-anim') === '1');
  }

  // the screen behind the sheet drawn again for the animation alone (a boundary of its own, with no step of the tap's)
  fcAnimShow() {
    const A = this._fcAnim;
    const root = document.getElementById('foxy-stage');
    if (!A || !root || root.getAttribute('data-stage') !== 'card' || root.getAttribute('data-anim') !== '1') return;
    const layer = /** @type {HTMLElement | null} */ (root.querySelector('[data-fa]'));
    if (layer) this.fcAnimPaint(layer, A, root.getAttribute('data-fa-in') === '1', String((this._fcTapO && this._fcTapO.amount) || ''));
  }

  /* Put the animation on the tap screen for look `on` (`fcAnimLook`'s answer, from `fcTapDraw` once the screen is filled): the ground
   * the keeper's white (easier to see when the sheet darkens the screen), and the animation's layer, made once for the screen. */
  fcAnimPut(root, on) {
    root.setAttribute('data-fa-in', on.intro ? '1' : '0');
    root.style.background = '#FFFFFF';
    root.style.color = '#0B0B0B';
    let layer = /** @type {HTMLElement | null} */ (root.querySelector('[data-fa]'));
    if (!layer) {
      layer = this.fcAnimLayer();
      root.insertBefore(layer, root.firstChild);
    }
    this.fcAnimPaint(layer, on.A, on.intro, String((this._fcTapO && this._fcTapO.amount) || ''));
  }

  /* The animation's parts, made once for a screen: TAP BEHIND PHONE (the chevrons, the title, the line under it), and the work: the
   * stage's word, the card with what each stage does to it, the coins, and the bars. What moves is in the stylesheet. */
  fcAnimLayer() {
    const _tx = (s) => (typeof s === 'string' && typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(s) : s);
    const el = document.createElement('div');
    el.setAttribute('data-fa', '1');
    // (how far a running stage's bar goes: the pacing table's, read by the stylesheet's `faRun`)
    el.style.setProperty('--fa-most', String(this.FC_ANIM_PACE.barMost));
    const chev = [0, 1, 2].map((i) => '<path style="animation-delay:' + (-(2 - i) * 0.157).toFixed(3) + 's" d="M30 ' + (170 - i * 62) + 'L100 ' + (110 - i * 62)
      + 'L170 ' + (170 - i * 62) + '"></path>').join('');
    const coins = (dir) => '<div data-fa-coins="' + dir + '">' + [0, 1, 2, 3, 4, 5].map((i) => '<i style="--fa-dx:' + Math.round(Math.sin(i * 2.1) * 22)
      + 'px;animation-delay:' + (-(i / 6) * 0.87).toFixed(3) + 's"></i>').join('') + '</div>';
    const check = (w) => '<svg viewBox="0 0 24 24" width="' + w + '" height="' + w + '"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"></path></svg>';
    el.innerHTML =
      '<div data-fa-intro>'
      + '<svg data-fa-chev viewBox="0 -40 200 230" width="56" height="64" fill="none" stroke-width="18" stroke-linecap="round" stroke-linejoin="round">' + chev + '</svg>'
      + '<div data-fa-title><div>' + _tx('TAP BEHIND') + '</div><div data-fa-or>' + _tx('PHONE') + '</div></div>'
      + '<div data-fa-sub>' + _tx('Hold your card to the top of the phone') + '</div></div>'
      + '<div data-fa-work>'
      + '<div data-fa-words><div data-fa-list></div></div>'
      + '<div data-fa-cardbox>' + coins('up')
      + '<div data-fa-card><div data-fa-art></div><div data-fa-shim></div>'
      + '<div data-fa-pin><i><b></b></i><i><b></b></i><i><b></b></i><i><b></b></i></div>'
      + '<div data-fa-limit><span><b></b><u></u></span></div>'
      + '<div data-fa-ripple></div>'
      + '<svg data-fa-stamp viewBox="0 0 236.5 366"><path d="M124.1,342.8c-11.8-3.1-21.4-11.1-26.8-22-5.1-10.1-6-22.6-1.5-33.1l15.3-33,17.8-37.6c.3-.7-.1-1.6-.4-2.1s-1-.9-1.9-.9h-40.8c-9,0-17.4-2.6-24.7-7.9-5-3.6-9.1-8.1-12.3-13.4-5.6-9.4-7.3-21.3-4.3-31.8l4.3-14.8,32.1-112C85.2,13.5,102.6-.5,123.8,0c14.7.4,28.3,8.2,35.6,21,5.7,10,6.7,21.9,3.5,32.9l-6.6,22.7-15.4,51.9c-.2.8-.3,1.5.2,2.1s1,1.1,1.9,1.1h53.6c5.7,0,11,1.7,16,4,13.5,6.2,22.4,19.3,23.8,34,.8,8.4-.9,16.3-4.6,23.7l-8.2,17.8-50.5,108.9c-8.4,18.2-29.3,27.9-48.8,22.7Z"></path></svg>'
      + '<div data-fa-fill></div><div data-fa-scan></div>'
      + '<div data-fa-big>' + check(44) + '</div></div>'
      + coins('down')
      + '<div data-fa-due><i></i><b>+</b></div></div></div>'
      // (the bars and the amount under both: a payment's change tap shows its bars under TAP BEHIND PHONE, the third of three)
      + '<div data-fa-bars></div>'
      + '<div data-fa-amt></div>';
    return el;
  }

  /* The animation at its stage: attributes, the words, the card's picture and the bars, changed only where something has changed
   * (a boundary), so the motion the stylesheet runs is not begun again. */
  fcAnimPaint(layer, A, intro, amount) {
    const _tx = (s) => (typeof s === 'string' && typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(s) : s);
    const stages = this.fcAnimStages(A);
    const run = A.run;
    const key = intro ? 'intro' : A.done ? 'done' : (stages[Math.max(0, Math.min(stages.length - 1, A.seg))] || '');
    const art = this.fcAnimArt(A.design);
    // (a running bar's pace in its key: a stage paced again is drawn again from where it stands)
    const per = run ? Math.round(run.ms / Math.max(1, run.last - run.first + 1)) : 0;
    const sig = [A.kind, stages.join(','), key, A.seg, A.done ? 1 : 0, intro ? 1 : 0, A.phase, per, art, amount].join('|');
    if (layer.getAttribute('data-fa-sig') === sig) return;
    layer.setAttribute('data-fa-sig', sig);
    layer.setAttribute('data-fa-kind', A.kind);
    layer.setAttribute('data-fa-key', key);
    layer.setAttribute('data-fa-change', A.kind === 'pay' && A.change ? '1' : '0');
    // TAP BEHIND PHONE for a payment's change tap: the bars say the third of three
    layer.setAttribute('data-fa-prompt', intro && A.phase === 'prompt' ? '1' : '0');
    const q = (sel) => /** @type {HTMLElement | null} */ (layer.querySelector(sel));
    layer.querySelectorAll('[data-fa-amt]').forEach((x) => { if (x.textContent !== amount) x.textContent = amount; });
    // (its letters, for the stylesheet to keep the large figure on one line within the width)
    layer.style.setProperty('--fa-alen', String(Math.max(1, amount.length)));
    // the words, in a column that rolls up to the stage's
    const list = q('[data-fa-list]');
    const words = stages.concat(['done']);
    if (list) {
      const kLang = (typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.lang() : 'en');
      const wordsKey = kLang === 'en' ? words.join(',') : kLang + ':' + words.join(',');
      if (list.getAttribute('data-k') !== wordsKey) {
        list.setAttribute('data-k', wordsKey);
        // (the longest word of the animation, in letters: the stylesheet keeps the word's type small enough for it to fit the width, at .67 em a letter)
        const txWords = words.map((w) => _tx(this.FC_ANIM_WORDS[w]));
        list.style.setProperty('--fa-len', String(Math.max.apply(null, txWords.map((t) => t.length))));
        list.innerHTML = words.map((w, i) => '<div data-w="' + w + '">' + txWords[i] + '</div>').join('');
      }
      const at = A.done ? words.length - 1 : Math.max(0, A.seg);
      // (a row is the stylesheet's `--fa-wh` high)
      list.style.transform = 'translateY(calc(var(--fa-wh) * ' + (-at) + '))';
      Array.from(list.children).forEach((c, i) => { if (i === at) c.setAttribute('data-on', '1'); else c.removeAttribute('data-on'); });
    }
    // the card's own picture
    const pic = q('[data-fa-art]');
    if (pic && pic.getAttribute('data-art') !== art) {
      pic.setAttribute('data-art', art);
      const src = this.FC_ANIM_ART[art];
      if (src === 'el1') {
        pic.style.backgroundImage = '';
        pic.innerHTML = '<div data-fa-turn><div data-fa-face>' + this.FC_EL1_FACE + '</div></div>';
      } else {
        pic.innerHTML = '';
        pic.style.backgroundImage = 'url(' + src + ')';
      }
    }
    // the bars: one for each stage, whole where it is over, filling where it runs, and green at DONE
    const bars = q('[data-fa-bars]');
    if (bars) {
      if (bars.children.length !== stages.length) {
        bars.innerHTML = stages.map(() => '<i data-fa-seg><b></b></i>').join('');
      }
      const now = Date.now();
      Array.from(bars.children).forEach((c, i) => {
        const seg = /** @type {HTMLElement} */ (c);
        const s = A.done || i < A.seg ? 'full' : (i === A.seg && run && !intro) ? 'run' : 'wait';
        seg.setAttribute('data-s', s);
        const b = /** @type {HTMLElement | null} */ (seg.firstElementChild);
        if (!b) return;
        if (s !== 'run') { if (b.getAttribute('data-k')) { b.removeAttribute('data-k'); b.style.animationDuration = ''; b.style.animationDelay = ''; } return; }
        /* A stage's bar fills over its share of the run, from when the stage began (`run.from` and the stages before it), so a screen
         * made again part way (a second tap's) and a stage paced again both draw it where it stands: a new bar, begun that far in. */
        const k = i + ':' + per + ':' + (run ? run.n : 0);
        if (b.getAttribute('data-k') === k) return;
        const began = run ? run.from + (i - run.first) * per : now;
        const fresh = document.createElement('b');
        fresh.setAttribute('data-k', k);
        fresh.style.animationDuration = Math.max(1, per) + 'ms';
        // (to a twentieth of a second: a bar begun this moment has none)
        const late = Math.floor(Math.max(0, now - began) / 50) * 50;
        if (late > 0) fresh.style.animationDelay = -late + 'ms';
        seg.replaceChild(fresh, b);
      });
    }
  }

  // the picture to draw a card's design code in (FOREST where there is none here)
  fcAnimArt(design) {
    let code = String(design || '').toUpperCase();
    if (Object.prototype.hasOwnProperty.call(this.FC_DESIGN_ALIASES, code)) code = this.FC_DESIGN_ALIASES[code];
    return Object.prototype.hasOwnProperty.call(this.FC_ANIM_ART, code) ? code : this.FC_ANIM_DEFAULT_ART;
  }

  // a card read at this tap has said its design (`fcTapSeen`): the animation's card is drawn as it from here, and at a second tap
  fcAnimDesign(code) {
    const A = this._fcAnim;
    if (A && code) A.design = String(code);
  }

  /* DONE, kept up a moment once the tap is over: drawn on its own over whatever screen comes next, touched through (it holds nothing
   * back), and gone in `doneMs`. */
  fcAnimGhost(A) {
    const old = document.getElementById('foxy-anim-done');
    if (old && old.parentNode) old.parentNode.removeChild(old);
    const g = document.createElement('div');
    g.id = 'foxy-anim-done';
    g.setAttribute('data-fa-ghost', '1');
    g.style.cssText = 'position:fixed;inset:0;z-index:2147483301;background:#FFFFFF;pointer-events:none;overflow:hidden;'
      + 'animation:faGhost ' + this.FC_ANIM_PACE.doneMs + 'ms ease-in both';
    const layer = this.fcAnimLayer();
    g.appendChild(layer);
    this.fcAnimPaint(layer, A, false, '');
    document.body.appendChild(g);
    clearTimeout(this._fcAnimGhostT);
    this._fcAnimGhostT = setTimeout(() => { if (g.parentNode) g.parentNode.removeChild(g); }, this.FC_ANIM_PACE.doneMs);
  }
