'use strict';
/* one-price.js — (Build 34) one price for everyone at Forge: Flash's, the price Forge uses.
 *
 *     node tests/one-price.js
 *
 * build/wallet/98b-one-price.js, with the market walk it sits beside (12-reading-and-price.js `rate`, `agreedRate`), in one
 * jsdom page with a fake native side (tests/gate-kit.js): the walk answers `walkPrice`, and each source asked by name
 * (`price` with `source`) answers as `native.sources` says. Forge gets Flash's price; another mint gets the market's exactly
 * as before; Flash more than 2% from the market shows the market's with a warning and a dollar payment waits; the check
 * sources down leave Flash's for 10 minutes and no longer; Flash's cents a sat are read at their offset; a hostile Flash
 * answer is refused; and nothing new is waited for.
 *
 * Runs: 98b-one-price.js MINT_PRICES, ONE_PRICE, mintPriceSource, priceMint, judgeFlash, saneUsd, flashTimeOk, flashFigure,
 * flashChecked, flashText, askPriceSource, flashToShow, settleHeadline, saveFlashState, noteFlash, _flashRound, _agreedOnePrice,
 * offError, priceWarning, _headline, flashBack; 12-reading-and-price.js rate, agreedRate, _keepMarket, _rateFetch; and the home line's
 * homePriceWarn, homePriceWarnShown, homePriceWarnTop (renderHome, 23-render-home-and-amount.js) read from the source. */
const { boot, sleep } = require('./gate-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail != null && detail !== '' ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const FORGE = 'https://forge.flashapp.me';
const OTHER = 'https://mint.minibits.cash';
const nowS = () => Math.floor(Date.now() / 1000);
// Flash's answer as the phone hands it over: "<dollars a bitcoin> <Flash's time, seconds>"
const flashSays = (usd, ageS) => ({ text: () => usd + ' ' + (nowS() - (ageS || 0)) });

async function phone(mint, sources, more) {
  const t = boot({ store: { 'foxy.cashu.mint': JSON.stringify(mint) } });
  t.native.walkPrice = 46600;
  t.native.sources = sources;
  Object.assign(t.native, more || {});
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

  /* ---- 2: another mint: the market price exactly as before --------------------------------------------------------- */
  {
    const t = await phone(OTHER, GOOD);
    ok(t.W.priceSource() === null, '2  Minibits has no entry', String(t.W.priceSource()));
    ok(await t.W.rate() === 46600, '2  the walk’s price');
    await sleep(60);
    ok(t.W._rate === 46600 && asked(t, 'flash') === 0 && asked(t, 'mempool') === 0, '2  and nothing of Flash’s asked or shown', String(t.W._rate));
    const kept = JSON.parse(t.w.localStorage.getItem('foxy.price.last'));
    ok(Object.keys(kept).sort().join() === 'at,rate', '2  the last price written as before: { rate, at }', JSON.stringify(kept));
    ok(await t.W.agreedRate() === 46600 && t.sent.some(m => m.action === 'price' && m.agree === true && !m.source), '2  a dollar payment: the walk’s two sources, as before');
    ok(t.W.priceWarning() === '', '2  no warning');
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
    ok(/priceWarning\(\) === 'off' \? 'Forge\\u2019s price is over 2% off, so this is the market price\.'/.test(src), '3  home says so in one line');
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
    ok(t.W._headline(null) === null && t.W._rateSrc === 'market', '4  after 10 minutes unchecked: not Flash’s', String(t.W._headline(null)));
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

  /* ---- 7: dollar payments at Forge ---------------------------------------------------------------------------------- */
  {
    // Flash down: the walk's two, as before
    const t = await phone(FORGE, { mempool: { text: '46600' }, kraken: { text: '46700' } });
    ok(await t.W.agreedRate() === 46600 && t.sent.some(m => m.action === 'price' && m.agree === true), '7  Flash not answering: the walk’s two agreeing sources, as before');
    // Flash late: mempool and Kraken agree, Flash gets two seconds more, then their middle
    const u = await phone(FORGE, { flash: Object.assign(flashSays(46671), { delay: 6000 }), mempool: { text: '46600' }, kraken: { text: '46700' } });
    let began = Date.now();
    const late = await u.W.agreedRate();
    const lateMs = Date.now() - began;
    ok(late === 46650 && lateMs < 2600, '7  Flash slow: the market’s two after 2 s, no longer', late + ' in ' + lateMs + ' ms');
    // Flash with no check: the walk's two must be within 2% of it
    const v = await phone(FORGE, { flash: flashSays(46671) });
    ok(await v.W.agreedRate() === 46671, '7  Flash and the walk’s agreed price within 2%: Flash’s');
    const x = await phone(FORGE, { flash: flashSays(50000) });
    ok(/over 2%/.test(await why(x.W.agreedRate())), '7  further: it waits');
    // Flash and no market source at all: nothing is agreed
    const y = await phone(FORGE, { flash: flashSays(46671) }, { priceOk: false });
    ok(/^refused/.test(await why(y.W.agreedRate())), '7  Flash alone: one source is not two, it waits');
    // timing: Flash and one check is as fast as the slower of the two, never the walk's two
    const z = await phone(FORGE, { flash: Object.assign(flashSays(46671), { delay: 300 }), mempool: { text: '46600', delay: 4000 }, kraken: { text: '46700', delay: 200 } }, { priceDelay: 3000 });
    began = Date.now();
    const fast = await z.W.agreedRate();
    ok(fast === 46671 && Date.now() - began < 900, '7  Flash at 0.3 s and Kraken at 0.2 s: agreed at 0.3 s, mempool not waited for', fast + ' in ' + (Date.now() - began) + ' ms');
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
    // switching to another mint: Flash's is not served there
    l.native.walkPrice = 46600;
    await l.set({ tor: 'up', everUp: true, progress: 100 });
    l.w.localStorage.setItem('foxy.cashu.mint', JSON.stringify(OTHER));
    ok(l.W.priceSource() === null, '8  (the phone now at Minibits)');
    ok(await l.W.rate() === 46600, '8  at another mint Flash’s held price is not served from the minute’s cache', String(l.W._rate));
  }

  console.log(failed ? '\n' + failed + ' FAILED' : '\nall one-price checks pass');
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
