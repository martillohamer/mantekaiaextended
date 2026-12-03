# Manteka IA Extended

**Manteka IA Extended** es una suite multimodal de inteligencia artificial diseñada para profesionales de la creación de contenido, ingeniería de élite y producción audiovisual. Combina un proxy unificado para modelos LLM, un motor de enrutamiento inteligente, y un estudio multimodal con herramientas avanzadas como **Director Pro** y **Wan2.2 Studio**.

## Arquitectura

```mermaid
flowchart TB
  A[Cliente] --> B[Servidor]
  B --> C[Router LLM]
  C --> D[Proveedores LLM]
  B --> E[Circuit-Breaker]
  B --> F[Pipelines]
  B --> G[Batches SSE]
  B --> H[Studio Multimodal]
  H --> I[Director Pro]
  H --> J[Wan2.2 Studio]
```

## Endpoints Principales

| Endpoint                          | Método | Descripción                          |
|-----------------------------------|--------|--------------------------------------|
| `/v1/models`                      | GET    | Listado de modelos disponibles       |
| `/v1/production/director`         | POST   | Generar manifiesto de producción     |
| `/v1/pipelines/custom`            | POST   | Crear tuberías personalizadas        |

## Despliegue

```bash
docker compose up -d --build
```

## Puntos de Acceso

- **Centro de Mando**: `http://localhost:3005/command-center`
- **Playground & Director Pro**: `http://localhost:3005/playground`
- **OpenAPI 3.1**: `http://localhost:3005/v1/openapi.json`
- **SearXNG Privado**: `http://localhost:8888`

## Créditos

Desarrollado y mantenido por **Danny (`martillohamer`)** sobre la base open-source de **MyLLM / SearXNG**.