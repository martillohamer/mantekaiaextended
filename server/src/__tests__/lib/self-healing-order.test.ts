import { describe, it, expect, beforeEach, afterEach } from "vitest";
import Database from "better-sqlite3";
import { applyQualityOrder } from "../../lib/qualityRank.js";
import { realHealthMonitor, recordExecutionTelemetry } from "../../services/realHealth.js";

function createTestDb() {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE models (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      platform TEXT NOT NULL,
      model_id TEXT NOT NULL,
      display_name TEXT NOT NULL,
      intelligence_rank INTEGER NOT NULL,
      speed_rank INTEGER NOT NULL,
      rpm_limit INTEGER,
      rpd_limit INTEGER,
      is_reasoning INTEGER NOT NULL DEFAULT 0,
      modality TEXT NOT NULL DEFAULT 'text',
      enabled INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE fallback_config (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      model_db_id INTEGER NOT NULL REFERENCES models(id),
      priority INTEGER NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1
    );
  `);

  const insertModel = db.prepare(`
    INSERT INTO models (platform, model_id, display_name, intelligence_rank, speed_rank, rpm_limit, rpd_limit, is_reasoning, modality, enabled)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertFallback = db.prepare(`
    INSERT INTO fallback_config (model_db_id, priority, enabled)
    VALUES (?, ?, ?)
  `);

  const m1 = insertModel.run("groq", "llama-leader", "Llama Leader", 5, 4, 60, 1000, 0, "text", 1).lastInsertRowid as number;
  const m2 = insertModel.run("cerebras", "qwen-backup", "Qwen Backup", 6, 4, 60, 1000, 0, "text", 1).lastInsertRowid as number;

  insertFallback.run(m1, 10, 1);
  insertFallback.run(m2, 20, 1);

  return { db, m1, m2 };
}

function getOrderedModelIds(db: Database.Database): string[] {
  const rows = db.prepare(`
    SELECT m.model_id AS modelId
    FROM fallback_config fc
    JOIN models m ON m.id = fc.model_db_id
    ORDER BY fc.priority ASC
  `).all() as Array<{ modelId: string }>;
  return rows.map((r) => r.modelId);
}

describe("Auto-curacion y reordenacion en applyQualityOrder", () => {
  let db: Database.Database;
  let leaderId: number;

  beforeEach(() => {
    (realHealthMonitor as unknown as { states: Map<string, unknown> }).states.clear();
    const ctx = createTestDb();
    db = ctx.db;
    leaderId = ctx.m1;
  });

  afterEach(() => {
    (realHealthMonitor as unknown as { states: Map<string, unknown> }).states.clear();
    db.close();
  });

  it("prioriza el modelo con mejor ranking cuando no hay penalizaciones activas", () => {
    applyQualityOrder(db);
    expect(getOrderedModelIds(db)).toEqual(["llama-leader", "qwen-backup"]);
  });

  it("degrada la prioridad del modelo con fallos en realHealthMonitor y promueve el respaldo", () => {
    const baseTime = Date.now();
    for (let i = 0; i < 6; i++) {
      recordExecutionTelemetry(
        {
          platform: "groq",
          modelId: "llama-leader",
          latencyMs: 1200,
          success: false,
          errorCategory: "rate_limit",
          errorMessage: "429 Too Many Requests",
        },
        baseTime
      );
    }

    expect(realHealthMonitor.getPenalty("groq", "llama-leader", baseTime)).toBeGreaterThan(0);

    applyQualityOrder(db);
    expect(getOrderedModelIds(db)).toEqual(["qwen-backup", "llama-leader"]);

    const leaderRow = db.prepare("SELECT priority FROM fallback_config WHERE model_db_id = ?").get(leaderId) as { priority: number };
    const backupRow = db.prepare("SELECT priority FROM fallback_config WHERE model_db_id != ?").get(leaderId) as { priority: number };
    expect(leaderRow.priority).toBeGreaterThan(backupRow.priority);
  });

  it("recupera la posicion del modelo cuando encadena ejecuciones correctas", () => {
    const baseTime = Date.now();
    for (let i = 0; i < 6; i++) {
      recordExecutionTelemetry(
        {
          platform: "groq",
          modelId: "llama-leader",
          latencyMs: 900,
          success: false,
          errorCategory: "server_error",
          errorMessage: "502 Bad Gateway",
        },
        baseTime
      );
    }

    applyQualityOrder(db);
    expect(getOrderedModelIds(db)).toEqual(["qwen-backup", "llama-leader"]);

    for (let i = 0; i < 15; i++) {
      recordExecutionTelemetry(
        {
          platform: "groq",
          modelId: "llama-leader",
          latencyMs: 180,
          success: true,
        },
        baseTime + 120_000 + i * 1_000
      );
    }

    applyQualityOrder(db);
    expect(getOrderedModelIds(db)).toEqual(["llama-leader", "qwen-backup"]);
  });
});
