import XCTest
import WebKit
@testable import Foxy

/// WebKit's own ways into the clipboard, closed to the page (PagePasteGuard, review of b31/paste-prompt F1), in a real
/// WKWebView at a secure origin with the guard injected as the app injects it (document start, every frame): the page's
/// `navigator.clipboard.read`/`readText` refuse and cannot be put back, `execCommand('paste')` does nothing, a pasted phrase
/// is stopped before the page's own listener hears it, and any other paste goes through.
final class PagePasteGuardTests: XCTestCase {
    private func list() throws -> [String] {
        #if SWIFT_PACKAGE
        return try XCTUnwrap(BIP39.wordlist(try Data(contentsOf: repoRoot().appendingPathComponent("Foxy/Keychain/bip39-english.txt"))))
        #else
        return try XCTUnwrap(BIP39.english)
        #endif
    }

    private final class Waiter: NSObject, WKNavigationDelegate {
        var finished: (() -> Void)?
        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { finished?() }
    }

    private func page(wordlist: [String]?) -> (WKWebView, Waiter) {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.userContentController.addUserScript(WKUserScript(source: PagePasteGuard.script(wordlist: wordlist),
                                                                injectionTime: .atDocumentStart, forMainFrameOnly: false))
        let view = WKWebView(frame: CGRect(x: 0, y: 0, width: 300, height: 300), configuration: config)
        let waiter = Waiter()
        view.navigationDelegate = waiter
        let done = expectation(description: "loaded")
        waiter.finished = { waiter.finished = nil; done.fulfill() }
        view.loadHTMLString("<!doctype html><html><body><input id='f'></body></html>", baseURL: URL(string: "https://foxy.test/"))
        wait(for: [done], timeout: 20)
        return (view, waiter)
    }

    private func js(_ view: WKWebView, _ body: String, _ args: [String: Any] = [:]) -> Any? {
        let done = expectation(description: "script")
        var out: Any?
        view.callAsyncJavaScript(body, arguments: args, in: nil, in: .page) { result in
            if case .success(let v) = result { out = v } else { XCTFail("\(result)") }
            done.fulfill()
        }
        wait(for: [done], timeout: 20)
        return out
    }

    /// A paste of `text` at the page's field, as WebKit delivers one: what the page's own listener heard, and whether it went on.
    private let pasteAt = """
        var heard = [];
        document.addEventListener('paste', function (e) { heard.push(e.clipboardData.getData('text/plain')); });
        var dt = new DataTransfer(); dt.setData('text/plain', text);
        var e = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
        var went = document.getElementById('f').dispatchEvent(e);
        return { heard: heard.length, went: went };
        """

    func testThePagesOwnClipboardReadsAreGone() throws {
        let (view, _) = page(wordlist: try list())
        let got = js(view, """
            var out = { secure: window.isSecureContext, clip: typeof navigator.clipboard };
            if (navigator.clipboard) {
              try { await navigator.clipboard.readText(); out.readText = 'read'; } catch (e) { out.readText = String(e.message); }
              try { await navigator.clipboard.read(); out.read = 'read'; } catch (e) { out.read = String(e.message); }
              try { Object.defineProperty(Clipboard.prototype, 'readText', { value: function () { return 'x'; } }); out.redefined = true; }
              catch (e) { out.redefined = false; }
              Clipboard.prototype.readText = function () { return 'x'; };
              out.still = String(Clipboard.prototype.readText).indexOf('through the phone') >= 0;
            }
            out.exec = document.execCommand('paste');
            return out;
            """) as? [String: Any] ?? [:]
        XCTAssertEqual(got["secure"] as? Bool, true, "the test page is a secure context, as Foxy's is")
        XCTAssertEqual(got["clip"] as? String, "object", "WebKit offers the page a clipboard here, as it does Foxy's page")
        if got["clip"] as? String == "object" {
            XCTAssertEqual(got["readText"] as? String, "Foxy reads the clipboard through the phone.")
            XCTAssertEqual(got["read"] as? String, "Foxy reads the clipboard through the phone.")
            XCTAssertEqual(got["redefined"] as? Bool, false, "and cannot be put back")
            XCTAssertEqual(got["still"] as? Bool, true)
        }
        XCTAssertEqual(got["exec"] as? Bool, false, "execCommand('paste') does nothing")
    }

    func testAPastedPhraseNeverReachesThePageAndOtherPastesDo() throws {
        let (view, _) = page(wordlist: try list())
        let phrase = "legal winner thank year wave sausage worth useful legal winner thank yellow"
        let columns = "1. legal    7. worth\n2. winner    8. useful\n3. thank    9. legal\n4. year    10. winner\n5. wave    11. thank\n6. sausage    12. yellow"
        for text in [phrase, columns, phrase.split(separator: " ").map { String($0.prefix(4)) }.joined(separator: " ")] {
            let r = js(view, pasteAt, ["text": text]) as? [String: Any] ?? [:]
            XCTAssertEqual(r["heard"] as? Int, 0, text)
            XCTAssertEqual(r["went"] as? Bool, false, "and the field does not take it: \(text)")
        }
        for text in ["cashuBo2FteCJodHRwczovL3Rlc3RudXQuY2FzaHUuc3BhY2VhdWNzYXRhdIGiYWlIAJofKTJT5B5hcIOkYWEQYXN4QDEzYjM",
                     "lnbc10u1pjzq2jhpp5r2fz5w0kx6gl9x3dj8zqvm4f6mq0g2y0q2e8yq8a0s6rd9zv9lqsdqqcqzzsxqyz5vqsp5", "alice@strike.me",
                     "Coffee with Ana at 3"] {
            let r = js(view, pasteAt, ["text": text]) as? [String: Any] ?? [:]
            XCTAssertEqual(r["heard"] as? Int, 1, text)
            XCTAssertEqual(r["went"] as? Bool, true, text)
        }
    }

    /// M17 (the keeper 2026-12-02, 6c) and the cap (543), in WebKit: a pasted nsec or ncryptsec, and text longer than
    /// SeedPhraseShape.longestText, never reach the page; an npub and a token at the cap do.
    func testAPastedNostrSecretKeyOrOverlongTextNeverReachesThePage() throws {
        let (view, _) = page(wordlist: try list())
        let nsec = "nsec1vl029mgpspedva04g90vltkh6fvh240zqtv9k0t9af8935ke9laqsnlfe5"
        let ncrypt = "ncryptsec1qgg9947rlpvqu76pj5ecreduf9jxhselq2nae2kghhvd5g7dgjtcxfqtd67p9m0w57lspw8gsq6yphnm8623nsl8xn9j4jdzz84zm3frztj3z7s35vpzmqf6ksu8r89qk5z2zxfmu5gv8th8wclt0h4p"
        let atCap = "cashuB" + String(repeating: "A", count: SeedPhraseShape.longestText - 6)
        for text in [nsec, ncrypt, nsec.uppercased(), atCap + "A"] {
            let r = js(view, pasteAt, ["text": text]) as? [String: Any] ?? [:]
            XCTAssertEqual(r["heard"] as? Int, 0, String(text.prefix(40)))
            XCTAssertEqual(r["went"] as? Bool, false, String(text.prefix(40)))
        }
        for text in ["npub10elfcs4fr0l0r8af98jlmgdh9c8tcxjvz9qkw038js35mp4dma8qzvjptg", atCap] {
            let r = js(view, pasteAt, ["text": text]) as? [String: Any] ?? [:]
            XCTAssertEqual(r["heard"] as? Int, 1, String(text.prefix(40)))
            XCTAssertEqual(r["went"] as? Bool, true, String(text.prefix(40)))
        }
    }

    /// R2-3: a drop, the input a paste or drop makes, and a clipboard holding only rich text are checked as a paste is.
    func testADropTheInputItMakesAndRichTextAreCheckedToo() throws {
        let (view, _) = page(wordlist: try list())
        let phrase = "legal winner thank year wave sausage worth useful legal winner thank yellow"
        let html = "<ol>" + phrase.split(separator: " ").map { "<li><b>\($0)</b></li>" }.joined() + "</ol>"
        let r = js(view, """
            var heard = [];
            ['paste', 'drop', 'beforeinput'].forEach(function (t) { document.addEventListener(t, function () { heard.push(t); }); });
            function send(e) { return document.getElementById('f').dispatchEvent(e); }
            function dt(type, value) { var d = new DataTransfer(); d.setData(type, value); return d; }
            var out = {};
            out.drop = send(new DragEvent('drop', { dataTransfer: dt('text/plain', phrase), bubbles: true, cancelable: true }));
            // (a page cannot build an InputEvent carrying a DataTransfer: WebKit leaves it out, so the input a paste makes is
            // checked here by its data, as a drop's is; WebKit's own carries the transfer, which `stop` reads the same way)
            out.input = send(new InputEvent('beforeinput', { inputType: 'insertFromPaste', data: phrase, bubbles: true, cancelable: true }));
            out.inputData = send(new InputEvent('beforeinput', { inputType: 'insertFromDrop', data: phrase, bubbles: true, cancelable: true }));
            out.html = send(new ClipboardEvent('paste', { clipboardData: dt('text/html', html), bubbles: true, cancelable: true }));
            out.stopped = heard.length;
            out.fineDrop = send(new DragEvent('drop', { dataTransfer: dt('text/plain', 'alice@strike.me'), bubbles: true, cancelable: true }));
            out.typed = send(new InputEvent('beforeinput', { inputType: 'insertText', data: phrase, bubbles: true, cancelable: true }));
            out.heard = heard.join();
            return out;
            """, ["phrase": phrase, "html": html]) as? [String: Any] ?? [:]
        XCTAssertEqual(r["drop"] as? Bool, false, "a dropped phrase")
        XCTAssertEqual(r["input"] as? Bool, false, "the input a pasted phrase makes")
        XCTAssertEqual(r["inputData"] as? Bool, false, "the input a dropped phrase makes, by its data")
        XCTAssertEqual(r["html"] as? Bool, false, "a phrase on the clipboard as rich text only")
        XCTAssertEqual(r["stopped"] as? Int, 0, "none of them heard by the page")
        XCTAssertEqual(r["fineDrop"] as? Bool, true, "another drop goes through")
        XCTAssertEqual(r["typed"] as? Bool, true, "typing is never stopped")
        XCTAssertEqual(r["heard"] as? String, "drop,beforeinput")
    }

    /// Outside review of Build 31, M8: rich text only, written to hide a phrase or a key (words split across tags, letters as
    /// numeric entities, a soft hyphen entity in every word, a key split by tags), is stopped; ordinary rich text is not.
    func testRichTextWrittenToHideAPhraseIsStopped() throws {
        let (view, _) = page(wordlist: try list())
        let words = "legal winner thank year wave sausage worth useful legal winner thank yellow".split(separator: " ").map(String.init)
        let spans = words.map { "<span>\($0.prefix(2))</span><span>\($0.dropFirst(2))</span>" }.joined(separator: " ")
        let ents = words.map { $0.unicodeScalars.map { "&#\($0.value);" }.joined() }.joined(separator: " ")
        let shy = words.map { "\($0.prefix(3))&shy;\($0.dropFirst(3))" }.joined(separator: " ")
        let nsec = "nsec1vl029mgpspedva04g90vltkh6fvh240zqtv9k0t9af8935ke9laqsnlfe5"
        var cutKey = "", n = 0
        for c in nsec { if n > 0 && n % 5 == 0 { cutKey += "</b><b>" }; cutKey.append(c); n += 1 }
        let fine = "<p>Thanks for the <b>coffee</b> yesterday &amp; the cake!</p><p>Send the rest to alice@strike.me&nbsp;when you can.</p>"
        let r = js(view, """
            var heard = 0;
            document.addEventListener('paste', function () { heard += 1; });
            function paste(html) { var d = new DataTransfer(); d.setData('text/html', html);
              return document.getElementById('f').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); }
            var out = { spans: paste(spans), ents: paste(ents), shy: paste(shy), key: paste('<p><b>' + key + '</b></p>') };
            out.heardHidden = heard;
            out.fine = paste(fine);
            out.heard = heard;
            return out;
            """, ["spans": spans, "ents": ents, "shy": shy, "key": cutKey, "fine": fine]) as? [String: Any] ?? [:]
        for k in ["spans", "ents", "shy", "key"] { XCTAssertEqual(r[k] as? Bool, false, "\(k): \(r)") }
        XCTAssertEqual(r["heardHidden"] as? Int, 0, "\(r)")
        XCTAssertEqual(r["fine"] as? Bool, true, "ordinary rich text goes through: \(r)")
        XCTAssertEqual(r["heard"] as? Int, 1, "\(r)")
    }

    /// Outside review of Build 32, M12: six rich-text tricks that got a phrase past the guard's own reading at 7305217c (an
    /// astral numeric entity, a numeric entity padded with zeros, &ZeroWidthSpace;, &lscr;-style letters, a '>' in a quoted
    /// attribute, a '>' in a comment) are stopped in a real WKWebView; ordinary rich text with the same shapes goes through.
    func testRichTextTricksOfM12AreStoppedInThePage() throws {
        let (view, _) = page(wordlist: try list())
        let words = "legal winner thank year wave sausage worth useful legal winner thank yellow".split(separator: " ").map(String.init)
        let each = { (f: (String) -> String) in words.map(f).joined(separator: " ") }
        let first = { (w: String) in w.unicodeScalars.first!.value }
        let tricks = [
            each { "&#x\(String(0x1D41A + first($0) - 0x61, radix: 16));\($0.dropFirst())" },
            each { "&#000000\(first($0));\($0.dropFirst())" },
            each { "\($0.prefix(2))&ZeroWidthSpace;\($0.dropFirst(2))" },
            each { "&\($0.prefix(1))scr;\($0.dropFirst())" },
            each { "\($0.prefix(2))<span title=\">\">\($0.dropFirst(2))</span>" },
            each { "\($0.prefix(2))<!-- a>b -->\($0.dropFirst(2))" },
        ]
        let fine = ["<p title=\"a > b\">Caf&eacute; &copy; 2026 &#8212; &frac12; price &#x1F600;</p><!-- note > --><p>See you at 8&nbsp;&amp; bring cake.</p>"]
        let r = js(view, """
            var heard = 0;
            document.addEventListener('paste', function () { heard += 1; });
            function paste(html) { var d = new DataTransfer(); d.setData('text/html', html);
              return document.getElementById('f').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); }
            var went = tricks.map(paste), heardStopped = heard;
            var fineWent = fine.map(paste);
            return { went: went, heardStopped: heardStopped, fineWent: fineWent, heard: heard };
            """, ["tricks": tricks, "fine": fine]) as? [String: Any] ?? [:]
        XCTAssertEqual(r["went"] as? [Bool], Array(repeating: false, count: tricks.count), "\(r)")
        XCTAssertEqual(r["heardStopped"] as? Int, 0, "\(r)")
        XCTAssertEqual(r["fineWent"] as? [Bool], [true], "\(r)")
        XCTAssertEqual(r["heard"] as? Int, 1, "\(r)")
    }

    /// Outside audit #3 (Android M11 parity): a numeric entity with no ';' is read by HTML all the same (to its first non-digit),
    /// so a phrase written as &#108egal is stopped in a real WKWebView; ordinary text with an ampersand and a number goes through.
    func testANumericEntityWithNoSemicolonIsReadAsHTMLReadsIt() throws {
        let (view, _) = page(wordlist: try list())
        let words = "legal winner thank year wave sausage worth useful legal winner thank yellow".split(separator: " ").map(String.init)
        let first = { (w: String) in w.unicodeScalars.first!.value }
        let trick = words.map { "&#\(first($0))\($0.dropFirst())" }.joined(separator: " ")
        let padded = words.map { "&#000\(first($0))\($0.dropFirst())" }.joined(separator: " ")
        let fine = "<p>Table &#3 and R&#38D at 5 &amp; 6.</p>"
        let r = js(view, """
            var heard = 0;
            document.addEventListener('paste', function () { heard += 1; });
            function paste(html) { var d = new DataTransfer(); d.setData('text/html', html);
              return document.getElementById('f').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); }
            return { trick: paste(trick), padded: paste(padded), fine: paste(fine), heard: heard };
            """, ["trick": trick, "padded": padded, "fine": fine]) as? [String: Any] ?? [:]
        XCTAssertEqual(r["trick"] as? Bool, false, "\(r)")
        XCTAssertEqual(r["padded"] as? Bool, false, "\(r)")
        XCTAssertEqual(r["fine"] as? Bool, true, "\(r)")
        XCTAssertEqual(r["heard"] as? Int, 1, "\(r)")
    }

    /// Every case of tests/fixtures/paste-guard-cases.js (the file tests/paste-prompt.js runs in jsdom, evaluated here in the
    /// page): Build 32's 43 hidden and 11 fine (M8, M12, L8, LOW-1, as the Android port runs them in Chromium), and b35's
    /// comments read as the HTML standard reads them (`<!-->`, `<!--->`, `--!>`, a nested `<!--`, bogus comments, a '<'
    /// that starts no tag), each of which reached the page at 9c904b80. Each hidden one is stopped before the page hears it.
    func testEverySharedCaseInAWKWebView() throws {
        let (view, _) = page(wordlist: try list())
        let src = try String(contentsOf: repoRoot().appendingPathComponent("tests/fixtures/paste-guard-cases.js"), encoding: .utf8)
        let r = js(view, """
            var C = (0, eval)(src + '\\n;PASTE_GUARD_CASES'), heard = 0, wrong = [], counts = [0, 0];
            document.addEventListener('paste', function () { heard += 1; });
            function paste(type, text) { var d = new DataTransfer(); d.setData(type, text);
              return document.getElementById('f').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); }
            Object.keys(C.hidden).forEach(function (k) { var before = heard; counts[0] += 1;
              if (paste(C.hidden[k][0], C.hidden[k][1]) || heard !== before) wrong.push('went: ' + k); });
            Object.keys(C.fine).forEach(function (k) { var before = heard; counts[1] += 1;
              if (!paste(C.fine[k][0], C.fine[k][1]) || heard !== before + 1) wrong.push('stopped: ' + k); });
            return { wrong: wrong, hidden: counts[0], fine: counts[1] };
            """, ["src": src]) as? [String: Any] ?? [:]
        XCTAssertEqual(r["hidden"] as? Int, 77, "\(r)")
        XCTAssertEqual(r["fine"] as? Int, 19, "\(r)")
        XCTAssertEqual(r["wrong"] as? [String], [], "\(r)")
    }

    /// Review of b32/ext-general, LOW-1: in a real WKWebView, the ignorable characters (two UTF-16 units each for the tag
    /// characters) inside every word, and an nsec in fullwidth or mathematical letters, are stopped; emoji with variation
    /// selectors, a flag with tag characters and a fullwidth address go through.
    func testIgnorablesAndLookAlikeLettersAreStoppedInThePage() throws {
        let (view, _) = page(wordlist: try list())
        let words = "legal winner thank year wave sausage worth useful legal winner thank yellow".split(separator: " ").map(String.init)
        let mark = { (ch: String) in words.map { "\($0.prefix(2))\(ch)\($0.dropFirst(2))" }.joined(separator: " ") }
        let nsec = "nsec1vl029mgpspedva04g90vltkh6fvh240zqtv9k0t9af8935ke9laqsnlfe5"
        let wide = { (t: String) in String(String.UnicodeScalarView(t.unicodeScalars.map { $0.value >= 0x21 && $0.value <= 0x7E ? Unicode.Scalar($0.value + 0xFEE0)! : $0 })) }
        let bold = String(String.UnicodeScalarView(nsec.unicodeScalars.map { s -> Unicode.Scalar in
            if s.value >= 0x61 && s.value <= 0x7A { return Unicode.Scalar(0x1D41A + s.value - 0x61)! }
            if s.value >= 0x30 && s.value <= 0x39 { return Unicode.Scalar(0x1D7CE + s.value - 0x30)! }
            return s
        }))
        let stopped = [mark("\u{034F}"), mark("\u{FE0F}"), mark("\u{3164}"), mark("\u{E0020}"), mark("\u{E0100}"), mark("\u{FFF9}"),
                       wide(nsec), bold]
        let fine = ["see you at 8 \u{2764}\u{FE0F}\nok \u{1F44D} thanks!",
                    "Lunch with Sam \u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F} at noon.", wide("alice@strike.me")]
        let r = js(view, """
            var heard = 0;
            document.addEventListener('paste', function () { heard += 1; });
            function paste(text) { var d = new DataTransfer(); d.setData('text/plain', text);
              return document.getElementById('f').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); }
            var went = stopped.map(paste), heardStopped = heard;
            var fineWent = fine.map(paste);
            return { went: went, heardStopped: heardStopped, fineWent: fineWent, heard: heard };
            """, ["stopped": stopped, "fine": fine]) as? [String: Any] ?? [:]
        XCTAssertEqual(r["went"] as? [Bool], Array(repeating: false, count: stopped.count), "\(r)")
        XCTAssertEqual(r["heardStopped"] as? Int, 0, "\(r)")
        XCTAssertEqual(r["fineWent"] as? [Bool], Array(repeating: true, count: fine.count), "\(r)")
        XCTAssertEqual(r["heard"] as? Int, fine.count, "\(r)")
    }

    func testWithNoListEveryPasteIntoThePageIsStopped() {
        let (view, _) = page(wordlist: nil)
        let r = js(view, pasteAt, ["text": "alice@strike.me"]) as? [String: Any] ?? [:]
        XCTAssertEqual(r["heard"] as? Int, 0)
    }

    /// F6: the bridge's read only with Foxy in front and nothing of Foxy's over the page, one at a time, and quiet after an
    /// empty one, so a script cannot put Allow Paste up again and again.
    func testTheBridgesReadIsAskedOnlyWhenItShouldBe() {
        let now = Date()
        let ask = { (active: Bool, up: Bool, reading: Bool, quiet: Date) in
            ClipboardAsk.refusal(active: active, nativeScreenUp: up, reading: reading, quietUntil: quiet, now: now)
        }
        XCTAssertNil(ask(true, false, false, .distantPast))
        XCTAssertEqual(ask(false, false, false, .distantPast), "Foxy is not in front")
        XCTAssertEqual(ask(true, true, false, .distantPast), "a screen of Foxy's own is over the page")
        XCTAssertEqual(ask(true, false, true, .distantPast), "a read is already out")
        XCTAssertEqual(ask(true, false, false, now.addingTimeInterval(1)), "the last read came back empty a moment ago")
        XCTAssertNil(ask(true, false, false, now.addingTimeInterval(-0.01)), "and asked again once the quiet is over")
        XCTAssertEqual(ClipboardAsk.quiet, 2)
    }

    /* The keeper's phone, build 3, 2026-11-26: back through Face ID, PASTE tapped at once, a moment before iOS reports Foxy
     * active, was answered "Nothing on the clipboard." An ask whose one reason to refuse is "not in front" now waits for
     * Foxy to be, three seconds at most, and the whole guard is asked again then (ClipboardAsk.onAsk, onFront). */

    private func ask(active: Bool, others: String? = nil, waiting: Bool = false, background: Bool = false,
                     away: Bool = false, face: Bool = false) -> ClipboardAsk.Step {
        ClipboardAsk.onAsk(active: active, others: others, waiting: waiting, background: background, awaySinceFront: away,
                           faceAsking: face)
    }

    private func front(at held: Date, after: TimeInterval, active: Bool = true, others: String? = nil, away: Bool = false,
                       face: Bool = false, refused: Bool = false) -> ClipboardAsk.Step {
        ClipboardAsk.onFront(active: active, others: others, heldAt: held, now: held.addingTimeInterval(after),
                             awaySinceFront: away, faceAsking: face, faceRefusedSince: refused)
    }

    /// The keeper's sequence replayed on the phone's record of its Face ID prompts (FaceLockSeen) with a clock of the test's
    /// own: the prompt up, PASTE refused; a yes, PASTE held and read once Foxy is in front. Then the review's L2: a no holds
    /// every ask off, and after a trip to the background (closeForBackground) it no longer does: the lock is asked afresh.
    func testTheKeepersSequenceAndANoForgottenAtTheBackground() {
        var seen = FaceLockSeen()
        let t0 = Date(timeIntervalSince1970: 1_800_000_000)
        XCTAssertEqual(ask(active: false, face: seen.holdsAsks), .wait, "nothing known of a lock")
        seen.began()
        XCTAssertEqual(ask(active: false, face: seen.holdsAsks), .empty(ClipboardAsk.notInFront), "Face ID's sheet is up")
        seen.answered(true, at: t0)
        XCTAssertEqual(ask(active: false, face: seen.holdsAsks), .wait, "a yes: PASTE tapped at once is held")
        let held = t0.addingTimeInterval(0.2)
        XCTAssertEqual(front(at: held, after: 0.5, face: seen.asking > 0, refused: seen.refusedSince(held)), .read, "and read in front")
        // a no
        seen.began()
        seen.answered(false, at: t0.addingTimeInterval(10))
        XCTAssertTrue(seen.holdsAsks)
        XCTAssertEqual(ask(active: false, face: seen.holdsAsks), .empty(ClipboardAsk.notInFront))
        XCTAssertEqual(front(at: t0.addingTimeInterval(20), after: 0.5, refused: seen.refusedSince(t0.addingTimeInterval(20))),
                       .empty("Foxy's lock is still up"))
        // away and back: the no is forgotten; a no after an ask is held still counts
        seen.wentToBackground()
        XCTAssertFalse(seen.holdsAsks, "a no before the background holds nothing after it (L2)")
        let later = t0.addingTimeInterval(100)
        XCTAssertEqual(ask(active: false, face: seen.holdsAsks), .wait)
        XCTAssertEqual(front(at: later, after: 0.5, refused: seen.refusedSince(later)), .read)
        seen.began()
        seen.answered(false, at: later.addingTimeInterval(0.3))
        XCTAssertTrue(seen.refusedSince(later), "a no while an ask is held")
        // answers that race: two prompts out, answered in either order, leave none out and the last answer standing
        var two = FaceLockSeen()
        two.began(); two.began()
        two.answered(false, at: t0)
        XCTAssertTrue(two.holdsAsks)
        two.answered(true, at: t0)
        XCTAssertEqual(two.asking, 0)
        XCTAssertFalse(two.holdsAsks, "the last answer was a yes")
        two.answered(true, at: t0)
        XCTAssertEqual(two.asking, 0, "an answer with none out never counts below zero")
    }

    /// Not active, then active within the time: the ask waits, and is read once Foxy is in front.
    func testAnAskWhileNotYetInFrontWaitsAndIsReadOnceFoxyIs() {
        XCTAssertEqual(ask(active: false), .wait)
        let held = Date()
        XCTAssertEqual(front(at: held, after: 0.4), .read)
        XCTAssertEqual(front(at: held, after: ClipboardAsk.frontWait), .read, "up to the end of the wait")
        XCTAssertEqual(ClipboardAsk.frontWait, 3)
        // in front already: read at once, as before
        XCTAssertEqual(ask(active: true), .read)
    }

    /// Not active past the time: answered empty, as today.
    func testAnAskStillNotInFrontPastTheWaitIsAnsweredEmpty() {
        let held = Date()
        XCTAssertEqual(front(at: held, after: ClipboardAsk.frontWait + 0.01), .empty("Foxy did not come to the front in time"))
        XCTAssertEqual(front(at: held, after: -1), .empty("Foxy did not come to the front in time"), "a clock gone backwards")
        XCTAssertEqual(front(at: held, after: 1, active: false), .empty("Foxy is not in front"))
    }

    /// A second ask while one waits is answered empty at once; the first is still the one held, and is read once.
    func testASecondAskWhileOneWaitsIsAnsweredEmptyAtOnce() {
        XCTAssertEqual(ask(active: false), .wait)
        XCTAssertEqual(ask(active: false, waiting: true), .empty("a read is already waiting for Foxy to be in front"))
        XCTAssertEqual(ask(active: true, waiting: true), .empty("a read is already waiting for Foxy to be in front"),
                       "even in front: one at a time")
        XCTAssertEqual(front(at: Date(), after: 0.2), .read)
    }

    /// Every other reason is answered as today, in front or not, and is asked again as Foxy comes to the front.
    func testTheOtherReasonsAreAnsweredAsTodayAndAskedAgainInFront() {
        for why in ["a screen of Foxy's own is over the page", "a read is already out", "the last read came back empty a moment ago"] {
            XCTAssertEqual(ask(active: true, others: why), .empty(why))
            XCTAssertEqual(ask(active: false, others: why), .empty(why), "not held: " + why)
            XCTAssertEqual(front(at: Date(), after: 0.5, others: why), .empty(why), "nor read in front: " + why)
        }
        // what `others` is: the guard's every reason but being in front
        let now = Date()
        XCTAssertEqual(ClipboardAsk.refusal(active: true, nativeScreenUp: true, reading: false, quietUntil: .distantPast, now: now),
                       "a screen of Foxy's own is over the page")
        XCTAssertEqual(ClipboardAsk.refusal(active: true, nativeScreenUp: false, reading: true, quietUntil: .distantPast, now: now),
                       "a read is already out")
        XCTAssertEqual(ClipboardAsk.refusal(active: true, nativeScreenUp: false, reading: false,
                                            quietUntil: now.addingTimeInterval(1), now: now),
                       "the last read came back empty a moment ago")
    }

    /// Foxy's lock: a Face ID prompt of Foxy's still out, or one answered no, at the front is answered empty; and an ask
    /// while one is out, or after a trip to the background (the page's lock goes up on that return), is not held at all.
    func testUnderTheLockOrAfterTheBackgroundNothingIsRead() {
        let held = Date()
        XCTAssertEqual(front(at: held, after: 0.5, face: true), .empty("Foxy's lock is still up"))
        XCTAssertEqual(front(at: held, after: 0.5, refused: true), .empty("Foxy's lock is still up"))
        XCTAssertEqual(front(at: held, after: 0.5, away: true), .empty("Foxy went to the background"))
        XCTAssertEqual(ask(active: false, face: true), .empty("Foxy is not in front"))
        XCTAssertEqual(ask(active: false, background: true), .empty("Foxy is not in front"))
        XCTAssertEqual(ask(active: false, away: true), .empty("Foxy is not in front"))
    }
}

#if !SWIFT_PACKAGE
/// What WebKit does with a real system paste of rich text (b35/paste-guard). This documents WebKit; it does not prove the
/// guard's fix, which testEverySharedCaseInAWKWebView and tests/paste-prompt.js do (each of their new cases fails at 9c904b80).
/// A real paste (UIKit's paste: to the first responder) of a clipboard holding rich text only, into a plain WKWebView on screen:
/// - WebKit makes text of the rich text in an <input>, reading markup by the HTML standard (`<!-->`, `--!>`, `&#108egal`, `&shy`
///   with no ';' and the rest all show every word: the control, with no guard);
/// - and the paste event it fires carries that text as text/plain beside the text/html, so the guard's reading of the plain
///   text stops each of them. The guard at 9c904b80 stopped all of these too: a real paste on iOS was not exposed. The gap
///   was a transfer with rich text and no plain text (one a script builds).
/// Foxy's own web view refuses every system paste besides (NoSystemPaste, NativePasteTests); this is the guard on its own.
extension PagePasteGuardTests {
    private func onScreen(guarded: Bool) throws -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        if guarded {
            config.userContentController.addUserScript(WKUserScript(source: PagePasteGuard.script(wordlist: try list()),
                                                                    injectionTime: .atDocumentStart, forMainFrameOnly: false))
        }
        let view = WKWebView(frame: .zero, configuration: config)
        let waiter = Waiter()
        view.navigationDelegate = waiter
        let done = expectation(description: "loaded")
        waiter.finished = { waiter.finished = nil; done.fulfill() }
        view.loadHTMLString("""
            <!doctype html><html><head><meta name=viewport content='width=device-width'></head><body>
            <input id=f style='width:300px;height:40px'>
            <script>window.__heard = 0; window.__plain = ''; document.addEventListener('paste', function (e) { window.__heard += 1; window.__plain = [e.clipboardData.types.join('+'), e.clipboardData.getData('text/plain')].join(': '); });</script>
            </body></html>
            """, baseURL: URL(string: "https://foxy.test/"))
        wait(for: [done], timeout: 20)
        withExtendedLifetime(waiter) {}
        let window = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.windows.first }.first
        view.frame = CGRect(x: 0, y: 100, width: 390, height: 300)
        window?.addSubview(view)
        settle(0.5)
        // the first paste into a view just put on screen can be lost: paste plain text until one lands, so every paste the
        // test looks at is one WebKit carried out
        for _ in 0..<5 {
            UIPasteboard.general.string = "warm"
            if systemPaste(view, items: nil).value == "warm" { return view }
        }
        XCTFail("no paste reached the field")
        return view
    }

    private func settle(_ seconds: Double) {
        let e = expectation(description: "settle")
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds) { e.fulfill() }
        wait(for: [e], timeout: seconds + 5)
    }

    /// A real paste of `html` (the clipboard holding rich text only) into the field: what the field then holds, and how many
    /// paste events the page's own listener heard.
    private func systemPaste(_ view: WKWebView, html: String) -> (value: String, heard: Int) {
        let r = systemPaste(view, items: [["public.html": html]])
        print("b35/paste-guard: a real paste of \(html.prefix(60))… gave the field \"\(r.value)\", the page heard \(r.heard)")
        return r
    }

    private func systemPaste(_ view: WKWebView, items: [[String: Any]]?) -> (value: String, heard: Int) {
        if let items { UIPasteboard.general.setItems(items, options: [:]) }
        _ = js(view, "var f = document.getElementById('f'); f.value = ''; window.__heard = 0; f.focus(); return true;")
        _ = view.becomeFirstResponder()
        settle(0.3)
        _ = UIApplication.shared.sendAction(#selector(UIResponderStandardEditActions.paste(_:)), to: nil, from: nil, for: nil)
        settle(1.0)
        let r = js(view, "return [document.getElementById('f').value, window.__heard, window.__plain];") as? [Any] ?? []
        if r.count == 3 { print("b35/paste-guard: the page's paste event carried \(r[2])") }
        return ((r.first as? String) ?? "", (r.count > 1 ? r[1] as? Int : nil) ?? -1)
    }

    func testARealPasteOfRichTextCarriesWebKitsOwnPlainTextAndIsStopped() throws {
        defer { UIPasteboard.general.items = [] }
        let words = "legal winner thank year wave sausage worth useful legal winner thank yellow".split(separator: " ").map(String.init)
        let phrase = words.joined(separator: " ")
        let each = { (f: (String) -> String) in words.map(f).joined(separator: " ") }
        let code = { (c: Character) in String(c.unicodeScalars.first!.value) }
        // each way rich text was read apart from the standard at 9c904b80, and the text WebKit shows of it (nil: not compared)
        let forms: [(String, String, String?)] = [
            ("<!--> after every word", each { $0 + "<!-->" }, phrase),
            ("<!---> after every word", each { $0 + "<!--->" }, phrase),
            ("<!-- x --!> after every word", each { $0 + "<!-- x --!>" }, phrase),
            ("<!a='> after every word", each { $0 + "<!a='>" }, phrase),
            ("&#NN with no ; for each first letter", each { "&#" + code($0.first!) + $0.dropFirst() }, phrase),
            ("&#NN with no ; for every letter", each { $0.map { "&#" + code($0) }.joined() }, phrase),
            ("&shy with no ; in every word", each { $0.prefix(3) + "&shy" + $0.dropFirst(3) }, nil),
            ("words joined by &nbsp with no ;", words.joined(separator: "&nbsp"), nil),
            ("between <= and >", "<p>&lt;3 <= " + phrase + " =></p>", nil),
        ]
        // the control: no guard; WebKit puts the rich text's text in the <input>
        let plain = try onScreen(guarded: false)
        defer { plain.removeFromSuperview() }
        let note = systemPaste(plain, html: "<p>Lunch at <b>noon</b> &amp; then the bank</p>")
        XCTAssertEqual(note.value, "Lunch at noon & then the bank", "WebKit makes text of a rich-text-only clipboard in a field")
        for (what, html, shows) in forms {
            let r = systemPaste(plain, html: html)
            if let shows { XCTAssertEqual(r.value, shows, "WebKit reads \(what) as the standard does and shows every word") }
            else { XCTAssertTrue(r.value.count >= phrase.count, "WebKit shows every word of \(what): \(r.value)") }
        }
        // with the guard: each is stopped before the page or the field has it (by the plain text WebKit adds, as at 9c904b80)
        let guarded = try onScreen(guarded: true)
        defer { guarded.removeFromSuperview() }
        for (what, html, _) in forms {
            let r = systemPaste(guarded, html: html)
            XCTAssertEqual(r.value, "", "\(what): the field takes nothing")
            XCTAssertEqual(r.heard, 0, "\(what): the page hears nothing")
        }
        let fine = systemPaste(guarded, html: "<p>Lunch at <b>noon</b><!--> &amp then the bank</p>")
        XCTAssertEqual(fine.value, "Lunch at noon & then the bank", "ordinary rich text still pastes")
        XCTAssertEqual(fine.heard, 1)
    }
}
#endif
