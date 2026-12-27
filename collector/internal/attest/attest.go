// Package attest verifies platform attestation tokens sent with event batches.
package attest

import (
	"context"
	"crypto"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"
)

// Verifier checks one token.
type Verifier interface {
	Verify(ctx context.Context, token string) error
}

// ErrInvalid is wrapped by every verification failure.
var ErrInvalid = errors.New("attestation token is invalid")

// FirebaseJWKSURL is where Firebase App Check publishes its signing keys.
const FirebaseJWKSURL = "https://firebaseappcheck.googleapis.com/v1/jwks"

// FirebaseAppCheck verifies Firebase App Check tokens (RS256 JWTs).
// See https://firebase.google.com/docs/app-check/custom-resource-backend
type FirebaseAppCheck struct {
	ProjectNumber string
	// AppIDs are the Firebase app IDs whose tokens are accepted. When empty, a token from
	// any app of the project is accepted.
	AppIDs  []string
	JWKSURL string
	HTTP    *http.Client
	Now     func() time.Time
	// CacheFor bounds how long fetched keys are reused. Firebase recommends at most 6 hours.
	CacheFor time.Duration

	mu          sync.Mutex // never held during a request to JWKSURL
	keys        map[string]*rsa.PublicKey
	fetchedAt   time.Time
	attemptedAt time.Time     // last fetch, successful or not
	fetchErr    error         // result of that fetch
	fetching    chan struct{} // closed when the fetch in progress ends; nil when there is none
}

// refetchAfter is the least time between fetches caused by unknown key ids. The key id is
// read before the signature is checked, so anyone can send unknown ones.
const refetchAfter = time.Minute

// NewFirebaseAppCheck returns a verifier for one Firebase project, limited to appIDs if given.
func NewFirebaseAppCheck(projectNumber string, appIDs ...string) *FirebaseAppCheck {
	return &FirebaseAppCheck{
		ProjectNumber: projectNumber,
		AppIDs:        appIDs,
		JWKSURL:       FirebaseJWKSURL,
		HTTP:          &http.Client{Timeout: 10 * time.Second},
		Now:           time.Now,
		CacheFor:      6 * time.Hour,
	}
}

type jwtHeader struct {
	Alg string `json:"alg"`
	Typ string `json:"typ"`
	Kid string `json:"kid"`
}

type jwtClaims struct {
	Iss string          `json:"iss"`
	Aud json.RawMessage `json:"aud"`
	Sub string          `json:"sub"`
	Exp int64           `json:"exp"`
}

func invalid(format string, args ...any) error {
	return fmt.Errorf("%w: %s", ErrInvalid, fmt.Sprintf(format, args...))
}

// Verify implements Verifier.
func (f *FirebaseAppCheck) Verify(ctx context.Context, token string) error {
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return invalid("not a JWT")
	}
	var header jwtHeader
	if err := decodeSegment(parts[0], &header); err != nil {
		return invalid("bad header")
	}
	if header.Alg != "RS256" || header.Typ != "JWT" || header.Kid == "" {
		return invalid("unexpected header alg=%s typ=%s", header.Alg, header.Typ)
	}
	key, err := f.key(ctx, header.Kid)
	if err != nil {
		return err
	}
	sig, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil {
		return invalid("bad signature encoding")
	}
	digest := sha256.Sum256([]byte(parts[0] + "." + parts[1]))
	if err := rsa.VerifyPKCS1v15(key, crypto.SHA256, digest[:], sig); err != nil {
		return invalid("signature does not verify")
	}
	var claims jwtClaims
	if err := decodeSegment(parts[1], &claims); err != nil {
		return invalid("bad claims")
	}
	if claims.Iss != "https://firebaseappcheck.googleapis.com/"+f.ProjectNumber {
		return invalid("unexpected issuer")
	}
	if !audienceContains(claims.Aud, "projects/"+f.ProjectNumber) {
		return invalid("unexpected audience")
	}
	if len(f.AppIDs) > 0 && !slices.Contains(f.AppIDs, claims.Sub) {
		return invalid("token is for another app")
	}
	if claims.Exp == 0 || f.Now().Unix() >= claims.Exp {
		return invalid("token expired")
	}
	return nil
}

func audienceContains(raw json.RawMessage, want string) bool {
	var list []string
	if json.Unmarshal(raw, &list) == nil {
		for _, a := range list {
			if a == want {
				return true
			}
		}
		return false
	}
	var single string
	return json.Unmarshal(raw, &single) == nil && single == want
}

func decodeSegment(seg string, v any) error {
	data, err := base64.RawURLEncoding.DecodeString(seg)
	if err != nil {
		return err
	}
	return json.Unmarshal(data, v)
}

// key returns the signing key for kid, refreshing the cache when it is stale or the
// key is unknown (keys rotate). Known fresh keys never wait for a fetch.
func (f *FirebaseAppCheck) key(ctx context.Context, kid string) (*rsa.PublicKey, error) {
	for waited := false; ; waited = true {
		f.mu.Lock()
		now := f.Now()
		fresh := f.keys != nil && now.Sub(f.fetchedAt) < f.CacheFor
		k, known := f.keys[kid]
		switch {
		case known && fresh:
			f.mu.Unlock()
			return k, nil
		case f.fetching == nil && (waited || fresh && now.Sub(f.attemptedAt) < refetchAfter):
			err := f.fetchErr
			f.mu.Unlock()
			if err != nil {
				return nil, err
			}
			return nil, invalid("unknown key id")
		}
		if f.fetching == nil {
			f.fetching = make(chan struct{})
			// The result serves every waiting request, so it must not end with this one.
			go f.refresh(context.WithoutCancel(ctx))
		}
		done := f.fetching
		f.mu.Unlock()
		select {
		case <-done:
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
}

func (f *FirebaseAppCheck) refresh(ctx context.Context) {
	keys, err := f.fetch(ctx)
	f.mu.Lock()
	defer f.mu.Unlock()
	f.attemptedAt, f.fetchErr = f.Now(), err
	if err == nil {
		f.keys, f.fetchedAt = keys, f.attemptedAt
	}
	close(f.fetching)
	f.fetching = nil
}

func (f *FirebaseAppCheck) fetch(ctx context.Context) (map[string]*rsa.PublicKey, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, f.JWKSURL, nil)
	if err != nil {
		return nil, err
	}
	res, err := f.HTTP.Do(req)
	if err != nil {
		return nil, fmt.Errorf("fetching App Check keys: %w", err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("fetching App Check keys: status %d", res.StatusCode)
	}
	var jwks struct {
		Keys []struct {
			Kid string `json:"kid"`
			Kty string `json:"kty"`
			N   string `json:"n"`
			E   string `json:"e"`
		} `json:"keys"`
	}
	if err := json.NewDecoder(res.Body).Decode(&jwks); err != nil {
		return nil, fmt.Errorf("decoding App Check keys: %w", err)
	}
	keys := map[string]*rsa.PublicKey{}
	for _, k := range jwks.Keys {
		if k.Kty != "RSA" {
			continue
		}
		n, errN := base64.RawURLEncoding.DecodeString(k.N)
		e, errE := base64.RawURLEncoding.DecodeString(k.E)
		if errN != nil || errE != nil {
			continue
		}
		keys[k.Kid] = &rsa.PublicKey{N: new(big.Int).SetBytes(n), E: int(new(big.Int).SetBytes(e).Int64())}
	}
	return keys, nil
}
