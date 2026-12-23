import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "../lib/api";

interface WindowStats {
  count: number;
  windowSize: number;
  lastMs: number | null;
  avgMs: number | null;
  p50Ms: number | null;
  p95Ms: number | null;
}

interface RouteWinStats {
  total: number;
  primaryWins: number;
  secondaryWins: number;
  highLatencySecondaryWins: number;
}

interface RaceStatsPayload {
  totalRaces: number;
  primaryWins: number;
  secondaryWins: number;
  abortedLosers: number;
  skipsByReason?: Record<string, number>;
  ttfbMs: WindowStats;
  adaptiveDelayMs?: WindowStats;
  byWinnerRoute?: Record<string, RouteWinStats>;
  updatedAt: string | null;
}

interface RaceHealthResponse {
  ok?: boolean;
  race?: RaceStatsPayload;
  totalRaces: number;
  primaryWins: number;
  secondaryWins: number;
  abortedLosers: number;
  skipsByReason?: Record<string, number>;
  ttfbMs: WindowStats;
  adaptiveDelay?: {
    baseMs: number;
    effectiveMs: number;
  };
  adaptiveDelayMs?: WindowStats;
  byWinnerRoute?: Record<string, RouteWinStats>;
  updatedAt: string | null;
}

export function RaceTelemetryCard() {
  const [resetStatus, setResetStatus] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);

  const raceQuery = useQuery<RaceHealthResponse>({
    queryKey: ["health-race-telemetry"],
    queryFn: () => apiFetch<RaceHealthResponse>("/api/health/race"),
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });

  const data = raceQuery.data;
  const stats = data?.race ?? data;
  const adaptiveWindow = data?.adaptiveDelayMs ?? stats?.adaptiveDelayMs;
  const totalWins = (stats?.primaryWins ?? 0) + (stats?.secondaryWins ?? 0);
  const secondaryPct = totalWins > 0 ? Math.round(((stats?.secondaryWins ?? 0) / totalWins) * 100) : 0;

  const topRoutes = Object.entries(stats?.byWinnerRoute ?? {})
    .sort(([, a], [, b]) => {
      if (b.highLatencySecondaryWins !== a.highLatencySecondaryWins) {
        return b.highLatencySecondaryWins - a.highLatencySecondaryWins;
      }
      return b.total - a.total;
    })
    .slice(0, 3);

  const handleReset = async () => {
    const token = window.prompt("RACE_RESET_TOKEN (dejar vacío si no aplica):", "");
    if (token === null) return;
    setResetting(true);
    setResetStatus(null);
    try {
      const headers: Record<string, string> = {};
      if (token.trim()) {
        headers["Authorization"] = `Bearer ${token.trim()}`;
      }
      const res = await fetch("/api/health/race/reset", { method: "POST", headers });
      if (res.status === 401 || res.status === 403) {
        setResetStatus("No autorizado (revisa RACE_RESET_TOKEN).");
      } else if (res.status === 429) {
        const retryAfter = res.headers.get("Retry-After");
        setResetStatus(`Rate limit activo${retryAfter ? ` (reintenta en ${retryAfter}s)` : ""}.`);
      } else if (!res.ok) {
        setResetStatus(`Error al reiniciar (HTTP ${res.status}).`);
      } else {
        setResetStatus("Contadores reiniciados.");
        await raceQuery.refetch();
      }
    } catch {
      setResetStatus("Error de red al reiniciar.");
    } finally {
      setResetting(false);
    }
  };

  return (
    <section className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-4 text-zinc-100">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold tracking-tight text-white">
            Telemetría de Hedging y Carreras
          </h3>
          <p className="text-xs text-zinc-400">
            GET /api/health/race · {stats?.updatedAt ? `Actualizado ${new Date(stats.updatedAt).toLocaleTimeString()}` : "Sin carreras aún"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => raceQuery.refetch()}
            disabled={raceQuery.isFetching}
            className="rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-xs font-medium text-zinc-200 hover:bg-zinc-800 disabled:opacity-50"
          >
            {raceQuery.isFetching ? "Actualizando..." : "Refrescar"}
          </button>
          <button
            type="button"
            onClick={handleReset}
            disabled={resetting}
            className="rounded-md border border-amber-700/60 bg-amber-950/40 px-2.5 py-1 text-xs font-medium text-amber-200 hover:bg-amber-900/50 disabled:opacity-50"
          >
            {resetting ? "Reiniciando..." : "Reset"}
          </button>
        </div>
      </div>

      {resetStatus && (
        <div className="mb-3 rounded-md border border-zinc-700 bg-zinc-900/80 px-2.5 py-1.5 text-xs text-zinc-200">
          {resetStatus}
        </div>
      )}

      {raceQuery.isError && (
        <div className="mb-3 rounded-md border border-red-800/70 bg-red-950/40 px-2.5 py-1.5 text-xs text-red-200">
          No se pudo cargar /api/health/race.
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border border-zinc-800/80 bg-zinc-900/60 p-2.5">
          <div className="text-[11px] text-zinc-400">Delay adaptativo</div>
          <div className="mt-0.5 text-sm font-bold text-white">
            {data?.adaptiveDelay?.effectiveMs ?? "—"} ms
          </div>
          <div className="text-[11px] text-zinc-500">
            p95: {adaptiveWindow?.p95Ms ?? "—"} ms
          </div>
        </div>

        <div className="rounded-lg border border-zinc-800/80 bg-zinc-900/60 p-2.5">
          <div className="text-[11px] text-zinc-400">TTFB (p50 / p95)</div>
          <div className="mt-0.5 text-sm font-bold text-white">
            {stats?.ttfbMs?.p50Ms ?? "—"} / {stats?.ttfbMs?.p95Ms ?? "—"} ms
          </div>
          <div className="text-[11px] text-zinc-500">
            muestras: {stats?.ttfbMs?.count ?? 0}
          </div>
        </div>

        <div className="rounded-lg border border-zinc-800/80 bg-zinc-900/60 p-2.5">
          <div className="text-[11px] text-zinc-400">Victorias (P / S)</div>
          <div className="mt-0.5 text-sm font-bold text-white">
            {stats?.primaryWins ?? 0} / {stats?.secondaryWins ?? 0}
          </div>
          <div className="text-[11px] text-emerald-400">
            {secondaryPct}% secundario
          </div>
        </div>

        <div className="rounded-lg border border-zinc-800/80 bg-zinc-900/60 p-2.5">
          <div className="text-[11px] text-zinc-400">Ramas abortadas</div>
          <div className="mt-0.5 text-sm font-bold text-white">
            {stats?.abortedLosers ?? 0}
          </div>
          <div className="text-[11px] text-zinc-500">
            carreras: {stats?.totalRaces ?? 0}
          </div>
        </div>
      </div>

      {topRoutes.length > 0 && (
        <div className="mt-3 border-t border-zinc-800 pt-2.5">
          <div className="mb-1.5 text-[11px] font-medium uppercase tracking-wider text-zinc-400">
            Top rutas ganadoras
          </div>
          <div className="space-y-1">
            {topRoutes.map(([route, stats]) => (
              <div
                key={route}
                className="flex flex-wrap items-center justify-between gap-2 rounded bg-zinc-900/50 px-2 py-1 text-xs"
              >
                <span className="font-mono text-zinc-200">{route}</span>
                <span className="text-zinc-400">
                  total {stats.total} · P {stats.primaryWins} / S {stats.secondaryWins}
                  {stats.highLatencySecondaryWins > 0 && (
                    <span className="ml-1.5 rounded bg-amber-900/60 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200">
                      {stats.highLatencySecondaryWins} alta latencia
                    </span>
                  )}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
