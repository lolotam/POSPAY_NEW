import Foundation
import Security

struct MobileCredential: Codable {
    let token: String
    let expiresAt: Date

    init?(reply: [String: Any]) {
        guard reply.count == 2, let token = reply["token"] as? String, MobilePolicy.isBearer(token),
              let expiration = reply["expiresAt"] as? String, expiration.utf8.count <= 40 else { return nil }
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        guard let expiresAt = formatter.date(from: expiration), expiresAt > Date() else { return nil }
        self.token = token
        self.expiresAt = expiresAt
    }
}

enum MobileKeychain {
    private static let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "systems.pospay.mobile.foundation.qa",
        kSecAttrAccount as String: "session-v1",
        kSecAttrSynchronizable as String: false
    ]

    static func read() throws -> MobileCredential? {
        var lookup = query
        lookup[kSecReturnData as String] = true
        lookup[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        let status = SecItemCopyMatching(lookup as CFDictionary, &item)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = item as? Data, data.count <= MobilePolicy.maxBodyBytes,
              let credential = try? JSONDecoder().decode(MobileCredential.self, from: data),
              MobilePolicy.isBearer(credential.token) else { throw MobileFailure.storage }
        return credential
    }

    static func save(_ credential: MobileCredential) throws {
        var item = query
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        item[kSecValueData as String] = try JSONEncoder().encode(credential)
        guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else { throw MobileFailure.storage }
    }

    static func clear() throws {
        let status = SecItemDelete(query as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw MobileFailure.storage }
    }
}
