import { z } from "zod";
import { classifyError as classifyRealHealthError, recordExecutionTelemetry } from '../services/realHealth.js';
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { env as hfEnv, pipeline } from "@huggingface/transformers";
import { routeRequest, recordRateLimitHit, recordSuccess, type RouteResult } from "../services/router.js";
import { recordRequest, recordTokens, setCooldown, setKeyCooldown, classifyError } from "../services/ratelimit.js";
import { getDb } from "../db/index.js";
import { responseCache, DEFAULT_LLM_CACHE_TTL_MS } from "./responseCache.js";
import {
  isRetryableError,
  ModelNotFoundError,
  AllProvidersFailedError,
  ProviderFatalError,
  RoutingError,
  logRequest,
} from "./runChatCompletion.js";

const execFileAsync = promisify(execFile);

const MAX_RETRIES = 6;
const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
const ALLOWED_AUDIO_MIME = [
  "audio/wav", "audio/x-wav", "audio/wave",
  "audio/mp3", "audio/mpeg",
  "audio/flac", "audio/x-flac",
  "audio/ogg", "audio/opus",
  "audio/webm",
  "audio/m4a", "audio/mp4", "audio/x-m4a", "audio/aac",
];
const AUDIO_FETCH_TIMEOUT_MS = 30_000;
const LOCAL_WHISPER_MODEL = process.env.LOCAL_WHISPER_MODEL || "onnx-community/whisper-small";
const LOCAL_MODELS_CACHE_DIR = path.resolve(process.cwd(), "data", "models-cache");

hfEnv.cacheDir = LOCAL_MODELS_CACHE_DIR;
hfEnv.allowLocalModels = true;

let localAsrPipelinePromise: Promise<any> | null = null;

async function getLocalAsrPipeline(): Promise<any> {
  if (!localAsrPipelinePromise) {
    localAsrPipelinePromise = (async () => {
      await fs.mkdir(LOCAL_MODELS_CACHE_DIR, { recursive: true });
      return pipeline("automatic-speech-recognition", LOCAL_WHISPER_MODEL, {
        dtype: "q8",
        device: "cpu",
      });
    })().catch((err) => {
      localAsrPipelinePromise = null;
      throw err;
    });
  }
  return localAsrPipelinePromise;
}

const audioRefSchema = z.string().refine(
  (u) => u.startsWith("data:audio/") || u.startsWith("https://") || u.startsWith("http://"),
  { message: "audio must be data:audio/* or http(s)://" },
);

export const audioTranscriptionSchema = z.object({
  audio: audioRefSchema,
  model: z.string().optional(),
  language: z.string().min(2).max(8).optional(),
  response_format: z.enum(["json", "text", "verbose_json"]).optional(),
  temperature: z.number().min(0).max(1).optional(),
  prompt: z.string().max(2000).optional(),
});

export type AudioTranscriptionRequest = z.infer<typeof audioTranscriptionSchema>;

export interface AudioTranscriptionRunResult {
  text: string;
  language?: string;
  duration?: number;
  segments?: Array<{ start: number; end: number; text: string }>;
  routedPlatform: string;
  routedModel: string;
  routedDisplayName: string;
  attempts: number;
  latencyMs: number;
  cached?: boolean;
}

function isPrivateHost(host: string): boolean {
  if (!host) return true;
  const h = host.toLowerCase();
  if (h === "localhost" || h.endsWith(".local")) return true;
  const ipv4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b] = ipv4.slice(1).map(Number);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
  }
  if (h === "::1" || h.startsWith("fe80:")) return true;
  return false;
}

async function loadAudioBytes(ref: string): Promise<{ buf: Buffer; mime: string }> {
  if (ref.startsWith("data:")) {
    const m = ref.match(/^data:(audio\/[\w+.-]+);base64,(.+)$/i);
    if (!m) throw new Error("invalid data URL (expected data:audio/<type>;base64,...)");
    const mime = m[1].toLowerCase();
    if (!ALLOWED_AUDIO_MIME.includes(mime)) throw new Error(`audio MIME not allowed: ${mime}`);
    const buf = Buffer.from(m[2], "base64");
    if (buf.length > MAX_AUDIO_BYTES) throw new Error(`audio too large: ${buf.length} > ${MAX_AUDIO_BYTES}`);
    return { buf, mime };
  }
  if (!(ref.startsWith("http://") || ref.startsWith("https://"))) {
    throw new Error("audio must be data:audio/* or http(s)://");
  }
  let parsed: URL;
  try { parsed = new URL(ref); } catch { throw new Error("audio url invalid"); }
  if (isPrivateHost(parsed.hostname)) throw new Error("audio url host blocked (private/loopback)");
  const res = await fetch(ref, { signal: AbortSignal.timeout(AUDIO_FETCH_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`audio fetch failed: HTTP ${res.status}`);
  const mime = (res.headers.get("content-type") ?? "audio/wav").split(";")[0].trim().toLowerCase();
  if (!mime.startsWith("audio/")) throw new Error(`audio MIME not allowed: ${mime}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_AUDIO_BYTES) throw new Error(`audio too large: ${buf.length} > ${MAX_AUDIO_BYTES}`);
  return { buf, mime };
}

async function decodeTo16kFloat32(audioBuf: Buffer): Promise<{ samples: Float32Array; durationSec: number }> {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "stt-"));
  const inFile = path.join(tmpDir, "input.bin");
  const outFile = path.join(tmpDir, "audio_16k.f32");
  try {
    await fs.writeFile(inFile, audioBuf);
    await execFileAsync("ffmpeg", [
      "-y",
      "-i", inFile,
      "-vn",
      "-ac", "1",
      "-ar", "16000",
      "-f", "f32le",
      outFile,
    ], { timeout: 30_000 });
    const raw = await fs.readFile(outFile);
    const aligned = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
    const samples = new Float32Array(aligned);
    const durationSec = Number((samples.length / 16000).toFixed(2));
    return { samples, durationSec };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function runLocalNeuralWhisper(
  audioBuf: Buffer,
  language?: string,
): Promise<{ text: string; language: string; duration: number; segments: Array<{ start: number; end: number; text: string }> }> {
  const { samples, durationSec } = await decodeTo16kFloat32(audioBuf);
  if (samples.length === 0) {
    return { text: "", language: language || "es", duration: 0, segments: [] };
  }
  const transcriber = await getLocalAsrPipeline();
  const options: Record<string, unknown> = {
    task: "transcribe",
    chunk_length_s: 30,
    stride_length_s: 5,
    return_timestamps: true,
  };
  if (language) {
    options.language = language.split("-")[0].toLowerCase();
  }
  const out = await transcriber(samples, options);
  const text = String(out?.text ?? "").trim();
  const chunks = Array.isArray(out?.chunks) ? out.chunks : [];
  const segments = chunks.map((c: any) => ({
    start: Array.isArray(c.timestamp) && typeof c.timestamp[0] === "number" ? Number(c.timestamp[0].toFixed(2)) : 0,
    end: Array.isArray(c.timestamp) && typeof c.timestamp[1] === "number" ? Number(c.timestamp[1].toFixed(2)) : durationSec,
    text: String(c.text ?? "").trim(),
  })).filter((s: { text: string }) => s.text.length > 0);

  return {
    text,
    language: language ? language.split("-")[0].toLowerCase() : "auto",
    duration: durationSec,
    segments: segments.length > 0 ? segments : (text ? [{ start: 0, end: durationSec, text }] : []),
  };
}

function isLocalWhisperAlias(requestedModel: string | undefined): boolean {
  if (!requestedModel) return false;
  const m = requestedModel.trim().toLowerCase();
  return m === "local-whisper" || m === "whisper-local" || m === "onnx-whisper" || m === LOCAL_WHISPER_MODEL.toLowerCase();
}

function resolveAudioModel(requestedModel: string | undefined): number | undefined {
  if (!requestedModel || isLocalWhisperAlias(requestedModel)) return undefined;
  const db = getDb();
  const row = (db.prepare("SELECT id, enabled, modality FROM models WHERE model_id = ?").get(requestedModel)
    ?? db.prepare("SELECT id, enabled, modality FROM models WHERE model_id LIKE ?").get(`%/${requestedModel}`)) as
      { id: number; enabled: number; modality: string | null } | undefined;
  if (!row) throw new ModelNotFoundError(requestedModel, false);
  if (!row.enabled) throw new ModelNotFoundError(requestedModel, true);
  if (row.modality !== "audio_stt") return undefined;
  return row.id;
}

export async function runAudioTranscription(parsed: AudioTranscriptionRequest): Promise<AudioTranscriptionRunResult> {
  const start = Date.now();
  const reqId = `audio_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

  const audioData = await loadAudioBytes(parsed.audio);
  const audioHash = crypto.createHash("sha256").update(audioData.buf).digest("hex");

  const cacheKey = responseCache.buildKey("stt", {
    audioHash,
    model: parsed.model ?? "auto",
    language: parsed.language ?? "auto",
    prompt: parsed.prompt ?? "",
    temperature: parsed.temperature ?? 0,
    responseFormat: parsed.response_format ?? "json",
  });

  const cached = responseCache.get<AudioTranscriptionRunResult>(cacheKey, DEFAULT_LLM_CACHE_TTL_MS);
  if (cached) {
    return {
      ...cached,
      attempts: 0,
      latencyMs: Date.now() - start,
      cached: true,
    };
  }

  const forceLocal = isLocalWhisperAlias(parsed.model);
  const preferredModel = resolveAudioModel(parsed.model);
  const estimatedNeurons = 200;

  const skipKeys = new Set<string>();
  let lastError: Error | null = null;
  let attemptsUsed = 0;

  if (!forceLocal) {
    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      attemptsUsed = attempt;
      let route: RouteResult;
      try {
        route = routeRequest(estimatedNeurons, skipKeys.size > 0 ? skipKeys : undefined, preferredModel,
          false, false, false, "audio_stt");
      } catch (err: any) {
        lastError = err;
        break;
      }

      recordRequest(route.platform, route.modelId, route.keyId);

      try {
        const result = await route.provider.transcribeAudio(route.apiKey, route.modelId, audioData.buf, {
          language: parsed.language,
          prompt: parsed.prompt,
          temperature: parsed.temperature,
          responseFormat: parsed.response_format,
        });

        const neuronsRow = getDb().prepare("SELECT neurons_per_call FROM models WHERE platform = ? AND model_id = ?")
          .get(route.platform, route.modelId) as { neurons_per_call: number | null } | undefined;
        const neuronsUsed = neuronsRow?.neurons_per_call ?? 200;
        recordTokens(route.platform, route.modelId, route.keyId, neuronsUsed);
        recordSuccess(route.modelDbId);

        const latencyMs = Date.now() - start;
        logRequest({
          platform: route.platform,
          modelId: route.modelId,
          status: "success",
          inputTokens: audioData.buf.length,
          outputTokens: result.text.length,
          latencyMs,
          error: null,
          attempts: attempt,
          responseFormat: "audio_stt",
          keyId: route.keyId,
          requestId: reqId,
          modality: "audio_stt",
        });
        recordExecutionTelemetry({ platform: route.platform, modelId: route.modelId, success: true, latencyMs: Date.now() - start, step: "audio_stt" });

        const payload: AudioTranscriptionRunResult = {
          text: result.text,
          language: result.language,
          duration: result.duration,
          segments: result.segments,
          routedPlatform: route.platform,
          routedModel: route.modelId,
          routedDisplayName: route.displayName,
          attempts: attempt,
          latencyMs,
          cached: false,
        };
        responseCache.set("stt", cacheKey, payload, DEFAULT_LLM_CACHE_TTL_MS);
        return payload;
      } catch (err: any) {
        const latency = Date.now() - start;
        const errClass = classifyError(err?.message ?? "");
        logRequest({
          platform: route.platform,
          modelId: route.modelId,
          status: "error",
          inputTokens: audioData.buf.length,
          outputTokens: 0,
          latencyMs: latency,
          error: err?.message ?? "unknown",
          errorClass: errClass,
          attempts: attempt,
          responseFormat: "audio_stt",
          keyId: route.keyId,
          requestId: reqId,
          modality: "audio_stt",
        });
        recordExecutionTelemetry({ platform: route.platform, modelId: route.modelId, success: false, latencyMs: latency, errorCategory: classifyRealHealthError(err?.message ?? ''), errorMessage: err?.message ?? '', step: "audio_stt" });

        if (isRetryableError(err)) {
          const skipId = `${route.platform}:${route.modelId}:${route.keyId}`;
          skipKeys.add(skipId);
          const reason = classifyError(err.message);
          if (reason === "invalid_key" || reason === "rate_limit_day") {
            setKeyCooldown(route.platform, route.keyId, reason);
          } else {
            setCooldown(route.platform, route.modelId, route.keyId, reason);
          }
          recordRateLimitHit(route.modelDbId);
          lastError = err;
          console.log(`[Audio] ${err.message.slice(0, 60)} from ${route.displayName} (${reason}), falling back (attempt ${attempt + 1}/${MAX_RETRIES})`);
          continue;
        }

        lastError = err;
        break;
      }
    }
  }

  // Nivel 2: Whisper Neuronal Local (ONNX / @huggingface/transformers + FFmpeg 16kHz)
  try {
    const local = await runLocalNeuralWhisper(audioData.buf, parsed.language);
    const latencyMs = Date.now() - start;
    logRequest({
      platform: "local-neural",
      modelId: LOCAL_WHISPER_MODEL,
      status: "success",
      inputTokens: audioData.buf.length,
      outputTokens: local.text.length,
      latencyMs,
      error: null,
      attempts: forceLocal ? 0 : attemptsUsed + 1,
      responseFormat: "audio_stt",
      requestId: reqId,
      modality: "audio_stt",
    });

    const payload: AudioTranscriptionRunResult = {
      text: local.text,
      language: local.language,
      duration: local.duration,
      segments: local.segments,
      routedPlatform: "local-neural",
      routedModel: LOCAL_WHISPER_MODEL,
      routedDisplayName: "Whisper Small Local (ONNX)",
      attempts: forceLocal ? 0 : attemptsUsed + 1,
      latencyMs,
      cached: false,
    };
    responseCache.set("stt", cacheKey, payload, DEFAULT_LLM_CACHE_TTL_MS);
    return payload;
  } catch (localErr: any) {
    if (lastError instanceof RoutingError) {
      throw new RoutingError(`${lastError.message}; local fallback failed: ${localErr?.message ?? localErr}`, lastError.status);
    }
    throw new AllProvidersFailedError(lastError?.message ?? localErr?.message ?? "unknown");
  }
}
