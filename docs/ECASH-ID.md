# The Ecash ID

A name another wallet keeps in its contacts and pays, with no server in the
middle: something like a Lightning address, with more privacy. MENU › MY
ECASH ID shows it as a QR code with SHARE, and a new one at every visit, all
from the same words, so each person given one holds their own (Several IDs,
below). Another Foxy scans it, or pastes it
on the home screen, names the contact, and from then on pays it from
CONTACTS (SEND › CONTACTS, or home's CONTACT), or by pasting or scanning their ID. The ID itself is never what the money is locked to: every payment
is locked, by NUT-28 (pay-to-blinded-key, P2BK), to keys nobody has seen
before, which only the ID's seed can open.

The code: `Foxy/Keychain/CashuID.swift` (the keys, the blinding and the
signatures, native, libsecp256k1), `Foxy/Bridge/FoxyBridge+CashuID.swift` (the
inbox, and the recovery key's), `build/wallet/08e-cashu-id.js` and
`21c-cashu-id.js` (the string, the payer's half, the outbox and its copies, the
arrivals, the receiver's choice at other mints), `build/app/26o-cashu-id.js`
(the screens). Tests: `tests/cashu-id.js`, `tests/cashu-id-choice.js`, `tests/cashu-id-any.js`, `tests/cashu-id-ui.js`,
`tests/cashu-ids.js` and `tests/cashu-ids-ui.js` (several IDs),
`FoxyTests/CashuIDTests.swift`, all held to `tests/fixtures/cashu-id-vectors.json`
(NUT-28's own vectors and Foxy's).

On the numbering: the blinding is the one cashu-ts 4.13.1 bundles as
`deriveP2BKBlindedPubkeys` and calls NUT-28 (cashubtc/nuts `28.md`; it was
proposed as NUT-26, a number now given to bech32 payment requests).

## The keys

Derived from the BIP-39 seed (the twelve words, no passphrase) by BIP-32,
every level hardened:

| key | path | what it is for |
|---|---|---|
| ID key `d` | `m/129373'/20'/0'/0'/k'` | ID k: payments to it are locked to its public half `ID = d·G` (33 bytes, compressed), blinded |
| delivery key `q` | `m/129373'/20'/1'/0'/k'` | receiving NIP-17 messages for ID k, and nothing else on Nostr; its x-only public half `Q` (32 bytes) is in ID k's string, and payments go to the keys it moves to each day (the drop boxes, below), not to `Q` itself |
| paying key | `m/129373'/20'/2'/0'/0'` | this phone's own throwaway keys for what it pays to other IDs (below); never public |
| recovery key | `m/129373'/20'/3'/0'/0'` | the copies this phone sends itself of what it pays (Restoring, below); its x-only public half is the only address they go to, in no string, never shown, and used for nothing else |

129373' is the purpose NUT-13 gives P2PK keys; a payment request's lock keys
are its account 10' (`m/129373'/10'/0'/0'/i`), and 20' is the Ecash ID's. `k`
is the ID's index, from 0 (hardened, below 2^31); index 0 is the one ID of
every build before there were several, at the paths it always had, so its
string is the same byte for byte. Each index has an ID key and a delivery key
of its own; the paying and recovery keys are one per phone and in no string. A
restore from the words gives the same keys and so the same ID strings. The
private halves stay in native code (`SEED-HANDLING.md`).

## The ID string

`ecashid1` followed by base64url, no padding, of 134 bytes (version 2). The strings made before the rename started `foxyid1` (TestFlight builds shared them): the same bytes behind another prefix. Foxy reads both and makes only `ecashid1`. A contact is kept by the ID key inside the string, never by the string, so the two forms of one ID are one contact, and an old contact keeps working as it was stored. No message on the wire carries the string (a delivery holds keys and tokens), so a phone on Build 27 understands a new phone as before:

| bytes | |
|---|---|
| 1 | version, `02` |
| 33 | the ID public key, compressed |
| 32 | the delivery public key, x-only |
| 64 | the ID key's BIP-340 signature over SHA-256(`"foxy-cashu-id-bind-v1"` ‖ ID ‖ delivery key), made with all-zero auxiliary randomness so the string is the same every time |
| 4 | checksum: the first four bytes of SHA-256 of the bytes before it |

186 characters in all. A string whose checksum does not match, or whose
signature is not the ID key's over its own delivery key, is refused: "That is
not an Ecash ID." A version above 2 is "from a newer Foxy"; both keys must be
points on the curve. Version 1 (70 bytes, no signature, 101 characters), which
early test builds showed, is refused the same way, pasted or scanned: nothing in
it says the delivery key is the ID's own. So a contact's address changes only by
a string the ID key signed. The binding carries no version or date, so any
string the ID key ever signed is as good as the newest: pasting an older one of
a contact's makes the payer keep that delivery key again. This does not matter
while each ID's delivery key comes from the words and never changes. If delivery
keys ever rotate, the binding needs a counter or a date, and the payer must keep
the newest (outside audit 2, review F3).

A contact's fingerprint, shown on NAME THIS CONTACT?, the confirmation, SAME NAME
and in CONTACTS, is 12 base64url characters (72 bits) of
SHA-256(`"foxy-ecash-id-print-v1"` ‖ ID key), in groups of four. It comes from the
ID key alone, so it stays the same when a contact's delivery key is signed again,
and it cannot be matched by grinding as the string's last characters could. For example, the ID of the words `abandon … abandon
about` (the tests' phone), whose keys are
`ID = 0365233b8ef683341a31e9cd29dcbc2612c5f4e07bb5dbad2d2e7d64fefc0bd896` and
`nostr = 666dc8e5c853e51553d257ee7af3626b26c9e11d3db11ae8048d14f778f20dba`:

    ecashid1AgNlIzuO9oM0GjHpzSncvCYSxfTge7XbrS0ufWT-_AvYlmZtyOXIU-UVU9JX7nrzYmsmyeEdPbEa6ASNFPd48g26EPOPUFyYCy9xZzTbsvViIhV2HDzAJDNeGcYIGblEp2iMep1sFKXAuXUXqKl1GLigDLYZscBObqRIv-AtDSG9YJyYCL4

**Why not a NUT-18 payment request.** cashu-ts can encode a static request
(no amount, `nut10` P2PK to the ID key, a Nostr transport to the delivery key's
nprofile with its relays, extra transport tags), and Foxy reads and pays those
already. What NUT-18 cannot say is *blind it*: NUT-28 removed its payment
request flag (cashu-ts 3.5.0, "removes Keysetid and NUT-18 flag"), and nothing
replaced it. A wallet handed a static P2PK request locks to the key it names,
as it is. Every payment from such a wallet would be locked to the ID key itself,
which the mint then sees at every claim (every payment to one person linked),
and the ID key would become a lock key, which this design never lets it be.
Until NUT-18 can carry "blind the keys", the ID stays a string of its own, `ecashid1`, and a wallet
that is not a Foxy has no way to pay an Ecash ID now: the one-time request that
served it (below, "Any wallet") has no screen, so nothing shows it.

## Paying

The payer, holding the contact's `ID` and delivery key:

1. **A refund key** `R`, a fresh lock key from the payer's own seed-derived
   pool (`takeLockKey`), its index `i` kept on a row of its own.
2. **A locktime** `T`: the day thirty days on, at a random second of it (the day
   start of now + 30 days, plus 0 to 86,399 s), so a mint reading it at the
   claim is not told when the payment was made to the second.
3. **The throwaway keys**, from the seed (`cashuIdEphemeral`): native answers
   `base = HMAC-SHA256(paying key, "foxy-cashu-id-e-v1" ‖ ID (33) ‖ i (4, big-endian) ‖ T (8, big-endian))`,
   and piece `j`'s key is `e_j = SHA-256(base ‖ j as 2 bytes)`, once more with
   `0xFF` appended if that is 0 or not below `n`. A fresh one for every piece,
   as NUT-28 asks. The same words, the contact, `i` and `T` give them again.
4. **The blinding**, exactly cashu-ts's, per piece with `E_j = e_j·G`:

       Zx = x(e_j·P)                       the 32-byte x coordinate of the shared point
       r  = SHA-256("Cashu_P2BK_v1" ‖ Zx ‖ slot)     plain prefix, one slot byte;
                                           if r = 0 or r ≥ n, once more with 0xFF appended
       P′ = P + r·G

   with the ID at slot 0 (the lock key, `data`) and `R` at slot 1 (the refund
   tag), the order `[data, …pubkeys, …refund]`. The secret is an ordinary NUT-11
   P2PK secret, `["locktime", T]` and `["refund", R′]`, and `E_j` goes on the
   proof as `p2pk_e` (`pe`, 33 bytes, in a V4 token). cashu-ts strips it before
   any request leaves for a mint.
5. **The name, proved**, only where the keeper named one of this phone's IDs
   for that contact (NAME THIS ID, below: `cidPayAs`), or the payment is sent
   back, and only once this phone's own ID is in use (shown, or its words
   restored): `from` that ID and
   `tag = SHA-256("foxy-cashu-id-from-v1" ‖ x(d_payer·ID) ‖ E)`, worked out
   natively (`cashuIdTag`), `E` one of the pieces' E. Any other payment names
   no ID: no `from` and no `tag`.
6. **Deliver**, NIP-17 gift-wrapped over Tor (`nostrSend`, the road a NUT-18
   payment and a till's cashier take) to one of the sixteen keys the delivery
   key moves to on the UTC day it is posted, picked at random, and one to five
   seconds later the same message to one of the next day's (the drop boxes,
   below), each to the three relays the receiver's inbox may listen on. The
   message:

       { "v": 2, "type": "foxy-cashu-id", "token": "cashuB…", "E": "<66 hex>",
         "from": "<the payer's ID, 66 hex>"?, "tag": "<64 hex>"?, "note": "<at most 140 characters>"?,
         "mk": "<64 hex>"? }

   `mk` is a random 32-byte copy-mark secret kept on the outbox row (and carried in the recovery copy). The first wrap keeps
   a random outer key and random day-key slot; later copies (kind 0 daily re-sends, kind 1 next-day copies) sign their outer
   wrap with `SHA-256("foxy-cashu-id-copy-v1" ‖ mk ‖ day (4, big-endian) ‖ kind)` (retried once with `0xFF` if 0 or ≥ n) and
   pick their day-key slot deterministically from that key, while the seal inside keeps a fresh random key. Once the receiver
   has dealt with the payment (taken, seen, kept there, sent back, or refused for good), it derives those per-day public keys
   so SOMETHING NEW's background look stays quiet for later copies. Before a daily re-send, the payer checks the mint and
   skips re-sending if the payment is already spent.

The payer's history row says `To <name>`. The token goes into the outbox
(`foxy.cid.outbox`, written as money is) before it is sent, with `E`, the
refund key, its index and its row. The confirmation says once: "If <name> has
not collected it in 30 days it comes back to you, here or wherever your words
are restored." It does not promise when it arrives.

A mint that does not say it honours a lock (NUT-11) is refused before anything
is made, as the till refuses one.

**Other wallets.** NUT-28 needs nothing of the mint, and any wallet that has
the ID's key and blinds as cashu-ts does can pay it, by Foxy's envelope or by a
NUT-18 `PaymentRequestPayload` (`{ id?, memo?, mint, unit, proofs }`) wrapped to
the delivery key, with `E` on each proof and no locktime or refund needed.

## The drop boxes

A payment is never wrapped to the delivery key `Q` itself, but to one of
sixteen keys of the UTC day it is posted on, each `Q` moved by a number anyone
holding the ID string can work out (`CashuID.dropTweak`, 08e-cashu-id.js
`cidDropKey`):

    t = SHA-256("foxy-cashu-id-drop-v1" ‖ Q ‖ day (4 bytes, big-endian) ‖ j)    (once more with 0xFF appended if not 0 < t < n)
    key(day, j) = x(lift_x(Q) + t·G)

`day` is the unix time divided by 86,400, `j` from 0 to 15. The receiver opens
`key(day, j)` with `q′ + t`, `q′` being `q` or `n − q`, whichever has the even
point. The ID string does not change: `Q` is all a payer needs, and the
derivation's version is its tag (`-v1`). tests/fixtures/cashu-id-vectors.json
(`drop`) holds the page, harness.js and libsecp256k1 to the same keys.

**Posting.** The payer picks `j` at random for the day it posts, and one to
five seconds later, on a circuit of its own, sends the same message once more,
to a random key of the next day (`aheadDay`, `cidAheadAll`): seconds, so the
page is surely still awake to send it. The two wraps share no bytes (each has a
fresh seal and wrap key) and each envelope carries filler of its own random
length (`pad`, `cidPad`: none to half the token, at least 256 bytes, never
past the 32,767 bytes a send may carry, and no `pad` at all where none fits), so each
wrap's NIP-44 size bucket is drawn afresh. That blurs the size, it does not hide
it: by the NIP-44 padding rule, a wrap of a token of about 1.2 kB lands in one of
three buckets (about 4.2, 4.9 or 5.6 kB) and two wraps of it share one about a
third of the time; a small token of about 400 bytes has two buckets (about 2.5
and 3.5 kB) and its wraps share one four times in five. What pairs the two wraps
is their size and that they are seconds apart. A second wrap sent on any day
but the one before its own (the page slept between the two, even only into the
wrap's own day, when the receiver may have finished that day's listen) goes to
today's keys instead, and a new next-day wrap is set behind it. One no relay
takes is tried again as the first wrap is: once a minute, once a quarter hour
after thirty tries. The daily resend of a
payment not yet collected goes to the day it goes on, with fresh filler, and its
second wrap to the day after.

**Listening.** Every listen of one ID is the same eleven REQs of exactly 48 keys each,
covering the window (today and thirty-two days back) three days to a REQ, each
from two days (NIP-59's backdating) before its oldest day. A REQ holds the
sixteen keys of each of its days that is asked, and keys made for that REQ and
held by nobody for the rest, shuffled. The days asked are today and every day
since the last listen that finished (`foxy.cid.heard`); the whole window when
the phone has never finished one (a first listen, a restore). So neither a REQ's
size nor the number of REQs says how long the phone was away. A listen is
finished when the relay has answered every REQ to its end (EOSE, and no page
left to ask); one cut short (Foxy put away, the relay refusing a REQ or dropping
the socket with no other relay to go to) marks nothing, and the next asks the
same days. A day finished is not asked again: what was posted after the
phone's last listen of a day is found by its second wrap among the next day's
keys. A listen open across midnight (UTC) is closed at a random moment in the
new day's first hour and opened again on the new day's keys a random 0 to 60
seconds later, so one listen's end and the next one's start are not one
instant. A payer whose clock is a day behind posts to
yesterday's and today's keys, and is still heard; one a day ahead is heard a
day late.

**Two relays a listen, one at a time.** The REQs go to one relay of the ones
listened on (the three a payment goes to, less relay.damus.io, which a payer
still posts to and Foxy no longer asks: Build 30),
picked at random, on a circuit of its own; once it has ended every REQ, the
same REQs go to a second (`cashuIdRelaysWanted`). A payer's wrap can sit at one
relay of the three, and a day one relay answered empty was never asked again.
One that fails, drops the socket, refuses a REQ (CLOSED), sends a NOTICE before
ending them, or leaves thirty seconds without ending the next of them or
sending a wrap (`relayDeadline`, counted from the first REQ having gone, so a
slow circuit is not counted) is let go and the next is tried. A payment is
still posted to all three. Its sender counts it as sent once two relays this
listen reads have taken it (relay.damus.io does not count toward the two), or
once one of them has and the rest have answered or three seconds have passed
(NostrDelivery `quorum`). Only this inbox leaves relay.damus.io out: the till's,
a request's, the card box and ANY WALLET listen on every relay, damus too.
A relay skipped for refusing listens is asked again where skipping it would
leave this listen fewer than its two relays.

**A REQ cut short is not heard.** A relay answers at most 500 wraps a page,
and a REQ is read back eight pages. A REQ whose answer was cut (its last page
full with older wraps before it, a full page all in one second, one that
reached its `since`, or a page filled by wraps too large to read) is not
handed back as heard, and the listen answers "0": its days are asked again.

**`Q` itself is never asked for.** It is all a relay needs to work out every
day's keys, past and future, so a single REQ naming it would undo the drop
boxes for good at that relay. A Foxy from before this build wrapped payments to
`Q`; this build does not hear such a payment, and it comes back to its payer
(`cidWatch`) at its locktime. An ID shown before this build was asked for by `Q` at
every listen: a relay that kept those logs can tie that ID's earlier listens,
and, holding `Q`, works out its day keys too. For it, the drop boxes protect
nothing; a relay that kept no logs learns nothing from what is asked now.

**ANY WALLET keys.** Each request's key (below) is heard for a year: at every
listen in its first day, once a UTC day in its first month, once a week after
(`foxy.cid.any`: each id, when it was made and the day it was last asked). Its
keys are asked in REQs of their own, 48 to a REQ padded as above (one REQ per 48
codes due), at all three relays as a request's inbox is (another wallet may post
to only one of a code's relays, and the key is the same at each, so asking all
three tells them nothing more), a random three to thirty seconds after the day
keys. A code is marked asked only once every relay asked has ended every one of
those REQs or failed, and one has ended them (`_cashuIdAnyHeard`); Foxy put away before then asks it again at the next
listen. At most 960 codes are kept: the 961st drops the oldest, which is no
longer heard. Money paid to a code more than a year old, or one dropped so, is
not heard and is lost: it is locked to this phone's key, and the payer's wallet
has no refund unless it added one. A restore forgets every code (What a
restore loses, below).

## Several IDs

A visit to MY ECASH ID shows the last ID it showed again, for as long as no
payment has come to it; once one has, the next visit shows the next fresh ID
from the same words (the keeper, 2026-11-27: "Don't generate a new one until a
payment has been received."). Before that rule every visit showed a fresh one,
so each person given one held their own and a holder could count only what they
sent; now an ID shown to two people before either paid is held by both (below).
Every ID ever shown stays open and keeps taking payments.

**The same ID until it is paid.** At a visit the phone looks at the last ID it
made, `next - 1` (`cidUnpaidLast`). It is shown again, as an ID reopened from
its HISTORY is (counted as shown, hot for a week, no counter moved), when its
row says this phone made or showed it (`c` or `s`) and nothing has been paid to
it: no `p` on its row (written when a delivery heard on it was money shaped:
taken, kept, waiting at another mint, or sent back) and no receive in HISTORY
that names it (`cidRowIx`), and it has no name (`n`). A named ID was given to
someone: shown to the next person, their payments would be filed under that
name, the two could link themselves through what this phone sends the named
contact (`cidPayAs`), and the name would show on MY ECASH ID outside the lock.
Otherwise a new one is made, as below. After a
restore the last index has no row on this phone (the lost phone may have given
it out), so the first visit makes a new one. What this gives up: an ID shown to
two people before either paid is held by both, so MY IDS cannot tell their
payments apart (the money is safe; each payment is still locked to keys nobody
saw before), and the two could compare notes and see they were given the same
code. It asks nothing new of the relays:
fewer IDs are made, so a listen asks for fewer.

**A visit, and the counter.** A visit is MY ECASH ID opened from home's round
button or from the menu's ECASH ID. A redraw, a return from SHARE or from the
background, an ID shown again from its own HISTORY, and a rename are
not. When a new ID is due, the phone keeps the next index in `foxy.cid.ids` (`next`), and writes
`next = k + 1`, with when ID k was made on its row (`c`), before it asks for
ID k's keys and draws the code: an ID shown and then forgotten would
never be listened to. When storage will not take the write, no new ID is
shown: the last one written is shown again, and the log says so. A visit where
nothing was shared still uses its index: a code on a screen can be scanned in a
second, and nothing proves it was not. A phone that showed its one ID before
there were several has ID 0 shown again until it is paid (a receive filed before
there were several is ID 0's), then index 1.

**Which IDs a listen asks.** Up to fifty IDs, every one at every listen, as the
one ID always was. Above fifty, ID 0 and every hot one (paid, or shown, in the
last week) at every listen; a quiet one (in the last thirty days) once a UTC
day; every other once a week. Nothing ever takes an ID out of the weekly turn.
Each ID is asked for its own days: from the day after its own last finished
listen (its `h`, ID 0's in `foxy.cid.heard`) to today, the whole window when
it has none. A listen carries at most 6,144 (index, day) pairs; the IDs that
can wait are left for the next (`cidIdsPlan`).

**All of a phone's IDs are asked together, on one socket at one relay**, as one
ID always was (`cashuIdInboxOpen {ids, any}`, `CashuID.listenAsks`). Each ID's
sixteen keys of each of its days fall in the window's eleven three-day groups;
a group gets one REQ when it holds none, otherwise the next power of two at or
above the REQs its keys fill, 48 keys a REQ (three days of one ID, or one day
of three), the rest filler worked out for that REQ from its own keys' secrets
and a secret of the day made from the seed, so the same listen asked twice in
one day is the same REQs (two laid side by side leave no real key alone) and
the next day's are others, its `since` two days before its
group's oldest day. One ID alone is the eleven REQs above. At most sixteen REQs
are open at once: the rest wait, and each that ends is closed (`CLOSE`) for the
next while any wait. Today's group goes first (Build 30), so a payment made
while Foxy was away is read in the listen's first seconds: the last eight of
its REQs (the IDs that matter most, given last) go first and stay open for a
payment arriving while Foxy is in front, then the older groups, newest first,
then the rest of today's group, last, where the REQs sent last stay open as
before. The phone
hands each ID back as heard as soon as its REQs have all ended
(`_cashuIdHeard`): a listen cut short keeps what it finished.

What one listen costs (48 keys a REQ, about 3.3 kB each), from
`tests/cashu-ids.js`, which counts it by the same rule:

| IDs | a listen | REQs | about |
|---|---|---|---|
| 1 | any | 11 | 36 kB |
| 50 | later the same day | 42 | 136 kB |
| 50 | back after three days | 74 | 240 kB |
| 200 | later the same day (hot ones) | 26 | 84 kB |
| 200 | the first of a day (hot, quiet, a seventh of the dormant) | 92 | 299 kB |
| 1,000 | later the same day (hot ones) | 12 | 39 kB |
| 1,000 | the first of a day, the week after a restore | 2,816 | 9 MB |
| 1,000 | the first of a day after that | 584 | 1.9 MB |

**CHECK NOW** is no longer on MY ECASH ID (the keeper, 2026-11-27): the phone
listens at every open and every return to the foreground, after every connect,
and keeps today's REQs of ID 0 and the hot IDs (the one on the screen among
them) open while Foxy is in front. The wallet's `cashuIdCheckNow` (every known
ID at once, each for its own days) stays for the tests.

**Against the thirty days.** A dormant ID is asked when its own last finished
listen is a week old. A phone opened once a week asks it at every open, for
every day since, so a payment made the minute after a dormant ID was asked is
found within thirteen days at the most, sixteen before its locktime's day. A
relay that drops old events still holds the payer's daily resend of the day,
which the weekly ask covers.

**Where that holds.** A listen carries at most 6,144 (index, day) pairs. Past
that the IDs that can wait take turns: among the dormant ones (and among the
quiet ones), the one heard longest ago is asked first, then the one shown or
paid most recently (`cidIdsPlan`). With one listen a day, measured by the same
plan (`tests/cashu-ids.js` 20, and a sixty-day run of the page's plan): up to
about 2,000 IDs every ID is asked within about two weeks (2,000 shown long ago:
eleven days at most; 2,600 after a restore: fourteen), so the thirteen days
above hold up to about that many, a little more with Foxy opened more often.
At 5,000 an ID can wait 27 days. At 12,000 every ID is still asked, but up to
65 days apart, longer than the thirty days a payment waits: a payment to such
an ID can go back to its payer before this phone hears it. Each open of Foxy
in a day adds a listen, and its own share.

**Names, and what each ID received.** The phone cannot know whom an ID went
to, so the keeper can name it (the pencil on MY ECASH ID, NAME THIS ID?, at most forty
characters); one with no name is "Ecash ID 7" wherever it is shown. MY IDS
lists every ID made on this phone, named or not, newest first, with when it
was made and what it received. Every payment taken in on an ID has its HISTORY
row stamped with that ID's index (`cidIx`); a receive filed before there were
several has none and was ID 0's, the only one there was. MY IDS counts, and an
ID's own HISTORY shows, the rows one rule picks (`cidRowIx`): settled
receives taken by an ID, the row where the money came to the ID and not its
walk home from another mint, never a payment out, a request's payment (ANY
WALLET), money that came back, or a delivery still waiting for an answer or
refused. HISTORY keeps its latest five hundred rows, so a count reaches as
far back as HISTORY does, and clearing HISTORY starts the counts again. The contact whose payment to an ID proved who paid,
in a payment this phone took in, is kept beside it (by the tag above); one left waiting or kept for later notes nobody.
Nothing is guessed. A payment proves that its payer holds an ID, not that this phone gave it to them, so nothing this
phone sends is chosen by it. When this phone pays a contact, it names itself as the ID the keeper named with that
contact's name (NAME THIS ID, compared with no case): one ID of that name, and one contact. Every other payment names
no ID at all: no `from` and no `tag`. One ID named to several people would let them compare notes and tie together
whom this phone pays; an ID named for one person tells that person nothing new. A payment sent back names the ID it
came to, the one its payer already holds.

**What a payment that names no ID gives up.** Its receiver reads it as "From an Ecash ID" (on Build 26, "From a Cashu
ID"), on its HISTORY row, on the card for a payment at another mint ("An Ecash ID") and on the walk home ("From a Foxy
ID, came home from …"). It offers no SEND IT BACK and does not run a remembered one: the card asks instead, and
the money goes back to its payer by its refund key after its locktime, whether the receiver leaves it waiting (dropped a
day before the locktime) or never hears it. Nothing is noted beside the receiver's ID in MY IDS. Every check of the
money is the same: a receiver on any build takes it as it takes a payment from a payer whose ID is not in use.

**The list across a restore.** Once a UTC day, at a moment of it picked at
random, whether or not anything changed, a copy of the list goes to this
seed's recovery key, wrapped as a payment's copy is: the count, every named or
paid ID's index and name (the newest 200) and when the copy was made, never a
key. No visit, name or payment sets or moves that moment (Restoring, below). It
is believed only with its tag, the paying key's HMAC (`cashuIdEphemeral`) over
the copy's digest times G at locktime 0, which no payment has: nobody without
the words can name this phone's IDs, push its count up, or make an old copy
look new. A restore drops the rows on the phone (they may be another seed's),
listens a thousand indexes deep by the rule above (a thousand never heard,
spread over the first week by index modulo seven, then weekly), and shows ID
1000 at its next visit. A list copy made before the restore, read back, puts
the names back on their indexes (the newest copy's name where two say
different ones; a name given on the restored phone stays) and raises the count
to a thousand past its own, so the IDs shown after the last copy went are
listened to as well. An index paid with no name back is listed as "Ecash ID 7",
to be renamed. A name given after the last copy went does not come back. A restored phone's MY IDS holds ID 0,
the IDs it makes from then on, and the indexes it learned of from a payment or
from the list copy, those with no time on file ("Date not known"). It cannot
list an ID of the lost phone's that was never paid and never named: nothing
that survives says it was ever shown, though it is still listened to.

**What a payer, an old build or another wallet sees.** ID k is an ordinary ID
string; nothing in it is an index or says it is one of several. Build 26
restored from the same words listens on ID 0 only: payments to the others go
back to their payers after their locktime. Build 26 takes a payment that names
no ID as "From a Cashu ID", and one that names an ID it keeps as a contact as
from that contact (`tests/cashu-ids.js` runs Build 26's own wallet to see it). A
build before the rename reads only strings that start `foxyid1`: a new string
starts `ecashid1`, so a phone on such a build cannot add it until it updates;
the body after the prefix is the same, and a payment between them works as
before once the contact is kept.

**Money.** A delivery heard on ID k is taken exactly as one to ID 0, signed by
ID k's key: the phone names the index with the delivery, and the page writes
it into the text (`heardOn`, a payer's own overwritten), so a delivery kept for
later or waiting for its receiver is signed by the right ID. `foxy.cid.seen` is
for every ID together: the same delivery on two IDs, or twice on one, is taken
once. A delivery locked to one ID and left in another's box is refused with
nothing signed. Every bound on what a delivery can make the phone do is per
phone, not per ID, so a payer holding three IDs can do no more than three
strangers.

**What timing gives away.** Every due ID is asked in one listen on one
circuit, so a relay that is also a payer of two of this phone's IDs (it knows
their keys) sees both asked together, and learns they are one phone's; a payer
who watches when its payments to two IDs are collected can see them taken in
the same second. That is the price of asking them together (asking each on its
own circuit does not scale). Nothing else ties them: no key, no string, no
bytes in common. A relay sees, from a listen's size, roughly how many keys are
asked: powers of two a group, not each ID's days.

## Receiving

The receiver's phone listens on the drop boxes (above), NIP-17 gift wraps
(kind 1059), page by page (500 to a page, up to eight, each reaching back from
the oldest of the last with `until`), while Foxy is in front, and only once the
ID is in use on it: MY ECASH ID shown, or its words restored. For each
delivery:

1. **Read and bounded**: at most 64 kB and 100 pieces, a token in sats or
   dollars at a mint address Foxy would use, every piece a P2PK secret with an E
   that is a point and a DLEQ, no piece named twice, none taken before
   (`foxy.cid.seen`, by a hash of each secret). Anything else is dropped before
   anything is written.
2. **At a mint this phone uses**: the one it is on, its home, every mint it has
   connected to or used, the till's. A delivery at any other mint, in sats or
   dollars, is its receiver's to decide (below).
3. **The mint's own ecash**: its keys (fetched when they are not here; a mint
   that does not answer is asked again no sooner than a minute later, then two,
   four, and never more than once an hour), the unit's keysets, and every
   piece's DLEQ verifying.
4. **Signed by the phone** (`cashuIdSign {pieces: [{secret, e}], index}`), with
   the ID key of the ID whose key the delivery was heard on: for each
   piece, native works out `r₀` from `d·E` and its lock key: `d + r₀` where
   `data = ID + r₀·G`, `−d + r₀` where `data = −ID + r₀·G` (a payer that blinded
   the other parity); any other key refuses the whole request. It signs SHA-256
   of each secret by BIP-340. The one-time key never leaves native code: a page
   that chose its own E knows `r₀`, and from the key would have `d = k − r₀`.
5. **Locked to that key alone**, by cashu-ts's own reading of the secret
   (`onlyLockedTo`): no other key, no SIG_ALL, and any locktime at least a day
   out.
6. **Named only when proved**: `from` is believed only where `tag` is the one
   this phone works out from its own `d` and `from` (`cashuIdTag`) and `from` is
   a contact; the history row says `From <name>`, otherwise `From an Ecash ID`. A
   payment with no `from` (its payer named no ID for this phone, or its ID is
   not in use) is taken the same way, `From an Ecash ID`.
   What the tag binds is the pair (`x(d_payer·ID)`) and one `E`, and nothing
   else of the delivery: not its mint, amount, note or pieces. Whoever has read
   one tagged delivery (its receiver, or anyone holding the delivery key's
   secret) could put the same `from` and `tag` on another delivery that uses the
   same `E`. A forged `from` changes only the name on a history row and the
   offer of SEND IT BACK; it never moves money, since a delivery is taken only by
   its pieces' own lock. Binding more would change the wire every earlier build
   reads, so it is left as it is for now.
7. Taken in as any locked ecash that arrives signed for (`receiveToken`), with E
   removed: swapped at its own mint, at once. A mint of this phone's that it is
   not on is swapped there by a wallet made for it, the phone staying where it
   is, and the money stays at that mint until it is moved (TRANSFER).

With no route, or while a mint's keys are to be fetched, a delivery at a mint
this phone uses whose every piece has a locktime more than a day out is kept
(`foxy.cid.inbox`, fifty and a megabyte at most) until a day before its
locktime, and taken when it can be. One with no locktime is not kept: the
relays still hold it and it is read again on the next listen. The same delivery
twice, from three relays or a resend, is one receipt.

## Receiving from a mint you don't use

The payer cannot know which mints the receiver uses, so the receiver decides
(`cidForeign`). Nothing is asked of that mint, or of the receiver's own, until
the receiver answers: a mint that heard from this phone on arrival would learn
that Foxy had just opened, and the invoice for the way home would name the
default mint, for anyone who knows the ID. Within a cap of five such deliveries
an hour (`foxy.cid.foreign`, kept across a restart), and outside that mint's
backoff:

1. it is written down as it came, unchecked and unquoted (`foxy.cid.offers`),
   and a card asks (`cidOfferCard`, in the app's card style). Nothing is signed
   until it is answered:

       PAID AT ANOTHER MINT
       Carol sent you 300 sats at forge.flashapp.me, a mint you don't use.
       [ ] Always do this for forge.flashapp.me
       BRING IT HOME
         Foxy asks forge.flashapp.me for the fee first.
       KEEP IT THERE
       SEND IT BACK
       DECIDE LATER

2. with a route, on any answer, its keys are fetched and every check above is
   made by them; a mint whose keys do not come, whose keysets do not hold the
   pieces or whose DLEQs do not verify (a fake one) is backed off, and nothing is
   taken or kept: the card's payment waits no more;
3. BRING IT HOME on one not quoted yet asks the way home first
   (`cidHomeQuote`): an invoice of the default mint for what would land, that
   mint's melt quote for it, and both mints' fees for the pieces, stepped down
   until the whole cost fits inside the payment (and everything else waiting at
   that mint in the same unit), with nothing taken. The same card then shows
   the fee under BRING IT HOME ("fee about 10 sats"), and a second BRING IT
   HOME takes it.

   The amount is in the delivery's unit ("$3.00"), and the name is the
   contact's where the payer proved it (above), "An Ecash ID" otherwise. Under
   BRING IT HOME is the fee the way home was quoted at, in the delivery's unit,
   and what it lands as where that is another unit ("fee about $0.06 · lands as
   3,875 sats"). With more waiting at that mint in that unit the card says so
   ("One more payment waits there, $4.50 in all: BRING IT HOME brings them
   together"), and the fee is for the whole.

- **BRING IT HOME** takes the pieces at that mint (signed for, swapped in by a
  wallet made for it, the phone staying where it is) and carries the sum to the
  default mint as one payment (`bringHome`, the carry-home job, `MONEY.md` §7):
  sats as sats; dollars melted at that mint into Lightning and minted at the
  default mint as **dollars** where it issues them on an active keyset (at that
  mint's rate), as **sats** where it does not. The row at home says what left
  and what landed: `From <name>, came home from <mint>, fee <x> sats` for sats,
  `From <name>, came home from forge.flashapp.me as 3,901 sats, fee $0.06` or
  `… as $2.94, fee $0.09` for dollars; the fee is what was taken, less any
  change of the route's reserve (which stays at that mint, this phone's), less
  what landed was worth there. A walk home that fails after the take (a mint
  did not answer) or after the melt (the claim did not come) is finished on the
  next launch, connection or return (`carryResume`, `finishMove`), in the unit
  it lands in; the money is this phone's at that mint meanwhile and is never
  thrown away. A crossing that was paid and never claimed is dropped an hour
  after its invoice is still unpaid (`finishMove`): a fake mint that says it
  paid ends with nothing kept.
- **KEEP IT THERE** takes the pieces at that mint, and that mint is one this
  phone uses from then on (`cidUseMint`: in its mint list, on SWITCH MINT like
  any other, off `foxy.cid.brought`). What comes there later is taken as at any
  of its mints, with no card, and so is anything else waiting there.
- **SEND IT BACK**, shown only where the delivery's `from` is proved by its tag
  (a payment that names no ID has none, and goes back to its payer by its
  refund key after its locktime instead) and this phone knows where to send it (the ID is a contact, or one it has paid
  before: `cidBackTo`), takes the pieces at that mint and at once pays them back
  to the sender's ID as a payment to a contact, at the same mint (`cidPay`: a
  one-time key, a locktime, a refund key, a copy to this seed's recovery key),
  for what was taken less what that mint charges to make it. No crossing and no
  fee beyond the mint's own. Its rows: `From <name>, sent back` and `Sent back
  to <name>`. A pay-back that fails after the take leaves the money at that
  mint, this phone's, and the mint is then one it uses; the row says
  `From <name>, kept at <mint>: it could not be sent back`.
- **The tick** ("Always do this for <mint>") remembers the answer for that mint
  (`foxy.cid.choice.<host>`: `home`, `keep` or `back`), and a remembered answer
  runs with no card: that mint (and, for BRING IT HOME, the default mint) is
  asked as the delivery arrives, because the receiver said so. BRING IT HOME remembered is what every such delivery did
  before there was a card; SEND IT BACK remembered for a payer this phone
  cannot send to asks instead. SETTINGS > OTHER MINTS, there only while an
  answer is remembered, lists them and forgets one, or all: the next payment at
  that mint asks again.
- **Doing nothing**: the card closes (DECIDE LATER, or a tap outside) and the
  delivery waits (`foxy.cid.offers`, at most ten, a quarter of a megabyte),
  unasked again, in no balance, listed in HISTORY as a pending row `From
  <name>`, "At <mint> · tap to decide"; tapped, the card opens again. It is
  dropped a day before its locktime, when its payer may have it back.

**Too small, or no way home.** A delivery smaller than its crossing's fee (the
quote leaves nothing to land) shows the same card with BRING IT HOME grey and
the reason under it ("Too small to bring home: the fee would take all of it."),
so KEEP IT THERE and SEND IT BACK remain. With BRING IT HOME remembered it waits
with no card, and a later delivery at the same mint in the same unit is quoted
with every one waiting there: when the whole is worth crossing they all come
home together. A way home that cannot be quoted backs that mint off; the card
shows BRING IT HOME grey with why, and a remembered BRING IT HOME takes nothing
(the relays still hold it, and it is read again on the next listen). A mint
first met by bringing a payment home from it, or by sending one back, is in this
phone's lists from that visit and is still not one it uses: what comes there
later asks again, or runs the remembered answer.

**For other arrivals.** `FoxyWallet.bringHome({ mint, unit, amount, toUnit?, name?,
hash?, before? })` carries money this phone already holds at a mint it does not
use home by the same job, dollars or sats, and `bringHomeQuote(mint, unit,
amount, pieces)` prices it first; a till's or another cross-mint arrival can
use the two as they are.

## Any wallet

MY ECASH ID shows its code with SHARE and its X; it has no ANY WALLET button, and
the screen that button opened is gone, so a wallet that is not a Foxy has no way
to pay an Ecash ID until something shows the request again. What stays is the wallet's half: for a
payer whose wallet cannot blind (Minibits, Cashu.me, any wallet that reads a
NUT-18 request), `cashuIdAnyRequest` (`cidAnyRequest`) makes a standard payment
request, and a payment to it comes in by the ID's inbox as ever. Its fields, as
cashu-ts encodes them (`creqA…`):

| field | |
|---|---|
| `i` (id) | 8 hex characters, random, new at each opening |
| `a` (amount) | none: the payer chooses |
| `u` (unit) | the balance the phone is in (`sat`, or `usd` where it holds dollars), dollars first where it holds both |
| `m` (mints) | this phone's mints that issue the unit and honour a lock (NUT-11), the default first, then the one it is on and the others it has connected to; five at most |
| `s` (single use) | true |
| `nut10` | `{ k: "P2PK", d: <key>, t: [] }`: a **fresh key from the seed-derived lock pool** (`takeLockKey`, account 10', as a receive request's), filed as `cid-any-<id>`; never the ID key |
| `t` (transport) | one: Nostr, `[["n", "17"]]`, to the nprofile of a **key of the request's own**, the delivery key moved by the request's id (`SHA-256("foxy-cashu-id-any-v1" ‖ Q ‖ id)`, `cidAnyKey`), naming the three relays its inbox listens on (`NostrDelivery.fallbackRelays`); the phone listens on it for a year |

Each opening takes a new key, so no two codes lock to the same one and the mint
sees each key at one claim. Opening it puts the ID in use (the phone listens).
A payment comes to the ID's inbox as a NUT-18 `PaymentRequestPayload` with no
E, every piece locked to one key of this seed's; it is taken (`cidPoolTake`) as
any ecash locked to this phone (`receiveToken`, at its own mint where that is
another of this phone's), once per delivery (`foxy.cid.seen`), and its history
row says "From another wallet". A code paid a second time (a stale key) is
taken again: the row `cid-any-<id>` stays once paid (it is not dropped as a
request's is), so a second payer's payment is found by it. A key no row names,
after a restore from the words, is found by walking the lock path
(`lockKeyMatching`), at most five such walks an hour (`foxy.cid.walks`). A
payment at a mint this phone does not use is refused: the request names only
its own. With no route it is not kept: the relays still hold it, and it is read
again on the next listen.

What it costs beside the ID: the code names a key of its own and the relays,
not the delivery key, so holding it does not say which ID it belongs to; but
the key is asked for over a year (ANY WALLET keys, above), so the relays can
tie the days its REQs are asked to each other; and the payer sees an ordinary
lock key, as for any request. A code is good for a year; money paid to a code
more than a year old is not heard and is lost. No screen of the app shows an
ANY WALLET code today (MY ECASH ID shows the ID alone); a screen that shows one
again must say the code is good for a year.

## Paid to the ID key itself

A payer that locks to the ID as it is (its `data` the ID's x, either parity, no
blinding: a wallet handed the ID's key with no word to blind it) shows the mint
the ID at the claim, and every such payment is then linked there. The phone
signs nothing for it by itself (`cidBare`). After the delivery's shape and its
mint (one this phone uses) are checked, the card asks, once a page load for each
delivery (`_onCashuIdUnblinded`):

    PAID TO YOUR ID KEY
    <name, or Someone> paid you without blinding the key. Taking it would let
    the mint link your payments together.
    LEAVE IT
    TAKE IT ANYWAY

- **LEAVE IT**, the default, takes nothing and says nothing; the delivery is
  noted as left (`foxy.cid.left`) and not asked again. Where it carried a
  locktime and a refund key, its payer has it back after the locktime.
- **TAKE IT ANYWAY** has the ID key itself sign for that delivery's secrets
  alone, by an action of its own (`cashuIdSignUnblinded`, which signs only
  secrets locked to the ID as it is and logs every signing), and takes it as
  any receipt; the history row says "From <name>, unblinded" ("From someone,
  unblinded" for a payer that did not prove who it is).
- Closed with neither, nothing is decided: it is asked again the next time Foxy
  reads it.

The name is a contact's only where the payer proved it as above (`tag`, with
its E on a piece). A delivery mixing pieces locked to the ID itself with others
is refused, and one at a mint this phone does not use is refused. A blinded
delivery never shows the card.

## The payer's outbox

- **Sent** only once a relay has said OK.
- **Copied**, once a relay has taken it, to this phone's own recovery key
  (Restoring), at the next moment of the phone's daily clock, never with the
  payment. A payment collected before its copy goes sends none. Until a relay
  takes the payment it is tried once a minute (every quarter of an hour after
  thirty tries), and at once when the route comes back: the till's outbox rules.
- **Sent again** once a day while the mint says its pieces are unspent and
  the locktime has not passed.
- **Collected** when the mint says every piece is spent: the row is done and
  the history row settles.
- **Back** after the locktime, with pieces still unspent, whether or not a
  relay ever took it: the payer's refund key (found again from the words if its
  row has gone) opens each piece's blinded refund key and signs, and they are
  swapped in. The mint refuses the refund key before the locktime (NUT-11), so
  nothing can take back money the contact can still collect. The history row:
  "Came back: <name> did not collect it".

**Restoring.** The words do not bring storage back, so the outbox is copied
where the words can find it. Once a relay has taken a payment, a copy of its
row (the token, `E`, the contact's ID and delivery key, the locktime, the refund
key and its index, the name) is gift-wrapped (NIP-17) to the x-only public half
of this phone's **recovery key**, `m/129373'/20'/3'/0'/0'`, to the same four
relays, at the next moment of the phone's clock (`cidClockAt`): one moment of
each UTC day, picked at random, at which every copy still to go goes, and the
list copy with them whether or not anything changed. No payment, visit or name
sets or moves it, so a relay cannot pair a copy with a payment by when they
came, and a payer of two of this phone's IDs cannot tie them by a wrap to the
one recovery key coming after each. A page asleep at the moment sends at its
next catch-up; a send no relay took is tried again one to thirty minutes on.
The recovery key is not the delivery key, is in no string, is never shown, and
nothing else is sent to it.

A restore from the words (`cidRestored`) listens on the recovery key, thirty-two
days back, for a week (`cashuIdCopiesOpen`), and rebuilds each outbox row from
its copy (`cidCopyArrived`), once by its token: the same copy from three relays
is one row. A copy is believed only where this seed made it: its refund key is
this seed's lock key at the index it names, and every piece's E is one of the
throwaway keys this seed's paying key gives for that contact, index and
locktime, the contact's ID blinded by it at slot 0 and the refund key at slot 1.
Its public half is on every wrap a relay holds, so anybody can send it
something; nobody without the words can make a copy that passes. A copy whose
every piece the mint has as spent (collected, or brought back) is nothing to
rebuild. A rebuilt row is watched like any other: sent again daily, collected,
or brought back by the refund key after its locktime ("Came back: <name> did
not collect it"). What is lost with the phone is only a payment whose copy had
not gone yet: one no relay took, or one paid since the clock's last moment (at
most about a day, or until the first open after the next moment). Its contact
can still collect it; only if they never do, it stays at the mint.

**What a restore loses.** The names given to IDs, and how many were shown,
come back from the list copy while a relay holds one (Several IDs, above);
without it the restored phone listens a thousand deep and lists an ID once it
is paid. Beside an outbox row whose copy had not gone, a
restore loses the ANY WALLET codes this phone showed (`foxy.cid.any`: their ids
are random, not from the words, and are not in a backup). A restored phone
listens for none of them, so money paid to an old code after the restore is not
heard and is lost, as for a code past its year. Which days were finished
(`foxy.cid.heard`) is lost too, which costs nothing: the first listen asks the
whole window.

## What each party learns

| who | learns | does not learn |
|---|---|---|
| a mint | at each claim, every piece's blinded lock key and blinded refund key (`P′`, `R′`), the locktime to the day and a random second, the amounts; for a refund, `R′` signing | the ID, the refund key, the delivery key, who paid whom, or that two payments went to one ID or came from one payer: no key is seen twice |
| a mint this phone does not use, paid at | nothing until the receiver answers (it is not asked anything before; nor is the default mint); then what any mint learns at a claim, and as the payment is brought home, an invoice of this phone's default mint for what lands: so which mint that is (its Lightning node), and when this phone came to collect. Sent back, a fresh payment locked as any to a contact; kept there, this phone as one of its users | the ID, or anything of other payments |
| a relay | two gift wraps for each payment, to keys of two days, their size and time; for the one picked to listen, when the receiver's phone listens (over Tor) and the 48 keys asked, among them a day's sixteen; within one UTC day, that the listens asking the same keys are one ID's. And wraps for the payer's recovery key at one random moment of each UTC day (or the first open after it): the list copy, whether or not anything changed, and a copy of each payment a relay took since and not collected by then; and when a restored phone listens on that key | what it holds, who sent it (the wrap and seal are signed by keys made for the one message), which payment a copy is of; and, from what is asked, that two days' listens are one ID's (no key is asked on two days), unless it holds the ID string (below) |
| the payer | the ID, the delivery key, the E, the blinded keys and the amounts of its own payments | anything of the receiver's other payments; it cannot open what it sent before the locktime |
| the receiver | the token, the E, the amount, the note, and the payer's ID only where the payer named one for this receiver (or sent a payment back) and proved it | the payer's other payments, or its refund key; which of the payer's IDs, if any, it names to others |
| anyone with the ID string | the ID and delivery keys, and that they belong together; every day's sixteen keys, so a relay handed the string ties every listen and every payment to the ID as before the drop boxes | anything paid to it |

The relays Foxy uses are its own three (`NostrDelivery.fallbackRelays`); the
nprofile the payer builds names none, so a payer sends to those three. Were the
ID a NUT-18 request, its transport would carry the relay list, telling every
holder of the ID which relays to watch for it.

### What the relays see

Before the drop boxes, every listen named the delivery key: the relays could
tie every time the phone opened, every day, to one name, the ID's whole daily
rhythm. Now, measured (`tests/attack-dropbox-2026-11-06.js`, a receive-only
phone opening about four times a day for three weeks): no key is asked on two
days, and no two days of one ID's listens share a key. What is left, plainly:

- **Within a UTC day** the listens ask the same keys: a day is one profile.
- **Anybody with the ID string** works out every day's keys. A payer can, as
  it must; a relay that is handed the string (it was shared in a chat, posted
  on a page) ties everything as before. The drop boxes keep the ID's rhythm
  from relays that do not know the ID, not from those that do.
- **A payment's two wraps**, one to a day and one to the next, go seconds
  apart; filler draws each one's NIP-44 size bucket afresh, but often into the
  same bucket (Posting, above), so size and timing together still pair them. A
  relay that pairs them can tie a paid day to the next. A day with no payment
  cannot be tied that way. A payment's daily resends carry fresh filler too, so
  their sizes vary as much, and no more.
- **An ANY WALLET key** is the same each day it is asked (a year): those REQs
  tie their days together, and relays comparing notes and watching the time can
  guess they go with the day keys' REQs a few seconds before them, so for a
  code's first month, when it is asked daily, a phone that showed one is tied
  day to day through it. A phone that never showed a code has none. (A payer
  who pays an ID daily ties its days the same way, through the wraps.)
- **IDs from before this build** were asked for by `Q` itself at every listen
  (above): for a relay that kept those logs, nothing here helps that ID.
- **Timing and Tor.** Each listen is on a fresh circuit at a random relay; the
  relays that compare notes still see when the phone is online, and with few
  Foxy phones, timing alone can tie much (THREAT-MODEL.md).
- **A payment to a day's key** tells a relay that holds no string nothing about
  which ID it is for, until that day's listen asks for the key.
- **Several IDs** are asked in one listen on one circuit (Several IDs, above):
  a relay that holds two of a phone's ID strings sees both asked together and
  ties them to one phone, and a listen's size says roughly how many keys it
  asks. A relay that holds none of them learns how many keys, not whose.
- **The copies to the recovery key** go to one key that never changes, so a
  relay sees the same name each time one goes. They go on one clock, a random
  moment of each UTC day, never when a visit, a name or a payment happens. A
  moment that passed while Foxy was away does not go when Foxy or its route
  comes back, which is when every ID is listened to, nor a second after a
  payment that waited goes: it goes once Foxy has been open and online a random
  three to thirty minutes in all since then, only time open counting and what
  is left kept across put-aways (`cidCopyLater`, `foxy.cid.copylate`), so it
  goes even for someone whose visits are always short, at a moment inside a
  visit that no listen marks. The rule: it goes once Foxy has been in the
  foreground the drawn three to thirty minutes in all, and never sooner than
  twenty seconds into a visit. The wait stops when the page is hidden, and
  time the phone says Foxy was away never counts even where no route change
  was heard. So anyone who keeps Foxy open twenty seconds or more at a time
  has the copies go, a few visits on; visits that are all shorter never send
  them (a restore then cannot read back the list's names or a payment's copy). Sent the moment Foxy came back, it went about a quarter of a
  second after the listen, and tied each day's listen, every ID in it, to that
  one key. What is left: a relay that sees a wrap to the recovery key knows a
  Foxy is open, as it knows from any listen.
- **A card's drop-offs** (money sent to a Foxy Card for pickup, and Drop Off
  lists, CARD-DELIVERY.md) are copied to the same recovery key, but not on this
  clock: each goes one to thirty minutes after the drop-off or the change, and a
  deleted Drop Off ID at once, because a phone lost before the copy goes loses
  the way back to that money. So a relay can tie a card's drop-off to the
  recovery key by time. That feature is behind its switch, off, and its timing
  is a decision of its own (TODO-LATER.md).

**Each ID lasts as long as the words.** An ID and its delivery key last for
as long as the words do; that is the point of them, and the cost. What
rotates is which ID a visit shows (Several IDs, above): each person given one
holds their own, and can count only what they sent. Anyone who has an ID can send the
receiver as many deliveries as they like (each must look like money to be read
further, and those at mints this phone does not use make it ask such a mint
anything at most five times an hour), and the relays can count them. A delivery key that leaked would let its holder read
the amount, note and E of every payment to the ID, but not spend them: that
needs `d`. The ID key leaking is the words leaking.

## The screens

MY ECASH ID is the round button at the top left of home (the menu button's
twin, with a head-and-shoulders drawing) and the menu's ECASH ID button;
both open the same screen, and each opening is a visit (Several IDs, above). The
screen is the keeper's of 2026-11-27, in the look of RECEIVE INVOICE: an X at the
top left that closes it, the title MY ECASH ID, a HISTORY button at the top right,
the line under them, "Share this with someone, and they can pay you at any time.",
the code in RECEIVE INVOICE's frame, the ID's name under it ("Ecash ID 7" where
none was given) with a pencil beside it, and one SHARE at the bottom. While the ID
is read the same screen shows the loading code, and its X cancels. A name can be
given before SHARE, and SHARE needs none. The pencil opens NAME THIS ID?, which
says "Name it as you named them in your contacts, and what you send them comes
from this ID." Opened from home, the X goes back to home; opened from the menu,
back to the menu. With no ID read yet, both say NO ECASH ID and why.

HISTORY asks the phone's lock first where one is set (Face ID where FACE ID
LOCK is on, else the PIN, "To see your Ecash IDs."; nothing is shown before it
is passed), so a phone in someone else's hands does not read as a list of who
paid which ID. Then it opens MY IDS, a card listing every ID made on this phone, newest first, four to a
card with MORE: each its name or "Ecash ID 7", with a line under it saying when
it was made ("Your first ID" for the one from before there were several) and
what it received ("2 payments · $ 1.20", each payment's dollars as HISTORY
writes them). Tapped, HISTORY shows only that ID's receives, from every mint,
its name at the top, a card above them with how many came and what they come
to and ALL PAYMENTS for the whole list again, and a row that shows its code
again, to share, rename or check (it counts as shown, and moves no counter).

CONTACTS, from home's CONTACT button or from SEND, lists the contacts; an Ecash ID reads
ECASH ID, and tapping it goes to SET AMOUNT for that contact (the payment
above), from either. An empty CONTACTS says "Scan or paste an Ecash ID or a
Lightning address to add a contact." with PASTE (the clipboard, as home's PASTE
reads it; a page with no clipboard gets a card with a field, PASTE AN ECASH ID)
and SCAN under it (the camera). An Ecash ID goes to NAME THIS CONTACT?; a
Lightning address or LNURL to the same question, starting from the name before
its @, and is kept as paying one keeps it. Nothing is paid from here. Neither
button is offered where the wallet cannot read an ID, and SCAN is not where it
cannot scan.

An Ecash ID pasted or scanned anywhere else (SEND's PASTE and camera, home's
SCAN and PASTE) pays that person (the keeper, 2026-12-11): a contact already
goes straight to SET AMOUNT for them; a new one asks NAME THIS CONTACT? first
(NEXT; a name left empty keeps it as "Ecash ID"), is kept, then SET AMOUNT.
After the amount, at a mint with two balances, CURRENCY asks which pays where
both can; where only one can, nothing is asked. Then the confirmation. From a
card's SEND, which pays Lightning only, an ID is only added.

The menu, in this order, every section shut until it is tapped open:

    BACKUP ACCOUNT    only while the wallet holds a balance and the words are not verified
    six buttons       HISTORY | ASK FOXY,  CARD | ECASH ID,  POINT OF SALE | SPLIT BILL  (the keeper, 2026-12-04;
                      HISTORY carries history's ring; CARD where CONTACTS was, 2026-12-11, CONTACTS being home's CONTACT)
    MINTS             SWITCH/ADD MINTS · TRANSFER MONEY (money at two mints or more) · SWAP and WHAT YOU HOLD
                      (a mint with two balances) · OTHER MINTS (an answer remembered)
    SECURITY          FACE ID LOCK · SET PIN · HIDE BALANCE · BACKUP · RESTORE · RESTORE LOST CARD
                      (WALLET went 2026-12-04; HIDE BALANCE was its one row)
    SETTINGS          BLUETOOTH TAP · TECHNICAL LOGS · TERMS · PRIVACY POLICY

## Shops

A shop pays an Ecash ID as any phone does. Its payment engine takes the sale,
and for each split that is an Ecash ID it sends the share as an ordinary payment
(Paying, above): every piece locked to the ID blinded by that piece's own `E`,
a locktime 30 days on and the engine's own refund key, in the envelope with a
note and no `from` or `tag`, through the drop boxes. The phone takes it as it
takes any other, "From an Ecash ID" with its note; a share at a mint the phone
does not use waits for its answer, as in Receiving from a mint you don't use. Nothing on the phone knows the shop, and
nothing is set up for it. `tests/engine-share.js` holds one delivery the engine
made to that shape, and refuses it changed three ways (a lock to the bare ID, a
locktime under a day, a second key).

## Not built

- **Delivery over the onion.** An ID names no onion address: every onion
  address Foxy has is made for one request and ends with the visit, and a
  lasting one would be a name anyone could probe. The Nostr road is the only
  one.
- **PAY FROM** across mints: a payment to an ID is made at the mint the phone
  is on, in the balance the keypad is in.
- A contact named as the holder of an ID by itself: the phone cannot know whom
  it showed a code to. Only a name the keeper gives, or a payment that proves
  its payer, puts a contact beside an ID (Several IDs).
- A restore deeper than a thousand: a phone that had shown more than a
  thousand IDs is listened to a thousand deep until its list copy is read back
  (then a thousand past the copy's count); with no copy held, payments to its
  IDs past 999 go back to their payers.
- Live listening for every hot ID past sixteen REQs: the REQs sent last stay
  open; a hot ID whose today REQ was closed is found by the next listen.
- An Ecash ID as a NUT-18 request: NUT-18 cannot yet ask a payer to blind the
  key (above). A proposal to add that marker is drafted, not sent. The
  one-time request (no screen shows it) was the stand-in.
- The one-time request with an amount, or across mints this phone does not use; and a
  payment to the ID key itself at a mint this phone does not use (refused).
- Messages between two Ecash IDs. A contact is paid and nothing else; a
  payment's note goes in its own envelope (above). An earlier build had them;
  this build drops their stores at its first boot (`foxy.msg.threads`,
  `foxy.msg.outbox`, `foxy.msg.seen`, STORAGE.md), and a first message an older
  Foxy sends to the delivery key is refused as no payment.
- A phone collecting a shop's sales itself (SHOPS). An earlier build asked a
  shop's engine for the sales locked to this ID and paid the collaborators from
  the phone; a shop's engine now pays each share itself (Shops, above). This
  build keeps that build's list of shops (`foxy.shops`), so a return to Build
  26 can still take what a shop's old engine holds; takes back, once, a sale a
  collection was minting when it stopped (`foxy.shop.runs`, from the counters
  it had reserved); shows once, as a card, the shops linked and who a
  collection still owed, those whose payout already waits in the outbox said
  sent; and shows a collection's history row as the RECEIVED row it is,
  without its orders, its order list and collaborators trimmed after ninety
  days (08g-shop-left.js).
