# HANDOFF — manteka-freellmapi-extended

Estado consolidado al 28/12/2026 (ultimo tag sellado: `v1.38.0-latency-alerts-and-chaos-test` en `d907152`; `HEAD` `c506359`, 1 commit por delante del tag).

## Produccion local
- Gateway: manteka-freellmapi-extended (127.0.0.1:3005->3005/tcp). NO tocar ni recrear al operar monitoreo; nunca usar `--remove-orphans` en `docker-compose.monitoring.yml` (comparten proyecto Compose).
- Stack de monitoreo (docker-compose.monitoring.yml, network_mode: host):
  - Prometheus (:9090) + Alert rules (manteka_race_*). Datasource uid en Grafana: `PBFA97CFB590B2093` (Loki: `P8E80F9AEF21F6940`).
  - Grafana (:3006, v13.4.1) + Dashboard `Manteka Race Telemetry` (`manteka-race.json`, `version: 2`: datasource uid corregido a `PBFA97CFB590B2093` y fila nueva `Latencia p95 y Victorias (v1.38.0)` con TTFB p95, Adaptive Delay p95 y Victorias Primary vs Secondary).
  - Alerting provisionado: Manteka-Alerts (Telegram + Discord via monitoring/grafana/.env, `disableResolveMessage: false`).
  - Reglas Grafana Unified Alerting (`monitoring/grafana/provisioning/alerting/rules.yml`, 4 reglas, group `manteka-race-alerts`): `MantekaGatewayDown` (critical, 1m), `MantekaCanaryProbeStuck` (warning, 5m), `MantekaHighTTFBLatency` (warning, 3m, `> 4000`, noData=OK) y `MantekaHighAdaptiveDelay` (warning, 3m, `> 1500`, noData=OK).
  - Loki (:3100) + Promtail (:9080) ingiriendo logs de Docker.
- Auth: adminAuth valida Bearer / X-Admin-Key contra SQLite o same-origin en SPA.

## Hitos (v1.23.0 -> v1.38.0)
- v1.23.0: Guarda en POST /api/health/race/reset (RACE_RESET_TOKEN + rate limit 429).
- v1.24.0/v1.24.1: adaptiveDelayMs en raceStats + log [Race] JSON.
- v1.25.0-v1.27.0: Tests, exposicion en GET /api/health/race y byWinnerRoute.
- v1.28.0: Endpoint GET /api/health/race/prometheus.
- v1.29.0-v1.30.0: RaceTelemetryCard.tsx y test de contrato HTTP sobre body.race.
- v1.31.0: Code-splitting en client/vite.config.ts.
- v1.32.0: prometheus.yml y 4 reglas validadas en alert_rules.yml.
- v1.33.0: Manuales y documentacion de despliegue.
- v1.34.0: docker-compose.monitoring.yml (Prometheus + Grafana).
- v1.35.0: Dashboard Grafana provisionado (manteka-race.json).
- v1.36.0: Alerting provisionado (Telegram/Discord) + stack de logs Loki y Promtail.
- v1.37.0 (tag `v1.37.0-grafana-alert-rules` ya sellado en commit `f66feee`): Reglas Grafana Unified Alerting en `monitoring/grafana/provisioning/alerting/rules.yml` (folder `Manteka Alerts`, group `manteka-race-alerts`, datasource Prometheus `PBFA97CFB590B2093`): `MantekaGatewayDown` (critical, `up{job="manteka_race"} < 1` for 1m, noData=Alerting) y `MantekaCanaryProbeStuck` (warning, `manteka_race_canary_active_probes > 0` for 5m, noData=OK). Verificación: `curl -s http://admin:manteka@127.0.0.1:3006/api/v1/provisioning/alert-rules`.
- v1.38.0 (tag `v1.38.0-latency-alerts-and-chaos-test` sellado en `d907152`, 28/12/2026):
  - Nuevas reglas de latencia `MantekaHighTTFBLatency` (`manteka_race_ttfb_ms_p95 > 4000` for 3m, warning, noData=OK) y `MantekaHighAdaptiveDelay` (`manteka_race_adaptive_delay_ms_p95 > 1500` for 3m, warning, noData=OK), conservando las 2 reglas de v1.37.0. Las metricas `_p95` no se emiten en `/api/health/race/prometheus` cuando `count=0` (reposo), de ahi `noDataState: OK`.
  - Dashboard `monitoring/grafana/dashboards/manteka-race.json` a `version: 2`: corregido `datasource.uid` de `"Prometheus"` (404 en `/api/ds/query`) a `PBFA97CFB590B2093` en todos los paneles (ids 1-7 intactos) y anadida fila `Latencia p95 y Victorias (v1.38.0)` con paneles ids 9 (`TTFB p95 (ms)`, umbral 4000), 10 (`Adaptive Delay p95 (ms)`, umbral 1500) y 11 (`Victorias Primary vs Secondary`).
  - Test oficial de receivers en Grafana 13.4.1: el endpoint legacy `/api/alertmanager/grafana/config/api/v1/receivers/test` devuelve HTTP 410; el endpoint oficial `POST /apis/notifications.alerting.grafana.app/v1beta1/namespaces/default/receivers/<metadata.name>/test` devolvio HTTP 200 `status: success` para `manteka-telegram` y `manteka-discord`.
  - Caos real controlado con regla sintetica temporal `MantekaChaosProbeTest` (`for: 0s`): transicion `firing` (`11:39:14Z`) -> `inactive` (`11:39:53Z`), con `Notify success` verificado en logs para `telegram[0]` y `discord[0]` tanto en `[active]` (`11:39:42Z`) como en `[resolved]` (`11:40:42Z`/`11:40:43Z`).
  - Limpieza posterior completa: `rules.yml` restaurado desde `/tmp/rules.yml.bak` (y `.bak` borrado), regla sintetica purgada de la BD interna (Grafana no borra reglas de file-provisioning por omision en YAML; requiere `deleteRules` temporal; `DELETE` por API da HTTP 409 por `provenanceMismatch`), `docker-compose.monitoring.yml` restaurado (sin `GF_LOG_LEVEL=debug` temporal), 4 reglas `inactive`/`health: ok`, 0 alertas activas en Alertmanager, 0 errores `ngalert`/provisioning y gateway (`53baabc8...`, StartedAt `2026-12-28T10:50:01.406580975Z`) intacto.
  - Hallazgos operativos documentados en `DEPLOYMENT.md` (seccion 4.1): `grafana_alerting_notification_history_writes_total` no mide entregas a Telegram/Discord; `Notify success` requiere log `debug`; riesgo de HTTP 400 `can't parse entities` en Telegram por `parse_mode: Markdown` si el texto renderizado tiene `_`/`*` impares. Corregido en `c506359`: eliminado `parse_mode: Markdown` de `monitoring/grafana/provisioning/alerting/contact-points.yml` (texto plano por defecto).

## Nota breve de auditoria (pipelines y salud real)
- `POST /api/health/real/reset` expone `realHealthMonitor.reset()` (`server/src/services/realHealth.ts`, `this.states.clear()`) y devuelve `{ ok: true, reset: "realHealthMonitor", resetAt, realHealth: [] }`. Comparte autorizacion (`RACE_RESET_TOKEN` opcional, Bearer o `X-Reset-Token`) y rate limit (5 req/10 s, `429`) con `POST /api/health/race/reset`, que sigue reseteando unicamente `raceStats` y `halfOpenCanary` sin romper su contrato.
- `POST /v1/pipelines/run` ante fallo de un paso registra telemetria en `realHealthMonitor` y persiste el run en historial. Con `continueOnError: false` (defecto) re-lanza el error tras persistir `status: "error"`; `errorHandler` expone ahora `pipelineResults` y `partialOutput` junto a `error: { message, type }` en el cuerpo HTTP. Con `continueOnError: true` continua, fija `context[outputKey] = null` para el paso fallido y responde HTTP 200 con `status: "partial_error"` y `results[]`.
- Humo de solo lectura sin mutar estado critico: `GET /v1/pipelines`, `GET /v1/pipelines/history`, `GET /v1/cache/stats`, `GET /v1/sessions`, `GET /api/health/race`; validacion de errores sin ejecutar pasos: `POST /v1/pipelines/run` con `steps: []` (400) o `pipelineId` inexistente (404). Evitar los endpoints `/reset` y ejecuciones reales de `/run` durante operaciones de monitoreo.

## Documentacion
- DEPLOYMENT.md y MANTEKA-NOTES.md.
- Filtro `BLOCKED_MODELS` (`f1dd449`, `skynet/puerto-3005`): `BLOCKED_MODEL_PATTERNS` e `isModelBlocked` en `server/src/services/router.ts` + `BLOCKED_MODELS=${BLOCKED_MODELS:-command-a,glm-4.5}` en `docker-compose.yml`; `guion` en `HTTP:200` (~5 s, sin `Command-A` / `GLM-4.5`).
