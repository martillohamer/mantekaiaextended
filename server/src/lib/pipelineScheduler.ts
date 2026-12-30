import crypto from "crypto";
import { auditPipelineCreativeOutput } from "./creativeContracts.js";
import { z } from "zod";
import { getDb } from "../db/index.js";
import { normalizeRoutingProfile, type RoutingProfile } from "./routingProfiles.js";
import { runPipeline, type PipelineRunResult } from "./runPipeline.js";
import { getCustomPipelineById } from "./customPipelines.js";

export type WebhookTargetType = "generic" | "discord" | "telegram" | "n8n";
export type ScheduleOutputFormat = "summary" | "voice_script" | "draft";

export interface PipelineScheduleRecord {
  id: string;
  name: string;
  pipelineId: string;
  routingProfile: RoutingProfile;
  input: Record<string, unknown>;
  intervalMinutes: number;
  cronExpr?: string;
  webhookUrl?: string;
  webhookType: WebhookTargetType;
  outputFormat?: ScheduleOutputFormat;
  onlyNotifyOnChange?: boolean;
  saveQuota?: boolean;
  lastSummaryHash?: string;
  webhookSecret?: string;
  telegramChatId?: string;
  enabled: boolean;
  lastRunAt?: number;
  nextRunAt: number;
  lastStatus?: "ok" | "partial_error" | "error";
  lastError?: string;
  runCount: number;
  createdAt: number;
}

const createScheduleSchema = z.object({
  name: z.string().min(2).max(100),
  pipelineId: z.string().min(1).max(100),
  routingProfile: z.enum(["auto", "fast", "reasoning", "cheap"]).optional(),
  input: z.record(z.any()).optional(),
  intervalMinutes: z.number().int().min(1).max(43200).optional(),
  cronExpr: z.string().max(64).optional(),
  webhookUrl: z.string().url().optional().or(z.literal("")),
  webhookType: z.enum(["generic", "discord", "telegram", "n8n"]).optional(),
  outputFormat: z.enum(["summary", "voice_script", "draft"]).optional(),
  onlyNotifyOnChange: z.boolean().optional(),
  saveQuota: z.boolean().optional(),
  webhookSecret: z.string().max(256).optional(),
  telegramChatId: z.string().max(128).optional(),
  enabled: z.boolean().optional(),
});

const BUILTIN_STEPS: Record<string, Array<{ type: string; inputKey?: string; outputKey: string }>> = {
  "voice-to-reply": [
    { type: "stt", outputKey: "transcription" },
    { type: "llm", inputKey: "transcription", outputKey: "response" },
    { type: "tts", inputKey: "response", outputKey: "audio" },
  ],
  "prompt-to-visual-brief": [
    { type: "llm", outputKey: "prompt" },
    { type: "image", inputKey: "prompt", outputKey: "image" },
  ],
  "voice-brief": [
    { type: "stt", outputKey: "transcription" },
    { type: "llm", inputKey: "transcription", outputKey: "script" },
    { type: "tts", inputKey: "script", outputKey: "audio" },
    { type: "image", inputKey: "script", outputKey: "image" },
  ],
  "search-and-synthesize": [
    { type: "search", outputKey: "searchResults" },
    { type: "llm", inputKey: "searchResults", outputKey: "answer" },
  ],
  "search-voice-brief": [
    { type: "search", outputKey: "searchResults" },
    { type: "llm", inputKey: "searchResults", outputKey: "script" },
    { type: "tts", inputKey: "script", outputKey: "audio" },
  ],
};

function ensureSchedulesTable(): void {
  const db = getDb();
  db.exec(`
    CREATE TABLE IF NOT EXISTS pipeline_schedules (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      pipeline_id TEXT NOT NULL,
      routing_profile TEXT NOT NULL DEFAULT "auto",
      input_json TEXT NOT NULL DEFAULT "{}",
      interval_minutes INTEGER NOT NULL DEFAULT 60,
      cron_expr TEXT,
      webhook_url TEXT,
      webhook_type TEXT NOT NULL DEFAULT "generic",
      output_format TEXT NOT NULL DEFAULT "summary",
      only_notify_on_change INTEGER NOT NULL DEFAULT 0,
      save_quota INTEGER NOT NULL DEFAULT 0,
      last_summary_hash TEXT,
      webhook_secret TEXT,
      telegram_chat_id TEXT,
      enabled INTEGER NOT NULL DEFAULT 1,
      last_run_at INTEGER,
      next_run_at INTEGER NOT NULL,
      last_status TEXT,
      last_error TEXT,
      run_count INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_pipeline_schedules_next ON pipeline_schedules(enabled, next_run_at);
  `);

  const columns = db.prepare("PRAGMA table_info(pipeline_schedules)").all() as Array<{ name: string }>;
  const existing = new Set(columns.map((c) => c.name));
  const migrations: Array<[string, string]> = [
    ["output_format", 'TEXT NOT NULL DEFAULT "summary"'],
    ["only_notify_on_change", "INTEGER NOT NULL DEFAULT 0"],
    ["save_quota", "INTEGER NOT NULL DEFAULT 0"],
    ["last_summary_hash", "TEXT"],
    ["webhook_secret", "TEXT"],
    ["telegram_chat_id", "TEXT"],
  ];

  for (const [col, ddl] of migrations) {
    if (!existing.has(col)) {
      db.exec(`ALTER TABLE pipeline_schedules ADD COLUMN ${col} ${ddl}`);
    }
  }
}

function matchCronField(expr: string, value: number): boolean {
  const trimmed = expr.trim();
  if (trimmed === "*") return true;
  if (trimmed.startsWith("*/")) {
    const step = Number(trimmed.slice(2));
    return Number.isFinite(step) && step > 0 && value % step === 0;
  }
  const parts = trimmed.split(",");
  for (const part of parts) {
    if (part.includes("-")) {
      const [a, b] = part.split("-").map(Number);
      if (Number.isFinite(a) && Number.isFinite(b) && value >= a && value <= b) return true;
    } else if (Number(part) === value) {
      return true;
    }
  }
  return false;
}

export function computeNextRunAt(fromMs: number, intervalMinutes: number, cronExpr?: string): number {
  const cleanCron = cronExpr?.trim();
  if (cleanCron) {
    const fields = cleanCron.split(/\s+/);
    if (fields.length === 5) {
      const [minF, hourF, domF, monF, dowF] = fields;
      const candidate = new Date(fromMs);
      candidate.setSeconds(0, 0);
      candidate.setMinutes(candidate.getMinutes() + 1);
      // Buscar próxima coincidencia en los próximos 31 días (44.640 minutos)
      for (let i = 0; i < 44640; i++) {
        const m = candidate.getMinutes();
        const h = candidate.getHours();
        const dom = candidate.getDate();
        const mon = candidate.getMonth() + 1;
        const dow = candidate.getDay();
        if (
          matchCronField(minF, m) &&
          matchCronField(hourF, h) &&
          matchCronField(domF, dom) &&
          matchCronField(monF, mon) &&
          matchCronField(dowF, dow)
        ) {
          return candidate.getTime();
        }
        candidate.setMinutes(candidate.getMinutes() + 1);
      }
    }
  }
  const safeMinutes = Math.max(1, intervalMinutes || 60);
  return fromMs + safeMinutes * 60_000;
}

function rowToSchedule(row: Record<string, unknown>): PipelineScheduleRecord {
  return {
    id: String(row.id),
    name: String(row.name),
    pipelineId: String(row.pipeline_id),
    routingProfile: normalizeRoutingProfile(row.routing_profile),
    input: JSON.parse(String(row.input_json || "{}")) as Record<string, unknown>,
    intervalMinutes: Number(row.interval_minutes || 60),
    cronExpr: row.cron_expr ? String(row.cron_expr) : undefined,
    webhookUrl: row.webhook_url ? String(row.webhook_url) : undefined,
    webhookType: (row.webhook_type as WebhookTargetType) || "generic",
    outputFormat: (row.output_format as ScheduleOutputFormat) || "summary",
    onlyNotifyOnChange: Number(row.only_notify_on_change) === 1,
    saveQuota: Number(row.save_quota) === 1,
    lastSummaryHash: row.last_summary_hash ? String(row.last_summary_hash) : undefined,
    webhookSecret: row.webhook_secret ? String(row.webhook_secret) : undefined,
    telegramChatId: row.telegram_chat_id ? String(row.telegram_chat_id) : undefined,
    enabled: Number(row.enabled) === 1,
    lastRunAt: row.last_run_at ? Number(row.last_run_at) : undefined,
    nextRunAt: Number(row.next_run_at),
    lastStatus: row.last_status ? (String(row.last_status) as "ok" | "partial_error" | "error") : undefined,
    lastError: row.last_error ? String(row.last_error) : undefined,
    runCount: Number(row.run_count || 0),
    createdAt: Number(row.created_at),
  };
}

export function listPipelineSchedules(): PipelineScheduleRecord[] {
  ensureSchedulesTable();
  const db = getDb();
  const rows = db
    .prepare("SELECT * FROM pipeline_schedules ORDER BY created_at DESC")
    .all() as Array<Record<string, unknown>>;
  return rows.map(rowToSchedule);
}

export function getPipelineScheduleById(id: string): PipelineScheduleRecord | null {
  ensureSchedulesTable();
  const db = getDb();
  const row = db
    .prepare("SELECT * FROM pipeline_schedules WHERE id = ?")
    .get(id) as Record<string, unknown> | undefined;
  return row ? rowToSchedule(row) : null;
}

export function createPipelineSchedule(rawInput: unknown): PipelineScheduleRecord {
  ensureSchedulesTable();
  const parsed = createScheduleSchema.parse(rawInput);
  const db = getDb();
  const id = `sched_${Date.now().toString(36)}_${crypto.randomBytes(2).toString("hex")}`;
  const createdAt = Date.now();
  const intervalMinutes = parsed.intervalMinutes ?? 60;
  const cronExpr = parsed.cronExpr?.trim() || undefined;
  const nextRunAt = computeNextRunAt(createdAt, intervalMinutes, cronExpr);
  const routingProfile = normalizeRoutingProfile(parsed.routingProfile);
  const webhookUrl = parsed.webhookUrl?.trim() || undefined;
  const webhookType: WebhookTargetType = parsed.webhookType ?? "generic";
  const outputFormat: ScheduleOutputFormat = parsed.outputFormat ?? "summary";
  const onlyNotifyOnChange = Boolean(parsed.onlyNotifyOnChange);
  const saveQuota = Boolean(parsed.saveQuota);
  const enabled = parsed.enabled !== false;

  db.prepare(
    `INSERT INTO pipeline_schedules
      (id, name, pipeline_id, routing_profile, input_json, interval_minutes, cron_expr, webhook_url, webhook_type, output_format, only_notify_on_change, save_quota, webhook_secret, telegram_chat_id, enabled, next_run_at, run_count, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
  ).run(
    id,
    parsed.name.trim(),
    parsed.pipelineId.trim(),
    routingProfile,
    JSON.stringify(parsed.input ?? {}),
    intervalMinutes,
    cronExpr ?? null,
    webhookUrl ?? null,
    webhookType,
    outputFormat,
    onlyNotifyOnChange ? 1 : 0,
    saveQuota ? 1 : 0,
    parsed.webhookSecret?.trim() || null,
    parsed.telegramChatId?.trim() || null,
    enabled ? 1 : 0,
    nextRunAt,
    createdAt
  );

  return getPipelineScheduleById(id)!;
}

export function updatePipelineSchedule(
  id: string,
  patch: {
    name?: string;
    routingProfile?: RoutingProfile;
    enabled?: boolean;
    intervalMinutes?: number;
    cronExpr?: string;
    webhookUrl?: string;
    outputFormat?: ScheduleOutputFormat;
    onlyNotifyOnChange?: boolean;
    saveQuota?: boolean;
    telegramChatId?: string;
  }
): PipelineScheduleRecord | null {
  ensureSchedulesTable();
  const existing = getPipelineScheduleById(id);
  if (!existing) return null;
  const db = getDb();

  const name = typeof patch.name === "string" && patch.name.trim() ? patch.name.trim() : existing.name;
  const routingProfile = patch.routingProfile ? normalizeRoutingProfile(patch.routingProfile) : existing.routingProfile;
  const enabled = typeof patch.enabled === "boolean" ? patch.enabled : existing.enabled;
  const intervalMinutes =
    typeof patch.intervalMinutes === "number" && patch.intervalMinutes >= 1
      ? patch.intervalMinutes
      : existing.intervalMinutes;
  const cronExpr =
    typeof patch.cronExpr === "string" ? patch.cronExpr.trim() || undefined : existing.cronExpr;
  const webhookUrl =
    typeof patch.webhookUrl === "string" ? patch.webhookUrl.trim() || undefined : existing.webhookUrl;
  const outputFormat = patch.outputFormat ?? existing.outputFormat ?? "summary";
  const onlyNotifyOnChange =
    typeof patch.onlyNotifyOnChange === "boolean" ? patch.onlyNotifyOnChange : Boolean(existing.onlyNotifyOnChange);
  const saveQuota = typeof patch.saveQuota === "boolean" ? patch.saveQuota : Boolean(existing.saveQuota);
  const telegramChatId =
    typeof patch.telegramChatId === "string" ? patch.telegramChatId.trim() || undefined : existing.telegramChatId;

  const scheduleChanged =
    intervalMinutes !== existing.intervalMinutes || cronExpr !== existing.cronExpr;
  const nextRunAt = scheduleChanged
    ? computeNextRunAt(Date.now(), intervalMinutes, cronExpr)
    : existing.nextRunAt;

  db.prepare(
    `UPDATE pipeline_schedules
     SET name = ?, routing_profile = ?, enabled = ?, interval_minutes = ?, cron_expr = ?,
         webhook_url = ?, output_format = ?, only_notify_on_change = ?, save_quota = ?,
         telegram_chat_id = ?, next_run_at = ?
     WHERE id = ?`
  ).run(
    name,
    routingProfile,
    enabled ? 1 : 0,
    intervalMinutes,
    cronExpr ?? null,
    webhookUrl ?? null,
    outputFormat,
    onlyNotifyOnChange ? 1 : 0,
    saveQuota ? 1 : 0,
    telegramChatId ?? null,
    nextRunAt,
    id
  );

  return getPipelineScheduleById(id);
}

export function deletePipelineSchedule(id: string): boolean {
  ensureSchedulesTable();
  const db = getDb();
  return db.prepare("DELETE FROM pipeline_schedules WHERE id = ?").run(id).changes > 0;
}

function extractMainSummaryText(result: PipelineRunResult): string {
  for (let i = result.results.length - 1; i >= 0; i--) {
    const step = result.results[i];
    const out = (step.output && typeof step.output === "object" ? step.output : {}) as Record<string, unknown>;
    if (typeof out.text === "string" && out.text.trim()) {
      return out.text.trim();
    }
    if (Array.isArray(out.choices) && out.choices[0]?.message?.content) {
      return String(out.choices[0].message.content).trim();
    }
    const nested = (out.response && typeof out.response === "object" ? out.response : {}) as Record<string, unknown>;
    if (typeof nested.text === "string" && nested.text.trim()) {
      return nested.text.trim();
    }
    if (typeof nested.content === "string" && nested.content.trim()) {
      return nested.content.trim();
    }
    if (Array.isArray(nested.choices) && (nested.choices[0] as { message?: { content?: unknown } })?.message?.content) {
      return String((nested.choices[0] as { message: { content: unknown } }).message.content).trim();
    }
  }
  const searchStep = result.results.find((r) => r.step === "search");
  const sOut = (searchStep?.output ?? {}) as Record<string, unknown>;
  if (Array.isArray(sOut.results) && sOut.results.length > 0) {
    return (sOut.results as Array<{ title: string; url: string }>)
      .slice(0, 5)
      .map((h, idx) => `${idx + 1}. ${h.title} (${h.url})`)
      .join("\n");
  }
  return `Ejecución completada con estado: ${result.status}`;
}

function formatOutputForSchedule(rawText: string, scheduleName: string, format: ScheduleOutputFormat): string {
  const clean = rawText.replace(/\s+/g, " ").trim();
  if (format === "voice_script") {
    const spoken = rawText
      .replace(/https?:\/\/\S+/g, "")
      .replace(/[#*_`>-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    return `Guion para ${scheduleName}: ${spoken}`;
  }
  if (format === "draft") {
    const bullets = rawText
      .split(/\n+/)
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 6)
      .map((l) => (l.startsWith("-") || l.startsWith("*") ? l : `- ${l}`))
      .join("\n");
    return `Borrador — ${scheduleName}\n\nPuntos clave:\n${bullets || clean}`;
  }
  return rawText;
}

export async function dispatchScheduleWebhook(params: {
  webhookUrl: string;
  webhookType: WebhookTargetType;
  outputFormat?: ScheduleOutputFormat;
  onlyNotifyOnChange?: boolean;
  lastSummaryHash?: string;
  webhookSecret?: string;
  telegramChatId?: string;
  scheduleName: string;
  pipelineId: string;
  status: string;
  runId?: string;
  summaryText: string;
  rawPayload?: Record<string, unknown>;
}): Promise<{ ok: boolean; statusCode: number; responseText: string }> {
  const {
    webhookUrl,
    webhookType,
    webhookSecret,
    telegramChatId,
    scheduleName,
    pipelineId,
    status,
    runId,
    summaryText,
    rawPayload,
  } = params;

  let bodyObj: Record<string, unknown>;
  if (webhookType === "discord") {
    bodyObj = {
      username: "SearXNG RePrivada 2 Plus",
      embeds: [
        {
          title: `Automatización: ${scheduleName}`,
          description: summaryText.slice(0, 3800),
          color: status === "ok" ? 3066993 : 15158332,
          fields: [
            { name: "Pipeline", value: `\`${pipelineId}\``, inline: true },
            { name: "Estado", value: status, inline: true },
            ...(runId ? [{ name: "Run ID", value: `\`${runId}\``, inline: true }] : []),
          ],
          timestamp: new Date().toISOString(),
        },
      ],
    };
  } else if (webhookType === "telegram") {
    const text = `*${scheduleName}* (\`${pipelineId}\`)\nEstado: *${status}*\n\n${summaryText.slice(0, 3500)}`;
    bodyObj = {
      ...(telegramChatId ? { chat_id: telegramChatId } : {}),
      text,
      parse_mode: "Markdown",
    };
  } else {
    // n8n / generic
    bodyObj = {
      event: "pipeline.schedule.completed",
      scheduleName,
      pipelineId,
      runId,
      status,
      summary: summaryText,
      timestamp: new Date().toISOString(),
      ...(rawPayload ? { data: rawPayload } : {}),
    };
  }

  const serialized = JSON.stringify(bodyObj);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "User-Agent": "SearXNG-RePrivada-2-Plus/1.0",
  };

  if (webhookSecret && webhookSecret.trim()) {
    const sig = crypto
      .createHmac("sha256", webhookSecret.trim())
      .update(serialized)
      .digest("hex");
    headers["X-Signature-256"] = `sha256=${sig}`;
  }

  const resp = await fetch(webhookUrl, {
    method: "POST",
    headers,
    body: serialized,
    signal: AbortSignal.timeout(15_000),
  });
  const responseText = await resp.text().catch(() => "");
  return {
    ok: resp.ok,
    statusCode: resp.status,
    responseText: responseText.slice(0, 400),
  };
}

export async function executeScheduleNow(scheduleId: string, opts?: { dryRun?: boolean }): Promise<{
  schedule: PipelineScheduleRecord;
  runResult?: PipelineRunResult;
  webhookResult?: { ok: boolean; statusCode: number; responseText: string };
  dryRun?: boolean;
  previewText?: string;
  wouldSkipWebhook?: boolean;
}> {
  ensureSchedulesTable();
  const schedule = getPipelineScheduleById(scheduleId);
  if (!schedule) {
    throw new Error(`Schedule no encontrado: ${scheduleId}`);
  }

  const startedAt = Date.now();
  const db = getDb();

  let steps = BUILTIN_STEPS[schedule.pipelineId];
  if (!steps) {
    const custom = getCustomPipelineById(schedule.pipelineId);
    if (!custom) {
      const nextRunAt = computeNextRunAt(startedAt, schedule.intervalMinutes, schedule.cronExpr);
      db.prepare(
        `UPDATE pipeline_schedules
         SET last_run_at = ?, next_run_at = ?, last_status = 'error', last_error = ?, run_count = run_count + 1
         WHERE id = ?`
      ).run(startedAt, nextRunAt, `Pipeline no encontrado: ${schedule.pipelineId}`, schedule.id);
      return { schedule: getPipelineScheduleById(schedule.id)! };
    }
    steps = custom.steps;
  }

  try {
    const runResult = await runPipeline({
      pipelineId: schedule.pipelineId,
      steps,
      input: schedule.input,
      routingProfile: schedule.saveQuota && schedule.routingProfile === "reasoning" ? "fast" : schedule.routingProfile,
      continueOnError: true,
    });

    const creativeAudit = auditPipelineCreativeOutput(schedule.pipelineId, runResult.finalOutput);
    if (!creativeAudit.valid) {
      console.warn(`[pipelineScheduler] Contrato creativo incompleto en ${schedule.pipelineId}:`, creativeAudit.issues.join("; "));
    }
    const rawSummary = extractMainSummaryText(runResult);
    const summaryText = formatOutputForSchedule(rawSummary, schedule.name, schedule.outputFormat ?? "summary");
    const normalizedHash = crypto
      .createHash("sha256")
      .update(rawSummary.replace(/\s+/g, " ").trim().toLowerCase())
      .digest("hex");
    const unchanged =
      schedule.onlyNotifyOnChange &&
      Boolean(schedule.lastSummaryHash) &&
      schedule.lastSummaryHash === normalizedHash;

    let webhookResult: { ok: boolean; statusCode: number; responseText: string } | undefined;
    let webhookErr: string | null = null;

    if (opts?.dryRun) {
      return {
        schedule,
        runResult,
        webhookResult: { ok: true, statusCode: 200, responseText: "dry_run_no_webhook" },
        dryRun: true,
        previewText: summaryText,
        wouldSkipWebhook: unchanged,
      };
    }

    if (schedule.webhookUrl && !unchanged) {
      try {
        webhookResult = await dispatchScheduleWebhook({
          webhookUrl: schedule.webhookUrl,
          webhookType: schedule.webhookType,
          outputFormat: schedule.outputFormat,
          onlyNotifyOnChange: schedule.onlyNotifyOnChange,
          lastSummaryHash: schedule.lastSummaryHash,
          webhookSecret: schedule.webhookSecret,
          telegramChatId: schedule.telegramChatId,
          scheduleName: schedule.name,
          pipelineId: schedule.pipelineId,
          status: runResult.status,
          runId: runResult.runId,
          summaryText,
          rawPayload: {
            routingProfile: runResult.routingProfile,
            outputFormat: schedule.outputFormat,
            finalOutput: runResult.finalOutput,
          },
        });
        if (!webhookResult.ok) {
          webhookErr = `Webhook HTTP ${webhookResult.statusCode}: ${webhookResult.responseText}`;
        }
      } catch (wErr) {
        webhookErr = wErr instanceof Error ? wErr.message : String(wErr);
      }
    } else if (unchanged) {
      webhookResult = { ok: true, statusCode: 204, responseText: "skipped_no_change" };
    }

    const nextRunAt = computeNextRunAt(Date.now(), schedule.intervalMinutes, schedule.cronExpr);
    db.prepare(
      `UPDATE pipeline_schedules
       SET last_run_at = ?, next_run_at = ?, last_status = ?, last_error = ?, last_summary_hash = ?, run_count = run_count + 1
       WHERE id = ?`
    ).run(startedAt, nextRunAt, runResult.status, webhookErr, normalizedHash, schedule.id);

    return {
      schedule: getPipelineScheduleById(schedule.id)!,
      runResult,
      webhookResult,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const nextRunAt = computeNextRunAt(Date.now(), schedule.intervalMinutes, schedule.cronExpr);
    db.prepare(
      `UPDATE pipeline_schedules
       SET last_run_at = ?, next_run_at = ?, last_status = 'error', last_error = ?, run_count = run_count + 1
       WHERE id = ?`
    ).run(startedAt, nextRunAt, msg, schedule.id);
    return { schedule: getPipelineScheduleById(schedule.id)! };
  }
}

let tickerHandle: NodeJS.Timeout | null = null;
let tickInFlight = false;

export async function runDueSchedulesTick(): Promise<number> {
  if (tickInFlight) return 0;
  tickInFlight = true;
  let executed = 0;
  try {
    ensureSchedulesTable();
    const db = getDb();
    const now = Date.now();
    const dueRows = db
      .prepare("SELECT id FROM pipeline_schedules WHERE enabled = 1 AND next_run_at <= ?")
      .all(now) as Array<{ id: string }>;

    for (const row of dueRows) {
      await executeScheduleNow(row.id);
      executed++;
    }
  } finally {
    tickInFlight = false;
  }
  return executed;
}

export function startPipelineScheduler(pollIntervalMs = 30_000): void {
  ensureSchedulesTable();
  if (tickerHandle) return;
  tickerHandle = setInterval(() => {
    runDueSchedulesTick().catch((err) => {
      console.error("[PipelineScheduler] Error en tick:", err);
    });
  }, pollIntervalMs);
  tickerHandle.unref?.();
}

export function stopPipelineScheduler(): void {
  if (tickerHandle) {
    clearInterval(tickerHandle);
    tickerHandle = null;
  }
}
