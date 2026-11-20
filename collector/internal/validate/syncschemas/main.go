// Command syncschemas copies spec/<version>/schema into the collector so the schemas
// can be embedded in the binary. Run it with `go generate ./...` after a schema change.
package main

import (
	"io/fs"
	"log"
	"os"
	"path/filepath"
)

// moduleRoot walks up from the working directory to the directory holding go.mod.
func moduleRoot() string {
	dir, err := os.Getwd()
	if err != nil {
		log.Fatal(err)
	}
	for {
		if _, err := os.Stat(filepath.Join(dir, "go.mod")); err == nil {
			return dir
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			log.Fatal("go.mod not found")
		}
		dir = parent
	}
}

func main() {
	root := moduleRoot()
	src := filepath.Join(root, "..", "spec", "v0.1", "schema")
	dst := filepath.Join(root, "internal", "validate", "schemas", "v0.1")
	if err := os.RemoveAll(dst); err != nil {
		log.Fatal(err)
	}
	err := filepath.WalkDir(src, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(src, path)
		target := filepath.Join(dst, rel)
		if d.IsDir() {
			return os.MkdirAll(target, 0o755)
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		return os.WriteFile(target, data, 0o644)
	})
	if err != nil {
		log.Fatal(err)
	}
	log.Printf("copied %s to %s", src, dst)
}
