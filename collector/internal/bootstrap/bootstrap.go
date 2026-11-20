// Package bootstrap prepares a fresh Aries deployment in one idempotent step: it applies the
// ClickHouse migrations (tables and roles), creates one ClickHouse user per component with the
// smallest role it needs, and creates the S3 buckets. Running it again changes nothing except
// the user passwords, which it resets to the configured ones.
//
// It waits for ClickHouse and S3 to answer, so a platform can start it together with them.
package bootstrap

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/argenisleon/aries/collector/internal/store"
)

// User is a ClickHouse user created by the bootstrap.
type User struct {
	Name     string
	Password string
	Role     string
}

// Config is what the bootstrap needs. LoadConfig reads it from the environment.
type Config struct {
	ClickHouseURL      string
	ClickHouseUser     string // an admin that can run DDL and manage users
	ClickHousePassword string
	Users              []User
	S3Endpoint         string // empty: no buckets are created
	Buckets            []string
	Timeout            time.Duration // how long to wait for ClickHouse and S3
	RetryEvery         time.Duration
}

// Components and the role each one gets. The roles come from the always-applied migrations.
var components = []struct{ user, env, role string }{
	{"collector", "ARIES_COLLECTOR_CLICKHOUSE_PASSWORD", "aries_writer"},
	{"dbt", "ARIES_DBT_CLICKHOUSE_PASSWORD", "aries_transformer"},
	{"lightdash", "ARIES_LIGHTDASH_CLICKHOUSE_PASSWORD", "aries_reader"},
}

// LoadConfig reads the configuration with getenv (os.Getenv in production).
//
//	ARIES_CLICKHOUSE_URL, ARIES_CLICKHOUSE_USER (default "default"), ARIES_CLICKHOUSE_PASSWORD
//	ARIES_COLLECTOR_CLICKHOUSE_PASSWORD, ARIES_DBT_CLICKHOUSE_PASSWORD, ARIES_LIGHTDASH_CLICKHOUSE_PASSWORD
//	ARIES_S3_ENDPOINT (optional), ARIES_S3_BUCKETS (default "lightdash backups")
//	ARIES_BOOTSTRAP_TIMEOUT (default 10m)
func LoadConfig(getenv func(string) string) (Config, error) {
	c := Config{
		ClickHouseURL:      getenv("ARIES_CLICKHOUSE_URL"),
		ClickHouseUser:     getenv("ARIES_CLICKHOUSE_USER"),
		ClickHousePassword: getenv("ARIES_CLICKHOUSE_PASSWORD"),
		S3Endpoint:         strings.TrimRight(getenv("ARIES_S3_ENDPOINT"), "/"),
		Timeout:            10 * time.Minute,
		RetryEvery:         3 * time.Second,
	}
	if c.ClickHouseURL == "" {
		return c, errors.New("ARIES_CLICKHOUSE_URL is required")
	}
	if c.ClickHouseUser == "" {
		c.ClickHouseUser = "default"
	}
	for _, comp := range components {
		pw := getenv(comp.env)
		if pw == "" {
			return c, fmt.Errorf("%s is required", comp.env)
		}
		c.Users = append(c.Users, User{Name: comp.user, Password: pw, Role: comp.role})
	}
	buckets := getenv("ARIES_S3_BUCKETS")
	if buckets == "" {
		buckets = "lightdash backups"
	}
	if c.S3Endpoint != "" {
		c.Buckets = strings.Fields(buckets)
	}
	if v := getenv("ARIES_BOOTSTRAP_TIMEOUT"); v != "" {
		d, err := time.ParseDuration(v)
		if err != nil {
			return c, fmt.Errorf("ARIES_BOOTSTRAP_TIMEOUT: %w", err)
		}
		c.Timeout = d
	}
	return c, nil
}

// Run applies the migrations, creates the users and creates the buckets.
func Run(ctx context.Context, cfg Config, log *slog.Logger) error {
	ctx, cancel := context.WithTimeout(ctx, cfg.Timeout)
	defer cancel()

	ch := store.New(cfg.ClickHouseURL, cfg.ClickHouseUser, cfg.ClickHousePassword)
	if err := retry(ctx, cfg.RetryEvery, func() error { return ch.Exec(ctx, "SELECT 1") }); err != nil {
		return fmt.Errorf("clickhouse did not answer: %w", err)
	}
	applied, err := ch.Migrate(ctx)
	if err != nil {
		return err
	}
	log.Info("migrations applied", "versions", applied)

	for _, u := range cfg.Users {
		for _, s := range UserStatements(u) {
			if err := ch.Exec(ctx, s); err != nil {
				// The statement holds the password: report the user, not the statement.
				return fmt.Errorf("user %s: %w", u.Name, err)
			}
		}
		log.Info("user ready", "user", u.Name, "role", u.Role)
	}

	client := &http.Client{Timeout: 10 * time.Second}
	for _, b := range cfg.Buckets {
		if err := retry(ctx, cfg.RetryEvery, func() error { return createBucket(ctx, client, cfg.S3Endpoint, b) }); err != nil {
			return fmt.Errorf("bucket %s: %w", b, err)
		}
		log.Info("bucket ready", "bucket", b)
	}
	return nil
}

// UserStatements creates the user if needed, resets its password and gives it exactly one role.
func UserStatements(u User) []string {
	pw := quote(u.Password)
	return []string{
		fmt.Sprintf("CREATE USER IF NOT EXISTS %s IDENTIFIED BY %s", u.Name, pw),
		fmt.Sprintf("ALTER USER %s IDENTIFIED BY %s", u.Name, pw),
		fmt.Sprintf("GRANT %s TO %s", u.Role, u.Name),
		fmt.Sprintf("SET DEFAULT ROLE %s TO %s", u.Role, u.Name),
	}
}

// quote returns s as a ClickHouse string literal.
func quote(s string) string {
	return "'" + strings.NewReplacer(`\`, `\\`, `'`, `\'`).Replace(s) + "'"
}

// createBucket creates a bucket through the S3 API without credentials. It is meant for storage
// that is reachable only on a private network and accepts anonymous requests, such as the
// SeaweedFS service of the Railway template. An existing bucket counts as success.
func createBucket(ctx context.Context, client *http.Client, endpoint, bucket string) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, endpoint+"/"+bucket, nil)
	if err != nil {
		return err
	}
	res, err := client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode == http.StatusOK || res.StatusCode == http.StatusConflict {
		return nil
	}
	return fmt.Errorf("s3: status %d", res.StatusCode)
}

// retry calls f until it succeeds or ctx ends, and returns the last error.
func retry(ctx context.Context, every time.Duration, f func() error) error {
	for {
		err := f()
		if err == nil {
			return nil
		}
		select {
		case <-ctx.Done():
			return err
		case <-time.After(every):
		}
	}
}
