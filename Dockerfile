# =============================================================================
# RVCE Campus Navigator — Multi-Stage Render Cloud Dockerfile
# Stage 1: Build React 19 + TypeScript + Vite Web Portal (frontend/dist)
# Stage 2: Ubuntu 24.04 + Oracle MySQL 8.0 (tuned for 512MB RAM) + FastAPI
# =============================================================================

FROM node:22-alpine AS frontend-builder
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm install --no-audit --no-fund
COPY frontend/ ./
RUN npx vite build

FROM ubuntu:24.04
ENV DEBIAN_FRONTEND=noninteractive
ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1

# Install Python 3.12 and official Oracle MySQL 8.0 Server
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    python3-pip \
    python3-venv \
    mysql-server \
    ca-certificates \
    curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Create Python virtual environment and install backend dependencies
COPY backend/requirements.txt ./backend/requirements.txt
RUN python3 -m venv /opt/venv \
    && /opt/venv/bin/pip install --no-cache-dir --upgrade pip \
    && /opt/venv/bin/pip install --no-cache-dir -r backend/requirements.txt

ENV PATH="/opt/venv/bin:$PATH"

# Copy backend, database schemas/seeds, and pre-built frontend SPA
COPY backend/ ./backend/
COPY database/ ./database/
COPY .env.example ./.env.example
COPY --from=frontend-builder /app/frontend/dist ./frontend/dist
COPY docker-entrypoint.sh /app/docker-entrypoint.sh

RUN sed -i 's/\r$//' /app/docker-entrypoint.sh && chmod +x /app/docker-entrypoint.sh

EXPOSE 10000

CMD ["/app/docker-entrypoint.sh"]
