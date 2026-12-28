import Foundation
import XCTest
@testable import App

final class MobilePolicyTests: XCTestCase {
    func testAcceptsOnlyTheExactFoundationQAOrigin() {
        XCTAssertTrue(MobilePolicy.acceptsOrigin("https://api.pospay.test"))

        let rejected = [
            "",
            "http://api.pospay.test",
            "https://api.pospay.test/",
            "https://api.pospay.test/api/mobile/session",
            "https://api.pospay.test?next=1",
            "https://api.pospay.test#fragment",
            "https://api.pospay.test:443",
            "https://api.pospay.test:8443",
            "https://user:password@api.pospay.test",
            "https://api.pospay.test@other.test",
            "https://api.pospay.test.other.test",
            "https://other.test",
            "https://API.pospay.test",
            " https://api.pospay.test"
        ]
        for origin in rejected {
            XCTAssertFalse(MobilePolicy.acceptsOrigin(origin), "Unexpected accepted origin: \(origin.debugDescription)")
        }
    }

    func testAcceptsOnlyIntegerVersionOne() {
        XCTAssertTrue(MobilePolicy.validVersion(1))
        XCTAssertTrue(MobilePolicy.validVersion(NSNumber(value: 1)))

        let rejected: [Any?] = [nil, 0, 2, -1, 1.0, 1.5, "1", true, false, NSNumber(value: true)]
        for version in rejected {
            XCTAssertFalse(MobilePolicy.validVersion(version), "Unexpected accepted version: \(String(reflecting: version))")
        }
    }
}
