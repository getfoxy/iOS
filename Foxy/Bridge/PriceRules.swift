import Foundation

/// What a price source's answer must be before Foxy uses it, apart from the bridge so the rules can be tested on a Mac
/// (tools/nativetests, module FoxyParsers; in the app it is part of Foxy).
///
/// Red team 2026-11-22 NET-H3, FSU-M1 and FSU-H2: a price was taken if it was above nought, so "inf" from one source was a
/// price, and the chart's candles were handed to JSONSerialization as they came, where one "NaN" ends the app.
enum PriceRules {
    /// The dollars for one bitcoin Foxy takes from a source: a finite number within the range the page itself keeps to
    /// (build/wallet/12-reading-and-price.js, 5,000 to 1,000,000). Outside it the source is treated as not having answered.
    static let lowest = 5_000.0
    static let highest = 1_000_000.0

    static func usable(_ price: Double) -> Bool {
        price.isFinite && price >= lowest && price <= highest
    }

    /// (Build 34) Flash's price, the one Forge uses and every mint's in Foxy (docs/THREAT-MODEL.md §9, item 11). Asked of Flash's public GraphQL with no login,
    /// no cookie and no variables: the same request from every Foxy, so it names nothing about the phone.
    static let flashURL = "https://api.flashapp.me/graphql"
    static let flashQuery = #"{"query":"query{realtimePrice{btcSatPrice{base offset} denominatorCurrency timestamp}}"}"#

    /// Flash's answer read as dollars for one bitcoin and Flash's own time for it (seconds since 1970), or nil.
    ///
    /// btcSatPrice is US cents for one sat, written base / 10^offset: base 46670968750 at offset 12 is 0.0467 cents a sat,
    /// $46,671 a bitcoin (cents a sat x 10^8 sats / 100 cents = x 10^6). Refused: an `errors` answer, a currency that is not
    /// USD, a base or offset that is not a whole number (a JSON true is not one), an offset outside 0 to 20, no time, and a
    /// figure outside `usable`. How old the time may be is the page's question (it has the clock the rest of the price uses).
    static func flash(_ json: Any) -> (usd: Double, at: Double)? {
        guard let top = json as? [String: Any], top["errors"] == nil,
              let data = top["data"] as? [String: Any],
              let rp = data["realtimePrice"] as? [String: Any],
              let sat = rp["btcSatPrice"] as? [String: Any],
              (rp["denominatorCurrency"] as? String) == "USD",
              let base = whole(sat["base"]), let offset = whole(sat["offset"]),
              offset >= 0, offset <= 20, base > 0,
              let at = whole(rp["timestamp"]), at > 0 else { return nil }
        let usd = base / pow(10, offset) * 1_000_000
        guard usable(usd) else { return nil }
        return (usd, at)
    }

    /// A JSON number that is a whole, finite number, and not a JSON true or false (which Foundation also hands over as an NSNumber).
    private static func whole(_ v: Any?) -> Double? {
        guard let n = v as? NSNumber, String(cString: n.objCType) != "c" else { return nil }
        let d = n.doubleValue
        guard d.isFinite, d == d.rounded(), abs(d) < 1e18 else { return nil }
        return d
    }

    /// One candle for the chart, time and close, or nil when either is not a finite number or the close is not above nought.
    static func candle(time: Double?, close: Double?) -> [Double]? {
        guard let time, let close, time.isFinite, close.isFinite, close > 0 else { return nil }
        return [time, close]
    }
}
