import Foundation

/// The store's stop screen as the host runs it (FoxyWebView): which button it shows, what the button's read of the
/// seed counts as, the read before START EMPTY, and the page going away when a session is stopped. The host gives
/// the screen, the read and the page as plain calls (`Host`); everything decided is here, where the Mac tests run it.
final class StoreStop {

    /// One read of the seed, with the person's approval. `found`: the words came back, and the seed's side has heard
    /// them (StoreSeedTag.seen). `absent`: the keychain answered that no seed is on the phone at all. `failed`: no
    /// answer about the seed (a cancelled prompt, a keychain that refused, an item behind a passcode the phone no
    /// longer has). A failed read is never taken as "no seed".
    enum Read { case found, absent, failed }

    /// What the host does when asked. Every call is made on the main queue.
    struct Host {
        /// The stop screen: its words, its one button (nil: none), and what a tap on the button does. START EMPTY
        /// and LEAVE IT THERE are put behind the system's own confirmation by the host before `tapped` runs.
        var show: (_ words: String, _ button: String?, _ tapped: @escaping () -> Void) -> Void
        /// One more line under the button: what the button could not do.
        var line: (String) -> Void
        /// One read of the seed, off the main queue; the answer on the main queue.
        var readSeed: (@escaping (Read) -> Void) -> Void
        /// The read answered that no seed is on the phone at all: the seed's side is told (StoreSeedTag.seenNone), so
        /// the launch run again decides on it as on any seed that is not the file's.
        var noSeed: () -> Void
        /// The page goes and a blank page takes its place: a session stopped after the page loaded.
        var pageGone: () -> Void
        /// The launch is run again.
        var again: () -> Void
    }

    static let checkFailedLine = "The words could not be read, so nothing was opened. If this phone has no passcode, set one in Settings. Then tap CHECK."
    static let startEmptyReadFailedLine = "The words could not be read, so nothing was changed. Tap START EMPTY to try again."
    static let startEmptyFailedLine = "START EMPTY could not be done now. Close Foxy and open it again: it is finished then."

    private weak var launch: StoreLaunch?
    private let host: Host

    init(launch: StoreLaunch, host: Host) {
        self.launch = launch
        self.host = host
    }

    /// A session stopped by a seed read that is not the file's: the page goes, then the stop is shown. `current`
    /// says whether this launch is still the host's; a stop of an older one changes nothing.
    func wire(current: @escaping () -> Bool) {
        launch?.sessionStopped = { [self] words in
            guard current() else { return }
            host.pageGone()
            show(words)
        }
    }

    /// The stop screen, with the one button the launch names (StoreLaunch.stopButton).
    func show(_ words: String) {
        switch launch?.stopButton {
        case "CHECK"?:
            host.show(words, "CHECK") { [self] in check() }
        case "START EMPTY"?:
            host.show(words, "START EMPTY") { [self] in startEmpty() }
        case StoreLaunch.leaveButton?:
            host.show(words, StoreLaunch.leaveButton) { [self] in leave() }
        default:
            host.show(words, nil) {}
        }
    }

    /// CHECK: one approved read of the seed, then the launch again, which decides with what was read. Where the read
    /// answers that no seed is on the phone at all, the seed's side is told first, so the launch run again decides
    /// as on any seed that is not the file's (the seedChanged stop with START EMPTY). A read that failed decides
    /// nothing: the line says why and what to do.
    func check() {
        host.readSeed { [self] read in
            switch read {
            case .found:
                host.again()
            case .absent:
                host.noSeed()
                host.again()
            case .failed:
                host.line(Self.checkFailedLine)
            }
        }
    }

    /// START EMPTY, once the system's confirmation was given. The new file is born with the seed's tag, so where this
    /// process does not know it without asking, the seed is read once first.
    func startEmpty() {
        guard let launch else { return }
        guard launch.startEmptyNeedsRead else { go(noSeed: false); return }
        host.readSeed { [self] read in
            guard let launch = self.launch else { return }
            if read == .absent { go(noSeed: true) }
            else if !launch.startEmptyNeedsRead { go(noSeed: false) }
            else { host.line(Self.startEmptyReadFailedLine) }
        }
    }

    /// LEAVE IT THERE, once the system's confirmation was given: the old store's print is noted as left by this choice,
    /// and the launch is run again. Nothing in either store is changed.
    func leave() {
        guard let launch else { return }
        launch.leaveBehind { [self] ok in
            if ok { host.again() } else { host.line(Self.leaveFailedLine) }
        }
    }

    static let leaveFailedLine = "That didn't work. Close Foxy and open it again."

    private func go(noSeed: Bool) {
        guard let launch else { return }
        launch.startEmpty(noSeed: noSeed) { [self] ok in
            if ok { host.again() } else { host.line(Self.startEmptyFailedLine) }
        }
    }
}
