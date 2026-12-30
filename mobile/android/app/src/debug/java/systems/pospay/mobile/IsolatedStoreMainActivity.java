package systems.pospay.mobile;

import android.content.Intent;
import android.os.Bundle;
import java.io.File;
import java.io.IOException;

/**
 * Debug-only fixture for instrumented tests: the real MainActivity whose
 * no-backup directory is a fresh cache directory named by the explicit test
 * launch intent. The activity's own plugins resolve their stores through
 * getNoBackupFilesDir(), so they exercise the production store code against
 * the isolated directory and never the installed app's real store. Absent
 * from release builds.
 */
public class IsolatedStoreMainActivity extends MainActivity {
    static final String EXTRA_STORE_DIR = "systems.pospay.mobile.ISOLATED_STORE_DIR";

    private File isolatedStoreDir;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        isolatedStoreDir = resolveStoreDir(getIntent());
        super.onCreate(savedInstanceState);
    }

    @Override
    public File getNoBackupFilesDir() {
        if (isolatedStoreDir == null) isolatedStoreDir = resolveStoreDir(getIntent());
        return isolatedStoreDir;
    }

    private File resolveStoreDir(Intent intent) {
        String path = intent == null ? null : intent.getStringExtra(EXTRA_STORE_DIR);
        if (path == null) throw new IllegalStateException("An isolated store directory is required");
        File directory = new File(path);
        try {
            String cachePrefix = super.getCacheDir().getCanonicalPath() + File.separator;
            if (!directory.getCanonicalPath().startsWith(cachePrefix)) {
                throw new IllegalArgumentException("The isolated store directory must live in the test cache");
            }
            if (!directory.isDirectory() && !directory.mkdirs() && !directory.isDirectory()) {
                throw new IllegalStateException("The isolated store directory cannot be created");
            }
        } catch (IOException unusable) {
            throw new IllegalStateException("The isolated store directory is unusable", unusable);
        }
        return directory;
    }
}
