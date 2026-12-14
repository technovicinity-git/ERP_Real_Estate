#!/bin/sh
# PgBouncer for the runtime stack (docs/10 §9, P9-09): transaction pooling for the app's role.
# The root filesystem is read-only, so the configuration is written to /tmp at every start from
# the environment compose passes (DB_NAME, DB_USER, DB_PASSWORD, POOL_SIZE, MAX_CLIENT_CONN).
set -eu
umask 077
: "${DB_NAME:?}" "${DB_USER:?}" "${DB_PASSWORD:?}"

cat > /tmp/pgbouncer.ini <<EOF
[databases]
${DB_NAME} = host=${DB_HOST:-postgres} port=${DB_PORT:-5432} dbname=${DB_NAME}

[pgbouncer]
listen_addr = 0.0.0.0
listen_port = 6432
unix_socket_dir =
auth_type = scram-sha-256
auth_file = /tmp/userlist.txt
pool_mode = transaction
default_pool_size = ${POOL_SIZE:-40}
max_client_conn = ${MAX_CLIENT_CONN:-1000}
max_prepared_statements = 200
ignore_startup_parameters = extra_float_digits,options
server_reset_query =
logfile =
pidfile =
log_connections = 0
log_disconnections = 0
EOF

# userlist.txt quotes names and passwords; a quote inside is doubled.
quote() { printf '"%s"' "$(printf '%s' "$1" | sed 's/"/""/g')"; }
printf '%s %s\n' "$(quote "$DB_USER")" "$(quote "$DB_PASSWORD")" > /tmp/userlist.txt

exec pgbouncer /tmp/pgbouncer.ini
