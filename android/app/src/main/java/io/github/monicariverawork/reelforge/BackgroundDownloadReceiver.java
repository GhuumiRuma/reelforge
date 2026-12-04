package io.github.monicariverawork.reelforge;

import android.app.DownloadManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Reconciles a DownloadManager result even when the Capacitor WebView process was not active.
 */
public final class BackgroundDownloadReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (!DownloadManager.ACTION_DOWNLOAD_COMPLETE.equals(intent.getAction())) return;
        long id = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1);
        if (id >= 0) BackgroundDownloadTasks.handleCompletedDownload(context.getApplicationContext(), id);
    }
}
