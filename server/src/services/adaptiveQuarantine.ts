import fs from "node:fs";
import path from "node:path";

export type QuarantineState = "open" | "half_open";

export interface QuarantineEntry {
  platform: string;
  modelId: string;
  strikes: number;
  reason: string;
  quarantinedAt: number;
  expiresAt: number;
  probeInFlight?: boolean;
}

function resolveQuarantinePath(): string {
  const containerDataDir = "/app/server/data";
  if (fs.existsSync(containerDataDir)) {
    return path.join(containerDataDir, "quarantine-state.json");
  }
  return path.resolve(process.cwd(), "data", "quarantine-state.json");
}

function keyFor(platform: string, modelId: string): string {
  return `${platform.toLowerCase()}:${modelId.toLowerCase()}`;
}

class AdaptiveQuarantineManager {
  private readonly filePath: string;
  private entries = new Map<string, QuarantineEntry>();

  constructor(filePath = resolveQuarantinePath()) {
    this.filePath = filePath;
    this.load();
  }

  private load(): void {
    try {
      const raw = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
      if (!Array.isArray(raw)) return;
      const now = Date.now();
      for (const item of raw) {
        if (!item?.platform || !item?.modelId || typeof item.expiresAt !== "number") continue;
        if (item.expiresAt > now - 60_000) {
          this.entries.set(keyFor(item.platform, item.modelId), {
            platform: String(item.platform),
            modelId: String(item.modelId),
            strikes: Number(item.strikes) || 1,
            reason: String(item.reason || "degradation"),
            quarantinedAt: Number(item.quarantinedAt) || now,
            expiresAt: Number(item.expiresAt),
            probeInFlight: false,
          });
        }
      }
    } catch {
      // Sin archivo inicial: arranca vacío
    }
  }

  private save(): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const tmp = `${this.filePath}.tmp`;
      const data = [...this.entries.values()].map(({ probeInFlight: _p, ...rest }) => rest);
      fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", "utf8");
      fs.renameSync(tmp, this.filePath);
    } catch {
      // No bloquear el router por fallo de escritura en disco
    }
  }

  public recordFailure(platform: string, modelId: string, reason: string, now = Date.now()): QuarantineEntry {
    const key = keyFor(platform, modelId);
    const prev = this.entries.get(key);
    const strikes = (prev?.strikes ?? 0) + 1;
    const baseMs = 30_000; // 30s inicial
    const maxMs = 15 * 60_000; // tope 15 min
    const ttlMs = Math.min(maxMs, baseMs * 2 ** Math.min(strikes - 1, 5));

    const entry: QuarantineEntry = {
      platform,
      modelId,
      strikes,
      reason,
      quarantinedAt: now,
      expiresAt: now + ttlMs,
      probeInFlight: false,
    };
    this.entries.set(key, entry);
    this.save();
    return entry;
  }

  public recordSuccess(platform: string, modelId: string): void {
    const key = keyFor(platform, modelId);
    if (this.entries.delete(key)) {
      this.save();
    }
  }

  public checkAccess(platform: string, modelId: string, now = Date.now()): {
    allowed: boolean;
    state: "allowed" | "quarantined" | "half_open";
    entry?: QuarantineEntry;
  } {
    const key = keyFor(platform, modelId);
    const entry = this.entries.get(key);
    if (!entry) return { allowed: true, state: "allowed" };

    if (now < entry.expiresAt) {
      return { allowed: false, state: "quarantined", entry };
    }

    if (!entry.probeInFlight) {
      entry.probeInFlight = true;
      return { allowed: true, state: "half_open", entry };
    }

    return { allowed: false, state: "quarantined", entry };
  }

  public listActive(now = Date.now()): QuarantineEntry[] {
    const out: QuarantineEntry[] = [];
    for (const [k, entry] of this.entries.entries()) {
      if (entry.expiresAt + 5 * 60_000 < now) {
        this.entries.delete(k);
        continue;
      }
      out.push(entry);
    }
    return out;
  }

  public clear(opts?: { platform?: string; modelId?: string; all?: boolean }): number {
    if (opts?.all) {
      const count = this.entries.size;
      this.entries.clear();
      this.save();
      return count;
    }
    if (opts?.modelId) {
      const target = opts.modelId.toLowerCase();
      let removed = 0;
      for (const [k, v] of this.entries.entries()) {
        if (v.modelId.toLowerCase() === target && (!opts.platform || v.platform.toLowerCase() === opts.platform.toLowerCase())) {
          this.entries.delete(k);
          removed++;
        }
      }
      if (removed > 0) this.save();
      return removed;
    }
    return 0;
  }
}

export const adaptiveQuarantine = new AdaptiveQuarantineManager();
