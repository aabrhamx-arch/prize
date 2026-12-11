# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim AS frontend
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY index.html vite.config.js ./
COPY src ./src
COPY public ./public
RUN npm run build

FROM python:3.12-slim-bookworm AS runtime
WORKDIR /app
ENV PYTHONUNBUFFERED=1 \
    NODE_ENV=production \
    DEV_MODE=false \
    DATA_DIR=/app/data \
    DATABASE_PATH=/app/data/ab-prize.sqlite \
    PORT=10000
RUN useradd --system --uid 10001 --create-home appuser \
    && mkdir -p /app/data/proofs \
    && chown -R appuser:appuser /app
COPY requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt
COPY --chown=appuser:appuser server ./server
COPY --from=frontend --chown=appuser:appuser /app/dist ./dist
USER appuser
EXPOSE 10000
CMD ["sh", "-c", "exec gunicorn --bind 0.0.0.0:${PORT} --workers 1 --threads 8 server.app:app"]
