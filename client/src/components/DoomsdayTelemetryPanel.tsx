export interface TtftGuardStatsView {
  racesTriggered?: number;
  winsPrimary?: number;
  winsSecondary?: number;
  avgSavedMs?: number;
  lastRaceAt?: string | null;
}

export interface TtftGuardView {
  enabled?: boolean;
  thresholdMs?: number;
  maxQuotaPenalty?: number;
  stats?: TtftGuardStatsView;
}

export interface StreamWatchdogView {
  stallTimeoutMs?: number;
  stallsDetected?: number;
  lastStallAt?: string | null;
}

interface Props {
  ttftGuard?: TtftGuardView;
  streamWatchdog?: StreamWatchdogView;
  quota?: Record<string, unknown> | unknown[] | null;
}

export function DoomsdayTelemetryPanel({ ttftGuard, streamWatchdog, quota }: Props) {
  const stats = ttftGuard?.stats ?? {};
  const quotaCount = Array.isArray(quota) ? quota.length : quota && typeof quota === "object" ? Object.keys(quota).length : 0;
  const stalls = streamWatchdog?.stallsDetected ?? 0;

  return (
    <section
      className="rounded-lg border p-4 font-mono text-xs"
      style={{
        backgroundColor: "#050806",
        borderColor: "rgba(0, 230, 118, 0.28)",
        color: "#E6F4EA",
      }}
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span
            className="inline-block h-2 w-2 rounded-full"
            style={{ backgroundColor: ttftGuard?.enabled ? "#00E676" : "#64748B" }}
          />
          <span className="font-semibold tracking-wider uppercase" style={{ color: "#00E676" }}>
            Latveria // TTFT Guard Telemetry
          </span>
        </div>
        <span className="rounded border px-2 py-0.5 text-[11px]" style={{ borderColor: "rgba(0,230,118,0.35)" }}>
          {ttftGuard?.enabled ? `ACTIVE · ${ttftGuard?.thresholdMs ?? 2500}ms` : "STANDBY"}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
        <div className="rounded border border-white/10 bg-black/40 p-2">
          <div className="text-[10px] text-neutral-400">RACES</div>
          <div className="mt-0.5 text-sm font-bold text-white">{stats.racesTriggered ?? 0}</div>
        </div>
        <div className="rounded border border-white/10 bg-black/40 p-2">
          <div className="text-[10px] text-neutral-400">PRIMARY WINS</div>
          <div className="mt-0.5 text-sm font-bold" style={{ color: "#00E676" }}>{stats.winsPrimary ?? 0}</div>
        </div>
        <div className="rounded border border-white/10 bg-black/40 p-2">
          <div className="text-[10px] text-neutral-400">SECONDARY WINS</div>
          <div className="mt-0.5 text-sm font-bold text-amber-300">{stats.winsSecondary ?? 0}</div>
        </div>
        <div className="rounded border border-white/10 bg-black/40 p-2">
          <div className="text-[10px] text-neutral-400">AVG SAVED</div>
          <div className="mt-0.5 text-sm font-bold text-white">{stats.avgSavedMs ?? 0}ms</div>
        </div>
        <div className="rounded border border-white/10 bg-black/40 p-2">
          <div className="text-[10px] text-neutral-400">STALLS</div>
          <div className="mt-0.5 text-sm font-bold" style={{ color: stalls > 0 ? "#F87171" : "#00E676" }}>{stalls}</div>
        </div>
        <div className="rounded border border-white/10 bg-black/40 p-2">
          <div className="text-[10px] text-neutral-400">QUOTA BUCKETS</div>
          <div className="mt-0.5 text-sm font-bold text-white">{quotaCount}</div>
        </div>
      </div>

      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-neutral-400">
        <span>maxQuotaPenalty: {ttftGuard?.maxQuotaPenalty ?? 200}</span>
        <span>stallTimeout: {streamWatchdog?.stallTimeoutMs ?? 12000}ms</span>
        <span>lastStallAt: {streamWatchdog?.lastStallAt ?? "—"}</span>
        <span>lastRaceAt: {stats.lastRaceAt ?? "—"}</span>
      </div>
    </section>
  );
}
