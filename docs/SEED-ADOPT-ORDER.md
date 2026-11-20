# Seed changes and the counters: whose counters these are

Review of 2026-11-20, finding (a), found on Android's port and shared by iOS. Android wrote this scheme down first
(getfoxy-android `docs/SEED-ADOPT-ORDER.md`, commit 968c019); iOS takes the same scheme, with the same file, the same
tag and the same answers. Where the two differ, it is said below.

## The hole

`seedAdopt` (and `seedWipe`) writes the new seed, then sets the old seed's counter files aside. A process killed
between the two left the new seed beside the old seed's files: its next ecash was made at the old seed's counter (say
5,000), past where a restore from the new words, which scans from 0 and stops after 1,000 empty counters, looks. That
money would not come back from the words. A wipe killed after the delete left the old seed's lock-key index too, which
`seedCreate` did not set aside (it looked at the counters only).

## The scheme

**The tag.** `StoreSeedTag.tag(seed)` (`Foxy/Keychain/StoreSeedTag.swift`): the first 8 bytes of SHA-256 over the
33-byte compressed public key the seed derives at P2PK index `0x7FFFFF00` (path `m/129373'/10'/0'/0'/2147483392`),
as 16 lowercase hex characters. It is the native store's seed tag already (the store file carries it in plain in its
meta, and the keychain note `foxy.store.seedtag` holds it). It is not a secret and leads to none: a hash of a public
key that is never handed out or locked to. Nothing new needs protecting. Android calls the same derivation
`keychain/SeedTag.of`.

**Where.** `Application Support/foxy-counters-seed.json`, beside `foxy-counters.json`, `foxy-p2pk.json` and
`foxy-reach.json`, exactly `{"seed":"<tag>"}`, written as the counters are (a temporary file, `F_FULLFSYNC`, renamed;
protected until first unlock; out of backups). It says which seed the three files count for. It is never deleted.

**Using the files with a seed.** Every action that reads the saved seed and uses those files with it
(`counterReserve` with a count, `counterReserveAt`, `restoreSecrets` from the saved seed, `p2pkReserve` with a count,
`p2pkPubkeys`, `p2pkKey`, and `seedAdopt`'s "same seed" branch) goes through `SeedActions.seedForCounters`, which
reads the seed and calls `CounterStore.belongTo(seed)` before anything is derived or moved:

1. no seed file: the files are this seed's (an older build's, or none). Write the tag. Done.
2. a seed file that cannot be read, or not 16 lowercase hex: refuse ("the counters could not be read"), as an
   unreadable counter file does. Nothing is derived.
3. the same tag: done.
4. another tag: set the three files aside (`moveAside`: reach dropped, counters and index renamed under one stamp); if
   that fails, delete them (`discard`); if that fails too, refuse ("the counters could not be saved") and derive
   nothing. Then write the tag; a failed write refuses the same way.

Where a check of a window was made before the seed was read (restoreSecrets' restore window, p2pkKey's lock-key
window), it is made again after `belongTo`. counterReserveAt's "already issued" and "too far ahead" are made again by
`CounterStore.reserve(_:version:at:count:)` itself, against the files as they are after `belongTo`.

The tag of a seed already seen is kept with a weak reference to that seed object, so a seed SeedVault keeps for the
page's secrets is not derived again on every call.

**A seed change.** The tag is written only after the old files are gone, never before the new seed is saved:

- `seedAdopt`, a different seed: `belongTo(old)` (refused with the counters' own answer, "the counters could not be
  read" or "…saved", on failure; nothing written) → write the new seed → set the files aside (else delete, else refuse)
  → write `tag(new)` (refuse "the seed was replaced, but its counters could not be raised" on failure) → raise the
  counters the page proved → raise the reach.
- `seedCreate` (also the end of `seedWipe`): any leftover counters, lock-key index or reach set aside
  (`CounterStore.holdsAnything`) → write the seed → write `tag(new)` (a failure is only logged: the files are empty,
  and step 4 or 1 settles them at the first use).
- `seedMigrate` writes no tag: counters the page imported for those words are claimed at the first use (step 1).

**At launch.** Nothing is read at launch (a `device` seed would ask for Face ID). The first use of the seed in a
process, which always comes before any secret or lock key is derived from it, settles the files. Until then
`counterSnapshot` and a peek (`counterReserve` or `p2pkReserve` with count 0) may report the other seed's numbers;
nothing is derived from them.

## Any kill leaves one seed with its own counters

| cut off after | saved seed | seed file | next use of the seed finds |
| --- | --- | --- | --- |
| `belongTo(old)` (`seedChecked`) | old | old | old seed, its own counters, index and reach |
| the seed write (`written`) | new | old | another seed's files: set aside, fresh |
| reach dropped / counters moved / index moved | new | old | the rest set aside, fresh |
| set aside (`setAside`) | new | old | nothing to set aside, fresh |
| `tag(new)` written (`marked`) | new | new | fresh |
| counters raised (`raised`) | new | new | the page's proved counters, no reach |
| reach raised (`reached`) | new | new | the page's proved counters and reach |
| seedWipe's delete (`deleted`) | none | old | seedCreate sets the leftovers aside, then as below |
| seedCreate's write (`written`) | new | old | another seed's (empty) files: fresh |
| seedCreate's tag (`marked`) | new | new | fresh |

`FoxyTests/SeedAdoptOrderTests.swift` cuts adopt off at each of the 9 adopt steps and wipe at each of its 6, and a
seed made with a lock-key index left beside it at both of create's, then starts a fresh process and asks for a
counter range, a lock key and the restore window (it runs in `tools/nativetests` and on the simulator).

## Where iOS differs from Android, and why

- **The tag's code.** Android moved the derivation into `keychain/SeedTag.kt`, which its `StoreSeedTag` calls. iOS's
  `StoreSeedTag.tag` already lives in `Foxy/Keychain` (the module `tools/nativetests` compiles), so `CounterStore`
  calls it directly. Same bytes: `testTheTagIsNoSecretAndIsTheStoresTag`, and Android's test checks its tag against
  its StoreSeedTag the same way.
- **The folder.** Android keeps the files in `noBackupFilesDir`; iOS in `Application Support`, excluded from backups
  file by file, as the counter files already were.
- **How a test kills the run.** Android throws an `Error` out of the step hook, past every `catch (e: Exception)`.
  Swift's `catch` takes every error, so the set-aside's own fallback would swallow it; the iOS step hook instead keeps
  a copy of the counter folder and of the stub keychain's words at the step, the run goes on, and the next process
  starts from that copy. Nothing after the step can change the copy, so it is what a kill there leaves on the disk.
- **Hooks for the tests.** `CounterStore.moveFile` and `emptyReach` stand in for a rename and for the reach's empty
  write that fail (Android: `renameFile`, and its `AtomicWrite` failing). `discard()` now deletes through the same
  `removeFile` hook `dropReach` uses (it called `FileManager` directly before; the app's behaviour is unchanged).
- **The served lock-key window** is cleared at the very start of a set-aside, before the reach is dropped (iOS's
  order since review X2: "cleared whatever the moves do"); Android clears it after the reach. Clearing a window
  early only ever answers less.
- **The keychain note.** iOS also tells the native store of every seed made, replaced or deleted
  (`SeedEnvironment.seedChanged`); that note is the store's and is untouched by this scheme. The step `written`
  comes before it, so a kill there leaves the note behind the seed as before (the launch's "unknown" stop covers
  that, `StoreSeedTag`).

## Limits

- Files an older build wrote are claimed by the seed saved at the first use. An older build cut off inside its own
  seed change has already left the hole; this scheme closes it from this build on.
- An older build installed over this one (a downgrade) changes the seed without writing the tag. Back on this build,
  the new seed's counters are then set aside as another seed's: they count again from 0, and the mint refuses outputs
  it already signed ("already signed") until the counter passes them; no money is lost by a refused request. That is
  the safe direction (counters too low, never too high), and the files are kept aside, not deleted.
- A lock-key index file that cannot be renamed is left in place and counts on under the new seed, as before (the same
  index under another seed derives another key, so no key is reused).
- 64 bits of tag: two seeds of one phone share a tag with probability 2^-64.
