package validate

import (
	"bytes"
	"encoding/json"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const specDir = "../../../spec/v0.1"

func TestEmbeddedSchemasMatchSpec(t *testing.T) {
	src := filepath.Join(specDir, "schema")
	if _, err := os.Stat(src); err != nil {
		t.Skip("spec directory not available")
	}
	err := filepath.WalkDir(src, func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		rel, _ := filepath.Rel(src, path)
		want, _ := os.ReadFile(path)
		got, err := schemaFS.ReadFile("schemas/v0.1/" + filepath.ToSlash(rel))
		if err != nil || !bytes.Equal(got, want) {
			t.Errorf("embedded schema %s is out of date: run `go generate ./...` in collector/", rel)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}

func mustValidator(t *testing.T) *Validator {
	t.Helper()
	v, err := New()
	if err != nil {
		t.Fatal(err)
	}
	return v
}

func readEvent(t *testing.T, path string) []byte {
	t.Helper()
	var doc struct {
		Event json.RawMessage `json:"event"`
	}
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(data, &doc); err != nil {
		t.Fatal(err)
	}
	return doc.Event
}

func TestValidExamplesPass(t *testing.T) {
	v := mustValidator(t)
	files, _ := filepath.Glob(filepath.Join(specDir, "examples/valid/*.json"))
	if len(files) == 0 {
		t.Skip("no examples")
	}
	for _, f := range files {
		if r := v.Event(readEvent(t, f)); r.Reason != "" {
			t.Errorf("%s: rejected with %s (%s)", filepath.Base(f), r.Reason, r.Detail)
		}
	}
}

// applyPatch implements the add, remove and replace operations of RFC 6902.
func applyPatch(t *testing.T, doc map[string]any, ops []map[string]any) {
	t.Helper()
	for _, op := range ops {
		keys := strings.Split(op["path"].(string), "/")[1:]
		parent := doc
		for _, k := range keys[:len(keys)-1] {
			parent = parent[k].(map[string]any)
		}
		last := keys[len(keys)-1]
		switch op["op"] {
		case "remove":
			delete(parent, last)
		default:
			parent[last] = op["value"]
		}
	}
}

func TestInvalidExamplesAreRejectedWithTheRightReason(t *testing.T) {
	v := mustValidator(t)
	want := map[string]string{
		"envelope.unsupported_major":      ReasonUnsupportedVersion,
		"envelope.missing_version":        ReasonUnsupportedVersion,
		"envelope.event_id_v4":            ReasonInvalidEventID,
		"envelope.unknown_top_level":      ReasonUnknownProperty,
		"envelope.state_balance":          ReasonUnknownProperty,
		"attempt_end.misspelled_property": ReasonUnknownProperty,
		"install_attribution.unknown_key": ReasonUnknownProperty,
		"custom.oversized":                ReasonOversized,
	}
	files, _ := filepath.Glob(filepath.Join(specDir, "examples/invalid/*.json"))
	if len(files) == 0 {
		t.Skip("no examples")
	}
	for _, f := range files {
		name := strings.TrimSuffix(filepath.Base(f), ".json")
		var doc struct {
			Base  string           `json:"base"`
			Patch []map[string]any `json:"patch"`
		}
		data, _ := os.ReadFile(f)
		if err := json.Unmarshal(data, &doc); err != nil {
			t.Fatal(err)
		}
		var event map[string]any
		if err := json.Unmarshal(readEvent(t, filepath.Join(filepath.Dir(f), doc.Base)), &event); err != nil {
			t.Fatal(err)
		}
		applyPatch(t, event, doc.Patch)
		raw, _ := json.Marshal(event)
		r := v.Event(raw)
		if r.Reason == "" {
			t.Errorf("%s: accepted, want rejection", name)
			continue
		}
		expected := want[name]
		if expected == "" {
			expected = ReasonSchemaViolation
		}
		if r.Reason != expected {
			t.Errorf("%s: reason %s (%s), want %s", name, r.Reason, r.Detail, expected)
		}
	}
}
