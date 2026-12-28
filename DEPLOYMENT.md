# Manual de Despliegue — manteka-freellmapi-extended

Guia operativa para desplegar, verificar y mantener el gateway en 127.0.0.1:3005 y el stack de observabilidad.

## 1. Requisitos previos
- Docker Engine y Docker Compose v2.
- Node.js 20+ (builds y tests en host).
- Variables en .env: PORT=3005, ENCRYPTION_KEY, RACE_RESET_TOKEN (opcional), RACE_ADAPTIVE_THRESHOLD_MS=400.
- Secretos de monitoreo (fuera de Git):
  - monitoring/prometheus/secrets/manteka_api_key
  - monitoring/grafana/.env (GRAFANA_TELEGRAM_BOT_TOKEN, GRAFANA_TELEGRAM_CHAT_ID, GRAFANA_DISCORD_WEBHOOK_URL)

## 2. Despliegue del gateway
    cd ~/manteka-freellmapi-extended
    docker compose up -d --build
    docker ps

## 3. Verificacion post-despliegue
    API_KEY=TU_API_KEY
    curl -sS -H 'Authorization: Bearer '"$API_KEY" http://127.0.0.1:3005/api/health/race
    curl -sS -H 'Authorization: Bearer '"$API_KEY" http://127.0.0.1:3005/api/health/race/prometheus
- UI: http://127.0.0.1:3005/playground -> Command Center -> RaceTelemetryCard.
- Auth (/api/*): adminAuth valida Bearer, X-Admin-Key o peticiones same-origin de la SPA.

## 4. Observabilidad, alertas y logs (docker-compose.monitoring.yml)
    docker compose -f docker-compose.monitoring.yml up -d
    docker compose -f docker-compose.monitoring.yml ps
- IMPORTANTE: no usar `--remove-orphans` en `docker-compose.monitoring.yml`. El gateway (`manteka-freellmapi-extended`) y el stack de monitoreo comparten nombre de proyecto Compose (`manteka-freellmapi-extended`); `--remove-orphans` borraria el contenedor del gateway.
- Prometheus: http://127.0.0.1:9090 (scrape cada 15s con credentials_file y 4 reglas en alert_rules.yml). Datasource Grafana uid real: `PBFA97CFB590B2093` (Loki: `P8E80F9AEF21F6940`).
- Grafana: http://127.0.0.1:3006 (admin / manteka). Dashboard provisionado: `Manteka Race Telemetry` (`uid: manteka-race-telemetry`, `version: 2` en `monitoring/grafana/dashboards/manteka-race.json`).
  - Fix v1.38.0: los paneles usaban `datasource.uid: "Prometheus"` (inexistente; `/api/ds/query` devolvia 404 Data source not found). Ahora todos los paneles y targets referencian `uid: "PBFA97CFB590B2093"` (verificado HTTP 200 en `/api/ds/query` en los 11 paneles).
  - Paneles nuevos en la fila `Latencia p95 y Victorias (v1.38.0)` (id 8, conservando ids 1-7): `TTFB p95 (ms)` (id 9, umbral rojo 4000 ms), `Adaptive Delay p95 (ms)` (id 10, umbral rojo 1500 ms) y `Victorias Primary vs Secondary` (id 11, `manteka_race_primary_wins_total` vs `manteka_race_secondary_wins_total`).
- Alerting: contact point provisionado `Manteka-Alerts` (integraciones `manteka-telegram` tipo `telegram` y `manteka-discord` tipo `discord`, ambas con `disableResolveMessage: false`) en `monitoring/grafana/provisioning/alerting/` (contact-points + notification-policies). Politica raiz: `receiver: Manteka-Alerts`, `group_wait: 30s`, `group_interval: 5m`, `repeat_interval: 4h`.
- Reglas de alerta (Grafana Unified Alerting, 4 reglas en `monitoring/grafana/provisioning/alerting/rules.yml`, folder `Manteka Alerts`, group `manteka-race-alerts` con `interval: 30s`, datasource Prometheus `PBFA97CFB590B2093`, pipeline `A` query -> `B` reduce `last` -> `C` threshold, `execErrState: Error`):
  - `MantekaGatewayDown` (uid `manteka-gateway-down`, critical, for `1m`, `up{job="manteka_race"} < 1`, noData=Alerting): Prometheus no puede scrapear `127.0.0.1:3005/api/health/race/prometheus`.
  - `MantekaCanaryProbeStuck` (uid `manteka-canary-probe-stuck`, warning, for `5m`, `manteka_race_canary_active_probes > 0`, noData=OK): probe half-open canary activo >5m.
  - `MantekaHighTTFBLatency` (uid `manteka-high-ttfb-latency`, warning, for `3m`, `manteka_race_ttfb_ms_p95 > 4000`, noData=OK): latencia TTFB p95 >4s durante 3m (nuevo en v1.38.0).
  - `MantekaHighAdaptiveDelay` (uid `manteka-high-adaptive-delay`, warning, for `3m`, `manteka_race_adaptive_delay_ms_p95 > 1500`, noData=OK): adaptive delay p95 >1.5s durante 3m (nuevo en v1.38.0).
- Comportamiento de las metricas `_p95` en reposo: cuando la ventana del gateway tiene `count=0`, el exportador (`server/src/routes/health.ts`) omite los gauges `manteka_race_ttfb_ms_p95` y `manteka_race_adaptive_delay_ms_p95` (`p95Ms=null`), por lo que Prometheus devuelve 0 series. Por eso las reglas de latencia usan `noDataState: OK` (y `execErrState: Error`): en reposo permanecen `inactive` sin falsos positivos ni errores, y se activan solo cuando hay muestras reales en ventana.
- Logs (Loki + Promtail): datasource Loki en Grafana Explore -> {container="manteka-freellmapi-extended"}.
- Recarga en caliente de reglas/contactos sin reiniciar Grafana:
    curl -s -X POST -u admin:manteka http://127.0.0.1:3006/api/admin/provisioning/alerting/reload
  - Nota de Unified Alerting: quitar una regla de `rules.yml` NO la borra de la BD interna de Grafana (la regla sigue evaluandose y `firing`). Para retirarla del aprovisionamiento hay que declarar `deleteRules` (orgId/uid) en `rules.yml` y recargar; borrarla por `DELETE /api/v1/provisioning/alert-rules/<uid>` devuelve HTTP 409 `provenanceMismatch` (`classic-file-provisioning`) salvo borrado desde el YAML.
  - Si se cambia credenciales en `monitoring/grafana/.env`, recrear solo Grafana (sin `--remove-orphans`):
    docker compose -f docker-compose.monitoring.yml up -d --force-recreate grafana
- Verificar estado de reglas:
    curl -s http://admin:manteka@127.0.0.1:3006/api/v1/provisioning/alert-rules | python3 -m json.tool
    curl -s http://admin:manteka@127.0.0.1:3006/api/prometheus/grafana/api/v1/rules | python3 -m json.tool

### 4.1 Test oficial de receivers en Grafana 13 y prueba de caos (v1.38.0)
- Endpoint legacy `POST /api/alertmanager/grafana/config/api/v1/receivers/test` esta RETIRADO en Grafana 13.4.1 (responde **HTTP 410 Gone**).
- Endpoint oficial vigente (API de `notifications.alerting.grafana.app/v1beta1`):
  1. Obtener el recurso receiver (`metadata.name`, no el `uid`) y su objeto `spec.integrations[i]`:
     `GET /apis/notifications.alerting.grafana.app/v1beta1/namespaces/default/receivers`
  2. Enviar el test por integracion con `{"integration": <objeto integration completo>, "alert": {"labels": {...}, "annotations": {...}}}` a:
     `POST /apis/notifications.alerting.grafana.app/v1beta1/namespaces/default/receivers/<metadata.name>/test`
  - Verificado en v1.38.0: `manteka-telegram` -> HTTP 200 `{"status":"success"}` (~185 ms) y `manteka-discord` -> HTTP 200 `{"status":"success"}` (~529 ms).
- Resultado del ciclo real de caos (`v1.38.0-latency-alerts-and-chaos-test`, regla temporal `MantekaChaosProbeTest` con `for: 0s` inyectada y retirada al final):
  - Transicion del scheduler: `inactive` -> `firing` (`11:39:14Z`) -> `inactive` (`11:39:53Z`, resolucion natural al pasar la condicion a falsa).
  - Entrega verificada en logs de Alertmanager (`Notify success`, con `GF_LOG_LEVEL=debug` temporal, ya restaurado):
    - `[active]` (`11:39:42Z`): `telegram[0]` (157 ms) y `discord[0]` (433 ms), `numAlerts=1`.
    - `[resolved]` (`11:40:42Z` y `11:40:43Z`): `telegram[0]` (170 ms) y `discord[0]` (353 ms), `numAlerts=1`.
  - Estado posterior a la limpieza: `rules.yml` restaurado, regla sintetica purgada de la BD via `deleteRules` temporal + restauracion del YAML, 4 reglas `inactive` / `health: ok`, 0 alertas activas en Alertmanager, 0 errores `ngalert`/provisioning, gateway intacto.
- Nota operativa sobre metricas de Grafana y logs de entrega:
  - `grafana_alerting_notification_history_writes_total` permanece en `0` aunque Discord/Telegram entreguen (ese contador corresponde a escrituras de historial remoto/Loki, no a notificaciones a webhooks/bots).
  - En nivel de log `info` Alertmanager solo registra los fallos (`Notify for alerts failed`); los `Notify success` por integracion (`receiver=Manteka-Alerts integration=telegram[0]|discord[0]`) aparecen con `level=debug` o en el historial de notificaciones de la UI.
- ADVERTENCIA `parse_mode: Markdown` en Telegram (`contact-points.yml`):
  - La integracion de Telegram usa `parse_mode: Markdown` (Markdown v1 legacy). Caracteres `_` o `*` sin cerrar (numero impar de `_` en el texto final renderizado, que incluye etiquetas internas `__alert_rule_uid__`, `grafana_folder`, anotaciones `__*__` y el texto de `summary`/`description` y labels de la serie) provocan HTTP 400 `Bad Request: can't parse entities` en Telegram mientras Discord si recibe el mensaje.
  - Queda como recomendacion futura (fuera del alcance de v1.38.0, sin tocar `contact-points.yml` ni las reglas limpias): cambiar `parse_mode` de Telegram a `HTML` o texto plano (sin `parse_mode`), o escapar `_`/`*` en plantillas/anotaciones y asegurar paridad.

## 5. Build, tests y rollback
    npm --prefix server run build && npm --prefix client run build
    npx vitest run server/src/__tests__/lib/race-stats.test.ts
    git checkout <tag-anterior> && docker compose up -d --build
