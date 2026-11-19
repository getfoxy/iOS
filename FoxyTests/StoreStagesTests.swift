import XCTest
#if canImport(FoxyWebStore)
@testable import FoxyWebStore
#else
@testable import Foxy
#endif

/// Every launch decision (StoreStages.decide) as a pure function of what was found, against
/// tests/fixtures/native-store.json, which the JavaScript stand-in runs too; the stop screen's words; and `.store.js`.
final class StoreStagesTests: XCTestCase {

    func testEveryFileIsMadeAndRunAtStageThree() {
        XCTAssertEqual(StoreStages.stage, 3)
        XCTAssertEqual(StoreStages.lastStage, 3)
    }

    static func found(_ f: [String: Any]) throws -> StoreStages.Found {
        for k in f.keys {
            XCTAssertTrue(["file", "reached", "hint", "unreadableStreak", "seedTag", "old", "leftoversDone", "leftoversLight", "onchainOwed", "onchainDone"].contains(k), "a field this test does not know: \(k)")
        }
        var found = StoreStages.Found(file: try XCTUnwrap(StoreStages.FileState(rawValue: f["file"] as? String ?? "")))
        found.reached = (f["reached"] as? NSNumber)?.intValue
        found.hint = (f["hint"] as? NSNumber)?.intValue
        found.unreadableStreak = (f["unreadableStreak"] as? NSNumber)?.intValue ?? 0
        found.seedTag = f["seedTag"] as? String ?? "none"
        found.old = f["old"] as? String ?? "empty"
        found.leftoversDone = f["leftoversDone"] as? Bool ?? false
        found.leftoversLight = f["leftoversLight"] as? Bool ?? false
        found.onchainOwed = f["onchainOwed"] as? Bool ?? false
        found.onchainDone = f["onchainDone"] as? Bool ?? false
        return found
    }

    func testTheVectors() throws {
        let v = try StoreGateTests.vectors()
        let cases = try XCTUnwrap(v["launch"] as? [[String: Any]])
        XCTAssertGreaterThanOrEqual(cases.count, 25)
        for c in cases {
            let name = c["name"] as? String ?? "?"
            let found = try Self.found(try XCTUnwrap(c["found"] as? [String: Any]))
            let want = try XCTUnwrap(c["plan"] as? [String: Any])
            let p = StoreStages.decide(found)
            XCTAssertEqual(p.open, want["open"] as? String, name)
            XCTAssertEqual(p.stop, want["stop"] as? String, name)
            XCTAssertEqual(p.setAside, want["setAside"] as? Bool, name)
            XCTAssertEqual(p.newFile, want["newFile"] as? Bool, name)
            XCTAssertEqual(p.advance, want["advance"] as? Bool, name)
            XCTAssertEqual(p.check, want["check"] as? Bool ?? false, name)
            XCTAssertTrue(Set(want.keys).isSubset(of: ["open", "stop", "setAside", "newFile", "advance", "check"]), name)
            XCTAssertTrue(Set(want.keys).isSuperset(of: ["open", "stop", "setAside", "newFile", "advance"]), name)
        }
    }

    /// Whatever else a launch finds, an old store that holds money (or may) never gets a file made or set aside beside
    /// it, and never a page: the only roads are the stop, or the lock gate first when the file cannot be read.
    func testAnOldStoreHoldingMoneyChangesNothingWhateverElseIsFound() {
        for old in ["money", "unread"] {
            for file in [StoreStages.FileState.missing, .good, .bad, .unreadable] {
                for reached in [nil, 0, 1, 2, 3] as [Int?] {
                    for hint in [nil, 2, 3] as [Int?] {
                        for seed in ["none", "same", "different", "unknown"] {
                            var f = StoreStages.Found(file: file)
                            f.reached = reached; f.hint = hint; f.seedTag = seed; f.old = old; f.unreadableStreak = 1
                            let p = StoreStages.decide(f)
                            XCTAssertFalse(p.newFile || p.setAside || p.advance, "\(f)")
                            XCTAssertNotEqual(p.open, "go", "\(f)")
                            if file != .unreadable && p.stop != "newer" { XCTAssertEqual(p.stop, "oldStore", "\(f)") }
                        }
                    }
                }
            }
        }
    }

    /// Leftovers alone never open the page unasked unless the file names them asked, and never get a file made or set
    /// aside where money would have stopped. A file that has been the wallet keeps its own stop with its button (red
    /// team 2026-11-19, S1), and so does any file where the leftovers are rows that are not money by the record; anywhere
    /// else the plan that is not to open is the stop money gets.
    func testLeftoversAreAskedAboutOrStopAsMoneyWouldWhateverElseIsFound() {
        for file in [StoreStages.FileState.missing, .good, .bad, .unreadable] {
            for reached in [nil, 0, 1, 2, 3, 4] as [Int?] {
                for hint in [nil, 2, 3] as [Int?] {
                    for seed in ["none", "same", "different", "unknown"] {
                        for done in [false, true] {
                            for light in [false, true] {
                                var f = StoreStages.Found(file: file)
                                f.reached = reached; f.hint = hint; f.seedTag = seed; f.unreadableStreak = 1
                                var money = f
                                money.old = "money"
                                f.old = "leftovers"; f.leftoversDone = done; f.leftoversLight = light
                                let p = StoreStages.decide(f)
                                var history = f
                                history.old = "history"
                                let h = StoreStages.decide(history)
                                let wasWallet = max(hint ?? 0, reached ?? 0) >= StoreStages.stage
                                if h.open == "go" {
                                    XCTAssertEqual(p.open, "go", "\(f)")
                                    XCTAssertEqual(p.check, !done, "\(f)")
                                    XCTAssertEqual([p.setAside, p.newFile, p.advance], [h.setAside, h.newFile, h.advance], "\(f)")
                                } else if h.open == "stop" && (wasWallet || light) {
                                    XCTAssertEqual(p, h, "\(f): the file's own stop, as over history")
                                } else {
                                    XCTAssertEqual(p, StoreStages.decide(money), "\(f): as over money")
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    /// On-chain records that no file was given: where the launch makes a new file it takes them, as it would without
    /// them; where it opens a file that is the wallet already, they come in as a bring-in round first (`check`: red team
    /// 2026-11-19, S4). A file that has been the wallet (stage 3 reached, or its hint) keeps its own stop and that stop's
    /// button; while no file has been, every stop but a newer build's is the stop money gets. A file that names them goes
    /// as without them.
    func testOnchainRecordsOwedGoOnlyIntoANewFileWhateverElseIsFound() {
        for file in [StoreStages.FileState.missing, .good, .bad, .unreadable] {
            for reached in [nil, 0, 1, 2, 3, 4] as [Int?] {
                for hint in [nil, 2, 3] as [Int?] {
                    for seed in ["none", "same", "different", "unknown"] {
                        for old in ["empty", "history", "leftovers", "money", "unread"] {
                            for leftDone in [false, true] {
                                var f = StoreStages.Found(file: file)
                                f.reached = reached; f.hint = hint; f.seedTag = seed; f.unreadableStreak = 1
                                f.old = old; f.leftoversDone = leftDone
                                let without = StoreStages.decide(f)
                                var money = f
                                money.old = "money"
                                f.onchainOwed = true
                                let p = StoreStages.decide(f)
                                if without.open == "go" && without.newFile {
                                    XCTAssertEqual(p, without, "\(f)")
                                } else if without.open == "go" {
                                    var round = without
                                    round.check = true
                                    XCTAssertEqual(p, round, "\(f): the wallet's file, given them as a round")
                                } else if without.open == "wait" || without.open == "cannotOpen" || without.stop == "newer" {
                                    XCTAssertEqual(p, without, "\(f)")
                                } else if without.open == "stop" && max(hint ?? 0, reached ?? 0) >= StoreStages.stage {
                                    // a file that has been the wallet keeps its own stop, and the button that stop has
                                    XCTAssertEqual(p, without, "\(f): a wallet's own stop")
                                } else {
                                    XCTAssertEqual(p, StoreStages.Plan(open: "stop", stop: "oldStore"), "\(f)")
                                    XCTAssertEqual(p.open, StoreStages.decide(money).open, "\(f): as over money")
                                }
                                XCTAssertFalse(p.open == "go" && !p.newFile && !p.check, "\(f): never a file that was not given them")
                                f.onchainDone = true
                                XCTAssertEqual(StoreStages.decide(f), without, "\(f): a file that has them goes as without")
                            }
                        }
                    }
                }
            }
        }
    }

    /// A phone the file was the wallet on (a hint, or a good file at stage 2 or 3) never starts as a new one.
    func testAPhoneThatHadTheFileNeverStartsANewWallet() {
        for file in [StoreStages.FileState.missing, .good, .bad] {
            for reached in [nil, 0, 1, 2, 3] as [Int?] {
                for hint in [2, 3] {
                    var f = StoreStages.Found(file: file)
                    f.reached = reached; f.hint = hint; f.old = "history"
                    XCTAssertFalse(StoreStages.decide(f).newFile, "\(f)")
                }
            }
        }
    }

    func testTheOldStoreStopTellsTheWayBackStepByStepAndNamesTheBuildOnce() {
        XCTAssertEqual(StoreLaunch.previousBuild, "Build 26")
        XCTAssertEqual(StoreLaunch.stopWords("oldStore"), """
            YOUR MONEY IS IN THE PREVIOUS VERSION

            Nothing was changed or sent. To get your money:

            1. Open the TestFlight app.
            2. Tap Foxy.
            3. Tap Previous Builds.
            4. Install Build 26.
            5. Open Foxy and send your money to another wallet.
            6. Back in TestFlight, install the newest Foxy.
            """)
        for why in ["seedChanged", "seedUnknown", "cannotOpen", "newer", "damaged"] {
            XCTAssertFalse(StoreLaunch.stopWords(why).contains("Build 26"), "the build is named on the old store's stop alone")
        }
    }

    // MARK: .store.js

    func testTheStoreScriptIsAsciiAndExact() throws {
        let lone = NSString(characters: [0x61, 0xD800, 0x62], length: 3)
        let data: [(key: NSString, value: NSString)] = [
            ("foxy.a", "plain"),
            ("foxy.b", lone),
            ("foxy.c", "line\u{2028}sep </script> & \"q\" \\ é 🦊\u{0}"),
        ]
        let out = StoreScript.make(gen: 7, report: ["{\"at\":1}"], data: data)
        XCTAssertTrue(out.allSatisfy { $0 < 0x80 }, "not pure ASCII")
        let text = String(decoding: out, as: UTF8.self)
        XCTAssertFalse(text.contains("</script>"))
        XCTAssertFalse(text.contains("<"))
        XCTAssertTrue(text.hasPrefix("window.__foxyStore={\"mode\":3,\"gen\":7,\"cap\":33554432,\"stalled\":false,"))
        XCTAssertTrue(text.contains("\\ud800"), "a lone surrogate is carried as its code unit")
        XCTAssertEqual(StoreScript.modeScript(gen: 4), "window.__foxyStoreMode={\"mode\":3,\"gen\":4};")
        XCTAssertFalse(String(decoding: StoreScript.make(gen: 1, report: [], data: nil), as: UTF8.self).contains("data"),
                       "no view, no data: the page refuses to start")
    }
}

extension StoreStagesTests {
    /// The time to make `.store.js` for a 32 MiB store, printed (this machine's, in this build).
    func testMakingTheStoreScriptOf32MiBIsTimed() {
        let piece = String(repeating: "{\"amount\":1,\"id\":\"00ad268c4d1f5826\",\"secret\":\"0123456789abcdef\"},", count: 15_000) as NSString
        let data = (0..<35).map { (key: "foxy.cashu.proofs.https://m\($0)" as NSString, value: piece) }
        let t0 = Date()
        let out = StoreScript.make(gen: 1, report: [], data: data)
        let ms = Int(Date().timeIntervalSince(t0) * 1000)
        print("[store timing] .store.js of \(out.count / 1024 / 1024) MiB made in \(ms) ms")
        XCTAssertGreaterThan(out.count, 32 * 1024 * 1024)
    }
}
