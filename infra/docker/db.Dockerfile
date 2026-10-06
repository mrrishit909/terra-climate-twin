# Postgres 16 with PostGIS 3 (the official postgis image is amd64-only; this builds natively on arm64 too).
FROM postgres:16-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends postgresql-16-postgis-3 && rm -rf /var/lib/apt/lists/*
