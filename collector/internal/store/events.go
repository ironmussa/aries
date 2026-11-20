package store

import (
	"context"
	"fmt"
	"net/url"
	"strings"
)

// EventStore implements ingest.Store on ClickHouse.
type EventStore struct{ C *Client }

// arrayParam encodes a ClickHouse Array(String) query parameter.
func arrayParam(values []string) string {
	quoted := make([]string, len(values))
	for i, v := range values {
		v = strings.ReplaceAll(v, `\`, `\\`)
		quoted[i] = "'" + strings.ReplaceAll(v, "'", `\'`) + "'"
	}
	return "[" + strings.Join(quoted, ",") + "]"
}

// ExistingIDs returns which event IDs are already stored for the app.
func (s EventStore) ExistingIDs(ctx context.Context, appID string, installIDs, eventIDs []string) (map[string]bool, error) {
	out := map[string]bool{}
	if len(eventIDs) == 0 {
		return out, nil
	}
	params := url.Values{}
	params.Set("param_app", appID)
	params.Set("param_installs", arrayParam(installIDs))
	params.Set("param_ids", arrayParam(eventIDs))
	query := "SELECT DISTINCT toString(event_id) AS id FROM aries.events " +
		"WHERE app_id = {app:String} AND install_id IN {installs:Array(String)} AND event_id IN {ids:Array(UUID)}"
	rows, err := s.C.queryWithParams(ctx, query, params)
	if err != nil {
		return nil, err
	}
	for _, r := range rows {
		if id, ok := r["id"].(string); ok {
			out[id] = true
		}
	}
	return out, nil
}

// InsertEvents writes accepted events.
func (s EventStore) InsertEvents(ctx context.Context, rows [][]byte) error {
	return s.C.InsertJSONEachRow(ctx, "aries.events", rows)
}

// InsertRejected writes rejected events.
func (s EventStore) InsertRejected(ctx context.Context, rows [][]byte) error {
	return s.C.InsertJSONEachRow(ctx, "aries.rejected_events", rows)
}

// Ping checks that ClickHouse answers.
func (s EventStore) Ping(ctx context.Context) error {
	rows, err := s.C.QueryRows(ctx, "SELECT 1 AS ok")
	if err != nil {
		return err
	}
	if len(rows) != 1 {
		return fmt.Errorf("unexpected ping result")
	}
	return nil
}
