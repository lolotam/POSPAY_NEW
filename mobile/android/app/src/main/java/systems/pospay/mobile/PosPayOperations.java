package systems.pospay.mobile;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginHandle;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.security.GeneralSecurityException;
import java.util.UUID;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import okhttp3.Call;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import systems.pospay.mobile.MobileTransport.Action;
import systems.pospay.mobile.MobileTransport.Failure;
import systems.pospay.mobile.SessionVault.Credential;

/**
 * Operation bridge (037-D T026): reserve({version,draftId,proposedOperationId?}),
 * status({version,operationId}), discover({version}), close({version,operationId}),
 * externalStart({version,operationId,attemptKey?,method,amount,terminalId,businessDate}),
 * externalRecord({version,operationId,legIndex,terminalId,businessDate,currency,
 * reference,actualAmount,outcome,capturedAt,approvalCode?}) and
 * forget({version,operationId}).
 *
 * Reserve persists the proposed identity into the encrypted index BEFORE the
 * request is sent and canonicalizes the authoritative answer afterwards, so a
 * lost response leaves a recoverable reference. Status and discovery are
 * strictly read-only scoped recovery reads; close is the one explicit
 * no-effect write. Nothing here ever confirms a sale (037-D T025 is a
 * separate contract), replays a write, retries a collection or treats a
 * missing or ambiguous answer as no effect. The attempt identity of an
 * external collection stays native: the page reports what the terminal did
 * and the bridge binds it to the recorded attempt.
 */
@CapacitorPlugin(name = "PosPayOperations")
public final class PosPayOperations extends Plugin {
    private static final Failure INVALID = new Failure(0, "INVALID_RESPONSE");
    private static final Failure UNAVAILABLE = new Failure(0, "VALIDATION_UNAVAILABLE");
    private static final Failure SIGNED_OUT = new Failure(401, "UNAUTHENTICATED");
    private static final Failure BAD_INPUT = new Failure(400, "INVALID_REQUEST");
    private final ThreadPoolExecutor worker = new ThreadPoolExecutor(
        1, 1, 0, TimeUnit.SECONDS, new ArrayBlockingQueue<>(4)
    );
    private OperationStore index;
    private SessionVault cashier;
    private Call inFlight;
    private long generation;
    // Only the single worker updates this stamp, under the plugin lock.
    private long workerGeneration;
    private boolean destroyed;

    synchronized void invalidateRequests() {
        generation++;
        if (inFlight != null) inFlight.cancel();
    }

    private synchronized void requireCurrent() throws Failure {
        if (destroyed || generation != workerGeneration) throw new Failure(0, "REQUEST_SUPERSEDED");
    }

    @Override
    public void load() {
        index = new OperationStore(getContext());
        cashier = new SessionVault(getContext());
    }

    @PluginMethod
    public void reserve(PluginCall call) {
        long document = takeDocument(call);
        if (document == 0) return;
        JSObject data = call.getData();
        if (!MobilePolicy.validVersion(data.opt("version"))) {
            call.reject("Unsupported mobile version", "MOBILE_VERSION_UNSUPPORTED");
            return;
        }
        data.remove("version");
        boolean optionalProposed = data.has("proposedOperationId");
        String draftId = uuid(data.opt("draftId"));
        Object proposed = data.opt("proposedOperationId");
        String proposedOperationId = proposed == null ? "" : proposed instanceof String ? uuid(proposed) : null;
        if (data.length() != (optionalProposed ? 2 : 1) || !(data.opt("draftId") instanceof String)
            || draftId == null || (optionalProposed && proposedOperationId == null)) {
            MobilePolicy.badInput(call);
            return;
        }
        submit(call, document, () -> reserve(draftId,
            proposedOperationId == null || proposedOperationId.isEmpty() ? null : proposedOperationId));
    }

    @PluginMethod
    public void status(PluginCall call) {
        long document = takeDocument(call);
        String operationId = operationIdArgument(call);
        if (document != 0 && operationId != null) submit(call, document, () -> status(operationId));
    }

    @PluginMethod
    public void discover(PluginCall call) {
        long document = takeDocument(call);
        if (document != 0 && MobilePolicy.validInput(call)) submit(call, document, this::discover);
    }

    @PluginMethod
    public void close(PluginCall call) {
        long document = takeDocument(call);
        String operationId = operationIdArgument(call);
        if (document != 0 && operationId != null) submit(call, document, () -> close(operationId));
    }

    @PluginMethod
    public void externalStart(PluginCall call) {
        long document = takeDocument(call);
        if (document == 0) return;
        JSObject data = call.getData();
        if (!MobilePolicy.validVersion(data.opt("version"))) {
            call.reject("Unsupported mobile version", "MOBILE_VERSION_UNSUPPORTED");
            return;
        }
        data.remove("version");
        String operationId = uuid(data.opt("operationId"));
        Object key = data.opt("attemptKey");
        String attemptKey = key == null ? "" : key instanceof String ? uuid(key) : null;
        if (!(data.opt("operationId") instanceof String) || operationId == null
            || data.length() != (data.has("attemptKey") ? 6 : 5)
            || (data.has("attemptKey") && (key == null || attemptKey == null)) || !text(data, "method")
            || !text(data, "amount") || !text(data, "terminalId") || !text(data, "businessDate")) {
            MobilePolicy.badInput(call);
            return;
        }
        String startKey = attemptKey;
        submit(call, document, () -> externalStart(operationId,
            startKey == null || startKey.isEmpty() ? null : startKey,
            (String) data.opt("method"), (String) data.opt("amount"),
            (String) data.opt("terminalId"), (String) data.opt("businessDate")));
    }

    @PluginMethod
    public void externalRecord(PluginCall call) {
        long document = takeDocument(call);
        if (document == 0) return;
        JSObject data = call.getData();
        if (!MobilePolicy.validVersion(data.opt("version"))) {
            call.reject("Unsupported mobile version", "MOBILE_VERSION_UNSUPPORTED");
            return;
        }
        data.remove("version");
        String operationId = uuid(data.opt("operationId"));
        Object approval = data.opt("approvalCode");
        String approvalCode = approval == null ? "" : approval instanceof String ? (String) approval : null;
        if (!(data.opt("operationId") instanceof String) || operationId == null
            || data.length() != (data.has("approvalCode") ? 10 : 9)
            || (data.has("approvalCode") && approvalCode == null)
            || !text(data, "terminalId") || !text(data, "businessDate") || !text(data, "currency")
            || !text(data, "reference") || !text(data, "actualAmount") || !text(data, "outcome")
            || !text(data, "capturedAt") || !(data.opt("legIndex") instanceof Integer)) {
            MobilePolicy.badInput(call);
            return;
        }
        submit(call, document, () -> externalRecord(operationId, (Integer) data.opt("legIndex"),
            (String) data.opt("terminalId"), (String) data.opt("businessDate"), (String) data.opt("currency"),
            (String) data.opt("reference"), (String) data.opt("actualAmount"), (String) data.opt("outcome"),
            (String) data.opt("capturedAt"), approvalCode == null || approvalCode.isEmpty() ? null : approvalCode));
    }

    @PluginMethod
    public void forget(PluginCall call) {
        long document = takeDocument(call);
        String operationId = operationIdArgument(call);
        if (document != 0 && operationId != null) submit(call, document, () -> forget(operationId));
    }

    /**
     * Explicit confirmation (037-D T025) of one reserved operation. The
     * frozen terms — revision, generation, fingerprint, shift, customer and
     * cart lines — come from the native entry and draft only; the page
     * supplies the tender legs it collected. A repeated matching
     * confirmation returns the stored receipt, so a lost response is
     * recovered by confirming the same operation again.
     */
    @PluginMethod
    public void confirm(PluginCall call) {
        long document = takeDocument(call);
        if (document == 0) return;
        JSObject data = call.getData();
        if (!MobilePolicy.validVersion(data.opt("version"))) {
            call.reject("Unsupported mobile version", "MOBILE_VERSION_UNSUPPORTED");
            return;
        }
        data.remove("version");
        String operationId = uuid(data.opt("operationId"));
        JSONArray tenders = data.optJSONArray("tenders");
        if (!(data.opt("operationId") instanceof String) || operationId == null
            || data.length() != 2 || tenders == null) {
            MobilePolicy.badInput(call);
            return;
        }
        submit(call, document, () -> confirm(operationId, cleanTenders(tenders)));
    }

    /** The scoped locally pending identities the recovery flow checks one by one after a loss. */
    @PluginMethod
    public void pending(PluginCall call) {
        long document = takeDocument(call);
        if (document != 0 && MobilePolicy.validInput(call)) submit(call, document, this::pending);
    }

    /**
     * Persists the proposed return identity before any request travels
     * (037-D T030): one unresolved return intent per original invoice reuses
     * its id, so a lost confirm response can be resolved by id.
     */
    @PluginMethod
    public void returnPrepare(PluginCall call) {
        long document = takeDocument(call);
        if (document == 0) return;
        JSObject data = call.getData();
        if (!MobilePolicy.validVersion(data.opt("version"))) {
            call.reject("Unsupported mobile version", "MOBILE_VERSION_UNSUPPORTED");
            return;
        }
        data.remove("version");
        String invoiceId = uuid(data.opt("invoiceId"));
        Object proposed = data.opt("proposedOperationId");
        String proposedOperationId = proposed == null ? "" : proposed instanceof String ? uuid(proposed) : null;
        if (!(data.opt("invoiceId") instanceof String) || invoiceId == null
            || data.length() != (proposed == null ? 1 : 2)
            || (proposed != null && proposedOperationId == null)) {
            MobilePolicy.badInput(call);
            return;
        }
        String reuse = proposedOperationId;
        submit(call, document, () -> returnPrepare(invoiceId,
            reuse == null || reuse.isEmpty() ? null : reuse));
    }

    /** Read-only preview: the remaining quantities and refundable balances of one in-scope invoice. */
    @PluginMethod
    public void returnPreview(PluginCall call) {
        long document = takeDocument(call);
        if (document == 0 || !MobilePolicy.validInput(call, "invoiceId")) return;
        String invoiceId = uuid(call.getData().opt("invoiceId"));
        if (invoiceId == null) {
            MobilePolicy.badInput(call);
            return;
        }
        submit(call, document, () -> returnPreview(invoiceId));
    }

    /** The explicit fenced confirmation of one prepared return intent. */
    @PluginMethod
    public void returnConfirm(PluginCall call) {
        long document = takeDocument(call);
        if (document == 0) return;
        JSObject data = call.getData();
        if (!MobilePolicy.validVersion(data.opt("version"))) {
            call.reject("Unsupported mobile version", "MOBILE_VERSION_UNSUPPORTED");
            return;
        }
        data.remove("version");
        String operationId = uuid(data.opt("operationId"));
        String invoiceId = uuid(data.opt("invoiceId"));
        String shiftId = uuid(data.opt("shiftId"));
        JSONArray lines = data.optJSONArray("lines");
        JSONArray refunds = data.optJSONArray("refunds");
        if (!text(data, "operationId") || !text(data, "invoiceId") || !text(data, "shiftId")
            || operationId == null || invoiceId == null || shiftId == null
            || lines == null || lines.length() == 0 || refunds == null || refunds.length() == 0
            || data.length() != 5) {
            MobilePolicy.badInput(call);
            return;
        }
        submit(call, document, () -> returnConfirm(operationId, invoiceId, shiftId, lines, refunds));
    }

    /** Read-only authoritative outcome of one return operation (GET /api/mobile/returns/[id]). */
    @PluginMethod
    public void returnStatus(PluginCall call) {
        long document = takeDocument(call);
        String operationId = operationIdArgument(call);
        if (document != 0 && operationId != null) submit(call, document, () -> returnStatus(operationId));
    }

    // ---- tasks ----

    private Outcome reserve(String draftId, String proposedOperationId)
            throws IOException, JSONException, GeneralSecurityException {
        PosPayDraft drafts = draftPlugin();
        JSONObject scope = currentScope(drafts);
        JSONObject draft = drafts.draftStore().draft(draftId);
        if (draft == null || DraftStore.STATE_SEALED.equals(draft.optString("state"))) {
            throw new Failure(403, "FORBIDDEN");
        }
        String installation = drafts.draftStore().installation();
        if (installation == null) throw BAD_INPUT;
        // One unresolved identity per scoped work: reuse it, or keep the caller's, or mint one.
        JSONObject reused = index.unresolvedForWork(draftId, scope);
        String proposed = proposedOperationId != null ? proposedOperationId
            : reused != null ? reused.optString("proposedOperationId") : UUID.randomUUID().toString();
        JSONObject bound = index.byAnyId(proposed, scope);
        if (bound != null && OperationStore.terminal(bound.optString("state"))) {
            throw new Failure(400, "OPERATION_STALE");
        }
        JSONObject body = OperationProtocol.reserveBody(installation, draft.optString("binding", ""),
            draft, draftId, proposed);
        if (body == null) throw BAD_INPUT;
        // Identity first, network second: a lost response leaves the reference in the index.
        requireCurrent();
        if (!index.propose(proposed, draftId, body.optInt("revision"), body.optString("termsFingerprint"), scope)) {
            throw UNAVAILABLE;
        }
        String token = cashierToken();
        JSONObject data = exchange(Action.OPERATION_RESERVE,
            MobileTransport.operationRequest(Action.OPERATION_RESERVE, token, null, body));
        JSObject validated = OperationProtocol.validatedResponse(Action.OPERATION_RESERVE, data);
        String status = validated.getString("status");
        String canonical = validated.has("operationId") ? validated.getString("operationId") : null;
        requireCurrent();
        index.canonicalize(proposed, canonical, reservedState(status), integer(validated, "revision"),
            integer(validated, "generation"));
        JSObject result = new JSObject().put("operationId", canonical != null ? canonical : proposed).put("status", status);
        if (validated.has("revision")) result.put("revision", validated.getInt("revision"));
        if (validated.has("generation")) result.put("generation", validated.getInt("generation"));
        return Outcome.result(result);
    }

    /** Read-only authoritative outcome; the index mirrors the answer, nothing is ever retried or written. */
    private Outcome status(String operationId) throws IOException, JSONException, GeneralSecurityException {
        String token = cashierToken();
        JSONObject data = exchange(Action.OPERATION_STATUS,
            MobileTransport.operationRequest(Action.OPERATION_STATUS, token, operationId, null));
        JSObject validated = OperationProtocol.validatedResponse(Action.OPERATION_STATUS, data);
        // The sale status endpoint answers sale operations only (037-D T029/T030).
        if (!"sale".equals(validated.getString("kind"))) throw INVALID;
        canonicalizeMirrored(operationId, validated);
        JSObject result = new JSObject()
            .put("operationId", validated.getString("operationId"))
            .put("kind", validated.getString("kind"))
            .put("workRef", validated.getString("workRef"))
            .put("revision", validated.getInt("revision"))
            .put("generation", validated.getInt("generation"))
            .put("state", validated.getString("state"))
            .put("updatedAt", validated.getString("updatedAt"));
        if (hasText(validated, "resultRef")) result.put("resultRef", validated.getString("resultRef"));
        if (hasText(validated, "paymentAttemptId")) result.put("paymentAttemptId", validated.getString("paymentAttemptId"));
        return Outcome.result(result);
    }

    /** Scoped discovery of outstanding work after local index loss; strictly read-only. */
    private Outcome discover() throws IOException, JSONException, GeneralSecurityException {
        String token = cashierToken();
        JSONObject data = exchange(Action.OPERATION_DISCOVER,
            MobileTransport.operationRequest(Action.OPERATION_DISCOVER, token, null, null));
        JSObject validated = OperationProtocol.validatedResponse(Action.OPERATION_DISCOVER, data);
        JSONArray operations = validated.getJSONArray("operations");
        for (int i = 0; i < operations.length(); i++) {
            JSONObject operation = operations.optJSONObject(i);
            if (operation != null) {
                canonicalizeMirrored(operation.optString("operationId"), JSObject.fromJSONObject(operation),
                    operation.optString("workRef"));
            }
        }
        return Outcome.result(validated);
    }

    /** The one explicit no-effect write; the authoritative answer is mirrored unchanged into the index. */
    private Outcome close(String operationId) throws IOException, JSONException, GeneralSecurityException {
        String token = cashierToken();
        JSONObject data = exchange(Action.OPERATION_CLOSE,
            MobileTransport.operationRequest(Action.OPERATION_CLOSE, token, operationId, new JSONObject()));
        JSObject validated = OperationProtocol.validatedResponse(Action.OPERATION_CLOSE, data);
        String canonical = validated.getString("operationId");
        JSONObject entry = index.byAnyId(operationId, currentScopeIfReadable());
        requireCurrent();
        if (entry != null) {
            index.canonicalize(entry.optString("proposedOperationId"), canonical,
                validated.getString("status"), null, validated.getInt("generation"));
        }
        JSObject result = new JSObject()
            .put("operationId", canonical)
            .put("status", validated.getString("status"))
            .put("generation", validated.getInt("generation"));
        if (hasText(validated, "resultRef")) result.put("resultRef", validated.getString("resultRef"));
        return Outcome.result(result);
    }

    /**
     * Records the possibility of an external collection before staff is
     * instructed to collect. The attempt key is the replay identity: the
     * stored one is reused so a lost start answer replays the same attempt,
     * and a second key on an already started exposure is refused here.
     */
    private Outcome externalStart(String operationId, String attemptKey, String method, String amount,
                                  String terminalId, String businessDate)
            throws IOException, JSONException, GeneralSecurityException {
        JSONObject scope = currentScopeIfReadable();
        JSONObject entry = index.byAnyId(operationId, scope);
        if (entry == null || !operationId.equals(entry.optString("operationId", ""))
            || OperationStore.terminal(entry.optString("state"))) {
            throw BAD_INPUT;
        }
        String storedKey = entry.optString("attemptKey", "");
        if (!storedKey.isEmpty()) {
            if (attemptKey != null && !attemptKey.equals(storedKey)) throw BAD_INPUT;
            attemptKey = storedKey;
        } else if (attemptKey == null) {
            attemptKey = UUID.randomUUID().toString();
        }
        JSONObject body = OperationProtocol.externalStartBody(attemptKey, method, amount, terminalId, businessDate);
        if (body == null) throw BAD_INPUT;
        requireCurrent();
        index.recordAttemptKey(entry.optString("proposedOperationId"), attemptKey);
        String token = cashierToken();
        JSONObject data = exchange(Action.OPERATION_EXTERNAL,
            MobileTransport.operationRequest(Action.OPERATION_EXTERNAL, token, operationId, body));
        JSObject validated = OperationProtocol.validatedResponse(Action.OPERATION_EXTERNAL, data);
        JSONObject attempt = new JSONObject(validated.getJSONObject("attempt").toString());
        if (!attempt.optString("attemptKey").equals(attemptKey) || !amount.equals(attempt.optString("amount"))) {
            throw INVALID;
        }
        requireCurrent();
        index.canonicalize(entry.optString("proposedOperationId"), validated.getString("operationId"),
            validated.getString("operationState"), null, validated.getInt("generation"));
        if (attempt.has("attemptRevision")) {
            index.recordAttemptRevision(entry.optString("proposedOperationId"), attempt.getInt("attemptRevision"));
        }
        return Outcome.result(new JSObject()
            .put("operationId", validated.getString("operationId"))
            .put("operationState", validated.getString("operationState"))
            .put("generation", validated.getInt("generation"))
            .put("attempt", JSObject.fromJSONObject(attempt)));
    }

    /**
     * Reports what the terminal actually did, bound to the native attempt
     * identity. An outcome that leaves exposure possible keeps the minimal
     * indication (outcome and reference) in the index until authoritative
     * reconciliation; a decline is a definitive failure and records nothing.
     */
    private Outcome externalRecord(String operationId, int legIndex, String terminalId, String businessDate,
                                   String currency, String reference, String actualAmount, String outcome,
                                   String capturedAt, String approvalCode)
            throws IOException, JSONException, GeneralSecurityException {
        JSONObject scope = currentScopeIfReadable();
        JSONObject entry = index.byAnyId(operationId, scope);
        String storedKey = entry == null ? "" : entry.optString("attemptKey", "");
        int storedRevision = entry == null ? 0 : entry.optInt("attemptRevision", 0);
        if (storedKey.isEmpty() || storedRevision < 1) throw BAD_INPUT;
        JSONObject body = OperationProtocol.externalRecordBody(storedKey, storedRevision, legIndex, terminalId,
            businessDate, currency, reference, actualAmount, outcome, capturedAt, approvalCode);
        if (body == null) throw BAD_INPUT;
        String token = cashierToken();
        JSONObject data = exchange(Action.OPERATION_EXTERNAL,
            MobileTransport.operationRequest(Action.OPERATION_EXTERNAL, token, operationId, body));
        JSObject validated = OperationProtocol.validatedResponse(Action.OPERATION_EXTERNAL, data);
        JSONObject attempt = new JSONObject(validated.getJSONObject("attempt").toString());
        JSONObject evidence = new JSONObject(validated.getJSONObject("evidence").toString());
        if (!attempt.optString("attemptKey").equals(storedKey)) throw INVALID;
        requireCurrent();
        index.canonicalize(entry.optString("proposedOperationId"), validated.getString("operationId"),
            validated.getString("operationState"), null, validated.getInt("generation"));
        if (attempt.has("attemptRevision")) {
            index.recordAttemptRevision(entry.optString("proposedOperationId"), attempt.getInt("attemptRevision"));
        }
        if (!"declined".equals(evidence.optString("outcome"))) {
            index.recordExposure(entry.optString("proposedOperationId"), evidence.optString("outcome"),
                evidence.optString("reference"));
        }
        return Outcome.result(new JSObject()
            .put("operationId", validated.getString("operationId"))
            .put("operationState", validated.getString("operationState"))
            .put("generation", validated.getInt("generation"))
            .put("attempt", JSObject.fromJSONObject(attempt))
            .put("evidence", JSObject.fromJSONObject(evidence)));
    }

    /** Local dismissal of one presented terminal outcome; unresolved evidence always refuses. */
    private Outcome forget(String operationId) throws IOException, JSONException, GeneralSecurityException {
        if (!index.forget(operationId, currentScopeIfReadable())) throw BAD_INPUT;
        return Outcome.result(new JSObject().put("success", true));
    }

    /**
     * Confirms the frozen reservation. The entry must hold the canonical id
     * and the active generation, and the draft must still be exactly the
     * reviewed cart: a changed draft refuses before anything is sent. The
     * answer mirrors into the index and the receipt reaches the page.
     */
    private Outcome confirm(String operationId, JSONArray tenders)
            throws IOException, JSONException, GeneralSecurityException {
        PosPayDraft drafts = draftPlugin();
        JSONObject scope = currentScope(drafts);
        JSONObject entry = index.byAnyId(operationId, scope);
        if (entry == null || !operationId.equals(entry.optString("operationId", ""))
            || OperationStore.terminal(entry.optString("state"))) {
            throw BAD_INPUT;
        }
        Integer generation = entry.has("generation") && !entry.isNull("generation")
            ? Integer.valueOf(entry.optInt("generation")) : null;
        String workRef = entry.optString("workRef");
        JSONObject draft = workRef.isEmpty() ? null : drafts.draftStore().draft(workRef);
        if (generation == null || draft == null
            || draft.optInt("revision", 0) != entry.optInt("revision", -1)
            || !draft.optString("digest", "").equals(entry.optString("termsFingerprint"))) {
            // The cart changed after the reservation: nothing here may confirm different terms.
            throw BAD_INPUT;
        }
        String installation = drafts.draftStore().installation();
        JSONObject body = OperationProtocol.confirmBody(
            installation == null ? "" : installation,
            draft.optString("binding", ""),
            entry.optInt("revision"), generation, entry.optString("termsFingerprint"),
            draft, cleanTenders(tenders));
        if (body == null) throw BAD_INPUT;
        String token = cashierToken();
        JSONObject data = exchange(Action.OPERATION_CONFIRM,
            MobileTransport.operationRequest(Action.OPERATION_CONFIRM, token, operationId, body));
        JSObject validated = OperationProtocol.validatedResponse(Action.OPERATION_CONFIRM, data);
        if (!validated.getString("operationId").equals(entry.optString("operationId"))) throw INVALID;
        requireCurrent();
        index.canonicalize(entry.optString("proposedOperationId"), validated.getString("operationId"),
            validated.getString("state"), validated.getInt("revision"), validated.getInt("generation"));
        return Outcome.result(validated);
    }

    /** Strips anything but the contract fields from the presented tender legs before they travel; empty stays empty. */
    private static JSONArray cleanTenders(JSONArray tenders) throws JSONException {
        JSONArray clean = new JSONArray();
        for (int i = 0; i < tenders.length(); i++) {
            JSONObject tender = tenders.optJSONObject(i);
            if (tender == null) return new JSONArray();
            JSONObject leg = new JSONObject()
                .put("method", tender.optString("method"))
                .put("amount", tender.optString("amount"));
            if (tender.has("change")) leg.put("change", tender.optString("change"));
            clean.put(leg);
        }
        return clean;
    }

    /** The unresolved identities of the current scope; identity only, never cart contents. */
    private Outcome pending() throws IOException, JSONException, GeneralSecurityException {
        JSONArray entries = index.pendingEntries(currentScopeIfReadable());
        return Outcome.result(new JSObject().put("operations", entries));
    }

    // ---- return tasks (037-D T030) ----

    /** One unresolved return intent per invoice reuses its proposed id; a fresh partial gets a fresh id later. */
    private Outcome returnPrepare(String invoiceId, String proposedOperationId)
            throws IOException, JSONException, GeneralSecurityException {
        JSONObject scope = currentScopeIfReadable();
        if (scope == null) throw BAD_INPUT;
        JSONObject reused = index.unresolvedReturnForInvoice(invoiceId, scope);
        String proposed = proposedOperationId != null ? proposedOperationId
            : reused != null ? reused.optString("proposedOperationId") : UUID.randomUUID().toString();
        JSONObject bound = index.byAnyId(proposed, scope);
        if (bound != null && (OperationStore.terminal(bound.optString("state"))
            || !"return".equals(bound.optString("kind")))) {
            throw BAD_INPUT;
        }
        requireCurrent();
        if (!index.proposeReturn(proposed, invoiceId, scope)) throw UNAVAILABLE;
        return Outcome.result(new JSObject().put("operationId", proposed));
    }

    private Outcome returnPreview(String invoiceId) throws IOException, JSONException, GeneralSecurityException {
        PosPayDraft drafts = draftPlugin();
        JSONObject binding = drafts.draftStore().binding();
        if (binding == null) throw BAD_INPUT;
        JSONObject body = OperationProtocol.returnPreviewBody(
            drafts.draftStore().installation() == null ? "" : drafts.draftStore().installation(),
            binding.optString("binding", ""), invoiceId);
        if (body == null) throw BAD_INPUT;
        String token = cashierToken();
        JSONObject data = exchange(Action.RETURN_PREVIEW,
            MobileTransport.operationRequest(Action.RETURN_PREVIEW, token, null, body));
        return Outcome.result(OperationProtocol.validatedResponse(Action.RETURN_PREVIEW, data));
    }

    /**
     * Confirms one prepared return intent: the entry must exist for this
     * scope, carry the return kind and stay unresolved, and the proposed id
     * travels as the operation id the server freezes. The authoritative
     * answer is mirrored into the index before the page sees it.
     */
    private Outcome returnConfirm(String operationId, String invoiceId, String shiftId,
                                   JSONArray lines, JSONArray refunds)
            throws IOException, JSONException, GeneralSecurityException {
        JSONObject scope = currentScopeIfReadable();
        JSONObject entry = index.byAnyId(operationId, scope);
        if (entry == null || !"return".equals(entry.optString("kind"))
            || !operationId.equals(entry.optString("proposedOperationId"))
            || OperationStore.terminal(entry.optString("state"))) {
            throw BAD_INPUT;
        }
        if (!invoiceId.equals(entry.optString("workRef"))) throw BAD_INPUT;
        JSONObject body = OperationProtocol.returnConfirmBody(
            draftsBindingInstallation(), draftsBindingToken(), invoiceId, operationId, shiftId, lines, refunds);
        if (body == null) throw BAD_INPUT;
        String token = cashierToken();
        JSONObject data = exchange(Action.RETURN_CONFIRM,
            MobileTransport.operationRequest(Action.RETURN_CONFIRM, token, null, body));
        JSObject validated = OperationProtocol.validatedResponse(Action.RETURN_CONFIRM, data);
        requireCurrent();
        index.canonicalize(operationId, validated.getString("operationId"), validated.getString("state"),
            null, null);
        return Outcome.result(validated);
    }

    /** Read-only outcome of one return operation; the index mirrors the answer. */
    private Outcome returnStatus(String operationId) throws IOException, JSONException, GeneralSecurityException {
        String token = cashierToken();
        JSONObject data = exchange(Action.RETURN_STATUS,
            MobileTransport.operationRequest(Action.RETURN_STATUS, token, operationId, null));
        JSObject validated = OperationProtocol.validatedResponse(Action.RETURN_STATUS, data);
        // The return status endpoint answers return operations only (037-D T029/T030).
        if (!"return".equals(validated.getString("kind"))) throw INVALID;
        canonicalizeMirrored(operationId, validated);
        JSObject result = new JSObject()
            .put("operationId", validated.getString("operationId"))
            .put("kind", validated.getString("kind"))
            .put("workRef", validated.getString("workRef"))
            .put("revision", validated.getInt("revision"))
            .put("generation", validated.getInt("generation"))
            .put("state", validated.getString("state"))
            .put("updatedAt", validated.getString("updatedAt"));
        if (hasText(validated, "resultRef")) result.put("resultRef", validated.getString("resultRef"));
        if (hasText(validated, "paymentAttemptId")) result.put("paymentAttemptId", validated.getString("paymentAttemptId"));
        return Outcome.result(result);
    }

    private String draftsBindingInstallation() throws IOException, GeneralSecurityException {
        PosPayDraft drafts = draftPlugin();
        return drafts.draftStore().installation() == null ? "" : drafts.draftStore().installation();
    }

    private String draftsBindingToken() throws IOException, GeneralSecurityException {
        PosPayDraft drafts = draftPlugin();
        JSONObject binding = drafts.draftStore().binding();
        return binding == null ? "" : binding.optString("binding", "");
    }

    // ---- helpers ----

    /**
     * Mirrors one authoritative answer into the entry addressed by the
     * canonical or proposed id, when the current binding still reads it. A
     * cleared or switched context leaves the entry untouched and inaccessible.
     */
    private void canonicalizeMirrored(String operationId, JSObject authoritative)
            throws IOException, JSONException, GeneralSecurityException {
        canonicalizeMirrored(operationId, authoritative, null);
    }

    /**
     * Discovery answers carry the scoped work reference, so a proposed entry
     * whose reserve response was lost attaches to the authoritative row of
     * the same scoped work — the lost-response resolution path.
     */
    private void canonicalizeMirrored(String operationId, JSObject authoritative, String workRef)
            throws IOException, JSONException, GeneralSecurityException {
        JSONObject scope = currentScopeIfReadable();
        JSONObject entry = index.byAnyId(operationId, scope);
        if (entry == null && workRef != null) {
            JSONObject proposed = index.unresolvedForWork(workRef, scope);
            if (proposed != null && (proposed.isNull("operationId")
                || operationId.equals(proposed.optString("operationId")))) {
                entry = proposed;
            }
        }
        if (entry == null) return;
        requireCurrent();
        index.canonicalize(entry.optString("proposedOperationId"), authoritative.getString("operationId"),
            authoritative.getString("state"), integer(authoritative, "revision"), integer(authoritative, "generation"));
    }

    /** Present and not JSON null — the reader maps absent server nulls to JSONObject.NULL. */
    private static boolean hasText(JSObject data, String field) {
        return data.has(field) && !data.isNull(field);
    }

    private static String reservedState(String reserveStatus) {
        return "review_required".equals(reserveStatus)
            ? OperationStore.STATE_REVIEW_REQUIRED : reserveStatus;
    }

    private static Integer integer(JSObject data, String field) throws JSONException {
        return data.has(field) ? data.getInt(field) : null;
    }

    private PosPayDraft draftPlugin() throws Failure {
        PluginHandle handle = getBridge() == null ? null : getBridge().getPlugin("PosPayDraft");
        if (handle == null) throw UNAVAILABLE;
        return (PosPayDraft) handle.getInstance();
    }

    /** The live binding scope (identity triple only — the binding secret never enters the index), or null when unbound. */
    private JSONObject currentScope(PosPayDraft drafts) throws IOException, JSONException, GeneralSecurityException {
        JSONObject binding = drafts.draftStore().binding();
        if (binding == null) return null;
        return new JSONObject()
            .put("tenantId", binding.optString("tenantId"))
            .put("branchId", binding.optString("branchId"))
            .put("userId", binding.optString("userId"));
    }

    private JSONObject currentScopeIfReadable() throws IOException, JSONException, GeneralSecurityException {
        PosPayDraft drafts = draftPlugin();
        return currentScope(drafts);
    }

    private String cashierToken() throws IOException, GeneralSecurityException {
        Credential credential = cashier.read();
        if (credential == null || credential.expired()) throw SIGNED_OUT;
        return credential.token;
    }

    private String operationIdArgument(PluginCall call) {
        if (!MobilePolicy.validInput(call, "operationId")) return null;
        String operationId = MobilePolicy.uuid((String) call.getData().opt("operationId"));
        if (operationId == null) MobilePolicy.badInput(call);
        return operationId;
    }

    private static boolean text(JSObject data, String field) {
        Object value = data.opt(field);
        return value instanceof String && !((String) value).isEmpty();
    }

    private static String uuid(Object value) {
        return value instanceof String ? MobilePolicy.uuid((String) value) : null;
    }

    private long takeDocument(PluginCall call) {
        long document = MainActivity.takeDocument(call);
        return ((MainActivity) getActivity()).isCurrentDocument(document) ? document : 0;
    }

    private JSONObject exchange(Action action, Call request) throws IOException, JSONException {
        synchronized (this) {
            requireCurrent();
            inFlight = request;
        }
        try {
            JSONObject response = MobileTransport.exchange(action, request);
            requireCurrent();
            return response;
        } finally {
            synchronized (this) {
                inFlight = null;
            }
        }
    }

    private synchronized void submit(PluginCall call, long document, Task task) {
        long epoch = generation;
        try {
            if (worker.getQueue().remainingCapacity() <= 1) throw new RejectedExecutionException();
            worker.execute(() -> {
                Outcome outcome;
                try {
                    synchronized (this) {
                        workerGeneration = epoch;
                        requireCurrent();
                    }
                    outcome = task.run();
                } catch (Failure failed) {
                    outcome = Outcome.refusal(failed);
                } catch (IOException failed) {
                    outcome = Outcome.refusal(new Failure(0, "NETWORK_UNAVAILABLE"));
                } catch (JSONException | GeneralSecurityException | RuntimeException malformed) {
                    outcome = Outcome.refusal(INVALID);
                }
                complete(call, document, epoch, outcome);
            });
        } catch (RejectedExecutionException full) {
            complete(call, document, epoch, Outcome.refusal(UNAVAILABLE));
        }
    }

    private void complete(PluginCall call, long document, long epoch, Outcome outcome) {
        getBridge().executeOnMainThread(() -> {
            synchronized (this) {
                if (destroyed || !((MainActivity) getActivity()).isCurrentDocument(document)) return;
                if (epoch != generation || !((MainActivity) getActivity()).isForeground()) {
                    call.reject("Request superseded", "REQUEST_SUPERSEDED");
                } else if (outcome.refusal == null) {
                    call.resolve(outcome.result);
                } else if (outcome.refusal.status == 0) {
                    call.reject(outcome.refusal.code, outcome.refusal.code);
                } else {
                    call.reject(outcome.refusal.code, outcome.refusal.code, new JSObject().put("status", outcome.refusal.status));
                }
            }
        });
    }

    private interface Task {
        Outcome run() throws IOException, JSONException, GeneralSecurityException;
    }

    private static final class Outcome {
        final JSObject result;
        final Failure refusal;

        private Outcome(JSObject result, Failure refusal) {
            this.result = result;
            this.refusal = refusal;
        }

        static Outcome result(JSObject result) {
            return new Outcome(result, null);
        }

        static Outcome refusal(Failure refusal) {
            return new Outcome(null, refusal);
        }
    }

    @Override
    protected synchronized void handleOnDestroy() {
        destroyed = true;
        if (inFlight != null) inFlight.cancel();
        worker.shutdownNow();
    }
}
