import { beforeEach, describe, expect, it } from "vitest";
import {
  classifyError,
  realHealthMonitor,
  recordExecutionTelemetry,
} from "../services/realHealth.js";

describe("RealHealthMonitor y auto-curacion", () => {
  beforeEach(() => {
    realHealthMonitor.reset();
  });

  it("clasifica errores de rate limit, timeout y servidor", () => {
    expect(classifyError(new Error("HTTP 429 rate limit exceeded"))).toBe("rate_limit");
    expect(classifyError(new Error("Request timeout after 15000ms"))).toBe("timeout");
    expect(classifyError(new Error("502 Bad Gateway"))).toBe("server_error");
    expect(classifyError(new Error("Unexpected schema mismatch"))).toBe("other");
  });

  it("aplica penalizacion y enfriamiento tras fallos reiterados", () => {
    const t0 = 1_700_000_000_000;
    recordExecutionTelemetry(
      {
        platform: "groq",
        modelId: "llama-3.3-70b",
        latencyMs: 320,
        success: false,
        errorCategory: "rate_limit",
        errorMessage: "429 Too Many Requests",
        step: "llm",
      },
      t0
    );

    const entry = recordExecutionTelemetry(
      {
        platform: "groq",
        modelId: "llama-3.3-70b",
        latencyMs: 410,
        success: false,
        errorCategory: "rate_limit",
        errorMessage: "429 Too Many Requests",
        step: "llm",
      },
      t0 + 1000
    );

    expect(entry.consecutiveFailures).toBe(2);
    expect(entry.cooldownUntil).toBeGreaterThan(t0 + 1000);
    expect(realHealthMonitor.getPenalty("groq", "llama-3.3-70b", t0 + 2000)).toBeGreaterThan(0);
  });

  it("recupera gradualmente la salud tras el enfriamiento y con exitos", () => {
    const t0 = 1_700_000_000_000;
    recordExecutionTelemetry(
      { platform: "nvidia", modelId: "nemotron-test", latencyMs: 500, success: false, errorCategory: "timeout" },
      t0
    );
    recordExecutionTelemetry(
      { platform: "nvidia", modelId: "nemotron-test", latencyMs: 500, success: false, errorCategory: "timeout" },
      t0 + 500
    );

    const initialPenalty = realHealthMonitor.getPenalty("nvidia", "nemotron-test", t0 + 1000);
    const later = t0 + 15 * 60_000;
    recordExecutionTelemetry(
      { platform: "nvidia", modelId: "nemotron-test", latencyMs: 250, success: true },
      later
    );

    const laterPenalty = realHealthMonitor.getPenalty("nvidia", "nemotron-test", later);
    expect(laterPenalty).toBeLessThan(initialPenalty);
  });
});
