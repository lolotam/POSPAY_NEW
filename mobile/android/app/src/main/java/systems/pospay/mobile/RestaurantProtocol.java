package systems.pospay.mobile;

import com.getcapacitor.JSObject;
import java.util.HashSet;
import java.util.Set;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import systems.pospay.mobile.MobileTransport.Action;

/**
 * Restaurant contract (037-E1 T033): bounded inputs in, validated projections
 * out over the single /api/mobile/restaurant route. Amounts are KWD decimal
 * strings with exactly three fractional digits; quantities and part counts
 * are integers; every record reference is a UUID. Replies are the raw method
 * result — no wrapper — and known fields are re-validated here before any
 * result reaches the page. Unknown reply fields are tolerated on purpose: the
 * branch ledger stamps sent orders with bookkeeping fields the client never
 * reads, and rejecting the whole board over them would blind the workspace.
 */
final class RestaurantProtocol {
    private static final Pattern MONEY = Pattern.compile("[0-9]{1,6}\\.[0-9]{3}");
    private static final Pattern STATUS = Pattern.compile("[a-z][a-z_]{0,23}");
    private static final int MAX_ROWS = 500;
    private static final int MAX_LINES = 200;
    private static final int MAX_QUANTITY = 99999;
    private static final int MAX_PARTS = 50;
    private static final int MAX_TEXT = 200;
    private static final int MAX_ORDER_NO = 32;
    private static final int MAX_ADDRESS = 500;
    private static final int MAX_PHONE = 20;

    private RestaurantProtocol() {}

    /** Validates the plugin input and returns a body holding exactly the contract fields. */
    static JSONObject input(Action action, JSONObject in) {
        try {
            switch (action) {
                case RESTAURANT_ORDER_CREATE: return orderCreateInput(in);
                case RESTAURANT_ORDER_SEND:
                case RESTAURANT_ORDER_STATUS:
                    if (in.length() != 1 || !id(in.opt("orderId"))) return null;
                    return in;
                case RESTAURANT_SPLIT:
                    if (!fields(in, "orderId", "mode", "partCount") || !id(in.opt("orderId"))
                        || !"equal".equals(in.opt("mode")) || !count(in.opt("partCount"), MAX_PARTS, 2)) return null;
                    return new JSONObject().put("orderId", in.optString("orderId")).put("mode", "equal")
                        .put("partCount", in.optInt("partCount"));
                case RESTAURANT_KITCHEN_ACTION:
                    if (!fields(in, "ticketId", "action") || !id(in.opt("ticketId"))) return null;
                    if (!"all_ready".equals(in.opt("action")) && !"mark_served".equals(in.opt("action"))) return null;
                    return new JSONObject().put("ticketId", in.optString("ticketId")).put("action", in.optString("action"));
                case RESTAURANT_DELIVERY:
                    if (!fields(in, "orderId", "deliveryStatus") || !id(in.opt("orderId"))) return null;
                    if (!"dispatched".equals(in.opt("deliveryStatus")) && !"delivered".equals(in.opt("deliveryStatus"))) return null;
                    return new JSONObject().put("orderId", in.optString("orderId")).put("deliveryStatus", in.optString("deliveryStatus"));
                default:
                    return in.length() == 0 ? in : null;
            }
        } catch (JSONException malformed) {
            return null;
        }
    }

    private static JSONObject orderCreateInput(JSONObject in) throws JSONException {
        Object type = in.opt("orderType");
        if (!"dine_in".equals(type) && !"takeaway".equals(type) && !"delivery".equals(type)) return null;
        JSONArray lines = in.optJSONArray("items");
        if (lines == null || lines.length() == 0 || lines.length() > MAX_LINES) return null;
        JSONArray clean = new JSONArray();
        for (int i = 0; i < lines.length(); i++) {
            JSONObject line = lines.optJSONObject(i);
            if (line == null || !fields(line, "itemId", "quantity") || !id(line.opt("itemId"))
                || !count(line.opt("quantity"), MAX_QUANTITY, 1)) return null;
            clean.put(new JSONObject().put("itemId", line.optString("itemId")).put("quantity", line.optInt("quantity")));
        }
        JSONObject body = new JSONObject()
            .put("orderType", (String) type)
            .put("items", clean);
        if (in.has("tableId")) {
            if (!"dine_in".equals(type) || !id(in.opt("tableId"))) return null;
            body.put("tableId", in.optString("tableId"));
        }
        if (in.has("deliveryAddress")) {
            Object address = in.opt("deliveryAddress");
            if (!(address instanceof String) || ((String) address).trim().isEmpty()
                || ((String) address).length() > MAX_ADDRESS) return null;
            body.put("deliveryAddress", address);
        }
        if (in.has("deliveryPhone")) {
            Object phone = in.opt("deliveryPhone");
            if (!(phone instanceof String) || ((String) phone).length() > MAX_PHONE) return null;
            body.put("deliveryPhone", phone);
        }
        return body;
    }

    static JSObject response(Action action, JSONObject data) throws JSONException, MobileTransport.Failure {
        boolean valid;
        switch (action) {
            case RESTAURANT_STATE: valid = state(data); break;
            case RESTAURANT_ORDER_CREATE:
            case RESTAURANT_ORDER_STATUS: valid = order(data); break;
            case RESTAURANT_ORDER_SEND: valid = hasId(data, "orderId") && tickets(data.optJSONArray("tickets"), false); break;
            case RESTAURANT_SPLIT: valid = split(data); break;
            case RESTAURANT_KITCHEN_STATE:
                valid = fields(data, "tickets") && tickets(data.optJSONArray("tickets"), true); break;
            case RESTAURANT_KITCHEN_ACTION:
                valid = hasId(data, "ticketId") && fields(data, "ticketId", "status")
                    && ticketStatus(data.opt("status")); break;
            case RESTAURANT_DELIVERY:
                valid = hasId(data, "orderId") && fields(data, "orderId", "deliveryStatus")
                    && ("dispatched".equals(data.opt("deliveryStatus")) || "delivered".equals(data.opt("deliveryStatus"))); break;
            default: valid = false;
        }
        if (!valid) throw new MobileTransport.Failure(0, "INVALID_RESPONSE");
        return JSObject.fromJSONObject(data);
    }

    private static boolean state(JSONObject data) {
        if (!fields(data, "station006", "orderTypes", "permissions", "tables", "menu", "openOrders")) return false;
        if (!(data.opt("station006") instanceof Boolean)) return false;
        JSONArray types = data.optJSONArray("orderTypes");
        if (types == null || types.length() > 3) return false;
        Set<Object> seen = new HashSet<>();
        for (int i = 0; i < types.length(); i++) {
            Object type = types.opt(i);
            if (!orderType(type) || !seen.add(type)) return false;
        }
        JSONObject permissions = data.optJSONObject("permissions");
        if (permissions == null || !fields(permissions, "takeOrders", "manageKitchen", "split")) return false;
        if (!(permissions.opt("takeOrders") instanceof Boolean) || !(permissions.opt("manageKitchen") instanceof Boolean)
            || !(permissions.opt("split") instanceof Boolean)) return false;
        return rows(data.optJSONArray("tables"), false) && rows(data.optJSONArray("menu"), true)
            && orders(data.optJSONArray("openOrders"));
    }

    private static boolean orders(JSONArray list) {
        if (list == null || list.length() > MAX_ROWS) return false;
        for (int i = 0; i < list.length(); i++) {
            if (!order(list.optJSONObject(i))) return false;
        }
        return true;
    }

    private static boolean order(JSONObject order) {
        if (order == null || !fields(order, "orderId", "orderNo", "orderType", "status", "items", "total", "kitchen", "split")) {
            return false;
        }
        if (!hasId(order, "orderId") || !label(order.opt("orderNo"), MAX_ORDER_NO) || !orderType(order.opt("orderType"))
            || !(order.opt("status") instanceof String && STATUS.matcher((String) order.opt("status")).matches())
            || !money(order.opt("total"))) return false;
        JSONArray items = order.optJSONArray("items");
        if (items == null || items.length() > MAX_LINES) return false;
        for (int i = 0; i < items.length(); i++) {
            JSONObject line = items.optJSONObject(i);
            if (line == null || !fields(line, "itemId", "name", "quantity", "price", "subtotal", "stationId", "stationName")
                || !hasId(line, "itemId") || !label(line.opt("name"), MAX_TEXT)
                || !count(line.opt("quantity"), MAX_QUANTITY, 1)
                || !money(line.opt("price")) || !money(line.opt("subtotal"))
                || !hasId(line, "stationId") || !label(line.opt("stationName"), MAX_TEXT)) return false;
        }
        JSONArray tickets = order.optJSONArray("kitchen");
        if (tickets == null || !tickets(tickets, false)) return false;
        Object split = order.opt("split");
        if (split == JSONObject.NULL) return true;
        return split(split instanceof JSONObject ? (JSONObject) split : null);
    }

    private static boolean split(JSONObject split) {
        if (split == null || !fields(split, "mode", "partCount", "parts") || !"equal".equals(split.opt("mode"))
            || !count(split.opt("partCount"), MAX_PARTS, 2)) return false;
        int partCount = split.optInt("partCount");
        JSONArray parts = split.optJSONArray("parts");
        if (parts == null || parts.length() != partCount) return false;
        for (int i = 0; i < parts.length(); i++) {
            JSONObject part = parts.optJSONObject(i);
            if (part == null || !fields(part, "partNo", "total") || !count(part.opt("partNo"), partCount, 1)
                || part.optInt("partNo") != i + 1 || !money(part.opt("total"))) return false;
        }
        return true;
    }

    /** Validates ticket rows; withOrderContext requires the board's order fields per row. */
    private static boolean tickets(JSONArray list, boolean withOrderContext) {
        if (list == null || list.length() > MAX_ROWS) return false;
        for (int i = 0; i < list.length(); i++) {
            JSONObject ticket = list.optJSONObject(i);
            if (ticket == null || !fields(ticket, "ticketId", "stationId", "stationName", "status", "items")
                || !hasId(ticket, "ticketId") || !hasId(ticket, "stationId")
                || !label(ticket.opt("stationName"), MAX_TEXT) || !ticketStatus(ticket.opt("status"))) return false;
            if (withOrderContext && (!hasId(ticket, "orderId") || !label(ticket.opt("orderNo"), MAX_ORDER_NO)
                || !orderType(ticket.opt("orderType")))) return false;
            JSONArray items = ticket.optJSONArray("items");
            if (items == null || items.length() > MAX_LINES) return false;
            for (int j = 0; j < items.length(); j++) {
                JSONObject item = items.optJSONObject(j);
                if (item == null || !fields(item, "itemId", "name", "quantity", "stationId", "stationName", "status")
                    || !hasId(item, "itemId") || !label(item.opt("name"), MAX_TEXT)
                    || !count(item.opt("quantity"), MAX_QUANTITY, 1)
                    || !hasId(item, "stationId") || !label(item.opt("stationName"), MAX_TEXT)
                    || !ticketStatus(item.opt("status"))) return false;
            }
        }
        return true;
    }

    private static boolean rows(JSONArray list, boolean menu) {
        if (list == null || list.length() > MAX_ROWS) return false;
        for (int i = 0; i < list.length(); i++) {
            JSONObject row = list.optJSONObject(i);
            if (row == null) return false;
            if (menu) {
                if (!fields(row, "id", "name", "price", "stationId", "stationName") || !hasId(row, "id")
                    || !label(row.opt("name"), MAX_TEXT) || !money(row.opt("price"))
                    || !hasId(row, "stationId") || !label(row.opt("stationName"), MAX_TEXT)) return false;
            } else {
                if (!fields(row, "id", "name", "status") || !hasId(row, "id") || !label(row.opt("name"), MAX_TEXT)) return false;
                if (!"available".equals(row.opt("status")) && !"occupied".equals(row.opt("status"))) return false;
            }
        }
        return true;
    }

    private static boolean fields(JSONObject data, String... specification) {
        Set<String> remaining = new HashSet<>();
        for (String field : specification) {
            if (!data.has(field)) return false;
            remaining.add(field);
        }
        return true;
    }

    private static boolean id(Object value) { return value instanceof String && MobilePolicy.uuid((String) value) != null; }

    private static boolean hasId(JSONObject data, String key) { return id(data.opt(key)); }

    private static boolean money(Object value) { return value instanceof String && MONEY.matcher((String) value).matches(); }

    private static boolean orderType(Object value) {
        return "dine_in".equals(value) || "takeaway".equals(value) || "delivery".equals(value);
    }

    private static boolean ticketStatus(Object value) {
        return "pending".equals(value) || "ready".equals(value) || "served".equals(value);
    }

    private static boolean count(Object value, int max, int min) {
        if (!(value instanceof Integer) && !(value instanceof Long)) return false;
        long number = ((Number) value).longValue();
        return number >= min && number <= max;
    }

    private static boolean label(Object value, int max) {
        return value instanceof String && !((String) value).trim().isEmpty() && ((String) value).length() <= max
            && ((String) value).chars().noneMatch(Character::isISOControl);
    }
}
