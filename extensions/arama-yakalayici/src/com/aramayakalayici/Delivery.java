package com.aramayakalayici;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.PersistableBundle;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.util.HashSet;
import java.util.Set;
import java.util.UUID;

/**
 * Bir aramayı panele ulaştırır. İki yol birlikte başlar: anında gönderim ve
 * Android'in iş kuyruğu. Uygulama arka planda kapatılırsa ya da internet yoksa
 * kuyruk tamamlar. İkisi de aynı kimliği taşır; panel tek kayıt açar.
 */
final class Delivery {
    private Delivery() {}

    private static final long MAX_AGE_MS = 10 * 60_000;
    private static final String CHANNEL = "arayan";
    private static final Set<String> finished = new HashSet<>();

    static void start(Context context, String phone) {
        Context app = context.getApplicationContext();
        PersistableBundle call = new PersistableBundle();
        call.putString("id", UUID.randomUUID().toString());
        call.putString("phone", phone);
        call.putLong("at", System.currentTimeMillis());

        JobInfo.Builder job = new JobInfo.Builder(jobId(call), new ComponentName(app, SendJob.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setBackoffCriteria(10_000, JobInfo.BACKOFF_POLICY_LINEAR)
                .setExtras(call);
        if (Build.VERSION.SDK_INT >= 31) job.setExpedited(true);
        JobScheduler scheduler = app.getSystemService(JobScheduler.class);
        scheduler.schedule(job.build());

        new Thread(() -> {
            if (send(app, call, false)) scheduler.cancel(jobId(call));
        }).start();
    }

    private static int jobId(PersistableBundle call) {
        return call.getString("id", "").hashCode();
    }

    /** true: iş bitti (gönderildi ya da denemenin anlamı kalmadı). false: tekrar denenmeli. */
    static synchronized boolean send(Context c, PersistableBundle call, boolean test) {
        String id = call.getString("id", "");
        String phone = call.getString("phone", "");
        long age = System.currentTimeMillis() - call.getLong("at");
        if (finished.contains(id)) return true;
        String token = Panel.prefs(c).getString("token", null);
        if (token == null) return true;
        if (age > MAX_AGE_MS) {
            finished.add(id);
            note(c, phone, "gönderilemedi, internet yoktu", false);
            return true;
        }
        try {
            JSONObject body = new JSONObject()
                    .put("id", id).put("phone", phone).put("agoMs", Math.max(0, age)).put("test", test);
            Panel.Reply reply = Panel.post(Panel.address(c), "/api/arama/gelen", token, body);
            if (reply.ok()) {
                finished.add(id);
                note(c, phone, "panele gönderildi", true);
                show(c, id, phone, reply.body);
                return true;
            }
            if (reply.status >= 500 || reply.status == 429) {
                note(c, phone, "panel cevap vermedi, tekrar denenecek", false);
                return false;
            }
            finished.add(id);
            note(c, phone, reason(reply), false);
            return true;
        } catch (IOException e) {
            note(c, phone, "internet yok, tekrar denenecek", false);
            return false;
        } catch (JSONException e) {
            return true;
        }
    }

    private static String reason(Panel.Reply reply) {
        if (reply.status == 401) return "gönderilmedi: telefonun bağlantısı panelden kesilmiş";
        if ("kapali".equals(reply.body.optString("error"))) return "gönderilmedi: özellik panelde kapalı";
        return "gönderilmedi (hata " + reply.status + ")";
    }

    private static void note(Context c, String phone, String text, boolean ok) {
        Panel.prefs(c).edit()
                .putLong("lastAt", System.currentTimeMillis())
                .putString("lastText", phone + " " + text)
                .putBoolean("lastOk", ok)
                .apply();
    }

    private static void show(Context c, String id, String phone, JSONObject reply) {
        String path = reply.optString("yol");
        if (!path.startsWith("/")) return;
        NotificationManager manager = c.getSystemService(NotificationManager.class);
        manager.createNotificationChannel(
                new NotificationChannel(CHANNEL, "Arayan müşteri", NotificationManager.IMPORTANCE_HIGH));
        PendingIntent open = PendingIntent.getActivity(c, id.hashCode(),
                new Intent(Intent.ACTION_VIEW, Uri.parse(Panel.address(c) + path))
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        String detail = reply.optString("detay");
        // Aynı numara tekrar ararsa eski bildirimin yerine geçer. İzin yoksa Android göstermez.
        manager.notify(phone.hashCode(), new Notification.Builder(c, CHANNEL)
                .setSmallIcon(R.drawable.ic_call)
                .setColor(c.getColor(R.color.brand))
                .setContentTitle(reply.optString("baslik", phone))
                .setContentText(detail)
                .setStyle(new Notification.BigTextStyle().bigText(detail + "\nSipariş almak için dokunun"))
                .setContentIntent(open)
                .setAutoCancel(true)
                .setTimeoutAfter(MAX_AGE_MS)
                .build());
    }
}
