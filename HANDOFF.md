# HANDOFF.md — manteka-freellmapi-extended

## 1. Estado actual del repositorio
- **Repositorio**: `martillohamer/mantekaiaextended` (directorio local: `/home/danny/manteka-freellmapi-extended`).
- **Rama activa**: `main` sincronizada tras mergear la **PR #3** (`test(qualityRank): cover self-healing order and recovery in applyQualityOrder`, commit `a2741fe`) y eliminar la rama `test/self-healing-order`.
- **Compilación y tests**:
  - `npm run build -w server` (`tsc`) compila sin errores.
  - Batería verificada en `server` (27 pruebas en 4 archivos):
    - `src/__tests__/lib/self-healing-order.test.ts` (3 tests: prioridad base sin penalizaciones, degradación en `fallback_config` al acumular fallos en `realHealthMonitor` y recuperación tras racha de éxitos con base en memoria `better-sqlite3`).
    - `src/__tests__/realHealth.test.ts` (3 tests).
    - `src/__tests__/lib/quality-rank.test.ts` (18 tests).
    - `src/__tests__/integration/pipeline.test.ts` (3 tests).

## 2. Qué se ha construido y verificado
- **Reordenación dinámica con auto-curación (`applyQualityOrder`)**: en `server/src/lib/qualityRank.ts`, combina métricas de catálogo (`qualityScore`), estadísticas históricas y penalizaciones en tiempo real de `realHealthMonitor.getPenalty(platform, modelId)` antes de ordenar y aplicar `diversify()` para actualizar `priority` en `fallback_config`.
- **Telemetría y decaimiento (`RealHealthMonitor`)**: en `server/src/services/realHealth.ts`, registra éxitos, fallos categorizados (`rate_limit`, `timeout`, `server_error`, `other`), ventanas de *cooldown* y recuperación progresiva por tiempo y rachas de éxitos.
- **Pruebas de auto-curación**: `server/src/__tests__/lib/self-healing-order.test.ts` valida de forma aislada en `:memory:` el ciclo completo de ordenación, penalización y recuperación sin contaminar la base de datos de producción.

## 3. Pendiente y siguientes pasos recomendados
1. **Revisar encadenamiento y errores en pipelines**: inspeccionar `runPipeline.ts` y rutas/controladores de `pipelines.ts` para comprobar cómo se encadenan pasos multimodales, cómo se reporta la telemetría a `realHealthMonitor` y qué ocurre ante fallos parciales.
2. **API pública de reseteo en `RealHealthMonitor`**: valorar añadir un método limpio (p. ej. `reset()` o `clear()`) en `RealHealthMonitor` si se quiere evitar limpiar el `Map` interno en pruebas o endpoints de mantenimiento.
3. **Pruebas de humo en vivo**: arrancar el servidor y comprobar endpoints clave (como `/health` y `/v1/pipelines/run`) con peticiones reales.
4. **Flujo de trabajo en Git**: abrir siempre rama nueva desde `main` (`git checkout -b ...`), verificar tests + `npm run build -w server`, hacer PR contra `main` y tras el *merge* sincronizar `main` y borrar la rama local y remota.

## 4. Cómo arrancar y validar rápido en otra sesión
```bash
cd /home/danny/manteka-freellmapi-extended
git checkout main && git pull origin main
npx vitest run src/__tests__/lib/self-healing-order.test.ts src/__tests__/realHealth.test.ts src/__tests__/lib/quality-rank.test.ts src/__tests__/integration/pipeline.test.ts --root server
npm run build -w server


```
