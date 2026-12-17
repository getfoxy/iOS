# Diagnostics (formerly beta reports)

Shown as **Diagnostics** in the app on every build since the keeper's decision of 2026-12-12; internal code identifiers
were renamed to `Diagnostics` in Build 35, while the persisted directory/keys (`foxy-beta`, `foxy.beta.told`), wire
format (`betaStep`, `betaReports`, `foxy-beta-1:`), and collector endpoints keep their original names so existing
installs keep their `SHARE DIAGNOSTICS` choice across upgrades. Foxy sends home how long its own steps take and whether they worked, so slow and
broken steps can be found without asking anyone. This file is what the app sends and the exact request a collector
must accept. The collector is built and running: the app's address for it (`Diagnostics.destination` in
`Foxy/Debug/Diagnostics.swift`) is set from build 28. A build with it empty sends nothing.

## The rules the app keeps

- **Every build (the keeper, 2026-12-12).** A TestFlight or Xcode install (its receipt is `sandboxReceipt`) and an App
  Store install (`receipt`) keep and send the same diagnostics by the same rules: on after the same one-time notice, one
  tap off, the same screen of what is waiting (`Diagnostics.keepsReports`, true on every build). Every build says
  Diagnostics (SHARE DIAGNOSTICS, DIAGNOSTICS, DELETE DIAGNOSTICS?, the notice's own paragraph). The receipt now
  decides only REPORT A PROBLEM's own gate (ProblemReports.maySend). Outside audit #2's OPEN-H11 (an App Review sandbox
  install counted as beta) no longer matters: every install sends the same.
- **A try is planned only where it could send (outside audit #2, NEW-H1).** A return to Foxy or Tor's route opening
  plans the front's try only when it may try and has something to send (`Diagnostics.frontTryWanted`, asked on the
  reports' own queue); a try that is skipped or sends nothing takes its own plan away. So a reply's lookup is held back
  only around a batch that really goes.
- **Told first.** On every build, the screen the first launch opens on (`showWarning`, `Web/foxy-tor-gate.js`) says
  what is sent (the keeper's words of 2026-12-12, after Build 33's of 2026-12-09: "To help us fix problems, Foxy sends us
  diagnostics: how long things take, what failed and which screens were used; never
  amounts, balance, addresses, contacts or words; over Tor, with nothing that identifies the person; how to turn it off).
  Its PROCEED tells the phone the notice was seen (`betaReports` `seen`, `Diagnostics.markSeen`); before that nothing
  is kept and nothing is sent. The phone tells the page at load whether this build keeps reports, whether the notice was
  seen (`window.__foxyLaunch`: `beta`, `betaSeen`), and a
  phone that passed the screen on an earlier build without the notice is shown it once more. The page writes down that
  the notice was told only once the phone has answered that it is seen: a `seen` lost on the way leaves it due, and it
  is shown again at the next launch. The phone's `__foxyLaunch` is fixed and frozen, so no later script can change
  what it says. The switch works from the first launch on; turning it on or off also counts as seen.
  (Build 33, review M3) The phone keeps which notice was seen (`seenVersion`, `Diagnostics.noticeVersion`, 33). A phone that
  saw an older notice (Build 32's shorter words) counts as not seen: the opening screen shows the new words once, and until
  its PROCEED nothing new is kept and nothing is sent, the steps already waiting included. The page writes down which
  notice was told (`foxy.beta.told` = `notice-33`); an older build's value is not this one.
- **One switch.** MENU, SETTINGS, SHARE DIAGNOSTICS. It reads on only while the phone holds the notice as seen and
  the switch on, since before that nothing is kept or sent. Off deletes everything waiting and the week's tag at once.
  DIAGNOSTICS shows what is waiting, word for word, with DELETE. (TEST LOGS, the log beside it, is TECHNICAL LOGS.)
- **A fixed list.** Every field and every value is on the lists below or is a number the app rounds or bands. One
  field or value off the lists drops the whole step. There is no free text anywhere: no amount, mint address, key,
  token, invoice, card id, name, address or error message can be carried.
- **Kept small.** In its own file (`Application Support/foxy-beta/queue.jsonl`, not backed up), never the wallet's store,
  at most 2,000 steps (Build 33; it was 500); past that the oldest go, down to 1,900 at once. Each step is one line added to
  the file, so a burst of steps costs a line each (about 0.1 ms on a Mac), never the whole queue written again; a line cut
  short by a kill is let go when the file is read. An earlier build's `queue.json` is read once and kept as lines.
- **Sent late, over Tor only.** A step waits a random 1 to 6 hours past the hour it happened in. A batch goes through
  Tor's own port to an onion address (`OnionPost`), on a circuit of its own, never the open connection, even when the
  person chose to continue without Tor. When it goes is below.

## When a batch goes (Build 32, the keeper's decision of 2026-12-04)

Testers open Foxy for a minute or two, maybe once a week. A batch used to go only twenty seconds into a visit and at most
once an hour, and a failed try held the next one for an hour, so reports sat on the phones unsent. Now:

- **Soon after opening.** Twenty seconds after Foxy comes to the front or Tor's route opens (`afterWake`), with Foxy
  still in front. Not while money is out over Tor (a swap, melt, mint or payment delivery: `TorService.moneyOut`) or the
  card sheet is up: a busy moment moves the try on twenty seconds, six times at most. Launch work is long done by then.
- **As Foxy is put away.** Only when a batch would go: Foxy asks iOS for background time (a background task). Tor is
  already kept on the network after every put-away for as long as iOS allows (`Route.holding`, 24 to 26 seconds), and the
  batch goes inside that: one try, given up after 23 seconds, or what iOS has left less Tor's own six-second reserve,
  whichever is less (`backgroundGiveUp`). The batch is not counted as a request out, so the put-away drops the seed and
  shuts the door as it always did. The task ends exactly once on every path: the answer, the give-up clock, and iOS
  calling time (`DiagnosticsPutAway`, each way tested). A batch from the front still out is waited on, not sent twice.
- **Made ahead.** Twelve seconds before the front's try (`prepareAhead`), on the reports' own queue, the batch is built,
  padded and given its proof of work (`prepare`), so the put-away's try is only a connection and a post. A step kept later
  never changes it: every step waits at least to the next hour, so the steps due change only as an hour turns, never as
  steps are kept. As it goes, the prepared batch is checked (every step it carries still waiting, this week's tag) and
  made again if not; steps that came due after it was made go in the next batch. With none made (Foxy put away in a
  visit's first seconds), it is made then, on the reports' queue, off the main thread (tens of milliseconds).
- **A failure starts no wait.** A try that did not get through only stops more tries in the same stretch (this time in
  front, or this put-away); the next opening or put-away tries again. A try that ends in a later stretch (a put-away's
  try answered after Foxy is back) holds nothing. How each end is read:
  - *Never reached* (no Tor, the onion not found, out of time before it went): counts for nothing; the batch is kept
    whole and sent as it is next time.
  - *Went, no answer* (cut, or no whole answer in time): the collector may hold it. It counts for the five minutes and the
    clock hour, and is sent again **as it is, the same number and body**, kept in its own file (`batch.json`) across a
    launch; so is a batch that was out when the app was ended, and so on across a week's turn. The collector refuses a
    number it already holds, so a repeat can never be kept twice. Its answer to that repeat is a bare 400, the same as for
    every refusal (FoxyBeta `lib/http.js`), so only an exact 400 can mean "already kept" (a 408, 413 or 5xx is the
    server's own, and never does). The first 400 is not trusted: the batch is kept and sent once more after the next clock
    hour, when the collector's hourly refusals (a tag's two, busy) have reset; a second 400 is read as "already kept", and
    its steps go. Steps are lost only where the first never arrived and two refusals of another kind came an hour apart.
  - *Refused* (any answer but 200 to 204, to a batch the collector cannot hold yet): it was not kept. Nothing is lost: the same batch is tried
    again once the next clock hour has begun (the collector's caps are by its own clock hour: a tag's two an hour, its
    busy limits; a phone clock a minute off or a batch started at xx:59 can meet them).
- **At most one batch in five minutes** (`spacing`), counted from the last one that went, so switching in and out of
  Foxy does not send again and again; and at most two taken (or perhaps taken: no answer) in one clock hour
  (`perClockHour`), since the collector keeps at most two a weekly tag in a clock hour (FoxyBeta `TAG_PER_HOUR`).
- **Nothing new about time.** The batch carries what it did before: each step's hour, nothing finer. A batch sent as Foxy
  is put away arrives as the person stops using Foxy; the collector keeps only the week it arrived in (below).

## The request

```
POST /r HTTP/1.1
Host: <56 characters>.onion
Content-Type: application/json
Content-Length: 4096 | 16384 | 65536
Connection: close

<body>
```

No other headers: no cookies, no user agent, nothing that names the phone. The address is `http://<v3 onion>/r` on
port 80 and nothing else (`Diagnostics.destinationURL`).

The body is one JSON object, keys sorted, exactly 4,096, 16,384 or (Build 33) 65,536 bytes, the smallest it fits in (padded
with `pad`):

```json
{"batch":"9f2c4e1a7b3d5f60","build":"27","events":[{"code":"http.200","counts":{"pieces":"13-24"},"hour":"2026-11-14T16:00Z","mint":"minibits","ms":5600,"net":"wifi","outcome":"ok","step":"mint.swap"}],"ios":"26","pad":"000…","phone":"iPhone17,1","platform":"ios","pow":"40211","tag":"0b7e5d2c9a314f86","v":1}
```

| key | value |
|---|---|
| `v` | `1` |
| `batch` | 16 lowercase hex characters, random, new for every batch |
| `tag` | 16 lowercase hex characters, random, new every week (weeks since 1970, UTC); never derived from the phone |
| `build` | the build number, 1 to 6 digits, or `other` |
| `ios` | iOS's major version, 1 or 2 digits, or `other` |
| `phone` | the model identifier, `^(iPhone|iPad|iPod)[0-9]{1,2},[0-9]{1,2}$`, or `simulator`, or `other` |
| `platform` | (Build 36, keeper D5) `"ios"` or `"android"`, or `other` if off-list |
| `pow` | a decimal number: SHA-256 of `foxy-beta-1:<batch>:<pow>` (UTF-8) starts with 16 zero bits |
| `events` | 1 to 400 steps (Build 33; 100 before), each as below |
| `pad` | only `0` characters, as many as make the body exactly 4,096, 16,384 or 65,536 bytes |

Each step holds `step`, `ms`, `outcome`, `hour` and `net`, and may hold `code`, `counts`, `mint`, `card` and `saved`, and
(Build 33) `screen`, `path`, `answer`, `heat`, `gen`, `low` and `since`. Nothing else. (Builds 33 to 34-r1 could add `tester`,
`pair` and `minute`; the app sends them no more since the keeper's decision of 2026-12-12, and the collector still takes them
from older builds, unchanged.)

| key | value |
|---|---|
| `step` | one of the steps below |
| `ms` | a whole number, 0 to 3,600,000, rounded to two significant figures at and above 100 (a long step past ten seconds: its band's floor, below) |
| `outcome` | one of the outcomes below |
| `hour` | `YYYY-MM-DDTHH:00Z`, the UTC hour it happened in; (Build 33) with `since`, the hour its session began (below) |
| `net` | one of the networks below |
| `code` | one of the codes below |
| `counts` | an object of the counts below, each a band: `pieces` is `0`, `1-4`, `5-12`, `13-24` or `25+`; `writes` is `0`, `1`, `2`, `3`, `4-6`, `7-9`, `10-14` or `15+`; the rest (`days` among them) are `0`, `1`, `2`, `3`, `4-6` or `7+` |
| `mint` | one of the mints below |
| `card` | one of the card software values below |
| `saved` | `mint.race` only: the time racing saved, a band: `0`, `1-499`, `500-1999`, `2000-4999` or `5000+` (ms) |
| `screen` | (Build 33) `screen.view` only: one of the screens below |
| `path`, `answer` | (Build 33) `help.find` only: one of the paths and one of the answers below |
| `heat` | (Build 33) the phone's heat (iOS's thermal state) as the step was kept: one of the heats below |
| `gen` | (Build 33) on `cellular` only: the best generation of the phone's lines, one of the generations below; never the carrier |
| `low` | (Build 33) `on` where low data mode is on; absent otherwise |
| `since` | (Build 33) whole seconds from the session's start (the launch, or Foxy coming back to the front) to the step being kept, 0 to 86,400; with it, `hour` is the hour the session began. At 86,400 (a session of a day or more), the step's own hour |
| `tester` | (older builds only, never sent since 2026-12-12) the tester's code: `T`, four characters and a check character from `23456789ABCDEFGHJKLMNPQRSTUVWXYZ` (Luhn mod 32 over the five before it), only where the tester typed one in SETTINGS in the last 7 days |
| `pair` | (older builds only, never sent since 2026-12-12) a pairing code: `P`, four characters and a check character, the same way; made by one phone and typed on the other |
| `minute` | (older builds only, never sent since 2026-12-12) `YYYY-MM-DDTHH:MMZ`, the UTC minute the step happened in, only with `tester`: at or after `hour`, and before `hour` + 1 h + `since` |

Steps: `app.launch.home`, `app.page.reload`, `tor.bootstrap`, `tor.return`, `mint.info`, `mint.keys`,
`mint.keysets`, `mint.swap`, `mint.checkstate`, `mint.restore`, `mint.quote.mint`, `mint.mint`, `mint.quote.melt`,
`mint.melt`, `mint.other`, `clock.header`, `price.fetch`, `card.setup`, `card.load.write`, `card.pay.sign`,
`card.read`, `tap.ble.deliver`, `pay.tap`, `receive.ln`, `card.pay`, `card.pickup`, `deliver.id`, `deliver.qr`,
`mint.race`, `store.write`, `screen.view`, `pay.offline`, `restore.scan`, `help.find`, `help.report`, `pin.wrong`,
`notify.check`

Outcomes: `ok`, `refused`, `failed`, `cut`

Codes: `http.200`, `http.201`, `http.204`, `http.400`, `http.401`, `http.403`, `http.404`, `http.408`, `http.409`,
`http.413`, `http.422`, `http.429`, `http.500`, `http.502`, `http.503`, `http.504`, `http.other`, `sw.9000`,
`sw.6300`, `sw.6700`, `sw.6982`, `sw.6983`, `sw.6984`, `sw.6985`, `sw.6986`, `sw.6A80`, `sw.6A82`, `sw.6A84`,
`sw.6A86`, `sw.6A88`, `sw.6D00`, `sw.6E00`, `sw.6F00`, `sw.other`, `timeout`, `cancelled`, `no_stream`,
`connection_lost`, `offline`, `no_connection`, `no_such_host`, `tls`, `bad_answer`, `too_large`, `no_route`,
`put_away`, `nfc.session_ended`, `nfc.lost`, `nfc.refused`, `ble.none`, `ble.lost`, `via.direct`, `via.bridge`,
`via.orbot`, `race.first`, `race.twin`, `race.second`, `nav.back`, `nav.on`, `offline.locked`, `offline.trusted`,
`restore.all`, `restore.part`, `restore.none`, `recovered`, `new.found`, `new.none`, `new.peek.found`,
`new.peek.none`, `new.collected.prepared`, `new.prefetch.wraps`, `new.prefetch.quotes`, `other`

Mints: `forge`, `minibits`, `macadamia`, `other`

Cards: `3.3`, `3.2`, `3.1`, `3.0`, `2.3`, `2.2`, `2.1`, `2.0`, `1.x`, `other`

Networks: `wifi`, `cellular`, `wired`, `other`, `none`, `unknown`

Counts: `pieces`, `outputs`, `inputs`, `retries`, `tries`, `taps`, `checks`, `sheets`, `relays`, `writes`, `nudges`,
`days`, `collected`, `wraps`, `quotes`

Screens: `home`, `amount`, `currency`, `confirm`, `paid`, `history`, `txDetail`, `contacts`, `change`, `walletPick`, `payFrom`,
`sendHow`, `sendType`, `sendScan`, `sendConfirm`, `sendDone`, `sendFail`, `feeTooLow`, `tokenOut`, `reqOffer`, `depConfirm`,
`trConfirm`, `ocConfirm`, `priceConfirm`, `crossConfirm`, `cidConfirm`, `qrpConfirm`, `swap`, `swapConfirm`, `swapDone`,
`switchMint`, `newMint`, `holdChoice`, `importSeed`, `rsConfirm`, `fieldLog`, `bankAsk`, `bkStart`, `spAmount`, `spWays`,
`spShares`, `spPayer`, `spAssign`, `spWaiting`, `spAllPaid`, `tillTips`, `flashcard`, `fcWelcome`, `fcName`, `fcLimits`,
`fcLimitConfirm`, `fcMoveConfirm`, `fcOuConfirm`, `fcXlConfirm`, `fcXmConfirm`, `fcRestore`, `fcSpeed`, `1a`, `1b`, `1d`, `1e`,
`1f`, `findLost`, `proofPay`, `reportProblem`, `betaCode`, `saConfirm`, `saExact`, `saDone`, `other`

Paths: `history`, `sent.ln`, `sent.ecash`, `sent.onchain`, `sent.unknown`, `receive.ln`, `receive.ecash`, `receive.onchain`,
`receive.unknown`, `low`

Answers: `settled`, `fixed`, `fixable`, `waiting`, `spent_elsewhere`, `explained`, `report`, `left`

Heat: `nominal`, `fair`, `serious`, `critical`

Generations: `2g`, `3g`, `4g`, `5g`, `unknown`

`tests/diagnostics-reports.js` fails when these lists and the app's differ.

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
  includes the payer's time to pay.** Said once a quote, at the end: `ok` whenever a claim took the money, `failed` only
  where the watch gave up (bad signatures, or its last try, left to the next sweep). A claim whose answer was lost and
  whose money was brought back from its counters (the watch's own check or the sweep beside it) says `ok` with the code
  `recovered`; whichever path says first, the other says nothing.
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
while the phone says diagnostics are on.

### Build 33: field testers (the keeper, 2026-12-09)

Every TestFlight user is a field tester (and, since 2026-12-12, every App Store user sends the same diagnostics). Added:

- `screen.view`: a screen left, by its name only (the app's own name for it, from the fixed list; any other is `other`), the time it
  was up, and `nav.back` where it was left by turning back (the screen under it on the stack came back) or `nav.on` otherwise. Never
  anything the screen showed. Said as each screen is left (build/app/19-update-keypad-balance.js `diagScreenLeft`).
- `pay.offline`: a payment this phone took with no route (or with its mint not answering), from taken to cleared at the mint (`ok`), or
  found spent by someone else first (`failed`); `offline.locked` (locked to this phone) or `offline.trusted` (taken on trust). Past an
  hour it goes as the hour, with `days`, the whole days it waited. A long step (its time in bands past ten seconds).
- `restore.scan`: a restore's look for money with the words, from its start to the last mint's answer: `restore.all` (every mint asked
  answered whole), `restore.part` (a mint, or one of its keysets, did not), `restore.none`. Never how much came back, nor which mints.
- `help.find`: FIND LOST MONEY's outcome per case, `path` and `answer` from their lists (`FoxyWallet.diagFindLost(path, answer,
  began)`, called by those screens), `cut` where the person left before an answer. A long step.
- `help.report`: REPORT A PROBLEM sent (`ok`), not sent (`failed`, with a code where one is known), or given up (`cut`)
  (`FoxyWallet.diagReportProblem(outcome, began, code)`). Nothing of the report.
- `notify.check` (Build 34): one SOMETHING NEW background run (Foxy/Notify/SomethingNewWake.swift), from waking to done: `ms` its
  whole time, `outcome` `ok` or `cut` (the time limit, or no Tor), `code` what it came to (`new.found`, `new.none`;
  `new.peek.found` or `new.peek.none` where only the Ecash ID's inbox could be looked at), and `checks`, how many questions it asked.
  (Build 34, wake-collect) A run that collected an invoice made ready with it says `new.collected.prepared`, with `collected`
  (how many); else one that kept wraps for the open `new.prefetch.wraps` (`wraps`), else one that saw invoices or deposits paid
  `new.prefetch.quotes` (`quotes`). Counts only, banded; nothing names a quote, a wrap or an amount.
  Never a mint, an amount or what was found. The Tor start of the run is a `tor.return` step beside it.
- `pin.wrong`: wrong app PINs in a row, as `tries`, said once the run ends: `ok` when the PIN then opened Foxy, `refused` when the wait
  for too many began. A right PIN first time says nothing. Never a digit.
- On every step, from the phone: `heat`, `gen` (cellular only), `low`, and `since`, the seconds since the session began. `since` puts
  one session's steps in order and tells how far apart they were; it says nothing finer of the clock than the hour. (Review M1) A step
  with `since` says the hour its SESSION began, the same for all of them: with each step's own hour, the steps either side of an hour
  line pinned the session's start, and so every step's clock time, to within seconds, with no tester code. A session a day long or
  more keeps `since` at 86,400 and the step's own hour.
- TESTER CODE and PAIR CODE: **removed** (the keeper, 2026-12-12). There are no code rows in SETTINGS, no code screen and no
  MAKE A CODE; the phone never adds `tester`, `pair` or `minute` to a step. At this build's first launch it deletes any code an
  earlier build kept (`state.json`), rewrites waiting steps without them (`queue.jsonl`) and drops a batch made with them
  (`batch.json`), whose steps go again in a new batch. The page's old asks (`tester`, `pair`, `pairMake`) only read.
- No amount band, while the beta is small (the keeper's decision).
- Many steps at once: kept a line each, 2,000 at most, and sent up to 400 a batch in a block of up to 64 KB, two batches a clock hour.
  (Review L1) The queue's file is read on the reports' own queue just after launch (`warm`), never on the main thread: a full queue
  took 14 to 18 ms to read on a Mac.

### Times of the long steps (decided by the keeper, 2026-12-04)

Every time is rounded to two figures (`DiagnosticsSchema.roundMs`). For the long steps (`pay.tap`, `receive.ln`, `card.pay`,
`card.pickup`, `deliver.id`, `deliver.qr`) two figures is a narrow window: `receive.ln` 34,000 ms is 33.5 to 34.5 s, and the
mint sees when that quote was made and when it was minted. Someone holding both the mint's records and the collector's
could match the one quote, and through the week's tag tie its amount to that phone's other steps that week.

The keeper's decision (2026-12-04, option A): past ten seconds, a long step goes as the floor of a doubling band (10, 20,
40, 80, 160, 320 and 640 s, then 1,300 and 2,600 s, and the hour): `receive.ln` 34,000 ms goes as 20,000. Under ten seconds
a long step stays as fine as any step (4,210 ms goes as 4,200), and every other step is rounded as before
(`longStepsInBands` on, `DiagnosticsSchema.msFor` the one place a time is made coarse). Every floor is a two-figure number, so
the collector takes it unchanged: true doubling would give 1,280 and 2,560 s, three figures the collector refuses (its
`ms` must equal its own two-figure rounding, FoxyBeta `lib/schema.js`), so those two floors are 1,300 and 2,600 s.

### Known, left as they are


- Each step kept rewrites the queue's own small file on the reports' queue; nothing waits on it, but it shares the disk
  with the wallet's store writes that `store.write` times.
- A step measured just before DELETE can be kept just after it (switching off is not affected).

### Before a build with new steps goes to testers

The collector refuses a whole batch with any step, code, count, card or field it does not know, and a phone keeps only
its newest 500 steps while it waits. So the collector that knows them is deployed first: for Build 32, FoxyBeta
`beta-measure` (c8226a7 or later), before Build 32 is uploaded to TestFlight; for Build 33, FoxyBeta `b33-beta`, which also
takes every Build 32 batch; for Build 36 (keeper D5 override), `FoxyBeta lib/schema.js` must accept optional top-level
`platform` (`"ios"` | `"android"` | `"other"`, defaulting to `"ios"` for older iOS builds that omit it) before Build 36
ships, and the Mac dashboard `FoxyAdmin` can filter and group reports by `platform` (treating missing `platform` as
`"ios"`). This goes in the release steps of every build that changes `DiagnosticsSchema`.

## The App Store privacy label (the keeper, 2026-12-12)

What App Store Connect's App Privacy answers say for diagnostics, now that App Store builds send them:

- **Data type:** Diagnostics (Performance Data, Other Diagnostic Data): how long steps take, whether they worked, which
  screens were used, from the fixed lists above.
- **Not linked to identity.** No account, no device identifier, no IP address (Tor only), a random tag that changes
  every week.
- **Not used for tracking.**
- (For the keeper to confirm in App Store Connect) "which screens were used" may also be read as Usage Data, Product
  Interaction; if it is, it is listed there too, with the same answers (not linked, not tracking).
- **Purpose:** App Functionality (finding slow and broken steps).

The help chat (ASK FOXY) and REPORT A PROBLEM are sent only when the person sends them, and are labelled under their own
entries.
