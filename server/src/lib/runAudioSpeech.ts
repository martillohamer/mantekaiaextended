import { z } from "zod";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";
import { routeRequest, recordRateLimitHit, recordSuccess, type RouteResult } from "../services/router.js";
import { recordRequest, recordTokens, setCooldown, setKeyCooldown, classifyError } from "../services/ratelimit.js";
import { getDb } from "../db/index.js";
import { responseCache, DEFAULT_LLM_CACHE_TTL_MS } from "./responseCache.js";
import {
  AllProvidersFailedError,
  ModelNotFoundError,
  ProviderFatalError,
  RoutingError,
  logRequest,
  isRetryableError,
} from "./runChatCompletion.js";
import type { TtsResult } from "../providers/base.js";

const execFileAsync = promisify(execFile);
const MAX_RETRIES = 4;
const MAX_INPUT_CHARS = 5000;

export const audioSpeechSchema = z.object({
  model: z.string().optional(),
  input: z.string().min(1).max(MAX_INPUT_CHARS),
  voice: z.string().optional(),
  response_format: z.enum(["mp3", "opus", "aac", "flac", "wav"]).optional(),
  speed: z.number().min(0.25).max(4.0).optional(),
});

export type AudioSpeechRequest = z.infer<typeof audioSpeechSchema>;

export interface AudioSpeechRunResult {
  audio: Buffer;
  mimeType: string;
  routedPlatform: string;
  routedModel: string;
  routedDisplayName: string;
  attempts: number;
  latencyMs: number;
  cached?: boolean;
}

const MIME_BY_FORMAT: Record<string, string> = {
  mp3: "audio/mpeg",
  opus: "audio/opus",
  aac: "audio/aac",
  flac: "audio/flac",
  wav: "audio/wav",
};

function detectSpanish(text: string): boolean {
  if (/[áéíóúüñ¿¡]/i.test(text)) return true;
  const esWords = text.match(/\b(el|la|los|las|de|del|que|en|un|una|por|para|con|hola|prueba|voz|texto|gracias)\b/gi);
  return (esWords?.length ?? 0) >= 2;
}

function resolveNeuralVoice(voice: string | undefined, text: string): { neuralVoice: string; lang: "es" | "en" } {
  const raw = (voice ?? "").trim();
  if (raw.includes("Neural")) {
    return { neuralVoice: raw, lang: raw.startsWith("es-") ? "es" : "en" };
  }
  const isEs = raw.toLowerCase().startsWith("es") || (!raw.toLowerCase().startsWith("en") && detectSpanish(text));
  const v = raw.toLowerCase();
  if (isEs) {
    const mapEs: Record<string, string> = {
      alloy: "es-ES-AlvaroNeural",
      echo: "es-ES-AlvaroNeural",
      onyx: "es-ES-AlvaroNeural",
      fable: "es-MX-JorgeNeural",
      nova: "es-ES-ElviraNeural",
      shimmer: "es-MX-DaliaNeural",
    };
    return { neuralVoice: mapEs[v] ?? "es-ES-AlvaroNeural", lang: "es" };
  }
  const mapEn: Record<string, string> = {
    alloy: "en-US-AndrewNeural",
    echo: "en-US-BrianNeural",
    onyx: "en-US-ChristopherNeural",
    fable: "en-GB-RyanNeural",
    nova: "en-US-AvaNeural",
    shimmer: "en-US-EmmaNeural",
  };
  return { neuralVoice: mapEn[v] ?? "en-US-AndrewNeural", lang: "en" };
}

async function transcodeBuffer(inputBuf: Buffer, inputExt: string, targetFormat: string): Promise<Buffer> {
  if (inputExt === targetFormat) return inputBuf;
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "tts-conv-"));
  const inFile = path.join(tmpDir, `in.${inputExt}`);
  const outFile = path.join(tmpDir, `out.${targetFormat}`);
  try {
    await fs.writeFile(inFile, inputBuf);
    await execFileAsync("ffmpeg", ["-y", "-i", inFile, outFile]);
    return await fs.readFile(outFile);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function synthesizeWithEdgeNeural(parsed: AudioSpeechRequest): Promise<{ audio: Buffer; mimeType: string; voiceUsed: string }> {
  const format = parsed.response_format ?? "mp3";
  const { neuralVoice } = resolveNeuralVoice(parsed.voice, parsed.input);
  const speed = parsed.speed ?? 1.0;
  const ratePct = Math.round((speed - 1.0) * 100);
  const rateStr = ratePct >= 0 ? `+${ratePct}%` : `${ratePct}%`;

  const tts = new MsEdgeTTS();
  await tts.setMetadata(neuralVoice, OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3);

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "edge-tts-"));
  try {
    const { audioFilePath } = await tts.toFile(tmpDir, parsed.input, { rate: rateStr });
    const mp3Buf = await fs.readFile(audioFilePath);
    const finalBuf = await transcodeBuffer(mp3Buf, "mp3", format);
    return { audio: finalBuf, mimeType: MIME_BY_FORMAT[format] ?? "audio/mpeg", voiceUsed: neuralVoice };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function synthesizeWithOfflineEspeak(parsed: AudioSpeechRequest): Promise<{ audio: Buffer; mimeType: string }> {
  const format = parsed.response_format ?? "mp3";
  const { lang } = resolveNeuralVoice(parsed.voice, parsed.input);
  const wpm = Math.max(80, Math.min(400, Math.round(165 * (parsed.speed ?? 1.0))));
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "espeak-tts-"));
  const wavFile = path.join(tmpDir, "raw.wav");
  try {
    await execFileAsync("espeak-ng", ["-v", lang, "-s", String(wpm), "-w", wavFile, parsed.input]);
    const wavBuf = await fs.readFile(wavFile);
    const finalBuf = await transcodeBuffer(wavBuf, "wav", format);
    return { audio: finalBuf, mimeType: MIME_BY_FORMAT[format] ?? "audio/mpeg" };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

function resolveTtsModel(requestedModel: string | undefined): number | undefined {
  if (!requestedModel) return undefined;
  const norm = requestedModel.toLowerCase();
  if (norm === "neural-tts" || norm === "edge-tts" || norm === "tts-1" || norm === "tts-1-hd") {
    return undefined;
  }
  const db = getDb();
  const row = (db.prepare("SELECT id, enabled, modality FROM models WHERE model_id = ?").get(requestedModel)
    ?? db.prepare("SELECT id, enabled, modality FROM models WHERE model_id LIKE ?").get(`%/${requestedModel}`)) as
      { id: number; enabled: number; modality: string | null } | undefined;
  if (!row) throw new ModelNotFoundError(requestedModel, false);
  if (!row.enabled) throw new ModelNotFoundError(requestedModel, true);
  if (row.modality !== "audio_tts") return undefined;
  return row.id;
}

export async function runAudioSpeech(parsed: AudioSpeechRequest): Promise<AudioSpeechRunResult> {
  const start = Date.now();
  const format = parsed.response_format ?? "mp3";
  const cacheKey = responseCache.buildKey("tts", {
    model: parsed.model ?? "auto",
    input: parsed.input,
    voice: parsed.voice ?? "auto",
    format,
    speed: parsed.speed ?? 1.0,
  });

  const cachedHit = responseCache.get<Omit<AudioSpeechRunResult, "latencyMs" | "cached">>(cacheKey);
  if (cachedHit) {
    return {
      ...cachedHit,
      attempts: 0,
      latencyMs: Math.max(1, Date.now() - start),
      cached: true,
    };
  }

  const preferredModel = resolveTtsModel(parsed.model);
  const reqId = `tts_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const promptTokens = Math.ceil(parsed.input.length / 4);
  const forceNeural = ["neural-tts", "edge-tts"].includes((parsed.model ?? "").toLowerCase());

  if (!forceNeural) {
    const estimatedNeurons = 30;
    const skipKeys = new Set<string>();

    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      let route: RouteResult;
      try {
        route = routeRequest(
          estimatedNeurons,
          skipKeys.size > 0 ? skipKeys : undefined,
          preferredModel,
          false,
          false,
          false,
          "audio_tts"
        );
      } catch {
        break;
      }

      recordRequest(route.platform, route.modelId, route.keyId);

      try {
        const result: TtsResult = await route.provider.synthesizeSpeech(route.apiKey, route.modelId, parsed.input, {
          voice: parsed.voice,
          responseFormat: parsed.response_format,
          speed: parsed.speed,
        });

        recordTokens(route.platform, route.modelId, route.keyId, promptTokens);
        recordSuccess(route.modelDbId);

        logRequest({
          platform: route.platform,
          modelId: route.modelId,
          status: "success",
          inputTokens: promptTokens,
          outputTokens: result.audio.length,
          latencyMs: Date.now() - start,
          error: null,
          attempts: attempt,
          responseFormat: format,
          keyId: route.keyId,
          requestId: reqId,
          modality: "audio_tts",
        });

        const payload: Omit<AudioSpeechRunResult, "latencyMs" | "cached"> = {
          audio: result.audio,
          mimeType: result.mimeType,
          routedPlatform: route.platform,
          routedModel: route.modelId,
          routedDisplayName: route.displayName,
          attempts: attempt,
        };
        responseCache.set("tts", cacheKey, payload, DEFAULT_LLM_CACHE_TTL_MS);
        return { ...payload, latencyMs: Date.now() - start, cached: false };
      } catch (err: any) {
        const errClass = classifyError(err?.message ?? "");
        logRequest({
          platform: route.platform,
          modelId: route.modelId,
          status: "error",
          inputTokens: 0,
          outputTokens: 0,
          latencyMs: Date.now() - start,
          error: err?.message ?? "unknown",
          errorClass: errClass,
          attempts: attempt,
          responseFormat: format,
          keyId: route.keyId,
          requestId: reqId,
          modality: "audio_tts",
        });

        if (isRetryableError(err)) {
          skipKeys.add(`${route.platform}:${route.modelId}:${route.keyId}`);
          if (errClass === "invalid_key" || errClass === "rate_limit_day") {
            setKeyCooldown(route.platform, route.keyId, errClass);
          } else {
            setCooldown(route.platform, route.modelId, route.keyId, errClass);
          }
          recordRateLimitHit(route.modelDbId);
          continue;
        }
        break;
      }
    }
  }

  // Nivel 2: Voz Neuronal HD sin API Key (Edge Neural TTS)
  try {
    const neural = await synthesizeWithEdgeNeural(parsed);
    const payload: Omit<AudioSpeechRunResult, "latencyMs" | "cached"> = {
      audio: neural.audio,
      mimeType: neural.mimeType,
      routedPlatform: "edge-neural",
      routedModel: neural.voiceUsed,
      routedDisplayName: `Edge Neural (${neural.voiceUsed})`,
      attempts: 1,
    };
    responseCache.set("tts", cacheKey, payload, DEFAULT_LLM_CACHE_TTL_MS);
    return { ...payload, latencyMs: Date.now() - start, cached: false };
  } catch (neuralErr: any) {
    console.warn("[TTS] Edge Neural fallback failed, switching to offline espeak-ng:", neuralErr?.message ?? neuralErr);
  }

  // Nivel 3: Failsafe 100% Offline (espeak-ng + ffmpeg)
  try {
    const offline = await synthesizeWithOfflineEspeak(parsed);
    const payload: Omit<AudioSpeechRunResult, "latencyMs" | "cached"> = {
      audio: offline.audio,
      mimeType: offline.mimeType,
      routedPlatform: "local-offline",
      routedModel: "espeak-ng",
      routedDisplayName: "Local Offline TTS (espeak-ng)",
      attempts: 2,
    };
    responseCache.set("tts", cacheKey, payload, DEFAULT_LLM_CACHE_TTL_MS);
    return { ...payload, latencyMs: Date.now() - start, cached: false };
  } catch (offlineErr: any) {
    throw new AllProvidersFailedError(`All TTS engines failed: ${offlineErr?.message ?? "unknown"}`);
  }
}
