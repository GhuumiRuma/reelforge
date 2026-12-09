package io.github.monicariverawork.reelforge;

import android.media.MediaScannerConnection;
import android.os.Environment;
import android.os.StatFs;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.RandomAccessFile;

/** Android-only storage helpers for the recovery mirror and legacy 64-bit ranges. */
@CapacitorPlugin(name = "ReelForgeLibrary")
public final class ReelForgeLibraryPlugin extends Plugin {
    private static final int MAX_RANGE_BYTES = 3 * 1024 * 1024;

    /** Reports free space before a recovery snapshot begins writing content-addressed chunks. */
    @PluginMethod
    public void storageInfo(PluginCall call) {
        execute(() -> {
            try {
                File documents = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS);
                StatFs storage = new StatFs(documents.exists() ? documents.getPath() : documents.getParentFile().getPath());
                JSObject result = new JSObject();
                result.put("available", storage.getAvailableBytes());
                call.resolve(result);
            } catch (Exception error) {
                call.reject(readable(error), error);
            }
        });
    }

    /** Registers a newly renamed public Documents file before a later process tries to read it. */
    @PluginMethod
    public void indexFile(PluginCall call) {
        String path = call.getString("path");
        execute(() -> {
            try {
                File file = safeFile(path);
                if (!file.isFile()) throw new FileNotFoundException("Recovery file does not exist.");
                MediaScannerConnection.scanFile(
                    getContext(),
                    new String[] { file.getPath() },
                    null,
                    (scannedPath, uri) -> {
                        if (uri == null) call.reject("Could not index the recovery file.");
                        else call.resolve();
                    }
                );
            } catch (Exception error) {
                call.reject(readable(error), error);
            }
        });
    }

    @PluginMethod
    public void readRange(PluginCall call) {
        String path = call.getString("path");
        Object rawOffset = call.getData().opt("offset");
        Integer length = call.getInt("length");
        execute(() -> {
            try {
                if (path == null || path.length() > 512 || !(rawOffset instanceof Number) || length == null) {
                    throw new IllegalArgumentException("A path, offset and length are required.");
                }
                long offset = ((Number) rawOffset).longValue();
                if (offset < 0 || length < 0 || length > MAX_RANGE_BYTES) {
                    throw new IllegalArgumentException("The requested Documents range is invalid.");
                }
                File file = safeFile(path);
                if (!file.isFile()) throw new FileNotFoundException("Recovery file does not exist.");
                if (offset > file.length() || length > file.length() - offset) {
                    throw new IOException("The requested Documents range is past the end of the file.");
                }
                byte[] bytes = new byte[length];
                try (RandomAccessFile input = new RandomAccessFile(file, "r")) {
                    input.seek(offset);
                    int read = 0;
                    while (read < length) {
                        int part = input.read(bytes, read, length - read);
                        if (part <= 0) throw new IOException("The recovery file ended early.");
                        read += part;
                    }
                }
                JSObject result = new JSObject();
                result.put("data", Base64.encodeToString(bytes, Base64.NO_WRAP));
                call.resolve(result);
            } catch (Exception error) {
                call.reject(readable(error), error);
            }
        });
    }

    private File safeFile(String path) throws IOException {
        File documents = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS);
        File root = documents.getCanonicalFile();
        File target = new File(root, path).getCanonicalFile();
        String prefix = root.getPath() + File.separator;
        if (!target.getPath().startsWith(prefix) || target.equals(root)) {
            throw new SecurityException("The recovery path is outside Documents.");
        }
        return target;
    }

    private static String readable(Exception error) {
        String message = error.getMessage();
        return message == null || message.isBlank() ? "Could not read the recovery file." : message;
    }
}
