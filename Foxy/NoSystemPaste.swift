import UIKit
import WebKit
import ObjectiveC

/// No system Paste and no drop into Foxy's page (the keeper's decision of 2026-12-03, "A"): the clipboard reaches the page
/// only through the bridge (`clipboard`, where iOS asks Allow Paste and SeedPasteboard answers a recovery phrase as
/// nothing), whatever frame or field the page managed to make. Page script cannot undo any of it.
///
/// Three layers, each closing a way the page could otherwise get the clipboard with no prompt of the phone's:
/// - **The web view** (`FoxyPageWebView`, a public subclass): `canPerformAction` refuses every action whose name has
///   "paste" in it (paste:, pasteAndMatchStyle:, and any WebKit adds later), `paste:` and `pasteAndMatchStyle:` do
///   nothing, and the edit menu built for it has no Paste.
/// - **The content view under it** (the view WebKit makes first responder, so the one UIKit asks): the web view's answer
///   is not asked there (the fifth review, N1: while WebKit's own Paste callout for `navigator.clipboard.readText` is up,
///   the content view says it can paste whatever the web view says). Its class gets the same refusal (canPerformAction
///   only while WebKit's callout is switched off, below: see `domPasteRequestsOff`), by replacing the
///   implementations of PUBLIC UIKit selectors only: `canPerformAction(_:withSender:)`, `paste(_:)`,
///   `pasteAndMatchStyle(_:)`, and UIDropInteractionDelegate's `dropInteraction(_:canHandle:)`,
///   `dropInteraction(_:sessionDidUpdate:)` and `dropInteraction(_:performDrop:)`, so a drop is refused too. The class is
///   found from the web view's own view tree, not by name. Each replacement asks first whether the content view belongs
///   to a FoxyPageWebView; any other web view gets WebKit's own answer. Swizzling was chosen over a responder trick
///   (a view in front of the content view, or a subclass of a WebKit class): it holds whichever view WebKit makes first
///   responder and survives a content view WebKit makes again, and it names no private selector, so it is the kind of
///   change App Review sees in many apps. The risk is that a later WebKit pastes by a route with another name: the
///   tests (NativePasteTests) send every route UIKit has and fail if one pastes.
/// - **WebKit's own setting** (`switchOffDOMPaste`): `DOMPasteAccessRequestsEnabled` off, so WebKit never shows its
///   Paste callout for `navigator.clipboard.readText`/`read` or `execCommand('paste')` in any window of any frame
///   (frames' first windows included: a setting is the page's, not a script's) and refuses the read at once. Like
///   `switchOffWebRTC` it is not public WebKit (`_setEnabled:forFeature:`), set by name and checked; a WebKit without it
///   leaves the content view's refusal and the page scripts.
final class FoxyPageWebView: WKWebView {
    /// WebKit's DOMPasteAccessRequestsEnabled reads off for this web view (`NoSystemPaste.switchOffDOMPaste`, set on
    /// its configuration before it was made). Only then does the content view refuse paste in `canPerformAction` too:
    /// with WebKit's own Paste callout still possible, a callout that could show no Paste left the page waiting and the
    /// test app was killed (iOS 18.3 simulator, 2026-12-03), so there the callout is left to show and its Paste does
    /// nothing (`paste(_:)` below and the content view's own). Only a WebKit without the setting gets there.
    let domPasteRequestsOff: Bool

    override init(frame: CGRect, configuration: WKWebViewConfiguration) {
        domPasteRequestsOff = NoSystemPaste.isOn(configuration.preferences, feature: NoSystemPaste.domPasteKey) == false
        super.init(frame: frame, configuration: configuration)
        NoSystemPaste.guardContentView(of: self)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("not made from a storyboard") }

    override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
        if NoSystemPaste.isPaste(action) { return false }
        return super.canPerformAction(action, withSender: sender)
    }

    @objc override func paste(_ sender: Any?) {
        print("[foxy] the system Paste is refused in the page; PASTE reads through the phone")
    }

    @objc override func pasteAndMatchStyle(_ sender: Any?) {
        print("[foxy] the system Paste is refused in the page; PASTE reads through the phone")
    }

    override func buildMenu(with builder: UIMenuBuilder) {
        super.buildMenu(with: builder)
        NoSystemPaste.strip(builder)
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        // a content view WebKit made again (after its web process ended) is a new view of the same class: already guarded
        NoSystemPaste.guardContentView(of: self)
    }
}

enum NoSystemPaste {
    /// Any edit action with "paste" in its name: paste:, pasteAndMatchStyle:, and whatever WebKit or UIKit add.
    static func isPaste(_ action: Selector) -> Bool {
        NSStringFromSelector(action).lowercased().contains("paste")
    }

    /// The content view's class, once it has been given the refusals (one class for every WKWebView in the app).
    private static var guarded: Set<ObjectIdentifier> = []

    /// The FoxyPageWebView `view` is the content of (nil for any other web view's).
    static func owner(_ view: UIView) -> FoxyPageWebView? {
        var up = view.superview
        while let v = up {
            if let foxy = v as? FoxyPageWebView { return foxy }
            if v is WKWebView { return nil }
            up = v.superview
        }
        return nil
    }
    static func owned(_ view: UIView) -> Bool { owner(view) != nil }

    /// The view WebKit makes first responder for the page: the scroll view's subview that takes text.
    static func contentView(of webView: WKWebView) -> UIView? {
        webView.scrollView.subviews.first { $0 is UITextInput }
    }

    /// True when the content view's class refuses paste and drops for a FoxyPageWebView.
    @discardableResult
    static func guardContentView(of webView: WKWebView) -> Bool {
        guard let view = contentView(of: webView), let cls = object_getClass(view) else {
            print("[foxy] no content view found under the web view; the system Paste is refused by the web view alone")
            return false
        }
        if guarded.contains(ObjectIdentifier(cls)) { return true }
        guarded.insert(ObjectIdentifier(cls))
        hookCanPerform(cls)
        hookPaste(cls, #selector(UIResponderStandardEditActions.paste(_:)))
        hookPaste(cls, #selector(UIResponderStandardEditActions.pasteAndMatchStyle(_:)))
        hookDrops(cls)
        return true
    }

    private static func hookCanPerform(_ cls: AnyClass) {
        let sel = #selector(UIResponder.canPerformAction(_:withSender:))
        guard let m = class_getInstanceMethod(cls, sel) else { return }
        typealias Can = @convention(c) (AnyObject, Selector, Selector, AnyObject?) -> Bool
        let old = unsafeBitCast(method_getImplementation(m), to: Can.self)
        let now: @convention(block) (AnyObject, Selector, AnyObject?) -> Bool = { me, action, sender in
            if isPaste(action), let v = me as? UIView, let web = owner(v), web.domPasteRequestsOff { return false }
            return old(me, sel, action, sender)
        }
        class_replaceMethod(cls, sel, imp_implementationWithBlock(now), method_getTypeEncoding(m))
    }

    private static func hookPaste(_ cls: AnyClass, _ sel: Selector) {
        guard let m = class_getInstanceMethod(cls, sel) else { return }
        typealias Paste = @convention(c) (AnyObject, Selector, AnyObject?) -> Void
        let old = unsafeBitCast(method_getImplementation(m), to: Paste.self)
        let now: @convention(block) (AnyObject, AnyObject?) -> Void = { me, sender in
            if let v = me as? UIView, owned(v) {
                print("[foxy] the system Paste is refused in the page; PASTE reads through the phone")
                return
            }
            old(me, sel, sender)
        }
        class_replaceMethod(cls, sel, imp_implementationWithBlock(now), method_getTypeEncoding(m))
    }

    private static func hookDrops(_ cls: AnyClass) {
        let can = #selector(UIDropInteractionDelegate.dropInteraction(_:canHandle:))
        if let m = class_getInstanceMethod(cls, can) {
            typealias F = @convention(c) (AnyObject, Selector, UIDropInteraction, AnyObject) -> Bool
            let old = unsafeBitCast(method_getImplementation(m), to: F.self)
            let now: @convention(block) (AnyObject, UIDropInteraction, AnyObject) -> Bool = { me, interaction, session in
                if let v = me as? UIView, owned(v) { return false }
                return old(me, can, interaction, session)
            }
            class_replaceMethod(cls, can, imp_implementationWithBlock(now), method_getTypeEncoding(m))
        }
        let update = #selector(UIDropInteractionDelegate.dropInteraction(_:sessionDidUpdate:))
        if let m = class_getInstanceMethod(cls, update) {
            typealias F = @convention(c) (AnyObject, Selector, UIDropInteraction, AnyObject) -> UIDropProposal
            let old = unsafeBitCast(method_getImplementation(m), to: F.self)
            let now: @convention(block) (AnyObject, UIDropInteraction, AnyObject) -> UIDropProposal = { me, interaction, session in
                if let v = me as? UIView, owned(v) { return UIDropProposal(operation: .forbidden) }
                return old(me, update, interaction, session)
            }
            class_replaceMethod(cls, update, imp_implementationWithBlock(now), method_getTypeEncoding(m))
        }
        let perform = #selector(UIDropInteractionDelegate.dropInteraction(_:performDrop:))
        if let m = class_getInstanceMethod(cls, perform) {
            typealias F = @convention(c) (AnyObject, Selector, UIDropInteraction, AnyObject) -> Void
            let old = unsafeBitCast(method_getImplementation(m), to: F.self)
            let now: @convention(block) (AnyObject, UIDropInteraction, AnyObject) -> Void = { me, interaction, session in
                if let v = me as? UIView, owned(v) { print("[foxy] a drop into the page is refused"); return }
                old(me, perform, interaction, session)
            }
            class_replaceMethod(cls, perform, imp_implementationWithBlock(now), method_getTypeEncoding(m))
        }
    }

    /// The edit menu (and, on an iPad's keyboard, the main menu's ⌘V) with no Paste command in it.
    static func strip(_ builder: UIMenuBuilder) {
        for id in [UIMenu.Identifier.standardEdit, .edit] {
            if let menu = builder.menu(for: id) { builder.replace(menu: id, with: withoutPaste(menu)) }
        }
    }

    /// `menu` and every menu in it, with every paste command taken out.
    static func withoutPaste(_ menu: UIMenu) -> UIMenu {
        menu.replacingChildren(menu.children.compactMap { e in
            if let sub = e as? UIMenu { return withoutPaste(sub) }
            if let c = e as? UICommand, isPaste(c.action) { return nil }
            return e
        })
    }

    /// WebKit's DOMPasteAccessRequestsEnabled off: no Paste callout of WebKit's own, in any frame. True when the setting
    /// is there and now reads off. Set before the web view is made.
    @discardableResult
    static func switchOffDOMPaste(_ preferences: WKPreferences) -> Bool {
        switchOff(preferences, feature: domPasteKey)
    }

    static let domPasteKey = "DOMPasteAccessRequestsEnabled"

    private static func feature(_ preferences: WKPreferences, _ key: String) -> NSObject? {
        let list = NSSelectorFromString("_features")
        let type: AnyObject = WKPreferences.self
        guard type.responds(to: list), preferences.responds(to: NSSelectorFromString("_setEnabled:forFeature:")),
              preferences.responds(to: NSSelectorFromString("_isEnabledForFeature:")),
              let all = type.perform(list)?.takeUnretainedValue() as? [NSObject] else { return nil }
        return all.first { ($0.value(forKey: "key") as? String) == key }
    }

    /// Whether WebKit's feature `key` is on in `preferences`; nil when this WebKit has no such feature.
    static func isOn(_ preferences: WKPreferences, feature key: String) -> Bool? {
        guard let f = feature(preferences, key) else { return nil }
        let get = NSSelectorFromString("_isEnabledForFeature:")
        typealias Get = @convention(c) (AnyObject, Selector, AnyObject) -> Bool
        return unsafeBitCast(preferences.method(for: get), to: Get.self)(preferences, get, f)
    }

    /// WebKit's feature `key` set off; true when it is there and now reads off.
    static func switchOff(_ preferences: WKPreferences, feature key: String) -> Bool {
        guard let f = feature(preferences, key) else {
            print("[foxy] this WebKit has no \(key); the content view's refusal and the page scripts hold it")
            return false
        }
        let set = NSSelectorFromString("_setEnabled:forFeature:")
        typealias Set = @convention(c) (AnyObject, Selector, Bool, AnyObject) -> Void
        unsafeBitCast(preferences.method(for: set), to: Set.self)(preferences, set, false, f)
        return isOn(preferences, feature: key) == false
    }
}
