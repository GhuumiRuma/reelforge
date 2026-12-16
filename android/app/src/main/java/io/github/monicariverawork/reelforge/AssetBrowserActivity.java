package io.github.monicariverawork.reelforge;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.Toast;

/** Untrusted pages live in a separate WebView without the Capacitor bridge. */
public final class AssetBrowserActivity extends Activity {
    private WebView browser;
    private EditText address;

    private static boolean webUrl(String value) {
        Uri uri = Uri.parse(value);
        return ("https".equalsIgnoreCase(uri.getScheme()) || "http".equalsIgnoreCase(uri.getScheme()))
            && uri.getHost() != null;
    }

    private void navigate() {
        String text = address.getText().toString().trim();
        if (text.isEmpty()) return;
        String url = webUrl(text) ? text : "https://duckduckgo.com/?q=" + Uri.encode(text);
        browser.loadUrl(url);
    }

    private Button button(String text, Runnable action) {
        Button button = new Button(this);
        button.setText(text);
        button.setAllCaps(false);
        button.setMinWidth(0);
        button.setMinimumWidth(0);
        button.setPadding(4, 0, 4, 0);
        button.setLayoutParams(new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        button.setOnClickListener(v -> action.run());
        return button;
    }

    @Override
    public void onCreate(Bundle state) {
        super.onCreate(state);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.WHITE);
        LinearLayout controls = new LinearLayout(this);
        controls.addView(button("Close", this::finish));
        controls.addView(button("Back", () -> { if (browser.canGoBack()) browser.goBack(); }));
        controls.addView(button("Forward", () -> { if (browser.canGoForward()) browser.goForward(); }));
        controls.addView(button("Use link", () -> {
            String url = browser.getUrl();
            if (url == null || !webUrl(url)) {
                Toast.makeText(this, "No web link to use", Toast.LENGTH_SHORT).show();
                return;
            }
            setResult(RESULT_OK, new Intent().putExtra("url", url));
            finish();
        }));
        root.addView(controls);
        address = new EditText(this);
        address.setSingleLine(true);
        address.setHint("Search DuckDuckGo or enter a URL");
        address.setImeOptions(EditorInfo.IME_ACTION_GO);
        address.setOnEditorActionListener((v, action, event) -> {
            if (action == EditorInfo.IME_ACTION_GO || (event != null && event.getKeyCode() == KeyEvent.KEYCODE_ENTER && event.getAction() == KeyEvent.ACTION_DOWN)) {
                navigate();
                return true;
            }
            return false;
        });
        root.addView(address);
        browser = new WebView(this);
        WebSettings settings = browser.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        browser.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !webUrl(request.getUrl().toString());
            }
            @Override
            public void onPageFinished(WebView view, String url) {
                if (webUrl(url)) address.setText(url);
            }
        });
        root.addView(browser, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        setContentView(root);
        if (state == null || browser.restoreState(state) == null) browser.loadUrl("https://duckduckgo.com/");
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        browser.saveState(state);
        super.onSaveInstanceState(state);
    }

    @Override
    public void onBackPressed() {
        if (browser.canGoBack()) browser.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        ((ViewGroup) browser.getParent()).removeView(browser);
        browser.destroy();
        super.onDestroy();
    }
}
