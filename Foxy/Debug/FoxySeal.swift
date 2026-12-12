// Foxy seal v1 (seal/SPEC.md) in Swift, with Foundation and CryptoKit only (the app's rule for its report code).
//
//   FoxySeal.seal(kind:body:recipients:senderPrivateKey:context:)  -> Data, the sealed item
//   FoxySeal.open(_:kind:privateKey:senders:context:)               -> Data, the body (throws FoxySealError on anything wrong)
//   FoxySeal.inspect(_:)                                            -> the header, opening nothing
// (sealForVectors, with fixed randomness, is internal: the tests reach it with @testable import only.)
//
// HPKE (RFC 9180) is written out here from CryptoKit's primitives (X25519, HMAC-SHA256, AES-GCM) rather than taken from
// CryptoKit's own `HPKE`, for one reason: the shared vectors fix the ephemeral keys, and CryptoKit's HPKE.Sender cannot
// be given one. The tests hold this code to RFC 9180's vectors and open everything it seals with CryptoKit's own
// HPKE.Recipient, so the two implementations check each other.
import CryptoKit
import Foundation

public struct FoxySealError: Error, Equatable, CustomStringConvertible {
    public let code: String
    public init(_ code: String) { self.code = code }
    public var description: String { "foxy-seal: " + code }
}

public enum FoxySeal {
    public static let magic: [UInt8] = Array("FXS1".utf8)
    public static let modeBase: UInt8 = 0x00
    public static let modeAuth: UInt8 = 0x02
    public static let kinds = ["problem", "reply", "order", "custom", "chatlog", "note", "feed"]
    public static let buckets = [4096, 16384, 65536]
    public static let bodyMax = 16 * 1024 * 1024
    public static let recipientsMax = 8
    public static let contextMax = 255
    static let stanza = 8 + 32 + 48
    static let commitLength = 32
    static let infoPrefix = "foxy-seal-v1:"

    /// Fixed randomness, for the shared vectors and tests only (sealForVectors, internal).
    struct Testing {
        var cek: Data
        var ephemeral: [Data]
        var padded: Data?
        init(cek: Data, ephemeral: [Data], padded: Data? = nil) {
            self.cek = cek; self.ephemeral = ephemeral; self.padded = padded
        }
    }

    public struct Header {
        public let mode: UInt8
        public let kind: String
        public let sender: Data?
        public let recipients: [(id: Data, enc: Data, wrapped: Data)]
        public let bucket: Int
        let commit: [UInt8]
        let header: [UInt8]
        let body: [UInt8]
    }

    // MARK: keys

    public static func publicKey(of privateKey: Data) throws -> Data {
        guard privateKey.count == 32, let k = try? Curve25519.KeyAgreement.PrivateKey(rawRepresentation: privateKey)
        else { throw FoxySealError("bad private key") }
        return k.publicKey.rawRepresentation
    }

    public static func generateKeyPair() -> (privateKey: Data, publicKey: Data) {
        let k = Curve25519.KeyAgreement.PrivateKey()
        return (k.rawRepresentation, k.publicKey.rawRepresentation)
    }

    /// RFC 9180 7.1.3 for X25519
    public static func deriveKeyPair(ikm: Data) throws -> (privateKey: Data, publicKey: Data) {
        let prk = labeledExtract(kemSuite, [], "dkp_prk", [UInt8](ikm))
        let sk = Data(labeledExpand(kemSuite, prk, "sk", [], 32))
        return (sk, try publicKey(of: sk))
    }

    public static func keyId(_ publicKey: Data) -> Data {
        // (audit M20) a key ID is only ever of a 32-byte X25519 public key (open() leaves out any other sender key)
        precondition(publicKey.count == 32, "keyId: a public key is 32 bytes")
        var h = SHA256()
        h.update(data: Data("foxy-seal-v1/key-id".utf8))
        h.update(data: publicKey)
        return Data(h.finalize()).prefix(8)
    }

    static func dh(_ sk: [UInt8], _ pk: [UInt8]) throws -> [UInt8] {
        guard sk.count == 32, let priv = try? Curve25519.KeyAgreement.PrivateKey(rawRepresentation: sk)
        else { throw FoxySealError("bad private key") }
        guard pk.count == 32, let pub = try? Curve25519.KeyAgreement.PublicKey(rawRepresentation: pk),
              let shared = try? priv.sharedSecretFromKeyAgreement(with: pub)
        else { throw FoxySealError("bad public key") }
        let out = shared.withUnsafeBytes { [UInt8]($0) }
        // RFC 9180 7.1.4: an all-zero shared secret (a low-order public key) is refused
        if out.allSatisfy({ $0 == 0 }) { throw FoxySealError("bad public key") }
        return out
    }

    // MARK: HKDF, labeled (RFC 9180 4)

    static func hmac(_ key: [UInt8], _ data: [UInt8]) -> [UInt8] {
        [UInt8](HMAC<SHA256>.authenticationCode(for: data, using: SymmetricKey(data: key)))
    }
    static func extract(_ salt: [UInt8], _ ikm: [UInt8]) -> [UInt8] {
        hmac(salt.isEmpty ? [UInt8](repeating: 0, count: 32) : salt, ikm)
    }
    static func expand(_ prk: [UInt8], _ info: [UInt8], _ length: Int) -> [UInt8] {
        // (audit M20) RFC 5869: at most 255 blocks of 32 bytes (the one-byte counter would overflow past that)
        precondition(length >= 0 && length <= 255 * 32, "HKDF-Expand: at most 8160 bytes")
        // (outside audit #2) the counter an Int: as a UInt8 its step past 255 trapped, for lengths 8,129 to 8,160
        var out: [UInt8] = [], t: [UInt8] = [], i = 1
        while out.count < length { t = hmac(prk, t + info + [UInt8(i)]); out += t; i += 1 }
        return Array(out.prefix(length))
    }
    static func i2osp(_ n: Int, _ w: Int) -> [UInt8] { (0..<w).map { UInt8(truncatingIfNeeded: n >> (8 * (w - 1 - $0))) } }
    static let hpkeV1: [UInt8] = Array("HPKE-v1".utf8)
    static let kemSuite: [UInt8] = Array("KEM".utf8) + i2osp(0x0020, 2)
    static func labeledExtract(_ suite: [UInt8], _ salt: [UInt8], _ label: String, _ ikm: [UInt8]) -> [UInt8] {
        extract(salt, hpkeV1 + suite + Array(label.utf8) + ikm)
    }
    static func labeledExpand(_ suite: [UInt8], _ prk: [UInt8], _ label: String, _ info: [UInt8], _ length: Int) -> [UInt8] {
        expand(prk, i2osp(length, 2) + hpkeV1 + suite + Array(label.utf8) + info, length)
    }

    // MARK: AES-GCM

    static func aeadSeal(_ key: [UInt8], _ nonce: [UInt8], _ aad: [UInt8], _ pt: [UInt8]) throws -> [UInt8] {
        let box = try AES.GCM.seal(pt, using: SymmetricKey(data: key), nonce: AES.GCM.Nonce(data: nonce), authenticating: aad)
        return [UInt8](box.ciphertext) + [UInt8](box.tag)
    }
    static func aeadOpen(_ key: [UInt8], _ nonce: [UInt8], _ aad: [UInt8], _ ct: [UInt8]) throws -> [UInt8] {
        guard ct.count >= 16 else { throw FoxySealError("bad ciphertext") }
        do {
            let box = try AES.GCM.SealedBox(nonce: AES.GCM.Nonce(data: nonce), ciphertext: ct.prefix(ct.count - 16),
                                            tag: ct.suffix(16))
            return [UInt8](try AES.GCM.open(box, using: SymmetricKey(data: key), authenticating: aad))
        } catch { throw FoxySealError("not opened") }
    }

    // MARK: HPKE

    public enum HPKE {
        public struct Context {
            public let key: [UInt8]
            public let baseNonce: [UInt8]
            public let exporterSecret: [UInt8]
            public let secret: [UInt8]
            public let keyScheduleContext: [UInt8]
            let suite: [UInt8]

            public func nonce(_ seq: Int) -> [UInt8] {
                let s = i2osp(seq, 12)
                return zip(baseNonce, s).map { $0 ^ $1 }
            }
            public func seal(_ seq: Int, aad: [UInt8], pt: [UInt8]) throws -> [UInt8] {
                try aeadSeal(key, nonce(seq), aad, pt)
            }
            public func open(_ seq: Int, aad: [UInt8], ct: [UInt8]) throws -> [UInt8] {
                try aeadOpen(key, nonce(seq), aad, ct)
            }
            public func export(_ context: [UInt8], _ length: Int) -> [UInt8] {
                labeledExpand(suite, exporterSecret, "sec", context, length)
            }
        }

        static func keySchedule(_ mode: UInt8, _ sharedSecret: [UInt8], _ info: [UInt8], _ aeadId: Int) throws -> Context {
            guard aeadId == 1 || aeadId == 2 else { throw FoxySealError("bad suite") }
            let suite = Array("HPKE".utf8) + i2osp(0x0020, 2) + i2osp(0x0001, 2) + i2osp(aeadId, 2)
            let pskIdHash = labeledExtract(suite, [], "psk_id_hash", [])
            let infoHash = labeledExtract(suite, [], "info_hash", info)
            let context = [mode] + pskIdHash + infoHash
            let secret = labeledExtract(suite, sharedSecret, "secret", [])
            return Context(key: labeledExpand(suite, secret, "key", context, aeadId == 1 ? 16 : 32),
                           baseNonce: labeledExpand(suite, secret, "base_nonce", context, 12),
                           exporterSecret: labeledExpand(suite, secret, "exp", context, 32),
                           secret: secret, keyScheduleContext: context, suite: suite)
        }

        static func extractAndExpand(_ dh: [UInt8], _ kemContext: [UInt8]) -> [UInt8] {
            let prk = labeledExtract(kemSuite, [], "eae_prk", dh)
            return labeledExpand(kemSuite, prk, "shared_secret", kemContext, 32)
        }

        public static func setupS(mode: UInt8, pkR: [UInt8], info: [UInt8], skE: [UInt8]? = nil, skS: [UInt8]? = nil,
                                  aeadId: Int = 2) throws -> (enc: [UInt8], sharedSecret: [UInt8], ctx: Context) {
            let e = skE ?? [UInt8](Curve25519.KeyAgreement.PrivateKey().rawRepresentation)
            let enc = [UInt8](try publicKey(of: Data(e)))
            var dhv = try dh(e, pkR)
            var kemContext = enc + pkR
            if mode == modeAuth {
                guard let s = skS else { throw FoxySealError("bad private key") }
                dhv += try dh(s, pkR)
                kemContext += [UInt8](try publicKey(of: Data(s)))
            } else if mode != modeBase { throw FoxySealError("bad mode") }
            let ss = extractAndExpand(dhv, kemContext)
            return (enc, ss, try keySchedule(mode, ss, info, aeadId))
        }

        public static func setupR(mode: UInt8, enc: [UInt8], skR: [UInt8], info: [UInt8], pkS: [UInt8]? = nil,
                                  aeadId: Int = 2) throws -> (sharedSecret: [UInt8], ctx: Context) {
            let pkR = [UInt8](try publicKey(of: Data(skR)))
            guard enc.count == 32 else { throw FoxySealError("bad enc") }
            var dhv = try dh(skR, enc)
            var kemContext = enc + pkR
            if mode == modeAuth {
                guard let s = pkS, s.count == 32 else { throw FoxySealError("bad sender key") }
                dhv += try dh(skR, s)
                kemContext += s
            } else if mode != modeBase { throw FoxySealError("bad mode") }
            let ss = extractAndExpand(dhv, kemContext)
            return (ss, try keySchedule(mode, ss, info, aeadId))
        }
    }

    // MARK: padding

    public static func bucket(for n: Int) -> Int {
        let need = 4 + n
        for b in buckets where need <= b { return b }
        return (need + 65535) / 65536 * 65536
    }

    static func pad(_ body: [UInt8]) -> [UInt8] {
        var out = [UInt8](repeating: 0, count: bucket(for: body.count))
        let n = UInt32(body.count)
        out[0] = UInt8(n >> 24); out[1] = UInt8((n >> 16) & 0xff); out[2] = UInt8((n >> 8) & 0xff); out[3] = UInt8(n & 0xff)
        out.replaceSubrange(4..<(4 + body.count), with: body)
        return out
    }

    static func unpad(_ p: [UInt8]) throws -> [UInt8] {
        guard p.count >= 4 else { throw FoxySealError("bad padding") }
        let n = Int(p[0]) << 24 | Int(p[1]) << 16 | Int(p[2]) << 8 | Int(p[3])
        guard n <= bodyMax, n <= p.count - 4, bucket(for: n) == p.count else { throw FoxySealError("bad padding") }
        guard p[(4 + n)...].allSatisfy({ $0 == 0 }) else { throw FoxySealError("bad padding") }
        return Array(p[4..<(4 + n)])
    }

    // MARK: seal, inspect, open

    static let zeroNonce = [UInt8](repeating: 0, count: 12)

    /// The caller's context (SPEC 3): bound into the body's aad, never written.
    static func contextBytes(_ c: Data?) throws -> [UInt8] {
        guard let c else { return [] }
        guard c.count <= contextMax else { throw FoxySealError("bad context") }
        return [UInt8](c)
    }
    /// (audit M20) the same answer, in the same time, wherever the first difference is
    static func constantTimeEqual(_ a: [UInt8], _ b: [UInt8]) -> Bool {
        guard a.count == b.count else { return false }
        var d: UInt8 = 0
        for i in 0..<a.count { d |= a[i] ^ b[i] }
        return d == 0
    }
    /// The content key's commitment (SPEC 3)
    static func commit(_ cek: [UInt8]) -> [UInt8] { hmac(cek, Array("foxy-seal-v1/commit".utf8)) }

    /// senderPrivateKey: auth mode (replies), to one recipient only. context: optional bytes the opener must give again,
    /// such as a report's case code.
    public static func seal(kind: String, body: Data, recipients: [Data], senderPrivateKey: Data? = nil,
                            context: Data? = nil) throws -> Data {
        try sealWith(kind: kind, body: body, recipients: recipients, senderPrivateKey: senderPrivateKey, context: context,
                     fixed: nil)
    }

    /// The vectors and tests only: a content key used twice under the fixed zero nonce breaks AES-GCM.
    static func sealForVectors(kind: String, body: Data, recipients: [Data], senderPrivateKey: Data? = nil,
                               context: Data? = nil, fixed: Testing) throws -> Data {
        try sealWith(kind: kind, body: body, recipients: recipients, senderPrivateKey: senderPrivateKey, context: context,
                     fixed: fixed)
    }

    static func sealWith(kind: String, body: Data, recipients: [Data], senderPrivateKey: Data?, context: Data?,
                         fixed testing: Testing?) throws -> Data {
        guard kinds.contains(kind) else { throw FoxySealError("bad kind") }
        let ctxBytes = try contextBytes(context)
        guard body.count <= bodyMax else { throw FoxySealError("too large") }
        guard (1...recipientsMax).contains(recipients.count) else { throw FoxySealError("bad recipients") }
        // auth mode proves the sender only to a single recipient (SPEC 8)
        guard senderPrivateKey == nil || recipients.count == 1 else { throw FoxySealError("bad recipients") }
        let mode = senderPrivateKey == nil ? modeBase : modeAuth
        var cek = [UInt8](repeating: 0, count: 32)
        if let t = testing {
            guard t.cek.count == 32 else { throw FoxySealError("bad content key") }
            cek = [UInt8](t.cek)
        } else {
            cek = SymmetricKey(size: .bits256).withUnsafeBytes { [UInt8]($0) }
        }
        let info = Array((infoPrefix + kind).utf8)
        var header = magic + [mode, UInt8(kind.utf8.count)] + Array(kind.utf8)
        if let s = senderPrivateKey { header += [UInt8](keyId(try publicKey(of: s))) }
        header.append(UInt8(recipients.count))
        for (i, pkR) in recipients.enumerated() {
            guard pkR.count == 32 else { throw FoxySealError("bad public key") }
            let id = [UInt8](keyId(pkR))
            let skE = testing.map { [UInt8]($0.ephemeral[i]) }
            let s = try HPKE.setupS(mode: mode, pkR: [UInt8](pkR), info: info, skE: skE, skS: senderPrivateKey.map { [UInt8]($0) })
            header += id + s.enc + (try s.ctx.seal(0, aad: id, pt: cek))
        }
        header += commit(cek)
        let padded = testing?.padded.map { [UInt8]($0) } ?? pad([UInt8](body))
        return Data(header + (try aeadSeal(cek, zeroNonce, header + ctxBytes, padded)))
    }

    public static func inspect(_ sealed: Data) throws -> Header {
        let s = [UInt8](sealed)
        guard s.count >= 7, Array(s[0..<4]) == magic else { throw FoxySealError("bad header") }
        let mode = s[4]
        guard mode == modeBase || mode == modeAuth else { throw FoxySealError("bad header") }
        let kl = Int(s[5])
        guard (1...16).contains(kl), s.count >= 6 + kl else { throw FoxySealError("bad header") }
        guard let kind = String(bytes: s[6..<(6 + kl)], encoding: .isoLatin1), kinds.contains(kind)
        else { throw FoxySealError("bad kind") }
        var p = 6 + kl
        var sender: Data?
        if mode == modeAuth {
            guard s.count >= p + 8 else { throw FoxySealError("bad header") }
            sender = Data(s[p..<(p + 8)]); p += 8
        }
        guard s.count >= p + 1 else { throw FoxySealError("bad header") }
        let n = Int(s[p]); p += 1
        // auth mode names exactly one recipient (SPEC 4, 8)
        guard (1...recipientsMax).contains(n), mode != modeAuth || n == 1, s.count >= p + n * stanza + commitLength
        else { throw FoxySealError("bad header") }
        var rs: [(id: Data, enc: Data, wrapped: Data)] = []
        for _ in 0..<n {
            rs.append((Data(s[p..<(p + 8)]), Data(s[(p + 8)..<(p + 40)]), Data(s[(p + 40)..<(p + stanza)])))
            p += stanza
        }
        let commit = Array(s[p..<(p + commitLength)])
        p += commitLength
        let bodyLen = s.count - p - 16
        guard bodyLen >= 4096, buckets.contains(bodyLen) || bodyLen % 65536 == 0, bodyLen <= bucket(for: bodyMax)
        else { throw FoxySealError("bad size") }
        return Header(mode: mode, kind: kind, sender: sender, recipients: rs, bucket: bodyLen, commit: commit,
                      header: Array(s[0..<p]), body: Array(s[p...]))
    }

    /// kind: the kind expected (any other is refused). senders: for a reply, the public keys it may come from (auth
    /// mode required); without senders, base mode is required. context: what the sealer gave.
    public static func open(_ sealed: Data, kind: String, privateKey: Data, senders: [Data]? = nil,
                            context: Data? = nil) throws -> Data {
        guard kinds.contains(kind) else { throw FoxySealError("bad kind") }
        let ctxBytes = try contextBytes(context)
        let h = try inspect(sealed)
        guard h.kind == kind else { throw FoxySealError("wrong kind") }
        var pkS: Data?
        if let senders {
            guard h.mode == modeAuth else { throw FoxySealError("not signed") }
            guard let s = senders.first(where: { $0.count == 32 && keyId($0) == h.sender }) else { throw FoxySealError("unknown sender") }
            pkS = s
        } else if h.mode != modeBase { throw FoxySealError("wrong mode") }
        let myId = keyId(try publicKey(of: privateKey))
        let info = Array((infoPrefix + kind).utf8)
        for r in h.recipients where r.id == myId {
            guard let ctx = try? HPKE.setupR(mode: h.mode, enc: [UInt8](r.enc), skR: [UInt8](privateKey), info: info,
                                             pkS: pkS.map { [UInt8]($0) }).ctx,
                  let cek = try? ctx.open(0, aad: [UInt8](r.id), ct: [UInt8](r.wrapped))
            else { continue }
            guard constantTimeEqual(commit(cek), h.commit) else { throw FoxySealError("not opened") }
            return Data(try unpad(try aeadOpen(cek, zeroNonce, h.header + ctxBytes, h.body)))
        }
        throw FoxySealError("not for this key")
    }
}
