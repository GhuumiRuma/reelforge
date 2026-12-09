package io.github.monicariverawork.reelforge;

import android.content.Intent;
import android.net.Uri;
import android.os.Looper;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.Key;
import java.security.KeyStore;
import java.util.Arrays;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import net.openid.appauth.AuthState;
import net.openid.appauth.AuthorizationException;
import net.openid.appauth.AuthorizationRequest;
import net.openid.appauth.AuthorizationResponse;
import net.openid.appauth.AuthorizationService;
import net.openid.appauth.AuthorizationServiceConfiguration;
import net.openid.appauth.ResponseTypeValues;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Browser-based public-client sign-in. The session lives in memory. Only when the person chooses to stay
 * signed in is it also kept on disk: encrypted with an AES-GCM key that Android's Keystore holds and never
 * releases, in a no-backup file, so the sign-in can't follow a device backup to another phone.
 */
@CapacitorPlugin(name = "ReelForgeIdentity")
public final class ReelForgeIdentityPlugin extends Plugin {
    private static final String KEY_STORE = "AndroidKeyStore";
    private static final String KEY_ALIAS = "reelforge-microsoft-sign-in";
    private static final String KEPT_FILE = "microsoft-sign-in.bin";
    private static final String CIPHER = "AES/GCM/NoPadding";
    private static final int GCM_TAG_BITS = 128;

    private AuthorizationService service;
    private AtomicFile keptFile;
    // All identity state and call completion are confined to the main thread.
    private AuthState session;
    // tenantId, clientId and containerUrl for the session, so a restored sign-in knows what it is for.
    private JSObject details;
    private JSObject pendingDetails;
    private boolean kept;
    private PluginCall pendingSignIn;
    private String expectedState;
    private long generation;
    private boolean destroyed;
    // Encryption and file work run one task at a time, so a write and a later delete can't swap places.
    private ExecutorService disk;

    private void onMainThread(Runnable action) {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            action.run();
        } else {
            getBridge().executeOnMainThread(action);
        }
    }

    private void onDisk(Runnable task, Runnable stopped) {
        if (destroyed) {
            if (stopped != null) stopped.run();
            return;
        }
        try {
            if (keptFile == null) {
                keptFile = new AtomicFile(new File(getContext().getNoBackupFilesDir(), KEPT_FILE));
            }
            if (disk == null) disk = Executors.newSingleThreadExecutor();
            disk.execute(task);
        } catch (RejectedExecutionException error) {
            if (stopped != null) stopped.run();
        }
    }

    @Override
    public void load() {
        onMainThread(() -> {
            if (!destroyed) service = new AuthorizationService(getContext());
        });
    }

    @PluginMethod
    public void signIn(PluginCall call) {
        onMainThread(() -> beginSignIn(call));
    }

    private void beginSignIn(PluginCall call) {
        if (destroyed) {
            call.reject("The Microsoft storage connection was disconnected.");
            return;
        }
        if (pendingSignIn != null) {
            call.reject("A Microsoft sign-in is already in progress.");
            return;
        }
        String tenant = call.getString("tenantId", "");
        String client = call.getString("clientId", "");
        String container = call.getString("containerUrl", "");
        boolean library = "library".equals(call.getString("audience", ""));
        try {
            UUID.fromString(tenant);
            UUID.fromString(client);
        } catch (IllegalArgumentException error) {
            call.reject("Enter the directory (tenant) ID and application (client) ID from Azure.");
            return;
        }
        if (!container.startsWith("https://") || container.length() > 2048) {
            call.reject("Enter the Azure Blob container URL.");
            return;
        }
        // A new sign-in replaces the previous one, including one kept on the phone.
        session = null;
        details = null;
        forgetKept();
        generation++;
        pendingSignIn = call;
        pendingDetails = new JSObject();
        pendingDetails.put("tenantId", tenant);
        pendingDetails.put("clientId", client);
        pendingDetails.put("containerUrl", container);
        if (library) pendingDetails.put("audience", "library");
        String authority = "https://login.microsoftonline.com/" + tenant + "/oauth2/v2.0/";
        AuthorizationServiceConfiguration configuration = new AuthorizationServiceConfiguration(
            Uri.parse(authority + "authorize"), Uri.parse(authority + "token")
        );
        AuthorizationRequest request = new AuthorizationRequest.Builder(
            configuration, client, ResponseTypeValues.CODE,
            Uri.parse(getContext().getPackageName() + "://oauth2redirect")
        )
            .setScope((library ? "api://" + client + "/Library.ReadWrite" : "https://storage.azure.com/user_impersonation") + " offline_access")
            .setPrompt("select_account")
            .build();
        expectedState = request.state;
        try {
            // AppAuth creates fresh state and an S256 PKCE verifier for each request.
            startActivityForResult(call, service.getAuthorizationRequestIntent(request), "authorizationResult");
        } catch (RuntimeException error) {
            pendingSignIn = null;
            call.reject("Could not open Microsoft sign-in. Install or enable a browser and try again.");
        }
    }

    @ActivityCallback
    private void authorizationResult(PluginCall call, ActivityResult result) {
        onMainThread(() -> finishAuthorization(call, result));
    }

    private void finishAuthorization(PluginCall call, ActivityResult result) {
        if (call == null || call != pendingSignIn) return;
        Intent data = result.getData();
        AuthorizationResponse response = data == null ? null : AuthorizationResponse.fromIntent(data);
        AuthorizationException error = data == null ? null : AuthorizationException.fromIntent(data);
        if (error != null || response == null) {
            pendingSignIn = null;
            if (data == null || AuthorizationException.GeneralErrors.USER_CANCELED_AUTH_FLOW.equals(error)) {
                call.reject("Microsoft sign-in was cancelled.", "CANCELLED");
            } else {
                call.reject("Microsoft sign-in failed. Check the tenant, mobile redirect URI and delegated permission for this connection.");
            }
            return;
        }
        if (expectedState == null || !expectedState.equals(response.state)) {
            pendingSignIn = null;
            call.reject("Microsoft sign-in did not match this request. Try signing in again.");
            return;
        }
        long attempt = generation;
        AuthState candidate = new AuthState(response, null);
        service.performTokenRequest(response.createTokenExchangeRequest(), (tokens, tokenError) -> onMainThread(() -> {
            if (attempt != generation || pendingSignIn != call) return;
            pendingSignIn = null;
            if (tokens == null || tokenError != null || tokens.accessToken == null) {
                call.reject("Microsoft could not authorize this connection. Check the public-client redirect URI and delegated permission consent.");
                return;
            }
            candidate.update(tokens, null);
            session = candidate;
            details = pendingDetails;
            pendingDetails = null;
            call.resolve();
        }));
    }

    /** Keeps the current sign-in on the phone, encrypted, so it survives ReelForge closing. */
    @PluginMethod
    public void keep(PluginCall call) {
        onMainThread(() -> {
            AuthState current = session;
            String payload = current == null || destroyed ? null : keptPayload(current);
            if (payload == null) {
                resolveKept(call, false);
                return;
            }
            long attempt = generation;
            onDisk(() -> {
                boolean written = writeKept(payload);
                onMainThread(() -> {
                    boolean stillCurrent = written && !destroyed && attempt == generation && session == current;
                    if (stillCurrent) kept = true;
                    resolveKept(call, stillCurrent);
                });
            }, () -> resolveKept(call, false));
        });
    }

    /** Hands back the sign-in held in memory, or the one kept on the phone from an earlier run. */
    @PluginMethod
    public void restore(PluginCall call) {
        onMainThread(() -> {
            if (destroyed || pendingSignIn != null) {
                call.resolve(new JSObject());
                return;
            }
            if (session != null && details != null) {
                call.resolve(sessionDetails());
                return;
            }
            long attempt = generation;
            onDisk(() -> {
                String payload = readKept();
                onMainThread(() -> adoptKept(call, attempt, payload));
            }, () -> call.resolve(new JSObject()));
        });
    }

    private void adoptKept(PluginCall call, long attempt, String payload) {
        if (destroyed || attempt != generation || pendingSignIn != null) {
            call.resolve(new JSObject());
            return;
        }
        if (session != null && details != null) {
            call.resolve(sessionDetails());
            return;
        }
        if (payload == null) {
            call.resolve(new JSObject());
            return;
        }
        try {
            JSONObject json = new JSONObject(payload);
            AuthState state = AuthState.jsonDeserialize(json.getString("authState"));
            if (!state.isAuthorized() || state.getRefreshToken() == null) throw new JSONException("The kept sign-in can't be renewed.");
            JSObject restored = new JSObject();
            restored.put("tenantId", json.getString("tenantId"));
            restored.put("clientId", json.getString("clientId"));
            restored.put("containerUrl", json.getString("containerUrl"));
            if ("library".equals(json.optString("audience"))) restored.put("audience", "library");
            session = state;
            details = restored;
            kept = true;
            call.resolve(sessionDetails());
        } catch (JSONException error) {
            forgetKept();
            call.resolve(new JSObject());
        }
    }

    @PluginMethod
    public void getAccessToken(PluginCall call) {
        onMainThread(() -> returnAccessToken(call));
    }

    private void returnAccessToken(PluginCall call) {
        AuthState current = session;
        long attempt = generation;
        String audience = call.getString("audience", "");
        if (details != null && (!audience.equals(details.optString("audience"))
            || ("library".equals(audience) && (!Objects.equals(call.getString("containerUrl"), details.optString("containerUrl"))
                || !Objects.equals(call.getString("clientId"), details.optString("clientId"))
                || !Objects.equals(call.getString("tenantId"), details.optString("tenantId")))))) {
            call.reject("This sign-in belongs to a different connection. Sign in again.", "SIGNED_OUT");
            return;
        }
        if (destroyed || current == null || !current.isAuthorized()) {
            call.reject("Sign in to Microsoft again.", "SIGNED_OUT");
            return;
        }
        String refreshBefore = current.getRefreshToken();
        // AppAuth records an OAuth error on the state itself, which would end it; this copy undoes that.
        String beforeRefresh = current.jsonSerializeString();
        current.performActionWithFreshTokens(service, (token, idToken, error) -> onMainThread(() -> {
            if (attempt != generation) {
                call.reject("The Microsoft storage connection was disconnected.", "SIGNED_OUT");
            } else if (error == null && token != null) {
                // Microsoft hands out a new refresh token as it renews access; a kept sign-in keeps the newest.
                if (kept && session == current && !Objects.equals(refreshBefore, current.getRefreshToken())) saveKept(current);
                JSObject value = new JSObject();
                value.put("accessToken", token);
                call.resolve(value);
            } else if (isTemporary(error)) {
                if (session == current && !current.isAuthorized()) recover(beforeRefresh);
                call.reject("Couldn't reach Microsoft to renew your sign-in.", "NETWORK");
            } else {
                // Microsoft refused to renew it: the sign-in expired, was revoked, or needs signing in again.
                endSession();
                call.reject("Your Microsoft sign-in has ended. Sign in again.", "SIGNED_OUT");
            }
        }));
    }

    /** Failures worth trying again later; anything else means the sign-in itself is over. */
    private static boolean isTemporary(AuthorizationException error) {
        if (error == null) return false;
        if (error.type == AuthorizationException.TYPE_GENERAL_ERROR) {
            return error.code == AuthorizationException.GeneralErrors.NETWORK_ERROR.code
                || error.code == AuthorizationException.GeneralErrors.SERVER_ERROR.code
                // A gateway's HTML error page arrives instead of Microsoft's JSON.
                || error.code == AuthorizationException.GeneralErrors.JSON_DESERIALIZATION_ERROR.code;
        }
        // Microsoft's token endpoint asks for these to be tried again after a short delay.
        return error.type == AuthorizationException.TYPE_OAUTH_TOKEN_ERROR
            && ("temporarily_unavailable".equals(error.error) || "server_error".equals(error.error));
    }

    /** Puts back the session as it was before a renewal that failed for a passing reason. */
    private void recover(String beforeRefresh) {
        try {
            session = AuthState.jsonDeserialize(beforeRefresh);
        } catch (JSONException error) {
            // Memory only: a sign-in kept on the phone can still be restored.
            invalidateSession();
        }
    }

    @PluginMethod
    public void signOut(PluginCall call) {
        onMainThread(() -> {
            endSession(
                () -> call.resolve(),
                () -> call.reject("Could not remove the Microsoft sign-in saved on this device. Try disconnecting again.", "DELETE_FAILED")
            );
        });
    }

    /** Ends the sign-in everywhere: in memory and on the phone. */
    private void endSession() {
        endSession(null, null);
    }

    private void endSession(Runnable deleted, Runnable failed) {
        invalidateSession();
        forgetKept(deleted, failed);
    }

    /** Clears the in-memory session only; a kept sign-in stays for the next run. */
    private void invalidateSession() {
        generation++;
        session = null;
        details = null;
        pendingDetails = null;
        expectedState = null;
        PluginCall pending = pendingSignIn;
        pendingSignIn = null;
        if (pending != null) pending.reject("Microsoft sign-in was cancelled.", "CANCELLED");
    }

    private JSObject sessionDetails() {
        JSObject value = new JSObject();
        value.put("tenantId", details.optString("tenantId"));
        value.put("clientId", details.optString("clientId"));
        value.put("containerUrl", details.optString("containerUrl"));
        if ("library".equals(details.optString("audience"))) value.put("audience", "library");
        value.put("kept", kept);
        return value;
    }

    private static void resolveKept(PluginCall call, boolean value) {
        JSObject result = new JSObject();
        result.put("kept", value);
        call.resolve(result);
    }

    private String keptPayload(AuthState state) {
        if (details == null || !state.isAuthorized() || state.getRefreshToken() == null) return null;
        try {
            JSONObject json = new JSONObject();
            json.put("version", 1);
            json.put("tenantId", details.optString("tenantId"));
            json.put("clientId", details.optString("clientId"));
            json.put("containerUrl", details.optString("containerUrl"));
            if ("library".equals(details.optString("audience"))) json.put("audience", "library");
            json.put("authState", state.jsonSerializeString());
            return json.toString();
        } catch (JSONException error) {
            return null;
        }
    }

    private void saveKept(AuthState state) {
        String payload = keptPayload(state);
        if (payload != null) onDisk(() -> writeKept(payload), null);
    }

    private void forgetKept() {
        forgetKept(null, null);
    }

    private void forgetKept(Runnable deleted, Runnable failed) {
        kept = false;
        onDisk(() -> {
            boolean removed = deleteKept();
            onMainThread(() -> {
                Runnable completion = removed ? deleted : failed;
                if (completion != null) completion.run();
            });
        }, () -> onMainThread(() -> {
            if (failed != null) failed.run();
        }));
    }

    /** Deletes and verifies the on-disk sign-in. Runs on the disk thread. */
    private boolean deleteKept() {
        AtomicFile file = keptFile;
        if (file == null) return false;
        try {
            file.delete();
            try {
                file.readFully();
                return false;
            } catch (FileNotFoundException missing) {
                return true;
            }
        } catch (IOException | RuntimeException error) {
            return false;
        }
    }

    private static SecretKey keystoreKey(boolean create) throws GeneralSecurityException, IOException {
        KeyStore store = KeyStore.getInstance(KEY_STORE);
        store.load(null);
        Key existing = store.getKey(KEY_ALIAS, null);
        if (existing instanceof SecretKey) return (SecretKey) existing;
        if (!create) throw new GeneralSecurityException("The sign-in key is missing.");
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEY_STORE);
        generator.init(new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build());
        return generator.generateKey();
    }

    /** Writes [IV length][IV][ciphertext and tag]. Runs on the disk thread. */
    private boolean writeKept(String payload) {
        AtomicFile file = keptFile;
        if (file == null) return false;
        FileOutputStream out = null;
        try {
            Cipher cipher = Cipher.getInstance(CIPHER);
            cipher.init(Cipher.ENCRYPT_MODE, keystoreKey(true));
            byte[] iv = cipher.getIV();
            byte[] sealed = cipher.doFinal(payload.getBytes(StandardCharsets.UTF_8));
            out = file.startWrite();
            out.write(iv.length);
            out.write(iv);
            out.write(sealed);
            file.finishWrite(out);
            return true;
        } catch (GeneralSecurityException | IOException | RuntimeException error) {
            // Keystore failures often arrive as a RuntimeException (ProviderException).
            if (out != null) file.failWrite(out);
            return false;
        }
    }

    /** Reads and decrypts the kept sign-in; null when there is none or it can't be read. Runs on the disk thread. */
    private String readKept() {
        AtomicFile file = keptFile;
        if (file == null) return null;
        try {
            byte[] data = file.readFully();
            int ivLength = data[0];
            byte[] iv = Arrays.copyOfRange(data, 1, 1 + ivLength);
            Cipher cipher = Cipher.getInstance(CIPHER);
            cipher.init(Cipher.DECRYPT_MODE, keystoreKey(false), new GCMParameterSpec(GCM_TAG_BITS, iv));
            byte[] plain = cipher.doFinal(data, 1 + ivLength, data.length - 1 - ivLength);
            return new String(plain, StandardCharsets.UTF_8);
        } catch (FileNotFoundException missing) {
            return null;
        } catch (GeneralSecurityException | IOException | RuntimeException unreadable) {
            // The key is gone or the file is damaged, so nothing can bring this sign-in back.
            file.delete();
            return null;
        }
    }

    @Override
    protected void handleOnDestroy() {
        onMainThread(() -> {
            destroyed = true;
            invalidateSession();
            if (service != null) service.dispose();
            if (disk != null) disk.shutdown();
        });
    }
}
