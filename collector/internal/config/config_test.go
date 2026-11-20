package config

import "testing"

func env(m map[string]string) func(string) string { return func(k string) string { return m[k] } }

func TestDefaultsAndPort(t *testing.T) {
	c, err := Load(env(map[string]string{"ARIES_CLICKHOUSE_URL": "http://ch:8123", "ARIES_APPS": "[]", "PORT": "9999"}))
	if err != nil {
		t.Fatal(err)
	}
	if c.ListenAddr != ":9999" || c.ClickHouseUser != "default" || !c.AutoMigrate || c.TrustForwardedFor {
		t.Fatalf("unexpected config %+v", c)
	}
}

func TestRequiredSettings(t *testing.T) {
	if _, err := Load(env(map[string]string{"ARIES_APPS": "[]"})); err == nil {
		t.Fatal("missing ClickHouse URL accepted")
	}
	if _, err := Load(env(map[string]string{"ARIES_CLICKHOUSE_URL": "http://ch:8123"})); err == nil {
		t.Fatal("missing apps accepted")
	}
	if _, err := Load(env(map[string]string{"ARIES_CLICKHOUSE_URL": "x", "ARIES_APPS": "[]", "ARIES_AUTO_MIGRATE": "maybe"})); err == nil {
		t.Fatal("invalid boolean accepted")
	}
}
