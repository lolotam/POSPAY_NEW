package systems.pospay.mobile;

import com.getcapacitor.JSObject;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Set;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import systems.pospay.mobile.MobileTransport.Action;

/**
 * Daily management contract (037-F T038–T040): the fourteen versioned actions
 * state/teamUpdate/report/invoice/itemCreate/itemUpdate/stockCount/stockAdjust/
 * stockTransfer/customerCreate/customerUpdate/statement/collect/outcome over
 * the single /api/mobile/management route, validated against the T036 fixture
 * contract. Inputs are strict: only the exact contract keys pass, so an
 * unknown key such as a credit limit or blocked flag is INVALID_REQUEST and
 * nothing else is sent. Money is a KWD string with exactly three fractional
 * digits; quantities, counts and revisions are integers; every record
 * reference is a UUID. A stock write and a collection are operations: the
 * request carries the operationId and, on the confirm call, reviewedRevision;
 * repeating the same confirm returns the same committed result, and a lost
 * confirm reply is never retried implicitly. Replies are the raw method
 * result — no wrapper — and known fields are re-validated here before any
 * result reaches the page; unknown reply fields are tolerated on purpose: the
 * service stamps records it owns with bookkeeping fields the client never
 * reads, and rejecting the whole workspace over them would blind it.
 */
final class ManagementProtocol {
    private static final Pattern MONEY = Pattern.compile("-?[0-9]{1,6}\\.[0-9]{3}");
    private static final Pattern POSITIVE_MONEY = Pattern.compile("[0-9]{1,6}\\.[0-9]{3}");
    private static final Pattern DATE = Pattern.compile("[0-9]{4}-[0-9]{2}-[0-9]{2}");
    private static final Pattern PHONE = Pattern.compile("[0-9+()\\-.\\s]{7,30}");
    private static final int MAX_ROWS = 500;
    private static final int MAX_LINES = 200;
    private static final int MAX_BRANCH_IDS = 50;
    private static final int MAX_QUANTITY = 1_000_000;
    private static final int MAX_STOCK = 2_000_000_000;
    private static final int MAX_REVISION = 1_000_000_000;
    private static final int MAX_NAME = 200;
    private static final int MAX_ITEM_NAME = 100;
    private static final int MAX_CUSTOMER_NAME = 255;
    private static final int MAX_SKU = 40;
    private static final int MAX_TEXT = 500;
    private static final int MAX_ORDER_NO = 32;
    private static final int MAX_STAMP = 35;
    private static final int MAX_ROLE = 40;
    private static final int MAX_METHOD = 20;
    private static final int MAX_PHONE = 30;

    /** The four operation kinds whose frozen terms and stored results differ. */
    private enum Kind { COUNT, ADJUST, TRANSFER, COLLECT }

    private ManagementProtocol() {}

    /** Validates the plugin input and returns a body holding exactly the contract fields. */
    static JSONObject input(Action action, JSONObject in) {
        try {
            switch (action) {
                case MANAGEMENT_STATE: return in.length() == 0 ? new JSONObject() : null;
                case MANAGEMENT_TEAM_UPDATE: return teamUpdateInput(in);
                case MANAGEMENT_REPORT: return reportInput(in);
                case MANAGEMENT_INVOICE: return invoiceInput(in);
                case MANAGEMENT_ITEM_CREATE: return itemCreateInput(in);
                case MANAGEMENT_ITEM_UPDATE: return itemUpdateInput(in);
                case MANAGEMENT_STOCK_COUNT: return stockCountInput(in);
                case MANAGEMENT_STOCK_ADJUST: return stockAdjustInput(in);
                case MANAGEMENT_STOCK_TRANSFER: return stockTransferInput(in);
                case MANAGEMENT_CUSTOMER_CREATE: return customerCreateInput(in);
                case MANAGEMENT_CUSTOMER_UPDATE: return customerUpdateInput(in);
                case MANAGEMENT_STATEMENT: return statementInput(in);
                case MANAGEMENT_COLLECT: return collectInput(in);
                case MANAGEMENT_OUTCOME: return outcomeInput(in);
                default: return null;
            }
        } catch (JSONException malformed) {
            return null;
        }
    }

    private static JSONObject teamUpdateInput(JSONObject in) throws JSONException {
        if (!keys(in, new String[] {"staffUserId", "expectedVersion", "role", "branchIds"}, null)
            || !hasId(in, "staffUserId") || !count(in.opt("expectedVersion"), MAX_REVISION, 1)
            || !role(in.opt("role"))) return null;
        JSONArray branchIds = branchIds(in.opt("branchIds"));
        if (branchIds == null) return null;
        return new JSONObject().put("staffUserId", in.optString("staffUserId"))
            .put("expectedVersion", in.optLong("expectedVersion")).put("role", in.optString("role"))
            .put("branchIds", branchIds);
    }

    private static JSONObject reportInput(JSONObject in) throws JSONException {
        if (!keys(in, new String[] {"kind", "date", "branchId"}, null) || !hasId(in, "branchId")
            || !date(in.opt("date"))) return null;
        String kind = in.optString("kind", "");
        if (!"sales".equals(kind) && !"shifts".equals(kind)) return null;
        return new JSONObject().put("kind", kind).put("date", in.optString("date"))
            .put("branchId", in.optString("branchId"));
    }

    private static JSONObject invoiceInput(JSONObject in) throws JSONException {
        if (!keys(in, new String[] {"saleId"}, null) || !hasId(in, "saleId")) return null;
        return new JSONObject().put("saleId", in.optString("saleId"));
    }

    private static JSONObject itemCreateInput(JSONObject in) throws JSONException {
        if (!keys(in, new String[] {"name", "sellingPrice"}, new String[] {"sku"})
            || !text(in.opt("name"), MAX_ITEM_NAME) || !positiveMoney(in.opt("sellingPrice"))) return null;
        JSONObject body = new JSONObject().put("name", in.optString("name"))
            .put("sellingPrice", in.optString("sellingPrice"));
        if (in.has("sku")) {
            if (!boundedText(in.opt("sku"), MAX_SKU)) return null;
            body.put("sku", in.optString("sku"));
        }
        return body;
    }

    private static JSONObject itemUpdateInput(JSONObject in) throws JSONException {
        if (!keys(in, new String[] {"itemId", "expectedUpdatedAt"}, new String[] {"name", "sellingPrice"})
            || !hasId(in, "itemId") || !stamp(in.opt("expectedUpdatedAt"))
            || (!in.has("name") && !in.has("sellingPrice"))) return null;
        JSONObject body = new JSONObject().put("itemId", in.optString("itemId"))
            .put("expectedUpdatedAt", in.optString("expectedUpdatedAt"));
        if (in.has("name")) {
            if (!text(in.opt("name"), MAX_ITEM_NAME)) return null;
            body.put("name", in.optString("name"));
        }
        if (in.has("sellingPrice")) {
            if (!positiveMoney(in.opt("sellingPrice"))) return null;
            body.put("sellingPrice", in.optString("sellingPrice"));
        }
        return body;
    }

    private static JSONObject stockCountInput(JSONObject in) throws JSONException {
        if (!keys(in, new String[] {"operationId", "warehouseId", "itemId", "countedQuantity"}, new String[] {"reviewedRevision"})
            || !hasId(in, "operationId") || !hasId(in, "warehouseId") || !hasId(in, "itemId")
            || !count(in.opt("countedQuantity"), MAX_QUANTITY, 0)) return null;
        JSONObject body = new JSONObject().put("operationId", in.optString("operationId"))
            .put("warehouseId", in.optString("warehouseId")).put("itemId", in.optString("itemId"))
            .put("countedQuantity", in.optLong("countedQuantity"));
        return withRevision(in, body);
    }

    private static JSONObject stockAdjustInput(JSONObject in) throws JSONException {
        if (!keys(in, new String[] {"operationId", "warehouseId", "itemId", "newQuantity"}, new String[] {"reason", "reviewedRevision"})
            || !hasId(in, "operationId") || !hasId(in, "warehouseId") || !hasId(in, "itemId")
            || !count(in.opt("newQuantity"), MAX_QUANTITY, 0)) return null;
        JSONObject body = new JSONObject().put("operationId", in.optString("operationId"))
            .put("warehouseId", in.optString("warehouseId")).put("itemId", in.optString("itemId"))
            .put("newQuantity", in.optLong("newQuantity"));
        if (in.has("reason")) {
            if (!boundedText(in.opt("reason"), MAX_TEXT)) return null;
            body.put("reason", in.optString("reason"));
        }
        return withRevision(in, body);
    }

    private static JSONObject stockTransferInput(JSONObject in) throws JSONException {
        if (!keys(in, new String[] {"operationId", "fromWarehouseId", "toWarehouseId", "itemId", "quantity"}, new String[] {"reviewedRevision"})
            || !hasId(in, "operationId") || !hasId(in, "fromWarehouseId") || !hasId(in, "toWarehouseId")
            || !hasId(in, "itemId") || !count(in.opt("quantity"), MAX_QUANTITY, 1)
            || in.optString("fromWarehouseId").equals(in.optString("toWarehouseId"))) return null;
        JSONObject body = new JSONObject().put("operationId", in.optString("operationId"))
            .put("fromWarehouseId", in.optString("fromWarehouseId"))
            .put("toWarehouseId", in.optString("toWarehouseId")).put("itemId", in.optString("itemId"))
            .put("quantity", in.optLong("quantity"));
        return withRevision(in, body);
    }

    private static JSONObject customerCreateInput(JSONObject in) throws JSONException {
        if (!keys(in, new String[] {"name"}, new String[] {"phone"})
            || !text(in.opt("name"), MAX_CUSTOMER_NAME)) return null;
        JSONObject body = new JSONObject().put("name", in.optString("name"));
        if (in.has("phone")) {
            if (!phone(in.opt("phone"))) return null;
            body.put("phone", in.optString("phone"));
        }
        return body;
    }

    private static JSONObject customerUpdateInput(JSONObject in) throws JSONException {
        if (!keys(in, new String[] {"customerId", "expectedUpdatedAt"}, new String[] {"name", "phone"})
            || !hasId(in, "customerId") || !stamp(in.opt("expectedUpdatedAt"))
            || (!in.has("name") && !in.has("phone"))) return null;
        JSONObject body = new JSONObject().put("customerId", in.optString("customerId"))
            .put("expectedUpdatedAt", in.optString("expectedUpdatedAt"));
        if (in.has("name")) {
            if (!text(in.opt("name"), MAX_CUSTOMER_NAME)) return null;
            body.put("name", in.optString("name"));
        }
        if (in.has("phone")) {
            if (!phone(in.opt("phone"))) return null;
            body.put("phone", in.optString("phone"));
        }
        return body;
    }

    private static JSONObject statementInput(JSONObject in) throws JSONException {
        if (!keys(in, new String[] {"customerId"}, null) || !hasId(in, "customerId")) return null;
        return new JSONObject().put("customerId", in.optString("customerId"));
    }

    private static JSONObject collectInput(JSONObject in) throws JSONException {
        if (!keys(in, new String[] {"operationId", "customerId", "invoiceId", "amount", "method"}, new String[] {"reviewedRevision"})
            || !hasId(in, "operationId") || !hasId(in, "customerId") || !hasId(in, "invoiceId")
            || !positiveAmount(in.opt("amount")) || !tender(in.opt("method"))) return null;
        JSONObject body = new JSONObject().put("operationId", in.optString("operationId"))
            .put("customerId", in.optString("customerId")).put("invoiceId", in.optString("invoiceId"))
            .put("amount", in.optString("amount")).put("method", in.optString("method"));
        return withRevision(in, body);
    }

    private static JSONObject outcomeInput(JSONObject in) throws JSONException {
        if (!keys(in, new String[] {"operationId"}, null) || !hasId(in, "operationId")) return null;
        return new JSONObject().put("operationId", in.optString("operationId"));
    }

    /** Attaches the confirm revision when present; a null result refuses the whole body. */
    private static JSONObject withRevision(JSONObject in, JSONObject body) throws JSONException {
        if (!in.has("reviewedRevision")) return body;
        if (!count(in.opt("reviewedRevision"), MAX_REVISION, 1)) return null;
        return body.put("reviewedRevision", in.optLong("reviewedRevision"));
    }

    /** Validates a branch-scope array: one to fifty UUID references. */
    private static JSONArray branchIds(Object value) throws JSONException {
        if (!(value instanceof JSONArray)) return null;
        JSONArray array = (JSONArray) value;
        if (array.length() == 0 || array.length() > MAX_BRANCH_IDS) return null;
        JSONArray clean = new JSONArray();
        for (int i = 0; i < array.length(); i++) {
            if (!id(array.opt(i))) return null;
            clean.put(array.optString(i));
        }
        return clean;
    }

    static JSObject response(Action action, JSONObject data) throws JSONException, MobileTransport.Failure {
        boolean valid;
        switch (action) {
            case MANAGEMENT_STATE: valid = state(data); break;
            case MANAGEMENT_TEAM_UPDATE: valid = staffMember(data); break;
            case MANAGEMENT_REPORT: valid = report(data); break;
            case MANAGEMENT_INVOICE: valid = invoice(data); break;
            case MANAGEMENT_ITEM_CREATE:
            case MANAGEMENT_ITEM_UPDATE: valid = item(data); break;
            case MANAGEMENT_STOCK_COUNT: valid = envelope(data, Kind.COUNT); break;
            case MANAGEMENT_STOCK_ADJUST: valid = envelope(data, Kind.ADJUST); break;
            case MANAGEMENT_STOCK_TRANSFER: valid = envelope(data, Kind.TRANSFER); break;
            case MANAGEMENT_COLLECT: valid = envelope(data, Kind.COLLECT); break;
            case MANAGEMENT_CUSTOMER_CREATE:
            case MANAGEMENT_CUSTOMER_UPDATE: valid = customer(data); break;
            case MANAGEMENT_STATEMENT: valid = statement(data); break;
            case MANAGEMENT_OUTCOME: valid = outcome(data); break;
            default: valid = false;
        }
        if (!valid) throw new MobileTransport.Failure(0, "INVALID_RESPONSE");
        return JSObject.fromJSONObject(data);
    }

    private static boolean state(JSONObject data) {
        if (!fields(data, "permissions", "branches", "assignableRoles")) return false;
        JSONObject permissions = data.optJSONObject("permissions");
        if (permissions == null) return false;
        for (String name : new String[] {"manageUsers", "viewReports", "managePOS", "manageItems",
            "manageInventory", "manageCustomers", "createSales"}) {
            if (!(permissions.opt(name) instanceof Boolean)) return false;
        }
        if (!branches(data.optJSONArray("branches")) || !roleNames(data.optJSONArray("assignableRoles"))) return false;
        if (permissions.optBoolean("manageUsers")
            && (!rolePreviews(data.optJSONArray("roles")) || !staffList(data.optJSONArray("staff")))) return false;
        if (permissions.optBoolean("manageItems") && !itemList(data.optJSONArray("items"))) return false;
        if (permissions.optBoolean("manageInventory")
            && (!warehouseList(data.optJSONArray("warehouses")) || !balanceList(data.optJSONArray("balances")))) return false;
        if (permissions.optBoolean("manageCustomers") && !customerList(data.optJSONArray("customers"))) return false;
        return true;
    }

    private static boolean branches(JSONArray array) {
        if (array == null || array.length() > MAX_ROWS) return false;
        for (int i = 0; i < array.length(); i++) {
            JSONObject branch = array.optJSONObject(i);
            if (branch == null || !fields(branch, "id", "name") || !hasId(branch, "id")
                || !label(branch.opt("name"), MAX_NAME)) return false;
        }
        return true;
    }

    private static boolean roleNames(JSONArray array) {
        if (array == null || array.length() > MAX_ROLE) return false;
        for (int i = 0; i < array.length(); i++) {
            if (!role(array.opt(i))) return false;
        }
        return true;
    }

    private static boolean rolePreviews(JSONArray array) {
        if (array == null || array.length() > MAX_ROLE) return false;
        for (int i = 0; i < array.length(); i++) {
            JSONObject preview = array.optJSONObject(i);
            if (preview == null || !fields(preview, "role", "permissions") || !role(preview.opt("role"))
                || !roleNames(preview.optJSONArray("permissions"))) return false;
        }
        return true;
    }

    private static boolean staffList(JSONArray array) {
        if (array == null || array.length() > MAX_ROWS) return false;
        for (int i = 0; i < array.length(); i++) {
            if (!staffMember(array.optJSONObject(i))) return false;
        }
        return true;
    }

    private static boolean staffMember(JSONObject member) {
        if (member == null || !fields(member, "userId", "name", "role", "branchIds", "version", "editable")
            || !hasId(member, "userId") || !label(member.opt("name"), MAX_NAME) || !role(member.opt("role"))
            || !branchIdsList(member.optJSONArray("branchIds")) || !count(member.opt("version"), MAX_REVISION, 1)
            || !(member.opt("editable") instanceof Boolean)) return false;
        return true;
    }

    private static boolean branchIdsList(JSONArray array) {
        if (array == null || array.length() > MAX_BRANCH_IDS) return false;
        for (int i = 0; i < array.length(); i++) {
            if (!hasId(array, i)) return false;
        }
        return true;
    }

    private static boolean itemList(JSONArray array) {
        if (array == null || array.length() > MAX_ROWS) return false;
        for (int i = 0; i < array.length(); i++) {
            if (!item(array.optJSONObject(i))) return false;
        }
        return true;
    }

    private static boolean item(JSONObject item) {
        if (item == null || !fields(item, "itemId", "name", "sku", "sellingPrice", "updatedAt")
            || !hasId(item, "itemId") || !label(item.opt("name"), MAX_ITEM_NAME)
            || !boundedText(item.opt("sku"), MAX_SKU) || !positiveMoney(item.opt("sellingPrice"))
            || !stamp(item.opt("updatedAt"))) return false;
        return true;
    }

    private static boolean warehouseList(JSONArray array) {
        if (array == null || array.length() > MAX_ROWS) return false;
        for (int i = 0; i < array.length(); i++) {
            JSONObject warehouse = array.optJSONObject(i);
            if (warehouse == null || !fields(warehouse, "warehouseId", "name", "branchId", "branchName")
                || !hasId(warehouse, "warehouseId") || !label(warehouse.opt("name"), MAX_NAME)
                || !hasId(warehouse, "branchId") || !label(warehouse.opt("branchName"), MAX_NAME)) return false;
        }
        return true;
    }

    private static boolean balanceList(JSONArray array) {
        if (array == null || array.length() > MAX_ROWS) return false;
        for (int i = 0; i < array.length(); i++) {
            JSONObject balance = array.optJSONObject(i);
            if (balance == null || !fields(balance, "warehouseId", "itemId", "quantity")
                || !hasId(balance, "warehouseId") || !hasId(balance, "itemId")
                || !count(balance.opt("quantity"), MAX_STOCK, 0)) return false;
        }
        return true;
    }

    private static boolean customerList(JSONArray array) {
        if (array == null || array.length() > MAX_ROWS) return false;
        for (int i = 0; i < array.length(); i++) {
            if (!customer(array.optJSONObject(i))) return false;
        }
        return true;
    }

    private static boolean customer(JSONObject customer) {
        if (customer == null || !fields(customer, "customerId", "name", "phone", "balance", "advances", "updatedAt")
            || !hasId(customer, "customerId") || !label(customer.opt("name"), MAX_CUSTOMER_NAME)
            || !boundedText(customer.opt("phone"), MAX_PHONE) || !money(customer.opt("balance"))
            || !money(customer.opt("advances")) || !stamp(customer.opt("updatedAt"))) return false;
        return true;
    }

    private static boolean report(JSONObject data) {
        if (!fields(data, "kind", "date", "branchId", "branchName") || !hasId(data, "branchId")
            || !date(data.opt("date")) || !label(data.opt("branchName"), MAX_NAME)) return false;
        String kind = data.optString("kind", "");
        if ("sales".equals(kind)) {
            return fields(data, "invoices", "count", "total")
                && invoiceRows(data.optJSONArray("invoices"))
                && count(data.opt("count"), MAX_ROWS, 0)
                && money(data.opt("total"));
        }
        if ("shifts".equals(kind)) {
            return fields(data, "shifts", "totalExpected", "totalCounted")
                && shiftRows(data.optJSONArray("shifts"))
                && money(data.opt("totalExpected")) && money(data.opt("totalCounted"));
        }
        return false;
    }

    private static boolean invoiceRows(JSONArray array) {
        if (array == null || array.length() > MAX_ROWS) return false;
        for (int i = 0; i < array.length(); i++) {
            JSONObject row = array.optJSONObject(i);
            if (row == null || !fields(row, "saleId", "invoiceNo", "date", "customerId", "customerName",
                "branchId", "branchName", "total", "paid", "due") || !hasId(row, "saleId")
                || !label(row.opt("invoiceNo"), MAX_ORDER_NO) || !date(row.opt("date"))
                || !hasId(row, "customerId") || !label(row.opt("customerName"), MAX_CUSTOMER_NAME)
                || !hasId(row, "branchId") || !label(row.opt("branchName"), MAX_NAME)
                || !money(row.opt("total")) || !money(row.opt("paid")) || !money(row.opt("due"))) return false;
        }
        return true;
    }

    private static boolean shiftRows(JSONArray array) {
        if (array == null || array.length() > MAX_ROWS) return false;
        for (int i = 0; i < array.length(); i++) {
            JSONObject shift = array.optJSONObject(i);
            if (shift == null || !fields(shift, "shiftId", "branchId", "branchName", "cashierName",
                "openingCash", "expectedCash", "countedCash", "variance", "status")
                || !hasId(shift, "shiftId") || !hasId(shift, "branchId")
                || !label(shift.opt("branchName"), MAX_NAME) || !label(shift.opt("cashierName"), MAX_NAME)
                || !money(shift.opt("openingCash")) || !money(shift.opt("expectedCash"))
                || !money(shift.opt("countedCash")) || !money(shift.opt("variance"))
                || (!"open".equals(shift.opt("status")) && !"closed".equals(shift.opt("status")))) return false;
        }
        return true;
    }

    private static boolean invoice(JSONObject data) {
        if (!fields(data, "saleId", "invoiceNo", "date", "branchId", "branchName", "customerId",
            "customerName", "lines", "total", "payments") || !hasId(data, "saleId")
            || !label(data.opt("invoiceNo"), MAX_ORDER_NO) || !date(data.opt("date"))
            || !hasId(data, "branchId") || !label(data.opt("branchName"), MAX_NAME)
            || !hasId(data, "customerId") || !label(data.opt("customerName"), MAX_CUSTOMER_NAME)
            || !money(data.opt("total"))) return false;
        JSONArray lines = data.optJSONArray("lines");
        if (lines == null || lines.length() > MAX_LINES) return false;
        for (int i = 0; i < lines.length(); i++) {
            JSONObject line = lines.optJSONObject(i);
            if (line == null || !fields(line, "itemId", "name", "quantity", "price", "subtotal")
                || !hasId(line, "itemId") || !label(line.opt("name"), MAX_ITEM_NAME)
                || !count(line.opt("quantity"), MAX_QUANTITY, 1) || !positiveMoney(line.opt("price"))
                || !money(line.opt("subtotal"))) return false;
        }
        JSONArray payments = data.optJSONArray("payments");
        if (payments == null || payments.length() > MAX_LINES) return false;
        for (int i = 0; i < payments.length(); i++) {
            JSONObject payment = payments.optJSONObject(i);
            if (payment == null || !fields(payment, "method", "amount")
                || !label(payment.opt("method"), MAX_METHOD) || !money(payment.opt("amount"))) return false;
        }
        return true;
    }

    private static boolean envelope(JSONObject data, Kind kind) {
        if (!fields(data, "operationId", "state", "revision") || !hasId(data, "operationId")
            || !operationState(data.opt("state")) || !count(data.opt("revision"), MAX_REVISION, 1)) return false;
        if ("committed".equals(data.optString("state"))) {
            return fields(data, "result") && result(data.optJSONObject("result"), kind);
        }
        return fields(data, "terms") && terms(data.optJSONObject("terms"), kind);
    }

    private static boolean terms(JSONObject terms, Kind kind) {
        if (terms == null) return false;
        switch (kind) {
            case COUNT:
                return fields(terms, "warehouseId", "warehouseName", "itemId", "itemName", "countedQuantity", "currentQuantity")
                    && hasId(terms, "warehouseId") && label(terms.opt("warehouseName"), MAX_NAME)
                    && hasId(terms, "itemId") && label(terms.opt("itemName"), MAX_ITEM_NAME)
                    && count(terms.opt("countedQuantity"), MAX_QUANTITY, 0)
                    && count(terms.opt("currentQuantity"), MAX_STOCK, 0);
            case ADJUST:
                if (!fields(terms, "warehouseId", "warehouseName", "itemId", "itemName", "currentQuantity", "newQuantity")
                    || !hasId(terms, "warehouseId") || !label(terms.opt("warehouseName"), MAX_NAME)
                    || !hasId(terms, "itemId") || !label(terms.opt("itemName"), MAX_ITEM_NAME)
                    || !count(terms.opt("currentQuantity"), MAX_STOCK, 0)
                    || !count(terms.opt("newQuantity"), MAX_QUANTITY, 0)) return false;
                return !terms.has("reason") || text(terms.opt("reason"), MAX_TEXT);
            case TRANSFER:
                return fields(terms, "fromWarehouseId", "fromWarehouseName", "toWarehouseId", "toWarehouseName",
                    "itemId", "itemName", "quantity", "availableQuantity")
                    && hasId(terms, "fromWarehouseId") && label(terms.opt("fromWarehouseName"), MAX_NAME)
                    && hasId(terms, "toWarehouseId") && label(terms.opt("toWarehouseName"), MAX_NAME)
                    && hasId(terms, "itemId") && label(terms.opt("itemName"), MAX_ITEM_NAME)
                    && count(terms.opt("quantity"), MAX_QUANTITY, 1)
                    && count(terms.opt("availableQuantity"), MAX_STOCK, 0);
            case COLLECT:
                return fields(terms, "customerId", "customerName", "invoiceId", "invoiceNo", "remaining",
                    "amount", "method", "toAdvances")
                    && hasId(terms, "customerId") && label(terms.opt("customerName"), MAX_CUSTOMER_NAME)
                    && hasId(terms, "invoiceId") && label(terms.opt("invoiceNo"), MAX_ORDER_NO)
                    && money(terms.opt("remaining")) && positiveMoney(terms.opt("amount"))
                    && tender(terms.opt("method")) && money(terms.opt("toAdvances"));
            default:
                return false;
        }
    }

    private static boolean result(JSONObject result, Kind kind) {
        if (result == null) return false;
        switch (kind) {
            case COUNT:
                return fields(result, "countId", "countNo", "warehouseId", "warehouseName", "itemId", "itemName",
                    "currentQuantity", "countedQuantity")
                    && hasId(result, "countId") && label(result.opt("countNo"), MAX_ORDER_NO)
                    && hasId(result, "warehouseId") && label(result.opt("warehouseName"), MAX_NAME)
                    && hasId(result, "itemId") && label(result.opt("itemName"), MAX_ITEM_NAME)
                    && count(result.opt("currentQuantity"), MAX_STOCK, 0)
                    && count(result.opt("countedQuantity"), MAX_QUANTITY, 0);
            case ADJUST:
                return fields(result, "adjustmentId", "adjustmentNo", "warehouseId", "warehouseName", "itemId",
                    "itemName", "previousQuantity", "newQuantity")
                    && hasId(result, "adjustmentId") && label(result.opt("adjustmentNo"), MAX_ORDER_NO)
                    && hasId(result, "warehouseId") && label(result.opt("warehouseName"), MAX_NAME)
                    && hasId(result, "itemId") && label(result.opt("itemName"), MAX_ITEM_NAME)
                    && count(result.opt("previousQuantity"), MAX_STOCK, 0)
                    && count(result.opt("newQuantity"), MAX_QUANTITY, 0);
            case TRANSFER:
                return fields(result, "transferId", "transferNo", "fromWarehouseId", "fromWarehouseName",
                    "toWarehouseId", "toWarehouseName", "itemId", "itemName", "quantity")
                    && hasId(result, "transferId") && label(result.opt("transferNo"), MAX_ORDER_NO)
                    && hasId(result, "fromWarehouseId") && label(result.opt("fromWarehouseName"), MAX_NAME)
                    && hasId(result, "toWarehouseId") && label(result.opt("toWarehouseName"), MAX_NAME)
                    && hasId(result, "itemId") && label(result.opt("itemName"), MAX_ITEM_NAME)
                    && count(result.opt("quantity"), MAX_QUANTITY, 1);
            case COLLECT:
                return fields(result, "receiptId", "receiptNo", "customerId", "customerName", "invoiceId",
                    "invoiceNo", "branchId", "amount", "appliedAmount", "advancesAmount", "method", "collectedAt")
                    && hasId(result, "receiptId") && label(result.opt("receiptNo"), MAX_ORDER_NO)
                    && hasId(result, "customerId") && label(result.opt("customerName"), MAX_CUSTOMER_NAME)
                    && hasId(result, "invoiceId") && label(result.opt("invoiceNo"), MAX_ORDER_NO)
                    && hasId(result, "branchId") && positiveMoney(result.opt("amount"))
                    && money(result.opt("appliedAmount")) && money(result.opt("advancesAmount"))
                    && tender(result.opt("method")) && stamp(result.opt("collectedAt"));
            default:
                return false;
        }
    }

    private static boolean statement(JSONObject data) {
        if (!fields(data, "customerId", "customerName", "phone", "balance", "advances", "rows")
            || !hasId(data, "customerId") || !label(data.opt("customerName"), MAX_CUSTOMER_NAME)
            || !boundedText(data.opt("phone"), MAX_PHONE) || !money(data.opt("balance"))
            || !money(data.opt("advances"))) return false;
        JSONArray rows = data.optJSONArray("rows");
        if (rows == null || rows.length() > MAX_ROWS) return false;
        for (int i = 0; i < rows.length(); i++) {
            JSONObject row = rows.optJSONObject(i);
            if (row == null || !fields(row, "invoiceId", "invoiceNo", "date", "branchId", "branchName",
                "total", "paid", "due") || !hasId(row, "invoiceId") || !label(row.opt("invoiceNo"), MAX_ORDER_NO)
                || !date(row.opt("date")) || !hasId(row, "branchId") || !label(row.opt("branchName"), MAX_NAME)
                || !money(row.opt("total")) || !money(row.opt("paid")) || !money(row.opt("due"))) return false;
        }
        return true;
    }

    private static boolean outcome(JSONObject data) {
        if (!fields(data, "operationId", "kind", "state", "revision") || !hasId(data, "operationId")
            || !operationKind(data.opt("kind")) || !operationState(data.opt("state"))
            || !count(data.opt("revision"), MAX_REVISION, 1)) return false;
        Kind kind = kindOf(data.optString("kind", ""));
        if (data.has("terms") && !terms(data.optJSONObject("terms"), kind)) return false;
        if (data.has("result") && !result(data.optJSONObject("result"), kind)) return false;
        if (data.has("resultRef") && !label(data.opt("resultRef"), MAX_ORDER_NO)) return false;
        return true;
    }

    private static Kind kindOf(String kind) {
        switch (kind) {
            case "stockCount": return Kind.COUNT;
            case "stockAdjust": return Kind.ADJUST;
            case "stockTransfer": return Kind.TRANSFER;
            case "collect": return Kind.COLLECT;
            default: throw new IllegalArgumentException("Not a management operation kind");
        }
    }

    private static boolean operationKind(Object value) {
        return "stockCount".equals(value) || "stockAdjust".equals(value)
            || "stockTransfer".equals(value) || "collect".equals(value);
    }

    private static boolean operationState(Object value) {
        return "reserved".equals(value) || "in_progress".equals(value) || "committed".equals(value)
            || "closed_no_effect".equals(value) || "manual_review".equals(value);
    }

    private static boolean keys(JSONObject in, String[] required, String[] optional) {
        Set<String> permitted = new HashSet<>();
        for (String field : required) {
            if (!in.has(field)) return false;
            permitted.add(field);
        }
        if (optional != null) {
            for (String field : optional) permitted.add(field);
        }
        for (Iterator<String> iterator = in.keys(); iterator.hasNext();) {
            if (!permitted.contains(iterator.next())) return false;
        }
        return true;
    }

    /** Requires every named field of the reply object to be present. */
    private static boolean fields(JSONObject data, String... specification) {
        for (String field : specification) {
            if (!data.has(field)) return false;
        }
        return true;
    }

    private static boolean id(Object value) {
        return value instanceof String && MobilePolicy.uuid((String) value) != null;
    }

    private static boolean hasId(JSONObject data, String key) {
        return id(data.opt(key));
    }

    private static boolean hasId(JSONArray array, int index) {
        return id(array.opt(index));
    }

    private static boolean money(Object value) {
        return value instanceof String && MONEY.matcher((String) value).matches();
    }

    private static boolean positiveMoney(Object value) {
        return value instanceof String && POSITIVE_MONEY.matcher((String) value).matches();
    }

    /** A positive money string whose mills are above zero, so 0.000 is refused. */
    private static boolean positiveAmount(Object value) {
        if (!positiveMoney(value)) return false;
        String text = (String) value;
        for (int i = 0; i < text.length(); i++) {
            char digit = text.charAt(i);
            if (digit != '0' && digit != '.') return true;
        }
        return false;
    }

    private static boolean date(Object value) {
        return value instanceof String && DATE.matcher((String) value).matches();
    }

    private static boolean phone(Object value) {
        if (!(value instanceof String)) return false;
        String candidate = ((String) value).trim();
        return candidate.isEmpty() || PHONE.matcher(candidate).matches();
    }

    private static boolean tender(Object value) {
        return "cash".equals(value) || "knet".equals(value) || "card".equals(value);
    }

    private static boolean role(Object value) {
        return label(value, MAX_ROLE);
    }

    private static boolean count(Object value, long max, long min) {
        if (!(value instanceof Integer) && !(value instanceof Long)) return false;
        long number = ((Number) value).longValue();
        return number >= min && number <= max;
    }

    private static boolean text(Object value, int max) {
        if (!(value instanceof String)) return false;
        String candidate = (String) value;
        return !candidate.trim().isEmpty() && candidate.trim().length() <= max;
    }

    /** A string whose trimmed form may be empty but is bounded and control-free. */
    private static boolean boundedText(Object value, int max) {
        if (!(value instanceof String)) return false;
        String candidate = (String) value;
        return candidate.length() <= max && candidate.chars().noneMatch(Character::isISOControl);
    }

    private static boolean label(Object value, int max) {
        return value instanceof String && !((String) value).trim().isEmpty() && ((String) value).length() <= max
            && ((String) value).chars().noneMatch(Character::isISOControl);
    }

    private static boolean stamp(Object value) {
        return label(value, MAX_STAMP);
    }
}
