// Package ingest implements POST /v1/batch of the Aries ingestion protocol.
package ingest

import (
	"compress/gzip"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/argenisleon/aries/collector/internal/apps"
	"github.com/argenisleon/aries/collector/internal/attest"
	"github.com/argenisleon/aries/collector/internal/geo"
	"github.com/argenisleon/aries/collector/internal/metaref"
	"github.com/argenisleon/aries/collector/internal/validate"
)

// Protocol limits.
const (
	MaxBatchEvents = 500
	MaxBatchBytes  = 1024 * 1024
)

// ClientClockYears is how far client_ts may be from the receiver's clock, in either
// direction. aries.events is partitioned by the month of client_ts and ClickHouse refuses
// an insert block that touches more than 100 partitions. It also merges concurrent inserts
// into one block, so limiting each batch is not enough: every event the receiver accepts
// has to fall in the same set of fewer than 100 months. Three years each way is at most 73.
const ClientClockYears = 3

// ConsentExempt lists events accepted without analytics consent.
var ConsentExempt = map[string]bool{"session_start": true, "session_pause": true, "session_end": true, "purchase": true}

// Store persists accepted and rejected events.
type Store interface {
	// ExistingIDs returns which of eventIDs are already stored for the app.
	ExistingIDs(ctx context.Context, appID string, installIDs, eventIDs []string) (map[string]bool, error)
	// InsertEvents writes rows for aries.events, one JSON object each.
	InsertEvents(ctx context.Context, rows [][]byte) error
	// InsertRejected writes rows for aries.rejected_events, one JSON object each.
	InsertRejected(ctx context.Context, rows [][]byte) error
}

// Handler serves the batch endpoint.
type Handler struct {
	Apps      *apps.Registry
	Verifiers map[string]attest.Verifier // by app key
	Validator *validate.Validator
	Store     Store
	Geo       geo.Resolver
	Now       func() time.Time
	Log       *slog.Logger
	// MetaReferrerKeys decrypt the Meta Install Referrer of install_attribution events, by app_id.
	MetaReferrerKeys metaref.Keys
}

// Rejected is one entry of the response's rejected list.
type Rejected struct {
	EventID string `json:"event_id"`
	Reason  string `json:"reason"`
	Detail  string `json:"detail,omitempty"`
}

// Response is the body of a 200 response.
type Response struct {
	Accepted   int        `json:"accepted"`
	Duplicates int        `json:"duplicates"`
	Rejected   []Rejected `json:"rejected"`
}

type errorBody struct {
	Reason string `json:"reason"`
	Detail string `json:"detail,omitempty"`
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func setCORS(h http.Header) {
	h.Set("Access-Control-Allow-Origin", "*")
	h.Set("Access-Control-Allow-Methods", "POST, OPTIONS")
	h.Set("Access-Control-Allow-Headers", "Content-Type, Content-Encoding, X-Aries-App-Key, X-Aries-Attestation")
	h.Set("Access-Control-Max-Age", "86400")
}

// ServeHTTP implements http.Handler.
func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	setCORS(w.Header())
	switch r.Method {
	case http.MethodOptions:
		w.WriteHeader(http.StatusNoContent)
		return
	case http.MethodPost:
	default:
		w.Header().Set("Allow", "POST, OPTIONS")
		writeJSON(w, http.StatusMethodNotAllowed, errorBody{Reason: "method_not_allowed"})
		return
	}

	key := r.Header.Get("X-Aries-App-Key")
	if key == "" {
		key = r.URL.Query().Get("app_key")
	}
	app, ok := h.Apps.Lookup(key)
	if !ok {
		writeJSON(w, http.StatusUnauthorized, errorBody{Reason: "unknown_app_key"})
		return
	}
	if app.RequireAttestation {
		token := r.Header.Get("X-Aries-Attestation")
		if token == "" {
			token = r.URL.Query().Get("attestation")
		}
		verifier := h.Verifiers[app.Key]
		if token == "" || verifier == nil {
			writeJSON(w, http.StatusUnauthorized, errorBody{Reason: "attestation_required"})
			return
		}
		if err := verifier.Verify(r.Context(), token); err != nil {
			if !errors.Is(err, attest.ErrInvalid) {
				// Could not reach the key server: let the producer retry.
				h.Log.Warn("attestation check unavailable", "app_id", app.AppID, "error", err)
				w.Header().Set("Retry-After", "30")
				writeJSON(w, http.StatusServiceUnavailable, errorBody{Reason: "attestation_unavailable"})
				return
			}
			writeJSON(w, http.StatusUnauthorized, errorBody{Reason: "attestation_invalid"})
			return
		}
	}

	body, status, reason := readBody(r)
	if status != 0 {
		writeJSON(w, status, errorBody{Reason: reason})
		return
	}
	var batch struct {
		SentAt json.Number       `json:"sent_at"`
		Events []json.RawMessage `json:"events"`
	}
	if err := json.Unmarshal(body, &batch); err != nil || batch.Events == nil {
		writeJSON(w, http.StatusBadRequest, errorBody{Reason: "invalid_batch", Detail: "body must be a JSON object with an events array"})
		return
	}
	if len(batch.Events) > MaxBatchEvents {
		writeJSON(w, http.StatusRequestEntityTooLarge, errorBody{Reason: "batch_too_large", Detail: "at most 500 events per batch"})
		return
	}

	res, err := h.process(r, app, batch.Events)
	if err != nil {
		h.Log.Error("storing events failed", "app_id", app.AppID, "error", err)
		w.Header().Set("Retry-After", "5")
		writeJSON(w, http.StatusServiceUnavailable, errorBody{Reason: "storage_unavailable"})
		return
	}
	writeJSON(w, http.StatusOK, res)
}

// readBody returns the decompressed body, or a status and reason when it cannot be used.
func readBody(r *http.Request) ([]byte, int, string) {
	var reader io.Reader = io.LimitReader(r.Body, MaxBatchBytes+1)
	if strings.EqualFold(strings.TrimSpace(r.Header.Get("Content-Encoding")), "gzip") {
		gz, err := gzip.NewReader(reader)
		if err != nil {
			return nil, http.StatusBadRequest, "invalid_batch"
		}
		defer gz.Close()
		reader = io.LimitReader(gz, MaxBatchBytes+1)
	}
	body, err := io.ReadAll(reader)
	if err != nil {
		return nil, http.StatusBadRequest, "invalid_batch"
	}
	if len(body) > MaxBatchBytes {
		return nil, http.StatusRequestEntityTooLarge, "batch_too_large"
	}
	return body, 0, ""
}

type accepted struct {
	id      string
	install string
	event   map[string]any
}

func (h *Handler) process(r *http.Request, app apps.App, raws []json.RawMessage) (Response, error) {
	ctx := r.Context()
	now := h.Now().UTC()
	res := Response{Rejected: []Rejected{}}
	var rejectedRows [][]byte
	reject := func(eventID, reason, detail string, raw []byte) {
		res.Rejected = append(res.Rejected, Rejected{EventID: eventID, Reason: reason, Detail: detail})
		row, _ := json.Marshal(map[string]any{
			"received_at": formatTS(now), "app_id": app.AppID, "event_id": eventID,
			"reason": reason, "detail": detail, "raw": string(raw),
		})
		rejectedRows = append(rejectedRows, row)
	}

	var good []accepted
	seen := map[string]bool{}
	for _, raw := range raws {
		var event map[string]any
		dec := json.NewDecoder(strings.NewReader(string(raw)))
		dec.UseNumber()
		_ = dec.Decode(&event)
		id, _ := event["event_id"].(string)

		if v := h.Validator.Event(raw); v.Reason != "" {
			reject(id, v.Reason, v.Detail, storableRaw(event, raw))
			continue
		}
		if appID, _ := dig(event, "app", "app_id").(string); appID != app.AppID {
			reject(id, validate.ReasonAppMismatch, "app.app_id does not match the app key", nil)
			continue
		}
		name, _ := event["event_name"].(string)
		if analytics, _ := dig(event, "privacy", "consent", "analytics").(bool); !analytics && !ConsentExempt[name] {
			reject(id, validate.ReasonConsentNotGranted, "analytics consent is not granted", nil)
			continue
		}
		if ts, err := millis(event, "time", "client_ts"); err != nil || !clientClockInRange(ts, now) {
			reject(id, validate.ReasonSchemaViolation, fmt.Sprintf("time.client_ts must be within %d years of the receiver's clock", ClientClockYears), storableRaw(event, raw))
			continue
		}
		if seen[id] {
			res.Duplicates++
			continue
		}
		seen[id] = true
		install, _ := dig(event, "identity", "install_id").(string)
		good = append(good, accepted{id: id, install: install, event: event})
	}

	if len(good) > 0 {
		ids := make([]string, len(good))
		installs := make([]string, 0, len(good))
		for i, a := range good {
			ids[i] = a.id
			installs = append(installs, a.install)
		}
		existing, err := h.Store.ExistingIDs(ctx, app.AppID, installs, ids)
		if err != nil {
			return res, err
		}
		country := h.Geo.Country(r)
		var rows [][]byte
		for _, a := range good {
			if existing[a.id] {
				res.Duplicates++
				continue
			}
			// Before enrich, which removes the raw referrer without ad consent: the campaign
			// fields decrypted from it are kept, like the other normalized fields.
			if err := metaref.Fill(a.event, h.MetaReferrerKeys[app.AppID]); err != nil && !errors.Is(err, metaref.ErrNotMeta) {
				h.Log.Warn("meta install referrer not decrypted", "app_id", app.AppID, "error", err)
			}
			row, err := toRow(enrich(a.event, now, country))
			if err != nil {
				reject(a.id, validate.ReasonSchemaViolation, "event could not be stored", nil)
				continue
			}
			rows = append(rows, row)
		}
		if err := h.Store.InsertEvents(ctx, rows); err != nil {
			return res, err
		}
		res.Accepted = len(rows)
	}
	if len(rejectedRows) > 0 {
		if err := h.Store.InsertRejected(ctx, rejectedRows); err != nil {
			h.Log.Warn("storing rejected events failed", "app_id", app.AppID, "error", err)
		}
	}
	h.Log.Info("batch", "app_id", app.AppID, "accepted", res.Accepted, "duplicates", res.Duplicates, "rejected", len(res.Rejected))
	return res, nil
}

// adDataAllowed reports whether the advertising id and raw attribution may be kept.
func adDataAllowed(event map[string]any) bool {
	audience, _ := dig(event, "privacy", "audience").(string)
	ads, _ := dig(event, "privacy", "consent", "ads").(bool)
	return ads && audience == "general"
}

// storableRaw returns what aries.rejected_events may keep of a rejected event. The event can
// be malformed in any way, so everything not explicitly allowed is left out: nil without
// analytics consent (or when the privacy fields cannot be read), and no advertising id or raw
// attribution, whatever the event name, unless they may be kept.
func storableRaw(event map[string]any, raw []byte) []byte {
	name, _ := event["event_name"].(string)
	if analytics, stated := dig(event, "privacy", "consent", "analytics").(bool); !stated || (!analytics && !ConsentExempt[name]) {
		return nil
	}
	if adDataAllowed(event) {
		return raw
	}
	if device, ok := event["device"].(map[string]any); ok {
		delete(device, "ad_id")
	}
	if props, ok := event["properties"].(map[string]any); ok {
		delete(props, "referrer")
		delete(props, "click_id")
	}
	out, err := json.Marshal(event)
	if err != nil {
		return nil
	}
	return out
}

func clientClockInRange(ts, now time.Time) bool {
	return !ts.Before(now.AddDate(-ClientClockYears, 0, 0)) && !ts.After(now.AddDate(ClientClockYears, 0, 0))
}

// enrich sets receiver fields and enforces the privacy rules on a valid event.
func enrich(event map[string]any, now time.Time, country string) map[string]any {
	timeObj, _ := event["time"].(map[string]any)
	timeObj["server_ts"] = now.UnixMilli()
	delete(event, "geo")
	if country != "" {
		event["geo"] = map[string]any{"country": country}
	}
	rawAllowed := adDataAllowed(event)
	if device, ok := event["device"].(map[string]any); ok && !rawAllowed {
		delete(device, "ad_id")
	}
	// The raw attribution payload and click ids follow the same rule as the advertising id;
	// the normalized attribution fields are kept.
	if props, ok := event["properties"].(map[string]any); ok && !rawAllowed && event["event_name"] == "install_attribution" {
		delete(props, "referrer")
		delete(props, "click_id")
	}
	return event
}

func dig(m map[string]any, path ...string) any {
	var cur any = m
	for _, k := range path {
		obj, ok := cur.(map[string]any)
		if !ok {
			return nil
		}
		cur = obj[k]
	}
	return cur
}

func formatTS(t time.Time) string {
	return t.UTC().Format("2006-01-02 15:04:05.000")
}

func str(m map[string]any, path ...string) string {
	s, _ := dig(m, path...).(string)
	return s
}

func millis(m map[string]any, path ...string) (time.Time, error) {
	switch v := dig(m, path...).(type) {
	case json.Number:
		ms, err := v.Int64()
		return time.UnixMilli(ms), err
	case int64:
		return time.UnixMilli(v), nil
	}
	return time.Time{}, errors.New("missing timestamp")
}

// toRow maps an enriched event to the columns of aries.events.
func toRow(e map[string]any) ([]byte, error) {
	clientTS, err := millis(e, "time", "client_ts")
	if err != nil {
		return nil, err
	}
	serverTS, err := millis(e, "time", "server_ts")
	if err != nil {
		return nil, err
	}
	props, err := json.Marshal(e["properties"])
	if err != nil {
		return nil, err
	}
	raw, err := json.Marshal(e)
	if err != nil {
		return nil, err
	}
	row := map[string]any{
		"event_id":          str(e, "event_id"),
		"app_id":            str(e, "app", "app_id"),
		"install_id":        str(e, "identity", "install_id"),
		"seq":               e["seq"],
		"event_name":        str(e, "event_name"),
		"spec_version":      str(e, "spec_version"),
		"client_ts":         formatTS(clientTS),
		"server_ts":         formatTS(serverTS),
		"session_id":        str(e, "identity", "session_id"),
		"user_id":           str(e, "identity", "user_id"),
		"run_id":            str(e, "identity", "run_id"),
		"attempt_id":        str(e, "identity", "attempt_id"),
		"app_version":       str(e, "app", "app_version"),
		"store":             str(e, "app", "store"),
		"platform":          str(e, "device", "platform"),
		"runtime":           str(e, "device", "runtime"),
		"country":           str(e, "geo", "country"),
		"audience":          str(e, "privacy", "audience"),
		"consent_analytics": dig(e, "privacy", "consent", "analytics"),
		"consent_ads":       dig(e, "privacy", "consent", "ads"),
		"state_spend_tier":  str(e, "state", "spend_tier"),
		"properties":        string(props),
		"raw":               string(raw),
	}
	if ents, ok := dig(e, "state", "entitlements").([]any); ok {
		row["state_entitlements"] = ents
	}
	if v := dig(e, "state", "player_level"); v != nil {
		row["state_player_level"] = v
	}
	if v := dig(e, "state", "run_number"); v != nil {
		row["state_run_number"] = v
	}
	return json.Marshal(row)
}
