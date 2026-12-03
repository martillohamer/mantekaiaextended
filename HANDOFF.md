# Handoff: Manteka IA Extended

## Arquitectura Actual

- **Servidor**: `server/` (Node.js, TypeScript)
- **Cliente**: `client/` (React, TypeScript)
- **Compartido**: `shared/` (Tipos y utilidades)
- **Base de Datos**: SQLite (`/app/server/data/freeapi.db`)

## Regla Crítica de Infraestructura

- **Puerto Exclusivo**: `3005` (interno `3001`) para evitar colisiones con otras instancias.

## Estado de Subsistemas

- **Router LLM**: Multi-proveedor verificado.
- **Circuit-Breaker**: `RealHealthMonitor` activo.
- **Pipelines**: Funcionales con soporte para tuberías personalizadas.
- **Batches SSE**: Operativos con `wakeNow()`.
- **Studio Multimodal**: Integrado con Director Pro y Wan2.2 Studio.
- **Director Pro**: Activo (`POST /v1/production/director` + exportación JSON Wan2.2).

## Guía Rápida

```bash
# Build y despliegue
npm run build
docker compose up -d --build

# Verificación API
curl http://localhost:3005/v1/models
node -e "fetch('http://localhost:3005/v1/production/director', { method: 'POST' }).then(res => res.json()).then(console.log)"
```

## Próximos Pasos

- Renderizado de vídeo automatizado conectado al manifiesto Wan2.2.
- Pruebas de storyboard en lote.