import XCTest
#if canImport(FoxyNotify)
@testable import FoxyNotify
@testable import FoxyBetaReports
@testable import FoxyNostr
@testable import FoxyNetDiary
#else
@testable import Foxy
#endif

/// The outside audit #3 of the app (Build 34, Local/reports/build34/VERIFY-FIX-r3-app.md): IOS-H1 (the look's REQs only
/// under the seed they were kept under, never with no seed known), IOS-M1 (a command that takes a plain "250 OK" waits for
/// the CLOSECIRCUITs out), IOS-M2 (the page's background look only while the run is still quiet and Foxy still away).
/// Rules run; files that need the app are read as source. Runs in tools/nativetests and in FoxyTests.
final class AuditR3AppTests: XCTestCase {
    typealias R = SomethingNewRules

    private func source(_ path: String) throws -> String {
        try String(contentsOf: repoRoot().appendingPathComponent(path), encoding: .utf8)
    }

    private func block(_ s: String, from start: String, to end: String) throws -> String {
        let a = try XCTUnwrap(s.range(of: start), "no \(start)")
        let b = try XCTUnwrap(s.range(of: end, range: a.upperBound..<s.endIndex), "no end after \(start)")
        return String(s[a.lowerBound..<b.upperBound])
    }

    private let req = R.Req(since: 1, keys: Array(repeating: String(repeating: "ab", count: 32), count: 48))

    /// IOS-H1: with no seed known now, `underSeed` keeps what is kept as it is (look included); the REQs it may send are the
    /// seed-checked ones, so none go. The look's sender (SomethingNew.lookAsks) asks the seed-checked rule.
    func testNoLookIsSentWithNoSeedKnown() throws {
        var k = R.Kept(salt: String(repeating: "5a", count: 32))
        k.look = R.Look(day: 100, today: [req], tomorrow: [req], plan: "p", next: "n")
        k.seed = "aaaa"
        let unknown = R.underSeed(k, tag: nil)
        XCTAssertNotNil(unknown.look, "kept as it is while the seed is not known")
        XCTAssertTrue(R.lookReqs(unknown, day: 100, tag: nil).isEmpty, "nothing sent with no seed known")
        XCTAssertEqual(R.lookReqs(R.underSeed(k, tag: "aaaa"), day: 100, tag: "aaaa").count, 1, "its own seed: sent")
        var noted = k; noted.seed = nil
        XCTAssertTrue(R.lookReqs(R.underSeed(noted, tag: nil), day: 100, tag: nil).isEmpty, "kept with no seed noted, none known")
        let s = try source("Foxy/Notify/SomethingNew.swift")
        let asks = try block(s, from: "static func lookAsks(day:", to: "\n    }\n")
        XCTAssertTrue(asks.contains("return SomethingNewRules.lookReqs(k, day: day, tag: tag)"), "the look asks the seed-checked rule")
        XCTAssertFalse(asks.contains("lookReqs(k.look, day: day)"), "never the unchecked one")
    }

    /// IOS-M2: the page's background look starts only while the page is still kept quiet and Foxy is still in the background;
    /// Foxy brought to the front while Tor came up skips it, so the look's flag (`newLookingUntil`) is never set again then.
    func testThePageLooksOnlyWhileQuietAndAway() throws {
        XCTAssertTrue(R.pageLooks(plan: .look, quiet: true, background: true, wait: 10))
        XCTAssertFalse(R.pageLooks(plan: .look, quiet: false, background: true, wait: 10), "came to the front: told the route, never quiet again")
        XCTAssertFalse(R.pageLooks(plan: .look, quiet: true, background: false, wait: 10), "on screen")
        XCTAssertFalse(R.pageLooks(plan: .peek, quiet: true, background: true, wait: 10))
        XCTAssertFalse(R.pageLooks(plan: .look, quiet: true, background: true, wait: 1.4), "too little time")
        let w = try source("Foxy/Notify/SomethingNewWake.swift")
        XCTAssertTrue(w.contains("if SomethingNewRules.pageLooks(plan: plan, quiet: quietPage, background: UIApplication.shared.applicationState == .background, wait: wait()),"))
    }

    /// IOS-M1 (read as source: TorService needs Tor; the behaviour is TorCloseGateTests, FoxyTests): every command that takes a
    /// plain "250 OK" goes only once no CLOSECIRCUIT is out, so Tor.framework's newest-first hand-out can never give it one.
    func testACommandTakingPlainOKWaitsForTheCloses() throws {
        let tor = try source("Foxy/Tor/TorService.swift")
        XCTAssertTrue(tor.contains("static let takesPlainOK: Set<String> = [\"SETCONF\", \"DEL_ONION\", \"SETEVENTS\", \"SIGNAL\"]"))
        let control = try XCTUnwrap(tor.components(separatedBy: "private static func control(").dropFirst().first)
        XCTAssertTrue(control.prefix(2600).contains("if !afterClose, takesPlainOK.contains(command) {"), "gated in the one sender")
        XCTAssertTrue(tor.contains("static func controlWaiting() -> Int { waitingLock.lock(); defer { waitingLock.unlock() }; return waitingCount + afterClosesQueue.count }"),
                      "a command held for the closes counts as waiting, so no new CLOSECIRCUIT goes before it")
    }

    // MARK: The iOS LOW list

    /// A report's two minutes from a beta batch hold with the clock set back (the batch's time ahead of now), as the reply's do
    /// (`replyClaim`): it waited for nothing and went beside the batch. A clock set back past the two minutes is not waited on.
    func testAReportKeepsItsSpacingWithTheClockSetBack() {
        let t0 = Date(timeIntervalSince1970: 2_000_000_000)
        let a = OnionSpacing()
        a.betaTried(t0)
        XCTAssertEqual(a.reportClaim(t0.addingTimeInterval(-30)), 120, accuracy: 0.001, "the clock set back 30 s: the whole two minutes")
        let b = OnionSpacing()
        b.betaTried(t0)
        XCTAssertEqual(b.reportClaim(t0.addingTimeInterval(-3600)), 0, "set back an hour: not held for it")
    }

    /// The bridge's LOWs, read as source (the bridge needs the app): a watch's lookups end as Foxy goes to the background, a
    /// watch's lookup is posted only with Foxy in front, and an answer to the team claims its spacing and posts on the main
    /// queue once its proof of work is done.
    func testTheBridgeLowsAreInPlace() throws {
        let bridge = try source("Foxy/Bridge/FoxyBridge.swift")
        let close = try block(bridge, from: "func closeForBackground() {", to: "\n    }\n")
        XCTAssertTrue(close.contains("endReplyWatch(nil, tellPage: true)"))
        let p = try source("Foxy/Bridge/FoxyBridge+Problem.swift")
        let reply = try block(p, from: "case \"reply\":", to: "case \"replyEnd\":")
        XCTAssertTrue(reply.contains("if !watch.isEmpty, UIApplication.shared.applicationState != .active {"))
        let answer = try block(p, from: "case \"answer\":", to: "case \"facts\":")
        let pow = try XCTUnwrap(answer.range(of: "HelpTeam.answerPost(key: key, caseCode: caseCode, body: text)"))
        let main = try XCTUnwrap(answer.range(of: "DispatchQueue.main.async", range: pow.upperBound..<answer.endIndex))
        let claim = try XCTUnwrap(answer.range(of: "OnionSpacing.shared.replyClaim()"))
        let post = try XCTUnwrap(answer.range(of: "OnionPost.send("))
        XCTAssertTrue(main.lowerBound < claim.lowerBound && claim.lowerBound < post.lowerBound, "claimed and posted on the main queue, after the proof of work")
        let front = try XCTUnwrap(answer.range(of: "guard UIApplication.shared.applicationState == .active else {"), "the answer goes only with Foxy in front")
        XCTAssertTrue(main.lowerBound < front.lowerBound && front.lowerBound < claim.lowerBound)
    }

    /// A wrap the inbox read is told to SOMETHING NEW only once its signature checks out (BIP-340), not on its id alone: the id
    /// covers every field but the signature, so a relay could send the genuine fields under a made-up signature.
    func testAWrapIsToldReadOnlyOnceItsSignatureChecksOut() throws {
        let mine = try NostrCrypto.newKey()
        let inbox = try XCTUnwrap(NostrInbox(asks: [NostrInbox.Wanted(secrets: [mine], since: 1_700_000_000)],
                                             label: "test inbox", onPayment: { _ in }))
        defer { inbox.close() }
        var read: [String] = []
        inbox.onWrapRead = { read.append($0) }
        let genuine = try NostrEvent.giftWrapped(payload: #"{"n":1}"#, receiver: try NostrCrypto.publicKey(of: mine))
        var badSig = genuine
        badSig.sig = String(repeating: "ab", count: 64)
        XCTAssertEqual(NostrEvent.withID(badSig).id, genuine.id, "the same id: the signature is not in it")
        let sub = inbox.asks[0].subscription
        inbox.took("[\"EVENT\",\"\(sub)\"," + NostrEvent.json(badSig) + "]")
        XCTAssertTrue(read.isEmpty, "the genuine fields under a signature that is not: not told read")
        inbox.took("[\"EVENT\",\"\(sub)\"," + NostrEvent.json(genuine) + "]")
        XCTAssertEqual(read, [genuine.id])
    }

    // MARK: Android's findings, the same on iOS (Local/reports/android/VERIFY-FIX-r3-android.md)

    /// M11 parity: a log line keeps no NIP-49 encrypted key, no extended private key, no WIF key, and a phrase or a key with
    /// invisible format characters (\p{Cf}) or compatibility letters (fullwidth) in it is read as it shows and taken out too.
    func testALogLineKeepsNoKeyOfTheOtherShapes() throws {
        let list = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Keychain/bip39-english.txt"), encoding: .utf8)
        LogRedaction.wordSet = Set(list.split(whereSeparator: \.isNewline).map(String.init))
        let words = list.split(whereSeparator: \.isNewline).map(String.init)
        let ncryptsec = "ncryptsec1qgg9947rlpvqu76pj5ecreduf9jxhselq2nae2kghhvd5g7dgjtcxfqtd67p9m0w57lspw8gsq6yphnm8623nsl8xn9j4jdzz84zm3frztj3z7s35vpzmqf6ksu8r89qk5z2zxfmu5gv8th8wclt0h4p"
        let xprv = "xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi"
        let tprv = "tprv8ZgxMBicQKsPd9TeAdPADNnSyH9SSUUbTVeFszDE23Ki6TBB5nCefAdHkK8Fm3qMQR6sHwA56zqRmKmxnHk37JkiFzvncDqoKmPWubu7hDF"
        let wif = "KwDiBf89QgGbjEhKnhXJuH7LrciVrZi3qYjgd9M7rFU73sVHnoWn"
        let wifOld = "5HueCGU8rMjxEXxiPuD5BDku4MkFqeZyd4dZ1jvhTVqvbTLvyTJ"
        for key in [ncryptsec, xprv, tprv, wif, wifOld] {
            let kept = LogRedaction.redact("[foxy] pasted: \(key) ok")
            XCTAssertFalse(kept.contains(String(key.dropFirst(4).prefix(20))), kept)
        }
        let phrase = words.prefix(12).map { "\($0.prefix(2))\u{200B}\($0.dropFirst(2))" }.joined(separator: " ")
        let keptPhrase = LogRedaction.redact("[foxy] seed typed: \(phrase) ok")
        XCTAssertTrue(keptPhrase.contains("<recovery phrase, 12 words, not logged>"), keptPhrase)
        let wide = String(String.UnicodeScalarView(words.prefix(12).joined(separator: " ").unicodeScalars.map { s in
            s.value >= 0x61 && s.value <= 0x7A ? Unicode.Scalar(s.value - 0x61 + 0xFF41)! : s
        }))
        let keptWide = LogRedaction.redact("[foxy] seed typed: \(wide) ok")
        XCTAssertTrue(keptWide.contains("<recovery phrase, 12 words, not logged>"), keptWide)
        // an ordinary line stays as it is
        let plain = "[foxy] tor: 100% in 4210 ms; mint answered 200, 512 sats"
        XCTAssertEqual(LogRedaction.redact(plain), plain)
    }

    /// M1 mirror: a key written twice in a report or an answer is refused. JSONSerialization keeps one of the two and the checks
    /// read that one; the collector's JavaScript keeps the last, so a secret written second, with a \u escape, went past them.
    func testAReportOrAnAnswerWithAKeyWrittenTwiceIsRefused() {
        let code = "FX-7K3Q9P"
        let token = "cashuBo2FteCJodHRwczovL21pbnQuZXhhbXBsZS5vcmdhdWNzYXRhdIGiYWlIAJofKTJT5B5hcIOkYWEBYXN4QDQwN2"
        let esc = "\\u0063" + token.dropFirst()
        var n = 0
        while !ProblemReports.powHolds(code: code, pow: String(n)) { n += 1 }
        let head = "{\"v\":1,\"case\":\"\(code)\",\"pow\":\"\(n)\",\"from\":\"menu\",\"rk\":\"\(String(repeating: "e3", count: 32))\""
        XCTAssertNil(ProblemReports.check(Data((head + ",\"text\":\"stuck\"}").utf8)), "an ordinary report goes")
        XCTAssertNotNil(ProblemReports.check(Data((head + ",\"text\":\"stuck\",\"text\":\"\(esc)\"}").utf8)), "text twice")
        XCTAssertNotNil(ProblemReports.check(Data((head + ",\"text\":\"stuck\",\"t\\u0065xt\":\"\(esc)\"}").utf8)), "text twice, once escaped")
        let answer = "{\"v\":1,\"case\":\"\(code)\",\"req\":\"rq01\",\"ok\":true"
        XCTAssertNil(HelpTeam.answerCheck(Data((answer + "}").utf8), caseCode: code))
        XCTAssertNotNil(HelpTeam.answerCheck(Data((answer + ",\"ok\":false}").utf8), caseCode: code), "ok twice")
        XCTAssertNotNil(HelpTeam.answerCheck(Data((answer + ",\"x\":{\"a\":1,\"a\":\"\(esc)\"}}").utf8), caseCode: code), "twice, nested")
        XCTAssertNil(HelpTeam.answerCheck(Data((answer + ",\"x\":[{\"b\":1},{\"b\":2}],\"y\":\"a\\\"b\"}").utf8), caseCode: code),
                     "the same key in two objects is no repeat")
    }
}
