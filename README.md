<div align="center">
<img src="assets/banner-manteka-extended.svg" alt="MANTEKA.EXTENDED" width="100%" />

![Estado](https://img.shields.io/badge/ESTADO-OPERATIVO-00E676?style=for-the-badge&labelColor=050806)
![Puerto](https://img.shields.io/badge/PUERTO-3005-00A846?style=for-the-badge&labelColor=050806)
![Tema](https://img.shields.io/badge/TEMA-DOOMSDAY_%2300E676-00C853?style=for-the-badge&labelColor=050806)
![Idioma](https://img.shields.io/badge/ESPA%C3%91OL-100%25-00E676?style=for-the-badge&labelColor=050806)
</div>

## Características clave

| Módulo | Especificación | Estado |
| :--- | :--- | :---: |
| Identidad | Obsidiana `#050806` + Doom Green `#00E676` | Operativo |
| Puerto | Unificado en `127.0.0.1:3005` | Operativo |
| Telemetría | 7 runners core + `runPipeline.ts` + `chat_stream_mid_error` | Verificado |
| Persistencia | SQLite `freeapi.db` en WAL (`/app/server/data`) | Operativo |
```

```

## Despliegue

`docker compose up -d --build --force-recreate` y `curl -sS http://127.0.0.1:3005/api/health`

## Roadmap

- Quota-Aware Routing
- TTFT Guard / Speculative Racing
- Auto-Prompt Adapter
- Cache Semantica
- Cockpit SSE en vivo

## TTFT Guard & Doomsday Telemetry (Doomsday Edition)

- **Speculative Racing (`server/src/services/ttftGuard.ts`):** compite en el primer chunk SSE (`attempt === 0`) cuando el candidato cumple filtros de cuota y umbral (`thresholdMs: 2500`, `maxQuotaPenalty: 200`).
- **Telemetría en `/api/health`:** expone `ttftGuard.stats` (`racesTriggered`, `winsPrimary`, `winsSecondary`, `avgSavedMs`, `lastRaceAt`).
- **Panel UI (`client/src/components/DoomsdayTelemetryPanel.tsx`):** montado en `CommandCenterPage.tsx` con estética obsidiana `#050806` y acento Doom Green `#00E676`.
