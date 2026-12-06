# Dream Tutor worker image (Render background worker).
# Build from the repo root:  docker build -f worker/Dockerfile -t dream-tutor-worker .
FROM node:22-bookworm-slim

# pdftoppm renders scanned PDF pages for OCR.
RUN apt-get update \
 && apt-get install -y --no-install-recommends poppler-utils ca-certificates \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

COPY worker ./worker
COPY library ./library
COPY syllabus ./syllabus

USER node
# SIGTERM lets in-flight jobs finish; anything cut off is reclaimed by another worker after 15 min.
STOPSIGNAL SIGTERM
CMD ["node_modules/.bin/tsx", "worker/src/main.ts"]
