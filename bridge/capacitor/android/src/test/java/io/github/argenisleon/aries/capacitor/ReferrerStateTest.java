package io.github.argenisleon.aries.capacitor;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.HashMap;
import java.util.Map;
import org.junit.Test;

public class ReferrerStateTest {
    /** In-memory stand-in for SharedPreferences; survives "restarts" by reusing the map. */
    static final class MapStore implements ReferrerState.Store {
        final Map<String, Object> data = new HashMap<>();
        @Override public boolean getBoolean(String k, boolean d) { return (Boolean) data.getOrDefault(k, d); }
        @Override public int getInt(String k, int d) { return (Integer) data.getOrDefault(k, d); }
        @Override public long getLong(String k, long d) { return (Long) data.getOrDefault(k, d); }
        @Override public String getString(String k, String d) { return (String) data.getOrDefault(k, d); }
        @Override public void putAll(boolean done, int tries, String referrer, long clickTs, long installTs) {
            data.put("done", done); data.put("tries", tries); data.put("referrer", referrer);
            data.put("clickTs", clickTs); data.put("installTs", installTs);
        }
        @Override public void putTries(int tries) { data.put("tries", tries); }
    }

    @Test
    public void asksOnceThenReturnsTheKeptAnswerOnEveryLaunch() {
        MapStore store = new MapStore();
        ReferrerState first = new ReferrerState(store);
        assertNull("the first launch asks Play", first.beforeAsking());
        ReferrerState.Result r = first.answered("utm_source=google&utm_campaign=launch_us", 1763579400L, 1763579460L);
        assertTrue(r.available);

        ReferrerState.Result again = new ReferrerState(store).beforeAsking();
        assertNotNull("later launches do not ask Play again", again);
        assertTrue(again.available);
        assertEquals("utm_source=google&utm_campaign=launch_us", again.referrer);
        assertEquals(1763579400L, again.clickTs);
        assertEquals(1763579460L, again.installTs);
    }

    @Test
    public void anEmptyReferrerIsFinalAndUnavailable() {
        MapStore store = new MapStore();
        ReferrerState s = new ReferrerState(store);
        assertNull(s.beforeAsking());
        assertFalse(s.answered("", 0, 0).available);
        ReferrerState.Result later = new ReferrerState(store).beforeAsking();
        assertNotNull("an empty referrer is not asked again", later);
        assertFalse(later.available);
    }

    @Test
    public void notSupportedIsNeverRetried() {
        MapStore store = new MapStore();
        ReferrerState s = new ReferrerState(store);
        assertNull(s.beforeAsking());
        assertFalse(s.notSupported().available);
        assertNotNull(new ReferrerState(store).beforeAsking());
        assertEquals(1, store.getInt("tries", 0));
    }

    @Test
    public void temporaryFailuresAreRetriedUpToTheLimit() {
        MapStore store = new MapStore();
        for (int launch = 1; launch <= ReferrerState.MAX_TRIES; launch++) {
            ReferrerState s = new ReferrerState(store);
            assertNull("launch " + launch + " asks Play", s.beforeAsking());
            assertFalse(s.failed().available);
        }
        ReferrerState.Result after = new ReferrerState(store).beforeAsking();
        assertNotNull("no more attempts after " + ReferrerState.MAX_TRIES, after);
        assertFalse(after.available);
    }

    @Test
    public void aSuccessAfterAFailureIsKept() {
        MapStore store = new MapStore();
        ReferrerState s = new ReferrerState(store);
        assertNull(s.beforeAsking());
        s.failed();
        ReferrerState s2 = new ReferrerState(store);
        assertNull(s2.beforeAsking());
        assertTrue(s2.answered("utm_source=meta", 0, 0).available);
        assertTrue(new ReferrerState(store).beforeAsking().available);
    }
}
