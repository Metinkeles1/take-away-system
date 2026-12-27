package com.aramayakalayici;

import android.Manifest;
import android.app.Activity;
import android.app.role.RoleManager;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.os.SystemClock;
import android.provider.Settings;
import android.text.InputType;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Switch;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.List;
import java.util.Locale;

/** Tek ekran: durum, kurulum adımları, deneme. */
public class MainActivity extends Activity {
    private static final int HISTORY = 15;
    private LinearLayout page;
    private String typedAddress;
    private boolean busy;
    private final SharedPreferences.OnSharedPreferenceChangeListener onChange =
            (p, key) -> { if (Calls.KEY.equals(key)) runOnUiThread(this::showHistory); };
    private LinearLayout history;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        typedAddress = getString(R.string.default_address);
        page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setPadding(dp(20), dp(24), dp(20), dp(32));
        ScrollView scroll = new ScrollView(this);
        scroll.addView(page);
        setContentView(scroll);
    }

    @Override
    protected void onResume() {
        super.onResume();
        Panel.prefs(this).registerOnSharedPreferenceChangeListener(onChange);
        render(); // izin ekranından dönünce adımlar güncellensin
        if (!Calls.waiting(this).isEmpty()) Delivery.resume(this, 1);
    }

    @Override
    protected void onPause() {
        Panel.prefs(this).unregisterOnSharedPreferenceChangeListener(onChange);
        super.onPause();
    }

    // ─── İzin durumları ─────────────────────────────────────────────────────

    private boolean canCatch() {
        return getSystemService(RoleManager.class).isRoleHeld(RoleManager.ROLE_CALL_SCREENING);
    }

    private boolean has(String permission) {
        return checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }

    private boolean canNotify() {
        return Build.VERSION.SDK_INT < 33 || has(Manifest.permission.POST_NOTIFICATIONS);
    }

    private boolean canStayAwake() {
        return getSystemService(PowerManager.class).isIgnoringBatteryOptimizations(getPackageName());
    }

    // ─── Ekran ──────────────────────────────────────────────────────────────

    private void render() {
        page.removeAllViews();
        history = null;
        boolean connected = Panel.isConnected(this);
        boolean contacts = has(Manifest.permission.READ_CONTACTS);
        boolean ready = connected && canCatch() && contacts;

        text(page, getString(R.string.app_name), 26, R.color.ink, true);
        boolean good = ready && Panel.isOn(this) && canStayAwake();
        String state = !ready ? "Kurulumu tamamlayın"
                : Panel.isOn(this) && !canStayAwake() ? "Arka plan izni eksik. Bazı aramalar panele gitmeyebilir."
                : Panel.isOn(this) ? "Hazır. Gelen aramalar panele gidiyor." : "Duraklatıldı. Aramalar gönderilmiyor.";
        text(page, state, 16, good ? R.color.brand : R.color.warn, true);

        if (ready) {
            Switch toggle = new Switch(this);
            toggle.setText("Aramaları panele gönder");
            toggle.setTextSize(16);
            toggle.setTextColor(getColor(R.color.ink));
            toggle.setMinHeight(dp(56));
            toggle.setChecked(Panel.isOn(this));
            toggle.setOnCheckedChangeListener((v, on) -> {
                Panel.prefs(this).edit().putBoolean("on", on).apply();
                v.post(this::render);
            });
            card().addView(toggle);
        }

        connectCard(connected);
        step("Aramaları görme", "Telefon çalınca arayan numarayı okur. Aramayı engellemez, konuşmayı dinlemez.",
                canCatch(), "İzin ver", this::askRole);
        step("Rehberdeki müşteriler", "Rehberde kayıtlı müşteri aradığında da çalışması için gerekir. Rehber hiçbir yere gönderilmez.",
                contacts, "İzin ver", () -> ask(Manifest.permission.READ_CONTACTS));
        step("Arka planda çalışma", "Telefon cebinizdeyken de aramaların gitmesi için pil kısıtlaması kaldırılmalı.",
                canStayAwake(), "İzin ver", this::askBattery);
        step("Bildirim (isteğe bağlı)", "Arayan bu telefonda da görünür. Dokununca dolu sipariş formu açılır.",
                canNotify(), "İzin ver", () -> ask(Manifest.permission.POST_NOTIFICATIONS));
        if (connected) {
            testCard();
            history = card();
            showHistory();
        }
        text(page, "Sürüm " + version(), 13, R.color.muted, false);
    }

    /** Her arama ne oldu: yakalandı mı, panele gitti mi. Sorun ararken ilk bakılacak yer. */
    private void showHistory() {
        if (history == null) return;
        history.removeAllViews();
        text(history, "Son aramalar", 17, R.color.ink, true);
        List<JSONObject> calls = Calls.all(this);
        if (calls.isEmpty()) text(history, "Henüz arama yakalanmadı.", 14, R.color.muted, false);
        SimpleDateFormat time = new SimpleDateFormat("d MMM HH:mm", new Locale("tr"));
        for (JSONObject call : calls.subList(0, Math.min(HISTORY, calls.size()))) {
            text(history, time.format(new Date(call.optLong("at"))) + "  " + call.optString("phone")
                    + (call.optBoolean("test") ? " (deneme)" : ""), 14, R.color.ink, false);
            text(history, call.optString("text"), 13,
                    Calls.SENT.equals(call.optString("state")) ? R.color.brand : R.color.warn, false);
        }
        text(history, "Burada hiç görünmeyen aramayı Android uygulamaya bildirmemiştir.", 13, R.color.muted, false);
    }

    private void connectCard(boolean connected) {
        LinearLayout card = card();
        text(card, "Panel bağlantısı", 17, R.color.ink, true);
        if (connected) {
            text(card, Panel.address(this).replace("https://", "") + " adresine bağlı", 14, R.color.brand, false);
            button(card, "Bağlantıyı kes", false, () -> {
                Panel.prefs(this).edit().clear().apply();
                render();
            });
            return;
        }
        text(card, "Panelde Ayarlar, Arama Yakalayıcı bölümünden kod alın.", 14, R.color.muted, false);
        EditText address = field(card, "Panel adresi", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        address.setText(typedAddress);
        EditText code = field(card, "6 haneli kod", InputType.TYPE_CLASS_NUMBER);
        button(card, "Bağlan", true, () -> {
            typedAddress = address.getText().toString();
            connect(Panel.cleanAddress(typedAddress), code.getText().toString().trim());
        });
    }

    private void testCard() {
        LinearLayout card = card();
        text(card, "Deneme", 17, R.color.ink, true);
        text(card, "Bir müşteri numarası yazın, sanki arıyormuş gibi panele gönderilir.", 14, R.color.muted, false);
        EditText phone = field(card, "05xx xxx xx xx", InputType.TYPE_CLASS_PHONE);
        button(card, "Deneme araması gönder", false, () -> {
            String number = phone.getText().toString().trim();
            if (number.replaceAll("\\D", "").length() < 10) {
                toast("Numarayı eksiksiz yazın");
                return;
            }
            work(() -> {
                String id = Delivery.start(this, number, true); // gerçek aramayla aynı yol
                String result = "gönderiliyor";
                for (int i = 0; i < 40; i++) {
                    for (JSONObject call : Calls.all(this)) {
                        if (!id.equals(call.optString("id"))) continue;
                        result = call.optString("text");
                        if (!Calls.WAITING.equals(call.optString("state"))) i = 40;
                    }
                    SystemClock.sleep(250);
                }
                String message = result;
                return () -> toast("Deneme: " + message);
            });
        });
    }

    private void step(String title, String why, boolean done, String action, Runnable onClick) {
        LinearLayout card = card();
        text(card, title, 17, R.color.ink, true);
        text(card, done ? "İzin verildi" : why, 14, done ? R.color.brand : R.color.muted, false);
        if (!done) button(card, action, true, onClick);
    }

    // ─── İşlemler ───────────────────────────────────────────────────────────

    private void askRole() {
        RoleManager roles = getSystemService(RoleManager.class);
        if (!roles.isRoleAvailable(RoleManager.ROLE_CALL_SCREENING)) {
            toast("Bu telefon arama yakalamayı desteklemiyor");
            return;
        }
        startActivityForResult(roles.createRequestRoleIntent(RoleManager.ROLE_CALL_SCREENING), 1);
    }

    @SuppressWarnings("BatteryLife")
    private void askBattery() {
        try {
            startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                    Uri.parse("package:" + getPackageName())));
        } catch (ActivityNotFoundException e) {
            startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
        }
    }

    private String version() {
        try {
            return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
        } catch (PackageManager.NameNotFoundException e) {
            return "?";
        }
    }

    private void ask(String permission) {
        requestPermissions(new String[]{permission}, 2);
    }

    @Override
    public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
        // İki kez reddedilince Android bir daha sormaz; uygulama ayarına gönder.
        if (results.length > 0 && results[0] != PackageManager.PERMISSION_GRANTED
                && !shouldShowRequestPermissionRationale(permissions[0])) {
            toast("İzni bu ekrandan açın");
            startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:" + getPackageName())));
        }
        render();
    }

    private void connect(String address, String code) {
        if (address.isEmpty() || code.length() != 6) {
            toast("Adresi ve 6 haneli kodu yazın");
            return;
        }
        work(() -> {
            String error;
            try {
                Panel.Reply reply = Panel.post(address, "/api/arama/eslestir", null,
                        new JSONObject().put("kod", code).put("cihaz", Build.MANUFACTURER + " " + Build.MODEL));
                String token = reply.body.optString("token");
                if (reply.ok() && !token.isEmpty()) {
                    Panel.prefs(this).edit().putString("address", address).putString("token", token).apply();
                    return () -> toast("Bağlandı");
                }
                String kind = reply.body.optString("error");
                error = "kapali".equals(kind) ? "Önce panelde Arama Yakalayıcı'yı açın"
                        : "kod-gecersiz".equals(kind) ? "Kod yanlış ya da süresi dolmuş. Panelden yeni kod alın"
                        : "Bu adreste panel bulunamadı";
            } catch (IOException | JSONException e) {
                error = "Panele ulaşılamadı. İnterneti ve adresi kontrol edin";
            }
            String message = error;
            return () -> toast(message);
        });
    }

    private interface Work {
        Runnable run();
    }

    /** İnternet işini arka planda yapar, sonucu ekranda gösterir. */
    private void work(Work job) {
        if (busy) return;
        busy = true;
        new Thread(() -> {
            Runnable after = job.run();
            runOnUiThread(() -> {
                busy = false;
                if (isDestroyed()) return;
                after.run();
                render();
            });
        }).start();
    }

    // ─── Görünüm yardımcıları ───────────────────────────────────────────────

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private LinearLayout card() {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setPadding(dp(16), dp(14), dp(16), dp(14));
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(0xFFFFFFFF);
        shape.setCornerRadius(dp(14));
        shape.setStroke(dp(1), getColor(R.color.line));
        card.setBackground(shape);
        add(page, card, 14);
        return card;
    }

    private TextView text(ViewGroup parent, String value, int size, int color, boolean bold) {
        TextView view = new TextView(this);
        view.setText(value);
        view.setTextSize(size);
        view.setTextColor(getColor(color));
        view.setLineSpacing(0, 1.15f);
        if (bold) view.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        add(parent, view, 4);
        return view;
    }

    private EditText field(ViewGroup parent, String hint, int type) {
        EditText view = new EditText(this);
        view.setHint(hint);
        view.setInputType(type);
        view.setSingleLine(true);
        view.setMinHeight(dp(52));
        add(parent, view, 6);
        return view;
    }

    private void button(ViewGroup parent, String label, boolean primary, Runnable onClick) {
        Button view = new Button(this);
        view.setText(label);
        view.setAllCaps(false);
        view.setTextSize(16);
        view.setMinHeight(dp(48));
        view.setStateListAnimator(null);
        GradientDrawable shape = new GradientDrawable();
        shape.setCornerRadius(dp(10));
        if (primary) shape.setColor(getColor(R.color.brand));
        else shape.setStroke(dp(1), getColor(R.color.line));
        view.setBackground(shape);
        view.setTextColor(getColor(primary ? android.R.color.white : R.color.ink));
        view.setOnClickListener(v -> onClick.run());
        add(parent, view, 10);
    }

    private void add(ViewGroup parent, View view, int top) {
        LinearLayout.LayoutParams layout = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        layout.topMargin = dp(top);
        parent.addView(view, layout);
    }

    private void toast(String message) {
        Toast.makeText(this, message, Toast.LENGTH_LONG).show();
    }
}
