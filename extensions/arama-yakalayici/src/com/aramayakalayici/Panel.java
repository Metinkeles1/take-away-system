package com.aramayakalayici;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/** Panel adresi, bağlantı anahtarı ve HTTP isteği. */
final class Panel {
    private Panel() {}

    static final class Reply {
        final int status;
        final JSONObject body;

        Reply(int status, JSONObject body) {
            this.status = status;
            this.body = body;
        }

        boolean ok() {
            return status == 200 && body.optBoolean("ok");
        }
    }

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("panel", Context.MODE_PRIVATE);
    }

    static boolean isConnected(Context c) {
        return prefs(c).contains("token");
    }

    static boolean isOn(Context c) {
        return prefs(c).getBoolean("on", true);
    }

    static String address(Context c) {
        return prefs(c).getString("address", "");
    }

    /** "site.com/", "https://site.com" → "https://site.com" */
    static String cleanAddress(String raw) {
        String s = raw.trim().replaceFirst("(?i)^https?://", "").replaceFirst("/.*$", "");
        return s.isEmpty() ? "" : "https://" + s;
    }

    static Reply post(String address, String path, String token, JSONObject body) throws IOException {
        HttpURLConnection http = (HttpURLConnection) new URL(address + path).openConnection();
        try {
            http.setConnectTimeout(5000);
            http.setReadTimeout(10000);
            http.setInstanceFollowRedirects(false); // anahtar başka adrese taşınmasın
            http.setRequestMethod("POST");
            http.setDoOutput(true);
            http.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            if (token != null) http.setRequestProperty("Authorization", "Bearer " + token);
            try (OutputStream out = http.getOutputStream()) {
                out.write(body.toString().getBytes(StandardCharsets.UTF_8));
            }
            int status = http.getResponseCode();
            return new Reply(status, read(status < 400 ? http.getInputStream() : http.getErrorStream()));
        } finally {
            http.disconnect();
        }
    }

    private static JSONObject read(InputStream in) throws IOException {
        if (in == null) return new JSONObject();
        try (InputStream stream = in) {
            ByteArrayOutputStream buffer = new ByteArrayOutputStream();
            byte[] chunk = new byte[4096];
            int n;
            while ((n = stream.read(chunk)) > 0) buffer.write(chunk, 0, n);
            return new JSONObject(new String(buffer.toByteArray(), StandardCharsets.UTF_8));
        } catch (org.json.JSONException e) {
            return new JSONObject(); // JSON değil: adres panele ait değil
        }
    }
}
