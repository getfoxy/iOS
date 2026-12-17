// swift-tools-version:5.9
//
// Foxy's native seed code, tested on a Mac without the iOS Simulator:
//
//     swift test --package-path tools/nativetests
//
// The module is named Foxy and compiles Foxy/Keychain as it is, every Swift file
// the app compiles there (Sources/Foxy is a link to that folder), so the tests
// in FoxyTests that need nothing of the app's UI build here unchanged with
// `@testable import Foxy` (Tests/FoxyTests is a link to that folder). They
// cover NUT-13 against the spec's vectors and tests/fixtures/nut13-cross.json,
// the P2PK lock keys against BIP-32's own vector and a second implementation,
// BIP-39, the counter store and its rules (derivation-index keys, capped moves,
// one import, the lock-key index in its own file), the seedMigrate window,
// SeedVault's rules, and every seed and counter action run with a stub vault,
// whose replies must hold no words, and the rules the phone mock answers by
// (tests/fixtures/native-rules.json) against the Swift that holds them.
//
// Foxy/Debug/NetDiary.swift and LogRedaction.swift, the connection diary's lines, the
// test mint's request mark and what the field log takes out of every line, are a module
// too, FoxyNetDiary: they need nothing of the app. NetDiaryTests imports it as
// FoxyNetDiary here and as Foxy in the app.
//
// Foxy/Flashcard/CardAddress.swift, CardTapDelivery.swift and CardTag.swift, the card's address,
// the one message that goes to the page about it and the rotating tag's route, are a module
// too, FoxyCardTap, for the same reason: they need nothing of the app. CardAddressTests,
// CardTapDeliveryTests and CardTagTests import it as FoxyCardTap here and as Foxy in the app.
// So is CardTimes.swift, a test build's time for each command of a tap (CardTimesTests), SheetClock.swift, its line for each sheet
// (SheetClockTests), and CardGate.swift, what the
// phone carries to a card (CardGateVersionTests: the software it chooses, 2.3 and 3.0; CardGateTests needs the app).
//
// Foxy/Tor/TorReturn.swift, the rules a Tor set-up runs by on the way back from the
// background, is a module too, FoxyTorReturn: it needs no Tor. TorReturnTests imports it
// as FoxyTorReturn here and as Foxy in the app. So is Foxy/Tor/OnionLedger.swift, the onion
// addresses made and not ended (B4ConnTorTests).
//
// Foxy/Bridge/TextExport.swift, the file a text the page hands over is kept in outside Foxy
// (the unclaimed tokens a full store lists, never the pasteboard), is a module too,
// FoxyTextExport: it needs only Foundation. TextExportTests imports it as FoxyTextExport
// here and as Foxy in the app.
//
// Foxy/WebStore/WebStore.swift and WebSchemeHandler.swift, the page's fixed address, the
// handler that serves the staged page there and the check that carries a stored wallet
// to it, with the native store beside them (NativeStore, StoreGate, StoreStages and the
// launch, StoreLaunch, which a real WKWebView drives here as in the app), are a module too, FoxyWebStore: they need WebKit and SQLite, which the Mac
// has, and nothing of the app. WebStoreTests imports it as FoxyWebStore here and as
// Foxy in the app, and runs a real WKWebView on the Mac (no network: nothing it loads
// leaves the handler).
//
// Foxy/Debug/Diagnostics.swift, the beta reports' fixed lists, queue and sending rules, is a
// module too, FoxyDiagnostics: it needs Foundation and CryptoKit only. DiagnosticsTests imports
// it as FoxyDiagnostics here and as Foxy in the app.
// Foxy/Debug/ProblemReports.swift, REPORT A PROBLEM's phone check (Build 33), is in the same module, beside the beta
// reports whose collector address it shares. ProblemReportsTests imports it as FoxyDiagnostics here and as Foxy in the app.
// (Build 34) Foxy/Debug/HelpTeam.swift, the team's signed messages and the sealed answers to its requests, and FoxySeal.swift,
// the copy of FoxyOps seal/swift it seals with, are in it too (Foundation and CryptoKit only): HelpTeamTests.
//
// Foxy/Bridge/DeliveryRules.swift, what the three payment deliveries let the page send (a website asked about first, an onion
// payment held to a payment's shape, a Nostr send to its size), is a module too, FoxyDeliveryRules: it needs Foundation only.
// DeliveryRulesTests imports it as FoxyDeliveryRules here and as Foxy in the app.
//
// Foxy/Nostr/Bech32.swift and Foxy/Bridge/PriceRules.swift, small readers of what comes from outside (an nprofile's bech32, a
// price source's figure, the chart's candles), are a module too, FoxyParsers: they need Foundation only. ParsersTests imports
// it as FoxyParsers here and as Foxy in the app. Foxy/Scanner/AnimatedQR.swift (the animated QR reader, Foundation and CryptoKit
// only) is in it too, read by AnimatedQRTests.
//
// Foxy/Bluetooth/TapCrypto.swift, TapProtocol.swift and TapSession.swift, the tap's messages, keys and rules with no radio in them,
// are a module too, FoxyTap: they need Foundation and CryptoKit only. TapCryptoTests and TapSessionTests import it
// as FoxyTap here and as Foxy in the app.
//
// Foxy/Network/JobPool.swift, the rules a job's connection to a host is kept by for its next request (Route.start's `pool`:
// one circuit and one host to a session, three seconds idle at most, let go when Tor's listener moves, on a failure and when
// Foxy is put away), is a module too, FoxyJobPool: it needs Foundation only. JobPoolTests imports it as FoxyJobPool here and
// as Foxy in the app.
//
// Foxy/Bridge/NameFieldRules.swift, where NAME CARD's field of the phone's own may go over the page's, how it is drawn from the
// page's styles and what it takes, is a module too, FoxyNameField: it needs Foundation and CoreGraphics only. NameFieldRulesTests
// imports it as FoxyNameField here and as Foxy in the app (NameFieldHostTests, the view itself, runs in the app's tests only).
//
// Foxy/Nostr (the inbox and the delivery, FoxyNostr), Foxy/Network's onion inbox, onion post and loopback request
// (FoxyOnion) and Foxy/Bluetooth's tap link (FoxyTap) are modules too: they need nothing of the app but its Route,
// MintCircuit and LogRedaction, which each module's PackageStubs.swift stands in for here (no socket opens), and
// Foxy/Keychain's NUT13.wipe, copied there. LowsaNostrTests, LowsaOnionTests and LowsaTapTests import them here and
// Foxy in the app; LowsaSourceTests reads the files that need the app (OrbotLink, TorService, the bridge).
// FoxyNostr links Foxy/Nostr/Bech32.swift too (the inbox and the delivery read an nprofile with it), as FoxyParsers does.
// It links Foxy/Network/MintPush.swift and MintPushes.swift too, as FoxyParsers links the first: the mint quote sockets are
// relay sockets (NostrRelaySocket, URLSessionRelaySocket), and MintPushesTests hands them stand-ins.
//
// libsecp256k1 is Vendor/secp256k1 (Sources/CSecp256k1's src and include are
// links to it), compiled with the defines and optimisation project.yml gives it.
// tools/check-all.sh runs this, and GitHub's checks run it on macOS.
import PackageDescription

let package = Package(
    name: "FoxyNativeTests",
    platforms: [.macOS(.v13)],
    targets: [
        .target(
            name: "CSecp256k1",
            path: "Sources/CSecp256k1",
            sources: ["src/secp256k1.c", "src/precomputed_ecmult.c", "src/precomputed_ecmult_gen.c"],
            publicHeadersPath: "include",
            cSettings: [
                // as project.yml: the source's own fallback table sizes, written out, and -O2
                .define("ECMULT_WINDOW_SIZE", to: "15"),
                .define("COMB_BLOCKS", to: "11"),
                .define("COMB_TEETH", to: "6"),
                // the modules Foxy/Nostr needs, as project.yml turns them on
                .define("ENABLE_MODULE_ECDH", to: "1"),
                .define("ENABLE_MODULE_EXTRAKEYS", to: "1"),
                .define("ENABLE_MODULE_SCHNORRSIG", to: "1"),
                .unsafeFlags(["-O2"]),
            ]
        ),
        .target(
            name: "Foxy",
            dependencies: ["CSecp256k1"],
            path: "Sources/Foxy",
            exclude: ["bip39-english.txt"]
        ),
        .target(
            name: "FoxyCardTap",
            path: "Sources/FoxyCardTap"
        ),
        .target(
            name: "FoxyNetDiary",
            path: "Sources/FoxyNetDiary"
        ),
        .target(
            name: "FoxyTorReturn",
            path: "Sources/FoxyTorReturn"
        ),
        .target(
            name: "FoxyWebStore",
            path: "Sources/FoxyWebStore"
        ),
        .target(
            name: "FoxyTextExport",
            path: "Sources/FoxyTextExport"
        ),
        .target(
            name: "FoxyDiagnostics",
            path: "Sources/FoxyDiagnostics"
        ),
        .target(
            name: "FoxyDeliveryRules",
            path: "Sources/FoxyDeliveryRules"
        ),
        .target(
            name: "FoxyParsers",
            path: "Sources/FoxyParsers"
        ),
        .target(
            name: "FoxyNostr",
            dependencies: ["CSecp256k1"],
            path: "Sources/FoxyNostr"
        ),
        .target(
            name: "FoxyOnion",
            path: "Sources/FoxyOnion"
        ),
        .target(
            name: "FoxyTap",
            path: "Sources/FoxyTap"
        ),
        .target(
            name: "FoxyJobPool",
            path: "Sources/FoxyJobPool"
        ),
        .target(
            name: "FoxyNameField",
            path: "Sources/FoxyNameField"
        ),
        .target(
            name: "FoxyLang",
            path: "Sources/FoxyLang"
        ),
        // (Build 34) Foxy/Notify/SomethingNewRules.swift, SOMETHING NEW's rules (Foundation only): SomethingNewRulesTests
        .target(
            name: "FoxyNotify",
            path: "Sources/FoxyNotify"
        ),
        .testTarget(
            name: "FoxyTests",
            dependencies: ["Foxy", "FoxyCardTap", "FoxyNetDiary", "FoxyTorReturn", "FoxyWebStore", "FoxyTextExport", "FoxyDiagnostics", "FoxyDeliveryRules", "FoxyParsers",
                           "FoxyTap", "FoxyJobPool", "FoxyNameField", "FoxyNostr", "FoxyOnion", "FoxyLang", "FoxyNotify"],
            path: "Tests/FoxyTests",
            // the app's own tests, which need Foxy.app (sh tools/unit-tests.sh)
            exclude: [
                "AnswerCapTests.swift", "BridgeTests.swift", "CounterRangeCheckTests.swift", "NativeSeedTests.swift",
                "NativeRulesBridgeTests.swift",
                "PromptQueueTests.swift", "RouteTests.swift", "NameFieldHostTests.swift",
            ],
            sources: [
                "RepoRoot.swift",
                "NUT13Tests.swift",
                "NUT13LengthGuardTests.swift",
                "P2PKTests.swift",
                "CashuIDTests.swift",
                "CashuIDPeekTests.swift",
                "SomethingNewRulesTests.swift",
                "SomethingNewFalseAlertsTests.swift",
                "WakeCollectTests.swift",
                "TillSaleKeyTests.swift",
                "BIP39Tests.swift",
                "SeedPhraseShapeTests.swift",
                "PagePasteGuardTests.swift",
                "CounterStoreTests.swift",
                "CounterRulesTests.swift",
                "NativeRulesTests.swift",
                "SeedMigrationWindowTests.swift",
                "SeedVaultTests.swift",
                "SeedActionsTests.swift",
                "SeedAdoptOrderTests.swift",
                "SeedOrderSweepTests.swift",
                "MoneyVectorsTests.swift",
                "CardAddressTests.swift",
                "CardTapDeliveryTests.swift",
                "CardTagTests.swift",
                "CardTimesTests.swift",
                "SheetClockTests.swift",
                "CardGateVersionTests.swift",
                "NetDiaryTests.swift",
                "TorReturnTests.swift",
                "OnionWordsTests.swift",
                "TorRebuildTests.swift",
                "TorResilienceTests.swift",
                "WebStoreTests.swift",
                "NativeStoreTests.swift",
                "StoreGateTests.swift",
                "StoreStagesTests.swift",
                "StoreBridgeTests.swift",
                "StoreLaunchTests.swift",
                "LeftoversTests.swift",
                "StoreLeftBehindTests.swift",
                "StoreSeedTagTests.swift",
                "StoreSeedWireTests.swift",
                "TextExportTests.swift",
                "DiagnosticsTests.swift",
                "ProblemReportsTests.swift",
                "HelpTeamTests.swift",
                "AuditPrivacyHelpTests.swift",
                "AuditPrivacyNotifyTests.swift",
                "AuditPrivacySourceTests.swift",
                "AuditR2RepliesTests.swift",
                "AuditR2WakeTests.swift",
                "AuditR3AppTests.swift",
                "LastRunNoMoneyTests.swift",
                "RetiredKeysTests.swift",
                "CardSecretsTests.swift",
                "RequestKeysTests.swift",
                "SeedStoreDeleteAllTests.swift",
                "DeliveryRulesTests.swift",
                "CardReselectTests.swift",
                "BackgroundCloseTests.swift",
                "ParsersTests.swift",
                "AnimatedQRTests.swift",
                "MintPushTests.swift",
                "NameFieldRulesTests.swift",
                "RedTeamLowsSourceTests.swift",
                "CardClaimPegTests.swift",
                "TapCryptoTests.swift",
                "TapSessionTests.swift",
                "TapOrderTests.swift",
                "RedTeamPostfixSourceTests.swift",
                "PasteNameBridgeSourceTests.swift",
                "FrontAgainTests.swift",
                "JobPoolTests.swift",
                "LowsaNostrTests.swift",
                "RelayOpenTests.swift",
                "LowsaOnionTests.swift",
                "LowsaTapTests.swift",
                "LowsaSourceTests.swift",
                "NeonCardOwnerTests.swift",
                "NeonCardTapTests.swift",
                "NeonNostrTests.swift",
                "NeonDeliveryTests.swift",
                "NeonSourceTests.swift",
                "FoxyLangTests.swift",
                "B4ConnOnionTests.swift",
                "OnionWarmTests.swift",
                "B4ConnSourceTests.swift",
                "B4ConnNostrTests.swift",
                "B4ConnTorTests.swift",
                "TapRadioTests.swift",
                "CardLinkRulesTests.swift",
                "CardKeptCacheTests.swift",
                "MintPushesTests.swift",
                "Step5PolishBehaviorTests.swift",
            ]
        ),
    ]
)
