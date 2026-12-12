'use strict';
/* one-price.js — (Build 34) one price for every Foxy, at every mint: Flash's (first Forge's, the price Forge uses).
 *
 *     node tests/one-price.js
 *
 * build/wallet/98b-one-price.js, with the market walk it sits beside (12-reading-and-price.js `rate`, `agreedRate`), in one
 * jsdom page with a fake native side (tests/gate-kit.js): the walk answers `walkPrice`, and each source asked by name
 * (`price` with `source`) answers as `native.sources` says. Forge gets Flash's price, and so does every other mint (Minibits
 * here), with the same checks; a mint the table gives the market price gets it exactly as before; Flash more than 2% from the market shows the market's with a warning and a dollar payment waits; the check
 * sources down leave Flash's for 10 minutes and no longer; Flash's cents a sat are read at their offset; a hostile Flash
 * answer is refused; and nothing new is waited for. 9 (audit 2026-12-11 M9): the round's two checks disagreeing set no market
 * figure, so one lying source never sets what a swap rate is judged by.
 *
 * Runs: 98b-one-price.js MINT_PRICES, ONE_PRICE, mintPriceSource, priceMint, judgeFlash, saneUsd, flashTimeOk, flashFigure,
 * flashChecked, flashText, askPriceSource, flashToShow, settleHeadline, saveFlashState, noteFlash, _flashRound, _agreedOnePrice,
 * offError, priceWarning, priceMintName, EVERY_MINT, guardMarket, flashAfterBalance, marketFresh, mintPriceEntry, _headline, flashBack; 12-reading-and-price.js rate, agreedRate, _keepMarket, _rateFetch; and the home line's
 * homePriceWarn, homePriceWarnShown, homePriceWarnTop (renderHome, 23-render-home-and-amount.js) read from the source. */
const { boot, sleep } = require('./gate-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail != null && detail !== '' ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const FORGE = 'https://forge.flashapp.me';
const OTHER = 'https://mint.minibits.cash';
// a mint the table gives the market price (none does today): the code before Flash's price, for "nothing else changes"
const MARKET = 'https://market.example.com';
const marketOnly = (t) => { t.W._priceSources[MARKET] = { source: null, name: '' }; };
const nowS = () => Math.floor(Date.now() / 1000);
// Flash's answer as the phone hands it over: "<dollars a bitcoin> <Flash's time, seconds>"
const flashSays = (usd, ageS) => ({ text: () => usd + ' ' + (nowS() - (ageS || 0)) });

async function phone(mint, sources, more) {
  const t = boot({ store: { 'foxy.cashu.mint': JSON.stringify(mint) } });
  t.native.walkPrice = 46600;
  t.native.sources = sources;
  const m = Object.assign({}, more || {});
  const shut = m.shut; delete m.shut;
  Object.assign(t.native, m);
  // the balance is in (review L1: the first round waits for it), unless the case is about that wait
  if (!shut) t.W._flashOpen = true;
  await t.set({ tor: 'up', everUp: true, progress: 100 });
  return t;
}
const asked = (t, src) => t.sent.filter(m => m.action === 'price' && m.source === src).length;
const walks = (t) => t.sent.filter(m => m.action === 'price' && !m.source).length;
const why = (p) => p.then(v => 'answered ' + v, e => 'refused: ' + (e && e.message));

(async () => {
  const GOOD = { flash: flashSays(46671), mempool: { text: '46600' }, kraken: { text: '46700' } };

  /* ---- 1: a Forge phone gets Flash's price ------------------------------------------------------------------------- */
  {
    const t = await phone(FORGE, { flash: Object.assign(flashSays(46671), { delay: 60 }), mempool: { text: '46600', delay: 60 }, kraken: { text: '46700', delay: 60 } });
    ok(t.W.priceSource() === 'flash', '1  Forge’s price comes from Flash', String(t.W.priceSource()));
    const first = await t.W.rate();
    ok(first === 46600, '1  the first answer is the walk’s, when it comes, as before (Flash’s round beside it)', String(first));
    await t.W._flashRun;
    ok(t.W._rate === 46671 && t.W._rateSrc === 'flash', '1  then Flash’s, checked against mempool and Kraken', t.W._rate + ' ' + t.W._rateSrc);
    ok(await t.W.rate() === 46671 && t.W.lastPrice().rate === 46671, '1  every screen’s price and dollar figure reads it (rate, lastPrice)');
    ok(asked(t, 'flash') === 1 && asked(t, 'mempool') === 1 && asked(t, 'kraken') === 1, '1  Flash and its two checks asked once, together');
    ok(t.W.priceWarning() === '', '1  no warning');
    const kept = JSON.parse(t.w.localStorage.getItem('foxy.price.last'));
    ok(kept.rate === 46671 && kept.src === 'flash' && kept.flash && kept.flash.verdict === 'ok', '1  written down with its source, for the next launch', JSON.stringify(kept));
    ok(t.W.agreedRate && await t.W.agreedRate() === 46671, '1  a payment typed in dollars: Flash’s, one market source within 2%');
    ok(walks(t) === 1, '1  and it did not need the market walk’s agreement', String(walks(t)));
  }

  /* ---- 2: another mint (Minibits): Flash's price too, with the same checks (keeper 2026-12-11) --------------------- */
  {
    const t = await phone(OTHER, { flash: Object.assign(flashSays(46671), { delay: 60 }), mempool: { text: '46600', delay: 60 }, kraken: { text: '46700', delay: 60 } });
    ok(t.W.priceSource() === 'flash', '2  Minibits’s price comes from Flash too', String(t.W.priceSource()));
    ok(await t.W.rate() === 46600, '2  the first answer is the walk’s, as before (Flash’s round beside it)');
    await t.W._flashRun;
    ok(t.W._rate === 46671 && t.W._rateSrc === 'flash', '2  then Flash’s, checked against mempool and Kraken', t.W._rate + ' ' + t.W._rateSrc);
    ok(asked(t, 'flash') === 1 && asked(t, 'mempool') === 1 && asked(t, 'kraken') === 1, '2  Flash and its two checks asked once, together');
    ok(await t.W.rate() === 46671 && t.W.lastPrice().rate === 46671, '2  every screen’s price and dollar figure reads it (rate, lastPrice)');
    const kept = JSON.parse(t.w.localStorage.getItem('foxy.price.last'));
    ok(kept.rate === 46671 && kept.src === 'flash' && kept.flash && kept.flash.verdict === 'ok', '2  written down with its source', JSON.stringify(kept));
    ok(t.W.priceWarning() === '', '2  no warning');
    // a dollar send at Minibits: the last round's Flash figure and one fresh market answer, not the walk's two
    const walksBefore = walks(t), flashBefore = asked(t, 'flash');
    ok(await t.W.agreedRate() === 46671, '2  a dollar payment at Minibits: Flash’s, one market source within 2%');
    ok(walks(t) === walksBefore && asked(t, 'flash') === flashBefore && !t.sent.some(m => m.action === 'price' && m.agree === true),
      '2  with no market walk’s agreement and Flash not asked again', (walks(t) - walksBefore) + ' walks');
    // no mint yet: Flash's as well
    const n = boot({});
    ok(n.W.priceSource() === 'flash', '2  a phone with no mint yet: Flash’s too', String(n.W.priceSource()));
  }

  /* ---- 2b: a mint the table gives the market price: exactly as before (nothing else changes) -------------------- */
  {
    const t = await phone(MARKET, GOOD);
    marketOnly(t);
    ok(t.W.priceSource() === null, '2b a market-price entry: no Flash', String(t.W.priceSource()));
    ok(await t.W.rate() === 46600, '2b the walk’s price');
    await sleep(60);
    ok(t.W._rate === 46600 && asked(t, 'flash') === 0 && asked(t, 'mempool') === 0, '2b and nothing of Flash’s asked or shown', String(t.W._rate));
    const kept = JSON.parse(t.w.localStorage.getItem('foxy.price.last'));
    ok(Object.keys(kept).sort().join() === 'at,rate', '2b the last price written as before: { rate, at }', JSON.stringify(kept));
    ok(await t.W.agreedRate() === 46600 && t.sent.some(m => m.action === 'price' && m.agree === true && !m.source), '2b a dollar payment: the walk’s two sources, as before');
    ok(t.W.priceWarning() === '' && t.W.priceMintName() === '', '2b no warning');
  }

  /* ---- 3: Flash more than 2% from the market: the market's, a warning, a dollar payment waits ----------------------- */
  {
    const t = await phone(FORGE, { flash: flashSays(50000), mempool: { text: '46600' }, kraken: { text: '46700' } });
    await t.W.rate(); await t.W._flashRun;
    ok(t.W._rate === 46600 && t.W._rateSrc === 'market', '3  Flash 7% off: the market’s is shown', t.W._rate + ' ' + t.W._rateSrc);
    ok(t.W.priceWarning() === 'off', '3  with the warning line’s case');
    const paid = await why(t.W.agreedRate());
    ok(/^refused: .*over 2%/.test(paid), '3  a payment typed in dollars waits', paid);
    // the two within 2% of each other: their middle decides, not either one (Flash 1.3% from Kraken, 2.3% from their middle)
    const u = await phone(FORGE, { flash: flashSays(47500), mempool: { text: '46000' }, kraken: { text: '46900' } });
    await u.W.rate(); await u.W._flashRun;
    ok(u.W._rateSrc === 'market' && u.W.priceWarning() === 'off', '3  two that agree: Flash more than 2% from their middle is off, near one of them or not', u.W._rate + ' ' + u.W._rateSrc);
    const u2 = await phone(FORGE, { flash: flashSays(47300), mempool: { text: '46000' }, kraken: { text: '46900' } });
    await u2.W.rate(); await u2.W._flashRun;
    ok(u2.W._rateSrc === 'flash', '3  and within 2% of it: Flash’s', u2.W._rate + ' ' + u2.W._rateSrc);
    // the two far apart: Flash within 2% of either is enough
    const v = await phone(FORGE, { flash: flashSays(46671), mempool: { text: '46600' }, kraken: { text: '52000' } });
    await v.W.rate(); await v.W._flashRun;
    ok(v.W._rateSrc === 'flash' && v.W.priceWarning() === '', '3  two that disagree, Flash near one: Flash’s');
    // the warning words on home (09-melt-paste-switch.js priceWarnWords), in the app's own copy of the source
    const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'build', 'app', '09-melt-paste-switch.js'), 'utf8');
    ok(/name \+ '\\u2019s price is over 2% off, so this is the market price\.'/.test(src) && /W\.priceMintName\(\)/.test(src), '3  home says so in one line, naming the mint as the table does (review L2)');
    ok((t.W.priceMintName && t.W.priceMintName()) === 'Flash', '3  the warning names Flash, not the mint', String(t.W.priceMintName && t.W.priceMintName()));
    ok(/^refused: Flash’s price is over 2%/.test(paid), '3  and the payment’s refusal names Flash', paid);
    // the same at Minibits: off by more than 2%, the market's, the warning naming Flash, a dollar payment waits
    const mb = await phone(OTHER, { flash: flashSays(50000), mempool: { text: '46600' }, kraken: { text: '46700' } });
    await mb.W.rate(); await mb.W._flashRun;
    ok(mb.W._rate === 46600 && mb.W._rateSrc === 'market' && mb.W.priceWarning() === 'off' && mb.W.priceMintName() === 'Flash',
      '3  at Minibits: Flash 7% off, the market’s shown, the warning naming Flash', mb.W._rate + ' ' + mb.W._rateSrc + ' ' + mb.W.priceWarning() + ' ' + mb.W.priceMintName());
    const mbPaid = await why(mb.W.agreedRate());
    ok(/^refused: Flash’s price is over 2%/.test(mbPaid), '3  at Minibits a payment typed in dollars waits', mbPaid);
    const app = require('fs').readFileSync(require('path').join(__dirname, '..', 'build', 'markup.html'), 'utf8');
    ok((app.match(/\{\{ homePriceWarn \}\}/g) || []).length === 2, '3  under the price, closed and open');
  }

  /* ---- 4: the check sources down: Flash's for 10 minutes, then none (as before) ------------------------------------ */
  {
    const t = await phone(FORGE, { flash: flashSays(46671) }, { priceOk: false });
    await t.W.rate().catch(() => {}); await t.W._flashRun;
    ok(t.W._rate === 46671 && t.W._rateSrc === 'flash' && t.W._flash.verdict === 'unchecked', '4  mempool and Kraken down, the walk too: Flash’s, unchecked', t.W._rate + ' ' + (t.W._flash || {}).verdict);
    const at = t.W._rateAt;
    // eleven minutes since its last check (or the first round with none)
    t.W._flash.from = Date.now() - 11 * 60000;
    t.W._flashRoundAt = 0;
    await sleep(5);
    await t.W.rate({ fresh: true }).catch(() => {}); await t.W._flashRun;
    ok(t.W._headline(null) === null, '4  after 10 minutes unchecked: not Flash’s', String(t.W._headline(null)));
    ok(t.W._rateSrc === 'flash' && t.W.guardMarket() === null, '4  the last price keeps its own label, Flash’s, and is no swap guard (review 2, M1)', t.W._rateSrc + ' ' + t.W.guardMarket());
    ok(t.W._rateAt === at, '4  and the last price is not renewed: it ages as any price no source confirms', (t.W._rateAt - at) + ' ms');
    // a walk that answers again (Bitstamp, say), its checks still down: the market's, as before
    t.native.priceOk = true;
    t.W._flashRoundAt = 0;
    ok(await t.W.rate({ fresh: true }) === 46600, '4  with the walk back: the market’s', String(t.W._rate));
    // and with a check within 10 minutes: Flash's stands through an unchecked round
    const u = await phone(FORGE, GOOD);
    await u.W.rate(); await u.W._flashRun;
    u.native.sources = { flash: flashSays(46680) };
    u.W._flashRoundAt = 0;
    await u.W._flashRound();
    ok(u.W._rate === 46680 && u.W._rateSrc === 'flash', '4  a check a minute ago, none now: Flash’s stands', u.W._rate + ' ' + u.W._rateSrc);
  }

  /* ---- 5: Flash's cents a sat, read at their offset ---------------------------------------------------------------- */
  {
    const t = await phone(OTHER, {});
    const R = t.W._onePrice;
    const at = nowS();
    const ans = (base, offset, more) => ({ data: { realtimePrice: Object.assign({ btcSatPrice: { base, offset }, denominatorCurrency: 'USD', timestamp: at }, more || {}) } });
    const a = R.figure(ans(46670968750, 12));
    ok(a && Math.abs(a.usd - 46670.96875) < 1e-6 && a.at === at * 1000, '5  46670968750 at offset 12: 0.0467¢ a sat, $46,670.97 a bitcoin', JSON.stringify(a));
    const b = R.figure(ans(4667097, 8));
    ok(b && Math.abs(b.usd - 46670.97) < 1e-6, '5  the same price at offset 8', JSON.stringify(b));
    ok(R.text('46670.96875 ' + at).usd === 46670.96875, '5  the phone’s "<dollars> <seconds>" read as given');

    /* ---- 6: a hostile Flash answer is refused --------------------------------------------------------------------- */
    const bad = {
      huge: ans(46670968750000, 12), zero: ans(0, 12), negative: ans(-46670968750, 12), 'offset -12': ans(46670968750, -12),
      'offset 40': ans(46670968750, 40), 'base not whole': ans(46670968750.5, 12), 'base a string': ans('46670968750', 12),
      'base true': ans(true, 12), euro: ans(46670968750, 12, { denominatorCurrency: 'EUR' }),
      'stale time': ans(46670968750, 12, { timestamp: at - 11 * 60 }), 'time far ahead': ans(46670968750, 12, { timestamp: at + 3600 }),
      'time a string': ans(46670968750, 12, { timestamp: 'soon' }), errors: Object.assign(ans(46670968750, 12), { errors: [{ message: 'no' }] }),
      'no data': { data: null }, 'not an object': [1, 2, 3], nothing: null,
    };
    const let_ = Object.entries(bad).filter(([, j]) => R.figure(j) !== null).map(([k]) => k);
    ok(!let_.length, '6  Flash’s answer refused when huge, zero, negative, malformed, another currency or stale', let_.join(', ') || 'all refused');
    const texts = ['0 ' + at, '-46671 ' + at, '1e30 ' + at, 'NaN ' + at, 'abc', '', '46671', '46671 ' + (at - 3600), '46671 ' + at + ' 1', '46671 12.5'];
    const letT = texts.filter(x => R.text(x) !== null);
    ok(!letT.length, '6  and the phone’s hand-over held to the same rules', letT.join(' | ') || 'all refused');

    // and through the page: a hostile answer is not used, the market's is
    for (const [name, text] of [['zero', '0 ' + nowS()], ['huge', '1e30 ' + nowS()], ['stale', '46671 ' + (nowS() - 3600)], ['malformed', '{"base":1}']]) {
      const u = await phone(FORGE, { flash: { text }, mempool: { text: '46600' }, kraken: { text: '46700' } });
      await u.W.rate(); await u.W._flashRun;
      ok(u.W._rate === 46600 && u.W._rateSrc === 'market' && !u.W._flash, '6  Flash answering ' + name + ': refused, the market’s shown', u.W._rate + ' ' + u.W._rateSrc);
    }
  }

  /* ---- 7: dollar payments at Forge, never waiting for Flash (review M4) ------------------------------------------- */
  {
    // a round a moment ago: its Flash figure, checked against the first fresh market source that agrees
    const t = await phone(FORGE, GOOD);
    await t.W.rate(); await t.W._flashRun;
    const before = asked(t, 'flash');
    ok(await t.W.agreedRate() === 46671 && asked(t, 'flash') === before, '7  Flash’s from the last round, Flash not asked again');
    // no round in the last minute and a bit: the two-market rule as before, and a round beside it for next time
    const u = await phone(FORGE, GOOD);
    const p = await u.W.agreedRate();
    ok(p === 46600 && u.sent.some(m => m.action === 'price' && m.agree === true), '7  no recent Flash figure: the walk’s two agreeing, as before', String(p));
    await u.W._flashRun;
    ok(u.W._flash && u.W._flash.verdict === 'ok', '7  and a round started beside it, for the next payment');
    // the held figure too old (90 s): as before
    u.W._flash.got = Date.now() - 90000;
    ok(await u.W.agreedRate() === 46600, '7  a figure 90 s old is not used');
    // held figure far from the fresh market: it waits
    const x = await phone(FORGE, { flash: flashSays(50000), mempool: { text: '46600' }, kraken: { text: '46700' } });
    await x.W.rate(); await x.W._flashRun;
    ok(/over 2%/.test(await why(x.W.agreedRate())), '7  further than 2% from both fresh answers: it waits');
    // held figure, neither market source answering: the walk's two must be within 2% of it, else it waits
    const y = await phone(FORGE, GOOD);
    await y.W.rate(); await y.W._flashRun;
    y.native.sources = {};
    ok(await y.W.agreedRate() === 46671, '7  checks quiet: Flash’s, within 2% of the walk’s agreed price');
    y.native.priceOk = false;
    ok(/^refused/.test(await why(y.W.agreedRate())), '7  and nothing agreeing at all: it waits (Flash alone is one source)');
    // markets 10% apart, Flash matches one: Flash and one source (the brief's rule; reviewer's probe D)
    const d = await phone(FORGE, { flash: flashSays(51000), mempool: { text: '46600' }, kraken: { text: '51000' } });
    await d.W.rate(); await d.W._flashRun;
    ok(await d.W.agreedRate() === 51000, '7  two markets apart, Flash with one of them: Flash’s (Flash and one source within 2%)');
  }

  /* ---- 7b: the reviewer's speed table: Flash's price (Forge, Minibits) no slower than the market's alone ---------- */
  {
    const S = (fd, md, kd, mk) => ({ flash: { text: () => '46671 ' + nowS(), delay: fd }, mempool: { text: '46600', delay: md }, kraken: { text: mk || '46700', delay: kd } });
    const rows = [];
    for (const [name, fd, md, kd, wd, mk] of [['Flash 2.5 s', 2500, 900, 1500, 1800], ['Flash 3.3 s', 3300, 900, 1500, 1800], ['Flash 1.5 s', 1500, 900, 1500, 1800],
                                               ['Kraken down', 3300, 900, 99999, 1800], ['markets 5% apart', 3300, 900, 1500, 1800, '49000']]) {
      const got = {};
      for (const mint of [FORGE, OTHER, MARKET]) {
        const src = S(fd, md, kd, mk); if (kd === 99999) delete src.kraken;
        const t = await phone(mint, src, { priceDelay: wd });
        if (mint === MARKET) marketOnly(t);
        const a = Date.now(); await t.W.rate(); const first = Date.now() - a;
        // a minute's home screen: the round has landed before the person types a payment
        if (t.W._flashRun) await t.W._flashRun;
        const b = Date.now(); const r = await t.W.agreedRate().then(v => Math.round(v), () => 'waits'); const pay = Date.now() - b;
        got[mint === FORGE ? 'forge' : mint === OTHER ? 'other' : 'market'] = { first, pay, r };
      }
      rows.push([name, got.forge, got.other, got.market]);
      for (const k of ['forge', 'other']) {
        ok(got[k].pay <= got.market.pay + 150 && got[k].first <= got.market.first + 150, '7b ' + name + ': Flash’s price at ' + (k === 'forge' ? 'Forge' : 'Minibits') + ' no slower than the market’s alone',
          'first rate() ' + got[k].first + ' vs ' + got.market.first + ' ms; dollar payment ' + got[k].pay + ' ms (' + got[k].r + ') vs ' + got.market.pay + ' ms (' + got.market.r + ')');
      }
    }
    console.log('       speed (ms)            Forge first / pay   Minibits first / pay   market alone first / pay');
    for (const [n, f, o, m] of rows) console.log('       ' + n.padEnd(20) + String(f.first).padStart(6) + ' / ' + String(f.pay).padStart(5) + '      ' + String(o.first).padStart(6) + ' / ' + String(o.pay).padStart(5) + '      ' + String(m.first).padStart(6) + ' / ' + String(m.pay).padStart(5));
  }

  /* ---- 7c: the review's attacks (attack.js) ------------------------------------------------------------------------ */
  {
    // M1: off, then the checks go quiet: only an ok round reopens Flash's price
    const a = await phone(FORGE, { flash: flashSays(50000), mempool: { text: '46600' }, kraken: { text: '46700' } });
    await a.W.rate(); await a.W._flashRun;
    a.native.sources = { flash: flashSays(50000) };
    a.W._market.at = Date.now() - 3 * 60000;          // and no young market figure either, so only M1's rule stands between
    a.W._flashRoundAt = 0;
    await a.W._flashRound();
    ok(a.W._rateSrc !== 'flash' && a.W._headline(46600) === 46600 && a.W._flash.from === 0, 'M1 off, then checks down: the market’s stays shown', a.W._rate + ' ' + a.W._rateSrc + ' from=' + a.W._flash.from);
    a.W._flashRoundAt = 0;
    await a.W._flashRound();
    ok(a.W._headline(46600) === 46600, 'M1 and again on the next quiet round');
    a.native.sources = { flash: flashSays(46671), mempool: { text: '46600' }, kraken: { text: '46700' } };
    a.W._flashRoundAt = 0;
    await a.W._flashRound();
    ok(a.W._rate === 46671 && a.W._rateSrc === 'flash', 'M1 an ok round reopens it');
    // M2: checks down from the start, the walk's own figure 46,600, Flash 60,000: off, market shown, warned
    const b = await phone(FORGE, { flash: flashSays(60000) });
    await b.W.rate(); await b.W._flashRun;
    ok(b.W._rate === 46600 && b.W._rateSrc === 'market' && b.W.priceWarning() === 'off', 'M2 the walk’s young figure is a check: Flash 29% off is not shown, and warned', b.W._rate + ' ' + b.W._rateSrc + ' ' + b.W.priceWarning());
    // M2 in flashToShow: an unchecked Flash held, then a young market figure far from it
    const b2 = await phone(FORGE, { flash: flashSays(46671) }, { priceOk: false });
    await b2.W.rate().catch(() => {}); await b2.W._flashRun;
    ok(b2.W._rateSrc === 'flash', 'M2 (unchecked, no market figure: Flash’s, as the brief says)');
    b2.W._market = { n: 52000, at: Date.now() };
    ok(b2.W._headline(52000) === 52000 && b2.W.priceWarning() === 'off', 'M2 a young market figure 11% away: the market’s, warned');
    // M3: the swap guard is the market's young figure, not Flash's (the same operator as the mint)
    const c = await phone(FORGE, { flash: flashSays(47500), mempool: { text: '46600' }, kraken: { text: '46610' } });
    await c.W.rate(); await c.W._flashRun;
    ok(c.W._rate === 47500 && (c.W.guardMarket || (() => c.W._rate))(FORGE) === 46600, 'M3 Flash 47,500 shown, the guard is the market’s 46,600', c.W._rate + ' / ' + (c.W.guardMarket || (() => c.W._rate))(FORGE));
    c.W._market.at = Date.now() - 3 * 60000;
    ok((c.W.guardMarket || (() => c.W._rate))(FORGE) === null, 'M3 no young market figure: no guard figure, so the spread is warned and a conversion waits');
    c.W._market.at = Date.now();
    ok((c.W.guardMarket || (() => c.W._rate))(OTHER) === 46600, 'M3 at Minibits too, the market’s, never Flash’s', String((c.W.guardMarket || (() => c.W._rate))(OTHER)));
    marketOnly(c);
    ok(c.W.guardMarket(MARKET) === 46600, 'L4 a market-price mint while Flash’s is shown: the market’s, never Flash’s', String(c.W.guardMarket(MARKET)));
    // (review 2, L1) the market's shown: its figure up to 10 minutes old is the guard; older, none, and a conversion waits
    const g = await phone(OTHER, {});
    await g.W.rate();
    g.W._market.at = Date.now() - 5 * 60000; g.W._rateAt = g.W._market.at;
    ok(g.W._rateSrc === 'market' && g.W.guardMarket(OTHER) === 46600, 'L1 the market’s shown, its figure 5 minutes old: the guard', g.W._rateSrc + ' ' + g.W.guardMarket(OTHER));
    g.W._market.at = Date.now() - 30 * 60000; g.W._rateAt = g.W._market.at;
    ok(g.W.guardMarket(OTHER) === null && g.W.guardMarket(FORGE) === null, 'L1 30 minutes old: no guard, so a conversion waits', String(g.W.guardMarket(OTHER)));
    // a launch with a week-old market price on disk: no guard until a fresh one
    const wk = boot({ store: { 'foxy.cashu.mint': JSON.stringify(OTHER), 'foxy.price.last': JSON.stringify({ rate: 40000, at: Date.now() - 7 * 86400000 }) } });
    ok(wk.W._rate === 40000 && wk.W.guardMarket() === null, 'L1 a week-old saved price is no guard', wk.W._rate + ' ' + wk.W.guardMarket());
    // (re-review M2) a launch whose saved price is current but no guard asks a fresh price before converting, at any mint
    for (const [mint, label] of [[FORGE, 'Forge'], [OTHER, 'Minibits']]) {
      const at5 = Date.now() - 5 * 60000;
      for (const [how, kept] of [['Flash’s 5 minutes old', { rate: 47000, at: at5, src: 'flash', flash: { usd: 47000, at: at5, got: at5, verdict: 'ok', from: at5 } }],
                                 ['the market’s 20 minutes old', { rate: 47000, at: Date.now() - 20 * 60000, src: 'market' }]]) {
        const lw = boot({ store: { 'foxy.cashu.mint': JSON.stringify(mint), 'foxy.price.last': JSON.stringify(kept) } });
        ok(lw.W.guardMarket() === null && lw.W.convertWantsPrice() === true, 'M2 ' + label + ' launch, ' + how + ': no guard, so the conversion asks a price first',
          lw.W.guardMarket() + ' ' + lw.W.convertWantsPrice());
      }
      const ok5 = boot({ store: { 'foxy.cashu.mint': JSON.stringify(mint), 'foxy.price.last': JSON.stringify({ rate: 47000, at: Date.now() - 5 * 60000, src: 'market' }) } });
      ok(ok5.W.guardMarket() === 47000 && ok5.W.convertWantsPrice() === false, 'M2 ' + label + ' launch, the market’s 5 minutes old: a guard, nothing asked');
    }
    // (third look, L5, probe4) Flash's shown, the walk's figure 1 min 58.5 s old: the guard stands now but not at the quote,
    // so the conversion asks a fresh price first; the same near the market's 10 minutes
    {
      const e = await phone(OTHER, GOOD);
      await e.W.rate(); await e.W._flashRun;
      e.W._market.at = Date.now() - 118500;
      ok(e.W._rateSrc === 'flash' && e.W.guardMarket() === 46600 && e.W.convertWantsPrice() === true, 'L5 Flash’s shown, the guard 1:58 old: a fresh price is asked before the quote',
        e.W._rateSrc + ' ' + e.W.guardMarket() + ' ' + e.W.convertWantsPrice());
      e.W._market.at = Date.now() - 60000;
      ok(e.W.convertWantsPrice() === false, 'L5 the guard a minute old: nothing asked');
      const em = await phone(OTHER, {});
      await em.W.rate();
      em.W._market.at = em.W._rateAt = Date.now() - 9.5 * 60000;
      ok(em.W._rateSrc === 'market' && em.W.guardMarket() === 46600 && em.W.convertWantsPrice() === true, 'L5 the market’s shown, 9.5 minutes old: a fresh price is asked');
      em.W._market.at = em.W._rateAt = Date.now() - 5 * 60000;
      ok(em.W.convertWantsPrice() === false, 'L5 5 minutes old: nothing asked');
    }
    // (re-review R3) a saved record labelled Flash whose Flash part does not read: no guard
    const r3 = boot({ store: { 'foxy.cashu.mint': JSON.stringify(OTHER), 'foxy.price.last': JSON.stringify({ rate: 60000, at: Date.now() - 60000, src: 'flash', flash: { usd: 'x', verdict: 'ok' } }) } });
    ok(r3.W.guardMarket() === null, 'R3 a saved Flash price with an unreadable Flash part is no guard', r3.W._rateSrc + ' ' + r3.W.guardMarket());
    // (review 2, M1) Flash shown, then 11 quiet minutes and a round Flash does not answer: Flash's figure never becomes the guard
    for (const [mint, label] of [[FORGE, 'Forge'], [OTHER, 'Minibits']]) {
      for (const [how, src, more] of [['unchecked 60,000', { flash: flashSays(60000) }, { priceOk: false }],
                                      ['checked 47,500', { flash: flashSays(47500), mempool: { text: '46600' }, kraken: { text: '46610' } }, {}]]) {
        const q = await phone(mint, src, more);
        await q.W.rate().catch(() => {}); await q.W._flashRun;
        const fig = q.W._flash && q.W._flash.usd;
        const shown = q.W._rateSrc === 'flash' && q.W._rate === fig;
        q.W._flash.got -= 11 * 60000; q.W._flash.from -= 11 * 60000;
        if (q.W._market) q.W._market.at -= 11 * 60000;
        q.W._rateAt -= 11 * 60000;
        q.native.sources = {}; q.native.priceOk = false; q.W._flashRoundAt = 0;
        await q.W._flashRound();
        const gm = q.W.guardMarket(mint);
        ok(shown && gm !== fig && !(q.W._rate === fig && q.W._rateSrc === 'market'),
          'M1 ' + label + ', Flash ' + how + ' shown, then 11 quiet minutes: Flash’s figure is never the guard, nor labelled the market’s',
          'rate ' + q.W._rate + ' ' + q.W._rateSrc + ', guard ' + gm);
      }
    }
    const tb = require('fs').readFileSync(require('path').join(__dirname, '..', 'build', 'wallet', '16b-two-balances.js'), 'utf8');
    ok(/var market = \/\*\* @type \{number\} \*\/ \(FoxyWallet\.guardMarket \? FoxyWallet\.guardMarket\(at\)/.test(tb), 'M3 the swap quote’s market is guardMarket(at); spreadWarn holds with none (!(market > 0))');
    // L1: the first round waits for the balance
    const l = await phone(FORGE, GOOD, { shut: true });
    await l.W.rate(); await sleep(30);
    ok(asked(l, 'flash') === 0, 'L1 at launch, Flash is not asked beside the first mint requests');
    if (l.W.flashAfterBalance) l.W.flashAfterBalance(); else l.W._flashRoundAt = 0;
    await (l.W._flashRun || l.W._flashRound());
    ok(asked(l, 'flash') === 1 && l.W._rate === 46671, 'L1 once the balance is in, Flash’s round goes');
    const app = require('fs').readFileSync(require('path').join(__dirname, '..', 'build', 'app', '09-melt-paste-switch.js'), 'utf8');
    ok(/W\.rate\(\)\.catch\(e => e\)\]\)\.then\(\(\[sats, rate\]\) => \{[\s\S]{0,200}W\.flashAfterBalance\(\)/.test(app), 'L1 the app opens it when refreshBalance has the balance');
    // L3: the phone's hand-over read as plain decimals only
    const R = l.W._onePrice;
    const bad = ['1e5 ' + nowS(), '0x1D4C0 ' + nowS(), 'Infinity ' + nowS(), '46671 1e9', '+46671 ' + nowS(), '46671 ' + nowS() + '.0', '46671. ' + nowS()];
    const let_ = bad.filter(x => R.text(x) !== null);
    ok(!let_.length, 'L3 hex, exponents, signs, Infinity and a decimal time refused', let_.join(' | ') || 'all refused');
    ok(R.text('46670.96875 ' + nowS()) && R.text('47000.0 ' + nowS()), 'L3 and the phone’s own Double text read');
  }

  /* ---- 8: nothing new waited for: the price shown resolves when the walk does -------------------------------------- */
  {
    const t = await phone(FORGE, { flash: Object.assign(flashSays(46671), { delay: 3000 }), mempool: { text: '46600', delay: 3000 }, kraken: { text: '46700', delay: 3000 } }, { priceDelay: 20 });
    const began = Date.now();
    const p = await t.W.rate();
    const ms = Date.now() - began;
    ok(p === 46600 && ms < 400, '8  the walk at 20 ms, Flash’s round at 3 s: the price is in at the walk’s time', ms + ' ms');
    const o = await phone(OTHER, {}, { priceDelay: 20 });
    const b2 = Date.now();
    await o.W.rate();
    console.log('       (measured: Forge ' + ms + ' ms, Minibits ' + (Date.now() - b2) + ' ms, the same walk)');
    // a launch's first paint: the last price written down, Flash's included
    const kept = { rate: 46671, at: Date.now() - 30000, src: 'flash', flash: { usd: 46671, at: Date.now() - 31000, got: Date.now() - 30000, verdict: 'ok', from: Date.now() - 30000 } };
    const l = boot({ store: { 'foxy.cashu.mint': JSON.stringify(FORGE), 'foxy.price.last': JSON.stringify(kept) } });
    ok(l.W.lastPrice().rate === 46671 && l.W._rateSrc === 'flash' && l.W._flash && l.W._flash.verdict === 'ok', '8  a launch draws the last price at once, Flash’s, before any route');
    // switching to Minibits: Flash's still, the one price, from the minute's cache
    l.native.walkPrice = 46600;
    await l.set({ tor: 'up', everUp: true, progress: 100 });
    l.w.localStorage.setItem('foxy.cashu.mint', JSON.stringify(OTHER));
    ok(l.W.priceSource() === 'flash', '8  (the phone now at Minibits: Flash’s too)');
    ok(await l.W.rate() === 46671, '8  at Minibits the same price, Flash’s, served from the minute’s cache', String(l.W._rate));
    // a mint the table gives the market price: Flash's is not served there
    l.w.localStorage.setItem('foxy.cashu.mint', JSON.stringify(MARKET));
    marketOnly(l);
    ok(await l.W.rate() === 46600, '8  at a market-price mint Flash’s held price is not served from the minute’s cache', String(l.W._rate));
  }

  // 9  (audit 2026-12-11 M9) the round's two checks disagree: one lying source never sets the figure a swap rate is judged by
  {
    const t = await phone(FORGE, { flash: { text: () => '46600 ' + nowS() }, mempool: { text: '60000' }, kraken: { text: '46600' } });
    t.W._market = null;
    await t.W._flashRound({ fresh: true });
    const g = t.W.guardMarket();
    ok(!(t.W._market && t.W._market.n === 60000) && g !== 60000, '9  only mempool lies (60,000; Kraken and Flash 46,600): the round keeps no market figure, the swap guard is not 60,000',
      JSON.stringify({ market: t.W._market, guard: g }));
    await t.W._rateFetch(true);
    ok(t.W._market && t.W._market.n === 46600 && t.W.guardMarket() === 46600, '9  the walk\'s own two-agreeing figure decides it after', JSON.stringify({ market: t.W._market, guard: t.W.guardMarket() }));
    // the two agreeing: kept as before
    const a = await phone(FORGE, { flash: { text: () => '46600 ' + nowS() }, mempool: { text: '46500' }, kraken: { text: '46700' } });
    a.W._market = null;
    await a.W._flashRound({ fresh: true });
    ok(a.W._market && a.W._market.n === 46600, '9  two checks that agree still set it, their mean', JSON.stringify(a.W._market));
  }

  console.log(failed ? '\n' + failed + ' FAILED' : '\nall one-price checks pass');
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
