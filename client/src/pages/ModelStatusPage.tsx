import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { RefreshCw, CheckCircle2, AlertTriangle, Search, Radar } from 'lucide-react'
import { apiFetch } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

type Row = {
  platform: string
  model: string
  status: 'ok' | 'fail'
  httpCode: number
  error: string
}
type UpstreamProvider = {
  platform: string
  note: string
  newModels: string[]
  goneModels: string[]
  upstreamCount?: number
  catalogCount?: number
}
type StatusData = {
  generatedAt: string | null
  ok: number
  fail: number
  total: number
  results: Row[]
  upstream?: { generatedAt: string; providers: UpstreamProvider[] }
}

export default function ModelStatusPage() {
  const [filterText, setFilterText] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | 'ok' | 'fail'>('all')

  const { data, isLoading, refetch, isFetching } = useQuery<StatusData>({
    queryKey: ['model-status'],
    queryFn: () => apiFetch('/api/model-status'),
    refetchInterval: 60_000,
  })

  const d = data ?? { generatedAt: null, ok: 0, fail: 0, total: 0, results: [] }
  const fails = d.results.filter((r) => r.status === 'fail')
  const oks = d.results.filter((r) => r.status === 'ok')
  const total = d.results.length
  const okCount = oks.length
  const failCount = fails.length
  const up = d.upstream
  const totalNew = up ? up.providers.reduce((s, p) => s + p.newModels.length, 0) : 0
  const totalGone = up ? up.providers.reduce((s, p) => s + p.goneModels.length, 0) : 0

  const matches = (r: Row) => {
    if (statusFilter !== 'all' && r.status !== statusFilter) return false
    if (!filterText.trim()) return true
    const q = filterText.toLowerCase()
    return r.platform.toLowerCase().includes(q) || r.model.toLowerCase().includes(q)
  }

  const visibleFails = fails.filter(matches)
  const visibleOks = oks.filter(matches)

  return (
    <div className="space-y-6">
      <div className="rounded-xl border bg-card/80 backdrop-blur-sm p-4 sm:p-5 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight">Model Status</h1>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-teal-700/40 bg-teal-950/50 px-2.5 py-0.5 text-xs font-medium text-teal-300">
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-teal-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-teal-400" />
                </span>
                {okCount}/{total} operativos
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border bg-background/70 px-2.5 py-0.5 text-xs text-muted-foreground tabular-nums">
                <Radar className="size-3 text-teal-400" />
                Última prueba: {d.generatedAt ? new Date(d.generatedAt).toLocaleString() : 'nunca'}
              </span>
            </div>
            <p className="text-sm text-muted-foreground">
              Auto-tested once a day across configured providers and upstream catalogs.
            </p>
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={() => refetch()}
            className="gap-1.5 shrink-0 hover:border-teal-700/60 hover:text-teal-300"
          >
            <RefreshCw className={`size-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            {isFetching ? 'Refreshing…' : 'Refresh'}
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-xl border bg-card/90 px-4 py-3.5 shadow-sm">
          <div className="text-2xl font-semibold tabular-nums">{total}</div>
          <div className="text-xs text-muted-foreground mt-0.5">Models tested</div>
        </div>
        <div className="rounded-xl border bg-card/90 px-4 py-3.5 shadow-sm">
          <div className="text-2xl font-semibold text-emerald-400 tabular-nums">{okCount}</div>
          <div className="text-xs text-muted-foreground mt-0.5">Working</div>
        </div>
        <div className="rounded-xl border bg-card/90 px-4 py-3.5 shadow-sm">
          <div className="text-2xl font-semibold text-rose-400 tabular-nums">{failCount}</div>
          <div className="text-xs text-muted-foreground mt-0.5">Broken</div>
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="relative">
          <Search className="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
          <Input
            value={filterText}
            onChange={e => setFilterText(e.target.value)}
            placeholder="Filtrar modelo o proveedor…"
            className="h-8 pl-8 w-[240px] text-xs bg-card"
          />
        </div>
        <div className="inline-flex rounded-lg border bg-card p-0.5 text-xs">
          {(['all', 'ok', 'fail'] as const).map(st => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-2.5 py-1 rounded-md transition-colors ${
                statusFilter === st
                  ? 'bg-teal-700 text-white'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {st === 'all' ? 'Todos' : st === 'ok' ? 'Operativos' : 'Con fallo'}
            </button>
          ))}
        </div>
      </div>

      {isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}

      {visibleFails.length > 0 && (
        <div className="space-y-2">
          <h2 className="text-sm font-semibold text-rose-400 flex items-center gap-1.5">
            <AlertTriangle className="size-4" />
            Broken models ({visibleFails.length})
          </h2>
          <div className="rounded-xl border divide-y bg-card/90 overflow-hidden shadow-sm">
            {visibleFails.map((r) => (
              <div key={r.platform + r.model} className="px-4 py-2.5 text-sm flex items-start gap-3 hover:bg-muted/25 transition-colors">
                <span className="inline-block size-2 mt-1.5 rounded-full bg-rose-400 shrink-0" />
                <div className="min-w-0">
                  <div className="font-medium">
                    {r.platform} · {r.model}{' '}
                    <span className="text-muted-foreground font-mono text-xs">HTTP {r.httpCode}</span>
                  </div>
                  {r.error && (
                    <div className="text-xs text-muted-foreground break-words mt-0.5">{r.error}</div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {statusFilter !== 'fail' && (
        <div className="space-y-2">
          <h2 className="text-sm font-semibold text-emerald-400 flex items-center gap-1.5">
            <CheckCircle2 className="size-4" />
            Working models ({visibleOks.length})
          </h2>
          <div className="rounded-xl border divide-y bg-card/90 overflow-hidden shadow-sm">
            {visibleOks.map((r) => (
              <div key={r.platform + r.model} className="px-4 py-2.5 text-sm flex items-center gap-3 hover:bg-muted/25 transition-colors">
                <span className="inline-block size-2 rounded-full bg-emerald-400 shrink-0" />
                <span className="font-medium">{r.platform}</span>
                <span className="text-muted-foreground">·</span>
                <span className="truncate font-mono text-xs">{r.model}</span>
              </div>
            ))}
            {visibleOks.length === 0 && !isLoading && (
              <div className="px-4 py-3 text-sm text-muted-foreground">No data.</div>
            )}
          </div>
        </div>
      )}

      {up && (
        <div className="space-y-2">
          <h2 className="text-sm font-semibold">
            Upstream scan{' '}
            <span className="text-muted-foreground font-normal tabular-nums">
              ({new Date(up.generatedAt).toLocaleString()}) · new {totalNew} · gone {totalGone}
            </span>
          </h2>
          <div className="rounded-xl border divide-y bg-card/90 overflow-hidden shadow-sm">
            {up.providers.map((p) => (
              <div key={p.platform} className="px-4 py-3 text-sm space-y-1 hover:bg-muted/20 transition-colors">
                <div className="font-medium flex items-center gap-2 flex-wrap">
                  {p.platform}
                  {p.note && <span className="text-xs text-muted-foreground">({p.note})</span>}
                  {!p.note && (
                    <span className="text-xs text-muted-foreground tabular-nums">
                      upstream {p.upstreamCount} · catalog {p.catalogCount}
                    </span>
                  )}
                </div>
                {p.newModels.length > 0 && (
                  <div className="text-xs">
                    <span className="text-teal-300 font-medium">New ({p.newModels.length}):</span>{' '}
                    <span className="text-muted-foreground break-words">
                      {p.newModels.join(', ')}
                    </span>
                  </div>
                )}
                {p.goneModels.length > 0 && (
                  <div className="text-xs">
                    <span className="text-amber-400 font-medium">
                      Gone ({p.goneModels.length}):
                    </span>{' '}
                    <span className="text-muted-foreground break-words">
                      {p.goneModels.join(', ')}
                    </span>
                  </div>
                )}
                {p.newModels.length === 0 && p.goneModels.length === 0 && !p.note && (
                  <div className="text-xs text-muted-foreground">No changes.</div>
                )}
              </div>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            "New" = present at the provider, missing from our catalog (can be added).
            "Gone" = in our catalog, missing at the provider. Scanned once a day.
          </p>
        </div>
      )}
    </div>
  )
}
