import crypto from "crypto";
import { getDb } from "../db/index.js";
import type { RoutingProfile } from "./routingProfiles.js";
import type { PipelineStepResult } from "./runPipeline.js";

export interface PipelineRunHistoryRecord {
  id: string;
  pipelineId: string;
  sessionId?: string;
  routingProfile: RoutingProfile;
  status: "ok" | "partial_error" | "error";
  totalLatencyMs: number;
  inputSummary: string;
  input: Record<string, unknown>;
  results: PipelineStepResult[];
  createdAt: number;
}

export interface PipelineRunHistorySummary {
  id: string;
  pipelineId: string;
  sessionId?: string;
  routingProfile: RoutingProfile;
  status: "ok" | "partial_error" | "error";
  totalLatencyMs: number;
  inputSummary: string;
  stepCount: number;
  createdAt: number;
}

function ensureHistoryTable(): void {
  const db = getDb();
  db.exec(`
    CREATE TABLE IF NOT EXISTS pipeline_runs (
      id TEXT PRIMARY KEY,
      pipeline_id TEXT NOT NULL,
      session_id TEXT,
      routing_profile TEXT NOT NULL DEFAULT "auto",
      status TEXT NOT NULL,
      total_latency_ms INTEGER NOT NULL DEFAULT 0,
      input_summary TEXT NOT NULL DEFAULT "",
      input_json TEXT NOT NULL DEFAULT "{}",
      results_json TEXT NOT NULL DEFAULT "[]",
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_pipeline_runs_created ON pipeline_runs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_pipeline_runs_pipeline ON pipeline_runs(pipeline_id);
  `);
}

function sanitizeResultsForStorage(results: PipelineStepResult[]): PipelineStepResult[] {
  return results.map((step) => {
    if (!step.output || typeof step.output !== "object") return step;
    const cloned: Record<string, unknown> = { ...(step.output as Record<string, unknown>) };
    if (typeof cloned.audioBase64 === "string" && cloned.audioBase64.length > 1024) {
      cloned.audioBase64 = undefined;
      cloned.audioOmitted = true;
    }
    if (typeof cloned.imageBase64 === "string" && cloned.imageBase64.length > 1024) {
      cloned.imageBase64 = undefined;
      cloned.imageOmitted = true;
    }
    return { ...step, output: cloned };
  });
}

function sanitizeInputForStorage(input: Record<string, unknown>): Record<string, unknown> {
  const cloned: Record<string, unknown> = { ...input };
  if (typeof cloned.audio === "string" && cloned.audio.length > 1024) {
    delete cloned.audio;
  }
  return cloned;
}

export function buildInputSummary(input: Record<string, unknown>): string {
  const candidates = [input.query, input.prompt, input.text, input.input];
  for (const val of candidates) {
    if (typeof val === "string" && val.trim()) {
      return val.trim().slice(0, 180);
    }
  }
  if (typeof input.audio === "string" && input.audio.length > 0) {
    return "[Entrada de audio STT]";
  }
  return "(Sin texto de entrada)";
}

export function savePipelineRun(params: {
  pipelineId?: string;
  sessionId?: string;
  routingProfile: RoutingProfile;
  status: "ok" | "partial_error" | "error";
  totalLatencyMs: number;
  input?: Record<string, unknown>;
  results: PipelineStepResult[];
}): PipelineRunHistoryRecord {
  ensureHistoryTable();
  const db = getDb();
  const id = `run_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`;
  const createdAt = Date.now();
  const pipelineId = params.pipelineId || "ad-hoc";
  const safeInput = sanitizeInputForStorage(params.input ?? {});
  const safeResults = sanitizeResultsForStorage(params.results);
  const inputSummary = buildInputSummary(params.input ?? {});

  db.prepare(
    `INSERT INTO pipeline_runs
      (id, pipeline_id, session_id, routing_profile, status, total_latency_ms, input_summary, input_json, results_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    pipelineId,
    params.sessionId ?? null,
    params.routingProfile,
    params.status,
    Math.max(0, Math.round(params.totalLatencyMs)),
    inputSummary,
    JSON.stringify(safeInput),
    JSON.stringify(safeResults),
    createdAt
  );

  // Mantener un máximo de 250 ejecuciones recientes
  db.prepare(
    `DELETE FROM pipeline_runs WHERE id NOT IN (
      SELECT id FROM pipeline_runs ORDER BY created_at DESC LIMIT 250
    )`
  ).run();

  return {
    id,
    pipelineId,
    sessionId: params.sessionId,
    routingProfile: params.routingProfile,
    status: params.status,
    totalLatencyMs: Math.max(0, Math.round(params.totalLatencyMs)),
    inputSummary,
    input: safeInput,
    results: safeResults,
    createdAt,
  };
}

export function listPipelineRuns(filters?: {
  pipelineId?: string;
  status?: string;
  q?: string;
  limit?: number;
}): PipelineRunHistorySummary[] {
  ensureHistoryTable();
  const db = getDb();
  const clauses: string[] = [];
  const args: unknown[] = [];

  if (filters?.pipelineId && filters.pipelineId !== "all") {
    clauses.push("pipeline_id = ?");
    args.push(filters.pipelineId);
  }
  if (filters?.status && filters.status !== "all") {
    clauses.push("status = ?");
    args.push(filters.status);
  }
  if (filters?.q && filters.q.trim()) {
    clauses.push("(input_summary LIKE ? OR pipeline_id LIKE ?)");
    const pattern = `%${filters.q.trim()}%`;
    args.push(pattern, pattern);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  const limit = Math.min(Math.max(filters?.limit ?? 30, 1), 100);
  args.push(limit);

  const rows = db
    .prepare(
      `SELECT id, pipeline_id, session_id, routing_profile, status, total_latency_ms, input_summary, results_json, created_at
       FROM pipeline_runs
       ${whereSql}
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .all(...args) as Array<{
      id: string;
      pipeline_id: string;
      session_id: string | null;
      routing_profile: RoutingProfile;
      status: "ok" | "partial_error" | "error";
      total_latency_ms: number;
      input_summary: string;
      results_json: string;
      created_at: number;
    }>;

  return rows.map((row) => {
    let stepCount = 0;
    try {
      const arr = JSON.parse(row.results_json);
      if (Array.isArray(arr)) stepCount = arr.length;
    } catch {
      stepCount = 0;
    }
    return {
      id: row.id,
      pipelineId: row.pipeline_id,
      sessionId: row.session_id ?? undefined,
      routingProfile: row.routing_profile,
      status: row.status,
      totalLatencyMs: row.total_latency_ms,
      inputSummary: row.input_summary,
      stepCount,
      createdAt: row.created_at,
    };
  });
}

export function getPipelineRunById(id: string): PipelineRunHistoryRecord | null {
  ensureHistoryTable();
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, pipeline_id, session_id, routing_profile, status, total_latency_ms, input_summary, input_json, results_json, created_at
       FROM pipeline_runs WHERE id = ?`
    )
    .get(id) as
    | {
        id: string;
        pipeline_id: string;
        session_id: string | null;
        routing_profile: RoutingProfile;
        status: "ok" | "partial_error" | "error";
        total_latency_ms: number;
        input_summary: string;
        input_json: string;
        results_json: string;
        created_at: number;
      }
    | undefined;

  if (!row) return null;
  return {
    id: row.id,
    pipelineId: row.pipeline_id,
    sessionId: row.session_id ?? undefined,
    routingProfile: row.routing_profile,
    status: row.status,
    totalLatencyMs: row.total_latency_ms,
    inputSummary: row.input_summary,
    input: JSON.parse(row.input_json) as Record<string, unknown>,
    results: JSON.parse(row.results_json) as PipelineStepResult[],
    createdAt: row.created_at,
  };
}

export function deletePipelineRun(id: string): boolean {
  ensureHistoryTable();
  const db = getDb();
  return db.prepare("DELETE FROM pipeline_runs WHERE id = ?").run(id).changes > 0;
}

export function clearPipelineRuns(): number {
  ensureHistoryTable();
  const db = getDb();
  return db.prepare("DELETE FROM pipeline_runs").run().changes;
}

export function formatRunAsMarkdown(run: PipelineRunHistoryRecord): string {
  const lines: string[] = [
    `# Informe de Ejecución · ${run.pipelineId}`,
    "",
    `- **ID de Ejecución:** \`${run.id}\``,
    `- **Pipeline:** \`${run.pipelineId}\``,
    `- **Perfil de enrutamiento:** \`${run.routingProfile}\``,
    `- **Estado:** ${run.status}`,
    `- **Latencia total:** ${run.totalLatencyMs} ms`,
    `- **Entrada:** ${run.inputSummary}`,
    `- **Fecha:** ${new Date(run.createdAt).toISOString()}`,
    "",
    "---",
    "",
  ];

  run.results.forEach((step, idx) => {
    const out = (step.output && typeof step.output === "object" ? step.output : {}) as Record<string, unknown>;
    lines.push(
      `## Paso ${idx + 1}: ${step.step.toUpperCase()} (${step.status} · ${step.latencyMs} ms${step.cached ? " · CACHE HIT" : ""})`
    );
    lines.push("");
    if (step.provider) {
      lines.push(`- **Proveedor / Modelo:** \`${step.provider}${step.model ? ` / ${step.model}` : ""}\``);
    }
    if (step.error) {
      lines.push(`- **Error:** ${step.error}`);
    }
    if (Array.isArray(out.results)) {
      lines.push("");
      lines.push("### Fuentes SearXNG");
      (out.results as Array<{ title: string; url: string; snippet: string }>).forEach((h, i) => {
        lines.push(`${i + 1}. [${h.title}](${h.url}) — ${h.snippet}`);
      });
    }
    const textContent =
      typeof out.text === "string"
        ? out.text
        : Array.isArray(out.choices) && out.choices[0]?.message?.content
          ? String(out.choices[0].message.content)
          : "";
    if (textContent && step.step !== "search") {
      lines.push("");
      lines.push(textContent);
    }
    lines.push("");
  });

  return lines.join("\n");
}
