# tests

```
npm ci                                   # jsdom and typescript, pinned in package-lock.json
node tests/run.js
```

`sh tools/check-all.sh` runs these with smoke and the other offline checks, and
is the list of what runs: this file describes some of the suites, not all. It
writes no tracked file: smoke packs the page into a temporary folder and
compares, and `python3 tools/pack-index.py` is what regenerates
`Web/foxy-wallet.js` and `Web/index.html` after a part changes. Smoke checks
15 and 18 say SKIP, counted in its summary, where IPtProxy or Tor is not built
(always, on CI): a SKIP is not a pass.

Third-party files that only tests use are pinned by size and SHA-256 in
`python3 tools/verify-vendor.py` (and so in every `check-all`):
`tools/acorn/` (acorn 8.18.0, MIT, for `tools/check-undefined.js`) and
`tests/reference/dc-runtime.js` (the old design-tool runtime, for
`render-parity.js`). No test uses a font file of its own. `Web/VENDOR.md`,
"Fonts, images and icons", says what they are.

These test `Web/foxy-wallet.js` (joined from `build/wallet/`) directly — no
framework, no build step, no restructuring.

## What is here

**`harness.js`** loads the wallet in jsdom with the globals it expects, and can
stub enough of cashu-ts to get through `connect()` — most of the wallet's
surface is unreachable until `mintUrl` is set, and only `connect()` sets it.
Its native side is **`nativePhone`**, a mock of the phone that keeps the seed,
the words and the counters and answers the whole "seed on the phone" contract
(`build/wallet/03-seed-counters-logs.js`): every wallet test runs on it, since
the wallet has no other seed path and refuses to connect without a bridge. On a
stubbed cashu-ts its secrets are stand-ins; with the real one (`loadReal`) they
are NUT-13's. Its rules and its words for each refusal come from
`fixtures/native-rules.json`, the only copy of them: the mock answers by it, and
the Swift that ships is compared with it (below), so neither side can change
alone. They are, as native keeps them:

- `00` keysets share counters by derivation index (id mod 2³¹ − 1), keyed by
  the first id stored;
- a counter moves at most 100 past next (`counterReserveAt`, `counterAdvance`),
  or to a range `restoreSecrets` served this session (`counterAdvance`), and
  never past 2³¹ on a `00` keyset: "too far ahead";
- `countersImport` once per install ("counters were already imported"), 256
  keysets at most, and no seed needed for it, a count-0 peek, `counterAdvance` or
  `counterSnapshot`;
- two candidates at most; kept after `seedAdopt`, which raises counters to 1000
  short of what they were served; dropped by `phone.background()` and by a page loaded again;
- `seedMigrate` compares with a saved seed whether its window is open or not, and
  only an answer about the words, `seedStatus` finding a seed, `seedCreate` or an
  adopt close the window; an error never does;
- one seed screen at a time ("a seed screen is already open"), none within 10
  seconds of a cancelled Face ID (`hooks.unlock`), and an open one closed by a
  seed change.

`phone.refusals` lists every refusal, and the live harness counts "too far
ahead" and fails on one. The same mock is `tools/live/harness.js`'s phone.
The mock tests each rule ("phone mock: …" in `run.js`); the rules come from the
contract, not from Swift, and `FoxyTests` is where native itself is checked.

**`proof-shapes.js`** holds what Foxy reads to the shapes a mint makes: a token's
proofs (a secret of text, C a point, a keyset id of 8 or 33 bytes, a DLEQ of
32-byte numbers), an HTLC proof signed by its own key never taken as signed for,
and a mint's answer that names a key twice, or cannot be read, refused.
**`vendor-pins.js`** checks that the from-source vendor checks hold each clone
to the commit its tag named.

**`request-locks.js`** pays payment requests that ask for a lock: the lock Foxy
makes (one key, a date with one refund key, the one-signature flag) goes on
every proof exactly as asked, and every other lock (an HTLC, an x-only key, two
keys, a tag Foxy does not know) is refused whole, with nothing made or sent.

**`p2pk-round-trip.js`** runs a payment request's lock end to end with the real
cashu-ts and the harness's mint: the lock goes into the request, a token is made
against it, and only the right key opens it — with every NUT-11 shape that names
this phone *and* somebody else refused. It also runs the half
the derived key exists for: the key comes from the seed at NUT-13's P2PK path,
so a token whose row is gone still opens, and one made on one phone opens on
another that has only the twelve words. The path is derived a second time in
`harness.js`, from node's own crypto and sharing no code with the Swift, and
`FoxyTests/P2PKTests.swift` checks that second implementation's BIP-32 against
the standard's published vector 1 — so the chain is the spec, then two
implementations that agree.

**`tap-offer.js`** and **`tap-settle.js`** are the two halves of tap to pay that
run without a radio. The first lifts `syncTap` out of the built app and asks
what goes on the air and when: that nothing advertises from home, that a
receive screen arms itself, that the payer listens from home and from SEND and nowhere else,
that a screen armed before its invoice exists goes on the air with nothing and
sends the offer when it arrives, and that none of it tears down a link a
payment is crossing.
The second asks what the payer does with the receiver's last word, and what
`requestDelivered` forgets on the strength of it.

Both carry a rule rather than a call where they can. `tap-offer.js` reads the
tap source and fails if any `sendPhase` test is written as a truthiness check
instead of naming a phase — three separate bugs in one afternoon came from that
one habit, because a *finished* send leaves `'settled'` behind.

**`onion-fallback.js`** covers the other way a payment reaches a phone: an
address the screen has finished with keeps answering for ninety seconds, because
a payment can be crossing to it, and every posting attempt is bounded by what is
left of a thirty-second budget. Both numbers came from a measurement — a tap
whose link dropped took about two minutes and delivered nothing, against an
address destroyed 1.6 s after the screen changed.

**`amountless-invoice.js`** is about a Lightning invoice that names no amount:
that it reads as an invoice rather than rubbish, that an amount is asked for
rather than the invoice refused, that a mint which cannot pay one is named
before anything moves, and that an amount offered beside an invoice which
already carries its own is refused — the invoice is what the payee signed.

**`send-fee-check.js`** and the last part of **`home-first.js`** are what hold
the send confirmation's states. The first draws `confirmSpec` and `requestSpec`
for each: CHECKING (the FEE row saying the same word) while a connection is on
its way or a question is out, NOT ENOUGH when the wallet's own sum
(`payNeed`, `pay`'s `meltNeed`) says the balance does not cover the payment and
its fee, and the card with no TRY AGAIN when the send is refused all the same.
It also lifts the app's own ways back from a send that did not happen, and
pins that each leaves the screen stack as it was before SEND (the
confirmation, or the amount screen for a balance, with no entry of the
confirmation left behind; the card for a connection that never came pushes
nothing), so one press of the back arrow leaves.
The second lifts the app's methods onto a real wallet at a fake mint and a fake
address server and moves the route as the native side does: a scan while Tor is
connecting reaches its confirmation held, the route coming up looks the address
up and quotes the fee by itself, Tor giving up says the card, no network
at all is as it was; and then it mounts the real page and reads the button off
the DOM, because only the page makes the route coming up an update.

**`long-exact-set.js`** holds `sendShortfall` and `sendToken` to one rule for
pieces on hand that make the amount exactly (`exactGoesAsIs`). With a route, a
set of more than 24 is swapped for a handful, and at a mint that charges the
swap's fees may not fit; the check used to offer such a send and the send then
refused it. It builds the pile and asks both: refused together at 100 ppk with
30 pieces and with 25, and both yes when a larger piece lets the swap make it,
with 24, past the mint's cap, with no route, and at a mint with no fee.

The same rule is held where the other screens ask it. A payment request is
judged by the wallet's `sendShortfall` (which is `sendToken`'s own sum) in the
first, and in the second at a mint that charges for what it swaps: the offer's
button NOT ENOUGH in the wallet's sentence, the payment made all the same
refusing in those words, and a tap payer telling the receiver it gave up as
the offer opens. **`onchain-flow.js`** draws the on-chain confirmation against
the wallet as it ships (`onchainNeed`, the mint's fee for the split, the
payout refusing in the same sentence, and CHANGE THE SPEED left to choose);
**`counter-refusal.js`** has a payer short by the mint's fee refused before the
question asked first, with nothing crossing the link; and **`amount-entry.js`**,
**`flashcard-money.js`** and **`flashcard-screens.js`** hold the card's room on
the ADD FUNDS keypad (`cardLoadFits`, which is `cardPrepare`'s own cut and
check; the line under the figure; NEXT).

**`card-headers.js`** holds one header on every screen with a round back button, SET AMOUNT's: the
title in the top row with the button, then the divider, then the subtitle (NAME CARD, with no CARD
NAME label, the card's PIN pad, CARD LIMITS, RESTORE CARD, MAX PER SECOND, and the app's screens that
drew the title under the buttons); WELCOME TO YOUR FOXY CARD; and the welcome's card on its turntable,
turning by itself, turned by a finger, and only by hand where less motion is asked for.

**`card-spin.js`** holds the card's own screen on the welcome's turntable (one `fcSpinOn` for both): its
picture in a stage with both faces at its old size and place, turning by itself, turned by a finger,
only by hand where less motion is asked for; the loop stopped under the menu, a stage, a tap or with
Foxy put away and going on from where it stood when that is gone; stopped for good, every listener
off, when the screen is left; and the swipe home never starting on the card.

**`flashcard-card.js`** is the model of the Cashu Card the page suites tap: protocol 2.3 only,
answering as the frozen 2.3 applet does (`BUILT`), every profile with it: keys per load (every piece
locked to P + t*G of its date, t drawn from the card's secret c; GROUP_KEYS; LOAD_PROOF P2 bit 1 and
SPEND_ALL_BEGIN P1 bit 1 or 6A86), keyset keys taught and shown before change is made or loaded,
the paid list and the 300 loads of a day, the no-PIN window and the floor of every payment's wait,
the claim held six askings, a card with no owner's held history and PIN wait and reset by the PIN,
the certificate, INBOX and the hand-over. A test gives it its keys, its c and its installation,
and the hooks a recording needs (`setNewKey`, `setNextC`, `markTaught`, `markShown`) are listed at
the top of the file. **`flashcard-model.js`** holds it to the applet's own recording
(`fixtures/flashcard-transcript.json`, made by the applet's `testWriteTranscript`): the model is
given the simulated card's keys and c (`fixtures/flashcard-transcript-keys.json`), every command is
sent as recorded, what the recorder did off the wire is done too, and every answer but a signature
is compared to the byte; signatures are verified under the card's key for the payment's date. It
runs **`flashcard-card-cases.js`**, the rules a recording does not reach, each confirmed on the
applet. **`flashcard-applet.js`** (opt in, not in check-all) holds the model to the applet as it
runs, over the card repository's line bridge (`sh tools/cardsim/run.sh 47435 plain`): every
instruction at six P1s on a new, a just-claimed and a locked card, and set-up with the claim's
askings and c read sealed, loads under keys per load, keyset keys taught and shown, payments with
the card's own change, LOAD_CHANGE, the paid list, the waits, the allowance, the day, REFRESH,
INBOX, the hand-over, RESET_CARD, a card with no owner, the certificate and the shared cases, each
command sent to both and compared.

**`flashcard-mend.js`** holds the change a till bound to a key that is not the mint's (card
software 1.22), against the model taught LOAD_CHANGE and RESET_CARD's let-go: LOAD_CHANGE under the
bound key from anyone, another key refused 6A80 with no PIN, 6982 with no grant or hold, 6985 in a
tap that paid and taken with them; the let-go's every refusal and bit 4 of the log; the owner's
phone mending at its next tap (`cardMend`), VIEW AS GUEST mending in its held tap, `cardGiveUp` by
the owner's proof and under the PIN and the hold, 1.21's "This card’s software cannot do that.", and
the card screen's FINISH THIS CHANGE and GIVE UP THIS CHANGE, the second only where an opening is stuck.

**`flashcard-whole-c.js`** holds LOAD_PROOF's 04 form (3.0, D212): the model takes a piece with its C whole and stores it as the
33-byte form does, refuses points off the curve, and answers 6B00 on a chip whose key agreement failed its set-up test; the page sends
every piece with the mint's proof in that form to a 3.0 card, falls back to the 33-byte form on 6B00 and remembers it per card.

**`flashcard-owner-after.js`** holds an owner's write with no second read: after the load the owner-only facts (limits, rate,
day, no-PIN window, log) are asked in the same selection under the write's grant, and the card answered is what a fresh owner's read
says, used places freed or not; a write that taught keysets is read again as before.

**`flashcard-tap-time.js`** holds five seconds a tap: the budget (110 ms a piece and the tap's own
commands), a first load of one binary set ($25.00 is sixteen pieces), later loads and change deepening
the drawer a whole set at a time inside the budget (the table of pieces and exact payments), the load
sent to the phone as lists of constant-size commands (and one at a time by a phone that cannot), a
card that leaves part way through a list, no read after a write that went whole, and the page's
background work waiting while a card's sheet is up.

**`flashcard-units.js`** holds the card of software 1.23, dollars and bitcoin on one card at
its one mint, against the model taught 1.23 (`software: 23`, held by `flashcard-model.js` to the
part of the applet's 1.23 recording that is its own): the table of keysets and its mark, 6A99 to
6A9D, a 1.23 card of one unit read and paid as a 1.22 card is, two units loaded (labelled, P2 = 1)
and read (format 5, the table), the bytes of a load of each unit, a limit with its rate and a
payment of each unit, one ceiling in cents across both, the rate written, re-pegged past 2% and
asked about when far off, the holder asked which currency pays, SWAP with a tap at each end, the
drawer four deep in each unit, a card of 1.22 sent nothing new, the log and the receipts by unit,
and the card's screens: two pills, WITHDRAW asking which currency first, PAY FROM WHICH? and the
rate guard.

**`flashcard-holder.js`** holds the card of a holder with no phone (card software 1.22)
and the set-up's own screens, against the model of the card taught 1.21 and 1.22
(`software: 21`, `software: 22` in `flashcard-card.js`). Of the card: SELECT's 01 15 and
01 16, 6A97 on a card with no PIN, a load on a card with no owner (6A90 on 1.21, under
the PIN on 1.22), the claim's six askings, SET_LIMIT's PIN form, the history held for
nine askings and answered at the tenth, refused in a tap that paid and no payment after
it. Of the wallet: set-up with the holder's two numbers, set-up for somebody else (no
owner, no key of this phone's), VIEW AS GUEST (nothing kept) and TIE OWNERSHIP. Of the
screens: CREATE A PIN and RE-ENTER PIN, YES and NO and the wheel with its seconds line,
SEND > FOXY CARD to a new card that this phone sets up and does not own, VIEW AS GUEST
and TIE OWNERSHIP TO THIS PHONE, RESTORE LOST CARD, the swipe between home and the card,
and no daily limit on the card's screen.

**`flashcard-send.js`** holds SEND on a card's own screen: the card's tiles
RECEIVE and SEND, SEND MONEY in card mode (WITHDRAW, PASTE, CONTACTS and TYPE,
the camera as ever, and card mode gone however the flow is left), the
confirmation's FROM / FOXY CARD row and NEXT, and NEXT reading the payment's
total off the model card as a till reads it (the PIN, the per tap limit's
wait, another card refused) before the app's own payment melts the pieces the
card paid, held to one side for it (`cardOutHold`). A melt the mint refuses,
a quote that ran out, a melt with no answer that later reads UNPAID, and a
hold left behind all put the card's money back on it at its next tap; the
card, the mint and the books are asked each time. It lifts the send flow's
methods out of their files (`appOn(ctx, start, { send: true })`).

**`flashcard-onchain.js`** holds SEND on a card's own screen to a bitcoin
address, at a test mint that pays on chain (NUT-30): the phone's own on-chain
confirmation with NETWORK ON-CHAIN, FROM / FOXY CARD, the fee's reserve in
dollars over its sats and NEXT; the card read for the amount and the reserve;
its pieces held, then melted on chain by the wallet's own `onchainPay`, PENDING
and followed. The reserve the transaction did not use, a melt the mint answers
UNPAID, one whose answer never came and later reads UNPAID, and a hold left by
a closed Foxy are all owed back to the card: YOUR CARD HAS MONEY WAITING at
launch, and the next tap puts it on (with its PIN, on a card that has one).
Each is owed once, however often the retry, the sweep or the hold asks again.
A wallet that refuses by throwing once the card has paid gives it all back at
once, NOT PAID. Change held when Foxy closed is said when the connect's sweep
ends. At a mint that signs the change only when the transaction confirms
(`changeLater`), and after a lost answer, the watch restores the change from
its counters at PAID: the card's to the card, the phone's to its pile, the fee
brought down by it. Below the mint's floor the phone's own
words refuse it; the per tap limit's wait applies to the whole read; the books
add up at every step, and every timer the app starts is shown to stop.

**`flashcard-usd-receive.js`** holds CARD on a receive into the dollar balance,
at a test mint with two balances: CARD only once the mint has made the invoice,
the card tapped for the invoice's own sats and no others (the PIN pad and the
screen behind the sheet say the dollars with the sats under them), those sats
paying the invoice so that its own watch lands the cents, the bitcoin balance
left as it was, the code kept while the card pays it, a refusal over the card's
daily limit leaving the invoice unpaid, a mint's fee for the payment taken from
this phone's bitcoin (and PAID IN BITCOIN, in plain words and with no melt sent,
where there is none to pay it), a code with under fifteen seconds left swapped
for a new one before any card is asked, a code that runs out while the PIN is
typed kept as bitcoin with no melt sent, a payment still with the mint holding
the code until it answers, and a bitcoin receive's CARD as it was. It lifts the receive's methods out of their
files (`appOn(ctx, start, { send: true, receive: true })`).

**`deep-links.js`** holds what a link from outside Foxy may do. The first half is the
Debug-only `foxy://` hashes. The second is the one link a Release build takes, a
card's address (`https://getfoxy.io/card`, raised by a card's tag and handed over by
iOS when its banner is tapped), which tells the page only that a card was tapped.
It reads the Swift as text where the other language is (the one message, the
entitlement, the order of a return and a lock), then drives `cardTapRule` for every
screen the app has (a new screen fails it until it is named as a place to leave or
not), the facts it is made from, a request that is kept while Foxy is locked or
starting and its minute, and a second request being the same tap. The pure Swift
(the address, the hold and its retries) is `FoxyTests/CardAddressTests.swift` and
`CardTapDeliveryTests.swift`, run by `tools/nativetests`; **`flashcard-screens.js`**
begins a real tap from the address, against the model of the card.

**`arrival.js`** holds the same address on a first run: a person who tapped a card
without Foxy installs it and taps again, and the phone keeps the address as an
arrival (`CardTapDelivery.swift`, `Arrival`) and asks the page about it until home
is first reached. It drives the first run (the launch, the mint's notice, the
question of what to hold, the lock, a page loaded again) with a new card in reach,
and checks that each step is kept, that the card's screen and WELCOME TO YOUR
FOXY CARD are the first thing after home, once, and that an arrival after home
was reached is left to be the tap it always was.

**`two-balances.js`** holds the wallet's half of a mint with two balances,
sats and dollars in cents: which units the mint issues, the choice of what to
hold and the two remembered starting units, the pile guard (a piece goes only
into its own unit's pile), the one token encoder that refuses mixed units, a
dollar invoice and its minute, a payment from either balance, dollar tokens,
restore and the books, each per unit and never one figure added across units.
It runs the page as it ships against the harness's mint with a usd keyset;
`tools/live/two-balances.js` does the same at a real Nutshell with fake money.

**`two-balances-screens.js`** mounts the real page on a stand-in wallet and
drives the new screens as a person does: home with two pills or one,
CURRENCIES (each mint's choice, and the swap of all of the other currency
it asks for), CURRENCY once per flow, the dollar keypad and invoice,
CONFIRM PAYMENT's WALLET button, the picker and the automatic switch, a
dollar payment whose price moved (back to the confirmation, asked again),
ADDED TO / FROM in each unit, UNCLAIMED ECASH per unit, history's DOLLARS /
BITCOIN tab, and the refusals of what dollars cannot do yet.

**`send-quote-first.js`** holds CONFIRM PAYMENT's wait at a mint with two
balances to the balance that pays: PAY as soon as that balance's quote is in
and covers the payment, the other's filling in behind it, and dropped and
asked no more if it lands after PAY; the other's waited for, and the payment
switched to it, only when the chosen balance is short, never because the mint
gave it no quote; after a send that did not go (the mint refusing, Tor
reconnecting and TRY AGAIN, an address with no connection), the dropped quote
asked again on the confirmation, on the invoice already held, so the other
balance is never PAY with no figure; a new question (the price moved) asking
both afresh and nothing more; a mint with one balance and a card's payment as
before. The app's own methods over a real wallet at the harness's mint, each
balance's melt quote answered after a delay of its own.

**`home-shield.js`** mounts the real page on a stand-in wallet and checks the
round shield that took the Tor banner's place on the money card: each of the
banner's states drawn with its colour, mark and label, its tap the banner's
own, a turn to IP EXPOSED said once with a pulse whose timer stops; the
one-balance home as the two-balance card with the bitcoin pill and the
backup's ! on it; and the card's screen headed by the card's own mint, with
SWAP only for a card that reports two units.

**`two-balances-swap.js`** holds SWAP, dollars into bitcoin and back at one
mint, across both of its halves: the wallet's `swapQuote` / `swapRun` and the
screens of `build/app/26i-swap.js`. The first part lifts the app's swap methods
onto a real wallet at the harness's two-unit mint and goes through it as a
person does (the direction, the amount, the confirmation and its rows, SWAP,
SWAPPED), then a rate that runs out on screen and is asked again with CONFIRM
NEW RATE, a confirmation left alone that stops asking, the mint refusing the
payment (nothing held, the pile whole), and a swap cut off once its payment has
gone (the card, home's held pill, and the next connect finishing it). Then
what is typed arrives and the fee goes on top: $ 1.00 typed is RECEIVING $ 1.00
(in dollars, or bitcoin the mint values at $ 1.00) and SPENDING it and the fee,
both ways round, in either unit, at a mint that charges for pieces and at one
that charges nothing; NOT ENOUGH on the keypad with what would fit, from the
guess and from the mint's own refusal; the reserve's unused part coming back.
Every page's books close per unit. The second part mounts the real page on a stand-in
wallet and reads what it draws, down to both pills glowing on home.

**`swap-run.js`** counts what a swap between units asks the mint once SWAP
is pressed, on a real wallet at the harness's two-unit mint (which says it runs
Nutshell and settles its own invoices at no routing cost, as Nutshell does):
the melt and the claim and nothing else when the pieces the cut would spend go
to the melt whole and the rest comes back as its change, or when the pile holds
exact pieces; the cut first, as before, where the change could not come back
and for every payment that is not a swap; change on the melt only at a mint
that says it does NUT-08 and runs Nutshell or CDK, and never more over than the
need; a mint that kept part of the change said, its kept part in the fee, and
marked so it is paid exactly from then on, across a relaunch and when the
sweep settles the melt; a pending swap's pill naming all that is with the mint;
no question about the invoice before its claim, the question again (with its
full half minute after a slow refusal) when the mint answers "quote not paid",
and the sweep for any other refusal; a claim's lost answer restored from its
own ranges; a piece spent elsewhere met by the melt and taken out of the pile;
the blanks cashu-ts sends counted against the rule that says the change fits;
and a Lightning deposit still asked about before its claim. Every page's books
close per unit.

**`swap-dollars.js`** holds a swap's amount and its confirmation, on the real
page and a stand-in wallet with a fixed rate. SET AMOUNT opens in dollars both
ways round, and the ⇅ turns it to sats and back at the mint's last rate; what
is typed is what arrives, never converted at the phone's price: in the unit
that arrives it is the invoice (`get`), in the unit that leaves it is what the
mint values what arrives at (`worth`), and the fee goes on top. No price
refuses the ⇅; NOT ENOUGH says what would fit with the fee; ALL OF IT is the
balance that leaves; a switch after a rate drops it. The confirmation is the
four blocks in order, RECEIVING, FEE, SPENDING and the mint's RATE, both ways
round, with sats lines only under bitcoin and the fee, and a countdown whose
clock stops with its screen and with its rate.

**`bridge-matrix.js`** holds THREAT-MODEL.md §1's table of what each bridge
action needs to the Swift that implements it. It reads both of the page's doors:
`bridgeAsk(` and `nativeJson(`, which is how the seed, counter and lock-key
actions are asked for. Reading only the first left nineteen actions outside the
one check that looks from the page outwards, so a typo in any of their names
would have reached the phone as an unknown action and been invisible here.
`FoxyTests/BridgeTests.swift`
already asserts the action table is exactly the documented list; this asserts
what stands in front of each action — the route check, the seed queue, the
one-change lock, the alerts, the screen queue, the presenter, the throttle, the
paste rectangle's limits. Both directions: a row claiming a gate its handler
does not have (the table flattering the code) and a handler with a gate no row
mentions (the table falling behind) both fail. It reads the sources as text, as
`BridgeTests` does with the document, because a Swift version would need
`FoxyBridge`, which the test package cannot build — so it would run only on the
simulator, where CI never reaches it. It prints what it does not check: each
action's own argument checks, and Face ID, which `SeedVault` enforces on the
read.

**`integration-vectors.js`** runs `tools/check-integration-vectors.js` against a
made-up folder of copies: matching copies pass, one byte changed fails and names
the pair, a missing file fails, and with `FOXY_LIBS` unset the stage is skipped
with exit 0. It also covers the manifest's other modes (`json`, `grep:` and
`seal`) passing and failing. The real comparison is the "integration vectors"
stage of `tools/check-all.sh`, run with `FOXY_LIBS` set to the folder of copies.

**`fixtures/native-rules.json`** is the native seed's rules and refusals, held
once. They used to be written twice — in the Swift that ships and again in the
mock above — and kept in step by hand, which is drift nobody sees: the page goes
on passing against a mock that no longer describes the phone. Two Swift tests
compare the file with the Swift. `FoxyTests/NativeRulesTests.swift` covers what
`Foxy/Keychain` owns and runs in `tools/nativetests` and on the simulator;
`FoxyTests/NativeRulesBridgeTests.swift` covers what `Foxy/Bridge` owns — the
batch limit, the pause after a cancelled read, the screens' refusals — and runs
only on the simulator (`sh tools/unit-tests.sh`), since the Swift package builds
`Foxy/Keychain` alone. The file's `asserted` map says which side checks what, and
`where` names the Swift each value mirrors. Where the Swift names a symbol the
test compares it; where the words are written inline, the test asserts the
literal is still in the file `where` names. Changing a value on one side fails:
that is checked both ways, for a number and for a refusal.

**`invariants.js`** holds two relationships that must be true after any
operation:

- **the ledger balances** — sum the history and you get the change in balance.
  Four of the sixteen bugs found in the first round of testing would have
  failed this on the operation that introduced them, including history showing an amount where
  the balance had moved by amount-plus-fee.
- **a secret never carries two signatures** — borrowed from nutshell's
  `ProofBox`. The same secret with a different `C` means something rebuilt a
  proof rather than carrying it, and the amounts can still add up while that is
  true, so the ledger check cannot see it.

**The books, in `harness.js`.** Every page `loadReal` makes is asked one more
question as its suite ends, whatever the suite was about: do its history
entries still account for the ecash it holds, one mint at a time, to the sat?
It is the sum the history screen's card does (ADDS UP, DOES NOT ADD UP). A
test asks whether the thing it is about happened; this asks whether anything
else did, in every suite that drives the real wallet. What is compared is the
change since the page was made, and a page with money on its way is not
judged. A test that puts ecash in or takes it out behind the wallet's back
says so (`rebook(ctx)` after the step, or `noBooks(ctx, why)`). Its first run
found entries filed under whichever mint the phone was on at that moment
instead of the mint the money moved at, change still called owed on a payment
that had been taken whole, a refund written over change that had already come
back, and a piece let go as too small to claim that left its payment written
a sat short. `FOXY_BOOKS=0` turns it off.

**`interleave.js`** runs the money operations against each other and against
failures, in schedules nobody wrote by hand: a funded wallet on the page as it
ships, then pairs of the operations the proof lock wraps, started together so
they must queue, with a fault or a refused write armed part-way. After each step
it checks both invariants above, that the proof lock was never held twice
(`proofLockDepth()`), and that a rejection is one the wallet means — a refused
write carries `storageFull`, a lost answer says so. Faults use the vocabulary of
`tools/live/fault-proxy.js` (`drop-after`, `status`, `delay-after`) so a failure
here and one against a real mint read the same. A failing schedule prints its
seed, and `--seed N` replays it exactly.

Where the wallet is correctly left as the only actor it can no longer account
for — a refused write that loses a quote's record, or a swap the seed put back —
the ledger check is turned off for that round and the schedule says so, because
a check that quietly stops checking reads like a passing one. The proof box and
the lock are still asserted there. Removing the lock's serialisation makes it
fail, which is how it is known to work.

**`run.js`** is the suite: 255 tests, among them a swap whose request goes silent
(looked into on other circuits after a short wait, finished once from the mint
when its inputs are spent, left alone when they are not, never sent twice, and
inert when its request answers, fails or is refused long after), the one-time move of an older
install onto the phone (words migrated, the same, different, refused and sent
again, past the phone's window; counters sent once and never written after;
a fresh install with nothing to move), a cancelled Face ID followed by a launch
that compares, another seed's counters never imported, three mints scanned with
the words adopted mid-scan and the phone dropping them, no new words while
money is settling, legacy keysets, the used-output skip of 10, 50 and 100, and
a check that no flow met the phone's cap on counter moves.

**`fuzz-parsers.js`** feeds the wallet's readers of untrusted text (invoices,
LNURLs, mint addresses, payment requests, tokens) mutated spec vectors, random
text, and input valid in form but hostile in content, from a fixed seed, and
checks what must always hold. Its first run found five readers answering
wrongly: an invoice amount of Infinity, addresses read differently from a URL
parser, payment requests listing mints that were not text, and token totals
past 2^53. All five were fixed.

**`store-full.js`** is what a full store does to money. The page's
localStorage refuses, with WebKit's error, any write past a byte cap measured
as WebKit and the wallet count it (key and value, one byte a character for
a string with none past U+00FF, two otherwise), and with
the store filled to just under that cap and exactly at it, every money path
runs against the harness's mint: a send, a locked send, a card top-up, an
import, a receive, a Lightning payment and a claim. Each completes with the
books adding up, or is refused as never sent with no swap, melt or mint
request reaching the mint: once with history the wallet may trim, once with
no room to make, and once past the wallet's own room check, so the gates
where each request leaves are what answer. Then the incident that cost a
phone a payment (a locked send's record refused before the swap: now no
request), a token's write refused after the swap (written once room is made;
a plain send's pieces back in the balance; a locked one rebuilt by a
relaunch), a relaunch that finds a finished send's record beside its token,
what the trim keeps, and the room check refusing before a send. Then the
store's standing reserve, kept for what must follow a step that cannot be
undone (a card's signature, a swap or a melt leaving): with the store shut at
its size as the step is reached, a slow tap among them, everything after it is
still written, from the reserve, and with the reserve not whole no money
operation starts. A send from pieces on hand,
plain or locked pieces signed on with no route, never writes over the last
token before that token is on its note; clearing history keeps every token
nobody is known to have claimed; and a locked token is never forgotten on a
mint's word that it is spent. A card's load keeps its token unless every piece
of it is in this phone's file of the card (115 loads shaped as on a real
phone: none of the 84 off file is let go); a store too full for the whole
reserve still lets a small payment, a receive, a melt and a claim go, and says
what holds the room, with the unclaimed tokens to copy; and the reserve is cut
by twice what a write adds, never by a cosmetic one. It prints
what each operation adds to the store at its peak, which is what the room
each is given is set from (`STORE_ROOM`).

**`types/`** is the type check of `Web/foxy-wallet.js`:
`node node_modules/typescript/bin/tsc -p tests/types`, with TypeScript 6.0.3
pinned in the root `package-lock.json`. It emits nothing. `strictNullChecks` is
on; `noImplicitAny` is off until the file is annotated far enough to pass it.
`types/tsconfig.app.json` is the same check of `build/foxy-app.js`, the app class
and its render functions, against `types/app.d.ts`, with `noImplicitAny` and
`strictNullChecks` both off for now; its first run found an address field that
turned autocorrect on and a tap that threw, which **`type-check-finds.js`** keeps
fixed.

## Whether the tests ask enough

A suite that passes says the code does what the tests ask, not that they ask
enough. `tools/mutate.js` makes one small change to `Web/foxy-wallet.js` at a
time (a `<` to `<=`, an `&&` to `||`, a condition to `true`, a block emptied),
runs the wallet's suites against it in a copy of the tree, and writes down
whether any of them failed. A change nothing notices is a gap in the tests or
code that does nothing.

    node tools/mutate.js --baseline                      # how long each suite takes, and which fail unchanged
    node tools/mutate.js --sample 100 --only 'paying|sending|receiving'
    node tools/mutate.js --ids FILE --suites run,crossings   # the same changes again, after a test was written

It is not part of `tools/check-all.sh`: a hundred changes take the better part
of an hour. The first sample of the parts that move money made 474 changes,
of which 232 were caught, 237 were not and 5 could not be run. The gaps that
mattered were closed one at a time, each new test shown to do its job by
making the same change again (`--ids`): 69 changes nothing had noticed are
caught now, and 6 were shown to make no difference. A named suite that fails
with nothing changed stops the run, since it would call every change caught.
An id is an offset into the wallet as it was, so a list of them is good only
until the wallet is next edited.

## What these cannot do

**The mint is a stub.** It answers; it does not decide. Fee arithmetic, the
melt state machine and what a real mint returns under load were all found by
moving real sats. `tools/live/README.md` runs the money paths against real mint
software (CDK and Nutshell in Docker, with fake Lightning), and
`tools/live/production.md` has the rules for real mints.

**Little that is native.** These tests run a model of iOS: the keychain, the
clipboard, biometrics, backup exclusion and process death are modelled, and the
bug is usually in the model. The native code has its own tests: `FoxyTests`
(`sh tools/unit-tests.sh`, on the simulator), the part of them that needs no
simulator in `tools/nativetests` (`swift test --package-path
tools/nativetests`, run by `tools/check-all.sh`), the simulator scripts in
`tools/sim`, and the phone checklist in `DEVICE-TESTS.md`.

**Little about the screen.** `build/foxy-app.js` is a 17,814-line class that
cannot be instantiated outside its runtime. `render-parity.js` renders every
screen and popup of the real class, as a static preview with no wallet;
`render-snapshots.js` renders 211 views — those, each screen in representative
states against a stand-in wallet, and the cards and dialogs built in plain DOM —
and compares each view's markup byte for byte, and a hash of what `renderVals()`
returned, with `snapshots/render/` (`--update` rewrites them after an intended
change; a view keeps its file's number when others are added or removed);
`native-seed-app.js` renders the real class too, and checks that BACKUP,
verify, RESTORE, the new-mint sweep and the wipe ask the phone
(`showSeedNative`, `enterSeedNative`, candidates) and never the words, and that
the page has no word grid, quiz or cells left; `backup-logic.js` lifts the
backup's methods out and checks no words, demo or real, are left in the page;
and `cards-logic.js`, `switch-guard.js` and `tap-offer.js` lift single methods
out of it (the cards queue, the mint-switch guard, what goes on the air) and run
them against stand-ins. A decision inside a handler that none of these lifts
out has no automated coverage. The way in is to extract such decisions — the
error classifier, fee and total arithmetic, screen routing, state resets — as
pure functions and test those.

## The invariant worth understanding

The ledger check is not an example. An example asserts what you expected; this
asserts a relationship, and fails on things nobody thought to check.

It is a *test-time* invariant rather than a runtime one, because the balance can
legitimately change with no history entry: proofs spent in another wallet are
dropped by reconcile, and that is correct. It holds while this wallet is the
only actor — a condition a test controls and an app cannot.
