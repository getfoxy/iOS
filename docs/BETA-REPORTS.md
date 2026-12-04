# Beta reports

While Foxy is in testing, a beta build sends home how long its own steps take and whether they worked, so slow and
broken steps can be found without asking anyone. This file is what the app sends and the exact request a collector
must accept. The collector is built and running: the app's address for it (`BetaReports.destination` in
`Foxy/Debug/BetaReports.swift`) is set from build 28. A build with it empty sends nothing.

## The rules the app keeps

- **Beta builds only.** A TestFlight or Xcode install (its receipt is `sandboxReceipt`). An App Store install
  (`receipt`) keeps nothing, deletes anything an earlier beta kept, sends nothing and shows no switch. The receipt's
  name is the only gate: the code also checks a `FOXY_APP_STORE` compilation condition, but no build sets it.
- **Told first.** On a beta build, the screen the first launch opens on (`showWarning`, `Web/foxy-tor-gate.js`) says
  that Foxy sends a little data about what worked and what didn't, and never your money, your keys or who you paid.
  Its PROCEED tells the phone the notice was seen (`betaReports` `seen`, `BetaReports.markSeen`); before that nothing
  is kept and nothing is sent. The phone tells the page at load whether this is a beta build and whether the notice was
  seen (`window.__foxyLaunch`), so an App Store build's screen says nothing about reports and sends no `seen`, and a
  beta that passed the screen on an earlier build without the notice is shown it once more. The page writes down that
  the notice was told only once the phone has answered that it is seen: a `seen` lost on the way leaves it due, and it
  is shown again at the next launch. The phone's `__foxyLaunch` is fixed and frozen, so no later script can change
  what it says. The switch works from the first launch on; turning it on or off also counts as seen.
- **One switch.** MENU, SETTINGS, SHARE BETA REPORTS. It reads on only while the phone holds the notice as seen and
  the switch on, since before that nothing is kept or sent. Off deletes everything waiting and the week's tag at once.
  BETA REPORTS shows what is waiting, word for word, with DELETE.
- **A fixed list.** Every field and every value is on the lists below or is a number the app rounds or bands. One
  field or value off the lists drops the whole step. There is no free text anywhere: no amount, mint address, key,
  token, invoice, card id, name, address or error message can be carried.
- **Kept small.** In its own file (`Application Support/foxy-beta/`, not backed up), never the wallet's store, at most
  500 steps; the oldest go first.
- **Sent late, over Tor only.** A step waits a random 1 to 6 hours past the hour it happened in. A batch goes at most
  once an hour, when Tor is up and Foxy has been in front for twenty seconds (after it comes to the front, or Tor's route
  opens), never as it is put away, through Tor's own port to an onion address (`OnionPost`), on a circuit of its own.
  Never the open connection, even when the person chose to continue without Tor. A batch the collector does not take
  stays for a later try: an hour on where the collector answered no, the next chance where it was never reached (three
  times in a row at most; then the hour again).

## The request

```
POST /r HTTP/1.1
Host: <56 characters>.onion
Content-Type: application/json
Content-Length: 4096 | 16384
Connection: close

<body>
```

No other headers: no cookies, no user agent, nothing that names the phone. The address is `http://<v3 onion>/r` on
port 80 and nothing else (`BetaReports.destinationURL`).

The body is one JSON object, keys sorted, exactly 4,096 or 16,384 bytes (padded with `pad`):

```json
{"batch":"9f2c4e1a7b3d5f60","build":"27","events":[{"code":"http.200","counts":{"pieces":"13-24"},"hour":"2026-11-14T16:00Z","mint":"minibits","ms":5600,"net":"wifi","outcome":"ok","step":"mint.swap"}],"ios":"26","pad":"000…","phone":"iPhone17,1","pow":"40211","tag":"0b7e5d2c9a314f86","v":1}
```

| key | value |
|---|---|
| `v` | `1` |
| `batch` | 16 lowercase hex characters, random, new for every batch |
| `tag` | 16 lowercase hex characters, random, new every week (weeks since 1970, UTC); never derived from the phone |
| `build` | the build number, 1 to 6 digits, or `other` |
| `ios` | iOS's major version, 1 or 2 digits, or `other` |
| `phone` | the model identifier, `^(iPhone|iPad|iPod)[0-9]{1,2},[0-9]{1,2}$`, or `simulator`, or `other` |
| `pow` | a decimal number: SHA-256 of `foxy-beta-1:<batch>:<pow>` (UTF-8) starts with 16 zero bits |
| `events` | 1 to 100 steps, each as below |
| `pad` | only `0` characters, as many as make the body exactly 4,096 or 16,384 bytes |

Each step holds `step`, `ms`, `outcome`, `hour` and `net`, and may hold `code`, `counts`, `mint`, `card` and `saved`. Nothing else.

| key | value |
|---|---|
| `step` | one of the steps below |
| `ms` | a whole number, 0 to 3,600,000, rounded to two significant figures at and above 100 |
| `outcome` | one of the outcomes below |
| `hour` | `YYYY-MM-DDTHH:00Z`, the UTC hour it happened in |
| `net` | one of the networks below |
| `code` | one of the codes below |
| `counts` | an object of the counts below, each a band: `pieces` is `0`, `1-4`, `5-12`, `13-24` or `25+`; `writes` is `0`, `1`, `2`, `3`, `4-6`, `7-9`, `10-14` or `15+`; the rest are `0`, `1`, `2`, `3`, `4-6` or `7+` |
| `mint` | one of the mints below |
| `card` | one of the card software values below |
| `saved` | `mint.race` only: the time racing saved, a band: `0`, `1-499`, `500-1999`, `2000-4999` or `5000+` (ms) |

Steps: `app.launch.home`, `app.page.reload`, `tor.bootstrap`, `tor.return`, `mint.info`, `mint.keys`,
`mint.keysets`, `mint.swap`, `mint.checkstate`, `mint.restore`, `mint.quote.mint`, `mint.mint`, `mint.quote.melt`,
`mint.melt`, `mint.other`, `clock.header`, `price.fetch`, `card.setup`, `card.load.write`, `card.pay.sign`,
`card.read`, `tap.ble.deliver`, `pay.tap`, `receive.ln`, `card.pay`, `card.pickup`, `deliver.id`, `deliver.qr`,
`mint.race`, `store.write`

Outcomes: `ok`, `refused`, `failed`, `cut`

Codes: `http.200`, `http.201`, `http.204`, `http.400`, `http.401`, `http.403`, `http.404`, `http.408`, `http.409`,
`http.413`, `http.422`, `http.429`, `http.500`, `http.502`, `http.503`, `http.504`, `http.other`, `sw.9000`,
`sw.6300`, `sw.6700`, `sw.6982`, `sw.6983`, `sw.6984`, `sw.6985`, `sw.6986`, `sw.6A80`, `sw.6A82`, `sw.6A84`,
`sw.6A86`, `sw.6A88`, `sw.6D00`, `sw.6E00`, `sw.6F00`, `sw.other`, `timeout`, `cancelled`, `no_stream`,
`connection_lost`, `offline`, `no_connection`, `no_such_host`, `tls`, `bad_answer`, `too_large`, `no_route`,
`put_away`, `nfc.session_ended`, `nfc.lost`, `nfc.refused`, `ble.none`, `ble.lost`, `via.direct`, `via.bridge`,
`via.orbot`, `race.first`, `race.twin`, `race.second`, `other`

Mints: `forge`, `minibits`, `macadamia`, `other`

Cards: `3.3`, `3.2`, `3.1`, `3.0`, `2.3`, `2.2`, `2.1`, `2.0`, `1.x`, `other`

Networks: `wifi`, `cellular`, `wired`, `other`, `none`, `unknown`

Counts: `pieces`, `outputs`, `inputs`, `retries`, `tries`, `taps`, `checks`, `sheets`, `relays`, `writes`, `nudges`

`tests/beta-reports.js` fails when these lists and the app's differ.

## What the collector must do

- Answer `204` (or `200`) with an empty body when it keeps a batch; the app then deletes those steps. Any other answer,
  or none, and the app keeps them for a later try.
- Refuse (`400`, nothing kept) a body that is not exactly 4,096 or 16,384 bytes, is not one JSON object, has a key or a
  value not listed here, has a proof of work that does not hold, or names a `batch` it has seen before.
- Keep no address, time of arrival finer than the hour, or anything about the connection. It is an onion service, so it
  sees no IP address.
- Keep reports 90 days; summaries (medians, the slowest 5 percent, failure rates per build) may be kept longer, and
  hide any group smaller than 5.
- Send nothing back that the app acts on: the app reads only the status.

## What the app measures now

- `tor.bootstrap` and `tor.return`: from a Tor set-up's start to its first circuit, with `via.direct`, `via.bridge`
  or `via.orbot`, and `nudges`: how many times Tor's network was switched off and on to get there (0: no nudge needed).
- `mint.*`: every mint request, by what it asks, with its status or failure as a code and the mint as a shipped name or
  `other` (the page's spare circuit being opened is not counted, nor, from Build 32, a request through the same road
  that is no mint's: a block explorer, a Lightning address's or a bank's server, the help chat; those were `mint.other`,
  their long waits counted as a mint's timeouts. A mint's quote socket for instant pay never went this way.)
- `app.launch.home`: from the page's start to the wallet ready; `app.page.reload`, for a load after the run's first
  (the page's process died, the store read again), from the reload asked for to the wallet ready.
- `clock.header`: from the first block-header source asked to a header in hand, or none. `price.fetch`: the price
  asked of the phone to its answer.
- `tap.ble.deliver`: a payment handed to the Bluetooth link to the receiver's word (`timeout` where it said nothing).
- `pay.tap`: the payer's tap, from the phones linked to PAID, or `cut` where it came to nothing. **It includes the
  person's own time**: reading the confirmation and pressing PAY.
- `receive.ln`: a Lightning receive on the receive screen, from its request to the money claimed, with `checks`, the
  times the mint was asked about the quote, and `retries`, the claims that failed before the one that took it. **It
  includes the payer's time to pay.** Said once, at the end: `ok` whenever a claim took the money, `failed` only where
  the watch gave up (bad signatures, or its last try, left to the next sweep).
- `card.pay`: a card payment from its first tap to done (its change tap included), and `card.pickup`: money waiting for
  a card, from the tap that read it to the money on the card; each with `sheets` and `taps`. Both include the person's
  time (the PIN, the second tap). A card paying out of this phone (SEND on the card's screen) ends when the card has
  paid this phone, before this phone pays the invoice it was for. A flow that ends more than ten minutes after it began
  (a pickup set aside with ADD LATER and finished later, say) is not said at all, either way.
- `deliver.id` and `deliver.qr`: a payment to an Ecash ID or a card's printed code, from a relay first taking it to the
  receiver taking it (`ok`) or it coming back (`cut`), with `relays`, how many took it. Past an hour it is said as the
  hour. The receiver's own time is in it (when they open Foxy, when the card is tapped). `relays` counts the relays
  Foxy posts to; where those follow a person's own relay settings, an unusual count could mark that person in a very
  small beta.
- `mint.race`: a request raced on two copies: which answered first (`race.first`, `race.twin`, or `race.second`, the card
  swap's copy sent after a wait), the winner's time, and `saved`: the first copy's answer less the winner's. Where the
  first copy failed, or had not answered 30 seconds on, there is nothing to set against the winner and no `saved` is
  sent: a `race.twin` or `race.second` with no `saved` is a request the race rescued.
- `store.write`: one payment's writes to the native store (a token sent, a Lightning payment, a Lightning receive):
  `writes`, the batches made durable, and the time each waited for its write, summed. Writes in the background in the
  same moments count too.
- `card.setup` (with the mint), and `card.read`, `card.load.write` (with `pieces`) and `card.pay.sign` (with
  `inputs`), each with the card's software family. Cut short and refused set-ups too; the others when they finish.

A step is kept by the phone on the reports' own queue, never on the thread of the step it measured, and the page never
waits for it. Work done only for a report (the store's timing, a race's 30-second wait for the slower copy) is done only
while the phone says beta reports are on.

### Times of the long steps (the keeper decides)

Every time is rounded to two figures (`BetaSchema.roundMs`). For the long steps (`pay.tap`, `receive.ln`, `card.pay`,
`card.pickup`, `deliver.id`, `deliver.qr`) two figures is a narrow window: `receive.ln` 34,000 ms is 33.5 to 34.5 s, and the
mint sees when that quote was made and when it was minted. Someone holding both the mint's records and the collector's
could match the one quote, and through the week's tag tie its amount to that phone's other steps that week. Not done
today. `BetaSchema.msFor` is the one place a step's time is made coarse: `longStepsInBands` sends these steps as the floor
of a log band instead (1, 2, 5, 10, 20, 30 s, 1, 2, 5, 10, 30 min, 1 h). Those are two-figure numbers, so the collector
takes them with no change.

### Known, left as they are

- Each step kept rewrites the queue's own small file on the reports' queue; nothing waits on it, but it shares the disk
  with the wallet's store writes that `store.write` times.
- A step measured just before DELETE can be kept just after it (switching off is not affected).

### Before a build with new steps goes to testers

The collector refuses a whole batch with any step, code, count, card or field it does not know, and a phone keeps only
its newest 500 steps while it waits. So the collector that knows them is deployed first: for Build 32, FoxyBeta
`beta-measure` (c8226a7 or later), before Build 32 is uploaded to TestFlight. This goes in the release steps of every
build that changes `BetaSchema`.
