package io.github.argenisleon.aries.capacitor;

/**
 * When to ask Google Play for the install referrer, and what to keep. Pure Java over a small
 * key-value interface, so it is tested on the JVM.
 *
 * <ul>
 *   <li>A final answer (a referrer, an empty referrer, or "not supported": no Play Store) is
 *       kept and returned on every later call without asking Play again.</li>
 *   <li>A temporary failure (service unavailable, disconnected, timeout) is retried on later
 *       launches, at most {@link #MAX_TRIES} times in all, then reported as unavailable.</li>
 * </ul>
 */
final class ReferrerState {
    static final int MAX_TRIES = 3;

    /** The few SharedPreferences operations this class needs. */
    interface Store {
        boolean getBoolean(String key, boolean def);
        int getInt(String key, int def);
        long getLong(String key, long def);
        String getString(String key, String def);
        void putAll(boolean done, int tries, String referrer, long clickTs, long installTs);
        void putTries(int tries);
    }

    /** A referrer as returned to JavaScript. Timestamps are in seconds, 0 when unknown. */
    static final class Result {
        final boolean available;
        final String referrer;
        final long clickTs;
        final long installTs;

        Result(boolean available, String referrer, long clickTs, long installTs) {
            this.available = available;
            this.referrer = referrer;
            this.clickTs = clickTs;
            this.installTs = installTs;
        }

        static Result unavailable() {
            return new Result(false, "", 0, 0);
        }
    }

    private final Store store;

    ReferrerState(Store store) {
        this.store = store;
    }

    /** The kept answer, or null when Play should be asked now (the attempt is then counted). */
    Result beforeAsking() {
        if (store.getBoolean("done", false)) return kept();
        int tries = store.getInt("tries", 0);
        if (tries >= MAX_TRIES) return Result.unavailable();
        store.putTries(tries + 1);
        return null;
    }

    /** Play answered with a referrer, possibly empty: this answer is final. */
    Result answered(String referrer, long clickTs, long installTs) {
        store.putAll(true, store.getInt("tries", 0), referrer == null ? "" : referrer, clickTs, installTs);
        return kept();
    }

    /** Play is not available on this device: final, never retried. */
    Result notSupported() {
        store.putAll(true, store.getInt("tries", 0), "", 0, 0);
        return Result.unavailable();
    }

    /** A temporary failure: retried on a later launch while tries remain. */
    Result failed() {
        return Result.unavailable();
    }

    private Result kept() {
        String referrer = store.getString("referrer", "");
        if (referrer == null || referrer.trim().isEmpty()) return Result.unavailable();
        return new Result(true, referrer, store.getLong("clickTs", 0), store.getLong("installTs", 0));
    }
}
