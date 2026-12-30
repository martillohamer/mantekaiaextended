import { z } from "zod";

export const zeroLeakReceiptSchema = z.object({
  generatedAt: z.string(),
  vaultDisposed: z.boolean(),
  strictPrivateSearch: z.boolean(),
  searvga: z.object({
    used: z.boolean(),
    coreReachable: z.boolean(),
    torSocksReachable: z.boolean(),
    torSocksPort: z.number().int().positive(),
    blockedByPolicy: z.boolean(),
  }),
  redactionCounts: z.object({
    secret: z.number().int().nonnegative(),
    email: z.number().int().nonnegative(),
    phone: z.number().int().nonnegative(),
    path: z.number().int().nonnegative(),
  }),
  totalRedactions: z.number().int().nonnegative(),
});

export const relativeArtifactPathSchema = z
  .string()
  .min(1)
  .refine((p) => !p.startsWith("/") && !/^[A-Za-z]:[\\/]/.test(p) && !p.includes(".."), {
    message: "La ruta del artefacto debe ser relativa y sin traversal",
  });

export const openMontageOutputSchema = z.object({
  pipeline: z.union([
    z.literal("search-voice-brief"),
    z.literal("voice-brief"),
    z.literal("openmontage"),
  ]),
  artifactPath: relativeArtifactPathSchema,
  format: z.enum(["mp4", "webm", "mp3", "wav", "ogg"]),
  durationSec: z.number().positive(),
  sampleRateHz: z.number().int().min(8000).max(192000).default(48000),
  duckingApplied: z.boolean().default(false),
  voiceEngine: z.string().min(1).optional(),
  privacyReceipt: zeroLeakReceiptSchema.optional(),
});

export const hamerSoundOutputSchema = z.object({
  deck: z.enum(["A", "B", "MASTER"]),
  artifactPath: relativeArtifactPathSchema,
  format: z.enum(["wav", "flac", "mp3", "ogg"]),
  durationSec: z.number().positive(),
  sampleRateHz: z.number().int().min(22050).max(192000).default(44100),
  bpm: z.number().positive().max(300).optional(),
  peakDb: z.number().max(0).optional(),
});

export type OpenMontageOutput = z.infer<typeof openMontageOutputSchema>;
export type HamerSoundOutput = z.infer<typeof hamerSoundOutputSchema>;

export function auditPipelineCreativeOutput(
  pipelineId: string,
  finalOutput: unknown
): { valid: boolean; issues: string[]; hasPrivacyReceipt: boolean } {
  const isAudioPipeline = pipelineId === "search-voice-brief" || pipelineId === "voice-brief";
  if (!isAudioPipeline || !finalOutput || typeof finalOutput !== "object") {
    return { valid: true, issues: [], hasPrivacyReceipt: false };
  }

  const raw = finalOutput as Record<string, unknown>;
  const audioCandidate =
    raw.audio && typeof raw.audio === "object"
      ? (raw.audio as Record<string, unknown>)
      : raw;

  const receiptParsed = zeroLeakReceiptSchema.safeParse(raw.privacyReceipt);
  const candidate = {
    pipeline: pipelineId,
    artifactPath: audioCandidate.artifactPath ?? audioCandidate.path ?? audioCandidate.url,
    format: audioCandidate.format,
    durationSec: audioCandidate.durationSec ?? audioCandidate.duration,
    sampleRateHz: audioCandidate.sampleRateHz ?? 48000,
    duckingApplied: Boolean(audioCandidate.duckingApplied),
    voiceEngine: typeof audioCandidate.voiceEngine === "string" ? audioCandidate.voiceEngine : undefined,
    privacyReceipt: receiptParsed.success ? receiptParsed.data : undefined,
  };

  const parsed = openMontageOutputSchema.safeParse(candidate);
  if (parsed.success) {
    return { valid: true, issues: [], hasPrivacyReceipt: receiptParsed.success };
  }

  return {
    valid: false,
    issues: parsed.error.issues.map((i) => `${i.path.join(".") || "root"}: ${i.message}`),
    hasPrivacyReceipt: receiptParsed.success,
  };
}
