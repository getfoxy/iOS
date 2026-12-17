# Help inside ASK FOXY (Build 34)

From Build 34, FIND LOST MONEY and REPORT A PROBLEM happen inside ASK FOXY, and the Foxy team's answers come back there.
The page's side is `build/app/26x-help-flows.js` (the chat) and `build/wallet/08s-help.js` (threads, team messages,
requests); the phone's is `Foxy/Debug/HelpTeam.swift` and `Foxy/Bridge/FoxyBridge+Problem.swift`. Reports themselves are
still made and sent as `docs/PROBLEM-REPORTS.md` says.

## What the person sees

- **MENU, HELP**: FIND LOST MONEY and REPORT A PROBLEM. Both open ASK FOXY and start there. MY SUPPORT REPORTS is gone:
  the chat keeps the reports and the answers. ASK FOXY's button in the menu carries the count of the team's messages not
  yet seen, and the menu button has its dot. Home's FOXY REPLIED opens the chat at that message.
- **ASK FOXY's two chips**, under the first questions: "Report a problem" (orange) and "Money missing? Tap here." (red).
- **FIND LOST MONEY**: the checks start at once ("Let's find it. I'm checking your mints now…"); each finding is said
  first, with its own button (COLLECT IT, CHECK AGAIN…); then "Is your missing money one of these?". With nothing found,
  "I checked your mints and found nothing waiting or stuck." and "Is this about a payment in your history?". YES opens the
  real HISTORY with its search; the payment tapped closes it, comes back as the person's own line, and is checked. NO asks
  the Build 33 questions (sent, supposed to receive, balance seems too low; then how), each as a chat line. The rules are
  Build 33's (`build/wallet/08r-find-lost.js`), on this phone; nothing goes to the chat server or the AI.
- **REPORT A PROBLEM**: "What's this about?" (SCREEN LOOKS WRONG, BLANK OR FROZEN, SLOW, CONTACTS, MONEY, SOMETHING ELSE),
  then "What happened? Tell us in a few words.", then what goes, SEE WHAT IS SENT (the exact text) and SEND REPORT. MONEY
  runs FIND LOST MONEY first; its REPORT A PROBLEM goes on to the written report, marked as money, with the flow's path and
  answers. REPORT A PROBLEM on a payment's detail comes here too, with the payment. Text typed for a report or a paste card
  goes to the flow, never to the chat server; recovery words, keys, tokens and invoices are held back as the chat holds
  them back (`hcRefuse`), and a pasted text is never drawn as itself.
- **The first report** is smaller than Build 33's: the person's words, what it is about (`answers.about`), the app line
  (build, iOS major, phone model, language, page stamp), and a payment's row only when it was made from that payment, or
  FIND LOST MONEY's path and answers when it came from there. No money journal: the team asks for it, and the person
  says yes or no.
- **The team's messages** show in the case's thread as FOXY TEAM, with the day and, under every one, "Foxy never asks for
  your words, keys or money." Only a message whose team signature the phone checked is drawn so. A plain reply (Build 33's,
  not signed; on a build with no team key pinned, every reply) is drawn as plain words under "Reply (not verified)", with
  no badge, no date and no safety line, and can never close a case or ask for anything. A reply the phone found forged is
  dropped whole: its words are never kept or shown.
- **A request** shows as a card: what it asks for, in words; what is never sent; the exact text that would go, once made;
  APPROVE and DENY. After: "You sent this to the Foxy team." or "You said no. Nothing was sent." A request for anything
  off the lists below, or under an id already used in the case, shows as refused, with nothing listed and no button. A
  money journal too large for one answer loses its oldest entries until it fits, and the card says how many ("Oldest
  money journal entries left out to fit: N"). A send that may have arrived (no answer in time, the connection broke, or
  the app closed mid-send) is never made again: "This may have reached the team already, so it is not sent again. The team
  can ask again."
- **A closed case** folds to one line: its code, what it was about, CLOSED, and the day. A tap opens it, another folds it.
  Open cases stay open.

## What the phone keeps

`foxy.help` (the native store: never in a backup, never sent to the chat server or the AI): one thread per report sent,
with its case code, what it is about, open or closed, and its lines (the person's words, Foxy's fixed answers, the team's
messages, a request and what became of it). At most **50 threads of 60 lines**, each line at most 1,000 characters. A
thread goes **a year after it was closed**, or a year after its last line if it never was; past 50, the oldest closed
thread goes first. Beside the threads, one small record per case (`cs`, at most 200): the highest team message number
taken, when it closed and when it was last asked about, and the ids of the newest 32 requests taken (no words), so a dropped thread never takes an old message or request as
new again. The case's reply secret stays in `foxy.problems`, never in a thread. General questions in ASK FOXY are
answered locally on the phone and kept in memory only. DELETE ALL DATA takes it all.

## The team's message (what the collector serves, what the phone checks)

A lookup's answer (`POST /q`, PROBLEM-REPORTS.md "Replies") may carry, beside `d` and `r`, a signed message:

```
{"d":"<day>","m":"<base64 of the message's bytes>","p":"<spaces>","r":"<plain reply or empty>","s":"<base64 signature>"}
```

padded to **exactly 8,192 bytes** (the phone takes 4,096, as Build 33's collector answers, or 8,192, nothing else).

The message is one canonical JSON object (keys sorted, no spaces), at most **6,042 bytes** (`HelpTeam.messageMax`, the
vectors' `max`): the most that fits the 8,192-byte answer. `{"d":"YYYY-MM-DD","m":"","p":"","r":"","s":"<88>"}` takes
134 bytes, so the base64 is at most 8,058 characters, 2,014 groups of 4 for 3 bytes. The Mac refuses to sign a longer
one, the inbox and the collector refuse it, and the phone takes it as forged:

| key | value |
|---|---|
| `v` | `1` |
| `case` | the case code |
| `rk` | the report's `rk` (SHA-256 of `foxy-reply-1:<the case's secret>`), so a message cannot be moved to another case |
| `n` | the message's number in its case: 1, 2, 3… The phone takes a message only when `n` is higher than the last it took |
| `d` | the day, `YYYY-MM-DD` |
| `st` | `open` or `closed` |
| `text` | the team's words, plain text, at most 1,000 characters as a person counts them |
| `q` | optional: one request (below) |

`s` is the **Ed25519** signature, by a team message key pinned in the app (`HelpTeam.messageKeys`), over the bytes of
`foxy-team-1\n` followed by the message's bytes. The phone (`HelpTeam.readAnswer`) checks the signature, `v`, `case` and
`rk`, then makes the page's answer afresh: `{"d","r"}` and `team` (the message) or `forged`; nothing else the collector
sent reaches the page. The page (`helpTeamTake`) checks the case and the number again and reads the request against the
lists. A plain `r` (Build 33's reply, not signed) is shown under "Reply (not verified)", never as the team's, and can
neither close a case nor ask for anything; beside a signed message it is never taken; with `forged` it is dropped. A
signed message may close the case or open it again: a closed case is still asked about at most once a day, for 30 days
after it closed. Vectors: `tests/fixtures/help-team-vectors.json` (made by `tests/fixtures/make-help-team-vectors.js`, keys from
labels, none real).

## A request

```
{"id":"<4-16 of a-z 0-9>","kind":"<preset>","items":["<item>",…],"from":<seconds>,"to":<seconds>,"pay":"<history hash>"}
```

`kind` and/or `items`; `from`/`to` a window for the journal of at most 7 days within the last 90; `pay` one payment of this
phone's history. Any other field, kind or item, too many items (more than 8), or an `id` already used in the case, and
the whole request is refused.

| kind | fields |
|---|---|
| `screen` | basics, screen (size in points, scale, Display Zoom, text size, language, light or dark), screenshot |
| `frozen` | basics, device (free memory rounded, battery to 10%, Low Power Mode, heat; not free storage: disk space is one of Apple's required-reason APIs and none of its reasons covers sending it), startup (the beta steps `app.*` with times), crash |
| `slow` | basics, network (kind, cellular generation, Low Data Mode, Low Power Mode), connection (beta steps `tor.*` and `mint.*` with times, mint names only, and every failed step by code) |
| `contacts` | basics, contacts (how many; no names, keys or Ecash IDs) |
| `money` | basics, journal (the window asked, or the last day; the help-safe entries, no balance) |
| `other` | basics (build, iOS, model, language) |

Single items: `journal`, `payment` (one payment's row and its journal entries), `beta` (the beta steps still held on the
phone), `connection`, `settings` (language, currency, light or dark, balance hidden, work offline, two balances). Any
field name above may also be asked alone. **Not in this build**, so listed as not sent: `screenshot` and `crash`. The
contacts count's history and contact-store errors are not recorded yet. Beta steps exist only on a beta build with beta
reports on.

**Never, whatever a request says:** recovery words, keys, spendable ecash, the balance, contacts' names or keys, Ecash IDs,
addresses, message text. The answer is made only by the builders (`helpField`), each from its own source and list; then
held to the report's guards (`problemScrub`: this phone's pieces' secrets and signatures, unclaimed quote ids, every key
the page holds, the shapes of tokens, keys and invoices); then to `helpAnswerCheck`, which refuses to send at all if any
key at any depth is a word, key, token, ecash, balance, contact, name, address or message field, if any string holds a
secret's shape or recovery words, or if it passes 65,536 bytes. The phone checks it again (`HelpTeam.answerCheck`).

## The answer (APPROVE or DENY)

The body, canonical JSON: `{"case","items":{<field>:…},"none":[<fields not in this build>],"ok":true,"req","v":1}`, or for
DENY `{"case","ok":false,"req","v":1}`. APPROVE sends exactly the text the card showed. Past 65,536 bytes, the journal's
oldest entries are left out until it fits (the request's journal first, then a payment's, then the oldest beta steps),
and the journal says how many: `items.journal.cut` (or `items.payment.cut`), a whole number, only when some were.

A request id is used once in a case. The Mac carries a request the person has not answered into its next message, the
same id and the same asks, unless the keeper withdraws it (a newer message replaces the one before it at the collector,
and the phone may never have seen that one): a phone that already holds that request keeps its card and draws no second
one, and the same id asking for anything else is refused; where the card was cut from the thread, the id in the case
record is enough for no card to be drawn again. A carried message with no words still counts its number and its open or
closed (the Mac asks for words when it carries a request).

A request is answered once, ever: one send at a time, the request written `sending` before the post. The collector's
refusal, or the phone's before it posted, puts it back to waiting; a post that may have arrived, or an app closed
mid-post, leaves it `sending`, never answered again (the team asks again under a new id).

The phone seals it (Foxy seal v1, `Foxy/Debug/FoxySeal.swift`, the copy of FoxyOps `seal/swift` at 7d936ba), kind
`problem`, context `foxy-answer-1:<case>`, to the team's inbox keys pinned in the app (`HelpTeam.inboxKeys`, main and
spare), and posts, over Tor, on a circuit of its own, to the collector's onion:

```
POST /a HTTP/1.1
Content-Type: application/json

{"k":"<the case's secret>","s":"<base64 of the sealed answer>","w":"<16 hex>"}
```

`w`: SHA-256 of `foxy-a-1:<secret>:<hour>:<w>` starts with 18 zero bits (as the lookup's, with its own label); the
phone's search starts from a random number, so no two answers carry the same work. The collector takes an answer only
for a case whose newest team message carries a request, at most 2 for each message number, in a storage share of its
own (so answers can never crowd out reports, messages or replies). The phone
keeps a lookup and an answer two minutes from a beta batch (`OnionSpacing`). (Build 34) While ASK FOXY is open with a
thread waiting on the team, the phone looks for the team's message in ONE thread (the one FOXY REPLIED opened it at, else
the newest waiting), every 10 seconds, slowing to 30, for 20 minutes at most, on one circuit for the visit
(PROBLEM-REPORTS.md "Replies", "While the person looks for a reply"). Until the inbox keys are pinned, nothing is
sent and the person is told.

## Still to do outside the app (server and collector)

1. **Keys.** Make the team message key pair (Ed25519; on the Mac, beside the shop action key) and pin its public key, and
   the inbox keys' public halves (main and spare, X25519), in `HelpTeam.swift`. Both lists are empty in this build: no
   message is taken as the team's and no answer can be sent until they are filled.
2. **Collector, `/q`.** Keep, per report, the newest signed message (`m`, `s`) the Mac sends, and answer every lookup with
   exactly 8,192 bytes, `{"d","m","p","r","s"}` (empty `m` and `s` with no signed message). Old phones (Build 33) take only
   4,096: keep answering them at 4,096 until Build 33 is gone, or answer 4,096 when no signed message is held.
3. **Collector, `/a`.** Accept `{"k","s","w"}`: the work for `foxy-a-1` (this hour, the one before or after; seen work
   refused), `k` hashed to a report's `rk`, `s` a Foxy seal of kind `problem`, base mode, of a bucket size; keep it sealed
   beside the report (90 days, as the report), into the inbox's feed; answer 204, the same answer again 204, everything
   else 400. Rate limits as `/q`.
4. **Mac dashboard.** Write the message (number, text, open or closed, the request from the fixed lists), sign it, send it
   through `foxy-inbox`'s `POST /reply/<case>`; open the sealed answers with the inbox key and show them.
5. Optional later: a phone screenshot the person attaches themselves; MetricKit's crash report; the contacts count's history.
