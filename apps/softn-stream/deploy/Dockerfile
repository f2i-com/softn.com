FROM mcr.microsoft.com/playwright:v1.63.0-noble@sha256:eff16c30e6f3f4af0a03fa4b706120d5e9b0891c344a27d64559aff5900a4a27
WORKDIR /opt/softn
ENV NODE_ENV=production PLAYWRIGHT_BROWSERS_PATH=/ms-playwright HOME=/tmp
COPY host/package*.json ./
RUN npm ci --omit=dev --ignore-scripts --no-fund --no-audit && npm cache clean --force
COPY host/app/ ./apps/softn-stream/
COPY host/runtime/ ./packages/@softn/container/dist/runtime/
RUN mkdir -p /run/softn /opt/private
USER 1001:1001
# One instance per socket directory. Clean only an abandoned socket on restart.
ENTRYPOINT ["/bin/sh", "-ec", "if [ -S /run/softn/stream.sock ]; then unlink /run/softn/stream.sock; fi; exec node apps/softn-stream/server.mjs --socket /run/softn/stream.sock --app /opt/private/app.softn \"$@\"", "stream"]
