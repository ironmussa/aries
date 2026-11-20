package geo

import (
	"net"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/maxmind/mmdbwriter"
	"github.com/maxmind/mmdbwriter/mmdbtype"
)

func writeTestDB(t *testing.T) string {
	t.Helper()
	w, err := mmdbwriter.New(mmdbwriter.Options{DatabaseType: "Test-Country", RecordSize: 24, IncludeReservedNetworks: true})
	if err != nil {
		t.Fatal(err)
	}
	_, network, _ := net.ParseCIDR("203.0.113.0/24")
	record := mmdbtype.Map{"country": mmdbtype.Map{"iso_code": mmdbtype.String("CO")}}
	if err := w.Insert(network, record); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "test.mmdb")
	f, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := w.WriteTo(f); err != nil {
		t.Fatal(err)
	}
	_ = f.Close()
	return path
}

func TestMMDBCountryFromRemoteAddr(t *testing.T) {
	m, err := OpenMMDB(writeTestDB(t), false)
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest("POST", "/v1/batch", nil)
	req.RemoteAddr = "203.0.113.7:4444"
	if got := m.Country(req); got != "CO" {
		t.Fatalf("got %q, want CO", got)
	}
	req.RemoteAddr = "198.51.100.1:4444"
	if got := m.Country(req); got != "" {
		t.Fatalf("unknown network: got %q", got)
	}
}

func TestMMDBForwardedForOnlyWhenTrusted(t *testing.T) {
	path := writeTestDB(t)
	req := httptest.NewRequest("POST", "/v1/batch", nil)
	req.RemoteAddr = "10.0.0.2:4444"
	req.Header.Set("X-Forwarded-For", "203.0.113.9, 10.0.0.2")
	trusted, _ := OpenMMDB(path, true)
	untrusted, _ := OpenMMDB(path, false)
	if got := trusted.Country(req); got != "CO" {
		t.Fatalf("trusted proxy: got %q", got)
	}
	if got := untrusted.Country(req); got != "" {
		t.Fatalf("untrusted proxy: got %q", got)
	}
}

func TestHeaderAndChain(t *testing.T) {
	req := httptest.NewRequest("POST", "/v1/batch", nil)
	req.Header.Set("CF-IPCountry", "br")
	if got := (Header{Name: "CF-IPCountry"}).Country(req); got != "BR" {
		t.Fatalf("got %q", got)
	}
	req.Header.Set("CF-IPCountry", "XX1")
	if got := (Chain{Header{Name: "CF-IPCountry"}, None{}}).Country(req); got != "" {
		t.Fatalf("invalid header value accepted: %q", got)
	}
}
