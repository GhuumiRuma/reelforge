package io.github.monicariverawork.reelforge;

import android.content.Intent;
import android.net.Uri;
import android.provider.Settings;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "ReelForgeSystem")
public final class ReelForgeSystemPlugin extends Plugin {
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
        else call.reject("Could not move ReelForge to the background.");
    }
}
