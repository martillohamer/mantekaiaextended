import crypto from "crypto";
import type { Request, Response, NextFunction } from "express";
import { getDb } from "../db/index.js";

interface RateBucket { count: number; resetAt: number; }
const buckets = new Map<string, RateBucket>();
const WINDOW_MS = 60_000;
const MAX_QUERY_CHARS = 8_000;

function getRateLimitMax(): number {
  const envVal = Number(process.env.PIPELINES_RATE_LIMIT_MAX);
  return Number.isFinite(envVal) && envVal > 0 ? Math.floor(envVal) : 120;
}

function isAuthRequired(): boolean {
  const flag = String(process.env.COMMAND_CENTER_REQUIRE_AUTH || "").toLowerCase();
  return flag === "1" || flag === "true" || flag === "yes";
}

function validateClientApiKey(rawToken: string): boolean {
  const token = rawToken.trim();
  if (!token) return false;
  try {
    const db = getDb();
    const hash = crypto.createHash("sha256").update(token).digest("hex");
    const row = db.prepare("SELECT id, enabled FROM client_keys WHERE key_hash = ? LIMIT 1").get(hash) as { id: number; enabled: number } | undefined;
    return Boolean(row && Number(row.enabled) === 1);
  } catch {
    return false;
  }
}

export function resetPipelineRateLimiter(): void { buckets.clear(); }

export function pipelineHardeningMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (req.path === "/v1/openapi.json" || req.path === "/v1/pipelines/health") {
    next();
    return;
  }
  if (isAuthRequired()) {
    const authHeader = String(req.headers.authorization || "");
    const xApiKey = String(req.headers["x-api-key"] || "");
    const bearer = authHeader.toLowerCase().startsWith("bearer ") ? authHeader.slice(7).trim() : "";
    const token = bearer || xApiKey.trim();
    if (!token || !validateClientApiKey(token)) {
      res.status(401).json({ error: "Acceso no autorizado: se requiere una API Key válida (Authorization: Bearer myllm-...)" });
      return;
    }
  }
  const bodyObj = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
  const sessionKey = (typeof req.headers["x-session-id"] === "string" && req.headers["x-session-id"].trim()) || (typeof bodyObj.sessionId === "string" && bodyObj.sessionId.trim()) || req.ip || "local";
  const limit = getRateLimitMax();
  const now = Date.now();
  let bucket = buckets.get(sessionKey);
  if (!bucket || now >= bucket.resetAt) {
    bucket = { count: 0, resetAt: now + WINDOW_MS };
    buckets.set(sessionKey, bucket);
  }
  bucket.count += 1;
  res.setHeader("X-RateLimit-Limit", String(limit));
  res.setHeader("X-RateLimit-Remaining", String(Math.max(0, limit - bucket.count)));
  if (bucket.count > limit) {
    const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
    res.setHeader("Retry-After", String(retryAfterSec));
    res.status(429).json({ error: `Límite excedido (${limit} req/min). Reintenta en ${retryAfterSec}s.`, retryAfterSeconds: retryAfterSec });
    return;
  }
  const inputObj = (bodyObj.input && typeof bodyObj.input === "object" ? bodyObj.input : bodyObj) as Record<string, unknown>;
  for (const field of ["query", "prompt", "text"]) {
    const val = inputObj[field];
    if (typeof val === "string" && val.length > MAX_QUERY_CHARS) {
      res.status(400).json({ error: `El campo '${field}' supera el máximo de ${MAX_QUERY_CHARS} caracteres.` });
      return;
    }
  }
  if (typeof inputObj.maxResults === "number" && inputObj.maxResults > 25) inputObj.maxResults = 25;
  next();
}
