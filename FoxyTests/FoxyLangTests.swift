import XCTest
#if canImport(FoxyLang)
@testable import FoxyLang
@testable import FoxyWebStore
#else
@testable import Foxy
#endif

final class FoxyLangTests: XCTestCase {

    private static func foxySourceDir() -> URL {
        // #filePath -> .../FoxyTests/FoxyLangTests.swift (or tools/nativetests/Tests/FoxyTests/...)
        var dir = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
        for _ in 0..<6 {
            let candidate = dir.appendingPathComponent("Foxy/es.lproj/Localizable.strings")
            if FileManager.default.fileExists(atPath: candidate.path) {
                return dir.appendingPathComponent("Foxy")
            }
            dir = dir.deletingLastPathComponent()
        }
        return URL(fileURLWithPath: FileManager.default.currentDirectoryPath).appendingPathComponent("Foxy")
    }

    override func setUp() {
        super.setUp()
        FoxyLang.resourceRootForTesting = Self.foxySourceDir()
        FoxyLang.setOverride(nil)
        FoxyLang.osLanguagesForTesting = nil
        FoxyLang.osLanguageForTesting = "en-US"
    }

    override func tearDown() {
        FoxyLang.setOverride(nil)
        FoxyLang.osLanguageForTesting = nil
        FoxyLang.osLanguagesForTesting = nil
        FoxyLang.resourceRootForTesting = nil
        StoreLangLink.onChange = nil
        super.tearDown()
    }

    func testAutoResolvesAllLanguageVariantsAndRTL() throws {
        XCTAssertEqual(FoxyLang.resolveCode("es-MX"), "es")
        XCTAssertEqual(FoxyLang.resolveCode("es-ES"), "es")
        XCTAssertEqual(FoxyLang.resolveCode("pt-BR"), "pt-BR")
        XCTAssertEqual(FoxyLang.resolveCode("pt"), "pt-BR")
        XCTAssertEqual(FoxyLang.resolveCode("pt-PT"), "pt-PT")
        XCTAssertEqual(FoxyLang.resolveCode("pt-AO"), "pt-PT")
        XCTAssertEqual(FoxyLang.resolveCode("zh-CN"), "zh-Hans")
        XCTAssertEqual(FoxyLang.resolveCode("zh-Hans-SG"), "zh-Hans")
        XCTAssertEqual(FoxyLang.resolveCode("fil-PH"), "tl")
        XCTAssertEqual(FoxyLang.resolveCode("in-ID"), "id")
        XCTAssertEqual(FoxyLang.resolveCode("per-IR"), "fa")
        XCTAssertEqual(FoxyLang.resolveCode("en-US"), "en")

        // Unbundled RTL languages MUST NOT flip English UI to RTL
        let hasAr = FileManager.default.fileExists(atPath: Self.foxySourceDir().appendingPathComponent("ar.lproj/Localizable.strings").path)
        if !hasAr {
            FoxyLang.osLanguageForTesting = "ar-SA"
            XCTAssertEqual(FoxyLang.currentCode, "en", "Unbundled ar-SA must stay en")
            XCTAssertFalse(FoxyLang.isRTL, "Unbundled ar-SA must not flip English UI RTL")
            FoxyLang.setOverride("ar")
            XCTAssertEqual(FoxyLang.currentCode, "en", "Unbundled explicit ar override must stay en")
            XCTAssertFalse(FoxyLang.isRTL)
            FoxyLang.setOverride(nil)
        }

        // Preferred language list falls back to first bundled language (skipping unbundled / unknown tags)
        FoxyLang.osLanguageForTesting = nil
        FoxyLang.osLanguagesForTesting = ["ca-ES", "es-ES"]
        XCTAssertEqual(FoxyLang.currentCode, "es")
        let hasFr = FileManager.default.fileExists(atPath: Self.foxySourceDir().appendingPathComponent("fr.lproj/Localizable.strings").path)
        if !hasFr {
            FoxyLang.osLanguagesForTesting = ["fr-FR", "es-MX"]
            XCTAssertEqual(FoxyLang.currentCode, "es")
        }
        FoxyLang.osLanguagesForTesting = nil

        // When ar/fa/ur bundles ARE present, currentCode and isRTL activate cleanly
        let tmpRoot = FileManager.default.temporaryDirectory.appendingPathComponent("foxy-rtl-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: tmpRoot) }
        for code in ["ar", "fa", "ur"] {
            let dir = tmpRoot.appendingPathComponent("\(code).lproj")
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            try "\"Unlock Foxy\" = \"\(code)\";\n".write(to: dir.appendingPathComponent("Localizable.strings"), atomically: true, encoding: .utf8)
        }
        FoxyLang.resourceRootForTesting = tmpRoot
        for (tag, want) in [("ar-SA", "ar"), ("fa-IR", "fa"), ("ur-PK", "ur")] {
            FoxyLang.osLanguageForTesting = tag
            XCTAssertEqual(FoxyLang.currentCode, want)
            XCTAssertTrue(FoxyLang.isRTL)
        }

        // Restore real source dir
        FoxyLang.resourceRootForTesting = Self.foxySourceDir()
        FoxyLang.osLanguageForTesting = "es-MX"
        XCTAssertEqual(FoxyLang.currentCode, "es")
        XCTAssertFalse(FoxyLang.isRTL)
    }

    func testExplicitOverrideBeatsOS() {
        FoxyLang.osLanguageForTesting = "en-US"
        FoxyLang.setOverride("es")
        XCTAssertEqual(FoxyLang.mode, "es")
        XCTAssertEqual(FoxyLang.currentCode, "es")

        FoxyLang.osLanguageForTesting = "es-ES"
        FoxyLang.setOverride("en")
        XCTAssertEqual(FoxyLang.mode, "en")
        XCTAssertEqual(FoxyLang.currentCode, "en")

        FoxyLang.setOverride("auto")
        XCTAssertEqual(FoxyLang.mode, "auto")
        XCTAssertEqual(FoxyLang.currentCode, "es")
    }

    func testEnglishPassthroughLeavesStringsUnchanged() {
        FoxyLang.setOverride("en")
        XCTAssertEqual(FoxyLang.t("Unlock Foxy"), "Unlock Foxy")
        XCTAssertEqual(FoxyLang.t("Allow Foxy to contact mint.example.com?"), "Allow Foxy to contact mint.example.com?")
        XCTAssertEqual(FoxyLang.seedWordsAreEnglishNotice, "")
    }

    /// The page's joined card-sheet lines are keyed by their own English ("pat.g.Hold to pay {0}", tools/i18n/extract.js): read
    /// against it, the value goes in as it is, and isolated in a right-to-left language. English is untouched.
    func testGeneratedPatternsFromTheirOwnKey() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("foxylang-gen-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: root) }
        for (code, line) in [("es", "\"pat.g.Hold to pay {0}\" = \"Mantén para pagar {0}\";\n\"pat.g.Sent {0} to {1}\" = \"Enviado {0} a {1}\";\n\"DOLLARS\" = \"DÓLARES\";\n"),
                             ("ar", "\"pat.g.Hold to pay {0}\" = \"ادفع {0}\";\n")] {
            let dir = root.appendingPathComponent("\(code).lproj")
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            try line.write(to: dir.appendingPathComponent("Localizable.strings"), atomically: true, encoding: .utf8)
        }
        FoxyLang.resourceRootForTesting = root
        FoxyLang.setOverride("en")
        XCTAssertEqual(FoxyLang.t("Hold to pay $ 5.00"), "Hold to pay $ 5.00")
        FoxyLang.setOverride("es")
        XCTAssertEqual(FoxyLang.t("Hold to pay $ 5.00"), "Mantén para pagar $ 5.00")
        XCTAssertEqual(FoxyLang.t("Sent DOLLARS to Bob"), "Enviado DÓLARES a Bob")
        XCTAssertEqual(FoxyLang.t("Hold to pay "), "Hold to pay ", "a value is never empty")
        XCTAssertEqual(FoxyLang.t("Hold on"), "Hold on")
        FoxyLang.setOverride("ar")
        XCTAssertEqual(FoxyLang.t("Hold to pay $ 5.00"), "ادفع \u{2068}$ 5.00\u{2069}")
        XCTAssertEqual(FoxyLang.templatePieces("{0} at {1}."), ["", " at ", "."])
        XCTAssertNil(FoxyLang.capture("Sent  to Bob", ["Sent ", " to ", ""]))
    }

    func testSpanishExactAndUppercaseNativeLabels() {
        FoxyLang.setOverride("es")
        XCTAssertEqual(FoxyLang.t("Unlock Foxy"), "Desbloquear Foxy")
        XCTAssertEqual(FoxyLang.t("Leave POS mode"), "Salir del modo POS")
        XCTAssertEqual(FoxyLang.t("HOLD TO DELETE ALL DATA"), "MANT\u{00c9}N PARA BORRAR TODO")
        XCTAssertEqual(FoxyLang.t("CLOSE"), "CERRAR")
        XCTAssertEqual(FoxyLang.t("DONE"), "LISTO")
        XCTAssertEqual(FoxyLang.t("LEAVE IT THERE"), "DEJARLO AH\u{00cd}")
        XCTAssertEqual(FoxyLang.t("Scan an Ecash ID"), "Escanea un Ecash ID")
        XCTAssertEqual(FoxyLang.t("Save"), "Guardar")
        XCTAssertEqual(FoxyLang.t("Replace"), "Reemplazar")
        XCTAssertEqual(FoxyLang.t("Lift"), "Quitar l\u{00ed}mite")
        XCTAssertEqual(FoxyLang.t("Change"), "Cambiar")
        XCTAssertEqual(FoxyLang.t("Move"), "Mover")
        XCTAssertEqual(FoxyLang.t("Reset"), "Restablecer")
        XCTAssertEqual(FoxyLang.seedWordsAreEnglishNotice, "Las 12 palabras de recuperaci\u{00f3}n siempre est\u{00e1}n en ingl\u{00e9}s.")
    }

    func testSecurityWarningsNotStrippedOnNoPasscodeAndSaveSeed() {
        FoxyLang.setOverride("es")

        // Save-seed alert MUST preserve phishing warning sentence
        let saveBody = "An older Foxy on this iPhone kept this wallet's words in the app. Save them only if you made this wallet yourself. Whoever gave you a wallet's words can take everything it receives."
        let saveTx = FoxyLang.t(saveBody)
        XCTAssertTrue(saveTx.contains("Quien te haya dado"), "Save-seed phishing warning must be preserved: \(saveTx)")

        // No-passcode combined Replace / Save / Delete alerts MUST keep full base warning + translated suffix without leading space
        let replaceCombined = "Only replace it with words you wrote down yourself. Whoever gave you these words can take everything this wallet receives. This iPhone has no passcode, so nothing else will be asked before the seed is replaced."
        let replaceTx = FoxyLang.t(replaceCombined)
        XCTAssertFalse(replaceTx.hasPrefix(" "), "Must not have leading space")
        XCTAssertTrue(replaceTx.contains("Quien te dio estas palabras"), "Base warning must not be stripped: \(replaceTx)")
        XCTAssertTrue(replaceTx.contains("Este iPhone no tiene c\u{00f3}digo"), "No-passcode suffix must be translated: \(replaceTx)")

        let saveCombined = saveBody + " This iPhone has no passcode, so nothing else will be asked before the seed is saved."
        let saveCombinedTx = FoxyLang.t(saveCombined)
        XCTAssertTrue(saveCombinedTx.contains("Quien te haya dado"))
        XCTAssertTrue(saveCombinedTx.contains("antes de guardar la semilla"))

        let deleteCombined = "The twelve words are removed from this iPhone, with everything else Foxy holds. Only a written copy of them can bring the money back. This iPhone has no passcode, so nothing else will be asked before the seed is deleted."
        let deleteTx = FoxyLang.t(deleteCombined)
        XCTAssertTrue(deleteTx.contains("Solo una copia escrita"))
        XCTAssertTrue(deleteTx.contains("antes de eliminar la semilla"))
    }

    func testNUT13CardAlertsPreserveSubjectAndRate() {
        FoxyLang.setOverride("es")

        let pinMsg = "The card whose key begins 01234567. Its PIN becomes the 6-digit PIN just typed on this phone, and the PIN it has now stops working."
        let pinTx = FoxyLang.t(pinMsg)
        XCTAssertTrue(pinTx.contains("01234567"), "Card key prefix must be preserved: \(pinTx)")
        XCTAssertTrue(pinTx.contains("6 d\u{00ed}gitos"), "PIN digit count must be preserved: \(pinTx)")

        let rateMsg = "The next card held to this phone. It'll count one bitcoin as $100,000 when it checks a payment against its limits. Its limits won't change."
        let rateTx = FoxyLang.t(rateMsg)
        XCTAssertTrue(rateTx.contains("pr\u{00f3}xima tarjeta"), "Card subject must be preserved: \(rateTx)")
        XCTAssertTrue(rateTx.contains("$100,000"), "Bitcoin rate must be preserved: \(rateTx)")
        XCTAssertFalse(rateTx.contains("$The"), "Must never produce bogus $The")
        XCTAssertTrue(rateTx.contains("Sus l\u{00ed}mites no cambiar\u{00e1}n"))

        let liftMsg = "The card whose key begins deadbeef. Its limit is lifted for this withdrawal, so that it signs for the whole amount, then put back as it was."
        let liftTx = FoxyLang.t(liftMsg)
        XCTAssertTrue(liftTx.contains("deadbeef"))
        XCTAssertTrue(liftTx.contains("retiro"))

        let mintMsg = "The card whose key begins cafe1234. It will hold dollars at mint.test, and money it cannot spend goes back to this phone's own key."
        let mintTx = FoxyLang.t(mintMsg)
        XCTAssertTrue(mintTx.contains("cafe1234"))
        XCTAssertTrue(mintTx.contains("d\u{00f3}lares"))
        XCTAssertTrue(mintTx.contains("mint.test"))

        let resetMsg = "The card whose key begins aabbccdd. It goes back to how it came, with a new key, and this phone no longer owns it."
        let resetTx = FoxyLang.t(resetMsg)
        XCTAssertTrue(resetTx.contains("aabbccdd"))
        XCTAssertTrue(resetTx.contains("nueva llave"))

        // NUT-13 limit changes + limit removal (single & multiple figures) security alerts
        let limitChange = "The card whose key begins 11223344. Its daily limit changes to $100. The card pays that much without this phone."
        let limitChangeTx = FoxyLang.t(limitChange)
        XCTAssertTrue(limitChangeTx.contains("11223344"))
        XCTAssertTrue(limitChangeTx.contains("$100"))
        XCTAssertTrue(limitChangeTx.contains("l\u{00ed}mite diario"))
        XCTAssertTrue(limitChangeTx.contains("sin este tel\u{00e9}fono"))
        XCTAssertFalse(limitChangeTx.contains("changes to"))

        let limitOffOne = "The card whose key begins 55667788. Its daily limit is taken off: no limit, so the card pays any amount there without this phone."
        let limitOffOneTx = FoxyLang.t(limitOffOne)
        XCTAssertTrue(limitOffOneTx.contains("55667788"))
        XCTAssertTrue(limitOffOneTx.contains("sin l\u{00ed}mite"), "Single limit removal must translate: \(limitOffOneTx)")
        XCTAssertTrue(limitOffOneTx.contains("cualquier monto"))
        XCTAssertFalse(limitOffOneTx.contains("taken off"))

        let limitOffMany = "The next card held to this phone. Its daily limit and its limit on one payment are taken off: no limit, so the card pays any amount there without this phone."
        let limitOffManyTx = FoxyLang.t(limitOffMany)
        XCTAssertTrue(limitOffManyTx.contains("l\u{00ed}mite diario y su l\u{00ed}mite por pago"), "Multi limit removal must translate figures: \(limitOffManyTx)")
        XCTAssertTrue(limitOffManyTx.contains("cualquier monto"))
        XCTAssertFalse(limitOffManyTx.contains("taken off"))

        let limitOffThree = "The card whose key begins 99aabbcc. Its daily limit, its limit on one payment and its allowance without a PIN are taken off: no limit, so the card pays any amount there without this phone."
        let limitOffThreeTx = FoxyLang.t(limitOffThree)
        XCTAssertTrue(limitOffThreeTx.contains("l\u{00ed}mite sin PIN"), "3-figure limit removal must translate all 3 figures: \(limitOffThreeTx)")
        XCTAssertFalse(limitOffThreeTx.contains("taken off"))
    }

    func testDynamicPatternsAndStoreLaunchPreserveDetails() {
        FoxyLang.setOverride("es")
        XCTAssertEqual(FoxyLang.t("Allow Foxy to contact mint.test?"), "\u{00bf}Permitir que Foxy se conecte a mint.test?")
        XCTAssertEqual(FoxyLang.t("Word 5"), "Palabra 5")
        XCTAssertEqual(FoxyLang.t("That is not word 3. Start again."), "Esa no es la palabra 3. Empieza de nuevo.")
        XCTAssertEqual(FoxyLang.t("Word 12 is not one of the 2048 seed words."), "La palabra 12 no pertenece a las 2048 palabras semilla.")
        XCTAssertEqual(FoxyLang.t("SCANNING 64%\nKeep the camera on the code"), "ESCANEANDO 64%\nMant\u{00e9}n la c\u{00e1}mara sobre el c\u{00f3}digo")

        // Single-pass placeholder substitution: "{1}" in arg 0 must NOT be replaced by arg 1
        let injectedHost = "Foxy opens without it and asks {1}.test again, at most once a day. You can go back for it in Build 27 until May 1."
        let injectedTx = FoxyLang.t(injectedHost)
        XCTAssertTrue(injectedTx.contains("{1}.test"), "Single-pass format must not re-expand {1} in host: \(injectedTx)")

        // Singular & plural StoreLaunch leave-behind alerts must NEVER leak English "it" or "them"
        let opensOne = "Foxy opens without it. You can go back for it in Build 27 until May 1. After that, you can't."
        let opensOneTx = FoxyLang.t(opensOne)
        XCTAssertTrue(opensOneTx.contains("Build 27") && opensOneTx.contains("May 1"), "Must preserve build/date: \(opensOneTx)")
        XCTAssertFalse(opensOneTx.contains(" it") || opensOneTx.contains(" them"), "Must not leak English pronouns: \(opensOneTx)")

        let opensMany = "Foxy opens without them. You can go back for them in Build 27 until May 1. After that, you can't."
        let opensManyTx = FoxyLang.t(opensMany)
        XCTAssertTrue(opensManyTx.contains("Build 27") && opensManyTx.contains("May 1"), "Must preserve build/date: \(opensManyTx)")
        XCTAssertFalse(opensManyTx.contains(" it") || opensManyTx.contains(" them"), "Must not leak English pronouns: \(opensManyTx)")

        let opensAsksOne = "Foxy opens without it and asks mint.test again, at most once a day. You can go back for it in Build 27 until May 1."
        let opensAsksOneTx = FoxyLang.t(opensAsksOne)
        XCTAssertTrue(opensAsksOneTx.contains("mint.test") && opensAsksOneTx.contains("Build 27") && opensAsksOneTx.contains("May 1"))
        XCTAssertFalse(opensAsksOneTx.contains(" it") || opensAsksOneTx.contains(" them"), "Must not leak English pronouns: \(opensAsksOneTx)")

        let opensAsksMany = "Foxy opens without them and asks mint.test again, at most once a day. You can go back for them in Build 27 until May 1."
        let opensAsksManyTx = FoxyLang.t(opensAsksMany)
        XCTAssertTrue(opensAsksManyTx.contains("mint.test") && opensAsksManyTx.contains("Build 27") && opensAsksManyTx.contains("May 1"))
        XCTAssertFalse(opensAsksManyTx.contains(" it") || opensAsksManyTx.contains(" them"), "Must not leak English pronouns: \(opensAsksManyTx)")

        // StoreLaunch.stopWords("leftoversUnchecked") including comeBack
        let uncheckedStop = "FOXY COULDN'T CHECK WITH YOUR MINT\n\nThe previous version of Foxy left a few things on this phone, like a token you sent or an old invoice. Foxy couldn't reach your mint to check them. Nothing was changed or sent.\n\nOpen Foxy again when you're online.\n\nIf it stops again, you can reach them in the previous version:\n\n1. Open the TestFlight app.\n2. Tap Foxy.\n3. Tap Previous Builds.\n4. Install Build 26.\n\nTo come back, install the newest Foxy in TestFlight."
        let uncheckedTx = FoxyLang.t(uncheckedStop)
        XCTAssertFalse(uncheckedTx.contains("To come back"), "comeBack must translate: \(uncheckedTx)")
        XCTAssertFalse(uncheckedTx.contains("left a few things"), "leftoversUnchecked body must translate: \(uncheckedTx)")
        XCTAssertTrue(uncheckedTx.contains("Build 26") && uncheckedTx.contains("Para volver"))

        let stopMsg = "Foxy could not open its stored wallet.\n\nNothing was changed or removed. Close Foxy and open it again."
        let stopTx = FoxyLang.t(stopMsg)
        XCTAssertTrue(stopTx.contains("Foxy no pudo abrir la billetera guardada."))
        XCTAssertTrue(stopTx.contains("Cierra Foxy y \u{00e1}brelo de nuevo."))
    }

    func testStoreLangLinkSyncUpdatesFoxyLang() {
        StoreLangLink.onChange = { FoxyLang.setOverride($0) }
        StoreLangLink.onChange?("es")
        XCTAssertEqual(FoxyLang.currentCode, "es")
        StoreLangLink.onChange?(nil)
        XCTAssertEqual(FoxyLang.mode, "auto")
        XCTAssertEqual(FoxyLang.currentCode, "en")
    }

    func testEveryBundledLprojLoadsAndTranslates() throws {
        let root = Self.foxySourceDir()
        let items = try FileManager.default.contentsOfDirectory(atPath: root.path)
        let lprojs = items.filter { $0.hasSuffix(".lproj") }.sorted()
        XCTAssertEqual(lprojs.count, 35, "Expected all 35 .lproj bundles in Foxy/")
        XCTAssertTrue(lprojs.contains("en.lproj"))

        let nonEnglishCodes = FoxyLang.supportedCodes.filter { $0 != "en" }
        XCTAssertEqual(nonEnglishCodes.count, 34, "Expected 34 non-English supported codes")
        let expectedRTL: Set<String> = ["ar", "fa", "ur"]

        for code in nonEnglishCodes {
            XCTAssertTrue(lprojs.contains("\(code).lproj"), "Missing \(code).lproj bundle")
            XCTAssertTrue(FoxyLang.isAvailable(code), "Expected \(code) to be available")
            FoxyLang.setOverride(code)
            XCTAssertEqual(FoxyLang.currentCode, code)
            XCTAssertEqual(FoxyLang.isRTL, expectedRTL.contains(code), "RTL mismatch for \(code)")
            XCTAssertFalse(FoxyLang.seedWordsAreEnglishNotice.isEmpty, "Missing seedWordsAreEnglishNotice for \(code)")

            for key in ["OK", "Cancel", "Scan an ecash token", "pat.allow_host", "pat.card_limit_off_one"] {
                let localized = FoxyLang.t(key)
                XCTAssertFalse(localized.isEmpty, "Empty localization for \(key) in \(code)")
                if key.hasPrefix("pat.") {
                    XCTAssertNotEqual(localized, key, "Missing pattern \(key) in \(code)")
                    XCTAssertTrue(localized.contains("{0}"), "Pattern \(key) missing {0} placeholder in \(code): \(localized)")
                }
            }

            let translated = FoxyLang.t("Unlock Foxy")
            XCTAssertNotEqual(translated, "Unlock Foxy", "Unlock Foxy untranslated for \(code)")
            let dyn = FoxyLang.t("Allow Foxy to contact mint.test?")
            XCTAssertTrue(dyn.contains("mint.test"), "Host dropped in \(code): \(dyn)")
            let cardOff = FoxyLang.t("The card whose key begins 55667788. Its daily limit is taken off: no limit, so the card pays any amount there without this phone.")
            XCTAssertTrue(cardOff.contains("55667788"), "Card key prefix dropped in \(code): \(cardOff)")
            XCTAssertFalse(cardOff.contains("taken off"), "pat.card_limit_off_one untranslated in \(code): \(cardOff)")
        }

        for folder in lprojs {
            let code = String(folder.dropLast(".lproj".count))
            XCTAssertTrue(FoxyLang.supportedCodes.contains(code), "Unexpected .lproj code \(code)")
        }
    }
}
