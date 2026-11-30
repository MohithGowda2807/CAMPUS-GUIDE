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

    cat <<'EOSQL' > /tmp/mysql-init.sql
ALTER USER 'root'@'localhost' IDENTIFIED WITH caching_sha2_password BY '';
CREATE USER IF NOT EXISTS 'root'@'127.0.0.1' IDENTIFIED WITH caching_sha2_password BY '';
ALTER USER 'root'@'127.0.0.1' IDENTIFIED WITH caching_sha2_password BY '';
CREATE USER IF NOT EXISTS 'root'@'%' IDENTIFIED WITH caching_sha2_password BY '';
ALTER USER 'root'@'%' IDENTIFIED WITH caching_sha2_password BY '';
GRANT ALL PRIVILEGES ON *.* TO 'root'@'localhost' WITH GRANT OPTION;
GRANT ALL PRIVILEGES ON *.* TO 'root'@'127.0.0.1' WITH GRANT OPTION;
GRANT ALL PRIVILEGES ON *.* TO 'root'@'%' WITH GRANT OPTION;
FLUSH PRIVILEGES;
EOSQL
    chmod 644 /tmp/mysql-init.sql

    mysqld --user=mysql \
        --datadir=/var/lib/mysql \
        --socket=/var/run/mysqld/mysqld.sock \
        --bind-address=127.0.0.1 \
        --port=3306 \
        --init-file=/tmp/mysql-init.sql \
        --innodb-buffer-pool-size=32M \
        --performance-schema=OFF \
        --max-connections=40 \
        --skip-log-bin \
        --log-bin-trust-function-creators=1 \
        --sql-mode="STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION" &

    echo "[Render Boot] Waiting for MySQL 8.0 TCP port 3306 to accept connections..."
    for i in $(seq 1 30); do
        if mysqladmin --protocol=tcp -h 127.0.0.1 -P 3306 -u root ping >/dev/null 2>&1; then
            echo "[Render Boot] MySQL 8.0 is online and ready on 127.0.0.1:3306."
            break
        fi
        sleep 1
    done
fi

echo "[Render Boot] Checking if MySQL schema 'campusguide' is already initialized..."
NEED_SEED=1
if mysql --protocol=tcp -h "$MYSQL_HOST" -P "$MYSQL_PORT" -u "$MYSQL_USER" ${MYSQL_PASSWORD:+-p"$MYSQL_PASSWORD"} -e "USE ${MYSQL_DATABASE}; SELECT COUNT(*) FROM buildings;" >/tmp/bcount.txt 2>/dev/null; then
    BCOUNT=$(tail -n 1 /tmp/bcount.txt | tr -d '[:space:]')
    if [ -n "$BCOUNT" ] && [ "$BCOUNT" -ge 20 ] 2>/dev/null; then
        echo "[Render Boot] Existing database detected with ${BCOUNT} buildings — preserving all persistent user & faculty data (skipping destructive re-seed)."
        NEED_SEED=0
    fi
fi

if [ "$NEED_SEED" -eq 1 ]; then
    echo "[Render Boot] Provisioning 3NF schema & seeding 28 RVCE buildings, 339 faculty, and EEE 3-floor indoor GIS..."
    /opt/venv/bin/python database/setup_databases.py --seed
fi

echo "[Render Boot] Launching FastAPI + React 19 Unified Portal on port ${PORT}..."
exec /opt/venv/bin/uvicorn backend.app.main:app \
    --host 0.0.0.0 \
    --port "${PORT}" \
    --timeout-keep-alive 75 \
    --proxy-headers \
    --forwarded-allow-ips="*"
