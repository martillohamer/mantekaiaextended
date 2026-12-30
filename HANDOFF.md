## Estado SKYNET (2026-12-30) — Base principal (T-800 en servicio técnico)

- **Rama / Commit:** `main` @ `591dc54` (sincronizado con `origin/main`).
- **Servicios activos:** `manteka-freellmapi-extended` (`127.0.0.1:3005`), `searvga_core` (`127.0.0.1:8889`), `searvga_ui` (`127.0.0.1:8890`), `searvga_inspector`, `searvga_tor` (`healthy`, `9150/tcp`).
- **Configuración:** `TOR_PORT=9150` fijado en `.env` y expuesto en `docker-compose.yml`; `SEARXNG_URL=http://searvga_core:8080`.
- **Bloqueo dinámico de modelos:** `GET/POST /api/settings/blocked-models` (auth `unified_api_key`), persistido en `./data/blocked-models-override.json` (fuera de git).
- **Salud SEARVGA:** `GET /api/health/searvga` -> `status: "ok"`.
- **Smoke test:** `./scripts/skynet-check.sh`.
