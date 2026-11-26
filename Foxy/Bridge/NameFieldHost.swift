import UIKit

/// NAME CARD's field, the phone's own, laid over the page's (NameFieldRules.swift says why, where and how it is drawn).
///
/// The host covers the page's box, and is clear: the page's border, corners and background show through it. Over the page's
/// field sits a cover in the box's own background, so the page's text under it never shows twice, and in the cover the text field,
/// in the page's font, size, weight, letter spacing, colour and caret. A touch anywhere in the box puts the caret in the field, as
/// a touch on the page's box did.
///
/// What is typed goes to the page as it is typed (`onText`), cut to the page's number of characters as the page counts them; the
/// page's draft stays the one that counts. RETURN is the screen's own NEXT (`onDone`), and the keyboard stays up for a name not
/// yet typed (the page says why). Public API only: no WebKit selector, nothing swizzled.
final class NameFieldHost: UIView, UITextFieldDelegate {

    let field = NameTextField()
    private let cover = UIView()
    private let max: Int
    /// Whether it may hold the keyboard now: never under a native screen (NameFieldGuard.nativeScreenUp).
    private let mayFocus: () -> Bool
    private let onText: (String) -> Void
    private let onDone: () -> Void
    private var activeWatch: NSObjectProtocol?

    init(max: Int, mayFocus: @escaping () -> Bool, onText: @escaping (String) -> Void, onDone: @escaping () -> Void) {
        self.max = min(max, NameFieldRules.longest)
        self.mayFocus = mayFocus
        self.onText = onText
        self.onDone = onDone
        super.init(frame: .zero)
        backgroundColor = .clear
        isAccessibilityElement = false
        cover.isUserInteractionEnabled = false
        addSubview(cover)
        field.borderStyle = .none
        field.backgroundColor = .clear
        field.autocorrectionType = .no
        field.spellCheckingType = .no
        field.smartDashesType = .no
        field.smartQuotesType = .no
        field.smartInsertDeleteType = .no
        field.returnKeyType = .done
        field.enablesReturnKeyAutomatically = false
        field.clearButtonMode = .never
        field.delegate = self
        field.addTarget(self, action: #selector(changed), for: .editingChanged)
        addSubview(field)
        addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(tapped)))
        /* The card's sheet takes the focus from Foxy without the background, and a keyboard asked for in that moment does not
         * come. It is asked for again as Foxy has the focus back, for as long as the field is up and does not have it. */
        activeWatch = NotificationCenter.default.addObserver(
            forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            guard let self, self.window != nil else { return }
            // Face ID, Control Center or the card's sheet gone: never back over a native screen that came up meanwhile
            guard self.mayFocus() else { self.field.resignFirstResponder(); return }
            if !self.field.isFirstResponder { self.field.becomeFirstResponder() }
        }
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    deinit {
        if let activeWatch { NotificationCenter.default.removeObserver(activeWatch) }
    }

    /// Lay it at `box`, in its parent's space, with the page's field at `fieldRect` (both as the page measured them) and drawn
    /// as `look` says. `fresh`: the first time, when the page's text is taken; a host moved keeps what is being typed.
    func lay(box: CGRect, fieldRect: CGRect, look: NameFieldRules.Look, fresh: Bool) {
        frame = box
        let inBox = fieldRect.offsetBy(dx: -box.minX, dy: -box.minY)
        cover.frame = inBox
        field.frame = NameFieldRules.textFrame(field: fieldRect, box: box, look: look)
        let back = Self.uiColor(look.background) ?? .clear
        cover.backgroundColor = back
        let ink = Self.uiColor(look.color) ?? .label
        let font = UIFont.systemFont(ofSize: look.fontSize, weight: Self.uiWeight(look.weight))
        field.font = font
        field.textColor = ink
        field.tintColor = Self.uiColor(look.caret) ?? ink
        field.textAlignment = look.centred ? .center : .natural
        field.defaultTextAttributes = [.font: font, .foregroundColor: ink, .kern: look.kern]
        let hint = Self.uiColor(look.placeholderColor).flatMap { $0 == ink ? nil : $0 } ?? ink.withAlphaComponent(0.3)
        field.attributedPlaceholder = NSAttributedString(string: look.placeholder,
                                                         attributes: [.font: font, .foregroundColor: hint, .kern: look.kern])
        switch look.capitals {
        case "none", "off": field.autocapitalizationType = .none
        case "characters": field.autocapitalizationType = .allCharacters
        case "sentences", "on": field.autocapitalizationType = .sentences
        default: field.autocapitalizationType = .words
        }
        // VoiceOver reads it as the page's field read: its label where it has one, else what it holds or its placeholder
        field.accessibilityLabel = look.label.isEmpty ? nil : look.label
        field.keyboardAppearance = (back.luminance < 0.5) ? .dark : .light
        if fresh { field.text = NameFieldRules.cut(look.text, max: max) }
    }

    /// The keyboard up, now; false where iOS would not (asked again as Foxy has the focus back).
    @discardableResult
    func focus() -> Bool {
        guard mayFocus() else {
            field.resignFirstResponder()
            return false
        }
        return field.isFirstResponder || field.becomeFirstResponder()
    }

    /// Down and gone: the keyboard with it.
    func close() {
        if let activeWatch { NotificationCenter.default.removeObserver(activeWatch) }
        activeWatch = nil
        field.delegate = nil
        field.resignFirstResponder()
        removeFromSuperview()
    }

    @objc private func tapped() { focus() }

    @objc private func changed() {
        // a word being made with the keyboard's marked text is sent once it is made
        guard field.markedTextRange == nil else { return }
        let text = field.text ?? ""
        let kept = NameFieldRules.cut(NameFieldRules.oneLine(text), max: max)
        if kept != text { field.text = kept }
        onText(kept)
    }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        /* A word still being made with the keyboard's marked text (Japanese, Chinese, Korean) is made now and sent: `changed`
         * waits for it, so RETURN before it was made sent a name missing its last characters (external audit 2026-11-23). */
        if field.markedTextRange != nil {
            field.unmarkText()
            changed()
        }
        onDone()
        return false
    }

    /// The edit menu without Look Up, Translate and Share, as `NameTextField.canPerformAction` (iOS 16 and later build the menu
    /// from these suggestions).
    @available(iOS 16.0, *)
    func textField(_ textField: UITextField, editMenuForCharactersIn range: NSRange, suggestedActions: [UIMenuElement]) -> UIMenu? {
        UIMenu(children: NameTextField.withoutSending(suggestedActions))
    }

    static func uiColor(_ c: NameFieldRules.RGBA?) -> UIColor? {
        guard let c else { return nil }
        return UIColor(red: c.r, green: c.g, blue: c.b, alpha: c.a)
    }

    static func uiWeight(_ w: Int) -> UIFont.Weight {
        switch w {
        case ..<200: return .ultraLight
        case ..<300: return .thin
        case ..<400: return .light
        case ..<500: return .regular
        case ..<600: return .medium
        case ..<700: return .semibold
        case ..<800: return .bold
        case ..<900: return .heavy
        default: return .black
        }
    }
}

/// The field itself: a paste goes through the same check as PASTE's clipboard read (SeedPasteboard.forPage), so recovery words on
/// the pasteboard never reach the page through it.
///
/// And nothing reaches the field or leaves it by another way (external audit 2026-11-23): no drop (it would pass by that check),
/// no drag, no inline prediction or Writing Tools (text offered by the system, not typed), and no Look Up, Translate or Share
/// in its edit menu (what is in the field handed to another part of iOS).
final class NameTextField: UITextField, UITextDropDelegate {
    /// The edit menu's commands that hand the text elsewhere: Look Up, Translate, Share, by their selectors' names (asked
    /// about by name only; nothing private is called).
    static let refusedActions: Set<String> = ["_define:", "_lookup:", "_translate:", "_share:"]
    /// The same, as the menus iOS 16 and later group them in.
    static let refusedMenus: Set<UIMenu.Identifier> = [.lookup, .share, .learn]

    override init(frame: CGRect) {
        super.init(frame: frame)
        if #available(iOS 17.0, *) { inlinePredictionType = .no }
        if #available(iOS 18.0, *) { writingToolsBehavior = .none }
        textDropDelegate = self
        textDragInteraction?.isEnabled = false
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    func textDroppableView(_ textDroppableView: UIView & UITextDroppable, proposalForDrop drop: UITextDropRequest) -> UITextDropProposal {
        UITextDropProposal(operation: .forbidden)
    }

    override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
        if Self.refusedActions.contains(NSStringFromSelector(action)) { return false }
        return super.canPerformAction(action, withSender: sender)
    }

    /// `elements` less the refused menus, at any depth.
    static func withoutSending(_ elements: [UIMenuElement]) -> [UIMenuElement] {
        elements.compactMap { element in
            guard let menu = element as? UIMenu else {
                if let command = element as? UICommand, refusedActions.contains(NSStringFromSelector(command.action)) { return nil }
                return element
            }
            if refusedMenus.contains(menu.identifier) { return nil }
            return menu.replacingChildren(withoutSending(menu.children))
        }
    }

    /// Where a paste is read from: the system pasteboard. A test hands its own text here, so no "Allow Paste" prompt of iOS's
    /// comes up on the simulator with nobody to answer it (it held the whole suite).
    var pasted: () -> String? = { UIPasteboard.general.string }

    override func paste(_ sender: Any?) {
        guard let text = pasted() else { return }
        let given = SeedPasteboard.forPage(text, from: "name field")
        guard !given.isEmpty else { return }
        insertText(given)
    }
}

/// What the rest of the app knows of NAME CARD's field of the phone's own: whether it may be up, and taking it down as a native
/// screen comes up. Main queue only.
enum NameFieldGuard {
    /// Set by the bridge while a field is laid (FoxyBridge.layNameField), cleared as it goes.
    static var close: (() -> Void)?

    /// A native screen is about to be shown (a seed screen, an alert): the field and its keyboard go first, and the page is told.
    static func nativeScreenComing() {
        let shut = close
        shut?()
    }

    /// Whether a native screen is over the page now.
    static func nativeScreenUp(_ presenter: UIViewController?) -> Bool {
        !NameFieldRules.mayShow(screenPresented: presenter?.presentedViewController != nil,
                                seedScreenOpen: SeedScreens.isOpen, alertShowing: NativePrompts.shared.isShowing)
    }
}

private extension UIColor {
    var luminance: CGFloat {
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        guard getRed(&r, green: &g, blue: &b, alpha: &a) else { return 1 }
        return 0.299 * r + 0.587 * g + 0.114 * b
    }
}
