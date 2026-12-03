import XCTest
import WebKit
@testable import Foxy

/// No system Paste and no drop into Foxy's page (the keeper's decision of 2026-12-03, "A"; NoSystemPaste.swift), in a real
/// WKWebView on screen, with NONE of the page scripts (noFrames, PagePasteGuard): what is proved is what the phone itself
/// refuses, wherever the field is, a frame's first window included (the place the three frame reviews each reached).
///
/// Each test runs the same steps against a plain WKWebView first (the control): it must paste, show WebKit's Paste
/// callout, or take the drop, so a refusal seen in Foxy's web view is the refusal and not a probe that sees nothing.
final class NativePasteTests: XCTestCase {
    private final class Waiter: NSObject, WKNavigationDelegate {
        var finished: (() -> Void)?
        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { finished?() }
    }
    private var waiters: [Waiter] = []

    /// The clipboard text every paste is looked for by. Not a phrase: the seed filters must not be what stops it.
    private static let marker = "NATIVEPASTEPROBE"

    /// A page with a text field in the document, one in an open shadow root, and a frame whose first window holds an
    /// editable body (no document-start script reaches that window; with the guard off nothing takes the frame out).
    /// `foxy`: the app's own set-up (WebKit's Paste callout off, FoxyPageWebView); else a plain WKWebView.
    private func page(foxy: Bool) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        if foxy { XCTAssertTrue(NoSystemPaste.switchOffDOMPaste(config.preferences), "this WebKit has DOMPasteAccessRequestsEnabled, and it reads off") }
        let view: WKWebView = foxy ? FoxyPageWebView(frame: .zero, configuration: config) : WKWebView(frame: .zero, configuration: config)
        let waiter = Waiter()
        waiters.append(waiter)
        view.navigationDelegate = waiter
        let done = expectation(description: "loaded")
        waiter.finished = { waiter.finished = nil; done.fulfill() }
        view.loadHTMLString("""
            <!doctype html><html><head><meta name=viewport content='width=device-width'></head><body>
            <input id=f style='width:300px;height:40px'><div id=h></div>
            <script>
              window.__heard = [];
              var hear = function (w, where) { w.addEventListener('paste', function () { window.__heard.push('paste ' + where); }, true);
                                               w.addEventListener('drop', function () { window.__heard.push('drop ' + where); }, true); };
              hear(window, 'page');
              var root = document.getElementById('h').attachShadow({ mode: 'open' });
              root.innerHTML = "<textarea id=t style='width:300px;height:40px'></textarea>";
              root.addEventListener('paste', function () { window.__heard.push('paste shadow'); }, true);
              var fr = document.createElement('iframe'); fr.style.cssText = 'width:300px;height:80px';
              document.body.appendChild(fr);
              var fw = frames[0];
              fw.document.body.contentEditable = 'true';
              fw.document.body.style.minHeight = '60px';
              hear(fw, 'frame');
            </script></body></html>
            """, baseURL: URL(string: "https://foxy.test/"))
        wait(for: [done], timeout: 20)
        let window = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.windows.first }.first
        view.frame = CGRect(x: 0, y: 100, width: 390, height: 500)
        window?.addSubview(view)
        settle(0.5)
        return view
    }

    private func settle(_ seconds: Double) {
        let e = expectation(description: "settle")
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds) { e.fulfill() }
        wait(for: [e], timeout: seconds + 5)
    }

    private func js(_ view: WKWebView, _ body: String) -> Any? {
        let done = expectation(description: "script")
        var out: Any?
        view.callAsyncJavaScript(body, arguments: [:], in: nil, in: .page) { result in
            if case .success(let v) = result { out = v } else { out = "\(result)" }
            done.fulfill()
        }
        wait(for: [done], timeout: 20)
        return out
    }

    /// Puts the caret in `place` (page, shadow, frame) and makes the web view first responder, as a person's tap would.
    private func focus(_ view: WKWebView, _ place: String) {
        _ = js(view, """
            var el = \(place == "page" ? "document.getElementById('f')" : place == "shadow" ? "document.getElementById('h').shadowRoot.getElementById('t')" : "frames[0].document.body");
            if ('\(place)' === 'frame') { frames[0].focus(); el.focus(); var r = frames[0].document.createRange(); r.selectNodeContents(el); r.collapse(false); var s = frames[0].getSelection(); s.removeAllRanges(); s.addRange(r); }
            else el.focus();
            return true;
            """)
        _ = view.becomeFirstResponder()
        settle(0.3)
    }

    /// Everything the page holds or heard of the marker.
    private func seen(_ view: WKWebView) -> String {
        "\(js(view, """
            return [document.getElementById('f').value, document.getElementById('h').shadowRoot.getElementById('t').value,
                    frames[0] ? frames[0].document.body.textContent : 'no frame', window.__heard.join(',')].join(' | ');
            """) ?? "")"
    }

    private static let pasteSel = #selector(UIResponderStandardEditActions.paste(_:))
    private static let matchSel = #selector(UIResponderStandardEditActions.pasteAndMatchStyle(_:))

    /// Every way UIKit hands a paste to the page: the menu's Paste and Command-V (both are the paste: action sent to the
    /// first responder, which UIKit sends only where canPerformAction says yes), Paste and Match Style, and paste: sent
    /// straight to the content view and to the web view (what a keyboard's own paste key or a later UIKit might do).
    private func routes(_ view: WKWebView) -> [(String, () -> Void)] {
        let cv = NoSystemPaste.contentView(of: view)
        return [
            ("menu Paste / Command-V", { _ = UIApplication.shared.sendAction(Self.pasteSel, to: nil, from: nil, for: nil) }),
            ("Paste and Match Style", { _ = UIApplication.shared.sendAction(Self.matchSel, to: nil, from: nil, for: nil) }),
            ("paste: to the content view", { _ = cv?.perform(Self.pasteSel, with: nil) }),
            ("pasteAndMatchStyle: to the content view", { _ = cv?.perform(Self.matchSel, with: nil) }),
            ("paste: to the web view", { _ = view.perform(Self.pasteSel, with: nil) }),
        ]
    }

    func testTheSystemPasteIsRefusedInEveryField() {
        UIPasteboard.general.setItems([["public.utf8-plain-text": Self.marker]], options: [:])
        // the control: a plain web view takes the system paste in each place, so the probe sees a paste when there is one
        for place in ["page", "shadow", "frame"] {
            let plain = page(foxy: false)
            focus(plain, place)
            UIPasteboard.general.setItems([["public.utf8-plain-text": Self.marker]], options: [:])
            _ = UIApplication.shared.sendAction(Self.pasteSel, to: nil, from: nil, for: nil)
            settle(0.8)
            let got = seen(plain)
            XCTAssertTrue(got.contains(Self.marker), "control, \(place): a plain web view takes the menu's Paste (\(got))")
            plain.removeFromSuperview()
        }
        // Foxy's web view: no route pastes in any place, no paste event is heard, and both views say they cannot paste
        for place in ["page", "shadow", "frame"] {
            let view = page(foxy: true)
            focus(view, place)
            let cv = NoSystemPaste.contentView(of: view)
            XCTAssertNotNil(cv, "the content view is found under the web view")
            for sel in [Self.pasteSel, Self.matchSel] {
                XCTAssertFalse(view.canPerformAction(sel, withSender: nil), "\(place): the web view cannot \(sel)")
                XCTAssertEqual(cv?.canPerformAction(sel, withSender: nil), false, "\(place): the content view cannot \(sel)")
                XCTAssertNil(cv?.target(forAction: sel, withSender: nil), "\(place): no responder takes \(sel)")
            }
            for (name, run) in routes(view) {
                UIPasteboard.general.setItems([["public.utf8-plain-text": Self.marker]], options: [:])
                run()
                settle(0.5)
                let got = seen(view)
                XCTAssertFalse(got.contains(Self.marker) || got.contains("paste "), "\(place), \(name): nothing pasted (\(got))")
            }
            view.removeFromSuperview()
        }
    }

    /// A paste command never reaches a menu built for the page: the edit menu, and on an iPad the main menu's Command-V.
    func testThePageMenusHaveNoPaste() {
        let cut = UICommand(title: "Cut", action: #selector(UIResponderStandardEditActions.cut(_:)))
        let copy = UICommand(title: "Copy", action: #selector(UIResponderStandardEditActions.copy(_:)))
        let paste = UIKeyCommand(title: "Paste", action: Self.pasteSel, input: "v", modifierFlags: .command)
        let match = UICommand(title: "Paste and Match Style", action: Self.matchSel)
        let inner = UIMenu(title: "", options: .displayInline, children: [paste, match])
        let menu = UIMenu(title: "Edit", identifier: .standardEdit, children: [cut, copy, inner])
        let left = NoSystemPaste.withoutPaste(menu)
        func actions(_ m: UIMenu) -> [String] {
            m.children.flatMap { e -> [String] in
                if let s = e as? UIMenu { return actions(s) }
                if let c = e as? UICommand { return [NSStringFromSelector(c.action)] }
                return []
            }
        }
        XCTAssertEqual(actions(left), ["cut:", "copy:"], "cut and copy stay; Paste and Paste and Match Style are gone")
        XCTAssertTrue(NoSystemPaste.isPaste(NSSelectorFromString("_pasteAsQuotation:")), "and any paste WebKit adds later is a paste")
        XCTAssertFalse(NoSystemPaste.isPaste(#selector(UIResponderStandardEditActions.copy(_:))))
    }

    /// WebKit's own Paste callout for navigator.clipboard.readText (the fifth review, N1), in the main window and in a
    /// frame's first window, with no page script to refuse it: the control shows the callout; Foxy's web view shows none
    /// and the page is refused at once. execCommand('paste') in the frame does nothing either.
    func testWebKitsPasteCalloutNeverShows() {
        let ask = """
            window.__r = 'pending'; window.__rf = 'pending';
            document.getElementById('f').focus();
            navigator.clipboard.readText().then(function (t) { window.__r = 'read:' + t; }, function (e) { window.__r = 'refused:' + e.name; });
            0
            """
        // the control: the callout is up and the read waits on the person
        let plain = page(foxy: false)
        focus(plain, "page")
        UIPasteboard.general.setItems([["public.utf8-plain-text": Self.marker]], options: [:])
        plain.evaluateJavaScript(ask) { _, _ in }
        settle(2)
        XCTAssertTrue(Self.pasteCalloutOnScreen(), "control: WebKit's Paste callout is on screen for readText in a plain web view")
        // Not held for a person: a plain web view left waiting on its callout for about 20 s had the test app killed (seen
        // 2026-12-03, iOS 18.3 simulator), so the control's callout is only looked at, then its web view taken away.
        // NATIVE_PASTE_PERSON_TAPS=1 (TEST_RUNNER_NATIVE_PASTE_PERSON_TAPS through xcodebuild) holds Foxy's page below
        // for a real tap and long press on the field.
        let person = ProcessInfo.processInfo.environment["NATIVE_PASTE_PERSON_TAPS"] == "1"
        plain.removeFromSuperview()
        settle(1.5)

        let view = page(foxy: true)
        focus(view, "page")
        UIPasteboard.general.setItems([["public.utf8-plain-text": Self.marker]], options: [:])
        view.evaluateJavaScript(ask) { _, _ in }
        view.evaluateJavaScript("""
            var fw = frames[0];
            fw.navigator.clipboard.readText().then(function (t) { window.__rf = 'read:' + t; }, function (e) { window.__rf = 'refused:' + e.name; });
            window.__ef = String(fw.document.execCommand('paste'));
            0
            """) { _, _ in }
        settle(1)
        XCTAssertFalse(Self.pasteCalloutOnScreen(), "no Paste callout is on screen")
        // a person pressing where the callout's Paste would be: the menu's paste: as UIKit sends it, and every Paste on screen
        _ = UIApplication.shared.sendAction(Self.pasteSel, to: nil, from: nil, for: nil)
        let pressed = Self.pressEveryPaste()
        XCTAssertEqual(pressed, "none", "there is no Paste anywhere on screen to press")
        if person {
            print("NATIVE PASTE: Foxy's page held 40 s for a real tap and long press on the field", Date().timeIntervalSince1970)
            settle(40)
            print("NATIVE PASTE: a callout on screen after the hold:", Self.pasteCalloutOnScreen())
        }
        let got = js(view, "return [window.__r, window.__rf, window.__ef, document.getElementById('f').value, frames[0].document.body.textContent].join(' | ');") as? String ?? ""
        XCTAssertTrue(got.hasPrefix("refused:NotAllowedError | refused:NotAllowedError | false |"), "the page is refused in the main window and the frame's first window (\(got))")
        XCTAssertFalse(got.contains(Self.marker), "and never sees the clipboard (\(got))")
        view.removeFromSuperview()
    }

    /// A drop into the page: the content view's drop delegate refuses it, for any session.
    func testADropIsRefused() {
        func ask(_ view: WKWebView) -> (Bool?, UIDropOperation?) {
            guard let cv = NoSystemPaste.contentView(of: view), let delegate = cv as? UIDropInteractionDelegate else { return (nil, nil) }
            let interaction = cv.interactions.compactMap { $0 as? UIDropInteraction }.first ?? UIDropInteraction(delegate: delegate)
            let session = FakeDrop(text: Self.marker, at: CGPoint(x: 40, y: 20))
            let can = delegate.dropInteraction?(interaction, canHandle: session)
            let op = delegate.dropInteraction?(interaction, sessionDidUpdate: session).operation
            return (can, op)
        }
        let plain = page(foxy: false)
        focus(plain, "page")
        let (plainCan, _) = ask(plain)
        XCTAssertEqual(plainCan, true, "control: a plain web view would take a drop of text")
        plain.removeFromSuperview()

        let view = page(foxy: true)
        focus(view, "page")
        let cv = NoSystemPaste.contentView(of: view)
        XCTAssertNotNil(cv as? UIDropInteractionDelegate, "WebKit's content view is the page's drop delegate")
        let (can, op) = ask(view)
        XCTAssertEqual(can, false, "Foxy's web view refuses a drop session")
        XCTAssertEqual(op, .forbidden, "and forbids it if UIKit asks anyway")
        if let cv, let delegate = cv as? UIDropInteractionDelegate {
            delegate.dropInteraction?(UIDropInteraction(delegate: delegate), performDrop: FakeDrop(text: Self.marker, at: CGPoint(x: 40, y: 20)))
            settle(0.5)
            XCTAssertFalse(seen(view).contains(Self.marker) || seen(view).contains("drop "), "a drop performed anyway puts nothing in the page")
        }
        view.removeFromSuperview()
    }

    /// The app's own web view is a FoxyPageWebView, with WebKit's Paste callout off.
    func testTheAppsWebViewIsTheGuardedOne() {
        let config = WKWebViewConfiguration()
        XCTAssertEqual(NoSystemPaste.isOn(config.preferences, feature: NoSystemPaste.domPasteKey), true, "on by default")
        XCTAssertTrue(NoSystemPaste.switchOffDOMPaste(config.preferences))
        XCTAssertEqual(NoSystemPaste.isOn(config.preferences, feature: NoSystemPaste.domPasteKey), false)
        XCTAssertTrue(FoxyPageWebView(frame: .zero, configuration: config).domPasteRequestsOff)
        let host = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.windows.first?.rootViewController }.first
        func find(_ v: UIView) -> WKWebView? { if let w = v as? WKWebView { return w }; for s in v.subviews { if let w = find(s) { return w } }; return nil }
        if let root = host?.view, let web = find(root) {
            XCTAssertTrue(web is FoxyPageWebView, "the hosting app's page web view is a FoxyPageWebView (\(type(of: web)))")
            XCTAssertEqual((web as? FoxyPageWebView)?.domPasteRequestsOff, true)
        } else {
            XCTFail("the hosting app's web view was not found")
        }
    }

    static func pasteCalloutOnScreen() -> Bool {
        var seen = false
        func walk(_ v: UIView) {
            if v.accessibilityLabel == "Paste" || (v as? UILabel)?.text == "Paste" || (v as? UIButton)?.currentTitle == "Paste" { seen = true }
            v.subviews.forEach(walk)
        }
        for s in UIApplication.shared.connectedScenes { for w in (s as? UIWindowScene)?.windows ?? [] { walk(w) } }
        return seen
    }

    /// Presses every view that says "Paste" in any window, as VoiceOver or a list's selection would (the fifth review's
    /// way of standing in for a tap on WebKit's callout).
    static func pressEveryPaste() -> String {
        var found: [String] = []
        func walk(_ v: UIView) {
            if v.accessibilityLabel == "Paste" || (v as? UILabel)?.text == "Paste" {
                var target: UIView? = v
                while let t = target {
                    if let cell = t as? UICollectionViewCell {
                        var up = cell.superview
                        while let u = up, !(u is UICollectionView) { up = u.superview }
                        if let list = up as? UICollectionView, let ip = list.indexPath(for: cell) {
                            list.selectItem(at: ip, animated: false, scrollPosition: [])
                            list.delegate?.collectionView?(list, didSelectItemAt: ip)
                            found.append("selected"); break
                        }
                    }
                    if t.accessibilityActivate() { found.append("activated"); break }
                    if let c = t as? UIControl { c.sendActions(for: .touchUpInside); found.append("touchUpInside"); break }
                    target = t.superview
                }
            }
            v.subviews.forEach(walk)
        }
        for s in UIApplication.shared.connectedScenes { for w in (s as? UIWindowScene)?.windows ?? [] { walk(w) } }
        return found.isEmpty ? "none" : found.joined(separator: ",")
    }
}

/// A drop session holding one piece of text, as another app's drag would bring it.
private final class FakeDrop: NSObject, UIDropSession {
    let text: String
    let point: CGPoint
    init(text: String, at point: CGPoint) { self.text = text; self.point = point }
    var items: [UIDragItem] { [UIDragItem(itemProvider: NSItemProvider(object: text as NSString))] }
    func location(in view: UIView) -> CGPoint { point }
    var allowsMoveOperation: Bool { false }
    var isRestrictedToDraggingApplication: Bool { false }
    func hasItemsConforming(toTypeIdentifiers typeIdentifiers: [String]) -> Bool { true }
    func canLoadObjects(ofClass aClass: NSItemProviderReading.Type) -> Bool { aClass == NSString.self }
    var localDragSession: UIDragSession? { nil }
    var progressIndicatorStyle: UIDropSessionProgressIndicatorStyle = .none
    func loadObjects(ofClass aClass: NSItemProviderReading.Type, completion: @escaping ([NSItemProviderReading]) -> Void) -> Progress {
        completion([text as NSString]); return Progress(totalUnitCount: 1)
    }
    var progress: Progress { Progress(totalUnitCount: 1) }
}
