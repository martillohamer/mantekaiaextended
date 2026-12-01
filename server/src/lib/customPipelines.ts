import crypto from "crypto";
import { z } from "zod";
import { getDb } from "../db/index.js";
import { normalizeRoutingProfile, type RoutingProfile } from "./routingProfiles.js";

export const customStepSchema = z.object({
  type: z.enum(["stt", "tts", "llm", "image", "embedding", "search"]),
  inputKey: z.string().min(1).optional(),
  outputKey: z.string().min(1),
  params: z.record(z.any()).optional(),
});

export const createCustomPipelineSchema = z.object({
  id: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .regex(/^[a-z0-9-]+$/, "El ID solo puede contener minúsculas, números y guiones")
    .optional(),
  title: z.string().trim().min(2, "El título es obligatorio").max(80),
  description: z.string().trim().max(240).optional().default(""),
  steps: z.array(customStepSchema).min(1, "Debe incluir al menos un paso").max(8),
  defaultProfile: z.enum(["auto", "fast", "reasoning", "cheap"]).optional().default("auto"),
});

export interface CustomPipelineStep {
  type: "stt" | "tts" | "llm" | "image" | "embedding" | "search";
  inputKey?: string;
  outputKey: string;
  params?: Record<string, unknown>;
}

export interface CustomPipelineRecord {
  id: string;
  title: string;
  description: string;
  steps: CustomPipelineStep[];
  defaultProfile: RoutingProfile;
  createdAt: number;
}

function ensureTable(): void {
  const db = getDb();
  db.exec(`
    CREATE TABLE IF NOT EXISTS custom_pipelines (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT "",
      steps_json TEXT NOT NULL,
      default_profile TEXT NOT NULL DEFAULT "auto",
      created_at INTEGER NOT NULL
    )
  `);
}

function slugifyTitle(title: string): string {
  const base = title
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  const suffix = crypto.randomBytes(2).toString("hex");
  return `${base || "custom"}-${suffix}`;
}

export function listCustomPipelines(): CustomPipelineRecord[] {
  ensureTable();
  const db = getDb();
  const rows = db
    .prepare(
      "SELECT id, title, description, steps_json, default_profile, created_at FROM custom_pipelines ORDER BY created_at DESC"
    )
    .all() as Array<{
      id: string;
      title: string;
      description: string;
      steps_json: string;
      default_profile: string;
      created_at: number;
    }>;

  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    description: row.description,
    steps: JSON.parse(row.steps_json) as CustomPipelineStep[],
    defaultProfile: normalizeRoutingProfile(row.default_profile),
    createdAt: row.created_at,
  }));
}

export function getCustomPipelineById(id: string): CustomPipelineRecord | null {
  ensureTable();
  const db = getDb();
  const row = db
    .prepare(
      "SELECT id, title, description, steps_json, default_profile, created_at FROM custom_pipelines WHERE id = ?"
    )
    .get(id) as
    | {
        id: string;
        title: string;
        description: string;
        steps_json: string;
        default_profile: string;
        created_at: number;
      }
    | undefined;

  if (!row) return null;
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    steps: JSON.parse(row.steps_json) as CustomPipelineStep[],
    defaultProfile: normalizeRoutingProfile(row.default_profile),
    createdAt: row.created_at,
  };
}

export function createCustomPipeline(rawInput: unknown): CustomPipelineRecord {
  ensureTable();
  const parsed = createCustomPipelineSchema.parse(rawInput);
  const id = parsed.id ?? slugifyTitle(parsed.title);
  const createdAt = Date.now();
  const db = getDb();

  db.prepare(
    `INSERT INTO custom_pipelines (id, title, description, steps_json, default_profile, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    parsed.title,
    parsed.description,
    JSON.stringify(parsed.steps),
    parsed.defaultProfile,
    createdAt
  );

  return {
    id,
    title: parsed.title,
    description: parsed.description,
    steps: parsed.steps as CustomPipelineStep[],
    defaultProfile: parsed.defaultProfile,
    createdAt,
  };
}

export function deleteCustomPipeline(id: string): boolean {
  ensureTable();
  const db = getDb();
  const info = db.prepare("DELETE FROM custom_pipelines WHERE id = ?").run(id);
  return info.changes > 0;
}
