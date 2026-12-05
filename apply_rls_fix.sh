#!/bin/bash
# Applies drizzle/rls_comprehensive.sql to the database named by DATABASE_URL_ADMIN.
# Never hardcode the connection string here; export it in your shell first.

set -euo pipefail

: "${DATABASE_URL_ADMIN:?DATABASE_URL_ADMIN must be set to an admin Postgres connection string}"

echo "Applying comprehensive RLS policies..."
if psql "$DATABASE_URL_ADMIN" -v ON_ERROR_STOP=1 -f drizzle/rls_comprehensive.sql; then
    echo "RLS policies applied successfully."
else
    echo "Failed to apply RLS policies." >&2
    exit 1
fi
