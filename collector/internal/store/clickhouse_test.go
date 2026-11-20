package store

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strings"
	"testing"
	"time"
)

// Integration tests run against a real ClickHouse when ARIES_TEST_CLICKHOUSE_URL is set,
// for example http://localhost:8123 (user and password in ARIES_TEST_CLICKHOUSE_USER/PASSWORD).
func testClient(t *testing.T) *Client {
	t.Helper()
	url := os.Getenv("ARIES_TEST_CLICKHOUSE_URL")
	if url == "" {
		t.Skip("ARIES_TEST_CLICKHOUSE_URL not set")
	}
	user := os.Getenv("ARIES_TEST_CLICKHOUSE_USER")
	if user == "" {
		user = "default"
	}
	return New(url, user, os.Getenv("ARIES_TEST_CLICKHOUSE_PASSWORD"))
}

func TestSplitStatements(t *testing.T) {
	got := splitStatements("-- comment\nCREATE A;\n\nCREATE B\n  (x);\n")
	if len(got) != 2 || got[0] != "CREATE A" || !strings.HasPrefix(got[1], "CREATE B") {
		t.Fatalf("unexpected statements: %q", got)
	}
}

func TestMigrationsAreOrderedAndNumbered(t *testing.T) {
	ms, err := Migrations()
	if err != nil {
		t.Fatal(err)
	}
	for i, m := range ms {
		if m.Version != i+1 {
			t.Fatalf("migration %s has version %d, want %d", m.Name, m.Version, i+1)
		}
	}
}

func TestRolesComeBackAfterTheyAreDropped(t *testing.T) {
	c := testClient(t)
	resetDatabases(t, c)
	ctx := context.Background()
	if _, err := c.Migrate(ctx); err != nil {
		t.Fatal(err)
	}
	// A restore brings back databases, including schema_migrations, but not roles.
	if err := c.Exec(ctx, "DROP ROLE IF EXISTS aries_writer, aries_transformer, aries_reader"); err != nil {
		t.Fatal(err)
	}
	if _, err := c.Migrate(ctx); err != nil {
		t.Fatal(err)
	}
	rows, err := c.QueryRows(ctx, "SELECT name FROM system.roles WHERE name LIKE 'aries_%' ORDER BY name")
	if err != nil || len(rows) != 3 {
		t.Fatalf("roles after migrate: %v %v", rows, err)
	}
}

func resetDatabases(t *testing.T, c *Client) {
	t.Helper()
	ctx := context.Background()
	for _, s := range []string{"DROP DATABASE IF EXISTS aries SYNC", "DROP DATABASE IF EXISTS aries_metrics SYNC", "DROP USER IF EXISTS aries_test_reader"} {
		if err := c.Exec(ctx, s); err != nil {
			t.Fatal(err)
		}
	}
}

func TestMigrateAppliesCleanlyAndIsIdempotent(t *testing.T) {
	c := testClient(t)
	resetDatabases(t, c)
	ctx := context.Background()
	applied, err := c.Migrate(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(applied) != 3 {
		t.Fatalf("applied %v, want 3 versioned migrations", applied)
	}
	again, err := c.Migrate(ctx)
	if err != nil || len(again) != 0 {
		t.Fatalf("second run applied %v (err %v), want none", again, err)
	}
	for _, table := range []string{"aries.events", "aries.rejected_events", "aries.schema_migrations"} {
		if _, err := c.QueryRows(ctx, "SELECT count() FROM "+table); err != nil {
			t.Fatalf("%s: %v", table, err)
		}
	}
}

func eventRow(eventID string, serverTS time.Time) []byte {
	return []byte(fmt.Sprintf(`{"event_id":"%s","app_id":"com.example.game","install_id":"i1","seq":1,"event_name":"session_start","spec_version":"0.1","client_ts":"2026-11-19 10:00:00.000","server_ts":"%s","session_id":"s1","app_version":"1.0.0","store":"google_play","platform":"android","runtime":"webview","audience":"general","consent_analytics":true,"consent_ads":false,"properties":"{}","raw":"{}"}`,
		eventID, serverTS.UTC().Format("2006-01-02 15:04:05.000")))
}

func TestDuplicateEventIDCollapsesToEarliestRow(t *testing.T) {
	c := testClient(t)
	resetDatabases(t, c)
	ctx := context.Background()
	if _, err := c.Migrate(ctx); err != nil {
		t.Fatal(err)
	}
	id := "019a9d8f-371f-701f-801f-00000000001f"
	first := time.Date(2026, 11, 19, 10, 0, 1, 0, time.UTC)
	// The retry arrives a day later, in a separate insert.
	if err := c.InsertJSONEachRow(ctx, "aries.events", [][]byte{eventRow(id, first)}); err != nil {
		t.Fatal(err)
	}
	if err := c.InsertJSONEachRow(ctx, "aries.events", [][]byte{eventRow(id, first.Add(24*time.Hour))}); err != nil {
		t.Fatal(err)
	}
	if err := c.Exec(ctx, "OPTIMIZE TABLE aries.events FINAL"); err != nil {
		t.Fatal(err)
	}
	rows, err := c.QueryRows(ctx, "SELECT server_ts FROM aries.events WHERE event_id = '"+id+"'")
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 1 {
		t.Fatalf("got %d rows, want 1", len(rows))
	}
	if got := rows[0]["server_ts"]; got != "2026-11-19 10:00:01.000" {
		t.Fatalf("kept server_ts %v, want the earliest", got)
	}
}

func TestReaderRoleCannotModifyData(t *testing.T) {
	admin := testClient(t)
	resetDatabases(t, admin)
	ctx := context.Background()
	if _, err := admin.Migrate(ctx); err != nil {
		t.Fatal(err)
	}
	for _, s := range []string{
		"CREATE TABLE aries_metrics.retention_daily (d Date, v Float64) ENGINE = MergeTree ORDER BY d",
		"INSERT INTO aries_metrics.retention_daily VALUES ('2026-11-01', 0.38)",
		"CREATE USER aries_test_reader IDENTIFIED BY 'pw'",
		"GRANT aries_reader TO aries_test_reader",
		"SET DEFAULT ROLE aries_reader TO aries_test_reader",
	} {
		if err := admin.Exec(ctx, s); err != nil {
			t.Fatalf("%s: %v", s, err)
		}
	}
	reader := New(admin.BaseURL, "aries_test_reader", "pw")
	if rows, err := reader.QueryRows(ctx, "SELECT v FROM aries_metrics.retention_daily"); err != nil || len(rows) != 1 {
		t.Fatalf("reader cannot read metrics: rows=%v err=%v", rows, err)
	}
	for _, s := range []string{
		"INSERT INTO aries_metrics.retention_daily VALUES ('2026-11-02', 0.4)",
		"ALTER TABLE aries_metrics.retention_daily UPDATE v = 1 WHERE 1",
		"ALTER TABLE aries_metrics.retention_daily DELETE WHERE 1",
		"DROP TABLE aries_metrics.retention_daily",
		"SELECT count() FROM aries.events",
	} {
		err := reader.Exec(ctx, s)
		var chErr *Error
		if !errors.As(err, &chErr) || !strings.Contains(chErr.Body, "ACCESS_DENIED") {
			t.Fatalf("reader was allowed to run %q (err %v)", s, err)
		}
	}
}

func TestLiveCountersFollowInsertsAndAreReadableWithoutRawEvents(t *testing.T) {
	admin := testClient(t)
	resetDatabases(t, admin)
	ctx := context.Background()
	// An event stored before the counters existed is backfilled by the migration.
	if err := admin.Exec(ctx, "CREATE DATABASE IF NOT EXISTS aries"); err != nil {
		t.Fatal(err)
	}
	migrations, err := Migrations()
	if err != nil {
		t.Fatal(err)
	}
	for _, s := range migrations[0].Statements {
		if err := admin.Exec(ctx, s); err != nil {
			t.Fatal(err)
		}
	}
	old := time.Now().UTC().Add(-2 * time.Hour)
	if err := admin.InsertJSONEachRow(ctx, "aries.events", [][]byte{eventRow("019a9d8f-371f-701f-801f-0000000000a1", old)}); err != nil {
		t.Fatal(err)
	}
	if err := admin.Exec(ctx, "CREATE TABLE IF NOT EXISTS aries.schema_migrations (version UInt32, name String, applied_at DateTime DEFAULT now()) ENGINE = MergeTree ORDER BY version"); err != nil {
		t.Fatal(err)
	}
	if err := admin.Exec(ctx, "INSERT INTO aries.schema_migrations (version, name) VALUES (1, 'events')"); err != nil {
		t.Fatal(err)
	}
	if _, err := admin.Migrate(ctx); err != nil {
		t.Fatal(err)
	}
	for _, s := range []string{
		"CREATE USER IF NOT EXISTS aries_test_writer IDENTIFIED BY 'pw'", "GRANT aries_writer TO aries_test_writer", "SET DEFAULT ROLE aries_writer TO aries_test_writer",
		"CREATE USER IF NOT EXISTS aries_test_reader IDENTIFIED BY 'pw'", "GRANT aries_reader TO aries_test_reader", "SET DEFAULT ROLE aries_reader TO aries_test_reader",
	} {
		if err := admin.Exec(ctx, s); err != nil {
			t.Fatalf("%s: %v", s, err)
		}
	}
	// New inserts by the collector's own role update the counters at once.
	writer := EventStore{C: New(admin.BaseURL, "aries_test_writer", "pw")}
	now := time.Now().UTC()
	if err := writer.InsertEvents(ctx, [][]byte{eventRow("019a9d8f-371f-701f-801f-0000000000a2", now), eventRow("019a9d8f-371f-701f-801f-0000000000a3", now)}); err != nil {
		t.Fatalf("writer insert: %v", err)
	}
	rejected := fmt.Sprintf(`{"received_at":"%s","app_id":"com.example.game","event_id":"x","reason":"schema_violation","detail":"d","raw":"{}"}`, now.Format("2006-01-02 15:04:05.000"))
	if err := writer.InsertRejected(ctx, [][]byte{[]byte(rejected)}); err != nil {
		t.Fatalf("writer rejected insert: %v", err)
	}
	reader := New(admin.BaseURL, "aries_test_reader", "pw")
	rows, err := reader.QueryRows(ctx, "SELECT toUInt64(sum(events)) AS n FROM aries.live_event_counts WHERE app_id = 'com.example.game'")
	if err != nil {
		t.Fatalf("reader cannot read live counts: %v", err)
	}
	if n := rows[0]["n"]; n != float64(3) {
		t.Fatalf("live count %v, want 3 (1 backfilled + 2 new)", n)
	}
	rows, err = reader.QueryRows(ctx, "SELECT toUInt64(sum(rejected)) AS n FROM aries.live_rejection_counts WHERE reason = 'schema_violation'")
	if err != nil || rows[0]["n"] != float64(1) {
		t.Fatalf("live rejections: %v %v", rows, err)
	}
	err = reader.Exec(ctx, "SELECT count() FROM aries.events")
	var chErr *Error
	if !errors.As(err, &chErr) || !strings.Contains(chErr.Body, "ACCESS_DENIED") {
		t.Fatalf("reader could read raw events (err %v)", err)
	}
	for _, u := range []string{"aries_test_writer", "aries_test_reader"} {
		_ = admin.Exec(ctx, "DROP USER IF EXISTS "+u)
	}
}
