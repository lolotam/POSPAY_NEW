package systems.pospay.mobile;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.fail;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import com.getcapacitor.JSObject;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import systems.pospay.mobile.MobileTransport.Action;
import systems.pospay.mobile.MobileTransport.Failure;

/** Contract checks of the native operation protocol validators (037-D T029/T030). */
@RunWith(AndroidJUnit4.class)
public class OperationProtocolTest {
    private static final String OPERATION_ID = "37000000-0000-4000-8000-0000000000a1";
    private static final String WORK_REF = "37000000-0000-4000-8000-0000000000f1";
    private static final String RESULT_REF = "37000000-0000-4000-8000-0000000000b1";
    private static final String ITEM_ID = "37000000-0000-4000-8000-000000000051";

    /** The server's status view: identical fields for sale and return operations. */
    private static JSONObject statusView(String kind) throws Exception {
        return new JSONObject()
            .put("operationId", OPERATION_ID)
            .put("kind", kind)
            .put("workRef", WORK_REF)
            .put("revision", 2)
            .put("generation", 1)
            .put("state", "committed")
            .put("resultRef", RESULT_REF)
            .put("paymentAttemptId", JSONObject.NULL)
            .put("createdAt", "2026-12-28T10:00:00.000Z")
            .put("updatedAt", "2026-12-28T10:00:05.000Z");
    }

    private static void assertRejected(Action action, JSONObject data) throws Exception {
        try {
            OperationProtocol.validatedResponse(action, data);
            fail("Expected INVALID_RESPONSE for " + action);
        } catch (Failure failure) {
            assertEquals(0, failure.status);
            assertEquals("INVALID_RESPONSE", failure.code);
        }
    }

    @Test
    public void acceptsReturnStatusOnlyForReturnOperations() throws Exception {
        JSObject accepted = OperationProtocol.validatedResponse(Action.RETURN_STATUS, statusView("return"));
        assertEquals("return", accepted.getString("kind"));
        assertEquals(OPERATION_ID, accepted.getString("operationId"));
        assertEquals(RESULT_REF, accepted.getString("resultRef"));
        assertEquals("committed", accepted.getString("state"));

        assertRejected(Action.RETURN_STATUS, statusView("sale"));
    }

    @Test
    public void acceptsSaleStatusOnlyForSaleOperations() throws Exception {
        JSObject accepted = OperationProtocol.validatedResponse(Action.OPERATION_STATUS, statusView("sale"));
        assertEquals("sale", accepted.getString("kind"));

        assertRejected(Action.OPERATION_STATUS, statusView("return"));
    }

    @Test
    public void acceptsTheMultiFieldConfirmResponse() throws Exception {
        JSONObject receipt = new JSONObject()
            .put("saleId", RESULT_REF)
            .put("receiptNo", "DEMO-37000000")
            .put("total", "1.500")
            .put("payment", "simulated")
            .put("lines", new JSONArray().put(new JSONObject()
                .put("itemId", ITEM_ID)
                .put("name", "Demo Water")
                .put("quantity", 1)
                .put("price", "1.500")
                .put("subtotal", "1.500")));
        JSONObject confirm = new JSONObject()
            .put("operationId", OPERATION_ID)
            .put("state", "committed")
            .put("revision", 1)
            .put("generation", 1)
            .put("resultRef", RESULT_REF)
            .put("receipt", receipt)
            .put("tenders", new JSONArray().put(new JSONObject()
                .put("method", "cash")
                .put("amount", "2.000")
                .put("change", "0.500")))
            .put("cashKept", "1.500")
            .put("change", "0.500")
            .put("outputIntent", new JSONObject()
                .put("kind", "receipt")
                .put("documentId", RESULT_REF)
                .put("revision", 1)
                .put("state", "unclaimed")
                .put("created", true))
            .put("settledAttempt", JSONObject.NULL);

        JSObject accepted = OperationProtocol.validatedResponse(Action.OPERATION_CONFIRM, confirm);
        assertEquals("committed", accepted.getString("state"));
        assertEquals(RESULT_REF, accepted.getString("resultRef"));
        assertEquals("1.500", accepted.getString("cashKept"));
        assertEquals("0.500", accepted.getString("change"));
        assertEquals(1, accepted.getJSONArray("tenders").length());
        assertEquals("2.000", accepted.getJSONArray("tenders").getJSONObject(0).getString("amount"));
        assertEquals("0.500", accepted.getJSONArray("tenders").getJSONObject(0).getString("change"));
    }
}
