FROM node:22-bookworm-slim
WORKDIR /app

# Offline drawing title-block reader (scripts/offline-ocr.py): Python + Pillow + Tesseract English model.
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 python3-pil tesseract-ocr tesseract-ocr-eng ca-certificates \
  && rm -rf /var/lib/apt/lists/*

RUN corepack enable && corepack prepare pnpm@10.34.9 --activate
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
RUN CI=1 pnpm install --frozen-lockfile
COPY . .
# Optional browser source-map upload to Sentry (see vite.config.ts). Railway passes service variables
# of these names as build arguments. Use a Sentry organization token, which can only upload.
ARG SENTRY_AUTH_TOKEN
ARG SENTRY_ORG
ARG SENTRY_PROJECT
RUN pnpm build

ENV NODE_ENV=production
# Dates are stored and compared in UTC; pin it so a host default can never shift them.
ENV TZ=UTC
ENV PORT=3000
# Self-hosted defaults: local password auth + disk storage on the mounted volume.
ENV LOCAL_MODE=true
ENV LOCAL_DATA_DIR=/data
EXPOSE 3000
# Starts as root only long enough to hand the mounted volume to the "node" user; see scripts/start-hosted.sh.
CMD ["sh", "scripts/start-hosted.sh"]
