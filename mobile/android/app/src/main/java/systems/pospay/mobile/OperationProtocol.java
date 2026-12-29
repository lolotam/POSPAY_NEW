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
 * Operation contract (037-D T023/T024 server, specs/037-pospay-mobile/
 * contracts/mobile.md "Proposed mobile-specific routes"): bounded inputs in,
 * validated projections out. Amounts of the reviewed cart are KWD decimal
 * strings with exactly three fractional digits; revisions and generations are
 * positive integers; fingerprints are the DraftStore digest recipe (64
 * lowercase hex characters). The binding and installation travel inside the
 * reserve body only, the external attempt identity stays native, and no
 * confirmation shape exists here — the fenced confirm (037-D T025) is a
 * separate contract and is deliberately absent.
 */
final class OperationProtocol {
    static final String ACTION_START = "start";
    static final String ACTION_EVIDENCE = "record_terminal_evidence";
    private static final int MAX_LINES = 200;
    private static final int MAX_QUANTITY = 99999;
    private static final int MAX_REVISION = 2147483647;
    private static final int MAX_GENERATION = 2147483647;
    private static final int MAX_LEG_INDEX = 19;
    private static final int MAX_META = 255;
    private static final Pattern MONEY = Pattern.compile("[0-9]{1,6}\\.[0-9]{3}");
    private static final Pattern TERMINAL_MONEY = Pattern.compile("[0-9]{1,11}(?:\\.[0-9]{1,3})?");
    private static final Pattern FINGERPRINT = Pattern.compile("[0-9a-f]{64}");
    private static final Pattern BINDING = Pattern.compile("drt:v1:[A-Za-z0-9_-]{110,180}");
    private static final Pattern BUSINESS_DATE = Pattern.compile("[0-9]{4}-[0-9]{2}-[0-9]{2}");
    private static final Pattern CAPTURED_AT =
        Pattern.compile("[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\\.[0-9]+)?(?:Z|[+-][0-9]{2}:[0-9]{2})");
    private static final Pattern APPROVAL_CODE = Pattern.compile("[A-Za-z0-9-]{1,32}");
    private static final Pattern CURRENCY = Pattern.compile("[A-Z]{3}");
    private static final Pattern ATTEMPT_STATE = Pattern.compile("[a-z][a-z_]{0,31}");
    private static final Set<String> OPERATION_STATES = new HashSet<>();
    private static final Set<String> RESERVE_STATUSES = new HashSet<>();
    private static final Set<String> CLOSE_STATUSES = new HashSet<>();
    private static final Set<String> EVIDENCE_OUTCOMES = new HashSet<>();

    static {
        OPERATION_STATES.add("reserved");
        OPERATION_STATES.add("in_progress");
        OPERATION_STATES.add("committed");
        OPERATION_STATES.add("closed_no_effect");
        OPERATION_STATES.add("manual_review");
        RESERVE_STATUSES.add("reserved");
        RESERVE_STATUSES.add("review_required");
        RESERVE_STATUSES.add("manual_review");
        CLOSE_STATUSES.add("closed_no_effect");
        CLOSE_STATUSES.add("committed");
        CLOSE_STATUSES.add("manual_review");
        EVIDENCE_OUTCOMES.add("approved");
        EVIDENCE_OUTCOMES.add("declined");
        EVIDENCE_OUTCOMES.add("unknown");
        EVIDENCE_OUTCOMES.add("partial");
    }

    private OperationProtocol() {}

    /**
     * Reserve body for one stored draft: the proposed operation id travels
     * with the work binding (draft id, reviewed revision and content digest),
     * so a lost response is resolved by id or by the scoped work reference.
     */
    static JSONObject reserveBody(String installationId, String binding, JSONObject draft, String workRef,
                                  String proposedOperationId) throws JSONException {
        int revision = draft.optInt("revision", 0);
        String fingerprint = draft.optString("digest", "");
        String installation = MobilePolicy.uuid(installationId);
        if (installation == null || !bindingToken(binding) || revision < 1
            || revision > MAX_REVISION || !FINGERPRINT.matcher(fingerprint).matches()
            || !DraftProtocol.id(draft.opt("shiftId")) || !optional(draft, "customerId", OperationProtocol::id)
            || !DraftProtocol.lines(draft.optJSONArray("lines"), 1)) {
            return null;
        }
        JSONArray lines = draft.optJSONArray("lines");
        JSONArray clean = new JSONArray();
        for (int i = 0; i < lines.length(); i++) {
            JSONObject line = lines.optJSONObject(i);
            clean.put(new JSONObject().put("itemId", line.optString("itemId"))
                .put("quantity", line.optInt("quantity")).put("price", line.optString("price")));
        }
        JSONObject body = new JSONObject()
            .put("installationId", installation)
            .put("binding", binding)
            .put("kind", "sale")
            .put("proposedOperationId", proposedOperationId)
            .put("workRef", workRef)
            .put("revision", revision)
            .put("termsFingerprint", fingerprint)
            .put("shiftId", draft.optString("shiftId"))
            .put("lines", clean);
        if (draft.has("customerId")) body.put("customerId", draft.optString("customerId"));
        return body;
    }

    /** External-collection start body: the attempt key stays the replay identity of one possible exposure. */
    static JSONObject externalStartBody(String attemptKey, String method, String amount, String terminalId,
                                        String businessDate) throws JSONException {
        if (!DraftProtocol.id(attemptKey) || !("knet".equals(method) || "card".equals(method))
            || !MONEY.matcher(amount).matches() || !boundedText(terminalId, 64) || !isoDate(businessDate)) {
            return null;
        }
        return new JSONObject()
            .put("action", ACTION_START)
            .put("attemptKey", attemptKey)
            .put("method", method)
            .put("amount", amount)
            .put("terminalId", terminalId)
            .put("businessDate", businessDate);
    }

    /**
     * Confirm body (037-D T025): the frozen reservation terms travel again
     * — the binding and installation, the accepted revision, the active
     * generation and the reviewed fingerprint — with the stored cart lines
     * and the presented tender legs. The frozen identity comes from the
     * native entry and draft, never from the page, so the page can only
     * confirm exactly what was reserved. An empty tender list omits the
     * field entirely: the committed-receipt replay and the settlement of an
     * approved collection answer before tenders are ever read.
     */
    static JSONObject confirmBody(String installationId, String binding, int revision, int generation,
                                  String termsFingerprint, JSONObject draft, JSONArray tenders) throws JSONException {
        int draftRevision = draft.optInt("revision", 0);
        String draftFingerprint = draft.optString("digest", "");
        String installation = MobilePolicy.uuid(installationId);
        if (installation == null || !bindingToken(binding) || revision < 1 || revision > MAX_REVISION || generation < 1
            || generation > MAX_GENERATION || !FINGERPRINT.matcher(termsFingerprint).matches()
            || draftRevision != revision || !draftFingerprint.equals(termsFingerprint)
            || !DraftProtocol.id(draft.opt("shiftId")) || !tenderListOrEmpty(tenders)) {
            return null;
        }
        JSONArray lines = draft.optJSONArray("lines");
        if (!DraftProtocol.lines(lines, 1)) return null;
        JSONArray clean = new JSONArray();
        for (int i = 0; i < lines.length(); i++) {
            JSONObject line = lines.optJSONObject(i);
            clean.put(new JSONObject().put("itemId", line.optString("itemId"))
                .put("quantity", line.optInt("quantity")).put("price", line.optString("price")));
        }
        JSONObject body = new JSONObject()
            .put("installationId", installation)
            .put("binding", binding)
            .put("revision", revision)
            .put("generation", generation)
            .put("termsFingerprint", termsFingerprint)
            .put("shiftId", draft.optString("shiftId"))
            .put("lines", clean);
        if (tenders != null && tenders.length() > 0) body.put("tenders", tenders);
        if (draft.has("customerId")) body.put("customerId", draft.optString("customerId"));
        return body;
    }

    /** Presented tender legs: empty means the replay/settlement answer; cash may carry change, the others collect exactly. */
    private static boolean tenderListOrEmpty(JSONArray tenders) {
        if (tenders == null || tenders.length() == 0) return true;
        if (tenders.length() > 20) return false;
        Set<String> methods = new HashSet<>();
        methods.add("cash");
        methods.add("knet");
        methods.add("card");
        methods.add("credit");
        for (int i = 0; i < tenders.length(); i++) {
            JSONObject tender = tenders.optJSONObject(i);
            if (tender == null || !fields(tender, "method", "amount", "?change")) return false;
            if (!methods.contains(tender.opt("method")) || !money(tender.opt("amount"))) return false;
            if (tender.has("change") && !money(tender.opt("change"))) return false;
        }
        return true;
    }

    /**
     * Terminal-evidence body: what people reported the terminal did, bound to
     * the native attempt identity (attempt key and expected revision), which
     * never travels through the page.
     */
    static JSONObject externalRecordBody(String attemptKey, int expectedAttemptRevision, int legIndex,
                                         String terminalId, String businessDate, String currency, String reference,
                                         String actualAmount, String outcome, String capturedAt, String approvalCode)
            throws JSONException {
        if (!DraftProtocol.id(attemptKey) || expectedAttemptRevision < 1
            || expectedAttemptRevision > MAX_GENERATION || legIndex < 0 || legIndex > MAX_LEG_INDEX
            || !boundedText(terminalId, 64) || !isoDate(businessDate) || !currency(currency)
            || !boundedText(reference, MAX_META) || !TERMINAL_MONEY.matcher(actualAmount).matches()
            || !EVIDENCE_OUTCOMES.contains(outcome) || !capturedAt(capturedAt)
            || (approvalCode != null && !APPROVAL_CODE.matcher(approvalCode).matches())) {
            return null;
        }
        JSONObject body = new JSONObject()
            .put("action", ACTION_EVIDENCE)
            .put("attemptKey", attemptKey)
            .put("expectedAttemptRevision", expectedAttemptRevision)
            .put("legIndex", legIndex)
            .put("terminalId", terminalId)
            .put("businessDate", businessDate)
            .put("currency", currency)
            .put("reference", reference)
            .put("actualAmount", actualAmount)
            .put("outcome", outcome)
            .put("capturedAt", capturedAt);
        if (approvalCode != null) body.put("approvalCode", approvalCode);
        return body;
    }

    static JSObject validatedResponse(Action action, JSONObject data) throws JSONException, MobileTransport.Failure {
        boolean valid;
        switch (action) {
            case OPERATION_RESERVE: valid = reserveResponse(data); break;
            case OPERATION_STATUS: valid = statusResponse(data, "sale"); break;
            case OPERATION_DISCOVER: valid = discoveryResponse(data); break;
            case OPERATION_CLOSE: valid = closeResponse(data); break;
            case OPERATION_EXTERNAL: valid = externalStartResponse(data) || externalRecordResponse(data); break;
            case OPERATION_CONFIRM: valid = confirmResponse(data); break;
            case RETURN_PREVIEW: valid = returnPreviewResponse(data); break;
            case RETURN_CONFIRM: valid = returnConfirmResponse(data); break;
            case RETURN_STATUS: valid = statusResponse(data, "return"); break;
            default: valid = false;
        }
        if (!valid) throw new MobileTransport.Failure(0, "INVALID_RESPONSE");
        return JSObject.fromJSONObject(data);
    }

    /** The body of POST /api/mobile/returns/preview: the current binding names the in-scope invoice. */
    static JSONObject returnPreviewBody(String installationId, String binding, String invoiceId) throws JSONException {
        String installation = MobilePolicy.uuid(installationId);
        if (installation == null || !bindingToken(binding) || !DraftProtocol.id(invoiceId)) return null;
        return new JSONObject()
            .put("installationId", installation)
            .put("binding", binding)
            .put("invoiceId", invoiceId);
    }

    /**
     * The body of POST /api/mobile/returns/confirm: the proposed operation id
     * the device persisted, the original invoice, the open shift that pays
     * the refund out, the returned line quantities and the refund legs that
     * name the original tenders.
     */
    static JSONObject returnConfirmBody(String installationId, String binding, String invoiceId, String operationId,
                                        String shiftId, JSONArray lines, JSONArray refunds) throws JSONException {
        String installation = MobilePolicy.uuid(installationId);
        if (installation == null || !bindingToken(binding) || !DraftProtocol.id(invoiceId)
            || !DraftProtocol.id(operationId) || !DraftProtocol.id(shiftId)
            || !returnLines(lines) || !returnRefunds(refunds)) {
            return null;
        }
        JSONArray cleanLines = new JSONArray();
        for (int i = 0; i < lines.length(); i++) {
            JSONObject line = lines.optJSONObject(i);
            cleanLines.put(new JSONObject().put("lineId", line.optString("lineId"))
                .put("quantity", line.optInt("quantity")));
        }
        JSONArray cleanRefunds = new JSONArray();
        for (int i = 0; i < refunds.length(); i++) {
            JSONObject refund = refunds.optJSONObject(i);
            cleanRefunds.put(new JSONObject().put("tenderId", refund.optString("tenderId"))
                .put("amount", refund.optString("amount")));
        }
        return new JSONObject()
            .put("installationId", installation)
            .put("binding", binding)
            .put("invoiceId", invoiceId)
            .put("operationId", operationId)
            .put("shiftId", shiftId)
            .put("lines", cleanLines)
            .put("refunds", cleanRefunds);
    }

    /** Returned lines: positive integer quantities, unique lines, bounded count. */
    private static boolean returnLines(JSONArray lines) {
        if (lines == null || lines.length() == 0 || lines.length() > 100) return false;
        Set<Object> lineIds = new HashSet<>();
        for (int i = 0; i < lines.length(); i++) {
            JSONObject line = lines.optJSONObject(i);
            if (line == null || !fields(line, "lineId", "quantity") || !id(line.opt("lineId"))
                || !count(line.opt("quantity"), MAX_QUANTITY, 1) || !lineIds.add(line.opt("lineId"))) {
                return false;
            }
        }
        return true;
    }

    /** Refund legs: KWD amounts, unique tenders, bounded count. */
    private static boolean returnRefunds(JSONArray refunds) {
        if (refunds == null || refunds.length() == 0 || refunds.length() > 20) return false;
        Set<Object> tenderIds = new HashSet<>();
        for (int i = 0; i < refunds.length(); i++) {
            JSONObject refund = refunds.optJSONObject(i);
            if (refund == null || !fields(refund, "tenderId", "amount") || !id(refund.opt("tenderId"))
                || !money(refund.opt("amount")) || !tenderIds.add(refund.opt("tenderId"))) {
                return false;
            }
        }
        return true;
    }

    /** Preview answer: remaining quantities (fractional for shared records) and remaining tender balances. */
    private static boolean returnPreviewResponse(JSONObject data) {
        if (!fields(data, "invoiceId", "lines", "tenders") || !id(data.opt("invoiceId"))) return false;
        JSONArray lines = data.optJSONArray("lines");
        if (lines == null || lines.length() == 0 || lines.length() > MAX_LINES) return false;
        for (int i = 0; i < lines.length(); i++) {
            JSONObject line = lines.optJSONObject(i);
            if (line == null || !fields(line, "lineId", "itemId", "remainingQuantity", "price")
                || !id(line.opt("lineId")) || !(line.isNull("itemId") || id(line.opt("itemId")))
                || !remainingQuantity(line.opt("remainingQuantity")) || !money(line.opt("price"))) {
                return false;
            }
        }
        JSONArray tenders = data.optJSONArray("tenders");
        if (tenders == null || tenders.length() > 20) return false;
        for (int i = 0; i < tenders.length(); i++) {
            JSONObject tender = tenders.optJSONObject(i);
            if (tender == null || !fields(tender, "tenderId", "method", "remaining")
                || !id(tender.opt("tenderId")) || !attemptState(tender.opt("method"))
                || !money(tender.opt("remaining"))) {
                return false;
            }
        }
        return true;
    }

    /** Confirm answer: the committed return with its record reference and value. */
    private static boolean returnConfirmResponse(JSONObject data) {
        return fields(data, "operationId", "state", "resultRef", "invoiceId", "total")
            && id(data.opt("operationId")) && "committed".equals(data.opt("state"))
            && id(data.opt("resultRef")) && id(data.opt("invoiceId")) && money(data.opt("total"));
    }

    /** A remaining quantity: a non-negative number, integral or fractional to three decimals. */
    private static boolean remainingQuantity(Object value) {
        if (!(value instanceof Number)) return false;
        double number = ((Number) value).doubleValue();
        return number >= 0 && number <= MAX_QUANTITY && Double.isFinite(number);
    }

    /**
     * Confirmation answer (037-D T025): the committed operation with the
     * authoritative receipt, the tender legs as committed, the cash figures,
     * the deduplicated output intent and — for a settled external collection
     * — the closed attempt. Identical on every replay of the same
     * confirmation.
     */
    private static boolean confirmResponse(JSONObject data) {
        if (!fields(data, "operationId", "state", "revision", "generation", "resultRef", "receipt", "tenders",
            "cashKept", "change", "outputIntent", "settledAttempt")) {
            return false;
        }
        if (!id(data.opt("operationId")) || !"committed".equals(data.opt("state")) || !revision(data.opt("revision"))
            || !generation(data.opt("generation")) || !id(data.opt("resultRef")) || !money(data.opt("cashKept"))
            || !money(data.opt("change"))) {
            return false;
        }
        JSONObject receipt = data.optJSONObject("receipt");
        if (!receipt(receipt)) return false;
        JSONArray tenders = data.optJSONArray("tenders");
        if (tenders == null || tenders.length() == 0 || tenders.length() > 20) return false;
        Set<String> methods = new HashSet<>();
        methods.add("cash");
        methods.add("knet");
        methods.add("card");
        methods.add("credit");
        for (int i = 0; i < tenders.length(); i++) {
            JSONObject tender = tenders.optJSONObject(i);
            if (tender == null || !fields(tender, "method", "amount", "change")
                || !methods.contains(tender.opt("method")) || !money(tender.opt("amount"))
                || !money(tender.opt("change"))) {
                return false;
            }
        }
        JSONObject intent = data.optJSONObject("outputIntent");
        if (intent == null || !fields(intent, "kind", "documentId", "revision", "state", "created")
            || !"receipt".equals(intent.opt("kind")) || !id(intent.opt("documentId"))
            || !revision(intent.opt("revision")) || !boundedText(intent.optString("state", ""), 32)
            || !(intent.opt("created") instanceof Boolean)) {
            return false;
        }
        Object settled = data.opt("settledAttempt");
        if (settled == JSONObject.NULL) return true;
        JSONObject attempt = data.optJSONObject("settledAttempt");
        return attempt != null && fields(attempt, "attemptKey", "state", "attemptRevision")
            && id(attempt.opt("attemptKey")) && attemptState(attempt.opt("state"))
            && revision(attempt.opt("attemptRevision"));
    }

    /** The committed receipt of the demo sale; the same shape the beta sale contract returns. */
    private static boolean receipt(JSONObject receipt) {
        if (receipt == null || !fields(receipt, "saleId", "receiptNo", "total", "payment", "lines")
            || !id(receipt.opt("saleId")) || !boundedText(receipt.optString("receiptNo", ""), 32)
            || !money(receipt.opt("total")) || !"simulated".equals(receipt.opt("payment"))) {
            return false;
        }
        JSONArray lines = receipt.optJSONArray("lines");
        if (lines == null || lines.length() == 0 || lines.length() > MAX_LINES) return false;
        for (int i = 0; i < lines.length(); i++) {
            JSONObject line = lines.optJSONObject(i);
            if (line == null || !fields(line, "itemId", "name", "quantity", "price", "subtotal")
                || !id(line.opt("itemId")) || !boundedText(line.optString("name", ""), 200)
                || !count(line.opt("quantity"), MAX_QUANTITY, 1) || !money(line.opt("price"))
                || !money(line.opt("subtotal"))) {
                return false;
            }
        }
        return true;
    }

    /** Reserve answer: a frozen intent, a review-required material change, or an exposed hold. */
    private static boolean reserveResponse(JSONObject data) {
        String status = data.optString("status", "");
        if (!RESERVE_STATUSES.contains(status)) return false;
        if ("reserved".equals(status)) {
            if (!fields(data, "status", "operationId", "kind", "workRef", "revision", "generation", "termsFingerprint", "?terms")) {
                return false;
            }
            return id(data.opt("operationId")) && "sale".equals(data.opt("kind")) && id(data.opt("workRef"))
                && revision(data.opt("revision")) && generation(data.opt("generation"))
                && FINGERPRINT.matcher(data.optString("termsFingerprint", "")).matches() && terms(data.opt("terms"));
        }
        if ("manual_review".equals(status)) {
            return fields(data, "status", "operationId", "revision", "generation")
                && id(data.opt("operationId")) && revision(data.opt("revision")) && generation(data.opt("generation"));
        }
        return fields(data, "status", "?operationId", "?revision", "?generation")
            && optional(data, "operationId", OperationProtocol::id)
            && optional(data, "revision", OperationProtocol::revision)
            && optional(data, "generation", OperationProtocol::generation);
    }

    /** Read-only authoritative outcome of one operation. */
    private static boolean statusResponse(JSONObject data, String expectedKind) {
        if (!fields(data, "operationId", "kind", "workRef", "revision", "generation", "state", "resultRef",
            "paymentAttemptId", "createdAt", "updatedAt")) {
            return false;
        }
        return id(data.opt("operationId")) && expectedKind.equals(data.opt("kind")) && id(data.opt("workRef"))
            && revision(data.opt("revision")) && generation(data.opt("generation"))
            && OPERATION_STATES.contains(data.opt("state")) && nullableReference(data.opt("resultRef"))
            && nullableReference(data.opt("paymentAttemptId")) && timestamp(data.opt("createdAt"))
            && timestamp(data.opt("updatedAt"));
    }

    /** Scoped discovery of outstanding work: the recovery read after local index loss. */
    private static boolean discoveryResponse(JSONObject data) {
        if (!fields(data, "operations")) return false;
        JSONArray operations = data.optJSONArray("operations");
        if (operations == null || operations.length() > 100) return false;
        for (int i = 0; i < operations.length(); i++) {
            JSONObject operation = operations.optJSONObject(i);
            if (operation == null || !fields(operation, "operationId", "kind", "workRef", "revision", "generation",
                "state", "createdAt") || !id(operation.opt("operationId")) || !"sale".equals(operation.opt("kind"))
                || !id(operation.opt("workRef")) || !revision(operation.opt("revision"))
                || !generation(operation.opt("generation")) || !OPERATION_STATES.contains(operation.opt("state"))
                || !timestamp(operation.opt("createdAt"))) {
                return false;
            }
        }
        return true;
    }

    /** Explicit no-effect closure answer: always an authoritative outcome, never an erasure. */
    private static boolean closeResponse(JSONObject data) {
        if (!fields(data, "operationId", "status", "generation", "resultRef")) return false;
        return id(data.opt("operationId")) && CLOSE_STATUSES.contains(data.opt("status"))
            && generation(data.opt("generation")) && nullableReference(data.opt("resultRef"));
    }

    /** External-collection start answer: the attempt the server now holds for this operation. */
    private static boolean externalStartResponse(JSONObject data) {
        if (!fields(data, "operationId", "operationState", "generation", "attempt")) return false;
        JSONObject attempt = data.optJSONObject("attempt");
        return id(data.opt("operationId")) && OPERATION_STATES.contains(data.opt("operationState"))
            && generation(data.opt("generation")) && attempt != null
            && fields(attempt, "attemptKey", "state", "attemptRevision", "amount", "currency", "created")
            && id(attempt.opt("attemptKey")) && attemptState(attempt.opt("state"))
            && revision(attempt.opt("attemptRevision")) && MONEY.matcher(attempt.optString("amount", "")).matches()
            && currency(attempt.opt("currency")) && attempt.opt("created") instanceof Boolean;
    }

    /** Terminal-evidence answer: the recorded evidence leg and the operation state after the disposition. */
    private static boolean externalRecordResponse(JSONObject data) {
        if (!fields(data, "operationId", "operationState", "generation", "attempt", "evidence")) return false;
        JSONObject attempt = data.optJSONObject("attempt");
        JSONObject evidence = data.optJSONObject("evidence");
        return id(data.opt("operationId")) && OPERATION_STATES.contains(data.opt("operationState"))
            && generation(data.opt("generation")) && attempt != null && evidence != null
            && fields(attempt, "attemptKey", "state", "attemptRevision")
            && id(attempt.opt("attemptKey")) && attemptState(attempt.opt("state"))
            && revision(attempt.opt("attemptRevision"))
            && fields(evidence, "legIndex", "outcome", "reference", "actualAmount", "currency", "?approvalCode")
            && legIndex(evidence.opt("legIndex")) && EVIDENCE_OUTCOMES.contains(evidence.opt("outcome"))
            && boundedText(evidence.optString("reference", ""), MAX_META)
            && TERMINAL_MONEY.matcher(evidence.optString("actualAmount", "")).matches()
            && currency(evidence.opt("currency"))
            && optional(evidence, "approvalCode", value -> value instanceof String
                && APPROVAL_CODE.matcher((String) value).matches());
    }

    private static boolean terms(Object value) {
        if (value == JSONObject.NULL) return true;
        if (!(value instanceof JSONObject)) return false;
        JSONObject terms = (JSONObject) value;
        if (!fields(terms, "lines", "total") || !MONEY.matcher(terms.optString("total", "")).matches()) return false;
        JSONArray lines = terms.optJSONArray("lines");
        if (lines == null || lines.length() == 0 || lines.length() > MAX_LINES) return false;
        for (int i = 0; i < lines.length(); i++) {
            JSONObject line = lines.optJSONObject(i);
            if (line == null || !fields(line, "itemId", "quantity", "price") || !id(line.opt("itemId"))
                || !count(line.opt("quantity"), MAX_QUANTITY, 1) || !money(line.opt("price"))) return false;
        }
        return true;
    }

    private static boolean fields(JSONObject data, String... specification) {
        Set<String> remaining = new HashSet<>();
        for (String field : specification) {
            if (field.startsWith("?")) remaining.add(field.substring(1));
            else if (!data.has(field)) return false;
            else remaining.add(field);
        }
        for (Iterator<String> keys = data.keys(); keys.hasNext();) {
            if (!remaining.contains(keys.next())) return false;
        }
        return true;
    }

    private static boolean optional(JSONObject data, String key, java.util.function.Predicate<Object> check) {
        return !data.has(key) || check.test(data.opt(key));
    }

    private static boolean id(Object value) {
        return value instanceof String && MobilePolicy.uuid((String) value) != null;
    }

    /** A server-controlled identifier or reference: bounded printable text, never logged. */
    private static boolean nullableReference(Object value) {
        return value == JSONObject.NULL || (value instanceof String && boundedText((String) value, MAX_META));
    }

    private static boolean boundedText(String value, int max) {
        return !value.isEmpty() && value.length() <= max
            && value.chars().noneMatch(Character::isISOControl);
    }

    private static boolean revision(Object value) {
        return count(value, MAX_REVISION, 1);
    }

    private static boolean generation(Object value) {
        return count(value, MAX_GENERATION, 1);
    }

    private static boolean legIndex(Object value) {
        return count(value, MAX_LEG_INDEX, 0);
    }

    /** JSON reader numbers arrive as Long; accept any integral Number inside the range. */
    private static boolean count(Object value, int max, int min) {
        return value instanceof Number && ((Number) value).longValue() == (long) ((Number) value).intValue()
            && ((Number) value).intValue() >= min && ((Number) value).intValue() <= max;
    }

    private static boolean money(Object value) {
        return value instanceof String && MONEY.matcher((String) value).matches();
    }

    private static boolean currency(Object value) {
        return value instanceof String && CURRENCY.matcher((String) value).matches();
    }

    private static boolean attemptState(Object value) {
        return value instanceof String && ATTEMPT_STATE.matcher((String) value).matches();
    }

    private static boolean bindingToken(Object value) {
        return value instanceof String && BINDING.matcher((String) value).matches();
    }

    private static boolean isoDate(Object value) {
        return value instanceof String && BUSINESS_DATE.matcher((String) value).matches();
    }

    private static boolean capturedAt(Object value) {
        return value instanceof String && CAPTURED_AT.matcher((String) value).matches();
    }

    private static boolean timestamp(Object value) {
        return value instanceof String && CAPTURED_AT.matcher((String) value).matches();
    }
}
