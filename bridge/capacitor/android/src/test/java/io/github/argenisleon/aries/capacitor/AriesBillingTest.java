package io.github.argenisleon.aries.capacitor;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class AriesBillingTest {
    @Test
    public void transactionRefIsAStableOpaqueDigest() {
        String ref = AriesBilling.transactionRef("purchase-token-123");
        assertTrue(ref, ref.matches("play:[0-9a-f]{64}"));
        assertEquals(ref, AriesBilling.transactionRef("purchase-token-123"));
        assertNotEquals(ref, AriesBilling.transactionRef("purchase-token-124"));
        // Known SHA-256 of "abc", so the encoding is the standard lowercase hex.
        assertEquals("play:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", AriesBilling.transactionRef("abc"));
    }
}
