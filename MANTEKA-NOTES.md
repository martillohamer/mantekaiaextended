# MANTEKA-NOTES — manteka-freellmapi-extended

- Puerto gateway: 3005 (127.0.0.1:3005).
- Monitoreo: Prometheus (:9090), Grafana (:3006), Loki (:3100), Promtail (:9080).
- Telemetria JSON: GET /api/health/race.
- Telemetria Prometheus: GET /api/health/race/prometheus.
- Reset protegido: POST /api/health/race/reset.
- Alertas Grafana: monitoring/grafana/provisioning/alerting/ (secretos en monitoring/grafana/.env, ignorado en Git).
- Logs Grafana Explore: {container="manteka-freellmapi-extended"}.
- Frontend: code-splitting activo en client/vite.config.ts.
