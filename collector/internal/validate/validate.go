// Package validate checks Aries events against the embedded JSON Schemas and maps
// failures to the rejection reasons of the ingestion protocol.
package validate

//go:generate go run ./syncschemas

import (
	"bytes"
	"embed"
	"fmt"
	"io/fs"
	"regexp"
	"strings"

	"github.com/santhosh-tekuri/jsonschema/v6"
	"github.com/santhosh-tekuri/jsonschema/v6/kind"
)

//go:embed schemas
var schemaFS embed.FS

const (
	schemaBase = "https://aries-spec.invalid/v0.1/schema/"
	// MaxEventBytes is the serialized size limit of one event.
	MaxEventBytes = 16 * 1024
)

// Rejection reasons defined by the ingestion protocol.
const (
	ReasonUnsupportedVersion = "unsupported_version"
	ReasonSchemaViolation    = "schema_violation"
	ReasonUnknownProperty    = "unknown_property"
	ReasonOversized          = "oversized"
	ReasonAppMismatch        = "app_mismatch"
	ReasonConsentNotGranted  = "consent_not_granted"
	ReasonInvalidEventID     = "invalid_event_id"
)

var (
	uuidV7       = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-7[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$`)
	majorVersion = regexp.MustCompile(`^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$`)
)

// SupportedMajor is the spec major version these schemas implement.
const SupportedMajor = "0"

// Validator validates decoded events.
type Validator struct {
	schema *jsonschema.Schema
}

// New compiles the embedded schemas.
func New() (*Validator, error) {
	c := jsonschema.NewCompiler()
	c.DefaultDraft(jsonschema.Draft2020)
	err := fs.WalkDir(schemaFS, "schemas/v0.1", func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		data, err := schemaFS.ReadFile(path)
		if err != nil {
			return err
		}
		doc, err := jsonschema.UnmarshalJSON(bytes.NewReader(data))
		if err != nil {
			return fmt.Errorf("%s: %w", path, err)
		}
		return c.AddResource(schemaBase+strings.TrimPrefix(path, "schemas/v0.1/"), doc)
	})
	if err != nil {
		return nil, err
	}
	schema, err := c.Compile(schemaBase + "event.json")
	if err != nil {
		return nil, err
	}
	return &Validator{schema: schema}, nil
}

// Result is the outcome of validating one event. Reason is empty when the event is valid.
type Result struct {
	Reason string
	Detail string
}

// Event validates one raw event (its JSON bytes).
func (v *Validator) Event(raw []byte) Result {
	if len(raw) > MaxEventBytes {
		return Result{ReasonOversized, fmt.Sprintf("event is %d bytes, limit is %d", len(raw), MaxEventBytes)}
	}
	inst, err := jsonschema.UnmarshalJSON(bytes.NewReader(raw))
	if err != nil {
		return Result{ReasonSchemaViolation, "event is not valid JSON"}
	}
	obj, ok := inst.(map[string]any)
	if !ok {
		return Result{ReasonSchemaViolation, "event is not a JSON object"}
	}
	version, _ := obj["spec_version"].(string)
	if m := majorVersion.FindStringSubmatch(version); m == nil || m[1] != SupportedMajor {
		return Result{ReasonUnsupportedVersion, fmt.Sprintf("spec_version %q is not supported; this receiver supports %s.x", version, SupportedMajor)}
	}
	if id, _ := obj["event_id"].(string); !uuidV7.MatchString(id) {
		return Result{ReasonInvalidEventID, "event_id must be a UUID version 7"}
	}
	err = v.schema.Validate(inst)
	if err == nil {
		return Result{}
	}
	ve, ok := err.(*jsonschema.ValidationError)
	if !ok {
		return Result{ReasonSchemaViolation, err.Error()}
	}
	leaves := leafErrors(ve)
	for _, l := range leaves {
		if ap, ok := l.ErrorKind.(*kind.AdditionalProperties); ok {
			return Result{ReasonUnknownProperty, fmt.Sprintf("%s: unknown property %s", pointer(l.InstanceLocation), strings.Join(ap.Properties, ", "))}
		}
	}
	if len(leaves) > 0 {
		return Result{ReasonSchemaViolation, fmt.Sprintf("%s: %s", pointer(leaves[0].InstanceLocation), leaves[0].ErrorKind)}
	}
	return Result{ReasonSchemaViolation, ve.Error()}
}

func leafErrors(ve *jsonschema.ValidationError) []*jsonschema.ValidationError {
	if len(ve.Causes) == 0 {
		return []*jsonschema.ValidationError{ve}
	}
	var out []*jsonschema.ValidationError
	for _, c := range ve.Causes {
		out = append(out, leafErrors(c)...)
	}
	return out
}

func pointer(loc []string) string {
	if len(loc) == 0 {
		return "/"
	}
	return "/" + strings.Join(loc, "/")
}
