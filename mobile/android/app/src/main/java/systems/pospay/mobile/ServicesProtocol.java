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
 * Services contract (037-E2 T034/T035): bounded inputs in, validated
 * projections out over the single /api/mobile/services route. Amounts are KWD
 * decimal strings with exactly three fractional digits; quantities, counts and
 * versions are integers; hours is a positive number (fractional allowed);
 * every record reference is a UUID. Replies are the raw method result — no
 * wrapper — and known fields are re-validated here before any result reaches
 * the page. Unknown reply fields are tolerated on purpose: the ledger stamps
 * records it owns with bookkeeping fields the client never reads, and
 * rejecting the whole workspace over them would blind it.
 */
final class ServicesProtocol {
    private static final Pattern MONEY = Pattern.compile("[0-9]{1,6}\\.[0-9]{3}");
    private static final Pattern DATE = Pattern.compile("[0-9]{4}-[0-9]{2}-[0-9]{2}");
    private static final Pattern TIME = Pattern.compile("([01][0-9]|2[0-3]):[0-5][0-9]");
    private static final int MAX_ROWS = 500;
    private static final int MAX_LINES = 50;
    private static final int MAX_QUANTITY = 999;
    private static final int MAX_PERFORMERS = 10;
    private static final int MAX_SHARE = 10000;
    private static final int MAX_TEXT = 500;
    private static final int MAX_NAME = 200;
    private static final int MAX_MAKE = 100;
    private static final int MAX_VIN = 64;
    private static final int MAX_PLATE = 32;
    private static final int MAX_ORDER_NO = 32;
    private static final int MAX_STAMP = 35;
    private static final int MAX_HOURS = 1000;
    private static final int MAX_ATTEMPT = 100;

    private ServicesProtocol() {}

    /** Validates the plugin input and returns a body holding exactly the contract fields. */
    static JSONObject input(Action action, JSONObject in) {
        try {
            switch (action) {
                case SERVICES_APPOINTMENT_CREATE: return appointmentCreateInput(in);
                case SERVICES_APPOINTMENT_UPDATE: return appointmentUpdateInput(in);
                case SERVICES_APPOINTMENT_STATUS: {
                    if (!fields(in, "appointmentId", "expectedVersion", "action")
                        || !hasId(in, "appointmentId") || !count(in.opt("expectedVersion"), 1_000_000_000L, 1)) return null;
                    String actionName = in.optString("action", "");
                    if (!"confirm".equals(actionName) && !"arrive".equals(actionName) && !"complete".equals(actionName)
                        && !"cancel".equals(actionName) && !"no_show".equals(actionName)) return null;
                    return new JSONObject().put("appointmentId", in.optString("appointmentId"))
                        .put("expectedVersion", in.optLong("expectedVersion")).put("action", actionName);
                }
                case SERVICES_SERVICE_INVOICE: return serviceInvoiceInput(in);
                case SERVICES_PRODUCT_SALE: return productSaleInput(in);
                case SERVICES_WORK_ORDER_CREATE: return workOrderCreateInput(in);
                case SERVICES_WORK_ORDER_UPDATE: {
                    if (!fields(in, "workOrderId", "expectedUpdatedAt", "status") || !hasId(in, "workOrderId")
                        || !stamp(in.opt("expectedUpdatedAt"))) return null;
                    if (!orderStatus(in.opt("status"))) return null;
                    return new JSONObject().put("workOrderId", in.optString("workOrderId"))
                        .put("expectedUpdatedAt", in.optString("expectedUpdatedAt"))
                        .put("status", in.optString("status"));
                }
                case SERVICES_WORK_ORDER_INVOICE: {
                    if (!fields(in, "workOrderId", "expectedUpdatedAt") || !hasId(in, "workOrderId")
                        || !stamp(in.opt("expectedUpdatedAt"))) return null;
                    return new JSONObject().put("workOrderId", in.optString("workOrderId"))
                        .put("expectedUpdatedAt", in.optString("expectedUpdatedAt"));
                }
                case SERVICES_VEHICLE_CREATE: return vehicleCreateInput(in);
                case SERVICES_VEHICLE_UPDATE: return vehicleUpdateInput(in);
                case SERVICES_VEHICLE_SALE: {
                    if (!fields(in, "vehicleInventoryId", "customerId", "askingPrice", "attemptId")
                        || !hasId(in, "vehicleInventoryId") || !hasId(in, "customerId")
                        || !money(in.opt("askingPrice"))) return null;
                    Object attempt = in.opt("attemptId");
                    if (!(attempt instanceof String) || ((String) attempt).isEmpty()
                        || ((String) attempt).length() > MAX_ATTEMPT
                        || ((String) attempt).chars().anyMatch(Character::isISOControl)) return null;
                    return new JSONObject().put("vehicleInventoryId", in.optString("vehicleInventoryId"))
                        .put("customerId", in.optString("customerId"))
                        .put("askingPrice", in.optString("askingPrice"))
                        .put("attemptId", attempt);
                }
                default:
                    return in.length() == 0 ? in : null;
            }
        } catch (JSONException malformed) {
            return null;
        }
    }

    private static JSONObject appointmentCreateInput(JSONObject in) throws JSONException {
        if (!fields(in, "customerId", "staffUserId", "serviceItemIds", "scheduledDate", "scheduledTime")
            || !hasId(in, "customerId") || !hasId(in, "staffUserId")
            || !date(in.opt("scheduledDate")) || !time(in.opt("scheduledTime"))) return null;
        JSONArray services = in.optJSONArray("serviceItemIds");
        if (services == null || services.length() == 0 || services.length() > MAX_LINES) return null;
        JSONArray clean = new JSONArray();
        for (int i = 0; i < services.length(); i++) {
            if (!hasId(services, i)) return null;
            clean.put(services.optString(i));
        }
        return new JSONObject().put("customerId", in.optString("customerId"))
            .put("staffUserId", in.optString("staffUserId")).put("serviceItemIds", clean)
            .put("scheduledDate", in.optString("scheduledDate")).put("scheduledTime", in.optString("scheduledTime"));
    }

    private static JSONObject appointmentUpdateInput(JSONObject in) throws JSONException {
        if (!fields(in, "appointmentId", "expectedVersion") || !hasId(in, "appointmentId")
            || !count(in.opt("expectedVersion"), 1_000_000_000L, 1)) return null;
        JSONObject body = new JSONObject().put("appointmentId", in.optString("appointmentId"))
            .put("expectedVersion", in.optLong("expectedVersion"));
        if (in.has("staffUserId")) {
            if (!hasId(in, "staffUserId")) return null;
            body.put("staffUserId", in.optString("staffUserId"));
        }
        if (in.has("serviceItemIds")) {
            JSONArray services = in.optJSONArray("serviceItemIds");
            if (services == null || services.length() == 0 || services.length() > MAX_LINES) return null;
            JSONArray clean = new JSONArray();
            for (int i = 0; i < services.length(); i++) {
                if (!hasId(services, i)) return null;
                clean.put(services.optString(i));
            }
            body.put("serviceItemIds", clean);
        }
        if (in.has("scheduledDate")) {
            if (!date(in.opt("scheduledDate"))) return null;
            body.put("scheduledDate", in.optString("scheduledDate"));
        }
        if (in.has("scheduledTime")) {
            if (!time(in.opt("scheduledTime"))) return null;
            body.put("scheduledTime", in.optString("scheduledTime"));
        }
        return body;
    }

    private static JSONObject serviceInvoiceInput(JSONObject in) throws JSONException {
        if (!fields(in, "appointmentId", "lines") || !hasId(in, "appointmentId")) return null;
        JSONArray lines = in.optJSONArray("lines");
        if (lines == null || lines.length() == 0 || lines.length() > MAX_LINES) return null;
        JSONArray clean = new JSONArray();
        for (int i = 0; i < lines.length(); i++) {
            JSONObject line = lines.optJSONObject(i);
            if (line == null || !fields(line, "itemId", "quantity") || !hasId(line, "itemId")
                || !count(line.opt("quantity"), MAX_QUANTITY, 1)) return null;
            JSONObject bodyLine = new JSONObject().put("itemId", line.optString("itemId"))
                .put("quantity", line.optLong("quantity"));
            if (line.has("performers")) {
                JSONArray performers = line.optJSONArray("performers");
                if (performers == null || performers.length() == 0 || performers.length() > MAX_PERFORMERS) return null;
                JSONArray cleanPerformers = new JSONArray();
                for (int j = 0; j < performers.length(); j++) {
                    JSONObject performer = performers.optJSONObject(j);
                    if (performer == null || !fields(performer, "userId", "shareBps") || !hasId(performer, "userId")
                        || !count(performer.opt("shareBps"), MAX_SHARE, 1)) return null;
                    cleanPerformers.put(new JSONObject().put("userId", performer.optString("userId"))
                        .put("shareBps", performer.optLong("shareBps")));
                }
                bodyLine.put("performers", cleanPerformers);
            }
            clean.put(bodyLine);
        }
        return new JSONObject().put("appointmentId", in.optString("appointmentId")).put("lines", clean);
    }

    private static JSONObject productSaleInput(JSONObject in) throws JSONException {
        if (!fields(in, "lines")) return null;
        if (in.has("customerId")) {
            if (!hasId(in, "customerId")) return null;
        }
        JSONArray lines = in.optJSONArray("lines");
        if (lines == null || lines.length() == 0 || lines.length() > MAX_LINES) return null;
        JSONArray clean = new JSONArray();
        for (int i = 0; i < lines.length(); i++) {
            JSONObject line = lines.optJSONObject(i);
            if (line == null || !fields(line, "itemId", "quantity") || !hasId(line, "itemId")
                || !count(line.opt("quantity"), MAX_QUANTITY, 1)) return null;
            clean.put(new JSONObject().put("itemId", line.optString("itemId")).put("quantity", line.optLong("quantity")));
        }
        JSONObject body = new JSONObject().put("lines", clean);
        if (in.has("customerId")) body.put("customerId", in.optString("customerId"));
        return body;
    }

    private static JSONObject workOrderCreateInput(JSONObject in) throws JSONException {
        if (!fields(in, "customerId", "vehicleId", "odometerIn") || !hasId(in, "customerId") || !hasId(in, "vehicleId")
            || !count(in.opt("odometerIn"), 10_000_000L, 1)) return null;
        JSONObject body = new JSONObject().put("customerId", in.optString("customerId"))
            .put("vehicleId", in.optString("vehicleId")).put("odometerIn", in.optLong("odometerIn"));
        if (in.has("complaint")) {
            if (!text(in.opt("complaint"), MAX_TEXT, true)) return null;
            body.put("complaint", in.optString("complaint"));
        }
        JSONArray services = in.optJSONArray("services");
        JSONArray parts = in.optJSONArray("parts");
        int serviceCount = services == null ? 0 : services.length();
        int partCount = parts == null ? 0 : parts.length();
        if (serviceCount > MAX_LINES || partCount > MAX_LINES || (serviceCount == 0 && partCount == 0)) return null;
        if (services != null) {
            JSONArray clean = new JSONArray();
            for (int i = 0; i < services.length(); i++) {
                JSONObject line = services.optJSONObject(i);
                if (line == null || !fields(line, "description", "hours", "rate")
                    || !text(line.opt("description"), MAX_TEXT, false) || !hours(line.opt("hours"))
                    || !money(line.opt("rate"))) return null;
                clean.put(new JSONObject().put("description", line.optString("description"))
                    .put("hours", line.optDouble("hours")).put("rate", line.optString("rate")));
            }
            body.put("services", clean);
        }
        if (parts != null) {
            JSONArray clean = new JSONArray();
            for (int i = 0; i < parts.length(); i++) {
                JSONObject line = parts.optJSONObject(i);
                if (line == null || !fields(line, "itemId", "quantity", "unitPrice") || !hasId(line, "itemId")
                    || !count(line.opt("quantity"), MAX_QUANTITY, 1) || !money(line.opt("unitPrice"))) return null;
                clean.put(new JSONObject().put("itemId", line.optString("itemId"))
                    .put("quantity", line.optLong("quantity")).put("unitPrice", line.optString("unitPrice")));
            }
            body.put("parts", clean);
        }
        return body;
    }

    private static JSONObject vehicleCreateInput(JSONObject in) throws JSONException {
        if (!fields(in, "customerId", "make", "model", "year") || !hasId(in, "customerId")
            || !text(in.opt("make"), MAX_MAKE, false) || !text(in.opt("model"), MAX_MAKE, false)
            || !count(in.opt("year"), 2100L, 1900)) return null;
        JSONObject body = new JSONObject().put("customerId", in.optString("customerId"))
            .put("make", in.optString("make")).put("model", in.optString("model"))
            .put("year", in.optInt("year"));
        if (in.has("vin")) {
            if (!text(in.opt("vin"), MAX_VIN, true)) return null;
            body.put("vin", in.optString("vin"));
        }
        if (in.has("licensePlate")) {
            if (!text(in.opt("licensePlate"), MAX_PLATE, true)) return null;
            body.put("licensePlate", in.optString("licensePlate"));
        }
        return body;
    }

    private static JSONObject vehicleUpdateInput(JSONObject in) throws JSONException {
        if (!fields(in, "vehicleId", "expectedUpdatedAt") || !hasId(in, "vehicleId")
            || !stamp(in.opt("expectedUpdatedAt"))) return null;
        JSONObject body = new JSONObject().put("vehicleId", in.optString("vehicleId"))
            .put("expectedUpdatedAt", in.optString("expectedUpdatedAt"));
        if (in.has("make")) {
            if (!text(in.opt("make"), MAX_MAKE, false)) return null;
            body.put("make", in.optString("make"));
        }
        if (in.has("model")) {
            if (!text(in.opt("model"), MAX_MAKE, false)) return null;
            body.put("model", in.optString("model"));
        }
        if (in.has("year")) {
            if (!count(in.opt("year"), 2100L, 1900)) return null;
            body.put("year", in.optInt("year"));
        }
        if (in.has("vin")) {
            if (!text(in.opt("vin"), MAX_VIN, true)) return null;
            body.put("vin", in.optString("vin"));
        }
        if (in.has("licensePlate")) {
            if (!text(in.opt("licensePlate"), MAX_PLATE, true)) return null;
            body.put("licensePlate", in.optString("licensePlate"));
        }
        return body;
    }

    static JSObject response(Action action, JSONObject data) throws JSONException, MobileTransport.Failure {
        boolean valid;
        switch (action) {
            case SERVICES_STATE: valid = state(data); break;
            case SERVICES_APPOINTMENT_CREATE:
            case SERVICES_APPOINTMENT_UPDATE:
            case SERVICES_APPOINTMENT_STATUS: valid = appointment(data); break;
            case SERVICES_SERVICE_INVOICE: valid = sale(data) && hasId(data, "appointmentId")
                && lines(data.optJSONArray("lines"), true); break;
            case SERVICES_PRODUCT_SALE: valid = sale(data) && lines(data.optJSONArray("lines"), false); break;
            case SERVICES_WORK_ORDER_CREATE:
            case SERVICES_WORK_ORDER_UPDATE: valid = workOrder(data); break;
            case SERVICES_WORK_ORDER_INVOICE: valid = sale(data) && hasId(data, "workOrderId"); break;
            case SERVICES_VEHICLE_CREATE:
            case SERVICES_VEHICLE_UPDATE: valid = vehicle(data); break;
            case SERVICES_VEHICLE_SALE: valid = sale(data) && hasId(data, "vehicleInventoryId")
                && hasId(data, "customerId"); break;
            default: valid = false;
        }
        if (!valid) throw new MobileTransport.Failure(0, "INVALID_RESPONSE");
        return JSObject.fromJSONObject(data);
    }

    private static boolean state(JSONObject data) {
        if (!fields(data, "businessType", "permissions", "appointments", "services", "staff", "products",
            "customers", "workOrders", "vehicles", "vehicleInventory")) return false;
        String type = data.optString("businessType", "");
        if (!"salon".equals(type) && !"auto_service".equals(type) && !"dealership".equals(type)) return false;
        JSONObject permissions = data.optJSONObject("permissions");
        if (permissions == null || !fields(permissions, "manageServiceAppointments", "manageWorkOrders",
            "createSales", "manageVehicles")) return false;
        for (String field : new String[] {"manageServiceAppointments", "manageWorkOrders", "createSales", "manageVehicles"}) {
            if (!(permissions.opt(field) instanceof Boolean)) return false;
        }
        JSONArray appointments = data.optJSONArray("appointments");
        if (appointments == null || appointments.length() > MAX_ROWS) return false;
        for (int i = 0; i < appointments.length(); i++) {
            if (!appointment(appointments.optJSONObject(i))) return false;
        }
        JSONArray services = data.optJSONArray("services");
        if (services == null || services.length() > MAX_ROWS) return false;
        for (int i = 0; i < services.length(); i++) {
            JSONObject service = services.optJSONObject(i);
            if (service == null || !fields(service, "id", "name", "price", "durationMinutes")
                || !hasId(service, "id") || !label(service.opt("name"), MAX_NAME)
                || !money(service.opt("price")) || !count(service.opt("durationMinutes"), 1440L, 1)) return false;
        }
        JSONArray staff = data.optJSONArray("staff");
        if (staff == null || staff.length() > MAX_ROWS) return false;
        for (int i = 0; i < staff.length(); i++) {
            JSONObject member = staff.optJSONObject(i);
            if (member == null || !fields(member, "id", "name") || !hasId(member, "id")
                || !label(member.opt("name"), MAX_NAME)) return false;
        }
        if (!products(data.optJSONArray("products"))) return false;
        JSONArray customers = data.optJSONArray("customers");
        if (customers == null || customers.length() > MAX_ROWS) return false;
        for (int i = 0; i < customers.length(); i++) {
            JSONObject customer = customers.optJSONObject(i);
            if (customer == null || !fields(customer, "id", "name") || !hasId(customer, "id")
                || !label(customer.opt("name"), MAX_NAME)) return false;
        }
        JSONArray workOrders = data.optJSONArray("workOrders");
        if (workOrders == null || workOrders.length() > MAX_ROWS) return false;
        for (int i = 0; i < workOrders.length(); i++) {
            if (!workOrder(workOrders.optJSONObject(i))) return false;
        }
        JSONArray vehicles = data.optJSONArray("vehicles");
        if (vehicles == null || vehicles.length() > MAX_ROWS) return false;
        for (int i = 0; i < vehicles.length(); i++) {
            if (!vehicle(vehicles.optJSONObject(i))) return false;
        }
        JSONArray inventory = data.optJSONArray("vehicleInventory");
        if (inventory == null || inventory.length() > MAX_ROWS) return false;
        for (int i = 0; i < inventory.length(); i++) {
            if (!inventoryVehicle(inventory.optJSONObject(i))) return false;
        }
        return true;
    }

    private static boolean products(JSONArray products) {
        if (products == null || products.length() > MAX_ROWS) return false;
        for (int i = 0; i < products.length(); i++) {
            JSONObject product = products.optJSONObject(i);
            if (product == null || !fields(product, "id", "name", "price", "stock") || !hasId(product, "id")
                || !label(product.opt("name"), MAX_NAME) || !money(product.opt("price"))
                || !count(product.opt("stock"), 1_000_000L, 0)) return false;
        }
        return true;
    }

    private static boolean appointment(JSONObject appointment) {
        if (appointment == null || !fields(appointment, "appointmentId", "version", "status", "customerId",
            "customerName", "staffUserId", "performerName", "scheduledDate", "scheduledTime",
            "serviceItemIds", "serviceNames")) return false;
        if (!hasId(appointment, "appointmentId") || !count(appointment.opt("version"), 1_000_000_000L, 1)
            || !status(appointment.opt("status")) || !hasId(appointment, "customerId")            || !label(appointment.opt("customerName"), MAX_NAME) || !hasId(appointment, "staffUserId")
            || !label(appointment.opt("performerName"), MAX_NAME) || !date(appointment.opt("scheduledDate"))
            || !time(appointment.opt("scheduledTime"))) return false;
        JSONArray services = appointment.optJSONArray("serviceItemIds");
        JSONArray names = appointment.optJSONArray("serviceNames");
        if (services == null || names == null || services.length() == 0 || services.length() > MAX_LINES
            || services.length() != names.length()) return false;
        for (int i = 0; i < services.length(); i++) {
            if (!hasId(services, i) || !label(names.opt(i), MAX_NAME)) return false;
        }
        return true;
    }

    private static boolean workOrder(JSONObject order) {
        if (order == null || !fields(order, "workOrderId", "orderNo", "status", "customerId", "customerName",
            "vehicleId", "vehicleName", "odometerIn", "complaint", "services", "parts", "total", "updatedAt")) {
            return false;
        }
        if (!hasId(order, "workOrderId") || !label(order.opt("orderNo"), MAX_ORDER_NO)
            || !orderStatus(order.opt("status")) || !hasId(order, "customerId")
            || !label(order.opt("customerName"), MAX_NAME) || !hasId(order, "vehicleId")
            || !label(order.opt("vehicleName"), MAX_NAME) || !count(order.opt("odometerIn"), 10_000_000L, 1)
            || !text(order.opt("complaint"), MAX_TEXT, true) || !money(order.opt("total"))
            || !stamp(order.opt("updatedAt"))) return false;
        JSONArray services = order.optJSONArray("services");
        if (services == null || services.length() > MAX_LINES) return false;
        for (int i = 0; i < services.length(); i++) {
            JSONObject line = services.optJSONObject(i);
            if (line == null || !fields(line, "description", "hours", "rate", "subtotal")
                || !text(line.opt("description"), MAX_TEXT, false) || !hours(line.opt("hours"))
                || !money(line.opt("rate")) || !money(line.opt("subtotal"))) return false;
        }
        JSONArray parts = order.optJSONArray("parts");
        if (parts == null || parts.length() > MAX_LINES) return false;
        for (int i = 0; i < parts.length(); i++) {
            JSONObject line = parts.optJSONObject(i);
            if (line == null || !fields(line, "itemId", "name", "quantity", "unitPrice", "subtotal")
                || !hasId(line, "itemId") || !label(line.opt("name"), MAX_NAME)
                || !count(line.opt("quantity"), MAX_QUANTITY, 1) || !money(line.opt("unitPrice"))
                || !money(line.opt("subtotal"))) return false;
        }
        if (order.has("invoiceId") && !hasId(order, "invoiceId")) return false;
        return true;
    }

    private static boolean vehicle(JSONObject vehicle) {
        if (vehicle == null || !fields(vehicle, "vehicleId", "customerId", "customerName", "make", "model", "year",
            "vin", "licensePlate", "updatedAt")) return false;
        return hasId(vehicle, "vehicleId") && hasId(vehicle, "customerId")
            && label(vehicle.opt("customerName"), MAX_NAME) && text(vehicle.opt("make"), MAX_MAKE, false)
            && text(vehicle.opt("model"), MAX_MAKE, false) && count(vehicle.opt("year"), 2100L, 1900)
            && text(vehicle.opt("vin"), MAX_VIN, true) && text(vehicle.opt("licensePlate"), MAX_PLATE, true)
            && stamp(vehicle.opt("updatedAt"));
    }

    private static boolean inventoryVehicle(JSONObject vehicle) {
        if (vehicle == null || !fields(vehicle, "vehicleInventoryId", "stockNo", "vin", "make", "model", "year",
            "askingPrice", "status", "updatedAt")) return false;
        return hasId(vehicle, "vehicleInventoryId") && label(vehicle.opt("stockNo"), MAX_ORDER_NO)
            && text(vehicle.opt("vin"), MAX_VIN, true) && text(vehicle.opt("make"), MAX_MAKE, false)
            && text(vehicle.opt("model"), MAX_MAKE, false) && count(vehicle.opt("year"), 2100L, 1900)
            && money(vehicle.opt("askingPrice"))
            && ("available".equals(vehicle.opt("status")) || "sold".equals(vehicle.opt("status")))
            && stamp(vehicle.opt("updatedAt"));
    }

    private static boolean sale(JSONObject data) {
        if (data == null || !fields(data, "saleId", "invoiceNo", "total", "payment")) return false;
        return hasId(data, "saleId") && label(data.opt("invoiceNo"), MAX_ORDER_NO)
            && money(data.opt("total")) && "simulated".equals(data.opt("payment"));
    }

    /** Validates invoice sale lines; withPerformers requires the performer share per line. */
    private static boolean lines(JSONArray lines, boolean withPerformers) {
        if (lines == null || lines.length() == 0 || lines.length() > MAX_LINES) return false;
        for (int i = 0; i < lines.length(); i++) {
            JSONObject line = lines.optJSONObject(i);
            if (line == null || !fields(line, "itemId", "name", "quantity", "price", "subtotal")
                || !hasId(line, "itemId") || !label(line.opt("name"), MAX_NAME)
                || !count(line.opt("quantity"), MAX_QUANTITY, 1) || !money(line.opt("price"))
                || !money(line.opt("subtotal"))) return false;
            if (withPerformers) {
                JSONArray performers = line.optJSONArray("performers");
                if (performers == null || performers.length() > MAX_PERFORMERS) return false;
                for (int j = 0; j < performers.length(); j++) {
                    JSONObject performer = performers.optJSONObject(j);
                    if (performer == null || !fields(performer, "userId", "name", "shareBps")
                        || !hasId(performer, "userId") || !label(performer.opt("name"), MAX_NAME)
                        || !count(performer.opt("shareBps"), MAX_SHARE, 1)) return false;
                }
            } else if (line.has("performers")) {
                JSONArray performers = line.optJSONArray("performers");
                if (performers == null || performers.length() > MAX_PERFORMERS) return false;
                for (int j = 0; j < performers.length(); j++) {
                    JSONObject performer = performers.optJSONObject(j);
                    if (performer == null || !fields(performer, "userId", "name", "shareBps")
                        || !hasId(performer, "userId") || !label(performer.opt("name"), MAX_NAME)
                        || !count(performer.opt("shareBps"), MAX_SHARE, 1)) return false;
                }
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

    private static boolean date(Object value) {
        return value instanceof String && DATE.matcher((String) value).matches();
    }

    private static boolean time(Object value) {
        return value instanceof String && TIME.matcher((String) value).matches();
    }

    private static boolean status(Object value) {
        return "scheduled".equals(value) || "confirmed".equals(value) || "arrived".equals(value)
            || "completed".equals(value) || "cancelled".equals(value) || "no_show".equals(value);
    }

    private static boolean orderStatus(Object value) {
        return "draft".equals(value) || "confirmed".equals(value) || "in_progress".equals(value)
            || "completed".equals(value) || "invoiced".equals(value) || "cancelled".equals(value);
    }

    private static boolean hours(Object value) {
        if (!(value instanceof Number)) return false;
        double number = ((Number) value).doubleValue();
        return Double.isFinite(number) && number > 0 && number <= MAX_HOURS;
    }

    private static boolean count(Object value, long max, long min) {
        if (!(value instanceof Integer) && !(value instanceof Long)) return false;
        long number = ((Number) value).longValue();
        return number >= min && number <= max;
    }

    private static boolean text(Object value, int max, boolean allowEmpty) {
        if (!(value instanceof String)) return false;
        String candidate = (String) value;
        if (candidate.length() > max) return false;
        for (int i = 0; i < candidate.length(); i++) {
            if (Character.isISOControl(candidate.charAt(i))) return false;
        }
        return allowEmpty || !candidate.trim().isEmpty();
    }

    private static boolean label(Object value, int max) {
        return value instanceof String && !((String) value).trim().isEmpty() && ((String) value).length() <= max
            && ((String) value).chars().noneMatch(Character::isISOControl);
    }

    private static boolean stamp(Object value) {
        return label(value, MAX_STAMP);
    }
}
