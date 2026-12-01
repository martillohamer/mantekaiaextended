# HANDOFF · SearXNG Buscador RePrivada 2 Plus (`martillohamer/mantekaiaextended`)

## Estado Actual del Proyecto (`main` @ `8a494b0`)
- **Repositorio:** `https://github.com/martillohamer/mantekaiaextended`
- **Directorio local:** `/home/danny/manteka-freellmapi-extended`
- **Despliegue Docker activo:** Contenedor `manteka-freellmapi-extended` en `http://127.0.0.1:3005` (`127.0.0.1:3005->3001/tcp`), conectado a la red externa `searxng-nextgen-ubuntu_default` (`SEARXNG_URL=http://searvga_core:8080`).
- **Tests:** 30/30 tests Vitest pasando en `server/` + build limpio de `server/` (`tsc`) y `client/` (`tsc -b && vite build`).

## Fases Completadas
1. **Fase 1 · Pipelines Multimodales + SearXNG:**
   - Motor `runPipeline.ts` con etapas `stt`, `llm`, `tts`, `image` y `search`, encadenamiento automático de entradas/salidas y recuperación parcial (`continueOnError`).
   - Módulo `runWebSearch.ts` conectado a `searvga_core` (`GET /search?format=json`) con soporte de `maxResults`, `categories`, `language` y `timeRange`.
   - 5 flujos predefinidos en `POST /v1/pipelines/run`: `search-and-synthesize`, `search-voice-brief`, `prompt-to-visual-brief`, `voice-to-reply` y `voice-brief`.
2. **Fase 2 · Ranking Dinámico y Salud Real (`RealHealthMonitor`):**
   - Telemetría en vivo en `server/src/services/realHealth.ts` con clasificación de errores (`rate_limit`, `timeout`, `server_error`, `other`), penalización exponencial, ventana de enfriamiento (`cooldownUntil`) y recuperación automática con éxitos reales.
   - Ordenamiento dinámico `applyQualityOrder` integrado en el router y expuesto en `GET /api/health` (`realHealth`).
3. **Fase 3 · Command Center UI (`client/src/pages/CommandCenterPage.tsx`):**
   - Vista `/command-center` integrada en la barra principal de MyLLM (`http://127.0.0.1:3005/command-center`).
   - Selector interactivo de los 5 pipelines, grabación directa desde micrófono del navegador (STT), filtros de búsqueda SearXNG, visor de fuentes/texto/audio/imagen por etapa y tabla de salud real con refresco cada 5 segundos.

## Próximas Fases en la Hoja de Ruta
- **Fase 4:** Enrutamiento inteligente por intención/presupuesto (`auto` / `fast` / `reasoning` / `cheap`) y streaming SSE en tiempo real para pipelines (`POST /v1/pipelines/run/stream`).
- **Fase 5:** Persistencia de historial de ejecuciones de pipelines en SQLite y reutilización de plantillas personalizadas desde el Command Center.
- **Fase 6:** Caché semántica/exacta de consultas SearXNG y respuestas LLM con TTL configurable.
- **Fase 7:** Observabilidad avanzada, exportación de métricas Prometheus/Grafana y endurecimiento de producción.
