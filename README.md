# Manteka IA Extended (`martillohamer/mantekaiaextended`)

Orquestador privado de IA multimodal, búsqueda web con SearXNG, enrutamiento con resiliencia en tiempo real, batches SSE y automatización.

- **Circuit-Breaker (`RealHealthMonitor`):** Cuarentena inmediata ante `404`/`410` (30 min) y `429` (5 min), penalización exponencial y recuperación automática.
- **Command Center & Pipelines:** Etapas `search`, `stt`, `llm`, `tts`, `image`, control de latencia máx. y presupuesto, historial en SQLite, exportación Markdown/JSON y Cron/Webhooks.
- **Playground:** Pruebas multimodales con botón **Promover a pipeline** directo.
- **Batches + SSE (`/v1/batches/stream`):** Despertar inmediato (`wakeNow()`) y seguimiento en vivo.
- **Analítica:** Latencia media sobre éxitos, sonda inicial automática y atribución por clave API.

## Despliegue

`docker compose up -d --build`

- Centro de Mando: `http://localhost:3005/command-center`
- Playground: `http://localhost:3005/playground`
- OpenAPI 3.1: `http://localhost:3005/v1/openapi.json`
- SearXNG Privado: `http://localhost:8888`

Créditos: Desarrollado y mantenido por **Danny (`martillohamer`)** sobre la base open-source de MyLLM / SearXNG.
