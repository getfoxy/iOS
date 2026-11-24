# Seed changes and the counters: whose counters these are

Review of 2026-11-20, finding (a), found on Android's port and shared by iOS. Android wrote the first form of this
scheme down (getfoxy-android `docs/SEED-ADOPT-ORDER.md`, commit 968c019). The review of iOS's port (2026-11-20,
findings A1, A3, C, F, F1) added the record of the files, the tagged set-aside names, the bring-back and the parked
reach below; its second round (2026-11-20, M1, M2, L1 to L4) the rule for when files changed since the record are taken,
the re-tagging of older builds' set-asides, the bring-back for the same seed, the settle before ERASE and the bounds.
Android's catch-up review 2 (2026-11-20, M2) found a counter crossing in four events that pairs and triples never reach;
since then the record is written ahead of every write of the files, and a claim writes its record before it brings
anything back (below, "The record goes ahead of every write"). This file is exact: Android ports it as written (what it
must change is at the end).

## The hole

`seedAdopt` (and `seedWipe`) writes the new seed, then sets the old seed's counter files aside. A process killed
between the two left the new seed beside the old seed's files: its next ecash was made at the old seed's counter (say
5,000), past where a restore from the new words, which scans from 0 and stops after 1,000 empty counters, looks. That
money would not come back from the words. A wipe killed after the delete left the old seed's lock-key index too, which
`seedCreate` did not set aside (it looked at the counters only).

## Which way is safe, file by file

| file | too high for its seed | too low for its seed |
| --- | --- | --- |
| counters (`foxy-counters.json`) | **money lost**: ecash made past where a restore from the words looks | safe: the mint refuses outputs it already signed ("already signed") until the counter passes them; nothing is lost |
| lock-key index (`foxy-p2pk.json`) | safe: indices wasted | lock keys handed out again: two requests carry one lock (privacy), and offline acceptance's "a fresh key per request" no longer holds |
| reach (`foxy-reach.json`) | more of the seed's secrets handed to the page than a proved walk reached (review X1) | safe: RESTORE reads only as far as the counter again |

Another seed's counters taken for this one are "too high" (the hole above). This seed's counters set aside are "too
low". Every rule below errs to "too low" for the counters wherever it cannot tell, and keeps the lock-key index by
bringing back what was set aside under the same seed.

## The scheme

**The tag.** `StoreSeedTag.tag(seed)` (`Foxy/Keychain/StoreSeedTag.swift`): the first 8 bytes of SHA-256 over the
33-byte compressed public key the seed derives at P2PK index `0x7FFFFF00` (path `m/129373'/10'/0'/0'/2147483392`),
as 16 lowercase hex characters. It is the native store's seed tag already. It is not a secret and leads to none: a
hash of a public key that is never handed out or locked to. Android calls the same derivation `keychain/SeedTag.of`.

**The record.** `Application Support/foxy-counters-seed.json` (Android: `noBackupFilesDir`), beside
`foxy-counters.json`, `foxy-p2pk.json` and `foxy-reach.json`, written as the counters are (a temporary file,
`F_FULLFSYNC`, renamed; protected until first unlock; out of backups), keys sorted, exactly:

```
{"files":{"foxy-counters.json":"<fingerprint>","foxy-p2pk.json":"<fingerprint>"},"seed":"<tag>"}
```

`seed` is the tag of the seed the three files count for. `files` names the counter file and the lock-key index file
as this build last left them, and only those of the two that are there (`"files":{}` when neither is). It is never
deleted.

**The fingerprint** of a file: `<SHA-256 of its bytes, 64 lowercase hex> <its size in bytes> <its modification time,
whole seconds>.<nanoseconds, 9 digits>`, for example
`ac56…ac05 23 1795170086.728478721`. It is compared whole, as a string, on the phone that wrote it, and never parsed.
Every write of these files is a temporary file renamed over the old one, which gives it a new modification time, so
even the same bytes written again read as changed. A rename keeps a file's bytes and time, so a file set aside (renamed)
keeps its fingerprint: that is how a set-aside is recognised as a file the record names. The inode is not part of it: a
copy of the folder keeps the time and not the inode, and the kill tests copy the folder. The time is `lstat`'s
`st_mtimespec` (Android: `Os.lstat(path).st_mtime` seconds and `st_mtim`'s nanoseconds; `Files.getLastModifiedTime` is
not used: on some file systems it is cut to milliseconds), seconds as a decimal number, nanoseconds as 9 digits.

**The record's own time.** The record file's modification time, whole seconds (the same `lstat`), is read for one rule:
an older build's set-aside stamped at or after it (below).

**The record goes ahead of every write** (android-2 M2). Every write of the counter file or the index file is a temporary
file, flushed, then renamed over the file. Between the flush and the rename, this build writes the record with the same
tag, the other file as it is now, and this file by the **temporary file's** fingerprint
(`CounterStore.precedeRecordLocked`): the rename keeps the bytes and the time, so that is the file's fingerprint once it
lands (the backup exclusion set after the rename is an extended attribute and leaves the time alone). The record is
rewritten only when it differs from that; one that matches is left (and keeps its time). Nothing is written ahead when
there is no record or a malformed one (as before, nothing for them to name). A record that cannot be written refuses the
write ("the counters could not be saved"), and the file stays as it was.

So every counter or index file this build leaves is one the record names, with one exception: a kill between the
record and the rename leaves the file before it beside a record **just written**, naming a fingerprint that never
landed and that no set-aside has. Before this rule the record followed the write; a kill between the two left this
build's file under a record of an older time, and where a seed change had set aside the files that record named (this
build's own, or an older build's re-tagged), "changed and moved since" took this build's file for whatever seed was
saved next: android-2 M2's `adopt@7 > oldAdopt > res (cut before the record) > oldAdopt@1`, B counting on from A's
brought-back 5,000.

**Reading the record** (`CounterStore.loadSeedRecord`, `parseSeedRecord`):

| the file | taken as |
| --- | --- |
| not there | `absent`: no build of this scheme has named the files (an older build's, or none) |
| there and cannot be read now (no permission: a phone not unlocked since it started) | refused, "the counters could not be read"; not remembered, so it is read again next time and passes by itself |
| there, read, and `{"seed":"<16 lowercase hex>"}` alone (the first form, commit 1f4d7aed, never shipped) | a tag that vouches for no files |
| there, read, and `{"seed":"<16 lowercase hex>","files":{…}}`, `files` an object whose keys are only `foxy-counters.json` and `foxy-p2pk.json` and whose values are non-empty strings | a record |
| anything else: empty, cut short, not JSON, `seed` not a string of 16 lowercase hex (upper case, 32 hex, a number), `files` not such an object | `malformed`: another seed's files, which seed not known |

**Using the files with a seed.** Every counter action first settles the files for the saved seed, before anything is
derived, read or moved:

- `counterReserve` and `p2pkReserve` with a count, `counterReserveAt`, `restoreSecrets` from the saved seed,
  `p2pkKey` outside a walk's window, and `seedAdopt`'s "same seed" branch read the seed and call `belongTo(tag(seed))`
  (`SeedActions.seedForCounters`).
- `p2pkPubkeys`, and `p2pkKey` inside the window a walk served this session, call `belongTo(tag(seed))` too, but go on
  when it fails (`SeedActions.seedForWalk`): they read neither file, and a walk is the only way a locked token whose row
  is gone is opened. A key asked for at an index a walk served moves `foxy-p2pk.json` past it (`CounterStore.p2pkConfirm`),
  so it is answered after a relaunch and no new request reuses it.
- `counterSnapshot`, a peek (`counterReserve` or `p2pkReserve` with count 0), `counterAdvance` and `countersImport`
  derive nothing and read no seed: they call `belongTo` with the tag known without a prompt
  (`SeedEnvironment.currentTag`, which is `StoreSeedTag.current()`: this process's own knowledge of the seed, or the
  keychain note whose date the keychain vouches for; neither asks the person for anything). Where it is not known,
  they read the seed as a reserve does (`SeedActions.settleCounters`). With no seed saved they answer "no seed".

`belongTo(T)` (`CounterStore.belongTo(tag:)`). Words used below:

- **changed**: the counter file or the index file is there and the record's `files` does not name it with the same
  fingerprint (there and not named, or named otherwise). A file that is gone is not a change. Since the record goes
  ahead of every write, a changed file is an older build's (or a hand-made one), or the file before a write of this
  build cut off between its record and its rename, beside a record just written that names nothing set aside.
- **moved since** (`movedSinceLocked`), for a record with `files`: a seed change began after this build last wrote the
  record. Positive evidence only, either of: (1) a set-aside file of any naming (untagged, tagged, `unknown`) whose
  fingerprint is one the record names: a file is set aside only after a record that names it was written, and a rename
  keeps the fingerprint; (2) an untagged set-aside (an older build's, below) whose stamp is at or after the record
  file's own time in whole seconds: an older build runs only after a downgrade, so its stamp cannot share a second with
  this build's last record. "Moved since" **for one file** looks only at set-asides of that file
  (`foxy-counters.replaced.*` for the counters, `foxy-p2pk.replaced.*` for the index).
- **re-tag** (`retagOlderAsidesLocked`): an untagged set-aside whose fingerprint is the one the record names for that
  file is renamed `<prefix><its stamp>.<record tag>.json` (passed over if that name is taken or the rename fails). It is
  that seed's file, exactly as this build left it; tagged, the bring-back finds it. Done first in `belongTo` (before
  anything else moves) and at the start of every claim, for any record with non-empty `files`; nothing for a record
  with no `files`, `{}` or malformed (no fingerprint to prove a file by).

Then, in order:

| record | condition | the files are | done |
| --- | --- | --- | --- |
| tag T, already settled in this process (`settledTag`) | – | this seed's | the record brought up to the files (rewritten only if it differs) |
| tag T | – | this seed's | re-tag; bring back T (below: its own numbers set aside by a seed change cut off after its write, M2); the record brought up to the files; a reach parked under T put back; settled |
| absent | – | this seed's (an older build's, or none) | claimed for T |
| another tag R, `files` `{}` | changed | made after the record, which named nothing, for the seed saved now (only an older build makes them; R had none) | the reach (and R's parked reach) dropped; claimed for T |
| another tag R, `files` non-empty | changed, and moved since | counted for the seed saved now after a seed change | re-tag; the reach and R's parked reach dropped; each file still as the record names it, or changed but **not itself** moved since, set aside (it was counted before that seed change, for R); the rest claimed for T |
| another tag R, `files` non-empty | changed, not moved since | R's counted on in place by something else: a seed change of this build cut off between its write and its set-aside, then an older build counting on for the new seed, or an older build's own seed change cut off the same way | set aside (M1: the safe side; a counter too high for its seed loses money, too low loses none); claimed for T |
| another tag R, with `files` | not changed | R's, as this build left them | set aside; claimed for T |
| another tag, no `files` (first form) | – | another seed's, not vouched for | set aside (all `unknown`); claimed for T |
| malformed | – | another seed's, which not known | set aside (all `unknown`); claimed for T |
| cannot be read now | – | not known yet | refused ("the counters could not be read"); nothing moved |

"Set aside" is: set aside, else deleted, else refused ("the counters could not be saved"), file by file as the row says.

A reach that can be neither deleted nor emptied refuses a set-aside or a drop ("the counters could not be saved",
review Y3); nothing is derived meanwhile.

**Claiming for T** (`CounterStore.claimLocked`, also `markSeed`): (0) re-tag under the record's tag, while the record
still names its files; (1) write the record `{"files": <the two files as they are now>, "seed": T}`; (2) bring back what
was set aside under T (below), each write with the record ahead of it as every write; (3) put back a reach parked under
T. A failed write refuses ("the counters could not be saved"). The record comes before the bring-back (android-2 M2):
before, the bring-back was written first, and a kill between the two left T's numbers under the last seed's record,
which an older build's seed change cut off after it handed to the seed it saved. Now a kill anywhere in the claim leaves
the record naming T with files it names (or T's own write cut before its rename), and T's next use brings back again.

Where a check of a window was made before the seed was read (restoreSecrets' restore window, p2pkKey's lock-key
window), it is made again after `belongTo`. counterReserveAt's "already issued" and "too far ahead" are made again by
`CounterStore.reserve(_:version:at:count:)` itself.

`belongTo` and the use that follows are two holds of the counter store's lock. No seed change comes between them
because every seed and counter action runs on the one serial `seedQueue` (NativeSeedBridge), seed changes included.

## Set aside, brought back

**Names.** `foxy-counters.replaced.<stamp>.<tag>.json` and `foxy-p2pk.replaced.<stamp>.<tag>.json`, both under one
stamp. The stamp is the wall clock's unix time in whole seconds when the set-aside begins (`Date()`; Android
`System.currentTimeMillis() / 1000`), raised by one until neither name (each with its own tag) is taken. The tag is
chosen **file by file** (`asideTagsLocked`):

- the counter file: the record's tag when the record's `files` names it with its fingerprint now, `unknown` otherwise;
- the index file: the record's tag when named with its fingerprint now; also the record's tag when the record names an
  index and this one changed in place and did not itself move since (it descends from that seed's index, so it holds
  that seed's value or higher: never a key handed out again); `unknown` otherwise;
- no record, a malformed one, or one with no `files`: `unknown` for both.

`unknown` is the literal word, so a name ending `.unknown.json` is told apart from a tag (16 lowercase hex) and from an
older build's name. Names an older build wrote, `foxy-counters.replaced.<stamp>.json` and
`foxy-p2pk.replaced.<stamp>.json` (no tag: Build 26 at 34b338a6 and Build 27 at ca41d6c9, `CounterStore.moveAside`:
counters, then index, under one stamp, after the seed write in an adoption and after the delete in ERASE), are
**untagged**; they are re-tagged when they prove to be the record's seed's, and otherwise stay as they are. Set-aside
files are kept for manual recovery.

**An index that will not move** (L1). Copied aside: its value written to its set-aside name (a temporary file renamed,
as every write), then the file deleted, else written back to `{"next":0}`; the new seed starts fresh, as if it had
moved. A copy that cannot be written (or an index that cannot be read) fails the set-aside, as does a file that can be
neither deleted nor reset; the caller then deletes, else refuses. Before, the index stayed and counted on under the new
seed, and the old seed, back, restarted its lock keys at 0.

**Brought back** (`CounterStore.bringBackLocked`, review A3), whenever the files are claimed for T, and at the first use
of T in a process where the record names T (M2): the largest `next` among `foxy-p2pk.replaced.<digits>.<T>.json`, if
larger than the index here, is written as the index; and for each keyset, the largest counter among
`foxy-counters.replaced.<digits>.<T>.json` (their entries merged per derivation path), if larger than the one here, is
written as the counter (a new entry only while the file holds fewer than 256). Only ever raised. A counter raised skips
secrets and never reuses one; it is that seed's own history. Never another tag's, never `unknown`, never an untagged
name. A set-aside file that cannot be read is passed over; so is a counter or index file here that cannot be read (its
own refusal stands).

**Bounds** (L2). A set-aside value is passed over when it is above one past its last value less 2^20
(`CounterStore.bringBackMargin`): a counter above 2^31 − 2^20 for a `00` keyset or 2^53 − 2^20 for a `01` keyset, an
index above 2^31 − 2^20. A seed's own numbers never get near; a number there is a planted or broken file, and brought
back it stopped every reserve ("outside the keyset's counters") for good. Passed over, the number here stays (never
lowered); a counter too low loses nothing (the mint refuses outputs it signed); what is brought back always leaves the
seed at least 2^20 counters and indices.

So A, then B, then A again hands out none of A's lock keys or counters a second time, whatever the page proved,
whether this build or an older one made the changes, and whichever step was cut off.

## The reach while a seed is replaced (review F)

`seedAdopt` moves the reach out of the way after the person's yes and before the new seed is written
(`CounterStore.parkReach`): renamed to `foxy-reach.parked.<tag>.json`, `<tag>` as for a set-aside. If it cannot be
renamed, it is written there and then deleted, else emptied; if it can go neither way, the adoption is refused ("the
counters could not be saved") with nothing changed. A write that does not happen (declined, or refused by the
keychain) puts it back (`unparkReach`). A kill before the write leaves it parked: the seed's next use puts it back. The
set-aside after the write deletes the parked reach of the tag it sets aside (failure ignored: it is read only if that
seed comes back, and is that seed's own). Before, a reach that could be neither deleted nor emptied failed the
set-aside after the seed was already replaced.

## A seed change

The new tag is written only after the old files are gone, never before the new seed is saved:

- `seedAdopt`, a different seed saved: `belongTo(tag(old))`, which also brings the record up to the files as they are
  (refused with the counters' own answer on failure; nothing written) → the yes → the reach parked → write the new
  seed → set the files aside (else delete, else refuse "the seed was replaced, but its old counters could be neither
  set aside nor deleted") → claim for `tag(new)` (refuse "the seed was replaced, but its counters could not be raised")
  → raise the counters the page proved → raise the reach.
- `seedAdopt` with no seed saved: anything left (counters, index, reach: `holdsAnything`) set aside first (refused
  with the counters' own answer on failure), then as above from the write.
- `seedCreate` (also the end of `seedWipe`): anything left set aside → write the seed → claim for `tag(new)`, tried
  twice. Not refused if both fail: the seed is saved, and "not made" would be untrue; the files are set aside and
  empty, and every counter action settles them first.
- `seedWipe`: settle the files for the saved seed (`belongTo(currentTag)`, M2) → delete the seed → set the files aside
  → `seedCreate`. Only with the tag known without a prompt (`StoreSeedTag.current`): the seed is never read for it, so
  an ERASE asks Face ID or the passcode once (round 3, L-b); not known, the settle is skipped. A settle that fails for
  any reason (a record that cannot be written, a full disk, a file that cannot be read) is logged and the ERASE goes on
  (round 3, L-a): the set-aside then names what the record cannot vouch for `unknown`, which loses no money. Before M2,
  a write whose record had not followed it was set aside as `unknown` and never brought back; it still is when the tag
  is not known or the settle fails.
- `seedMigrate`, when it writes (no seed saved, its window open, the person's yes): anything left (`holdsAnything`) set
  aside first, as `seedCreate` does (L4; refused with the counters' own answer on failure), then the write. It writes no
  tag: the first use claims the files for those words.

The page tells a refusal that begins "the seed was replaced, but" as saved, since the phone holds the new words:
"Those words were saved, but nothing was restored. Restore them again to finish. (…)", and drops what it held for
the old seed, as on success. Adopting the same words again ("same") settles and raises the counters. The old seed's
proofs in the piles are marked as imported (MONEY.md §6, H1), so neither that retry nor any later restore drops them.

## Any kill leaves one seed with its own counters

A kill at any step leaves the files on the disk as the step left them. Seed change by seed change:

| `seedAdopt` A→B cut off after | saved seed | record | next use of the seed finds |
| --- | --- | --- | --- |
| `belongTo(A)` (`seedChecked`) | A | A, up to date | A's own counters, index and reach |
| the reach parked (`reachParked`) | A | A, up to date | A's own; the parked reach put back |
| the seed write (`written`) | B | A, files unchanged | another seed's: set aside under A, fresh |
| reach dropped / counters moved / index moved | B | A, files unchanged or gone | the rest set aside under A, fresh |
| set aside (`setAside`) | B | A, files gone | nothing to set aside; B's own set-aside brought back, else fresh |
| B's record written, then a bring-back write cut before its rename | B | B, naming the write | same tag: B's set-asides brought back again; the record brought up to the files |
| brought back (`broughtBack`) | B | B, naming the brought-back files | same tag: B's own |
| B claimed (`marked`) | B | B | B's own, as brought back |
| counters raised (`raised`) | B | B | B's proved counters (or higher, brought back), no reach |
| reach raised (`reached`) | B | B | B's proved counters and reach |

| `seedWipe` / `seedCreate` cut off after | saved seed | record | next use |
| --- | --- | --- | --- |
| the settle (`settled`) | A | A, up to date | A's own |
| the delete (`deleted`) | none | A, up to date | `seedCreate` (or a restore's `seedAdopt`, or `seedMigrate`) sets everything aside under A first; A's own words restored then take them back (M2) |
| reach dropped / counters moved / index moved | none | A | the rest set aside by `seedCreate` |
| `seedCreate`'s write (`written`) | C | A, files gone | nothing to set aside, fresh |
| `seedCreate`'s claim (`marked`) | C | C | fresh |

A write and its record (any reserve, advance, import or raise):

| cut off between | saved seed | record | next use |
| --- | --- | --- | --- |
| the temporary file and the record | A | A, as the files are | same tag: nothing changed (the temporary file is left, read by nothing) |
| the record and the rename | A | A, naming a file that never landed | same tag: the record brought up to the files; nothing set aside |
| the same, then a seed change of this build | – | – | `seedAdopt`'s `belongTo(A)` and `seedWipe`'s settle bring the record up to date first, so the rows above hold |
| the same, then an older build's seed change cut off after its keychain write | B | A, just written, naming a file that never landed | changed, not moved since (the record names nothing set aside, and an older build's set-aside stamped since it needs the clock set back or the same second): set aside, B fresh; A's counters there go aside as `unknown` (A restored later restarts them lower: the mint refuses what it signed), its index under A |

An older build (Build 26, 27: no seed file, set-aside names with no tag, no reach), after a downgrade, then this build
again:

| what the older build did | saved seed back here | record | this build's next use | the holder sees |
| --- | --- | --- | --- | --- |
| counted on for A | A | A | same tag: A's own, the record brought up to date | nothing |
| adopted B (A's files set aside, untagged), then counted for B | B | A, files changed | moved since (A's set-aside carries A's fingerprints, and its stamp is after the record): A's set-asides re-tagged A; claimed for B | nothing; A, restored later, gets its own numbers back |
| counted on for A, then adopted B, then counted for B | B | A, files changed | moved since (the untagged stamp): claimed for B; A's set-asides stay untagged (they no longer match the record) | nothing now; A restored later restarts its lock keys at 0 (privacy: a key may be handed out again) and its counters at 0 (the mint refuses outputs it signed; skipped) |
| ERASE and new wallet C, then counted for C | C | A, files changed | moved since: claimed for C | nothing |
| adopted B and counted nothing for it | B | A, files gone | not changed: nothing to set aside, B fresh, which it is | nothing |
| adopted B, cut off inside its own seed change (between its write and its set-aside), then counted for B on A's files | B | A, files changed in place | not moved since: **set aside**, B fresh. Before round 2 this was claimed | B's counters restart at 0: the older build's B outputs at A's numbers are refused as signed and skipped; B's lock keys restart at 0, so a key the older build handed out for B may be handed out again (privacy, no loss) |
| adopted B, cut off after moving A's counters and before the index, then counted for B | B | A, counters moved (fingerprint), index changed in place or not | moved since: B's new counter file claimed; the index, which did not itself move, set aside under A (it holds A's value or higher) | B's lock keys restart at 0 (as above) |
| adopted B, B counted, then adopted A again | A | A | same tag: A's set-asides of the files as the record names them re-tagged and brought back | nothing |

Within this build, after this build's own seed change cut off between its write and its set-aside, an older build that
then counts for the new seed counts on the old seed's files in place (the older build's numbers for B start at A's).
That is "changed, not moved since": set aside, never claimed (round 2, R2-1). B then restarts at 0, which loses nothing.
An older build that counts on **for the same seed** never reaches this rule: the record's tag matches, and the files
are refreshed into the record.

`FoxyTests/SeedOrderSweepTests.swift` runs the sequences (point 12 at the end). `FoxyTests/SeedAdoptOrderTests.swift` cuts adopt off at each of its 11 steps, wipe at each of its 7 and create at
both of its, A→B→A at each step of the return, and plays the older build (its store run with the seed file out of the
way), then starts a fresh process and asks for a counter range, a lock key and the restore window; round 2's cases
(R2-1, R2-2, the older build's own hole, an old untagged set-aside from before the record, re-tagging, the ERASE after a
stale record, the index that will not move, the bounds, `seedMigrate`'s set-aside) each have a test. The red-team
harness (`Local/reports/redteam-2026-11-20/seed-order` and `seed-order-round2`: KillSweepProbes, SeqSweep's pairs and
triples of this build's and Build 27's events, each cut at every file operation) runs the same.

## Where iOS differs from Android, and why

- **The tag's code.** Android moved the derivation into `keychain/SeedTag.kt`, which its `StoreSeedTag` calls. iOS's
  `StoreSeedTag.tag` already lives in `Foxy/Keychain`, so `CounterStore` calls it directly. Same bytes.
- **The folder.** Android keeps the files in `noBackupFilesDir`; iOS in `Application Support`, excluded from backups
  file by file.
- **How a test kills the run.** Android throws an `Error` out of the step hook. Swift's `catch` takes every error, so
  the iOS step hook instead keeps a copy of the counter folder and of the stub keychain's words at the step; the next
  process starts from that copy. Copies keep modification times (and not inodes), which is why the fingerprint has no
  inode.
- **Hooks for the tests.** `CounterStore.moveFile`, `removeFile` and `emptyReach` stand in for a rename, a delete and
  the reach's empty write that fail.
- **The served lock-key window** is cleared at the very start of a set-aside (review X2); Android clears it after the
  reach. What restores were served for each keyset (`counterAdvance`'s reach) is cleared with it, at a set-aside and at
  a discard (P2-H13).
- **The keychain note.** iOS also tells the native store of every seed made, replaced or deleted
  (`SeedEnvironment.seedChanged`); `StoreSeedTag.current()` reads that note for `currentTag`.

## Limits

- **Changed with no sign of a seed change is set aside** (round 2, M1). Two cases land there and are told apart by
  nothing on the disk: this build's seed change cut off between its write and its set-aside, then an older build
  counting on for the new seed (taking those files would put the new seed's money where its words cannot find it), and
  an older build's own seed change cut off the same way. Both are set aside: the new seed's counters restart at 0
  (outputs the older build made at the old seed's numbers are refused as signed and skipped: nothing lost) and its
  lock-key index restarts at 0 (a key the older build handed out for it may be handed out again: privacy, no loss).
- **An index changed in place, after a seed change began, that did not itself move** is set aside under the record's
  tag, never claimed: it may have been counted on for the old seed before the change (then claiming it would count the
  new seed on from the old seed's index) or for the new seed after it (then setting it aside hands the new seed's keys
  out again). Not told apart; the second is the privacy side.
- **An older build that counted for a seed and then changed seeds** leaves set-asides that no longer match the record:
  they stay untagged, and that seed, restored here later, restarts at 0 (as above). Only set-asides of files exactly
  as this build left them are re-tagged.
- **A write cut off between its record and its rename**, then a downgrade and an older build's seed change: the file
  left is the one before the write, which the record no longer names, so its set-aside by the older build is not
  re-tagged, and that seed, restored here later, restarts its counters at 0 (no money lost); its index, where the
  older build's seed change was itself cut off, goes aside under the seed's tag. The record is brought up to date at
  this build's next use; the older build ran first.
- **A record that names no files** (`{}`) is taken as evidence by itself when files appear: only an older build makes
  them (this build's writes are named by the record before they land). If that older build was cut off inside its own seed change after counting for the record's seed, the new seed
  counts on from them, as the older build itself did.
- **A malformed record** (L3) names nothing by fingerprint, so nothing proves which seed its files were: they are set
  aside as `unknown` and never brought back. The saved seed restarts at 0: no money lost (counters too low), lock keys
  may be handed out again. Re-tagging them by another proof (deriving and comparing) was not built: a counter file holds
  no secret or key to compare with.
- A reach file that is newer than the record is not a change (the reach is not fingerprinted): an older build knows
  no reach, and this build writes the reach only for the seed the record names.
- The stamp rule reads the wall clock (the set-aside's stamp) against the file system's time (the record's): a clock
  set back between the two hides an older build's seed change, which then sets aside (the safe side). A stamp more than a
  day past this phone's clock is no sign at all (round 3, L-d): a clock set wrong once would otherwise read as "since"
  for every record after it; such files set aside too.
- 64 bits of tag: two seeds of one phone share a tag with probability 2^-64.
- Cost: every write of the counters or the index writes the record too (a second flushed write); the first counter
  action of a process lists the folder and reads the set-asides once (re-tag, bring-back), and a seed change hashes the
  set-asides to look for the record's fingerprints.

## What Android must change to match

Since android-2 (M2): points 2 and 7 below, and the new tests of point 12. `CounterStore.kt`: the write (a hook between
the temporary file's flush and its rename), `save` and the index's save (the record written ahead, the `follow`
argument gone), `followRecordLocked` replaced by `precedeRecordLocked`, `claimLocked` (record, then bring-back), and
the bring-back's two writes (no `follow = false`). The record's format, the reading table, `belongTo`'s table, the
set-aside names and the tags are unchanged; no fixture or vector file changed. The differential (android-2
`probes/main.swift` and `DiffRunnerTest.kt`) must be run again against this Swift: a folder with a record from before
gives the same answers, but every write now leaves a different record.

1. **The record.** `foxy-counters-seed.json` is `{"files":{…},"seed":"<tag>"}`, keys sorted, `files` naming
   `foxy-counters.json` and `foxy-p2pk.json` when there (`{}` when neither is), by fingerprint `<sha256 hex> <size>
   <mtime s>.<ns 9 digits>`. The time is `Os.lstat(path)`: `st_mtime` for seconds and `st_mtim`'s nanoseconds (API 27+;
   not `File.lastModified` nor `Files.getLastModifiedTime`, which some file systems cut to milliseconds); one function
   for writing and comparing. The reading table above, with `malformed` instead of a refusal, and a refusal only for a
   file that cannot be read now.
2. **The record goes ahead of every write** (android-2 M2). Every write of the counters or the index (reserve,
   reserve-at, advance, import, raise, the index's reserve, and the bring-back's) is: the temporary file written and
   flushed; the record written with the same tag, the other file as it is now and this file by the temporary file's
   fingerprint (`Os.lstat` of the temporary file; the rename keeps it), only if that differs from what it holds (a
   matching record is not rewritten and keeps its time); then the rename. A record that cannot be written refuses the
   write ("the counters could not be saved"; the temporary file deleted, the file as it was). Nothing is written ahead
   when there is no record or a malformed one. There is no write without it any more: the bring-back's exception is
   gone (point 7). The other branches, exactly (`CounterStore.precedeRecordLocked` and `write`):
   - the **other** file there and unreadable now (its fingerprint cannot be made): the write is refused, as one whose
     record cannot be written;
   - the temporary file's own fingerprint cannot be made (it cannot be read back, or is gone): the write is refused,
     nothing renamed;
   - the record itself unreadable now: the write-ahead is **skipped**, as for no record (the record is read with
     `try?`), and the file is written. Not reached in practice: every write comes after `belongTo` in the same queue,
     which read the record (and refuses while it cannot be read), and the record is kept in memory after that read;
   - "only if it differs" compares with the record as **kept in memory** (`seedRecordStored`), not re-read from the
     disk; a record write that fails clears it to nil, so the next write-ahead reads the file again and writes.
   One write has no record ahead of it: the index reset to `{"next":0}` in the set-aside (point 6), when the index will neither
   move nor be deleted. Safe: the record still names the index as it was, so the reset reads as changed; 0 is too high
   for no seed, so whichever seed it is claimed for counts its lock keys from 0 (the seed that set it aside has its
   value in the copy just written), and set aside under a tag it brings back nothing. Check that the backup or no-backup handling after the rename does not change the file's modification
   time (on iOS the exclusion is an extended attribute; a test checks the record names the file as it lands).
3. **`belongTo(T)`** is the table under "Using the files with a seed", in that order, with "changed", "moved since"
   (both signs; "for one file" looks only at that file's set-asides) and "re-tag" as defined there. The record's time
   for the stamp rule is `Os.lstat(record).st_mtime`, whole seconds, compared `stamp >= seconds`.
4. **The claim branch** (changed and moved since, or `files` `{}`): the present reach is deleted, else emptied, else
   refused; the reach parked under the record's tag (`foxy-reach.parked.<R>.json`) is deleted, failure ignored. Then
   the files that stay (as the record names them, or changed but not themselves moved since) are set aside, else
   deleted, else refused; then claim.
5. **Set-aside names**: tag file by file as under "Names"; `unknown` is the literal word; an older build's are
   `foxy-counters.replaced.<digits>.json` / `foxy-p2pk.replaced.<digits>.json` (untagged). The stamp is
   `System.currentTimeMillis() / 1000`, raised by one while either name (with its own tag) is taken.
6. **An index that will not move**: copy its value to its set-aside name, then delete, else write `{"next":0}`; a copy
   that cannot be written, or neither delete nor reset, fails the set-aside (then delete, else refuse).
7. **Claim** = re-tag (record's tag, record's fingerprints) → record `{"files": <the files now>, "seed": T}` → bring
   back (index max, counters max per derivation path, from same-tag set-asides only, within the bounds), each write with
   the record ahead of it (point 2) → put back a reach parked under T. `markSeed` is a claim. The bring-back also runs at
   the first `belongTo(T)` of a process where the record already names T. The step `broughtBack` now comes after the
   record.
8. **The reach.** `parkReach` (seedAdopt, after the yes, before the write): no reach, nothing; a parked file of the
   same name already there is deleted first; then rename, else write the copy and delete-or-empty the reach, else
   refuse. Put back (`putBack`): a parked reach is moved back only when no reach is here; a reach here is newer, and the
   parked one is deleted.
9. **Settle first.** `counterSnapshot`, both peeks, `counterAdvance` and `countersImport` settle first (`belongTo`
   with the tag known without a prompt, else the seed read; "no seed" without one: refused). `seedWipe` settles only
   with the tag known without a prompt, and any failure there is logged and passed (round 3, L-a, L-b). `seedMigrate` sets leftovers aside before its write.
10. **Retries.** `seedCreate`'s claim is tried twice and never refuses after the write; `seedAdopt`'s claim once and
    refuses "the seed was replaced, but its counters could not be raised".
11. **The page** (MONEY.md §6; round 3, H1-bis). `foxy.seed.replacing` is written before `seedAdopt` is asked (a write
    that fails asks nothing). Then, exactly:
    - `{"adopted":true}`: every proof held marked imported, then the flag removed; the old seed's secrets dropped.
    - `{"adopted":false,"same":true}`: the flag removed, nothing marked.
    - a request the store refused unsent, or a refusal equal, word for word, to one on `adoptBeforeWrite`
      (`tests/fixtures/native-rules.json`) or matching `^The keychain did not answer \([^)]*\), so nothing was
      written\.$`: the flag removed, nothing marked, told "Those words were not saved, so nothing was restored. (…)".
    - everything else (any other refusal text, the page's own "timed out", "… did not answer.", an answer not
      understood, an exception, a kill): every proof held marked imported at once, and the flag kept for the next restore
      to mark again before anything is overwritten; the old seed's secrets dropped; the retry keeps every pile this
      session. A refusal beginning "the seed was replaced, but" and not "the seed was replaced, but the keychain could
      not say so" is told "Those words were saved, but nothing was restored. Restore them again to finish. (…)", and
      the flag goes once the marking has landed; any other is told "Those words may have been saved, but nothing was
      restored. Restore them again to finish. (…)".
    Native: after a keychain write that reports a problem, read the keychain again: the new words there is success;
    another seed there is the problem as it is; nothing read (a failure, or no seed) answers "the seed was replaced, but
    the keychain could not say so (<problem>)". Every refusal after the write begins "the seed was replaced, but"; a
    refusal added before the write goes on `adoptBeforeWrite`, or the page marks every proof for it (safe).
    `seedWipe` settles only with the tag known without a prompt (never reads the seed for it), and never refuses over a
    settle that fails: logged, and the ERASE goes on (round 3, L-a, L-b). An older build's untagged set-aside stamped
    more than a day (86,400 s) past the clock is no "moved since" sign (round 3, L-d).
12. **Tests**: the same cases as `SeedAdoptOrderTests` (older build played with the seed file out of the way and its
    set-asides stamped with the clock; A→B→A at every step; malformed and unreadable seed files; round 2's cases) and
    `SeedActionsTests` (settling; the parked reach); and `SeedOrderSweepTests`: the traced sequence of android-2 M2 with
    its third event cut at every operation and its fourth whole or cut after its keychain write; the four-event sample
    (3,000 sequences of the 18 events, SplitMix64 seed `0x5eed_2026_1120`, each event cut nowhere one time in three,
    else at a random observed operation); with `FOXY_SEED_SWEEP=1`, every pair and the triples from a write cut between
    its record and its rename. Each ends with two fresh processes reserving a counter and a lock key. Pass: no BRICK;
    every REUSE and lock-key CROSS after an older build's event; and no counter CROSS except the older build's own hole
    (below). The saved seed's tag is known without a prompt, as the app knows it. **The older build's own hole**: about 1
    or 2 in 5,000 four-event sequences (review of 1da57312, other random seeds; the same count before and after M2's
    fix) end in a counter CROSS whose path holds two older-build events, one cut right after its keychain write, and no event
    of this build from the first of them on (seen: `oldWipe27 > oldAdoptBack > oldRes@2 > oldAdopt@1`, `res@4 >
    oldAdoptTie@1 > oldRes > oldAdoptBack@1`, each last cut after its keychain write): an
    older build's seed change cut off before its set-aside leaves one seed's files beside another seed with no sign on
    the disk, and the older build would count on from them itself. The test reports those apart and fails on any other
    counter CROSS (android-2 M2's traced sequence, with this build's event between its older ones, stays a failure);
    the fixed sample of 3,000 holds none; random seeds 1 and 2 at 5,000 each held 2 and 3, all of this shape. The observed operations are every
    temporary file written, every rename (record included), move and delete, every step, and the keychain's write and
    delete; an iOS kill keeps a copy of the folder at that operation.
