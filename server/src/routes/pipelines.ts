import { Router, type Request } from "express";
import { ZodError } from "zod";
import { runPipeline } from "../lib/runPipeline.js";
import { normalizeRoutingProfile, ROUTING_PROFILES } from "../lib/routingProfiles.js";
import { responseCache } from "../lib/responseCache.js";
import { sessionMemory } from "../lib/sessionMemory.js";
import {
  createCustomPipeline,
  deleteCustomPipeline,
  getCustomPipelineById,
  listCustomPipelines,
} from "../lib/customPipelines.js";
import { formatSessionAsJson, formatSessionAsMarkdown } from "../lib/sessionExport.js";
import {
  clearPipelineRuns,
  deletePipelineRun,
  formatRunAsMarkdown,
  getPipelineRunById,
  listPipelineRuns,
} from "../lib/pipelineHistory.js";

import {
  createPipelineSchedule,
  deletePipelineSchedule,
  dispatchScheduleWebhook,
  executeScheduleNow,
  listPipelineSchedules,
  updatePipelineSchedule,
} from "../lib/pipelineScheduler.js";

import { pipelineHardeningMiddleware } from "../middleware/pipelineHardening.js";
import { buildOpenApiSpec } from "../lib/openapiSpec.js";

const router = Router();
router.use("/v1", pipelineHardeningMiddleware);
router.get("/v1/openapi.json", (req, res) => res.json(buildOpenApiSpec(`${req.protocol}://${req.get("host") || "localhost:3005"}`)));

const predefinedPipelines = [
  {
    id: "voice-to-reply",
    steps: [
      { type: "stt", outputKey: "transcription" },
      { type: "llm", inputKey: "transcription", outputKey: "response" },
      { type: "tts", inputKey: "response", outputKey: "audio" },
    ],
  },
  {
    id: "prompt-to-visual-brief",
    steps: [
      { type: "llm", outputKey: "prompt" },
      { type: "image", inputKey: "prompt", outputKey: "image" },
    ],
  },
  {
    id: "voice-brief",
    steps: [
      { type: "stt", outputKey: "transcription" },
      { type: "llm", inputKey: "transcription", outputKey: "script" },
      { type: "tts", inputKey: "script", outputKey: "audio" },
      { type: "image", inputKey: "script", outputKey: "image" },
    ],
  },
  {
    id: "search-and-synthesize",
    steps: [
      { type: "search", outputKey: "searchResults" },
      { type: "llm", inputKey: "searchResults", outputKey: "answer" },
    ],
  },
  {
    id: "search-voice-brief",
    steps: [
      { type: "search", outputKey: "searchResults" },
      { type: "llm", inputKey: "searchResults", outputKey: "script" },
      { type: "tts", inputKey: "script", outputKey: "audio" },
    ],
  },
];

function resolveStepsAndProfile(req: Request) {
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const pipelineId = typeof body.pipelineId === "string" ? body.pipelineId : undefined;
  const sessionId = typeof body.sessionId === "string" ? body.sessionId : undefined;
  const headerProfile = req.headers["x-routing-profile"];

  let steps;
  let defaultCustomProfile;
  if (pipelineId) {
    const builtin = predefinedPipelines.find((p) => p.id === pipelineId);
    if (builtin) {
      steps = builtin.steps;
    } else {
      const custom = getCustomPipelineById(pipelineId);
      if (!custom) {
        return { error: "Pipeline not found" as const };
      }
      steps = custom.steps;
      defaultCustomProfile = custom.defaultProfile;
    }
  } else {
    steps = body.steps;
  }

  const routingProfile = normalizeRoutingProfile(
    body.routingProfile ?? headerProfile ?? defaultCustomProfile
  );

  return {
    pipelineId,
    sessionId,
    steps,
    input: body.input,
    continueOnError: body.continueOnError,
    bypassCache: Boolean(body.bypassCache),
    routingProfile,
  };
}

router.get("/v1/pipelines", (_req, res) => {
  res.json({
    pipelines: predefinedPipelines.map((p) => p.id),
    customPipelines: listCustomPipelines(),
    routingProfiles: ROUTING_PROFILES,
  });
});

router.get("/v1/pipelines/custom", (_req, res) => {
  res.json({ customPipelines: listCustomPipelines() });
});

router.post("/v1/pipelines/custom", (req, res, next) => {
  try {
    const created = createCustomPipeline(req.body);
    res.status(201).json({ pipeline: created });
  } catch (err) {
    if (err instanceof ZodError) {
      res.status(400).json({ error: "Payload de pipeline personalizado inválido", details: err.issues });
      return;
    }
    next(err);
  }
});

router.delete("/v1/pipelines/custom/:id", (req, res) => {
  const id = String(req.params.id || "").trim();
  const deleted = deleteCustomPipeline(id);
  if (!deleted) {
    res.status(404).json({ error: "Pipeline personalizado no encontrado", id });
    return;
  }
  res.json({ id, deleted: true });
});

// Historial persistente de ejecuciones (Fase 7)
router.get("/v1/pipelines/history", (req, res) => {
  const pipelineId = typeof req.query.pipelineId === "string" ? req.query.pipelineId : undefined;
  const status = typeof req.query.status === "string" ? req.query.status : undefined;
  const q = typeof req.query.q === "string" ? req.query.q : undefined;
  const limit = req.query.limit ? Number(req.query.limit) : 30;
  res.json({
    runs: listPipelineRuns({ pipelineId, status, q, limit }),
  });
});

router.get("/v1/pipelines/history/:id", (req, res) => {
  const id = String(req.params.id || "").trim();
  const run = getPipelineRunById(id);
  if (!run) {
    res.status(404).json({ error: "Ejecución no encontrada", id });
    return;
  }
  res.json({ run });
});

router.get("/v1/pipelines/history/:id/export", (req, res) => {
  const id = String(req.params.id || "").trim();
  const format = String(req.query.format || "md").toLowerCase();
  const run = getPipelineRunById(id);
  if (!run) {
    res.status(404).json({ error: "Ejecución no encontrada", id });
    return;
  }
  if (format === "json") {
    res.setHeader("Content-Disposition", `attachment; filename="${run.id}.json"`);
    res.json(run);
    return;
  }
  const md = formatRunAsMarkdown(run);
  res.setHeader("Content-Type", "text/markdown; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${run.id}.md"`);
  res.send(md);
});

router.delete("/v1/pipelines/history/:id", (req, res) => {
  const id = String(req.params.id || "").trim();
  const deleted = deletePipelineRun(id);
  if (!deleted) {
    res.status(404).json({ error: "Ejecución no encontrada", id });
    return;
  }
  res.json({ id, deleted: true });
});

router.delete("/v1/pipelines/history", (_req, res) => {
  const cleared = clearPipelineRuns();
  res.json({ cleared });
});

router.get("/v1/cache/stats", (_req, res) => {
  res.json(responseCache.getStats());
});

router.post("/v1/cache/clear", (req, res) => {
  const ns = req.body?.namespace;
  const namespace = ns === "search" || ns === "llm" ? ns : undefined;
  const cleared = responseCache.clear(namespace);
  res.json({ cleared, stats: responseCache.getStats() });
});

router.get("/v1/sessions", (_req, res) => {
  res.json({ sessions: sessionMemory.listSummaries() });
});

router.get("/v1/sessions/:sessionId", (req, res) => {
  const sessionId = String(req.params.sessionId || "").trim();
  res.json({
    sessionId,
    messages: sessionMemory.getMessages(sessionId),
  });
});

router.get("/v1/sessions/:sessionId/export", (req, res) => {
  const sessionId = String(req.params.sessionId || "").trim();
  const format = String(req.query.format || "md").toLowerCase();
  const messages = sessionMemory.getMessages(sessionId);

  if (format === "json") {
    res.setHeader("Content-Disposition", `attachment; filename="${sessionId}.json"`);
    res.json(formatSessionAsJson(sessionId, messages));
    return;
  }

  const md = formatSessionAsMarkdown(sessionId, messages);
  res.setHeader("Content-Type", "text/markdown; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${sessionId}.md"`);
  res.send(md);
});

router.delete("/v1/sessions/:sessionId", (req, res) => {
  const sessionId = String(req.params.sessionId || "").trim();
  const deleted = sessionMemory.clear(sessionId);
  res.json({ sessionId, deleted });
});

router.post("/v1/pipelines/run", async (req, res, next) => {
  try {
    const resolved = resolveStepsAndProfile(req);
    if ("error" in resolved) {
      return res.status(404).json({ error: resolved.error });
    }

    const result = await runPipeline(resolved);
    const anyCacheHit = result.results.some((r) => r.cached === true);
    res.setHeader("X-Cache", anyCacheHit ? "HIT" : "MISS");
    res.json(result);
  } catch (error) {
    next(error);
  }
});

router.post("/v1/pipelines/run/stream", async (req, res) => {
  const resolved = resolveStepsAndProfile(req);
  if ("error" in resolved) {
    res.status(404).json({ error: resolved.error });
    return;
  }

  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  if (typeof res.flushHeaders === "function") {
    res.flushHeaders();
  }

  const sendSse = (event: string, payload: unknown) => {
    if (res.writableEnded) return;
    res.write(`event: ${event}\n`);
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  try {
    await runPipeline(resolved, {
      onEvent: (evt) => {
        sendSse(evt.type, evt);
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    sendSse("pipeline_error", {
      type: "pipeline_error",
      error: message,
      timestamp: Date.now(),
    });
  } finally {
    if (!res.writableEnded) {
      res.end();
    }
  }
});


// Automatización programada (Cron / Intervalos) y Webhooks (Fase 8)
router.get("/v1/pipelines/schedules", (_req, res) => {
  res.json({ schedules: listPipelineSchedules() });
});

router.post("/v1/pipelines/schedules", (req, res, next) => {
  try {
    const schedule = createPipelineSchedule(req.body);
    res.status(201).json({ schedule });
  } catch (err) {
    if (err instanceof ZodError) {
      res.status(400).json({ error: "Payload de tarea programada inválido", details: err.issues });
      return;
    }
    next(err);
  }
});

router.patch("/v1/pipelines/schedules/:id", (req, res) => {
  const id = String(req.params.id || "").trim();
  const updated = updatePipelineSchedule(id, req.body ?? {});
  if (!updated) {
    res.status(404).json({ error: "Tarea programada no encontrada", id });
    return;
  }
  res.json({ schedule: updated });
});

router.post("/v1/pipelines/schedules/:id/run-now", async (req, res, next) => {
  try {
    const id = String(req.params.id || "").trim();
    const dryRun = Boolean(req.body?.dryRun);
    const outcome = await executeScheduleNow(id, { dryRun });
    res.json(outcome);
  } catch (err) {
    next(err);
  }
});

router.post("/v1/pipelines/schedules/test-webhook", async (req, res, next) => {
  try {
    const body = req.body ?? {};
    const webhookUrl = String(body.webhookUrl || "").trim();
    if (!webhookUrl) {
      res.status(400).json({ error: "webhookUrl es obligatorio" });
      return;
    }
    const result = await dispatchScheduleWebhook({
      webhookUrl,
      webhookType: body.webhookType || "generic",
      webhookSecret: body.webhookSecret,
      telegramChatId: body.telegramChatId,
      scheduleName: body.scheduleName || "Prueba SearXNG RePrivada 2 Plus",
      pipelineId: body.pipelineId || "search-and-synthesize",
      status: "ok",
      summaryText: "Mensaje de verificación desde SearXNG Buscador RePrivada 2 Plus (Fase 8).",
    });
    res.json({ result });
  } catch (err) {
    next(err);
  }
});

router.delete("/v1/pipelines/schedules/:id", (req, res) => {
  const id = String(req.params.id || "").trim();
  const deleted = deletePipelineSchedule(id);
  if (!deleted) {
    res.status(404).json({ error: "Tarea programada no encontrada", id });
    return;
  }
  res.json({ id, deleted: true });
});

export default router;
