# MANTEKA-NOTES — manteka-freellmapi-extended

- Puerto gateway: 3005 (127.0.0.1:3005).
- Monitoreo: Prometheus (:9090), Grafana (:3006), Loki (:3100), Promtail (:9080).
- Telemetria JSON: GET /api/health/race.
- Telemetria Prometheus: GET /api/health/race/prometheus.
- Reset protegido: POST /api/health/race/reset.
- Alertas Grafana: monitoring/grafana/provisioning/alerting/ (secretos en monitoring/grafana/.env, ignorado en Git).
- Reglas Grafana (v1.37.0, pending seal): `monitoring/grafana/provisioning/alerting/rules.yml` — `MantekaGatewayDown` (critical, `up{job="manteka_race"}<1` for 1m, noData=Alerting) + `MantekaCanaryProbeStuck` (warning, `manteka_race_canary_active_probes>0` for 5m, noData=OK). Datasource Prometheus uid `PBFA97CFB590B2093`, folder `Manteka Alerts`, group `manteka-race-alerts`.
- Revisar reglas: `curl -s http://admin:manteka@127.0.0.1:3006/api/v1/provisioning/alert-rules | python3 -m json.tool`
- Logs Grafana Explore: {container="manteka-freellmapi-extended"}.
- Frontend: code-splitting activo en client/vite.config.ts.
