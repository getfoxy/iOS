# Foxy — threat model

**Status: reviewed, then revised for a new network design.** Written to scope a
security review, then revised against it. An independent reviewer
examined an earlier version of the app in four passes over the wallet's money
logic, the native shell, the interface layer and the vendored supply chain,
every finding traced to code. It raised 22 findings. 20 are closed in the code
and 2 are kept partly open by decision (§12 has each one). Later review passes
are cited where they changed something; their reports are not in this
repository. See `NETWORK-TEST.md` for the runtime evidence the review itself
could not gather.

**Revised for Tor inside the app.** The review examined an app whose privacy
rested on Orbot or a VPN and a JavaScript gate. Since then:

- Tor runs inside the app.
- Every native request is routed by one decision.
- The web page has no network of its own.
- The seed is in the keychain.
- A PIN gates the app.

Where a passage describes the older design, it says so and the current design
sits beside it. This file records no independent review of the
changes made since.

The two questions the review left **[OPEN]**, whether the gate should enforce
(§4) and whether the seed moves to the keychain (§7), are both answered below.
What remains open is what has not yet been tested on a real phone (§9).

Foxy is a Cashu ecash wallet for iOS. It holds bearer tokens issued by a mint
and moves them over Lightning, with all traffic routed through a Tor daemon
running inside the app. It has been reviewed as described above and has had no
formal audit.

---

## 1. What Foxy is, mechanically

A single WKWebView hosting a web application, with a Swift bridge for the
things the web cannot do — including every network request.

| Layer | Files | Does |
|---|---|---|
| UI | `Web/index.html` | every screen; built from `build/app/` (joined into `build/foxy-app.js`), `build/markup.html` and the renderer `build/foxy-render.js` |
| Wallet | `Web/foxy-wallet.js` | ecash protocol, keys, storage, and the hook every mint call goes through; joined from `build/wallet/` |
| Gate | `Web/foxy-tor-gate.js` | the screens shown while Tor connects or cannot; decides nothing |
| Host | `Foxy/FoxyWebView.swift`, `Foxy/WebStore/` | stages `Web/` into Caches and serves it at `foxy-app://wallet`, opens the wallet's store before the page runs, blocks the page's network, covers the app-switcher snapshot, detects a reinstall, and takes a card's address (`Foxy/Flashcard/CardAddress.swift`) |
| Bridge | `Foxy/Bridge/`, `Foxy/Tor/`, `Foxy/Network/`, `Foxy/Keychain/`, `Foxy/Scanner/`, `Foxy/Bluetooth/`, `Foxy/Nostr/`, `Foxy/TorSeed/` | camera, clipboard, share, notifications, keychain, Bluetooth tap to pay, Nostr delivery, and the network: `TorService`, `Bridges`, `Route`, `OrbotLink`, the onion inbox and post, and the relay directory a first run starts Tor from |
| Tor | Tor 0.4.9.17, built here from signed sources (`tools/build-tor.sh`), with Tor.framework 409.11.2's Objective-C wrapper, as a local CocoaPods pod | the Tor daemon, in the app's process |
| Transports | `Vendor/IPtProxy.xcframework` | obfs4 and Snowflake, built from source by `tools/build-iptproxy.sh` |

The bridge exposes exactly these actions:

- `scan`, `log`, `covered`, `fieldLog`, `fieldLogClear`
- beta reports, in a beta build only (DIAGNOSTICS.md): `betaStep`, one step for the queue, checked field by field against fixed lists, and `betaReports`, the switch, the notice, DELETE and what is waiting
- REPORT A PROBLEM, on any build, only when the person presses SEND (PROBLEM-REPORTS.md): `problemReport`, the phone's line for a report and the report itself, the text WHAT'S SENT showed, over Tor to the beta collector's onion; and after a report was sent, the lookup of its reply with the report's own secret (at most hourly, 90 days at most)
- `price`, `candles`, `mintRequest`, `mintStop`, `mintQuoteSubscribe`, `mintQuoteUnsubscribe`
- `clipboard`, `copy`, `biometric`
- the seed and its counters, in every build: `seedStatus`, `seedCreate`, `seedMigrate`, `countersImport`, `counterReserve`, `counterReserveAt`, `counterAdvance`, `counterSnapshot`, `restoreSecrets`, `seedShow`, `seedEnter`, `seedAdopt`, `seedCandidateForget`, `seedWipe`, `seedProtection`, `seedProtect`
- the keys a payment request locks ecash to, derived from the seed at NUT-13's P2PK path: `p2pkReserve`, `p2pkPubkeys`, `p2pkKey`
- `orbotAccess`, `orbotRefresh`, `privacy`, `captured`, `torRetry`, `torRebuild`, `unprotected`, `isDebug`
- `hostsKnown` (once, the first time a version with host approvals runs)
- `previewStart`, `previewStop`, `nameFieldStart`, `nameFieldStop`, `notify`, `reminder`, `share`, `exportText`, `openSettings`, `openCompany`
- payment requests paid straight to whoever asked: `inboxOpen`, `inboxClose`, `inboxAnswer`, `reqKeyKeep`, `reqKeyDrop`, `reqInboxOpen`, `reqInboxClose`, `onionPost`, `onionOpen`, `onionDrop`, `httpsPost`, `nostrSend`
- the till's lock: the keeper opens the till, closes it and shows its cashier codes behind the lock the phone already has (Face ID where FACE ID LOCK is on, else the PIN). A lock is set there (SET A LOCK FIRST, CREATE PIN or USE FACE ID) only in front of opening it, and that lock answers SECURE FOXY, which never comes up over a till; a new PIN asks the lock already on first (the PIN, or the face where FACE ID LOCK is on), wherever it is chosen; a SECURE FOXY already waiting behind another card when the till opens is dropped, never shown over it. While a till is up whoever holds the phone may be the cashier, so a till that has lost its lock is closed, and its codes shown, only past the phone's own passcode or face (`biometric`, the passcode allowed), never a PIN made on the spot; a phone with neither cannot close it from the page, and a keeper's till does not come back after Foxy is closed
- the till (point of sale): a Nostr key made per cashier code and kept in the Keychain, and the inboxes that listen on those keys for the cashier's deliveries: `tillKeyMake`, `tillKeyDrop`, `tillInboxOpen`, `tillInboxClose`. One code per cashier, never handed out twice. A code's lock key is one of the seed's (`p2pkReserve`), but each request or invoice a cashier makes is locked to that key moved by a nonce of its own (MONEY.md §19), so a payer's copy of what it paid one till with is refused at any other request or till; the keeper adds the move to the key `p2pkKey` hands the page, in the page, as for any lock. A delivery's tip is passed on as it says, but never beyond what arrived, never more than the sale itself or $5.00 (5,000 sats) where that is more, never by a code the keeper has ended, and only from a sale the keeper's own history took in; the keeper's row shows the sale and the tip as two figures, which is how a large tip is caught: after the fact, once it has been passed on, not before. Tips waiting to be sent are not tied to the seed: after the keeper changes seeds, the new seed's balance pays them, which is money the keeper owes anyway. Old codes (version 1) on tills still on the old build keep the old replay open until they end; a keeper makes new codes after updating. What stays trusted: how much of a sale its cashier says was tip (the keeper sees it on the row); the cashier's phone says PAID on its own check of the ecash (locked to the request's key, signed by the mint, unspent at that moment); a code anybody has seen still lets them send the keeper ecash, which costs them real money; and a keeper's QUICK CODE for a till sale is its cashier's word (the payment hash the delivery says, or that the pieces are the payer's), so a dishonest cashier can choose it: it names the sale and is never shown as the sale's PAYMENT HASH
- the Ecash ID (ECASH-ID.md): its public keys from the seed and the ID key's signature binding them, signatures by a payment's one-time key (never the key), the payer's name proved, the base of this phone's own throwaway keys for what it pays, the inbox on its delivery key, and the inbox on its recovery key that reads this phone's own copies back after a restore, and the ID key's own signature for a payment made to it unblinded, only on its receiver's TAKE IT ANYWAY: `cashuIdPublic`, `cashuIdSign`, `cashuIdTag`, `cashuIdEphemeral`, `cashuIdSignUnblinded`, `cashuIdInboxOpen`, `cashuIdInboxClose`, `cashuIdCopiesOpen`
- tap to pay, an invoice or a payment request handed over Bluetooth: `tapReceiveStart`, `tapReceiveStop`, `tapPayStart`, `tapPayStop`, `tapSend`, `tapChange`, and `bluetoothAsk`, Foxy's Bluetooth question, asked once on first open after Terms and Privacy (and on TAP/RECEIVE/SEND as fallback if still unanswered), `tapChangeKept`, `tapAsking`, `tapChangeDue`, `tapQuote`, `tapTerms`
- SOMETHING NEW (Build 34, NOTIFICATIONS.md): `somethingNew`, the switch and its one first ask (first, on, off, status): iOS's own notification question, and the push token kept and sent only to the relay's onion by the phone itself
- `awake`, which holds the screen lit while a screen is being looked at rather than touched
- `shakeStart`, `shakeStop`: whether a shake of the phone presses TAP, armed only on the receive screen (TAP-TO-PAY.md)
- a card that holds ecash, held to the phone: `cardBegin`, `cardSend`, `cardSendMany`, `cardSay`, `cardAgain`, `cardEnd`, `cardAuthNonce`, `cardOwnerNeedsProof`; `cardTapReady`, the page's word that it can take a card's tap now; and, in a test build only, `cardTimes`, the time each command of the last card session took (instruction byte, status word, milliseconds; never a command's data or an answer's), which a shipped build answers "off"
- a card's owner key, which never leaves native code: `cardOwnerKey` (its public half), `cardOwnerSign` (a signature for one of seven labels) and `cardOwnerApprove` (the keeper's yes, before the card session, that every label but load and refresh signs against); and a card's c from the words, `cardOwnerC`, whose s never leaves native code either. A card takes no signed time: its clock is the Bitcoin block headers the page fetches over Tor and shows it
- a card's boxes, looked in once after the card is read (inert while the page's delivery switch is off): `cardMailLook`, which opens one inbox at a relay over Tor on keys the page worked out from what the card said, hands each message to the page, and closes; the keys are not the phone's and are not kept
- a card's secret c (keys per load), kept in the Keychain for each card whose refund key is this phone's, and given back to the page: `cardSecretKeep`, `cardSecretRead`
- a Cashu Card 3.3's printed code: its daily mailbox asked one box at a time, each on a Tor circuit of its own (`qrBoxAsk`), and its viewing key kept in the Keychain (`cardViewKey`); and a note about money this phone sent to another card's printed code, wrapped, stamped with its work and posted to the same four relays over Tor (`qrNotePost`)
- the native store (NativeStore.swift): `storePut`, one batch of the page's writes, numbered in the order the page made them. The wallet lives in it: the page's writes reach the phone's file in these batches, and a launch moves an older version's wallet onto it (STORAGE.md, "The native store")

Haptics arrive as a separate `{haptic}` message with no action. The review-era
`open`, `vpn`, `path` and `torcheck` are gone. `open` handed https links to
Safari, which reaches them outside Tor. The page's own seed actions, `seedRead`,
`seedWrite` and `seedDelete`, and the Debug switch that once gated the native
ones are gone: asking for one is an unknown action in every build.

Each action is one function, named in a table
(`FoxyBridge.handlers`); an action not in it is refused with an error. The unit
tests (`sh tools/unit-tests.sh`) fail if the table and the list above differ.

**What each action needs before it acts.** Every message is refused unless it
came from the main frame of the page at `foxy-app://wallet` (`FoxyBridge.answers`), so the rows
below are what stands in front of an action *after* that. `tests/bridge-matrix.js`
holds this table to the code: a gate added or removed without a row fails it, and
so does a row claiming a gate the handler does not have. Read "—" as "nothing
beyond the frame gate and this action's own arguments", which is the honest
answer for a third of them.

| action | needs | what stands in front of it |
|---|---|---|
| `scan` | — | the full-screen camera sheet, from the presenter, with one of Foxy's own prompts. A person has to point it at something |
| `covered` | — | a nudge with nothing in it: the page saying it has the screen to itself (the launch intro, or CONNECTING TO TOR) so the native splash can come down without the bare home shell showing in between. Carries no data, answers nothing, and the splash lifts on its own timers anyway |
| `log` | — | the device log in Debug, where it reaches NSLog and a file. In Release it reaches `FieldLog` and nothing else: memory on the phone, for the ERRORS and LOGS screens, and a subset of the lines kept in a file for the next run |
| `fieldLog` | — | reads back what `FieldLog` holds, for the ERRORS and LOGS screens: the native lines and the page's own, redacted on the way in (tokens, invoices, payment requests, Lightning addresses, onion addresses, keys, long hex), by one list that the Debug file log uses too (`LogRedaction`). The app's own lines name no host in a Release build: a mint, a payee, a redirect's target or a host the person allowed is `host` and the first eight hex characters of the SHA-256 of its name (`LogRedaction.host`), the rule the Tor lines keep for relays, so two lines about one host still match and nobody reading a pasted log learns which; a Debug build names it. The page's own lines are as the page wrote them. The LOGS screen shows it three ways: ALL, ERRORS, and CONNECTION, the connection diary (one line per mint request with its method, host, path with every id masked, six characters of its circuit, milliseconds and outcome; the asks on another circuit; network changes; going to the background; Tor's lines). Memory, apart from a subset of the lines (Tor, tap, screens, payment timing, the network's kind, going to the background) that is also saved to `Library/Caches/foxy-lastrun.log` for the next run, excluded from backups and deleted when read back; nothing is sent anywhere, and it leaves the phone only if the person taps COPY. That file is kept in every build, Release included (see Logs, §4) |
| `fieldLogClear` | — | forgets all of it |
| `betaStep` | — | one step for the beta reports' queue (`Diagnostics.record`): only the fields `step`, `ms`, `outcome`, `code`, `counts`, `mint` and `card`, each value from a fixed list in `Diagnostics.swift` or a number that is rounded (a time, to two figures) or banded (a count); one field or value off the lists drops the whole step, so no amount, mint address, key, token, invoice, card id, name or error text can be kept. Every build keeps them since the keeper's decision of 2026-12-12 (`Diagnostics.keepsReports`), named Diagnostics on screen; nothing before the notice was seen, or with SHARE DIAGNOSTICS off. Kept in its own file of at most 500 steps, never in the wallet's store |
| `betaReports` | — | the BETA REPORTS switch (off deletes everything waiting and the week's tag), the notice seen, DELETE, and what is waiting, word for word. Sending is native and needs none of the page: a batch goes only to the onion address in `Diagnostics.destination`, the beta reports collector, set from build 28, and only through Tor (OnionPost), never the open connection, even when the person chose to continue without Tor. A beta build sends only after the first-launch screen has said so, and only while BETA REPORTS is on; it is on from then until the person turns it off (`DIAGNOSTICS.md`) |
| `problemReport` | onion only | REPORT A PROBLEM (Build 33, PROBLEM-REPORTS.md). `info`: the build number, iOS's major version and the model, as beta reports say them, nothing else. `send`: the text the person saw on WHAT'S SENT, checked again natively (`ProblemReports.check`: one JSON object of at most 64 kB, only the listed top fields, version 1, a case code of its shape with a proof of work over it, none of the shapes of a token, key, invoice or request), then posted only to the beta collector's onion (`Diagnostics.destination`, path `/p`) through Tor's SOCKS port on a circuit of its own, never the open connection; no Tor, nothing goes. Only the status comes back. On every build, App Store included, and only on SEND: the page builds the text from allowlists and sends only the text it showed. `reply`: one sent report's reply secret (64 hex) and its proof of work (18 bits over the secret and the hour, made natively off the main thread; `ProblemReports.replyLookup`; nothing else goes in the body), posted only to the same onion, path `/q`, on a circuit of its own, never logged; only where a report may be sent (`maySend`), and never within two minutes of a beta batch either side (`OnionSpacing`: else the answer is "not now"); the answer comes back only when it is a 200 of exactly 4,096 bytes (the reply as plain text, or none: the same size either way). The page asks about one case, picked at random, once per opening a random 1 to 10 minutes in, at most once an hour, never while money moves (08r-problem-reply.js, 26x-report-replies.js); (Build 34) and, while a screen showing ONE case waiting on the team is in front (the case, or ASK FOXY's thread it was opened at or the newest waiting, kept for the visit; never MY SUPPORT REPORTS' list), about that case every 10 s (plus up to 2 s), 20 s after two minutes, 30 s after four, none after twenty minutes on one screen, stopped as the screen goes, Foxy is put away or locked, or the reply comes; the same body and work (from a random start, so never the same work twice), the same spacing from beta batches, and one circuit for the visit (`reply-w-<16 hex>`, bound natively to that one case, `ReplyWatches`), its lookup in flight stopped and its circuits closed when the watch ends (op `replyEnd`, `TorService.closeCircuits`), and a lookup not yet sent dropped once money moves or a card sheet is up (`problemReplyWatch`, `rpWatchSync`; PROBLEM-REPORTS.md "Replies") (Build 34 audit H7) `send` keeps the same two minutes from a beta batch: it is never refused, but held back until a batch that went is two minutes behind it, and a batch waits for it (`OnionSpacing.reportClaim`); SOMETHING NEW's background run sends its beta batch only when no lookup went within the two minutes (`SomethingNewRules.wakeSendsDiagnostics`). (Build 34) `answer`: the person's APPROVE or DENY of a team request, checked natively (`HelpTeam.answerCheck`, every decoded string included), sealed to the team's pinned inbox keys and posted to the same onion, path `/a`, with the case's secret and a proof of work; none until the keys are pinned. (Build 34 audit M5) `facts`: what a team request may ask about the phone, answered only to the page and never sent by itself: the build, iOS's major version, the model, the screen's size, scale, Display Zoom and text size, free memory and battery (rounded), Low Power Mode, heat, the network's kind and generation, Low Data Mode, and the beta steps still held (none on an App Store build: `Diagnostics.recent` gives none there). It leaves the phone only inside an answer the person saw whole and approved, which `maySend` gates, as `answer` above |
| `price` | route | refused with "Foxy is not connected to Tor." unless Tor is up, or the person chose to continue without it. With `source` (Build 34, one price for every Foxy): one fixed source alone, `flash` (Flash's public GraphQL, POST, no redirect, its answer read by `PriceRules.flash` and handed over as a figure and Flash's time), `mempool` or `kraken`; any other name is refused. No address or field comes from the page |
| `candles` | route | as `price` |
| `mintRequest` | route + mint url | https, or http only for a `.onion`; never localhost, an IP literal in any form, a single-label name or the `.local` family; a `.onion` needs Tor; the answer stops at 4 MB; an `X-Request-Id` (sixteen random hex characters from the page, new per request) is sent only to a host both the page's `requestIdHosts` and the phone's list name, and the phone's list is filled only by a Debug build's `-FoxyRequestIdHosts` launch argument, so a Release build never sends one ; also ASK FOXY's two requests, to `https://getfoxy.io/api/chat/challenge` and `/api/chat/ask` (`build/app/26x-help-chat.js`): the page sends only the question (and `from`; `lang`, the app's language as `FoxyI18n.lang()` names it, always; `pick`, only for a listed question pressed: `en:` and a first question's English text, or `k:` and the key the server gave with that suggestion in `nextKeys`, a string of at most 200 characters, never shown; and a solved puzzle), on a circuit of that question's own, never while `routeOpen()` is false; with `foxyKeepCircuit` the wallet never asks a 429 again, and the chat asks once more, on the same circuit, only after checking again that the question is still wanted and `routeOpen()`; the card clock's block explorer questions (`build/wallet/08b-block-headers.js`) go with `foxyKeepCircuit` too, their 429 the answer |
| `mintQuoteSubscribe` | route | (PERF-APP-06; the page sends a mint url, a quote id and the quote's circuit) ON in build 4 (instant pay), with the page's `MINT_PUSH`, both in one commit; off, it is refused before anything opens and the page does not ask; on: `wss` to the mint's own host at `/v1/ws` over Tor alone (`Route.startSocket`, on the relay sockets' session `TorService.webSocketSession` with their keepalive pings, `MintPushes`), a host already approved (never asked about), a quote id of letters, digits, `-` and `_`, on the quote's own circuit (the one its polls and its claim use, already tied together by the quote id; never the wallet's other traffic; what the mint learns from it is in MINT-PRIVACY.md); never over the open connection, even when the person chose it: no Tor, no socket; sockets keyed by mint and quote, at most four at once, fifteen minutes each, 16 KB a frame, more than four frames in a second, a refused subscribe, or Foxy put away or locked (`MintPushes.endAll`) and the socket is let go; only `FoxyWallet._quotePushed(quote, state, mint)` reaches the page, each state once and `CLOSED` at any end, and the page only asks the mint over HTTP on it: nothing is claimed or shown paid on the socket's word, and its poll keeps its own pace beside the socket, never slower (tests/instant-paid.js); a watch tries a socket at most three times, twenty seconds apart at least, only from a poll's pass. On new circuits (NEWNYM) every socket ends and opens again on the label's new circuit. **Accepted (L4, review of b30/security):** Tor's own rotation of a label's circuit, which is not NEWNYM, leaves an open socket on the old circuit while the quote's polls move to the new one for up to its fifteen minutes; the mint learns nothing it did not have, since the quote id ties the two together anyway |
| `mintStop` | — | (Build 29) the page names one circuit label, sixteen to sixty-four hex characters as `mintRequest` takes them, and every GET of its own still out on that circuit is stopped (the onion's exchange dropped, the clearnet task cancelled) and answered as stopped; a POST is never on that list, so nothing that moves money (a swap, a melt, a mint, a restore) can be stopped this way; answers how many were stopped; used by the card clock for a source beaten by another or past its time (`headerStop`) |
| `mintQuoteUnsubscribe` | — | closes that mint's socket for the quote (every socket for the quote when no mint is named), if one is open; nothing else |
| `clipboard` | clipboard ask | only with Foxy in front and no native screen of Foxy's over the page, one read at a time, and answered empty without asking for two seconds after an empty read (`ClipboardAsk`), so a script cannot put Allow Paste up again and again; an ask made while Foxy is not yet in front after a focus given back (Face ID's sheet) waits for it, three seconds at most and one ask at most (a second is answered empty at once), and the whole guard is asked again in front before the read; it is answered empty if the time runs out, Foxy goes to the background or the page goes, and is never held after a trip to the background, while a Face ID prompt of Foxy's is out, or after one answered no (the lock may still be up); what it answers passes the seed-phrase filter first: a phrase, or anything that looks like one written down (ten or more list words within any 40, counting four-letter prefixes and words one letter off, `SeedPhraseShape`), reads as a clipboard with nothing on it |
| `copy` | expiry | a sensitive copy is device-only and expires after 120 s; an empty string copies nothing |
| `biometric` | reasons | one of the fixed reasons in `FoxyBridge.biometricReasons` (fourteen: unlocking, leaving POS mode, the till's open, close and cashier codes, a till or a top-up at a new mint, adding or using a mint, setting or changing a PIN, the Ecash IDs, SEND ALL); anything else is asked as "Unlock Foxy". The page cannot write its own |
| `seedStatus` | seed queue | reads whether a seed exists |
| `seedCreate` | one change + seed queue | the words are made in Swift; one seed change at a time, or "Another change to the seed is still waiting." |
| `seedMigrate` | one change + seed queue + seed alert | only a BIP-39 phrase, only inside the one-time window, and never over a seed already saved; a write only after the Save alert and then Face ID or the passcode |
| `countersImport` | seed queue | once per install |
| `counterReserve` | seed queue | the range is written before its secrets are answered |
| `counterReserveAt` | seed queue | refuses a range already issued, or a start more than 100 past the counter |
| `counterAdvance` | seed queue | up, never down, and no further than 100 or what a restore served |
| `counterSnapshot` | seed queue | reads; moves nothing |
| `restoreSecrets` | seed queue | the restore window: 1,000 past next for the saved seed, 0 to 20,000 for typed words |
| `p2pkReserve` | seed queue | the index is written before its public keys are answered; 0 (a peek) to 64 at a time, and only public halves come back |
| `p2pkPubkeys` | seed queue | public halves only, 1 to 300 at a time; moves nothing. For lock keys (no `use`, or `use: "lock"`) no index past 20,000: this is the scan that finds which index a token in hand is locked to. For a mint quote's NUT-20 keys (`use: "quote"`, their own path) any normal BIP-32 index, with no 20,000 cap: their index has none (`CounterStore.p2pkQuoteReserve`) and the page walks back from the newest it knows. Any other `use` is refused |
| `p2pkKey` | seed queue | one lock key's private half, and only within 1,000 of the last index reserved or inside a range this app session's scan served. The chain code is never answered, because a normal BIP-32 child and its parent's chain code give every other index. A key a walk found moves the lock-key index past it only when it is near (at most 64 past, at the reservation pace), or far during the hour after a restore the person started: typed words adopted, at that candidate's first adoption only, so adopting the same words again does not start the hour over (B4-H13, the keeper 2026-12-02, 6b; review of b30/security, L1). **Accepted (L2):** a far find outside that hour leaves the index where it is, so a new request may reuse a key another phone on the same seed already used; that costs privacy (the two requests can be tied together), never money |
| `seedShow` | screen queue + seed queue + presenter | one screen at a time, presented from the presenter, and not within 10 s of a cancelled read. The words are read behind Face ID or the passcode and never answered — only whether the quiz was finished |
| `seedEnter` | screen queue + presenter | refused before the screen opens when two candidates are already held |
| `seedAdopt` | one change + seed queue + seed alert | the Replace alert, then iOS asks for Face ID or the passcode, which a pasted lure cannot supply |
| `seedCandidateForget` | — | takes an id and forgets it |
| `seedWipe` | one change + seed alert + seed queue | the Delete alert, then Face ID or the passcode; the seed is checked gone before the counters move, and a new one is always made |
| `seedProtection` | seed queue | reads which of the two the person chose; asks them for nothing |
| `seedProtect` | seed queue | moves the seed between the two. Taking Face ID off reads the seed from behind it first, so iOS asks before the guard comes off; the seed is written and read back where it is going before the copy it came from is deleted |
| `orbotAccess` | — | opens Orbot's own permission flow |
| `orbotRefresh` | — | polls Orbot now rather than on its 15s timer; answers its state |
| `privacy` | — | reads the route's state |
| `captured` | — | reads whether the screen is recorded or mirrored |
| `torRetry` | — | asks Tor to try again |
| `torRebuild` | — | carries one number, how many times in a row the page has asked again on another circuit and heard nothing, from launch on (build 4: not only after a return from the background). Native decides: at three or more, with Tor up, it sends SIGNAL NEWNYM on the control link it already has (new circuits for new requests), never within 60 s of the last; never a restart, and Tor's network and listener stay as they are. Within that minute, when three more go unanswered within 20 s and no host at all has answered anything through the route since the new circuits, it switches Tor's network off and on (every Tor connection closed and made again, the SOCKS listener briefly down), once per request for new circuits, never within 5 minutes of the last such switch and never while a swap or restore is out. Answers what it did |
| `unprotected` | tor alert | turning it on asks in an iOS alert, and is ignored while Tor is running; turning it off needs nothing |
| `isDebug` | — | answers whether this is a Debug build |
| `hostsKnown` | once | the first run only, never again once the marker is stored; the page's list is filtered and kept apart from the hosts the person allowed |
| `previewStart` | presenter | a finite rectangle inside the web view |
| `previewStop` | — | stops the preview |
| `nameFieldStart` | presenter + rect limits + name field | NAME CARD's field, the phone's own text field laid over the page's so its keyboard comes up with no touch (a web view raises one only inside a touch). The field wider than 30 and taller than 10, inside its box within two points; the box no taller than 160, inside the view. And over the page's own name field: a script run in a content world of the bridge's own, which the page's scripts cannot change, must find at the middle of the field a text input marked `data-foxy-name="1"`, shown, inside a box marked `data-foxy-name-box="1"`, each where the page said within two points; how it is drawn (font, colours, placeholder) is read there too. Refused while Foxy is in the background, and taken down as Foxy goes there (`closeForBackground`) and when the page goes. Never while a native screen is presented over the page: refused before the check and after it, never focused under one (a seed screen is a page sheet, under which a field could otherwise take the recovery words' keyboard), and taken down, the page told, as a seed screen, an alert, the share or export sheet or the scanner comes up. An answer from the check that comes back after a stop or a close lays nothing. What is typed is handed to the page as the page's own field would hand it, cut to the page's number of characters held to 1 to 24 (a card's name, whatever the page asks), one line; a paste goes through the same seed-phrase check as the `clipboard` read's; RETURN is the screen's NEXT; the letter spacing and padding read from the page are held to a field's. Nothing typed is kept or logged |
| `nameFieldStop` | — | takes the field and its keyboard away |
| `notify` | kinds + throttle | two texts only, "Payment sent" and "Payment received", no amounts, one every 3 s at most |
| `somethingNew` | — | SOMETHING NEW's switch (Build 34, NOTIFICATIONS.md): `op` from a fixed list (`first`, `on`, `off`, `status`), anything else refused; `first` and `on` show iOS's own notification question at most once, and say only ok, refused or skip; nothing from the page reaches the relay: the phone registers its own push token with the relay's onion, over Tor, and removes it on `off` (SomethingNew.swift) |
| `reminder` | fixed days | `{ days: 15 }` turns on one local notification fifteen days after Foxy was last in front, `{ cancel: true }` turns it off; any other number of days is refused. `ask: false` never shows iOS's permission question. The notification's words are Foxy's, "You have not opened Foxy in 15 days. A payment may be waiting for you.", and the page supplies none. Made on the phone, sent by nobody; no push and no server |
| `share` | — | the iOS share sheet from the presenter, refused when something else is already up or the text is empty |
| `exportText` | — | the text written to a file of its own in the app's temporary folder (complete file protection) and offered in the share sheet with Copy, Print, contacts, reading list and photos left out; the file deleted when the sheet closes; refused when the text is empty or over 16 M characters, or something else is up. Never the pasteboard |
| `openSettings` | settings url | opens Foxy's own page in the Settings app (`UIApplication.openSettingsURLString`) and no other URL, for a Bluetooth or camera permission refused once, which iOS never asks about again |
| `openCompany` | company sites | opens one of five fixed web addresses in the phone's browser, picked by name (`cashapp`, `strike`, `river`, `flash`, and `foxycard`, Foxy's own page at getfoxy.io/cashucard that the learn-more screen of FOXY CARD opens); the page never supplies a URL. The browser is outside Foxy and outside Tor, so that site sees the phone's own address |
| `inboxOpen` | onion inbox | an onion address with a key Tor makes and discards (`NEW:ED25519-V3`, `DiscardPK`), forwarding to a listener on 127.0.0.1 only; refused unless Tor is up. It accepts one thing: a POST to a path of 64 random bits, with a Content-Length of at most 256 kB, no chunked body, four connections at a time and 30 s to send |
| `inboxClose` | — | ends the address (`DEL_ONION`) and the listener |
| `inboxAnswer` | answer limits | answers a payment that arrived: status 200, 409 or 422 only, and 300 characters of text, to a payment still waiting |
| `reqKeyKeep` | req id + req pub | saves the open or retiring request Nostr inbox key matching `pub` (decoded from the code's `nprofile`) in the Keychain (`foxy.req.nostr.v1`, this device only, capped at 40) for up to 24 hours once a Cashu code naming it is shown; refuses a mismatched pubkey and never returns the secret to the page |
| `reqKeyDrop` | req id | removes that request's saved Nostr inbox key from the Keychain and forgets it from the saved-request inbox when no other open request shares it |
| `reqInboxOpen` | req id + req window | listens over Tor on the saved 24-hour request Nostr keys whose ids are named (up to 40, purging expired keys automatically), from `since` clamped to the last 3 days (24 hours + 2 days NIP-59 backdating), delivering wraps via `_requestPaid` |
| `reqInboxClose` | — | closes the saved-request Nostr inbox; keys stay in the Keychain until paid, expired (24 hours), or erased on Replace Seed / DELETE ALL DATA |
| `nostrSend` | nostr only | a payment wrapped for the receiver's key (NIP-17/59, signed by keys made for that payment and forgotten) and published to at most five `wss` relays their request names, each over Tor on its own fresh circuit; never the open connection. Nothing is asked about a relay (keeper, 2026-11-26), so the relays are held instead: a public name or a v3 onion address only (no IP literal, localhost, one-label or local-network name, no `.onion` that is not 56 base32 characters, no user in the address, nothing outside printable ASCII, at most 256 bytes), the host exactly as written (no bracket, percent sign or empty label, and no trailing dot on an onion, which Tor would read as an ordinary name and have an exit look up), a port, if any, of digits from 1 to 65535, and at most three hosts that Foxy does not ship, counted by host, an onion among them (`NostrDelivery.relays`, RelayOpenTests). An onion relay is `wss`, as every relay and as before 2026-11-26 (the keeper allowed them again the same day), and Tor is the only way to it: `Route.startSocket` refuses an `.onion` while Tor is not running. Foxy also *listens* on relays while a payment request is on screen — see `inboxOpen` |
| `tillKeyMake` | till id | makes a Nostr key for one cashier code (`NostrCrypto.newKey`), keeps its 32 bytes in the Keychain under `till.nostr.<id>` (readable when unlocked, this device only), and answers the nprofile; the id must be 16 hex characters before the Keychain is touched; an id that already has a key gets the same one back |
| `tillKeyDrop` | till id | deletes that code's key and closes its inbox |
| `tillInboxOpen` | till id + till window | listens on at most eight codes' keys for NIP-17 gift wraps (kinds 1059) over Tor, from the `since` the page names (the oldest listened code's start less NIP-59's two days) when it is a number inside the last twelve days, else five days back, closing the previous set first; a code with no key in the Keychain is skipped; each wrap is opened once and handed to the page as `_tillArrived(id, body)` |
| `tillInboxClose` | — | closes the till inboxes; the keys are kept |
| `cashuIdPublic` | seed queue | the ID key's public half (33 bytes) and the delivery key's x-only one (32), derived from the seed at `m/129373'/20'/0'/0'/0'` and `m/129373'/20'/1'/0'/0'`, every level hardened, the ID key's BIP-340 signature (no auxiliary randomness) over SHA-256("foxy-cashu-id-bind-v1" ‖ ID ‖ delivery key), and the recovery key's x-only public half (32, `m/129373'/20'/3'/0'/0'`), which the page sends its copies to and puts in no string; no private key and no chain code is answered |
| `cashuIdSign` | seed queue | NUT-11 Schnorr signatures over 1 to 100 P2PK secrets, each with the E it carried, by that piece's one-time key: d + r₀ or −d + r₀, r₀ = SHA-256("Cashu_P2BK_v1" ‖ x(d·E) ‖ 0) (NUT-28), only where the secret's `data` is the ID blinded by that E (ID + r₀·G or −ID + r₀·G) and it does not ask for SIG_ALL; every E and the shape of every secret are checked before the seed is read, and one secret locked anywhere else signs nothing. No one-time key is answered: with an E of its own choosing the page could take the ID key out of it |
| `cashuIdSignUnblinded` | seed queue | NUT-11 Schnorr signatures by the ID key d itself over 1 to 100 P2PK secrets whose `data` is the ID as it is (its x, either parity), not asking for SIG_ALL: a payment a payer locked to the ID without blinding it, for the one delivery its receiver answered TAKE IT ANYWAY on the card PAID TO YOUR ID KEY; the shape of every secret is checked before the seed is read, one locked anywhere else (a blinded key among them) signs nothing, every signing is logged, and the key is never answered. The page asks first and nothing else calls it; LEAVE IT is the card's default |
| `cashuIdTag` | seed queue | SHA-256("foxy-cashu-id-from-v1" ‖ x(d·peer) ‖ E) for two points the page names: the tag by which a payer proves its ID to a receiver, the same on both sides; nothing private is answered |
| `cashuIdEphemeral` | seed queue | HMAC-SHA256 keyed by the paying key `m/129373'/20'/2'/0'/0'` over "foxy-cashu-id-e-v1" ‖ the receiver's ID ‖ an index (below 2^32) ‖ a locktime: the base one payment's throwaway keys are made from (`to` names the ID, `id` being the request's own); the paying key is never answered |
| `cashuIdInboxOpen` | seed queue + ecash id ids | listens for NIP-17 gift wraps (kind 1059), over Tor, at two relays picked at random, one after the other (the next on a failure or a CLOSED), on the sixteen keys of each UTC day of each ID the page names (`ids`, [index, oldest day], the IDs that can wait first, 6,144 index-days at most; with none, ID 0 on `cashuIdDays`: whole days from 32 back to today, today when none is; the day is the page's `today` where it is within one of the phone's own, and a listen that asks less than the page named, or on a day of the phone's own, never answers "1"), in the REQs `CashuID.listenAsks` packs (one ID alone: always eleven REQs of exactly 48 keys covering the window three days each; several: each three-day group a power of two of them), at most sixteen open at once, each that ends closed for the next while any wait, handing back each ID whose REQs have all ended (`_cashuIdHeard`), the days not asked filled with keys worked out for the REQ from its own secrets and a secret of the day made from ID 0's delivery key (the same REQs all day), each REQ from two days (NIP-59's backdating) before its oldest day, answering "1" only once two relays have each ended every REQ (EOSE) and none was cut short (a full last page, a full page in one second or at its `since`, or wraps too large to read), and handing an ID back as heard only once two relays have ended its REQs whole; and a random 3 to 30 s later, in REQs of 48 of their own at every relay, on the keys of the ANY WALLET ids in `any` (8 hex each, 960 at most), from thirty-two days back, handing the ids back to the page (`_cashuIdAnyHeard`) once every relay opened has ended those REQs or failed, one having ended them; a relay that sends a NOTICE before ending the day keys' REQs, or leaves 30 s (from the first REQ having gone) without ending the next or sending a wrap, is let go for the next; never on the delivery key itself; page by page (500 a page, eight at most, each up to the oldest wrap of the last, `until`), closing the one before first; the delivery key is read on the seed queue and the day keys' secrets worked out there and handed to the inboxes, never to the page; each wrap is opened once, with the key its `p` tag names, and handed to the page as `_cashuIdArrived(body, index)`, with the index of the ID whose key opened it |
| `cashuIdInboxClose` | — | closes every inbox of the ID's, the delivery key's and the recovery key's; the keys are the seed's and nothing is thrown away |
| `cashuIdCopiesOpen` | seed queue + ecash id window | the same, on the recovery key `m/129373'/20'/3'/0'/0'`: NIP-17 gift wraps addressed to it, from the same window, each opened once and handed to the page as `_cashuIdCopy(body)`, and once every relay has ended the read or failed, how many of its REQs were cut short (`_cashuIdCopiesHeard(cut)`, read again by the page where any was); the page asks only after its words were restored, and believes a copy only where this seed made its every E (ECASH-ID.md, Restoring); the key's private half never reaches the page |
| `cardMailLook` | card box | looks once in a Cashu Card's boxes (money its owner sent it for pickup, and the pickup proofs readers leave): NIP-17 gift wraps addressed to the keys whose secrets the page names, worked out by the page from the card's weekly inbox name (CARD-DELIVERY.md), at one relay picked at random, in at most four REQs of at most 48 keys each padded with keys made for the REQ, reaching back no more than 24 days; each wrap opened once and handed to the page as `_cardMail(body)`, the look closed once the relay has ended every REQ (EOSE), answering "1", or "0" where no relay would; the secrets are not the seed's, are not kept, and are wiped once the inbox is made; a second look closes the first, and leaving the foreground closes it |
| `qrBoxAsk` | qr box | asks ONE box of a Cashu Card 3.3's daily mailbox (card33-qr SPEC.md 6.2): kind-1059 events whose `p` tag is the 32-byte box the page names (worked out by the page from the card's printed viewing key V and the day), from `since` (no more than 32 days back), each relay's `until` as the page gives it, at most 500 a relay and at most `most` bytes (2 MiB at the most) in all, at every relay of the phone's fixed list in turn, on one Tor circuit made for this box alone and let go after it; the events come back raw, nothing is opened here (the box's secret never comes here) and nothing is kept. No request names two boxes. A page that had been got at can ask any box: what it learns is what any relay serves anyone |
| `qrNotePost` | qr note | posts ONE note about a deposit this phone made to a Cashu Card 3.3's printed code (card33-qr SPEC.md 3.5, 4.1): the page hands only the day's box (32 lowercase hex bytes) and the inner layer it sealed (the compact `{"v":1,"E","n","c"}`, nothing else, 48 KiB at the most); the phone wraps it to the box from a throwaway key (NIP-44 v2, kind 1059), grinds its `nonce` tag to 20 bits of work (NIP-13), signs it and posts it to the four relays of `QrBox.relays`, each on a Tor circuit of its own, and answers how many took it. A page that had been got at can post a kind-1059 note of its own to any box at those four relays; what it gains is junk in a mailbox, which costs it the work of each note |
| `onionPost` | onion only | only `http://` to a version 3 `.onion` host, with no user, query or fragment, through Tor's SOCKS port and never the open connection; a body of at most 256 kB, an answer cut off at 64 kB |
| `onionOpen` | onion only | the connection to a request's onion opened ahead of its payment (when its pay screen offers PAY, and at PAY): Tor's SOCKS CONNECT alone, the same address checks as `onionPost`, nothing sent on it; a name of 8 to 64 hex characters the page picks, two at most open, each ended after 90 s, and all of them as Foxy leaves the foreground; handed to `onionPost` by that name once |
| `onionDrop` | — | ends a connection `onionOpen` made, by its name, with nothing sent |
| `httpsPost` | mint url | a payment posted once to the web address a request names (NUT-18 `post`, https): the same address checks a mint meets, so never localhost, an IP literal, a single-label name or the `.local` family, and never an `.onion`, which is `onionPost`'s; no sign-in or fragment in the address; a body of at most 256 kB; through Tor on a circuit of its own, or the open connection when the person chose it, as for a mint; never redirected, so a 3xx comes back as itself and is not read as paid; 60 s at most |
| `tapReceiveStart` | offer only | a BOLT11 invoice, a Cashu payment request, or both, at most 4096 characters in all, advertised over Bluetooth by service UUID alone, with no name, code or amount; sent to any phone that connects, which learns no more than the QR code shows (TAP-TO-PAY.md); a batch of writes is answered once, so every write in it must be the one holder's, and one that is not refuses the batch |
| `tapReceiveStop` | — | stops advertising and removes the service |
| `tapPayStart` | tap payer | connects only to a Foxy whose signal is strong enough to mean the two phones are touching (the `nearDbm` cut-off in `TapProtocol.swift`, -33 dBm), accepts only a BOLT11 invoice, and answers it with the four-digit code both phones show; the page pays nothing until the person has seen that code and tapped SEND |
| `tapPayStop` | — | stops searching or connecting |
| `bluetoothAsk` | — | puts iOS's Bluetooth question on screen by making a central manager and answers allowed, denied, off, unsupported or unknown, and the screen moves on whichever it is (iOS asks once per install); scans for nothing, advertises nothing, and lets the manager go once answered. Asked by APPROVE on Foxy's Bluetooth question (`foxy-tor-gate.js`, `askBluetooth`), which comes once on first open right after Terms and Privacy are accepted before home (and remains as the fallback if TAP, RECEIVE, or SEND is pressed while still unanswered); until it is answered the page starts no Bluetooth (`26d-tap.js`, `bluetoothAnswered`; the wallet's `tapReceive` and `tapPay` refuse too) |
| `tapSend` | one link | the payment, written to the receiver over the link this tap already holds, at most 64 KB; refused when that link is gone, and the page then falls back to the request's own transport. The proofs are bearer money either way — anyone in range who could take them off this link could take them off the QR code the screen showed a moment earlier |
| `tapChange` | one link | change back to the payer over the link the payment came in on, when they paid more than they were asked for because no route meant no swap and their pieces could not make the amount exactly. A token, so it goes in its own action rather than through `inboxAnswer`, which is shared with the onion path and clamps to a status and 300 characters. Sealed to the session and padded to one flat size, unlike a payment: a change token's length tracks the number of pieces and so roughly the amount, and a bucketed size would say on a link chosen because it says nothing. Refused when the link has gone, so the page learns rather than believing change went out. |
| `tapChangeKept` | one link | the payer's page saying it has written the change down, which becomes M8. The receiver holds the link open until it comes and will not be retired by NEXT PAYER meanwhile: change is money leaving, and bytes arriving says nothing about money kept — the same reason M6 is the page's word and not the radio's. A refusal is sent too, because the other phone is waiting and "we could not keep it" is something it can act on where silence is only a timeout. |
| `tapAsking` | one link | the receiver's page saying a person is being asked about the payment, which becomes M9. Sent only when both phones are offline: unlocked ecash cannot be settled without a route, so the page puts the question to the person holding the phone, who takes longer than a swap. It carries nothing — not the amount, not the reason, nothing about who is being asked — and decides nothing; M6 is still the answer. What it buys is the payer's clock and the payer's screen: twenty seconds of silence in the middle of handing money over reads as a broken app. The payer honours one and ignores the rest, so it cannot be used to hold a link open. |
| `tapChangeDue` | one link | the receiver's page saying this payment owes change back, told the moment the amount is read rather than when the change exists. It sends nothing and decides nothing: it only stops the link being retired while the swap that makes the change is still at the mint. The link's own teardown is two seconds and the mint took three and a half, so the guard that protects the link was being set after the link had gone — the change was made and had nowhere to deliver. Resolved rather than refused with no live receiver: the page must not be made to care about the radio. |
| `tapQuote` | one link | the payer's page quoting its bitcoin price and the sats it makes of a dollar amount, which becomes M10. A receiver with no route has a price that may be hours old, so it asks in dollars and leaves the conversion to the phone that has a current one. Nothing moves on this: it is a number for a person to agree to, and until they do the payer still holds its sats. The receiver does not have to trust the figure — it is shown the sats and told how the payer's price compares with the last one it saw itself, and that comparison is its own arithmetic. The same message also carries the question asked before a payment (`intend`) and the payer's word that it paid the receiver's invoice over Lightning (`paid`, the last sixteen characters of that invoice): neither moves money, and the receiver asks its mint rather than believing the second. |
| `tapTerms` | one link | the receiver's page agreeing that price and sending the request, now in sats, which becomes M11. It carries a payment request exactly as the offer does and is padded the same way. This is the message that ends the price leg; the payment that follows is the ordinary one. |
| `shakeStart` | shake flag | sets a flag: while it is set, a shake the system recognises (the shake-to-undo gesture, heard by the host controller) is told to the page as a `shake` stage, and the page presses TAP itself, subject to every rule the button has. No sensor of Foxy's own, nothing over the air; cleared when the page goes |
| `shakeStop` | — | clears it |
| `awake` | screen only | holds the screen lit (receive, tap and gate screens); dropped when Foxy leaves the foreground |
| `cardBegin` | card session | opens the phone's NFC sheet with one line of the page's text on it (one line, printable, 120 characters). One session at a time: a session left open is closed first. Answers when a card is there, or why not; iOS ends it after a minute, when the sheet is dismissed, and when Foxy leaves the foreground |
| `cardSendMany` | card session + card commands | several commands sent to the card back to back on the phone's own card queue, their answers back as hex in order: up to sixteen, or thirty-two where every one is a read. Carried only after the applet has answered that it was chosen, never the choosing, and only these: the reads (0x01, 0x10, 0x16, 0x17, 0x19, 0x1A), a payment's outputs (0x23), its change made (0x26) and put on as pieces (0x27), a LOAD (0x30) and a keyset's keys (0x38 with P1 = 1 or 3); never a PIN, an owner's command, a signature, a limit, a record or a reset. Any one other than those, or a list with anything but text in it, refuses the whole list with nothing sent. Each is checked again just before it goes, and none goes once the card was looked for again. It stops after the first answer that is not 9000, so a list can never try a PIN, or anything else, more than once. Nothing sent or answered is kept or logged |
| `cardSend` | card session + card commands | one command to the card and its answer back, as hex. Carried only if it is the command that chooses Foxy's own applet by its whole name, or one of that applet's thirty-one instructions the page uses, after the applet has answered that it was chosen; anything else is refused with nothing sent, so a page that had been got at cannot talk to a bank card or a passport held to the phone. Nothing sent or answered is kept or logged: one of the commands is the card's PIN |
| `cardSay` | card session | changes the one line of text on the sheet, under the same limits |
| `cardAgain` | card session | the card left part way through: the open sheet looks for a card again, with one line of the page's text on it, under the same limits. Answers when a card is there, or why not. The applet must be chosen again before any of its instructions is carried |
| `cardEnd` | card session | closes the sheet, with a word or with a reason; also how the page takes down a sheet still waiting for a card |
| `cardTapReady` | — | the page's word that it can take a card's tap now (its `_cardTapped` is up): a tap the phone is waiting to tell it is told at once rather than at its next third-of-a-second ask. It carries nothing and moves nothing; the lock, the cover and a return not yet told hold the tap as before. Answers `ok` |
| `cardAuthNonce` | card session | sixteen random bytes made on the phone (`SecRandomCopyBytes`) for the card held to sign when it proves its key (AUTH), in this tap, for the card that gave its key in it, in an open session; refused otherwise. Kept for that tap and used once: the phone takes an AUTH as proof of the card's key only over these bytes, never over bytes the page chose, so a proof recorded once proves nothing again, and only a proof in the tap itself lets the holder's numbers be kept at the claim. Nothing else is in the answer |
| `cardOwnerNeedsProof` | — | read only: whether a read of the card whose key the page gives (66 hex characters, 02 or 03) that asks no proof of its key should ask it after all: yes where the phone keeps no unit, mint, budget or switch for that card and it has not proved its key in this tap. Changes nothing; it only decides whether a withdrawal's read spends a second on the card's proof, and every rule of what the owner key signs still holds |
| `cardTimes` | — | a test build's time for each command of the last card session, once, then forgotten: each command's instruction byte, first parameter, status word, the tag's time in ms and whether the answer was work, a "not yet" or a "keep holding" (Foxy/Flashcard/CardTimes.swift). Never any command's data or any answer's: no PIN, key, secret, signature or piece. A shipped build (the App Store's) times nothing and answers `off` |
| `cardOwnerKey` | seed queue | the owner PUBLIC key for one card, as 130 lowercase hex characters (`04`, X, Y of a P-256 key). The private half is derived from the seed and the card's public key, which the page gives as 66 hex characters starting 02 or 03; anything else is "bad request" before the seed is read. The page gives the answer to the card at set-up. No counter moves, and the same twelve words derive the same key on a new phone, so that phone is the owner of the same cards. Only the public half is ever answered |
| `cardOwnerSign` | seed queue | an ECDSA signature (P-256, SHA-256, DER, lowercase hex) by that owner key, and nothing else, over `CashuCard/` and a label, a 16-byte nonce and a value. Only seven labels are signed: `change-pin`, `set-limit`, `set-owner`, `set-card`, `load`, `reset` (the owner gives the card back to what it was in its packet, which needs no money on it) and `refresh` (a block header is the time), each with the shape of value its card command takes (a PIN of 4 to 8 digits; a limit of 4, 8, 12, 13, 17 or 18 bytes: the day's, the one payment's, the no-PIN allowance, the rollover budget from 1 to 30, the rate, the no-PIN window's switch 00 or 01; a 65-byte key beginning 04, alone or with an 80-byte Bitcoin block header after it, the anchor of the card's clock, and either with the 16 bytes that check the owner's c after it; an 80-byte header, or the header and 01 for REFRESH's back form; for a reset nothing, an opening's number, or an 80-byte anchor; a card record of 100 + L bytes, L from 1 to 77, or of 103 + L with the card's design after the mint; nothing at all). Anything else is "bad request" before the seed is read: a lock (`lock`) and a time (`time`) cannot be asked for, and no label is the start of another. A page that had been got at can ask for a signature for any card whose key it knows. A nonce comes only from a card held to the phone, and a signature is good for that nonce, in that tap, and no other, so it needs the card held to the phone. Every label but `load` signs only against the keeper's yes, given before the card session (`cardOwnerApprove`, below), and uses it up: the same bytes for `change-pin`, `reset` and `set-owner`; the mint, and the unit where it was named, for `set-card`; the figures chosen for `set-limit`, each at the number the keeper was shown and in the unit the card counts (cents on a card of 1.23, else its record's unit as its GET_CARD answer in this tap said it), every other figure in the value the card's own as its GET_INFO answer in this tap said it, or, where a lift is kept for the card and the card is seen lifted, as it was before that lift. Three things sign with no yes because they change nothing the keeper chose: a 17- or 18-byte limit whose rate is within half and twice of the rate the card said to its owner's grant in this tap, whose budget and no-PIN switch are the card's own as its GET_CARD answer in this tap said them, and whose day's, one payment's and no-PIN figures are the card's own, or on a bitcoin card figures the keeper set in dollars re-pegged within half and twice of the sats they were set at (kept in the Keychain, `foxy.card.pegs`, at the keeper's yes or, at the claim that gave the card this phone's own owner key, from the set-up's SET_LIMIT_PIN of a card that proved its key in that tap (each figure 0 to 999,999,999, a rate 100 to 20,000 sats a dollar), let go at a reset this phone signed); REFRESH for the card held, which said in this tap that it has an owner; and a record at the mint and unit the card's own record, read in this tap, names. A card that says in the tap that it has no owner is signed no limit for that: its answer proves nothing, and a card of 2.3 takes its first numbers under its own PIN at its set-up (SET_LIMIT_PIN), before it is claimed. These are looked at before any yes, so none uses up a yes given for the tap's own command. A yes that named a lift (`lift`: a withdrawal, a swap, a renewal, a reset or transfer of a card with money, a per tap limit that recuts) signs, in its session, a limit to 0 for the day's and the one payment's with the no-PIN allowance as the card said it, on a card that said it has a limit, one at a time: once signed the card is held to be lifted, and a second lift is none until it is put back. What the limits were is kept in the Keychain (`foxy.card.lifts`) for that card; no second lift is signed over it unless the card is seen holding those figures again; and the set-limit carrying exactly those figures (the day's, and the one payment's where it had one) signs to a card seen lifted, in that tap or a later one, until a GET_INFO answer shows the card holding them (then the record goes; never on what was signed, nor on another answer) or the keeper chooses a limit (which drops it). The card's own answers are taken only as the session carried them: its key (GET_KEY), without which no owner's command but a top-up is signed in the tap, and nothing is signed for another card; its limits from GET_INFO at 42, 43, 51, 55 and 57 bytes, the limit on one payment of a quick card only after the owner's grant was answered in the tap (before it the card says 0); 29 and 30 bytes give the day's alone, and only from a card before 1.3. A move to another mint the keeper said yes to (`keep`) is kept in the Keychain (`foxy.card.moves`) for its card until the card takes the record it signs (SET_CARD answered 9000 in the tap that signed it), which may be a later tap: a record signed but never taken (the card left first) is signed again at the next tap. SWITCH TO under ADD FUNDS, which tells an empty card this phone's mint in the tap that writes the funds, asks that yes first, kept the same way. A record (`set-card`) is signed only when the key its money goes back to is this phone's own: the request names the lock-key index (`refundIndex`) and native derives the key again from the seed; any other key, none, or no index is "Nothing was changed on the card.", whatever the mint and unit. Nothing is asked during a tap: the phone's alert would sit under the card sheet. A new owner key for `set-owner` (its first 65 bytes, where a header follows) must be a point on P-256, not only 65 bytes beginning 04, or it is "bad request" before anything else. What such a page can still have signed with nobody asked is a top-up; a limit needs a tap on the alert. The owner key and the seed are never in an answer |
| `cardOwnerC` | seed queue | a card's c from the words (Cashu Card 2.3). s = HMAC-SHA256(the seed, `CashuCard/c` ‖ 00 ‖ the card's key) is made here and never answered. With the card's PIN key and the card key's BIP-340 signature over it (checked here, so s is never sealed to a key the page chose), and only for the card held in this tap (its GET_KEY): s sealed to that PIN key (an envelope only the card opens) and the sixteen bytes that check it. With a c the card gave back: which n from 1 to 256 makes it, or 0 (a c not from these words). With an n: that c, no card needed (a phone restored from the words works a card's c out again; the keychain's copy, `cardSecretKeep`, is a cache of it). A page that had been got at learns a card's c for an n, which it learns from the card anyway: the keys of that card's dates, which tie its spends together; it moves no money by itself |
| `cardOwnerApprove` | seed alert | the keeper's yes to one owner's command, asked at the screen where it begins and before any card is held up: the phone's own alert, its words built from the approval itself (the command; the card, where the page names it; the mint and unit for `set-card`; which limits for `set-limit`, each with the number it is set to, in dollars for cents and in sats for sats; never the PIN), then for `set-owner`, `set-card`, `change-pin` and `reset` Face ID or the passcode with a context of its own, so neither a seed already unlocked nor the seconds after an unlock stand in for the keeper. `set-limit` asks the alert alone, and `load` is asked nothing ("bad request"). Every card question's yes takes no tap for 0.6 s after its alert is up, and every card question is refused for 10 s after one was answered no or not at all. One question at a time; no answer in 50 seconds is a no. A yes lasts for the next card session or 90 seconds, whichever ends first, and is used up by the signature it allows; a yes that names a lift (`lift: true`, with `reset`, `set-card` or `set-limit`, the last with no figures for a withdrawal alone) is said in the same alert and kept apart, as a lift's yes that lasts the whole session it is for; a move (`keep`, for one named card) is kept in the Keychain until the card takes its record. What stays trusted: the number a limit the keeper typed is turned into (dollars to sats at the phone's price, sats to cents at the card's rate) and the rate a 1.23 card is written at come from the page, and the alert shows the number that results; a record's design and time key, and its unit where the approval named none, are the page's; the card's own answers are read as the page reads them, and a page can choose which card command it sends |
| `cardSecretKeep` | card secrets queue | a card's secret c (32 bytes), kept in the Keychain (this device only, never in a backup) under the card's key, beside any kept for that card before, the newest last, at most 64 for one card; with the refund key the card's record named. Nothing is read from the seed and nothing is derived: c works out the card's keys of each date (P + t·G and R + u·G), which tie a card's spends of one date to each other; it moves no money by itself. A take-back after a date is signed with r + u, so it needs c as well as the words. A page that had been got at can keep a wrong c, which only makes the page's own work out of keys fail: the page holds every c it keeps to the card's own keys first (GROUP_KEYS), and every write to a card to them again |
| `cardSecretRead` | card secrets queue | the secrets kept for one card, with their refund keys, newest last. What a page that had been got at learns from it is the keys of every date of the cards this phone set up: which spends at the mint are those cards' |
| `cardViewKey` | card view keys queue | a Cashu Card 3.3's viewing key v (32 bytes), with the V it opens: kept (`keep`, in the Keychain, this device only, one a card under the card's key), read back (`read`) or wiped (`wipe`, at a reset, a hand-over or the card taken off this phone). The page holds v to the card's printed V before it keeps it. v reads the notes payers post about money sent to the card's printed code and spends nothing: the card's claim key never leaves the card. A page that had been got at learns which deposits went to the cards whose v this phone keeps |
| `storePut` | store batch | one batch, `{gen, seq, ops}`, taken only as the next of the page that is loaded (a gap or a page never started stops the store taking any more, and nothing gated is sent); its shape is checked before anything is taken, and the strings are written exactly as the page holds them, never a keychain secret and never the words an old install kept in the page. Answered to nobody: the page hears that its writes are on disk |

Free at the store's door. Once the wallet runs on the native store (it does not yet), every action passes one rule on its way to its handler: nothing another party can act on leaves until every write the page made before it is on disk (`StoreGate`). The page stamps each message with the number of its last batch, and an action waits until that batch is durable, first in, first out. These actions are free of it, because their effect stays inside this phone and promises nothing to anyone (`StoreGate.free`, held to this table by FoxyTests, and to `tests/fixtures/native-store.json`):

| action | why it need not wait |
|---|---|
| `awake` | keeps the screen lit |
| `biometric` | asks for the face or the passcode |
| `clipboard` | reads the pasteboard into the page |
| `counterReserve` | advances a native counter, which is durable before it answers |
| `counterReserveAt` | advances a native counter, which is durable before it answers |
| `counterSnapshot` | reads the native counters |
| `covered` | a nudge that the page has the screen to itself |
| `fieldLog` | reads the LOGS screen's lines back |
| `fieldLogClear` | forgets the LOGS screen's lines |
| `isDebug` | reads whether this is a Debug build |
| `log` | a line for the console and the LOGS screen |
| `p2pkPubkeys` | reads public lock keys |
| `p2pkReserve` | advances the native lock-key index, durable before it answers |
| `nameFieldStart` | lays NAME CARD's field of the phone's own over the page's |
| `nameFieldStop` | takes NAME CARD's field away |
| `previewStart` | shows the camera inside the page |
| `previewStop` | takes the camera away |
| `scan` | opens the camera and reads a code into the page |
| `seedStatus` | reads whether a seed is saved |
| `shakeStart` | arms a shake of the phone |
| `shakeStop` | disarms a shake of the phone |
| `storePut` | the store's own batches |

Every other action is gated. While anything is held, every later message waits behind it, free or gated, except `storePut`, `log` and the haptics. A held action is answered as refused before sending ("Foxy could not save to this phone, so nothing was sent.") half a second before the page's own deadline for it, and whenever the store cannot save; the page reads that as never sent. The page is never started without the store, so the gate is always in force.

Two things the table does not check, and does not pretend to: each action's own
argument checks (`FoxyTests/NativeSeedTests.swift` and `CounterRangeCheckTests`
cover those), and Face ID or the passcode, which `SeedVault` enforces on the read
itself rather than at the bridge.

What bounds the bridge:

- **The words never cross the bridge, in any build** (`SEED-HANDLING.md`). No
  action answers them, and only `seedMigrate` takes them
  from the page:
  - **Native makes, shows and takes the words.** A new seed's words are made
    in Swift (`seedCreate`: 128 bits from `SecRandomCopyBytes`, the bundled
    wordlist used only if its SHA-256 is the pinned one). They are shown on
    Foxy's own screen (`seedShow`, with the verify quiz; it answers only
    whether the quiz was finished), and typed on its own screen (`seedEnter`),
    which holds them under a random 128-bit id, two at most, until adopted,
    forgotten, or the unlock, the page or the foreground goes. The seed screens
    hide the words while the screen is recorded or shared, and close when Foxy
    goes to the background, so none is left over the PIN lock.
  - **`seedMigrate` never replaces a seed.** It is the one-time move for an
    install whose page still holds words from before the keychain. It takes
    only a BIP-39 phrase and writes it only where no seed is saved, and before
    it writes it asks, as a replace does: the iOS alert "Save this wallet's
    seed?", and after its yes Face ID or the passcode. A no changes nothing and
    leaves the window open for the next launch. It was the one way into the
    seed that asked nobody. Otherwise it answers `same` or `different`,
    changing nothing and asking nothing, and it never answers words. It writes only inside a one-time window
    (`SeedMigrationWindow`): an install that had page storage before this
    launch, until its first answer or until a seed is made or found saved.
    Closed, it still compares with a saved seed, and
    only with no seed saved does it answer "no migration here", so a script in
    a fresh install's page cannot plant words it knows before the wallet makes
    its own.
  - **Replacing or deleting the seed** (`seedAdopt`, `seedWipe`) asks the iOS
    alerts "Replace this wallet's seed?" and "Delete this wallet's seed?", one
    seed change at a time, and sets the counters aside once the keychain has
    changed. The Replace alert warns that whoever gave the words can take
    everything the wallet receives, and after its yes iOS asks for Face ID or
    the device passcode, which a pasted lure cannot
    supply. Deleting asks the same after its yes.
    A wipe checks the seed is gone before it moves the counters, and
    always makes a new seed: the page's `seedDelete`, which left none, let a
    script delete the seed and then write words of its own.
  - **Native owns the NUT-13 counters** (`foxy-counters.json`, `STORAGE.md`).
    Secrets are derived in Swift (`Foxy/Keychain/NUT13.swift`, libsecp256k1
    from its signed tag) only for a range reserved and written first
    (`counterReserve`, or `counterReserveAt`, which refuses a range already
    issued or starting more than 100 past the counter), or for a restore
    (`restoreSecrets`): for the saved seed, ranges ending at most 1,000 past the
    keyset's next counter, and for typed words, contiguously from 0 up to
    20,000 counters per keyset; adopting them raises the counters to 1,000 short
    of the furthest range served, the end of a scan's last batch with a
    signature. A script that walked the typed words far past the scan during a
    restore can push the counters past a gap no restore crosses.
    A `00` keyset's counter is kept by its derivation index, so a second id
    that derives the same path reaches the same counter and window.
    `counterAdvance` moves a counter at most 100, or to what a
    restore served; `countersImport` answers once per install; the file holds
    256 keysets. An early `seedSecrets` action, which answered any counter, is
    gone. The BIP-39 seed is kept in native memory until the unlock is
    forgotten, the page goes, Foxy goes to the background, or the saved seed is
    written or deleted. Put away, it serves the top-up that runs then and is
    dropped when that is over, twenty seconds at most; a return ends it at
    once (`SEED-HANDLING.md`, `SeedVault.putAway`).
  - **What it does not stop:** a script in the page can still reserve
    counters and receive their secrets, which is enough to spend outputs made
    from them, and can open the seed screens, whose read of the words needs
    Face ID or the passcode, and it can still draw a look-alike of a seed
    screen or ask the person to type words it supplies; what it cannot draw is
    the iOS sheet with the page pushed back behind it and the material lock bar.
    `seedMigrate` writes only in its one-time window on an install that had page
    storage before this launch. `same` or `different` tells it only whether a phrase it already has
    is the saved seed. It cannot read the words, replace a saved seed without
    the person's yes and passcode, lower a counter, push one out of a restore's
    reach, or collect secrets for counters far ahead of the wallet's. What
    remains, by design: the secrets of the next 1,000 counters of each keyset,
    the restore window a restore of these words looks across, and so enough to
    take what the next 1,000 outputs of a keyset receive if a script keeps them.
    A stronger design would serve a restore's secrets only for outputs the mint
    has signed.

- **It answers only the staged page's main frame**, with the security origin
  `foxy-app://wallet`, scheme and host both. A subframe, or any other origin
  (a `file:` page included), gets nothing.
- **Native questions come one at a time.** Allowing a host, replacing or
  deleting the seed, and continuing without Tor wait in one queue of iOS
  alerts, so none is drawn over another; one gone without an answer is a no. A
  second seed change (a create, migrate, adopt or wipe) while one is waiting is
  refused. A replace waiting on its alert gives up after two minutes, as a no,
  and takes the alert down.
- **Navigation is locked** to the `.html` files of the app bundle's `Web/`
  folder, at `foxy-app://wallet`, and the blank page a stopped
  session is left on (`WebSchemeHandler.allowsNavigation`).
- **The page's address is a fixed name, served by the app.** `WebSchemeHandler`
  (`Foxy/WebStore/`) answers `foxy-app://wallet/…` from the bundle's `Web/` folder
  (read-only and sealed with the app's signature; build 4 stopped copying it into
  the caches at launch) and nothing above it, each file read off the main thread: GET only; no port or user in the address; no `..`, no
  encoded slash that climbs out, no link that points out, no hidden file (the
  page hash leaves those out), no folder. Everything else is refused with no
  body. It was a file URL before, and WebKit keyed the page's storage by an
  origin the app does not control; once, after an install, the page opened an
  empty store beside the full one. The scheme is answered inside the app and
  never reaches the network, so the content rule list and the dead-end proxy
  below are unchanged and still cover everything else.
- **The store before the page runs** (`StoreLaunch`, `WebStore.look`). The
  wallet's store is the app's own file; the page is never started without it,
  and never while the phone is locked. WebKit's stores, where older versions
  kept the wallet, are read from copies with SQLite, never through a page,
  never in place and never written. When one still holds money, or anything
  that may be money, or cannot be read, the launch stops with nothing changed
  in either store and says how to move the money out with the previous
  version: the page never starts as an empty wallet beside a full one. When
  none does, the new file is made with their on-chain address records and
  nothing else of them, so an old address paid later can still be claimed with
  its key.
- **One address opens Foxy from outside, and none of it reaches the page.** A Foxy card
  answers as an NFC tag carrying `https://getfoxy.io/card`, the same on every card
  (`CARD.md`, *Tapping a card to open Foxy*). A build signed with
  `tools/flashcard.entitlements` has the Associated Domains entitlement for that one
  domain, `applinks:getfoxy.io`; one built without that file has none, and a card then
  opens the site's page in Safari. What the entitlement lets the system do is hand Foxy a
  URL on that domain when one is opened, for the paths the site's association file lists
  for the app, whether the opening is a tap on an NFC banner, a link in a message, a web
  page or a QR code. It lets the site do nothing more: it cannot read, call or change
  anything in the app, and it is no URL scheme the page could be driven through (Release
  registers none, and the Debug-only `foxy://` link is compiled out of it).
  - **Foxy decides what the address is.** `CardAddress.isCard` reads the URL as it was
    handed over: `https`, the host `getfoxy.io` and nothing else of the authority (not
    `www`, not a subdomain, no user, no port), the path `/card` or `/card/`, and nothing
    after it but a query or a fragment, which is ignored. Anything else is dropped without
    a word, so a path the site added to its association file later would arrive and be
    dropped. SwiftUI hands a universal link over as a URL (`onOpenURL`), and a browsing-web
    activity is taken the same; an app with a scene is not handed a link through the app
    delegate's `application(_:continue:restorationHandler:)`, so nothing is added there.
  - **The page is told a fixed message.** One native-to-page call,
    `window.FoxyWallet._cardTapped()`, with no argument and nothing drawn from the URL:
    the query, the fragment, the path and the host stay in Swift, which keeps and logs
    none of them. It is made the way `_resumed` and `_privacy` are, by
    `evaluateJavaScript`, and does nothing on a page that has not put it on its wallet.
    So nothing a link carries can name a screen, an amount, a recipient or a mint; that
    is the difference from the Debug-only `foxy://` link, whose parameters do reach the
    page.
  - **The page decides, and by default does nothing.** `cardTapRule` says act, keep or
    ignore for what is on screen: act from home and from the screens where nothing is in
    progress, keep (a minute, no more) while Foxy is locked or starting, and ignore in any
    payment, any amount being typed, any card flow, and under anything drawn over the screen,
    including a screen added later that nobody has named. What it does when it acts is
    what MENU > FOXY CARD does: a screen and the phone's card sheet, which reads a card
    only if one is held to the phone.
  - **Order matters for the lock.** The page puts the call on its wallet only after it has
    decided whether it is locked, and the phone tells the page of a return from the
    background before it lets a card through (`CardTapDelivery`), so a request is not
    taken in the gap before a lock is raised. A launch from the banner is held until the
    page is up and answers.
  - **A tap makes no request.** iOS fetches the site's association file through Apple's
    servers when the app is installed, not at a tap, so a phone that has Foxy reads a card
    and opens Foxy without asking the site anything. A phone without Foxy opens the page in
    Safari, which asks the site, outside Tor, as any browser would; that is the
    reader's browser and not Foxy.
- **Notifications**: the page names a kind, `sent` or `received`, and the
  words are Foxy's: "Payment sent" or "Payment received", titled "Foxy". Any
  other request is refused, so a script cannot write its own banner, and no
  amount reaches the lock screen. With previews hidden iOS shows only "Foxy".
  At most one every three seconds.
- **The reminder**: the page may ask for one local notification, `reminder` with
  `days` 15, fifteen days after Foxy was last in front, and cancel it. The words
  are Foxy's, "You have not opened Foxy in 15 days. A payment may be waiting
  for you.", the title "Foxy", and no amount or name. The phone replaces
  it each time Foxy comes to the front or goes away, and a Debug build may
  shorten it for a phone test. It is made on the phone; there is no push and no
  server. The page asks only with an Ecash ID in use: the reminder is on at once
  where notifications are already allowed, and otherwise asked once.
- **PASTE asks iOS every time.** Every PASTE in the page (home, SEND, BANK
  ACCOUNT, the card's, PASTE AN ECASH ID, history's, an ecash token on SET
  AMOUNT) reads through `clipboard`, the phone's own read of the pasteboard,
  so iOS shows its "Allow Paste" prompt and the person's ALLOW is the consent.
  The read answers a clipboard holding a seed phrase as an empty one
  (`SeedPasteboard.forPage`; loosely too, `SeedPhraseShape`: ten or more list
  words within any 40 (a list word, its four-letter prefix, or one letter off one), in columns, under labels, mistyped
  or interrupted), and the page waits up to a minute for the answer. One PASTE
  is read at a time, and its answer is dropped if the screen changed under it.
  WebKit's own ways into the clipboard are closed to the page by a script run
  before any of the page's, in every frame (`PagePasteGuard`):
  `navigator.clipboard.read`/`readText` refuse and cannot be put back,
  execCommand runs only `copy` (`paste` and every other command does nothing), and a paste into one of the page's text
  fields that looks like a phrase is stopped before the page hears of it.
  Foxy's near-invisible system paste control laid over the page's button, with
  its placement checks run in a content world of the bridge's own, was removed
  (the keeper, 2026-11-24): two red teams and a validation in WebKit found ways
  past every check a page script can be measured by, and it broke after Face ID.
- **No system Paste and no drop in the page** (the keeper, 2026-12-03, "A";
  `NoSystemPaste.swift`). The clipboard reaches the page only through
  `clipboard` above, in every window of every frame, whatever way a frame or
  field got in. Three native layers: the page's web view (`FoxyPageWebView`)
  refuses every paste action (long-press Paste, Command-V, Paste and Match
  Style; the edit menu built for it has none); WebKit's content view under it,
  which UIKit asks, refuses the same and refuses drops (its class's public
  UIKit methods replaced, for Foxy's web view only); and WebKit's own Paste
  callout for `navigator.clipboard.readText`/`read` and `execCommand('paste')`
  is switched off (`DOMPasteAccessRequestsEnabled`, set by name like
  peerConnectionEnabled), so a frame's first window is refused at once with
  no callout to tap. NativePasteTests proves each against a plain web view
  that pastes, shows the callout and takes the drop. ADD A MINT's address,
  SEND > TYPE and CONTACTS' search have their own PASTE through the bridge.
  Not proved in the simulator: a person's real tap (simulator input access
  was not granted to the test run; the callout is shown absent and every
  "Paste" on screen pressed by accessibility), and Command-V from a real iPad
  keyboard (the action it sends is tested). Both are on the phone list
  (DEVICE-TESTS.md, J4). The NAME CARD field is the phone's own UIKit field
  and keeps its Paste.
- **Sensitive copies** (tokens and the like) go to the pasteboard device-only,
  with a 120-second expiry.
- **`mintRequest`** accepts only `https`, or `http` to an `.onion` host, and
  refuses IP literals and local names. Redirects meet the same rules and never
  go to another host. Only `GET` and `POST` are sent. Every native request
  stops reading an answer at 4 MB, as it arrives, and one whose declared
  length is larger is refused before its body.
- **Two things listen, and only while a payment request is on screen** *and
  Foxy is in the foreground*. The onion inbox is one. The other is
  `Foxy/Nostr/NostrInbox.swift`, opened by the same `inboxOpen` action: up to
  three `wss` connections to public relays, each over Tor, subscribed to
  messages for a key made for that one request. A relay therefore learns that
  somebody is waiting for a payment, and the times it holds the socket open,
  though not who or how much. This document once said Foxy listened on no relay,
  and `tests/bridge-matrix.js` did not catch it because it
  reads only each handler's own body and the relay half is a function further
  in. The onion inbox is opened
  at the keypad, closed a moment after the screen goes (`syncInbox`), and ended
  outright when the app leaves the foreground (`closeInboxForBackground`, beside
  Tor leaving the network). It used to survive a background, so an address
  whose listener iOS had taken away could stay published with a request naming
  it still on screen — a dud QR rather than a leak, but the address is meant to
  last as long as the screen and no longer. The page forgets its side on the
  way back (`inboxWake`) and opens a fresh one. Everything about it is written
  to survive someone who knows it is there.
  - It binds to `127.0.0.1`, which is what keeps it off the network; Tor
    forwards the hidden service to that port. `acceptLocalOnly` is *not* that
    — it means the local link, and with it set the listener refused loopback
    connections without ever saying so (found with two simulators).
  - Any app on the phone can reach a loopback port, so the request's path
    carries 64 random bits and the path is checked **before** the method: a
    caller without it is answered 404 and learns nothing else about what is
    listening.
  - What is read is bounded before it is believed: at most 32 connections at
    once, an 8 kB head, a `Content-Length` of at most 256 kB refused *before*
    its body arrives, no chunked bodies and no other method than `POST`, a
    connection that has not sent a whole head to the right path in 5 seconds
    loses its place, a payer that stalls loses its slot after 30 seconds, and a
    page that has not answered in 100 seconds answers 504 for it. With every
    place taken, the oldest connection that has sent no head gives its place
    to the newcomer; a connection with a head is never the one let go. Four
    places used to be all there were, so another app holding four silent
    connections kept the payer's out for thirty seconds at a time. The
    address's own opening, Tor's answer and the deadline on both are read and
    written on the main queue alone.
  - What arrives is a claim, not an instruction. It must name a request open on
    this phone right now, at the mint that request named *and* the mint this
    wallet is connected to, in sats, with at most 500 proofs, each of a shape
    Foxy can read, totalling at least what was asked; its memo is cut to 200
    characters. Nothing in it chooses a mint, a URL or a destination. The
    proofs are then redeemed at the mint over Tor, and the mint is what decides
    whether they were real.
  - The answer says only whether the redemption worked: one of three statuses
    and 300 characters (`inboxAnswer`).
- **A host Foxy has not used needs an Allow** in an iOS alert before the first
  request to it (`HostApprovals`). Otherwise any script that ran in
  the page could send what the page holds (its proofs and, before the seed left
  the page, the seed) to an address of its own over Tor, silently. Approved
  without asking: the six mints in `HostApprovals.builtIn` and any host under
  one (the mints Foxy lists by default, the default mint `forge.flashapp.me`,
  and the ones that were on that list once, two of them test mints),
  Foxy's own site `getfoxy.io` by its exact name only (`HostApprovals.ownSite`,
  `isOwnSite`, for ASK FOXY's questions; a name under it, a future subdomain or a
  dangling record, is asked about like any other host),
  the two block explorers a card's clock is fetched from, at their onion
  addresses and, when neither onion answered, by their ordinary names through a
  Tor exit (`HostApprovals.explorers`; the page asks them on its own, with nobody
  adding a mint, and each only learns that some Tor client asked for the newest
  block of the Bitcoin network, which is public),
  any host under one of those or under a host the person allowed (a
  lightning address's callback on its own subdomain), and the mints and contact
  domains a wallet already had the first time a version with approvals ran,
  carried over once. A carried host approves only itself: the list comes
  from the page, and a carried `co.uk` used to approve every name under it.
  Hosts carried by an earlier version were stored with the allowed ones and still
  cover their subdomains. Approvals are kept in the
  keychain, this device only, not UserDefaults, which goes into backups and
  would list the mints and payment domains the person uses. Smoke check 25.
  This stops a script; it does not stop native code already inside the process.
- **Two ways out do not ask.** `onionPost` and `nostrSend` take no Allow:
  they rely on checks of the payload's shape and on size caps instead (the
  action table above), not on `HostApprovals`. A payment request's relays are
  not asked about either (keeper, 2026-11-26: the alert's words were a mint's
  and a website's, and paying another wallet would stop on it): each is a wss
  public name or a v3 onion address, never the phone's own network, at most
  three hosts Foxy does not ship per request, each reached only over Tor on a
  circuit of its own. Mints and websites still ask. And a page that had been got at can
  melt the wallet's money to an invoice of its own through a mint it already
  uses, with no new host at all. So approvals stop a script sending what the
  page holds to a web host of its own; they do not keep the money safe from a
  page running hostile code.
- **`unprotected`** can be turned on only by a tap on an iOS alert (§4).

There is no account. No server holds money, words or keys. The one server on
Foxy's side is the beta reports collector, an onion service that only beta
builds send to, over Tor, with step timings and no money (`DIAGNOSTICS.md`).

---

## 2. Assets — what an attacker would want

Storage keys were renamed from `flash.*` to `foxy.*` by a one-time schema
step in `foxy-wallet.js` (`SCHEMA_STEPS`).

**The seed.** Twelve BIP39 words, 128 bits of entropy from
`SecRandomCopyBytes`, made in Swift on the device. It is kept in the iOS
keychain, this device only. With Face ID on it is `foxy.seed.v2` and every read
needs Face ID or the passcode; a new install starts with Face ID off, in
`foxy.seed.v1`, which only the phone's own lock protects, until the person turns
it on (§7). The page never holds it: native keeps only the BIP-39 seed made from
the words,
in its own memory, while the wallet needs secrets (§1). It is created at first
launch, before any proof exists. Everything else is derived from it. Whoever has
it has the wallet.

**The proofs.** `foxy.cashu.proofs.<mint-url>`, in the web view's storage. In
Cashu these *are* the money — bearer tokens, not a claim on an account.
Copying them is stealing them; losing them is losing the balance, and the seed
alone does not always recover them (see §6).

**The transaction log.** `foxy.cashu.log`, plus `foxy.txmeta` for notes.
Amounts, timestamps, mints, and free-text notes the user wrote about what a
payment was for. Not money, but a complete picture of the user's financial
activity.

**Network position.** Which mint the user talks to, when, and from what IP.
The mint learns the Tor exit by definition. The question is who learns more.

**Contacts.** `foxy.contacts` — names and Lightning addresses the user has
saved, and the two public keys of each contact that is an Ecash ID (§8).

**The Orbot access key.** `foxy.orbot.token`, in the keychain. It is a
credential Orbot issues so Foxy's Tor can use Orbot's bypass port.

**Tor's state.** `Application Support/tor`. It holds the entry guards Tor keeps
for months on purpose. Losing them makes Tor choose again, and every new choice
is another chance of picking a hostile guard.

---

## 3. Adversaries

### Who is this for, and who is it defending against?

**Answered, in this order.** The review's own reading of the evidence, adopted
here:

1. **The person holding the unlocked phone, or a backup of it.** The most
   serious finding lived here: the seed and the proofs rode along in every
   iCloud and iTunes backup with nothing excluding them. Fixed. The web store
   is marked do-not-back-up with file protection, the seed has since moved to a
   this-device-only keychain item, and a PIN now gates the app (§7). This is
   still the adversary with the shortest path to the money, because the PIN
   encrypts nothing.
2. **A malicious server**, whether a mint URL or a lightning-address host.
   Two live findings sat here and each needed only a scan or a payment: an
   address server could name its own price, and a scanned QR could point the
   wallet at a cleartext mint. Both closed. A mint that signs one wallet's
   proofs with its own keys, to recognise that wallet's ecash later, is now
   caught by the DLEQ check (§5).
3. **A network observer.** Third, once the gate's three fail-open paths were
   closed and the captures confirmed nothing reached a mint while the gate was
   blocking. That gate is superseded. The answer to this adversary is now Tor
   inside the app (§4).

The mint is assumed *untrusted for privacy* and *trusted for custody* (§5).

### The original framing, kept for the record

The design so far implies a user in a jurisdiction where holding or moving
bitcoin attracts attention — the Tor gate is not a convenience feature. But the
review needs this stated, because it changes which of the following matter:

- **A network observer** — ISP, national-level filtering, someone on the same
  Wi-Fi. Wants to know that the user runs a bitcoin wallet, and to whom they
  pay.
- **The mint** — an honest-but-curious operator correlating amounts, timing and
  IPs across users. Foxy assumes the mint is *untrusted for privacy* and
  *trusted for custody* (see §5).
- **Someone holding the unlocked phone** — a thief, a border officer, a family
  member. No PIN, no biometric, no wipe. See §7. *(Written before the PIN.)*
- **A malicious mint URL** — a user scans or types a hostile address.
- **A hostile ecash token** — a crafted token pasted into the wallet.
- **Apple, or anyone with the device backup** — iCloud backups, forensic
  extraction. See §7.

These are now ranked above.

---

## 4. The network — Tor inside the app

### What it is now

**Tor runs in Foxy's process** and starts at launch. Before Tor starts, Foxy
asks Orbot's local API once, which takes well under a second. That way Tor's
first connection already goes the right way when Orbot is running.

**One decision for every request.** `Route.start` in `Network/Route.swift`
sends each request one of three ways:

- on a Tor SOCKS session made for that request, when Tor is ready
- on an ephemeral session with no cookies and no cache, only if the person
  chose to continue without Tor
- nowhere, when neither is true

When there is no route, `Route.start` returns nil and the call is refused
before a socket opens, with "Foxy is not connected to Tor." The `price`,
`candles` and `mintRequest` actions check `Route.available`, which asks the
same question without making a session, and send through `Route.start`. `mintRequest` carries every cashu-ts call and the
lightning-address lookups. The page checks the same state first
(`assertRoute`) so it can say something friendlier, but the native check is
the one that holds.

**Ready means three things.** A circuit. Enough directory information to build
the next one, because with per-destination isolation every new destination
needs a new circuit. And Tor's SOCKS port, read back from Tor itself. Losing
any of the three closes the route until it returns. After Tor has been up once
in a session, a drop shows no screen: requests are refused until it
reconnects, and the place a request was refused says so.

**The SOCKS port.** The setting is `SocksPort auto IsolateDestAddr`. Tor picks
a port on 127.0.0.1, and Foxy reads it over the control link. Foxy forgets the
port before anything that makes Tor close and reopen its listener: a transport
switch, a change to Orbot's bypass, a retry. It reads the port again
afterwards. It used to be a fixed 9050, which any app on the phone could have
taken in the gap. While the port is unknown the session points at port 9,
where nothing listens. `IsolateDestAddr` gives each destination its own
circuit, so the mint, a price feed and a lightning-address server do not share
an exit that could link them.

**One circuit per job at a mint.** Isolating by destination still
put every request to one mint on one circuit for up to ten minutes: a launch's
checks, a payment and a receive arrived from one exit, as one person. Each mint
request now logs in to the SOCKS port with a label (`MintCircuit`,
`ProxyConfiguration.applyCredential`), and Tor keeps different logins on
different circuits (`IsolateSOCKSAuth`, on by default). The page labels a job:
one payment's quote, swap and melt; one invoice's polls and claim; one sent
token's checks; each held melt, swap record and invoice in a sweep; a
connect's reads of the mint's info, keysets and keys, which are public and
leave together (`loadMintOnOne`). A request with no label gets a circuit of
its own. The exceptions are questions that read
and change nothing, asked again on circuits of their own when one has gone
silent (a fee quote, an invoice, a proof check), and a swap that has said nothing
for twelve seconds, whose inputs are asked about on another circuit every five
seconds and whose outputs are asked for on the one that answered; the swap itself
is never sent twice (MINT-PRIVACY.md N1a and N1c). Tested locally: the credential
reaches a SOCKS server as a username/password login, and a new URLSession
resumes no TLS session from another, so connections share nothing but timing.
What a mint can still link, and why, is in MINT-PRIVACY.md.

**A job's connection is kept a few seconds, for that job alone** (build 3).
A job's requests to one host reuse its connection while it is fresh: a fee
quote and then its melt, a proof check and then the swap, an invoice and then
its polls and claim (`Route.startPooled`, `JobPool`). The kept session belongs
to one circuit label and one scheme, host and port; it is never handed to
another label, it is `.ephemeral` like every Tor session, and it is let go
three seconds after the job's last answer (under the five seconds a mint's
server may keep an idle connection), on any failure, when Tor's SOCKS port
moves, when Tor is asked for new circuits (NEWNYM), and at once when Foxy is
put away or Tor's network goes off. Put away or on new circuits, a request
still out finishes on it (a payment is never cut there); only the network
going off cancels. Only a label the page made for a job is pooled, and a job
label is never shared by two people's payments: a till's check of a
customer's ecash is labelled by that payment's pieces (`till:check:` and
their fingerprint), not one label for every customer. What the host sees is the job's
requests on one connection from the job's one exit, which it saw already.
An invoice's polls and claim go on the circuit that made the invoice
(`bindCircuit`); a poll that has said nothing for eight seconds is asked once
on another circuit, which is then the invoice's. A lightning address's
callback, at the same host as its well-known request, goes on the circuit that
request was answered on; at another host, on one of its own.

**Failing closed.** The session uses a SOCKSv5 `ProxyConfiguration` with
`allowFailover = false`, so a request that cannot reach Tor fails. That API
exists from iOS 17, and Foxy requires iOS 17: the iOS 16
fallback to `connectionProxyDictionary`, which Apple does not promise will fail
closed, is gone. Smoke check 17 fails the build if the minimum drops or that
dictionary comes back. The cost: iPhone 8, 8 Plus and X, which cannot run
iOS 17, cannot install Foxy.

**Control port and data.** The control port is TCP on 127.0.0.1, chosen by Tor
(the Unix socket path limit ruled out a socket), with cookie authentication.
The cookie lives in the app's container, and last launch's port and cookie
files are removed before starting. Tor's data directory is
`Application Support/tor`: mode 0700, excluded from backups (a restored backup
would carry another device's guards), and moved out of Caches if found there.

**Logs.** In release builds:

- Tor logs errors only (`Log err stderr`).
- Native `print` reaches neither the system log nor Console. It goes to the
  field log (`FieldLog`), which is memory, redacted on the way in
  (`LogRedaction`).
- The page's `console.log`, `warn`, `info` and `debug` are replaced with no-ops
  before any script runs. `console.error` survives.
- One file is kept: the connection diary, `Library/Caches/foxy-lastrun.log`.
  It holds only lines from a fixed list (Tor, the gate screens, the network's
  kind, going to the background, which screen was up, how long a payment's
  steps took, the build line), after redaction, and at most 3,000 of them. It
  is saved every few seconds, excluded from backups, and while the phone is
  locked it can be opened only by a Foxy that already had it open. The next launch reads it back and
  deletes it, and keeps those lines for one more run. A TestFlight or Debug
  build keeps a few more kinds of line (a card's steps, each request, the
  keychain and seed lines); an App Store build does not. No token, invoice or
  key is in it. It leaves the phone only if the person copies it.

**Transports.** Direct, then obfs4, then Snowflake, tried automatically. Direct
gets three goes of five seconds each (twenty seconds on a first set-up, which
has the relay list to load), because a direct connection that is stuck on a
guard that will not answer is cured by starting again, as a relaunch does.
obfs4 gets 60 seconds and Snowflake 90. A transport still making progress
gets extensions, and one with a circuit that is fetching directory
information is given longer again. A bridge that worked is tried first for a
day, then direct is tried again.

obfs4 comes before Snowflake for privacy: an obfs4 bridge
is one party that sees the phone's IP address, as a guard is. Snowflake shows
it to a broker reached through a CDN, to STUN servers and to a volunteer
proxy, all outside Tor. Before, one Snowflake fallback on a bad network made
Snowflake the first choice on every later launch, anywhere.

**Closed after the IP review.** Each is guarded by smoke check 17b.
- WebRTC is off in every frame, the first window of a frame included: WebKit's
  own `peerConnectionEnabled` is switched off before the web view is made
  (`switchOffWebRTC`; not public WebKit, set by its name and checked; the
  keeper took the App Store review risk on 2026-12-02, 6a), and a script run
  before the page's removes the constructors and the camera as well. STUN
  traffic is UDP that neither the content rule list nor the page policy sees,
  so script in the page could otherwise learn the phone's IP address. The
  script takes every built-in it calls before the page runs, so a page that
  replaces them cannot turn it off. A camera or microphone request is refused
  without a prompt.
- No frames (the keeper, 2026-12-02, 6a). The page uses none (card pictures
  are images). `noFrames`, run before the page's script in every frame,
  refuses createElement and createElementNS for iframe, frame, object and
  embed; takes out any the parser adds, in the document and in a shadow root
  made through attachShadow; removes setHTMLUnsafe and parseHTMLUnsafe; and
  answers null for a frame's contentWindow and contentDocument. Native
  cancels every child frame's navigation (`PageNavigation.framesAllowed`),
  and the page policy keeps frame-src 'none'. The review of b30/security (M1)
  kept frames three ways, and its fix's own red team two more; all are
  closed: (1) document.write takes only the language pack's script tag while
  the page loads, and writeln and document.open refuse, so no script reaches
  the parser that makes declarative shadow roots (setHTMLUnsafe, setHTML,
  parseHTMLUnsafe and parseHTML are gone); (2) a frame's attachShadow also
  tells the top window's watcher, which outlives the frame; (3) window.open
  answers null and the app's createWebViewWith refuses a new window; (4) a
  frame that loads something (srcdoc, src=) has a first window no
  document-start script reaches, and the page could read it in the next
  statement through `frames[n]` and use its untouched attachShadow: every way
  of putting nodes in the page now takes out, before it returns, any frame
  the window counts, mutation events (DOMNodeInserted) are never listened
  for, and custom elements are refused, so no page code runs between a frame
  being made and its going; (5) a frame's own copy of `noFrames` takes the
  frame out from inside (its frameElement), wherever it is, and a frame whose
  navigation the app refuses is taken out from inside by the app, in its own
  script world (`takeOutFrame`). What a frame still has, for the moment it
  lives: no WebRTC (WebKit's switch). The second review (R1) put a frame in
  through select.add, options[i]= and the table setters, which no wrapper
  catches; a check bypassed twice got a design change: (6) no frame element
  is meant to exist at all. Every parser's answer has its frame elements
  taken out before it is returned, in the page or detached, template
  contents at any depth included (innerHTML, outerHTML, insertAdjacentHTML,
  DOMParser, createContextualFragment, a template's content, XSLTProcessor,
  an XMLHttpRequest's document, createDocument, createHTMLDocument,
  cloneNode, importNode, adoptNode, and a Range's cloneContents and
  extractContents); new documents share the page's prototypes, so their
  createElement refuses too; createElement's name is made a string once (a
  toString answering 'div' then 'iframe' had made a frame); and a frame
  whose script runs after it was taken out makes no shadow root. The third
  review (F1, F2) still made a lasting frame twice, so "no frame element
  exists" was not true: (7) a frame the parser put in the page fired its
  load event inside the innerHTML setter, before the scrub after it, and a
  page listener read its first window there. A parse into a node in the
  page (innerHTML on an element or a shadow root, outerHTML,
  insertAdjacentHTML) is now done away from the page, into a new
  unconnected element of the same name and document, where a frame gets no
  window; that copy is scrubbed; only then are its nodes moved in (scripts
  stay inert, as with innerHTML). (8) execCommand('insertHTML') parsed into
  an editable inside a shadow root, where the scrub did not look:
  execCommand now runs only 'copy', the one command the page uses, and the
  scrub reaches into every shadow root the guard made, closed ones included
  (clonable roots are refused). The insertion wrappers, select.add,
  options.add and the table setters among them, are the second layer.

  What this proves, and what it does not. WebRTCBlockTests proves, in a
  real WKWebView on the simulator's WebKit, that each way found so far is
  closed, and that the real page boots the same with the guard (German,
  Arabic, Japanese and Chinese). It does not prove that no other way
  exists. The frame guard is page script, in the page's own world, against
  a page assumed hostile, and three reviews in a row each found a way past
  it; every WebKit release can add a parser or an insertion point that it
  does not wrap. Two things hold whatever the script misses: WebRTC is off
  natively (WebKit's peerConnectionEnabled switch) in every window of every
  frame, a frame's first window included, so a missed frame gives no IP
  address through STUN; and native cancels every child frame's navigation,
  with frame-src 'none'. What a missed frame would still give a hostile
  page: a window with WebKit's untouched built-ins, so a text field and a
  clipboard read with no `PagePasteGuard` in them (the system Paste there
  is not checked for a recovery phrase). Since 2026-12-03 (the keeper's
  "A") the system Paste, drops and WebKit's Paste callout are refused
  natively in every frame (`NoSystemPaste.swift`, above), so a missed frame
  no longer gets the clipboard; it still gets WebKit's untouched built-ins.
  Outside a script's reach, too, and closed by the same native refusal: a
  person's own paste or drop into an editable field, which WebKit parses itself. The third review
  saw rich text from another origin sanitized by WebKit (no frame made),
  and text/html the page wrote in its own copy event keep its frames in
  plain WebKit, where they loaded inside the paste; with the guard none was
  left and no load was seen, but it was not shown why (the input cull is
  not the proved reason). A later WebKit is not tested; a drop is now
  refused natively (NativePasteTests), so no person's drop reaches the parse. The
  cost, in the simulator: about one microsecond more per node put in the
  page (20,000 put in and taken out: 4 ms without, 17 ms with), and an
  innerHTML into the page about 3 microseconds more than a plain one (2,000:
  2 ms without, 8 ms with; the guard before this fix took 5 ms); the
  real page boots in the same time.
- No link previews, long-press callout or text-selection menu outside text
  fields: Look Up, Translate and Search Web hand text to system services.
- Tor refuses a request that arrives as a bare IP address (`SafeSocks 1`), so
  a hostname resolved on the phone would fail rather than go quietly; and
  refuses internal addresses explicitly.
- Requests carry Tor Browser's desktop `User-Agent` and `Accept-Language`,
  not "Foxy/1 CFNetwork/… Darwin/…", and the page cannot set other headers.
- Mint, LNURL and lightning-address requests refuse IP literals, localhost,
  single-label and local-network names, and `.onion` when Tor is not up.
- A mint URL must be `https`, or `http` to an `.onion` host. Any other scheme
  is refused; it used to be accepted whenever the host ended in `.onion`.
- Redirects meet the same rules. Every session Foxy makes (Tor's and the open
  one) carries `Route.redirectGuard`, which cancels a redirect to a URL that
  fails those checks or that names a different host. Unprotected, a hostile
  mint could otherwise have redirected the phone to an address on its own
  network, which App Transport Security does not cover. Smoke check 17d fails
  if a session is made without it.
- Tor's SOCKS port is forgotten on return to the app until Tor names it again.
  Each request, every price source included, still takes a fresh Tor session
  with the port as it is then, and that session is invalidated as soon as its
  task has started (`Route.startOnce`). Before, none was ever invalidated, and
  each stayed with its delegate and connection pool for as long as the app ran.
  Smoke check 17e.
- The share sheet is handed a `ShareText` that supplies its own link metadata
  (a title, no URL) and plain text. Given a bare string, the share sheet could
  find a link in it and fetch a preview from its own process, outside Tor. Once
  the person sends the text, the receiving app may preview a link in it; that is
  outside Foxy. Smoke check 17f.

**Not yet verified:** that iOS hands hostnames to Tor rather than resolving
them first. SafeSocks makes a failure visible; a packet capture of this build
on a phone (NETWORK-TEST.md) is what would show it.

Coming back from the background through a bridge, the confirming check does
not ask for a recovery while Tor is up on a circuit it built in the last 45
seconds. It keeps probing, with the mint given 25 seconds and the price 30.
Through obfs4, a first circuit to each destination took 3 to 24 seconds, and the
earlier 12-second limit tore down circuits that were seconds from working. On a
bridge the price asks two sources at a time, so two price servers see a request
where one did before; each still gets its own circuit. The built-in bridge lines
were refreshed from Moat, unchanged. From the test network only the
two iat-mode=1 bridges connected reliably; they stay in the list because other
networks differ.

The pluggable transports come from IPtProxy, built from pinned sources by
`tools/build-iptproxy.sh`. Two builds were byte-identical,
checksums are committed in `Vendor/IPtProxy.sha256`, and smoke check 15 fails
on a mismatch. The bridge lines are the Tor Project's built-in ones, as shipped
by IPtProxyUI. **Snowflake's broker contact, through a CDN, and its STUN
servers go outside Tor by design.** They learn this phone is starting
Snowflake. They never see a mint, an amount or a payment.

**The page has no network of its own.** Five layers keep it that way:

- **A content rule list.** A `WKContentRuleList` blocks `http`, `https`, `ws`,
  `wss` and `ftp`. It is installed on the web view before the page is loaded,
  and if it cannot be compiled Foxy shows an error instead of loading. A policy
  inside the page can be undone by the page; this cannot.
- **A dead-end proxy.** The web view's data store has one
  SOCKS proxy, `127.0.0.1:9`, where nothing listens, with no failover
  (`Foxy/FoxyWebView.swift`). A connection WebKit opens outside the rule list,
  such as a preconnect, goes there and fails. On the simulator, the
  page's preconnect, prefetch or image reached example.com directly without the
  proxy, and went to the proxy with it (`NETWORK-TEST.md`). **Local-network
  addresses are not sent through the proxy**, so a script in the page could still
  open a connection to a device on the same network. It cannot learn the
  phone's public address that way.
- **The Content-Security-Policy.**
  - `connect-src 'self' file: blob: data:`
  - `script-src 'self' file: blob:` plus the SHA-256 of the one inline loader
    script, with no `'unsafe-inline'` and no `'unsafe-eval'`
  - `object-src`, `base-uri`, `frame-src` and `form-action` set to `'none'`
- **No eval.** The app's class comes from a factory the loader delivers as a
  blob script; the renderer calls it and never compiles text (the design
  runtime's `evalDcLogic` once used `new Function`). `tools/pack-index.py`
  recomputes the loader hash on every pack, and smoke check 16 fails if the
  policy allows inline or eval script, if the hash does not match the loader,
  or if `evalDcLogic` compiles text.
- **Foxy's own renderer.** The page is rendered by
  `build/foxy-render.js`, about 500 lines in this repo, not by a generated
  design-tool runtime with no source. It evaluates only names and dotted paths
  in the template, and refuses any other template feature when the page starts.
  `tests/render-parity.js` shows all 33 views (the screens and popups the app
  names) render the same DOM as under the old runtime; `tools/verify-vendor.py` checks the packed copy is
  the file.

`style-src` still allows `'unsafe-inline'`, for the template's inline styles.

**The screens.** `foxy-tor-gate.js` shows these, as the native side reports
Tor's state:

- **SECURING YOUR CONNECTION**, with a percentage, at launch and on every
  return; RESTART TOR appears when Tor is stuck
- **NO CONNECTION**, when the phone has no network at all
- **CANNOT CONNECT TO TOR**, with RETRY and CONTINUE UNPROTECTED
- **TOR STOPPED**, when Tor's thread has exited and only reopening Foxy can
  start it
- **ORBOT DETECTED**, with ALLOW FOXY IN ORBOT, and **VPN DETECTED** for any
  other tunnel

They decide nothing; the native side does.

**Continuing without Tor.** CONTINUE UNPROTECTED asks the native side, which
presents a `UIAlertController`. Only a tap on "Continue without Tor" there sets
`Route.unprotected`. A script in the page can ask but cannot tap an alert iOS
draws. That replaces the two taps on a page button, which any script could
have simulated.

The choice is not stored, so it is asked again each launch. It is ignored
while Tor is up, and cleared the moment Tor connects, so the app moves onto
Tor as soon as it can. While it lasts, a row across the app reads *IP ADDRESS
EXPOSED*, and the mint, the price feeds and anyone paid see the phone's
address. The alert says those requests go through Orbot's tunnel only when
Foxy holds Orbot's key and Orbot answered it with a bypass port. Anything that
answers 403 on Orbot's port while a VPN is up used to change that wording; now
the alert says the mint and anyone paid will see the phone's address.

**Orbot.** Orbot is a VPN that sends the whole phone through its own Tor, and
Foxy's Tor cannot run inside it. Foxy asks Orbot's local API
(`GET /info` on `127.0.0.1:15182`, raw TCP on loopback) at start, every 15
seconds in the foreground, and on return.

- **Getting a key.** ALLOW FOXY IN ORBOT opens
  `orbot:request/token?…need-bypass=true` (no `//`). Orbot issues a key and copies it
  to the clipboard. Foxy picks it up on its next return to the foreground, only
  after having asked, only if it is shaped like a UUID, and only if it was put
  on the clipboard after the request: the clipboard's change count is taken as
  Orbot's screen is opened, and a UUID that was already there, or one that
  arrives without the count moving, is left alone. It clears the clipboard and
  holds the key unconfirmed, in memory only, until Orbot's API answers 200 to
  it; only then is it stored in the keychain. A 403 drops it. Any UUID on the
  clipboard used to be stored as the key.
- **Using it.** With the key, Foxy's direct Tor reaches its relays through
  Orbot's bypass SOCKS port (`Socks5Proxy`). A bridge transport reaches its
  bridge through the same port. Requests still go only to Foxy's Tor. If Orbot
  stops, Tor loses its relays and requests are refused until it reconnects
  directly.
- **Trust.** Foxy believes Orbot only while a VPN interface is up (`utun`,
  `ipsec`, `ppp`, `tun` or `tap` in the system's scoped proxy settings). It
  believes a bypass port only when the request carried a key. Anything else
  answering on that port is treated as no Orbot.

These checks rule out an ordinary app listening on 15182. They do not rule out
a VPN app the person installed that imitates Orbot's API. That app could carry
Tor's connections to relays, which are Tor-encrypted; it would not see mint
requests in the clear. This is reasoned from the code, not tested.

Once a key is stored, the key check is weaker than it reads. Foxy sends the
key with each request, so whatever answers learns it. While Orbot itself is
stopped, another app holding 15182 could, with any VPN up, name its own bypass
port. Orbot's API offers no challenge to check a reply against, and iOS does
not say which app owns a port or a VPN. Such an app would carry Tor's
encrypted relay connections, not mint requests.

**Tested so far:** the Orbot path in the simulator, against a fake Orbot. **Not
yet tested with real Orbot on a phone.**

### Back from the background

iOS suspends Foxy when it leaves the screen, and closes a suspended app's
sockets. After a few minutes away every request used to fail until the app was
killed.

**Off the network while away.** Once Foxy has been in the background for as
long as iOS allows less six seconds (`Route.holding`, about twenty-four in
all), the native side switches Tor's network off (`TorService.backgrounded`),
under a background task so Tor answers before iOS suspends the app. Tor then
has nothing open for the suspension to break. Until then only the connection
is kept: the door is shut and the seed dropped as the work of being put away
ends, so nothing new is sent while Foxy is away, and somebody back within
that time finds the circuit they left. Before this, Tor woke with broken sockets and began
connecting to its guards again, and the reconnect Foxy then ran switched its
network off mid-attempt. Tor counts a guard connection that closes before it
opens as that guard failing, and tries a failed primary guard again only after
ten minutes, so a return waited on guards Tor trusted less and sat at 44% while
a fresh launch, which remembers no such failures, connected in seconds.

**The home screen does not wait for Tor.** A wallet that has connected once
opens on the home screen and works offline until Tor is up (`homeFirst`,
`Web/foxy-tor-gate.js`); the connection screen shows only on a first launch or
when the banner is tapped. This changes what is seen and nothing about what is
sent: `Route.start` refuses every request without Tor exactly as before, and
working offline is the page saying so, not a way round it. What it does change
is how often a phone is offline for a few seconds with a network in the room,
so the steps that move money wait for a route that is on its way
(`routeSoon`), and the paths an offline phone takes are held to the same rules
as the others: `tests/two-doors.js`, `tests/scan-twice.js`.

**Set up again on every return after that.** Nothing is tried on a connection
that was taken off the network. Every such return sets up a private connection the way launch does
(`TorService.setUp`). Tor can't be started twice in one process, so the steps
run on the daemon that is already running:

- Tor is marked not ready, its SOCKS port forgotten and `everUp` cleared, so
  requests are refused and the page shows its launch screens.
- Tor's network is switched off, if it is not off already.
- A bridge transport (obfs4 or Snowflake) is stopped and started fresh.
- Its settings are applied, then the network is switched back on and the
  listener read again.
- The transport's deadline and fallback run as at launch.
- Tor is ready on its own `CIRCUIT_ESTABLISHED`, as at launch. With its network
  off Tor forgot it had a circuit, so the next one it announces was built after
  the network came back, and Tor never announces a one-hop directory tunnel.
  Tor is asked for a circuit (`EXTENDCIRCUIT 0`) every five seconds until then,
  in case it predicts no need for one after a long idle.

The page shows what launch shows: CONNECTING TO TOR with "Setting up a private
connection", then "Loading your balance", and the home screen once the balance
has loaded. If Tor cannot connect, CANNOT CONNECT TO TOR with RETRY and
CONTINUE UNPROTECTED, as at launch. RETRY runs the same set-up.

This replaced a check that tested the connection from before on each return,
with a price request and the mint's `/v1/info`, and asked Tor to reconnect when
they failed. On a phone that was the slow path, and each reconnect could mark
more guards down.

Every control command claims only a reply that can be its own, with a
deadline. Tor.framework offers each reply to the newest command first, and its
helpers take replies that are not theirs: in two of three obfs4 simulator
trials of the old reconnect the SOCKS port read lost its reply and waited for
good. Smoke check 23 fails if TorService calls those helpers again. A control
link that doesn't answer within 3 seconds is connected again first. Face ID and
Control Center take focus without sending Foxy to the background, and change
nothing.

The native side measures time in the background. The PIN lock comes back on a
real return, before the set-up screen. Payments that arrived while away, and
melts still settling, are swept once Tor is up. Debug builds log each guard's
status (`tor guards (…)`) on the way out, at each set-up, and 15 seconds into
one that has not finished.

Tested in the simulator and on a phone: a normal return builds its circuit
again in about two seconds, and a return onto a different network takes longer.

**Supply chain of shipped code.** `Web/cashu-ts.js` and
`Web/bip39.js` rebuild byte for byte from sha512-pinned npm inputs, and every
file bundled into them is byte-identical to a build of its upstream git tag.
React and ReactDOM inside `Web/index.html` are byte-identical to their npm
releases and rebuild byte for byte from React's signed tag with React's own
release script (`tools/vendor/verify-react.sh --rebuild`, and the weekly
`.github/workflows/react.yml`). `Web/qrcode.js` is byte-identical to its npm
release and its git tag, but is not rebuilt from source. `Web/index.html`, `Web/foxy-wallet.js` and the app class
regenerate byte for byte from `build/` in a clean export
(`tools/verify-shipped.sh`, run by check-all). The page's shell — loader, page
policy and manifest — is taken from `index.html` and reviewed in place; its
manifest is limited to nine pinned entries. IPtProxy rebuilds from pinned commits
to the committed checksums. **Tor's C library, with OpenSSL, libevent and xz, is
built here** (`tools/build-tor.sh`) from tags whose commits
are pinned and whose signatures are checked against the projects' own keys, and
a rebuild with the same toolchain gives the same bytes. Before that it was the
Tor.framework maintainer's prebuilt release binary, which an attacker who
controlled that build could have used to put code in the wallet's process
unseen. What remains trusted is Apple's toolchain, Xcode's compiler. The autotools are
GNU's signed releases, built here by `tools/build-autotools.sh`, not Homebrew's.
`.github/workflows/tor.yml` repeats the rebuild, weekly and on demand, on a
GitHub-hosted Mac with the same Xcode, so a toolchain tampered with on one Mac
alone would show as different bytes; Apple's Xcode itself stays trusted. None of
these checks shows the upstream code is correct.

### What it does not promise

- **Tor shares a process with the seed.** A memory-safety bug in Tor or its C
  libraries is a bug in this wallet. This was one of the reasons embedding Tor
  was first declined, and it is accepted as the cost.
- **Tor is built from source here, with a toolchain that is trusted.**
  `tools/build-tor.sh` builds Tor and its libraries from signed,
  pinned tags, reproducibly with the same Xcode and autotools. The other reason
  embedding Tor was first declined, a binary nobody can rebuild, no longer
  holds; the compiler and autotools themselves are not verified.
- **Snowflake's broker and STUN contacts go outside Tor.** Above.
- **Continuing without Tor exists.** It takes an iOS alert and lasts one
  session at most, but a person who takes it is visible.
- **Host checks are on names.** A public name whose DNS answer is a private
  address passes them, and in unprotected mode the phone would open a TCP
  connection to it. Only `https` reaches the open connection, and a device on
  the local network cannot present a certificate for the attacker's name, so
  the TLS handshake fails before any request is sent. Over Tor, Tor refuses
  internal addresses. Reviewed and left as it is: URLSession has no
  hook between resolving a name and connecting, resolving first to check can be
  answered differently the second time (DNS rebinding), and connection metrics
  report the address only after the request has been sent. Over Tor the name is
  resolved at the exit, so a private answer points at the exit's network, not
  the phone's.
- **The mint still sees** amounts, timing and a Tor exit per job, and what one
  request carries links that request's parts: a swap's inputs are one wallet's,
  an invoice's polls are one receive. Jobs that start in the same second can
  still be matched by timing (MINT-PRIVACY.md).
- **App Review is unknown.** Onion Browser is precedent; a bitcoin wallet
  embedding Tor has not been through it.
- **Not yet tested on a real phone:** real Orbot. Startup and a return from
  the background have been run on a phone: three cold installs reached a circuit
  in about 13 seconds. In the simulator Tor took 14 seconds to start, traced to
  slow `timegm` calls specific to the simulator.

### The review's question, answered

**[DECIDE]** *Is the gate's job to prevent clear-net traffic, or to make it
obvious and deliberate?*

**Answered: prevent.** Every native request is refused unless Tor is ready,
the page cannot reach the network at all, and the one exception is a
per-session choice confirmed in an alert iOS draws. It is the native,
URLSession-level block the question pointed at, reached through a daemon in
the app rather than a proxy setting.

## 5. Trust in the mint

Cashu mints are custodians. The default is `forge.flashapp.me`, chosen
because it works, not because it has been vetted.

**Foxy trusts the mint to:**
- honour redemption of valid proofs
- not double-spend against itself
- stay online

**Foxy does not trust the mint with:**
- the user's IP (hence Tor, §4)
- correctness of amounts — proofs are verified client-side by cashu-ts
- signing honestly. A mint could sign one wallet's proofs with keys of its
  own and recognise that wallet's ecash wherever it turns up, which is the
  linking Tor is there to prevent. So the DLEQ proof (NUT-12) is checked:
  - Proofs the mint issues are checked as they are stored. One that fails is
    kept, because the mint may still honour it, and the person is told the
    mint may be marking this wallet.
  - A token received from someone else is checked before it is swapped, and
    refused if a DLEQ it carries fails.
  - A proof with no DLEQ is accepted, since many mints and wallets do not
    include one.
  - `tests/run.js` covers both the failing and the valid-or-absent case.

**A mint can, at any time, simply keep the money.** No cryptography prevents
this. Users should hold only what they can afford to lose with any mint, and
the app does not currently say so anywhere.

**Answered: yes, and it is in the app now.**

A card at first connect on any mint, once per mint, before money exists:

> **THE MINT HOLDS YOUR BITCOIN** — Ecash in this wallet is issued by
> `<host>`. You are trusting that mint to back it with bitcoin until you move
> your money to another bitcoin lightning wallet. If it goes offline or
> refuses to pay out, there is no one to appeal to. Hold only what you can
> afford to lose.

And a quieter line under the invoice on the receive screen, which is the
moment someone is about to take custody of something.

The wording follows Minibits', which names the trust relationship rather than
gesturing at it, and says what ends the exposure — moving the money out.

**A mint that stops answering is now said.** Ecash is redeemable only at the
mint that issued it. Foxy counts a mint as not answering after three failures
spanning ten minutes. A failure is no answer, or a 502/503/504. Failures are
counted only while Tor is up and the price source or another mint answered
over it in the last three minutes, so a Tor outage is never blamed on the
mint. Any answer, a refusal included, clears it. MINT NOT ANSWERING is shown
once a session for each mint that holds part of the balance.

**Concentration.** When 100,000 sats or more sit at one mint, A LOT AT ONE
MINT suggests spreading the balance. It shows at most once in 30 days, never
on a test mint, and can be turned off.

**A lost answer's recovery adds only what that operation made.**
A claim's, a swap's or a melt's outputs restored from counter ranges are added
only when they match what the operation should have produced: for a claim, a
range summing to the invoice amount; for a receive, reclaim or import, the
incoming amount less its input fee; for a send or split, the inputs the mint now
calls SPENT, less their fee; for a held melt, at most the fee reserve. Otherwise
nothing is added and the record is kept. Without this, a record pointing at
another operation's range — an unclaimed token already handed over, say — could
count that ecash twice. A hostile mint can still lie about proof states; the
effect is refusing a recovery, leaving money for a seed restore, never creating
balance, because only proofs derived from this seed are restored. Swap records
for sends and splits hold input secrets, without signatures — no more than the
pile already exposes to the mint. Recovered proofs are never marked imported, so
reconcile removes them once spent instead of setting them aside. Set-aside ecash
with no record of its mint is shown to the person and never assigned to a mint.

---

## 6. Backup and recovery — the sharpest edge

The seed restores the wallet's *keys*. Recovering *proofs* from the seed
depends on the mint supporting deterministic restore and on the counter in
`foxy.counter.v1` being walked correctly.

Anything held outside that path does not survive a reinstall:

- `foxy.split.pending` — a bill being collected from several people
- `foxy.cashu.quotes` — invoices issued but not yet paid, and for a signed
  quote (NUT-20) the one-time key that claims it. Signed quotes close the gap
  where anyone who learned a quote id could claim a paid invoice first.
- `foxy.txmeta` — the user's own notes on past payments
- `foxy.contacts`

The app tells the user to write down twelve words. It does not tell them that
twelve words is not the whole picture. **This is the gap most likely to lose
someone real money, and it is a design gap rather than a bug.**

---

### Restoring in another wallet

Foxy's seeds are twelve English words with no passphrase, and its proofs use
NUT-13 deterministic secrets. The bundled libraries pass all ten NUT-13
vectors, for both `00` and `01` keysets. cashu.me uses the same derivation.
Nutshell needs 0.20.0 or later for `01` keysets, and a wider search than its
default for long histories (`cashu restore --to 10 --batch 100`). Restores in
Foxy never lower counters, keep a replaced seed's counters aside, never replace
a pile from a partial scan, and recover from used counters however the mint
says it (Nutshell 10002, 11003, 11004; CDK 11008, and 20006 on a claim of a quote
still PAID).
Details and test results: `SEED-HANDLING.md`.

## 7. Device and storage

### Where things are now

| what | where | in backups | at rest |
|---|---|---|---|
| the seed | keychain: `foxy.seed.v2` with Face ID on, `foxy.seed.v1` with it off (where a new install starts) or on a phone with no passcode | this-device-only: never moved to another device or to iCloud Keychain | `WhenUnlockedThisDeviceOnly`, unreadable while locked; v2 adds `.userPresence`, so every read needs Face ID or the passcode, and with v1 the phone's own lock is all that stands in front of it |
| the Orbot key | keychain, `foxy.orbot.token`, saved with `SeedStore.save` | this-device-only, as the seed | `WhenUnlockedThisDeviceOnly`, without `.userPresence`: unreadable while locked, read without Face ID or the passcode |
| what an older version kept in the web view's localStorage, `Library/WebKit`, read at launch and never written | `Library/WebKit` | **excluded** | `completeUnlessOpen` |
| proofs, log, notes, contacts, counter, PIN hash and wrong-PIN count: the native store | `Application Support/FoxyStore/wallet.sqlite` and its log, and any file set aside as damaged | **excluded** | `completeUnlessOpen`, set again on every file at each launch; an open file is written while the phone is locked, so a payment reaching a live page is recorded |
| the store's stage hint (a few digits) | `Application Support/FoxyStore/hint` | excluded | `completeUntilFirstUserAuthentication` (it holds no secret) |
| the install marker | `Application Support/foxy.install` | **included**, on purpose (below) | `completeUntilFirstUserAuthentication` (it holds no secret) |
| Tor's state | `Application Support/tor` | excluded | directory mode 0700 |
| the web files | the app bundle's `Web/` | — | served where they are at `foxy-app://wallet` (no copy at launch since build 4; a Debug build with a local card picture stages a copy in `Library/Caches/web/`); hold nothing of the wallet's |

### A Tor bug and the seed

Tor runs in Foxy's process, so a memory bug in Tor that a relay or bridge can
reach is a way to run code beside the seed. Two things now narrow what that
code gets:

- **Tor is kept current.** `tools/vendor/check-tor-fresh.sh`, in the weekly CI
  vendor job, fails when a newer release of Tor, OpenSSL, libevent or xz ships
  in the series `tools/build-tor.sh` pins. Foxy was once found five security
  releases behind; it now builds Tor 0.4.9.17, OpenSSL 3.6.5 and xz 5.8.4
  itself.
- **The keychain no longer hands the seed over silently, once Face ID is on.**
  Its item then needs Face ID or the passcode for every read, the read after a
  Face ID unlock of Foxy uses that unlock's approval, and the page never gets
  the words (`SEED-HANDLING.md`). A new install starts with Face ID off and
  asks the person at the SECURE FOXY card.

What remains: while Foxy is open and unlocked, code inside the process can read
the BIP-39 seed native keeps in memory for the page's secrets, or ask the bridge
for the secrets of counters it reserves. Separating Tor into its own process
would take a Network Extension; replacing C Tor with Arti was evaluated and set
aside as not yet ready for iOS.

### The review's questions, answered

- *What file protection class does the web view store get?* The app sets
  `completeUnlessOpen` on `Library/WebKit` and everything in it at every
  launch.
- *Does it go into backups?* No; it is excluded at every launch.
- *Is the seed a plaintext file?* No longer. It is in the keychain. A
  plaintext copy from before is written to the keychain, read back, and only
  then removed.
- *What if content in the web view were attacker-controlled?* It could not
  reach the network (§4). It could not run injected inline script or eval
  under the page's policy. It could not navigate elsewhere and keep the bridge,
  nor reload the page itself: only native loads a page into the main frame
  (`PageNavigation`, Foxy/WebStore/WebSchemeHandler.swift).
  A subframe or other origin gets no bridge at all. What it could still do is
  call the bridge as the page, which is why the bridge's own limits in §1
  exist.

### Losing the seed to a bug — which happened

A keychain read used to return the same nil for "no seed" and "the keychain
did not answer". A page told there was no seed made one, and that write
replaced the real seed. Now:

- **Three answers, not two.** `SeedStore.read` answers found, absent or
  failed.
- **A failed read is not "no seed".** The page asks again after one second and
  after three. If the keychain still does not answer, nothing is generated and
  connecting to a mint refuses, with a message saying nothing was created or
  changed.
- **A write never replaces a different saved seed unasked.** `seedCreate` and
  `seedMigrate` never replace one; only adopting typed words does, after a yes to
  "Replace this wallet's seed?" and Face ID or the passcode (the page's old
  `seedWrite` with `replace` is gone). A keychain that cannot be read is not written blind. Every write
  is read back.
- **A new wallet's seed is created as soon as the keychain says there is
  none** (`seedCreate`, on the phone), at first launch and at the latest at its
  first mint connection, so no proof is ever made with random secrets the twelve
  words could not rebuild.
- **Counters come from one stored source** shared by every wallet object, and
  restores walk each keyset in retried batches of 100; a keyset that does not
  finish marks the scan partial. See `SEED-HANDLING.md`.

`tests/run.js` covers each of these.

### Reinstall, and restoring a backup

Keychain items outlive app deletion. Minibits shipped a fix for exactly this:
a reinstall found the old seed and collided with onboarding. Foxy checks for a
marker file in its own container at launch, before the web view exists. With
no marker, the marker is written and read back, and only then are both seed
items, the approved hosts and the Orbot key deleted. A marker that cannot be
written deletes nothing, and the next launch looks again: deleting first and
writing after, with the write's error swallowed, let a full phone turn a
wallet in use into a reinstall at its next launch. An earlier version deleted
only the older seed item, so once the seed had moved behind Face ID a reinstall
kept it.

The marker is **included** in backups. It used to be excluded, and that turned
a restore into a reinstall. A this-device-only keychain item comes back when a
phone is restored from its own encrypted backup, but the excluded marker did
not, so the restored seed was deleted — with the proofs, which are excluded
from backups, already gone. How each case plays out now:

- **A reinstall** removes the marker with the app, so the old seed is removed.
- **A same-phone restore** brings back both marker and seed, and keeps them.
- **A backup restored to a different phone** brings the marker but not the
  seed.

**Not yet tested on a real phone.**

### The PIN

Minibits ships the shape worth following — biometric first, PIN as the
fallback for a device without biometrics. Both halves exist now: a PIN, and
Face ID or Touch ID when the device has it and the person turns it on.

**What it protects.** Someone who picks up the unlocked phone cannot open Foxy
and spend. That is the realistic case the review ranked first: a thief, a
border officer, a family member.

**What it guards is the way back in.** The PIN (or Face ID) is asked when Foxy
opens and when it comes back from the background. Inside a wallet that is
already open, BACKUP and RESTORE ask for no PIN or Face ID of their own: that is
a choice, so the person can always reach their words and a restore. Words kept
under Face ID protection still ask for a face before they are shown
(`SEED-HANDLING.md`). So someone handed the phone with Foxy open and unlocked
can reach BACKUP; the lock is for the phone picked up later.

**What it does not protect.** It gates the app; it encrypts nothing. A person
with the unlocked device and forensic tooling can read the web store, which
holds the proofs — the money — without ever seeing this screen. The seed is in
the keychain rather than a file, which is harder to reach, not impossible.

The PIN itself is weak by construction. A PIN needs at least four digits:
ten thousand candidates at four, a million at six. Anyone holding the stored
hash can exhaust them offline. The stored value is SHA-256 iterated 120,000
times over a random 16-byte salt, which makes that cost real rather than
instant — roughly 240ms per guess on device — but it does not make it
impossible.

Failed attempts on the phone are limited:

- Five free tries, then a wait that doubles from one second to a cap of an
  hour.
- The count and the time of the last miss are stored, so closing Foxy does not
  reset them.
- While a wait runs, no PIN is checked at all, however many are typed.
- A clock moved backwards restarts the wait.

That is about the phone in a hand, not about an attacker with the file.

**POS mode**, the old keypad-only screen, has been removed. POINT OF SALE, a
button at the top of the menu, is the till (`MONEY.md`), a part of the wallet like any other.

**Adding a mint** asks the same lock where one is set: Face ID where FACE ID
LOCK is on, else the PIN (`mintGate`). Someone holding the unlocked phone with
Foxy open cannot point it at a mint of their choosing (ADD A MINT, a tile of a
mint the phone only visited, TRANSFER TO one, a token's or an Ecash ID
payment's KEEP IT THERE, a request's USE, a restore, a cashier code) without
it. Free are the shipped mints, which the app chose, and the mints the person
chose: the phone's own, every one it was saved on, every one passed through
the lock. A visit made for one payment (a crossing, PAY FROM, MOVE TO YOUR
MINT) puts the mint on the list so its money shows, and does not make it free:
a token from a mint of their choosing, moved home, leaves that mint's tile
asking the lock. Nor does the session stay there: a flow that visited another
mint (a RECLAIM or take-back, TRANSFER backed out, a move that failed, a
crossing) comes back to the phone's own mint when it ends, money moved home
goes to the saved mint whatever mint the session is on, and a move landing at
a mint nobody chose is a visit too, so no later step saves the phone on a
visited mint with nothing asked. With no lock set nothing is asked, as before.
MONEY.md §16.

**The PIN wait is not yet tested on a real phone.** The tests cover it in
jsdom.

**What happens if it is forgotten**, and what the app says: not "you can never
get in again", which would be false. The twelve words restore the wallet here
or in any other Cashu wallet. So the setup flow's third screen says the true
thing — delete Foxy, reinstall, restore from the twelve words, and if those
words are not written down the money is gone. It points at the backup, which
is where the real risk lives.

The PIN is never stored. `foxy.pin.v1` holds a salt, a round count and a
hash. A PIN guarding the screen while the seed rode in every iCloud backup
would have guarded the wrong door. That ordering was deliberate.

### Snapshots, recording and screenshots

- **The app-switcher snapshot.** When Foxy stops being the active app, the
  splash image covers everything before iOS takes its picture. It also appears
  for a moment during Face ID or when Control Center is pulled down.
- **Recording.** While the screen is recorded, mirrored or captured, the seed
  words are hidden, with a line saying why, and the restore screen ends editing
  and empties its suggestion bar, so no word shows in the bar or the keyboard.
- **Screenshots.** A screenshot cannot be prevented on iOS. One taken on a seed
  screen gets a card saying to delete it, from Recently Deleted too.

**The recording blur is not yet tested on a real phone.**

### HISTORY's QUICK CODE

HISTORY shows each payment's QUICK CODE. Anyone who knows its payment hash,
transaction id or pieces (the mint, the payee's Lightning node, a shop) can
work it out, so a screenshot of HISTORY identifies those payments to them. A
QUICK CODE identifies a payment; it does not prove one: a payer can choose its
pieces to make any code.

Nothing in Foxy is keyed on a QUICK CODE. There are 524,288 codes, so two
payments share one often (about one history in five of 500 entries holds a
pair): a code names a payment between two people who already know which one
they mean, and is never used to find, match or settle one (docs/MONEY.md
section 21).

## 8. Cryptography

Most of the protocol work is done by **cashu-ts**, an established library.

One piece is hand-rolled in `foxy-wallet.js`: **SHA-256**, used for the PIN
hash. It is checked against the published NIST FIPS 180-4 vectors:

```
node tools/foxy-crypto-vectors.js     # 5 passed, 0 failed
```

The hand-rolled secp256k1 arithmetic is gone: payee recovery went first, and
the old P2PK key derivation, its last user, was removed with Foxy's own
earlier P2PK scheme. Its vectors and generator went with it.

**The review checked this independently and it held.** A differential test of
the SHA-256 against a reference implementation across 134 inputs — every
padding and block boundary — matched exactly, and all ten scalar-multiplication
vectors re-derived with math written for the audit, plus nineteen scalars of
its own including 1, 2, n−1 and the point at infinity.

**Known limits:** the SHA-256 is not constant-time. It hashes the PIN with its
salt, inside the app; a timing attack there is not a realistic threat.

**P2PK, for payment requests only.** A request Foxy makes
carries a fresh public key and asks payers to lock the ecash to it, so a
payment taken off the air or off a relay is worthless to anyone else. The key
is derived from the seed at NUT-13's P2PK path (`Foxy/Keychain/P2PK.swift`),
so the twelve words open a locked token already in hand on any phone;
`foxy.req.lockkeys` keeps only the index and the public half, and the private
half comes from the phone (`p2pkKey`) when there is ecash to open. An ordinary
send still carries no lock. A token carrying any condition this phone holds no key for is
refused before the mint is asked, and one this phone *could* open is accepted
only when cashu-ts says it alone can (`onlyLockedTo`): NUT-11's tags can leave
a proof spendable by the payer, or by anyone, while its `data` field still
names us.

The DLEQ check (§5) uses cashu-ts's `hasValidDleq`, not hand-rolled code. A
mint response whose DLEQ fails is refused by cashu-ts; the app says THIS MINT
SENT INVALID SIGNATURES and offers no retry, and the claim is never repeated.

**The Ecash ID** (`ECASH-ID.md`). A name another wallet keeps in its contacts
and pays, with no server: keys from the seed at paths of their own
(`Foxy/Keychain/CashuID.swift`). The ID key is never a lock key. A payer locks
each piece by NUT-28 (pay-to-blinded-key), as cashu-ts's `blindKeys` does: a
throwaway key e per piece, E = e·G on the proof (`p2pk_e`), and every key of
the lock blinded by its slot, r = SHA-256("Cashu_P2BK_v1" ‖ x(e·P) ‖ slot),
P′ = P + r·G, the ID at slot 0 and the payer's own refund key at slot 1, with a
locktime about thirty days out; the receiver's phone gets the same r from d·E.
The one-time key d ± r never leaves native code, and nor does d: the phone signs
(`cashuIdSign`) rather than answering it, because a page that chose its own e
knows r and would have d = k − r. The payer's own throwaway keys come from a
paying key of its seed (`cashuIdEphemeral`), so its words find a payment's E
and blinded refund key again. What each party learns:

- **a mint** sees, at each claim, every piece's blinded lock key and blinded
  refund key, keys never seen before and unlinkable to the ID, to the refund key
  or to each other; the locktime, a day thirty days on at a random second of it;
  and at a refund, the blinded refund key signing;
- **a relay** sees each payment as two gift wraps to keys of two days, never
  to the delivery key itself (the drop boxes, ECASH-ID.md): sixteen keys a UTC
  day, worked out from the ID string, asked by the receiver in REQs of 48 keys
  at two relays, one after the other, picked at random, the same REQs all day
  (filler worked out from the seed), and no key asked on two days. So a relay that
  does not hold the ID string can tie one day's listens together and see when
  the phone is online (over Tor), but not tie one day to another by what is
  asked; it reads none of the wraps. Left: a relay that holds the ID string
  works every key out and ties everything, as any payer can; the delivery key
  itself is never asked, but an ID shown before this build was asked for by it
  at every listen, so a relay that kept those logs holds it; a payment's two
  wraps, seconds apart (filler blurs their size bucket, often not apart), can tie a paid day
  to the next by time; an ANY WALLET code's key, heard for a year in REQs of
  its own at every relay, ties the days it is asked and can be guessed by
  timing to go with the day's; and timing on few phones ties much whatever is
  asked;
- **the payer** knows the ID, E and the blinded keys of its own payments, and
  cannot open them before the locktime, when its refund key can;
- **anyone holding the ID string** can send the receiver deliveries. Each must
  carry an E and a DLEQ on every piece before anything is kept or any mint
  asked, is checked against the mint's own keys (keysets, DLEQ) before the
  phone is asked to sign, and the phone signs only for pieces locked to the
  ID's blinding by their own E. One at a mint the receiver does not use waits
  for its receiver's answer (bring it home, keep it there, send it back), with
  no mint asked anything until then, or runs the answer remembered for that
  mint: at most five such deliveries an hour (the count kept in storage), not again within its backoff, and
  the way home is quoted before anything is signed, so a fake mint ends with
  nothing taken. What waits is listed, at most ten, and nothing is signed for
  it until it is answered. A payer is named only by a tag
  (`cashuIdTag`) that only it and the receiver can make, and only where it
  names an ID at all (Several IDs, below). The ID string carries
  the ID key's signature over its delivery key, so the address a contact is paid
  at cannot be swapped. The phone listens only once the ID is in use (shown, or
  its words restored).
- **a payer that does not blind** (a wallet handed the ID's key and no word to
  blind it) locks to the ID key itself, and the mint then sees the ID at the
  claim: every such payment linked to the ID there. **The ID key signs a lock only
  on explicit consent.** The phone signs nothing for such a delivery by itself:
  the card PAID TO YOUR ID KEY asks, LEAVE IT the default, which drops it (its
  payer has it back after its locktime, where it carried one); TAKE IT ANYWAY has
  the ID key sign for that delivery alone (`cashuIdSignUnblinded`, logged on the
  phone each time), and the history row says "unblinded". A delivery that mixes
  such pieces with blinded ones is refused. The consent is the page's card: a page
  that is not Foxy's own could call the action without asking, which opens only
  ecash somebody has already locked to the ID unblinded, and nothing else (the
  page can already spend this phone's money).
- **ANY WALLET**, once MY ECASH ID's second button (the screen is gone; the
  wallet's request stays), is a standard NUT-18 request for a
  wallet that cannot blind: locked to a fresh key of the seed-derived lock pool
  (`p2pkReserve`, as a receive request's), never to the ID key, with a Nostr
  transport to a key of the code's own (the delivery key moved by the code's
  id, listened for a year, after which money paid to it is lost) naming the three relays the inbox listens on. A
  relay or anyone holding the code learns that key and those relays, not the
  delivery key; the mint sees a lock key used for that code alone. The key is a new one at every
  opening; a code paid twice is taken twice (once per delivery), and a key no row
  names (after a restore) is found by walking the seed, at most five walks an hour.

A delivery the relays drop is the payer's to resend: its outbox keeps the
token, marks it sent only once a relay has taken it, sends it again daily
until the mint says it is spent, and takes it back with the refund key after
the locktime, whether or not a relay ever took it. Once a relay has taken it, a
copy of the row goes to the payer's own recovery key (`m/129373'/20'/3'/0'/0'`,
not the delivery key, in no string), at the next moment of the phone's clock:
one moment of each UTC day, picked at random, that no payment, visit or name
sets or moves, with the list copy every day whether or not anything changed. So
a relay cannot pair a copy with a payment by time, nor a payer of two IDs tie
them by a wrap to the one recovery key after each; it learns that the recovery
key received wraps once a day, and reads none. A page asleep at the moment
sends at its next catch-up, so the day's wraps come at an open of the app, not
at a payment. A restore from the
words reads the copies back for a week and rebuilds the outbox, believing a
copy only where every piece's E is one this seed's paying key gives and its
refund key is this seed's: the recovery key's public half is on every wrap a
relay holds, and a copy anyone else makes is dropped. A payment whose copy had
not gone (no relay took it, or it was made since the clock's last moment) is
still recoverable only from the phone that sent it; its contact can still
collect it. **Several IDs**: MY ECASH ID
shows a new ID from the same words at every visit (index k at
`m/129373'/20'/0'/0'/k'` and `…/1'/0'/k'`, index 0 the one ID of every build
before), each with its own ID key and delivery key, so two IDs share nothing a
holder of both can compare. Every due ID is asked in one listen on one circuit:
a relay that holds two of them, or a payer of both who watches when payments
are collected, can tie them to one phone by timing, and a listen's size says
roughly how many keys it asks. The list of names and the count go to the
recovery key as a copy believed only with a tag the words alone make. A
payment to a contact names the payer only as the ID the keeper named with that
contact's name, and otherwise names no ID at all (no `from`, no tag): the
receiver reads it as from an Ecash ID, cannot send it back, and contacts who
compare notes find no ID of the payer's in common. A payment sent back names
the ID it came to, which its payer already holds. A payment received never
decides which ID is named, so paying an ID tells a contact nothing about whose
it is. MY IDS
(every ID made, when, its name, what it received, from the HISTORY rows each
receive names its ID on) is read on the phone and asks nothing of anyone, and
opens only past the phone's lock where one is set (Face ID or the PIN), so a
phone taken from its owner while open does not show who paid which ID; with no
lock set it opens at once, as the rest of the wallet does. Not
built: delivery over the onion (an ID names no onion address: Foxy's onion addresses
are per request and end with Foxy's visit). The ID is not a NUT-18 request,
because NUT-18 cannot ask a payer to blind (`ECASH-ID.md`).

**No messages between Ecash IDs.** A contact is paid and nothing else: the
page asks the phone for no chain of keys between two IDs and listens on no
contact's keys. The only Nostr keys Foxy listens on for an ID are the delivery
key and, after a restore, the recovery key (above). A first message an older
Foxy sends to the delivery key is refused as no payment.

Payment requests (NUT-18) are read by cashu-ts's decoder; Foxy's
own CBOR reader is gone. `tests/nut-vectors.js` runs the NUT-18 vectors through
it, and a crafted request claiming a 4 GB string is refused at once.

---

## 9. Known weaknesses, stated rather than found

Better to list these than to have them written up as discoveries.

1. **Continuing without Tor is possible**, for one session at most, confirmed
   in an iOS alert. §4.
2. **Tor runs in the wallet's process.** Its C library is built here from
   signed sources; the toolchain is trusted. §4.
3. **Snowflake's broker and STUN contacts go outside Tor.** §4.
4. **Resolved: iOS 17 is required**, so failing closed always rests on
   `ProxyConfiguration` with failover off. §4.
5. **The PIN gates the app and encrypts nothing.** The proofs sit in the web
   store. §7.
6. **Backup does not cover everything.** §6.
7. **Mint custody is absolute.** §5.
8. ~~Dead code from a fork.~~ Resolved. The bindings named here
   (`isKycRun`, `isPlaidRun`, `isCardHub`) were already gone; the last 11
   render values defined and used nowhere, and four screens with no markup,
   were removed. Render parity covers the 33 views that remain.
9. **`Web/index.html` is a generated artifact** of about 1.4 MB. Read
   `build/app/` (joined into `build/foxy-app.js`) and `build/markup.html` instead — `build/README.md`
   explains the relationship. `tools/pack-index.py` rebuilds the artifact,
   round-trips byte-for-byte, and recomputes the loader hash in the page
   policy.
10. **Release.** Builds are signed and reach testers through TestFlight.
    There is no reproducible build story for the app as a whole: the page, its
    libraries, Tor and IPtProxy rebuild byte for byte, and the Swift app does
    not.
11. **Price and candle data** come over Tor. The price comes from the first of
    mempool.space's onion, Kraken, Bitstamp, blockchain.info, Gemini and
    Coinbase to answer; the candles come from Kraken. The onion is asked first
    and beside Kraken, not in front of it: an onion has no exit node in its
    path, so none of the refusals the clearnet five meet — Coinbase's outright,
    Cloudflare's challenge, a rate limit on an exit address thousands share —
    apply to it, and it is the one that still answers when the rest are being
    turned away. It is a public address, the same for every Foxy, and naming it
    tells a watcher nothing; clearnet mempool.space was dropped when the onion
    arrived, so that one operator cannot satisfy the two-source rule below on
    its own. A failed price fetch is visible; a
    wrong one from a single source shows only in the dollar figures. For a
    payment typed in dollars the price decides how many sats go, so there two
    sources must agree within 2% before anything can be sent. Those sats are
    fixed when the confirmation has that price, shown as its headline beside
    it, and sent exactly. Before that the first source alone decided, the
    headline was in dollars, and the sats were worked out again at the tap.
    **One price for every Foxy (Build 34).** Every phone, at every mint, shows
    Flash's price, the one Forge itself uses, so all Foxy users see one bitcoin
    price, and every dollar figure is worked out at it
    (`build/wallet/98b-one-price.js`: every mint takes Flash's; a table can
    give a mint the market price above instead, and today gives none). Forge
    publishes no price; Flash's public GraphQL (`api.flashapp.me/graphql`,
    POST, no login, no cookie, no variables: the same request from every
    Foxy) is asked over the same route as the other sources, with no redirect
    followed, beside the market walk and never in front of it, at most once a
    minute while Foxy is open, and not until the launch's balance is in. Its
    answer, cents a sat as base / 10^offset, is refused unless it reads as a
    whole base and an offset from 0 to 20 in USD giving 5,000 to 1,000,000
    dollars a bitcoin (`PriceRules.flash`, and the page again, which reads the
    phone's hand-over as plain decimals only), with Flash's own time no more
    than 10 minutes old or 5 ahead. It is checked in the same round against
    mempool's onion and Kraken, asked separately: more than 2% from the middle
    of the two (when they are within 2% of each other) or from both (when they
    are not, or one answered), the market price is shown with a warning line
    naming Flash and a payment typed in dollars waits. With neither check
    answering, the walk's own market figure, when under 2 minutes old, is the
    check; with none at all, Flash's price stands for at most 10 minutes from
    its last passed check, and after an "off" only a passed check shows it
    again; then the phone behaves as before. A payment typed in dollars at
    any mint never waits for Flash: the last round's Flash figure, when under 75
    seconds old, goes once one market source asked fresh is within 2% of it;
    with no figure that young it is the walk's two agreeing sources as before.
    The automatic conversion's 2% guard is measured against the market,
    never Flash's (at Forge, Flash is the mint's own operator): while Flash's
    price is shown, against the market's figure under 2 minutes old, and with
    none the conversion waits; while the market's is shown, against it when
    under 10 minutes old, and older (a saved launch price included) the
    conversion waits. What this trusts: Flash,
    within 2% of an independent source, and for 10 minutes unchecked when no
    market figure can be had.
    Every Foxy now asks Flash's public price over Tor, once a minute while
    open, whatever its mint: Flash learns that a Foxy over Tor asked its
    price, and nothing else, not the mint (the request is the same from every
    phone). The chart stays Kraken's.
12. **A relay directory ships in the app.** Tor cannot build a circuit until
    it holds the microdescriptors of the relays it might use, and a first run
    has none: it downloads all nine thousand first, which was 37 of the 45
    seconds between launch and the first circuit on a phone.
    `Foxy/TorSeed/tor-microdescs.xz` is a copy of that
    directory, harvested from Foxy's own Tor by `tools/make-tor-seed.sh` and
    laid down once, on a first run only, by `TorSeed.plant`.

    It is not a trust boundary. Tor verifies every microdescriptor against the
    SHA-256 digest the consensus gives for it, and the consensus against the
    directory authorities' signing keys compiled into Tor itself; an entry that
    fails is dropped and fetched instead. A seed that is stale, truncated or
    tampered with therefore costs the disk it sits on and nothing else, and a
    cache Tor has already built for itself is never replaced by it.

    Nor does it say anything about the phone: the Tor directory is public and
    every copy of Foxy ships the same one. What it does change is what a first
    run asks a directory mirror for — the relays that have changed since the
    seed was made, rather than all of them. That is the ordinary shape of any
    Tor client that has run before, and less distinctive than the empty cache
    it replaces. It goes stale rather than wrong: an old seed covers less of
    the consensus and saves less time, which is why it is refreshed at release.
13. **`style-src` allows `'unsafe-inline'`.** Script does not.
14. **Host approvals stop new hosts, not a script already in the page.** It
    could still send what it reads through a host that is approved: a
    lightning-address comment, or a payment to an invoice of its own at the
    connected mint. A host's subdomains are approved with it, and the alert
    says so; a host carried over from the page approves only itself. After a
    Don't Allow, no alert appears for 30 seconds.
15. **PASTE asks iOS each time.** Foxy's own near-invisible paste control
    is gone (2026-11-24), so a paste is one tap and iOS's "Allow Paste"
    prompt, unless the person sets Paste from Other Apps to Allow in
    Settings > Foxy. A script in the page can still read the clipboard
    through `clipboard`, only past that prompt, with Foxy in front, and never
    anything that looks like a phrase. It can also read what the person pastes
    by long-press Paste into one of the page's text fields: WebKit hands that
    to the page with no prompt; a phrase is stopped there (`PagePasteGuard`),
    anything else goes through, as a paste into any web page does. A Nostr
    secret key (nsec1, ncryptsec1), also when split by spaces, line breaks or
    zero-width characters (review of b30/security, L3), is stopped and
    answered as nothing as a phrase is (the keeper, 2026-12-02, 6c), and so is clipboard text longer
    than 262,144 characters. A frame the page makes (the only place WebKit
    injects no script) is taken out as soon as it is added (`noFrames`), so
    there is no window left for a paste to reach. The phone knows Foxy's lock
    only by its own Face ID prompt: a lock that is the page's PIN pad alone,
    with no Face ID, it does not see, and there the page itself refuses PASTE
    under its lock (`pasteRead`). A Face ID "no" holds a paste off until a yes
    or a trip to the background, after which the lock is asked afresh.
16. **A PIN that is also the phone's passcode** unlocks more than Foxy: the
    PIN hash is in the web store and quick to try offline, and the passcode
    reads the seed item.
17. **Not yet tested on a real phone:**
    - real Orbot
    - a backup restore
    - the PIN wait
    - the seed blur during screen recording

    (Tor's startup and a return from the background have been run on a phone.)

Superseded from the earlier list:

- *the gate cannot enforce* — replaced by `Route`, §4
- *the seed in localStorage* — now in the keychain, §7
- *the Tor check is a round trip through Tor* — the check is gone, §4
- *no PIN or biometric* — both built, §7

---

### Added after the alignment review

- ~~P2PK keys are Foxy's own derivation.~~ Removed with the scheme.
- ~~Only sat keysets are restored.~~ Resolved: every unit a mint
  lists is restored, received and shown (`foxy.cashu.proofs.<mint>@<unit>`).
  Sending in another unit is not built and is refused (`TODO-LATER.md`).
- **Tor 0.4.9.6 logged internal `Bug:` warnings from its conflux (multipath
  circuit) code** when recovery switched its network off and on. Resolved by
  turning conflux off (`ConfluxEnabled 0`). In four simulator recovery trials,
  conflux on: 27 `Bug:` lines in one of two runs, recovery confirmed in 5.5 and
  5.8 s. Conflux off: none in either run, recovery in 7.0 and 7.6 s, first
  circuit unchanged at 18 s. Conflux mainly helps large transfers; a wallet's
  requests are small.

### Added later

- **A pay screen tells the receiver it is open (S4, 2026-11-26).** When a scanned Cashu
  request names an onion address and the pay screen offers PAY, Foxy connects to that
  address over Tor at once, so the slow part (Tor's rendezvous) is done before PAY.
  Nothing of the payment goes on it before PAY, and nothing of the wallet: only Tor's
  connect. The receiver's phone learns that someone has its code open, and when; not
  who, since the connection comes over Tor like every payment. It also means that
  scanning a hostile code makes this phone connect to the onion the code names, over
  Tor, without a tap on PAY; never a relay, a web address or any other host, never
  over a tap, offline, or for a request the screen refuses. One at a time, let go on
  every way off the screen and after 60 s. `ONION_EARLY_AT_SCREEN` in
  build/wallet/07-request-delivery.js switches it off; PAY then opens it, as before.

- **Anything that can open a card's address can start a tap.** A link in a message, a web
  page or a QR code carrying `https://getfoxy.io/card` makes iOS open Foxy, and Foxy then
  does what a card tapped on the lock screen does: the Foxy Card screen and the phone's
  card sheet. Nothing is read, sent or paid by that, the sheet can be dismissed, and it is
  ignored in the middle of a payment and kept while Foxy is locked (§1).
- **A chip card that holds ecash has limits of its own.** The app speaks Cashu
  Card 2.3 only. The card takes its clock from Bitcoin block headers, which no
  terminal can set, and has no time key; at its first set-up the phone gives it
  the newest block it holds, which becomes its clock even where a stranger's
  header had set it later. The card's PIN is typed on the receiving phone and
  sealed to the card's own key. A card with an owner blocks after three wrong
  PINs, which any reader in range can send. A card with no owner never blocks:
  each wrong try makes the next one wait longer, so nobody strands its money by
  guessing, and anyone with its PIN who holds the empty card for about 45 seconds
  can reset it and set it up again (the app does exactly that for CONNECT TO
  PHONE and for a set-up cut short). A payment the mint refuses after the card
  signed never goes back on the card: its money comes back to the holder's phone
  after its date. A card payment taken on trust when the till has no route, and
  the rest, are argued in `CARD.md`, *What it does not protect against*. The
  bridge actions that serve a card are in §1.
- **A lookalike card is accepted today.** The app can check a card's certificate
  (who issued it: the issuer's BIP-340 signature over the card's key, applet and
  build), but the check sits behind a switch, `CARD_CERT_CHECK`, that is off in
  this build, and the list of trusted issuers is empty. So no card is read for it
  and none is refused: anything that answers as a Cashu Card is taken as one. A
  till still says paid only when the mint has swapped the pieces, so a pretend
  card pays nothing, but a phone can load money onto it, or be shown a PIN typed
  for it. Not yet built: the trusted issuer keys, the DIY warning screen and face,
  the check before each top-up, refusing a DIY card offline, and any check of it
  on the native side (`CARD.md`, *The card's certificate (not yet)*).
- **A restore's reach.** A swap now asks for up to sixty shaped outputs, and a
  refused or lost request burns the counters it reserved. The walk's gap and
  the phone's window are 1,000 counters (`RestoreWindow.beyond`,
  `RESTORE_GAP`); seventeen such failures in a row with no success between
  would leave everything after them unreachable from the words. The same
  constant bounds how far past the last reserved index a lock private key may
  be asked for. For payments to a request, which anyone who has seen its QR
  can post (forged pieces, or genuine ones the sender spends between the
  phone's checkstate and its swap), the run is computed per mint and unit
  from one ledger of every counter reserved and not yet signed, written as
  it is reserved and ended in counter order by each landing
  (`foxy.counter.out`; a till's card payments, a lost card's take-backs and
  ANY WALLET's deliveries ask the same budget): such swaps go one at a time, one that could take the run
  past 500 is preceded by a swap of one of the phone's own pieces whose
  signed outputs end it, and with no piece to do that with, past 800 a
  payment by message is refused with nothing reserved until a payment that
  cannot be refused (locked to this phone, no locktime, the mint's
  signature proved) or any swap or Lightning receive of the phone's own
  there ends the run; no clock ends it, and the receive screen says so
  under a Cashu request. A tap is let go further, to 839, never to the
  gap. Heals cost at most 21 sats of fees a day per mint and unit. A
  payment kept for a later claim takes the same turn, and one its mint
  refused as not verified is asked again only 12 hours on. Each request also stops after three "spent" refusals.
  Payments to an ANY WALLET request (whose key is published and listened on
  for a year) go through the same run, and from its third refusal in a day
  only ecash whose mint signature can be checked reaches the swap; the rest
  wait in the inbox, ten at most, kept while the request lives and read
  again in a random order, one an hour let past the gate at random; with
  no room to keep one, the relays are asked for it again rather than it
  being refused. Both
  stay under the gap with a session's counter skips (160), however many
  days the attack lasts, and a swap a later launch finds was never made
  (the app killed with it out) adds its outputs to the run. The cost: at a
  mint and unit where the phone holds nothing, during an attack, payments
  by message that could be refused are turned away (the payer keeps the
  money) until such a payment lands. Taps and a till's requests are never
  stopped.
- **A piece left spendable while its swap is unanswered.** As the Tor window
  closes on a put-away top-up, a piece the mint says it has not taken stays
  in the pile (`freeInputs`). A request landing after that check spends it;
  the next payment offering it fails at the mint and drops it, and the
  outputs come in on the next connection. Bounded by the twelve-second rule
  on starting swaps; not closed.
- **The tap handshake hands the offer to whoever completes it** (found by a
  later audit, still open): what the QR already shows, to a phone that cannot
  see the screen. The gate that would close it against an active device is
  ultra wideband ranging, specified in `UWB-TAP.md` and not built; nothing at
  the Bluetooth layer closes it.
- **Foxy's Bluetooth question is kept by the page, not the phone.** Until the
  question is answered, the app starts no Bluetooth and the wallet's `tapReceive`
  and `tapPay` refuse (§1, `bluetoothAsk`), but the native side does not check:
  a script running in the page can post `tapReceiveStart` or `tapPayStart`
  straight to the bridge, and iOS's own Bluetooth question then comes first. The
  answer lives in the page's store (`foxy.bt.asked`), which the native side
  cannot read, and REJECT on it tells the phone nothing (after REJECT the page
  starts nothing until TAP is pressed, and iOS asks then; iOS showing Bluetooth
  allowed at launch, read prompt-free from `CBManager.authorization`, outweighs
  an earlier REJECT), so a native refusal
  would have to be taught both before it could refuse safely. Nothing is paid or lost by it: the question is
  about who asks first, not about money.
- **Any script in the page can say a beta's notice was seen, and turn reports
  on.** `betaReports` with `seen` or `on` is checked natively only for being a
  beta build (`Diagnostics.markSeen`, `setOn`), not for the opening screen's
  PROCEED having been pressed, so a script in the page can start beta reports
  without the person having seen what they carry. What a report can carry is
  fixed natively, field by field (§1, `betaStep`), whoever turned them on; an App
  Store build keeps and sends nothing whatever the page says. The opening
  screen writes down that the notice was told only once the phone has answered
  that it is seen, so a "seen" lost on the way shows the notice again at the
  next launch, and SETTINGS reads SHARE BETA REPORTS as off until the phone
  holds it seen.

## 10. Out of scope

**Settled**, after the review. Each of these is excluded
deliberately, and the reason matters as much as the exclusion — a reviewer
should know what was not looked at, and why, rather than infer it.

- **Tor, Tor.framework, IPtProxy, and Orbot.** Foxy embeds the first three and
  can work alongside the fourth; it cannot audit any of them. What it can do:
  pin their versions, build IPtProxy reproducibly, refuse every request while
  Tor is not ready, and believe Orbot only under the checks in §4. *(This
  line once read "Orbot, Mullvad, or any other tunnel provider", when Foxy
  depended on them for its privacy.)*
- **The Cashu protocol itself, and `cashu-ts` as a library.** This is the
  exclusion to look at hardest: `cashu-ts` builds every proof and secret in
  the app. `Web/VENDOR.md` establishes that the shipped copy is genuinely
  `@cashu/cashu-ts@4.13.1` and unmodified. It does not establish that the
  library is correct, and nothing here does.
- **The mint's own infrastructure.** A mint can keep the money without any
  software failing. That is §5, and it is a property of Cashu rather than a
  defect to be found.
- **iOS platform vulnerabilities.** Out of reach, and a jailbreak or a
  WebKit exploit defeats every control in this document.
- **Physical coercion.** The PIN in §7 does not help here and must not be
  relied on for it. Someone who can compel you can compel the PIN.

---

## 11. What the review prioritised

The order proposed before the review, which it followed:

1. **Seed and key handling** — generation, storage, protection class, backup
   exposure. The highest-value area and the least examined.
2. **The web/native boundary** — what the bridge exposes and whether any of it
   can be reached in a way that was not intended.
3. **The gate's real guarantees**, as opposed to its intended ones.
4. **The proof lifecycle** — the reconcile path that can drop proofs, the
   pending-split file, and what happens to money mid-operation when the app is
   killed.
5. **The hand-rolled crypto**, now vector-checked but never reviewed by a
   cryptographer.

---

## 12. What the review changed

Twenty-two findings, numbered and titled as in the report. This file used to
say all were addressed when the review closed; a re-check found
three still partly open (9, 13, 17), which were then fixed. A second re-check,
against the report's own text, found this table had numbered the
last four findings differently from the report and dropped the sub-points of
13, 20 and 21; the residue in 13 had been missed that way. Status:

| # | finding | status |
|---|---|---|
| 1 | every phone backup carries the whole wallet | closed; the web store is excluded from backups and protected `completeUnlessOpen` (one class below `complete`, so storage still works while the phone is locked); the seed is in the keychain, this device only (behind Face ID or the passcode once the person turns that on) |
| 2 | a payment link can name its own price | closed; the amount must match to the millisat, and an invoice with no amount is refused |
| 3 | the "not through Tor" screen leaves the wallet open | closed; the design was replaced by `Route` |
| 4 | the background invoice pollers skip the gate | closed; every poller asks the route first, and the WebSocket is never opened |
| 5 | the native price and Tor-check calls have no tunnel check | closed; refused natively unless Tor is ready or the person continued without it; the Tor check and the network monitor are gone |
| 6 | a copied token syncs to every Apple device | partly open by decision: device-only with a 120 s expiry, not cleared when Foxy goes to the background |
| 7 | the web view has no navigation policy | closed; only the staged folder loads, and the bridge answers only its main frame |
| 8 | two bookkeeping routines trample each other | closed; one lock over every read-then-write of the proofs (18 operations). It re-opened for the on-chain paths, which read the pile, waited on the mint and wrote it back outside the lock until that was fixed: ecash that arrived while a payout's split was in flight was written over (`tests/onchain-faults.js`) |
| 9 | a payment in flight is booked as paid | closed, including lightning addresses and the 150 s backstop |
| 10 | the wallet takes the mint's word that money is spent | closed; quarantine, put back only if UNSPENT; only seed-derived proofs are dropped |
| 11 | a QR code can point the wallet at a cleartext mint | closed; https, or http only for `.onion`, on the typed and scanned paths; no transport-security exceptions |
| 12 | a failed first storage write loses the new seed | closed; the seed is made and stored by Swift, and one the keychain has not confirmed is never used to connect |
| 13 | fork residue: the More screen rows, the demo QR, the domain chips, the notification title, the dead sheets | closed. The rows, chips and title went first. Still shipping after that: a "Sign in on another device" sheet whose QR image encoded a company's web address, ten more sheets nothing opened (card read and delete, sign-out, POS exit keypad, PIN, support, delete, ways to receive, higher limits, add bitcoin) with the GET HIGHER LIMITS button, and `renderUnbound`, the fiat prototype's values no markup bound. All removed. A second pass took the confirm-delete sheet (nothing set `askWhat`), POS mode and its test, and 26 methods the prototype left behind — sign-up, the card and bank flows, the map, the layout editor. A third pass took the fiat swap, cash-only mode, and seven screens the app still named but nothing drew |
| 14 | imported backups fake a balance; one mint under two spellings splits the money | closed; imports are de-duplicated and mint-checked, and mint URLs are canonicalised |
| 15 | an invisible paste button can be parked over anything | closed 2026-11-24: the control was removed; every PASTE reads through `clipboard`, behind iOS's Allow Paste prompt, and seed phrases are never handed to the page |
| 16 | notifications can be faked, amounts show on the lock screen, the log guard is bypassed | closed; two fixed texts, no amounts, rate-limited; the page's console is silenced in Release and native logging never reaches the system log. Release keeps the field log in memory and a redacted connection diary on disk (Logs, §4) |
| 17 | a payment request moves the wallet to a strange mint | closed; a card naming the mint in full before connecting, and every switch path refuses while money is moving — including the transfer between mints, which connects to the destination to quote and did not wait until that was fixed |
| 18 | the embedded runtime's remote-code loader | closed; the runtime was replaced by an in-repo renderer |
| 19 | two unused helpers, `burn()` and `restoreFromSeed()` | closed; both removed |
| 20 | smaller items in the wallet core (five) | closed: the platform UTF-8 encoder; payment requests decoded by cashu-ts and fuzz-tested; the LNURL checksum verified, https required and callbacks through the host checks; quotes past 50 kept in a second list that is still swept; the refund-key counter removed |
| 21 | smaller items in the shell and tooling (four) | closed: the network monitor is gone; the paste host is torn down on stop, on page loss and on re-placement; seed words are no longer in the page; `foxy-walk` skips secret screens. The camera overlay is still hidden rather than removed, deliberately, with the capture session stopped |
| 22 | the bundles can't be rebuilt | closed except qrcode: cashu-ts and bip39 rebuild byte for byte; React and ReactDOM from React's signed tag; Tor from signed tags, rebuilt again by the weekly `tor.yml` workflow on a GitHub-hosted Mac; IPtProxy to its recorded checksums. qrcode.js is the npm release's own file, checked against it and its git tag. The runtime that broadcast component metadata is gone |

The seven urgent ones, as they stood when the review closed:

| finding | what it was | now |
|---|---|---|
| backups | the seed and proofs rode in every iCloud and iTunes backup | the web store is excluded and file-protected |
| a payment link naming its own price | the invoice a lightning address returned was paid unchecked | the amount is compared to the request and a mismatch is refused |
| the blocking screen | stopped taps, not traffic — the wallet's flag stayed set | a failed verification closes the wallet |
| background pollers | the invoice sweep and quote watcher never consulted the gate | all of them do, plus the socket |
| native calls | price, candles and the Tor check ran with no tunnel check | refused natively unless the user chose exposed mode |
| the clipboard | a copied token synced to every paired Apple device | device-only with a two-minute expiry |
| navigation | the web view would follow any navigation and hand over the bridge | an allowlist, file-only |

**Since then.** The blocking-screen, poller and native-call rows
describe the superseded gate:

- Native calls are now refused by `Route` unless Tor is ready or the person
  continued without Tor in an iOS alert (what the table calls exposed mode).
  The Tor check is gone.
- The page cannot reach the network at all, so the mint WebSocket is not only
  gated but never opened.
- Pollers ask the same route state before each attempt.
- On top of the navigation allowlist, the bridge now answers only the staged
  page's main frame, and `open` is removed.
- The backup row is extended: the seed is in the keychain, and the install
  marker is included in backups so a same-phone restore keeps it.

**Later, two things a re-check should look at.**

- **Finding 9's line moved, for money coming in.** A receive is written to
  history as settled when the ecash *arrives*, not when it is swapped into this
  wallet's own secrets. The swap follows immediately — the delay it used to sit
  behind has been removed — so the gap is now a round trip to the
  mint rather than minutes, but it is still a gap. The balance already counted
  it (`unclaimedSats`), so this makes the two agree rather than widening either
  on its own, and the claim rests on the proofs being locked to a key only this
  phone holds: the payer cannot take them back and nobody else can spend them.
  What it does not survive is a mint that will never swap again — history and
  balance would both show sats that cannot be spent. Finding 9 was about
  outgoing payments booked before they completed; this is the incoming mirror
  of the same question, and it is named here rather than left for a reviewer to
  find (`build/wallet/20-helpers.js`, `tests/p2pk-round-trip.js`).
- **Tap to pay puts a radio on the air**, which the reviewed app did not have.
  The receiver advertises while an invoice with an amount is on its screen: it
  arms itself by default (BLUETOOTH TAP, which the person can turn off,
  leaving a press of TAP or a shake), and the payer never advertises. §1 has
  its bridge actions and `TAP-TO-PAY.md` has the handshake and what a listener
  nearby can learn. It was wrong once, in the way that matters: the page armed
  from the home screen as well, left over from when the payer was the listener,
  so Foxy broadcast whenever it was open (since fixed). The guard that should have
  caught it tested the mechanism — does `advertise()` refuse unless armed —
  rather than the policy, which is who may arm.

Three findings were the author's own mistakes and are recorded as such: the
demo receive address came from a PII scrub that put a
real custodial service's address on a live screen; the reconcile race was documented here
as a double-report nuisance when it was silent money corruption; and the
release console guard was defeated by the app's own console mirror, which had
not been checked for.

Two mechanisms for tunnel enforcement were investigated and both turned out not
to exist as described. That is recorded in §4 rather than quietly dropped.
