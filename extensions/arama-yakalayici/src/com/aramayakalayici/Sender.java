package com.aramayakalayici;

import android.content.Context;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.util.function.BooleanSupplier;

/** Bekleyen aramaları panele gönderir. Panel aynı kimlikle gelen aramayı bir kez kaydeder. */
final class Sender {
    private Sender() {}

    interface OnSent {
        void sent(JSONObject call, JSONObject reply);
    }

    static final long MAX_AGE_MS = 60 * 60_000;
    static final long RETRY_MS = 3_000;
    private static final Object ONE_AT_A_TIME = new Object();

    private enum Result { DONE, RETRY, OFFLINE }

    /**
     * Sıra boşalana ya da süre dolana dek 3 saniyede bir dener.
     * true: bekleyen arama kalmadı.
     */
    static boolean flush(Context c, long maxMs, BooleanSupplier stopped, OnSent onSent) {
        long end = System.nanoTime() + maxMs * 1_000_000;
        synchronized (ONE_AT_A_TIME) {
            while (true) {
                boolean left = false;
                for (JSONObject call : Calls.waiting(c)) {
                    Result result = send(c, call, onSent);
                    if (result != Result.DONE) left = true;
                    if (result == Result.OFFLINE) break;
                }
                if (!left && Calls.waiting(c).isEmpty()) return true;
                if (stopped.getAsBoolean() || System.nanoTime() >= end) return false;
                if (left) {
                    try {
                        Thread.sleep(RETRY_MS);
                    } catch (InterruptedException e) {
                        return false;
                    }
                }
            }
        }
    }

    private static Result send(Context c, JSONObject call, OnSent onSent) {
        String id = call.optString("id");
        long age = Math.max(0, System.currentTimeMillis() - call.optLong("at"));
        String token = Panel.prefs(c).getString("token", null);
        if (token == null) return drop(c, id, "gönderilmedi: panel bağlı değil");
        if (age > MAX_AGE_MS) return drop(c, id, "gönderilemedi: 1 saat panele ulaşılamadı");
        try {
            Panel.Reply reply = Panel.post(Panel.address(c), "/api/arama/gelen", token, new JSONObject()
                    .put("id", id).put("phone", call.optString("phone"))
                    .put("agoMs", age).put("test", call.optBoolean("test")));
            if (reply.ok()) {
                long took = (System.currentTimeMillis() - call.optLong("at")) / 1000;
                Calls.update(c, id, Calls.SENT,
                        took < 10 ? "panele gitti" : took < 90 ? "panele gitti, " + took + " sn sonra"
                                : "panele gitti, " + took / 60 + " dk sonra");
                onSent.sent(call, reply.body);
                return Result.DONE;
            }
            // Yalnız panelin kesin "hayır"ında vazgeçilir; tanınmayan her yanıt yeniden denenir.
            String error = reply.body.optString("error");
            if ("yetkisiz".equals(error)) return drop(c, id, "gönderilmedi: telefonun bağlantısı panelden kesilmiş");
            if ("kapali".equals(error)) return drop(c, id, "gönderilmedi: özellik panelde kapalı");
            if ("gecersiz".equals(error)) return drop(c, id, "gönderilmedi: numara tanınmadı");
            Calls.update(c, id, Calls.WAITING, "panel cevap vermedi, yeniden denenecek");
            return Result.RETRY;
        } catch (IOException e) {
            Calls.update(c, id, Calls.WAITING, "internet yok, yeniden denenecek");
            return Result.OFFLINE;
        } catch (JSONException e) {
            return drop(c, id, "gönderilmedi");
        }
    }

    private static Result drop(Context c, String id, String why) {
        Calls.update(c, id, Calls.FAILED, why);
        return Result.DONE;
    }
}
