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
  pipeline: z.literal("search-voice-brief").or(z.literal("voice-brief")).or(z.literal("openmontage")),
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
