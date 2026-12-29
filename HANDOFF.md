# HANDOFF · Manteka IA Extended (`martillohamer/mantekaiaextended`)

- **Repo / Ruta:** `martillohamer/mantekaiaextended` en `/home/danny/manteka-freellmapi-extended` (`main`).
- **Docker:** `manteka-freellmapi-extended` en `http://127.0.0.1:3005` (`3001/tcp`), red `searxng-nextgen-ubuntu_default` (`SEARXNG_URL=http://searvga_core:8080`).
- **Builds:** Verificados `tsc` en `server/` y `tsc -b && vite build` en `client/`.
- **Cambios:** Circuit-breaker `404/410` (30m) y `429` (5m) en `realHealth.ts`; `wakeNow()` y `/v1/batches/stream` + `BatchesPage.tsx`; latencia en éxitos, fallback `Predeterminado / Panel` y sonda inicial en `analytics.ts`/`index.ts`; latencia/presupuesto en `CommandCenterPage.tsx` y promoción en `PlaygroundPage.tsx`.
- **Arranque:** `npm run build --workspace=server && npm run build --workspace=client` y `docker compose up -d --build`.
- **Filtro `BLOCKED_MODELS` (`f1dd449`, `skynet/puerto-3005`):** `BLOCKED_MODEL_PATTERNS` e `isModelBlocked` en `router.ts` + `BLOCKED_MODELS=${BLOCKED_MODELS:-command-a,glm-4.5}` en `docker-compose.yml`; `guion` en `HTTP:200` (~5 s, sin `Command-A` / `GLM-4.5`).
