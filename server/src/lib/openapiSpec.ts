export function buildOpenApiSpec(serverUrl = "http://localhost:3005") {
  return {
    openapi: "3.1.0",
    info: {
      title: "SearXNG Buscador RePrivada 2 Plus — API REST y SSE",
      version: "2.9.0",
      description: "Búsqueda privada SearXNG, pipelines multimodales, caché TTL, memoria por sesión, historial SQLite y automatización Cron con webhooks.",
    },
    servers: [{ url: serverUrl }],
    paths: {
      "/v1/pipelines/health": { get: { summary: "Estado y latencia de SearXNG y proveedores LLM" } },
      "/v1/pipelines/search": { post: { summary: "Búsqueda web privada directa en SearXNG" } },
      "/v1/pipelines/run": { post: { summary: "Ejecutar pipeline multimodal síncrono" } },
      "/v1/pipelines/stream": { post: { summary: "Ejecutar pipeline con progreso SSE en tiempo real" } },
      "/v1/pipelines/custom": { get: { summary: "Listar presets" }, post: { summary: "Crear preset" } },
      "/v1/pipelines/history": { get: { summary: "Consultar historial SQLite" } },
      "/v1/pipelines/schedules": { get: { summary: "Listar tareas Cron" }, post: { summary: "Crear tarea Cron/Webhook" } },
      "/v1/openapi.json": { get: { summary: "Especificación OpenAPI 3.1" } },
    },
  };
}
