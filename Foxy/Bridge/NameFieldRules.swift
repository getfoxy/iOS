import Foundation
import CoreGraphics

/// NAME CARD's field, the phone's own laid over the page's (NameFieldHost.swift): where it may go, how it is drawn and what it
/// takes, apart from UIKit so the rules can be tested on a Mac (tools/nativetests, module FoxyNameField; in the app it is part of
/// Foxy).
///
/// Why it exists (the keeper, 2026-11-23): a web view raises its keyboard only for a field focused inside a person's touch, and
/// NAME CARD comes up after the touch has ended, so the page's field took the focus and no keyboard came. A UITextField's
/// `becomeFirstResponder()` raises it with no touch, with public API only.
///
/// Where: the page says, as it does for the paste control (PasteAffordance), and the phone checks what is drawn there, in a world
/// of its own (WKContentWorld.defaultClient) the page's scripts cannot change: the element at the middle of the field asked for
/// must be the page's name field (`data-foxy-name="1"`, a text input, shown), inside its box (`data-foxy-name-box="1"`), each
/// where the page said within two points. How it is drawn is read there too, from the page's own styles, so the field the phone
/// lays is the page's: its font, size, weight, letter spacing, colour, caret, placeholder and the box's background.
enum NameFieldRules {
    static let mark = "data-foxy-name"
    static let boxMark = "data-foxy-name-box"
    static let registered = "1"
    /// How far, in points, a box may be from the rectangle asked for: the page rounds what it measures.
    static let slack: CGFloat = 2
    /// The most characters the field ever takes: a card's name (the page's FC_NAME_MAX, 26j-card-wheel.js). The page's number is
    /// never taken above it, so a page that had been got at cannot make the field long enough for twelve recovery words.
    static let longest = 24
    /// What is read from the page's styles, held to what a name field draws with.
    static let kernRange: ClosedRange<CGFloat> = -2...4
    static let paddingMost: CGFloat = 40

    /// Whether the field may be laid or hold the keyboard now: never while any native screen is over the page (a seed screen, an
    /// alert, the share or export sheet, the scanner), where it would take the keyboard from that screen's own field (the recovery
    /// words) and hand what is typed to the page. Any doubt is a no.
    static func mayShow(screenPresented: Bool, seedScreenOpen: Bool, alertShowing: Bool) -> Bool {
        !screenPresented && !seedScreenOpen && !alertShowing
    }

    /// Which lay of the field the bridge is on. Raised by every stop and close; an answer from the page's check that comes back
    /// after one is not laid (it would put a field and its keyboard over whatever came next).
    struct Turn: Equatable {
        private(set) var n = 0
        mutating func next() { n &+= 1 }
    }

    /// What the page's field looks like, read from the page.
    struct Look: Equatable {
        var text: String
        var placeholder: String
        var label: String
        var fontSize: CGFloat
        /// CSS weight, 100 to 900.
        var weight: Int
        /// Points between characters (CSS letter-spacing, `normal` is 0).
        var kern: CGFloat
        var color: RGBA?
        var caret: RGBA?
        var placeholderColor: RGBA?
        /// The box's background, the first one behind the field that is not see-through.
        var background: RGBA?
        var paddingLeft: CGFloat
        var paddingRight: CGFloat
        var centred: Bool
        /// `words`, `sentences`, `characters` or `none`, as the page's `autocapitalize`.
        var capitals: String
    }

    struct RGBA: Equatable {
        var r: Double, g: Double, b: Double, a: Double
    }

    /// How many characters the field takes: the page's number, held to 1...24 (24 where it said nothing usable).
    static func limit(_ asked: Any?) -> Int {
        guard let n = (asked as? NSNumber)?.intValue, n > 0 else { return longest }
        return min(n, longest)
    }

    /// The text cut to `max` characters, counted as the page counts them (`Array.from`, one per code point), so the two never
    /// disagree about what fits.
    static func cut(_ text: String, max: Int) -> String {
        let scalars = text.unicodeScalars
        guard scalars.count > max else { return text }
        var out = String.UnicodeScalarView()
        out.append(contentsOf: scalars.prefix(max))
        return String(out)
    }

    /// One line: a line break typed or pasted is no part of a name.
    static func oneLine(_ text: String) -> String {
        String(text.unicodeScalars.filter { !CharacterSet.newlines.contains($0) }.map(Character.init))
    }

    /// The rectangles the page asked for, before the page is asked anything: the field inside its box, the box inside the web
    /// view and no bigger than a field's box is (the field's own screen: one row, not a screen's worth).
    static func sane(field: CGRect, box: CGRect, bounds: CGRect) -> Bool {
        guard [field.minX, field.minY, field.width, field.height, box.minX, box.minY, box.width, box.height]
            .allSatisfy({ $0.isFinite }) else { return false }
        return field.width >= 30 && field.height >= 10
            && box.height <= 160 && box.width <= bounds.width
            && bounds.contains(box)
            && box.insetBy(dx: -slack, dy: -slack).contains(field)
    }

    /// What the check runs in the page, for the rectangles asked for.
    ///
    /// Shown is read as the paste control's is (PasteAffordance.script, B3-H12): the opacity of the field and of every element
    /// above it to the root, multiplied (a filter's opacity() too), is 0.5 or more, it is `visible`, nothing on the way clips or
    /// masks it, and the field is what is on top at its middle and at four corners set in by a quarter of its shorter side, asked
    /// with every element taking touches for the moment (inline and important, each style attribute put back exactly). Its
    /// own opacity was all that was read, so a field inside a wrapper at opacity 0 passed. Anything the check cannot read is a no.
    static func script(field: CGRect, box: CGRect) -> String {
        let x = Double(field.midX), y = Double(field.midY)
        return """
        (function () {
          var at = document.elementFromPoint(\(x), \(y));
          var el = at && at.closest('[\(mark)="\(registered)"]');
          if (!el || String(el.tagName).toUpperCase() !== 'INPUT') return { found: false };
          var box = el.closest('[\(boxMark)="\(registered)"]');
          if (!box) return { found: false };
          var r = el.getBoundingClientRect(), b = box.getBoundingClientRect();
          var s = window.getComputedStyle(el);
          var p = ''; try { p = window.getComputedStyle(el, '::placeholder').color; } catch (e) {}
          function seen(e) {
            var o = 1;
            for (var n = e; n; n = n.parentElement) {
              var t = window.getComputedStyle(n);
              if (!t || t.display === 'none') return false;
              var a = Number(t.opacity);
              if (!isFinite(a)) return false;
              o *= a;
              var re = /opacity\\(\\s*([\\d.]+)(%?)\\s*\\)/g, fl = String(t.filter || ''), m;
              while ((m = re.exec(fl))) o *= m[2] ? parseFloat(m[1]) / 100 : parseFloat(m[1]);
              if (t.clipPath && t.clipPath !== 'none') return false;
              var k = t.webkitMaskImage || t.maskImage;
              if (k && k !== 'none') return false;
            }
            return o >= 0.5 && window.getComputedStyle(e).visibility === 'visible';
          }
          function whole(e) {
            var q = e.getBoundingClientRect(), d = Math.max(2, Math.min(q.width, q.height) * 0.25);
            var pts = [[q.left + d, q.top + d], [q.left + q.width - d, q.top + d], [q.left + d, q.top + q.height - d],
                       [q.left + q.width - d, q.top + q.height - d], [q.left + q.width / 2, q.top + q.height / 2]];
            for (var i = 0; i < pts.length; i++) {
              var h = document.elementFromPoint(pts[i][0], pts[i][1]);
              if (!h || (h !== e && (!h.closest || h.closest('[\(mark)="\(registered)"]') !== e))) return false;
            }
            return true;
          }
          function touchable() {
            var kept = [];
            function undo() {
              for (var j = kept.length - 1; j >= 0; j--) {
                if (kept[j][1] === null) kept[j][0].removeAttribute('style');
                else kept[j][0].setAttribute('style', kept[j][1]);
              }
            }
            try {
              var all = document.querySelectorAll('*');
              for (var i = 0; i < all.length; i++) {
                var n = all[i];
                if (!n.style || !n.style.setProperty) continue;
                kept.push([n, n.getAttribute('style')]);
                n.style.setProperty('pointer-events', 'auto', 'important');
              }
            } catch (e) { undo(); throw e; }
            return undo;
          }
          var visible = false, undo = null;
          try { undo = touchable(); visible = seen(el) && whole(el); } catch (e) { visible = false; }
          finally { try { if (undo) undo(); } catch (e) {} }
          var bg = '', n = el;
          while (n && n.nodeType === 1) {
            var c = window.getComputedStyle(n).backgroundColor;
            if (c && c !== 'transparent' && !/rgba\\([^)]*,\\s*0\\)$/.test(c)) { bg = c; break; }
            n = n.parentElement;
          }
          return { found: true,
                   x: r.left, y: r.top, w: r.width, h: r.height, bx: b.left, by: b.top, bw: b.width, bh: b.height,
                   type: String(el.type || ''),
                   shown: visible && s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) >= 0.5,
                   text: String(el.value || ''), placeholder: String(el.getAttribute('placeholder') || ''),
                   label: String(el.getAttribute('aria-label') || ''),
                   fontSize: s.fontSize, fontWeight: s.fontWeight, letterSpacing: s.letterSpacing,
                   color: s.color, caret: s.caretColor, placeholderColor: p, background: bg,
                   paddingLeft: s.paddingLeft, paddingRight: s.paddingRight, textAlign: s.textAlign,
                   capitals: String(el.getAttribute('autocapitalize') || '') };
        })()
        """
    }

    /// The page's field, drawn where it was asked for: its look, or nil for anything else.
    static func look(_ answer: Any?, field: CGRect, box: CGRect) -> Look? {
        guard let a = answer as? [String: Any], a["found"] as? Bool == true, a["shown"] as? Bool == true,
              (a["type"] as? String ?? "") == "text" else { return nil }
        func num(_ k: String) -> CGFloat? { (a[k] as? NSNumber).map { CGFloat($0.doubleValue) } }
        guard let x = num("x"), let y = num("y"), let w = num("w"), let h = num("h"),
              let bx = num("bx"), let by = num("by"), let bw = num("bw"), let bh = num("bh") else { return nil }
        func near(_ seen: CGRect, _ asked: CGRect) -> Bool {
            abs(seen.minX - asked.minX) <= slack && abs(seen.minY - asked.minY) <= slack
                && abs(seen.width - asked.width) <= slack && abs(seen.height - asked.height) <= slack
        }
        guard near(CGRect(x: x, y: y, width: w, height: h), field),
              near(CGRect(x: bx, y: by, width: bw, height: bh), box) else { return nil }
        let str = { (k: String) in a[k] as? String ?? "" }
        let size = px(str("fontSize")) ?? 17
        return Look(
            text: oneLine(str("text")),
            placeholder: oneLine(str("placeholder")),
            label: oneLine(str("label")),
            fontSize: min(max(size, 8), 64),
            weight: weight(str("fontWeight")),
            kern: min(max(px(str("letterSpacing")) ?? 0, kernRange.lowerBound), kernRange.upperBound),
            color: color(str("color")),
            caret: color(str("caret")),
            placeholderColor: color(str("placeholderColor")),
            background: color(str("background")),
            paddingLeft: min(max(0, px(str("paddingLeft")) ?? 0), paddingMost),
            paddingRight: min(max(0, px(str("paddingRight")) ?? 0), paddingMost),
            centred: str("textAlign") == "center",
            capitals: str("capitals").lowercased())
    }

    /// A CSS length in px ("18px", "-0.18px"), or nil ("normal", anything else).
    static func px(_ css: String) -> CGFloat? {
        let t = css.trimmingCharacters(in: .whitespaces)
        guard t.hasSuffix("px"), let v = Double(t.dropLast(2)), v.isFinite else { return nil }
        return CGFloat(v)
    }

    /// A CSS weight as a number from 100 to 900 ("bold" 700, "normal" 400).
    static func weight(_ css: String) -> Int {
        switch css.trimmingCharacters(in: .whitespaces).lowercased() {
        case "bold", "bolder": return 700
        case "normal", "": return 400
        case "lighter": return 300
        default:
            guard let v = Double(css), v.isFinite else { return 400 }
            return min(900, max(100, Int((v / 100).rounded()) * 100))
        }
    }

    /// A computed colour, `rgb(r, g, b)` or `rgba(r, g, b, a)` as WebKit gives it, as 0...1 values; nil for anything else.
    static func color(_ css: String) -> RGBA? {
        let t = css.trimmingCharacters(in: .whitespaces).lowercased()
        let inner: Substring
        if t.hasPrefix("rgba("), t.hasSuffix(")") { inner = t.dropFirst(5).dropLast() }
        else if t.hasPrefix("rgb("), t.hasSuffix(")") { inner = t.dropFirst(4).dropLast() }
        else { return nil }
        // "r, g, b, a" or the newer "r g b / a"
        let parts = inner.replacingOccurrences(of: "/", with: " ").replacingOccurrences(of: ",", with: " ")
            .split(separator: " ").map(String.init)
        guard parts.count == 3 || parts.count == 4 else { return nil }
        let vals = parts.compactMap { p -> Double? in
            if p.hasSuffix("%") { return Double(p.dropLast()).map { $0 / 100 * 255 } }
            return Double(p)
        }
        guard vals.count == parts.count, vals.allSatisfy({ $0.isFinite }) else { return nil }
        let clamp = { (v: Double) in min(1, max(0, v)) }
        var alpha = parts.count == 4 ? vals[3] : 1
        if parts.count == 4, parts[3].hasSuffix("%") { alpha = vals[3] / 255 }
        return RGBA(r: clamp(vals[0] / 255), g: clamp(vals[1] / 255), b: clamp(vals[2] / 255), a: clamp(alpha))
    }

    /// Where the phone's field goes inside its host, which is laid over the box: the page's field, less its padding.
    static func textFrame(field: CGRect, box: CGRect, look: Look) -> CGRect {
        let inBox = field.offsetBy(dx: -box.minX, dy: -box.minY)
        return CGRect(x: inBox.minX + look.paddingLeft, y: inBox.minY,
                      width: max(1, inBox.width - look.paddingLeft - look.paddingRight), height: inBox.height)
    }

    /// The host's place once the page has scrolled by `moved` since it was laid (the page keeps itself still, but iOS may move it).
    static func followed(_ box: CGRect, scrolledBy moved: CGPoint) -> CGRect {
        box.offsetBy(dx: -moved.x, dy: -moved.y)
    }
}

/// A request refused because Foxy was not in front (Control Center, Face ID, an iOS sheet), asked for again once it is: NAME
/// CARD's field and the paste control are laid only with Foxy active, and without this a refusal in that moment left the screen
/// without them for the rest of the visit (REVIEW-b4-paste F1, F3). `hold` after such a refusal; the first `name` posted after
/// it runs `ask` once; `drop` when the page no longer wants it (a stop, the page gone). Main queue only. Foundation only, so it
/// is tested on a Mac (tools/nativetests), with a name of the test's own for UIApplication.didBecomeActiveNotification.
final class FrontAgain {
    private let center: NotificationCenter
    private let name: Notification.Name
    private let ask: () -> Void
    private var watch: NSObjectProtocol?
    /// Whether a refusal is waiting for Foxy to be in front again.
    private(set) var held = false

    init(center: NotificationCenter = .default, name: Notification.Name, ask: @escaping () -> Void) {
        self.center = center
        self.name = name
        self.ask = ask
    }

    deinit {
        if let watch { center.removeObserver(watch) }
    }

    func hold() {
        held = true
        guard watch == nil else { return }
        // queue nil: run as posted, on the main queue, where iOS posts it
        watch = center.addObserver(forName: name, object: nil, queue: nil) { [weak self] _ in self?.fire() }
    }

    func drop() {
        held = false
        if let watch { center.removeObserver(watch) }
        watch = nil
    }

    private func fire() {
        let was = held
        drop()
        if was { ask() }
    }
}
