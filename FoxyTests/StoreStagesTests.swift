import XCTest
import CryptoKit
#if canImport(FoxyWebStore)
@testable import FoxyWebStore
#else
@testable import Foxy
#endif

/// Every launch decision (StoreStages.decide) as a pure function of what was
/// found, against tests/fixtures/native-store.json, which the JavaScript
/// stand-in runs too; and the report, which names classes and hashes and
/// never a value or a whole key.
final class StoreStagesTests: XCTestCase {

    func testTheBuildShipsAtStageOne() {
        // the first build writes both stores and reads the old one; the later builds change this one line
        XCTAssertEqual(StoreStages.build, 1)
    }

    func testTheVectors() throws {
        let v = try StoreGateTests.vectors()
        let cases = try XCTUnwrap(v["launch"] as? [[String: Any]])
        XCTAssertGreaterThan(cases.count, 30)
        for c in cases {
            let name = c["name"] as? String ?? "?"
            let f = try XCTUnwrap(c["found"] as? [String: Any])
            let o = f["old"] as? [String: Any] ?? [:]
            var old = StoreStages.Old()
            old.tombstone = o["tombstone"] as? Bool ?? false
            old.follow = o["follow"] as? String
            old.schemaKept = o["schemaKept"] as? Bool ?? false
            old.reserveKept = o["reserveKept"] as? Bool ?? false
            old.legacyWords = o["legacyWords"] as? Bool ?? false
            old.money = o["money"] as? Bool ?? false
            old.cleared = o["cleared"] as? Bool ?? false
            old.holdsMore = o["holdsMore"] as? Bool ?? false
            for k in o.keys {
                XCTAssertTrue(["tombstone", "follow", "schemaKept", "reserveKept", "legacyWords", "money", "cleared", "holdsMore"].contains(k),
                              "\(name): an old-store field this test does not know: \(k)")
            }
            let found = StoreStages.Found(
                build: (f["build"] as? NSNumber)?.intValue ?? 0,
                file: StoreStages.FileState(rawValue: f["file"] as? String ?? "")!,
                reached: (f["reached"] as? NSNumber)?.intValue,
                old: old,
                newProcess: f["newProcess"] as? Bool ?? true,
                unreadableStreak: (f["unreadableStreak"] as? NSNumber)?.intValue ?? 0,
                oldCleared: f["oldCleared"] as? Bool ?? false,
                equal: f["equal"] as? Bool,
                hint: (f["hint"] as? NSNumber)?.intValue,
                unlocked: f["unlocked"] as? Bool ?? true,
                seedTag: f["seedTag"] as? String ?? "none",
                fileFromSpare: f["fileFromSpare"] as? Bool ?? false,
                startedEmpty: f["startedEmpty"] as? Bool ?? false,
                fileTagged: f["fileTagged"] as? Bool ?? false,
                fileMoney: f["fileMoney"] as? Bool ?? false,
                erased: f["erased"] as? Bool ?? false,
                bringIn: f["bringIn"] as? String ?? "none",
                firstLaunch: f["firstLaunch"] as? Bool ?? false,
                seedKept: f["seedKept"] as? Bool ?? true,
                oldEmpty: f["oldEmpty"] as? Bool ?? false,
                startedNew: f["startedNew"] as? Bool ?? false)
            for k in f.keys {
                XCTAssertTrue(["build", "file", "reached", "old", "newProcess", "unreadableStreak", "oldCleared", "equal",
                               "hint", "unlocked", "seedTag", "fileFromSpare", "startedEmpty", "fileTagged", "fileMoney", "erased",
                               "bringIn", "firstLaunch", "seedKept", "oldEmpty", "startedNew"].contains(k), "\(name): a found field this test does not know: \(k)")
            }
            let p = try XCTUnwrap(c["plan"] as? [String: Any])
            var want = StoreStages.Plan()
            for (k, value) in p {
                switch k {
                case "open": want.open = value as! String
                case "stop": want.stop = value as? String
                case "setAside": want.setAside = value as! Bool
                case "newFile": want.newFile = value as! Bool
                case "newReached": want.newReached = (value as! NSNumber).intValue
                case "card": want.card = value as? String
                case "mode": want.mode = (value as! NSNumber).intValue
                case "check": want.check = value as! String
                case "compare": want.compare = value as! Bool
                case "handover": want.handover = value as! String
                case "stage3": want.stage3 = value as! String
                case "rewriteTombstone": want.rewriteTombstone = value as! Bool
                case "spareStale": want.spareStale = value as! Bool
                case "noteCleared": want.noteCleared = value as! Bool
                case "noFile": want.noFile = value as! Bool
                case "rollback": want.rollback = value as! Bool
                case "forgetCleared": want.forgetCleared = value as! Bool
                case "keptMoney": want.keptMoney = value as! Bool
                case "broughtIn": want.broughtIn = value as! Bool
                case "genesis": want.genesis = value as! Bool
                case "oldUntouched": want.oldUntouched = value as! Bool
                case "bringInNow": want.bringInNow = value as! Bool
                default: XCTFail("\(name): a plan field this test does not know: \(k)")
                }
            }
            XCTAssertEqual(StoreStages.decide(found), want, name)
        }
    }

    /// A new wallet (genesis) is decided only for a missing file with no hint, at a build of stage 2 or 3, on a phone
    /// with nothing in WebKit's stores and either the install's first launch or no seed and no note. Its plan is the
    /// file at that stage and nothing on the old store: no check, no comparison, no hand-over, no tombstone, no spare.
    func testANewWalletOnlyOnANewPhoneAndNothingOnTheOldStore() {
        let follows: [String?] = [nil, StoreStages.live, StoreStages.gone]
        for build in 0...3 { for file in [StoreStages.FileState.good, .bad, .missing, .unreadable] {
            for hint in [nil, 0, 1, 2, 3] as [Int?] { for tomb in [false, true] { for follow in follows {
                for money in [false, true] { for first in [false, true] { for kept in [false, true] { for empty in [false, true] {
                    var old = StoreStages.Old()
                    old.tombstone = tomb; old.follow = follow; old.money = money; old.schemaKept = tomb
                    var f = StoreStages.Found(build: build, file: file, reached: file == .good ? 0 : nil, old: old, unreadableStreak: 1)
                    f.hint = hint
                    f.firstLaunch = first
                    f.seedKept = kept
                    f.oldEmpty = empty
                    let p = StoreStages.decide(f)
                    let what = "\(f)"
                    let want = file == .missing && hint == nil && build >= 2 && empty && (first || !kept) && !tomb && !money
                    XCTAssertEqual(p.genesis, want, what)
                    guard p.genesis else { continue }
                    XCTAssertEqual(p.open, "go", what)
                    XCTAssertTrue(p.newFile, what)
                    XCTAssertEqual(p.newReached, build, what)
                    XCTAssertEqual(p.mode, build, what)
                    XCTAssertEqual(p.check, "none", what)
                    XCTAssertFalse(p.compare || p.setAside || p.rewriteTombstone || p.spareStale || p.noteCleared || p.noFile
                                   || p.keptMoney || p.forgetCleared || p.broughtIn, what)
                    XCTAssertEqual(p.handover, "none", what)
                    XCTAssertEqual(p.stage3, "none", what)
                    XCTAssertNil(p.card, what)
                } } }
            } } }
        } } }
    }

    /// A later launch of a file a new wallet started leaves WebKit's store untouched only while every one of its stores
    /// holds nothing: then no check, no tombstone, no follow, no clearing, the file in its mode (or moved to 3). With
    /// anything there, or a file no new wallet started, the plan is exactly the one it always was.
    func testAFileANewWalletStartedLeavesTheOldStoreUntouchedOnlyWhileItIsEmpty() {
        let follows: [String?] = [nil, StoreStages.live, StoreStages.stale, StoreStages.gone]
        for build in 0...3 { for reached in 0...3 { for file in [StoreStages.FileState.good, .bad, .missing] {
            for tomb in [false, true] { for follow in follows { for money in [false, true] { for more in [false, true] {
                for seed in ["same", "none", "different", "unknown"] { for empty in [false, true] { for cleared in [false, true] {
                    var old = StoreStages.Old()
                    old.tombstone = tomb; old.follow = follow; old.money = money; old.holdsMore = more; old.schemaKept = tomb
                    var f = StoreStages.Found(build: build, file: file, reached: file == .good ? reached : nil, old: old)
                    f.hint = reached >= 2 ? reached : nil
                    f.seedTag = seed
                    f.fileTagged = seed != "none"
                    f.oldEmpty = empty
                    f.oldCleared = cleared
                    let plain = f
                    f.startedNew = true
                    let p = StoreStages.decide(f)
                    let before = StoreStages.decide(plain)
                    let what = "\(f)"
                    let want = file == .good && reached >= 2 && empty && !tomb && !money && !more
                        && (seed == "same" || seed == "none")
                    XCTAssertEqual(p.oldUntouched, want, what)
                    XCTAssertFalse(before.oldUntouched, what)
                    guard p.oldUntouched else {
                        XCTAssertEqual(p, before, "not untouched: the plan it always was: \(what)")
                        continue
                    }
                    XCTAssertEqual(p.open, "go", what)
                    XCTAssertEqual(p.check, "none", what)
                    XCTAssertFalse(p.rewriteTombstone || p.spareStale || p.noteCleared || p.forgetCleared || p.compare
                                   || p.newFile || p.setAside || p.rollback || p.broughtIn || p.keptMoney || p.noFile || p.genesis, what)
                    XCTAssertEqual(p.handover, "none", what)
                    XCTAssertNil(p.card, what)
                    XCTAssertGreaterThanOrEqual(p.mode, StoreStages.mode(reached: reached), what)
                    if build >= 3 && reached == 2 {
                        XCTAssertEqual(p.stage3, "advance", what); XCTAssertEqual(p.mode, 3, what)
                    } else {
                        XCTAssertEqual(p.stage3, "none", what); XCTAssertEqual(p.mode, StoreStages.mode(reached: reached), what)
                    }
                } } }
            } } } }
        } } }
    }

    /// Whatever was found, a launch never moves a phone back a stage, never
    /// goes on in a mode below what the phone reached, and never decides on a
    /// file it could not read.
    func testNoLaunchMovesBack() {
        let follows: [String?] = [nil, StoreStages.live, StoreStages.stale, StoreStages.gone]
        for build in 0...3 { for reached in 0...3 { for file in [StoreStages.FileState.good, .bad, .missing, .unreadable] {
            for tomb in [false, true] { for follow in follows { for money in [false, true] { for equal in [nil, false, true] as [Bool?] {
                var old = StoreStages.Old()
                old.tombstone = tomb; old.follow = follow; old.money = money; old.schemaKept = tomb
                let f = StoreStages.Found(build: build, file: file, reached: file == .good ? reached : nil, old: old,
                                          unreadableStreak: 1, equal: equal)
                let p = StoreStages.decide(f)
                let what = "\(f)"
                if file == .unreadable {
                    XCTAssertEqual(p.open, "wait", what)
                    XCTAssertFalse(p.setAside || p.newFile, what)
                    continue
                }
                XCTAssertFalse(p.noFile, "went on without a file that was read: \(what)")
                if file == .good && p.open == "go" {
                    XCTAssertGreaterThanOrEqual(p.mode, StoreStages.mode(reached: reached), what)
                    XCTAssertFalse(p.setAside || p.newFile, "a good file was replaced: \(what)")
                    if p.stage3 == "advance" { XCTAssertGreaterThanOrEqual(build, 3, what) }
                    if p.handover == "offer" || p.handover == "confirm" {
                        XCTAssertGreaterThanOrEqual(build, 2, what)
                        XCTAssertEqual(equal, true, what)
                    }
                }
                // the stage-3 clearing never runs on an old store without its tombstone
                if p.stage3 == "clear" { XCTAssertTrue(tomb, what) }
                if p.newFile { XCTAssertEqual(p.mode, 1, "a new file is filled from the old store in mode 1: \(what)") }
                if file == .bad { XCTAssertTrue(p.setAside, what) }
            } } } }
        } } }
        // without the file only when it could not be read, and never on a phone that handed over
        for streak in 1...4 { for unlocked in [false, true] { for tomb in [false, true] { for hint in [nil, 0, 1, 2, 3] as [Int?] {
            var old = StoreStages.Old()
            old.tombstone = tomb
            let p = StoreStages.decide(.init(build: 2, file: .unreadable, old: old, unreadableStreak: streak, hint: hint, unlocked: unlocked))
            let may = streak >= 2 && unlocked && !tomb && (hint ?? 0) < 2
            XCTAssertEqual(p.noFile, may, "streak \(streak) unlocked \(unlocked) tomb \(tomb) hint \(String(describing: hint))")
            if p.noFile { XCTAssertEqual(p.open, "go"); XCTAssertEqual(p.mode, 1); XCTAssertFalse(p.newFile || p.setAside || p.compare) }
            else { XCTAssertNotEqual(p.open, "go") }
        } } } }
    }

    /// An old store without its tombstone that holds money or history the file lacks is never written over, whatever
    /// the seed says: no tombstone written again (which makes it a spare to refollow, or a store to clear), no page.
    /// And a stage past 3, of the file or of the hint, is a newer build's: its own stop, nothing set aside or made.
    func testAnOldStoreHoldingMoreIsNeverWrittenOverAndANewerStageStops() {
        for build in 1...3 { for reached in 2...3 { for seed in ["same", "none", "different", "unknown"] {
            for money in [false, true] { for tagged in [false, true] { for cleared in [false, true] {
                var old = StoreStages.Old()
                old.money = money
                old.holdsMore = true
                let p = StoreStages.decide(.init(build: build, file: .good, reached: reached, old: old, oldCleared: cleared,
                                                 seedTag: seed, fileTagged: tagged))
                let what = "build \(build) reached \(reached) seed \(seed) money \(money) tagged \(tagged) cleared \(cleared)"
                // under the same words the launch brings it in and opens the file; any other seed stops
                XCTAssertEqual(p.open, seed == "same" ? "go" : "stop", what)
                XCTAssertEqual(p.bringInNow, seed == "same", what)
                XCTAssertFalse(p.rewriteTombstone || p.spareStale || p.stage3 != "none" || p.rollback || p.forgetCleared
                               || p.noteCleared || p.broughtIn, what)
            } } }
        } } }
        for stage in 4...6 {
            for found in [StoreStages.Found(build: 1, file: .bad, reached: stage),
                          StoreStages.Found(build: 3, file: .missing, hint: stage),
                          StoreStages.Found(build: 2, file: .good, reached: 2, hint: stage)] {
                let p = StoreStages.decide(found)
                XCTAssertEqual(p.stop, "newer", "\(found)")
                XCTAssertFalse(p.setAside || p.newFile, "\(found)")
            }
        }
    }

    // MARK: The report

    func testAKeysClassNeverNamesAMint() {
        XCTAssertEqual(StoreReport.keyClass("foxy.cashu.proofs.https://mint.example.com/Bitcoin"), "foxy.cashu.proofs.")
        XCTAssertEqual(StoreReport.keyClass("foxy.cashu.proofs"), "foxy.cashu.proofs")
        XCTAssertEqual(StoreReport.keyClass("foxy.cashu.mints.chosen"), "foxy.cashu.mints.chosen")
        XCTAssertEqual(StoreReport.keyClass("foxy.cid.choice.someone"), "foxy.cid.choice.")
        XCTAssertEqual(StoreReport.keyClass("foxy.unheard.of.name"), "foxy.")
        XCTAssertEqual(StoreReport.keyClass("foxy-store-mark"), "other")
        XCTAssertEqual(StoreReport.keyClass("https://mint.example.com"), "other")
    }

    func testTheComparisonAndItsReportCarryNoValueAndNoName() throws {
        let host = "mint.example.com"
        let pile = "foxy.cashu.proofs.https://\(host)"
        let token = "cashuBo2FteBtodHRwczovL21pbnQuZXhhbXBsZS5jb20"
        let old: [(key: NSString, value: NSString)] = [
            (pile as NSString, "[{\"secret\":\"s1\"}]" as NSString),
            ("foxy.cashu.outtoken", token as NSString),
            ("foxy.intro.seen", "1"),
            ("foxy.seed.v1", "abandon abandon"),           // never compared, never copied
        ]
        var file: [Data: Data] = [:]
        func put(_ k: String, _ v: String) {
            let kb = Data(k.utf8)
            file[kb] = NativeStore.sum(key: kb, NativeStore.encode(v as NSString))
        }
        put(pile, "[{\"secret\":\"s2\"}]")            // differs
        put("foxy.intro.seen", "1")                   // equal
        put("foxy.till.sales", "[]")                  // only in the file
        let salt = NativeStore.newSalt()
        let c = StoreReport.compare(old: old, file: file, salt: salt)
        XCTAssertEqual(c.differ, 1)
        XCTAssertEqual(c.onlyOld, 1)
        XCTAssertEqual(c.onlyFile, 1)
        XCTAssertFalse(c.equal)
        let line = StoreReport.line(at: Date(timeIntervalSince1970: 1_700_000_000), build: "27", comparison: c,
                                    extra: ["stop": "quiet"])
        for secret in [host, "mint", token, "s1", "s2", pile, "abandon", "cashuB"] {
            XCTAssertFalse(line.contains(secret), "the report line holds \(secret): \(line)")
        }
        // nor the unkeyed hash of a pile's key: hashing the mints people use would name this one
        let unkeyed = Data(SHA256.hash(data: Data(pile.utf8))).prefix(4).map { String(format: "%02x", $0) }.joined()
        XCTAssertFalse(line.contains(unkeyed), "the report carries the unkeyed hash of a pile's key")
        XCTAssertTrue(line.contains(StoreReport.nameHash(Data(pile.utf8), salt: salt)))
        XCTAssertNotEqual(StoreReport.nameHash(Data(pile.utf8), salt: salt),
                          StoreReport.nameHash(Data(pile.utf8), salt: NativeStore.newSalt()), "the hash is keyed")
        XCTAssertTrue(line.contains("foxy.cashu.proofs."))
        // and the corrections make the file equal
        var fixed = file
        for ch in StoreReport.corrections(old: old, file: file) {
            let kb = Data((ch.key as String).utf8)
            if let v = ch.value { fixed[kb] = NativeStore.sum(key: kb, NativeStore.encode(v)) } else { fixed[kb] = nil }
        }
        XCTAssertTrue(StoreReport.compare(old: old, file: fixed, salt: salt).equal)
    }

    func testTheDifferencesKeptAreCapped() {
        var old: [(key: NSString, value: NSString)] = []
        for i in 0..<200 { old.append(("foxy.k\(i)" as NSString, "v" as NSString)) }
        let c = StoreReport.compare(old: old, file: [:], salt: NativeStore.newSalt())
        XCTAssertEqual(c.onlyOld, 200)
        XCTAssertEqual(c.differences.count, StoreReport.differencesKept)
    }

    // MARK: .store.js

    func testTheStoreScriptIsAsciiAndExact() throws {
        let lone = NSString(characters: [0x61, 0xD800, 0x62], length: 3)
        let data: [(key: NSString, value: NSString)] = [
            ("foxy.a", "plain"),
            ("foxy.b", lone),
            ("foxy.c", "line\u{2028}sep </script> & \"q\" \\ é 🦊\u{0}"),
        ]
        let out = StoreScript.make(mode: 2, gen: 7, offered: false, report: ["{\"at\":1}"], data: data)
        XCTAssertTrue(out.allSatisfy { $0 < 0x80 }, "not pure ASCII")
        let text = String(decoding: out, as: UTF8.self)
        XCTAssertFalse(text.contains("</script>"))
        XCTAssertFalse(text.contains("<"))
        XCTAssertTrue(text.hasPrefix("window.__foxyStore={\"mode\":2,\"gen\":7,\"cap\":4718592,"))
        XCTAssertTrue(text.contains("\\ud800"), "a lone surrogate is carried as its code unit")
        XCTAssertEqual(StoreScript.cap(mode: 3), 32 * 1024 * 1024)
        XCTAssertEqual(StoreScript.cap(mode: 1), 4_718_592)
        XCTAssertFalse(String(decoding: StoreScript.make(mode: 1, gen: 1, offered: true, report: [], data: nil), as: UTF8.self).contains("data"),
                       "mode 1 is given no data")
    }
}

extension StoreStagesTests {
    /// The time to make `.store.js` for a 32 MiB store, printed (this machine's, in this build).
    func testMakingTheStoreScriptOf32MiBIsTimed() {
        let piece = String(repeating: "{\"amount\":1,\"id\":\"00ad268c4d1f5826\",\"secret\":\"0123456789abcdef\"},", count: 15_000) as NSString
        let data = (0..<35).map { (key: "foxy.cashu.proofs.https://m\($0)" as NSString, value: piece) }
        let t0 = Date()
        let out = StoreScript.make(mode: 3, gen: 1, offered: false, report: [], data: data)
        let ms = Int(Date().timeIntervalSince(t0) * 1000)
        print("[store timing] .store.js of \(out.count / 1024 / 1024) MiB made in \(ms) ms")
        XCTAssertGreaterThan(out.count, 32 * 1024 * 1024)
    }
}
