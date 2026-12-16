# Problem reports (REPORT A PROBLEM)

(Build 34) Reports are made inside ASK FOXY now, the first one smaller (the words, what it is about, the app line), and the
team's signed messages, requests and the sealed answers to them are in `docs/HELP-CHAT.md`.

From Build 33 a person can send us a report when something went wrong: REPORT A PROBLEM on a payment's detail, or at the
end of FIND LOST MONEY. They write a few words if they like and press NEXT; one review screen shows what the report is
about, their words and what was left out, with SEND at the bottom and SEE WHAT IS SENT above it, which shows every byte
that would go. Nothing leaves before SEND. The reports sent are listed under MENU, HELP, MY SUPPORT REPORTS (SENT, NEW
REPLY or REPLIED); each case shows what was sent (its date, the payment's date, direction and amount, and the person's
words, kept on the phone only, beside the case code) and Foxy's reply under it. A reply not yet opened puts a dot on the
menu button and a count on MY SUPPORT REPORTS. This file is what the app sends and the exact request the
collector must accept. The page's side is `build/wallet/08q-problem.js` (its one door to the money journal is
`08q-problem-journal.js`) and `build/app/26x-report-problem.js`; the phone's is `Foxy/Debug/ProblemReports.swift` and
`Foxy/Bridge/FoxyBridge+Problem.swift`; the collector's is FoxyBeta `server/lib/problem.js`.

## The rules the app keeps

- **Only on SEND.** The person's choice, every time. On a TestFlight build, and on an App Store build while
  `ProblemReports.allowOnAppStore` is true (it is now; the keeper's decision is pending, and false makes it beta builds
  only, as beta reports are).
- **What they saw is what goes.** The page builds the report once and shows that text on WHAT'S SENT. SEND sends that
  same text and the page refuses any other (`problemSend`). The phone checks it again (`ProblemReports.check`) before it
  posts it.
- **Made from allowlists.** Every field is made from the lists below, never copied whole from a record. Every string is
  scanned for the shapes of tokens, keys, invoices and payment requests, and checked against this phone's own secrets
  (its pieces' secrets and signatures, its unclaimed quote ids); a string holding one is left out and the report says so
  (`removed`). It is also checked against every private key the page holds (old lock keys, NUT-20 quote keys, on-chain
  claim keys, a till's keys); the seed's keys, the Ecash ID's and Nostr's never reach the page.
- **Free text is held inside `problemBuild`**, whatever screen called it: the person's words and every FIND LOST MONEY
  answer are left out when they hold recovery words (`wordsHeld` in `08q-problem-words.js`, the one detector the help
  chat uses too: NFKC, invisible characters taken out, words run together or in CamelCase read apart, number words and
  "row", "and", "plus" skipped; ten different list words in any sixteen, twelve counting repeats, or eleven in any
  thirteen; also across the words and the answers together), and any 64 hex characters that are not a transaction id or
  payment hash of this phone's own history become `(64 hex characters, not sent)`: they could be a private key. The
  free texts joined and made plain (NFKC; spaces, line breaks, invisible characters, `:`, `-` and `_` out) are searched
  again (`problemKeyHidden`): 64 hex characters broken up that are not this phone's own, or a Nostr secret, extended
  private key or WIF key, and none of the free texts is sent (`pasted.hex` for the hex, `removed` for the others). The
  detector can miss a phrase written in an unusual way; WHAT'S SENT shows every word before SEND. A pasted 64 hex goes as a `txid` only when it is one of
  this phone's own transactions; otherwise as kind `hex` alone, and the report says so (`pasted.hex`). (An on-chain
  lookup is not made: it would send the characters, perhaps a key, to an explorer.)
- **Nothing the collector refuses is shown.** Every string has U+FFFD and control characters made spaces (the words keep
  their line breaks and tabs), and the page's `problemCheck` is the collector's `checkProblem`, rule for rule, with the
  same reasons; both run the same vectors (`tests/fixtures/problem-vectors.json`, the collector's
  `test/fixtures/problem-vectors.json`).
- **Over Tor only**, to the beta collector's onion (`Diagnostics.destination`), path `/p`, on a circuit of its own. No
  Tor, nothing goes, and the app says so.
- **A case code.** `FX-` and six of Crockford's base32 (no I, L, O or U), made on the phone, shown after sending and kept
  on the phone with its date (`foxy.problems`, the newest 50). A proof of work over it (20 zero bits of SHA-256 of
  `foxy-problem-1:<case>:<pow>`, about a million hashes) costs a flood something. It starts when the screen opens
  (`problemPrepare`), so it runs while the person writes.
- **Small.** At most 65,536 bytes. A long journal window is cut, the entries farthest from the payment first, and the
  report says so (`journal.cut`).

## Never sent

The recovery words or anything that can sign or spend; any key; a piece's secret or signature (`C`); a token; an invoice
(only its payment hash); a quote id not yet claimed (only its reference `qh`, the first 16 hex of SHA-256 of
`foxy-quote:<id>`, as the journal writes it); the balance (the journal's `bal` and `rate` are dropped, its snapshots keep
only `off` and `whole`); contacts and names; notes the person typed on a payment; the IP address (Tor).

## The request

```
POST /p HTTP/1.1
Host: <56 characters>.onion
Content-Type: application/json
Content-Length: <1 to 65536>
Connection: close

<body>
```

The body is one JSON object written with its keys sorted at every level and no spaces (the canonical text: the collector
writes it again and refuses a body that differs).

Top fields: `answers app case from journal notes pasted path payment pow rk text v`

| key | value |
|---|---|
| `v` | `1` |
| `case` | `FX-` and six of `0-9 A-H J K M N P-T V-Z` |
| `pow` | a decimal number, 1 to 10 digits: SHA-256 of `foxy-problem-1:<case>:<pow>` starts with 20 zero bits |
| `rk` | the reply key's id: 64 lowercase hex, SHA-256 of `foxy-reply-1:<the case's secret, 64 hex>` ("Replies" below) |
| `from` | `menu`, `payment`, `findlost` or `chat` (ASK FOXY's "Report a problem" chip) |
| `text` | the person's words, at most 600 characters, may be empty |
| `app` | an object of the app fields below, each 1 to 24 of `A-Z a-z 0-9 , . -` |
| `path` | FIND LOST MONEY's steps, at most 12, each `^[a-z0-9][a-z0-9_.:-]{0,59}$` |
| `answers` | at most 12, each key `^[a-z0-9_.-]{1,40}$`, each value a boolean, a number or a string of at most 120 characters |
| `pasted` | null, or an object of the pasted fields below |
| `payment` | null, or an object of the payment fields below |
| `journal` | null, or `{ v, from, to, b, entries }`, each entry an object of the journal fields below |
| `notes` | what was left out, each one of `journal.none`, `journal.cut`, `payment.none`, `text.cut`, `removed`, `pasted.hex` |

App fields: `build ios lang page phone`

(`build` the build number, `ios` iOS's major version, `phone` the model identifier as beta reports send it, `page` the
first 8 hex of the page's build stamp, `lang` the app's language.)

Payment fields: `amt dir fail fee fp h k ks m ph pre q qh set st t u why yn ys`

(`t` seconds, `dir` in or out, `amt` and `fee` in the unit `u`, `m` the mint, `st` its state, `set` settled, `fail`, `k`
one of `ln ecash onchain swap dng spent` or empty, `h` the history hash (left out where it could be an unclaimed quote
id: then `qh`), `q` the quote id only once settled, `ph` the payment hash, `pre` whether this phone holds the payment's
proof (never the preimage itself), `fp` the pieces' fingerprint, `ys` up to 64 Ys and `yn` their count, `ks` keysets,
`why` a "did not go" row's fixed reason.)

Pasted fields: `amt kind m ph txid u yn ys`

(`kind` one of `token invoice txid hex other`; a token as its mint, unit, amount and Ys; an invoice as its payment hash
and amount; a transaction id of this phone's own as itself; 64 hex characters that are not as `hex` alone; anything else
as its kind alone.)

Journal fields: `i t k b op m u ys yn ks no rng bo q qh amt g try of ok st code det ms tries sigs state pre why open gap age n spent pending ver p err h dir set int fee what key jump off whole`

(JOURNAL-API.md's list "Safe for a help request", held again here.)

## What the collector must do

- Answer `204` with no body when it keeps a report, and `204` again to the same report sent again (same case code, same
  text); `400` with no body to everything else.
- Refuse a body over 65,536 bytes, not one canonical JSON object, with a field or value off the lists above, a proof of
  work that does not hold, a case code it already holds with another text, or any of the shapes of a token, a key, an
  invoice or a request anywhere.
- Keep no address, no header and no arrival time finer than the day; keep reports 90 days at most.
- Rate-limit: reports a minute and an hour in all. Keep reports to a budget of their own apart from beta reports (a count
  and bytes, and the disk's free space), refuse past it, and never remove a report or a beta batch to make room.
- Show reports to the team only on a page of its own, on localhost, behind a key from the server's environment.
- Keep `rk` with the report, and answer a reply's lookup as "Replies" says.

## Replies

The team can answer a report, and the phone shows the answer. Nothing in a report or a lookup names the phone; how the
lookups are timed keeps a collector that logs arrival times from tying a phone's cases together or to its beta reports
(below).

- **A secret per report.** When the page makes a report it makes a secret of its own, 32 random bytes
  (`problemReplySecret`, build/wallet/08r-problem-reply.js). The report carries only its hash, `rk`. On SEND the case
  is kept, pending (`p`), with its secret, before the report goes (so a report the collector took
  while the phone lost the answer can still be answered); on the collector's yes the case code is shown with its date,
  on a clear no it is dropped, and a case still pending a day on is dropped. The secret is kept beside the case code in
  `foxy.problems` (the native store, which is never in a backup) and never logged, never shown, never in a report: every report's check of this phone's own secrets
  (`problemForbidden`) includes it. A new report has a new secret; nothing ties it to the beta reports' weekly tag.
- **The team's reply.** On the collector's page, one reply per report, plain text, 1,000 characters at most, kept in the
  report's own row: it goes with the report after 90 days. A new reply takes the old one's place.
- **The phone asks.** Once per opening (a launch or a return), a random 1 to 10 minutes after Foxy comes to the front,
  and only if it is still in front then (put away first, that opening asks nothing); then once the home screen is up,
  the lock is off, Tor is up and no money moves; at most once an hour (`foxy.problems.asked`). It asks about ONE case,
  picked at random among those under 30 days old or still with no reply (90 days at most), on a circuit of its own.
  The phone never sends a lookup within two minutes of a beta batch, either side (ProblemReports.swift `OnionSpacing`):
  a lookup that would is answered "not now" by the phone, the hour is not used, and the page asks again 150 seconds on
  in the same visit; a beta batch due within two minutes of a lookup waits (in front) or waits for the next put-away.
  (Build 34, the keeper's ask) **While the person looks for a reply.** While a screen that shows ONE case waiting on
  the team is in front, Foxy in front and past the lock, the phone asks about that case every 10 seconds (plus a random 0
  to 2 seconds), each lookup only once the one before is back; after 2 minutes with nothing, every 20 seconds; after 4,
  every 30 seconds; after 20 minutes on one screen, no more (the hourly rule again). The screens: the case itself, and ASK
  FOXY, for the thread FOXY REPLIED opened it at, else the newest open thread waiting when the watch first looks, kept for
  the whole visit. Never MY SUPPORT REPORTS' list: it shows several cases, and asking them in one stream would tie them to
  one phone (review of reply-fast, M1), so the list keeps to the hourly lookup. One case a visit, never two. It stops at
  once when the screen goes, Foxy is put away or locked, and while nothing waits (the reply came: shown on the screen as
  it lands); a new line from the person in the thread (an answer to the team) starts it again. "Waiting on the team":
  under 90 days, not closed, and the team's turn (no reply yet; or in a thread, the last line not the team's, or the
  team's request answered). Each lookup is the same as above (the secret alone, its work, never while money moves, the
  two minutes from a beta batch: a lookup the phone refuses for a batch is not sent, and asked again at the next step),
  and marks the hour, so the opening's lookup of a random case never comes beside them. **One circuit a visit** (review
  M2): the page names the visit (16 random hex) and every lookup of it goes on one circuit, `reply-w-<name>`, which the
  phone binds to that one case and never lets carry another (`ReplyWatches`); a 10-minute watch makes about 29 lookups on
  1 circuit (before: 29 circuits, one a lookup). When the watch ends the phone stops the lookup in flight, sends nothing
  more on that name and asks Tor to close its circuits (`replyEnd`, `TorService.closeCircuits`), so a payment started
  right after leaving shares Tor with nothing of it; and a lookup whose work is done but not yet sent when money starts
  moving or a card sheet comes up is not sent. The work's search starts from a random number (`replyLookup`), so two
  lookups of one case in one hour never carry the same work (the collector refuses work it has seen). The cost: while the
  person watches a case, a collector that logs arrival times sees that case asked about every few seconds, and so when
  that person had the screen up; it learns nothing that names the phone, and never sees two cases in one stream. It can
  still tie two cases by timing when the person goes from case A straight to case B: B's lookups start about 10 seconds
  after A's stop (review N3; inherent to a watch per screen, left as it is). Worst
  case from the team's reply reaching the collector to the screen showing it: one step (12 s in the first two minutes,
  22 s to four, 32 s after) plus the lookup itself (its work, a fraction of a second; the post, usually a few seconds on
  the visit's circuit once made, 90 s at most); a beta batch that goes while the screen is up pauses the asks for up to 4
  minutes (two minutes either side of it); past 20 minutes on one screen, the hourly rule.
  Why (review M1): lookups at a fixed time after every opening, all of a phone's cases together and beside its beta
  batch, would let a collector that logs arrival times tie the cases to each other, to the beta weekly tag and to the
  person's opening times. The cost: a person whose visits are short gets replies later. With visits of 3 minutes a
  lookup goes on about 1 visit in 4 (the wait is uniform over 1 to 10 minutes); with visits under a minute, never, until
  a longer one.
- **What it shows.** FOXY REPLIED and the case code on the home screen until the person opens it; NEW REPLY, then
  REPLIED, in REPORT A PROBLEM's list of cases; and on the case, the team's words as plain text (never markup, never
  run), with the case code and the reply's day, and under every reply a fixed line in the person's language: "Foxy
  never asks for your words, keys or money." The words around it are in every language; the reply is shown as it was
  written (English for now), cleaned by the collector's own rule (`problemReplyPlain`, FoxyBeta `replyPlain`, both held to
  tests/fixtures/reply-plain-vectors.json: no control character, no direction mark, override or isolate, no invisible
  character but the joiners an emoji or a script needs) and cut at 1,000 characters as a person counts them, never
  inside an emoji.

The lookup:

```
POST /q HTTP/1.1
Host: <56 characters>.onion
Content-Type: application/json
Content-Length: 95
Connection: close

{"k":"<the case's secret, 64 lowercase hex>","w":"<16 lowercase hex>"}
```

`w` is a proof of work (review M2): SHA-256 of `foxy-q-1:<secret>:<hour>:<w>` starts with 18 zero bits, `hour` the Unix
hour (seconds over 3,600, rounded down); the collector takes this hour's, the one before's and the one after's. The phone
makes it natively, off the main thread, from a random start: about 260,000 hashes, 0.14 s on average on a Mac (an older
iPhone a few times that). Only a build that may send a report asks (`ProblemReports.maySend`: on an App Store build while
`allowOnAppStore`).

The collector answers `200` with exactly 4,096 bytes of canonical JSON, `{"d":"<the reply's day>","p":"<spaces>","r":"<the
reply>"}`, or with `d` and `r` empty when there is no reply: for a report with no reply yet, a secret no report has, work
that does not hold, work seen before, and a lookup past its limits alike (LOOKUPS_PER_MINUTE 3,000, LOOKUPS_PER_HOUR
60,000, counted only once the work holds and is new). A body of another shape is answered `400`. The collector checks the
work, hashes the secret, finds `rk`, and logs and keeps nothing of the lookup on disk; it holds the work seen for three
hours in memory, as a keyed hash under a key made at its start, and its hourly counts line has only how many lookups were
over the limits, without work or seen before. The phone takes only a `200` of exactly 4,096 bytes.
