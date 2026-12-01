import { describe, it, expect, beforeEach } from "vitest";
import express from "express";
import request from "supertest";
import { pipelineHardeningMiddleware, resetPipelineRateLimiter } from "../middleware/pipelineHardening.js";
import { buildOpenApiSpec } from "../lib/openapiSpec.js";
describe("Fase 9", () => {
  beforeEach(() => { resetPipelineRateLimiter(); delete process.env.COMMAND_CENTER_REQUIRE_AUTH; delete process.env.PIPELINES_RATE_LIMIT_MAX; });
  it("openapi", () => { expect(buildOpenApiSpec().openapi).toBe("3.1.0"); });
  it("rate-limit", async () => {
    process.env.PIPELINES_RATE_LIMIT_MAX = "1";
    const app = express(); app.use(express.json()); app.use("/v1", pipelineHardeningMiddleware); app.post("/v1/pipelines/search", (_q, r) => r.json({ ok: true }));
    await request(app).post("/v1/pipelines/search").send({ sessionId: "s1", query: "a" }).expect(200);
    await request(app).post("/v1/pipelines/search").send({ sessionId: "s1", query: "a" }).expect(429);
  });
});
