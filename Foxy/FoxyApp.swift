//
//  FoxyApp.swift
//  Foxy
//
//  Created on 9/4/26.
//

import SwiftUI
import UIKit
import BackgroundTasks

@main
struct FoxyApp: App {
    /// The UIKit delegate, for what the SwiftUI lifecycle has no hook for.
    @UIApplicationDelegateAdaptor(FoxyAppDelegate.self) private var appDelegate

    var body: some Scene {
        WindowGroup {
            ContentView()
        }
    }
}

/// No third-party keyboards anywhere in Foxy.
///
/// A keyboard extension is another developer's code that sees every key typed.
/// Given full access, it can send what it sees off the phone, and here that
/// means the twelve restore words, the PIN and ecash tokens. Refused, iOS uses
/// the system keyboard in every field, the web view's included.
final class FoxyAppDelegate: NSObject, UIApplicationDelegate {
    /// The earliest hook there is, so the file log's banner is the first line in
    /// the file and every print after it is captured. It records which launch
    /// arguments were set and whether a debugger is attached — a debugger stops
    /// iOS suspending the app, so a background or resume test run under one
    /// proves nothing, and the file says so rather than leaving a reader to
    /// wonder. DEBUG only: a Release build has no DebugLog at all.
    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        #if DEBUG
        DebugLog.begin()
        #endif
        Launch.mark("app delegate")
        /* Last run's connection lines, ahead of this run's own, so a log handed
         * over after a force-quit describes the session that was killed and not
         * just the healthy one that replaced it. Read once and deleted. */
        FieldLog.takeLastRun()
        // and this run's banner after them, so the two runs are told apart
        FieldLog.begin()
        // beta reports: nothing at all off a beta build, and an App Store build deletes what a beta kept (BetaReports.swift)
        BetaReports.begin()
        // a push token and secret an earlier build kept, gone (RetiredKeys.swift)
        RetiredKeys.remove()
        /* (Build 34) SOMETHING NEW (Foxy/Notify): iOS's own background time, the fallback for a push that does not come, and the
         * push token asked for at every launch while it is on, as Apple asks (a token can change; the relay is told when it does). */
        BGTaskScheduler.shared.register(forTaskWithIdentifier: SomethingNew.refreshTask, using: nil) { task in
            var over = false
            task.expirationHandler = { over = true; task.setTaskCompleted(success: false) }
            DispatchQueue.main.async {
                SomethingNew.wake("background time") { _ in if !over { task.setTaskCompleted(success: true) } }
            }
        }
        // an earlier Build 34's lists in UserDefaults (backed up): moved to the file out of backups, or wiped (review M3)
        SomethingNew.tidyOld()
        if SomethingNew.enabled {
            application.registerForRemoteNotifications()
            SomethingNew.scheduleRefresh()
        }
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        SomethingNew.tokenArrived(deviceToken)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        print("[foxy] something new: iOS gave no push token (\((error as NSError).code))")
    }

    /// iOS's background fetch, which is how the simulator hands a silent push to a scene app (UIFetchContentInBackgroundAction),
    /// and which iOS may also give on its own (the `fetch` background mode): the same run (SomethingNewWake.swift).
    func application(_ application: UIApplication, performFetchWithCompletionHandler completionHandler: @escaping (UIBackgroundFetchResult) -> Void) {
        print("[foxy] something new: background fetch, Foxy \(application.applicationState == .active ? "in front" : "in the background")")
        guard application.applicationState != .active else { completionHandler(.noData); return }
        SomethingNew.wake("fetch") { found in completionHandler(found ? .newData : .noData) }
    }

    /// The relay's silent push (SOMETHING NEW): the same for every phone, with nothing in it. In front, Foxy is already
    /// doing all of it; in the background, the run (SomethingNewWake.swift).
    func application(_ application: UIApplication, didReceiveRemoteNotification userInfo: [AnyHashable: Any],
                     fetchCompletionHandler completionHandler: @escaping (UIBackgroundFetchResult) -> Void) {
        print("[foxy] something new: a silent push, Foxy \(application.applicationState == .active ? "in front" : "in the background")")
        guard application.applicationState != .active else { completionHandler(.noData); return }
        SomethingNew.wake("push") { found in completionHandler(found ? .newData : .noData) }
    }

    func application(_ application: UIApplication,
                     shouldAllowExtensionPointIdentifier extensionPointIdentifier: UIApplication.ExtensionPointIdentifier) -> Bool {
        extensionPointIdentifier != .keyboard
    }
}
