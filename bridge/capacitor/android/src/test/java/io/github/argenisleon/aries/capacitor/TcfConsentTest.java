package io.github.argenisleon.aries.capacitor;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class TcfConsentTest {
    private static TcfConsent.Result decide(Object applies, Object bits) {
        return TcfConsent.decide(applies, bits, TcfConsent.DEFAULT_ANALYTICS, TcfConsent.DEFAULT_ADS);
    }

    @Test
    public void outsideTcfTheBridgeMakesNoDecision() {
        assertFalse(decide(0, "1111111111").applies);
        assertFalse(decide(null, "1111111111").applies);
        assertFalse("no CMP has run yet", decide(null, null).applies);
    }

    @Test
    public void acceptsIntegerAndStringGdprApplies() {
        assertTrue(decide(1, "1111111111").applies);
        assertTrue(decide("1", "1111111111").applies);
        assertFalse(decide("0", "1111111111").applies);
    }

    @Test
    public void everythingGrantedGivesBoth() {
        TcfConsent.Result r = decide(1, "1111111111");
        assertTrue(r.analytics);
        assertTrue(r.ads);
    }

    @Test
    public void measurementOnlyGivesAnalyticsWithoutAds() {
        // Purposes 1 and 8 granted; 3, 4 and 7 refused.
        TcfConsent.Result r = decide(1, "1000000100");
        assertTrue(r.analytics);
        assertFalse(r.ads);
    }

    @Test
    public void everyPurposeIsRequired() {
        assertFalse("purpose 8 refused", decide(1, "1111111011").analytics);
        assertFalse("purpose 1 refused", decide(1, "0111111111").analytics);
        assertFalse("purpose 7 refused", decide(1, "1111110111").ads);
    }

    @Test
    public void missingOrMalformedSignalsFailClosed() {
        for (Object bits : new Object[] {null, "", "11", "1x11111111", 42}) {
            TcfConsent.Result r = decide(1, bits);
            assertTrue(r.applies);
            assertFalse(String.valueOf(bits), r.analytics);
            assertFalse(String.valueOf(bits), r.ads);
        }
    }

    @Test
    public void appsCanChangeThePurposes() {
        TcfConsent.Result r = TcfConsent.decide(1, "1000000000", new int[] {1}, new int[] {1, 2});
        assertTrue(r.analytics);
        assertFalse(r.ads);
        assertFalse("an empty list never grants", TcfConsent.decide(1, "1111111111", new int[] {}, new int[] {1}).analytics);
    }
}
