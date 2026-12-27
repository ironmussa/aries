// Package apps holds the registry of apps allowed to send events.
package apps

import (
	"encoding/json"
	"errors"
	"fmt"
)

// App is one registered app.
type App struct {
	// Key is the public app key sent in X-Aries-App-Key or the app_key query parameter.
	Key string `json:"key"`
	// AppID must match app.app_id in every event sent with this key.
	AppID string `json:"app_id"`
	// RequireAttestation rejects requests without a valid attestation token.
	RequireAttestation bool `json:"require_attestation"`
	// Attestation configures how tokens are verified.
	Attestation *AttestationConfig `json:"attestation,omitempty"`
}

// AttestationConfig selects a verifier.
type AttestationConfig struct {
	// Type is "firebase_app_check".
	Type string `json:"type"`
	// ProjectNumber is the Firebase project number, for firebase_app_check.
	ProjectNumber string `json:"project_number"`
	// FirebaseAppIDs are the Firebase app IDs of this game ("1:<project>:android:<hash>"), for
	// firebase_app_check. Without them, a token from any app of the project is accepted.
	FirebaseAppIDs []string `json:"firebase_app_ids,omitempty"`
}

// Registry looks apps up by key.
type Registry struct {
	byKey map[string]App
}

// Parse reads a JSON array of apps.
func Parse(data []byte) (*Registry, error) {
	var list []App
	if err := json.Unmarshal(data, &list); err != nil {
		return nil, fmt.Errorf("apps: %w", err)
	}
	r := &Registry{byKey: map[string]App{}}
	for _, a := range list {
		if a.Key == "" || a.AppID == "" {
			return nil, errors.New("apps: every app needs key and app_id")
		}
		if a.RequireAttestation && a.Attestation == nil {
			return nil, fmt.Errorf("apps: %s requires attestation but has no attestation config", a.AppID)
		}
		if _, dup := r.byKey[a.Key]; dup {
			return nil, fmt.Errorf("apps: duplicate key for %s", a.AppID)
		}
		r.byKey[a.Key] = a
	}
	return r, nil
}

// Lookup returns the app registered for key.
func (r *Registry) Lookup(key string) (App, bool) {
	a, ok := r.byKey[key]
	return a, ok
}

// All returns every registered app.
func (r *Registry) All() []App {
	out := make([]App, 0, len(r.byKey))
	for _, a := range r.byKey {
		out = append(out, a)
	}
	return out
}
