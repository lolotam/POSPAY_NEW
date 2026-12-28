import CoreFoundation
import Foundation

enum MobilePolicy {
    static let version = 1
    static let qaOrigin = "https://api.pospay.test"
    static let localScheme = "capacitor"
    static let localHost = "localhost"
    static let maxBodyBytes = 4096

    static func acceptsOrigin(_ origin: String?) -> Bool {
        origin == qaOrigin
    }

    static func validVersion(_ value: Any?) -> Bool {
        guard let value else { return false }
        if type(of: value) == Int.self { return (value as? Int) == version }
        // Inspect the original type before bridging; a Swift Double can box as an integer NSNumber.
        guard type(of: value) is NSNumber.Type, let number = value as? NSNumber,
              CFGetTypeID(number) != CFBooleanGetTypeID() else { return false }
        switch String(cString: number.objCType) {
        case "c", "C", "s", "S", "i", "I", "l", "L", "q", "Q": return number.int64Value == Int64(version)
        default: return false
        }
    }

    static func localAssetPath(_ url: URL?) -> String? {
        guard let url, url.scheme == localScheme, url.host == localHost, url.port == nil,
              url.user == nil, url.password == nil, url.query == nil else { return nil }
        let origin = "\(localScheme)://\(localHost)"
        let absolute = url.absoluteString
        guard absolute == origin || absolute.hasPrefix(origin + "/") || absolute.hasPrefix(origin + "#") else { return nil }
        let path = url.path
        return path.isEmpty ? "/" : path
    }

    static func isEntryPoint(_ url: URL?) -> Bool {
        guard let path = localAssetPath(url) else { return false }
        return path == "/" || path == "/index.html"
    }

    static func email(_ value: String?) -> String? {
        guard let value, value.utf16.count <= 254 else { return nil }
        let email = value.trimmingCharacters(in: .whitespacesAndNewlines)
        let parts = email.split(separator: "@", omittingEmptySubsequences: false)
        guard parts.count == 2, !parts[0].isEmpty, !parts[1].isEmpty,
              email.rangeOfCharacter(from: .whitespacesAndNewlines.union(.controlCharacters)) == nil else { return nil }
        return email
    }

    static func uuid(_ value: String?) -> String? {
        guard let value, value.utf8.count == 36,
              UUID(uuidString: value) != nil else { return nil }
        return value.lowercased()
    }

    static func branchName(_ value: String?) -> String? {
        guard let value, !value.isEmpty, value.utf16.count <= 200,
              !value.unicodeScalars.contains(where: { $0.value < 0x20 || $0.value == 0x7f }) else { return nil }
        return value
    }

    static func isBearer(_ token: String) -> Bool {
        token.utf8.count <= 256 && token.range(of: #"\A[A-Za-z0-9._~+/-]+={0,2}\z"#, options: .regularExpression) != nil
    }
}
