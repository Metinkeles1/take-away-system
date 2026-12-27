package com.aramayakalayici;

import android.app.job.JobParameters;
import android.app.job.JobService;

import java.util.Collections;
import java.util.HashSet;
import java.util.Set;

/** Sıradaki aramaları gönderir; bu iş sürerken Android uygulamayı uyutmaz. */
public class SendJob extends JobService {
    // Android hızlı işe en az 1 dk tanır; dolmadan bitirip yeniden sıraya gireriz.
    private static final long WORK_MS = 45_000;
    private final Set<Integer> running = Collections.synchronizedSet(new HashSet<>());

    @Override
    public boolean onStartJob(JobParameters params) {
        int id = params.getJobId();
        running.add(id);
        new Thread(() -> {
            boolean done = Sender.flush(getApplicationContext(), WORK_MS, () -> !running.contains(id),
                    (call, reply) -> Delivery.show(getApplicationContext(), call, reply));
            if (running.remove(id)) jobFinished(params, !done);
        }).start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        running.remove(params.getJobId());
        return true; // yarım kaldı, Android yeniden başlatsın
    }
}
