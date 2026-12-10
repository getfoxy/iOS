# MONEY.md — every path where value moves

For the security review. Each section is one operation: what it does, what is
written to storage and when, and what happens if the app is killed at each
step. Written from `Web/foxy-wallet.js` (kept in parts in `build/wallet/`), by
function name. Where an earlier version of this file described a design that
has since changed, the old description is kept and labelled, with what replaced
it.

The one fact to hold throughout: **the proofs in localStorage are the money.**
There is no server-side balance. The mint records which secrets have been
spent; the wallet holds the secrets. Losing the local copy of an unspent proof
loses the money unless the seed can regenerate it (see §6). The seed itself
and the counters are the phone's, kept by the native side (the keychain and
`foxy-counters.json`), never in localStorage (`STORAGE.md`, `SEED-HANDLING.md`).

---

## Storage the money paths touch

| key | holds |
|---|---|
| `foxy.cashu.proofs.<mint>` | the proofs — the balance at that mint |
| `foxy.cashu.proofs.<mint>@<unit>` | the balance at that mint in another unit (usd, eur), never counted as sats; a write refuses a piece whose keyset is of another unit (§18) |
| `foxy.cashu.unitswap` | swaps between sat and usd at one mint still under way: which held melt and which invoice belong together (§18) |
| `foxy.counter.v1` | a stale copy: per keyset, the counters an older build kept here. The counters are the phone's (`foxy-counters.json`, `STORAGE.md`). This is sent to the phone once at boot (`countersImport`, the higher per keyset) and never written again, so an older build installed over this one finds counters behind the phone's, never zero; nothing else reads it |
| `foxy.seed.v1` | an older install's words, normally absent: sent to the phone once at boot (`seedMigrate`) and removed once it has them; left untouched when the phone holds a different seed or no longer takes words (`STORAGE.md`) |
| `foxy.cashu.imported` | secrets of proofs that arrived by import, so nothing treats them as rebuildable |
| `foxy.cashu.quotes` | invoices issued, not yet claimed, each in its unit |
| `foxy.cashu.melting` | proofs handed to a melt whose outcome is not yet known, in their unit |
| `foxy.cashu.swaps` | output counter ranges of swaps whose answer has not arrived |
| `foxy.cashu.quarantine` | proofs the mint called spent that the seed cannot rebuild |
| `foxy.cashu.outtoken` | the last token made, not yet marked handed over |
| `foxy.cashu.move` | a transfer between mints, mid-flight |
| `foxy.cashu.onchain` | addresses this wallet asked the mint for, and what it has already claimed against each |
| `foxy.cashu.onchain.out` | an on-chain payout mid-flight, holding the proofs handed to it until the mint says what became of them |
| `foxy.cashu.held` | the inputs of a swap whose answer never came, out of the pile until the mint says whether it was made (`holdInputs`, `releaseHeld`) |
| `foxy.cashu.carry` | a payment taken at the payer's mint, to be brought home: its job, from the visit to the walk home or the refund (§14) |
| `foxy.cashu.atrisk` | ecash a receiver refused that is in the pile again, flagged (§15) |
| `foxy.cashu.topupfees` | per mint, the input fees of top-up swaps that no history row carries (§13) |
| `foxy.cashu.mint.cache` | each mint's keysets and info, so a phone with no route can still hold a wallet |
| `foxy.req.unclaimed` | ecash that arrived for a payment request and is not swapped in yet: bearer money, written before anything is attempted with it (§11) |
| `foxy.req.lockkeys` | the P2PK key this phone put in each request — what opens the ecash above |
| `foxy.split.pending` | a bill being collected from several people |
| `foxy.cashu.log` | local history; the mint keeps none |
| `foxy.cashu.audit` | what payments consumed and produced: the last 100 in full, 400 more as receipts with nothing spendable in them |
| `foxy.txmeta` | notes on payments — and, for an ecash send, the token itself |

Every write is `FoxyStore.setItem` (`Web/foxy-store.js`), synchronous from the
page's side. "Written" below means the call has returned. The native store is
the wallet's only store, and the order of these lines is a fact: no request
leaves until every write made before it is committed and forced to the flash,
and a kill leaves the first N batches whole (`STORAGE.md`, "The one rule";
`tests/store-prefix.js` kills each step below at every batch).

**A write that does not land is an error.** With
WebKit's store full, `setItem` throws, and that used to be swallowed: a swap the
mint had made wrote its outputs nowhere, and a counter that did not advance was
handed out again. Proofs (`setProofs`), a melt's hold (`holdMelt`), a
restore's piles and reconcile's quarantine now throw (`mustSave`, with
`storageFull` on the error). Counters are the phone's: a reservation it refuses
(its counter file could not be written, the seed could not be read) stops its
request before it is sent (`unsent`), as a counter that could not be stored did
when the page kept them. A pile that cannot be written
after the mint answered leaves the record that brings its proofs back — the
swap's in `foxy.cashu.swaps`, the held melt, the invoice's `outputs` — because
each is now cleared only after the pile is written, and the next connect or
resume acts on it once a write lands. History, notes and the audit trail still
ignore a failed write. The records themselves do not: where cashu-ts reports the
reservation (a swap record, a hold's or an invoice's output ranges), the record
is written before the request leaves, and one that is refused stops the request
(`unsent`), so nothing is asked of the mint without the record that brings its
answer back.

**Every read-then-write of the proofs runs one at a time.** Twenty-one functions —
`claimQuote`, `claim`, `pay`, `reconcile`, `reclaimToken`, `receiveToken`,
`sendToken`, `importProofs`, `adoptScan`, `_sweepMeltsOnce` (the walk inside
`sweepMelts`), `recoverIssued`, `_recoverSwapsOnce` (the walk inside
`recoverSwaps`), `_settleAtRiskOnce`, `unquarantine`, `tidyChange`,
`mergePile`, `onchainPay`, `onchainClaim`, `_onchainClaimAwayWith` (the claim
at another mint), `onchainFollow`, `onchainAddress` — are wrapped in one promise
chain (`withProofs`). A call that arrives while another is running
waits for it, then reads the list it wrote. §5 has why. `sweepMelts` is in it
because it gave proofs back outside the chain, so it could do so while a
payment was spending the same pile. `recoverIssued` and `recoverSwaps` are in it
for the same reason (below). So are the three on-chain paths: they read
the pile, wait on the mint for as long as a chain transaction takes, then write
it back, and outside the chain a payout's split could save its older copy over
ecash that had arrived meanwhile (`tests/onchain-faults.js`). `adoptScan`
resolves once it has written; the app's three restore screens wait for it
before reading the balance or connecting.

**An answer the mint gave and the wallet never heard.** A claim
and every swap record, as cashu-ts reserves them, the counter ranges of their
outputs (`watchReserved`): a claim on its invoice record (`outputs`), a swap in
`foxy.cashu.swaps`. A mint refusal (a 4xx, a coded error, used outputs, invalid
signatures) takes that attempt's ranges off, since a used-counter refusal names
counters another operation owns. With no answer, those ranges and no others are
restored (NUT-09); only proofs the mint calls `UNSPENT` and nothing here holds
are added, so a recovery run twice adds nothing. A claim's are added only from
a range whose proofs add up to the invoice amount. A swap's are added only when
they add up to what that swap would have made: a
receive, reclaim or import records `expect`, the incoming proofs less the
mint's input fee on them; a send or split records the pile proofs it was
handed (`inputs`: secret, amount, keyset — no signature), and at recovery the
ones the mint calls `SPENT` less their fee are the expectation. All the unspent
proofs must match it exactly, or exactly one recorded range must; otherwise
nothing is added, the record stays and the log says why. Before, there was no
amount check, and a record that also pointed at another operation's range —
two answers lost in a row, a refusal not recognised as one — added whatever
unspent proofs sat there, such as a token already handed over. A record with no
expectation (written before these were kept) adds nothing. Recovered proofs are
filed with `addProofs`, never marked imported: they come from this seed.
Found by `tools/live/faults.js`
(a) and (a2) at CDK and Nutshell: a claim whose answer was dropped left the
quote `ISSUED` and the next sweep dropped it as claimed; a swap whose answer
was dropped left its inputs spent and its outputs nowhere. Both were reachable
only by a full seed restore that nothing prompted.

That asking is made on a circuit made for it, never on the one the request
went by: a circuit that has gone silent is the likeliest thing to go silent
again. And it is not left until the transport gives up on a request after a
minute: a swap whose request has said nothing for twelve seconds is looked
into while the request is still out (§17).

**Each reads and writes its own mint's pile.** Proofs are stored per mint
(`foxy.cashu.proofs.<mint>`). Every function above names the pile of the mint
its own wallet object talks to, taken when it starts. They used to
write to whichever mint was connected at the moment of writing, so switching
mints while a claim or payment waited on the mint filed one mint's proofs under
another's key, or replaced that pile.

**Every mint request goes through the native side**, which sends it over
Foxy's embedded Tor or refuses it, unless the person chose to continue
unprotected for this session (`THREAT-MODEL.md` §4). The money paths below
call `assertRoute()` or `need()` first, so they refuse before building a
request when the route is closed.

**Every proof the mint issues is checked for a DLEQ (NUT-12)** as it is
stored. One that fails is kept and reported, not discarded: the mint may still
honour it. A token received from someone else is checked before the swap and
refused if a DLEQ it carries fails. A proof with no DLEQ is accepted.

---

## 1. Receive over Lightning — `invoice()` → `watch()` → `claim()`

1. Ask the mint for a mint quote — the mint's record of "this invoice, once
   paid, may be turned into this much ecash". When the mint offers NUT-20 the
   quote is signed: Foxy takes a fresh key for it, derived from the seed at
   `m/129373'/30'/0'/0'/{index}` (Build 33; random where none was made ahead), and
   the mint will release the ecash only to a request signed with that key. **Write**
   the quote to `foxy.cashu.quotes`, with its key and index in the same write, stamped
   with the mint that issued it, then the invoice's own row in history (NOT PAID YET,
   nothing counted on it; the claim's row replaces it). A paid quote whose record is
   lost is claimed with the words and its id (`claimQuoteFromWords`; quote keys have an index of their own, and the walk starts at the index a row or report kept, `qk`, then 50,000 back from the newest index known and 50,000 on). The list keeps 50; older ones move to
   `foxy.cashu.quotes.old` (500), which the sweep still checks.
2. Show the invoice. Poll the quote (no WebSocket: a socket from the page
   cannot be routed through Tor).
3. When paid, ask the mint to issue proofs, signed with the quote's key if it
   has one. The counters for the outputs are
   reserved on the phone (`counterReserve`, which writes its counter file and
   answers the range's secrets in the same reply) before the request goes out.
   On success **write** the proofs to `foxy.cashu.proofs.<mint>`, remove the
   quote, log the receipt.

**If killed after 1:** the quote is on disk. `sweepQuotes()` runs on connect
and on resume, asks the mint about each quote it issued, and claims anything
paid. Nothing lost.

**If paid while Foxy was in the background:** the return runs the sweep at
once, and Tor is often a few seconds from up. A sweep with no route asks
nothing and is marked held. The route coming up runs it once, with no connect
or mint switch needed (`_sweepHeldNow`, from `_privacy`); a sweep that loses
its route halfway is marked held the same way. A wallet built from storage is
left to the connect that follows its route, which sweeps with the mint's
current keysets. A sweep asked for while one is already running at that mint
waits for that one, so a connect and a route coming up in the same second ask
the mint once; a hold such a call came to run is run when that walk ends, as
the walk may have skipped a paid invoice to the route lost before it. While
there is no route, the PAID, NOT COLLECTED YET card says it is waiting for a
connection, not retrying.

**If killed during 3, or the answer is lost, after the mint issued proofs but
before the write:** the mint has marked the quote issued; the proofs exist only
in the dead process or the dropped response. As cashu-ts reserves the claim's
counters, their ranges are **written** to the invoice's record (`outputs`),
before the request goes out. A successful claim removes the record in the same
tick it saves the proofs. So a record the mint reports `ISSUED` is a claim whose
answer never arrived: `recoverIssued()` — from the sweep, or the invoice
screen's watch — asks the mint the quote's state, restores exactly those ranges,
keeps the range whose signed proofs add up to the invoice amount, adds what the
mint calls `UNSPENT` and nothing here holds to that mint's pile, logs the
receipt, and drops the record, in one tick. An attempt the mint refused (used
counters) is taken off the record as it fails. A record with no ranges — from
before they were kept — is dropped as it always was, with a console note; a seed
restore finds its proofs. A mint switch's claim (`claimQuote`) writes its ranges
to `foxy.cashu.move`, and `finishMove()` recovers a destination quote found
`ISSUED` the same way.

*Superseded:* "A quote the mint reports `ISSUED` is dropped", and "a seed restore
regenerates them; the restore is not automatic". Seen with
`tools/live/faults.js` (a2) at CDK and Nutshell: the answer to a
claim dropped after the mint issued, the watch stopped on `ISSUED`, the sweep
dropped the invoice, and the 50 sats came back only from a restore of the words.

**Used counters.** If the mint refuses because it has already seen outputs at
those counters, the counters move on by 10 and the request is made again; then
by 50, then by 100, before giving up — 160 at most, inside the 1,000 empty
counters a restore walks past. Mints say it differently, and all of these count
(`onceMoreIfSigned`, `alreadySigned`):
- Nutshell before 0.19: 10002, "outputs have already been signed before"
- Nutshell now: 11003 "outputs already signed", 11004 "outputs are pending"
- CDK: 11008 "Duplicate outputs" on a swap — its database refuses a blinded
  message it already holds
- CDK on a claim: 20006 "Invoice already paid or pending" — counted only while
  the mint still reports the quote PAID, and never on a melt, where the same
  words can mean the invoice really was paid.

Only the first wording was once known. At a CDK mint (Minibits
moved to CDK) a wallet whose counters were behind failed every swap with
"duplicate outputs", and a paid invoice never claimed: the sweep's claim failed
with 20006 and the error was swallowed. The sweep now logs why a claim failed.
The mint refused the whole request each time, so nothing changed there.

Checked against local mints — CDK 0.17.5 and Nutshell 0.20.3, the images
cashu-ts's own tests pinned then (the suites now default to CDK 0.18.1 and
Nutshell 0.21.0) — with `tools/live/used-counters.js`, which moves
a wallet's counters back behind outputs the mint has signed before a swap, a
receive and a signed claim. CDK answered 11008 "Duplicate outputs" on both swaps
and 20006 "Invoice already paid or pending" on the claim; Nutshell answered
11003 "outputs already signed" on all three. Each got through after Foxy moved
the counters on, and a restore from the words found exactly the balance plus the
unclaimed tokens. The wallet from before the fix failed all three at
CDK with the same errors the phone showed.

**Paid, not collected, is said.** When the claim for a paid invoice fails —
from the invoice screen's watch or the background sweep — the reason, the
number of tries and since when are written on the invoice's record
(`unclaimed`), the app shows PAID, NOT COLLECTED YET with the amount, mint and
reason, once a session per invoice, and `stuckInvoices()` lists them. A check
that could not reach the mint about an unpaid invoice is not counted.

**A claim the mint keeps refusing is left alone.** Once a
mint has refused an invoice's claim three times (`unclaimed.refused`), the
background sweep (`sweepQuotes`) stops asking. Each claim reserves new counters
and a refusal signs none, so asking on every connect and return opened a gap
wider than a restore looks across. The app's card offers one more try
(`retryRefusedClaim`), which starts the count over.

**Invalid signatures are not retried.** A mint response whose DLEQ fails is
refused by cashu-ts before anything is stored. Foxy reports it once per mint and
operation (THIS MINT SENT INVALID SIGNATURES, no retry button); an invoice whose
claim met it is marked and never asked for again — not by the watch, the sweep
or a manual claim.

**Mint errors keep their code over the bridge.** `nativeRequest` throws the
errors cashu-ts throws itself — a `MintOperationError` with the mint's code for
a coded 400, an `HttpResponseError` otherwise. It used to throw a plain `Error`,
so every decision cashu-ts makes by code went blind. On testnut (Nutshell
0.18.2) that meant every signed quote failed "Signature for mint request
invalid": cashu-ts signs the amended NUT-20 message and falls back to the legacy
one only on code 20008. Checked live: signed invoices claimed, a
token sent, a melt paid, restored from the words.

---

## 2. Send over Lightning — `pay()`

Current design:

1. Get a melt quote (amount + fee reserve), with a 30-second deadline.
2. Split the local proofs into exactly what the melt needs and the rest
   (`w.send`, which swaps at the mint in a seeded wallet; retried on used
   counters, §1). A swap between units does without the split when the pile
   can pay as it is (`meltAsIs`); every other payment, a move between mints
   and an LNURL payment among them, is split as it always was.
   - Exact pieces (the invoice, the reserve and the mint's input fee on the
     pieces, to the sat) go to the melt as they are.
   - Otherwise the pieces the split would have spent go whole, and what they
     come to over the need comes back with the reserve's change (NUT-08).
     Only at a mint that says it does NUT-08 (`"8": {"supported": true}`),
     that says it runs Nutshell or CDK (`version`; both sign every blank they
     are sent, largest first, which NUT-08 does not require of a mint), and
     that has never kept part of such change (`meltChangeTrusted`). Never
     more over than the need itself. And only when every sum the mint can
     owe back fits the blanks that go with the melt (`meltChangeFits`):
     cashu-ts 4.13.1 sends max(ceil(log2(inputs − amount)), 1) of them, so a
     sum fits when it has no more set bits than there are blanks and no bit
     above the keyset's largest piece.
   - What such a melt owed back is the inputs less the invoice less their
     input fee: a swap pays the mint's own invoice, settled inside the melt
     at no routing cost. Change short of that, in the answer or at the sweep
     (`changeOnMelt` on the hold), is said in the log and marks the mint in
     `foxy.cashu.melt.short`; from then on it is paid exactly
     (`noteMeltChangeBack`). What it kept is in the payment's fee, so the
     books close.
   - A piece spent elsewhere then meets the mint in the melt: the pieces come
     back, the spent ones come out of the pile (`dropSpentInputs`), and the
     screen asks for a new rate.
   - The log says which way each melt went: exact pieces, change on the
     melt, or shaped.
3. **Write** the rest to `foxy.cashu.proofs.<mint>`, and in the same tick
   **write** the proofs to be spent to `foxy.cashu.melting`, keyed by quote,
   with the amount, fee reserve, invoice and mint. A payment to a lightning
   address also records the address, lowercased.
4. Send the melt, raced against a 90-second deadline. As cashu-ts reserves the
   counters for the melt's change outputs, their ranges are **written** to the
   hold (`outputs`).
5. Read the answer:
   - `PAID`: drop the hold, **write** any change proofs, log the payment and
     its audit record. The fee logged is what the payment cost beyond its
     amount: the proofs the melt spent, plus the split's input fee (written on
     the hold as `splitFee`), less the change kept. It used to be the
     fee reserve less the change, which left out the input fee (NUT-02) on the
     melt's own proofs and on the split — about 2 sats low on a live mint.
     `sweepMelts` logs a `PAID` hold the same way.
   - `PENDING`, or an answer with no state: leave the hold. The screen says
     the payment may still be going through.
   - `UNPAID` / `FAILED`: drop the hold, **write** the proofs back.
   - An error: the mint is asked the quote's state (`checkMeltQuoteBolt11`,
     20-second limit). `FAILED` drops the hold and gives the proofs back.
     `UNPAID` does the same only if the mint itself refused the melt (a 4xx or
     a coded error, `mintRefused`). If the melt timed out or lost its
     connection, `UNPAID` leaves the hold: the request may still be on its way,
     and a retry could pay twice. `PAID` is filed as a
     payment, change included; anything else — no answer, `PENDING` — leaves
     the hold. The app shows PAYMENT PENDING, with
     no retry. It will not pay an invoice that is already held, or a lightning
     address with a held payment, and it starts no second send while one is
     still running. The app's 150-second backstop ends the wait, not the
     payment, so it shows PAYMENT PENDING too.
   - `PENDING` after the mint *refused* the melt: the held proofs' states
     are asked (NUT-07). All `UNSPENT` means the mint never took them, and they
     come back. Seen on testnut: a refused melt's quote stayed
     `PENDING` for good while restore found its inputs unspent. A melt that
     never answered, or timed out, stays held.

A Lightning address or LNURL (`payLnurl`) resolves to an invoice through the
native side, then runs `pay()`. The invoice must be for exactly the amount
asked, to the millisat (`msatOf`), and one with no amount is refused. It was
once compared in rounded sats, so an address server could return up to half a
sat more than asked and be paid.

An invoice that names no amount is quoted the same way, for the sats typed
(`quoteFee` with `sats`, NUT-05 `amountless`), and only in sats. The FEE row
shows that quote, and `pay` holds to it for that very amount: a quote for
another amount is no figure for this payment, and a dearer one asked again is
refused before anything moves.

The resolving is its own function (`lookupLnurl`), because the confirmation
screen does it when it opens, not when SEND is pressed: it looks the address
up, quotes the fee on the invoice that comes back, and holds the button
(CHECKING) until both have answered (at a mint with two balances, the fee of
the balance that pays: see "Pay a Lightning invoice from dollars" below).
Then `payNeed` asks the wallet the very sum `pay` refuses on (`meltNeed`: the
amount, the fee reserve, and this mint's own fee for the split and for the
pieces the melt spends) against what is held at the mint, and a payment the
balance cannot cover holds the button at NOT ENOUGH, in the wallet's
sentence. SEND pays that invoice, with that quote, while both are a minute
old at most (`payLnurl`, `opts.found` and `opts.quote`); older, or for another
address or amount, and the address is looked up anew. A refusal at the send itself, because the reserve moved
between the quote and the send, is the same sentence on a card that goes to
the amount screen.

`sweepMelts()` runs on connect and on resume. For each held melt belonging to
the connected mint it asks the mint: `PAID` files it as a payment (change
added without duplicates; change that comes back as blind signatures is
restored from the hold's recorded `outputs` ranges and nothing else), `FAILED`
gives the proofs back, and so does a hold at least two minutes old whose quote
is `UNPAID`, or `PENDING` with every input `UNSPENT`. Anything else is left for
the next pass. The PAYMENT PENDING screen also runs the sweep 30 and 150
seconds after it opens.

A melt that pays a crossing (§7) keeps the crossing's note when its pieces are
given back on `UNPAID` or `PENDING`: only `FAILED`, the mint's verdict, takes
the note with it. Two minutes of `UNPAID` is a guess that the melt never
arrived, and it can still arrive; the far invoice is then paid, and the note
holds the only copy of its quote and its NUT-20 key. It used to go with the
hold, and a melt that landed late left the sats at the far mint with no key.

The change is restored from the recorded ranges, not from "where the counters
stood at the hold to where they stand now". That span also covered any token
sent after the hold, and a token not yet claimed came back as UNSPENT change:
ecash already given away, counted again.

A hold written before `outputs` was kept has `counters`, the snapshot taken
right after the split and immediately before `meltProofsBolt11`. Its change
used to restore nothing. The one range the melt reserved is now worked out from
what cashu-ts's `prepareMelt` does (checked at 4.10.1 and 4.10.2): when the inputs exceed the quote
amount it makes `max(bitlength(over − 1), 1)` NUT-08 blank outputs (that is,
`ceil(log2(over))`, at least one), `over` being the inputs less the amount, on
the wallet's bound keyset (pay passes no keyset id), reserved right after the
snapshot. So exactly that many counters from `counters[keyset]`, on that keyset
only (`recoverLegacyChange`). Accepted only when every held input is on that
keyset, the snapshot has a counter for it, and what comes back — `UNSPENT`,
held nowhere — adds up to no more than the fee reserve. Anything else is logged
and left for a seed restore; the hold still settles.

Change, from the melt's answer or restored, is filed with `addOwnProofs`, not
`addNewProofs`. The latter marks proofs imported, and reconcile
sets an imported proof aside when the mint calls it spent instead of removing
it: this wallet's own change, spent later, sat in the quarantine as if nothing
could rebuild it. Change from a wallet connected without the seed (random
secrets) is still marked.

**If killed during 2, or the split's answer is lost:** a swap at the mint may
have happened. Its output ranges are **written** to `foxy.cashu.swaps` as they
are reserved, before the request. A refusal clears the record. With no answer
the ranges are restored at once (on a circuit of their own, and sooner than the
transport's minute if the request goes silent: §17); if the mint signed them, the outputs go back in
the pile, the inputs the mint now calls `SPENT` come out (seed-derived ones;
imported ones are left for reconcile), and the payment fails with nothing paid.
If the mint cannot be asked yet, `recoverSwaps()` does the same on the next
connect or resume; a record whose ranges hold no signatures after two minutes
is dropped, as a swap the mint never made. On an answer the pile and the hold
are written first and the record is cleared after them: a pile
that cannot be written throws with the record still there, and a hold that
cannot be written sends no melt and puts the proofs back in the pile. Once both
are written every output is held somewhere, so the record could add nothing.
*Superseded:* "on an answer the record is cleared before the pile is written" —
a pile write that failed then left the outputs nowhere. *Superseded:* "a
restore rebuilds them; the next reconcile removes the inputs" — nothing ran
that restore.

**If killed between 3 and 5:** the hold is on disk. The next launch asks the
mint. The remaining window is between two adjacent `localStorage` writes; from
stage 2 there is none, since the melt is not sent until the hold is committed.

## 3. Send as ecash — `sendToken()`

Before anything is split, the balance is put against the amount and this
mint's fee to swap the pile (`sendCover`: the pile less any locked piece, plus
ecash waiting locked to this phone where there is no route and no lock is
asked for), and a pile that falls short is refused in the one sentence a
payment the balance cannot cover is refused in, "Your balance isn't enough to
cover the payment and its fee: this needs N sats and you hold M." The screens
that offer a payment ask the same sum first and hold their button with that
sentence (`sendShortfall`, §14).

1. Split local proofs into the token amount and the rest. A token made this way
   is plain — Foxy's own earlier P2PK scheme was removed — and the one place
   a lock is put on ecash leaving this wallet is paying a payment request that
   asked for one (`lockTo`, §11 and §12). Locking means a swap, so the fast
   path where exact change goes straight over is given up for it. Retried on
   used counters (§1).
2. **Write** the rest to `foxy.cashu.proofs.<mint>`. Encode the send proofs as
   a token and **write** it to `foxy.cashu.outtoken`. Nothing is awaited
   between these two writes.
3. Log the send as settled, **write** an audit record (the token's proofs as
   inputs, the kept change as outputs), and **write** the token into
   `foxy.txmeta` under the send's entry, so it can be handed over again. The
   fee on the entry is what the mint charges for the pieces that went in
   (`swapCost`), not what is left over: a swap that does not add up to that is
   logged, and its entry says what went in and what came back (`swapInSats`,
   `swapOutSats`), so a lost piece of change reads as missing, not as fee.
4. Show it. A watch (`watchTokenClaim`) asks the mint whether the token's
   proofs are spent, by their fingerprints alone, on one circuit used for
   nothing else: about once a second while the token's screen is open, then on
   a slowing ladder for up to a day. It is not asked as a sweep at launch: there
   the app only says, once per token, that a token may not have been claimed.

**If killed during 1, or the swap's answer is lost, or goes silent:** as §2 step 2 and §17 — the
swap's output ranges are in `foxy.cashu.swaps`, restored at once or by
`recoverSwaps()`, and the spent inputs leave the pile. No token was made, so the
send fails and the whole value is back in the balance. On an answer the rest is
written to the pile, then the record is cleared, and only then is the token made,
so a token's proofs can never later be restored as balance
(the bug fixed earlier for melt change). A pile that cannot be written throws
before any token exists, with the record still there, and `recoverSwaps()`
brings the whole value back. *Superseded:* the record was cleared before the
pile was written, and a pile write that failed left the swap's outputs nowhere.
Found with `tools/live/faults.js` (a): a `sendToken` whose swap answer was
dropped left the balance showing spent inputs until reconcile, and the value
only in a seed restore.

**If killed after 2:** the token is on disk. `lastToken()` offers it again.
The money is in the token, which is in storage.

*Superseded:* this file used to describe a gap between writing the rest and
writing the token, with the send proofs in memory only. In the current code
the two writes are adjacent, with nothing awaited between them.

**The token is bearer money, and it is stored in three places.** Anyone who
reads storage can redeem it until the recipient does:

- `foxy.cashu.outtoken` — until handed over and cleared. It holds only the
  last token; a second send replaces the first there.
- `foxy.txmeta` — kept with the history entry, up to 300 entries, so it can be
  handed over again.
- `foxy.cashu.audit` — the token's proofs as the audit record's inputs, up to
  30 records.

**Once claimed, the text goes.** When the token screen sees the
token claimed, `forgetClaimedToken(token)` drops it from its note, its proofs
from its audit record, and the last-token record if it is that one, asking the
mint nothing more. Amount, time and mint stay in the history. *Superseded:*
`forgetClaimedTokens()` asked the connected mint about every sent
token still held as text on every connect. From the sender's own exit, and
answered by the receiver's redemption, that told the mint who paid whom; a token
not watched to its claim now keeps its text until history is cleared. **Clearing history** empties the
notes and the audit trail too; if a sent token is not yet claimed (or cannot be
checked from here), the app says UNCLAIMED ECASH and clears only on CLEAR
ANYWAY, since twelve words can still restore it.

**Card loads.** A card top-up's note keeps its token (`token`) until every
piece is in that card's file on this phone (`cardLoadOnFile`), because until
then the text may be all a lost card's take-back has. The trim and clearing
history keep it. A load for a card with no row on this phone can never meet that
rule, so after a connect settles the loads kept at that mint are asked about
(`cardLoadsSpent`, NUT-07, at most 400 Ys a request, on a circuit of the
sweep's own, at most once an hour a mint): a load whose every piece the mint
says is SPENT keeps only its showing copy (`kept`), which `trimKeptTokens`
bounds. Unspent, pending, missing or unread pieces keep the text and are asked
again another time; an answer that is not one state for each Y asked is
refused whole; a load whose change is still owed is not asked about. The
balance and the screens are not touched.

---

## 4. Receive as ecash — `receiveToken()`

1. Decode the token. Refuse if the route is closed (`assertRoute`). If the
   token is from another mint, connect to that mint — which also makes it the
   saved mint.
2. Check any DLEQ the token carries; refuse the token if one fails.
3. Ask the mint the proofs' state (NUT-07, `refuseSpent`). Any `SPENT` refuses
   the token as already spent, and any `PENDING` as being spent, before a
   counter is reserved. Before, a spent token was swapped
   straight away, and each refusal left counters the mint never signed — a
   wider gap for a restore to look across. A check that fails (no answer, a
   timeout) is not a refusal: the swap goes ahead as before and the mint
   decides. `reclaimToken` does the same.
4. **Swap** at the mint: hand over the token's proofs, receive fresh proofs
   derived from this wallet's seed and counters (on "already signed", the
   counter moves on by 10, 50, then 100, with a try after each; §1).
5. **Write** the fresh proofs and log the receipt. A pile that cannot be
   written throws, and the swap's record stays for `recoverSwaps()`.

**Why the swap is not optional:** until step 4 the sender still holds the same
secrets and could redeem first. `receiveToken` will not file a token it has
not swapped, which is why there is no offline receive.

**If killed during 4, or the answer is lost:** either the mint swapped or it
did not (the original token is still valid and can be pasted again). The swap's
output ranges are **written** to `foxy.cashu.swaps` before the request. With no
answer they are restored at once (on a circuit of their own; a request that goes
silent is looked into after twelve seconds rather than a minute: §17), and if the mint signed them the receive
completes from the restored proofs as if the answer had come; otherwise
`recoverSwaps()` restores them on the next connect or resume, files them in the
token's unit and logs the receipt. `reclaimToken` and each batch of
`importProofs` are guarded the same way. *Superseded:* "the fresh proofs are
regenerable from seed and counters" — true, but only a full seed restore that
nothing prompted did it.

**`importProofs()`**, the restore-from-backup path, swaps at the mint. Proofs
already held are skipped; a DLEQ that fails against the mint's keys refuses the
import before the mint is asked; the rest are swapped (`receive`), so the mint
checks every signature and what is filed is this wallet's own, recoverable from
the seed. Proofs the mint calls spent are left out rather than refusing the
whole backup; the rest go in batches of 100. Locked proofs (a NUT-10 spending
condition such as P2PK) are left out too: Foxy holds no key for them, and a
token that is all locked is refused before the mint is asked, in receive and
reclaim as well. A mint that refuses, or no mint connected,
imports nothing (a refusal after earlier batches keeps those and says so).
Proofs were once filed as they came, and a crafted backup showed any
balance it liked: a mint reports a secret it has never seen as unspent.

---

**Another unit.** A usd or eur token is read in its own unit: `tokenInfo`
gives `unit` and `amount`, and `sats` is null. A wallet of that unit, on
this seed and the shared counters, swaps it. The proofs are written to
`foxy.cashu.proofs.<mint>@<unit>`, and the log records `unit`, `amount` and
`sats: 0`. Sending, reclaiming or importing another unit is refused.

## 5. Reconcile — `reconcile()`, and spent ecash found by a payment

Asks the mint the state of every proof held at the connected mint. **Writes**
the survivors back if any were spent.

**Nothing in the app calls it any more.** It ran about a second
after the wallet connected at boot, on pull-to-refresh and on return from the
background, and each run sent the fingerprint (Y) of every proof held in one
request. The same fingerprints arriving each time let the mint recognise this
wallet over any Tor exit, and work out its balance after the fact as those
proofs were spent (MINT-PRIVACY.md). It stays in the wallet, tested, for a
check a person asks for knowing what it tells the mint.

**Spent ecash is now found by the payment that picks it.** `sendToken` and
`pay` swap first; a refusal for spent inputs (code 11001, "already spent")
asks the mint about exactly the proofs that swap sent, on the same circuit
(`dropSpentInputs`). The mint has just seen each of them, so the question tells
it nothing. The SPENT ones leave the pile by the rules below (dropped if the
seed rebuilds them, quarantined if not), `onSpentElsewhere` tells the app, which
says so, and the proof lock makes the payment again from what is left, at most
three times and only while each try removed something
(99-proof-lock-and-export.js). Until a payment picks it, ecash spent elsewhere
still counts in the balance. `tests/run.js`: "a payment that picks ecash spent
elsewhere asks about only what it sent, and takes that out of the balance".

What follows describes `reconcile()` itself, and the rules `dropSpentInputs`
shares with it.

- It can only *remove*. It never adds. A proof the wallet has forgotten is
  invisible to it.
- A drop means money left — most likely spent from a copy of the same proofs
  in another wallet, or a send this wallet did not record. The app shows it as
  a payment sent, unless the app was expecting its own spend.
- If the mint is unreachable it changes nothing.

Verified on a device: the whole pile exported to another wallet and spent from
there; reconcile reported the balance falling to 0 with every proof dropped.

**Single-flight.** Reconcile runs through the same chain as the other
functions that touch proofs (top of this file).

This was once documented here as a double-report nuisance. The review read it
correctly as silent money corruption: reconcile's overwrite, built from a
snapshot taken before another write landed, either deleted change that had
just arrived or resurrected proofs that had just been spent. No user action
required — launch and resume fired it on their own. **Replaced by** the proof
chain.

**It does not delete what the seed cannot rebuild.** A spent proof this wallet
minted is dropped, because a restore re-derives it. A spent proof whose secret
is on `foxy.cashu.imported` is moved to `foxy.cashu.quarantine` instead —
inspectable, and restorable with `unquarantine()` if the mint was wrong or
lying. Each entry records its mint (`{ mint, proof }`), `unquarantine()`
returns each proof to that mint's pile, and after a reconcile the app shows ECASH SET ASIDE with PUT
IT BACK. Putting back runs in the proof lock and asks the mint first: only
proofs it now calls `UNSPENT` return, the rest stay marked confirmed-spent and
are not offered again (keeping their unit), and another mint's entries wait
until that mint is connected. An older entry with no mint is looked at only
when its proof's keyset is one the connected mint issues; otherwise it stays set
aside and is reported as `unknown`, because where it came from cannot be told.
Such entries used to be checked against whichever mint was connected
— which calls a secret it has never seen `UNSPENT` — so another mint's proof
could be filed here as money. The imported list is pruned against every mint's pile, held melts and
the quarantine — pruned against the connected mint alone, it forgot imports
held at other mints.

*Superseded:* the first quarantine decided from the secret's shape (64 hex
characters meant derived). A proof imported from another NUT-13 wallet has the
same shape and was classed as rebuildable when it could never be. **Replaced
by** the imported list, written when the proof arrives.

**A limit:** "a restore re-derives it" assumes the mint answers the restore
honestly. A restore also asks the mint which proofs are spent, so a mint that
lies to reconcile can lie to the restore too.

The connected mint's other-unit piles are checked in the same request and
judged pile by pile. The sat figures count sats only; the other units are
reported under `units`.

---

## 6. Restore from seed — `scanSeed()` then `adoptScan()`

**The seed and its words are the phone's** (`SEED-HANDLING.md`). The page never has the words. Every restore's secrets come
from the phone (`restoreSecrets`), which moves no counter while a scan runs.
Words typed into RESTORE are typed on the phone (`seedEnter`), which answers a
candidate: an id for the words it holds.

**`scanSeed(target, mints)` reads only.** `target` is `null` for this wallet's
own seed, or `{ candidate }` for words typed on the phone; words given as text
are refused. For each mint, for every keyset of every unit the mint lists
(blind-auth excluded), each unit with a wallet of that unit, it walks counters
from zero in batches of 100. Each batch has a 45-second deadline and three
tries. Ten empty batches in a row (`RESTORE_GAP`, 1,000 counters) end the
keyset. A batch that fails all
three tries ends that keyset and marks the mint's row **partial**, keeping what
was found before it. Found proofs are checked with the mint and only `UNSPENT`
ones are kept (before, only `SPENT` ones were left out, and a
`PENDING` proof held by a payment still routing was filed as balance). The row
also carries, per keyset, one past the last counter the mint had signed.
The row carries `units.<unit>` beside `sats`, and `adoptScan` writes each
unit's pile under the same rules. How far the phone serves secrets:

- **This wallet's own seed** only up to 1,000 counters past the phone's next one.
  The walk stops there. A keyset that reaches it without ten empty batches,
  or a range the phone refuses ("outside the restore window"), marks the row
  partial; what was found before it is kept. Adopting the row moves the counter,
  and a scan after that looks further.
- **A candidate** from counter 0, at most 1,000 past the furthest range already
  served for it and that keyset, and 20,000 counters a keyset.
- **Only `00` and `01` keysets.** A legacy base64 keyset id is marked partial at
  once and named: the phone does not derive for it, and asking again changes
  nothing (before, each batch was asked three times, with waits, over Tor).
- **An adopted candidate stays usable while its scan runs.** The phone keeps a candidate after `seedAdopt` until the page forgets it,
  and `forgetSeedCandidate` waits for every scan still asking with it. The phone
  still drops candidates when Foxy goes to the background or the page loads
  again; a batch refused then ("unknown candidate") of words that are this
  wallet's seed now is restored with this wallet's own seed, inside its 1,000
  window. A batch past that window marks the row partial; adopting the row moves
  the counter, and a rescan of the partial rows finishes. Before, the adopt
  dropped the candidate at once, and a mint still being walked was left partial
  from its next batch on.

**`adoptScan(rows, opts)` writes:**

- **Counters only move forward:** each keyset in the rows goes to the phone
  with `counterAdvance`, which keeps the higher of its own counter and the
  scan's, including for keysets whose proofs were all spent. The phone moves a
  counter at most 100 past its next one, or to the end of a range
  `restoreSecrets` served this session ("too far ahead" otherwise). So each keyset's counter is peeked first (`counterReserve` with a
  count of 0): a move within 100 is asked for directly, and a longer one (a mint
  that answered after words were adopted, still walked with their candidate) in
  steps, each to the end of a one-counter restore of this wallet's seed the
  phone serves inside its window first. The page never asks for a move the phone
  refuses. A `00` keyset's counter is its derivation index's (id mod 2³¹ − 1).
- **Different words:** `opts.candidate` goes to the phone first (`seedAdopt`).
  It asks "Replace this wallet's seed?", and only on yes writes the words and
  sets the old seed's counters aside (`foxy-counters.replaced.<time>.<tag>.json`). A
  No ("Nothing was changed."), a cancelled Face ID or an unknown candidate
  rejects with nothing changed (before, the counters were
  replaced first). A candidate the phone calls "same" is this wallet's own
  seed, adopted as a scan with no words is. Adopted or same, the phone raises
  each counter to what the words were served. Boot's one-time moves onto the
  phone are finished first (`nativeReady`), so counters an older build kept in
  this page are never put on the adopted seed.
- **New words wait for money that is still settling.** While `foxy.cashu.melting` holds a melt or `foxy.cashu.swaps`
  a swap being recovered, `adoptScan` with a candidate refuses before the phone
  is asked: "A payment or swap is still settling. Wait for it to finish before
  replacing the seed." Neither record names its seed, so after a Replace a held
  melt's change and a lost swap's ranges would be restored under the new words,
  and found nowhere. Words that are this wallet's seed already are let through:
  the phone's secret for counter 0 of a keyset the candidate was scanned on is
  compared with this wallet's own. A candidate never scanned waits too.
- **Proofs already spoken for are not adopted**: one held by
  a payment still routing (`foxy.cashu.melting`), in the quarantine, or in a
  sent token still on file (`spokenForSecrets`). Before, restoring an emptied
  mint put a sent token's and a held payment's proofs back in the balance.
- **A pile that already holds proofs** is skipped unless `overwrite` or
  `merge` is passed. An overwrite keeps everything already there when the
  words are new, when a restore has already replaced the seed this session
  (below), or when the row is partial. Otherwise it drops only proofs these
  words could rebuild, and keeps imported ones.
- **Counters move before any pile is written.** A counter
  the phone refuses throws with no pile changed; a counter write used to be
  ignored after the piles were written, which handed the next swap outputs the
  mint had signed.
- **Restored proofs get the stored-proof DLEQ check.**
  `scanSeed` checks what it found against the keys of the mint that restored
  it and names the proofs that fail (`dleqInvalid` on the row); `adoptScan`
  reports those through `onMintTrouble` as it stores them (`where: 'restore'`)
  and keeps them, as it does any stored proof. Before, a restore's piles were
  written without the check every other write of a pile runs.

The restore screen scans every mint the app knows with the candidate and adopts
every mint that answered with a balance, with `overwrite`. A mint that answers
after that is adopted as it arrives, with `merge`. When a newly connected mint
has nothing filed, the app also scans it under this wallet's own seed, with no
words, and adopts with `merge`. The lost-answer restores (§1, §3, §4) ask
`restoreSecrets` for exactly the recorded ranges, which are below the phone's
next counter, so always inside its window. A wipe is the phone's `seedWipe`.

*Superseded:* `scanSeed(words, mints)` took the words as text and
turned them into a seed in the page, different words went to the keychain with
`seedWrite` and iOS's Replace alert (`saveSeedConfirmed`), the old counters were
set aside under `foxy.counter.v1.replaced.<time>`, and a Debug-only switch ran
the path above instead. The switch and the words path are gone.

- Recovers anything derived from seed and counters: every proof this wallet
  minted, received through a swap, or kept as change.
- Does **not** recover: imported proofs, pending splits, unclaimed quotes, the
  out-token, history, notes, contacts, or proofs at a mint the app does not
  know.
- Depends on the mint supporting deterministic restore (NUT-13).

Verified once on a device: the full balance recovered through a container wipe
(a bundle ID change). That was the batch-of-300 design below, before the
keychain; the current restore is covered by `tests/run.js` in jsdom and by the
restores in `tools/live` against local mints, and has not been repeated on a
phone.

*Superseded:* "walk the counter forward in batches of 300" and "write whatever
comes back". The walk was one deadline per keyset — over Tor one slow answer
cost the whole keyset — the active keyset was walked twice, adopting a scan
could lower a counter (which made the mint refuse the next swap), and a partial
scan could replace a pile. **Replaced by** the batches, partial rows and
adoption rules above.

**A mint that answers after new words were adopted** (fixed). Such
a mint was adopted with `overwrite` and without the words. By then the new seed
was the wallet's seed, so the new-words protection did not apply: that mint's
unimported proofs from the replaced seed read as rebuildable and were dropped,
and the replaced seed's words were the only way back to them. Now, once
`adoptScan` has replaced the seed, it remembers which seed that is, in memory
(`seedReplaced`), and every later adoption while it is still the seed keeps
everything already in a pile, as the adoption that replaced it did. That covers
a late mint and a rescan of the mints that failed, for the rest of the session;
what it may keep by mistake is a spent proof, which the next reconcile removes.
The restore screen already adopted late mints with `merge`; the wallet no longer
depends on that. `tests/run.js` "MONEY §6 a mint adopted after new words keeps
the replaced seed's proofs" failed before the fix. *Superseded:* "Open, from
reading the code (not tested)", which described the drop above.

**A replaced seed's proofs, after the session or a refusal** (fixed, review 2026-11-20 round 2, H1). `seedReplaced`
lived in memory and was set only on success. A `seedAdopt` refused after the phone wrote the words ("the seed was
replaced, but …", told "Those words were saved, but nothing was restored. Restore them again to finish.") left it unset,
and the retry the message asks for answers "same": its overwrite dropped the replaced seed's proofs. So did a relaunch,
then the same words restored again, and a page killed before the phone answered. Now the replaced seed's proofs are
marked as imported (`foxy.cashu.imported`), which is what they are from then on: proofs only other words can rebuild.
Before `seedAdopt` is asked, `foxy.seed.replacing` is written; adopted, or refused after the write, every proof held is
marked and the flag removed; "same", or refused by the phone before its write, removes it with nothing marked; no answer
leaves it, and the next restore (`adoptScan`, `adoptCandidate`) marks every proof held before anything is overwritten.
Marking a proof of the seed still saved by mistake (a No the page never heard) keeps it on an overwrite and sets it aside
when spent: never a loss. `seedReplaced` is also set on a refusal after the write. `tests/run.js` "H1: …" (four failed
before the fix).

**Any answer that may have saved the words** (fixed, review 2026-11-20 round 3, H1-bis). The page took every refusal
without "the seed was replaced, but" as one from before the write, and its own timer ("timed out") as one too. Two
real paths broke that: the keychain's write could report a problem after it had written ("it did not read back", "the
keychain refused the write", "the seed did not persist", passed on as they were), and the page could stop waiting while
the Replace alert was still up and the phone wrote later. The flag was removed, nothing was marked, the person was told
"Those words were not saved", and the retry that followed answered "same" and its overwrite dropped the replaced seed's
proofs. Now the default is inverted. Only these mark nothing and remove the flag: `{"adopted":false,"same":true}`; a
request the store refused unsent; and a refusal word for word on the list `adoptBeforeWrite`
(`tests/fixtures/native-rules.json`, `SeedActions.adoptRefusedBeforeWrite`, the page's `ADOPT_BEFORE_WRITE`): "bad
request", "unknown candidate", "the seed could not be read", "Nothing was changed.", "Another change to the seed is
still waiting. Nothing was changed.", "the counters could not be read", "the counters could not be saved", "too many
keysets", plus the keychain's own "The keychain did not answer (…), so nothing was written.". Every other outcome
(any other refusal, "timed out", "did not answer", an answer not understood, the page killed) marks every proof held at
once and leaves the flag for the next restore to mark again. The person is told "Those words were saved, but nothing
was restored. Restore them again to finish." when the phone says it wrote, and "Those words may have been saved, but
nothing was restored. Restore them again to finish." otherwise; following either loses nothing. Native, for its part,
reads the keychain again after a write that reported a problem: the new words there is a success; another seed there is
the problem as it was (not written); nothing read is answered "the seed was replaced, but the keychain could not say so
(…)". `tests/run.js` "H1-bis: …" (seven failed before the fix); the review's `h1-paths.js` S8, S8b, S9.

*Not done (round 3, L-c):* a proof of the seed still saved, marked by mistake (a flag left by an answer that was in fact
before the write), is not unmarked when that seed's own restore finds it again. Unmarking helps only a proof found
unspent; the case that costs anything is one spent elsewhere later, which no scan finds, and which the next reconcile
sets aside as spent (never deleted, never double counted). Left as is.

---

## 7. Move between mints — `moveQuote()` → `moveRun()`

The destination issues an invoice; this mint melts proofs to pay it.

1. **Write** `foxy.cashu.move` (destination, source, quote, amount, and the
   quote's NUT-20 key when the destination signs quotes).
2. `pay()` the invoice — §2, including its hold.
3. Connect to the destination (it becomes the saved mint) and claim the quote.
4. **Write** `foxy.cashu.move` empty.

Change from the unspent fee reserve stays under the source mint's key.

**If killed after 2:** the note is on disk. `finishMove()` runs on resume and
when the app connects, and does nothing unless the connected mint is the
destination. If the app died before step 3 the saved mint is still the source,
so the claim waits until the destination is connected. Whether the interface
points the person there was not checked for this document.

The menu's TRANSFER runs this for a chosen amount, through
`transferQuote()` rather than `sweepQuote()`: a sweep's fixed figure is what a
token is worth, a transfer's is what should LAND, and the fee is charged on top
of it at the source. Asking for 50 used to move 40 and take 41.

**If the payment is held as pending:** either `pay()` fails with "may still be
going through" and step 3 is never reached, or it returns pending and the claim
in step 3 fails because the destination has not been paid. Either way the note
stays and `finishMove()` tries the claim later.

**When a note goes.** On a claim (the money is in), on a melt the near mint
says `FAILED`, or from `finishMove()` when the far mint says the quote is
`UNPAID`, nothing is held that could still pay it, the note is an hour old and,
where the far mint gave the quote an expiry, that expiry has passed. A melt
given back on `UNPAID` keeps the note (§2), and `finishMove()` asks the far
mint about it on every connect and every return to the app until one of those
is true.

**How many at once.** Notes (`foxy.cashu.move`) and payments being carried home
(`foxy.cashu.carry`) are kept up to 200 rows or 256 KB a list. Both were cut
to their last 20 on every write, and the oldest, paid at the far mint and not
yet claimed, was dropped without a word. Past the bound only a row that holds
no money is let go (a carry job still `asked`; no note ever qualifies), and a
NEW transfer that would need more room is refused before anything is paid
(`unsent`, "... are still waiting to finish"). A row already on file, or one
written as money arrives, is always written.

**From dollars.** A source mint that holds both balances on this phone is asked
about on the CURRENCY screen first (TRANSFER WHICH?, `trPick` in
`26a-transfer.js`); one that holds only one is that one, asked nothing. A dollar
transfer is typed in dollars and capped at the dollar pile there. What lands is
still sats: `transferQuote(from, sats, { unit: 'usd' })` asks the destination
for a sat invoice for the typed dollars at this phone's price, and the source
for its melt quote in cents, which is the price; `gross` is that quote's cents
plus the reserve and the source's split fee, `feeUnit` the part over the
invoice. `moveRun()` melts the dollar pile with that very quote (`pay()` with
`unit: 'usd'` and the plan's quote, refused before anything moves if a fresh
quote is dearer), and the sat pile at the source is not touched. The
confirmation shows the sats landing and the dollars leaving. The note, the
claim and `finishMove()` are as above: the destination's side is sats either
way. Pinned by `tests/transfer-dollars.js`.

**Into dollars at the far mint** (`transferQuote(from, n, { unit, toUnit: 'usd' })`).
The far mint's invoice is asked for in its own cents (a dollar wallet there),
`n` and `moving` are those cents, and the source melts its own unit into it at
its own price (`amountUnit`, what the invoice costs there). `moveRun()` writes
the unit on the crossing's note and claims with the far mint's dollar wallet,
so `finishMove()` claims an interrupted one the same way; its result names the
unit (`unit`). Only a payment brought home (below) asks for this now.

**A payment to the Ecash ID at a mint this phone does not use**
(`08e-cashu-id.js`, `ECASH-ID.md`). Its receiver decides on a card: BRING IT
HOME, KEEP IT THERE or SEND IT BACK. Nothing is asked of any mint before the
card is answered; BRING IT HOME on one not quoted yet quotes the way home
first, and the card shows the fee before anything is taken. It is quoted
with nothing in hand (`cidHomeQuote`, `transferQuote(…, { quoteOnly: true })`):
the default mint's invoice, the source's melt quote for it, the source's fee for
the pieces and for the swap that takes them in, stepped down until the whole
cost fits in what came. BRING IT HOME takes the pieces at that mint (signed for
by the phone, swapped in by a wallet made for that mint, the phone staying where
it is) and carries the sum home as one payment (`bringHome`, the carry-home job
below, `foxy.cashu.carry`, with `unit` and `toUnit`):

- **sats** land as sats, as they always did;
- **dollars** are melted at that mint by its dollar quote
  (`transferQuote(from, n, { unit: 'usd', toUnit })`, `moveRun()`'s dollar
  branch, `pay()` with `unit: 'usd'` and the plan's quote) into an invoice of
  the default mint, which mints **dollars** where it issues them on an active
  keyset (`toUnit: 'usd'`: the Lightning sats minted as dollars at that mint's
  rate, the invoice in its cents) and **sats** where it does not. The quote for
  a crossing into sats starts from what 10,000 sats cost at that mint and steps
  in proportion; `carryPlan` steps a job across units the same way, from the
  figure the card was quoted at (`job.guess`).

The job is written after the take and before the melt. A crossing that dies
before the melt (a mint not answering) stays `paid` and `carryResume` walks it
again; one that dies after the melt is `moving`, and `finishMove()` claims it in
the unit its note names; either way the money is this phone's at that mint
meanwhile. The row at home says what left and what landed, in the unit that
left: "From Carol, came home from forge.flashapp.me as 3,901 sats, fee $0.06",
"… as $2.94, fee $0.09"; sats to sats keep "…, fee 2 sats". The fee is what was
taken, less change the route's reserve left at that mint, less what landed was
worth there (the same figure in one unit; across two, the invoice's price at
that mint). Pinned by `tests/cashu-id-choice.js` (D1 to D4).

**Every invoice a crossing asks for is asked again** (`createQuote`,
`00-header-and-mint-errors.js`): after three seconds of nothing at a mint that
is answering, five otherwise, on another circuit, as a fee quote is. Each asking
after the first carries a NUT-20 key of its own, and the lock object the caller
files is given the answering asking's key before the quote is returned, so the
key written in the move note is always the key the quote was made with. The
quote nobody pays expires at the mint. An invoice for a receive already asked
again itself (`askQuote`, `08c-units.js`) and asks once here.

**A card's TRANSFER** (`fcMove`, `26f-flashcard.js`; the wallet's
`cardTransferQuote` and `cardTransfer`) is the same crossing with the card's
money. Only the mint the holder picked is quoted: a quote whose confirmation is
no longer the one on screen (a mint picked and backed out of) is not asked, or
its answer is let go, and the log says so. A tap that drops after the pieces
were made at the new mint (`stage: 'owed'`) keeps the crossing's visit to the
new mint open (`fcMoveHold`): TAP CARD writes the card in that visit, with no
connect home to the old mint and back between the swap and the write, and
LATER, the card closed any other way, or two minutes with no tap end the visit.
The money owed to the card is on file either way (`cardOwed`). Pinned by
`tests/flashcard-switch.js`.

**WITHDRAW TO.** WITHDRAW, ALL OF IT, on a phone that uses more than one mint
asks first where it lands (`fcWdToAsk`, `26n-card-withdraw-to.js`), on the
mint list titled WITHDRAW TO: the card's own mint first and ticked, with no
fee, then each other mint the phone uses with what the crossing there costs
(FEE, CALCULATING… while it is asked, NOT AVAILABLE where it does not answer),
from `transferQuote(cardMint, sats, { to, quoteOnly: true })` (nothing is paid
by asking), the cheapest first. A tap ticks a mint and NEXT takes it. A card's
TRANSFER asks the same of every other mint the phone uses, on TRANSFER TO
(`fcMoveAsk`); there a dollar card's line says AS BITCOIN only under a mint
not known to issue dollars, since a move to one that does keeps them dollars
(`cardTransferQuote`). A phone with one mint, or a typed amount, is asked nothing. The
withdrawal itself is unchanged: the card's pieces come into this phone at the
card's mint. Another mint picked, what came off then crosses there
(`fcWdCross`: quoted again for what is in hand less the fee, `moveRun()` as a
visit) and the phone comes back to the card's mint; a dollar card's money
crosses from the dollars, as above, and lands as sats. A crossing that does not
go leaves the money in this phone at the card's mint and says so. Pinned by
`tests/flashcard-screens.js`.

**What the screen shows while it waits: the fox.** Every wait in which a fee is
being asked or pieces are moving is one screen (`26r-fox-wait.js`, a stage
screen drawn with `o.fox`): black, CHECKING THE FEE or MOVING YOUR MONEY, a
percentage, and the fox across the middle. The percentage is the flow's real
steps, from one table (`FOX_FLOWS`): a fee check heads for 60 while it is asked
and finishes at the answer; a move heads for 25 while the quote is asked, 45
once the mint has answered, 75 once the pieces are made, 95 once they have
landed, and 100 only when it is confirmed, read from `moveRun()`'s,
`swapRun()`'s and `carryHome()`'s own stages. The figure eases toward its
step's number and then creeps on toward halfway to the next step's, paced by
how long that step is expected to take, so a slow mint slows it without
stopping it; at 100 the title says ALL SET for 400 ms, and a wait that did not
land comes down at once. The fox is `Web/img/foxy-wait.mp4` (every frame a key
frame, made by `tools/make-intro.swift --wait`), put each frame on the frame of
the figure (figure / 100 × length × 0.92), standing at ALL SET; under Reduce
Motion it moves only every tenth point. It covers: CALCULATING FEE before a
crossing (`crossMintCard`, and the one asked of the other phone in a tap),
Getting their invoice, a transfer (`runTransfer`), a swap (`swapGo`, and PAY
FROM's swap before a payment), WITHDRAW TO's crossing (`fcWdCross`), a tap's
crossing (`crossMove`), a payment brought home or sent back (`carryHomeNow` and
its cards), a token from another mint (its fee, `nmQuote`, its move,
`newMintRedeem`, and its change, `sweepChange`, on the same fox), and PAY FROM
while every balance is still being asked. Each keeps the time limit and the
CANCEL (or none) of the wait it replaced, except the token from another mint,
whose two-banks screen had no limit: its fee check now comes down by itself
after 45 s and its move after 120 s (the move itself goes on, guarded as
before). None is drawn over another stage screen. Pinned by
`tests/fox-wait.js`.

---

## 8. Split a bill — `splitSave()` / `splitMarkPaid()`

Several invoices, one per person, **written** to `foxy.split.pending` as a
unit, stamped with the mint. They are made one after another, a moment apart,
with no description: the label (`Split 2 of 4`) is on the record only, never in
an invoice. Each is claimed as in §1 when paid; `splitReconcile()` settles rows
the watcher missed, first from local history, then by asking the mint and
claiming any it reports paid. A claim there is held to the same rules as the
sweep's: an invoice Foxy has given up claiming (`gaveUp`, bad signatures, three
refusals) is not claimed again, and a claim that fails is filed as paid and not
collected, so its card offers TRY AGAIN. A row the mint reports `ISSUED` is
ticked only once its ecash is in the history: `recoverIssued()` runs first (§1),
and `ISSUED` with no ecash on record here leaves the share owed.

A share can also be paid by a card (CARD.md, *Paying at a till*): that payment
is an entry of its own, which the app notes on the share's row
(`splitNoteCard`) as soon as the card has signed, and the reconcile marks the
row when that entry has settled, however late. A card's payment kept with no
route is written settled at once, and ticks its share; if it later ends
unsettled (`cardKeptEnd`), its share is opened again. Plain ecash taken on trust
with no route is pending until it has been swapped, so it ticks nothing before.

A walk of the reconcile puts what it found onto the record as it stands when the
walk ends, and not over it, so a share ticked by hand or a payment noted
meanwhile is kept. A row it marked by a card's payment is ticked at the end only
if that payment is still on the row and still settled: one that ended unsettled
while the walk was asking the mint about another share stays owed.

A fully paid split is marked done, not deleted: it stays on file for the
all-paid screen, and one paid in full while no split screen was up is let go on
the next launch. While a share is unpaid, the sweep keeps its invoice's record
(and the key that claims it) past the invoice's expiry, and clearing the
history keeps the entries an unpaid share is ticked by. Does not survive a seed
restore — the invoices are the mint's, but the record of which belong to this
bill is local only.

---

## 9. Receive on chain — `onchainAddress()` → `onchainClaim()`

An address is **not** an invoice. It carries no amount, it can be paid any
number of times, and this mint gives it no expiry, so nothing here is keyed to
"the payment": what is watched is the quote.

1. Ask the mint for an address, with a NUT-20 key made for that quote.
2. **Write** `foxy.cashu.onchain`: the quote, the address, the mint, the whole
   answer (cashu-ts signs the claim from it) and the key. `issued` starts at 0.
3. The screen shows the address, with the amount only as a BIP-21 hint. Every
   visit to RECEIVE > ON-CHAIN makes a new address, and one is never shown
   again once its screen is left; its record and key stay on file.
4. Later — on launch, on return, and every two minutes while the app is open —
   `onchainClaim()` asks what the mint has seen, and mints ecash for
   `paid − issued`, capped at the mint's `max_amount`.
5. **Write** the record with `issued` raised by what was taken.

**Below the mint's floor the money is gone.** The spec says a payment under
`min_amount` does not count towards the quote and cannot be recovered, so the
app will not offer the network for less, and the screen says the floor in
words. This is the one money path where the loss happens before Foxy is
involved at all.

**If killed between 4 and 5:** the outputs were recorded before the request
(`noteQuoteOutputs`), so a restore rebuilds them; the mint's `issued` figure is
the truth on the next pass, and `paid − issued` cannot double-credit.

**Claims run one at a time** (the watcher chains them): each reserves counters,
and two at once derive the same secrets.

---

## 10. Send on chain — `onchainQuote()` → `onchainPay()` → `onchainFollow()`

1. Quote the payout: the mint's fee options, each a reserve and a rough wait.
   Nothing is spent by asking, and a mistyped address is refused here — the
   second gate after the checksum the page reads (`readAddress`).
2. Split the pile to exactly what the melt needs (§2's split, `includeFees`).
3. **Write** `foxy.cashu.onchain.out` with those proofs in it, state `SENDING`,
   before the melt goes out. They have left the pile and exist nowhere else;
   this record is the only way back.
4. Melt. `PENDING` means the mint has the transaction to broadcast, not that it
   confirmed; `PAID` means it confirmed.
5. **Write** the record's state, clearing the held proofs **only on `PAID`**.
6. `onchainFollow()` asks the mint until it says `PAID` — then history turns
   green — or `UNPAID`/`FAILED`, which returns the proofs to the pile exactly
   once and marks the entry failed.

**The confirmation asks before SEND.** Once the quote is in, the screen asks
the wallet (`onchainNeed(sats, fee)`) whether the pile covers the amount, the
reserve of the fee option picked, this mint's fee to swap the pile and its fee
again on the pieces the melt spends: the sum step 2 is made to (`meltNeed`),
the one `onchainPay` refuses on. If it does not, the button reads NOT ENOUGH
and does nothing, with the wallet's sentence under the rows, and CHANGE THE
SPEED stays for a mint that offers a slower speed at a lower fee; back is the
way out. The screen used to compare the balance with the amount and the
reserve alone, and the mint's fee for the split was left for the payout to
refuse.

**The fee is measured from the proofs that went**, not from the quote: with
`includeFees` the split hands the melt the mint's input fee as well, so the
quote's figure is short by exactly that (the balance fell one sat more than the
payment said it cost, in a live run).

**If killed anywhere after 3:** the record holds the proofs and the watcher
follows the quote on the next launch at that mint. Nothing is settled from the
proofs' state — a chain transaction says nothing about them — only from the
melt quote the mint keeps.

**Held proofs are spoken for.** `spokenForSecrets()` and `everyHeldProof()`
read this key as well as `foxy.cashu.melting`, so a seed scan during a payout
does not file them as balance again.

**From a card (SEND on its screen), and what is owed back to it.** The card pays
this phone the amount plus the fee option's reserve, and the swap's pieces are held
for the payment (`foxy.cashu.held`, `cardout-…`: counted by the books, in no
balance). `onchainPay(plan, fee, stage, { held })` melts exactly those: no split, so
step 2 is skipped. The record (step 3) is written with them, naming the card
(`cardOut`, `card`), and then the hold is dropped, so the pieces are never in
neither. Whatever comes back is the card's, never the pile's. The melt's change
(the reserve the transaction did not use) goes into a hold of its own
(`cardout-…-change`). The pieces of a melt answered UNPAID, or found UNPAID or
FAILED by `onchainFollow`, go back into the payment's hold. The caller then makes
either into pieces locked to the card and owes them to it (`cardOutBack` →
`cardOweBack`, `outChange` for the change). This is outside the proof lock;
`cardOutsLeft` at the next connect does it if Foxy was closed. The tap's entry
keeps what came off the card less the change (`grossSats`, `changeSats`). The
payment's entry carries its fee, and `changeState` `not handed` until the card's
next tap writes it (`given back`). The books add up at each step: held (counted),
record (on its way while the mint has not answered), change held (counted), owed
(out of the books, off the tap's entry).

**Change that does not come with the answer.** As cashu-ts reserves the
counters of the melt's change outputs, their ranges are written to the record
(`outputs`), as a Lightning melt's are to its hold (`noteMeltOutputs`). Change
that came with the answer clears them. A mint that signs the change only once
the transaction confirms, or a melt whose answer was lost, leaves them, and
`onchainFollow` at PAID restores those ranges (`recoverMeltChange`: what the
mint calls UNSPENT and nothing here holds). This phone's goes to its pile; a
card's goes into `cardout-…-change` for the card, and the watch owes it
(`cardOutsLeft`). The entry's fee comes down by what was restored. A restore
that fails where the mint's answer says it signed change leaves the record for
the next follow. The pile or hold, the entry's fee and the record's PAID are
written in one turn, after the restore has answered: killed before it, the next
follow asks again.

---

## 11. A request paid straight to this phone — `_requestPaid()`

The one path where money arrives without anyone tapping anything: the payer's
wallet POSTs a NUT-18 payment to a one-time onion address that exists only
while the request is on screen (THREAT-MODEL.md).

1. The payment must name a request open on this phone **now**, at the mint the
   request named *and* the mint this wallet is connected to, in sats, with at
   most 500 proofs of a shape Foxy can read, totalling at least what was asked.
2. It is turned into a token and **written to `foxy.req.unclaimed` before
   anything is attempted with it**. Everything after that write can fail and
   the money is still findable; before it, nothing could. A payment was lost
   that way once, held only in a variable while a delayed redeem sat
   in a `setTimeout` that died with the app. A write that will not land ends
   the payment there, with a 422: redeeming it anyway would only move the
   refusal to `setProofs`, with the mint having already taken the proofs.
3. Then it is redeemed as §4 — the mint decides, not the claim — and the entry
   is cleared only once the proofs are really in the wallet. `claimUnclaimed()`
   retries whatever is left on every connect, and on any screen money can leave
   from (`syncClaim`), because the balance counts what is waiting.
4. The payer is answered once: 200 when the mint took it, 409 when the proofs
   were already spent or the request is being paid on another connection, 422
   otherwise.
5. A paid request is closed, so the same payment cannot be presented twice.

**Nothing waits. Locked ecash is told first, unlocked ecash is taken first.**
Every payment is swapped the moment it lands. A locked one used to be held back
by a random 30 s to 5 min, so the mint would not see this redeem seconds after
the payer's swap for the same amount, and that delay has been removed.
It was one correlation at the mint bought with a path where the sats were only
as safe as the next thing to go wrong on it, and three things did: the only copy
of the token lived in a `setTimeout`; the receiving screen
showed nothing while the payer's phone said done; and the test for taking the
slow branch was *did the request ask for a lock*, not *is what arrived locked* —
so a payer who answered with ordinary unlocked proofs got a settled history
entry, the sats in the balance and five minutes in which to spend them back.

What survives the removal is the distinction, which now decides the **order of
the telling** rather than the timing of the swap. Ecash locked to this phone
**and to nobody else** is already ours — the payer cannot take it back — so the
payer is answered and the person is shown their money without waiting on a round
trip to the mint, and the swap follows in the same breath. Unlocked ecash is a
race, so nothing is said until the mint has taken it. What counts as locked is
`onlyLockedTo`, which asks cashu-ts who can open the proof rather than reading
the key its secret names — NUT-11 puts `pubkeys`, `locktime` and `refund` in the
tags, and each of those lets somebody else spend it too.

**And signed by the mint** (`mintSigned`). A lock says who may
spend a proof, not that it is money: anybody who has seen a request knows the
key it asks for and can write secrets locked to it beside any point at all. The
lock alone was the test, and sats no mint had signed were answered 200,
shown as paid and counted. So ecash is "already ours"
only when every piece carries a DLEQ (NUT-12) that verifies against a keyset
this wallet holds — which needs no route, since the keys are cached. A DLEQ
that is present and wrong is refused outright, on every path, with the
`signatures do not match` message. One that is missing, or from a keyset not
loaded: with a route the payment takes the unlocked branch and is announced
only once the mint has taken it; without one it is refused, since nothing here
can tell it from a forgery. The same rule applies to a locked token scanned
while offline (`receiveToken`). And ecash the mint says it could not verify
(NUT error 10003, 10001 since the renumbering, in words that say so: `notIssued`)
is not dropped on that one answer: the row and its lock key stay, marked, and
are asked again with the mint's keysets read again; refused four times over at
least three days, its pieces are set aside out of the balance where the person
can see them (`unclaimedNotVerified`), rather than retried and counted for
ever.

The receive is written to history **when it arrives** rather than when it is
swapped. That matters more than it sounds — the confirmation screen is raised by
the history pass finding a new entry, so an entry written by the swap meant the
receiving phone went back to home with nothing on it. The swap finishes that
same entry rather than adding a second, through a hash threaded down to
`receiveToken`. `balanceSats` counts what is still waiting, through
`unclaimedSats()`, because a swap that fails leaves real money there.

**Arriving, for the seconds of the swap.** From the moment a payment is taken
(PAID, with a route) until its swap lands, it is *arriving* (`arrivingHold`,
07-request-delivery.js): counted in the balance (`balanceSats`, `balanceOf`,
per unit) and not also as kept, set aside by the history audit together with
its entry (`W.arriving`), and said under the balance on home ("arriving from
the mint"). When the swap lands its pieces are in the pile and counted there
alone; when it fails it is kept and counted as kept, as before. It is held in
memory only: a page killed in between starts with nothing arriving and the
payment back on the kept list. A late claim (`claimUnclaimed`) counts the same
way while it swaps. `tests/usd-tap.js` §26, in sats and in dollars.

**On its way, for as long as a melt is with the mint.** The other side of it: the
pieces a melt holds (`foxy.cashu.melting`: a payment, a swap's first leg, a
card's payment) are out of the balance and on no row until the melt lands and
its row is written, or comes back into the pile. The history audit counts them
as on their way (`W.meltingIn`, per unit, at this mint; a swap's leg that
`heldIn` already names is not counted twice), so the books never disagree while
a payment is in flight, PENDING across a relaunch included, and the ring does not
go red for a payment that is only slow. The balance and home's pill are
unchanged. Clearing history while a melt is held writes those pieces into the
opening row, which the melt's row takes out again when it lands.
`tests/audit-in-flight.js` reads the audit at every step of a payment and of a
swap each way, PENDING, relaunched, settled and failed.

*This widens "settled" for money coming in, and it is the incoming mirror of
review finding 9 (THREAT-MODEL.md §12). It does not survive a mint that will
never swap again: history and balance would both show sats that cannot be
spent.*

What the page holds besides that is the register of open requests, in memory
only — a request outlives neither the screen nor the page.

## 12. Tap to pay — ecash between two phones over Bluetooth

The only path where money crosses without a network at all. The full design,
the six-message handshake and what a listener nearby can learn are in
`TAP-TO-PAY.md`; what moves value is this:

1. The **receiver** holds up an invoice screen, or one share of a split. By
   default (BLUETOOTH TAP) the screen arms itself and goes on the air, under
   a service UUID made fresh for this payment, without a press; with that
   setting off, a press of TAP (or a shake) does it, and an orange card covers
   the QR and says TAP HERE. Whoever advertises is findable, which is why a
   payer never advertises and a receiver advertises only while an invoice is on
   its screen. Its offer is the Lightning invoice and a NUT-18
   payment request naming its mint — or, on the CASHU rail, the request alone,
   and the offer may follow the arming rather than wait for it.
2. The **payer** listens, from home and from SEND, and never advertises.
   Listening emits nothing, so being ready to pay costs a customer nothing.
   Its confirmation opens by itself when a merchant taps.
3. The two agree an X25519 key, commit-then-exchange, and show the same four
   digits. The code covers the service and both keys and nonces. Nothing is
   revealed before that commitment.
4. On the same mint, the payer pays the **request** with ecash locked to the
   key it carries (NUT-11), and hands the proofs straight over the link —
   padded to a multiple of 4096 bytes, so the size says little. No Lightning, no fee, and
   the mint never sees a payment between two of its own users. On a different
   mint it pays the invoice as any wallet would — unless it holds enough at a
   mint the request names (below).

**Any balance at a mint the request names pays it in ecash.** "The same mint"
is not only the mint the phone is on. A payer on Forge holding a few thousand sats
at Minibits, offered a Minibits request and invoice, paid the invoice by a melt
at Minibits, with a fee, to send sats from Minibits to Minibits: the offer was
read as another mint's because `sameMint` compared the request with the mint
the phone was on (the keeper, 2026-11-07). Now, with a route, a balance at a
mint the request names that covers the amount in the request's unit (sats for
a sat request, dollars for a dollar one) pays the request in ecash
(`reqHeldAt`, `tapPayHeld`): the mint the phone is on first where it
qualifies, else a named mint whose keysets on file charge nothing for its
pieces (`piecesFreeAt`), then the one holding the most. A mint whose keysets
charge covers the amount only with that fee and a margin over it
(`pieceFeePpkAt`: twice the pieces the amount makes and four more, at its
dearest keyset), so a balance of exactly the amount there is not offered and
then found short on the visit. It is paid on a visit to that
mint, connected with `remember: false` when PAY is pressed, so the mint gate's
record of chosen mints is untouched, and the phone comes home to its saved
mint after, whichever way the payment ends (`makeTokenForRequest`'s visit,
`crossComeHome`). Where other balances could pay the invoice too, PAY FROM
asks, the ecash at the named mint first and chosen, with no melt quote asked of
it and its fee said as none where the mint's keysets on file name no fee for
its pieces (`piecesFreeAt`; FEE NOT KNOWN YET otherwise); another mint's
balance pays the invoice with its own melt fee, as before. A till's two
requests follow the same rule (`tapPickOfTwo`). Lightning is used only where no
balance at a named mint covers it. A payer with no route, and either phone
offline across two mints (`tapOfflineCross`), are as they were.
`tests/tap-held-mint.js`.
5. The receiver takes it exactly as §11 above: written down first, then
   redeemed. A payment the link cannot carry falls back to the request's own
   onion transport rather than being lost.

The lock is what makes the delivery safe to be quick: ecash taken off the air
is worthless to anyone but the phone that asked for it. Measured on two
phones: made in about 1.2 s, delivered in about 180 ms.

---

## 13. Small change, and the swaps that make it

The pool is twelve pieces of each of 1, 2, 4, 8, 16, 32, 64 and 128 sats and
eight of each larger power of two up to 65,536 (`SMALL_PIECES`, `DEEP_PIECES`,
`05-paying-this-mint.js`). It is what lets a phone pay an exact amount without
asking the mint, which is the only way to pay with no connection. Four
things changed, after a top-up swap that took 27–42 seconds held the proof lock
in front of payments and a receiver's answers.

- **A payment's own swap fills the pool.** `receiveToken`'s swap and the
  locked send both pass cashu-ts the output denominations they want
  (`shapeOutputs`): every tier below its target, smallest first, at most
  sixty pieces and six of any one size, within what the mint takes in one
  request (`mintArrayCap`), the rest as powers of two. The locked send puts
  **one** large piece in — the smallest that covers the amount, its input fee
  and the fee cashu-ts adds to the sent outputs — so the small pieces on hand
  are never spent as inputs; the untouched pile is written back beside the
  change, deduplicated by secret, once only (a restored answer already
  carries it). Tests: `tests/run.js` "a receive into an empty pile fills the
  small tiers", "a locked payment takes one large piece in", the fee-mint
  variant at 1,000 ppk, and "asks a small-cap mint for no more outputs than it
  takes"; live, `tools/live/array-cap.js` and `p2pk.js` §7–8.
- **A top-up runs only with Foxy put away.** A tier is refilled once it is
  down to six (small) or four (large); the top-up itself fills every tier
  below target, six at a time. Nothing runs in the foreground: `tidyChangeNow`
  only notes that one is owed, `putAway(true)` starts it, no new swap starts
  after twelve seconds away, and the phone keeps Tor on the network for
  twenty (`FoxyWebView.appEnteredBackground`, `moneyInFlight`), and the seed
  in memory for as long: behind Face ID it cannot be read again from the
  background, and a top-up that had to read it never ran
  (`SEED-HANDLING.md`, `SeedVault.putAway`). Anything else
  that is out, a fee quote or a check of a piece, is waited for three seconds
  more, and from then no request leaves until Foxy is back (`Route.leaving`,
  `Route.shutDoor`): a request the page starts in that moment is told it was
  not sent, which is what it is told with no Tor at all. There is no
  waiting screen; one was tried and taken out. Tests:
  `tests/watch-rearm.js`, `tests/kept-token.js`, `FoxyTests/RouteTests.swift`
  (putting Foxy away).
- **A swap still out as the window closes keeps its piece spendable.** At
  eighteen seconds `topUpClosing` asks the mint (`checkstate`) whether the
  input has been taken; if not, the record is marked `freeInputs` and
  `holdInputs` leaves the piece in the pile rather than holding it, so
  somebody who stays offline can spend all they have. The next connection
  settles it (`recoverSwaps`): outputs the mint signed come in and the input
  goes out **before** the record is dropped (`dropInputsOf`), never both
  counted. Until then `recoveringSats` names the piece on the audit card and
  the home pill ("being recovered from the mint") once it has left the pile.
  The one case this gets wrong is a request that lands at the mint after the
  check: the piece is spent, the next payment that offers it fails at the mint
  and drops it, and the outputs come in on the next connection — a failed
  payment, not a loss, since an offline receiver takes only locked ecash and a
  locked payment is a swap the mint refuses on the spot. Tests:
  `tests/held-swap.js` (the free-input case).
- **A pile of 300 pieces or more is merged.** Every payment taken in adds
  pieces, and nothing took them away: a till's pile grew by hundreds a day.
  `mergePile` (`19-bill-split.js`, plan `mergePlan` in
  `05-paying-this-mint.js`) swaps the pieces beyond the pool (of each pool
  denomination, as many as its target stay; nothing above 65,536 is touched),
  smallest first, the run that takes the most pieces off the pile, at most
  250 and within what the mint takes in one request, for the fewest pieces
  their sum needs. Free at a mint with no input fee. At one with a fee, at
  most 10 sats (one cent in dollars) and at most one hundredth of what is
  merged, or not at all if that leaves fewer than 50 pieces to take off; the
  fee is a history row of its own (`mergeRow`, memo `merge`, "Pieces merged"),
  written once by whichever road finishes the swap. It runs only where a
  top-up runs, after the top-up finds nothing to do, once a put-away
  (`mergeAfterTidy`), never with no route, a card on the phone, a tap, money
  moving or a swap at that mint unsettled; a pile rests ten minutes after a
  merge and six hours after one that failed or was not worth making. Its
  record (`swapGuard`, kind `merge`, every input and the output ranges) is on
  disk before the request leaves. Unlike a top-up it is not given the
  closing check's benefit of the doubt: a merge cut off, or found unanswered
  at launch (`holdUnanswered`), holds its pieces until the mint says. Its
  record says whether the request may have left: `leaving` is false in the
  writes before, and true from the write made as the request leaves. A
  record whose `leaving` is false was stopped at the gate, and a launch
  holds nothing of it; a record with no mark at all is held. A
  merge whose outputs are not found as it would have made them is settled by
  its inputs alone (`mergeByInputs`, NUT-07): all spent, it was made; any
  unspent, the mint refused it (its counters signed before for these words,
  on a restore or a second phone) and the unspent ones go back to the pile.
  Recovery finds the outputs by the record's own `expect`, so a fee changed
  since is no matter. A hold or a pile write the store refuses keeps the
  pieces out of every pick and balance in memory (`keepOut`, `pileAt`, which
  `balanceAt` reads too), a launch finishes a hold a kill cut in two, and the
  record stays until the fee's row is written. A swap found made is filed in
  one pile write, outputs in and inputs out (`fileFound`); refused, its
  inputs are kept out, the merge answers "kept, to be settled", and the
  record is asked about every few seconds as a held one is. A write the
  store refused after the mint had answered (the pieces that file a swap,
  or a merge's fee row) is kept in memory (`owedToStore`) and tried again
  first on the next turn, with nothing asked of the mint unless the store
  takes it; pieces filed that way are then checked once for being spent
  since. The app's figures for a mint (the mint list, a transfer, a removal,
  the till, the mint risk card) read `balanceAt`, not the stored pile. A
  merge's request out ten seconds with no answer is let go of (`park`,
  `MERGE_DEADLINE_MS`), and so is one whose request ended early while the
  mint is asked what became of it: its inputs are held, the proof lock is
  free for a payment, what that asking comes to is dropped, and the
  recovery settles the record once the request has ended. Tests: `tests/pile-merge.js` (the plan, both fee
  cases, a refused record, a kill before the request, after the mint acted,
  after the pile write, after the row, a lost answer found, offline, and the
  app's put-away start, stop and restart), `tests/pile-merge-recovery.js`
  (a refused merge, the second phone, the fee changed, the store refusing
  the pile write, the row, the held copy, a kill inside the hold, a lost
  answer found made with its pile write refused, the recovery's cadence,
  the row refused past two tries, the mint not asked while the store is
  full, the app's figures, a payment behind a silent merge and behind the
  asking after a failed one).
- **A send stopped before it began is not made.** STOP WAITING calls
  `giveUpWaiting`; a `sendToken`/`pay`/`payLnurl` still queued behind the
  proof lock is rejected with `foxyStopped` before it reserves anything. One
  that has started is left to finish.

What this changed in the restore: a refused or lost shaped swap burns up to
sixty counters, so the walk's gap and the phone's window went from 300 to
1,000 (§6, `SEED-HANDLING.md`). The counter-skip ladder (10, 50, 100; 160 a
session) is unchanged and inside it.

## 14. A mint that charges, and what follows from it

mint.macadamia.cash charges 150 ppk on every piece spent; mint.minibits.cash
charges nothing. Every item here was invisible at the second and wrong at the
first, and was found on phones or by `tools/live/tap-scenarios.js`
against two CDK mints set up like them (`tools/live/mint-pair.sh`).

- **The receiver gets what it asked for.** A paying Foxy adds the fee the
  receiver's own swap will cost (`includeFees`, or the fee on the exact pieces
  it hands over), so a request for 8 arrives as 9. What is announced and
  written is what stays: `kept = arrived − fee − change`
  (`20-helpers.js:_requestPaid`).
- **Change carries its own cost.** `owed = paid − asked − fee` is what was
  paid over. `changeFor(w, owed)` (`07-request-delivery.js`) is how much goes
  back: `owed` less the fee to spend one piece making it and the fee the
  token carries so the payer's swap is paid for — 2 sats at 150 ppk, nothing
  at a mint with no fee. The payer who paid over pays for getting it back;
  the receiver's entry stands at what it asked. When that leaves nothing — a
  sat or two over — no change is made at all. The payer's phone does the same
  sum from the same mint's fees (`sendToken`: `dust`, `over: 0`), so it is
  not left waiting and nothing has to cross the link to say so; the sat or
  two stays with the payment and both entries say what really moved. Both
  change makers follow it (`changeBack`, `changeForScanned`), each change is
  settled against what was paid over (`settleChangeMade`: `changeFee` when it
  cost more than allowed for, `changeDust` when less), and the payer settles
  its entry with what the change is worth to it, less the fee for taking it
  (`changeNet`).
- **Every fee is on an entry.** A token made by a swap carries that swap's
  fee (`tokFee`); a top-up's fee goes on the payment before it
  (`chargeTopUpFee`); and what was settled on an entry survives the swap
  that lands after it — locked ecash is announced first and swapped in
  second, and that swap's write used to wipe the figures out
  (`receiveToken`, "What was already charged to this entry stays charged").
- **The card refuses before SEND.** `sendShortfall(sats, {locked})` puts the
  amount, with the receiver's fee on the pieces it is cut into and four to
  spare, to the same selection the swap makes, after the plain sum
  `sendToken` refuses on (`sendCover`: the pile less locked pieces, this
  mint's fee to swap it, and ecash waiting locked to this phone where there
  is no route). It answers `{ need, fee, have, short, why }`, `why` being
  the sentence `sendToken` refuses in ("Your balance isn't enough to cover
  the payment and its fee: this needs N sats and you hold M."), so
  `requestSpec` holds the offer's button at NOT ENOUGH with those very
  words, for a request paid at the mint the phone is on. A request for
  another mint is judged when that mint is connected, which pressing the
  button does, and reads as it did ("short by … with the fee"). On the
  Bluetooth link a payer that cannot cover it says "gave up" to the
  receiver, with the sentence, as the offer opens (`tellPayerShort`), and
  `payRequest` asks the same sum before the question asked first, so a payer
  short by the fee alone has promised nothing (§15).
- **A locked payment is finished after the app is killed.** A locked send's
  outputs have no counter, so they are written into the swap record before
  the request leaves. A page that lost the answer already asked the mint for
  them (`restoreLocked`); a page that was *killed* left the record to the
  next launch, which only ever walked counter ranges — so the mint was asked
  nothing, the pile went on showing pieces the mint had spent, and after two
  minutes the record was dropped as "never made" with the payment inside it.
  Now `connect` holds those pieces out of the balance (`holdUnanswered`,
  with or without a route, at every mint a record names, not only the one
  connected to: a send cut short at another mint left its pieces spendable
  there), `recoverSwaps` asks the mint by the written-down
  outputs (`finishLockedSend`), and what it rebuilds is written as
  `sendToken` would have written it (`writeLockedSend`): the change in, the
  spent pieces out, the payment on an entry of its own with its token, to be
  shown and scanned — it is locked to the receiver, so nobody else can take
  it. The record is given up only when the mint says the pieces that went in
  are unspent, never on its age. The app says so once (`onSendRebuilt`).
  Change being made for a payer goes on the payment it is the rest of.
- **Money passing through is not cut into small change.** A payment taken at
  the payer's mint to be melted home (`purpose: carry:…`) is received `plain`
  — the fewest pieces — late claims included (`keepUnclaimed`'s `plain`). It
  arrived as 46 pieces, 7 sats to spend where the quote allowed 6, and the
  way home was refused. `pay`'s refusal now names the figure it refuses on,
  this mint's fee included.

Tests: `tests/change-leg.js` cases 4–6, `tests/locked-send-lost.js` (the
killed cases), `tests/send-fee-check.js`, `tests/run.js` ("a token's row
carries the swap fee", "the shortfall check agrees with the swap", "a payment
only passing through", "change made at a fee mint"). Live:
`tools/live/tap-scenarios.js` — same mint and across mints, each side with
and without a route, seventeen cuts and kills, every balance checked against
the mint (`reconcile`).

- **A no that is true, and a not-yet that is said as one.** Plain ecash
  whose swap did not come back was answered 422 — "they did not take it,
  your sats are still yours" on the payer's screen — and kept on the
  unclaimed list all the same, to be claimed on the next connection; the
  payer's RECLAIM was then refused as already spent. Two things were being
  called a refusal. If the swap may have reached the mint (its record is
  still on file), the receiver keeps what it wrote down and answers 409,
  which the payer reads as UNCONFIRMED (`tapSend`): it keeps its token,
  watches it, and is not told it may spend it. (409 because the phone
  passes on only 200, 409 and 422 from the page — `handleInboxAnswer` — so
  any other status would arrive as the refusal this is meant to stop.) If the swap never left or the
  mint refused it, the copy is dropped and the 422 is true
  (`20-helpers.js:_requestPaid`, the plain branch).
- **A payment that did not go still cost its split.** `pay` swaps the pile
  into exactly what the melt needs before asking for the melt; that swap's
  fee is paid whatever follows. When the hold is given back unpaid it is
  charged once (`chargeUnsentFee`, guarded by `meltGone`) to the payment
  before it or to the tally the audit card counts.
- **A melt held at another mint is settled from wherever the phone is.**
  `sweepMelts` then asks every other mint a hold names, with a wallet built
  on this phone's seed and counters as `connect` builds one, so the melt's
  change — the unused route reserve — is restored and kept at the mint it
  belongs to, and the entry names that mint. The phone is connected nowhere
  new. A paid melt whose change restore *fails* now stays held rather than
  being written with the whole reserve as its fee.

Tests for these three: `tests/change-leg.js` case 7, and in `tests/run.js`
"a held melt at another mint is settled from wherever the phone is", "a paid
held melt whose change cannot be restored yet stays held" and "a melt that
did not go still cost its split"; live, `tap-scenarios.js` F10, F10b, F11 and
F17. That suite now passes whole.

**Found by a second suite, and fixed** —
`tools/live/offline-cross-scenarios.js`, over ground the first did not cover
(reverse crossings, lost phones and restores, replays, paying out of locked
ecash, crossings cut and repeated, amounts at the edge of a balance). What it
found, and what holds now:

- **An offline phone takes locked ecash only for a request still open on
  it.** A lock this phone's words derive was the whole test, which includes
  the key of every request it has ever been paid: a payment claimed by tap
  and shown again as a code once the receiver was offline read PAYMENT
  RECEIVED for spent ecash. Offline, the lock must match a row in
  `foxy.req.lockkeys` (`lockRowFor`); a claim strikes the row off by key
  (`dropLockKeysByPub`), and an offline acceptance marks it taken
  (`markLockTaken`), so a second token to the same request is refused too.
  The cost: with no route, ecash for a request older than the last 500, or
  one made before a restore from words, is refused until there is a route.
  Online nothing changes; the mint decides.
- **Crossing notes are a list** (`foxy.cashu.move`, `moveNotes`). One slot
  was written over by the next crossing, and the first one's quote and the
  key that claims it were gone with its melt already paid. Each note names
  its quote and the invoice its melt pays. `finishMove` finishes every one
  from wherever the phone is, with a wallet made for that mint on the phone's
  own seed (`awayWallet`), and leaves alone the ones this page is in the
  middle of (`liveMove`). A melt that never left, or is given back by the
  sweep, takes its note with it (`dropMoveNoteFor`). `recoverSwaps` asks
  every mint a record is at, the same way.
- **Locked pieces paid out of are struck off once the token exists.**
  `forwardLocked(text, { defer: true })` signs and writes nothing; `sendToken`
  strikes all of them off together after `mustSave(K.outtok)`. Their secrets go
  on the handed-on list (`foxy.req.handedon`), bounded as the in-flight lists
  are (200 entries or 256 KB): a secret no waiting row names is let go first,
  oldest first; one a row still names is never dropped; and a hand-on that
  would need more room is refused before anything is signed (`handedRoom`).
- **A payment swapped in is counted once** even when its row could not be
  struck off the unclaimed list: the page that swapped it counts it as landed,
  and after a relaunch a row whose pieces this phone has noted as taken
  (`noteTaken`) is left out of the balance (`rowSwappedIn`) until the next claim
  pass lets it go.
- **An overpaying tap token names the key for its change** in its own memo,
  so a token shown as a code after the link dropped still gets change back.
- **One sum for what a melt needs** (`meltNeed`): the invoice, the reserve,
  the mint's fee for the split, and its fee again on the pieces the melt
  spends. `pay`, `onchainPay` and `transferQuote` all ask it, so the largest
  amount a quote allows is one the payment takes, and the amount a refusal
  offers instead is one the quote then allows. The confirmations ask it
  before they offer SEND (`payNeed` for a Lightning payment, `onchainNeed`,
  which is the same, for a payout on chain), and a payment refuses in the
  sentence they hold the button with (`notEnoughWords`). An offline payer
  says what it can hand over, not what it holds (`stuckAtMint`).
- **A visit is not a move.** Going to another mint to pay from it or to be
  paid at it connects with `{ remember: false }`: `moveRun(plan, onStage,
  { visit: true })`, `carryBegin`, and a late claim of another mint's ecash
  (`claimUnclaimed`, which then goes back). Killed over there, the app opens
  at home. One visit at a time: each waits for any other to be home, and
  while one is away what a person starts waits too (`visitTake`), except
  during a tap at the payer's mint, whose own request and payment are made
  there.

**A payment taken at the payer's mint is not received until it is home**
(`foxy.cashu.carry`, 04-lost-answers.js). The job is written before the
visit — where home is, their mint, what was asked, and once the payment
arrives its request, its entry and the key the payer sent — and every later
step finds it. `carryHome` resolves one of: `home`; `moving` (the melt home
was paid and is not claimed yet, which `finishMove` finishes and reports as
the payment arriving); `waiting` (the melt may still be going through);
`short` (bringing it home now costs more than the payer paid for, and the
person is asked: bring home what fits, or send it back); `retry` (a mint
could not be reached; tried again on every launch, resume and returning
route by `carryResume`); `refunded`; `stuck`. A launch finishes one by
itself when a fresh quote fits inside what the payer paid, and asks when it
does not.

**The refund.** A melt home the payer's mint refuses twice, a mint that
refuses to quote twice, or the person's own SEND IT BACK, sends the whole of
what that payment left at their mint back to the payer: a token locked to
the key the payer sent, made by the same code change is (`carryBack`,
`purpose: 'change'`), so a kill in the middle is finished by the same
recovery. It crosses the link if the phones are still together and the
payer's phone takes it as it takes change (lock, signature, amount, all
checked offline); otherwise it is on the payment's own entry as a code. The
entry stops saying the payment was received (`refund: true`, `sats` what was
too small to send). The receiver cannot spend what it sent back. If the
payer's mint is the thing that failed, the refund cannot be made either and
the receiver holds a claim on that mint (`stuck`); that cannot be removed,
only said.

**A refused payment is taken back by itself** (`takeBackRefused`). Plain
ecash a receiver heard and refused has been seen by another phone; it stays
off the balance, on its entry, until swapped for pieces nobody has seen.
That was a button. It now runs on the first connection after the refusal. If
the mint says the pieces are spent, the receiver took them after saying no,
and the entry says paid: that is how a payer finds out. Nothing stops a
receiver doing that; the loss is that one payment. A refused payment that
was locked to the receiver is not called "still yours" on the card: only the
receiver can spend it.

**A second tap after a move that did not finish pays from what is already
there** (`tapPayFromThere`): an unfinished crossing is collected first, and
sats this phone holds at their mint pay the request with no second Lightning
payment.

**A cheat on the other end, and a long sitting with no connection**
(`tests/offline-hostile.js`, and `dup-proof`, `soak-rx`,
`soak-payer` in the second suite). What they found, and what holds now:

- **Each piece of ecash counts once** (`repeatedProof`). A payment is added
  up by its pieces and nothing checked that they were different pieces: 205
  sats locked to an offline receiver, sent with every proof named twice,
  read PAYMENT RECEIVED for a 400-sat request. With a route the mint refuses
  the whole swap for the repeat, so the receiver got nothing and the 410 sat
  stayed on its screen as waiting for ever. The same repeat made 50 sats of
  change read as 100 to a payer with no route. Refused now in `readPayment`,
  in `checkChange`, and for any token `receiveToken` is given.
- **What the fee screen shows is what PAY sends.** A receiver carrying a
  payment home sends its terms and a request. The screen showed the figure
  in the terms and PAY paid the amount in the request, which nothing
  compared, and that screen is the only confirmation the payment has: a
  card for 1,028 sats sent 5,000. The request is read before the screen
  goes up and must be for that figure, at this phone's own mint
  (`tapStuckAtMint`). The request that answers a dollar price must be for
  the sats this phone offered (`tapQuoteTheirDollars`).
- **The receiver's fee is counted on every piece in a token**, the ones
  locked to this phone and signed on as well as the pile's
  (`exactPieces`/`coverPieces` with `beside`, `exactWithLocked`). It was
  counted on the pile's alone: ten locked pieces and four loose ones added
  1 sat for a fee of 3, and the thirtieth payment of a sitting was refused
  for landing 2 short.
- **A refused payment made partly of ecash locked to this phone is taken
  back** (`takeBackToken`). The automatic take-back skipped it and RECLAIM
  said it was locked to someone else: the payment was off the balance, and not
  in the words either. It is taken in the way any ecash locked to this phone
  is.
- **A refund far short of what was paid is said as that**: ONLY PART CAME
  BACK, with both figures.
- **What is left of a payment and worth no more than the mint's fee to
  claim is let go** (`claimUnclaimed`): a single sat left behind by paying
  piece by piece was refused by the mint on every connection and counted
  in the balance for ever. It is the fee its entry was already written net
  of.

What the long sittings showed otherwise: forty locked payments taken with
no connection in 18 s, the app killed and reopened part-way, a payment
made out of them, all forty claimed in 17 s on reconnecting, 123 thousand
characters of storage; thirty payments from a payer with no connection,
every change returned over the link. Known and left: with no connection
the balance counts a waiting payment before the mint's fee for claiming
it, about a sat a payment, until it is claimed.

**Left open, known.** A receiver that says no and redeems plain ecash
anyway; a receiver that keeps the change from an overpayment; and the unused
route reserve of a carried payment, which stays with the receiver. The first
two are visible on the payer's entry. Ideas discussed and not built: a
refund locked to the payer as the only acceptable refusal, a tolerance for
what may be kept, and paying offline from ecash locked to oneself with
whole-transaction signatures (NUT-11 `SIG_ALL`, NUT-08), which would close
all three.

## 15. A refused payment, and ecash another phone has seen

**The problem.** One phone is offline, one is online, and ecash crosses the
Bluetooth link. The receiver then says no. Without this design nothing is
handed back: the payer still holds its own copy, and so does the receiver, and
a dishonest receiver can redeem it after the payer has left. It is worse the
other way round. An online payer hands an offline receiver ecash locked to the
receiver, and if the receiver says no, the payer can never take that ecash back.

**The rule.** A receiver that can reach the mint never just refuses: it takes
the payment, or sends it back as new ecash locked to the payer. A refusal that
arrives without that locked refund is HIGH RISK on the payer's phone at once,
while both people are still standing there. And any ecash this phone counts
that another phone has seen, and that is not locked to this phone, is HIGH RISK
until this phone has swapped it. That does not cover the ordinary balance:
those pieces are unlocked too, but only this phone has ever seen them, and
flagging them would flag everything.

What the code does with money:

- **Ask first** (`askFirst`, `answerIntent`). Before a tap's ecash crosses,
  the payer sends what it is about to send — amount, mint, locked or not,
  keyset — and the receiver answers whether it could take it. No money moves on
  either answer. Only a receiver whose offer says it answers is asked
  (`ask: 1`), so an older Foxy is paid as before. "No", or no answer inside six
  seconds, ends the payment with nothing sent. Across mints the question is
  asked before the move, so a "no" costs no fee.
- **A refusal comes back locked** (`refundRefused`). A receiver that has a
  route and refuses a payment it was handed — no open request, a short amount,
  a repeated piece — swaps the pieces in and sends the same value back as new
  ecash locked to the payer's key for that request, over the link or as a
  carry job (`kind: 'refusal'`). The receiver keeps nothing: what the swap cost
  is the only difference, and it is said.
- **The payer checks the refund** (`checkRefund`, `refundArrived`): it must be
  locked to this phone's own key for that request, from this phone's mint, each
  piece once and in sats, and signed by the mint where that can be checked (with
  no route, the signatures are checked offline and a refund that does not verify
  is not kept). Anything else is not a refund and is not counted as one. A
  refund short of what was paid by more than the greater of 6 sats and 1% is
  still kept, because it is locked to this phone, and it is said as ONLY PART
  CAME BACK, with both figures.
- **A short refund is not the whole answer.** It used to end the wait, and a
  late one struck every piece of the payment, with no question asked of the
  mint; the pieces the receiver had not spent stayed theirs to redeem. Now the
  original pieces go into the pile flagged, as with no refund (below), the
  refund is written on their group (`refund`, when it came as change), and the
  mint is asked their state (`_settleAtRiskOnce`, check-state): the spent ones
  are struck and the entry becomes what they took less the refund; the rest are
  swapped back and said as taken back. With no route nothing is struck until
  the mint can be asked. A refund within that tolerance is the whole answer,
  as before.
- **No refund in 10 seconds is HIGH RISK** (`afterRefusal`, `atRiskAdd`). The
  pieces are the payer's own and the receiver has a copy. They go back into the
  pile and the balance, flagged in `foxy.cashu.atrisk` and written with
  `mustSave`; the entry reads "ecash, refused" with `highRisk`. They can be
  spent before they settle. The balance is ringed red while any are held.
- **Made safe at once when there is a route, and otherwise on the next
  connection** (`afterRefusal` calls `_settleAtRiskOnce` itself when
  `routeOpen()`; `settleAtRisk`, under the proof lock, from
  `catchUpCrossings`). The mint is asked about each flagged piece. Spent:
  the receiver took the payment after saying no — the pieces leave the pile and
  the entry becomes a payment, `taken`. Unspent: they are swapped for pieces
  only this phone has seen, the fee goes on the books (`chargeUnsentFee`), and
  the flag is dropped.
- **A late refund** scanned or pasted as a code settles the same entry
  (`atRiskRefundOf`, `atRiskRefunded`), once.
- **Redeemed is not always stolen.** A receiver that means to refund swaps the
  payer's own pieces to make the refund, so the payer's phone can see them
  spent before the refund reaches it. The record of a `taken` payment is kept
  for thirty days, emptied (`{ taken, req, sats }`), so a refund locked to that
  request's key is still recognised: the entry stops saying taken and says
  refused and returned. The card says so too: "If they are sending it back,
  they will show you a code to scan."

**Trade-offs, kept as they were weighed.**

- It does not stop theft. A cheat sends nothing back; the payer is warned on
  the spot, and the loss is that one payment.
- False alarms. An honest receiver whose mint is unreachable cannot make the
  refund, so the payer sees HIGH RISK anyway, and it is true until one of them
  is online. The words must not accuse.
- An offline receiver can never refund. Every refusal from one is HIGH RISK,
  and the payer cannot take locked ecash back. Only asking first helps.
- The link has to hold a few seconds longer. A refund is a swap over Tor, two
  to four seconds, and change legs have missed the link at that length before.
  A missed refund becomes a code to scan, with HIGH RISK showing meanwhile.
- At a mint that charges, the refund swap costs the payer a sat or two.
- The balance may overstate. Flagged pieces are counted and ringed red, and can
  be spent, though the money may be gone; keeping them off the balance would
  show money as missing instead.
- Foxy to Foxy, over Bluetooth only. Other wallets, and payments over an onion
  address or Nostr, have no way to carry a refund (the wait is only for a tap).
- More states in the money path: refused and returned, refused and at risk,
  taken back, taken by them. `tests/counter-refusal.js`, `tests/crossings.js`
  and `tests/change-leg.js` carry the fault cases, and `tools/live/` the
  two-phone suites.

The cards (HIGH RISK, ONLY PART CAME BACK) are drawn in
`build/app/07-history-tokens-mints.js`, `11-cards.js` and
`15-paid-wake-keyboard.js`. What would close the gap for good is in §14, under
"Left open, known".

## 16. One job, one mint, one balance

Found in a session of taps across three mints with one phone offline. None of
it lost money; all of it said something about money that was not so.

**A payment to be carried home has one job, and only a paid job is walked.**
A job is written down when the terms are asked for (`carryBegin`) and the
payment is written on it when it arrives (`carryArrived`, then `carryPaid`
sets `kept`). The app could ask twice for one payment — the link dropped
mid-quote and the payer touched again — leaving two jobs, and it walked the
one whose id it held, which was the empty one; `carryGo`'s failure path then
marked that one `paid`. Three guards, any one of which is enough:

- the app keeps one asking per mint and amount (`_carryAsk`), and a repeat is
  answered by the asking already under way;
- `carryHome(id)` given a job with nothing paid to it drops it and walks the
  paid job of the same visit, on a fresh quote — or does nothing if there is
  none;
- `carryStep` forgets a `paid` job whose `kept` is not above zero, which is
  also what clears the one an older build left behind. `carryRefund` does the
  same.

**Stuck ends the job.** `carryBack` with no key to lock a refund to, with
nothing worth sending, or refused by the mint, resolves `stuck` and drops the
job. The sats are in that mint's pile and its balance either way; what is
given up is trying again on every launch, which raised the same card each
time.

**The balance is one mint's.** `balanceSats()` is the pile at the mint the
wallet is on plus what is waiting to be swapped in *at that mint*
(`unclaimedSats(mint)`); rows written before the mint was kept on them are
placed by the mint in their token. With no argument `unclaimedSats()` is
still everything waiting, which is what the claim-on-reconnect asks.

**A route that is on its way is waited for.** Every step reads the route once
and takes a branch, and the branch for no route is the worse one where a
route was two seconds off: a payer drops the lock it was asked for, a receiver
refuses plain ecash or keeps an over-payment it could have made change for, a
scanned token gets the HIGH RISK card. Foxy opens on the home screen and is
offline for the first seconds of every session, so `pay`, `sendToken`,
`receiveToken`, `reclaimToken`, `onchainPay`, `payRequest` and a payment
arriving (`_requestPaid`) wait up to six seconds while Tor is at work over a
network (`routeSoon`), and not at all with no network or a Tor that has given
up. The send confirmation is not a step with a six second wait: it holds its
button, CHECKING, for as long as the banner says SECURING YOUR CONNECTION (the
money card's shield, with its turning ring, since the banner became a shield),
and asks what it needs (the address's invoice, the fee quote) by itself the
moment the route is up; Tor giving up while it waits puts the card for no
connection over it. A scanned request that is delivered over the route, or
asks for a lock, or is for another mint, is held the same way; if the
connection does not come it gets no card, because the way without a route (a
token to show) is still there. `tests/home-first.js`.

**A mint switched to lands at once, and its mint is asked behind it.** SWITCH
MINT (`switchTo`), a till opened at another mint, a cashier joining one, and
the trip home from either connect with `lazy`: where the mint's keysets are on
file (`foxy.cashu.mint.cache`) the wallet is built from them as an offline
launch builds it, `mintUrl` moves, and the balance and history are the pile's
and the list's, at once; the real connect runs in the background and its
sweeps run when it lands (`onMintConnected`). Until then `need` refuses in the
words for it (`foxyConnecting`), `routeSoon` waits for that mint as it waits
for Tor, ecash locked to this phone is checked by the keys on file and kept to
swap in later, and plain ecash or a till's payment is refused before anything
is written. A mint that does not answer leaves the phone on it in that state,
refusing the same way, until a connect for real lands. With no keysets on file
SWITCH MINT lands with no wallet, making nothing, and a mint that does not
answer puts back the one it was on. A balance drawn from the pile before the
mint answers can include pieces spent elsewhere since the last connect there;
the payment that picks them, or the reconcile, finds them and takes them out
(`onSpentElsewhere`). `tests/switch-instant.js`.

**HISTORY is one mint's, and can show another's without moving.** The screen is
titled with the name of the mint whose history it shows, as the mint list names
it, with a chevron after it. It opens at the connected mint every time it is
opened. The chevron opens the mint list (WHICH MINT'S HISTORY?), the mint shown
ticked; a tap shows that mint's rows (`histOther`, read from the same log by
`loadHistory`), its tabs where it issues both units, and its books, and nothing
else changes: `mintUrl`, the balance, home's ring and the arrivals are still
the connected mint's. Another mint's books are added up as the connected one's
are (`histAudit(src)`, `histAuditUsd(src)`), from that mint's balance
(`balanceOf(unit, mint)`) and with what is held back, melting, recovering and
spent in top-up fees read at that mint (`heldSats`, `heldIn`, `meltingIn`,
`recoveringSats`, `recoveringIn` and `topUpFeeSats` take an optional mint; none
named is the connected mint, as before). Where the books sit follows what they
say: when they add up (ADDS UP, or LAST 500 PAYMENTS when they cannot be checked
to the start) they come after the last row, quiet; when they do not add up, or
change waits to be collected or handed over, they come above the first row in
red with the figure and the button to act. A card's own HISTORY is the card's
list and is unchanged. `tests/history-mint.js`.

**Adding a mint asks the lock.** A mint new to this phone is added only past
the lock it has (`mintGate`, `09-melt-paste-switch.js`): Face ID where FACE ID
LOCK is on, else the PIN pad where SET PIN is on, the same ask POINT OF SALE
makes (`lockAsk`, `26m-till.js`). With no lock nothing is asked. A mint on
this phone is never asked about, so switching between its mints stays free:
one of the shipped mints, or one the person chose (`mintOnPhone`). The wallet
keeps the chosen ones (`foxy.cashu.mints.chosen`, `mintsChosen`): the phone's
own mint, every mint a connect saved it on, and every mint passed through the
gate. It was seeded once, from the list and the saved mint a phone had before
it, so no mint already there started to ask: a mint a phone only visited
before this record existed stays free, the price of no tile starting to ask.
The same holds if the record is ever lost while the list is kept: it is seeded
again from the list, and every mint on it, visited ones too, counts as chosen.
A visit made for one payment (a crossing, PAY FROM, MOVE TO YOUR MINT, whose
claim at the token's mint is a visit, a card at another mint) still puts the
mint on the list, so the money left there shows, and does not choose it. So
does any claim at a mint not chosen (a take-back or RECLAIM of a token sent
there, change, a card's row): the wallet takes the money there without saving
the phone on it (`receiveToken`, `reclaimToken`). The flow then returns the
session to the saved mint (an open till's mint while one runs, `homeMint`): a
RECLAIM or take-back when it ends, as do TRANSFER's back arrow off its
confirmation or keypad, a TRANSFER that fails, and a move that fails
(`homeAgain`, `connectBack`, `crossComeHome`). Money moved home (MOVE TO YOUR
MINT, its change) goes to the saved mint, not the live one (`sweepQuote`), and
a move landing at a mint not chosen is a visit (`moveRun`); TRANSFER chooses
the mint it lands at when it is pressed, past the gate at TRANSFER TO. A
visited mint's tile asks the lock before it switches (`mintTileTap`), and
passed, the mint is chosen. Going back to a mint after a step that left it (a
crossing, a transfer dropped, a move that failed, the connect for real behind
the home screen) saves the phone there only where that mint was chosen
(`connectBack`); a MOVE TO YOUR MINT whose move fails after the claim goes
home, the sats safe at the token's mint. A mint dropped from the list
(`forgetMintFromList`) is no longer chosen. The entries: ADD A MINT's tile
(asked before the address sheet opens, since nothing is typed yet), its scan
button (after the scan and a busy phone's refusal, before the connect), a tile
of a mint only visited, TRANSFER TO a mint only visited (asked before the
keypad; the quote and the run connect as visits, and the transfer landing is
what chooses it, so one dropped leaves it unchosen), KEEP IT THERE for a token
from a new mint and for an Ecash ID payment at another mint, USE on a request
that names a mint new to this phone or only visited, a restore that keeps a
mint only visited (the scan looks at every mint on the list; asked once, for
them all), and a cashier code at a mint new to this phone. The ask is made
once; the connect, claim or join that follows asks nothing more. Given up,
nothing is added and the screen stays. A link names no mint (`applyDeepLink`
takes home, send, receive, token, split and nfc; the card's address names
none), and a bare mint address scanned or pasted at home is not read as
anything, so neither adds one. `tests/mint-gate.js`.

**Removing a mint from the list moves its money first** (`26s-mint-remove.js`,
the keeper's words of 2026-11-07). SWITCH MINT's pencil (top right) puts a bin
on each tile; a tile then switches nothing, and leaving the screen leaves edit
mode. A bin on a mint holding nothing asks one line (REMOVE <MINT>?). A bin on
a mint holding sats, dollars or both opens TRANSFER's own "to" step (TO WHICH
MINT?, the other mints and ADD A MINT, past the gate as ever; a mint added
there is the destination, not a switch: `mrAddTo`), and the mint
picked goes straight to TRANSFER's confirmation for all of it: in sats the
whole pile is quoted and the quote's own `foxyFits` gives what the fee leaves
room for; in dollars, the sats the pile comes to at the price, stepped down in
proportion until the quote fits (`mrPickTo`, `mrQuoteShort`). A mint holding
both moves its sats and then its dollars, one confirmation each (`mrMoved`,
`mrNextLeg`); dollars are first sized at the phone's price and quoted again at
the mint's own rate from that quote (`mrQuoted`), so the pile, not the
difference between two prices, is what moves; dollars to a mint without
dollars land as bitcoin with TRANSFER's note. What a melt's unused reserve
hands back as change is moved again while a quote says it fits, three moves
of each balance at most, each with its confirmation ("₿ 998 came back as
change"). The mint comes off the list only after the last move lands; a move
that fails or is cancelled removes nothing, and its error is TRANSFER's (TRY
AGAIN, CANCEL), never a way to remove the mint. The phone stays on the mint it was
on (`connectBack`), unless that was the one removed: then it is at the mint the
money went to, saved there (`moveRun`). What a quote proves cannot be moved
(the wallet's quote answering with what fits, `foxyFits`, and nothing fitting
beside the fee; or, on a change move only, the far mint refusing a figure under
1,000 sats twice while it invoices a larger one, `foxyFloor`, the wallet's probe
in `transferQuote`, which asks the figure once more after the probe so a
moment's refusal heals into the quote; change under one mint's smallest
invoice is offered to another mint on the phone that takes it first; on the
first move a floor is TRANSFER's error; any other refusal, a mint not reached or its Lightning down,
proves nothing and is TRANSFER's error) does
not hold the mint on the list: it stays in its pile at that mint, untouched,
and the one-line REMOVE <MINT>? names it with the figure and the reason; REMOVE
asks every refusal again before the mint goes (`mrRemoveNow`, `mrDrop`, money
still moving waited for ten seconds before the phone is moved off it), so an
invoice made or a till opened meanwhile stops it, the phone saved where it was. Refused,
with the reason and nothing moved (`mintRemoveHolds`, `mrRefusal`): the only
mint on the list; an invoice there not yet paid or collected (an expired,
unpaid one holds nothing); a payment there still arriving; a card's load whose pieces are there; a payment from
there still routing; a transfer, a carry home or a swap between its balances in
flight; an on-chain address there still watched or a payout not confirmed; a
Ecash ID payment from there not collected; a till open at it, a cashier code
that names it while the code lives, or a cashier's till at it; anything else
moving money now. A token sent from there that nobody has claimed does not
hold it (the keeper's answer, 2026-11-07): it stays on its note, RECLAIM as
ever, and the confirmation, the one-line question and the notice name it with
its figure (`mintUnclaimedSent`, `mrSentLine`). Removed (`removeMint`) is off `foxy.cashu.mints`, off the
chosen record, and on `foxy.cashu.mints.hidden`, which keeps a shipped mint off
every list (`allMints`) and off the phone (`mintOnPhone`) until it is chosen
again through the gate (ADD A MINT, asked as for any mint) or money lands in
its pile (a take-back or a receive there, `addProofs`), which brings it back
onto the list as a mint visited is (`foxy.cashu.mints.returned`): shown with
its pile as it was, and the phone's own, a shipped one too, only once chosen
through the gate. A visit alone (a quote, a payment, a carry) leaves it hidden,
and PAY FROM and the line of other balances leave its pile out (`pfPiles`,
`otherUnitsLine`). A mint added at TO WHICH MINT? for a removal that is then
dropped is let go again (`mrUndoAdd`, the wallet's `unchooseMint`); one that was
already listed or chosen (its address typed again) is left as it was. Back from
the removal's confirmation is TO WHICH MINT? again, its tiles destinations;
after a move has landed, back ends the removal as CANCEL does. The history rows at it stay, and HISTORY's mint list still offers a
removed mint, greyed, REMOVED under its name, with what is left there, so its
books stay in sight. A restore from words puts every removed mint back on the
list (`unhideAllMints`) so the scan looks at it. `tests/mint-remove.js`.

**One payment, one entry, whichever door it came by.** A token this phone
already holds, or has already swapped in, is turned away at a scan and over
the tap alike (`heldAlready`, `takenBefore`, `txSeen`); a request already paid
by one is closed to other ecash by the lock being marked taken. Over the tap
the answer for the very same pieces is 409, since "not taken" would be false.
`tests/two-doors.js`, `tests/scan-twice.js`.

**Change on its way back is not in it.** A receiver handed a larger piece than
it asked for writes its entry at what stays, and sets the difference aside in
the same breath (`holdChange`), so `balanceSats()` says what stays too. Before
this the balance was the payment plus its change for the two to six seconds
the change's swap took, and the books were out by the change for as long.
The hold is in memory only: a page that dies in those seconds comes back
holding the lot, which is true, and the change's own record puts it right.
It is let go as the change's pieces leave the pile (`sendToken`,
`purpose: 'change'`), or when no change is made after all and this phone
keeps the lot (`changeBack`). `tests/change-leg.js` 6b.

**An invoice belongs to the mint that made it.** `watch()` notes that mint
(`madeAt`, from the quote's record) and asks nothing while the wallet is on
another; `_claimOnce` refuses a claim from another mint without asking and
without spending a counter (`foxyElsewhere`), and `noteClaimTrouble` does not
file that as trouble.

Proof: `tests/crossings.js` 5 and 8, `tests/cross-mint-online-only.js`.

## 17. A swap whose request goes silent — `swapGuard`

Every swap that moves value is run inside `swapGuard` (`04-lost-answers.js`):
a token received, whether by a scan, a payment request's delivery or a card's
signed pieces (`receiveToken`, `reclaimToken`, `importProofs`), the split a
send or a payment makes (`sendToken`, `pay`, `onchainPay`), the small change a
top-up makes (`tidyChange`) and the swap that makes ecash another phone has
refused safe again (`_settleAtRiskOnce`). A request can leave on a Tor circuit
that never answers, and the transport gives up on it only after a minute. The
recovery that followed asked the mint on the same circuit, which was as silent.
A card payment at a till showed it: the card had signed in under a second, and
the till waited a minute and more for the mint's word, with the screen behind
the card's sheet telling the person to remove a card that was long gone.

**The rule: a swap is never sent a second time for being silent.** What is
shortened is how soon the wallet learns what became of it, and by which road.

1. From the moment the request leaves (the wallet view tells the guard which
   proofs it carries), twelve seconds of nothing (`FoxyWallet._swapSilentMs`)
   start the looking. The mint is asked the state of those proofs (NUT-07:
   it reads and changes nothing) on a circuit made for the asking, and again
   every five seconds (`_swapLookMs`) on another, a dozen times at most, for
   as long as the request is out.
2. **Unspent or pending:** the request may still be on its way. It is left
   out, and nothing is done.
3. **Spent:** the swap reached the mint and only its answer is lost. The
   outputs it reserved are asked for (NUT-09) on the circuit that answered,
   exactly as the recovery above asks for them (`restoreSwap`, and for a locked
   send `restoreLocked` and the change's range), and the swap is finished from
   what comes back the way a lost answer is finished: a token received resolves
   with the proofs it would have made, a send or split puts the outputs in the
   pile and takes its spent inputs out and fails with nothing sent, a locked
   send is carried on with the payment found. Spent is only the cue to look:
   inputs spent by someone else (the sender of a token took it back first) find
   no outputs of this swap's, and nothing is finished.
4. **The transport gives up:** the recovery of §2 to §4 runs as before, on a
   circuit of its own (never the one that went silent). A swap whose request
   never reached the mint finishes nothing early, and is as it was after the
   transport's minute.

**Finished once, whichever comes first.** The swap leaves its first state
once: the request answers, the transport gives up on it, or a look finds it.
Only that one acts. A look that is under way when the request answers or is
given up on finishes nothing. And once a look has found the swap, the request
that is still out changes nothing, whatever it does and whenever: it is no
longer listened to, its watches on the wallet are let go (so counters another
operation reserves are never written to this record), what it would write to
the record is not written (a late refusal cannot bring back a record the finish
dropped), a retry on used counters is not sent, and a card's own change, which
the swap's answer would write as an owed row, is not written by a late answer
(the payment's entry has it from the mint instead: `cardChangeOwe`).

**What is written, and when, is as it was.** The record of the swap's outputs
is written as they are reserved, before the request leaves (§4), and a locked
send's written-down outputs the same (`mustSave`). A look reads and writes
nothing. The finish writes what the lost-answer recovery writes, in the order
it writes it: the pile (or the guard's caller does), then the inputs' removal,
then the record dropped last, so the statement of every path above stays true: a
kill at any moment leaves the record, and `recoverSwaps` on the next launch finds
the outputs unspent and held nowhere, adds them once, and drops the record. A
kill after the finish leaves no record and the proofs in the pile, and nothing
is recovered a second time. Between the finish deciding and the pile being
written there is no `await` that a kill could land in, and a pile that cannot be
written throws with the record still in place (§4).

**Which swaps get it.** Every swap run inside `swapGuard` in the app, a token
in another unit included (its wallet is put on the job's circuit,
`receiveToken`). The one exception is a wallet whose requests do not go to the
phone (a browser, a test with a stand-in), which has no circuits to look by and
no view to tell the guard what the request carries; it is as it was, and the
transport's own timeout is its only clock.

**What a look shows the mint** is in `MINT-PRIVACY.md` (N1c): the swap's inputs'
fingerprints from other exits than the swap's.

**A mint too busy to take its lock.** A Nutshell mint under load refuses a swap
with a 400 whose detail begins "failed to acquire database lock", and one on
SQLite with "(sqlite3.OperationalError) database is locked". Nothing was done,
so the request layer (`nativeRequest`, `lockBusy`) sends the identical swap
again on the same circuit after a random 0.7 to 1.5 s, at most twice, and says
so in the log ("mint busy (lock), asked again"). The outputs are the same, so a
retry cannot be counted twice. Any other refusal, and a third of these, is
final as before. It is one place, so it covers every swap: a receive, a send's
split, a card's swap and a dollar swap. `tests/mint-busy.js` D.

`tests/run.js` ("a swap whose answer is lost while the mint made it is finished
from another circuit…", "a swap whose request never reached the mint…", "a
swap whose answer comes inside the wait…", "a token send whose answer is
lost…", "a swap found at the mint is finished once however the page is
killed…"), `tests/locked-send-lost.js` and `tests/flashcard-sigall.js` 25h.

**Which failures are a lost answer** (`answerLost`, which decides whether a
swap's inputs are held, `holdInputs`). A refusal (`mintRefused`: a 4xx, a
coded mint error, outputs signed before, bad signatures) is not, and nor is a
request that never left (`neverSent`). A 5xx is (500, 502, 503, 504: a mint or
a proxy failing after the request may have reached the mint), and so is a
failure named as one on the wire: a connection lost, reset or closed, a socket
cut, a timeout, a request cancelled, a Tor stream or circuit failing, "could
not be asked over Tor". These used to be read from a word list in which a
502's "The mint answered 502." matched nothing, so its pieces stayed in the
pile, spendable, until a sweep; and the bare word "tor" matched any message
naming storage, history or a restore.

## 18. Two balances at one mint — sat and usd

A mint can issue ecash in more than one unit. Forge issues sat and usd keysets,
and a usd piece is worth one cent. Foxy holds both at such a mint as two
balances (`docs/STORAGE.md`, `foxy.cashu.proofs.<mint>@usd`), and the rule all
of this keeps is one sentence: **the unit lives in the key of the pile and in
every record, and a figure is never added across units.** Amounts are integers
in their own unit everywhere: sats, or cents. `unit` is optional on every call
and defaults to `'sat'`, so every path above is as it was.

**Which units.** `mintUnits` reads the active keysets the wallet already holds
(cashu-ts keeps every unit's in its key chain), or the copy kept for a launch
with no route (`foxy.cashu.mint.cache`). `twoUnits` gates everything a screen
offers in dollars. The wallet object for a unit (`walletIn`, 08c-units.js) is
the connected one for sats and a `unitWallet` for usd: built once per connected
wallet from what it already fetched, kept without a circuit, and put on the
circuit of each job (`needNow`, `sameCircuit`) — one job, one circuit, as for
sats.

**Hard rule 1: a piece goes only into its own unit's pile.** `setProofs` asks
`unitGuard` before it writes: a piece whose keyset the mint lists in another
unit is refused, and so, in a pile that is not sats, is a keyset the mint does
not list. It throws "Foxy kept USD ecash out of the sat balance; nothing was
lost." with `wrongUnit`, before `mustSave`, so the record that would bring the
pieces back (a held melt, a swap, an invoice's outputs, the quarantine) stays
where it is, as for a full store. Only pieces new to the pile are looked at,
and where nothing at all is known about the mint's keysets (no wallet for it,
no kept copy) nothing is refused: there is nothing to judge by, and refusing
would strand a restore. A keyset nobody knows still goes into the sat pile, as
it always did. `releaseHeld` now writes the pile before it drops the held
record, so a refusal there keeps the record too.

**Hard rule 2: one token encoder.** `encodeToken(mint, proofs, unit, extra)` is
the only caller of `getEncodedToken` (`tests/two-balances.js` reads the
sources to hold it). It refuses no pieces ("No ecash to put in a token.") and
pieces that are not all of the unit it names ("Those pieces are not all USD
ecash, so no token was made."). The card paths pass `'sat'`.

**Hard rule 3: every record carries its unit**, read as `'sat'` when absent:
an invoice (`keepQuote`), a held melt (`holdMelt`), a held swap's inputs, the
outgoing token, its note, a request's unclaimed payment and an open request
(both `'sat'`: requests are in sats), a bill (`'sat'`), and a swap between
units. Every reader passes the record's unit on: the claim (`_claimOnce`), the
watch, `sweepQuotes`, `recoverIssued`, `_sweepMeltsOnce`, `reclaimToken`,
`dropSpentInputs`. A usd invoice is asked about, claimed and restored by the
usd wallet: cashu-ts reads a quote's amount in its wallet's unit, and a sat
wallet asked about a usd quote refuses the answer.

**Hard rule 4: the books, per unit.** A sat row is as it always was. A usd row
is `{ unit: 'usd', amount, feeAmount, sats: 0, feeSats: 0 }`, so every reader
that sums `sats` counts none of it. The books every suite ends with
(`tests/harness.js books`) are kept per mint and unit (`<mint>@usd`), from
`amount`/`feeAmount` for a usd row and from that unit's pile.

**Receive.** `invoice(amount, memo, { unit: 'usd' })` asks the usd wallet for a
mint quote in cents (NUT-04 in usd), writes the record with its unit in the
same step (`makeQuote` = `askQuote` + `keepQuote`), and answers `unit`,
`amount`, `sats` (0 for usd) and `expiresAt`: a usd quote at Forge lives sixty
seconds, and the screen counts it down and asks again. The watch is told the
unit (`onPaid({ hash, unit, amount, sats })`) and asks every two seconds for a
usd quote's first seventy: Forge has no socket for mint quotes. **The mint's
node is learned only from a sat invoice** (`createQuote`, `learnMintNode`): a
dollar invoice at Forge is made by Flash's node, and taken for the mint's own
it would have the offline path pay a dollar invoice with sat ecash.

**Pay a Lightning invoice from dollars.** `quoteFee(bolt11, { unit: 'usd' })`
is a usd melt quote: the invoice in cents, the reserve in cents, and the
mint's price read off it (`rate`, `mintRate`, in memory only and never used to
move money). `quoteFeeBoth` asks both units at once (melt quotes commit to
nothing), and tells the confirmation each one as it lands. The confirmation
waits on the balance that pays, not on both: its button turns from CHECKING
to PAY as soon as that balance's quote is in and covers the payment, and the
other's fills in behind it for the WALLET picker without taking the button
away. Only when the balance that pays cannot cover the payment is the
other's waited for; the payment then switches to the other if that one
covers it ("Bitcoin was chosen for you"). A balance the mint gives no quote
for is not switched away from, as before both were waited on: its fee reads
UNKNOWN, PAY asks its own quote, and WALLET offers the other; a quote that
did not come (a circuit silent for twenty seconds) says nothing of what the
balance holds. A quote of the other balance still on its way at PAY is
dropped: it is not paid with, shown, or kept for the next payment, and it is
not asked again on fresh circuits beside the payment (`quoteFeeBoth`'s
`stop`). A send that does not go brings the person back to the
confirmation, and there that balance's quote, it alone, is asked again; the
one paid with is kept for TRY AGAIN. Until it is in, that balance picked by
hand reads CHECKING, never PAY with no figure (03-send.js `feeQuoteIn`,
`feeWaits`, `feeQuotesLeft`, `feeQuotesAgain`).
`payNeed(amount, reserve, { unit })` is `meltNeed` against the usd
pile, said in dollars ("needs $ 10.02 and you hold $ 2.00"). `pay(bolt11,
stage, { unit: 'usd', quote })` is `pay` with the usd wallet and pile: the split
is recorded with its unit, the hold carries it, the change comes back to the
usd pile, and the row is in cents. A quote is reused only in the unit it was
asked in. An invoice that names no amount is refused from dollars. A melt cut
off is settled by `sweepMelts` in its own unit; a usd split fee on a payment
that did not go is a usd row of its own (`meltBackFee`), since the store of
fees no row carries is sats.

**Tokens.** `sendToken(amount, { unit: 'usd' })` at a mint with a usd keyset
(`_sendUnitToken`): exact pieces as they are, otherwise a swap with its record
on disk, and no change pool. Locked to a request's key with a route; offline,
from dollar pieces on hand or dollar rows this phone was paid locked (below).
`reclaimToken` takes a usd token back into the usd pile. `exportProofs` and
`importProofs` stay sats; dollars come back with the recovery words. A usd
payment request (NUT-18, `unit: 'usd'`, the amount in cents) is paid from the
dollar balance at the mint that issues it; see "Dollars by tap" below.

**Swap between the two (`swapQuote`, `swapRun`).** No mint swaps one unit for
another in one request, so a swap is two Lightning legs at the same mint: a
mint quote in the unit wanted, paid by a melt from the unit given. At Forge
those are two different nodes, so it pays Lightning fees and needs both
backends up.

- `swapQuote(from, to, amount, { get | worth | all })`. **What the person
  types is what arrives, and the mint's fee goes on top.** With `get`,
  `amount` is in TO and is the invoice itself: one pair (two requests), and
  exactly that arrives. With `worth`, `amount` is in FROM and is what the mint
  prices what arrives at before its fee (dollars typed for bitcoin: "$ 1.00 of
  bitcoin" is the invoice whose melt amount is exactly 100 cents): sized from
  the pairs this mint answered this way, three passes at most, exact where the
  units allow (a cent of bitcoin is a dozen sats, so dollars land on the cent;
  sats typed for dollars land within a cent's worth under). Either way `total`
  (melt amount + reserve) and `inputFee` are on top, and `spend` = `total` +
  `inputFee` is all that can leave. `inputFee` is the fee on the very pieces
  the payment will spend (`swapPlan`, 08c-units.js): the pieces as they are
  where they fit, else the pieces the cut takes, the fee the cut's pieces carry
  as cashu-ts makes it, and what the melt charges on them. cashu-ts picks pieces
  by chance, so the plan goes with the quote (`_plan`) and `pay` spends those
  very pieces (`opts.plan`, 16-sending.js) while every one is still in the pile;
  so what leaves is SPENDING less the reserve's unused part, to the unit.
  `meltNeed`, with its cushion of four more pieces, still decides the refusal.
  A balance that cannot cover it is refused before anything moves with
  `short`, `need`, `have` and `fits` (the most that would fit, in the unit
  `amount` is in, stepped down until every total a quote for it could land on
  is one `meltNeed` takes): "Not enough dollars: with the mint’s fee this swap
  needs $ 1.02, and you hold $ 1.00. You can swap up to $ 0.98." `swapGuess` is
  a rough form of the same sum from the last pair, in memory only, for the
  keypad before a quote is in. A card's swap (`coming`) counts the fee on the
  pieces the card's money comes in as, takes `spend` off the card, and a rate
  that lapsed before the tap is asked again as typed (`mode` on `asked`). With neither (all
  of a balance, PAY FROM's crossing, the swap of dollars paid to a bitcoin
  wallet) `amount` is what leaves, the fee inside it, sized in two passes (four
  requests): an invoice in TO at the rate last seen, a melt quote of it in
  FROM, then once more sized from that answer so what leaves (`total` = melt
  amount + reserve) is no more than asked. The rate is the quote's, never the
  phone's price. It answers the rate the person gets
  (`rate.usdPerBtc`, by the mint), the market price if one is known, and
  `spreadWarn` past 2 % against the person; the rate is held until the soonest
  of the two quotes' expiries and a minute (`expiresAt`).
- `swapRun(quote)` refuses with under fifteen seconds left (`expired`), a quote
  already run, or no route. Then, in this order: the swap's record
  (`foxy.cashu.unitswap`), the invoice's record in TO (`unit`, `swap`), the
  payment from FROM (`pay` with `swap`, so its hold and its row carry the
  swap), and the claim of the invoice. A melt answered PAID for the swap's
  own invoice at the same mint has paid it already (the mint settles a
  payment between two of its own quotes inside the melt), so the claim is
  made at once; only a refusal that says the quote is not paid yet (NUT-04's
  20001 or 20005, `quoteNotPaidYet`) has it asked about every two seconds for
  half a minute, and anything else is left to the sweep. The claim's counter
  ranges are on the invoice's record before it goes, so a lost answer reads
  ISSUED at the sweep and `recoverIssued` restores them. The half minute of
  asking starts once the refusal has come. Each leg's row is `kind: 'swap'`
  with the swap's id and the mint's rate, one in each unit's history.
- Killed or unanswered anywhere, a swap is a held melt in FROM and an invoice
  record in TO, and the sweeps that finish those finish it: `sweepMelts` logs
  the payment (or gives the pieces back, and the swap is dropped), and
  `sweepQuotes` claims the invoice. There is no new recovery path. Meanwhile
  `unitSwapsPending` names it and `heldIn('usd')` counts a usd payment's
  pieces still with the mint.
- The screens (`build/app/26i-swap.js`) show the quote before anything
  moves and run that same object on SWAP. The amount is typed in dollars to
  start, or in sats after the ⇅, and is never converted on the phone
  (`swapTyped`): typed in the unit that arrives it is asked as `get`, typed in
  the unit that leaves as `worth` (`swapMode`). The ⇅ and the line under the
  figure turn at the mint's last rate, or the market's when the mint has given
  none (`swapPx`), as a guide only; there is no ⇅ without a market price.
  When the figure and the fee are more than the balance the keypad says NOT
  ENOUGH and holds NEXT back (`swapShort`); it says UP TO, with what would fit,
  only in the mint's own figure, once a quote for those keys came back short
  (asked ahead, or at NEXT, where the confirmation shows the refusal with
  CHANGE AMOUNT). By `swapGuess` alone it names no figure, since the guess reads
  the fee low. A quote asked ahead for those keys that the balance covers wins
  over the guess. ALL OF IT is the balance that leaves, as before. The
  confirmation is RECEIVING (the figure typed), FEE (what leaves less what
  arrives, at the quote's rate), SPENDING (`spend`, the two together) and the
  mint's RATE; bitcoin is shown as its dollar worth at that rate with the
  exact sats under it. What the reserve does not use comes back as the melt's
  change, and SWAPPED says what left and the fee taken. It counts down to
  fifteen seconds before the quote's expiry (the point `swapRun` refuses), asks
  again when it gets there (three times at most with nobody tapping), and
  reads CONFIRM NEW RATE once a new rate is up; a tap within 1.5 s of the
  change is ignored. A `'pending'` result is the card SWAP STILL GOING
  THROUGH, and home's held pill names `unitSwapsPending`'s FROM amounts until
  the sweeps finish it. A running swap is `moneyBusy`, so no mint switch
  starts under it.

**What the first review added.**
- A swap pays the melt quote whose price it showed, or nothing. `pay` with
  `swap` reuses the shown quote down to ten seconds before its expiry
  (`swapRun` has already refused under fifteen), and otherwise refuses with
  `expired` before anything moves. Asked again, the mint would name a new
  price for the same invoice. At Forge the melt of a sixty-second usd invoice
  lives about as long as the invoice.
- A payment from dollars never takes more than the confirmation showed. When
  the shown usd quote has gone stale and the new one costs more, `pay` refuses
  before anything moves (`definite`, `repriced`), saying the new figure in
  dollars. Sats are as they were, since the invoice fixes their amount.
- An invoice record is dropped as lapsed only five minutes past its expiry,
  and never while the swap it is the second leg of still has its payment held.
  A payment on its way as a sixty-second invoice ran out is still settled by
  the mint, and a record dropped first was money the mint would release to
  nobody.
- `unitSwapsPending` drops a swap with nothing at the mint: one cut off before
  its payment was held (the hold is written before the melt is sent, so its
  payment never left), or one whose two legs have landed. Before, home's held
  pill said "pending with the mint" for it for good.
- A token that says sat but holds pieces of another unit's keyset is refused,
  and so is the mirror. A payment posted to a request is refused the same way,
  by its keysets, whatever its `unit` says. (Offline dollar tokens were
  refused outright at first; the kept store is now per unit, see below.)
- `tokensNotClaimed` rows carry `unit` and `amount`, so a dollar token nobody
  has claimed is named in cents before history forgets it.

**Dollars by tap, and kept offline.** Two Foxys at one mint with dollar
balances pay each other in dollar ecash, by tap or by a scanned request, with
no bitcoin price anywhere. The rules are the sat rules (§11, §12, TAP-SPEC.md
§2), in the request's unit:

- A request names its unit. A receive into the dollar balance makes a request
  in dollars (`paymentRequest(cents, { unit: 'usd' })`) and puts it on the air
  beside the dollar invoice; offline there is no invoice, so the request is the
  code on screen (NETWORK CASHU, no minute counted down) and TAP is armed as on
  any receive. The next receive starts in the unit last paid in.
- The payer pays in the request's unit or not at all. Offline, a request in
  dollars is paid from dollar pieces on hand, or dollars this phone was paid
  locked and has not swapped yet (`forwardLocked`), or covered with the change
  coming back locked to the payer; with no dollars, or too few, it is refused
  before anything moves: NEEDS THE MINT, "This request is in dollars. You hold
  no dollars here, and paying it from bitcoin needs the mint." (and the mirror
  for a request in sats at a mint with two balances). The other phone is told
  in words with no figures. Online, a payer short in the request's unit pays
  the receiver's invoice from the other balance, through CONFIRM PAYMENT with
  the mint's rate; with the receiver offline there is no invoice, and it is
  refused ("…needs both of you online").
- One of the two phones must be online, as for sats. Both offline over a tap
  is refused in the same words; a scanned dollar token is the same HIGH RISK
  card, in dollars ("Amount $ 2.00", no sats and no price under it).
- What an offline receiver keeps is counted in its unit: `balanceOf('usd')`
  is the usd pile plus dollars kept (`keptIn('usd')`) less dollar change on its
  way out. A kept dollar row never adds to sats, and the sweep (`claimUnclaimed`)
  swaps it into the usd pile when the mint is back. YOUR MONEY IS SAFE names
  dollars and sats separately.
- Every card and screen says the payment's own unit: the offer (SENDING
  $ 2.00, FROM DOLLARS, NOT ENOUGH on the wallet's sentence), SENT and PAID
  (FROM DOLLARS, ADDED TO DOLLARS), the over-pay card, the change owed, the
  refusal cards ("Your $ 2.00 came back, locked to this phone"), and RECEIVER
  NEEDS TO SCAN.

The simulators' stand-in tap link and pretend airplane mode (tools/sim)
carry the request as the page wrote it, so nothing in them names a unit.

**A request short in its unit, paid from the other balance (2026-11-04).**
Online, at the mint this phone is on, where it issues both: a request (scanned,
pasted or tapped) that the request's own balance there cannot cover with its
fee (`sendShortfall`), while the other balance covers what is missing on its
face, gets a PAY FROM row for that other balance (26l-pay-from.js
`pfSwapSource`): "From your dollars at FORGE, fee about $ 0.02" (or "From your
sats at …" the other way), beside any crossing from another mint, cheapest
first. It is quoted by the SWAP screen's own quote (`swapQuote`: an invoice in
the request's unit and the melt from the other), sized for what is missing
and a little over (2 sats or 1 %, or a cent), asked once more and larger when
the first brings too little, and NOT ENOUGH when that is more than the balance
holds. Its fee is the SWAP screen's FEE: what leaves less what arrives, at the
quote's rate. Chosen, PAY on the offer runs `swapRun` (the quote shown while it
holds 20 s more, else a fresh one) under the fox (section 7), and the request
is paid from what it brought with nothing more asked (`pfSwapThenPay`,
`makeTokenForRequest` `go.swapped`): one confirmation, one PAID. A swap the mint
has not finished is SWAP STILL GOING THROUGH and nothing is paid; one it did
not make says so and the offer stays. The swap's two rows are the SWAP
screen's. Lightning invoices need none of this: a melt is quoted from either
balance at the mint already (CURRENCY, WALLET, PAY FROM).

Out of scope for now, and refused where a unit cannot go: cards (sats), on
chain (sats; Forge has none), split bills and transfers between mints (sats),
dollar ecash at a mint this phone is not on.

## 19. The till: tips passed on, and the list of cashier codes

The till (point of sale) is `build/wallet/08d-till.js` and `build/app/26m-till.js`:
a keeper's phone takes payments into its own wallet, and a cashier's phone,
which scanned one of the keeper's CASHIER CODES, takes payments locked to the
keeper and sends them to it over Nostr. Tips are `08f-till-tips.js` and
`26p-till-tips.js`.

**The question.** As the till opens, after the lock, the mints, the default
mint and the default currency, ACCEPT TIPS? YES / NO. YES asks TIPS GO TO:
MYSELF, ONE PERSON (an Ecash ID contact, or one pasted or scanned, which has to
be named and is kept as a contact first) or GROUP (up to eight Ecash IDs, each
with a whole percentage, the percentages adding up to 100; the one added last
takes what is left). The answer is kept with the till (`foxy.till.tips`, let go
when the till closes) as

    { on, to: 'self' | 'one' | 'group', ids: [{ id, nostr, name, pct }] }

`id` and `nostr` are the ID's two keys as its contact keeps them, so a contact
removed later is still paid.

**One payment.** Where the till offers tips, its receive screen shows one
outlined ADD A TIP under the amount; tapped, it gives way to $1, $2, $5 and
OTHER (`tillTipOpen`). A tip chosen keeps them open, and the next sale (the
till's SET AMOUNT, or PAID) starts folded again. The request and invoice are live at the amount
typed; a tip makes them again for the total, the same tip again takes it off,
and OTHER asks the tip on SET AMOUNT. The payer pays one payment, the total.
The screen remembers what part of it is tip as a fraction in the keypad's own
unit (`tillTip`: `num / den`), so the tip part of whatever lands is
`floor(paid × num / den)`, in the unit it landed in.

**Passed on** (`tipForward`), once the payment is in:

- MYSELF: nothing moves. The sale's row says `tip $X` (`tillTip`).
- ONE PERSON: one Ecash ID payment of the whole tip (`cashuIdPay`, see
  `ECASH-ID.md`), its row "Tip to <name>".
- GROUP: each share is `floor(tip × pct / 100)`, whole sats or cents, and what
  rounding leaves goes to the first share, so the shares add up to the tip. A
  share under 10 sats or 1 cent is not sent: it waits for that ID, at that mint
  and in that unit (`foxy.till.tips.carry`), and rides with the next tip to it.
  The rest are one payment each, each a "Tip to <name>" row.

Each payment to an Ecash ID is a job (`foxy.till.tips.jobs`), made from the
keeper's balance at the mint the sale landed at, one at a time, 5 to 60 seconds
after the sale at random, so the tips do not go out in one burst with it. No route, or the
phone at another mint, and it waits, counting no try. A failure is tried again a
minute later, and at once when the route comes back; ten failures, or a week
waiting, and it gives up: the money stays in the keeper's balance and the sale's
row says so ("not sent to <name>, kept"). A sale is passed on once
(`foxy.till.tips.sales`, by its row). Where the app is killed between the
payment landing and PAID, the keeper's own till passes nothing on and the tip
stays in its balance.

**A cashier's tips.** Each code is asked the same two questions as it is made,
the till's answer first. The code itself carries only `tips: true` (or nothing):
who the tips go to stays on the keeper's own row of the code, so nobody's Foxy
ID is in a QR code at a counter. A cashier's till shows the tip buttons only on
a code that says so; its request or invoice names the tip part (`tillTip`, kept
on the open request or the quote's record, never more than the payment), its
outbox row and its delivery to the keeper carry it (`tip`), and the keeper,
having taken the payment, passes the tip on by its own row of the code. A
delivery claiming a larger tip than it brought passes on no more than came in;
a code without tips passes on nothing whatever its delivery says.

**The sale and the tip, itemized.** The delivery carries `tip` and `base` (the
sale itself, the payment less the tip), and the keeper passes the tip on as it
says, up to a limit: never more than the sale itself, or $5.00 (5,000 sats) where
that is more (`TIP_CAP_FLOOR`); the rest of a larger tip stays with the keeper.
A code the keeper has ended (END THIS CODE) passes no tip on at all: what still
comes by it is taken, and its tip stays with the keeper. What keeps it honest is
the keeper's receipt: the sale's one history row (its amount the whole payment)
says the two as two figures, `sale ₿ 5,014 · tip ₿ 5,000` (`tillTipRowText`), and
each payment that passed a tip on is a row of its own, "Tip to <name>", so a sale
that was nearly all tip is plain at a glance. A word beyond what arrived is
refused, not cut down: a tip over what came in, or a `base` over what came in
less the tip, passes on no tip at all, and so does a sale of nothing (`base` 0,
or a tip that is the whole payment); the payment itself is still taken. The
word is held to the pieces' sum, which is what the cashier sent; what is passed
on is the tip less any part of it the keeper's own swap fee took (never more than
landed less the sale), so at a mint that charges input fees an honest tip still
goes. The itemized row detects a whole-sale tip, after the fact: the tip has
already been passed on by then, and nothing takes it back. The limit bounds it:
a cashier who says tip = payment − 1 and base = 1 sends at most $5.00 of the
sale on as a tip. And a tip is passed on only from a sale this phone took in: `tipForward` refuses
a hash that is not a received row of its own in the history (not a cashier's
`forKeeper` row, not money paid out; for any caller but the keeper's own
till only a till row taken from a cashier, and for the keeper's own till only
while that till is open), and never passes on more than that row says landed, so a sale named by nobody makes no job and moves nothing out of the
keeper's balance.

**A key for each sale.** A code carries the keeper's key `L` (a seed-derived
lock key on the row `till-<id>`), but nothing is locked to `L` itself. Each
request and each invoice a cashier makes picks a nonce `n` of its own (16 random
bytes) and is locked to

    K = L + t·G,  t = SHA-256("foxy-till-lock-v1" ‖ L (33 bytes) ‖ n)

(once more with 0xFF appended where t is 0 or not below the group order, as the
Ecash ID's drop boxes are moved). `n` is kept on the cashier's open request
(`tillNonce`) or the invoice's quote record, on its outbox row (`nonce`), and
goes in the delivery (`n`); the request the payer sees names `K` and neither `n`
nor `L`. A till takes only ecash locked to the `K` of the request it is paid at:
the same pieces at another request, on this till or another, or locked to `L`,
are refused before anything is held ("locked to another payment"). Locks are
compared by the key's x alone, as the mint compares them (NUT-11): a payer who
writes `K` with the other prefix pays `K`, and the keeper finds `K`'s key for it.
A request is open an hour, but a payer's wallet locks its pieces before it
posts them, so a refused post or a lost answer would leave pieces only `l + t`
opens and nobody else knows `n`: the till keeps every key it put in a request,
with its nonce, amount and tip (`foxy.till.issued`, for its code's life and the
week after, written before the request is shown; past five thousand, keys paid go
first, then keys whose code has ended, and an unpaid key of a live code is never
let go). A token
scanned at a till is taken where it is locked to one of that till's open
requests, or to a key it issued and has not been paid on, however long ago. One
payment pays a sale: a token worth the whole amount closes the request, marks the
key paid and carries its tip. In the sale's own unit it is worth its face. In the
other unit, on a code that takes both, at a mint the sale named and for a sale
with an amount, it is worth its sats or cents at this phone's bitcoin price when
that price is fresh (`priceTooOld`: under a day, the price the till's own offer
in the other currency is made at), rounded down to the whole cent or sat
(`tillWorth`: sats × price ÷ 1,000,000 for cents, the reverse for sats). Since
the price paid exactly in the other currency can round to a cent or a sat under,
a payment in the other unit worth up to one cent under a dollar sale, or one sat
under a sat sale, still pays it (`tillValuePays`), by scan, post and tap alike.
Never more than that, never a payment worth nothing, and never in the sale's own
unit, which is paid in full. The tip
goes in the payment's unit at the same price, rounded down. The money stays in
its own unit all the way to the keeper; the sale's note (`got`, and `gotUnit`,
`gotAmount`, `rate` for the other unit), the outbox row and the delivery
(`forUnit`, `value`, `rate`) say what it was counted as, and the keeper's row
reads "counted as $ 5.00". Payments are never added up. A token worth less than
the price, at a mint the sale did not name, or in the other unit with no fresh
price, is taken too (it is locked to the keeper, and refused it would be
nobody's), but it counts nothing, carries no tip, and the request stays open
asking its whole price: the cashier sees NOT PAID with what it was worth, and the
delivery says `notSale`, so the keeper's row reads "not a sale, give it back" and
no tip is passed on from it. A second, different token to a paid key is the payer
paying twice: it is taken whole as extra money, no tip, marked no sale the same
way, since nobody else can deliver it. A post is held to the same worth by the
request's own check (`readPayment`, and `answerIntent` before a tap): short of
the price, or with no fresh price, it is refused, and its payer can show the
token at the till instead. The keeper reads a delivery's `n`, works `K`
out from its own row's `L`, takes the delivery only where every piece is locked
to that `K`, and notes `K` (by its x) with `L` and `t` (`foxy.till.sales`, five
hundred at most) before it swaps; the note goes once the swap lands. Whatever spends that ecash, then or on a later try, asks
`lockKeyMatching` for `K`'s key, which finds `l` as any lock key's is (its row,
or the walk of the seed) and answers `l + t`, checked to give back `K`. The
spend is in the page: the phone hands over `l` for `L`'s index (`p2pkKey`) as
for any lock, and derives nothing else. `L` keeps its own parity (a compressed
key), so no negation is needed. tests/fixtures/till-key-vectors.json holds the
numbers: the page and harness.js's BigInt arithmetic are held to it by
tests/till-wallet.js, and libsecp256k1 with P2PK.swift by
FoxyTests/TillSaleKeyTests.swift. Codes are version 2 (`v: 2`); a cashier on a
build that reads version 1 alone refuses one as "from a newer Foxy", and this
build refuses a version 1 code as "from an older Foxy. Ask the keeper for a new
one." A keeper's row made before version 2 (no `v`) still takes what its
cashiers send locked to `L`, until it ends; a row of version 2 refuses a
delivery that names no sale. So the replay stays open on tills still on the old
build, working old codes, until those codes end (72 hours, then a week in which
their deliveries are still taken): each such till can still show PAID for a
copy of one payment, though the keeper takes the money once. After updating, a
keeper ends its old codes and makes new ones for its cashiers (DEVICE-TESTS
§22q).

Before this, one code was handed to every cashier who asked and everything was
locked to `L`: a payer, who makes its own locked pieces and so keeps a copy,
paid one till and then the next with the same token, the mint saying UNSPENT
until the keeper swapped hours later, and both tills said PAID.

**The list.** CASHIER CODE on the till's SET AMOUNT opens CASHIER CODES: the live
codes, each a row with its label (only the keeper's phone has it), its mints,
its currency, its tips and when it ends; ADD A CASHIER makes another beside them,
so several cashiers work at once. Every code is made for one cashier: asking for
a code always makes a new one, with its own id, lock key and Nostr key, and none
is ever handed out a second time (a row of the list shows its own QR again, for
the cashier it was made for). Eight codes in use at most (`TILL_LIVE_MAX`), and
forty kept at most (`TILL_PASSES_MAX`): those in use and those ended or run out
within the week a late payment by one may still arrive in. The phone listens on
all of them. A row shows its QR again with END THIS CODE. END takes it off the list
for good; its cashier is not told (nothing reaches a cashier but its code) and
may go on taking payments by it until it runs out, which are still the keeper's
money and still taken, so its key and its listening stay for the usual week.
Ended and run-out codes are listed under PAST with when they ran and how they
ended (`foxy.till.passes.log`, forty at most, outliving the codes' rows and
keys). Nothing on any of these screens totals what a code, a cashier or the till
took.

The suites: `tests/till-tips.js` (the wallet: the answer's checks, the split,
the jobs, the cashier's fields, a tip and sale beyond what arrived, a made-up sale refused, the
list), `tests/till-wallet.js` (the sale keys, the vectors, one payment at two
tills taken once, the old code refused) and `tests/till-ui.js` §20 (the
screens, the itemized row among them).

## 20. Saying what arrived — one RECEIVED for several

No money moves here; this is how arrivals are told, which decides what a person
is shown about money that has already landed. Every arrival (a claim on return,
an Ecash ID payment collected, a tap, a card, a request paid) goes through
`announcePayment` (`12-receive.js`); the history pass queues the ones it finds
(`_paidQueue`, oldest first) and `nextPaidScreen` (`15-paid-wake-keyboard.js`)
raises them.

- One receive is the single RECEIVED screen, as before.
- A receive arriving while another receive's RECEIVED is up joins it
  (`paidJoinable`, `paidRowOf`): the screen becomes the bulk RECEIVED, with the
  total and a row each, newest first (amount in its unit, the time as history
  says it, the mint it went into or NOW AT the mint it landed at, the payer's
  name or the note), DISMISS and SEE HISTORY. The history pass's queued receives
  join in the same turn the first is raised (`paidJoinQueued`), so a return to
  several payments is one screen. Nothing is moved or counted by it: the rows
  are copies of what each announcement said.
- Not joined: a payment out, a screen with its own words (CARD MOVED,
  RESTORED), a confirmation held for change being made, a card's deposit on its
  way to the card, and anything in the till, which shows each sale.
- Each queued receive on the screen is marked (`bulked`) and let go of the
  queue once, when the screen is dismissed (`paidDismissed`); the same payment
  said twice is one row. DISMISS goes where DONE went (home, or the screen the
  first one interrupted); SEE HISTORY does that and opens HISTORY over it.
- The list is the screen's own: it is drawn only while it holds the payment the
  screen shows (`paidHash`) and the screen has no words or button of its own. A
  RECEIVED raised by another way over it (the receive screen's own invoice) or
  a CARD MOVED is shown as itself, and the next receive joins that one.
- A payment arriving while DISMISS is on its way waits in the queue and is
  raised after home lands, still marked to be swapped where it was. A second tap
  of DISMISS is the same dismissal, and the wait is honoured for 2 s at most and
  ends even when the dismissal fails, so it never holds arrivals back. DISMISS lets go of the queue's head only when that
  head was the one said, so one a card flow is still holding is not lost. A
  queued receive the screen declines (held back, said already) is not asked
  again on every retry; it has its own turn after the screen.
- A row names the payer as its history row does (an exchange, its tag, an
  address in its details, the memo), and a payment to be swapped into the other
  unit says THEN DOLLARS or THEN BITCOIN under its amount.

## 21. A payment's QUICK CODE — `paymentWords`

No money moves here either. Every payment gets three words, a feeling, a color
and an animal, made from something both sides of it already hold
(`build/wallet/09a-payment-words.js`): SHA-256 of `foxy-words/1` and
`ln:` + the payment hash, `ecash:` + the fingerprint of the payer's pieces
(`piecesFingerprint`), or `chain:` + the transaction id. The lists and the rule
are fixed: a shop's server and the Android app make the same words, and
`tests/fixtures/quick-code-vectors.json` is what all three test against.

- **The fingerprint is floating-point JavaScript.** `piecesFingerprint` folds
  the sorted secrets with two products that can pass 2^53, so each is rounded
  to a double before `>>> 0` takes it mod 2^32. A port with an exact or
  `Math.imul` 32-bit multiply gives other fingerprints, and other words, for
  almost every set of pieces. A native port must reproduce the double
  arithmetic bit for bit; the vectors file's three `pieces` catch an integer
  port (it gives `19mgjoi0d80bns`, `1cl986a1lt0re8` and `1ft2zg30rp9tbl` where
  the right answers are `0mct8zw1c1u4g0`, `0eyob0o1050dmo` and
  `0n0ltmo1r4hiio`; `fingerprintIntegerPort` in the file).
- **An entry keeps what its code is made from, once.** A receive keeps the
  fingerprint of the pieces it took (`fp`), a token sent keeps it on the entry
  and its note (given by the caller that made the token, never read again from
  its text), and nothing writes over it: an entry finished later with fewer
  pieces (a payment taken offline, part handed on, the rest claimed) keeps the
  payer's (`amendTx`, `tag`). A receive killed with its swap at the mint keeps
  the fingerprint on the swap's record, and the entry a relaunch writes has it
  (`swapGuard`, `recoverSwaps`). A payment taken at the payer's mint and
  brought home gives its fingerprint to the row it lands as at home
  (`carryCodeHome`). No pieces, no fingerprint: '' and no code.
- **A till.** A cashier says how each sale was paid when it sends the money on
  to the keeper: the invoice's payment hash (`payHash`) for a sale paid by
  Lightning, whose pieces the cashier's mint made for the keeper and the payer
  never held, or `codeOf: 'pieces'` for the payer's own pieces sent on as they
  came. The keeper's row takes that code: the payment hash is kept as
  `saleHash`, the cashier's word, never as the row's own PAYMENT HASH. A body from an older cashier says
  neither, and the keeper's row has no code (`noCode`) rather than one nobody
  else has. Both fields are read by name and ignored by an older keeper; the
  till's duplicate and replay checks are by the pieces' secrets and are not
  touched by them.
- **This phone's own money moving** (a TRANSFER, a payment brought home, a
  crossing, PAY FROM, a card loaded at another mint) pays its own invoice: its
  entry is marked `leg`, has no code, and HISTORY names it as it always did
  ("Sent").
- **Nothing is keyed on a code.** There are 524,288 of them, so two payments in
  one history share one often (about one history in five of 500 entries holds a
  pair). A code is for two people who already know which payment they mean; no
  lookup, match, refund or settlement reads one. It names a payment and never
  proves one: a payer can choose its pieces to make any code.

## Paths that move proofs and have no section above

Named here rather than left out, because MONEY.md claims to enumerate where
value moves and these were once missing:

- **`exportProofs`** (`19-bill-split.js`) — serialises the whole sat pile
  into one `cashuB` bearer token. It is **not** inside the proof lock, while
  its mirror `importProofs` is.
- **`clearQuarantine`** (`15-receiving.js`) — one line that destroys
  quarantined proofs, outside the lock, while `unquarantine` writes the same
  key inside it.
- **`wipeDevice`** (`10-connection.js`) — removes every money key.
- **`payRequest`** (`20-helpers.js`) and **`deliverOverNostr`**
  (`07-request-delivery.js`) — the outgoing NUT-18 path and its Nostr
  transport. `deliverOverNostr` is named in no test.
- **`tidyChange`** (`19-bill-split.js`) — the top-up swap; only
  with Foxy put away (§13), and the pile is re-read before it is written.
- **`mergePile`** (`19-bill-split.js`) — the pile merge; only after a top-up
  that found nothing to do (§13), and the pile is re-read before it is
  written.

## What an auditor should look hardest at

1. **§2, the melt.** The kill window is down to two adjacent writes, but
   `PENDING` has never been seen on device, and the "definite refusal" test
   (`mintRefused`) goes by flags, HTTP status and the mint's error code as
   `mintSaid` reads it in either NUT table, the words deciding the five numbers
   that changed meaning (CASHU-CONFORMANCE.md, "Mint error codes").
2. **§3, the out-token at rest.** Bearer money in localStorage, in three keys,
   and in `foxy.txmeta` and the audit trail after it is handed over, until the
   token screen sees it redeemed and `forgetClaimedToken()` drops it, or
   history is cleared.
3. **§6, what restore cannot reach**, and whether users are told. (The late
   overwrite once noted there has been fixed.)
4. **Imported proofs.** They are the ones no restore brings back, and whether
   they are protected depends on `foxy.cashu.imported` being intact.
5. **§10, the on-chain payout's record.** It holds bearer proofs for as long as
   the mint takes to confirm, which is blocks rather than seconds, and it is
   the only copy. Clearing them on anything but `PAID` loses them: that bug was
   in the tree for a day (`tests/onchain-flow.js` now pins it).
6. **§9's floor.** Foxy refuses to show an address for less than the mint's
   minimum, but nothing stops a payer sending less than they were asked for.
7. **§13's free input.** A piece left spendable at the Tor close while its
   swap is unanswered; the race is bounded, not closed. And the restore gap:
   seventeen refused shaped swaps in a row with no success between would put
   everything after them out of a restore's reach.
8. **§11's unclaimed store.** More bearer money at rest, in `foxy.req.unclaimed`
   with the key that opens it in `foxy.req.lockkeys` beside it. It exists
   because the alternative lost sats, and it is cleared on the swap. Removing
   the delayed swap narrowed the window to the round trip to the
   mint, but not to nothing: a swap that fails leaves an entry there until the
   next connect, and every entry is claimable by whoever reads both keys.
9. **§12's proximity.** Signal strength chooses which phone is paid and is not
   a security boundary — an antenna defeats it. The four digits are the only
   thing between a payer and a relay, and comparing them is offered rather than
   enforced. That is a deliberate decision and the right one for a
   counter; it is the wrong one for a room full of strangers.
10. **§17's three roads.** A swap whose request has gone silent is finished by
   the request's answer, by the transport giving up on it, or by a look that
   finds its inputs spent and its outputs at the mint, and `claim` lets only the
   first of them act. What to look hardest at is anything the request can still
   do after a look has found the swap: a write, a retry, a watch left on the
   wallet, a row owed to a card.

*Superseded:* this list used to name "concurrent reconcile — three reports of
one event" and "a pending-melt record would close it". The proof chain (§5)
and the hold written before the melt (§2) replaced both.
