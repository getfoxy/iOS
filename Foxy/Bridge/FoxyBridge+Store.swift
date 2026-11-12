import Foundation

/// The page's batches of writes for the native store (Foxy/WebStore/NativeStore.swift).
///
/// `storePut {gen, seq, ops}` is one batch: `ops` is [[key, value], [key, null], ...]
/// in the order the page made them. It is answered to nobody: the page hears
/// `FoxyStore._durable(gen, seq)` when the batch is on disk, `_stalled` while a
/// commit cannot land, and `_down` when the store will take no more of this page.
/// Like every action it is answered only to the main frame of the page at
/// foxy-app://wallet (`answers`).
///
/// Every other action passes the store's gate on its way to its handler
/// (`userContentController`): held until the writes made before it are durable,
/// unless it is on the free list (StoreGate.free). Until the launch makes a
/// StoreLink (part B), `storeLink` is nil, no page posts a batch, and every action
/// runs as it always has. A session stopped with its page still up takes the
/// link away and sets `storeShut`: from then until the next page is loaded a
/// gated action is refused and answered, never run.
extension FoxyBridge {

    func handleStorePut(id: String, body: [String: Any]) {
        guard let link = storeLink else { return }
        link.storePut(body)
    }

    /// Runs an action through the store's gate, or at once when there is no store.
    func runGated(action: String, id: String, body: [String: Any], _ run: @escaping () -> Void) {
        let refuse: () -> Void = { [weak self] in self?.resolve(id: id, text: nil, error: StoreGate.refusal) }
        guard action != "storePut" else { run(); return }
        guard let link = storeLink else {
            if StoreGate.runsWithoutStore(action, shut: storeShut) { run() } else { refuse() }
            return
        }
        link.arrive(action: action, id: id, body: body, run: run, refuse: refuse)
    }
}
