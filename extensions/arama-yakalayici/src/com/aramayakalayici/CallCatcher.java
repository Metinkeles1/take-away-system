package com.aramayakalayici;

import android.net.Uri;
import android.telecom.Call;
import android.telecom.CallScreeningService;

/** Android, telefon çalmadan hemen önce arayanı buraya bildirir. */
public class CallCatcher extends CallScreeningService {
    @Override
    public void onScreenCall(Call.Details details) {
        // Önce cevap: aramaya hiç karışılmaz, telefon gecikmeden çalar.
        respondToCall(details, new CallResponse.Builder().build());

        if (details.getCallDirection() != Call.Details.DIRECTION_INCOMING) return;
        Uri handle = details.getHandle();
        if (handle == null || !"tel".equals(handle.getScheme())) return; // gizli numara
        String phone = handle.getSchemeSpecificPart();
        if (phone == null || phone.isEmpty()) return;
        if (Panel.isConnected(this) && Panel.isOn(this)) Delivery.start(this, phone, false);
    }
}
