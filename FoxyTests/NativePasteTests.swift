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
    private func page(foxy: Bool, domPasteOff: Bool = true) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        if foxy && domPasteOff { XCTAssertTrue(NoSystemPaste.switchOffDOMPaste(config.preferences), "this WebKit has DOMPasteAccessRequestsEnabled, and it reads off") }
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
    /// The review of 2026-12-03 (M1) added WebKit's _pasteAndMatchStyle: and pasteWithCompletionHandler: (both pasted,
    /// straight to the content view), UIKit's pasteItemProviders:, and every other paste action the content view's
    /// class has (`NoSystemPaste.pasteActions`).
    private func routes(_ view: WKWebView) -> [(String, () -> Void)] {
        let cv = NoSystemPaste.contentView(of: view)
        let underscoreMatch = NSSelectorFromString("_pasteAndMatchStyle:")
        var all: [(String, () -> Void)] = [
            ("menu Paste / Command-V", { _ = UIApplication.shared.sendAction(Self.pasteSel, to: nil, from: nil, for: nil) }),
            ("Paste and Match Style", { _ = UIApplication.shared.sendAction(Self.matchSel, to: nil, from: nil, for: nil) }),
            ("_pasteAndMatchStyle: sent as an action", { _ = UIApplication.shared.sendAction(underscoreMatch, to: nil, from: nil, for: nil) }),
            ("paste: to the content view", { _ = cv?.perform(Self.pasteSel, with: nil) }),
            ("pasteAndMatchStyle: to the content view", { _ = cv?.perform(Self.matchSel, with: nil) }),
            ("_pasteAndMatchStyle: to the content view", { _ = cv?.perform(underscoreMatch, with: nil) }),
            ("pasteItemProviders: to the content view", {
                _ = cv?.perform(NSSelectorFromString("pasteItemProviders:"), with: [NSItemProvider(object: Self.marker as NSString)])
            }),
            ("pasteWithCompletionHandler: to the content view", { [self] in
                let sel = NSSelectorFromString("pasteWithCompletionHandler:")
                guard let cv, cv.responds(to: sel) else { return XCTFail("WKContentView has pasteWithCompletionHandler: (iOS 18)") }
                typealias F = @convention(c) (AnyObject, Selector, @convention(block) () -> Void) -> Void
                let done = expectation(description: "the completion is called")
                unsafeBitCast(cv.method(for: sel), to: F.self)(cv, sel, { done.fulfill() })
                wait(for: [done], timeout: 10)
            }),
            // VoiceOver's two, sent only where the content view has them: UIKit's accessibility bundle adds them when iOS
            // loads it, and on iOS 26.2 it was not loaded in a run of all FoxyTests (an unrecognized selector, so nothing
            // to send them to); testEveryPasteMethodOfTheContentViewIsRefusedOrInert proves they are refused once there
            ("_accessibilityPaste (VoiceOver's Paste) on the content view", {
                let sel = NSSelectorFromString("_accessibilityPaste")
                guard let cv, cv.responds(to: sel) else { return print("NATIVE PASTE: no _accessibilityPaste on this content view") }
                _ = cv.perform(sel)
            }),
            ("_accessibilityAuthenticatedPasteWithValue: on the content view", {
                let sel = NSSelectorFromString("_accessibilityAuthenticatedPasteWithValue:")
                guard let cv, cv.responds(to: sel) else { return print("NATIVE PASTE: no _accessibilityAuthenticatedPasteWithValue: on this content view") }
                _ = cv.perform(sel, with: Data(Self.marker.utf8) as NSData)
            }),
            ("paste: to the web view", { _ = view.perform(Self.pasteSel, with: nil) }),
        ]
        if let cv, let cls = object_getClass(cv) {
            for sel in NoSystemPaste.pasteActions(of: cls) {
                let name = NSStringFromSelector(sel)
                if name.hasPrefix("_accessibility") { continue } // above, with their own arguments
                all.append(("\(name) from the class's own list", { _ = name.hasSuffix(":") ? cv.perform(sel, with: nil) : cv.perform(sel) }))
            }
        }
        return all
    }

    /// Every method with "paste" in its name that the content view's class chain answers, on this iOS: each one is either
    /// refused for Foxy's page (an action in `pasteActions`, or pasteWithCompletionHandler:) or on the list below, read
    /// and found to put nothing in the page. A WebKit or UIKit that adds one fails here until it is looked at.
    func testEveryPasteMethodOfTheContentViewIsRefusedOrInert() {
        let view = page(foxy: true)
        guard let cv = NoSystemPaste.contentView(of: view), let cls = object_getClass(cv) else { return XCTFail("no content view") }
        // read on iOS 18.3: each answers a question, keeps a setting, writes the pasteboard or speaks for VoiceOver
        let inert: Set<String> = [
            "_pasteboardChanged:", "_dataOwnerForPasteboard:", "supportedPasteboardTypesForCurrentSelection",
            "pasteConfiguration", "setPasteConfiguration:", "_setPasteConfiguration:", "canPasteItemProviders:", "_effectivePasteConfiguration",
            "_dataOwnerForPaste", "_setDataOwnerForPaste:", "_supportsImagePaste", "_writePromisedAttachmentToPasteboard:",
            "_accessibilityIgnoreNextPostPasteboardTextOperation:", "_accessibilityPostPasteboardTextForOperation:",
            "_accessibilityPostPasteboardTextForOperation:associatedObject:", "_accessibilityPostPaste",
            // WebKit's own callout: shown only with DOMPasteAccessRequestsEnabled on (testWebKitsPasteCalloutNeverShows),
            // and in that fallback a refused paste answers it as denied (testWithWebKitsSettingLeftOn...)
            "_requestDOMPasteAccessForCategory:requiresInteraction:elementRect:originIdentifier:completionHandler:",
            "_handleDOMPasteRequestWithResult:",
        ]
        let refused = Set(NoSystemPaste.pasteActions(of: cls).map(NSStringFromSelector) + ["pasteWithCompletionHandler:"])
        for must in ["paste:", "pasteAndMatchStyle:", "_pasteAndMatchStyle:", "pasteItemProviders:", "_pasteAsQuotation:", "pasteForWebView:"] {
            XCTAssertTrue(refused.contains(must), "\(must) is refused for Foxy's page")
        }
        // VoiceOver's two pastes come with UIKit's accessibility bundle, which iOS loads into the app when it chooses: on
        // iOS 26.2 a run of two test classes had them and a run of all FoxyTests did not (the content view had no
        // _accessibilityPaste at all, so nothing could send it). Where the class has one, it is refused; either way the
        // list that refuses them names both, read off a stand-in class that has them in WebKit's shapes, and a paste
        // method loaded late is refused when accessibility turns on (testAPasteMethodLoadedLateIsRefusedAfterAccessibilityTurnsOn)
        let voiceOver = ["_accessibilityPaste", "_accessibilityAuthenticatedPasteWithValue:"]
        for name in voiceOver where class_getInstanceMethod(cls, NSSelectorFromString(name)) != nil {
            XCTAssertTrue(refused.contains(name), "\(name) is refused for Foxy's page")
        }
        let standIn: [String] = NoSystemPaste.pasteActions(of: Self.voiceOverPasteStandIn).map(NSStringFromSelector)
        for name in voiceOver {
            XCTAssertTrue(standIn.contains(name), "\(name) is refused wherever a class has it (\(standIn))")
        }
        print("NATIVE PASTE: VoiceOver's pastes on this content view:", voiceOver.map { "\($0) \(class_getInstanceMethod(cls, NSSelectorFromString($0)) != nil)" })
        var all: [String] = []
        var c: AnyClass? = cls
        while let k = c {
            var n: UInt32 = 0
            if let list = class_copyMethodList(k, &n) {
                for i in 0..<Int(n) {
                    let name = NSStringFromSelector(method_getName(list[i]))
                    if name.lowercased().contains("paste"), !all.contains(name) { all.append(name) }
                }
                free(list)
            }
            c = class_getSuperclass(k)
        }
        for n in all {
            let m = class_getInstanceMethod(cls, NSSelectorFromString(n))
            print("NATIVE PASTE: \(cls) answers", n, m.flatMap { method_getTypeEncoding($0) }.map { String(cString: $0) } ?? "?",
                  refused.contains(n) ? "refused" : "inert")
        }
        XCTAssertTrue(all.contains("pasteWithCompletionHandler:") && all.contains("_pasteAndMatchStyle:"), "the walk sees WebKit's own (\(all))")
        for name in all where !refused.contains(name) {
            XCTAssertTrue(inert.contains(name), "\(name) is neither refused for Foxy's page nor read and found inert")
        }
        view.removeFromSuperview()
    }

    /// A class with VoiceOver's two paste methods in the shapes WebKit's content view has them (v@: and B@:@), made once.
    private static let voiceOverPasteStandIn: AnyClass = {
        let name = "FoxyTestsVoiceOverPasteStandIn"
        if let made = objc_lookUpClass(name) { return made }
        guard let cls = objc_allocateClassPair(NSObject.self, name, 0) else { fatalError("no stand-in class") }
        let paste: @convention(block) (AnyObject) -> Void = { _ in }
        let authenticated: @convention(block) (AnyObject, AnyObject?) -> Bool = { _, _ in false }
        class_addMethod(cls, NSSelectorFromString("_accessibilityPaste"), imp_implementationWithBlock(paste), "v@:")
        class_addMethod(cls, NSSelectorFromString("_accessibilityAuthenticatedPasteWithValue:"), imp_implementationWithBlock(authenticated), "B@:@")
        objc_registerClassPair(cls)
        return cls
    }()

    /// The fallback (the review of 2026-12-03, M2): Foxy's web view with WebKit's DOMPasteAccessRequestsEnabled left on,
    /// as a WebKit that renamed or dropped the key would give. readText then shows WebKit's own callout (the menu is
    /// not stripped, so it is never a callout with nothing to press), and once it is answered the page goes on.
    func testWithWebKitsSettingLeftOnTheCalloutShowsAndThePageNeverFreezes() {
        fallbackCalloutAnswered()
    }

    /// The same with WebKit's `_handleDOMPasteRequestWithResult:` missing (the second review, L1: a WebKit that renamed
    /// it left the page waiting 40 s): the refusal falls back to the public resignFirstResponder, and the page is freed
    /// within 2 s all the same.
    func testWithoutWebKitsDenyAnswerThePageIsStillFreed() {
        let real = NoSystemPaste.denySelector
        NoSystemPaste.denySelector = NSSelectorFromString("_foxyTestNoSuchDenyAnswer:")
        defer { NoSystemPaste.denySelector = real }
        fallbackCalloutAnswered()
    }

    /// A paste method that loads after the page was made (as UIKit's accessibility bundle does when VoiceOver, Switch
    /// Control or Full Keyboard Access turns on) is refused once VoiceOver's notification comes (the second review, L2).
    /// The control: the same method on a plain web view's content view (the same class) still runs.
    func testAPasteMethodLoadedLateIsRefusedAfterAccessibilityTurnsOn() {
        let view = page(foxy: true)
        guard let cv = NoSystemPaste.contentView(of: view), let cls = object_getClass(cv) else { return XCTFail("no content view") }
        let sel = NSSelectorFromString("_foxyTestLatePaste:")
        if class_getInstanceMethod(cls, sel) == nil {
            let body: @convention(block) (AnyObject, AnyObject?) -> Void = { _, _ in NativePasteTests.lateReached += 1 }
            XCTAssertTrue(class_addMethod(cls, sel, imp_implementationWithBlock(body), "v@:@"), "the late method is added")
        }
        NotificationCenter.default.post(name: UIAccessibility.voiceOverStatusDidChangeNotification, object: nil)
        settle(0.3)
        Self.lateReached = 0
        _ = cv.perform(sel, with: nil)
        XCTAssertEqual(Self.lateReached, 0, "Foxy's page refuses a paste method loaded after it was made")
        let plain = page(foxy: false)
        if let pcv = NoSystemPaste.contentView(of: plain) { _ = pcv.perform(sel, with: nil) }
        XCTAssertEqual(Self.lateReached, 1, "control: the same method runs for a plain web view")
        plain.removeFromSuperview()
        view.removeFromSuperview()
    }
    static var lateReached = 0

    private func fallbackCalloutAnswered() {
        let view = page(foxy: true, domPasteOff: false)
        XCTAssertEqual((view as? FoxyPageWebView)?.domPasteRequestsOff, false, "the setting is left on")
        focus(view, "page")
        UIPasteboard.general.setItems([["public.utf8-plain-text": Self.marker]], options: [:])
        view.evaluateJavaScript("window.__r = 'pending'; navigator.clipboard.readText().then(function (t) { window.__r = 'read'; }, function (e) { window.__r = 'refused:' + e.name; }); 0") { _, _ in }
        settle(1.5)
        func answers(within seconds: Double) -> Any? {
            let done = expectation(description: "the page answers")
            var out: Any?
            view.evaluateJavaScript("String(window.__r)") { v, e in out = v ?? "\(e.map { "\($0)" } ?? "nil")"; done.fulfill() }
            _ = XCTWaiter.wait(for: [done], timeout: seconds)
            return out
        }
        let up = Self.pasteCalloutOnScreen()
        XCTAssertTrue(up, "WebKit's own Paste callout is on screen, with its Paste, for the person to answer")
        // the callout's Paste pressed as a person would: UIKit sends paste: to the content view, which Foxy refuses, and
        // the refusal answers WebKit's request as denied, so the page is told no and goes on
        let pressed = up ? Self.pressEveryPaste() : "none"
        _ = UIApplication.shared.sendAction(Self.pasteSel, to: nil, from: nil, for: nil)
        let first = answers(within: 2)
        print("NATIVE PASTE: setting on: callout \(up), pressed \(pressed), the page said \(first ?? "nothing")")
        XCTAssertEqual(first as? String, "refused:NotAllowedError", "the page answers within 2 s, refused: never a freeze, never the clipboard")
        view.removeFromSuperview()
        settle(1)
    }

    /// The keyboard's shortcut bar (an iPad's) has no Paste for Foxy's page (the review, L4): its groups are gone; a plain
    /// web view's are there.
    func testTheShortcutBarHasNoPaste() {
        // UIKit's groups are system owned (reading their items throws), so they are counted, not opened
        func groups(_ view: WKWebView) -> Int {
            guard let cv = NoSystemPaste.contentView(of: view) else { return -1 }
            return cv.inputAssistantItem.leadingBarButtonGroups.count + cv.inputAssistantItem.trailingBarButtonGroups.count
        }
        let plain = page(foxy: false)
        focus(plain, "page")
        XCTAssertGreaterThan(groups(plain), 0, "control: a plain web view's shortcut bar has its groups (undo, cut, copy, Paste)")
        plain.removeFromSuperview()
        let view = page(foxy: true)
        focus(view, "page")
        XCTAssertEqual(groups(view), 0, "Foxy's page's shortcut bar has no groups, so no Paste")
        focus(view, "frame")
        XCTAssertEqual(groups(view), 0, "nor after the caret moves")
        view.removeFromSuperview()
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
