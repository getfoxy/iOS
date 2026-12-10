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

## What one run does (SomethingNewWake.swift), within 27 seconds
1. Tor started, or brought back on the network (at most 15 s). No Tor: the run ends, cut.
2. What is owed to the relay is sent (a registration, a removal).
3. If the wallet's page is loaded (Foxy was suspended, not killed):
   - **Collect**, only when the seed can be had with no prompt (kept in memory, or the seed guarded by the phone's own lock and
     the phone unlocked). Where Face ID guards the seed, which is the default, iOS cannot ask for a face in the background, so
     the run only looks. The steps are the app's own open-time steps, in this order, each started only with 8 s left:
     paid invoices claimed (`sweepQuotes`), deposits on chain claimed (`onchainClaim`), the Ecash ID's inbox read and its
     payments swapped in (`cidListenNow`), this phone's own payments still out settled (`sweepMelts`). Each writes down what it
     does before it asks, as at open; one cut by iOS's suspension is a kill the app already recovers from at the next open.
     Not in this build: swapping offline-taken pieces, keyset refresh.
   - **Look**: each mint is asked only about what is outstanding there (an invoice not yet collected, an on-chain address due a
     question). A mint with nothing outstanding is not contacted. A mint that answers 429 or 5xx, or does not answer, is asked
     nothing more in that run; no question is asked twice. A reply to a problem report is looked up (the screen's own hourly
     lookup).
4. Beside it, the Ecash ID's inbox is looked at with no seed (`CashuIDPeek`, `NewPeek`): today's REQs exactly as the inbox sends
   them, at one relay picked at random, worked out from the IDs' public delivery keys. A wrap the inbox never read is a payment
   to the ID or one given back to it. Nothing is opened or taken; the inbox takes it when Foxy is opened. Only IDs that listened
   in the last two days are looked at (others would need filler keys only the seed can make).
5. The notification, if something was found that was not told before.
6. A beta batch, if one waits and beta reports are on (6 s left at least).
7. Money requests out waited for, then Tor off the network and the door shut, as when Foxy is put away.
8. One beta step, `notify.check` (counts only), and `tor.return` for the Tor start.

If iOS started Foxy afresh for the push (it had been closed by the system), there is no page: only step 4 runs. If the phone has
not been unlocked since it started, nothing is readable and nothing runs.

## What leaves the phone for this
- To the relay's onion, over Tor: `POST /r {"v":1,"t":<token>,"e":"p"|"s"}` on turning on and when iOS changes the token;
  `POST /u {"v":1,"t":<token>}` on turning off, deleting the wallet, or a token change. Nothing else. With the relay's address
  empty (`SomethingNewRules.relayAddress`, until the relay is deployed) nothing is sent at all.
- In a run: the same mint questions, Nostr REQ and collector lookup the app makes at open, over Tor.

## What is kept on the phone (UserDefaults, while on)
The switch, the token and what the relay was told, the Ecash IDs' public delivery keys, the ids of wraps the inbox has read
(2,048 at most), and the keys of findings already told (512 at most). Turning off removes all of it.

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
