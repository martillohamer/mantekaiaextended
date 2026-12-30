import fs from "node:fs";
import path from "node:path";
import { getQuotaPenalty } from "./quotaTracker.js";
import { adaptiveQuarantine } from "./adaptiveQuarantine.js";

export type TaskCategory = "code" | "json_strict" | "translation" | "script" | "general";

export interface TelemetryEvent {
  ts: number;
  utcHour: number;
  platform: string;
  modelId: string;
  taskType: TaskCategory;
  statusCode: number;
  latencyMs: number;
  retryAfterMs?: number;
}

export interface ForecastEntry {
  platform: string;
  modelId: string;
  utcHour: number;
  samples: number;
  p50Ms: number;
  p95Ms: number;
  errorRate429_503: number;
  quotaPenalty: number;
  quarantined: boolean;
  riskScore: number; // 0..1
}

function resolveTelemetryPath(): string {
  const containerDataDir = "/app/server/data";
  if (fs.existsSync(containerDataDir)) {
    return path.join(containerDataDir, "router-telemetry.jsonl");
  }
  return path.resolve(process.cwd(), "data", "router-telemetry.jsonl");
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return Math.round(sorted[idx]);
}

class PredictiveRouterStore {
  private readonly filePath: string;
  private events: TelemetryEvent[] = [];
  private readonly maxEvents = 5000;

  constructor(filePath = resolveTelemetryPath()) {
    this.filePath = filePath;
    this.loadTail();
  }

  private loadTail(): void {
    try {
      const raw = fs.readFileSync(this.filePath, "utf8");
      const lines = raw.split("\n").filter(Boolean).slice(-this.maxEvents);
      for (const line of lines) {
        try {
          const ev = JSON.parse(line) as TelemetryEvent;
          if (ev && typeof ev.modelId === "string" && typeof ev.ts === "number") {
            this.events.push(ev);
          }
        } catch {
          // Ignorar líneas corruptas
        }
      }
    } catch {
      // Sin historial previo
    }
  }

  public record(input: Omit<TelemetryEvent, "ts" | "utcHour"> & { ts?: number }): TelemetryEvent {
    const ts = input.ts ?? Date.now();
    const ev: TelemetryEvent = {
      ...input,
      ts,
      utcHour: new Date(ts).getUTCHours(),
    };
    this.events.push(ev);
    if (this.events.length > this.maxEvents) {
      this.events = this.events.slice(-this.maxEvents);
    }

    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.appendFileSync(this.filePath, JSON.stringify(ev) + "\n", "utf8");
    } catch {
      // No romper el flujo si falla el disco
    }

    if (ev.statusCode === 429 || ev.statusCode === 503 || ev.statusCode >= 500) {
      adaptiveQuarantine.recordFailure(ev.platform, ev.modelId, `http_${ev.statusCode}`, ts);
    } else if (ev.statusCode >= 200 && ev.statusCode < 300) {
      adaptiveQuarantine.recordSuccess(ev.platform, ev.modelId);
    }

    return ev;
  }

  public forecast(opts?: { utcHour?: number; taskType?: TaskCategory; now?: number }): ForecastEntry[] {
    const now = opts?.now ?? Date.now();
    const targetHour = opts?.utcHour ?? new Date(now).getUTCHours();
    const cutoffMs = now - 7 * 24 * 3600_000;

    const grouped = new Map<string, TelemetryEvent[]>();
    for (const ev of this.events) {
      if (ev.ts < cutoffMs) continue;
      if (opts?.taskType && ev.taskType !== opts.taskType) continue;
      const key = `${ev.platform}::${ev.modelId}`;
      const arr = grouped.get(key) ?? [];
      arr.push(ev);
      grouped.set(key, arr);
    }

    const activeQuarantine = new Set(
      adaptiveQuarantine.listActive(now).map((q) => `${q.platform.toLowerCase()}::${q.modelId.toLowerCase()}`),
    );

    const out: ForecastEntry[] = [];
    for (const [key, list] of grouped.entries()) {
      const [platform, modelId] = key.split("::");
      const sameHour = list.filter((e) => e.utcHour === targetHour);
      const pool = sameHour.length >= 3 ? sameHour : list;

      const latencies = pool.map((e) => e.latencyMs).filter((n) => Number.isFinite(n) && n >= 0);
      const errors = pool.filter((e) => e.statusCode === 429 || e.statusCode === 503 || e.statusCode >= 500).length;
      const errorRate = pool.length > 0 ? errors / pool.length : 0;
      const p50Ms = percentile(latencies, 0.5);
      const p95Ms = percentile(latencies, 0.95);
      const quotaPenalty = getQuotaPenalty(platform, modelId, now);
      const quarantined = activeQuarantine.has(`${platform.toLowerCase()}::${modelId.toLowerCase()}`);

      const latencyRisk = Math.min(1, p95Ms / 15_000);
      const quotaRisk = Math.min(1, quotaPenalty / 1000);
      const quarantineRisk = quarantined ? 1 : 0;
      const riskScore = Number(
        Math.min(1, errorRate * 0.5 + quotaRisk * 0.25 + latencyRisk * 0.15 + quarantineRisk * 0.4).toFixed(3),
      );

      out.push({
        platform,
        modelId,
        utcHour: targetHour,
        samples: pool.length,
        p50Ms,
        p95Ms,
        errorRate429_503: Number(errorRate.toFixed(3)),
        quotaPenalty,
        quarantined,
        riskScore,
      });
    }

    return out.sort((a, b) => a.riskScore - b.riskScore);
  }
}

export const predictiveRouter = new PredictiveRouterStore();
