package io.github.argenisleon.aries.capacitor;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import com.android.installreferrer.api.InstallReferrerClient;
import com.android.installreferrer.api.InstallReferrerStateListener;
import com.android.installreferrer.api.ReferrerDetails;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Aries Capacitor bridge: gives the Aries TypeScript SDK what a WebView cannot provide.
 *
 * <ul>
 *   <li>{@code get}, {@code set}, {@code remove}: the SDK's state (install id, sequence number,
 *       session) in SharedPreferences, which survive WebView storage being cleared.</li>
 *   <li>{@code getLifecycleState} and the {@code lifecycle} event: Android's onResume and
 *       onPause, which fire even when the page's visibility events do not.</li>
 *   <li>{@code getInstallReferrer}: the Google Play Install Referrer, read once and kept.</li>
 *   <li>{@code getAttestation}: a Firebase App Check token, when the app uses App Check.</li>
 *   <li>{@code getTcfConsent} and the {@code tcfChange} event: consent from IAB TCF v2 signals.</li>
 *   <li>Events {@code adRevenue} and {@code purchase}, from {@link AriesMax} and {@link AriesBilling}.</li>
 * </ul>
 */
@CapacitorPlugin(name = "Aries")
public class AriesPlugin extends Plugin {
    static final String STATE_PREFS = "aries_sdk_state";
    static final String REFERRER_PREFS = "aries_install_referrer";
    static final long REFERRER_TIMEOUT_MS = 10_000;

    private static volatile AriesPlugin current;
    private volatile boolean foreground = true;

    // Kept as a field: SharedPreferences holds change listeners weakly.
    private final SharedPreferences.OnSharedPreferenceChangeListener tcfListener = (prefs, key) -> {
        if (key == null || key.startsWith("IABTCF_")) notifyListeners("tcfChange", new JSObject());
    };

    @Override
    public void load() {
        current = this;
        tcfPrefs().registerOnSharedPreferenceChangeListener(tcfListener);
    }

    @Override
    protected void handleOnDestroy() {
        tcfPrefs().unregisterOnSharedPreferenceChangeListener(tcfListener);
        if (current == this) current = null;
    }

    // --- Consent (IAB TCF v2) ----------------------------------------------------------------

    /** Where TCF CMPs write their signals: the app's default SharedPreferences. */
    private SharedPreferences tcfPrefs() {
        return getContext().getSharedPreferences(getContext().getPackageName() + "_preferences", Context.MODE_PRIVATE);
    }

    @PluginMethod
    public void getTcfConsent(PluginCall call) {
        int[] analytics = purposes(call.getArray("analyticsPurposes"), TcfConsent.DEFAULT_ANALYTICS);
        int[] ads = purposes(call.getArray("adsPurposes"), TcfConsent.DEFAULT_ADS);
        java.util.Map<String, ?> all = tcfPrefs().getAll();
        TcfConsent.Result r = TcfConsent.decide(all.get(TcfConsent.GDPR_APPLIES), all.get(TcfConsent.PUBLISHER_CONSENT), analytics, ads);
        call.resolve(new JSObject().put("applies", r.applies).put("analytics", r.analytics).put("ads", r.ads));
    }

    private static int[] purposes(JSArray array, int[] fallback) {
        if (array == null) return fallback;
        try {
            int[] out = new int[array.length()];
            for (int i = 0; i < out.length; i++) out[i] = array.getInt(i);
            return out;
        } catch (Exception e) {
            return new int[0]; // malformed lists never grant consent
        }
    }

    /**
     * Sends an adapter event to JavaScript. Retained until a listener reads it, so events from
     * before the SDK started are not lost. Dropped when no bridge is loaded.
     */
    static void emit(String event, JSObject data) {
        AriesPlugin plugin = current;
        if (plugin != null) plugin.notifyListeners(event, data, true);
    }

    // --- Attestation -------------------------------------------------------------------------

    @PluginMethod
    public void getAttestation(PluginCall call) {
        try {
            AriesAppCheck.token(call);
        } catch (NoClassDefFoundError | IllegalStateException e) {
            // No Firebase App Check in this app, or Firebase not initialized.
            call.resolve(new JSObject().put("token", JSObject.NULL));
        }
    }

    // --- Durable SDK state -------------------------------------------------------------------

    private SharedPreferences state() {
        return getContext().getSharedPreferences(STATE_PREFS, Context.MODE_PRIVATE);
    }

    @PluginMethod
    public void get(PluginCall call) {
        String key = call.getString("key");
        if (key == null) { call.reject("key is required"); return; }
        JSObject result = new JSObject();
        String value = state().getString(key, null);
        result.put("value", value == null ? JSObject.NULL : value);
        call.resolve(result);
    }

    @PluginMethod
    public void set(PluginCall call) {
        String key = call.getString("key");
        String value = call.getString("value");
        if (key == null || value == null) { call.reject("key and value are required"); return; }
        // commit, not apply: the sequence number must be on disk before the next event is
        // created, even if the process is killed right after. Plugin calls run off the UI thread.
        state().edit().putString(key, value).commit();
        call.resolve();
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String key = call.getString("key");
        if (key == null) { call.reject("key is required"); return; }
        state().edit().remove(key).commit();
        call.resolve();
    }

    // --- Lifecycle ---------------------------------------------------------------------------

    @PluginMethod
    public void getLifecycleState(PluginCall call) {
        call.resolve(new JSObject().put("state", foreground ? "foreground" : "background"));
    }

    @Override
    protected void handleOnResume() {
        foreground = true;
        notifyListeners("lifecycle", new JSObject().put("state", "foreground"));
    }

    @Override
    protected void handleOnPause() {
        foreground = false;
        notifyListeners("lifecycle", new JSObject().put("state", "background"));
    }

    // --- Install referrer --------------------------------------------------------------------

    @PluginMethod
    public void getInstallReferrer(PluginCall call) {
        ReferrerState referrerState = new ReferrerState(new PrefsStore(
            getContext().getSharedPreferences(REFERRER_PREFS, Context.MODE_PRIVATE)));
        ReferrerState.Result kept = referrerState.beforeAsking();
        if (kept != null) { call.resolve(toJs(kept, kept.available ? "cached" : "cached_unavailable")); return; }

        InstallReferrerClient client = InstallReferrerClient.newBuilder(getContext()).build();
        AtomicBoolean settled = new AtomicBoolean(false);
        Handler main = new Handler(Looper.getMainLooper());
        Runnable timeout = () -> settle(call, client, settled, referrerState.failed(), "timeout");
        main.postDelayed(timeout, REFERRER_TIMEOUT_MS);
        try {
            client.startConnection(new InstallReferrerStateListener() {
                @Override
                public void onInstallReferrerSetupFinished(int code) {
                    main.removeCallbacks(timeout);
                    if (code == InstallReferrerClient.InstallReferrerResponse.OK) {
                        try {
                            ReferrerDetails d = client.getInstallReferrer();
                            settle(call, client, settled, referrerState.answered(
                                d.getInstallReferrer(), d.getReferrerClickTimestampSeconds(), d.getInstallBeginTimestampSeconds()), "ok");
                        } catch (Exception e) {
                            settle(call, client, settled, referrerState.failed(), "read_error");
                        }
                    } else if (code == InstallReferrerClient.InstallReferrerResponse.FEATURE_NOT_SUPPORTED) {
                        settle(call, client, settled, referrerState.notSupported(), "unsupported");
                    } else {
                        settle(call, client, settled, referrerState.failed(), "service_error");
                    }
                }

                @Override
                public void onInstallReferrerServiceDisconnected() {
                    settle(call, client, settled, referrerState.failed(), "disconnected");
                }
            });
        } catch (Exception e) {
            main.removeCallbacks(timeout);
            settle(call, client, settled, referrerState.failed(), "connection_error");
        }
    }

    /** Resolves the call exactly once and closes the connection. */
    private static void settle(PluginCall call, InstallReferrerClient client, AtomicBoolean settled, ReferrerState.Result result, String reason) {
        if (!settled.compareAndSet(false, true)) return;
        call.resolve(toJs(result, reason));
        try {
            client.endConnection();
        } catch (Exception ignored) {
            // Already closed.
        }
    }

    /** Why the answer is what it is: see {@code InstallReferrer.reason} in definitions.ts. */
    private static JSObject toJs(ReferrerState.Result r, String reason) {
        JSObject o = new JSObject().put("available", r.available);
        o.put("reason", reason);
        if (android.util.Log.isLoggable("AriesReferrer", android.util.Log.DEBUG)) {
            android.util.Log.d("AriesReferrer", "result=" + reason + " available=" + r.available);
        }
        if (r.available) o.put("referrer", r.referrer).put("clickTs", r.clickTs).put("installTs", r.installTs);
        return o;
    }

    /** ReferrerState.Store over SharedPreferences. */
    static final class PrefsStore implements ReferrerState.Store {
        private final SharedPreferences prefs;

        PrefsStore(SharedPreferences prefs) {
            this.prefs = prefs;
        }

        @Override public boolean getBoolean(String key, boolean def) { return prefs.getBoolean(key, def); }
        @Override public int getInt(String key, int def) { return prefs.getInt(key, def); }
        @Override public long getLong(String key, long def) { return prefs.getLong(key, def); }
        @Override public String getString(String key, String def) { return prefs.getString(key, def); }

        @Override
        public void putAll(boolean done, int tries, String referrer, long clickTs, long installTs) {
            prefs.edit().putBoolean("done", done).putInt("tries", tries).putString("referrer", referrer)
                .putLong("clickTs", clickTs).putLong("installTs", installTs).commit();
        }

        @Override
        public void putTries(int tries) {
            prefs.edit().putInt("tries", tries).commit();
        }
    }
}
