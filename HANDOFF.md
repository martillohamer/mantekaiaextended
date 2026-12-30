## Estado SKYNET (2026-12-30) — Base principal (T-800 en servicio técnico)

- **Rama / Commit:** `main` @ `3747c13` (incluye `f2d0970` probe parametrizado y test de `resolveAskpusulasiChain`).
- **Model Status / Catálogo:** `scripts/probe-models.sh` admite `PROBE_DB`, `PROBE_OUT` y `PROBE_BASE`; `kilo` (4 modelos `:free`) sigue keyless y `gemini-2.5-flash-lite` sigue con `enabled=1` pendiente de auditar.
- **Servicios activos:** `manteka-freellmapi-extended` (`127.0.0.1:3005`), `searvga_core` (`127.0.0.1:8889`), `searvga_ui` (`127.0.0.1:8890`), `searvga_inspector`, `searvga_tor` (`healthy`, `9150/tcp`).
- **Configuración:** `TOR_PORT=9150` fijado en `.env` y expuesto en `docker-compose.yml`; `SEARXNG_URL=http://searvga_core:8080`.
- **Bloqueo dinámico de modelos:** `GET/POST /api/settings/blocked-models` (auth `unified_api_key`), persistido en `./data/blocked-models-override.json` (fuera de git).
- **Salud SEARVGA:** `GET /api/health/searvga` -> `status: "ok"`.
- **Smoke test:** `./scripts/skynet-check.sh`.
