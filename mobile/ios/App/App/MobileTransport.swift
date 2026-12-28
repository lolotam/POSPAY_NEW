import Foundation

struct MobileFailure: Error {
    let code: String
    let message: String
    let status: Int?

    init(_ code: String, _ message: String, status: Int? = nil) {
        self.code = code
        self.message = message
        self.status = status
    }

    static let unsupported = Self("MOBILE_VERSION_UNSUPPORTED", "Unsupported version.", status: 400)
    static let invalidInput = Self("INVALID_REQUEST", "Invalid input.", status: 400)
    static let notConfigured = Self("NOT_CONFIGURED", "Mobile API unavailable.")
    static let invalidResponse = Self("INVALID_RESPONSE", "Invalid mobile API response.")
    static let network = Self("NETWORK_ERROR", "Mobile network request failed.")
    static let ended = Self("UNAUTHENTICATED", "Session ended.", status: 401)
    static let storage = Self("SECURE_STORAGE_UNAVAILABLE", "Secure storage unavailable.")
    static let busy = Self("VALIDATION_UNAVAILABLE", "Mobile request unavailable.")
    static let logoutUnconfirmed = Self("LOGOUT_UNCONFIRMED", "Session revocation unavailable.")

    static func refusal(_ status: Int, _ body: [String: Any]) -> Self {
        guard body.count == 1, let code = body["error"] as? String else { return .invalidResponse }
        switch (status, code) {
        case (400, "MOBILE_VERSION_UNSUPPORTED"): return .unsupported
        case (400, "INVALID_REQUEST"): return .invalidInput
        case (401, "UNAUTHENTICATED"): return .ended
        case (401, "INVALID_CREDENTIALS"): return Self("INVALID_CREDENTIALS", "Invalid credentials.", status: 401)
        case (403, "MOBILE_NOT_ALLOWED"), (403, "BRANCH_DENIED"):
            return Self(code, "Access denied.", status: 403)
        case (404, "NOT_FOUND"): return Self("NOT_FOUND", "Mobile API not found.", status: 404)
        case (429, "TOO_MANY_ATTEMPTS"): return Self("TOO_MANY_ATTEMPTS", "Too many attempts.", status: 429)
        case (503, "VALIDATION_UNAVAILABLE"):
            return Self("VALIDATION_UNAVAILABLE", "Validation unavailable.", status: 503)
        default: return .invalidResponse
        }
    }
}

struct MobileTransport {
    enum Action {
        case login(Data)
        case status(String)
        case branch(String, tenant: String, branch: String)
        case logout(String)
    }

    typealias Reply = Result<[String: Any], MobileFailure>
    let origin: URL

    init?() {
        guard let origin = Bundle.main.object(forInfoDictionaryKey: "POSPAY_MOBILE_API_ORIGIN") as? String,
              MobilePolicy.acceptsOrigin(origin), let url = URL(string: origin) else { return nil }
        self.origin = url
    }

    func send(_ action: Action, completion: @escaping (Reply) -> Void) -> URLSessionDataTask {
        let api = origin.appendingPathComponent("api").appendingPathComponent("mobile")
        var request = URLRequest(url: api.appendingPathComponent("session"), cachePolicy: .reloadIgnoringLocalCacheData)
        var token: String?
        switch action {
        case .login(let data):
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = data
        case .status(let credential):
            request.httpMethod = "GET"
            token = credential
        case .branch(let credential, let tenant, let branch):
            request.url = api.appendingPathComponent("branch").appending(queryItems: [
                URLQueryItem(name: "tenantId", value: tenant), URLQueryItem(name: "branchId", value: branch)
            ])
            request.httpMethod = "GET"
            token = credential
        case .logout(let credential):
            request.httpMethod = "DELETE"
            token = credential
        }
        if let token {
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        request.httpShouldHandleCookies = false
        request.setValue(String(MobilePolicy.version), forHTTPHeaderField: "X-PosPay-Mobile-Version")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue("no-store", forHTTPHeaderField: "Cache-Control")

        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.httpCookieAcceptPolicy = .never
        configuration.urlCredentialStorage = nil
        configuration.urlCache = nil
        configuration.timeoutIntervalForRequest = 10
        configuration.timeoutIntervalForResource = 12
        configuration.waitsForConnectivity = false

        let delegate = MobileResponseReader(url: request.url, completion: completion)
        let session = URLSession(configuration: configuration, delegate: delegate, delegateQueue: nil)
        let task = session.dataTask(with: request)
        task.resume()
        return task
    }
}

// A single request owns this delegate. URLSession's serial delegate queue bounds the body before parsing it.
private final class MobileResponseReader: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    private let url: URL?
    private let completion: (MobileTransport.Reply) -> Void
    private var data = Data()
    private var status: Int?
    private var invalid = false

    init(url: URL?, completion: @escaping (MobileTransport.Reply) -> Void) {
        self.url = url
        self.completion = completion
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        invalid = true
        completionHandler(nil)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didReceive challenge: URLAuthenticationChallenge,
                    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        let method = challenge.protectionSpace.authenticationMethod
        completionHandler(method == NSURLAuthenticationMethodServerTrust ? .performDefaultHandling : .cancelAuthenticationChallenge, nil)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        guard let response = response as? HTTPURLResponse, response.url == url,
              response.mimeType?.lowercased() == "application/json",
              response.expectedContentLength <= Int64(MobilePolicy.maxBodyBytes),
              [200, 400, 401, 403, 404, 429, 503].contains(response.statusCode) else {
            invalid = true
            completionHandler(.cancel)
            return
        }
        status = response.statusCode
        completionHandler(.allow)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive chunk: Data) {
        guard !invalid, chunk.count <= MobilePolicy.maxBodyBytes - data.count else {
            invalid = true
            dataTask.cancel()
            return
        }
        data.append(chunk)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        let result: MobileTransport.Reply
        if invalid {
            result = .failure(.invalidResponse)
        } else if error != nil {
            result = .failure(.network)
        } else if let status, let body = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] {
            result = status == 200 ? .success(body) : .failure(MobileFailure.refusal(status, body))
        } else {
            result = .failure(.invalidResponse)
        }
        data = Data()
        session.finishTasksAndInvalidate()
        DispatchQueue.main.async { self.completion(result) }
    }
}
