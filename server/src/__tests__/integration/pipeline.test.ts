import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import type { Express } from "express";

const mockRunAudioTranscription = vi.fn();
const mockRunChatCompletion = vi.fn();
const mockRunAudioSpeech = vi.fn();
const mockRunImageGeneration = vi.fn();
const mockRunWebSearch = vi.fn();

vi.mock("../../lib/runAudioTranscription.js", () => ({
  runAudioTranscription: (...args: unknown[]) => mockRunAudioTranscription(...args),
}));

vi.mock("../../lib/runChatCompletion.js", () => ({
  runChatCompletion: (...args: unknown[]) => mockRunChatCompletion(...args),
}));

vi.mock("../../lib/runAudioSpeech.js", () => ({
  runAudioSpeech: (...args: unknown[]) => mockRunAudioSpeech(...args),
}));

vi.mock("../../lib/runImageGeneration.js", () => ({
  runImageGeneration: (...args: unknown[]) => mockRunImageGeneration(...args),
}));

vi.mock("../../lib/runWebSearch.js", () => ({
  runWebSearch: (...args: unknown[]) => mockRunWebSearch(...args),
}));

import { createApp } from "../../app.js";
import { initDb } from "../../db/index.js";
import { realHealthMonitor } from "../../services/realHealth.js";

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

  beforeEach(() => {
    vi.clearAllMocks();
    realHealthMonitor.reset();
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

  it("rechaza payloads invalidos con 400 en POST /v1/pipelines/run", async () => {
    const res = await sendJson(app, "POST", "/v1/pipelines/run", { steps: [] });
    expect(res.status).toBe(400);
  });

  it("encadena input inicial -> stt -> llm -> tts y registra telemetria en realHealthMonitor", async () => {
    mockRunAudioTranscription.mockResolvedValue({
      text: "Resume el estado del servidor",
      routedModel: "whisper-large-v3",
      routedPlatform: "groq",
      latencyMs: 120,
    });

    mockRunChatCompletion.mockResolvedValue({
      response: { choices: [{ message: { role: "assistant", content: "Todos los servicios estan operativos." } }] },
      routedModel: "llama-3.3-70b-versatile",
      routedPlatform: "groq",
      latencyMs: 240,
    });

    mockRunAudioSpeech.mockResolvedValue({
      audioBase64: "UklGRiQAAABXQVZF",
      mimeType: "audio/mp3",
      routedModel: "melotts",
      routedPlatform: "cloudflare",
      latencyMs: 180,
    });

    const res = await sendJson(app, "POST", "/v1/pipelines/run", {
      pipelineId: "voice-to-reply",
      input: { audio: "data:audio/wav;base64,UklGRg==" },
    });

    expect(res.status).toBe(200);
    const body = res.body as {
      pipelineId: string;
      status: string;
      results: Array<{ step: string; status: string; provider: string; model: string }>;
      finalOutput: Record<string, unknown>;
    };

    expect(body.pipelineId).toBe("voice-to-reply");
    expect(body.status).toBe("ok");
    expect(body.results).toHaveLength(3);
    expect(body.results.map((r) => r.status)).toEqual(["ok", "ok", "ok"]);

    // Verifica que el texto transcrito llego al LLM y la respuesta del LLM llego al TTS
    expect(mockRunAudioTranscription).toHaveBeenCalledWith(
      expect.objectContaining({ audio: "data:audio/wav;base64,UklGRg==" }),
    );
    expect(mockRunChatCompletion).toHaveBeenCalledWith(
      expect.objectContaining({
        messages: [{ role: "user", content: "Resume el estado del servidor" }],
      }),
    );
    expect(mockRunAudioSpeech).toHaveBeenCalledWith(
      expect.objectContaining({ input: "Todos los servicios estan operativos." }),
    );

    // Verifica telemetria registrada
    const snapshot = realHealthMonitor.getSnapshot();
    expect(snapshot).toHaveLength(3);
    expect(snapshot.every((entry) => entry.successes === 1 && entry.failures === 0)).toBe(true);
  });

  it("soporta fallos parciales cuando continueOnError=true y penaliza en realHealthMonitor", async () => {
    mockRunChatCompletion.mockResolvedValue({
      response: { choices: [{ message: { role: "assistant", content: "Guion breve para escena 1" } }] },
      routedModel: "gpt-4o-mini",
      routedPlatform: "openai",
      latencyMs: 150,
    });

    const rateLimitErr = Object.assign(new Error("429 Too Many Requests"), {
      routedPlatform: "together",
      routedModel: "flux-schnell",
    });
    mockRunImageGeneration.mockRejectedValue(rateLimitErr);

    const res = await sendJson(app, "POST", "/v1/pipelines/run", {
      pipelineId: "prompt-to-visual-brief",
      input: { text: "Crea un concepto visual futurista" },
      continueOnError: true,
    });

    expect(res.status).toBe(200);
    const body = res.body as {
      status: string;
      results: Array<{ step: string; status: string; errorCategory?: string }>;
      finalOutput: Record<string, unknown>;
    };

    expect(body.status).toBe("partial_error");
    expect(body.results).toHaveLength(2);
    expect(body.results[0].status).toBe("ok");
    expect(body.results[1]).toMatchObject({
      step: "image",
      status: "error",
      errorCategory: "rate_limit",
    });
    expect(body.finalOutput.image).toBeNull();

    const penalty = realHealthMonitor.getPenalty("together", "flux-schnell");
    expect(penalty).toBeGreaterThan(0);
  });

  it("devuelve pipelineResults y partialOutput en el cuerpo HTTP cuando continueOnError=false", async () => {
    mockRunChatCompletion.mockResolvedValue({
      response: { choices: [{ message: { role: "assistant", content: "Guion breve para escena 1" } }] },
      routedModel: "gpt-4o-mini",
      routedPlatform: "openai",
      latencyMs: 150,
    });

    const rateLimitErr = Object.assign(new Error("429 Too Many Requests"), {
      routedPlatform: "together",
      routedModel: "flux-schnell",
    });
    mockRunImageGeneration.mockRejectedValue(rateLimitErr);

    const res = await sendJson(app, "POST", "/v1/pipelines/run", {
      pipelineId: "prompt-to-visual-brief",
      input: { text: "Crea un concepto visual futurista" },
      continueOnError: false,
    });

    expect(res.status).toBe(500);
    const body = res.body as {
      error: { message: string; type: string };
      pipelineResults: Array<{ step: string; status: string; errorCategory?: string }>;
      partialOutput: Record<string, unknown>;
    };
    expect(body.error.message).toBe("429 Too Many Requests");
    expect(body.pipelineResults).toHaveLength(2);
    expect(body.pipelineResults.map((r) => r.status)).toEqual(["ok", "error"]);
    expect(body.pipelineResults[1].errorCategory).toBe("rate_limit");
    expect(body.partialOutput.image).toBeNull();
    expect(body.partialOutput.prompt).toBeDefined();
  });

  it("ejecuta el pipeline search-and-synthesize encadenando SearXNG con el LLM", async () => {
    mockRunWebSearch.mockResolvedValue({
      query: "novedades searxng 2026",
      results: [
        {
          title: "SearXNG Docs",
          url: "https://docs.searxng.org",
          snippet: "Metabuscador privado autohospedado",
          engine: "duckduckgo",
        },
      ],
      text: "Resultados de busqueda web (SearXNG) para \"novedades searxng 2026\":\n\n[1] SearXNG Docs (https://docs.searxng.org)\nMetabuscador privado autohospedado",
      routedPlatform: "searxng",
      routedModel: "searvga-core",
      latencyMs: 85,
    });

    mockRunChatCompletion.mockResolvedValue({
      response: {
        choices: [{ message: { role: "assistant", content: "SearXNG es un metabuscador privado autohospedado." } }],
      },
      routedModel: "command-a-03-2025",
      routedPlatform: "cohere",
      latencyMs: 310,
    });

    const res = await sendJson(app, "POST", "/v1/pipelines/run", {
      pipelineId: "search-and-synthesize",
      input: { query: "novedades searxng 2026" },
    });

    expect(res.status).toBe(200);
    const body = res.body as {
      pipelineId: string;
      status: string;
      results: Array<{ step: string; provider: string; model: string }>;
    };

    expect(body.pipelineId).toBe("search-and-synthesize");
    expect(body.status).toBe("ok");
    expect(body.results[0]).toMatchObject({ step: "search", provider: "searxng", model: "searvga-core" });
    expect(mockRunWebSearch).toHaveBeenCalledWith(expect.objectContaining({ query: "novedades searxng 2026" }));
    expect(mockRunChatCompletion).toHaveBeenCalledWith(
      expect.objectContaining({
        messages: [
          {
            role: "user",
            content: expect.stringContaining("Metabuscador privado autohospedado"),
          },
        ],
      }),
    );
  });
});
