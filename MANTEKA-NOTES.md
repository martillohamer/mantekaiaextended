# MANTEKA-NOTES — manteka-freellmapi-extended

- Puerto gateway: 3005 (127.0.0.1:3005).
- Monitoreo: Prometheus (:9090), Grafana (:3006), Loki (:3100), Promtail (:9080).
- Telemetria JSON: GET /api/health/race.
- Telemetria Prometheus: GET /api/health/race/prometheus.
- Reset protegido: POST /api/health/race/reset.
- Alertas Grafana: monitoring/grafana/provisioning/alerting/ (secretos en monitoring/grafana/.env, ignorado en Git).
- Reglas Grafana (4 reglas): `monitoring/grafana/provisioning/alerting/rules.yml` — `MantekaGatewayDown` (critical, `up{job="manteka_race"}<1` for 1m, noData=Alerting), `MantekaCanaryProbeStuck` (warning, `manteka_race_canary_active_probes>0` for 5m, noData=OK), `MantekaHighTTFBLatency` (warning, `manteka_race_ttfb_ms_p95>4000` for 3m, noData=OK, v1.38.0) y `MantekaHighAdaptiveDelay` (warning, `manteka_race_adaptive_delay_ms_p95>1500` for 3m, noData=OK, v1.38.0). Datasource Prometheus uid `PBFA97CFB590B2093`, folder `Manteka Alerts`, group `manteka-race-alerts` (30s).
- Metricas `_p95` en reposo: si la ventana tiene `count=0` el exportador omite los gauges `_p95` (0 series en Prometheus); por eso `noDataState: OK` mantiene las reglas en `inactive` sin falsos positivos.
- Dashboard (v1.38.0): `monitoring/grafana/dashboards/manteka-race.json` en `version: 2` — datasource `uid` corregido de `"Prometheus"` a `"PBFA97CFB590B2093"` y fila `Latencia p95 y Victorias (v1.38.0)` (TTFB p95 umbral 4000, Adaptive Delay p95 umbral 1500, Victorias Primary vs Secondary).
- Milestone `v1.38.0-latency-alerts-and-chaos-test` (pendiente sello; tag previo `v1.37.0-grafana-alert-rules` ya existe):
  - Receiver test en Grafana 13.4.1: legacy `/api/alertmanager/grafana/config/api/v1/receivers/test` -> HTTP 410. Oficial `POST /apis/notifications.alerting.grafana.app/v1beta1/namespaces/default/receivers/<metadata.name>/test` con `{"integration": ..., "alert": {...}}` -> HTTP 200 `status: success` en `manteka-telegram` y `manteka-discord`.
  - Caos real con `MantekaChaosProbeTest` (`for: 0s`) temporal: `firing` -> `inactive` y `Notify success` en `telegram[0]` y `discord[0]` para `[active]` y `[resolved]`. Limpieza completa (YAML y compose restaurados, `.bak` borrado, regla purgada de BD via `deleteRules` temporal, 4 reglas `inactive`/`ok`, 0 alertas activas, gateway intacto).
  - Recarga en caliente sin reiniciar: `curl -s -X POST -u admin:manteka http://127.0.0.1:3006/api/admin/provisioning/alerting/reload`. Quitar una regla del YAML no la borra de la BD: usar `deleteRules` (borrado por API sobre file-provisioning da HTTP 409).
  - Riesgo conocido Telegram: `contact-points.yml` usa `parse_mode: Markdown`; un numero impar de `_` o `*` sin cerrar en el mensaje renderizado da HTTP 400 `can't parse entities` en Telegram (Discord no falla). Recomendacion futura: cambiar `parse_mode` a `HTML` o quitarlo (texto plano).
  - Nunca usar `--remove-orphans` con `docker-compose.monitoring.yml` (borraria el gateway, que comparte proyecto Compose).
- Verificacion rapida:
    curl -s http://admin:manteka@127.0.0.1:3006/api/v1/provisioning/alert-rules | python3 -m json.tool
    curl -s http://admin:manteka@127.0.0.1:3006/api/prometheus/grafana/api/v1/rules | python3 -m json.tool
    curl -s http://admin:manteka@127.0.0.1:3006/api/alertmanager/grafana/api/v2/alerts?active=true
    curl -s 'http://127.0.0.1:9090/api/v1/query?query=up{job="manteka_race"}'
    docker logs manteka-grafana --since 15m 2>&1 | grep -iE 'ngalert|provisioning' | grep -i 'level=error' || echo "sin errores ngalert/provisioning"
- Logs Grafana Explore: {container="manteka-freellmapi-extended"}.
- Frontend: code-splitting activo en client/vite.config.ts.
