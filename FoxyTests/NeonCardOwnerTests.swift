import XCTest
@testable import Foxy

/// The neon audit's highs of 2026-11-25 in the owner key's rules and the lock-key index (FOXY-HIGH-16, 17, 18, 19), each the
/// probe that showed it (Local/reports/neon-audit) turned round: what it showed is now refused, and what the keeper and a
/// restore need still works. In tools/nativetests and FoxyTests alike.
final class NeonCardOwnerTests: XCTestCase {
    private let key: [UInt8] = [0x02] + [UInt8](repeating: 0x33, count: 32)
    private let nonce = [UInt8](repeating: 1, count: 16)
    private func u32(_ n: UInt32) -> [UInt8] { [UInt8(n >> 24), UInt8(n >> 16 & 255), UInt8(n >> 8 & 255), UInt8(n & 255)] }

    /// A block header (80 bytes) whose time (bytes 68 to 71, little-endian) is `time`.
    private func header(_ time: UInt32) -> [UInt8] {
        var h = [UInt8](repeating: 0xAB, count: 80)
        h[68] = UInt8(time & 255); h[69] = UInt8(time >> 8 & 255); h[70] = UInt8(time >> 16 & 255); h[71] = UInt8(time >> 24)
        return h
    }

    private func ownedSeen() -> CardOwner.Seen {
        var seen = CardOwner.Seen()
        seen.key = key; seen.owned = true
        return seen
    }

    private let now = Date(timeIntervalSince1970: 1_790_000_000)

    // MARK: FOXY-HIGH-17: REFRESH signs unasked only for a header near this phone's clock

    func testARefreshSignsUnaskedOnlyForAHeaderNearThePhonesClock() {
        let seen = ownedSeen()
        let t = UInt32(now.timeIntervalSince1970)
        func unasked(_ value: [UInt8]) -> Bool {
            let r = CardOwner.SignRequest(key: key, label: .refresh, nonce: nonce, value: value)
            XCTAssertTrue(r.isWellFormed)
            return CardOwner.signsUnasked(r, seen: seen, now: now)
        }
        // today's, either form, inside three hours either way
        XCTAssertTrue(unasked(header(t)))
        XCTAssertTrue(unasked(header(t - 3 * 3600)))
        XCTAssertTrue(unasked(header(t + 3 * 3600)))
        XCTAssertTrue(unasked(header(t - 600) + [0x01]), "the back form with a fresh header")
        // a day back, or ahead, in either form: asks nobody, so is not signed (the probe's 80 zeros were time 0)
        XCTAssertFalse(unasked(header(t - 3 * 3600 - 1)))
        XCTAssertFalse(unasked(header(t + 3 * 3600 + 1)))
        XCTAssertFalse(unasked(header(t - 86_400) + [0x01]), "the 81-byte rewind form with yesterday's header")
        XCTAssertFalse(unasked([UInt8](repeating: 0, count: 80) + [0x01]), "the neon probe's header")
        let probe = CardOwner.SignRequest(key: key, label: .refresh, nonce: nonce, value: [UInt8](repeating: 0, count: 80) + [0x01])
        XCTAssertNil(CardOwner.way(probe, seen: seen, yeses: [], lifts: [], pegs: [], now: now))
    }

    // MARK: FOXY-HIGH-19: the lock-key index never past the walk's end

    private func store(now: @escaping () -> Date = Date.init) throws -> CounterStore {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("neon-fix-p2pk-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: folder) }
        return CounterStore(directory: folder, now: now)
    }

    /// R4 (review of the neon fixes, as Android's CardNeonAuditTest): 312 calls of 64 reached 20,000 and refused every later request
    /// for good. Now a burst of `P2PK.reserveBurst`, one more every `P2PK.reserveRefill` seconds, and `P2PK.mostReservedPerDay` in a
    /// UTC day at the most, kept on disk across a relaunch; a restore is never held back.
    func testReservingOverAndOverIsHeldToAPaceAndCannotUseUpTheWalk() throws {
        var t: TimeInterval = 1_000_000
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("neon-fix-p2pk-pace-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: folder) }
        let counters = CounterStore(directory: folder, now: { Date(timeIntervalSince1970: t) })
        var calls = 0
        while true {
            do { _ = try counters.p2pkReserve(count: 64); calls += 1 } catch {
                XCTAssertEqual(error as? CounterStore.Failure, .tooManyLockKeys); break
            }
            if calls > 400 { return XCTFail("never held") }
        }
        XCTAssertEqual(calls, P2PK.reserveBurst / 64, "the burst")
        XCTAssertEqual(try counters.p2pkNext(), UInt64(P2PK.reserveBurst))
        XCTAssertEqual(CounterStore.Failure.tooManyLockKeys.message, "too many lock keys asked for; try again later")
        // what the page's pool asks (8) comes back with time
        t += TimeInterval(8 * P2PK.reserveRefill - 1)
        XCTAssertThrowsError(try counters.p2pkReserve(count: 8), "not yet earned")
        t += 1
        XCTAssertEqual(try counters.p2pkReserve(count: 8), UInt64(P2PK.reserveBurst))
        // a clock run on as far as a script likes, within the day, still stops at the day's most
        var total = P2PK.reserveBurst + 8
        while true {
            t += TimeInterval(64 * P2PK.reserveRefill)
            XCTAssertLessThan(t, 86_400 * 12, "the same UTC day")
            do { _ = try counters.p2pkReserve(count: 64); total += 64 } catch { break }
            if total > 20_000 { return XCTFail("never held") }
        }
        XCTAssertLessThanOrEqual(total, P2PK.mostReservedPerDay, "one day")
        XCTAssertLessThan(try counters.p2pkNext(), P2PK.lastScanned / 5, "nowhere near the walk's end")
        // a clock set back refills nothing
        t -= 1_000_000
        XCTAssertThrowsError(try counters.p2pkReserve(count: 64), "the day's most")
        t += 1_000_000
        // a real restore is never held back: a scan, and a key found in use far on, moves next past it (a restore the person
        // started, B4-H13: the keeper 2026-12-02, 6b)
        counters.restoreStarted()
        counters.noteP2PKServed(end: P2PK.lastScanned)
        XCTAssertTrue(try counters.p2pkConfirm(15_000))
        XCTAssertEqual(try counters.p2pkNext(), 15_001)
        // Foxy opened again the same day: its burst is new, the day's count is not
        let again = CounterStore(directory: folder, now: { Date(timeIntervalSince1970: t) })
        XCTAssertThrowsError(try again.p2pkReserve(count: 64), "a relaunch does not reset the day") {
            XCTAssertEqual($0 as? CounterStore.Failure, .tooManyLockKeys)
        }
        // and the next UTC day reserves again from there
        t = (floor(t / 86_400) + 1) * 86_400
        let later = CounterStore(directory: folder, now: { Date(timeIntervalSince1970: t) })
        XCTAssertEqual(try later.p2pkReserve(count: 8), 15_001)
        // the pace itself
        XCTAssertEqual(P2PK.pace(.init(), taking: 1, at: 50).0, .init(bucket: 255, at: 50, day: 0, used: 1))
        XCTAssertFalse(P2PK.pace(.init(bucket: 7, at: 50, day: 0, used: 9), taking: 8, at: 59).1, "nine seconds earn nothing")
        XCTAssertEqual(P2PK.pace(.init(bucket: 7, at: 50, day: 0, used: 9), taking: 8, at: 65).0, .init(bucket: 0, at: 60, day: 0, used: 17))
        XCTAssertTrue(P2PK.pace(.init(bucket: 256, at: 86_399, day: 0, used: 2_000), taking: 8, at: 86_400).1, "a new UTC day")
        XCTAssertFalse(P2PK.pace(.init(bucket: 256, at: 172_800, day: 2, used: 2_000), taking: 8, at: 86_400).1, "a clock set back a day")
    }

    /// Review of b32/ios-native, R4: a clock set forward once leaves a day still to come in the day file. It is carried into today once,
    /// never kept as that day, so the next real day starts again (as Android).
    func testADayStillToComeIsCarriedIntoTodayOnce() throws {
        let day: TimeInterval = 86_400
        var t: TimeInterval = 1_000 * day + 100
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("neon-fix-p2pk-future-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: folder) }
        // a year ahead, once
        t += 365 * day
        XCTAssertEqual(try CounterStore(directory: folder, now: { Date(timeIntervalSince1970: t) }).p2pkReserve(count: 8), 0)
        t -= 365 * day
        // the real days after it: 256 a day (a launch's burst) for ten days, each a new launch, all given: 2,560, past one day's most
        var given = 0
        for _ in 0..<10 {
            t += day
            let s = CounterStore(directory: folder, now: { Date(timeIntervalSince1970: t) })
            for _ in 0..<4 { _ = try s.p2pkReserve(count: 64); given += 64 }
        }
        XCTAssertEqual(given, 2_560, "each real day its own count, never the future day's")
        XCTAssertEqual(P2PK.carriedDay(.init(bucket: 0, at: nil, day: 1_400, used: 1_990), at: Int64(1_000 * day)),
                       .init(bucket: 0, at: nil, day: 1_000, used: 1_990), "carried into today")
    }

    func testReservationsStopAtTheWalksEndOutLoud() throws {
        // each call a new launch an hour on, so the pace is not what stops them (testReservingOverAndOverIsHeldToAPace...)
        var clock = Date(timeIntervalSince1970: 2_000_000_000)
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("neon-fix-p2pk-end-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: folder) }
        func launch() -> CounterStore { clock.addTimeInterval(3600); let c = clock; return CounterStore(directory: folder, now: { c }) }
        var refused: Error?
        var calls = 0
        while calls < 400 {
            do { _ = try launch().p2pkReserve(count: 64) } catch { refused = error; break }
            calls += 1
        }
        XCTAssertEqual(refused as? CounterStore.Failure, .pastLockKeys, "313 reservations of 64 are refused out loud")
        XCTAssertEqual(calls, 312)
        let s = launch()
        XCTAssertLessThanOrEqual(try s.p2pkNext(), P2PK.lastScanned)
        XCTAssertEqual(CounterStore.Failure.pastLockKeys.message, "past the lock keys a restore walks")
        // what is left below the end is still handed out, one at a time
        let left = Int(P2PK.lastScanned - (try s.p2pkNext()))
        for _ in 0..<left { _ = try s.p2pkReserve(count: 1) }
        XCTAssertEqual(try s.p2pkNext(), P2PK.lastScanned)
        XCTAssertThrowsError(try s.p2pkReserve(count: 1))
        // a peek still answers
        XCTAssertEqual(try s.p2pkReserve(count: 0), P2PK.lastScanned)
    }

    func testOneReservationIsAtMostSixtyFour() throws {
        let s = try store()
        XCTAssertThrowsError(try s.p2pkReserve(count: P2PK.mostReserved + 1))
        XCTAssertEqual(try s.p2pkNext(), 0)
        XCTAssertEqual(try s.p2pkReserve(count: 1), 0, "normal use goes on")
        XCTAssertEqual(try s.p2pkReserve(count: 4), 1)
        XCTAssertEqual(try s.p2pkNext(), 5)
    }

    // MARK: FOXY-HIGH-18: a claim only with this phone's own owner key for the card

    func testAClaimIsSentOnlyWithThisPhonesOwnerKeyForTheCard() {
        let ours: [UInt8] = [0x04] + [UInt8](repeating: 0x55, count: 64)
        let foreign: [UInt8] = [0x04] + [UInt8](repeating: 0x77, count: 64)
        func claim(_ owner: [UInt8], tail: [UInt8] = []) -> [UInt8] { [0xB0, 0x43, 0x00, 0x00, UInt8(65 + tail.count)] + owner + tail }
        let noted = [key: ours]
        XCTAssertTrue(CardOwner.claimSendable(claim(ours), key: key, ours: noted))
        XCTAssertTrue(CardOwner.claimSendable(claim(ours, tail: header(1) + [UInt8](repeating: 9, count: 16)), key: key, ours: noted))
        XCTAssertFalse(CardOwner.claimSendable(claim(foreign), key: key, ours: noted), "the neon probe's foreign key")
        XCTAssertFalse(CardOwner.claimSendable(claim(ours), key: nil, ours: noted), "no card key in this tap")
        XCTAssertFalse(CardOwner.claimSendable(claim(ours), key: key, ours: [:]), "no owner key derived for the card")
        XCTAssertFalse(CardOwner.claimSendable([0xB0, 0x43, 0x00, 0x00, 3, 1, 2, 3], key: key, ours: noted), "no key at all")
        // the c seal (P1 = 1) and every other command are not claims
        XCTAssertTrue(CardOwner.claimSendable([0xB0, 0x43, 0x01, 0x00, 4, 1, 2, 3, 4], key: nil, ours: [:]))
        XCTAssertTrue(CardOwner.claimSendable([0xB0, 0x40, 0x00, 0x00, 4, 0x31, 0x32, 0x33, 0x34], key: nil, ours: [:]))
    }

    // MARK: FOXY-HIGH-16: an unproved device's figures and record are never kept as the keeper's

    /// The neon probe, turned round: an unproved device's 999,999,999 figures are not adopted, so a limit to them does not sign.
    func testAnUnprovedDevicesFiguresAreNotAdoptedAndALimitToThemAsks() {
        var seen = ownedSeen()
        seen.granted = true
        seen.limits = [.day: 999_999_999, .tap: 999_999_999, .noPin: 999_999_999]
        seen.rate = 1_000; seen.said = 1_000; seen.budget = 7; seen.window = 0; seen.unit = 0x00
        XCTAssertNil(CardOwner.figuresAdopted(card: key, seen: seen, pegs: [], lifted: false))
        XCTAssertFalse(CardOwner.seedsAgreed(card: key, seen: seen, pegs: []))
        XCTAssertNil(CardOwner.recordAdopted(card: key, seen: seen, pegs: []))
        // proved in this tap, the same answers are the card's own and are kept
        var proved = seen
        proved.proved = true
        XCTAssertEqual(CardOwner.figuresAdopted(card: key, seen: proved, pegs: [], lifted: false)?[.noPin], 999_999_999)
        XCTAssertTrue(CardOwner.seedsAgreed(card: key, seen: proved, pegs: []))
        // and later, on the real card, unproved, with nothing of the device's kept: the raise asks
        let peg = CardOwner.Peg(card: key).with(rate: 1_000)
        var real = seen
        real.limits = [.day: 50_000, .tap: 10_000, .noPin: 5_000]
        var v = u32(999_999_999) + u32(999_999_999) + u32(999_999_999)
        v.append(7); v += u32(1_000); v.append(0)
        let r = CardOwner.SignRequest(key: key, label: .setLimit, nonce: nonce, value: v)
        XCTAssertFalse(CardOwner.signsUnasked(r, seen: real, pegs: [peg]))
    }

    private func record(unit: UInt8, mint: String) -> [UInt8] {
        let m = Array(mint.utf8)
        var out: [UInt8] = [unit]
        out += [UInt8](repeating: 0x22, count: 33)
        out.append(0x04)
        out += [UInt8](repeating: 0x33, count: 64)
        out.append(UInt8(m.count))
        out += m
        return out
    }

    /// A record with nobody asked is held to the mint and unit kept for the card, never to what an unproved tap's record says.
    func testARecordUnaskedIsHeldToThePegsMintAndUnit() {
        let home = "https://mint.home", other = "https://mint.other"
        let pinned = CardOwner.Peg(card: key).settled(record: (0x00, Array(home.utf8)), budget: 7, window: 0)
        func unasked(_ value: [UInt8], _ seen: CardOwner.Seen, _ pegs: [CardOwner.Peg]) -> Bool {
            let r = CardOwner.SignRequest(key: key, label: .setCard, nonce: nonce, value: value)
            return CardOwner.signsUnasked(r, seen: seen, pegs: pegs)
        }
        // a relay that rewrote GET_CARD to the other mint, and a record "at the card's own mint" that is the other one
        var relayed = ownedSeen()
        relayed.unit = 0x00; relayed.mint = Array(other.utf8)
        XCTAssertFalse(unasked(record(unit: 0, mint: other), relayed, [pinned]))
        relayed.proved = true
        XCTAssertFalse(unasked(record(unit: 0, mint: other), relayed, [pinned]), "proved or not: the peg is what counts")
        XCTAssertFalse(unasked(record(unit: 1, mint: home), relayed, [pinned]), "the unit is kept with the mint")
        XCTAssertTrue(unasked(record(unit: 0, mint: home), relayed, [pinned]), "the card's own mint, as kept, still signs")
        // nothing kept: only a tap the card proved its key in stands for its record
        var unproved = ownedSeen()
        unproved.unit = 0x00; unproved.mint = Array(home.utf8)
        XCTAssertFalse(unasked(record(unit: 0, mint: home), unproved, []))
        unproved.proved = true
        XCTAssertTrue(unasked(record(unit: 0, mint: home), unproved, []))
    }

    /// What a proved read adds to the peg: the record (unit and mint together), the budget and the switch, where none are kept.
    func testAProvedReadKeepsTheRecordWhereNoneIsKept() throws {
        var seen = ownedSeen()
        seen.proved = true; seen.unit = 0x01; seen.mint = Array("https://m".utf8); seen.budget = 9; seen.window = 1
        let made = try XCTUnwrap(CardOwner.recordAdopted(card: key, seen: seen, pegs: []))
        XCTAssertEqual(made.unit, 0x01); XCTAssertEqual(made.mint, Array("https://m".utf8))
        XCTAssertEqual(made.budget, 9); XCTAssertEqual(made.window, 1)
        // once kept, a later read that says otherwise moves nothing
        var later = seen
        later.unit = 0x00; later.mint = Array("https://x".utf8); later.budget = 3; later.window = 0
        XCTAssertNil(CardOwner.recordAdopted(card: key, seen: later, pegs: [made]))
        // a peg kept before this was gets the record added, its figures as they were
        let old = CardOwner.Peg(card: key).with([.day: 10]).with(rate: 900)
        let grown = try XCTUnwrap(CardOwner.recordAdopted(card: key, seen: seen, pegs: [old]))
        XCTAssertEqual(grown.day, 10); XCTAssertEqual(grown.rate, 900); XCTAssertEqual(grown.unit, 0x01)
        // a peg kept before this was still reads (no record in its JSON)
        let json = try JSONEncoder().encode([old])
        let read = try JSONDecoder().decode([CardOwner.Peg].self, from: json)
        XCTAssertEqual(read, [old]); XCTAssertNil(read[0].mint)
    }

    /// A limit's budget and switch, and the re-peg's unit, are the peg's where kept.
    /// Review of b32/ios-native, R2: cardOwnerNeedsProof. A read that asks no proof asks it after all where the phone keeps none of the
    /// card's record, budget or switch (a card set up before they were kept), and not once it proved its key in this tap or all are kept.
    func testAReadAsksTheProofOnlyWhereNothingIsKept() {
        let full = CardOwner.Peg(card: key).with(rate: 1_000).settled(record: (0x01, Array("https://m".utf8)), budget: 7, window: 1)
        let old = CardOwner.Peg(card: key).with([.day: 0, .tap: 500, .noPin: 200]).with(rate: 1_000)
        var seen = CardOwner.Seen(); seen.key = key
        XCTAssertTrue(CardOwner.needsProof(card: key, seen: seen, pegs: [old]), "a peg kept before this build")
        XCTAssertTrue(CardOwner.needsProof(card: key, seen: seen, pegs: []), "none kept")
        XCTAssertTrue(CardOwner.needsProof(card: key, seen: seen, pegs: nil), "a keychain that would not answer")
        XCTAssertTrue(CardOwner.needsProof(card: key, seen: seen, pegs: [CardOwner.Peg(card: key).settled(record: nil, budget: 7, window: 1)]),
                      "a budget without the record")
        XCTAssertFalse(CardOwner.needsProof(card: key, seen: seen, pegs: [full]), "all kept: no second spent")
        seen.proved = true
        XCTAssertFalse(CardOwner.needsProof(card: key, seen: seen, pegs: [old]), "proved in this tap")
        var other = seen; other.key = [0x03] + [UInt8](repeating: 0x44, count: 32)
        XCTAssertTrue(CardOwner.needsProof(card: key, seen: other, pegs: [old]), "another card's proof is not this one's")
    }

    func testTheBudgetSwitchAndUnitOfALimitAreThePegs() {
        let pinned = CardOwner.Peg(card: key).with([.day: 50_000, .tap: 10_000, .noPin: 5_000]).with(rate: 1_000)
            .settled(record: (0x01, Array("https://m".utf8)), budget: 7, window: 0)
        var seen = ownedSeen()
        seen.limits = [.day: 50_000, .tap: 10_000, .noPin: 5_000]
        seen.rate = 1_000; seen.said = 1_000
        // a relay that says a budget of 30 and a bitcoin unit
        seen.budget = 30; seen.window = 1; seen.unit = 0x00; seen.proved = true
        func limit(_ day: UInt32, budget: UInt8, window: UInt8) -> CardOwner.SignRequest {
            var v = u32(day) + u32(10_000) + u32(5_000)
            v.append(budget); v += u32(1_000); v.append(window)
            return CardOwner.SignRequest(key: key, label: .setLimit, nonce: nonce, value: v)
        }
        XCTAssertTrue(CardOwner.signsUnasked(limit(50_000, budget: 7, window: 0), seen: seen, pegs: [pinned]), "the kept budget")
        XCTAssertFalse(CardOwner.signsUnasked(limit(50_000, budget: 30, window: 1), seen: seen, pegs: [pinned]), "the said one")
        // a dollar card as kept: its figures never re-peg, whatever unit the tap says
        XCTAssertFalse(CardOwner.signsUnasked(limit(60_000, budget: 7, window: 0), seen: seen, pegs: [pinned]))
        let bitcoin = CardOwner.Peg(card: key).with([.day: 50_000, .tap: 10_000, .noPin: 5_000]).with(rate: 1_000)
            .settled(record: (0x00, Array("https://m".utf8)), budget: 7, window: 0)
        XCTAssertTrue(CardOwner.signsUnasked(limit(60_000, budget: 7, window: 0), seen: seen, pegs: [bitcoin]), "re-pegged")
        // an unproved tap with nothing kept for its settings: a limit carrying them asks
        var unproved = seen
        unproved.proved = false; unproved.budget = 7; unproved.window = 0
        let noSettings = CardOwner.Peg(card: key).with([.day: 50_000, .tap: 10_000, .noPin: 5_000]).with(rate: 1_000)
        XCTAssertFalse(CardOwner.signsUnasked(limit(50_000, budget: 7, window: 0), seen: unproved, pegs: [noSettings]))
        unproved.proved = true
        XCTAssertTrue(CardOwner.signsUnasked(limit(50_000, budget: 7, window: 0), seen: unproved, pegs: [noSettings]))
        /* R3: the keeper's-yes and lift paths judge the budget and switch by proved answers too: an unproved tap's own are not the
         * card's where nothing is kept, and a kept one wins over a proved tap's */
        unproved.proved = false
        XCTAssertFalse(CardOwner.settingsKept(limit(0, budget: 7, window: 0), seen: unproved, pegs: [noSettings]))
        XCTAssertTrue(CardOwner.settingsKept(limit(0, budget: 7, window: 0), seen: unproved, pegs: [pinned]), "the kept ones, proved or not")
        unproved.proved = true
        XCTAssertTrue(CardOwner.settingsKept(limit(0, budget: 7, window: 0), seen: unproved, pegs: [noSettings]))
        XCTAssertFalse(CardOwner.settingsKept(limit(0, budget: 30, window: 1), seen: seen, pegs: [pinned]))
    }
}
