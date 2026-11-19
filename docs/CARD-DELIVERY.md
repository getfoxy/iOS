# Money sent to a Cashu Card for pickup

The owner of a Cashu Card 2.3 (the phone that claimed it, which keeps its secret c and its refund key) can send the card money
while the card is somewhere else. The money waits, locked to the card, until the card's next tap with its PIN at any Foxy. Code:
`build/wallet/08j-card-delivery.js` (the wallet), `build/app/26v-card-delivery.js` (the screens),
`Foxy/Bridge/FoxyBridge+CardMail.swift` (the look at the relays). Tests: `tests/card-delivery.js`.

The card program's own rules come first (spec/APDU.md, INBOX: "What waits under the name MUST be locked to the card, dated, with its
refund key"). This file says how Foxy divides the card's weekly inbox name into boxes, which the card spec leaves to the wallet.

## The money

- Every piece is locked (NUT-11) to the card's key for its date D, `P + t·G`, with the card's refund key for D, `R + u·G`, in the
  exact secret the card rebuilds (locktime, refund, then `SIG_ALL`). Never to `P` itself.
- D is the time it is sent plus the card's hold (14 days). Pickup closes 7 days before D. Readers refuse a piece with less left.
- At most 16 pieces a send (one tap), no piece above the card's day's limit.
- Not picked up: a day after D the owner's phone takes it back with `r + u`. The sender never gets it back; it is the owner's.
- A copy of each send goes to the seed's recovery key 1 to 30 minutes after a relay takes it. A phone restored from the words reads
  it back with Cashu ID's copies, believes it only where the words give its refund key and the card secret its pieces are locked
  under, and takes the money back after its date if the card never picks it up.

## The boxes

For week `W = floor(time / 604800)` (four bytes, big-endian):

    N_W    = SHA-256("CashuCard/inbox" ‖ c ‖ W)              what the card answers INBOX that week
    b(W,j) = SHA-256("foxy-card-box-v1"    ‖ N_W ‖ j) mod n   the box's private key
    s(W,j) = SHA-256("foxy-card-sender-v1" ‖ N_W ‖ j) mod n   the key that signs what goes into the box
    Q(W,j) = x(b·G)   the Nostr key a message is gift-wrapped to (NIP-17/59)
    S(W,j) = x(s·G)   the key its signature must verify under

`j` is one byte, 0 to 8. A result of 0 is hashed again with the byte 0xFF appended. `n` is the order of secp256k1.

- Box 0 is the owner's: its own sends, and the pickup proofs readers leave.
- Boxes 1 to 8 are for the people the owner gives a Drop Off ID.

A send is filed under every week its pickup window touches: the week it is sent in and the week its pickup closes in.

## A message in a box

    { v: 1, type: "foxy-card-drop", W, j, id (16 bytes hex), D, token (cashuB, a mint proof on every piece), pad, sig }

`sig` is BIP-340 by `s(W,j)` over SHA-256 of the JSON array `[v, type, W, j, id, D, token]`. A reader keeps a message only where it
verifies under `S(W,j)` worked out from the card in its field. Nothing a stranger, a relay or another card's owner posts gets past
that check.

A pickup proof is the same shape with `type: "foxy-card-pickup"`, `D: 0`, and `token` the card program's proof bytes
(`k ‖ n1 … nk ‖ rand16 ‖ AUTH`), posted 20 seconds to 5 minutes after the tap, to box 0 of the tap's week.

A pickup proof is a hint, never proof that anything was loaded: the card answers `AUTH` to anyone, over any 16 bytes, so any reader
that read `INBOX` can make one for a send it read in box 0. The owner's phone notes it and nothing more. A send stays waiting (still
posted, still put on at the owner's next tap with the PIN, still taken back a day after its date if the mint says it is unspent)
until the owner's own read of the card lists all of its pieces, or the owner's own write puts them on. MY CARDS moves only on the
owner's own reads. A send whose pickup has closed with nothing seen on the card stays on show as not picked up, and RESTORE LOST
CARD takes it back a day after its date, as the next connect does.

## What a reader checks

Before it offers anything: the card's mint and unit, a keyset of that mint in that unit, the mint's proof (DLEQ, NUT-12) under that
mint's own key, at least 7 days left before D, and the mint's word `UNSPENT` (NUT-07). At most 10 messages a box a week, and the
cut is made only among messages that passed every check that asks nobody (in this order: as each body arrives, its signature under
its own box's key, at most 100 signed messages a box a look, a message posted again counted once, at most 4,000 bodies looked at in
one look; then a date inside the pickup window; then the shape, mint, unit, keyset and the mint's proof); only the 10 left are asked
of the mint. The owner's look holds each box to its own key and cap in the same way, so one box's flood never hides another's.

What a flood can still do: anyone who read a card's `INBOX` that week can sign into its boxes, so more than 100 signed messages in one
box in one week, heard before the real ones, still hide that box's real ones for that week from that look. A relay also answers a
look with at most about a thousand events per address, newest first, so a big enough flood of anything to one address can push older
real events out of what the relay sends. Neither loses money: the owner's own next tap with the PIN puts its sends on without any
box, and what is not picked up comes back after its date. In the tap,
with the PIN: the card's own keys for D (`GROUP_KEYS`) rebuild every secret byte for byte, or nothing of it is written. A piece
already on the card loads once (the card answers `6A94`). The reader keeps nothing: the rows it writes live for that tap alone.

A reader looks only when its wallet is at the card's mint.

A drop-off from a Drop Off ID (box 1 to 8) must also be in the pieces Foxy makes: powers of two, the fewest for its amount under its
largest piece, and that largest piece at least the smaller of 64 units and the card's day's limit. And it goes on only while it
leaves 24 more of the card's places free than the owner's own money does (32 in all). So a person can neither fill the card with
dust nor crowd out the owner's top-ups.

The owner's phone files a drop-off it hears only after the same checks a reader makes, but the date's: the card's mint and unit, a
keyset of that mint in that unit, the mint's proof under its key, and `UNSPENT`; every secret rebuilt from c for its date; a date
not more than the hold and two days off. One the mint refuses is not filed. One the mint could not be asked about is filed unchecked:
it is not shown, not written and not taken back until the mint has answered (asked again at each look). Money that is real but
breaks a rule of the card's (not one of that person's dates, not in Foxy's pieces, or a third for one date) is filed as kept: never
written to the card, and taken back a day after its date. Nothing unchecked is ever written to a card.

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
looks in boxes 1 to 8 and files each drop-off it can rebuild from c as money waiting for the card, from that person. A phone
restored without its list looks in all eight boxes once a day and finds each person again by the tag of their next drop-off.

So that money nobody picks up always reaches the owner: the person's Foxy posts a drop-off to every week its pickup window touches
when it is sent, again once a day while it is open until pickup closes, and then once a week (to that week's box, while its batch
gave it) until three weeks after the day following its date. The owner's Foxy looks in this week's boxes and the three weeks' before
(since the oldest one's start less two days, never more than 24 days back, the phone's limit), so a drop-off is found whenever the
owner's Foxy is opened within 21 days of it being sent, or within about three weeks of the person's Foxy last being opened before
then. A reader looks in this week's boxes since ten days before the week began (a send is posted to a week's box up to eight days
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
