// Package replay sends rejected events back through a collector's /v1/batch, for
// events rejected before the collector supported them (aries.rejected_events keeps
// the original JSON for 30 days). The collector validates, deduplicates and stores
// them as if they had just arrived, so running it twice is safe.
package replay

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"

	"github.com/argenisleon/aries/collector/internal/apps"
	"github.com/argenisleon/aries/collector/internal/ingest"
)

// BatchSize stays under the collector's limit of 500 events per batch.
const BatchSize = 200

var eventName = regexp.MustCompile(`^[a-z0-9_.]+$`)

// Source returns the rejected rows to send again.
type Source interface {
	QueryRows(ctx context.Context, query string) ([]map[string]any, error)
}

// Result counts what the collector answered.
type Result struct {
	Found, Accepted, Duplicates, Rejected int
	Reasons                               map[string]int
}

// Query selects the distinct raw events of one event name rejected for schema_violation.
func Query(event string) (string, error) {
	if !eventName.MatchString(event) {
		return "", fmt.Errorf("invalid event name %q", event)
	}
	return "SELECT app_id, any(raw) AS event_json FROM aries.rejected_events" +
		" WHERE reason = 'schema_violation' AND JSONExtractString(raw, 'event_name') = '" + event + "'" +
		" GROUP BY app_id, JSONExtractString(raw, 'event_id') ORDER BY app_id", nil
}

// Run sends the rejected events named event to target (the collector's base URL).
func Run(ctx context.Context, src Source, registry *apps.Registry, client *http.Client, target, event string) (Result, error) {
	res := Result{Reasons: map[string]int{}}
	q, err := Query(event)
	if err != nil {
		return res, err
	}
	rows, err := src.QueryRows(ctx, q)
	if err != nil {
		return res, err
	}
	keys := map[string]string{}
	for _, a := range registry.All() {
		keys[a.AppID] = a.Key
	}
	byApp := map[string][]json.RawMessage{}
	var order []string
	for _, r := range rows {
		app, _ := r["app_id"].(string)
		raw, _ := r["event_json"].(string)
		if !json.Valid([]byte(raw)) {
			res.Reasons["unparsable"]++
			continue
		}
		if _, ok := byApp[app]; !ok {
			order = append(order, app)
		}
		byApp[app] = append(byApp[app], json.RawMessage(raw))
		res.Found++
	}
	url := strings.TrimRight(target, "/") + "/v1/batch"
	for _, app := range order {
		key, ok := keys[app]
		if !ok {
			res.Reasons["unknown_app"] += len(byApp[app])
			continue
		}
		events := byApp[app]
		for start := 0; start < len(events); start += BatchSize {
			end := min(start+BatchSize, len(events))
			body, _ := json.Marshal(map[string]any{"events": events[start:end]})
			req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(body))
			if err != nil {
				return res, err
			}
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("X-Aries-App-Key", key)
			resp, err := client.Do(req)
			if err != nil {
				return res, err
			}
			out, _ := io.ReadAll(resp.Body)
			resp.Body.Close()
			if resp.StatusCode != http.StatusOK {
				return res, fmt.Errorf("%s: %d %s", app, resp.StatusCode, strings.TrimSpace(string(out)))
			}
			var r ingest.Response
			if err := json.Unmarshal(out, &r); err != nil {
				return res, err
			}
			res.Accepted += r.Accepted
			res.Duplicates += r.Duplicates
			res.Rejected += len(r.Rejected)
			for _, rej := range r.Rejected {
				res.Reasons[rej.Reason]++
			}
		}
	}
	return res, nil
}
