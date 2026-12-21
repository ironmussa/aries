# Build a static collector binary, then copy it into a minimal non-root image.
#
# Behind a TLS-intercepting proxy, copy its CA certificate into extra-ca/ as *.crt.
FROM golang:1.24-alpine AS build
COPY extra-ca/ /tmp/extra-ca/
RUN if ls /tmp/extra-ca/*.crt >/dev/null 2>&1; then \
      cp /tmp/extra-ca/*.crt /usr/local/share/ca-certificates/ && update-ca-certificates; \
    fi
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/collector ./cmd/collector

# Country lookup: DB-IP IP to Country Lite (CC BY 4.0, https://db-ip.com), this month's
# file or last month's. Build with --build-arg GEOIP=0 to leave it out; the collector
# uses it only when ARIES_GEOIP_DB points at /geoip/country.mmdb.
ARG GEOIP=1
RUN mkdir -p /out/geoip && if [ "$GEOIP" = "1" ]; then \
      for m in $(date -u +%Y-%m) $(date -u -d "@$(( $(date -u +%s) - 2592000 ))" +%Y-%m); do \
        wget -q -O /tmp/country.mmdb.gz "https://download.db-ip.com/free/dbip-country-lite-$m.mmdb.gz" && break; \
      done && gunzip -c /tmp/country.mmdb.gz > /out/geoip/country.mmdb; \
    fi

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/collector /collector
COPY --from=build /out/geoip/ /geoip/
EXPOSE 8080
USER nonroot:nonroot
ENTRYPOINT ["/collector"]
