// Package store talks to ClickHouse over its HTTP interface and owns the schema migrations.
package store

import (
	"bufio"
	"bytes"
	"context"
	"embed"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"time"
)

//go:embed migrations/*.sql migrations/always/*.sql
var migrationFiles embed.FS

// Client is a minimal ClickHouse HTTP client.
type Client struct {
	BaseURL  string // for example http://localhost:8123
	User     string
	Password string
	HTTP     *http.Client
}

// New returns a client with a sensible timeout.
func New(baseURL, user, password string) *Client {
	return &Client{BaseURL: strings.TrimRight(baseURL, "/"), User: user, Password: password, HTTP: &http.Client{Timeout: 30 * time.Second}}
}

// Error is returned when ClickHouse answers with a non-200 status.
type Error struct {
	Status int
	Body   string
}

func (e *Error) Error() string {
	return fmt.Sprintf("clickhouse: status %d: %s", e.Status, strings.TrimSpace(e.Body))
}

func (c *Client) do(ctx context.Context, query string, settings map[string]string, body io.Reader) ([]byte, error) {
	params := url.Values{}
	for k, v := range settings {
		params.Set(k, v)
	}
	var reqBody io.Reader = strings.NewReader(query)
	if body != nil {
		params.Set("query", query)
		reqBody = body
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.BaseURL+"/?"+params.Encode(), reqBody)
	if err != nil {
		return nil, err
	}
	if c.User != "" {
		req.SetBasicAuth(c.User, c.Password)
	}
	res, err := c.HTTP.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	out, err := io.ReadAll(res.Body)
	if err != nil {
		return nil, err
	}
	if res.StatusCode != http.StatusOK {
		return nil, &Error{Status: res.StatusCode, Body: string(out)}
	}
	return out, nil
}

// Exec runs one statement.
func (c *Client) Exec(ctx context.Context, statement string) error {
	_, err := c.do(ctx, statement, nil, nil)
	return err
}

// QueryRows runs a SELECT and decodes each JSONEachRow line into a map.
func (c *Client) QueryRows(ctx context.Context, query string) ([]map[string]any, error) {
	return c.queryWithParams(ctx, query, nil)
}

// queryWithParams runs a SELECT with query parameters (param_<name> values).
func (c *Client) queryWithParams(ctx context.Context, query string, params url.Values) ([]map[string]any, error) {
	settings := map[string]string{}
	for k := range params {
		settings[k] = params.Get(k)
	}
	out, err := c.do(ctx, query+" FORMAT JSONEachRow", settings, nil)
	if err != nil {
		return nil, err
	}
	var rows []map[string]any
	sc := bufio.NewScanner(bytes.NewReader(out))
	sc.Buffer(make([]byte, 1024*1024), 64*1024*1024)
	for sc.Scan() {
		if len(sc.Bytes()) == 0 {
			continue
		}
		row := map[string]any{}
		if err := json.Unmarshal(sc.Bytes(), &row); err != nil {
			return nil, err
		}
		rows = append(rows, row)
	}
	return rows, sc.Err()
}

// InsertJSONEachRow inserts rows with an asynchronous insert and waits for it to be written.
func (c *Client) InsertJSONEachRow(ctx context.Context, table string, rows [][]byte) error {
	if len(rows) == 0 {
		return nil
	}
	var buf bytes.Buffer
	for _, r := range rows {
		buf.Write(r)
		buf.WriteByte('\n')
	}
	_, err := c.do(ctx, "INSERT INTO "+table+" FORMAT JSONEachRow", map[string]string{
		"async_insert":           "1",
		"wait_for_async_insert":  "1",
		"date_time_input_format": "best_effort",
	}, &buf)
	return err
}

// Migration is one versioned SQL file.
type Migration struct {
	Version    int
	Name       string
	Statements []string
}

// Migrations returns the embedded migrations in version order.
func Migrations() ([]Migration, error) {
	entries, err := migrationFiles.ReadDir("migrations")
	if err != nil {
		return nil, err
	}
	var out []Migration
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		name := e.Name()
		version, err := strconv.Atoi(strings.SplitN(name, "_", 2)[0])
		if err != nil {
			return nil, fmt.Errorf("migration %s: name must start with a number", name)
		}
		raw, err := migrationFiles.ReadFile("migrations/" + name)
		if err != nil {
			return nil, err
		}
		out = append(out, Migration{Version: version, Name: name, Statements: splitStatements(string(raw))})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Version < out[j].Version })
	return out, nil
}

// AlwaysMigrations returns idempotent statements applied on every Migrate run, such as
// roles and grants, which backups do not contain.
func AlwaysMigrations() ([]Migration, error) {
	entries, err := migrationFiles.ReadDir("migrations/always")
	if err != nil {
		return nil, err
	}
	var out []Migration
	for _, e := range entries {
		raw, err := migrationFiles.ReadFile("migrations/always/" + e.Name())
		if err != nil {
			return nil, err
		}
		out = append(out, Migration{Name: e.Name(), Statements: splitStatements(string(raw))})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out, nil
}

// splitStatements splits a SQL file on semicolons at the end of a line and drops comments.
func splitStatements(sql string) []string {
	var lines []string
	for _, line := range strings.Split(sql, "\n") {
		if strings.HasPrefix(strings.TrimSpace(line), "--") {
			continue
		}
		lines = append(lines, line)
	}
	var out []string
	for _, part := range strings.Split(strings.Join(lines, "\n"), ";\n") {
		if s := strings.TrimSpace(strings.TrimSuffix(strings.TrimSpace(part), ";")); s != "" {
			out = append(out, s)
		}
	}
	return out
}

// Migrate applies every versioned migration not yet recorded in aries.schema_migrations,
// then the always-applied ones, and returns the versions it applied.
func (c *Client) Migrate(ctx context.Context) ([]int, error) {
	if err := c.Exec(ctx, "CREATE DATABASE IF NOT EXISTS aries"); err != nil {
		return nil, err
	}
	if err := c.Exec(ctx, `CREATE TABLE IF NOT EXISTS aries.schema_migrations
		(version UInt32, name String, applied_at DateTime DEFAULT now())
		ENGINE = MergeTree ORDER BY version`); err != nil {
		return nil, err
	}
	rows, err := c.QueryRows(ctx, "SELECT version FROM aries.schema_migrations")
	if err != nil {
		return nil, err
	}
	done := map[int]bool{}
	for _, r := range rows {
		if v, ok := r["version"].(float64); ok {
			done[int(v)] = true
		}
	}
	migrations, err := Migrations()
	if err != nil {
		return nil, err
	}
	var applied []int
	for _, m := range migrations {
		if done[m.Version] {
			continue
		}
		for _, s := range m.Statements {
			if err := c.Exec(ctx, s); err != nil {
				return applied, fmt.Errorf("migration %s: %w", m.Name, err)
			}
		}
		record := fmt.Sprintf("INSERT INTO aries.schema_migrations (version, name) VALUES (%d, '%s')", m.Version, strings.ReplaceAll(m.Name, "'", ""))
		if err := c.Exec(ctx, record); err != nil {
			return applied, err
		}
		applied = append(applied, m.Version)
	}
	always, err := AlwaysMigrations()
	if err != nil {
		return applied, err
	}
	for _, m := range always {
		for _, s := range m.Statements {
			if err := c.Exec(ctx, s); err != nil {
				return applied, fmt.Errorf("migration always/%s: %w", m.Name, err)
			}
		}
	}
	return applied, nil
}
