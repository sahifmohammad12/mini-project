FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
COPY backend/package*.json ./backend/
RUN npm ci && npm ci --omit=dev --prefix backend
COPY . .
RUN npm run build

FROM debian:bookworm-slim AS kubo
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY scripts/install-kubo.sh ./scripts/install-kubo.sh
RUN HCMV_KUBO_BIN=/usr/local/bin/ipfs bash scripts/install-kubo.sh

FROM python:3.12-slim-bookworm
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends libstdc++6 libgomp1 && rm -rf /var/lib/apt/lists/*
COPY --from=build /usr/local/bin/node /usr/local/bin/node
COPY --from=kubo /usr/local/bin/ipfs /usr/local/bin/ipfs
COPY scripts/start-hosted.sh ./scripts/start-hosted.sh
COPY forensic-service/requirements.txt ./forensic-service/
RUN python -m venv /opt/hcmv-venv && /opt/hcmv-venv/bin/pip install --no-cache-dir -r forensic-service/requirements.txt
COPY --from=build /app/backend ./backend
COPY --from=build /app/dist ./dist
COPY forensic-service ./forensic-service
ENV HCMV_PYTHON=/opt/hcmv-venv/bin/python HCMV_DATA_DIR=/data HCMV_DB_PATH=/data/deepfake.db HCMV_KUBO_BIN=/usr/local/bin/ipfs NODE_ENV=production
RUN useradd --create-home --uid 10001 hcmv && mkdir -p /data && chown hcmv:hcmv /data
USER hcmv
EXPOSE 4000
HEALTHCHECK --interval=30s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/api/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["bash", "scripts/start-hosted.sh"]
