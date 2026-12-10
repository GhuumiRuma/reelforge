package io.github.monicariverawork.reelforge;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.List;
import java.util.Map;

/** A bounded native request used for anonymous library setup lookups. */
@CapacitorPlugin(name = "ReelForgeHttp")
public final class ReelForgeHttpPlugin extends Plugin {
    @PluginMethod
    public void getLimited(PluginCall call) {
        String rawUrl = call.getString("url");
        Integer maxBytes = call.getInt("maxBytes");
        JSObject requestHeaders = call.getObject("headers");
        execute(() -> {
            HttpURLConnection connection = null;
            try {
                if (rawUrl == null || rawUrl.length() > 4096 || maxBytes == null || maxBytes < 0 || maxBytes > 4096) {
                    throw new IllegalArgumentException("A URL and response limit from 0 to 4096 bytes are required.");
                }
                URL url = new URL(rawUrl);
                if (!"https".equals(url.getProtocol())) throw new IllegalArgumentException("Only HTTPS requests are allowed.");
                connection = (HttpURLConnection) url.openConnection();
                connection.setRequestMethod("GET");
                connection.setConnectTimeout(20_000);
                connection.setReadTimeout(60_000);
                connection.setInstanceFollowRedirects(false);
                if (requestHeaders != null) {
                    for (Iterator<String> keys = requestHeaders.keys(); keys.hasNext();) {
                        String key = keys.next();
                        if (!"cookie".equalsIgnoreCase(key)) connection.setRequestProperty(key, requestHeaders.getString(key));
                    }
                }
                connection.setRequestProperty("Cookie", "");

                int status = connection.getResponseCode();
                InputStream stream = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
                ReadResult read = readBounded(stream, maxBytes);
                JSObject headers = new JSObject();
                for (Map.Entry<String, List<String>> entry : connection.getHeaderFields().entrySet()) {
                    String name = entry.getKey();
                    if (name == null || "set-cookie".equalsIgnoreCase(name)) continue;
                    headers.put(name, String.join(", ", entry.getValue()));
                }
                JSObject response = new JSObject();
                response.put("status", status);
                response.put("headers", headers);
                response.put("url", connection.getURL().toString());
                response.put("data", new String(read.bytes, StandardCharsets.UTF_8));
                response.put("tooLarge", read.tooLarge);
                call.resolve(response);
            } catch (Exception error) {
                call.reject(error.getMessage() == null ? "The library request failed." : error.getMessage(), error);
            } finally {
                if (connection != null) connection.disconnect();
            }
        });
    }

    private static ReadResult readBounded(InputStream stream, int maxBytes) throws Exception {
        if (stream == null) return new ReadResult(new byte[0], false);
        try (InputStream input = stream; ByteArrayOutputStream output = new ByteArrayOutputStream(Math.min(maxBytes, 1024))) {
            byte[] buffer = new byte[Math.min(1024, maxBytes + 1)];
            int total = 0;
            int count;
            while ((count = input.read(buffer, 0, Math.min(buffer.length, maxBytes + 1 - total))) != -1) {
                total += count;
                if (total > maxBytes) return new ReadResult(new byte[0], true);
                output.write(buffer, 0, count);
            }
            return new ReadResult(output.toByteArray(), false);
        }
    }

    private static final class ReadResult {
        final byte[] bytes;
        final boolean tooLarge;

        ReadResult(byte[] bytes, boolean tooLarge) {
            this.bytes = bytes;
            this.tooLarge = tooLarge;
        }
    }
}
