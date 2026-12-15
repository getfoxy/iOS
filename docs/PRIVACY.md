# Foxy Wallet privacy policy

Effective date: 2026-12-13

This policy covers Foxy Wallet for iPhone, published by Island Bitcoin LLC. Questions go to apple@islandbitcoin.com.

## Summary

Foxy is a bitcoin wallet for Lightning and Cashu ecash whose seed stays on
your iPhone. The app talks directly to the services you pay and get paid
through. Foxy works without an account. The app contains no advertising or
crash-reporting code, and no analytics apart from the diagnostics below.

Island Bitcoin runs no server the app needs to make a payment. Every install of
Foxy can send Island Bitcoin diagnostics: how long the app's own steps take and whether they worked, in words and
rounded numbers from a fixed list, over Tor only, with no amounts, addresses,
keys or names. They are on after a one-time notice on the first screen, and one
tap turns them off. You can see them first. See "Diagnostics" below. Beyond that, Foxy sends Island Bitcoin something only if you ask Foxy's
help chat a question (ASK FOXY, below) or send a problem report (REPORT A
PROBLEM, below; the app then asks whether we replied to it), or if you turn on
SOMETHING NEW (below), which is off unless you allow it.

## What leaves your iPhone, and where it goes

Foxy connects to these services to do what you ask of it. Each request goes
over Tor, which Foxy runs inside the app, so the service sees a Tor exit or an
onion connection and your IP address stays hidden from it. Requests carry a generic browser
User-Agent and no cookies.

- **Cashu mints.** The mints your wallet uses: the default mint
  (forge.flashapp.me), the other mints Foxy lists (mint.minibits.cash and
  mint.macadamia.cash), any mint you add, and the mint behind ecash someone
  sends you. The first time Foxy contacts a host outside its built-in list,
  iOS shows an alert with the host's name, and Foxy contacts it only if you
  tap Allow. A mint receives the ecash requests your wallet makes, the
  Lightning invoices you ask it to pay, the invoices and bitcoin addresses it
  creates for you to be paid, and the amounts involved. After Foxy connects
  to a mint, and at most once an hour for that mint, it asks the mint whether
  the pieces of card loads this iPhone still keeps the text of have been spent
  (a NUT-07 state check, on a Tor circuit used for nothing else, at most 400
  pieces a request). This is not the check of sent tokens that was taken out
  because it showed a mint who paid whom: a card load is paid by this iPhone
  to a card of its own, and the mint saw these same pieces made by this
  iPhone. A load whose every piece the mint calls spent keeps only a copy for
  showing, which is trimmed with the other copies.
- **Lightning address and LNURL servers.** When you pay a Lightning address or
  an LNURL, Foxy asks that server for an invoice (after the same alert, the
  first time). The server receives the amount you are paying and any note you
  write.
- **Price and chart sources.** A mempool.space onion service, Kraken,
  Bitstamp, blockchain.info, Gemini and Coinbase, for the bitcoin price in
  dollars, and Kraken for the chart. These are public price requests, the same
  for everyone who asks. Whatever your mint, Foxy also asks Flash
  (api.flashapp.me) for its public price over Tor, at most once a minute while
  Foxy is open, so every Foxy shows the same price, and checks it with
  mempool.space's onion and Kraken. The request carries no login and nothing
  about you, not even your mint.
- **Block explorers.** The mempool.space and Blockstream onion services, then
  mempool.space and blockstream.info, for the newest Bitcoin block header.
  Foxy uses it as the clock for the Foxy Card. It asks when Tor connects,
  when the app comes back to the front, and when a card is tapped.
- **Nostr relays and onion addresses.** When you pay or are paid through a
  payment request, the payment travels to the other person through a Tor onion
  address or through Nostr relays. While Foxy shows a payment request, it runs
  a temporary onion address of its own on your iPhone and listens on three
  Nostr relays (relay.damus.io, relay.primal.net and
  relay.minibits.cash) under a key made for that one request. For a Cashu code
  that was actually shown, Foxy keeps that request's Nostr inbox key in the
  iPhone Keychain for up to 24 hours (and erases it as soon as the payment
  lands, after 24 hours, on Replace Seed, or on DELETE ALL DATA) so it can check
  relays for late payments when you open Foxy again. When Foxy checks relays
  for several open Cashu codes together on return, a relay can tell that keys
  asked for together belong to one phone. When you pay a
  request, Foxy delivers to the onion address, the relays or the web address the
  request names.
  Over Nostr the payment is encrypted to the receiver (NIP-44 inside NIP-59
  gift wraps), so a relay sees an encrypted message. Over an onion address it
  travels inside Tor from end to end. A payment to your Ecash ID is left at
  keys that change every day, and Foxy asks one relay, picked at random, for
  only that day's keys, so a relay that does not know your ID cannot tie one
  day you opened Foxy to another by what was asked (anyone who has your ID can
  work the keys out). MY ECASH ID shows the same ID until a payment
  comes to it, then a new one, so two people you show it to before then get the
  same ID; Foxy asks for all of your IDs
  together, so a relay that knows two of them can tell they are one person's.
  The names you give your IDs, when each was made and what each received stay
  on your iPhone (MY IDS); only the names go out, in the encrypted copy to your
  own recovery key that lets a restore bring them back. MY IDS opens only after
  your Face ID or PIN, where one is set.
- **Foxy's help chat (getfoxy.io).** When you ask a question in ASK FOXY (the ?
  on the home screen, or the last row of the menu), Foxy sends that question to
  getfoxy.io over Tor (or over the open connection if you chose CONTINUE
  UNPROTECTED, below), with the app's language and, when you tapped one of the
  questions it lists, which one. Nothing else goes: no balance, no history, no
  contact, no ID and no earlier question. An email address in it is sent as [email]. A question
  that looks like recovery words, a key, an LNURL, an invoice or ecash is not sent
  at all. Each question goes on a Tor circuit of its own. Nothing is sent while you
  have chosen to work offline. The chat is answered by an AI model, as on the
  website; what Island Bitcoin keeps of a question is described on
  getfoxy.io/privacy. The conversation stays in the app's memory and is gone when
  Foxy is closed.
- **The Tor network.** Tor relays and directory authorities, and when a direct
  connection to Tor fails, Tor's built-in obfs4 bridges or Snowflake. These
  carry everything above. Snowflake reaches Tor through a content delivery
  network (CDN77), public STUN servers and a volunteer proxy. Those contacts go
  directly from your iPhone, so they see your IP address and that you are
  starting Snowflake, as with any Snowflake user. Mints, amounts and payments
  travel only inside Tor.

Foxy can also send diagnostics to Island Bitcoin, over Tor only. See
"Diagnostics" below.

Three exceptions leave Foxy's Tor:

- If Tor cannot connect, Foxy offers CONTINUE UNPROTECTED. It takes effect
  only after you confirm it in an iOS alert, and it lasts until Tor connects or
  the app is closed. During that time a row across the app reads IP ADDRESS
  EXPOSED, and mints, price sources, Lightning address servers, the block
  explorers' ordinary addresses and ASK FOXY's questions to getfoxy.io are
  reached over HTTPS from your own IP address. Onion addresses and Nostr relays are reached over Tor only.
- If you run Orbot, Foxy asks Orbot for its bypass, and Foxy's Tor reaches its
  relays through Orbot's local port. Everything Foxy sends still goes only
  through Foxy's own Tor. Orbot hands Foxy an access key through the
  clipboard; Foxy reads it once you have asked Orbot for it, clears the
  clipboard and stores the key in the keychain.
- The links that open a company's site (Cash App, Strike, River and Flash) or
  Foxy's own page about the card (getfoxy.io) open in your iPhone's browser,
  outside Foxy. Those sites' own privacy policies apply there.

## What stays on your iPhone

- **Your seed.** Foxy creates your twelve recovery words on the iPhone and
  stores them in the iOS keychain as an item marked this-device-only
  (`kSecAttrAccessibleWhenUnlockedThisDeviceOnly`). It is unreadable while the
  iPhone is locked, it stays out of iCloud Keychain, and it cannot be
  restored onto a different iPhone. A backup restored to the same iPhone can
  bring it back. When you turn on FACE ID LOCK, the seed moves to a
  keychain item that also needs Face ID, Touch ID or the device passcode for
  every read.
- **Your wallet.** Your ecash, history, contacts, notes and settings are kept
  in Foxy's own storage on the iPhone, excluded from iCloud and computer
  backups and unreadable while the iPhone is locked. Foxy's other files (Tor's
  state, the wallet's counters, the diagnostic record below and the
  waiting diagnostics) are excluded from backups too. One small file that marks the installation is included in
  backups on purpose, so that a backup restored to the same iPhone keeps its
  seed. Your recovery words are the way to restore the wallet on another
  iPhone. Each history entry keeps a short fingerprint of the ecash pieces
  paid (never the pieces). The same fingerprint is on the payer's and the
  receiver's phones, so the two can be matched by anyone holding both phones,
  or by a mint that recorded the pieces.
- **Hosts you allowed.** The mints and payment domains you allowed in the iOS
  alert are kept in the keychain, this device only.
- **Camera.** Foxy uses the camera to scan QR codes. Frames are decoded on the
  iPhone and discarded right after.
- **Bluetooth.** Tap to pay passes a payment between two phones held close
  together over Bluetooth Low Energy, encrypted between the two phones. It
  works between iPhones and Android phones running Foxy. A receiving phone
  advertises a random identifier made for that one payment while its invoice
  screen is open, or only after you tap TAP when BLUETOOTH TAP is off in
  settings. A paying phone only listens, from home and SEND. With BLUETOOTH TAP
  off it does not listen at all, and nothing goes on the air unless you tap TAP.
- **NFC.** Foxy talks to a Foxy Card over NFC while you hold the card to
  the iPhone, and iOS lets it talk only to the Foxy card applet. A Foxy Card's
  web address (getfoxy.io/card) opens Foxy; to allow that, iOS checks
  getfoxy.io's association file through Apple's servers.
- **The Foxy Card.** A Foxy Card answers any NFC reader held to it.
  Without a PIN, a reader can see how much the card holds and the card's
  public key. That key is the same every time, so two readers could tell it is
  the same card. Spending needs the card itself, and its PIN where one is
  required. The card's own log opens only to its owner's phone. The web
  address in a card's tag is the same on every card.
- **Face ID, Touch ID and the PIN.** FACE ID LOCK uses iOS's own Face ID,
  Touch ID or passcode prompt, and Foxy receives only whether it succeeded. A
  Foxy PIN, if you set one, is stored as a salted hash.
- **Notifications.** SOMETHING NEW's notification is described below. "Payment
  sent" and "Payment received" notifications are created on the iPhone itself and carry no amount. Foxy asks for permission
  the first time one is due. With an Ecash ID in use, Foxy also sets a reminder
  after 15 days away: if notifications are already allowed it is simply on,
  otherwise Foxy asks once ("Foxy can remind you after 15 days away, so a
  payment waiting for you is not missed."). The one notification,
  "You have not opened Foxy in 15 days. A payment may be waiting for you.",
  is set for 15 days after you last had Foxy
  open and set again each time you open or leave it. It is made on the phone and
  sent by nobody. iOS's own Settings can hide every notification of
  Foxy's, but to stop SOMETHING NEW and have its token deleted, use its switch
  in Foxy.
- **Clipboard.** When you copy a sensitive value, such as an ecash token, Foxy
  marks it local to this device so it stays off Universal Clipboard, and iOS
  removes it 120 seconds later. Foxy reads the clipboard only when you tap
  PASTE, and iOS asks you to allow it each time. The long-press Paste and
  Command-V do nothing in Foxy's screens, and nothing can be dropped into them.
- **Screen.** The recovery words are blurred while the screen is recorded or
  mirrored. iOS lets Foxy know when a screenshot is taken, so the app can tell
  you what the picture holds.
- **Diagnostic log.** Foxy keeps a log of what it is doing, in memory, with
  ecash tokens, invoices, payment requests, Lightning addresses, onion addresses, Nostr keys and
  long hexadecimal values replaced by a placeholder. Mint addresses and
  amounts stay in it. A shorter record (the connection, taps, payment
  timings and screens) is saved on the iPhone for the next launch, so a stuck
  start can be explained, and deleted when it is read. Amounts and mint addresses
  are blanked in its tap and payment lines. A TestFlight build's record also has
  card and request lines, and a card line can hold an amount or a mint's name.
  You can read the log in MENU, SETTINGS, TECHNICAL LOGS, where CONNECTION
  shows only how each request to a mint went (its timing, circuit and result,
  never what it said) and the network's changes. It leaves the
  iPhone only if you tap COPY ALL or SHARE and send it somewhere yourself.
  Diagnostics are kept apart from this log. See "Diagnostics" below.

Deleting Foxy deletes its storage from the iPhone. Keychain items survive an
app deletion on iOS, so on the first launch after a reinstall Foxy deletes the
old seed, the allowed hosts and the Orbot key. Write down your recovery words
first if you want to keep the wallet.

## Ecash and mints

Cashu ecash is a bearer claim on the mint that issued it. The mint holds the
bitcoin behind your ecash, and it can see the operations your wallet sends it,
though Cashu's blind signatures keep it from linking the ecash it issues to
the ecash it later redeems. Choose mints you trust with the amounts you hold.
Each mint has its own terms. docs/MINT-PRIVACY.md describes what a mint can
learn from each operation.

## Permissions

| Permission | Why |
|---|---|
| Camera | Scanning QR codes, asked the first time you scan |
| Bluetooth | Tap to pay. Foxy asks first, the first time you tap RECEIVE or SEND, or anything else that uses tap to pay; iOS asks after you tap APPROVE. If you tapped REJECT, Bluetooth stays off until you tap TAP yourself or turn BLUETOOTH TAP on in Settings, and iOS asks then; if iOS already shows Bluetooth allowed for Foxy, that counts as your yes. Nothing starts Bluetooth before Foxy has asked |
| Face ID | FACE ID LOCK and the seed's protection, asked the first time Foxy uses Face ID |
| Notifications | SOMETHING NEW, asked once on the first home screen, and again only when you turn it on (below); "Payment sent" and "Payment received", asked the first time one is due; and a reminder after 15 days away with an Ecash ID in use, on when notifications are already allowed, otherwise asked once; those are made on the phone and sent by nobody |
| NFC tag reading | The Foxy Card, limited to the Foxy card applet |

These are all the permissions Foxy asks for. Foxy does not use location,
contacts, photos, the microphone or tracking, and it reads no advertising or
device identifier. Diagnostics name the phone's model (such as
iPhone17,1), which every phone of that model shares.

## The getfoxy.io website

getfoxy.io is a separate website run by Island Bitcoin. The app sends it
nothing but the questions you ask its help chat (above). The Terms and Privacy pages that the first screen asks you to agree
to are kept inside the app, as they were when that build was made; the latest are at
getfoxy.io/terms and getfoxy.io/privacy. MENU, SETTINGS shows them again. Reading them reaches
no network and opens no browser. A Foxy Card held to a phone without Foxy opens getfoxy.io/card
in the browser, which goes on to TestFlight on an iPhone, Google Play on Android, or
the website's download section. Like any website, its server receives your IP address and
browser type with the request. It keeps no visitor log and uses no analytics.
Its pages load their fonts from Google Fonts, and the home page loads some code
from unpkg.com, so your browser also contacts those two. Mail sent to an address at getfoxy.io is forwarded to Island Bitcoin.

## Apple and TestFlight

Foxy is distributed through Apple. If you install it through TestFlight or the
App Store and allow sharing with app developers in iOS settings, Apple may
share crash reports and usage statistics with Island Bitcoin, and feedback
you send through TestFlight reaches Island Bitcoin with the details you
include. Apple's privacy policy applies to that. Foxy also has its own
diagnostics, described below.

## Problem reports (REPORT A PROBLEM, from Build 33)

REPORT A PROBLEM (in MENU, HELP, in ASK FOXY, on a payment's detail, and at the end of FIND LOST MONEY)
sends Island Bitcoin a report, on any build, only when you press SEND. Before
SEND, SEE WHAT IS SENT shows every character that will go, and SEND sends
exactly that. It goes over Tor only, to the diagnostics' collector (path
/p), so it carries no IP address.

A first report holds: the build number, iOS's major version, the phone's model
identifier, the app's language and the build of its web page; the few words you
wrote and what you said it is about; if it was made from a payment, that
payment's direction, amount, fee, mint, state and times, and its public
references (the pieces' Y values, keysets, payment hash, quote id once
settled); and if it came from FIND LOST MONEY, the steps and answers you chose
and references to what you pasted (never the token or invoice itself). It does
not hold the app's money journal.

Island Bitcoin can ask for more on a case, from fixed lists only, such as the
money journal for a set time, the details of a payment, or facts such as the
screen size, free memory, battery, heat, network, how many contacts there are
(never who) and settings. The app shows what is
asked and the exact text that would go. APPROVE sends exactly that text.
DENY sends only a no.

Neither is built to hold your recovery words, any key, ecash that can be spent,
a token, an invoice, a quote id not yet claimed, your balance, contacts, or
notes you wrote on a payment. Sixty-four hex characters you typed or pasted that
are not one of this phone's own transactions or payment hashes are taken out
(they could be a private key), even broken into groups or over lines; and text
that looks like recovery words is left out (ten list words in any sixteen,
spaced, numbered or run together). The check can miss; SEE WHAT IS SENT shows
every word before SEND. The exact lists are in docs/PROBLEM-REPORTS.md and
docs/HELP-CHAT.md.

The collector keeps each report with its case code (the FX- code the app shows
you after sending) and the day it arrived, for at most 90 days. Each is locked as it arrives, to a key
only Island Bitcoin holds off the server, and is opened only on its own computer.
After a report is deleted, Island Bitcoin still keeps its case code, its dates and
build, and what it wrote back. A locked backup can hold a deleted report longer.

Island Bitcoin can reply to a report. Each report has a secret of its own,
made on your phone when the report is made and kept there beside its case code
(never in a backup, never shown, never in a report); the report carries only a
hash of it, so nothing in it names your phone. After you sent a report, Foxy
asks the same collector over Tor, with one report's secret, whether there is a
reply: once per opening, a random 1 to 10 minutes after you open it and only
if it is still open then, at most once an hour, only while no payment is
running, never within two minutes of a diagnostics batch, and for at most 90 days.
That asking is about one report at a time, picked at random, so the asking does not
show that two reports came from one phone. It also asks during a SOMETHING NEW
check. While ASK FOXY is open on a case waiting for us, it asks about that case
every 10 to 30 seconds, for up to 20 minutes. The answer is the same size whether there is one
or not, and the collector keeps no record of the asking. The server keeps a
reply as long as its report. The app shows it on the home screen (FOXY REPLIED)
and in ASK FOXY, as FOXY TEAM only when the phone has checked the team's
signature, with a line under it: Foxy never asks for your words, keys or money.
Your phone keeps the conversation, with the words you wrote, for up to a year
after the case is closed.

## SOMETHING NEW (notifications, from Build 34)

Off unless you allow notifications when Foxy asks, once, or turn it on in MENU,
SETTINGS. While it is on, Foxy wakes about every 6 hours. Over Tor it asks your
mints about what is still outstanding there, asks one Nostr relay for what your
Ecash IDs are waiting for, and looks for a reply to a problem report. It can
collect a Lightning invoice of yours that was paid. If something arrived, it
shows "You have something new in Foxy", with no amount and no name.

To wake the iPhone, a server Island Bitcoin runs sends an empty message through
Apple, at 00, 06, 12 and 18 UTC, each phone at its own moment in the 15 minutes
after. For that, Foxy sends the server the notification token Apple gives it,
over Tor only. The server keeps the token, whether it is a test or a store
token, and the day it was registered, and nothing else: no IP address (it has
none), no time, and nothing about what Foxy finds. (If diagnostics are on, they
say whether a check found something, and how many in bands, with nothing that
says whose phone it was.) Apple knows which iPhone the
token belongs to, and sees that the message was sent. Turning SOMETHING NEW off,
or deleting the wallet, makes Foxy ask the server to delete the token; if that
cannot be sent at once it is sent when Tor is next up. If you delete the app, the
server drops the token once Apple says it is no longer used.

The server, a mint and a Nostr relay working together could compare the time a
phone was woken with the questions that followed, and so connect a token to
them. docs/NOTIFICATIONS.md says how it works in full.

## Diagnostics

Diagnostics were called beta reports before Build 34. Since then (the decision
of 2026-12-12) every install sends them in the same way, TestFlight, Xcode and
the App Store alike: on after the same one-time notice, one tap off (MENU,
SETTINGS, SHARE DIAGNOSTICS), with DIAGNOSTICS showing what is waiting. Where
the text below says beta reports or a beta build, it means diagnostics and any
install.

Beta builds from build 28 on send beta reports to Island Bitcoin's collector.
An earlier beta build has no address set and sends nothing.

What a beta build sends.

- Each of a fixed list of the app's steps (starting the app, starting Tor, each
  request to a mint, setting up, reading, loading and paying from a Foxy Card,
  and handing over a tap payment), with how long it took, rounded to two
  figures, and how it ended (ok, refused, failed or cut short).
- With each step: the hour it happened in (UTC), the kind of network (such as
  Wi-Fi or cellular), a result code from a fixed list, the mint as one of the
  three mints Foxy lists or "other", a Foxy Card's software family, and counts
  in bands (such as 1-4 pieces).
- With each batch: Foxy's build number, iOS's major version, the phone's model
  (such as iPhone17,1), a random number for the batch, and a random tag that is
  new every week. The tag is not made from anything on the phone.
- From build 33, also: which screens you used, by the app's own name for each
  screen (never what it showed), how long each was open and whether you went
  back from it; how long a payment taken with no connection took to clear; how
  long a restore took and whether every mint answered; how a FIND LOST MONEY
  case ended and whether a REPORT A PROBLEM went; how many wrong PINs came
  before the app opened or locked (the count, never a digit). With each step:
  the phone's heat (as iOS reports it), on cellular the network generation
  (2G to 5G, never the carrier), whether low data mode is on, and the seconds
  since you opened Foxy, which put a visit's steps in order. A step that
  carries those seconds gives the hour the visit began, not its own, so the
  clock time of a step is never known finer than the hour.
- No tester code, no pairing code and no exact minute: Foxy no longer has
  them (since Build 34), and deletes any an earlier build kept.
- When the words of the first-launch notice change to say more is sent, a
  tester sees the new words once, and nothing new is kept or sent until they
  press PROCEED.

Every field and value is on a fixed list or is a rounded number. A step with
anything else is dropped. There is no free text: no amount, balance, mint
address, key, token, invoice, card number, contact, name, address, words or
error message.

How it travels. Each step waits a random 1 to 6 hours after the hour it
happened in. A batch goes at most once in five minutes and twice in a clock
hour, through Foxy's own Tor only, on
a circuit of its own, to an onion address Island Bitcoin runs. It never goes
over an open connection, even after CONTINUE UNPROTECTED. The request carries
no cookies, no user agent and nothing that names the phone, and its body is
padded to one of three fixed sizes. An onion service sees no IP address.

Your choice. On every build, the screen the first launch opens on says that
Foxy sends diagnostics: how long things take, what failed and which screens
you used, never your amounts, balance, addresses, contacts or words, over Tor
with nothing that identifies you, and how to turn it off. Nothing is kept or sent before
you have tapped PROCEED on that screen. An install that was set up before this
screen said so shows it once more. MENU, SETTINGS,
SHARE DIAGNOSTICS turns them on and off, from the first launch on. Off deletes everything waiting, and the
week's tag, at once. DIAGNOSTICS shows what is waiting, word for word, with
DELETE. Waiting reports sit in their own file on the iPhone, excluded from
backups, at most 2,000 steps, oldest deleted first.

What Island Bitcoin keeps. The collector is run by Island Bitcoin LLC.

- It keeps no IP address (it has none), no request header and no arrival time
  finer than the week.
- For the first 90 days it keeps each batch's random number, its weekly tag,
  the build, iOS's major version and the phone's model (such as iPhone17,1),
  and each step as sent except that its hour is cut to the day.
- The weekly tag shows which reports in one week came from the same phone.
  Nothing the collector keeps links one week's tag to the next. In a very small
  beta, the build, the iOS version and the days of use could still hint that
  two weeks came from the same phone. The file's own modified time shows when
  the last report arrived.
- The collector deletes raw reports once their week began 90 days ago, and holds
  none past 91 days. Its own nightly backup holds summaries only. A locked copy of
  the whole server, made for recovery, can hold raw reports longer.
- After that, only weekly totals per build, step and mint are kept: how many,
  how many failed, the median time and the slowest 5 percent. A total is kept
  only when it holds at least five different weekly tags. Anyone who sends
  reports can make up tags, so "five" means five different weekly tags, not
  five proven phones. The totals are for Island Bitcoin's own use.
- The collector sends nothing back that the app acts on. The app reads only
  whether the batch was taken.

## Children

Foxy is for people 18 and over. It is a wallet for real money, made for
adults.

## Changes

When this policy changes, the new version is published at this address with a
new effective date, and the history of every change is public in this
repository.

## Contact

Island Bitcoin LLC
apple@islandbitcoin.com
https://getfoxy.io
