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
}
