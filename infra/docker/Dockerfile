# One image for the web app, the realtime service, the worker and the one-shot database init.
# The command (in compose.prod.yml) picks which one runs. Built on the server:
#   docker compose -f infra/docker/compose.prod.yml --env-file infra/deploy/.env.production build
FROM node:24-bookworm-slim

ENV NODE_ENV=production \
    PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    # The desktop app's Electron binary isn't needed on a server.
    ELECTRON_SKIP_BINARY_DOWNLOAD=1 \
    NEXT_TELEMETRY_DISABLED=1

RUN corepack enable && corepack prepare pnpm@12.18.0 --activate \
 && apt-get update && apt-get install -y --no-install-recommends ca-certificates tini ffmpeg \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Dependencies first, so code changes don't reinstall everything.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json tsconfig.base.json ./
COPY apps/web/package.json apps/web/
COPY apps/worker/package.json apps/worker/
COPY apps/realtime/package.json apps/realtime/
COPY apps/desktop/package.json apps/desktop/
COPY packages ./packages-manifests
RUN mkdir -p packages && for d in packages-manifests/*/; do \
      n=$(basename "$d"); mkdir -p "packages/$n"; cp "$d/package.json" "packages/$n/"; \
    done && rm -rf packages-manifests
COPY tests/package.json tests/
COPY evals/package.json evals/
RUN pnpm install --frozen-lockfile --prod=false

# The code, then the web build. NEXT_PUBLIC_* values are fixed at build time.
COPY . .
ARG NEXT_PUBLIC_CONTACT_EMAIL=""
ENV NEXT_PUBLIC_CONTACT_EMAIL=$NEXT_PUBLIC_CONTACT_EMAIL
# The build cache is only for rebuilds on this machine; leaving it out keeps the image small.
RUN pnpm --filter @ii/web build && rm -rf /app/apps/web/.next/cache /root/.cache \n && chown -R node:node /app/apps/web/.next

USER node
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["pnpm", "--filter", "@ii/web", "start"]
