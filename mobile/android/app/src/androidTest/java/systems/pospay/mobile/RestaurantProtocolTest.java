package systems.pospay.mobile;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.fail;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import com.getcapacitor.JSObject;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import systems.pospay.mobile.MobileTransport.Action;
import systems.pospay.mobile.MobileTransport.Failure;

/** Contract checks of the native restaurant protocol validators (037-E1 T033). */
@RunWith(AndroidJUnit4.class)
public class RestaurantProtocolTest {
    private static final String ORDER_ID = "37000000-0000-4000-8000-00000000a001";
    private static final String ITEM_ID = "37000000-0000-4000-8000-00000000a002";
    private static final String TABLE_ID = "37000000-0000-4000-8000-00000000a003";
    private static final String TICKET_ID = "37000000-0000-4000-8000-00000000a004";
    private static final String STATION_ID = "37000000-0000-4000-8000-00000000a005";

    /** The transport reads JSON numbers as Long, so the validator must accept Long integral counts. */
    private static JSONObject createInput(Object quantity) throws Exception {
        return new JSONObject()
            .put("orderType", "dine_in")
            .put("tableId", TABLE_ID)
            .put("items", new JSONArray().put(new JSONObject()
                .put("itemId", ITEM_ID)
                .put("quantity", quantity)));
    }

    private static void assertRejectedInput(Action action, JSONObject input) {
        assertNull(action + " input must be rejected", RestaurantProtocol.input(action, input));
    }

    private static void assertRejectedResponse(Action action, JSONObject data) throws Exception {
        try {
            RestaurantProtocol.response(action, data);
            fail("Expected INVALID_RESPONSE for " + action);
        } catch (Failure failure) {
            assertEquals(0, failure.status);
            assertEquals("INVALID_RESPONSE", failure.code);
        }
    }

    private static JSONObject orderItem(Object quantity) throws Exception {
        return new JSONObject()
            .put("itemId", ITEM_ID)
            .put("name", "Burger")
            .put("quantity", quantity)
            .put("price", "3.500")
            .put("subtotal", "3.500")
            .put("stationId", STATION_ID)
            .put("stationName", "Grill");
    }

    private static JSONObject orderWith(Object quantity, Object split) throws Exception {
        return new JSONObject()
            .put("orderId", ORDER_ID)
            .put("orderNo", "ORD-0001")
            .put("orderType", "dine_in")
            .put("status", "open")
            .put("items", new JSONArray().put(orderItem(quantity)))
            .put("total", "3.500")
            .put("kitchen", new JSONArray())
            .put("split", split);
    }

    @Test
    public void acceptsLongParsedQuantitiesAndPartCounts() throws Exception {
        JSONObject created = RestaurantProtocol.input(Action.RESTAURANT_ORDER_CREATE, createInput(2L));
        assertNotNull("orderCreate must accept a Long quantity", created);
        assertEquals(2, created.getJSONArray("items").getJSONObject(0).getInt("quantity"));

        JSONObject split = RestaurantProtocol.input(Action.RESTAURANT_SPLIT, new JSONObject()
            .put("orderId", ORDER_ID)
            .put("mode", "equal")
            .put("partCount", 3L));
        assertNotNull("splitOrder must accept a Long partCount", split);
        assertEquals(3, split.getInt("partCount"));

        JSONArray parts = new JSONArray()
            .put(new JSONObject().put("partNo", 1L).put("total", "1.167"))
            .put(new JSONObject().put("partNo", 2L).put("total", "1.167"))
            .put(new JSONObject().put("partNo", 3L).put("total", "1.166"));
        JSONObject splitView = new JSONObject()
            .put("mode", "equal")
            .put("partCount", 3L)
            .put("parts", parts);
        JSObject accepted = RestaurantProtocol.response(Action.RESTAURANT_ORDER_CREATE,
            orderWith(1L, splitView));
        assertEquals(ORDER_ID, accepted.getString("orderId"));
    }

    @Test
    public void rejectsInvalidQuantitiesAndPartCounts() throws Exception {
        assertRejectedInput(Action.RESTAURANT_ORDER_CREATE, createInput(0L));
        assertRejectedInput(Action.RESTAURANT_ORDER_CREATE, createInput(-1L));
        assertRejectedInput(Action.RESTAURANT_ORDER_CREATE, createInput(100000L));
        assertRejectedInput(Action.RESTAURANT_ORDER_CREATE, createInput(1.5d));
        assertRejectedInput(Action.RESTAURANT_ORDER_CREATE, createInput("2"));

        for (Object partCount : new Object[]{1L, 51L, 0L, "3"}) {
            assertRejectedInput(Action.RESTAURANT_SPLIT, new JSONObject()
                .put("orderId", ORDER_ID)
                .put("mode", "equal")
                .put("partCount", partCount));
        }

        // A tableId is only a dine-in argument.
        assertRejectedInput(Action.RESTAURANT_ORDER_CREATE, new JSONObject()
            .put("orderType", "takeaway")
            .put("tableId", TABLE_ID)
            .put("items", new JSONArray().put(new JSONObject().put("itemId", ITEM_ID).put("quantity", 1L))));

        assertRejectedResponse(Action.RESTAURANT_ORDER_CREATE, orderWith(0L, JSONObject.NULL));
        assertRejectedResponse(Action.RESTAURANT_ORDER_CREATE, orderWith(100000L, JSONObject.NULL));

        JSONObject badPartCount = new JSONObject()
            .put("mode", "equal")
            .put("partCount", 51L)
            .put("parts", new JSONArray());
        assertRejectedResponse(Action.RESTAURANT_ORDER_CREATE, orderWith(1L, badPartCount));
    }

    @Test
    public void acceptsKitchenActionAndDeliveryResponses() throws Exception {
        JSObject action = RestaurantProtocol.response(Action.RESTAURANT_KITCHEN_ACTION, new JSONObject()
            .put("ticketId", TICKET_ID)
            .put("status", "ready"));
        assertEquals("ready", action.getString("status"));

        JSObject delivery = RestaurantProtocol.response(Action.RESTAURANT_DELIVERY, new JSONObject()
            .put("orderId", ORDER_ID)
            .put("deliveryStatus", "dispatched"));
        assertEquals("dispatched", delivery.getString("deliveryStatus"));

        assertRejectedResponse(Action.RESTAURANT_DELIVERY, new JSONObject()
            .put("orderId", ORDER_ID)
            .put("deliveryStatus", "pending"));
    }
}
