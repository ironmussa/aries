// Package metaref decrypts the Meta Install Referrer: the campaign data Meta puts, encrypted,
// in the utm_content of the Play Install Referrer of installs from its ads.
//
// The referrer reads utm_source=apps.facebook.com (or apps.instagram.com)&utm_campaign=fb4a&
// utm_content=<JSON>, where the JSON's source holds data and nonce in hex. data is the
// AES-256-GCM ciphertext followed by its 16-byte tag, with no additional data; the key is the
// app's "Install Referrer Decryption Key" (App Dashboard > Settings > Basic > Android, 64 hex
// characters). See https://developers.facebook.com/docs/app-ads/install-referrer/ and
// https://developers.facebook.com/docs/app-ads/meta-install-referrer.
//
// The decrypted JSON uses Meta's legacy object names: the campaign group is the Marketing API
// campaign, the campaign is the ad set and the adgroup is the ad. The payload's ad_id is not that
// ad's id (the Marketing API and Insights do not know it), so it is never read. Only these
// campaign-level names and ids are kept, mapped to the install_attribution fields.
package metaref

import (
	"crypto/aes"
	"crypto/cipher"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"strings"
)

// ErrNotMeta means the referrer carries no Meta Install Referrer payload.
var ErrNotMeta = errors.New("not a Meta Install Referrer")

// maxLabel is the schema's limit for the normalized attribution fields (common.json label).
const maxLabel = 256

// Keys holds the decryption key of each app, by app_id.
type Keys map[string][]byte

// ParseKeys reads "app_id=<64 hex>[,app_id=<64 hex>...]" (ARIES_META_INSTALL_REFERRER_KEYS).
// An empty spec means no keys. The error never contains a key.
func ParseKeys(spec string) (Keys, error) {
	keys := Keys{}
	for _, part := range strings.Split(spec, ",") {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		app, hexKey, ok := strings.Cut(part, "=")
		app, hexKey = strings.TrimSpace(app), strings.TrimSpace(hexKey)
		if !ok || app == "" {
			return nil, errors.New("each entry must be app_id=<key>")
		}
		key, err := hex.DecodeString(hexKey)
		if err != nil || len(key) != 32 {
			return nil, fmt.Errorf("%s: the key must be 64 hex characters (32 bytes)", app)
		}
		if _, dup := keys[app]; dup {
			return nil, fmt.Errorf("%s: more than one key", app)
		}
		keys[app] = key
	}
	return keys, nil
}

// Attribution is what the payload says about the ad, in install_attribution terms.
type Attribution struct {
	Campaign, CampaignID, Adgroup, AdgroupID, Creative, CreativeID string
}

type content struct {
	Source struct {
		Data  string `json:"data"`
		Nonce string `json:"nonce"`
	} `json:"source"`
}

// payload reads utm_content from a referrer and returns its encrypted source, or ErrNotMeta.
func payload(referrer string) (content, error) {
	var c content
	q, _ := url.ParseQuery(strings.TrimPrefix(strings.TrimSpace(referrer), "?")) // keeps what parses
	raw := q.Get("utm_content")
	if !strings.HasPrefix(strings.TrimSpace(raw), "{") {
		// Some producers encode the JSON once more.
		if unescaped, err := url.QueryUnescape(raw); err == nil {
			raw = unescaped
		}
	}
	if !strings.HasPrefix(strings.TrimSpace(raw), "{") || json.Unmarshal([]byte(raw), &c) != nil ||
		c.Source.Data == "" || c.Source.Nonce == "" {
		return content{}, ErrNotMeta
	}
	return c, nil
}

// Decrypt returns the attribution in referrer. It returns ErrNotMeta when the referrer has no
// Meta payload, and another error when the payload does not decrypt with key.
func Decrypt(referrer string, key []byte) (Attribution, error) {
	c, err := payload(referrer)
	if err != nil {
		return Attribution{}, err
	}
	data, err := hex.DecodeString(c.Source.Data)
	if err != nil {
		return Attribution{}, errors.New("data is not hex")
	}
	nonce, err := hex.DecodeString(c.Source.Nonce)
	if err != nil {
		return Attribution{}, errors.New("nonce is not hex")
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return Attribution{}, err
	}
	gcm, err := cipher.NewGCMWithNonceSize(block, len(nonce))
	if err != nil || len(nonce) == 0 {
		return Attribution{}, errors.New("bad nonce")
	}
	if len(data) < gcm.Overhead() {
		return Attribution{}, errors.New("data is too short")
	}
	plain, err := gcm.Open(nil, nonce, data, nil)
	if err != nil {
		return Attribution{}, errors.New("does not decrypt with the app's key")
	}
	var fields map[string]any
	dec := json.NewDecoder(strings.NewReader(string(plain)))
	dec.UseNumber()
	if err := dec.Decode(&fields); err != nil {
		return Attribution{}, errors.New("decrypted data is not a JSON object")
	}
	str := func(name string) string {
		switch v := fields[name].(type) {
		case string:
			return strings.TrimSpace(v)
		case json.Number:
			return v.String()
		}
		return ""
	}
	return Attribution{
		Campaign:   str("campaign_group_name"),
		CampaignID: str("campaign_group_id"),
		Adgroup:    str("campaign_name"),
		AdgroupID:  str("campaign_id"),
		Creative:   str("adgroup_name"),
		CreativeID: str("adgroup_id"),
	}, nil
}

// Apply sets the install_attribution properties the attribution has. Values the schema would
// reject (longer than a label) are skipped, so the event stays valid.
func (a Attribution) Apply(props map[string]any) {
	for k, v := range map[string]string{
		"campaign": a.Campaign, "campaign_id": a.CampaignID,
		"adgroup": a.Adgroup, "adgroup_id": a.AdgroupID,
		"creative": a.Creative, "creative_id": a.CreativeID,
	} {
		if v != "" && len([]rune(v)) <= maxLabel {
			props[k] = v
		}
	}
}

// Fill decrypts the referrer of an install_attribution event with key and sets its campaign,
// ad set and ad fields. Other events, and events without a Meta payload, are left as they are
// (ErrNotMeta); an event whose payload does not decrypt is left as it is, with the error.
func Fill(event map[string]any, key []byte) error {
	if event["event_name"] != "install_attribution" || len(key) == 0 {
		return ErrNotMeta
	}
	props, _ := event["properties"].(map[string]any)
	referrer, _ := props["referrer"].(string)
	if referrer == "" {
		return ErrNotMeta
	}
	a, err := Decrypt(referrer, key)
	if err != nil {
		return err
	}
	a.Apply(props)
	return nil
}
