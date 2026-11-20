# Seed changes and the counters: whose counters these are

Review of 2026-11-20, finding (a), found on Android's port and shared by iOS. Android wrote the first form of this
scheme down (getfoxy-android `docs/SEED-ADOPT-ORDER.md`, commit 968c019). The review of iOS's port (2026-11-20,
findings A1, A3, C, F, F1) added the record of the files, the tagged set-aside names, the bring-back and the parked
reach below. This file is exact: Android ports it as written (what it must change is at the end).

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
even the same bytes written again read as changed. The inode is not part of it: a copy of the folder keeps the time
and not the inode, and the kill tests copy the folder.

**The record follows every write.** After this build writes the counter file or the index file, it writes the record
again with the same tag and the new fingerprints (`CounterStore.followRecordLocked`), except after a bring-back (below),
whose files are the next seed's while the record still names the last one. A failure there is logged; the record is
brought up to date at the next use of the seed, and always before a seed is replaced.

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
  `p2pkPubkeys`, `p2pkKey`, and `seedAdopt`'s "same seed" branch read the seed and call `belongTo(tag(seed))`
  (`SeedActions.seedForCounters`).
- `counterSnapshot`, a peek (`counterReserve` or `p2pkReserve` with count 0), `counterAdvance` and `countersImport`
  derive nothing and read no seed: they call `belongTo` with the tag known without a prompt
  (`SeedEnvironment.currentTag`, which is `StoreSeedTag.current()`: this process's own knowledge of the seed, or the
  keychain note whose date the keychain vouches for; neither asks the person for anything). Where it is not known,
  they read the seed as a reserve does (`SeedActions.settleCounters`). With no seed saved they answer "no seed".

`belongTo(T)` (`CounterStore.belongTo(tag:)`), with "changed" meaning: the counter file or the index file is there and
the record's `files` does not name it with the same fingerprint (there and not named, or named otherwise). A file that
is gone is not a change.

| record | changed | the files are | done |
| --- | --- | --- | --- |
| absent | – | this seed's (an older build's, or none) | claimed for T |
| tag T | – | this seed's | the record brought up to the files as they are now (rewritten only if it differs); a reach parked under T put back |
| another tag, with `files` | yes | counted since this build last left them, by something other than this build: an older build (a downgrade, then a seed change or ERASE and new wallet there), counting for the seed it had, which is the seed saved now | the reach dropped (an older build knows no reach, so it is the seed named before); claimed for T |
| another tag, with `files` | no | another seed's, as this build left them | set aside under that tag; else deleted; else refused ("the counters could not be saved"); claimed for T |
| another tag, no `files` | – | another seed's, not vouched for | set aside under `unknown`; else deleted; else refused; claimed for T |
| malformed | – | another seed's, which not known | set aside under `unknown`; else deleted; else refused; claimed for T |
| cannot be read now | – | not known yet | refused ("the counters could not be read"); nothing moved |

A reach that can be neither deleted nor emptied refuses a set-aside or a drop ("the counters could not be saved",
review Y3); nothing is derived meanwhile.

**Claiming for T** (`CounterStore.claimLocked`, also `markSeed`): (1) bring back what was set aside under T (below),
written without the record following; (2) write the record `{"files": <the two files as they are now>, "seed": T}`; (3)
put back a reach parked under T. A failed write refuses ("the counters could not be saved"). The bring-back is written
before the record on purpose: a kill between them leaves files the record does not name, which the next `belongTo`
takes as changed, and so as the saved seed's, which they are.

Where a check of a window was made before the seed was read (restoreSecrets' restore window, p2pkKey's lock-key
window), it is made again after `belongTo`. counterReserveAt's "already issued" and "too far ahead" are made again by
`CounterStore.reserve(_:version:at:count:)` itself.

`belongTo` and the use that follows are two holds of the counter store's lock. No seed change comes between them
because every seed and counter action runs on the one serial `seedQueue` (NativeSeedBridge), seed changes included.

## Set aside, brought back

**Names.** `foxy-counters.replaced.<unix seconds>.<tag>.json` and `foxy-p2pk.replaced.<unix seconds>.<tag>.json`, both
under one stamp (the stamp goes up by one until neither name is taken). `<tag>` is the record's tag when the counter
and index files are as the record names them (so they are that seed's), and `unknown` otherwise: no record, a
malformed one, one with no `files`, or files changed since it. Names an older build or the first form of this scheme
wrote (`foxy-counters.replaced.<unix seconds>.json`, no tag) stay as they are. Set-aside files are kept for manual
recovery.

**Brought back** (`CounterStore.bringBackLocked`, review A3), whenever the files are claimed for T: the largest
`next` among `foxy-p2pk.replaced.<digits>.<T>.json`, if larger than the index here, is written as the index; and for
each keyset, the largest counter among `foxy-counters.replaced.<digits>.<T>.json` (their entries merged per derivation
path, each cut to its version's last counter), if larger than the one here, is written as the counter (a new entry
only while the file holds fewer than 256). Only ever raised. A counter raised skips secrets and never reuses one; it
is that seed's own history, so a restore from its words finds the signatures below it and walks on from there. Never
another tag's, never `unknown`, never an untagged name. A set-aside file that cannot be read is passed over; so is a
counter or index file here that cannot be read (its own refusal stands). So A, then B, then A again hands out none of
A's lock keys or counters a second time, whatever the page proved.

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
- `seedWipe`: delete the seed → set the files aside → `seedCreate`.
- `seedMigrate` writes no tag: counters the page imports for those words are claimed at the first use.

The page tells a refusal that begins "the seed was replaced, but" as saved, since the phone holds the new words:
"Those words were saved, but nothing was restored. Restore them again to finish. (…)", and drops what it held for
the old seed, as on success. Adopting the same words again ("same") settles and raises the counters.

## Any kill leaves one seed with its own counters

A kill at any step leaves the files on the disk as the step left them. Seed change by seed change:

| `seedAdopt` A→B cut off after | saved seed | record | next use of the seed finds |
| --- | --- | --- | --- |
| `belongTo(A)` (`seedChecked`) | A | A, up to date | A's own counters, index and reach |
| the reach parked (`reachParked`) | A | A, up to date | A's own; the parked reach put back |
| the seed write (`written`) | B | A, files unchanged | another seed's: set aside under A, fresh |
| reach dropped / counters moved / index moved | B | A, files unchanged or gone | the rest set aside, fresh |
| set aside (`setAside`) | B | A, files gone | nothing to set aside; B's own set-aside brought back, else fresh |
| brought back (`broughtBack`) | B | A, files written for B | changed since the record: claimed for B, which they are |
| B claimed (`marked`) | B | B | B's own, as brought back |
| counters raised (`raised`) | B | B | B's proved counters (or higher, brought back), no reach |
| reach raised (`reached`) | B | B | B's proved counters and reach |

| `seedWipe` / `seedCreate` cut off after | saved seed | record | next use |
| --- | --- | --- | --- |
| the delete (`deleted`) | none | A | `seedCreate` sets everything aside first |
| reach dropped / counters moved / index moved | none | A | the rest set aside by `seedCreate` |
| `seedCreate`'s write (`written`) | C | A, files gone (an index that would not move: unchanged) | set aside, fresh (an index that still will not move counts on under C: another seed's index derives other keys) |
| `seedCreate`'s claim (`marked`) | C | C | fresh |

A write and its record (any reserve, advance, import or raise):

| cut off between | saved seed | record | next use |
| --- | --- | --- | --- |
| the counter (or index) write and its record | A | A, behind | same tag: the record brought up to date; nothing set aside |
| the same, then a seed change | – | – | `seedAdopt`'s `belongTo(A)` brings the record up to date before the write, so the cut-off-after-the-write rows above hold |

An older build (Build 26, 27: no seed file, set-aside names with no tag, no reach), after a downgrade, then this build
again:

| what the older build did | saved seed back here | record | this build's next use |
| --- | --- | --- | --- |
| counted on for A | A | A | same tag: A's own, the record brought up to date |
| adopted B (A's files set aside, untagged), then counted for B | B | A, files changed | claimed for B: B's own counters and index |
| ERASE and new wallet C, then counted for C | C | A, files changed | claimed for C |
| adopted B and counted nothing for it | B | A, files gone | nothing changed: set aside (nothing), B fresh, which it is |
| adopted B, cut off inside its own seed change (its own hole) | B | A, files A's but possibly changed | changed: claimed for B, as the older build itself would have; unchanged: set aside |
| adopted B, B counted, then adopted A again | A | A | same tag: A's, as the older build left them |

`FoxyTests/SeedAdoptOrderTests.swift` cuts adopt off at each of its 11 steps, wipe at each of its 6 and create at
both of its, A→B→A at each step of the return, and plays the older build (its store run with the seed file out of the
way), then starts a fresh process and asks for a counter range, a lock key and the restore window. The red-team
harness (`Local/reports/redteam-2026-11-20/seed-order`, KillSweepProbes) cuts at every file operation.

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
  reach.
- **The keychain note.** iOS also tells the native store of every seed made, replaced or deleted
  (`SeedEnvironment.seedChanged`); `StoreSeedTag.current()` reads that note for `currentTag`.

## Limits

- Files an older build changed after this build last left them are taken for the seed saved now. That is right for
  everything an older build does but its own seed change cut off between the write and the set-aside, which is that
  build's hole and would have done the same there.
- `seedMigrate` over files left by a wipe cut off after its delete, where the last write before it was also cut off
  before its record: three cut-offs in a row; the leftovers could then be taken for the migrated words.
- A reach file that is newer than the record is not a change (the reach is not fingerprinted): an older build knows
  no reach, and this build writes the reach only for the seed the record names.
- A set-aside file named for a seed is that seed's only as far as the record vouched for it; a record behind the files
  names them `unknown`, which loses the bring-back for them (the lock-key index may then be handed out again for that
  seed after a return).
- A lock-key index file that cannot be renamed is left in place and counts on under the new seed (the same index
  under another seed derives another key, so no key is reused).
- 64 bits of tag: two seeds of one phone share a tag with probability 2^-64.
- Cost: every write of the counters or the index writes the record too (a second flushed write).

## What Android must change to match

1. `foxy-counters-seed.json` becomes the record above: `{"files":{…},"seed":"<tag>"}`, keys sorted, `files` naming
   `foxy-counters.json` and `foxy-p2pk.json` when there, by fingerprint `<sha256 hex> <size> <mtime s>.<ns 9
   digits>` (`Os.stat(path).st_mtim`, or `Files.getLastModifiedTime(...).to(NANOSECONDS)`; the same function for
   writing and comparing). The reading table above, with `malformed` instead of a refusal, and a refusal only for a
   file that cannot be read now.
2. Every write of the counters or the index rewrites the record (same tag); bring-back writes do not.
3. `belongTo(T)`: the decision table above (record T: refresh; other tag and changed: drop the reach and claim; other
   tag unchanged: set aside under that tag; no `files` or malformed: set aside under `unknown`; then claim).
4. Set-aside names carry the tag: `foxy-counters.replaced.<s>.<tag>.json`, `foxy-p2pk.replaced.<s>.<tag>.json`, the
   tag chosen as above; the stamp loop checks the tagged names.
5. Claim = bring back (index max, counters max per derivation path, from same-tag set-aside files only) → record →
   put back a reach parked under T. `markSeed` is a claim.
6. `counterSnapshot`, both peeks, `counterAdvance`, `countersImport` settle first (`belongTo` with the tag known
   without a prompt, else read the seed; "no seed" without one).
7. `seedAdopt`: `belongTo(old)` refreshes the record before the write; with no seed saved, `holdsAnything` → set
   aside before the write; the reach parked after the yes and before the write (`foxy-reach.parked.<tag>.json`: rename,
   else write-and-delete/empty, else refuse "the counters could not be saved"); put back if the write does not happen;
   the set-aside deletes the parked reach of the tag it sets aside.
8. `seedCreate`: the claim tried twice, never refused after the write.
9. The page: a `seedAdopt` refusal beginning "the seed was replaced, but" is told "Those words were saved, but nothing
   was restored. Restore them again to finish. (…)", and the page drops the old seed's secrets as on success.
10. Tests: the same cases as `SeedAdoptOrderTests` (older build played with the seed file out of the way; A→B→A at
    every step; malformed and unreadable seed files) and `SeedActionsTests` (settling; the parked reach).
