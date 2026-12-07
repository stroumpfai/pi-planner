# ── Stage 1: Build React/Vite frontend ────────────────────────────────────────
FROM node:24-alpine AS frontend
WORKDIR /build
COPY frontend/package*.json ./
RUN npm ci --quiet
COPY frontend/ ./
RUN npm run build

# ── Stage 2: Production image ──────────────────────────────────────────────────
FROM python:3.12-slim

ARG APP_VERSION=1.15.0
LABEL version="${APP_VERSION}"
ENV APP_VERSION=${APP_VERSION}

WORKDIR /app

# Install Python dependencies (separate layer for cache efficiency), held to the
# versions CI tested — see scripts/pylock.sh
COPY backend/requirements-lock.txt /tmp/requirements-lock.txt
RUN pip install --no-cache-dir -c /tmp/requirements-lock.txt \
    "fastapi>=0.138.1" \
    "uvicorn>=0.49.0" \
    "sqlalchemy[asyncio]>=2.0.51" \
    "alembic>=1.18.5" \
    "aiosqlite>=0.22.1" \
    "pydantic>=2.13.4" \
    "pydantic-settings>=2.14.2" \
    "python-multipart>=0.0.32" \
    "argon2-cffi>=25.1.0" \
    "itsdangerous>=2.2.0" \
    "pyjwt>=2.15.0" \
    "python-dotenv>=1.2.2" \
    "pillow>=13.0.0" \
    "reportlab>=4.2" \
    "icalendar>=6.0"

# Copy backend source and migrations
COPY backend/app/ ./app/
COPY backend/migrations/ ./migrations/
COPY backend/alembic.ini ./

# Release notes shown in the app, read at runtime — see RELEASE_NOTES_FILE below
# --chmod: the app runs unprivileged, and COPY would keep a 0600 mode from the host.
# docs/ is made first: COPY would create it with the same 644, and a directory
# without x cannot be entered.
RUN mkdir docs
COPY --chmod=644 docs/RELEASE-NOTES.md ./docs/RELEASE-NOTES.md

# Copy built frontend into the location expected by main.py
COPY --from=frontend /build/dist/ ./static/

# Copied before USER: once unprivileged, the build cannot change a root-owned file.
COPY --chmod=755 backend/docker-entrypoint.sh /docker-entrypoint.sh

# Run as an unprivileged user; /data must be writable by it
RUN useradd --system --uid 10001 --no-create-home app && mkdir -p /data && chown app /data
VOLUME /data
USER 10001

# Runtime configuration — override these when running the container.
# SECRET_KEY has no default on purpose: the app refuses to start without one.
ENV DATABASE_URL=sqlite+aiosqlite:////data/db.sqlite \
    ALLOWED_ORIGINS=http://localhost:8000 \
    USERS_FILE=/config/users.json \
    RELEASE_NOTES_FILE=/app/docs/RELEASE-NOTES.md \
    PYTHONUNBUFFERED=1

EXPOSE 8000

ENTRYPOINT ["/docker-entrypoint.sh"]
