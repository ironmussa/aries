// Package config reads the collector configuration from environment variables.
package config

import (
	"errors"
	"fmt"
	"os"
	"strconv"

	"github.com/argenisleon/aries/collector/internal/metaref"
)

// Config is the collector configuration.
type Config struct {
	ListenAddr         string
	ClickHouseURL      string
	ClickHouseUser     string
	ClickHousePassword string
	AppsJSON           []byte
	AutoMigrate        bool
	GeoIPDB            string
	GeoHeader          string
	TrustForwardedFor  bool
	// MetaReferrerKeys are the apps' Meta Install Referrer decryption keys
	// (ARIES_META_INSTALL_REFERRER_KEYS, a deployment secret), by app_id.
	MetaReferrerKeys metaref.Keys
}

// Load reads the configuration with getenv (os.Getenv in production).
func Load(getenv func(string) string) (Config, error) {
	c := Config{
		ListenAddr:         getenv("ARIES_LISTEN_ADDR"),
		ClickHouseURL:      getenv("ARIES_CLICKHOUSE_URL"),
		ClickHouseUser:     getenv("ARIES_CLICKHOUSE_USER"),
		ClickHousePassword: getenv("ARIES_CLICKHOUSE_PASSWORD"),
		GeoIPDB:            getenv("ARIES_GEOIP_DB"),
		GeoHeader:          getenv("ARIES_GEO_HEADER"),
	}
	if c.ListenAddr == "" {
		if port := getenv("PORT"); port != "" { // set by Railway and most platforms
			c.ListenAddr = ":" + port
		} else {
			c.ListenAddr = ":8080"
		}
	}
	if c.ClickHouseURL == "" {
		return c, errors.New("ARIES_CLICKHOUSE_URL is required")
	}
	if c.ClickHouseUser == "" {
		c.ClickHouseUser = "default"
	}
	var err error
	if c.AutoMigrate, err = boolEnv(getenv, "ARIES_AUTO_MIGRATE", true); err != nil {
		return c, err
	}
	if c.TrustForwardedFor, err = boolEnv(getenv, "ARIES_TRUST_FORWARDED_FOR", false); err != nil {
		return c, err
	}
	if c.MetaReferrerKeys, err = metaref.ParseKeys(getenv("ARIES_META_INSTALL_REFERRER_KEYS")); err != nil {
		return c, fmt.Errorf("ARIES_META_INSTALL_REFERRER_KEYS: %w", err)
	}
	switch {
	case getenv("ARIES_APPS") != "":
		c.AppsJSON = []byte(getenv("ARIES_APPS"))
	case getenv("ARIES_APPS_FILE") != "":
		if c.AppsJSON, err = os.ReadFile(getenv("ARIES_APPS_FILE")); err != nil {
			return c, fmt.Errorf("ARIES_APPS_FILE: %w", err)
		}
	default:
		return c, errors.New("ARIES_APPS or ARIES_APPS_FILE is required")
	}
	return c, nil
}

func boolEnv(getenv func(string) string, name string, def bool) (bool, error) {
	v := getenv(name)
	if v == "" {
		return def, nil
	}
	b, err := strconv.ParseBool(v)
	if err != nil {
		return false, fmt.Errorf("%s: %w", name, err)
	}
	return b, nil
}
