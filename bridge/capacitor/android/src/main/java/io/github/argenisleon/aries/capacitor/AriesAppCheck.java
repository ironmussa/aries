package io.github.argenisleon.aries.capacitor;

import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import com.google.firebase.appcheck.FirebaseAppCheck;

/**
 * Firebase App Check adapter: the token the collector verifies (apps registered with
 * {@code attestation: firebase_app_check}). Your app installs its App Check provider (for
 * example Play Integrity) as usual; the bridge only reads tokens. Without Firebase App Check
 * in the app, this class is never loaded and attestation is simply absent.
 */
final class AriesAppCheck {
    private AriesAppCheck() {}

    static void token(PluginCall call) {
        FirebaseAppCheck.getInstance().getAppCheckToken(false)
            .addOnSuccessListener(result -> call.resolve(new JSObject().put("token", result.getToken())))
            .addOnFailureListener(e -> call.resolve(new JSObject().put("token", JSObject.NULL)));
    }
}
