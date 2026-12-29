package systems.pospay.mobile;

import android.content.Intent;
import android.os.Bundle;
import androidx.activity.OnBackPressedCallback;
import androidx.appcompat.app.AppCompatActivity;
import androidx.camera.core.CameraSelector;
import androidx.camera.core.ImageAnalysis;
import androidx.camera.core.ImageProxy;
import androidx.camera.core.Preview;
import androidx.camera.lifecycle.ProcessCameraProvider;
import androidx.camera.view.PreviewView;
import androidx.core.content.ContextCompat;
import com.google.common.util.concurrent.ListenableFuture;
import com.google.mlkit.vision.barcode.BarcodeScanner;
import com.google.mlkit.vision.barcode.BarcodeScanning;
import com.google.mlkit.vision.barcode.common.Barcode;
import com.google.mlkit.vision.common.InputImage;
import java.util.concurrent.ExecutionException;

/**
 * One on-device barcode scan (037-G FR-019): a fullscreen camera preview with
 * an on-device ML Kit decoder. No frame is stored or uploaded; a read ends the
 * activity with a bounded barcode string, and every other exit reports
 * 'cancelled' (user) or 'unreadable' (camera or decode failure).
 */
public final class ScanActivity extends AppCompatActivity {
    static final String RESULT_STATUS = "status";
    static final String RESULT_BARCODE = "barcode";
    static final String STATUS_SCANNED = "scanned";
    static final String STATUS_CANCELLED = "cancelled";
    static final String STATUS_UNREADABLE = "unreadable";

    private static final int MAX_BARCODE = 128;

    private BarcodeScanner scanner;
    private ProcessCameraProvider camera;
    private boolean delivered;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_scan);
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                finishWith(STATUS_CANCELLED);
            }
        });
        findViewById(R.id.scan_cancel).setOnClickListener(view -> finishWith(STATUS_CANCELLED));
        scanner = BarcodeScanning.getClient();
    }

    @Override
    protected void onStart() {
        super.onStart();
        ListenableFuture<ProcessCameraProvider> pending = ProcessCameraProvider.getInstance(this);
        pending.addListener(() -> {
            if (delivered || isDestroyed() || isFinishing()) return;
            try {
                ProcessCameraProvider camera = pending.get();
                Preview preview = new Preview.Builder().build();
                preview.setSurfaceProvider(((PreviewView) findViewById(R.id.scan_preview)).getSurfaceProvider());
                ImageAnalysis analysis = new ImageAnalysis.Builder()
                    .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                    .build();
                analysis.setAnalyzer(ContextCompat.getMainExecutor(this), this::decode);
                camera.unbindAll();
                camera.bindToLifecycle(this, CameraSelector.DEFAULT_BACK_CAMERA, preview, analysis);
                this.camera = camera;
            } catch (ExecutionException | InterruptedException | RuntimeException unavailable) {
                finishWith(STATUS_UNREADABLE);
            }
        }, ContextCompat.getMainExecutor(this));
    }

    private void decode(ImageProxy frame) {
        if (delivered || isFinishing()) {
            frame.close();
            return;
        }
        android.media.Image media = frame.getImage();
        if (media == null) {
            frame.close();
            return;
        }
        InputImage input = InputImage.fromMediaImage(media, frame.getImageInfo().getRotationDegrees());
        scanner.process(input)
            .addOnSuccessListener(this, barcodes -> {
                if (delivered || isFinishing()) return;
                for (Barcode detected : barcodes) {
                    String value = detected.getRawValue();
                    if (value == null) continue;
                    String barcode = bounded(value);
                    if (barcode != null) {
                        delivered = true;
                        setResult(android.app.Activity.RESULT_OK, new Intent()
                            .putExtra(RESULT_STATUS, STATUS_SCANNED)
                            .putExtra(RESULT_BARCODE, barcode));
                        finish();
                        return;
                    }
                }
            })
            .addOnFailureListener(this, error -> finishWith(STATUS_UNREADABLE))
            .addOnCompleteListener(task -> frame.close());
    }

    /** Strips control characters; a barcode outside 1–128 characters stays undecoded. */
    private static String bounded(String value) {
        StringBuilder clean = new StringBuilder(value.length());
        for (int i = 0; i < value.length(); i++) {
            char character = value.charAt(i);
            if (!Character.isISOControl(character)) clean.append(character);
        }
        String barcode = clean.toString().trim();
        return barcode.isEmpty() || barcode.length() > MAX_BARCODE ? null : barcode;
    }

    private void finishWith(String status) {
        if (delivered) return;
        delivered = true;
        setResult(android.app.Activity.RESULT_OK, new Intent().putExtra(RESULT_STATUS, status));
        finish();
    }

    @Override
    protected void onStop() {
        if (camera != null) camera.unbindAll();
        super.onStop();
    }

    @Override
    protected void onDestroy() {
        if (scanner != null) scanner.close();
        super.onDestroy();
    }
}
