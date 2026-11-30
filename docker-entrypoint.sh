#!/usr/bin/env bash
set -e

export MYSQL_HOST="${MYSQL_HOST:-127.0.0.1}"
export MYSQL_PORT="${MYSQL_PORT:-3306}"
export MYSQL_USER="${MYSQL_USER:-root}"
export MYSQL_PASSWORD="${MYSQL_PASSWORD:-}"
export MYSQL_DATABASE="${MYSQL_DATABASE:-campusguide}"
export PORT="${PORT:-10000}"

# If MYSQL_HOST is local (default on Render zero-external-DB deployment), start embedded MySQL 8.0 daemon
if [ "$MYSQL_HOST" = "127.0.0.1" ] || [ "$MYSQL_HOST" = "localhost" ]; then
    echo "[Render Boot] Starting embedded low-memory MySQL 8.0 server..."
    mkdir -p /var/run/mysqld /var/lib/mysql
    chown -R mysql:mysql /var/run/mysqld /var/lib/mysql

    if [ ! -d "/var/lib/mysql/mysql" ]; then
        mysqld --initialize-insecure --user=mysql --datadir=/var/lib/mysql
    fi

    mysqld --user=mysql \
        --datadir=/var/lib/mysql \
        --socket=/var/run/mysqld/mysqld.sock \
        --bind-address=127.0.0.1 \
        --port=3306 \
        --innodb-buffer-pool-size=32M \
        --performance-schema=OFF \
        --max-connections=40 \
        --skip-log-bin \
        --skip-name-resolve &

    echo "[Render Boot] Waiting for MySQL 8.0 socket to accept connections..."
    for i in $(seq 1 30); do
        if mysqladmin --protocol=tcp -h 127.0.0.1 -P 3306 -u root ping >/dev/null 2>&1; then
            echo "[Render Boot] MySQL 8.0 is online."
            break
        fi
        sleep 1
    done

    mysql --protocol=tcp -h 127.0.0.1 -P 3306 -u root -e "ALTER USER 'root'@'localhost' IDENTIFIED WITH mysql_native_password BY ''; ALTER USER 'root'@'127.0.0.1' IDENTIFIED WITH mysql_native_password BY ''; FLUSH PRIVILEGES;" >/dev/null 2>&1 || true
fi

echo "[Render Boot] Provisioning 3NF schema & seeding 28 RVCE buildings, 339 faculty, and EEE 3-floor indoor GIS..."
/opt/venv/bin/python database/setup_databases.py --seed

echo "[Render Boot] Launching FastAPI + React 19 Unified Portal on port ${PORT}..."
exec /opt/venv/bin/uvicorn backend.app.main:app \
    --host 0.0.0.0 \
    --port "${PORT}" \
    --timeout-keep-alive 75 \
    --proxy-headers \
    --forwarded-allow-ips="*"
