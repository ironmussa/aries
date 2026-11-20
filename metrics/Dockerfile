# The metrics job: dbt (ClickHouse and DuckDB adapters) plus the Lightdash CLI, which
# publishes the metric definitions to Lightdash after each refresh.
#
# Behind a TLS-intercepting proxy, pass its CA as a build secret:
#   docker build --secret id=extra_ca,src=/path/to/ca.crt .
FROM node:24-slim AS node

FROM python:3.12-slim
RUN --mount=type=secret,id=extra_ca,required=false \
    if [ -s /run/secrets/extra_ca ]; then \
      cp /run/secrets/extra_ca /usr/local/share/ca-certificates/extra.crt && update-ca-certificates; \
    fi
ENV PIP_CERT=/etc/ssl/certs/ca-certificates.crt \
    NODE_EXTRA_CA_CERTS=/etc/ssl/certs/ca-certificates.crt \
    PIP_NO_CACHE_DIR=1 \
    PYTHONDONTWRITEBYTECODE=1
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s /usr/local/lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
 && npm install -g --no-audit --no-fund @lightdash/cli@3.350.1 \
 && npm cache clean --force

WORKDIR /app
COPY requirements.txt .
RUN pip install -r requirements.txt
COPY . .
RUN rm -rf .venv target logs *.duckdb && useradd --create-home aries && chown -R aries /app
USER aries
ENV ARIES_DBT_TARGET=clickhouse \
    NODE_OPTIONS="--require /app/docker/block-telemetry.cjs"
ENTRYPOINT ["/app/docker/run.sh"]
CMD ["loop"]
