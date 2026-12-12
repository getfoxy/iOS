# DEVICE-TESTS.md — what only a phone can prove

Most of what Foxy does is covered by the JS and Swift tests and by the simulator
scripts. This is the list of what only a phone can show. Work through it with a
phone you can afford to experiment on, a Mac with this repository, and the
twelve words of any wallet you use written down first. Note each result with the
log lines or the capture that show it.

**Use test money only.** Every money step here uses a test mint
(`https://testnut.cashu.space` pays fake sats) or a few sats you would not miss.
Some tests erase or reinstall things, or change the phone's passcode (§2, §7,
§10, §12d); they say so in bold.

## How this file is arranged

| Part | What is in it |
|---|---|
| [0. Setup](#0-setup) | Build, install, capture the log, launch arguments, watch the traffic. Read once. |
| [1. Standing tests](#part-1--standing-tests) | What to run on **any** build, grouped by area. This is the tester's list. |
| [2. Status](#part-2--status) | Which sections have been run on a device, and which have not. |

The test numbers (§1, §5a, §13c, §21e …) are the ones the other documents
already use, so they have **not** been renumbered — only regrouped. A number
that looks out of order is in the area it belongs to, not in the order it was
written.

**"Simulator only" in the status table is not a pass on a device.** That is
worth having — it proves the logic — but it is not the device behaviour. Do not
promote it to a pass without a phone run.

## What cannot be run in a simulator

These need a physical iPhone. Everything else can be exercised on a simulator
first.

| Needs a phone | Which tests | Why |
|---|---|---|
| The network capture | §2, §3, §21a, and the capture legs of §4, §6 | The phone's USB bridge, with its Wi-Fi and cellular **off**, is the only way to be sure the capture sees everything the app sends |
| Face ID | §12b, §21d, and the Face ID legs of §8 and §14a | Enrolling Face ID in a simulator is a GUI-only action, so it cannot be driven or trusted |
| Startup timing | §1, and §21b's 4-to-5-second claim | A simulator runs on the Mac's network and its clock; its timings say nothing about a phone |
| Bridges | §4, §5e | Snowflake and obfs4 behaviour, and how long they really take |
| Orbot | §6 | The VPN check is the part the simulator could not test at all |
| Long suspension, and the reclaimed control listener | §5b, §5i (for real, not `-FoxyTorStall listener`) | Only iOS suspends an app and reclaims its sockets |
| Screen recording | §9, §14a step 3, §14b step 2, §14c step 4 | Control Center's recorder, and what the recording itself contains |
| Anything with a camera | §17 (scanning another wallet's QR), §18 (animated QR), §20 steps 2–4 | No camera in a simulator |
| The phone's own passcode and backups | §7, §12d | Erasing, restoring from a Finder backup, and turning the passcode off |
| **Tap to pay** | §F, all of it | A simulator has no Bluetooth. `tools/sim` has a stand-in for the link that carries a tap between two simulators over loopback (`tools/sim/README.md`): it tests the pages and the bridge, not the radio (range, RSSI, edges, a link dropped by walking away). `TapCryptoTests.swift` and `TapSessionTests.swift` cover the handshake and run both roles against each other; `TapProtocolTests.swift` covers the framing and the proximity rule. The radio itself needs **two** phones |
| **A card's address opens Foxy** | §23e | iOS reads the card's tag, raises a banner, and a tap on it opens the app the address is associated with. That needs a build signed with the associated domain (`tools/flashcard.entitlements`) on a phone, a site whose association file names that app, and a card of software 1.19. A simulator build is signed as no team, so the site does not name it, and a simulator has no tag to read. `foxy://card` in a Debug build says what comes after iOS has handed the address over: the phone's hold on it and the page's rule |

---

## 0. Setup

### Build and install a Debug build

```bash
cd iOS                        # the clone
sh tools/build-iptproxy.sh    # once: obfs4 and Snowflake from pinned sources (needs Go 1.25+)
python3 tools/smoke.py        # must end "clean — build it"
. ./local.env                 # exports FOXY_DEVELOPMENT_TEAM, for a phone; skip it for the simulator
xcodegen generate
bash tools/build-tor.sh       # once, and after a Tor update: tens of minutes
LANG=en_US.UTF-8 pod install
open Foxy.xcworkspace
```

**Clean the build folder once after Tor changes** (a new `build-tor.sh` build,
or the move from the prebuilt pod): in Xcode, Product → Clean Build Folder
(⇧⌘K), then Run. Xcode keeps its own copy of `tor.xcframework` and did not
refresh it when the pod moved to `Vendor/TorPod`, so a simulator app kept
linking the old prebuilt Tor 0.4.9.11. **Pass:** at launch Console shows
`Tor 0.4.9.17` and `OpenSSL 3.6.5` on the line that begins `Tor 0.4.9`. If it
still says `Tor 0.4.9.11`, quit Xcode, delete
`~/Library/Developer/Xcode/DerivedData/Foxy-*`, and run again.

**The order matters.** `xcodegen generate` rewrites the Xcode project, and
`pod install` then adds Tor to it. The other way round, the project has no Tor,
and the build stops with "Tor.framework is not linked". Run both again, in this
order, whenever `project.yml` or the `Podfile` changes.

Signing: `project.yml` reads the team from `FOXY_DEVELOPMENT_TEAM`, so put
`export FOXY_DEVELOPMENT_TEAM=XXXXXXXXXX` in `local.env` (not tracked) and run
`xcodegen generate` with it set, as above. A team chosen in Xcode's UI is lost
the next time the project is generated. Plug the phone in, pick it as the run
destination, Product → Run. Foxy needs **iOS 17 or later**.

### Capturing the log

**Untick "Debug executable" first.** Product → Scheme → Edit Scheme → Run →
Info. A debugger stops iOS suspending the app at all, so every background,
resume and suspension test below is void while one is attached — and it will
look like a pass, because the bug cannot happen. This is not optional
tidiness: it is the difference between a result and a guess.

Debug builds write every `[foxy]`, `[foxy-js]`, `[resume]` and Tor bootstrap
line to a file inside the app container (`Foxy/Debug/DebugLog.swift`). After a
test, pull it:

```bash
sh tools/pull-device-log.sh            # or: sh tools/pull-device-log.sh <udid>
```

It copies the log to `<timestamp>/foxy-all.txt` under `~/Desktop/foxy-evidence`
(a second argument names another folder) and prints the lines that decide each
result. It needs no sudo, no cable and no
`libimobiledevice`: it talks to the phone the way Xcode does, which is why it
works where `log collect` answers "Device not configured (6)" for a phone
reached over the network.

Unlock the phone before pulling. There are two files: `foxy.log` is the
current one and `foxy.log.1` the previous 4 MB, rolled over when `foxy.log`
reached that size. A pull of a locked phone has come back with `foxy.log.1`
whole and `foxy.log` empty (0 bytes, the copy time as its date, or a
"socket closed" failure on the first try) while the phone's file was 2.5 MB
and still being written: **an empty `foxy.log` from a pull means the phone was
locked, not that the log stopped.** Unlock it and pull again. Each launch's
banner has a `log files:` line naming the protection class of the folder and
both files as the phone reports it; both should say
`NSFileProtectionCompleteUntilFirstUserAuthentication`. `-FoxyLogBytes N`
makes the files N bytes instead of 4 MB for one run, to watch a rotation.

The file's first lines are a banner giving the build, the launch arguments that
were set, and **whether a debugger was attached** — so a log cannot later be
mistaken for a valid suspension run. Note the file name, not a description of
what you saw.

Tokens, invoices and long hex are redacted on the way in, but the log still
names mint hosts and amounts. Treat it as sensitive and delete it when done.

Console.app still works for watching live, and is the only option for a
Release build, which writes no file at all by design (§11).

### Launch arguments

Product → Scheme → Edit Scheme → Run → **Arguments Passed On Launch**. Tick the
ones a test asks for and untick the rest afterwards. Available in Debug builds
only:

| Argument | What it does |
|---|---|
| `-FoxyForceTransport direct` / `snowflake` / `obfs4` | Tor uses this transport first |
| `-FoxyDirectPatience 1` | Direct Tor gives up after 1 second, so the fallback runs |
| `-FoxyBridgeTest YES` | After each circuit, logs a check of Tor's listeners and one request through Tor |
| `-FoxyNetBlockTest YES` | Two seconds after the page loads, tries a fetch, a WebSocket, preconnect, DNS prefetch, prefetch, an image, a beacon and a worker's fetch from the page and logs `[netblock]` |
| `-FoxyNetBlockOff YES` | Skips the page's network block — only as the control run for `-FoxyNetBlockTest` |
| `-FoxyWebProxyOff YES` | Skips the web view's dead-end proxy (every connection its engine opens goes to 127.0.0.1:9 and fails) — only as the control run for `-FoxyNetBlockTest` |
| `-FoxyNetBlockHost HOST:PORT` | Where `-FoxyNetBlockTest` aims its preconnect, prefetch, image, beacon and worker attempts (default example.com), so a listener there shows whether any connection arrived |
| `-FoxyWebProxyPort N` | Points the web view's proxy at 127.0.0.1:N instead of the dead end on port 9, so a SOCKS listener there shows which of the page's connections the proxy carries |
| `-FoxySeedSelfTest YES` | On the fake-money mint `nofee.testnut.cashu.space`: claims 100 sats, sends and takes back a 21-sat token, scans this wallet's own seed with no words, logs the phone's counters for the keysets that scan walked (when the page offers `counterSnapshot`), and logs one `[nativesecretstest]` line ending `PASS` or `FAIL …` |
| `-FoxySeedScreenTest show` / `verify` / `enter` / `counters` / `wipe` | Three seconds after the page loads, asks the bridge from the page for the seed actions (§14) and logs one `[seedscreentest]` line with each answer, secrets as counts only. Makes a seed if there is none. `wipe` asks to delete the seed |
| `-FoxyTorStall auth` | Every reply to Tor's control authentication is dropped until RESTART TOR or RETRY is tapped: a hang a phone once showed, on demand (§5h) |
| `-FoxyTorStall listener` | The TCP control port is treated as refused once, as iOS leaves it after reclaiming a suspended app's sockets, so the recovery runs on demand (§5i) |
| `-FoxyFirstDepth N` | A card's first load is cut N deep (1 to 8; 1, one binary set, is the default) for this run, for §23g |
| `-FoxyReminderMinutes N` | The reminder after 15 days away is set for N minutes (at least 1) instead of 15 days, so it can be seen to fire: allow it, leave Foxy, wait N minutes |
| `-FoxyKeychainTest YES` | At launch, checks the keychain rules on scratch entries — a different seed refused without replace, the Orbot key stored — and logs `[keychaintest]` lines. It only reads the wallet's own seed |

### Driving Foxy from outside (deep links)

Debug builds register the `foxy://` URL scheme, so a test can be put straight on
the screen it is about instead of tapping its way there. Release builds register
no scheme and ignore the parameters (`WebHostController.receiveDeepLink`,
`applyDeepLink` in `build/app/05-device-shell.js`, `tests/deep-links.js`).

```sh
xcrun simctl openurl booted "foxy://receive?amt=50&unit=sat&rail=cashu"
```

iOS asks **Open in "Foxy"?** first — that is the system, not Foxy, and nothing
reaches the app until Open is tapped. On a headless simulator the alert is
waiting even though the command returned, so tap it (or use the Simulator
window) before looking for the result.

It works on a phone too — paste the URL into Safari or Notes and tap it — and it
works whether Foxy is already open or not: a link that launches it is applied as
soon as the page has loaded. Each one logs a `[deeplink]` line, so
`sh tools/pull-device-log.sh` shows what arrived and what was dropped.

| Link | Where it lands |
|---|---|
| `foxy://home` | The home screen |
| `foxy://receive` | The amount keypad, receiving |
| `foxy://send` | SEND — the ways to pay |
| `foxy://token` | The amount keypad, making an ecash token |
| `foxy://nfc` | The home screen (the payer listens from home, so there is no tap screen) |
| `foxy://split` | Split a bill, at its keypad |
| `foxy://card` | No screen of its own. It tells the page what a tap on a card's banner tells it (`FoxyWallet._cardTapped`), for a simulator, which cannot be handed the real address; the page then acts, keeps or ignores it for what is on screen (CARD.md, *Tapping a card to open Foxy*). It takes no parameters |

| Parameter | Values | Where it applies |
|---|---|---|
| `amt` | Digits, at most two decimal places | `receive`, `token`: the figure typed on the keypad, in whatever `unit` says. `split`: **cents**, the way that keypad counts — `amt=200` is $2.00, its minimum |
| `unit` | `sat` / `sats` / `usd` | `receive` and `token` (default `usd` for both) |
| `rail` | `lightning` / `cashu` / `onchain` | `receive` — also sets the default network a receive opens on, since that is what NEXT reads. `split` takes `lightning` or `cashu` only |

Anything unrecognised — an unknown screen, key or value, a fraction of a sat, a
decimal on the split keypad — is dropped, and the screen still opens. Nothing is
applied to a hash without `foxy=` in it.

### Reading the logs without Xcode attached

A debugger stops iOS from suspending the app, which hides the background bugs.
For any test involving the background:

1. Edit Scheme → Run → Info → **untick "Debug executable"**. Xcode still
   installs and launches with the arguments, but attaches no debugger.
2. Open **Console.app** on the Mac, select the iPhone in the sidebar, click
   **Start streaming**.
3. Search `Foxy`, then narrow with `[foxy]`, `[foxy-js]`, `[resume]` or
   `tor gate`.

Debug builds send every `[foxy]` line to the system log. Release builds send
nothing, which test 11 checks.

### Watching the phone's traffic

The capture setup is in `NETWORK-TEST.md` → **Setup, once**: Internet Sharing
from the Mac to **iPhone USB**, the phone's Wi-Fi and cellular off, capture on
`bridge100`. Start a capture with:

```bash
sudo tcpdump -i bridge100 -n -w foxy-TESTNAME.pcap
```

Stop it with Ctrl-C. Read hostnames and TLS names with the commands in
`NETWORK-TEST.md` → **Reading the captures**.

---

## Part 1 — Standing tests

Run these on any build. They are grouped by area, not by the build that first
needed them.

**Before any of them.** Test money only: `https://testnut.cashu.space` or a mint
you added for testing. Debugger detached and Console.app streaming, as in the
setup above, unless a step says otherwise.

**Menu paths.** Since 2026-12-04 the menu opens with six buttons at the top (HISTORY, ASK FOXY, CARD, ECASH ID,
POINT OF SALE, SPLIT BILL; CARD took CONTACTS' place on 2026-12-11, and "MENU → CONTACTS" below means home's CONTACT), then the sections, each shut until tapped open: MINTS (SWITCH/ADD MINTS,
TRANSFER MONEY), SECURITY (FACE ID LOCK, SET PIN, HIDE BALANCE, BACKUP, RESTORE, RESTORE LOST CARD) and SETTINGS (BLUETOOTH TAP,
TECHNICAL LOGS, TERMS, PRIVACY POLICY). BACKUP ACCOUNT is at the very top while
the wallet holds money and the words are not verified, above the buttons; BACKUP is always under
SECURITY. LOGS is TECHNICAL LOGS; SPLIT A BILL (in older steps) is SPLIT BILL, MY ECASH IDS is ECASH ID; the card is MENU → FOXY CARD
(home's top-left button is MY ECASH ID, with a head-and-shoulders drawing).

### A. Tor, the network, and what leaves the phone

#### 1. Startup time

*Needs a phone.*

In the simulator Tor sat at 0% for about 14 seconds before its first network
activity, traced to `timegm` calls that are slow only in the simulator. On a
phone this should be well under a second.

1. Launch Foxy with the debugger attached, arguments `-FoxyForceTransport direct`.
2. In Xcode's console, note the times of `Bootstrapped 0% (starting)`,
   `New control connection opened`, and `[foxy] tor: circuit established`.

**Pass:** under 2 seconds from `Bootstrapped 0%` to the control connection.
Write down the time to `circuit established`.

On a phone, a cold install usually reaches a circuit in about 13 seconds and
the price in about 16. It stands still once, at 50% (`loading_descriptors`), for
5 to 6 seconds and then moves quickly to 100%; none of that comes near RESTART
TOR's 10 seconds. A slow relay at the descriptor step is what makes the rare
long one.

**First launch after installing.** A new install downloads Tor's whole relay
directory, and a download from a slow relay used to hang: the launch screen sat
at 30% for over 30 seconds until the app was killed and reopened. Foxy now
starts Tor's connections again after 5 seconds in which Tor read nothing.

1. Delete Foxy from the phone, then Product → Run.
2. In Console, search `tor: no data for`, then `circuit established`.

**Pass:** the launch screen reaches the home screen without killing the app,
within 45 seconds. Each `no data for 5s at N%` line is a nudge; write down how
many there were and the time to `circuit established`. Repeat twice.

A run that sits at one percentage is not necessarily stalled. The watchdog
counts **bytes** (`traffic/read`), not the percentage, on purpose: the comment
on the stall watchdog in `TorService.swift` explains that restarting a slow
first handshake would stop it ever finishing. `loading_descriptors` is a long phase where the
percentage jumps coarsely while bytes trickle — the slow run above was fetching
9,315 microdescriptors. The log cannot currently tell "slow" from "stalled",
because the byte counter is never written down; if a stall is ever suspected,
that is the thing to start logging.

#### 2. Fresh install to first payment, with a capture

*Needs a phone: the capture only means anything over the USB bridge.*

**This deletes Foxy and whatever wallet it holds.** Write the words down first.

1. Start a capture (`foxy-fresh.pcap`) before deleting the app.
2. Delete Foxy. Install and launch it from Xcode.
3. Wait for Tor. Add the test mint, receive a payment, send a token, switch
   mints once, run a seed scan (Restore).
4. Stop the capture.

**Pass:** in the capture, only Tor relays (or Snowflake / obfs4 contacts, if a
fallback ran). No mint, price or lightning-address hostname anywhere. The
wallet worked end to end.

#### 21a. All traffic over Tor — the capture

*Needs a phone: the capture only means anything over the USB bridge.*

Setup is NETWORK-TEST.md "Setup, once". The part that decides whether the
capture means anything: **the phone's Wi-Fi and cellular must be off**, so the
USB bridge is its only way out. A clean capture means nothing unless that was
true, so write it down with the result.

```bash
ifconfig | grep -A2 bridge          # usually bridge100, address 192.168.2.1
sudo tcpdump -i bridge100 -n -c 20  # load anything in Safari; lines = capturing
```

Then, from a **fresh install** (delete Foxy first):

```bash
sudo tcpdump -i bridge100 -w foxy-fresh.pcap
```

Launch Foxy, let it reach a circuit, let the price load, make an invoice,
receive a payment, send one, and close. Ctrl-C.

```bash
python3 tools/read-capture.py foxy-fresh.pcap
sudo tcpdump -r foxy-fresh.pcap -nn port 53 2>/dev/null | grep -oE "A+\? [a-z0-9.-]+" | sort -u
sudo tcpdump -r foxy-fresh.pcap -n -A 2>/dev/null | grep -o "[a-z0-9.-]*\.\(cash\|com\|space\|org\|io\|net\|info\)" | sort -u
```

**Pass:** the only hostnames looked up are Apple's. No mint host, no price
host, and in particular **no `mempool.space`** and **no `blockstream.info`** —
the first price source is now a `.onion`, which is resolved inside Tor and can
never appear in a DNS query or a TLS SNI, and the block explorers a card's clock
comes from are asked at their onions first and by their ordinary names only
through a Tor exit, where those names are resolved: never on this network. Everything else is TCP to a handful of relay addresses. The reader
invents hostnames at volume (see test 4), so believe the two tcpdump lines over
its verdict.

Two choices keep this capture quiet, and both are worth confirming by eye:

- the clearnet mempool.space price source was removed entirely
- the keyset cache (5 minutes, GET only, three paths) means fewer repeat
  requests to the mint

**Then prove the capture can see a leak at all.** This is the half that was
missing, and without it a clean capture is worth much less than it looks: an
app that is silent and an app that is perfectly tunnelled produce the same
empty DNS list, and so does a capture that is pointed at the wrong interface.

Run it again, same setup, but tap through to **CONTINUE UNPROTECTED** at the
gate, then make an invoice.

**Pass:** `mint.minibits.cash` now **does** appear in the DNS and SNI lists.
That is the result you want here. It says the method works, which is what makes
the first capture's silence mean something. (The home shield should also be red,
labelled IP Address Exposed, and have pulsed once with a toast — 21d.)

Also run the page-side check, which needs no capture:

```
-FoxyNetBlockTest YES
```

**Pass:** the `[netblock]` line shows the page could not reach anything.

#### 3. Tor cannot connect, and the unprotected control

*Needs a phone.*

**Read first:** this blocks the phone's traffic on the Mac with `pf`, so
Tor, Snowflake and obfs4 all fail. DNS still works. If anything below behaves
oddly, run the undo line and turn Internet Sharing off and on.

```bash
echo 'block drop quick on bridge100 inbound proto { tcp, udp } from any to any port != 53' | sudo pfctl -a com.apple/foxyblock -f -
sudo pfctl -E
```

1. Start a capture (`foxy-blocked.pcap`). Launch Foxy.
2. Wait for **CANNOT CONNECT TO TOR**, which takes a few minutes while each
   transport times out. Leave it two minutes. Background and reopen twice.
   Do **not** tap CONTINUE UNPROTECTED yet.
3. Then tap CONTINUE UNPROTECTED and confirm the iOS alert. A red *IP ADDRESS
   EXPOSED* row should appear.
4. Remove the block, and watch Foxy move onto Tor by itself:

```bash
sudo pfctl -a com.apple/foxyblock -F all
```

**Pass:** before step 3, no mint or price hostname in the capture, only
attempts at relays, Snowflake's broker and STUN servers, and obfs4 bridges.
After step 3, mint and price hostnames appear in the clear (the control: if
they don't, the capture isn't seeing the app). After step 4, they stop and the
red row goes away.

#### 4. Bridges

*Needs a phone.*

1. Arguments `-FoxyForceTransport snowflake`. Capture `foxy-snowflake.pcap`.
   Launch, wait for Tor, make one payment.
2. Arguments `-FoxyForceTransport obfs4`. Capture `foxy-obfs4.pcap`. Same.
3. Arguments `-FoxyForceTransport direct -FoxyDirectPatience 1`. Launch.

**Pass:** 1 connects, and the capture shows a Snowflake front/broker host and
UDP to STUN and peers, no Tor relays directly. 2 connects, and the capture
shows only obfs4 bridge addresses. 3's log shows `direct did not connect …
trying obfs4` (the order is direct, obfs4, Snowflake: TorTransport.order), then
`directory info complete` and `circuit established`, and prices load straight
after. Foxy then starts with obfs4 for a day; launch once with only
`-FoxyForceTransport direct` to put it back.

**A bridge is remembered for a day.** Whatever connects is used first next
launch; a bridge for 24 hours from when it first connected, then direct is tried
again (TorTransport.remembered; RememberedTransportTests). So a place where
direct Tor is blocked does not sit out 45 seconds of direct on every launch. To
check on a phone: launch with `-FoxyForceTransport obfs4` until `circuit
established`, then launch with no arguments. The second launch's log says
`tor: starting through obfs4`. Put it back with `-FoxyForceTransport direct`.

#### 21b. The Tor directory pre-seed

*The mechanism can be seen in a simulator; the 4-to-5-second claim needs a phone.*

First launch after a **delete and reinstall**, which is the only run that
plants it.

1. **Pass:** the log says the seed was planted, and the circuit arrives in
   roughly 4 to 5 seconds rather than the 40-plus this used to take. No
   descriptor stage at all.
2. Kill and relaunch. **Pass:** nothing is planted a second time; the marker
   (`microdescs.unproven`) is gone once a circuit has proved the directory.
3. **Pass:** the capture from 21a shows the pre-seed causes no fetch of its
   own — it is a file that ships in the app, not something downloaded.

#### 21c. The price, over the onion

**Pass:** home does not appear until the price has loaded (a design choice),
and the log shows the price came from the mempool onion. The onion wins only
about half the races against the fallbacks, so a fallback now and then is
normal. Watch for a fallback being used every time — that would mean the onion
source is timing out and the others are quietly carrying it.

#### 5. Coming back from the background

*5b, 5e and 5i for real need a phone: only iOS suspends an app and reclaims its sockets.*

Debugger detached (setup, above), Console.app streaming.

**5a. A normal return.** Launch Foxy, wait until the balance and price show.
Go to the home screen for **5 minutes or more**. Come back.

**Pass:** Console shows these in order:

- `tor: kept on the network while Foxy is away` (as it leaves)
- `tor: off the network while Foxy is in the background` (about twenty-four seconds later)
- `[foxy] wake: …s in the background`
- `tor: setting up a private connection (back after …s)`
- `tor: circuit established`

The phone showed the home screen at once, with its balance and the last
price, and SECURING YOUR CONNECTION on the banner at its foot until the circuit
was established (§22m). A payment goes through. With home first switched off
(`FoxyGate.homeFirst = false`) the return waits behind the connection screen
instead, as it used to.

**The percentage on the way back, and while waiting.** A return used to show no
percentage, then Foxy's own set-up steps (10, 20, 30%, shown as 18% of the
launch number), which then stood still: 18% for 36 seconds on a Wi-Fi to
cellular return, and 44% for 63 seconds on Snowflake, and both looked like
nothing was happening. Now the number creeps one point every 3
seconds while nothing real moves, never goes backwards, and stops at 95%, or 57%
of the launch number, so it never shows Tor done before it is. The first launch
after installing says "This initial setup may take 30 seconds but Foxy will open
much faster after this." (no relay list saved yet: `tor: no relay list saved
yet: the first setup`).

**Known, not a fault: `-FoxyBridgeTest` on a resume.** Backgrounding closes
Tor's SOCKS listener and sets `socksPort` to 0, and Tor opens a new one, on a
new port, on the way back. A probe in that window used to report `SOCKS
listener 127.0.0.1:0 — REFUSED` and then a request `FAILED after 9ms` against
the discard port Route falls back to — which reads as a broken resume and is
the exact opposite: it is the route refusing to let anything leave the app
while Tor is down. Now it says so instead:
`Tor has no SOCKS listener yet, so nothing can leave the app — fail-closed, not
a failure.` A real failure still reports as one, once the listener is up.

**Known, not a fault: a `-1200 TLS error` on the way out.** Backgrounding Foxy
while `-FoxyBridgeTest`'s probe is in flight cuts that probe's TLS handshake —
Tor's network is switched off underneath it — and it reports
`NSURLErrorDomain -1200 A TLS error caused the secure connection to fail.`
One timestamp carries three lines: `to
background`, `off the network while Foxy is in the background`, and the
failure. Read them together before calling it a fault. A -1200 with **no**
backgrounding beside it is a real one, and worth keeping.

**5b. A long return.** Same, but leave it **30 minutes or more**, ideally with
the phone locked. This is the case that used to fail until Foxy was killed.

**Pass:** as 5a. If it fails, keep every `[resume]`, `tor guards` and
`[foxy] tor` line.

**5e. On a bridge.** Where direct Tor is blocked, or with the argument
`-FoxyForceTransport obfs4`, repeat 5a. The screen reads "Tor looks blocked
here. Trying a bridge."

**Pass:** as 5a, with `through obfs4` on the set-up line. Snowflake is slower,
and 90 seconds is still a pass.

**5f. Switching networks while away.** Background Foxy on Wi-Fi, turn Wi-Fi
off, and come back on cellular after a minute.

**Pass:** as 5a, with no CANNOT CONNECT screen in between.

**5g. A short return.** Background Foxy for **20 seconds**, come back. Repeat
three times.

**Pass:** as 5a, on direct within about 5 seconds each time. The `tor guards
(setting up)` line shows no `down` among the first three. If a set-up is slow,
keep the `tor guards (still setting up after 15s)` line with the rest.

**Launch.** Kill Foxy and open it.

**Pass:** one screen from launch to the home screen, under one title —
SECURING YOUR CONNECTION from the first frame to the last, one percentage
rising throughout and the mint never named. The home screen appears with its balance and
price already shown, and the first tap on it does not bring up "Loading your
balance".

**Share sheet.** Share a token or an invoice, with a proxy capture running
(Watching the phone's traffic, above). **Pass:** the sheet's header reads
"Foxy" with no page preview, and the capture shows no request from the share
sheet while it is open.

**5h. RESTART TOR, and never having to kill Foxy.** `-FoxyTorStall auth`: Tor
starts, but Foxy's login to it never gets an answer, as once happened on a
phone.

1. Launch. SECURING YOUR CONNECTION shows with no percentage. Do not touch anything.
2. After about 10 seconds **RESTART TOR** appears, with "This is taking longer
   than it should.", and the log says `nothing has moved for 10s, with no
   control link; RESTART TOR offered`. Wait until about 45 seconds.
3. Tap RESTART TOR.

**Pass:** in step 2 the log shows `this authentication reply is dropped` and
`control authentication did not answer in 10s — connecting again (2 of 3)`,
then `(3 of 3)`. If you wait past about 35 seconds instead, CANNOT CONNECT TO
TOR shows with RETRY, which does the same as step 3. After step 3:
`-FoxyTorStall auth ends with this restart`, `restarting (the person asked)`,
then `SOCKS on`, `circuit established`, and the home screen, all without
closing Foxy.

**On a slow network, no button.** RESTART TOR is offered only when a restart can
help: no control link for 10 seconds, or nothing at all arriving (no bytes, no
event from Tor) for 30 seconds, 60 over obfs4 or past Orbot, 120 over Snowflake
(`TorStuck`; a working Snowflake went 70 seconds without an event). It
used to follow the percentage, and on weak cellular that stood at
50% while Tor was still downloading: three taps undid a completed directory,
marked Tor's entry relays down (never-connected went from 20 to 42), and the run
never connected. To check: on weak signal, a cold install that sits at one
percentage shows no RESTART TOR and logs no `RESTART TOR offered` while it is
still moving. A tap also keeps the fallback clock, so on a dead network Foxy
still moves on to a bridge and then CANNOT CONNECT.

**5i. Tor's control listener, reclaimed by iOS.** iOS reclaims every socket of
a suspended app. When it takes Tor's control listener, Tor keeps running and
nothing in Foxy can reach it: every command, including the one that would open a
new listener, goes through it. Foxy now sends itself SIGHUP, which Tor handles by
reloading its torrc (named with `-f` in Tor's data directory: `~/.torrc` is the
container root, which iOS does not let an app write), written first to name a
Unix control socket at a new path, and connects there. Checked against Tor
0.4.9.12 on a Mac with a read-only home; this is the phone.

1. On demand: launch with `-FoxyTorStall listener`. Do not touch anything.
2. For real: no arguments, the app open, lock the phone for a few minutes, unlock.

**Pass:** the log shows `the control listener is gone … asking Tor to open control
socket c1`, then `Tor opened control socket c1; connecting to it`, `control link to
socket c1 connected`, `setting up a private connection (control link connected
again)` and `circuit established`, and the home screen loads without closing
Foxy. A later recovery in the same launch uses c2. If it logs `only reopening Foxy
can reach Tor`, the screen says TOR STOPPED: keep that log.

#### 5j. Moving between networks with Tor up (build 4)

*Needs a phone: the 17 and the 14, each in turn. Simulator only so far: the rules are held by TorResilienceTests,
TorRebuildTests and TorReturnTests, and the wiring by their source checks.*

A Debug build, debugger detached, Console.app streaming with the filter `tor:` (and a second window with
`network`). Test money only: testnut, 21 sats a payment. Before each step Foxy is on the home screen and its banner
says the connection is secure.

1. **Wi-Fi off mid-payment (REL-CONN-08).** Wi-Fi and cellular both on, Foxy on Wi-Fi. Start a payment of a
   21-sat testnut invoice. While it says it is paying, turn Wi-Fi off in Control Center. **Pass:** within 2 s
   `the phone moved to another network (cellular)`; with the melt out, `waiting for the money out before Tor's
   connections start again`, and once it has settled `starting Tor's connections again on it`, then `circuit
   established` within about 5 s. The payment ends PAID or STILL CHECKING, never failed while the mint took it.
   Turn Wi-Fi back on during the next payment and check the same, the other way.
2. **Wi-Fi off with nothing out.** Home screen, no payment. Wi-Fi off. **Pass:** `starting Tor's connections again
   on it` about half a second after the move, `circuit established` within 5 s, and the price refreshes when
   asked. Before this build the circuit stayed "up" and requests hung for 30 to 120 s.
2a. **Cellular data on and off under Wi-Fi is not a move (review M2).** On Wi-Fi with Tor up, turn Cellular Data
   off and on in Control Center three times, five seconds apart. **Pass:** no `the phone moved to another network`
   line and no `retrying` from it; the circuit stays up and a price refresh answers at once. Then change Wi-Fi
   twice within 30 s (two networks, or Wi-Fi off and on): one restart, then `the network changed again within 30s
   of the last restart; Tor's connections start again in Ns`, and N seconds on `starting Tor's connections again on
   it`, on the last network (review round 2 N2: the move is put off to the cool-down's end, not dropped).
2d. **An alert left open holds no move (review round 2 N1).** Pay a request whose Nostr relay or https website Foxy
   has not contacted before, so the "Allow Foxy to contact…" alert comes up. Leave it open and turn Wi-Fi off.
   **Pass:** `starting Tor's connections again on it` about half a second after the move, with no `waiting for the
   money out` line; then answer the alert, and the delivery goes on the new network.
2b. **Wi-Fi to cellular through a short gap (review L5).** Walk out of Wi-Fi range (or turn Wi-Fi off) so the
   log shows `network: none` for under a second before `network: cellular`. **Pass:** `the phone moved to another
   network (cellular)` all the same, then `circuit established`.
2c. **A delivery out across a move (review L1, L2).** Pay a request by onion (another Foxy's Receive by Tor) and,
   while it says it is sending, turn Wi-Fi off. **Pass:** `waiting for the money out before Tor's connections start
   again`, the restart only once it has answered (however long, up to 100 s), and the payment ends sent or still
   checking, never lost.
3. **Airplane mode on and off (REL-CONN-19, -08).** Launch with `-FoxyForceTransport obfs4` so a bridge carries
   Tor. Wait for up, then airplane mode on for 30 s, off. **Pass:** `off the network while the phone has none`,
   no `obfs4` lines while off, then `the network is back` and `circuit established` through obfs4. Repeat with
   `snowflake`.
4. **A captive portal.** Join a Wi-Fi with a sign-in page without signing in (a hotel, or a hotspot that
   needs one). iOS gives Foxy no captive-portal flag: **Pass:** Foxy does not walk the ladder to Snowflake while
   the sign-in sheet is up (no `trying snowflake` within two minutes); note what it does say. Sign in: `the
   phone moved to another network` or `the network is back`, then `circuit established`.
5. **A VPN on and off (REL-CONN-08).** With Tor up on Wi-Fi, turn on any VPN (Settings → VPN), wait 10 s,
   turn it off. **Pass:** each time `the phone moved to another network (wifi); starting Tor's connections
   again on it`, then `circuit established`, and VPN DETECTED appears and goes with it. A payment within 10 s
   of each change goes through.
6. **Orbot (REL-CONN-08 with §6).** Orbot's VPN on, Foxy let past it (§6 steps 1 and 2). Stop Orbot's VPN.
   **Pass:** `the phone moved to another network`, `no Orbot bypass; reaching relays directly`, `circuit
   established` within 10 s, and a payment after it goes through. Start Orbot again: the same, with `going past
   Orbot through its bypass port`.
7. **The control link on a return (REL-CONN-05).** Launch with `-FoxyTorStall listener`, then put Foxy away for
   10 s and bring it back. **Pass:** `the control listener is gone … asking Tor to open control socket c1`, no
   `control authentication did not answer` and no `control authentication refused` before `Tor opened control
   socket c1`, then `circuit established`. Then lock the phone for 2 minutes while Foxy is in front, and unlock:
   **Pass:** never CANNOT CONNECT; at most `did not answer while Foxy is put away; a new link on the return`.
8. **A return does not hold the screen (PERF-APP-07).** Put Foxy away for 40 s and bring it back, ten times.
   **Pass:** the home screen is there and scrolls at once each time (it used to stall up to half a second);
   `circuit established` follows. With home first off, the connecting screen's ending is short: under half a
   second from 100% to the home screen.
9. **New circuits from launch (REL-CONN-23).** Launch with the mint unreachable (testnut's host blocked on the
   router, or Wi-Fi with no internet behind it) and the receive screen open: **Pass:** after three askings
   unanswered, `asking Tor for new circuits (NEWNYM)` without Foxy ever having been put away, and not again for
   a minute.

Write down for each phone: the step, pass or not, and the seconds from the move to `circuit established`.

#### 6. Orbot

*Needs a phone.*

Install Orbot from the App Store. The simulator has only a fake one
(`tools/sim/orbot.sh`); this is the test against the real one.

1. Start Orbot's VPN. Launch Foxy (arguments cleared).
2. **ORBOT DETECTED** should appear. Tap ALLOW FOXY IN ORBOT, approve in Orbot,
   come back to Foxy, and allow the paste if iOS asks.
3. Wait for Tor, make a payment. Capture `foxy-orbot.pcap` meanwhile.
4. Stop Orbot's VPN mid-session. Wait a minute. Make another payment.

**Pass:**
- Console after 2: `[foxy] orbot: access key stored`, `orbot: bypass`, and
  `tor: going past Orbot through its bypass port …`.
- No `not Orbot, ignored` line. If one appears, the VPN check is wrong on this
  phone. Record the line, because this is the part the simulator could not test.
- The payment works.
- After 4: `orbot: none`, `no Orbot bypass; reaching relays directly`, and the
  second payment works.
- No mint hostnames in the capture at any point.

#### 16. One circuit per job, and nothing asked at launch

What MINT-PRIVACY.md describes: each job at a mint on its own
Tor circuit, no proof or sent-token check at launch or on a return, and spent
ecash found by the payment that picks it. **Test money only**, on
`https://testnut.cashu.space`, Debug build, debugger detached.

1. Open Foxy cold. Receive 300 sats by invoice, leaving the receive screen open
   until it is claimed.
2. Send a 100-sat token and leave its screen open for 10 seconds, then close it
   without anyone claiming it.
3. Pay a small invoice or Lightning address.
4. Background Foxy for a minute, return, and pull to refresh on the home screen.
5. Close Foxy fully and open it again. The note about an unclaimed token shows
   once; close and open once more, and it does not.
6. Pull the log: `sh tools/pull-device-log.sh`.

**Pass**, from the `mint … on circuit …` lines:
- Step 1's invoice polls and its `/v1/mint/bolt11` share one label; the quote
  that made the invoice has another.
- Step 2's `/v1/swap` has a label no other job uses, and its `/v1/checkstate`
  lines every 4 seconds all share a different one.
- Step 3's melt quote, swap and melt share a label that nothing else uses.
- Steps 4 and 5 show no `/v1/checkstate` at all.
- Each step still takes about as long as before: a new circuit per job adds
  seconds at most on a direct connection. Note the times on a bridge.

#### 13h. The page cannot reach the network on a phone

Launch arguments
`-FoxyNetBlockTest YES`. Launch, wait for the home screen. Console: `[netblock]`.

**Pass:** the fetch, the WebSocket and the worker's fetch are blocked and the
beacon refused. Then add `-FoxyWebProxyOff YES` and `-FoxyNetBlockOff YES` for a
control run: the line changes. Untick all three afterwards.

#### 13k. No WebRTC and no frames in the page on a phone (FOXY-HIGH-26, B4-H16)

WebKit's own WebRTC switch is off (`switchOffWebRTC`), and the page's scripts
remove WebRTC and the camera and refuse or take out every frame (`noFrames`,
the keeper, 2026-12-02). This test reads a blank frame and a srcdoc frame,
made by markup as a page must now make them, as `frames[n]` in their first
window, where no script reaches, on the phone's own WebKit.

Launch arguments
`-FoxyNetBlockTest YES`. Launch, wait for the home screen. Console: `[netblock]`.

**Pass:** the line says `webrtc removed`, `createElement refuses a frame`,
`webrtc removed in a blank frame`, `webrtc removed in a srcdoc frame`,
`camera removed` and `frames gone`. `webrtc AVAILABLE in a srcdoc frame`
means WebKit's switch did not take on this iOS: note the version (Console:
`this WebKit has no peerConnectionEnabled`) and tell the keeper. Nothing a
person sees changes: scanning a QR code still opens the native scanner, and
the chime still plays. Untick the argument afterwards.

#### 11. Release build is silent

1. Edit Scheme → Run → Build Configuration → **Release**. Run.
2. Console.app streaming, search `Foxy`.

**Pass:** no `[foxy]`, `[foxy-js]` or Tor lines. Only system messages.

### B. Money in and out

#### 13a. Receiving a token twice

On the home screen tap SEND MONEY, choose ecash, and make a
10-sat token (GENERATE ECASH TOKEN, then COPY TOKEN). Tap RECEIVE and paste it.
Then RECEIVE and paste the same token again.

**Pass:** the second receive says the token was already spent, straight away.
Console shows no `moving the counters on` line for it. A restore later (13d)
still finds the right balance.

#### 13b. A payment whose answer is lost

Pay a 10-sat invoice from another
wallet on the test mint. As soon as you tap the final confirm, turn on Airplane
Mode. Wait 30 seconds, turn Airplane Mode off, and stay on the PAYMENT PENDING
card for three minutes.

**Pass:** the card says the payment is still going through and offers no way to
pay again. Within about two and a half minutes of coming back online, one of two
things happens: the payment shows as sent (the other wallet received it), or the
ecash comes back to the balance and the other wallet received nothing. Never
both. Console: `held melt … settled as paid`, or `… did not go — returned`, or
`reads UNPAID but is …s old — left held` before either.

#### 13c. A token's own note

Make a token (13a) and, on its screen, tap ADD A NOTE and
write a few words. Make a second token without a note. Then MENU → HISTORY (under WALLET),
and open the first token.

**Pass:** the token screen shows that token's note, not the note of an earlier
send.

#### 13d. Restore with a token still out

Send a 20-sat token and do not receive
it anywhere. Home → MENU → SECURITY → RESTORE, and enter this wallet's own twelve words.

**Pass:** the balance after the restore does not include the 20 sats of the
token you sent. Receive that token in another wallet: it works.

#### 17. Paying another user of the same mint

*Needs a phone: the scan is a camera.*

Two phones with Foxy, both on the same mint (`https://testnut.cashu.space`), or
one phone and a second wallet on that mint. **Test money only.** Debug build.

1. Phone A (payer) has a balance. It need not have received by invoice: if it
   does not know the mint's node yet, scanning shows "Checking the invoice…"
   for a moment while it asks (`/v1/mint/quote/bolt11` on its own circuit in
   the log, never paid). Try once with invoices from the Minibits app and from
   cashu.me on the same mint too: each shows the card.
2. Phone B (receiver) opens RECEIVE and makes an invoice for 21 sats.
3. Phone A scans B's QR. **Pass:** the usual send confirmation opens at once,
   with no card in between (the mint settles its own invoice inside itself; the
   PAYING ANOTHER … USER card with USE CASHU was removed on 2026-11-01).
4. Tap PAY. **Pass:** B's invoice is paid within seconds and A's confirmation
   shows no Lightning fee.
5. (No token screen is involved any more.)
6. Phone B taps SCAN on its invoice screen (the fourth round button) and scans
   A's token. **Pass:** B's invoice screen closes, the payment confirmation
   shows 21 sats, and closing it lands on home.
7. Phone A: leave it on the token screen for one token, and go back to home
   before B scans for another. **Pass:** with the token screen open, the sent
   confirmation; elsewhere, a note "Your ecash token for N sats was redeemed".
   Either within about 5 seconds of B scanning when the log shows no `/v1/swap`
   for the token (A had the pieces), within 15 to 45 seconds when it does. With
   A in the background, the note comes 2 to 4 seconds after A is opened again.
   A minute or so after the wallet is ready, the log shows `small change: a …
   sat piece into … pieces` once, and after that small tokens need no swap.
8. Scan an invoice from a different mint or wallet: no card.
9. Pull A's log. **Pass:** the token's `/v1/checkstate` lines all share one
   circuit label that nothing else uses, and the first comes at least 15
   seconds after the token's `/v1/swap`.

#### 18. Receiving a token from an animated QR code

*Needs a phone: the scan is a camera.*

cashu.me in a browser on a laptop or another phone, on the fake-money mint
`https://testnut.cashu.space`. **Test money only.**

1. In cashu.me, get test sats and make an ecash token large enough to animate:
   send an amount made of many proofs, or lock it, until the QR code on
   cashu.me's "Pending Ecash" screen cycles through frames. Try its SIZE button
   on S, M and L, and SPEED on F and S.
2. In Foxy, scan it three ways, one token each: the scan screen from home (the
   camera inside the page), SCAN on home (the full-screen camera; it is not in
   the menu), and SCAN on an open receive invoice screen.
3. **Pass:** while the frames come in, the camera shows "SCANNING N%", rising;
   when it has them all, Foxy takes the token as it would a
   pasted one (the new-mint screen if the token is from a mint Foxy is not on).
   A normal, single QR code still scans at once.
4. Point the camera away halfway and back: the percentage carries on from where
   it was. Point it at a second animated token halfway: it starts over on that
   one.
5. The other way: in Foxy make a token of more than two proofs (after the small
   change swap, 21 sats is 16 + 4 + 1). **Pass:** the ECASH TOKEN screen's QR
   code changes several times a second; cashu.me's scanner and another Foxy both
   take the token from it. A token of one or two proofs shows a still code.

#### 19. Your mint is the one you are on

On Minibits, with test tokens from another mint (WesternBTC or testnut).

1. Paste a token from the other mint. **Pass:** MOVE TO YOUR MINT, with REDEEM,
   CLOSE and "Keep it at …" underneath. REDEEM moves it; the wallet stays on
   Minibits.
2. If that move left change at the other mint (the log says `… left at the
   source`), paste a second token from it. **Pass:** MOVE TO YOUR MINT again,
   not a switch to that mint.
3. Paste a third and tap "Keep it at …". **Pass:** "Kept N sats at …", and the
   wallet is back on Minibits; the other mint's balance shows on the Mints
   screen.
4. Paste a token worth less than moving it costs (a few sats). **Pass:** the
   note says the fee is more than the token is worth, and the button reads
   KEEP IT AT …; CLOSE leaves the token as it is.

#### 20. Paid by Cashu, on the receive and split screens

*Steps 2 to 4 need a camera, so a phone.*

Two wallets on Minibits (Foxy and another Foxy, cashu.me or Minibits).

1. RECEIVE 21 sats. Tap the network chip (LIGHTNING, with a chevron): LIGHTNING and CASHU. Pick
   CASHU. **Pass:** the QR changes; COPY copies a `creqA…` request.
2. The other wallet scans it and shows a token for 21 sats. On the receive
   screen tap SCAN and scan it. **Pass:** the animation, then the payment
   received, then home.
3. Make a token of more than two proofs. **Pass:** the ECASH TOKEN QR is larger
   and animates in fewer frames than before; the other wallet reads it quickly.
4. Split a bill; on a payer's screen tap NETWORK, pick CASHU, have the other
   wallet pay with a token for exactly the share, and tap SCAN. **Pass:** the
   payer is marked paid on COLLECTING. A token for another amount, or from
   another mint, is refused with why, and nothing is taken.
5. History: a token you made and nobody has redeemed is amber, marked Pending;
   once redeemed, or taken back, it turns green.

#### 21e. The Cashu QR carries the amount

The bug this is for: a receiver typed an amount, switched to CASHU, and the
payer's scan read a request for **no** amount, which their wallet offered as
"pay any amount".

1. RECEIVE, type **$1**, switch to CASHU **immediately** — before the invoice
   has landed. **Pass:** the QR shows its loading animation, then a code; the
   payer sees **$1's worth**, never "pay any amount".
2. The same with **10 sats** typed.
3. The same with the price not yet loaded (launch and go straight to receive).
   **Pass:** still the loading animation, still never an amountless code.
4. RECEIVE with **nothing typed**. **Pass:** NEXT says "Type an amount first."
   An amountless request cannot be made from RECEIVE: the wallet supports one
   (`paymentRequest(0)` is unit-tested) but the screen does not offer it.
5. Reopen a receive from history. **Pass:** the figure comes off the invoice.

#### 21f. Paste

Every PASTE asks iOS first (the keeper, 2026-11-24): there is no paste control
of Foxy's own over the button any more.

1. Copy a token in another app, open Foxy, tap home's PASTE **once**. **Pass:**
   iOS asks to allow the paste; ALLOW takes the token. DON'T ALLOW says
   `Nothing on the clipboard.`
2. Tap PASTE, wait ten seconds, then ALLOW. **Pass:** the token is still taken.
3. The same with SEND's PASTE, BANK ACCOUNT's PASTE (River) and the card's
   PASTE. **Pass:** iOS asks each time; what was copied is taken.
4. Come back to Foxy through Face ID and tap PASTE at once. **Pass:** Allow
   Paste shows at the first tap, never `Nothing on the clipboard.`; the paste
   works (Console, when the tap beat iOS: `clipboard: waiting for Foxy to be
   in front`, then `the read goes ahead`).
5. Receive a Lightning payment, dismiss the confirmation. **Pass:** nothing is
   pasted by the dismissal.
6. Copy an invoice. Tap PASTE twice quickly. **Pass:** iOS asks once; one SEND
   screen, not two (Console: `paste: a read is still out`).
7. Copy a token. Tap PASTE and leave the prompt up; have the other phone pay
   this one so PAID comes up under it, then ALLOW. **Pass:** nothing is pasted
   onto PAID (Console: `its answer is dropped`).
8. A payment under the prompt. The read is made off the main queue (it
   waits for the person's answer, and on the main queue every other answer
   the phone owes the page waited with it): start a payment that takes a
   while (a melt to a slow invoice), tap PASTE at once, wait 25 seconds, then
   ALLOW. **Pass:** the payment ends as it would have (PAID, or its real
   failure), never "did not answer" because of the wait; history and the
   balance agree. Run it from Xcode with the Main Thread Checker on (a Debug
   run): iOS's Allow Paste prompt must still come up, the paste must work, and
   the checker must say nothing about UIPasteboard. If the prompt does not
   come up or the checker complains, the read goes back to the main queue.
9. Tap PASTE and, with the prompt up, go to the home screen; come back.
   **Pass:** the app-switcher picture is covered, Foxy is as it was, and a
   second PASTE asks again.
10. Tap PASTE, ALLOW, then lock the phone at once and unlock with Face ID.
    **Pass:** FOXY IS LOCKED covers the page; nothing pasted shows behind it.
11. Copy a written-down phrase in Notes as two columns (`1. word   7. word` on
    each line) under a heading line, and again as `Word 1: …` lines. Tap
    PASTE, then long-press Paste into HISTORY's search, then drag the text
    from Notes (Split View on an iPad) into the search field. **Pass:**
    `Nothing on the clipboard.`, and the search field takes nothing.
12. The same with a Nostr secret key copied from a Nostr app (an `nsec1…`,
    and an `ncryptsec1…` if it has one). **Pass:** `Nothing on the
    clipboard.`, and the search field takes nothing; an `npub1…` pastes.
13. Step 4 from a cold launch (review of b32/paste-active, L4): swipe Foxy
    away in the app switcher, copy a token, open Foxy, pass Face ID and tap
    PASTE at once. **Pass:** Allow Paste at the first tap, never `Nothing on
    the clipboard.` (Console: `waiting for Foxy to be in front` is allowed).
14. Answer Face ID's lock with Cancel, go to the home screen, come back and
    unlock with Face ID, then tap PASTE at once. **Pass:** Allow Paste at the
    first tap: the earlier "no" does not hold it off (L2).

#### 21g. Ecash in and out

1. Receive a token from **another mint**. **Pass:** the fox on black with
   CHECKING THE FEE and a rising percentage, ALL SET, then after REDEEM the fox
   again with MOVING YOUR MONEY; the fox moves only while the percentage does
   and never starts over; and the whole thing finishes well inside the 30
   seconds that was complained about.
2. Split a bill and have the payers pay. **Pass:** they are marked complete on
   COLLECTING **while it is open** — not only in history afterwards.
   *(Known: a payer's own QR screen does not react — sitting on Payer 2 while
   Payer 2 pays, the QR stays up with nothing said, and only moving on to
   COLLECTING shows RECEIVED.)*
3. TRANSFER, back, then SWITCH. **Pass:** the switch screen appears, not the
   transfer screen; and the balance pill still opens it.
4. A transfer whose fee leaves less than asked. **Pass:** you can proceed with
   the lesser amount without going back.
5. The network picker names a default, and on-chain reads **on chain**.

#### 21i. A payout or a request the balance cannot cover

*Needs a phone holding a few thousand sats at a mint that charges for what it
swaps. The first step also needs a mint that pays out on chain.*

1. **On chain.** Paste a Bitcoin address, type an amount a few sats under the
   balance, NEXT. **Pass:** once the fee is quoted the button reads NOT ENOUGH
   and does nothing, with "Your balance isn't enough to cover the payment and
   its fee: this needs N sats and you hold M." under the rows (N is the
   amount, the fee shown, and what the mint charges to swap what you hold);
   back is the way out; where the mint offers a slower speed, CHANGE THE SPEED
   is there and a speed that costs less turns the button to PAY. An amount
   that fits with all of it reads PAY and what leaves, and pays.
2. **A payment request.** Scan a request for the most the balance holds less
   the mint's fee, plus one sat. **Pass:** the offer's button reads NOT ENOUGH
   with the same sentence, and pressing it makes nothing. One sat less is not
   held.

### C. The seed and the keychain

#### 14. The native seed screens

*The screen-recording steps (14a.3, 14b.2, 14c.4) need a phone.*

**A test wallet only**, with its twelve words written down. A Debug build,
debugger detached, Console.app streaming, search `[seedscreentest]` and
`[foxy]`. Launch argument: one `-FoxySeedScreenTest` value at a time; untick it
afterwards. Each run asks the bridge from the page three seconds after it loads,
and the log line comes when the run ends. Every run first asks for the page's
old word actions, which must each answer `error "Unknown action: …"`.

**On every screen below:** the screen is an iOS sheet, with the grabber on top
and Foxy's page dimmed and pushed back above its edge, not a full screen. At its
top is a bar of iOS's grey material with a green lock-and-shield symbol and "On
this iPhone · not the web page"; below the bar the colours are Foxy's. The phone
taps once as the screen opens. Dragging the sheet down does not close it.

**14a. The words.** `-FoxySeedScreenTest show`.

1. Approve Face ID or the passcode if asked. YOUR SEED PHRASE appears, the
   words hidden behind TAP TO REVEAL.
2. Take a screenshot. Close the warning. Tap TAP TO REVEAL and compare the
   words with the written copy.
3. From Control Center start a screen recording, come back to Foxy for a few
   seconds, stop it.
4. Tap VERIFY WORDS. Tap a word that is not the first, then the back button at
   the top: the words are shown again (not Foxy's own screen). Tap VERIFY WORDS
   again, then the twelve in order, then DONE. From the words, the back button
   leaves the screen.

**Pass:** step 2 shows THAT SCREENSHOT SHOWS YOUR SEED over the screen, and the
words match. In step 3 the words are hidden, not blurred: "Hidden while the
screen is recorded or shared" replaces them as soon as recording starts, and the
recording shows no word. In step 4 the tiles show without another tap, since
the words were revealed on this screen; the wrong tap says "That is not word 1.
Start again." in red, twelve right taps show BACKED UP, and DONE closes it. The
log line holds `seedRead: error "Unknown action: seedRead"`, the same for
`seedWrite` and `seedDelete`, and ends `seedShow: {"verified":true} |
counterSnapshot: …`. Delete the screenshot and the recording, and empty
Recently Deleted.

**14b. Straight to the quiz, and leaving it.** `-FoxySeedScreenTest verify`.

1. The VERIFY screen opens on its own, its tiles behind TAP TO REVEAL. Tap it
   and note the order of the first four tiles. Tap the back arrow.
2. Launch again. Tap TAP TO REVEAL, place two words, then start a screen
   recording from Control Center, come back for a few seconds and stop it.
   Compare the tiles' order with step 1's. Tap the back arrow.
3. Launch again; with the quiz open, go to the home screen for five seconds and
   come back.

**Pass:** before the tap no word shows, as tiles or anywhere else. Step 2's
order is not step 1's (it is drawn afresh for every quiz, not from the words),
and during the recording the placed words and the tiles are both replaced by the
notice, and the recording shows no word. Each time the screen closes and the
line holds `seedShow: {"verified":false}`. Coming back from the home screen, no
seed screen covers Foxy, and the PIN lock shows if it is on.

**14c. Typed words.** `-FoxySeedScreenTest enter`, with the twelve words of a
*different* test wallet. Before launching, copy those twelve words from Notes:
Foxy going to the background closes the restore screen.

1. RESTORE A WALLET appears. Type the first word with a capital: it shows in
   lower case and is not corrected. The bar above the keyboard suggests words;
   tap one, and it fills the cell and moves to the next.
2. In cell 3 type `foxy` and move to cell 4: cell 3 turns red and "Word 3 is not
   one of the 2048 seed words." shows.
3. Double-tap the word in cell 1. The menu offers no Copy, Cut, Share, Look Up
   or Translate. Press and hold the word and try to drag it: it does not lift.
   Clear the cells.
4. With cell 2 focused and the keyboard up, start a screen recording from
   Control Center and come back. Tap where the cells were. Stop the recording.
5. Tap cell 1 and paste the twelve words: they spread across the cells. Double-
   tap an empty part of cell 1.
6. Change the last word to another word from the list: "These twelve words are
   not a valid seed phrase. Check each one." shows and there is no LOOK FOR
   BALANCES button. Put the right word back: LOOK FOR BALANCES appears. Tap it.
7. iOS asks "Replace this wallet's seed?". Tap **Cancel**.
8. Launch again, and tap the back arrow on RESTORE A WALLET.

**Pass:** in step 4, as soon as recording starts the keyboard goes down, the
cells are replaced by "Hidden while the screen is recorded or shared", the
suggestion bar is gone, and the tap brings up no keyboard; the recording shows
no word, no suggestion and no key pop-up. When recording stops the cells show
again and take a tap, but no keyboard comes up on its own. After step 5 Console
shows `a phrase pasted into the restore screen was cleared from the pasteboard`,
and the menu in cell 1 has no Paste. The step 7 line holds
`seedEnter: {"candidate":"…"}` with 32 hex digits, `restoreSecrets:
009a1f293253e41e start 0, 5 secrets, 5 blinding factors`, the same for the
start at 900 (typed words are served from 0, and 900 is inside the window past
what was served), `seedAdopt: error
"Nothing was changed."` and `seedCandidateForget: {"forgotten":true}`. 14a then
shows this wallet's own words, unchanged. Step 8's line holds `seedEnter: error
"cancelled"`.

**14d. Counters, and the page's old words.** `-FoxySeedScreenTest counters`. No
screen opens; the line comes after a few seconds.

**Pass:** the line holds `countersImport: {"counters":{…}}` with
`009a1f293253e41e` at 7 or more on the install's first import, and
`countersImport: error "counters were already imported"` on any later run (the
phone takes one import per install), a `counterReserve` of 3 secrets starting where
the import left the keyset, a peek of 0 secrets starting 3 later, `counterReserveAt`
answering either secrets or `error "range already issued"`, never a range below
the counter, a `counterAdvance` whose `next` is not lowered to 2, and
`restoreSecrets` serving the two ranges at 300 (22 and 23 counters), which are
inside the 1000-counter window past that counter. A range ending more than 1000
past the counter is refused with `error "outside the restore window"`; this run
does not ask for one. It then holds
`seedMigrate: error "bad request"` for twelve words with a wrong checksum, and
`seedMigrate: {"different":true,"migrated":false}` for the abandon … about
phrase (`same` only on a test wallet made from exactly those words). Console
shows `seed migrate: the page held words of a different seed than the saved
one; nothing was changed`, and 14a afterwards shows the wallet's own words.

**14e. Words Foxy copied, and the page's clipboard.** No launch argument. Keep
Foxy in front throughout steps 1 to 3.

1. In Foxy, copy something with one of the page's copy buttons (a Lightning
   invoice or an ecash token). Open the page's RESTORE, which opens the native
   restore screen, and paste into cell 1.
2. Back out. In the page, open RESTORE again, and paste again.
3. Go to Notes, copy the other test wallet's twelve words, come back to Foxy,
   open RESTORE and paste into cell 1. Back out.
4. Copy the twelve words in Notes again. In Foxy, tap home's PASTE and allow
   the paste.
5. Copy an ecash token in Notes and tap PASTE again.

**Pass:** steps 1 and 2 leave the cells empty and say in red "These words were
copied inside Foxy. Type or paste words you wrote down yourself.", with Console
`a paste of text Foxy copied was refused on the restore screen`; typing in the
cells still works. Step 3's words spread across the cells. Step 4 pastes
nothing into the page (`Nothing on the clipboard.`) and Console shows
`clipboard: the clipboard held a seed phrase; the page was not given it`. Step 5 pastes the token as before.
Delete the twelve words from Notes.

#### 9. Screen recording and screenshots

*Needs a phone.*

1. Open Foxy's seed screen and tap to reveal the words.
2. Control Center → Screen Recording → start.
3. Look at the seed screen, and at the verify screen.
4. Stop recording. Take a screenshot while the words show.

**Pass:** during recording the words are hidden, not blurred: "Hidden while the
screen is recorded or shared" shows in their place, and the recording itself
shows no word (§14). After a
screenshot, a card says **THAT SCREENSHOT SHOWS YOUR SEED**. Delete that
screenshot from Photos and Recently Deleted.

#### 12. The keychain rules

*12b and 12d need a phone.*

The simulator has tested these with a locally signed build; a phone's keychain
is the one that matters.

1. Arguments `-FoxyKeychainTest YES`. Launch Foxy with the debugger detached,
   Console.app streaming, search `[keychaintest]`.

**Pass:** every line reads `PASS`, ending in `done`. The first line should say
the wallet's seed is in the keychain, if this phone has a wallet. The test
writes only scratch entries and removes them.

**12b. Face ID for the seed.** On a phone with a passcode and Face ID, with a
wallet from a build made before the seed moved into the keychain installed. This
checks the carry-over, not the steady state.

1. Install this build over it. Open Foxy. With a PIN and Face ID on, unlock
   with Face ID.
2. Close Foxy fully and open it again, unlocking with the PIN instead.
3. Turn the app lock off in Foxy, close it fully, open it again.
4. In Console, check the order of `[foxy] seed:` lines.

**Pass:** step 1 shows one Face ID prompt, not two, and logs `seed: moved
behind Face ID or the passcode`; the balance is unchanged. Step 2 shows one
Face ID or passcode prompt after the PIN. Step 3 shows one prompt at launch.
Cancelling a prompt leaves the wallet refusing to connect with a keychain
error, never an empty wallet or a new seed.

**12c. A host Foxy has not used.** With a wallet from a build made before the
seed moved into the keychain installed, install this build and open it.

1. Your saved mint and your contacts connect and pay without any new prompt.
2. Add a mint that is not one of the defaults (for example a mint URL you have
   never used). An alert asks "Allow Foxy to contact …?". Tap Don't Allow.
3. Add it again and tap Allow. Close Foxy fully, open it, use that mint again.
4. Pay a lightning address on a domain you have never paid.

**Pass:** step 1 shows no host alerts. Step 2 refuses with "You did not allow
Foxy to contact …" and nothing reaches that mint. Step 3 connects and asks only
once, across the relaunch. Step 4 asks once for the address's domain; its
callback on the same domain or a subdomain does not ask again. A domain Foxy
only carried over from the contacts in step 1 approves only itself, so a
callback on its subdomain asks once.

**12d. Removing the passcode.** **Only on a spare phone**, with the twelve words
written down. It changes the phone's passcode, and Face ID with it. Nobody knows
yet whether iOS then fails a read of the seed's item, or answers "not found"
(`SEED-HANDLING.md`). Foxy must not make a new seed in either case.

1. With a passcode set, open Foxy, unlock it, and note the balance and the first
   and last words. Console: `[foxy] seed:`.
2. Close Foxy fully. Settings → Face ID & Passcode → Turn Passcode Off.
3. Open Foxy and let it try to open the wallet. Close it fully and open it once more.
4. Close Foxy fully. Set a passcode again (Face ID again, if wanted), open Foxy.

**Pass:** in step 3 Foxy refuses to connect with a keychain error that says the
seed is behind a passcode that is no longer set. Console shows `seed: behind a
passcode this phone no longer has` or a keychain failure status, and no `seed
written to the keychain` line. Nothing asks to replace the seed, and the seed
screen shows no new words. In step 4 the same words and balance come back. Record
the status Console shows in step 3: it is the answer to how iOS treats the item.
If step 4 finds no seed, record that too: iOS deleted the item, and only the
written words bring the wallet back.

**A phone that never had a passcode.** The rule is Face ID, else the passcode,
and with neither Foxy goes ahead on its alerts and warns. On
such a phone: the card THIS IPHONE HAS NO PASSCODE at launch until DON'T SHOW
AGAIN; the Replace and Delete alerts end "This iPhone has no passcode, so nothing
else will be asked before the seed is replaced / deleted."; and YOUR SEED PHRASE
carries a line saying anyone who picks the phone up can open it. With a passcode
none of these show.

#### 7. Backup restore on the same phone

*Needs a phone.*

**This erases the phone.** Only on a spare phone, or with every wallet's words
written down and a backup you have already restored from successfully.

1. In Foxy, note the balance and open the seed screen, and write down the words.
2. Finder → the phone → **Encrypt local backup** → Back Up Now.
3. On the phone: Settings → General → Transfer or Reset → Erase All Content.
4. Restore from that backup. Open Foxy.

**Pass:** Foxy's seed screen shows the **same** twelve words. The balance may
show zero, because proofs are not in backups, but Restore with those words
brings it back. If the words differ or Foxy starts a new wallet, record it: the
seed was lost, which is what this change was meant to stop.

#### 10. Reinstall

**This deletes the wallet on the phone.** Words written down first.

1. Delete Foxy. Install it again. Launch.

**Pass:** Foxy does not show the old wallet's balance or words, and asks for no
Face ID for them; Console shows `a seed from a previous installation was
removed`, and a new seed is made on first launch. Adding a mint used before
asks "Allow Foxy to contact …?" again. Restore with the old words brings the
old balance back.

#### 15. Moving an install to the native seed

Stage 4 took the words out of the page in every build. This checks that a
wallet made by an earlier build comes across whole; once no phone in use
predates stage 4, there is nothing left here to test. **A test wallet
only**, with its twelve words written down, on the fake-money mint
`https://testnut.cashu.space`. Debugger detached, Console.app streaming, search
`[foxy]`.

1. Install a build from before stage 4 (one that still held the words in the
   page). Make or restore a wallet, claim test sats, and
   send a token to yourself and receive it, so the counters have moved. Note
   the balance, and the first and last words on MENU → BACKUP.
2. Without deleting Foxy, install this build over it and open it. Approve Face ID
   or the passcode if asked.
3. Note the balance. Open MENU → BACKUP: Foxy's own seed screen shows the words.
4. Receive a small invoice and send a small token, so new counters are reserved.
5. MENU → SECURITY → RESTORE with the same twelve words. When it finishes, close Foxy fully
   and open it again.
6. If a phone still has a wallet from before the keychain (a build whose words
   are only in the page's storage), repeat steps 1 to 5 there.

**Pass:** no "Replace this wallet's seed?" alert and no new words at any step, and
Console shows no `seed: made on the phone`. Step 3 shows the same balance and the
same words as step 1. Step 4 goes through with no `moving the counters on` line,
which counters that were not imported would cause. Step 5 finds the same balance,
less any token nobody received, answers the words as this wallet's own seed, and
the relaunch changes nothing. In step 6 Console shows `seed migrate: the page's
old words are now the saved seed` once, and never `a different seed`; the rest
passes as above.

#### 13e. Declining a different seed

Home → MENU → SECURITY → RESTORE, and enter the twelve words of a
different test wallet. When iOS asks "Replace this wallet's seed?", tap
**Cancel**, not Replace.

**Pass:** nothing changes: same balance, same words on the seed screen. Relaunch
and check again.

#### 13i. Another wallet restores Foxy's words

A test wallet only. In Foxy, note
the balance at the test mint and the twelve words. In cashu.me (in a browser) or
Minibits (on a phone), restore from those words at the same mint.

**Pass:** the other wallet shows the same balance, less any token you sent and
nobody has received. Send a token from the other wallet to Foxy and receive it:
it works, with no used-output error.

#### 13j. A locked payment opens on the other phone

Two phones and a test mint. This is the whole point of deriving a payment
request's lock key from the seed instead of making a random one: with a random
key the ecash below is unspendable for ever the moment phone A is gone.

1. On phone A, open a receive screen and let the Cashu code appear. Pay it from
   phone B **without letting A claim it**: background A the moment B says done,
   or turn A's network off first. `foxy.req.unclaimed` on A now holds a token,
   and `foxy.req.lockkeys` a row of `{i, pub}` with no key in it.
2. Take the token off B (or off A's log) so you have its text.
3. On a third install — a fresh Foxy, or A after a wipe — enter phone A's twelve
   words on the native restore screen and adopt them. Paste the token in.

**Pass:** it is claimed. The log says `this token's lock is this wallet's own
key, at index N — found by walking the seed`. **Fail:** "That token is locked to
a key this wallet does not have", which is what a build that made random lock
keys would say, for ever.

Also worth watching on this run: the receive screen's code appears as promptly
as it did before (the lock keys are primed beside the onion address now, and the
first prime may be the visit's Face ID), and replacing the seed while step 1's
payment is still unclaimed is refused with "A payment or swap is still settling".

### D. The screen lock

#### 21d. SECURE FOXY, and Face ID every time

*Needs a phone: Face ID cannot be enrolled in a simulator except by hand.*

1. On a wallet with no protection, the SECURE FOXY card appears. **Pass:** the
   three choices are Face ID, PIN, and no protection, and the no-protection
   path says plainly what it means.
2. Choose Face ID. Background Foxy, return. **Pass:** Face ID is asked for on
   **every** return to the foreground, not just the first.
3. Turn Face ID off from the menu, then on again. **Pass:** the balance and the
   words survive both moves. This is the one to be slow and careful with: the
   seed is read, written to its destination, read back, and only then deleted
   from the old place — the test is that a wallet with money in it still has it
   after the round trip.
4. §10 (reinstall) and §12 (keychain rules) still pass with each protection
   setting.

#### 8. The PIN wait

*The Face ID leg needs a phone.*

1. Set a PIN. Lock (background a minute, return).
2. Enter wrong PINs until the screen says to wait. The first five are free,
   then 1 s, 2 s, 4 s…
3. While it says wait, enter the right PIN. It must be refused.
4. Force-quit Foxy (swipe it away), open it again, enter a wrong PIN.
5. With FACE ID LOCK off in the menu, remove the PIN and set it again. Lock and
   return, twice.
6. Turn FACE ID LOCK on. Lock and return; then again, cancelling the Face ID
   prompt.

**Pass:** 3 refused without unlocking. 4 still waits, and the count did not
reset. After the wait, the right PIN unlocks. Face ID, if on, unlocks and
clears the count. 5 asks nothing about Face ID while the PIN is set, and every
return shows the PIN pad with no Face ID prompt and no USE FACE ID button. 6
opens by face; cancelled, the PIN pad is there and the PIN opens it.

#### 5d. The PIN comes back

Set a PIN in Foxy. Background for a minute, return.

**Pass:** the lock screen is up on return. Also: open Control Center and close
it, and use Face ID if it is on. Neither should lock again.

### E. The screens

#### 13g. Every screen looks as it did

The screens are now drawn by one function
each. Walk through the home screen, RECEIVE (an invoice, and pasting a
token), SEND MONEY (an invoice, ecash, a lightning address) up to the confirm
screen, MENU → HISTORY and one transaction's detail, MENU → CONTACTS, MENU →
SWITCH, MENU → BACKUP (the recovery phrase), MENU → SECURITY → RESTORE, MENU → SPLIT BILL, the PIN
screen, and a blocked card (receiving a spent token again, 13a, shows one).

**Pass:** nothing is missing, misplaced or blank, and every button still does
what it did.

#### 21h. The screens

1. Fast first install. **Pass:** the securing screen is visible, and shown
   once, not twice.
2. Take a screenshot while the splash is up. **Pass:** the splash clears.
3. Words not yet backed up. **Pass:** a red ring spins on the menu button and
   the backup button, an amber ring on history. Verify the words. **Pass:**
   both stop.
4. The app icon is the new one.

#### 13r. The reminder after 15 days away

Needs a phone with an Ecash ID in use (MENU → ECASH ID has been opened, or the words were restored) and a Debug build run
with `-FoxyReminderMinutes 2`.

1. Open MENU → ECASH ID, close it, put Foxy away and bring it back. **Pass:** no card over the code; at the return a card says "Foxy can remind you after 15 days away, so a payment
   waiting for you is not missed." with TURN ON and NOT NOW. (If notifications were already allowed for payments, no
   card: the switch is simply on.)
2. TURN ON. **Pass:** iOS asks its own notification question once; MENU → SETTINGS has no reminder row (it opens with BLUETOOTH TAP;
   FACE ID LOCK and SET PIN are in SECURITY).
3. Put Foxy away and wait 2 minutes. **Pass:** a notification "You have not opened Foxy in 15 days. A payment may be waiting
   for you." Tapping it opens Foxy.
4. Open Foxy, leave it again after one minute, and wait 90 seconds. **Pass:** nothing yet (each coming and going starts the
   wait again); it comes 2 minutes after the last.
5. A phone with no Ecash ID in use. **Pass:** no card.

#### 13s. Home's MY ECASH ID button, and a contact from the menu

Needs a phone with an Ecash ID contact saved, and a phone that has never opened MY ECASH ID (a fresh install will do).

1. On home, look at the top left. **Pass:** a round button the size and look of the menu button at the top right, with a
   head-and-shoulders drawing, and no number on its corner. No chat button anywhere, and no CHAT in the menu.
2. Tap it. **Pass:** MY ECASH ID, the code with SHARE and DONE, the same screen as MENU → ECASH ID. DONE goes back to
   home with the menu shut. On the fresh install the first tap reads the ID from the words first (Face ID if it is on),
   as the menu button does.
3. MENU → CONTACTS, tap the Ecash ID contact. **Pass:** SET AMOUNT, "How much to send to <name>?", with no messages
   screen in between; back returns to CONTACTS. No unread counts and no NEW MESSAGES on CONTACTS.
4. On a phone that had the earlier build with messages, open Foxy once. **Pass:** nothing of the old conversations
   anywhere, and paying a contact still works.

#### 13f. Typing a mint address

Home → MENU → SWITCH → TYPE URL OF ANY OTHER
MINT, and type `testnut.cashu.space` by hand.

**Pass:** iOS does not autocorrect or capitalise what you type.

---

### F. Tap to pay over Bluetooth

Needs two phones with Foxy on them. The design is `TAP-TO-PAY.md`; these are
the parts only a pair of real radios can answer. Every line quoted below is in
the diary (`[tap] `, kept by `FieldLog`).

#### 22a. A payment crosses, and the receiver is on the air only from its own screen

Receiver: RECEIVE, an amount. The screen puts the phone on the air by itself
(`tap: armed by the screen`); the QR stays up and the TAP button lights. With
MENU → SETTINGS → BLUETOOTH TAP off, nothing is on the air until **TAP** is
pressed, and the QR should then go orange and say TAP HERE. Payer: just hold the
phone against the receiver's — from home or from SEND, with no button to press.

Expect on the **payer** `a receiver at -NN dBm (needs -35, advertised),
connecting` — the receiver advertises and the payer listens, so this line is on
the paying phone — then on the receiver `handshake: keys agreed, the code is on
screen`, the orange card becoming four digits, and the same digits on the
payer's confirmation, which opens by itself. On the payer, `pay steps: made in
… ms (locked to them, …), delivered over bluetooth in … ms` — the lock is the
point, and a run without `(locked to them` means the ecash went out unlocked.

**Read the word after the number.** `advertised` is the verdict being taken on
the scale the cut-off was measured on, which is what should happen. `over the
link` means the advertisement pool was empty and the link's own reading
decided; it is allowed, but if it is happening on every tap something is
starving the pool and `TAP-TO-PAY.md`'s *Tuning* section says what that looked
like.

**A refusal should say `too far`, not `heard for 0.0Ns`.** The second is the
pool having too few readings to judge with, and it meant a phone touching
another was turned away at -33 dBm. If it comes back, the number is not the
problem.

Then the part that is a privacy property, not a feature: the payer must never
be on the air, so a phone on home or on SEND, listening, shows nothing to a
scanner; and the receiver's one advertisement is a random service UUID and
nothing else (§22b). With BLUETOOTH TAP off, a receive screen with the
invoice up and TAP **not** pressed must be invisible to the other phone too.
Whoever advertises is findable, and a receive screen can be open for minutes.
`tests/tap-offer.js` checks the arming and smoke check 43 reads both sides, but
only two phones show it for real.

#### 22a-ii. TAP before the invoice is ready

Enter the amount and touch the phones together at once, before the QR settles
(with BLUETOOTH TAP off, press TAP the instant the amount is entered). The
handshake should finish and both screens should show the code while the
receiver is still making the payment request; the offer follows and the payment
completes as normal. Expect `on the air, offering nothing yet — the request is
still being made` on the receiver, then a second line with the real offer.

#### 22a-iii. The next customer

After a payment, press X on the four digits — the QR should come back — then
press TAP again. Expect a **different** service UUID in `on the air as …`: one
receiver is one payment's worth of radio. Pressing TAP while a payment is still
crossing should say so and change nothing.

#### 22b. What a third phone can see

A phone running nRF Connect (or any scanner) beside the two: it should see the
**receiver** advertising one 128-bit service UUID, fresh for that payment, with
no name, no manufacturer data and no amount — and should see the payer only as
a phone that scans, which is what every iPhone with Bluetooth on looks like.

Connect to the receiver twice, once while Foxy is not on the air and once while
it is, and compare:

| | Foxy not on the air | Foxy on the air |
|---|---|---|
| Services a stranger finds after connecting | Device Information (Manufacturer Name, Model Number), Apple Continuity, Apple Nearby, Battery Service (Battery Level), Current Time Service | the same five, **plus one**: a 128-bit service UUID new for every tap, with characteristics derived from it (`in`, `out`, and the two near doors) |
| Name in the advertisement | none | none |
| Anything readable from Foxy's characteristics | — | nothing of the payment: the notify one answers a subscriber that has not done the handshake with silence, and the write one refuses anyone else; a near door carries one byte and no secret |

So Foxy's whole footprint is one service and its characteristics, and all of
their UUIDs are made per tap (`TapCrypto.inCharacteristic`/`outCharacteristic`
derive the two from the service). Nothing in it says Foxy, and nothing repeats
between taps. What the stranger reads — model number, battery level, the time —
is iOS's own, served by every iPhone with Bluetooth on, Foxy or not. The list
had no phone name in it.

#### 22c. Both rails and a split

The CASHU rail on the receive screen offers the payment request alone; the
split's payer screen behaves as the invoice screen does. Each share is settled
by its own request (`split:<idx>`), so check that paying one share by tap marks
that row and no other.

#### 22d. What breaks it, and what should not

- Bluetooth off on either phone — the tap screen must say so.
- Walking away mid-handshake: the payer's screen goes back rather than sitting
  on CONNECTED for ever.
- Backing out of the confirmation while a payment is in flight tears the link
  down, and the payment falls back to the request's onion address. It should
  arrive in a few seconds; it should never be lost.
- Two receivers on the air near one payer: the payer chooses the closer one,
  judged across a full second, and the four digits are what catch a wrong
  choice.

#### 22e. The onion fallback, timed

The fallback used to fail: it took about two minutes and delivered nothing. The
receiver destroyed its address about 1.6 s after the screen changed — before
the payer had finished minting the token — and a *destroyed* onion fails
slowly, because the descriptor is still cached where it was published. Three
things changed, and this is how to see each of them.

**The fallback itself.** Receiver on the CASHU receive screen; tap; the moment
the payer's confirmation appears, back out **on the receiver**. Time it.

- **Expect: a few seconds.** Two minutes means the hold is not working.
- On the receiver, look for `onion inbox kept answering for 90s: a payment may
  be on its way`. If the line says `onion inbox closed` instead, no request had
  been built on that address and the hold was skipped — check the receiver
  really showed a request.
- On the payer, `pay steps: bluetooth would not take it` should be followed by a
  delivery, not by the token screen.

**The screen staying awake.** Same test, then *do not touch the payer's phone*.
It must not lock while the delivery is going. A lock parks Tor
(`TorService.backgrounded` zeroes the SOCKS port) and the next attempt comes
back `noTor` — which is what the earlier runs ended with.

**Failing fast.** Receiver force-quits Foxy mid-tap. The payer should reach the
token screen in about 30 seconds, not 120. The money is never lost either way:
the token is made before it is delivered and the payer keeps it.

**No regression.** An ordinary tap with nobody moving still settles over
Bluetooth in a fraction of a second, and a scanned QR paid to a fresh address
still arrives.

One thing to know either way: a failed delivery of a **locked** payment leaves
the payer holding a token locked to a phone that has walked away, which the
payer cannot reclaim alone. `TapLink.swift` records a small payment stranded
that way. These changes remove the common cause and shorten the window; they
do not change that trade.

#### 22f. A shake presses TAP

`TAP-TO-PAY.md`, *Shake*. On the receive invoice screen with an amount,
shaking the receiver's phone — the same shake as shake to undo — presses TAP,
but only when nothing is on the air yet. With BLUETOOTH TAP on, the default,
the screen has already armed itself and a shake does nothing, so switch it off
(MENU → SETTINGS) for steps 1 to 4. Read the `[foxy] tap: shaken` lines off the
field log.

1. Shake: expect `shaken; pressing TAP` and the phone on the air.
2. Set the phone down, pick it up, walk with it, wave it: expect no `shaken`
   line. A double bump between two phones should not shake it either.
3. Press TAP, then shake while the code card is up: the card stays and the
   log says `shake ignored — already on the air`.
4. With a payer connecting, shake: the link is kept.
5. With BLUETOOTH TAP on, shake on a receive invoice screen: the log says
   `shake ignored — already on the air` and nothing else changes.
6. Shake on home, or on a send screen: `shaken, but shake to tap is off`.

#### 22g. Two mints: both online, or a card on both

Two phones on **different** mints.

1. **Payer in airplane mode**, receiver online, receiver asks for an amount,
   touch. **Pass:** both phones show OFFLINE & DIFFERENT MINT within a couple
   of seconds — the payer's says "Your receiver uses a different mint", the
   receiver's "Your payer uses a different mint", and each names its own mint
   first ("You use … while they use …"). Nothing is paid, no price screen, no
   fee screen, and the receiver is not offered YOU NEED TO SCAN.
2. **Receiver in airplane mode**, payer online. **Pass:** the same two cards.
   If the payer holds sats at the receiver's mint, its card has CHOOSE A MINT.
3. **Both online.** **Pass:** paid over Lightning as before.
4. **Same mint**, either phone offline. **Pass:** paid with ecash over the
   link as before; no card.
4a. **Sats held at the receiver's mint, the payer on another.** Payer on Forge
   holding sats at Minibits (more than the amount), receiver at Minibits, both
   online; the receiver asks for an amount, touch. **Pass:** the payer's log
   says "tap: they named …minibits…; paying there by ecash from the balance
   held" and not "paying by lightning"; PAY FROM (where Forge could pay too)
   has MINIBITS first and ticked with FEE $ 0.00 (or ₿0), and NEXT opens the
   request's confirmation with PAYING FROM MINIBITS · BITCOIN and FEE 0; PAY
   arrives on the receiver at once with no fee in either history; the payer's
   home is back on Forge afterwards, and still saved on Forge after a
   restart. With too little at Minibits: their invoice by
   Lightning, as in step 3.
5. **A balance that is one mint's.** Offline, take a payment at mint A, then
   switch to mint B. **Pass:** B's home screen shows B's balance and nothing
   of the payment; back at A it shows.
6. **No card left over.** A phone holding a payment it could not bring home (it
   showed IT COSTS MORE TO BRING HOME or PAID, STILL AT THEIR MINT): open Foxy,
   wait half a minute with a connection. **Pass:** the card does not come
   again and again; it is said once.

#### 22h. Two versions of the tap

The wire has a version (TAP-TO-PAY.md, *Versions*). Two phones on the same
build first, then one of them on an older build.

1. **The same build on both.** Tap as usual, same mint, then two mints.
   **Pass:** the four digits match and the payment goes through, as before.
   This is the check that the version byte and the bound message kind broke
   nothing.
2. **Change, and a payer put away.** An offline payer pays over, so change
   comes back; and a payer put in the background straight after PAY, then
   brought back. **Pass:** the change is kept, and the payer hears the result
   again. Both use messages that are now bound to their kind.
3. **An older payer.** The receiver on this build, the payer on a build from
   before the version byte. Receiver asks, touch. **Pass:** the receiver shows
   UPDATE FOXY TO TAP, with "For now, they can scan the code on this screen".
   Nothing is paid. Scanning the code pays.
4. **An older receiver.** The other way round. **Pass:** nothing is paid and
   nothing is said on either phone (the older one cannot read the newer
   promise). The payer's connecting screen goes away by itself.

#### 22i. Two receivers side by side

Two phones each showing an invoice, a hand's width apart, and a third to pay.

1. Bring the payer near the first, then move it to the second without
   touching either. **Pass:** CONNECT TO PAY comes down on the first and goes
   up on the second within a couple of seconds. It does not stay on the first.
2. Touch the second. **Pass:** the four digits appear on the second and the
   payer, and the second is the one paid. The first is still on its invoice.
3. Hold the payer between the two, the same distance from each. **Pass:** the
   card stays on one of them and does not jump back and forth.
4. Pay the first as well. **Pass:** paid as usual.

#### 22j. What this build changed besides the tap

1. **The PIN pad.** Type a PIN quickly with two thumbs, and with taps that
   land between two keys. **Pass:** every tap registers once, and each key
   turns orange while it is down.
2. **The first invoice after coming back.** Put Foxy away for a minute, open
   it, RECEIVE, an amount, NEXT. **Pass:** the code is up in about two
   seconds. The diary says "a circuit to … is ready for what comes next"
   after the return, and the invoice's request leaves on that circuit.
3. **A slow circuit.** Hard to cause on purpose. In a diary where an invoice
   or a fee quote took more than five seconds: **Pass:** "has not answered in
   5s; asking again on another circuit" is there (3s where the mint had just
   answered something else in under two and a half seconds), and the screen
   did not wait a minute.
4. **Backing out early.** RECEIVE, an amount, NEXT, and BACK within a second.
   Then MENU, the mint list, pick another mint. **Pass:** it switches; it
   does not say to wait for a payment to finish.
5. **The mint list.** With more mints than fit, the list scrolls to the last
   tile, ADD A MINT, and its scan button.
5a. **Adding a mint behind the PIN.** SECURITY, SET PIN on, FACE ID LOCK
   off. MENU, the mint list, ADD A MINT. **Pass:** ENTER YOUR PIN, "To add a
   mint.", before the address sheet; CANCEL on the pad leaves the list as it
   was; the PIN opens the sheet, and ADD connects with no second ask. The
   scan button, a QR of a mint not on the list: the pad after the scan; a
   QR of a mint you switched to before switches with nothing asked, as does
   its tile. A token from a mint not on the list, MOVE TO YOUR MINT: that
   mint's tile shows, and a tap on it asks the PIN; passed, it switches, and
   the next tap on it asks nothing. With FACE ID LOCK on: Face ID instead of
   the pad. With no lock: nothing asked anywhere, as before.
6. **A receipt.** Pay another Foxy by tap at the same mint (a locked
   payment). Open the payment in history a few seconds later. **Pass:**
   RECEIPT says it was taken by the key it was locked to; COPY RECEIPT copies
   it; DELETE removes it and it does not come back.
7. **Proof of payment.** Pay a Lightning invoice at another mint. **Pass:**
   the payment's screen has PROOF OF PAYMENT, 64 characters, and tapping it
   copies. Receive over Lightning: its screen has PAYMENT HASH.
8. **An invoice on screen.** RECEIVE, an amount, NEXT, and with the code up
   go to the mint list and pick another mint. **Pass:** it switches. Pay the
   invoice from another wallet afterwards: the sats arrive at the mint the
   invoice was made at.

#### 22k. Putting Foxy away while it is asking a mint

Tor leaves the network when Foxy has been put away for as long as iOS
allows (§22l), and nothing new is sent from the moment its work is over. A
request cut at that moment,
while Tor was still building its circuit, was counted against the entry relay,
and a phone whose relays had been marked down that way took many seconds for
an invoice. Debug build, diary pulled afterwards.

1. SEND, paste a Lightning invoice, and go to the home screen the moment the
   fee is being asked for. Come back after ten seconds. Do it five times.
   **Pass:** the diary has `staying on the network for … request(s) still
   out, 3s at most` and no `never left (the proxy refused the stream)`
   between a putting-away and the return after it.
2. In the same diary compare the entry relays `going to the background` with
   those at the next return. **Pass:** none goes from up to down across a
   trip.
3. Pay a tap and pocket the phone at once. **Pass:** as before: `staying on
   the network for … money request(s)`, and the payment is whole on return.
4. Put Foxy away and bring it straight back, ten times, quickly. **Pass:**
   every return connects; RECEIVE makes an invoice after each. Nothing says
   Foxy is not connected to Tor once the home screen is up.

#### 22u. Bluetooth off and on mid-tap, and two payers (build 4, needs phone)

*Two iPhones on a Debug build of build 4 (the 17 as the receiver, the 14 as the payer unless a step says otherwise), test
money only, `sh tools/pull-device-log.sh` on both afterwards. Each step was tested on a Mac without a radio
(FoxyTests/TapRadioTests.swift); only the radio can show the rest.*

1. **The receiver's Bluetooth toggled while it is on the air.** On the 17: RECEIVE, an amount, NEXT, TAP. Open Control
   Centre and turn Bluetooth off, wait three seconds, turn it on, close Control Centre. Hold the 14 to it. **Pass:** the 14
   shows CONNECT TO PAY within about two seconds and the payment goes through; the 17's log has `the radio refused` at most
   once and `on the air as …` again after the toggle, and never a payer saying `not a Foxy` for the 17.
2. **The receiver's Bluetooth toggled with a payer linked.** As step 1, but toggle Bluetooth on the 17 after the four digits
   are on both screens and before CONFIRM on the 14. **Pass:** the 17 says the other phone went (no screen left waiting for
   it); pressing TAP again on the 17 puts it back on the air and the 14 pays it.
3. **The payer's Bluetooth toggled mid-payment.** On the 14, a payment large enough to take a few seconds (a 48 KB token: a
   payment of many small pieces). Toggle Bluetooth on the 14 while SENDING shows. **Pass:** within a second the 14's log has
   `Bluetooth went away under the link` and the payment falls back to the request's own way (the onion) or says it did not go,
   never SENDING for good; with Bluetooth back on, the 14 hears the next TAP without leaving home.
4. **iOS's Bluetooth restarted.** Settings > Bluetooth off for ten seconds and on again on either phone, with Foxy in front
   and the other phone on the air. **Pass:** as steps 1 and 3; nothing needs Foxy to be closed and opened again.
5. **A payer that walks off mid-handshake.** Hold the 14 to the 17 until the four digits show, then carry the 14 out of
   range before CONFIRM. **Pass:** a second phone (or the 14 brought back) is heard by the 17 straight away; the 17's log
   has no queued pieces held for the phone that left (no `the radio was busy` for it after it went).
6. **Two payers.** A third phone (any Foxy) and the 14 both held near the 17 on its invoice screen. **Pass:** one of them
   gets the four digits and pays; the other gets nothing until the first is done, then is heard; neither payment is split
   or dropped.
7. **The amount screen.** On the 17, RECEIVE and leave it on the amount keypad (not NEXT), with Bluetooth crowded (AirPods
   connected, a watch nearby). Hold the 14 to it. **Pass:** the 14's card stays down until NEXT is pressed on the 17 (the door
   byte reached it, `told 1 payer(s) nearby: amount screen` in the 17's log, perhaps after `to be said again`).
8. **A receiver that never answers.** Pay the 17 and, the moment SENDING shows on the 14, put the 17 in airplane mode.
   **Pass:** the 14 stops waiting within forty seconds (`no answer to the payment in time` or `went away`), and the payment
   falls back to the onion as before.
9. **Away before the answer.** Pay the 17 by tap from the 14 and, the moment SENDING shows on the 14, switch to another app
   (or lock the 14) before the answer comes. Wait 40 s, then come back to Foxy. **Pass:** the 14 shows SENT within a few
   seconds of coming back (`asking the receiver to say it again` in its log), never NOT PAID, and nothing goes over the
   onion for it (no `falling back to` in the log). Repeat with two minutes away.
10. **Android as the receiver** (the Pixel, which serves no model number to an iPhone). Hold the 14 to it. **Pass:** the 14's
   card goes up on its first reading, not a second and a half later (`theirModel` empty, no wait in the log's stamps).

### G. A card that holds ecash

This has run on one card and one phone, and not beyond that. The wallet, the
screens and the applet have also been driven together with no card in the loop
(tests/flashcard-*.js, and the simulator against the applet in a JavaCard
simulator); what is left is what only more cards, more phones, a radio and a
hand can show. Needs a card with the applet on it (the applet repository is
https://github.com/getfoxy/card, and its FORK.md says how to build the applet
and load it), a phone whose build carries the NFC entitlement
(tools/flashcard.entitlements), and a second phone at the same mint. How the card works, and what the app does with it, is in
[CARD.md](CARD.md).

#### 23a. A new card

1. MENU, FOXY CARD, and hold a new card to the top of the phone. There is no
   screen between the menu and the phone's own sheet. **Pass:** the sheet
   says to hold the card, then the FOXY CARD screen shows the card with NO
   PIN YET on its face, CARD BALANCE with one line saying the card is new,
   and SET UP THIS CARD. Note how long the read takes.
2. Hold a bank card to the phone instead. **Pass:** the sheet does not react
   to it at all, and times out.
3. SET UP THIS CARD, a PIN twice, tap. (A card of software 1.16 and on asks for
   no PIN: SET UP THIS CARD goes straight to the tap, and ADD PIN gives it one later: 23c-10.) On the
   earlier card the second pad (TYPE IT AGAIN) takes the first one's place with nothing flashing between
   them: the card's screen is not seen behind the second pad as it comes up. Nothing is read between the PIN and
   the tap, nothing is asked about a lost card (cards are cash for now), and
   nothing is read after it. **Pass:** the card's screen stays up, with the line `The card is set
   up.` (Back from it is where you were; MENU, FOXY CARD, tap, shows the same screen.) The screen is home's shape: history and a cross
   at the top with FOXY CARD and "Verified Just Now" between them, the card
   with its limit line on it at the bottom left (`NO LIMIT`), and the card's mint over MINT with a balance of 0 in the bitcoin pill,
   over ADD FUNDS, WITHDRAW, CHANGE PIN and LIMITS.

#### 23b. Money on, and off

1. ADD FUNDS, an amount, the PIN, tap when asked. **Pass:** the card's screen is back, with no card
   raised over it, and the balance in the pill counts up from the old figure to the new one over about a
   second (and is simply the new figure with Reduce Motion on); the phone's balance is down by the
   amount and what the mint charges; HISTORY has one entry, To card, and no
   second confirmation.
2. Tap the balance in the pill, then go back and tap the history button at
   the top left. **Pass:** both open CARD HISTORY with that one entry and no
   others; tapping the mint's tile in the pill does nothing.
3. Add again with a wrong PIN. **Pass:** WRONG PIN with the tries left; a line
   on the FOXY CARD screen says the money is waiting; TRY AGAIN with the right
   PIN puts it on.
4. With the card loaded, turn on airplane mode, wait a few minutes, and read
   it again. **Pass:** under the title it says when it was last verified
   ("Verified 5 Minutes Ago"), not "Just Now". Turn airplane mode off.
5. WITHDRAW, ALL OF IT, the PIN, tap. **Pass:** the card's screen is back, with no card raised over it,
   and the balance in the pill counts down to 0 over about a second; if the card had a daily limit, the
   line under the balance says the whole of it is left. Tap the card again from MENU, FOXY CARD: it reads
   the same.
6. Load it again, WITHDRAW, ALL OF IT, and take the card away while the sheet
   is still counting pieces. **Pass:** TAP THE CARD AGAIN says how much came off
   into the phone and how much is left; HISTORY has an entry, From card, for
   what came off (the screen has left the card: its figures are out of date); TAP CARD asks no PIN and
   takes the rest; the green RECEIVED says the whole amount.
7. **A card with no room.** On a card with fewer than five places free (load
   it in many small amounts until the card is full), ADD FUNDS and type any
   amount. **Pass:** the figure is red, the line under it reads MORE THAN THE
   CARD CAN TAKE and NEXT is grey; pressed anyway it says the card has no room
   for that. No GETTING IT READY screen and no tap come up, and the phone's
   balance is as it was. FOXY CARD from the send screen, with no card on show,
   is capped by the balance alone.

#### 23c. Paying another phone

1. On the second phone: RECEIVE, an amount, CARD, the card's PIN, tap.
   (A card of software 1.16 is tapped at once, with no PIN asked for first, and
   the PIN is typed only if the card wants it: 23c-10. The card tested so far is
   an earlier one, which ends that first tap asking for the PIN, and is tapped
   again once it has been typed.)
   **Pass:** behind the sheet the screen is TAP TO PAY (1a: light blue, the arrow
   bobbing over the top with TAP CARD BEHIND THE TOP) over the amount; the moment
   the card connects it turns orange and says PAYING (1c), the dots going; the
   sheet reads the card and counts the pieces it signs ("Signing piece 2 of 4"),
   and the moment the last is signed says "Hold for change." while the screen
   still says PAYING; then, where there is change, the sheet asks for the card
   again and the screen is TAP FOR CHANGE (1a) until the card is found, RECEIVING
   (1c) while the change goes on; and after that RECEIVED (1h). Where nothing is
   owed back, the screen turns teal and says CHECKING (1d) once the card has
   signed. Check that each title is on one line and the amount is whole. Time two
   things apart: from the sheet opening to "Verifying" (how long the card is
   held; the model says about 1.2 seconds for one piece, with the phone finding
   the card on top), and from there to the second tap being asked for (the
   mint's part, over Tor). These are the numbers that decide whether the card is
   usable at a till. Look at how much of the screen the sheet's dimming
   leaves readable.
2. Load a card with 2,000 sats and pay it 600. **Pass:** two pieces are signed
   (512 and 128), and the card's part is done in under three seconds; the same
   sheet asks for it again and puts the 40 of change back with no PIN, and
   PAYMENT RECEIVED goes up as the sheet ends, for 600. Time both taps. Pay it a
   price no two pieces cover. **Pass:** the fewest pieces that do are signed, and
   the same second tap puts the change back.
2a. Close the sheet (its Cancel) while it says "Verifying the payment".
   **Pass:** the payment still stands; TAP FOR CHANGE is on the screen at once
   and stays (the home screen is not seen), a new sheet comes up by itself for
   the change, and PAYMENT RECEIVED goes up when it is back, for the right
   amount. Close that sheet too. **Pass:** TAP TO RECEIVE, with TAP CARD and
   LATER; LATER raises PAYMENT RECEIVED. Then take a second payment straight
   away. **Pass:** its PAYMENT RECEIVED is its own amount, and the first's does
   not come up again.
2c. Lift the card away part way through the first tap, and again part way
   through the change. **Pass:** each time the screen turns red, CARD LOST (1g),
   the moment the card is lost, the same sheet asks for the card, it is orange
   again (1c) from the new contact, and the
   next tap finishes: the payment is made, the change is all back, and no PIN
   pad comes up for the rest of the change.
2d. The screen behind the sheet, on its own. On a card with a PIN and no no PIN limit, pay at the till: **Pass:** the sheet ends
   with `Enter the card's PIN`, the pad comes up (ENTER PIN is under it), and after the PIN the sheet comes up with TAP TO PAY
   behind it, the arrow bobbing. Back from the pad leaves the invoice with nothing behind it. Turn on Reduce Motion
   (Settings, Accessibility, Motion): **Pass:** the dots and the arrow stand still in every state, and RECEIVED's flash still
   plays. On the smallest phone you have, STILL CHECKING and TAP TO WITHDRAW are each on one line. Look at how much of the
   amount the sheet covers on each phone, and whether TAP CARD BEHIND THE TOP sits clear of the Dynamic Island.
2e. The screen behind the sheet when the mint is slow. A swap that hangs cannot be made on demand; the nearest is a request that
   goes nowhere: 100% Loss from the Network Link Conditioner (Settings, Developer, on a phone set up for development), switched
   on as the sheet ends, on a price an exact set of the card's pieces makes (so there is no change, and the sheet ends at once
   with only its tick). If Foxy answers that at once with NO CONNECTION the request did not hang, and the CHECKING card is what
   is shown, as in step 4. **Pass:** where it hangs, behind the sheet the screen is teal and says CHECKING (1d), the dots going,
   CLOSE and no CANCEL. About a minute after the card signed it says STILL CHECKING (the wait the CHECKING screen makes: a first
   asking at 3 seconds and a dozen at 5). Turn the condition off: the payment is made once the mint has answered, and RECEIVED
   goes up after the screen has come down. A payment that makes change is different: **Pass:** the sheet stays up saying
   `Hold for change.` and the screen behind it says PAYING (1c), and TAP FOR CHANGE if the card must be tapped again.
2f. A confirmation does not come up over a card being tapped. With two phones on one mint, the first holding a card to ADD FUNDS
   (or WITHDRAW), and sheet up, have the second phone pay the first (a request, or a tap), and a third payment too if you
   can. **Pass:** nothing comes up on the first phone while its sheet is up, or the screen behind it, or the PIN pad that
   asks for the card's PIN, or GETTING IT READY, or a card that asks for the card to be tapped again (TAP CARD); the sheet is not
   taken down. A moment after the last of those has come down
   PAYMENT RECEIVED goes up for the first payment, and after it is dismissed the next, in the order they came. The same with
   a till taking a card's payment while another payment arrives: the card's own PAYMENT RECEIVED is held as before until its
   change is back on the card, and the other waits for the card flow to end and then comes up. The first phone's diary
   says `confirmation held back: a card is being read or written`.
2g. A swap that goes silent. It cannot be made on demand (a Tor circuit that carries nothing is the cause), so this is read from the
   log when a payment is slow, on the till or any phone that receives ecash: **Pass:** where the mint's answer to a swap does not
   come within twelve seconds of the request leaving, the log says `the mint has said nothing of this swap yet; asking what
   became of its inputs on another circuit (1)`, and again every five seconds with a new number; if the inputs are spent, `its
   inputs are spent at the mint and its outputs are there, so the swap was made and only its answer is lost; finished from the
   mint, on another circuit`, and the payment is made then, not a minute later; if they are not, nothing is done and the swap is
   not sent a second time (one `swap` line for the payment). A request whose answer comes late after that does nothing: no
   second entry in HISTORY, the balance is what the first said. A transport that gives up on the swap after its minute is
   followed by `asking for the outputs it reserved, on another circuit`. The mint's own log shows the questions from different
   exits (MINT-PRIVACY.md, N1c).
2b. Pay from one card online several times (a few thousand sats each, from a
   card of forty thousand or so), then put the receiving phone in airplane mode
   and pay it three odd amounts. **Pass:** each offline payment is taken (HIGH
   RISK, then exactly), and none is refused with NO CHANGE WHILE OFFLINE: the
   online payments were made with pieces that left no gap. Note which pieces
   each online payment signed (the log says) and how many pieces of change went
   back.
3. The same, lifting the card away the moment the sheet first changes.
   **Pass:** one of two ends, and never a third: nothing was taken and the
   screen says so, or the card had signed and the payment stands (or is
   checked) with the sheet ended. Pulling it away between two signatures leaves
   nothing paid yet: the sheet comes up again by itself ("Hold to finish
   paying"), and the next tap signs only the rest and pays.
   **Pass:** HISTORY has one payment for the whole amount, and the card is down
   by exactly that (and its change). Pull it away again and let the second sheet
   time out: NOT PAID YET, with TAP CARD and CANCEL; CANCEL puts what it signed
   back on the card at a tap that comes up by itself.
4. Put Foxy away the moment the sheet says "Done" and wait. **Pass:** on return
   the payment is paid, or CHECKING says it is still being asked (and no REMOVE
   is on the screen once the sheet has gone); the wallet asks
   again by itself. A mint that refuses a payment after the card has signed cannot
   be made on demand: PAYMENT FAILED with TAP CARD, and the next tap that says PUT
   BACK ON THE CARD, are driven in the simulated runs only.
5. Three wrong PINs at the till. **Pass:** CARD BLOCKED on the third, and the
   right PIN no longer opens it. On the holder's phone the card reads BLOCKED.
6. A split bill: MENU, SPLIT BILL, a few dollars three ways, on to the first payer's
   screen. **Pass:** the row under the code is SHARE, COPY, SCAN, TAP and CARD, evenly spaced,
   none touching the next. CARD, a tap, the PIN if the card wants it. **Pass:** the sheet is
   the one of step 1 for the share's amount; when it ends the screen is the next payer's, with
   a CARD of its own and no sheet coming up for it, and no PAYMENT RECEIVED. Step back to the
   paid share: it has no CARD. Pay the next share with the same card. **Pass:** it is its own
   press and its own tap; the last share ends on EVERYONE HAS PAID, COLLECTING ticked each
   one, and HISTORY has a card payment for each and none announced. A wrong PIN, a card taken
   away too soon and airplane mode (HIGH RISK, TAKEN ON TRUST) are as at the receive screen,
   except that the share is ticked, with no PAYMENT RECEIVED, when the payment lands: after a
   CHECKING that was closed before the mint answered, or once a payment taken on trust has been
   swapped (online again). Not before: until then the share stays owed.

#### 23c-2. The limit on one tap

Needs a card with the software that waits (1.5: its screen offers PER TAP LIMIT
under LIMITS, and a charge over the limit is not refused).

1. On the holder's phone: LIMITS. **Pass:** CHANGE CARD LIMITS asks
   which, with PER TAP LIMIT and DAILY LIMIT as two buttons and CANCEL under
   them. PER TAP LIMIT: **Pass:** the amount screen comes straight away, with
   no screen before it. An amount in dollars, CONFIRM, tap. **Pass:** no PIN is asked; `Per tap limit set.`; the
   card's screen says PER TAP LIMIT and the amount (or both limits on one line).
2. On the second phone, charge the card an amount at or under the limit.
   **Pass:** paid as fast as any payment. Charge it again straight away: the
   same. Nothing is remembered from the first. (Software 1.13: with a fresh tap
   each; two payments in one tap are the 23c-8 case.)
3. Charge it about twice the limit. **Pass:** the sheet and the screen say
   `Over per tap limit`, and `x2`, `x3` as each further limit's worth begins;
   then PAYMENT RECEIVED. Time it: about eight seconds for the first limit's
   worth over the limit (ten askings of the card; about six on software 1.13
   to 1.16, which ask seven) and about two and a half more for each after it
   (three askings; 1.12 was about three seconds for each limit).
4. Charge it about three times the limit and lift the card while it counts.
   **Pass:** nothing is taken (read the card on the holder's phone: the same
   balance). Tap again: it counts the whole wait again, and pays.
5. Charge it far more than the limit (a wait over forty seconds). **Pass:**
   refused before the PIN reaches the card, saying how long it would have to be
   held and what can be taken at a time.
6. On the holder's phone, WITHDRAW everything. **Pass:** it comes off with no
   wait, and afterwards the card's screen shows the same limits as before.
7. Dollars: set a per tap limit in dollars. Read the card again on the holder's
   phone on a day the price has moved by more than a fiftieth. **Pass:** the
   log says the card's limit was set to what its dollars are worth now, and the
   card's screen shows the same dollars as before.
8. Set the limit on one tap to NO LIMIT. **Pass:** `Per tap limit removed.`, and
   the daily limit, if there was one, is still there.
9. The longest wait a phone holds: with a small limit, charge an amount that
   waits thirty seconds or more. Note whether the sheet stays up to the end.

#### 23c-3. The card's own log

Needs the same card software as 23c-2.

1. Pay another phone from the card, then read the card on the holder's phone.
   **Pass:** under the balance, `Last tap:` with what the card signed for (the
   pieces, which may be more than the price) and the time. Press it. **Pass:**
   THIS CARD'S OWN LOG lists that tap and the ones before it, newest first, the
   totals, and `Since this phone last looked:` with the one tap. Read the card
   again. **Pass:** the tap is still listed, and nothing is said to be new.
2. Read the card on the second phone (not its owner). **Pass:** no log line.
3. A tamper cannot be made with Foxy itself, which never asks a card for more
   than its limit; it is driven in the simulated runs and in the card's own
   tests. With a desk reader and the card tools: set a limit on one tap, then
   send three spends of a piece larger than it, with the PIN. **Pass:** each is
   refused; the holder's phone then says `TAMPER: a terminal tried 3 times...`
   and TAMPER ON THIS CARD lists a tap of three refusals and nothing signed.

#### 23c-4. A card that signs once for a payment (software 1.4)

A card with the newer software, set up and loaded by this build. An older card
(1.3 and before) is still paid with as in 23a to 23c.

1. FOXY CARD reads it: its screen is as any card's. Load it: the money goes on
   in one tap, as before.
2. A till asks for an amount the card holds exact pieces for (most amounts,
   after a load): **one tap**, PAYMENT RECEIVED, and no TAP AGAIN for change.
   The sheet's line reads `Signing`, with no count of pieces. Time it from the
   PIN to the tick: it should not grow with the amount.
3. A larger amount, of many pieces: still one tap, and about as long. Note the
   time; how long the card takes over thirty-two pieces is not known yet.
4. An amount it cannot make exactly (empty the small pieces first by paying
   small amounts): one tap, then the change tap, as with an older card. Pay
   again with that change on the card: it is taken.
5. Take the card away the instant the sheet says `Signing`. NOT PAID YET. Tap
   again for the same amount: paid, and the card is out the amount once. Do it
   several times: each time it is either paid at the second tap with nothing
   more taken, or was never signed and is paid afresh.
6. The same, and at the second tap cancel and ask for another amount: the new
   amount is paid, and what was signed for the first goes back on the card at
   the change tap.
7. A per tap limit, then an amount over it: refused before the PIN. An amount
   under it made of many pieces: paid (the limit is on what they come to).
8. Top the card up a second time, then pay an amount larger than either load:
   one tap (both loads carry one date).
9. WITHDRAW the whole card to its holder's phone: one tap, however many pieces.
   With more than thirty-two pieces on it, still one tap.
10. With no connection, a till takes an exact amount on trust; back online it
    is swapped in and its entry settles.
11. The card's own log (23c-3) counts each payment once, with the number of
    pieces it was made of.

#### 23c-5. Software 1.6: speed, the hidden limit, receipts, a false time

1. **Speed.** Time a payment of many pieces from card found to the tick, and a
   whole card taken off. The log's `card: signed in` line says what each part
   took: note the milliseconds for the pieces (it was 79 a piece) and for the
   outputs. A load of thirty pieces: note the time (it was about 60 ms a piece).
2. **The limit is hidden.** Set a per tap limit on the holder's phone. Read
   the card on a second phone (FOXY CARD in its menu). **Pass:** it shows the
   daily limit or `NO DAILY LIMIT`, and no per tap limit.
3. Charge it over the limit on the second phone. **Pass:** `Over per tap
   limit`, then `x2` and `x3` as it goes on, then PAYMENT RECEIVED.
4. Charge it far over the limit. **Pass:** after about forty seconds the till
   gives up and says to take it in smaller parts; nothing is taken.
5. **Receipts.** Pay with the card a few times, then read it on the holder's
   phone and open its log. **Pass:** `Receipts kept on this phone: N of N
   payments`, and COPY RECEIPTS copies one line a payment. On the second
   phone the card has no log line at all.
6. **What was put on.** The log's lines say `put on` for the loads.
7. **A false time** (a card before software 1.15; 23c-9 is the card after it).
   Set a second phone's clock a day ahead by hand, and read
   the card on it. Then read the card on the holder's phone. **Pass:** `TAMPER:
   this card has been told a false time`, and the log says the card's clock is
   about a day ahead of this phone's. (Put the second phone's clock back.)

#### 23c-6. Software 1.8: 128 places and the deep drawer

A card with software 1.8 (the card's screen says its version nowhere; a card
that takes more than thirty-two pieces in a load is one).

1. **The load.** Put about fifteen dollars on an empty card. It takes
   noticeably longer than before (about a hundred pieces; note the seconds from
   the tap to `₿… went onto the card`). Lift the card half way through: the
   sheet asks for it again and the rest goes on.
2. **Eight in a row.** At a till, charge eight prices one after another, typed
   in dollars and none alike (50c, $1.50, 45c, ...), each under $1.65. Each is
   **one tap**: PAYMENT RECEIVED with no second tap for change. Note the time
   from card found to the tick in the log (`card: read in`, `card: signed in`):
   the read should be shorter than on a 1.6 card, not longer.
3. **When the drawer runs short.** Keep paying small odd amounts until a
   payment asks for the second tap. Its change should be worth going back for
   (a few hundred sats, not one or two), and the tap that writes it takes a
   second or two longer than a small change did. Then the next several
   payments are one tap again.
4. **With a per tap limit.** Set one (say $1) on the holder's phone. Pay small
   amounts until the drawer is short again. The payment that needs change must
   **not** say `Over per tap limit` unless what was charged is itself over the limit:
   the log says `card: it would wait for … sats; paid with … instead` where the
   till first asked for the larger set.
5. **Most of a small card.** Put five dollars on an empty card and charge
   $4.80. One tap. This is about fifty pieces in one signature, which is what
   1.8 is for and has only been run in the simulator: note whether it is
   paid, and how long the card was held. The card before it refused anything
   over a dozen pieces (`more pieces than the card signs for at once`); if
   this one does, say so.
6. **Taking it all off.** WITHDRAW a card with a full drawer to its holder's
   phone: one tap and one signature, about a hundred pieces. Note the seconds.
7. **Lifted as it signs.** Charge an amount of many pieces and lift the card
   the instant the sheet says `Signing`, several times. Each time it is either
   NOT PAID YET and paid at the next tap with nothing more taken, or was never
   signed and is paid afresh. Afterwards the card's balance and the phone's
   history agree to the sat: no piece is left on the card that was paid with.
8. **An older card.** A card still on software 1.6 or 1.7 pays, takes change
   and is topped up as before, with its thirty-two-piece drawer; WITHDRAW of
   more than eight pieces is several signatures in the one tap.

#### 23c-7. Software 1.9: the PIN is sealed

1. Set a new card up, put money on it, and pay at a till: everything is as
   before, and a payment takes a fraction of a second longer (one more command
   and the card's key agreement). The log's `card: signed in` line now begins
   after the PIN: note the time from card found to the tick against a 1.8 card.
2. A wrong PIN at a till: `Wrong PIN. 2 tries left.` Then the right one: paid,
   and the tries are back.
3. CHANGE PIN on the holder's phone: the old PIN is refused at a till and the
   new one pays.
4. A blocked card (three wrong PINs) is unblocked by its holder's CHANGE PIN,
   as before.
5. With a second phone that has an older build, if there is one: it cannot read
   this card at all (it does not know a card of 128 places). There is no way
   to make this build send a 1.9 card its PIN in the clear.

#### 23c-8. Software 1.13: the wait only over the limit, change in four pieces, three buzzes

Needs a card on software 1.13 (`01 0d` at SELECT), with a per tap limit, and a
second phone to be the till.

1. Charge the card an amount within its limit that it cannot make exactly (a
   card with one large piece, say 4,096 sats, charged 1,631). **Pass:** no
   wait at all: the sheet says `Signing`, then `Making change 1 of 4.` through
   piece 4 (the line changes a piece about every half second), then `Hold for
   change.`
2. **The words say it, not a buzz.** In the same payment, as the card has
   signed, the sheet changes to `Hold for change.`
   The page asks the phone for three buzzes at that moment, but iOS plays no
   haptic of an app's while its own sheet is up, so none is expected. **Pass:**
   the line changes the moment the signing count ends, and nothing on the sheet
   reads as finished before the change is on. If anything is felt at that
   moment, say so: it would mean iOS has started letting the buzzes through.
   Note how long the first tap took against one with no
   change: change may add about two seconds, four pieces at about half a second.
3. **Four at most.** Charge 1,739 from a card of one piece of 4,096 (the change
   is 2,357 sats, 2048 + 256 + 32 + 16 + 4 + 1). **Pass:** the card is asked for
   four pieces; the 5 sats that are left are made by the till and written with them
   at the second tap (the log says: `the card makes 2352 sats of the change itself,
   in 4 pieces (2048 + 256 + 32 + 16); 5 sats more are made here after the swap`).
   The second tap writes six pieces.
4. Over the limit by a sat or more: charge about twice the limit. **Pass:** the
   `Over per tap limit` wait of about eight seconds (about six on software 1.13
   to 1.16), after the change pieces if any.
5. **One payment a tap.** On the holder's own phone, WITHDRAW a card whose pieces
   are of two dates. **Pass:** both signatures with no wait: its grant is given
   first, and nothing takes it away between them. (A till makes one payment in a
   sheet and the card leaves the field when the sheet ends, so a till is never
   the second payment of a tap today; if a build ever makes one, the sheet says
   `Keep holding.` and the card waits about five seconds.)

#### 23c-9. Software 1.15: the clock is Bitcoin block headers

Needs a card on software 1.15 (`01 0f` at SELECT), the holder's phone with Tor
up, and a second phone to be the till. Foxy fetches the newest block header
from two block explorers over Tor and shows it to a card whose clock is behind.

1. **The line.** Read the card on the holder's phone, a few minutes after Tor
   came up. **Pass:** under the title two lines: `Verified At 11:42am`
   and `Block #970809` (its height; `Block xxxxxxxx…` when this phone has no
   height for that block). The block is one from the last hour or so, not the
   phone's own clock. A card shown no block yet says `No block yet`
   until a tap has been made with a header kept. There is no CLOCK line under
   the limits.
2. **A limit with no block.** Set a daily limit on a card that says `No block yet` (read it on a phone whose Tor is not up yet, or has never fetched a
   header, so that the tap shows the card none). **Pass:** `THE DAY BEGINS WITH THE CARD'S FIRST BLOCK`, and the card
   still loads and pays. After the next tap on a phone that has a header, the
   line under the limit says when the day turns, a day on from that block.
3. **A phone with a false clock cannot move the card.** Set the second phone's
   clock a day ahead by hand, and charge the card on it. **Pass:** the payment is
   made; the holder's phone reads the card with its block still the same
   (the day did not move), and the log shows that tap at the second phone's time,
   a day ahead, with `(block ...)` beside it. No `TAMPER` line, no false time.
   (Put the second phone's clock back.) A phone whose own clock is a day out
   keeps no header either: its log says `no block header could be used`, each
   being more than three hours from its clock.
4. **No connection.** Put the second phone in airplane mode for a while, then
   charge the card on it. **Pass:** the payment is taken on trust as ever; the
   card's clock does not move on that tap if the phone's kept header is no
   newer than the card's. Come back online: the next tap shows the card the
   newest header, and its block moves.
5. **One source down.** If one of the two explorers is unreachable, the log says
   only the other was used, and the card's clock moves all the same. With
   neither onion answering (common in the first minute after Tor comes up), the
   `card clock` line names `mempool.space (exit)` or `blockstream.info (exit)`:
   the same two, asked by their ordinary names through an exit.
6. **The log.** Open the holder's log after a payment. **Pass:** each tap is
   shown at the second phone's time with the block's beside it, and COPY RECEIPTS
   has two time columns.
7. **How long a tap takes.** The phone sends the time (a few bytes) and, if it
   is newer, a block header (80 bytes). Note the time from card found to the
   tick against a 1.14 card: it should be no longer by more than a few tens of
   milliseconds, and a stale header must never hold the tap up.

#### 23c-10. Software 1.16: the PIN is optional, and a limit for paying without it

Needs a card on software 1.16 (`01 10` at SELECT), the holder's phone, and a second phone to be the till. Nothing here has run
on a real card.

1. **Set up with no PIN.** MENU, FOXY CARD, a new 1.16 card, SET UP THIS CARD. **Pass:** no pad: the sheet comes up at once, and
   one tap sets the card up: the card's screen, `The card is set up.` The card's screen has **ADD PIN** where CHANGE PIN was,
   and LIMITS, and the line on the card's face reads `NO LIMIT | NO PIN`. A card of 1.15 or before is asked for a PIN
   (CHOOSE A PIN, TYPE IT AGAIN) as it always was.
2. **It pays in one tap.** ADD FUNDS (no PIN asked), then on the till RECEIVE, an amount, CARD. **Pass:** no pad. The sheet
   comes up and the card pays in that tap, as a card with a PIN does after its PIN; the sheet is up once. WITHDRAW on the
   holder's phone asks for no PIN either. Time the tap against a card with a PIN: it should be no longer.
3. **ADD PIN.** Press it. **Pass:** CHOOSE A PIN says `A card with no PIN is cash to whoever holds it.`; TYPE IT AGAIN; one
   tap; the line `PIN added. Every payment asks for it until you set a no-PIN limit.` The button is CHANGE PIN. The money on
   the card is as it was.
4. **A card with a PIN, no limit.** On the till: RECEIVE, an amount, CARD. **Pass:** the sheet comes up at once and ends
   after the read with `Enter the card's PIN` (not in red); the PIN pad comes up, `TAP AGAIN` on its button; type the PIN,
   TAP AGAIN, tap: paid. Back from the pad leaves the invoice up. Count the taps: two.
5. **NO PIN LIMIT.** LIMITS. **Pass:** CHANGE CARD LIMITS has PER TAP LIMIT, DAILY LIMIT, NO PIN LIMIT, CANCEL (a card
   with no PIN has no third). NO PIN LIMIT, CONTINUE, a few dollars, NEXT, CONFIRM, tap. **Pass:** no PIN asked;
   `No PIN limit set.`; the card's face reads `NO PIN UP TO $5.00`, and under the balance is a line `NO PIN UP TO $5.00 · LEFT TODAY $5.00`.
6. **Within it, one tap.** On the till charge less than the limit. **Pass:** no pad; the card pays in the first tap. The
   holder's line now says how much is left today, and the log says `no PIN` beside that tap.
7. **Over what is left, the PIN for the whole payment.** Charge more than is left. **Pass:** the first tap ends asking for the
   PIN, the pad comes up, and the second tap pays all of it with the PIN (nothing is split); the line under the balance
   has not moved: only a payment with no PIN counts.
8. **The day.** Leave it a day, with a block fetched in between. **Pass:** `LEFT TODAY` is the whole limit again.
9. **No limit.** NO PIN LIMIT, CONTINUE, NO LIMIT under the keypad, CONFIRM. **Pass:** `No PIN limit removed.`; every
   payment asks for the PIN again.
10. **An older card at a till.** Charge a 1.15 card. **Pass:** it too is tapped first and ends that tap asking for the PIN;
    the second tap pays. Note that this costs a tap more than it did.

#### 23c-11. Software 1.17: RESET CARD, the row, and FOXY CARD on the send screen

Needs a card on software 1.17 (`01 11` at SELECT), the holder's phone, and (for 6, 8 and 9) a second phone. Nothing here has run
on a real card. The sheet's lines are short from this release: `Tap behind the phone.`, `Keep holding.`, `Hold for change.`, `Done.`

1. **The card's screen.** MENU, FOXY CARD, tap the card. **Pass:** under FOXY CARD two lines, `Verified At 11:42am` (the time the
   mint's word was had, in the phone's clock) and `Block #970809` (the block the card's clock is at; `No block yet` on a card
   shown none). A round button at the top left (the clock: HISTORY), and under ADD FUNDS and WITHDRAW a row of three round buttons
   with their labels under them, the size and the look of NOTE, COPY, SCAN and CARD on the receive screen: RESET, CHANGE PIN
   (ADD PIN on a card with none) and LIMITS. No CLOCK line. The card art is as big as before and nothing is crowded.
2. **The limit line.** It is on the card itself, at the bottom left of its picture, level with BEARER at the bottom right and as
   far in from the left edge as BEARER is from the right, in BEARER's own lettering (the dark design: pale grey; the orange
   one: the picture's dark ink), and readable on both. On a card with no PIN: `NO LIMIT | NO PIN`; with a daily limit,
   `DAILY LIMIT $5 | NO PIN`. With a PIN, no `| NO PIN`. A long line (both limits: `PER TAP $2.00 · DAILY $5.00`) wraps into
   two and does not reach BEARER. A locked card has `LOCKED` above the line. Look at it on both designs and at a small
   phone and a large one: the margins hold. Nothing is under the balance in the pill but the figures.
3. **RESET on an empty card.** The first button of the row. **Pass:** one warning (the PIN, the owner, the limits and the log are
   wiped, a new key, then anyone's to set up; nothing about money). CANCEL changes nothing. CONTINUE: no PIN is asked, the sheet
   comes up and says `Keep holding.`, one tap, Home with `The card is reset.` Tap the card again from FOXY CARD. **Pass:** it reads as
   new (SET UP THIS CARD), and a second phone can set it up as its own.
4. **With money on it and a PIN.** Put some on, RESET CARD. **Pass:** the warning adds that the money comes off to this phone
   first; CONTINUE asks for the PIN (`RESET CARD` on its button); one tap takes the money off and resets the card; Home. The money
   is in the wallet (a line in HISTORY for the withdrawal and none for the reset).
5. **A locked card.** **Pass:** it asks for the PIN first, even when empty. A wrong PIN says WRONG PIN with the tries left and
   changes nothing.
6. **Another phone's card, and an older card.** On a second phone read the first's card: **Pass:** no RESET in the row (HISTORY
   is still at the top left). A card of 1.16 has none either: its row is CHANGE PIN (or ADD PIN) and LIMITS.
7. **Cut short.** Lift the card as the money comes off. **Pass:** `EMPTY, BUT NOT RESET` says the money is in the phone, and TAP
   CARD finishes it.
8. **FOXY CARD on the send screen.** Send, and below TYPE a fifth button, FOXY CARD; the five buttons fit with the camera pane as
   tall as before. Press it: SET AMOUNT, NEXT. **Pass:** the sheet comes up at once. A card with no PIN has the money in that
   tap: Home, and a card `ON THE CARD`.
9. **A card with a PIN.** Same, with a card that has one (any phone's). **Pass (Build 30, the keeper's option B of 2026-12-02,
   in place of 2026-11-24's card first, then PIN):** after NEXT the pad comes up first, `CARD PIN` with `TAP CARD`; type the PIN, then
   two taps: the first reads and checks the card, the second writes the money. Nothing was made for the card before the PIN. A wrong
   PIN leaves nothing on the card (on its holder's phone the money made is owed to it); TRY AGAIN asks again.
   - **The PIN goes to the card tapped.** Type the PIN for card A, then hold card B (set up, with a PIN, at this mint). **Pass:** the
     PIN goes to B alone (`WRONG PIN` where it is not B's), A is asked nothing, nothing goes on either card.
   - **No PIN to a card that fails its checks.** After the PIN, hold a new card, a card of the other currency, or a card at another
     mint. **Pass:** the new card's set-up, `THIS CARD HOLDS ...`, or the other mint's confirmation; none is sent the PIN typed.
   - **Lock between the PIN and the tap.** Type the PIN, then lock the phone before the second tap (while the money is made). **Pass:**
     after the unlock no write is made with that PIN: `NOT ON THE CARD YET`, and its TRY AGAIN asks the PIN again.
   - **A card this phone knows has no PIN.** Read it once, then SEND > FOXY CARD. **Pass:** no pad; the sheet comes up at once.
   - **Money waiting for two cards, from Home.** With money owed to two cards, TAP CARD from Home. **Pass:** the sheet reads the card
     before the PIN pad opens, and the PIN typed goes to that card alone.
10. **Over the per tap limit.** LIMITS, PER TAP LIMIT. **Pass:** MAX PER SECOND comes straight away (no HOW TAP LIMIT WORKS
    screen). Charge over the limit and watch the screen behind the sheet: PAYING (1c) stays up for about the confirmation's
    figure (two more seconds for each further limit's worth), and the till's sheet reads `Over per tap limit`, `x2`, `x3` as it goes on.

#### 23d. What a card cannot be made to do

1. With the card blocked (23c), read it on the holder's phone. **Pass:** the
   card's face says BLOCKED and the line under the balance says what is on it
   cannot be got back; there are no buttons under it. Do this with a card
   holding a few sats and no more.
2. Put Foxy away in the middle of a tap. **Pass:** the sheet goes; on return
   nothing is half-done that the next tap does not finish.
3. On a build without the entitlement: MENU, FOXY CARD. **Pass:** NO CARD
   READER, and nothing else.

#### 23e. A card's address opens Foxy

Needs a card of software 1.19 with its tag on, a second card of 1.19 with its tag switched off (the card repository says how), a
phone with a build signed with the associated domain (`tools/flashcard.entitlements`, so `FOXY_ENTITLEMENTS` in `local.env`) and the
site's association file naming that build, and for step 7 a phone with no Foxy on it. Test money only. Nothing here has run on a real
card. The log lines are `card tap: …` (`sh tools/pull-device-log.sh`, or TECHNICAL LOGS in the menu); none of them has anything of the address in it.
A build installed from Xcode is matched against Apple's cached copy of the site's association file like any other, which can lag when the
file was changed a moment ago; Apple's developer mode for associated domains (`?mode=developer` on the entry in a local copy of the
entitlements, never committed) makes iOS ask the site directly, for a test build.

1. **The lock screen.** Lock the phone, wake it so the screen is on and still locked, and hold the card to the top of it. **Pass:**
   iOS raises a banner that offers Foxy, not Safari. Tap it: the phone asks to be unlocked, Foxy opens, and with Foxy's own PIN or
   Face ID on it asks for that first, with nothing of the card's screen showing behind the lock. Once you are in, within a minute,
   the Foxy Card screen's tap begins by itself (TAP TO READ and the phone's sheet) and reads the card, which is still held.
   The log has `kept until Foxy is open, it is locked` and then `opening the card screen from home, after N s kept`.
2. **Foxy's home screen.** With Foxy open at home and unlocked, hold the card to the phone. **Pass:** the banner comes up over Foxy;
   a tap on it goes to the Foxy Card screen's tap at once, and the card is read; back is home. Note whether iOS raises the banner
   again by itself while the card rests there after the read, and if it does what a tap on it does (it should read the card again).
3. **Screens where nothing is in progress.** From HISTORY, and again from the Foxy Card screen itself with no sheet up, hold the card
   and tap the banner. **Pass:** the tap begins, the card is read, and back from the Foxy Card screen is where you were.
4. **In the middle of a payment: ignored.** Start a send and stop at its confirmation, hold the card and tap the banner. **Pass:** Foxy
   comes forward and nothing changes: the confirmation is as it was, with no sheet and no card screen. The log has `ignored, the screen
   is sendConfirm`. Do the same with an amount half typed on the keypad, with a receive invoice on screen, with a split bill, with a
   notice (a card) up, and with a card's PIN pad up. **Pass:** each is left alone.
5. **Foxy locked, and a minute.** Put Foxy away with its lock on, hold the card, tap the banner. **Pass:** Foxy opens locked and does
   nothing until the PIN or the face is given; then the tap begins. Do it again and wait more than a minute at the lock before
   unlocking. **Pass:** home, and nothing begins (`lapsed, Foxy was not open within 60 s`).
6. **A cold launch.** Quit Foxy from the app switcher, hold the card and tap the banner. **Pass:** Foxy launches and, past the launch
   screens and the lock if it has one, begins the tap once, not twice. The log has `a card's address arrived` and `told the page`, then
   the page's own line. With the connection still coming (the banner on home) it works the same: reading a card needs none.
7. **A phone without Foxy sees the page.** On a phone that has no Foxy, hold the card. **Pass:** the banner offers Safari and the page
   on the site opens, saying what the card is. Compare the address on two different cards: **Pass:** it is the same on both.
8. **A card whose tag is switched off raises nothing.** Hold the second card to a phone with Foxy closed. **Pass:** no banner. MENU,
   FOXY CARD still reads it.
9. **The address by hand.** Put `https://getfoxy.io/card` in Notes and tap it; then `https://getfoxy.io/card?x=1`; then
   `https://getfoxy.io/cards`. **Pass:** the first two do what a tap on the banner does. The third opens Safari, or, if the site's
   association file lists it, opens Foxy and does nothing: only `/card` is the card's. A Debug build in a simulator does the first
   with `xcrun simctl openurl booted "foxy://card"`.

#### 23f. Software 1.20: the mint's proof is kept with each piece

Needs a card of software 1.20 (`01 14` at SELECT), the holder's phone and a second phone at the same mint (other words), and
for step 4 a card loaded by a build or a wallet that sends no proofs. Test money only. Nothing here has run on a real card, and
nobody has timed a load on one: each piece with a proof is a command of its own, 177 bytes, where three went in one before. The log
lines are `card: wrote …` (each write) and `card: its proofs: …` (each check), and the read's own line gains `proofs <ms>`
(`sh tools/pull-device-log.sh`, or TECHNICAL LOGS in the menu); none has a secret, a nonce or a point in it.

1. **A load.** Set up a card, ADD FUNDS 2,000 sats (thirty-two pieces), the owner's tap. **Pass:** the card's screen is back with the
   balance counted up and `Verified At <time>`; the log has `card: wrote 32 piece(s), 32 with the mint’s proof (32 kept by
   the card), in N ms`. Write down the pieces and N: that is how long a load takes, and the sheet ends at a minute.
2. **Read on the same phone.** MENU, FOXY CARD, tap. **Pass:** `Verified At`, and the read's line has a `proofs` of a millisecond or
   so: the phone wrote every piece itself, from the mint's answer, and asks the card for no proof.
3. **Read on a second phone.** Same mint, other words: MENU, FOXY CARD, tap. **Pass:** `Verifying…`, then `Verified At <time>` once the mint
   and the proofs have both answered. The read's line has `proofs N` (two pieces to a command) and the check's `card: its proofs: 32
   piece(s) proven (32 checked now), 0 with no proof, 0 that cannot be checked here, 0 that fail, in N ms`. Tap again: `proofs` is a millisecond or so and it says `(0 checked now)`.
4. **A card loaded by a build that sends no proofs.** Read it on a phone that did not load it. **Pass:** `Not Verified` in amber (not red), the log's `N with no
   proof`, and nothing else wrong with the card. The phone that wrote the pieces itself, from the mint's answer, says the time of the same card.
5. **A card of 1.19.** Read it as before. **Pass:** `Verified At`, as it always was, and no proof is asked for.
6. **Cut short.** Lift the card in the middle of a load. **Pass:** the sheet comes up again for the rest; what went on stays on and nothing is on the card twice;
   `Verified At` after. With no connection, a card read just now: **Pass:** the time of the mint's last word is said only if this phone found every piece real.

#### 23g. Five seconds a tap: how deep a card's first load is

The keeper decides the first load's depth from this test: one binary set (the default) against four of each size, each held to
five seconds of card contact. Needs a Debug build, an empty card of 128 places (software 1.20 or later) set up on this phone, and
$50.00 of test money at the card's mint. Each run's log line is `card: wrote N piece(s) in M ms, contact T ms from read to done`:
N the pieces, M the milliseconds from the first load command to the last answer, T the card in the field, from its first answer
in the sheet to its last. Open Foxy fresh and let Tor settle before each tap (the slow taps of 2026-11-06 came right after a return).

1. **Depth 1, the default.** Launch with no argument (or `-FoxyFirstDepth 1`). On the empty card, DEPOSIT $25.00 and tap. **Pass:**
   the log has `card: wrote 16 piece(s) …`, the sheet's "Writing" line changes about twice, and `contact T ms` is under 5,000. Write
   down N, M and T.
2. **Empty the card.** WITHDRAW, ALL OF IT, back to this phone, so the next load is a first load again.
3. **Depth 4.** Launch with `-FoxyFirstDepth 4`; the log says `card: a first load is cut 4 deep for this run`. DEPOSIT $25.00 and
   tap. **Pass:** the log has `card: wrote 23 piece(s) …` (four of each size as far as the money and the tap's thirty pieces go) and
   `contact T ms`. Write down N, M and T.
4. **Compare.** M divided by N is the card's time a piece on this phone (89 ms on a settled phone, 220 ms on the slow tap). Both T
   under 5,000: depth 4 fits five seconds on this phone, and pays more prices exactly offline (count the whole sets on the card's
   screen). Depth 4 over 5,000 and depth 1 under: keep depth 1. Either over: say which commands were slow (the read's own line
   gives each part of the read; AUTH is `proof`).
5. **Release.** A Release build ignores `-FoxyFirstDepth`: no "cut 4 deep" line, sixteen pieces.

#### 23g. Taking money off under the keeper's yes

Needs the holder's own card with a per tap limit (and, for step 3, a card of 1.23 holding both currencies), and test money only.
The phone signs the card's limit lifted, and put back, only against the keeper's yes, asked before the card is held up. The log
lines are `card: its limit lifted against the keeper's yes before the tap …` and `card: its limit put back as it was before it
was lifted` (`sh tools/pull-device-log.sh`); `not signed: the keeper said yes to nothing like it` is a failure in every step here.

1. **WITHDRAW.** WITHDRAW, ALL OF IT, the PIN. **Pass:** the phone's own alert, LIFT THIS CARD'S LIMIT?, before the sheet; LIFT,
   then the tap. The money is in the phone, LIMITS shows the same per tap limit as before, and the log has the two lines above.
   CANCEL at the alert instead: **Pass:** no sheet, `Nothing was changed on the card.`, the card as it was.
2. **WITHDRAW, cut short.** Take the card away straight after the PIN tap starts signing. **Pass:** TAP THE CARD AGAIN (or the sheet
   asks for the rest); the next tap of that card puts the limit back first (`put back as it was`), with no question, then takes the rest.
3. **Both currencies.** On a card of 1.23 holding dollars and sats, WITHDRAW with no amount. **Pass:** one alert; both come off in the
   one tap; two `lifted` and two `put back` lines.
4. **TRANSFER.** TRANSFER to another mint. **Pass:** the MOVE THIS CARD alert says its limit is lifted for the money that comes off,
   then put back; one alert and Face ID, one tap, and the card's limits as before at the new mint.
5. **RESET with money, RENEW, SWAP.** Each once. **Pass:** one alert each, naming the lift (RESET's in its own words), and no
   `not signed` line.
6. **A card with no limit.** Read it on its own screen first (so the phone knows it has none), then WITHDRAW. **Pass:** no alert at
   all, and the money comes off. (A card the screen has not read is asked about, as one that may have a limit.)
7. **A put-back that did not land.** As step 2, but take the card away between the money coming off and the sheet ending. **Pass:**
   the next tap of that card puts its limit back (`put back as it was`), and LIMITS then shows it; `its limit is seen put back` follows.
8. **TRANSFER, finished at the next tap.** TRANSFER, and take the card away as the money comes off. **Pass:** TAP THE CARD AGAIN;
   TAP CARD writes the record and the money with no question (`a move the keeper said yes to earlier is written now`, then
   `the move kept for it is written`), and the card is at the new mint.
9. **SWITCH TO.** An empty card set up at another mint than the phone's: ADD FUNDS, SWITCH TO, an amount. **Pass:** MOVE THIS CARD
   TO ANOTHER MINT? with Face ID before the sheet, naming this phone's mint; then one tap writes the record and the funds.

---

#### 23g. The card tap screens (1a to 1h), from the 2026-11-06 design

Needs a card with money on it (test money), the phone whose card it is, and a second phone at the same mint to be paid. What a
simulator shows of these is checked by `tests/flashcard-screens.js`; what only a phone shows is iOS's sheet over them, where the
arrow sits beside the Dynamic Island, and how a real card leaving is reported.

1. **A real tap, start to finish.** On the second phone: RECEIVE, an amount, CARD. Hold the card behind the top of the phone and
   keep it there. **Pass:** 1a (light blue, TAP TO PAY, the amount at full size, the arrow bobbing and TAP CARD BEHIND THE TOP
   above the sheet), then 1c the moment the card connects (orange, PAYING, the dots going), then, once it has signed, 1d (teal,
   CHECKING, or RECEIVING then CHARGING for change) once the sheet has gone, then RECEIVED (1h): the flash plays as before and
   then rests on green, RECEIVED, the amount, the black circle with the green tick, ADDED TO (or NOW AT a mint) under the
   amount, and DONE. DONE goes home as DISMISS did.
2. **The card pulled away.** The same, and take the card away the instant the sheet says it is reading. **Pass:** the screen
   turns red at once, CARD LOST (1g), with "Your money is still on your card."; the sheet asks for the card again. Cancel the
   sheet. **Pass:** the screen settles on TAP AGAIN (1f, yellow): the amount, "The card wasn't read. Nothing has been paid yet.",
   TAP CARD and CANCEL. TAP CARD asks for the card again and pays; the card's balance and the receiving phone's balance agree
   with what was paid, once.
3. **A load the card missed.** On the card's own phone, ADD FUNDS: GETTING READY (1b, the slower dots, CLOSE), then TAP TO LOAD
   (1a). Take the card away before it is written to and cancel the sheet. **Pass:** TAP AGAIN (1e): the amount, "This money is
   still waiting to go onto it.", the lock, TAP CARD and LATER. LATER leaves it owed (the card's screen says so); TAP CARD puts it
   on.
4. **Every flow's words.** READ (TAP TO READ, READING), WITHDRAW, RESET, SET UP, CHANGE PIN, LIMITS: **Pass:** each tap's 1a says
   TAP TO ... for what it is, and 1c the matching word (CARD.md, *What the person sees*). Nothing on any screen is cut off on
   the smallest phone.
5. **Less motion.** Settings, Accessibility, Motion, Reduce Motion on, and repeat step 1. **Pass:** the dots and the arrow stand
   still; RECEIVED's flash still plays.

#### 22l. What two diaries of offline taps showed besides the money

*All of it needs phones: the radios, a real return from the background, and
two phones for the last.*

1. **No RESTART TOR with the radios off.** Airplane mode, open Foxy, PROCEED
   OFFLINE, leave it open a minute, put it away and bring it back, leave it
   another minute. **Pass:** wherever the diary says the phone has no
   network, it never says `RESTART TOR offered`.
2. **Payments waiting, said once.** Still offline, with two or more payments
   received and waiting, go to SEND and back several times. **Pass:** the
   diary says once how many payments wait to be swapped in, and again only
   when that number changes; there is no line for each payment at each
   screen.
3. **A look at another app.** Online, on the home screen: go to another app
   for ten seconds and come back, then SEND. **Pass:** no splash and no
   SECURING YOUR CONNECTION, and the camera is there at once. The diary says
   `tor: kept on the network while Foxy is away`, then `back after …s and
   the circuit is up; nothing to set up` and `back with the connection still
   up`. Then stay away a minute: `tor: off the network while Foxy is in the
   background` comes about twenty-four seconds after leaving, and the return
   shows the connection screen as in §5a. With a PIN set, look at how long
   the splash stays before the PIN pad on a return.
4. **Wi-Fi back while Foxy is away.** Working offline, put Foxy away, turn
   Wi-Fi on, and bring Foxy back within a few seconds. **Pass:** the
   connection screen stays until the home screen is there with its secure
   connection, and the diary says `the try from offline got through`, not
   `the person chose to work offline`.
5. **An over-payment's change.** An offline payer with no exact pieces pays
   an online receiver by tap. **Pass:** the receiver's balance goes up once,
   by what it asked, and never shows the larger piece; the payer's diary has
   no `Implicit numeric coercion` line as its change arrives.

#### 22m. Home first: the connection as a banner

*Needs phones. A wallet that has connected at least once; the first step needs
a fresh install.*

The banner is now the round shield at the top right of the money card: where a
step below names the banner's words, read the shield's state (SECURING is the
dark circle with the turning ring), and tap the shield where it says to tap the banner.

1. **A first launch.** Delete Foxy, install, open. **Pass:** the fox plays,
   then SECURING YOUR CONNECTION with its count, then the home screen. Close
   Foxy fully and open it again: no fox.
2. **Every launch after.** Close Foxy fully and open it. **Pass:** the splash,
   then the home screen within about a second, with the balance and the last
   price, and the banner SECURING YOUR CONNECTION at the foot. A few seconds
   later the banner turns to Tor by itself, with no screen
   in between and no toast. The diary says `tor gate: home first` and never
   `tor gate: connecting`.
3. **No network.** Airplane mode, open Foxy. **Pass:** the home screen at
   once, with OFFLINE - NO CONNECTION. Turn the radios on: the banner goes to
   SECURING YOUR CONNECTION and then to Tor, with no screen.
4. **The banner's tap.** While it says SECURING YOUR CONNECTION, tap it.
   **Pass:** the connection screen with its count, which comes down by itself
   when Tor is through. In airplane mode the tap shows NO CONNECTION with TRY
   AGAIN and PROCEED OFFLINE.
5. **Starting at once.** Open Foxy and go straight to RECEIVE, an amount,
   NEXT, before the banner has turned. **Pass:** a code is up at once; when
   the connection lands the app stays on that screen (it is not thrown back
   to the home screen), and the diary says `a route is up and this wallet
   came from storage`.
6. **A scan in the first seconds.** Open Foxy and at once scan a plain ecash
   token from another wallet. **Pass:** no HIGH RISK card; it waits a moment
   (`a connection is on its way; waiting for it`) and is taken as usual.
7. **A tap in the first seconds.** Two phones, the payer opened a moment ago.
   **Pass:** the payment is made locked (the diary says `locked to them`), not
   from pieces on hand with change to come back.
8. **A long return.** Put Foxy away for a minute and bring it back.
   **Pass:** the home screen at once with SECURING YOUR CONNECTION, then
   Tor; no connection screen, no splash held.
9. **Tor in trouble.** With a VPN that Tor cannot get through, or Orbot on
   and not allowing Foxy, open Foxy. **Pass:** the home screen, with CANNOT
   CONNECT on the banner (or SECURING while Tor still tries); the tap brings
   the screen that says what to do.
10. **The same payment twice.** Offline receiver. Pay it by showing a code,
    which it scans; then send the very same token over the tap from a payer
    that still holds it (a second phone restored from the same words will
    do). **Pass:** PAYMENT RECEIVED once; the balance counts it once.
11. **The price line before Tor.** Open Foxy once with a connection, so a price
    line has been fetched, and close it fully. Open it again with airplane
    mode on, and once more with the radios on, watching from the first frame.
    **Pass:** the line is under the price at once, with the rider riding it,
    beside the last price and its age in red, and the diary says `price line
    for 1D: the one kept from` and never `not loaded`. With the radios on, when
    Tor is through the line changes to the fresh one over about half a second,
    and a rider still on it is carried along without a jump. With Reduce Motion
    on (Settings, Accessibility, Motion) the fresh line replaces it at once.
    The first launch after installing has no line until one fetch has
    succeeded.
12. **A payment scanned in the first seconds.** Open Foxy (or bring it back
    after a minute away) and at once scan a Lightning invoice that names its
    amount; another time, a Lightning address, and type an amount.
    **Pass:** no card for no connection. The confirmation is there, its button
    reads CHECKING with a spinner and so does its FEE row, and pressing the
    button does nothing. When the banner turns to Tor the button turns to PAY
    and what leaves by itself, with the fee under FEE (NOT ENOUGH, with the sentence under
    the rows, when the balance would not cover the payment and its fee). In
    airplane mode the same invoice gets YOU'RE OFFLINE at once, as before; and
    with the radios turned off while CHECKING shows, the card comes up over
    the confirmation then. At a mint with two balances the button waits on
    the balance on its WALLET button: PAY comes when that one's fee is in,
    whether or not the other's is, and the debug log's first lines after the
    route comes up show the mint's info, keysets and keys "on circuit" the
    same six characters, the fee quotes each on another. (Opened after a
    minute away, the keysets and keys may not be there at all: a connect
    within five minutes of the last takes them from memory and reads only the
    info. About a second and a half after the connect the circuit kept ready
    reads the keysets on six characters of its own, and a fee quote that
    takes that circuit shows the same six: that one is not a connect's read.)
    Press PAY before the other balance's fee is in: the log shows no "asking
    again on another circuit" for that quote after the payment starts.

#### 22n. A payer short by the mint's fee

*Needs two phones on one mint, a payer holding a little less than the amount
plus the fee its mint charges to swap what it holds (a few sats under, at a
mint that charges), and a till asking for that amount.*

1. On the till RECEIVE, the amount, and hold the payer to it. **Pass:** the
   payer's offer opens by itself with NOT ENOUGH and the wallet's sentence, and
   its button does nothing; at once the till shows THE PAYER COULD NOT PAY with
   the same sentence. The payer's diary says `this phone cannot cover the
   payment; telling the receiver before it promises anything` and has no
   `asked first` line; no swap is made and the payer's balance is as it was.
   With a few sats more on the payer, the same tap pays as it always did.

#### 22o. CARD on home pressed, and the sheet dismissed

*Needs one phone. Step 1 needs a phone that has never had a card set up or
claimed on it (a fresh install); step 2 a phone that has.*

1. **Never tied.** Press CARD on home. When the phone's NFC sheet comes up,
   press its cancel instead of holding a card up. **Pass:** a screen titled
   FOXY CARD says what a Foxy Card is (the card picture is still), with VISIT
   WEBSITE and DONE. VISIT WEBSITE opens getfoxy.io/cashucard in the phone's
   browser; coming back to Foxy shows the same screen. DONE returns to home.
2. **Wait it out.** Press CARD again and do nothing until the sheet closes by
   itself (about a minute). **Pass:** home, with no learn screen. Do the same
   and switch to another app while the sheet is up: no learn screen on return.
3. **Tied before.** On a phone with a card set up or claimed, press CARD and
   cancel the sheet. **Pass:** no learn screen; the phone is on home. Close
   Foxy fully, open it, and do the same: the same answer.
4. **Not that press.** On home swipe left to the card and cancel the sheet; and
   start a payment by card and cancel its sheet. **Pass:** neither shows the
   learn screen.


#### 22p. The till's receive screen

*A keeper's till with tips on (POINT OF SALE, ACCEPT TIPS? YES, MYSELF), at a mint with a card.*

1. Type $1.00, NEXT. **Pass:** RECEIVE INVOICE shows the amount, one outlined ADD A TIP, the network chip (LIGHTNING with
   its chevron, no NETWORK label over it), the QR with the tap emblem, and the big button PAY WITH FOXY CARD. No NOTE, COPY,
   SCAN or CARD round buttons, no SHARE.
2. Tap ADD A TIP. **Pass:** $1, $2, $5 and OTHER in its place. Tap $2. **Pass:** $3.00, `Includes a $2.00 tip`, the row
   stays open.
3. Tap PAY WITH FOXY CARD and pay with the card. **Pass:** the card pays the $3.00 as CARD did; PAID.
4. Back on SET AMOUNT, type another amount, NEXT. **Pass:** ADD A TIP is folded again.
5. On a cashier's till (a CASHIER CODE scanned on a second phone): **Pass:** PAY WITH FOXY CARD is greyed and does nothing.
6. Off the till, RECEIVE on a mint with two balances. **Pass:** NOTE, COPY, SCAN, CARD and SHARE as ever; the two chips read
   DOLLARS (or BITCOIN) and LIGHTNING with their chevrons, no WALLET or NETWORK label, the same height, words centred.

#### 22q. Two cashiers, and the itemized tip

*First, after updating the keeper: CASHIER CODES, END THIS CODE on every code made before the update, and make each
cashier a new one. Old codes still work on tills still on the old build until they end, and on those the replay in step 3
is still open.*

*Three phones: a keeper (POINT OF SALE open, tips on, to ONE PERSON, an Ecash ID contact on a fourth wallet or a second
Foxy) and two cashiers. A payer: a fourth Foxy, or another Cashu wallet. Test money only.*

1. **One code each.** On the keeper, CASHIER CODES, ADD A CASHIER twice (names Front and Patio). **Pass:** two LIVE rows;
   the two QR codes differ. Scan Front on cashier 1 and Patio on cashier 2, START on each.
2. **A code from an older Foxy.** On a cashier, scan a CASHIER CODE made by a keeper still on the build before this one.
   **Pass:** THAT CODE WON'T WORK, `That cashier code is from an older Foxy. Ask the keeper for a new one.` A cashier still
   on the build before this one scanning Front says `from a newer Foxy`.
3. **One payment, one sale.** On cashier 1 type 100 sats, NEXT; pay it from the payer by its request (scan the QR and pay,
   not the invoice). **Pass:** PAID on cashier 1, and within a minute the keeper's history has one till row of 100.
   Then on cashier 2 type 100 sats, NEXT, and on the payer try the same payment again (a wallet that can resend a locked
   token: show the token it made to cashier 2, scanned or pasted at its till). **Pass:** cashier 2 says `locked to another payment` or `locked
   to the till's code`, takes nothing, and the keeper's history still has one till row of 100.
4. **The itemized tip.** On cashier 1 type 1,000 sats, ADD A TIP, OTHER, a 2,000-sat tip, and take the payment.
   **Pass:** the keeper takes 3,000; its till history shows the sale's row with `sale ₿ 1,000 · tip ₿ 2,000` beside it, and
   a row of its own `Tip to <name>` for the 2,000 paid on to the contact. CASHIER CODES has no tip limit button.
5. **Late, short and the other prefix.** On cashier 1 make a 200-sat request and pay it from the payer with no route on the
   cashier (airplane mode), so the post fails; wait over an hour, then show the payer's token at the till. **Pass:** taken
   for the keeper, once; a second, different token to the same request is taken as extra (no tip, no sale). A token of 50
   sats for a 200-sat request: taken as 50, NOT PAID says `That payment is ₿ 50, and this sale is ₿ 200.`, the request
   stays open; a 150-sat token to it does not close it either (payments are not added up); a 200-sat token does. On the
   keeper, the 50 and the 150 read `not a sale, give it back`.
5b. **The other unit.** On a code that takes both, with a fresh price on the cashier, type $1.00, NEXT, and show a token of
   sats locked to that request worth well under a dollar. **Pass:** NOT PAID, with what the sats were worth in dollars. Then
   a sat token worth a little over $1.00: **Pass:** taken, a toast says what it was worth, and the keeper's row is in sats
   and reads `counted as $ 1.0x`.
6. **The log.** `sh tools/pull-device-log.sh` on the keeper. **Pass:** no `a tip for a sale this phone has no record of
   taking in`, and no `a till sale’s key did not come back`.

#### 22p. Several payments while Foxy was closed

*Needs this phone and a second wallet (or a second Foxy) to pay it. Test money
only.*

1. **Two while closed.** Close Foxy fully. From the other wallet pay this phone
   twice (two payments to its Ecash ID, which it collects on opening). Open
   Foxy.
   **Pass:** one green RECEIVED screen, the yellow flash once, the total of both
   in large figures, and a row for each, newest first, with its amount, its
   time, the mint (FORGE etc., or NOW AT another mint) and the payer's name or
   the note where there was one. Two buttons: SEE HISTORY and DISMISS.
2. **DISMISS.** Press it. **Pass:** home, the balance counts up once, and no
   second RECEIVED follows for either payment.
3. **SEE HISTORY.** Repeat step 1 and press SEE HISTORY. **Pass:** HISTORY,
   with both payments at the top; back goes home, not to RECEIVED.
4. **A third while it is up.** Repeat step 1 and, with the screen up, pay once
   more. **Pass:** a third row appears at the top and the total grows; no
   screen rises over it and the flash does not play again.
5. **One.** Close Foxy, pay once, open it. **Pass:** the single RECEIVED with
   DONE, as before.
6. **The till.** In the till, take two sales in a row. **Pass:** each sale has
   its own RECEIVED screen; nothing is listed together.
7. **Reduce Motion** on: the screen is the same; the flash plays as on the
   single RECEIVED.

#### 22q. Removing a mint from the list

*Needs this phone and two mints on it. Test money only.*

1. **Edit mode.** Open SWITCH MINT. **Pass:** a round pencil at the top right,
   beside the title. Press it: a round bin on every mint, the pencil a tick, the
   title unchanged. Tap a mint's name: nothing switches. Press the tick: the
   bins go. Press the pencil, then the back arrow, and open SWITCH MINT again:
   no bins.
2. **A mint with nothing.** In edit mode, press the bin of a mint holding
   nothing. **Pass:** REMOVE <MINT>? with REMOVE and CANCEL. REMOVE: the mint
   is gone from the list, the phone stays where it was. ADD A MINT with its
   address: the lock asks where one is set, and the mint is back.
3. **A mint with a balance.** Hold a few hundred sats at a mint. Press its bin.
   **Pass:** TO WHICH MINT?, the other mints and ADD A MINT. Pick one: the
   CONFIRMATION with the fee and the line "All of it moves, then <mint> leaves
   your list", no keypad. Press TRANSFER. **Pass:** the payment's screen, then
   <MINT> REMOVED naming what stayed there ("₿ 8 stays at <MINT> until you add
   it again"), or "<mint> is off your list" where nothing stayed. HISTORY's
   chevron lists it after the others, greyed, REMOVED, with that figure. Were
   you on that mint, Foxy is now on the mint you picked; else on the one you
   were on.
3b. **ADD A MINT as the destination, and a token sent.** Send a token from a
   mint and leave it unclaimed; press that mint's bin, then ADD A MINT on TO
   WHICH MINT? and add a mint not on the list. **Pass:** no switch; the
   CONFIRMATION for all of it to the mint added, naming "A token of ₿ N you
   sent is still unclaimed; it stays on its note". After it lands the mint is
   removed and the token's row in HISTORY still offers RECLAIM.
4. **Both balances.** At a mint holding dollars and bitcoin, press its bin.
   **Pass:** the sats' confirmation says "Its dollars move next"; after it lands
   the dollars' confirmation follows; after that one lands the mint is removed.
5. **Refused.** Make an invoice at a mint and leave it unpaid; press that mint's
   bin. **Pass:** NOT REMOVED, saying an invoice there is not paid or
   collected; nothing moved.

#### 22r. Four set-up flows from the 2026-11-08 walkthrough

1. **PASTE on an empty CONTACTS.** *A Foxy with no contacts; a second Foxy's MY ECASH ID copied with SHARE >
   Copy.* Home's CONTACT. **Pass:** NO CONTACTS YET!, `Scan or paste an Ecash ID or a Lightning address to add a contact.`,
   PASTE and SCAN, and no round search button at the bottom left. Tap PASTE. **Pass:** iOS asks to allow the paste (Allow Paste); then NAME THIS CONTACT? at
   once, with no field to paste into. SAVE as Ana. **Pass:** Ana is on CONTACTS and the search button is back. With text
   on the clipboard that is not an Ecash ID (copy an invoice), delete Foxy's contacts again or use a fresh wallet: **Pass:**
   THAT WON’T WORK, `That is not an Ecash ID.`; with the paste refused at the iOS prompt, THAT WON’T WORK, `Nothing on the
   clipboard.`
   With a Lightning address copied (name@domain): **Pass:** NAME THIS CONTACT? starting from the name before the @; SAVE:
   on CONTACTS, and no payment started. (2026-12-11) On SEND, PASTE a new Ecash ID: **Pass:** NAME THIS CONTACT?, NEXT
   with the name empty: SET AMOUNT for `Ecash ID`; PASTE a known one: SET AMOUNT for that contact at once. At a mint with
   two balances, after the amount: CURRENCY where both can pay, nothing asked where one can.
2. **SET A LOCK FIRST sets the lock.** *A Foxy with no PIN and FACE ID LOCK off.* MENU > POINT OF SALE. **Pass:** SET A
   LOCK FIRST with CREATE PIN, USE FACE ID and CANCEL. CANCEL: the menu again, nothing set. Again, CREATE PIN: CHOOSE A
   PIN, ENTER IT AGAIN, IF YOU FORGET THIS PIN, SET THE PIN. **Pass:** `PIN set`, then the till's opening (the mint list
   where there are two, then ACCEPT TIPS?), not the menu, and after NO the till's SET AMOUNT titled POS MODE. Close the
   till, MENU > SET PIN > REMOVE PIN, then POINT OF SALE, USE FACE ID. **Pass:** Face ID asks, `Face ID now locks Foxy.`,
   then the till's opening as above. Given up at the Face ID prompt: home, no till.
3. **ACCEPT TIPS? is a screen.** In either opening above. **Pass:** ACCEPT TIPS? is a full screen: the title beside the
   round back button, the line under the title, the words `Payers see $1, $2, $5 and OTHER beside the amount.`, YES and NO
   at the bottom. Back: no till. YES: TIPS GO TO over it; BACK on that card or a tap outside it leaves ACCEPT TIPS?
   to answer. On CASHIER CODES, ADD A CASHIER, a name, NEXT: **Pass:** the same screen with `Now: ` and the till's answer;
   back returns to CASHIER CODES with no new code.
4. **The first run asks which currencies.** *Delete Foxy (test money only, words written down) and install it again.*
   Open Foxy. **Pass:** before the home screen is used, CURRENCIES with LAST STEP and Dollars / Bitcoin / Both, nothing
   picked, no screen under it; the home screen does not take its place when the mint answers. Pick Bitcoin, DONE. **Pass:**
   home with one bitcoin pill; quit and reopen: not asked again; MENU > CURRENCIES shows Bitcoin chosen. Again on a fresh
   install, back off the first run's CURRENCIES, then MENU > RESTORE with words that hold sats only: **Pass:** after the
   restore, CURRENCIES is asked. Once more, backed out, with words that hold dollars and bitcoin: **Pass:** nothing asked,
   both pills on home.
   `sh tools/pull-device-log.sh`: `first run (words made): asking which currencies to use`, or for the second,
   `a restore found dollars and bitcoin; both kept, nothing asked`.

#### 22s. A card's set-up with the connection dropped

*A new card (software 1.21 or later) and this phone with a route. Test money only; nothing is loaded.*

1. **The defaults.** FOXY CARD, tap the new card, SET UP CARD, a name, a PIN twice (and DOLLARS or BITCOIN where CURRENCY is
   asked). **Pass:** NO PIN AMOUNT shows `$10.00` (the dollar sign, not ₿); NEXT; the next screen is titled NO PIN MAXIMUM,
   asks `What’s the most this card should pay in total before asking for a PIN?` (`… in 24 hours …` on a card of 1.25) and
   shows `$30.00`. Back, type $4.00, NEXT: it shows `$12.00`. No MAX PER SECOND is asked: NEXT there is the tap.
2. **Dollars offline.** Back to NO PIN AMOUNT, turn on airplane mode, wait for the banner to say offline, then back once more
   and NEXT again. **Pass:** the keypad is still in dollars, with the price's age under the figure; no ₿.
3. **No connection before the tap.** Still in airplane mode, go on to NO PIN MAXIMUM, NEXT. **Pass:** NO CONNECTION with
   the offline words, TRY AGAIN and BACK; Apple's sheet does not come up. TRY AGAIN: the same card again. BACK: NO PIN
   MAXIMUM as typed.
4. **Connection back.** Airplane mode off, wait for the route (the banner goes), NEXT on NO PIN MAXIMUM. **Pass:** the
   screen behind the sheet says TAP TO FINISH; hold the card; the card is set up with the name, the PIN and the no PIN
   figures chosen, and LIMITS in its menu shows PER SECOND LIMIT as NO LIMIT.
5. **Lost between NEXT and the tap.** On a second new card, run steps 1 and 4 but turn on airplane mode while the sheet is
   up, before holding the card. **Pass:** NO CONNECTION (or the sheet's own failure) with TRY AGAIN and BACK, never the
   card's first screen; airplane mode off, TRY AGAIN, hold the card: set up as chosen, nothing typed twice.
6. **The log.** `sh tools/pull-device-log.sh`. **Pass:** `the set-up waits for a connection, its entries kept` at steps 3
   and 5, and no `offline, so the keypad is in sats` on the set-up's screens.
7. **Typed offline, written at today's price.** *A phone whose last price is some hours old.* On a new card, a bitcoin card,
   go through the set-up in airplane mode with the defaults ($10.00, $30.00): NO CONNECTION. Airplane mode off, wait for the
   route and for the price under the figures to be current, TRY AGAIN, hold the card. **Pass:** LIMITS in the card's menu
   shows $30.00 without the PIN at today's price, whatever the price was when it was typed, and PER SECOND LIMIT as NO LIMIT.
   With a phone whose price is more than a day old and no fresh one yet (hard to stage: leave the phone offline for a day),
   **Pass:** NO BITCOIN PRICE, TRY AGAIN and BACK, nothing written to the card.
8. **Another card at TRY AGAIN.** Reach NO CONNECTION on a new card as in step 3, airplane mode off, TRY AGAIN, and hold a
   different new card. **Pass:** THAT IS ANOTHER CARD, `Nothing was written to it.`, TRY AGAIN and BACK; the second card is
   still new when read. TRY AGAIN with the first card: set up, with its name.
9. **Locked in between.** Reach NO CONNECTION with a PIN or FACE ID LOCK on, put Foxy away for a few seconds and unlock it.
   **Pass:** TRY AGAIN says `The set-up was closed. Start it again.` and the card is not asked for.

#### 22t. A cashier holding the till

*An empty wallet with no PIN and FACE ID LOCK off; a second phone to pay from. Test money only.*

1. **No SECURE FOXY over the till.** MENU > POINT OF SALE, CREATE PIN, open the till, take a first sale from the second
   phone, DISMISS on PAID. **Pass:** the till's SET AMOUNT, and no SECURE FOXY card. Hand the phone to someone as a cashier
   would: there is no way to set a PIN from the till. The X: ENTER YOUR PIN; a PIN other than the keeper's leaves the till
   up. The same with USE FACE ID in place of CREATE PIN: a face that is not the keeper's (cover the camera) leaves the till
   up.
2. **Closed, then SECURE FOXY.** Close the till with the keeper's PIN. **Pass:** home, and SECURE FOXY does not come back
   (the lock set at the opening answered it). SET A FOXY PIN, wherever it is reached with a PIN set, asks ENTER YOUR PIN
   first.
3. **A mismatch given up.** MENU > POINT OF SALE with no lock, CREATE PIN, type 1234, then 4321, and tap CANCEL at once.
   **Pass:** the pad does not come back after a moment and no till opens.

#### 22v. A card pulled away mid-command, Foxy put away with a card held, and a cold launch (build 4, needs phone)

*The 17 and the 14, a 3.1 card with test money on it. Each part was tested on a Mac without NFC
(FoxyTests/CardLinkRulesTests.swift, CardKeptCacheTests.swift, CardTapDeliveryTests.swift); only a card and a hand can
show the rest.*

1. **Pulled mid-command.** Pay a till from the card and lift the card the moment the sheet says it is reading. **Pass:**
   the sheet says the card left within a second, Foxy's screen offers the card again, and holding it again finishes the
   payment with the PIN asked no more often than before; the log has no command left without an answer.
2. **A reader that never answers.** Hold the card at the very edge of the phone's reader so it flickers in and out during a
   load of many pieces. **Pass:** no tap hangs: within ten seconds of the last answer the sheet ends or asks for the card
   again (`the card did not answer in 10 s; taken as gone` at most).
3. **Foxy put away with a card held.** Start a load, and with the card on the phone swipe Foxy away to the home screen.
   Open the app switcher. **Pass:** Foxy's privacy cover is up in the switcher (not the card's screen); coming back, the page
   says the tap was interrupted and a new tap works at once.
4. **Two cards.** Start a payment with card A, lift it when asked to hold it again, and put card B down and lift it, then
   card A. **Pass:** card B is never asked for A's PIN and nothing is written to it; A finishes.
5. **The batch.** A load of 40 or more pieces on a 3.1 card, timed with SheetClock (a Debug build's `[card] sheet:` lines).
   Compare with build 3 on the same card and phone. **Pass:** no slower; note the hold time for the speed report.
6. **NDEF cold launch.** Close Foxy (swipe it away), lock the phone with a PIN or FACE ID LOCK on in Foxy, and hold an owned
   card to the top of the phone. Tap the banner, unlock the phone and Foxy. **Pass:** the card's screen is up as soon as
   Foxy's lock comes down, with no visible pause; the log has `told the page` within a few hundred milliseconds of the page
   loading (`cardTapReady`). Repeat with Foxy left in the background instead of closed.
7. **The same with no lock.** As step 6 with no Foxy lock. **Pass:** the card's screen is the first thing after the
   launch image.

### H. The native store (`STORAGE.md`, "The native store")

On phones with small money and the words written down. Each **Pass** that fails is a stop: change nothing more and
export the log. The storage line is at the foot of the menu, under the page's hash.

**A phone the previous version used, money still in it**

1. On a phone running Build 26 with money at a mint, install the new build over it. Open Foxy. **Pass:** the stop "YOUR
   MONEY IS IN THE PREVIOUS VERSION" with its six steps, no button, and no wallet.
2. Follow the steps: TestFlight, Foxy, Previous Builds, Build 26. Open it. **Pass:** the same balances and history as
   before step 1.
3. Send every balance to another wallet, and let any token sent be claimed. **Pass:** each balance at zero.
4. Install the newest build again and open it. **Pass:** the home screen of a new wallet, with no stop. If the stop
   shows again, export the log: its `[foxy] store:` line names what still counts as money.
5. Restore with the words. **Pass:** whatever the words hold at each mint comes back, and nothing is counted twice.
5a. Where Build 26 showed an on-chain address more than a week before step 1, send at least the mint's least to that
    address once step 4 is done, and leave Foxy open past three blocks. **Pass:** the payment arrives in Foxy, at the
    address's mint, and that mint is on the mint list.

**A new phone**

6. Install the new build on a phone that never had Foxy. **Pass:** the set-up at once, and the menu reads "store:
   stage 3".
7. One payment in and one out at a mint, then swipe Foxy away and open it. **Pass:** the same balance and history.

**Killed in the middle, locked, put away**

8. Start a 50 sat Lightning payment and swipe Foxy away as soon as PAYING shows. Open Foxy and wait for the connection.
   **Pass:** the payment ends paid or given back, once, and the books add up.
9. Five times: open Foxy and swipe it away within one second of touching the icon. Then open it and leave it.
   **Pass:** the home screen, the same balances, never a stop screen.
10. Put Foxy away, lock the phone, leave it until morning. Unlock and open Foxy. **Pass:** the same balances.
11. With Foxy open and showing a payment request, lock the phone. From a second phone, pay the request over the network.
    **Pass:** either this phone takes it (the balance up after unlocking, the payer shows it delivered), or the payer
    shows it not delivered and keeps its money. Never the payer delivered and this phone with nothing.
12. Export the log and search it for a mint's address and for `cashuA` / `cashuB`. **Pass:** neither appears in any
    line that begins `[foxy] store:` or in a report row.

**Backup and restore to another phone**

13. Back the phone up and restore that backup onto a second phone. Open Foxy there. **Pass:** a new wallet; enter the
    words; the balances return.
14. On the first phone, open Foxy. **Pass:** unchanged.

### I. ASK FOXY and favourite contacts (2026-11-24)

**ASK FOXY**

1. On home, with Tor up, tap the orange ? on the money card. **Pass:** the chat covers home, with the round X at the
   top left, ASK FOXY centred, FOXY's head at the top right, one opening bubble and five first questions.
2. Tap "What is Cashu?". **Pass:** an answer within about 15 s, with no STORED ANSWER line under it, and three questions
   offered under it. The log has `POST getfoxy.io/api/chat/ask · circuit …` and a different circuit for a second question.
3. Type a question of your own and press SEND. **Pass:** an answer. Close with the X, open again. **Pass:** the
   conversation is still there. Swipe Foxy away and open it. **Pass:** the conversation is gone.
4. Airplane mode on. Ask "How does Foxy work offline?". **Pass:** at once, the answer with STORED ANSWER · THE CHAT WAS
   NOT REACHED under it. Ask a question of your own. **Pass:** "I can't reach the chat right now", and nothing in the log
   for getfoxy.io.
5. Airplane mode off, Tor up, then choose WORK OFFLINE (MENU or the connecting screen). Ask a first question. **Pass:**
   the stored answer, and no request to getfoxy.io in the log.
6. Type twelve words from the recovery list (not your own), and press SEND. **Pass:** your bubble says "(hidden: it
   looked like a secret)", FOXY warns, and the log has no request to getfoxy.io. The same for a `cashuB…` token and an
   `lnurl1…`.
7. While the chat waits for an answer, close it with the X. **Pass:** reopened, no answer appears late for that question.
8. On home, the pill under BITCOIN PRICE: Tor up shows the day's change; airplane mode shows OFFLINE (amber), and its tap
   brings the way back online; while Tor connects it shows CONNECTING. With money pending with the mint and offline:
   **Pass:** "OFFLINE · $… PENDING".
9. On home with the chat open, tap a Foxy Card to the phone. **Pass:** nothing happens to the chat or the screen behind.

**Favourite contacts**

10. MENU, CONTACTS, with three contacts or more. Tap the star at the left of one row. **Pass:** the star fills
    orange, the payment does not open, and the contact moves under FAVORITES at the top and is not listed again below.
11. Swipe Foxy away and open CONTACTS again. **Pass:** the star is still there. Tap it again. **Pass:** FAVORITES goes
    when nothing is starred.
12. Tap a starred contact's name. **Pass:** its payment opens as before. Search for it with the search button.
    **Pass:** starred matches first, each with its star.

### J. Connections that drop (build 4, 2026-11-26; needs phone)

Tested in code and on the Mac only (B4Conn*Tests, tests/b4-conn-*.js; Android ReconnectTest, B4ConnOnionPostTest). Over real Tor:

1. **A relay socket past a minute** (REL-CONN-01): open RECEIVE and leave the code on screen for three minutes. **Pass:** the
   log shows no "nostr inbox: a relay stopped listening" at the one-minute mark; a payment from cashu.me to the nprofile at
   minute 2 arrives. (On the Mac neither session limit ended an open websocket; this is the run that shows the minute's cut is gone.)
2. **A relay that goes is asked again** (REL-CONN-03): with RECEIVE open, switch the network off for 20 s and back. **Pass:**
   "a relay is asked again in Ns" lines, then a payment over Nostr still arrives on the same code. The same for an open till.
3. **An onion payment whose receiver is slow** (REL-CONN-29): pay a Foxy request at a mint that takes over 30 s to swap.
   **Pass:** the payer waits and shows paid; no Nostr send in the payer's log ("the same payment goes to their Nostr inbox").
4. **An onion address that is gone for good** (REL-CONN-29): pay a request whose onion was closed long ago. **Pass:** the
   payer goes to the request's Nostr inbox at once, without 35 s of retries.
5. **Onion addresses left up** (REL-CONN-31): open and close RECEIVE five times, then put Foxy away and come back. **Pass:**
   no "onion address(es) left up are ended" line on a quiet run; with the network cut while closing RECEIVE, that line on the
   next control link, and `GETINFO onions/detached` (debug) lists only the address on screen.
6. **Nostr payment quorum** (REL-CONN-28): send to an Ecash ID with one of the three relays unreachable. **Pass:** SENT within a
   few seconds (two relays took it), not 25 s; put Foxy away a second later and the receiver still finds it.

### J2. Payment speed (build 4, 2026-11-26), needs a phone

1. **Restore (PERF-APP-11).** RESTORE with words that have used two mints, one with rotated keysets. **Pass:** the
   same balance and the same counters as build 3 gave for the same words, and the log shows up to three
   `restore … from` batches of a keyset in flight at once; the whole restore is quicker than build 3's on the same
   network. At a mint that answers 429, **Pass:** the rest of that keyset is asked one batch at a time.
2. **Receive (PERF-APP-06).** Make an invoice and pay it from another wallet within ten seconds. **Pass:** PAID shows
   within about two seconds of the payer's screen; the log shows the invoice asked about about every second (with the
   Tor round trip) for its first fifteen seconds, and no 429 from Forge. Kill and open Foxy with nothing outstanding:
   **Pass:** the till's and the Ecash ID's catch-up start within a second of the connect, not 4.5 to 15 s later.
3. **Instant pay (NUT-17 socket, PERF-APP-06), on in build 4, both phones, at Forge (sat) or Minibits.** Each run: the
   payer's phone and this one side by side; read the time on the payer's "paid" and this phone's PAID, and this phone's
   log line `watch: invoice paid, seen by socket` (or `by poll`) `, N s after the watch began`. Also look for `watch: the
   mint's socket is open` when RECEIVE shows the code.
   a. **Paid at once.** Make an invoice and pay it within ten seconds. **Pass:** PAID within about a second of the
      payer's "paid", the line says `socket`; no request but Tor's in a capture.
   b. **Left open two minutes, then paid.** **Pass:** PAID within about a second of the payer's "paid", `socket` (by a
      poll it would be up to 5 s). If it says `poll` and took longer than 5 s, that is a fail.
   c. **Wi-Fi off and on while waiting** (20 s off, invoice on screen), then pay. **Pass:** the log shows `the mint's
      socket ended; polling goes on at its own pace`, polls go on every one or two seconds (not every eight or thirty),
      a new `socket is open` within about twenty seconds of the network's return, and PAID within a second (`socket`)
      or within one poll (`poll`).
   d. **Foxy put away 40 s and brought back while waiting**, then pay. **Pass:** the socket ends when put away (the
      first line after the return says it ended), polls resume at once on the return, a new `socket is open` follows,
      and PAID as in c.
   In every run, **Pass also:** once PAID shows, or RECEIVE is closed, no `socket is open` line comes after it, and with
   instant pay off (a build with the switch commit reverted) the same runs show `by poll` and the times build 3 gave.
4. **Scanner (PERF-APP-09).** iPhone: open SCAN and the live pane twenty times. **Pass:** no stutter as the camera
   comes up; an animated token of 10 and 30 parts reads with the percentage climbing smoothly. Then compare the 4K and
   1080p presets at a hand's width on a Pro's lens before any change of preset (the preset is still 4K). Android:
   the same animated tokens. **Pass:** the 10-part one reads in under 3 s; a code at the edge of the frame and a
   white-on-black one still read (every fourth frame is read whole).
5. **Ecash ID inbox (PERF-APP-05).** With a week of IDs, open MY FOXY IDS on both phones. **Pass:** no freeze while
   the inbox opens; a payment to an ID arrives once, also when two relays send it.
6. **A scanned Cashu request, PAY to PAID (S1, S4, S7).** The 14 Pro shows a request in sats at a mint the 17 Pro
   holds enough at; the 17 Pro scans it. Read the time from PAY to PAID on the 17 Pro's log (`pay steps: made in …
   ms in all`). Five times on build 4 before this change, five times after; then once more after waiting 30 s on the
   pay screen before PAY. **Pass:** the median after is well under the median before (about 9 s before, about 3 s
   expected); the log shows `opening the way to their phone now (the pay screen opened)` as the screen comes up, `the
   way to their phone is open, … ms after it began`, then at PAY either `the payment goes on the way opened ahead` or,
   after the 30 s wait, `no longer good; a new stream on its circuit`; the payment arrives every time. Back out of one
   pay screen without paying: **Pass:** `let go, nothing sent (the pay screen was left)`, and the 14 Pro shows no
   payment. With two balances at two mints, pay from the same mint on PAY FROM: **Pass:** no `mint/quote` or `melt
   quote` at the other mint after PAY (`no longer asked: PAY went from another balance`). Then the receiver in airplane
   mode with its Nostr inbox named: **Pass:** the payment still goes to the Nostr inbox, as before.
7. **A request as one still code (S3).** Measured first: Foxy's usual request (its onion and its Nostr profile with three
   relays) is too long for one code even as creqB (622 characters, 89 modules at M), so it is still animated; the still
   code comes up when the request names its onion alone (a receive while no relay answers, about 406 characters, 73
   modules). To make one on purpose, turn on airplane mode, wait for Tor to come back over Wi-Fi with the relays still
   down, then RECEIVE, CASHU, 1,000 sats; the log says `qr: the request as one still code: creqB at level M, … modules`
   and `shows … from request as creqB`, and the TAP disc is a little smaller. The 17 Pro shows it, the 14 Pro scans it
   from PAY in SCAN, at arm's length and close; then the other way round. **Pass:** the pay screen opens each time; time
   from pointing the camera to the pay screen, against the same request animated (`REQ_QR_STILL = false` build, or the
   usual request): the still code should be about 1.6 s, the animated one about 3 s. Then a request with a long note
   or two mints: **Pass:** it animates as before (`too long, so it is animated`). Pay one of each to the end. COPY and
   SHARE on the still one paste as `creqA…`. If a still code scans badly, set `REQ_QR_STILL = false`
   (build/app/07-history-tokens-mints.js): everything is drawn as before.

### J3. Launch and screen speed (build 4, 2026-11-26) — needs a phone

The page is served from the app's own Web folder (no copy at launch), its hash, the Tor seed and WebKit's folder are
done off the main thread, and the log and the beta batch no longer run ahead of the app-switcher cover. Each launch
writes `[foxy] launch: <step> +<ms> ms` lines from the process's start (and Instruments points of interest,
subsystem `foxy.launch`).

1. Swipe Foxy away and open it, five times, on the XS and on a recent phone. **Pass:** the LOGS screen has
   `launch: viewDidLoad took` under 25 ms, `page hash took` and `rules and hash ready` lines, and `page covered`
   earlier than on Build 3 (note both).
2. A first install (delete Foxy first). **Pass:** the launch screen does not stick while the Tor seed is laid down
   (`tor: directory seed laid down` comes after `viewDidLoad took`), and Tor connects as before.
3. The drawer's page number. **Pass:** its twelve characters are what `python3 tools/page-hash.py` prints at the
   commit, as before.
4. With a payment's QR on screen, swipe up to the app switcher. **Pass:** the switcher's picture is the cover, never
   the code (on a beta build with reports switched on too).
5. Pay and receive with a long history (a few hundred rows). **Pass:** typing an amount on the keypad keeps up; HISTORY
   opens as before; ADDS UP says the same as on Build 3.
6. Android: open Foxy cold. **Pass:** Android's splash goes straight onto the sleeping fox, with no black frame
   between; the LOGS screen has no line with a recovery phrase in it, and the first lines of the launch are there.

### J4. No system Paste in the page (build 30, 2026-12-03; needs phone)

Tested in the simulator (NativePasteTests, tests/paste-prompt.js). Not tested there: a real finger, a real iPad keyboard.
Copy some text in Notes first.

1. In SEND > TYPE, CONTACTS' search, ADD A MINT's address box, ASK FOXY and a payment's note, long-press inside the box.
   **Pass:** the menu shows no Paste (Select, Select All or nothing are fine); a three-finger pinch-out pastes nothing.
2. On an iPad with a hardware keyboard, in the same boxes, press Command-V and Option-Shift-Command-V. **Pass:** nothing
   is typed into the box.
3. Drag the text from Notes (iPad split view) onto any of those boxes. **Pass:** the drop is refused, nothing lands.
4. Tap PASTE beside SEND > TYPE's box (empty), CONTACTS' search (empty) and ADD A MINT's address. **Pass:** iOS asks
   Allow Paste; on Allow the text is in the box (ADD A MINT: ADD goes orange for a mint's address); on Don't Allow,
   "Nothing on the clipboard.". With a recovery phrase copied: "Nothing on the clipboard." and nothing in the box.
5. NAME CARD's box (the phone's own field). **Pass:** its long-press Paste still works.

## Getting a log off somebody else's phone

`tools/pull-device-log.sh` needs a Debug build and a cable. A person running a
shipped build has neither, and `DebugLog` is not compiled into one — so what
they can hand over is the **LOGS** screen: MENU → SETTINGS → LOGS → **SHARE**,
which puts the session into Files, Mail or AirDrop as one piece of text; its
CONNECTION pill narrows it to the connection diary (each mint request's time,
circuit and outcome, the asks on another circuit, network changes and Tor),
which is what a mint's operator asks for, and SHARE then sends only that.

It is not the same record and it is worth knowing how it differs:

- **Memory only.** Nothing is written to a file and nothing leaves the phone
  until they tap SHARE. Foxy sends none of it anywhere on its own.
- **10,000 lines**, plus a 3,000-line connection diary that survives one
  relaunch — because a force-quit is what a person does after a problem, and
  the run that gets killed is the interesting one.
- **Redacted on the way in**: tokens, invoices, payment requests, onion
  addresses, nostr keys and long hex are replaced by their length. **Mint hosts
  and amounts stay**, because they are what makes a report answerable, and the
  screen says so above the button before anything is copied.
- The first line is the build: `Foxy 1.0 (1) on iOS <version>`. A report
  without it is a guess.

## Part 2 — Status

Which sections have been run on a device, and which have not. "Simulator only"
means the logic was proved there and the device behaviour was not. "Not run"
means no run is recorded against the checklist, whether or not the feature has
been used on a phone. Update the table when a section is run.

| Status | Sections |
|---|---|
| Run on a device, passed | §1, §5a, §5f, §5g, §5h, §5i, §14a, §14b, §21a (all traffic is Tor; the control run with CONTINUE UNPROTECTED is not done), §22b |
| Run on a device, in part | §4 (each transport connects; a payment through each is not run), §5b (long returns reconnect, including the recovery from a reclaimed control listener; the 30 minute return on cellular with the phone locked is not recorded), §14c (a pasted phrase stayed on the clipboard; fixed in code, not re-run), §17 (the card and the token work and three faults it found are fixed; run it again) |
| Simulator only | §8, §10, §11, §12 (the keychain test, not 12b to 12d), §16, §19 (steps 1, 3 and 4), §20 (steps 1 and 4), §21b (the mechanism; the 4-to-5-second claim is not tested), §21c, §21e (steps 1 and 2), §21f (step 1), §21g (steps 1 and 2) |
| Not run | §2, §3, §5d, §5e, §5j, §6, §7, §9, §12b, §12c, §12d, §13a to §13k, §14d, §14e, §15, §18, §21d, §21h, §22a, §22c, §22d, §22e, §22f, §22g, §22h, §22i, §22j, §22k, §22r, §23e |

## The confirmations and PAY FROM as drawn (2026-11-06)

1. **A transfer (1k).** TRANSFER between two mints. **Pass:** MOVING, FEE and
   RECEIVING stacked, RECEIVING large in the accent; MORE DETAILS closed until
   tapped, then FROM, TO and the three fees (LIGHTNING FEE says UP TO); CANCEL,
   then TRANSFER and what leaves. From dollars to a mint with none, the note
   says the money becomes bitcoin.
2. **A Lightning invoice (1l).** **Pass:** RECEIVER GETS, FEE, PAYING, RECEIVER
   (the invoice shortened); at a mint that charges for its pieces, PAYING and
   PAY are what leaves, never less. PAYING FROM's pill at the foot: no chevron
   with one balance; at a mint with two it opens DOLLARS/BITCOIN; with money at
   two mints it opens PAY FROM, and NEXT comes back with the pill naming it.
3. **A request (1m).** A Foxy over Tor, a tap, a website, an Ecash ID. **Pass:**
   the button reads PAY and what leaves on every one; a website's host is
   under RECEIVER; an Ecash ID's name is; the ✕ on a tap's screen leaves the
   other phone saying the payer cancelled.
4. **PAY FROM (1p).** **Pass:** a tile per balance with its name, its balance
   line, a tick on the one chosen, its fee line with the ₿ or $ badge,
   CALCULATING… while asked; NOT ENOUGH on one that cannot pay; dark and light
   mode both read.
