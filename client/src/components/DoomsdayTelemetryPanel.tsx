import { useState, useCallback } from "react";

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

export interface FlightRecorderStatsView {
  totalRecorded?: number;
  buffered?: number;
  maxSize?: number;
  lastEventAt?: string | null;
}

export interface FlightRecorderEventView {
  id: number;
  ts: string;
  requestId?: string;
  type: "ttft_race" | "stream_stall" | "mid_stream_error" | "cooldown_block" | "error";
  platform: string;
  modelId: string;
  latencyMs?: number;
  winner?: "primary" | "secondary";
  savedMs?: number;
  detail?: string;
}

interface Props {
  ttftGuard?: TtftGuardView;
  streamWatchdog?: StreamWatchdogView;
  flightRecorder?: FlightRecorderStatsView;
  quota?: Record<string, unknown> | null;
}

const EVENT_COLORS: Record<FlightRecorderEventView["type"], string> = {
  ttft_race: "#00E676",
  stream_stall: "#F87171",
  mid_stream_error: "#FB923C",
  cooldown_block: "#FACC15",
  error: "#F87171",
};

export function DoomsdayTelemetryPanel({ ttftGuard, streamWatchdog, flightRecorder, quota }: Props) {
  const stats = ttftGuard?.stats ?? {};
  const stalls = streamWatchdog?.stallsDetected ?? 0;
  const quotaCount = quota ? Object.keys(quota).length : 0;

  const [showFlightLog, setShowFlightLog] = useState(false);
  const [events, setEvents] = useState<FlightRecorderEventView[]>([]);
  const [liveStats, setLiveStats] = useState<FlightRecorderStatsView | null>(null);
  const [loadingLog, setLoadingLog] = useState(false);
  const [logError, setLogError] = useState<string | null>(null);

  const fetchFlightLog = useCallback(async () => {
    setLoadingLog(true);
    setLogError(null);
    try {
      const res = await fetch("/api/health/flight-recorder?limit=15");
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = await res.json();
      setEvents(Array.isArray(data.events) ? data.events : []);
      if (data.stats) setLiveStats(data.stats);
    } catch (err) {
      setLogError(err instanceof Error ? err.message : "Error cargando eventos");
    } finally {
      setLoadingLog(false);
    }
  }, []);

  const toggleFlightLog = () => {
    const next = !showFlightLog;
    setShowFlightLog(next);
    if (next) {
      void fetchFlightLog();
    }
  };

  const fr = liveStats ?? flightRecorder;
  const buffered = fr?.buffered ?? 0;
  const maxSize = fr?.maxSize ?? 100;
  const totalRecorded = fr?.totalRecorded ?? 0;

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

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-7">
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
        <div className="rounded border border-white/10 bg-black/40 p-2">
          <div className="text-[10px] text-neutral-400">FLIGHT LOG</div>
          <div className="mt-0.5 text-sm font-bold" style={{ color: totalRecorded > 0 ? "#00E676" : "#94A3B8" }}>
            {buffered}/{maxSize}
          </div>
        </div>
      </div>

      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-neutral-400">
        <span>maxQuotaPenalty: {ttftGuard?.maxQuotaPenalty ?? 200}</span>
        <span>stallTimeout: {streamWatchdog?.stallTimeoutMs ?? 12000}ms</span>
        <span>lastStallAt: {streamWatchdog?.lastStallAt ?? "—"}</span>
        <span>lastRaceAt: {stats.lastRaceAt ?? "—"}</span>
        <button
          type="button"
          onClick={toggleFlightLog}
          className="rounded border px-2 py-0.5 text-[10px] uppercase tracking-wider transition-colors hover:bg-emerald-500/10"
          style={{ borderColor: "rgba(0,230,118,0.45)", color: "#00E676" }}
        >
          {showFlightLog ? "HIDE FLIGHT LOG" : `FLIGHT LOG (${totalRecorded})`}
        </button>
      </div>

      {showFlightLog && (
        <div className="mt-3 rounded border border-white/10 bg-black/60 p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: "#00E676" }}>
              Black Box // Last {events.length} Events (total: {totalRecorded})
            </span>
            <button
              type="button"
              onClick={() => void fetchFlightLog()}
              disabled={loadingLog}
              className="rounded border border-white/15 px-2 py-0.5 text-[10px] uppercase text-neutral-300 hover:border-emerald-500/40 hover:text-white disabled:opacity-50"
            >
              {loadingLog ? "LOADING..." : "REFRESH"}
            </button>
          </div>

          {logError && (
            <div className="rounded border border-red-500/30 bg-red-950/30 px-2 py-1 text-[11px] text-red-300">
              {logError}
            </div>
          )}

          {!logError && events.length === 0 && !loadingLog && (
            <div className="py-2 text-center text-[11px] text-neutral-500">
              Sin incidentes ni carreras TTFT registradas todavía.
            </div>
          )}

          {events.length > 0 && (
            <div className="max-h-56 overflow-y-auto">
              <table className="w-full border-collapse text-left text-[11px]">
                <thead>
                  <tr className="border-b border-white/10 text-[10px] text-neutral-400">
                    <th className="py-1 pr-2">TIME</th>
                    <th className="py-1 pr-2">TYPE</th>
                    <th className="py-1 pr-2">ROUTE</th>
                    <th className="py-1 pr-2">INFO</th>
                  </tr>
                </thead>
                <tbody>
                  {events.map((ev) => (
                    <tr key={ev.id} className="border-b border-white/5 hover:bg-white/5">
                      <td className="py-1 pr-2 whitespace-nowrap text-neutral-400">
                        {new Date(ev.ts).toLocaleTimeString()}
                      </td>
                      <td
                        className="py-1 pr-2 whitespace-nowrap font-semibold"
                        style={{ color: EVENT_COLORS[ev.type] ?? "#E6F4EA" }}
                      >
                        {ev.type}
                      </td>
                      <td className="py-1 pr-2 text-white">
                        {ev.platform}/{ev.modelId}
                      </td>
                      <td className="py-1 text-neutral-300">
                        {ev.winner ? `win=${ev.winner}` : ""}
                        {typeof ev.savedMs === "number" ? ` saved=${ev.savedMs}ms` : ""}
                        {typeof ev.latencyMs === "number" ? ` lat=${ev.latencyMs}ms` : ""}
                        {ev.detail ? ` ${ev.detail}` : ""}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
