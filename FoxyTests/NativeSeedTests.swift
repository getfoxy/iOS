import XCTest
@testable import Foxy

/// The seed on the phone (stages 2 and 4), apart from the keychain and the
/// screens' drawing: which actions answer, what they accept, the one-time move
/// of the page's old words, the restore window, typed words held natively, and
/// the quiz and entry rules.
final class NativeSeedTests: XCTestCase {
    private let v00 = "009a1f293253e41e"
    private let v01 = "01" + String(repeating: "ab", count: 32)
    private let phrase = "half depart obvious quality work element tank gorilla view sugar picture humble"
    private let other = "legal winner thank year wave sausage worth useful legal winner thank yellow"
    private let abandonAbout = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about"

    private func words(_ text: String) -> [String] {
        text.split(separator: " ").map(String.init)
    }

    override func tearDown() {
        SeedCandidates.shared.forgetAll()
        super.tearDown()
    }

    // MARK: Which actions answer

    func testTheSeedActionsAreTwentySevenAndRunInEveryBuild() {
        XCTAssertEqual(FoxyBridge.nativeSeedActions, [
            "seedStatus", "seedCreate", "seedMigrate", "countersImport", "counterReserve", "counterReserveAt", "counterAdvance",
            "counterSnapshot", "restoreSecrets", "seedShow", "seedEnter", "seedAdopt", "seedCandidateForget", "seedWipe",
            "seedProtection", "seedProtect",
            // the keys a payment request locks ecash to (Foxy/Keychain/P2PK.swift)
            "p2pkReserve", "p2pkPubkeys", "p2pkKey",
            // a card's owner key, which stays in native code: its public half, and signatures for a fixed
            // list of labels (CardOwner, in Foxy/Keychain/NUT13.swift)
            "cardOwnerKey", "cardOwnerSign",
            // and a card's c from the words, s sealed to the card's PIN key and never answered (Foxy/Keychain/CardOwnerC.swift)
            "cardOwnerC",
            // the Ecash ID (Foxy/Keychain/CashuID.swift): public keys, one-time signatures, the proved name, a payment's base
            "cashuIdPublic", "cashuIdSign", "cashuIdTag", "cashuIdEphemeral",
            // and the ID key's own signature, for a delivery paid to it unblinded that the receiver takes anyway
            "cashuIdSignUnblinded",
        ])
        XCTAssertEqual(FoxyBridge.nativeSeedActions.count, 27)
        // the draft's action that handed the page a secret is gone, and so is the signed time
        XCTAssertNil(FoxyBridge.handlers["cardOwner"])
        XCTAssertNil(FoxyBridge.handlers["cardTime"])
        // No switch since stage 4: the test host is launched with no arguments,
        // and every seed action runs its handler, as in a Release build.
        for action in FoxyBridge.nativeSeedActions {
            XCTAssertNotNil(FoxyBridge.handlers[action], action)
            guard case .run(_, let id, _) = FoxyBridge.dispatch(["action": action, "id": "3"]) else {
                XCTFail("\(action) does not run")
                continue
            }
            XCTAssertEqual(id, "3")
        }
        XCTAssertNil(FoxyBridge.handlers["seedSecrets"], "stage 1's seedSecrets is replaced by counterReserve and restoreSecrets")
    }

    // MARK: Input checks

    /// cashuIdSign: 1 to 100 pieces, each a P2PK secret (not SIG_ALL) with its E as a point; anything else is
    /// "bad request" before the seed is read.
    func testCashuIdSignTakesPiecesWithTheirE() throws {
        let e = "02f9308a019258c31049344f85f89d5229b531c845836f99b08601f113bce036f9"
        let lock = "037e2e84f10e29248ca8693174a04280d0756d26aba59f8b4c1c06a17c5b40be36"
        let secret = "[\"P2PK\",{\"nonce\":\"00\",\"data\":\"\(lock)\",\"tags\":[]}]"
        let piece: [String: Any] = ["secret": secret, "e": e.uppercased()]
        XCTAssertEqual(FoxyBridge.cashuIdSignCheck(["pieces": [piece, piece]]),
                       .ok(.init(pieces: Array(repeating: CashuID.Piece(secret: secret, e: try NUT13.bytes(hex: e)), count: 2))))
        let sigAll = "[\"P2PK\",{\"nonce\":\"00\",\"data\":\"\(lock)\",\"tags\":[[\"sigflag\",\"SIG_ALL\"]]}]"
        let bad: [[String: Any]] = [
            [:], ["pieces": []], ["pieces": Array(repeating: piece, count: 101)],
            ["pieces": [["secret": secret]]], ["pieces": [["secret": secret, "e": "04" + String(e.dropFirst(2))]]],
            ["pieces": [["secret": secret, "e": String(e.prefix(64))]]], ["pieces": [["secret": sigAll, "e": e]]],
            ["pieces": [["secret": "[\"HTLC\",{\"nonce\":\"00\",\"data\":\"\(lock)\"}]", "e": e]]],
            ["pieces": [["secret": String(repeating: "x", count: 1025), "e": e]]],
            // the shape of the earlier draft, one E for all
            ["e": e, "secrets": [secret]],
        ]
        for body in bad { XCTAssertEqual(FoxyBridge.cashuIdSignCheck(body), .refuse("bad request"), "\(body)") }
    }

    /// cashuIdSignUnblinded: 1 to 100 P2PK secrets (not SIG_ALL), nothing else; "bad request" before the seed is read.
    func testCashuIdSignUnblindedTakesSecretsOnly() {
        let id = "0365233b8ef683341a31e9cd29dcbc2612c5f4e07bb5dbad2d2e7d64fefc0bd896"
        let secret = "[\"P2PK\",{\"nonce\":\"00\",\"data\":\"\(id)\",\"tags\":[]}]"
        XCTAssertEqual(FoxyBridge.cashuIdSignUnblindedCheck(["secrets": [secret, secret]]), .ok(.init(secrets: [secret, secret])))
        let sigAll = "[\"P2PK\",{\"nonce\":\"00\",\"data\":\"\(id)\",\"tags\":[[\"sigflag\",\"SIG_ALL\"]]}]"
        for body: [String: Any] in [[:], ["secrets": []], ["secrets": Array(repeating: secret, count: 101)], ["secrets": [sigAll]],
                                    ["secrets": [1]], ["secrets": secret], ["pieces": [["secret": secret, "e": id]]]] {
            XCTAssertEqual(FoxyBridge.cashuIdSignUnblindedCheck(body), .refuse("bad request"), "\(body)")
        }
    }

    /// Several IDs: which ID an action is about, a whole number below 2^31, 0 when absent (every request made before
    /// there were several); anything else refuses the request before the seed is read.
    func testCashuIdActionsTakeAnIndex() throws {
        let p = "023b2460793848e414cf2b22a46c09860c42bc58cf3a03ad21d41ba2d0f22d131b"
        let e = "02f9308a019258c31049344f85f89d5229b531c845836f99b08601f113bce036f9"
        XCTAssertEqual(FoxyBridge.cashuIdIndex(nil), 0)
        XCTAssertEqual(FoxyBridge.cashuIdIndex(NSNull()), 0)
        XCTAssertEqual(FoxyBridge.cashuIdIndex(7), 7)
        XCTAssertEqual(FoxyBridge.cashuIdIndex(2_147_483_647), 2_147_483_647)
        for bad: Any in [-1, 2_147_483_648, 1.5, true, "7"] { XCTAssertNil(FoxyBridge.cashuIdIndex(bad), "\(bad)") }
        XCTAssertEqual(FoxyBridge.cashuIdTagCheck(["peer": p, "e": e, "index": 7]),
                       .ok(.init(peer: try NUT13.bytes(hex: p), e: try NUT13.bytes(hex: e), index: 7)))
        XCTAssertEqual(FoxyBridge.cashuIdTagCheck(["peer": p, "e": e, "index": -1]), .refuse("bad request"))
        let secret = "[\"P2PK\",{\"nonce\":\"00\",\"data\":\"\(p)\",\"tags\":[]}]"
        guard case .ok(let signed) = FoxyBridge.cashuIdSignCheck(["pieces": [["secret": secret, "e": e]], "index": 1000]) else {
            return XCTFail("an index is taken")
        }
        XCTAssertEqual(signed.index, 1000)
        XCTAssertEqual(FoxyBridge.cashuIdSignCheck(["pieces": [["secret": secret, "e": e]], "index": "1"]), .refuse("bad request"))
        guard case .ok(let bare) = FoxyBridge.cashuIdSignUnblindedCheck(["secrets": [secret], "index": 3]) else { return XCTFail("taken") }
        XCTAssertEqual(bare.index, 3)
        XCTAssertEqual(FoxyBridge.cashuIdSignUnblindedCheck(["secrets": [secret], "index": 2_147_483_648]), .refuse("bad request"))
    }

    /// cashuIdInboxOpen's `ids`: [index, oldest day] pairs, each index once, below 2^31, no day after today, none older
    /// than the window; with none, ID 0 from the oldest of `days`, as a page before there were several asked.
    func testCashuIdListenIdsAreRead() {
        let today = 20_770
        // (a day two past today is no day this phone asks; one past is asked from today since REL-CONN-33: B4ConnAppTests)
        let given: [Any] = [[5, today - 3], [5, today], [2_147_483_648, today], [7, today + 2], [9, today - 400], "x", [1.5, today], [0, today]]
        let got = FoxyBridge.cashuIdListenIds(given, days: nil, today: today)
        XCTAssertEqual(got, [.init(index: 5, oldest: today - 3), .init(index: 9, oldest: today - 32), .init(index: 0, oldest: today)])
        XCTAssertEqual(FoxyBridge.cashuIdListenIds(nil, days: [today, today - 1, today - 2], today: today), [.init(index: 0, oldest: today - 2)])
        XCTAssertEqual(FoxyBridge.cashuIdListenIds([], days: nil, today: today), [.init(index: 0, oldest: today)])
        let plan = CashuID.listenAsks(ids: got, today: today)
        let whose = FoxyBridge.cashuIdWhose(plan)
        XCTAssertEqual(whose.count[0], 1)
        XCTAssertEqual(whose.count[5], 2, "today's group and the one before")
        XCTAssertEqual(whose.count[9], 12, "every group, and twice where a group spills into a second ask")
    }

    /// cashuIdTag and cashuIdEphemeral: points, a 32-bit index and a whole locktime; the ID under `to`, never `id`.
    func testCashuIdTagAndEphemeralTakeOnlyTheirShapes() throws {
        let p = "023b2460793848e414cf2b22a46c09860c42bc58cf3a03ad21d41ba2d0f22d131b"
        let e = "02f9308a019258c31049344f85f89d5229b531c845836f99b08601f113bce036f9"
        XCTAssertEqual(FoxyBridge.cashuIdTagCheck(["peer": p, "e": e]), .ok(.init(peer: try NUT13.bytes(hex: p), e: try NUT13.bytes(hex: e))))
        XCTAssertEqual(FoxyBridge.cashuIdTagCheck(["peer": p]), .refuse("bad request"))
        XCTAssertEqual(FoxyBridge.cashuIdTagCheck(["peer": "05" + String(p.dropFirst(2)), "e": e]), .refuse("bad request"))
        XCTAssertEqual(FoxyBridge.cashuIdEphemeralCheck(["to": p, "index": 7, "locktime": 1_900_000_000]),
                       .ok(.init(id: try NUT13.bytes(hex: p), index: 7, locktime: 1_900_000_000)))
        for body: [String: Any] in [["id": p, "index": 7, "locktime": 1], ["to": p, "index": -1, "locktime": 1],
                                    ["to": p, "index": 4_294_967_296, "locktime": 1], ["to": p, "index": 1.5, "locktime": 1],
                                    ["to": p, "index": true, "locktime": 1], ["to": p, "index": 1, "locktime": "1"],
                                    ["to": p, "index": 1, "locktime": -5]] {
            XCTAssertEqual(FoxyBridge.cashuIdEphemeralCheck(body), .refuse("bad request"), "\(body)")
        }
    }

    /// cashuIdInboxOpen's since: inside the last thirty-two days, else thirty-two days back; a boolean is not a number.
    func testCashuIdSinceIsThirtyTwoDays() {
        let now = 1_800_000_000
        XCTAssertEqual(FoxyBridge.cashuIdSince(now - 31 * 86_400, now: now), now - 31 * 86_400)
        XCTAssertEqual(FoxyBridge.cashuIdSince(now - 32 * 86_400, now: now), now - 32 * 86_400)
        XCTAssertEqual(FoxyBridge.cashuIdSince(now - 33 * 86_400, now: now), now - 32 * 86_400)
        XCTAssertEqual(FoxyBridge.cashuIdSince(now + 60, now: now), now - 32 * 86_400)
        XCTAssertEqual(FoxyBridge.cashuIdSince(true, now: now), now - 32 * 86_400)
        XCTAssertEqual(FoxyBridge.cashuIdSince(NSNumber(value: 1), now: now), now - 32 * 86_400)
        XCTAssertEqual(FoxyBridge.cashuIdSince("1799999999", now: now), now - 32 * 86_400)
        XCTAssertEqual(FoxyBridge.cashuIdSince(nil, now: now), now - 32 * 86_400)
        XCTAssertEqual(FoxyBridge.cashuIdPages, 8)
    }

    /// cashuIdInboxOpen's days: whole numbers from 32 days back to today, each once, newest first; today alone when
    /// none is. Every listen is the same eleven REQs over the window, three days each, each from two days before the
    /// start of its oldest day, holding only the days asked. And `any`: 4-byte ids in hex, each once, at most 960.
    func testCashuIdDaysAndTheirREQs() {
        let today = 20_400
        XCTAssertEqual(FoxyBridge.cashuIdDays(nil, today: today), [today])
        XCTAssertEqual(FoxyBridge.cashuIdDays([today - 1, today, today, true, "20399", 20_398.5, today - 33, today + 1, NSNumber(value: today - 32)],
                                              today: today), [today, today - 1, today - 32])
        XCTAssertEqual(FoxyBridge.cashuIdDays(Array((today - 40)...(today + 3)), today: today).count, 33)
        XCTAssertEqual(FoxyBridge.cashuIdAskCount, 11)
        let one = FoxyBridge.cashuIdAsks(days: [today], today: today)
        let all = FoxyBridge.cashuIdAsks(days: Array((today - 32)...today).reversed(), today: today)
        XCTAssertEqual(one.count, 11)
        XCTAssertEqual(all.count, 11)
        XCTAssertEqual(one.map(\.since), all.map(\.since), "the same REQs whatever is asked")
        XCTAssertEqual(one.first?.days, [today])
        XCTAssertTrue(one.dropFirst().allSatisfy { $0.days.isEmpty }, "the rest is filler")
        XCTAssertEqual(all.first?.days, [today, today - 1, today - 2])
        XCTAssertEqual(all.first?.since, (today - 2) * 86_400 - 172_800)
        XCTAssertEqual(all.last?.days, [today - 30, today - 31, today - 32])
        XCTAssertTrue(all.allSatisfy { $0.days.count == 3 && $0.since % 86_400 == 0 })
        XCTAssertEqual(FoxyBridge.cashuIdDaysPerAsk * CashuID.dropSlots, NostrInbox.askKeys)
        XCTAssertEqual(FoxyBridge.cashuIdAnyIds(["8c0e1f22", "8C0E1F22", "8c0e1f", 5, "zzzzzzzz"]).map { NUT13.hex($0) }, ["8c0e1f22"])
        XCTAssertEqual(FoxyBridge.cashuIdAnyIds((0..<1200).map { String(format: "%08x", $0) }).count, FoxyBridge.cashuIdMostAny)
        XCTAssertEqual(FoxyBridge.cashuIdMostAny, 960)
        XCTAssertEqual(FoxyBridge.cashuIdAnyIds(nil).count, 0)
    }

    /// Build 30: the page's `skip` (the wraps it handled, kept in its memory) are 64 hex characters each, lowercased, at most
    /// `cashuIdMostSkip`; anything else is dropped. The listen hands them to the inbox and today's REQs, sent first, stay open.
    func testTheListenSkipsTheWrapsThePageNamesAndKeepsTodayOpen() throws {
        let id = String(repeating: "ab", count: 32)
        XCTAssertEqual(FoxyBridge.cashuIdSkip([id, id.uppercased(), "ab", 7, String(repeating: "zz", count: 32)]), [id])
        XCTAssertEqual(FoxyBridge.cashuIdSkip((0..<1500).map { String(format: "%064x", $0) }).count, FoxyBridge.cashuIdMostSkip)
        XCTAssertEqual(FoxyBridge.cashuIdSkip(nil), [])
        let src = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Bridge/FoxyBridge+CashuID.swift"), encoding: .utf8)
        XCTAssertTrue(src.contains("inbox.skipWraps = skip"))
        XCTAssertTrue(src.contains("inbox.stayOpen = CashuID.todayFirst(plan)"))
        XCTAssertTrue(src.contains("inbox.onPaymentWrap = {"))
    }

    /// tillInboxOpen's since: a number inside the last twelve days, else five days back. A boolean is told apart by
    /// its CF type: `value is Bool` is true of any NSNumber 0 or 1, and of nothing else, so it let neither through
    /// as a boolean nor stopped a real 0 or 1; the same check as `cashuIdSince`.
    func testTillSinceTellsABooleanByItsType() {
        let now = 1_800_000_000
        XCTAssertEqual(FoxyBridge.tillSince(now - 6 * 86_400, now: now), now - 6 * 86_400)
        XCTAssertEqual(FoxyBridge.tillSince(NSNumber(value: now - 86_400), now: now), now - 86_400)
        XCTAssertEqual(FoxyBridge.tillSince(now - 13 * 86_400, now: now), now - 5 * 86_400)
        XCTAssertEqual(FoxyBridge.tillSince(now + 60, now: now), now - 5 * 86_400)
        XCTAssertEqual(FoxyBridge.tillSince(true, now: now), now - 5 * 86_400)
        XCTAssertEqual(FoxyBridge.tillSince(kCFBooleanTrue as Any, now: now), now - 5 * 86_400)
        XCTAssertEqual(FoxyBridge.tillSince(NSNumber(value: 1), now: now), now - 5 * 86_400)
        XCTAssertEqual(FoxyBridge.tillSince("1799999999", now: now), now - 5 * 86_400)
        XCTAssertEqual(FoxyBridge.tillSince(nil, now: now), now - 5 * 86_400)
    }

    func testCounterReserveTakesZeroToAThousand() {
        for count in [0, 1, 1000] {
            XCTAssertEqual(FoxyBridge.counterReserveCheck(["keysetId": v00, "count": count]),
                           .ok(.init(keysetId: v00, version: 0, start: 0, count: count)))
        }
        XCTAssertEqual(FoxyBridge.counterReserveCheck(["keysetId": v01.uppercased(), "count": 2.0]),
                       .ok(.init(keysetId: v01, version: 1, start: 0, count: 2)))
        for count in [-1, 1001, 1.5, "3", true, NSNull()] as [Any] {
            XCTAssertEqual(FoxyBridge.counterReserveCheck(["keysetId": v00, "count": count]), .refuse("bad request"), "\(count)")
        }
        XCTAssertEqual(FoxyBridge.counterReserveCheck(["count": 1]), .refuse("bad request"))
        XCTAssertEqual(FoxyBridge.counterReserveCheck(["keysetId": "I2yN+iRYfkzT", "count": 1]), .refuse("bad request"))
    }

    func testRestoreSecretsTakesACandidateOrNone() {
        let body: [String: Any] = ["keysetId": v00, "start": 0, "count": 5]
        let range = FoxyBridge.CounterRequest(keysetId: v00, version: 0, start: 0, count: 5)
        XCTAssertEqual(FoxyBridge.restoreSecretsCheck(body), .ok(.init(range: range, candidate: nil)))
        var with = body
        with["candidate"] = NSNull()
        XCTAssertEqual(FoxyBridge.restoreSecretsCheck(with), .ok(.init(range: range, candidate: nil)))
        with["candidate"] = "0123456789abcdef0123456789abcdef"
        XCTAssertEqual(FoxyBridge.restoreSecretsCheck(with),
                       .ok(.init(range: range, candidate: "0123456789abcdef0123456789abcdef")))
        for bad in [5, "", String(repeating: "a", count: 65), true, ["x"]] as [Any] {
            with["candidate"] = bad
            XCTAssertEqual(FoxyBridge.restoreSecretsCheck(with), .refuse("bad request"), "\(bad)")
        }
    }

    /// cardOwnerKey {key}: a card's compressed public key as 66 hex characters.
    /// Anything else is refused before the seed is read. (The rules are CardOwner's,
    /// which tools/nativetests runs in NUT13Tests; this holds the bridge's check to them.)
    func testCardOwnerKeyTakesACardsCompressedKeyAndNothingElse() throws {
        let key = "0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798"
        let tail = String(key.dropFirst(2))
        let bytes = try NUT13.bytes(hex: key)
        XCTAssertEqual(bytes.count, 33)
        XCTAssertEqual(FoxyBridge.cardOwnerKeyCheck(["key": key]), .ok(bytes))
        XCTAssertEqual(FoxyBridge.cardOwnerKeyCheck(["key": key.uppercased(), "action": "cardOwnerKey", "id": "1"]), .ok(bytes),
                       "either case is the same key, and what else the message carries is not looked at")
        XCTAssertEqual(FoxyBridge.cardOwnerKeyCheck(["key": "03" + String(repeating: "Ab", count: 32)]),
                       .ok([0x03] + [UInt8](repeating: 0xAB, count: 32)))
        let notKeys: [String] = [
            "", "02", String(key.dropLast(2)), key + "00",
            String(key.dropLast()) + "g", String(key.dropLast(2)) + "zz",   // not hex
            "04" + tail,                                                    // the byte an uncompressed key starts with
            "00" + tail, "01" + tail, "05" + tail, "ff" + tail,
            "0x" + tail, key + "\n", " " + String(key.dropFirst()),
            "02" + String(repeating: "é", count: 32),                       // 66 bytes of UTF-8, none of them hex
            String(repeating: "02", count: 64),                             // 128 characters
            String(repeating: "0", count: 66),
        ]
        let notStrings: [Any] = [5, NSNull(), true, [key], ["key": key]]
        let refused = (notKeys as [Any]) + notStrings
        for bad in refused {
            XCTAssertEqual(FoxyBridge.cardOwnerKeyCheck(["key": bad]), .refuse("bad request"), "\(bad)")
        }
        XCTAssertEqual(FoxyBridge.cardOwnerKeyCheck([:]), .refuse("bad request"), "no key")
        XCTAssertEqual(FoxyBridge.cardOwnerKeyCheck(["pubkey": key]), .refuse("bad request"), "another name")
        XCTAssertEqual(FoxyBridge.cardOwnerKeyCheck(["key": String(key.prefix(64))]), .refuse("bad request"), "64 characters")
        XCTAssertEqual(FoxyBridge.cardOwnerKeyCheck(["key": key + "11"]), .refuse("bad request"), "68 characters")
    }

    /// cardOwnerSign {key, label, nonce, value}: the six labels, each with the shape of
    /// value it takes, and nothing else; refused before the seed is read.
    func testCardOwnerSignTakesSixLabelsAndTheirValuesAndNothingElse() throws {
        let key = "0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798"
        let nonce = "000102030405060708090a0b0c0d0e0f"
        let owner = "04" + String(repeating: "ab", count: 64)
        let record = "01" + "02" + String(repeating: "22", count: 32) + "04" + String(repeating: "33", count: 64) + "03" + "6d6d6d"
        let cardKey = key
        func body(_ label: Any, _ value: Any, key: Any? = nil, nonce given: Any? = nil) -> [String: Any] {
            ["action": "cardOwnerSign", "id": "5", "key": key ?? cardKey, "label": label, "nonce": given ?? nonce, "value": value]
        }
        // whole requests: each label, a value of its shape
        let whole: [(String, String)] = [("change-pin", "31323334"), ("change-pin", "3132333435363738"), ("set-limit", "00000000"),
                                         ("set-limit", "FFFFFFFF"), ("set-limit", "0000000000001388"), ("set-limit", "000000000000138800002710"), ("set-owner", owner), ("set-card", record), ("load", ""), ("reset", ""), ("reset", "03")]
        for (label, value) in whole {
            switch FoxyBridge.cardOwnerSignCheck(body(label, value)) {
            case .ok(let request):
                XCTAssertEqual(request.label.rawValue, label)
                XCTAssertEqual(request.key, try NUT13.bytes(hex: key))
                XCTAssertEqual(request.nonce, try NUT13.bytes(hex: nonce))
                XCTAssertEqual(request.value, try NUT13.bytes(hex: value))
            case .refuse(let why):
                XCTFail("\(label) was refused: \(why)")
            }
        }
        // a label that is not one of the six, and in particular not a lock or a time, however it is written
        for label in ["lock", "time", "auth", "tag", "FoxyCard/lock", "FoxyCard/time", "FoxyCard/load", "CashuCard/lock", "CashuCard/load", "", "Load", "LOAD", "change-pin ", "set-allowance"] as [Any] {
            XCTAssertEqual(FoxyBridge.cardOwnerSignCheck(body(label, "")), .refuse("bad request"), "label \(label)")
        }
        for label in [5, NSNull(), true, ["load"]] as [Any] {
            XCTAssertEqual(FoxyBridge.cardOwnerSignCheck(body(label, "")), .refuse("bad request"), "label \(label)")
        }
        // a value of another label's shape, or not hex, or not text
        let wrong: [(String, Any)] = [("load", "00"), ("reset", "08"), ("reset", "0003"), ("change-pin", "313233"), ("change-pin", "3132333a"), ("change-pin", "313233343536373839"),
                                      ("set-limit", "000000"), ("set-limit", "0000000000"), ("set-owner", String(owner.dropFirst(2))),
                                      ("set-owner", "02" + String(owner.dropFirst(2))), ("set-card", String(record.dropLast(2))),
                                      ("set-card", record + "6d"), ("set-card", ""), ("change-pin", "31323334 "), ("change-pin", "0x31323334"),
                                      ("change-pin", "3132333"), ("change-pin", 31323334), ("load", NSNull()), ("load", true), ("set-limit", [0, 0, 0, 0])]
        for (label, value) in wrong {
            XCTAssertEqual(FoxyBridge.cardOwnerSignCheck(body(label, value)), .refuse("bad request"), "\(label) \(value)")
        }
        var noValue = body("load", "")
        noValue["value"] = nil
        XCTAssertEqual(FoxyBridge.cardOwnerSignCheck(noValue), .refuse("bad request"), "no value, not even for load")
        // a nonce of 16 bytes, and a key that is a card's
        let badNonces: [Any] = ["", String(nonce.dropLast(2)), nonce + "00", String(nonce.dropLast()) + "g", "0x" + String(nonce.dropLast(2)), 5, NSNull()]
        for bad in badNonces {
            XCTAssertEqual(FoxyBridge.cardOwnerSignCheck(body("load", "", nonce: bad)), .refuse("bad request"), "nonce \(bad)")
        }
        let badKeys: [Any] = ["", String(key.dropLast(2)), "04" + String(key.dropFirst(2)), key + "00", 5, NSNull()]
        for bad in badKeys {
            XCTAssertEqual(FoxyBridge.cardOwnerSignCheck(body("load", "", key: bad)), .refuse("bad request"), "key \(bad)")
        }
        for missing in ["key", "label", "nonce", "value"] {
            var partial = body("load", "")
            partial[missing] = nil
            XCTAssertEqual(FoxyBridge.cardOwnerSignCheck(partial), .refuse("bad request"), "no \(missing)")
        }
        XCTAssertEqual(FoxyBridge.cardOwnerSignCheck([:]), .refuse("bad request"))
    }

    func testCounterAdvanceTakesASafeInteger() {
        for next in [0, 12, 9_007_199_254_740_991] as [Any] {
            guard case .ok = FoxyBridge.counterAdvanceCheck(["keysetId": v00, "next": next]) else {
                XCTFail("\(next) refused")
                continue
            }
        }
        XCTAssertEqual(FoxyBridge.counterAdvanceCheck(["keysetId": v00.uppercased(), "next": 4]),
                       .ok(.init(keysetId: v00, next: 4)))
        for next in [-1, 9_007_199_254_740_992, 1.5, "1", false, NSNull()] as [Any] {
            XCTAssertEqual(FoxyBridge.counterAdvanceCheck(["keysetId": v00, "next": next]), .refuse("bad request"), "\(next)")
        }
        XCTAssertEqual(FoxyBridge.counterAdvanceCheck(["next": 1]), .refuse("bad request"))
    }

    func testCountersImportRefusesTheWholeImportForOneBadEntry() {
        XCTAssertEqual(FoxyBridge.countersImportCheck(["counters": [v00: 3, v00.uppercased(): 9, v01: 0]]),
                       .ok([v00: 9, v01: 0]), "ids that differ only in case are one keyset, at the larger value")
        XCTAssertEqual(FoxyBridge.countersImportCheck(["counters": [String: Any]()]), .ok([:]))
        let bad: [Any?] = [
            nil, "{}", [1, 2],
            [v00: -1], [v00: 1.5], [v00: "3"], [v00: true], [v00: 9_007_199_254_740_992],
            ["00zz": 1], ["I2yN+iRYfkzT": 1], ["0012": 1], [v00: 1, "02" + String(repeating: "ab", count: 32): 1],
        ]
        for counters in bad {
            XCTAssertEqual(FoxyBridge.countersImportCheck(["counters": counters as Any]), .refuse("bad request"),
                           "\(String(describing: counters))")
        }
        var many: [String: Any] = [:]
        for n in 0..<256 { many[String(format: "00%014x", n)] = 1 }
        guard case .ok = FoxyBridge.countersImportCheck(["counters": many]) else { return XCTFail("256 keysets refused") }
        many[String(format: "00%014x", 256)] = 1
        XCTAssertEqual(FoxyBridge.countersImportCheck(["counters": many]), .refuse("bad request"), "no more than the file holds")
    }

    func testCandidateCheck() {
        XCTAssertEqual(FoxyBridge.candidateCheck(["candidate": "abc"]), .ok("abc"))
        for bad in [nil, 5, "", String(repeating: "a", count: 65)] as [Any?] {
            XCTAssertEqual(FoxyBridge.candidateCheck(["candidate": bad as Any]), .refuse("bad request"))
        }
    }

    // MARK: Replies

    func testTheReplyShapes() {
        XCTAssertEqual(FoxyBridge.json(["exists": true]), #"{"exists":true}"#)
        XCTAssertEqual(FoxyBridge.json(["exists": false]), #"{"exists":false}"#)
        XCTAssertEqual(FoxyBridge.json(["created": true]), #"{"created":true}"#)
        XCTAssertEqual(FoxyBridge.json(["adopted": false, "same": true]), #"{"adopted":false,"same":true}"#)
        XCTAssertEqual(FoxyBridge.json(["adopted": true]), #"{"adopted":true}"#)
        XCTAssertEqual(FoxyBridge.json(["wiped": true, "created": true]), #"{"created":true,"wiped":true}"#)
        XCTAssertEqual(FoxyBridge.json(["verified": false]), #"{"verified":false}"#)
        XCTAssertEqual(FoxyBridge.json(["forgotten": true]), #"{"forgotten":true}"#)
        XCTAssertEqual(FoxyBridge.json(["candidate": "0f"]), #"{"candidate":"0f"}"#)
        // key order is JSONSerialization's (digits compared as numbers); the page reads the object
        let counters = FoxyBridge.countersReply([v00: 7, v01: 0])
        let parsed = try? JSONSerialization.jsonObject(with: Data(counters.utf8)) as? [String: [String: Int]]
        XCTAssertEqual(parsed, ["counters": [v00: 7, v01: 0]])
        XCTAssertTrue(counters.hasPrefix("{\"counters\":{"), counters)
        XCTAssertEqual(FoxyBridge.countersReply([:]), #"{"counters":{}}"#)
        XCTAssertEqual(FoxyBridge.json(["keysetId": v00, "next": NSNumber(value: UInt64(9_007_199_254_740_991))]),
                       "{\"keysetId\":\"\(v00)\",\"next\":9007199254740991}")
        // a peek
        XCTAssertEqual(NUT13.reply(keysetId: v00, start: 12, pairs: []),
                       "{\"keysetId\":\"\(v00)\",\"start\":12,\"secrets\":[],\"blindingFactors\":[]}")
    }

    func testTheErrorsThePageReads() {
        XCTAssertEqual(FoxyBridge.problem(CounterStore.Failure.alreadyIssued), "range already issued")
        XCTAssertEqual(FoxyBridge.problem(CounterStore.Failure.unreadable), "the counters could not be read")
        XCTAssertEqual(FoxyBridge.problem(SeedCandidates.Failure.outsideWindow), "outside the restore window")
        XCTAssertEqual(FoxyBridge.problem(SeedCandidates.Failure.unknown), "unknown candidate")
        XCTAssertEqual(FoxyBridge.problem(SeedCandidates.Failure.full), "too many candidates")
        XCTAssertEqual(FoxyBridge.problem(FoxyBridge.Refusal(message: "no seed")), "no seed")
        XCTAssertEqual(FoxyBridge.problem(NUT13.Failure.invalidKey), "the secrets could not be derived")
        // review
        XCTAssertEqual(FoxyBridge.problem(CounterStore.Failure.tooFarAhead), "too far ahead")
        XCTAssertEqual(FoxyBridge.problem(CounterStore.Failure.alreadyImported), "counters were already imported")
        XCTAssertEqual(FoxyBridge.problem(CounterStore.Failure.tooManyKeysets), "too many keysets")
        XCTAssertEqual(FoxyBridge.problem(SeedCandidates.Failure.tooManyKeysets), "too many keysets")
    }

    /// M8: the Replace alert's words, and Face ID or the passcode after its yes.
    func testTheReplaceAlertWarnsAboutWordsSomeoneElseGave() {
        XCTAssertEqual(FoxyBridge.replaceSeedTitle, "Replace this wallet's seed?")
        XCTAssertEqual(FoxyBridge.replaceSeedMessage,
                       "Only replace it with words you wrote down yourself. Whoever gave you these words can take everything this wallet receives.")
        XCTAssertFalse(FoxyBridge.replaceSeedReason.isEmpty)
    }

    // MARK: Moving the page's old words (seedMigrate)

    func testSeedMigrateTakesOnlyABIP39Phrase() throws {
        let wordlist = try XCTUnwrap(BIP39.english)
        func check(_ words: Any?) -> FoxyBridge.NativeCheck<String> {
            FoxyBridge.seedMigrateCheck(["words": words as Any], wordlist: wordlist)
        }
        XCTAssertEqual(check(other), .ok(other))
        XCTAssertEqual(check(abandonAbout), .ok(abandonAbout))
        XCTAssertEqual(check("  " + other.replacingOccurrences(of: " ", with: "\n\t ") + " "), .ok(other),
                       "the spacing around the words is not part of the phrase")
        XCTAssertEqual(check(words(other)), .ok(other), "an array of words")
        XCTAssertEqual(check(other.uppercased()), .ok(other), "capitals folded, as the page may have stored them")
        XCTAssertEqual(check(words(other).map { " " + $0.capitalized + " " }), .ok(other), "an array's words trimmed and folded")
        let twentyFour = String(repeating: "abandon ", count: 23) + "art"
        XCTAssertEqual(check(twentyFour), .ok(twentyFour))
        var checksum = words(other)
        checksum[11] = "year"
        let bad: [Any?] = [
            nil, 5, true, NSNull(), "", ["words": other],
            checksum.joined(separator: " "),                     // every word on the list, the checksum wrong
            words(other).dropLast().joined(separator: " "),      // eleven
            other + " abandon",                                  // thirteen
            String(repeating: "abandon ", count: 11) + "abandon",
            "legal winner thank year wave sausage worth useful legal winner thank foxy",
            [1, 2, 3], words(other) + ["abandon"], Array(repeating: "abandon", count: 25),
            String(repeating: "abandon ", count: 200),
        ]
        for words in bad {
            XCTAssertEqual(check(words), .refuse("bad request"), "\(String(describing: words))")
        }
    }

    func testMigrateWritesWhereNoSeedIsSaved() {
        var written: [String] = []
        let outcome = FoxyBridge.migrate(other, windowOpen: true, saved: .absent) { words in
            written.append(words)
            return nil
        }
        XCTAssertEqual(outcome, .migrated)
        XCTAssertEqual(written, [other])
        XCTAssertEqual(FoxyBridge.migrateReply(outcome).text, #"{"migrated":true}"#)
        XCTAssertNil(FoxyBridge.migrateReply(outcome).error)
    }

    func testMigratingTheSavedSeedChangesNothing() throws {
        let saved = try NUT13.seed(mnemonic: other)
        for open in [true, false] {
            let outcome = FoxyBridge.migrate(other, windowOpen: open, saved: .found(saved)) { _ in
                XCTFail("the saved seed was written again")
                return nil
            }
            XCTAssertEqual(outcome, .same, "window open \(open)")
        }
        let outcome = FoxyBridge.MigrateOutcome.same
        XCTAssertEqual(FoxyBridge.migrateReply(outcome).text, #"{"migrated":false,"same":true}"#)
    }

    func testMigrateNeverWritesOverADifferentSeed() throws {
        let saved = try NUT13.seed(mnemonic: abandonAbout)
        XCTAssertEqual(FoxyBridge.migrate(other, windowOpen: false, saved: .found(saved)) { _ in
            XCTFail("a different saved seed was written over, with the window closed")
            return nil
        }, .different, "closed, it still compares (review M4)")
        let outcome = FoxyBridge.migrate(other, windowOpen: true, saved: .found(saved)) { _ in
            XCTFail("a different saved seed was written over")
            return nil
        }
        XCTAssertEqual(outcome, .different)
        let reply = FoxyBridge.migrateReply(outcome)
        XCTAssertEqual(reply.text, #"{"different":true,"migrated":false}"#)
        XCTAssertNil(reply.error)
        // A seed saved between the read and the write: SeedVault.write reads again
        // and refuses without replace, and the answer is still "different".
        XCTAssertEqual(FoxyBridge.migrate(other, windowOpen: true, saved: .absent) { _ in
            "A different seed is already saved on this phone. Foxy did not replace it."
        }, .different)
        // the replies never carry the words
        for outcome in [FoxyBridge.MigrateOutcome.migrated, .same, .different] {
            XCTAssertFalse(FoxyBridge.migrateReply(outcome).text?.contains("legal") ?? true)
        }
    }

    func testMigrateWithTheWindowClosedAndNoSeedWritesNothing() {
        XCTAssertEqual(FoxyBridge.migrate(other, windowOpen: false, saved: .absent) { _ in
            XCTFail("words written after the window closed")
            return nil
        }, .refused("no migration here"))
        XCTAssertEqual(FoxyBridge.migrateReply(.refused("no migration here")).error, "no migration here")
    }

    func testMigrateWritesNothingWhenTheKeychainDoesNotAnswer() {
        XCTAssertEqual(FoxyBridge.migrate(other, windowOpen: true, saved: .failed) { _ in
            XCTFail("written blind")
            return nil
        }, .refused("the seed could not be read"))
        XCTAssertEqual(FoxyBridge.migrate(other, windowOpen: true, saved: .absent) { _ in "the keychain refused the write" },
                       .refused("the keychain refused the write"))
        XCTAssertEqual(FoxyBridge.migrateReply(.refused("the keychain refused the write")).error, "the keychain refused the write")
        XCTAssertNil(FoxyBridge.migrateReply(.refused("x")).text)
    }

    // MARK: The restore window

    func testTheSavedSeedReachesAThousandPastNext() {
        XCTAssertTrue(RestoreWindow.savedSeedAllowed(start: 0, count: 1000, next: 0))
        XCTAssertFalse(RestoreWindow.savedSeedAllowed(start: 0, count: 1001, next: 0))
        XCTAssertTrue(RestoreWindow.savedSeedAllowed(start: 200, count: 100, next: 0))
        XCTAssertFalse(RestoreWindow.savedSeedAllowed(start: 1000, count: 1, next: 0), "an unknown keyset's next is 0")
        XCTAssertTrue(RestoreWindow.savedSeedAllowed(start: 0, count: 1000, next: 1000), "history before next is open")
        XCTAssertTrue(RestoreWindow.savedSeedAllowed(start: 1000, count: 1000, next: 1000))
        XCTAssertFalse(RestoreWindow.savedSeedAllowed(start: 1999, count: 2, next: 1000))
        XCTAssertFalse(RestoreWindow.savedSeedAllowed(start: 0, count: 0, next: 1000))
        XCTAssertTrue(RestoreWindow.savedSeedAllowed(start: (1 << 53) - 1, count: 1, next: 1 << 53))
        XCTAssertFalse(RestoreWindow.savedSeedAllowed(start: .max, count: 1, next: 0))
    }

    func testACandidateScansFromZeroOneWindowAtATime() {
        XCTAssertTrue(RestoreWindow.candidateAllowed(start: 0, count: 100, servedEnd: 0))
        XCTAssertTrue(RestoreWindow.candidateAllowed(start: 1000, count: 100, servedEnd: 0))
        XCTAssertFalse(RestoreWindow.candidateAllowed(start: 1001, count: 1, servedEnd: 0))
        XCTAssertTrue(RestoreWindow.candidateAllowed(start: 1400, count: 100, servedEnd: 400))
        XCTAssertFalse(RestoreWindow.candidateAllowed(start: 1401, count: 100, servedEnd: 400))
        XCTAssertTrue(RestoreWindow.candidateAllowed(start: 19_000, count: 1000, servedEnd: 19_000))
        XCTAssertFalse(RestoreWindow.candidateAllowed(start: 19_001, count: 1000, servedEnd: 19_001), "past 20,000")
        XCTAssertTrue(RestoreWindow.candidateAllowed(start: 19_999, count: 1, servedEnd: 19_900))
        XCTAssertFalse(RestoreWindow.candidateAllowed(start: 0, count: 0, servedEnd: 0))
        XCTAssertFalse(RestoreWindow.candidateAllowed(start: .max, count: 1, servedEnd: 0))
    }

    // MARK: Typed words, held natively

    func testAtMostTwoCandidatesUnderIdsThatCannotBeGuessed() throws {
        let store = SeedCandidates()
        let a = try store.add(phrase)
        let b = try store.add(other)
        for id in [a, b] {
            XCTAssertEqual(id.count, 32)
            XCTAssertTrue(id.allSatisfy { "0123456789abcdef".contains($0) }, id)
        }
        XCTAssertNotEqual(a, b)
        XCTAssertThrowsError(try store.add(phrase)) { XCTAssertEqual($0 as? SeedCandidates.Failure, .full) }
        XCTAssertEqual(store.count, 2)
        XCTAssertEqual(store.phrase(a), phrase)
        XCTAssertEqual(store.phrase(b), other)
        store.forget(a)
        XCTAssertFalse(store.contains(a))
        XCTAssertNil(store.phrase(a))
        XCTAssertThrowsError(try store.seed(a)) { XCTAssertEqual($0 as? SeedCandidates.Failure, .unknown) }
        XCTAssertNoThrow(try store.add(phrase), "a place is free again")
        store.forgetAll()
        XCTAssertEqual(store.count, 0)
    }

    func testACandidatesSeedIsTheSeedOfItsWords() throws {
        let store = SeedCandidates()
        let id = try store.add(phrase)
        let seed = try store.seed(id)
        XCTAssertTrue(seed.sameBytes(as: try NUT13.seed(mnemonic: phrase)))
        XCTAssertFalse(seed.sameBytes(as: try NUT13.seed(mnemonic: other)))
    }

    func testServingFollowsTheWindowPerKeyset() throws {
        let store = SeedCandidates()
        let id = try store.add(phrase)
        XCTAssertThrowsError(try store.serve(id, keysetId: v00, start: 1001, count: 1)) {
            XCTAssertEqual($0 as? SeedCandidates.Failure, .outsideWindow)
        }
        XCTAssertNoThrow(try store.serve(id, keysetId: v00, start: 0, count: 100))
        XCTAssertNoThrow(try store.serve(id, keysetId: v00, start: 400, count: 100))
        XCTAssertThrowsError(try store.serve(id, keysetId: v00, start: 1501, count: 1), "served to 500: 1500 at most")
        XCTAssertNoThrow(try store.serve(id, keysetId: v00, start: 1500, count: 1))
        XCTAssertNoThrow(try store.serve(id, keysetId: v00.uppercased(), start: 2501, count: 1), "the same keyset in capitals")
        // H1: another id of the same derivation index continues this window, not a new one from 0
        XCTAssertThrowsError(try store.serve(id, keysetId: "0000000033882270", start: 3503, count: 1))
        XCTAssertNoThrow(try store.serve(id, keysetId: "009a1f29b253e41d", start: 3502, count: 1))
        XCTAssertEqual(store.servedEnds(id), [v00: 3503], "one entry per path, under the first id served")
        // each keyset from its own zero
        XCTAssertThrowsError(try store.serve(id, keysetId: v01, start: 1001, count: 1))
        XCTAssertNoThrow(try store.serve(id, keysetId: v01, start: 0, count: 1))
        XCTAssertThrowsError(try store.serve("0123456789abcdef0123456789abcdef", keysetId: v00, start: 0, count: 1)) {
            XCTAssertEqual($0 as? SeedCandidates.Failure, .unknown)
        }
        // served seeds are the words' seed
        XCTAssertTrue(try store.serve(id, keysetId: v00, start: 0, count: 1).sameBytes(as: try NUT13.seed(mnemonic: phrase)))
    }

    func testACandidateStopsAtTwentyThousandCounters() throws {
        let store = SeedCandidates()
        let id = try store.add(other)
        for start in stride(from: UInt64(0), to: 20_000, by: 1000) {
            // H1: aliases take turns and still share the one 20,000
            let alias = ["009a1f293253e41e", "0000000033882270", "009a1f29b253e41d", "009a1f28b253e41f"][Int(start / 1000) % 4]
            XCTAssertNoThrow(try store.serve(id, keysetId: alias, start: start, count: 1000), "\(start)")
        }
        XCTAssertThrowsError(try store.serve(id, keysetId: v00, start: 20_000, count: 1))
        XCTAssertThrowsError(try store.serve(id, keysetId: v00, start: 19_999, count: 2))
        XCTAssertNoThrow(try store.serve(id, keysetId: v00, start: 19_999, count: 1))
    }

    func testCandidatesGoWhereTheKeptSeedGoes() throws {
        let forgets: [(String, () -> Void)] = [
            ("forgetNativeSeed", SeedVault.forgetNativeSeed),   // the page gone, the background, a seed write or delete
            ("forgetUnlock", SeedVault.forgetUnlock),
            ("pageWillLoad", SeedVault.pageWillLoad),
        ]
        for (name, forget) in forgets {
            _ = try SeedCandidates.shared.add(phrase)
            _ = try SeedCandidates.shared.add(other)
            forget()
            XCTAssertEqual(SeedCandidates.shared.count, 0, name)
        }
        // M6: a write that adopted typed words keeps those, and only those
        let adopted = try SeedCandidates.shared.add(phrase)
        let spare = try SeedCandidates.shared.add(other)
        SeedVault.forgetNativeSeed(keepingCandidate: adopted)
        XCTAssertTrue(SeedCandidates.shared.contains(adopted))
        XCTAssertFalse(SeedCandidates.shared.contains(spare))
        SeedVault.forgetNativeSeed()
        XCTAssertEqual(SeedCandidates.shared.count, 0, "and it goes at the next forget")
    }

    func testACandidateIsServedForAtMost256Keysets() throws {
        let store = SeedCandidates()
        let id = try store.add(phrase)
        for n in 0..<256 { XCTAssertNoThrow(try store.serve(id, keysetId: String(format: "00%014x", n), start: 0, count: 1)) }
        XCTAssertThrowsError(try store.serve(id, keysetId: String(format: "00%014x", 256), start: 0, count: 1)) {
            XCTAssertEqual($0 as? SeedCandidates.Failure, .tooManyKeysets)
        }
        XCTAssertNoThrow(try store.serve(id, keysetId: String(format: "00%014x", 5), start: 1, count: 1), "a keyset already served")
    }

    // MARK: The verify quiz

    // The scramble is no longer the page's: SeedScreenTests checks it is drawn
    // from the system's random source (review L3).

    private func tile(_ quiz: SeedQuiz, _ word: String) -> Int {
        quiz.pool.indices.first { quiz.pool[$0] == word && !quiz.used[$0] } ?? -1
    }

    func testTappingTheWordsInOrderFinishes() {
        let list = words(phrase)
        var quiz = SeedQuiz(words: list)
        XCTAssertEqual(Set(quiz.pool), Set(list))
        for (n, word) in list.enumerated() {
            XCTAssertFalse(quiz.isComplete)
            XCTAssertEqual(quiz.tap(tile(quiz, word)), n == list.count - 1 ? .done : .right)
        }
        XCTAssertTrue(quiz.isComplete)
        XCTAssertEqual(quiz.picked, list)
        XCTAssertEqual(quiz.tap(0), .ignored, "a finished quiz takes no more taps")
    }

    func testAWrongTapIsFlaggedAndStartsAgain() {
        let list = words(phrase)
        var quiz = SeedQuiz(words: list)
        let first = tile(quiz, list[0])
        XCTAssertEqual(quiz.tap(first), .right)
        XCTAssertEqual(quiz.tap(first), .ignored, "a placed tile")
        XCTAssertEqual(quiz.tap(tile(quiz, list[1])), .right)
        XCTAssertEqual(quiz.tap(tile(quiz, list[7])), .wrong(expected: 3))
        XCTAssertEqual(quiz.picked, [])
        XCTAssertFalse(quiz.used.contains(true))
        XCTAssertEqual(quiz.tap(tile(quiz, list[0])), .right, "and it starts again from the first word")
        XCTAssertEqual(quiz.tap(-1), .ignored)
        XCTAssertEqual(quiz.tap(12), .ignored)
        XCTAssertFalse(SeedQuiz(words: []).isComplete)
    }

    func testAPhraseWithARepeatedWordCanBeFinished() {
        let list = words("abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about")
        var quiz = SeedQuiz(words: list)
        var last: SeedQuiz.Tap = .ignored
        for word in list { last = quiz.tap(tile(quiz, word)) }
        XCTAssertEqual(last, .done)
        XCTAssertTrue(quiz.isComplete)
    }

    // MARK: The entry screen

    func testTypingIsLowerCaseLettersAndAPastedPhraseSpreads() {
        let empty = Array(repeating: "", count: 12)
        XCTAssertEqual(SeedEntry.apply("Abandon", at: 0, to: empty)[0], "abandon")
        XCTAssertEqual(SeedEntry.apply(" zoo1 ", at: 3, to: empty)[3], "zoo")
        XCTAssertEqual(SeedEntry.apply("", at: 3, to: SeedEntry.apply("zoo", at: 3, to: empty))[3], "")
        let pasted = SeedEntry.apply("1. Legal 2. winner\nthank, year", at: 2, to: empty)
        XCTAssertEqual(pasted, ["", "", "legal", "winner", "thank", "year", "", "", "", "", "", ""])
        let late = SeedEntry.apply(other, at: 10, to: empty)
        XCTAssertEqual(late.count, 12)
        XCTAssertEqual(Array(late[10...]), ["legal", "winner"], "a phrase pasted near the end stops at the twelfth cell")
        XCTAssertEqual(SeedEntry.apply(other, at: 0, to: empty), words(other))
        XCTAssertEqual(SeedEntry.apply("zoo", at: 12, to: empty), empty)
        XCTAssertEqual(SeedEntry.parts("über café"), ["ber", "caf"], "only a to z are letters of a seed word")
        XCTAssertEqual(SeedEntry.parts("\u{FF41}\u{FF42}\u{FF41}\u{FF4E}\u{FF44}\u{FF4F}\u{FF4E} \u{FF3A}\u{FF2F}\u{FF2F}"), ["abandon", "zoo"],
                       "fullwidth letters are read in NFKD form, as BIP-39 reads them: the words they are")
    }

    func testTheCheckOfTypedWords() throws {
        let wordlist = try XCTUnwrap(BIP39.english)
        let valid = words(other)
        XCTAssertEqual(SeedEntry.check(valid, wordlist: wordlist), .init(unknown: [], filled: 12, valid: true))
        var typo = valid
        typo[4] = "wav"
        XCTAssertEqual(SeedEntry.check(typo, wordlist: wordlist), .init(unknown: [4], filled: 12, valid: false))
        var checksum = valid
        checksum[11] = "year"
        XCTAssertEqual(SeedEntry.check(checksum, wordlist: wordlist), .init(unknown: [], filled: 12, valid: false))
        var partial = valid
        partial[7] = ""
        XCTAssertEqual(SeedEntry.check(partial, wordlist: wordlist), .init(unknown: [], filled: 11, valid: false))
        XCTAssertEqual(SeedEntry.check(Array(repeating: "", count: 12), wordlist: wordlist), .init(unknown: [], filled: 0, valid: false))
        XCTAssertFalse(SeedEntry.check(words(phrase) + ["zoo"], wordlist: wordlist).valid, "twelve cells, not thirteen")
        XCTAssertEqual(SeedEntry.phrase(valid), other)
    }

    // MARK: One screen at a time

    func testScreensComeOneAtATimeAndNeverOverAnAlert() {
        var alert = true
        let queue = ScreenQueue(alertShowing: { alert }, retryEvery: nil)
        var shown: [Int] = []
        var finish: [() -> Void] = []
        for n in 1...3 {
            queue.enqueue { done in
                shown.append(n)
                finish.append(done)
            }
        }
        XCTAssertEqual(shown, [], "an alert is up")
        XCTAssertEqual(queue.waitingCount, 3)
        alert = false
        queue.pump()
        XCTAssertEqual(shown, [1])
        XCTAssertTrue(queue.running)
        finish[0]()
        XCTAssertEqual(shown, [1, 2])
        finish[0]()
        XCTAssertEqual(shown, [1, 2], "a screen that answers twice lets one more through, not two")
        alert = true
        finish[1]()
        XCTAssertEqual(shown, [1, 2], "the next waits for the alert")
        XCTAssertFalse(queue.running)
        alert = false
        queue.pump()
        XCTAssertEqual(shown, [1, 2, 3])
        finish[2]()
        XCTAssertFalse(queue.running)
        XCTAssertEqual(queue.waitingCount, 0)
    }
}

/// The install marker: written, and read back, before anything from a previous
/// installation is removed (WebHostController.forgetSeedIfReinstalled).
///
/// A first write that failed - a full phone - used to be swallowed, and the
/// next launch took the wallet in use for a reinstall and deleted its seed.
final class InstallMarkerTests: XCTestCase {
    /// A disk in memory that can refuse the write, or take it and keep nothing.
    final class StandInDisk: WebHostController.InstallDisk {
        var files: Set<String> = []
        var failWrite = false
        var dropWrite = false
        var writes: [(String, Data.WritingOptions)] = []
        func fileExists(atPath path: String) -> Bool { files.contains(path) }
        func createDirectory(at url: URL) throws {}
        func write(_ data: Data, to url: URL, options: Data.WritingOptions) throws {
            if failWrite { throw CocoaError(.fileWriteOutOfSpace) }
            writes.append((url.path, options))
            if !dropWrite { files.insert(url.path) }
        }
    }

    private let support = URL(fileURLWithPath: "/stand-in/Application Support")
    private var marker: String { support.appendingPathComponent("foxy.install").path }

    func testAMarkerThatCannotBeWrittenRemovesNothingAndIsTriedAgain() {
        let disk = StandInDisk()
        disk.failWrite = true
        var forgotten = 0
        let first = WebHostController.forgetSeedIfReinstalled(disk: disk, support: support) { forgotten += 1 }
        guard case .markerNotWritten = first else { return XCTFail("\(first)") }
        XCTAssertEqual(forgotten, 0, "a seed was removed although no marker could be written")

        // the next launch, with room again: the marker goes down, and only then is anything removed
        disk.failWrite = false
        let second = WebHostController.forgetSeedIfReinstalled(disk: disk, support: support) { forgotten += 1 }
        XCTAssertEqual(second, .firstLaunch)
        XCTAssertEqual(forgotten, 1)
        // and every launch after it is an ordinary one
        XCTAssertEqual(WebHostController.forgetSeedIfReinstalled(disk: disk, support: support) { forgotten += 1 }, .marked)
        XCTAssertEqual(forgotten, 1)
    }

    func testAWriteThatLeavesNoMarkerRemovesNothing() {
        let disk = StandInDisk()
        disk.dropWrite = true
        var forgotten = 0
        let check = WebHostController.forgetSeedIfReinstalled(disk: disk, support: support) { forgotten += 1 }
        XCTAssertEqual(check, .markerNotWritten("not there after writing"))
        XCTAssertEqual(forgotten, 0, "the marker was not read back before the seed went")
    }

    func testTheMarkerIsReadableFromTheFirstUnlockAndWrittenBeforeTheSeedGoes() throws {
        let disk = StandInDisk()
        var markedWhenForgotten = false
        let check = WebHostController.forgetSeedIfReinstalled(disk: disk, support: support) {
            markedWhenForgotten = disk.files.contains(self.marker)
        }
        XCTAssertEqual(check, .firstLaunch)
        XCTAssertTrue(markedWhenForgotten, "the old seed went before the marker was on disk")
        let options = try XCTUnwrap(disk.writes.first?.1)
        XCTAssertEqual(options.intersection(.fileProtectionMask), .completeFileProtectionUntilFirstUserAuthentication,
                       "the marker holds no secret and must be readable before the phone is unlocked again")
    }

    func testAnInstallationWithAMarkerIsLeftAlone() {
        let disk = StandInDisk()
        disk.files.insert(marker)
        var forgotten = 0
        XCTAssertEqual(WebHostController.forgetSeedIfReinstalled(disk: disk, support: support) { forgotten += 1 }, .marked)
        XCTAssertEqual(forgotten, 0)
        XCTAssertTrue(disk.writes.isEmpty)
    }
}
