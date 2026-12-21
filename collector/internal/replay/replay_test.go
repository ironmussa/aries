package replay

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/argenisleon/aries/collector/internal/apps"
)

type fakeSource struct {
	rows  []map[string]any
	query string
}

func (f *fakeSource) QueryRows(_ context.Context, q string) ([]map[string]any, error) {
	f.query = q
	return f.rows, nil
}

func TestRunSendsBatchesWithTheAppKey(t *testing.T) {
	var rows []map[string]any
	for i := range 450 {
		rows = append(rows, map[string]any{"app_id": "com.example.game", "event_json": fmt.Sprintf(`{"event_id":"e%d"}`, i)})
	}
	rows = append(rows, map[string]any{"app_id": "com.other", "event_json": `{"event_id":"x"}`}, map[string]any{"app_id": "com.example.game", "event_json": "not json"})
	var batches []int
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/batch" || r.Header.Get("X-Aries-App-Key") != "k1" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		var b struct{ Events []json.RawMessage }
		_ = json.NewDecoder(r.Body).Decode(&b)
		batches = append(batches, len(b.Events))
		fmt.Fprintf(w, `{"accepted":%d,"duplicates":1,"rejected":[{"event_id":"e0","reason":"schema_violation"}]}`, len(b.Events)-2)
	}))
	defer srv.Close()
	reg, err := apps.Parse([]byte(`[{"key":"k1","app_id":"com.example.game"}]`))
	if err != nil {
		t.Fatal(err)
	}
	src := &fakeSource{rows: rows}
	res, err := Run(context.Background(), src, reg, srv.Client(), srv.URL+"/", "install_attribution")
	if err != nil {
		t.Fatal(err)
	}
	if fmt.Sprint(batches) != "[200 200 50]" {
		t.Errorf("batches %v", batches)
	}
	if res.Found != 451 || res.Accepted != 444 || res.Duplicates != 3 || res.Rejected != 3 {
		t.Errorf("result %+v", res)
	}
	if res.Reasons["unknown_app"] != 1 || res.Reasons["unparsable"] != 1 || res.Reasons["schema_violation"] != 3 {
		t.Errorf("reasons %v", res.Reasons)
	}
}

func TestQueryRejectsUnsafeNames(t *testing.T) {
	if _, err := Query("x' OR 1=1 --"); err == nil {
		t.Error("expected an error")
	}
}
