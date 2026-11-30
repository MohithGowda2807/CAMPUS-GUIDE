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
        --log-bin-trust-function-creators=1 \
        --sql-mode="STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION" &

    echo "[Render Boot] Waiting for MySQL 8.0 UNIX socket to accept connections..."
    for i in $(seq 1 30); do
        if mysqladmin --socket=/var/run/mysqld/mysqld.sock -u root ping >/dev/null 2>&1; then
            echo "[Render Boot] MySQL 8.0 is online."
            break
        fi
        sleep 1
    done

    echo "[Render Boot] Configuring MySQL 8.0 TCP permissions for 127.0.0.1 and localhost..."
    mysql --socket=/var/run/mysqld/mysqld.sock -u root <<'EOSQL'
CREATE USER IF NOT EXISTS 'root'@'127.0.0.1' IDENTIFIED BY '';
ALTER USER 'root'@'127.0.0.1' IDENTIFIED BY '';
GRANT ALL PRIVILEGES ON *.* TO 'root'@'127.0.0.1' WITH GRANT OPTION;
CREATE USER IF NOT EXISTS 'root'@'%' IDENTIFIED BY '';
ALTER USER 'root'@'%' IDENTIFIED BY '';
GRANT ALL PRIVILEGES ON *.* TO 'root'@'%' WITH GRANT OPTION;
ALTER USER 'root'@'localhost' IDENTIFIED BY '';
GRANT ALL PRIVILEGES ON *.* TO 'root'@'localhost' WITH GRANT OPTION;
FLUSH PRIVILEGES;
EOSQL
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
