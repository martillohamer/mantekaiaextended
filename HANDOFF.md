# HANDOFF · Manteka IA Extended (`martillohamer/mantekaiaextended`)

- **Repo / Ruta:** `martillohamer/mantekaiaextended` en `/home/danny/manteka-freellmapi-extended` (`main`).
- **Docker:** `manteka-freellmapi-extended` en `http://127.0.0.1:3005` (`3001/tcp`), red `searxng-nextgen-ubuntu_default` (`SEARXNG_URL=http://searvga_core:8080`).
- **Builds:** Verificados `tsc` en `server/` y `tsc -b && vite build` en `client/`.
- **Cambios:** Circuit-breaker `404/410` (30m) y `429` (5m) en `realHealth.ts`; `wakeNow()` y `/v1/batches/stream` + `BatchesPage.tsx`; latencia en éxitos, fallback `Predeterminado / Panel` y sonda inicial en `analytics.ts`/`index.ts`; latencia/presupuesto en `CommandCenterPage.tsx` y promoción en `PlaygroundPage.tsx`.
- **Arranque:** `npm run build --workspace=server && npm run build --workspace=client` y `docker compose up -d --build`.
