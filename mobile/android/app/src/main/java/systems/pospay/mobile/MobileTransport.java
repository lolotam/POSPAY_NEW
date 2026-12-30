package systems.pospay.mobile;

import android.util.JsonReader;
import android.util.JsonToken;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import okhttp3.Call;
import okhttp3.CookieJar;
import okhttp3.HttpUrl;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import okhttp3.ResponseBody;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class MobileTransport {
    enum Action {
        LOGIN, STATUS, READ_BRANCH, LOGOUT,
        POS_STATE("/api/mobile/pos"), POS_OPEN("/api/mobile/pos/open"),
        POS_SALE("/api/mobile/pos/sale"), POS_CLOSE("/api/mobile/pos/close"),
        POS_LOOKUP("/api/mobile/pos/lookup"),
        CONTEXT(null, true), SELECT_CONTEXT(null, true),
        REGISTER("register", false), FORGOT_PASSWORD("forgot-password", false), RESET_PASSWORD("reset-password", false),
        ELIGIBILITY("eligibility", true), CREATE_COMPANY("create-company", true), ROLES("roles", true),
        INVITE("invite", true), CONTACT("contact", true), ACCEPT_INVITE("accept-invite", false), PREFERENCES("preferences", true),
        DRAFT_BIND(true), DRAFT_QUOTE(true), DRAFT_REVIEW(true),
        OPERATION_RESERVE(OperationTag.OPERATIONS), OPERATION_DISCOVER(OperationTag.OPERATIONS),
        OPERATION_STATUS(OperationTag.OPERATIONS), OPERATION_CLOSE(OperationTag.OPERATIONS),
        OPERATION_EXTERNAL(OperationTag.OPERATIONS), OPERATION_CONFIRM(OperationTag.OPERATIONS),
        RETURN_PREVIEW(OperationTag.RETURNS), RETURN_CONFIRM(OperationTag.RETURNS),
        RETURN_STATUS(OperationTag.RETURNS),
        RESTAURANT_STATE(RestaurantTag.RESTAURANT), RESTAURANT_ORDER_CREATE(RestaurantTag.RESTAURANT),
        RESTAURANT_ORDER_SEND(RestaurantTag.RESTAURANT), RESTAURANT_ORDER_STATUS(RestaurantTag.RESTAURANT),
        RESTAURANT_SPLIT(RestaurantTag.RESTAURANT), RESTAURANT_KITCHEN_STATE(RestaurantTag.RESTAURANT),
        RESTAURANT_KITCHEN_ACTION(RestaurantTag.RESTAURANT), RESTAURANT_DELIVERY(RestaurantTag.RESTAURANT),
        SERVICES_STATE(ServicesTag.SERVICES), SERVICES_APPOINTMENT_CREATE(ServicesTag.SERVICES),
        SERVICES_APPOINTMENT_UPDATE(ServicesTag.SERVICES), SERVICES_APPOINTMENT_STATUS(ServicesTag.SERVICES),
        SERVICES_SERVICE_INVOICE(ServicesTag.SERVICES), SERVICES_PRODUCT_SALE(ServicesTag.SERVICES),
        SERVICES_WORK_ORDER_CREATE(ServicesTag.SERVICES), SERVICES_WORK_ORDER_UPDATE(ServicesTag.SERVICES),
        SERVICES_WORK_ORDER_INVOICE(ServicesTag.SERVICES), SERVICES_VEHICLE_CREATE(ServicesTag.SERVICES),
        SERVICES_VEHICLE_UPDATE(ServicesTag.SERVICES), SERVICES_VEHICLE_SALE(ServicesTag.SERVICES),
        MANAGEMENT_STATE(ManagementTag.MANAGEMENT), MANAGEMENT_TEAM_UPDATE(ManagementTag.MANAGEMENT),
        MANAGEMENT_REPORT(ManagementTag.MANAGEMENT), MANAGEMENT_INVOICE(ManagementTag.MANAGEMENT),
        MANAGEMENT_ITEM_CREATE(ManagementTag.MANAGEMENT), MANAGEMENT_ITEM_UPDATE(ManagementTag.MANAGEMENT),
        MANAGEMENT_STOCK_COUNT(ManagementTag.MANAGEMENT), MANAGEMENT_STOCK_ADJUST(ManagementTag.MANAGEMENT),
        MANAGEMENT_STOCK_TRANSFER(ManagementTag.MANAGEMENT), MANAGEMENT_CUSTOMER_CREATE(ManagementTag.MANAGEMENT),
        MANAGEMENT_CUSTOMER_UPDATE(ManagementTag.MANAGEMENT), MANAGEMENT_STATEMENT(ManagementTag.MANAGEMENT),
        MANAGEMENT_COLLECT(ManagementTag.MANAGEMENT), MANAGEMENT_OUTCOME(ManagementTag.MANAGEMENT),
        PRINT_LIST(PrintTag.PRINT), PRINT_CLAIM(PrintTag.PRINT), PRINT_OUTCOME(PrintTag.PRINT);

        /** Distinguishes the operation-protocol constructors from the draft one. */
        enum OperationTag { OPERATIONS, RETURNS }

        /** Distinguishes the restaurant-protocol constructor from the draft one. */
        enum RestaurantTag { RESTAURANT }

        /** Distinguishes the services-protocol constructor from the draft one. */
        enum ServicesTag { SERVICES }

        /** Distinguishes the management-protocol constructor from the draft one. */
        enum ManagementTag { MANAGEMENT }

        /** Distinguishes the print-protocol constructor from the draft one. */
        enum PrintTag { PRINT }

        final String accountPath;
        final boolean protectedAccount;
        final boolean accountProtocol;
        final String salePath;
        final boolean saleProtocol;
        final boolean draftProtocol;
        final boolean operationProtocol;
        final boolean restaurantProtocol;
        final boolean servicesProtocol;
        final boolean managementProtocol;
        final boolean printProtocol;

        Action() {
            this(false);
        }

        Action(boolean draftProtocol) {
            accountPath = null;
            protectedAccount = false;
            accountProtocol = false;
            salePath = null;
            saleProtocol = false;
            this.draftProtocol = draftProtocol;
            operationProtocol = false;
            restaurantProtocol = false;
            servicesProtocol = false;
            managementProtocol = false;
            printProtocol = false;
        }

        Action(OperationTag operation) {
            accountPath = null;
            protectedAccount = false;
            accountProtocol = false;
            salePath = null;
            saleProtocol = false;
            draftProtocol = false;
            operationProtocol = true;
            restaurantProtocol = false;
            servicesProtocol = false;
            managementProtocol = false;
            printProtocol = false;
        }

        Action(RestaurantTag restaurant) {
            accountPath = null;
            protectedAccount = false;
            accountProtocol = false;
            salePath = null;
            saleProtocol = false;
            draftProtocol = false;
            operationProtocol = false;
            restaurantProtocol = true;
            servicesProtocol = false;
            managementProtocol = false;
            printProtocol = false;
        }

        Action(ServicesTag services) {
            accountPath = null;
            protectedAccount = false;
            accountProtocol = false;
            salePath = null;
            saleProtocol = false;
            draftProtocol = false;
            operationProtocol = false;
            restaurantProtocol = false;
            servicesProtocol = true;
            managementProtocol = false;
            printProtocol = false;
        }

        Action(ManagementTag management) {
            accountPath = null;
            protectedAccount = false;
            accountProtocol = false;
            salePath = null;
            saleProtocol = false;
            draftProtocol = false;
            operationProtocol = false;
            restaurantProtocol = false;
            servicesProtocol = false;
            managementProtocol = true;
            printProtocol = false;
        }

        Action(PrintTag print) {
            accountPath = null;
            protectedAccount = false;
            accountProtocol = false;
            salePath = null;
            saleProtocol = false;
            draftProtocol = false;
            operationProtocol = false;
            restaurantProtocol = false;
            servicesProtocol = false;
            managementProtocol = false;
            printProtocol = true;
        }

        Action(String accountPath, boolean protectedAccount) {
            this.accountPath = accountPath;
            this.protectedAccount = protectedAccount;
            accountProtocol = true;
            salePath = null;
            saleProtocol = false;
            draftProtocol = false;
            operationProtocol = false;
            restaurantProtocol = false;
            servicesProtocol = false;
            managementProtocol = false;
            printProtocol = false;
        }

        Action(String salePath) {
            accountPath = null;
            protectedAccount = false;
            accountProtocol = false;
            this.salePath = salePath;
            saleProtocol = true;
            draftProtocol = false;
            operationProtocol = false;
            restaurantProtocol = false;
            servicesProtocol = false;
            managementProtocol = false;
            printProtocol = false;
        }

        static Action accountAction(String name) {
            for (Action action : values()) if (name.equals(action.accountPath)) return action;
            return null;
        }
    }

    private static final String SESSION = "/api/mobile/session";
    private static final String CONTEXT = "/api/mobile/context";
    private static final String ACCOUNT = "/api/mobile/account/";
    private static final String BRANCH = "/api/mobile/branch";
    private static final String DRAFTS = "/api/mobile/drafts";
    private static final String OPERATIONS = "/api/mobile/operations";
    private static final String RETURNS = "/api/mobile/returns";
    private static final String RESTAURANT = "/api/mobile/restaurant";
    private static final String SERVICES = "/api/mobile/services";
    private static final String MANAGEMENT = "/api/mobile/management";
    private static final String PRINT_JOBS = "/api/mobile/print-jobs";
    private static final String RELEASE_MANIFEST = "/api/mobile/release-manifest";
    private static final String RETURN_PREVIEW_PATH = "/api/mobile/returns/preview";
    private static final String RETURN_CONFIRM_PATH = "/api/mobile/returns/confirm";
    private static final MediaType JSON = MediaType.get("application/json");
    private static final int LIMIT = 4096;
    // A confirmed cart may carry up to 200 lines, so sale bodies get a wider bound.
    private static final int SALE_BODY_LIMIT = 16 * 1024;
    // Draft quote bodies carry the same line bound; review bodies are small.
    private static final int DRAFT_BODY_LIMIT = 16 * 1024;
    // Reserve bodies carry the same cart bound (MOBILE_OPERATION_MAX_BODY_BYTES server-side).
    private static final int OPERATION_BODY_LIMIT = 16 * 1024;
    // Restaurant bodies carry an order draft of up to 200 short lines; answers
    // are read with the shared nested limit below.
    private static final int RESTAURANT_BODY_LIMIT = 16 * 1024;
    // Services bodies carry an appointment or work order draft with at most 50
    // short lines; answers are read with the shared nested limit below.
    private static final int SERVICES_BODY_LIMIT = 16 * 1024;
    // Management bodies carry a team assignment, a report query or one stock or
    // collection operation with at most 50 branch references; answers are read
    // with the shared nested limit below.
    private static final int MANAGEMENT_BODY_LIMIT = 16 * 1024;
    // Print bodies carry only a document identity, a claim envelope or an
    // outcome state; answers are read with the nested limit and the print
    // response limit below (the claim carries the bounded server output).
    private static final int PRINT_BODY_LIMIT = 4096;
    private static final int PRINT_RESPONSE_LIMIT = 4 * 1024 * 1024;
    private static final int ACCOUNT_RESPONSE_LIMIT = 256 * 1024;
    private static final OkHttpClient CLIENT = new OkHttpClient.Builder()
        .cookieJar(CookieJar.NO_COOKIES)
        .followRedirects(false)
        .followSslRedirects(false)
        .retryOnConnectionFailure(false)
        .callTimeout(12, TimeUnit.SECONDS)
        .addNetworkInterceptor(chain -> {
            // Some HTTP statuses can trigger follow-ups even with connection retries off.
            if (!chain.request().tag(AtomicBoolean.class).compareAndSet(false, true)) throw new Failure(0, "INVALID_RESPONSE");
            return chain.proceed(chain.request());
        })
        .build();

    private MobileTransport() {}

    static Call request(Action action, String token, String first, String second) throws Failure, JSONException {
        String origin = BuildConfig.POSPAY_MOBILE_API_ORIGIN;
        if (!MobilePolicy.configured()) throw new Failure(0, "VALIDATION_UNAVAILABLE");
        if (action != Action.LOGIN && (token == null || !MobilePolicy.validToken(token))) {
            throw new Failure(401, "UNAUTHENTICATED");
        }
        HttpUrl.Builder target = HttpUrl.get(origin + (action == Action.READ_BRANCH ? BRANCH : SESSION)).newBuilder();
        Request.Builder request = new Request.Builder()
            .tag(AtomicBoolean.class, new AtomicBoolean())
            .header("X-PosPay-Mobile-Version", "1")
            .header("Cache-Control", "no-store")
            .header("Accept", "application/json");
        if (action != Action.LOGIN) request.header("Authorization", "Bearer " + token);
        switch (action) {
            case LOGIN:
                String body = new JSONObject().put("email", first).put("password", second).toString();
                if (body.getBytes(StandardCharsets.UTF_8).length > LIMIT) throw new Failure(400, "INVALID_REQUEST");
                request.post(RequestBody.create(body, JSON));
                break;
            case READ_BRANCH:
                target.addQueryParameter("tenantId", first).addQueryParameter("branchId", second);
                request.get();
                break;
            case LOGOUT:
                request.delete();
                break;
            case STATUS:
                request.get();
                break;
            default:
                throw new Failure(400, "INVALID_REQUEST");
        }
        return CLIENT.newCall(request.url(target.build()).build());
    }

    static Call accountRequest(Action action, String token, JSONObject input) throws Failure {
        if (!MobilePolicy.configured()) throw new Failure(0, "VALIDATION_UNAVAILABLE");
        if (!action.accountProtocol) throw new Failure(400, "INVALID_REQUEST");
        String path = action.accountPath == null ? CONTEXT : ACCOUNT + action.accountPath;
        Request.Builder request = new Request.Builder()
            .url(BuildConfig.POSPAY_MOBILE_API_ORIGIN + path)
            .tag(AtomicBoolean.class, new AtomicBoolean())
            .header("X-PosPay-Mobile-Version", "1")
            .header("Cache-Control", "no-store")
            .header("Accept", "application/json");
        if (action.protectedAccount) {
            if (token == null || !MobilePolicy.validToken(token)) throw new Failure(401, "UNAUTHENTICATED");
            request.header("Authorization", "Bearer " + token);
        }
        if (action == Action.CONTEXT) request.get();
        else {
            String body = input.toString();
            if (body.getBytes(StandardCharsets.UTF_8).length > LIMIT) throw new Failure(400, "INVALID_REQUEST");
            request.post(RequestBody.create(body, JSON));
        }
        return CLIENT.newCall(request.build());
    }

    /**
     * Fixed demo-sale transport: enumerated paths only, credential attached here
     * alone, and the idempotency key mapped to its header so it never enters the
     * body. Success is the direct JSON HTTP 200 response.
     */
    static Call saleRequest(Action action, String token, JSONObject input, String idempotencyKey) throws Failure {
        if (!MobilePolicy.configured()) throw new Failure(0, "VALIDATION_UNAVAILABLE");
        if (!action.saleProtocol) throw new Failure(400, "INVALID_REQUEST");
        if (token == null || !MobilePolicy.validToken(token)) throw new Failure(401, "UNAUTHENTICATED");
        Request.Builder request = new Request.Builder()
            .url(BuildConfig.POSPAY_MOBILE_API_ORIGIN + action.salePath)
            .tag(AtomicBoolean.class, new AtomicBoolean())
            .header("X-PosPay-Mobile-Version", "1")
            .header("Cache-Control", "no-store")
            .header("Accept", "application/json")
            .header("Authorization", "Bearer " + token);
        if (action == Action.POS_SALE) {
            if (idempotencyKey == null || MobilePolicy.uuid(idempotencyKey) == null) throw new Failure(400, "INVALID_REQUEST");
            request.header("Idempotency-Key", idempotencyKey);
        }
        if (action == Action.POS_STATE) request.get();
        else {
            String body = input.toString();
            if (body.getBytes(StandardCharsets.UTF_8).length > SALE_BODY_LIMIT) throw new Failure(400, "INVALID_REQUEST");
            request.post(RequestBody.create(body, JSON));
        }
        return CLIENT.newCall(request.build());
    }

    /**
     * Draft transport (037-C): enumerated /api/mobile/drafts paths only. The
     * caller builds `path` from a validated UUID; the binding and installation
     * travel inside the body and the cashier or supervisor credential rides
     * only on the Authorization header, as with the sale protocol.
     */
    static Call draftRequest(Action action, String token, String path, JSONObject input) throws Failure {
        if (!MobilePolicy.configured()) throw new Failure(0, "VALIDATION_UNAVAILABLE");
        if (!action.draftProtocol || token == null || !MobilePolicy.validToken(token)) {
            throw new Failure(401, "UNAUTHENTICATED");
        }
        Request.Builder request = new Request.Builder()
            .url(BuildConfig.POSPAY_MOBILE_API_ORIGIN + DRAFTS + path)
            .tag(AtomicBoolean.class, new AtomicBoolean())
            .header("X-PosPay-Mobile-Version", "1")
            .header("Cache-Control", "no-store")
            .header("Accept", "application/json")
            .header("Authorization", "Bearer " + token);
        String body = input.toString();
        if (body.getBytes(StandardCharsets.UTF_8).length > DRAFT_BODY_LIMIT) throw new Failure(400, "INVALID_REQUEST");
        request.post(RequestBody.create(body, JSON));
        return CLIENT.newCall(request.build());
    }

    /**
     * Operation transport (037-D T023/T024): the enumerated /api/mobile/operations
     * paths only. The path suffix is built from a validated UUID; the reserve
     * body carries the draft binding and installation, the external bodies
     * carry the native attempt identity, and the credential rides the
     * Authorization header alone. Discovery and status are GET with no body.
     */
    static Call operationRequest(Action action, String token, String operationId, JSONObject body) throws Failure {
        if (!MobilePolicy.configured()) throw new Failure(0, "VALIDATION_UNAVAILABLE");
        if (!action.operationProtocol || token == null || !MobilePolicy.validToken(token)) {
            throw new Failure(401, "UNAUTHENTICATED");
        }
        StringBuilder path = new StringBuilder();
        if (action == Action.RETURN_PREVIEW) path.append(RETURN_PREVIEW_PATH);
        else if (action == Action.RETURN_CONFIRM) path.append(RETURN_CONFIRM_PATH);
        else if (action == Action.RETURN_STATUS) path.append(RETURNS).append('/').append(operationId);
        else {
            path.append(OPERATIONS);
            if (operationId != null) path.append('/').append(operationId);
            if (action == Action.OPERATION_CLOSE) path.append("/close");
            if (action == Action.OPERATION_EXTERNAL) path.append("/external");
            if (action == Action.OPERATION_CONFIRM) path.append("/confirm");
        }
        Request.Builder request = new Request.Builder()
            .url(BuildConfig.POSPAY_MOBILE_API_ORIGIN + path)
            .tag(AtomicBoolean.class, new AtomicBoolean())
            .header("X-PosPay-Mobile-Version", "1")
            .header("Cache-Control", "no-store")
            .header("Accept", "application/json")
            .header("Authorization", "Bearer " + token);
        if (body == null) {
            request.get();
        } else {
            String payload = body.toString();
            if (payload.getBytes(StandardCharsets.UTF_8).length > OPERATION_BODY_LIMIT) {
                throw new Failure(400, "INVALID_REQUEST");
            }
            request.post(RequestBody.create(payload, JSON));
        }
        return CLIENT.newCall(request.build());
    }

    /**
     * Restaurant transport (037-E1 T033): one enumerated /api/mobile/restaurant
     * route for all eight actions. The page's method name and its remaining
     * arguments travel as { action, input } with the version header alone —
     * the version field never enters the body — and the credential rides the
     * Authorization header only. Every action is a POST, including the two
     * stateless reads, whose input is the empty object.
     */
    static Call restaurantRequest(Action action, String token, String method, JSONObject input) throws Failure {
        if (!MobilePolicy.configured()) throw new Failure(0, "VALIDATION_UNAVAILABLE");
        if (!action.restaurantProtocol || token == null || !MobilePolicy.validToken(token)) {
            throw new Failure(401, "UNAUTHENTICATED");
        }
        String payload;
        try {
            payload = new JSONObject().put("action", method).put("input", input).toString();
        } catch (JSONException malformed) {
            throw new Failure(400, "INVALID_REQUEST");
        }
        if (payload.getBytes(StandardCharsets.UTF_8).length > RESTAURANT_BODY_LIMIT) {
            throw new Failure(400, "INVALID_REQUEST");
        }
        Request.Builder request = new Request.Builder()
            .url(BuildConfig.POSPAY_MOBILE_API_ORIGIN + RESTAURANT)
            .tag(AtomicBoolean.class, new AtomicBoolean())
            .header("X-PosPay-Mobile-Version", "1")
            .header("Cache-Control", "no-store")
            .header("Accept", "application/json")
            .header("Authorization", "Bearer " + token)
            .post(RequestBody.create(payload, JSON));
        return CLIENT.newCall(request.build());
    }

    /**
     * Services transport (037-E2 T034/T035): one enumerated /api/mobile/services
     * route for all twelve actions. The page's method name and its remaining
     * arguments travel as { action, input } with the version header alone —
     * the version field never enters the body — and the credential rides the
     * Authorization header only. Every action is a POST, including the
     * stateless read, whose input is the empty object.
     */
    static Call servicesRequest(Action action, String token, String method, JSONObject input) throws Failure {
        if (!MobilePolicy.configured()) throw new Failure(0, "VALIDATION_UNAVAILABLE");
        if (!action.servicesProtocol || token == null || !MobilePolicy.validToken(token)) {
            throw new Failure(401, "UNAUTHENTICATED");
        }
        String payload;
        try {
            payload = new JSONObject().put("action", method).put("input", input).toString();
        } catch (JSONException malformed) {
            throw new Failure(400, "INVALID_REQUEST");
        }
        if (payload.getBytes(StandardCharsets.UTF_8).length > SERVICES_BODY_LIMIT) {
            throw new Failure(400, "INVALID_REQUEST");
        }
        Request.Builder request = new Request.Builder()
            .url(BuildConfig.POSPAY_MOBILE_API_ORIGIN + SERVICES)
            .tag(AtomicBoolean.class, new AtomicBoolean())
            .header("X-PosPay-Mobile-Version", "1")
            .header("Cache-Control", "no-store")
            .header("Accept", "application/json")
            .header("Authorization", "Bearer " + token)
            .post(RequestBody.create(payload, JSON));
        return CLIENT.newCall(request.build());
    }

    /**
     * Management transport (037-F T038–T040): one enumerated /api/mobile/management
     * route for all fourteen actions. The page's method name and its remaining
     * arguments travel as { action, input } with the version header alone —
     * the version field never enters the body — and the credential rides the
     * Authorization header only. Every action is a POST, including the stateless
     * reads, whose input is the empty object. A confirm repeats the same input
     * fields plus the reviewed revision inside the body, so a lost reply is
     * never retried implicitly: the page reads the operation outcome instead.
     */
    static Call managementRequest(Action action, String token, String method, JSONObject input) throws Failure {
        if (!MobilePolicy.configured()) throw new Failure(0, "VALIDATION_UNAVAILABLE");
        if (!action.managementProtocol || token == null || !MobilePolicy.validToken(token)) {
            throw new Failure(401, "UNAUTHENTICATED");
        }
        String payload;
        try {
            payload = new JSONObject().put("action", method).put("input", input).toString();
        } catch (JSONException malformed) {
            throw new Failure(400, "INVALID_REQUEST");
        }
        if (payload.getBytes(StandardCharsets.UTF_8).length > MANAGEMENT_BODY_LIMIT) {
            throw new Failure(400, "INVALID_REQUEST");
        }
        Request.Builder request = new Request.Builder()
            .url(BuildConfig.POSPAY_MOBILE_API_ORIGIN + MANAGEMENT)
            .tag(AtomicBoolean.class, new AtomicBoolean())
            .header("X-PosPay-Mobile-Version", "1")
            .header("Cache-Control", "no-store")
            .header("Accept", "application/json")
            .header("Authorization", "Bearer " + token)
            .post(RequestBody.create(payload, JSON));
        return CLIENT.newCall(request.build());
    }

    /**
     * Print transport (037-G T045): the enumerated /api/mobile/print-jobs
     * routes only. The list action posts the validated document identity; the
     * claim and outcome paths are built from a validated UUID, and the
     * credential rides the Authorization header alone. Every action is a POST.
     */
    static Call printRequest(Action action, String token, String jobId, JSONObject input) throws Failure {
        if (!MobilePolicy.configured()) throw new Failure(0, "VALIDATION_UNAVAILABLE");
        if (!action.printProtocol || token == null || !MobilePolicy.validToken(token)) {
            throw new Failure(401, "UNAUTHENTICATED");
        }
        StringBuilder path = new StringBuilder(PRINT_JOBS);
        if (action == Action.PRINT_LIST) path.append("/list");
        else path.append('/').append(jobId).append(action == Action.PRINT_CLAIM ? "/claim" : "/outcome");
        String payload = input.toString();
        if (payload.getBytes(StandardCharsets.UTF_8).length > PRINT_BODY_LIMIT) {
            throw new Failure(400, "INVALID_REQUEST");
        }
        Request.Builder request = new Request.Builder()
            .url(BuildConfig.POSPAY_MOBILE_API_ORIGIN + path)
            .tag(AtomicBoolean.class, new AtomicBoolean())
            .header("X-PosPay-Mobile-Version", "1")
            .header("Cache-Control", "no-store")
            .header("Accept", "application/json")
            .header("Authorization", "Bearer " + token)
            .post(RequestBody.create(payload, JSON));
        return CLIENT.newCall(request.build());
    }

    /**
     * Release-manifest transport (037-H T048, FR-026): one first-party GET on
     * the configured origin only, with the contract version header and no
     * credential, cookies or redirects — authority comes from the approved
     * metadata alone, so a 200 carries the exact manifest and a 204 answers
     * "no approved update".
     */
    static Call releaseManifestRequest() throws Failure {
        if (!MobilePolicy.configured()) throw new Failure(0, "VALIDATION_UNAVAILABLE");
        Request.Builder request = new Request.Builder()
            .url(BuildConfig.POSPAY_MOBILE_API_ORIGIN + RELEASE_MANIFEST)
            .tag(AtomicBoolean.class, new AtomicBoolean())
            .header("X-PosPay-Mobile-Version", "1")
            .header("Cache-Control", "no-store")
            .header("Accept", "application/json")
            .get();
        return CLIENT.newCall(request.build());
    }

    static JSONObject exchange(Action action, Call request) throws IOException, JSONException {
        try (Response response = request.execute()) {
            int status = response.code();
            if (status >= 300 && status < 400) throw new Failure(0, "INVALID_RESPONSE");
            JSONObject data = readJson(response.body(), action, status >= 200 && status < 300);
            if (status == 200 || action.accountProtocol && status == 201) return data;
            Object error = data.opt("error");
            if (data.length() == 1 && error instanceof String && allowedError(status, (String) error, action)) {
                throw new Failure(status, (String) error);
            }
            throw new Failure(0, "INVALID_RESPONSE");
        }
    }

    private static boolean allowedError(int status, String code, Action action) {
        if (action.printProtocol) {
            switch (status) {
                case 400: return "MOBILE_VERSION_UNSUPPORTED".equals(code) || "INVALID_REQUEST".equals(code);
                case 401: return "UNAUTHENTICATED".equals(code);
                case 403: return "BRANCH_DENIED".equals(code) || "MOBILE_NOT_ALLOWED".equals(code);
                case 404: return "NOT_FOUND".equals(code);
                case 409: return "PRINT_CAPABILITY_STALE".equals(code) || "PRINT_ALREADY_CLAIMED".equals(code)
                    || "PRINT_OUTCOME_INVALID".equals(code);
                case 429: return "TOO_MANY_ATTEMPTS".equals(code);
                case 503: return "VALIDATION_UNAVAILABLE".equals(code);
                default: return false;
            }
        }
        if (action.servicesProtocol) {
            switch (status) {
                case 400: return "MOBILE_VERSION_UNSUPPORTED".equals(code) || "INVALID_REQUEST".equals(code)
                    || "PERFORMERS_INVALID".equals(code);
                case 401: return "UNAUTHENTICATED".equals(code);
                case 403: return "BRANCH_DENIED".equals(code) || "FORBIDDEN".equals(code);
                case 404: return "NOT_FOUND".equals(code);
                case 409: return "APPOINTMENT_CHANGED".equals(code) || "WORK_ORDER_CHANGED".equals(code)
                    || "VEHICLE_CHANGED".equals(code) || "INVALID_STATE".equals(code)
                    || "VEHICLE_SOLD".equals(code) || "INSUFFICIENT_STOCK".equals(code);
                case 429: return "TOO_MANY_ATTEMPTS".equals(code);
                case 503: return "VALIDATION_UNAVAILABLE".equals(code);
                default: return false;
            }
        }
        if (action.managementProtocol) {
            switch (status) {
                case 400: return "MOBILE_VERSION_UNSUPPORTED".equals(code) || "INVALID_REQUEST".equals(code);
                case 401: return "UNAUTHENTICATED".equals(code);
                case 403: return "FORBIDDEN".equals(code) || "BRANCH_DENIED".equals(code);
                case 404: return "NOT_FOUND".equals(code);
                case 409: return "STAFF_CHANGED".equals(code) || "ITEM_CHANGED".equals(code)
                    || "CUSTOMER_CHANGED".equals(code) || "STOCK_CHANGED".equals(code)
                    || "INSUFFICIENT_STOCK".equals(code) || "REVIEW_STALE".equals(code)
                    || "COLLECTION_CHANGED".equals(code) || "SHIFT_NOT_OPEN".equals(code);
                case 429: return "TOO_MANY_ATTEMPTS".equals(code);
                case 503: return "VALIDATION_UNAVAILABLE".equals(code);
                default: return false;
            }
        }
        if (action.restaurantProtocol) {
            switch (status) {
                case 400: return "MOBILE_VERSION_UNSUPPORTED".equals(code) || "INVALID_REQUEST".equals(code);
                case 401: return "UNAUTHENTICATED".equals(code);
                case 403: return "BRANCH_DENIED".equals(code) || "FORBIDDEN".equals(code) || "ORDER_TYPE_NOT_ALLOWED".equals(code);
                case 404: return "NOT_FOUND".equals(code);
                case 409: return "TABLE_OCCUPIED".equals(code) || "SPLIT_INELIGIBLE".equals(code)
                    || "INVALID_STATE".equals(code);
                case 429: return "TOO_MANY_ATTEMPTS".equals(code);
                case 503: return "VALIDATION_UNAVAILABLE".equals(code);
                default: return false;
            }
        }
        if (action.operationProtocol) {
            switch (status) {
                case 400: return "MOBILE_VERSION_UNSUPPORTED".equals(code) || "INVALID_REQUEST".equals(code)
                    || "SHIFT_NOT_OPEN".equals(code) || "INSUFFICIENT_STOCK".equals(code)
                    || "OPERATION_STALE".equals(code) || "OPERATION_CONFLICT".equals(code)
                    || "OPERATION_NOT_CLOSABLE".equals(code) || "EXTERNAL_COLLECTION_BLOCKED".equals(code)
                    || "OPERATION_RESOLUTION_REFUSED".equals(code)
                    || "RETURN_EXCEEDS_REMAINING".equals(code) || "REFUND_CASH_EXCEEDS_DRAWER".equals(code)
                    || "IDEMPOTENCY_CONFLICT".equals(code);
                case 401: return "UNAUTHENTICATED".equals(code);
                case 403: return "BRANCH_DENIED".equals(code) || "MOBILE_NOT_ALLOWED".equals(code);
                case 404: return "NOT_FOUND".equals(code);
                case 429: return "TOO_MANY_ATTEMPTS".equals(code);
                case 503: return "VALIDATION_UNAVAILABLE".equals(code);
                default: return false;
            }
        }
        if (action.draftProtocol) {
            switch (status) {
                case 400: return "MOBILE_VERSION_UNSUPPORTED".equals(code) || "INVALID_REQUEST".equals(code)
                    || "GRANT_INVALID".equals(code);
                case 401: return "UNAUTHENTICATED".equals(code);
                case 403: return "BRANCH_DENIED".equals(code) || "FORBIDDEN".equals(code) || "MOBILE_NOT_ALLOWED".equals(code);
                case 404: return "NOT_FOUND".equals(code);
                case 429: return "TOO_MANY_ATTEMPTS".equals(code);
                case 503: return "VALIDATION_UNAVAILABLE".equals(code);
                default: return false;
            }
        }
        if (action.saleProtocol) {
            switch (status) {
                case 400: return "MOBILE_VERSION_UNSUPPORTED".equals(code) || "INVALID_REQUEST".equals(code)
                    || "INSUFFICIENT_STOCK".equals(code) || "IDEMPOTENCY_CONFLICT".equals(code)
                    || "SHIFT_ALREADY_OPEN".equals(code) || "SHIFT_NOT_OPEN".equals(code);
                case 401: return "UNAUTHENTICATED".equals(code);
                case 403: return "BRANCH_DENIED".equals(code) || "MOBILE_NOT_ALLOWED".equals(code) || "FORBIDDEN".equals(code);
                case 404: return "NOT_FOUND".equals(code);
                case 409: return "CONFLICT".equals(code) || "ALREADY_EXISTS".equals(code);
                case 429: return "TOO_MANY_ATTEMPTS".equals(code);
                case 503: return "VALIDATION_UNAVAILABLE".equals(code);
                default: return false;
            }
        }
        if (action.accountProtocol) {
            switch (status) {
                case 400: return "MOBILE_VERSION_UNSUPPORTED".equals(code) || "INVALID_REQUEST".equals(code)
                    || "INVALID_LINK".equals(code) || "PASSWORD_MISMATCH".equals(code) || "INVALID_OR_EXPIRED_LINK".equals(code)
                    || "INVITE_INVALID".equals(code) || "RESET_LINK_INVALID".equals(code) || "COUNTRY_NOT_SUPPORTED".equals(code)
                    || "INVITE_ACCEPT_FAILED".equals(code) || "INVITE_ALREADY_PENDING".equals(code)
                    || "EMAIL_ALREADY_REGISTERED".equals(code) || "MOBILE_ALREADY_REGISTERED".equals(code);
                case 401: return action.protectedAccount ? "UNAUTHENTICATED".equals(code) : "INVALID_CREDENTIALS".equals(code);
                case 403: return "MOBILE_NOT_ALLOWED".equals(code) || "BRANCH_DENIED".equals(code) || "CONTEXT_DENIED".equals(code)
                    || "FORBIDDEN".equals(code) || "COMPANY_CREATION_DENIED".equals(code);
                case 404: return "NOT_FOUND".equals(code) || "INVALID_LINK".equals(code) || "INVITE_INVALID".equals(code);
                case 409: return "CONFLICT".equals(code) || "ALREADY_EXISTS".equals(code) || "SLUG_TAKEN".equals(code)
                    || "INVITE_ALREADY_PENDING".equals(code) || "EMAIL_ALREADY_REGISTERED".equals(code) || "MOBILE_ALREADY_REGISTERED".equals(code);
                case 410: return "INVALID_LINK".equals(code) || "INVALID_OR_EXPIRED_LINK".equals(code);
                case 429: return "TOO_MANY_ATTEMPTS".equals(code);
                case 503: return "VALIDATION_UNAVAILABLE".equals(code);
                default: return false;
            }
        }
        switch (status) {
            case 400: return "MOBILE_VERSION_UNSUPPORTED".equals(code) || "INVALID_REQUEST".equals(code);
            case 401: return (action == Action.LOGIN ? "INVALID_CREDENTIALS" : "UNAUTHENTICATED").equals(code);
            case 403: return (action == Action.LOGIN ? "MOBILE_NOT_ALLOWED" : "BRANCH_DENIED").equals(code);
            case 404: return "NOT_FOUND".equals(code);
            case 429: return "TOO_MANY_ATTEMPTS".equals(code);
            case 503: return "VALIDATION_UNAVAILABLE".equals(code);
            default: return false;
        }
    }

    private static JSONObject readJson(ResponseBody body, Action action, boolean success) throws IOException, JSONException {
        boolean nested = success
            && (action.accountProtocol || action.saleProtocol || action.draftProtocol
                || action.operationProtocol || action.restaurantProtocol || action.servicesProtocol
                || action.managementProtocol || action.printProtocol);
        int limit = nested ? (action.printProtocol ? PRINT_RESPONSE_LIMIT : ACCOUNT_RESPONSE_LIMIT) : LIMIT;
        MediaType type = body == null ? null : body.contentType();
        if (type == null || !"application".equals(type.type()) || !"json".equals(type.subtype()) || body.contentLength() > limit) {
            throw new Failure(0, "INVALID_RESPONSE");
        }
        ByteArrayOutputStream data = new ByteArrayOutputStream();
        try (InputStream input = body.byteStream()) {
            byte[] buffer = new byte[1024];
            for (int count; (count = input.read(buffer)) != -1;) {
                if (data.size() + count > limit) throw new Failure(0, "INVALID_RESPONSE");
                data.write(buffer, 0, count);
            }
        }
        JSONObject object = new JSONObject();
        try (JsonReader reader = new JsonReader(new InputStreamReader(
            new ByteArrayInputStream(data.toByteArray()), StandardCharsets.UTF_8.newDecoder()
        ))) {
            if (nested && action.saleProtocol) {
                object = readSaleObject(reader, 0);
            } else if (nested && action.operationProtocol) {
                // Return previews carry fractional remaining quantities; numbers are read
                // as doubles and integral ones stored as longs, re-validated afterwards.
                object = readReturnObject(reader, 0);
            } else if (nested && action.draftProtocol) {
                object = readNestedObject(reader, 0);
            } else if (nested && action.restaurantProtocol) {
                object = readNestedObject(reader, 0);
            } else if (nested && action.servicesProtocol) {
                // Service answers carry fractional hours (1.5); numbers are read
                // as doubles and integral ones stored as longs, re-validated
                // afterwards by ServicesProtocol.
                object = readReturnObject(reader, 0);
            } else if (nested && action.managementProtocol) {
                // Management answers carry integer counts, quantities and
                // revisions beside money strings; numbers are read as doubles
                // and integral ones stored as longs, re-validated afterwards by
                // ManagementProtocol.
                object = readReturnObject(reader, 0);
            } else if (nested && action.printProtocol) {
                // Print answers nest arrays and objects and carry the bounded
                // base64 output beside integer revisions and dimensions;
                // numbers are read as longs and re-validated by PrintProtocol.
                object = readNestedObject(reader, 0);
            } else if (nested) {
                object = readAccountObject(reader, 0);
            } else {
                reader.beginObject();
                while (reader.hasNext()) {
                    String name = reader.nextName();
                    if (object.has(name) || object.length() == 2) throw new Failure(0, "INVALID_RESPONSE");
                    if (reader.peek() == JsonToken.STRING) object.put(name, reader.nextString());
                    else if (reader.peek() == JsonToken.BOOLEAN) object.put(name, reader.nextBoolean());
                    else throw new Failure(0, "INVALID_RESPONSE");
                }
                reader.endObject();
            }
            if (reader.peek() != JsonToken.END_DOCUMENT) throw new Failure(0, "INVALID_RESPONSE");
            return object;
        } catch (IllegalStateException | IOException | NumberFormatException malformed) {
            throw new Failure(0, "INVALID_RESPONSE");
        }
    }

    /**
     * Sale responses may nest arrays and objects and carry integer counts
     * (stock, quantity); amounts still arrive as strings and are re-validated
     * by SaleProtocol before any result reaches the page.
     */
    private static JSONObject readSaleObject(JsonReader reader, int depth) throws IOException, JSONException {
        if (depth > 8) throw new Failure(0, "INVALID_RESPONSE");
        JSONObject object = new JSONObject();
        reader.beginObject();
        while (reader.hasNext()) {
            String key = reader.nextName();
            if (key.length() > 64 || object.has(key) || object.length() >= 64) throw new Failure(0, "INVALID_RESPONSE");
            object.put(key, readSaleValue(reader, depth + 1));
        }
        reader.endObject();
        return object;
    }

    private static Object readSaleValue(JsonReader reader, int depth) throws IOException, JSONException {
        if (depth > 8) throw new Failure(0, "INVALID_RESPONSE");
        switch (reader.peek()) {
            case BEGIN_OBJECT: return readSaleObject(reader, depth);
            case BEGIN_ARRAY:
                JSONArray array = new JSONArray();
                reader.beginArray();
                while (reader.hasNext()) {
                    if (array.length() >= 500) throw new Failure(0, "INVALID_RESPONSE");
                    array.put(readSaleValue(reader, depth + 1));
                }
                reader.endArray();
                return array;
            case NULL:
                reader.nextNull();
                return JSONObject.NULL;
            case STRING: return reader.nextString();
            case BOOLEAN: return reader.nextBoolean();
            case NUMBER: return reader.nextInt();
            default: throw new Failure(0, "INVALID_RESPONSE");
        }
    }

    /**
     * Draft and operation responses nest arrays and objects and carry epoch
     * millisecond stamps (drafts) or ISO timestamps and nullable references
     * (operations), which exceed int range; numbers are read as long and
     * re-validated by DraftProtocol or OperationProtocol before any result
     * reaches the page.
     */
    private static JSONObject readNestedObject(JsonReader reader, int depth) throws IOException, JSONException {
        if (depth > 8) throw new Failure(0, "INVALID_RESPONSE");
        JSONObject object = new JSONObject();
        reader.beginObject();
        while (reader.hasNext()) {
            String key = reader.nextName();
            if (key.length() > 64 || object.has(key) || object.length() >= 64) throw new Failure(0, "INVALID_RESPONSE");
            object.put(key, readNestedValue(reader, depth + 1));
        }
        reader.endObject();
        return object;
    }

    private static Object readNestedValue(JsonReader reader, int depth) throws IOException, JSONException {
        if (depth > 8) throw new Failure(0, "INVALID_RESPONSE");
        switch (reader.peek()) {
            case BEGIN_OBJECT: return readNestedObject(reader, depth);
            case BEGIN_ARRAY:
                JSONArray array = new JSONArray();
                reader.beginArray();
                while (reader.hasNext()) {
                    if (array.length() >= 500) throw new Failure(0, "INVALID_RESPONSE");
                    array.put(readNestedValue(reader, depth + 1));
                }
                reader.endArray();
                return array;
            case NULL:
                reader.nextNull();
                return JSONObject.NULL;
            case STRING: return reader.nextString();
            case BOOLEAN: return reader.nextBoolean();
            case NUMBER: return reader.nextLong();
            default: throw new Failure(0, "INVALID_RESPONSE");
        }
    }

    /**
     * Operation-protocol responses: the same bounded nesting as drafts, with
     * numbers read as doubles — fractional remaining quantities of a return
     * preview must survive; integral values stay longs for the int checks.
     */
    private static JSONObject readReturnObject(JsonReader reader, int depth) throws IOException, JSONException {
        if (depth > 8) throw new Failure(0, "INVALID_RESPONSE");
        JSONObject object = new JSONObject();
        reader.beginObject();
        while (reader.hasNext()) {
            String key = reader.nextName();
            if (key.length() > 64 || object.has(key) || object.length() >= 64) throw new Failure(0, "INVALID_RESPONSE");
            object.put(key, readReturnValue(reader, depth + 1));
        }
        reader.endObject();
        return object;
    }

    private static Object readReturnValue(JsonReader reader, int depth) throws IOException, JSONException {
        if (depth > 8) throw new Failure(0, "INVALID_RESPONSE");
        switch (reader.peek()) {
            case BEGIN_OBJECT: return readReturnObject(reader, depth);
            case BEGIN_ARRAY:
                JSONArray array = new JSONArray();
                reader.beginArray();
                while (reader.hasNext()) {
                    if (array.length() >= 500) throw new Failure(0, "INVALID_RESPONSE");
                    array.put(readReturnValue(reader, depth + 1));
                }
                reader.endArray();
                return array;
            case NULL:
                reader.nextNull();
                return JSONObject.NULL;
            case STRING: return reader.nextString();
            case BOOLEAN: return reader.nextBoolean();
            case NUMBER: {
                double value = reader.nextDouble();
                return value == Math.rint(value) && Math.abs(value) < 9.0E18
                    ? (Object) Long.valueOf((long) value) : (Object) Double.valueOf(value);
            }
            default: throw new Failure(0, "INVALID_RESPONSE");
        }
    }

    private static JSONObject readAccountObject(JsonReader reader, int depth) throws IOException, JSONException {
        if (depth > 8) throw new Failure(0, "INVALID_RESPONSE");
        JSONObject object = new JSONObject();
        reader.beginObject();
        while (reader.hasNext()) {
            String key = reader.nextName();
            if (key.length() > 128 || object.has(key) || object.length() >= 400) throw new Failure(0, "INVALID_RESPONSE");
            object.put(key, readAccountValue(reader, depth + 1));
        }
        reader.endObject();
        return object;
    }

    private static Object readAccountValue(JsonReader reader, int depth) throws IOException, JSONException {
        if (depth > 8) throw new Failure(0, "INVALID_RESPONSE");
        switch (reader.peek()) {
            case BEGIN_OBJECT: return readAccountObject(reader, depth);
            case BEGIN_ARRAY:
                JSONArray array = new JSONArray();
                reader.beginArray();
                while (reader.hasNext()) {
                    if (array.length() >= 500) throw new Failure(0, "INVALID_RESPONSE");
                    array.put(readAccountValue(reader, depth + 1));
                }
                reader.endArray();
                return array;
            case NULL:
                reader.nextNull();
                return JSONObject.NULL;
            case STRING: return reader.nextString();
            case BOOLEAN: return reader.nextBoolean();
            default: throw new Failure(0, "INVALID_RESPONSE");
        }
    }

    static final class Failure extends IOException {
        final int status;
        final String code;

        Failure(int status, String code) {
            this.status = status;
            this.code = code;
        }
    }
}
