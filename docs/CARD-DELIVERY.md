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

## What a reader checks

Before it offers anything: the card's mint and unit, a keyset of that mint in that unit, the mint's proof (DLEQ, NUT-12) under that
mint's own key, at least 7 days left before D, and the mint's word `UNSPENT` (NUT-07). At most 10 messages a box a week. In the tap,
with the PIN: the card's own keys for D (`GROUP_KEYS`) rebuild every secret byte for byte, or nothing of it is written. A piece
already on the card loads once (the card answers `6A94`). The reader keeps nothing: the rows it writes live for that tap alone.

A reader looks only when its wallet is at the card's mint.
