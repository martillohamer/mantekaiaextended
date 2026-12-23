import { describe, expect, it } from "vitest";
import {
  getFlightEvents,
  getFlightRecorderStats,
  recordFlightEvent,
  sanitizeDetail,
} from "../services/flightRecorder.js";

describe("flightRecorder", () => {
  it("sanitizes control chars, Bearer tokens, and API keys", () => {
    const raw =
      "401\n\tBearer eyJhbGciOiJIUzI1NiJ9.abc\nsk-1234567890abcdefghij\napi_key=supersecret";
    const cleaned = sanitizeDetail(raw);
    expect(cleaned).toBeDefined();
    expect(cleaned).not.toContain("\n");
    expect(cleaned).not.toContain("\t");
    expect(cleaned).toContain("Bearer [REDACTED]");
    expect(cleaned).toContain("sk-[REDACTED]");
    expect(cleaned).toContain("api_key=[REDACTED]");
    expect(cleaned).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(cleaned).not.toContain("supersecret");
  });

  it("truncates overly long detail strings", () => {
    const longText = "x".repeat(400);
    const cleaned = sanitizeDetail(longText);
    expect(cleaned).toBeDefined();
    expect(cleaned!.length).toBeLessThanOrEqual(243);
    expect(cleaned!.endsWith("...")).toBe(true);
  });

  it("records sanitized events and returns newest-first with stats", () => {
    const before = getFlightRecorderStats().totalRecorded;
    recordFlightEvent({
      requestId: "req-1",
      type: "error",
      platform: "openai",
      modelId: "gpt-4o-mini",
      detail: "Authorization: Bearer secret-token-value",
    });
    recordFlightEvent({
      requestId: "req-2",
      type: "stream_stall",
      platform: "groq",
      modelId: "llama-3.3-70b",
      detail: "watchdog timeout",
    });

    const events = getFlightEvents(2);
    expect(events).toHaveLength(2);
    expect(events[0].requestId).toBe("req-2");
    expect(events[1].requestId).toBe("req-1");
    expect(events[1].detail).not.toContain("secret-token-value");
    expect(getFlightRecorderStats().totalRecorded).toBe(before + 2);
  });
});
