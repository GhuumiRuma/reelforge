package io.github.monicariverawork.reelforge;

import android.app.DownloadManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.util.Base64;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Starts and reconciles background downloads through Android's system DownloadManager.
 *
 * The system owns network retries and process lifetime. ReelForge only persists the job plan and
 * app-specific output paths, then turns successful picture/sound files back into Blobs after the
 * WebView returns.
 */
final class BackgroundDownloadTasks {
    private static final String TAG = "ReelForgeDownloads";
    private static final String CHANNEL_ID = "background-downloads";
    private static final int MAX_PARTS = 4;

    private BackgroundDownloadTasks() {}

    static JSONObject start(
        Context context,
        String id,
        String title,
        String label,
        JSONArray suppliedParts,
        JSONObject metadata
    ) throws Exception {
        BackgroundDownloadStore.requireToken(id, "download id");
        JSONObject active = BackgroundDownloadStore.active(context);
        if (active != null) throw new IllegalStateException("Another download is already running.");
        if (suppliedParts == null || suppliedParts.length() == 0 || suppliedParts.length() > MAX_PARTS) {
            throw new IllegalArgumentException("A download must contain between one and four files.");
        }

        long now = System.currentTimeMillis();
        JSONObject job = new JSONObject();
        job.put("id", id);
        job.put("title", bounded(title, 160, "Download"));
        job.put("label", bounded(label, 100, "Downloading"));
        job.put("status", "pending");
        job.put("createdAt", now);
        job.put("updatedAt", now);
        job.put("metadata", metadata == null ? new JSONObject() : metadata);
        JSONArray parts = new JSONArray();
        for (int i = 0; i < suppliedParts.length(); i++) parts.put(validatePart(suppliedParts.getJSONObject(i)));
        job.put("parts", parts);
        BackgroundDownloadStore.add(context, job);

        try {
            for (int i = 0; i < parts.length(); i++) enqueuePart(context, id, i);
            return clientJob(context, BackgroundDownloadStore.get(context, id));
        } catch (Exception error) {
            failJob(context, id, readableStartFailure(error));
            throw error;
        }
    }

    static JSONArray list(Context context) throws Exception {
        for (JSONObject job : BackgroundDownloadStore.all(context)) {
            if (BackgroundDownloadStore.isActive(job.optString("status"))) reconcile(context, job.optString("id"));
        }
        JSONArray result = new JSONArray();
        for (JSONObject job : BackgroundDownloadStore.all(context)) result.put(clientJob(context, job));
        return result;
    }

    static void cancel(Context context, String id) throws Exception {
        JSONObject job = BackgroundDownloadStore.get(context, id);
        if (job == null) return;
        BackgroundDownloadStore.change(context, id, current -> current.put("status", "cancelled"));
        removeDownloads(context, job);
        BackgroundDownloadStore.deleteJobFiles(context, id);
        BackgroundDownloadStore.remove(context, id);
    }

    static void discard(Context context, String id) throws Exception {
        cancel(context, id);
    }

    static JSONObject readChunk(Context context, String id, String key, long offset, int requestedLength) throws Exception {
        JSONObject job = BackgroundDownloadStore.get(context, id);
        if (job == null || !"completed".equals(job.optString("status"))) {
            throw new IllegalStateException("That download is not ready yet.");
        }
        BackgroundDownloadStore.requireToken(key, "download part");
        JSONObject part = findPart(job, key);
        if (part == null || !"done".equals(part.optString("state"))) throw new IllegalStateException("That downloaded file is unavailable.");
        File file = BackgroundDownloadStore.partFile(context, id, key);
        if (!file.isFile() || offset < 0 || offset > file.length()) throw new IllegalStateException("That downloaded file changed before it could be opened.");
        int length = Math.max(0, Math.min(requestedLength, 512 * 1024));
        length = (int) Math.min(length, file.length() - offset);
        byte[] bytes = new byte[length];
        if (length > 0) {
            try (RandomAccessFile input = new RandomAccessFile(file, "r")) {
                input.seek(offset);
                input.readFully(bytes);
            }
        }
        JSONObject result = new JSONObject();
        result.put("data", Base64.encodeToString(bytes, Base64.NO_WRAP));
        result.put("size", file.length());
        result.put("mime", part.optString("mime", "application/octet-stream"));
        result.put("done", offset + length >= file.length());
        return result;
    }

    static void handleCompletedDownload(Context context, long downloadId) {
        try {
            JSONObject owner = BackgroundDownloadStore.findPartOwner(context, downloadId);
            if (owner == null) return;
            completePart(context, owner.optString("id"), downloadId);
        } catch (Exception error) {
            Log.e(TAG, "Could not reconcile a completed system download", error);
        }
    }

    private static JSONObject validatePart(JSONObject supplied) throws JSONException {
        String key = supplied.optString("key");
        BackgroundDownloadStore.requireToken(key, "download part");
        JSONArray suppliedUrls = supplied.optJSONArray("urls");
        if (suppliedUrls == null || suppliedUrls.length() == 0 || suppliedUrls.length() > 8) {
            throw new IllegalArgumentException("A download file needs one to eight source URLs.");
        }
        JSONArray urls = new JSONArray();
        for (int i = 0; i < suppliedUrls.length(); i++) {
            String url = suppliedUrls.optString(i);
            Uri uri = Uri.parse(url);
            if (!"http".equalsIgnoreCase(uri.getScheme()) && !"https".equalsIgnoreCase(uri.getScheme())) {
                throw new IllegalArgumentException("Only HTTP downloads are supported.");
            }
            urls.put(url);
        }
        String range = supplied.optString("range", "none");
        if (!"none".equals(range) && !"header".equals(range) && !"query".equals(range)) {
            throw new IllegalArgumentException("Unknown download range strategy.");
        }
        JSONObject headers = supplied.optJSONObject("headers");
        JSONObject part = new JSONObject();
        part.put("key", key);
        part.put("mime", bounded(supplied.optString("mime", "application/octet-stream"), 120, "application/octet-stream"));
        part.put("urls", urls);
        part.put("headers", headers == null ? new JSONObject() : headers);
        part.put("range", range);
        part.put("expected", Math.max(0, supplied.optLong("bytes", 0)));
        part.put("candidate", 0);
        part.put("state", "pending");
        part.put("downloadId", -1);
        part.put("size", 0);
        return part;
    }

    private static void enqueuePart(Context context, String jobId, int partIndex) throws Exception {
        JSONObject before = BackgroundDownloadStore.get(context, jobId);
        if (before == null) throw new IllegalStateException("The background download no longer exists.");
        JSONObject planned = before.getJSONArray("parts").getJSONObject(partIndex);
        int candidate = planned.optInt("candidate", 0);
        JSONArray urls = planned.getJSONArray("urls");
        if (candidate < 0 || candidate >= urls.length()) throw new IllegalStateException("No source URL remains for this download.");
        String key = planned.getString("key");
        File output = BackgroundDownloadStore.partFile(context, jobId, key);
        if (output.exists() && !output.delete()) throw new IllegalStateException("Could not replace a partial download.");
        String url = urls.getString(candidate);
        long expected = planned.optLong("expected", 0);
        String range = planned.optString("range", "none");
        if ("query".equals(range) && expected > 0) {
            url += (url.contains("?") ? "&" : "?") + "range=0-" + (expected - 1);
        }
        DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
        request.setAllowedNetworkTypes(DownloadManager.Request.NETWORK_WIFI | DownloadManager.Request.NETWORK_MOBILE);
        request.setAllowedOverRoaming(true);
        request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
        request.setVisibleInDownloadsUi(false);
        request.setTitle(before.optString("title", "ReelForge download"));
        request.setDescription(before.optString("label", "Downloading"));
        request.setMimeType(planned.optString("mime", "application/octet-stream"));
        request.setDestinationInExternalFilesDir(
            context,
            android.os.Environment.DIRECTORY_DOWNLOADS,
            BackgroundDownloadStore.partDestination(context, jobId, key)
        );
        JSONObject headers = planned.optJSONObject("headers");
        if (headers != null) {
            JSONArray names = headers.names();
            if (names != null) for (int i = 0; i < names.length(); i++) {
                String name = names.getString(i);
                request.addRequestHeader(name, headers.getString(name));
            }
        }
        if ("header".equals(range)) {
            request.addRequestHeader("Range", expected > 0 ? "bytes=0-" + (expected - 1) : "bytes=0-");
        }

        DownloadManager downloads = (DownloadManager) context.getSystemService(Context.DOWNLOAD_SERVICE);
        if (downloads == null) throw new IllegalStateException("Android's download manager is unavailable.");
        long downloadId = downloads.enqueue(request);
        BackgroundDownloadStore.change(context, jobId, job -> {
            job.put("status", "downloading");
            JSONObject part = job.getJSONArray("parts").getJSONObject(partIndex);
            part.put("downloadId", downloadId);
            part.put("state", "downloading");
            part.put("size", 0);
        });
    }

    private static void reconcile(Context context, String jobId) throws Exception {
        JSONObject job = BackgroundDownloadStore.get(context, jobId);
        if (job == null || !BackgroundDownloadStore.isActive(job.optString("status"))) return;
        JSONArray parts = job.getJSONArray("parts");
        for (int i = 0; i < parts.length(); i++) {
            JSONObject current = BackgroundDownloadStore.get(context, jobId);
            if (current == null || !BackgroundDownloadStore.isActive(current.optString("status"))) return;
            JSONObject part = current.getJSONArray("parts").getJSONObject(i);
            String state = part.optString("state");
            if ("pending".equals(state)) {
                enqueuePart(context, jobId, i);
                continue;
            }
            if (!"downloading".equals(state)) continue;
            long downloadId = part.optLong("downloadId", -1);
            int status = statusFor(context, downloadId);
            if (status == DownloadManager.STATUS_SUCCESSFUL || status == DownloadManager.STATUS_FAILED) {
                completePart(context, jobId, downloadId);
            } else if (status == 0) {
                failOrAdvance(context, jobId, i, downloadId, "The download was interrupted.");
            }
        }
    }

    private static void completePart(Context context, String jobId, long downloadId) throws Exception {
        JSONObject job = BackgroundDownloadStore.get(context, jobId);
        if (job == null || !BackgroundDownloadStore.isActive(job.optString("status"))) return;
        int partIndex = findPartIndex(job, downloadId);
        if (partIndex < 0) return;
        JSONObject part = job.getJSONArray("parts").getJSONObject(partIndex);
        if (!"downloading".equals(part.optString("state"))) return;
        int status = statusFor(context, downloadId);
        if (status == 0) return;
        if (status != DownloadManager.STATUS_SUCCESSFUL) {
            int reason = reasonFor(context, downloadId);
            failOrAdvance(context, jobId, partIndex, downloadId, failureMessage(reason));
            return;
        }

        String key = part.getString("key");
        File file = BackgroundDownloadStore.partFile(context, jobId, key);
        long expected = part.optLong("expected", 0);
        if (expected <= 0) expected = progressFor(context, downloadId).total;
        String problem = fileProblem(file, expected);
        if (problem != null) {
            failOrAdvance(context, jobId, partIndex, downloadId, problem);
            return;
        }

        markPartComplete(context, jobId, partIndex, file);
    }

    private static void markPartComplete(Context context, String jobId, int partIndex, File file) throws Exception {
        JSONObject changed = BackgroundDownloadStore.change(context, jobId, current -> {
            if (!BackgroundDownloadStore.isActive(current.optString("status"))) return;
            JSONArray currentParts = current.getJSONArray("parts");
            JSONObject done = currentParts.getJSONObject(partIndex);
            done.put("state", "done");
            done.put("size", file.length());
            boolean complete = true;
            for (int i = 0; i < currentParts.length(); i++) {
                if (!"done".equals(currentParts.getJSONObject(i).optString("state"))) complete = false;
            }
            current.put("status", complete ? "completed" : "downloading");
        });
        if ("completed".equals(changed.optString("status"))) notifyResult(context, changed, true);
    }

    private static void failOrAdvance(Context context, String jobId, int partIndex, long downloadId, String message) throws Exception {
        JSONObject job = BackgroundDownloadStore.get(context, jobId);
        if (job == null || !BackgroundDownloadStore.isActive(job.optString("status"))) return;
        JSONObject part = job.getJSONArray("parts").getJSONObject(partIndex);
        DownloadManager downloads = (DownloadManager) context.getSystemService(Context.DOWNLOAD_SERVICE);
        if (downloads != null && downloadId >= 0) downloads.remove(downloadId);
        int next = part.optInt("candidate", 0) + 1;
        if (next < part.getJSONArray("urls").length()) {
            JSONObject advanced = BackgroundDownloadStore.change(context, jobId, current -> {
                if (!BackgroundDownloadStore.isActive(current.optString("status"))) return;
                JSONObject retry = current.getJSONArray("parts").getJSONObject(partIndex);
                retry.put("candidate", next);
                retry.put("downloadId", -1);
                retry.put("state", "pending");
            });
            if (!BackgroundDownloadStore.isActive(advanced.optString("status"))) return;
            try {
                BackgroundDownloadStore.deletePart(context, jobId, part.getString("key"));
            } catch (IllegalStateException ignored) {
                failJob(context, jobId, "Could not replace a partial download.");
                return;
            }
            enqueuePart(context, jobId, partIndex);
        } else {
            failJob(context, jobId, message);
        }
    }

    private static void failJob(Context context, String jobId, String message) {
        JSONObject failed = null;
        try {
            JSONObject job = BackgroundDownloadStore.get(context, jobId);
            failed = BackgroundDownloadStore.change(context, jobId, current -> {
                current.put("status", "failed");
                current.put("error", message);
                JSONArray parts = current.optJSONArray("parts");
                if (parts != null) for (int i = 0; i < parts.length(); i++) {
                    JSONObject part = parts.getJSONObject(i);
                    if (!"done".equals(part.optString("state"))) part.put("state", "failed");
                }
            });
            if (job != null) removeDownloads(context, job);
            try {
                BackgroundDownloadStore.deleteJobFiles(context, jobId);
            } catch (IllegalStateException error) {
                Log.w(TAG, "Could not remove failed download files", error);
            }
        } catch (Exception error) {
            Log.e(TAG, "Could not persist background download failure", error);
        }
        if (failed != null) notifyResult(context, failed, false);
    }

    private static void removeDownloads(Context context, JSONObject job) throws JSONException {
        DownloadManager downloads = (DownloadManager) context.getSystemService(Context.DOWNLOAD_SERVICE);
        if (downloads == null) return;
        long[] ids = downloadIds(job);
        if (ids.length > 0) downloads.remove(ids);
    }

    private static long[] downloadIds(JSONObject job) throws JSONException {
        JSONArray parts = job.optJSONArray("parts");
        if (parts == null) return new long[0];
        long[] ids = new long[parts.length()];
        int count = 0;
        for (int i = 0; i < parts.length(); i++) {
            long id = parts.getJSONObject(i).optLong("downloadId", -1);
            if (id >= 0) ids[count++] = id;
        }
        return java.util.Arrays.copyOf(ids, count);
    }

    private static JSONObject clientJob(Context context, JSONObject job) throws Exception {
        JSONObject result = new JSONObject();
        result.put("id", job.getString("id"));
        result.put("title", job.optString("title", "Download"));
        result.put("label", job.optString("label", "Downloading"));
        result.put("status", job.optString("status", "failed"));
        result.put("error", job.has("error") ? job.optString("error") : JSONObject.NULL);
        result.put("createdAt", job.optLong("createdAt"));
        result.put("updatedAt", job.optLong("updatedAt"));
        result.put("metadata", job.optJSONObject("metadata") == null ? new JSONObject() : job.optJSONObject("metadata"));
        JSONArray parts = job.optJSONArray("parts");
        JSONArray output = new JSONArray();
        long downloaded = 0;
        long total = 0;
        boolean allTotalsKnown = true;
        if (parts != null) for (int i = 0; i < parts.length(); i++) {
            JSONObject part = parts.getJSONObject(i);
            JSONObject clientPart = new JSONObject();
            clientPart.put("key", part.getString("key"));
            clientPart.put("mime", part.optString("mime", "application/octet-stream"));
            long expected = part.optLong("expected", 0);
            long size = part.optLong("size", 0);
            long partTotal = expected;
            boolean partTotalKnown = expected > 0;
            if ("downloading".equals(part.optString("state"))) {
                Progress progress = progressFor(context, part.optLong("downloadId", -1));
                size = progress.downloaded;
                if (progress.total > 0) {
                    partTotal = progress.total;
                    partTotalKnown = true;
                } else if (expected > 0) partTotal = expected;
            }
            allTotalsKnown &= partTotalKnown;
            downloaded += size;
            total += Math.max(0, partTotal);
            clientPart.put("size", size);
            clientPart.put("state", part.optString("state"));
            output.put(clientPart);
        }
        result.put("parts", output);
        result.put("downloadedBytes", downloaded);
        result.put("totalBytes", total);
        double progress = "completed".equals(job.optString("status"))
            ? 1
            : allTotalsKnown && total > 0
                ? Math.max(0, Math.min(1, (double) downloaded / total))
                : -1;
        result.put("progress", progress >= 0 ? progress : JSONObject.NULL);
        return result;
    }

    private static Progress progressFor(Context context, long downloadId) {
        DownloadManager manager = (DownloadManager) context.getSystemService(Context.DOWNLOAD_SERVICE);
        if (manager == null || downloadId < 0) return new Progress(0, 0);
        try (Cursor cursor = manager.query(new DownloadManager.Query().setFilterById(downloadId))) {
            if (cursor == null || !cursor.moveToFirst()) return new Progress(0, 0);
            long downloaded = cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR));
            long total = cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES));
            return new Progress(downloaded, total);
        }
    }

    private static int statusFor(Context context, long downloadId) {
        return queryInt(context, downloadId, DownloadManager.COLUMN_STATUS);
    }

    private static int reasonFor(Context context, long downloadId) {
        return queryInt(context, downloadId, DownloadManager.COLUMN_REASON);
    }

    private static int queryInt(Context context, long downloadId, String column) {
        DownloadManager manager = (DownloadManager) context.getSystemService(Context.DOWNLOAD_SERVICE);
        if (manager == null || downloadId < 0) return 0;
        try (Cursor cursor = manager.query(new DownloadManager.Query().setFilterById(downloadId))) {
            return cursor != null && cursor.moveToFirst() ? cursor.getInt(cursor.getColumnIndexOrThrow(column)) : 0;
        }
    }

    private static int findPartIndex(JSONObject job, long downloadId) throws JSONException {
        JSONArray parts = job.optJSONArray("parts");
        if (parts == null) return -1;
        for (int i = 0; i < parts.length(); i++) {
            if (parts.getJSONObject(i).optLong("downloadId", -1) == downloadId) return i;
        }
        return -1;
    }

    private static JSONObject findPart(JSONObject job, String key) throws JSONException {
        JSONArray parts = job.optJSONArray("parts");
        if (parts == null) return null;
        for (int i = 0; i < parts.length(); i++) {
            JSONObject part = parts.getJSONObject(i);
            if (key.equals(part.optString("key"))) return part;
        }
        return null;
    }

    private static String fileProblem(File file, long expected) {
        if (!file.isFile() || file.length() <= 0) return "The server sent an empty download.";
        if (expected > 0 && file.length() != expected) return "The server stopped the download before it finished.";
        try (FileInputStream input = new FileInputStream(file)) {
            byte[] start = new byte[256];
            int count = 0;
            while (count < start.length) {
                int read = input.read(start, count, start.length - count);
                if (read < 0) break;
                count += read;
            }
            String prefix = new String(start, 0, count, java.nio.charset.StandardCharsets.US_ASCII)
                .trim()
                .toLowerCase(Locale.ROOT);
            if (prefix.startsWith("<!doctype") || prefix.startsWith("<html") || prefix.contains("\"error\"")) {
                return "The server sent an error page instead of media.";
            }
        } catch (IOException error) {
            return "The downloaded file could not be read.";
        }
        return null;
    }

    private static String failureMessage(int reason) {
        return switch (reason) {
            case DownloadManager.ERROR_INSUFFICIENT_SPACE -> "The phone is out of space for this download.";
            case DownloadManager.ERROR_DEVICE_NOT_FOUND -> "Download storage is unavailable.";
            case DownloadManager.ERROR_HTTP_DATA_ERROR, DownloadManager.ERROR_CANNOT_RESUME -> "The connection stopped before the download finished.";
            case DownloadManager.ERROR_TOO_MANY_REDIRECTS -> "The download link redirected too many times.";
            case DownloadManager.ERROR_UNHANDLED_HTTP_CODE -> "The server refused the download.";
            case DownloadManager.ERROR_FILE_ERROR -> "The downloaded file could not be saved.";
            default -> "The download could not finish. Check the connection and try again.";
        };
    }

    private static String readableStartFailure(Exception error) {
        String message = error.getMessage();
        return message == null || message.trim().isEmpty() ? "The download could not start." : message;
    }

    private static String bounded(String value, int limit, String fallback) {
        String safe = value == null ? "" : value.trim();
        if (safe.isEmpty()) safe = fallback;
        return safe.length() <= limit ? safe : safe.substring(0, limit);
    }

    private static void notifyResult(Context context, JSONObject job, boolean ready) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "Media downloads",
                NotificationManager.IMPORTANCE_DEFAULT
            );
            channel.setDescription("ReelForge video and audio downloads");
            NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null) manager.createNotificationChannel(channel);
        }
        Intent launch = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
        PendingIntent open = null;
        if (launch != null) {
            launch.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            launch.putExtra("reelforge_download", job.optString("id"));
            open = PendingIntent.getActivity(
                context,
                job.optString("id").hashCode(),
                launch,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );
        }
        NotificationCompat.Builder notification = new NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(ready ? android.R.drawable.stat_sys_download_done : android.R.drawable.stat_notify_error)
            .setContentTitle(ready ? "Download ready" : "Download stopped")
            .setContentText(ready ? job.optString("title", "Download") : job.optString("error", "The download could not finish."))
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT);
        if (open != null) notification.setContentIntent(open);
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) {
            try {
                manager.notify(81_000 + Math.abs(job.optString("id").hashCode() % 10_000), notification.build());
            } catch (SecurityException error) {
                Log.w(TAG, "Download finished, but notification permission is denied", error);
            }
        }
    }

    private static final class Progress {
        final long downloaded;
        final long total;

        Progress(long downloaded, long total) {
            this.downloaded = downloaded;
            this.total = total;
        }
    }
}
