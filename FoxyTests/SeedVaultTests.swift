import XCTest
import Security
import LocalAuthentication
@testable import Foxy

/// SeedVault's rules, apart from the keychain: what a read answers, when the
/// older item's seed moves, what a write may do, what a Face ID unlock covers,
/// and when a delete left no seed. Runs in FoxyTests and in tools/nativetests.
final class SeedVaultTests: XCTestCase {
    private let words = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about"
    private let other = "zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong"

    func testTheProtectedItemSettlesAFoundSeedOrAFailure() {
        XCTAssertEqual(SeedVault.protectedAnswer(.found(words)), .found(words))
        XCTAssertEqual(SeedVault.protectedAnswer(.failed(errSecUserCanceled)),
                       .failed("Face ID or the passcode was cancelled"))
        XCTAssertEqual(SeedVault.protectedAnswer(.failed(errSecInteractionNotAllowed)), .failed("the phone is locked"))
        XCTAssertNil(SeedVault.protectedAnswer(.absent), "nothing there: the older item is asked next")
    }

    func testNoSeedIsAnsweredOnlyWhenNoneIsHidden() {
        XCTAssertEqual(SeedVault.olderStep(.absent, passcodeSet: true, hidden: false), .answer(.absent))
        XCTAssertEqual(SeedVault.olderStep(.absent, passcodeSet: false, hidden: false), .answer(.absent),
                       "a phone that never had a passcode still makes its first seed")
    }

    /// I10: no passcode, and the note says a seed was put behind one. The
    /// protected item's "not found" is not believed.
    func testASeedBehindARemovedPasscodeIsAFailureNotNoSeed() {
        XCTAssertEqual(SeedVault.olderStep(.absent, passcodeSet: false, hidden: true),
                       .answer(.failed(SeedVault.hiddenBehindPasscode)))
    }

    func testAHiddenSeedIsNeverWrittenOver() {
        guard case .answer(let read) = SeedVault.olderStep(.absent, passcodeSet: false, hidden: true) else {
            return XCTFail("a hidden seed did not settle the read")
        }
        for replace in [false, true] {
            guard case .refuse(let why) = SeedVault.writeStep(current: read, words: words, replace: replace) else {
                return XCTFail("a new seed would be written over a hidden one (replace \(replace))")
            }
            XCTAssertTrue(why.contains("nothing was written"), why)
        }
    }

    func testTheOlderItemsSeedMovesOnlyWithAPasscode() {
        XCTAssertEqual(SeedVault.olderStep(.found(words), passcodeSet: true, hidden: false), .move(words))
        XCTAssertEqual(SeedVault.olderStep(.found(words), passcodeSet: false, hidden: false), .keep(words))
        XCTAssertEqual(SeedVault.olderStep(.found(words), passcodeSet: false, hidden: true), .keep(words),
                       "a seed the phone can read is used, and nothing new is made")
        XCTAssertEqual(SeedVault.olderStep(.failed(errSecAuthFailed), passcodeSet: true, hidden: false),
                       .answer(.failed("Face ID or the passcode did not match")))
    }

    func testTheWriteRules() {
        XCTAssertEqual(SeedVault.writeStep(current: .failed("status -25308"), words: words, replace: true),
                       .refuse("The keychain did not answer (status -25308), so nothing was written."))
        XCTAssertEqual(SeedVault.writeStep(current: .found(other), words: words, replace: false),
                       .refuse("A different seed is already saved on this phone. Foxy did not replace it."))
        XCTAssertEqual(SeedVault.writeStep(current: .found(other), words: words, replace: true), .askToReplace)
        XCTAssertEqual(SeedVault.writeStep(current: .found(words), words: words, replace: false), .write)
        XCTAssertEqual(SeedVault.writeStep(current: .found(words), words: words, replace: true), .write)
        XCTAssertEqual(SeedVault.writeStep(current: .absent, words: words, replace: false), .write)
    }

    // MARK: Review

    /// L2: an unlock covers the next read only, within 30 seconds, and never the words screen.
    func testAnUnlockCoversOnlyTheNextReadAndNeverTheWordsScreen() {
        let at = Date(timeIntervalSince1970: 1_800_000_000)
        XCTAssertTrue(SeedVault.unlockCovers(notedAt: at, now: at.addingTimeInterval(29), forScreen: false))
        XCTAssertFalse(SeedVault.unlockCovers(notedAt: at, now: at.addingTimeInterval(30), forScreen: false))
        XCTAssertFalse(SeedVault.unlockCovers(notedAt: at, now: at.addingTimeInterval(-1), forScreen: false))
        XCTAssertFalse(SeedVault.unlockCovers(notedAt: at, now: at, forScreen: true), "the words screen always asks")

        let unlock = LAContext()
        SeedVault.noteUnlock(unlock)
        XCTAssertTrue(SeedVault.takeUnlock(forScreen: false) === unlock)
        XCTAssertNil(SeedVault.takeUnlock(forScreen: false), "used up by the read it covered")

        SeedVault.noteUnlock(unlock)
        XCTAssertNil(SeedVault.takeUnlock(forScreen: true))
        XCTAssertNil(SeedVault.takeUnlock(forScreen: false), "the screen's read used it up too")

        SeedVault.noteUnlock(unlock)
        SeedVault.forgetNativeSeed()                  // the background, the page gone, a seed write
        XCTAssertNil(SeedVault.takeUnlock(forScreen: false))

        SeedVault.noteUnlock(unlock)
        XCTAssertNil(SeedVault.takeUnlock(forScreen: false, now: Date().addingTimeInterval(31)))
    }

    /// The lock's prompt and the wake's seed read raced: the read put up its
    /// own Face ID, the lock's lost, and the lock asked for a second face
    /// (a phone log). A read while the lock asks waits for its answer.
    func testAReadWhileTheLockAsksWaitsForItsAnswer() {
        let at = Date(timeIntervalSince1970: 1_800_000_000)
        XCTAssertFalse(SeedVault.waitsForLock(askingSince: nil, now: at, forScreen: false), "nothing asking, nothing to wait for")
        XCTAssertTrue(SeedVault.waitsForLock(askingSince: at, now: at, forScreen: false))
        XCTAssertTrue(SeedVault.waitsForLock(askingSince: at, now: at.addingTimeInterval(59), forScreen: false))
        XCTAssertFalse(SeedVault.waitsForLock(askingSince: at, now: at.addingTimeInterval(60), forScreen: false), "sixty seconds at most")
        XCTAssertFalse(SeedVault.waitsForLock(askingSince: at, now: at.addingTimeInterval(-1), forScreen: false))
        XCTAssertFalse(SeedVault.waitsForLock(askingSince: at, now: at, forScreen: true), "the words screen always asks")
        XCTAssertEqual(SeedVault.lockWaitSeconds, 60)

        let background = DispatchQueue(label: "test.lock.wait")
        func waitOff(forScreen: Bool = false) -> (waited: Bool, seconds: TimeInterval) {
            var out = (waited: false, seconds: 0.0)
            let done = expectation(description: "read")
            background.async {
                let start = Date()
                out.waited = SeedVault.awaitLockAnswer(forScreen: forScreen)
                out.seconds = Date().timeIntervalSince(start)
                done.fulfill()
            }
            wait(for: [done], timeout: 5)
            return out
        }

        // no lock asking: the read goes at once
        XCTAssertFalse(waitOff().waited)

        // yes: the read waits for it, then takes the noted approval and no prompt of its own
        SeedVault.forgetNativeSeed()
        var token = SeedVault.lockPromptBegan()
        let unlock = LAContext()
        DispatchQueue.global().asyncAfter(deadline: .now() + 0.3) {
            SeedVault.noteUnlock(unlock)
            SeedVault.lockPromptAnswered(token)
        }
        var read = waitOff()
        XCTAssertTrue(read.waited)
        XCTAssertGreaterThanOrEqual(read.seconds, 0.25)
        XCTAssertTrue(SeedVault.takeUnlock(forScreen: false) === unlock, "the lock's approval serves the read")

        // no, or cancelled: the gate opens with nothing noted, so the read asks as before
        token = SeedVault.lockPromptBegan()
        DispatchQueue.global().asyncAfter(deadline: .now() + 0.2) { SeedVault.lockPromptAnswered(token) }
        read = waitOff()
        XCTAssertTrue(read.waited)
        XCTAssertNil(SeedVault.takeUnlock(forScreen: false))

        // the words screen never waits
        token = SeedVault.lockPromptBegan()
        XCTAssertFalse(waitOff(forScreen: true).waited)
        SeedVault.lockPromptAnswered(token)

        // a prompt asking for sixty seconds or more holds nothing up
        token = SeedVault.lockPromptBegan(now: Date().addingTimeInterval(-61))
        XCTAssertFalse(waitOff().waited)

        // an earlier prompt's answer does not end a later one
        let later = SeedVault.lockPromptBegan()
        SeedVault.lockPromptAnswered(token)
        DispatchQueue.global().asyncAfter(deadline: .now() + 0.2) { SeedVault.lockPromptAnswered(later) }
        XCTAssertTrue(waitOff().waited)

        // never on the main queue
        token = SeedVault.lockPromptBegan()
        XCTAssertFalse(SeedVault.awaitLockAnswer(forScreen: false))
        SeedVault.lockPromptAnswered(token)
        XCTAssertFalse(waitOff().waited)
    }

    /// The seed in memory serves the work Foxy does as it is put away, and
    /// nothing after it.
    ///
    /// It was forgotten the instant Foxy left and read again for the
    /// small-change top-up. Behind Face ID that read cannot be made from the
    /// background (-25308), so on a phone that protects its seed the top-up
    /// never ran (from a phone log).
    func testASeedPutAwayServesTheWorkOfLeavingAndNothingAfter() throws {
        let seed = try NUT13.seed(mnemonic: words)
        let at = Date(timeIntervalSince1970: 1_800_000_000)
        func visit() {
            SeedVault.forgetNativeSeed()
            SeedVault.keep(seed, readAt: SeedVault.epochNow)
        }

        XCTAssertTrue(SeedVault.leavingCovers(keptAt: at, now: at))
        XCTAssertTrue(SeedVault.leavingCovers(keptAt: at, now: at.addingTimeInterval(SeedVault.leavingSeconds - 1)))
        XCTAssertFalse(SeedVault.leavingCovers(keptAt: at, now: at.addingTimeInterval(SeedVault.leavingSeconds)))
        XCTAssertFalse(SeedVault.leavingCovers(keptAt: at, now: at.addingTimeInterval(-1)), "a clock that went backwards covers nothing")
        XCTAssertLessThanOrEqual(SeedVault.leavingSeconds, 30, "iOS allows about thirty seconds in the background")

        // a visit holds the seed; put away, it is there for the top-up
        visit()
        XCTAssertTrue(SeedVault.kept(now: at)?.sameBytes(as: seed) == true)
        SeedVault.putAway(now: at)
        XCTAssertTrue(SeedVault.kept(now: at.addingTimeInterval(5))?.sameBytes(as: seed) == true, "for the work of leaving")
        // and a read begun before Foxy left keeps nothing for the visit after it
        XCTAssertNotEqual(SeedVault.epochNow, 0)
        // out of time, it is gone, and stays gone when the clock is asked again
        XCTAssertNil(SeedVault.kept(now: at.addingTimeInterval(SeedVault.leavingSeconds)))
        XCTAssertNil(SeedVault.kept(now: at.addingTimeInterval(1)), "dropped, not waiting for an earlier time")

        // the work is over, or Foxy is back in front: nothing is kept, so the next read asks
        visit()
        SeedVault.putAway(now: at)
        SeedVault.endLeaving()
        XCTAssertNil(SeedVault.kept(now: at.addingTimeInterval(1)))

        // a read that was waiting on Face ID when Foxy left does not put a seed back
        visit()
        let before = SeedVault.epochNow
        SeedVault.putAway(now: at)
        SeedVault.endLeaving()
        SeedVault.keep(seed, readAt: before)
        XCTAssertNil(SeedVault.kept(now: at), "its epoch has passed")

        // a visit that never read the seed leaves with none
        SeedVault.forgetNativeSeed()
        SeedVault.putAway(now: at)
        XCTAssertNil(SeedVault.kept(now: at))

        // everything that forgets the seed forgets this one too
        let forgets: [(String, () -> Void)] = [
            ("forgetNativeSeed", SeedVault.forgetNativeSeed),
            ("forgetUnlock", SeedVault.forgetUnlock),
            ("pageWillLoad", SeedVault.pageWillLoad),
        ]
        for (name, forget) in forgets {
            visit()
            SeedVault.putAway(now: at)
            forget()
            XCTAssertNil(SeedVault.kept(now: at.addingTimeInterval(1)), name)
        }

        // and being put away still gives up the unlock and the typed words, as it did
        let unlock = LAContext()
        SeedVault.noteUnlock(unlock)
        _ = try SeedCandidates.shared.add(words)
        visit()
        SeedVault.noteUnlock(unlock)
        SeedVault.putAway(now: at)
        XCTAssertNil(SeedVault.takeUnlock(forScreen: false), "no approval is carried into the background")
        XCTAssertEqual(SeedCandidates.shared.count, 0, "nor words typed for a restore")
        SeedVault.forgetNativeSeed()
    }

    /// M7: a write that reported a problem is a success when the keychain holds the words after all.
    func testAWriteWhoseReadBackFailedIsASuccessIfTheWordsAreThere() {
        var reads = 0
        XCTAssertNil(SeedVault.writeOutcome(problem: nil, words: words) { reads += 1; return .absent })
        XCTAssertEqual(reads, 0, "no problem, no second read")
        XCTAssertNil(SeedVault.writeOutcome(problem: "it did not read back", words: words) { reads += 1; return .found(words) })
        XCTAssertEqual(reads, 1)
        XCTAssertEqual(SeedVault.writeOutcome(problem: "it did not read back", words: words) { .found(other) }, "it did not read back")
        // the keychain would not say what it holds: the words may be there (review 2026-11-20 round 3, H1-bis)
        XCTAssertEqual(SeedVault.writeOutcome(problem: "the keychain refused the write", words: words) { .failed("the phone is locked") },
                       SeedVault.unknownOutcome + "the keychain refused the write")
        XCTAssertEqual(SeedVault.writeOutcome(problem: "x", words: words) { .absent }, SeedVault.unknownOutcome + "x")
    }

    /// L5: a wipe goes on only when every seed item answers "not found" after its delete.
    func testADeleteLeftNoSeedOnlyWhenEveryItemIsGone() {
        XCTAssertTrue(SeedVault.seedGone(deleted: [true, true], stillThere: [false, false]))
        XCTAssertTrue(SeedVault.seedGone(deleted: [false, true], stillThere: [false, false]), "a delete that failed on nothing")
        XCTAssertFalse(SeedVault.seedGone(deleted: [true, true], stillThere: [true, false]))
        XCTAssertFalse(SeedVault.seedGone(deleted: [false, true], stillThere: [false, true]))
        XCTAssertFalse(SeedVault.seedGone(deleted: [true, true], stillThere: [nil, false]), "a keychain that would not say")
        XCTAssertFalse(SeedVault.seedGone(deleted: [true], stillThere: [false, false]))
    }

    func testTheSeedChangedNotificationIsTheOneTheScreensCloseOn() {
        XCTAssertEqual(SeedVault.seedChanged.rawValue, "FoxySeedChanged")
    }

    /// STR-H2: a replace on the older item whose copy behind Face ID will not go puts the seed in force back, so the
    /// store's seed note names the seed in force and not the words that were refused. Run on a keychain of the
    /// test's own (SeedStore.calls).
    func testACopyBehindFaceIDThatWillNotGoLeavesTheSeedInForceNoted() {
        var items: [String: Data] = [SeedStore.protectedKey: Data(words.utf8)]
        func account(_ q: CFDictionary) -> String { ((q as NSDictionary)[kSecAttrAccount as String] as? String) ?? "" }
        let saved = SeedStore.calls
        let savedHook = SeedStore.seedItemWritten
        var noted: [String] = []
        SeedStore.calls = SeedStore.Calls(
            update: { q, change in
                let k = account(q)
                guard items[k] != nil, let d = (change as NSDictionary)[kSecValueData as String] as? Data else { return errSecItemNotFound }
                items[k] = d
                return errSecSuccess
            },
            add: { q in
                let k = account(q)
                guard items[k] == nil, let d = (q as NSDictionary)[kSecValueData as String] as? Data else { return errSecDuplicateItem }
                items[k] = d
                return errSecSuccess
            },
            delete: { q in
                let k = account(q)
                if k == SeedStore.protectedKey { return errSecIO }   // the copy behind Face ID will not go
                return items.removeValue(forKey: k) == nil ? errSecItemNotFound : errSecSuccess
            },
            copy: { q, out in
                guard let d = items[account(q)] else { return errSecItemNotFound }
                out?.pointee = d as CFData
                return errSecSuccess
            })
        SeedStore.seedItemWritten = { noted.append($0) }
        defer {
            SeedStore.calls = saved
            SeedStore.seedItemWritten = savedHook
        }

        let problem = SeedVault.writePlain(other, inForce: words)
        XCTAssertEqual(problem, "an older copy of the seed behind Face ID could not be removed, so the saved seed was not changed")
        XCTAssertEqual(noted.last, words, "the seed in force is the last one noted")
        XCTAssertEqual(items[SeedStore.mnemonicKey].flatMap { String(data: $0, encoding: .utf8) }, words,
                       "the refused words are not left in the older item")
        XCTAssertEqual(items[SeedStore.protectedKey].flatMap { String(data: $0, encoding: .utf8) }, words)
    }
}
