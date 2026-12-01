import type Database from "better-sqlite3";
import { realHealthMonitor } from "../services/realHealth.js";

export type RoutingProfile = "auto" | "fast" | "reasoning" | "cheap";

export const ROUTING_PROFILES: RoutingProfile[] = ["auto", "fast", "reasoning", "cheap"];

export function normalizeRoutingProfile(raw: unknown): RoutingProfile {
  if (typeof raw !== "string") return "auto";
  const val = raw.trim().toLowerCase();
  if (val === "fast" || val === "reasoning" || val === "cheap" || val === "auto") {
    return val;
  }
  return "auto";
}

interface CandidateRow {
  id: number;
  platform: string;
  model_id: string;
  is_reasoning: number;
  intelligence_rank: number;
  priority: number;
}

export interface ProfileRoutingDecision {
  profile: RoutingProfile;
  priorityPrefix?: number[];
  allowReasoning?: boolean;
}

const FAST_REGEX = /(flash|mini|instant|haiku|nano|lite|turbo|8b|7b|3b|small)/i;
const REASONING_REGEX = /(reason|r1|o1|o3|o4|pro|opus|sonnet|70b|405b|large|command-a|qwq|deepseek-r)/i;
const FREE_OR_CHEAP_PLATFORMS = new Set([
  "groq",
  "cerebras",
  "gemini",
  "nvidia",
  "mistral",
  "cohere",
  "huggingface",
  "ollama",
  "cloudflare",
  "sambanova",
]);

export function resolveProfileRouting(
  db: Database.Database,
  profile: RoutingProfile,
  now = Date.now(),
): ProfileRoutingDecision {
  if (profile === "auto") {
    return { profile: "auto" };
  }

  const rows = db.prepare(`
    SELECT m.id, m.platform, m.model_id, m.is_reasoning, m.intelligence_rank, fc.priority
    FROM models m
    JOIN fallback_config fc ON fc.model_db_id = m.id
    WHERE m.enabled = 1 AND fc.enabled = 1 AND (m.modality IS NULL OR m.modality = 'text')
    ORDER BY fc.priority ASC
  `).all() as CandidateRow[];

  if (rows.length === 0) {
    return {
      profile,
      allowReasoning: profile === "reasoning" ? true : undefined,
    };
  }

  const healthMap = new Map<string, { avgLatencyMs: number; penaltyScore: number; cooldownUntil: number; successes: number; consecutiveFailures: number }>();
  for (const h of realHealthMonitor.getSnapshot(now)) {
    healthMap.set(`${h.platform}::${h.modelId}`, {
      avgLatencyMs: h.avgLatencyMs,
      penaltyScore: h.penaltyScore,
      cooldownUntil: h.cooldownUntil,
      successes: h.successes,
      consecutiveFailures: h.consecutiveFailures,
    });
  }

  const scored = rows.map((row) => {
    const h = healthMap.get(`${row.platform}::${row.model_id}`);
    const inCooldown = h ? h.cooldownUntil > now : false;
    const penalty = h ? h.penaltyScore : 0;
    const observedLatency = h && h.avgLatencyMs > 0 ? h.avgLatencyMs : 2500;
    const provenHealthy = h && h.successes > 0 && h.consecutiveFailures === 0;

    let score = 0;
    if (provenHealthy) score -= 30;

    if (profile === "fast") {
      score += observedLatency / 250;
      if (FAST_REGEX.test(row.model_id)) score -= 35;
      if (row.is_reasoning === 1) score += 60;
      if (row.platform === "groq" || row.platform === "cerebras") score -= 25;
      if (row.platform === "openrouter") score += 20;
    } else if (profile === "reasoning") {
      score += row.intelligence_rank * 2;
      if (row.is_reasoning === 1) score -= 50;
      if (REASONING_REGEX.test(row.model_id)) score -= 30;
      if (FAST_REGEX.test(row.model_id) && row.is_reasoning === 0) score += 15;
    } else if (profile === "cheap") {
      const isFreeModel = /:free/i.test(row.model_id);
      const isCheapPlatform = FREE_OR_CHEAP_PLATFORMS.has(row.platform.toLowerCase());
      if (isFreeModel) score -= 55;
      if (isCheapPlatform) score -= 35;
      if (FAST_REGEX.test(row.model_id)) score -= 10;
      if (row.is_reasoning === 1) score += 20;
    }

    score += row.priority * 0.5 + penalty;
    if (inCooldown) score += 500;

    return { id: row.id, score };
  });

  scored.sort((a, b) => a.score - b.score);

  return {
    profile,
    priorityPrefix: scored.slice(0, 12).map((s) => s.id),
    allowReasoning: profile === "reasoning" ? true : undefined,
  };
}
