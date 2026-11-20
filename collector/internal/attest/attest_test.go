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
