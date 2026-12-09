package io.github.monicariverawork.reelforge;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Environment;
import java.io.File;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Durable metadata for downloads owned by Android's DownloadManager.
 *
 * URLs and download IDs are kept in app-private preferences. The files themselves stay in the
 * app-specific external downloads folder so the system downloader can write them without storage
 * permission and the app can read them later after its process has been killed.
 */
final class BackgroundDownloadStore {
    private static final String PREFS = "reelforge_downloads";
    private static final String JOBS = "jobs";

    interface Mutation {
        void change(JSONObject job) throws JSONException;
    }

    private BackgroundDownloadStore() {}

    static JSONObject add(Context context, JSONObject job) throws JSONException {
        synchronized (BackgroundDownloadStore.class) {
            JSONArray jobs = read(context);
            for (int i = 0; i < jobs.length(); i++) {
                if (job.getString("id").equals(jobs.getJSONObject(i).getString("id"))) {
                    throw new IllegalStateException("That background download already exists.");
                }
            }
            jobs.put(job);
            write(context, jobs);
            return new JSONObject(job.toString());
        }
    }

    static JSONObject get(Context context, String id) throws JSONException {
        synchronized (BackgroundDownloadStore.class) {
            JSONArray jobs = read(context);
            for (int i = 0; i < jobs.length(); i++) {
                JSONObject job = jobs.getJSONObject(i);
                if (id.equals(job.optString("id"))) return new JSONObject(job.toString());
            }
        }
        return null;
    }

    static List<JSONObject> all(Context context) throws JSONException {
        synchronized (BackgroundDownloadStore.class) {
            JSONArray stored = read(context);
            List<JSONObject> jobs = new ArrayList<>(stored.length());
            for (int i = 0; i < stored.length(); i++) jobs.add(new JSONObject(stored.getJSONObject(i).toString()));
            return jobs;
        }
    }

    static JSONObject active(Context context) throws JSONException {
        for (JSONObject job : all(context)) {
            if (isActive(job.optString("status"))) return job;
        }
        return null;
    }

    static boolean isActive(String status) {
        return "pending".equals(status) || "downloading".equals(status);
    }

    static JSONObject change(Context context, String id, Mutation mutation) throws JSONException {
        synchronized (BackgroundDownloadStore.class) {
            JSONArray jobs = read(context);
            for (int i = 0; i < jobs.length(); i++) {
                JSONObject job = jobs.getJSONObject(i);
                if (!id.equals(job.optString("id"))) continue;
                mutation.change(job);
                job.put("updatedAt", System.currentTimeMillis());
                jobs.put(i, job);
                write(context, jobs);
                return new JSONObject(job.toString());
            }
        }
        throw new IllegalStateException("The background download no longer exists.");
    }

    static void remove(Context context, String id) throws JSONException {
        synchronized (BackgroundDownloadStore.class) {
            JSONArray current = read(context);
            JSONArray next = new JSONArray();
            for (int i = 0; i < current.length(); i++) {
                JSONObject job = current.getJSONObject(i);
                if (!id.equals(job.optString("id"))) next.put(job);
            }
            write(context, next);
        }
    }

    static JSONObject findPartOwner(Context context, long downloadId) throws JSONException {
        for (JSONObject job : all(context)) {
            JSONArray parts = job.optJSONArray("parts");
            if (parts == null) continue;
            for (int i = 0; i < parts.length(); i++) {
                if (parts.getJSONObject(i).optLong("downloadId", -1) == downloadId) return job;
            }
        }
        return null;
    }

    static File jobDirectory(Context context, String id) {
        requireToken(id, "download id");
        File downloads = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        if (downloads == null) throw new IllegalStateException("Download storage is unavailable.");
        return new File(downloads, "ReelForge/" + id);
    }

    static File partFile(Context context, String id, String key) {
        requireToken(key, "download part");
        File directory = jobDirectory(context, id);
        if (!directory.exists() && !directory.mkdirs()) throw new IllegalStateException("Could not create download storage.");
        return new File(directory, key + ".media");
    }

    static String partDestination(Context context, String id, String key) {
        partFile(context, id, key);
        return "ReelForge/" + id + "/" + key + ".media";
    }

    static void deleteJobFiles(Context context, String id) {
        deleteTree(jobDirectory(context, id));
    }

    static void deletePart(Context context, String id, String key) {
        File file = partFile(context, id, key);
        if (file.exists() && !file.delete()) throw new IllegalStateException("Could not remove a partial download.");
    }

    static void requireToken(String value, String label) {
        if (value == null || !value.matches("[A-Za-z0-9_-]{1,80}")) {
            throw new IllegalArgumentException("Invalid " + label + ".");
        }
    }

    private static JSONArray read(Context context) throws JSONException {
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String raw = prefs.getString(JOBS, "[]");
        JSONArray jobs = new JSONArray(raw);
        return jobs;
    }

    private static void write(Context context, JSONArray jobs) {
        if (
            !context
                .getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .edit()
                .putString(JOBS, jobs.toString())
                .commit()
        ) {
            throw new IllegalStateException("Could not persist the background download.");
        }
    }

    private static void deleteTree(File file) {
        if (!file.exists()) return;
        File[] children = file.listFiles();
        if (children != null) for (File child : children) deleteTree(child);
        if (!file.delete()) throw new IllegalStateException("Could not remove a background download.");
    }
}
