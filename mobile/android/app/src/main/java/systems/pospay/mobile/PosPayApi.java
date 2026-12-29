package systems.pospay.mobile;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginHandle;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.GeneralSecurityException;
import java.time.Instant;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import okhttp3.Call;
import org.json.JSONException;
import org.json.JSONObject;
import systems.pospay.mobile.MobileTransport.Action;
import systems.pospay.mobile.MobileTransport.Failure;
import systems.pospay.mobile.SessionVault.Credential;

@CapacitorPlugin(name = "PosPayApi")
public final class PosPayApi extends Plugin {
    private static final Failure INVALID = new Failure(0, "INVALID_RESPONSE");
    private static final Failure UNAVAILABLE = new Failure(0, "VALIDATION_UNAVAILABLE");
    private static final Failure SIGNED_OUT = new Failure(401, "UNAUTHENTICATED");
    private static final Failure LOGOUT_UNCONFIRMED = new Failure(0, "LOGOUT_UNCONFIRMED");
    private static volatile boolean storageBlocked;
    private static volatile boolean revocationUnconfirmed;
    private final ThreadPoolExecutor network = new ThreadPoolExecutor(
        1, 1, 0, TimeUnit.SECONDS, new ArrayBlockingQueue<>(4)
    );
    private SessionVault vault;
    private Call inFlight;
    private boolean loginInFlight;
    private Call accountInFlight;
    private Call posInFlight;
    private Call restaurantInFlight;
    private Call servicesInFlight;
    private Call managementInFlight;
    private long accountGeneration;
    private AccountLink pendingAccountLink;
    private long armedLinkDocument;
    private long generation;
    private boolean destroyed;

    @Override
    public void load() {
        vault = new SessionVault(getContext());
    }

    @PluginMethod
    public void configuration(PluginCall call) {
        long document = takeDocument(call);
        if (document != 0 && MobilePolicy.validInput(call)) {
            complete(call, document, -1, new JSObject().put("configured", configured()), null);
        }
    }

    @PluginMethod
    public void login(PluginCall call) {
        long document = takeDocument(call);
        if (document == 0 || !MobilePolicy.validInput(call, "email", "password")) return;
        String email = (String) call.getData().remove("email");
        String password = (String) call.getData().remove("password");
        if (!MobilePolicy.validEmail(email) || password.isEmpty() || password.length() > 128
            || !StandardCharsets.UTF_8.newEncoder().canEncode(password)) {
            MobilePolicy.badInput(call);
            return;
        }
        prepare(call, document, Action.LOGIN, email, password);
    }

    @PluginMethod
    public void status(PluginCall call) {
        long document = takeDocument(call);
        if (document != 0 && MobilePolicy.validInput(call)) prepare(call, document, Action.STATUS, null, null);
    }

    @PluginMethod
    public void readBranch(PluginCall call) {
        long document = takeDocument(call);
        if (document == 0 || !MobilePolicy.validInput(call, "tenantId", "branchId")) return;
        String tenant = MobilePolicy.uuid((String) call.getData().opt("tenantId"));
        String branch = MobilePolicy.uuid((String) call.getData().opt("branchId"));
        if (tenant == null || branch == null) {
            MobilePolicy.badInput(call);
            return;
        }
        prepare(call, document, Action.READ_BRANCH, tenant, branch);
    }

    @PluginMethod
    public void logout(PluginCall call) {
        long document = takeDocument(call);
        if (document != 0 && MobilePolicy.validInput(call)) prepareLogout(call, document);
    }

    private synchronized void prepareLogout(PluginCall call, long document) {
        if (!currentDocument(document)) return;
        long epoch = invalidateRequests();
        pendingAccountLink = null;
        boolean remoteRequired = revocationUnconfirmed || loginInFlight || storageBlocked;
        Credential existing = null;
        if (!storageBlocked) {
            try {
                existing = vault.read();
                if (existing == null) remoteRequired |= !storedCredentialAbsent();
                else if (existing.expired()) existing = null;
            } catch (IOException | GeneralSecurityException | RuntimeException unreadable) {
                remoteRequired = true;
            }
        }
        boolean localCleared = clearLocal();
        purgeDrafts();
        if (existing == null) {
            revocationUnconfirmed = remoteRequired;
            finishLogout(call, document, epoch, localCleared, remoteRequired, false);
            return;
        }
        revocationUnconfirmed = true;
        String token = existing.token;
        try {
            network.execute(() -> revoke(call, document, epoch, localCleared, token));
        } catch (RejectedExecutionException full) {
            finishLogout(call, document, epoch, localCleared, true, false);
        }
    }

    private void revoke(PluginCall call, long document, long epoch, boolean localCleared, String token) {
        boolean acknowledged = false;
        try {
            Call request = MobileTransport.request(Action.LOGOUT, token, null, null);
            JSONObject data = MobileTransport.exchange(Action.LOGOUT, request);
            acknowledged = data.length() == 1 && Boolean.FALSE.equals(data.opt("authenticated"));
        } catch (IOException | JSONException | RuntimeException unconfirmed) {
            // Transport and response failures do not establish server revocation.
        }
        synchronized (this) {
            if (!destroyed && epoch == generation) revocationUnconfirmed = !acknowledged;
            finishLogout(call, document, epoch, localCleared, true, acknowledged);
        }
    }

    private void finishLogout(PluginCall call, long document, long epoch, boolean localCleared, boolean remoteRequired, boolean acknowledged) {
        boolean confirmed = MobilePolicy.logoutConfirmed(localCleared, remoteRequired, acknowledged);
        complete(call, document, epoch, confirmed ? authenticated(false) : null, confirmed ? null : LOGOUT_UNCONFIRMED);
    }

    private boolean storedCredentialAbsent() {
        // SessionVault.read() also returns null when ciphertext exists but its key is missing.
        Path directory = getContext().getNoBackupFilesDir().toPath();
        return Files.notExists(directory.resolve("mobile-session.v1"))
            && Files.notExists(directory.resolve("mobile-session.v1.bak"))
            && Files.notExists(directory.resolve("mobile-session.v1.new"));
    }

    private long invalidateRequests() {
        invalidateAccountRequests();
        if (posInFlight != null) posInFlight.cancel();
        if (restaurantInFlight != null) restaurantInFlight.cancel();
        if (servicesInFlight != null) servicesInFlight.cancel();
        if (managementInFlight != null) managementInFlight.cancel();
        generation++;
        if (inFlight != null) inFlight.cancel();
        return generation;
    }

    private boolean clearLocal() {
        storageBlocked = true;
        try {
            vault.clear();
            storageBlocked = false;
            return true;
        } catch (IOException | GeneralSecurityException | RuntimeException storageFailure) {
            return false;
        }
    }

    /** Active private state clears on explicit sign-out and on sign-in; the print bridge dies with the session too (037-G). */
    private void purgeDrafts() {
        PluginHandle handle = getBridge() == null ? null : getBridge().getPlugin("PosPayDraft");
        if (handle != null) ((PosPayDraft) handle.getInstance()).purgeActiveDrafts();
        handle = getBridge() == null ? null : getBridge().getPlugin("PosPayPrint");
        if (handle != null) ((PosPayPrint) handle.getInstance()).invalidateRequests();
    }

    private synchronized void prepare(PluginCall call, long document, Action action, String first, String second) {
        if (!currentDocument(document)) return;
        if (!configured()) {
            complete(call, document, generation, null, UNAVAILABLE);
            return;
        }
        boolean login = action == Action.LOGIN;
        long epoch = login ? invalidateRequests() : generation;
        if (login) pendingAccountLink = null;
        Credential existing = null;
        try {
            if (login) {
                if (!clearLocal()) throw UNAVAILABLE;
                purgeDrafts();
            } else {
                if (storageBlocked) throw UNAVAILABLE;
                existing = vault.read();
                if (existing != null && existing.expired()) {
                    if (!clearLocal()) throw UNAVAILABLE;
                    existing = null;
                }
            }
        } catch (IOException | GeneralSecurityException | RuntimeException storageFailure) {
            complete(call, document, epoch, null, UNAVAILABLE);
            return;
        }
        if (!login && existing == null) {
            if (action == Action.READ_BRANCH) complete(call, document, epoch, null, SIGNED_OUT);
            else complete(call, document, epoch, authenticated(false), null);
            return;
        }
        String token = existing == null ? null : existing.token;
        try {
            if (network.getQueue().remainingCapacity() <= 1) throw new RejectedExecutionException();
            network.execute(() -> exchange(call, document, epoch, action, token, first, second));
        } catch (RejectedExecutionException full) {
            complete(call, document, epoch, null, UNAVAILABLE);
        }
    }

    private void exchange(PluginCall call, long document, long epoch, Action action, String token, String first, String second) {
        JSObject result = null;
        Failure refusal = null;
        try {
            Call request = MobileTransport.request(action, token, first, second);
            synchronized (this) {
                if (!currentDocument(document) || epoch != generation) throw SIGNED_OUT;
                inFlight = request;
                loginInFlight = action == Action.LOGIN;
            }
            JSONObject data = MobileTransport.exchange(action, request);
            switch (action) {
                case LOGIN:
                    Object issued = data.opt("token");
                    Object expiry = data.opt("expiresAt");
                    if (data.length() != 2 || !(issued instanceof String) || !(expiry instanceof String)
                        || !MobilePolicy.validToken((String) issued) || ((String) expiry).length() > 32) throw INVALID;
                    Credential credential = new Credential((String) issued, Instant.parse((String) expiry).toEpochMilli());
                    synchronized (this) {
                        if (!currentDocument(document) || epoch != generation) throw SIGNED_OUT;
                        if (credential.expired()) throw INVALID;
                        try {
                            vault.save(credential);
                        } catch (IOException | GeneralSecurityException | RuntimeException storageFailure) {
                            throw UNAVAILABLE;
                        }
                    }
                    result = authenticated(true);
                    break;
                case READ_BRANCH:
                    Object id = data.opt("id");
                    Object name = data.opt("name");
                    if (data.length() != 2 || !(id instanceof String) || !(name instanceof String)
                        || !second.equals(MobilePolicy.uuid((String) id)) || !MobilePolicy.validBranchName((String) name)) throw INVALID;
                    result = new JSObject().put("id", second).put("name", name);
                    break;
                case STATUS:
                    if (data.length() != 1 || !Boolean.TRUE.equals(data.opt("authenticated"))) throw INVALID;
                    result = authenticated(true);
                    break;
                default:
                    throw INVALID;
            }
        } catch (Failure failed) {
            refusal = failed;
        } catch (IOException failed) {
            refusal = new Failure(0, "NETWORK_UNAVAILABLE");
        } catch (JSONException | RuntimeException malformed) {
            refusal = INVALID;
        }
        synchronized (this) {
            inFlight = null;
            loginInFlight = false;
            if (token != null && refusal != null && refusal.status == 401 && epoch == generation && currentDocument(document)) {
                epoch = invalidateRequests();
                clearLocal();
            }
            complete(call, document, epoch, result, refusal);
        }
    }

    synchronized void invalidateAccountRequests() {
        if (accountInFlight != null) accountInFlight.cancel();
        armedLinkDocument = 0;
        accountGeneration++;
    }

    synchronized void receiveLink(AccountLink link) {
        invalidateAccountRequests();
        pendingAccountLink = configured() ? link : null;
    }

    synchronized void pendingLink(PluginCall call, long document) {
        if (!currentDocument(document)) return;
        AccountLink link = configured() ? pendingAccountLink : null;
        if (link != null) armedLinkDocument = document;
        completeAccount(call, document, generation, accountGeneration,
            new JSObject().put("kind", link == null ? "none" : link.kind), null);
    }

    synchronized void account(PluginCall call, long document, Action action, JSONObject input) {
        if (!currentDocument(document)) return;
        if (action == Action.SELECT_CONTEXT) invalidateAccountRequests();
        long epoch = generation;
        long accountEpoch = accountGeneration;
        try {
            if (!configured()) throw UNAVAILABLE;
            if (action == Action.SELECT_CONTEXT) {
                PluginHandle handle = getBridge().getPlugin("PosPayDraft");
                if (handle != null) ((PosPayDraft) handle.getInstance()).invalidateContext();
            }
            if (!((MainActivity) getActivity()).isForeground()) throw new Failure(0, "REQUEST_SUPERSEDED");
            Credential credential = null;
            if (action.protectedAccount) {
                if (storageBlocked) throw UNAVAILABLE;
                credential = vault.read();
                if (credential == null) throw SIGNED_OUT;
                if (credential.expired()) {
                    if (!clearLocal()) throw UNAVAILABLE;
                    throw SIGNED_OUT;
                }
            }
            AccountLink link = null;
            if (action == Action.RESET_PASSWORD || action == Action.ACCEPT_INVITE) {
                String kind = action == Action.RESET_PASSWORD ? "reset" : "invite";
                link = pendingAccountLink;
                if (link == null || armedLinkDocument != document || !kind.equals(link.kind)) throw new Failure(400, "INVALID_LINK");
                input.put("token", link.token);
                if (link.tenantSlug != null) input.put("tenantSlug", link.tenantSlug);
            }
            final AccountLink submittedLink = link;
            String token = credential == null ? null : credential.token;
            if (network.getQueue().remainingCapacity() <= 1) throw new RejectedExecutionException();
            network.execute(() -> exchangeAccount(call, document, epoch, accountEpoch, action, input, token, submittedLink));
        } catch (Failure failed) {
            completeAccount(call, document, epoch, accountEpoch, null, failed);
        } catch (IOException | GeneralSecurityException | JSONException | RuntimeException failed) {
            completeAccount(call, document, epoch, accountEpoch, null, UNAVAILABLE);
        }
    }

    private void exchangeAccount(PluginCall call, long document, long epoch, long accountEpoch, Action action,
                                 JSONObject input, String token, AccountLink submittedLink) {
        JSObject result = null;
        Failure refusal = null;
        try {
            Call request = MobileTransport.accountRequest(action, token, input);
            synchronized (this) {
                if (!currentDocument(document) || epoch != generation || accountEpoch != accountGeneration
                    || (submittedLink != null && submittedLink != pendingAccountLink)) throw new Failure(0, "REQUEST_SUPERSEDED");
                accountInFlight = request;
            }
            result = AccountProtocol.response(action, MobileTransport.exchange(action, request));
        } catch (Failure failed) {
            refusal = failed;
        } catch (IOException failed) {
            refusal = new Failure(0, "NETWORK_UNAVAILABLE");
        } catch (JSONException | RuntimeException malformed) {
            refusal = INVALID;
        }
        synchronized (this) {
            accountInFlight = null;
            if (submittedLink != null && pendingAccountLink == submittedLink && (result != null
                || refusal != null && ("INVALID_LINK".equals(refusal.code) || "INVALID_OR_EXPIRED_LINK".equals(refusal.code)
                    || "INVITE_INVALID".equals(refusal.code) || "RESET_LINK_INVALID".equals(refusal.code)))) {
                pendingAccountLink = null;
                armedLinkDocument = 0;
            }
            if (token != null && refusal != null && refusal.status == 401 && currentDocument(document)
                && epoch == generation && accountEpoch == accountGeneration) {
                epoch = invalidateRequests();
                accountEpoch = accountGeneration;
                clearLocal();
            }
            completeAccount(call, document, epoch, accountEpoch, result, refusal);
        }
    }

    private void completeAccount(PluginCall call, long document, long epoch, long accountEpoch, JSObject result, Failure refusal) {
        getBridge().executeOnMainThread(() -> {
            synchronized (this) {
                if (!currentDocument(document)) return;
                if (epoch != generation || accountEpoch != accountGeneration || !((MainActivity) getActivity()).isForeground()) {
                    call.reject("Request superseded", "REQUEST_SUPERSEDED");
                } else if (refusal == null) call.resolve(result);
                else if (refusal.status == 0) call.reject(refusal.code, refusal.code);
                else call.reject(refusal.code, refusal.code, new JSObject().put("status", refusal.status));
            }
        });
    }

    /**
     * Demo sale execution (T5): same fences as the account protocol — current
     * document, live permission revalidation happens server-side, credential
     * stays in the vault, one network worker, and every response is validated
     * by SaleProtocol before it reaches the page. A session revoked mid-sale
     * clears the local credential exactly like the session actions do.
     */
    synchronized void posCall(PluginCall call, long document, Action action, JSONObject input, String idempotencyKey) {
        if (!currentDocument(document)) return;
        long epoch = generation;
        try {
            if (!configured()) throw UNAVAILABLE;
            if (!((MainActivity) getActivity()).isForeground()) throw new Failure(0, "REQUEST_SUPERSEDED");
            if (storageBlocked) throw UNAVAILABLE;
            Credential credential = vault.read();
            if (credential == null) throw SIGNED_OUT;
            if (credential.expired()) {
                if (!clearLocal()) throw UNAVAILABLE;
                throw SIGNED_OUT;
            }
            String token = credential.token;
            if (network.getQueue().remainingCapacity() <= 1) throw new RejectedExecutionException();
            network.execute(() -> exchangePos(call, document, epoch, action, input, token, idempotencyKey));
        } catch (Failure failed) {
            completePos(call, document, epoch, null, failed);
        } catch (IOException | GeneralSecurityException | RuntimeException failed) {
            completePos(call, document, epoch, null, UNAVAILABLE);
        }
    }

    private void exchangePos(PluginCall call, long document, long epoch, Action action,
                             JSONObject input, String token, String idempotencyKey) {
        JSObject result = null;
        Failure refusal = null;
        try {
            Call request = MobileTransport.saleRequest(action, token, input, idempotencyKey);
            synchronized (this) {
                if (!currentDocument(document) || epoch != generation) throw new Failure(0, "REQUEST_SUPERSEDED");
                posInFlight = request;
            }
            result = SaleProtocol.response(action, MobileTransport.exchange(action, request));
        } catch (Failure failed) {
            refusal = failed;
        } catch (IOException failed) {
            refusal = new Failure(0, "NETWORK_UNAVAILABLE");
        } catch (JSONException | RuntimeException malformed) {
            refusal = INVALID;
        }
        synchronized (this) {
            posInFlight = null;
            if (refusal != null && refusal.status == 401 && currentDocument(document) && epoch == generation) {
                epoch = invalidateRequests();
                clearLocal();
            }
            completePos(call, document, epoch, result, refusal);
        }
    }

    private void completePos(PluginCall call, long document, long epoch, JSObject result, Failure refusal) {
        getBridge().executeOnMainThread(() -> {
            synchronized (this) {
                if (!currentDocument(document)) return;
                if (epoch != generation || !((MainActivity) getActivity()).isForeground()) {
                    call.reject("Request superseded", "REQUEST_SUPERSEDED");
                } else if (refusal == null) call.resolve(result);
                else if (refusal.status == 0) call.reject(refusal.code, refusal.code);
                else call.reject(refusal.code, refusal.code, new JSObject().put("status", refusal.status));
            }
        });
    }

    /**
     * Restaurant execution (037-E1 T033): the same fences as the sale
     * protocol — current document, foreground check, credential in the vault,
     * one network worker — with the response validated by RestaurantProtocol
     * before it reaches the page. A session revoked mid-call clears the local
     * credential exactly like the other protected protocols do.
     */
    synchronized void restaurantCall(PluginCall call, long document, Action action, JSONObject input) {
        if (!currentDocument(document)) return;
        long epoch = generation;
        try {
            if (!configured()) throw UNAVAILABLE;
            if (!((MainActivity) getActivity()).isForeground()) throw new Failure(0, "REQUEST_SUPERSEDED");
            if (storageBlocked) throw UNAVAILABLE;
            Credential credential = vault.read();
            if (credential == null) throw SIGNED_OUT;
            if (credential.expired()) {
                if (!clearLocal()) throw UNAVAILABLE;
                throw SIGNED_OUT;
            }
            String token = credential.token;
            if (network.getQueue().remainingCapacity() <= 1) throw new RejectedExecutionException();
            network.execute(() -> exchangeRestaurant(call, document, epoch, action, input, token));
        } catch (Failure failed) {
            completeRestaurant(call, document, epoch, null, failed);
        } catch (IOException | GeneralSecurityException | RuntimeException failed) {
            completeRestaurant(call, document, epoch, null, UNAVAILABLE);
        }
    }

    private void exchangeRestaurant(PluginCall call, long document, long epoch, Action action,
                                    JSONObject input, String token) {
        JSObject result = null;
        Failure refusal = null;
        try {
            Call request = MobileTransport.restaurantRequest(action, token, restaurantMethod(action), input);
            synchronized (this) {
                if (!currentDocument(document) || epoch != generation) throw new Failure(0, "REQUEST_SUPERSEDED");
                restaurantInFlight = request;
            }
            result = RestaurantProtocol.response(action, MobileTransport.exchange(action, request));
        } catch (Failure failed) {
            refusal = failed;
        } catch (IOException failed) {
            refusal = new Failure(0, "NETWORK_UNAVAILABLE");
        } catch (JSONException | RuntimeException malformed) {
            refusal = INVALID;
        }
        synchronized (this) {
            restaurantInFlight = null;
            if (refusal != null && refusal.status == 401 && currentDocument(document) && epoch == generation) {
                epoch = invalidateRequests();
                clearLocal();
            }
            completeRestaurant(call, document, epoch, result, refusal);
        }
    }

    private void completeRestaurant(PluginCall call, long document, long epoch, JSObject result, Failure refusal) {
        getBridge().executeOnMainThread(() -> {
            synchronized (this) {
                if (!currentDocument(document)) return;
                if (epoch != generation || !((MainActivity) getActivity()).isForeground()) {
                    call.reject("Request superseded", "REQUEST_SUPERSEDED");
                } else if (refusal == null) call.resolve(result);
                else if (refusal.status == 0) call.reject(refusal.code, refusal.code);
                else call.reject(refusal.code, refusal.code, new JSObject().put("status", refusal.status));
            }
        });
    }

    /** The wire action name of a restaurant action: the page's plugin method name. */
    private static String restaurantMethod(Action action) {
        switch (action) {
            case RESTAURANT_STATE: return "state";
            case RESTAURANT_ORDER_CREATE: return "orderCreate";
            case RESTAURANT_ORDER_SEND: return "orderSend";
            case RESTAURANT_ORDER_STATUS: return "orderStatus";
            case RESTAURANT_SPLIT: return "splitOrder";
            case RESTAURANT_KITCHEN_STATE: return "kitchenState";
            case RESTAURANT_KITCHEN_ACTION: return "kitchenAction";
            case RESTAURANT_DELIVERY: return "deliveryUpdate";
            default: throw new IllegalArgumentException("Not a restaurant action");
        }
    }

    /**
     * Services execution (037-E2 T034/T035): the same fences as the restaurant
     * protocol — current document, foreground check, credential in the vault,
     * one network worker — with the response validated by ServicesProtocol
     * before it reaches the page. A session revoked mid-call clears the local
     * credential exactly like the other protected protocols do.
     */
    synchronized void servicesCall(PluginCall call, long document, Action action, JSONObject input) {
        if (!currentDocument(document)) return;
        long epoch = generation;
        try {
            if (!configured()) throw UNAVAILABLE;
            if (!((MainActivity) getActivity()).isForeground()) throw new Failure(0, "REQUEST_SUPERSEDED");
            if (storageBlocked) throw UNAVAILABLE;
            Credential credential = vault.read();
            if (credential == null) throw SIGNED_OUT;
            if (credential.expired()) {
                if (!clearLocal()) throw UNAVAILABLE;
                throw SIGNED_OUT;
            }
            String token = credential.token;
            if (network.getQueue().remainingCapacity() <= 1) throw new RejectedExecutionException();
            network.execute(() -> exchangeServices(call, document, epoch, action, input, token));
        } catch (Failure failed) {
            completeServices(call, document, epoch, null, failed);
        } catch (IOException | GeneralSecurityException | RuntimeException failed) {
            completeServices(call, document, epoch, null, UNAVAILABLE);
        }
    }

    private void exchangeServices(PluginCall call, long document, long epoch, Action action,
                                  JSONObject input, String token) {
        JSObject result = null;
        Failure refusal = null;
        try {
            Call request = MobileTransport.servicesRequest(action, token, servicesMethod(action), input);
            synchronized (this) {
                if (!currentDocument(document) || epoch != generation) throw new Failure(0, "REQUEST_SUPERSEDED");
                servicesInFlight = request;
            }
            result = ServicesProtocol.response(action, MobileTransport.exchange(action, request));
        } catch (Failure failed) {
            refusal = failed;
        } catch (IOException failed) {
            refusal = new Failure(0, "NETWORK_UNAVAILABLE");
        } catch (JSONException | RuntimeException malformed) {
            refusal = INVALID;
        }
        synchronized (this) {
            servicesInFlight = null;
            if (refusal != null && refusal.status == 401 && currentDocument(document) && epoch == generation) {
                epoch = invalidateRequests();
                clearLocal();
            }
            completeServices(call, document, epoch, result, refusal);
        }
    }

    private void completeServices(PluginCall call, long document, long epoch, JSObject result, Failure refusal) {
        getBridge().executeOnMainThread(() -> {
            synchronized (this) {
                if (!currentDocument(document)) return;
                if (epoch != generation || !((MainActivity) getActivity()).isForeground()) {
                    call.reject("Request superseded", "REQUEST_SUPERSEDED");
                } else if (refusal == null) call.resolve(result);
                else if (refusal.status == 0) call.reject(refusal.code, refusal.code);
                else call.reject(refusal.code, refusal.code, new JSObject().put("status", refusal.status));
            }
        });
    }

    /** The wire action name of a services action: the page's plugin method name. */
    private static String servicesMethod(Action action) {
        switch (action) {
            case SERVICES_STATE: return "state";
            case SERVICES_APPOINTMENT_CREATE: return "appointmentCreate";
            case SERVICES_APPOINTMENT_UPDATE: return "appointmentUpdate";
            case SERVICES_APPOINTMENT_STATUS: return "appointmentStatus";
            case SERVICES_SERVICE_INVOICE: return "serviceInvoice";
            case SERVICES_PRODUCT_SALE: return "productSale";
            case SERVICES_WORK_ORDER_CREATE: return "workOrderCreate";
            case SERVICES_WORK_ORDER_UPDATE: return "workOrderUpdate";
            case SERVICES_WORK_ORDER_INVOICE: return "workOrderInvoice";
            case SERVICES_VEHICLE_CREATE: return "vehicleCreate";
            case SERVICES_VEHICLE_UPDATE: return "vehicleUpdate";
            case SERVICES_VEHICLE_SALE: return "vehicleSale";
            default: throw new IllegalArgumentException("Not a services action");
        }
    }

    /**
     * Management execution (037-F T038–T040): the same fences as the services
     * protocol — current document, foreground check, credential in the vault,
     * one network worker — with the response validated by ManagementProtocol
     * before it reaches the page. A session revoked mid-call clears the local
     * credential exactly like the other protected protocols do. Confirm calls
     * carry their reviewed revision inside the validated input and are never
     * retried here: a lost reply leaves the operation for the outcome read.
     */
    synchronized void managementCall(PluginCall call, long document, Action action, JSONObject input) {
        if (!currentDocument(document)) return;
        long epoch = generation;
        try {
            if (!configured()) throw UNAVAILABLE;
            if (!((MainActivity) getActivity()).isForeground()) throw new Failure(0, "REQUEST_SUPERSEDED");
            if (storageBlocked) throw UNAVAILABLE;
            Credential credential = vault.read();
            if (credential == null) throw SIGNED_OUT;
            if (credential.expired()) {
                if (!clearLocal()) throw UNAVAILABLE;
                throw SIGNED_OUT;
            }
            String token = credential.token;
            if (network.getQueue().remainingCapacity() <= 1) throw new RejectedExecutionException();
            network.execute(() -> exchangeManagement(call, document, epoch, action, input, token));
        } catch (Failure failed) {
            completeManagement(call, document, epoch, null, failed);
        } catch (IOException | GeneralSecurityException | RuntimeException failed) {
            completeManagement(call, document, epoch, null, UNAVAILABLE);
        }
    }

    private void exchangeManagement(PluginCall call, long document, long epoch, Action action,
                                    JSONObject input, String token) {
        JSObject result = null;
        Failure refusal = null;
        try {
            Call request = MobileTransport.managementRequest(action, token, managementMethod(action), input);
            synchronized (this) {
                if (!currentDocument(document) || epoch != generation) throw new Failure(0, "REQUEST_SUPERSEDED");
                managementInFlight = request;
            }
            result = ManagementProtocol.response(action, MobileTransport.exchange(action, request));
        } catch (Failure failed) {
            refusal = failed;
        } catch (IOException failed) {
            refusal = new Failure(0, "NETWORK_UNAVAILABLE");
        } catch (JSONException | RuntimeException malformed) {
            refusal = INVALID;
        }
        synchronized (this) {
            managementInFlight = null;
            if (refusal != null && refusal.status == 401 && currentDocument(document) && epoch == generation) {
                epoch = invalidateRequests();
                clearLocal();
            }
            completeManagement(call, document, epoch, result, refusal);
        }
    }

    private void completeManagement(PluginCall call, long document, long epoch, JSObject result, Failure refusal) {
        getBridge().executeOnMainThread(() -> {
            synchronized (this) {
                if (!currentDocument(document)) return;
                if (epoch != generation || !((MainActivity) getActivity()).isForeground()) {
                    call.reject("Request superseded", "REQUEST_SUPERSEDED");
                } else if (refusal == null) call.resolve(result);
                else if (refusal.status == 0) call.reject(refusal.code, refusal.code);
                else call.reject(refusal.code, refusal.code, new JSObject().put("status", refusal.status));
            }
        });
    }

    /** The wire action name of a management action: the page's plugin method name. */
    private static String managementMethod(Action action) {
        switch (action) {
            case MANAGEMENT_STATE: return "state";
            case MANAGEMENT_TEAM_UPDATE: return "teamUpdate";
            case MANAGEMENT_REPORT: return "report";
            case MANAGEMENT_INVOICE: return "invoice";
            case MANAGEMENT_ITEM_CREATE: return "itemCreate";
            case MANAGEMENT_ITEM_UPDATE: return "itemUpdate";
            case MANAGEMENT_STOCK_COUNT: return "stockCount";
            case MANAGEMENT_STOCK_ADJUST: return "stockAdjust";
            case MANAGEMENT_STOCK_TRANSFER: return "stockTransfer";
            case MANAGEMENT_CUSTOMER_CREATE: return "customerCreate";
            case MANAGEMENT_CUSTOMER_UPDATE: return "customerUpdate";
            case MANAGEMENT_STATEMENT: return "statement";
            case MANAGEMENT_COLLECT: return "collect";
            case MANAGEMENT_OUTCOME: return "outcome";
            default: throw new IllegalArgumentException("Not a management action");
        }
    }

    private void complete(PluginCall call, long document, long epoch, JSObject result, Failure refusal) {
        getBridge().executeOnMainThread(() -> {
            synchronized (this) {
                if (!currentDocument(document)) return;
                Failure failure = epoch != -1 && epoch != generation ? SIGNED_OUT : refusal;
                if (failure == null) call.resolve(result);
                else if (failure.status == 0) call.reject(failure.code, failure.code);
                else call.reject(failure.code, failure.code, new JSObject().put("status", failure.status));
            }
        });
    }

    private long takeDocument(PluginCall call) {
        long document = MainActivity.takeDocument(call);
        return ((MainActivity) getActivity()).isCurrentDocument(document) ? document : 0;
    }

    private boolean currentDocument(long document) {
        return !destroyed && ((MainActivity) getActivity()).isCurrentDocument(document);
    }

    private static boolean configured() {
        return MobilePolicy.configured();
    }

    private static JSObject authenticated(boolean value) {
        return new JSObject().put("authenticated", value);
    }

    @Override
    protected synchronized void handleOnDestroy() {
        destroyed = true;
        pendingAccountLink = null;
        invalidateAccountRequests();
        if (inFlight != null) inFlight.cancel();
        network.shutdownNow();
    }
}
