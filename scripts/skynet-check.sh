#!/usr/bin/env bash
set -euo pipefail

BASE_URL="${BASE_URL:-http://127.0.0.1:3005}"
OVERRIDE_FILE="${OVERRIDE_FILE:-/home/astur/mantekaiaextended/data/blocked-models-override.json}"

if [[ -z "${API_KEY:-}" ]]; then
  API_KEY="$(docker exec manteka-freellmapi-extended node -e "
    const Database = require('better-sqlite3');
    const db = new Database('/app/server/data/freeapi.db', { readonly: true });
    const row = db.prepare(\"SELECT value FROM settings WHERE key = 'unified_api_key'\").get();
    console.log(row?.value ?? '');
  " 2>/dev/null || true)"
fi

echo "== 1. Contenedores =="
docker ps --filter "name=manteka-freellmapi-extended" --filter "name=searvga_" \
  --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"

echo ""
echo "== 2. Persistencia blocked-models =="
test -f "$OVERRIDE_FILE" && cat "$OVERRIDE_FILE" || echo "Sin archivo override aún (OK si no hubo cambios)"
curl -fsS -H "Authorization: Bearer ${API_KEY}" "${BASE_URL}/api/settings/blocked-models"
echo ""

echo ""
echo "== 3. Salud SEARVGA + Tor =="
curl -fsS -H "Authorization: Bearer ${API_KEY}" "${BASE_URL}/api/health/searvga" \
  | node -e "const d = JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(JSON.stringify(d, null, 2)); if (d.status !== 'ok') process.exit(1);"
