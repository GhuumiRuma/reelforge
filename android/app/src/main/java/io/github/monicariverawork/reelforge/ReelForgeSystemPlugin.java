package io.github.monicariverawork.reelforge;

import android.content.Intent;
import android.net.Uri;
import android.provider.Settings;
import android.app.Activity;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.ActivityCallback;

@CapacitorPlugin(name = "ReelForgeSystem")
public final class ReelForgeSystemPlugin extends Plugin {
    private String legacyPackage() {
        String current = getContext().getPackageName();
        if ("io.github.monicariverawork.reelforge".equals(current)) return "io.github.ghuumiruma.reelforge";
        if ("io.github.monicariverawork.reelforge.experimental".equals(current)) return "io.github.ghuumiruma.reelforge.experimental";
        return null;
    }

    private Intent legacyLaunch() {
        String legacy = legacyPackage();
        return legacy == null ? null : getContext().getPackageManager().getLaunchIntentForPackage(legacy);
    }

    @PluginMethod
    public void legacyAppAvailable(PluginCall call) {
        try {
            JSObject data = new JSObject();
            data.put("available", legacyLaunch() != null);
            call.resolve(data);
        } catch (SecurityException error) {
            call.reject("Could not check for the older ReelForge install.", error);
        }
    }

    @PluginMethod
    public void openLegacyApp(PluginCall call) {
        try {
            Intent intent = legacyLaunch();
            JSObject data = new JSObject();
            data.put("opened", intent != null);
            if (intent != null) getActivity().startActivity(intent);
            call.resolve(data);
        } catch (android.content.ActivityNotFoundException | SecurityException error) {
            call.reject("Could not open the older ReelForge install.", error);
        }
    }

    @PluginMethod
    public void browseAssets(PluginCall call) {
        startActivityForResult(call, new Intent(getActivity(), AssetBrowserActivity.class), "browserResult");
    }

    @ActivityCallback
    private void browserResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject data = new JSObject();
        if (result.getResultCode() == Activity.RESULT_OK && result.getData() != null) {
            data.put("url", result.getData().getStringExtra("url"));
        }
        call.resolve(data);
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            Uri.fromParts("package", getContext().getPackageName(), null));
        try {
            getActivity().startActivity(intent);
            call.resolve();
        } catch (android.content.ActivityNotFoundException | SecurityException error) {
            call.reject("Could not open Android app settings.", error);
        }
    }

    @PluginMethod
    public void background(PluginCall call) {
        if (getActivity().moveTaskToBack(true)) call.resolve();
        else call.reject("Could not move Reelly? to the background.");
    }
}
