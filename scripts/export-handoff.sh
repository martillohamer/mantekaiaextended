#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
HANDOFF_DIR="${ROOT_DIR}/.handoff"
TMP_FILE="${HANDOFF_DIR}/gateway-state.json.tmp"
DST_FILE="${HANDOFF_DIR}/gateway-state.json"
TTL_SECONDS="${HANDOFF_TTL_SECONDS:-3600}"

mkdir -p "${HANDOFF_DIR}"

API_KEY="$(docker exec manteka-freellmapi-extended node -e '
  const Database = require("/app/node_modules/better-sqlite3");
  const db = new Database("/app/server/data/freeapi.db", { readonly: true, timeout: 3000 });
  const row = db.prepare("SELECT value FROM settings WHERE key = '\''unified_api_key'\''").get();
  if (row?.value) process.stdout.write(String(row.value));
' 2>/dev/null || true)"

if [[ -z "${API_KEY}" ]]; then
  echo "Error: no se pudo leer unified_api_key desde freeapi.db (BD bloqueada, contenedor caido o clave ausente)." >&2
  exit 1
fi

BLOCKED_JSON="$(curl -fsS --max-time 10 -H "Authorization: Bearer ${API_KEY}" "http://127.0.0.1:3005/api/settings/blocked-models")"
FORECAST_JSON="$(curl -fsS --max-time 10 -H "Authorization: Bearer ${API_KEY}" "http://127.0.0.1:3005/api/settings/router/forecast")"

node -e '
  const fs = require("fs");
  const blocked = JSON.parse(process.argv[1]);
  const forecast = JSON.parse(process.argv[2]);
  const ttlSeconds = Number(process.argv[3]) || 3600;
  const tmp = process.argv[4];
  const dst = process.argv[5];

  const snap = {
    sourceNode: "SKYNET",
    exportedAt: new Date().toISOString(),
    ttlSeconds,
    blockedModelsEffective: blocked.effective ?? [],
    routerForecastSummary: {
      activeQuarantines: forecast.activeQuarantines ?? [],
      forecastCount: Array.isArray(forecast.forecast) ? forecast.forecast.length : 0,
      utcHour: forecast.utcHour ?? null,
    },
    lastPrivacyReceipt: null,
  };

  fs.writeFileSync(tmp, JSON.stringify(snap, null, 2) + "\n");
  fs.renameSync(tmp, dst);
  console.log("Handoff actualizado:", dst, "(bloqueados:", snap.blockedModelsEffective.length + ")");
' "${BLOCKED_JSON}" "${FORECAST_JSON}" "${TTL_SECONDS}" "${TMP_FILE}" "${DST_FILE}"
