package io.github.monicariverawork.reelforge;

import android.os.Bundle;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

/**
 * Hosts the web editor in Capacitor's WebView bridge.
 *
 * ReelForge has no native editing screen today: plugins, lifecycle and the JavaScript
 * bridge are configured by Capacitor, while React owns routing and application state.
 */
public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ReelForgeDownloadPlugin.class);
        registerPlugin(ReelForgeIdentityPlugin.class);
        registerPlugin(ReelForgeLibraryPlugin.class);
        registerPlugin(ReelForgeHttpPlugin.class);
        super.onCreate(savedInstanceState);
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (bridge != null && bridge.getWebView().canGoBack()) {
                    bridge.getWebView().goBack();
                } else {
                    setEnabled(false);
                    getOnBackPressedDispatcher().onBackPressed();
                    setEnabled(true);
                }
            }
        });
    }
}
