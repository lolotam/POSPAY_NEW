package systems.pospay.mobile;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.concurrent.ConcurrentHashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import okhttp3.Call;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.security.GeneralSecurityException;
import systems.pospay.mobile.MobileTransport.Action;
import systems.pospay.mobile.MobileTransport.Failure;
import systems.pospay.mobile.SessionVault.Credential;

/**
 * Draft bridge (037-C, T020/T021). Every method takes the version 1 envelope
 * and the current document; inputs are validated here, storage happens in the
 * Keystore-sealed DraftStore, and the enumerated draft transport carries the
 * credential alone. The installation ID, binding secret, revisions, digests
 * and supervisor review grants never cross to the page, and sealed cart
 * contents reach the page only through a validated, same-branch supervisor
 * grant that lives in memory until it expires or the review ends.
 */
@CapacitorPlugin(name = "PosPayDraft")
public final class PosPayDraft extends Plugin {
    private static final Failure INVALID = new Failure(0, "INVALID_RESPONSE");
    private static final Failure UNAVAILABLE = new Failure(0, "VALIDATION_UNAVAILABLE");
    private static final Failure SIGNED_OUT = new Failure(401, "UNAUTHENTICATED");
    private final ThreadPoolExecutor worker = new ThreadPoolExecutor(
        1, 1, 0, TimeUnit.SECONDS, new ArrayBlockingQueue<>(4)
    );
    /** Review grants live only in memory; leaving the view or killing the process ends them. */
    private final Map<String, ReviewGrant> grants = new ConcurrentHashMap<>();
    private DraftStore store;
    private SessionVault cashier;
    private volatile Credential supervisor;
    private Call inFlight;
    private long generation;
    // Only the single worker updates this stamp, under the plugin lock.
    private long workerGeneration;

    synchronized void invalidateRequests() {
        generation++;
        if (inFlight != null) inFlight.cancel();
        clearSupervisor();
    }

    private synchronized void requireCurrent() throws Failure {
        if (destroyed || generation != workerGeneration) throw new Failure(0, "REQUEST_SUPERSEDED");
    }
    private boolean destroyed;

    @Override
    public void load() {
        store = new DraftStore(getContext());
        cashier = new SessionVault(getContext());
    }

    // ---- active-cart methods (cashier) ----

    @PluginMethod
    public void bind(PluginCall call) {
        long document = takeDocument(call);
        if (document != 0 && MobilePolicy.validInput(call)) submit(call, document, this::bind);
    }

    @PluginMethod
    public void list(PluginCall call) {
        long document = takeDocument(call);
        if (document != 0 && MobilePolicy.validInput(call)) submit(call, document, this::list);
    }

    @PluginMethod
    public void save(PluginCall call) {
        long document = takeDocument(call);
        if (document == 0) return;
        if (!MobilePolicy.validVersion(call.getData().opt("version"))) {
            call.reject("Unsupported mobile version", "MOBILE_VERSION_UNSUPPORTED");
            return;
        }
        call.getData().remove("version");
        JSONObject input = DraftProtocol.saveInput(call.getData());
        if (input == null) MobilePolicy.badInput(call);
        else submit(call, document, () -> save(input));
    }

    @PluginMethod
    public void reveal(PluginCall call) {
        long document = takeDocument(call);
        String draftId = draftIdArgument(call);
        if (document != 0 && draftId != null) submit(call, document, () -> reveal(draftId));
    }

    @PluginMethod
    public void quote(PluginCall call) {
        long document = takeDocument(call);
        String draftId = draftIdArgument(call);
        if (document != 0 && draftId != null) submit(call, document, () -> quote(draftId));
    }

    @PluginMethod
    public void discard(PluginCall call) {
        long document = takeDocument(call);
        String draftId = draftIdArgument(call);
        if (document != 0 && draftId != null) submit(call, document, () -> discard(draftId));
    }

    @PluginMethod
    public void lock(PluginCall call) {
        long document = takeDocument(call);
        String draftId = draftIdArgument(call);
        if (document != 0 && draftId != null) submit(call, document, () -> markState(draftId, DraftStore.STATE_LOCKED));
    }

    @PluginMethod
    public void seal(PluginCall call) {
        long document = takeDocument(call);
        String draftId = draftIdArgument(call);
        if (document != 0 && draftId != null) submit(call, document, () -> markState(draftId, DraftStore.STATE_SEALED));
    }

    // ---- supervisor review methods (isolated online session) ----

    @PluginMethod
    public void supervisorLogin(PluginCall call) {
        long document = takeDocument(call);
        if (document == 0 || !MobilePolicy.validInput(call, "email", "password")) return;
        String email = (String) call.getData().remove("email");
        String password = (String) call.getData().remove("password");
        if (!MobilePolicy.validEmail(email) || password.isEmpty() || password.length() > 128
            || !StandardCharsets.UTF_8.newEncoder().canEncode(password)) {
            MobilePolicy.badInput(call);
            return;
        }
        submit(call, document, () -> supervisorLogin(email, password));
    }

    @PluginMethod
    public void supervisorList(PluginCall call) {
        long document = takeDocument(call);
        if (document != 0 && MobilePolicy.validInput(call)) submit(call, document, this::supervisorList);
    }

    @PluginMethod
    public void reviewOpen(PluginCall call) {
        long document = takeDocument(call);
        String draftId = draftIdArgument(call);
        if (document != 0 && draftId != null) submit(call, document, () -> reviewOpen(draftId));
    }

    @PluginMethod
    public void reviewCheck(PluginCall call) {
        long document = takeDocument(call);
        String draftId = draftIdArgument(call);
        if (document != 0 && draftId != null) submit(call, document, () -> reviewCheck(draftId));
    }

    @PluginMethod
    public void reviewDiscard(PluginCall call) {
        long document = takeDocument(call);
        String draftId = draftIdArgument(call);
        if (document != 0 && draftId != null) submit(call, document, () -> reviewDiscard(draftId));
    }

    @PluginMethod
    public void reviewEnd(PluginCall call) {
        long document = takeDocument(call);
        if (!call.getData().has("draftId")) {
            if (document != 0 && MobilePolicy.validInput(call)) {
                invalidateRequests();
                call.resolve(new JSObject().put("success", true));
            }
            return;
        }
        String draftId = draftIdArgument(call);
        if (document != 0 && draftId != null) submit(call, document, () -> endReview(draftId));
    }

    private void clearSupervisor() {
        supervisor = null;
        grants.clear();
    }

    synchronized void invalidateContext() throws IOException, GeneralSecurityException {
        invalidateRequests();
        store.clearBinding();
    }

    /**
     * Package-private native access for the operation bridge (037-D T026):
     * the single shared encrypted store instance, so its in-memory cache stays
     * consistent and the drafts' scope binding gates operation evidence too.
     */
    synchronized DraftStore draftStore() {
        return store;
    }

    // ---- lifecycle hook for the session plugin ----

    /** Active private state clears on explicit sign-out and on sign-in; sealed carts and disposal records stay. */
    synchronized void purgeActiveDrafts() {
        invalidateRequests();
        try {
            store.clearBinding();
            store.purgeActive();
        } catch (IOException | GeneralSecurityException | RuntimeException storageFailure) {
            // A failed purge leaves the drafts beyond the page's reach anyway: the session is gone.
        }
    }

    // ---- tasks ----

    private Outcome bind() throws IOException, JSONException, GeneralSecurityException {
        String token = cashierToken();
        JSONObject body = new JSONObject();
        String installation = store.installation();
        if (installation != null) body.put("installationId", installation);
        try {
            JSONObject data = draftExchange(Action.DRAFT_BIND, token, "/bind", body);
            JSObject validated = DraftProtocol.validatedResponse(Action.DRAFT_BIND, data);
            JSONObject binding = new JSONObject()
                .put("installationId", validated.getString("installationId"))
                .put("binding", validated.getString("binding"))
                .put("tenantId", validated.getString("tenantId"))
                .put("branchId", validated.getString("branchId"))
                .put("userId", validated.getString("userId"))
                .put("issuedAt", System.currentTimeMillis());
            synchronized (this) {
                requireCurrent();
                store.saveInstallation(validated.getString("installationId"), binding);
            }
            return Outcome.result(new JSObject().put("bound", true));
        } catch (Failure failed) {
            if (failed.status == 403) store.markScopeState(DraftStore.STATE_SEALED);
            else if (failed.status == 401) store.markScopeState(DraftStore.STATE_LOCKED);
            throw failed;
        }
    }

    private Outcome list() throws IOException, JSONException, GeneralSecurityException {
        JSONArray handles = store.handles();
        flushDisposals(cashierTokenQuiet());
        return Outcome.result(new JSObject().put("drafts", handles));
    }

    private Outcome save(JSONObject input) throws IOException, JSONException, GeneralSecurityException {
        JSONObject binding = store.binding();
        if (binding == null) throw new Failure(400, "INVALID_REQUEST");
        String draftId = input.has("draftId")
            ? MobilePolicy.uuid(input.getString("draftId"))
            : UUID.randomUUID().toString();
        JSONObject existing = store.draft(draftId);
        if (input.has("draftId") && existing == null) throw new Failure(400, "INVALID_REQUEST");
        if (existing != null && DraftStore.STATE_SEALED.equals(existing.optString("state"))) {
            throw new Failure(403, "FORBIDDEN");
        }
        int nextRevision = existing == null ? 1 : existing.optInt("revision", 0) + 1;
        String customerId = input.has("customerId") ? MobilePolicy.uuid(input.getString("customerId")) : null;
        DraftStore.SaveResult saved = store.save(draftId, input.getString("shiftId"), customerId,
            input.optJSONArray("lines"), nextRevision);
        if (saved == null) throw new Failure(400, "INVALID_REQUEST");
        return Outcome.result(new JSObject()
            .put("draftId", saved.draftId)
            .put("revision", saved.revision)
            .put("expiresAt", saved.expiresAt));
    }

    private Outcome reveal(String draftId) throws IOException, GeneralSecurityException {
        JSONObject draft = store.draft(draftId);
        if (draft == null || !DraftStore.STATE_EDITABLE.equals(draft.optString("state"))) {
            throw new Failure(403, "FORBIDDEN");
        }
        JSObject result = new JSObject()
            .put("draftId", draftId)
            .put("revision", draft.optInt("revision", 0))
            .put("shiftId", draft.optString("shiftId"))
            .put("lines", draft.optJSONArray("lines"));
        if (draft.has("customerId")) result.put("customerId", draft.optString("customerId"));
        return Outcome.result(result);
    }

    private Outcome quote(String draftId) throws IOException, JSONException, GeneralSecurityException {
        JSONObject draft = store.draft(draftId);
        if (draft == null) throw new Failure(404, "NOT_FOUND");
        String state = draft.optString("state");
        if (DraftStore.STATE_SEALED.equals(state)) throw new Failure(403, "FORBIDDEN");
        String installation = store.installation();
        if (installation == null) throw new Failure(400, "INVALID_REQUEST");
        String token = cashierToken();
        int revision = draft.optInt("revision", 0);
        try {
            JSONObject data = draftExchange(Action.DRAFT_QUOTE, token, "/" + draftId + "/quote",
                DraftProtocol.quoteBody(installation, draft));
            JSObject validated = DraftProtocol.validatedResponse(Action.DRAFT_QUOTE, data);
            if ("ready".equals(validated.getString("status")) && DraftStore.STATE_LOCKED.equals(state)) {
                store.markState(draftId, DraftStore.STATE_EDITABLE);
            }
            return Outcome.result(validated.put("revision", revision));
        } catch (Failure failed) {
            if (failed.status == 403) store.markState(draftId, DraftStore.STATE_SEALED);
            else if (failed.status == 401) store.markState(draftId, DraftStore.STATE_LOCKED);
            throw failed;
        }
    }

    private Outcome discard(String draftId) throws IOException, GeneralSecurityException {
        store.remove(draftId);
        return Outcome.result(new JSObject().put("success", true));
    }

    private Outcome markState(String draftId, String state) throws IOException, GeneralSecurityException, JSONException {
        store.markState(draftId, state);
        return Outcome.result(new JSObject().put("success", true));
    }

    private Outcome supervisorLogin(String email, String password) throws IOException, JSONException, GeneralSecurityException {
        clearSupervisor();
        Call request = MobileTransport.request(Action.LOGIN, null, email, password);
        JSONObject data = exchange(Action.LOGIN, request);
        Object issued = data.opt("token");
        Object expiry = data.opt("expiresAt");
        if (data.length() != 2 || !(issued instanceof String) || !(expiry instanceof String)
            || !MobilePolicy.validToken((String) issued) || ((String) expiry).length() > 32) throw INVALID;
        Credential credential = new Credential((String) issued, Instant.parse((String) expiry).toEpochMilli());
        if (credential.expired()) throw INVALID;
        synchronized (this) {
            requireCurrent();
            supervisor = credential;
        }
        return Outcome.result(new JSObject().put("authenticated", true));
    }

    /**
     * Sealed handles for the page. A candidate is exposed only after the
     * audited review-access "open" has succeeded for it online â€” the server
     * enforces same-branch manageSales there, so branch membership alone never
     * reveals a handle. Grants are cached for their short lifetime and reused,
     * so repeated listings do not re-open the same draft.
     */
    private Outcome supervisorList() throws IOException, JSONException, GeneralSecurityException {
        Credential credential = supervisorCredential();
        JSONArray scopes = supervisorScopes(credential.token);
        flushDisposals(credential.token);
        JSONArray candidates = store.sealedCandidates(scopes);
        JSONArray handles = new JSONArray();
        for (int i = 0; i < candidates.length(); i++) {
            JSONObject candidate = candidates.optJSONObject(i);
            if (candidate == null) continue;
            String draftId = MobilePolicy.uuid(candidate.optString("draftId", ""));
            if (draftId == null) continue;
            try {
                ensureGrant(credential, draftId, scopes);
                handles.put(new JSONObject()
                    .put("draftId", draftId)
                    .put("revision", candidate.optInt("revision", 0))
                    .put("sealedAt", candidate.optLong("sealedAt")));
            } catch (Failure refused) {
                // 403/404/400: this candidate failed authorization or vanished; hide it.
                // Everything else (network, session, outage) fails the listing.
                if (refused.status != 403 && refused.status != 404 && refused.status != 400) throw refused;
            }
        }
        return Outcome.result(new JSObject().put("drafts", handles));
    }

    private Outcome reviewOpen(String draftId) throws IOException, JSONException, GeneralSecurityException {
        Credential credential = supervisorCredential();
        JSONObject draft = store.draftForReview(draftId);
        if (draft == null) throw new Failure(404, "NOT_FOUND");
        JSONArray scopes = supervisorScopes(credential.token);
        ReviewGrant grant = ensureGrant(credential, draftId, scopes);
        return Outcome.result(new JSObject().put("expiresAt", grant.expiresAt));
    }

    private Outcome reviewCheck(String draftId) throws IOException, JSONException, GeneralSecurityException {
        ReviewGrant grant = grant(draftId);
        Credential credential = supervisorCredential();
        JSONObject draft = store.draftForReview(draftId);
        if (draft == null) throw new Failure(404, "NOT_FOUND");
        reviewAccess(credential, draftId, draft, DraftProtocol.ACTION_CHECK, grant.value);
        JSObject result = new JSObject()
            .put("draftId", draftId)
            .put("expiresAt", grant.expiresAt)
            .put("revision", draft.optInt("revision", 0))
            .put("shiftId", draft.optString("shiftId"))
            .put("lines", draft.optJSONArray("lines"));
        if (draft.has("customerId")) result.put("customerId", draft.optString("customerId"));
        return Outcome.result(result);
    }

    private Outcome reviewDiscard(String draftId) throws IOException, JSONException, GeneralSecurityException {
        ReviewGrant grant = grant(draftId);
        Credential credential = supervisorCredential();
        JSONObject draft = store.draftForReview(draftId);
        if (draft == null) throw new Failure(404, "NOT_FOUND");
        reviewAccess(credential, draftId, draft, DraftProtocol.ACTION_DISCARD, grant.value);
        if (!store.removeSealed(draftId)) throw INVALID;
        grants.remove(draftId);
        return Outcome.result(new JSObject().put("success", true));
    }

    private Outcome endReview(String draftId) {
        grants.remove(draftId);
        return Outcome.result(new JSObject().put("success", true));
    }

    // ---- helpers ----

    private static final class ReviewGrant {
        final String value;
        final long expiresAt;

        ReviewGrant(String value, long expiresAt) {
            this.value = value;
            this.expiresAt = expiresAt;
        }

        boolean expired() {
            return expiresAt <= System.currentTimeMillis();
        }
    }

    private ReviewGrant grant(String draftId) throws Failure {
        ReviewGrant grant = grants.get(draftId);
        if (grant == null || grant.expired()) throw new Failure(400, "GRANT_INVALID");
        return grant;
    }

    /**
     * Returns a live grant for the draft: a cached one while it lasts, or a
     * fresh audited "open" after aligning the supervisor's selected context
     * with the draft scope through the existing selection route. Multi-branch
     * supervisors therefore always open against the branch the sealed cart
     * belongs to.
     */
    private ReviewGrant ensureGrant(Credential credential, String draftId, JSONArray scopes)
            throws IOException, JSONException, GeneralSecurityException {
        ReviewGrant cached = grants.get(draftId);
        JSONObject draft = store.draftForReview(draftId);
        if (draft == null) throw new Failure(404, "NOT_FOUND");
        alignContext(credential, draft.optJSONObject("scope"), scopes);
        if (cached != null && !cached.expired()) {
            reviewAccess(credential, draftId, draft, DraftProtocol.ACTION_CHECK, cached.value);
            return cached;
        }
        JSObject data = reviewAccess(credential, draftId, draft, DraftProtocol.ACTION_OPEN, null);
        long expiresAt = DraftProtocol.expiresAt(data);
        if (expiresAt <= System.currentTimeMillis()) throw INVALID;
        ReviewGrant grant = new ReviewGrant(data.getString("grant"), expiresAt);
        synchronized (this) {
            requireCurrent();
            grants.put(draftId, grant);
        }
        return grant;
    }

    /** Moves the supervisor's selected context to the draft's branch, but only inside their authorized scopes. */
    private void alignContext(Credential credential, JSONObject scope, JSONArray scopes)
            throws IOException, JSONException {
        if (scope == null || !DraftProtocol.scopeAuthorized(scopes, scope)) throw new Failure(403, "FORBIDDEN");
        JSObject context = AccountProtocol.response(Action.CONTEXT,
            exchange(Action.CONTEXT, MobileTransport.accountRequest(Action.CONTEXT, credential.token, null)));
        if (scope.optString("tenantId").equals(context.optString("tenantId"))
            && scope.optString("branchId").equals(context.optString("branchId"))) return;
        exchange(Action.SELECT_CONTEXT, MobileTransport.accountRequest(Action.SELECT_CONTEXT,
            credential.token, new JSONObject()
                .put("tenantId", scope.optString("tenantId"))
                .put("branchId", scope.optString("branchId"))));
    }

    private long takeDocument(PluginCall call) {
        long document = MainActivity.takeDocument(call);
        return ((MainActivity) getActivity()).isCurrentDocument(document) ? document : 0;
    }

    private String draftIdArgument(PluginCall call) {
        if (!MobilePolicy.validInput(call, "draftId")) return null;
        String draftId = MobilePolicy.uuid((String) call.getData().opt("draftId"));
        if (draftId == null) MobilePolicy.badInput(call);
        return draftId;
    }

    private String cashierToken() throws IOException, GeneralSecurityException {
        Credential credential = cashier.read();
        if (credential == null || credential.expired()) throw SIGNED_OUT;
        return credential.token;
    }

    private String cashierTokenQuiet() {
        try {
            return cashierToken();
        } catch (IOException | GeneralSecurityException | RuntimeException unavailable) {
            return null;
        }
    }

    private Credential supervisorCredential() throws IOException, GeneralSecurityException {
        Credential credential = supervisor;
        if (credential == null) throw SIGNED_OUT;
        if (credential.expired()) {
            clearSupervisor();
            throw SIGNED_OUT;
        }
        return credential;
    }

    /** Supervisor context read with the supervisor credential only; the cashier session is never touched. */
    private JSONArray supervisorScopes(String token) throws IOException, JSONException, GeneralSecurityException {
        try {
            Call request = MobileTransport.accountRequest(Action.CONTEXT, token, null);
            JSONObject data = exchange(Action.CONTEXT, request);
            return DraftProtocol.authorizedScopes(AccountProtocol.response(Action.CONTEXT, data));
        } catch (Failure failed) {
            if (failed.status == 401) clearSupervisor();
            throw failed;
        }
    }

    /** Best-effort audited expiry reports; offline or unauthorized connections simply leave them pending. */
    private void flushDisposals(String token) {
        try {
            if (token == null) return;
            String installation = store.installation();
            if (installation == null) return;
            JSONArray disposals = store.pendingDisposals();
            if (disposals == null) return;
            for (int i = disposals.length() - 1; i >= 0; i--) {
                JSONObject disposal = disposals.optJSONObject(i);
                if (disposal == null) continue;
                String draftId = MobilePolicy.uuid(disposal.optString("draftId", ""));
                String binding = disposal.optString("binding", "");
                if (draftId == null || binding.isEmpty()) continue;
                try {
                    JSONObject data = exchange(Action.DRAFT_REVIEW, MobileTransport.draftRequest(
                        Action.DRAFT_REVIEW, token, "/" + draftId + "/review-access",
                        DraftProtocol.reviewBody(installation, binding, disposal.optInt("revision", 0),
                            disposal.optString("digest", ""), DraftProtocol.ACTION_EXPIRE, null)));
                    if (DraftProtocol.successResponse(data)) store.disposeReported(draftId);
                } catch (Failure refusal) {
                    // A different issuer's record must not block this issuer's reports.
                    if (refusal.status != 400 && refusal.status != 403 && refusal.status != 404) throw refusal;
                }
            }
        } catch (IOException | JSONException | GeneralSecurityException | RuntimeException unreported) {
            // The disposal stays pending and is reported on a later authorized connection.
        }
    }

    private JSONObject draftExchange(Action action, String token, String path, JSONObject body)
            throws IOException, JSONException {
        return exchange(action, MobileTransport.draftRequest(action, token, path, body));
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

    /**
     * Review-access transport for a sealed draft: metadata carries the draft's
     * own issuer binding, and the supervisor credential rides the Authorization
     * header alone. A 401 ends the isolated supervisor session.
     */
    private JSObject reviewAccess(Credential credential, String draftId, JSONObject draft, String action, String grant)
            throws IOException, JSONException, GeneralSecurityException, Failure {
        String installation = store.installation();
        if (installation == null) throw new Failure(400, "INVALID_REQUEST");
        JSONObject body = DraftProtocol.reviewBody(installation, draft.optString("binding"),
            draft.optInt("revision", 0), draft.optString("digest"), action, grant);
        try {
            JSONObject data = draftExchange(Action.DRAFT_REVIEW, credential.token, "/" + draftId + "/review-access", body);
            JSObject validated = DraftProtocol.validatedResponse(Action.DRAFT_REVIEW, data);
            boolean expectedShape = DraftProtocol.ACTION_OPEN.equals(action)
                ? validated.has("grant") : DraftProtocol.successResponse(validated);
            if (!expectedShape) throw INVALID;
            return validated;
        } catch (Failure failed) {
            if (failed.status == 401) clearSupervisor();
            throw failed;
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
        clearSupervisor();
        if (inFlight != null) inFlight.cancel();
        worker.shutdownNow();
    }
}
