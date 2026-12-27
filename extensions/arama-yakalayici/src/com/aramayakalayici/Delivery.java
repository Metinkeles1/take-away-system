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

import org.json.JSONObject;

/**
 * Aramayı sıraya yazar ve gönderimi iki yoldan başlatır: hemen ve Android'in iş
 * kuyruğundan. İş çalışırken Android uygulamayı uyutmaz; internet yoksa gelince başlatır.
 */
final class Delivery {
    private Delivery() {}

    private static final long CARD_MS = 10 * 60_000; // paneldeki kartın ekranda kalma süresi
    private static final String CHANNEL = "arayan";

    static String start(Context context, String phone, boolean test) {
        Context app = context.getApplicationContext();
        String id = Calls.add(app, phone, test);
        resume(app, id.hashCode());
        return id;
    }

    /** Bekleyen arama varsa göndermeyi (yeniden) başlatır. */
    static void resume(Context context, int jobId) {
        Context app = context.getApplicationContext();
        JobInfo.Builder job = new JobInfo.Builder(jobId, new ComponentName(app, SendJob.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setBackoffCriteria(10_000, JobInfo.BACKOFF_POLICY_LINEAR);
        if (Build.VERSION.SDK_INT >= 31) job.setExpedited(true);
        JobScheduler scheduler = app.getSystemService(JobScheduler.class);
        scheduler.schedule(job.build());

        new Thread(() -> {
            if (Sender.flush(app, 0, () -> false, (call, reply) -> show(app, call, reply))) scheduler.cancel(jobId);
        }).start();
    }

    static void show(Context c, JSONObject call, JSONObject reply) {
        if (System.currentTimeMillis() - call.optLong("at") > CARD_MS) return; // geç giden arama: yalnız geçmişe düşer
        String id = call.optString("id");
        String phone = call.optString("phone");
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
                .setTimeoutAfter(CARD_MS)
                .build());
    }
}
