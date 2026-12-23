// Command collector runs the Aries reference collector.
//
//	collector          serve POST /v1/batch (applies migrations first unless ARIES_AUTO_MIGRATE=false)
//	collector migrate      apply ClickHouse migrations and exit
//	collector bootstrap    migrations, one ClickHouse user per component and the S3 buckets, then exit
//	collector replay EVENT URL  send the events named EVENT rejected for schema_violation to the
//	                            collector at URL again (ARIES_CLICKHOUSE_*, ARIES_APPS), then exit
//	collector healthcheck  exit 0 when the local collector answers /healthz (for container health checks)
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/argenisleon/aries/collector/internal/apps"
	"github.com/argenisleon/aries/collector/internal/attest"
	"github.com/argenisleon/aries/collector/internal/bootstrap"
	"github.com/argenisleon/aries/collector/internal/config"
	"github.com/argenisleon/aries/collector/internal/geo"
	"github.com/argenisleon/aries/collector/internal/ingest"
	"github.com/argenisleon/aries/collector/internal/replay"
	"github.com/argenisleon/aries/collector/internal/store"
	"github.com/argenisleon/aries/collector/internal/validate"
)

func main() {
	if len(os.Args) > 1 && os.Args[1] == "healthcheck" {
		os.Exit(healthcheck())
	}
	log := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	if len(os.Args) > 1 && os.Args[1] == "bootstrap" {
		if err := runBootstrap(log); err != nil {
			log.Error("bootstrap failed", "error", err)
			os.Exit(1)
		}
		return
	}
	if len(os.Args) > 1 && os.Args[1] == "replay" {
		if err := runReplay(log, os.Args[2:]); err != nil {
			log.Error("replay failed", "error", err)
			os.Exit(1)
		}
		return
	}
	if err := run(log, os.Args[1:]); err != nil {
		log.Error("collector stopped", "error", err)
		os.Exit(1)
	}
}

// healthcheck asks the collector running in this container for /healthz.
func healthcheck() int {
	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}
	client := &http.Client{Timeout: 3 * time.Second}
	res, err := client.Get("http://127.0.0.1:" + port + "/healthz")
	if err != nil {
		return 1
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return 1
	}
	return 0
}

// runReplay sends rejected events back through a collector (see package replay).
func runReplay(log *slog.Logger, args []string) error {
	if len(args) != 2 {
		return errors.New("usage: collector replay EVENT_NAME COLLECTOR_URL")
	}
	cfg, err := config.Load(os.Getenv)
	if err != nil {
		return err
	}
	registry, err := apps.Parse(cfg.AppsJSON)
	if err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	src := store.New(cfg.ClickHouseURL, cfg.ClickHouseUser, cfg.ClickHousePassword)
	res, err := replay.Run(ctx, src, registry, &http.Client{Timeout: 60 * time.Second}, args[1], args[0])
	if err != nil {
		return err
	}
	log.Info("replay complete", "event", args[0], "found", res.Found, "accepted", res.Accepted,
		"duplicates", res.Duplicates, "rejected", res.Rejected, "reasons", res.Reasons)
	return nil
}

// runBootstrap prepares a fresh deployment: migrations, users and buckets (see package bootstrap).
func runBootstrap(log *slog.Logger) error {
	cfg, err := bootstrap.LoadConfig(os.Getenv)
	if err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	if err := bootstrap.Run(ctx, cfg, log); err != nil {
		return err
	}
	log.Info("bootstrap complete")
	return nil
}

func run(log *slog.Logger, args []string) error {
	cfg, err := config.Load(os.Getenv)
	if err != nil {
		return err
	}
	ch := store.New(cfg.ClickHouseURL, cfg.ClickHouseUser, cfg.ClickHousePassword)
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	if len(args) > 0 && args[0] == "migrate" {
		applied, err := ch.Migrate(ctx)
		log.Info("migrations applied", "versions", applied)
		return err
	}
	if len(args) > 0 {
		return fmt.Errorf("unknown command %q", args[0])
	}
	if cfg.AutoMigrate {
		applied, err := ch.Migrate(ctx)
		if err != nil {
			return fmt.Errorf("migrations (set ARIES_AUTO_MIGRATE=false if this user cannot run DDL): %w", err)
		}
		log.Info("migrations applied", "versions", applied)
	}

	registry, err := apps.Parse(cfg.AppsJSON)
	if err != nil {
		return err
	}
	verifiers := map[string]attest.Verifier{}
	for _, a := range registry.All() {
		if a.Attestation == nil {
			continue
		}
		switch a.Attestation.Type {
		case "firebase_app_check":
			if len(a.Attestation.FirebaseAppIDs) == 0 {
				log.Warn("attestation accepts tokens from every app of the Firebase project; set firebase_app_ids to limit it", "app_id", a.AppID)
			}
			verifiers[a.Key] = attest.NewFirebaseAppCheck(a.Attestation.ProjectNumber, a.Attestation.FirebaseAppIDs...)
		default:
			return fmt.Errorf("app %s: unknown attestation type %q", a.AppID, a.Attestation.Type)
		}
	}
	validator, err := validate.New()
	if err != nil {
		return err
	}
	var resolvers geo.Chain
	if cfg.GeoHeader != "" {
		resolvers = append(resolvers, geo.Header{Name: cfg.GeoHeader})
	}
	if cfg.GeoIPDB != "" {
		db, err := geo.OpenMMDB(cfg.GeoIPDB, cfg.TrustForwardedFor)
		if err != nil {
			return fmt.Errorf("ARIES_GEOIP_DB: %w", err)
		}
		resolvers = append(resolvers, db)
	}

	events := store.EventStore{C: ch}
	mux := http.NewServeMux()
	mux.Handle("/v1/batch", &ingest.Handler{
		Apps: registry, Verifiers: verifiers, Validator: validator, Store: events,
		Geo: resolvers, Now: time.Now, Log: log, MetaReferrerKeys: cfg.MetaReferrerKeys,
	})
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusOK) })
	mux.HandleFunc("GET /readyz", func(w http.ResponseWriter, r *http.Request) {
		if err := events.Ping(r.Context()); err != nil {
			http.Error(w, "clickhouse unavailable", http.StatusServiceUnavailable)
			return
		}
		w.WriteHeader(http.StatusOK)
	})

	srv := &http.Server{
		Addr:              cfg.ListenAddr,
		Handler:           mux,
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       30 * time.Second,
		WriteTimeout:      30 * time.Second,
	}
	errCh := make(chan error, 1)
	go func() { errCh <- srv.ListenAndServe() }()
	log.Info("collector listening", "addr", cfg.ListenAddr, "apps", len(registry.All()))
	select {
	case err := <-errCh:
		return err
	case <-ctx.Done():
	}
	shutdown, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdown); err != nil && !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	log.Info("collector stopped cleanly")
	return nil
}
