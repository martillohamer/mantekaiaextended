import { describe, it, expect, beforeAll } from "vitest";
import { initDb } from "../db/index.js";
import {
  createCustomPipeline,
  deleteCustomPipeline,
  getCustomPipelineById,
  listCustomPipelines,
} from "../lib/customPipelines.js";
import { formatSessionAsJson, formatSessionAsMarkdown } from "../lib/sessionExport.js";

describe("Fase 6: Presets Personalizados SQLite y Exportación", () => {
  beforeAll(() => {
    initDb(":memory:");
  });

  it("crea, lista, consulta y elimina presets personalizados en SQLite", () => {
    const created = createCustomPipeline({
      id: "investigacion-rapida",
      title: "Investigación Rápida",
      description: "Busca en SearXNG y resume en perfil rápido",
      defaultProfile: "fast",
      steps: [
        { type: "search", outputKey: "step_0" },
        { type: "llm", inputKey: "step_0", outputKey: "step_1" },
      ],
    });

    expect(created.id).toBe("investigacion-rapida");
    expect(created.defaultProfile).toBe("fast");

    const found = getCustomPipelineById("investigacion-rapida");
    expect(found?.steps).toHaveLength(2);

    const all = listCustomPipelines();
    expect(all.some((p) => p.id === "investigacion-rapida")).toBe(true);

    expect(deleteCustomPipeline("investigacion-rapida")).toBe(true);
    expect(getCustomPipelineById("investigacion-rapida")).toBeNull();
  });

  it("formatea sesiones en Markdown y JSON con metadatos completos", () => {
    const messages = [
      { role: "user" as const, content: "Resume estado de Linux 6.12", timestamp: 1733076000000, pipelineId: "search-and-synthesize" },
      { role: "assistant" as const, content: "Linux 6.12 incorpora sched_ext y mejoras en tiempo real.", timestamp: 1733076005000, pipelineId: "search-and-synthesize" },
    ];

    const md = formatSessionAsMarkdown("ses_export_01", messages);
    expect(md).toContain("# Sesión Conversacional · ses_export_01");
    expect(md).toContain("SearXNG Buscador RePrivada 2 Plus");
    expect(md).toContain("sched_ext");

    const json = formatSessionAsJson("ses_export_01", messages);
    expect(json.sessionId).toBe("ses_export_01");
    expect(json.messageCount).toBe(2);
    expect(json.messages).toHaveLength(2);
  });
});
