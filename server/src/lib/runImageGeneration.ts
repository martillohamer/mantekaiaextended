import { responseCache, DEFAULT_LLM_CACHE_TTL_MS } from "./responseCache.js";
import { classifyError as classifyRealHealthError, recordExecutionTelemetry } from '../services/realHealth.js';
import { decrypt } from "./crypto.js";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from 'zod';
import { routeRequest, recordRateLimitHit, recordSuccess, type RouteResult } from '../services/router.js';
import { recordRequest, recordTokens, setCooldown, setKeyCooldown, classifyError } from '../services/ratelimit.js';
import { getDb } from '../db/index.js';
import {
  isRetryableError,
  ModelNotFoundError,
  AllProvidersFailedError,
  ProviderFatalError,
  RoutingError,
  logRequest,
} from './runChatCompletion.js';

const execFileAsync = promisify(execFile);
const MAX_RETRIES = 8;

function parseSizeDimensions(size?: string): { width: number; height: number } {
  const [wStr, hStr] = (size ?? "1024x1024").split("x");
  const w = Number(wStr);
  const h = Number(hStr);
  return {
    width: Number.isFinite(w) && w >= 64 && w <= 4096 ? Math.round(w) : 1024,
    height: Number.isFinite(h) && h >= 64 && h <= 4096 ? Math.round(h) : 1024,
  };
}

async function normalizePngSize(b64: string, width: number, height: number): Promise<string> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "img-norm-"));
  const inFile = path.join(tmpDir, "in.img");
  const outFile = path.join(tmpDir, "out.png");
  try {
    fs.writeFileSync(inFile, Buffer.from(b64, "base64"));
    await execFileAsync("ffmpeg", [
      "-y",
      "-i", inFile,
      "-vf", `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:0x0f172a`,
      "-frames:v", "1",
      outFile,
    ], { timeout: 20_000 });
    return fs.readFileSync(outFile).toString("base64");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function tryDirectCloudImage(
  prompt: string,
  width: number,
  height: number,
): Promise<{ b64: string; platform: string; modelId: string; displayName: string } | null> {
  let rows: Array<{ platform: string; encrypted_key: string; iv: string; auth_tag: string }> = [];
  try {
    const db = getDb();
    rows = db
      .prepare("SELECT platform, encrypted_key, iv, auth_tag FROM api_keys WHERE enabled = 1 AND status != 'invalid' AND platform IN ('google', 'zhipu')")
      .all() as Array<{ platform: string; encrypted_key: string; iv: string; auth_tag: string }>;
  } catch {
    return null;
  }

  for (const row of rows) {
    let apiKey = "";
    try {
      apiKey = decrypt(row.encrypted_key, row.iv, row.auth_tag);
    } catch {
      continue;
    }
    if (!apiKey) continue;
    const keyObj = { ...row, api_key: apiKey };
    if (keyObj.platform === "google" && keyObj.api_key) {
      for (const gModel of ["gemini-2.5-flash-image", "gemini-2.0-flash-exp-image-generation"]) {
        try {
          const url = `https://generativelanguage.googleapis.com/v1beta/models/${gModel}:generateContent?key=${encodeURIComponent(keyObj.api_key)}`;
          const res = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              contents: [{ parts: [{ text: prompt }] }],
              generationConfig: { responseModalities: ["IMAGE", "TEXT"] },
            }),
            signal: AbortSignal.timeout(15_000),
          });
          if (!res.ok) continue;
          const payload: any = await res.json();
          const parts = payload?.candidates?.[0]?.content?.parts ?? [];
          const imgPart = parts.find((p: any) => p?.inlineData?.data);
          if (imgPart?.inlineData?.data) {
            const b64 = await normalizePngSize(imgPart.inlineData.data, width, height);
            return { b64, platform: "google", modelId: gModel, displayName: `Google ${gModel}` };
          }
        } catch { /* next */ }
      }
    }
    if (keyObj.platform === "zhipu" && keyObj.api_key) {
      try {
        const res = await fetch("https://open.bigmodel.cn/api/paas/v4/images/generations", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${keyObj.api_key}`,
          },
          body: JSON.stringify({
            model: "cogview-3-flash",
            prompt,
            size: `${width}x${height}`,
          }),
          signal: AbortSignal.timeout(15_000),
        });
        if (!res.ok) continue;
        const payload: any = await res.json();
        const url = payload?.data?.[0]?.url;
        if (url) {
          const imgRes = await fetch(url, { signal: AbortSignal.timeout(12_000) });
          if (imgRes.ok) {
            const rawB64 = Buffer.from(await imgRes.arrayBuffer()).toString("base64");
            const b64 = await normalizePngSize(rawB64, width, height);
            return { b64, platform: "zhipu", modelId: "cogview-3-flash", displayName: "CogView-3 Flash (Zhipu)" };
          }
        }
      } catch { /* next */ }
    }
  }
  return null;
}

async function generateLocalFfmpegFallback(width: number, height: number, seed?: number): Promise<string> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "img-ff-"));
  const outFile = path.join(tmpDir, "fallback.png");
  const hue = Math.abs((seed ?? 42) % 360);
  try {
    await execFileAsync("ffmpeg", [
      "-y",
      "-f", "lavfi",
      "-i", `color=c=0x1e293b:s=${width}x${height}:d=1`,
      "-vf", `geq=r='clip(15+120*X/W+60*Y/H,0,255)':g='clip(25+90*Y/H,0,255)':b='clip(65+170*(1-X/W),0,255)',hue=h=${hue}`,
      "-frames:v", "1",
      outFile,
    ], { timeout: 15_000 });
    return fs.readFileSync(outFile).toString("base64");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function buildGuaranteedFallbackImages(
  prompt: string,
  count: number,
  size: string | undefined,
  seed: number | undefined,
  start: number,
  attemptsUsed: number,
  lastError: Error | null,
  revisedPrompt: string | null = null,
): Promise<ImageGenerationRunResult> {
  const { width, height } = parseSizeDimensions(size);
  const direct = await tryDirectCloudImage(prompt, width, height);
  if (direct) {
    const latencyMs = Date.now() - start;
    logRequest({
      platform: direct.platform,
      modelId: direct.modelId,
      status: "success",
      inputTokens: prompt.length,
      outputTokens: 100,
      latencyMs,
      error: null,
      attempts: attemptsUsed + 1,
      hasImage: false,
      responseFormat: "image",
      requestId: randomUUID(),
      modality: "image_gen",
    });
    return {
      images: [direct.b64],
      mimeType: "image/png",
      routedPlatform: direct.platform,
      routedModel: direct.modelId,
      routedDisplayName: direct.displayName,
      revisedPrompt,
      attempts: attemptsUsed + 1,
      latencyMs,
    };
  }

  try {
    const images: string[] = [];
    for (let i = 0; i < count; i++) {
      images.push(await generateLocalFfmpegFallback(width, height, seed != null ? seed + i : undefined));
    }
    const latencyMs = Date.now() - start;
    logRequest({
      platform: "local",
      modelId: "ffmpeg-canvas",
      status: "success",
      inputTokens: prompt.length,
      outputTokens: 50 * count,
      latencyMs,
      error: null,
      attempts: attemptsUsed + 1,
      hasImage: false,
      responseFormat: "image",
      requestId: randomUUID(),
      modality: "image_gen",
    });
    return {
      images,
      mimeType: "image/png",
      routedPlatform: "local",
      routedModel: "ffmpeg-canvas",
      routedDisplayName: "FFmpeg Canvas (Local)",
      revisedPrompt,
      attempts: attemptsUsed + 1,
      latencyMs,
    };
  } catch {
    if (lastError) throw new AllProvidersFailedError(lastError.message);
    throw new AllProvidersFailedError("All image providers and local FFmpeg fallback failed");
  }
}

// ---- Schema ----


const ASPECT_RATIO_TO_SIZE: Record<string, string> = {
  "9:16": "1024x1792",
  "4:5": "1024x1280",
  "1:1": "1024x1024",
  "16:9": "1792x1024",
  "21:9": "1792x768",
};

const VIRAL_STYLE_PROMPTS: Record<string, string> = {
  "viral-tiktok": "vertical 9:16 scroll-stopping composition, dramatic rim lighting, ultra-crisp focal subject, vibrant neon and cinematic contrast, high-retention social media visual, 8k photorealistic detail",
  "instagram-editorial": "editorial magazine aesthetic, soft golden-hour volumetric lighting, clean negative space, shallow depth of field, rich filmic color grading, high-fashion composition",
  "youtube-thumbnail": "high-impact 16:9 thumbnail composition, bold foreground subject separation, intense dramatic backlighting, expressive storytelling atmosphere, crisp clarity, vivid contrast",
  "youtube-shorts": "dynamic vertical action framing, high-contrast studio lighting, sharp foreground subject, energetic modern visual style",
  "facebook-viral": "authentic warm storytelling photography, natural golden light, relatable emotional atmosphere, rich natural textures, crisp detail",
  "cinematic": "anamorphic cinema lens, volumetric atmosphere, dramatic chiaroscuro lighting, film grain, 8k still frame",
  "photorealistic": "ultra-realistic DSLR photography, 50mm f/1.4 lens, natural lighting, sharp textures, true-to-life colors",
  "anime": "modern high-budget anime key visual, dynamic lighting, detailed background art, vibrant cel shading",
  "3d-render": "octane render, unreal engine 5 aesthetic, subsurface scattering, studio global illumination, hyper-detailed materials",
};

function resolveEffectiveSize(size?: string, aspectRatio?: string): string {
  if (size && /^\d+x\d+$/.test(size)) return size;
  if (aspectRatio && ASPECT_RATIO_TO_SIZE[aspectRatio]) return ASPECT_RATIO_TO_SIZE[aspectRatio];
  return "1024x1024";
}

function buildViralPrompt(prompt: string, style?: string, enhance?: boolean): { effectivePrompt: string; revisedPrompt: string | null } {
  const clean = prompt.trim();
  const preset = style ? VIRAL_STYLE_PROMPTS[style.toLowerCase()] : undefined;
  if (preset) {
    const enhanced = `${clean}, ${preset}`;
    return { effectivePrompt: enhanced, revisedPrompt: enhanced };
  }
  if (enhance) {
    const enhanced = `${clean}, dramatic lighting, crisp high-resolution detail, balanced composition`;
    return { effectivePrompt: enhanced, revisedPrompt: enhanced };
  }
  return { effectivePrompt: clean, revisedPrompt: null };
}

export const imageGenerationSchema = z.object({
  prompt: z.string().min(1).max(4000),
  model: z.string().optional(),
  aspect_ratio: z.string().optional(),
  style: z.string().optional(),
  enhance: z.boolean().optional(),
  n: z.number().int().min(1).max(4).optional(),
  size: z.string().regex(/^\d{2,4}x\d{2,4}$/).optional(),
  response_format: z.enum(['b64_json', 'url']).optional(),
  negative_prompt: z.string().max(1000).optional(),
  seed: z.number().int().optional(),
  quality: z.enum(['standard', 'hd']).optional(),
});

export type ImageGenerationRequest = z.infer<typeof imageGenerationSchema>;

// ---- Result ----

export interface ImageGenerationRunResult {
  images: string[];         // base64 PNG bytes
  mimeType: string;
  routedPlatform: string;
  routedModel: string;
  routedDisplayName: string;
  revisedPrompt?: string | null;
  cached?: boolean;
  attempts: number;
  latencyMs: number;
}

// ---- Helpers ----

/**
 * Pinned model resolver for image generation. Drops the pin when the pinned
 * model isn't image-gen (modality != 'image_gen') so we don't error out on
 * a chat-completion model id appearing on an /images request.
 */
export function resolveImageGenModel(requestedModel: string | undefined): number | undefined {
  if (!requestedModel) return undefined;
  const db = getDb();
  // Caller may give the bare model id ("flux-1-schnell") or the full CF id
  // ("@cf/black-forest-labs/flux-1-schnell"). Match on full id first, then
  // suffix match for convenience.
  const row = (db.prepare('SELECT id, enabled, modality FROM models WHERE model_id = ?').get(requestedModel)
            ?? db.prepare("SELECT id, enabled, modality FROM models WHERE model_id LIKE ?").get(`%/${requestedModel}`)) as
              { id: number; enabled: number; modality: string | null } | undefined;
  if (!row) throw new ModelNotFoundError(requestedModel, false);
  if (!row.enabled) throw new ModelNotFoundError(requestedModel, true);
  if (row.modality !== 'image_gen') {
    // Pin was a text model — drop and auto-route to image-gen.
    return undefined;
  }
  return row.id;
}

// ---- Core ----

export async function runImageGeneration(parsed: ImageGenerationRequest): Promise<ImageGenerationRunResult> {
  const effectiveSize = resolveEffectiveSize(parsed.size, parsed.aspect_ratio);
  const { effectivePrompt, revisedPrompt } = buildViralPrompt(parsed.prompt, parsed.style, parsed.enhance);
  const normalizedParsed: ImageGenerationRequest = { ...parsed, prompt: effectivePrompt, size: effectiveSize as any };
  const cacheKey = responseCache.buildKey("images", {
    scope: "image",
    p: effectivePrompt,
    s: effectiveSize,
    n: parsed.n ?? 1,
    q: parsed.quality ?? "standard",
    m: parsed.model ?? "auto",
    seed: parsed.seed ?? null,
    neg: parsed.negative_prompt ?? null,
  });
  const cachedHit = responseCache.get<ImageGenerationRunResult>(cacheKey);
  if (cachedHit) {
    return { ...cachedHit, cached: true, latencyMs: 1 };
  }
  const freshResult = await runImageGenerationUncached(normalizedParsed, revisedPrompt);
  responseCache.set("images", cacheKey, { ...freshResult, cached: false }, DEFAULT_LLM_CACHE_TTL_MS);
  return { ...freshResult, cached: false };
}

async function runImageGenerationUncached(parsed: ImageGenerationRequest, revisedPrompt: string | null): Promise<ImageGenerationRunResult> {
  const start = Date.now();
  const { prompt, model: requestedModel, n, size, negative_prompt, seed, quality } = parsed;

  const preferredModel = resolveImageGenModel(requestedModel);
  const reqId = `img_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

  // Token estimate for usage_counters bookkeeping. CF is neuron-based; we
  // approximate one image = neurons_per_call (from models row) but at routing
  // time we only have an estimate. Use a conservative 100 neurons unless the
  // model row tells us otherwise.
  const estimatedNeurons = (n ?? 1) * 100;

  const skipKeys = new Set<string>();
  let lastError: Error | null = null;

  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    let route: RouteResult;
    try {
      route = routeRequest(estimatedNeurons, skipKeys.size > 0 ? skipKeys : undefined, preferredModel, false, false, false, 'image_gen');
    } catch {
      return buildGuaranteedFallbackImages(prompt, n ?? 1, size, seed, start, attempt, lastError, revisedPrompt);
    }

    recordRequest(route.platform, route.modelId, route.keyId);

    try {
      const result = await route.provider.generateImage(
        route.apiKey,
        route.modelId,
        prompt,
        { n, size, negative_prompt, seed, quality },
      );

      // Approximate neuron usage by row's neurons_per_call when present.
      const neuronsRow = getDb().prepare("SELECT neurons_per_call FROM models WHERE platform = ? AND model_id = ?")
        .get(route.platform, route.modelId) as { neurons_per_call: number | null } | undefined;
      const neuronsUsed = (neuronsRow?.neurons_per_call ?? 100) * (n ?? 1);
      recordTokens(route.platform, route.modelId, route.keyId, neuronsUsed);
      recordSuccess(route.modelDbId);

      logRequest({
        platform: route.platform,
        modelId: route.modelId,
        status: 'success',
        inputTokens: prompt.length,
        outputTokens: neuronsUsed,
        latencyMs: Date.now() - start,
        error: null,
        attempts: attempt,
        hasImage: false,
        responseFormat: 'image',
        keyId: route.keyId,
        requestId: randomUUID(),
        modality: 'image_gen',
      });
      recordExecutionTelemetry({ platform: route.platform, modelId: route.modelId, success: true, latencyMs: Date.now() - start, step: "image_gen" });

      return {
        images: result.b64Images,
        mimeType: result.mimeType,
        routedPlatform: route.platform,
        routedModel: route.modelId,
        routedDisplayName: route.displayName,
        revisedPrompt,
        attempts: attempt,
        latencyMs: Date.now() - start,
      };
    } catch (err: any) {
      const latency = Date.now() - start;
      const errClass = classifyError(err?.message ?? '');
      logRequest({
        platform: route.platform,
        modelId: route.modelId,
        status: 'error',
        inputTokens: prompt.length,
        outputTokens: 0,
        latencyMs: latency,
        error: err?.message ?? 'unknown',
        errorClass: errClass,
        attempts: attempt,
        hasImage: false,
        responseFormat: 'image',
        keyId: route.keyId,
        requestId: randomUUID(),
        modality: 'image_gen',
      });
      recordExecutionTelemetry({ platform: route.platform, modelId: route.modelId, success: false, latencyMs: latency, errorCategory: classifyRealHealthError(err?.message ?? ''), errorMessage: err?.message ?? '', step: "image_gen" });

      const msgLower = String(err?.message ?? "").toLowerCase();
      if (isRetryableError(err) || msgLower.includes("402") || msgLower.includes("free_limit")) {
        const skipId = `${route.platform}:${route.modelId}:${route.keyId}`;
        skipKeys.add(skipId);
        const reason = classifyError(err.message);
        // Image-gen: only day-bucket exhaustion (shared CF neuron pool) is
        // truly key-wide. An `invalid_key`-classified error here is almost
        // always a single deprecated model returning 401/403 — NOT a dead
        // key — so it must NOT lock the whole provider (that would take
        // working models like FLUX.2 down with it). Genuine key death is
        // still caught key-wide by the chat/embedding dispatchers.
        if (reason === 'rate_limit_day') {
          setKeyCooldown(route.platform, route.keyId, reason);
        } else {
          setCooldown(route.platform, route.modelId, route.keyId, reason);
        }
        recordRateLimitHit(route.modelDbId);
        lastError = err;
        console.log(`[ImageGen] ${err.message.slice(0, 60)} from ${route.displayName} (${reason}), falling back (attempt ${attempt + 1}/${MAX_RETRIES})`);
        continue;
      }

      throw new ProviderFatalError(route.displayName, err);
    }
  }

  return buildGuaranteedFallbackImages(prompt, n ?? 1, size, seed, start, MAX_RETRIES, lastError, revisedPrompt);
}
