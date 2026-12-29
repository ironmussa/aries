package ingest

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/argenisleon/aries/collector/internal/apps"
	"github.com/argenisleon/aries/collector/internal/attest"
	"github.com/argenisleon/aries/collector/internal/geo"
	"github.com/argenisleon/aries/collector/internal/metaref"
	"github.com/argenisleon/aries/collector/internal/validate"
)

// memStore is an in-memory Store.
type memStore struct {
	mu       sync.Mutex
	events   map[string]map[string]any // by event_id
	rejected []map[string]any
	fail     error
}

func newMemStore() *memStore { return &memStore{events: map[string]map[string]any{}} }

func (m *memStore) ExistingIDs(_ context.Context, _ string, _ []string, ids []string) (map[string]bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.fail != nil {
		return nil, m.fail
	}
	out := map[string]bool{}
	for _, id := range ids {
		if _, ok := m.events[id]; ok {
			out[id] = true
		}
	}
	return out, nil
}

func (m *memStore) InsertEvents(_ context.Context, rows [][]byte) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, r := range rows {
		var row map[string]any
		if err := json.Unmarshal(r, &row); err != nil {
			return err
		}
		m.events[row["event_id"].(string)] = row
	}
	return nil
}

func (m *memStore) InsertRejected(_ context.Context, rows [][]byte) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, r := range rows {
		var row map[string]any
		_ = json.Unmarshal(r, &row)
		m.rejected = append(m.rejected, row)
	}
	return nil
}

type fakeVerifier struct{ err error }

func (f fakeVerifier) Verify(context.Context, string) error { return f.err }

const appID = "com.example.game"

var now = time.Date(2026, 11, 20, 12, 0, 0, 0, time.UTC)

func newHandler(t *testing.T, store *memStore, registry string, verifiers map[string]attest.Verifier) *Handler {
	t.Helper()
	reg, err := apps.Parse([]byte(registry))
	if err != nil {
		t.Fatal(err)
	}
	v, err := validate.New()
	if err != nil {
		t.Fatal(err)
	}
	return &Handler{
		Apps: reg, Verifiers: verifiers, Validator: v, Store: store,
		Geo: geo.Header{Name: "X-Test-Country"},
		Now: func() time.Time { return now }, Log: slog.New(slog.NewTextHandler(io.Discard, nil)),
	}
}

const defaultApps = `[{"key":"k1","app_id":"com.example.game"},{"key":"k2","app_id":"com.other.game"},
{"key":"k3","app_id":"com.example.game","require_attestation":true,"attestation":{"type":"firebase_app_check","project_number":"1"}}]`

// baseEvent loads a valid example from the spec and gives it a fresh UUIDv7.
func baseEvent(t *testing.T, example string) map[string]any {
	t.Helper()
	data, err := os.ReadFile("../../../spec/v0.1/examples/valid/" + example + ".json")
	if err != nil {
		t.Fatal(err)
	}
	var doc struct {
		Event map[string]any `json:"event"`
	}
	if err := json.Unmarshal(data, &doc); err != nil {
		t.Fatal(err)
	}
	doc.Event["event_id"] = newUUIDv7()
	return doc.Event
}

func newUUIDv7() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	ms := uint64(now.UnixMilli())
	for i := 5; i >= 0; i-- {
		b[i] = byte(ms)
		ms >>= 8
	}
	b[6] = 0x70 | b[6]&0x0f
	b[8] = 0x80 | b[8]&0x3f
	h := hex.EncodeToString(b)
	return h[0:8] + "-" + h[8:12] + "-" + h[12:16] + "-" + h[16:20] + "-" + h[20:]
}

func events(t *testing.T, n int, example string) []map[string]any {
	out := make([]map[string]any, n)
	for i := range out {
		out[i] = baseEvent(t, example)
	}
	return out
}

func body(evs []map[string]any) []byte {
	b, _ := json.Marshal(map[string]any{"sent_at": now.UnixMilli(), "events": evs})
	return b
}

type reqOpt func(*http.Request)

func header(k, v string) reqOpt { return func(r *http.Request) { r.Header.Set(k, v) } }

func post(t *testing.T, h http.Handler, target string, payload []byte, opts ...reqOpt) (*httptest.ResponseRecorder, Response) {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, target, bytes.NewReader(payload))
	req.RemoteAddr = "203.0.113.7:51234"
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Aries-App-Key", "k1")
	for _, o := range opts {
		o(req)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	var res Response
	_ = json.Unmarshal(rec.Body.Bytes(), &res)
	return rec, res
}

func TestValidBatch(t *testing.T) {
	store := newMemStore()
	h := newHandler(t, store, defaultApps, nil)
	rec, res := post(t, h, "/v1/batch", body(events(t, 50, "attempt_end.idle_timeout")))
	if rec.Code != 200 || res.Accepted != 50 || res.Duplicates != 0 || len(res.Rejected) != 0 {
		t.Fatalf("got %d %+v", rec.Code, res)
	}
	if len(store.events) != 50 {
		t.Fatalf("stored %d events", len(store.events))
	}
}

func TestUnparseableBody(t *testing.T) {
	store := newMemStore()
	h := newHandler(t, store, defaultApps, nil)
	for _, payload := range []string{"not json", `{"sent_at":1}`} {
		rec, _ := post(t, h, "/v1/batch", []byte(payload))
		if rec.Code != 400 || !strings.Contains(rec.Body.String(), "invalid_batch") {
			t.Fatalf("%q: got %d %s", payload, rec.Code, rec.Body)
		}
	}
	if len(store.events) != 0 {
		t.Fatal("stored events from an invalid batch")
	}
}

func TestCompressedBatch(t *testing.T) {
	h := newHandler(t, newMemStore(), defaultApps, nil)
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	_, _ = gz.Write(body(events(t, 3, "milestone.player_level")))
	_ = gz.Close()
	rec, res := post(t, h, "/v1/batch", buf.Bytes(), header("Content-Encoding", "gzip"))
	if rec.Code != 200 || res.Accepted != 3 {
		t.Fatalf("got %d %+v", rec.Code, res)
	}
}

func TestBatchLimits(t *testing.T) {
	store := newMemStore()
	h := newHandler(t, store, defaultApps, nil)
	rec, _ := post(t, h, "/v1/batch", body(events(t, 800, "session_end.basic")))
	if rec.Code != 413 {
		t.Fatalf("800 events: got %d", rec.Code)
	}
	big := bytes.Repeat([]byte(" "), MaxBatchBytes+1)
	rec, _ = post(t, h, "/v1/batch", big)
	if rec.Code != 413 {
		t.Fatalf("over 1 MB: got %d", rec.Code)
	}
	if len(store.events) != 0 {
		t.Fatal("stored events from an oversized batch")
	}
}

func TestAppIdentification(t *testing.T) {
	store := newMemStore()
	h := newHandler(t, store, defaultApps, nil)
	rec, _ := post(t, h, "/v1/batch", body(events(t, 1, "session_end.basic")), header("X-Aries-App-Key", "nope"))
	if rec.Code != 401 {
		t.Fatalf("unknown key: got %d", rec.Code)
	}
	evs := events(t, 3, "session_end.basic")
	evs[1]["app"].(map[string]any)["app_id"] = "com.someone.else"
	rec, res := post(t, h, "/v1/batch", body(evs))
	if rec.Code != 200 || res.Accepted != 2 || len(res.Rejected) != 1 || res.Rejected[0].Reason != "app_mismatch" {
		t.Fatalf("got %d %+v", rec.Code, res)
	}
}

func TestAttestation(t *testing.T) {
	store := newMemStore()
	verifiers := map[string]attest.Verifier{"k3": fakeVerifier{}}
	h := newHandler(t, store, defaultApps, verifiers)
	payload := body(events(t, 1, "session_end.basic"))
	if rec, _ := post(t, h, "/v1/batch", payload, header("X-Aries-App-Key", "k3")); rec.Code != 401 {
		t.Fatalf("required and missing: got %d", rec.Code)
	}
	if rec, res := post(t, h, "/v1/batch", payload, header("X-Aries-App-Key", "k3"), header("X-Aries-Attestation", "tok")); rec.Code != 200 || res.Accepted != 1 {
		t.Fatalf("required and valid: got %d %+v", rec.Code, res)
	}
	h.Verifiers["k3"] = fakeVerifier{err: fmt.Errorf("%w: expired", attest.ErrInvalid)}
	if rec, _ := post(t, h, "/v1/batch", payload, header("X-Aries-App-Key", "k3"), header("X-Aries-Attestation", "tok")); rec.Code != 401 {
		t.Fatalf("required and invalid: got %d", rec.Code)
	}
	h.Verifiers["k3"] = fakeVerifier{err: errors.New("key server down")}
	if rec, _ := post(t, h, "/v1/batch", payload, header("X-Aries-App-Key", "k3"), header("X-Aries-Attestation", "tok")); rec.Code != 503 {
		t.Fatalf("key server down: got %d, want a retryable 503", rec.Code)
	}
	if rec, res := post(t, h, "/v1/batch", body(events(t, 1, "session_end.basic"))); rec.Code != 200 || res.Accepted != 1 {
		t.Fatalf("not required: got %d %+v", rec.Code, res)
	}
}

func TestBeaconDelivery(t *testing.T) {
	h := newHandler(t, newMemStore(), defaultApps, nil)
	req := httptest.NewRequest(http.MethodPost, "/v1/batch?app_key=k1", bytes.NewReader(body(events(t, 2, "session_end.basic"))))
	req.Header.Set("Content-Type", "text/plain;charset=UTF-8")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	var res Response
	_ = json.Unmarshal(rec.Body.Bytes(), &res)
	if rec.Code != 200 || res.Accepted != 2 {
		t.Fatalf("got %d %s", rec.Code, rec.Body)
	}
}

func TestCORSPreflight(t *testing.T) {
	h := newHandler(t, newMemStore(), defaultApps, nil)
	req := httptest.NewRequest(http.MethodOptions, "/v1/batch", nil)
	req.Header.Set("Origin", "https://localhost")
	req.Header.Set("Access-Control-Request-Method", "POST")
	req.Header.Set("Access-Control-Request-Headers", "content-type,content-encoding,x-aries-app-key,x-aries-attestation")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	allowed := strings.ToLower(rec.Header().Get("Access-Control-Allow-Headers"))
	if rec.Code != 204 || rec.Header().Get("Access-Control-Allow-Origin") != "*" || !strings.Contains(rec.Header().Get("Access-Control-Allow-Methods"), "POST") {
		t.Fatalf("got %d %v", rec.Code, rec.Header())
	}
	for _, hdr := range []string{"content-type", "content-encoding", "x-aries-app-key", "x-aries-attestation"} {
		if !strings.Contains(allowed, hdr) {
			t.Fatalf("header %s not allowed: %s", hdr, allowed)
		}
	}
}

func TestPartiallyInvalidBatch(t *testing.T) {
	store := newMemStore()
	h := newHandler(t, store, defaultApps, nil)
	stored := baseEvent(t, "session_end.basic")
	if rec, _ := post(t, h, "/v1/batch", body([]map[string]any{stored})); rec.Code != 200 {
		t.Fatal("setup failed")
	}
	evs := events(t, 48, "session_end.basic")
	bad := baseEvent(t, "attempt_end.idle_timeout")
	bad["properties"].(map[string]any)["reslt"] = "win"
	evs = append(evs, stored, bad)
	rec, res := post(t, h, "/v1/batch", body(evs))
	if rec.Code != 200 || res.Accepted != 48 || res.Duplicates != 1 || len(res.Rejected) != 1 || res.Rejected[0].Reason != "unknown_property" {
		t.Fatalf("got %d %+v", rec.Code, res)
	}
	if !strings.Contains(res.Rejected[0].Detail, "reslt") || res.Rejected[0].EventID != bad["event_id"] {
		t.Fatalf("rejection does not name the property or event: %+v", res.Rejected[0])
	}
}

func TestConsent(t *testing.T) {
	store := newMemStore()
	h := newHandler(t, store, defaultApps, nil)
	noConsent := func(ev map[string]any) map[string]any {
		ev["privacy"].(map[string]any)["consent"] = map[string]any{"analytics": false, "ads": false}
		return ev
	}
	attempt := noConsent(baseEvent(t, "attempt_end.idle_timeout"))
	purchase := noConsent(baseEvent(t, "purchase.server"))
	pause := noConsent(baseEvent(t, "session_pause.basic"))
	rec, res := post(t, h, "/v1/batch", body([]map[string]any{attempt, purchase, pause}))
	if rec.Code != 200 || res.Accepted != 2 || len(res.Rejected) != 1 || res.Rejected[0].Reason != "consent_not_granted" {
		t.Fatalf("got %d %+v", rec.Code, res)
	}
	for _, ev := range []map[string]any{purchase, pause} {
		if _, ok := store.events[ev["event_id"].(string)]; !ok {
			t.Fatalf("consent-exempt %s was not stored", ev["event_name"])
		}
	}
	for _, r := range store.rejected {
		if r["reason"] == "consent_not_granted" && r["raw"] != "" {
			t.Fatal("event data without consent was kept in the dead-letter table")
		}
	}
}

// An event can be rejected for its schema before consent is looked at: what is kept of it
// must follow the same consent rules.
func TestRejectedRawFollowsConsent(t *testing.T) {
	event := func(analytics, ads any, audience string) map[string]any {
		ev := baseEvent(t, "install_attribution.play_referrer")
		ev["device"].(map[string]any)["ad_id"] = "AD-ID"
		props := ev["properties"].(map[string]any)
		props["referrer"], props["click_id"] = "REFERRER", "CLICK"
		ev["privacy"] = map[string]any{"consent": map[string]any{"analytics": analytics, "ads": ads}, "audience": audience}
		ev["not_in_the_schema"] = 1
		return ev
	}
	noPrivacy := event(true, true, "general")
	delete(noPrivacy, "privacy")
	exempt := event(false, true, "child")
	exempt["event_name"] = "purchase"
	oversized := event(true, false, "general")
	oversized["properties"].(map[string]any)["campaign"] = strings.Repeat("x", 20000)
	for name, c := range map[string]struct {
		ev           map[string]any
		kept, adData bool
	}{
		"full consent":                {event(true, true, "general"), true, true},
		"no ad consent":               {event(true, false, "general"), true, false},
		"child audience":              {event(true, true, "child"), true, false},
		"no analytics consent":        {event(false, true, "general"), false, false},
		"consent is not a boolean":    {event("yes", true, "general"), false, false},
		"ad consent is not a boolean": {event(true, "yes", "general"), true, false},
		"no privacy object":           {noPrivacy, false, false},
		"exempt event":                {exempt, true, false},
		"oversized":                   {oversized, true, false},
	} {
		store := newMemStore()
		h := newHandler(t, store, defaultApps, nil)
		if _, res := post(t, h, "/v1/batch", body([]map[string]any{c.ev})); len(res.Rejected) != 1 || res.Rejected[0].Reason == "consent_not_granted" {
			t.Fatalf("%s: %+v", name, res)
		}
		raw, _ := store.rejected[0]["raw"].(string)
		if (raw != "") != c.kept {
			t.Errorf("%s: raw kept = %v, want %v", name, raw != "", c.kept)
		}
		for _, secret := range []string{"AD-ID", "REFERRER", "CLICK"} {
			if strings.Contains(raw, secret) != c.adData {
				t.Errorf("%s: %s kept = %v, want %v", name, secret, !c.adData, c.adData)
			}
		}
	}
}

func setClientTS(ev map[string]any, ts time.Time) map[string]any {
	ev["time"].(map[string]any)["client_ts"] = ts.UnixMilli()
	return ev
}

func TestClientClockRange(t *testing.T) {
	store := newMemStore()
	h := newHandler(t, store, defaultApps, nil)
	oldest, newest := now.AddDate(-ClientClockYears, 0, 0), now.AddDate(ClientClockYears, 0, 0)
	evs := events(t, 6, "session_end.basic")
	for i, ts := range []time.Time{oldest, now, newest, oldest.Add(-time.Millisecond), newest.Add(time.Millisecond), time.UnixMilli(0)} {
		setClientTS(evs[i], ts)
	}
	rec, res := post(t, h, "/v1/batch", body(evs))
	if rec.Code != 200 || res.Accepted != 3 || len(res.Rejected) != 3 {
		t.Fatalf("got %d %+v", rec.Code, res)
	}
	for i, r := range res.Rejected {
		if r.EventID != evs[i+3]["event_id"] || r.Reason != "schema_violation" || !strings.Contains(r.Detail, "client_ts") {
			t.Fatalf("rejection %d: %+v", i, r)
		}
	}
}

// Every month the receiver accepts must fit in one insert block, whatever the date.
func TestClientClockRangeFitsOneInsertBlock(t *testing.T) {
	const maxPartitionsPerInsertBlock = 100 // ClickHouse default
	for day := 0; day < 4*366; day++ {
		at := now.AddDate(0, 0, day)
		lo, hi := at.AddDate(-ClientClockYears, 0, 0), at.AddDate(ClientClockYears, 0, 0)
		if months := (hi.Year()-lo.Year())*12 + int(hi.Month()) - int(lo.Month()) + 1; months > maxPartitionsPerInsertBlock {
			t.Fatalf("%s accepts %d months", at, months)
		}
	}
}

func TestIdempotentDelivery(t *testing.T) {
	store := newMemStore()
	h := newHandler(t, store, defaultApps, nil)
	payload := body(events(t, 5, "session_end.basic"))
	post(t, h, "/v1/batch", payload)
	rec, res := post(t, h, "/v1/batch", payload)
	if rec.Code != 200 || res.Accepted != 0 || res.Duplicates != 5 || len(store.events) != 5 {
		t.Fatalf("got %d %+v, stored %d", rec.Code, res, len(store.events))
	}
	// The same event twice within one batch.
	ev := baseEvent(t, "session_end.basic")
	_, res = post(t, h, "/v1/batch", body([]map[string]any{ev, ev}))
	if res.Accepted != 1 || res.Duplicates != 1 {
		t.Fatalf("in-batch duplicate: %+v", res)
	}
}

func TestReceiverEnrichmentAndPrivacy(t *testing.T) {
	store := newMemStore()
	h := newHandler(t, store, defaultApps, nil)
	full := baseEvent(t, "envelope.full") // carries a producer server_ts, geo and an ad_id with ad consent
	noAds := baseEvent(t, "envelope.full")
	noAds["privacy"].(map[string]any)["consent"] = map[string]any{"analytics": true, "ads": false}
	child := baseEvent(t, "envelope.full")
	child["privacy"].(map[string]any)["audience"] = "child"
	rec, res := post(t, h, "/v1/batch", body([]map[string]any{full, noAds, child}), header("X-Test-Country", "co"))
	if rec.Code != 200 || res.Accepted != 3 {
		t.Fatalf("got %d %+v", rec.Code, res)
	}
	for name, ev := range map[string]map[string]any{"full": full, "noAds": noAds, "child": child} {
		row := store.events[ev["event_id"].(string)]
		raw := row["raw"].(string)
		var stored map[string]any
		_ = json.Unmarshal([]byte(raw), &stored)
		if got := stored["time"].(map[string]any)["server_ts"]; got != float64(now.UnixMilli()) {
			t.Errorf("%s: server_ts %v was not overwritten by the receiver", name, got)
		}
		if row["server_ts"] != "2026-11-20 12:00:00.000" || row["country"] != "CO" {
			t.Errorf("%s: server_ts/country columns: %v %v", name, row["server_ts"], row["country"])
		}
		if strings.Contains(raw, "203.0.113.7") {
			t.Errorf("%s: the IP address was stored", name)
		}
		_, hasAdID := stored["device"].(map[string]any)["ad_id"]
		if wantAdID := name == "full"; hasAdID != wantAdID {
			t.Errorf("%s: ad_id present=%v, want %v", name, hasAdID, wantAdID)
		}
	}
}

func TestRawAttributionNeedsAdConsent(t *testing.T) {
	store := newMemStore()
	h := newHandler(t, store, defaultApps, nil)
	allowed := baseEvent(t, "install_attribution.play_referrer") // ad consent, general audience
	noAds := baseEvent(t, "install_attribution.play_referrer")
	noAds["privacy"].(map[string]any)["consent"] = map[string]any{"analytics": true, "ads": false}
	child := baseEvent(t, "install_attribution.play_referrer")
	child["privacy"].(map[string]any)["audience"] = "child"
	rec, res := post(t, h, "/v1/batch", body([]map[string]any{allowed, noAds, child}))
	if rec.Code != 200 || res.Accepted != 3 {
		t.Fatalf("got %d %+v", rec.Code, res)
	}
	for name, ev := range map[string]map[string]any{"allowed": allowed, "noAds": noAds, "child": child} {
		var stored map[string]any
		_ = json.Unmarshal([]byte(store.events[ev["event_id"].(string)]["raw"].(string)), &stored)
		props := stored["properties"].(map[string]any)
		_, hasReferrer := props["referrer"]
		_, hasClickID := props["click_id"]
		if want := name == "allowed"; hasReferrer != want || hasClickID != want {
			t.Errorf("%s: referrer=%v click_id=%v, want both %v", name, hasReferrer, hasClickID, want)
		}
		if props["network"] != "google" || props["campaign"] != "launch_us" {
			t.Errorf("%s: normalized fields lost: %v", name, props)
		}
	}
}

// metaReferrer is the Play referrer of a Meta ad install, encrypted as Meta does (AES-256-GCM,
// tag appended, hex), with a made-up key and ids.
func metaReferrer(t *testing.T, key []byte) string {
	t.Helper()
	block, err := aes.NewCipher(key)
	if err != nil {
		t.Fatal(err)
	}
	gcm, _ := cipher.NewGCM(block)
	nonce := make([]byte, 12)
	plain := `{"adgroup_id":"120200000000003","adgroup_name":"Video M","campaign_id":"120200000000002",` +
		`"campaign_name":"Broad BR","campaign_group_id":"120200000000001","campaign_group_name":"Meta Launch","account_id":"100000000000001"}`
	content, _ := json.Marshal(map[string]any{"app": 1234567890, "t": 1763579400, "source": map[string]string{
		"data": hex.EncodeToString(gcm.Seal(nil, nonce, []byte(plain), nil)), "nonce": hex.EncodeToString(nonce)}})
	return "utm_source=apps.facebook.com&utm_campaign=fb4a&utm_content=" + url.QueryEscape(string(content))
}

func TestMetaInstallReferrerIsDecrypted(t *testing.T) {
	key := bytes.Repeat([]byte{7}, 32)
	metaEvent := func(ads bool) map[string]any {
		ev := baseEvent(t, "install_attribution.play_referrer")
		ev["privacy"].(map[string]any)["consent"] = map[string]any{"analytics": true, "ads": ads}
		ev["properties"] = map[string]any{"source": "play_referrer", "network": "apps.facebook.com", "campaign": "fb4a",
			"touch_type": "click", "referrer": metaReferrer(t, key)}
		return ev
	}
	stored := func(store *memStore, ev map[string]any) map[string]any {
		var e map[string]any
		_ = json.Unmarshal([]byte(store.events[ev["event_id"].(string)]["raw"].(string)), &e)
		return e["properties"].(map[string]any)
	}

	store := newMemStore()
	h := newHandler(t, store, defaultApps, nil)
	h.MetaReferrerKeys = metaref.Keys{appID: key}
	withAds, withoutAds := metaEvent(true), metaEvent(false)
	if _, res := post(t, h, "/v1/batch", body([]map[string]any{withAds, withoutAds})); res.Accepted != 2 {
		t.Fatalf("got %+v", res)
	}
	for name, ev := range map[string]map[string]any{"ads": withAds, "no ads": withoutAds} {
		p := stored(store, ev)
		if p["campaign"] != "Meta Launch" || p["campaign_id"] != "120200000000001" || p["adgroup"] != "Broad BR" ||
			p["adgroup_id"] != "120200000000002" || p["creative"] != "Video M" || p["creative_id"] != "120200000000003" {
			t.Errorf("%s: not decrypted: %v", name, p)
		}
		if p["network"] != "apps.facebook.com" || p["account_id"] != nil {
			t.Errorf("%s: network changed or extra field kept: %v", name, p)
		}
		if _, has := p["referrer"]; has != (name == "ads") {
			t.Errorf("%s: referrer present=%v", name, has)
		}
	}

	// Without the app's key, or with another key, the event is stored as sent.
	for name, keys := range map[string]metaref.Keys{"no key": nil, "wrong key": {appID: bytes.Repeat([]byte{8}, 32)}} {
		store := newMemStore()
		h := newHandler(t, store, defaultApps, nil)
		h.MetaReferrerKeys = keys
		ev := metaEvent(true)
		if _, res := post(t, h, "/v1/batch", body([]map[string]any{ev})); res.Accepted != 1 {
			t.Fatalf("%s: got %+v", name, res)
		}
		if p := stored(store, ev); p["campaign"] != "fb4a" || p["creative_id"] != nil {
			t.Errorf("%s: changed: %v", name, p)
		}
	}
}

func TestStorageFailureIsRetryable(t *testing.T) {
	store := newMemStore()
	store.fail = errors.New("clickhouse down")
	h := newHandler(t, store, defaultApps, nil)
	rec, _ := post(t, h, "/v1/batch", body(events(t, 1, "session_end.basic")))
	if rec.Code != 503 || rec.Header().Get("Retry-After") == "" {
		t.Fatalf("got %d %v", rec.Code, rec.Header())
	}
}
