package ingest

import (
	"context"
	"fmt"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/argenisleon/aries/collector/internal/store"
)

func TestEndToEndWithClickHouse(t *testing.T) {
	url := os.Getenv("ARIES_TEST_CLICKHOUSE_URL")
	if url == "" {
		t.Skip("ARIES_TEST_CLICKHOUSE_URL not set")
	}
	ctx := context.Background()
	ch := store.New(url, "default", os.Getenv("ARIES_TEST_CLICKHOUSE_PASSWORD"))
	for _, s := range []string{"DROP DATABASE IF EXISTS aries SYNC", "DROP DATABASE IF EXISTS aries_metrics SYNC"} {
		if err := ch.Exec(ctx, s); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := ch.Migrate(ctx); err != nil {
		t.Fatal(err)
	}
	h := newHandler(t, nil, defaultApps, nil)
	h.Store = store.EventStore{C: ch}
	// Receive at the real time: rejected_events keeps rows 30 days, so a fixed
	// receive time would expire them as soon as the test clock is 30 days old.
	h.Now = func() time.Time { return time.Now().UTC() }

	evs := events(t, 20, "attempt_end.idle_timeout")
	evs = append(evs, baseEvent(t, "envelope.full"), baseEvent(t, "custom.prestige_upgrades_chosen"))
	bad := baseEvent(t, "attempt_end.idle_timeout")
	bad["properties"].(map[string]any)["completion"] = 1.4
	payload := body(append(evs, bad))

	rec, res := post(t, h, "/v1/batch", payload, header("X-Test-Country", "CO"))
	if rec.Code != 200 || res.Accepted != 22 || len(res.Rejected) != 1 {
		t.Fatalf("first delivery: %d %+v", rec.Code, res)
	}
	// A retry of the same batch is fully deduplicated against storage.
	rec, res = post(t, h, "/v1/batch", payload, header("X-Test-Country", "CO"))
	if rec.Code != 200 || res.Accepted != 0 || res.Duplicates != 22 {
		t.Fatalf("retry: %d %+v", rec.Code, res)
	}

	rows, err := ch.QueryRows(ctx, "SELECT count() AS n, uniqExact(event_id) AS u, countIf(country = 'CO') AS co FROM aries.events FINAL")
	if err != nil {
		t.Fatal(err)
	}
	if fmt.Sprint(rows[0]["n"], rows[0]["u"], rows[0]["co"]) != "22 22 22" {
		t.Fatalf("stored rows: %v", rows[0])
	}
	full, err := ch.QueryRows(ctx, "SELECT state_entitlements, state_player_level, state_run_number, user_id, JSONExtractString(properties, 'result') AS result FROM aries.events WHERE event_id = '"+evs[20]["event_id"].(string)+"'")
	if err != nil || len(full) != 1 {
		t.Fatalf("full envelope row: %v %v", full, err)
	}
	if full[0]["result"] != "win" || full[0]["user_id"] != "fb_uid_8K2mQ" || fmt.Sprint(full[0]["state_player_level"]) != "12" {
		t.Fatalf("columns not mapped: %v", full[0])
	}
	rejected, err := ch.QueryRows(ctx, "SELECT reason, detail FROM aries.rejected_events")
	if err != nil {
		t.Fatal(err)
	}
	if len(rejected) != 2 || rejected[0]["reason"] != "schema_violation" {
		t.Fatalf("dead-letter rows: %v", rejected)
	}
}

// A batch whose events are spread over many months must not fail the inserts of other apps,
// which ClickHouse merges into the same block.
func TestManyMonthsDoNotBlockOtherApps(t *testing.T) {
	url := os.Getenv("ARIES_TEST_CLICKHOUSE_URL")
	if url == "" {
		t.Skip("ARIES_TEST_CLICKHOUSE_URL not set")
	}
	ch := store.New(url, "default", os.Getenv("ARIES_TEST_CLICKHOUSE_PASSWORD"))
	if _, err := ch.Migrate(context.Background()); err != nil {
		t.Fatal(err)
	}
	h := newHandler(t, nil, defaultApps, nil)
	h.Store = store.EventStore{C: ch}

	// One batch far outside the accepted range, and two that fill its two halves.
	spread := func(first, n int) []byte {
		evs := events(t, n, "session_end.basic")
		for i := range evs {
			setClientTS(evs[i], now.AddDate(0, first+i, 0))
		}
		return body(evs)
	}
	payloads := [][]byte{spread(-400, 300), spread(-36, 36), spread(0, 37)}
	keys := []string{"k1", "k1", "k1"}
	for range 8 {
		ev := setClientTS(baseEvent(t, "session_end.basic"), now)
		ev["app"].(map[string]any)["app_id"] = "com.other.game"
		payloads, keys = append(payloads, body([]map[string]any{ev})), append(keys, "k2")
	}

	var wg sync.WaitGroup
	for i := range payloads {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if rec, _ := post(t, h, "/v1/batch", payloads[i], header("X-Aries-App-Key", keys[i])); rec.Code != 200 {
				t.Errorf("request %d (%s): status %d %s", i, keys[i], rec.Code, rec.Body)
			}
		}()
	}
	wg.Wait()
}
