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

    let field = UITextField()
    private let cover = UIView()
    private let max: Int
    private let onText: (String) -> Void
    private let onDone: () -> Void
    private var activeWatch: NSObjectProtocol?

    init(max: Int, onText: @escaping (String) -> Void, onDone: @escaping () -> Void) {
        self.max = max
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
            guard let self, self.window != nil, !self.field.isFirstResponder else { return }
            self.field.becomeFirstResponder()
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
        field.isFirstResponder || field.becomeFirstResponder()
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
        onDone()
        return false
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

private extension UIColor {
    var luminance: CGFloat {
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        guard getRed(&r, green: &g, blue: &b, alpha: &a) else { return 1 }
        return 0.299 * r + 0.587 * g + 0.114 * b
    }
}
