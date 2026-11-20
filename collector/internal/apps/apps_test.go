package apps

import "testing"

func TestParse(t *testing.T) {
	r, err := Parse([]byte(`[{"key":"k1","app_id":"com.a"},{"key":"k2","app_id":"com.b","require_attestation":true,"attestation":{"type":"firebase_app_check","project_number":"1"}}]`))
	if err != nil {
		t.Fatal(err)
	}
	if a, ok := r.Lookup("k2"); !ok || a.AppID != "com.b" || !a.RequireAttestation {
		t.Fatalf("lookup: %+v %v", a, ok)
	}
	if _, ok := r.Lookup("nope"); ok {
		t.Fatal("unknown key found")
	}
}

func TestParseRejectsBadConfig(t *testing.T) {
	for _, bad := range []string{
		`not json`,
		`[{"key":"","app_id":"com.a"}]`,
		`[{"key":"k","app_id":"com.a"},{"key":"k","app_id":"com.b"}]`,
		`[{"key":"k","app_id":"com.a","require_attestation":true}]`,
	} {
		if _, err := Parse([]byte(bad)); err == nil {
			t.Errorf("accepted %s", bad)
		}
	}
}
