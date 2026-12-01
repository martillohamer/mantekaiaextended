import { describe, it, expect, beforeAll } from "vitest";
import { initDb } from "../db/index.js";
import {
  clearPipelineRuns,
  deletePipelineRun,
  formatRunAsMarkdown,
  getPipelineRunById,
  listPipelineRuns,
  savePipelineRun,
} from "../lib/pipelineHistory.js";

describe("Fase 7: Historial persistente de ejecuciones (pipeline_runs)", () => {
  beforeAll(() => {
    initDb(":memory:");
  });

  it("guarda, filtra, consulta, exporta y elimina ejecuciones en SQLite", () => {
    clearPipelineRuns();

    const saved = savePipelineRun({
      pipelineId: "search-and-synthesize",
      sessionId: "ses_hist_01",
      routingProfile: "reasoning",
      status: "ok",
      totalLatencyMs: 840,
      input: { query: "Novedades kernel Linux 6.13" },
      results: [
        {
          step: "search",
          outputKey: "searchResults",
          status: "ok",
          provider: "searxng",
          model: "searxng-local",
          latencyMs: 210,
          output: { results: [{ title: "Linux 6.13", url: "https://kernel.org", snippet: "Notas oficiales" }] },
        },
        {
          step: "llm",
          outputKey: "answer",
          status: "ok",
          provider: "groq",
          model: "llama-3.3-70b-versatile",
          latencyMs: 630,
          output: { text: "Resumen técnico sobre Linux 6.13." },
        },
      ],
    });

    expect(saved.id).toMatch(/^run_/);

    const listed = listPipelineRuns({ pipelineId: "search-and-synthesize", q: "Linux 6.13" });
    expect(listed).toHaveLength(1);
    expect(listed[0].stepCount).toBe(2);

    const detail = getPipelineRunById(saved.id);
    expect(detail?.results).toHaveLength(2);

    const md = formatRunAsMarkdown(detail!);
    expect(md).toContain("# Informe de Ejecución · search-and-synthesize");
    expect(md).toContain("Resumen técnico sobre Linux 6.13.");

    expect(deletePipelineRun(saved.id)).toBe(true);
    expect(getPipelineRunById(saved.id)).toBeNull();
  });
});
