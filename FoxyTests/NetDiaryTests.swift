import XCTest
#if canImport(FoxyNetDiary)
@testable import FoxyNetDiary
#else
@testable import Foxy
#endif

/// The connection diary's lines and the test mint's request mark
/// (Foxy/Debug/NetDiary.swift), and the field log's redaction run over them
/// (Foxy/Debug/LogRedaction.swift, which FieldLog.write applies to every line).
/// Runs in FoxyTests and in tools/nativetests, where the two files are their own
/// module, FoxyNetDiary.
final class NetDiaryTests: XCTestCase {

    // MARK: The line

    /// Method, host, the path's shape, six of the circuit, the time and the outcome.
    func testARequestLineSaysHowItWentAndNothingElse() {
        let line = NetDiary.line(method: "POST", host: "Mint.Example", path: "/Bitcoin/v1/swap",
                                 circuit: "3fa9c1d2e4b5a6978877665544332211", ms: 812, outcome: "200")
        XCTAssertEqual(line, "[foxy] net: POST mint.example/Bitcoin/v1/swap · circuit 3fa9c1 · 812 ms · 200")
        XCTAssertTrue(line.hasPrefix(NetDiary.prefix))
        XCTAssertFalse(line.contains("3fa9c1d"), "only the first six of the circuit label")
    }

    /// The mark's first six, so a diary line can be found in the test mint's log.
    func testAMarkedRequestCarriesSixOfItsMark() {
        let line = NetDiary.line(method: "GET", host: "testmint.example", path: "/v1/info",
                                 circuit: "aaaaaabbbbbbcccc", ms: 40, outcome: "200", mark: "0123456789abcdef")
        XCTAssertTrue(line.hasSuffix(" · mark 012345"), line)
        XCTAssertFalse(line.contains("6789abcdef"), "never the whole mark")
    }

    /// Every id is ':id': quotes, keysets, a lightning address's name, a block's hash.
    func testIdsAreMasked() {
        let cases: [(String, String)] = [
            ("/v1/info", "/v1/info"),
            ("/v1/keysets", "/v1/keysets"),
            ("/v1/keys", "/v1/keys"),
            ("/v1/keys/009a1f293253e41e", "/v1/keys/:id"),
            ("/v1/keys/00ab", "/v1/keys/:id"),
            ("/v1/mint/quote/bolt11", "/v1/mint/quote/bolt11"),
            ("/v1/mint/quote/bolt11/OdSDeOwYqjc7Ns7OVMdcx7NX0TrTn0", "/v1/mint/quote/bolt11/:id"),
            ("/v1/mint/quote/bolt11/q1", "/v1/mint/quote/bolt11/:id"),
            ("/v1/melt/quote/bolt11/7e1b1c3c-6c6e-4b8e-9f62-5c3e4a7a2b1d", "/v1/melt/quote/bolt11/:id"),
            ("/v1/mint/quote/onchain/abc", "/v1/mint/quote/onchain/:id"),
            ("/Bitcoin/v1/mint/quote/bolt11/abc/extra", "/Bitcoin/v1/mint/quote/bolt11/:id/:id"),
            ("/v1/swap", "/v1/swap"),
            ("/v1/checkstate", "/v1/checkstate"),
            ("/.well-known/lnurlp/alice", "/.well-known/lnurlp/:id"),
            ("/lnurlp/callback/abc", "/lnurlp/:id/:id"),
            ("/api/block/" + String(repeating: "0a", count: 32) + "/header", "/api/block/:id/header"),
            ("/api/blocks/tip/height", "/api/blocks/tip/height"),
            ("/api/address/bc1qxyz", "/api/address/:id"),
            ("/a/u%40b", "/a/:id"),
            ("", "/"),
        ]
        for (path, shape) in cases {
            XCTAssertEqual(NetDiary.pathShape(path), shape, path)
        }
    }

    /// The host: lowercased, a port only when it is not the scheme's own.
    func testTheHostIsShownWithAPortOnlyWhenItMatters() throws {
        XCTAssertEqual(NetDiary.host(of: try XCTUnwrap(URL(string: "https://Mint.Example/v1/info"))), "mint.example")
        XCTAssertEqual(NetDiary.host(of: try XCTUnwrap(URL(string: "https://mint.example:443/v1/info"))), "mint.example")
        XCTAssertEqual(NetDiary.host(of: try XCTUnwrap(URL(string: "https://mint.example:3338/v1/info"))), "mint.example:3338")
    }

    /// A failure in a few words with its code; and "failed", so ERRORS shows it.
    func testFailuresAreShortAndReadAsTrouble() {
        func f(_ code: Int) -> String { NetDiary.failure(NSError(domain: NSURLErrorDomain, code: code)) }
        XCTAssertEqual(f(NSURLErrorTimedOut), "failed: timeout [-1001]")
        XCTAssertEqual(f(NSURLErrorCancelled), "failed: cancelled [-999]")
        XCTAssertEqual(f(NSURLErrorBadURL), "failed: no stream [-1000]")
        XCTAssertEqual(f(NSURLErrorNetworkConnectionLost), "failed: connection lost [-1005]")
        XCTAssertEqual(f(NSURLErrorSecureConnectionFailed), "failed: tls [-1200]")
        XCTAssertEqual(f(-1), "failed: error [-1]")
        XCTAssertEqual(NetDiary.failure(NSError(domain: "Other", code: 7)), "failed: error [Other 7]")
    }

    /// The network's line: the kind, and the costs only when there are any.
    func testTheNetworkLine() {
        XCTAssertEqual(NetDiary.networkLine(kind: "wifi", expensive: false, constrained: false), "[foxy] network: wifi")
        XCTAssertEqual(NetDiary.networkLine(kind: "cellular", expensive: true, constrained: true),
                       "[foxy] network: cellular, expensive, constrained (Low Data Mode)")
        XCTAssertEqual(NetDiary.networkLine(kind: "none", expensive: true, constrained: true), "[foxy] network: none",
                       "no network has no costs")
    }

    // MARK: Redaction of the new lines

    /// FieldLog redacts every line on the way in. An ordinary diary line has
    /// nothing in it to take out, so it is kept as it was written.
    func testRedactionLeavesAnOrdinaryDiaryLineAlone() {
        let lines = [
            NetDiary.line(method: "POST", host: "mint.minibits.cash", path: "/Bitcoin/v1/mint/quote/bolt11/" + String(repeating: "f", count: 64),
                          circuit: String(repeating: "c", count: 32), ms: 20013,
                          outcome: NetDiary.failure(NSError(domain: NSURLErrorDomain, code: NSURLErrorTimedOut)) + " · tor up",
                          mark: "fedcba9876543210"),
            NetDiary.networkLine(kind: "wifi", expensive: true, constrained: false),
        ]
        for line in lines {
            XCTAssertEqual(LogRedaction.redact(line), line)
        }
        XCTAssertTrue(lines[0].contains("/bolt11/:id"), "the quote's hash never reached the line, so redaction had nothing to do")
    }

    /// B3 audit: a recovery phrase never reaches a log, whatever the line calls it.
    func testARecoveryPhraseIsTakenOutOfALine() throws {
        let list = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Keychain/bip39-english.txt"), encoding: .utf8)
        LogRedaction.wordSet = Set(list.split(whereSeparator: \.isNewline).map(String.init))
        let words = list.split(whereSeparator: \.isNewline).map(String.init)
        for count in [12, 15, 18, 21, 24] {
            let phrase = words.prefix(count).joined(separator: " ")
            for shaped in [phrase, phrase.uppercased(), words.prefix(count).joined(separator: ", ")] {
                let kept = LogRedaction.redact("[foxy] seed typed: \(shaped) ok")
                XCTAssertEqual(kept, "[foxy] seed typed: <recovery phrase, \(count) words, not logged> ok", "\(count) words")
            }
            // a numbered list: the first number may stay, no word does
            let numbered = words.prefix(count).enumerated().map { "\($0.offset + 1). \($0.element)" }.joined(separator: " ")
            let kept = LogRedaction.redact("[foxy] seed typed: \(numbered) ok")
            XCTAssertTrue(kept.contains("<recovery phrase, \(count) words, not logged>"), kept)
            XCTAssertFalse(kept.contains(words[1]), kept)
        }
        // a Swift-printed array and a JSON array of the words, and one with escaped newlines
        let twelve = Array(words.prefix(12))
        let printed = "[" + twelve.map { "\"\($0)\"" }.joined(separator: ", ") + "]"
        for shaped in [printed, #"{"words":"# + printed + "}", twelve.joined(separator: "\\n"), twelve.map { "'\($0)'" }.joined(separator: " / ")] {
            let kept = LogRedaction.redact("[foxy] \(shaped) ok")
            XCTAssertTrue(kept.contains("<recovery phrase, 12 words, not logged>"), kept)
            XCTAssertFalse(kept.contains(words[3]), kept)
        }
        // an escaped newline elsewhere in a line with a phrase stays escaped
        let kept = LogRedaction.redact("a\\nb [foxy] " + words.prefix(12).joined(separator: " ") + " c\\td")
        XCTAssertEqual(kept, "a\\nb [foxy] <recovery phrase, 12 words, not logged> c\\td")
        // eleven words, and a long sentence of ordinary words, are left alone
        let eleven = "[foxy] \(words.prefix(11).joined(separator: " ")) xyzzy"
        XCTAssertEqual(LogRedaction.redact(eleven), eleven)
        let plain = "[foxy] the mint answered after a short wait and the token was kept for the next try with no change"
        XCTAssertEqual(LogRedaction.redact(plain), plain)
    }

    /// Red team 2026-11-24: an escaped return, a numbered object, and the gaps Android's FieldLog already takes (a URL's %20 and
    /// +, |, a bullet, a no-break space) no longer let a phrase through; the escapes elsewhere in the line stay as they were.
    func testARecoveryPhraseInTheOtherShapesIsTakenOut() throws {
        let list = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Keychain/bip39-english.txt"), encoding: .utf8)
        LogRedaction.wordSet = Set(list.split(whereSeparator: \.isNewline).map(String.init))
        let twelve = Array(list.split(whereSeparator: \.isNewline).map(String.init).prefix(12))
        let numbered = "{" + twelve.enumerated().map { "\"\($0.offset + 1)\":\"\($0.element)\"" }.joined(separator: ",") + "}"
        let numberedSpaced = "{" + twelve.enumerated().map { "\"\($0.offset + 1)\": \"\($0.element)\"" }.joined(separator: ", ") + "}"
        let pretty = "{\n" + twelve.enumerated().map { "  \"\($0.offset + 1)\": \"\($0.element)\"" }.joined(separator: ",\n") + "\n}"
        for (shaped, why) in [
            (twelve.joined(separator: "\\r\\n"), "escaped CR LF"),
            (twelve.joined(separator: "\\r"), "escaped CR"),
            (numbered, "a numbered object"),
            (numberedSpaced, "a numbered object with spaces"),
            (pretty, "a numbered object, pretty-printed"),
            (twelve.joined(separator: "%20"), "%20"),
            (twelve.joined(separator: "+"), "+"),
            (twelve.joined(separator: " | "), "|"),
            (twelve.joined(separator: " \u{2022} "), "a bullet"),
            (twelve.joined(separator: "\u{00A0}"), "a no-break space"),
        ] {
            let kept = LogRedaction.redact("[foxy] \(shaped) ok")
            XCTAssertTrue(kept.contains("<recovery phrase, 12 words, not logged>"), "\(why): \(kept)")
            XCTAssertFalse(kept.contains(twelve[3]), why)
        }
        let kept = LogRedaction.redact("a\\rb %20x [foxy] " + twelve.joined(separator: " ") + " c\\td")
        XCTAssertEqual(kept, "a\\rb %20x [foxy] <recovery phrase, 12 words, not logged> c\\td")
        let plain = "[foxy] the mint answered after a short wait and the token was kept for the next try with no change"
        XCTAssertEqual(LogRedaction.redact(plain), plain)
    }

    /// Red team 2026-11-24 LOW 3 (the run had been widened three times): a line is judged by what it holds, not by how its
    /// words are joined. Twelve or more listed words, at least twice as many of them different as the line's other different words, go,
    /// in shapes no list of gaps names: objects with longer keys, idx and num keys, `=` and `&` joins.
    func testARecoveryPhraseIsTakenOutWhateverJoinsIt() throws {
        let list = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Keychain/bip39-english.txt"), encoding: .utf8)
        LogRedaction.wordSet = Set(list.split(whereSeparator: \.isNewline).map(String.init))
        let all = list.split(whereSeparator: \.isNewline).map(String.init)
        let twelve = Array(all.prefix(12))
        let byPos = "[" + twelve.enumerated().map { #"{"pos":\#($0.offset + 1),"value":"\#($0.element)"}"# }.joined(separator: ",") + "]"
        let byIdx = "[" + twelve.enumerated().map { #"{"idx":\#($0.offset),"num":\#($0.offset + 1),"id":"\#($0.element)"}"# }.joined(separator: ", ") + "]"
        let pairs = stride(from: 0, to: 12, by: 2).map { "\(twelve[$0])=\(twelve[$0 + 1])" }.joined(separator: "&")
        let keyed = twelve.enumerated().map { "w\($0.offset)=\($0.element)" }.joined(separator: "&")
        let tagged = twelve.map { "<w>\($0)</w>" }.joined()
        for (shaped, why) in [(byPos, "pos and value keys"), (byIdx, "idx, num and id keys"), (pairs, "= and & joins"),
                              (keyed, "numbered keys with = and &"), (tagged, "markup around each word")] {
            let kept = LogRedaction.redact("[foxy] got \(shaped) ok")
            XCTAssertTrue(kept.contains("<recovery phrase, 12 words, not logged>"), "\(why): \(kept)")
            for w in twelve { XCTAssertFalse(kept.contains(w), "\(why): \(w) in \(kept)") }
        }
        // a phrase with a word twice is still twelve words
        let twice = Array(all.prefix(11)) + [all[0]]
        let kept = LogRedaction.redact(#"[foxy] {"# + twice.enumerated().map { #""pos\#($0.offset)":"\#($0.element)""# }.joined(separator: ",") + "}")
        XCTAssertFalse(kept.contains(all[5]), kept)
        // the run's exact shape is kept where the run already found it
        XCTAssertEqual(LogRedaction.redact("[foxy] seed typed: \(twelve.joined(separator: " ")) ok"),
                       "[foxy] seed typed: <recovery phrase, 12 words, not logged> ok")
        // ordinary lines stay: a sentence of ordinary words, eleven listed words among keys, repeated listed keys among ids
        let ordinary = [
            "[foxy] the mint answered after a short wait and the token was kept for the next try with no change",
            "[foxy] " + all.prefix(11).enumerated().map { "k\($0.offset)=\($0.element)" }.joined(separator: "&"),
            "[foxy] proofs " + (0..<14).map { #"{"amount":\#(1 << ($0 % 6)),"id":"009a1f29\#($0)","secret":"5f\#($0)a9e"}"# }.joined(separator: ","),
            "[foxy] The owner can give up to 8 people a Drop Off ID each (card screen > menu > SHARE DROP OFF ID): a code the person pastes into their",
        ]
        for line in ordinary { XCTAssertEqual(LogRedaction.redact(line), line) }
    }

    /// No line of a real field log changes because of the phrase rules (FOXY_REDACTION_LOGS: a folder of *.log files, as the
    /// two-phone tap runs write them; the test passes over when it is not set).
    func testRealLogLinesAreNotTakenForAPhrase() throws {
        guard let dir = ProcessInfo.processInfo.environment["FOXY_REDACTION_LOGS"] else { throw XCTSkip("FOXY_REDACTION_LOGS not set") }
        let list = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Keychain/bip39-english.txt"), encoding: .utf8)
        LogRedaction.wordSet = Set(list.split(whereSeparator: \.isNewline).map(String.init))
        let files = try FileManager.default.contentsOfDirectory(atPath: dir).filter { $0.hasSuffix(".log") }
        XCTAssertFalse(files.isEmpty)
        var lines = 0
        for f in files {
            let text = try String(contentsOfFile: (dir as NSString).appendingPathComponent(f), encoding: .utf8)
            for line in text.split(whereSeparator: \.isNewline).map(String.init) {
                lines += 1
                XCTAssertEqual(LogRedaction.redactDenseLine(LogRedaction.redactPhrases(line)), line, "\(f): \(line)")
            }
        }
        print("checked \(lines) lines in \(files.count) logs")
    }

    /// An onion host is a name for a person, and still goes.
    func testRedactionTakesAnOnionHostOutOfADiaryLine() {
        let onion = String(repeating: "a", count: 56) + ".onion"
        let line = NetDiary.line(method: "GET", host: onion, path: "/api/blocks/tip/height",
                                 circuit: "abcdefabcdef0000", ms: 900, outcome: "200")
        let kept = LogRedaction.redact(line)
        XCTAssertFalse(kept.contains(onion), kept)
        XCTAssertTrue(kept.contains("<onion address, 62 chars, not logged>"), kept)
        XCTAssertTrue(kept.hasSuffix("/api/blocks/tip/height · circuit abcdef · 900 ms · 200"), kept)
    }

    /// And the rest of what redaction always took out is still taken out.
    func testRedactionStillTakesOutTokensInvoicesAndLongHex() {
        let token = "cashuB" + String(repeating: "o2F0gaJhaUgA", count: 4)
        let invoice = "lnbc1" + String(repeating: "q", count: 40)
        let hex = String(repeating: "ab", count: 32)
        let kept = LogRedaction.redact("[foxy] x \(token) \(invoice) \(hex)")
        XCTAssertFalse(kept.contains(token) || kept.contains(invoice) || kept.contains(hex), kept)
        XCTAssertTrue(kept.contains("<cashu token,") && kept.contains("<lightning invoice,") && kept.contains("<hex, 64 chars"), kept)
    }

    /// An LNURL, a bitcoin address, a Nostr public key and a BOLT12 offer name a payee or a person too (red team 2026-11-22
    /// NET-M2): none reaches the log, and an ordinary line with a keyset id and a count is left as it was.
    func testRedactionTakesOutTheOtherPayeeShapes() {
        let lnurl = "lnurl1dp68gurn8ghj7um9wfmxjcm99e3k7mf0v9cxj0m385ekvcenxc6r2c35xvukxefcv5mkvv34x5ekzd3ev56nyd3hxqurzepexejxxepnxscrvwfnv9nxzcn9xq6xyefhvgcxxcmyxymnserxfq5fns"
        let segwit = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4"
        let legacy = "1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2"
        let npub = "npub180cvv07tjdrrgpa0j7j7tmnyl2yr6yr7l8j4s3evf6u64th6gkwsyjh6w6"
        let offer = "lno1pg257enxv4ezqcneype82um50ynhxgrwdajx283qfwdpl28qqmc78ymlvhmxcsywdk5wrjnj36jryg488qwlrnzyjczlqs85ck65ycmkdk92smwt9zuewdzfe7v4aavvaz5kgv9mkk63v3s0ge0f099kssh3yc95qztx504hu92hnx8ctzhtt08pgk0texz0509tk"
        let kept = LogRedaction.redact("[foxy] to \(lnurl) \(segwit) \(legacy) \(npub) \(offer)")
        for shape in [lnurl, segwit, legacy, npub, offer] { XCTAssertFalse(kept.contains(shape), kept) }
        XCTAssertTrue(kept.contains("<lnurl,") && kept.contains("<bitcoin address,") && kept.contains("<nostr public key,") && kept.contains("<bolt12 offer,"), kept)
        let plain = "[foxy] mint m.test | keyset 00b4cd27d8861a44 | 12 proofs | took 1320 ms"
        XCTAssertEqual(LogRedaction.redact(plain), plain)
    }

    /// P2-M10: a token or request in standard base64 goes whole, past its + and /, and an LNURL and a Nostr public key go.
    func testRedactionTakesOutAWholeBase64TokenAnLNURLAndANpub() {
        let token = "cashuAeyJ0b2tlbiI6W3sibWludCI6Imh0dHBzOi8vbS50ZXN0" + "+/" + String(repeating: "aGVsbG8+d29ybGQ/", count: 4) + "=="
        let request = "creqA" + String(repeating: "pWFpaGI0NT+/", count: 3)
        let lnurl = "LNURL1DP68GURN8GHJ7UM9WFMXJCM99E3K7MF0V9CXJ0M385EKVCENXC6R2C35XVUKXEFCV5MKVV34X5EKZD3EV56NYD3HXQURZEPEXEJXXEPNXSCRVWFNV9NXZCN9XQ6XYEFHVGCXXCMYXYMNSERXFQ5FNS"
        let npub = "npub180cvv07tjdrrgpa0j7j7tmnyl2yr6yr7l8j4s3evf6u64th6gkwsyjh6w6"
        let kept = LogRedaction.redact("[foxy] got \(token) and \(request) via \(lnurl) from \(npub) done")
        for secret in [token, request, lnurl, npub, "aGVsbG8", "d29ybGQ", "pWFpaGI0NT"] {
            XCTAssertFalse(kept.contains(secret), "\(secret) in \(kept)")
        }
        XCTAssertTrue(kept.contains("<cashu token, \(token.count) chars") && kept.contains("<payment request, \(request.count) chars"), kept)
        XCTAssertTrue(kept.contains("<lnurl,") && kept.contains("<nostr public key,"), kept)
        XCTAssertTrue(kept.hasPrefix("[foxy] got ") && kept.hasSuffix(" done"), kept)
    }

    /// A Lightning address names a person: the whole of it goes, the host after the at-sign with the name before it, and the
    /// key names that carry an at-sign before a unit (a pile "...@usd") are not mistaken for one.
    func testRedactionTakesOutALightningAddress() {
        let kept = LogRedaction.redact("[foxy] send starting to alice.b+tips@walletofsatoshi.com then pile foxy.cashu.proofs.https://m.test@usd")
        XCTAssertFalse(kept.contains("alice") || kept.contains("walletofsatoshi"), kept)
        XCTAssertTrue(kept.contains("<lightning address, 32 chars, not logged>"), kept)
        XCTAssertTrue(kept.contains("m.test@usd"), kept)
    }

    /// An Ecash ID string, a NUT-18 request and the nprofile an Ecash ID is delivered to name a person: none reaches the log.
    func testRedactionTakesOutACashuIDAndItsAddress() {
        let id = "ecashid1AgNlIzuO9oM0GjHpzSncvCYSxfTge7XbrS0ufWT-_AvYlmZtyOXIU-UVU9JX7nrzYmsmyeEdPbEa6ASNFPd48g26cTqHsw"
        let request = "creqA" + String(repeating: "pWFpaGI0NThkN2", count: 3)
        let requestB = "CREQB1" + String(repeating: "QYQQWAR", count: 4)
        let requestLower = "creqb1" + String(repeating: "qyqqwar", count: 4)
        let profile = "nprofile1qqsrhuxx8l9ex335q7he0f09aej04zpazpl0ne2cgukyawd24mayt8gpp4mhxue69uhhytnc9e3k7mgpz4mhxue69uhkg6nzv9ejuumpv34kytnrdaksjlyr9p"
        let kept = LogRedaction.redact("[foxy] ecash id \(id) to \(profile) and \(request) \(requestB) \(requestLower)")
        XCTAssertFalse(kept.contains(id) || kept.contains(profile) || kept.contains(request) || kept.contains(requestB)
                       || kept.contains(requestLower), kept)
        XCTAssertTrue(kept.contains("<ecash id,") && kept.contains("<nostr profile,") && kept.contains("<payment request,"), kept)
        // an ID string from before the rename (TestFlight builds shared them) goes the same way
        let old = "foxyid1" + id.dropFirst(8)
        let keptOld = LogRedaction.redact("[foxy] ecash id \(old) to \(profile)")
        XCTAssertFalse(keptOld.contains(old) || keptOld.contains(String(id.dropFirst(8))), keptOld)
        XCTAssertTrue(keptOld.contains("<ecash id,"), keptOld)
    }

    /// A Release build's lines name no host: `host` and the first eight hex
    /// characters of the SHA-256 of its name, lowercased. Two lines about one
    /// host still read as the same host; a Debug build names it.
    func testAReleaseLineNamesNoHost() throws {
        let hidden = LogRedaction.host("Mint.Minibits.Cash", named: false)
        XCTAssertEqual(hidden, LogRedaction.host("mint.minibits.cash", named: false), "one host, one name, whatever its case")
        XCTAssertTrue(hidden.hasPrefix("host "), hidden)
        XCTAssertEqual(hidden.count, "host ".count + 8, hidden)
        XCTAssertFalse(hidden.lowercased().contains("minibits"), hidden)
        XCTAssertNotEqual(hidden, LogRedaction.host("kashu.me", named: false))
        XCTAssertEqual(LogRedaction.host("mint.minibits.cash", named: true), "mint.minibits.cash")
        XCTAssertEqual(LogRedaction.host(nil, named: false), "?")
        let target = try XCTUnwrap(URL(string: "https://pay.example.com/callback?k1=" + String(repeating: "9", count: 40)))
        let shown = LogRedaction.address(target, named: false)
        XCTAssertEqual(shown, LogRedaction.host("pay.example.com", named: false), "the host alone, never the path or the query")
        XCTAssertTrue(LogRedaction.address(target, named: true).hasPrefix("https://pay.example.com/callback"))
    }

    /// The lines that named a host in every build go through that rule now: the
    /// route's refusals, the hosts allowed, a payment posted to a payee, and the
    /// diary's own lines.
    func testThePrintsThatNamedHostsGoThroughTheRule() throws {
        let route = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Network/Route.swift"), encoding: .utf8)
        for line in route.split(separator: "\n") where line.contains("print(") {
            XCTAssertFalse(line.contains(".host ?? \"?\"") || line.contains("allowed \\(h)"), String(line))
        }
        XCTAssertTrue(route.contains("LogRedaction.address(target)"), "a redirect's target is printed whole again")
        let delivery = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Bridge/FoxyBridge+Delivery.swift"), encoding: .utf8)
        XCTAssertFalse(delivery.contains("POST \\(host)"), "a payee's host is printed by name again")
        let diary = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Debug/NetDiary.swift"), encoding: .utf8)
        XCTAssertTrue(diary.contains("LogRedaction.host(host.lowercased())"))
    }

    /// The Debug file log takes out what the field log takes out, from the one
    /// list: its own copy had no payment requests, onion addresses or nostr keys.
    func testTheDebugFileLogUsesTheFieldLogsList() throws {
        let source = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Debug/DebugLog.swift"), encoding: .utf8)
        XCTAssertTrue(source.contains("LogRedaction.redact(line)"))
        XCTAssertFalse(source.contains("NSRegularExpression"), "DebugLog keeps a list of its own again")
        let request = "creqA" + String(repeating: "b", count: 40)
        let onion = String(repeating: "c", count: 56) + ".onion"
        let nsec = "nsec1" + String(repeating: "q", count: 58)
        let kept = LogRedaction.redact("[foxy] \(request) \(onion) \(nsec)")
        XCTAssertFalse(kept.contains(request) || kept.contains(onion) || kept.contains(nsec), kept)
    }

    // MARK: The request mark

    override func tearDown() {
        NetDiary.setMarkHosts(nil)
        super.tearDown()
    }

    private func request(_ text: String) throws -> URLRequest {
        URLRequest(url: try XCTUnwrap(URL(string: text)))
    }

    /// Off by default: nothing is listed, so nothing is sent, whatever the page asks.
    func testNoHeaderWhenNoHostIsListed() throws {
        NetDiary.setMarkHosts(nil)
        var r = try request("https://testmint.example/v1/info")
        XCTAssertNil(NetDiary.applyMark("0123456789abcdef", to: &r))
        XCTAssertNil(r.value(forHTTPHeaderField: NetDiary.markHeader))
    }

    /// A host not on the list gets no header, with the list set.
    func testNoHeaderToAnUnlistedHost() throws {
        NetDiary.setMarkHosts("testmint.example")
        var r = try request("https://mint.minibits.cash/Bitcoin/v1/swap")
        XCTAssertNil(NetDiary.applyMark("0123456789abcdef", to: &r))
        XCTAssertNil(r.value(forHTTPHeaderField: NetDiary.markHeader))
        XCTAssertNil(r.allHTTPHeaderFields?[NetDiary.markHeader])
    }

    /// A listed host gets the page's sixteen hex characters, exactly.
    func testTheHeaderToAListedHost() throws {
        XCTAssertEqual(NetDiary.setMarkHosts(" TestMint.Example , other.test:3338,bad host,"), ["other.test:3338", "testmint.example"])
        var r = try request("https://testmint.example/v1/info")
        XCTAssertEqual(NetDiary.applyMark("0123456789abcdef", to: &r), "0123456789abcdef")
        let sent = try XCTUnwrap(r.value(forHTTPHeaderField: "X-Request-Id"))
        XCTAssertEqual(sent.count, 16)
        XCTAssertTrue(sent.allSatisfy { ("0"..."9").contains($0) || ("a"..."f").contains($0) }, sent)
        // and a host listed with its port
        var p = try request("https://other.test:3338/v1/info")
        XCTAssertEqual(NetDiary.applyMark("fedcba9876543210", to: &p), "fedcba9876543210")
    }

    /// Nothing but sixteen lowercase hex characters ever goes as the header.
    func testOnlySixteenHexCharactersAreEverSent() throws {
        NetDiary.setMarkHosts("testmint.example")
        for bad: Any? in [nil, "", "0123456789abcde", "0123456789abcdef0", "0123456789ABCDEF",
                          "0123456789abcdeg", "01234567 89abcde", 12345, ["0123456789abcdef"]] {
            var r = try request("https://testmint.example/v1/info")
            XCTAssertNil(NetDiary.applyMark(bad, to: &r), "\(String(describing: bad))")
            XCTAssertNil(r.value(forHTTPHeaderField: NetDiary.markHeader))
        }
    }
}
