package io.github.monicariverawork.reelforge;

import android.content.Intent;
import android.net.Uri;
import android.os.Looper;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.UUID;
import net.openid.appauth.AuthState;
import net.openid.appauth.AuthorizationException;
import net.openid.appauth.AuthorizationRequest;
import net.openid.appauth.AuthorizationResponse;
import net.openid.appauth.AuthorizationService;
import net.openid.appauth.AuthorizationServiceConfiguration;
import net.openid.appauth.ResponseTypeValues;

/** Browser-based public-client sign-in. AuthState is deliberately never serialized to disk. */
@CapacitorPlugin(name = "ReelForgeIdentity")
public final class ReelForgeIdentityPlugin extends Plugin {
    private AuthorizationService service;
    // All identity state and call completion are confined to the main thread.
    private AuthState session;
    private PluginCall pendingSignIn;
    private String expectedState;
    private long generation;
    private boolean destroyed;

    private void onMainThread(Runnable action) {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            action.run();
        } else {
            getBridge().executeOnMainThread(action);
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
        try {
            UUID.fromString(tenant);
            UUID.fromString(client);
        } catch (IllegalArgumentException error) {
            call.reject("Enter the directory (tenant) ID and application (client) ID from Azure.");
            return;
        }
        session = null;
        generation++;
        pendingSignIn = call;
        String authority = "https://login.microsoftonline.com/" + tenant + "/oauth2/v2.0/";
        AuthorizationServiceConfiguration configuration = new AuthorizationServiceConfiguration(
            Uri.parse(authority + "authorize"), Uri.parse(authority + "token")
        );
        AuthorizationRequest request = new AuthorizationRequest.Builder(
            configuration, client, ResponseTypeValues.CODE,
            Uri.parse(getContext().getPackageName() + "://oauth2redirect")
        )
            .setScope("https://storage.azure.com/user_impersonation offline_access")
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
                call.reject("Microsoft sign-in failed. Check the tenant, mobile redirect URI and Azure Storage delegated permission.");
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
                call.reject("Microsoft could not authorize storage access. Check the public-client redirect URI and consent for Azure Storage user_impersonation.");
                return;
            }
            candidate.update(tokens, null);
            session = candidate;
            call.resolve();
        }));
    }

    @PluginMethod
    public void getAccessToken(PluginCall call) {
        onMainThread(() -> returnAccessToken(call));
    }

    private void returnAccessToken(PluginCall call) {
        AuthState current = session;
        long attempt = generation;
        if (current == null || !current.isAuthorized()) {
            call.reject("Sign in to Microsoft again from Settings > Cloud storage.");
            return;
        }
        current.performActionWithFreshTokens(service, (token, idToken, error) -> onMainThread(() -> {
            if (attempt != generation || session != current) {
                call.reject("The Microsoft storage connection was disconnected.");
            } else if (error != null || token == null) {
                call.reject("Microsoft storage access expired. Disconnect and sign in again.");
            } else {
                JSObject value = new JSObject();
                value.put("accessToken", token);
                call.resolve(value);
            }
        }));
    }

    @PluginMethod
    public void signOut(PluginCall call) {
        onMainThread(() -> {
            invalidateSession();
            call.resolve();
        });
    }

    private void invalidateSession() {
        generation++;
        session = null;
        expectedState = null;
        PluginCall pending = pendingSignIn;
        pendingSignIn = null;
        if (pending != null) pending.reject("Microsoft sign-in was cancelled.", "CANCELLED");
    }

    @Override
    protected void handleOnDestroy() {
        onMainThread(() -> {
            destroyed = true;
            invalidateSession();
            if (service != null) service.dispose();
        });
    }
}
