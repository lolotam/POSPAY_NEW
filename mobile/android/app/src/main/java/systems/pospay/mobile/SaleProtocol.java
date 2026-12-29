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
 * Demo sale contract (specs/037-pospay-mobile/contracts/mobile.md): bounded
 * inputs in, validated projections out. Amounts are KWD decimal strings with
 * exactly three fractional digits; quantities and stock are integers; every
 * record reference is a UUID. The idempotency key is never part of a body.
 * The scanner lookup (037-G FR-019) carries only the bounded barcode and
 * returns the same item projection as the state read.
 */
final class SaleProtocol {
    static final String SIMULATED = "simulated";
    private static final Pattern MONEY = Pattern.compile("[0-9]{1,6}\\.[0-9]{3}");
    private static final Pattern VARIANCE = Pattern.compile("-?[0-9]{1,6}\\.[0-9]{3}");
    private static final int MAX_LINES = 200;
    private static final int MAX_ROWS = 500;
    private static final int MAX_QUANTITY = 99999;
    private static final int MAX_STOCK = 999999999;
    private static final int MAX_BARCODE = 128;

    private SaleProtocol() {}

    /** Validates the plugin input and returns a body holding exactly the contract fields. */
    static JSONObject input(Action action, JSONObject in, String idempotencyKey) {
        try {
            switch (action) {
                case POS_OPEN:
                    if (in.length() != 1 || !money(in.opt("openingCash"))) return null;
                    return in;
                case POS_CLOSE:
                    if (!fields(in, "shiftId", "countedCash") || !id(in.opt("shiftId"))
                        || !money(in.opt("countedCash"))) return null;
                    return in;
                case POS_SALE:
                    return saleInput(in, idempotencyKey);
                case POS_LOOKUP:
                    return lookupInput(in);
                default:
                    return in.length() == 0 ? in : null;
            }
        } catch (JSONException malformed) {
            return null;
        }
    }

    /**
     * Scanner lookup (037-G FR-019): the body is only the bounded barcode,
     * stripped of control characters and trimmed, so no scanned frame or
     * device data reaches the server.
     */
    private static JSONObject lookupInput(JSONObject in) throws JSONException {
        if (in.length() != 1 || !(in.opt("barcode") instanceof String)) return null;
        String barcode = normalize((String) in.opt("barcode"));
        if (barcode.isEmpty() || barcode.length() > MAX_BARCODE) return null;
        return new JSONObject().put("barcode", barcode);
    }

    /** Removes control characters, then trims surrounding whitespace. */
    private static String normalize(String value) {
        StringBuilder clean = new StringBuilder(value.length());
        for (int i = 0; i < value.length(); i++) {
            char character = value.charAt(i);
            if (!Character.isISOControl(character)) clean.append(character);
        }
        return clean.toString().trim();
    }

    private static JSONObject saleInput(JSONObject in, String idempotencyKey) throws JSONException {
        if (!fields(in, "shiftId", "?customerId", "lines", "payment", "total") || !id(in.opt("shiftId"))
            || !optional(in, "customerId", SaleProtocol::id) || !SIMULATED.equals(in.opt("payment"))
            || !money(in.opt("total")) || idempotencyKey == null) return null;
        JSONArray lines = in.optJSONArray("lines");
        if (lines == null || lines.length() == 0 || lines.length() > MAX_LINES) return null;
        Set<Object> itemIds = new HashSet<>();
        JSONArray clean = new JSONArray();
        for (int i = 0; i < lines.length(); i++) {
            JSONObject line = lines.optJSONObject(i);
            if (line == null || !fields(line, "itemId", "quantity") || !id(line.opt("itemId"))
                || !(line.opt("quantity") instanceof Integer)) return null;
            int quantity = (Integer) line.opt("quantity");
            if (quantity < 1 || quantity > MAX_QUANTITY || !itemIds.add(line.opt("itemId"))) return null;
            clean.put(new JSONObject().put("itemId", line.optString("itemId")).put("quantity", quantity));
        }
        JSONObject body = new JSONObject();
        body.put("shiftId", in.optString("shiftId"));
        if (in.has("customerId")) body.put("customerId", in.optString("customerId"));
        body.put("lines", clean);
        body.put("payment", SIMULATED);
        body.put("total", in.optString("total"));
        return body;
    }

    static JSObject response(Action action, JSONObject data) throws JSONException, MobileTransport.Failure {
        boolean valid;
        switch (action) {
            case POS_STATE: valid = state(data); break;
            case POS_OPEN: valid = opened(data); break;
            case POS_SALE: valid = receipt(data); break;
            case POS_CLOSE: valid = closed(data); break;
            case POS_LOOKUP: valid = item(data); break;
            default: valid = false;
        }
        if (!valid) throw new MobileTransport.Failure(0, "INVALID_RESPONSE");
        return JSObject.fromJSONObject(data);
    }

    private static boolean state(JSONObject data) {
        // canProcessReturns (037-D T030): projected only when granted, so the
        // field is either absent or exactly true — anything else fails closed.
        if (!fields(data, "shift", "items", "customers", "?canProcessReturns")) return false;
        Object granted = data.opt("canProcessReturns");
        if (granted != null && !Boolean.TRUE.equals(granted)) return false;
        Object shift = data.opt("shift");
        if (!(shift == JSONObject.NULL || shiftObject(shift))) return false;
        JSONArray items = data.optJSONArray("items");
        JSONArray customers = data.optJSONArray("customers");
        if (items == null || items.length() > MAX_ROWS || customers == null || customers.length() > MAX_ROWS) return false;
        Set<Object> ids = new HashSet<>();
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.optJSONObject(i);
            if (item == null || !ids.add(item.opt("id")) || !item(item)) return false;
        }
        ids.clear();
        for (int i = 0; i < customers.length(); i++) {
            JSONObject customer = customers.optJSONObject(i);
            if (customer == null || !fields(customer, "id", "name") || !id(customer.opt("id"))
                || !ids.add(customer.opt("id")) || !label(customer.opt("name"))) return false;
        }
        return true;
    }

    private static boolean shiftObject(Object value) {
        if (!(value instanceof JSONObject)) return false;
        JSONObject shift = (JSONObject) value;
        return fields(shift, "id", "openingCash", "expectedCash") && id(shift.opt("id"))
            && money(shift.opt("openingCash")) && money(shift.opt("expectedCash"));
    }

    /** One catalog item of the current branch, identical to the state projection. */
    private static boolean item(JSONObject item) {
        return fields(item, "id", "name", "price", "stock") && id(item.opt("id"))
            && label(item.opt("name")) && money(item.opt("price")) && count(item.opt("stock"));
    }

    private static boolean opened(JSONObject data) {
        return fields(data, "id", "openingCash", "expectedCash") && id(data.opt("id"))
            && money(data.opt("openingCash")) && money(data.opt("expectedCash"));
    }

    private static boolean receipt(JSONObject data) {
        if (!fields(data, "saleId", "receiptNo", "lines", "total", "payment") || !id(data.opt("saleId"))
            || !label(data.opt("receiptNo"), 32) || !SIMULATED.equals(data.opt("payment"))
            || !money(data.opt("total"))) return false;
        JSONArray lines = data.optJSONArray("lines");
        if (lines == null || lines.length() > MAX_LINES) return false;
        for (int i = 0; i < lines.length(); i++) {
            JSONObject line = lines.optJSONObject(i);
            if (line == null || !fields(line, "itemId", "name", "quantity", "price", "subtotal")
                || !id(line.opt("itemId")) || !label(line.opt("name")) || !count(line.opt("quantity"), MAX_QUANTITY, 1)
                || !money(line.opt("price")) || !money(line.opt("subtotal"))) return false;
        }
        return true;
    }

    private static boolean closed(JSONObject data) {
        return fields(data, "expectedCash", "countedCash", "variance") && money(data.opt("expectedCash"))
            && money(data.opt("countedCash")) && variance(data.opt("variance"));
    }

    private static boolean fields(JSONObject data, String... specification) {
        Set<String> remaining = new HashSet<>();
        for (String field : specification) {
            if (field.startsWith("?")) remaining.add(field.substring(1));
            else if (!data.has(field)) return false;
            else remaining.add(field);
        }
        for (java.util.Iterator<String> keys = data.keys(); keys.hasNext();) {
            if (!remaining.contains(keys.next())) return false;
        }
        return true;
    }

    private interface Check { boolean test(Object value); }

    private static boolean optional(JSONObject data, String key, Check check) {
        return !data.has(key) || check.test(data.opt(key));
    }

    private static boolean id(Object value) { return value instanceof String && MobilePolicy.uuid((String) value) != null; }
    private static boolean money(Object value) { return value instanceof String && MONEY.matcher((String) value).matches(); }
    private static boolean variance(Object value) { return value instanceof String && VARIANCE.matcher((String) value).matches(); }

    private static boolean count(Object value) {
        return value instanceof Integer && (Integer) value >= 0 && (Integer) value <= MAX_STOCK;
    }

    private static boolean count(Object value, int max, int min) {
        return value instanceof Integer && (Integer) value >= min && (Integer) value <= max;
    }

    private static boolean label(Object value) { return label(value, 200); }

    private static boolean label(Object value, int max) {
        return value instanceof String && !((String) value).trim().isEmpty() && ((String) value).length() <= max
            && ((String) value).chars().noneMatch(Character::isISOControl);
    }
}
