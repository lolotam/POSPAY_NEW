package systems.pospay.mobile;

import android.Manifest;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothSocket;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.ParcelFileDescriptor;
import android.print.PageRange;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintDocumentInfo;
import android.print.PrintJob;
import android.print.PrintManager;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import okhttp3.Call;
import org.json.JSONException;
import org.json.JSONObject;
import systems.pospay.mobile.MobileTransport.Action;
import systems.pospay.mobile.MobileTransport.Failure;
import systems.pospay.mobile.SessionVault.Credential;

/**
 * Print bridge (037-G T045, FR-020): the two versioned actions list/deliver.
 * The page names a document; native fetches only the scoped original jobs of
 * the bound branch and, on one explicit deliver, claims once and hands the
 * server-prepared output to the registered transport: ESC/POS raster over a
 * private LAN socket or the paired Bluetooth printer, the system print UI, or
 * an in-app-private PDF share. The target, the bytes and the credential never
 * cross back to the page, no command comes from the page, and a possible
 * delivery or a lost outcome is reported uncertain without any resend.
 */
@CapacitorPlugin(name = "PosPayPrint", permissions = @Permission(alias = "bluetooth", strings = Manifest.permission.BLUETOOTH_CONNECT))
public final class PosPayPrint extends Plugin {
    private static final Failure INVALID = new Failure(0, "INVALID_RESPONSE");
    private static final Failure UNAVAILABLE = new Failure(0, "VALIDATION_UNAVAILABLE");
    private static final Failure SIGNED_OUT = new Failure(401, "UNAUTHENTICATED");
    private static final Failure SUPERSEDED = new Failure(0, "REQUEST_SUPERSEDED");
    private static final UUID SPP = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");
    private static final int LAN_CONNECT_TIMEOUT_MS = 4000;
    private static final int BT_CONNECT_TIMEOUT_MS = 8000;
    private static final int PRINT_WAIT_MS = 90_000;
    private static final long TEMP_KEEP_MS = 60_000;

    private final ThreadPoolExecutor worker = new ThreadPoolExecutor(
        1, 1, 0, TimeUnit.SECONDS, new ArrayBlockingQueue<>(4)
    );
    private SessionVault cashier;
    private Call inFlight;
    private long generation;
    // Only the single worker updates this stamp, under the plugin lock.
    private long workerGeneration;
    private PrintProtocol.Deliver pendingDeliver;
    private long pendingDocument;
    private boolean destroyed;

    /** Page and session exits cancel the in-flight call, expire the pending consent and purge the private PDFs. */
    synchronized void invalidateRequests() {
        generation++;
        if (inFlight != null) inFlight.cancel();
        pendingDeliver = null;
        pendingDocument = 0;
        cleanupPrintFiles(true);
    }

    private synchronized void requireCurrent() throws Failure {
        if (destroyed || generation != workerGeneration) throw SUPERSEDED;
    }

    @Override
    public void load() {
        cashier = new SessionVault(getContext());
    }

    // ---- methods ----

    /** list({documentKind, documentId}): the scoped original jobs of the bound branch. */
    @PluginMethod
    public void list(PluginCall call) {
        long document = MainActivity.takeDocument(call);
        if (document == 0 || !MobilePolicy.validInput(call, "documentKind", "documentId")) return;
        JSONObject input = PrintProtocol.listInput(call.getData());
        if (input == null) MobilePolicy.badInput(call);
        else submit(call, document, () -> list(input));
    }

    /**
     * deliver({jobId,destinationId,transport,paperMm?,capabilityRevision,copy}):
     * one explicit action per delivery. The claim, the send and the outcome
     * recording happen here; the page receives only {jobId, state}. The whole
     * method runs on the main thread, so the Bluetooth consent dialog, the OS
     * prompt and the pending single call live on the host session, and a
     * denied printer never becomes a silent stale claim.
     */
    @PluginMethod
    public void deliver(PluginCall call) {
        long document = MainActivity.takeDocument(call);
        if (document == 0) return;
        getBridge().executeOnMainThread(() -> {
            MainActivity activity = (MainActivity) getActivity();
            if (!activity.isCurrentDocument(document)) return;
            if (!activity.isForeground()) {
                call.reject("Printing requires the foreground", "NETWORK_UNAVAILABLE");
                return;
            }
            if (!MobilePolicy.validVersion(call.getData().opt("version"))) {
                call.reject("Unsupported mobile version", "MOBILE_VERSION_UNSUPPORTED");
                return;
            }
            call.getData().remove("version");
            PrintProtocol.Deliver deliver = PrintProtocol.deliverInput(call.getData());
            if (deliver == null) {
                MobilePolicy.badInput(call);
                return;
            }
            if (PrintProtocol.BLUETOOTH.equals(deliver.transport) && needsBluetoothPermission()) {
                synchronized (this) {
                    // One pending consent at a time: the OS prompt belongs to
                    // one deliver call, further requests stay not_sent.
                    if (pendingDeliver != null) {
                        call.resolve(new JSObject().put("jobId", deliver.jobId).put("state", PrintProtocol.NOT_SENT));
                        return;
                    }
                    pendingDeliver = deliver;
                    pendingDocument = document;
                }
                requestWithConsent(call, document);
            } else {
                submit(call, document, () -> deliver(deliver, document));
            }
        });
    }

    /** Runtime Bluetooth access is needed only on S and later for bonded-device delivery. */
    private boolean needsBluetoothPermission() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return false;
        MainActivity activity = (MainActivity) getActivity();
        if (!activity.getPackageManager().hasSystemFeature(PackageManager.FEATURE_BLUETOOTH)) return false;
        return getPermissionState("bluetooth") != PermissionState.GRANTED;
    }

    /** Shared native confirmation before the OS prompt; the bridge cannot attest to a JavaScript click. */
    private void requestWithConsent(PluginCall call, long document) {
        MainActivity activity = (MainActivity) getActivity();
        new android.app.AlertDialog.Builder(activity)
            .setMessage(R.string.bluetooth_permission_confirmation)
            .setPositiveButton(android.R.string.ok, (dialog, button) -> {
                if (((MainActivity) getActivity()).isCurrentDocument(document)
                    && getBridge().getApp().isActive()) {
                    requestPermissionForAlias("bluetooth", call, "bluetoothPermission");
                } else {
                    finishPermission(call, document);
                }
            })
            .setNegativeButton(android.R.string.cancel, (dialog, button) -> finishPermission(call, document))
            .setOnCancelListener(dialog -> finishPermission(call, document))
            .show();
    }

    @PermissionCallback
    private void bluetoothPermission(PluginCall call) {
        MainActivity activity = (MainActivity) getActivity();
        PrintProtocol.Deliver deliver;
        long document;
        synchronized (this) {
            deliver = pendingDeliver;
            document = pendingDocument;
            pendingDeliver = null;
            pendingDocument = 0;
        }
        if (call == null || deliver == null || !activity.isCurrentDocument(document)) return;
        // The pending call resumes only on its current, foreground session;
        // a denied or interrupted prompt resolves as a not_sent deliver.
        if (activity.isForeground() && getPermissionState("bluetooth") == PermissionState.GRANTED) {
            submit(call, document, () -> deliver(deliver, document));
        } else {
            call.resolve(new JSObject().put("jobId", deliver.jobId).put("state", PrintProtocol.NOT_SENT));
        }
    }

    private void finishPermission(PluginCall call, long document) {
        PrintProtocol.Deliver deliver;
        synchronized (this) {
            deliver = pendingDeliver;
            pendingDeliver = null;
            pendingDocument = 0;
        }
        if (call != null && deliver != null && ((MainActivity) getActivity()).isCurrentDocument(document)) {
            call.resolve(new JSObject().put("jobId", deliver.jobId).put("state", PrintProtocol.NOT_SENT));
        }
    }

    // ---- tasks ----

    private Outcome list(JSONObject input) throws IOException, JSONException, java.security.GeneralSecurityException {
        String token = printToken();
        JSONObject data = printExchange(Action.PRINT_LIST, token, null, input);
        return Outcome.result(PrintProtocol.listResponse(data));
    }

    private Outcome deliver(PrintProtocol.Deliver deliver, long document)
            throws IOException, JSONException, java.security.GeneralSecurityException {
        String token = printToken();
        String claimedJobId = null;
        try {
            JSONObject answer = printExchange(Action.PRINT_CLAIM, token, deliver.jobId, PrintProtocol.claimBody(deliver));
            PrintProtocol.Claimed claimed = PrintProtocol.claimResponse(answer, deliver);
            claimedJobId = claimed.jobId;
            requireCurrent();
            String state = dispatch(deliver, claimed, document);
            String reported = PrintProtocol.UNCERTAIN;
            try {
                JSONObject recorded = outcomeSend(token, claimed.jobId, state);
                if (PrintProtocol.outcomeResponse(recorded, claimed.jobId, state)) reported = state;
            } catch (IOException lost) {
                // Possible delivery or a lost outcome: never retried, reported uncertain.
            }
            return Outcome.result(new JSObject().put("jobId", claimed.jobId).put("state", reported));
        } catch (Failure refused) {
            // The claim may have reached the server while nothing was sent:
            // record the proven not_sent outcome best-effort so the original
            // stays reclaimable instead of being stranded claimed.
            if (claimedJobId != null) {
                try {
                    outcomeSend(token, claimedJobId, PrintProtocol.NOT_SENT);
                } catch (IOException | JSONException | RuntimeException unrecorded) {
                    // The stranded claim stays for the page's recovery read.
                }
            }
            throw refused;
        }
    }

    private String dispatch(PrintProtocol.Deliver deliver, PrintProtocol.Claimed claimed, long document)
            throws IOException {
        if (deliver.raster()) {
            byte[] commands = RasterCommand.of(claimed.data, claimed.width, claimed.height);
            PrintTarget target = PrintTarget.parse(claimed.targetRef);
            // The target type must match the presented transport exactly.
            boolean lanTarget = target != null && target.address != null && target.deviceName == null;
            boolean btTarget = target != null && target.deviceName != null && target.address == null;
            if (PrintProtocol.LAN.equals(deliver.transport) && lanTarget) {
                return sendLan(commands, target);
            }
            if (PrintProtocol.BLUETOOTH.equals(deliver.transport) && btTarget) {
                return sendBluetooth(commands, target);
            }
            return PrintProtocol.NOT_SENT;
        }
        if (PrintProtocol.SYSTEM.equals(deliver.transport)) {
            // No document handoff may start from a superseded request.
            requireCurrent();
            return printPdf(claimed, document);
        }
        requireCurrent();
        return sharePdf(claimed, document);
    }

    // ---- transports ----

    /** Private LAN delivery: one bounded raw socket write; nothing is read or resent. */
    private String sendLan(byte[] commands, PrintTarget target) throws IOException {
        try (Socket socket = new Socket()) {
            try {
                socket.connect(new InetSocketAddress(
                    InetAddress.getByAddress(target.address), target.port), LAN_CONNECT_TIMEOUT_MS);
            } catch (IOException unreachable) {
                return PrintProtocol.NOT_SENT;
            }
            // The connection is live but nothing was written yet: a request
            // superseded here stays a proven not_sent, never an uncertain one.
            requireCurrent();
            if (!((MainActivity) getActivity()).isForeground()) return PrintProtocol.NOT_SENT;
            try {
                OutputStream out = socket.getOutputStream();
                out.write(commands);
                out.flush();
                return PrintProtocol.ACCEPTED;
            } catch (IOException broken) {
                return PrintProtocol.UNCERTAIN;
            }
        } catch (Failure superseded) {
            throw superseded;
        } catch (IOException closed) {
            return PrintProtocol.UNCERTAIN;
        }
    }

    /** Paired Bluetooth delivery: the bonded device identity only, one SPP write, bounded connect. */
    private String sendBluetooth(byte[] commands, PrintTarget target) throws IOException {
        BluetoothAdapter adapter = bluetoothAdapter();
        if (adapter == null || !adapter.isEnabled()) return PrintProtocol.NOT_SENT;
        BluetoothDevice device;
        try {
            device = findBonded(adapter, target.deviceName);
        } catch (SecurityException unpermitted) {
            return PrintProtocol.NOT_SENT;
        }
        if (device == null) return PrintProtocol.NOT_SENT;
        BluetoothSocket socket;
        try {
            socket = device.createRfcommSocketToServiceRecord(SPP);
        } catch (IOException | SecurityException | IllegalArgumentException unopenable) {
            return PrintProtocol.NOT_SENT;
        }
        // BluetoothSocket.connect() has no timeout; a bounded watchdog closes it.
        Thread watchdog = new Thread(() -> {
            try {
                Thread.sleep(BT_CONNECT_TIMEOUT_MS);
            } catch (InterruptedException woken) {
                return;
            }
            closeQuietly(socket);
        });
        watchdog.start();
        try {
            socket.connect();
        } catch (IOException | SecurityException | IllegalArgumentException unreachable) {
            watchdog.interrupt();
            closeQuietly(socket);
            return PrintProtocol.NOT_SENT;
        }
        watchdog.interrupt();
        // The link is open but nothing was written yet: superseded here stays
        // a proven not_sent, never an uncertain one.
        try {
            requireCurrent();
            if (!((MainActivity) getActivity()).isForeground()) return PrintProtocol.NOT_SENT;
            OutputStream out = socket.getOutputStream();
            out.write(commands);
            out.flush();
            return PrintProtocol.ACCEPTED;
        } catch (Failure superseded) {
            throw superseded;
        } catch (IOException broken) {
            return PrintProtocol.UNCERTAIN;
        } finally {
            closeQuietly(socket);
        }
    }

    private BluetoothAdapter bluetoothAdapter() {
        BluetoothManager manager = (BluetoothManager) getContext().getSystemService(Context.BLUETOOTH_SERVICE);
        return manager == null ? null : manager.getAdapter();
    }

    private static BluetoothDevice findBonded(BluetoothAdapter adapter, String name) {
        Set<BluetoothDevice> bonded = adapter.getBondedDevices();
        if (bonded == null) return null;
        for (BluetoothDevice candidate : bonded) {
            String deviceName;
            try {
                deviceName = candidate.getName();
            } catch (SecurityException unpermitted) {
                return null;
            }
            if (name.equals(deviceName)) return candidate;
        }
        return null;
    }

    /**
     * System print: the scoped PDF is written to app-private storage and handed
     * to the print framework behind the user gesture that called deliver. The
     * framework confirms only that the document was handed over — the user can
     * still cancel — so the recorded outcome is uncertain, never an accepted
     * print, and nothing is resent automatically.
     */
    private String printPdf(PrintProtocol.Claimed claimed, long document) throws IOException {
        File file = tempPdf(claimed);
        CountDownLatch done = new CountDownLatch(1);
        AtomicReference<PrintJob> job = new AtomicReference<>();
        getBridge().executeOnMainThread(() -> {
            MainActivity host = (MainActivity) getActivity();
            PrintManager manager = host == null ? null
                : (PrintManager) host.getSystemService(Context.PRINT_SERVICE);
            if (host == null || manager == null || !host.isForeground() || !host.isCurrentDocument(document)) {
                done.countDown();
                return;
            }
            try {
                job.set(manager.print("PosPay print", new PdfPrintAdapter(file, done),
                    new PrintAttributes.Builder().build()));
            } catch (RuntimeException unavailable) {
                job.set(null);
                done.countDown();
            }
        });
        boolean finished;
        try {
            finished = done.await(PRINT_WAIT_MS, TimeUnit.MILLISECONDS);
        } catch (InterruptedException woken) {
            Thread.currentThread().interrupt();
            finished = false;
        }
        // A normal exit without a handoff is a proven not_sent; a wait that
        // times out or a job the framework accepted means a possible handoff —
        // that stays uncertain whatever the later spooler state is.
        if (finished && job.get() == null) return PrintProtocol.NOT_SENT;
        return PrintProtocol.UNCERTAIN;
    }

    /**
     * PDF sharing: the scoped PDF stays in app-private storage; a share
     * chooser with a FileProvider grant is the only exit. Sharing hands the
     * document out without a delivery proof, so the outcome is uncertain; the
     * temporary file is cleaned up on completion (resume), invalidation and
     * exit.
     */
    private String sharePdf(PrintProtocol.Claimed claimed, long document) throws IOException {
        File file = tempPdf(claimed);
        CountDownLatch started = new CountDownLatch(1);
        AtomicReference<Boolean> launched = new AtomicReference<>(Boolean.FALSE);
        getBridge().executeOnMainThread(() -> {
            MainActivity host = (MainActivity) getActivity();
            if (host == null || !host.isForeground() || !host.isCurrentDocument(document)) {
                started.countDown();
                return;
            }
            try {
                Context context = host.getApplicationContext();
                Uri uri = FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", file);
                Intent share = new Intent(Intent.ACTION_SEND)
                    .setType("application/pdf")
                    .putExtra(Intent.EXTRA_STREAM, uri)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                host.startActivity(Intent.createChooser(share, null));
                launched.set(Boolean.TRUE);
            } catch (RuntimeException unavailable) {
                launched.set(Boolean.FALSE);
            }
            started.countDown();
        });
        try {
            started.await(5, TimeUnit.SECONDS);
        } catch (InterruptedException woken) {
            Thread.currentThread().interrupt();
        }
        // A definitive no-launch is not_sent; a timeout or a launched chooser
        // means the document may already be handed out — that stays uncertain.
        if (started.getCount() == 0 && !Boolean.TRUE.equals(launched.get())) {
            return PrintProtocol.NOT_SENT;
        }
        return PrintProtocol.UNCERTAIN;
    }

    private File tempPdf(PrintProtocol.Claimed claimed) throws IOException {
        File directory = new File(getContext().getCacheDir(), "print");
        if (!directory.isDirectory() && !directory.mkdirs()) throw new IOException();
        File file = new File(directory, UUID.randomUUID().toString() + ".pdf");
        try (OutputStream out = new FileOutputStream(file)) {
            out.write(claimed.data);
            out.flush();
        }
        return file;
    }

    /** Private temporary PDFs: handoff keeps its file; a real exit purges everything. */
    private void cleanupPrintFiles(boolean purgeAll) {
        try {
            File directory = new File(getContext().getCacheDir(), "print");
            File[] files = directory.listFiles();
            if (files == null) return;
            long cutoff = System.currentTimeMillis() - TEMP_KEEP_MS;
            for (File file : files) {
                if (!file.isFile()) continue;
                if (purgeAll || file.lastModified() < cutoff) file.delete();
            }
        } catch (RuntimeException unavailable) {
            // A stuck temporary file is cleaned up on the next exit.
        }
    }

    @Override
    protected void handleOnResume() {
        // Returning from the print UI or the share sheet is completion, not
        // exit: only files already older than one resume cycle go.
        cleanupPrintFiles(false);
    }

    // ---- session and transport ----

    private String printToken() throws IOException, java.security.GeneralSecurityException {
        Credential credential = cashier.read();
        if (credential == null || credential.expired()) throw SIGNED_OUT;
        return credential.token;
    }

    private JSONObject printExchange(Action action, String token, String jobId, JSONObject input)
            throws IOException, JSONException {
        Call request = MobileTransport.printRequest(action, token, jobId, input);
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
     * Outcome recording runs even when the page superseded the request: the
     * server job must reach a terminal state instead of staying stranded
     * claimed. A cancelled call still surfaces as a transport failure and the
     * reported outcome falls back to uncertain.
     */
    private JSONObject outcomeSend(String token, String jobId, String state) throws IOException, JSONException {
        Call request = MobileTransport.printRequest(Action.PRINT_OUTCOME, token, jobId, new JSONObject().put("state", state));
        synchronized (this) {
            if (inFlight == null) inFlight = request;
        }
        try {
            return MobileTransport.exchange(Action.PRINT_OUTCOME, request);
        } finally {
            synchronized (this) {
                if (inFlight == request) inFlight = null;
            }
        }
    }

    // ---- executor (PosPayDraft pattern) ----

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
                } catch (JSONException | java.security.GeneralSecurityException | RuntimeException malformed) {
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
                // A deliver that spans the print UI or the share sheet resolves
                // after the user returns; only a real document or session exit
                // supersedes it.
                if (epoch != generation) {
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
        Outcome run() throws IOException, JSONException, java.security.GeneralSecurityException;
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
        pendingDeliver = null;
        pendingDocument = 0;
        if (inFlight != null) inFlight.cancel();
        worker.shutdownNow();
        cleanupPrintFiles(true);
    }

    // ---- system print adapter ----

    /** Copies the private PDF to the print framework; completion releases the bounded wait. */
    private static final class PdfPrintAdapter extends PrintDocumentAdapter {
        private final File source;
        private final CountDownLatch done;
        private final AtomicBoolean counted = new AtomicBoolean();

        PdfPrintAdapter(File source, CountDownLatch done) {
            this.source = source;
            this.done = done;
        }

        private void finish() {
            if (counted.compareAndSet(false, true)) done.countDown();
        }

        @Override
        public void onLayout(PrintAttributes oldAttributes, PrintAttributes newAttributes,
                             CancellationSignal cancellation, LayoutResultCallback callback, Bundle extras) {
            if (cancellation.isCanceled()) {
                callback.onLayoutCancelled();
                finish();
                return;
            }
            PrintDocumentInfo info = new PrintDocumentInfo.Builder(source.getName())
                .setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT)
                .build();
            callback.onLayoutFinished(info, true);
        }

        @Override
        public void onWrite(PageRange[] pages, ParcelFileDescriptor destination,
                            CancellationSignal cancellation, WriteResultCallback callback) {
            boolean copied;
            try {
                copy(source, destination);
                copied = !cancellation.isCanceled();
            } catch (IOException | RuntimeException failure) {
                copied = false;
            }
            if (copied) callback.onWriteFinished(new PageRange[] { PageRange.ALL_PAGES });
            else if (cancellation.isCanceled()) callback.onWriteCancelled();
            else callback.onWriteFailed(null);
            finish();
        }

        @Override
        public void onFinish() {
            finish();
        }

        private static void copy(File source, ParcelFileDescriptor destination) throws IOException {
            try (InputStream input = new FileInputStream(source);
                 OutputStream output = new FileOutputStream(destination.getFileDescriptor())) {
                byte[] buffer = new byte[8192];
                for (int count; (count = input.read(buffer)) != -1;) output.write(buffer, 0, count);
                output.flush();
            }
        }
    }

    private static void closeQuietly(BluetoothSocket socket) {
        try {
            socket.close();
        } catch (IOException ignored) {
            // A failed close leaves the OS to release the radio link.
        }
    }
}
