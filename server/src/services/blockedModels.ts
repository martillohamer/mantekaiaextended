import fs from "node:fs";
import path from "node:path";

export interface BlockedOverrideState {
  add: string[];
  remove: string[];
  updatedAt: string | null;
}

function resolveDefaultPath(): string {
  const containerDataDir = "/app/server/data";
  if (fs.existsSync(containerDataDir)) {
    return path.join(containerDataDir, "blocked-models-override.json");
  }
  return path.resolve(process.cwd(), "data", "blocked-models-override.json");
}

function normalizeList(items: unknown): string[] {
  if (!Array.isArray(items)) return [];
  const out = new Set<string>();
  for (const item of items) {
    if (typeof item !== "string") continue;
    const v = item.trim().toLowerCase();
    if (v) out.add(v);
  }
  return [...out];
}

export function getEnvBlockedPatterns(): string[] {
  return (process.env.BLOCKED_MODELS ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

class BlockedModelsManager {
  private readonly filePath: string;
  private cachedMtime = -1;
  private state: BlockedOverrideState = { add: [], remove: [], updatedAt: null };

  constructor(filePath = resolveDefaultPath()) {
    this.filePath = filePath;
    this.loadIfChanged(true);
  }

  private loadIfChanged(force = false): BlockedOverrideState {
    try {
      const stat = fs.statSync(this.filePath);
      if (!force && stat.mtimeMs === this.cachedMtime) return this.state;
      const raw = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
      this.state = {
        add: normalizeList(raw?.add),
        remove: normalizeList(raw?.remove),
        updatedAt: typeof raw?.updatedAt === "string" ? raw.updatedAt : null,
      };
      this.cachedMtime = stat.mtimeMs;
    } catch {
      this.state = { add: [], remove: [], updatedAt: null };
      this.cachedMtime = -1;
    }
    return this.state;
  }

  private save(next: BlockedOverrideState): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + "\n", "utf8");
    fs.renameSync(tmp, this.filePath);
    this.cachedMtime = fs.statSync(this.filePath).mtimeMs;
    this.state = next;
  }

  public getSnapshot() {
    const env = getEnvBlockedPatterns();
    const override = this.loadIfChanged();
    const effectiveSet = new Set<string>([...env, ...override.add]);
    for (const rem of override.remove) effectiveSet.delete(rem);
    return {
      filePath: this.filePath,
      env,
      override,
      effective: [...effectiveSet],
    };
  }

  public isBlocked(modelId?: string | null, displayName?: string | null): boolean {
    const { effective } = this.getSnapshot();
    if (effective.length === 0) return false;
    const hay = `${modelId ?? ""} ${displayName ?? ""}`.toLowerCase();
    return effective.some((pat) => hay.includes(pat));
  }

  public update(input: { add?: string[]; remove?: string[]; reset?: boolean }) {
    const current = input.reset
      ? { add: [], remove: [], updatedAt: null }
      : { ...this.loadIfChanged() };

    const addSet = new Set<string>(current.add);
    const removeSet = new Set<string>(current.remove);

    for (const pat of normalizeList(input.add)) {
      addSet.add(pat);
      removeSet.delete(pat);
    }
    for (const pat of normalizeList(input.remove)) {
      removeSet.add(pat);
      addSet.delete(pat);
    }

    const next: BlockedOverrideState = {
      add: [...addSet],
      remove: [...removeSet],
      updatedAt: new Date().toISOString(),
    };
    this.save(next);
    return this.getSnapshot();
  }
}

export const blockedModelsManager = new BlockedModelsManager();
