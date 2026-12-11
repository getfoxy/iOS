# SOMETHING NEW: notifications every 6 hours (Build 34)

The keeper's design, 2026-12-10. Code: `Foxy/Notify/`, `build/wallet/08s-something-new.js`, `build/app/26x-something-new.js`.
The relay: FoxyOps `relay/` (its own RUNBOOK).

## What the person sees
- A switch in Menu → SETTINGS, SOMETHING NEW, off by default, with one line under it: "Foxy checks your mints every 6 hours
  and tells you if something arrived. Apple and our server only learn that this is on."
- The first home screen after install, or after the update to Build 34, shows iOS's own notification question by itself, once:
  past the opening screen and its PROCEED, past the lock, with no card, menu, till or money step in front. A yes turns
  SOMETHING NEW on. Anything else leaves it off, and Foxy never asks again by itself. A phone that already allowed
  notifications (for the 15-day reminder) sees no question and stays off until the switch is turned on.
- Turning the switch on later asks iOS if it never was asked; where iOS was told no, NOTIFICATIONS ARE OFF says how to allow it
  in iOS's Settings (OPEN SETTINGS).
- The notification, only when something came: "You have something new in Foxy". No amount, no name. Shown once per finding.

## What wakes the phone
- The relay sends the same empty silent push (`content-available`, priority 5, push type background) to every phone that
  turned it on, at 00, 06, 12 and 18 UTC, each phone at a random moment in the 15 minutes after the slot.
- iOS's own background time (`BGAppRefreshTask` `foxy.new.check`) is asked for near each slot as a fallback.
- Nothing runs while the switch is off. In front, a push does nothing (Foxy is already doing all of it).

## What one run does (SomethingNewWake.swift), by 28 seconds
It only looks and notifies (the keeper, 2026-12-10). Nothing is collected, claimed, swapped or sent in the background: paid
invoices, deposits, Ecash ID payments and returned payments are all taken in when Foxy is opened, exactly as before.
1. Tor started, or brought back on the network (at most 15 s). No Tor: the run ends, cut.
2. What is owed to the relay is sent (a registration, a removal).
3. If the wallet's page is loaded (Foxy was suspended, not killed), its **background look** (`newBackground`): each mint is asked
   only about what is outstanding there (an invoice not yet collected, an on-chain address due a question), with GETs. A mint
   with nothing outstanding is not contacted. A mint that answers 429 or 5xx, or does not answer, is asked nothing more in that
   run; no question is asked twice. A reply to a problem report is looked up (the screen's own hourly lookup), waited for only
   while the run has time: a slow lookup never drops what the mints said.
   The page is not told the route is open, and while it looks it takes in no route change (`newLooking`), so nothing of its
   own starts behind the look: no held quote sweep, no claim of kept payments, no Ecash ID outbox, till or tip sends, no
   connect, no warm circuit. Once the run is over the phone tells the page the route as it is then.
4. Beside it, the Ecash ID's inbox is looked at with no seed (`CashuIDPeek`, `NewPeek`): only REQs the inbox itself sends,
   exactly as it sends them (the same 48 keys, fillers included, in the same order, the same `since`), at one relay the inbox
   listens on, picked at random, at most 16 open at once. At each listen that hears every ID, the phone keeps today's REQs
   as the inbox sent them, and makes the next day's as the inbox will send them (the page names the next day's IDs and days,
   `cidIdsNext`, by its own rules; the REQs are made by the inbox's own code with the seed in hand). The look resends those of
   its UTC day, so a relay comparing them with the inbox's sees the same REQ again. Two days after the last full listen
   there is nothing to resend, and the ID's inbox waits for Foxy to be opened. A wrap the inbox never read is a payment to
   the ID or one given back to it. Nothing is opened or taken.
5. The notification, if something was found that was not told before.
6. A beta batch, if one waits and beta reports are on (6 s left at least).
7. Tor off the network and the door shut, as when Foxy is put away (5 s are kept for this).
8. One beta step, `notify.check` (counts only), and `tor.return` for the Tor start.

Each step waits only for the time left. Every step is a question (a GET, a REQ, the collector's lookup), so a step cut short
leaves nothing half done. The run ends by 28 s whatever happens; iOS is told then.

If iOS started Foxy afresh for the push (it had been closed by the system), there is no page: only step 4 runs. If the phone has
not been unlocked since it started, nothing is readable and nothing runs.

## What leaves the phone for this
- To the relay's onion, over Tor: `POST /r {"v":1,"t":<token>,"e":"p"|"s"}` on turning on and when iOS changes the token;
  `POST /u {"v":1,"t":<token>}` on turning off, deleting the wallet, or a token change. Nothing else. With the relay's address
  empty (`SomethingNewRules.relayAddress`, until the relay is deployed) nothing is sent at all.
- In a run: mint GETs about what is outstanding, the Ecash ID inbox's own REQs again, and the collector lookup, over Tor.

## What is kept on the phone (while on)
- In UserDefaults (which iOS backs up): the switch, the push token and what the relay was told. Nothing else.
- In one file out of iCloud and computer backups (`Application Support/SomethingNew/kept.json`, readable after the first unlock):
  salted hashes of the findings already told (512 at most; never a quote id, which alone can collect a paid invoice), a random
  salt for them, the ids of wraps the inbox has read (2,048 at most), and the Ecash ID inbox's REQs for today and tomorrow
  (public keys; they tie the person's Ecash IDs together, which is why they are not backed up).
- An earlier Build 34's lists in UserDefaults are moved into the file at launch (the told keys hashed) and wiped.
Turning off removes the file.

## What the relay could learn by colluding
Alone, the relay learns only that a token turned SOMETHING NEW on (and Apple, which account the token belongs to). Each token
is pushed at its own moment in the 15 minutes after a slot, and the phone then asks its mints and one Nostr relay within
seconds. So the relay's operator, working with a mint or a Nostr relay (and with Apple, to go from token to account), could
match the push times with the mint questions or REQs that follow, and link a token, and so an Apple account, to that mint's
quotes or to an Ecash ID's inbox REQs. Tor hides the phone's address from the mint and the Nostr relay, but not the timing.
Sending in small simultaneous batches would blur this; it is not done in this build. See FoxyOps relay/RUNBOOK.md, section 6.

## Known limits
- Junk wraps: anyone who knows an Ecash ID can post a wrap to its day keys and cause one "You have something new in Foxy". The
  look opens nothing, so it cannot tell junk from a payment. The told list stops repeats of the same wrap.

## Load on a mint (rough)
Each opted-in phone asks a mint only about what it has outstanding there, at most 8 questions a run, once per slot, spread by
the relay over 15 minutes (900 s). Most phones have nothing outstanding most of the time. Assuming 1 in 5 phones has one
thing outstanding at a given mint and all phones use that mint:

| Opted in | Questions per slot | Per second, over 15 min |
|---|---|---|
| 100 | ~20 | ~0.02 |
| 1,000 | ~200 | ~0.2 |
| 10,000 | ~2,000 | ~2.2 |

Worst case (every phone 8 questions at one mint): 10,000 phones is 80,000 questions, ~89 per second over the window.
