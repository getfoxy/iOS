import Foundation

/// The onion addresses this app made with Tor and has not ended, and the ends Tor did not take (neon audit REL-CONN-31).
///
/// Every address is made detached (`Flags=DiscardPK,Detach`, TorService.addOnion), so it outlives the control link that
/// made it, and only a DEL_ONION ends it. One sent while the control link was down, or that Tor did not answer, was lost,
/// and the address stayed published, forwarding to a port the inbox had let go, for as long as Tor ran. Here the ends not
/// taken wait (`pending`) and go again on the next link, and Tor's own list of detached addresses (`GETINFO
/// onions/detached`) is held up against the ones this app holds: any other is one whose end, or whose late answer, was
/// lost, and is ended. Not asked while an address is being made (`adding`): Tor may list it before its answer comes here.
/// Main queue only.
struct OnionLedger {
    /// The addresses made and not ended.
    private(set) var active = Set<String>()
    /// The ends Tor did not take, to send again.
    private(set) var pending = Set<String>()
    /// ADD_ONIONs asked and not answered yet.
    private(set) var adding = 0

    mutating func addAsked() { adding += 1 }

    /// An ADD_ONION answered: `id` is held, or nil (no address, or one come too late to keep).
    mutating func addAnswered(_ id: String?) {
        adding = max(0, adding - 1)
        if let id { active.insert(id) }
    }

    /// An address is being ended: no longer held, whatever Tor answers.
    mutating func ending(_ id: String) { active.remove(id) }

    /// Tor took its end (or said it has no such address): nothing to send again.
    mutating func ended(_ id: String) { pending.remove(id) }

    /// Its end did not reach Tor (no link, or no answer): sent again on the next link.
    mutating func endNotTaken(_ id: String) {
        guard !active.contains(id) else { return }
        pending.insert(id)
    }

    /// The ends to send now, on a link that is up: every one waiting, and each detached address Tor lists (`detached`,
    /// nil where it was not asked or did not answer) that this app does not hold. Tor's list is asked for only while no
    /// address is being made (`adding` 0 when it is sent): commands on one link are answered in turn, so an address asked
    /// for after it is not in it.
    mutating func toEnd(detached: [String]?) -> [String] {
        var out = pending
        for id in detached ?? [] where !active.contains(id) { out.insert(id) }
        return out.sorted()
    }

    /// Tor itself started again: its addresses went with it, and so does everything here.
    mutating func forget() {
        active.removeAll()
        pending.removeAll()
        adding = 0
    }

    /// The service ids in Tor's answer to `GETINFO onions/detached`: one per line (after "onions/detached=" on the
    /// first), each 56 characters of base32 ending in "d"; anything else is left out.
    static func detachedIDs(_ lines: [String]) -> [String] {
        var out: [String] = []
        for line in lines {
            var text = line
            if let eq = text.range(of: "onions/detached=") { text = String(text[eq.upperBound...]) }
            for word in text.split(whereSeparator: { $0 == "\n" || $0 == "\r" || $0 == " " }) {
                let id = String(word)
                if id.count == 56, id.hasSuffix("d"), id.allSatisfy({ ("a"..."z").contains($0) || ("2"..."7").contains($0) }) {
                    out.append(id)
                }
            }
        }
        return out
    }
}
