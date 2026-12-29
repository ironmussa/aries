package metaref

import (
	"crypto/aes"
	"crypto/cipher"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/url"
	"strings"
	"testing"
)

// A made-up key and ids: never a real app's.
var testKey = mustHex("000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f")

func mustHex(s string) []byte {
	b, err := hex.DecodeString(s)
	if err != nil {
		panic(err)
	}
	return b
}

// encrypt builds utm_content as Meta does: AES-256-GCM, tag appended, hex data and nonce.
func encrypt(t *testing.T, key []byte, plain string) string {
	t.Helper()
	block, err := aes.NewCipher(key)
	if err != nil {
		t.Fatal(err)
	}
	gcm, _ := cipher.NewGCM(block)
	nonce := mustHex("b7203c6a6fb633d16e9cf5c1")
	data := gcm.Seal(nil, nonce, []byte(plain), nil)
	c, _ := json.Marshal(map[string]any{"app": 1234567890, "t": 1763579400,
		"source": map[string]string{"data": hex.EncodeToString(data), "nonce": hex.EncodeToString(nonce)}})
	return string(c)
}

func referrer(content string) string {
	return "utm_source=apps.instagram.com&utm_campaign=fb4a&utm_content=" + url.QueryEscape(content)
}

const decrypted = `{"ad_id":"120299999999999","adgroup_id":"120200000000003","adgroup_name":"Video M",
"campaign_id":"120200000000002","campaign_name":"Broad BR","campaign_group_id":"120200000000001",
"campaign_group_name":"Meta Launch","account_id":"100000000000001","ad_objective_name":"APP_INSTALLS",
"is_instagram":true,"publisher_platform":"instagram","platform_position":"instagram_stories"}`

func TestDecryptMapsMetaObjectsToAttribution(t *testing.T) {
	a, err := Decrypt(referrer(encrypt(t, testKey, decrypted)), testKey)
	if err != nil {
		t.Fatal(err)
	}
	want := Attribution{Campaign: "Meta Launch", CampaignID: "120200000000001", Adgroup: "Broad BR",
		AdgroupID: "120200000000002", Creative: "Video M", CreativeID: "120200000000003"}
	if a != want {
		t.Fatalf("got %+v, want %+v", a, want)
	}
}

func TestDecryptAcceptsNumericIDsAndADoubleEncodedContent(t *testing.T) {
	c := encrypt(t, testKey, `{"adgroup_id":120200000000003,"campaign_group_name":"Meta Launch"}`)
	a, err := Decrypt(referrer(url.QueryEscape(c)), testKey)
	if err != nil {
		t.Fatal(err)
	}
	if a.CreativeID != "120200000000003" || a.Campaign != "Meta Launch" || a.AdgroupID != "" {
		t.Fatalf("got %+v", a)
	}
}

// ad_id is not the Marketing API's id of the ad: without adgroup_id there is no creative_id.
func TestDecryptNeverReportsAdID(t *testing.T) {
	a, err := Decrypt(referrer(encrypt(t, testKey, `{"ad_id":"120299999999999","adgroup_name":"Video M"}`)), testKey)
	if err != nil {
		t.Fatal(err)
	}
	if a.CreativeID != "" || a.Creative != "Video M" {
		t.Fatalf("got %+v", a)
	}
}

func TestDecryptFailures(t *testing.T) {
	good := encrypt(t, testKey, decrypted)
	other := mustHex(strings.Repeat("ab", 32))
	var c content
	_ = json.Unmarshal([]byte(good), &c)
	tampered := strings.Replace(good, c.Source.Data[:4], "ffff", 1)
	if c.Source.Data[:4] == "ffff" {
		tampered = strings.Replace(good, c.Source.Data[:4], "0000", 1)
	}
	cases := map[string]struct {
		referrer string
		key      []byte
		notMeta  bool
	}{
		"google utm":    {"utm_source=google&utm_medium=cpc&utm_campaign=launch_us&utm_content=video_a", testKey, true},
		"empty":         {"", testKey, true},
		"json, no data": {referrer(`{"source":{"nonce":"00"}}`), testKey, true},
		"wrong key":     {referrer(good), other, false},
		"tampered data": {referrer(tampered), testKey, false},
		"bad nonce":     {referrer(strings.Replace(good, "b7203c6a6fb633d16e9cf5c1", "zz", 1)), testKey, false},
		"short data":    {referrer(`{"source":{"data":"00","nonce":"b7203c6a6fb633d16e9cf5c1"}}`), testKey, false},
	}
	for name, tc := range cases {
		_, err := Decrypt(tc.referrer, tc.key)
		if err == nil || errors.Is(err, ErrNotMeta) != tc.notMeta {
			t.Errorf("%s: err %v, want notMeta=%v", name, err, tc.notMeta)
		}
		if err != nil && strings.Contains(err.Error(), hex.EncodeToString(tc.key)) {
			t.Errorf("%s: the error shows the key", name)
		}
	}
}

func TestFillOnlyTouchesCampaignFields(t *testing.T) {
	long := strings.Repeat("x", 300)
	plain := `{"adgroup_id":"120200000000003","adgroup_name":"` + long + `","campaign_group_name":"Meta Launch"}`
	props := map[string]any{"source": "play_referrer", "network": "apps.instagram.com", "campaign": "fb4a",
		"creative": "kept when too long", "referrer": referrer(encrypt(t, testKey, plain))}
	event := map[string]any{"event_name": "install_attribution", "properties": props}
	if err := Fill(event, testKey); err != nil {
		t.Fatal(err)
	}
	if props["campaign"] != "Meta Launch" || props["creative_id"] != "120200000000003" || props["creative"] != "kept when too long" {
		t.Fatalf("got %v", props)
	}
	if props["network"] != "apps.instagram.com" || props["source"] != "play_referrer" {
		t.Fatalf("network or source changed: %v", props)
	}
	if _, ok := props["account_id"]; ok {
		t.Fatal("kept a field outside the mapping")
	}
	if err := Fill(map[string]any{"event_name": "session_start", "properties": props}, testKey); !errors.Is(err, ErrNotMeta) {
		t.Fatalf("other events: %v", err)
	}
	if err := Fill(event, nil); !errors.Is(err, ErrNotMeta) {
		t.Fatalf("no key: %v", err)
	}
}

func TestParseKeys(t *testing.T) {
	hexKey := hex.EncodeToString(testKey)
	keys, err := ParseKeys(" com.example.game=" + hexKey + ", com.other.game=" + strings.ToUpper(hexKey) + ",")
	if err != nil || len(keys) != 2 || string(keys["com.other.game"]) != string(testKey) {
		t.Fatalf("got %v %v", keys, err)
	}
	if keys, err := ParseKeys(""); err != nil || len(keys) != 0 {
		t.Fatalf("empty: %v %v", keys, err)
	}
	for _, bad := range []string{"com.example.game", "=" + hexKey, "com.example.game=abcd", "com.example.game=" + hexKey + "M",
		"a=" + hexKey + ",a=" + hexKey} {
		_, err := ParseKeys(bad)
		if err == nil {
			t.Errorf("%q: no error", bad)
		} else if strings.Contains(err.Error(), hexKey) {
			t.Errorf("%q: the error shows the key", bad)
		}
	}
}
