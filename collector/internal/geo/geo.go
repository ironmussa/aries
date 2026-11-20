// Package geo derives a country code from a request. IP addresses are used only for
// the lookup and are never returned, stored or logged.
package geo

import (
	"net"
	"net/http"
	"regexp"
	"strings"

	"github.com/oschwald/maxminddb-golang/v2"
	"net/netip"
)

var countryCode = regexp.MustCompile(`^[A-Z]{2}$`)

// Resolver returns an ISO 3166-1 alpha-2 country code, or "" when unknown.
type Resolver interface {
	Country(r *http.Request) string
}

// None never resolves a country.
type None struct{}

// Country implements Resolver.
func (None) Country(*http.Request) string { return "" }

// Header trusts a country header set by an edge proxy, such as CF-IPCountry.
type Header struct{ Name string }

// Country implements Resolver.
func (h Header) Country(r *http.Request) string {
	c := strings.ToUpper(strings.TrimSpace(r.Header.Get(h.Name)))
	if countryCode.MatchString(c) {
		return c
	}
	return ""
}

// MMDB looks the client IP up in a MaxMind-format country database, such as the
// free DB-IP "IP to Country Lite" database.
type MMDB struct {
	DB *maxminddb.Reader
	// TrustForwardedFor uses the first X-Forwarded-For address, for deployments
	// behind a proxy (Railway, load balancers). Otherwise RemoteAddr is used.
	TrustForwardedFor bool
}

// OpenMMDB opens a database file.
func OpenMMDB(path string, trustForwardedFor bool) (*MMDB, error) {
	db, err := maxminddb.Open(path)
	if err != nil {
		return nil, err
	}
	return &MMDB{DB: db, TrustForwardedFor: trustForwardedFor}, nil
}

// Country implements Resolver.
func (m *MMDB) Country(r *http.Request) string {
	ip, ok := ClientIP(r, m.TrustForwardedFor)
	if !ok {
		return ""
	}
	var rec struct {
		Country struct {
			ISOCode string `maxminddb:"iso_code"`
		} `maxminddb:"country"`
	}
	if err := m.DB.Lookup(ip).Decode(&rec); err != nil {
		return ""
	}
	if countryCode.MatchString(rec.Country.ISOCode) {
		return rec.Country.ISOCode
	}
	return ""
}

// Chain tries resolvers in order.
type Chain []Resolver

// Country implements Resolver.
func (c Chain) Country(r *http.Request) string {
	for _, res := range c {
		if code := res.Country(r); code != "" {
			return code
		}
	}
	return ""
}

// ClientIP returns the client address of a request.
func ClientIP(r *http.Request, trustForwardedFor bool) (netip.Addr, bool) {
	if trustForwardedFor {
		if fwd := r.Header.Get("X-Forwarded-For"); fwd != "" {
			first := strings.TrimSpace(strings.Split(fwd, ",")[0])
			if ip, err := netip.ParseAddr(first); err == nil {
				return ip.Unmap(), true
			}
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	ip, err := netip.ParseAddr(host)
	if err != nil {
		return netip.Addr{}, false
	}
	return ip.Unmap(), true
}
