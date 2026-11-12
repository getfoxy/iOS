# STORAGE.md — every key, what it holds, what survives

The wallet keeps things in four places. Nothing is on a server.

- **The iOS keychain** — the seed, Orbot's access key and the hosts the person
  allowed.
- **WKWebView `localStorage`**, under a `foxy.` prefix — proofs, history and
  everything else below — and, from this build, **the native store**
  (`Application Support/FoxyStore/wallet.sqlite`), which holds the same keys and
  values and is moved onto in three stages ("The native store", below). Neither
  changes what is stored: only where the bytes live and how a write becomes
  durable.
- **Files in the app container** — the install marker, Tor's state, and the
  NUT-13 counters (`foxy-counters.json`).
- **`UserDefaults`** — which Tor transport last connected (`foxy.tor.transport`
  and its `.since`), how the seed is kept (`foxy.seed.protection`), two
  one-time flags (`foxy.seedMigrate.closed`, `foxy.counters.imported`), the
  storage check's record (`foxy.webStore.moved`, `.taken`, `.mark`, `.pending`,
  `.lastCheck`, `.failures`, below), and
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
| `foxy.wake.token`, `foxy.wake.secret`, `foxy.wake.told` | written only by an earlier test build; deleted early in every launch and never read (`RetiredKeys.swift`) | no | nothing |

All of them are generic-password items under service `io.getfoxi.foxy`,
accessible `kSecAttrAccessibleWhenUnlockedThisDeviceOnly`: unreadable while the
phone is locked, never moved to another device or to iCloud Keychain. The seed
item behind Face ID also needs the person (`.userPresence`).

## localStorage

**Where it is.** WebKit keeps a page's localStorage by the page's origin, in
`Library/WebKit/…/<hash>/<hash>/LocalStorage/localstorage.sqlite3`, the folder
names salted hashes of the origin. The page is served at `foxy-app://wallet`
(`Foxy/WebStore/WebSchemeHandler.swift`), a fixed name; it was `file://` before.
After one install the page once opened an empty store under a new folder name
while the whole wallet sat beside it under the old one, for the same origin. The
likeliest cause is WebKit's `salt` file: unreadable while the phone was locked
(it had `completeUnlessOpen` like the rest of the store), WebKit deletes it and
makes another, and every folder name changes. The salt is now kept readable after
the first unlock (below), but the check does not depend on the cause:

**The storage check** (`Foxy/WebStore/WebStore.swift`, at every launch before the
page runs). A blank page at `foxy-app://wallet` asks the page's store two
things: does it carry this install's mark, and how many of the wallet's keys
hold something (every `foxy.` or `flash.` key but `foxy.schema` and the two
records of one-time moves, with a value that is not empty, `[]`, `{}`, `null`,
`""` or `0`: the page's own reinstall test). Meanwhile every store under
`Library/WebKit` is read from a copy, its database and write-ahead log cloned
into `tmp/` and opened there, and counted the same way. Then:

- the store carries the mark, or holds money or history (a proof pile, the
  log, words): it is the page's store, and is marked if it was not. A store
  holding only settings (the intro seen, say) is not kept for that: it is
  treated as an empty one, and a copy writes over it;
- before the move is settled, the store the page was using at `file://` (below)
  holds money or history and was read: it is copied in, even when another store
  on the phone could not be read, unless a store carrying this install's mark
  is on the phone;
- it is empty and a store on the phone could not be read: nothing is decided
  or recorded, and the page is not started (below);
- it is empty: the best store this install may take is copied in whole, key by
  key, read back, and marked. Before the move to `foxy-app://wallet` is settled
  that is the store the page was using at `file://`, when it holds money or
  history: WebKit names an origin's folder `<h>/<h>`, `h` the SHA-256 of the
  origin's text (`file://`) and the 8-byte `salt` file beside the folders, in
  URL-safe base64 with no padding, so the folder is computed, not guessed.
  Otherwise, and before the move, any store on the phone; after the move, only
  a store carrying the mark (the page's own store from before a re-keying), and
  never one taken before. Best is a store carrying the mark, the newest of them
  (the page's own from before a re-keying, which beats the older store it was
  copied from, before the move settles as after: copying that one again would
  bring back what was spent since). Among unmarked stores best is the one
  holding money or history, then the
  most keys (the fullest: a store opened empty and restored into is newer than
  the wallet it lost and holds a fraction of it), then the newest, then the
  largest. Any other store it could have taken that holds money or history is
  named in the log and left as it is;
- nothing to take: the empty store is marked and the page starts, a fresh
  install.

Nothing is recorded as settled at the check that copies or marks: WebKit writes
the store to disk later, in another process, and an app that ends first leaves
an empty, unmarked store. The store copied from is kept as `foxy.webStore.pending`;
the next launch that finds the mark in the page's store records the move as
settled (`foxy.webStore.moved`) and that store as taken. Until then an empty
store is simply copied into again.

At every launch, a store outside the page's own that holds money or history and
was changed after the last launch's check (`foxy.webStore.lastCheck`), such as
the `file://` store an older Foxy used in between, is named in the log, loudly,
and left as it is.

While a copy is under way the mark reads `copying:` and the mark, so a copy cut
off part way (the app or the page's process ended) is seen at the next check,
cleared and made again, and never kept as a wallet: with no store left to copy
it from, the check waits rather than keep it. `foxy.webStore.copying` says such
a copy may be in the page's store (a copy started and not answered, or one
seen part way), and the page is never opened on it as it is (below). Nothing is merged and
nothing is deleted. Values are read as WebKit writes
them, a blob of UTF-16 code units, little-endian, or as text. The mark is
`foxy-store-mark`, a random value kept in `UserDefaults` as `foxy.webStore.mark`;
it is not under `foxy.`, so the wallet's erase leaves it and an erased wallet is
not refilled. `foxy.webStore.moved` says the move is settled, and
`foxy.webStore.taken` lists the stores taken, by their folder under
`Library/WebKit`, which does not change when the app's folder moves. The log
says which store was taken and why:

    [foxy] web store: 2 store(s) on the phone, 1 holding money or history; the move to foxy-app://wallet is not settled yet
    [foxy] web store: the page used WebsiteData/Default/AbCdEfGh…/AbCdEfGh… at file://
    [foxy] web store: took 57 items into foxy-app://wallet from WebsiteData/Default/AbCdEfGh…/AbCdEfGh… (origin file, 57 items, 49 keys of the wallet, 6 proof piles, 8203 KB, modified 2026-10-22T18:03:00Z): the page's store at foxy-app://wallet is new and empty, and this is the store the page was using at file:// (named by WebKit's salt)
    [foxy] web store: the page's store is this install's own (49 keys of the wallet)
    [foxy] web store: the copy from WebsiteData/Default/AbCdEfGh…/AbCdEfGh… is on disk: that store is taken

A copy that fails is taken back and the page is not started ("Foxy could not open
its stored wallet"); the next launch tries again. The second time the message
says that a third failure opens Foxy without it; from the third failed check in
a row (`foxy.webStore.failures`) the page starts on its own store as it is, with
nothing recorded and every store left on the phone, and each launch checks
again, so a damaged store never locks the person out. After that
(`foxy.webStore.asIs`) nothing is marked or settled until a copy is made, or
until nothing on the phone could still be carried in: a page opened on a
near-empty store would otherwise settle the move on it, and the old wallet
could never be taken. The one exception to opening as it is: a store holding a
copy cut off part way is never opened on (`foxy.webStore.copying`); Foxy says
it could not finish carrying the wallet over. The check's page ending (its
process died) counts as a failed check, and starts the check again twice a
launch at most. While the phone is locked
the page waits for the unlock (from the unlock's notice, or from Foxy coming
back to the front unlocked, which a suspended app sees when it missed the
notice), and a check the lock interrupts decides nothing
and is made again after it. A database WebKit made with no table in it holds
nothing; one that cannot be opened or read is a store that could not be read.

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
| `foxy.cashu.imported` | secrets of proofs that arrived by import, pruned to proofs still held | no — and without it imported proofs look rebuildable (below) | which proofs are foreign |
| `foxy.counter.v1` | a stale copy: per keyset, the counters an older build kept. The counters are the phone's (`foxy-counters.json`, below); this went to the phone once (`countersImport`) and is never written again | the phone's counters, yes — adopting a restore sets each to at least the last one the mint signed | no |
| `foxy.counter.v1.sentToPhone` | `{ at, sent }`: the text of `foxy.counter.v1` the phone has, so it is not sent again; a copy that changed since is. A stamp that holds only a time, from an older version, is sent once more | no | no |
| `foxy.counter.v1.replaced.<time>` | the counters of a seed an older build replaced by restoring different words, set aside for manual recovery; nothing reads it back, and nothing writes it now (the phone sets counters aside itself) | no | no |
| `foxy.cashu.mint` | the mint currently in use | no — a fresh install uses `mint.minibits.cash/Bitcoin` | which mint you use |
| `foxy.cashu.mints` | every mint this device has connected to | no — and a restore only looks at mints the app knows | which mints you use |
| `foxy.cashu.mints.used` | the same, never pruned: switching back to one does not scan the seed there | no | which mints you use |
| `foxy.cashu.mints.chosen` | the mints the person chose, as `canonicalMint` writes them: the phone's own, every one a connect saved it on, every one passed through the lock for adding a mint; not a visit's. Seeded once from `foxy.cashu.mints` and `foxy.cashu.mint`; a mint dropped from the list leaves it. A mint not in it and not shipped asks the lock before it is added (MONEY.md §16) | no — a phone without it seeds it again from its list | which mints you use |
| `foxy.cashu.mints.hidden` | the mints the keeper removed from the list (SWITCH MINT's bin), as `canonicalMint` writes them. Keeps a shipped mint off every list and off the phone, through any visit, until it is chosen again through the gate or money lands in its pile; any pieces left there (too little to move) stay in their own pile, untouched, and HISTORY's mint list shows them under REMOVED. A restore from words empties it, putting every removed mint back on the list (MONEY.md §16) | no — lost, a removed shipped mint shows again; nothing is lost | which mints you stopped using |
| `foxy.cashu.mints.returned` | removed mints that money came back to (a take-back or a receive landing in the pile), as `canonicalMint` writes them: on the list again as a visited mint is, and not the phone's own, a shipped one too, until chosen through the gate, which drops it from here; a restore from words empties it | no — lost, a shipped one counts as the phone's again | which mints you stopped using |
| `foxy.cashu.mint.nodes` | each mint's Lightning node key, read from invoices it made, to tell its own invoices | no | which mints you use |
| `foxy.cashu.token.watch` | tokens watched until redeemed: fingerprints (Ys), amount (`sats`, and `unit` with `amount` in that unit), mint, when the watch began, whether the token was made with no swap, a day's deadline; never the token | no | that you sent a token, and its amount |
| `foxy.cashu.quotes` | invoices issued, not yet claimed (50 at most), each with its `unit` (`sat`, or `usd` in cents; none means sats). A swap's invoice also carries the swap's id (`swap`) and the mint's rate (`mintRate`); the invoice's payment hash (`payHash`), which goes onto the history entry when it is claimed; for a signed quote (NUT-20), the one-time key the mint wants the claim signed with; once a claim has been attempted, the counter ranges it reserved (`outputs`, `outputsMint`) | no | amounts; **a paid, signed quote is claimable only with its key** |
| `foxy.cashu.quotes.old` | unpaid invoices pushed past the 50-invoice list (500 at most); the sweep asks about 25 a pass, least recently checked first, and drops one only on the mint's answer. Carries `outputs` like the list | no | amounts |
| `foxy.cashu.melting` | proofs handed to a melt still routing, its `unit` (the unit of the proofs, the amount, the reserve and the change; none means sats), a swap's id and rate when it is one leg of a swap between units (and `changeOnMelt` when it was paid over its need, the rest to come back as change), the invoice, the counter ranges reserved for its change, the split's input fee (`splitFee`), and the lightning address it was fetched for, if any. Holds written before the ranges were kept have `counters` instead — the snapshot taken just before the melt — from which the melt's one change range is worked out | no — the mint settles it on the next connect or resume | **money in flight**; the address says who you paid |
| `foxy.cashu.swaps` | swaps whose answer has not arrived: per swap its kind (`receive`, `reclaim`, `import`, `send`, `split`), mint, unit, time, the incoming amount, `freeInputs` when the piece was checked unspent as the Tor window closed and left in the pile, for a pile merge `leaving` (false until the write made as its request leaves, true from it), the counter ranges its outputs were reserved at (50 at most), and what those outputs must add up to before any is added — for a receive, reclaim or import the amount less its input fee (`expect`); for a send or split the pile proofs it was handed (`inputs`: secret, amount, keyset id, no signature), which the mint is asked about. Written as the counters are reserved, before the request; cleared on the answer, on a refusal, or once `recoverSwaps` has restored ranges that match; kept, with a log line, when they do not | the proofs, yes — this is what lets them come back without one | no signatures, so nothing spendable; for a send or split the input secrets, which name those proofs to the mint as the pile already does; amounts and which mint |
| `foxy.cashu.quarantine` | proofs the mint called spent that cannot be re-derived; entries in another unit carry `unit` and go back to that unit's pile | no — they are here *because* they cannot be | **possibly money** |
| `foxy.cashu.outtoken` | the last token made, not yet handed over, with its `unit` (and for usd its `amount` in cents, `sats` 0); `swapped` if it took a swap to make, `reminded` once the launch note about it was shown | no | **bearer money** |
| `foxy.cashu.unitswap` | swaps between the two units at one mint still under way (50 at most): per swap its id, when, the mint, `from` and `to`, what leaves (`total`, `amount`, `fee`, in the FROM unit), what arrives (`get`, in the TO unit), the mint's rate, the two quotes, and which legs have landed (`meltLeg`, `mintLeg`). Not how a swap is recovered — that is its held melt and its invoice record, each carrying the unit and the swap's id — but which two belong together, for the held amount and the rows. Dropped once both legs have landed, or when the payment did not go | no | amounts, the mint's rate |
| `foxy.cashu.move` | a transfer between mints, mid-flight, with the destination quote's NUT-20 key if it has one, and the counter ranges a claim of it reserved (`outputs`, `outputsMint`) until that claim is saved | no | amounts; **money until claimed** |
| `foxy.cashu.onchain` | addresses the mint made for this wallet to be paid into, each with the quote's NUT-20 key the claim must be signed with, what the mint has already issued against it, and the counter ranges a claim reserved (`outputs`, `outputsMint`). Every record is kept: the key is random and in the record alone, and an address can be paid at any time. A record past its first week that the mint has answered about, with nothing owed and nothing issued that the wallet has not got, keeps only `quote`, `mint`, `privkey`, `address`, `at`, `shown`, `checked`, `seenAt`, `paid`, `issued` and `seenIssued` (at most about 500 bytes). A mint with 50 addresses on file that were never paid gets no new one: RECEIVE shows the newest again (`shown`) once the mint says it is still unpaid. So the list is at most 50 unpaid records per mint plus one per address that was paid | no | amounts, addresses; **money until claimed** |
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
| `foxy.req.unclaimed` | **ecash that has arrived and is not swapped in yet**, per payment request: the token, its amount, its `unit` (`sat`), and when it landed. A payment locked to this phone is written here before anything is attempted with it, and cleared only once it is really in the wallet. Everything after that write can fail and the money is still findable; before it, nothing could — a payment went missing that way once, while a delayed redeem sat in a `setTimeout`. The redeem now runs the moment the payment lands, so what is usually here is a swap that failed and is waiting for the next connect. `balanceSats` counts what is here, because it is money: locked to a key only this phone holds | no — these are bearer proofs, and the lock key below is what opens them | **bearer money** |
| `foxy.req.lockkeys` | per payment request, `{i, pub}`: the index the phone derived its P2PK lock key at (NUT-13's path, `SEED-HANDLING.md`) and the public key that went into the request. **No private key** — that comes from the phone (`p2pkKey`) when there is ecash to open, and the public key is compared with the row's before it is used. Rows from an earlier version are `{key, at}`, a random private key, and go on working for ever: a random key has no index to convert it to, so there is no migration step and there cannot be one. The lock is found by the lock itself as well as by request id, and when no row names it the phone walks the path — which is how a payment that arrived can be claimed on another device from the twelve words alone | no | the index and public half only; the money is opened by the seed |
| `foxy.req.lockpool` | lock keys the phone derived ahead of time, `[{i, pub}]`, because `paymentRequest` is synchronous and cannot wait for it. A request takes one off the front; an empty pool means the request goes out **unlocked**, never with a random key | no | no |
| `foxy.req.open` | the payment requests open on this phone, per request id `{sats, unit, mint, at, purpose}` (`unit` is `sat`: Foxy asks in sats), kept an hour so a reload does not make the phone forget a request it issued while the key that opens its ecash is stored | no | which mint you receive at |
| `foxy.req.handedon` | the secrets of proofs this phone has handed on from an unclaimed payment (200 at most), so one payment is never handed to two people; a write that fails is an error, not ignored | no | no |
| `foxy.tap.auto` | `on` or `off`: BLUETOOTH TAP, whether an invoice screen arms itself for tap to pay. Absent means on | no | no |
| `foxy.tap.paid` | the offers this phone has paid by tap in the last day (30 at most), so an offer paid is not paid again by a second tap | no | that you paid, and which offer |
| `foxy.rail.default` | which network a receive screen opens on — LIGHTNING unless the person has picked otherwise | no | no |
| `foxy.secure.choice` | how the wallet is protected, written beside the phone's own answer (`chooseProtection`); the phone's answer is the one that decides | no | no |
| `foxy.secure.asked` | when the SECURE FOXY card was shown (once, after money first arrived) | no | no |
| `foxy.split.pending` | a bill being collected from several people, with its `unit` (`sat`: bills are collected in sats) | no | amounts, names |
| `foxy.store.bringin` | from stage 2 only, written by native at the launch ("Launch", below): what an old store back without its tombstone held under the same words and the file did not hold alike, `{rounds: [{fp, at, items: [[key, value]]}]}`, one round for each time it came back. Removed by the batch that brings it in (09-bring-in.js) | no | **yes**: another version's wallet rows, its pieces and tokens among them |
| `foxy.store.broughtin` | from stage 2 only: `{fp, at}`, the print of the old store last brought in, written in the same batch that brings it in. The launch reads it to write the old store's tombstone again | no | no |
| `foxy.store.broughtleft` | from stage 2 only: what a bring-in kept aside rather than write over this wallet's own (a value under a name both held, a record holding a piece this wallet held already), by round and key. Kept until the wallet is erased | no | can hold another version's tokens |
| `foxy.wallet.hold` | what the person said they want to hold at a mint with dollars and bitcoin: `dollars`, `bitcoin` or `both`; absent until asked, and never asked at a one-unit mint | no | no |
| `foxy.wallet.recv` | the unit a receive starts in, `sat` or `usd`; `''` (or absent) when the CURRENCY screen should ask. The last unit a receive used, or the one the WALLET chip was changed to | no | no |
| `foxy.wallet.send` | the same for a send. A switch made for the person because the other balance was short does not change it | no | no |
| `foxy.cashu.log` | transaction history (500 entries at most). A row brought in from another version of Foxy is marked `brought` and is left out of the books; the entry the bring-in wrote for each mint and unit carries the sum. A Lightning send carries the preimage the mint gave (`preimage`), where it gave one; a Lightning receive carries its invoice's payment hash (`payHash`). A row in another unit has `unit`, `amount` and `feeAmount` in that unit and `sats`, `feeSats` at 0; a leg of a swap between units has `kind: 'swap'`, the swap's id (`swap`) and the mint's rate (`mintRate`). A shop collection's row of an earlier build (`cid: 'shop'`) keeps its order list and collaborators (`shop.list`, `shop.ids`) ninety days, then only its totals (08g-shop-left.js) | no | full activity |
| `foxy.cashu.audit` | what payments consumed and produced, newest first, 500 at most. **The last 100 in full** (and never more than a megabyte in full): amount, secret, signature, keyset. **The 400 before them as receipts**: when, where, how much, the payment's id, the counts, and the public value of each piece that left (`ys`), with no secret in them. Every send keeps those public values from the start. A sent token's proofs are dropped once it is claimed, except a token locked to one key (`lockedTo`): its pieces stay, and once the mint says they are spent the signature they were spent with is kept beside them (`spent`), until the person deletes that receipt on the payment's screen. All of it goes with the history | no | **live change, and an unclaimed sent token's proofs**; who was paid, for a locked payment's receipt |
| `foxy.txmeta` | notes on payments, and each ecash send's token (300 entries at most). Once the mint reports it claimed the text moves from `token` to `kept` (and a receiver's change for a payer to `changeToken`), so SHOW QR and SHARE TOKEN still work; kept copies are trimmed oldest first past 1.5 MB, an unclaimed `token` never. A card top-up's note (`to: 'card'`) keeps its `token` until every piece is in that card's file (`cardLoadOnFile`) or, after a connect, the mint says every piece is spent (`cardLoadsSpent`: at most once an hour a mint, 400 Ys a request, on a circuit of its own); either way the text moves to `kept`, and a load whose change is still owed keeps it. A token in another unit says so (`unit`; none means sats). The notes go with the history | no | whatever they wrote; **bearer money** until redeemed |
| `foxy.contacts` | saved names and Lightning addresses (50 at most); a contact that is a Cashu ID also has its two public keys and, from a version 2 string, the ID key's signature binding them (`cid: {id, nostr, sig}`) | no | who you pay |
| `foxy.cid.outbox` | what this phone sent to a contact's Cashu ID (`CASHU-ID.md`): the token, locked by NUT-28 to the contact's blinded ID with a locktime and this phone's blinded refund key, one of its E, the refund key, its index and its lock-key row, this phone's ID and from-tag where its ID is in use, when a relay first and last took it, whether it was collected or came back, and when its copy to this seed's recovery key is due and went. Written as money is; a row done with goes a week later | from its copy: a restore reads back the copy each payment sent to the recovery key once a relay took it, one to thirty minutes later, and rebuilds the row (`CASHU-ID.md`, Restoring); a payment whose copy had not gone yet is not | **yes**: tokens only the contact can open before the locktime, and this phone after; who you paid |
| `foxy.cid.inbox` | payments to this phone's Cashu ID at a mint it uses that arrived when they could not be taken yet (no route, the mint's keys to fetch), as they came, each with its mint and the time it goes, a day before its locktime (50 and a megabyte at most) | no | **yes**: locked to this phone's blinded ID, opened only by the phone's signature |
| `foxy.cid.offers` | payments to this phone's Cashu ID at a mint it does not use waiting for their receiver's answer (BRING IT HOME, KEEP IT THERE, SEND IT BACK), or too small to be worth bringing home, as they came, with the mint, the amount, the payer's name where it was proved and its ID where SEND IT BACK can reach it, and the way home as it was quoted (10 and a quarter of a megabyte at most, each until a day before its locktime). Written as money is | no | **yes**: as the inbox; and which mints have sent you money |
| `foxy.cid.choice.<host>` | the answer the card's tick remembered for payments to the Cashu ID at that mint: `home`, `keep` or `back`; listed and forgotten under SETTINGS > OTHER MINTS | no | which mints have sent you money, and what you do with it |
| `foxy.cid.foreign` | when, in the last hour, a delivery made this phone ask a mint it does not use anything: five an hour at most | no | that money came from other mints |
| `foxy.cid.brought` | the mints this phone visited only to bring a Cashu ID payment home or send one back (50 at most): still not mints it uses, though the visit put them in its lists. KEEP IT THERE takes a mint off it | no | which mints have sent you money |
| `foxy.cid.recover` | when this phone's words were restored: for a week after, it reads back the copies on its recovery key | no | that you restored |
| `foxy.cid.heard` | the last UTC day (a day number) a listen on this phone's Cashu ID drop boxes finished (the relay ended every REQ): the next listen asks the days since and today, never a finished day again (`CASHU-ID.md`, The drop boxes) | no | that this phone listened that day |
| `foxy.cid.any` | the ANY WALLET codes shown in the last year (960 at most, the oldest dropped): each one's 4-byte id (hex), when it was made and the UTC day the relays last ended its REQs; the key is worked out from the id, none is stored | no: a restore listens for no code shown before it (`CASHU-ID.md`, What a restore loses) | that you showed ANY WALLET codes, and when |
| `foxy.cid.seen` | the first 16 bytes of SHA-256 of each secret that came in by the Cashu ID (4,000 at most), so a delivery read twice is taken once | no | no |
| `foxy.cid.shown` | when this phone's Cashu ID came into use: MY CASHU ID first shown, or its words restored; until then the phone does not listen for payments to it, and names itself to no contact it pays | no | that you have shown your ID |
| `foxy.msg.threads`, `foxy.msg.outbox`, `foxy.msg.seen` | written only by a build that had messages between Cashu IDs; removed at every boot and never read (`dropRetiredStores`, 00-header-and-mint-errors.js) | no | nothing |
| `foxy.shops` | written only by a build that collected a shop's sales: the shops and the collaborators each one paid. Kept as it is, so a return to Build 26 can take what a shop's old engine still holds; read only to name the shops on the card shown once (`shopLeftover`, 08g-shop-left.js) | no | that this phone collected for a shop, and whom it paid |
| `foxy.shop.runs` | written only by a build that collected a shop's sales: a collection that build left part done, with a sale it was minting when it stopped (its reserved counters) and what each collaborator was still owed. A sale left mid-mint is taken back from its counters once and marked `done`; who is owed is shown once, as a card, those whose payout waits in the outbox said sent (`shopLeftover`, 08g-shop-left.js). Kept until the wallet is erased; removed at boot when it records nothing (`dropRetiredStores`) | no | that this phone collected for a shop, and whom it owed |
| `foxy.shop.told` | `true` once the card about what a shop collection left has been shown and answered OK (08g-shop-left.js) | no | that this phone once collected for a shop |
| `foxy.till.tips` | the keeper's answer to ACCEPT TIPS? while its till is open: whether, and to whom (itself, one Cashu ID, or up to eight with their percentages), each ID's two keys and the name the keeper gave it. Let go when the till closes, and at launch | no | **yes**: who your tips go to |
| `foxy.till.passes.log` | every cashier code made (40 at most): its label, mints, currency, whether it offers tips and to whom by name, when it was made and ends, and when it was ended by hand. Kept after the code's own row and keys are gone, for PAST; no amounts | no | your cashiers' labels, and when your till ran |
| `foxy.till.tips.jobs` | tips still to be passed on to Cashu IDs, and those done with (kept a week): the ID, its name, the amount, unit and mint, the sale's row, tries and why the last failed. The money is in the keeper's balance until the payment is made | no | **yes**: who you tip, and how much |
| `foxy.till.tips.carry` | per Cashu ID, unit and mint, a share too small to send yet, to go with the next tip to that ID | no | small amounts owed to people |
| `foxy.till.sales` | the keeper's per-sale keys: for each sale key a delivery named and not yet swapped in, the cashier code's key and the move to it (500 at most, each gone once its swap lands), so whatever spends that ecash finds its key. No private key | no | no |
| `foxy.till.issued` | a cashier's: every sale key it put in a request, with its nonce, code, amount, unit, tip, whether it was paid, and what the one payment that paid it was worth in its unit (and, paid in the other unit, that payment's unit, amount and the bitcoin price it was counted at) (for the code's life and the week after; past 5,000, paid keys go first, then those of ended codes, never an unpaid key of a live code), so a payment locked to it is still taken at the till after its request closed. No private key | no | no |
| `foxy.till.tips.sales` | the rows of the sales whose tip was passed on already (500 at most), so a sale is never tipped twice | no | no |
| `foxy.myaddr` | the user's own Lightning address, if set | no | identity |
| `foxy.bank` | SEND > BANK ACCOUNT's exchange: `{ex, user, at}`, `ex` one of `strike` (and `user` the username found there) or `river` or `cashapp` (no `user`: they are paid by an invoice pasted each time, and no invoice is kept). CHANGE EXCHANGE chooses again | no | which exchange you use, and your username there |
| `foxy.backed.up` | the seed has been written down and verified | no | no |
| `foxy.pin.v1` | the PIN's salt, round count (120,000) and iterated SHA-256 hash — never the PIN | no | guessable offline; see `THREAT-MODEL.md` §7 |
| `foxy.pin.tries` | wrong PINs since the last right one, and when the last miss was | no | no |
| `foxy.pin.bio` | written by older versions only: whether a face might stand in for the PIN. Read by nothing now (the menu's FACE ID LOCK decides), and removed the next time a PIN is set or removed | no | no |
| `foxy.mint.health` | per mint: when it last answered, and consecutive failures with the first and latest time. A failure counts only while Tor is up and something else answered over it in the last three minutes | no | which mints you use, and when |
| `foxy.nopasscode.off` | THIS IPHONE HAS NO PASSCODE turned off with DON'T SHOW AGAIN | no | no |
| `foxy.backup.asked` | when BACK UP YOUR BITCOIN was last raised, so it is raised once in a day | no | no |
| `foxy.flashcard.owed` | ecash made for a card and not yet written onto it, as tokens locked to that card's key (a top-up cut short, change owed to a card that has been let go, the pieces of a payment the mint refused, money moved for a card). Only the card can spend them, and this is the only copy until a tap writes them. For change a card of software 1.12 made for itself the row has no token: it has what the mint signed for each output (the blinded message, the signature, its DLEQ and the mint's key for the size), and the piece is finished from the card's own openings at the tap. Without them the signatures are worth nothing, so nothing here can be spent. One that cannot be finished is kept, marked `stuck`. A row of the same shape that the card's owner's phone asked the mint for itself (NUT-09), for change a till never handed over, is marked `fetched` and has no payment's entry | no | **yes**: the tokens; which card and mint |
| `foxy.flashcard.taken` | pieces a card has signed for that the mint has not swapped yet, as tokens. The card marks them spent and will not sign again, so this is the only copy of the right to spend them until the swap lands | no | **yes**: the tokens |
| `foxy.flashcard.cards` | the cards this phone loaded as recoverable: each card's key, and for each piece its amount, its date and whether it was still there at the last read. Read to list them and to take a lost card's money back after its date. Not written for a cash card | no | which cards you loaded, and how much |
| `foxy.flashcard.checked` | per card (twenty at most): when the mint last said every piece on it was good, and which pieces that was about. Only read to say "verified 2 hours ago" on a phone with no connection | no | which cards this phone has read |
| `foxy.flashcard.letgo` | per card, the last 32: the hashes of what the card signed to let go of pieces the mint had already spent (WITHDRAW ALL, RESET). Only read to say, in the card's own log, which of its payments moved no money; dropped when the card is reset | no | which cards this phone has emptied of spent pieces |
| `foxy.flashcard.real` | per card (twenty at most, a hundred and twenty-eight nonces each): which of a card of software 1.20's pieces this phone knows are real, by nonce. A nonce goes in when this phone wrote the piece onto the card from the mint's own answer, or when the mint's proof read from the card verified; the list is cut down to the pieces on the card at each read that checks it. Only read to say whether the card's `Verified At` line may be said | no | which cards this phone has read, and the nonces of their pieces (not what they are worth, nor any secret) |
| `foxy.flashcard.logseen` | per card this phone owns: the four counts it last read from the card's own log (taps, sats signed for, refusals, marked runs), and when. Only read to say what the log has gained since this phone last looked | no | which cards this phone has read, and how much each had signed for by then |
| `foxy.flashcard.swaps` | for a card that signs once for a payment: the swap each signature was asked for, as the counter its outputs were made at, their amounts and a hash of the whole. The mint takes the signature for those outputs only, so a row is the only way the signed pieces in `foxy.flashcard.taken` (or waiting on trust) can be swapped. A row is written before the card is asked, with the pieces and what the payment was for until the signature is in hand, and goes when the swap lands. For a card that makes its own change it holds the sizes of that change first and each blinded message the card made as it answers, before the signature is asked for | no | no: counters and amounts, and the pieces' secrets without a signature while one is awaited; nothing here can be spent by itself |
| `foxy.flashcard.pace` | per card this phone set a per tap limit on in dollars: the dollars, and when; and NO PIN AMOUNT, this phone's own rule on one payment without the PIN (`noPinTx`: the figure, its unit, the dollars it was typed in), which nothing else holds: not restored from the seed, gone when the card is reset or forgotten here. The card holds the limit in sats and has no price, so this phone sets the card's sats to match again when it reads the card and the price has moved | no | which cards this phone owns, and the limit on each |
| `foxy.flashcard.header` | the newest Bitcoin block header this phone has fetched for the clocks of cards of software 1.15 and on: its 80 bytes as hex (time and hash are read from them, and what is stored beside them is not believed), and when it was fetched. Fetched over Tor from two block explorers, and sent to a card only when it is later than the card's clock. A public block, and the same for everybody | no | no: a block anyone can fetch. It says only that this phone has been online since the block was made |
| `foxy.flashcard.receipts` | per card this phone owns: the receipts it has read from the card, two hundred at the most. For each payment the card signed: its number, the card's clock (from software 1.15 the time in its newest block header, and beside it the time the terminal told the card at that tap), what the pieces were worth, SHA-256 of the message the card signed, and the first output of the swap the money went into. The card keeps its last sixteen; this is where the rest are | no | no: nothing here can be spent. It says what this phone's cards paid and when, and each output can be matched to the wallet that made it by anyone shown that wallet's seed |
| `foxy.mint.spread` | when A LOT AT ONE MINT was last shown, and whether it was turned off | no | no |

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
the page's keys and values exactly as `localStorage` holds them (`kv(key, form, value,
sum)`), and a `meta` table (the stage reached, the row count and the XOR of every
row's sum, a random salt, the seed's tag and, when a session read another seed, that
seed's tag, before stage 2 the tag of the last seed read since the hand-over was
offered, in a file START EMPTY made the id of that START EMPTY, the last 20 launch
reports). Write-ahead
log, `synchronous=FULL` with `F_FULLFSYNC`, one connection held for the life of the
process on one serial queue. `Application Support/FoxyStore/`: excluded from backups,
protection `completeUnlessOpen` on the folder and every file in it, set again at each
launch; `FoxyStore/hint` (the stage, a few digits) is readable from the first unlock,
and `FoxyStore/starting-empty` (the stage, the job's id and the seed's tag) is there only while a
START EMPTY is under way. `UserDefaults` keeps `foxy.nativeStore.seedTagPending`, the
tag of a seed this build changed until the file has taken it. No keychain secret goes into it, and the words an old install
kept in the page (`foxy.seed.v1`, `foxy.seed.v1.toPhone`) never cross the bridge.

**The page's side.** `Web/foxy-store.js` is loaded first, by the outer shell, and every
part of the page reads and writes through `window.FoxyStore` (getItem, setItem,
removeItem, key, length) and posts every bridge message through `FoxyStore.post`. No
other file uses `localStorage` or posts to the native side (`tests/store-doors.js`).
The writes of one run of script go to native as one batch and are committed as one
transaction, in order, so after any kill the file is the first N batches, whole.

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

From mode 2 a kill between a write and the send after it is exact, not likely:
`tests/store-prefix.js` kills a claim, a send, a take-back and a Lightning payment at
every batch, twice (with the answer and with it lost), relaunches from the first N
batches and requires the ecash held to be exactly what the mint honours.

### Three stages behind one switch

`StoreStages.build` (`Foxy/WebStore/StoreStages.swift`) is the one line the later
builds change; `meta.reached` is how far a phone has got, and a phone never moves
back.

| stage | the truth | each write | limit |
|---|---|---|---|
| 1 (this build) | the old store | WebKit first (its refusal is the wallet's), then copied to the file; no door holds anything, it only measures what it would have held | 4.5 MB, WebKit's 5 MB wall |
| 2 | the file | the page's view, the file, then the old store as a spare under a tombstone (`foxy.schema = 1000`, which Build 26 reads as a newer schema and refuses) | 4.5 MB, so the spare can follow |
| 3 | the file alone | the view and the file | 32 MB |

At stage 1 the wallet behaves exactly as Build 26 (`tests/store-stages.js` runs Build
26's own wallet beside this one and requires the old store byte for byte and the
bridge messages in the same order). Build 26 put back on a stage-1 phone finds its own
store, whole.

### Launch

After the lock gate, the file is opened and checked whole beside the WebKit scan
(`Foxy/WebStore/StoreLaunch.swift`): the log replayed, `quick_check`, every row's sum,
the count and the fold. Then the WebKit check runs as it always has, the check page
reads the old store, and `StoreStages.decide` decides:

- **A file that cannot be read** (the phone locked during the read, an I/O error) is
  never "bad": nothing is decided and the launch goes back to the lock gate. The
  second time in a row, with the phone unlocked and the old store still the truth,
  the session runs as Build 26 with no file and no copy, and the file is left as it
  is.
- **A damaged file** is renamed `wallet.bad-<unix time>.sqlite` (its log beside it,
  under a forced mark so a kill part way finishes at the next launch) and never
  deleted; at stage 1 a new file is filled from the old store. A file with tables
  that are not the store's (another app's file under its name) is damaged, and so is
  a good file that says less than the phone has reached (stage 0 or 1 while the old
  store's spare is marked stale or cleared, or `FoxyStore/hint` says 2 or more and
  the file was not made by the spare rule): never a new phone's empty wallet. A file
  that is missing, or damaged with a stage that cannot be read, is of the stage the
  hint or the old store's keys say, whichever is more: a phone the hint says reached
  stage 2 or 3 never starts as a new one.
- **A new wallet at stage 2 or 3** starts on the file alone. Before any WebKit check,
  when the file is missing, there is no hint, WebKit's stores hold nothing (read from
  copies by the scan, every one of them), and the phone is new (the install's first
  launch, or no seed and no seed note in the keychain, as on a phone a backup was put
  on), the file is made at the build's stage with its hint, its seed tag left for the
  first seed made or read, and the page runs in that mode from the first launch. No
  check page is loaded and nothing is written to WebKit's store. A seed or its note on
  the phone, a hint, or anything in WebKit's stores takes the road above instead. At
  stage 1 there is no such road. The file says it was started so (`startedNew`), and
  at every later launch, while the scan still finds nothing in any of WebKit's stores,
  the file opens in its mode with no check page, and nothing is written to WebKit's
  store: no mark, tombstone or follow key. A stage 2 file under a stage 3 build moves
  to stage 3 with nothing to clear. Once anything is in WebKit's stores (an older
  version used the phone), the launch takes the check and the roads below, the BRING
  IN and two-wallets stops among them, exactly as for any other file.
- **A store a newer build wrote** (the file or the hint past stage 3) has its own
  stop, with no button: nothing is set aside or made. The hint is only ever given
  stage 2 or 3, and START EMPTY only makes a file at stage 2 or 3.
- **At stage 1 the launch never waits long for the file.** When its open has not
  answered within 5 s on a phone whose hint is below 2 and whose old store has no
  tombstone, the session runs as Build 26 without the file, which is left as it is.
  With less than 64 MB free for important use no file is made at stage 1 (the old
  store may need the room); the first copy made later says how many launches went
  without. A new file's seed tag is written on the open's own queue, as is a tag the
  file had refused.
- **At stage 1 a copy that holds money while the old store holds none** (the old
  store lost) is set aside and kept, never corrected to empty; the report says so,
  and a new file follows the old store. After ERASE it is corrected as always.
- **At stage 2 and 3 the page never starts without the file.** When the old store
  cannot be read at launch the launch goes back to the lock gate (a report row says
  so), and after three in a row shows "Foxy could not open its stored wallet"; a
  phone that has not handed over yet (no tombstone, no hint of 2 or more) is never
  shown that message for a file it cannot read while locked, it waits at the lock
  gate; a
  WebKit check that fails three times does not start the page on the old store as it
  is either. At stage 1 the old store is the truth, and the session runs as Build 26.
- **The seed.** The file keeps the tag of the seed it was made under; a new file takes
  it at its making when it is known, and a file is moved to stage 2 only once it
  carries one that the keychain does not contradict; where the keychain cannot
  vouch at all, only once a read of the seed since the hand-over was offered agreed
  with it (the offer may be older than a seed an older build made since). So the
  offer is made only once the read kept from before it is known forgotten; where
  that write fails, no offer is made at that launch. A launch knows the tag of the
  seed on the phone without Face ID from a keychain note written with every seed
  write and delete of this build, beside when the seed items were last written.
  The note's date equal to the items': "same" or "different". A seed item written
  that the note did not see (an older build's ERASE and new wallet, or the same
  words written again with Foxy killed before the note, or the note's write refused)
  is "unknown": at stage 2 and 3 the launch stops with one button, CHECK, which reads
  the seed once with the person's approval; the seed read decides, and mends the
  note for the launches after. A read that answers that no seed is on the phone at
  all decides as another seed would. A read that fails decides nothing: the stop
  says why and what to do (set a passcode if the phone has none, then CHECK). A different seed stops the launch, both stores kept,
  whether or not the tombstone is there. A phone with no seed and no note at all
  (its keychain gone, or the store carried to it without the keychain) has a seed
  that is not the file's: the same stop, and no seed is made in silence. An old
  store without its tombstone that holds money or history the file lacks (words,
  or a key of the wallet whose value is not the file's; a price, the intro marks and
  the reserve aside) is never written over, and stops as two wallets, both stores
  kept exactly as they are, unless the seed is the file's: the same words restored
  under an older build give the same seed. When the keychain cannot vouch for a
  tagged file there, the CHECK stop comes first.
  Under the same words (and no words kept in the page) there is no stop and nothing
  to tap: nothing is removed. Before the page loads, the launch writes into the file,
  in one transaction, one row, `foxy.store.bringin`: what that old store holds and the
  file does not hold alike, with a print of the old store as it is (its wallet
  rows, never the file's), and opens the file in its mode. A kill before that commit
  leaves nothing written, and the next launch writes it. The old store is not
  touched. Every launch after it
  that finds the same old store opens the file, the old store left as it is, and
  the page brings the money in (`build/wallet/09-bring-in.js`) once there is a
  route: a piece joins only when the file holds it nowhere and its mint says it is
  unspent (NUT-07); a spent piece from the seed is left out and said on the entry,
  a spent piece a restore cannot rebuild goes to the quarantine; unclaimed tokens,
  locked ecash and held records join as the same kind of row; history joins marked
  `brought`. A mint that does not answer, or a piece it calls pending, writes
  nothing; the next route or launch tries again. The writes are one batch that
  removes the row and writes `foxy.store.broughtin` with the print, so a kill
  leaves all of it to do or all of it done. The launch that finds that print
  writes the tombstone again, and the old store is then the file's spare (stage 2)
  or cleared (stage 3). An old store changed again since gets a second round beside
  the first, written the same way. A person sees no screen for any of it: once it is
  brought in, the balance holds it and history has an entry for each mint it joined
  at. Only
  an old store back without its tombstone that holds nothing the file lacks is taken
  as rolled back under the same words: the tombstone is written again. When the keychain
  keeps the items' date back, nothing is said at the launch, and the first read of
  the seed in the session decides: while the file is the truth a seed that is not
  the file's is refused in the same step as the read (nothing is derived from it),
  the session is stopped there (the page goes, the stop is shown), every read of the
  seed after it is refused until the next launch, and it is kept in the file, so the
  next launch stops too: with CHECK, since the words may have been put back. A read
  of the file's own words opens the file and forgets the read kept; another seed is
  the stop with START EMPTY. A tag the file refused at a seed change (a full disk) is written
  again at the next read of that seed, or by the next launch when the note vouches
  for it.
- **The stop screen** ("Restore with your words") has one button, START EMPTY,
  behind the system's confirmation: the old store's spare stops following, the
  choice is marked beside the file, the file is set aside, a new empty one is made
  at the stage the phone had reached with the seed's tag, and the mark goes; a
  launch that finds the mark finishes the job first, so a kill part way never opens
  the file set aside nor a copy from the old store. The new file is born with the
  seed's tag: where the keychain will not say it, the seed is read once first, with
  the person's approval (with no seed on the phone, the file takes the tag of the
  seed made next). Each START EMPTY has its own id, in its mark and in the file it
  makes, so only its own file is ever taken as done: a wallet that was itself
  started empty is set aside like any other. The wallet opens as on a new
  phone and offers the restore. The old store is not rewritten from it, and a live
  spare left by the wallet set aside is marked stale before the empty wallet's page
  loads. When START EMPTY cannot be done the stop says so.
- **Mode 1:** the old store is compared with the file by sum, a report row is written
  (classes of keys and keyed hashes of their names, never a value or a whole key) and
  the file is corrected, as the writer's first item, never waited for by the page.
  The menu's foot shows "store: stage 1 · last check: first copy made" (or "stores
  agree", or "N keys differed after a stop mid-write", "after a quiet stop", or
  "after another version of Foxy used the phone" when a WebKit check this build did
  not run came in between) and the slowest hold.

The page is told its mode and `gen` by a document-start script, and asks for
`foxy-app://wallet/.store.js` (made in memory, served once a load: from stage 2 every
key and value). Put away, the log is folded inside a background task and the
session's door numbers are kept for the next report. A page whose process died is
loaded again with a new `gen`; from stage 2 only once the phone is unlocked.

### When the store cannot save

- **The wallet's limit** is counted in the page, before anything is built, as today
  (`roomFor`, the reserve, `mustSave`).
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
| the counters of a seed replaced or wiped, kept for manual recovery; nothing reads them | `Application Support/foxy-counters.replaced.<unix time>.json` | excluded | as above |
| the next index a payment request's lock key is derived at (NUT-13's P2PK path, `{"next": n}`) | `Application Support/foxy-p2pk.json` | excluded, set again after every write | `completeUntilFirstUserAuthentication` |
| the same, for a seed replaced or wiped; nothing reads it | `Application Support/foxy-p2pk.replaced.<unix time>.json` | excluded | as above |
| the staged page and scripts | `Library/Caches/web/` | — | code only, no wallet data |
| the last run's diary: the lines a bug report rests on, redacted, saved as it goes and read back and deleted at the next launch (`FieldLog`) | `Library/Caches/foxy-lastrun.log` | excluded | `completeUnlessOpen` |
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
`foxy-counters.replaced.<unix time>.json` and the next reservation starts from
an empty file. A new seed made where counters exist with no seed also sets them
aside.

**`foxy-p2pk.json`**. `{"next": n}`: the next
index a payment request's lock key is derived at, on NUT-13's P2PK path
(`Foxy/Keychain/P2PK.swift`, `SEED-HANDLING.md`). Written the same way — whole,
flushed, renamed, before the keys it records are answered — and set aside under
the same stamp as the counters when the seed changes, because under a new seed
every index gives a different key.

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
  seed. At stage 2 or 3 it starts as a new wallet on the file ("Launch", above).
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
held melts, quarantine, the out-token, history, audit trail, notes, contacts,
the mint list, the last price and the price line, the PIN and its count, the
backed-up flag, any older install's words and the migration stamps. A No in the
alert erases nothing. The app then connects to the default mint. There is no
undo. If the old words were not written down, the money is gone.

A wipe leaves `foxy.orbot.token` in the keychain, the install marker and Tor's
state. It removes the native store's files set aside (`wallet.bad-*`, `wallet.orphan-*`):
each is a whole copy of a wallet, and the seed they were made under is gone with the
wipe; the store's log is folded first. The store itself takes the page's removals as
it takes any write.
