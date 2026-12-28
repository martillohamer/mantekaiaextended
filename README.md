# manteka-freellmapi-extended - Doomsday Edition

Plataforma local de enrutamiento y orquestacion LLM compatible con OpenAI (/v1) bajo Latveria Engineering / Doomsday Edition, con fallback en cascada, telemetria en tiempo real y SQLite (WAL).

## Caracteristicas principales
- Enrutamiento resiliente: cascade fallback, cooldowns en SQLite y tratamiento reintentable de 402/creditos (PR #30).
- Control de latencia: TTFT Guard, carreras especulativas y umbrales adaptativos.
- Proteccion de streams: watchdog de inactividad y sondas Half-Open.
- Observabilidad en vivo: Flight Recorder en memoria y panel Latveria // TTFT Guard Telemetry en Command Center.

## Arranque rapido (Docker)
docker compose up -d --build --force-recreate

## Documentacion de traspaso
Consulta HANDOFF.md para el contexto completo de arquitectura, historial de PRs y verificacion.

## Despliegue y Observabilidad

- Ver DEPLOYMENT.md, HANDOFF.md y MANTEKA-NOTES.md.

## Observabilidad SEARVGA

- **Grafana:** `http://127.0.0.1:3006` (alertas `SearvgaSsrfBlockedSpike` y `SearvgaAnalyzeErrorSpike` en `Manteka Alerts`).
- **Loki:** `http://127.0.0.1:3100` (ingesta de `searvga_inspector` y `searvga_ui` vía Promtail).
- **Notificaciones:** contact point `Manteka-Alerts` (`telegram` / `discord` mediante variables de entorno en `monitoring/grafana/.env`).
