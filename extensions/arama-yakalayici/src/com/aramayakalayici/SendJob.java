package com.aramayakalayici;

import android.app.job.JobParameters;
import android.app.job.JobService;

/** Anında gönderim tamamlanamadıysa aramayı Android'in iş kuyruğundan gönderir. */
public class SendJob extends JobService {
    @Override
    public boolean onStartJob(JobParameters params) {
        new Thread(() -> {
            boolean done = Delivery.send(getApplicationContext(), params.getExtras(), false);
            jobFinished(params, !done);
        }).start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        return true;
    }
}
