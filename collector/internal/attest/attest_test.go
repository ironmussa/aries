package attest

import (
	"context"
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"math/big"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"
)

type signer struct {
	key *rsa.PrivateKey
	kid string
}

func (s signer) token(t *testing.T, header map[string]any, claims map[string]any) string {
	t.Helper()
	enc := func(v any) string {
		b, _ := json.Marshal(v)
		return base64.RawURLEncoding.EncodeToString(b)
	}
	unsigned := enc(header) + "." + enc(claims)
	digest := sha256.Sum256([]byte(unsigned))
	sig, err := rsa.SignPKCS1v15(rand.Reader, s.key, crypto.SHA256, digest[:])
	if err != nil {
		t.Fatal(err)
	}
	return unsigned + "." + base64.RawURLEncoding.EncodeToString(sig)
}

func setup(t *testing.T) (*FirebaseAppCheck, signer, time.Time, *int) {
	t.Helper()
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	s := signer{key: key, kid: "k1"}
	fetches := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		fetches++
		_ = json.NewEncoder(w).Encode(map[string]any{"keys": []map[string]string{{
			"kid": "k1", "kty": "RSA", "alg": "RS256", "use": "sig",
			"n": base64.RawURLEncoding.EncodeToString(key.N.Bytes()),
			"e": base64.RawURLEncoding.EncodeToString(big.NewInt(int64(key.E)).Bytes()),
		}}})
	}))
	t.Cleanup(srv.Close)
	now := time.Date(2026, 11, 20, 12, 0, 0, 0, time.UTC)
	v := NewFirebaseAppCheck("123456")
	v.JWKSURL = srv.URL
	v.Now = func() time.Time { return now }
	return v, s, now, &fetches
}

func validClaims(now time.Time) map[string]any {
	return map[string]any{
		"iss": "https://firebaseappcheck.googleapis.com/123456",
		"aud": []string{"projects/123456", "projects/my-project"},
		"sub": "1:123456:android:abc",
		"exp": now.Add(time.Hour).Unix(),
	}
}

var header = map[string]any{"alg": "RS256", "typ": "JWT", "kid": "k1"}

func TestValidTokenVerifies(t *testing.T) {
	v, s, now, fetches := setup(t)
	tok := s.token(t, header, validClaims(now))
	for i := 0; i < 3; i++ {
		if err := v.Verify(context.Background(), tok); err != nil {
			t.Fatal(err)
		}
	}
	if *fetches != 1 {
		t.Fatalf("fetched keys %d times, want 1 (cached)", *fetches)
	}
}

func TestInvalidTokensAreRejected(t *testing.T) {
	v, s, now, _ := setup(t)
	other, _ := rsa.GenerateKey(rand.Reader, 2048)
	mutate := func(f func(map[string]any)) map[string]any {
		c := validClaims(now)
		f(c)
		return c
	}
	cases := map[string]string{
		"not a jwt":      "abc",
		"wrong issuer":   s.token(t, header, mutate(func(c map[string]any) { c["iss"] = "https://firebaseappcheck.googleapis.com/999" })),
		"wrong audience": s.token(t, header, mutate(func(c map[string]any) { c["aud"] = []string{"projects/999"} })),
		"expired":        s.token(t, header, mutate(func(c map[string]any) { c["exp"] = now.Add(-time.Second).Unix() })),
		"wrong alg":      s.token(t, map[string]any{"alg": "HS256", "typ": "JWT", "kid": "k1"}, validClaims(now)),
		"unknown kid":    s.token(t, map[string]any{"alg": "RS256", "typ": "JWT", "kid": "nope"}, validClaims(now)),
		"bad signature":  signer{key: other, kid: "k1"}.token(t, header, validClaims(now)),
	}
	for name, tok := range cases {
		if err := v.Verify(context.Background(), tok); !errors.Is(err, ErrInvalid) {
			t.Errorf("%s: got %v, want ErrInvalid", name, err)
		}
	}
}

func TestTokenOfAnotherAppIsRejected(t *testing.T) {
	v, s, now, _ := setup(t)
	v.AppIDs = []string{"1:123456:ios:def", "1:123456:android:abc"}
	for sub, ok := range map[any]bool{"1:123456:android:abc": true, "1:123456:web:other": false, "": false, nil: false} {
		claims := validClaims(now)
		claims["sub"] = sub
		if err := v.Verify(context.Background(), s.token(t, header, claims)); (err == nil) != ok || (err != nil && !errors.Is(err, ErrInvalid)) {
			t.Errorf("sub %v: got %v", sub, err)
		}
	}
}

// Anyone can send unknown key ids: they must not delay valid tokens or cause many fetches.
func TestUnknownKeyIDsDoNotBlockValidTokens(t *testing.T) {
	v, s, now, _ := setup(t)
	valid := s.token(t, header, validClaims(now))
	unknown := s.token(t, map[string]any{"alg": "RS256", "typ": "JWT", "kid": "nope"}, validClaims(now))
	if err := v.Verify(context.Background(), valid); err != nil {
		t.Fatal(err)
	}
	now = now.Add(2 * refetchAfter)
	v.Now = func() time.Time { return now }

	var fetches atomic.Int32
	started, release := make(chan struct{}, 100), make(chan struct{})
	slow := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		fetches.Add(1)
		started <- struct{}{}
		<-release
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"keys":[]}`))
	}))
	defer slow.Close()
	v.JWKSURL = slow.URL

	results := make(chan error, 20)
	for range 20 {
		go func() { results <- v.Verify(context.Background(), unknown) }()
	}
	<-started
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := v.Verify(ctx, valid); err != nil {
		t.Errorf("valid token during a fetch: %v", err)
	}
	// A request that gives up stops waiting.
	gone, giveUp := context.WithCancel(context.Background())
	giveUp()
	if err := v.Verify(gone, unknown); !errors.Is(err, context.Canceled) {
		t.Errorf("cancelled request: %v", err)
	}
	close(release)
	for range 20 {
		if err := <-results; !errors.Is(err, ErrInvalid) {
			t.Errorf("unknown key id: %v", err)
		}
	}
	if err := v.Verify(context.Background(), unknown); !errors.Is(err, ErrInvalid) {
		t.Errorf("unknown key id after the fetch: %v", err)
	}
	if n := fetches.Load(); n != 1 {
		t.Errorf("fetched keys %d times, want 1", n)
	}
}

func TestKeyRotationAndUnavailableKeyServer(t *testing.T) {
	v, s, now, _ := setup(t)
	good := v.JWKSURL
	down := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(500) }))
	defer down.Close()
	tok := s.token(t, header, validClaims(now))
	v.JWKSURL = down.URL
	// Not ErrInvalid: the producer must retry.
	if err := v.Verify(context.Background(), tok); err == nil || errors.Is(err, ErrInvalid) {
		t.Fatalf("key server down: %v", err)
	}
	v.JWKSURL = good
	if err := v.Verify(context.Background(), tok); err != nil {
		t.Fatalf("key server back: %v", err)
	}
	// A key that appears later is found once refetchAfter has passed.
	v.keys = map[string]*rsa.PublicKey{"old": &s.key.PublicKey}
	if err := v.Verify(context.Background(), tok); !errors.Is(err, ErrInvalid) {
		t.Fatalf("within refetchAfter: %v", err)
	}
	now = now.Add(refetchAfter)
	v.Now = func() time.Time { return now }
	if err := v.Verify(context.Background(), tok); err != nil {
		t.Fatalf("after rotation: %v", err)
	}
}
