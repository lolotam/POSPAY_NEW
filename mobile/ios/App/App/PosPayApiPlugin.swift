import Capacitor
import CoreFoundation
import Foundation
import WebKit

@objc(PosPayApiPlugin)
final class PosPayApiPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "PosPayApiPlugin"
    let jsName = "PosPayApi"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "configuration", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "login", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "readBranch", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "logout", returnType: CAPPluginReturnPromise)
    ]

    private static let state = MobileSessionState()
    private var state: MobileSessionState { Self.state }
    private let transport = MobileTransport()
    private var document = UUID()

    override func shouldOverrideLoad(_ navigation: WKNavigationAction) -> NSNumber? {
        guard navigation.targetFrame?.isMainFrame == true, navigation.request.httpMethod == "GET",
              MobilePolicy.isEntryPoint(navigation.request.url) else { return NSNumber(value: true) }
        document = UUID()
        return NSNumber(value: false)
    }

    @objc func configuration(_ call: CAPPluginCall) {
        withCall(call) {
            call.resolve(["configured": self.transport != nil])
        }
    }

    @objc func login(_ call: CAPPluginCall) {
        withCall(call, keys: ["email", "password"]) {
            let inputEmail = call.getString("email")
            let inputPassword = call.getString("password")
            call.options = [:]
            guard let transport = self.transport else { return call.fail(.notConfigured) }
            guard let email = MobilePolicy.email(inputEmail), let password = inputPassword,
                  !password.isEmpty, password.utf16.count <= 128,
                  let body = try? JSONSerialization.data(withJSONObject: ["email": email, "password": password]),
                  body.count <= MobilePolicy.maxBodyBytes else { return call.fail(.invalidInput) }
            guard !self.state.pendingLogin else { return call.fail(.busy) }

            self.state.invalidateRequests()
            do { try self.state.forgetCredential() } catch { return call.fail(.storage) }
            self.state.pendingLogin = true
            let generation = self.state.generation
            let document = self.document
            _ = transport.send(.login(body)) { reply in
                self.state.pendingLogin = false
                let credential = try? MobileCredential(reply: reply.get())
                guard self.isCurrent(document: document, generation: generation, call: call) else {
                    // The server might have issued a session before sign-out or a page reload won locally.
                    if let credential { _ = transport.send(.logout(credential.token)) { _ in } }
                    return
                }
                switch reply {
                case .failure(let failure): call.fail(failure)
                case .success:
                    guard let credential else { return call.fail(.invalidResponse) }
                    do {
                        try MobileKeychain.save(credential)
                        call.resolve(["authenticated": true])
                    } catch {
                        try? self.state.forgetCredential()
                        _ = transport.send(.logout(credential.token)) { _ in }
                        call.fail(.storage)
                    }
                }
            }
        }
    }

    @objc func status(_ call: CAPPluginCall) {
        withCall(call) {
            self.withCredential(call, missing: { call.resolve(["authenticated": false]) }) { transport, credential in
                self.protectedRequest(.status(credential.token), using: transport, call: call) { reply in
                    switch reply {
                    case .success(let body) where Self.hasAuthentication(body, expected: true):
                        call.resolve(["authenticated": true])
                    case .failure(let failure) where failure.code == MobileFailure.ended.code:
                        call.resolve(["authenticated": false])
                    case .failure(let failure): call.fail(failure)
                    case .success: call.fail(.invalidResponse)
                    }
                }
            }
        }
    }

    @objc func readBranch(_ call: CAPPluginCall) {
        withCall(call, keys: ["tenantId", "branchId"]) {
            guard let tenant = MobilePolicy.uuid(call.getString("tenantId")),
                  let branch = MobilePolicy.uuid(call.getString("branchId")) else { return call.fail(.invalidInput) }
            self.withCredential(call, missing: { call.fail(.ended) }) { transport, credential in
                self.protectedRequest(.branch(credential.token, tenant: tenant, branch: branch), using: transport, call: call) { reply in
                    switch reply {
                    case .failure(let failure): call.fail(failure)
                    case .success(let body):
                        guard body.count == 2, MobilePolicy.uuid(body["id"] as? String) == branch,
                              let name = MobilePolicy.branchName(body["name"] as? String) else { return call.fail(.invalidResponse) }
                        call.resolve(["id": branch, "name": name])
                    }
                }
            }
        }
    }

    @objc func logout(_ call: CAPPluginCall) {
        withCall(call) {
            self.state.invalidateRequests()
            let generation = self.state.generation
            let document = self.document
            let pendingLogin = self.state.pendingLogin
            let stored = Result { try self.state.credential() }
            let locallyCleared: Bool
            do {
                try self.state.forgetCredential()
                locallyCleared = true
            } catch {
                locallyCleared = false
            }

            guard case .success(let credential) = stored else {
                self.state.revocationUnconfirmed = true
                return call.fail(locallyCleared ? .logoutUnconfirmed : .storage)
            }
            guard let credential else {
                if !locallyCleared { call.fail(.storage) }
                else if pendingLogin || self.state.revocationUnconfirmed { call.fail(.logoutUnconfirmed) }
                else { call.resolve(["authenticated": false]) }
                return
            }
            self.state.revocationUnconfirmed = true
            guard let transport = self.transport else { return call.fail(.logoutUnconfirmed) }
            _ = transport.send(.logout(credential.token)) { reply in
                let confirmed = (try? reply.get()).map { Self.hasAuthentication($0, expected: false) } ?? false
                if confirmed, generation == self.state.generation { self.state.revocationUnconfirmed = false }
                guard self.isCurrent(document: document, generation: generation, call: call) else { return }
                guard locallyCleared else { return call.fail(.storage) }
                guard confirmed else { return call.fail(.logoutUnconfirmed) }
                call.resolve(["authenticated": false])
            }
        }
    }

    // Capacitor invokes plugin methods on its own serial queue; state changes and replies share the main queue.
    private func withCall(_ call: CAPPluginCall, keys: Set<String> = [], run: @escaping () -> Void) {
        DispatchQueue.main.async {
            guard MobilePolicy.isEntryPoint(self.webView?.url) else { return call.fail(.invalidInput) }
            guard call.validateMobileOptions(keys) else { return }
            run()
        }
    }

    private func withCredential(_ call: CAPPluginCall, missing: () -> Void,
                                run: (MobileTransport, MobileCredential) -> Void) {
        guard let transport else { return call.fail(.notConfigured) }
        do {
            guard let credential = try state.credential() else { return missing() }
            run(transport, credential)
        } catch { call.fail(.storage) }
    }

    private func protectedRequest(_ action: MobileTransport.Action, using transport: MobileTransport,
                                  call: CAPPluginCall, completion: @escaping (MobileTransport.Reply) -> Void) {
        guard state.requests.count < 4 else { return call.fail(.busy) }
        let id = UUID()
        let generation = state.generation
        let document = self.document
        state.requests[id] = transport.send(action) { reply in
            self.state.requests.removeValue(forKey: id)
            guard self.isCurrent(document: document, generation: generation, call: call) else { return }
            if case .failure(let failure) = reply, failure.code == MobileFailure.ended.code {
                self.state.invalidateRequests()
                try? self.state.forgetCredential()
            }
            completion(reply)
        }
    }

    private func isCurrent(document: UUID, generation: UUID, call: CAPPluginCall) -> Bool {
        guard document == self.document, MobilePolicy.isEntryPoint(webView?.url) else { return false }
        guard generation == state.generation else {
            call.fail(.ended)
            return false
        }
        return true
    }

    private static func hasAuthentication(_ body: [String: Any], expected: Bool) -> Bool {
        guard body.count == 1, let value = body["authenticated"] as? NSNumber,
              CFGetTypeID(value) == CFBooleanGetTypeID() else { return false }
        return value.boolValue == expected
    }
}

// The Keychain item is shared across bridge instances; so is the in-process credential fence.
private final class MobileSessionState {
    var generation = UUID()
    var pendingLogin = false
    var revocationUnconfirmed = false
    var requests: [UUID: URLSessionDataTask] = [:]
    private var storageBlocked = false

    func invalidateRequests() {
        generation = UUID()
        for task in requests.values { task.cancel() }
        requests.removeAll()
    }

    func credential() throws -> MobileCredential? {
        guard !storageBlocked else { throw MobileFailure.storage }
        guard let credential = try MobileKeychain.read() else { return nil }
        guard credential.expiresAt > Date() else {
            try forgetCredential()
            return nil
        }
        return credential
    }

    func forgetCredential() throws {
        storageBlocked = true
        try MobileKeychain.clear()
        storageBlocked = false
    }
}

extension CAPPluginCall {
    func validateMobileOptions(_ keys: Set<String> = []) -> Bool {
        let options = jsObjectRepresentation
        guard MobilePolicy.validVersion(options["version"]) else {
            fail(.unsupported)
            return false
        }
        guard Set(options.keys) == keys.union(["version"]) else {
            fail(.invalidInput)
            return false
        }
        return true
    }

    func fail(_ failure: MobileFailure) {
        if let status = failure.status {
            reject(failure.message, failure.code, nil, ["status": status])
        } else {
            reject(failure.message, failure.code)
        }
    }
}
