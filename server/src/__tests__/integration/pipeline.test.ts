import { describe, it, expect, beforeAll } from "vitest";
import type { Express } from "express";
import { createApp } from "../../app.js";
import { initDb } from "../../db/index.js";

async function sendJson(app: Express, method: string, path: string, payload?: unknown) {
  const server = app.listen(0);
  try {
    const addr = server.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: payload !== undefined ? { "content-type": "application/json" } : undefined,
      body: payload !== undefined ? JSON.stringify(payload) : undefined,
    });
    const text = await res.text();
    let body: unknown = text;
    try {
      body = JSON.parse(text);
    } catch {
      // respuesta no JSON
    }
    return { status: res.status, body };
  } finally {
    server.close();
  }
}

describe("Pipelines multimodales y salud real", () => {
  let app: Express;

  beforeAll(() => {
    initDb();
    app = createApp();
  });

  it("lista los pipelines predefinidos en GET /v1/pipelines", async () => {
    const res = await sendJson(app, "GET", "/v1/pipelines");
    expect(res.status).toBe(200);
    expect(Array.isArray((res.body as { pipelines?: string[] })?.pipelines)).toBe(true);
    expect((res.body as { pipelines: string[] }).pipelines).toContain("voice-to-reply");
  });

  it("expone realHealth en GET /api/health", async () => {
    const res = await sendJson(app, "GET", "/api/health");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ realHealth: expect.any(Array) });
  });

  it("rechaza payloads invalidos en POST /v1/pipelines/run", async () => {
    const res = await sendJson(app, "POST", "/v1/pipelines/run", { steps: [] });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });
});
