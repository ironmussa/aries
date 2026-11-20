# Aries MCP server. Build from the repository root (it uses the workspace lockfile):
#   docker build -f mcp/Dockerfile -t aries-mcp .
FROM node:22-slim AS build
# Behind a TLS-intercepting proxy, copy its CA certificate into mcp/extra-ca/ as *.crt.
COPY mcp/extra-ca/ /tmp/extra-ca/
RUN if ls /tmp/extra-ca/*.crt >/dev/null 2>&1; then \
      cat /tmp/extra-ca/*.crt >> /tmp/extra-ca.pem; \
    fi
ENV NODE_EXTRA_CA_CERTS=/tmp/extra-ca.pem
WORKDIR /src
COPY package.json package-lock.json ./
COPY spec/package.json spec/
COPY sdk/typescript/package.json sdk/typescript/
COPY bridge/capacitor/package.json bridge/capacitor/
COPY mcp/package.json mcp/
RUN npm ci --workspace mcp --no-audit --no-fund
COPY mcp/ mcp/
RUN npm run build --workspace mcp && npm prune --omit=dev --workspace mcp

FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /src/node_modules ./node_modules
COPY --from=build /src/mcp/dist ./dist
COPY --from=build /src/mcp/package.json ./
USER node
EXPOSE 8080
CMD ["node", "dist/main.js", "--http"]
