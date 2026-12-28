package systems.pospay.mobile;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import java.io.DataInputStream;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.util.Arrays;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

final class SessionVault {
    private static final String PROVIDER = "AndroidKeyStore";
    private static final String ALIAS = "pospay.mobile.session.v1";
    private static final int IV_BYTES = 12;
    private static final int TAG_BYTES = 16;
    private final AtomicFile file;
    private final String alias;
    private boolean discarded;

    SessionVault(Context context) {
        this(context, "mobile-session.v1", ALIAS);
    }

    /**
     * Isolated slot (037-C): the supervisor review session lives in its own
     * file and Keystore key, so it can never substitute for the cashier
     * credential or leak between the two roles.
     */
    SessionVault(Context context, String baseName, String alias) {
        file = new AtomicFile(new File(context.getNoBackupFilesDir(), baseName));
        this.alias = alias;
    }

    static final class Credential {
        final String token;
        final long expiresAt;

        Credential(String token, long expiresAt) {
            this.token = token;
            this.expiresAt = expiresAt;
        }

        boolean expired() {
            return expiresAt <= System.currentTimeMillis();
        }
    }

    Credential read() throws IOException, GeneralSecurityException {
        if (discarded) return null;
        try (DataInputStream input = new DataInputStream(file.openRead())) {
            byte[] iv = new byte[IV_BYTES];
            byte[] sealed = new byte[Long.BYTES + MobilePolicy.TOKEN_LENGTH + TAG_BYTES];
            input.readFully(iv);
            input.readFully(sealed);
            if (input.read() != -1) throw new IOException();
            SecretKey key = (SecretKey) keys().getKey(alias, null);
            if (key == null) return null;
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(TAG_BYTES * Byte.SIZE, iv));
            byte[] plain = cipher.doFinal(sealed);
            try {
                long expiry = ByteBuffer.wrap(plain).getLong();
                String token = new String(plain, Long.BYTES, plain.length - Long.BYTES, StandardCharsets.US_ASCII);
                if (!MobilePolicy.validToken(token)) throw new IOException();
                return new Credential(token, expiry);
            } finally {
                Arrays.fill(plain, (byte) 0);
            }
        } catch (FileNotFoundException absent) {
            return null;
        }
    }

    void save(Credential credential) throws IOException, GeneralSecurityException {
        KeyStore keys = keys();
        SecretKey key = (SecretKey) keys.getKey(alias, null);
        if (key == null) {
            KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER);
            generator.init(new KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
            key = generator.generateKey();
        }
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key);
        if (cipher.getIV().length != IV_BYTES) throw new GeneralSecurityException();
        byte[] plain = ByteBuffer.allocate(Long.BYTES + MobilePolicy.TOKEN_LENGTH)
            .putLong(credential.expiresAt).put(credential.token.getBytes(StandardCharsets.US_ASCII)).array();
        byte[] sealed;
        try {
            sealed = cipher.doFinal(plain);
        } finally {
            Arrays.fill(plain, (byte) 0);
        }
        FileOutputStream output = file.startWrite();
        try {
            output.write(cipher.getIV());
            output.write(sealed);
            output.getFD().sync();
            file.finishWrite(output);
        } catch (IOException | RuntimeException error) {
            file.failWrite(output);
            throw error;
        }
        if (!file.getBaseFile().isFile()) throw new IOException();
        discarded = false;
    }

    void clear() throws IOException, GeneralSecurityException {
        discarded = true;
        File base = file.getBaseFile();
        try {
            keys().deleteEntry(alias);
        } catch (GeneralSecurityException | IOException | RuntimeException unavailable) {
            file.delete();
            if (base.exists() || new File(base + ".bak").exists() || new File(base + ".new").exists()) throw unavailable;
            return;
        }
        file.delete();
    }

    private static KeyStore keys() throws IOException, GeneralSecurityException {
        KeyStore keys = KeyStore.getInstance(PROVIDER);
        keys.load(null);
        return keys;
    }
}
