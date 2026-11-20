package bootstrap

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/argenisleon/aries/collector/internal/store"
)

func env(m map[string]string) func(string) string { return func(k string) string { return m[k] } }

func validEnv() map[string]string {
	return map[string]string{
		"ARIES_CLICKHOUSE_URL":                "http://ch:8123",
		"ARIES_COLLECTOR_CLICKHOUSE_PASSWORD": "c",
		"ARIES_DBT_CLICKHOUSE_PASSWORD":       "d",
		"ARIES_LIGHTDASH_CLICKHOUSE_PASSWORD": "l",
	}
}

func TestLoadConfigDefaults(t *testing.T) {
	c, err := LoadConfig(env(validEnv()))
	if err != nil {
		t.Fatal(err)
	}
	if c.ClickHouseUser != "default" || c.Timeout != 10*time.Minute || len(c.Buckets) != 0 {
		t.Fatalf("unexpected defaults: %+v", c)
	}
	want := map[string]string{"collector": "aries_writer", "dbt": "aries_transformer", "lightdash": "aries_reader"}
	for _, u := range c.Users {
		if want[u.Name] != u.Role {
			t.Fatalf("user %s has role %s", u.Name, u.Role)
		}
	}
}

func TestLoadConfigBucketsOnlyWithEndpoint(t *testing.T) {
	e := validEnv()
	e["ARIES_S3_ENDPOINT"] = "http://s3:8333/"
	c, err := LoadConfig(env(e))
	if err != nil {
		t.Fatal(err)
	}
	if c.S3Endpoint != "http://s3:8333" || strings.Join(c.Buckets, ",") != "lightdash,backups" {
		t.Fatalf("got %q %v", c.S3Endpoint, c.Buckets)
	}
}

func TestLoadConfigRequiresEveryPassword(t *testing.T) {
	for _, k := range []string{"ARIES_CLICKHOUSE_URL", "ARIES_COLLECTOR_CLICKHOUSE_PASSWORD", "ARIES_DBT_CLICKHOUSE_PASSWORD", "ARIES_LIGHTDASH_CLICKHOUSE_PASSWORD"} {
		e := validEnv()
		delete(e, k)
		if _, err := LoadConfig(env(e)); err == nil || !strings.Contains(err.Error(), k) {
			t.Fatalf("missing %s: err %v", k, err)
		}
	}
}

func TestUserStatementsQuoteThePassword(t *testing.T) {
	s := UserStatements(User{Name: "dbt", Password: `a'b\c`, Role: "aries_transformer"})
	if s[0] != `CREATE USER IF NOT EXISTS dbt IDENTIFIED BY 'a\'b\\c'` {
		t.Fatalf("got %s", s[0])
	}
	if s[3] != "SET DEFAULT ROLE aries_transformer TO dbt" {
		t.Fatalf("got %s", s[3])
	}
}

// A fake S3 that fails until it is "up", then creates buckets and answers 409 for existing ones.
type fakeS3 struct {
	mu      sync.Mutex
	downFor int
	buckets map[string]bool
}

func (f *fakeS3) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.downFor > 0 {
		f.downFor--
		w.WriteHeader(http.StatusServiceUnavailable)
		return
	}
	if r.Method != http.MethodPut || r.Header.Get("Authorization") != "" {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	name := strings.TrimPrefix(r.URL.Path, "/")
	if f.buckets[name] {
		w.WriteHeader(http.StatusConflict)
		return
	}
	f.buckets[name] = true
}

func TestCreateBucketWaitsAndAcceptsExisting(t *testing.T) {
	s3 := &fakeS3{downFor: 2, buckets: map[string]bool{"backups": true}}
	srv := httptest.NewServer(s3)
	defer srv.Close()
	ctx := context.Background()
	for _, b := range []string{"lightdash", "backups", "lightdash"} {
		err := retry(ctx, time.Millisecond, func() error { return createBucket(ctx, srv.Client(), srv.URL, b) })
		if err != nil {
			t.Fatalf("%s: %v", b, err)
		}
	}
	if !s3.buckets["lightdash"] {
		t.Fatal("lightdash bucket was not created")
	}
}

func TestRetryStopsAtDeadline(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()
	calls := 0
	err := retry(ctx, 5*time.Millisecond, func() error { calls++; return io.EOF })
	if err != io.EOF || calls < 2 {
		t.Fatalf("err %v after %d calls", err, calls)
	}
}

// Integration: runs twice against a real ClickHouse (ARIES_TEST_CLICKHOUSE_URL) and checks that
// each user can do what its role allows, and that a second run resets passwords.
func TestRunAgainstClickHouse(t *testing.T) {
	url := os.Getenv("ARIES_TEST_CLICKHOUSE_URL")
	if url == "" {
		t.Skip("ARIES_TEST_CLICKHOUSE_URL not set")
	}
	user := os.Getenv("ARIES_TEST_CLICKHOUSE_USER")
	if user == "" {
		user = "default"
	}
	cfg := Config{
		ClickHouseURL: url, ClickHouseUser: user, ClickHousePassword: os.Getenv("ARIES_TEST_CLICKHOUSE_PASSWORD"),
		Users: []User{
			{"aries_bt_collector", "pw-1'x", "aries_writer"},
			{"aries_bt_reader", "pw-2", "aries_reader"},
		},
		Timeout: time.Minute, RetryEvery: 100 * time.Millisecond,
	}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	ctx := context.Background()
	if err := Run(ctx, cfg, log); err != nil {
		t.Fatal(err)
	}
	cfg.Users[1].Password = "pw-3"
	if err := Run(ctx, cfg, log); err != nil {
		t.Fatalf("second run: %v", err)
	}
	writer := store.New(url, "aries_bt_collector", "pw-1'x")
	if err := writer.Exec(ctx, "SELECT count() FROM aries.events"); err != nil {
		t.Fatalf("writer cannot read events: %v", err)
	}
	if err := writer.Exec(ctx, "SELECT count() FROM aries.schema_migrations"); err == nil {
		t.Fatal("writer can read tables outside its role")
	}
	if err := store.New(url, "aries_bt_reader", "pw-2").Exec(ctx, "SELECT 1"); err == nil {
		t.Fatal("old reader password still works after the second run")
	}
	if err := store.New(url, "aries_bt_reader", "pw-3").Exec(ctx, "SHOW TABLES FROM aries_metrics"); err != nil {
		t.Fatalf("reader with new password: %v", err)
	}
	admin := store.New(url, user, cfg.ClickHousePassword)
	for _, u := range cfg.Users {
		_ = admin.Exec(ctx, "DROP USER IF EXISTS "+u.Name)
	}
}
