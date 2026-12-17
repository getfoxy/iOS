# STORAGE.md — every key, what it holds, what survives

The wallet keeps things in four places. Nothing is on a server.

- **The iOS keychain** — the seed, Orbot's access key and the hosts the person
  allowed.
- **The native store** (`Application Support/FoxyStore/wallet.sqlite`), under a
  `foxy.` prefix: proofs, history and everything else below ("The native
  store"). Versions before this one kept the same keys and values in WKWebView's
  `localStorage`; this version never reads it through a page and never writes
  it, and stops when it still holds money ("What an older version left").
- **Files in the app container** — the install marker, Tor's state, and the
  NUT-13 counters (`foxy-counters.json`).
- **`UserDefaults`** — which Tor transport last connected (`foxy.tor.transport`
  and its `.since`), how the seed is kept (`foxy.seed.protection`), two
  one-time flags (`foxy.seedMigrate.closed`, `foxy.counters.imported`), an
  older version's record of the stores it copied the wallet out of
  (`foxy.webStore.taken`, `.pending`: read, never written), and
  Debug-build test switches. Nothing about money.

The third column is the one that matters: **whether the seed brings it back.**
Twelve words regenerate proofs derived from them; they do not regenerate
anything else.

## The keychain

| item | holds | seed restores it | sensitive |
|---|---|---|---|
| `foxy.seed.v2` | the twelve words once Face ID is on, readable only with Face ID or the device passcode (`.userPresence`) | — it *is* the seed | **the wallet** |
| `foxy.seed.v1` | the twelve words, readable by Foxy without asking: only the phone's own lock guards them. A new install keeps its seed here until Face ID is turned on, and a phone with no passcode keeps it here; turning Face ID on moves it into `foxy.seed.v2` and deletes this item, and turning it off moves it back | — it *is* the seed | **the wallet** |
| `foxy.orbot.token` | the key Orbot issued to Foxy | no | lets an app use Orbot's bypass |
| `foxy.hosts.approved` | the hosts the person allowed Foxy to contact, beyond the default mints (JSON list) | no | which mints and payment domains you use |
| `foxy.hosts.carried` | the hosts a wallet already used, carried over once and each approved exactly (JSON list; an earlier version stored `yes` and put them into `foxy.hosts.approved`) | no | which mints and payment domains you use |
| `foxy.seed.v2.held` | a note that a seed was put in `foxy.seed.v2`, so a phone whose passcode was removed does not make a new one | no | no |
| `foxy.req.nostr.v1` | Nostr inbox keys for Cashu payment requests that were actually shown on screen, kept for up to 24 hours (capped at 40) so late relay payments can be opened when Foxy reopens; expired keys are purged automatically, and all keys are erased on Replace Seed and DELETE ALL DATA (`RequestKeys.swift`) | no | opens encrypted Nostr wraps sent to those requests within 24 hours |
| `foxy.wake.token`, `foxy.wake.secret`, `foxy.wake.told` | written only by an earlier test build; deleted early in every launch and never read (`RetiredKeys.swift`) | no | nothing |

All of them are generic-password items under service `io.getfoxi.foxy`,
accessible `kSecAttrAccessibleWhenUnlockedThisDeviceOnly`: unreadable while the
phone is locked, never moved to another device or to iCloud Keychain. The seed
item behind Face ID also needs the person (`.userPresence`).

## The keys

Every key below is a row of the native store. The names are the ones the page
used in WebKit's `localStorage` before this version, kept as they were.

### What an older version left

Versions before this one kept the wallet in WebKit's `localStorage`, in
`Library/WebKit/…/<hash>/<hash>/LocalStorage/localstorage.sqlite3` (or the
layout before iOS 17). This version never reads it through a page and never
writes it. At every launch, before the file is opened for the page, every such
store on the phone is read from a copy, its database and write-ahead log cloned
into `tmp/` and opened there (`WebStore.look`, `Foxy/WebStore/WebStore.swift`),
and the copies removed. A store an older version copied the wallet out of, and
saw the copy of on disk, is passed over (`foxy.webStore.taken`, less
`foxy.webStore.pending`). Every other store is read key by key, and the launch
stops when any of them holds money, or anything that may be money
(`WebStore.moneyLike`), or cannot be read:

- with anything in it: a pile (`foxy.cashu.proofs`, `.proofs.<mint>`,
  `.proofs.<mint>@<unit>`), words an older install kept (`foxy.seed.v1`),
  `foxy.cashu.held`, `.melting`, `.swaps`, `.move`,
  `.unitswap`, `.carry`, `.outtoken`, `foxy.req.unclaimed`,
  `foxy.split.pending`, `foxy.flashcard.owed`, `.taken`,
  `foxy.cid.inbox`, `.offers`, `foxy.till.inbox`,
  `foxy.store.bringin`, `.broughtleft`;
- entry by entry: an invoice in `foxy.cashu.quotes` or `.quotes.old` not yet
  expired, with no expiry, not collected (`unclaimed`) or claimed part way
  (`outputs`, or a cashier's `tillLocked`: the claim's outputs, random and locked
  to the keeper, which nothing but that record can rebuild); an address in `foxy.cashu.onchain` in its first week, or one the
  mint said was paid more than it issued; a note in `foxy.txmeta` that still
  holds a sent token (`token`); a row of `foxy.cid.outbox` not `collected` and
  not `back`; a payout of `foxy.cashu.onchain.out` that still holds `proofs` or
  `outputs`, or that the mint has not said is `PAID` (Build 26 keeps up to 30
  settled payouts, `{state: PAID, proofs: [], outputs: []}`, for ever: on the
  list above, one payout ever made stopped every launch); a card's payment kept
  offline in `foxy.flashcard.kept` whose `state` is `kept` or `posting`, or
  names none (one that is over, `settled`, `spent`, `retired` or `unwound`,
  keeps its spent inputs on the row for 60 days); a card swap's row in
  `foxy.flashcard.swaps` with `asked` (a signature awaited) or `change` (the
  card's own change) on it (a row of outputs alone is made again from its
  counter, and Build 26 keeps it until a card swap written 35 days and more
  later); a cashier's payment in `foxy.till.outbox` with no `sentAt` (not yet
  sent to the keeper) or marked `stranded` (a sent row keeps its proofs, locked
  to the keeper, until 7 days past its code's end: on the list above, a cashier
  phone updating in that week was stopped);
- any other key of the wallet whose value holds a piece (a secret with its
  signature) or a token anywhere inside it, text that is itself JSON included.

The history (`foxy.cashu.log`, `.audit`), the pieces the mint called spent
(`foxy.cashu.quarantine`) and every setting are never money. Nor is a
conversion's record (`foxy.cashu.convert`): its sats are in a pile, a melt or
`foxy.req.unclaimed`, each money on its own, and Build 26 keeps the last
finished record until another conversion is written, so on the list it stopped
every launch; it is money only where it holds a piece or a token, as any key. A value the wallet
would never write is taken as money.

**Leftovers.** Four of those keys are money only while a mint says so, and a
wallet emptied by sending a token holds nothing else: `foxy.cashu.outtoken` (the
last token made), `foxy.txmeta` (a note that holds a sent token), and
`foxy.cashu.quotes` and `.quotes.old` (invoices). Where every part of them that
may be money can be put to its mint as one question, they are leftovers, not
money now (`Leftovers.checkable`, `Foxy/WebStore/WebStore.swift`): the last token
an object whose `token` is a cashuA or cashuB token read whole (a mint, and a
secret on every piece) with no other piece beside it; each note's `token` read
whole the same way; each invoice that may be money a record naming its `quote`
and an http or https `mint`, holding no piece. A store holding any other
money-like key, or a leftover that is not of that shape, or text that could not
be read exactly (a lone surrogate replaced), is money, and the launch stops as
above. A store holding leftovers and nothing else that is money: the launch asks
their mints before anything is written (`LeftoverCheck`,
`Foxy/WebStore/StoreLaunch.swift`), over the route every native request takes
(Tor, or the open connection the person chose), to an address Foxy sends to and a
host already allowed, each question on a circuit of its own, waiting up to
120 seconds for a route and 45 for each answer:

| leftover | asked | done with | live |
|---|---|---|---|
| a token (the last one, a note's) | NUT-07, every piece by its `Y` (NUT-00 hash to the curve, `HashToCurve` in `Foxy/Keychain/NUT13.swift`) | every piece `SPENT` | any piece `UNSPENT` or `PENDING` |
| an invoice that may be money | NUT-04, `GET /v1/mint/quote/bolt11/<quote>` | `ISSUED` with no claim under way (`outputs`, or a non-empty `tillLocked`); `UNPAID` five minutes past its expiry (the mint's, or the record's when the mint gives none) | `PAID`; `ISSUED` with a claim under way; `UNPAID` while it can still be paid |

An answer that is not clear (no route in time, no answer, a status outside 2xx,
text that is not the answer, a piece left out, a state not named above) is the
stop, with nothing made, set aside or written in either store, in words of its own
(`leftoversUnchecked`). With a route up, the check asks every question before it
stops, so the stop names every mint involved; with no route it stops at once. The
stop names every leftover and its amount ("a token you sent for 8 sats", "an
invoice for 10 sats", or the thing alone, "of an amount Foxy can't read") and: with
no route, open Foxy again when online; at a mint's first failures, open it again
later; at a host Foxy does not ask (an http address that is not an onion, a host
not allowed: the send's answer starts `LeftoverCheck.refusedPrefix`), that Foxy
doesn't connect to it, with no promise of an answer and LEAVE IT THERE at once
(no wait makes such a host clear), every amount said; each with the way back to
the previous build below: steps 1 to 4 alone, since sending money out of it clears
none of these, then how to come back ("To come back, install the newest Foxy in
TestFlight."). The invoices of the
same store whose own record says they ran out are asked about after the rest
(the wallet drops an invoice once its mint settles it, so a record still there
may have been paid and never collected: such a store is a leftovers store even
with nothing else in it), each waiting 15 seconds for its answer: live, they come
in; an answer about them that is not clear stops nothing, that mint is not asked
about the others, and the meta `leftovers` is not written, so a later launch asks
again. A mint that gave no clear answer while a route was up is not waited on
again for such invoices within a day. One that has not answered about them, a
route up, for 7 days (`Answers.extraCarryDays`) is never taken as done with them
(one paid and not collected is money): each such invoice comes into the file once,
as the previous version held it, so the page asks its mint in the background
(`_sweepAway`) and its bring-in line names it once, as "an old invoice that may
have been paid" (09-bring-in.js counts an invoice past its expiry apart,
`oldInvoices`); and it stays owed, so the
stores are not named asked, with the launch asking that mint once a week, only
with a route up already and a 5-second wait, until it answers. With only such invoices, the check waits 20 seconds
for a route, then opens without them, asking at a later launch; at a mint that has
been silent before, only a route already up is used. So with no route, a launch
whose only open questions are at mints the person chose to leave there, or invoices
waiting on a silent mint, opens at once; a question never answered stops it. Answers a check was
given that never change back (spent, collected, run out unpaid) are kept in the
defaults (`StoreLaunch.Answers`, by the stores' print); those answered live, and
the invoices carried unanswered after a week, are kept in the file's own meta
`leftoversAsked` (`AskedInFile`), written with their round, so a file set aside or a
new one START EMPTY or changed words make is given them again; none is asked again
for the file that holds it. Beside them, each mint's first and
last failure while a route was up, until the meta is written, so a launch cut short
is not asked again from the start; a clear answer from a mint forgets its failures.

Rows that are not money by the record but that the wallet still needs come the
same way, whole, in the round, whatever the mints said (`Leftovers.carried`,
`kept`): a keeper's open cashier codes (`foxy.till.passes`, while a code's sales
are still listened for, its end plus seven days), the lock keys
(`foxy.req.lockkeys`: a row from before the words is the only key that opens a
late payment), a card's lifted limits and change due (`foxy.flashcard.lifted`,
`.due`), `foxy.cid.recover`, and the Ecash ID's own rows (`foxy.cid.shown`,
`foxy.cid.ids`, `foxy.cid.any`: without them the phone listens for none of its
IDs), and the keeper's notes of sale keys (`foxy.till.sales`: no piece and no
private key, but what spends a sale delivered and not yet swapped in; Build 26
keeps a note whose swap the mint refused, so as money it stopped the keeper's
launch for good), and a card's own rows: the cards this phone set up
(`foxy.flashcard.cards`, each card's refund key and index and its pieces by
nonce, the only record a lost card's money is taken back by; without it the
phone no longer owns its cards), what it put on each (`foxy.flashcard.loaded`)
and each card as last read (`foxy.flashcard.seen`). The page joins a card's rows
card by card and piece by piece, the file's own fields and pieces kept, and a
card set up again on the new version keeps its row, the old one kept aside in
`foxy.store.broughtleft` (09-bring-in.js, `mergeCards`). They come once for the
same old stores: the file's meta `carried` names the stores' print once they are
written, so a row the wallet has emptied since is never brought back while
something else of those stores is still owed an answer. The mark has a version
(`Leftovers.carriedVersion`, now 3: `3:<print>`). Build 27 wrote the print alone
(version 1) and carried none of the rows added since (`Leftovers.carriedSince2`:
the card's three, `foxy.till.sales`, and the pieces set aside,
`foxy.cashu.quarantine`, dollars and sats, which stay never money). Version 2
(`2:<print>`) carried none of the rows added in version 3
(`Leftovers.carriedSince3`: an on-chain payout the mint said PAID that still
names its change's outputs, `foxy.cashu.onchain.out`, and a card's swap row with
the card's own change and no signature awaited, `foxy.flashcard.swaps`, each
carried whole while one of its rows is such a row and joined by its quote or id;
a shop's `foxy.shops` and `foxy.shop.runs`, a cashier's sale keys
`foxy.till.issued`, and the tips still to pass on, `foxy.till.tips.jobs` and
`foxy.till.tips.carry`, none of which holds a piece). A file
with an older mark whose leftovers are asked already, over old stores that hold
any of the rows added since, is given them once more, alone, in a round of their
own with nothing asked of any mint (`Found.carriedOwed`, the check's
`carryOnly`): never a row it was given already and never a money key; the mark
becomes version 3. The page joins a sale key by its key (`k`): the file's row of
it stays and an older one is kept aside. Such rows alone make a leftovers store that stops nothing
(`leftoversLight`). In a store whose text could not be read exactly they are
money, as everything in it is.

**LEAVE IT THERE.** The rule: never away from real money without the amount said,
and never because Foxy simply could not check. Two stops have the button, behind
the system's confirmation, which names the same amounts:

- An old store whose money is only what the previous version cannot move out
  either (`WebStore.LetGo`): the recovery words of another wallet (`foxy.seed.v1`,
  only where Build 26's move stamped them `different` or `invalid` and the phone
  holds a seed of its own; where the move failed or never ran they may be this
  wallet's only words, and the stop is the old one with no button), and sats or
  cents in the piles and owed to a card (`foxy.flashcard.owed`), each amount read
  whole as a number, 5 or less in each unit over every store together. Its stop,
  "SOMETHING IS LEFT IN THE PREVIOUS VERSION", lists each thing and amount, says
  recovery words are the way back into that wallet and Foxy can't show them, and
  gives the way back and the month Build 26 leaves TestFlight (about February
  2027). A card's row is read as Build 26 reads it (`cardRowAmt`: `sats` in a sat
  row, `amount` in any other), beside its token and its blinded change (`blind`), the
  largest taken; a row with nothing readable, or a list that would come out empty,
  is never offered. Words stamped `invalid` are said as words that aren't valid
  recovery words, not another wallet's. The tap notes `money:` and the stores' print; the launch run again goes on
  as without that money.
- `leftoversUnchecked`, only where every mint that stopped it gave no clear answer
  while a route was up, at this launch and at one a day or more before, no host
  among them is one Foxy does not ask, and every thing asked of them has an amount
  the stop can say (never with no route, never at a first failure). The stop names
  those mints, since when they have not answered, and what is asked of them. The tap
  notes `leftovers:`, the print and each of those exact mints; from then on a
  question to one of them with no clear answer, a route up, is owed instead of
  stopping (one that failed within the day is not waited on, and where everything
  that may be money is at such mints and no route is up, nothing waits for one);
  any other mint that fails stops and is shown; and while anything is owed the
  stores are not named asked: those mints are asked again, at most once a day,
  when Foxy opens online, and what they say is live comes in.

The two kinds of print are kept apart in `foxy.nativeStore.letGo`. Nothing in
either store is written or removed; the same stores holding anything else give
another print, and stop again. Nothing is ever left there without the person's
tap. What is live
becomes one bring-in round per old store ("Bringing an old store in"): the last
token when its token is live, the live invoices, the notes whose token is live,
and the history entries of those tokens, each record as the store wrote it. It is
written, with the meta `leftovers` (the stores' prints, sorted, joined by commas),
in the transaction that makes the new file (with the on-chain records), or in one
transaction of its own on a file that is the wallet already; a bring-in record in
that file this side did not write stops the launch instead. A launch that finds
the file's `leftovers` naming the same old stores asks nobody again. Nothing of
the old store is changed, and nothing else of it comes.

The stop changes nothing in either store, and has no button: it tells the person
to install the previous version from TestFlight, move the money out, and come
back. A store of history and settings alone is left exactly as it is, and the
file starts new beside it with one thing of it: its on-chain address records
(`foxy.cashu.onchain`, or `flash.cashu.onchain` in an older store). Each holds
the random key a claim on its address is signed with, which the words do not
bring back, and an address can be paid at any time. A record that may still be
money (an address in its first week, or one the mint said was paid more than it
issued) comes the same way, and stops nothing, when every such value is a list of
records read exactly and no two different copies of one record are found
(`WebStore.onchainCarriable`, `onchainConflict`); otherwise it is money, and the
launch stops as above. A file that is the wallet already and was not given a
record that may still be money (stage 2 or 3), or, at stage 3, any record at all
(one made on a trip back to the previous version, quiet or not), is given them as
a bring-in round before the page loads, with the meta `onchain` naming them; the
page joins each by its quote, and a quote the file has keeps the file's. A new
file is given them in the transaction that
makes it the wallet (`WebStore.carryOnchain`, `StoreLaunch`), each record as its
store wrote it, with the meta `onchain` (a short print of each record, once each
and sorted, with the times its address was last asked about, `checked` and
`seenAt`, left out: `WebStore.onchainGiven`), so a later launch over the same old
stores opens the file as it is, however many copies of a store it reads and after
the previous version has asked about the addresses again, while a record new in
them, or changed in anything else it says, is not one the file was given
(`onchainHas`). One
store's list comes as it is. Lists from several stores are joined in the order
the stores were read, a record once for its quote at its mint with its key: of
two copies, the one that says the most was issued, then the one asked about
last; records with different keys are all kept. No money moves, and nothing else
of any store comes. The watcher asks about them as about any record, each at its
own mint, so a mint the new list does not name is asked too; money claimed there
puts that mint on the list as a visit does, shown and not chosen.

**Versions.** `foxy.schema` counts the storage migrations this device has
been through (`SCHEMA_STEPS` at the top of `build/wallet/00-header-and-mint-errors.js`):

1. `flash.*` keys renamed to `foxy.*`.
2. The removed P2PK scheme's `foxy.p2pk.refundn` deleted.

They run in order at launch, before anything else reads storage. The number
moves past a step only once it has finished, and each step is idempotent. A
shipped step is never edited; a change to storage is a new step.

Storage stamped with a higher number than the build knows was written by a
newer Foxy. It is left as it is: no step runs, the wallet's writes are
refused, and no mint is contacted, so an older build installed over a newer
one cannot rewrite it.

Three moves are not steps, because they need more than storage at launch. All
are idempotent. The single proof pile moves under the first mint that
connects. Words an older install kept in localStorage go to the phone once it
answers, and so do its counters (below, "Migration").

| key | holds | seed restores it | sensitive |
|---|---|---|---|
| `foxy.schema` | how many storage versions this device has been through — a number | no | no |
| `foxy.seed.v1` | an older install's twelve words, normally absent — see below | — | **the wallet**, when present |
| `foxy.seed.v1.toPhone` | `{ at, answer }`: what the phone said to those words (`seedMigrate`): `migrated`, `same`, `different`, `invalid` or `closed` | no | no |
| `foxy.cashu.proofs.<mint>` | proofs at that mint — the balance | yes, for proofs derived from the seed, if the mint supports NUT-13 and the app knows the mint | **the money** |
| `foxy.cashu.proofs.<mint>@<unit>` | proofs at that mint in a unit other than sats (usd, eur…), in that unit — usd and eur in cents. A write takes only pieces whose keyset the mint lists in that unit, and the sat pile only pieces not of another unit (`setProofs`, `unitGuard`) | yes, for proofs derived from the seed, if the mint lists that unit's keysets | **the money** |
| `foxy.cashu.proofs` | the single pile from before proofs were kept per mint; moved under the first mint that connects | as above | **the money** |
| `foxy.cashu.imported` | secrets of proofs that arrived by import, or that a replaced seed made (marked when the phone replaces the seed: only that seed's words rebuild them), pruned to proofs still held | no — and without it imported proofs look rebuildable (below) | which proofs are foreign |
| `foxy.seed.replacing` | `{ at }`: a `seedAdopt` asked whose answer is not known yet; the next restore marks every proof held as imported first (MONEY.md §6) | no | no |
| `foxy.counter.v1` | a stale copy: per keyset, the counters an older build kept. The counters are the phone's (`foxy-counters.json`, below); this went to the phone once (`countersImport`) and is never written again | the phone's counters, yes — adopting a restore sets each to at least the last one the mint signed | no |
| `foxy.counter.v1.sentToPhone` | `{ at, sent }`: the text of `foxy.counter.v1` the phone has, so it is not sent again; a copy that changed since is. A stamp that holds only a time, from an older version, is sent once more | no | no |
| `foxy.counter.v1.replaced.<time>` | the counters of a seed an older build replaced by restoring different words, set aside for manual recovery; nothing reads it back, and nothing writes it now (the phone sets counters aside itself) | no | no |
| `foxy.cashu.mint` | the mint currently in use | no — a fresh install uses `forge.flashapp.me` | which mint you use |
| `foxy.cashu.mints` | every mint this device has connected to | no — and a restore only looks at mints the app knows | which mints you use |
| `foxy.cashu.mints.used` | the same, never pruned: switching back to one does not scan the seed there | no | which mints you use |
| `foxy.cashu.mints.chosen` | the mints the person chose, as `canonicalMint` writes them: the phone's own, every one a connect saved it on, every one passed through the lock for adding a mint; not a visit's. Seeded once from `foxy.cashu.mints` and `foxy.cashu.mint`; a mint dropped from the list leaves it. A mint not in it and not shipped asks the lock before it is added (MONEY.md §16) | no — a phone without it seeds it again from its list | which mints you use |
| `foxy.cashu.mints.hidden` | the mints the keeper removed from the list (SWITCH MINT's bin), as `canonicalMint` writes them. Keeps a shipped mint off every list and off the phone, through any visit, until it is chosen again through the gate or money lands in its pile; any pieces left there (too little to move) stay in their own pile, untouched, and HISTORY's mint list shows them under REMOVED. A restore from words empties it, putting every removed mint back on the list (MONEY.md §16) | no — lost, a removed shipped mint shows again; nothing is lost | which mints you stopped using |
| `foxy.cashu.mints.returned` | removed mints that money came back to (a take-back or a receive landing in the pile), as `canonicalMint` writes them: on the list again as a visited mint is, and not the phone's own, a shipped one too, until chosen through the gate, which drops it from here; a restore from words empties it | no — lost, a shipped one counts as the phone's again | which mints you stopped using |
| `foxy.cashu.mint.nodes` | each mint's Lightning node key, read from invoices it made, to tell its own invoices | no | which mints you use |
| `foxy.cashu.token.watch` | tokens watched until redeemed: fingerprints (Ys), amount (`sats`, and `unit` with `amount` in that unit), mint, when the watch began, whether the token was made with no swap, a day's deadline; never the token | no | that you sent a token, and its amount |
| `foxy.cashu.quotes` | invoices issued, not yet claimed (50 at most), each with its `unit` (`sat`, or `usd` in cents; none means sats). A swap's invoice also carries the swap's id (`swap`) and the mint's rate (`mintRate`); the invoice's payment hash (`payHash`), which goes onto the history entry when it is claimed; for a signed quote (NUT-20), the one-time key the mint wants the claim signed with; once a claim has been attempted, the counter ranges it reserved (`outputs`, `outputsMint`); (Build 34) an invoice made ready for SOMETHING NEW's wake has its prepared claim's ranges there from the start, and `paidSeen` (when the wake's look saw it PAID: the open's sweep asks it first) | no | amounts; **a paid, signed quote is claimable only with its key** |
| `foxy.cashu.prep.<hash>` | (Build 34, `build/wallet/08t-prepared-collect.js`) one invoice's claim made ready for SOMETHING NEW's wake, under a hash of its quote id (`quoteRef`): the quote, its mint, unit and end, the keyset, each output's amount, secret and blinding factor (64 hex each), the NUT-20 signature over the quote and those outputs (and the older form of it), the keyset's public keys for those amounts, and the counter ranges. Made only with SOMETHING NEW on and the seed in hand; 16 at most; let go with the claim, on ISSUED, unpaid past its end, or when its record is gone | no (its outputs come back from the words by `recoverIssued`) | **with its quote, the money once it is paid: it turns that one quote into proofs on this phone** |
| `foxy.cashu.quotes.old` | unpaid invoices pushed past the 50-invoice list (500 at most); the sweep asks about 25 a pass, least recently checked first, and drops one only on the mint's answer. Carries `outputs` like the list | no | amounts |
| `foxy.cashu.melting` | proofs handed to a melt still routing, its `unit` (the unit of the proofs, the amount, the reserve and the change; none means sats), a swap's id and rate when it is one leg of a swap between units (and `changeOnMelt` when it was paid over its need, the rest to come back as change), the invoice, the counter ranges reserved for its change, the split's input fee (`splitFee`), and the lightning address it was fetched for, if any. Holds written before the ranges were kept have `counters` instead — the snapshot taken just before the melt — from which the melt's one change range is worked out | no — the mint settles it on the next connect or resume | **money in flight**; the address says who you paid |
| `foxy.cashu.swaps` | swaps whose answer has not arrived: per swap its kind (`receive`, `reclaim`, `import`, `send`, `split`), mint, unit, time, the incoming amount, `freeInputs` when the piece was checked unspent as the Tor window closed and left in the pile, for a pile merge `leaving` (false until the write made as its request leaves, true from it), the counter ranges its outputs were reserved at (50 at most), and what those outputs must add up to before any is added — for a receive, reclaim or import the amount less its input fee (`expect`); for a send or split the pile proofs it was handed (`inputs`: secret, amount, keyset id, no signature), which the mint is asked about. Written as the counters are reserved, before the request; cleared on the answer, on a refusal, or once `recoverSwaps` has restored ranges that match; kept, with a log line, when they do not | the proofs, yes — this is what lets them come back without one | no signatures, so nothing spendable; for a send or split the input secrets, which name those proofs to the mint as the pile already does; amounts and which mint |
| `foxy.cashu.quarantine` | proofs the mint called spent that cannot be re-derived; entries in another unit carry `unit` and go back to that unit's pile | no — they are here *because* they cannot be | **possibly money** |
| `foxy.cashu.outtoken` | the last token made, not yet handed over, with its `unit` (and for usd its `amount` in cents, `sats` 0); `swapped` if it took a swap to make, `reminded` once the launch note about it was shown | no | **bearer money** |
| `foxy.cashu.unitswap` | swaps between the two units at one mint still under way (50 at most): per swap its id, when, the mint, `from` and `to`, what leaves (`total`, `amount`, `fee`, in the FROM unit), what arrives (`get`, in the TO unit), the mint's rate, the two quotes, and which legs have landed (`meltLeg`, `mintLeg`). Not how a swap is recovered — that is its held melt and its invoice record, each carrying the unit and the swap's id — but which two belong together, for the held amount and the rows. Dropped once both legs have landed, or when the payment did not go | no | amounts, the mint's rate |
| `foxy.cashu.move` | a transfer between mints, mid-flight, with the destination quote's NUT-20 key if it has one, and the counter ranges a claim of it reserved (`outputs`, `outputsMint`) until that claim is saved | no | amounts; **money until claimed** |
| `foxy.cashu.onchain` | addresses the mint made for this wallet to be paid into, each with the quote's NUT-20 key the claim must be signed with, what the mint has already issued against it, and the counter ranges a claim reserved (`outputs`, `outputsMint`). Every record is kept: the key is in the record (derived from the words since Build 33, `qk` its index, or random before), and an address can be paid at any time. A record past its first week that the mint has answered about, with nothing owed and nothing issued that the wallet has not got, keeps only `quote`, `mint`, `privkey`, `address`, `at`, `shown` (on a record from a build that showed an address again), `checked`, `seenAt`, and `paid`, `issued` and `seenIssued` where above nought (Build 34: `seenPaid`, what SOMETHING NEW's look saw paid, makes it due at the open's first pass until it is issued) (about 310 bytes for an unpaid one, 360 for a paid one, 512 at most). Every RECEIVE > ON-CHAIN makes a new address and none is shown twice, so the list grows by one record a visit: about 1.1 MB a year at ten visits a day | no | amounts, addresses; **money until claimed** |
| `foxy.cashu.onchain.out` | a payout on chain, mid-flight: the quote, the address, the amount, the split's input fee, and the proofs handed to the melt until the mint says what became of them. Written before the melt and cleared only on PAID; records still holding proofs are never trimmed | no | amounts, addresses; **money until settled** |
| `foxy.cashu.reserves` | what each mint held back as a routing reserve the last time it was asked, so a send can be sized before asking again | no | which mints you use |
| `foxy.cashu.melt.short` | the mints that once handed back less change than a swap's melt, paid over its need, was owed, each with when (seconds): such a mint's melts are paid exactly from then on (`noteMeltChangeBack`, `MONEY.md` §2). Not money | no | which mints you use |
| `foxy.cashu.carry` | payments taken at a payer's mint, to be brought home (20 jobs at most): per job its id, the home mint, the mint it was taken at, the amount, its state (`asked`, `arrived`, `paid`, `moving`, `refunding`), the request, the key the payer sent for anything going back, and the quote of the walk home. No proofs: the money is in the pile at the other mint and the job says where it is going. Written before the visit and cleared when the money is home or sent back | no — the money is at a mint the person did not choose until the job finishes | amounts and mints; **money in flight** |
| `foxy.cashu.atrisk` | ecash the payer made for a payment the receiver refused, with nothing sent back, which went into the payer's pile again flagged because another phone has seen it: per payment its pieces' secrets, amount, when, request, mint and the reason. The flag is written first and must land; the pieces themselves are in `foxy.cashu.proofs.<mint>` until they are swapped or the refund comes (`MONEY.md` §15) | the proofs, yes; the flag, no | amounts, mints; **money another phone has seen** |
| `foxy.change.seen` | fingerprints of the pieces of change that came back over the tap link, the last 100, so a later scan of that same change is known for a duplicate by its pieces (`changeSeenNote`, `dropScannedTwice`) | no | no |
| `foxy.intro.seen` | the day the fox's film was played: it plays on the first launch after install and no other. `foxy.intro.day`, from when it played once a day, counts as having seen it | no | no |
| `foxy.cashu.taken` | a fingerprint, the amount and the time of each token this phone has swapped in, so that the same ecash offered to it again is said to be already here (`noteTaken`, `mineIfTaken`). No secret is in it. Two hundred entries, thirty days | | |
| `foxy.cashu.held` | per swap id, `{mint, unit, proofs}`: the inputs of a swap whose answer never came, taken out of the pile until the mint says whether the swap was made; put back if it was not | no | **bearer money until settled** |
| `foxy.cashu.topupfees` | per mint, the input fees (sats) that change-pool top-up swaps cost when no history row could carry them, so the books still add up | no | which mints you use |
| `foxy.cashu.mint.cache` | per mint (5 at most), its info and keysets as last fetched, with the time, so a phone with no route can rebuild a wallet without a request | no | which mints you use |
| `foxy.price.last` | `{rate, at}`: the last bitcoin price the phone was told and when, so a relaunch with no route still has one; always shown with its age and never treated as current | no | no |
| `foxy.price.line` | `{g, span, at, price, rows}`: the last price line the chart was fetched for (`candles`, `_keepLine`), so a launch or a return with no route has one to draw. The granularity and span it was asked for, when it came (`at`), the price the phone had then (`price`, or `null`; it may be older than the line), and every row as `[time, close]`, oldest first: 288 for the day the home screen draws, the count the source sent and never thinned (1,000 at the most; more is not kept). Drawn whatever its age, with the rider on it, and written over by the next fetch that succeeds; a fetch that fails, or is refused, leaves it as it was. Public market data, and nothing of the wallet is in it | no | no |
| `foxy.req.unclaimed` | **ecash that has arrived and is not swapped in yet**, per payment request: the token, its amount, its `unit` (`sat`), and when it landed. A payment whose mint signature nothing here has proved, however it is locked, is marked `unproved`: left out of the balance and said on home as a payment waiting to be checked, with no figure. Only a payment locked to this phone and proved holds the seed against a restore of other words; any other carries `noHold`. One its mint refused as not verified carries `nv` and is asked again 12 hours after the last refusal; one that could be refused is claimed through the request rule's turn (`foxy.req.run`). A payment locked to this phone is written here before anything is attempted with it, and cleared only once it is really in the wallet. Everything after that write can fail and the money is still findable; before it, nothing could — a payment went missing that way once, while a delayed redeem sat in a `setTimeout`. The redeem now runs the moment the payment lands, so what is usually here is a swap that failed and is waiting for the next connect. `balanceSats` counts what is here, because it is money: locked to a key only this phone holds | no — these are bearer proofs, and the lock key below is what opens them | **bearer money** |
| `foxy.req.lockkeys` | per payment request, `{i, pub}`: the index the phone derived its P2PK lock key at (NUT-13's path, `SEED-HANDLING.md`) and the public key that went into the request. **No private key** — that comes from the phone (`p2pkKey`) when there is ecash to open, and the public key is compared with the row's before it is used. Rows from an earlier version are `{key, at}`, a random private key, and go on working for ever: a random key has no index to convert it to, so there is no migration step and there cannot be one. The lock is found by the lock itself as well as by request id, and when no row names it the phone walks the path — which is how a payment that arrived can be claimed on another device from the twelve words alone | no | the index and public half only; the money is opened by the seed |
| `foxy.req.lockpool` | lock keys the phone derived ahead of time, `[{i, pub}]`, because `paymentRequest` is synchronous and cannot wait for it. A request takes one off the front; an empty pool means the request goes out **unlocked**, never with a random key | no | no |
| `foxy.quote.keypool` | NUT-20 quote keys the phone derived ahead of time (Build 33), `[{i, v, pub, priv}]`, because a quote's key is taken in the middle of asking for it. An invoice takes one off the front; an empty pool means a random key, as before. Dropped when the seed changes | no | keys that sign for quotes not made yet |
| `foxy.req.open` | the payment requests open on this phone (including unpaid till and cashier sale codes, whose late payments still go to the keeper), per request id `{sats, unit, mint, at, purpose}` (`unit` is `sat`: Foxy asks in sats), with `refused` (payments its mint refused for good: from 3 on it takes only ecash whose signatures can be checked) and `spent` (payments refused as spent elsewhere at the swap: from 3 on it takes no more, except by tap or at a till) where there were any, kept for 24 hours (capped at 60) so a reload or late relay delivery within 24 hours still matches the request; purged on expiry and erased on Replace Seed and DELETE ALL DATA | no | which mint you receive at |
| `foxy.counter.out` | the ledger of counters reserved and not yet signed (build 30): `{v, q, mig, e}`, each range of `e` its mint, unit, keyset, start (null until the phone answers), count, kind (request, take-back, till, ecash-id, heal, ordinary) and session. Written before the phone is asked to move a counter, in the same step, and a write the store refuses refuses the reservation; a landing (any swap, mint, melt's change or NUT-09 restore the mint answers with signatures on this phone's own outputs) takes off every range of that keyset up to the highest counter signed; ranges of a keyset the mint lists as inactive are dropped. The run at a mint and unit, the longest such stretch per keyset, is computed from it, never kept apart (`counterOutRun`, 03-seed-counters-logs.js), and every budget reads it: a payment by message heals past 500 and stops past 800, a tap and a till's card payment stop past 839 (the gap less a session's counter skips), a lost card's take-backs past 300; nothing ends it but a landing, with no clock. An older page's `foxy.req.run` (a number per mint and unit) and Build 29's per-card `refusedOuts` are carried in once, as a range with no keyset that the first landing of this session's counters there ends, and the ranges kept swap records name are placed where they lie, all at most 839 per mint and unit. Keeps the run under the 1,000 empty counters a restore from the words walks across | no | that someone sent this phone ecash its mint refused, or that a card's copy paid this till |
| `foxy.req.handedon` | the secrets of proofs this phone has handed on from an unclaimed payment (200 at most), so one payment is never handed to two people; a write that fails is an error, not ignored | no | no |
| `foxy.tap.auto` | `on` or `off`: BLUETOOTH TAP, whether an invoice screen arms itself for tap to pay. Absent means on | no | no |
| `foxy.tap.paid` | the offers this phone has paid by tap in the last day (30 at most), so an offer paid is not paid again by a second tap | no | that you paid, and which offer |
| `foxy.rail.default` | which network a receive screen opens on — LIGHTNING unless the person has picked otherwise | no | no |
| `foxy.secure.choice` | how the wallet is protected, written beside the phone's own answer (`chooseProtection`); the phone's answer is the one that decides | no | no |
| `foxy.secure.asked` | when the SECURE FOXY card was shown (once, after money first arrived) | no | no |
| `foxy.split.pending` | a bill being collected from several people, with its `unit` (`sat`: bills are collected in sats) | no | amounts, names |
| `foxy.store.bringin` | written only by a phone's native side, never by the iOS app ("Bringing an old store in", below): what an older version's store held and the file did not hold alike, `{rounds: [{fp, at, items: [[key, value]]}]}`, one round for each old store found. Removed by the batch that brings it in (09-bring-in.js) |
| `foxy.store.broughtin` | `{fp, at}`, the print of the old store last brought in, written in the same batch that brings it in |
| `foxy.store.broughtleft` | what a bring-in kept aside rather than write over this wallet's own (a value under a name both held, a record holding a piece this wallet held already), by round and key. Kept until the wallet is erased |
| `foxy.wallet.hold` | what the person said they want to hold at a mint with dollars and bitcoin: `dollars`, `bitcoin` or `both`; absent until asked, and never asked at a one-unit mint | no | no |
| `foxy.wallet.recv` | the unit a receive starts in, `sat` or `usd`; `''` (or absent) when the CURRENCY screen should ask. The last unit a receive used, or the one the WALLET chip was changed to | no | no |
| `foxy.wallet.send` | the same for a send. A switch made for the person because the other balance was short does not change it | no | no |
| `foxy.cashu.log` | transaction history (500 entries of money at most; an invoice's own row, NOT PAID YET or EXPIRED under `inv-` and a hash of its quote id, never its id, does not count toward them, and those hold to 40, 20 of them expired; Build 33). A row brought in from another version of Foxy is marked `brought` and is left out of the books; the entry the bring-in wrote for each mint and unit carries the sum. A Lightning send carries the preimage the mint gave (`preimage`), where it gave one; a Lightning receive carries its invoice's payment hash (`payHash`). A row in another unit has `unit`, `amount` and `feeAmount` in that unit and `sats`, `feeSats` at 0; a leg of a swap between units has `kind: 'swap'`, the swap's id (`swap`) and the mint's rate (`mintRate`). A payment taken in by an Ecash ID names the ID's index (`cidIx`; a row from before there were several has none and was ID 0's), and the row where a payment brought home from another mint landed is marked as that walk (`cidHome`), so MY IDS and an ID's own HISTORY count each payment once. A shop collection's row of an earlier build (`cid: 'shop'`) keeps its order list and collaborators (`shop.list`, `shop.ids`) ninety days, then only its totals (08g-shop-left.js). (Build 33) A Lightning payment the mint refused, or gave back later, has a row of its own marked `didNotGo` (`state: failed`, left out of the books) with its melt `quote`, its pieces' Ys (`ys`) and the reason (`why`, `whyCode`); pieces of this wallet the mint says somebody else spent have a settled `out` row marked `spentElsewhere` with their Ys. A row pushed past the 500 goes into `foxy.archive` | no | full activity |
| `foxy.cashu.audit` | what payments consumed and produced, newest first, 500 at most. **The last 100 in full** (and never more than a megabyte in full): amount, secret, signature, keyset. **The 400 before them as receipts**: when, where, how much, the payment's id, the counts, and the public value of each piece that left (`ys`), with no secret in them. Every send keeps those public values from the start. A sent token's proofs are dropped once it is claimed, except a token locked to one key (`lockedTo`): its pieces stay, and once the mint says they are spent the signature they were spent with is kept beside them (`spent`), until the person deletes that receipt on the payment's screen. All of it goes with the history | no | **live change, and an unclaimed sent token's proofs**; who was paid, for a locked payment's receipt |
| `foxy.journal` | the money journal's head (Build 33, `build/wallet/08p-journal.js`): `{v, n, first, tot}`, the chunk being written, the oldest kept and the characters of the chunks let go and kept, written only when a chunk is begun or let go. Not cleared by CLEAR HISTORY; ERASE removes it | no | that money steps were under way |
| `foxy.journal.<n>` | the money journal, in chunks of about 4 KB, oldest first, each `{o, s, l, e}`: the entries (`e`), and in the chunk being written the money steps written and not yet marked done (`o`, by entry, the chunk each is in), the last entry's number and time. Read at launch: a step still open is one Foxy was stopped in the middle of, said once (`killed`). In it: each swap, melt and claim written before it leaves (at the request door, in the batch the request waits on) and marked done after with the mint's own answer (status, code, detail, time); the Ys of its inputs (on a `ys` line of their own, worked out once the request has left), its outputs' keysets and counter ranges (or blinded messages), its retry group; the balance at that mint before and after; every history row and each fee as a line of its own; pieces dropped and why; quotes made and their states, a claim's quote by a hash of its id (`qh`) and never the id; each mint's version; requests with no answer or slow, relay and onion deliveries; refused writes, a clock set back, the books check. Never the words, a key, a piece's secret or signature, a token, an unclaimed quote's id, an invoice to be paid to this phone, a note or a contact. 2 MB at most, counted in characters as stored (256 KB on a store under 16 MB): past it the oldest chunk goes, an open step in it copied forward first; under storage pressure (`trimStore`) the oldest chunks with no open step go first. Never leaves the phone, except inside a help request the person sends (`journalHelp`, which leaves out every balance) | no | which mints were used, amounts and times, and balances |
| `foxy.archive`, `foxy.archive.<n>` | the history's archive (Build 33): a compact row (about 150 bytes) for each history row pushed past the 500-row cap and each row CLEAR HISTORY takes, with its time, way, amount, fee, mint, state, kind, payment hash and preimage, melt quote, quick-code fingerprint and up to four Ys (from the audit trail where the row has none); a row that came in names its quote by its hash (`qh`). Append only, in 64 KB chunks under a head (`{v, n, first, count}`), 4 MB at most (256 KB on a store under 16 MB), the oldest chunk going past it. CLEAR HISTORY keeps it; ERASE removes it | no | full activity |
| `foxy.txmeta` | notes on payments, and each ecash send's token (300 entries at most). Once the mint reports it claimed the text moves from `token` to `kept` (and a receiver's change for a payer to `changeToken`), so SHOW QR and SHARE TOKEN still work; kept copies are trimmed oldest first past 1.5 MB, an unclaimed `token` never. A card top-up's note (`to: 'card'`) keeps its `token` until every piece is in that card's file (`cardLoadOnFile`) or, after a connect, the mint says every piece is spent (`cardLoadsSpent`: at most once an hour a mint, 400 Ys a request, on a circuit of its own); either way the text moves to `kept`, and a load whose change is still owed keeps it. A token in another unit says so (`unit`; none means sats). The notes go with the history | no | whatever they wrote; **bearer money** until redeemed |
| `foxy.contacts` | saved names and Lightning addresses (50 at most); a contact that is an Ecash ID also has its two public keys and, from a version 2 string, the ID key's signature binding them (`cid: {id, nostr, sig}`) | no | who you pay |
| `foxy.lnurl.paid` | last well-known LNURL-pay answer (`callback`, `minSendable`, `maxSendable`, `metadata`, `commentAllowed`, `at`) for Lightning addresses this wallet has paid (50 at most, 30 days each), so repeat payments go straight to the callback; cleared by CLEAR HISTORY, REPLACE SEED, and DELETE ALL DATA, never logged | no | who you paid |
| `foxy.cid.outbox` | what this phone sent to a contact's Ecash ID (`ECASH-ID.md`): the token, locked by NUT-28 to the contact's blinded ID with a locktime and this phone's blinded refund key, one of its E, the refund key, its index and its lock-key row, this phone's ID and from-tag where its ID is in use, when a relay first and last took it, whether it was collected or came back, and when a relay first took it (its copy to this seed's recovery key goes at the clock's next moment, `foxy.cid.ids`) and when that copy went. Written as money is; a row done with goes a week later | from its copy: a restore reads back the copy each payment sent to the recovery key once a relay took it, at the next moment of the daily clock, and rebuilds the row (`ECASH-ID.md`, Restoring); a payment whose copy had not gone yet is not | **yes**: tokens only the contact can open before the locktime, and this phone after; who you paid |
| `foxy.cid.inbox` | payments to this phone's Ecash ID at a mint it uses that arrived when they could not be taken yet (no route, the mint's keys to fetch), and payments to the ID key itself waiting for their receiver's answer, as they came, each with its mint and the time it goes: a day before its soonest locktime, or a month after it came where it has none (50 and a megabyte at most); and payments from another wallet to an ANY WALLET request that were not swapped yet (`pool`, ten at most: its request refused three times in the day with no proof of the mint's signature, or the run of unsigned counters stopped), each naming its request's lock row (`any`) and kept while that row lives whatever its date, read again at each listen in a random order, an unverified refusal of it noted (`nv`), let go once refused so over three days | no | **yes**: locked to this phone's blinded ID or to the ID key itself, opened only by the phone's signature |
| `foxy.cid.offers` | payments to this phone's Ecash ID at a mint it does not use waiting for their receiver's answer (BRING IT HOME, KEEP IT THERE, SEND IT BACK), or too small to be worth bringing home, as they came, with the mint, the amount, the payer's name where it was proved and its ID where SEND IT BACK can reach it, and the way home as it was quoted (10 and a quarter of a megabyte at most, each until a day before its locktime; of the 10, at most 3 that no mint has checked, which never push a checked one off the list). Written as money is | no | **yes**: as the inbox; and which mints have sent you money |
| `foxy.cid.choice.<host>` | the answer the card's tick remembered for payments to the Ecash ID at that mint: `home`, `keep` or `back`; listed and forgotten under SETTINGS > OTHER MINTS | no | which mints have sent you money, and what you do with it |
| `foxy.cid.foreign` | when, in the last hour, a delivery made this phone ask a mint it does not use anything: five an hour at most | no | that money came from other mints |
| `foxy.cid.foreign.unchecked` | when, in the last hour, a delivery at a mint this phone does not use was written down with no mint asked: five an hour at most, counted apart from the five above | no | that money came from other mints |
| `foxy.cid.brought` | the mints this phone visited only to bring an Ecash ID payment home or send one back (50 at most): still not mints it uses, though the visit put them in its lists. KEEP IT THERE takes a mint off it | no | which mints have sent you money |
| `foxy.cid.recover` | when this phone's words were restored: for a week after, it reads back the copies on its recovery key | no | that you restored |
| `foxy.cid.heard` | the last UTC day (a day number) a listen on the drop boxes of ID 0 (the first Ecash ID, the one of every build before there were several) finished (the relay ended every REQ): the next listen asks the days since and today, never a finished day again (`ECASH-ID.md`, The drop boxes) | no | that this phone listened that day |
| `foxy.cid.ids` | this phone's several Ecash IDs (`ECASH-ID.md`, Several IDs): `next`, the index the next visit to MY ECASH ID shows (written before it is shown), `rd`, the UTC day of a restore from the words, and by index the name the keeper gave, when this phone made it (the visit that first showed it; none for ID 0 shown before there were several, nor for an index a restore learned of), when it was last shown and last paid, the ID key of the contact who proved paying it in a payment taken in, the last UTC day a listen on it finished, its own ID key (public), and for a name read back from a list copy when that copy was made; and the clock of every copy to the recovery key: its next moment (a random one of each UTC day) and when copies last went. Indexes and names, no private key | no: the count and the names come back from the list copy while a relay holds one (a name given after the last copy went does not); a restore listens a thousand deep, and a thousand past the count of a copy it reads back | how many IDs you showed and when each was made, their names, and which contact paid which |
| `foxy.cid.copylate` | `{on, left}`: whether a copy to the recovery key whose daily moment passed while Foxy was away is waiting, and how much foreground time it still needs (three to thirty minutes drawn once, only time in the foreground counted, kept across put-aways; at each return it also waits at least twenty seconds into the visit) (`ECASH-ID.md`, What the relays see) | no | that a copy is waiting |
| `foxy.cid.any` | the ANY WALLET codes shown in the last year (960 at most, the oldest dropped): each one's 4-byte id (hex), when it was made and the UTC day the relays last ended its REQs (0, and `owe`, where a payment to it could not be kept: asked of the relays again at the next listen); the key is worked out from the id, none is stored | no: a restore listens for no code shown before it (`ECASH-ID.md`, What a restore loses) | that you showed ANY WALLET codes, and when |
| `foxy.req.healfee` | per mint and unit, `{day, n}`: what swaps of the phone's own made to end such a run (`_requestHeal`) cost in fees on that UTC day; at 21 no more are made that day and the stop's rule holds | no | that someone sent this phone ecash its mint refused |
| `foxy.cid.poolpass` | when a kept ANY WALLET payment was last let past its request's gate (`cidPoolPassDue`): one an hour, chosen at random | no | that someone sent this phone ecash its mint refused |
| `foxy.cid.poolrefused` | per ANY WALLET request (by its lock row), `{n, at}`: how many payments to it its mint refused, and when the last was. From 3 within a day of the last, only pieces whose mint's signature this phone can check go to the swap; the others wait in `foxy.cid.inbox`. A payment to it that lands removes the entry | no | that someone sent this phone ecash its mint refused |
| `foxy.cid.seen` | the first 16 bytes of SHA-256 of each secret that came in by the Ecash ID (4,000 at most), so a delivery read twice is taken once | no | no |
| `foxy.cid.shown` | when this phone's Ecash ID came into use: MY ECASH ID first shown, or its words restored; until then the phone does not listen for payments to it, and names itself to no contact it pays | no | that you have shown your ID |
| `foxy.msg.threads`, `foxy.msg.outbox`, `foxy.msg.seen` | written only by a build that had messages between Ecash IDs; removed at every boot and never read (`dropRetiredStores`, 00-header-and-mint-errors.js) | no | nothing |
| `foxy.shops` | written only by a build that collected a shop's sales: the shops and the collaborators each one paid. Kept as it is, so a return to Build 26 can take what a shop's old engine still holds; read only to name the shops on the card shown once (`shopLeftover`, 08g-shop-left.js) | no | that this phone collected for a shop, and whom it paid |
| `foxy.shop.runs` | written only by a build that collected a shop's sales: a collection that build left part done, with a sale it was minting when it stopped (its reserved counters) and what each collaborator was still owed. A sale left mid-mint is taken back from its counters once and marked `done`; who is owed is shown once, as a card, those whose payout waits in the outbox said sent (`shopLeftover`, 08g-shop-left.js). Kept until the wallet is erased; removed at boot when it records nothing (`dropRetiredStores`) | no | that this phone collected for a shop, and whom it owed |
| `foxy.shop.told` | `true` once the card about what a shop collection left has been shown and answered OK (08g-shop-left.js) | no | that this phone once collected for a shop |
| `foxy.till.tips` | the keeper's answer to ACCEPT TIPS? while its till is open: whether, and to whom (itself, one Ecash ID, or up to eight with their percentages), each ID's two keys and the name the keeper gave it. Let go when the till closes, and at launch | no | **yes**: who your tips go to |
| `foxy.till.passes.log` | every cashier code made (40 at most): its label, mints, currency, whether it offers tips and to whom by name, when it was made and ends, and when it was ended by hand. Kept after the code's own row and keys are gone, for PAST; no amounts | no | your cashiers' labels, and when your till ran |
| `foxy.till.tips.jobs` | tips still to be passed on to Ecash IDs, and those done with (kept a week): the ID, its name, the amount, unit and mint, the sale's row, tries and why the last failed, and its state (due, sending: written before its payment goes, so a phone stopped inside the send never sends it twice, sent, failed). The money is in the keeper's balance until the payment is made | no | **yes**: who you tip, and how much |
| `foxy.till.tips.carry` | per Ecash ID, unit and mint, a share too small to send yet, to go with the next tip to that ID | no | small amounts owed to people |
| `foxy.till.sales` | the keeper's per-sale keys: for each sale key a delivery named and not yet swapped in, the cashier code's key and the move to it (500 at most, each gone once its swap lands), so whatever spends that ecash finds its key. No private key | no | no |
| `foxy.till.issued` | a cashier's: every sale key it put in a request, with its nonce, code, amount, unit, tip, whether it was paid, and what the one payment that paid it was worth in its unit (and, paid in the other unit, that payment's unit, amount and the bitcoin price it was counted at) (for the code's life and the week after; past 5,000, paid keys go first, then those of ended codes, never an unpaid key of a live code), so a payment locked to it is still taken at the till after its request closed. No private key | no | no |
| `foxy.till.tips.sales` | the rows of the sales whose tip was passed on already (500 at most), so a sale is never tipped twice | no | no |
| `foxy.till.tips.nonces` | per cashier code and sale nonce (500 at most, a fortnight each): the sale its deliveries said, the tip passed on for it so far and the rows it was passed on from, so a sale sent in several deliveries passes on one tip, held to its share of the sale | no | no |
| `foxy.myaddr` | the user's own Lightning address, if set | no | identity |
| `foxy.bank` | SEND > BANK ACCOUNT's exchange: `{ex, user, at}`, `ex` one of `strike` (and `user` the username found there) or `river` or `cashapp` (no `user`: they are paid by an invoice pasted each time, and no invoice is kept). CHANGE EXCHANGE chooses again | no | which exchange you use, and your username there |
| `foxy.backed.up` | the seed has been written down and verified | no | no |
| `foxy.pin.v1` | the PIN's salt, round count (120,000) and iterated SHA-256 hash — never the PIN | no | guessable offline; see `THREAT-MODEL.md` §7 |
| `foxy.pin.tries` | wrong PINs since the last right one, and when the last miss was | no | no |
| `foxy.pin.bio` | written by older versions only: whether a face might stand in for the PIN. Read by nothing now (the menu's FACE ID LOCK decides), and removed the next time a PIN is set or removed | no | no |
| `foxy.mint.health` | per mint: when it last answered, and consecutive failures with the first and latest time. A failure counts only while Tor is up and something else answered over it in the last three minutes | no | which mints you use, and when |
| `foxy.replace.writtenoff` | cashier payments written off at a Seed Replace because their mint had not answered Foxy for two weeks (the person tapped THIS MONEY IS LOST. REPLACE ANYWAY), one record a Replace: each row whole as the till inbox kept it, and each unanswered try to take one (its receive swap's record, which only the replaced words' counters can recover), their cashier codes and their lock rows (`{i, pub}`: the phone says whether its words give `pub` at index `i`, which is whose money each row is), its state (`replacing` while the phone asks, `written off` once the words are known replaced) and when. The words in use decide where each row is: the words its rows are locked to back on this phone, the record's rows go back to the inbox and its takes to `foxy.cashu.swaps`, taken when the mint answers, and the record goes. Held to 2 MiB of JSON; ERASE deletes it (build/wallet/98a-replace-write-off.js) | no — the pieces need the replaced words' keys | **yes**: money you were paid and wrote off |
| `foxy.nopasscode.off` | THIS IPHONE HAS NO PASSCODE turned off with DON'T SHOW AGAIN | no | no |
| `foxy.backup.asked` | when BACK UP YOUR BITCOIN was last raised, so it is raised once in a day | no | no |
| `foxy.flashcard.owed` | ecash made for a card and not yet written onto it, as tokens locked to that card's keys for their date (keys per load, `CARD.md`; a top-up cut short, change owed to a card that has been let go, the pieces of a payment the mint refused, money moved for a card). Only the card can spend them, and this is the only copy until a tap writes them. For change a card of software 1.12 made for itself the row has no token: it has what the mint signed for each output (the blinded message, the signature, its DLEQ and the mint's key for the size), and the piece is finished from the card's own openings at the tap. Without them the signatures are worth nothing, so nothing here can be spent. One that cannot be finished is kept, marked `stuck`. A row of the same shape that the card's owner's phone asked the mint for itself (NUT-09), for change a till never handed over, is marked `fetched` and has no payment's entry | no | **yes**: the tokens; which card and mint |
| `foxy.flashcard.taken` | pieces a card has signed for that the mint has not swapped yet, as tokens. The card marks them spent and will not sign again, so this is the only copy of the right to spend them until the swap lands | no | **yes**: the tokens |
| `foxy.card.free` | the secrets of pieces this phone holds that no seed makes: a card's payment taken with no route has this phone's outputs made from random secrets, with no counter, so that a till with no signal takes every payment (build 30). Written through the store's reserve before such pieces are filed; refused, they are not filed, and the mint is asked for them again by their blinded messages (NUT-09) when there is room. Each landing is followed by one more swap of this phone's (`_cardReseed`, at most 32 pieces, the landings of one catch-up together) that turns them into pieces of the seed's own, and an entry goes as its piece leaves the pile. That swap costs a mint that charges input fees its fee (a lone piece too small to pay it goes with one of the phone's own), about one more Tor round trip in the catch-up, and lets the mint tie the two swaps together by their timing. It takes room in the budget of counters reserved and not signed (a tap's line, 839) and the heal's cap; with none, or with a melt or a conversion open, or refused by the mint, it is tried again after 5 s, 30 s, 2 min, 10 min and 30 min, then at the next connect, landing, or end of that melt or conversion. Until it lands those pieces are the one part of the balance a restore from the words on another phone does not find | no | that this phone took card payments with no signal |
| `foxy.flashcard.cards` | the cards this phone loaded as recoverable: each card's key, and for each piece its amount, its date, the card's key and refund key for that date (public keys), and whether it was still there at the last read. Read to list them and to take a lost card's money back after its date. Not written for a cash card. The card's secret c, which a take-back needs as well, is not here: it is in the Keychain (`cardSecretKeep`, THREAT-MODEL.md). `ownerC`: the n of the card's c from this phone's words (Cashu Card 2.3), from which a phone whose Keychain lost c works it out again (`cardOwnerC`), or `claimed` until it is read back | no | which cards you loaded, and how much; with the keys of each date, which of the mint's spends were those cards' |
| `foxy.flashcard.dates` | per card this phone loads: the dates it locked loads to, each with when it first did, so that a week's loads share one date and no date is used past its week. A date goes once it has passed. Losing it costs a new date and nothing else | no | which cards this phone loaded, and when |
| `foxy.flashcard.noproof` | the mints that signed a card's own change in this phone's own swap with no proof (NUT-12), each with when: no card is asked to make change at them for seven days after, and a note older than that is let go. Losing it means one more card change made there that can never go on, until the mint is seen to do it again | no | which mints this phone took card payments at |
| `foxy.flashcard.checked` | per card (twenty at most): when the mint last said every piece on it was good, and which pieces that was about. Only read to say "verified 2 hours ago" on a phone with no connection | no | which cards this phone has read |
| `foxy.flashcard.letgo` | per card, the last 32: the hashes of what the card signed to let go of pieces the mint had already spent (WITHDRAW ALL, RESET). Only read to say, in the card's own log, which of its payments moved no money; dropped when the card is reset | no | which cards this phone has emptied of spent pieces |
| `foxy.flashcard.signedhere` | per card, the last 400: the first 16 hex digits of the SHA-256 of each message this phone asked the card to sign (the hash a receipt holds). Only read to tell, in the card's own HISTORY, which of the card's receipts are payments made at this phone (they have rows of their own) and which were made at another phone. Moves no money; dropped when the card is reset; losing it shows a payment made here twice in that card's list | no | which cards this phone took or made payments with, and how many |
| `foxy.flashcard.signedsince` | when this phone began to keep `foxy.flashcard.signedhere` (milliseconds): a receipt older than that is matched to this phone's rows by its time instead | no | no |
| `foxy.flashcard.real` | per card (twenty at most, a hundred and twenty-eight nonces each): which of a card of software 1.20's pieces this phone knows are real, by nonce. A nonce goes in when this phone wrote the piece onto the card from the mint's own answer, or when the mint's proof read from the card verified; the list is cut down to the pieces on the card at each read that checks it. Only read to say whether the card's `Verified At` line may be said | no | which cards this phone has read, and the nonces of their pieces (not what they are worth, nor any secret) |
| `foxy.flashcard.logseen` | per card this phone owns: the four counts it last read from the card's own log (taps, sats signed for, refusals, marked runs), and when. Only read to say what the log has gained since this phone last looked | no | which cards this phone has read, and how much each had signed for by then |
| `foxy.flashcard.seen` | per card this phone owns (a card on file, `foxy.flashcard.cards`), the record MY CARDS and a card's screen "as last seen" are drawn from: when it was last read in full with this phone, what it held then in dollars (cents) and in bitcoin (sats), its unit and design, whether it was blocked or locked, the soonest date of its pieces, its software, and `handed` (when this phone found it was another phone's now, absent while it is this phone's). Written at every full read of such a card and kept for no other; dropped when the card is reset or taken off the list. Nothing is asked of a card or a mint to show it. Not the older `foxy.flashcard.reads` and `.last`, which are dropped once at launch | no | which cards you own, and what each held |
| `foxy.flashcard.swaps` | for a card that signs once for a payment: the swap each signature was asked for, as the counter its outputs were made at, their amounts and a hash of the whole. The mint takes the signature for those outputs only, so a row is the only way the signed pieces in `foxy.flashcard.taken` (or waiting on trust) can be swapped. A row is written before the card is asked, with the pieces and what the payment was for until the signature is in hand, and goes when the swap lands. For a card that makes its own change it holds the sizes of that change first and each blinded message the card made as it answers, before the signature is asked for | no | no: counters and amounts, and the pieces' secrets without a signature while one is awaited; nothing here can be spent by itself |
| `foxy.flashcard.pace` | per card this phone set a per tap limit on in dollars: the dollars, and when; and NO PIN AMOUNT, this phone's own rule on one payment without the PIN (`noPinTx`: the figure, its unit, the dollars it was typed in), which nothing else holds: not restored from the seed, gone when the card is reset or forgotten here. The card holds the limit in sats and has no price, so this phone sets the card's sats to match again when it reads the card and the price has moved | no | which cards this phone owns, and the limit on each |
| `foxy.flashcard.header` | the newest Bitcoin block header this phone has fetched for the clocks of cards of software 1.15 and on: its 80 bytes as hex (time and hash are read from them, and what is stored beside them is not believed), and when it was fetched. Fetched over Tor from two block explorers, and sent to a card only when it is later than the card's clock. A public block, and the same for everybody | no | no: a block anyone can fetch. It says only that this phone has been online since the block was made |
| `foxy.flashcard.receipts` | per card this phone owns: the receipts it has read from the card, two hundred at the most. For each payment the card signed: its number, the card's clock (from software 1.15 the time in its newest block header, and beside it the time the terminal told the card at that tap), what the pieces were worth, SHA-256 of the message the card signed, and the first output of the swap the money went into. The card keeps its last sixteen; this is where the rest are | no | no: nothing here can be spent. It says what this phone's cards paid and when, and each output can be matched to the wallet that made it by anyone shown that wallet's seed |
| `foxy.mint.spread` | when A LOT AT ONE MINT was last shown, and whether it was turned off | no | no |
| `foxy.problems` | the problem reports this phone sent (REPORT A PROBLEM, docs/PROBLEM-REPORTS.md), the newest 50: each one's case code (`c`), when it was sent (`t`), its reply secret (`k`, 32 random bytes as hex: never sent but in its own reply lookup, never shown or logged), `p` while it is pending (kept before its send, no yes heard yet: not shown, dropped a day on), and once the team replied, the reply (`r`, plain text), its day (`rd`) and whether it is still unread (`n`). For MY SUPPORT REPORTS (Build 33), what the case sent, read back from the report itself: the person's own words as they went (`w`, already cleaned by the report, at most 600 characters) and the payment it was about (`pay`: its date `t`, direction `dir`, amount `amt` in its unit and unit `u`). Each case's fields go with it: the oldest past 50 cases on the next write, a pending one a day on or at once when the collector says no, and all of them at DELETE ALL DATA. Never in a backup, never in a later report | no | the reply secrets let whoever holds them read the replies; the person's own words about a problem, and a reported payment's amount (already in history) |
| `foxy.help` | (Build 34) ASK FOXY's help threads (docs/HELP-CHAT.md): one per report sent, with its case code (`c`), when it began (`t`), what it is about (`k`), open or closed (`st`, and `cd` when closed), the number of the team's last message taken (`n`), and its lines (`l`: who, the words, a title, the team's day, whether the person has seen it, a request and what became of it). At most 50 threads of 60 lines, each line at most 1,000 characters; a thread goes a year after it was closed (or after its last line, never closed), the oldest closed first past 50, and all of them at DELETE ALL DATA. Never the case's secret (that stays in `foxy.problems`), never in a backup, never sent to the chat server or the AI | no | the person's own words about a problem, what Foxy found, and the team's answers |
| `foxy.problems.asked` | when this phone last asked whether a report was answered (seconds), so it asks at most once an hour | no | no |

*Removed:* `foxyTheme` (light or dark) was listed here. Nothing in the current
code reads or writes it; the theme is held in the app's state. `foxy.mint.motd`
held, per mint, the last NUT-06 message of the day shown; Foxy no longer reads
a mint's `motd` or draws it, so nothing writes the key now. An older install
may still hold it, and nothing reads it.

**`foxy.seed.v1` in localStorage.** The seed is the phone's, and the page
never writes words anywhere. A copy here exists only on an install from before
the keychain, or one whose keychain once refused a new seed. At
boot it goes to the phone once (`seedMigrate`), and is removed when the phone
says it has those words (written, or the same seed already saved). When the
phone holds a different seed, says the words are not a seed ("bad request"), or
no longer takes words from the page ("no migration here"), the copy is left
exactly as it is for a person to decide about, and the phone's seed is the
wallet's. On any other error it is kept and sent again at the next launch.

With no native side (a desktop browser) there is no seed at all, and the wallet
refuses to connect.

**`foxy.cashu.imported` matters more than it looks.** Reconcile and restore
decide from it whether a proof can be rebuilt from the seed. A proof not on
the list is treated as rebuildable: when the mint calls it spent, reconcile
deletes it rather than quarantining it, and an overwriting restore may drop it.
If the list is lost, imported proofs lose that protection.

**The counters, if lost without a restore.** They are the
phone's `foxy-counters.json` (below). A file that cannot be read hands nothing
out. A file that is gone makes the next mint, swap or receive reuse counters
the mint has already seen. The mint refuses — in
Nutshell's words or CDK's (MONEY.md §1) — and Foxy moves the counter of the
keyset the outputs are made on by 10, 50, then 100, trying again after each.
One session moves a keyset's counter 160 at most (`SKIP_BUDGET`), so a long
history can take several sessions to get past. A restore of typed words walks
from zero. A restore of this wallet's own seed is served only up to 1,000 past the
phone's counter, and each adoption moves that counter on, so on a lost file a
long history takes more than one scan (`SEED-HANDLING.md`, "The counters").

**A write that fails** (storage full). Writes of the proofs,
a held melt and the quarantine throw instead of being ignored; history and notes
still ignore a failure. A counter the phone could not reserve stops its request
before it goes out, so no counter is handed out twice. A pile
that could not be written after the mint answered keeps the record that brings
it back (`foxy.cashu.swaps`, `foxy.cashu.melting`, an invoice's `outputs`), and
the next connect or resume files the proofs once a write lands. `MONEY.md`,
"Storage the money paths touch", has the details.

## The native store

**Why.** WebKit gives the page 5 MB and decides for itself when a write reaches the
disk. On one phone a store at its cap let a locked swap go out with no record of it,
and that money was lost for good. The native store is a file the app owns: it says
when a write is on disk, and it has room.

**What it is.** One SQLite database (`Foxy/WebStore/NativeStore.swift`), one table of
the page's keys and values (`kv(key, form, value, sum)`), and a `meta` table (the
stage reached, always 3 for a file this version makes, the row count and the XOR of
every row's sum, a random salt, the seed's tag and, when a session read another
seed, that seed's tag, in a file START EMPTY made the id of that START EMPTY, the
last 20 launch reports). Write-ahead log, `synchronous=FULL` with `F_FULLFSYNC`, one
connection held for the life of the process on one serial queue.
`Application Support/FoxyStore/`: excluded from backups, protection
`completeUnlessOpen` on the folder and every file in it, set again at each launch;
`FoxyStore/hint` (the stage, a few digits) is readable from the first unlock, and
`FoxyStore/starting-empty` (the stage, the job's id, the seed's tag, and the old
stores' on-chain address records the new file is given) is there only while a
START EMPTY is under way. `UserDefaults` keeps
`foxy.nativeStore.seedTagPending`, the tag of a seed this build changed until the
file has taken it, and `foxy.nativeStore.unreadable`, the unreadable opens in a
row. No keychain secret goes into it, and the words an old install kept in the page
(`foxy.seed.v1`, `foxy.seed.v1.toPhone`) never cross the bridge.

**The page's side.** `Web/foxy-store.js` is loaded first, by the outer shell, and every
part of the page reads and writes through `window.FoxyStore` (getItem, setItem,
removeItem, key, length) and posts every bridge message through `FoxyStore.post`. No
other file uses `localStorage` or posts to the native side (`tests/store-doors.js`).
The page's view is given at each load by `foxy-app://wallet/.store.js` (made in
memory, served once a load); a page of the app that is not given it refuses to
start. The writes of one run of script go to native as one batch and are committed
as one transaction, in order, so after any kill the file is the first N batches,
whole. A page with no native side at all (a browser, a test with no bridge) is
plain `localStorage`.

### The one rule

> Nothing another party can act on leaves the wallet until every write made before it is durable.

Two doors, and no third way out (the page has no network of its own):

- **The native door** (`Foxy/WebStore/StoreGate.swift`). Every gated bridge message
  carries `w`, the page's last batch, and `wg`, the page's `gen`; native runs it only
  once that batch is committed, first in, first out. A gated message of any page but
  the one loaded now is refused as it arrives, and so is every gated message after a
  session is stopped until the next page loads. Free of the door: 22 actions whose effect stays in
  this phone, the store's own batches and the log line among them (THREAT-MODEL.md
  §1, "Free at the store's door"), and the haptic. If the store cannot save, every
  held and later gated action is answered with one fixed refusal, which the wallet
  reads as `unsent` (never left).
- **The screen door** (`build/wallet/98z-store-doors.js`). Every public call that
  returns a promise resolves only after `FoxyStore.settled()`; a refusal passes at
  once. Every hook that tells the app about money (23, listed there) and the
  callbacks of a payment's stages wait the same way; 19 hooks that say nothing
  payable stay synchronous, each with its reason. A payment request's code reaches
  the receive screen only after its lock row is durable (`build/app/12-receive.js`).

A kill between a write and the send after it is exact, not likely:
`tests/store-prefix.js` kills a claim, a send, a take-back and a Lightning payment at
every batch, twice (with the answer and with it lost), relaunches from the first N
batches and requires the ecash held to be exactly what the mint honours. Every
JavaScript suite runs its pages on the store's stand-in (`tests/page-store.js`,
`tests/native-store.js`), which fails a suite whose page broke the rule or wrote
WebKit's store.

### Launch

After the lock gate, the file is opened and checked whole (`Foxy/WebStore/StoreLaunch.swift`):
the log replayed, `quick_check`, every row's sum, the count and the fold. Beside it,
WebKit's old stores are read from copies ("What an older version left"). Then
`StoreStages.decide` decides (`tests/fixtures/native-store.json` holds every case,
for the Swift and the JavaScript stand-in alike):

- **A file that cannot be read** (the phone locked during the read, an I/O error) is
  never "bad": nothing is decided and the launch goes back to the lock gate; after
  three in a row it shows "Foxy could not open its stored wallet". The page is never
  started without the file.
- **A store a newer build wrote** (the file or the hint past stage 3) has its own
  stop, with no button: nothing is set aside or made.
- **An old store holding money, or one that could not be read**: the stop, "YOUR
  MONEY IS IN THE PREVIOUS VERSION", with the steps back through TestFlight and no
  button (LEAVE IT THERE where the money is only what the previous version cannot
  move out either, above). Nothing is made, set aside or written in either store, whether or not the
  file is there.
- **An old store holding only leftovers** ("What an older version left"): where the
  launch would open the page, their mints are asked first, under the words
  "Checking what the previous version of Foxy left on this phone", and the launch
  goes on with what is live written into the file, or stops as over money when an
  answer is not clear. A file that has been the wallet keeps its own stops, each
  with its button, and so does any file when the leftovers are only rows that are
  not money by the record; wherever else it would stop or wait, it does as over
  money. A file whose `leftovers` meta names the same old stores opens with nobody
  asked.
- **An old store holding on-chain address records that may still be money**, and
  nothing else that is (`Found.onchainOwed`, which on a stage-3 file covers every
  record it was not given): a new file takes them; a file that is the wallet is
  given them as a bring-in round before the page; a file whose `onchain` meta names
  the same records goes as over history. A file that has been the wallet (stage 3 reached, or its hint) keeps its own
  stops, each with its button (a damaged file, a file missing under its hint, the
  seed's two stops); while no file has been, every stop is the one money gets. A
  wait, and a newer build's stop, come first.
- **A new phone, or one whose old store holds history alone** (no file and no
  hint): the file is made at stage 3 with its hint, tagged with the seed the
  keychain's note names (or the first seed made or read), and the page runs on it
  from the first launch. The old stores' on-chain address records are written in
  the same transaction ("What an older version left"): a kill before it commits
  leaves a file below stage 3, which the next launch sets aside and makes again,
  records and all. The seed and the counters on the phone are kept as they are,
  so no counter is used twice.
- **A copy a build that moved the store made** (a file at stage 0 or 1 with no
  hint, whole or damaged): kept aside, never deleted, and a new file is made as on
  a new phone. A file at stage 2 is treated as the wallet only once it opens (stage 3 is then committed);
  until then the rule for a file that has been the wallet (stage 3 reached, or its hint) applies, as above.
- **A damaged file, or a file missing under its hint**, is never a new phone's
  empty wallet: the stop "Restore with your words" with START EMPTY. A damaged
  file is renamed `wallet.bad-<unix time>.sqlite` (its log beside it, under a forced
  mark so a kill part way finishes at the next launch) only by START EMPTY.
- **The seed.** The file keeps the tag of the seed it was made under. A launch knows
  the tag of the seed on the phone without Face ID from a keychain note written with
  every seed write and delete of this build. Another seed stops the launch
  ("seedChanged", with START EMPTY); a seed item written that the note did not see
  stops with one button, CHECK, which reads the seed once with the person's approval
  and decides. While the file is the truth, a seed read in a session that is not the
  file's is refused in the same step, the session is stopped, and the next launch
  stops too. A tag the file refused at a seed change (a full disk) is written again
  at the next read of that seed, or by the next launch when the note vouches for it.
- **The stop screen** ("Restore with your words") has one button, START EMPTY,
  behind the system's confirmation: the choice is marked beside the file, the file
  is set aside, a new empty one is made at stage 3 with the seed's tag and the old
  stores' on-chain address records with their meta, as any new file is, and the mark
  goes; a launch that finds the mark finishes the job first. After a changed seed
  the records come without their claims' counter ranges (`outputs`, `outputsMint`),
  which another seed reserved. A mark an older build wrote names no records: the new
  file takes them, without their counter ranges, from that launch's look of the old
  stores, in one transaction while it holds nothing else. The wallet opens as on a
  new phone and offers the restore.

The page is told its mode and `gen` by a document-start script, and asks for
`.store.js` (every key and value). Put away, the log is folded inside a background
task. A page whose process died is loaded again with a new `gen`, once the phone is
unlocked. ERASE removes every file set aside, and nothing else of the store.

### Bringing an old store in

The iOS app brings in only an older version's leftovers that their mints called
live, and stops over anything else ("What an older version left"); its round
carries those rows alone. The page brings in a whole old store for a phone whose
native side cannot send the person back to the previous version, and the record's
shape is fixed here for that native side. Before the page loads, in one
transaction, that side writes one row into the file:

- key `foxy.store.bringin`, value JSON text
  `{"rounds":[{"fp":"<32 hex>","at":<seconds>,"items":[["<key>","<value>"],...]}]}`;
  a record already there keeps its rounds as they were and gains one more round at
  its end;
- `items`: the old store's rows that say something of the wallet, each under the
  wallet's own name (`flash.` read as `foxy.`), leaving out empty values (an empty
  text, `[]`, `{}`, `null`, `""`, `0`), `foxy.schema`, `foxy.seed.v1`,
  `foxy.seed.v1.toPhone`, `foxy.counter.v1.sentToPhone`, every `foxy.store.` key, `foxy.store.reserve`,
  `foxy.price.last`, `foxy.price.line`, `foxy.intro.seen`, `foxy.intro.day` and
  `foxy.mint.health`, and every row the file already holds with the same value;
  sorted by the key's UTF-8 bytes. Every key and value is a JSON string of the exact
  code units the old store held (a lone surrogate written as `\uXXXX`);
- `fp`: the first 16 bytes, as hex, of SHA-256 over every one of those rows (before
  the rows the file already holds are left out), key then value, each as an 8-byte
  big-endian length of its stored bytes, one form byte (0 for UTF-8, 1 for UTF-16LE
  code units when the text has a lone surrogate) and the bytes. The same old store
  gives the same print at every launch.

The native side writes a round only when no round in the record and no
`foxy.store.broughtin` carries that print already, and leaves the old store as it
is until the page's `foxy.store.broughtin` names it. The page brings the round in
once there is a route (`build/wallet/09-bring-in.js`): a piece joins only when the
file holds it nowhere and its mint says it is unspent (NUT-07); a spent piece from
the seed is left out and said on the entry, a spent piece a restore cannot rebuild
goes to the quarantine; unclaimed tokens, locked ecash and held records join as
the same kind of row; history joins marked `brought` and is left out of the books.
A mint that does not answer, or a piece it calls pending, writes nothing; the next
route or launch tries again. The writes are one batch that removes the record and
writes `foxy.store.broughtin` with the print, so a kill leaves all of it to do or
all of it done (`tests/store-bring-in.js`). Once it is in, the app says once what
came that a person would look for (a sent token nobody has claimed, which its entry
offers back; an invoice that can still be paid or collected), and asks about the
invoices at once, as a connect does (`tests/store-leftovers.js`).

### When the store cannot save

- **The wallet's limit** is counted in the page, before anything is built, as today
  (`roomFor`, the reserve, `mustSave`): 32 MB.
- **The phone's limit** (no space, an I/O error) stalls the store: the page keeps its
  view and its writes, nothing gated leaves, a card says "Foxy cannot save on this
  phone right now, so it is sending nothing", and the commit is tried every 2 s. The
  stall is the store's, not a page's: a page loaded again while it lasts starts with
  the card up, and the first commit to land ends it for whatever page is loaded. The
  balance and the price still answer while it lasts; nothing payable does.
- **Broken** (a batch out of order, past native's ceilings of 80 MB and 24 MB a
  value, a damaged file): nothing more of that page is taken, nothing leaves, and the
  page is loaded again from the file, which is a kill at the last durable batch.


## Files and settings outside the web store

| what | where | in backups | at rest |
|---|---|---|---|
| the tag of the seed the native store was made under, and when the seed items were last written (`foxy.store.seedtag`: a fingerprint of one public key, never the words) | the keychain, this device only, no Face ID | no | `WhenUnlockedThisDeviceOnly` |
| the install marker | `Application Support/foxy.install` | **included**, on purpose | `completeUntilFirstUserAuthentication` (it holds no secret) |
| Tor's state | `Application Support/tor` | excluded | directory mode 0700 |
| the NUT-13 counters: per keyset the next counter, `{keysetId: next}`, one entry per derivation path (a `00` keyset's under the first id stored for its index), 256 keysets at most | `Application Support/foxy-counters.json` | excluded, set again after every write | `completeUntilFirstUserAuthentication` |
| the counters of a seed replaced or wiped, kept for manual recovery, named with that seed's tag (or `unknown`); read only to bring them back when the same seed comes back (`SEED-ADOPT-ORDER.md`) | `Application Support/foxy-counters.replaced.<unix time>.<tag>.json` (older builds: no tag) | excluded | as above |
| the next index a payment request's lock key is derived at (NUT-13's P2PK path, `{"next": n}`), and a mint quote's NUT-20 key (`"quote"`, Build 33) | `Application Support/foxy-p2pk.json` | excluded, set again after every write | `completeUntilFirstUserAuthentication` |
| the same, for a seed replaced or wiped, named as the counters are; brought back the same way | `Application Support/foxy-p2pk.replaced.<unix time>.<tag>.json` (older builds: no tag) | excluded | as above |
| which seed the counter, lock-key and reach files count for, and the counter and lock-key files as this build last left them, `{"files": {name: fingerprint}, "seed": "<tag>"}` (the seed's tag, a hash of one public key; a fingerprint is a hash, a size and a time; `SEED-ADOPT-ORDER.md`) | `Application Support/foxy-counters-seed.json` | excluded, set again after every write | `completeUntilFirstUserAuthentication` |
| how far the old seed was read, moved out of the way while a seed is replaced, put back if it is not | `Application Support/foxy-reach.parked.<tag>.json` | excluded | as above |
| the page and scripts | the app bundle's `Web/` (read-only, signed with the app); `Library/Caches/web/` only in a Debug build with a local card picture, and an earlier build's copy there is deleted | — | code only, no wallet data |
| the last run's diary: the lines a bug report rests on, from a fixed list, redacted, at most 3,000, saved as it goes in every build, Release included, and read back and deleted at the next launch (`FieldLog`) | `Library/Caches/foxy-lastrun.log` | excluded | `completeUnlessOpen` |
| last Tor transport that worked, and how long a bridge is remembered (`foxy.tor.transport`, `.since`) | `UserDefaults` | — | — |
| how the seed is kept, `device` or `none` (`foxy.seed.protection`, `SEED-HANDLING.md`); absent means `device` | `UserDefaults` | — | — |
| whether `seedMigrate` may still write words from the page (`foxy.seedMigrate.closed`, `SeedMigrationWindow`); closed, it still compares them with a saved seed | `UserDefaults` | — | — |
| whether the page's counters were imported (`foxy.counters.imported`): `countersImport` answers once per install | `UserDefaults` | — | — |

**`foxy-counters.json`** (`Foxy/Keychain/CounterStore.swift`; the only
counters). This file decides which counters are handed
out: the page's `foxy.counter.v1` comes across once (`countersImport`), each
keyset at the larger of the two, cut to the keyset version's last counter,
except where the phone had no seed and made a new one at that boot: counters
with no seed belonged to a seed that is gone. The phone answers `countersImport`
once per install and records it in UserDefaults, `foxy.counters.imported`; a
second import is "counters were already imported". An install that has never had the file, new or from before it existed, starts
with no counters; reading writes nothing, and the first write makes the folder
and the file.

It is keyed by keyset id, with one entry per derivation path: NUT-13 derives a `00` keyset from `id mod (2^31 − 1)`, so an entry for a
`00` keyset is keyed by the first id stored for that index, and every other id
with the same index reads and moves that entry. A `01` keyset is keyed by its
id. A file written before, with two ids of one index, is merged at the larger
value when it is read, and written back merged with the next change. At most
256 keysets are kept ("too many keysets"). Every change is written whole to a
temporary file in the same folder, flushed to the disk with `F_FULLFSYNC`, and
renamed over the file before a range is handed out, so a power loss leaves the
old file or the new one and never an older one. A counter is never
lowered, and moves up only a little at a time (`SEED-HANDLING.md`, the bridge's
seed actions). A file that cannot be read stops every reservation rather than
starting again from zero. It is not secret, and the seed restores it as it
restores `foxy.counter.v1`. The counters belong to the seed in use: when that
seed is replaced, deleted or wiped, the file is renamed to
`foxy-counters.replaced.<unix time>.<tag>.json` (the seed's tag, or `unknown`)
and the next reservation starts from an empty file, or from the highest of that
seed's own set-aside counters when the same seed comes back. A new seed made where counters exist with no seed also sets them
aside.

**`foxy-p2pk.json`**. `{"next": n}`: the next
index a payment request's lock key is derived at, on NUT-13's P2PK path
(`Foxy/Keychain/P2PK.swift`, `SEED-HANDLING.md`). Written the same way — whole,
flushed, renamed, before the keys it records are answered — and set aside under
the same stamp as the counters when the seed changes, because under a new seed
every index gives a different key.

Beside `next`, `"quote"` (Build 33): the next index a mint quote's NUT-20 key is
derived at, on its own path (`m/129373'/30'/0'/0'/{index}`, `P2PK.Use.quote`).
Counted apart from the lock keys, with no daily pace and no 20,000: an invoice a
minute on an open receive screen never spends the lock keys' budget, and runs to
2^31 − 1, past which an invoice gets a random key. Absent, the lock keys' `next`
stands for it. An older Foxy reads `next` alone; one that writes the file back
drops `"quote"`, and quote keys then start again at the lock keys' `next` (two
invoices the mint can link, no money). Set aside and brought back with `next`.

**`foxy-counters-seed.json`**. `{"files": {…}, "seed": "<tag>"}`: the tag of
the seed the counter, lock-key and reach files count for (`StoreSeedTag.tag`,
16 hex characters of a hash of one public key; no secret), and the counter and
lock-key files as this build last left them (a SHA-256 of the bytes, the size
and the modification time each), written again ahead of every write of either,
naming the file as it will land (its temporary file's fingerprint, which the
rename keeps), so every file this build leaves is one the record names. Every
counter action checks it first and sets another seed's files aside before
anything is derived; files changed since the record were counted by an older
build for the seed saved now and are kept for it; a seed change writes the new
tag only after the old files are gone, so a kill between a seed's write and the
set-aside never counts the new seed on from the old seed's counters
(`SEED-ADOPT-ORDER.md`). Written the same way as the counters; never deleted.

It is a **file of its own and not an entry in `foxy-counters.json`**, and that
is deliberate: `CounterStore.parse` refuses the whole counter file when a key is
not a keyset id, because dropping an entry it did not understand would take that
keyset's counter back to zero. An older Foxy installed over this one would find
a `"p2pk"` key there, refuse the file, and hand out no counter at all — a wallet
that cannot make an output. A file it has never heard of it simply does not
open. A file that is there and cannot be read stops every lock key rather than
starting again from zero, for the same reason the counters do: a request whose
lock this phone cannot open destroys whatever is paid to it. Keys this build
does not know are left alone rather than refused — `next` is the only value that
must not go backwards, and it is the one that is read.

## How it is protected

The review found that nothing excluded the web store from backups and that no
file protection was set anywhere in the project. A copy of the seed left the
phone on every backup.

Both are now set explicitly on every launch, on `Library/WebKit` and
everything under it, before the web view is built (`protectWebStore()` in
`FoxyWebView.swift`):

- **excluded from iCloud and iTunes backups** (`isExcludedFromBackup`)
- **file protection `completeUnlessOpen`** — unreadable while the device is
  locked, except across a lock that happens with the file already open; except
  WebKit's `salt` files, which are `completeUntilFirstUserAuthentication`. A salt
  WebKit cannot read it replaces, and every store's folder name changes with it
  (above, "Where it is"). The salt is not the wallet's and says nothing of it.

The log line at launch:

    [foxy] web store excluded from backups, protection completeUnlessOpen (WebKit's salt: until first unlock)

The page's old `seedRead` and `seedWrite`, which the rules below once
described, no longer exist; native reads and writes the seed itself
(`SEED-HANDLING.md`), and the page asks only `seedStatus` and `seedCreate` at
boot. The rules still hold of native.

The seed is in the keychain, and the rules for reading and writing it are:

- **A failed read is not "no seed".** The keychain answers found, absent, or
  failed. A failed read is asked again after one second and after three. If
  it still fails, nothing is generated and connecting to a mint refuses, with a
  message naming the keychain.
- **A saved seed is never replaced unasked.** `seedCreate` and `seedMigrate`
  never replace a saved seed; only adopting typed words does, after a yes to
  "Replace this wallet's seed?". Nothing is written when the keychain cannot be read, and every
  write is read back.
- **The seed exists before the first proof.** It is made on the phone
  (`seedCreate`) once the keychain has answered that it holds none, at first
  launch, and at the latest when the wallet first connects to a mint. A wallet is
  never built with random secrets.

**Still true, and the reason a PIN is in scope:** the proofs are in the web
store, not the keychain. They do not leave the phone and are unreadable while
it is locked, but anyone with the unlocked device and forensic tooling can read
them. The PIN gates the app; it encrypts nothing.

## Backups, reinstall and restore

Keychain items outlive app deletion. At launch, before the page is loaded,
`forgetSeedIfReinstalled()` looks for the install marker. With no marker, the
marker is written first and read back; only once it is on disk are both
seed items (`foxy.seed.v2`, behind Face ID, and the older `foxy.seed.v1`) with
the note `foxy.seed.v2.held`, the approved hosts (`foxy.hosts.approved`, `foxy.hosts.carried`) and the Orbot key
(`foxy.orbot.token`) deleted. Deleting reads nothing, so it asks for no Face ID.

A marker that cannot be written, or is not there when it is looked for again,
deletes nothing: the keychain is left as it is, the log says so, and the next
launch looks again. The seed used to be deleted first and the marker written
after, with any error swallowed; a first write that failed (a full phone) left
no marker, and the next launch deleted the seed of a wallet in use. The
marker holds no secret, so it is written readable from the first unlock after
a restart (`completeUntilFirstUserAuthentication`).

- **A reinstall** removes the marker with the app, so the old seed is removed.
  Restore with the old words brings the balance back.
- **A backup restored to the same phone** brings back the marker and the seed,
  so the seed is kept. The proofs are not in the backup; restore with the words
  finds them.
- **A backup restored to a different phone** brings the marker but not the
  seed. It starts as a new wallet on the file ("Launch", above).
- **The counter file** goes with the app on a reinstall and is not in backups, so
  a restore of the words, not the file, brings the counters back.

The marker is included in backups on purpose. When it was excluded, a
same-phone restore looked like a reinstall: the seed came back, the marker did
not, and the seed was deleted with the proofs already gone. An existing marker
is moved back into backups on launch.

**Not yet tested on a real phone.** `DEVICE-TESTS.md` §7.

## Migration

Keys were `flash.*` in early versions. `SCHEMA_STEPS` step 1 (above) moves any
`flash.*` key to `foxy.*` before anything reads storage, once, and is
idempotent.

**Onto the phone** (`nativeReady` in
`build/wallet/03-seed-counters-logs.js`). Once per page load, at boot (after
the PIN, before any mint work) and before any connect, restore or reservation,
in this order:

1. Words in `foxy.seed.v1` go to the phone with `seedMigrate`, first, so a phone
   with no seed takes them rather than making a new one. The answers are above
   ("`foxy.seed.v1` in localStorage"); `foxy.seed.v1.toPhone` records a final
   one. A fresh install, with nothing here, never asks.
2. `seedStatus`, and `seedCreate` only when the phone has no seed. If words here
   did not reach the phone because of an error and it has no seed, nothing is
   made and connect refuses until they do.
3. `foxy.counter.v1` goes to the phone with `countersImport`, once per text of
   it (`foxy.counter.v1.sentToPhone`), and is never written again. The phone
   takes one import per install (`foxy.counters.imported`) and answers any later
   one "counters were already imported".

**The keychain and the counter file across the move.** The keychain items
(`foxy.seed.v1`, `foxy.seed.v2`, `foxy.seed.v2.held`) are read as they are;
nothing native is converted. `foxy-counters.json` starts empty and takes the
page's counters in step 3. `seedMigrate` answers only in its one-time window, on
an install that had page storage before this launch (`SeedMigrationWindow`).
`DEVICE-TESTS.md` §15 checks a funded wallet across the move.

## What a wipe removes

`wipeDevice()` asks the phone first (`seedWipe`): after iOS's Delete alert it
deletes the seed, sets `foxy-counters.json` aside, drops any typed words held
natively and makes a new seed on the phone. Only then does the page delete every
`foxy.*` key in localStorage: proofs at every mint, the stale counters, quotes,
held melts, quarantine, the out-token, history, audit trail, the money journal and the archive, notes, contacts,
the mint list, the last price and the price line, the PIN and its count, the
backed-up flag, any older install's words and the migration stamps. A No in the
alert erases nothing. The app then connects to the default mint. There is no
undo. If the old words were not written down, the money is gone.

A wipe leaves `foxy.orbot.token` in the keychain, the install marker and Tor's
state. It removes the native store's files set aside (`wallet.bad-*`, `wallet.orphan-*`):
each is a whole copy of a wallet, and the seed they were made under is gone with the
wipe; the store's log is folded first. The store itself takes the page's removals as
it takes any write.
