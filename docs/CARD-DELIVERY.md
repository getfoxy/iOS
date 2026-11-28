# Money sent to a Cashu Card for pickup

The owner of a Cashu Card 2.3 (the phone that claimed it, which keeps its secret c and its refund key) can send the card money
while the card is somewhere else. The money waits, locked to the card, until the card's next tap with its PIN at any Foxy. Code:
`build/wallet/08j-card-delivery.js` (the wallet), `build/app/26v-card-delivery.js` (the screens),
`Foxy/Bridge/FoxyBridge+CardMail.swift` (the look at the relays). Tests: `tests/card-delivery.js`, `tests/card-delivery-flood.js`,
`tests/card-delivery-stranger.js`, `tests/card-delivery-off.js`, `tests/card-delivery-copy.js`.

It is all behind one switch, `CARD_DELIVERY` in `08j-card-delivery.js`, on as Foxy ships since 2026-11-27 (off before). With it off no read of a card sends `INBOX`
(a stranger's read sends exactly the commands Build 27's does), no box is looked in, nothing is sent, shared, saved or written, and the
app shows no SEND FOR PICKUP, no SHARE DROP OFF ID and no MONEY WAITING, and does not take a pasted code. A recovery copy of a send
(below) is not read and nothing of it is kept. What a build with it on left on file still comes back after its date, and the owner's own
tap with the PIN still puts such a send on the card where it was checked (never one rebuilt from a copy and not checked since).

The card program's own rules come first (spec/APDU.md, INBOX: "What waits under the name MUST be locked to the card, dated, with its
refund key"). This file says how Foxy divides the card's weekly inbox name into boxes, which the card spec leaves to the wallet.

## The money

- Every piece is locked (NUT-11) to the card's key for its date D, `P + t·G`, with the card's refund key for D, `R + u·G`, in the
  exact secret the card rebuilds (locktime, refund, then `SIG_ALL`). Never to `P` itself.
- D is the time it is sent plus the card's hold (14 days). Pickup closes 7 days before D. Readers refuse a piece with less left.
- At most 16 pieces a send (one tap), no piece above the card's day's limit.
- Not picked up: a day after D the owner's phone takes it back with `r + u`. The sender never gets it back; it is the owner's.
- A copy of each send goes to the seed's recovery key 1 to 30 minutes after a relay takes it. A phone restored from the words reads
  it back with the Ecash ID's copies, keeps it only where the words give its refund key and the card secret its pieces are locked
  under, and takes the money back after its date if the card never picks it up. The words prove the lock, not the money: anybody who
  knows the card's keys for one date (a Drop Off ID holder, a till given its keys under the PIN) can lock made-up pieces so. So a row
  rebuilt from a copy is unchecked, whatever the copy says: shown nowhere, posted nowhere, written to no card until the mint's proof
  (DLEQ) holds on every piece under the mint's own keys and the mint says UNSPENT (NUT-07). The mint's answer only lets it onto a card;
  it never ends it. It is refused only for what the phone works out itself (a proof that does not hold); a piece the mint calls spent
  leaves it unchecked, asked again, and taken back after its date like any send. Switched off, such copies are not read at all.

## The boxes

For week `W = floor(time / 604800)` (four bytes, big-endian):

    N_W    = SHA-256("CashuCard/inbox" ‖ c ‖ W)              what the card answers INBOX that week
    b(W,j) = SHA-256("foxy-card-box-v1"    ‖ N_W ‖ j) mod n   the box's private key
    s(W,j) = SHA-256("foxy-card-sender-v1" ‖ N_W ‖ j) mod n   the key that signs what goes into the box
    Q(W,j) = x(b·G)   the Nostr key a message is gift-wrapped to (NIP-17/59)
    S(W,j) = x(s·G)   the key its signature must verify under

`j` is one byte, 0 to 8. A result of 0 is hashed again with the byte 0xFF appended. `n` is the order of secp256k1.

- Box 0 is the owner's: its own sends, the drop-offs it checked (posted there again, with their tag), and the pickup proofs readers
  leave. Readers look in box 0 alone.
- Boxes 1 to 8 are for the people the owner gives a Drop Off ID.

A send is filed under every week its pickup window touches: the week it is sent in and the week its pickup closes in.

## A message in a box

    { v: 1, type: "foxy-card-drop", W, j, id (16 bytes hex), D, token (cashuB, a mint proof on every piece), pad, sig }

`sig` is BIP-340 by `s(W,j)` over SHA-256 of the JSON array `[v, type, W, j, id, D, token]` (with `tag` last where there is one).

Every box key comes from `N_W`, which the card answers `INBOX` with to anyone, no PIN. So in box 0 the owner also signs (`own`): BIP-340
over SHA-256("foxy-card-owner-v1" ‖ that digest), by `a = r + t mod n`, where `t = SHA-256("foxy-card-owner-v1" ‖ R) mod n` and `R` is
the card's refund key (33 bytes, as the card's record says it to anyone; `r` is on the owner's phone only). A reader works out
`A = x(R + t·G)` and keeps in box 0 only what verifies under it, checked as each message arrives: nothing a stranger, a relay or a past
reader posts is looked at past that one signature, counted, or offered.

A pickup proof is the same shape with `type: "foxy-card-pickup"`, `D: 0`, and `token` the card program's proof bytes
(`k ‖ n1 … nk ‖ rand16 ‖ AUTH`), posted 20 seconds to 5 minutes after the tap, to box 0 of the tap's week.

A pickup proof is a hint, never proof that anything was loaded: the card answers `AUTH` to anyone, over any 16 bytes, so any reader
that read `INBOX` can make one for a send it read in box 0. The owner's phone notes it and nothing more. A send stays waiting (still
posted, still put on at the owner's next tap with the PIN, still taken back a day after its date if the mint says it is unspent)
until the owner's own read of the card lists all of its pieces, or the owner's own write puts them on. MY CARDS moves only on the
owner's own reads. A send whose pickup has closed with nothing seen on the card stays on show as not picked up, and RESTORE LOST
CARD takes it back a day after its date, as the next connect does.

## What a reader checks

Before it offers anything: the owner's mark, the card's mint and unit, a keyset of that mint in that unit, the mint's proof (DLEQ,
NUT-12) under that mint's own key, at least 7 days left before D, and the mint's word `UNSPENT` (NUT-07).

The work of one look is bounded whatever box 0 holds, and done after the tap, never in it, with the page given a turn between its
pieces and none while a card's sheet is up:
- as each body arrives (the phone hands each over in a task of its own): the owner's mark; at most 100 marked messages a box, a
  message posted again counted once, at most 1,000 bodies a request and 4 MiB in all;
- then, a few at a time: each read (shape, date window, dated card pieces); in date order, a delivery whose id or any piece was seen
  already is passed over, so one token posted under many ids is read once;
- the shape, mint, unit and keyset (no network, no mint proof);
- the cut: at most 10 a box a week, the soonest to close first, and at most 48 pieces in all (three taps' worth);
- the mint's proof of those pieces only, one at a time;
- one request to the mint, `UNSPENT`, for every piece left.
A look that met any bound is not made again for that card for six hours (the normal pause is ten minutes).

What a flood can still do: the card's owner (or someone holding its refund key's secret) can fill box 0, and a look then reads at most
the bounds above. A relay answers a request with at most about a thousand events per address, newest first, so more than that posted
to box 0's address after the owner's newest post (the owner posts each send again once a day) can push it out of what the relay sends.
Neither loses money: the owner's own next tap with the PIN puts its sends on without any box, and what is not picked up comes back
after its date.

In the tap,
with the PIN: the card's own keys for D (`GROUP_KEYS`) rebuild every secret byte for byte, or nothing of it is written. A piece
already on the card loads once (the card answers `6A94`). The reader keeps nothing: the rows it writes live for that tap alone.

A reader looks only when its wallet is at the card's mint.

A drop-off (one the owner's phone checked and posted to box 0 with `drop: 1`; never the person's tag since 2026-11-27, which let anyone who
read `INBOX` count and follow each person's drop-offs) must also be in the pieces Foxy makes: powers of two, the fewest for its amount under its
largest piece, and that largest piece at least the smaller of 64 units and the card's day's limit. And it goes on only while it
leaves 24 more of the card's places free than the owner's own money does (32 in all). So a person can neither fill the card with
dust nor crowd out the owner's top-ups.

The owner's phone files a drop-off it hears only after the same checks a reader makes, but the date's: the card's mint and unit, a
keyset of that mint in that unit, the mint's proof under its key, and `UNSPENT`; every secret rebuilt from c for its date; a date
not more than the hold and two days off. One the mint refuses is not filed. One whose pieces this phone cannot check itself (it is
not at the card's mint) is not filed either: it stays on the relays for a look from the card's mint. One whose mint proof holds but
whose `UNSPENT` question went unanswered is filed unchecked: never shown or written, asked again after a pause that doubles from ten
minutes to a day (eight times at the most), copied to the recovery key, and taken back a day after its date (by the next connect or
RESTORE LOST CARD) whether or not the mint ever answered. Money that is real but breaks a rule of the card's (not one of that person's
dates, not in Foxy's pieces, or a third for one date) is filed as kept: never written to the card, and taken back a day after its date.
Nothing unchecked is ever written to a card.

What a holder can make the owner's phone keep is bounded, whatever they post: five rows not finished a date for one person (their own Foxy sends
no more than that a day), 96 rows not finished from one person and 256 in all, four waiting for the mint's word from one person and
16 in all, and the whole list of sends at most 2 MiB. Beyond a bound a drop-off is not filed now and nothing is written; an honest one
is still on the relays and is filed at a later look. These rows are written as ordinary lists are, never from the store's reserve kept
for money steps. A finished row (taken back, refused, spent, or seen on the card) keeps no token and is removed a month after it
finished. The sender's own list drops a drop-off a week after its last post.

## Drop Off IDs

The owner can give up to 8 people a Drop Off ID each (card screen > menu > SHARE DROP OFF ID): a code the person pastes into their
own Foxy, which lets them send money to the card and nothing more. Code: `build/wallet/08k-card-dropoff.js`,
`build/app/26w-card-dropoff.js`. Tests: `tests/card-dropoff.js`, `tests/card-delivery-ui.js`.

Each person has their own box `j` (1 to 8) and their own date each day. From the card's secret c (which comes from the owner's words):

    o      = SHA-256("foxy-dropoff-grant-v1" ‖ c ‖ j ‖ gen) mod n      the grant's key, O = x(o·G)
    g      = SHA-256("foxy-dropoff-code-v1" ‖ o)                      in the code
    tag    = SHA-256("foxy-dropoff-tag-v1" ‖ g)[0..15]                names the grant in every drop-off
    p(W)   = SHA-256("foxy-dropoff-to-sender-v1" ‖ g ‖ W) mod n       renewals are gift-wrapped to x(p(W)·G)
    D(day) = day·86400 + the hold + (SHA-256("foxy-dropoff-date-v1" ‖ o ‖ day) mod 86400)

The code is `foxydrop1` and base64url of `{ v, g, O, label, batch }`. A batch, signed by `o` (BIP-340 over SHA-256 of its JSON
without `sig`), holds: the tag, a sequence number, `state` (`active`, `paused` or `ended`), the box `j`, the card's mint, unit and
largest piece, the person's date for each of the next 29 days with the card's keys for it (`P + t·G`, `R + u·G`), and for each week
those dates' pickup windows touch, the box's address `Q(W,j)` and signing key `s(W,j)`. Never c, t, u, r, the inbox name, `b(W,j)`
or another box. The code holds the first four weeks itself; the owner's Foxy posts a new batch once a week while it is open, to
`p(W)` of this week and the next, for every code not deleted, used or not.

A drop-off is the same message as an owner's send, in box `j`, with `tag` added (and covered by the signature). The owner's Foxy
looks in boxes 1 to 8 and files each drop-off it can rebuild from c as money waiting for the card, from that person. Once it has
checked one that is to go on the card, it posts it to box 0 with its mark, for readers: a drop-off reaches a reader only after the
owner's Foxy has been opened since it was sent (the owner's own tap with the PIN puts it on in any case). A phone
restored without its list looks in all eight boxes once a day and finds each person again by the tag of their next drop-off.

So that money nobody picks up always reaches the owner: the person's Foxy posts a drop-off to every week its pickup window touches
when it is sent, again once a day while it is open until pickup closes, and then once a week (to that week's box, while its batch
gave it) until three weeks after the day following its date. The owner's Foxy looks in this week's boxes and the three weeks' before
(since the oldest one's start less two days, never more than 24 days back, the phone's limit), so a drop-off is found whenever the
owner's Foxy is opened within 21 days of it being sent, or within about three weeks of the person's Foxy last being opened before
then. A reader looks in this week's box 0 since ten days before the week began (a send is posted to a week's box up to eight days
before that week starts). A drop-off the owner's phone filed is copied to its recovery key, as its own sends are. Known limit: if
the person's Foxy is opened only to send and the owner's stays shut for more than about three weeks, the drop-off is no longer on
any relay the owner's phone may ask; the money stays locked to the card and its refund key, and nobody else can take it.

The list of Drop Off IDs (names, boxes, generations, deleted or not) is copied to the seed's recovery key 1 to 30 minutes after every
change, and a phone restored from the words reads it back: every grant comes back as it was, a deleted one deleted. A new code takes
a generation above every one its box has had, on the list or heard in the phone's own batches on the relays, so it is never an old
code's twin. A phone restored with no copy brings a person back from a drop-off only when the drop-off is fresh (made in the last eight
days) and the phone's own newest batch for that code is not `ended`. Known limit: with no copy, a code whose batches have all left the
relays (deleted more than about three weeks before) is not known, and its generation could be given again.

Deleting a code posts an `ended` batch and renews no more. A person whose Foxy has not heard can still use the dates it holds, four
weeks at most. The box rests until the last week it gave out has passed before anyone else gets it. Unpicked money goes to the owner.
What they send from those dates after the delete (or a reset) is filed by the owner's phone all the same, kept off the card, taken back
after its date, and their Foxy told it is safe (red team 2026-11-27, H1). A person's Foxy sends from a batch more than three days old
only after a look for a newer one, or an `ended`, has just answered; it posts a drop-off again weekly for at most a year past its date.
A code is renewed only while its card was read (or a pickup proof heard from it) in the last four weeks, and a read that finds the card
another phone's ends its codes, as a reset does (M1). Known cost: a person who knows the pieces they sent can ask the mint when they are
spent, so they learn when the card was loaded or the money came back.
