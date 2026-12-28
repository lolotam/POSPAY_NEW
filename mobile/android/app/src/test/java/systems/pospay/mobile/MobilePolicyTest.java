package systems.pospay.mobile;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class MobilePolicyTest {
    @Test
    public void onlyDraftOperationsUseTheDraftResponseProtocol() {
        for (MobileTransport.Action action : MobileTransport.Action.values()) {
            if (action == MobileTransport.Action.DRAFT_BIND || action == MobileTransport.Action.DRAFT_QUOTE
                    || action == MobileTransport.Action.DRAFT_REVIEW) {
                assertTrue(action.name(), action.draftProtocol);
            } else {
                assertFalse(action.name(), action.draftProtocol);
            }
        }
    }

    @Test
    public void acceptsOnlyTheExactFoundationQaOrigin() {
        assertTrue(MobilePolicy.acceptsOrigin("https://api.pospay.test"));

        String[] rejected = {
            null,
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
        };
        for (String origin : rejected) {
            assertFalse("Unexpected accepted origin: " + origin, MobilePolicy.acceptsOrigin(origin));
        }
    }

    @Test
    public void acceptsOnlyIntegerVersionOne() {
        assertTrue(MobilePolicy.validVersion(Integer.valueOf(1)));

        Object[] rejected = { null, 0, 2, -1, 1.0, 1.5, "1", true, false };
        for (Object version : rejected) {
            String type = version == null ? "null" : version.getClass().getSimpleName();
            assertFalse("Unexpected accepted version: " + type + " " + version, MobilePolicy.validVersion(version));
        }
    }

    @Test
    public void logoutConfirmedSucceedsWhenLocalClearedAndNoRemoteRevocationRequired() {
        // Absent stored token: local clearance succeeded and no remote revocation was required.
        assertTrue(MobilePolicy.logoutConfirmed(true, false, false));
        assertTrue(MobilePolicy.logoutConfirmed(true, false, true));
    }

    @Test
    public void logoutConfirmedRequiresRemoteAcknowledgementWhenStoredTokenExisted() {
        // Stored token existed: succeeds only when remote revocation was acknowledged.
        assertTrue(MobilePolicy.logoutConfirmed(true, true, true));

        // Models failed remote revocation (network failure, queue rejection, or unconfirmed response)
        // after local clearance: must NOT report confirmed logout.
        assertFalse(MobilePolicy.logoutConfirmed(true, true, false));
    }

    @Test
    public void logoutConfirmedRejectsFailedLocalClearanceRegardlessOfRemoteOutcome() {
        assertFalse(MobilePolicy.logoutConfirmed(false, false, false));
        assertFalse(MobilePolicy.logoutConfirmed(false, false, true));
        assertFalse(MobilePolicy.logoutConfirmed(false, true, false));
        assertFalse(MobilePolicy.logoutConfirmed(false, true, true));
    }
}
