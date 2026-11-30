#!/usr/bin/env bash
# Restore the panel Postgres database from a dump made by backup-db.sh.
# Usage: scripts/restore-db.sh <dump.sql.gz>
set -euo pipefail

SCRIPT_DIR="$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)"
. "$SCRIPT_DIR/lib/compose-dir.sh"
# Restore destroys data on whatever database it points at, so it must be at
# least as strict as backup-db.sh about resolving COMPOSE_DIR: same function,
# same refusal to guess.
COMPOSE_DIR="$(require_compose_dir)" || exit 1
COMPOSE_ARGS=(-f "${COMPOSE_DIR}/compose.yaml")
if [ -f "${COMPOSE_DIR}/compose.override.yaml" ]; then
  COMPOSE_ARGS+=(-f "${COMPOSE_DIR}/compose.override.yaml")
fi
USER_NAME="${POSTGRES_USER:-amnezia_panel}"
DB_NAME="${POSTGRES_DB:-amnezia_panel}"
FILE="${1:?Usage: scripts/restore-db.sh <dump.sql.gz>}"

[ -f "$FILE" ] || { echo "No such file: $FILE" >&2; exit 1; }

# The names below are used as SQL identifiers of at most 63 characters.
if [[ ! "$DB_NAME" =~ ^[A-Za-z_][A-Za-z0-9_]{0,29}$ ]]; then
  echo "Unsupported database name: $DB_NAME" >&2
  exit 1
fi
STAMP="$(date -u +%Y%m%dt%H%M%Sz)"
NEW_DB="${DB_NAME}_restore_${STAMP}"
OLD_DB="${DB_NAME}_before_restore_${STAMP}"
FAILED_DB="${DB_NAME}_failed_restore_${STAMP}"

compose() { docker compose "${COMPOSE_ARGS[@]}" "$@"; }
# Runs SQL outside the panel database, which is being renamed. Never reads stdin.
admin_sql() {
  compose exec -T postgres \
    psql -X -q -v ON_ERROR_STOP=1 -U "$USER_NAME" -d postgres "$@" </dev/null
}
# Both renames commit together, so there is always exactly one live database.
swap_databases() {
  admin_sql --single-transaction \
    -c "ALTER DATABASE \"$DB_NAME\" RENAME TO \"$1\"" \
    -c "ALTER DATABASE \"$2\" RENAME TO \"$DB_NAME\""
}

# idle -> stopped (the original is live) -> swapping -> "done"
phase=idle
cleanup() {
  local status=$? swapped=0
  trap - EXIT
  set +e
  if [ "$phase" = swapping ]; then
    # Ask the server instead of trusting an exit code: the connection can drop
    # after the swap has committed.
    swapped="$(admin_sql -At -c "SELECT count(*) FROM pg_database WHERE datname = '$OLD_DB'")" || swapped=unknown
    if [ "$swapped" = 1 ]; then
      echo "Putting the original database back..." >&2
      swap_databases "$FAILED_DB" "$OLD_DB" && swapped=0
    fi
    if [ "$swapped" != 0 ]; then
      echo "ERROR: could not confirm that the original database is live." >&2
      echo "control-api and worker stay stopped. The original is named '$OLD_DB', or still '$DB_NAME'" >&2
      echo "if that does not exist. List the databases with:" >&2
      echo "  docker compose ${COMPOSE_ARGS[*]} exec postgres psql -U $USER_NAME -d postgres -l" >&2
      echo "Rename the original back to '$DB_NAME', then start control-api and worker." >&2
      exit 1
    fi
  fi
  if [ "$phase" = stopped ]; then
    # Only ever the incomplete copy; the live database was not touched.
    admin_sql -c "DROP DATABASE IF EXISTS \"$NEW_DB\"" >/dev/null 2>&1
  fi
  if [ "$phase" != idle ]; then
    echo "Starting control-api and worker..."
    if ! compose start control-api worker >/dev/null 2>&1; then
      echo "ERROR: control-api and worker could not be started; start them by hand" >&2
      [ "$status" -ne 0 ] || status=1
    fi
  fi
  exit "$status"
}
trap cleanup EXIT

echo "Stopping control-api and worker before restore..."
# Set first: a stop that fails halfway must still start both again.
phase=stopped
compose stop control-api worker

echo "Restoring ${FILE} into the new database '${NEW_DB}'. '${DB_NAME}' is not changed yet."
admin_sql -c "CREATE DATABASE \"$NEW_DB\" TEMPLATE template0"
# A clean database, so objects newer than the dump cannot block it.
# ON_ERROR_STOP so a failed restore exits non-zero instead of a false success.
gunzip -c "$FILE" \
  | compose exec -T postgres \
      psql -X -q --single-transaction -v ON_ERROR_STOP=1 -U "$USER_NAME" -d "$NEW_DB"

echo "Switching to the restored database; the original becomes '${OLD_DB}'."
phase=swapping
swap_databases "$OLD_DB" "$NEW_DB"

echo "Running the migrations of the configured image..."
compose run --rm --no-deps -T migrate </dev/null
phase="done"

echo "Restore complete."
echo "The previous database was kept as '${OLD_DB}'. Once the restore is verified, free its space with:"
echo "  docker compose ${COMPOSE_ARGS[*]} exec postgres dropdb -U ${USER_NAME} ${OLD_DB}"
echo "Next steps: after restore, reconcile nodes and check host egress mode if needed:"
echo "  amnezia-panel node-reconcile <node-id>"
echo "  amnezia-panel node-egress-adopt <node-id>"
