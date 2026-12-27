package com.aramayakalayici;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/**
 * Yakalanan aramaların telefondaki kaydı: hem gönderim sırası hem ekrandaki geçmiş.
 * Diske yazılır; uygulama kapatılsa da gönderilmemiş arama kaybolmaz.
 */
final class Calls {
    private Calls() {}

    static final String KEY = "calls";
    static final String WAITING = "bekliyor", SENT = "gitti", FAILED = "gitmedi";
    private static final int KEEP = 30;

    static synchronized String add(Context c, String phone, boolean test) {
        String id = UUID.randomUUID().toString();
        try {
            JSONArray next = new JSONArray().put(new JSONObject()
                    .put("id", id).put("phone", phone).put("at", System.currentTimeMillis())
                    .put("test", test).put("state", WAITING).put("text", "gönderiliyor"));
            JSONArray old = read(c); // en yeni başta
            for (int i = 0; i < old.length(); i++) {
                JSONObject call = old.getJSONObject(i);
                if (i < KEEP - 1 || WAITING.equals(call.optString("state"))) next.put(call);
            }
            write(c, next);
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
        return id;
    }

    /** Gönderilmeyi bekleyenler, en yeni başta: o an çalan telefon eskilerin arkasında kalmasın. */
    static synchronized List<JSONObject> waiting(Context c) {
        List<JSONObject> list = new ArrayList<>();
        for (JSONObject call : all(c)) if (WAITING.equals(call.optString("state"))) list.add(call);
        return list;
    }

    static synchronized List<JSONObject> all(Context c) {
        JSONArray array = read(c);
        List<JSONObject> list = new ArrayList<>();
        for (int i = 0; i < array.length(); i++) list.add(array.optJSONObject(i));
        return list;
    }

    static synchronized void update(Context c, String id, String state, String text) {
        JSONArray array = read(c);
        try {
            for (int i = 0; i < array.length(); i++) {
                JSONObject call = array.getJSONObject(i);
                if (!id.equals(call.optString("id"))) continue;
                if (state.equals(call.optString("state")) && text.equals(call.optString("text"))) return;
                call.put("state", state).put("text", text);
                write(c, array);
                return;
            }
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    private static JSONArray read(Context c) {
        try {
            return new JSONArray(Panel.prefs(c).getString(KEY, "[]"));
        } catch (JSONException e) {
            return new JSONArray();
        }
    }

    private static void write(Context c, JSONArray calls) {
        // commit: süreç hemen ardından öldürülebilir, yazma bitmiş olmalı.
        Panel.prefs(c).edit().putString(KEY, calls.toString()).commit();
    }
}
